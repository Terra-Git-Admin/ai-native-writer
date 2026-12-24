# Writer Surface Lifecycle

Status: implemented locally on `feat/writer-cleanup-20261224`; not released.

## Active writer surfaces

- Home: Pitch Lab, View my docs, and Global Studio.
- Documents: Original Research, Characters, Locations, Microdrama Plots, Predefined Episodes, Document Studio, Workbook, and Plot Lab Decisions.
- AI entry points: Global Studio, Document Studio, AI Chat, Predefined Lab, Pitch Lab, and Plot Lab.
- Exports: Series export only.

Global Studio is independent of a document. Document Studio belongs to one document. Both use durable server-side workspaces, preserve drafts, and reconnect to active runs when the writer changes tabs or opens the Studio in a separate window.

## Recovery-only content

The following historical tab types are hidden from writers and are no longer created for new documents:

- Series Skeleton
- Ads
- World State
- Beats
- Episode Sketches
- Story Logic
- Pipeline Playground

Rows and content are preserved. Admins can inspect and copy the raw content from **Admin → Documents → Legacy content**. Writer APIs reject new writes to recovery-only tabs.

## Retired generation paths

New requests for Series Skeleton, Write Pilot, Next Episode Plot, Next Reference Episode, the old multi-step pipeline, and Ad Lab return `410 FEATURE_RETIRED`. Historical durable jobs can finish and remain visible so retirement does not corrupt in-flight work.

Quality evaluation and character production classification now read Original Research, Characters, and Microdrama Plots instead of Series Skeleton.

## Admin and prompt policy

- Users default to the Active view; inactive accounts are available in a separate filter.
- Documents default to Active and can be filtered by status, owner, and search text.
- Plot Lab is available to active document owners and admins; the per-user Plot Lab entitlement is retired.
- Prompt access lives under **Admin → Prompts**.
- The prompt registry is read-only. Code is the source of truth, and retired prompts are neither reseeded nor shown in the active registry.

## Release boundary

This is the first retirement stage: remove writer entry points, enforce server-side guards, and preserve recovery access. Physical deletion of historical rows, prompt definitions, routes, or components requires a separate audited cleanup after production observation.
