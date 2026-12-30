import assert from "node:assert/strict";

import {
  getCanvasBeatContext,
  getStudioCanvasDiagnostics,
  getStudioCanvasFocus,
  getStudioCanvasFrequency,
  getStudioCanvasVisibleBeats,
  isStudioCanvas,
  removeInconsistentSetupPayoffLinks,
  studioCanvasGenerationSchema,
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
      "The council names Arjun as the leak. Maya gives Veer a false route. Veer changes arrest to execution. Arjun reads Maya's action as betrayal.",
  },
];

const providerSchema = JSON.stringify(studioCanvasGenerationSchema.jsonSchema);
for (const unsupported of [
  "uniqueItems", "minItems", "maxItems", "minLength", "maxLength",
  "pattern", "minimum", "maximum",
]) {
  assert.ok(
    !providerSchema.includes(`"${unsupported}"`),
    `Provider schema must not include ${unsupported}; local validation enforces it.`,
  );
}

const generation: StudioCanvasGeneration = {
  kind: "cause_effect",
  title: "Why Maya betrays Arjun",
  description: "Council pressure becomes an apparent betrayal.",
  summary: "Maya's protection attempt becomes evidence of betrayal.",
  stages: [
    { id: "setup", label: "Setup", order: 0 },
    { id: "turn", label: "Turn", order: 1 },
    { id: "fallout", label: "Fallout", order: 2 },
  ],
  lanes: [
    { id: "maya", label: "Maya", order: 0 },
    { id: "arjun", label: "Arjun", order: 1 },
  ],
  characters: [
    { id: "maya", label: "Maya", order: 0 },
    { id: "arjun", label: "Arjun", order: 1 },
    { id: "veer", label: "Veer", order: 2 },
  ],
  beats: [
    {
      id: "council-pressure",
      laneId: "maya",
      stageId: "setup",
      relation: "because",
      label: "Council names Arjun",
      body: "Public pressure forces Maya to choose.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 0,
      characterIds: ["maya", "arjun"],
      driverCharacterId: "maya",
      primaryThreadType: "world_institutional_pressure",
      threadMovements: [
        { threadType: "world_institutional_pressure", movement: "setup" },
      ],
    },
    {
      id: "false-route",
      laneId: "maya",
      stageId: "turn",
      relation: "therefore",
      label: "Maya gives false route",
      body: "She tries to control the arrest.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 1,
      characterIds: ["maya", "veer"],
      driverCharacterId: "maya",
      primaryThreadType: "secret_deception",
      threadMovements: [
        { threadType: "secret_deception", movement: "setup" },
      ],
    },
    {
      id: "execution-order",
      laneId: "maya",
      stageId: "turn",
      relation: "but_then",
      label: "Veer orders execution",
      body: "Veer converts protection into danger.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 2,
      characterIds: ["maya", "veer", "arjun"],
      driverCharacterId: "veer",
      primaryThreadType: "danger_survival",
      threadMovements: [
        { threadType: "danger_survival", movement: "advance" },
      ],
    },
    {
      id: "arjun-misreads",
      laneId: "arjun",
      stageId: "fallout",
      relation: "result",
      label: "Arjun sees betrayal",
      body: "He mistakes Maya's protection for betrayal.",
      sourceIds: ["episode-4"],
      grounding: "source",
      order: 3,
      characterIds: ["arjun", "maya"],
      driverCharacterId: "arjun",
      primaryThreadType: "betrayal_trust",
      threadMovements: [
        { threadType: "secret_deception", movement: "payoff" },
        { threadType: "betrayal_trust", movement: "payoff" },
      ],
    },
  ],
  links: [
    {
      id: "pressure-motivates-route",
      type: "motivates",
      fromBeatId: "council-pressure",
      toBeatId: "false-route",
      threadType: null,
      sourceIds: ["episode-4"],
      grounding: "source",
    },
    {
      id: "route-causes-order",
      type: "causes",
      fromBeatId: "false-route",
      toBeatId: "execution-order",
      threadType: null,
      sourceIds: ["episode-4"],
      grounding: "source",
    },
    {
      id: "order-causes-misread",
      type: "causes",
      fromBeatId: "execution-order",
      toBeatId: "arjun-misreads",
      threadType: null,
      sourceIds: ["episode-4"],
      grounding: "inference",
    },
    {
      id: "route-pays-off",
      type: "setup_payoff",
      fromBeatId: "false-route",
      toBeatId: "arjun-misreads",
      threadType: "secret_deception",
      sourceIds: ["episode-4"],
      grounding: "source",
    },
  ],
  spineBeatIds: [
    "council-pressure",
    "false-route",
    "execution-order",
    "arjun-misreads",
  ],
};

const canvas = validateStudioCanvasGeneration(generation, {
  sourceFingerprint: "context-v2",
  sources,
});
assert.equal(canvas.schemaVersion, 3);
assert.deepEqual(canvas.spineBeatIds, generation.spineBeatIds);
assert.equal(canvas.beats.length, 4);
assert.equal(canvas.links.length, 4);
assert.equal(canvas.sources[0].contentVersion, "episode-4-v1");
const wrongPayoff = {
  ...generation,
  links: generation.links.map((link) =>
    link.type === "setup_payoff"
      ? { ...link, toBeatId: "execution-order" }
      : link,
  ),
};
assert.throws(
  () => validateStudioCanvasGeneration(wrongPayoff, { sourceFingerprint: "context-v2", sources }),
  /does not end at a payoff/,
);
const repairedCanvas = validateStudioCanvasGeneration(
  removeInconsistentSetupPayoffLinks(wrongPayoff),
  { sourceFingerprint: "context-v2", sources },
);
assert.equal(repairedCanvas.links.length, 3);
assert.equal(repairedCanvas.links.some((link) => link.type === "setup_payoff"), false);
assert.equal(getStudioCanvasDiagnostics(repairedCanvas).open_setup.has("false-route"), true);
const savedV2 = {
  ...canvas,
  schemaVersion: 2,
  spineBeatIds: undefined,
  beats: canvas.beats.map(({ driverCharacterId: _driver, primaryThreadType: _thread, ...beat }) => {
    void _driver;
    void _thread;
    return beat;
  }),
};
const savedV1 = {
  ...savedV2,
  schemaVersion: 1,
  characters: undefined,
  links: undefined,
  beats: savedV2.beats.map(({ characterIds: _characters, threadMovements: _movements, ...beat }) => {
    void _characters;
    void _movements;
    return beat;
  }),
};
assert.equal(isStudioCanvas(savedV2), true, "saved v2 Canvas metadata remains readable");
assert.equal(isStudioCanvas(savedV1), true, "saved v1 Canvas metadata remains readable");
assert.ok(isStudioCanvas(savedV1));
assert.equal(getCanvasBeatContext("old-message", savedV1, "false-route")?.sourceRefs[0]?.id, "episode-4");

const characterFrequency = getStudioCanvasFrequency(canvas, "characters");
assert.deepEqual(
  characterFrequency.find((row) => row.id === "maya")?.counts,
  [1, 2, 1],
);
const threadFrequency = getStudioCanvasFrequency(canvas, "threads");
assert.deepEqual(
  threadFrequency.find((row) => row.id === "secret_deception")?.counts,
  [0, 1, 1],
);

const focus = getStudioCanvasFocus(canvas, "arjun-misreads");
assert.deepEqual(
  [...focus.causeIds].sort(),
  ["council-pressure", "execution-order", "false-route"],
);
assert.deepEqual([...focus.setupPayoffIds], ["false-route"]);

const diagnostics = getStudioCanvasDiagnostics(canvas);
assert.equal(diagnostics.open_setup.has("council-pressure"), true);
assert.equal(diagnostics.open_setup.has("false-route"), false);
assert.equal(diagnostics.unprepared_payoff.has("arjun-misreads"), true);

const filtered = getStudioCanvasVisibleBeats(
  canvas,
  {
    characterIds: ["arjun"],
    threadTypes: ["betrayal_trust"],
    diagnostic: null,
  },
  "arjun-misreads",
);
assert.deepEqual([...filtered.matchingIds], ["arjun-misreads"]);
assert.equal(filtered.contextIds.has("council-pressure"), true);
assert.equal(filtered.contextIds.has("false-route"), true);
assert.equal(filtered.contextIds.has("execution-order"), true);

const selected = getCanvasBeatContext(
  "assistant-canvas",
  canvas,
  "arjun-misreads",
);
assert.equal(selected?.canvasMessageId, "assistant-canvas");
assert.equal(selected?.laneLabel, "Arjun");
assert.equal(selected?.stageLabel, "Fallout");
assert.equal(selected?.causes.length, 3);
assert.equal(selected?.setupPayoffs[0]?.direction, "setup");
assert.deepEqual(selected?.diagnostics, ["unprepared_payoff"]);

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
      stageId: `episode-${Math.min(index + 1, 8)}`,
    })),
  },
  { sourceFingerprint: "context-v2", sources },
);
assert.equal(episodicCanvas.stages.length, 8);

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
      { sourceFingerprint: "context-v2", sources },
    ),
  /references unselected source/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: generation.beats.map((beat, index) =>
          index === 0 ? { ...beat, characterIds: ["unknown"] } : beat,
        ),
      },
      { sourceFingerprint: "context-v2", sources },
    ),
  /references unknown character/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: generation.beats.map((beat, index) =>
          index === 0
            ? { ...beat, relation: "missing_beat", grounding: "source" }
            : beat,
        ),
      },
      { sourceFingerprint: "context-v2", sources },
    ),
  /must be labeled as an inference/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        links: [
          ...generation.links,
          {
            id: "bad-backward-link",
            type: "causes",
            fromBeatId: "arjun-misreads",
            toBeatId: "council-pressure",
            threadType: null,
            sourceIds: ["episode-4"],
            grounding: "source",
          },
        ],
      },
      { sourceFingerprint: "context-v2", sources },
    ),
  /cannot point backward/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        links: generation.links.map((link) =>
          link.type === "setup_payoff"
            ? { ...link, threadType: "romance_intimacy" }
            : link,
        ),
      },
      { sourceFingerprint: "context-v2", sources },
    ),
  /does not begin at a setup/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      { ...generation, spineBeatIds: ["arjun-misreads", "false-route"] },
      { sourceFingerprint: "context-v3", sources },
    ),
  /story order/,
);

assert.throws(
  () =>
    validateStudioCanvasGeneration(
      {
        ...generation,
        beats: generation.beats.map((beat, index) =>
          index === 0 ? { ...beat, driverCharacterId: "veer" } : beat,
        ),
      },
      { sourceFingerprint: "context-v3", sources },
    ),
  /driver must materially participate/,
);

console.log("AI Studio Canvas v3 contract checks passed.");
