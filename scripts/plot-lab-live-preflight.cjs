#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require("node:child_process");

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const host = argValue("--host", "plotpix-2@192.168.0.170");
const jumpHost = argValue("--jump", "plotpix@ssh.plotpix.ai");
const appDir = argValue("--app-dir", "/home/plotpix-2/ai-native-writer");
const dbPath = argValue("--db", "/home/plotpix-2/ai-native-writer/data/writer.db");
const nodePath = argValue("--node", "/home/plotpix-2/.nvm/versions/node/v24.14.0/bin/node");
const explicitFrom = argValue("--from", null);
const hours = Number(argValue("--hours", "48"));
const fromSeconds = explicitFrom
  ? Math.floor(Date.parse(explicitFrom) / 1000)
  : Math.floor(Date.now() / 1000) - Math.floor(hours * 60 * 60);
if (!Number.isFinite(fromSeconds)) throw new Error(`Invalid --from: ${explicitFrom}`);
if (!explicitFrom && (!Number.isFinite(hours) || hours <= 0)) throw new Error(`Invalid --hours: ${hours}`);

const remoteProgram = String.raw`
const crypto = require("node:crypto");
const Database = require("better-sqlite3");
const dbPath = process.env.PLOT_LAB_PREFLIGHT_DB;
const from = Number(process.env.PLOT_LAB_PREFLIGHT_FROM);
const db = new Database(dbPath, { readonly: true, fileMustExist: true });
try {
  db.pragma("query_only = ON");
  db.exec("BEGIN");
  const to = db.prepare("select cast(strftime('%s','now') as integer) as value").get().value;
  const required = {
    plot_lab_sessions: ["id", "document_id", "created_at", "updated_at"],
    plot_lab_messages: ["id", "session_id", "created_at", "superseded_at"],
    plot_lab_outputs: ["id", "session_id", "created_at", "accepted_at", "superseded_at"],
    plot_lab_feedback: ["id", "session_id", "created_at", "updated_at"],
    plot_lab_actions: ["id", "action_id", "session_id", "action_kind", "status", "request_json", "created_at", "completed_at"],
    ai_jobs: ["id", "plot_lab_session_id", "created_at", "started_at", "completed_at"],
    content_lineages: ["id", "document_id", "artifact_type", "spine_id"],
    content_text_snapshots: ["id", "document_id", "artifact_type", "snapshot_kind", "snapshot_status", "source_id", "lab_run_id", "section_uid", "spine_id", "spine_revision_id", "generation_run_id", "metadata_json", "created_at"],
    content_export_events: ["id", "document_id", "export_id", "snapshot_id", "episode_number", "spine_id", "spine_revision_id", "generation_run_id", "created_at"],
    generation_runs: ["id", "document_id", "spine_id", "spine_revision_id", "target_episode_number", "source_surface", "created_at"],
    story_spine_revisions: ["id", "document_id", "spine_id", "episode_number", "text_hash", "created_at"],
  };
  const tables = db.prepare("select name, sql from sqlite_master where type = 'table'").all();
  const tableNames = new Set(tables.map((row) => row.name));
  const missingTables = Object.keys(required).filter((name) => !tableNames.has(name));
  const missingColumns = [];
  for (const [table, columns] of Object.entries(required)) {
    if (!tableNames.has(table)) continue;
    const actual = new Set(db.prepare("select name from pragma_table_info(?)").all(table).map((row) => row.name));
    for (const column of columns) if (!actual.has(column)) missingColumns.push(table + "." + column);
  }
  if (missingTables.length || missingColumns.length) {
    console.log(JSON.stringify({ ok: false, from, to, queryOnly: db.pragma("query_only", { simple: true }), missingTables, missingColumns }));
    db.exec("ROLLBACK");
    process.exit(2);
  }

  const windowRows = (sql) => db.prepare(sql).all({ from, to });
  const activities = {
    sessions: windowRows("select id as session_id from plot_lab_sessions where (created_at >= @from and created_at < @to) or (updated_at >= @from and updated_at < @to)"),
    messages: windowRows("select session_id from plot_lab_messages where (created_at >= @from and created_at < @to) or (superseded_at >= @from and superseded_at < @to)"),
    outputs: windowRows("select session_id from plot_lab_outputs where (created_at >= @from and created_at < @to) or (accepted_at >= @from and accepted_at < @to) or (superseded_at >= @from and superseded_at < @to)"),
    feedback: windowRows("select session_id from plot_lab_feedback where (created_at >= @from and created_at < @to) or (updated_at >= @from and updated_at < @to)"),
    actions: windowRows("select session_id from plot_lab_actions where (created_at >= @from and created_at < @to) or (completed_at >= @from and completed_at < @to)"),
    jobs: windowRows("select plot_lab_session_id as session_id from ai_jobs where plot_lab_session_id is not null and ((created_at >= @from and created_at < @to) or (started_at >= @from and started_at < @to) or (completed_at >= @from and completed_at < @to))"),
  };
  const snapshotRows = windowRows("select id, lab_run_id, section_uid, metadata_json, snapshot_kind, source_id, spine_id, spine_revision_id, generation_run_id from content_text_snapshots where artifact_type = 'plot_lab_plot' and created_at >= @from and created_at < @to");
  const snapshotSession = (row) => {
    try {
      const value = JSON.parse(row.metadata_json || "{}").plotLabSessionId;
      if (typeof value === "string") return value;
    } catch {}
    for (const value of [row.lab_run_id, row.section_uid]) {
      const match = typeof value === "string" ? value.match(/^(.+):episode:\d+$/) : null;
      if (match) return match[1];
    }
    return null;
  };
  activities.snapshots = snapshotRows.map((row) => ({ session_id: snapshotSession(row) })).filter((row) => row.session_id);
  const cohort = new Set(Object.values(activities).flat().map((row) => row.session_id).filter(Boolean));
  const exportCandidates = snapshotRows.filter((row) => row.snapshot_kind === "final_export");
  const exportCandidatesWithExactIdentity = exportCandidates.filter((row) => row.source_id && row.spine_id && row.spine_revision_id && row.generation_run_id);
  const acceptedFinalCandidates = snapshotRows.filter((row) => {
    if (row.snapshot_kind !== "final_saved") return false;
    try { return JSON.parse(row.metadata_json || "{}").finalAcceptance === true; } catch { return false; }
  });
  const acceptedFinalActionIds = new Set(acceptedFinalCandidates.map((row) => row.source_id).filter(Boolean));
  const approvalActionIds = db.prepare("select action_id from plot_lab_actions where created_at >= ? and created_at < ? and action_kind = 'approve_episode_batch' and status = 'completed'").all(from, to).map((row) => row.action_id);
  const approvalActionsMissingAcceptedFinal = approvalActionIds.filter((actionId) => !acceptedFinalActionIds.has(actionId));
  const windowSnapshotKinds = Object.fromEntries([...new Set(snapshotRows.map((row) => row.snapshot_kind))].sort().map((kind) => [kind, snapshotRows.filter((row) => row.snapshot_kind === kind).length]));
  const schemaSql = tables.filter((row) => required[row.name]).sort((a, b) => a.name.localeCompare(b.name)).map((row) => row.sql).join("\n");
  const historicalPlotSnapshots = db.prepare("select id, lab_run_id, section_uid, metadata_json, snapshot_kind, snapshot_status, created_at from content_text_snapshots where artifact_type = 'plot_lab_plot'").all();
  const historicalPlotSessionIds = new Set(historicalPlotSnapshots.map((row) => snapshotSession(row)).filter(Boolean));
  const historicalPlotLineage = {
    lineages: db.prepare("select count(*) as rows, max(created_at) as max_created_at from content_lineages where artifact_type = 'plot_lab_plot'").get(),
    snapshots: { rows: historicalPlotSnapshots.length, maxCreatedAt: historicalPlotSnapshots.reduce((max, row) => Math.max(max, row.created_at ?? 0), 0) || null },
    snapshotKinds: Object.fromEntries(db.prepare("select snapshot_kind, count(*) as rows from content_text_snapshots where artifact_type = 'plot_lab_plot' group by snapshot_kind order by snapshot_kind").all().map((row) => [row.snapshot_kind, row.rows])),
    snapshotStatuses: Object.fromEntries(db.prepare("select snapshot_status, count(*) as rows from content_text_snapshots where artifact_type = 'plot_lab_plot' group by snapshot_status order by snapshot_status").all().map((row) => [row.snapshot_status, row.rows])),
    identifiableSessionIds: historicalPlotSessionIds.size,
  };
  const lineageFunnel = {
    savedWithExactSpineRevision: db.prepare("select count(*) as rows from content_text_snapshots where artifact_type = 'plot_lab_plot' and snapshot_kind = 'final_saved' and spine_id is not null and spine_revision_id is not null").get().rows,
    savedConsumedByPredefinedRun: db.prepare("select count(distinct saved.id) as rows from content_text_snapshots saved join generation_runs run on run.document_id = saved.document_id and run.spine_id = saved.spine_id and run.spine_revision_id = saved.spine_revision_id and run.target_episode_number = saved.episode_number where saved.artifact_type = 'plot_lab_plot' and saved.snapshot_kind = 'final_saved'").get().rows,
    savedPresentInExportEvent: db.prepare("select count(distinct saved.id) as rows from content_text_snapshots saved join content_export_events event on event.document_id = saved.document_id and event.spine_id = saved.spine_id and event.spine_revision_id = saved.spine_revision_id and event.episode_number = saved.episode_number where saved.artifact_type = 'plot_lab_plot' and saved.snapshot_kind = 'final_saved'").get().rows,
    windowExportEvents: db.prepare("select count(*) as rows from content_export_events where created_at >= ? and created_at < ?").get(from, to).rows,
    windowDistinctExports: db.prepare("select count(distinct export_id) as rows from content_export_events where created_at >= ? and created_at < ?").get(from, to).rows,
    windowDistinctExportsFromPlotLabDocuments: db.prepare("select count(distinct event.export_id) as rows from content_export_events event where event.created_at >= ? and event.created_at < ? and exists (select 1 from plot_lab_sessions session where session.document_id = event.document_id)").get(from, to).rows,
    windowExportEventsMatchingSavedPlotByEpisode: db.prepare("select count(distinct event.id) as rows from content_export_events event join content_text_snapshots saved on saved.document_id = event.document_id and saved.episode_number = event.episode_number and saved.artifact_type = 'plot_lab_plot' and saved.snapshot_kind = 'final_saved' where event.created_at >= ? and event.created_at < ?").get(from, to).rows,
    windowExportEventsWithSpine: db.prepare("select count(*) as rows from content_export_events where created_at >= ? and created_at < ? and spine_id is not null").get(from, to).rows,
    windowExportEventsWithSpineRevision: db.prepare("select count(*) as rows from content_export_events where created_at >= ? and created_at < ? and spine_id is not null and spine_revision_id is not null").get(from, to).rows,
    windowExportEventsWhoseRunHasRevision: db.prepare("select count(*) as rows from content_export_events event join generation_runs run on run.id = event.generation_run_id where event.created_at >= ? and event.created_at < ? and run.spine_revision_id is not null").get(from, to).rows,
    windowExportEventsMissingRunRevisionPropagation: db.prepare("select count(*) as rows from content_export_events event join generation_runs run on run.id = event.generation_run_id where event.created_at >= ? and event.created_at < ? and run.spine_revision_id is not null and (event.spine_revision_id is null or event.spine_revision_id <> run.spine_revision_id)").get(from, to).rows,
    predefinedFirstGenerations: db.prepare("select count(*) as rows from content_text_snapshots where artifact_type = 'predefined_episode' and snapshot_kind = 'first_generation'").get().rows,
    predefinedFinalExports: db.prepare("select count(*) as rows from content_text_snapshots where artifact_type = 'predefined_episode' and snapshot_kind = 'final_export'").get().rows,
  };
  const seasonTrainingSignals = db.prepare("select count(*) as sessions_with_drafts, sum(case when json_array_length(json_extract(season_plan_draft_json, '$.feedbackEvents')) > 0 then 1 else 0 end) as sessions_with_feedback, coalesce(sum(json_array_length(json_extract(season_plan_draft_json, '$.feedbackEvents'))), 0) as feedback_events, sum(case when json_array_length(json_extract(season_plan_draft_json, '$.writerDirectives')) > 0 then 1 else 0 end) as sessions_with_directives, coalesce(sum(json_array_length(json_extract(season_plan_draft_json, '$.writerDirectives'))), 0) as writer_directives, coalesce(sum(json_array_length(json_extract(season_plan_draft_json, '$.episodes'))), 0) as episode_versions_in_current_drafts from plot_lab_sessions where season_plan_draft_json is not null").get();
  const actionKinds = Object.fromEntries(db.prepare("select action_kind, count(*) as rows from plot_lab_actions group by action_kind order by action_kind").all().map((row) => [row.action_kind, row.rows]));
  const windowActionKinds = Object.fromEntries(db.prepare("select action_kind, count(*) as rows from plot_lab_actions where created_at >= ? and created_at < ? group by action_kind order by action_kind").all(from, to).map((row) => [row.action_kind, row.rows]));
  const invalidWindowFeedbackActions = db.prepare("select count(*) as rows from plot_lab_actions where created_at >= ? and created_at < ? and action_kind = 'submit_phase_feedback' and case when request_json is null then 1 when json_valid(request_json) = 0 then 1 when coalesce(json_extract(request_json, '$.action.instruction'), '') = '' then 1 else 0 end = 1").get(from, to).rows;
  const highWater = {};
  for (const table of Object.keys(required)) {
    highWater[table] = db.prepare("select count(*) as rows, max(created_at) as max_created_at from " + table).get();
  }
  const result = {
    ok: true,
    database: dbPath,
    queryOnly: db.pragma("query_only", { simple: true }),
    transaction: "single_read_transaction",
    window: { from, to, fromIso: new Date(from * 1000).toISOString(), toExclusiveIso: new Date(to * 1000).toISOString() },
    schemaSha256: crypto.createHash("sha256").update(schemaSql).digest("hex"),
    requiredTables: Object.keys(required).length,
    cohortSessions: cohort.size,
    activityRows: Object.fromEntries(Object.entries(activities).map(([key, rows]) => [key, rows.length])),
    plotSnapshotRows: snapshotRows.length,
    windowSnapshotKinds,
    plotAcceptedFinalCandidates: acceptedFinalCandidates.length,
    completedApprovalActions: approvalActionIds.length,
    approvalActionsMissingAcceptedFinal: approvalActionsMissingAcceptedFinal.length,
    plotFinalExportCandidates: exportCandidates.length,
    plotFinalExportCandidatesWithExactIdentity: exportCandidatesWithExactIdentity.length,
    historicalPlotLineage,
    lineageFunnel,
    seasonTrainingSignals,
    actionKinds,
    windowActionKinds,
    invalidWindowFeedbackActions,
    highWater,
  };
  db.exec("COMMIT");
  console.log(JSON.stringify(result));
} catch (error) {
  try { db.exec("ROLLBACK"); } catch {}
  throw error;
} finally {
  db.close();
}
`;

const remoteCommand = `cd ${appDir} && PLOT_LAB_PREFLIGHT_DB=${dbPath} PLOT_LAB_PREFLIGHT_FROM=${fromSeconds} ${nodePath} -`;
const sshArgs = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=12"];
if (jumpHost) sshArgs.push("-J", jumpHost);
sshArgs.push(host, remoteCommand);
const result = spawnSync("ssh.exe", sshArgs, {
  input: remoteProgram,
  encoding: "utf8",
  maxBuffer: 2 * 1024 * 1024,
});
if (result.error) throw result.error;
if (result.stderr) process.stderr.write(result.stderr);
if (result.stdout) process.stdout.write(result.stdout);
if (result.status !== 0) process.exitCode = result.status ?? 1;
