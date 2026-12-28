import Database from "better-sqlite3";
import path from "node:path";

// Disposable localhost QA data only. This script must never target production.
if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to seed a production environment.");
}
if (process.env.CONFIRM_LOCAL_CANVAS_SEED !== "YES") {
  throw new Error("Set CONFIRM_LOCAL_CANVAS_SEED=YES for this disposable test fixture.");
}

const workspaceId = "vbOObFtzoueS";
const messageId = "k2cbg1M5BUJ0";
const database = new Database(path.resolve("data", "writer.db"));
const row = database
  .prepare(
    "select metadata from studio_messages where id = ? and workspace_id = ? and role = 'assistant'",
  )
  .get(messageId, workspaceId);

if (!row?.metadata) throw new Error("Disposable Prince Canvas message was not found.");
const metadata = JSON.parse(row.metadata);
const existing = metadata.studioCanvas;
if (!existing || existing.title !== "Prince: Episodes 1-8") {
  throw new Error("Refusing to update an unexpected Canvas fixture.");
}

const characterIds = {
  b1: ["karin", "yuji"],
  b2: ["karin", "yuji"],
  b3: ["karin", "yuji"],
  b4: ["karin", "yuji"],
  b5: ["yuji", "karin"],
  b6: ["goro", "yuji"],
  b7: ["karin", "yuji"],
  b8: ["kai", "yuji"],
  b9: ["goro", "karin", "yuji"],
  b10: ["yuji", "karin"],
  b11: ["karin", "yuji"],
  b12: ["kai", "yoko", "yuji"],
  b13: ["yuji", "karin", "kai", "yoko"],
  b14: ["karin", "yuji"],
};

const threadMovements = {
  b1: [["romance_intimacy", "setup"], ["identity_belonging", "setup"]],
  b2: [["danger_survival", "advance"], ["romance_intimacy", "advance"]],
  b3: [["danger_survival", "complicate"], ["sacrifice_moral_choice", "setup"]],
  b4: [["secret_deception", "setup"], ["betrayal_trust", "complicate"]],
  b5: [["secret_deception", "payoff"], ["identity_belonging", "complicate"]],
  b6: [["investigation_mystery", "advance"], ["family_loyalty", "setup"]],
  b7: [["romance_intimacy", "advance"]],
  b8: [["family_loyalty", "advance"]],
  b9: [["family_loyalty", "payoff"]],
  b10: [["romance_intimacy", "advance"], ["world_institutional_pressure", "setup"]],
  b11: [["romance_intimacy", "advance"]],
  b12: [["secret_deception", "complicate"], ["betrayal_trust", "setup"]],
  b13: [["secret_deception", "advance"], ["world_institutional_pressure", "complicate"]],
  b14: [["sacrifice_moral_choice", "payoff"], ["danger_survival", "reverse"]],
};

const driverCharacterIds = {
  b1: "karin", b2: "karin", b3: "karin", b4: "karin",
  b5: "yuji", b6: "goro", b7: "karin", b8: "kai",
  b9: "goro", b10: "yuji", b11: "karin", b12: "kai",
  b13: "yuji", b14: "karin",
};

const sourceIds = ["prince-e1-e8"];
const link = (id, type, fromBeatId, toBeatId, grounding = "source", threadType = null) => ({
  id,
  type,
  fromBeatId,
  toBeatId,
  threadType,
  sourceIds,
  grounding,
});

const canvas = {
  ...existing,
  schemaVersion: 3,
  summary:
    "Protection, deception, and attachment pull Karin into Yuji's dangerous return to court.",
  characters: [
    { id: "karin", label: "Karin", order: 1 },
    { id: "yuji", label: "Yuji", order: 2 },
    { id: "goro", label: "Goro", order: 3 },
    { id: "kai", label: "Kai", order: 4 },
    { id: "yoko", label: "Yoko", order: 5 },
  ],
  beats: existing.beats.map((beat) => ({
    ...beat,
    characterIds: characterIds[beat.id] ?? [],
    driverCharacterId: driverCharacterIds[beat.id] ?? null,
    primaryThreadType: threadMovements[beat.id]?.[0]?.[0] ?? "danger_survival",
    threadMovements: (threadMovements[beat.id] ?? []).map(
      ([threadType, movement]) => ({ threadType, movement }),
    ),
  })),
  links: [
    link("l1", "causes", "b1", "b2"),
    link("l2", "causes", "b2", "b3"),
    link("l3", "causes", "b3", "b4"),
    link("l4", "complicates", "b4", "b5"),
    link("l5", "setup_payoff", "b4", "b5", "source", "secret_deception"),
    link("l6", "motivates", "b5", "b7", "inference"),
    link("l7", "causes", "b6", "b9"),
    link("l8", "setup_payoff", "b6", "b9", "source", "family_loyalty"),
    link("l9", "motivates", "b7", "b10", "inference"),
    link("l10", "motivates", "b10", "b11"),
    link("l11", "causes", "b11", "b13"),
    link("l12", "complicates", "b12", "b13"),
    link("l13", "causes", "b13", "b14", "inference"),
    link("l14", "setup_payoff", "b3", "b14", "source", "sacrifice_moral_choice"),
  ],
  spineBeatIds: ["b1", "b2", "b3", "b5", "b7", "b10", "b11", "b14"],
};

const beatIds = new Set(canvas.beats.map((beat) => beat.id));
const knownCharacters = new Set(canvas.characters.map((character) => character.id));
for (const beat of canvas.beats) {
  if (!beat.threadMovements.length || beat.threadMovements.length > 2) {
    throw new Error(`Invalid movements for ${beat.id}.`);
  }
  if (beat.characterIds.some((id) => !knownCharacters.has(id))) {
    throw new Error(`Unknown character on ${beat.id}.`);
  }
}
for (const item of canvas.links) {
  if (!beatIds.has(item.fromBeatId) || !beatIds.has(item.toBeatId)) {
    throw new Error(`Unknown beat on ${item.id}.`);
  }
}

metadata.studioCanvas = canvas;
metadata.studioCanvasStatus = "ready";
metadata.promptProvenance = {
  id: "studio_canvas",
  version: "v3.0-local-test-fixture",
  source: "local_test_fixture",
};

database
  .prepare("update studio_messages set content = ?, metadata = ? where id = ?")
  .run(canvas.summary, JSON.stringify(metadata), messageId);
const legacyMessage = database
  .prepare(
    "select metadata from ai_chat_history where id = ? and document_id = ? and mode = 'studio' and role = 'assistant'",
  )
  .get(messageId, "8PuqHPeXc65o");
if (!legacyMessage?.metadata) {
  throw new Error("Disposable Prince document Studio message was not found.");
}
const legacyMetadata = JSON.parse(legacyMessage.metadata);
if (legacyMetadata.studioCanvas?.title !== "Prince: Episodes 1-8") {
  throw new Error("Refusing to update an unexpected document Studio fixture.");
}
legacyMetadata.studioCanvas = canvas;
legacyMetadata.studioCanvasStatus = "ready";
legacyMetadata.promptProvenance = metadata.promptProvenance;
database
  .prepare("update ai_chat_history set content = ?, metadata = ? where id = ?")
  .run(canvas.summary, JSON.stringify(legacyMetadata), messageId);
database.close();

console.log(
  JSON.stringify({
    fixture: "Prince Episodes 1-8 (disposable local test data)",
    documentId: "8PuqHPeXc65o",
    schemaVersion: canvas.schemaVersion,
    beats: canvas.beats.length,
    links: canvas.links.length,
  }),
);
