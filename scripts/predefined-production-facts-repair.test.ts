import assert from "node:assert/strict";
import {
  resolveProductionFactsForExport,
  type ProductionFactRepairCandidate,
} from "../src/lib/export/production-facts-repair";
import { projectReleasedEpisodesFromExport } from "../src/lib/export/released-export";

function textNode(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function episodeHeading(text: string) {
  return { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] };
}

const predefined = JSON.stringify({
  type: "doc",
  content: [
    episodeHeading("Episode 5: Blood on the Shirt"),
    textNode("Seq 1 — Motel room | afternoon | Ken, Mia"),
    textNode("Ken's blood streaks Mia's white shirt as she catches him."),
    episodeHeading("Episode 6 /// The Following Visit"),
    textNode("(Narrative Day: Next afternoon | Transition: Next day)"),
    textNode("Seq 1 — Hospital | afternoon | Mia"),
    textNode("The next afternoon, Mia returns to the hospital."),
    episodeHeading("Episode 3: Search"),
    textNode("Seq 1 — Parking lot | afternoon | Mia, Marco"),
    textNode("(Continuity Fact: Mia | Fact: tangled together with Marco on the floor)"),
    textNode("Mia and Marco search the parked cars."),
    textNode("Carlos's tuxedo lies across the back seat."),
    episodeHeading("Episode 4: Lakeside"),
    textNode("(Narrative Day: Wedding day | Transition: Same day)"),
    textNode("Seq 1 — Road | late afternoon | Mia, Marco"),
    textNode("A few hours later, Mia and Marco reach the lakeside road."),
  ],
});

const plots = JSON.stringify({
  type: "doc",
  content: [
    episodeHeading("Episode 5: Blood on the Shirt"),
    textNode("Ken collapses against Mia and gets blood on her shirt."),
    episodeHeading("Episode 6: The Following Visit"),
    textNode("The next afternoon, Mia returns to the hospital."),
    episodeHeading("Episode 3: Search"),
    textNode("Mia and Marco search for Carlos."),
    episodeHeading("Episode 4: Lakeside"),
    textNode("A few hours later, they drive to the lakeside cabin."),
  ],
});

function candidate(overrides: Partial<ProductionFactRepairCandidate>): ProductionFactRepairCandidate {
  return {
    kind: "narrative_day",
    episodeNumber: 1,
    sequenceNumber: 1,
    source: "predefined",
    evidenceQuote: "evidence",
    day: null,
    transition: null,
    subject: null,
    occasion: null,
    requirement: null,
    lockedDetails: [],
    fact: null,
    effect: null,
    status: null,
    severity: null,
    detail: null,
    appearance: null,
    speakingMembers: [],
    ...overrides,
  };
}

function dayView(value: { day: string; transition: string; basis?: string } | null | undefined) {
  return value ? { day: value.day, transition: value.transition, basis: value.basis } : value;
}

async function main() {
const before = predefined;
const repaired = await resolveProductionFactsForExport({
  predefinedContentJson: predefined,
  plotContentJson: plots,
  enabled: true,
  analyzer: async () => [
    candidate({ episodeNumber: 5, evidenceQuote: "Ken's blood streaks Mia's white shirt", day: "Unknown", transition: "Unknown" }),
    candidate({ kind: "appearance_effect", episodeNumber: 5, evidenceQuote: "Ken's blood streaks Mia's white shirt", subject: "Mia", effect: "blood on shirt", status: "Starts", detail: "Ken's blood streaks Mia's white shirt" }),
    candidate({ kind: "appearance_effect", episodeNumber: 5, evidenceQuote: "Ken's blood streaks Mia's white shirt", subject: "Ken's split lip", effect: "split lip", status: "Ongoing", detail: "Ken's blood streaks Mia's white shirt" }),
    candidate({ kind: "appearance_effect", episodeNumber: 5, evidenceQuote: "Ken's blood streaks Mia's white shirt", subject: "Ken", effect: "bloody lip", status: "Ongoing", detail: "blood remains on his split lip" }),
    candidate({ kind: "appearance_requirement", episodeNumber: 5, evidenceQuote: "Mia's white shirt", subject: "shirt", requirement: "white" }),
    candidate({ episodeNumber: 6, evidenceQuote: "The next afternoon, Mia returns", day: "Unknown", transition: "Next day" }),
    candidate({ episodeNumber: 4, evidenceQuote: "A few hours later", day: "Unknown", transition: "Later same day" }),
    candidate({ kind: "appearance_requirement", episodeNumber: 3, evidenceQuote: "Carlos's tuxedo lies across the back seat", subject: "Carlos's tuxedo", requirement: "tuxedo" }),
    candidate({ kind: "continuity_fact", episodeNumber: 3, evidenceQuote: "not present in either source", subject: "Mia", fact: "fabricated fact" }),
  ],
});

assert.equal(predefined, before, "export repair must not mutate the saved Predefined screenplay");
assert.deepEqual(repaired.map((episode) => episode.episodeNumber), [5, 6, 3, 4]);

const episode5 = repaired.find((episode) => episode.episodeNumber === 5)!;
assert.deepEqual(dayView(episode5.sequences[0].narrativeDay), { day: "Day 0", transition: "Start", basis: "series_origin" });
assert.ok(episode5.sequences[0].events.some((event) => event.type === "appearance_effect" && event.subject === "Mia"));
assert.ok(episode5.sequences[0].events.some((event) => event.type === "appearance_effect" && event.subject === "Ken"), "possessive body-part labels may normalize only to a character present in the same sequence");
assert.equal(episode5.sequences[0].events.filter((event) => event.type === "appearance_effect" && event.subject === "Ken").length, 1, "the analyzer must not duplicate an existing fact with slightly different wording");
assert.ok(!episode5.sequences[0].events.some((event) => event.type === "appearance_requirement"), "props must not become character appearance requirements");

const episode6 = repaired.find((episode) => episode.episodeNumber === 6)!;
assert.deepEqual(dayView(episode6.sequences[0].narrativeDay), { day: "Day 1", transition: "Next day", basis: "next_day_increment" });

const episode3 = repaired.find((episode) => episode.episodeNumber === 3)!;
assert.deepEqual(dayView(episode3.sequences[0].narrativeDay), { day: "Unknown", transition: "Unknown", basis: "unknown" });
assert.equal(episode3.sequences[0].events.length, 0, "unsupported or momentary optional facts must be omitted even when an invalid marker already exists");

const episode4 = repaired.find((episode) => episode.episodeNumber === 4)!;
assert.deepEqual(dayView(episode4.sequences[0].narrativeDay), { day: "Unknown", transition: "Later same day", basis: "unknown" });

const analyzerFailure = await resolveProductionFactsForExport({
  predefinedContentJson: predefined,
  plotContentJson: plots,
  enabled: true,
  analyzer: async () => { throw new Error("provider unavailable"); },
});
assert.equal(analyzerFailure.find((episode) => episode.episodeNumber === 5)?.sequences[0]?.narrativeDay?.day, "Day 0");
assert.deepEqual(dayView(analyzerFailure.find((episode) => episode.episodeNumber === 6)?.sequences[0]?.narrativeDay), { day: "Day 1", transition: "Next day", basis: "next_day_increment" }, "literal next-day language must survive analyzer failure and derive from the origin");
assert.deepEqual(dayView(analyzerFailure.find((episode) => episode.episodeNumber === 4)?.sequences[0]?.narrativeDay), { day: "Unknown", transition: "Later same day", basis: "unknown" }, "an unknown intervening edge must stop absolute propagation");

const rangeOnly = await resolveProductionFactsForExport({
  predefinedContentJson: predefined,
  plotContentJson: plots,
  enabled: true,
  episodeNumbers: [6],
  analyzer: async () => { throw new Error("provider unavailable"); },
});
assert.deepEqual(rangeOnly.map((episode) => episode.episodeNumber), [6]);
assert.deepEqual(dayView(rangeOnly[0].sequences[0].narrativeDay), { day: "Day 1", transition: "Next day", basis: "next_day_increment" }, "range export must derive against the full series before selecting Episode 6");

const releasedProjection = projectReleasedEpisodesFromExport({
  predefinedEpisodes: {
    contentJson: predefined,
    contentTagged: "",
    updatedAt: null,
    productionFacts: analyzerFailure,
    items: [5, 6].map((episodeNumber) => ({
      writerSectionUid: `episode-${episodeNumber}`,
      writerItemNumber: episodeNumber,
      writerItemNameAtImport: `Episode ${episodeNumber}`,
      positionIndex: episodeNumber,
      title: `Episode ${episodeNumber}`,
      contentJson: "",
      contentTagged: "",
      writerBaselineHash: "fixture",
    })),
  },
  episodeRange: {
    from: 5,
    to: 6,
    availableEpisodes: 2,
    selectedEpisodes: 2,
    selectedEpisodeDetails: [5, 6].map((episodeNumber) => ({ episodeNumber, title: `Episode ${episodeNumber}` })),
  },
} as Parameters<typeof projectReleasedEpisodesFromExport>[0], [{ writerSectionUid: "episode-5" }]);
assert.deepEqual(releasedProjection?.predefinedEpisodes.productionFacts.map((episode) => episode.episodeNumber), [6]);
assert.equal(releasedProjection?.predefinedEpisodes.productionFacts[0].sequences[0].narrativeDay?.day, "Day 1", "released export must retain the coordinate derived before projection");

const explicitPlotContinuation = await resolveProductionFactsForExport({
  predefinedContentJson: JSON.stringify({ type: "doc", content: [
    episodeHeading("Episode 1: Start"),
    textNode("Seq 1 - Room | afternoon | Mia"),
    episodeHeading("Episode 2: Continue"),
    textNode("Seq 1 - Hall | afternoon | Mia"),
  ] }),
  plotContentJson: JSON.stringify({ type: "doc", content: [
    episodeHeading("Episode 1: Start"),
    textNode("Mia enters the room."),
    episodeHeading("Episode 2: Continue"),
    textNode("Picking up right inside the room, Mia runs into the hall."),
  ] }),
  enabled: true,
  analyzer: async () => { throw new Error("provider unavailable"); },
});
assert.deepEqual(dayView(explicitPlotContinuation[1].sequences[0].narrativeDay), { day: "Day 0", transition: "Same day", basis: "same_day_carry" }, "explicit Plot-opening continuation evidence must repair a missing saved marker without an analyzer");

const formalPlotAuthority = await resolveProductionFactsForExport({
  predefinedContentJson: JSON.stringify({ type: "doc", content: [
    episodeHeading("Episode 1: Anchor"),
    textNode("(Narrative Day: Day 2 | Transition: Start)"),
    textNode("Seq 1 - Room | afternoon | Mia"),
    episodeHeading("Episode 2: Future"),
    textNode("Seq 1 - Tower | night | Mia"),
    episodeHeading("Episode 3: Mainline"),
    textNode("Seq 1 - Room | afternoon | Mia"),
  ] }),
  plotContentJson: JSON.stringify({ type: "doc", content: [
    episodeHeading("Episode 1: Anchor"),
    textNode("(Narrative Day: Day 8 | Transition: Start)"),
    textNode("Mia begins the mainline."),
    episodeHeading("Episode 2: Future"),
    textNode("(Narrative Day: Day 100 | Transition: Flashforward)"),
    textNode("Mia sees a possible future."),
    episodeHeading("Episode 3: Mainline"),
    textNode("(Narrative Day: Unknown | Transition: Same day)"),
    textNode("Mia returns to the mainline room."),
  ] }),
  enabled: true,
  analyzer: async () => { throw new Error("provider unavailable"); },
});
assert.deepEqual(dayView(formalPlotAuthority[0].sequences[0].narrativeDay), { day: "Day 8", transition: "Start", basis: "explicit_marker" }, "formal Plot markers must override conflicting saved Predefined markers");
assert.deepEqual(dayView(formalPlotAuthority[1].sequences[0].narrativeDay), { day: "Day 100", transition: "Flashforward", basis: "temporary_flashforward" });
assert.deepEqual(dayView(formalPlotAuthority[2].sequences[0].narrativeDay), { day: "Day 8", transition: "Same day", basis: "same_day_carry" }, "temporary flashforwards must not move the mainline cursor");

console.log("Predefined production-fact export repair checks passed.");
}

void main();
