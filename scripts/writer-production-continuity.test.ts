import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyProductionClassifications,
  parseProductionClassificationOutput,
  validateProductionClassifications,
} from "../src/lib/character-production-classification";
import {
  filterTiptapEpisodesByRange,
  parseCharacterEntities,
  parsePredefinedEpisodes,
  parsePredefinedProductionFacts,
} from "../src/lib/export/tiptap-parser";
import {
  CHARACTER_PRODUCTION_CLASSIFICATION_PROMPT,
  PLOT_LAB_FINAL_PLOT_SYSTEM_PROMPT,
  PREDEFINED_LAB_DRAFT_PROMPT,
  PREDEFINED_LAB_DIALOGUE_PASS_PROMPT,
  PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
  PREDEFINED_LAB_VISUAL_PASS_PROMPT,
} from "../src/lib/ai/prompts";
import {
  normalizeNarrativeDayAgainstEvidence,
  validateNewPredefinedDraft,
} from "../src/lib/ai/predefined-lab-enhancement-validation";
import { validateDialogueEnhancement } from "../src/lib/ai/predefined-lab-enhancement-validation";
import { deriveProductionTimeline } from "../src/lib/production-timeline";

type Node = Record<string, unknown>;

const heading = (level: number, text: string): Node => ({
  type: "heading",
  attrs: { level, textAlign: null },
  content: [{ type: "text", text }],
});
const paragraph = (text: string): Node => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const bullet = (text: string): Node => ({
  type: "bulletList",
  content: [{ type: "listItem", content: [paragraph(text)] }],
});
const doc = (content: Node[]): string => JSON.stringify({ type: "doc", content });

const characterDoc = doc([
  heading(1, "Characters"),
  heading(2, "Name: Maya Rao"),
  paragraph("Description: A driven lawyer carrying an old family wound."),
  heading(3, "Narrative Canon"),
  paragraph("Maya leads the central case."),
  heading(3, "Production Classification"),
  paragraph("Tier: T1"),
  paragraph("Role: Lead Actress"),
  paragraph("Kind: Person"),
  paragraph("Introduced Episode: 1"),
  heading(3, "Comic Dash Design Reference"),
  paragraph("Existing design notes remain intact."),
  heading(2, "Name: Wedding Guests"),
  paragraph("The assembled wedding crowd."),
]);

const parsedCharacters = parseCharacterEntities(characterDoc);
assert.equal(parsedCharacters.length, 2);
assert.deepEqual(parsedCharacters[0].productionClassification, {
  tier: "T1",
  role: "Lead Actress",
  kind: "Person",
  introducedEpisode: 1,
});
assert.match(parsedCharacters[0].description, /Narrative Canon/);
assert.match(parsedCharacters[0].description, /Comic Dash Design Reference/);
assert.doesNotMatch(parsedCharacters[0].description, /Production Classification/);
assert.match(parsedCharacters[0].description, /^A driven lawyer/);
assert.doesNotMatch(parsedCharacters[0].description, /^Description:/i);

const classificationOutput = `[H2] Maya Rao
[P] Tier: T1
[P] Role: Lead Actress
[P] Kind: Person
[P] Introduced Episode: 1
[H2] Wedding Guests
[P] Tier: T3
[P] Role: Other
[P] Kind: Group
[P] Introduced Episode: 3`;
const classifications = parseProductionClassificationOutput(classificationOutput);
assert.deepEqual(validateProductionClassifications(classifications, ["Maya Rao", "Wedding Guests"]), []);

const applied = applyProductionClassifications(characterDoc, classifications);
assert.deepEqual(applied.updatedNames, ["Maya Rao", "Wedding Guests"]);
const reparsed = parseCharacterEntities(applied.contentJson);
assert.equal(reparsed[0].productionClassification?.tier, "T1");
assert.equal(reparsed[1].productionClassification?.kind, "Group");
assert.equal((applied.contentJson.match(/Production Classification/g) ?? []).length, 2);

const legacyParagraphNameDoc = doc([
  heading(1, "Characters"),
  heading(1, "Name: Sadie Parker"),
  paragraph("The lead."),
  paragraph("Name: Jesse Parker"),
  paragraph("The controlling husband."),
]);
const legacyParagraphClassifications = [
  { name: "Sadie Parker", classification: { tier: "T1" as const, role: "Lead Actress" as const, kind: "Person" as const, introducedEpisode: 1 } },
  { name: "Jesse Parker", classification: { tier: "T1" as const, role: "Villain" as const, kind: "Person" as const, introducedEpisode: 2 } },
];
const legacyApplied = applyProductionClassifications(legacyParagraphNameDoc, legacyParagraphClassifications);
assert.deepEqual(legacyApplied.updatedNames, ["Sadie Parker", "Jesse Parker"]);
assert.deepEqual(
  parseCharacterEntities(legacyApplied.contentJson).map((entity) => entity.productionClassification?.tier),
  ["T1", "T1"]
);

const tooManyT1 = ["A", "B", "C", "D", "E"].map((name, index) => ({
  name,
  classification: {
    tier: "T1" as const,
    role: "Lead Actor" as const,
    kind: "Person" as const,
    introducedEpisode: index + 1,
  },
}));
assert.match(
  validateProductionClassifications(tooManyT1, ["A", "B", "C", "D", "E"]).join(" "),
  /maximum is 4/
);

const episodeDoc = doc([
  heading(3, "Episode 3: Wedding Fall"),
  paragraph("(Narrative Day: Day 2 | Transition: Next day)"),
  paragraph("Seq 1 — Ballroom | night | Maya, Daniel, Wedding Guests"),
  paragraph("(Appearance Requirement: Maya | Occasion: formal wedding | Requirement: wedding-appropriate attire)"),
  paragraph("(Continuity Fact: Daniel | Fact: arrives directly from the preceding sequence)"),
  paragraph("(Group Requirement: Wedding Guests | Appearance: formal wedding guests | Speaking members: Usher)"),
  bullet("(Visual: Maya crosses the ballroom.)"),
  paragraph("(Appearance Effect: Maya | Effect: Injury | Status: Starts | Severity: major | Detail: cut on left forehead)"),
  bullet("(Visual: Maya strikes the edge of the table.)"),
  paragraph("Seq 2 — Hallway | night | Maya"),
  paragraph("(Appearance Effect: Maya | Effect: Injury | Status: Ongoing | Severity: major | Detail: cut remains visible)"),
]);

const productionFacts = parsePredefinedProductionFacts(episodeDoc);
assert.equal(productionFacts.length, 1);
assert.equal(productionFacts[0].sequences.length, 2);
assert.deepEqual(productionFacts[0].sequences[0].narrativeDay, {
  day: "Day 2",
  transition: "Next day",
});
assert.deepEqual(
  productionFacts[0].sequences[0].events.map((event) => event.type),
  ["appearance_requirement", "continuity_fact", "group_requirement", "appearance_effect"]
);
assert.equal(productionFacts[0].sequences[1].events[0].type, "appearance_effect");
assert.equal(
  productionFacts[0].sequences[1].events[0].type === "appearance_effect"
    ? productionFacts[0].sequences[1].events[0].status
    : null,
  "Ongoing"
);
assert.deepEqual(
  productionFacts[0].sequences[0].events[0].type === "appearance_requirement"
    ? productionFacts[0].sequences[0].events[0].lockedDetails
    : null,
  []
);

const enhancerBefore = `Episode 3
(Narrative Day: Day 2 | Transition: Next day)
Seq 1 — Ballroom | night | Maya
(Drama: Pressure forces Maya to choose whether to stay.)
(Appearance Requirement: Maya | Occasion: formal wedding | Requirement: wedding-appropriate attire)
(Visual: Maya stops beside the ballroom door.)
(Intention: Maya wants to enter without revealing her fear.)
MAYA: "I am ready." [controlled]`;
const enhancerAfterWithoutMarker = enhancerBefore
  .split("\n")
  .filter((line) => !line.startsWith("(Appearance Requirement:"))
  .join("\n");
const markerPreservation = validateDialogueEnhancement(enhancerBefore, enhancerAfterWithoutMarker);
assert.equal(markerPreservation.ok, false);
assert.match(markerPreservation.errors.join(" "), /Production story-fact markers/);

const twoEpisodeDoc = doc([
  ...JSON.parse(episodeDoc).content,
  heading(3, "Episode 9: Return"),
  paragraph("(Narrative Day: Day 8 | Transition: Later day)"),
  paragraph("Seq 1 — Office | morning | Daniel"),
  paragraph("(Continuity Fact: Daniel | Fact: still carries the sealed envelope)"),
]);
const selectedEpisodeDoc = filterTiptapEpisodesByRange(twoEpisodeDoc, { from: 9, to: 9 });
assert.deepEqual(
  parsePredefinedProductionFacts(selectedEpisodeDoc).map((episode) => episode.episodeNumber),
  [9]
);
assert.deepEqual(
  parsePredefinedProductionFacts(doc([
    heading(3, "Episode 1: Legacy"),
    paragraph("Seq 1 — Room | morning | Maya"),
    bullet("(Visual: Maya opens the door.)"),
  ])),
  []
);
assert.deepEqual(
  parsePredefinedEpisodes(doc([
    heading(3, "Episode 6 /// risky"),
    paragraph("Seq 1 - Room | day | Mia"),
  ])).map((episode) => ({ episodeNumber: episode.episodeNumber, title: episode.title })),
  [{ episodeNumber: 6, title: "risky" }]
);

const normalizedGeneratedMarkers = parsePredefinedProductionFacts(doc([
  heading(3, "Episode 2: Generated Marker Variants"),
  paragraph("(Narrative Day: Day 1 | Transition: Direct Continuation)"),
  paragraph("Seq 1 - Parking Lot | day | Sadie"),
  paragraph("(Narrative Day: Day 1 | Transition: Later that evening)"),
  paragraph("Seq 2 - Gala | night | Sadie, Guests"),
  paragraph("(Group Requirement: Guests | Appearance: gathered gala guests | Speaking members: none)"),
]));
assert.equal(normalizedGeneratedMarkers[0].sequences[0].narrativeDay?.transition, "Same day");
assert.equal(normalizedGeneratedMarkers[0].sequences[1].narrativeDay?.transition, "Later same day");
assert.deepEqual(
  normalizedGeneratedMarkers[0].sequences[1].events[0].type === "group_requirement"
    ? normalizedGeneratedMarkers[0].sequences[1].events[0].speakingMembers
    : null,
  []
);
const legacyQuestionMarkSequence = parsePredefinedProductionFacts(doc([
  heading(3, "Episode 1: Legacy separator"),
  paragraph("(Narrative Day: Day 0 | Transition: Start)"),
  paragraph("SEQ 1 ? Room | night | Maya"),
  paragraph("(Appearance Effect: Maya | Effect: rain | Status: Starts | Severity: soaked | Detail: clothes soaked by rain)"),
]));
assert.equal(legacyQuestionMarkSequence[0].sequences[0].sequenceNumber, 1, "legacy question-mark sequence separators must remain parseable");

const completeGeneratedDraft = `Episode 12
(Narrative Day: Unknown | Transition: Unknown)
Seq 1 - Road | afternoon | Maya
(Drama: Maya must decide whether to keep driving.)
(Visual: Maya grips the steering wheel.)
(Intention: Maya wants to reach the cabin before dark.)
MAYA: "Keep moving." [controlled]`;
assert.equal(validateNewPredefinedDraft(completeGeneratedDraft).ok, true);
assert.match(
  normalizeNarrativeDayAgainstEvidence(
    completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Day 4 | Transition: Later same day"),
    "The target episode has no explicit time transition."
  ),
  /Narrative Day: Unknown \| Transition: Unknown/,
  "unsupported day and transition specificity must be removed"
);
assert.match(
  normalizeNarrativeDayAgainstEvidence(
    completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Day 4 | Transition: Later same day"),
    "Day 4, jumping ahead a few hours, Maya reaches the cabin."
  ),
  /Narrative Day: Day 4 \| Transition: Later same day/,
  "explicit target-episode evidence must be preserved"
);
assert.match(
  normalizeNarrativeDayAgainstEvidence(
    completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Unknown | Transition: Same day"),
    "Picking up right inside the stunned ballroom, Maya pushes into the corridor."
  ),
  /Narrative Day: Unknown \| Transition: Same day/,
  "explicit immediate continuation language must support same-day continuity"
);
assert.match(
  normalizeNarrativeDayAgainstEvidence(
    completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Unknown | Transition: Later same day"),
    "Maya reaches the estate with no stated relation to the prior episode. Moments later, she enters the kitchen."
  ),
  /Narrative Day: Unknown \| Transition: Unknown/,
  "an internal later beat must not become the episode-opening narrative transition"
);
assert.match(
  validateNewPredefinedDraft(completeGeneratedDraft.replace("(Narrative Day: Unknown | Transition: Unknown)\n", "")).errors.join(" "),
  /Narrative Day marker/
);
assert.match(
  validateNewPredefinedDraft(completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Wedding day | Transition: Same day")).errors.join(" "),
  /signed Day N coordinate or Unknown/
);

const timeline = deriveProductionTimeline([
  { episodeNumber: 1, title: "Origin", sequences: [
    { sequenceNumber: 1, narrativeDay: { day: "Unknown", transition: "Unknown" }, events: [] },
    { sequenceNumber: 2, narrativeDay: { day: "Unknown", transition: "Later same day" }, events: [] },
  ] },
  { episodeNumber: 2, title: "Tomorrow", sequences: [
    { sequenceNumber: 1, narrativeDay: { day: "Unknown", transition: "Next day" }, events: [] },
    { sequenceNumber: 2, narrativeDay: { day: "Day -100", transition: "Flashback" }, events: [] },
    { sequenceNumber: 3, narrativeDay: { day: "Unknown", transition: "Same day" }, events: [] },
  ] },
]);
assert.deepEqual(
  timeline.flatMap((episode) => episode.sequences.map((sequence) => ({
    day: sequence.narrativeDay?.day,
    transition: sequence.narrativeDay?.transition,
    basis: sequence.narrativeDay?.basis,
    advancesMainline: sequence.narrativeDay?.advancesMainline,
  }))),
  [
    { day: "Day 0", transition: "Start", basis: "series_origin", advancesMainline: true },
    { day: "Day 0", transition: "Later same day", basis: "same_day_carry", advancesMainline: true },
    { day: "Day 1", transition: "Next day", basis: "next_day_increment", advancesMainline: true },
    { day: "Day -100", transition: "Flashback", basis: "temporary_flashback", advancesMainline: false },
    { day: "Day 1", transition: "Same day", basis: "same_day_carry", advancesMainline: true },
  ]
);

const unknownEdge = deriveProductionTimeline([
  { episodeNumber: 1, title: "Origin", sequences: [{ sequenceNumber: 1, narrativeDay: null, events: [] }] },
  { episodeNumber: 2, title: "Gap", sequences: [{ sequenceNumber: 1, narrativeDay: { day: "Unknown", transition: "Unknown" }, events: [] }] },
  { episodeNumber: 3, title: "After gap", sequences: [{ sequenceNumber: 1, narrativeDay: { day: "Unknown", transition: "Next day" }, events: [] }] },
]);
assert.equal(unknownEdge[2].sequences[0].narrativeDay?.day, "Unknown", "an unknown edge must stop absolute propagation");

const omittedMarkerCarry = deriveProductionTimeline([
  { episodeNumber: 1, title: "Origin", sequences: [
    { sequenceNumber: 1, narrativeDay: { day: "Day 0", transition: "Start" }, events: [] },
    { sequenceNumber: 2, narrativeDay: null, events: [{ type: "continuity_fact", subject: "Maya", fact: "is still holding the letter" }] },
  ] },
]);
assert.deepEqual(
  { day: omittedMarkerCarry[0].sequences[1].narrativeDay?.day, basis: omittedMarkerCarry[0].sequences[1].narrativeDay?.basis },
  { day: "Day 0", basis: "same_day_carry" },
  "a later sequence without a Narrative Day marker must inherit the current coordinate"
);

const generatedOrigin = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft.replace("Episode 12", "Episode 1"),
  "The story opens without a calendar anchor."
);
assert.match(generatedOrigin, /Narrative Day: Day 0 \| Transition: Start/);
const generatedNextDay = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Unknown | Transition: Next day"),
  "The next morning, Maya resumes the drive.",
  generatedOrigin
);
assert.match(generatedNextDay, /Narrative Day: Day 1 \| Transition: Next day/);
const generatedAfterUnknownGap = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Unknown | Transition: Next day"),
  "The next morning, Maya resumes the drive.",
  `${generatedOrigin}\nEpisode 2\n(Narrative Day: Unknown | Transition: Unknown)\nSeq 1 - Room | night | Maya`
);
assert.match(generatedAfterUnknownGap, /Narrative Day: Unknown \| Transition: Next day/, "an unknown prior edge must invalidate the generation cursor");
const correctedContinuation = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft.replace("Unknown | Transition: Unknown", "Day 0 | Transition: Later same day"),
  "Picking up the exact second the prior episode ends, Maya runs outside.",
  generatedOrigin
);
assert.match(correctedContinuation, /Narrative Day: Day 0 \| Transition: Same day/, "explicit continuation evidence must correct a model's unsupported later-same-day label");
const contextualCarry = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft
    .replace("Episode 12", "Episode 3")
    .replace("Unknown | Transition: Unknown", "Unknown | Transition: Same day")
    .replace("Road | afternoon", "Room | night"),
  "Maya confronts the intruder without an explicit elapsed-time phrase.",
  `${generatedOrigin}\nEpisode 2\n(Narrative Day: Day 0 | Transition: Same day)\nSeq 1 - Hall | night | Maya`
);
assert.match(contextualCarry, /Narrative Day: Day 0 \| Transition: Same day/, "adjacent episodes with a known cursor and matching explicit time-of-day may preserve an AI-classified same-day transition");
const generatedWithoutMomentaryFact = normalizeNarrativeDayAgainstEvidence(
  completeGeneratedDraft.replace(
    "(Drama: Maya must decide whether to keep driving.)",
    "(Drama: Maya must decide whether to keep driving.)\n(Continuity Fact: Maya | Fact: drops to the floor)"
  ),
  "Maya drops to the floor."
);
assert.doesNotMatch(generatedWithoutMomentaryFact, /Continuity Fact:/, "momentary actions must not survive as generated Continuity Facts");
assert.match(
  validateNewPredefinedDraft(completeGeneratedDraft.replace(
    "(Narrative Day: Unknown | Transition: Unknown)",
    "(Appearance Effect: Maya | Effect: blood | Status: Starts | Severity: minor | Detail: blood on cheek)\n(Narrative Day: Unknown | Transition: Unknown)"
  )).errors.join(" "),
  /after the relevant sequence heading/
);

assert.match(PLOT_LAB_FINAL_PLOT_SYSTEM_PROMPT, /Record facts, not Character Design decisions/);
assert.match(PREDEFINED_LAB_DRAFT_PROMPT, /Appearance Requirement/);
assert.match(PREDEFINED_LAB_DRAFT_PROMPT, /Never decide wardrobe colour/);
assert.match(PREDEFINED_LAB_INTENTION_REPAIR_PROMPT, /structured export data/);
assert.match(PREDEFINED_LAB_DIALOGUE_PASS_PROMPT, /structured export data/);
assert.match(PREDEFINED_LAB_VISUAL_PASS_PROMPT, /structured export data/);
assert.match(CHARACTER_PRODUCTION_CLASSIFICATION_PROMPT, /Maximum four total/);
assert.doesNotMatch(CHARACTER_PRODUCTION_CLASSIFICATION_PROMPT, /Episode Count:/i);
assert.match(
  readFileSync("src/app/api/documents/[id]/classify-characters/route.ts", "utf8"),
  /getAIModel\("gemini-3\.1-flash-lite-preview"\)/
);

console.log("writer production continuity tests passed");
