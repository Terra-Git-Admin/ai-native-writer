import assert from "node:assert/strict";

import {
  getCanvasBeatContext,
  validateStudioCanvasGeneration,
  type StudioCanvasGeneration,
} from "../src/lib/ai/studio-canvas";

const sources = [
  {
    id: "episode-4",
    title: "Episode 4",
    type: "document_tab" as const,
    contentVersion: "episode-4-v1",
    content:
      "The council names Arjun as the leak. Maya gives Veer a false route to protect him.",
  },
];

const generation: StudioCanvasGeneration = {
  kind: "cause_effect",
  title: "Why Maya betrays Arjun",
  description:
    "The choice moves from council pressure to an unintended execution order.",
  summary:
    "Maya's attempt to protect Arjun is converted into evidence of betrayal.",
  stages: [
    { id: "setup", label: "Setup", order: 0 },
    { id: "turn", label: "Turn", order: 1 },
  ],
  lanes: [{ id: "maya", label: "Maya", order: 0 }],
  beats: [
    {
      id: "council-pressure",
      laneId: "maya",
      stageId: "setup",
      relation: "because",
      label: "The council names Arjun as the leak",
      body: "Maya's family becomes collateral.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 0,
    },
    {
      id: "false-route",
      laneId: "maya",
      stageId: "turn",
      relation: "but_then",
      label: "Maya gives Veer a false route",
      body: "She intends a controlled capture, but Arjun sees betrayal.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 1,
    },
  ],
};

const canvas = validateStudioCanvasGeneration(generation, {
  sourceFingerprint: "context-v1",
  sources,
});
assert.equal(canvas.schemaVersion, 1);
assert.equal(canvas.beats.length, 2);
assert.deepEqual(
  canvas.sources.map((source) => source.id),
  ["episode-4"],
);

const episodicCanvas = validateStudioCanvasGeneration(
  {
    ...generation,
    kind: "episode_progression",
    stages: Array.from({ length: 8 }, (_, index) => ({
      id: `episode-${index + 1}`,
      label: `Episode ${index + 1}`,
      order: index,
    })),
    beats: generation.beats.map((beat, index) => ({
      ...beat,
      stageId: index === 0 ? "episode-1" : "episode-8",
    })),
  },
  { sourceFingerprint: "context-v1", sources },
);
assert.equal(episodicCanvas.stages.length, 8);

const selected = getCanvasBeatContext(
  "assistant-canvas",
  canvas,
  "false-route",
);
assert.equal(selected?.canvasMessageId, "assistant-canvas");
assert.equal(selected?.laneLabel, "Maya");
assert.equal(selected?.stageLabel, "Turn");
assert.equal(selected?.sourceRefs[0]?.title, "Episode 4");

assert.throws(
  () =>
    validateStudioCanvasGeneration(generation, {
      sourceFingerprint: "empty",
      sources: [],
    }),
  /requires at least one selected context source/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: generation.beats.map((beat, index) =>
          index === 0 ? { ...beat, sourceIds: ["unselected"] } : beat,
        ),
      },
      { sourceFingerprint: "context-v1", sources },
    ),
  /references unselected source/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: [
          generation.beats[0],
          { ...generation.beats[1], id: generation.beats[0].id },
        ],
      },
      { sourceFingerprint: "context-v1", sources },
    ),
  /duplicate id/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: generation.beats.map((beat, index) =>
          index === 1
            ? { ...beat, relation: "missing_beat", grounding: "source" }
            : beat,
        ),
      },
      { sourceFingerprint: "context-v1", sources },
    ),
  /must be labeled as an inference/,
);

console.log("AI Studio Canvas contract checks passed.");
