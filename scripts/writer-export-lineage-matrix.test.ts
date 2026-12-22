import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const projectRoot = resolve(__dirname, "..");

function seed(databasePath: string): void {
  const sqlite = new Database(databasePath);
  try {
    migrate(drizzle(sqlite), { migrationsFolder: join(projectRoot, "drizzle") });
    const now = Date.now();
    sqlite.prepare("insert into users (id, email, role, active, plot_lab_access, created_at) values (?, ?, 'admin', 1, 1, ?)").run("matrix-user", "matrix@example.com", now);
    sqlite.prepare("insert into documents (id, title, orientation, owner_id, created_at, updated_at, canonical_tabs_version) values ('matrix-doc', 'Matrix', 'portrait', ?, ?, ?, 0)").run("matrix-user", now, now);
    const tab = sqlite.prepare("insert into tabs (id, document_id, title, type, content, position, is_protected, created_at, updated_at) values (?, 'matrix-doc', ?, ?, ?, ?, 1, ?, ?)");
    tab.run("matrix-overview", "Original Research", "series_overview", JSON.stringify({ type: "doc", content: [] }), 0, now, now);
    tab.run("matrix-characters", "Characters", "characters", JSON.stringify({ type: "doc", content: [] }), 1, now, now);
    tab.run("matrix-plots", "Microdrama Plots", "microdrama_plots", JSON.stringify({ type: "doc", content: [] }), 2, now, now);
    tab.run("matrix-predefined", "Predefined Episodes", "predefined_episodes", JSON.stringify({ type: "doc", content: [] }), 3, now, now);
  } finally {
    sqlite.close();
  }
}

async function child(): Promise<void> {
  const { and, eq } = await import("drizzle-orm");
  const { db } = await import("../src/lib/db/index");
  const { contentExportEvents, contentTextSnapshots, generationRuns, storySpineRevisions, tabs } = await import("../src/lib/db/schema");
  const { captureTextSnapshot, createOrReuseGenerationRun } = await import("../src/lib/lineage/content-lineage");
  const { buildExport } = await import("../src/lib/export/writer-export");

  const cases = [
    { episode: 2, kind: "exact", plot: "Mara chooses to reveal the ledger, forcing the family to respond." },
    { episode: 3, kind: "recover", plot: "Mara follows the forged signature to the locked archive." },
    { episode: 4, kind: "mismatch", plot: "Mara confronts the accountant before he can destroy the proof." },
    { episode: 6, kind: "revision_only", plot: "Mara decodes the final transfer using the archived signature." },
    { episode: 7, kind: "spine_only", plot: "Mara sets a trap for the person collecting the forged payments." },
    { episode: 9, kind: "stale_attr", plot: "Mara exposes the forged-payment collector at the public hearing." },
    { episode: 10, kind: "content_match", plot: "Mara forces the collector to identify the official who ordered the payments." },
    { episode: 11, kind: "generation_only", plot: "Mara follows the official's order to the final beneficiary." },
  ] as const;
  const identities = new Map<number, { generationRunId: string; spineId: string; spineRevisionId: string }>();

  for (const item of cases) {
    const generated = await createOrReuseGenerationRun({
      documentId: "matrix-doc",
      createdBy: "matrix-user",
      labRunId: `matrix-run-${item.episode}`,
      targetPlotText: item.plot,
      targetPlotSectionUid: `matrix-plot-${item.episode}`,
      targetEpisodeNumber: item.episode,
      targetTitle: `Episode ${item.episode}`,
      selectedContext: { fixture: true },
      modelId: "fixture-model",
      promptMode: "predef_lab_draft",
    });
    assert.ok(generated.spineId && generated.spineRevisionId);
    identities.set(item.episode, generated as { generationRunId: string; spineId: string; spineRevisionId: string });
    await captureTextSnapshot({
      documentId: "matrix-doc", tabId: "matrix-plots", artifactType: "plot_lab_plot", sourceSurface: "plot_lab",
      snapshotKind: "first_generation", createdBy: "matrix-user", textRaw: `Initial ${item.plot}`,
      episodeNumber: item.episode, episodeTitle: `Episode ${item.episode}`, sectionUid: `matrix-plot-${item.episode}`,
      spineId: generated.spineId, spineRevisionId: generated.spineRevisionId, generationRunId: generated.generationRunId,
      labRunId: `matrix-plot-first-${item.episode}`, matchConfidence: "high", matchReason: "fixture_first_generation",
    });
    if (item.kind !== "mismatch") {
      await captureTextSnapshot({
        documentId: "matrix-doc", tabId: "matrix-plots", artifactType: "plot_lab_plot", sourceSurface: "plot_lab",
        snapshotKind: "final_saved", createdBy: "matrix-user", textRaw: item.plot,
        episodeNumber: item.episode, episodeTitle: `Episode ${item.episode}`, sectionUid: `matrix-plot-${item.episode}`,
        spineId: generated.spineId, spineRevisionId: generated.spineRevisionId, generationRunId: generated.generationRunId,
        matchConfidence: "high", matchReason: "fixture_writer_accepted", metadata: { finalAcceptance: true },
      });
    }
    await captureTextSnapshot({
      documentId: "matrix-doc", tabId: "matrix-predefined", artifactType: "predefined_episode", sourceSurface: "predefined_lab",
      snapshotKind: "first_generation", createdBy: "matrix-user", textRaw: item.kind === "content_match"
        ? `Episode ${item.episode}\nFinal script for ${item.plot}`
        : `Episode ${item.episode}\nDraft script for ${item.plot}`,
      episodeNumber: item.episode, episodeTitle: `Episode ${item.episode}`, sectionUid: `matrix-script-${item.episode}`,
      spineId: generated.spineId, spineRevisionId: generated.spineRevisionId, generationRunId: generated.generationRunId,
      labRunId: generated.generationRunId, matchConfidence: "high", matchReason: "fixture_predefined_first",
    });
  }

  for (const item of cases.filter((value) => ["recover", "mismatch"].includes(value.kind))) {
    const identity = identities.get(item.episode)!;
    const correct = await db.select().from(storySpineRevisions).where(eq(storySpineRevisions.id, identity.spineRevisionId)).limit(1);
    const staleId = randomUUID();
    await db.insert(storySpineRevisions).values({ ...correct[0], id: staleId, episodeNumber: item.episode + 6, episodeTitle: `Episode ${item.episode + 6}`, createdAt: new Date() });
    await db.update(generationRuns).set({ spineRevisionId: staleId }).where(eq(generationRuns.id, identity.generationRunId));
  }

  const headings = [...cases.map((item) => {
    const identity = identities.get(item.episode)!;
    const attrs = item.kind === "revision_only"
      ? { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwSpineRevisionId: identity.spineRevisionId }
      : item.kind === "spine_only"
        ? { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwSpineId: identity.spineId }
        : item.kind === "stale_attr"
          ? { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwSpineId: identity.spineId, anwSpineRevisionId: "deleted-revision-id" }
          : item.kind === "content_match"
            ? { level: 3, anwSectionUid: `matrix-script-${item.episode}` }
            : item.kind === "generation_only"
              ? { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwGenerationRunId: identity.generationRunId }
              : item.kind === "recover" || item.kind === "mismatch"
                ? { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwSpineId: identity.spineId, anwGenerationRunId: identity.generationRunId }
              : { level: 3, anwSectionUid: `matrix-script-${item.episode}`, anwSpineId: identity.spineId, anwSpineRevisionId: identity.spineRevisionId, anwGenerationRunId: identity.generationRunId };
    return [
      { type: "heading", attrs, content: [{ type: "text", text: `Episode ${item.episode}` }] },
      { type: "paragraph", content: [{ type: "text", text: item.kind === "spine_only" ? "A completely rewritten script whose text cannot recover generation identity." : `Final script for ${item.plot}` }] },
    ];
  }), [
    { type: "heading", attrs: { level: 3, anwSectionUid: "matrix-script-5" }, content: [{ type: "text", text: "Episode 5" }] },
    { type: "paragraph", content: [{ type: "text", text: "Final script with no Plot lineage." }] },
  ], [
    { type: "heading", attrs: { level: 3, anwSectionUid: "matrix-script-8" }, content: [{ type: "text", text: "Episode 8" }] },
  ]].flat();
  await db.update(tabs).set({ content: JSON.stringify({ type: "doc", content: headings }) }).where(eq(tabs.id, "matrix-predefined"));

  const exported = await buildExport("matrix-doc", "Matrix", "matrix-user", "http://localhost:3000", { episodeRange: { from: 2, to: 11 } });
  const predefinedFinals = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.documentId, "matrix-doc"), eq(contentTextSnapshots.artifactType, "predefined_episode"), eq(contentTextSnapshots.snapshotKind, "final_export"), eq(contentTextSnapshots.sourceId, exported.exportId)));
  const plotFinals = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.documentId, "matrix-doc"), eq(contentTextSnapshots.artifactType, "plot_lab_plot"), eq(contentTextSnapshots.snapshotKind, "final_export"), eq(contentTextSnapshots.sourceId, exported.exportId)));
  const events = await db.select().from(contentExportEvents).where(eq(contentExportEvents.exportId, exported.exportId));

  assert.equal(exported.export.episodeRange?.selectedEpisodes, 10, "the requested range must include every episode heading, including an empty section");
  assert.equal(predefinedFinals.length, 9, "non-empty Predefined episodes must export even when Plot lineage is incomplete");
  assert.equal(events.length, 9, "each non-empty exported Predefined episode must have an export event");
  assert.deepEqual(plotFinals.map((row) => row.episodeNumber).sort((a, b) => (a ?? 0) - (b ?? 0)), [2, 3, 6, 7, 9, 10, 11], "every resolvable Plot identity path should create a Plot final");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 2)?.matchReason, "writer_export_exact_spine_revision");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 3)?.matchReason, "writer_export_recovered_accepted_spine_revision");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 6)?.matchReason, "writer_export_exact_spine_revision", "a valid revision ID must recover its spine without other attributes");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 7)?.matchReason, "writer_export_recovered_accepted_spine_revision", "a spine-only export must recover the accepted revision for that episode");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 9)?.matchReason, "writer_export_recovered_accepted_spine_revision", "a stale heading revision must be cleared and recovered without blocking export");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 10)?.matchReason, "writer_export_exact_spine_revision", "content similarity must recover the generated identity before Plot matching");
  assert.equal(plotFinals.find((row) => row.episodeNumber === 11)?.matchReason, "writer_export_exact_spine_revision", "a generation-run-only heading must rehydrate both spine IDs");
  assert.equal(plotFinals.some((row) => row.episodeNumber === 4), false, "episode-mismatched revision without an accepted fallback must be rejected");
  assert.equal(plotFinals.some((row) => row.episodeNumber === 5), false, "missing Plot lineage must be reported without fabricating a Plot final");
  assert.equal(predefinedFinals.some((row) => row.episodeNumber === 8), false, "an empty episode section must not create a text snapshot or export event");
  const recoveredEvent = events.find((row) => row.episodeNumber === 3);
  assert.equal(recoveredEvent?.spineRevisionId, identities.get(3)?.spineRevisionId, "recovered identity must propagate to the export event");
  assert.ok([...predefinedFinals, ...plotFinals].every((row) => row.createdAt.getTime() === events[0].createdAt.getTime()), "one export must use one capture timestamp");

  const repeated = await buildExport("matrix-doc", "Matrix", "matrix-user", "http://localhost:3000", { episodeRange: { from: 2, to: 11 } });
  const repeatedPredefined = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.documentId, "matrix-doc"), eq(contentTextSnapshots.artifactType, "predefined_episode"), eq(contentTextSnapshots.snapshotKind, "final_export"), eq(contentTextSnapshots.sourceId, repeated.exportId)));
  const repeatedEvents = await db.select().from(contentExportEvents).where(eq(contentExportEvents.exportId, repeated.exportId));
  assert.equal(repeatedPredefined.length, 9, "an unchanged repeat export must get export-specific Predefined snapshots");
  assert.equal(repeatedEvents.length, 9);
  assert.ok(repeatedPredefined.every((row) => !predefinedFinals.some((prior) => prior.id === row.id)), "repeat export must not reuse snapshots owned by the earlier export");
  assert.ok(repeatedEvents.every((event) => repeatedPredefined.some((snapshot) => snapshot.id === event.snapshotId && snapshot.sourceId === repeated.exportId)), "each repeat event must point to a snapshot owned by that export");

  const partial = await buildExport("matrix-doc", "Matrix", "matrix-user", "http://localhost:3000", { episodeRange: { from: 3, to: 4 } });
  const partialEvents = await db.select().from(contentExportEvents).where(eq(contentExportEvents.exportId, partial.exportId));
  const partialPlots = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.artifactType, "plot_lab_plot"), eq(contentTextSnapshots.snapshotKind, "final_export"), eq(contentTextSnapshots.sourceId, partial.exportId)));
  assert.deepEqual(partialEvents.map((row) => row.episodeNumber).sort(), [3, 4], "a partial export must not capture episodes outside its range");
  assert.deepEqual(partialPlots.map((row) => row.episodeNumber), [3], "the partial range must still reject its mismatched Plot revision");

  await db.update(tabs).set({ content: JSON.stringify({ type: "doc", content: [] }) }).where(eq(tabs.id, "matrix-predefined"));
  const empty = await buildExport("matrix-doc", "Matrix", "matrix-user", "http://localhost:3000");
  const emptyEvents = await db.select().from(contentExportEvents).where(eq(contentExportEvents.exportId, empty.exportId));
  const emptySnapshots = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.snapshotKind, "final_export"), eq(contentTextSnapshots.sourceId, empty.exportId)));
  assert.equal(emptyEvents.length, 0, "an empty Predefined tab must not fabricate export events");
  assert.equal(emptySnapshots.length, 0, "an empty Predefined tab must not fabricate final snapshots");

  console.log(JSON.stringify({ predefinedExports: predefinedFinals.length, exportEvents: events.length, plotExports: plotFinals.length, exactHandled: true, revisionOnlyHandled: true, spineOnlyHandled: true, generationOnlyHandled: true, contentSimilarityHandled: true, staleHeadingRevisionHandled: true, recoveredHandled: true, mismatchRejected: true, missingLineageNonBlocking: true, emptySectionSkipped: true, emptyDocumentSkipped: true, repeatExportOwnedSnapshots: repeatedPredefined.length, partialRangeEvents: partialEvents.length }));
}

async function main(): Promise<void> {
  if (process.argv.includes("--child")) return child();
  const temporary = mkdtempSync(join(tmpdir(), "anw-writer-export-lineage-matrix-"));
  try {
    const databasePath = join(temporary, "writer.db");
    seed(databasePath);
    const result = spawnSync(process.execPath, [join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs"), __filename, "--child"], {
      cwd: projectRoot,
      env: { ...process.env, DATABASE_PATH: databasePath, BYPASS_AUTH: "true" },
      encoding: "utf8",
      timeout: 120_000,
    });
    if (result.status !== 0) throw new Error(`Child failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
    process.stdout.write(result.stdout);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
