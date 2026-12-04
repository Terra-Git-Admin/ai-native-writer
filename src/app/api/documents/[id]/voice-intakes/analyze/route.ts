import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { generateText } from "ai";

import { auth } from "@/lib/auth";
import { getAIModel } from "@/lib/ai/providers";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import {
  buildVoiceContextAnalyzerUserPrompt,
  validateVoiceContextAnalysis,
  VOICE_CONTEXT_ANALYZER_OUTPUT,
  VOICE_CONTEXT_ANALYZER_SYSTEM_PROMPT,
  type VoiceContextAnalyzerInput,
} from "@/lib/voice-context";
import {
  buildStoryVoiceTargets,
  fetchRecorderTake,
  normalizeVoiceSegments,
  STORY_VOICE_CONTEXT,
} from "@/lib/voice-context/server";

export const runtime = "nodejs";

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
  const selectedContext = body.context;
  const takeId = typeof body.takeId === "string" ? body.takeId : "";
  if (selectedContext !== STORY_VOICE_CONTEXT || !/^[A-Za-z0-9_-]{1,200}$/.test(takeId)) {
    return NextResponse.json(
      { error: "Smart Mic V1 requires a saved Story Summary recording." },
      { status: 400 }
    );
  }
  const record = await fetchRecorderTake(id, session.user.email, takeId).catch((cause) => ({
    fetchError: cause instanceof Error ? cause.message : "Saved recording could not be loaded.",
  }));
  if (!record || "fetchError" in record) {
    return NextResponse.json({ error: record?.fetchError || "Saved recording was not found." }, { status: 502 });
  }
  const transcript = typeof record.rawTranscript === "string" ? record.rawTranscript.trim() : "";
  if (record.status !== "ready" || !transcript) {
    return NextResponse.json({ error: "This recording is not ready to organize yet." }, { status: 409 });
  }
  const targetCatalog = await buildStoryVoiceTargets(id);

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
    transcriptSegments: normalizeVoiceSegments(record.transcriptSegments, transcript),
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
      takeId,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Smart Mic could not organize this transcript.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

