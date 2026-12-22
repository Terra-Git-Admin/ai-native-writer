import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { composePromptForOrientation } from "../src/lib/ai/content-profile";
import { seasonEpisodeCountRule, validateSeasonMonetizationBoundary } from "../src/lib/plot-lab-v2/season-plan-ai";
import { landscapeChapterEndEpisode, type PlotLabSeasonPlanDraft } from "../src/lib/plot-lab-v2/season-plan-contracts";
import {
  SEASON_ARC_PLANNER_PROMPT,
  SEASON_EPISODE_WRITER_PROMPT,
  SEASON_IDEA_LENS_PROMPTS,
  SEASON_IDEA_PORTFOLIO_PROMPT,
  SEASON_IDEA_VARIANT_PROMPT,
  SEASON_MAPPER_PROMPT,
  SEASON_SPINE_REVISION_PROMPT,
  seasonPromptForOrientation,
} from "../src/lib/plot-lab-v2/season-plan-prompts";
import { routeInstruction } from "../src/lib/plot-lab-v2/season-plan-runner";
import {
  PLOT_LAB_CONNECTOR_SYSTEM_PROMPT,
  PLOT_LAB_CREATIVE_SYSTEM_PROMPT,
  PLOT_LAB_ENDPOINT_EXPLORER_SYSTEM_PROMPT,
  PLOT_LAB_INTERVIEWER_SYSTEM_PROMPT,
  PLOT_LAB_PURPOSE_PLANNER_SYSTEM_PROMPT,
  PLOT_LAB_PURPOSE_WRITER_SYSTEM_PROMPT,
  PLOT_LAB_ROUTE_EXPLORER_SYSTEM_PROMPT,
  plotLabPromptForOrientation,
} from "../src/lib/plot-lab-v2/prompts";

assert.equal(validateSeasonMonetizationBoundary({ flowType: "post_monet", monetizationEpisode: 5, routeStartEpisode: 6 }), 5);
assert.throws(
  () => validateSeasonMonetizationBoundary({ flowType: "post_monet", monetizationEpisode: 5, routeStartEpisode: 5 }),
  /must begin after/,
);

for (const promptId of ["season_plan_mapper", "season_plan_story_beats", "season_plan_arc_planner", "season_plan_episode_writer"]) {
  const prompt = composePromptForOrientation("BASE", promptId, "landscape");
  assert.match(prompt, /Profile: landscape/);
  assert.match(prompt, /5-6 causally linked episode milestones/);
  assert.match(prompt, /Only the final milestone owns that ending turn/);
  assert.match(prompt, /must not manufacture a cliffhanger/);
  assert.doesNotMatch(composePromptForOrientation("BASE", promptId, "portrait"), /Profile: landscape/);
}

const landscapeRule = seasonEpisodeCountRule({ orientation: "landscape", startEpisode: 6 });
assert.match(landscapeRule, /5-6 sequential episode milestones/);
assert.match(landscapeRule, /Episode 10 or 11/);
assert.doesNotMatch(landscapeRule, /33-35 are typical/);
assert.equal(landscapeChapterEndEpisode(6, 8), 10);
assert.equal(landscapeChapterEndEpisode(6, 10), 10);
assert.equal(landscapeChapterEndEpisode(6, 11), 11);
assert.equal(landscapeChapterEndEpisode(6, 30), 11);

for (const basePrompt of [
  SEASON_MAPPER_PROMPT,
  SEASON_SPINE_REVISION_PROMPT,
  SEASON_IDEA_PORTFOLIO_PROMPT,
  SEASON_IDEA_VARIANT_PROMPT,
  ...Object.values(SEASON_IDEA_LENS_PROMPTS),
  SEASON_ARC_PLANNER_PROMPT,
  SEASON_EPISODE_WRITER_PROMPT,
]) {
  const portraitPrompt = seasonPromptForOrientation(basePrompt, "portrait");
  assert.match(portraitPrompt, /PORTRAIT ROUTE CONTRACT/);
  assert.match(portraitPrompt, /natural season ending no earlier than Episode 30/);
  assert.match(portraitPrompt, /Every episode ends on an earned cliffhanger/);
  assert.doesNotMatch(portraitPrompt, /LANDSCAPE ROUTE CONTRACT/);
  assert.doesNotMatch(portraitPrompt, /Plan exactly one chapter/);
  assert.doesNotMatch(portraitPrompt, /Only the final milestone owns/);

  const landscapePrompt = seasonPromptForOrientation(basePrompt, "landscape");
  assert.match(landscapePrompt, /LANDSCAPE ROUTE CONTRACT/);
  assert.match(landscapePrompt, /Plan exactly one chapter of five or six/);
  assert.match(landscapePrompt, /Only the final milestone owns the chapter-ending turn/);
  assert.doesNotMatch(landscapePrompt, /PORTRAIT ROUTE CONTRACT/);
  assert.doesNotMatch(landscapePrompt, /Episode 30|Episodes 33-35/);
  assert.doesNotMatch(landscapePrompt, /Every episode ends on an earned cliffhanger/);
}

const postMonetDraft = {
  flowType: "post_monet",
  monetizationEpisode: 8,
  routeStartEpisode: 9,
} as PlotLabSeasonPlanDraft;
const portraitRouteInstruction = routeInstruction(postMonetDraft, "portrait");
assert.match(portraitRouteInstruction, /complete remaining season route beginning at Episode 9/);
assert.doesNotMatch(portraitRouteInstruction, /chapter|5-6/i);
const landscapeRouteInstruction = routeInstruction(postMonetDraft, "landscape");
assert.match(landscapeRouteInstruction, /exactly one next chapter of 5-6 episode milestones beginning at Episode 9/);
assert.doesNotMatch(landscapeRouteInstruction, /complete remaining season route/);

for (const basePrompt of [
  PLOT_LAB_INTERVIEWER_SYSTEM_PROMPT,
  PLOT_LAB_PURPOSE_PLANNER_SYSTEM_PROMPT,
  PLOT_LAB_PURPOSE_WRITER_SYSTEM_PROMPT,
  PLOT_LAB_ENDPOINT_EXPLORER_SYSTEM_PROMPT,
  PLOT_LAB_ROUTE_EXPLORER_SYSTEM_PROMPT,
  PLOT_LAB_CREATIVE_SYSTEM_PROMPT,
  PLOT_LAB_CONNECTOR_SYSTEM_PROMPT,
]) {
  const portraitPrompt = plotLabPromptForOrientation(basePrompt, "portrait");
  assert.match(portraitPrompt, /PORTRAIT PLOT LAB CONTRACT/);
  assert.match(portraitPrompt, /exactly Episodes 2 through 8/);
  assert.doesNotMatch(portraitPrompt, /LANDSCAPE PLOT LAB CONTRACT|exactly one chapter/);

  const landscapePrompt = plotLabPromptForOrientation(basePrompt, "landscape");
  assert.match(landscapePrompt, /LANDSCAPE PLOT LAB CONTRACT/);
  assert.match(landscapePrompt, /exactly one chapter containing five or six/);
  assert.doesNotMatch(landscapePrompt, /PORTRAIT PLOT LAB CONTRACT|exactly Episodes 2 through 8|Every episode ends/);
}

const sourceCompiler = readFileSync(new URL("../src/lib/plot-lab-v2/season-plan-source.ts", import.meta.url), "utf8");
assert.doesNotMatch(sourceCompiler, /supports portrait stories only/);

const sourceRoute = readFileSync(new URL("../src/app/api/documents/[id]/plot-lab/source/route.ts", import.meta.url), "utf8");
assert.match(sourceRoute, /orientation: source\.orientation/);

const workspace = readFileSync(new URL("../src/components/labs/SeasonPlanWorkspace.tsx", import.meta.url), "utf8");
for (const label of ["Chapter 1 · Pre Monet", "Build next chapter · Post Monet", "Build one 5–6 episode chapter after the latest published canon", "Next chapter starts at Episode", "Chapter spine", "Chapter beats", "Chapter episode plan", "The rows below are movements inside this chapter", "Review the 5–6 episode milestones", "Chapter published", "Build next chapter"] ) {
  assert.match(workspace, new RegExp(label));
}
assert.match(workspace, /Earlier milestones build toward it without needing their own cliffhangers/);
assert.match(workspace, /Chapter 1 runs from Episode 1 through its chapter-ending milestone/);

const runner = readFileSync(new URL("../src/lib/plot-lab-v2/season-plan-runner.ts", import.meta.url), "utf8");
assert.match(runner, /Plan exactly one next chapter of 5-6 episode milestones/);
assert.match(runner, /Plan the complete remaining season route/);
assert.doesNotMatch(runner, /Choose a natural ending at Episode 30 or later/);

const service = readFileSync(new URL("../src/lib/plot-lab-v2/season-plan-service.ts", import.meta.url), "utf8");
assert.match(service, /prepare_next_landscape_chapter/);
assert.match(service, /Publish the current chapter before building the next chapter/);

const restartWorkspace = readFileSync(new URL("../src/components/labs/PlotLabV2Workspace.tsx", import.meta.url), "utf8");
for (const label of ["Restart a chapter route", "Reset Chapter 1 and later chapters", "Restart later chapters", "Chapter 1 retained", "Later chapter episodes deleted", "New chapter begins"]) {
  assert.match(restartWorkspace, new RegExp(label));
}
assert.match(restartWorkspace, /through its chapter-ending episode/);
assert.match(restartWorkspace, /orientation === "landscape"/);
assert.match(restartWorkspace, /Paste the required chapter beats and where the chapter-ending turn should land/);
assert.match(restartWorkspace, /Paste the required story beats and where the Episode 8 paywall should land/);
assert.doesNotMatch(restartWorkspace, /Episode 8 paywall or Landscape chapter-ending turn/);

const seasonPrompts = readFileSync(new URL("../src/lib/plot-lab-v2/season-plan-prompts.ts", import.meta.url), "utf8");
assert.match(seasonPrompts, /prompt suite v5\.17/);
assert.match(seasonPrompts, /PORTRAIT ROUTE CONTRACT/);
assert.match(seasonPrompts, /LANDSCAPE ROUTE CONTRACT/);
assert.match(seasonPrompts, /Only the final milestone owns the chapter-ending turn/);

const plotLabPrompts = readFileSync(new URL("../src/lib/plot-lab-v2/prompts.ts", import.meta.url), "utf8");
assert.doesNotMatch(plotLabPrompts, /four or five milestones/i);
assert.match(plotLabPrompts, /five or six milestones/i);

console.log("Landscape Post-Monet regression tests passed.");
