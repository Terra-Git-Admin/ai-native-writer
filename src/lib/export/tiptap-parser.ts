import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import {
  NARRATIVE_TRANSITIONS,
  PRODUCTION_KINDS,
  PRODUCTION_ROLES,
  PRODUCTION_TIERS,
  type AppearanceEffectStatus,
  type EpisodeProductionFacts,
  type NarrativeTransition,
  type ProductionClassification,
  type ProductionFactEvent,
  type SequenceProductionFacts,
} from "@/lib/production-continuity";
import { syncHash } from "@/lib/comic-dash-sync/canonical-json";
import { nanoid } from "nanoid";

export interface H2Section {
  heading: string;
  body: string;
}

export interface EpisodeBeat {
  visual: string;
  dialogue: string;
  vo: string;
}

export interface ParsedEpisode {
  episodeNumber: number;
  title: string;
  beats: EpisodeBeat[];
}

export interface ParsedEntity {
  name: string;
  description: string;
}

export interface ParsedCharacterEntity extends ParsedEntity {
  productionClassification: ProductionClassification | null;
}

interface TiptapNode {
  type?: string;
  attrs?: { level?: number; anwSectionUid?: string; [key: string]: unknown };
  content?: TiptapNode[];
  text?: string;
}

export interface WriterEntityExportItem {
  writerSectionUid: string;
  writerItemNameAtImport: string;
  positionIndex: number;
  name: string;
  narrative: Record<string, string | string[]>;
  designReference: Record<string, string | string[]> | null;
  contentJson: string;
  contentTagged: string;
  writerBaselineHash: string;
}

export interface EpisodeRange {
  from: number;
  to: number;
}

function textOf(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  if (!node.content) return "";
  return node.content.map(textOf).join("");
}

function parseDoc(contentJson: string | null): TiptapNode | null {
  if (!contentJson) return null;
  try {
    const parsed = JSON.parse(contentJson) as TiptapNode;
    return parsed?.type === "doc" && Array.isArray(parsed.content) ? parsed : null;
  } catch {
    return null;
  }
}

function entityNameFromHeading(node: TiptapNode, kind: "character" | "location"): string | null {
  if (node.type !== "heading") return null;
  const value = textOf(node).trim();
  if (!value || ["characters", "locations", "narrative canon", "comic dash design reference"].includes(value.toLowerCase())) {
    return null;
  }
  const explicit = value.match(new RegExp(`^(?:${kind === "character" ? "Name" : "Location"})\\s*:\\s*(.+)$`, "i"));
  if (explicit) return explicit[1].trim();
  if (/^(?:Name|Location)\s*:/i.test(value)) return null;
  return node.attrs?.level === 2 ? value : null;
}

function recordLine(target: Record<string, string | string[]>, value: string) {
  const match = value.match(/^([^:]+):\s*(.*)$/);
  if (!match) {
    const existing = typeof target.description === "string" ? target.description : "";
    target.description = [existing, value].filter(Boolean).join("\n");
    return;
  }
  const key = match[1].trim().replace(/\s+(.)/g, (_, char: string) => char.toUpperCase()).replace(/^./, (char) => char.toLowerCase());
  target[key] = match[2].trim();
}

function entitySections(contentJson: string | null, kind: "character" | "location") {
  const doc = parseDoc(contentJson);
  if (!doc?.content) return [];
  const sections: Array<{ name: string; heading: TiptapNode; nodes: TiptapNode[] }> = [];
  let current: { name: string; heading: TiptapNode; nodes: TiptapNode[] } | null = null;
  const flush = () => {
    if (current) sections.push(current);
    current = null;
  };
  for (const node of doc.content) {
    const name = entityNameFromHeading(node, kind);
    if (name) {
      flush();
      current = { name, heading: node, nodes: [node] };
    } else if (current) {
      current.nodes.push(node);
    }
  }
  flush();
  return sections;
}

export function ensureEntitySectionUids(
  contentJson: string | null,
  kind: "character" | "location"
): { contentJson: string | null; changed: boolean } {
  const doc = parseDoc(contentJson);
  if (!doc?.content) return { contentJson, changed: false };
  const prefix = kind === "character" ? "anwchar" : "anwloc";
  const seen = new Set<string>();
  let changed = false;
  for (const node of doc.content) {
    if (!entityNameFromHeading(node, kind)) continue;
    const existing = typeof node.attrs?.anwSectionUid === "string"
      ? node.attrs.anwSectionUid.trim()
      : "";
    if (existing && !seen.has(existing)) {
      seen.add(existing);
      continue;
    }
    const uid = `${prefix}_${nanoid(14)}`;
    node.attrs = { ...(node.attrs ?? {}), anwSectionUid: uid };
    seen.add(uid);
    changed = true;
  }
  return { contentJson: changed ? JSON.stringify(doc) : contentJson, changed };
}

export function parseWriterEntityItems(
  contentJson: string | null,
  kind: "character" | "location"
): WriterEntityExportItem[] {
  return entitySections(contentJson, kind).flatMap((section, positionIndex) => {
    const uid = typeof section.heading.attrs?.anwSectionUid === "string"
      ? section.heading.attrs.anwSectionUid.trim()
      : "";
    if (!uid) return [];
    const narrative: Record<string, string | string[]> = {};
    const design: Record<string, string | string[]> = {};
    let group: "narrative" | "design" = "narrative";
    for (const node of section.nodes.slice(1)) {
      const value = textOf(node).trim();
      if (!value) continue;
      if (node.type === "heading" && /^Narrative Canon$/i.test(value)) {
        group = "narrative";
        continue;
      }
      if (node.type === "heading" && /^Comic Dash Design Reference$/i.test(value)) {
        group = "design";
        continue;
      }
      if (node.type === "heading") continue;
      recordLine(group === "design" ? design : narrative, value);
    }
    const fragment = JSON.stringify({ type: "doc", content: section.nodes });
    return [{
      writerSectionUid: uid,
      writerItemNameAtImport: section.name,
      positionIndex,
      name: section.name,
      narrative,
      designReference: Object.keys(design).length ? design : null,
      contentJson: JSON.stringify(section.nodes),
      contentTagged: tiptapJsonToTagged(fragment),
      writerBaselineHash: syncHash(section.nodes),
    }];
  });
}

export function parseEpisodeHeading(
  text: string
): { episodeNumber: number; title: string } | null {
  const match = text.match(/^Episode\s+(\d+)(?:\s*(?:[:\u2014\u2013-]|\/{2,})\s*(.*))?$/i);
  if (!match) return null;
  const episodeNumber = Number(match[1]);
  if (!Number.isInteger(episodeNumber)) return null;
  return {
    episodeNumber,
    title: match[2]?.trim() || `Episode ${episodeNumber}`,
  };
}

function episodeHeadingFromNode(
  node: TiptapNode
): { episodeNumber: number; title: string } | null {
  if (node.type !== "heading") return null;
  return parseEpisodeHeading(textOf(node).trim());
}

function chapterHeadingFromNode(node: TiptapNode): number | null {
  if (node.type !== "heading") return null;
  const match = textOf(node)
    .trim()
    .match(/^Chapter\s+(\d+)(?:\s*[:\u2014\u2013-]\s*.*)?$/i);
  if (!match) return null;
  const chapterNumber = Number(match[1]);
  return Number.isInteger(chapterNumber) && chapterNumber > 0
    ? chapterNumber
    : null;
}

interface ChapterBlock {
  nodes: TiptapNode[];
}

interface EpisodeBlock {
  episodeNumber: number;
  chapter: ChapterBlock | null;
  nodes: TiptapNode[];
}

export function filterTiptapEpisodesByRange(
  contentJson: string | null,
  range?: EpisodeRange
): string | null {
  if (!contentJson || !range) return contentJson;

  let doc: TiptapNode;
  try {
    doc = JSON.parse(contentJson);
  } catch {
    return contentJson;
  }

  if (!Array.isArray(doc.content)) return contentJson;

  const preamble: TiptapNode[] = [];
  const episodes: EpisodeBlock[] = [];
  let activeChapter: ChapterBlock | null = null;
  let activeEpisode: EpisodeBlock | null = null;

  const flushEpisode = () => {
    if (activeEpisode) episodes.push(activeEpisode);
    activeEpisode = null;
  };

  for (const node of doc.content) {
    const episodeHeading = episodeHeadingFromNode(node);
    if (episodeHeading) {
      flushEpisode();
      activeEpisode = {
        episodeNumber: episodeHeading.episodeNumber,
        chapter: activeChapter,
        nodes: [node],
      };
      continue;
    }

    if (chapterHeadingFromNode(node) !== null) {
      flushEpisode();
      activeChapter = { nodes: [node] };
      continue;
    }

    if (activeEpisode) activeEpisode.nodes.push(node);
    else if (activeChapter) activeChapter.nodes.push(node);
    else preamble.push(node);
  }
  flushEpisode();

  const filtered: TiptapNode[] = [...preamble];
  let emittedChapter: ChapterBlock | null = null;
  for (const episode of episodes) {
    if (
      episode.episodeNumber < range.from ||
      episode.episodeNumber > range.to
    ) {
      continue;
    }

    if (episode.chapter && episode.chapter !== emittedChapter) {
      filtered.push(...episode.chapter.nodes);
      emittedChapter = episode.chapter;
    }
    filtered.push(...episode.nodes);
  }

  return JSON.stringify({ ...doc, content: filtered });
}

export function filterTiptapEpisodesByExcludedUids(
  contentJson: string | null,
  excludedUids: Set<string>
): string | null {
  if (!contentJson || excludedUids.size === 0) return contentJson;
  let doc: TiptapNode;
  try {
    doc = JSON.parse(contentJson);
  } catch {
    return contentJson;
  }
  if (!Array.isArray(doc.content)) return contentJson;

  const preamble: TiptapNode[] = [];
  const episodes: Array<EpisodeBlock & { writerSectionUid: string | null }> = [];
  let activeChapter: ChapterBlock | null = null;
  let activeEpisode: (EpisodeBlock & { writerSectionUid: string | null }) | null = null;
  const flushEpisode = () => {
    if (activeEpisode) episodes.push(activeEpisode);
    activeEpisode = null;
  };
  for (const node of doc.content) {
    const episodeHeading = episodeHeadingFromNode(node);
    if (episodeHeading) {
      flushEpisode();
      const uid = node.attrs?.anwSectionUid;
      activeEpisode = {
        episodeNumber: episodeHeading.episodeNumber,
        writerSectionUid: typeof uid === "string" ? uid : null,
        chapter: activeChapter,
        nodes: [node],
      };
      continue;
    }
    if (chapterHeadingFromNode(node) !== null) {
      flushEpisode();
      activeChapter = { nodes: [node] };
      continue;
    }
    if (activeEpisode) activeEpisode.nodes.push(node);
    else if (activeChapter) activeChapter.nodes.push(node);
    else preamble.push(node);
  }
  flushEpisode();

  const filtered: TiptapNode[] = [...preamble];
  let emittedChapter: ChapterBlock | null = null;
  for (const episode of episodes) {
    if (episode.writerSectionUid && excludedUids.has(episode.writerSectionUid)) continue;
    if (episode.chapter && episode.chapter !== emittedChapter) {
      filtered.push(...episode.chapter.nodes);
      emittedChapter = episode.chapter;
    }
    filtered.push(...episode.nodes);
  }
  return JSON.stringify({ ...doc, content: filtered });
}

// Split tagged content by [H2] headings into one section per H2.
function splitByH2(tagged: string): H2Section[] {
  if (!tagged) return [];
  const lines = tagged.split("\n");
  const sections: H2Section[] = [];
  let current: H2Section | null = null;
  const buffer: string[] = [];

  const flush = () => {
    if (current) {
      sections.push({ ...current, body: buffer.join("\n").trim() });
      buffer.length = 0;
    }
  };

  for (const line of lines) {
    const h2 = line.match(/^\[H2\]\s*(.+)/);
    if (h2) {
      flush();
      current = { heading: h2[1].trim(), body: "" };
      continue;
    }
    if (current) buffer.push(line);
  }
  flush();
  return sections;
}

// Split character/location tabs by explicit name headings. Older docs and
// pasted imports often store entity names as H1 "Name: ..." blocks, not H2.
function splitByEntityHeading(tagged: string): H2Section[] {
  if (!tagged) return [];
  const lines = tagged.split("\n");
  const hasExplicitEntityHeading = lines.some((line) =>
    /^\[(?:H[123]|P|UL|OL)\]\s*(?:Name|Location)\s*:\s*.+/i.test(line)
  );
  if (!hasExplicitEntityHeading) return [];

  const sections: H2Section[] = [];
  let current: H2Section | null = null;
  const buffer: string[] = [];

  const flush = () => {
    if (current) {
      sections.push({ ...current, body: buffer.join("\n").trim() });
      buffer.length = 0;
    }
  };

  for (const line of lines) {
    const explicitName = line.match(/^\[(?:H[123]|P|UL|OL)\]\s*((?:Name|Location)\s*:\s*.+)/i);
    if (explicitName) {
      flush();
      current = { heading: explicitName[1].trim(), body: "" };
      continue;
    }
    if (current) buffer.push(line);
  }
  flush();
  return sections;
}

// Extract plain text from a tagged body (strips [P], [UL], [OL] tags).
function bodyToPlainText(body: string): string {
  return body
    .split("\n")
    .map((l) => l.replace(/^\[(P|UL|OL|H\d)\]\s*/, ""))
    .filter(Boolean)
    .join("\n");
}

// Parse series_overview tab: extract Summary and Logline sections.
export function parseSeriesOverview(
  contentJson: string | null
): { summary: string; logline: string } {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  const sections = splitByH2(tagged);
  const find = (name: string) =>
    sections.find((s) => s.heading.toLowerCase() === name.toLowerCase());
  const findLoose = (names: string[]) =>
    sections.find((s) => names.includes(s.heading.toLowerCase()));
  const findInline = (label: string) => {
    const match = tagged.match(
      new RegExp(`^\\[(?:P|UL|OL)\\]\\s*${label}:\\s*(.+)$`, "im")
    );
    return match?.[1]?.trim() ?? "";
  };

  return {
    summary:
      bodyToPlainText(findLoose(["summary", "series summary"])?.body ?? "") ||
      findInline("Summary"),
    logline: bodyToPlainText(find("Logline")?.body ?? "") || findInline("Logline"),
  };
}

function normalizeEntityName(name: string): string {
  return name.replace(/^(?:Name|Location)\s*:\s*/i, "").trim();
}

function productionClassificationFromBody(
  body: string
): ProductionClassification | null {
  const lines = body.split("\n");
  const start = lines.findIndex((line) =>
    /^\[H3\]\s*Production Classification\s*$/i.test(line.trim())
  );
  if (start < 0) return null;

  const fields = new Map<string, string>();
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (/^\[H[123]\]/i.test(line)) break;
    const match = line.match(/^\[(?:P|UL|OL)\]\s*([^:]+):\s*(.*)$/i);
    if (match) fields.set(match[1].trim().toLowerCase(), match[2].trim());
  }

  const tier = PRODUCTION_TIERS.find(
    (value) => value.toLowerCase() === fields.get("tier")?.toLowerCase()
  );
  const role = PRODUCTION_ROLES.find(
    (value) => value.toLowerCase() === fields.get("role")?.toLowerCase()
  );
  const kind = PRODUCTION_KINDS.find(
    (value) => value.toLowerCase() === fields.get("kind")?.toLowerCase()
  );
  if (!tier || !role || !kind) return null;
  const introducedRaw = fields.get("introduced episode") ?? "";
  const introducedEpisode = /^\d+$/.test(introducedRaw)
    ? Number(introducedRaw)
    : null;
  return { tier, role, kind, introducedEpisode };
}

function withoutProductionClassification(body: string): string {
  const lines = body.split("\n");
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (/^\[H3\]\s*Production Classification\s*$/i.test(line.trim())) {
      skipping = true;
      continue;
    }
    if (skipping && /^\[H[123]\]/i.test(line.trim())) skipping = false;
    if (!skipping) kept.push(line);
  }
  return kept.join("\n");
}

function normalizeCharacterDescription(body: string): string {
  return bodyToPlainText(withoutProductionClassification(body)).replace(
    /^Description:\s*/i,
    ""
  );
}

// Parse characters or locations tab: each explicit Name:/Location: heading is
// one entity. Fall back to H2 sections for older manually structured docs.
export function parseH2Entities(
  contentJson: string | null
): ParsedEntity[] {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  const kind = /^\[H[123]\]\s*Location\s*:/im.test(tagged) ? "location" : "character";
  const structured = parseWriterEntityItems(contentJson, kind);
  if (structured.length) {
    return structured.map((item) => ({
      name: item.name,
      description: Object.values(item.narrative).flat().filter(Boolean).join("\n"),
    }));
  }
  const sections = splitByEntityHeading(tagged);
  const entitySections = sections.length > 0 ? sections : splitByH2(tagged);
  return entitySections
    .map((s) => ({
      name: normalizeEntityName(s.heading),
      description: bodyToPlainText(s.body),
    }))
    .filter(
      (entity) =>
        entity.name &&
        !["characters", "locations"].includes(entity.name.toLowerCase())
    );
}

export function parseCharacterEntities(
  contentJson: string | null
): ParsedCharacterEntity[] {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  const sections = splitByEntityHeading(tagged);
  const entitySections = sections.length > 0 ? sections : splitByH2(tagged);
  return entitySections
    .map((section) => ({
      name: normalizeEntityName(section.heading),
      description: normalizeCharacterDescription(section.body),
      productionClassification: productionClassificationFromBody(section.body),
    }))
    .filter(
      (entity) =>
        entity.name &&
        !["characters", "locations"].includes(entity.name.toLowerCase())
    );
}

// Parse a single beat line: "Visual: ... | Dialogue: ... | V.O.: ..."
function parseBeatLine(line: string): EpisodeBeat | null {
  const stripped = line
    .replace(/^\[(P|UL|OL)\]\s*/, "")
    .trim()
    .replace(/^\((.*)\)$/, "$1")
    .trim();
  if (!stripped) return null;
  const extract = (prefix: string): string => {
    const re = new RegExp(`${prefix}:\\s*([^|]*)`, "i");
    return stripped.match(re)?.[1]?.trim() ?? "";
  };
  return {
    visual: extract("Visual"),
    dialogue: extract("Dialogue"),
    vo: extract("V\\.?O\\.?"),
  };
}

// Parse predefined_episodes tab: each Episode heading is one episode.
export function parsePredefinedEpisodes(
  contentJson: string | null
): ParsedEpisode[] {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  if (!tagged) return [];

  const lines = tagged.split("\n");
  const episodes: ParsedEpisode[] = [];
  let current: ParsedEpisode | null = null;

  const flush = () => {
    if (current) episodes.push(current);
    current = null;
  };

  for (const line of lines) {
    const heading = line.match(/^\[H[123]\]\s*(.+)/);
    const parsedHeading = heading ? parseEpisodeHeading(heading[1].trim()) : null;
    if (parsedHeading) {
      flush();
      current = {
        episodeNumber: parsedHeading.episodeNumber,
        title: parsedHeading.title,
        beats: [],
      };
      continue;
    }
    if (heading) {
      flush();
      current = null;
      continue;
    }
    if (current) {
      const beat = parseBeatLine(line);
      if (beat && (beat.visual || beat.dialogue || beat.vo)) {
        current.beats.push(beat);
      }
    }
  }
  flush();
  return episodes;
}

function stripTaggedLine(line: string): string {
  return line.replace(/^\[(?:P|UL|OL|H\d)\]\s*/i, "").trim();
}

function unwrapMarker(line: string): string | null {
  const stripped = stripTaggedLine(line);
  const match = stripped.match(/^\((.*)\)$/);
  return match?.[1]?.trim() ?? null;
}

function markerSegments(marker: string): string[] {
  return marker.split("|").map((part) => part.trim()).filter(Boolean);
}

function markerFields(segments: string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const segment of segments) {
    const match = segment.match(/^([^:]+):\s*(.*)$/);
    if (match) fields.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  return fields;
}

function narrativeDayFromMarker(
  marker: string
): SequenceProductionFacts["narrativeDay"] | null {
  const segments = markerSegments(marker);
  const first = segments[0]?.match(/^Narrative Day:\s*(.+)$/i);
  if (!first) return null;
  const fields = markerFields(segments.slice(1));
  const rawTransition = fields.get("transition") ?? "Unknown";
  const exactTransition = NARRATIVE_TRANSITIONS.find(
    (value) => value.toLowerCase() === rawTransition.toLowerCase()
  );
  const normalizedTransition = rawTransition.trim().toLowerCase();
  const transition = exactTransition
    ?? (/direct\s+continuation|same\s+day/.test(normalizedTransition) ? "Same day" : null)
    ?? (/next\s+(?:day|morning|evening)|following\s+day/.test(normalizedTransition) ? "Next day" : null)
    ?? (/later(?:\s+(?:that|the|same))?\s+(?:day|morning|afternoon|evening|night)|^later$/.test(normalizedTransition) ? "Later same day" : null)
    ?? "Unknown";
  const rawDay = first[1].trim();
  const signedDay = rawDay.match(/^Day\s+([+-]?\d+)$/i);
  const day = signedDay ? `Day ${Number(signedDay[1])}` : "Unknown";
  return { day, transition: transition as NarrativeTransition };
}

function productionEventFromMarker(marker: string): ProductionFactEvent | null {
  const segments = markerSegments(marker);
  const first = segments[0] ?? "";

  const appearance = first.match(/^Appearance Requirement:\s*(.+)$/i);
  if (appearance) {
    const fields = markerFields(segments.slice(1));
    const requirement = fields.get("requirement") ?? "";
    if (!requirement) return null;
    return {
      type: "appearance_requirement",
      subject: appearance[1].trim(),
      occasion: fields.get("occasion") || null,
      requirement,
      lockedDetails: (fields.get("locked details") ?? fields.get("locked detail") ?? "")
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean),
    };
  }

  const continuity = first.match(/^Continuity Fact:\s*(.+)$/i);
  if (continuity) {
    const fields = markerFields(segments.slice(1));
    const fact = fields.get("fact") ?? (segments[1]?.includes(":") ? "" : segments[1] ?? "");
    if (!fact) return null;
    return { type: "continuity_fact", subject: continuity[1].trim(), fact };
  }

  const effect = first.match(/^Appearance Effect:\s*(.+)$/i);
  if (effect) {
    const fields = markerFields(segments.slice(1));
    const effectName = fields.get("effect") ?? (segments[1]?.includes(":") ? "" : segments[1] ?? "");
    const rawStatus = fields.get("status") ?? "";
    const status = (["Starts", "Ongoing", "Resolved"] as const).find(
      (value) => value.toLowerCase() === rawStatus.toLowerCase()
    );
    const finalSegment = segments.at(-1) ?? "";
    const detail = fields.get("detail") ?? (finalSegment.includes(":") ? "" : finalSegment);
    if (!effectName || !status || !detail) return null;
    return {
      type: "appearance_effect",
      subject: effect[1].trim(),
      effect: effectName,
      status: status as AppearanceEffectStatus,
      severity: fields.get("severity") || null,
      detail,
    };
  }

  const group = first.match(/^Group Requirement:\s*(.+)$/i);
  if (group) {
    const fields = markerFields(segments.slice(1));
    const groupAppearance = fields.get("appearance") ?? "";
    if (!groupAppearance) return null;
    return {
      type: "group_requirement",
      subject: group[1].trim(),
      appearance: groupAppearance,
      speakingMembers: (fields.get("speaking members") ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter((value) => Boolean(value) && !/^(?:none|n\/a|not applicable)$/i.test(value)),
    };
  }

  return null;
}

export function parsePredefinedProductionFacts(
  contentJson: string | null
): EpisodeProductionFacts[] {
  const tagged = tiptapJsonToTagged(contentJson ?? null);
  if (!tagged) return [];

  const result: EpisodeProductionFacts[] = [];
  let episode: EpisodeProductionFacts | null = null;
  let sequence: SequenceProductionFacts | null = null;
  let pendingNarrativeDay: SequenceProductionFacts["narrativeDay"] = null;

  const flushSequence = () => {
    if (episode && sequence && (sequence.narrativeDay || sequence.events.length > 0)) {
      episode.sequences.push(sequence);
    }
    sequence = null;
  };
  const flushEpisode = () => {
    flushSequence();
    if (episode?.sequences.length) result.push(episode);
    episode = null;
    pendingNarrativeDay = null;
  };

  for (const line of tagged.split("\n")) {
    const heading = line.match(/^\[H[123]\]\s*(.+)$/i);
    const parsedHeading = heading ? parseEpisodeHeading(heading[1].trim()) : null;
    if (parsedHeading) {
      flushEpisode();
      episode = { ...parsedHeading, sequences: [] };
      continue;
    }
    if (!episode) continue;

    const marker = unwrapMarker(line);
    if (marker) {
      const narrativeDay = narrativeDayFromMarker(marker);
      if (narrativeDay) {
        pendingNarrativeDay = narrativeDay;
        continue;
      }
    }

    const sequenceMatch = stripTaggedLine(line).match(/^Seq\s+(\d+)\s*[\u2014\u2013?\uFFFD-]/i);
    if (sequenceMatch) {
      flushSequence();
      sequence = {
        sequenceNumber: Number(sequenceMatch[1]),
        narrativeDay: pendingNarrativeDay,
        events: [],
      };
      pendingNarrativeDay = null;
      continue;
    }

    if (marker && sequence) {
      const event = productionEventFromMarker(marker);
      if (event) sequence.events.push(event);
    }
  }
  flushEpisode();
  return result;
}
