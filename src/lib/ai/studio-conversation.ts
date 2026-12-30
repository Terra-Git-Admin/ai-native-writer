import { PREDEFINED_PRODUCTION_FACTS_CONTRACT } from "@/lib/ai/predefined-production-facts-contract";
import { PLOT_TIMELINE_CONTRACT } from "@/lib/plot-timeline";

export type StudioContextSourceType = "document_tab" | "attachment";

export interface StudioContextSourceSnapshot {
  id: string;
  title: string;
  type: StudioContextSourceType;
  contentVersion: string;
  content: string;
  sourceKind?: string;
  size?: number;
}

export interface StudioContextState {
  fingerprint: string;
  conversationInstructions: string;
  conversationInstructionVersion: string | null;
  conversationInstructionsLocked: boolean;
  sources: StudioContextSourceSnapshot[];
}

export interface StudioConversationMessage {
  role: "user" | "assistant";
  content: string;
  contextState?: StudioContextState;
  canvasBeatContext?: {
    canvasMessageId: string;
    beatId: string;
    label: string;
    body: string;
    relation: string;
    laneLabel: string;
    stageLabel: string;
    sourceRefs: Array<{ id: string; title: string; type: string }>;
    causes: Array<{ id: string; label: string; relation: string }>;
    effects: Array<{ id: string; label: string; relation: string }>;
    setupPayoffs: Array<{
      id: string;
      label: string;
      direction: "setup" | "payoff";
    }>;
    diagnostics: string[];
  };
}

export type StudioRequestIntent =
  | "explain"
  | "transform"
  | "visualize"
  | "general";

export function shouldCaptureStudioPlotLineage(intent?: StudioRequestIntent): boolean {
  return intent !== "explain" && intent !== "visualize";
}

interface TiptapNode {
  type?: string;
  attrs?: { level?: number };
  content?: TiptapNode[];
  text?: string;
}

function textOf(node: TiptapNode): string {
  if (node.type === "hardBreak") return "\n";
  if (typeof node.text === "string") return node.text;
  return node.content?.map(textOf).join("") ?? "";
}

export function tiptapJsonToStudioText(contentJson: string | null): string {
  if (!contentJson) return "";
  let doc: TiptapNode;
  try {
    doc = JSON.parse(contentJson) as TiptapNode;
  } catch {
    return "";
  }

  const lines: string[] = [];
  const walk = (node: TiptapNode, parent: TiptapNode | null) => {
    if (node.type === "heading") {
      const text = textOf(node).trim();
      if (text) lines.push(text);
      return;
    }
    if (node.type === "paragraph" && parent?.type !== "listItem") {
      const text = textOf(node).trim();
      if (text) lines.push(text);
      return;
    }
    if (node.type === "listItem") {
      const text = textOf(node).trim();
      if (text)
        lines.push(`${parent?.type === "orderedList" ? "1." : "-"} ${text}`);
      return;
    }
    node.content?.forEach((child) => walk(child, node));
  };

  doc.content?.forEach((child) => walk(child, doc));
  return lines.join("\n");
}

export function selectDefaultStudioCanvasTabs<
  T extends { type: string; title?: string; content: string | null; sequenceNumber?: number | null },
>(tabs: T[]): T[] {
  // Legacy episode tabs still occupy the canonical slot after backfill. Keep
  // their individual episodes together and in episode order.
  for (const type of [
    "microdrama_plots", "episode_plot", "predefined_episodes", "reference_episode",
  ]) {
    const matches = tabs.filter((tab) => {
      if (tab.type !== type) return false;
      const text = tiptapJsonToStudioText(tab.content).trim();
      if (!text) return false;
      // Newly seeded canonical tabs contain only their title heading.
      return !(
        text === tab.title?.trim() || text === "Microdrama Plots" || text === "Predefined Episodes"
      );
    });
    if (matches.length) {
      return type === "episode_plot" || type === "reference_episode"
        ? matches.sort((a, b) => (a.sequenceNumber ?? Number.MAX_SAFE_INTEGER) - (b.sequenceNumber ?? Number.MAX_SAFE_INTEGER))
        : matches.slice(0, 1);
    }
  }
  return [];
}

export function selectDefaultStudioCanvasTab<
  T extends { type: string; title?: string; content: string | null; sequenceNumber?: number | null },
>(tabs: T[]): T | null {
  return selectDefaultStudioCanvasTabs(tabs)[0] ?? null;
}

function cdata(value: string): string {
  return `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
}

function xmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function studioContextFingerprintPayload(input: {
  conversationInstructionVersion: string | null;
  conversationInstructionsLocked: boolean;
  sources: Array<Pick<StudioContextSourceSnapshot, "id" | "type" | "contentVersion" | "sourceKind">>;
}): string {
  return JSON.stringify({
    conversationInstructionVersion: input.conversationInstructionVersion,
    conversationInstructionsLocked: input.conversationInstructionsLocked,
    sources: [...input.sources]
      .map((source) => ({
        id: source.id,
        type: source.type,
        contentVersion: source.contentVersion,
        sourceKind: source.sourceKind ?? null,
      }))
      .sort((left, right) =>
        `${left.type}:${left.id}`.localeCompare(`${right.type}:${right.id}`),
      ),
  });
}

export function sameStudioContextSelection(
  left: {
    conversationInstructionVersion: string | null;
    conversationInstructionsLocked: boolean;
    sources: Array<Pick<StudioContextSourceSnapshot, "id" | "type" | "sourceKind">>;
  },
  right: {
    conversationInstructionVersion: string | null;
    conversationInstructionsLocked: boolean;
    sources: Array<Pick<StudioContextSourceSnapshot, "id" | "type" | "sourceKind">>;
  }
): boolean {
  if (left.conversationInstructionVersion !== right.conversationInstructionVersion) return false;
  if (left.conversationInstructionsLocked !== right.conversationInstructionsLocked) return false;
  const keys = (receipt: typeof left) => receipt.sources
    .map((source) => `${source.type}:${source.id}:${source.sourceKind ?? ""}`)
    .sort()
    .join("|");
  return keys(left) === keys(right);
}

export function renderStudioContextUpdate(state: StudioContextState): string {
  const instructions = state.conversationInstructions.trim()
    ? `<conversation_instructions>\n<instruction locked="${state.conversationInstructionsLocked}">\n${cdata(state.conversationInstructions.trim())}\n</instruction>\n</conversation_instructions>`
    : '<conversation_instructions empty="true" />';
  const selectedContext = state.sources.length
    ? `<selected_context>\n${state.sources.map((source) => (
        `<source id="${xmlAttribute(source.id)}" title="${xmlAttribute(source.title)}" type="${source.type}"${source.sourceKind ? ` source_kind="${xmlAttribute(source.sourceKind)}"` : ""} version="${source.contentVersion}">\n${cdata(source.content)}\n</source>`
      )).join("\n\n")}\n</selected_context>`
    : "<selected_context empty=\"true\" />";
  const artifactContracts = [
    state.sources.some((source) => source.sourceKind === "microdrama_plots" || source.sourceKind === "episode_plot")
      ? `<artifact_contract kind="microdrama_plot">\n${cdata(PLOT_TIMELINE_CONTRACT)}\n</artifact_contract>`
      : "",
    state.sources.some((source) => source.sourceKind === "predefined_episodes" || source.sourceKind === "reference_episode")
      ? `<artifact_contract kind="predefined_episode">\n${cdata(PREDEFINED_PRODUCTION_FACTS_CONTRACT)}\n</artifact_contract>`
      : "",
  ].filter(Boolean).join("\n\n");

  return `<context_update fingerprint="${state.fingerprint}" replaces_prior_context="true">\n${instructions}\n\n${selectedContext}${artifactContracts ? `\n\n${artifactContracts}` : ""}\n</context_update>`;
}

export function renderStudioWriterRequest(
  content: string,
  contextState?: StudioContextState,
  canvasBeatContext?: StudioConversationMessage["canvasBeatContext"],
): string {
  const request = `<writer_request>\n${cdata(content)}\n</writer_request>`;
  const selectedBeat = canvasBeatContext
    ? `<selected_canvas_beat canvas_message_id="${xmlAttribute(canvasBeatContext.canvasMessageId)}" beat_id="${xmlAttribute(canvasBeatContext.beatId)}" relation="${xmlAttribute(canvasBeatContext.relation)}" lane="${xmlAttribute(canvasBeatContext.laneLabel)}" stage="${xmlAttribute(canvasBeatContext.stageLabel)}">\n<label>${cdata(canvasBeatContext.label)}</label>\n<body>${cdata(canvasBeatContext.body)}</body>\n<diagnostics>${canvasBeatContext.diagnostics.map(cdata).join(" | ")}</diagnostics>\n<causes>\n${canvasBeatContext.causes.map((beat) => `<beat id="${xmlAttribute(beat.id)}" relation="${xmlAttribute(beat.relation)}">${cdata(beat.label)}</beat>`).join("\n")}\n</causes>\n<effects>\n${canvasBeatContext.effects.map((beat) => `<beat id="${xmlAttribute(beat.id)}" relation="${xmlAttribute(beat.relation)}">${cdata(beat.label)}</beat>`).join("\n")}\n</effects>\n<setup_payoffs>\n${canvasBeatContext.setupPayoffs.map((beat) => `<beat id="${xmlAttribute(beat.id)}" direction="${beat.direction}">${cdata(beat.label)}</beat>`).join("\n")}\n</setup_payoffs>\n<sources>\n${canvasBeatContext.sourceRefs.map((source) => `<source id="${xmlAttribute(source.id)}" title="${xmlAttribute(source.title)}" type="${xmlAttribute(source.type)}" />`).join("\n")}\n</sources>\n</selected_canvas_beat>`
    : "";
  return [
    contextState ? renderStudioContextUpdate(contextState) : "",
    selectedBeat,
    request,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildStudioRequestMessages(
  messages: StudioConversationMessage[],
): Array<{
  role: "user" | "assistant";
  content: string;
}> {
  return messages.map((message) => ({
    role: message.role,
    content:
      message.role === "user"
        ? renderStudioWriterRequest(
            message.content,
            message.contextState,
            message.canvasBeatContext,
          )
        : message.content,
  }));
}

export function classifyStudioRequestIntent(
  value: string,
): StudioRequestIntent {
  const normalized = value.trim().toLowerCase();
  const canvasReference =
    /\b(canvas(?:\s+view)?|visuali[sz](?:e|ation)|causal\s+lanes?|story\s+map|view\s+mode)\b/;
  const negatesCanvas =
    /\b(?:do\s+not|don't|dont|without|no)\b[^.!?\n]{0,40}\b(?:canvas|visuali[sz](?:e|ation)|story\s+map|causal\s+lanes?)\b/.test(
      normalized,
    );
  const asksAboutCanvas =
    /^(?:what|why|how|when|where|who|can|could|would|is|are|do|does)\b[^.!?\n]{0,80}\b(?:canvas(?:\s+view)?|view\s+mode|story\s+map)\b/.test(
      normalized,
    );
  const explicitCanvasAction =
    /\b(?:show|open|switch|use|create|build|render|map|turn|put|lay\s+out|visuali[sz]e)\b[^.!?\n]{0,50}\b(?:canvas(?:\s+view)?|visuali[sz]ation|causal\s+lanes?|story\s+map|view\s+mode)\b/.test(
      normalized,
    ) ||
    /\bvisuali[sz]e\b[^.!?\n]{0,40}\b(?:this|these|the|story|plot|episode|characters?|relationships?|beats?|threads?)\b/.test(
      normalized,
    ) ||
    /^(?:please\s+)?(?:canvas(?:\s+view)?|causal\s+lanes?|story\s+map|view\s+mode)\b[^.!?\n]{0,30}\b(?:this|these|story|plot|episode|characters?|relationships?|beats?|threads?)\b/.test(
      normalized,
    );
  const nonStoryCanvas =
    /\b(?:paint(?:er|ing|s|ed)?|fabric|cloth|html5?|javascript|code)\b/.test(
      normalized,
    );
  const defaultsToStoryCanvas =
    /\bcanvas(?:\s+view)?\b/.test(normalized) && !nonStoryCanvas;
  if (
    canvasReference.test(normalized) &&
    (explicitCanvasAction || defaultsToStoryCanvas) &&
    !negatesCanvas &&
    !asksAboutCanvas &&
    !nonStoryCanvas
  )
    return "visualize";
  const asksForTextChange =
    /\b(rewrite|revise|update|change|remove|replace|shorten|expand|fix|format|write|draft|create|generate)\b/.test(
      normalized,
    );
  if (asksForTextChange) return "transform";
  const asksForExplanation =
    /^(why\b|explain\b|how did\b|how could\b|what (?:part|caused|made|else is wrong)\b|did i ask\b)/.test(
      normalized,
    );
  return asksForExplanation ? "explain" : "general";
}

const STRUCTURAL_TAG_PREFIX = /^\s*\[(?:H[1-6]|P|UL|OL)\]\s*/;

export function sanitizeStudioOutput(value: string): string {
  let insideFence = false;
  return value
    .split("\n")
    .map((line) => {
      if (line.trimStart().startsWith("```")) {
        insideFence = !insideFence;
        return line;
      }
      return insideFence ? line : line.replace(STRUCTURAL_TAG_PREFIX, "");
    })
    .join("\n");
}

export function requireStudioOutput(value: string): string {
  const content = value.trim();
  if (!content) {
    throw new Error(
      "Studio received no text from the AI provider. Check the provider credentials and try again.",
    );
  }
  return content;
}
