import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { nanoid } from "nanoid";
import { streamText } from "ai";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  aiChatHistory,
  documents,
  prompts,
  studioMessages,
  studioContextRefs,
  studioRuns,
  studioWorkspaces,
  tabs,
} from "@/lib/db/schema";
import { getAIModel } from "@/lib/ai/providers";
import {
  AI_STUDIO_PROMPT_VERSION,
  AI_STUDIO_SYSTEM_PROMPT,
} from "@/lib/ai/prompts";
import { composePromptForOrientation } from "@/lib/ai/content-profile";
import { parseDocumentOrientation } from "@/lib/document-orientation";
import {
  requireStudioOutput,
  sanitizeStudioOutput,
} from "@/lib/ai/studio-conversation";
import { captureStudioPlotSnapshots } from "@/lib/lineage/content-lineage";
import { logEvent } from "@/lib/saveTrace";

export type StudioScope = "global" | "document";
export type StudioRunStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type StudioRunRequest = {
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  userContent: string;
  userMetadata?: Record<string, unknown>;
  requestIntent?: "explain" | "transform" | "general";
};

export type StudioRunner = {
  id: string;
  controller: AbortController;
  emitter: EventEmitter;
  status: StudioRunStatus;
  buffer: string;
};

const globalState = globalThis as unknown as {
  __aiNativeWriterStudioRuns?: Map<string, StudioRunner>;
};
const activeRuns = (globalState.__aiNativeWriterStudioRuns ??= new Map());
const RUN_TTL_MS = 5 * 60 * 1000;

export class StudioWorkspaceNotFoundError extends Error {}
export class StudioRunBlockedError extends Error {
  constructor(public runId: string) {
    super("A Studio response is already running in this conversation.");
  }
}

export async function getOwnedStudioWorkspace(id: string, userId: string) {
  const workspace = await db.query.studioWorkspaces.findFirst({
    where: and(eq(studioWorkspaces.id, id), eq(studioWorkspaces.ownerId, userId)),
  });
  if (!workspace) throw new StudioWorkspaceNotFoundError("Studio conversation not found.");
  return workspace;
}

export async function getOrCreateDocumentStudioWorkspace(documentId: string, userId: string) {
  const document = await db.query.documents.findFirst({
    where: eq(documents.id, documentId),
  });
  if (!document || document.ownerId !== userId) {
    throw new StudioWorkspaceNotFoundError("Document Studio not found.");
  }

  const existing = await db.query.studioWorkspaces.findFirst({
    where: and(
      eq(studioWorkspaces.scope, "document"),
      eq(studioWorkspaces.documentId, documentId),
      eq(studioWorkspaces.ownerId, userId)
    ),
  });
  if (existing) return existing;

  const id = nanoid(12);
  const now = new Date();
  await db.insert(studioWorkspaces).values({
    id,
    scope: "document",
    ownerId: userId,
    documentId,
    title: `${document.title} Studio`,
    createdAt: now,
    updatedAt: now,
  });

  // Preserve the existing document Studio transcript without exposing it in
  // Global Studio. The legacy rows remain untouched for rollback safety.
  const legacy = await db
    .select()
    .from(aiChatHistory)
    .where(and(eq(aiChatHistory.documentId, documentId), eq(aiChatHistory.mode, "studio")))
    .orderBy(aiChatHistory.createdAt);
  const messageRows = legacy
    .filter(
      (entry) =>
        entry.entryType === "message" &&
        (entry.role === "user" || entry.role === "assistant") &&
        entry.content
    )
    .map((entry) => ({
      id: entry.id,
      workspaceId: id,
      role: entry.role as "user" | "assistant",
      content: entry.content as string,
      metadata: entry.metadata,
      createdBy: userId,
      createdAt: entry.createdAt,
    }));
  if (messageRows.length) {
    await db.insert(studioMessages).values(messageRows).onConflictDoNothing();
    const latestContext = [...legacy].reverse().map((entry) => {
      if (!entry.metadata) return null;
      try {
        const parsed = JSON.parse(entry.metadata) as {
          studioContext?: {
            conversationInstructions?: string;
            conversationInstructionsLocked?: boolean;
            sources?: Array<{ id?: string; type?: string }>;
          };
        };
        return parsed.studioContext ?? null;
      } catch {
        return null;
      }
    }).find(Boolean);
    const contextTabIds = latestContext?.sources
      ?.filter((source) => source.type === "document_tab" && typeof source.id === "string")
      .map((source) => source.id as string) ?? [];
    if (contextTabIds.length) {
      const validTabs = await db
        .select({ id: tabs.id })
        .from(tabs)
        .where(and(eq(tabs.documentId, documentId), inArray(tabs.id, contextTabIds)));
      if (validTabs.length) {
        await db.insert(studioContextRefs).values(validTabs.map((tab) => ({
          id: nanoid(12),
          workspaceId: id,
          documentId,
          tabId: tab.id,
          addedBy: userId,
          addedAt: now,
        }))).onConflictDoNothing();
      }
    }
    await db
      .update(studioWorkspaces)
      .set({
        lastMessageAt: messageRows[messageRows.length - 1].createdAt,
        instructions: latestContext?.conversationInstructions ?? "",
        instructionsLocked: Boolean(latestContext?.conversationInstructionsLocked),
      })
      .where(eq(studioWorkspaces.id, id));
  }
  return (await db.query.studioWorkspaces.findFirst({
    where: eq(studioWorkspaces.id, id),
  }))!;
}

export async function createGlobalStudioWorkspace(userId: string, title = "New conversation") {
  const id = nanoid(12);
  const now = new Date();
  await db.insert(studioWorkspaces).values({
    id,
    scope: "global",
    ownerId: userId,
    title: title.trim() || "New conversation",
    createdAt: now,
    updatedAt: now,
  });
  return (await db.query.studioWorkspaces.findFirst({
    where: eq(studioWorkspaces.id, id),
  }))!;
}

export function getActiveStudioRunner(id: string) {
  return activeRuns.get(id);
}

export async function createStudioRun(opts: {
  workspaceId: string;
  userId: string;
  modelId: string;
  thinking: boolean;
  idempotencyKey: string;
  request: StudioRunRequest;
}) {
  const workspace = await getOwnedStudioWorkspace(opts.workspaceId, opts.userId);
  const duplicate = await db.query.studioRuns.findFirst({
    where: and(
      eq(studioRuns.workspaceId, workspace.id),
      eq(studioRuns.idempotencyKey, opts.idempotencyKey)
    ),
  });
  if (duplicate) return { id: duplicate.id, userMessageId: duplicate.userMessageId };

  const running = await db.query.studioRuns.findFirst({
    where: and(
      eq(studioRuns.workspaceId, workspace.id),
      inArray(studioRuns.status, ["pending", "running"])
    ),
  });
  if (running) throw new StudioRunBlockedError(running.id);

  const runId = nanoid(12);
  const userMessageId = nanoid(12);
  const now = new Date();
  db.transaction((tx) => {
    tx.insert(studioMessages).values({
      id: userMessageId,
      workspaceId: workspace.id,
      role: "user",
      content: opts.request.userContent,
      metadata: opts.request.userMetadata
        ? JSON.stringify(opts.request.userMetadata)
        : null,
      createdBy: opts.userId,
      createdAt: now,
    }).run();
    tx.insert(studioRuns).values({
      id: runId,
      workspaceId: workspace.id,
      userMessageId,
      status: "pending",
      idempotencyKey: opts.idempotencyKey,
      modelId: opts.modelId,
      thinking: opts.thinking,
      requestJson: JSON.stringify(opts.request),
      createdBy: opts.userId,
      createdAt: now,
    }).run();
    tx
      .update(studioWorkspaces)
      .set({
        activeRunId: runId,
        draftText: "",
        updatedAt: now,
        lastMessageAt: now,
        title:
          workspace.scope === "global" && workspace.title === "New conversation"
            ? opts.request.userContent.trim().slice(0, 72) || "New conversation"
            : workspace.title,
      })
      .where(eq(studioWorkspaces.id, workspace.id))
      .run();
  });

  const runner: StudioRunner = {
    id: runId,
    controller: new AbortController(),
    emitter: new EventEmitter(),
    status: "pending",
    buffer: "",
  };
  runner.emitter.setMaxListeners(50);
  runner.emitter.on("error", () => {});
  activeRuns.set(runId, runner);
  void runStudioTurn(runId, runner);
  return { id: runId, userMessageId };
}

async function runStudioTurn(id: string, runner: StudioRunner) {
  const run = await db.query.studioRuns.findFirst({ where: eq(studioRuns.id, id) });
  if (!run) return activeRuns.delete(id);
  const workspace = await db.query.studioWorkspaces.findFirst({
    where: eq(studioWorkspaces.id, run.workspaceId),
  });
  if (!workspace) return activeRuns.delete(id);
  const request = JSON.parse(run.requestJson) as StudioRunRequest;
  const startedAt = new Date();
  runner.status = "running";
  await db
    .update(studioRuns)
    .set({ status: "running", startedAt })
    .where(eq(studioRuns.id, id));
  runner.emitter.emit("status", "running");

  let lastPartialWrite = 0;
  try {
    const promptRow = await db.query.prompts.findFirst({ where: eq(prompts.id, "studio") });
    const promptSource = promptRow?.content ? "db" : "fallback";
    const orientation = workspace.documentId
      ? parseDocumentOrientation(
          (await db.query.documents.findFirst({
            where: eq(documents.id, workspace.documentId),
          }))?.orientation
        )
      : "portrait";
    const systemPrompt = composePromptForOrientation(
      promptRow?.content || AI_STUDIO_SYSTEM_PROMPT,
      "studio",
      orientation
    );
    const model = await getAIModel(run.modelId, true);
    const result = streamText({
      model,
      system: systemPrompt,
      messages: request.messages,
      abortSignal: runner.controller.signal,
      providerOptions: {
        anthropic: { thinking: { type: "enabled", budgetTokens: 10000 } },
        google: { thinkingConfig: { thinkingBudget: 10000 } },
      },
      onError: ({ error }) => {
        logEvent("studio_run.provider_error", {
          id,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    });
    for await (const chunk of result.textStream) {
      runner.buffer += chunk;
      runner.emitter.emit("token", chunk);
      if (Date.now() - lastPartialWrite > 1000) {
        lastPartialWrite = Date.now();
        await db
          .update(studioRuns)
          .set({ partialOutput: runner.buffer })
          .where(eq(studioRuns.id, id));
      }
    }

    const content = requireStudioOutput(sanitizeStudioOutput(runner.buffer));
    runner.buffer = content;
    const [usage, finishReason] = await Promise.all([
      Promise.resolve(result.usage).catch(() => null),
      Promise.resolve(result.finishReason).catch(() => null),
    ]);
    const promptHash = createHash("sha256").update(systemPrompt).digest("hex");
    const requestHash = createHash("sha256")
      .update(JSON.stringify({ system: systemPrompt, messages: request.messages }))
      .digest("hex");
    const assistantMessageId = nanoid(12);
    const completedAt = new Date();
    const turnIndex = request.messages.filter((message) => message.role === "user").length;
    const metadata: Record<string, unknown> = {
      ...(request.userMetadata ?? {}),
      requestHash,
      promptProvenance: {
        id: "studio",
        version: AI_STUDIO_PROMPT_VERSION,
        source: promptSource,
        hash: promptHash,
      },
      studioTurn: {
        conversationId: workspace.id,
        turnIndex,
        userMessageId: run.userMessageId,
        modelId: run.modelId,
        promptTemplateId: null,
        promptTemplateHash: null,
        generationStatus: "completed",
        requestIntent: request.requestIntent ?? "general",
        runId: id,
      },
    };

    if (
      workspace.scope === "document" &&
      workspace.documentId &&
      request.requestIntent !== "explain"
    ) {
      try {
        metadata.studioLineage = await captureStudioPlotSnapshots({
          documentId: workspace.documentId,
          createdBy: run.createdBy,
          assistantMessageId,
          userMessageId: run.userMessageId,
          conversationId: workspace.id,
          turnIndex,
          textRaw: content,
          modelId: run.modelId,
          promptTemplateId: null,
          promptTemplateHash: null,
          contextReceipt: {
            conversationInstructionVersion:
              (request.userMetadata?.conversationInstructionVersion as string | null) ?? null,
            conversationInstructionsLocked:
              Boolean(request.userMetadata?.conversationInstructionsLocked),
            sources: Array.isArray(request.userMetadata?.sources)
              ? request.userMetadata.sources
              : [],
          },
        });
      } catch (error) {
        metadata.lineageCaptureError =
          error instanceof Error ? error.message : String(error);
      }
    }

    db.transaction((tx) => {
      tx.insert(studioMessages).values({
        id: assistantMessageId,
        workspaceId: workspace.id,
        role: "assistant",
        content,
        metadata: JSON.stringify(metadata),
        createdBy: run.createdBy,
        createdAt: completedAt,
      }).run();
      tx
        .update(studioRuns)
        .set({
          assistantMessageId,
          status: "completed",
          partialOutput: content,
          resultText: content,
          responseMetadata: JSON.stringify({ usage, finishReason, requestHash, promptHash }),
          completedAt,
        })
        .where(eq(studioRuns.id, id))
        .run();
      tx
        .update(studioWorkspaces)
        .set({ activeRunId: null, updatedAt: completedAt, lastMessageAt: completedAt })
        .where(eq(studioWorkspaces.id, workspace.id))
        .run();
    });
    runner.status = "completed";
    runner.emitter.emit("done", {
      content,
      messageId: assistantMessageId,
      metadata,
      completedAt: completedAt.toISOString(),
    });
  } catch (error) {
    const cancelled = runner.controller.signal.aborted;
    const completedAt = new Date();
    const partial = sanitizeStudioOutput(runner.buffer).trim();
    let assistantMessageId: string | null = null;
    if (cancelled && partial) {
      assistantMessageId = nanoid(12);
      await db.insert(studioMessages).values({
        id: assistantMessageId,
        workspaceId: workspace.id,
        role: "assistant",
        content: partial,
        metadata: JSON.stringify({
          ...(request.userMetadata ?? {}),
          studioTurn: {
            conversationId: workspace.id,
            userMessageId: run.userMessageId,
            modelId: run.modelId,
            generationStatus: "stopped",
            runId: id,
          },
        }),
        createdBy: run.createdBy,
        createdAt: completedAt,
      });
    }
    runner.status = cancelled ? "cancelled" : "failed";
    db.transaction((tx) => {
      tx
        .update(studioRuns)
        .set({
          assistantMessageId,
          status: runner.status,
          partialOutput: partial,
          resultText: partial || null,
          failureReason: cancelled
            ? "stopped_by_user"
            : error instanceof Error
              ? error.message
              : String(error),
          completedAt,
        })
        .where(eq(studioRuns.id, id))
        .run();
      tx
        .update(studioWorkspaces)
        .set({ activeRunId: null, updatedAt: completedAt })
        .where(eq(studioWorkspaces.id, workspace.id))
        .run();
    });
    runner.emitter.emit(cancelled ? "cancelled" : "error", {
      content: partial,
      messageId: assistantMessageId,
      reason: cancelled ? "stopped_by_user" : error instanceof Error ? error.message : String(error),
      completedAt: completedAt.toISOString(),
    });
  } finally {
    setTimeout(() => activeRuns.delete(id), RUN_TTL_MS);
  }
}

export async function cancelStudioRun(id: string, userId: string) {
  const run = await db.query.studioRuns.findFirst({ where: eq(studioRuns.id, id) });
  if (!run) return false;
  await getOwnedStudioWorkspace(run.workspaceId, userId);
  const runner = activeRuns.get(id);
  if (runner && (runner.status === "pending" || runner.status === "running")) {
    runner.controller.abort();
    return true;
  }
  const updated = await db
    .update(studioRuns)
    .set({ status: "cancelled", failureReason: "stopped_without_runner", completedAt: new Date() })
    .where(
      and(eq(studioRuns.id, id), inArray(studioRuns.status, ["pending", "running"]))
    )
    .returning({ id: studioRuns.id });
  return updated.length > 0;
}

export async function recoverOrphanStudioRuns() {
  const now = new Date();
  const recovered = await db
    .update(studioRuns)
    .set({ status: "failed", failureReason: "instance_restart", completedAt: now })
    .where(inArray(studioRuns.status, ["pending", "running"]))
    .returning({ id: studioRuns.id, workspaceId: studioRuns.workspaceId });
  for (const item of recovered) {
    await db
      .update(studioWorkspaces)
      .set({ activeRunId: null, updatedAt: now })
      .where(eq(studioWorkspaces.id, item.workspaceId));
  }
  return recovered.length;
}
