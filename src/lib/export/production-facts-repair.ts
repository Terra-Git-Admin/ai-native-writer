import { generateText, jsonSchema, Output } from "ai";
import { getAIModel } from "@/lib/ai/providers";
import { tiptapJsonToStudioText } from "@/lib/ai/studio-conversation";
import {
  NARRATIVE_TRANSITIONS,
  type AppearanceEffectStatus,
  type EpisodeProductionFacts,
  type NarrativeTransition,
  type ProductionFactEvent,
  type SequenceProductionFacts,
} from "@/lib/production-continuity";
import { parsePlotTimelineMarker } from "@/lib/plot-timeline";
import { contentHash, logEvent } from "@/lib/saveTrace";
import { deriveProductionTimeline } from "@/lib/production-timeline";
import { parsePredefinedEpisodes, parsePredefinedProductionFacts } from "./tiptap-parser";

const REPAIR_BATCH_SIZE = 10;
const DAY_LABEL_RE = /^(?:Day\s+[+-]?\d+|Unknown)$/i;

export type ProductionFactCandidateKind =
  | "narrative_day"
  | "appearance_requirement"
  | "continuity_fact"
  | "appearance_effect"
  | "group_requirement";

export interface ProductionFactRepairCandidate {
  kind: ProductionFactCandidateKind;
  episodeNumber: number;
  sequenceNumber: number;
  source: "predefined" | "plot";
  evidenceQuote: string;
  day: string | null;
  transition: NarrativeTransition | null;
  subject: string | null;
  occasion: string | null;
  requirement: string | null;
  lockedDetails: string[];
  fact: string | null;
  effect: string | null;
  status: AppearanceEffectStatus | null;
  severity: string | null;
  detail: string | null;
  appearance: string | null;
  speakingMembers: string[];
}

export interface ProductionFactRepairSource {
  episodeNumber: number;
  title: string;
  predefined: string;
  plot: string;
}

export type ProductionFactAnalyzer = (
  sources: ProductionFactRepairSource[]
) => Promise<ProductionFactRepairCandidate[]>;

interface AnalyzerOutput {
  candidates: ProductionFactRepairCandidate[];
}

const nullableString = () => ({ anyOf: [{ type: "string" as const }, { type: "null" as const }] });
const analyzerOutput = Output.object({
  name: "writer_export_production_fact_repair",
  description: "Evidence-bound production facts for exported Predefined episodes.",
  schema: jsonSchema<AnalyzerOutput>({
    type: "object",
    additionalProperties: false,
    required: ["candidates"],
    properties: {
      candidates: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "kind", "episodeNumber", "sequenceNumber", "source", "evidenceQuote",
            "day", "transition", "subject", "occasion", "requirement", "lockedDetails",
            "fact", "effect", "status", "severity", "detail", "appearance", "speakingMembers",
          ],
          properties: {
            kind: { type: "string", enum: ["narrative_day", "appearance_requirement", "continuity_fact", "appearance_effect", "group_requirement"] },
            episodeNumber: { type: "integer", minimum: 1 },
            sequenceNumber: { type: "integer", minimum: 1 },
            source: { type: "string", enum: ["predefined", "plot"] },
            evidenceQuote: { type: "string", minLength: 1 },
            day: nullableString(),
            transition: { anyOf: [{ type: "string", enum: [...NARRATIVE_TRANSITIONS] }, { type: "null" }] },
            subject: nullableString(),
            occasion: nullableString(),
            requirement: nullableString(),
            lockedDetails: { type: "array", items: { type: "string" } },
            fact: nullableString(),
            effect: nullableString(),
            status: { anyOf: [{ type: "string", enum: ["Starts", "Ongoing", "Resolved"] }, { type: "null" }] },
            severity: nullableString(),
            detail: nullableString(),
            appearance: nullableString(),
            speakingMembers: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  }),
});

function normalizeEvidence(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function splitEpisodes(text: string): Map<number, string> {
  const result = new Map<number, string>();
  let episodeNumber: number | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (episodeNumber !== null) result.set(episodeNumber, lines.join("\n").trim());
  };
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^Episode\s+(\d+)(?:\s*(?::|\u2014|\u2013|-|\/{2,})|$)/i);
    if (match) {
      flush();
      episodeNumber = Number(match[1]);
      lines = [line];
    } else if (episodeNumber !== null) {
      lines.push(line);
    }
  }
  flush();
  return result;
}

function sequenceNumbers(text: string): number[] {
  const values = Array.from(text.matchAll(/^\s*Seq\s+(\d+)\s*[\u2014\u2013?\uFFFD-]/gim), (match) => Number(match[1]));
  return [...new Set(values.filter((value) => Number.isInteger(value) && value > 0))];
}

export function productionFactRepairSources(
  predefinedContentJson: string | null,
  plotContentJson: string | null
): ProductionFactRepairSource[] {
  const predefinedText = tiptapJsonToStudioText(predefinedContentJson);
  const plotText = tiptapJsonToStudioText(plotContentJson);
  const predefinedByEpisode = splitEpisodes(predefinedText);
  const plotByEpisode = splitEpisodes(plotText);
  return parsePredefinedEpisodes(predefinedContentJson).map((episode) => ({
    episodeNumber: episode.episodeNumber,
    title: episode.title,
    predefined: predefinedByEpisode.get(episode.episodeNumber) ?? "",
    plot: plotByEpisode.get(episode.episodeNumber) ?? "",
  }));
}

async function analyzeProductionFacts(sources: ProductionFactRepairSource[]): Promise<ProductionFactRepairCandidate[]> {
  const result = await generateText({
    model: await getAIModel("gemini-3.1-pro-preview", true),
    system: `You repair structured production facts for a Writer export. Return only facts explicitly supported by the supplied episode screenplay or matching plot. Every candidate must include a short verbatim evidenceQuote from its declared source. Evidence precedence is explicit final screenplay prose, then an existing valid marker, then the matching plot. Never infer an optional fact from silence. For narrative_day, day must be Day N only when the number is explicit; otherwise use Unknown. Use transition to preserve explicit same-day, later-same-day, next-day, flashback, or unknown continuity. Inspect all five kinds: narrative_day, appearance_requirement, continuity_fact, appearance_effect, group_requirement. Appearance Requirement, Continuity Fact, and Appearance Effect subjects must contain only the person name or explicitly named character role. Put body parts, clothing, wounds, and visual details in the relevant effect, requirement, or detail fields, never in subject. Subjects must never be props, vehicles, locations, clothes, bags, groceries, furniture, or other objects. Group Requirement is only for a group of people explicitly present in the screenplay, never a convoy or object collection. Continuity Fact must be a persistent state carried across story moments, not a momentary action such as dropping, opening, walking, or speaking. Do not invent wardrobe or character-design choices.`,
    prompt: JSON.stringify({ episodes: sources }),
    output: analyzerOutput,
  });
  return (result.output as AnalyzerOutput).candidates;
}

function validEvidence(candidate: ProductionFactRepairCandidate, source: ProductionFactRepairSource): boolean {
  const haystack = candidate.source === "predefined" ? source.predefined : source.plot;
  const quote = normalizeEvidence(candidate.evidenceQuote);
  return quote.length >= 3 && normalizeEvidence(haystack).includes(quote);
}

function adjacentSourceSupportsDayCarry(
  candidate: ProductionFactRepairCandidate,
  source: ProductionFactRepairSource,
  sources: ProductionFactRepairSource[]
): boolean {
  if (candidate.transition !== "Same day" && candidate.transition !== "Later same day") return false;
  const previous = sources.find((value) => value.episodeNumber === source.episodeNumber - 1);
  if (!previous) return false;
  const timeTokens = (text: string) => new Set(text.toLocaleLowerCase().match(/morning|afternoon|evening|night|dawn|dusk/g) ?? []);
  const previousHeadings = previous.predefined.split(/\r?\n/).filter((line) => /^\s*Seq\s+\d+\b/i.test(line));
  const currentHeading = source.predefined.split(/\r?\n/).find((line) => /^\s*Seq\s+\d+\b/i.test(line)) ?? "";
  const previousTimes = timeTokens(previousHeadings.at(-1) ?? "");
  return previousTimes.size > 0 && [...timeTokens(currentHeading)].some((token) => previousTimes.has(token));
}

function narrativeCandidateAllowed(
  candidate: ProductionFactRepairCandidate,
  source: ProductionFactRepairSource,
  sources: ProductionFactRepairSource[]
): boolean {
  if (candidate.kind !== "narrative_day" || !candidate.day || !candidate.transition) return false;
  const evidence = candidate.evidenceQuote;
  if (/^Day\s+[+-]?\d+$/i.test(candidate.day) && !normalizeEvidence(evidence).includes(normalizeEvidence(candidate.day))) {
    return false;
  }
  if (candidate.transition === "Start" && candidate.episodeNumber !== 1) return false;
  if (candidate.transition === "Next day" && !/\b(?:next|following)\s+(?:day|morning|afternoon|evening|night)\b/i.test(evidence)) return false;
  if (candidate.transition === "Later same day" && !/\b(?:hours? later|a few hours later|later\s+(?:that|the|same)?\s*(?:day|morning|afternoon|evening|night)|jumping\s+ahead\s+(?:a\s+)?few\s+hours)\b/i.test(evidence) && !adjacentSourceSupportsDayCarry(candidate, source, sources)) return false;
  if (candidate.transition === "Same day" && !/\b(?:same day|continuous|continuation|picking\s+up\s+(?:right|the exact second)|immediately\s+(?:after|following)|right\s+where\s+.+\s+left\s+off|still\s+(?:that|the|same)?\s*(?:morning|afternoon|evening|night))\b/i.test(evidence) && !adjacentSourceSupportsDayCarry(candidate, source, sources)) return false;
  if (candidate.transition === "Flashback" && !/\b(?:flashback|years? earlier|months? earlier|days? earlier)\b/i.test(evidence)) return false;
  if (candidate.transition === "Flashforward" && !/\b(?:flashforward|flash-forward|years? later|months? later|days? later)\b/i.test(evidence)) return false;
  return true;
}

function eventFromCandidate(candidate: ProductionFactRepairCandidate): ProductionFactEvent | null {
  const subject = candidate.subject?.trim() ?? "";
  if (candidate.kind === "appearance_requirement" && subject && candidate.requirement?.trim()) {
    return { type: "appearance_requirement", subject, occasion: candidate.occasion?.trim() || null, requirement: candidate.requirement.trim(), lockedDetails: candidate.lockedDetails.map((value) => value.trim()).filter(Boolean) };
  }
  if (candidate.kind === "continuity_fact" && subject && candidate.fact?.trim()) {
    return { type: "continuity_fact", subject, fact: candidate.fact.trim() };
  }
  if (candidate.kind === "appearance_effect" && subject && candidate.effect?.trim() && candidate.status && candidate.detail?.trim()) {
    return { type: "appearance_effect", subject, effect: candidate.effect.trim(), status: candidate.status, severity: candidate.severity?.trim() || null, detail: candidate.detail.trim() };
  }
  if (candidate.kind === "group_requirement" && subject && candidate.appearance?.trim()) {
    return { type: "group_requirement", subject, appearance: candidate.appearance.trim(), speakingMembers: candidate.speakingMembers.map((value) => value.trim()).filter(Boolean) };
  }
  return null;
}

function eventWords(event: ProductionFactEvent): Set<string> {
  const value = event.type === "appearance_requirement"
    ? `${event.requirement} ${event.lockedDetails.join(" ")}`
    : event.type === "continuity_fact"
      ? event.fact
      : event.type === "appearance_effect"
        ? `${event.effect} ${event.detail}`
        : `${event.appearance} ${event.speakingMembers.join(" ")}`;
  return new Set(value.toLocaleLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
}

function isDuplicateEvent(existing: ProductionFactEvent, candidate: ProductionFactEvent): boolean {
  if (existing.type !== candidate.type || normalizedSubject(existing.subject) !== normalizedSubject(candidate.subject)) return false;
  const existingWords = eventWords(existing);
  return [...eventWords(candidate)].some((word) => existingWords.has(word));
}

function normalizedSubject(value: string): string {
  return value.toLocaleLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
}

function screenplaySubjects(text: string, sequenceNumber: number): Map<string, string> {
  const subjects = new Map<string, string>();
  let activeSequence: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const sequence = line.match(/^\s*Seq\s+(\d+)\s*[-\u2013\u2014?\uFFFD]/i);
    if (sequence) activeSequence = Number(sequence[1]);
    if (activeSequence !== sequenceNumber) continue;
    if (sequence && line.includes("|")) {
      const characterField = line.split("|").at(-1) ?? "";
      for (const value of characterField.split(/,|\s+&\s+/)) {
        const display = value.replace(/\([^)]*\)/g, "").trim();
        const subject = normalizedSubject(display);
        if (subject) subjects.set(subject, display);
      }
    }
    const speaker = line.match(/^\s*([A-Z][A-Z .'-]{1,60})(?:\s*\([^)]*\))?:/);
    if (speaker) {
      const display = speaker[1].trim();
      subjects.set(normalizedSubject(display), display);
    }
  }
  return subjects;
}

function canonicalCandidateSubject(
  candidate: ProductionFactRepairCandidate,
  source: ProductionFactRepairSource
): string | null {
  if (candidate.kind === "narrative_day") return "";
  const subject = candidate.subject?.trim();
  if (!subject) return null;
  const allowed = screenplaySubjects(source.predefined, candidate.sequenceNumber);
  const orderedAllowed = [...allowed.entries()].sort(([left], [right]) => right.length - left.length);
  const parts = subject.split(/\s+(?:and|&)\s+/i).map(normalizedSubject).filter(Boolean);
  if (!parts.length) return null;
  const canonicalParts = parts.map((part) => {
    const exact = allowed.get(part);
    if (exact) return exact;
    const possessive = orderedAllowed.find(([name]) => part.startsWith(`${name}'s `));
    return possessive?.[1] ?? null;
  });
  if (canonicalParts.some((part) => !part)) return null;
  if (candidate.kind === "continuity_fact") {
    const fact = candidate.fact ?? "";
    if (!/\b(?:is|are|has|have|wears?|carries|holds|keeps|remains|continues|changed|missing|injured|knows|owns|possesses)\b/i.test(fact)) return null;
  }
  return canonicalParts.join(" and ");
}

function sequenceSections(text: string): Map<number, string> {
  const sections = new Map<number, string[]>();
  let activeSequence: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*Seq\s+(\d+)\s*[-\u2013\u2014?\uFFFD]/i);
    if (match) {
      activeSequence = Number(match[1]);
      if (!sections.has(activeSequence)) sections.set(activeSequence, []);
    }
    if (activeSequence !== null) sections.get(activeSequence)?.push(line);
  }
  return new Map([...sections].map(([number, lines]) => [number, lines.join("\n")]));
}

function explicitNarrativeDay(text: string): SequenceProductionFacts["narrativeDay"] {
  const dayMatch = text.match(/\bDay\s+([+-]?\d+)\b/i);
  const day = dayMatch ? `Day ${Number(dayMatch[1])}` : "Unknown";
  if (/\b(?:flashback|years? earlier|months? earlier|days? earlier)\b/i.test(text)) return { day, transition: "Flashback" };
  if (/\b(?:flashforward|flash-forward|years? later|months? later|days? later)\b/i.test(text)) return { day, transition: "Flashforward" };
  if (/\b(?:next|following)\s+(?:day|morning|afternoon|evening|night)\b/i.test(text)) return { day, transition: "Next day" };
  if (/\b(?:hours? later|later\s+(?:that|the|same)?\s*(?:day|morning|afternoon|evening|night))\b/i.test(text)) return { day, transition: "Later same day" };
  if (/\b(?:same day|continuous|continuation|picking\s+up\s+(?:right|the exact second)|immediately\s+(?:after|following)|right\s+where\s+.+\s+left\s+off|still\s+(?:that|the|same)?\s*(?:morning|afternoon|evening|night))\b/i.test(text)) return { day, transition: "Same day" };
  return dayMatch ? { day, transition: "Unknown" } : null;
}

function applyExplicitNarrativeDays(
  sources: ProductionFactRepairSource[],
  repaired: EpisodeProductionFacts[]
): void {
  for (const source of sources) {
    const episode = repaired.find((value) => value.episodeNumber === source.episodeNumber);
    if (!episode) continue;
    const sections = sequenceSections(source.predefined);
    const firstSequenceNumber = [...sections.keys()][0] ?? episode.sequences[0]?.sequenceNumber ?? 1;
    const plotMarker = source.plot
      .split(/\r?\n/)
      .map(parsePlotTimelineMarker)
      .find((value) => value !== null) ?? null;
    for (const [sequenceNumber, text] of sections) {
      const narrativeDay = explicitNarrativeDay(text);
      if (narrativeDay) sequenceFor(episode, sequenceNumber).narrativeDay = narrativeDay;
    }
    if (plotMarker) {
      sequenceFor(episode, firstSequenceNumber).narrativeDay = {
        day: plotMarker.day,
        transition: plotMarker.transition,
        evidence: "formal Microdrama Plot marker",
      };
      continue;
    }
    const plotOpening = source.plot.match(/^[\s\S]*?[.!?](?:\s|$)/)?.[0] ?? source.plot.slice(0, 500);
    const plotNarrativeDay = explicitNarrativeDay(plotOpening);
    if (firstSequenceNumber && plotNarrativeDay?.transition === "Same day") {
      const firstSequence = sequenceFor(episode, firstSequenceNumber);
      if (!firstSequence.narrativeDay || firstSequence.narrativeDay.day === "Unknown") {
        firstSequence.narrativeDay = plotNarrativeDay;
      }
    }
  }
}

function sequenceFor(episode: EpisodeProductionFacts, sequenceNumber: number): SequenceProductionFacts {
  let sequence = episode.sequences.find((value) => value.sequenceNumber === sequenceNumber);
  if (!sequence) {
    sequence = { sequenceNumber, narrativeDay: null, events: [] };
    episode.sequences.push(sequence);
    episode.sequences.sort((left, right) => left.sequenceNumber - right.sequenceNumber);
  }
  return sequence;
}

function normalizedExistingFacts(
  sources: ProductionFactRepairSource[],
  existing: EpisodeProductionFacts[]
): EpisodeProductionFacts[] {
  const existingEventAllowed = (
    source: ProductionFactRepairSource,
    sequenceNumber: number,
    event: ProductionFactEvent
  ) => {
    const allowed = screenplaySubjects(source.predefined, sequenceNumber);
    const subjectParts = event.subject.split(/\s+(?:and|&)\s+/i).map(normalizedSubject).filter(Boolean);
    if (!subjectParts.length || subjectParts.some((subject) => !allowed.has(subject))) return false;
    if (event.type === "continuity_fact") {
      return /\b(?:is|are|has|have|wears?|carries|holds|keeps|remains|continues|changed|missing|injured|knows|owns|possesses)\b/i.test(event.fact);
    }
    return true;
  };
  return sources.map((source) => {
    const prior = existing.find((episode) => episode.episodeNumber === source.episodeNumber);
    const sequences = (prior?.sequences ?? []).map((sequence) => ({
      ...sequence,
      narrativeDay: sequence.narrativeDay && DAY_LABEL_RE.test(sequence.narrativeDay.day)
        ? sequence.narrativeDay
        : null,
      events: sequence.events.filter((event) => existingEventAllowed(source, sequence.sequenceNumber, event)),
    }));
    return { episodeNumber: source.episodeNumber, title: source.title, sequences };
  });
}

export async function resolveProductionFactsForExport(input: {
  predefinedContentJson: string | null;
  plotContentJson: string | null;
  analyzer?: ProductionFactAnalyzer;
  enabled?: boolean;
  episodeNumbers?: number[];
}): Promise<EpisodeProductionFacts[]> {
  const existing = parsePredefinedProductionFacts(input.predefinedContentJson);
  const selectEpisodes = (facts: EpisodeProductionFacts[]) => {
    if (!input.episodeNumbers) return facts;
    const selected = new Set(input.episodeNumbers);
    return facts.filter((episode) => selected.has(episode.episodeNumber));
  };
  const enabled = input.enabled ?? process.env.WRITER_EXPORT_PRODUCTION_FACT_REPAIR_ENABLED !== "false";
  if (!enabled) return selectEpisodes(deriveProductionTimeline(existing));

  const sources = productionFactRepairSources(input.predefinedContentJson, input.plotContentJson);
  const repaired = normalizedExistingFacts(sources, existing);
  const candidates: ProductionFactRepairCandidate[] = [];
  let analyzerFailed = false;
  try {
    for (let index = 0; index < sources.length; index += REPAIR_BATCH_SIZE) {
      candidates.push(...await (input.analyzer ?? analyzeProductionFacts)(sources.slice(index, index + REPAIR_BATCH_SIZE)));
    }
  } catch (error) {
    analyzerFailed = true;
    console.warn("[writer-export] production-fact repair analyzer failed; using verified existing facts and safe fallbacks", error instanceof Error ? error.message : String(error));
  }

  let accepted = 0;
  let rejected = 0;
  const rejectedCandidates: Array<{ episodeNumber: number; sequenceNumber: number; kind: ProductionFactCandidateKind; reason: string }> = [];
  const reject = (candidate: ProductionFactRepairCandidate, reason: string) => {
    rejected += 1;
    rejectedCandidates.push({
      episodeNumber: candidate.episodeNumber,
      sequenceNumber: candidate.sequenceNumber,
      kind: candidate.kind,
      reason,
    });
  };
  for (const candidate of candidates) {
    const source = sources.find((value) => value.episodeNumber === candidate.episodeNumber);
    const episode = repaired.find((value) => value.episodeNumber === candidate.episodeNumber);
    if (!source || !episode) {
      reject(candidate, "episode_not_selected");
      continue;
    }
    if (!validEvidence(candidate, source)) {
      reject(candidate, "evidence_quote_not_found");
      continue;
    }
    const canonicalSubject = canonicalCandidateSubject(candidate, source);
    if (candidate.kind !== "narrative_day" && !canonicalSubject) {
      reject(candidate, "subject_or_fact_not_allowed");
      continue;
    }
    const knownSequences = sequenceNumbers(source.predefined);
    if (knownSequences.length && !knownSequences.includes(candidate.sequenceNumber)) {
      reject(candidate, "sequence_not_found");
      continue;
    }
    const sequence = sequenceFor(episode, candidate.sequenceNumber);
    if (candidate.kind === "narrative_day") {
      if (!candidate.day || !DAY_LABEL_RE.test(candidate.day) || !candidate.transition || !NARRATIVE_TRANSITIONS.includes(candidate.transition)) {
        reject(candidate, "invalid_narrative_payload");
        continue;
      }
      if (!narrativeCandidateAllowed(candidate, source, sources)) {
        reject(candidate, "narrative_evidence_not_explicit");
        continue;
      }
      const explicitScreenplayEvidence = candidate.source === "predefined"
        && !/^\s*\(Narrative Day:/i.test(candidate.evidenceQuote);
      if (!sequence.narrativeDay || explicitScreenplayEvidence) {
        sequence.narrativeDay = { day: candidate.day, transition: candidate.transition };
      }
      accepted += 1;
      continue;
    }
    const event = eventFromCandidate({ ...candidate, subject: canonicalSubject });
    if (!event) {
      reject(candidate, "invalid_event_payload");
      continue;
    }
    if (!sequence.events.some((value) => isDuplicateEvent(value, event))) sequence.events.push(event);
    accepted += 1;
  }

  // Literal screenplay language wins over model classifications and existing markers.
  // This never calculates a day number or invents a relationship between episodes.
  applyExplicitNarrativeDays(sources, repaired);

  let fallbacks = 0;
  for (const source of sources) {
    const episode = repaired.find((value) => value.episodeNumber === source.episodeNumber);
    if (!episode) continue;
    const firstSequence = sequenceNumbers(source.predefined)[0] ?? episode.sequences[0]?.sequenceNumber ?? 1;
    const sequence = sequenceFor(episode, firstSequence);
    if (!sequence.narrativeDay) {
      sequence.narrativeDay = { day: "Unknown", transition: "Unknown" };
      fallbacks += 1;
    }
  }

  logEvent("export.production_facts.repair", {
    enabled: true,
    episodes: sources.length,
    candidates: candidates.length,
    accepted,
    rejected,
    fallbacks,
    analyzerFailed,
    rejectedCandidates,
    predefinedHash: contentHash(input.predefinedContentJson),
    plotHash: contentHash(input.plotContentJson),
  });
  return selectEpisodes(deriveProductionTimeline(repaired));
}
