import assert from "node:assert/strict";

import {
  buildStudioRequestMessages,
  classifyStudioRequestIntent,
  renderStudioContextUpdate,
  requireStudioOutput,
  sameStudioContextSelection,
  sanitizeStudioOutput,
  selectDefaultStudioCanvasTab,
  selectDefaultStudioCanvasTabs,
  shouldCaptureStudioPlotLineage,
  studioContextFingerprintPayload,
  tiptapJsonToStudioText,
  type StudioContextState,
} from "../src/lib/ai/studio-conversation";

const tiptap = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: "Predefined Episodes" }],
    },
    {
      type: "heading",
      attrs: { level: 3 },
      content: [{ type: "text", text: "Episode 1: The Stranger's Vow" }],
    },
    {
      type: "paragraph",
      content: [{ type: "text", text: "Satsuki refuses Shin." }],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Ray stops him. [composed, decisive]" },
              ],
            },
          ],
        },
      ],
    },
  ],
});

assert.equal(
  selectDefaultStudioCanvasTab([
    { type: "characters", content: tiptap },
    { type: "predefined_episodes", content: tiptap },
    { type: "microdrama_plots", content: tiptap },
  ])?.type,
  "microdrama_plots",
  "Canvas must prefer existing generated plots",
);
assert.equal(
  selectDefaultStudioCanvasTab([
    { type: "microdrama_plots", content: null },
    { type: "predefined_episodes", content: tiptap },
  ])?.type,
  "predefined_episodes",
  "Canvas may fall back to generated episodes when plots are empty",
);
assert.equal(
  selectDefaultStudioCanvasTab([{ type: "characters", content: tiptap }]),
  null,
  "Canvas must not silently substitute unrelated document tabs",
);

const emptyPlots = JSON.stringify({ type: "doc", content: [{ type: "heading", content: [{ type: "text", text: "Microdrama Plots" }] }] });
assert.equal(selectDefaultStudioCanvasTab([
  { type: "microdrama_plots", content: emptyPlots },
  { type: "predefined_episodes", content: tiptap },
])?.type, "predefined_episodes", "a newly seeded empty plot tab must not hide saved episodes");
const legacyTabs = [
  { id: "episode-2", type: "episode_plot", sequenceNumber: 2, content: tiptap },
  { id: "episode-1", type: "episode_plot", sequenceNumber: 1, content: tiptap },
];
assert.deepEqual(selectDefaultStudioCanvasTabs(legacyTabs).map((tab) => tab.id), ["episode-1", "episode-2"]);
assert.deepEqual(selectDefaultStudioCanvasTabs([
  { id: "empty", type: "microdrama_plots", content: emptyPlots },
  ...legacyTabs,
]).map((tab) => tab.id), ["episode-1", "episode-2"]);
assert.deepEqual(selectDefaultStudioCanvasTabs([
  { id: "new-plots", type: "microdrama_plots", content: tiptap },
  ...legacyTabs,
]).map((tab) => tab.id), ["new-plots"], "current plots take precedence over legacy copies");
assert.deepEqual(selectDefaultStudioCanvasTabs([
  { id: "old-episode", type: "reference_episode", content: tiptap },
]).map((tab) => tab.id), ["old-episode"]);
assert.equal(shouldCaptureStudioPlotLineage("visualize"), false);
assert.equal(shouldCaptureStudioPlotLineage("explain"), false);
assert.equal(shouldCaptureStudioPlotLineage("transform"), true);

assert.equal(
  tiptapJsonToStudioText(tiptap),
  "Predefined Episodes\nEpisode 1: The Stranger's Vow\nSatsuki refuses Shin.\n- Ray stops him. [composed, decisive]",
);
assert.ok(!tiptapJsonToStudioText(tiptap).includes("[H3]"));
assert.ok(!tiptapJsonToStudioText(tiptap).includes("[P]"));
assert.equal(tiptapJsonToStudioText(JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "First" }, { type: "hardBreak" }, { type: "text", text: "Second" }] }] })), "First\nSecond");

const contextState: StudioContextState = {
  fingerprint: "context-v1",
  conversationInstructions: "Follow the writer's latest instruction.",
  conversationInstructionVersion: "instruction-v1",
  conversationInstructionsLocked: false,
  sources: [{
    id: "predefined-tab",
    title: "Predefined Episodes",
    type: "document_tab",
    sourceKind: "predefined_episodes",
    contentVersion: "source-v1",
    content: "OLD VERSION: Ray checks Satsuki's wrist and asks her to marry him by noon.",
  }],
};

const predefinedUpdate = renderStudioContextUpdate(contextState);
assert.match(predefinedUpdate, /<artifact_contract kind="predefined_episode">/);
assert.match(predefinedUpdate, /Narrative Day/);
assert.match(predefinedUpdate, /Appearance Requirement/);
assert.match(predefinedUpdate, /Continuity Fact/);
assert.match(predefinedUpdate, /Appearance Effect/);
assert.match(predefinedUpdate, /Group Requirement/);
assert.match(renderStudioContextUpdate({ ...contextState, sources: contextState.sources.map((source) => ({ ...source, sourceKind: "reference_episode" })) }), /<artifact_contract kind="predefined_episode">/);

const nonPredefinedUpdate = renderStudioContextUpdate({
  ...contextState,
  sources: contextState.sources.map((source) => ({ ...source, sourceKind: "characters" })),
});
assert.ok(!nonPredefinedUpdate.includes("<artifact_contract"));

const revisedEpisode = `SEQ 2 — CITY MARRIAGE REGISTRY STEPS
SATSUKI: "Let me go!" [panicked, furious]
SHIN: "Who's going to marry you anyway, you bitch?"

SEQ 3 — CITY MARRIAGE REGISTRY STEPS
RAY: "I'll marry her." [composed, decisive]
Satsuki stares at him in absolute shock.`;

const requestMessages = buildStudioRequestMessages([
  {
    role: "user",
    content: "Change the end of sequence 2 and all of sequence 3.",
    contextState,
  },
  { role: "assistant", content: revisedEpisode },
  { role: "user", content: "Remove the [P], [H3], and [UL] formatting tags." },
]);

assert.equal(requestMessages.length, 3);
assert.equal(
  requestMessages.filter((message) => message.content.includes("OLD VERSION"))
    .length,
  1,
  "unchanged source text must appear only at the turn that introduced it",
);
assert.ok(
  requestMessages[1].content.includes("I'll marry her."),
  "the revised assistant draft must remain in ordered history",
);
assert.ok(
  !requestMessages[2].content.includes("OLD VERSION"),
  "a formatting follow-up must not receive a fresh old source snapshot",
);
assert.match(
  requestMessages[2].content,
  /<writer_request>[\s\S]*Remove the \[P\]/,
);

assert.equal(
  classifyStudioRequestIntent("Why did you revert to the original text?"),
  "explain",
);
assert.equal(
  classifyStudioRequestIntent("Explain the problem and rewrite sequence 3."),
  "transform",
);
assert.equal(
  classifyStudioRequestIntent("Remove the formatting tags."),
  "transform",
);
assert.equal(
  classifyStudioRequestIntent("Show this episode in canvas view."),
  "visualize",
);
assert.equal(
  classifyStudioRequestIntent(
    "Create a canvas for these character relationships.",
  ),
  "visualize",
);
assert.equal(
  classifyStudioRequestIntent("Visualize this story as causal lanes."),
  "visualize",
);
assert.equal(
  classifyStudioRequestIntent("Open view mode for these plot threads."),
  "visualize",
);
assert.equal(classifyStudioRequestIntent("crewt a canvas"), "visualize");
assert.equal(classifyStudioRequestIntent("canvas"), "visualize");
assert.equal(classifyStudioRequestIntent("What is canvas view?"), "general");
assert.equal(
  classifyStudioRequestIntent("Do not use canvas view. Rewrite the ending."),
  "transform",
);
assert.equal(
  classifyStudioRequestIntent("The painter stretches canvas in episode 2."),
  "general",
);
assert.equal(
  classifyStudioRequestIntent("Create an HTML5 canvas."),
  "transform",
);
assert.throws(
  () => requireStudioOutput("  \n"),
  /received no text from the AI provider/,
  "provider failures that collapse to an empty text stream must surface as a visible Studio error",
);

const taggedRevision = `[H3] Episode 1: The Stranger's Vow
[P] SEQ 2 — CITY MARRIAGE REGISTRY STEPS
[UL] SATSUKI: "Let me go!" [panicked, furious]
[P] RAY: "I'll marry her." [composed, decisive]

\`\`\`
[P] literal tag example
\`\`\``;
const sanitized = sanitizeStudioOutput(taggedRevision);
assert.ok(!sanitized.includes("[H3] Episode"));
assert.ok(!sanitized.includes("[UL] SATSUKI"));
assert.ok(
  sanitized.includes("[panicked, furious]"),
  "story-performance annotations must survive tag cleanup",
);
assert.ok(
  sanitized.includes("[composed, decisive]"),
  "story-performance annotations must survive tag cleanup",
);
assert.ok(
  sanitized.includes("[P] literal tag example"),
  "literal examples inside code fences must survive cleanup",
);

const emptyUpdate = renderStudioContextUpdate({
  ...contextState,
  fingerprint: "context-empty",
  conversationInstructions: "",
  conversationInstructionVersion: null,
  sources: [],
});
assert.ok(emptyUpdate.includes('replaces_prior_context="true"'));
assert.ok(emptyUpdate.includes('<selected_context empty="true" />'));

const fingerprintA = studioContextFingerprintPayload({
  conversationInstructionVersion: null,
  conversationInstructionsLocked: false,
  sources: [
    { id: "b", type: "attachment", contentVersion: "2" },
    { id: "a", type: "document_tab", contentVersion: "1" },
  ],
});
const fingerprintB = studioContextFingerprintPayload({
  conversationInstructionVersion: null,
  conversationInstructionsLocked: false,
  sources: [
    { id: "a", type: "document_tab", contentVersion: "1" },
    { id: "b", type: "attachment", contentVersion: "2" },
  ],
});
assert.equal(fingerprintA, fingerprintB, "context fingerprints must not depend on selection order");
assert.notEqual(
  fingerprintA,
  studioContextFingerprintPayload({
    conversationInstructionVersion: null,
    conversationInstructionsLocked: false,
    sources: [
      { id: "a", type: "document_tab", sourceKind: "predefined_episodes", contentVersion: "1" },
      { id: "b", type: "attachment", contentVersion: "2" },
    ],
  }),
  "the selected tab kind must participate in the context fingerprint"
);

assert.equal(
  sameStudioContextSelection(
    {
      conversationInstructionVersion: "instructions",
      conversationInstructionsLocked: false,
      sources: [{ id: "predefined-tab", type: "document_tab" }],
    },
    {
      conversationInstructionVersion: "instructions",
      conversationInstructionsLocked: false,
      sources: [{ id: "predefined-tab", type: "document_tab" }],
    },
  ),
  true,
  "legacy receipts must be matched by active source identity because their tagged-content hashes are incompatible with plain-text hashes",
);

console.log("AI Studio conversation behavior checks passed.");
