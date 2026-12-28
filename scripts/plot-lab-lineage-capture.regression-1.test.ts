// Regression: ISSUE-001 - approved Plot Lab episodes must create non-blocking accepted-final lineage
// Found by /qa on 2026-12-10
// Report: .gstack/qa-reports/run-20261210T175053Z/qa-report-plot-lab-lineage-2026-12-10.md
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

function seedDatabase(databasePath: string): void {
  const sqlite = new Database(databasePath);
  try {
    migrate(drizzle(sqlite), { migrationsFolder: join(projectRoot, "drizzle") });
    const now = Date.now();
    sqlite.prepare("insert into users (id, email, role, active, plot_lab_access, created_at) values (?, ?, 'admin', 1, 1, ?)").run("lineage-user", "lineage@example.com", now);
    for (const suffix of ["success", "purpose", "capture-failure"]) {
      const documentId = `lineage-doc-${suffix}`;
      sqlite.prepare("insert into documents (id, title, orientation, owner_id, created_at, updated_at, canonical_tabs_version) values (?, ?, 'portrait', ?, ?, ?, 0)").run(documentId, `Lineage ${suffix}`, "lineage-user", now, now);
      const insertTab = sqlite.prepare("insert into tabs (id, document_id, title, type, content, position, is_protected, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 1, ?, ?)");
      insertTab.run(`${documentId}-research`, documentId, "Original Research", "series_overview", JSON.stringify({ type: "doc", content: [] }), 0, now, now);
      insertTab.run(`${documentId}-characters`, documentId, "Characters", "characters", JSON.stringify({ type: "doc", content: [] }), 1, now, now);
      insertTab.run(`${documentId}-plots`, documentId, "Microdrama Plots", "microdrama_plots", JSON.stringify({ type: "doc", content: [] }), 2, now, now);
      insertTab.run(`${documentId}-predefined`, documentId, "Predefined Episodes", "predefined_episodes", JSON.stringify({ type: "doc", content: [] }), 3, now, now);
    }
  } finally {
    sqlite.close();
  }
}

async function runChild(): Promise<void> {
  const { and, desc, eq, sql } = await import("drizzle-orm");
  const { db } = await import("../src/lib/db/index");
  const { aiJobs, contentExportEvents, contentTextSnapshots, generationRuns, plotLabActions, plotLabOutputs, plotLabSessions, storySpineRevisions, tabs } = await import("../src/lib/db/schema");
  const { captureMicrodramaPlotSpines, capturePredefinedTiptapSnapshots, captureTextSnapshot, createOrReuseGenerationRun } = await import("../src/lib/lineage/content-lineage");
  const { buildExport } = await import("../src/lib/export/writer-export");
  const { DrizzlePlotLabRepository } = await import("../src/lib/plot-lab-v2/repository");
  const { createEmptySeasonPlanDraft, syncSeasonEpisodeWorkflow } = await import("../src/lib/plot-lab-v2/season-plan-contracts");
  const { executeSeasonPlanAction } = await import("../src/lib/plot-lab-v2/season-plan-service");
  const { capturePurposeBatchLineage } = await import("../src/lib/plot-lab-v2/purpose-lineage");

  const makeDraft = (now: string) => {
    const episode = {
      number: 2,
      arcId: "arc-1",
      title: "Episode 2: The Choice",
      plot: "Mira chooses the dangerous truth, exposing the person who protected her.",
      ideaIds: ["idea-1"],
      incomingCause: "The prior reveal forces a choice.",
      narrativeDay: "Unknown",
      narrativeTransition: "Unknown" as const,
      episodeFunction: "Force an irreversible commitment.",
      primarySituation: "Mira must choose secrecy or truth.",
      dramaticMovements: ["She tests the evidence.", "She chooses disclosure."],
      openingResponse: "Mira reacts to the prior reveal.",
      continuityMode: "continuous" as const,
      characterChoice: "Tell the truth.",
      changedState: "Her protector is exposed.",
      outgoingHandoffType: "consequence" as const,
      outgoingPressure: "The exposed protector must respond.",
      artifactVersion: 1,
    };
    const draft = syncSeasonEpisodeWorkflow({
      ...createEmptySeasonPlanDraft("direct", now),
      status: "review" as const,
      activePhase: "episode_plan" as const,
      startEpisode: 2,
      endingEpisode: 2,
      episodes: [episode],
      updatedAt: now,
    }, now);
    draft.episodeReviews["2"] = { status: "kept", artifactVersion: 1, updatedAt: now };
    return draft;
  };

  const purposeBatch = (version: number, visiblePlot: string) => ({
    format: "portrait" as const,
    version,
    units: [{
      purposeUnitId: "purpose-2",
      number: 2,
      title: "Episode 2: The Choice",
      cause: "The prior reveal forces a choice.",
      soulConnection: "Mira must choose truth over safety.",
      episodeFunction: "Force an irreversible commitment.",
      timePhase: "Immediate continuation.",
      narrativeDay: "Unknown",
      narrativeTransition: "Unknown" as const,
      locationFunction: "The evidence room makes concealment impossible.",
      characterChoice: "Tell the truth.",
      consequence: "Her protector is exposed.",
      nextPressure: "The exposed protector must respond.",
      emotionalChange: "Mira accepts the cost of acting alone.",
      endingTurn: "The protector calls her directly.",
      cliffhangerType: "danger",
      relationshipChange: "Protection becomes open conflict.",
      antagonistPressure: "The protector can retaliate.",
      fidelityProof: "Continues the reveal from Episode 1.",
      skeletonElementsUsed: ["truth choice"],
      revelationPurpose: "Expose the protector.",
      visiblePlot,
    }],
    seedCoverage: [{ element: "truth choice", unitNumbers: [2] }],
    warnings: [],
  });

  const prepareSession = async (documentId: string, sessionId: string) => {
    const now = new Date().toISOString();
    const repository = new DrizzlePlotLabRepository(db);
    await repository.createIntakeSession({ documentId, userId: "lineage-user", isAdmin: true, sessionId, orientation: "portrait" });
    const draft = makeDraft(now);
    await db.update(plotLabSessions).set({ seasonPlanDraftJson: JSON.stringify(draft), revision: 1, phase: "complete", updatedAt: new Date() }).where(eq(plotLabSessions.id, sessionId));
    return draft;
  };

  const successDocument = "lineage-doc-success";
  const successSession = "lineage-session-success";
  const successDraft = await prepareSession(successDocument, successSession);
  const first = await captureTextSnapshot({
    documentId: successDocument,
    artifactType: "plot_lab_plot",
    sourceSurface: "plot_lab",
    snapshotKind: "first_generation",
    createdBy: "lineage-user",
    textRaw: successDraft.episodes[0].plot,
    episodeNumber: 2,
    episodeTitle: successDraft.episodes[0].title,
    sectionUid: `${successSession}:episode:2`,
    labRunId: `${successSession}:episode:2`,
    labTurnId: "lineage-first-turn",
    matchConfidence: "high",
    matchReason: "plot_lab_first_generation",
    metadata: { plotLabSessionId: successSession },
  });
  const approvalId = randomUUID();
  await executeSeasonPlanAction({
    database: db,
    documentId: successDocument,
    userId: "lineage-user",
    isAdmin: true,
    envelope: { actionId: approvalId, expectedRevision: 1, action: { kind: "approve_episode_batch", batchId: "first" } },
  });
  const accepted = await db.select().from(contentTextSnapshots).where(and(eq(contentTextSnapshots.documentId, successDocument), eq(contentTextSnapshots.snapshotKind, "final_saved")));
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].sourceId, approvalId);
  assert.equal(accepted[0].parentSnapshotId, first.snapshotId);
  assert.equal(accepted[0].matchReason, "plot_lab_writer_approved_batch");
  assert.equal(JSON.parse(accepted[0].metadataJson ?? "{}").finalAcceptance, true);
  assert.equal(JSON.parse(accepted[0].metadataJson ?? "{}").episodeReview.status, "kept");
  const completedAction = await db.select().from(plotLabActions).where(eq(plotLabActions.actionId, approvalId));
  assert.equal(completedAction[0].status, "completed");

  const generated = await createOrReuseGenerationRun({
    documentId: successDocument,
    createdBy: "lineage-user",
    labRunId: "predefined-lineage-run",
    targetPlotText: successDraft.episodes[0].plot,
    targetPlotSectionUid: `${successSession}:episode:2`,
    targetEpisodeNumber: 2,
    targetTitle: successDraft.episodes[0].title,
    selectedContext: { source: "integration_fixture" },
    writerInstruction: "Preserve the causal choice.",
    modelId: "fixture-model",
    promptMode: "predef_lab_draft",
  });
  assert.ok(generated.spineRevisionId);
  const pinnedGeneration = await createOrReuseGenerationRun({
    documentId: successDocument,
    createdBy: "lineage-user",
    labRunId: "predefined-pinned-lineage-run",
    targetPlotText: "This text must not create a replacement plot revision.",
    targetPlotSectionUid: `${successSession}:episode:2`,
    targetPlotSpineId: generated.spineId,
    targetPlotSpineRevisionId: generated.spineRevisionId,
    targetEpisodeNumber: 2,
    targetTitle: successDraft.episodes[0].title,
    selectedContext: { source: "pinned_fixture" },
    writerInstruction: "Use the exact saved revision.",
    modelId: "fixture-model",
    promptMode: "predef_lab_draft",
  });
  assert.equal(pinnedGeneration.spineId, generated.spineId);
  assert.equal(pinnedGeneration.spineRevisionId, generated.spineRevisionId);
  const predefinedContent = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: {
          level: 3,
          anwSectionUid: "predefined-episode-2",
          anwSpineId: generated.spineId,
          anwGenerationRunId: generated.generationRunId,
        },
        content: [{ type: "text", text: "Episode 2: The Choice" }],
      },
      { type: "paragraph", content: [{ type: "text", text: "Mira chooses the dangerous truth and exposes her protector." }] },
    ],
  });
  const predefined = await capturePredefinedTiptapSnapshots({
    documentId: successDocument,
    tabId: `${successDocument}-predefined`,
    contentJson: predefinedContent,
    sourceSurface: "predefined_tab",
    snapshotKind: "final_saved",
    createdBy: "lineage-user",
  });
  assert.equal(predefined.length, 1);
  assert.equal(predefined[0].generationRunId, generated.generationRunId);
  assert.equal(predefined[0].spineId, generated.spineId);
  assert.equal(predefined[0].spineRevisionId, generated.spineRevisionId, "the generation run must rehydrate the missing revision attribute");

  await captureTextSnapshot({
    documentId: successDocument,
    tabId: `${successDocument}-plots`,
    artifactType: "plot_lab_plot",
    sourceSurface: "plot_lab",
    snapshotKind: "final_saved",
    createdBy: "lineage-user",
    textRaw: successDraft.episodes[0].plot,
    episodeNumber: 2,
    episodeTitle: successDraft.episodes[0].title,
    sectionUid: `${successSession}:episode:2`,
    spineId: generated.spineId,
    spineRevisionId: generated.spineRevisionId,
    generationRunId: generated.generationRunId,
    matchConfidence: "high",
    matchReason: "fixture_exact_accepted_revision",
  });

  const correctRevision = await db.select().from(storySpineRevisions).where(eq(storySpineRevisions.id, generated.spineRevisionId!)).limit(1);
  assert.ok(correctRevision[0]);
  const staleRevisionId = randomUUID();
  await db.insert(storySpineRevisions).values({
    ...correctRevision[0],
    id: staleRevisionId,
    episodeNumber: 9,
    episodeTitle: "Episode 9: Stale metadata",
    createdAt: new Date(Date.now() + 1_000),
  });
  await db.update(generationRuns).set({ spineRevisionId: staleRevisionId }).where(eq(generationRuns.id, generated.generationRunId));
  await db.update(tabs).set({ content: predefinedContent }).where(eq(tabs.id, `${successDocument}-predefined`));
  const writerExport = await buildExport(successDocument, "Lineage success", "lineage-user", "http://localhost:3000");
  const exportedPlots = await db.select().from(contentTextSnapshots).where(and(
    eq(contentTextSnapshots.documentId, successDocument),
    eq(contentTextSnapshots.artifactType, "plot_lab_plot"),
    eq(contentTextSnapshots.snapshotKind, "final_export"),
    eq(contentTextSnapshots.sourceId, writerExport.exportId),
  ));
  assert.equal(exportedPlots.length, 1, "writer export must recover the accepted revision when the run points at stale episode metadata");
  assert.equal(exportedPlots[0].spineRevisionId, generated.spineRevisionId);
  assert.equal(exportedPlots[0].episodeNumber, 2, "the exported Predefined episode is authoritative for episode identity");
  assert.equal(exportedPlots[0].matchReason, "writer_export_recovered_accepted_spine_revision");
  const exportEvents = await db.select().from(contentExportEvents).where(eq(contentExportEvents.exportId, writerExport.exportId));
  assert.equal(exportEvents.length, 1);
  assert.equal(exportEvents[0].spineRevisionId, generated.spineRevisionId, "the export event must use the recovered canonical Plot revision");
  assert.equal(exportedPlots[0].createdAt.getTime(), exportEvents[0].createdAt.getTime(), "correlated export records must share one capture timestamp");

  const exactIncompleteRun = await createOrReuseGenerationRun({
    documentId: successDocument,
    createdBy: "lineage-user",
    labRunId: "exact-incomplete-run",
    targetPlotText: "An exact run whose legacy revision link is incomplete.",
    targetPlotSectionUid: "exact-incomplete-plot",
    targetEpisodeNumber: 3,
    targetTitle: "Episode 3: Exact",
    selectedContext: { source: "integration_fixture" },
    modelId: "fixture-model",
    promptMode: "predef_lab_draft",
  });
  const decoyRun = await createOrReuseGenerationRun({
    documentId: successDocument,
    createdBy: "lineage-user",
    labRunId: "decoy-complete-run",
    targetPlotText: "A different plot with a complete revision link.",
    targetPlotSectionUid: "decoy-complete-plot",
    targetEpisodeNumber: 3,
    targetTitle: "Episode 3: Decoy",
    selectedContext: { source: "integration_fixture" },
    modelId: "fixture-model",
    promptMode: "predef_lab_draft",
  });
  const identicalScript = "Mira repeats the same script text used by both candidate runs.";
  await captureTextSnapshot({
    documentId: successDocument,
    tabId: `${successDocument}-predefined`,
    artifactType: "predefined_episode",
    sourceSurface: "predefined_lab",
    snapshotKind: "first_generation",
    createdBy: "lineage-user",
    textRaw: identicalScript,
    episodeNumber: 3,
    episodeTitle: "Episode 3: Decoy",
    sectionUid: "decoy-predefined-3",
    spineId: decoyRun.spineId,
    spineRevisionId: decoyRun.spineRevisionId,
    generationRunId: decoyRun.generationRunId,
    labRunId: decoyRun.generationRunId,
    matchConfidence: "high",
    matchReason: "fixture_decoy_generation",
  });
  await db.update(generationRuns).set({ spineRevisionId: null }).where(eq(generationRuns.id, exactIncompleteRun.generationRunId));
  const exactIncompleteContent = JSON.stringify({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 3, anwSectionUid: "exact-predefined-3", anwSpineId: exactIncompleteRun.spineId, anwGenerationRunId: exactIncompleteRun.generationRunId },
        content: [{ type: "text", text: "Episode 3: Exact" }],
      },
      { type: "paragraph", content: [{ type: "text", text: identicalScript }] },
    ],
  });
  const exactIncomplete = await capturePredefinedTiptapSnapshots({
    documentId: successDocument,
    tabId: `${successDocument}-predefined`,
    contentJson: exactIncompleteContent,
    sourceSurface: "predefined_tab",
    snapshotKind: "final_saved",
    createdBy: "lineage-user",
  });
  assert.equal(exactIncomplete[0].generationRunId, exactIncompleteRun.generationRunId, "an explicit incomplete run must never be replaced by a similarity match");
  assert.equal(exactIncomplete[0].spineId, exactIncompleteRun.spineId);
  assert.equal(exactIncomplete[0].spineRevisionId, null);

  const purposeDocument = "lineage-doc-purpose";
  const purposeSession = "lineage-session-purpose";
  await prepareSession(purposeDocument, purposeSession);
  const initialPlot = "Mira opens the evidence and chooses to expose the protector.";
  const acceptedPlot = "Mira opens the evidence, names the protector, and receives a threatening call.";
  const unacceptedPlot = "Mira destroys the evidence and disappears before anyone can stop her.";
  const lineageJobs = [
    { id: "purpose-lineage-job-1", version: 1, plot: initialPlot, status: "superseded", acceptedAt: new Date(Date.now() - 2_000) },
    { id: "purpose-lineage-job-2", version: 2, plot: acceptedPlot, status: "current", acceptedAt: new Date(Date.now() - 1_000) },
    { id: "purpose-lineage-job-3", version: 3, plot: unacceptedPlot, status: "candidate", acceptedAt: null },
  ] as const;
  for (const item of lineageJobs) {
    await db.insert(aiJobs).values({
      id: item.id,
      documentId: purposeDocument,
      promptKind: "plot_lab_v2",
      status: "completed",
      modelId: "fixture-model",
      thinking: false,
      createdBy: "lineage-user",
      plotLabSessionId: purposeSession,
      inputSnapshotJson: "{}",
      completedAt: new Date(),
    });
    await capturePurposeBatchLineage({
      documentId: purposeDocument,
      createdBy: "lineage-user",
      sessionId: purposeSession,
      jobId: item.id,
      batch: purposeBatch(item.version, item.plot),
      modelId: "fixture-model",
      mutationKind: item.version === 1 ? "initial_generation" : "confirmed_route_change",
      promptVersions: { purposeWriter: "1.4" },
    });
    await db.insert(plotLabOutputs).values({
      id: `${item.id}:output:${item.version}`,
      sessionId: purposeSession,
      version: item.version,
      parentVersion: item.version === 1 ? null : item.version - 1,
      jobId: item.id,
      status: item.status,
      mutationKind: item.version === 1 ? "initial_generation" : "confirmed_route_change",
      batchJson: JSON.stringify(purposeBatch(item.version, item.plot)),
      acceptedAt: item.acceptedAt,
      acceptedBy: item.acceptedAt ? "lineage-user" : null,
    });
  }
  const plotDoc = (body: string) => JSON.stringify({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 3, anwSectionUid: "workbook-episode-2" }, content: [{ type: "text", text: "Episode 2: The Choice" }] },
      { type: "paragraph", content: [{ type: "text", text: body }] },
    ],
  });
  await captureMicrodramaPlotSpines({
    documentId: purposeDocument,
    tabId: `${purposeDocument}-plots`,
    contentJson: plotDoc(acceptedPlot),
    createdBy: "lineage-user",
    captureFinalSnapshots: true,
    sourceId: "purpose-workbook-save-1",
  });
  const purposeSnapshots = await db.select().from(contentTextSnapshots).where(and(
    eq(contentTextSnapshots.documentId, purposeDocument),
    eq(contentTextSnapshots.episodeNumber, 2),
    eq(contentTextSnapshots.artifactType, "plot_lab_plot"),
  )).orderBy(desc(contentTextSnapshots.createdAt), sql`rowid desc`);
  const purposeFirst = purposeSnapshots.find((snapshot) => snapshot.sourceId === "purpose-lineage-job-1");
  const purposeAccepted = purposeSnapshots.find((snapshot) => snapshot.sourceId === "purpose-lineage-job-2");
  const purposeUnaccepted = purposeSnapshots.find((snapshot) => snapshot.sourceId === "purpose-lineage-job-3");
  const purposeFinal = purposeSnapshots.find((snapshot) => snapshot.sourceId?.startsWith("purpose-workbook-save-1:"));
  assert.equal(purposeFirst?.snapshotKind, "first_generation");
  assert.equal(purposeAccepted?.snapshotKind, "interim_generation");
  assert.equal(purposeUnaccepted?.snapshotKind, "interim_generation");
  assert.equal(purposeFinal?.parentSnapshotId, purposeAccepted?.id, "workbook save must attach to the accepted Plot output, not the newest unaccepted candidate");
  assert.equal(purposeFinal?.matchReason, "microdrama_plot_exact_accepted_output");

  await captureMicrodramaPlotSpines({
    documentId: purposeDocument,
    tabId: `${purposeDocument}-plots`,
    contentJson: plotDoc(`${acceptedPlot} Mira refuses to answer.`),
    createdBy: "lineage-user",
    captureFinalSnapshots: true,
    sourceId: "purpose-workbook-save-2",
  });
  const editedCandidates = await db.select().from(contentTextSnapshots).where(and(
    eq(contentTextSnapshots.documentId, purposeDocument),
    eq(contentTextSnapshots.snapshotKind, "final_saved"),
  ));
  const editedFinal = editedCandidates.find((snapshot) => snapshot.sourceId?.startsWith("purpose-workbook-save-2:"));
  assert.equal(editedFinal?.parentSnapshotId, purposeFinal?.id, "later writer saves must continue the final-saved chain");
  assert.equal(editedFinal?.matchReason, "microdrama_plot_latest_accepted_output");

  const failureDocument = "lineage-doc-capture-failure";
  const failureSession = "lineage-session-capture-failure";
  await prepareSession(failureDocument, failureSession);
  await db.run(sql.raw("drop table content_text_snapshots"));
  const nonBlockingApprovalId = randomUUID();
  await executeSeasonPlanAction({
    database: db,
    documentId: failureDocument,
    userId: "lineage-user",
    isAdmin: true,
    envelope: { actionId: nonBlockingApprovalId, expectedRevision: 1, action: { kind: "approve_episode_batch", batchId: "first" } },
  });
  const nonBlockingAction = await db.select().from(plotLabActions).where(eq(plotLabActions.actionId, nonBlockingApprovalId));
  assert.equal(nonBlockingAction[0].status, "completed", "lineage storage failure must not fail approval");
  const updatedSession = await db.select().from(plotLabSessions).where(eq(plotLabSessions.id, failureSession));
  assert.equal(JSON.parse(updatedSession[0].seasonPlanDraftJson ?? "{}").episodeBatches[0].status, "approved");
  console.log(JSON.stringify({ acceptedFinals: accepted.length, approvalStatus: completedAction[0].status, recoveredSpineRevision: predefined[0].spineRevisionId === generated.spineRevisionId, writerExportRecoveredAcceptedRevision: exportedPlots[0].spineRevisionId === generated.spineRevisionId, preservedExplicitIncompleteRun: exactIncomplete[0].generationRunId === exactIncompleteRun.generationRunId, captureFailureApprovalStatus: nonBlockingAction[0].status }));
}

async function main(): Promise<void> {
  if (process.argv.includes("--child")) {
    await runChild();
    return;
  }
  const temporary = mkdtempSync(join(tmpdir(), "anw-plot-lab-lineage-integration-"));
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
    rmSync(temporary, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
