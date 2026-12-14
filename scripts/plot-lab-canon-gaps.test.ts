import assert from "node:assert/strict";
import { firstMissingEpisodeNumberAtOrAfter, missingEpisodeNumbers } from "../src/lib/plot-lab-v2/season-plan-contracts";
import { analyzeSeasonPlanEpisodeContext } from "../src/lib/plot-lab-v2/season-plan-source";

function tiptapEpisodes(numbers: number[], monetizationEpisode?: number) {
  return JSON.stringify({
    type: "doc",
    content: numbers.flatMap((number) => [
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: `Episode ${number}${number === monetizationEpisode ? " · Monetization turn" : ""}` }] },
      { type: "paragraph", content: [{ type: "text", text: `Canonical plot ${number}.` }] },
    ]),
  });
}

const canonicalNumbers = [
  ...Array.from({ length: 9 }, (_, index) => index + 1),
  ...Array.from({ length: 14 }, (_, index) => index + 20),
];
const sparse = analyzeSeasonPlanEpisodeContext(tiptapEpisodes(canonicalNumbers), 35);

assert.equal(sparse.latest, 33);
assert.equal(sparse.continuationEpisode, 10);
assert.equal(sparse.continuationAnchorEpisode, 9);
assert.deepEqual(sparse.issues, []);
assert.deepEqual(missingEpisodeNumbers(sparse.snapshots.map((episode) => episode.number), 33), Array.from({ length: 10 }, (_, index) => index + 10));
assert.equal(firstMissingEpisodeNumberAtOrAfter(canonicalNumbers, 10), 10);

const empty = analyzeSeasonPlanEpisodeContext(null, 35);
assert.equal(empty.continuationEpisode, 1);
assert.equal(firstMissingEpisodeNumberAtOrAfter([], 1), 1);
assert.deepEqual(missingEpisodeNumbers([], 8, 1), [1, 2, 3, 4, 5, 6, 7, 8]);

const episodeOneOnly = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([1]), 35);
assert.equal(episodeOneOnly.continuationEpisode, 2);
assert.equal(firstMissingEpisodeNumberAtOrAfter([1], 2), 2);

const contiguous = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([1, 2, 3, 4, 5, 6, 7, 8]), 35);
assert.equal(contiguous.continuationEpisode, 9);
assert.equal(firstMissingEpisodeNumberAtOrAfter(contiguous.snapshots.map((episode) => episode.number), 9), 9);

const tagged = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 8), 35);
assert.equal(tagged.monetizationEpisode, 8);
assert.equal(tagged.continuationEpisode, 11);

assert.equal(firstMissingEpisodeNumberAtOrAfter([1, 2, 3, 4, 5, 8, 9, 20, 21], 6), 6);
assert.equal(firstMissingEpisodeNumberAtOrAfter([1, 2, 3, 4, 5, 8, 9, 20, 21], 9), 10);

const duplicate = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([1, 2, 2]), 35);
assert.match(duplicate.issues.join(" "), /Duplicate canonical episode numbers: 2/);

const missingEpisodeOne = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([2, 3]), 35);
assert.match(missingEpisodeOne.issues.join(" "), /Episode 1 is missing/);

const duplicateMonetization = JSON.parse(tiptapEpisodes([1, 2, 3], 2));
duplicateMonetization.content[4].content[0].text = "Episode 3 · Monetization turn";
const multipleTurns = analyzeSeasonPlanEpisodeContext(JSON.stringify(duplicateMonetization), 35);
assert.match(multipleTurns.issues.join(" "), /Multiple canonical monetization turns: 2, 3/);

console.log("Plot Lab sparse canon checks passed");
