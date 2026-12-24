// Regression: ISSUE-001 — writer lifecycle hygiene across new, in-progress, and old documents
// Found by /qa on 2026-12-24
// Report: .gstack/qa-reports/run-20261224T112547Z/qa-report-writer-document-hygiene-2026-12-24.md

import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { insertMissingCanonicalTabs } from "../src/lib/backfill-canonical-tabs";
import {
  buildCanonicalTabRows,
  CANONICAL_TAB_TYPES,
  CURRENT_CANONICAL_TABS_VERSION,
} from "../src/lib/canonical-tabs";
import { documents, tabs, users } from "../src/lib/db/schema";
import * as schema from "../src/lib/db/schema";
import {
  RECOVERY_ONLY_TAB_TYPES,
  isRecoveryOnlyTabType,
  isWriterVisibleTabType,
} from "../src/lib/feature-lifecycle";

const projectRoot = resolve(__dirname, "..");
const sqlite = new Database(":memory:");
sqlite.pragma("foreign_keys = ON");
const database = drizzle(sqlite, { schema });
migrate(database, { migrationsFolder: join(projectRoot, "drizzle") });

const now = new Date("2026-12-24T00:00:00.000Z");
database.insert(users).values({
  id: "qa-owner",
  email: "qa-owner@example.invalid",
  name: "QA Owner",
  role: "admin",
  active: true,
  createdAt: now,
}).run();

function createDocument(id: string, activeTabId: string | null = null) {
  database.insert(documents).values({
    id,
    title: id,
    ownerId: "qa-owner",
    activeTabId,
    canonicalTabsVersion: 0,
    createdAt: now,
    updatedAt: now,
  }).run();
}

function createTab(input: {
  id: string;
  documentId: string;
  title: string;
  type: string;
  content: string;
  position: number;
}) {
  database.insert(tabs).values({
    ...input,
    isProtected: true,
    createdAt: now,
    updatedAt: now,
  }).run();
}

function rowsFor(documentId: string) {
  return database.select().from(tabs).where(eq(tabs.documentId, documentId)).orderBy(tabs.position).all();
}

// Case 1: brand-new documents contain only active canonical tabs.
createDocument("qa-new");
const fresh = buildCanonicalTabRows("qa-new", now);
database.insert(tabs).values(fresh.rows).run();
database.update(documents).set({
  activeTabId: fresh.firstTabId,
  canonicalTabsVersion: CURRENT_CANONICAL_TABS_VERSION,
}).where(eq(documents.id, "qa-new")).run();

const newRows = rowsFor("qa-new");
assert.deepEqual(newRows.map((row) => row.type), [...CANONICAL_TAB_TYPES]);
assert.deepEqual(newRows.map((row) => row.position), newRows.map((_, index) => index));
assert.equal(newRows.some((row) => isRecoveryOnlyTabType(row.type)), false);
assert.equal(newRows.find((row) => row.type === "ai_studio")?.title, "Document Studio");
assert.equal(newRows[0]?.id, fresh.firstTabId);

// Case 2: in-progress documents retain content while missing active tabs are healed.
createDocument("qa-progress", "progress-plots");
createTab({ id: "progress-research", documentId: "qa-progress", title: "Original Research", type: "series_overview", content: "PROGRESS_RESEARCH", position: 0 });
createTab({ id: "progress-characters", documentId: "qa-progress", title: "Characters", type: "characters", content: "PROGRESS_CHARACTERS", position: 1 });
createTab({ id: "progress-plots", documentId: "qa-progress", title: "Microdrama Plots", type: "microdrama_plots", content: "PROGRESS_PLOTS", position: 2 });
createTab({ id: "progress-world", documentId: "qa-progress", title: "World State", type: "world_state", content: "PROGRESS_WORLD_STATE", position: 3 });
createTab({ id: "progress-custom", documentId: "qa-progress", title: "Writer Notes", type: "custom", content: "PROGRESS_CUSTOM", position: 4 });

const progressBefore = new Map(rowsFor("qa-progress").map((row) => [row.id, row.content]));
const progressHeal = database.transaction((tx) => insertMissingCanonicalTabs(tx, "qa-progress"));
assert.deepEqual(progressHeal.inserted, ["locations", "predefined_episodes", "ai_studio", "workbook", "plot_lab_decisions"]);
const progressRows = rowsFor("qa-progress");
for (const [id, content] of progressBefore) {
  assert.equal(progressRows.find((row) => row.id === id)?.content, content, `${id} content changed during heal`);
}
assert.equal(progressRows.find((row) => row.id === "progress-world")?.content, "PROGRESS_WORLD_STATE");
assert.equal(progressRows.filter((row) => isRecoveryOnlyTabType(row.type)).length, 1);
assert.equal(progressRows.filter((row) => isWriterVisibleTabType(row.type)).some((row) => row.id === "progress-world"), false);
assert.equal(database.transaction((tx) => insertMissingCanonicalTabs(tx, "qa-progress")).inserted.length, 0);

// Case 3: old documents preserve every retired row and do not duplicate legacy equivalents.
createDocument("qa-old", "old-skeleton");
createTab({ id: "old-plot", documentId: "qa-old", title: "Episode Plots", type: "episode_plot", content: "OLD_EPISODE_PLOTS", position: 0 });
createTab({ id: "old-reference", documentId: "qa-old", title: "Reference Episodes", type: "reference_episode", content: "OLD_REFERENCE_EPISODES", position: 1 });
RECOVERY_ONLY_TAB_TYPES.forEach((type, index) => {
  createTab({
    id: `old-${type}`,
    documentId: "qa-old",
    title: type,
    type,
    content: `OLD_MARKER_${type}`,
    position: index + 2,
  });
});

const oldBefore = new Map(rowsFor("qa-old").map((row) => [row.id, row.content]));
const oldHeal = database.transaction((tx) => insertMissingCanonicalTabs(tx, "qa-old"));
assert.equal(oldHeal.inserted.includes("microdrama_plots"), false);
assert.equal(oldHeal.inserted.includes("predefined_episodes"), false);
const oldRows = rowsFor("qa-old");
for (const [id, content] of oldBefore) {
  assert.equal(oldRows.find((row) => row.id === id)?.content, content, `${id} content changed during heal`);
}
const oldWriterRows = oldRows.filter((row) => isWriterVisibleTabType(row.type));
const oldAdminRecoveryRows = oldRows.filter((row) => isRecoveryOnlyTabType(row.type));
assert.equal(oldWriterRows.some((row) => RECOVERY_ONLY_TAB_TYPES.includes(row.type as never)), false);
assert.deepEqual(oldAdminRecoveryRows.map((row) => row.type).sort(), [...RECOVERY_ONLY_TAB_TYPES].sort());
assert.deepEqual(
  oldAdminRecoveryRows.map((row) => row.content).sort(),
  RECOVERY_ONLY_TAB_TYPES.map((type) => `OLD_MARKER_${type}`).sort()
);
assert.equal(database.transaction((tx) => insertMissingCanonicalTabs(tx, "qa-old")).inserted.length, 0);

sqlite.close();

console.log(JSON.stringify({
  status: "passed",
  cases: {
    newDocument: { activeTabs: newRows.length, recoveryTabs: 0 },
    inProgressDocument: { preservedRows: progressBefore.size, insertedActiveTabs: progressHeal.inserted.length, recoveryTabs: 1 },
    oldDocument: { preservedRows: oldBefore.size, writerVisibleRows: oldWriterRows.length, adminRecoveryRows: oldAdminRecoveryRows.length },
  },
}));
