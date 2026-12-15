# AI Native Writer Runbook

_Reconciled: 2026-12-15._

## Start Session

1. Run `vikas-start-session anw`.
2. Confirm the canonical project path, current upstream revision, dirty/ahead/behind state, latest central session entry, and matching global backlog rows.
3. Treat a stale or dirty canonical checkout as context only. Start implementation in a clean named worktree from current `origin/main`.
4. Identify whether testing needs sample/mock mode or real AI. Real/paid generation requires explicit current-message approval.

## Localhost Readiness

- Use a known port and confirm auth or `BYPASS_AUTH`.
- Confirm `/docs` loads and the target document/feature flags are visible.
- Verify the exact worktree has a valid ignored `ENCRYPTION_KEY` without printing it.
- If AI is required, verify a decryptable provider and intended model through the settings/models APIs.
- A configured-looking provider with an encryption error or empty model list is blocked, not ready.

## Coding Cycle

1. Diagnose and trace the full data/state path before editing.
2. Implement the smallest scoped change on a feature branch.
3. Add focused regression coverage and run TypeScript plus lint early.
4. Run the production build before release readiness.
5. Update `STATUS.md`, `BACKLOG.md`, `DONE.md`, `MEMORY.md`, or `ERRORS.md` only when the change affects that document's defined role. Do this before the release commit/PR, not after merge in another worktree.
6. Present release readiness: passed, unrelated failures, untested behavior, migration list, paid/real-AI status, and actual product verification status.

## Release Cycle

- Push, PR, merge, migration, and deploy approvals are separate and current-message specific.
- Before merge/deploy, verify no pending/running AI jobs and name every migration that will run.
- Merge to `main` auto-deploys to VM-2; verify the exact commit, deploy completion, PM2, port 3004, and public health.
- A release is product-verified only after authenticated existing-document and create/open-new-document smoke.

## End Session

1. Run `vikas-end-session` from the real project/worktree context.
2. Update `D:/plotpix/BACKLOG.md` and the Codex global session log.
3. Do not append repository docs inside an arbitrary feature worktree after its code is committed or merged.
4. If durable repository documentation still needs a change, keep it in the active unreleased branch or create an explicit docs-only branch; leave the worktree clean when committed.
5. Report unresolved doc drift and the exact next owner/action.

## Never

- Modify `CLAUDE.md`, repo `.claude`, `.mcp.json`, or Claude global memory.
- Reuse ignored environment/database state across worktrees without verifying it.
- Push, merge, deploy, migrate, or run paid AI from session-start/end routines.
