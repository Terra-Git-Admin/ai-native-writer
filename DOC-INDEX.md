# AI Native Writer Documentation Index

_Reconciled: 2026-12-15._

## Read Order

1. `CLAUDE.md` — checked-in architecture and project rules; read-only to Codex.
2. `STATUS.md` — current production state, priorities, and protected active work.
3. `BACKLOG.md` — compact ANW execution queue.
4. `D:/plotpix/BACKLOG.md` — cross-project source of truth and ownership.
5. Latest matching entry in `C:/Users/vikas/.codex/claude-project-context/global-sessions.md` — newest session result.
6. `MEMORY.md` and `ERRORS.md` — durable historical decisions and reusable failure lessons.
7. `RUNBOOK.md` — stable local/release/session procedure.

## Document Roles

| File | Role | Update timing |
|---|---|---|
| `STATUS.md` | Current snapshot and next entry point | Feature/release branch when state changes |
| `BACKLOG.md` | Project-focused open queue | Feature/release branch or explicit docs branch |
| `DONE.md` | Compact release ledger | Release branch before readiness |
| `MEMORY.md` | Durable decisions and historical context | Only when the knowledge belongs with the code revision |
| `ERRORS.md` | Reusable technical failure lessons | With the fix or explicit docs branch |
| `RUNBOOK.md` | Stable operating procedure | When the procedure changes |

End-session does not append to arbitrary feature worktrees. It updates the central Codex session log and global backlog, then records any repository-doc delta as release work.

## Active Specifications

- `SURGERY-LAB-SPEC.md` — locked Surgery Lab product/implementation spec.
- Relevant cross-project specifications under `D:/plotpix/FEATURES/`.

## Historical Snapshots

The remaining root-level plan/audit documents are preserved historical inputs. Their own status header governs them; they are not automatically current execution instructions.
