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
import { validateDialogueEnhancement } from "../src/lib/ai/predefined-lab-enhancement-validation";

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
