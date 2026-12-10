# Plot Lab training run

This read-only CLI extracts strict Levi Plot Lab training chains from a SQLite database snapshot. It does not call an AI provider, write labels back to the database, or accept episode-number and similarity fallbacks.

## Run

Use explicit timezone offsets and a new absolute output directory outside the Git worktree. The time window is inclusive at `--from` and exclusive at `--to`.

```powershell
npm run lineage:plot-lab-training -- `
  --db 'D:\private\writer-snapshot.db' `
  --from '2026-12-09T00:00:00+05:30' `
  --to '2026-12-11T00:00:00+05:30' `
  --out 'D:\private\levi-training-2026-12-09-to-10'
```

The cohort denominator includes every Plot Lab session with session, message, output, feedback, job, action, or Plot Lab snapshot activity in the window. A training-ready chain requires exact links across the Plot Lab session, lineage, episode, spine, spine revision, Predefined generation run, export, snapshot parent chain, hashes, active status, and time ordering.

The output directory contains:

- `cohort-manifest.json`: immutable input hash, window, denominator, and selection contract.
- `coverage.json`: cohort and exclusion coverage.
- `training-chains.jsonl`: private full-text first, interim, saved, export, feedback, and deterministic diff records.
- `exclusions.json`: every rejected candidate and its first blocking reason.
- `analysis.json`: thresholded data/controller RCA candidates and proposed fixes. It never recommends a prompt change without downstream evidence.

Treat the directory as private writer data. The CLI refuses output inside any Git worktree and refuses to overwrite a non-empty directory. It hashes the input database before and after extraction and fails if the file changed.

Paid AI classification, durable labels, production database access, and cloud writes are intentionally outside this command and require separate approval.
