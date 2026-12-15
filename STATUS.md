# AI Native Writer Status

_Reconciled: 2026-12-15. This is the current project snapshot; detailed chronology belongs in `MEMORY.md` and the Codex session log._

## Production

- URL: `https://writer.plotpix.ai`
- Runtime: VM-2, PM2 service `ai-native-writer`, port 3004; Cloud Run is retired.
- Release source: `main`; merges auto-deploy through the Writer webhook.
- Current verified release: PR #200, merge `d50d8c082d248afb46f6b564eb12dd9292a0db4a`.
- PR #200 pins the latest saved Microdrama Plot snapshot through Predefined generation and preserves exact source lineage.
- No migration or paid AI generation accompanied PR #200.

## Current Priority

1. Authenticated production smoke: open an existing document, create/open a new document, and verify the latest-saved Plot -> refresh -> Predefined flow.
2. Visually verify AI Studio template selection/save, Stop, and composer resizing; confirm a completed Studio revision reaches lineage/export.
3. Submit one ordinary Plot Lab item-feedback decision, approve the batch, and verify the complete training chain.

Paid AI generation remains separately confirmation-gated.

## Active Local Work To Preserve

- Pitch Lab Landscape Ideas v2: `D:/codex-global/anw-pitch-lab-landscape-expansion`.
- Story Map MVP: `D:/codex-global/anw-story-map-mvp`.
- Other dirty or unmerged worktrees must be treated as protected until individually reconciled.

## Working Rules

- New implementation starts from current `origin/main` in a clean named worktree.
- Repository documentation is updated on the feature/release branch before release readiness, not appended after release into an arbitrary worktree.
- Session continuity lives in `D:/plotpix/BACKLOG.md` and the Codex global session log; `start-session` reconciles those sources with this snapshot.
- `CLAUDE.md`, repo `.claude`, and `.mcp.json` are read-only to Codex.

## Next Session Entry

Read `DOC-INDEX.md`, this file, the matching global backlog rows, and the latest Codex session entry. Use `BACKLOG.md` only for the project-focused queue.
