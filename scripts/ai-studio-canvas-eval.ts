import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { getProviderApiKey } from "../src/lib/ai/providers";
import { AI_STUDIO_CANVAS_SYSTEM_PROMPT } from "../src/lib/ai/prompts";
import { renderStudioWriterRequest, type StudioContextSourceSnapshot, type StudioContextState } from "../src/lib/ai/studio-conversation";
import { studioCanvasGenerationSchema, validateStudioCanvasGeneration } from "../src/lib/ai/studio-canvas";

type ModelId = "gemini-3.1-pro-preview" | "gpt-5.2";
type Fixture = {
  id: string;
  request: string;
  sources: Array<{
    id: string;
    title: string;
    type: "document_tab" | "attachment";
    content: string;
  }>;
  truth: string[];
  forbidden: string[];
  audit?: {
    requiredCharacters?: string[];
    requiredThreads?: string[];
    requiredLinkTypes?: string[];
    forbiddenThreadClaims?: string[];
  };
};
type EvalRun = { id: string; modelId: ModelId; fixture: Fixture; prompt: string; promptName: string };

const MODELS: ModelId[] = ["gemini-3.1-pro-preview", "gpt-5.2"];
const FIXTURE_DIR = path.resolve("scripts", "fixtures", "studio-canvas");
const OUTPUT_ROOT = path.resolve(process.env.STUDIO_CANVAS_EVAL_OUTPUT_DIR || ".studio-canvas-eval");

// Visual Architect evaluation prompt v0.2
// Changelog:
// - 2026-12-28: Evaluate material thread movement and causal readability against the v2 contract.
// - 2026-12-24: Add a readability-biased challenger to the source-locked production candidate.
const VISUAL_ARCHITECT_PROMPT = `${AI_STUDIO_CANVAS_SYSTEM_PROMPT}

<visual_architect_eval_v0_2>
Optimize for first-glance comprehension without relaxing the source contract.
Choose lanes that remain meaningful across at least two stages. Prefer 3 to 5 stages and balanced lane density.
Avoid one-card lanes unless the writer explicitly requested that subject. Use but_then beats to make reversals obvious.
Classify a story thread only when the beat materially moves it. Prefer fewer accurate links over a dense speculative graph.
The summary identifies the strongest causal pattern instead of listing the lanes.
</visual_architect_eval_v0_2>`;

function argument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? null : null;
}

async function fixture(name: string): Promise<Fixture> {
  return JSON.parse(await readFile(path.join(FIXTURE_DIR, `${name}.json`), "utf8")) as Fixture;
}

function contextFor(input: Fixture): { state: StudioContextState; sources: StudioContextSourceSnapshot[] } {
  const sources = input.sources.map((source) => ({ ...source, contentVersion: createHash("sha256").update(source.content).digest("hex") }));
  const fingerprint = createHash("sha256").update(JSON.stringify(sources.map(({ id, type, contentVersion }) => ({ id, type, contentVersion })))).digest("hex");
  return { sources, state: { fingerprint, conversationInstructions: "Stay source-grounded. Mark inferred missing bridges instead of inventing events.", conversationInstructionVersion: "eval-v1", conversationInstructionsLocked: true, sources } };
}

async function exactModel(modelId: ModelId) {
  if (modelId.startsWith("gemini-")) {
    const apiKey = await getProviderApiKey("google");
    if (!apiKey) throw new Error("Gemini is not configured; refusing model substitution.");
    return createGoogleGenerativeAI({ apiKey })(modelId);
  }
  const apiKey = await getProviderApiKey("openai");
  if (!apiKey) throw new Error("OpenAI is not configured; refusing model substitution.");
  return createOpenAI({ apiKey })(modelId);
}

async function execute(run: EvalRun) {
  const { state, sources } = contextFor(run.fixture);
  const startedAt = Date.now();
  const result = await generateText({
    model: await exactModel(run.modelId),
    system: run.prompt,
    messages: [{ role: "user", content: renderStudioWriterRequest(run.fixture.request, state) }],
    output: Output.object({ schema: studioCanvasGenerationSchema, name: "studio_causal_canvas" }),
    providerOptions: run.modelId.startsWith("gemini-") ? { google: { thinkingConfig: { thinkingBudget: 10000 } } } : undefined,
  });
  return {
    id: run.id,
    modelId: run.modelId,
    fixtureId: run.fixture.id,
    promptName: run.promptName,
    latencyMs: Date.now() - startedAt,
    finishReason: result.finishReason,
    usage: result.usage,
    truthSheet: {
      expected: run.fixture.truth,
      forbidden: run.fixture.forbidden,
      audit: run.fixture.audit ?? null,
    },
    canvas: validateStudioCanvasGeneration(result.output, { sourceFingerprint: state.fingerprint, sources }),
  };
}

async function main() {
  const round = argument("--round");
  const paid = process.argv.includes("--execute");
  const winner = argument("--winner") as ModelId | null;
  const [causality, relationships, threadMovement, setupPayoff, mixed] =
    await Promise.all([
      fixture("episode-causality"),
      fixture("character-relationships"),
      fixture("thread-movement"),
      fixture("setup-payoff"),
      fixture("mixed-global-context"),
    ]);
  const runs: EvalRun[] = round === "1"
    ? MODELS.flatMap((modelId) =>
        [causality, relationships, threadMovement, setupPayoff].map((item) => ({
          id: `r1-${modelId}-${item.id}`,
          modelId,
          fixture: item,
          prompt: AI_STUDIO_CANVAS_SYSTEM_PROMPT,
          promptName: "scriptwriter-analysis-v2.0",
        })),
      )
    : round === "2" && winner && MODELS.includes(winner)
      ? [
          { id: `r2-${winner}-source-locked`, modelId: winner, fixture: mixed, prompt: AI_STUDIO_CANVAS_SYSTEM_PROMPT, promptName: "scriptwriter-analysis-v2.0" },
          { id: `r2-${winner}-visual-architect`, modelId: winner, fixture: mixed, prompt: VISUAL_ARCHITECT_PROMPT, promptName: "visual-architect-v0.2" },
        ]
      : [];

  if (!paid) {
    console.log(JSON.stringify({ mode: "dry-run", round1Generations: 8, round2Generations: 2, totalApprovedGenerations: 10, models: MODELS, commands: ["npm run eval:studio-canvas -- --round 1 --execute", "npm run eval:studio-canvas -- --round 2 --winner <winner> --execute"] }, null, 2));
    return;
  }
  if (process.env.CONFIRM_PAID_AI_STUDIO_CANVAS_EVAL !== "YES") throw new Error("Set CONFIRM_PAID_AI_STUDIO_CANVAS_EVAL=YES only after current-message paid-evaluation approval.");
  if (!runs.length) throw new Error("Use --round 1, or --round 2 with an exact winner model.");

  const outputDir = path.join(OUTPUT_ROOT, new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-"));
  await mkdir(outputDir, { recursive: true });
  const results = [];
  for (const run of runs) {
    const result = await execute(run);
    results.push(result);
    await writeFile(path.join(outputDir, `${run.id}.json`), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }
  await writeFile(path.join(outputDir, "manifest.json"), `${JSON.stringify({ round, count: results.length, results: results.map(({ id, modelId, fixtureId, promptName, latencyMs }) => ({ id, modelId, fixtureId, promptName, latencyMs })) }, null, 2)}\n`, "utf8");
  console.log(`Saved ${results.length} paid outputs to ${outputDir}`);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
