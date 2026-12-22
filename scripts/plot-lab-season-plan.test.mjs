import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  MAX_SELECTED_STORY_BEATS,
  MIN_SELECTED_STORY_BEATS,
  TARGET_SELECTED_STORY_BEATS,
  createEmptySeasonPlanDraft,
  formatWriterDirectives,
  hydrateSeasonPlanDraft,
  isSeasonPlanAction,
  lockSeasonPhaseDecisions,
  episodeNumbersForBatch,
  firstMissingEpisodeNumber,
  formatEpisodeNumberRanges,
  missingEpisodeNumbers,
  syncSeasonEpisodeWorkflow,
  storyBeatSelectionMessage,
  upsertSeasonCheckpoint,
} from "../src/lib/plot-lab-v2/season-plan-contracts.ts";
import { canRestartPlotLabSession } from "../src/lib/plot-lab-v2/contracts.ts";
import { extractEpisodeSections } from "../src/lib/editor/episode-sections.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
execFileSync(process.execPath, [
  fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url)),
  fileURLToPath(new URL("./plot-lab-arc-normalization.test.ts", import.meta.url)),
], { stdio: "inherit" });
execFileSync(process.execPath, [
  fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url)),
  fileURLToPath(new URL("./plot-lab-arc-recovery.test.ts", import.meta.url)),
], { stdio: "inherit" });
execFileSync(process.execPath, [
  fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url)),
  fileURLToPath(new URL("./plot-lab-managed-content.test.ts", import.meta.url)),
], { stdio: "inherit" });
execFileSync(process.execPath, [
  fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url)),
  fileURLToPath(new URL("./plot-lab-canon-gaps.test.ts", import.meta.url)),
], { stdio: "inherit" });
const [
  ai,
  seasonContracts,
  episodeSections,
  seasonSource,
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
  firstPassReport,
  contentLineage,
  writerExport,
  repository,
  sourceRoute,
  presetSource,
] = await Promise.all([
  read("../src/lib/plot-lab-v2/season-plan-ai.ts"),
  read("../src/lib/plot-lab-v2/season-plan-contracts.ts"),
  read("../src/lib/editor/episode-sections.ts"),
  read("../src/lib/plot-lab-v2/season-plan-source.ts"),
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
  read("../src/app/api/documents/[id]/first-pass-report/route.ts"),
  read("../src/lib/lineage/content-lineage.ts"),
  read("../src/lib/export/writer-export.ts"),
  read("../src/lib/plot-lab-v2/repository.ts"),
  read("../src/app/api/documents/[id]/plot-lab/source/route.ts"),
  read("../src/lib/plot-lab-v2/season-plan-presets.ts"),
]);

const draft = createEmptySeasonPlanDraft("guided", "2026-11-30T00:00:00.000Z");
const mixedEpisodeFormatting = JSON.stringify({
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Episode 1" }] },
    { type: "paragraph", content: [{ type: "text", text: "Pilot plot." }] },
    { type: "paragraph", content: [{ type: "text", text: "Episode 10: A paragraph-form title" }] },
    { type: "paragraph", content: [{ type: "text", text: "Continuation plot." }] },
  ],
});
assert.deepEqual(extractEpisodeSections(mixedEpisodeFormatting).map((section) => section.number), [1, 10]);
assert.equal(draft.mode, "guided");
assert.equal(draft.status, "idle");
assert.equal(draft.schemaVersion, 10);
assert.equal(draft.activePhase, "story_spine");
assert.deepEqual(draft.phaseVersions, []);
assert.deepEqual(draft.checkpoints, []);
assert.deepEqual(draft.lockedDecisions, []);
assert.deepEqual(draft.episodeBatches, []);
assert.deepEqual(draft.episodeReviews, {});
assert.deepEqual(draft.routeProjection, {
  managedPlotSectionUids: [],
  managedPlotSectionHashes: {},
});
assert.deepEqual(draft.ideaPages, []);
assert.deepEqual(draft.spine, []);
assert.deepEqual(draft.characterThreads, []);
assert.deepEqual(draft.episodeGenerationIssues, []);
assert.deepEqual(draft.feedbackEvents, []);
assert.deepEqual(draft.writerDirectives, []);
const v3Idea = { id: "v3-idea", title: "Saved beat" };
const hydratedV3 = hydrateSeasonPlanDraft({
  ...draft,
  schemaVersion: 3,
  characterThreads: undefined,
  ideas: [v3Idea],
  ideaPages: [{ id: "v3-page", title: "Saved beats", lens: "roles", ideas: [v3Idea], generatedAt: draft.updatedAt }],
});
assert.equal(hydratedV3.schemaVersion, 10);
assert.equal(hydratedV3.migratedFromSchemaVersion, 3);
assert.deepEqual(hydratedV3.characterThreads, []);
assert.deepEqual(hydratedV3.writerDirectives, []);
assert.deepEqual(hydratedV3.ideas[0].characterAnchorUses, []);
assert.equal(hydratedV3.ideas[0].beatType, "legacy");
assert.equal(hydratedV3.ideas[0].activationWindow, "pre_monetization");
assert.deepEqual(hydratedV3.ideaPages[0].ideas[0].characterAnchorUses, []);
const legacyInstructionDraft = hydrateSeasonPlanDraft({
  ...draft,
  schemaVersion: 9,
  flowType: undefined,
  writerDirectives: [{ id: "legacy", instruction: "Change Episode 8.", sourcePhase: "start", createdAt: draft.updatedAt }],
});
assert.equal(legacyInstructionDraft.flowType, undefined);
assert.equal(legacyInstructionDraft.writerDirectives[0].status, "archived");
assert.equal(formatWriterDirectives(legacyInstructionDraft.writerDirectives), "");
assert.equal(isSeasonPlanAction({ kind: "approve_story_arcs" }), true);
assert.equal(isSeasonPlanAction({ kind: "generate_episodes_from_story_beats" }), true);
assert.equal(isSeasonPlanAction({ kind: "prepare_season_plan" }), true);
assert.equal(isSeasonPlanAction({ kind: "approve_story_spine" }), true);
assert.equal(
  isSeasonPlanAction({ kind: "replace_story_idea_selection" }),
  true,
);
assert.equal(isSeasonPlanAction({ kind: "set_story_beat_timing" }), true);
assert.equal(
  isSeasonPlanAction({ kind: "edit_established_spine_summary" }),
  true,
);
assert.equal(isSeasonPlanAction({ kind: "preview_spine_revision" }), true);
assert.equal(isSeasonPlanAction({ kind: "request_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "resolve_idea_variant" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_season_stage" }), true);
assert.equal(isSeasonPlanAction({ kind: "retry_missing_episodes" }), true);
assert.equal(isSeasonPlanAction({ kind: "set_episode_review_status" }), true);
assert.equal(isSeasonPlanAction({ kind: "regenerate_discarded_episodes" }), true);
assert.equal(isSeasonPlanAction({ kind: "approve_episode_batch" }), true);
assert.equal(isSeasonPlanAction({ kind: "publish_episode_batch_to_plots" }), true);
assert.equal(isSeasonPlanAction({ kind: "generate_remaining_episodes" }), true);
assert.equal(isSeasonPlanAction({ kind: "continue_with_approved_spine" }), true);
assert.equal(isSeasonPlanAction({ kind: "submit_phase_feedback" }), true);
assert.equal(isSeasonPlanAction({ kind: "confirm_locked_decision_change" }), true);
assert.equal(isSeasonPlanAction({ kind: "cancel_locked_decision_change" }), true);
assert.equal(isSeasonPlanAction({ kind: "restart_season_from_checkpoint" }), false);
assert.equal(isSeasonPlanAction({ kind: "restart_post_monet_flow" }), true);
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
assert.match(formatWriterDirectives([{ id: "one", instruction: "Make Episode 8 expose the betrayal.", sourcePhase: "story_beats", targetEpisode: 8, scope: "target", persistsDownstream: true, createdAt: draft.updatedAt }]), /story_beats -> Episode 8, carry downstream/);
assert.match(formatWriterDirectives([{ id: "many", instruction: "Change Episodes 4 and 5.", sourcePhase: "episode_plan", targetEpisodes: [4, 5], targetTransitions: [{ fromEpisode: 4, toEpisode: 5 }], directiveKind: "transition", scope: "target", persistsDownstream: false, createdAt: draft.updatedAt }]), /Episodes 4, 5; transitions 4->5; transition/);
const hydratedV4 = hydrateSeasonPlanDraft({ ...draft, schemaVersion: 4, episodes: [{ number: 5, arcId: "arc", plot: "Plot", ideaIds: [], incomingCause: "Cause", characterChoice: "Choice", changedState: "State", outgoingPressure: "Pressure", artifactVersion: 1 }] });
assert.equal(hydratedV4.schemaVersion, 10);
assert.equal(hydratedV4.episodes[0].openingResponse, "Cause");
assert.equal(hydratedV4.episodes[0].outgoingHandoffType, "consequence");
assert.equal(hydratedV4.episodes[0].episodeFunction, "State");
assert.equal(hydratedV4.episodes[0].primarySituation, "Cause");
assert.equal(hydratedV4.episodes[0].dramaticMovements.length, 1);
const batchDraft = syncSeasonEpisodeWorkflow({
  ...draft,
  startEpisode: 2,
  endingEpisode: 37,
  monetizationPlan: { targetEpisode: 8, paywallImage: "Image", desiredTurn: "Turn", viewerInvestment: "Investment", responsibleCharacters: [], motiveAccessOpportunity: "Access", setupSteps: [], episode7Trigger: "Trigger", setupDependencies: [], convergingIdeaIds: [], nextEpisodeConsequence: "Consequence", paidStoryPromise: "Promise" },
  episodes: Array.from({ length: 7 }, (_, index) => ({ number: index + 2, arcId: "arc", plot: `Plot ${index + 2}`, ideaIds: [], incomingCause: "Cause", episodeFunction: "Function", primarySituation: "Situation", dramaticMovements: ["Move"], openingResponse: "Response", continuityMode: "continuous", characterChoice: "Choice", changedState: "State", outgoingHandoffType: "consequence", outgoingPressure: "Pressure", artifactVersion: 1 })),
});
assert.deepEqual(batchDraft.episodeBatches.map(({ id, startEpisode, endEpisode }) => ({ id, startEpisode, endEpisode })), [
  { id: "first", startEpisode: 2, endEpisode: 37 },
]);
assert.deepEqual(episodeNumbersForBatch(batchDraft.episodeBatches[0]), Array.from({ length: 36 }, (_, index) => index + 2));
assert.deepEqual(missingEpisodeNumbers([1, 2, 3, 9, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33], 33), [4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
assert.equal(firstMissingEpisodeNumber([1, 2, 3, 9, 20, 33]), 4);
assert.equal(firstMissingEpisodeNumber([1, 2, 3]), 4);
assert.equal(formatEpisodeNumberRanges([10, 11, 12, 20, 21, 33]), "Episodes 10–12, Episodes 20–21, Episode 33");
assert.deepEqual(episodeNumbersForBatch({ id: "first", startEpisode: 10, endEpisode: 19, episodeNumbers: [10, 12, 15], status: "review" }), [10, 12, 15]);
assert.equal(batchDraft.episodeReviews["2"].status, "unreviewed");
const continuedDraft = syncSeasonEpisodeWorkflow({
  ...draft,
  startEpisode: 9,
  endingEpisode: 35,
  monetizationPlan: { targetEpisode: 8, paywallImage: "Image", desiredTurn: "Turn", viewerInvestment: "Investment", responsibleCharacters: [], motiveAccessOpportunity: "Access", setupSteps: [], episode7Trigger: "Trigger", setupDependencies: [], convergingIdeaIds: [], nextEpisodeConsequence: "Consequence", paidStoryPromise: "Promise" },
});
assert.deepEqual(
  continuedDraft.episodeBatches.map(({ id, startEpisode, endEpisode, status }) => ({ id, startEpisode, endEpisode, status })),
  [{ id: "first", startEpisode: 9, endEpisode: 35, status: "not_started" }],
  "canon through Episode 8 must produce one complete remaining-season batch, not a one-episode opening batch",
);
const sparsePostMonetDraft = syncSeasonEpisodeWorkflow({
  ...draft,
  flowType: "post_monet",
  monetizationEpisode: 9,
  routeStartEpisode: 10,
  routeEndEpisode: 35,
  endingEpisode: 35,
  sourceReceipt: {
    capturedAt: draft.updatedAt,
    sourceHash: "sparse-canon",
    sections: [],
    canonicalEpisodes: [
      ...Array.from({ length: 9 }, (_, index) => ({ episodeNumber: index + 1, contentHash: `h-${index + 1}` })),
      ...Array.from({ length: 14 }, (_, index) => ({ episodeNumber: index + 20, contentHash: `h-${index + 20}` })),
    ],
  },
});
assert.deepEqual(episodeNumbersForBatch(sparsePostMonetDraft.episodeBatches[0]), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 34, 35]);
const checkpointDraft = upsertSeasonCheckpoint({ ...draft, guidance: "Keep the romance slow.", sourceReceipt: { sourceHash: "source-1" } }, "story_spine", "2026-12-09T00:00:00.000Z");
assert.equal(checkpointDraft.checkpoints.length, 1);
assert.equal(checkpointDraft.checkpoints[0].step, "story_spine");
assert.equal(checkpointDraft.checkpoints[0].sourceHash, "source-1");
assert.equal(checkpointDraft.checkpoints[0].snapshot.guidance, "Keep the romance slow.");
const decisionDraft = lockSeasonPhaseDecisions({ ...draft, storyState: { audiencePromise: "Romance", protagonistPursuit: "Survive", relationshipState: "Apart", oppositionState: "Mina attacks", romanceLed: true, primaryRomanceCharacters: ["Sofia", "Nico"], openPromises: [], roleCapabilities: [], recentPressurePatterns: [], canonFacts: [], groundedInferences: [], characterAnchors: [{ character: "Mina", role: "key_supporting", anchor: "Rival leader", dramaticMeaning: "Opposition", sourceEvidence: "Writer guidance", origin: "source" }] } }, "story_spine", "2026-12-09T00:00:00.000Z");
assert.equal(decisionDraft.lockedDecisions.find((item) => item.key === "character.mina")?.source, "writer");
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
assert.doesNotMatch(ai, /maximum:\s*60|>\s*60|Episode 60/);
assert.match(ai, /requiredEndingEpisode/);
assert.match(ai, /missingEpisodeNumbers/);
assert.match(ai, /recommendedIdeaIds/);
assert.match(ai, /monetizationPlan/);
assert.match(
  ai,
  /selectedIdeaIds:\s*\{ type: "array", maxItems:\s*MAX_SELECTED_STORY_BEATS/,
);
assert.match(
  ai,
  /threadPlan:\s*\{ type: "array", maxItems:\s*MAX_SELECTED_STORY_BEATS/,
);
assert.match(ai, /characterAnchors/);
assert.match(ai, /characterAnchorUses/);
assert.match(ai, /characterThreads/);
assert.match(ai, /"completed" \| "current" \| "planned"/);
assert.doesNotMatch(ai, /crosses the immutable Episode/);
assert.match(ai, /assignedArcIdeaIds/);
assert.match(ai, /bindingWriterGuidance: input\.guidance/);
assert.match(ai, /selectedBeatTrajectories/);
assert.match(ai, /writerDirectiveLedger/);
assert.match(ai, /openingResponse/);
assert.match(ai, /outgoingHandoffType/);
assert.match(ai, /paywallImage/);
assert.match(ai, /episode7Trigger/);
assert.match(ai, /validateSeasonIdeaPortfolio/);
assert.match(ai, /plot_lab_story_spine_and_beats/);
assert.match(ai, /required: \["storyState", "spine", "monetizationEpisode", "pages", "recommendedIdeaIds"\]/);
assert.match(ai, /normalizeIdeaPortfolio\(\{ pages: mapped\.pages/);
assert.match(ai, /characterAnchorUses: \[\]/);
assert.match(ai, /storyState: beatCreativeContext\(input\.storyState\)/);
assert.match(ai, /nonBindingProvisionalSpine: input\.spine/);
assert.doesNotMatch(ai, /const touched = new Set\(Object\.values\(spineJourney\)/);
assert.doesNotMatch(ai, /SEASON_IDEA_PORTFOLIO_PROMPT,[\s\S]{0,500}source: formatSeasonPlanSource/);
assert.match(ai, /latestAcceptedEpisode: input\.source\.latestAcceptedEpisode/);
assert.match(ai, /latestAcceptedEpisodes: input\.source\.latestAcceptedEpisodes/);
assert.match(ai, /approvedOpeningBrief: input\.openingBrief/);
assert.match(ai, /plot: \{ type: "string", maxLength: 900 \}/);
assert.match(ai, /behavioralRules/);
assert.match(ai, /eventOnsetEpisode: result\.monetizationPlan\.targetEpisode/);
assert.match(ai, /normalizeBeatActivationSchedule/);
assert.match(ai, /premature setup was moved or removed without discarding the arc plan/);
assert.doesNotMatch(ai, /A character thread linked to \$\{ideaId\} appears before its post-monetization activation/);
assert.match(ai, /beatEligibilityByEpisode/);
assert.match(ai, /movements\.length < 1 \|\| movements\.length > 2/);

assert.match(runner, /generateSeasonIdeaPortfolio/);
assert.match(runner, /season_idea_portfolio/);
assert.match(runner, /ideaPages: routePages, ideas: routeIdeas, sourceReceipt/);
assert.match(runner, /status: input\.mode === "spine" \? "spine_ready" : "generating_arcs"/);
assert.match(runner, /openingBrief: input\.draft\.openingBrief/);
assert.match(runner, /openingBrief: draft\.openingBrief/);
assert.doesNotMatch(runner, /season_idea_curation/);
assert.match(runner, /firstWritableEpisode/);
assert.match(runner, /completeProvisionalSpine|spine:\s*draft\.spine/);
assert.doesNotMatch(runner, /reviewSeasonPlan|season_arc_critic|season_arc_repair|season_review_/);
assert.doesNotMatch(runner, /setStage\(jobId, stage, "generating_episodes"\); const repairInstruction/);
assert.match(runner, /stageAttemptsJson/);
assert.match(runner, /season_episode_repair_/);
assert.match(runner, /episodeGenerationIssues/);
assert.doesNotMatch(runner, /isLineageFinding/);
assert.doesNotMatch(runner, /repairFindings/);
assert.match(runner, /formatWriterDirectives/);
assert.match(runner, /Math\.ceil\(numbers\.length \/ 5\)/);
assert.doesNotMatch(runner, /Promise\.allSettled\(requests\.map/);
assert.match(runner, /captureEpisodeLineage/);
assert.match(runner, /snapshotKind: originalNumbers\.has\(episode\.number\) \? "interim_generation" : "first_generation"/);
assert.match(runner, /characterThreads: input\.draft\.characterThreads/);
assert.match(runner, /phaseVersions/);
assert.match(runner, /voiceTakeId/);
assert.match(runner, /startAt\?: SeasonPlanStep/);
assert.match(runner, /upsertSeasonCheckpoint/);
assert.match(runner, /lockSeasonPhaseDecisions/);
assert.match(service, /const hasPreGeneratedBeats = draft\.ideas\.length > 0 && draft\.ideaPages\.length > 0/);
assert.match(service, /if \(hasPreGeneratedBeats\) mode = null/);
assert.match(service, /openingBrief: approveOpeningBrief\(draft, currentSource, now\)/);
assert.match(service, /contentHash: createHash\("sha256"\)/);
assert.match(service, /if \(invalidatesOpeningBrief && draft\.openingBrief\) draft = \{ \.\.\.draft, openingBrief: undefined \}/);
assert.match(seasonContracts, /openingBrief: step === "episode_plan" \? draft\.openingBrief : undefined/);
assert.match(runner, /assertNoSupersededEntityLeak/);
assert.match(seasonContracts, /item\.supersededBy === "writer-confirmed-change"/);
assert.match(seasonContracts, /Superseded character .* still appears in regenerated story artifacts/);
assert.match(
  runner,
  /generateSeasonIdeaPortfolio\(\{\s*storyState,\s*spine: draft\.spine,\s*guidance: writerGuidance,\s*model,\s*orientation: input\.source\.orientation,?\s*\}\)/,
);
assert.match(
  runner,
  /writeSeasonArcEpisodes\(\{[\s\S]*guidance[\s\S]*threadPlan: input\.draft\.threadPlan[\s\S]*monetizationPlan: input\.draft\.monetizationPlan/,
);
assert.match(
  runner,
  /input\.mode ===\s*"arcs"[\s\S]{0,120}\|\|[\s\S]{0,120}input\.mode ===\s*"episodes"/,
);
assert.match(runner, /syncSeasonEpisodeWorkflow/);
assert.match(runner, /targetEpisodeNumbers/);
assert.doesNotMatch(runner, /add\(next, "episode_plan", "proposal", "episodes"\)/);
assert.doesNotMatch(runner, /splitEpisode|episodeGroups/);

assert.match(service, /database\.transaction[\s\S]*microdrama_plots/);
assert.match(service, /plot_lab_decisions/);
assert.match(service, /sourceBaseline/);
assert.match(service, /prepare_season_plan/);
assert.match(service, /writerDirectives/);
assert.match(service, /targetEpisodes/);
assert.match(service, /targetTransitions/);
assert.match(service, /captureWriterEpisodeLineage/);
assert.match(service, /bindPromotedPlotsToLineage/);
assert.match(service, /finalAcceptance: false/);
assert.match(service, /captureAcceptedEpisodeLineage/);
assert.match(service, /mutationKind: "writer_approved_episode_batch"/);
assert.match(service, /finalAcceptance: true/);
assert.match(service, /Plot Lab accepted-final lineage capture failed/);
assert.match(service, /snapshotKind: "interim_generation"[\s\S]*matchReason: "plot_lab_writer_edit"/);
assert.match(service, /snapshotKind: "final_saved"[\s\S]*mutationKind: "saved_to_microdrama_plots"/);
assert.match(service, /LOCKED_CHANGE_CONFIRMATION_REQUIRED/);
assert.match(service, /mentionsLockedEpisode/);
assert.match(service, /restart_post_monet_flow/);
assert.match(service, /disposition === "master" && !\["fork_season_route", "prepare_next_landscape_chapter", "restart_post_monet_flow"\]\.includes/);
assert.match(service, /lockedCanonInstructionMismatch/);
assert.match(service, /Update those episodes in Microdrama Plots first/);
assert.match(service, /confirm_locked_decision_change/);
assert.match(service, /pendingDecisionImpact/);
assert.match(service, /phaseItemEditInstruction/);
assert.match(service, /pendingDecisionImpact: buildDecisionImpact\(draft, "episode_plan"/);
assert.doesNotMatch(service, /function restoreCheckpoint/);
assert.match(service, /seasonRouteParentSessionId: row\.id/);
assert.match(service, /Microdrama Plots changed after this route started/);
assert.match(service, /const source = currentSource/);
assert.match(seasonSource, /row\.isProtected && row\.position === expectedPosition/);
assert.match(seasonSource, /could not identify the canonical Writer tab/);
assert.match(seasonSource, /sourceTabId: sourceTabFor\(tabType\)\?\.id/);
assert.match(episodeSections, /node\.type === "paragraph"/);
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
assert.match(service, /Approve the current episode batch before saving this route/);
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
  'Copy all ${isLandscape ? "milestones" : "episodes"} (',
  "Generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}",
  "to Microdrama Plots",
  "Approve spine & explore Story beats",
  "Generate 4 beats",
  "New beats ready",
  "Four Story beats are already selected",
  "Instruction template",
  "Save as template",
  "Template name",
  "Make changes",
])
  assert.ok(workspace.includes(label), `workspace must include ${label}`);
assert.match(workspace, /Step \{phaseIndex \+ 1\} of \{phases\.length\}/);
assert.doesNotMatch(workspace, /label: "Enriched spine"/);
assert.match(workspace, /InlineVoiceRecorder/);
assert.match(workspace, /scrollbar-gutter:stable/);
assert.match(workspace, /displayedPhase/);
assert.match(workspace, /submit_phase_feedback/);
assert.match(workspace, /edit_phase_item/);
assert.match(workspace, /ConversationTimeline/);
assert.match(workspace, /ArtifactHeader/);
assert.doesNotMatch(workspace, /needsScopeConfirmation/);
assert.doesNotMatch(workspace, /prepare_season_plan/);
assert.doesNotMatch(workspace, /Confirm the opening-batch plan/);
assert.doesNotMatch(workspace, /Save as candidate route/);
assert.doesNotMatch(workspace, /Expand all|Collapse all|Review regeneration/);
assert.doesNotMatch(workspace, /Series promise/);
assert.match(workspace, /kind: "begin_season_plan"/);
assert.match(workspace, /draft\?\.status !== "recoverable_error"/);
assert.match(workspace, /feedbackOpen/);
assert.equal(
  (workspace.match(/<LoadingPhase/g) ?? []).length,
  1,
  "busy state must render one loading surface",
);
assert.match(workspace, /Levi notes \(\{visible\.length\}\)/);
assert.match(workspace, /Change locked story material\?/);
assert.match(workspace, /Change locked story decisions\?/);
assert.match(workspace, /Archive & regenerate/);
assert.doesNotMatch(workspace, />\s*Keep\s*</);
assert.doesNotMatch(workspace, />\s*Discard\s*</);
assert.doesNotMatch(workspace, /alwaysShowContent/);
assert.doesNotMatch(workspace, /collapsible=\{false\}/);
assert.match(workspace, /hasCanonicalEpisodes \? `Canon handoff after Episode \$\{latestLockedEpisode\}` : "Story opening"/);
assert.match(workspace, /firstMissingEpisodeNumberAtOrAfter\(canonicalEpisodeNumbers, selectedMonetizationEpisode \+ 1\)/);
assert.match(workspace, /Add the monetization episode to Microdrama Plots/);
assert.match(workspace, /You do not need to enter a number/);
assert.match(workspace, /Saved in Microdrama Plots when Pre Monet was finalized/);
assert.match(workspace, /Keep episodes and continue/);
assert.match(workspace, /Delete and restart Post Monet/);
assert.doesNotMatch(workspace, />\s*Monetization episode\s*<input/);
assert.match(workspace, /generate_episodes_from_story_beats/);
assert.match(workspace, /Levi preselected \{selectedIdeas\.length\}/);
assert.match(workspace, /Post Monet begins after Episode/);
assert.match(workspace, /Story spine color key/);
assert.match(workspace, /Full story spine boundary/);
assert.match(workspace, /isLandscape \? "Chapter 1" : "Pre Monet story"/);
assert.match(workspace, /Episode \{monetizationEpisode\} · Monetization/);
assert.match(workspace, /isLandscape \? "Chapter draft" : "Post Monet spine"/);
assert.match(workspace, /isLandscape \? "Chapter movement" : "Spine"/);
assert.match(workspace, /subtitle=\{episode\.openingResponse \|\| episode\.changedState\}/);
assert.match(workspace, /Full summary:/);
assert.doesNotMatch(workspace, /sticky bottom-0/);
assert.match(workspace, /confirmReplaceExisting: true/);
assert.match(workspace, /firstEpisodeBatch\?\.status === "published"/);
assert.match(workspace, /Selecting a template replaces the Writer instruction below/);
assert.match(workspace, /PLANNING_TEMPLATE_STORAGE_KEY/);
assert.match(workspace, /disabled=\{!guidance\.trim\(\) \|\| guidanceMatchesSelectedTemplate\}/);
assert.match(workspace, /openEditor\(editItem, movement\.id, Boolean\(approved\)\)/);
assert.match(workspace, /publish_episode_batch_to_plots/);
assert.match(workspace, /generate_remaining_episodes/);
assert.match(service, /finish the three planning steps before generating episodes/);
assert.match(service, /removeEpisodeSections/);
assert.match(workspace, /I understand this changes already accepted story facts\./);
assert.match(workspace, /cancel_locked_decision_change/);
assert.match(workspace, /confirm_locked_decision_change/);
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
assert.match(plotLabWorkspace, /What do you want to restart/);
assert.match(plotLabWorkspace, /restart_post_monet_flow/);
assert.match(plotLabWorkspace, /Reset the full series/);
assert.match(plotLabWorkspace, /Restart Post Monet/);
assert.match(plotLabWorkspace, /The saved master stays in history\. Restarting creates a new editable route\./);
assert.match(plotLabWorkspace, /Later chapter episodes deleted/);
assert.match(plotLabWorkspace, /confirmDeleteEpisodes: true/);
assert.match(repository, /tx\.insert\(documentVersions\)/);
assert.match(repository, /eq\(tabs\.type, "microdrama_plots"\)/);
assert.match(repository, /retainEpisodeOne\(microdramaPlots\.content\)/);
assert.doesNotMatch(repository, /JSON\.stringify\(\{ type: "doc", content: \[\] \}\)/);
assert.match(plotLabWorkspace, /lastActionErrorCode/);
assert.match(plotLabWorkspace, /SOURCE_CONFLICT/);
assert.match(plotLabWorkspace, /Restart the current Pre or Post Monet route/);

assert.doesNotMatch(prompts, /must fully close the romance, main plot, and every selected story thread/i);
assert.match(prompts, /v5\.15/);
assert.match(prompts, /choose a natural season ending no earlier than Episode 30/i);
assert.match(prompts, /extend farther when the story or existing canon needs it/i);
assert.match(prompts, /title of no more than six words and one concrete causal promise of no more than 18 words/i);
assert.match(ai, /promise: \{ type: "string" as const, maxLength: 140 \}/);
assert.match(prompts, /Episode 1 establishes the starting state[\s\S]*not a list of ingredients/i);
assert.match(prompts, /A beat needs no Episode 1 reference, keyword, prop, setup, or anchor/i);
assert.match(prompts, /Create an actual new causal idea compatible with the spine/i);
assert.match(prompts, /Use writer feedback as creative intent, not wording to echo/i);
assert.match(prompts, /character acts [\\"]*flirtatiously/i);
assert.match(prompts, /Do not justify compliance with phrases such as [\\"]*but not romantically/i);
assert.match(prompts, /Generate them in the same response only to save time/i);
assert.match(prompts, /Return characterAnchorUses=\[\]/i);
assert.match(prompts, /later confirmed correction supersedes an earlier incompatible instruction/i);
assert.match(prompts, /global entity replacement/i);
assert.match(prompts, /update the opposition state, open promises, role capabilities, character anchors/i);
assert.match(ai, /proposedStoryState/);
assert.match(prompts, /Preserve the approved spine movement count by default/);
assert.match(prompts, /6-9 contiguous episodes/);
assert.match(prompts, /choose an earned monetization episode/i);
assert.match(workspace, /Monetization paywall · E\{monetizationEpisode\}/);
assert.match(prompts, /exactly eight distinct Story beats/i);
assert.match(
  prompts,
  /Autobuild uses three complementary Story beats; guided mode allows three or four/i,
);
assert.doesNotMatch(prompts, /Every beat must connect at least two causally related spine movements/i);
assert.match(prompts, /current central route, not the creative boundary for Story beats/i);
assert.match(prompts, /Do not derive them from the spine, limit them to events already visible there, or use Episode 1 as an idea gate/i);
assert.match(prompts, /empty arrays are valid when integration should be decided later/i);
assert.match(prompts, /TARGET-EPISODE BACKPLANNING/);
assert.match(prompts, /PORTRAIT ROUTE CONTRACT/);
assert.match(prompts, /Every episode ends on an earned cliffhanger/);
assert.match(prompts, /LANDSCAPE ROUTE CONTRACT/);
assert.match(prompts, /Only the final milestone owns the chapter-ending turn/);
assert.match(prompts, /orientation === "landscape" \? LANDSCAPE_ROUTE_FRAMEWORK : PORTRAIT_ROUTE_FRAMEWORK/);
assert.match(prompts, /first playable movement must visibly answer, evade, continue, or consequentially refuse/);
assert.match(prompts, /strongest conversion turn/);
assert.match(prompts, /In a Pre Monet route, choose an earned monetization episode/i);
assert.match(prompts, /In a Post Monet route, monetization is immutable history and must not be replanned/i);
assert.match(prompts, /pulls? (?:the )?characters closer|pull_closer/i);
assert.match(prompts, /push(?:es)? them apart|push_apart/i);
assert.match(prompts, /advances? the plot|advance_plot/i);
assert.match(prompts, /Do not invent a replacement trait/i);
assert.doesNotMatch(prompts, /approximately 120-200 words/i);
assert.doesNotMatch(prompts, /exactly one or two dramaticMovements/i);
assert.match(prompts, /Use one dramaticMovement by default/i);
assert.match(prompts, /no more than 100 words, with no minimum/i);
assert.match(prompts, /keep setup separate from event onset/i);
assert.match(prompts, /may not begin the same physical attack/i);
assert.match(prompts, /nearest preceding immutable canonical episode as the authoritative handoff/i);
assert.match(prompts, /future immutable canonical episode/i);
assert.match(ai, /immutableCanonicalEpisodes/);
assert.match(service, /missingEpisodeNumbers\(canonicalEpisodeNumbers, generationEndEpisode, generationStartEpisode\)/);
assert.match(service, /episodeNumbers: missingNumbers/);
assert.match(seasonSource, /continuationEpisode/);
assert.doesNotMatch(seasonSource, /Missing canonical episode numbers/);
assert.match(prompts, /Obey compactCanon\.behavioralRules/i);
assert.match(prompts, /Do not recycle a distinctive Episode 1 prop/i);
assert.match(prompts, /Treat a source prop as scene-local by default/i);
assert.match(prompts, /appearance in Episode 1 is not evidence that it is a recurring character anchor/i);
assert.match(prompts, /Never make a character carry, clutch, grip, display, or consult an incidental prop/i);
assert.match(prompts, /A poster, tablet, book, cup, phone, or other object returns only when the episode's causal action specifically depends on that exact object/i);
assert.match(prompts, /Kamo in Nurse or memory loss in Prince may be introduced after the pilot/i);
assert.match(prompts, /Do not limit Story beats to material already named in Episode 1/i);
assert.match(prompts, /Interpret feedback as a requested change to causality/i);
assert.match(prompts, /Never introduce the motive in a later episode after the action it caused/i);
assert.match(prompts, /name the concrete objective or threatened consequence.*before naming access or opportunity/i);
assert.match(prompts, /cause -> motivation -> access -> opportunity -> action -> reaction -> consequence/i);
assert.match(prompts, /replace ornamental description, repeated setup, and low-value logistics with missing causal links/i);
assert.match(prompts, /Do not add causal labels, audit text, parenthetical justification, extra fields/i);
assert.match(prompts, /exactly three Romance beats/i);
assert.match(prompts, /pulls them together/i);
assert.match(prompts, /pushes them apart/i);
assert.match(prompts, /costly romantic choice/i);
assert.match(prompts, /at least five distinct beatTypes/i);
assert.match(prompts, /post_monetization is strict: do not seed, mention, set up, activate/i);
assert.match(workspace, /Before \/ at paywall/);
assert.match(workspace, /After paywall/);
assert.match(workspace, /set_story_beat_timing/);
assert.match(service, /recommendedActivationWindow: activationWindow, activationWindow/);
assert.doesNotMatch(prompts, /Every non-finale episode ends on a concrete/i);
assert.doesNotMatch(prompts, /Macro Arc Critic|Macro Arc Repairer|Continuity Reviewer|Creative Reviewer/);
assert.match(prompts, /new named characters?/i);
assert.match(prompts, /role/i);
assert.match(migration, /season_plan_draft_json/);
assert.match(migration, /season_route_disposition/);
assert.match(migration, /idx_plot_lab_sessions_master_route_document/);
assert.match(exporter, /checkpoints: draft\.checkpoints/);
assert.match(exporter, /lockedDecisions: draft\.lockedDecisions/);
assert.match(managedContent, /LEVI_ROUTE:/);
assert.match(managedContent, /LEVI_ROUTE_END:/);
assert.match(managedContent, /anwSectionUid/);
assert.match(managedContent, /stripAllManagedSections/);
assert.match(managedContent, /unwrapAllManagedSections/);
assert.match(managedContent, /retainEpisodeOne/);
assert.doesNotMatch(service, /Levi master Episode/);
assert.match(workspace, /draft\?\.sourceReceipt\?\.canonicalEpisodes/);
assert.doesNotMatch(workspace, /Math\.max\([\s\S]{0,160}latestScriptedEpisode/);
assert.match(workspace, /const generationBatch = firstEpisodeBatch\?\.status === "not_started"/);
assert.match(workspace, /Existing episodes: \{lockedCanonLabel\}/);
assert.match(workspace, /Planning only · no new \$\{isLandscape \? "milestones" : "episodes"\} generated yet/);
assert.match(await read("../src/components/labs/PlotLabV2Workspace.tsx"), /await onFlushPendingSave\?\.\(\)/);
assert.match(await read("../src/components/labs/PlotLabV2Workspace.tsx"), /refreshRestartCanon/);
assert.match(await read("../src/lib/plot-lab-v2/season-plan-runner.ts"), /input\.mode === "full" && startAt === "episode_plan"/);
assert.match(presetSource, /NODE_ENV !== "production"/);
assert.match(presetSource, /No AI provider was called/);
assert.match(presetSource, /PLOT_LAB_PRESET_ENDING_EPISODE/);
assert.doesNotMatch(presetSource, /Math\.max\(boundary, 33\)/);
assert.match(runner, /presetStoryMap|presetIdeaPortfolio|presetArcPlan|presetEpisodes/);
assert.match(runner, /spine: presetMode \? mapped\.spine : draft\.spine/);
assert.match(service, /PRESET_MODEL_ID/);
assert.match(workspace, /Preset test mode · no AI calls/);
assert.match(service, /absentEpisodeNumbers/);
assert.match(workspace, /onFlushPendingSave/);
assert.match(workspace, /\/plot-lab\/source/);
assert.match(workspace, /All planned \{isLandscape \? "milestones" : "episodes"\} already exist in Microdrama Plots/);
assert.match(sourceRoute, /compileSeasonPlanSource/);
assert.match(sourceRoute, /canonicalBoundary/);
assert.match(await read("../src/lib/plot-lab-v2/season-plan-source.ts"), /acceptedPlots:\s*trimContext\(canonicalPlots\.text/);
assert.match(await read("../src/lib/plot-lab-v2/season-plan-source.ts"), /latestAcceptedEpisode:\s*canonicalPlots\.snapshots\.find/);
assert.match(await read("../src/lib/plot-lab-v2/season-plan-source.ts"), /latestAcceptedEpisodes:\s*canonicalPlots\.snapshots\.filter/);
assert.match(service, /season_canon_refresh|refreshCanon/);
assert.match(service, /adoptCurrentCanon/);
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
assert.match(firstPassReport, /plotLineage/);
assert.match(firstPassReport, /trainingReady/);
assert.match(firstPassReport, /spineRevisionId/);
assert.match(firstPassReport, /writerInputs/);
assert.match(firstPassReport, /savedPlotSnapshotId/);
assert.match(firstPassReport, /exportedPlotSnapshotId/);
assert.match(contentLineage, /numberValue != null && !input\.generationRunId && !input\.spineId && !input\.sectionUid/);
assert.match(contentLineage, /resolvedInput\.snapshotKind !== "final_export"/);
assert.match(contentLineage, /generation_run_identity/);
assert.match(contentLineage, /anwSpineRevisionId/);
assert.match(writerExport, /artifactType: "plot_lab_plot"/);
assert.match(writerExport, /snapshotKind: "final_export"/);
assert.match(writerExport, /writer_export_exact_spine_revision/);

console.log("Plot Lab full-series planning checks passed");
