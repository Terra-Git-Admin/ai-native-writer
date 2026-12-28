import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateText } from "ai";
import { getAIModel } from "../src/lib/ai/providers";
import {
  PREDEFINED_LAB_DRAFT_PROMPT,
  PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
} from "../src/lib/ai/prompts";
import {
  buildPredefinedLabContext,
} from "../src/lib/ai/predefined-lab-runtime";
import {
  normalizeNarrativeDayAgainstEvidence,
  normalizePredefinedLabReadableOutput,
  productionFactLines,
  validateNewPredefinedDraft,
} from "../src/lib/ai/predefined-lab-enhancement-validation";
import { tiptapJsonToStudioText } from "../src/lib/ai/studio-conversation";
import { resolveProductionFactsForExport } from "../src/lib/export/production-facts-repair";
import {
  filterTiptapEpisodesByRange,
  parsePredefinedProductionFacts,
} from "../src/lib/export/tiptap-parser";

interface SourceRow {
  documentId: string;
  documentTitle: string;
  type: "microdrama_plots" | "predefined_episodes";
  content: string | null;
}

interface InputPayload {
  rows: SourceRow[];
}

const allCases = [
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 1 },
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 2 },
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 3 },
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 4 },
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 5 },
  { documentId: "uRZ0GefzCFH-", label: "Spill", episodeNumber: 6 },
  { documentId: "hjN9JA95H_1M", label: "Maid of Honor", episodeNumber: 1 },
  { documentId: "hjN9JA95H_1M", label: "Maid of Honor", episodeNumber: 2 },
  { documentId: "hjN9JA95H_1M", label: "Maid of Honor", episodeNumber: 3 },
  { documentId: "hjN9JA95H_1M", label: "Maid of Honor", episodeNumber: 4 },
] as const;
const requestedCases = new Set((process.env.PRODUCTION_FACTS_CASES ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean));
const cases = allCases.filter((testCase) => !requestedCases.size
  || requestedCases.has(`${testCase.documentId}:${testCase.episodeNumber}`));

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { value += chunk; });
    process.stdin.on("end", () => resolve(value));
    process.stdin.on("error", reject);
  });
}

function episodeSections(text: string): Map<number, string> {
  const result = new Map<number, string>();
  let number: number | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (number !== null) result.set(number, lines.join("\n").trim());
  };
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^Episode\s+(\d+)(?:\s*[:\u2013\u2014-]|$)/i);
    if (match) {
      flush();
      number = Number(match[1]);
      lines = [line];
    } else if (number !== null) {
      lines.push(line);
    }
  }
  flush();
  return result;
}

function scriptToTiptap(script: string): string {
  return JSON.stringify({
    type: "doc",
    content: script.split(/\r?\n/).filter((line) => line.trim()).map((line) => (
      /^Episode\s+\d+/i.test(line.trim())
        ? { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: line.trim() }] }
        : { type: "paragraph", content: [{ type: "text", text: line.trim() }] }
    )),
  });
}

function mergeTiptap(documents: string[]): string {
  return JSON.stringify({
    type: "doc",
    content: documents.flatMap((document) => JSON.parse(document).content ?? []),
  });
}

function markerCounts(script: string): Record<string, number> {
  const names = ["Narrative Day", "Appearance Requirement", "Continuity Fact", "Appearance Effect", "Group Requirement"];
  const lines = productionFactLines(script);
  return Object.fromEntries(names.map((name) => [name, lines.filter((line) => line.startsWith(`(${name}:`)).length]));
}

async function modelText(system: string, prompt: string): Promise<string> {
  const result = await generateText({
    model: await getAIModel("gemini-3.1-pro-preview", true),
    system,
    prompt,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: "high" } } },
  });
  if (!result.text.trim()) throw new Error("Gemini returned no text.");
  return result.text.trim();
}

async function main() {
  const rawInput = await readStdin();
  const payload = JSON.parse(rawInput.startsWith("BASE64:")
    ? Buffer.from(rawInput.slice("BASE64:".length).trim(), "base64").toString("utf8")
    : rawInput) as InputPayload;
  const generated: Array<{
    documentId: string;
    label: string;
    episodeNumber: number;
    script: string;
    contentJson: string;
    validation: ReturnType<typeof validateNewPredefinedDraft>;
    markers: Record<string, number>;
    hash: string;
    finisherAttempts: number;
    rawMarkerLines: string[];
  }> = [];
  const checkpointDir = process.env.PRODUCTION_FACTS_CHECKPOINT_DIR?.trim() || null;
  if (checkpointDir) mkdirSync(checkpointDir, { recursive: true });

  for (const testCase of cases) {
    const checkpointPath = checkpointDir
      ? join(checkpointDir, `${testCase.documentId.replace(/[^a-z0-9_-]/gi, "_")}-e${testCase.episodeNumber}.json`)
      : null;
    if (checkpointPath && existsSync(checkpointPath)) {
      const checkpoint = JSON.parse(readFileSync(checkpointPath, "utf8")) as (typeof generated)[number];
      const rows = payload.rows.filter((row) => row.documentId === testCase.documentId);
      const plotRow = rows.find((row) => row.type === "microdrama_plots");
      const target = plotRow?.content
        ? episodeSections(tiptapJsonToStudioText(plotRow.content)).get(testCase.episodeNumber)
        : null;
      const rawNarrativeDay = checkpoint.rawMarkerLines.find((line) => line.startsWith("(Narrative Day:"));
      const priorContext = generated
        .filter((item) => item.documentId === testCase.documentId && item.episodeNumber < testCase.episodeNumber)
        .sort((left, right) => left.episodeNumber - right.episodeNumber)
        .slice(-3)
        .map((item) => item.script)
        .join("\n\n");
      if (target && rawNarrativeDay) {
        checkpoint.script = normalizeNarrativeDayAgainstEvidence(
          checkpoint.script.replace(/^\s*\(Narrative Day:[^\n]+\)/m, rawNarrativeDay),
          target,
          priorContext
        );
        checkpoint.contentJson = scriptToTiptap(checkpoint.script);
        checkpoint.validation = validateNewPredefinedDraft(checkpoint.script);
        checkpoint.markers = markerCounts(checkpoint.script);
        checkpoint.hash = createHash("sha256").update(checkpoint.script).digest("hex").slice(0, 12);
        writeFileSync(checkpointPath, JSON.stringify(checkpoint, null, 2), "utf8");
      }
      generated.push(checkpoint);
      process.stderr.write(`[generation-checkpoint] resumed ${checkpoint.label} E${checkpoint.episodeNumber}\n`);
      continue;
    }
    process.stderr.write(`[generation-checkpoint] starting ${testCase.label} E${testCase.episodeNumber}\n`);
    const rows = payload.rows.filter((row) => row.documentId === testCase.documentId);
    const plotRow = rows.find((row) => row.type === "microdrama_plots");
    const predefinedRow = rows.find((row) => row.type === "predefined_episodes");
    if (!plotRow?.content || !predefinedRow?.content) throw new Error(`Missing source tabs for ${testCase.label}.`);
    const plots = episodeSections(tiptapJsonToStudioText(plotRow.content));
    const target = plots.get(testCase.episodeNumber);
    if (!target) throw new Error(`Missing ${testCase.label} Episode ${testCase.episodeNumber} plot.`);
    const selectedPredefs = generated
      .filter((item) => item.documentId === testCase.documentId && item.episodeNumber < testCase.episodeNumber)
      .sort((left, right) => right.episodeNumber - left.episodeNumber)
      .slice(0, 3)
      .reverse()
      .map((item) => ({ content: item.script }));
    const guidance = "Write a source-faithful complete episode. Record only production facts explicitly supported by the target plot or selected continuity. Do not invent a marker fact.";
    const draftContext = buildPredefinedLabContext({
      mode: "predef_lab_draft",
      selectedPredefs,
      savedPlotText: target,
      guidanceText: guidance,
      turnInstruction: "Write the complete episode and obey the production-fact contract.",
      beatPlan: target,
      dialogueDesign: "Dramatize only source-supported exchanges and do not add story facts.",
      draft: "",
    });
    const draft = normalizePredefinedLabReadableOutput(await modelText(PREDEFINED_LAB_DRAFT_PROMPT, draftContext));
    const finalAuthority = `### Effective Target Episode\n${target}\n\n### Generation Instruction\n${guidance}`;
    let rawRepaired = normalizePredefinedLabReadableOutput(await modelText(
        PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
        `${draftContext}\n\n## Newly Generated Draft To Audit And Repair\n${draft}\n\n## Final Source Authority Recheck\n${finalAuthority}`
      ));
    let repaired = normalizeNarrativeDayAgainstEvidence(rawRepaired, target, draftContext);
    let validation = validateNewPredefinedDraft(repaired);
    let finisherAttempts = 1;
    if (!validation.ok) {
      rawRepaired = normalizePredefinedLabReadableOutput(await modelText(
          PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
          `${draftContext}\n\n## Newly Generated Draft To Audit And Repair\n${repaired}\n\n## Required Correction\nThe previous pass failed these output-contract checks:\n- ${validation.errors.join("\n- ")}\n\nRegenerate the complete episode. Preserve all source-supported facts and optional production markers, but place the opening Narrative Day marker as the final non-empty line before the first sequence.\n\n## Final Source Authority Recheck\n${finalAuthority}`
        ));
      repaired = normalizeNarrativeDayAgainstEvidence(rawRepaired, target, draftContext);
      validation = validateNewPredefinedDraft(repaired);
      finisherAttempts = 2;
    }
    const completed = {
      documentId: testCase.documentId,
      label: testCase.label,
      episodeNumber: testCase.episodeNumber,
      script: repaired,
      contentJson: scriptToTiptap(repaired),
      validation,
      markers: markerCounts(repaired),
      hash: createHash("sha256").update(repaired).digest("hex").slice(0, 12),
      finisherAttempts,
      rawMarkerLines: productionFactLines(rawRepaired),
    };
    generated.push(completed);
    if (checkpointPath) writeFileSync(checkpointPath, JSON.stringify(completed, null, 2), "utf8");
    process.stderr.write(`[generation-checkpoint] completed ${testCase.label} E${testCase.episodeNumber}\n`);
  }

  const generatedSummary = generated.map(({ label, episodeNumber, validation, markers, hash, script, finisherAttempts, rawMarkerLines }) => ({
    label,
    episodeNumber,
    validation,
    markers,
    hash,
    finisherAttempts,
    rawMarkerLines,
    markerLines: productionFactLines(script),
  }));
  if (process.env.PRODUCTION_FACTS_GENERATION_ONLY === "true") {
    process.stdout.write(JSON.stringify({ generated: generatedSummary }, null, 2));
    return;
  }

  const factsByEpisode = (episodes: Awaited<ReturnType<typeof resolveProductionFactsForExport>>) => Object.fromEntries(episodes.map((episode) => [
    episode.episodeNumber,
    episode.sequences.map((sequence) => ({
      sequenceNumber: sequence.sequenceNumber,
      narrativeDay: sequence.narrativeDay,
      eventTypes: sequence.events.map((event) => event.type),
    })),
  ]));

  const exportChecks = [];
  const skipAnalyzer = process.env.PRODUCTION_FACTS_SKIP_ANALYZER === "true";
  const disabledAnalyzer = async () => { throw new Error("intentional deterministic export verification"); };
  for (const documentId of [...new Set(cases.map((item) => item.documentId))]) {
    const documentCases = cases.filter((item) => item.documentId === documentId);
    const generatedDocument = mergeTiptap(generated.filter((item) => item.documentId === documentId).map((item) => item.contentJson));
    const rows = payload.rows.filter((row) => row.documentId === documentId);
    const plots = rows.find((row) => row.type === "microdrama_plots")?.content ?? null;
    const savedPredefined = rows.find((row) => row.type === "predefined_episodes")?.content ?? null;
    const parsed = parsePredefinedProductionFacts(generatedDocument);
    const repaired = await resolveProductionFactsForExport({
      predefinedContentJson: generatedDocument,
      plotContentJson: plots,
      enabled: true,
      analyzer: skipAnalyzer ? disabledAnalyzer : undefined,
    });
    const providerFailure = await resolveProductionFactsForExport({
      predefinedContentJson: generatedDocument,
      plotContentJson: plots,
      enabled: true,
      analyzer: async () => { throw new Error("intentional smoke-test provider failure"); },
    });
    const lastTwo = documentCases.map((item) => item.episodeNumber).sort((left, right) => left - right).slice(-2);
    const rangeExport = await resolveProductionFactsForExport({
      predefinedContentJson: generatedDocument,
      plotContentJson: plots,
      enabled: true,
      episodeNumbers: lastTwo,
      analyzer: async () => { throw new Error("intentional range smoke-test provider failure"); },
    });
    const from = Math.min(...documentCases.map((item) => item.episodeNumber));
    const to = Math.max(...documentCases.map((item) => item.episodeNumber));
    const savedRange = filterTiptapEpisodesByRange(savedPredefined, { from, to });
    const plotRange = filterTiptapEpisodesByRange(plots, { from, to });
    const backfillPreview = await resolveProductionFactsForExport({
      predefinedContentJson: savedRange,
      plotContentJson: plotRange,
      enabled: true,
      analyzer: skipAnalyzer ? disabledAnalyzer : undefined,
    });
    exportChecks.push({
      documentId,
      label: documentCases[0]?.label,
      parsedBeforeRepair: factsByEpisode(parsed),
      exportAfterEvidenceRepair: factsByEpisode(repaired),
      exportAfterProviderFailure: factsByEpisode(providerFailure),
      rangeEpisodes: lastTwo,
      rangeExportAfterProviderFailure: factsByEpisode(rangeExport),
      currentSavedBackfillPreview: factsByEpisode(backfillPreview),
    });
  }

  process.stdout.write(JSON.stringify({
    generated: generatedSummary,
    exportChecks,
    sourceContentMutated: false,
  }, null, 2));
}

void main();
