import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiChatHistory, contentTextSnapshots, documents } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { captureStudioPlotSnapshots } from "@/lib/lineage/content-lineage";
import { shouldCaptureStudioPlotLineage, type StudioRequestIntent } from "@/lib/ai/studio-conversation";

type StudioTurnMetadata = {
  studioTurn?: {
    conversationId?: string;
    turnIndex?: number;
    userMessageId?: string;
    modelId?: string | null;
    promptTemplateId?: string | null;
    promptTemplateHash?: string | null;
    generationStatus?: "completed" | "stopped";
    requestIntent?: StudioRequestIntent;
  };
  [key: string]: unknown;
};

function parseStoredMetadata(value: string | null): StudioTurnMetadata {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as StudioTurnMetadata;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function markStudioSnapshots(messageIds: string[], status: "trashed_by_user" | "abandoned_by_reset") {
  if (!messageIds.length) return;
  await db
    .update(contentTextSnapshots)
    .set({ snapshotStatus: status })
    .where(
      and(
        eq(contentTextSnapshots.sourceSurface, "ai_studio"),
        inArray(contentTextSnapshots.labTurnId, messageIds)
      )
    );
}

async function truncateHistoryFrom(
  entry: { id: string; documentId: string; mode: string },
  includeTarget: boolean,
  status: "trashed_by_user" | "abandoned_by_reset"
) {
  const orderedEntries = await db
    .select({ id: aiChatHistory.id })
    .from(aiChatHistory)
    .where(and(eq(aiChatHistory.documentId, entry.documentId), eq(aiChatHistory.mode, entry.mode)))
    .orderBy(aiChatHistory.createdAt);
  const targetIndex = orderedEntries.findIndex((item) => item.id === entry.id);
  if (targetIndex < 0) return;
  const ids = orderedEntries.slice(targetIndex + (includeTarget ? 0 : 1)).map((item) => item.id);
  if (!ids.length) return;
  await markStudioSnapshots(ids, status);
  await db.delete(aiChatHistory).where(inArray(aiChatHistory.id, ids));
}

// GET /api/ai/chat-history?documentId=xxx — load history for a document
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const documentId = url.searchParams.get("documentId");
  const mode = url.searchParams.get("mode");
  if (!documentId) {
    return NextResponse.json(
      { error: "documentId required" },
      { status: 400 }
    );
  }

  const entries = await db
    .select()
    .from(aiChatHistory)
    .where(
      mode
        ? and(eq(aiChatHistory.documentId, documentId), eq(aiChatHistory.mode, mode))
        : eq(aiChatHistory.documentId, documentId)
    )
    .orderBy(aiChatHistory.createdAt);

  return NextResponse.json(entries);
}

// POST /api/ai/chat-history — append an entry
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { documentId, entryType, role, content, mode, metadata } = await req.json();

  if (!documentId || !entryType || !mode) {
    return NextResponse.json(
      { error: "documentId, entryType, and mode are required" },
      { status: 400 }
    );
  }

  const document = await db.query.documents.findFirst({
    where: eq(documents.id, documentId),
  });
  if (!document || document.ownerId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = nanoid(12);
  const createdAt = new Date();
  let storedMetadata: StudioTurnMetadata = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? metadata as StudioTurnMetadata
    : {};
  await db.insert(aiChatHistory).values({
    id,
    documentId,
    entryType,
    role: role || null,
    content: content || null,
    metadata: Object.keys(storedMetadata).length ? JSON.stringify(storedMetadata) : null,
    mode,
    createdAt,
  });

  const turn = storedMetadata.studioTurn;
  if (
    mode === "studio" &&
    role === "assistant" &&
    content?.trim() &&
    turn?.conversationId &&
    turn.userMessageId &&
    turn.generationStatus !== "stopped" &&
    shouldCaptureStudioPlotLineage(turn.requestIntent) &&
    Number.isInteger(turn.turnIndex)
  ) {
    try {
      const studioLineage = await captureStudioPlotSnapshots({
        documentId,
        createdBy: session.user.id,
        assistantMessageId: id,
        userMessageId: turn.userMessageId,
        conversationId: turn.conversationId,
        turnIndex: turn.turnIndex as number,
        textRaw: content,
        modelId: turn.modelId,
        promptTemplateId: turn.promptTemplateId,
        promptTemplateHash: turn.promptTemplateHash,
        contextReceipt: {
          conversationInstructionVersion: storedMetadata.conversationInstructionVersion ?? null,
          conversationInstructionsLocked: storedMetadata.conversationInstructionsLocked ?? false,
          sources: storedMetadata.sources ?? [],
        },
      });
      storedMetadata = { ...storedMetadata, studioLineage };
      await db
        .update(aiChatHistory)
        .set({ metadata: JSON.stringify(storedMetadata) })
        .where(eq(aiChatHistory.id, id));
    } catch (error) {
      console.warn("AI Studio lineage capture failed", {
        documentId,
        assistantMessageId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return NextResponse.json({ id, createdAt: createdAt.toISOString(), metadata: storedMetadata });
}

// PATCH /api/ai/chat-history — edit one persisted message.
export async function PATCH(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, content, truncateLater } = (await req.json().catch(() => ({}))) as {
    id?: string;
    content?: string;
    truncateLater?: boolean;
  };
  if (!id || !content?.trim()) {
    return NextResponse.json({ error: "id and content are required" }, { status: 400 });
  }

  const entry = await db.query.aiChatHistory.findFirst({
    where: eq(aiChatHistory.id, id),
  });
  if (!entry) return NextResponse.json({ error: "Message not found" }, { status: 404 });
  const doc = await db.query.documents.findFirst({
    where: eq(documents.id, entry.documentId),
  });
  if (!doc || doc.ownerId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await db
    .update(aiChatHistory)
    .set({ content: content.trim() })
    .where(eq(aiChatHistory.id, id));
  let storedMetadata = parseStoredMetadata(entry.metadata);
  const turn = storedMetadata.studioTurn;
  if (
    entry.mode === "studio" &&
    entry.role === "assistant" &&
    turn?.conversationId &&
    turn.userMessageId &&
    turn.generationStatus !== "stopped" &&
    shouldCaptureStudioPlotLineage(turn.requestIntent) &&
    Number.isInteger(turn.turnIndex)
  ) {
    try {
      const studioLineage = await captureStudioPlotSnapshots({
        documentId: entry.documentId,
        createdBy: session.user.id,
        assistantMessageId: entry.id,
        userMessageId: turn.userMessageId,
        conversationId: turn.conversationId,
        turnIndex: turn.turnIndex as number,
        textRaw: content.trim(),
        modelId: turn.modelId,
        promptTemplateId: turn.promptTemplateId,
        promptTemplateHash: turn.promptTemplateHash,
        contextReceipt: {
          conversationInstructionVersion: storedMetadata.conversationInstructionVersion ?? null,
          conversationInstructionsLocked: storedMetadata.conversationInstructionsLocked ?? false,
          sources: storedMetadata.sources ?? [],
        },
      });
      storedMetadata = { ...storedMetadata, studioLineage, studioEditedAt: new Date().toISOString() };
      await db
        .update(aiChatHistory)
        .set({ metadata: JSON.stringify(storedMetadata) })
        .where(eq(aiChatHistory.id, id));
    } catch (error) {
      console.warn("AI Studio edited-message lineage capture failed", {
        documentId: entry.documentId,
        assistantMessageId: entry.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (truncateLater && entry.mode === "studio") {
    await truncateHistoryFrom(entry, false, "abandoned_by_reset");
  }
  return NextResponse.json({ ok: true, metadata: storedMetadata });
}

// DELETE /api/ai/chat-history — delete a single entry by id, OR clear all
// entries for a document. Caller passes one of:
//   ?id=<entryId>           → delete that one row (used by Discard)
//   ?documentId=<docId>     → delete every row for that doc (used by Clear)
// Both require the caller to own the parent document.
export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const fromId = url.searchParams.get("fromId");
  const documentId = url.searchParams.get("documentId");
  const afterId = url.searchParams.get("afterId");
  const mode = url.searchParams.get("mode");

  if (afterId) {
    const entry = await db.query.aiChatHistory.findFirst({
      where: eq(aiChatHistory.id, afterId),
    });
    if (!entry) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    const doc = await db.query.documents.findFirst({
      where: eq(documents.id, entry.documentId),
    });
    if (!doc || doc.ownerId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await truncateHistoryFrom({ ...entry, mode: mode ?? entry.mode }, false, "abandoned_by_reset");
    return NextResponse.json({ ok: true });
  }

  if (fromId) {
    const entry = await db.query.aiChatHistory.findFirst({
      where: eq(aiChatHistory.id, fromId),
    });
    if (!entry) return NextResponse.json({ ok: true });
    const doc = await db.query.documents.findFirst({
      where: eq(documents.id, entry.documentId),
    });
    if (!doc || doc.ownerId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await truncateHistoryFrom({ ...entry, mode: mode ?? entry.mode }, true, "trashed_by_user");
    return NextResponse.json({ ok: true });
  }

  if (id) {
    const entry = await db.query.aiChatHistory.findFirst({
      where: eq(aiChatHistory.id, id),
    });
    if (!entry) {
      return NextResponse.json({ ok: true });
    }
    const doc = await db.query.documents.findFirst({
      where: eq(documents.id, entry.documentId),
    });
    if (!doc || doc.ownerId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await markStudioSnapshots([entry.id], "trashed_by_user");
    await db.delete(aiChatHistory).where(eq(aiChatHistory.id, id));
    return NextResponse.json({ ok: true });
  }

  if (documentId) {
    const doc = await db.query.documents.findFirst({
      where: eq(documents.id, documentId),
    });
    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }
    if (doc.ownerId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const clearingEntries = await db
      .select({ id: aiChatHistory.id })
      .from(aiChatHistory)
      .where(
        mode
          ? and(eq(aiChatHistory.documentId, documentId), eq(aiChatHistory.mode, mode))
          : eq(aiChatHistory.documentId, documentId)
      );
    await markStudioSnapshots(clearingEntries.map((item) => item.id), "abandoned_by_reset");
    await db
      .delete(aiChatHistory)
      .where(
        mode
          ? and(eq(aiChatHistory.documentId, documentId), eq(aiChatHistory.mode, mode))
          : eq(aiChatHistory.documentId, documentId)
      );
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json(
    { error: "id, fromId, afterId, or documentId required" },
    { status: 400 }
  );
}
