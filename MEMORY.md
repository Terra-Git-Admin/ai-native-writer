# MEMORY.md — AI Native Writer

Decision log and session summaries. Read at every session start.

---

## Session - 2026-12-09 (Levi V2 causal planning v5.1 live)

- Worktree: `D:/codex-global/anw-plot-lab-prompt-quality`; branch `feat/plot-lab-character-driven-episodes`. Prompt suite v5.1 shipped through PR #181 and is live from merge commit `70dfc5c3167cc3735fbf13aab496a65118059848`.
- Canonical scope now strips all Levi-managed plot sections before computing accepted plots, latest locked episode, and the source receipt. Old generated routes can no longer become false immutable canon.
- The prompts now make the approved spine the central route, treat selected Story beats as season-level causal threads, backplan target-episode requests, plan the monetization turn upstream, require motive/intention/access/opportunity for character actions and discoveries, reuse established character traits, and use earned outgoing turns instead of forced cliffhangers.
- Episodes 32-35 are guidance rather than a hard cap. Levi may extend minimally to complete an active arc and records the rationale. Advisory content findings no longer fail generation: the creative critic, repair, continuity-review, and creative-review calls were removed; missing-episode technical retry remains.
- Writer text/voice guidance is stored as structured directives and carried to the relevant downstream prompts. Autobuild uses three complementary model-recommended Story beats rather than the first beat on the first three pages.
- The start flow now compiles and displays locked scope before resolving the AI provider or starting paid generation. Feedback or edits that may alter a written episode, approved spine, or approved phase decision require an explicit user confirmation in the UI and at the service boundary; prior versions remain in history.
- The visible flow remains Story spine -> Story beats -> Episode plan. Monetization and ending-extension context appear as compact episode-plan details; enriched-spine architecture remains internal for compatibility.
- Automated verification passed after the locked-change addition: TypeScript, focused ESLint, season-plan tests, Plot Lab V2 state-machine and mocked API suites, production build, and diff checks. Earlier in the same worktree, the real-AI contract/static, migration, and corrective suites also passed.
- Metadata lineage now records first generation, feedback/writer revisions, the exact `final_saved` Microdrama Plots spine revision, the Predefined generation that consumed it, and an export-specific `final_export` snapshot. The first-pass report marks a chain training-ready only when those exact identifiers match.
- Post-release verification passed on VM-2: checkout matched the merge commit, PM2 was online with zero unstable restarts, and public login plus auth-session endpoints returned HTTP 200. Paid real-AI generation and authenticated browser dogfood were not run; Chrome automation permission was unavailable for the new-document smoke.

## Session - 2026-12-08 (Levi V2 character-driven episode quality live)

- Released the prompt-first Levi episode-quality upgrade through PR #179. It merged to `main` as `61d42c9685f8b4878f0c347bdd9aa1cf656d3b88` and deployed successfully to the active production VM-2 service.
- Prompt suite v4.0 preserves existing character anchors, uses those anchors causally in selected Story beats, requires new named story-bearing characters to originate in beats and recur to payoff/exit, targets 2-4 playable scene movements per episode, balances episode density, and requires concrete in-motion non-finale cliffhangers.
- Creative and continuity review are advisory only: findings become warnings and usable generation is retained. Automatic creative/continuity rewrites were removed; technical missing-episode retry remains.
- Backward compatibility: season drafts hydrate to schema v4 and stored v3 Story beats normalize missing `characterAnchorUses` safely.
- Verification passed: season-plan, Plot Lab V2, real-AI contract/static, migration, corrective, focused ESLint, production build, and diff checks. No paid real-AI generation was run.
- Production verification passed on VM-2: checkout matched the merge commit, PM2 was online on port 3004, and public login plus auth-session endpoints returned HTTP 200.
- Deployment routing lesson: VM-1 contains `RETIRED_PROD_ON_VM2.txt`; production is VM-2 at `plotpix-2@192.168.0.170`, reachable through VM-1's private network route. Do not verify production against the retired VM-1 checkout.
- Still open: authenticated production creation and end-to-end Plot Lab smoke, plus an explicitly approved paid real-AI run to evaluate the new content contract with writer feedback.

## Session - 2026-12-08 (Levi V2 phase UX and end-to-end test handoff)

- Project/worktree: `D:/codex-global/anw-plot-lab-levi-v2-execution`; branch `feat/plot-lab-levi-v2-execution`; localhost `http://localhost:3012/doc/z5d_mcSWWCok`.
- Implemented the writer-reviewed four-phase flow: scope confirmation, compact Story spine, controlled Story Beat selection, compact Enriched spine, and inline collapsible Episode plan.
- The pane is wider and uses a consistent message taxonomy for writer, Levi, system/status, generated proposals, and approved artifacts.
- Spine cards now use title, summary, and three prioritized progression bullets; expand and edit share the same compact surface.
- Approval and feedback are mutually exclusive. `Suggest changes` opens typed/voice feedback; revisions require explicit approval and preserve the approved version.
- Story Beat selection is explicit and limited to 3-4, with replacement at capacity, progressive `View more`, prompt-first `More Story beats`, and `Add my own`.
- Loading now replaces the entire active phase; usable drafts survive quality warnings; targeted missing-episode recovery preserves valid episodes.
- Verification passed: focused ESLint, season-plan regression, Plot Lab V2 regression, real-AI contract regression, production build, diff check, and localhost HTTP 200.
- Visual browser automation was unavailable. No fresh paid AI generation, commit, push, PR, merge, migration, shared write, deployment, cloud mutation, or external send occurred.
- Canonical current handoff: `docs/plot-lab-levi-v2-current.md`; older V1 cockpit/product docs are historical.
- Next 2026-12-08: run the full writer flow end to end on localhost, including restart, scope, all approvals/feedback, voice, beat limits, episode recovery, history, and test-session export.
- Fresh real-AI generation remains explicitly approval-gated.

## Session — 2026-07-20 (Multi-Step Episode Pipeline — LOCAL TESTING COMPLETE, ready for staging)

- **Status:** All 8 build-steps coded + local testing done end-to-end. Branch `feat/multi-step-episode-pipeline`. NOT pushed to staging yet.
- **Bugs fixed during local testing:**
  1. **Gating broken** — stub H1-only tabs read as non-empty. Fixed: strip `[H1]` lines, require >30 chars.
  2. **No lock reason shown** — added `requiredTabLabel`; shows `"Fill [Tab] first"` on disabled buttons.
  3. **Input visible on all tabs** — conditioned on `activeTab.type === "workbook"`.
  4. **UI redesign** — removed all old WorkbookActions (skeleton, pilot, plot chunks). Sidebar: compact Actions section (2×2 pipeline grid + "Create Pre-defined Episode" below it) → large streaming/messages area → input (workbook only).
  5. **History clear on step click** — pipeline step button confirms "Run X? This will clear chat history." then clears before firing.
- **Create Pre-defined Episode retained** — `next_reference_episode` aiJob (server-side pipeline). Standalone button below pipeline grid. Discard/Append to Workbook flow intact.
- **Tab unlock lag (known, deferred)** — unlock doesn't refresh until tab-switch. Root cause: parent `tabs` state only updates on tab-switch. Fix = parent save flow must push updated content into `tabs`. Separate task.
- **Backfill confirmed working locally** — `POST /api/admin/backfill-pipeline-tabs`: 44 docs, 40 updated.
- **Full pipeline tested:** Build World → copy to World State → Suggest Beats unlocks → Connect Story → Write Plots. All 4 agents produce output.
- **Next:** push branch to staging → run backfill on staging → E2E test on staging → PR to main.

---

## Session — 2026-07-17 (Multi-Step Episode Pipeline — PLAN AUDITED vs live code → v1.1; EXECUTE TOMORROW 18 Jul)

- **Worked on:** Full code audit of the finalized plan against the live repo before handing to a 4.6 executor. Planning only — still **NOT CODED**.
- **Verdict:** AI/route half (Files A–D minus tab bits) accurate. Tabs half (File E) was materially wrong — rewritten in the feature doc (now v1.1).
- **Blockers found & fixed in the doc:**
  1. Wrong path — canonical tabs live at `src/lib/canonical-tabs.ts`, NOT `src/lib/db/canonical-tabs.ts`.
  2. Backfill design was dead — plan said add `ensurePipelineTabs` on the tabs GET load path, but **heal-on-load was removed for perf** (tabs GET now logs `heal-skip`/`healRan:false`; single SQLite instance). Re-adding per-GET writes = the exact regression from the July perf crisis.
  3. New tab types must be added to `classify()` in `src/lib/tab-heal.ts` or `healFixedTabs` demotes them to "custom" and reshuffles positions. Plan never mentioned `tab-heal.ts`.
- **Accuracy fixes in doc:** `renderTab` is a non-reusable closure (use exported `tiptapJsonToTagged`); plot spec is **11 `[P]` blocks** but its own closing line at prompts.ts `:2326` mis-says "Ten" (fix on copy); sidebar `mode` is hardcoded `"chat"` (`:137`) + closure deps must include `activeStep`; `VALID_TYPES` (tabs route `:10-21`) needs the 3 new types; thinking hardcoded ON + model `claude-sonnet-4-20250514` in route (`:65,:77`).
- **CONFIRMED true:** `tabs.type` is plain text at `schema.ts:87` (`:75` is just the `sqliteTable(` line) → NO migration. `AIChatSidebar` already has `tabs`+`activeTab` props → gating needs no new plumbing. Route `Mode`/`FALLBACK_PROMPTS`/`getSystemPrompt` anchors correct.
- **Two founder decisions LOCKED:** (1) existing-doc backfill = **one-time admin route** (`POST /api/admin/backfill-pipeline-tabs`, mirror `prune-versions/route.ts`), NOT a load-path hook; (2) integration = **fold the 3 tabs into `CANONICAL_TABS`** + extend `CanonicalTabType` + `classify()`, reusing the seed/repair path (no parallel seeder).
- **Still unverified before handoff:** pilots actually live in predefined Episode 1 (build-step 1's 2nd assumption) — confirm against a real doc.
- **Next session (18 Jul): START EXECUTING** from build-step 1 with the v1.1 feature doc + refreshed mirror. Both banners still say NOT CODED until then.

## Session — 2026-07-17 (Multi-Step Episode Pipeline — PLAN FINALIZED, NOT CODED)

- **Worked on:** Full interactive planning of the Multi-Step Episode Pipeline (replaces the broken Series Skeleton flow). Planning only — **no code written, no branch, no repo changes.**
- **Deliverable (shareable, executor-ready for a 4.6 session):** `D:\plotpix\FEATURES\feat-multi-step-episode-pipeline.md` (mirror: `C:\Users\vikas\.claude\plans\playful-hopping-barto.md`). Both carry a clear "NOT CODED" banner.
- **Decisions locked (final):**
  - 4 steps on the **inline chat path** (`/api/ai/edit`), NOT durable jobs: Build World → Suggest Beats → Connect the Story → Write Plots.
  - AI drafts into **chat**; writer transfers to Workbook, edits, then **manually moves** to each step's locked final tab. Filling that tab (non-empty) gates/unlocks the next step's button. No auto-apply, no code lock action.
  - **3 new tabs** (`world_state`, `beat_sequence`, `story_logic`) + existing `microdrama_plots` for output. **No DB migration** — `tabs.type` is a text column (confirm `schema.ts:75` before build).
  - **Fixed minimal context per step** via new `buildPipelineStepContext` — never `buildAIContext`. Per-step SENDS/EXCLUDES contract kills dilution (user's explicit concern). Build-step 3 is an echo-stub "dilution gate" to verify.
  - Build World targets the **SERIES end** (post-pilot state + series-end destination from OG story arc), not pilot end.
  - Plots match the existing 11-paragraph `NEXT_EPISODE_PLOT_SYSTEM_PROMPT` format; causality (Story Logic) tab feeds the Plot Arc / Phase fields the skeleton used to supply. 4 new prompts.
- **Open assumptions the executor must confirm first:** (1) `tabs.type` is text (no CHECK enum); (2) pilots live in predefined Episode 1.
- **Next session priorities:** hand the feature doc to a fresh 4.6 session; execute from build-step 1. Skeleton decommission is a separate later PR after this is proven.

## Session — 2026-05-29

- **Worked on**: Pilot Episode Agent + Research Agent improvements
- **Completed**:
  - PR #61 — merged and deployed to prod
  - Rewrote CLAUDE.md to follow project template (was long technical reference, now structured session file)
  - Pilot Episode pre-check: if Original Research empty, opens Research Agent instead of failing
  - Research Agent: first response auto-applies to Original Research tab (markdown → structural tags)
  - End-to-end flow: Research Agent opened from Pilot Episode flow → after research saves, pilot job fires automatically (panel closes, AI sidebar opens, job starts)
  - `pilotPendingRef` in page.tsx tracks whether Research Agent was opened from Pilot flow — manual opens don't auto-trigger pilot

- **Key files changed**:
  - `src/components/ai/AIChatSidebar.tsx` — added `onOpenResearchAgent` prop + pilot pre-check in `handleStartJob`
  - `src/components/ai/ResearchAgentPanel.tsx` — added `tabs`, `onApplyToTab`, `onResearchApplied` props; `researchMarkdownToTagged()` conversion; auto-apply on first message
  - `src/app/doc/[id]/page.tsx` — wired `pilotPendingRef`, `onOpenResearchAgent`, `onResearchApplied`

- **Decisions made**:
  - Pilot pre-check is client-side (checks `tabs` state via `tiptapJsonToTagged`) — faster than letting job fail server-side
  - Research auto-apply fires only on first message (`messages.length === 0` before send) — follow-up questions don't overwrite the tab
  - Pilot auto-trigger only when `pilotPendingRef === true` — prevents unexpected pilot jobs when Research Agent opened manually

- **Next session priorities**:
  - Improve Pilot Episode prompt (user mentioned wanting to work on this)
  - Improve Research Agent prompt (user mentioned wanting to work on this)

---

## Session — 2026-06-08

- **Worked on**: ai-native-writer bug batch (one release) — Pilot button + char-routing, Pilot prompt quality, comment save-conflict + lost-highlight investigation. Branch `fix/pilot-routing-and-comment-bugs` (commit `98c3a5d`), build passed, **NOT pushed**.

- **Completed**:
  - **Bug #1 (code)** — Research Agent dumped its whole report (incl. `## Characters`) into the Original Research tab, leaving the Characters tab empty → Pilot job hard-failed on the empty-Characters guard (`actions.ts:371`). Two reported symptoms ("pilot button broken" + "characters in wrong tab") were ONE root cause. Fix: `ResearchAgentPanel.tsx` now `splitResearchAndCharacters()` routes the `## Characters` section → Characters tab (rest → Original Research), awaited BEFORE the pilot auto-fires. `markdownToTagged(text, h1Title)` (renamed from `researchMarkdownToTagged`).
  - **Bug #1b (prompt)** — rewrote `PILOT_EPISODE_SYSTEM_PROMPT`: purpose = CONVERSION (north star); cold-open framing; hook doctrine (lead-character reveal + sensory grab + planted question in first 5–10s; forbidden-openings list); THREE genuinely different pilots on one spine (NOT same-middle, may deviate from source); cliffhanger never resolved. Removed the two contradictions ("follow Episode 1 plot exactly", "differ ONLY in hook+cliffhanger / use best middle") that were causing the sameness. Aligned `actions.ts` pilot context label + task line. Kept working bones (output format, hard rules, imported craft modules).

- **In progress / handed off**:
  - **Bugs #2 + #3 = ONE reviewer poll/save race** (report-only per Vikas — protected code). Root cause: reviewer poll branch (`Editor.tsx:895-907`) unconditionally overwrites the editor every 5s with no in-flight guard, racing the 500ms debounced commentMark save. Poll wins → highlight wiped; stale push wins → `suspicious.overwrite`. Full root-cause + 4 ranked fix options in **`COMMENT-RACE-INVESTIGATION.md`**. Awaiting Vikas's fix-option decision.

- **Decisions made**:
  - All 3 bugs ship as one release branch; #2/#3 report-only — do NOT touch the protected poll/save code without approval.
  - Bug #1 fix approach = split characters to Characters tab (chosen over softening the pilot guard).
  - Pilot prompt = targeted rewrite (purpose/hook/options/cliffhanger), keep the working craft scaffolding.

- **Next session priorities**:
  - Push branch + open PR to `main` (run `npm run build` first — passed this session).
  - Live-verify on a real doc: run "Write Pilot Episode" with populated Original Research + Characters → confirm characters land in Characters tab, pilot fires, 3 options genuinely divergent with strong character-reveal hooks.
  - Decide a #2/#3 fix option from `COMMENT-RACE-INVESTIGATION.md` (recommended: Option 1 poll-guard + flush, plus Option 2 server mark-delta).
  - Optional: Vikas to paste good Pilot outputs → calibrate prompt voice/format.

---

## Session — 2026-06-10

- **Worked on**: Context misuse cluster — diagnosis and backlog entry. No code changed.

- **Completed**:
  - Read CLAUDE.md, MEMORY.md, ERRORS.md, COMMENT-RACE-INVESTIGATION.md at session start — full state restored.
  - Added 3 new issues (skeleton context, wrong agent trigger, finalized-copy regression) to BACKLOG.md as a single cluster entry with root-cause framing and high-level fix architecture.
  - Updated CLAUDE.md Known open issues with the context cluster.

- **Decisions made**:
  - These 3 issues are NOT to be patched piecemeal — they share one root cause: the AI call is stateless, always re-reads raw tabs, has no concept of approved/working-copy state.
  - Agreed 3-layer fix architecture: (A) working-copy / accepted-state concept, (B) per-mode context scoping declarations, (C) agent trigger isolation (button-only, never keyword-inferred).
  - Fix order: Layer 3 first (trigger isolation — cheap, surgical), then Layer 1 (working copy — highest user-visible impact), then Layer 2 (context scoping — cleanup).
  - Next step is an RCA dive into context assembly code before any implementation.

- **In progress / handed off**:
  - Branch `fix/pilot-routing-and-comment-bugs` (commit `98c3a5d`) still unpushed — still needs push + PR.
  - Comment race (#2/#3) still report-only, fix-option decision still pending.

- **Next session priorities**:
  - Push `fix/pilot-routing-and-comment-bugs` + open PR to `main`.
  - RCA dive: read context assembly code (`AIChatSidebar.tsx`, `route.ts`, `actions.ts`) to understand exactly how context is built per mode and where agent triggers are detected.
  - Decide fix option for comment race (#2/#3).
  - Propose scoped implementation plan for the context cluster (3 layers) before writing any code.

---

## Session — 2026-07-01

- **Worked on**: New "Plot Arc Discipline" structural concept for microdrama plot generation — a Foreshadow → Anticipation → Action → Reaction causal cycle per plot thread, requested by Vikas to stop episodes from introducing disconnected/random events. PR #75, merged and deployed same session.

- **Completed**:
  - Research grounding: mapped the concept to established craft (Dwight Swain's Scene/Sequel MRU cause-effect chain, Frank Daniel's 8-Sequence Structure, "domino plotting") — confirmed no single canonical source, it's a synthesis, and said so.
  - Ran an independent audit agent (fresh context, told to be skeptical) against the draft before implementing. It caught 2 critical bugs: (1) the spine would've been treated as one perpetual 45-episode arc, permanently burning a concurrency slot; (2) the series finale would've been incorrectly flagged as an "orphan arc." Both fixed before merge.
  - Found and reconciled a collision the audit agent couldn't see (no file access): `MICRODRAMA_SERIES_ENGINE`'s existing Escalation Ladder (5-8 eps, tension curve) and `MICRODRAMA_STORY_ENGINE`'s Plant-and-Payoff (15-ep window, object/phrase devices) sit in a similar episode-count envelope to the new Plot Arc (3-6, max 8) — added explicit "not the same as" language so the model doesn't conflate them.
  - Implemented in `prompts.ts`: `PLOT ARC DISCIPLINE` hard rule + `[H2] Plot Arc Map` output section + 2 new Structural Audit lines, added to both `SERIES_SKELETON_SYSTEM_PROMPT` and `SERIES_SKELETON_PREDEFINED_SYSTEM_PROMPT`. Matching `PLOT ARC STAGE TRACKING` rule + 10th output field added to `NEXT_EPISODE_PLOT_SYSTEM_PROMPT`.
  - Reprioritized `NEXT_EPISODE_PLOT_SYSTEM_PROMPT`'s inputs: previously-written Predefined Episodes (ground truth, now windowed to last 8) and the plot chain now outrank the Series Skeleton, which is demoted to "phase pacing + Plot Arc Map — authoritative only for what hasn't happened yet." Mirrors the PR #67/#74 precedent where the skeleton was found to go stale against what's actually written.
  - Fixed a factual error in the original pilot-linkage idea: there's no code path exposing Pilot Episode content to the Skeleton/Plot agents (3 variants are manual, never auto-merged) — corrected to ground Arc 1 in "Episode 1 as actually written" instead.
  - `loadNextEpisodePlotContext` in `actions.ts` updated: windows `predefinedEpisodes` to last 8 (was last 1, cliffhanger-only), reorders and relabels the assembled context.
  - `npx tsc --noEmit` and `npm run build` both clean before and after the final cherry-pick.
  - Caught and fixed a git hygiene issue mid-flow: the working branch (`feat/predef-episode-context-depth`) was stale — its base commit (PR #74) was already squash-merged to `main`, and `main` had moved 2 commits ahead. Fixed by cherry-picking the new commit onto a fresh branch off `origin/main` (`feat/plot-arc-discipline`) rather than pushing from the stale branch.
  - PR #75 merged (squash) into `main` at `eca6f41`. Cloud Build auto-deployed — confirmed live via `gcloud run revisions describe`: revision `ai-native-writer-00096-p6t`, created 3 min after merge, `commit-sha` label matches the merge commit exactly.

- **Decisions made**:
  - Shipped without live-testing the actual generation output first — explicit instruction from Vikas ("merge now as is") after being offered the option to live-test first. Flagged clearly before merging that this carries risk since there's no automated test coverage for prompt quality.
  - Concurrency cap of 2 is documented as a "generation-reliability guardrail for a single-pass LLM," not asserted as narrative law — so a future editor doesn't treat it as inviolable craft doctrine.
  - Did not touch `PLOT_CHUNKS_SYSTEM_PROMPT` (similar-shaped feature, intentionally disabled per CLAUDE.md) — treated as separate, out of scope.
  - Did not touch the orphaned `EPISODE_PLOT_ADAPTATION_WORKFLOW` (seeded as `adaptation_workflow` but not wired into any live route) — confirmed dead code, left alone.

- **Next session priorities**:
  - **Live-verify** (highest priority — shipped untested): regenerate a Series Skeleton on a real/test doc, check the Plot Arc Map is coherent and the concurrency cap holds; run Next Episode Plot on a doc with an existing skeleton + written episodes, check Plot Arc stage tracking and the ground-truth-over-skeleton precedence behave as intended.
  - Watch for: the Plot Arc Map going stale relative to actually-written episodes since nothing auto-regenerates it (flagged as an open risk during design — a written note tells the writer to periodically re-run Series Skeleton generation, but there's no enforcement).
  - Still pending from earlier sessions: comment race (#2/#3) fix-option decision; `fix/pilot-routing-and-comment-bugs` branch status should be checked (may be stale/already merged — verify before reusing, per this session's git-hygiene lesson).

---

## Session — 2026-07-14

- **Worked on**: Storyboard feature — per-beat image generation from predefined episodes. Admin-only.

- **Completed**:
  - `src/app/api/documents/[id]/visualize/route.ts` — new. Admin-only gate (`role === "admin"`). Two-step: (1) single `gemini-2.5-flash` call converts all beats (Visual | Dialogue | VO) to N image prompts as JSON — system prompt emphasises story communication (who/where/emotion/dialogue staging), not cinematography; (2) `Promise.allSettled` fires all N Imagen 3 calls in parallel (16:9). Individual beat failures return a grey placeholder; they do not kill the whole response. Accepts optional `episodeIndex` in body (0-based); default = latest.
  - `src/components/ai/StoryboardPanel.tsx` — new right-side panel (520px). Auto-fetches on mount. Vertical scroll of beat cards: Beat N pill + beat text + image + synthesized prompt in italic. Failed beats show error text in a grey box. Loading state has spinner + time estimate.
  - `src/app/doc/[id]/page.tsx` — `storyboardOpen` state; "Storyboard" toggle button in toolbar (fuchsia, admin + predefined_episodes tab only, sits next to Quality Agent); renders StoryboardPanel when open.
  - Updated CLAUDE.md: Storyboard added to AI Agents table + key files table.
  - Updated BACKLOG.md: Storyboard added to Done.

- **Decisions made**:
  - Admin-only (not owner-accessible). Follows Quality Agent pattern — same role check, same toolbar placement.
  - Single LLM call for all N prompts (not one call per beat) — cheaper and gives the LLM episode-level context for each prompt.
  - Image prompts framed as story communication, not cinematography: system prompt asks what characters feel toward each other, what the setting reveals, what the dialogue/VO means for the story — no shot types, camera angles, or lighting rigs.
  - No episode picker for now — always visualises the latest episode. A picker can be added later using the existing QualityAgentModal pattern + `episodeIndex` body param already wired in the API.
  - No GCS storage — images returned as base64 in the response. Acceptable for admin/preview use; persistent storage is a later decision.
  - Button toggles the panel (re-opens = re-generates latest episode). No caching.

- **Storyboard — Imagen 3 blocked (NOT working yet)**:
  - `imagen-3.0-generate-001` → 404 on `generativelanguage.googleapis.com/v1beta`. Tried `imagen-3.0-generate-002` → same 404.
  - Root cause: the Google API key stored in DB (`aiSettings` id: "google") is a Gemini API key. Imagen 3 is NOT available via the Gemini API endpoint — it requires **Vertex AI** (`aiplatform.googleapis.com`), which uses service account auth (not an API key).
  - Fix needed: switch `callImagen3()` to the Vertex AI REST endpoint. Auth = GCP service account (already available in Cloud Run via the default service account). No API key needed for the image gen call — only the Gemini API key usage in Step 1 stays.
  - Currently in prod: Step 1 (prompt generation via gemini-2.5-flash) works. Step 2 (Imagen 3 call) 404s for every beat, returning error cards.

- **Next session priorities**:
  - Switch `callImagen3()` to Vertex AI endpoint: `POST https://us-central1-aiplatform.googleapis.com/v1/projects/{PROJECT_ID}/locations/us-central1/publishers/google/models/imagen-3.0-generate-001:predict` with Bearer token from metadata server
  - 429/rate-limit fix still pending (GA model default + honor Thinking toggle + `onError` on streamText)
  - Comment race (#2/#3) fix-option decision still open

---

## Session — 2026-07-15

- **Worked on**: Performance Phase 1 — instrumentation + three DB/server optimizations. All 4 steps implemented as separate git branches (plan written previous session in PERF-PHASE1.md).

- **Completed**:
  - `perf/phase1-step0` — baseline instrumentation only. `tabs.get.timing` (msTotal, msHeals, msFinalRead, healRan, tabCount, totalContentBytes), `tab.content.timing` (msTotal, contentBytes), `tab.put.ok` gains msTotal + msVersionSnapshot + phase. Await preserved everywhere. Phase tag: "baseline".
  - `perf/phase1-step1a` — migration 0007 adds three indexes: `idx_tabs_doc_pos` (document_id, position), `idx_docver_doc_tab_created`, `idx_comments_doc_tab`. Schema.ts updated with Drizzle index defs. Phase: "idx".
  - `perf/phase1-step1b` — heal skip guard. Meta-only SELECT (no content) before the three heal functions. Skips all three when doc is already canonical (needsDefaultHeal=false, needsSplit=false, needsFixedHeal=false). Un-healed docs still take full path. Phase: "heal-skip".
  - `perf/phase1-step1c` — version snapshot moved off response path (void + .catch). Content save still awaited. msVersionSnapshot always 0 in logs. Phase: "snapshot".
  - All 4 branches build clean. Guard correctness verified: docs with archive tabs still trigger needsFixedHeal correctly.

- **Decisions made**:
  - Steps ship as separate branches (not one branch) so per-step baseline measurement is possible via the phase log field.
  - Step 1c trade-off accepted per plan: container kill between response and snapshot could drop one version row, never the content itself.
  - Phase 2 (payload slimming, would touch AI context) explicitly deferred — do NOT start without a separate design session.

- **Baseline measured (2026-07-15):**
  - 3 docs sampled: msTotal 2.2–6.9s, msHeals 2.2–6.9s, msFinalRead 3–5ms, all healRan=false.
  - Root cause confirmed: 99%+ of open latency is the 3 heal functions doing full SELECT * on every open just to return false. Actual content read is 3–5ms.
  - Results logged in PERF-PHASE1.md.

- **Steps 1a + 1b deployed (2026-07-15):**
  - Step 1b evolved: instead of a skip-guard, removed heal functions entirely. Baseline confirmed healRan=false on 100% of samples. New docs born canonical via buildCanonicalTabRows. Smaller, cleaner change.
  - Merged both as one commit to main (ffe9e3b), Cloud Build triggered.

- **Next session priorities**:
  - Check logs after deploy — open a doc, filter tabs.get.timing, confirm msTotal drops from 2–7s to under 50ms.
  - Fill in heal-skip column in PERF-PHASE1.md Results table.
  - Optionally deploy perf/phase1-step1c (fire-and-forget version snapshot) if PUT msVersionSnapshot baseline is significant.
  - 429/rate-limit fix (providers.ts preview model + honor thinking toggle + onError on streamText) — see 3 Jul session notes.
  - Imagen 3 Vertex AI fix (callImagen3 → Vertex AI endpoint with metadata server auth).

---

## Session — 2026-07-03

- **Worked on**: Diagnosis of three prod issues — (1) "Rate exceeded." error, (2) "AI request failed" in AI Assistant, (3) dash slowness. Read-only investigation, NO code changed. Diagnosed from `C:\Users\vikas` — implementation must happen in a project-rooted terminal.

- **Findings — #1 "Rate exceeded."**:
  - Exact string `"Rate exceeded."` exists in ZERO source files (grep-confirmed). It is the raw HTTP 429 body from the **Google Generative Language API frontend** — a per-project rate/quota limit — leaking through unhandled.
  - Root causes in code that accelerate hitting it:
    1. **Preview model everywhere.** `providers.ts:20` defaults to `gemini-3.1-pro-preview`; `AIChatSidebar.tsx:401` hard-pins the chat sidebar to it; `outsiders-chat/route.ts:155` hardcodes it. Preview models carry far lower RPM/TPM/RPD quotas than GA models.
    2. **Thinking always on.** `edit/route.ts:64` calls `getAIModel(modelId, true)` (hardcoded `true`); `edit/route.ts:76-79` + `jobs.ts:273-276` always send `google: { thinkingConfig: { thinkingBudget: 10000 } }` regardless of the UI toggle → inflates TPM every request.
    3. **One shared API key + `max-instances=1, concurrency=50`** → all writers' requests hit the same project quota concurrently; each request carries tens of thousands of input tokens (context = last 6–8 eps + skeleton + plots; one episode tab alone was 24,720 chars).

- **Findings — #2 "AI request failed"**:
  - It's the fallback string at `AIChatSidebar.tsx:438` (`data.error || "AI request failed"`), shown only when the response is non-2xx AND body isn't parseable JSON — so the real reason (same 429) is swallowed.
  - `streamText` is not awaited and has **no `onError`** in `edit/route.ts:82` and `jobs.ts:279`. `toTextStreamResponse()` returns 200 immediately, so a mid-stream 429 dies silently / truncates and the `edit/route.ts:84` try/catch can't catch it. No retry/backoff, no model fallback.

- **Findings — #3 dash slowness**:
  - Architectural ceiling: `max-instances=1` + synchronous `better-sqlite3` (every DB call blocks the single Node event loop; can't scale horizontally because SQLite is single-writer).
  - `auth()` runs a synchronous SQLite session lookup on every API route. Doc-page load waterfall: `document`+`tabs` (parallel, ok) → `comments` → `models`, plus a fresh content fetch per tab switch (`doc/[id]/page.tsx:259`) — each a blocking round-trip on the one instance.
  - **Stale memory note corrected**: "DB backup blocks event loop + uploads 0 bytes" is NO LONGER true. `persistence.ts` was rewritten to GCS-direct with async `sqlite.backup()` to `/tmp` (real disk, off the request path). Minor residual cost: `fs.readFile(gzPath)` loads whole gz into memory for two parallel `.save()` + read-after-write `getMetadata()` verify — not on the hot path.

- **Decisions made**:
  - **#1/#2 fix = GA model default + honor the Thinking toggle. Do NOT reduce input** (would regress the PR #74/#75 context-window expansion). Reducing input only helps if the bottleneck is TPM; moving off preview → GA raises the ceiling regardless of RPM vs TPM.
  - **Logging**: don't add standalone logging. Jobs path already logs the raw reason (`jobs.ts:336` `ai_job.run.failed`) → read Cloud Run logs FIRST to confirm the exact quota dimension (RPM vs TPM vs RPD). Chat/outsiders paths get their logging for free by adding `onError` to `streamText` (which is also the fix for #2's opacity).
  - **#3**: real fix is SQLite → Cloud SQL (Postgres) so `max-instances` can exceed 1 (already flagged in `ai-native-writer-db-scale.md`). Everything else (JWT session to cut per-request DB hits, waterfall trims) is a band-aid until then.

- **Next session priorities**:
  1. Pull Cloud Run logs, filter `ai_job.run.failed` → confirm the quota dimension being hit (RPM/TPM/RPD) and the exact Gemini error text.
  2. Fix #1+#2 on a `fix/` branch in a project-rooted terminal: switch default model off preview → GA; honor the Thinking toggle (drop hardcoded `true` + gate `thinkingConfig`); add `onError` to `streamText` in `edit/route.ts`, `outsiders-chat/route.ts`, `jobs.ts` (surface + log real error); add a GA-model fallback + backoff for 429s. `npm run build` before push.
  3. Scope the Cloud SQL migration as its own plan (the durable #3 fix).

---

## Session — 2026-07-15 (perf phase 1 execution)

- **Worked on**: PERF-PHASE1.md execution plan — instrument → baseline → remove heals → deploy

- **Completed**:
  - Step 0: instrumentation deployed (`tabs.get.timing`, `tab.content.timing`, `tab.put.ok` with phase/timing fields)
  - Step 1a: indexes migration (`drizzle/0007_perf_indexes.sql`) — `idx_tabs_doc_pos`, `idx_docver_doc_tab_created`, `idx_comments_doc_tab`
  - Step 1b: heal functions removed entirely (`healMissingDefaultTab`, `autoSplitIfNeeded`, `healFixedTabs` + all imports). Baseline confirmed healRan=false on 100% of prod samples → full removal, not skip-guard
  - Steps 1a+1b merged and deployed together (commit ffe9e3b) after branch stacking merge conflict resolved by squash-merge

- **Baseline measurements** (old revision, phase=baseline):
  - xW1ImPiw0FFZ: 9 tabs, 487KB, msHeals=6865ms, msFinalRead=5ms, msTotal=6902ms
  - 7FlPcURt6VU-: 7 tabs, 272KB, msHeals=2196ms, msFinalRead=3ms, msTotal=2208ms
  - unKq3XDnfwjg: 6 tabs, 148KB, msHeals=5578ms, msFinalRead=3ms, msTotal=5639ms

- **Heal-skip measurements** (new revision ai-native-writer-00102-tlg, phase=heal-skip):
  - PppUN5Sp8zWI: 11 tabs, 584KB, msHeals=0, msFinalRead=4689ms, msTotal=4691ms
  - ywYGyZayoJ9j: 29 tabs, 481KB, msHeals=0, msFinalRead=3554ms, msTotal=3556ms

- **Problem**: removing heals shifted the bottleneck — total latency unchanged at 3.5–4.7s. msFinalRead is now the slow path (was 3–5ms on old revision, now 3–5s on new).

- **Root cause hypothesis**: GCS backup loop (`sqlite.backup()` every 60s) holds SQLite's internal connection mutex while copying pages. Old revision: heals "accidentally" waited out the backup window. New revision: SELECT hits the mutex immediately. Also: initial page load is slow (not yet diagnosed).

- **Decisions made**:
  - Heal removal is correct and permanent — msHeals=0 confirmed, healRan=false on all samples
  - msFinalRead fix requires separate planning session — do not execute here
  - Initial load slowness flagged as separate symptom to diagnose

- **Next session priorities**:
  1. Feed PERF-PHASE1.md to planning model → get diagnosis + fix plan for msFinalRead bottleneck and initial load slowness
  2. Execute the plan (likely: backup loop throttling, or WAL checkpoint interval tuning)
  3. Verify msFinalRead drops to <50ms after fix

---

## Session — 2026-07-15 (phase 1.6 execution)

- **Worked on**: Phase 1.6 — version history retention fix to kill backup contention root cause

- **Completed**:
  - PR #80 merged → revision `ai-native-writer-00103-drx` live
  - `TAB_VERSION_HISTORY_LIMIT` 200 → 10 with daily IST anchor rule (newest snapshot before today always kept as stable restore point)
  - Prune logic replaced: old offset-cutoff delete → keep-set + `inArray` delete (correct under timestamp ties)
  - `forceVersion` dropped on tab-switch (`Editor.tsx:585`). Only Ctrl+S and pre-AI-apply (`ai_apply`) still force snapshots. Tab content still saved on switch — only the forced version row removed
  - `forceBackupNow()` exported from `index.ts` for admin route use
  - Temporary `POST /api/admin/prune-versions` route added — iterates all (doc,tab) pairs, deletes rows beyond 10+anchor, runs VACUUM, triggers GCS backup
  - `BACKUP_INTERVAL_MS=300000` set on Cloud Run service via `gcloud run services update`
  - Build clean, lint errors are all pre-existing (auth.ts, index.ts Proxy line — do not touch)

- **Decisions made**:
  - Version History feature kept (5 reverts/week from real writers confirmed). Retention reduced, not removed
  - IST timezone locked for daily anchor boundary — consistent with team location
  - Legacy `tabId IS NULL` version rows skipped by the prune route — separate decision needed if those need pruning too
  - tab-switch `forceVersion: false` is correct — filling the 10-slot window on every tab switch defeats the retention limit immediately

- **In progress / blocked**:
  - **One-time prune BLOCKED**: `POST /api/admin/prune-versions` returns 429 "Rate exceeded" on every call — the existing 211 MB of old version rows is still in the DB. Backups still run 23–61s. msFinalRead still 3–5s. Fix for the 429 blocker is being planned separately (brief sent to planning model)
  - The 429 fires before auth — comes from app-level rate limiting middleware, not Cloud Run. Path `/api/admin/*` needs to be exempted OR the prune needs to run via a different mechanism (Cloud Run job, gcloud exec, etc.)

- **Next session priorities**:
  1. Execute planning model's fix for the 429 blocker on the admin prune route
  2. Run the prune, confirm `dbSize` drops in `db.open` logs
  3. Delete `src/app/api/admin/prune-versions/route.ts` in a follow-up PR after prune confirmed
  4. 429/rate-limit fix on AI calls (GA model default, honor Thinking toggle, onError on streamText) — separate from the prune 429 issue
  5. Imagen 3 Vertex AI fix (`callImagen3` → Vertex AI endpoint)

---

## Session — 2026-07-15 (perf verification)

- **Verified**: Performance fix confirmed working in prod (revision ai-native-writer-00104-vsl)

- **Key numbers**:
  - `db.backup.snapshot.ok durationMs`: **936ms** (was 23–61s) ✅
  - `tabs.get.timing msFinalRead`: **0–39ms** (was 3–5s) ✅
  - `backupIntervalMs`: 300,000 confirmed ✅
  - `gzBytes` per backup: 16.8 MB (89 MB DB compressed)
  - `dbSize` at boot: 89 MB (down from 211 MB — WAL was 91 MB at boot, self-resolves via auto-checkpoint)

- **Console check**:
  - No rate issues, no 429s, clean console ✅
  - Pre-existing Tiptap warning: `Duplicate extension names found: ['link', 'underline']` — fires on every editor mount via `refreshEditorInstance`. Not new, not related to perf work. `link` and `underline` registered twice (likely StarterKit + explicit). Harmless but worth fixing separately.

- **All changes are live** — PR #80 merged → Cloud Build auto-deployed. No further merges needed for what's done. BACKUP_INTERVAL_MS set directly on service via gcloud (env var, no code change).

- **Still pending (low urgency)**:
  - One-time prune + VACUUM — DB at 89 MB instead of ~15–30 MB. Not urgent since backups are fast (936ms) regardless of DB size at 89 MB.
  - Admin prune route 429 blocker still unresolved — planning model brief sent.

- **Next session priorities**:
  1. Fix 429 on `/api/admin/prune-versions` (planning model's fix) → run prune → delete route
  2. 429/rate-limit fix on AI calls (GA model, Thinking toggle, onError)
  3. Imagen 3 Vertex AI fix


## Session - 2026-09-18 (Pitch Lab flow correction)

- **Workflow:** Pitch Lab has two destinations: Create ideas and Shortlisted ideas. The Create ideas section holds the current unsorted ideas; it has no batch navigation or history. Shortlisting moves an idea out of the unsorted list. Regeneration replaces generated ideas and keeps shortlisted and discarded ideas. Discarded ideas remain a low-priority link at the bottom.
- **Local testing:** Development defaults to 20 labeled sample ideas for framework, close adaptation, and loose adaptation runs. Sample refinement works without a provider. No AI request is sent unless PITCH_LAB_USE_REAL_AI=true is explicitly set for local development.
- **Verification:** Targeted ESLint and npm run build passed. Local /pitch-lab and workspace API responded HTTP 200 on port 3001. Interactive browser QA remains for the user to run.

## Prompt changelog - 2026-09-18
- Pitch Lab generation prompt v1.1: require every framework or adaptation idea title to be one or two words, centered on a powerful, specific noun or verb; avoid generic or numbered labels. Local placeholders now use concise titles under the same rule.


## Session - 2026-09-22 (Pitch Lab live release prep)

- Rebuilt Pitch Lab release work on latest `origin/main` after VM/Cloudflare cutover and monetization/admin playground commits.
- Pitch Lab remains admin-only and is additionally gated by `PITCH_LAB_ENABLED` and `NEXT_PUBLIC_PITCH_LAB_ENABLED`; direct `/pitch-lab` page access is blocked when disabled or non-admin.
- RCA release path: use VM DB read-only inspection before enablement, keep `0010_pitch_lab_reconcile` as the forward-only reconcile migration, and prefer flag disable over rollback for Pitch Lab issues.
- Local verification: focused Pitch Lab ESLint passed with docs `<img>` warnings only; `npm run build` passed. Full repo lint still has unrelated existing React compiler/typing errors.

## Session - 2026-09-25 (Pitch Lab AI Studio migration checkpoint)

- Worked on migrating Pitch Lab toward the live Predefined Lab / AI Studio interaction model.
- Implemented local staged workspace shape: Inputs -> Concepts -> Pitch -> Writer Doc, with fixed header stage pills, one scrollable workspace pane, and a sticky bottom composer/CTA bar.
- Added `src/components/pitch-lab/PitchLabStudioPage.tsx`; `/pitch-lab/page.tsx` delegates to it. Existing update API now preserves manual edit/restore labels through `versionInstruction`.
- Decisions: core action is moving one pitch artifact forward; CTAs are stage-specific (`Generate Concepts`, `Regenerate Concepts`, `Give Feedback`, `Create Writer Doc`); pitch iterations render as User -> Pitch Builder turns with `LATEST vN` / `OLD vN`, Edit/Rerun/Restore/Copy.
- Verification: targeted ESLint passed, `npm run build` passed, `git diff --check` passed with CRLF warnings only, and `http://localhost:3002/pitch-lab` returned HTTP 200.
- Still in progress: UI needs Monday feedback/playtesting against live Predefined Lab comps; `page.tsx` currently compiles as a wrapper but still has old commented code below it because patch deletion failed and should be cleaned before PR.
- Next priorities: playtest Inputs -> Concepts -> Build Pitch -> Give Feedback -> Edit/Rerun/Restore -> Create Writer Doc; tighten spacing/header density/CTA hierarchy/running states; decide whether Stage 2 should group concepts as one generation turn or separate Concept Builder cards; clean wrapper file; rerun lint/build/local smoke.

## Session - 2026-09-28 (Pitch Lab direction-grouped pilot sets)

- Pitch Lab generation now keeps writers on Story Directions after pressing Generate; pilot options append as grouped sets under the direction that created them instead of replacing the current batch or auto-navigating.
- Grouping is stored in the existing pitch idea envelope (`premiseId`, `batchId`, `batchNumber`, `generatedAt`) to avoid a DB migration; older rows fall back to premise text matching.
- Shortlisting is now a card state change only. Multiple pilots can be shortlisted across generated sets, and the Shortlist tab remains the deliberate place to improve selected stories.

## Session - 2026-09-28 (Pitch Lab compact single-set UX)

- Pitch Lab Start now uses `View` and `Generate`; Generate warns before replacing unshortlisted directions/pilots while preserving shortlisted/promoted pitches.
- Story Directions now has a compact expandable row UX with per-row Copy/Regenerate/Discard/Generate actions and inline generation progress.
- The separate Generated tab is removed from the active UI. Only one active generated pilot set is shown under Story Directions; Shortlist remains the durable multi-day improvement workspace.

## Session - 2026-10-01 (Plot Lab V1 local prototype and Monday plan)

- Worked on Plot Lab V1 in clean worktree `D:\codex-global\anw-plot-lab-v1` on branch `feat/plot-lab-v1`; no push/deploy.
- Built local Plot Lab shell inside ANW: Labs > Plot Lab opens a dedicated main workspace with Levi chat, ANW context summary, story progression, and scratch notes.
- Added Plot Lab canonical support: `episode_sketches` tab, Plot Lab prompt modes, Plot Lab context builder, and double-confirm save path into canonical tabs.
- Corrected local env issue: `ENCRYPTION_KEY` length error fixed for local dev; AI provider still not configured locally (`/api/ai/models` empty), so no real AI behavior was verified.
- Product decisions: Plot Lab should be a guided chat workspace, not a heavy node UI; Levi starts from Microdrama Plot 1 + Predefined Episode 1, asks one selectable decision at a time, uses a 3-decision setup budget, then moves to monetization cliffhanger options and middle beats.
- Interaction decisions: every Levi question needs easy selectable choices; only the latest actionable assistant message should have buttons; old actions disappear after a decision; stage-summary confirmation triggers system-of-record save, not ordinary chat replies.
- Added Monday working spec at `docs/plot-lab-monday-planning.md`.
- Verification: `npm run build` passed after the latest changes; `git diff --check` passed with CRLF warnings only. Browser-click QA via gstack browse remained blocked by local browse packaging.
- Next priorities: Monday review of the planning doc, then implement latest-action-only gating, stage-summary save trigger, 3-decision budget enforcement, and provider-backed real-AI dogfood on a concrete doc.

## Session - 2026-10-05 (Plot Lab latest-action gating and local readiness)

- Implemented Plot Lab latest-action-only behavior: only the newest actionable Levi assistant message renders choice controls; older choices remain readable but inert.
- Routed Stage Summary confirm choices into `plot_lab_save_preview`; normal Plot Lab choices stay chat-only and do not open the save modal.
- Updated Levi prompt rules for exactly 3 setup decisions before monetization endpoints and for Stage Summary-only save confirmation.
- Local readiness: dev server runs on `http://localhost:3000`; `/docs` returns 200; `/api/auth/session` returns admin dev-bypass user `vikas@terra.com`.
- AI readiness: `/api/ai/models` returns configured OpenAI model `gpt-5.2`; no paid real-AI generation was run without explicit approval.
- Verification: `npm run lint` passed with warnings only; `npm run build` passed.

## Session - 2026-10-06 (Plot Lab character-first correction)

- User flagged that Levi was still going down one coercion/mechanics track too early and that option labels were not understandable as story choices.
- Decision: Plot Lab setup is now character-first, not pressure-mechanics-first. Levi should lock protagonist function, then the next consequential character, then the core plot thread before drilling deeper into specific coercion mechanics.
- Added 2:1 setup cadence to the canonical cockpit spec and Levi prompt: two questions/locks grounded in visible EP1 evidence, then one broader soul/core question, then back to evidence.
- Tightened prompt/context rules so off-page mechanics like receipts, license exposure, hostage logic, or legal angles must be labeled as new additions rather than treated as EP1 evidence.
- Hardened Plot Lab choice rendering to dedupe repeated option keys in the latest option block and show compact visible detail when a label alone is unclear.
- Verification: `npm run lint` passed with existing warnings only; `npm run build` passed. No paid real-AI generation, push, deploy, or production write was run.

## Session - 2026-10-06 (Plot Lab closeout for next session)

- Current source of truth: `docs/plot-lab-levi-cockpit-spec.md`. It supersedes the older Plot Lab product contract and prompt-plan docs wherever they conflict.
- Current local state: Plot Lab remains local-only on branch `feat/plot-lab-v1`; no push, deploy, production write, migration, or paid real-AI dogfood was run.
- Implemented locally: simplified Levi right pane, resizable chat, stable final-state choice rendering, latest-message-only choices, deduped repeated options, compact visible option detail, character-first prompt/context rules, and automatic hidden specialist calls for explicit Plot 1/soul/paywall/runway requests.
- Product decision for resume: early Plot Lab must start from character function and visible EP1 evidence. The next useful flow is protagonist lock -> next consequential character -> core plot thread -> visual paywall/runway. Do not jump straight into one coercion/legal mechanics branch.
- Next priority: run an approved real-AI dogfood on the EP1 seed flow and tune from actual model output. Tests should cover `hey`, Expand Plot 1, Lock/Tweak, 2:1 cadence, unclear options, no repeated buttons, no "Loaded", no multi-character dump, and no invented off-page receipts unless explicitly marked as a new story addition.

## Session - 2026-10-06 (Plot Lab streaming UX correction)

- User flagged that Plot Lab still felt shallow in UI: the right context pane may be unnecessary, font/readability felt off, and streamed prose turning into buttons created a weird state shift.
- Decision: Plot Lab should not morph live streaming text into action cards. During Plot Lab generation, show a stable working state; render the final answer and choices only when complete.
- Changed Plot Lab right rail into an on-demand Context drawer so the main workspace stays focused on Levi + current decision.
- Updated Plot Lab answer rendering to separate prose from a stable "Choose next" action block with cleaner line-height and full-width option cards.
- External reference product is not present in the repo; use Vikas's shared screenshots only as visual direction, not as an implementation dependency.
- Follow-up decision after reference screenshots: keep ANW tabs as the durable artifact layer, but redesign Plot Lab as a three-pane workflow with tabs on the left, editor/artifact canvas in the center, and a guided Levi cockpit on the right.
- Added `docs/plot-lab-levi-cockpit-spec.md` as the controlling next implementation contract: state table, card types, data contract, save targets, implementation slices, and dogfood criteria.

## Session - 2026-10-05 (Plot Lab UX/product correction)

- User feedback: Levi chat UX is subpar in prototype state; reroll accumulated old/new options, some options rendered with subject only, questions/answers were clubbed together, monetization/E2 options overreached without character/relationship clarity, and post-save next steps were unclear.
- Product decision: Plot Lab needs a clear contract across use cases: source scan, consequential character discovery, character/relationship clarity, monetization endpoint design, immediate E2 runway, and compact E2-E5 sketches after save.
- Added `docs/plot-lab-product-contract.md` as the working contract for Levi behavior, user actions, option hygiene, reroll semantics, custom merge answers, and post-save handoff.
- Updated Levi prompt to ask about consequential pilot characters such as Ming before using them in monetization, treat custom typed merges as first-class decisions, and gate monetization/E2 options on immediate wants/pressure.
- Hardened Plot Lab choice parsing so rerolls render only the latest option block, story cards are capped at 4, and subject-only options do not become clickable cards.
- Added `docs/plot-lab-levi-prompt-plan.md`, grounded in local `microdrama-expert` research and `microdrama.cc`, to plan the next full Levi prompt rewrite around state ledgers, question policy, option policy, monetization endpoint policy, E2 runway policy, save handoff, and dogfood acceptance tests.

## Session - 2026-10-05 (Levi partner build-out)

- Implemented the Levi partner plan as a local v1 slice: Levi is now prompted as an expert microdrama brainstorming partner with judgment, bounded pushback, mixed response modes, artifact-first stage recovery, and final-plot handoff after sketches.
- Added `plot_lab_decisions` as a canonical protected tab, bumped canonical tab version to 3, and threaded the type through tab badges, tab APIs, inference, healing, splitting, context, and Plot Lab save routing.
- Plot Lab workspace now shows a light phase strip inferred from locked artifacts and a Decisions context card; locked stage summaries save into Plot Lab Decisions by default.
- Updated Plot Lab docs to make the new source of truth explicit: Plot Lab Decisions first, then supporting tabs and chat history.
- Verification: `npm run lint` passed with warnings only; `npm run build` passed; `git diff --check` had CRLF warnings only; localhost `/docs`, auth session, and AI models smoke checks passed. No paid real-AI generation, push, or deploy was run.

## Session - 2026-10-05 (Levi assumption-level gates)

- Tightened Levi prompt flow so low-information greetings only resume context; `continue` proceeds into gated work instead of showing options immediately.
- Added assumption ladder: locked decisions, draft evidence, grounded inference, open questions, and workflow actions.
- Required Levi to ask 1-2 core-thread questions and confirm a working core-thread lock before core options; character immediate motivations must be clarified before Episode 2 options.
- Added Plot Lab turn-intent context so cleared chat history is not mistaken for an empty project, and Episode Sketches remain draft evidence unless confirmed in Plot Lab Decisions.

## Session - 2026-10-05 (Levi paywall-first plan)

- Decision: Plot Lab V1 should optimize for locking the first-pack visual paywall endpoint before drafting Episode 2.
- Levi operating model for next implementation: evidence check -> current-read confirmation -> character truth -> core thread lock -> visual paywall design -> paywall endpoint lock -> episode runway -> E2 -> E2-E5 sketches -> final plots.
- Question policy: use a 2:1 mix of shown Episode 1 evidence questions and unshown engine/paywall questions; avoid vague theory-checklist prompts.
- Paywall questions should be visual and causal: freeze-frame, physical loss, leverage object, on-screen power shift, and paid answer.
- Documented the next-session propagation plan in `docs/plot-lab-levi-prompt-plan.md` and updated the product contract to make paywall-first the current version's primary outcome.

## Session - 2026-10-05 (Closeout - Plot Lab paywall-first propagation)

- Closed the session with Plot Lab still local-only on `D:\codex-global\anw-plot-lab-v1`, branch `feat/plot-lab-v1`; no push, deploy, cloud mutation, or paid real-AI generation was run.
- Tomorrow's entry point is the paywall-first propagation plan: update Levi prompt/context/UI/stage model so it locks character truth and visual paywall before E2.
- Canonical order to resume from: evidence check -> current-read confirmation -> character truth -> core thread lock -> visual paywall design -> paywall endpoint lock -> episode runway -> E2 -> E2-E5 sketches -> final plots.
- Docs updated this session: Plot Lab prompt plan, Plot Lab product contract, project memory, canonical ANW status/backlog/global backlog, and Codex global session log.

## Session - 2026-10-06 (Final handoff - supersedes paywall-first closeout)

- This is the latest Plot Lab handoff. It supersedes the 2026-10-05 paywall-first closeout wherever there is conflict.
- Start next session from `docs/plot-lab-levi-cockpit-spec.md`.
- Current local worktree: `D:/codex-global/anw-plot-lab-v1` on branch `feat/plot-lab-v1`.
- Localhost details from last verified setup: dev URL `http://localhost:3000`; docs page `http://localhost:3000/docs`; dev bypass user `vikas@terra.com` had admin access; `/api/ai/models` returned configured OpenAI model `gpt-5.2`.
- Current product direction: character-first and EP1-grounded. Levi should move protagonist function -> next consequential character -> core plot thread -> visual paywall/runway.
- Do not resume by drilling into one coercion/legal mechanics branch or by treating off-page receipts/hostages/license threats as EP1 evidence.
- Next quality gate: approved real-AI dogfood on the EP1 seed flow, checking `hey`, Expand Plot 1, Lock/Tweak, 2:1 cadence, no "Loaded", no long recap, no multi-character dump, no repeated buttons, no unclear options, and no invented off-page mechanics unless labeled as a new story addition.

## Session - 2026-10-06 (Plot Lab latest localhost handoff)

- This is the latest Plot Lab starting point for tomorrow; it supersedes older paywall-first and "next consequential character" wording where they conflict.
- Current local workspace: `D:/codex-global/anw-plot-lab-v1`, branch `feat/plot-lab-v1`; localhost `http://localhost:3000`; docs `http://localhost:3000/docs`; dev bypass admin `vikas@terra.com`.
- Current Levi prompt/seed label: `Plot Lab: Levi Chat Orchestrator v3.1`.
- Current workflow is generic role-slot controlled: `protagonist -> primary_counterpart -> operator_pressure (optional/skippable) -> relationship_core -> monetization_bridge -> plot_thread`.
- Controller owns first confirmation, Add Context, role order, three-question caps, checkpoint buttons, plot-detail permission, and monetization gating; Levi carries creative nuance in prose, not a semantic parser.
- Latest docs updated for resume: `docs/plot-lab-levi-cockpit-spec.md`, `docs/plot-lab-product-contract.md`, `docs/plot-lab-levi-prompt-plan.md`, and `docs/plot-lab-monday-planning.md`.
- Latest verification before handoff: `npm run lint`, `npm run build`, and `git diff --check` passed with only existing warnings/CRLF notices.
- Not yet done: approved real-AI dogfood on the EP1 seed flow after the v3.1 generic role-slot implementation.

## Session - 2026-10-07 (Plot Lab lock/review implementation)

- Latest Plot Lab source of truth remains `docs/plot-lab-levi-cockpit-spec.md`; older product/prompt/Monday docs now point to the 2026-10-07 v3.3 handoff.
- Implemented locally on `D:/codex-global/anw-plot-lab-v1`, branch `feat/plot-lab-v1`; no push, deploy, migration, production write, or paid real-AI generation was run.
- Current Levi prompt/seed label: `Plot Lab: Levi Chat Orchestrator v3.3`.
- Current workflow: `protagonist -> primary_counterpart -> operator_pressure (optional/skippable) -> relationship_core -> monetization_bridge -> monetization_lock_review -> premise_bridge -> plot_thread`.
- Product correction from dogfood: default to two useful questions per role, then show app-owned `Lock and move on`, `Continue here`, and `Revise` controls before the state changes. This prevents repetitive narrow questioning while still allowing extra context when the writer asks for it.
- Monetization correction: EP1 facts are launch conditions, not a guarantee that the exact EP1 character posture persists until the later paid moment. Levi must review/lock the monetization endpoint, then ask what character evolution, relationship shift, new consequential character, or in-between pressure earns that endpoint before building runway beats.
- Lock saving: checkpoint locks write into stable editable sections in `Plot Lab Decisions` (`Character Locks`, `Relationship / Pressure Chain`, `Monetization Endpoint`, `EP1 -> Monetization Bridge`) and open that tab after save.
- UI/debug correction: keep the admin panel minimal and human-readable: phase, focus, waiting-for state, save target, locks, next move, repetition warning, feedback/debug export status, and save status. `Reroll options` is visible on rerollable choice moments.
- Verification after implementation: `npm run lint` and `npm run build` passed with pre-existing warnings only. Browser click-through dogfood of the lock-save tab flow and approved real-AI dogfood remain to be done.

## Session - 2026-10-07 (Plot Lab mini-agent orchestration v4.0)

- Upgraded Plot Lab from regex-triggered hidden specialist prose to controller-routed mini-agent orchestration.
- Added a structured specialist brief contract and phase context packs so each agent receives controller objective, relevant `Plot Lab Decisions`, EP1/source evidence, recent chat, and current writer move.
- Added Character Analyst and Premise Bridge specialist modes; upgraded source, paywall, and runway prompts to JSON transport while keeping Levi as concise visible renderer.
- Updated Plot Lab chat UI to prefer structured option metadata, show reroll only for AI-generated story option sets, save specialist lock candidates when available, and include active mini-agent/locked context in debug.
- Updated Plot Lab docs to v4.0 and the mini-agent architecture. Verification: `npm run lint`, `npm run build`, and `git diff --check` passed with existing warnings/CRLF notices only.

## Session - 2026-10-07 (Plot Lab docs cleanup)

- `docs/plot-lab-levi-cockpit-spec.md` remains the only current Plot Lab source of truth.
- Added `docs/plot-lab-docs-index.md` to make the doc hierarchy explicit: cockpit spec is current; product contract, prompt plan, and Monday planning are archived background.
- Clarified that `docs/plot-lab-monday-planning.md` is a historical scratchpad, not a weekly planning process or live implementation contract.
- Updated the cockpit spec with the v4.0 context contract, feedback logging policy, mandatory phase-exit rule, mini-agent implementation status, and completed lint/build/diff-check verification.

## Session - 2026-10-07 (Plot Lab feedback fixes)

- Fixed the failed dogfood handoff: `Lock and move on` now saves first, shows an app-owned `Saved to Plot Lab Decisions / Next focus` assistant bubble, then asks Levi for the next focus as a separate assistant bubble.
- Corrected Plot Lab controller `waitingFor` fallback so character work no longer reports `runway_ready` outside actual plot-gate/runway state.
- Added admin-only `Clear decisions` test control to reset only the active doc's `Plot Lab Decisions` tab to its default heading.
- Verification: `npm run lint` and `npm run build` passed with pre-existing warnings only.

## Session - 2026-10-07 (Plot Lab action-button architecture fix)

- Dogfood export `D:/plotpix/Levi/plot-lab-debug-2026-10-07T12-28-26-052Z.json` showed the first protagonist question had inline option wording and no structured choices.
- Root cause: opening confirmation advanced into protagonist discovery with `buttonPolicy: none`, and the second Levi prose-rendering pass could rewrite structured choices back into inline prose.
- Fix: discovery, transition, monetization, premise bridge, and plot-runway story turns now use `story_choices`; specialists must return concise button options; story-choice turns render visible text directly from the specialist `visibleFrame` + `question`, with options/reroll owned by the UI.
- Updated the cockpit spec to make action-button rendering the architecture rule, not a local patch. Verification: `npm run lint` and `npm run build` passed with pre-existing warnings only.

## Future Note - 2026-10-07 (Post-EP1 universe mode)

- Separate future direction, not part of the current Plot Lab fix: after EP1 is finished and locked, the product may need a different "universe" mode that builds the story world and then helps generate interesting events inside that universe.
- This likely needs a different process and chat UX from the current EP1-to-monetization lock workflow; revisit separately after the current Plot Lab interaction/state issues are fixed.

## Session - 2026-10-07 (Closeout - Plot Lab v4.1 plan)

- Project: `D:/codex-global/anw-plot-lab-v1`, branch `feat/plot-lab-v1`; all work remains local-only with no push, deploy, migration, cloud mutation, or production prompt publish.
- Latest dogfood analyzed: `D:/plotpix/Levi/plot-lab-debug-2026-10-07T13-00-10-211Z.json`.
- Completed this closeout: updated the canonical cockpit spec and docs index so tomorrow starts from the v4.1 interaction/state plan; added an error note for the choice/state regressions.
- Current canonical doc: `docs/plot-lab-levi-cockpit-spec.md`. Start next session from its `Next Implementation Plan`.
- Tomorrow's implementation priorities: option-only reroll with frozen question state; `Type my own answer` button; mandatory app-owned lock/review controls; question-vector planning to stop repeated same-vector prompts; post-monetization one-way state gate; source-grounding audit; hide internal A/B/C option keys.
- The separate post-EP1 "universe mode" idea was captured for later and should not be mixed into the current fix.
- Verification not rerun after the docs-only closeout edits. Last code verification before this closeout remained `npm run lint`, `npm run build`, and `git diff --check` passing with pre-existing warnings/CRLF notices.

## Session - 2026-11-17 (Document library + orientation release integration)

- Worked on document organization and document format as one release: user folders, All/Archived defaults, folder filtering, two-row folder chips with `+ More` overflow, move/archive/change-format actions, and Portrait/Landscape document behavior.
- Final local integration worktree: `D:/codex-global/anw-document-library-release`; branch: `codex/document-library-orientation-release`; code integration head before closeout docs: `3ba068f`.
- Combined commits in dependency order: orientation workflows `376349d`, organized library `e015cd8`, reconciliation `2b7ae99`, and source normalization `3ba068f`.
- Product decisions: no production/live/pilot stages; All and Archived are fixed system views; other folders are user-created; document rows show folder and format as text without decorative icons; the three-dot action menu retains action icons.
- Migration order is locked as `0013_document_orientation.sql` followed by `0014_document_organization.sql`. Neither migration was applied in this session.
- Integration corrections: preserved the orientation branch as the canonical format model, retained the library page as the final `/docs` UI, restored orientation selection during document creation, and removed duplicate schema/API orientation fields introduced by automatic merge.
- Verification passed on the combined branch: lint (existing warnings only), production build, content-profile, document-organization, AI Assistant, Pitch Lab, Plot Lab, clean diff check, and visual HTML preview inspection.
- Release state: LOCAL / READY FOR TEST / NOT PUSHED. No PR, deploy, production write, migration, or authenticated product smoke was performed.
- Dependency note: `npm ci` reported 45 existing audit findings (8 low, 18 moderate, 15 high, 4 critical); no automatic dependency mutation was attempted.
- Tomorrow's priority: open this worktree, prepare a trusted local auth/database state, obtain confirmation before applying `0013` and `0014` locally, test `/docs` plus document creation/orientation end to end, then request current-message approval to push and create the single release PR.

## Session - 2026-11-20 (Plot Lab Levi V2 local build and real-AI recovery)

- Project/worktree: `D:/codex-global/anw-plot-lab-levi-v2-build`; branch `feat/plot-lab-levi-v2`; base commit `13a372b`. Work is uncommitted and unpushed.
- Built the local V2 vertical slice behind the existing private-release gate: durable sessions/messages/actions/jobs/outputs, dedicated Plot Lab APIs, server-owned interview state, Portrait and Landscape role variants, editor-left/Levi-right resizable UI, history/restart, ordinary document-tab switching, and no automatic writes to story tabs.
- Added additive migration `0015_plot_lab_v2_persistence.sql` and Drizzle metadata. It passed disposable-database migration checks but was not applied to the shared Writer database or production.
- Real AI is wired for Interviewer, Creative Scriptwriter, and Connector. A Portrait dogfood run completed the four-question interview and seven creative units, then failed in the connector because loosely parsed JSON did not satisfy the final route contract.
- Fixed the connector boundary with AI SDK structured output plus one automatic structure-repair attempt. Added a visible `Retry generation` recovery action that preserves the interview and resumes a connector failure from the saved creative checkpoint instead of rerunning Creative.
- Localhost handoff: `http://localhost:3002`, disposable DB `D:/codex-global/plot-lab-v2-local/writer-2026-11-20.db`, admin bypass, `PLOT_LAB_PRIVATE_RELEASE_ENABLED=true`, and `PLOT_LAB_V2_ENABLED=true`. GPT-5.2 and configured Gemini models were visible. The server was still running at closeout.
- Verification passed: Plot Lab V2 state-machine, mocked API, migration, real-AI contract/retry checks, TypeScript, production build, lint with 29 pre-existing warnings and zero errors, and `git diff --check` with the existing CRLF notice. The final Retry button was not visually rechecked after the last hot reload because Vikas asked to stop extended verification.
- Important boundary: the failed session remains in `recoverable_error`. No retry was clicked after the recovery fix, so the new connector path has not yet been proven by a fresh paid AI call. No commit, push, PR, deploy, shared migration, production write, or cleanup occurred.
- Next session: refresh the open Plot Lab page, confirm the `Retry generation` button appears, then Vikas may click it to authorize the connector AI call. Verify the output is a complete Portrait EP2-EP8 batch and that the old interview remains intact. If successful, run a quick UI sanity pass and prepare release readiness; release actions remain separately confirmation-gated.

## Decision - 2026-11-23 (Plot Lab quality enforcement boundary)

- Root cause of the repeated `incomplete batch` failure: after structured connector output succeeded, prose-level post-validation could discard all seven episodes when any one plot missed exact Because/Then wording, exceeded 40 words, used a weak-cliffhanger phrase, or paraphrased skeleton coverage metadata. The repair pass repeated the same quality constraints, so valid story work could fail twice.
- Decision: hard failure is reserved for unusable structure (wrong episode range/numbering or missing visible episode text). Prose quality and skeleton fidelity are generation responsibilities, not batch-rejection criteria.
- Creative and Connector prompts are v1.3. They now build a silent continuity ledger, audit durable state escalation across the whole chain, verify each Then event becomes the next Because cause, and make Episode 8 physically trigger the monetization event before returning JSON.
- Local verification passed: TypeScript, state-machine, corrective, real-AI contract, mocked API, disposable migration, focused lint, production build, diff check, and localhost HTTP 200. No paid AI generation, push, deploy, or shared migration was performed.

## Decision - 2026-11-23 (Relationship, antagonist, and character-fidelity chains)

- Review source: all seven fleshed-out microdrama plot samples in `D:/plotpix/Levi/Plots` (Farm Girl, Florist, I Object, Lift, Nurse, Prince, Ring).
- Plot Lab must build three interlocking hidden chains: external causality, FL-ML relationship evolution, and antagonist pressure. Romance advances through behavior (competence witnessed, care, restraint, vulnerability, moral friction, chosen loyalty, separation, sacrifice), with deliberate breathing-space episodes instead of a forced romantic beat every episode.
- Episode 1 defines a behavioral fingerprint for each lead and antagonist: speech density, humor/restraint, power style, care style, moral boundary, vulnerability, and pressure behavior. Growth reveals a compatible exception or new layer; it must not replace the personality established in Episode 1.
- Explicit writer seeds are approved story material. The interviewer must not relabel them as pending approval. This fixes the observed omission of the supplied secret-princess, Ilan-abandonment, and Ilan's-son relationship promises.
- Interviewer prompt is v1.2; Creative and Connector prompts are v1.4. Hidden unit lineage now persists `relationshipChange`, `antagonistPressure`, and `fidelityProof`; visible output remains the concise Because/Then plot.
- Local verification passed: TypeScript, focused lint, corrective and real-AI contracts, state-machine, mocked API, disposable migration, production build, and diff check. No paid AI generation, push, deploy, or shared migration was performed.

## Session - 2026-11-23 (Plot Lab episode rhythm and training-data closeout)

- Project/worktree: `D:/codex-global/anw-plot-lab-levi-v2-build`; branch `feat/plot-lab-levi-v2`; latest product commit `25abc42`. Work is committed locally but not pushed, merged, deployed, or applied to a shared database.
- Audited all seven fleshed-out microdrama plot samples in `D:/plotpix/Levi/Plots` for causal handoffs, time and location rhythm, central relationship evolution, antagonist pressure, and monetization buildup.
- Training-data conclusion: successful opening batches resolve the incoming cliffhanger first, then may advance to a later meaningful time or dramatically different space. Location progression must change privacy, authority, witnesses, freedom, social exposure, or relationship power; different rooms with the same containment function do not create real progression.
- Relationship decision: choose one primary relationship spine, usually reserve only three or four Portrait episodes for material relationship turns, and use other episodes as purposeful holds, complications, separation, or antagonist advancement. Episode 8 should establish dangerous attachment, changed trust, or a costly choice without completing the romance unless the skeleton requires it.
- Prompt update committed as `25abc42`: Creative and Connector are now v1.5. The hidden route carries `destinationClock`, `relationshipDestination`, `episodeFunction`, `timePhase`, `locationFunction`, and `cliffhangerType`; prompts also require changed interpretation, protagonist agency, distinct episode functions, and varied physical/social/relational/informational cliffhanger shapes.
- Quality remains upstream and generative. No new semantic output rejection was added; structural parsing keeps safe fallbacks for older checkpoints.
- Verification passed: TypeScript, Plot Lab real-AI contract, corrective regression, state-machine, disposable migration, focused ESLint, production build, diff check, and live localhost document/session HTTP 200. The isolated API harness did not run because the existing Next dev server already owned the checkout; it failed before assertions rather than on product behavior.
- Current localhost: `http://localhost:3000/doc/plot-lab-v2-demo?tab=demo-research`. No paid AI generation was run after v1.5, so actual generated quality remains unverified.
- Next session priority: start a new Plot Lab session so prompt versions are Interviewer 1.2 / Creative 1.5 / Connector 1.5, generate one approved real-AI Portrait batch, and audit exact Then-to-Because handoffs, temporal phases, dramatic location changes, selective Mira-Toma progression, Ilan/Toma pressure, seed coverage, cliffhanger variety, and the Episode 8 monetization collision. Only after that should release readiness be assessed; push, shared migration, and deployment remain separately confirmation-gated.

## Session - 2026-12-02 (Smart mic transcript analyzer checkpoint)

- Project/worktree: `D:/codex-global/anw-voice-context-analyzer`; branch `feat/voice-context-analyzer`; based on `origin/main` at `7a3a571`.
- Audited the supplied recorder stack and Writer transcript/application path before implementation; the dirty Levi V2 worktree remained untouched.
- Locked product boundaries: manually started mic, one confirmed macro context (`story_context`, `plots`, or `predefined`), faithful interpretation rather than creative writing, and memory plus safe reviewed patch proposals.
- Implemented Voice Context Analyzer v1.0 as a dedicated module with a dated prompt changelog, typed input/output contracts, AI SDK structured-output schema, prompt builder, and server-side validation.
- Validation rejects unknown evidence, guessed targets, cross-context patches, invalid Writer tags, unsupported replacements, ready changes without content, and automatic replacement of text containing comment marks.
- Regression fixtures cover story corrections, plot alternatives, dictated predefined content, ambiguity, normalization, out-of-context material, spoken generation instructions, no-change intakes, long transcripts, and comment-mark safety.
- Verification passed: `npm run test:voice-context`, TypeScript, focused ESLint, `git diff --check`, and production build.
- Status: LOCAL CHECKPOINT / IMPLEMENTED / VERIFIED / UNCOMMITTED / UNPUSHED / UNDEPLOYED. No runtime recorder/API/database wiring, paid AI, migration, shared write, commit, push, PR, merge, deploy, cloud mutation, or external send occurred.
- Next: Vikas will test on localhost from this checkpoint; then use concrete feedback to wire the authenticated voice-intake API, review UI, persistence, and safe apply flow.

## Session - 2026-12-03 (Smart mic end-to-end local dogfood)

- Project/worktree: `D:/codex-global/anw-voice-context-analyzer`; branch `feat/voice-context-analyzer`. Frontend work remains uncommitted, unpushed, and undeployed.
- Wired the Writer mic flow end to end: record, upload to the staging recorder, poll for Whisper completion, analyze with Levi/GPT-5.2, show only categorized proposal cards, approve individual cards, and append approved content to the relevant Writer tab through the existing save path.
- The raw transcript is hidden from the review UI but retained as evidence. The latest staging take can be resumed after closing and reopening the panel; analysis proposals themselves remain client state and require reanalysis after a full reload.
- Preserved and analyzed Vikas's 80.96-second take for document `dz8-EUxz7-29` (`writer_dz8-EUxz7-29`, take `mx7hdo9i89o7`). The staging record remains ready with audio, transcript, and nine timed evidence segments.
- Advanced the analyzer prompt to v1.2. Semantic routing now classifies the subject itself rather than its surrounding sentence: places and physical properties go to Locations; priests, parents, extras, crowds, leads, casting, blocking, and human actions go to Characters; mixed utterances are split into separate findings.
- Fixed strict OpenAI response-schema compatibility: removed unsupported `uniqueItems`, enforce evidence-ID uniqueness in server validation, and made every declared property required while allowing `targetRef` to be null.
- Fixed apply behavior: append proposals now rebase onto the latest tab content instead of failing when the tab changed after analysis; approval state is tracked per proposal card. Replace proposals remain blocked until precise section targeting exists.
- Local provider setup was repaired in this dedicated worktree by merging the canonical ignored environment configuration and seeding the encrypted OpenAI setting into the disposable local database. No secret values were logged or committed.
- Backend staging support shipped separately from `D:/codex-global/comics-dash-backend-writer-voice`: raw writer transcription records and timed evidence segments are live on staging at commits `20304ea8` and `0580e955`. Writer takes bypass pitch formatting and summary generation.
- Verification passed: voice-context regression, TypeScript, focused ESLint, and diff check. A 5.2-second SAPI fixture completed the staging record/transcription flow with raw transcript and no summary.
- Known correction: an earlier v1.1 application placed priest/extras/parents and character blocking in Locations. Prompt v1.2 prevents that routing for future analyses, but the already-applied document text was intentionally not rewritten without approval.
- Status: LOCAL FRONTEND CHECKPOINT / BACKEND STAGING LIVE / NOT RELEASED. No frontend commit, push, PR, merge, production deploy, production database write, or migration occurred. Two disposable staging smoke records remain.
- Next session: correct the already-applied misrouted lines with Vikas's approval; record or resume a take and verify v1.2 categorization; verify per-card approval plus latest-content append in the UI; then design durable proposal history, precise correction targeting, and stronger apply idempotency before release readiness.
## Session - 2026-11-30 (Plot Lab spine-first planner, feedback UX, and recoverable generation)

- Project/worktree: `D:/codex-global/anw-plot-lab-arc-planner`; branch `feat/plot-lab-arc-planner`; local URL `http://localhost:3011/doc/z5d_mcSWWCok`. Work remains uncommitted, unpushed, undeployed, and unapplied to any shared database.
- Built the spine-first full-story flow: writer guidance -> provisional story spine -> Story beats -> interim Story Beat Map -> enriched story spine -> episode plots. Writer-facing “ingredients” were renamed Story beats, and every beat carries a multi-movement introduction/development/turn/payoff journey.
- Feedback UX now keeps the target explicit. Thumb-down feedback names the exact item in the composer; targeted generation shows local busy copy; regenerated Story beats require `Use this take`, `Keep original`, or `Refine again`; accepted/rejected variants are recorded in durable feedback events. “From your story” movements are protected from AI regeneration while their summaries remain directly editable.
- Enriched arc cards expose which selected Story beats they carry, and the Story Beat Map gives the writer an interim review before arc generation. Start guidance is required for both direct and guided modes.
- RCA from test-session export `39f97655-7c20-4f30-984a-9b36c2ef16f1`: seven selected beats were present in the generated arc/thread data but invisible in the UI; a repair call changed writer-approved beat IDs; one incomplete episode response caused an all-or-nothing arc failure; valid episodes were checkpointed but raw invalid output was discarded too early.
- Reliability decision: 32-35 episodes is a creative target, not a hard limit. Arc lengths may be unequal and the season may go above or below the target when justified. The application owns approved IDs, numbering, checkpointing, and recovery; Levi owns creative content.
- Episode generation now saves valid episodes independently, continues other arcs, automatically retries only missing episode slots once, and exposes any remaining missing episode numbers without turning the whole workflow into a hard failure. Writers can retry only missing episodes; completed episodes remain safe; saving is blocked until gaps are resolved.
- Prompt suite advanced to v3.1 with the dated changelog and flexible-count/targeted-repair contract. Selected Story beat IDs are restored from server-owned state instead of trusting repair output.
- Test-session client events now persist through page refreshes in session storage, improving exported debugging evidence.
- Verification passed: focused Plot Lab season-plan regression, Plot Lab V2 state-machine regression, TypeScript, focused ESLint, production build, `git diff --check` except the existing journal CRLF notice, and localhost HTTP 200. Chrome visual automation could not run because browser control was unavailable/not approved.
- Not tested: no fresh paid Gemini generation was initiated, so real-AI quality, partial-response salvage, targeted missing-episode repair, and the complete writer click-through remain unverified.
- Tomorrow: start from the Prince document on localhost; restart a clean Plot Lab session; test required guidance, protected story-grounded spine edit, Beat Map, variant accept/keep/refine, visible beat integration in enriched arcs, flexible season length, and episode-level recovery. Export the full test-session JSON. After successful dogfood, audit the diff and prepare release readiness; commit, push, PR, migration, and deployment require separate current-message approval.

## Session - 2026-12-01 (Plot Lab dogfood feedback and full-season planner fixes)

- Project/worktree: `D:/codex-global/anw-plot-lab-arc-planner`; branch `feat/plot-lab-arc-planner`; local URL `http://localhost:3011/doc/z5d_mcSWWCok`. Work remains local, uncommitted, unpushed, undeployed, and unapplied to any shared database.
- Reviewed the Prince full-season dogfood and exported session `C:/Users/vikas/Downloads/plot-lab-test-session-7490dbd5-2026-12-01T13-41-23-491Z.json`. The export showed 19 rating clicks but only 15 persisted ratings: four extra thumbs-up attempts were rejected after the seven-beat ceiling, seven thumbs-down actions only prefilled the distant composer, and no targeted follow-up job was created.
- Fixed story-grounded movements so the writer can directly edit title, dramatic purpose, change, central question, and irreversible turn while the existing episode range remains protected.
- Replaced the detached thumbs-down flow with an inline editor inside the affected spine, beat, arc, or episode card. Submitted feedback is stored against the exact artifact and creates the appropriate variant or revision preview; the whole-story composer remains available for broader discussion.
- Made the seven-beat limit explicit: further thumbs-up controls are disabled when the shortlist is full, and the UI warns when a core lens has no selected beat. This prevents silent click loss but does not retroactively restore the four rejected selections from the old session.
- Added `Copy all episodes`, clarified that approving arcs also generates episode plots, and made revision previews explicit that nothing changes until the writer approves the rewrite.
- Closed the lineage gap: exports now include generated input/output artifact references; selected Story beats must map to their introduced/developed/payoff arcs; episode beat IDs are restricted to the assigned arc; and lineage/mapping critic findings trigger deterministic repair instead of remaining advisory.
- Confirmed motif overuse in the dogfood: blacksmith/forge/anvil/steel imagery appeared across all four lenses and nine of 26 episodes. Prompt suite advanced to v3.2 with cross-lens motif-family auditing, correct beat-lineage requirements, and episode-level variation in setting, social situation, pressure tactic, and competence use.
- Verification passed: TypeScript, focused ESLint, season-plan regression, Plot Lab V2 state-machine regression, production build, `git diff --check` except the existing journal CRLF notice, and localhost HTTP 200. Browser automation was unavailable, so the final visual click-through was not completed.
- Not tested: no new paid AI generation, fresh Prince end-to-end run, partial-response recovery, migration, shared database write, commit, push, PR, merge, or deployment occurred.
- Next: visually dogfood the repaired flow on localhost without generating first; then, with explicit approval, run a clean Prince generation through and beyond monetization, verify inline feedback, shortlist balancing, arc-to-episode lineage, Copy All, motif diversity, and export data. After that, prepare release readiness; all release and paid-AI actions remain separately confirmation-gated.

## Session - 2026-12-09 (Workbook Levi thread room + Plot Lab v5.2 live)

- Released PR #183 to production as merge commit `30644efe7b9e1975c6f2ca870145a25b896896b5`.
- Workbook Levi now supports user-driven thread summaries, alternative plot chains, scoped episode/range/full-chain revisions, season compression/extension planning, and micro/macro cliffhanger exploration.
- Apply-ready chat proposals explicitly list affected episodes and require confirmation before atomically replacing Microdrama Plots. Saves create a version checkpoint and attach the writer instruction, proposal, affected episodes, and Workbook source to plot-revision lineage.
- Workbook chat branches are restored into model conversation state after reload; the Assistant opens wider for Workbook review.
- Plot Lab prompt suite v5.2 preserves the approved movement count, plans beyond Episode 30 with generally 6-9 episodes per movement, and keeps Episode 8 inside the opening runway. The owning movement receives a monetization-paywall badge in the spine UI.
- Verification passed: Workbook assistant/revision tests, Plot Lab season-plan and state-machine tests, first-pass lineage tests, focused ESLint with zero errors, production build, and diff check. Local `/login` returned 200; local authenticated routes could not run without `AUTH_SECRET`.
- Production verification: VM-2 checkout matched `30644ef`, PM2 restarted online, and public `/login` plus `/api/auth/session` returned 200. No paid AI generation or authenticated end-to-end Workbook apply was run.
- Next: authenticated production dogfood of View threads -> alternative branch -> targeted revision -> explicit apply, followed by a separately approved paid Plot Lab v5.2 generation to inspect movement ranges and Episode 8 placement.
## Session - 2026-12-10 (Plot Lab episode-batch review MVP)

- Project/worktree: `D:/codex-global/anw-plot-lab-episode-review`; branch `codex/plot-lab-episode-review`; based on production `main` commit `511f9df`. Work is uncommitted and unpushed.
- Implemented first-batch episode writing through the configured monetization target (normally E2-E8) while preserving the one-pass story spine, Story beats, and full-season arc plan.
- Added per-episode Keep/Discard review, shared-instruction regeneration of discarded episodes only, artifact-version stale-write protection, and explicit confirmation when an instruction may change canon or locked decisions.
- Added independent batch approval, candidate saving, partial publishing to Microdrama Plots, and a manual dynamic action to generate the remaining configured range (for example E9-E37). Remaining generation is not coupled to Writer export.
- Preserved approved first-batch actions while a later batch is being reviewed. Added accessible text/icon states, `aria-pressed` controls, 44px targets, inline guidance, and an explicit remaining-generation dialog following the current Plot Lab design language.
- Verification passed: TypeScript, focused lint, Plot Lab state-machine tests, full-season planning tests, mocked Plot Lab API tests, `git diff --check`, and the production build. Full-repo lint had zero errors and 28 pre-existing warnings after removing the two warnings introduced during implementation.
- Not tested: paid/real-AI generation, authenticated browser interaction, or production behavior. No migration, prompt change, push, PR, deploy, production write, or external send occurred.
- Deferred release: silent post-export generation, auto-resume, export-triggered background work, and export deltas remain a separate later release.
- Next: visually smoke the first-batch review/publish/manual-continuation flow with a local fixture, then run one explicitly approved real-AI quality dogfood before release preparation.

## Session - 2026-12-10 (AI Studio local MVP and localhost readiness correction)

- Project/worktree: `D:/codex-global/anw-ai-studio-implementation`; branch `feat/ai-studio-workspace`. Work remains local, uncommitted, unpushed, and undeployed.
- Implemented AI Studio as a canonical tab inside a Writer document. The current MVP has persistent conversation history, edit/rerun/delete/copy, one shared concise instruction, whole-tab context, removable context, and text-file attachments.
- Locked MVP UI decisions: header is `PlotPix AI Studio`; model selection is hidden; Gemini 3.1 Pro is the internal default; one generic `Default writer` is fixed and all agent-specific controls remain hidden for later; context accepts complete tabs or attachments only, with no heading/section selection.
- Message design is mapped to the current Google AI Studio structure: compact right-aligned writer prompts, borderless full-width Studio responses, and controls attached below each turn. In-place editing preserves the turn alignment, replaces the message instead of nesting a second box, sizes to content, supports Escape cancel and Ctrl/Cmd+Enter save, and avoids Google AI Studio's criticized alignment-snap and overlapping floating-control regressions.
- Localhost readiness was initially handed off incorrectly. The clean worktree had `BYPASS_AUTH` but did not inherit the ignored canonical `ENCRYPTION_KEY` or an encrypted provider setting, so AI Settings blocked provider saves and `/api/ai/models` returned no models.
- Restored the established same-project encryption configuration without printing its value, saved the established Google provider key through the local admin settings API, and restarted the worktree server on `http://localhost:3113`.
- Verified read-only readiness after restart: encryption configuration valid, Google configured, seven models returned, Gemini 3.1 available, and `/docs` returned HTTP 200. No paid AI generation was run.
- Durable process decision: ANW localhost must not be handed off for product QA until the exact worktree passes auth/bypass, document visibility, target flags, valid encryption config, decryptable provider config, intended model availability, and useful error-state checks. Clean Git worktrees do not inherit ignored `.env.local` or local encrypted provider rows.
- Verification passed: AI Studio regression checks, focused ESLint, TypeScript/production build, and localhost HTTP readiness. Automated browser startup failed twice and Chrome computer-use access was not approved, so Vikas's visible localhost remains the source for final state screenshots. Release work remains out of scope.
- Next: Vikas tests the AI Studio interaction with sample documents. Use explicit current-message approval before any paid AI generation, push, PR, merge, deploy, migration, or production write.

## Reconciliation - 2026-12-15 (PRs #187-#200 and documentation workflow)

- Production `main` is `d50d8c082d248afb46f6b564eb12dd9292a0db4a` through PR #200 on VM-2. The current snapshot and remaining verification are maintained in `STATUS.md`; the compact open queue is in `BACKLOG.md`.
- Releases #187-#200 shipped Plot Lab/Bulk/Workbook review, AI Studio and controlled context, training lineage, canon-driven continuation, Pre/Post Monet routes, Predefined reveal/Drama metadata, and latest-saved Plot source consistency. `DONE.md` is the compact ledger; the Codex global log retains full per-release evidence.
- Documentation RCA: end-session appended `MEMORY.md`/`ERRORS.md` inside whichever worktree was active, while start-session read the stale canonical checkout. This scattered session truth across dirty worktrees and allowed project status files to drift.
- Durable process decision: mutable session continuity is centralized in `D:/plotpix/BACKLOG.md` and the Codex global session log. Repository docs are curated with the code revision on the active feature/release branch, or on an explicit docs-only branch, so implementation worktrees can finish clean.
- `CLAUDE.md`, repo `.claude`, `.mcp.json`, and Claude-owned memory remain read-only to Codex. Start/end-session must report conflicts instead of editing them.
