import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { CANONICAL_TABS } from "@/lib/canonical-tabs";
import * as schema from "@/lib/db/schema";
import { documents, tabs } from "@/lib/db/schema";
import { extractEpisodeSections } from "@/lib/editor/episode-sections";
import { firstMissingEpisodeNumber, type SeasonPlanSourceReceipt } from "@/lib/plot-lab-v2/season-plan-contracts";
import { stripAllManagedSections, unwrapAllManagedSections } from "@/lib/plot-lab-v2/season-plan-managed-content";

type Database = BetterSQLite3Database<typeof schema>;

export interface SeasonPlanSourcePacket {
  orientation: "portrait" | "landscape";
  acceptedPlots: string;
  predefinedEvidence: string;
  decisions: string;
  characters: string;
  writerSketch: string;
  worldState: string;
  seriesOverview: string;
  latestPlottedEpisode?: number;
  continuationEpisode: number;
  continuationAnchorEpisode: number;
  latestScriptedEpisode?: number;
  monetizationEpisode?: number;
  latestAcceptedEpisode?: { number: number; text: string };
  latestAcceptedEpisodes: Array<{ number: number; label: string; text: string; contentHash: string }>;
  canonicalEpisodes: Array<{ number: number; label: string; text: string; contentHash: string }>;
  canonicalPlotIssues: string[];
  receipt: SeasonPlanSourceReceipt;
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function trimContext(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n[P] [Earlier context truncated at a safe generation limit]`;
}

function normalizedEpisodeText(value: string): string {
  return value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).join("\n").trim();
}

export function analyzeSeasonPlanEpisodeContext(content: string | null, fullLimit: number): { text: string; latest?: number; continuationEpisode: number; continuationAnchorEpisode: number; monetizationEpisode?: number; latestEpisode?: { number: number; text: string }; snapshots: Array<{ number: number; label: string; text: string; contentHash: string }>; tail: Array<{ number: number; label: string; text: string; contentHash: string }>; issues: string[] } {
  const sections = extractEpisodeSections(content);
  if (sections.length === 0) return { text: "", continuationEpisode: 1, continuationAnchorEpisode: 0, snapshots: [], tail: [], issues: [] };
  const counts = new Map<number, number>();
  for (const section of sections) counts.set(section.number, (counts.get(section.number) ?? 0) + 1);
  const duplicates = [...counts].filter(([, count]) => count > 1).map(([number]) => number).sort((a, b) => a - b);
  const numbers = [...counts.keys()].sort((a, b) => a - b);
  const empty = sections.filter((section) => normalizedEpisodeText(section.text).split("\n").slice(1).join("\n").trim().length === 0).map((section) => section.number);
  const monetizationTags = sections.filter((section) => /\bmonetization turn\b/i.test(section.label)).map((section) => section.number);
  const issues = [
    numbers.length && !numbers.includes(1) ? "Episode 1 is missing while later canonical episodes exist." : "",
    duplicates.length ? `Duplicate canonical episode numbers: ${duplicates.join(", ")}.` : "",
    empty.length ? `Empty canonical episodes: ${[...new Set(empty)].join(", ")}.` : "",
    monetizationTags.length > 1 ? `Multiple canonical monetization turns: ${monetizationTags.join(", ")}. Keep exactly one.` : "",
  ].filter(Boolean);
  const latest = Math.max(...sections.map((section) => section.number));
  const continuationEpisode = firstMissingEpisodeNumber(numbers);
  const continuationAnchorEpisode = continuationEpisode - 1;
  const latestSection = sections.find((section) => section.number === latest);
  const full = sections.slice(-fullLimit);
  const earlier = sections.slice(0, -fullLimit);
  const snapshots = sections.map((section) => ({ number: section.number, label: section.label, text: normalizedEpisodeText(section.text), contentHash: hash(normalizedEpisodeText(section.text)) }));
  return {
    latest,
    continuationEpisode,
    continuationAnchorEpisode,
    monetizationEpisode: monetizationEpisodeFromLabels(snapshots),
    latestEpisode: latestSection ? { number: latestSection.number, text: latestSection.text } : undefined,
    snapshots,
    tail: snapshots.slice(-2),
    issues,
    text: [
      earlier.length ? `Earlier accepted episodes: ${earlier.map((section) => section.label).join(" | ")}` : "",
      ...full.map((section) => section.text),
    ].filter(Boolean).join("\n\n"),
  };
}

function monetizationEpisodeFromLabels(episodes: Array<{ number: number; label: string }>): number | undefined {
  const tagged = episodes.filter((episode) => /\bmonetization turn\b/i.test(episode.label));
  return tagged.length === 1 ? tagged[0].number : undefined;
}

export function compileSeasonPlanSource(
  database: Database,
  documentId: string,
  now = new Date()
): SeasonPlanSourcePacket {
  const document = database
    .select({ id: documents.id, orientation: documents.orientation })
    .from(documents)
    .where(eq(documents.id, documentId))
    .get();
  if (!document) throw new Error("The document no longer exists.");
  if (document.orientation !== "portrait") {
    throw new Error("Full-series planning currently supports portrait stories only.");
  }

  const rows = database
    .select({ id: tabs.id, type: tabs.type, content: tabs.content, position: tabs.position, isProtected: tabs.isProtected })
    .from(tabs)
    .where(eq(tabs.documentId, documentId))
    .orderBy(asc(tabs.position))
    .all();
  const sourceTabs = new Map<string, (typeof rows)[number] | undefined>();
  const sourceTabFor = (type: string): (typeof rows)[number] | undefined => {
    if (sourceTabs.has(type)) return sourceTabs.get(type);
    const candidates = rows.filter((row) => row.type === type);
    const expectedPosition = CANONICAL_TABS.find((tab) => tab.type === type)?.position;
    const exactCanonical = candidates.filter((row) => row.isProtected && row.position === expectedPosition);
    const protectedCandidates = candidates.filter((row) => row.isProtected);
    const selected = exactCanonical.length === 1
      ? exactCanonical[0]
      : protectedCandidates.length === 1
        ? protectedCandidates[0]
        : candidates.length === 1
          ? candidates[0]
          : undefined;
    if (candidates.length > 1 && !selected) {
      throw new Error(`Plot Lab found multiple ${type.replaceAll("_", " ")} tabs and could not identify the canonical Writer tab. Open the document once to repair its fixed tabs, then restart Plot Lab.`);
    }
    sourceTabs.set(type, selected);
    return selected;
  };
  const contentFor = (type: string): string | null => sourceTabFor(type)?.content ?? null;
  const planningContentFor = (type: string): string | null => stripAllManagedSections(contentFor(type));
  const render = (type: string, max: number): string => trimContext(tiptapJsonToTagged(contentFor(type)), max);

  const canonicalPlots = analyzeSeasonPlanEpisodeContext(unwrapAllManagedSections(contentFor("microdrama_plots")), 35);
  const planningPlots = analyzeSeasonPlanEpisodeContext(planningContentFor("microdrama_plots"), 35);
  const scripts = analyzeSeasonPlanEpisodeContext(contentFor("predefined_episodes"), 3);
  const packet = {
    orientation: document.orientation,
    acceptedPlots: trimContext(canonicalPlots.text, 70_000),
    predefinedEvidence: trimContext(scripts.text, 35_000),
    decisions: trimContext(tiptapJsonToTagged(planningContentFor("plot_lab_decisions")), 25_000),
    characters: render("characters", 25_000),
    writerSketch: render("episode_sketches", 25_000),
    worldState: render("world_state", 20_000),
    seriesOverview: render("series_overview", 20_000),
    latestPlottedEpisode: canonicalPlots.latest,
    continuationEpisode: canonicalPlots.continuationEpisode,
    continuationAnchorEpisode: canonicalPlots.continuationAnchorEpisode,
    latestScriptedEpisode: scripts.latest,
    monetizationEpisode: canonicalPlots.monetizationEpisode,
    latestAcceptedEpisode: canonicalPlots.snapshots.find((episode) => episode.number === canonicalPlots.continuationAnchorEpisode),
    latestAcceptedEpisodes: canonicalPlots.snapshots.filter((episode) => episode.number <= canonicalPlots.continuationAnchorEpisode).slice(-2),
    canonicalEpisodes: canonicalPlots.snapshots,
    canonicalPlotIssues: canonicalPlots.issues,
  };
  const sectionInputs: Array<[string, string, string, string]> = [
    ["accepted_plots", "Accepted plots", trimContext(planningPlots.text, 70_000), "microdrama_plots"],
    ["predefined", "Recent Predefined scripts", packet.predefinedEvidence, "predefined_episodes"],
    ["decisions", "Plot Lab Decisions", packet.decisions, "plot_lab_decisions"],
    ["characters", "Characters", packet.characters, "characters"],
    ["sketch", "Episode sketches", packet.writerSketch, "episode_sketches"],
    ["world_state", "World State", packet.worldState, "world_state"],
    ["overview", "Series overview", packet.seriesOverview, "series_overview"],
  ];
  const sections = sectionInputs
    .filter(([, , value]) => value.trim())
    .map(([key, label, value, tabType]) => ({ key, label, hash: hash(value), characters: value.length, sourceTabId: sourceTabFor(tabType)?.id }));
  const sourceHash = hash(JSON.stringify({ orientation: document.orientation, sections }));
  const canonicalEpisodes = canonicalPlots.tail.length || canonicalPlots.latest
    ? extractEpisodeSections(unwrapAllManagedSections(contentFor("microdrama_plots"))).map((section) => ({ episodeNumber: section.number, contentHash: hash(normalizedEpisodeText(section.text)) }))
    : [];
  const canonicalPlotsHash = hash(JSON.stringify(canonicalEpisodes));

  return {
    ...packet,
    receipt: {
      capturedAt: now.toISOString(),
      sourceHash,
      canonicalPlotsHash,
      canonicalEpisodes,
      continuationEpisode: canonicalPlots.continuationEpisode,
      continuationAnchorEpisode: canonicalPlots.continuationAnchorEpisode,
      latestPlottedEpisode: canonicalPlots.latest,
      latestScriptedEpisode: scripts.latest,
      monetizationEpisode: packet.monetizationEpisode,
      sections,
    },
  };
}

export function formatSeasonPlanSource(packet: SeasonPlanSourcePacket): string {
  return [
    ["SERIES OVERVIEW", packet.seriesOverview],
    ["CHARACTERS — CANON", packet.characters],
    ["ACCEPTED PLOTS — IMMUTABLE HISTORY", packet.acceptedPlots],
    ["RECENT PREDEFINED SCRIPTS — EXECUTION EVIDENCE", packet.predefinedEvidence],
    ["PLOT LAB DECISIONS — FUTURE LOCKS", packet.decisions],
    ["EPISODE SKETCHES — PROPOSED FUTURE", packet.writerSketch],
    ["WORLD STATE — WORKING SUMMARY", packet.worldState],
  ]
    .filter(([, value]) => value.trim())
    .map(([label, value]) => `=== ${label} ===\n${value}`)
    .join("\n\n");
}
