import { createHash } from "node:crypto";
import { taggedToTiptapJson } from "@/lib/ai/tagged-tiptap";

type TiptapNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
};

type TiptapDoc = {
  type: string;
  content?: TiptapNode[];
};

const START_PREFIX = "LEVI_ROUTE:";
const END_PREFIX = "LEVI_ROUTE_END:";
const PLOT_LAB_MANAGED_UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(?:candidate|episode:\d+)$/i;

function isPlotLabManagedUid(value: unknown): value is string {
  return typeof value === "string" && PLOT_LAB_MANAGED_UID.test(value);
}

function parseDocument(content: string | null): TiptapDoc {
  if (!content) return { type: "doc", content: [] };
  try {
    return JSON.parse(content) as TiptapDoc;
  } catch {
    return { type: "doc", content: [] };
  }
}

function nodeText(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map(nodeText).join("");
}

function marker(prefix: string, uid: string): string {
  return `${prefix}${uid}`;
}

function bounds(nodes: TiptapNode[], uid: string): { start: number; end: number } | null {
  const attributedStart = nodes.findIndex((node) => node.attrs?.anwSectionUid === uid);
  if (attributedStart >= 0) {
    const relativeEnd = nodes.slice(attributedStart + 1).findIndex((node) => Boolean(node.attrs?.anwSectionUid));
    return { start: attributedStart, end: relativeEnd < 0 ? nodes.length - 1 : attributedStart + relativeEnd };
  }
  const startMarker = marker(START_PREFIX, uid);
  const endMarker = marker(END_PREFIX, uid);
  const start = nodes.findIndex((node) => nodeText(node).startsWith(startMarker));
  if (start < 0) return null;
  const relativeEnd = nodes.slice(start + 1).findIndex((node) => nodeText(node).startsWith(endMarker));
  if (relativeEnd < 0) return null;
  return { start, end: start + 1 + relativeEnd };
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

export function managedTaggedBlock(uid: string, label: string, body: string): string {
  return [`[H6] ${START_PREFIX}${uid} · ${label}`, body, `[H6] ${END_PREFIX}${uid}`]
    .filter(Boolean)
    .join("\n");
}

export function managedSectionHash(content: string | null, uid: string): string | null {
  const document = parseDocument(content);
  const nodes = document.content ?? [];
  const section = bounds(nodes, uid);
  return section ? digest(nodes.slice(section.start, section.end + 1)) : null;
}

export function upsertManagedSection(content: string | null, uid: string, tagged: string): { content: string; hash: string } {
  const document = parseDocument(content);
  const nodes = [...(document.content ?? [])];
  const addition = parseDocument(taggedToTiptapJson(tagged)).content ?? [];
  const hasVisibleMarkers = addition.some((node) => nodeText(node).startsWith(START_PREFIX));
  if (!hasVisibleMarkers) {
    const heading = addition.find((node) => node.type === "heading");
    if (heading) heading.attrs = { ...(heading.attrs ?? {}), anwSectionUid: uid };
  }
  const section = bounds(nodes, uid);
  if (section) nodes.splice(section.start, section.end - section.start + 1, ...addition);
  else nodes.push(...addition);
  return { content: JSON.stringify({ ...document, type: "doc", content: nodes }), hash: digest(addition) };
}

export function removeManagedSections(content: string | null, uids: string[]): string {
  const document = parseDocument(content);
  const nodes = [...(document.content ?? [])];
  for (const uid of uids) {
    const section = bounds(nodes, uid);
    if (section) nodes.splice(section.start, section.end - section.start + 1);
  }
  return JSON.stringify({ ...document, type: "doc", content: nodes });
}

export function removeLegacyCandidateSections(content: string | null): string {
  const document = parseDocument(content);
  const nodes = [...(document.content ?? [])];
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const text = nodeText(nodes[index]);
    if (!text.startsWith(START_PREFIX) || !text.includes(":candidate")) continue;
    const uid = text.slice(START_PREFIX.length).split(" · ")[0];
    const section = bounds(nodes, uid);
    if (section) nodes.splice(section.start, section.end - section.start + 1);
  }
  return JSON.stringify({ ...document, type: "doc", content: nodes });
}

export function stripAllManagedSections(content: string | null): string {
  const document = parseDocument(content);
  const result: TiptapNode[] = [];
  let skipping = false;
  for (const node of document.content ?? []) {
    const text = nodeText(node);
    if (isPlotLabManagedUid(node.attrs?.anwSectionUid)) {
      skipping = true;
      continue;
    }
    if (text.startsWith(START_PREFIX)) {
      skipping = true;
      continue;
    }
    if (text.startsWith(END_PREFIX)) {
      skipping = false;
      continue;
    }
    if (skipping && node.type === "heading") skipping = false;
    if (!skipping) result.push(node);
  }
  return JSON.stringify({ ...document, type: "doc", content: result });
}

/**
 * Removes Plot Lab's invisible ownership markers while retaining the visible
 * episode headings and bodies. This is the canonical-reader counterpart to
 * stripAllManagedSections(), which intentionally removes managed output.
 */
export function unwrapAllManagedSections(content: string | null): string {
  const document = parseDocument(content);
  const result = (document.content ?? []).flatMap((node) => {
    const text = nodeText(node);
    if (text.startsWith(START_PREFIX) || text.startsWith(END_PREFIX)) return [];
    if (!isPlotLabManagedUid(node.attrs?.anwSectionUid)) return [node];
    const attrs = { ...(node.attrs ?? {}) };
    delete attrs.anwSectionUid;
    return [{ ...node, attrs: Object.keys(attrs).length ? attrs : undefined }];
  });
  return JSON.stringify({ ...document, type: "doc", content: result });
}

function episodeNumber(node: TiptapNode): number | null {
  const text = nodeText(node).trim();
  const match = node.type === "heading"
    ? text.match(/^episode\s*(\d+)\b/i)
    : node.type === "paragraph"
      ? text.match(/^episode\s*(\d+)(?:\s*[:\-—]\s*.+)?$/i)
      : null;
  return match ? Number(match[1]) : null;
}

/** Keeps the existing preamble and exactly one non-empty Episode 1 section. */
export function retainEpisodeOne(content: string | null): string {
  const document = parseDocument(unwrapAllManagedSections(content));
  const nodes = document.content ?? [];
  const episodeOneIndexes = nodes
    .map((node, index) => ({ index, number: episodeNumber(node) }))
    .filter((entry) => entry.number === 1)
    .map((entry) => entry.index);
  if (episodeOneIndexes.length !== 1) {
    throw new Error(episodeOneIndexes.length === 0
      ? "Microdrama Plots must contain Episode 1 before restarting from scratch."
      : "Microdrama Plots contains more than one Episode 1. Remove the duplicate before restarting from scratch.");
  }

  const start = episodeOneIndexes[0];
  const relativeEnd = nodes.slice(start + 1).findIndex((node) => episodeNumber(node) !== null);
  const end = relativeEnd < 0 ? nodes.length : start + 1 + relativeEnd;
  const body = nodes.slice(start + 1, end).map(nodeText).join(" ").trim();
  if (!body) throw new Error("Episode 1 is empty. Add its plot before restarting from scratch.");

  return JSON.stringify({ ...document, type: "doc", content: [...nodes.slice(0, start), ...nodes.slice(start, end)] });
}
