import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const projectRoot = resolve(import.meta.dirname, "..");
const migrationsFolder = join(projectRoot, "drizzle");
const tempRoot = mkdtempSync(join(tmpdir(), "anw-predefined-bulk-v2-"));
const baselineFolder = join(tempRoot, "baseline-migrations");
const databasePath = join(tempRoot, "writer.db");

try {
  mkdirSync(join(baselineFolder, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8"),
  );
  const baselineJournal = {
    ...journal,
    entries: journal.entries.filter((entry) => entry.idx <= 21),
  };
  writeFileSync(
    join(baselineFolder, "meta", "_journal.json"),
    `${JSON.stringify(baselineJournal, null, 2)}\n`,
    "utf8",
  );
  for (const entry of baselineJournal.entries) {
    copyFileSync(
      join(migrationsFolder, `${entry.tag}.sql`),
      join(baselineFolder, `${entry.tag}.sql`),
    );
  }

  const sqlite = new Database(databasePath);
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: baselineFolder });

  const now = Date.now();
  sqlite.prepare(
    "INSERT INTO users (id, email, role, active, created_at) VALUES (?, ?, 'admin', 1, ?)",
  ).run("bulk-user", "bulk-migration@example.com", now);
  sqlite.prepare(
    "INSERT INTO documents (id, title, orientation, owner_id, created_at, updated_at, canonical_tabs_version) VALUES (?, ?, 'portrait', ?, ?, ?, 0)",
  ).run("bulk-doc", "Bulk migration fixture", "bulk-user", now, now);
  sqlite.prepare(
    "INSERT INTO tabs (id, document_id, title, type, position, is_protected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
  ).run("plots-tab", "bulk-doc", "Microdrama Plots", "microdrama_plots", 1, now, now);
  sqlite.prepare(
    "INSERT INTO tabs (id, document_id, title, type, position, is_protected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
  ).run("predefined-tab", "bulk-doc", "Predefined Episodes", "predefined_episodes", 2, now, now);
  sqlite.prepare(`
    INSERT INTO predefined_bulk_runs (
      id, document_id, plot_tab_id, predefined_tab_id, status, model_id,
      thinking, plan_hash, total_items, completed_items, skipped_items,
      created_by, created_at, completed_at, updated_at, run_kind
    ) VALUES (?, ?, ?, ?, 'completed', ?, 0, ?, 1, 1, 0, ?, ?, ?, ?, 'generate')
  `).run(
    "legacy-bulk-run",
    "bulk-doc",
    "plots-tab",
    "predefined-tab",
    "legacy-model",
    "legacy-plan",
    "bulk-user",
    now,
    now,
    now,
  );

  migrate(db, { migrationsFolder });

  const runColumns = new Set(
    sqlite.pragma("table_info(predefined_bulk_runs)").map((column) => column.name),
  );
  for (const column of [
    "workflow_version",
    "feedback_text",
    "confirmed_episode_targets",
    "approved_by",
    "approved_at",
    "approval_metadata",
  ]) {
    assert(runColumns.has(column), `missing predefined_bulk_runs.${column}`);
  }
  const itemColumns = new Set(
    sqlite.pragma("table_info(predefined_bulk_run_items)").map((column) => column.name),
  );
  assert(itemColumns.has("revision_status"), "missing predefined_bulk_run_items.revision_status");
  assert.deepEqual(
    sqlite.prepare(`
      SELECT id, workflow_version AS workflowVersion, status, model_id AS modelId
      FROM predefined_bulk_runs WHERE id = ?
    `).get("legacy-bulk-run"),
    {
      id: "legacy-bulk-run",
      workflowVersion: 1,
      status: "completed",
      modelId: "legacy-model",
    },
    "migration 0022 must preserve historical Bulk runs and default them to workflow v1",
  );
  assert.deepEqual(sqlite.pragma("foreign_key_check"), []);
  assert.equal(sqlite.pragma("integrity_check", { simple: true }), "ok");
  sqlite.close();
  console.log("Predefined Bulk workflow-v2 disposable migration checks passed");
} finally {
  const resolvedTempRoot = resolve(tempRoot);
  const resolvedSystemTemp = resolve(tmpdir());
  assert(
    resolvedTempRoot.startsWith(`${resolvedSystemTemp}${sep}`)
      && resolvedTempRoot.includes("anw-predefined-bulk-v2-"),
    "refusing to clean an unexpected path",
  );
  rmSync(resolvedTempRoot, { recursive: true, force: true });
}
