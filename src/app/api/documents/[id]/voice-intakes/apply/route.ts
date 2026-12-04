import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { appendTiptapDocument } from "@/lib/ad-lab";
import { taggedToTiptapJson } from "@/lib/ai/tagged-tiptap";
import { db, getDb } from "@/lib/db";
import {
  documents,
  documentVersions,
  tabs,
  voiceIntakeApplyReceipts,
} from "@/lib/db/schema";
import { contentHash } from "@/lib/saveTrace";
import {
  validateVoiceContextAnalysis,
  VOICE_CONTEXT_ANALYZER_PROMPT_VERSION,
  type VoiceTranscriptAnalysis,
} from "@/lib/voice-context";
import {
  buildStoryVoiceTargets,
  fetchRecorderTake,
  normalizeVoiceSegments,
  STORY_VOICE_CONTEXT,
} from "@/lib/voice-context/server";

export const runtime = "nodejs";

const ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableValue(entry)])
  );
}

function sha256(value: unknown) {
  const serialized = typeof value === "string" ? value : JSON.stringify(stableValue(value));
  return createHash("sha256").update(serialized).digest("hex");
}

function parseReceiptResult(resultJson: string) {
  try {
    return JSON.parse(resultJson) as Record<string, unknown>;
  } catch {
    return { ok: true };
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, session.user.id)),
    columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const approvalId = typeof body.approvalId === "string" ? body.approvalId : "";
  const takeId = typeof body.takeId === "string" ? body.takeId : "";
  if (
    body.context !== STORY_VOICE_CONTEXT
    || !ID_RE.test(approvalId)
    || !ID_RE.test(takeId)
    || !body.analysis
    || typeof body.analysis !== "object"
  ) {
    return NextResponse.json({ error: "Invalid Smart Mic approval." }, { status: 400 });
  }

  const record = await fetchRecorderTake(id, session.user.email, takeId).catch((cause) => ({
    fetchError: cause instanceof Error ? cause.message : "Saved recording could not be loaded.",
  }));
  if (!record || "fetchError" in record) {
    return NextResponse.json({ error: record?.fetchError || "Saved recording was not found." }, { status: 502 });
  }
  const transcript = typeof record.rawTranscript === "string" ? record.rawTranscript.trim() : "";
  if (record.status !== "ready" || !transcript) {
    return NextResponse.json({ error: "This recording is not ready to apply." }, { status: 409 });
  }

  const transcriptSegments = normalizeVoiceSegments(record.transcriptSegments, transcript);
  const targetCatalog = await buildStoryVoiceTargets(id);
  const analysis = body.analysis as VoiceTranscriptAnalysis;
  try {
    validateVoiceContextAnalysis({
      selectedContext: STORY_VOICE_CONTEXT,
      activeTab: null,
      activeSelection: null,
      currentMacroMemory: "",
      currentLivingBrief: "",
      targetCatalog,
      transcriptSegments,
    }, analysis);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Smart Mic approval failed validation.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const readyChanges = analysis.changes.filter(
    (change) => change.disposition === "ready"
      && change.operation === "append"
      && !!change.targetRef
      && !!change.proposedTaggedText.trim()
  );
  if (readyChanges.length === 0) {
    return NextResponse.json({ error: "There are no supported updates to apply." }, { status: 400 });
  }

  const transcriptHash = sha256(transcript);
  const proposalHash = sha256({ analysis, takeId, context: STORY_VOICE_CONTEXT });
  const existing = await db.query.voiceIntakeApplyReceipts.findFirst({
    where: and(
      eq(voiceIntakeApplyReceipts.documentId, id),
      eq(voiceIntakeApplyReceipts.approvalId, approvalId)
    ),
  });
  if (existing) {
    if (
      existing.takeId !== takeId
      || existing.transcriptHash !== transcriptHash
    ) {
      return NextResponse.json({ error: "This approval ID was already used for different content." }, { status: 409 });
    }
    return NextResponse.json({
      ...parseReceiptResult(existing.resultJson),
      replayed: true,
      alreadyApplied: true,
    });
  }

  const grouped = new Map<string, typeof readyChanges>();
  for (const change of readyChanges) {
    const targetRef = change.targetRef as string;
    grouped.set(targetRef, [...(grouped.get(targetRef) ?? []), change]);
  }

  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const receiptId = `voice_apply_${nanoid(12)}`;
  try {
    const result = getDb().transaction((tx) => {
      tx.insert(voiceIntakeApplyReceipts).values({
        id: receiptId,
        documentId: id,
        approvalId,
        takeId,
        context: STORY_VOICE_CONTEXT,
        analyzerVersion: VOICE_CONTEXT_ANALYZER_PROMPT_VERSION,
        transcriptHash,
        proposalHash,
        resultJson: "{}",
        appliedBy: session.user.id,
        appliedAt: now,
      }).run();

      const appliedTabs: Array<{
        tabId: string;
        tabType: string;
        label: string;
        changeCount: number;
        beforeHash: string;
        afterHash: string;
        versionId: string;
      }> = [];

      for (const [targetRef, changes] of grouped) {
        const tabId = targetRef.startsWith("tab:") ? targetRef.slice(4) : "";
        const target = targetCatalog.find((item) => item.targetRef === targetRef);
        if (!tabId || !target || !["source_notes", "characters", "locations"].includes(target.kind)) {
          throw new Error("Smart Mic returned an invalid V1 destination.");
        }
        const current = tx
          .select({ id: tabs.id, type: tabs.type, title: tabs.title, content: tabs.content })
          .from(tabs)
          .where(and(eq(tabs.id, tabId), eq(tabs.documentId, id)))
          .get();
        if (!current || !["series_overview", "characters", "locations"].includes(current.type)) {
          throw new Error("A Smart Mic destination tab is missing or unsupported.");
        }
        let nextContent = current.content ?? null;
        for (const change of changes) {
          nextContent = appendTiptapDocument(nextContent, taggedToTiptapJson(change.proposedTaggedText));
        }
        const savedContent = nextContent ?? current.content ?? JSON.stringify({ type: "doc", content: [] });
        tx.update(tabs)
          .set({ content: savedContent, updatedAt: now })
          .where(and(eq(tabs.id, tabId), eq(tabs.documentId, id)))
          .run();
        const versionId = nanoid();
        tx.insert(documentVersions).values({
          id: versionId,
          documentId: id,
          tabId,
          content: savedContent,
          createdBy: session.user.id,
          createdAt: now,
        }).run();
        appliedTabs.push({
          tabId,
          tabType: current.type,
          label: current.type === "series_overview" ? "Summary" : current.title,
          changeCount: changes.length,
          beforeHash: contentHash(current.content ?? ""),
          afterHash: contentHash(savedContent),
          versionId,
        });
      }

      tx.update(documents).set({ updatedAt: now }).where(eq(documents.id, id)).run();
      const response = {
        ok: true,
        receiptId,
        approvalId,
        takeId,
        appliedAt: now.toISOString(),
        appliedTabs,
        changeCount: readyChanges.length,
      };
      tx.update(voiceIntakeApplyReceipts)
        .set({ resultJson: JSON.stringify(response) })
        .where(eq(voiceIntakeApplyReceipts.id, receiptId))
        .run();
      return response;
    });
    return NextResponse.json({ ...result, replayed: false });
  } catch (cause) {
    const raced = await db.query.voiceIntakeApplyReceipts.findFirst({
      where: and(
        eq(voiceIntakeApplyReceipts.documentId, id),
        eq(voiceIntakeApplyReceipts.approvalId, approvalId)
      ),
    });
    if (
      raced
      && raced.takeId === takeId
      && raced.transcriptHash === transcriptHash
    ) {
      return NextResponse.json({
        ...parseReceiptResult(raced.resultJson),
        replayed: true,
        alreadyApplied: true,
      });
    }
    const message = cause instanceof Error ? cause.message : "The approved Smart Mic updates could not be saved.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
