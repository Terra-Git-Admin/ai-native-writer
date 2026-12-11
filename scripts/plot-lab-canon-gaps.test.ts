import assert from "node:assert/strict";
import { missingEpisodeNumbers } from "../src/lib/plot-lab-v2/season-plan-contracts";
import { analyzeSeasonPlanEpisodeContext } from "../src/lib/plot-lab-v2/season-plan-source";

function tiptapEpisodes(numbers: number[]) {
  return JSON.stringify({
    type: "doc",
    content: numbers.flatMap((number) => [
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: `Episode ${number}` }] },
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

const duplicate = analyzeSeasonPlanEpisodeContext(tiptapEpisodes([1, 2, 2]), 35);
assert.match(duplicate.issues.join(" "), /Duplicate canonical episode numbers: 2/);

console.log("Plot Lab sparse canon checks passed");
