import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  MAX_SELECTED_STORY_BEATS,
  MIN_SELECTED_STORY_BEATS,
  TARGET_SELECTED_STORY_BEATS,
  createEmptySeasonPlanDraft,
  isSeasonPlanAction,
  storyBeatSelectionMessage,
} from "../src/lib/plot-lab-v2/season-plan-contracts.ts";
import { canRestartPlotLabSession } from "../src/lib/plot-lab-v2/contracts.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [
  ai,
  runner,
  service,
  workspace,
  plotLabWorkspace,
  prompts,
  migration,
  exporter,
  exportRoute,
  diagnose,
  managedContent,
  voiceRecorder,
  jobs,
] = await Promise.all([
  read("../src/lib/plot-lab-v2/season-plan-ai.ts"),
  read("../src/lib/plot-lab-v2/season-plan-runner.ts"),
  read("../src/lib/plot-lab-v2/season-plan-service.ts"),
  read("../src/components/labs/SeasonPlanWorkspace.tsx"),
  read("../src/components/labs/PlotLabV2Workspace.tsx"),
  read("../src/lib/plot-lab-v2/season-plan-prompts.ts"),
  read("../drizzle/0021_superb_victor_mancha.sql"),
  read("../src/lib/plot-lab-v2/season-plan-export.ts"),
  read("../src/app/api/documents/[id]/plot-lab/export/route.ts"),
  read("./plot-lab-session-diagnose.mjs"),
  read("../src/lib/plot-lab-v2/season-plan-managed-content.ts"),
  read("../src/components/voice/InlineVoiceRecorder.tsx"),
  read("../src/lib/ai/jobs.ts"),
]);

const draft = createEmptySeasonPlanDraft("guided", "2026-11-30T00:00:00.000Z");
assert.equal(draft.mode, "guided");
assert.equal(draft.status, "idle");
assert.equal(draft.schemaVersion, 3);
assert.equal(draft.activePhase, "story_spine");
assert.deepEqual(draft.phaseVersions, []);
assert.deepEqual(draft.routeProjection, {
  managedPlotSectionUids: [],
  managedPlotSectionHashes: {},
});
assert.deepEqual(draft.ideaPages, []);
assert.deepEqual(draft.spine, []);
assert.deepEqual(draft.episodeGenerationIssues, []);
assert.deepEqual(draft.feedbackEvents, []);
assert.equal(isSeasonPlanAction({ kind: "approve_story_arcs" }), true);
assert.equal(isSeasonPlanAction({ kind: "approve_story_spine" }), true);
assert.equal(
  isSeasonPlanAction({ kind: "replace_story_idea_selection" }),
  true,
);
assert.equal(
  isSeasonPlanAction({ kind: "edit_established_spine_summary" }),
  true,
);
assert.equal(isSeasonPlanAction({ kind: "preview_spine_revision" }), true);
assert.equal(isSeasonPlanAction({ kind: "request_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "resolve_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_season_stage" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_missing_episodes" }), true);
assert.equal(isSeasonPlanAction({ kind: "submit_phase_feedback" }), true);
assert.equal(isSeasonPlanAction({ kind: "approve_phase_version" }), true);
assert.equal(isSeasonPlanAction({ kind: "fork_season_route" }), true);
assert.equal(isSeasonPlanAction({ kind: "save_candidate_route" }), true);
assert.equal(isSeasonPlanAction({ kind: "promote_route_to_master" }), true);
assert.equal(isSeasonPlanAction({ kind: "import_candidate_edits" }), true);
assert.equal(isSeasonPlanAction({ kind: "open_beat_room" }), false);
assert.equal(MIN_SELECTED_STORY_BEATS, 3);
assert.equal(TARGET_SELECTED_STORY_BEATS, 3);
assert.equal(MAX_SELECTED_STORY_BEATS, 4);
assert.match(storyBeatSelectionMessage(2), /Select 1 more/);
assert.match(storyBeatSelectionMessage(3), /Recommended/);
assert.match(storyBeatSelectionMessage(4), /Maximum/);
assert.equal(
  canRestartPlotLabSession({ status: "active", seasonPlanDraft: draft }),
  true,
  "an active full-story session without a legacy seed must remain restartable",
);
assert.equal(
  canRestartPlotLabSession({ status: "archived", seed: "legacy seed" }),
  false,
);

assert.match(ai, /createGoogleGenerativeAI/);
assert.doesNotMatch(ai, /createOpenAI|createAnthropic|getAIModel/);
assert.match(ai, /minimum:\s*20, maximum:\s*60/);
assert.match(ai, /targetEndingRange:\s*\[32, 35\]/);
assert.match(ai, /missingEpisodeNumbers/);
assert.match(ai, /minItems:\s*4, maxItems:\s*6/);
assert.match(
  ai,
  /selectedIdeaIds:\s*\{ type: "array", maxItems:\s*MAX_SELECTED_STORY_BEATS/,
);
assert.match(
  ai,
  /threadPlan:\s*\{ type: "array", maxItems:\s*MAX_SELECTED_STORY_BEATS/,
);
assert.match(ai, /"completed" \| "current" \| "planned"/);
assert.doesNotMatch(ai, /crosses the immutable Episode/);
assert.match(ai, /assignedArcIdeaIds/);
assert.match(ai, /bindingWriterGuidance: input\.guidance/);

assert.match(runner, /generateSeasonIdeaPortfolio/);
assert.match(runner, /season_idea_portfolio/);
assert.doesNotMatch(runner, /season_idea_curation/);
assert.match(runner, /firstWritableEpisode/);
assert.match(runner, /completeProvisionalSpine|spine:\s*draft\.spine/);
assert.match(
  runner,
  /reviewSeasonPlan[\s\S]*kind:\s*"continuity"[\s\S]*reviewSeasonPlan[\s\S]*kind:\s*"creative"/,
);
assert.match(runner, /season_repair/);
assert.match(runner, /stageAttemptsJson/);
assert.match(runner, /season_episode_repair_/);
assert.match(runner, /episodeGenerationIssues/);
assert.match(runner, /isLineageFinding/);
assert.match(runner, /phaseVersions/);
assert.match(runner, /voiceTakeId/);
assert.match(
  runner,
  /generateSeasonIdeaPortfolio\(\{\s*source: input\.source,\s*storyState,\s*spine: draft\.spine,\s*guidance: draft\.guidance,\s*model,?\s*\}\)/,
);
assert.match(
  runner,
  /writeSeasonArcEpisodes\(\{[\s\S]*guidance: input\.draft\.guidance/,
);
assert.match(
  runner,
  /input\.mode ===\s*"arcs"[\s\S]{0,120}\|\|[\s\S]{0,120}input\.mode ===\s*"episodes"/,
);
assert.match(
  runner,
  /add\(draft, "enriched_spine", "approved"\)[\s\S]*add\(next, "episode_plan", "proposal", "episodes"\)/,
);
assert.doesNotMatch(runner, /splitEpisode|episodeGroups/);

assert.match(service, /database\.transaction[\s\S]*microdrama_plots/);
assert.match(service, /plot_lab_decisions/);
assert.match(service, /sourceBaseline/);
assert.match(service, /Keep existing story|keep_existing/);
assert.match(service, /recordTargetedDownFeedback/);
assert.match(service, /recordAsFeedback/);
assert.match(service, /replace_story_idea_selection/);
assert.match(service, /MIN_SELECTED_STORY_BEATS/);
assert.match(service, /MAX_SELECTED_STORY_BEATS/);
assert.match(
  service,
  /\[\$\{action\.phase\.replaceAll\("_", " "\)\} feedback\]/,
);
assert.match(service, /save_candidate_route/);
assert.match(service, /promote_route_to_master/);
assert.match(service, /fork_season_route/);
assert.match(service, /import_candidate_edits/);
assert.match(service, /upsertManagedSection/);
assert.match(
  service,
  /Approve the current episode plan before saving or promoting/,
);
assert.match(service, /The master route is read-only/);
assert.match(
  service,
  /draft\.routeProjection\.decisionsSectionHash\s*&&\s*currentCandidateHash/,
);
assert.ok(
  service.indexOf("tx.insert(aiJobs)") <
    service.indexOf(
      "tx.insert(plotLabActions)",
      service.indexOf("tx.insert(aiJobs)"),
    ),
  "queued AI jobs must be inserted before the Plot Lab action that references them",
);

for (const label of [
  "Autobuild with Levi (I am feeling lucky)",
  "Build slowly with Levi",
  "Story spine",
  "Story beats",
  "Episode plan",
  "Save as candidate route",
  "Copy all episodes to Workbook",
  "Expand all",
  "Collapse all",
  "Approve spine & explore Story beats",
  "Approve beats & generate episodes",
  "Generate 4 beats",
  "New beats ready",
  "Four Story beats are already selected",
  "Review the story spine",
  "Make changes",
])
  assert.ok(workspace.includes(label), `workspace must include ${label}`);
assert.match(workspace, /Step \{phaseIndex \+ 1\} of \{PHASES\.length\}/);
assert.doesNotMatch(workspace, /label: "Enriched spine"/);
assert.match(workspace, /InlineVoiceRecorder/);
assert.match(workspace, /scrollbar-gutter:stable/);
assert.match(workspace, /displayedPhase/);
assert.match(workspace, /submit_phase_feedback/);
assert.match(workspace, /edit_phase_item/);
assert.match(workspace, /ConversationTimeline/);
assert.match(workspace, /ArtifactHeader/);
assert.match(workspace, /needsScopeConfirmation/);
assert.match(workspace, /feedbackOpen/);
assert.equal(
  (workspace.match(/<LoadingPhase/g) ?? []).length,
  1,
  "busy state must render one loading surface",
);
assert.match(workspace, /Levi notes \(\{visible\.length\}\)/);
assert.match(workspace, /Change locked story material\?/);
assert.match(workspace, /Edit this story movement/);
assert.match(workspace, /parseSpineDocument\(editor\.text\)/);
assert.match(
  workspace,
  /first line as the title[\s\S]*next paragraph as the summary/,
);
assert.match(workspace, /Keep reviewing the beats already here/);
assert.match(workspace, /page\.lens === "additional"/);
assert.doesNotMatch(
  workspace,
  /\[changedIds, draft\?\.status, episodeGroups, phase, proposal\?\.id\]/,
);
assert.match(workspace, /Selected ·/);
assert.match(workspace, /selected \? "Remove" : "Select"/);
assert.doesNotMatch(workspace, /Why it matters/);
assert.doesNotMatch(workspace, /Beat Room/i);
assert.doesNotMatch(workspace, />\s*Action\s*</);
assert.doesNotMatch(workspace, /ThumbsUp|ThumbsDown/);
assert.doesNotMatch(workspace, /shortlist/i);
assert.match(plotLabWorkspace, /const MIN_WIDTH = 560/);
assert.match(plotLabWorkspace, /const MAX_WIDTH = 900/);
assert.match(plotLabWorkspace, /const DEFAULT_WIDTH = 760/);
assert.match(plotLabWorkspace, /Generated proposal/);

assert.match(
  prompts,
  /must fully close the romance, main plot, and every selected story thread/i,
);
assert.match(prompts, /v3\.3/);
assert.match(prompts, /exactly eight distinct Story beats/i);
assert.match(
  prompts,
  /three Story beats by default and may select at most four/i,
);
assert.match(prompts, /five high-level movements/i);
assert.match(prompts, /map every beat across all movements it touches/i);
assert.match(prompts, /Audit motif families/i);
assert.match(prompts, /wrong or missing lineage is blocking/i);
assert.match(prompts, /role/i);
assert.match(prompts, /film/i);
assert.match(migration, /season_plan_draft_json/);
assert.match(migration, /season_route_disposition/);
assert.match(migration, /idx_plot_lab_sessions_master_route_document/);
assert.match(managedContent, /LEVI_ROUTE:/);
assert.match(managedContent, /LEVI_ROUTE_END:/);
assert.match(managedContent, /stripAllManagedSections/);
assert.match(voiceRecorder, /MediaRecorder/);
assert.match(voiceRecorder, /plot_lab_feedback/);
assert.match(
  voiceRecorder,
  /className="sr-only" role="status" aria-atomic="true"/,
);
assert.match(voiceRecorder, /Voice transcript added — review before sending/);
assert.match(jobs, /Levi was interrupted by an app restart/);
assert.match(jobs, /activeJobId: null, phase: "recoverable_error"/);
assert.match(exporter, /stageAttemptsJson/);
assert.match(exporter, /feedbackEvents/);
assert.match(exporter, /outputArtifactRefs/);
assert.match(exporter, /parentArtifactId:\s*episode\.arcId/);
assert.match(exporter, /authorization|cookie|token/i);
assert.match(exportRoute, /Content-Disposition/);
assert.match(diagnose, /Feedback without a traced follow-up/);

console.log("Plot Lab full-series planning checks passed");
