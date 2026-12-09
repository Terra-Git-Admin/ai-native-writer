# Plot Lab Levi V2 - Current Product and Test Handoff

Date: 2026-12-09
Status: Prompt suite v5.2 and the Workbook Levi plot room are live via PR #183.

## Release State

- PR: `https://github.com/Terra-Git-Admin/ai-native-writer/pull/183`
- Production merge commit: `30644efe7b9e1975c6f2ca870145a25b896896b5`
- Production host: VM-2 (`plotpix-2@192.168.0.170`), reached through the VM-1 private route; the checkout on VM-1 is retired and is not the production source of truth.
- Verified after deployment: production checkout matched the merge commit, the `ai-native-writer` PM2 process was online on port `3004`, and the public login and auth-session endpoints returned HTTP 200.
- Not yet verified: authenticated Workbook thread/revision/apply flow, full live Plot Lab generation, or paid real-AI generation against prompt suite v5.2. The clean release worktree intentionally had no auth/provider secrets.

## Workbook Levi Plot Room

- Workbook chat is user-driven: writers can request a thread map, alternative future chains, a targeted episode/range/full-chain revision, season compression/extension, or micro/macro cliffhanger options.
- Thread summaries state participants, current state, latest movement, and possible next turns without automatically rewriting plots.
- Alternative chains remain conversational drafts. Chat history is restored into Levi's model context so an active branch can continue after reload.
- Apply-ready revisions use explicit episode boundaries. The UI lists the exact affected episodes and requires confirmation before atomically replacing them in Microdrama Plots.
- Apply creates a tab version checkpoint and records bounded lineage metadata: writer instruction, assistant proposal, affected episode numbers, and Workbook Levi source.
- The Workbook Assistant opens at a wider default width for plot review. Canonical material never changes from generation alone.

## Plot Lab v5.2 Spine Shape

- Preserve the approved spine movement count by default. Adding or splitting a movement requires writer intent or a necessary major reversal and must be surfaced as a structural change.
- Plan the complete season beyond Episode 30 even when existing plots stop earlier; the generation frontier is not the ending.
- Normal movements generally span 6-9 contiguous episodes.
- Episode 8 remains inside the opening runway movement. The spine UI marks `Monetization paywall · E8` on the owning movement instead of presenting a standalone one-episode movement.
- A typical four-movement shape after a locked pilot is E2-8, E9-15, E16-22, and E23-31; ranges remain story-dependent.

## Current Local Handoff

- Worktree: `D:/codex-global/anw-plot-lab-prompt-quality`
- Branch: `feat/plot-lab-character-driven-episodes`
- Local URL: `http://localhost:3012`
- Test document: `http://localhost:3012/doc/z5d_mcSWWCok`
- Release path completed: feature branch -> PR #181 -> `main` -> production VM webhook for `writer.plotpix.ai`.
- AI test state: no fresh paid generation was run for v5.1.

## Local Generation Contract (Prompt Suite v5.1)

- Quality is generated in the mapper, Story-beat, episode-architecture, and episode-writing prompts. There is no creative critic, repair, or post-generation review call. Structurally usable output is retained with warnings rather than rejected for advisory content findings.
- Episodes 32-35 are normal ending guidance, not a hard cap. Levi may extend only enough to complete an already active arc and records the reason.
- The approved spine is the central route. The three recommended Story beats (or three to four writer-selected beats) are season-level threads that are caused by one spine movement and materially alter a later movement. Episode incidents and discoveries do not inflate this count.
- The opening through the monetization episode is one setup runway. Episode 8 is the default monetization turn unless the source or writer specifies another episode. Levi first defines the paywall image, viewer investment, paid-story promise, responsible character motive/access/opportunity, Episode 7 trigger, and Episode 9 response, then assigns visible setup steps backward through earlier unlocked episodes.
- A target-episode instruction is backplanned through motive, intention, capability, access, opportunity, trigger, and earlier setup, then written forward as a Because/Then chain. Locked episodes are never retrofitted.
- Every episode carries one dominant purpose and normally two to four playable scene movements. It shows locations, entrances, physical business, obstacles, reactions, and interaction rather than merely naming a development.
- Discoveries require an active objective, directing clue, credible access, opportunity, and consequence. Named characters require motive, intention, relevant knowledge, capability or authority, access, opportunity, expected outcome, and actual consequence.
- Existing character traits, responsibilities, hobbies, props, and rituals are preserved and used only when they cause closeness, separation, leverage, access, error, or plot movement. Levi does not invent a replacement trait when the source already supplies one.
- Every episode ends on an earned cliffhanger, with varied type and scale. The following episode's first playable movement answers, evades, reacts to, continues, or deliberately defers it before any unrelated time/location jump. Levi must not invent a random attack, authority, contract, gala, or emergency merely to create an ending.
- Episode writing runs sequentially in chunks of at most five. Each chunk receives the exact previous two episodes, applicable raw writer directives, active state, and unresolved handoff; first-pass arc batches are not parallelized.
- New named story-bearing characters originate in the spine or a selected beat, have a continuing causal function, recur, and receive a payoff or exit. Incidental utility roles remain unnamed.
- Writer guidance is stored as structured directives with all target episodes/transitions, directive kind, source phase, target artifact, scope, voice-take reference, and downstream persistence. The untouched raw instruction remains binding; character/canon corrections persist through later phases.

## Training Lineage Contract

- Plot Lab captures the earliest generated plot as `first_generation` and AI or writer revisions as parent-linked `interim_generation` snapshots using the existing content-lineage tables.
- Snapshot metadata records the Plot Lab session, job, action, writer message, directive, voice take, source hash, prompt/model version, selected beats, arc, artifact version, and author.
- Copying an episode to the Microdrama Plots workbook creates a durable `final_saved` plot checkpoint bound to its stable story-spine and exact spine-revision IDs. This records what was moved into the workbook, but it is not final training acceptance.
- Predefined generation preserves the exact spine revision it consumed. Each later Writer export creates a separate `final_export` plot snapshot for that same revision and export ID, alongside the exported Predefined snapshot and content-export event.
- Episode-number-only or similarity-only matches are not training-ready. The first-pass lineage report exposes a training-ready Plot Lab chain only when the first plot, `final_saved` workbook checkpoint, exact used spine revision, Predefined generation run, and export-specific `final_export` snapshot are linked with high-confidence identifiers.
- Canonical scope ignores prior Levi-managed plot sections and decisions, so previously generated routes cannot masquerade as writer-locked source material.
- Autobuild receives an explicit three-beat recommendation based on spine reach, causal setup, distinct ownership, and payoff rather than selecting the first beat on the first three pages.

## Product Outcome

Levi helps the writer plan the remaining series without rewriting episodes that already exist. The writer confirms the planning scope, approves a compact high-level spine, chooses a controlled set of additive Story beats, and receives an editable episode plan. Levi still builds the enriched arc map internally, but writers do not review it as a separate phase.

The three visible phases are Story spine, Story beats, and Episode plan. Each phase occupies the full working pane while active. A phase change replaces the pane and shows one full-phase loading state; progress or completion must never be communicated only above or below the current scroll position.

## Scope and Locking Contract

- Before the first spine review, show a central planning-scope confirmation.
- Scope confirmation happens before provider resolution or any paid generation call.
- State which existing episodes are locked and which episode range Levi will plan.
- Episode ranges are indicative and may change later.
- Existing written episodes remain locked; planned episodes are editable.
- If feedback or an edit may change a written episode, approved spine, or other approved phase decision, show a blocking confirmation message. The server rejects the mutation unless `confirmLockedChange` is explicitly supplied; confirmation preserves the prior version in history before continuing.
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
- Creative generation preserves usable output with generation warnings where possible; prose-quality variance must not discard an otherwise structurally usable plan.
- Full-phase loading replaces stale interactive content while transitioning to another phase. Additional Story beat generation is the exception: it keeps the existing beat list visible and adds one compact inline progress notice.
- Provider/setup failures surface useful local errors rather than only a generic failure.
- Restart is available when a session exists and clears the current active route while keeping recoverable history.

## Verification Completed

- Focused ESLint passed for the v5.1 prompt, runner, service, lineage, report, replay, and regression-test files.
- `npm run test:plot-lab-season-plan` passed.
- `npm run test:plot-lab-v2` passed.
- `npm run test:plot-lab-v2:api` passed.
- `npm run test:first-pass` passed.
- `npm run build` passed.
- `git diff --check` passed apart from the existing prompt-file line-ending warning.

Fresh paid v5.1 generation and authenticated browser dogfood were not run, so creative-output behavior and the full live lineage chain are not yet signed off.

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
