# ERRORS.md — AI Native Writer

Failed approaches and what worked instead. Check before trying similar approaches.

---

## 2026-12-08 - Levi-managed output was counted as immutable source and hard validation discarded usable plans

- **What failed:** A later generation could treat a previously promoted Levi route as accepted writer canon, infer that the story was already plotted farther than it really was, and then fail when the regenerated arc map did not satisfy rigid length/count/critic rules.
- **Root cause:** Source compilation measured episodes before removing all Levi-managed sections. The v4 pipeline also mixed creative generation with hard 32-35/arc-count validation plus critic, repair, and review calls, so advisory quality differences could turn a usable draft into a blocked phase.
- **What worked locally:** Compute accepted plots, latest locked episode, and source receipts only from canonical content after all managed sections are stripped. Put causal quality requirements directly in prompt suite v5.1; normalize only safe mechanical ranges, preserve output with warnings, and keep only technical retry for missing episode slots.
- **Guardrail:** Episodes 32-35 are guidance, never a hard maximum. Do not reintroduce creative critic/repair/review gates. Any instruction or edit that can alter written episodes or approved story decisions must require explicit confirmation in both UI and service code.

## 2026-12-08 - Production verification initially targeted the retired VM

- **What failed:** The first post-merge verification checked the old VM-1 checkout, which remained on a prior commit and made the deployment appear missing.
- **Root cause:** AI Native Writer production moved to VM-2 on 2026-12-06. VM-1 now contains `RETIRED_PROD_ON_VM2.txt`, but older operational docs still described VM-1 as production.
- **What worked:** Connect to VM-1, then use its private route to `plotpix-2@192.168.0.170`. Verify the VM-2 checkout commit, deployment log, PM2 process, port 3004, and public HTTP endpoints.
- **Note for next time:** Treat VM-2 as the production source of truth. Do not infer deployment status from the retired VM-1 checkout, and do not use broad PM2 JSON commands that expose environment values.

## 2026-12-08 - Unbounded Story Beat selection made a later phase look like a generation failure

- **What failed:** The writer could shortlist more beats than the enriched-spine contract could reliably absorb. Continuing then failed repeatedly with an incomplete major-arc map, leaving the writer stuck even though the selected beats and prior spine were valid.
- **Root cause:** The UI presented shortlisting as open-ended while the generation contract implicitly expected a smaller set. Validation treated an incomplete creative mapping as a phase-level hard failure instead of preserving a usable draft with review notes.
- **What worked:** Make the selection contract explicit and enforce it before generation: choose 3-4, recommend 3, replace an existing selection at capacity, and keep the continue action disabled with an explanatory count below the minimum. Preserve structurally usable generation with warnings and retain valid partial episode output for targeted recovery.
- **Note for next time:** Every generative phase must expose the input cardinality it can safely consume. Validate that boundary in both UI and service code, and never let an avoidable selection state become an expensive downstream failure.

## 2026-12-01 - Full-season feedback, selection, and lineage looked interactive but lost intent

- **What failed:** In the Prince dogfood, thumbs-down opened a distant global composer without durably attaching the explanation to the episode; four thumbs-up clicks were rejected after the seven-beat ceiling without a clear guard; generated episodes looked disconnected from approved arcs because exported output artifact references were empty; and forge/blacksmith imagery repeated across every lens and nine of 26 episodes.
- **Root cause:** Rating, explanation, and revision were separate UI events instead of one targeted feedback contract. The client allowed an invalid eighth selection and relied on a later server rejection. Generation lineage was stored in content fields but not exported or enforced at the arc/episode boundary. Motif diversity lived only as general prompt guidance, so repeated profession/prop imagery passed curation and review.
- **What worked:** Put negative feedback inside the affected card and persist it only with its explicit target; disable invalid selections before the click and explain the lens imbalance; derive export lineage from jobs and final artifacts; validate selected-beat journeys against arc IDs; escalate mapping findings to repair-required; and audit motif families across lenses plus episode staging in prompt v3.2.
- **Note for next time:** Interaction affordances must match the state-machine contract. If an action cannot succeed, disable it with a reason. Treat artifact lineage and cross-card diversity as validated product data, not merely prose-quality suggestions.

## 2026-09-25 - Pitch Lab page wrapper cleanup gotcha

- **What failed:** `apply_patch` failed twice when trying to delete `src/app/pitch-lab/page.tsx` outright during the AI Studio migration.
- **Root cause:** The safer fallback was to make `page.tsx` a wrapper and comment the old body, but the old code contained a regex with `\s*/`, which closed the block comment early and caused a parser error.
- **What worked:** Added the new implementation in `src/components/pitch-lab/PitchLabStudioPage.tsx`, delegated from `page.tsx`, neutralized the commented regex enough for lint/build to pass, and logged cleanup as a Monday follow-up.
- **Note for next time:** For large page replacements, prefer moving the old file aside with a proper file replacement patch or a minimal wrapper edit that removes the old body completely. Avoid block-commenting old TSX that may contain `*/` in regexes or comments.

## 2026-10-01 - GStack browse QA packaging blocker

- **What failed:** Browser-click QA for local Plot Lab failed twice through `C:\Users\vikas\.codex\skills\gstack\browse\dist\browse.exe goto http://localhost:3000/doc/RZzvEJGZ6uv5`.
- **Root cause:** The browse binary reported `Cannot find server.ts. Set BROWSE_SERVER_SCRIPT env or run from the browse source tree.`
- **What worked:** Stopped after repeated failure per tool-failure rule; relied on build, API smoke, and user visual inspection instead.
- **Note for next time:** Before depending on gstack browse in this worktree, either set `BROWSE_SERVER_SCRIPT` to the browse server source or use another verified browser control path. Do not keep retrying the same browse command.

## 2026-10-07 - Plot Lab choice/state dogfood regressions

- **What failed:** Dogfood export `D:/plotpix/Levi/plot-lab-debug-2026-10-07T13-00-10-211Z.json` showed reroll changing the question, repeated same-vector questions, missing lock/review controls while `waitingFor: approve_lock`, and a post-monetization rewind back to monetization discovery after the endpoint was already locked.
- **Root cause:** Story choices were rendered as buttons, but the product still lacked a durable choice-session model. Reroll was treated like a fresh chat turn, lock-review controls depended too much on model output, question planning did not track cognitive vector, and monetization lock was not enforced as a one-way gate.
- **What worked:** Reframed the fix as an interaction/state architecture issue instead of a local prompt patch. The next plan requires option-only reroll, app-owned `Type my own answer`, mandatory app-owned lock-review controls, question-vector planning, source-grounding audit, and a hard post-monetization one-way gate.
- **Note for next time:** Do not test another real run until these v4.1 controller/UI fixes are implemented and `Plot Lab Decisions` is cleared again.

## 2026-11-17 - Parallel document feature integration gotchas

- **What failed:** Automatic integration of the orientation and document-library commits duplicated `documents.orientation` in both the Drizzle schema and the document list query. A whole-file conflict replacement also risked double-encoding existing Unicode punctuation when text was round-tripped through PowerShell output.
- **Root cause:** Both branches intentionally touched the same schema, API, page, migration journal, and orientation helper. Git resolved some semantic overlaps as syntactically valid duplicate object keys, while shell text round-tripping was not byte-preserving.
- **What worked:** Integrated orientation first, organization second; audited merged schema/API fields before release; kept one canonical orientation implementation; resolved migration order explicitly as `0013` then `0014`; replaced affected UI punctuation with ASCII; and reran build plus both feature regression suites.
- **Note for next time:** Treat auto-merged schema/query objects as unresolved until duplicate semantic keys are checked. Use `apply_patch` directly for source edits and avoid whole-file PowerShell text round-trips when files may contain Unicode.

## 2026-11-20 - Plot Lab V2 connector and recovery path were incomplete

- **What failed:** A real Portrait run reached the Connector after producing all seven creative units, but ended with `Levi returned an incomplete batch`. The UI then showed `Needs attention` with a disabled composer and told the writer to retry even though no Retry control existed.
- **Root cause:** Connector output used free-form text JSON followed by strict post-validation, so malformed structure was discarded without a repair pass. Separately, `retry_failed_stage` existed in the TypeScript contract and action policy but was not implemented in the request parser, service, job runner, repository action recording, or UI.
- **What worked:** Enforced AI SDK structured output for role responses, added one connector structure-repair attempt, and wired `retry_failed_stage` end to end. Connector retries create a new durable job and reuse the failed job's saved creative checkpoint; creative-stage failures rerun Creative.
- **Local configuration lesson:** Plot Lab V2 visibility requires both `PLOT_LAB_PRIVATE_RELEASE_ENABLED=true` and `PLOT_LAB_V2_ENABLED=true`. Setting only the V2 selector makes `/api/plot-lab/access` return `release_disabled`, which hides Plot Lab from the Labs menu.
- **Note for next time:** Treat recovery actions as vertical product contracts. A declared action and allowed state transition are not complete until the parser, persistence, runner resume semantics, visible control, and regression test all exist. Do not show retry copy without an actionable recovery control.

## 2026-12-02 - Node strip-only TypeScript test imports

- **What failed:** The new voice-context regression command failed first on a TypeScript constructor parameter property, then on extensionless imports reached through a barrel file.
- **Root cause:** Node's `--experimental-strip-types` handles erasable TypeScript only, and its direct ESM loader does not apply the project's bundler-style extensionless resolution.
- **What worked:** Replaced the parameter property with an ordinary typed field assignment and made the regression script import the concrete `.ts` modules directly. Product imports remain bundler-style.
- **Note for next time:** Tests executed directly with Node strip-types should avoid non-erasable TypeScript syntax and should use explicit `.ts` paths instead of runtime barrel imports.

## 2026-12-03 - Voice analyzer integration boundary failures

- **What failed:** The dedicated frontend worktree initially rejected provider saves because its ignored `.env.local` lacked the canonical encryption key. OpenAI then rejected the analyzer response schema because `uniqueItems` is unsupported and because `targetRef` was optional instead of present in every object. Finally, approved append cards could fail with `Original Research changed after Levi analyzed the recording` when another card had already updated the same tab.
- **Root cause:** Ignored environment files do not follow a Git worktree; JSON Schema accepted by local validators is not necessarily accepted by OpenAI strict structured output; and the optimistic baseline lock treated additive appends like destructive replacements.
- **What worked:** Merged the canonical environment assignments byte-safely without exposing secrets, seeded the encrypted provider into the disposable local database, moved uniqueness enforcement into server validation, made `targetRef` required and nullable, and rebased append operations onto freshly loaded tab content while retaining strict protection for replacements.
- **Note for next time:** Bootstrap and verify provider configuration in every new worktree before real-AI QA. Keep provider schemas within the strict subset and regression-test the exact serialized schema. Use stale-baseline rejection only for destructive or precisely targeted operations; additive appends should merge against current state and remain idempotent.

## 2026-12-03 - Entity routing must follow semantic subjects

- **What failed:** A mixed note about a wedding chapel, cross, priest, parents, extras, and blocking was categorized as one Location update, putting people and their actions into the Locations tab.
- **Root cause:** The v1.1 prompt over-weighted the surrounding place description instead of identifying each clause's semantic subject.
- **What worked:** Prompt v1.2 requires clause splitting and a subject audit: physical places/properties route to Locations; human entities, casting, occupancy, blocking, and actions route to Characters even when mentioned inside a location description.
- **Note for next time:** Test mixed-entity utterances, not only single-topic fixtures. Classification should answer what the subject is before deciding which tab receives it.
## 2026-11-30 - Full-season generation rejected usable partial work

- **What failed:** A guided Prince run generated the spine, selected Story beats, enriched arcs, and 20 episode plots, but the UI paused twice. Arc repair failed after Gemini changed writer-approved beat IDs. Episode generation failed when one arc response omitted at least one episode, even though three other arcs completed successfully.
- **Root cause:** Writer-approved selections were treated as model-authored fields that had to be reproduced exactly, and episode validation was all-or-nothing at the arc level. Invalid output was rejected before its usable episodes and exact missing slots could be retained for targeted repair. The UI also hid arc `ideaIds` and thread plans, making successful beat integration look absent.
- **What worked:** Keep approved IDs in server-owned state; validate and checkpoint episodes independently; continue parallel arc work; retry only missing episode numbers; show unresolved gaps without a workflow-level hard failure; expose Beat-to-spine and Beat-to-arc integration in the UI.
- **Note for next time:** Model output should provide creative content, not authoritative workflow identity or completeness bookkeeping. Preserve partial structured output and distinguish “usable with gaps” from “unusable.”

## 2026-12-10 - Clean ANW worktree was handed off before AI-provider readiness

- **What failed:** Localhost was presented for AI Studio testing while AI Settings showed `ENCRYPTION_KEY must be at least 32 characters` and the Studio model endpoint returned no available models. The document could open, but the AI workflow was not usable.
- **Root cause:** A clean Git worktree does not inherit ignored `.env.local` configuration or provider rows from another worktree's local SQLite database. The initial smoke checked HTTP/document availability but did not complete the required ANW provider-readiness gate.
- **What worked:** Reuse the established same-project encryption configuration without emitting its value, save the provider key into the worktree-local database through the normal admin settings API, restart the server, then verify provider status, intended model availability, and `/docs` independently. This restored Google/Gemini availability without a paid generation.
- **Note for next time:** Before handing over ANW localhost, verify the exact worktree and port: auth/bypass works, documents are visible, target feature flags are active, `ENCRYPTION_KEY` is valid, at least one provider is configured and decryptable, `/api/ai/models` contains the intended model, and errors are actionable. Never ask Vikas to rediscover this prerequisite from the UI.

## 2026-12-15 - Session documentation diverged across Git worktrees

- **What failed:** Start-session reported stale release state even though end-session had run after most releases. The canonical checkout remained dirty and far behind upstream, while many feature worktrees carried different uncommitted `MEMORY.md`/`ERRORS.md` entries.
- **Root cause:** End-session wrote repository docs relative to the active worktree, but start-session read only the canonical project path. There was no reconciliation step, no clean-tree invariant, and older writes did not always force UTF-8. Project status/backlog/runbook files were also outside the end-session update contract.
- **What worked:** `D:/plotpix/BACKLOG.md` and `C:/Users/vikas/.codex/claude-project-context/global-sessions.md` retained the reliable cross-worktree release history. Reconcile those central sources into curated repository docs on a current-upstream docs branch.
- **Note for next time:** End-session must never append repository state into an arbitrary post-commit worktree. Update durable repo docs before release on the owning branch, or use an explicit docs branch. Start-session must compare central session state, upstream/canonical Git state, and repo docs and surface any divergence.

