import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizePurposeMap } from "../src/lib/plot-lab-v2/purpose-map.ts";

const prompts = await readFile(new URL("../src/lib/plot-lab-v2/prompts.ts", import.meta.url), "utf8");

assert.match(prompts, /PURPOSE_PLANNER_PROMPT_VERSION = "1\.4"/);
assert.match(prompts, /PURPOSE_WRITER_PROMPT_VERSION = "1\.4"/);
assert.match(prompts, /one dominant character goal and one major beat/i);
assert.match(prompts, /each endingTurn must be caused by that episode's event and must become the next unit's opening pressure/i);
assert.match(prompts, /repeated audience-known fact, generic threat, or completion beat/i);
assert.match(prompts, /rewrite that unit and every downstream unit/i);

const map = normalizePurposeMap(
  {
    centralTransformation: "Mira moves from concealment to public defiance.",
    monetizationDelivery: "Mira exposes the forged decree as the court arrests her.",
    units: [
      {
        title: "The Bargain",
        completeEvent: "Mira trades the ledger for Ilan's protection.",
        meaningfulChange: "Ilan becomes publicly responsible for Mira.",
        endingTurn: "The queen's guard surrounds Ilan's carriage.",
        purposeLine: "Mira trades the ledger for Ilan's protection, making him publicly responsible for her.",
      },
      {
        title: "The Search",
        completeEvent: "Ilan hides Mira while the guard searches his carriage.",
        meaningfulChange: "Mira sees Ilan risk his rank for her.",
        endingTurn: "A guard finds Mira's blood on Ilan's sleeve.",
        purposeLine: "Ilan hides Mira during the search and risks his rank when a guard finds her blood on him.",
      },
      {
        title: "The Accusation",
        completeEvent: "Ilan turns the blood evidence into an accusation against the captain.",
        meaningfulChange: "The captain loses control of the search.",
        endingTurn: "The captain names Mira as the missing heir in front of the court.",
        purposeLine: "Ilan redirects the evidence at the captain, who retaliates by naming Mira as the missing heir.",
      },
      {
        title: "The Exposure",
        completeEvent: "Mira exposes the forged decree before the court.",
        meaningfulChange: "The court learns the queen stole Mira's claim.",
        endingTurn: "The queen orders Mira's arrest as the court turns against her.",
        purposeLine: "Mira exposes the forged decree, turning the court before the queen orders her arrest.",
      },
    ],
  },
  "landscape",
  4,
  { unresolvedPressure: "Mira is trapped inside Ilan's carriage." }
);

assert.equal(map.units[0].outgoingHook, "The queen's guard surrounds Ilan's carriage.");
assert.equal(map.units[1].incomingPressure, map.units[0].outgoingHook);
assert.equal(map.units[1].outgoingHook, "A guard finds Mira's blood on Ilan's sleeve.");
assert.equal(map.units[2].incomingPressure, map.units[1].outgoingHook);

console.log("Plot Lab training P1 regression checks passed");
