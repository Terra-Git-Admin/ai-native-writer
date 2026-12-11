import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const projectRoot = resolve(__dirname, "..");

function seedDatabase(databasePath: string): void {
  const sqlite = new Database(databasePath);
  try {
    migrate(drizzle(sqlite), { migrationsFolder: join(projectRoot, "drizzle") });
    const now = Date.now();
    sqlite.prepare("insert into users (id, email, role, active, plot_lab_access, created_at) values (?, ?, 'admin', 1, 1, ?)")
      .run("studio-lineage-user", "studio-lineage@example.com", now);
    sqlite.prepare("insert into documents (id, title, orientation, owner_id, created_at, updated_at, canonical_tabs_version) values (?, ?, 'portrait', ?, ?, ?, 0)")
      .run("studio-lineage-doc", "Studio lineage", "studio-lineage-user", now, now);
    sqlite.prepare("insert into tabs (id, document_id, title, type, content, position, is_protected, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .run("studio-lineage-plots", "studio-lineage-doc", "Microdrama Plots", "microdrama_plots", JSON.stringify({ type: "doc", content: [] }), 2, now, now);
  } finally {
    sqlite.close();
  }
}

async function runChild(): Promise<void> {
  const { and, eq } = await import("drizzle-orm");
  const { db } = await import("../src/lib/db/index");
  const { contentLineages, contentTextSnapshots } = await import("../src/lib/db/schema");
  const {
    captureMicrodramaPlotSpines,
    captureStudioPlotSnapshots,
    captureTextSnapshot,
  } = await import("../src/lib/lineage/content-lineage");

  const first = await captureTextSnapshot({
    documentId: "studio-lineage-doc",
    artifactType: "plot_lab_plot",
    sourceSurface: "plot_lab",
    snapshotKind: "first_generation",
    createdBy: "studio-lineage-user",
    textRaw: "Episode 2: The Choice\nMira hides the evidence, forcing Arun to confront her.",
    episodeNumber: 2,
    episodeTitle: "The Choice",
    sectionUid: "plot-session:episode:2",
    sourceId: "plot-job-2",
    labRunId: "plot-session:episode:2",
    matchConfidence: "high",
    matchReason: "plot_lab_first_generation",
  });
  assert.ok(first.snapshotId);

  const studio = await captureStudioPlotSnapshots({
    documentId: "studio-lineage-doc",
    createdBy: "studio-lineage-user",
    assistantMessageId: "studio-assistant-1",
    userMessageId: "studio-user-1",
    conversationId: "studio-conversation-1",
    turnIndex: 1,
    textRaw: "[H3] Episode 2: The Choice\n[P] Mira destroys the evidence, forcing Arun to choose whether to expose her.",
    modelId: "fixture-model",
    promptTemplateId: "revise-plot",
    promptTemplateHash: "fixture-template-hash",
    contextReceipt: { sources: [{ id: "studio-lineage-plots" }] },
  });
  assert.equal(studio.linked.length, 1);
  assert.equal(studio.linked[0].lineageId, first.lineageId);
  assert.equal(studio.linked[0].parentSnapshotId, first.snapshotId);

  const pastedContent = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 3, anwSectionUid: "pasted-episode-2" },
        content: [{ type: "text", text: "Episode 2: The Choice" }],
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: "Mira destroys the evidence, forcing Arun to expose her before she can flee." }],
      },
    ],
  });
  const saved = await captureMicrodramaPlotSpines({
    documentId: "studio-lineage-doc",
    tabId: "studio-lineage-plots",
    contentJson: pastedContent,
    createdBy: "studio-lineage-user",
    captureFinalSnapshots: true,
    sourceId: "manual_save",
  });
  assert.equal(saved.sectionsSeen, 1);
  assert.match(saved.contentJson ?? "", /anwSpineId/);
  assert.match(saved.contentJson ?? "", /anwSpineRevisionId/);

  const chain = await db
    .select()
    .from(contentTextSnapshots)
    .where(eq(contentTextSnapshots.lineageId, first.lineageId));
  assert.deepEqual(new Set(chain.map((snapshot) => snapshot.snapshotKind)), new Set(["first_generation", "interim_generation", "final_saved"]));
  const studioSnapshot = chain.find((snapshot) => snapshot.snapshotKind === "interim_generation");
  const finalSnapshot = chain.find((snapshot) => snapshot.snapshotKind === "final_saved");
  assert.equal(studioSnapshot?.sourceSurface, "ai_studio");
  assert.equal(studioSnapshot?.labRunId, "plot-session:episode:2");
  assert.equal(JSON.parse(studioSnapshot?.metadataJson ?? "{}").studioConversationId, "studio-conversation-1");
  assert.equal(finalSnapshot?.sourceSurface, "microdrama_plots");
  assert.equal(finalSnapshot?.parentSnapshotId, studioSnapshot?.id);
  assert.equal(finalSnapshot?.labRunId, "plot-session:episode:2");
  assert.equal(JSON.parse(finalSnapshot?.metadataJson ?? "{}").plotLabSessionId, "plot-session");
  assert.ok(finalSnapshot?.spineId);
  assert.ok(finalSnapshot?.spineRevisionId);

  const lineage = await db
    .select()
    .from(contentLineages)
    .where(and(eq(contentLineages.id, first.lineageId), eq(contentLineages.documentId, "studio-lineage-doc")));
  assert.equal(lineage[0].sectionUid, "pasted-episode-2");
  assert.equal(lineage[0].spineId, finalSnapshot?.spineId);
  console.log("AI Studio plot-lineage chain checks passed");
}

async function main(): Promise<void> {
  if (process.argv.includes("--child")) {
    await runChild();
    return;
  }
  const temporary = mkdtempSync(join(tmpdir(), "anw-ai-studio-lineage-"));
  try {
    const databasePath = join(temporary, "writer.db");
    seedDatabase(databasePath);
    const result = spawnSync(process.execPath, [join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs"), __filename, "--child"], {
      cwd: projectRoot,
      env: { ...process.env, DATABASE_PATH: databasePath, BYPASS_AUTH: "true", PLOT_LAB_REAL_AI_ENABLED: "false" },
      encoding: "utf8",
      timeout: 120_000,
    });
    if (result.status !== 0) throw new Error(`Child integration failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
    process.stdout.write(result.stdout);
  } finally {
    const resolvedTemporary = resolve(temporary);
    const resolvedTmp = resolve(tmpdir());
    assert(resolvedTemporary.startsWith(`${resolvedTmp}${sep}`) && resolvedTemporary.includes("anw-ai-studio-lineage-"));
    rmSync(resolvedTemporary, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
