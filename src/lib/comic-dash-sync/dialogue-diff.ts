import type { ComicDashWritingBlock } from "./types";
import type { TiptapNode } from "./sections";

export interface DialogueLine {
  contentType?: ComicDashWritingBlock["type"];
  speaker: string;
  text: string;
  display: string;
  comparable: string;
  nodeIndex: number | null;
  sourceBlockId: string | null;
  order: number;
}

export interface DialogueChange {
  kind: "add" | "remove" | "edit";
  current: DialogueLine | null;
  incoming: DialogueLine | null;
  insertBeforeNodeIndex: number | null;
  detection?: {
    origin: "comic_dash_editorial_change" | "legacy_direct_comparison";
    mapping: "stable_block_and_exact_content" | "ai_semantic_mapping" | "sequence_fallback";
    reason: string;
    confidence: "high" | "medium" | "low";
  };
}

function textOf(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  return node.content?.map(textOf).join("") ?? "";
}

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

function cleanSpeaker(value: string): string {
  return value.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

function line(speaker: string, text: string, extra: Partial<DialogueLine>): DialogueLine {
  const cleanText = text.trim().replace(/^['"]|['"]$/g, "");
  const cleanName = cleanSpeaker(speaker);
  return {
    speaker: cleanName,
    text: cleanText,
    display: `${cleanName ? `${cleanName}: ` : ""}${cleanText}`,
    comparable: `${extra.contentType ?? "dialogue"}|${normalize(cleanName)}|${normalize(cleanText)}`,
    contentType: extra.contentType ?? "dialogue",
    nodeIndex: extra.nodeIndex ?? null,
    sourceBlockId: extra.sourceBlockId ?? null,
    order: extra.order ?? 0,
  };
}

export function extractWriterDialogue(nodes: TiptapNode[]): DialogueLine[] {
  const result: DialogueLine[] = [];
  nodes.forEach((node, nodeIndex) => {
    const raw = textOf(node).trim();
    if (!raw) return;
    const beat = raw.match(/(?:^|\|)\s*Dialogue:\s*(.*?)(?=\s*\|\s*V\.?O\.?:|$)/i);
    if (beat?.[1]?.trim()) {
      const dialogue = beat[1].trim();
      const colon = dialogue.indexOf(":");
      result.push(line(colon >= 0 ? dialogue.slice(0, colon) : "", colon >= 0 ? dialogue.slice(colon + 1) : dialogue, { contentType: "dialogue", nodeIndex, order: result.length }));
      return;
    }
    const quoted = raw.match(/^([^:]+):\s*["\u201c](.*)["\u201d](?:\s*\[[^\]]*\])?\s*$/);
    if (quoted) result.push(line(quoted[1], quoted[2], { contentType: "dialogue", nodeIndex, order: result.length }));
  });
  return result;
}

export function extractComicDashDialogue(blocks: ComicDashWritingBlock[]): DialogueLine[] {
  return [...blocks]
    .filter((block) => block.type === "dialogue")
    .sort((left, right) => left.order - right.order)
    .map((block, index) => line(block.speakerName ?? "", block.text, {
      contentType: "dialogue",
      sourceBlockId: block.sourceBlockId,
      order: index,
    }));
}

export function extractWriterContent(nodes: TiptapNode[]): DialogueLine[] {
  const dialogue = extractWriterDialogue(nodes);
  const result = [...dialogue];
  nodes.forEach((node, nodeIndex) => {
    const raw = textOf(node).trim();
    if (!raw || node.type === "heading") return;
    const visual = raw.match(/(?:^|\|)\s*Visual:\s*(.*?)(?=\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i)?.[1]?.trim();
    if (visual) result.push(line("", visual, { contentType: "action", nodeIndex, order: nodeIndex }));
    const voiceOver = raw.match(/(?:^|\|)\s*V\.?O\.?:\s*(.*)$/i)?.[1]?.trim();
    if (voiceOver) result.push(line("", voiceOver, { contentType: "voice_over", nodeIndex, order: nodeIndex }));
    if (!visual && !voiceOver && !/^Description:|^Cliffhanger:/i.test(raw) && !dialogue.some((item) => item.nodeIndex === nodeIndex)) {
      result.push(line("", raw, { contentType: "action", nodeIndex, order: nodeIndex }));
    }
  });
  return result.sort((left, right) => left.order - right.order);
}

export function extractComicDashContent(blocks: ComicDashWritingBlock[]): DialogueLine[] {
  return [...blocks].sort((left, right) => left.order - right.order).map((block, index) => line(
    block.type === "dialogue" ? block.speakerName ?? "" : "",
    block.text,
    { contentType: block.type, sourceBlockId: block.sourceBlockId, order: index }
  ));
}

function lcsMatches(current: DialogueLine[], incoming: DialogueLine[]): Array<[number, number]> {
  const rows = Array.from({ length: current.length + 1 }, () => Array(incoming.length + 1).fill(0));
  for (let left = current.length - 1; left >= 0; left -= 1) {
    for (let right = incoming.length - 1; right >= 0; right -= 1) {
      rows[left][right] = current[left].comparable === incoming[right].comparable
        ? rows[left + 1][right + 1] + 1
        : Math.max(rows[left + 1][right], rows[left][right + 1]);
    }
  }
  const matches: Array<[number, number]> = [];
  let left = 0;
  let right = 0;
  while (left < current.length && right < incoming.length) {
    if (current[left].comparable === incoming[right].comparable) {
      matches.push([left, right]); left += 1; right += 1;
    } else if (rows[left + 1][right] >= rows[left][right + 1]) left += 1;
    else right += 1;
  }
  return matches;
}

export function diffDialogue(current: DialogueLine[], incoming: DialogueLine[]): DialogueChange[] {
  const matches: Array<[number, number]> = [[-1, -1], ...lcsMatches(current, incoming), [current.length, incoming.length]];
  const changes: DialogueChange[] = [];
  for (let matchIndex = 1; matchIndex < matches.length; matchIndex += 1) {
    const [previousCurrent, previousIncoming] = matches[matchIndex - 1];
    const [nextCurrent, nextIncoming] = matches[matchIndex];
    const removed = current.slice(previousCurrent + 1, nextCurrent);
    const added = incoming.slice(previousIncoming + 1, nextIncoming);
    const paired = Math.min(removed.length, added.length);
    for (let index = 0; index < paired; index += 1) {
      changes.push({ kind: "edit", current: removed[index], incoming: added[index], insertBeforeNodeIndex: null });
    }
    for (const removedLine of removed.slice(paired)) {
      changes.push({ kind: "remove", current: removedLine, incoming: null, insertBeforeNodeIndex: null });
    }
    const anchor = current[nextCurrent]?.nodeIndex ?? null;
    for (const addedLine of added.slice(paired)) {
      changes.push({ kind: "add", current: null, incoming: addedLine, insertBeforeNodeIndex: anchor });
    }
  }
  return changes.sort((left, right) => (left.incoming?.order ?? left.current?.order ?? 0) - (right.incoming?.order ?? right.current?.order ?? 0));
}

function replaceText(node: TiptapNode, nextText: string): TiptapNode {
  if (!node.content?.length) return node;
  let replaced = false;
  return {
    ...node,
    content: node.content.map((child) => {
      if (!replaced && typeof child.text === "string") {
        replaced = true;
        return { ...child, text: nextText };
      }
      return child;
    }),
  };
}

function editDialogueNode(node: TiptapNode, incoming: DialogueLine): TiptapNode {
  const raw = textOf(node);
  if (incoming.contentType !== "dialogue") {
    const visual = raw.match(/((?:^|\|)\s*Visual:\s*)(.*?)(\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i);
    if (incoming.contentType === "action" && visual) return replaceText(node, raw.slice(0, visual.index) + visual[1] + incoming.text + visual[3] + raw.slice((visual.index ?? 0) + visual[0].length));
    const voiceOver = raw.match(/((?:^|\|)\s*V\.?O\.?:\s*)(.*)$/i);
    if (incoming.contentType === "voice_over" && voiceOver) return replaceText(node, raw.slice(0, voiceOver.index) + voiceOver[1] + incoming.text);
    return replaceText(node, incoming.text);
  }
  const beat = raw.match(/((?:^|\|)\s*Dialogue:\s*)(.*?)(\s*\|\s*V\.?O\.?:|$)/i);
  if (beat) {
    const replacement = `${incoming.speaker ? `${incoming.speaker}: ` : ""}${incoming.text}`;
    return replaceText(node, raw.slice(0, beat.index) + beat[1] + replacement + beat[3] + raw.slice((beat.index ?? 0) + beat[0].length));
  }
  const quoted = raw.match(/^([^:]+)(:\s*["\u201c])(.*)(["\u201d](?:\s*\[[^\]]*\])?\s*)$/);
  if (quoted) {
    const existingSpeakerSuffix = quoted[1].match(/\s*\([^)]*\)\s*$/)?.[0] ?? "";
    return replaceText(node, `${incoming.speaker || cleanSpeaker(quoted[1])}${existingSpeakerSuffix}${quoted[2]}${incoming.text}${quoted[4]}`);
  }
  return replaceText(node, `${incoming.speaker ? `${incoming.speaker}: ` : ""}"${incoming.text}"`);
}

function removeDialogueNode(node: TiptapNode): TiptapNode | null {
  const raw = textOf(node);
  const beat = raw.match(/((?:^|\|)\s*Dialogue:\s*)(.*?)(\s*\|\s*V\.?O\.?:|$)/i);
  if (!beat) return null;
  const next = raw.slice(0, beat.index) + beat[1] + beat[3] + raw.slice((beat.index ?? 0) + beat[0].length);
  const visual = next.match(/Visual:\s*(.*?)(?=\s*\|\s*Dialogue:|$)/i)?.[1]?.trim();
  const voiceOver = next.match(/V\.?O\.?:\s*(.*)$/i)?.[1]?.trim();
  return visual || voiceOver ? replaceText(node, next) : null;
}

function removeContentNode(node: TiptapNode, contentType: DialogueLine["contentType"]): TiptapNode | null {
  if (contentType === "dialogue") return removeDialogueNode(node);
  const raw = textOf(node);
  const pattern = contentType === "voice_over"
    ? /((?:^|\|)\s*V\.?O\.?:\s*)(.*)$/i
    : /((?:^|\|)\s*Visual:\s*)(.*?)(\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i;
  const match = raw.match(pattern);
  if (!match) return null;
  const next = raw.slice(0, match.index) + raw.slice((match.index ?? 0) + match[0].length).replace(/^\s*\|\s*/, "");
  return next.trim() ? replaceText(node, next) : null;
}

function addedNode(incoming: DialogueLine): TiptapNode {
  return {
    type: "paragraph",
    content: [{ type: "text", text: incoming.contentType === "dialogue" ? `${incoming.speaker ? `${incoming.speaker}: ` : ""}"${incoming.text}"` : incoming.text }],
  };
}

export function applyDialogueChanges(nodes: TiptapNode[], changes: DialogueChange[]): TiptapNode[] {
  const byNode = new Map<number, DialogueChange>();
  const additions = new Map<number | null, DialogueChange[]>();
  for (const change of changes) {
    if (change.kind === "add") additions.set(change.insertBeforeNodeIndex, [...(additions.get(change.insertBeforeNodeIndex) ?? []), change]);
    else if (change.current?.nodeIndex !== null && change.current?.nodeIndex !== undefined) byNode.set(change.current.nodeIndex, change);
  }
  const result: TiptapNode[] = [];
  nodes.forEach((node, nodeIndex) => {
    for (const addition of additions.get(nodeIndex) ?? []) if (addition.incoming) result.push(addedNode(addition.incoming));
    const change = byNode.get(nodeIndex);
    if (!change) result.push(node);
    else if (change.kind === "edit" && change.incoming) result.push(editDialogueNode(node, change.incoming));
    else {
      const retained = removeContentNode(node, change.current?.contentType);
      if (retained) result.push(retained);
    }
  });
  for (const addition of additions.get(null) ?? []) if (addition.incoming) result.push(addedNode(addition.incoming));
  return result;
}

