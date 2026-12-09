# Plot Lab Docs Index

Date: 2026-12-08
Status: Navigation note for Plot Lab docs

## Read This First

`docs/plot-lab-levi-v2-current.md` is the current source of truth for the Levi V2 full-story planner. It separates production v4.0 from locally implemented, unreleased v5.1 behavior. Use it for phase behavior, scope locking, Story Beat selection, feedback routing, Episode 8 paywall backplanning, episode handoffs, training lineage, release state, and the next dogfood run.

## Current Docs

| Doc | Status | Use |
|---|---|---|
| `docs/plot-lab-levi-v2-current.md` | Canonical implementation handoff | Start here for production-vs-local behavior, release state, and testing. |
| `docs/plot-lab-docs-index.md` | Current | Explains which docs still matter. |

## Archived Background

| Doc | Status | Why Keep It |
|---|---|---|
| `docs/plot-lab-levi-cockpit-spec.md` | Archived V1 contract | Historical controller/chat design. It does not govern the current four-phase Levi V2 planner. |
| `docs/plot-lab-product-contract.md` | Archived | Earlier product framing and use-case history. Not controlling. |
| `docs/plot-lab-levi-prompt-plan.md` | Archived | Earlier prompt diagnosis and paywall-first thinking. Not controlling. |
| `docs/plot-lab-monday-planning.md` | Archived scratchpad | Old planning doc from the Monday pass. The name is historical; it is not a weekly planning process or current implementation contract. |

## What Changed

The older docs were written while Plot Lab was still moving from a prototype chat into a state-guided creative workspace. They contain useful historical reasoning, but their older assumptions no longer govern the product.

The current Levi V2 architecture is:

- one wide Plot Lab working pane with three explicit phases: Story spine, Story beats, and Episode plan
- central scope confirmation that protects already written episodes
- compact spine movements with high-level summaries and prioritized progression bullets
- a controlled 3-4 Story Beat shortlist with clear selected/unselected state
- mutually exclusive approval and feedback modes, with typed or voice feedback
- full-phase loading and actionable recovery instead of off-screen progress
- an inline, collapsible, editable episode plan grouped by spine section, with no separate Enriched spine phase
- durable versions, approved-state preservation, partial episode recovery, and test-session export
- prompt-first causal planning, character-anchor use, playable scene movements, target-episode backplanning, monetization setup, and new-character lifecycle planning
- earned outgoing turns instead of forced cliffhangers
- no creative critic/repair/review loop; generation retains usable output with warnings
- confirmation before any feedback or edit can alter a written episode or approved story decision

Next validation start:

- Read `docs/plot-lab-levi-v2-current.md`.
- Run the authenticated production end-to-end checklist.
- Do not initiate paid real-AI generation without explicit current-message approval.
- Convert concrete dogfood findings into fixes only after the flow and exported test session have been reviewed.

## Practical Rule

If a historical doc conflicts with `docs/plot-lab-levi-v2-current.md`, the Levi V2 current handoff wins for the present implementation.
