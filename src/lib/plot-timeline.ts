import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import {
  NARRATIVE_TRANSITIONS,
  type NarrativeTransition,
} from "@/lib/production-continuity";

export const PLOT_TIMELINE_CONTRACT_VERSION = "v1.0";

export const PLOT_TIMELINE_CONTRACT = `
━━━ MICRODRAMA PLOT TIMELINE CONTRACT v1.0 ━━━

Every Episode plot owns one timeline marker immediately after its Episode heading:
(Narrative Day: <Day signed-integer | Unknown> | Transition: <Start | Same day | Later same day | Next day | Flashback | Flashforward | Unknown>)

- Treat the marker as story data, not decorative prose. Preserve it when editing or copying a Plot.
- Day is a relative signed coordinate. Day -100, Day 0, and Day 100 are all valid; it is not the episode number or a calendar date.
- For Episode 1, use an explicit supplied Day N anchor when one exists; otherwise establish Day 0 with Start.
- Same day and Later same day retain the prior known mainline coordinate. Next day increments it by one.
- Flashback and Flashforward are temporary coordinates and never move the mainline cursor.
- If neither an explicit coordinate nor a deterministic transition from a known coordinate is available, use Unknown. Do not guess.
- Narrative Day is required. Appearance, continuity, and group markers remain optional and must only express explicit story facts.
`.trim();

export interface PlotTimelineMarker {
  day: string;
  dayIndex: number | null;
  transition: NarrativeTransition;
}

export interface PlotTimelineDiagnostic {
  episodeNumber: number;
  code: "inserted_origin" | "carried_existing" | "inserted_unknown" | "canonicalized" | "duplicate_removed" | "invalid_replaced";
}

export interface NormalizedPlotTimeline {
  tagged: string;
  diagnostics: PlotTimelineDiagnostic[];
}

const EPISODE_HEADING_RE = /^\s*\[H[1-6]\]\s*(?:Episode\s+(\d+)\b|(\d+)\s*\.)/i;
const MARKER_RE = /^\s*(?:\[P\]\s*)?\(Narrative Day:\s*(Day\s+[+-]?\d+|[+-]?\d+|Unknown)\s*\|\s*Transition:\s*(Start|Same\s+day|Later\s+same\s+day|Next\s+day|Flashback|Flashforward|Unknown)\s*\)\s*$/i;
const NARRATIVE_DAY_LINE_RE = /^\s*(?:\[P\]\s*)?\(Narrative Day:/i;

function taggedEpisodeNumber(line: string): number | null {
  const match = line.match(EPISODE_HEADING_RE);
  return match ? Number(match[1] ?? match[2]) : null;
}

function canonicalTransition(value: string): NarrativeTransition | null {
  const found = NARRATIVE_TRANSITIONS.find((transition) => transition.toLowerCase() === value.trim().toLowerCase());
  return found ?? null;
}

export function parsePlotTimelineMarker(value: string): PlotTimelineMarker | null {
  const match = value.match(MARKER_RE);
  if (!match) return null;
  const transition = canonicalTransition(match[2]);
  if (!transition) return null;
  const rawDay = match[1].trim();
  if (/^Unknown$/i.test(rawDay)) return { day: "Unknown", dayIndex: null, transition };
  const index = Number(rawDay.replace(/^Day\s+/i, ""));
  if (!Number.isSafeInteger(index)) return null;
  return { day: `Day ${index}`, dayIndex: index, transition };
}

export function formatPlotTimelineMarker(marker: Pick<PlotTimelineMarker, "day" | "transition">): string {
  return `[P] (Narrative Day: ${marker.day} | Transition: ${marker.transition})`;
}

export function plotTimelineMarkersByEpisode(tagged: string): Map<number, PlotTimelineMarker> {
  const result = new Map<number, PlotTimelineMarker>();
  let episodeNumber: number | null = null;
  for (const line of tagged.split(/\r?\n/)) {
    const headingEpisode = taggedEpisodeNumber(line);
    if (headingEpisode !== null) episodeNumber = headingEpisode;
    else if (episodeNumber !== null && !result.has(episodeNumber)) {
      const marker = parsePlotTimelineMarker(line);
      if (marker) result.set(episodeNumber, marker);
    }
  }
  return result;
}

function resolveMarker(marker: PlotTimelineMarker, mainline: number | null): PlotTimelineMarker {
  if (marker.dayIndex !== null) return marker;
  if ((marker.transition === "Same day" || marker.transition === "Later same day") && mainline !== null) {
    return { ...marker, day: `Day ${mainline}`, dayIndex: mainline };
  }
  if (marker.transition === "Next day" && mainline !== null) {
    return { ...marker, day: `Day ${mainline + 1}`, dayIndex: mainline + 1 };
  }
  return marker;
}

function advancesMainline(marker: PlotTimelineMarker): boolean {
  return marker.dayIndex !== null && marker.transition !== "Flashback" && marker.transition !== "Flashforward";
}

export function normalizePlotTimelineTagged(incoming: string, previous = ""): NormalizedPlotTimeline {
  const previousMarkers = plotTimelineMarkersByEpisode(previous);
  const lines = incoming.split(/\r?\n/);
  const diagnostics: PlotTimelineDiagnostic[] = [];
  const output: string[] = [];
  let mainline: number | null = null;

  for (let index = 0; index < lines.length;) {
    const headingEpisode = taggedEpisodeNumber(lines[index]);
    if (headingEpisode === null) {
      output.push(lines[index]);
      index += 1;
      continue;
    }

    const episodeNumber = headingEpisode;
    let end = index + 1;
    while (end < lines.length && taggedEpisodeNumber(lines[end]) === null) end += 1;
    const section = lines.slice(index + 1, end);
    const supplied = section.map(parsePlotTimelineMarker).filter((value): value is PlotTimelineMarker => Boolean(value));
    const malformed = section.some((line) => NARRATIVE_DAY_LINE_RE.test(line) && !parsePlotTimelineMarker(line));
    let marker = supplied[0] ?? previousMarkers.get(episodeNumber) ?? null;
    if (!supplied.length && marker) diagnostics.push({ episodeNumber, code: "carried_existing" });
    if (!marker && episodeNumber === 1) {
      marker = { day: "Day 0", dayIndex: 0, transition: "Start" };
      diagnostics.push({ episodeNumber, code: "inserted_origin" });
    }
    if (!marker) {
      marker = { day: "Unknown", dayIndex: null, transition: "Unknown" };
      diagnostics.push({ episodeNumber, code: "inserted_unknown" });
    }
    if (episodeNumber === 1 && marker.dayIndex === null && (marker.transition === "Start" || marker.transition === "Unknown")) {
      marker = { day: "Day 0", dayIndex: 0, transition: "Start" };
      diagnostics.push({ episodeNumber, code: "inserted_origin" });
    }
    const resolved = resolveMarker(marker, mainline);
    if (formatPlotTimelineMarker(resolved) !== section.find((line) => parsePlotTimelineMarker(line))) {
      diagnostics.push({ episodeNumber, code: "canonicalized" });
    }
    if (supplied.length > 1) diagnostics.push({ episodeNumber, code: "duplicate_removed" });
    if (malformed) diagnostics.push({ episodeNumber, code: "invalid_replaced" });
    if (advancesMainline(resolved)) mainline = resolved.dayIndex;
    else if (resolved.transition === "Unknown") mainline = null;

    output.push(lines[index], formatPlotTimelineMarker(resolved));
    output.push(...section.filter((line) => !NARRATIVE_DAY_LINE_RE.test(line)));
    index = end;
  }
  return { tagged: output.join("\n"), diagnostics };
}

export function normalizePlotTimelineContentJson(incomingJson: string, previousJson: string | null = null): {
  contentJson: string;
  diagnostics: PlotTimelineDiagnostic[];
} {
  const incoming = tiptapJsonToTagged(incomingJson);
  const previous = tiptapJsonToTagged(previousJson);
  const normalized = normalizePlotTimelineTagged(incoming, previous);
  let doc: {
    type?: string;
    content?: Array<{ type?: string; attrs?: Record<string, unknown>; content?: Array<{ type?: string; text?: string; [key: string]: unknown }>; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  try {
    doc = JSON.parse(incomingJson) as typeof doc;
  } catch {
    return { contentJson: incomingJson, diagnostics: normalized.diagnostics };
  }
  if (!Array.isArray(doc.content)) return { contentJson: incomingJson, diagnostics: normalized.diagnostics };
  const normalizedMarkers = plotTimelineMarkersByEpisode(normalized.tagged);
  const textOfNode = (node: { content?: Array<{ text?: string }> }) => node.content?.map((child) => child.text ?? "").join("") ?? "";
  const nextContent: typeof doc.content = [];
  let activeEpisode: number | null = null;
  for (const node of doc.content) {
    const text = textOfNode(node);
    const heading = node.type === "heading" ? text.match(/^\s*(?:Episode\s+(\d+)\b|(\d+)\s*\.)/i) : null;
    if (heading) {
      activeEpisode = Number(heading[1] ?? heading[2]);
      nextContent.push(node);
      const marker = normalizedMarkers.get(activeEpisode);
      if (marker) {
        nextContent.push({
          type: "paragraph",
          content: [{ type: "text", text: formatPlotTimelineMarker(marker).replace(/^\[P\]\s*/, "") }],
        });
      }
      continue;
    }
    if (activeEpisode !== null && node.type === "paragraph" && NARRATIVE_DAY_LINE_RE.test(text)) continue;
    nextContent.push(node);
  }
  doc.content = nextContent;
  return {
    contentJson: JSON.stringify(doc),
    diagnostics: normalized.diagnostics,
  };
}
