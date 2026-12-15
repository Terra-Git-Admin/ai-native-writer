# ai-native-writer workspace map
> Historical workspace snapshot from 2026-09-16. Use `git worktree list` and `STATUS.md` for current state.


Date: 2026-09-16

## D-drive project layout

| Purpose | D-drive location | State / guidance |
|---|---|---|
| Canonical project checkout and project documents | `D:\plotpix\ai-native-writer` | Remains on `main` at `25d8f23`, matching `origin/main`. Keep as the source for project docs and existing local artifacts; do not use it for feature coding. |
| Clean active Codex worktree for the next session | `D:\plotpix\ai-native-writer-codex` | Created from latest `origin/main` at `25d8f23`; branch `codex/d-drive-clean-session-20260916`; verified clean. Start the next work session here. |
| Dialogue quality plan | `D:\plotpix\ai-native-writer\PREDEFINED-DIALOGUE-QUALITY-PLAN.md` | Copied from the Codex sidecar so the project plan is available on D. Treat the D copy as authoritative. |
| Session and file-location handoff | `D:\plotpix\ai-native-writer\WORKSPACE-MAP-2026-09-16.md` | This map; points to active worktree, preserved artifacts, and remaining migrations. |
| Existing project plans and audits | Project root, including `NARRATIVE-SCAN-PLAN.md`, `PIPELINE-PROMPT-PLAN.md`, `SAVE-BUG-EXECUTION-PLAN.md`, `SAVE-CADENCE-PLAN.md`, `TAB-SWITCH-SAVE-BUG-AUDIT.md`, `COMMENT-RACE-INVESTIGATION.md`, `PERF-PHASE1.md`, `PIPELINE-EXECUTION-PLAN.md`, and `NEXT-SESSION.md` | Already on D. Leave each in place; review its status before acting. |
| Local SQLite backup | `D:\plotpix\ai-native-writer\data\writer.db.bak-2026-04-29` | Already on D under `data`; keep local and out of Git. |
| Preserved tracked edits | Git stash in the canonical repo at `D:\plotpix\ai-native-writer` | Stash message: `preserve local edits before syncing origin/main`. Do not apply until each path is compared with current upstream. |

## C-drive worktrees inventoried

| Current C-drive location | Observed state | Proposed D-drive destination | Migration status |
|---|---|---|---|
| `C:\Users\vikas\ai-native-writer-clean` | Clean branch `codex/ai-native-writer-clean`, same base commit `25d8f23`. Replaced for active work by the new clean D worktree above. | No second active copy needed; retain temporarily as a rollback until cleanup is explicitly approved. | Preserved, inactive; not moved/deleted. |
| `C:\Users\vikas\anw-pilot-plots-poc` | Detached at `25d8f23`; modified AI/auth/editor/playground files plus five patch files. | `D:\plotpix\ai-native-writer-pilot-plots-poc` | Preserve as an independent WIP; inspect and reconcile patch files before moving or applying. |
| `C:\Users\vikas\anw-db-diagnostic-verify` | Branch `fix/export-slim-payload`; modified `MEMORY.md` and `ERRORS.md`, plus `tmp_inspect_export_parse.js`. | `D:\plotpix\ai-native-writer-db-diagnostic-verify` | Preserve as independent WIP; not moved. |
| `C:\Users\vikas\anw-export-auth-ship` | Branch `revert/prod-save-latency-followup`; `.npm-cache` is untracked. | `D:\plotpix\ai-native-writer-export-auth-ship` | Preserve branch; recreate disposable caches on D if needed instead of migrating them. |

These destinations are free as of this map. The three WIP worktrees above were not moved because they contain uncommitted edits or artifacts. Compare them with current upstream before any merge, stash apply, or cherry-pick. Nothing was pushed.

## Items that stay on C for specific reasons

- `C:\Users\vikas\.codex\claude-project-context\projects\d-plotpix-ai-native-writer\CONTEXT.md` stays at the exact path named in the Codex manifest; it now points to the D-drive workspace, plan, and map.
- `C:\Users\vikas\.codex\AGENTS.md`, `C:\Users\vikas\CODEX-ONBOARDING.md`, and installed Codex skills are machine-level Codex instructions, not project working files. Codex reads them from these configured locations.
- `C:\Users\vikas\ai-native-writer-clean-worktree-handoff.md` remains as a local reference copy; its actionable map and session state are now recorded on D in this file and the project `MEMORY.md`.

## Protected / non-migration items

- Do not move, copy, or edit the Claude-owned `D:\plotpix\ai-native-writer\.claude\` content.
- Do not copy `.env.local` or any credential material. It is already in the canonical D checkout and should remain there.
- Build caches such as `.next`, `node_modules`, and `.npm-cache` can be regenerated on D; do not treat them as source files.

## Next session

Start in `D:\plotpix\ai-native-writer-codex`. Read the project `CLAUDE.md`, `MEMORY.md`, and `ERRORS.md`, then this map and the dialogue quality plan in the canonical project root. Begin with the plan's baseline and rubric calibration. Do not apply the preserved stash or push without explicit current-message approval.
