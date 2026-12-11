# Plot to Predefined Training Plan

## Goal

Build a traceable dataset that teaches each Plot to Predefined stage to preserve the writer's intent, apply feedback completely, and avoid carrying an early mistake into later stages.

The unit of learning is a full Lab run, not only the final episode. Every intermediate input and output must remain linked so a failure can be assigned to the stage that introduced it.

## Authority Contract

1. Specific current writer feedback is highest authority.
2. The editable prompt supplies all facts the current feedback does not change.
3. Selected previous predefined episodes supply continuity, voice, relationship state, and character knowledge unless the writer explicitly changes them.
4. Generated beats, dialogue designs, drafts, and enhancements are revisable working artifacts. They are never canon merely because an earlier model produced them.
5. Generic workflow commands do not alter story facts.

Writer direction is stage-scoped and durable. Beat feedback changes the beat plan; episode feedback changes the episode draft. Once a writer instruction has been applied, it travels forward with the run: Beat instructions constrain Dialogue and Draft, Dialogue instructions constrain Draft, and Draft instructions constrain both enhancement passes. A downstream stage may not silently undo an upstream writer correction.

An explicit canon change by the writer is honored only after an app-owned confirmation. The confirmation is recorded with the instruction and carried downstream. Without confirmation, feedback must stay inside locked continuity, participants, relationships, causal events, knowledge, order, and ending.

## Data Flow and Training Steps

### 0. Source package

Capture:

- selected Microdrama Plot, including episode number and lineage IDs;
- exact editable prompt at run time;
- selected previous predefined episodes;
- orientation, model, thinking mode, run ID, and timestamp;
- every writer instruction in order.

Quality labels:

- explicit continuity pickup;
- explicit canon change;
- additions, removals, event order, emotional target, and ending requirements;
- facts that must remain unchanged.

### 1. Plot to Key Beats

Input: source package plus the latest writer instruction and, for revisions, the prior beat plan.

Target: compact Objective / Key Beats / Ending plan.

Checks:

- every writer request is represented;
- contradicted prior material is removed rather than blended;
- opening time, place, and character state continue correctly;
- no invented time jump, job, errand, relationship, revelation, or causal event;
- original required ending remains unless changed explicitly.

For the Episode 4 fixture, an acceptable plan must begin at Sho's overheard line or its immediate aftermath, show Mei hide her fear, have Minato and Mei leave the estate, include his apology and coffee invitation, her hesitation and acceptance, coffee ordering and banter, Mei relaxing/opening up, and retain the watcher ending. “Next day,” hospital shifts, and errands are hard failures.

### 2. Beats to Dialogue Design

Input: approved beats, source package, latest writer instruction, and continuity context.

Target: exchange design with participation paths, tactics, reactions, and line jobs.

Checks:

- each exchange maps to an approved beat;
- required conversations are reciprocal rather than monologues;
- emotion is aimed at the correct person or threat;
- no line introduces unsupported facts;
- dialogue does not undo a writer correction made at the beat stage.

### 3. Dialogue Design to First Draft

Input: source package, approved beats, approved dialogue design, and writer instruction.

Target: canonical Predefined Episode format.

Checks:

- beat order and causal structure are preserved;
- scene pickup and transitions are continuous;
- dialogue, visual action, and reactions execute the approved design;
- no rejected detail returns;
- names, knowledge, props, geography, and ending remain consistent.

### 4. Draft Feedback Revisions

Input: current draft plus one exact writer feedback turn and the unchanged authority package.

Target: complete revised draft.

Checks:

- create a request checklist from the feedback;
- apply every requested change;
- remove all contradicted text and downstream consequences;
- preserve unaffected material byte-for-byte where practical;
- record whether the instruction intentionally changes canon.

Revision pairs are especially valuable training examples because they show both the rejected behavior and the writer-approved correction.

### 5. Dialogue Enhancement

Input: approved/revised draft plus its source and instruction history.

Target: dialogue-enhanced draft.

Checks:

- plot, continuity, event order, dialogue meaning, and writer corrections are locked;
- only dialogue performance and necessary listener reactions change;
- sparse dialogue is not made thinner;
- no rejected detail is reintroduced.

### 6. Visual Enhancement

Input: dialogue-enhanced draft plus its source and instruction history.

Target: final visually enhanced draft.

Checks:

- dialogue is locked;
- blocking, geography, props, and reactions remain physically coherent;
- visual additions do not create new plot facts;
- continuity and writer corrections survive unchanged.

### 7. Final approval label

The strongest target is the writer-approved final draft, not merely the latest generated output. Future UI work should add an explicit “Mark as approved training target” action and optional rejection reasons. Until then, the JSON export identifies the latest completed draft as `finalTarget` and preserves all turns so approval can be assigned during dataset curation.

## JSON Export v1

The Predefined Lab export contains:

- the original plot and editable prompt;
- all selected previous episodes;
- the exact structured context sent for every turn;
- writer feedback, stage, mode, model, and output for each turn;
- finalized beats and dialogue artifacts;
- failed and invalidated turns for negative-example analysis;
- one training pair per completed turn;
- the latest completed draft as the provisional final target.

## Dataset Curation

For every run, assign:

- `accepted`, `rejected`, or `partially_accepted` per turn;
- failure stage: source interpretation, beats, dialogue design, draft, revision, dialogue enhancement, or visual enhancement;
- failure tags: ignored instruction, retained contradicted detail, continuity reset, invented fact, wrong emotional target, reordered event, lost ending, dialogue collapse, or visual incoherence;
- approved replacement turn when available.

Do not train directly on unreviewed `finalTarget` values. Curate writer-approved targets first and exclude secrets, personal data, and unrelated document content.

## Evaluation Set

Maintain a fixed holdout set containing at least:

- immediate-continuation corrections;
- explicit removals and “keep the rest the same” instructions;
- canon-preserving feedback;
- intentional canon changes;
- event-order corrections;
- emotion-target corrections;
- endings that must survive a rewritten opening or middle;
- dialogue-led, mixed, and action-led episodes.

Score each stage separately for instruction coverage, contradiction removal, source fidelity, continuity, unsupported invention, and downstream survival of approved corrections.

## Rollout

1. Collect 25-50 reviewed JSON runs, prioritizing real feedback revisions.
2. Build deterministic stage-level checks and a human labeling sheet before model training.
3. Establish the holdout evaluation baseline on current prompts.
4. Improve prompts or add stage-specific repair using the labeled failure distribution.
5. Consider fine-tuning only after enough accepted/rejected pairs exist per stage; do not fine-tune one end-to-end model on mixed, unlabeled intermediate outputs.
