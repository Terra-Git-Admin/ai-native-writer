# Plot Lab E2-E8 Failure Audit

## Product rule

The opening-batch workflow optimizes for a reviewable Episodes 2-8 draft. Full-season planning quality is advisory until the opening batch is complete. A generation defect may produce an amber warning, a repaired fallback, or a partial batch; it must not discard valid work or trap the writer when the approved spine still provides enough structure to continue.

## Hard blocks that remain

These prevent data loss, stale writes, canon corruption, or an unusable published batch:

- AI provider configuration is missing or invalid and no episode text can be generated.
- The document or required canonical Microdrama Plots tab no longer exists.
- Another window changed the session or the target episode after the writer loaded it.
- Writer source changed after the run started. Continuing requires an explicit source/canon recovery decision; Plot Lab must not silently write from a stale snapshot.
- A requested revision conflicts with locked canon and the writer has not confirmed the retcon.
- Publishing would replace existing Microdrama Plots and the writer has not confirmed replacement.
- An E2-E8 episode is missing when the writer attempts to finalize or publish.
- E2-E8 review is incomplete when the writer attempts to finalize.
- A saved/master route is read-only until the writer explicitly forks or starts a revision.

## Conditions changed to warning-and-continue

- Story-beat portfolio count, type diversity, romance count, romance-pair coverage, and non-romance variety.
- Post-monetization beat setup, arc use, monetization convergence, or character-thread appearances before Episode 9. These are moved or removed from E2-E8 while the beat remains available later.
- Arc range, movement-ID, ending, climax/closure, selected-beat lineage, or thread-plan imperfections that can be normalized deterministically.
- A failed detailed major-arc AI call when an approved spine and selected beats exist. Plot Lab builds a safe fallback map and continues to E2-E8 with an amber warning.
- Incomplete episode generation. Valid episodes are retained and only missing episode numbers remain actionable.

## Same-document recovery

For a session stopped at `season_arc_planning`, the writer receives two adjacent actions:

- **Continue with approved spine**: skips another arc AI call, derives a fallback from the approved spine and timing locks, then generates E2-E8 in the same session.
- **Retry detailed plan**: reruns the detailed arc stage when the writer wants a richer full-season map.

The recovery action preserves the document, session, approved spine, selected Story beats, guidance, checkpoints, and source receipt. It does not publish or overwrite Microdrama Plots.

## Deferred follow-up

The source-conflict gate is intentionally still hard. Its next improvement should identify the changed Writer sections and offer an explicit choice to restart from current source or continue from the captured snapshot. That confirmation must remain separate from ordinary creative-quality warnings.
