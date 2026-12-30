import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import { AI_STUDIO_CANVAS_SYSTEM_PROMPT } from "../src/lib/ai/prompts";
import {
  removeInconsistentSetupPayoffLinks,
  studioCanvasGenerationSchema,
  validateStudioCanvasGeneration,
} from "../src/lib/ai/studio-canvas";
import {
  renderStudioWriterRequest,
  selectDefaultStudioCanvasTabs,
  studioContextFingerprintPayload,
  tiptapJsonToStudioText,
  type StudioContextSourceSnapshot,
} from "../src/lib/ai/studio-conversation";

type Copy = {
  id: string;
  title: string;
  tabs: Array<{
    id: string;
    title: string;
    type: string;
    content: string | null;
    sequence_number: number | null;
  }>;
};

async function main() {
const root = process.argv[2];
if (!root) throw new Error("Pass the absolute local sample directory.");
if (process.env.CONFIRM_PAID_AI_STUDIO_CANVAS_EVAL !== "YES") {
  throw new Error("Paid generation requires current-message approval and CONFIRM_PAID_AI_STUDIO_CANVAS_EVAL=YES.");
}
const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
if (!apiKey) throw new Error("A local Gemini provider key is not configured.");
const modelId = "gemini-3.1-pro-preview";
const model = createGoogleGenerativeAI({ apiKey })(modelId);
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8")) as Array<{ id: string; title: string }>;
const results = [];

for (const item of manifest) {
  const copy = JSON.parse(await readFile(path.join(root, "copies", `${item.id}.json`), "utf8")) as Copy;
  const tabs = selectDefaultStudioCanvasTabs(copy.tabs.map((tab) => ({
    ...tab,
    sequenceNumber: tab.sequence_number,
  })));
  const sources: StudioContextSourceSnapshot[] = tabs.map((tab) => {
    const content = tiptapJsonToStudioText(tab.content).trim();
    return {
      id: tab.id,
      title: tab.title,
      type: "document_tab",
      sourceKind: tab.type,
      content,
      contentVersion: createHash("sha256").update(content).digest("hex"),
    };
  });
  if (!sources.length) {
    results.push({ id: copy.id, title: copy.title, status: "no_default_story_tab" });
    continue;
  }
  const fingerprint = createHash("sha256").update(studioContextFingerprintPayload({
    conversationInstructionVersion: null,
    conversationInstructionsLocked: false,
    sources,
  })).digest("hex");
  const request = renderStudioWriterRequest("Map the story in a Canvas.", {
    fingerprint,
    conversationInstructions: "",
    conversationInstructionVersion: null,
    conversationInstructionsLocked: false,
    sources,
  });
  const startedAt = Date.now();
  try {
    const response = await generateText({
      model,
      system: AI_STUDIO_CANVAS_SYSTEM_PROMPT,
      messages: [{ role: "user", content: request }],
      output: Output.object({ schema: studioCanvasGenerationSchema, name: "studio_story_analysis_canvas" }),
      providerOptions: { google: { thinkingConfig: { thinkingBudget: 10000 } } },
    });
    const original = response.output;
    const repaired = removeInconsistentSetupPayoffLinks(original);
    const canvas = validateStudioCanvasGeneration(repaired, { sourceFingerprint: fingerprint, sources });
    const omittedLinks = original.links.length - repaired.links.length;
    await writeFile(path.join(root, `${copy.id}-canvas.json`), `${JSON.stringify({ original, canvas }, null, 2)}\n`, "utf8");
    const result = {
      id: copy.id, title: copy.title, status: "passed", sourceKind: sources[0].sourceKind,
      sourceCharacters: sources.reduce((total, source) => total + source.content.length, 0),
      beats: canvas.beats.length, links: canvas.links.length, omittedLinks,
      usage: response.usage, latencyMs: Date.now() - startedAt,
    };
    results.push(result);
    console.log(`${copy.id}: passed; ${result.beats} beats; ${omittedLinks} inconsistent links omitted`);
  } catch (error) {
    const result = { id: copy.id, title: copy.title, status: "failed", error: error instanceof Error ? error.message : String(error) };
    results.push(result);
    console.log(`${copy.id}: failed; ${result.error}`);
    if (/API key|authentication|permission|quota|billing/i.test(result.error)) break;
  }
  await writeFile(path.join(root, "results.json"), `${JSON.stringify({ modelId, results }, null, 2)}\n`, "utf8");
}

await writeFile(path.join(root, "results.json"), `${JSON.stringify({ modelId, results }, null, 2)}\n`, "utf8");
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
