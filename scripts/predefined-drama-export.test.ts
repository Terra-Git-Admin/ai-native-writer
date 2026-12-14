import assert from "node:assert/strict";
import { taggedToTiptapJson } from "../src/lib/ai/tagged-tiptap";
import { tiptapJsonToTagged } from "../src/lib/ai/context-engine";
import { parsePredefinedEpisodes } from "../src/lib/export/tiptap-parser";

const drama = "(Drama: Lily's defiance holds against Josh's coercion; Luca's intervention turns fear into hope, then his stabbing shatters that hope into panic.)";
const tagged = `[H3] Episode 18
[P] Seq 1 — Study | evening | Lily, Josh, Luca (reveal)
[P] ${drama}
[UL] (Visual: Luca crashes through the patio doors.)
[UL] LILY: "Luca—behind you!" [terrified]`;

const contentJson = taggedToTiptapJson(tagged);
const roundTripped = tiptapJsonToTagged(contentJson);

assert.match(roundTripped, /\[P\] Seq 1 — Study \| evening \| Lily, Josh, Luca \(reveal\)/);
assert.ok(roundTripped.includes(`[P] ${drama}`), "Writer tagged export must preserve the Drama line verbatim");

const episodes = parsePredefinedEpisodes(contentJson);
assert.equal(episodes.length, 1);
assert.equal(episodes[0]?.episodeNumber, 18);
assert.equal(episodes[0]?.beats.length, 1, "Drama remains sequence metadata and must not inflate the legacy parsed beat count");

console.log("Predefined Drama export checks passed.");
