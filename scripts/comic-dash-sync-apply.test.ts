import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";

const temporaryRoot = join(process.cwd(), ".tmp", `comic-dash-sync-apply-${process.pid}`);
mkdirSync(temporaryRoot, { recursive: true });
process.on("exit", () => {
  try { rmSync(temporaryRoot, { recursive: true, force: true }); } catch { /* SQLite may still be closing on Windows. */ }
});
const databasePath = join(temporaryRoot, "writer.db");
Object.assign(process.env, {
  DATABASE_PATH: databasePath,
  NODE_ENV: "test",
  GCS_BUCKET: "",
  COMIC_DASH_WRITER_SYNC_BASE_URL: "https://comic-dash.example.test",
});

async function main() {
const { getDb } = await import("../src/lib/db/index");
const schema = await import("../src/lib/db/schema");
const { syncHash } = await import("../src/lib/comic-dash-sync/canonical-json");
const { ingestComicDashPackage } = await import("../src/lib/comic-dash-sync/ingestion");
const { applySyncReview, getSyncReview, undoSyncReview, updateSyncDecision } = await import("../src/lib/comic-dash-sync/review-service");
const { cleanupExpiredComicDashCredentials } = await import("../src/lib/comic-dash-sync/credential-store");
const { parseWriterDocument } = await import("../src/lib/comic-dash-sync/sections");
const { getComicDashImportStatus } = await import("../src/lib/comic-dash-sync/client");
const { buildExport } = await import("../src/lib/export/writer-export");
const { projectReleasedEpisodesFromExport } = await import("../src/lib/export/released-export");
const { parsePredefinedProductionFacts } = await import("../src/lib/export/tiptap-parser");
const { tiptapJsonToTagged } = await import("../src/lib/ai/context-engine");
type ComicDashSyncPackage = import("../src/lib/comic-dash-sync/types").ComicDashSyncPackage;

const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: { exportId: "export_status", writerSectionUid: "anwsec_status", status: "not_imported", importedAt: null } }), { status: 200 });
assert.equal((await getComicDashImportStatus({ exportId: "export_status", writerSectionUid: "anwsec_status" })).status, "not_imported");
globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: { exportId: "wrong_export", writerSectionUid: "anwsec_status", status: "not_imported", importedAt: null } }), { status: 200 });
await assert.rejects(getComicDashImportStatus({ exportId: "export_status", writerSectionUid: "anwsec_status" }), /invalid/i);
globalThis.fetch = async () => new Response(JSON.stringify({ success: false, error: { code: "UPSTREAM_FAILURE" } }), { status: 503 });
await assert.rejects(getComicDashImportStatus({ exportId: "export_status", writerSectionUid: "anwsec_status" }), /HTTP 503|UPSTREAM_FAILURE/);
globalThis.fetch = originalFetch;

const database = getDb();
const now = new Date();
await database.insert(schema.users).values({ id: "sync-owner", email: "sync-owner@example.test", name: "Sync Owner", createdAt: now });

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function episodeContent(uid: string, visual: string): string {
  return JSON.stringify({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 3, anwSectionUid: uid }, content: [{ type: "text", text: "Episode 1: The Door" }] },
      paragraph("Seq 1 — Warehouse | night | Mira"),
      paragraph("(Drama: Mira has one chance to open the sealed room.)"),
      paragraph(`(Visual: ${visual})`),
      paragraph("(Intention: Mira wants to enter before the guard returns.)"),
      paragraph('MIRA: "Who is there?"'),
    ],
  });
}

async function seedDocument(documentId: string, uid: string) {
  const content = episodeContent(uid, "Mira raises the key.");
  await database.insert(schema.documents).values({ id: documentId, title: "Sync fixture", ownerId: "sync-owner", createdAt: now, updatedAt: now });
  await database.insert(schema.tabs).values([
    { id: `${documentId}-episodes`, documentId, title: "Predefined Episodes", type: "predefined_episodes", content, position: 0, isProtected: true, createdAt: now, updatedAt: now },
    { id: `${documentId}-characters`, documentId, title: "Characters", type: "characters", content: JSON.stringify({ type: "doc", content: [] }), position: 1, isProtected: true, createdAt: now, updatedAt: now },
    { id: `${documentId}-locations`, documentId, title: "Locations", type: "locations", content: JSON.stringify({ type: "doc", content: [] }), position: 2, isProtected: true, createdAt: now, updatedAt: now },
  ]);
  return content;
}

function packageFor(input: { documentId: string; syncId: string; uid: string; baselineHash: string; importBatchId: string }): ComicDashSyncPackage {
  const baselineBlocks = [
    { sourceBlockId: "seq_1", sourceSequenceId: "seq_1", order: 0, type: "scene_heading" as const, text: "Warehouse | night | Mira", speakerKey: null, speakerName: null, delivery: null },
    { sourceBlockId: "visual_1", sourceSequenceId: "seq_1", order: 1, type: "action" as const, text: "Mira raises the key.", speakerKey: null, speakerName: null, delivery: null },
    { sourceBlockId: "dialogue_1", sourceSequenceId: "seq_1", order: 2, type: "dialogue" as const, text: "Who is there?", speakerKey: "mira", speakerName: "MIRA", delivery: null },
  ];
  const pkg: ComicDashSyncPackage = {
    schema: "comic_dash.writer_sync",
    version: 1,
    sync: { id: input.syncId, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(), packageHash: "" },
    source: { scriptId: `local_story_${input.documentId}`, revision: `sha256:${"1".repeat(64)}`, updatedAt: now.toISOString() },
    target: { writerDocumentId: input.documentId },
    content: {
      predefinedEpisodes: [{
        sourceEpisodeId: "episode_1",
        order: 0,
        episodeNumber: 1,
        title: "The Door",
        description: "Audit-only source description.",
        cliffhanger: "",
        writingBlocks: baselineBlocks.map((block) => block.sourceBlockId === "visual_1" ? { ...block, text: "Mira lowers the key." } : block),
        derivationContext: {
          pipelineKey: "writer_episode_to_comic_dash",
          promptTemplateKey: "episode_writing_blocks",
          promptVersion: "v1",
          transformationGoal: "Preserve the Writer story in editable blocks.",
          generatedAt: now.toISOString(),
          sourceContext: { writerEpisodeText: "fixture", characterCanon: [], locationCanon: [], additionalInstructions: [] },
          generatedBaselineWritingBlocks: baselineBlocks,
        },
        writerSourceRef: {
          writerSectionUid: input.uid,
          writerItemNumber: 1,
          writerItemNameAtImport: "The Door",
          writerBaselineHash: input.baselineHash,
          importBatchId: input.importBatchId,
          importedAt: now.toISOString(),
        },
        currentContentHash: "2".repeat(64),
      }],
      characters: [],
      locations: [],
    },
    tombstones: [],
    warnings: [],
  };
  const syncWithoutHash = { id: pkg.sync.id, createdAt: pkg.sync.createdAt, expiresAt: pkg.sync.expiresAt };
  pkg.sync.packageHash = syncHash({ ...pkg, sync: syncWithoutHash });
  return pkg;
}

async function prepareReview(documentId: string, uid: string, syncId: string) {
  const content = await seedDocument(documentId, uid);
  const section = parseWriterDocument(content, "predefined_episode").sections[0];
  const importBatchId = `fixture_batch_${documentId}`;
  await database.insert(schema.handoffExports).values({
    id: importBatchId,
    documentId,
    createdBy: "sync-owner",
    exportJson: "{}",
    createdAt: now,
    expiresAt: new Date(now.getTime() + 4 * 60 * 60 * 1000),
  });
  await database.insert(schema.comicDashEpisodeBindings).values({
    id: `binding_${syncId}`,
    documentId,
    writerSectionUid: uid,
    episodeNumber: 1,
    importBatchId,
    writerBaselineHash: section.hash,
    writerMirrorHash: section.hash,
    createdAt: now,
    updatedAt: now,
  });
  const session = await ingestComicDashPackage({
    documentId,
    userId: "sync-owner",
    pkg: packageFor({ documentId, syncId, uid, baselineHash: section.hash, importBatchId }),
  });
  const deltas = await database.query.comicDashSyncDeltas.findMany({ where: eq(schema.comicDashSyncDeltas.sessionId, session.id) });
  assert.equal(deltas.length, 1);
  assert.equal(deltas[0].deltaKind, "update");
  updateSyncDecision({
    documentId,
    sessionId: session.id,
    deltaId: deltas[0].id,
    expectedRevision: 0,
    decision: "approved",
    userId: "sync-owner",
  });
  return { content, sessionId: session.id };
}

await database.insert(schema.documents).values({ id: "sync-export-doc", title: "Export fixture", ownerId: "sync-owner", createdAt: now, updatedAt: now });
await database.insert(schema.tabs).values([
  { id: "sync-export-overview", documentId: "sync-export-doc", title: "Original Research", type: "series_overview", content: JSON.stringify({ type: "doc", content: [paragraph("Summary: A locksmith enters a sealed warehouse.")] }), position: 0, isProtected: true, createdAt: now, updatedAt: now },
  { id: "sync-export-characters", documentId: "sync-export-doc", title: "Characters", type: "characters", content: JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Mira" }] }, paragraph("A guarded locksmith.")] }), position: 1, isProtected: true, createdAt: now, updatedAt: now },
  { id: "sync-export-locations", documentId: "sync-export-doc", title: "Locations", type: "locations", content: JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Warehouse" }] }, paragraph("A sealed industrial warehouse.")] }), position: 2, isProtected: true, createdAt: now, updatedAt: now },
  { id: "sync-export-episodes", documentId: "sync-export-doc", title: "Predefined Episodes", type: "predefined_episodes", content: episodeContent("", "Mira raises the key.").replace(',"anwSectionUid":""', ""), position: 3, isProtected: true, createdAt: now, updatedAt: now },
  { id: "sync-export-plots", documentId: "sync-export-doc", title: "Microdrama Plots", type: "microdrama_plots", content: JSON.stringify({ type: "doc", content: [] }), position: 4, isProtected: true, createdAt: now, updatedAt: now },
]);
const exportResult = await buildExport("sync-export-doc", "Export fixture", "sync-owner", "https://writer.example.test");
assert.equal(exportResult.export.version, 4);
assert.equal(exportResult.export.predefinedEpisodes.items.length, 1);
assert.equal(exportResult.export.storyContext.characters.items.length, 1);
assert.equal(exportResult.export.storyContext.locations.items.length, 1);
assert.match(exportResult.export.predefinedEpisodes.items[0].writerSectionUid, /^anwsec_/);
assert.match(exportResult.export.storyContext.characters.items[0].writerSectionUid, /^anwchar_/);
assert.match(exportResult.export.storyContext.locations.items[0].writerSectionUid, /^anwloc_/);
assert.equal((await database.query.documentVersions.findMany({ where: eq(schema.documentVersions.documentId, "sync-export-doc") })).length, 3);
await assert.rejects(
  buildExport("sync-export-doc", "Export fixture", "sync-owner", "https://writer.example.test"),
  /already handed to Comic Dash/
);
const exportedEpisodesTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-export-episodes") });
const expandedContent = JSON.parse(exportedEpisodesTab?.content ?? "{}") as { content?: unknown[] };
expandedContent.content = [
  ...(expandedContent.content ?? []),
  { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Episode 2: The Key" }] },
  paragraph("Seq 1 — Alley | night | Mira"),
  paragraph("(Visual: Mira carries the key into the alley.)"),
];
await database.update(schema.tabs).set({ content: JSON.stringify(expandedContent), updatedAt: new Date() })
  .where(eq(schema.tabs.id, "sync-export-episodes"));
const secondExport = await buildExport(
  "sync-export-doc",
  "Export fixture",
  "sync-owner",
  "https://writer.example.test",
  { episodeRange: { from: 2, to: 2 } }
);
assert.deepEqual(secondExport.export.predefinedEpisodes.items.map((item) => item.writerItemNumber), [2]);
assert.equal((await database.query.comicDashEpisodeBindings.findMany({
  where: eq(schema.comicDashEpisodeBindings.documentId, "sync-export-doc"),
})).length, 2);
const twiceExportedEpisodesTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-export-episodes") });
const combinedExport = {
  ...exportResult.export,
  predefinedEpisodes: {
    ...exportResult.export.predefinedEpisodes,
    contentJson: twiceExportedEpisodesTab?.content ?? null,
    contentTagged: tiptapJsonToTagged(twiceExportedEpisodesTab?.content ?? null),
    productionFacts: parsePredefinedProductionFacts(twiceExportedEpisodesTab?.content ?? null),
    items: [...exportResult.export.predefinedEpisodes.items, ...secondExport.export.predefinedEpisodes.items],
  },
  episodeRange: {
    from: 1,
    to: 2,
    availableEpisodes: 2,
    selectedEpisodes: 2,
    selectedEpisodeDetails: [{ episodeNumber: 1, title: "The Door" }, { episodeNumber: 2, title: "The Key" }],
  },
};
const projectedAfterRelease = projectReleasedEpisodesFromExport(combinedExport, [{ writerSectionUid: exportResult.export.predefinedEpisodes.items[0].writerSectionUid }]);
assert.deepEqual(projectedAfterRelease?.predefinedEpisodes.items.map((item) => item.writerItemNumber), [2]);
assert.equal(projectedAfterRelease?.episodeRange?.selectedEpisodes, 1);
assert.doesNotMatch(projectedAfterRelease?.predefinedEpisodes.contentTagged ?? "", /Episode 1/i);
assert.match(projectedAfterRelease?.predefinedEpisodes.contentTagged ?? "", /Episode 2/i);
assert.equal(projectReleasedEpisodesFromExport(exportResult.export, [{ writerSectionUid: exportResult.export.predefinedEpisodes.items[0].writerSectionUid }]), null);
const releasedUid = exportResult.export.predefinedEpisodes.items[0].writerSectionUid;
const releasedBinding = await database.query.comicDashEpisodeBindings.findFirst({ where: and(
  eq(schema.comicDashEpisodeBindings.documentId, "sync-export-doc"),
  eq(schema.comicDashEpisodeBindings.writerSectionUid, releasedUid)
) });
assert.ok(releasedBinding);
await database.insert(schema.comicDashExportEpisodeReleases).values({
  id: "cdrelease_test",
  documentId: "sync-export-doc",
  exportId: exportResult.exportId,
  writerSectionUid: releasedUid,
  episodeNumber: 1,
  upstreamStatus: "not_imported",
  upstreamCheckedAt: now,
  confirmedBy: "sync-owner",
  releasedAt: now,
});
await database.delete(schema.comicDashEpisodeBindings).where(eq(schema.comicDashEpisodeBindings.id, releasedBinding!.id));
const reExportedEpisode = await buildExport("sync-export-doc", "Export fixture", "sync-owner", "https://writer.example.test", { episodeRange: { from: 1, to: 1 } });
assert.notEqual(reExportedEpisode.exportId, exportResult.exportId);
assert.deepEqual(reExportedEpisode.export.predefinedEpisodes.items.map((item) => item.writerItemNumber), [1]);
const duplicateEpisodeContent = JSON.parse(twiceExportedEpisodesTab?.content ?? "{}") as { content?: unknown[] };
duplicateEpisodeContent.content = [
  ...(duplicateEpisodeContent.content ?? []),
  { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Episode 2: Duplicate Number" }] },
  paragraph("Seq 1 — Roof | night | Mira"),
  paragraph("(Visual: Mira reaches the roof.)"),
];
await database.update(schema.tabs).set({ content: JSON.stringify(duplicateEpisodeContent), updatedAt: new Date() })
  .where(eq(schema.tabs.id, "sync-export-episodes"));
await assert.rejects(
  buildExport(
    "sync-export-doc",
    "Export fixture",
    "sync-owner",
    "https://writer.example.test",
    { episodeRange: { from: 2, to: 2 } }
  ),
  /Episode numbers must be unique across the Writer document/
);

const unboundContent = await seedDocument("sync-doc-unbound", "anwsec_unbound");
const unboundSection = parseWriterDocument(unboundContent, "predefined_episode").sections[0];
await assert.rejects(
  ingestComicDashPackage({
    documentId: "sync-doc-unbound",
    userId: "sync-owner",
    pkg: packageFor({
      documentId: "sync-doc-unbound",
      syncId: "sync_unbound",
      uid: "anwsec_unbound",
      baselineHash: unboundSection.hash,
      importBatchId: "missing_batch",
    }),
  }),
  /UNBOUND_EPISODE/
);

await database.insert(schema.comicDashSyncRedemptions).values({
  id: "expired_credential",
  documentId: "sync-export-doc",
  comicDashSyncId: "expired_sync",
  idempotencyKey: "expired_idempotency",
  encryptedSyncCode: "ciphertext",
  revisionCredentialExpiresAt: new Date(now.getTime() - 1_000),
  status: "redeemed",
  createdAt: now,
  updatedAt: now,
});
assert.equal(await cleanupExpiredComicDashCredentials(now), 1);
assert.equal((await database.query.comicDashSyncRedemptions.findFirst({
  where: eq(schema.comicDashSyncRedemptions.id, "expired_credential"),
}))?.encryptedSyncCode, null);

const successful = await prepareReview("sync-doc-success", "anwsec_success", "sync_success");
  const alignedReview = await getSyncReview("sync-doc-success", successful.sessionId);
  assert.equal(alignedReview?.deltas[0]?.writerLocallyDiverged, false);
  const applied = await applySyncReview({ documentId: "sync-doc-success", sessionId: successful.sessionId, expectedRevision: 1, userId: "sync-owner" });
  assert.equal(applied.replayed, false);
  const appliedTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-success-episodes") });
  assert.match(appliedTab?.content ?? "", /\(Visual: Mira lowers the key\.\)/);
  assert.match(appliedTab?.content ?? "", /\(Drama: Mira has one chance to open the sealed room\.\)/);
  assert.match(appliedTab?.content ?? "", /\(Intention: Mira wants to enter before the guard returns\.\)/);
  assert.equal((await database.query.documentVersions.findMany({ where: eq(schema.documentVersions.documentId, "sync-doc-success") })).length, 2);
  assert.equal((await database.query.contentTextSnapshots.findMany({ where: eq(schema.contentTextSnapshots.documentId, "sync-doc-success") })).length, 2);
  assert.equal((await database.query.comicDashSyncApplyReceipts.findMany({ where: eq(schema.comicDashSyncApplyReceipts.sessionId, successful.sessionId) })).length, 1);
  const appliedBinding = await database.query.comicDashEpisodeBindings.findFirst({
    where: and(
      eq(schema.comicDashEpisodeBindings.documentId, "sync-doc-success"),
      eq(schema.comicDashEpisodeBindings.writerSectionUid, "anwsec_success")
    ),
  });
  assert.equal(appliedBinding?.comicDashContentHash, "2".repeat(64));
  assert.ok(appliedBinding?.lastSyncedAt);
  assert.equal(appliedBinding?.locallyDivergedAt, null);
  const replay = await applySyncReview({ documentId: "sync-doc-success", sessionId: successful.sessionId, expectedRevision: 1, userId: "sync-owner" });
  assert.equal(replay.replayed, true);

  const undone = undoSyncReview({ documentId: "sync-doc-success", sessionId: successful.sessionId, userId: "sync-owner" });
  assert.equal(undone.replayed, false);
  const restoredTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-success-episodes") });
  assert.equal(restoredTab?.content, successful.content);
  const undoneBinding = await database.query.comicDashEpisodeBindings.findFirst({
    where: and(
      eq(schema.comicDashEpisodeBindings.documentId, "sync-doc-success"),
      eq(schema.comicDashEpisodeBindings.writerSectionUid, "anwsec_success")
    ),
  });
  assert.equal(undoneBinding?.comicDashContentHash, "2".repeat(64));
  assert.ok(undoneBinding?.locallyDivergedAt);
  assert.equal((await database.query.documentVersions.findMany({ where: eq(schema.documentVersions.documentId, "sync-doc-success") })).length, 3);
  const undoReplay = undoSyncReview({ documentId: "sync-doc-success", sessionId: successful.sessionId, userId: "sync-owner" });
  assert.equal(undoReplay.replayed, true);

  const locallyDiverged = await prepareReview("sync-doc-local-divergence", "anwsec_local_divergence", "sync_local_divergence");
  const locallyDivergedTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-local-divergence-episodes") });
  await database.update(schema.tabs).set({
    content: (locallyDivergedTab?.content ?? "").replace("Mira raises the key.", "Mira pockets the key before sync."),
    updatedAt: new Date(),
  }).where(eq(schema.tabs.id, "sync-doc-local-divergence-episodes"));
  const divergedReview = await getSyncReview("sync-doc-local-divergence", locallyDiverged.sessionId);
  assert.equal(divergedReview?.deltas[0]?.writerLocallyDiverged, true);

  const blocked = await prepareReview("sync-doc-undo-blocked", "anwsec_undo_blocked", "sync_undo_blocked");
  await applySyncReview({ documentId: "sync-doc-undo-blocked", sessionId: blocked.sessionId, expectedRevision: 1, userId: "sync-owner" });
  const blockedTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-undo-blocked-episodes") });
  const laterEdit = (blockedTab?.content ?? "").replace("Mira lowers the key.", "Mira pockets the key after syncing.");
  await database.update(schema.tabs).set({ content: laterEdit, updatedAt: new Date() }).where(eq(schema.tabs.id, "sync-doc-undo-blocked-episodes"));
  assert.throws(
    () => undoSyncReview({ documentId: "sync-doc-undo-blocked", sessionId: blocked.sessionId, userId: "sync-owner" }),
    /WRITER_CHANGED_AFTER_SYNC/
  );
  const stillEdited = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-undo-blocked-episodes") });
  assert.equal(stillEdited?.content, laterEdit);

  const failing = await prepareReview("sync-doc-rollback", "anwsec_rollback", "sync_rollback");
  const raw = new Database(databasePath);
  raw.exec("CREATE TRIGGER fail_comic_dash_lineage BEFORE INSERT ON content_text_snapshots BEGIN SELECT RAISE(ABORT, 'forced lineage failure'); END;");
  raw.close();
  await assert.rejects(
    applySyncReview({ documentId: "sync-doc-rollback", sessionId: failing.sessionId, expectedRevision: 1, userId: "sync-owner" }),
    /forced lineage failure/
  );
  const rolledBackTab = await database.query.tabs.findFirst({ where: eq(schema.tabs.id, "sync-doc-rollback-episodes") });
  assert.equal(rolledBackTab?.content, failing.content);
  assert.equal((await database.query.documentVersions.findMany({ where: eq(schema.documentVersions.documentId, "sync-doc-rollback") })).length, 0);
  assert.equal((await database.query.comicDashSyncApplyReceipts.findMany({ where: eq(schema.comicDashSyncApplyReceipts.sessionId, failing.sessionId) })).length, 0);
  const rolledBackSession = await database.query.comicDashSyncSessions.findFirst({
    where: and(eq(schema.comicDashSyncSessions.id, failing.sessionId), eq(schema.comicDashSyncSessions.documentId, "sync-doc-rollback")),
  });
  assert.equal(rolledBackSession?.status, "review");
console.log("Comic Dash reverse-sync apply transaction tests passed.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
