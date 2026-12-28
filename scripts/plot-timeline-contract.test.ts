import assert from "node:assert/strict";
import {
  normalizePlotTimelineContentJson,
  normalizePlotTimelineTagged,
  plotTimelineMarkersByEpisode,
} from "../src/lib/plot-timeline";
import { normalizeNarrativeDayAgainstEvidence } from "../src/lib/ai/predefined-lab-enhancement-validation";
import { renderStudioContextUpdate } from "../src/lib/ai/studio-conversation";

const generated = normalizePlotTimelineTagged(`
[H1] Microdrama Plots
[H3] Episode 1: Origin
[P] The story begins.
[H3] Episode 2: Continuous
[P] (Narrative Day: Unknown | Transition: Same day)
[P] The action continues.
[H3] Episode 3: Tomorrow
[P] (Narrative Day: Unknown | Transition: Next day)
[P] The next day begins.
[H3] Episode 4: Memory
[P] (Narrative Day: Day -100 | Transition: Flashback)
[P] A memory interrupts.
[H3] Episode 5: Unspecified
[P] No transition is established.
`.trim());

const markers = plotTimelineMarkersByEpisode(generated.tagged);
assert.deepEqual(markers.get(1), { day: "Day 0", dayIndex: 0, transition: "Start" });
assert.deepEqual(markers.get(2), { day: "Day 0", dayIndex: 0, transition: "Same day" });
assert.deepEqual(markers.get(3), { day: "Day 1", dayIndex: 1, transition: "Next day" });
assert.deepEqual(markers.get(4), { day: "Day -100", dayIndex: -100, transition: "Flashback" });
assert.deepEqual(markers.get(5), { day: "Unknown", dayIndex: null, transition: "Unknown" });

const preserved = normalizePlotTimelineTagged(
  `[H3] Episode 2: Edited\n[P] Edited prose only.`,
  `[H3] Episode 2: Old\n[P] (Narrative Day: Day 5 | Transition: Same day)\n[P] Old prose.`,
);
assert.deepEqual(plotTimelineMarkersByEpisode(preserved.tagged).get(2), {
  day: "Day 5",
  dayIndex: 5,
  transition: "Same day",
});

const rawZero = normalizePlotTimelineTagged(`[H3] Episode 1: Raw\n[P] (Narrative Day: 0 | Transition: Start)\n[P] Plot.`);
assert.match(rawZero.tagged, /Narrative Day: Day 0 \| Transition: Start/);

const markedJson = JSON.stringify({
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 3, uid: "episode-1" }, content: [{ type: "text", text: "Episode 1: Marked" }] },
    { type: "paragraph", attrs: { uid: "plot-prose" }, content: [{ type: "text", text: "Kept", marks: [{ type: "bold" }] }] },
  ],
});
const normalizedJson = JSON.parse(normalizePlotTimelineContentJson(markedJson).contentJson);
assert.equal(normalizedJson.content[0].attrs.uid, "episode-1");
assert.equal(normalizedJson.content[2].attrs.uid, "plot-prose");
assert.deepEqual(normalizedJson.content[2].content[0].marks, [{ type: "bold" }]);

const predefined = normalizeNarrativeDayAgainstEvidence(
  `Episode 2\n(Narrative Day: Unknown | Transition: Unknown)\nSeq 1 — Hall | night | Maya`,
  `[H3] Episode 2: Plot\n[P] (Narrative Day: Day 9 | Transition: Flashforward)\n[P] Years later, Maya returns.`,
  `Episode 1\n(Narrative Day: Day 0 | Transition: Start)\nSeq 1 — Hall | day | Maya`,
);
assert.match(predefined, /Narrative Day: Day 9 \| Transition: Flashforward/);

const studio = renderStudioContextUpdate({
  fingerprint: "test",
  conversationInstructions: "",
  conversationInstructionVersion: null,
  conversationInstructionsLocked: false,
  sources: [
    { id: "plots", title: "Plots", type: "document_tab", contentVersion: "1", content: "plot", sourceKind: "microdrama_plots" },
    { id: "predefined", title: "Predefined", type: "document_tab", contentVersion: "1", content: "script", sourceKind: "predefined_episodes" },
  ],
});
assert.match(studio, /artifact_contract kind="microdrama_plot"/);
assert.match(studio, /artifact_contract kind="predefined_episode"/);

console.log("plot timeline contract tests passed");
