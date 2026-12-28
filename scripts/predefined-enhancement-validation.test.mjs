import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  dialogueFingerprint,
  dramaLines,
  intentionLines,
  intentionCoverageWarnings,
  p1AnnotationCoverage,
  normalizePredefinedLabReadableOutput,
  revealSequenceHeaders,
  validateDialogueEnhancement,
  validateNewPredefinedDraft,
  validateVisualEnhancement,
} from "../src/lib/ai/predefined-lab-enhancement-validation.ts";

const base = `Episode 9

(Narrative Day: Unknown | Transition: Unknown)
Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A sets the cleaning cloth across B's folded receipt.)
(Intention: A is trying to stop B from hiding behind busywork and force an answer.)
A: "Did you tell him?" [guarded]
B (looking away): "Yes." [quiet]`;

const dialogueEnhanced = `Episode 9

(Narrative Day: Unknown | Transition: Unknown)
Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A sets the cleaning cloth across B's folded receipt.)
(Intention: A is trying to stop B from hiding behind busywork and force an answer.)
A: "You told him." [guarded]
B (looking away): "I had to." [quiet]
A: "That wasn't my question." [controlled]`;

const visualEnhanced = `Episode 9

(Narrative Day: Unknown | Transition: Unknown)
Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A pins B's folded receipt beneath the cleaning cloth and leaves his palm there.)
(Intention: A is trying to stop B from hiding behind busywork and force an answer.)
A (without looking up): "You told him." [guarded]
B (holding A's gaze): "I had to." [quiet]
A (setting his free hand on the counter): "That wasn't my question." [controlled]`;

assert.deepEqual(dialogueFingerprint(visualEnhanced), dialogueFingerprint(dialogueEnhanced));
assert.equal(dialogueFingerprint("(Intention: A is trying to force an answer.)").length, 0);
assert.equal(dialogueFingerprint('A (V.O.): "Keep moving." [afraid]')[0]?.modality, "V.O.");
assert.equal(validateNewPredefinedDraft(base).ok, true);

const importTaggedRepair = base
  .split(/\r?\n/)
  .map((line) => {
    if (line.startsWith("Episode ")) return `[H3] ${line}`;
    if (line.startsWith("Seq ")) return `[P] ${line}`;
    if (line.trim()) return `[UL] ${line}`;
    return line;
  })
  .join("\n");
assert.equal(validateNewPredefinedDraft(importTaggedRepair).ok, false);
assert.equal(normalizePredefinedLabReadableOutput(importTaggedRepair), base);
assert.equal(validateNewPredefinedDraft(normalizePredefinedLabReadableOutput(importTaggedRepair)).ok, true);
assert.match(normalizePredefinedLabReadableOutput(importTaggedRepair), /\[guarded\]$/m, "Tone tags must survive import-tag cleanup.");

const compoundCleanup = base.replace(
  "(Visual: A sets the cleaning cloth across B's folded receipt.)\n(Intention: A is trying to stop B from hiding behind busywork and force an answer.)",
  "(Visual: A holsters her gun and wipes blood from her cheek.)\n(Intention: A is trying to wipe blood from her face.)",
);
assert.equal(validateNewPredefinedDraft(compoundCleanup).ok, true, "Compound-action diagnostics must not block generation.");
assert.equal(intentionCoverageWarnings(compoundCleanup).length, 0);
assert.equal(intentionCoverageWarnings(base).length, 0);

const sharedGoalChain = base.replace(
  "(Visual: A sets the cleaning cloth across B's folded receipt.)\n(Intention: A is trying to stop B from hiding behind busywork and force an answer.)",
  "(Visual: A reaches for the bolt and drives it home.)\n(Intention: A is trying to lock the door before her pursuers arrive.)",
);
assert.equal(validateNewPredefinedDraft(sharedGoalChain).ok, true, "One Intention may cover an inseparable action chain with one immediate result.");
assert.equal(validateDialogueEnhancement(base, dialogueEnhanced).ok, true);
assert.equal(validateDialogueEnhancement(base, base).ok, true);
assert.equal(validateVisualEnhancement(dialogueEnhanced, visualEnhanced).ok, true);
assert.equal(validateVisualEnhancement(dialogueEnhanced, dialogueEnhanced).ok, true);
assert.deepEqual(intentionLines(base), [
  "(Intention: A is trying to stop B from hiding behind busywork and force an answer.)",
]);

const changedDialogue = visualEnhanced.replace("I had to.", "I wanted to.");
assert.equal(validateVisualEnhancement(dialogueEnhanced, changedDialogue).ok, false);

const changedIntention = dialogueEnhanced.replace("force an answer", "make B apologize");
assert.equal(validateDialogueEnhancement(dialogueEnhanced, changedIntention).ok, false);
assert.equal(validateVisualEnhancement(dialogueEnhanced, changedIntention).ok, false);
const dialoguePassChangedVisual = dialogueEnhanced.replace("sets the cleaning cloth", "drops the cleaning cloth");
assert.equal(validateDialogueEnhancement(dialogueEnhanced, dialoguePassChangedVisual).ok, false);

const inventedAmount = dialogueEnhanced.replace("I had to.", "I paid him $500.");
assert.equal(validateDialogueEnhancement(base, inventedAmount).ok, false);

const marked = dialogueEnhanced.replace("Seq 1 — Cafe | night | A, B", "Seq 1 — Cafe | night | A, B (reveal)");
const markedVisual = visualEnhanced.replace("Seq 1 — Cafe | night | A, B", "Seq 1 — Cafe | night | A, B (reveal)");
assert.deepEqual(revealSequenceHeaders(marked), ["Seq 1 — Cafe | night | A, B (reveal)"]);
assert.equal(validateVisualEnhancement(marked, markedVisual).ok, true);
assert.equal(validateDialogueEnhancement(marked, marked.replace(" (reveal)", "")).ok, false);
assert.equal(validateDialogueEnhancement(marked, marked.replace(" (reveal)", " (REVEAL)")).ok, false);
assert.equal(validateDialogueEnhancement(marked, marked.replace("Seq 1 — Cafe | night | A, B (reveal)", "Seq 1 — Cafe | night | A, B\n(reveal)")).ok, false);

const missingDrama = base.replace(/\n\(Drama:[^\n]+\)/, "");
assert.equal(validateNewPredefinedDraft(missingDrama).ok, true, "Density is controlled in generation, not by a hard validation failure.");
const duplicateDrama = base.replace("(Visual:", "(Drama: A second summary must not be allowed.)\n(Visual:");
assert.equal(validateNewPredefinedDraft(duplicateDrama).ok, false);
const changedDrama = dialogueEnhanced.replace("reluctant disclosure", "open trust");
assert.equal(validateDialogueEnhancement(dialogueEnhanced, changedDrama).ok, false);

const noIntention = base.replace(/\n\(Intention:[^\n]+\)/, "");
assert.equal(validateNewPredefinedDraft(noIntention).ok, true, "Missing annotations do not block generation.");
assert.equal(p1AnnotationCoverage(noIntention).complete, false, "A new generation with a sequence missing Intention must request annotation regeneration.");
assert.equal(validateDialogueEnhancement(noIntention, noIntention).ok, true, "Legacy drafts with no Intention tags remain valid enhancement inputs.");
assert.equal(validateVisualEnhancement(noIntention, noIntention).ok, true);
assert.equal(validateDialogueEnhancement(noIntention, base).ok, false, "Enhancers must not backfill legacy drafts.");
assert.equal(validateVisualEnhancement(noIntention, base).ok, false);

const twoPairs = `${base}

Seq 2 — Hall | later | B
(Drama: B's attempted retreat becomes a decision to confront A when the exit closes.)
(Visual: B releases the door handle and turns back toward A.)
(Intention: B wants to confront A before the truth becomes impossible to contain.)`;
assert.deepEqual(p1AnnotationCoverage(twoPairs), {
  sequenceCount: 2,
  dramaCount: 2,
  visualCount: 2,
  intentionCount: 2,
  adjacentPairCount: 2,
  dramaCoveredSequenceCount: 2,
  intentionCoveredSequenceCount: 2,
  complete: true,
});
assert.equal(p1AnnotationCoverage(base).complete, true, "A one-sequence fixture is covered by one Drama and one Intention.");
assert.equal(p1AnnotationCoverage(twoPairs.replace("\n(Intention: B wants", "\n\n(Intention: B wants")).complete, false, "Pairs must remain adjacent.");

const restoredVisualDensity = twoPairs.replace(
  '(Intention: A is trying to stop B from hiding behind busywork and force an answer.)',
  `(Intention: A is trying to stop B from hiding behind busywork and force an answer.)
(Visual: B's fingers tighten around the receipt.)
(Visual: A blocks the cafe exit with the cleaning cart.)
(Visual: The receipt tears between their hands.)`,
);
assert.equal(p1AnnotationCoverage(restoredVisualDensity).visualCount, 5);
assert.equal(p1AnnotationCoverage(restoredVisualDensity).complete, true, "Additional screenplay Visual beats must not make sequence annotation coverage incomplete.");
assert.equal(intentionCoverageWarnings(restoredVisualDensity).length, 0, "Visual count is not capped by the Drama/Intention density rule.");

const blankBeforeIntention = base.replace("receipt.)\n(Intention:", "receipt.)\n\n(Intention:");
assert.equal(validateNewPredefinedDraft(blankBeforeIntention).ok, false);
const orphanIntention = base.replace("(Visual: A sets the cleaning cloth across B's folded receipt.)\n", "");
assert.equal(validateNewPredefinedDraft(orphanIntention).ok, false);
const consecutiveIntention = base.replace(
  'A: "Did you tell him?"',
  '(Intention: B is trying to avoid the answer.)\nA: "Did you tell him?"',
);
assert.equal(validateNewPredefinedDraft(consecutiveIntention).ok, false);
const malformedIntention = base.replace("(Intention:", "(Intent:");
assert.equal(validateNewPredefinedDraft(malformedIntention).ok, false);
const lowerCaseIntention = base.replace("(Intention:", "(intention:");
assert.equal(validateNewPredefinedDraft(lowerCaseIntention).ok, false);

const categoryFixtures = [
  ["Pursuit", "(Visual: Ava slams the fire door and drives the bolt home.)", "(Intention: Ava is trying to delay the men chasing her long enough to reach the roof.)"],
  ["Concealment", "(Visual: Lin throws her shawl around herself and Kenji.)", "(Intention: Lin is trying to hide Kenji before the approaching mobsters recognize him.)"],
  ["Confrontation", "(Visual: Maki slides the pistol out of Shou's reach.)", "(Intention: Maki is trying to keep the pistol where Shou cannot grab it.)"],
  ["Comfort", "(Visual: Lin catches Kenji's searching hand and guides it beneath the blanket.)", "(Intention: Lin is trying to soothe Kenji back to sleep before she leaves.)"],
  ["Investigation", "(Visual: Shou lays the bank ledger beside the shipping manifest and traces matching dates.)", "(Intention: Shou is trying to verify that both records describe the same operation.)"],
  ["Compliance", "(Visual: Kenji tosses his handgun away and lowers himself to his knees.)", "(Intention: Kenji is trying to keep the captors from hurting Lin while he approaches.)"],
];
for (const [category, visual, intention] of categoryFixtures) {
  const fixture = `Episode 1

(Narrative Day: Unknown | Transition: Unknown)
Seq 1 — Test space | night | Lead
(Drama: Immediate pressure forces the lead to choose a tactic; the choice changes the balance before the sequence ends.)
${visual}
${intention}`;
  assert.equal(validateNewPredefinedDraft(fixture).ok, true, `${category} should satisfy the structural contract.`);
  assert.equal(intentionLines(fixture).length, 1);
}

const diverseSequences = `Episode 12

(Narrative Day: Unknown | Transition: Unknown)
Seq 1 — Office | morning | Ava, Ben
(Drama: Ben challenges Ava's authority; she moves from controlled restraint to open resistance when he threatens her team.)
AVA: "Leave them out of this." [controlled]

Seq 2 — Bedroom | night | Ava
(Drama: Ava's private doubt fights her public resolve; fear hardens into commitment when she decides to return.)
AVA (V.O.): I can still stop this. [afraid]

Seq 3 — Archive | afternoon | Ava
(Drama: Conflicting evidence undermines Ava's theory; certainty becomes suspicion when the dates prove someone altered the record.)
(Visual: Ava compares the two files.)

Seq 4 — Kitchen | dusk | Ben
(Drama: Ben expects forgiveness from the letter; hope collapses into guilt when its final sentence names his betrayal.)
(Visual: Ben finishes reading.)

Seq 5 — Alley | night | Ava
(Drama: Pursuit corners Ava into a riskier escape; controlled stealth becomes desperate commitment when her only exit locks.)
(Visual: Ava tests the locked gate.)`;
assert.equal(validateDialogueEnhancement(diverseSequences, diverseSequences).ok, true);
assert.equal(validateNewPredefinedDraft(diverseSequences).ok, true);
assert.equal(dramaLines(diverseSequences).length, 5);

const episode32 = await readFile(new URL("./fixtures/predefined-intention-episode-32.txt", import.meta.url), "utf8");
assert.equal(validateNewPredefinedDraft(episode32).ok, true);
assert.equal(dramaLines(episode32).length, 4);
assert.equal(intentionLines(episode32).length, 7);
assert.equal(intentionCoverageWarnings(episode32).length, 1, "Over-dense output should be warned and repaired, not rejected.");
assert.doesNotMatch(episode32, /white sedan|circling twice/i, "The Episode 32 target must not inherit the invented sedan threat.");
for (const visual of episode32.split(/\r?\n/).filter((line) => line.startsWith("(Visual:"))) {
  assert.doesNotMatch(visual, /\b(?:trying to|hoping to|so that|in order to|choosing to|determined to)\b/i);
}
const episode32Order = [
  "sit over coffee",
  "Sakura approaches",
  "hurls eggs",
  "race after the mascot",
  "near the intersection",
  "fire into the mascot's head",
  "onto the mascot's body",
  "Avengers: Doomsday",
];
let priorIndex = -1;
for (const obligation of episode32Order) {
  const nextIndex = episode32.indexOf(obligation);
  assert.ok(nextIndex > priorIndex, `Episode 32 must preserve source order through: ${obligation}`);
  priorIndex = nextIndex;
}

const episode18 = await readFile(new URL("./fixtures/predefined-drama-episode-18.txt", import.meta.url), "utf8");
assert.equal(validateDialogueEnhancement(episode18, episode18).ok, true);
assert.equal(validateNewPredefinedDraft(episode18).ok, true);
assert.equal(dramaLines(episode18).length, 1);

console.log("Predefined enhancement and Intention validation checks passed.");
