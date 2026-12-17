import assert from "node:assert/strict";

import { tiptapJsonToTagged } from "../src/lib/ai/context-engine";
import { taggedToTiptapJson } from "../src/lib/ai/tagged-tiptap";
import { filterTiptapEpisodesByRange } from "../src/lib/export/tiptap-parser";

function filterTagged(tagged: string, from: number, to: number): string {
  const filtered = filterTiptapEpisodesByRange(
    taggedToTiptapJson(tagged),
    { from, to }
  );
  return tiptapJsonToTagged(filtered);
}

const landscape = `[H1] Landscape Movie
[P] Series export note
[H1] CHAPTER 1
[P] Chapter one setup
[H3] EPISODE 1
[P] Episode one
[H3] EPISODE 5
[P] Episode five
[H2] CHAPTER 2: The Crash
[P] Chapter two setup
[H3] EPISODE 6
[P] Episode six
[H3] EPISODE 7
[P] Episode seven
[H3] EPISODE 8
[P] Episode eight
[H3] EPISODE 10
[P] Episode ten
[H3] CHAPTER 3
[H3] EPISODE 11
[P] Episode eleven`;

const chapterTwo = filterTagged(landscape, 6, 10);
assert.match(chapterTwo, /\[H2\] CHAPTER 2: The Crash/);
assert.match(chapterTwo, /\[P\] Chapter two setup/);
assert.match(chapterTwo, /\[H3\] EPISODE 6/);
assert.match(chapterTwo, /\[H3\] EPISODE 10/);
assert.doesNotMatch(chapterTwo, /CHAPTER 1/);
assert.doesNotMatch(chapterTwo, /EPISODE 5/);
assert.doesNotMatch(chapterTwo, /CHAPTER 3/);
assert.equal(
  chapterTwo.match(/CHAPTER 2/g)?.length,
  1,
  "A selected chapter heading must be emitted once"
);

const middleOfChapterTwo = filterTagged(landscape, 7, 8);
assert.match(middleOfChapterTwo, /CHAPTER 2: The Crash/);
assert.match(middleOfChapterTwo, /Chapter two setup/);
assert.doesNotMatch(middleOfChapterTwo, /EPISODE 6/);
assert.match(middleOfChapterTwo, /EPISODE 7/);
assert.match(middleOfChapterTwo, /EPISODE 8/);

const chapterOne = filterTagged(landscape, 1, 5);
assert.match(chapterOne, /CHAPTER 1/);
assert.doesNotMatch(chapterOne, /CHAPTER 2/);

const crossingBoundary = filterTagged(landscape, 5, 6);
const chapterOneIndex = crossingBoundary.indexOf("CHAPTER 1");
const episodeFiveIndex = crossingBoundary.indexOf("EPISODE 5");
const chapterTwoIndex = crossingBoundary.indexOf("CHAPTER 2");
const episodeSixIndex = crossingBoundary.indexOf("EPISODE 6");
assert.ok(
  chapterOneIndex < episodeFiveIndex &&
    episodeFiveIndex < chapterTwoIndex &&
    chapterTwoIndex < episodeSixIndex,
  "Chapter boundaries must remain in document order"
);

const vertical = `[H1] Vertical Story
[P] Series export note
[H3] EPISODE 1
[P] Episode one
[H3] EPISODE 2
[P] Episode two`;
const verticalEpisodeTwo = filterTagged(vertical, 2, 2);
assert.match(verticalEpisodeTwo, /Vertical Story/);
assert.match(verticalEpisodeTwo, /Series export note/);
assert.doesNotMatch(verticalEpisodeTwo, /EPISODE 1/);
assert.match(verticalEpisodeTwo, /EPISODE 2/);

const originalJson = taggedToTiptapJson(landscape);
assert.equal(filterTiptapEpisodesByRange(originalJson), originalJson);
assert.equal(
  filterTiptapEpisodesByRange("not-json", { from: 6, to: 10 }),
  "not-json"
);

console.log("Writer export range checks passed.");
