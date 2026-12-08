# Plot Lab Docs Index

Date: 2026-12-08
Status: Navigation note for Plot Lab docs

## Read This First

`docs/plot-lab-levi-v2-current.md` is the current source of truth for the locally implemented Levi V2 full-story planner. Use it for phase behavior, scope locking, compact artifacts, Story Beat selection, feedback/voice behavior, episode-plan interaction, reliability, and the next end-to-end test.

## Current Docs

| Doc | Status | Use |
|---|---|---|
| `docs/plot-lab-levi-v2-current.md` | Canonical local handoff | Start here for current Levi V2 work and testing. |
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

- one wide Plot Lab working pane with four explicit phases
- central scope confirmation that protects already written episodes
- compact spine movements with high-level summaries and prioritized progression bullets
- a controlled 3-4 Story Beat shortlist with clear selected/unselected state
- mutually exclusive approval and feedback modes, with typed or voice feedback
- full-phase loading and actionable recovery instead of off-screen progress
- an inline, collapsible, editable episode plan grouped by spine section
- durable versions, approved-state preservation, partial episode recovery, and test-session export

Next validation start:

- Read `docs/plot-lab-levi-v2-current.md`.
- Run the 2026-12-08 localhost end-to-end checklist.
- Do not initiate paid real-AI generation without explicit current-message approval.
- Convert concrete dogfood findings into fixes only after the flow and exported test session have been reviewed.

## Practical Rule

If a historical doc conflicts with `docs/plot-lab-levi-v2-current.md`, the Levi V2 current handoff wins for the present implementation.
