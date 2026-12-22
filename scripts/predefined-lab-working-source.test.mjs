import assert from "node:assert/strict";

const {
  buildEpisodeSourceContract,
  buildPredefinedPromptBoxValue,
  parsePredefinedPromptBoxValue,
} = await import(new URL("../src/lib/ai/predefined-lab-runtime.ts", import.meta.url));

const plot = "Episode 19: The bus brakes hard. Maya catches Eli before he falls, then realizes he hid the route change.";
const prompt = buildPredefinedPromptBoxValue("portrait", plot);
const parsed = parsePredefinedPromptBoxValue(prompt);

assert.equal(parsed.error, null);
assert.equal(parsed.targetEpisode, plot);
assert.match(parsed.instruction, /playable microdrama episode/);

const landscapePrompt = buildPredefinedPromptBoxValue("landscape", plot);
const landscapeParsed = parsePredefinedPromptBoxValue(landscapePrompt);
assert.equal(landscapeParsed.error, null);
assert.match(landscapeParsed.instruction, /approximately 2-minute story milestone/);
assert.doesNotMatch(landscapeParsed.instruction, /monetization|cliffhanger/i);

const edited = prompt.replace("hid the route change", "lied about the route change");
assert.equal(
  parsePredefinedPromptBoxValue(edited).targetEpisode,
  plot.replace("hid the route change", "lied about the route change")
);

assert.match(parsePredefinedPromptBoxValue("Instruction:\nWrite it").error ?? "", /headings/);
assert.match(
  parsePredefinedPromptBoxValue("Target Episode:\n\nInstruction:\nWrite it").error ?? "",
  /cannot be empty/
);

const contract = buildEpisodeSourceContract({
  savedPlotText: parsePredefinedPromptBoxValue(edited).targetEpisode,
  guidanceText: parsed.instruction,
  turnInstruction: "Build key beats from the effective Target Episode.",
});
assert.match(contract, /Effective Target Episode:/);
assert.match(contract, /lied about the route change/);
assert.doesNotMatch(contract, /hid the route change/);
assert.match(contract, /Plot-summary prose is not a screenplay modality contract/);
assert.match(contract, /Physical action by itself does not forbid dialogue/);

// Synthetic shape regressions named after the nine observed sparse runs. These are
// deliberately not production plot copies; they exercise the source shapes that
// were being misread as action-only because the summaries contained no quotations.
const sparseSourceShapes = [
  ["Prince 34", "The prince performs for the room while his rival watches and recognizes the deception."],
  ["Neighbor 7", "She catches her neighbor searching the hallway and blocks his exit."],
  ["Musician 6", "The musician finishes the song, sees her reaction, and realizes she knows who wrote it."],
  ["Musician 15", "He hands back the broken instrument; she understands why he disappeared."],
  ["Musician 24", "She enters during rehearsal and exposes the promise he kept from the band."],
  ["Famous 6", "The star removes the disguise as the assistant tries to get them out unseen."],
  ["Bus 17", "The bus jolts; she catches him and notices the ticket he concealed."],
  ["Bus 19", "At the stop, he redirects her from the wrong bus and she realizes he changed the plan."],
  ["Bus 20", "They search the empty bus together until the driver returns with the missing bag."],
];

assert.equal(sparseSourceShapes.length, 9);
for (const [name, source] of sparseSourceShapes) {
  const fixturePrompt = buildPredefinedPromptBoxValue("portrait", source);
  const fixtureParsed = parsePredefinedPromptBoxValue(fixturePrompt);
  assert.equal(fixtureParsed.error, null, `${name} should parse`);
  assert.equal(fixtureParsed.targetEpisode, source, `${name} should round-trip unchanged`);
  const fixtureContract = buildEpisodeSourceContract({
    savedPlotText: fixtureParsed.targetEpisode,
    guidanceText: fixtureParsed.instruction,
    turnInstruction: "Build key beats from the effective Target Episode.",
  });
  assert.match(fixtureContract, /plot-summary prose describes the exchange as action or reported information/i);
  assert.match(fixtureContract, /Physical action by itself does not forbid dialogue/);
}

console.log("Predefined Lab editable working-source checks passed.");
