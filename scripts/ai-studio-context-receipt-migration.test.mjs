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
const tempRoot = mkdtempSync(join(tmpdir(), "anw-ai-studio-receipt-"));
const baselineFolder = join(tempRoot, "baseline-migrations");
const databasePath = join(tempRoot, "writer.db");

try {
  mkdirSync(join(baselineFolder, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8"));
  const baselineJournal = {
    ...journal,
    entries: journal.entries.filter((entry) => entry.idx <= 22),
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
  ).run("studio-user", "studio-migration@example.com", now);
  sqlite.prepare(
    "INSERT INTO documents (id, title, orientation, owner_id, created_at, updated_at, canonical_tabs_version) VALUES (?, ?, 'portrait', ?, ?, ?, 0)",
  ).run("studio-doc", "Studio migration fixture", "studio-user", now, now);
  sqlite.prepare(
    "INSERT INTO ai_chat_history (id, document_id, entry_type, role, content, mode, created_at) VALUES (?, ?, 'message', 'assistant', ?, 'studio', ?)",
  ).run("legacy-message", "studio-doc", "Existing answer", now);

  migrate(db, { migrationsFolder });

  const columns = new Set(sqlite.pragma("table_info(ai_chat_history)").map((column) => column.name));
  assert(columns.has("metadata"), "missing ai_chat_history.metadata");
  assert.equal(
    sqlite.prepare("SELECT metadata FROM ai_chat_history WHERE id = ?").get("legacy-message").metadata,
    null,
    "migration 0023 must preserve existing messages with null metadata",
  );
  const receipt = JSON.stringify({ sources: [{ title: "Characters" }] });
  sqlite.prepare("UPDATE ai_chat_history SET metadata = ? WHERE id = ?").run(receipt, "legacy-message");
  assert.equal(
    sqlite.prepare("SELECT metadata FROM ai_chat_history WHERE id = ?").get("legacy-message").metadata,
    receipt,
    "context receipt metadata must round-trip byte-for-byte",
  );
  assert.deepEqual(sqlite.pragma("foreign_key_check"), []);
  assert.equal(sqlite.pragma("integrity_check", { simple: true }), "ok");
  sqlite.close();
  console.log("AI Studio context-receipt disposable migration checks passed");
} finally {
  const resolvedTempRoot = resolve(tempRoot);
  const resolvedSystemTemp = resolve(tmpdir());
  assert(
    resolvedTempRoot.startsWith(`${resolvedSystemTemp}${sep}`)
      && resolvedTempRoot.includes("anw-ai-studio-receipt-"),
    "refusing to clean an unexpected path",
  );
  rmSync(resolvedTempRoot, { recursive: true, force: true });
}
