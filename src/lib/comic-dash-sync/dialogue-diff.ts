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
  sourceSequenceId: string | null;
  delivery: { parenthetical: string; tag: string } | null;
  order: number;
}

export interface DialogueChange {
  kind: "add" | "remove" | "edit" | "move";
  current: DialogueLine | null;
  incoming: DialogueLine | null;
  insertBeforeNodeIndex: number | null;
  detection?: {
    origin: "comic_dash_editorial_change" | "legacy_direct_comparison";
    mapping: "stable_block_and_exact_content" | "manual_required" | "sequence_fallback";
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

function sequenceHeading(raw: string): { number: number | null; text: string } | null {
  const match = raw.match(/^Seq\s+(\d+)\s*[\u2014\u2013-]\s*(.+)$/i);
  if (!match) return null;
  const number = Number(match[1]);
  return { number: Number.isInteger(number) ? number : null, text: match[2].trim() };
}

function wrappedBeat(raw: string, label: "Visual" | "Drama" | "Intention"): string | null {
  const match = raw.match(new RegExp(`^\\(${label}:\\s*(.*?)\\)$`, "i"));
  return match ? match[1].trim() : null;
}

const WRITER_ONLY_MARKER = /^(?:Narrative Day|Appearance Requirement|Continuity Fact|Appearance Effect|Group Requirement):\s*/i;
const SYNCABLE_STORY_MARKER = /^(?:Drama|Intention):\s*/i;

function isWrappedMarkerText(raw: string, pattern: RegExp): boolean {
  const value = raw.trim();
  return value.startsWith("(")
    && value.endsWith(")")
    && pattern.test(value.slice(1, -1).trim());
}

function isWriterOnlyMarkerText(raw: string): boolean {
  return isWrappedMarkerText(raw, WRITER_ONLY_MARKER);
}

function isSyncableStoryMarkerText(raw: string): boolean {
  return isWrappedMarkerText(raw, SYNCABLE_STORY_MARKER);
}

export function isWriterOnlyMarkerNode(node: TiptapNode): boolean {
  return isWriterOnlyMarkerText(textOf(node));
}

function parseVoiceOver(raw: string): { speaker: string; text: string; delivery: { parenthetical: string; tag: string } | null } | null {
  const match = raw.match(/^([^:]+?)\s*\(V\.O\.(?:,\s*([^)]*))?\)\s*:\s*(.*?)(?:\s*\[([^\]]*)\])?\s*$/i);
  if (!match) return null;
  const parenthetical = match[2]?.trim() ?? "";
  const tag = match[4]?.trim() ?? "";
  return {
    speaker: match[1].trim(),
    text: match[3].trim().replace(/^['"\u201c]|['"\u201d]$/g, ""),
    delivery: parenthetical || tag ? { parenthetical, tag } : null,
  };
}

function line(speaker: string, text: string, extra: Partial<DialogueLine>): DialogueLine {
  const cleanText = text.trim().replace(/^['"]|['"]$/g, "");
  const cleanName = cleanSpeaker(speaker);
  return {
    speaker: cleanName,
    text: cleanText,
    display: `${cleanName ? `${cleanName}: ` : ""}${cleanText}`,
    comparable: `${extra.contentType ?? "dialogue"}|${normalize(cleanName)}|${normalize(cleanText)}|${normalize(extra.delivery?.parenthetical ?? "")}|${normalize(extra.delivery?.tag ?? "")}`,
    contentType: extra.contentType ?? "dialogue",
    nodeIndex: extra.nodeIndex ?? null,
    sourceBlockId: extra.sourceBlockId ?? null,
    sourceSequenceId: extra.sourceSequenceId ?? null,
    delivery: extra.delivery ?? null,
    order: extra.order ?? 0,
  };
}

export function extractWriterDialogue(nodes: TiptapNode[]): DialogueLine[] {
  const result: DialogueLine[] = [];
  nodes.forEach((node, nodeIndex) => {
    const raw = textOf(node).trim();
    if (!raw) return;
    if (parseVoiceOver(raw)) return;
    const beat = raw.match(/(?:^|\|)\s*Dialogue:\s*(.*?)(?=\s*\|\s*V\.?O\.?:|$)/i);
    if (beat?.[1]?.trim()) {
      const dialogue = beat[1].trim();
      const colon = dialogue.indexOf(":");
      const speakerPart = colon >= 0 ? dialogue.slice(0, colon) : "";
      const delivery = speakerPart.match(/\(([^)]*)\)\s*$/)?.[1] ?? "";
      const rawText = colon >= 0 ? dialogue.slice(colon + 1) : dialogue;
      const tag = rawText.match(/\[([^\]]*)\]\s*$/)?.[1] ?? "";
      result.push(line(speakerPart, rawText.replace(/\s*\[[^\]]*\]\s*$/, ""), { contentType: "dialogue", nodeIndex, order: nodeIndex, delivery: delivery || tag ? { parenthetical: delivery, tag } : null }));
      return;
    }
    const quoted = raw.match(/^([^:]+):\s*["\u201c](.*)["\u201d](?:\s*\[[^\]]*\])?\s*$/);
    if (quoted) {
      const parenthetical = quoted[1].match(/\(([^)]*)\)\s*$/)?.[1] ?? "";
      const tag = raw.match(/\[([^\]]*)\]\s*$/)?.[1] ?? "";
      result.push(line(quoted[1], quoted[2], { contentType: "dialogue", nodeIndex, order: nodeIndex, delivery: parenthetical || tag ? { parenthetical, tag } : null }));
    }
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
      sourceSequenceId: block.sourceSequenceId ?? null,
      delivery: block.delivery,
      order: index,
    }));
}

export function extractWriterContent(nodes: TiptapNode[]): DialogueLine[] {
  const dialogue = extractWriterDialogue(nodes);
  const result = [...dialogue];
  nodes.forEach((node, nodeIndex) => {
    const raw = textOf(node).trim();
    if (!raw || node.type === "heading") return;
    const sequence = sequenceHeading(raw);
    if (sequence) {
      result.push(line("", sequence.text, { contentType: "scene_heading", nodeIndex, order: nodeIndex }));
      return;
    }
    if (isWriterOnlyMarkerNode(node)) return;
    if (isSyncableStoryMarkerText(raw)) {
      result.push(line("", raw, { contentType: "note", nodeIndex, order: nodeIndex }));
      return;
    }
    const currentVisual = wrappedBeat(raw, "Visual");
    if (currentVisual !== null) {
      result.push(line("", currentVisual, { contentType: "action", nodeIndex, order: nodeIndex }));
      return;
    }
    const currentVoiceOver = parseVoiceOver(raw);
    if (currentVoiceOver) {
      result.push(line(currentVoiceOver.speaker, currentVoiceOver.text, {
        contentType: "voice_over",
        nodeIndex,
        order: nodeIndex,
        delivery: currentVoiceOver.delivery,
      }));
      return;
    }
    const visual = raw.match(/(?:^|\|)\s*Visual:\s*(.*?)(?=\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i)?.[1]?.trim();
    if (visual) result.push(line("", visual.replace(/^\[|\]$/g, ""), { contentType: /^\[.*\]$/.test(visual) ? "scene_heading" : "action", nodeIndex, order: nodeIndex }));
    const voiceOver = raw.match(/(?:^|\|)\s*V\.?O\.?:\s*(.*)$/i)?.[1]?.trim();
    if (voiceOver) {
      const colon = voiceOver.indexOf(":");
      const speakerPart = colon >= 0 ? voiceOver.slice(0, colon) : "";
      const value = colon >= 0 ? voiceOver.slice(colon + 1) : voiceOver;
      const parenthetical = speakerPart.match(/\(([^)]*)\)\s*$/)?.[1] ?? "";
      const tag = value.match(/\[([^\]]*)\]\s*$/)?.[1] ?? "";
      result.push(line(speakerPart, value.replace(/\s*\[[^\]]*\]\s*$/, ""), { contentType: "voice_over", nodeIndex, order: nodeIndex, delivery: parenthetical || tag ? { parenthetical, tag } : null }));
    }
    if (!visual && !voiceOver && !/^Description:|^Cliffhanger:/i.test(raw) && !dialogue.some((item) => item.nodeIndex === nodeIndex)) {
      result.push(line("", raw, { contentType: "action", nodeIndex, order: nodeIndex }));
    }
  });
  return result.sort((left, right) => left.order - right.order);
}

export function extractComicDashContent(blocks: ComicDashWritingBlock[]): DialogueLine[] {
  return [...blocks]
    .filter((block) => !isWriterOnlyMarkerText(block.text))
    .sort((left, right) => left.order - right.order)
    .map((block, index) => line(
      block.type === "dialogue" ? block.speakerName ?? "" : "",
      block.text,
      { contentType: isSyncableStoryMarkerText(block.text) ? "note" : block.type, sourceBlockId: block.sourceBlockId, sourceSequenceId: block.sourceSequenceId ?? null, delivery: block.delivery, order: index }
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

function delivered(incoming: DialogueLine): string {
  const parenthetical = incoming.delivery?.parenthetical.trim();
  const tag = incoming.delivery?.tag.trim();
  return `${incoming.speaker}${parenthetical ? ` (${parenthetical})` : ""}: \"${incoming.text}\"${tag ? ` [${tag}]` : ""}`;
}

function deliveredVoiceOver(incoming: DialogueLine): string {
  const parenthetical = incoming.delivery?.parenthetical.trim();
  const tag = incoming.delivery?.tag.trim();
  const speaker = incoming.speaker || "VOICE";
  return `${speaker} (V.O.${parenthetical ? `, ${parenthetical}` : ""}): ${incoming.text}${tag ? ` [${tag}]` : ""}`;
}

function editDialogueNode(node: TiptapNode, incoming: DialogueLine): TiptapNode {
  const raw = textOf(node);
  if (incoming.contentType !== "dialogue") {
    const sequence = sequenceHeading(raw);
    if (incoming.contentType === "scene_heading" && sequence) {
      return replaceText(node, `Seq ${sequence.number ?? 1} \u2014 ${incoming.text}`);
    }
    if (incoming.contentType === "action" && wrappedBeat(raw, "Visual") !== null) {
      return replaceText(node, `(Visual: ${incoming.text})`);
    }
    if ((incoming.contentType === "voice_over" || incoming.contentType === "narration") && parseVoiceOver(raw)) {
      return replaceText(node, deliveredVoiceOver(incoming));
    }
    const visual = raw.match(/((?:^|\|)\s*Visual:\s*)(.*?)(\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i);
    if (incoming.contentType === "action" && visual) return replaceText(node, raw.slice(0, visual.index) + visual[1] + incoming.text + visual[3] + raw.slice((visual.index ?? 0) + visual[0].length));
    const voiceOver = raw.match(/((?:^|\|)\s*V\.?O\.?:\s*)(.*)$/i);
    if ((incoming.contentType === "voice_over" || incoming.contentType === "narration") && voiceOver) {
      return replaceText(node, raw.slice(0, voiceOver.index) + voiceOver[1] + (incoming.speaker ? delivered(incoming) : incoming.text));
    }
    return replaceText(node, incoming.contentType === "scene_heading" ? `[${incoming.text}]` : incoming.text);
  }
  const beat = raw.match(/((?:^|\|)\s*Dialogue:\s*)(.*?)(\s*\|\s*V\.?O\.?:|$)/i);
  if (beat) {
    const replacement = incoming.speaker ? delivered(incoming) : incoming.text;
    return replaceText(node, raw.slice(0, beat.index) + beat[1] + replacement + beat[3] + raw.slice((beat.index ?? 0) + beat[0].length));
  }
  const quoted = raw.match(/^([^:]+)(:\s*["\u201c])(.*)(["\u201d](?:\s*\[[^\]]*\])?\s*)$/);
  if (quoted) {
    return replaceText(node, incoming.speaker ? delivered(incoming) : `\"${incoming.text}\"`);
  }
  return replaceText(node, incoming.speaker ? delivered(incoming) : `"${incoming.text}"`);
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
  if (contentType === "scene_heading" && sequenceHeading(raw)) return null;
  if (contentType === "action" && wrappedBeat(raw, "Visual") !== null) return null;
  if ((contentType === "voice_over" || contentType === "narration") && parseVoiceOver(raw)) return null;
  const pattern = contentType === "voice_over"
    ? /((?:^|\|)\s*V\.?O\.?:\s*)(.*)$/i
    : /((?:^|\|)\s*Visual:\s*)(.*?)(\s*\|\s*(?:Dialogue|V\.?O\.?):|$)/i;
  const match = raw.match(pattern);
  if (!match) return null;
  const next = raw.slice(0, match.index) + raw.slice((match.index ?? 0) + match[0].length).replace(/^\s*\|\s*/, "");
  return next.trim() ? replaceText(node, next) : null;
}

function addedNode(incoming: DialogueLine): TiptapNode {
  const content = incoming.contentType === "dialogue"
    ? (incoming.speaker ? delivered(incoming) : incoming.text)
    : incoming.contentType === "voice_over" || incoming.contentType === "narration"
      ? deliveredVoiceOver(incoming)
      : incoming.contentType === "scene_heading"
        ? `Seq 1 \u2014 ${incoming.text}`
        : incoming.contentType === "note"
          ? incoming.text
        : `(Visual: ${incoming.text})`;
  return {
    type: "paragraph",
    content: [{ type: "text", text: content }],
  };
}

function renumberSequenceHeadings(nodes: TiptapNode[]): TiptapNode[] {
  let number = 0;
  return nodes.map((node) => {
    const sequence = sequenceHeading(textOf(node).trim());
    if (!sequence) return node;
    number += 1;
    return replaceText(node, `Seq ${number} \u2014 ${sequence.text}`);
  });
}

function moveProtectedMarkersWithSequences(
  original: TiptapNode[],
  updated: TiptapNode[],
  changes: DialogueChange[]
): TiptapNode[] {
  const groups: Array<{ headingNodeIndex: number; headingKey: string; markers: TiptapNode[] }> = [];
  let current: (typeof groups)[number] | null = null;
  original.forEach((node, nodeIndex) => {
    const heading = sequenceHeading(textOf(node).trim());
    if (heading) {
      current = { headingNodeIndex: nodeIndex, headingKey: normalize(heading.text), markers: [] };
      groups.push(current);
      return;
    }
    if (current && isWriterOnlyMarkerNode(node)) current.markers.push(node);
  });

  let result = [...updated];
  for (const group of groups) {
    if (!group.markers.length) continue;
    const headingChange = changes.find((change) =>
      change.current?.nodeIndex === group.headingNodeIndex
      && change.current.contentType === "scene_heading"
      && change.incoming
    );
    const targetKey = normalize(headingChange?.incoming?.text ?? group.headingKey);
    let targetIndex = result.findIndex((node) => {
      const heading = sequenceHeading(textOf(node).trim());
      return heading ? normalize(heading.text) === targetKey : false;
    });
    if (targetIndex < 0) continue;

    const markerSet = new Set(group.markers);
    result = result.filter((node) => !markerSet.has(node));
    targetIndex = result.findIndex((node) => {
      const heading = sequenceHeading(textOf(node).trim());
      return heading ? normalize(heading.text) === targetKey : false;
    });
    if (targetIndex >= 0) result.splice(targetIndex + 1, 0, ...group.markers);
  }
  return result;
}

export function applyDialogueChanges(nodes: TiptapNode[], changes: DialogueChange[]): TiptapNode[] {
  const byNode = new Map<number, DialogueChange[]>();
  const additions = new Map<number | null, DialogueChange[]>();
  for (const change of changes) {
    if (change.kind === "add" || change.kind === "move") additions.set(change.insertBeforeNodeIndex, [...(additions.get(change.insertBeforeNodeIndex) ?? []), change]);
    if (change.kind !== "add" && change.current?.nodeIndex !== null && change.current?.nodeIndex !== undefined) {
      byNode.set(change.current.nodeIndex, [...(byNode.get(change.current.nodeIndex) ?? []), change]);
    }
  }
  const result: TiptapNode[] = [];
  nodes.forEach((node, nodeIndex) => {
    for (const addition of (additions.get(nodeIndex) ?? []).sort((a, b) => (a.incoming?.order ?? 0) - (b.incoming?.order ?? 0))) {
      if (addition.incoming) result.push(addedNode(addition.incoming));
    }
    let retained: TiptapNode | null = node;
    for (const change of byNode.get(nodeIndex) ?? []) {
      if (!retained) break;
      if (change.kind === "edit" && change.incoming) retained = editDialogueNode(retained, change.incoming);
      else retained = removeContentNode(retained, change.current?.contentType);
    }
    if (retained) result.push(retained);
  });
  for (const addition of additions.get(null) ?? []) if (addition.incoming) result.push(addedNode(addition.incoming));
  return renumberSequenceHeadings(moveProtectedMarkersWithSequences(nodes, result, changes));
}

