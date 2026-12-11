/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { collectTrainingRun, parseBoundary, wordDiff } = require("./plot-lab-training-run.cjs");

function fileHash(filename) {
  return crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function createFixture(filename) {
  const db = new Database(filename);
  try {
    db.exec(`
      create table plot_lab_sessions (
        id text primary key, document_id text, status text, phase text,
        created_at integer, updated_at integer, archived_at integer
      );
      create table plot_lab_messages (
        id text primary key, session_id text, sequence integer, role text, kind text,
        content text, created_at integer, superseded_at integer
      );
      create table plot_lab_outputs (
        id text primary key, session_id text, version integer, created_at integer,
        accepted_at integer, superseded_at integer
      );
      create table plot_lab_feedback (
        id text primary key, session_id text, message_id text, output_version integer,
        rating text, note text, created_at integer, updated_at integer
      );
      create table ai_jobs (
        id text primary key, plot_lab_session_id text, created_at integer,
        started_at integer, completed_at integer
      );
      create table ai_chat_history (
        id text primary key, document_id text, entry_type text, role text,
        content text, mode text, metadata text, created_at integer
      );
      create table plot_lab_actions (
        id text primary key, session_id text, action_kind text, status text,
        request_json text, response_json text, created_at integer, completed_at integer
      );
      create table content_lineages (
        id text primary key, document_id text, artifact_type text, section_uid text,
        spine_id text, generation_run_id text
      );
      create table generation_runs (
        id text primary key, document_id text, spine_id text, spine_revision_id text,
        source_surface text, target_episode_number integer
      );
      create table story_spine_revisions (
        id text primary key, document_id text, spine_id text, episode_number integer,
        text_hash text
      );
      create table content_text_snapshots (
        id text primary key, lineage_id text, document_id text, artifact_type text,
        source_surface text, snapshot_kind text, snapshot_status text, source_id text,
        lab_run_id text, lab_turn_id text, parent_snapshot_id text, episode_number integer,
        section_uid text, spine_id text, spine_revision_id text, generation_run_id text,
        match_confidence text, match_reason text, text_raw text, text_hash text,
        metadata_json text, created_at integer
      );
      create table content_export_events (
        id text primary key, document_id text, export_id text, lineage_id text,
        snapshot_id text, episode_number integer, spine_id text, spine_revision_id text,
        generation_run_id text, text_hash text, created_at integer
      );
    `);
    const session = db.prepare("insert into plot_lab_sessions values (?, ?, 'active', 'complete', ?, ?, null)");
    for (const id of ["valid", "bad-run", "duplicate", "abandoned", "no-export"]) session.run(id, `doc-${id}`, 90, 110);
    db.prepare("insert into plot_lab_messages values (?, ?, ?, ?, ?, ?, ?, null)").run("writer-valid", "valid", 1, "writer", "revision_directive", "Make the reveal causal.", 105);
    db.prepare("insert into plot_lab_messages values (?, ?, ?, ?, ?, ?, ?, null)").run("question-valid", "valid", 2, "levi", "interview_question", "What does she risk?", 106);
    db.prepare("insert into plot_lab_feedback values (?, ?, ?, ?, ?, ?, ?, ?)").run("feedback-valid", "valid", "question-valid", 1, "up", "Useful question", 107, 107);
    db.prepare("insert into plot_lab_actions values (?, ?, ?, ?, ?, ?, ?, ?)").run("feedback-action-valid", "valid", "submit_phase_feedback", "completed", JSON.stringify({ action: { kind: "submit_phase_feedback", instruction: "Make the reveal causal." } }), JSON.stringify({ seasonPlan: true }), 108, 109);
    db.prepare("insert into ai_chat_history values (?, ?, 'message', ?, ?, 'studio', ?, ?)").run("studio-user-valid", "doc-valid", "user", "Make this choice more costly.", null, 115);
    db.prepare("insert into ai_chat_history values (?, ?, 'message', ?, ?, 'studio', ?, ?)").run("studio-assistant-valid", "doc-valid", "assistant", "Episode 1: Mira destroys the proof.", JSON.stringify({ studioLineage: { linked: [{ episodeNumber: 1 }] } }), 120);

    const lineage = db.prepare("insert into content_lineages values (?, ?, 'plot_lab_plot', ?, ?, null)");
    const run = db.prepare("insert into generation_runs values (?, ?, ?, ?, 'predefined_lab', ?)");
    const revision = db.prepare("insert into story_spine_revisions values (?, ?, ?, ?, ?)");
    const snapshot = db.prepare(`insert into content_text_snapshots values (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )`);
    const event = db.prepare("insert into content_export_events values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");

    function baseChain(name, options = {}) {
      const doc = `doc-${name}`;
      const line = `line-${name}`;
      const section = `${name}:episode:1`;
      const spine = `spine-${name}`;
      const rev = `revision-${name}`;
      const runId = `run-${name}`;
      const plotHash = `plot-hash-${name}`;
      lineage.run(line, doc, section, spine);
      if (!options.omitRun) run.run(runId, doc, spine, rev, 1);
      revision.run(rev, doc, spine, 1, plotHash);
      const metadata = JSON.stringify({ plotLabSessionId: name, messageIds: name === "valid" ? ["writer-valid"] : [], studioUserMessageId: name === "valid" ? "studio-user-valid" : null, studioAssistantMessageId: name === "valid" ? "studio-assistant-valid" : null, writerDirectives: name === "valid" ? [{ id: "directive-1", instruction: "Make the reveal causal." }] : [], finalAcceptance: true });
      snapshot.run(`first-${name}`, line, doc, "plot_lab_plot", "plot_lab", "first_generation", options.abandoned ? "abandoned_by_reset" : "active", `job-${name}`, section, `job-${name}`, null, 1, section, null, null, null, "high", "plot_lab_first_generation", "First plot", `first-hash-${name}`, metadata, 100);
      snapshot.run(`interim-${name}`, line, doc, "plot_lab_plot", name === "valid" ? "ai_studio" : "plot_lab", "interim_generation", "active", `action-${name}`, section, `action-${name}`, `first-${name}`, 1, section, null, null, null, "high", name === "valid" ? "ai_studio_episode_identity" : "plot_lab_revision", "Better plot", `interim-hash-${name}`, metadata, 120);
      snapshot.run(`saved-${name}`, line, doc, "plot_lab_plot", "plot_lab", "final_saved", "active", `save-${name}`, section, `save-${name}`, `interim-${name}`, 1, section, spine, rev, null, "high", "plot_lab_workbook_spine_revision", "Final plot", plotHash, metadata, 130);
      return { doc, line, section, spine, rev, runId, plotHash };
    }

    function addExport(name, ids, parent = `saved-${name}`, options = {}) {
      const base = ids;
      const exportId = options.exportId ?? `export-${name}`;
      const plotExportId = options.plotExportId ?? `plot-export-${name}`;
      const scriptLine = `script-line-${name}-${exportId}`;
      db.prepare("insert into content_lineages values (?, ?, 'predefined_episode', ?, ?, ?)").run(scriptLine, base.doc, `script-${name}`, base.spine, base.runId);
      snapshot.run(plotExportId, base.line, base.doc, "plot_lab_plot", "handoff_export", "final_export", "active", exportId, null, null, parent, 1, base.section, base.spine, base.rev, base.runId, "high", "writer_export_exact_spine_revision", "Final plot", base.plotHash, JSON.stringify({ exportId, finalAcceptance: true }), options.at ?? 150);
      snapshot.run(`script-first-${name}-${exportId}`, scriptLine, base.doc, "predefined_episode", "predefined_lab", "first_generation", "active", base.runId, null, null, null, 1, `script-${name}`, base.spine, base.rev, base.runId, "high", "predefined_first_generation", "First script", `script-first-hash-${name}-${exportId}`, "{}", 135);
      snapshot.run(`script-final-${name}-${exportId}`, scriptLine, base.doc, "predefined_episode", "handoff_export", "final_export", "active", exportId, null, null, `script-first-${name}-${exportId}`, 1, `script-${name}`, base.spine, base.rev, base.runId, "high", "writer_export", "Final script", `script-final-hash-${name}-${exportId}`, "{}", options.at ?? 150);
      event.run(`event-${name}-${exportId}-1`, base.doc, exportId, scriptLine, `script-final-${name}-${exportId}`, 1, base.spine, base.rev, base.runId, `script-final-hash-${name}-${exportId}`, options.at ?? 150);
      if (options.duplicateEvent) event.run(`event-${name}-${exportId}-2`, base.doc, exportId, scriptLine, `script-final-${name}-${exportId}`, 1, base.spine, base.rev, base.runId, `script-final-hash-${name}-${exportId}`, (options.at ?? 150) + 1);
      return plotExportId;
    }

    const valid = baseChain("valid");
    const validExport1 = addExport("valid", valid, "saved-valid", { exportId: "export-valid-1", plotExportId: "plot-export-valid-1", at: 150 });
    addExport("valid", valid, validExport1, { exportId: "export-valid-2", plotExportId: "plot-export-valid-2", at: 170 });

    const badRun = baseChain("bad-run", { omitRun: true });
    addExport("bad-run", badRun);
    const duplicate = baseChain("duplicate");
    addExport("duplicate", duplicate, "saved-duplicate", { duplicateEvent: true });
    const abandoned = baseChain("abandoned", { abandoned: true });
    addExport("abandoned", abandoned);
    baseChain("no-export");
  } finally {
    db.close();
  }
}

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "anw-plot-lab-training-"));
try {
  const dbFile = path.join(temporary, "fixture.db");
  createFixture(dbFile);
  const before = fileHash(dbFile);
  const out = path.join(temporary, "run");
  const result = collectTrainingRun({ dbPath: dbFile, from: 100, to: 200, outDir: out, repoRoot: path.resolve(__dirname, "..") });
  assert.equal(result.coverage.cohortSessions, 5);
  assert.equal(result.chains.length, 4, "writer acceptance creates one primary chain regardless of downstream export count");
  assert.deepEqual(result.chains.map((chain) => chain.identity.acceptanceActionId).sort(), ["save-bad-run", "save-duplicate", "save-no-export", "save-valid"]);
  const validChain = result.chains.find((chain) => chain.session.id === "valid");
  assert.equal(validChain.plot.interimGenerations.length, 1);
  assert.equal(validChain.plot.finalAccepted.id, "saved-valid");
  assert.equal(validChain.feedback.revisionDirectives.length, 1);
  assert.deepEqual(validChain.feedback.attributedMessages.map((row) => row.id), ["writer-valid"]);
  assert.deepEqual(validChain.feedback.studioTurns.map((row) => row.id), ["studio-user-valid", "studio-assistant-valid"]);
  assert.deepEqual(validChain.feedback.studioTurns[1].metadata.studioLineage.linked[0].episodeNumber, 1);
  assert.deepEqual(validChain.feedback.individualActions.map((row) => row.id), ["feedback-action-valid"]);
  assert.equal(validChain.feedback.interviewQuestionFeedback.length, 1);
  assert.equal(result.coverage.downstreamExclusionReasons.missing_exact_generation_run, 1);
  assert.equal(result.coverage.downstreamExclusionReasons.export_event_ambiguous, 1);
  assert.equal(result.exclusions.find((item) => item.sessionId === "abandoned").reason, "snapshot_status_not_active");
  assert.equal(result.exclusions.some((item) => item.sessionId === "no-export"), false);
  assert.equal(fileHash(dbFile), before, "collector must not mutate the input database");
  for (const filename of ["cohort-manifest.json", "coverage.json", "training-chains.jsonl", "exclusions.json", "analysis.json"]) {
    assert.equal(fs.existsSync(path.join(out, filename)), true, filename);
  }
  assert.throws(() => collectTrainingRun({ dbPath: dbFile, from: 100, to: 200, outDir: out, repoRoot: path.resolve(__dirname, "..") }), /Refusing to overwrite/);
  assert.throws(() => collectTrainingRun({ dbPath: dbFile, from: 100, to: 200, outDir: path.join(__dirname, "private-output"), repoRoot: path.resolve(__dirname, "..") }), /outside the Git worktree/);

  const emptyOut = path.join(temporary, "empty");
  const empty = collectTrainingRun({ dbPath: dbFile, from: 300, to: 400, outDir: emptyOut, repoRoot: path.resolve(__dirname, "..") });
  assert.equal(empty.coverage.cohortSessions, 0);
  assert.equal(empty.coverage.trainingReadyChains, 0);
  assert.equal(fs.readFileSync(path.join(emptyOut, "training-chains.jsonl"), "utf8"), "");

  assert.equal(parseBoundary("2026-12-09T00:00:00+05:30", "--from"), 1796754600);
  assert.throws(() => parseBoundary("2026-12-09", "--from"), /explicit timezone/);
  assert.deepEqual(wordDiff("one two three", "one four three"), {
    firstWords: 3, finalWords: 3, wordDelta: 0, firstCharacters: 13, finalCharacters: 14,
    characterDelta: 1, stableEdgeWordRatio: 0.6667, changed: true,
  });
} finally {
  assert.equal(path.dirname(temporary), os.tmpdir());
  fs.rmSync(temporary, { recursive: true, force: true });
}

console.log("Plot Lab training-run collector tests passed");
