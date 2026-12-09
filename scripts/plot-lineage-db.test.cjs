/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");

const db = new Database(":memory:");

try {
  db.exec(`
    create table content_text_snapshots (
      id text primary key,
      lineage_id text not null,
      snapshot_kind text not null,
      spine_revision_id text,
      source_id text,
      created_at integer not null
    );
  `);

  const insert = db.prepare(`
    insert into content_text_snapshots
      (id, lineage_id, snapshot_kind, spine_revision_id, source_id, created_at)
    values (?, ?, ?, ?, ?, ?)
  `);

  insert.run("plot-first", "plot-lineage", "first_generation", null, "plot-job", 100);
  insert.run("plot-revision", "plot-lineage", "interim_generation", null, "feedback-job", 110);
  insert.run("plot-saved", "plot-lineage", "final_saved", "spine-revision-1", "promotion-1", 120);
  insert.run("plot-export-a", "plot-lineage", "final_export", "spine-revision-1", "export-a", 130);
  insert.run("plot-export-b", "plot-lineage", "final_export", "spine-revision-1", "export-b", 140);

  const snapshots = db.prepare(`
    select * from content_text_snapshots
    where lineage_id = ?
    order by created_at asc, id asc
  `).all("plot-lineage");

  function chainFor(exportId, spineRevisionId) {
    const first = snapshots.find((snapshot) => snapshot.snapshot_kind === "first_generation");
    const saved = snapshots.findLast((snapshot) =>
      snapshot.snapshot_kind === "final_saved" && snapshot.spine_revision_id === spineRevisionId
    );
    const exported = snapshots.findLast((snapshot) =>
      snapshot.snapshot_kind === "final_export" &&
      snapshot.spine_revision_id === spineRevisionId &&
      snapshot.source_id === exportId
    );
    return {
      first,
      saved,
      exported,
      trainingReady: Boolean(first && saved && exported),
    };
  }

  const exportA = chainFor("export-a", "spine-revision-1");
  assert.equal(exportA.saved.id, "plot-saved");
  assert.equal(exportA.exported.id, "plot-export-a");
  assert.equal(exportA.trainingReady, true);

  const exportB = chainFor("export-b", "spine-revision-1");
  assert.equal(exportB.exported.id, "plot-export-b");
  assert.equal(exportB.trainingReady, true);

  const missingExport = chainFor("export-c", "spine-revision-1");
  assert.equal(missingExport.saved.id, "plot-saved");
  assert.equal(missingExport.exported, undefined);
  assert.equal(missingExport.trainingReady, false);

  const wrongRevision = chainFor("export-a", "spine-revision-2");
  assert.equal(wrongRevision.saved, undefined);
  assert.equal(wrongRevision.exported, undefined);
  assert.equal(wrongRevision.trainingReady, false);
} finally {
  db.close();
}

console.log("Plot Lab metadata lineage database test passed");
