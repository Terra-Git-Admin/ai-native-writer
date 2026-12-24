import { syncHash } from "./canonical-json";
import type { ComicDashCharacter, ComicDashEpisode, ComicDashLocation } from "./types";

export interface TiptapNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  text?: string;
}

export interface WriterSection {
  uid: string | null;
  key: string;
  name: string;
  position: number;
  nodes: TiptapNode[];
  hash: string;
}

export type SectionKind = "predefined_episode" | "character" | "location";

function nodeText(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  return node.content?.map(nodeText).join("") ?? "";
}

function heading(text: string, level: 2 | 3, uid?: string): TiptapNode {
  return {
    type: "heading",
    attrs: { level, ...(uid ? { anwSectionUid: uid } : {}) },
    content: [{ type: "text", text }],
  };
}

function paragraph(text: string): TiptapNode {
  return { type: "paragraph", content: text ? [{ type: "text", text }] : [] };
}

function startKey(node: TiptapNode, kind: SectionKind): { key: string; name: string } | null {
  if (node.type !== "heading") return null;
  const value = nodeText(node).trim();
  if (kind === "predefined_episode") {
    const match = value.match(/^Episode\s+(\d+)(?:\s*[:\u2014\u2013-]\s*(.*))?$/i);
    return match ? { key: match[1], name: match[2]?.trim() || `Episode ${match[1]}` } : null;
  }
  if (["characters", "locations"].includes(value.toLocaleLowerCase())) return null;
  const label = kind === "character" ? "Name" : "Location";
  const explicit = value.match(new RegExp(`^${label}\\s*:\\s*(.+)$`, "i"));
  if (explicit) return { key: explicit[1].trim().toLocaleLowerCase(), name: explicit[1].trim() };
  if ((node.attrs?.level === 2 || node.attrs?.level === 1) && value) {
    return { key: value.toLocaleLowerCase(), name: value };
  }
  return null;
}

export function parseWriterDocument(contentJson: string | null, kind: SectionKind): {
  document: TiptapNode;
  preamble: TiptapNode[];
  sections: WriterSection[];
} {
  let document: TiptapNode = { type: "doc", content: [] };
  try {
    const parsed = contentJson ? JSON.parse(contentJson) : null;
    if (parsed?.type === "doc" && Array.isArray(parsed.content)) document = parsed;
  } catch {
    // Invalid saved content is treated as empty; the apply path still validates output.
  }
  const preamble: TiptapNode[] = [];
  const sections: WriterSection[] = [];
  let current: { start: { key: string; name: string }; nodes: TiptapNode[] } | null = null;
  const flush = () => {
    if (!current) return;
    const uidValue = current.nodes[0]?.attrs?.anwSectionUid;
    sections.push({
      uid: typeof uidValue === "string" ? uidValue : null,
      key: current.start.key,
      name: current.start.name,
      position: sections.length,
      nodes: current.nodes,
      hash: syncHash(current.nodes),
    });
  };
  for (const node of document.content ?? []) {
    const start = startKey(node, kind);
    if (start) {
      flush();
      current = { start, nodes: [node] };
    } else if (current) {
      current.nodes.push(node);
    } else {
      preamble.push(node);
    }
  }
  flush();
  return { document, preamble, sections };
}

function designLines(value: Record<string, unknown> | null): string[] {
  if (!value) return [];
  return Object.entries(value).flatMap(([key, entry]) => {
    if (entry === null || entry === "" || (Array.isArray(entry) && entry.length === 0)) return [];
    const label = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (char) => char.toUpperCase());
    return [`${label}: ${Array.isArray(entry) ? entry.join(", ") : String(entry)}`];
  });
}

export function projectEpisode(episode: ComicDashEpisode, uid: string): TiptapNode[] {
  const title = episode.title.trim();
  const nodes: TiptapNode[] = [heading(`Episode ${episode.episodeNumber}${title ? `: ${title}` : ""}`, 3, uid)];
  let sequenceNumber = 0;
  for (const block of [...episode.writingBlocks].sort((a, b) => a.order - b.order)) {
    const value = block.text.trim();
    const parenthetical = block.delivery?.parenthetical.trim();
    const tag = block.delivery?.tag.trim();
    if (block.type === "dialogue") {
      const speaker = block.speakerName?.trim();
      nodes.push(paragraph(speaker
        ? `${speaker}${parenthetical ? ` (${parenthetical})` : ""}: \"${value}\"${tag ? ` [${tag}]` : ""}`
        : value));
    } else if (block.type === "voice_over" || block.type === "narration") {
      const speaker = block.speakerName?.trim();
      nodes.push(paragraph(`${speaker || "VOICE"} (V.O.${parenthetical ? `, ${parenthetical}` : ""}): ${value}${tag ? ` [${tag}]` : ""}`));
    } else if (block.type === "scene_heading") {
      sequenceNumber += 1;
      nodes.push(paragraph(`Seq ${sequenceNumber} \u2014 ${value}`));
    } else {
      nodes.push(paragraph(`(Visual: ${value})`));
    }
  }
  return nodes;
}

export function projectCharacter(character: ComicDashCharacter, uid: string): TiptapNode[] {
  const canonical = character.canonical;
  const nodes = [
    heading(`Name: ${canonical.name}`, 2, uid),
    heading("Narrative Canon", 3),
    paragraph(canonical.description),
  ];
  if (canonical.displayName) nodes.push(paragraph(`Display name: ${canonical.displayName}`));
  if (canonical.role) nodes.push(paragraph(`Role: ${canonical.role}`));
  if (canonical.gender) nodes.push(paragraph(`Gender: ${canonical.gender}`));
  const design = designLines(character.designReference);
  if (design.length) {
    nodes.push(heading("Comic Dash Design Reference", 3));
    nodes.push(...design.map(paragraph));
  }
  return nodes;
}

export function projectLocation(location: ComicDashLocation, uid: string): TiptapNode[] {
  const canonical = location.canonical;
  const nodes = [
    heading(`Location: ${canonical.name}`, 2, uid),
    heading("Narrative Canon", 3),
    paragraph(canonical.description),
  ];
  if (canonical.aliases.length) nodes.push(paragraph(`Aliases: ${canonical.aliases.join(", ")}`));
  if (canonical.tags.length) nodes.push(paragraph(`Tags: ${canonical.tags.join(", ")}`));
  const design = designLines(location.designReference);
  if (design.length) {
    nodes.push(heading("Comic Dash Design Reference", 3));
    nodes.push(...design.map(paragraph));
  }
  return nodes;
}

export function mergeManagedEntitySection(existing: TiptapNode[], proposed: TiptapNode[]): TiptapNode[] {
  if (!existing.length) return proposed;
  const split = (nodes: TiptapNode[]) => {
    const unmanaged: TiptapNode[] = [];
    const narrative: TiptapNode[] = [];
    const design: TiptapNode[] = [];
    let target: TiptapNode[] | null = null;
    for (const node of nodes.slice(1)) {
      const value = nodeText(node).trim();
      if (node.type === "heading" && /^Narrative Canon$/i.test(value)) target = narrative;
      else if (node.type === "heading" && /^Comic Dash Design Reference$/i.test(value)) target = design;
      else if (node.type === "heading" && (node.attrs?.level === 1 || node.attrs?.level === 2 || node.attrs?.level === 3)) target = null;
      (target ?? unmanaged).push(node);
    }
    return { unmanaged, narrative, design };
  };
  const current = split(existing);
  const next = split(proposed);
  return [
    proposed[0],
    ...current.unmanaged,
    ...(next.narrative.length ? next.narrative : current.narrative),
    ...(next.design.length ? next.design : current.design),
  ];
}

export function serializeDocument(preamble: TiptapNode[], sections: TiptapNode[][]): string {
  return JSON.stringify({ type: "doc", content: [...preamble, ...sections.flat()] });
}

