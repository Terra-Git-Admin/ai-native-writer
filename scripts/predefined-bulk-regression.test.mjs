import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildBulkPreview, parseEpisodeSections } from "../src/lib/predefined-bulk/catalog.ts";
import { buildFeedbackItemCopies, inferFeedbackTargets } from "../src/lib/predefined-bulk/feedback-targeting.ts";

function text(value) {
  return { type: "text", text: value };
}

function heading(value, uid) {
  return { type: "heading", attrs: { level: 3, ...(uid ? { anwSectionUid: uid } : {}) }, content: [text(value)] };
}

function paragraph(value) {
  return { type: "paragraph", content: [text(value)] };
}

function doc(nodes) {
  return JSON.stringify({ type: "doc", content: nodes });
}

const plots = doc([
  heading("Episode 1: Existing", "plot-1"), paragraph("The story is already scripted."),
  heading("Episode 2: Missing", "plot-2"), paragraph("A written plot with a reversal and cliffhanger."),
  heading("Episode 3: Empty", "plot-3"),
  heading("Episode 4: Later Gap", "plot-4"), paragraph("Another written plot after a gap."),
]);
const predefined = doc([
  heading("Episode 1: Existing", "predef-1"), paragraph("Seq 1 — Cafe | Day | Mina"), paragraph("(Visual: Mina works.)"),
]);

const sections = parseEpisodeSections(plots);
assert.deepEqual(sections.map((section) => section.episodeNumber), [1, 2, 4], "Only written plot bodies should be eligible catalog entries.");
assert.equal(sections[1].sectionUid, "plot-2");

const preview = buildBulkPreview(plots, predefined);
assert.deepEqual(preview.eligible.map((section) => section.episodeNumber), [2, 4]);
assert.deepEqual(preview.skipped.map((section) => section.episodeNumber), [1]);
assert.deepEqual(preview.issues, []);
assert.equal(preview.planHash.length, 64);

const duplicate = buildBulkPreview(
  doc([heading("Episode 2: A"), paragraph("First."), heading("Episode 2: B"), paragraph("Second.")]),
  null,
);
assert.match(duplicate.issues.join(" "), /Duplicate Microdrama Plot episode numbers: 2/);

const malformed = buildBulkPreview(doc([paragraph("A plot without an episode heading.")]), null);
assert.match(malformed.issues.join(" "), /no numbered episode headings/i);

const stagedItems = [
  { episodeNumber: 12, episodeTitle: "Episode 12: The Ledger", draftText: "Episode 12\n\nSeq 1 — Office\nMina opens the red ledger." },
  { episodeNumber: 13, episodeTitle: "Episode 13: A Quiet Warning", draftText: "Episode 13\n\nSeq 1 — Hall\nJae warns Mina to leave." },
  { episodeNumber: 14, episodeTitle: "Episode 14: The Answer", draftText: "Episode 14\n\nSeq 1 — Roof\nMina gives Jae her answer." },
];
assert.deepEqual(inferFeedbackTargets("Revise Episode 13.", stagedItems).episodeNumbers, [13]);
assert.deepEqual(inferFeedbackTargets("Revise Episodes 12–14.", stagedItems).episodeNumbers, [12, 13, 14]);
assert.deepEqual(inferFeedbackTargets("Tighten 12-13 without changing the ending.", stagedItems).episodeNumbers, [12, 13]);
assert.deepEqual(inferFeedbackTargets("The Ledger needs a sharper ending.", stagedItems).episodeNumbers, [12]);
assert.deepEqual(inferFeedbackTargets('Change the line "Jae warns Mina to leave".', stagedItems).episodeNumbers, [13]);
assert.deepEqual(
  inferFeedbackTargets("Make the whole batch less repetitive.", stagedItems),
  { episodeNumbers: [12, 13, 14], defaultedToAll: true, reason: "entire_batch" },
);
const copied = buildFeedbackItemCopies(stagedItems, [13]);
assert.equal(copied[0].draftText, stagedItems[0].draftText, "Unaffected drafts must be byte-identical.");
assert.equal(copied[0].revisionStatus, "unchanged");
assert.equal(copied[1].revisionStatus, null);

const service = await readFile(new URL("../src/lib/predefined-bulk/service.ts", import.meta.url), "utf8");
const workspace = await readFile(new URL("../src/components/labs/PredefinedBulkWorkspace.tsx", import.meta.url), "utf8");
const stageWorkspace = await readFile(new URL("../src/components/labs/PredefinedLabStageWorkspace.tsx", import.meta.url), "utf8");
const editRoute = await readFile(new URL("../src/app/api/ai/edit/route.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../drizzle/0018_glorious_king_cobra.sql", import.meta.url), "utf8");
const enhancementMigration = await readFile(new URL("../drizzle/0019_predefined_bulk_enhancement.sql", import.meta.url), "utf8");
const workflowV2Migration = await readFile(new URL("../drizzle/0022_motionless_onslaught.sql", import.meta.url), "utf8");

assert.match(service, /previousEpisodePolicy: "all_earlier"/);
assert.match(service, /predef_lab_beats[\s\S]*predef_lab_dialogue_design[\s\S]*predef_lab_draft/);
assert.match(service, /invalidDraftAtSave[\s\S]*draftOutput:\s*invalidDraftAtSave\s*\?\s*null/);
assert.match(service, /captureTextSnapshot/);
assert.match(service, /anwSpineRevisionId: input\.spineRevisionId/);
assert.match(service, /spineRevisionId: generated\.spineRevisionId/);
assert.match(service, /capturePredefinedTiptapSnapshots/);
assert.match(service, /SOURCE_CHANGED/);
assert.match(service, /status: "paused"/);
assert.match(service, /createPredefinedBulkEnhancementRun/);
assert.match(service, /createPredefinedBulkFeedbackRun/);
assert.match(service, /approvePredefinedBulkRun/);
assert.match(service, /workflowVersion: 2/);
assert.match(service, /revisionStatus: "feedback_failed"/);
assert.match(service, /capturePredefinedTiptapSnapshots/);
assert.match(service, /run\.runKind === "enhance"/);
assert.match(service, /validateDialogueEnhancement/);
assert.match(service, /validateNewPredefinedDraft/);
assert.match(service, /predefined_bulk\.intention_contract_warning/);
assert.match(service, /predefined_bulk\.intention_coverage_warning/);
assert.match(service, /mode: "predef_lab_intention_repair"/);
assert.match(service, /## Final Source Authority Recheck/);
assert.match(service, /input\.mode === "predef_lab_dialogue_design" \|\| input\.mode === "predef_lab_intention_repair"/);
assert.match(service, /predefined_bulk\.intention_repair_rejected/);
assert.match(service, /predefined_bulk\.intention_repair_failed/);
assert.match(service, /predefined_bulk\.annotation_regeneration_requested/);
assert.match(service, /Visual count is not capped/);
assert.doesNotMatch(service, /Predefined draft failed validation/);
assert.match(service, /validateVisualEnhancement/);
assert.match(service, /getAIModel\("gemini-3\.1-pro-preview", true\)/);
assert.match(service, /replaceEpisodeSectionContent/);
assert.match(service, /onError: \(\{ error \}\)/, "Streaming provider failures must be captured instead of becoming empty-output errors.");
assert.match(service, /API key is invalid\. Update it in Admin Settings/, "Invalid Gemini credentials must produce an actionable paused-run message.");
assert.match(workspace, /Generate missing episodes/);
assert.match(workspace, /role="status" aria-atomic="true"/);
assert.match(workspace, /Retry episode/);
assert.match(workspace, /Stop bulk generation/);
assert.match(workspace, /Enhance generated episodes/);
assert.match(workspace, /Review feedback scope/);
assert.match(workspace, /Approve &amp; move to Predefined Episodes/);
assert.match(workspace, /Feedback failed — previous draft retained/);
assert.match(workspace, /copied byte-for-byte/);
assert.match(workspace, /Gemini 3\.1 Pro/);
assert.match(service, /modelId: "gemini-3\.1-pro-preview"/);
assert.match(service, /getAIModel\("gemini-3\.1-pro-preview", true\)/);
assert.match(stageWorkspace, /Single episode/);
assert.match(stageWorkspace, /Bulk generate/);
assert.match(editRoute, /PREDEFINED_BULK_ACTIVE/);
assert.match(editRoute, /"predef_lab_intention_repair"/);
assert.match(migration, /CREATE TABLE `predefined_bulk_runs`/);
assert.match(migration, /CREATE TABLE `predefined_bulk_run_items`/);
assert.doesNotMatch(migration, /CREATE TABLE `ad_/);
assert.doesNotMatch(migration, /ALTER TABLE `plot_lab_/);
assert.match(enhancementMigration, /ALTER TABLE `predefined_bulk_runs` ADD `run_kind`/);
assert.match(enhancementMigration, /ALTER TABLE `predefined_bulk_runs` ADD `source_run_id`/);
assert.doesNotMatch(enhancementMigration, /ALTER TABLE `tabs`/);
assert.match(workflowV2Migration, /ADD `workflow_version` integer DEFAULT 1 NOT NULL/);
assert.match(workflowV2Migration, /ADD `feedback_text` text/);
assert.match(workflowV2Migration, /ADD `confirmed_episode_targets` text/);
assert.match(workflowV2Migration, /ADD `approved_by` text/);
assert.match(workflowV2Migration, /ADD `approved_at` integer/);
assert.match(workflowV2Migration, /ADD `approval_metadata` text/);
assert.match(workflowV2Migration, /ADD `revision_status` text/);

console.log("Predefined bulk generation regression checks passed.");
