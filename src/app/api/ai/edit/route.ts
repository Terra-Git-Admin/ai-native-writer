import { createHash } from "node:crypto";
import { streamText } from "ai";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { documents, predefinedBulkRuns, prompts } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { getAIModel, getReasoningProviderOptions } from "@/lib/ai/providers";
import { RETIRED_AI_MODES } from "@/lib/feature-lifecycle";
import { logTrace } from "@/lib/saveTrace";
import {
  EDIT_SYSTEM_PROMPT,
  DRAFT_SYSTEM_PROMPT,
  FEEDBACK_SYSTEM_PROMPT,
  FORMAT_SYSTEM_PROMPT,
  CHAT_SYSTEM_PROMPT,
  AI_STUDIO_SYSTEM_PROMPT,
  AI_STUDIO_PROMPT_VERSION,
  WORLD_STATE_SYSTEM_PROMPT,
  BEAT_GEN_SYSTEM_PROMPT,
  CAUSALITY_SYSTEM_PROMPT,
  PLOT_SYNTH_SYSTEM_PROMPT,
  CONTINUATION_STATE_SYSTEM_PROMPT,
  CONTINUATION_BEAT_SYSTEM_PROMPT,
  CONTINUATION_LOGIC_SYSTEM_PROMPT,
  CONTINUATION_SYNTH_SYSTEM_PROMPT,
  PREDEFINED_LAB_BEATS_PROMPT,
  PREDEFINED_LAB_DRAFT_PROMPT,
  PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
  PREDEFINED_LAB_DIALOGUE_DESIGN_PROMPT,
  PREDEFINED_LAB_DIALOGUE_PASS_PROMPT,
  PREDEFINED_LAB_VISUAL_PASS_PROMPT,
  PREDEFINED_LAB_ITERATE_PROMPT,
  AD_LAB_BEATS_PROMPT,
  AD_LAB_DIALOGUE_DESIGN_PROMPT,
  AD_LAB_DRAFT_PROMPT,
  AD_LAB_ITERATE_PROMPT,
  AD_LAB_DIALOGUE_PASS_PROMPT,
  PLOT_LAB_CHAT_SYSTEM_PROMPT,
  PLOT_LAB_CHARACTER_ANALYST_SYSTEM_PROMPT,
  PLOT_LAB_CONTINUITY_AUDIT_SYSTEM_PROMPT,
  PLOT_LAB_FINAL_PLOT_SYSTEM_PROMPT,
  PLOT_LAB_PAYWALL_ARCHITECT_SYSTEM_PROMPT,
  PLOT_LAB_PREMISE_BRIDGE_SYSTEM_PROMPT,
  PLOT_LAB_RUNWAY_SKETCH_SYSTEM_PROMPT,
  PLOT_LAB_SAVE_PREVIEW_SYSTEM_PROMPT,
  PLOT_LAB_SOURCE_SOUL_SCAN_SYSTEM_PROMPT,
  PLOT_LAB_UNIVERSE_BUILDER_SYSTEM_PROMPT,
} from "@/lib/ai/prompts";
import {
  getActivePredefinedLabDialogueGuide,
  getActivePredefinedLabDialogueReferencePack,
} from "@/lib/ai/predefined-lab-dialogue-guide";
import {
  getPlotLabAccess,
  isPlotLabStage2Enabled,
  isPlotLabStage2Mode,
} from "@/lib/plot-lab/access";
import {
  composePromptForOrientation,
  CONTENT_PROFILE_CONTRACT_VERSION,
} from "@/lib/ai/content-profile";
import { parseDocumentOrientation } from "@/lib/document-orientation";
import { isAdLabEnabled } from "@/lib/ad-lab-flags";

type Mode =
  | "edit" | "draft" | "feedback" | "format" | "chat" | "studio"
  | "pipe_world_state" | "pipe_beat_gen" | "pipe_causality" | "pipe_plot_synth"
  | "pipe_continuation_state" | "pipe_continuation_beats" | "pipe_continuation_logic" | "pipe_continuation_synth"
  | "predef_lab_beats" | "predef_lab_dialogue_design" | "predef_lab_draft" | "predef_lab_iterate" | "predef_lab_intention_repair" | "predef_lab_dialogue_pass" | "predef_lab_visual_pass"
  | "ad_lab_beats" | "ad_lab_dialogue_design" | "ad_lab_draft" | "ad_lab_iterate" | "ad_lab_dialogue_pass"
  | "plot_lab_chat" | "plot_lab_source_soul_scan" | "plot_lab_character_analyst" | "plot_lab_continuity_audit"
  | "plot_lab_paywall_architect" | "plot_lab_premise_bridge" | "plot_lab_universe_builder" | "plot_lab_runway_sketch"
  | "plot_lab_save_preview" | "plot_lab_final_plot";

const FALLBACK_PROMPTS: Record<Mode, string> = {
  edit: EDIT_SYSTEM_PROMPT,
  draft: DRAFT_SYSTEM_PROMPT,
  feedback: FEEDBACK_SYSTEM_PROMPT,
  format: FORMAT_SYSTEM_PROMPT,
  chat: CHAT_SYSTEM_PROMPT,
  studio: AI_STUDIO_SYSTEM_PROMPT,
  pipe_world_state: WORLD_STATE_SYSTEM_PROMPT,
  pipe_beat_gen:    BEAT_GEN_SYSTEM_PROMPT,
  pipe_causality:   CAUSALITY_SYSTEM_PROMPT,
  pipe_plot_synth:  PLOT_SYNTH_SYSTEM_PROMPT,
  pipe_continuation_state: CONTINUATION_STATE_SYSTEM_PROMPT,
  pipe_continuation_beats: CONTINUATION_BEAT_SYSTEM_PROMPT,
  pipe_continuation_logic: CONTINUATION_LOGIC_SYSTEM_PROMPT,
  pipe_continuation_synth: CONTINUATION_SYNTH_SYSTEM_PROMPT,
  predef_lab_beats: PREDEFINED_LAB_BEATS_PROMPT,
  predef_lab_dialogue_design: PREDEFINED_LAB_DIALOGUE_DESIGN_PROMPT,
  predef_lab_draft: PREDEFINED_LAB_DRAFT_PROMPT,
  predef_lab_iterate: PREDEFINED_LAB_ITERATE_PROMPT,
  predef_lab_intention_repair: PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
  predef_lab_dialogue_pass: PREDEFINED_LAB_DIALOGUE_PASS_PROMPT,
  predef_lab_visual_pass: PREDEFINED_LAB_VISUAL_PASS_PROMPT,
  ad_lab_beats: AD_LAB_BEATS_PROMPT,
  ad_lab_dialogue_design: AD_LAB_DIALOGUE_DESIGN_PROMPT,
  ad_lab_draft: AD_LAB_DRAFT_PROMPT,
  ad_lab_iterate: AD_LAB_ITERATE_PROMPT,
  ad_lab_dialogue_pass: AD_LAB_DIALOGUE_PASS_PROMPT,
  plot_lab_chat: PLOT_LAB_CHAT_SYSTEM_PROMPT,
  plot_lab_source_soul_scan: PLOT_LAB_SOURCE_SOUL_SCAN_SYSTEM_PROMPT,
  plot_lab_character_analyst: PLOT_LAB_CHARACTER_ANALYST_SYSTEM_PROMPT,
  plot_lab_continuity_audit: PLOT_LAB_CONTINUITY_AUDIT_SYSTEM_PROMPT,
  plot_lab_paywall_architect: PLOT_LAB_PAYWALL_ARCHITECT_SYSTEM_PROMPT,
  plot_lab_premise_bridge: PLOT_LAB_PREMISE_BRIDGE_SYSTEM_PROMPT,
  plot_lab_universe_builder: PLOT_LAB_UNIVERSE_BUILDER_SYSTEM_PROMPT,
  plot_lab_runway_sketch: PLOT_LAB_RUNWAY_SKETCH_SYSTEM_PROMPT,
  plot_lab_save_preview: PLOT_LAB_SAVE_PREVIEW_SYSTEM_PROMPT,
  plot_lab_final_plot: PLOT_LAB_FINAL_PLOT_SYSTEM_PROMPT,
};
const VALID_MODES: ReadonlySet<string> = new Set<Mode>([
  "edit",
  "draft",
  "feedback",
  "format",
  "chat",
  "studio",
  "pipe_world_state",
  "pipe_beat_gen",
  "pipe_causality",
  "pipe_plot_synth",
  "pipe_continuation_state",
  "pipe_continuation_beats",
  "pipe_continuation_logic",
  "pipe_continuation_synth",
  "predef_lab_beats",
  "predef_lab_dialogue_design",
  "predef_lab_draft",
  "predef_lab_iterate",
  "predef_lab_intention_repair",
  "predef_lab_dialogue_pass",
  "predef_lab_visual_pass",
  "ad_lab_beats",
  "ad_lab_dialogue_design",
  "ad_lab_draft",
  "ad_lab_iterate",
  "ad_lab_dialogue_pass",
  "plot_lab_chat",
  "plot_lab_source_soul_scan",
  "plot_lab_character_analyst",
  "plot_lab_continuity_audit",
  "plot_lab_paywall_architect",
  "plot_lab_premise_bridge",
  "plot_lab_universe_builder",
  "plot_lab_runway_sketch",
  "plot_lab_save_preview",
  "plot_lab_final_plot",
]);

const ADMIN_ONLY_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "pipe_continuation_state",
  "pipe_continuation_beats",
  "pipe_continuation_logic",
  "pipe_continuation_synth",
]);
const PREDEFINED_LAB_FORCED_GEMINI_31_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "predef_lab_dialogue_design",
  "predef_lab_intention_repair",
]);
const PREDEFINED_LAB_ENHANCER_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "predef_lab_dialogue_pass",
  "predef_lab_visual_pass",
]);
const PREDEFINED_LAB_PERFORMANCE_GUIDE_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "predef_lab_dialogue_design",
  "predef_lab_draft",
  "predef_lab_iterate",
  "predef_lab_dialogue_pass",
  "predef_lab_visual_pass",
]);
const PLOT_LAB_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "plot_lab_chat",
  "plot_lab_source_soul_scan",
  "plot_lab_character_analyst",
  "plot_lab_continuity_audit",
  "plot_lab_paywall_architect",
  "plot_lab_premise_bridge",
  "plot_lab_universe_builder",
  "plot_lab_runway_sketch",
  "plot_lab_save_preview",
  "plot_lab_final_plot",
]);
const AD_LAB_MODES: ReadonlySet<Mode> = new Set<Mode>([
  "ad_lab_beats", "ad_lab_dialogue_design", "ad_lab_draft", "ad_lab_iterate", "ad_lab_dialogue_pass",
]);

async function getSystemPrompt(mode: Mode): Promise<{ content: string; source: "code_dev" | "db" | "fallback" }> {
  const row = await db.query.prompts.findFirst({
    where: eq(prompts.id, mode),
  });
  const useCodePrompt = (PLOT_LAB_MODES.has(mode) || AD_LAB_MODES.has(mode)) && process.env.NODE_ENV !== "production";
  const dbDiffersFromCode = Boolean(row?.content && row.content !== FALLBACK_PROMPTS[mode]);
  const source = useCodePrompt ? "code_dev" : row?.content ? "db" : "fallback";
  logTrace("ai.edit.prompt_resolved", { mode, source });
  if (PLOT_LAB_MODES.has(mode) && dbDiffersFromCode) {
    logTrace("ai.edit.plot_lab_prompt_db_differs_from_code", {
      mode,
      source,
      dbLength: row?.content?.length ?? 0,
      codeLength: FALLBACK_PROMPTS[mode].length,
    });
  }
  return {
    content: useCodePrompt ? FALLBACK_PROMPTS[mode] : row?.content || FALLBACK_PROMPTS[mode],
    source,
  };
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
    });
  }

  const body = await req.json();
  const {
    messages,
    mode = "edit",
    modelId,
    thinking = true,
    documentId,
  } = body as {
    messages: { role: "user" | "assistant"; content: string }[];
    mode?: string;
    modelId?: string;
    thinking?: boolean;
    documentId?: string;
  };

  if (!messages || messages.length === 0) {
    return new Response(
      JSON.stringify({ error: "messages array is required" }),
      { status: 400 }
    );
  }

  const resolvedMode = typeof mode === "string" ? mode : "edit";
  if (!VALID_MODES.has(resolvedMode)) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
  }
  const safeMode = resolvedMode as Mode;
  if (RETIRED_AI_MODES.has(safeMode)) {
    return new Response(
      JSON.stringify({ error: "This AI workflow has been retired.", code: "FEATURE_RETIRED" }),
      { status: 410 }
    );
  }
  const isAdmin = (session.user as { role?: string } | undefined)?.role === "admin";
  if (documentId && safeMode.startsWith("predef_lab_")) {
    const activeBulkRun = await db.query.predefinedBulkRuns.findFirst({
      where: and(
        eq(predefinedBulkRuns.documentId, documentId),
        inArray(predefinedBulkRuns.status, ["pending", "running", "paused"])
      ),
    });
    if (activeBulkRun) {
      return new Response(JSON.stringify({
        error: "Bulk generation is active for this document.",
        code: "PREDEFINED_BULK_ACTIVE",
        runId: activeBulkRun.id,
      }), { status: 409 });
    }
  }
  if (ADMIN_ONLY_MODES.has(safeMode) && !isAdmin) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
  }
  if (PLOT_LAB_MODES.has(safeMode)) {
    if (!documentId) {
      return new Response(JSON.stringify({ error: "documentId is required" }), { status: 400 });
    }
    if (isPlotLabStage2Mode(safeMode) && !isPlotLabStage2Enabled()) {
      return new Response(JSON.stringify({ error: "Plot Lab Stage 2 is not enabled" }), { status: 403 });
    }
    const plotLabAccess = await getPlotLabAccess(session, { documentId });
    if (!plotLabAccess.canUsePlotLab) {
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
    }
  }
  if (AD_LAB_MODES.has(safeMode)) {
    if (!isAdLabEnabled()) {
      return new Response(JSON.stringify({ error: "Ad Lab is not enabled" }), { status: 404 });
    }
    if (!documentId) {
      return new Response(JSON.stringify({ error: "documentId is required" }), { status: 400 });
    }
    const sourceDocument = await db.query.documents.findFirst({
      where: eq(documents.id, documentId),
      columns: { ownerId: true },
    });
    if (!sourceDocument) {
      return new Response(JSON.stringify({ error: "Series not found" }), { status: 404 });
    }
    if (sourceDocument.ownerId !== session.user.id && !isAdmin) {
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
    }
  }

  const orientation = documentId
    ? parseDocumentOrientation((await db.query.documents.findFirst({ where: eq(documents.id, documentId) }))?.orientation)
    : "portrait";
  const resolvedSystemPrompt = await getSystemPrompt(safeMode);
  const baseSystemPrompt = composePromptForOrientation(
    resolvedSystemPrompt.content,
    safeMode,
    orientation
  );
  const dialogueGuide =
    PREDEFINED_LAB_PERFORMANCE_GUIDE_MODES.has(safeMode)
      ? await getActivePredefinedLabDialogueGuide()
      : "";
  const dialogueReferencePack =
    safeMode === "predef_lab_dialogue_design" || safeMode === "predef_lab_dialogue_pass"
      ? await getActivePredefinedLabDialogueReferencePack()
      : "";
  const systemPrompt =
    safeMode === "predef_lab_dialogue_design"
      ? baseSystemPrompt
      : safeMode === "predef_lab_dialogue_pass"
      ? `${baseSystemPrompt}\n\n## Dialogue Quality Guide\n${dialogueGuide}\n\n## Dialogue Reference Pack\n${dialogueReferencePack}`
    : safeMode === "predef_lab_draft" || safeMode === "predef_lab_iterate" || safeMode === "predef_lab_visual_pass"
      ? `${baseSystemPrompt}\n\n## Final-Export Performance Guide\n${dialogueGuide}`
      : baseSystemPrompt;
  const preparedMessages =
    safeMode === "predef_lab_dialogue_design"
      ? messages.map((message, index) => {
          if (index !== 0 || message.role !== "user") return message;
          const supplementalContext = `## Dialogue Quality Guide\n${dialogueGuide}\n\n## Dialogue Reference Pack\n${dialogueReferencePack}`;
          return {
            ...message,
            content: message.content.includes("## Approved / Current Key Beats")
              ? message.content.replace(
                  "## Approved / Current Key Beats",
                  `${supplementalContext}\n\n## Approved / Current Key Beats`
                )
              : `${message.content}\n\n${supplementalContext}`,
          };
        })
      : messages;

  try {
    const requestedModelId =
      PREDEFINED_LAB_ENHANCER_MODES.has(safeMode) || PREDEFINED_LAB_FORCED_GEMINI_31_MODES.has(safeMode)
        ? "gemini-3.1-pro-preview"
        : modelId || "gpt-5.2";
    const effectiveThinking =
      PREDEFINED_LAB_ENHANCER_MODES.has(safeMode) || PREDEFINED_LAB_FORCED_GEMINI_31_MODES.has(safeMode)
        ? true
        : thinking;
    const model = await getAIModel(requestedModelId, effectiveThinking);
    logTrace("ai.edit.model_resolved", {
      mode: safeMode,
      orientation,
      contentProfileContractVersion:
        orientation === "landscape" ? CONTENT_PROFILE_CONTRACT_VERSION : null,
      requestedModelId: modelId || null,
      modelId: requestedModelId,
      forcedProvider:
        PREDEFINED_LAB_ENHANCER_MODES.has(safeMode) || PREDEFINED_LAB_FORCED_GEMINI_31_MODES.has(safeMode)
          ? "google"
          : null,
    });

    const streamOptions: Parameters<typeof streamText>[0] = {
      model,
      abortSignal: req.signal,
      system: systemPrompt,
      messages: preparedMessages.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      providerOptions: PREDEFINED_LAB_ENHANCER_MODES.has(safeMode) || safeMode === "predef_lab_intention_repair"
        ? { google: { thinkingConfig: { thinkingLevel: "high" } } }
        : getReasoningProviderOptions(requestedModelId, effectiveThinking),
    };

    const result = streamText(streamOptions);
    if (safeMode === "studio") {
      const promptHash = createHash("sha256").update(systemPrompt).digest("hex");
      const requestHash = createHash("sha256")
        .update(JSON.stringify({ system: systemPrompt, messages: streamOptions.messages }))
        .digest("hex");
      return result.toTextStreamResponse({
        headers: {
          "x-ai-model-id": requestedModelId,
          "x-ai-prompt-id": "studio",
          "x-ai-prompt-version": AI_STUDIO_PROMPT_VERSION,
          "x-ai-prompt-source": resolvedSystemPrompt.source,
          "x-ai-prompt-sha256": promptHash,
          "x-ai-request-sha256": requestHash,
        },
      });
    }
    return result.toTextStreamResponse();
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI error";
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
}
