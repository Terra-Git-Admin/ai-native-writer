import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createEmptySeasonPlanDraft, isSeasonPlanAction } from "../src/lib/plot-lab-v2/season-plan-contracts.ts";
import { canRestartPlotLabSession } from "../src/lib/plot-lab-v2/contracts.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [ai, runner, service, workspace, prompts, migration, exporter, exportRoute, diagnose] = await Promise.all([
  read("../src/lib/plot-lab-v2/season-plan-ai.ts"),
  read("../src/lib/plot-lab-v2/season-plan-runner.ts"),
  read("../src/lib/plot-lab-v2/season-plan-service.ts"),
  read("../src/components/labs/SeasonPlanWorkspace.tsx"),
  read("../src/lib/plot-lab-v2/season-plan-prompts.ts"),
  read("../drizzle/0019_perpetual_doctor_doom.sql"),
  read("../src/lib/plot-lab-v2/season-plan-export.ts"),
  read("../src/app/api/documents/[id]/plot-lab/export/route.ts"),
  read("./plot-lab-session-diagnose.mjs"),
]);

const draft = createEmptySeasonPlanDraft("guided", "2026-11-30T00:00:00.000Z");
assert.equal(draft.mode, "guided");
assert.equal(draft.status, "idle");
assert.equal(draft.schemaVersion, 2);
assert.deepEqual(draft.ideaPages, []);
assert.deepEqual(draft.spine, []);
assert.deepEqual(draft.episodeGenerationIssues, []);
assert.deepEqual(draft.feedbackEvents, []);
assert.equal(isSeasonPlanAction({ kind: "approve_story_arcs" }), true);
assert.equal(isSeasonPlanAction({ kind: "approve_story_spine" }), true);
assert.equal(isSeasonPlanAction({ kind: "edit_established_spine_summary" }), true);
assert.equal(isSeasonPlanAction({ kind: "preview_spine_revision" }), true);
assert.equal(isSeasonPlanAction({ kind: "request_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "resolve_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_season_stage" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_missing_episodes" }), true);
assert.equal(isSeasonPlanAction({ kind: "open_beat_room" }), false);
assert.equal(
  canRestartPlotLabSession({ status: "active", seasonPlanDraft: draft }),
  true,
  "an active full-story session without a legacy seed must remain restartable",
);
assert.equal(canRestartPlotLabSession({ status: "archived", seed: "legacy seed" }), false);

assert.match(ai, /createGoogleGenerativeAI/);
assert.doesNotMatch(ai, /createOpenAI|createAnthropic|getAIModel/);
assert.match(ai, /minimum:\s*20, maximum:\s*60/);
assert.match(ai, /targetEndingRange:\s*\[32, 35\]/);
assert.match(ai, /missingEpisodeNumbers/);
assert.match(ai, /minItems:\s*4, maxItems:\s*6/);
assert.match(ai, /minItems:\s*5, maxItems:\s*7/);
assert.match(ai, /is missing from arc .* even though its thread plan says it develops or pays off there/);
assert.match(ai, /assignedArcIdeaIds/);

assert.match(runner, /\["roles", "relationships", "power", "cinematic"\]/);
assert.match(runner, /curateSeasonIdeaPages/);
assert.match(runner, /completeProvisionalSpine|spine:\s*draft\.spine/);
assert.match(runner, /reviewSeasonPlan[\s\S]*kind:\s*"continuity"[\s\S]*reviewSeasonPlan[\s\S]*kind:\s*"creative"/);
assert.match(runner, /season_repair/);
assert.match(runner, /stageAttemptsJson/);
assert.match(runner, /season_episode_repair_/);
assert.match(runner, /episodeGenerationIssues/);
assert.match(runner, /isLineageFinding/);
assert.doesNotMatch(runner, /splitEpisode|episodeGroups/);

assert.match(service, /database\.transaction[\s\S]*microdrama_plots/);
assert.match(service, /plot_lab_decisions/);
assert.match(service, /sourceReceipt\?\.sourceHash !== source\.receipt\.sourceHash/);
assert.match(service, /Keep existing story|keep_existing/);
assert.match(service, /recordTargetedDownFeedback/);
assert.match(service, /recordAsFeedback/);
assert.ok(
  service.indexOf("tx.insert(aiJobs)") < service.indexOf("tx.insert(plotLabActions)"),
  "queued AI jobs must be inserted before the Plot Lab action that references them",
);

for (const label of [
  "Let Levi build my story",
  "Build it with Levi",
  "Approve spine and explore Story beats",
  "Review Story Beat Map",
  "Build enriched story spine",
  "Approve arcs and generate episode plots",
  "Save arcs and episode plots",
  "Copy all episodes",
  "Edit story-grounded movement",
  "Save feedback and review rewrite",
]) assert.match(workspace, new RegExp(label));
assert.match(workspace, /upDisabled=\{selectedCount >= 7/);
assert.match(workspace, /feedback\.explanation_sent/);
assert.doesNotMatch(workspace, /Beat Room/i);
assert.doesNotMatch(workspace, />\s*Action\s*</);

assert.match(prompts, /must fully close the romance, main plot, and every selected story thread/i);
assert.match(prompts, /v3\.2/);
assert.match(prompts, /five high-level movements/i);
assert.match(prompts, /map every beat across all movements it touches/i);
assert.match(prompts, /Audit motif families/i);
assert.match(prompts, /wrong or missing lineage is blocking/i);
assert.match(prompts, /role/i);
assert.match(prompts, /film/i);
assert.match(migration, /season_plan_draft_json/);
assert.match(exporter, /stageAttemptsJson/);
assert.match(exporter, /feedbackEvents/);
assert.match(exporter, /outputArtifactRefs/);
assert.match(exporter, /parentArtifactId:\s*episode\.arcId/);
assert.match(exporter, /authorization|cookie|token/i);
assert.match(exportRoute, /Content-Disposition/);
assert.match(diagnose, /Feedback without a traced follow-up/);

console.log("Plot Lab full-series planning checks passed");
