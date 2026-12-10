/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { evaluateHealth } = require("./plot-lab-lineage-health.cjs");

const base = {
  ok: true,
  cohortSessions: 2,
  window: { toExclusiveIso: "2026-12-10T12:00:00.000Z" },
  windowSnapshotKinds: { first_generation: 4, interim_generation: 2, final_saved: 2 },
  plotAcceptedFinalCandidates: 2,
  historicalPlotLineage: { snapshotKinds: { first_generation: 4, interim_generation: 2, final_saved: 2, final_export: 2 } },
  lineageFunnel: {
    windowDistinctExports: 1,
    windowDistinctExportsFromPlotLabDocuments: 1,
    windowExportEventsWithSpineRevision: 2,
    windowExportEventsWhoseRunHasRevision: 2,
  },
  windowActionKinds: { submit_phase_feedback: 2, approve_episode_batch: 1 },
  invalidWindowFeedbackActions: 0,
  seasonTrainingSignals: { writer_directives: 2, feedback_events: 0 },
};

assert.deepEqual(evaluateHealth(base).status, "healthy");
const degraded = evaluateHealth({
  ...base,
  plotAcceptedFinalCandidates: 0,
  lineageFunnel: { ...base.lineageFunnel, windowExportEventsWithSpineRevision: 0 },
});
assert.equal(degraded.status, "degraded");
assert.deepEqual(degraded.reasons, ["accepted_episode_capture_missing", "spine_revision_dropped_during_export"]);
assert.equal(evaluateHealth({ ...base, cohortSessions: 0 }).status, "no_activity");
assert.equal(evaluateHealth({ ok: false }).status, "check_failed");

console.log("Plot Lab lineage health tests passed");
