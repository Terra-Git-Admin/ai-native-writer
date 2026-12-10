import assert from "node:assert/strict";
import path from "node:path";
import { eq } from "drizzle-orm";

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_PATH: path.join(process.cwd(), ".tmp", `predefined-bulk-v2-${process.pid}.db`),
});

async function main() {
const [{ db }, schema, catalog, service] = await Promise.all([
  import("../src/lib/db/index"),
  import("../src/lib/db/schema"),
  import("../src/lib/predefined-bulk/catalog"),
  import("../src/lib/predefined-bulk/service"),
]);

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string, uid: string) => ({
  type: "heading",
  attrs: { level: 3, anwSectionUid: uid },
  content: [text(value)],
});
const paragraph = (value: string) => ({ type: "paragraph", content: [text(value)] });
const tiptap = (nodes: Array<Record<string, unknown>>) => JSON.stringify({ type: "doc", content: nodes });

function validDraft(episode: number, marker: string) {
  const detail = `${marker} Mina studies the ledger while Jae watches her decide what to reveal. `;
  return `Episode ${episode}\n\nSeq 1 — Office | Day | Mina, Jae\n(Visual: Mina opens the ledger and traces the missing entry.)\nMINA: "This account was changed after midnight." [controlled]\nJAE: "Then someone expected us not to look." [quiet]\n(Visual: Mina turns the page, finds the torn edge, and slides the book toward Jae.)\n${detail.repeat(8)}`;
}

service.setPredefinedBulkStageGeneratorForTests(async ({ mode, context }) => {
  const episode = Number(context.match(/(?:\[H3\]\s*)?Episode\s+(\d+)/i)?.[1] ?? 1);
  if (mode === "predef_lab_beats") return `Episode ${episode} key beats`;
  if (mode === "predef_lab_dialogue_design") return `Episode ${episode} dialogue design`;
  if (mode === "predef_lab_iterate") {
    if (episode === 3) throw new Error("Mock revision failure");
    return validDraft(episode, "REVISED");
  }
  return validDraft(episode, "BASE");
});

const userId = "smoke-user";
const documentId = "smoke-document";
const plotTabId = "smoke-plots";
const predefinedTabId = "smoke-predefined";
const plotContent = tiptap([
  heading("Episode 1: The Ledger", "plot-1"), paragraph("Mina finds a changed account and confronts Jae."),
  heading("Episode 2: The Warning", "plot-2"), paragraph("Jae warns Mina that the owner is watching them."),
  heading("Episode 3: The Answer", "plot-3"), paragraph("Mina decides to expose the missing payment."),
]);
const emptyPredefined = tiptap([]);

await db.insert(schema.users).values({ id: userId, email: "bulk-smoke@example.com", role: "admin" });
await db.insert(schema.documents).values({
  id: documentId,
  title: "Bulk workflow v2 smoke",
  ownerId: userId,
  activeTabId: plotTabId,
  orientation: "portrait",
});
await db.insert(schema.tabs).values([
  { id: plotTabId, documentId, title: "Microdrama Plots", type: "microdrama_plots", position: 1, isProtected: true, content: plotContent },
  { id: predefinedTabId, documentId, title: "Predefined Episodes", type: "predefined_episodes", position: 2, isProtected: true, content: emptyPredefined },
]);

async function waitForRun(runId: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const run = await service.getPredefinedBulkRun(documentId, runId);
    if (["completed", "approved", "paused"].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${runId}`);
}

const preview = await service.getPredefinedBulkPreview(documentId);
const generated = await service.createPredefinedBulkRun({
  documentId,
  userId,
  modelId: "mock-model",
  thinking: false,
  planHash: preview.preview.planHash,
});
const staged = await waitForRun(generated.id);
assert.equal(staged.status, "completed");
assert.equal(staged.workflowVersion, 2);
assert.equal(staged.items.length, 3);
assert.ok(staged.items.every((item) => item.draftText?.includes("BASE")));

const beforeApproval = await db.query.tabs.findFirst({ where: eq(schema.tabs.id, predefinedTabId) });
assert.equal(beforeApproval?.content, emptyPredefined, "Workflow-v2 generation must not write canonical episodes.");

const feedback = await service.createPredefinedBulkFeedbackRun({
  documentId,
  userId,
  sourceRunId: staged.id,
  feedback: "Revise Episodes 2–3.",
  confirmedEpisodeNumbers: [2, 3],
});
const revised = await waitForRun(feedback.id);
assert.equal(revised.status, "completed");
assert.equal(revised.items[0].revisionStatus, "unchanged");
assert.equal(revised.items[0].draftText, staged.items[0].draftText, "Unaffected Episode 1 must remain byte-identical.");
assert.equal(revised.items[1].revisionStatus, "revised");
assert.match(revised.items[1].draftText ?? "", /REVISED/);
assert.equal(revised.items[2].revisionStatus, "feedback_failed");
assert.equal(revised.items[2].draftText, staged.items[2].draftText, "Failed feedback must retain the previous draft.");

const approved = await service.approvePredefinedBulkRun(documentId, revised.id, userId);
assert.equal(approved.status, "approved");
const canonical = await db.query.tabs.findFirst({ where: eq(schema.tabs.id, predefinedTabId) });
assert.deepEqual(catalog.parseEpisodeSections(canonical?.content ?? null).map((episode) => episode.episodeNumber), [1, 2, 3]);
const versions = await db.query.documentVersions.findMany({
  where: eq(schema.documentVersions.documentId, documentId),
});
assert.equal(versions.length, 1, "Approval should create one version checkpoint.");

service.setPredefinedBulkStageGeneratorForTests(null);
console.log("Predefined bulk workflow-v2 mocked-provider smoke passed.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
