# Training lineage hardening

## Objective

Make first-generation-to-final-export pairs deterministic across Plot Lab, AI Studio, and Predefined Lab. A writer export must either produce an exact cross-surface identity chain or a named, countable gap. It must never silently omit a surface or attach the wrong episode.

## RCA from the 2026-12-22 corpus audit

| Failure | Evidence | Root cause | Implemented control |
|---|---|---|---|
| Plot export silently missing | 234 of 341 post-feature exports lacked complete Plot IDs | `writer-export.ts` used `continue` when either ID was absent | Every gap now emits `export.build.plot_lineage_gap` with an explicit reason and export/episode identities |
| Valid Plot snapshot appears after its export event | 12 observed snapshots were one second later and were excluded by a timestamp reader | Predefined export event and Plot snapshot used separate `new Date()` calls | All records created by one export now receive the same `capturedAt` timestamp |
| Wrong episode attached to Plot final | Architect export Episode 10 pointed to revision metadata for Episode 2 | Array position and revision metadata were treated as authoritative | Results are matched to selected episodes by episode number; mismatched revisions are rejected or recovered from an exact accepted snapshot |
| Recoverable revision link discarded | Historical generation runs sometimes had a spine but no usable revision | Export required the run's revision ID even when an accepted Plot snapshot existed | Export can recover the latest accepted `final_saved` revision for the exact document + spine + episode |
| Recovered identity did not propagate | The Predefined export event could retain the stale revision even when Plot recovery succeeded | Capture and recovery were separate steps | Recovered spine/revision IDs are written back to the correlated Predefined final snapshot and export event |
| Plot quality set contained working-copy wrappers | 6 of 28 current Plot pairs ended in `Target Episode` + `Instruction`, not a canonical final Plot | A Predefined working-copy Plot revision can be categorized as the exported Plot revision | Not fixed in this slice; selector excludes these from quality conclusions. The next schema step must distinguish canonical Plot revisions from run-only working copies. |

## Identity contract

Every cross-surface record should carry these fields when applicable:

- `documentId`
- `episodeNumber`
- `sectionUid`
- `spineId`
- `spineRevisionId`
- `generationRunId`
- surface run/turn identity (`labRunId`, `labTurnId`, Studio conversation/turn)
- `exportId` for final export records
- artifact role: canonical Plot, run-only Plot working copy, Predefined first generation, saved final, or exported final

`documentId + spineId + spineRevisionId + episodeNumber` is the Plot identity. `generationRunId + episodeNumber` is the Predefined generation identity. `exportId + episodeNumber` is the final correlation identity. Timestamps are ordering evidence, never the join key.

## Gap reasons and operating threshold

The export summary now reports:

- `plotSnapshotsCreated`
- `plotSnapshotsSkipped`
- `plotRevisionsRecovered`
- `plotLineageGaps` grouped by reason

Current reasons are `missing_spine_id`, `missing_spine_revision_id`, `revision_not_found`, and `revision_episode_mismatch`.

Before using a new release cohort for training:

1. 100% of Predefined export events have `exportId`, episode, and snapshot ID.
2. 100% of Plot-linked exports either have an exact Plot final or a named gap.
3. Zero `revision_episode_mismatch` records are admitted to training.
4. Zero working-copy wrapper revisions are admitted as canonical Plot finals.
5. Pair selection uses IDs first; timestamp/content similarity is diagnostic only.

## Remaining implementation plan

### P0 — canonical versus working-copy Plot revisions

Add an explicit revision role/provenance value rather than inferring it from text or source surface. Predefined target edits remain valuable lineage, but they must not be labelled as the exported canonical Plot. Add a migration only after approval; no migration was run in this slice.

### P0 — capture completeness at creation time

Make Plot first-generation and accepted-final capture require document, episode, spine, and revision identities in the service contract. Best-effort storage failure may remain non-blocking, but missing identity must be a health failure rather than a silent success.

### P1 — AI Studio propagation

Require completed Studio Plot revisions to retain parent Plot revision, conversation, turn, episode, and resulting canonical revision. Stopped/partial turns stay visible but are excluded from training.

### P1 — forward health report

Report daily by surface and series: first generations, accepted finals, exports, exact pairs, gap reasons, working-copy contamination, and episode mismatches. Alert on any mismatch and on exact-pair coverage below the agreed threshold.

### P2 — deterministic historical backfill

Backfill only when exact IDs prove the link: export event → generation run → spine revision → accepted snapshot. Do not fabricate links with title or text similarity. Preserve unresolved rows with their exclusion reason.

## Verification completed locally

- Focused lineage integration: passed, including stale episode metadata recovery and shared export timestamp.
- TypeScript `--noEmit`: passed.
- Plot Lab full-series regression suite: passed.
- No database migration, paid AI generation, push, deploy, or production mutation was performed.
