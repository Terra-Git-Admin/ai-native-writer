# Surgery Lab — Product and Implementation Spec
> Active locked specification. Implementation remains backlog work and must start with a current schema/transaction audit.


_Status: Spec locked for implementation planning_
_Date: 2026-12-03_
_Product: AI Native Writer_
_Scope: Portrait stories only in v1_

## Product intent

Surgery Lab is a post-draft story repair workflow. It runs against an existing story, applies the Levi V2 storytelling framework, identifies structural weaknesses without overwhelming the writer, and turns approved findings into controlled changes across Microdrama Plots and affected Predefined episodes.

The core promise is: diagnose the whole story, protect what the writer wants protected, show only useful and actionable gaps, and never change downstream work without explicit review and confirmation.

## V1 decisions

- Available to every document owner behind a feature flag once enabled.
- Portrait documents only. Landscape support is out of scope for v1.
- The initial scan reads the full `Microdrama Plots` tab as the story source of truth.
- The writer chooses one operating mode before scanning:
  - **Surgical:** preserve the climax and major story events; improve execution, causality, pacing, setup/payoff, and character movement around them.
  - **Changes allowed:** the lab may recommend changing major events when the framework finds a stronger story solution.
- The writer may protect Episodes 1 through N; default N is 8. They may change N or select no protected range.
- Findings that belong wholly inside protected episodes are not shown and are never applied.
- An optional instruction box lets the writer add current concerns or constraints.
- Existing admin Plot Scan remains available during beta; Surgery Lab does not replace it yet.

## Writer flow

### 1. Set up the surgery

The entry screen explains what will be examined and what can change. It contains mode selection, protected episode range, and optional instructions. The primary action is **Scan story**.

### 2. Review the diagnosis

Results use a calm, linear review rather than chat or a card-by-card wizard:

1. **What’s working** — strengths worth preserving.
2. **Fix now** — Must findings, selected by default.
3. **Worth improving** — Should findings, unchecked by default.
4. **Optional polish** — Could findings, unchecked by default.

Each finding must explain:

- what the reader may experience;
- where it occurs;
- why it matters to the story;
- the proposed repair direction;
- what would be preserved;
- which episodes may change.

The user approves findings, not raw prompt output.

### 3. Review plot patches

Approved findings produce editable episode-level diffs for `Microdrama Plots`. The writer can edit, accept, or reject each proposed patch. Nothing is written yet.

Before apply, the system rechecks source hashes. If the story changed after the scan, the operation stops with a stale-state message and offers a rescan; it does not auto-merge.

Confirmed plot patches apply as one coherent atomic batch. A pre-Surgery version snapshot is retained.

### 4. Review downstream impact

After plots are applied, Surgery Lab determines downstream impact and shows:

- every existing Predefined episode whose plot changed;
- additional episodes whose dialogue, setup/payoff, continuity, character state, or visual logic may now be affected.

The writer approves the impact list before any Predefined drafting begins.

### 5. Review Predefined patches

For approved impacted episodes, Surgery Lab proposes surgical diffs against the existing Predefined text. It must not regenerate the whole episode. If a safe local repair is not possible, mark the episode **Manual rewrite required** and explain why.

The writer edits/accepts/rejects the episode diffs, then confirms one atomic apply. Existing section identities and lineage remain stable.

## Diagnosis framework

The scan should use the established Levi V2 storytelling context and explicitly assess:

- premise and dramatic engine;
- causal logic and missing setup;
- contradictions and continuity;
- pacing, escalation, reversals, and episode-end propulsion;
- character want, agency, decisions, costs, and arc movement;
- relationship progression and emotional processing;
- conflict repetition or stalled beats;
- setup/payoff and planted information;
- climax preparation and resolution;
- opportunities to make scenes clearer, sharper, more surprising, or more emotionally effective.

The model must separate observations from recommendations, cite episode evidence, avoid inventing unsupported canon, and respect the selected mode and protected range.

## Persistence and state model

Create durable `surgery_runs` and `surgery_actions` records and link all AI work to existing durable `ai_jobs` infrastructure.

Suggested run phases:

`scanning → diagnosis_review → plot_drafting → plot_review → plots_applied → impact_review → script_drafting → script_review → complete`

The run should persist:

- document/user ownership and orientation;
- mode, protected range, and writer instructions;
- prompt/model versions;
- source snapshot and per-section hashes;
- structured findings and user selection state;
- proposed and edited patch payloads;
- impact decisions;
- job/retry/failure state;
- apply timestamps, version IDs, and lineage references.

## Patch and safety rules

- Use stable section/episode identifiers, never display order alone.
- Validate exact source and per-target hashes before each apply; return conflict status on staleness.
- Preserve episode heading attributes, section UIDs, story-spine IDs, and generation IDs.
- Apply each approved stage transactionally: all selected patches succeed or none do.
- Record a pre-apply document version and lineage artifacts for diagnosis, proposal, user edits, and final accepted output.
- Never modify protected episodes.
- Never silently add an episode to downstream scope.
- Retry AI drafting safely through durable jobs; do not repeat an already committed apply.

## Prompt suite

Introduce versioned prompts with v1.0 titles and a dated 2026-12-03 changelog:

1. Story diagnosis
2. Plot patch drafting
3. Downstream impact analysis
4. Predefined surgical patch drafting

Each prompt returns strict structured output and is validated server-side. The patch prompts receive only approved findings/impacts and the minimum relevant source context.

## Delivery sequence

1. Persistence, action state machine, source snapshots, hashes, and transactional patch engine.
2. Diagnosis prompt, validation, durable job orchestration, and failure/retry handling.
3. Linear setup/diagnosis UI, finding approval, editable plot diffs, and atomic plot apply.
4. Downstream impact analysis, explicit scope approval, surgical Predefined diffs, and atomic apply.
5. Regression fixtures, real-AI dogfood, telemetry, feature-flag rollout, and beta comparison with admin Plot Scan.

## Acceptance criteria

- A Portrait document owner can start a Surgery run from an existing story.
- The full Microdrama Plots story is scanned, while the configured protected range remains untouched and hidden from findings.
- Mode and optional instructions materially constrain the diagnosis and patches.
- Findings are structured, evidence-based, friendly, prioritized, and individually selectable.
- Only approved findings produce plot patches; only confirmed patches are applied.
- Any stale source prevents apply without partial writes.
- Every changed existing Predefined episode is surfaced, and additional ripple effects are explained.
- No Predefined episode is changed until its impact and diff are approved.
- Predefined updates are local surgical patches or explicitly marked for manual rewrite; whole-episode regeneration is prohibited.
- Each apply is atomic, versioned, recoverable, and traceable through lineage.
- Failed or interrupted AI jobs can resume/retry without duplicate application.

## Explicit non-goals

- Landscape documents.
- Reviewer/non-owner access.
- Full Predefined episode regeneration.
- Direct propagation into Comics Dash or other external production systems.
- Automatic deployment or automatic production enablement.
- Replacing the existing admin Plot Scan during the beta.

## Next implementation checkpoint

Start from a clean dedicated worktree based on the latest intended upstream `main`. First verify the current document/version/job schemas and tab-update transaction path, then implement the persistence/state-machine and safe patch foundation. Migration execution, paid AI testing, push, PR, merge, and deployment all require separate current-message approval.
