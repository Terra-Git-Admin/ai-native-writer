import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import Database from "better-sqlite3";
import {
  mapSeasonStory,
  planSeasonArcs,
  writeSeasonArcEpisodes,
} from "../src/lib/plot-lab-v2/season-plan-ai";
import { decrypt } from "../src/lib/crypto";
import type {
  SeasonEpisodePlot,
  SeasonStoryIdea,
} from "../src/lib/plot-lab-v2/season-plan-contracts";
import { SEASON_PLAN_PROMPT_VERSION } from "../src/lib/plot-lab-v2/season-plan-prompts";
import type { SeasonPlanSourcePacket } from "../src/lib/plot-lab-v2/season-plan-source";

type ExportFile = {
  metadata?: { sessionId?: string };
  finalState?: {
    guidance?: string;
    ideas?: SeasonStoryIdea[];
    sourceBaseline?: SeasonPlanSourcePacket;
  };
};

function replayModel() {
  const settingsPath = process.env.REPLAY_SETTINGS_DB;
  if (!settingsPath) throw new Error("REPLAY_SETTINGS_DB is required.");
  const sqlite = new Database(settingsPath, { readonly: true, fileMustExist: true });
  const row = sqlite.prepare("SELECT api_key AS apiKey FROM ai_settings WHERE id = ?").get("google") as { apiKey?: string } | undefined;
  sqlite.close();
  if (!row?.apiKey) throw new Error("The replay settings database has no Google API key.");
  const modelId = process.env.PLOT_LAB_SEASON_MODEL || "gemini-3.1-pro-preview";
  return { modelId, model: createGoogleGenerativeAI({ apiKey: decrypt(row.apiKey) })(modelId) };
}

function stripManagedTaggedSections(value: string): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of value.split(/\r?\n/)) {
    if (line.startsWith("LEVI_ROUTE:")) {
      skipping = true;
      continue;
    }
    if (line.startsWith("LEVI_ROUTE_END:")) {
      skipping = false;
      continue;
    }
    if (!skipping) kept.push(line);
  }
  return kept.join("\n").trim();
}

function latestEpisode(value: string): number {
  return Math.max(
    0,
    ...[...value.matchAll(/^Episode\s+(\d+)\b/gim)].map((match) => Number(match[1])),
  );
}

function canonicalSource(source: SeasonPlanSourcePacket): SeasonPlanSourcePacket {
  const acceptedPlots = stripManagedTaggedSections(source.acceptedPlots ?? "");
  const decisions = stripManagedTaggedSections(source.decisions ?? "");
  const latestPlottedEpisode = latestEpisode(acceptedPlots);
  return {
    ...source,
    acceptedPlots,
    decisions,
    latestPlottedEpisode,
    receipt: {
      ...source.receipt,
      latestPlottedEpisode,
    },
  };
}

function markdown(input: {
  sourceFile: string;
  sessionId: string;
  modelId: string;
  guidance: string;
  latestLockedEpisode: number;
  mapped: Awaited<ReturnType<typeof mapSeasonStory>>;
  selectedIdeas: SeasonStoryIdea[];
  planned: Awaited<ReturnType<typeof planSeasonArcs>>;
  episodes: SeasonEpisodePlot[];
  errors: string[];
}): string {
  const { result } = input.planned;
  return [
    `# Levi V2 ${SEASON_PLAN_PROMPT_VERSION} replay`,
    "",
    `- Source: ${input.sourceFile}`,
    `- Session: ${input.sessionId}`,
    `- Model: ${input.modelId}`,
    `- Locked through Episode ${input.latestLockedEpisode}`,
    `- Generated episodes: ${input.episodes.length}`,
    `- Ending episode: ${result.endingEpisode}`,
    "",
    "## Writer guidance",
    "",
    input.guidance,
    "",
    "## Story spine",
    "",
    ...input.mapped.spine.flatMap((movement) => [
      `### ${movement.order}. ${movement.title} · Episodes ${movement.approximateStartEpisode}–${movement.approximateEndEpisode}`,
      "",
      movement.whatChanges,
      "",
      `- Purpose: ${movement.dramaticPurpose}`,
      `- Question: ${movement.dramaticQuestion}`,
      `- Irreversible turn: ${movement.irreversibleTurn}`,
      "",
    ]),
    "## Preserved writer-selected Story beats",
    "",
    ...input.selectedIdeas.flatMap((idea) => [
      `### ${idea.title}`,
      "",
      idea.promise,
      "",
      `- Beat type: ${idea.beatType}`,
      `- Activation: ${idea.activationWindow}`,
      "",
    ]),
    `## Monetization turn · Episode ${result.monetizationPlan.targetEpisode}`,
    "",
    result.monetizationPlan.desiredTurn,
    "",
    `Paywall image: ${result.monetizationPlan.paywallImage}`,
    `Viewer investment: ${result.monetizationPlan.viewerInvestment}`,
    `Episode 7 trigger: ${result.monetizationPlan.episode7Trigger}`,
    `Next episode consequence: ${result.monetizationPlan.nextEpisodeConsequence}`,
    `Paid-story promise: ${result.monetizationPlan.paidStoryPromise}`,
    "",
    "## Episode plan",
    "",
    ...input.episodes.flatMap((episode) => [
      `### Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}`,
      "",
      episode.plot,
      "",
      `- Episode function: ${episode.episodeFunction}`,
      `- Primary situation: ${episode.primarySituation}`,
      `- Dramatic movements: ${episode.dramaticMovements.join(" / ")}`,
      `- Incoming cause: ${episode.incomingCause}`,
      `- Opening response: ${episode.openingResponse}`,
      `- Continuity mode: ${episode.continuityMode}`,
      `- Character choice: ${episode.characterChoice}`,
      `- Changed state: ${episode.changedState}`,
      `- Cliffhanger type: ${episode.outgoingHandoffType}`,
      `- Outgoing pressure: ${episode.outgoingPressure}`,
      "",
    ]),
    ...(input.errors.length ? ["## Generation warnings", "", ...input.errors.map((error) => `- ${error}`), ""] : []),
  ].join("\n");
}

async function replay(path: string, outputDir: string) {
  const exported = JSON.parse(await readFile(path, "utf8")) as ExportFile;
  const state = exported.finalState;
  if (!state?.sourceBaseline) throw new Error(`${basename(path)} has no season-plan source baseline.`);
  const source = canonicalSource(state.sourceBaseline);
  const guidance = state.guidance?.trim() ?? "";
  const selectedIdeas = (state.ideas ?? [])
    .filter((idea) => idea.selected === true || idea.preference === "up")
    .slice(0, 4)
    .map((idea) => ({ ...idea, selected: true, preference: "up" as const, spineJourney: undefined }));
  if (selectedIdeas.length < 3) throw new Error(`${basename(path)} has fewer than three writer-selected Story beats.`);

  const model = replayModel();
  const sessionId = exported.metadata?.sessionId ?? basename(path, ".json");
  const stem = `${sessionId}-${SEASON_PLAN_PROMPT_VERSION}`;
  const jsonPath = join(outputDir, `${stem}.json`);
  const markdownPath = join(outputDir, `${stem}.md`);
  const errors: string[] = [];
  process.stdout.write(`[${sessionId}] mapping story with ${model.modelId}\n`);
  const mapped = await mapSeasonStory({ source, model, guidance });
  process.stdout.write(`[${sessionId}] planning architecture from ${selectedIdeas.length} selected beats\n`);
  const planned = await planSeasonArcs({
    source,
    storyState: mapped.storyState,
    spine: mapped.spine,
    ideas: selectedIdeas,
    selectedIdeaIds: selectedIdeas.map((idea) => idea.id),
    guidance,
    model,
  });

  let episodes: SeasonEpisodePlot[] = [];
  const firstWritableEpisode = (source.latestPlottedEpisode ?? 1) + 1;
  for (const arc of planned.result.arcs.filter((item) => item.endEpisode >= firstWritableEpisode)) {
    const arcEpisodeNumbers = Array.from(
      { length: arc.endEpisode - Math.max(arc.startEpisode, firstWritableEpisode) + 1 },
      (_, index) => Math.max(arc.startEpisode, firstWritableEpisode) + index,
    );
    for (let offset = 0; offset < arcEpisodeNumbers.length; offset += 5) {
    const requestedEpisodeNumbers = arcEpisodeNumbers.slice(offset, offset + 5);
    if (!requestedEpisodeNumbers.length) continue;
    process.stdout.write(`[${sessionId}] writing ${arc.title}: Episodes ${requestedEpisodeNumbers[0]}–${requestedEpisodeNumbers.at(-1)}\n`);
    try {
      const written = await writeSeasonArcEpisodes({
        source,
        storyState: mapped.storyState,
        ideas: selectedIdeas,
        arcs: [arc],
        allArcs: planned.result.arcs,
        guidance,
        model,
        existingEpisodes: episodes.filter((episode) => episode.number < requestedEpisodeNumbers[0]).slice(-2),
        threadPlan: planned.result.threadPlan,
        monetizationPlan: planned.result.monetizationPlan,
        characterThreads: planned.result.characterThreads,
        requestedEpisodeNumbers,
      });
      episodes = [...episodes, ...written.episodes]
        .filter((episode, index, all) => all.findIndex((candidate) => candidate.number === episode.number) === index)
        .sort((a, b) => a.number - b.number);
      if (written.missingEpisodeNumbers.length) {
        const retry = await writeSeasonArcEpisodes({
          source,
          storyState: mapped.storyState,
          ideas: selectedIdeas,
          arcs: [arc],
          allArcs: planned.result.arcs,
          guidance,
          model,
          existingEpisodes: episodes,
          threadPlan: planned.result.threadPlan,
          monetizationPlan: planned.result.monetizationPlan,
          characterThreads: planned.result.characterThreads,
          requestedEpisodeNumbers: written.missingEpisodeNumbers,
          revisionInstruction: "Generate only the missing episode slots and preserve every completed episode.",
        });
        episodes = [...episodes, ...retry.episodes]
          .filter((episode, index, all) => all.findIndex((candidate) => candidate.number === episode.number) === index)
          .sort((a, b) => a.number - b.number);
        if (retry.missingEpisodeNumbers.length) errors.push(`Missing Episodes ${retry.missingEpisodeNumbers.join(", ")} after technical retry.`);
      }
    } catch (error) {
      errors.push(`${arc.title}: ${error instanceof Error ? error.message : String(error)}`);
    }
    await writeFile(jsonPath, JSON.stringify({ promptVersion: SEASON_PLAN_PROMPT_VERSION, sourceFile: path, sessionId, modelId: model.modelId, guidance, source, mapped, selectedIdeas, planned, episodes, errors }, null, 2), "utf8");
    }
  }

  await writeFile(markdownPath, markdown({ sourceFile: path, sessionId, modelId: model.modelId, guidance, latestLockedEpisode: source.latestPlottedEpisode ?? 1, mapped, selectedIdeas, planned, episodes, errors }), "utf8");
  process.stdout.write(`[${sessionId}] complete: ${episodes.length} episodes -> ${markdownPath}\n`);
}

async function main() {
  const [outputDir, ...paths] = process.argv.slice(2);
  if (!outputDir || !paths.length) throw new Error("Usage: tsx scripts/plot-lab-v5-export-replay.ts <output-dir> <export.json> [...]");
  await mkdir(outputDir, { recursive: true });
  for (const path of paths) await replay(path, outputDir);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
