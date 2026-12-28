import { PREDEFINED_PRODUCTION_FACTS_CONTRACT } from "@/lib/ai/predefined-production-facts-contract";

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
}

export type StudioRequestIntent = "explain" | "transform" | "general";

interface TiptapNode {
  type?: string;
  attrs?: { level?: number };
  content?: TiptapNode[];
  text?: string;
}

function textOf(node: TiptapNode): string {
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
      if (text) lines.push(`${parent?.type === "orderedList" ? "1." : "-"} ${text}`);
      return;
    }
    node.content?.forEach((child) => walk(child, node));
  };

  doc.content?.forEach((child) => walk(child, doc));
  return lines.join("\n");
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
      .sort((left, right) => `${left.type}:${left.id}`.localeCompare(`${right.type}:${right.id}`)),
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
    : "<conversation_instructions empty=\"true\" />";
  const selectedContext = state.sources.length
    ? `<selected_context>\n${state.sources.map((source) => (
        `<source id="${xmlAttribute(source.id)}" title="${xmlAttribute(source.title)}" type="${source.type}"${source.sourceKind ? ` source_kind="${xmlAttribute(source.sourceKind)}"` : ""} version="${source.contentVersion}">\n${cdata(source.content)}\n</source>`
      )).join("\n\n")}\n</selected_context>`
    : "<selected_context empty=\"true\" />";
  const artifactContract = state.sources.some((source) => source.sourceKind === "predefined_episodes")
    ? `<artifact_contract kind="predefined_episode">\n${cdata(PREDEFINED_PRODUCTION_FACTS_CONTRACT)}\n</artifact_contract>`
    : "";

  return `<context_update fingerprint="${state.fingerprint}" replaces_prior_context="true">\n${instructions}\n\n${selectedContext}${artifactContract ? `\n\n${artifactContract}` : ""}\n</context_update>`;
}

export function renderStudioWriterRequest(content: string, contextState?: StudioContextState): string {
  const request = `<writer_request>\n${cdata(content)}\n</writer_request>`;
  return contextState ? `${renderStudioContextUpdate(contextState)}\n\n${request}` : request;
}

export function buildStudioRequestMessages(messages: StudioConversationMessage[]): Array<{
  role: "user" | "assistant";
  content: string;
}> {
  return messages.map((message) => ({
    role: message.role,
    content: message.role === "user"
      ? renderStudioWriterRequest(message.content, message.contextState)
      : message.content,
  }));
}

export function classifyStudioRequestIntent(value: string): StudioRequestIntent {
  const normalized = value.trim().toLowerCase();
  const asksForTextChange = /\b(rewrite|revise|update|change|remove|replace|shorten|expand|fix|format|write|draft|create|generate)\b/.test(normalized);
  if (asksForTextChange) return "transform";
  const asksForExplanation = /^(why\b|explain\b|how did\b|how could\b|what (?:part|caused|made|else is wrong)\b|did i ask\b)/.test(normalized);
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
    throw new Error("Studio received no text from the AI provider. Check the provider credentials and try again.");
  }
  return content;
}
