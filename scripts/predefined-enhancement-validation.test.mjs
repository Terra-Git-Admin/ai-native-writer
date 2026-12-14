import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  dialogueFingerprint,
  dramaLines,
  revealSequenceHeaders,
  validateDialogueEnhancement,
  validateVisualEnhancement,
} from "../src/lib/ai/predefined-lab-enhancement-validation.ts";

const base = `Episode 9

Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A wipes the counter while B waits.)
A: "Did you tell him?" [guarded]
B (looking away): "Yes." [quiet]`;

const dialogueEnhanced = `Episode 9

Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A wipes the counter while B waits.)
A: "You told him." [guarded]
B (looking away): "I had to." [quiet]
A: "That wasn't my question." [controlled]`;

const visualEnhanced = `Episode 9

Seq 1 — Cafe | night | A, B
(Drama: A pressures B to admit the truth; B moves from avoidance to reluctant disclosure when denial is no longer possible.)
(Visual: A keeps wiping the same clean patch. B folds the receipt until its edge cuts into her thumb.)
A (without looking up): "You told him." [guarded]
(Visual: B registers the accusation, stills, then hides the receipt under her palm.)
B (holding A's gaze): "I had to." [quiet]
A (setting the cloth down between them): "That wasn't my question." [controlled]`;

assert.deepEqual(dialogueFingerprint(visualEnhanced), dialogueFingerprint(dialogueEnhanced));
assert.equal(dialogueFingerprint('A (V.O.): "Keep moving." [afraid]')[0]?.modality, "V.O.");
assert.equal(validateDialogueEnhancement(base, dialogueEnhanced).ok, true);
assert.equal(validateDialogueEnhancement(base, base).ok, true);
assert.equal(validateVisualEnhancement(dialogueEnhanced, visualEnhanced).ok, true);
assert.equal(validateVisualEnhancement(dialogueEnhanced, dialogueEnhanced).ok, true);

const changedDialogue = visualEnhanced.replace("I had to.", "I wanted to.");
assert.equal(validateVisualEnhancement(dialogueEnhanced, changedDialogue).ok, false);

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
assert.equal(validateDialogueEnhancement(missingDrama, missingDrama).ok, false);
const duplicateDrama = base.replace("(Visual:", "(Drama: A second summary must not be allowed.)\n(Visual:");
assert.equal(validateDialogueEnhancement(base, duplicateDrama).ok, false);
const changedDrama = dialogueEnhanced.replace("reluctant disclosure", "open trust");
assert.equal(validateDialogueEnhancement(dialogueEnhanced, changedDrama).ok, false);

const diverseSequences = `Episode 12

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
assert.equal(dramaLines(diverseSequences).length, 5);

const episode18 = await readFile(new URL("./fixtures/predefined-drama-episode-18.txt", import.meta.url), "utf8");
assert.equal(validateDialogueEnhancement(episode18, episode18).ok, true);
assert.equal(dramaLines(episode18).length, 1);

console.log("Predefined enhancement validation checks passed.");
