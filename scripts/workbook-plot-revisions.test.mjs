import assert from "node:assert/strict";
import {
  mergeWorkbookPlotRevision,
  parseWorkbookPlotRevision,
  stripWorkbookPlotRevisionMarkers,
} from "../src/lib/ai/workbook-plot-revisions.ts";

const response = `Updated Episodes 2 and 4 from your instructions.
[PLOT_REVISION_START]
[H3] Episode 2: A Better Cause
[P] Mina follows the ledger because the owner asks her to reconcile a missing payment.
[H3] Episode 4: The Answer
[P] Mina confronts Jae before the story moves to the next day.
[PLOT_REVISION_END]`;

const parsed = parseWorkbookPlotRevision(response);
assert.deepEqual(parsed?.episodeNumbers, [2, 4]);
assert.doesNotMatch(stripWorkbookPlotRevisionMarkers(response), /PLOT_REVISION/);

const merged = mergeWorkbookPlotRevision(
  `[H1] Microdrama Plots
[H3] Episode 1: Pilot
[P] Existing pilot.
[H3] Episode 2: Old Cause
[P] Old plot.
[H3] Episode 3: Bridge
[P] Preserve this plot.`,
  parsed.taggedContent,
);
assert.match(merged, /Episode 2: A Better Cause/);
assert.doesNotMatch(merged, /Episode 2: Old Cause/);
assert.match(merged, /Episode 3: Bridge/);
assert.match(merged, /Episode 4: The Answer/);
assert.ok(merged.indexOf("Episode 3") < merged.indexOf("Episode 4"));

assert.equal(
  parseWorkbookPlotRevision(`[PLOT_REVISION_START]\n[H3] Episode 2: A\n[P] A\n[H3] Episode 2: B\n[P] B\n[PLOT_REVISION_END]`),
  null,
);

assert.equal(
  parseWorkbookPlotRevision(`Revision scope: Episodes 2 and 4. This revision preserves the relationship thread and advances the evidence chain. The causal ripple is explained here before the plots.\n[PLOT_REVISION_START]\n[H3] Episode 2: A\n[P] A complete replacement.\n[PLOT_REVISION_END]`),
  null,
  "Impact essays outside the markers must not become apply-ready proposals.",
);

assert.equal(
  parseWorkbookPlotRevision(`[PLOT_REVISION_START]\n[H3] Episode 2: Missing body\n[PLOT_REVISION_END]`),
  null,
  "Every changed episode must include a complete plot body.",
);

console.log("Workbook plot revision checks passed.");
