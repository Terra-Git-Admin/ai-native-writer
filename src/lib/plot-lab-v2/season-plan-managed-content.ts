import { createHash } from "node:crypto";
import { taggedToTiptapJson } from "@/lib/ai/tagged-tiptap";

type TiptapNode = {
  type?: string;
  text?: string;
  content?: TiptapNode[];
};

type TiptapDoc = {
  type: string;
  content?: TiptapNode[];
};

const START_PREFIX = "LEVI_ROUTE:";
const END_PREFIX = "LEVI_ROUTE_END:";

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

export function stripAllManagedSections(content: string | null): string {
  const document = parseDocument(content);
  const result: TiptapNode[] = [];
  let skipping = false;
  for (const node of document.content ?? []) {
    const text = nodeText(node);
    if (text.startsWith(START_PREFIX)) {
      skipping = true;
      continue;
    }
    if (text.startsWith(END_PREFIX)) {
      skipping = false;
      continue;
    }
    if (!skipping) result.push(node);
  }
  return JSON.stringify({ ...document, type: "doc", content: result });
}
