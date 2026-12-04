import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { generateText } from "ai";

import { auth } from "@/lib/auth";
import { getAIModel } from "@/lib/ai/providers";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { db } from "@/lib/db";
import { documents, tabs } from "@/lib/db/schema";
import { contentHash } from "@/lib/saveTrace";
import {
  buildVoiceContextAnalyzerUserPrompt,
  validateVoiceContextAnalysis,
  VOICE_CONTEXT_ANALYZER_OUTPUT,
  VOICE_CONTEXT_ANALYZER_SYSTEM_PROMPT,
  type VoiceContextAnalyzerInput,
  type VoiceMacroContext,
  type VoiceTargetKind,
  type VoiceTranscriptSegment,
} from "@/lib/voice-context";

export const runtime = "nodejs";

const CONTEXT_TARGETS: Record<VoiceMacroContext, Record<string, VoiceTargetKind>> = {
  story_context: {
    series_overview: "source_notes",
    characters: "characters",
    locations: "locations",
  },
  plots: {
    microdrama_plots: "microdrama_plots",
    episode_sketches: "episode_sketches",
  },
  predefined: {
    predefined_episodes: "predefined_episodes",
  },
};

function isContext(value: unknown): value is VoiceMacroContext {
  return value === "story_context" || value === "plots" || value === "predefined";
}

function normalizeSegments(raw: unknown, transcript: string): VoiceTranscriptSegment[] {
  if (Array.isArray(raw)) {
    const normalized = raw.flatMap((item, index) => {
      if (!item || typeof item !== "object") return [];
      const value = item as Record<string, unknown>;
      const text = typeof value.text === "string" ? value.text.trim() : "";
      if (!text) return [];
      const startMs = Number(value.startMs ?? value.start_ms ?? 0);
      const endMs = Number(value.endMs ?? value.end_ms ?? startMs);
      return [{
        id: `seg_${index + 1}`,
        startMs: Number.isFinite(startMs) ? Math.max(0, startMs) : 0,
        endMs: Number.isFinite(endMs) ? Math.max(0, endMs) : 0,
        text,
      }];
    });
    if (normalized.length > 0) return normalized;
  }
  return [{ id: "seg_1", startMs: 0, endMs: 0, text: transcript.trim() }];
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, session.user.id)),
    columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const selectedContext = body.context;
  const transcript = typeof body.transcript === "string" ? body.transcript.trim() : "";
  if (!isContext(selectedContext) || !transcript) {
    return NextResponse.json({ error: "Context and transcript are required." }, { status: 400 });
  }
  if (selectedContext !== "story_context") {
    return NextResponse.json(
      { error: "Smart Mic V1 currently supports Story Summary only." },
      { status: 400 }
    );
  }

  const rows = await db
    .select({ id: tabs.id, type: tabs.type, title: tabs.title, content: tabs.content })
    .from(tabs)
    .where(eq(tabs.documentId, id));
  const allowed = CONTEXT_TARGETS[selectedContext];
  const targetCatalog = rows.flatMap((tab) => {
    const kind = allowed[tab.type];
    if (!kind) return [];
    const tagged = tiptapJsonToTagged(tab.content ?? null);
    return [{
      targetRef: `tab:${tab.id}`,
      kind,
      label: tab.title,
      stableLocator: `tabType:${tab.type}`,
      baselineHash: contentHash(tab.content ?? ""),
      currentTaggedText: tagged.slice(0, 60_000),
      containsCommentMarks: (tab.content ?? "").includes("commentMark"),
    }];
  });

  const active = body.activeTab;
  const activeTab = active && typeof active === "object"
    ? {
        id: String((active as Record<string, unknown>).id ?? ""),
        type: String((active as Record<string, unknown>).type ?? ""),
        title: String((active as Record<string, unknown>).title ?? ""),
      }
    : null;
  const selection = typeof body.selectionHint === "string" && body.selectionHint.trim()
    ? { text: body.selectionHint.trim().slice(0, 2_000) }
    : null;
  const input: VoiceContextAnalyzerInput = {
    selectedContext,
    activeTab,
    activeSelection: selection,
    currentMacroMemory: "",
    currentLivingBrief: "",
    targetCatalog,
    transcriptSegments: normalizeSegments(body.transcriptSegments, transcript),
  };

  try {
    const model = await getAIModel("gpt-5.2");
    const result = await generateText({
      model,
      system: VOICE_CONTEXT_ANALYZER_SYSTEM_PROMPT,
      prompt: buildVoiceContextAnalyzerUserPrompt(input),
      output: VOICE_CONTEXT_ANALYZER_OUTPUT,
    });
    const analysis = validateVoiceContextAnalysis(input, result.output);
    return NextResponse.json({
      analysis,
      targets: targetCatalog.map(({ targetRef, kind, label, baselineHash }) => ({
        targetRef,
        kind,
        label,
        baselineHash,
      })),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Smart Mic could not organize this transcript.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

