# Plot Lab Levi V2 - Current Product and Test Handoff

Date: 2026-12-08
Status: Canonical local implementation contract; implemented and automated-check verified, awaiting writer end-to-end dogfood

## Current Local Handoff

- Worktree: `D:/codex-global/anw-plot-lab-prompt-quality`
- Branch: `feat/plot-lab-character-driven-episodes`
- Local URL: `http://localhost:3012`
- Test document: `http://localhost:3012/doc/z5d_mcSWWCok`
- Release path: feature branch to PR to `main`; merge triggers the production VM webhook for `writer.plotpix.ai`
- AI test state: no fresh paid generation was run during this pass

## Episode Quality Generation Contract (Prompt Suite v4.0)

- Quality is created in the mapper, Story-beat, arc-planning, and episode-writing prompts. Review is advisory: it may add warnings, but it does not discard usable output or trigger an automatic creative rewrite.
- The mapper preserves an existing, story-usable personal anchor for each key character. It must not invent a replacement when the source already provides one. When no usable anchor exists, it may create one cautious, grounded anchor.
- Story beats use an approved character anchor only when it changes the story by pulling characters closer, pushing them apart, or advancing the plot. Anchors are not standalone hobby or personality beats.
- A new named story-bearing character must originate in a selected Story beat, enter with an immediate effect, recur, and receive a payoff or exit. Incidental utility roles remain unnamed.
- Each episode plot targets roughly 120-200 words and 2-4 playable scene movements. It shows locations, entrances, actions, obstacles, reactions, and concrete interaction instead of summarizing development abstractly.
- Each episode carries one dominant purpose and at most one supporting development so the episode is neither empty nor overloaded.
- Every non-finale episode ends on a concrete event already in motion; the next episode resolves that exact event. The finale closes the season instead of manufacturing another cliffhanger.
- Saved schema-v3 sessions and their stored Story-beat phase versions hydrate into schema v4 without losing approved work, selections, or history.

## Product Outcome

Levi helps the writer plan the remaining series without rewriting episodes that already exist. The writer confirms the planning scope, approves a compact high-level spine, chooses a controlled set of additive Story beats, and receives an editable episode plan. Levi still builds the enriched arc map internally, but writers do not review it as a separate phase.

The three visible phases are Story spine, Story beats, and Episode plan. Each phase occupies the full working pane while active. A phase change replaces the pane and shows one full-phase loading state; progress or completion must never be communicated only above or below the current scroll position.

## Scope and Locking Contract

- Before the first spine review, show a central planning-scope confirmation.
- State which existing episodes are locked and which episode range Levi will plan.
- Episode ranges are indicative and may change later.
- Existing written episodes remain locked; planned episodes are editable.
- Older approved versions remain recoverable through durable lineage when feedback produces a revision.

## Phase Contracts

### 1. Story spine

- Present high-level movements grouped by approximate episode range.
- Each movement shows a title, one summary, and prioritized progression bullets.
- Details are collapsed by default; Edit sits beside expand/collapse and turns that saved movement into one in-place text field containing the title, summary, and bullets. It must not append a second editor or split the movement into separate form fields.
- The writer either approves the spine or opens `Suggest changes` to type or dictate feedback.
- Feedback creates a revision proposal. The writer approves the revision or keeps the approved version.
- Approval is the single primary action and advances to Story beats.

### 2. Story beats

- Generate a varied batch labeled by beat kind/lens.
- Cards contain only the label, title, and short promise.
- Selection uses explicit `Select` / `Remove`, selected tint, checkmark, and selected position.
- The valid range is 3-4 beats; three is recommended. Continue remains disabled with an explanatory count until the minimum is reached.
- Selecting beyond four requires replacing an existing selected beat; excessive selection must never break generation.
- `View more` reveals the remaining batch progressively.
- `More Story beats` opens an instruction box before generation. It does not generate immediately.
- Existing beats remain visible while the requested batch generates. When ready, the new batch appears above them as a collapsed `New beats ready` group; the writer decides when to open it.
- `Add my own` accepts a title and story promise, then adds and selects it when capacity permits.
- Beat cards have no edit control and no per-card thumbs up/down.
- The single primary action approves the beats and generates the episode plan. Enriched arc construction happens internally as part of that job.

### 3. Episode plan

- Group episodes under collapsible spine sections rather than boxed card grids.
- Individual episodes are inline, collapsible, editable, and copyable as one complete plan.
- Do not show individual thumbs up/down.
- Keep save-as-candidate and master promotion as deliberate end-state actions, with replacement confirmation for master promotion.
- Missing episodes are recoverable by targeted retry; valid generated episodes remain safe.

## Conversation and Artifact Visual Language

The pane is wider by default and preserves useful editor space responsively. Content uses one consistent taxonomy:

- **Writer message:** right-aligned compact filled bubble.
- **Levi message:** left-aligned readable prose with a Levi label; no decorative chat bubble.
- **System/status message:** full-width quiet strip for state, progress, warning, or recovery copy.
- **Generated proposal:** clearly labeled draft/revision artifact with version and approval state.
- **Approved artifact:** divider-based structured content, not a chat bubble or decorative card stack.
- **Action/recovery message:** explicit next action attached to the affected phase.

Generated artifacts and ordinary conversation must be visually distinguishable without introducing a second workflow rail or dashboard.

## Feedback and Voice Contract

- Approval and feedback are mutually exclusive modes; do not show two equal-hierarchy CTAs.
- `Suggest changes` opens the composer only when the writer chooses to revise.
- The composer includes the inline mic control and can receive a transcript.
- Transcript confirmation is a compact inline state, not another large box.
- Feedback targets the entire current phase. Levi decides which movements need revision while preserving unaffected approved work and prior versions.

## Reliability Contract

- Story Beat selection is constrained client- and server-side to 3-4.
- Invalid or overlarge selection returns actionable guidance before generation.
- Creative generation preserves usable output with review warnings where possible; prose-quality variance must not discard an otherwise structurally usable spine.
- Full-phase loading replaces stale interactive content while transitioning to another phase. Additional Story beat generation is the exception: it keeps the existing beat list visible and adds one compact inline progress notice.
- Provider/setup failures surface useful local errors rather than only a generic failure.
- Restart is available when a session exists and clears the current active route while keeping recoverable history.

## Verification Completed

- Focused ESLint passed.
- `npm run test:plot-lab-season-plan` passed.
- `npm run test:plot-lab-v2` passed.
- `npm run test:plot-lab-v2:real-ai` contract tests passed without fresh paid generation.
- `npm run build` passed.
- `git diff --check` passed apart from existing line-ending warnings.
- Local document route returned HTTP 200.

Visual browser automation was unavailable, so final interaction behavior has not been signed off by writer dogfood.

## Next Test - 2026-12-08

Run one clean end-to-end writer flow on localhost and verify:

1. port, auth bypass, docs, Plot Lab flags, provider/model mode, and useful error reporting;
2. restart and clean-session behavior;
3. planning-scope confirmation and locked episode range;
4. compact spine read/edit/voice-feedback/revision/approval;
5. clear 3-4 beat selection, replacement, `View more`, instructed generation, and custom beat;
6. direct transition from approved beats to episode generation, with no visible enriched-spine phase;
7. episode generation, collapsible sections, edit, copy, candidate save, promotion, and missing-episode recovery;
8. session history and exported test-session JSON.

Fresh real-AI generation is paid and requires explicit current-message approval before the test begins.
