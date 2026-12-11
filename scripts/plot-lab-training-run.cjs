#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const OUTPUT_FILES = [
  "cohort-manifest.json",
  "coverage.json",
  "plot-training-chains.jsonl",
  "downstream-predefined-links.jsonl",
  "exclusions.json",
  "downstream-exclusions.json",
  "analysis.json",
];

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`Unexpected argument: ${key}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    options[key.slice(2)] = value;
  }
  for (const key of ["db", "from", "to", "out"]) {
    if (!options[key]) throw new Error(`--${key} is required`);
  }
  return options;
}

function parseBoundary(value, name) {
  if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(value)) {
    throw new Error(`${name} must include an explicit timezone (Z or +/-HH:MM)`);
  }
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) throw new Error(`Invalid ${name}: ${value}`);
  return Math.floor(millis / 1000);
}

function safeJson(value, fallback = null) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function hashFile(filename) {
  return crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function gitAncestor(target) {
  let cursor = fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : path.dirname(target);
  while (true) {
    if (fs.existsSync(path.join(cursor, ".git"))) return cursor;
    const parent = path.dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
}

function assertOutputLocation(outDir, repoRoot) {
  if (!path.isAbsolute(outDir)) throw new Error("--out must be an absolute path");
  if (isInside(outDir, repoRoot)) throw new Error("--out must be outside the Git worktree because artifacts contain private text");
  const containingRepo = gitAncestor(outDir);
  if (containingRepo && !isInside(outDir, os.tmpdir())) throw new Error(`--out must be outside every Git worktree; found ${containingRepo}`);
  if (fs.existsSync(outDir)) {
    const entries = fs.readdirSync(outDir);
    if (entries.length) throw new Error(`Refusing to overwrite non-empty output directory: ${outDir}`);
  }
}

function inWindow(value, from, to) {
  return Number.isFinite(value) && value >= from && value < to;
}

function metadataSessionId(snapshot) {
  const metadata = safeJson(snapshot.metadata_json, {});
  if (typeof metadata.plotLabSessionId === "string") return metadata.plotLabSessionId;
  for (const value of [snapshot.lab_run_id, snapshot.section_uid]) {
    const match = typeof value === "string" ? value.match(/^(.+):episode:\d+$/) : null;
    if (match) return match[1];
  }
  return null;
}

function wordDiff(first, final) {
  const tokenize = (text) => (text ?? "").trim().split(/\s+/).filter(Boolean);
  const a = tokenize(first);
  const b = tokenize(final);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const stable = prefix + suffix;
  return {
    firstWords: a.length,
    finalWords: b.length,
    wordDelta: b.length - a.length,
    firstCharacters: (first ?? "").length,
    finalCharacters: (final ?? "").length,
    characterDelta: (final ?? "").length - (first ?? "").length,
    stableEdgeWordRatio: Math.max(a.length, b.length) ? Number((stable / Math.max(a.length, b.length)).toFixed(4)) : 1,
    changed: first !== final,
  };
}

function countBy(items, key) {
  const counts = {};
  for (const item of items) {
    const value = typeof key === "function" ? key(item) : item[key];
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function makeAnalysis(chains, exclusions) {
  const byReason = new Map();
  for (const exclusion of exclusions) {
    const bucket = byReason.get(exclusion.reason) ?? new Set();
    if (exclusion.sessionId) bucket.add(exclusion.sessionId);
    byReason.set(exclusion.reason, bucket);
  }
  const fixes = {
    missing_first_generation: ["lineage/data", "Capture the first Plot Lab snapshot before any revision and retain its session/episode run key."],
    broken_parent_chain: ["lineage/data", "Write every interim, save, and export with the exact prior plot snapshot as parent."],
    missing_exact_export_event: ["lineage/data", "Bind the export event and Plot Lab final_export through export, spine, revision, run, document, and episode IDs."],
    export_event_ambiguous: ["lineage/data", "Enforce one export event per export and episode identity tuple."],
    missing_exact_generation_run: ["workflow/controller", "Persist the exact consumed spine revision on the Predefined generation run before generation starts."],
    session_without_accepted_final: ["workflow/controller", "Capture a best-effort final_saved snapshot when the writer approves an episode batch."],
    missing_accepted_final_identity: ["lineage/data", "Bind the accepted final to its approval action and episode at capture time."],
    missing_final_saved: ["workflow/controller", "Make workbook promotion atomically write the final_saved snapshot and spine revision link."],
    similarity_only_match: ["lineage/data", "Do not promote similarity matches; repair stable identifiers at capture time."],
    missing_exact_predefined_first: ["lineage/data", "Capture the Predefined first generation with the exact run and episode identifiers."],
    snapshot_status_not_active: ["workflow/controller", "Exclude reset/abandoned snapshots and ensure restart creates a new active chain."],
  };
  const patterns = [];
  for (const [reason, sessions] of byReason) {
    const deterministic = ["export_event_ambiguous", "broken_parent_chain"].includes(reason);
    if (sessions.size >= 2 || deterministic) {
      const [rootCauseLayer, proposedFix] = fixes[reason] ?? ["context/prompt/model", "Review the exact excluded chains before proposing a product change."];
      patterns.push({ reason, independentSessions: sessions.size, deterministicControllerOrDataDefect: deterministic, rootCauseLayer, proposedFix });
    }
  }
  return {
    policy: "A pattern requires at least two independent sessions unless it is a deterministic controller/data defect.",
    patternCandidates: patterns,
    trainingReadySessions: new Set(chains.map((chain) => chain.session.id)).size,
    promptChangeRecommended: false,
    promptChangeNote: "Prompt changes require evidence remaining after lineage, controller, context, and feedback-targeting causes are eliminated.",
  };
}

function collectTrainingRun({ dbPath, from, to, outDir, repoRoot = path.resolve(__dirname, "..") }) {
  const Database = require("better-sqlite3");
  const resolvedDb = path.resolve(dbPath);
  const resolvedOut = path.resolve(outDir);
  if (!fs.existsSync(resolvedDb)) throw new Error(`Database does not exist: ${resolvedDb}`);
  assertOutputLocation(resolvedOut, repoRoot);
  const beforeHash = hashFile(resolvedDb);
  const db = new Database(resolvedDb, { readonly: true, fileMustExist: true });
  let manifest;
  let coverage;
  let chains;
  let exclusions;
  let downstreamLinks;
  let downstreamExclusions;
  try {
    db.pragma("query_only = ON");
    const sessions = db.prepare("select * from plot_lab_sessions order by created_at, id").all();
    const messages = db.prepare("select * from plot_lab_messages order by created_at, sequence, id").all();
    const outputs = db.prepare("select * from plot_lab_outputs order by created_at, version, id").all();
    const feedback = db.prepare("select * from plot_lab_feedback order by created_at, id").all();
    const jobs = db.prepare("select * from ai_jobs where plot_lab_session_id is not null order by created_at, id").all();
    const actions = db.prepare("select * from plot_lab_actions order by created_at, id").all();
    const hasStudioMessages = Boolean(db.prepare("select 1 from sqlite_master where type = 'table' and name = 'ai_chat_history'").get());
    const studioMessages = hasStudioMessages
      ? db.prepare("select * from ai_chat_history where mode = 'studio' order by created_at, id").all()
      : [];
    const plotSnapshots = db.prepare("select * from content_text_snapshots where artifact_type = 'plot_lab_plot' order by created_at, id").all();
    const allSnapshots = db.prepare("select * from content_text_snapshots order by created_at, id").all();
    const exportEvents = db.prepare("select * from content_export_events order by created_at, id").all();
    const lineages = new Map(db.prepare("select * from content_lineages").all().map((row) => [row.id, row]));
    const generationRuns = db.prepare("select * from generation_runs").all();
    const revisions = db.prepare("select * from story_spine_revisions").all();

    const activity = new Map(sessions.map((session) => [session.id, []]));
    const addActivity = (sessionId, kind, id, timestamps) => {
      if (!sessionId || !activity.has(sessionId)) return;
      for (const [field, value] of timestamps) {
        if (inWindow(value, from, to)) activity.get(sessionId).push({ kind, id, field, at: value });
      }
    };
    for (const row of sessions) addActivity(row.id, "session", row.id, [["created_at", row.created_at], ["updated_at", row.updated_at], ["archived_at", row.archived_at]]);
    for (const row of messages) addActivity(row.session_id, "message", row.id, [["created_at", row.created_at], ["superseded_at", row.superseded_at]]);
    for (const row of outputs) addActivity(row.session_id, "output", row.id, [["created_at", row.created_at], ["accepted_at", row.accepted_at], ["superseded_at", row.superseded_at]]);
    for (const row of feedback) addActivity(row.session_id, "feedback", row.id, [["created_at", row.created_at], ["updated_at", row.updated_at]]);
    for (const row of jobs) addActivity(row.plot_lab_session_id, "job", row.id, [["created_at", row.created_at], ["started_at", row.started_at], ["completed_at", row.completed_at]]);
    for (const row of actions) addActivity(row.session_id, "action", row.id, [["created_at", row.created_at], ["completed_at", row.completed_at]]);
    for (const row of plotSnapshots) addActivity(metadataSessionId(row), "snapshot", row.id, [["created_at", row.created_at]]);

    const cohort = sessions.filter((session) => activity.get(session.id).length > 0);
    const sessionIds = new Set(cohort.map((session) => session.id));
    const snapshotsBySession = new Map(cohort.map((session) => [session.id, []]));
    for (const snapshot of plotSnapshots) {
      const sessionId = metadataSessionId(snapshot);
      if (sessionIds.has(sessionId)) snapshotsBySession.get(sessionId).push(snapshot);
    }

    chains = [];
    exclusions = [];
    downstreamLinks = [];
    downstreamExclusions = [];
    const exclude = (session, exportSnapshot, reason, details = {}) => exclusions.push({
      scope: "plot",
      sessionId: session.id,
      documentId: session.document_id,
      episode: exportSnapshot?.episode_number ?? details.episode ?? null,
      exportId: exportSnapshot?.source_id ?? details.exportId ?? null,
      plotSnapshotId: exportSnapshot?.id ?? null,
      reason,
      ...details,
    });

    for (const session of cohort) {
      const sessionSnapshots = snapshotsBySession.get(session.id);
      const acceptedFinals = sessionSnapshots.filter((row) => {
        if (row.snapshot_kind !== "final_saved" || !inWindow(row.created_at, from, to)) return false;
        return safeJson(row.metadata_json, {}).finalAcceptance === true;
      });
      if (!acceptedFinals.length) {
        exclude(session, null, "session_without_accepted_final", { activityCount: activity.get(session.id).length });
        continue;
      }
      for (const saved of acceptedFinals) {
        const lineage = lineages.get(saved.lineage_id);
        const sameLineage = sessionSnapshots.filter((row) => row.lineage_id === saved.lineage_id && row.created_at <= saved.created_at);
        const first = sameLineage.find((row) => row.snapshot_kind === "first_generation") ?? null;
        const revision = saved.spine_revision_id
          ? revisions.find((row) => row.id === saved.spine_revision_id && row.document_id === saved.document_id && row.spine_id === saved.spine_id && row.episode_number === saved.episode_number) ?? null
          : null;

        let reason = null;
        if (!lineage || lineage.artifact_type !== "plot_lab_plot" || lineage.document_id !== session.document_id) reason = "lineage_document_mismatch";
        else if (!first) reason = "missing_first_generation";
        else if (saved.episode_number == null || !saved.source_id) reason = "missing_accepted_final_identity";
        else if ([first, saved].some((row) => row.snapshot_status !== "active")) reason = "snapshot_status_not_active";
        else if ([first, saved].some((row) => row.match_confidence !== "high" || /similarity/i.test(row.match_reason ?? ""))) reason = "similarity_only_match";
        else if (saved.spine_revision_id && !revision) reason = "missing_exact_spine_revision";
        else if (revision && revision.text_hash !== saved.text_hash) reason = "plot_revision_hash_mismatch";
        else if (first.created_at > saved.created_at) reason = "invalid_chain_order";

        const byId = new Map(sameLineage.map((row) => [row.id, row]));
        const pathIds = [];
        let cursor = saved;
        const seen = new Set();
        while (cursor && !seen.has(cursor.id)) {
          seen.add(cursor.id);
          pathIds.push(cursor.id);
          cursor = cursor.parent_snapshot_id ? byId.get(cursor.parent_snapshot_id) ?? null : null;
        }
        if (!reason && !pathIds.includes(first.id)) reason = "broken_parent_chain";
        const pathSnapshots = pathIds.map((id) => byId.get(id)).filter(Boolean);
        if (!reason && pathSnapshots.some((row) => row.snapshot_status !== "active")) reason = "snapshot_status_not_active";
        if (!reason && pathSnapshots.some((row) => row.match_confidence !== "high" || /similarity/i.test(row.match_reason ?? ""))) reason = "similarity_only_match";
        if (reason) {
          exclude(session, saved, reason, { lineageId: saved.lineage_id, spineId: saved.spine_id, spineRevisionId: saved.spine_revision_id, generationRunId: saved.generation_run_id });
          continue;
        }

        const interim = pathSnapshots.filter((row) => row.snapshot_kind === "interim_generation").reverse();
        const messageIds = new Set();
        const studioMessageIds = new Set();
        const directives = new Map();
        for (const snapshot of [first, ...interim, saved]) {
          const metadata = safeJson(snapshot.metadata_json, {});
          for (const id of Array.isArray(metadata.messageIds) ? metadata.messageIds : []) if (typeof id === "string") messageIds.add(id);
          for (const id of [metadata.studioUserMessageId, metadata.studioAssistantMessageId]) if (typeof id === "string") studioMessageIds.add(id);
          for (const directive of Array.isArray(metadata.writerDirectives) ? metadata.writerDirectives : []) {
            if (directive && typeof directive.id === "string" && typeof directive.instruction === "string") directives.set(directive.id, directive);
          }
        }
        const linkedMessages = messages.filter((row) => row.session_id === session.id && messageIds.has(row.id));
        const linkedStudioMessages = studioMessages
          .filter((row) => row.document_id === session.document_id && studioMessageIds.has(row.id))
          .map((row) => ({ ...row, metadata: safeJson(row.metadata, null) }));
        const decisionActions = actions
          .filter((row) => row.session_id === session.id && row.created_at >= first.created_at && row.created_at <= saved.created_at)
          .map((row) => ({
            id: row.id,
            kind: row.action_kind ?? null,
            status: row.status ?? null,
            request: safeJson(row.request_json, null),
            response: safeJson(row.response_json, null),
            createdAt: row.created_at,
            completedAt: row.completed_at ?? null,
          }));
        const feedbackRows = feedback.filter((row) => row.session_id === session.id);
        const interviewFeedback = feedbackRows.filter((row) => {
          const message = messages.find((candidate) => candidate.id === row.message_id);
          return /interview|question/i.test(message?.kind ?? "");
        });
        const outputFeedback = feedbackRows.filter((row) => !interviewFeedback.includes(row));
        chains.push({
          schemaVersion: 1,
          session: { id: session.id, documentId: session.document_id, phase: session.phase, status: session.status, createdAt: session.created_at, updatedAt: session.updated_at },
          identity: { lineageId: saved.lineage_id, episode: saved.episode_number, acceptanceActionId: saved.source_id, spineId: saved.spine_id, spineRevisionId: saved.spine_revision_id },
          plot: { firstGeneration: first, interimGenerations: interim, finalAccepted: saved, parentPath: pathIds },
          feedback: {
            revisionDirectives: [...directives.values()],
            attributedMessages: linkedMessages,
            studioTurns: linkedStudioMessages,
            individualActions: decisionActions,
            sessionPlotOutputFeedback: outputFeedback,
            interviewQuestionFeedback: interviewFeedback,
          },
          deterministicDiff: wordDiff(first.text_raw, saved.text_raw),
        });

        const exported = sessionSnapshots.find((row) =>
          row.snapshot_kind === "final_export" && row.lineage_id === saved.lineage_id &&
          row.created_at >= saved.created_at &&
          (!saved.spine_revision_id || row.spine_revision_id === saved.spine_revision_id)
        ) ?? null;
        if (!exported) continue;
        const matchingEvents = exportEvents.filter((event) =>
          event.document_id === exported.document_id && event.export_id === exported.source_id &&
          event.episode_number === exported.episode_number && event.spine_id === exported.spine_id &&
          event.spine_revision_id === exported.spine_revision_id && event.generation_run_id === exported.generation_run_id
        );
        const event = matchingEvents[0] ?? null;
        const run = generationRuns.find((row) => row.id === exported.generation_run_id && row.document_id === exported.document_id && row.spine_id === exported.spine_id && row.spine_revision_id === exported.spine_revision_id && row.target_episode_number === exported.episode_number) ?? null;
        const predefinedFinal = event ? allSnapshots.find((row) => row.id === event.snapshot_id && row.document_id === event.document_id) ?? null : null;
        const predefinedFirst = event ? allSnapshots.find((row) => row.document_id === event.document_id && row.snapshot_kind === "first_generation" && row.artifact_type === "predefined_episode" && row.generation_run_id === event.generation_run_id && row.episode_number === event.episode_number) ?? null : null;
        let downstreamReason = null;
        if (!exported.generation_run_id) downstreamReason = "missing_exact_generation_run";
        else if (!run) downstreamReason = "missing_exact_generation_run";
        else if (run.source_surface !== "predefined_lab") downstreamReason = "generation_run_surface_mismatch";
        else if (!event) downstreamReason = "missing_exact_export_event";
        else if (matchingEvents.length > 1) downstreamReason = "export_event_ambiguous";
        else if (!predefinedFinal || predefinedFinal.snapshot_kind !== "final_export") downstreamReason = "missing_exact_predefined_final";
        else if (predefinedFinal.text_hash !== event.text_hash || predefinedFinal.generation_run_id !== event.generation_run_id || predefinedFinal.episode_number !== event.episode_number) downstreamReason = "predefined_final_identity_mismatch";
        else if (!predefinedFirst) downstreamReason = "missing_exact_predefined_first";
        else if (predefinedFirst.created_at > event.created_at) downstreamReason = "invalid_downstream_chain_order";
        if (downstreamReason) {
          downstreamExclusions.push({
            scope: "downstream_predefined",
            sessionId: session.id,
            documentId: session.document_id,
            episode: exported.episode_number,
            exportId: exported.source_id,
            plotSnapshotId: exported.id,
            generationRunId: exported.generation_run_id,
            reason: downstreamReason,
          });
        } else {
          downstreamLinks.push({
            schemaVersion: 1,
            sessionId: session.id,
            documentId: session.document_id,
            episode: exported.episode_number,
            plotExportSnapshotId: exported.id,
            exportId: exported.source_id,
            generationRun: run,
            exportEvent: event,
            predefinedFirstGeneration: predefinedFirst,
            predefinedFinalExport: predefinedFinal,
            deterministicDiff: wordDiff(predefinedFirst.text_raw, predefinedFinal.text_raw),
          });
        }
      }
    }

    const eligibleSessions = new Set(chains.map((chain) => chain.session.id));
    const sessionsWithAcceptedFinals = new Set([
      ...chains.map((chain) => chain.session.id),
      ...exclusions.filter((item) => item.plotSnapshotId).map((item) => item.sessionId),
    ]);
    const sessionsWithExports = new Set(cohort.filter((session) => snapshotsBySession.get(session.id).some((row) => row.snapshot_kind === "final_export" && inWindow(row.created_at, from, to))).map((session) => session.id));
    coverage = {
      cohortSessions: cohort.length,
      trainingReadyChains: chains.length,
      trainingReadySessions: eligibleSessions.size,
      downstreamReadyLinks: downstreamLinks.length,
      downstreamExcludedLinks: downstreamExclusions.length,
      downstreamExclusionReasons: countBy(downstreamExclusions, "reason"),
      sessionsWithAcceptedFinalCandidate: sessionsWithAcceptedFinals.size,
      sessionsWithoutAcceptedFinalCandidate: cohort.length - sessionsWithAcceptedFinals.size,
      sessionsWithFinalExportCandidate: sessionsWithExports.size,
      sessionsWithoutFinalExportCandidate: cohort.length - sessionsWithExports.size,
      excludedCandidates: exclusions.length,
      exclusionReasons: countBy(exclusions, "reason"),
      activityEvents: [...activity.values()].reduce((sum, rows) => sum + rows.length, 0),
      activityKinds: countBy([...activity.values()].flat(), "kind"),
    };
    manifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      window: { from: new Date(from * 1000).toISOString(), toExclusive: new Date(to * 1000).toISOString() },
      database: { path: resolvedDb, sha256Before: beforeHash },
      selection: "All Plot Lab sessions with session/message/output/feedback/job/action/snapshot activity in [from,to).",
      strictContract: "Primary training chains require exact document, session, lineage, episode, approval action, parent, status, and time relationships. Downstream export evidence separately requires exact spine, revision, generation-run, and export relationships; no episode-only or similarity fallback.",
      cohort: cohort.map((session) => ({ sessionId: session.id, documentId: session.document_id, activity: activity.get(session.id) })),
      artifacts: OUTPUT_FILES,
    };
  } finally {
    db.close();
  }
  const afterHash = hashFile(resolvedDb);
  if (afterHash !== beforeHash) throw new Error("Input database changed during the read-only training run");
  manifest.database.sha256After = afterHash;
  manifest.database.unchanged = true;
  fs.mkdirSync(resolvedOut, { recursive: true });
  fs.writeFileSync(path.join(resolvedOut, "cohort-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  fs.writeFileSync(path.join(resolvedOut, "coverage.json"), `${JSON.stringify(coverage, null, 2)}\n`, { flag: "wx" });
  fs.writeFileSync(path.join(resolvedOut, "training-chains.jsonl"), chains.map((row) => JSON.stringify(row)).join("\n") + (chains.length ? "\n" : ""), { flag: "wx" });
  fs.writeFileSync(path.join(resolvedOut, "exclusions.json"), `${JSON.stringify(exclusions, null, 2)}\n`, { flag: "wx" });
  fs.writeFileSync(path.join(resolvedOut, "analysis.json"), `${JSON.stringify(makeAnalysis(chains, exclusions), null, 2)}\n`, { flag: "wx" });
  return { manifest, coverage, chains, exclusions, outDir: resolvedOut };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const from = parseBoundary(options.from, "--from");
  const to = parseBoundary(options.to, "--to");
  if (from >= to) throw new Error("--from must be earlier than --to");
  const result = collectTrainingRun({ dbPath: options.db, from, to, outDir: options.out });
  console.log(JSON.stringify({ outDir: result.outDir, ...result.coverage }, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

module.exports = { collectTrainingRun, makeAnalysis, metadataSessionId, parseArgs, parseBoundary, wordDiff };
