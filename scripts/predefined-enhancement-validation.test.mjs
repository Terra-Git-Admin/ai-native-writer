import assert from "node:assert/strict";
import {
  dialogueFingerprint,
  validateDialogueEnhancement,
  validateVisualEnhancement,
} from "../src/lib/ai/predefined-lab-enhancement-validation.ts";

const base = `Episode 9

Seq 1 — Cafe | night | A, B
(Visual: A wipes the counter while B waits.)
A: "Did you tell him?" [guarded]
B (looking away): "Yes." [quiet]`;

const dialogueEnhanced = `Episode 9

Seq 1 — Cafe | night | A, B
(Visual: A wipes the counter while B waits.)
A: "You told him." [guarded]
B (looking away): "I had to." [quiet]
A: "That wasn't my question." [controlled]`;

const visualEnhanced = `Episode 9

Seq 1 — Cafe | night | A, B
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

console.log("Predefined enhancement validation checks passed.");
