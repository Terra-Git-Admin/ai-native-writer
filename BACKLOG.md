# AI Native Writer Backlog

_Reconciled: 2026-12-15. `D:/plotpix/BACKLOG.md` remains the cross-project source of truth; this file is the compact ANW execution queue._

## Now

1. Complete authenticated existing/new-document production smoke and the PR #200 latest-saved Plot -> Predefined manual check.
2. Complete AI Studio visual smoke and verify one completed revision in downstream lineage/export.
3. Exercise one normal Plot Lab feedback -> approval -> training-chain path. Any paid generation needs explicit approval.
4. Decide the fix for the reviewer poll/comment-save race after reviewing `COMMENT-RACE-INVESTIGATION.md`.

## Next

- Make the pending/running `ai_jobs` release gate mandatory; persist/recover `current_stage`, preserve revision instructions, and design graceful drain or a durable worker.
- Continue Pitch Lab Landscape Ideas v2 only from its protected worktree after durable-job recovery is complete.
- Visually verify and refine the Story Map MVP before any release preparation.
- Implement Surgery Lab from `SURGERY-LAB-SPEC.md` only after a fresh schema/update-transaction audit.
- Redesign Predefined enhancer lineage around base -> dialogue -> visual -> writer-final stages.
- Run DB backup/WAL/performance Phase 1.6 in a dedicated session; production and GCS operations remain separately gated.

## Waiting / Gates

- Dialogue and Visual Enhance remain on `gemini-3.1-pro-preview` with HIGH thinking; benchmark a quality-equivalent successor before retirement, not by automatic cost migration.
- Real-AI quality dogfood, production writes, migrations, pushes, PR merges, and deploys require their normal current-message approvals.
- Dirty/unmerged worktrees are protected until their code and documentation changes are classified.

## Not Now

- Do not revive retired Cloud Run operations.
- Do not treat old plan documents as current execution instructions unless `STATUS.md` or the global backlog explicitly activates them.
- Do not modify `CLAUDE.md`, repo `.claude`, or `.mcp.json` during documentation reconciliation.
