# Predefined Episode Input Comparison Template
> Active reusable evaluation template; this is a method, not a product-status document.


Use this template before judging ANW vs an external generation tool. The rule is: compare input packets first, then compare outputs. Do not explain a quality delta until the content inputs, instructions, and constraint pressure are visible.

Keep raw scripts and customer material out of this template when possible. Link to approved local files, document IDs, job IDs, or short excerpts only when needed.

## Run Metadata

| Field | Value |
|---|---|
| Series / sample | |
| ANW document ID | |
| External tool | |
| Episodes compared | |
| Comparison owner | |
| Date | |
| Models | Captured for metadata only; do not use model difference as the first-pass explanation. |

## Evidence Inventory

| Artifact | Source | Exact path / ID | Status | Notes |
|---|---|---|---|---|
| ANW document | Writer | | Missing / Partial / Verified | |
| ANW job rows | `ai_jobs` | | Missing / Partial / Verified | |
| ANW context snapshot | `ai_jobs.context_snapshot` | | Missing / Partial / Verified | |
| ANW output | saved file / `result_json` | | Missing / Partial / Verified | |
| External prompt | user supplied | | Missing / Partial / Verified | |
| External output | saved file | | Missing / Partial / Verified | |
| External screenshot/settings | screenshot / notes | | Missing / Partial / Verified | |

Evidence confidence labels:

- **Verified**: directly from stored job rows, context snapshots, saved prompts, or source files.
- **Reconstructed**: inferred from code path plus saved docs.
- **Assumed**: based on user explanation only.

## Input Packet Ledger

Fill this before reviewing quality.

| Episode | System | Prior episodes included | Target plot included | Characters included | User guidance | Hidden/system context | Confidence |
|---|---|---|---|---|---|---|---|
| | ANW | | | | | | |
| | External | | | | | | |

## Instruction Ledger

Separate content from instructions. The same plot can behave differently under different instruction pressure.

| Episode | System | System/developer instruction | User instruction | Format constraints | Dialogue constraints | Continuity rules | Notes |
|---|---|---|---|---|---|---|---|
| | ANW | | | | | | |
| | External | | | | | | |

## Constraint Pressure Ledger

Summarize the task burden each system placed on the model.

| System | Required format burden | Continuity burden | Dialogue/craft burden | Shot/downstream burden | Likely effect |
|---|---|---|---|---|---|
| ANW | | | | | |
| External | | | | | |

Common ANW pressure checks:

- Canonical Visual / Dialogue / V.O. format
- Sequence grouping
- Pickup discipline
- Plot fidelity and plot-mechanics fidelity
- Character knowledge consistency
- Dialogue line-count target
- Visible behavior track
- V.O. and silence-beat requirements
- Power shift, subtext, and cross-purpose dialogue
- Downstream shot-generation signals

## Input Difference Diagnosis

Use this to explain likely causes before reading output preference into the evidence.

| Difference | Appears in | Likely effect on output | Evidence strength |
|---|---|---|---|
| | | | |

## Output Delta Matrix

Only fill after the input packet and instruction ledgers are complete or explicitly marked unknown.

| Episode | Dimension | ANW observation | External observation | Winner / no winner | Likely root cause |
|---|---|---|---|---|---|
| | Energy / immediacy | | | | |
| | Plot fidelity | | | | |
| | Dialogue naturalness | | | | |
| | Character voice | | | | |
| | Spatial continuity | | | | |
| | Knowledge continuity | | | | |
| | Visual clarity | | | | |
| | Format usefulness | | | | |
| | Downstream readiness | | | | |

## Root Cause Summary

Classify each major delta under one or more causes:

- Source material difference
- Character/context difference
- Instruction-load difference
- Prompt priority conflict
- Constraint overreach
- Missing salience / context dilution
- Runtime/model variance
- Manual edit / process artifact

## Decision

| Question | Answer |
|---|---|
| Do we have enough evidence to compare outputs? | Yes / No |
| Highest-confidence root cause | |
| Follow-up evidence needed | |
| Recommended next experiment | |

## Acceptance Checks

- Every output judgment traces back to a known input or instruction difference, or is marked unresolved.
- ANW inputs are labeled Verified, Reconstructed, or Assumed.
- The analysis does not default to model difference before checking inputs and instructions.
- If ANW `context_snapshot` is missing, the comparison explicitly says the ANW packet is reconstructed, not verified.
- If the external tool used a shorter/lighter prompt, constraint pressure is treated as a candidate root cause.
