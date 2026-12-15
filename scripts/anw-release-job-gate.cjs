#!/usr/bin/env node

const { spawnSync } = require("node:child_process");

const ACTIVE_STATUSES = Object.freeze({
  aiJobs: ["pending", "running"],
  predefinedBulkRuns: ["pending", "running", "paused"],
  plotLabActions: ["reserved", "awaiting_source_confirmation", "queued"],
});

function evaluatePayload(payload) {
  if (!payload || payload.ok !== true) {
    return { clear: false, activeTotal: null, reason: "invalid_or_failed_remote_check" };
  }

  const groups = payload.active;
  if (!groups || typeof groups !== "object") {
    return { clear: false, activeTotal: null, reason: "missing_active_groups" };
  }

  const counts = Object.fromEntries(
    Object.keys(ACTIVE_STATUSES).map((key) => [key, Number(groups[key]?.count)])
  );
  if (Object.values(counts).some((count) => !Number.isInteger(count) || count < 0)) {
    return { clear: false, activeTotal: null, reason: "invalid_active_counts" };
  }

  const activeTotal = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return {
    clear: activeTotal === 0,
    activeTotal,
    counts,
    reason: activeTotal === 0 ? "no_active_work" : "active_work_present",
  };
}

function parseRemotePayload(stdout) {
  const lines = String(stdout || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index]);
    } catch {
      // SSH banners or diagnostics may precede the final JSON line.
    }
  }
  throw new Error("Remote gate did not return a JSON payload");
}

function quotePosix(value) {
  if (/[\r\n]/.test(value)) throw new Error("Remote path values must not contain newlines");
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function buildRemoteProgram() {
  return String.raw`
const Database = require("better-sqlite3");
const fs = require("node:fs");
const os = require("node:os");

const dbPath = process.env.ANW_RELEASE_DB;
const checkedAt = new Date().toISOString();
let db;

function tableColumns(table) {
  return new Set(db.prepare("select name from pragma_table_info(?)").all(table).map((row) => row.name));
}

function assertColumns(table, required) {
  const actual = tableColumns(table);
  const missing = required.filter((column) => !actual.has(column));
  if (missing.length) throw new Error("Missing required columns: " + missing.map((column) => table + "." + column).join(", "));
}

try {
  if (!dbPath) throw new Error("ANW_RELEASE_DB is required");
  db = new Database(dbPath, { readonly: true, fileMustExist: true });
  db.pragma("query_only = ON");
  db.exec("BEGIN");

  assertColumns("ai_jobs", ["id", "status", "prompt_kind", "created_at", "started_at"]);
  assertColumns("predefined_bulk_runs", ["id", "status", "run_kind", "total_items", "completed_items", "current_episode", "created_at", "started_at", "updated_at"]);
  assertColumns("plot_lab_actions", ["id", "action_id", "action_kind", "status", "job_id", "created_at"]);

  const aiJobs = db.prepare("select id, status, prompt_kind as promptKind, created_at as createdAt, started_at as startedAt from ai_jobs where status in ('pending', 'running') order by created_at").all();
  const predefinedBulkRuns = db.prepare("select id, status, run_kind as runKind, total_items as totalItems, completed_items as completedItems, current_episode as currentEpisode, created_at as createdAt, started_at as startedAt, updated_at as updatedAt from predefined_bulk_runs where status in ('pending', 'running', 'paused') order by created_at").all();
  const plotLabActions = db.prepare("select id, action_id as actionId, action_kind as actionKind, status, job_id as jobId, created_at as createdAt from plot_lab_actions where status in ('reserved', 'awaiting_source_confirmation', 'queued') order by created_at").all();

  const result = {
    ok: true,
    identity: {
      hostname: os.hostname(),
      appDirectory: process.cwd(),
      database: fs.realpathSync(dbPath),
      queryOnly: db.pragma("query_only", { simple: true }),
      transaction: "single_read_transaction",
      checkedAt,
    },
    active: {
      aiJobs: { count: aiJobs.length, statuses: ["pending", "running"], rows: aiJobs },
      predefinedBulkRuns: { count: predefinedBulkRuns.length, statuses: ["pending", "running", "paused"], rows: predefinedBulkRuns },
      plotLabActions: { count: plotLabActions.length, statuses: ["reserved", "awaiting_source_confirmation", "queued"], rows: plotLabActions },
    },
  };
  db.exec("ROLLBACK");
  console.log(JSON.stringify(result));
} catch (error) {
  try { if (db?.inTransaction) db.exec("ROLLBACK"); } catch {}
  console.log(JSON.stringify({ ok: false, checkedAt, error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 3;
} finally {
  if (db) db.close();
}
`;
}

function runGate(options = {}) {
  const host = options.host || process.env.ANW_RELEASE_HOST || "plotpix-2@192.168.0.170";
  const jumpHost = options.jumpHost || process.env.ANW_RELEASE_JUMP_HOST || "plotpix@ssh.plotpix.ai";
  const appDirectory = options.appDirectory || process.env.ANW_RELEASE_APP_DIR || "/home/plotpix-2/ai-native-writer";
  const database = options.database || process.env.ANW_RELEASE_DB || `${appDirectory}/data/writer.db`;
  const nodePath = options.nodePath || process.env.ANW_RELEASE_NODE || "/home/plotpix-2/.nvm/versions/node/v24.14.0/bin/node";
  const remoteCommand = `cd -- ${quotePosix(appDirectory)} && ANW_RELEASE_DB=${quotePosix(database)} ${quotePosix(nodePath)} -`;
  const sshArgs = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=12"];
  if (jumpHost) sshArgs.push("-J", jumpHost);
  sshArgs.push(host, remoteCommand);
  const result = spawnSync("ssh.exe", sshArgs, {
    input: buildRemoteProgram(),
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
  });

  if (result.error) throw result.error;
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.status !== 0) process.exitCode = result.status ?? 3;

  const payload = parseRemotePayload(result.stdout);
  const evaluation = evaluatePayload(payload);
  console.log(JSON.stringify({ gate: evaluation }));
  if (!evaluation.clear && process.exitCode == null) process.exitCode = evaluation.activeTotal === null ? 3 : 2;
  return { payload, evaluation, sshStatus: result.status };
}

if (require.main === module) {
  try {
    runGate();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 3;
  }
}

module.exports = {
  ACTIVE_STATUSES,
  buildRemoteProgram,
  evaluatePayload,
  parseRemotePayload,
  quotePosix,
  runGate,
};
