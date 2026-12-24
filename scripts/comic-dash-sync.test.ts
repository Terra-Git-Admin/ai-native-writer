import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { comicDashPackageBindingIssue, validateComicDashSyncPackage } from "../src/lib/comic-dash-sync/contracts";
import { detectEpisodeContentChanges } from "../src/lib/comic-dash-sync/content-intelligence";
import { canonicalJson, syncHash } from "../src/lib/comic-dash-sync/canonical-json";
import { parseComicDashSyncLink } from "../src/lib/comic-dash-sync/link";
import {
  parseWriterDocument,
  mergeManagedEntitySection,
  projectCharacter,
  projectEpisode,
  projectLocation,
  serializeDocument,
} from "../src/lib/comic-dash-sync/sections";
import { ensureEntitySectionUids, parseWriterEntityItems } from "../src/lib/export/tiptap-parser";
import { applyDialogueChanges, diffDialogue, extractComicDashContent, extractComicDashDialogue, extractWriterContent, extractWriterDialogue } from "../src/lib/comic-dash-sync/dialogue-diff";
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
    { sourceBlockId: "b1", order: 0, type: "action" as const, text: "She raises the key.", speakerKey: null, speakerName: null, delivery: null },
    { sourceBlockId: "b2", order: 1, type: "dialogue" as const, text: "Who is there?", speakerKey: "mira", speakerName: "MIRA", delivery: null },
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
      { sourceBlockId: "b1", order: 0, type: "action" as const, text: "She raises the key.", speakerKey: null, speakerName: null, delivery: null },
      { sourceBlockId: "b2", order: 1, type: "dialogue" as const, text: "Who is there?", speakerKey: "mira", speakerName: "MIRA", delivery: null },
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
const emptyTitlePackage = structuredClone(pkg);
emptyTitlePackage.content.predefinedEpisodes[0].title = "";
emptyTitlePackage.sync.packageHash = syncHash({
  ...emptyTitlePackage,
  sync: {
    id: emptyTitlePackage.sync.id,
    createdAt: emptyTitlePackage.sync.createdAt,
    expiresAt: emptyTitlePackage.sync.expiresAt,
  },
});
assert.equal(validateComicDashSyncPackage(emptyTitlePackage), emptyTitlePackage);
assert.equal(comicDashPackageBindingIssue(pkg, { syncId: "cdws_1", writerDocumentId: "writer_1" }), null);
assert.equal(comicDashPackageBindingIssue(pkg, { syncId: "cdws_other", writerDocumentId: "writer_1" }), "sync_id_mismatch");
assert.equal(comicDashPackageBindingIssue(pkg, { syncId: "cdws_1", writerDocumentId: "writer_other" }), "writer_document_mismatch");
assert.throws(() => validateComicDashSyncPackage({ ...pkg, schema: "wrong" }), /Unsupported/);
assert.throws(() => validateComicDashSyncPackage({
  ...pkg,
  content: { ...pkg.content, characters: [{ ...character, canonical: { ...character.canonical, name: "" } }] },
}), /canonical\.name/);
assert.throws(() => validateComicDashSyncPackage({
  ...pkg,
  content: {
    ...pkg.content,
    predefinedEpisodes: [{
      ...episode,
      writingBlocks: episode.writingBlocks.map((block) => ({ ...block, order: 0 })),
    }],
  },
}), /order must be unique/);
assert.equal(syncHash({ b: 2, a: 1 }), syncHash({ a: 1, b: 2 }));
assert.equal(
  canonicalJson({ aa: 2, aA: 1, nested: { a: 4, Z: 3 } }),
  '{"aA":1,"aa":2,"nested":{"Z":3,"a":4}}',
);

assert.deepEqual(
  parseComicDashSyncLink("https://stage-writer.plotpix.ai/doc/writer_1/comic-dash-sync#sync=cdws_1&code=one-time-code", "writer_1"),
  { syncId: "cdws_1", code: "one-time-code" }
);
assert.throws(
  () => parseComicDashSyncLink("https://writer.plotpix.ai/doc/writer_1/comic-dash-sync?code=leaked#sync=cdws_1", "writer_1"),
  /query string/
);
assert.throws(
  () => parseComicDashSyncLink("https://writer.plotpix.ai/doc/writer_other/comic-dash-sync#sync=cdws_1&code=one-time-code", "writer_1"),
  /different Writer document/
);
for (const route of [
  "../src/app/api/documents/[id]/comic-dash-sync/route.ts",
  "../src/app/api/documents/[id]/comic-dash-sync/[sessionId]/route.ts",
]) {
  const source = readFileSync(new URL(route, import.meta.url), "utf8");
  assert.match(source, /if \(!comicDashReverseSyncEnabled\(\)\).*404/);
}

const episodeNodes = projectEpisode(episode, "anwsec_existing");
const serializedEpisode = JSON.stringify(episodeNodes);
assert.ok(serializedEpisode.includes('MIRA: \\"Who is there?\\"'));
assert.doesNotMatch(serializedEpisode, /Mira reaches the locked room/);
assert.doesNotMatch(serializedEpisode, /Cliffhanger: The handle turns/);
const sceneEpisode = {
  ...episode,
  writingBlocks: [
    { sourceBlockId: "scene_1", sourceSequenceId: "scene_1", order: 0, type: "scene_heading" as const, text: "Warehouse · Night", speakerKey: null, speakerName: null, delivery: null },
    { sourceBlockId: "scene_1_dialogue", sourceSequenceId: "scene_1", order: 1, type: "dialogue" as const, text: "Not today.", speakerKey: "mira", speakerName: "MIRA", delivery: { parenthetical: "softly", tag: "tense" } },
    { sourceBlockId: "scene_1_vo", sourceSequenceId: "scene_1", order: 2, type: "voice_over" as const, text: "I should leave.", speakerKey: "mira", speakerName: "MIRA", delivery: { parenthetical: "quietly", tag: "afraid" } },
  ],
};
const sceneNodes = JSON.stringify(projectEpisode(sceneEpisode, "anwsec_scene"));
assert.match(sceneNodes, /Warehouse · Night/);
assert.match(sceneNodes, /softly/);
assert.match(sceneNodes, /tense/);
assert.match(sceneNodes, /Seq 1/);
assert.match(sceneNodes, /MIRA \(V\.O\., quietly\): I should leave\. \[afraid\]/);
assert.doesNotMatch(sceneNodes, /Visual: \| Dialogue:/);
assert.doesNotMatch(sceneNodes, /\| V\.O\.:/);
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
const preservedCharacter = mergeManagedEntitySection(
  [
    { type: "heading", attrs: { level: 2, anwSectionUid: "anwchar_mira" }, content: [{ type: "text", text: "Name: Mira" }] },
    { type: "paragraph", content: [{ type: "text", text: "Writer-only private note" }] },
    { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Comic Dash Design Reference" }] },
    { type: "paragraph", content: [{ type: "text", text: "Outfit: Original coat" }] },
  ],
  projectCharacter({ ...character, designReference: null }, "anwchar_mira")
);
assert.match(JSON.stringify(preservedCharacter), /Writer-only private note/);
assert.match(JSON.stringify(preservedCharacter), /Original coat/);
const uidPrepared = ensureEntitySectionUids(legacyCharacterDocument, "character");
assert.equal(uidPrepared.changed, true);
assert.equal(parseWriterEntityItems(uidPrepared.contentJson, "character").length, 1);

const writerDialogueNodes = [
  { type: "paragraph", content: [{ type: "text", text: 'MIRA (holding the key): "Who is there?" [guarded]' }] },
  { type: "paragraph", content: [{ type: "text", text: 'ILAN: "Open the door." [quiet]' }] },
];
const writerDialogue = extractWriterDialogue(writerDialogueNodes);
assert.deepEqual(writerDialogue.map((entry) => entry.text), ["Who is there?", "Open the door."]);
const currentWriterNodes = [
  { type: "paragraph", content: [{ type: "text", text: "Seq 1 \u2014 Warehouse | night | Mira" }] },
  { type: "paragraph", content: [{ type: "text", text: "(Drama: Mira enters under pressure.)" }] },
  { type: "paragraph", content: [{ type: "text", text: "(Visual: Mira raises the key.)" }] },
  { type: "paragraph", content: [{ type: "text", text: "(Intention: Mira wants to open the locked room.)" }] },
  { type: "paragraph", content: [{ type: "text", text: 'MIRA (holding the key): "Who is there?" [guarded]' }] },
  { type: "paragraph", content: [{ type: "text", text: "MIRA (V.O., quietly): I should leave. [afraid]" }] },
  { type: "paragraph", content: [{ type: "text", text: 'MIRA (V.O., over radio): "The guard is coming." [urgent]' }] },
];
const currentWriterContent = extractWriterContent(currentWriterNodes);
assert.deepEqual(
  currentWriterContent.map((entry) => entry.contentType),
  ["scene_heading", "note", "action", "note", "dialogue", "voice_over", "voice_over"]
);
const comicDashContentWithReturnedMarkers = extractComicDashContent([
  { sourceBlockId: "seq_1", sourceSequenceId: "seq_1", order: 0, type: "scene_heading", text: "Warehouse | night | Mira", speakerKey: null, speakerName: null, delivery: null },
  { sourceBlockId: "drama_1", sourceSequenceId: "seq_1", order: 1, type: "note", text: "(Drama: Mira enters under pressure.)", speakerKey: null, speakerName: null, delivery: null },
  { sourceBlockId: "visual_1", sourceSequenceId: "seq_1", order: 2, type: "action", text: "Mira raises the key.", speakerKey: null, speakerName: null, delivery: null },
  { sourceBlockId: "intention_1", sourceSequenceId: "seq_1", order: 3, type: "note", text: "(Intention: Mira wants to open the locked room.)", speakerKey: null, speakerName: null, delivery: null },
  { sourceBlockId: "fact_1", sourceSequenceId: "seq_1", order: 4, type: "note", text: "(Continuity Fact: Mira | Fact: The key is brass.)", speakerKey: null, speakerName: null, delivery: null },
]);
assert.deepEqual(
  comicDashContentWithReturnedMarkers.map((entry) => entry.text),
  ["Warehouse | night | Mira", "(Drama: Mira enters under pressure.)", "Mira raises the key.", "(Intention: Mira wants to open the locked room.)"],
  "Drama and Intention are syncable while Writer production facts stay protected"
);
assert.deepEqual(
  currentWriterContent.map((entry) => entry.text),
  ["Warehouse | night | Mira", "(Drama: Mira enters under pressure.)", "Mira raises the key.", "(Intention: Mira wants to open the locked room.)", "Who is there?", "I should leave.", "The guard is coming."]
);
const annotationBaselineBlocks = comicDashContentWithReturnedMarkers.map((entry, order) => ({
  sourceBlockId: entry.sourceBlockId!,
  sourceSequenceId: entry.sourceSequenceId,
  order,
  type: entry.contentType!,
  text: entry.text,
  speakerKey: null,
  speakerName: entry.speaker || null,
  delivery: entry.delivery,
}));
const annotationEpisode = {
  ...episode,
  writingBlocks: annotationBaselineBlocks.map((block) => block.sourceBlockId === "drama_1"
    ? { ...block, text: "(Drama: Mira realizes the guard has betrayed her.)" }
    : block),
  derivationContext: {
    ...episode.derivationContext,
    generatedBaselineWritingBlocks: annotationBaselineBlocks,
  },
};
const annotationChanges = detectEpisodeContentChanges({ episode: annotationEpisode, writerContent: currentWriterContent }).changes;
assert.equal(annotationChanges.length, 1);
assert.equal(annotationChanges[0].current?.text, "(Drama: Mira enters under pressure.)");
assert.equal(annotationChanges[0].incoming?.text, "(Drama: Mira realizes the guard has betrayed her.)");
const annotationApplied = JSON.stringify(applyDialogueChanges(currentWriterNodes, annotationChanges));
assert.match(annotationApplied, /\(Drama: Mira realizes the guard has betrayed her\.\)/);
assert.doesNotMatch(annotationApplied, /\(Drama: Mira enters under pressure\.\)/);
assert.equal(annotationApplied.match(/Drama:/g)?.length, 1);

const unstableAnnotationBaseline = [
  { ...annotationBaselineBlocks[0], order: 0 },
  { ...annotationBaselineBlocks[1], sourceBlockId: "drama_a", order: 1, text: "(Drama: Mira fears the guard.)" },
  { ...annotationBaselineBlocks[1], sourceBlockId: "drama_b", order: 2, text: "(Drama: Mira hides the key.)" },
];
const unstableAnnotationEpisode = {
  ...episode,
  writingBlocks: [
    unstableAnnotationBaseline[0],
    { ...unstableAnnotationBaseline[2], sourceBlockId: "drama_a", order: 1 },
    { ...unstableAnnotationBaseline[1], sourceBlockId: "drama_b", order: 2, text: "(Drama: Mira now trusts the guard.)" },
  ],
  derivationContext: { ...episode.derivationContext, generatedBaselineWritingBlocks: unstableAnnotationBaseline },
};
const unstableWriterNodes = [
  currentWriterNodes[0],
  { type: "paragraph", content: [{ type: "text", text: "(Drama: Mira fears the guard.)" }] },
  { type: "paragraph", content: [{ type: "text", text: "(Drama: Mira hides the key.)" }] },
];
const unstableChanges = detectEpisodeContentChanges({ episode: unstableAnnotationEpisode, writerContent: extractWriterContent(unstableWriterNodes) }).changes;
assert.deepEqual(unstableChanges.map((change) => change.kind).sort(), ["add", "move", "remove"]);
assert.ok(unstableChanges.every((change) => change.kind !== "edit"), "A neighbouring annotation ID must not edit the wrong Drama line");
const unstableApplied = JSON.stringify(applyDialogueChanges(unstableWriterNodes, unstableChanges));
assert.match(unstableApplied, /Mira now trusts the guard/);
assert.match(unstableApplied, /Mira hides the key/);
assert.doesNotMatch(unstableApplied, /Mira fears the guard/);
assert.equal(unstableApplied.match(/Drama:/g)?.length, 2);
const currentVisual = currentWriterContent.find((entry) => entry.contentType === "action")!;
const editedCurrentNodes = applyDialogueChanges(currentWriterNodes, [{
  kind: "edit",
  current: currentVisual,
  incoming: { ...currentVisual, text: "Mira lowers the key." },
  insertBeforeNodeIndex: null,
}]);
const editedCurrentJson = JSON.stringify(editedCurrentNodes);
assert.match(editedCurrentJson, /\(Visual: Mira lowers the key\.\)/);
assert.match(editedCurrentJson, /\(Drama: Mira enters under pressure\.\)/);
assert.match(editedCurrentJson, /\(Intention: Mira wants to open the locked room\.\)/);
assert.doesNotMatch(editedCurrentJson, /Visual: \| Dialogue:/);
const beatNodes = [{ type: "paragraph", content: [{ type: "text", text: "Visual: Mira raises the key. | Dialogue: MIRA: Who is there? | V.O.: Rain strikes the glass." }] }];
const writerContent = extractWriterContent(beatNodes);
assert.deepEqual(writerContent.map((entry) => entry.contentType), ["dialogue", "action", "voice_over"]);
const beatEdit = applyDialogueChanges(beatNodes, [{ kind: "edit", current: writerContent[1], incoming: { ...writerContent[1], text: "Mira drops the key." }, insertBeforeNodeIndex: null }]);
assert.match(JSON.stringify(beatEdit), /Visual: Mira drops the key\./);
assert.match(JSON.stringify(beatEdit), /Dialogue: MIRA: Who is there\?/);
const editedDialogue = extractComicDashDialogue([
  { sourceBlockId: "b1", order: 0, type: "dialogue", text: "Who are you?", speakerKey: "mira", speakerName: "MIRA", delivery: { parenthetical: "holding the key", tag: "guarded" } },
  { sourceBlockId: "b2", order: 1, type: "dialogue", text: "Open the door.", speakerKey: "ilan", speakerName: "ILAN", delivery: null },
]);
const editChanges = diffDialogue(writerDialogue, editedDialogue);
assert.equal(editChanges[0].kind, "edit");
const editedNodes = applyDialogueChanges(writerDialogueNodes, [editChanges[0]]);
assert.equal(editedNodes[0].content?.[0]?.text, 'MIRA (holding the key): "Who are you?" [guarded]');
const addChanges = diffDialogue(writerDialogue.slice(0, 1), extractComicDashDialogue([
  { sourceBlockId: "b1", order: 0, type: "dialogue", text: "Who is there?", speakerKey: "mira", speakerName: "MIRA", delivery: { parenthetical: "holding the key", tag: "guarded" } },
  { sourceBlockId: "b3", order: 1, type: "dialogue", text: "It is me.", speakerKey: "ilan", speakerName: "ILAN", delivery: null },
]));
assert.equal(addChanges[0].kind, "add");
const removeChanges = diffDialogue(writerDialogue, writerDialogue.slice(0, 1));
assert.equal(removeChanges[0].kind, "remove");

console.log("Comic Dash reverse-sync contract and projection tests passed.");

