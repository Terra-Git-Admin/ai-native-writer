import assert from "node:assert/strict";

import { validateComicDashSyncPackage } from "../src/lib/comic-dash-sync/contracts";
import { syncHash } from "../src/lib/comic-dash-sync/canonical-json";
import {
  parseWriterDocument,
  projectCharacter,
  projectEpisode,
  projectLocation,
  serializeDocument,
} from "../src/lib/comic-dash-sync/sections";
import { applyDialogueChanges, diffDialogue, extractComicDashDialogue, extractWriterContent, extractWriterDialogue } from "../src/lib/comic-dash-sync/dialogue-diff";
import type { ComicDashSyncPackage } from "../src/lib/comic-dash-sync/types";

const ref = {
  writerSectionUid: "anwsec_existing",
  writerItemNumber: 2,
  writerItemNameAtImport: "A Door Opens",
  writerBaselineHash: "a".repeat(64),
  importBatchId: "batch_1",
  importedAt: "2026-12-16T10:00:00.000Z",
};

const episode = {
  sourceEpisodeId: "cd_ep_2",
  order: 0,
  episodeNumber: 2,
  title: "A Door Opens",
  description: "Mira reaches the locked room.",
  cliffhanger: "The handle turns from inside.",
  writingBlocks: [
    { sourceBlockId: "b1", order: 0, type: "action" as const, text: "She raises the key.", speakerKey: null, speakerName: null },
    { sourceBlockId: "b2", order: 1, type: "dialogue" as const, text: "Who is there?", speakerKey: "mira", speakerName: "MIRA" },
  ],
  derivationContext: {
    pipelineKey: "writer_episode_to_comic_dash",
    promptTemplateKey: "episode_writing_blocks",
    promptVersion: "v1",
    transformationGoal: "Create editable Comic Dash writing blocks while preserving story content.",
    generatedAt: "2026-12-16T10:05:00.000Z",
    sourceContext: {
      writerEpisodeText: 'MIRA: "Who is there?"',
      characterCanon: ["Mira is a guarded locksmith."],
      locationCanon: ["The locked room is above the shop."],
      additionalInstructions: [],
    },
    generatedBaselineWritingBlocks: [
      { sourceBlockId: "b1", order: 0, type: "action" as const, text: "She raises the key.", speakerKey: null, speakerName: null },
      { sourceBlockId: "b2", order: 1, type: "dialogue" as const, text: "Who is there?", speakerKey: "mira", speakerName: "MIRA" },
    ],
  },
  writerSourceRef: ref,
  currentContentHash: "b".repeat(64),
};

const character = {
  sourceCharacterId: "cd_char_mira",
  order: 0,
  canonical: { name: "Mira", displayName: "Mira", role: "Lead", gender: "Woman", description: "A guarded locksmith." },
  designReference: { outfit: "Indigo work coat", colors: "Indigo and brass" },
  writerSourceRef: { ...ref, writerSectionUid: "anwchar_mira", writerItemNumber: null, writerItemNameAtImport: "Mira" },
  currentContentHash: "c".repeat(64),
};

const location = {
  sourceLocationId: "cd_loc_room",
  order: 0,
  canonical: { name: "Locked Room", description: "A sealed room above the shop.", aliases: ["Upstairs room"], tags: ["interior"] },
  designReference: { walls: "Dark green plaster", lighting: "Single skylight" },
  writerSourceRef: { ...ref, writerSectionUid: "anwloc_room", writerItemNumber: null, writerItemNameAtImport: "Locked Room" },
  currentContentHash: "d".repeat(64),
};

const pkg: ComicDashSyncPackage = {
  schema: "comic_dash.writer_sync",
  version: 1,
  sync: { id: "cdws_1", createdAt: "2026-12-16T10:30:15.482Z", expiresAt: "2026-12-16T14:30:15.482Z", packageHash: "e".repeat(64) },
  source: { scriptId: "story_1", revision: "rev_1", updatedAt: "2026-12-16T10:29:58.110Z" },
  target: { writerDocumentId: "writer_1" },
  content: { predefinedEpisodes: [episode], characters: [character], locations: [location] },
  tombstones: [],
  warnings: [],
};
pkg.sync.packageHash = syncHash({ ...pkg, sync: { id: pkg.sync.id, createdAt: pkg.sync.createdAt, expiresAt: pkg.sync.expiresAt } });

assert.equal(validateComicDashSyncPackage(pkg), pkg);
assert.throws(() => validateComicDashSyncPackage({ ...pkg, schema: "wrong" }), /Unsupported/);
assert.equal(syncHash({ b: 2, a: 1 }), syncHash({ a: 1, b: 2 }));

const episodeNodes = projectEpisode(episode, "anwsec_existing");
assert.match(JSON.stringify(episodeNodes), /MIRA: Who is there\?/);
assert.match(JSON.stringify(episodeNodes), /Cliffhanger: The handle turns/);
const episodeDocument = serializeDocument([], [episodeNodes]);
const parsedEpisode = parseWriterDocument(episodeDocument, "predefined_episode");
assert.equal(parsedEpisode.sections[0].uid, "anwsec_existing");
assert.equal(parsedEpisode.sections[0].key, "2");

const characterNodes = projectCharacter(character, "anwchar_mira");
assert.match(JSON.stringify(characterNodes), /Narrative Canon/);
assert.match(JSON.stringify(characterNodes), /Comic Dash Design Reference/);
assert.equal(parseWriterDocument(serializeDocument([], [characterNodes]), "character").sections[0].name, "Mira");
const legacyCharacterDocument = serializeDocument(
  [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Characters" }] }],
  [[{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Mira" }] }, { type: "paragraph", content: [{ type: "text", text: "Legacy description" }] }]]
);
assert.equal(parseWriterDocument(legacyCharacterDocument, "character").sections[0].name, "Mira");

const locationNodes = projectLocation(location, "anwloc_room");
assert.match(JSON.stringify(locationNodes), /Aliases: Upstairs room/);
assert.equal(parseWriterDocument(serializeDocument([], [locationNodes]), "location").sections[0].uid, "anwloc_room");

const writerDialogueNodes = [
  { type: "paragraph", content: [{ type: "text", text: 'MIRA (holding the key): "Who is there?" [guarded]' }] },
  { type: "paragraph", content: [{ type: "text", text: 'ILAN: "Open the door." [quiet]' }] },
];
const writerDialogue = extractWriterDialogue(writerDialogueNodes);
assert.deepEqual(writerDialogue.map((entry) => entry.text), ["Who is there?", "Open the door."]);
const beatNodes = [{ type: "paragraph", content: [{ type: "text", text: "Visual: Mira raises the key. | Dialogue: MIRA: Who is there? | V.O.: Rain strikes the glass." }] }];
const writerContent = extractWriterContent(beatNodes);
assert.deepEqual(writerContent.map((entry) => entry.contentType), ["dialogue", "action", "voice_over"]);
const beatEdit = applyDialogueChanges(beatNodes, [{ kind: "edit", current: writerContent[1], incoming: { ...writerContent[1], text: "Mira drops the key." }, insertBeforeNodeIndex: null }]);
assert.match(JSON.stringify(beatEdit), /Visual: Mira drops the key\./);
assert.match(JSON.stringify(beatEdit), /Dialogue: MIRA: Who is there\?/);
const editedDialogue = extractComicDashDialogue([
  { sourceBlockId: "b1", order: 0, type: "dialogue", text: "Who are you?", speakerKey: "mira", speakerName: "MIRA" },
  { sourceBlockId: "b2", order: 1, type: "dialogue", text: "Open the door.", speakerKey: "ilan", speakerName: "ILAN" },
]);
const editChanges = diffDialogue(writerDialogue, editedDialogue);
assert.equal(editChanges[0].kind, "edit");
const editedNodes = applyDialogueChanges(writerDialogueNodes, [editChanges[0]]);
assert.equal(editedNodes[0].content?.[0]?.text, 'MIRA (holding the key): "Who are you?" [guarded]');
const addChanges = diffDialogue(writerDialogue.slice(0, 1), extractComicDashDialogue([
  { sourceBlockId: "b1", order: 0, type: "dialogue", text: "Who is there?", speakerKey: "mira", speakerName: "MIRA" },
  { sourceBlockId: "b3", order: 1, type: "dialogue", text: "It is me.", speakerKey: "ilan", speakerName: "ILAN" },
]));
assert.equal(addChanges[0].kind, "add");
const removeChanges = diffDialogue(writerDialogue, writerDialogue.slice(0, 1));
assert.equal(removeChanges[0].kind, "remove");

console.log("Comic Dash reverse-sync contract and projection tests passed.");

