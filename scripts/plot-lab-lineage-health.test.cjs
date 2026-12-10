/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { evaluateHealth } = require("./plot-lab-lineage-health.cjs");

const base = {
  ok: true,
  cohortSessions: 2,
  window: { toExclusiveIso: "2026-12-10T12:00:00.000Z" },
  windowSnapshotKinds: { first_generation: 4, interim_generation: 2, final_saved: 2 },
  plotAcceptedFinalCandidates: 2,
  completedApprovalActions: 1,
  approvalActionsMissingAcceptedFinal: 0,
  historicalPlotLineage: { snapshotKinds: { first_generation: 4, interim_generation: 2, final_saved: 2, final_export: 2 } },
  lineageFunnel: {
    windowDistinctExports: 1,
    windowDistinctExportsFromPlotLabDocuments: 1,
    windowExportEventsWithSpineRevision: 2,
    windowExportEventsWhoseRunHasRevision: 2,
    windowExportEventsMissingRunRevisionPropagation: 0,
  },
  windowActionKinds: { submit_phase_feedback: 2, approve_episode_batch: 1 },
  invalidWindowFeedbackActions: 0,
  seasonTrainingSignals: { writer_directives: 2, feedback_events: 0 },
};

assert.deepEqual(evaluateHealth(base).status, "healthy");
const degraded = evaluateHealth({
  ...base,
  plotAcceptedFinalCandidates: 0,
  approvalActionsMissingAcceptedFinal: 1,
  lineageFunnel: { ...base.lineageFunnel, windowExportEventsWithSpineRevision: 0, windowExportEventsMissingRunRevisionPropagation: 1 },
});
assert.equal(degraded.status, "degraded");
assert.deepEqual(degraded.reasons, ["accepted_episode_capture_missing", "spine_revision_dropped_during_export"]);
assert.equal(evaluateHealth({ ...base, cohortSessions: 0 }).status, "no_activity");
assert.equal(evaluateHealth({ ok: false }).status, "check_failed");

const preflight = fs.readFileSync(path.join(__dirname, "plot-lab-live-preflight.cjs"), "utf8");
assert.match(preflight, /argValue\("--hours", "48"\)/);
assert.doesNotMatch(preflight, /2026-12-09T00:00:00/);
assert.match(preflight, /approvalActionsMissingAcceptedFinal/);
assert.match(preflight, /windowExportEventsMissingRunRevisionPropagation/);

console.log("Plot Lab lineage health tests passed");
