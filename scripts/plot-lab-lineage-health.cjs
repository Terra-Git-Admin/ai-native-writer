#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function evaluateHealth(report) {
  if (!report?.ok) {
    return { status: "check_failed", healthy: false, reasons: ["preflight_failed"], metrics: {} };
  }
  const reasons = [];
  const kinds = report.historicalPlotLineage?.snapshotKinds ?? {};
  const windowKinds = report.windowSnapshotKinds ?? {};
  const funnel = report.lineageFunnel ?? {};
  const actions = report.windowActionKinds ?? report.actionKinds ?? {};

  if ((report.cohortSessions ?? 0) === 0) {
    return {
      status: "no_activity",
      healthy: true,
      reasons: [],
      metrics: { cohortSessions: 0, checkedThrough: report.window?.toExclusiveIso ?? null },
    };
  }
  if ((kinds.first_generation ?? 0) === 0) reasons.push("first_generation_capture_missing");
  if ((actions.submit_phase_feedback ?? 0) > 0 && (report.invalidWindowFeedbackActions ?? 0) > 0) reasons.push("feedback_action_payload_missing");
  if ((report.approvalActionsMissingAcceptedFinal ?? 0) > 0) reasons.push("accepted_episode_capture_missing");
  if ((funnel.windowExportEventsMissingRunRevisionPropagation ?? 0) > 0) {
    reasons.push("spine_revision_dropped_during_export");
  }

  return {
    status: reasons.length ? "degraded" : "healthy",
    healthy: reasons.length === 0,
    reasons,
    metrics: {
      checkedThrough: report.window?.toExclusiveIso ?? null,
      cohortSessions: report.cohortSessions ?? 0,
      firstGenerations: kinds.first_generation ?? 0,
      windowFirstGenerations: windowKinds.first_generation ?? 0,
      windowInterimGenerations: windowKinds.interim_generation ?? 0,
      acceptedFinals: report.plotAcceptedFinalCandidates ?? 0,
      approvalsMissingAcceptedFinal: report.approvalActionsMissingAcceptedFinal ?? 0,
      downstreamFinalExports: windowKinds.final_export ?? 0,
      feedbackActions: actions.submit_phase_feedback ?? 0,
      approvedBatches: actions.approve_episode_batch ?? 0,
      distinctExports: funnel.windowDistinctExports ?? 0,
      plotDocumentExports: funnel.windowDistinctExportsFromPlotLabDocuments ?? 0,
      exportEventsWithRevision: funnel.windowExportEventsWithSpineRevision ?? 0,
      exportEventsWhoseRunHasRevision: funnel.windowExportEventsWhoseRunHasRevision ?? 0,
      exportEventsMissingRunRevisionPropagation: funnel.windowExportEventsMissingRunRevisionPropagation ?? 0,
    },
  };
}

function run(argv) {
  const quiet = argv.includes("--quiet");
  const forwarded = argv.filter((value) => value !== "--quiet");
  const preflight = path.join(__dirname, "plot-lab-live-preflight.cjs");
  const result = spawnSync(process.execPath, [preflight, ...forwarded], {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  let health;
  try {
    const lines = (result.stdout ?? "").trim().split(/\r?\n/).filter(Boolean);
    const report = JSON.parse(lines.at(-1) ?? "null");
    health = evaluateHealth(report);
  } catch {
    health = { status: "check_failed", healthy: false, reasons: ["invalid_preflight_output"], metrics: {} };
  }
  if (!quiet || !health.healthy) {
    process.stdout.write(`${quiet ? JSON.stringify(health) : JSON.stringify(health, null, 2)}\n`);
  }
  return health;
}

if (require.main === module) run(process.argv.slice(2));

module.exports = { evaluateHealth, run };
