import { streamText } from "ai";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import {
  aiJobs,
  documentVersions,
  documents,
  predefinedBulkRunItems,
  predefinedBulkRuns,
  prompts,
  tabs,
} from "@/lib/db/schema";
import { getAIModel } from "@/lib/ai/providers";
import {
  PREDEFINED_LAB_BEATS_PROMPT,
  PREDEFINED_LAB_DIALOGUE_DESIGN_PROMPT,
  PREDEFINED_LAB_DIALOGUE_PASS_PROMPT,
  PREDEFINED_LAB_DRAFT_PROMPT,
  PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
  PREDEFINED_LAB_ITERATE_PROMPT,
  PREDEFINED_LAB_VISUAL_PASS_PROMPT,
} from "@/lib/ai/prompts";
import {
  getActivePredefinedLabDialogueGuide,
  getActivePredefinedLabDialogueReferencePack,
} from "@/lib/ai/predefined-lab-dialogue-guide";
import {
  DEFAULT_DIALOGUE_DESIGN_INSTRUCTION,
  buildPredefinedLabContext,
  buildPredefinedPromptBoxValue,
} from "@/lib/ai/predefined-lab-runtime";
import { composePromptForOrientation } from "@/lib/ai/content-profile";
import { parseDocumentOrientation } from "@/lib/document-orientation";
import {
  capturePredefinedTiptapSnapshots,
  captureTextSnapshot,
  createOrReuseGenerationRun,
} from "@/lib/lineage/content-lineage";
import { logEvent, warnTrace } from "@/lib/saveTrace";
import { buildBulkPreview, parseEpisodeSections, type BulkPreview } from "@/lib/predefined-bulk/catalog";
import {
  intentionCoverageWarnings,
  normalizeNarrativeDayAgainstEvidence,
  normalizePredefinedLabReadableOutput,
  p1AnnotationCoverage,
  validateDialogueEnhancement,
  validateNewPredefinedDraft,
  validateVisualEnhancement,
} from "@/lib/ai/predefined-lab-enhancement-validation";
import {
  buildFeedbackItemCopies,
  inferFeedbackTargets,
  type FeedbackTargetInference,
} from "@/lib/predefined-bulk/feedback-targeting";

type BulkRun = typeof predefinedBulkRuns.$inferSelect;
type BulkItem = typeof predefinedBulkRunItems.$inferSelect;

type GenerationMode = "predef_lab_beats" | "predef_lab_dialogue_design" | "predef_lab_draft" | "predef_lab_iterate" | "predef_lab_intention_repair";
type EnhancementMode = "predef_lab_dialogue_pass" | "predef_lab_visual_pass";

const FALLBACK_PROMPTS: Record<GenerationMode | EnhancementMode, string> = {
  predef_lab_beats: PREDEFINED_LAB_BEATS_PROMPT,
  predef_lab_dialogue_design: PREDEFINED_LAB_DIALOGUE_DESIGN_PROMPT,
  predef_lab_draft: PREDEFINED_LAB_DRAFT_PROMPT,
  predef_lab_iterate: PREDEFINED_LAB_ITERATE_PROMPT,
  predef_lab_intention_repair: PREDEFINED_LAB_INTENTION_REPAIR_PROMPT,
  predef_lab_dialogue_pass: PREDEFINED_LAB_DIALOGUE_PASS_PROMPT,
  predef_lab_visual_pass: PREDEFINED_LAB_VISUAL_PASS_PROMPT,
};

const workersGlobal = globalThis as unknown as {
  __predefinedBulkWorkers?: Map<string, AbortController>;
};
const activeWorkers = (workersGlobal.__predefinedBulkWorkers ??= new Map());
type StageGeneratorInput = {
  mode: GenerationMode;
  modelId: string;
  orientation: ReturnType<typeof parseDocumentOrientation>;
  context: string;
  signal: AbortSignal;
};
let testStageGenerator: ((input: StageGeneratorInput) => Promise<string>) | null = null;

export function setPredefinedBulkStageGeneratorForTests(
  generator: ((input: StageGeneratorInput) => Promise<string>) | null
) {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("The bulk stage generator override is available only in tests.");
  }
  testStageGenerator = generator;
}

export class PredefinedBulkError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
    this.name = "PredefinedBulkError";
  }
}

async function loadDocumentTabs(documentId: string) {
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, documentId) });
  if (!doc) throw new PredefinedBulkError("DOCUMENT_NOT_FOUND", "Document not found.", 404);
  const rows = await db.query.tabs.findMany({ where: eq(tabs.documentId, documentId) });
  const plotTab = rows.find((tab) => tab.type === "microdrama_plots");
  const predefinedTab = rows.find((tab) => tab.type === "predefined_episodes");
  if (!plotTab || !predefinedTab) {
    throw new PredefinedBulkError("CANONICAL_TAB_MISSING", "Microdrama Plots or Predefined Episodes is unavailable.", 409);
  }
  return { doc, plotTab, predefinedTab };
}

export async function getPredefinedBulkPreview(documentId: string): Promise<{
  preview: BulkPreview;
  plotTabId: string;
  predefinedTabId: string;
}> {
  const { plotTab, predefinedTab } = await loadDocumentTabs(documentId);
  return {
    preview: buildBulkPreview(plotTab.content, predefinedTab.content),
    plotTabId: plotTab.id,
    predefinedTabId: predefinedTab.id,
  };
}

function parseConfirmedTargets(value: string | null): number[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((episode): episode is number => typeof episode === "number" && Number.isInteger(episode))
      : [];
  } catch {
    return [];
  }
}

function publicRun(run: BulkRun, items: BulkItem[]) {
  return {
    id: run.id,
    runKind: run.runKind,
    workflowVersion: run.workflowVersion,
    sourceRunId: run.sourceRunId,
    feedbackText: run.feedbackText,
    confirmedEpisodeTargets: parseConfirmedTargets(run.confirmedEpisodeTargets),
    documentId: run.documentId,
    status: run.status,
    modelId: run.modelId,
    totalItems: run.totalItems,
    completedItems: run.completedItems,
    skippedItems: run.skippedItems,
    currentEpisode: run.currentEpisode,
    failureReason: run.failureReason,
    approvedAt: run.approvedAt,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    updatedAt: run.updatedAt,
    items: items.map((item) => ({
      id: item.id,
      episodeNumber: item.episodeNumber,
      episodeTitle: item.episodeTitle,
      positionIndex: item.positionIndex,
      status: item.status,
      currentStage: item.currentStage,
      attemptCount: item.attemptCount,
      failureReason: item.failureReason,
      savedSectionUid: item.savedSectionUid,
      draftText: item.draftOutput,
      revisionStatus: item.revisionStatus,
      completedAt: item.completedAt,
    })),
  };
}

export async function getPredefinedBulkRun(documentId: string, runId: string) {
  const run = await db.query.predefinedBulkRuns.findFirst({
    where: and(eq(predefinedBulkRuns.id, runId), eq(predefinedBulkRuns.documentId, documentId)),
  });
  if (!run) throw new PredefinedBulkError("RUN_NOT_FOUND", "Bulk run not found.", 404);
  const items = await db.query.predefinedBulkRunItems.findMany({
    where: eq(predefinedBulkRunItems.runId, run.id),
    orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  return publicRun(run, items);
}

export async function getLatestPredefinedBulkRun(documentId: string) {
  const run = await db.query.predefinedBulkRuns.findFirst({
    where: eq(predefinedBulkRuns.documentId, documentId),
    orderBy: [desc(predefinedBulkRuns.createdAt)],
  });
  return run ? getPredefinedBulkRun(documentId, run.id) : null;
}

export async function createPredefinedBulkRun(input: {
  documentId: string;
  userId: string;
  modelId: string;
  thinking: boolean;
  planHash: string;
}) {
  const { doc, plotTab, predefinedTab } = await loadDocumentTabs(input.documentId);
  if (doc.ownerId !== input.userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  const preview = buildBulkPreview(plotTab.content, predefinedTab.content);
  if (preview.planHash !== input.planHash) {
    throw new PredefinedBulkError("PREVIEW_STALE", "Plots or predefined episodes changed. Review the updated bulk plan.", 409);
  }
  if (preview.issues.length) throw new PredefinedBulkError("INVALID_SOURCE", preview.issues.join(" "), 422);
  if (!preview.eligible.length) throw new PredefinedBulkError("NOTHING_TO_GENERATE", "All written plots already have predefined episodes.", 409);

  const [activeRun, activeJob] = await Promise.all([
    db.query.predefinedBulkRuns.findFirst({
      where: and(
        eq(predefinedBulkRuns.documentId, input.documentId),
        inArray(predefinedBulkRuns.status, ["pending", "running", "paused"])
      ),
    }),
    db.query.aiJobs.findFirst({
      where: and(eq(aiJobs.documentId, input.documentId), inArray(aiJobs.status, ["pending", "running"])),
    }),
  ]);
  if (activeRun) throw new PredefinedBulkError("RUN_ACTIVE", "A bulk run is already active for this document.", 409);
  if (activeJob) throw new PredefinedBulkError("AI_BUSY", "Another document generation is already running.", 409);

  const runId = `pbulk_${nanoid(12)}`;
  const now = new Date();
  db.transaction((tx) => {
    tx.insert(predefinedBulkRuns).values({
      id: runId,
      runKind: "generate",
      workflowVersion: 2,
      sourceRunId: null,
      documentId: input.documentId,
      plotTabId: plotTab.id,
      predefinedTabId: predefinedTab.id,
      status: "pending",
      modelId: input.modelId,
      thinking: input.thinking,
      planHash: preview.planHash,
      totalItems: preview.eligible.length,
      completedItems: 0,
      skippedItems: 0,
      createdBy: input.userId,
      createdAt: now,
      updatedAt: now,
    }).run();
    tx.insert(predefinedBulkRunItems).values(
      preview.eligible.map((episode, index) => ({
        id: `pbi_${nanoid(12)}`,
        runId,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
        positionIndex: index,
        plotSectionUid: episode.sectionUid,
        plotText: episode.content,
        plotHash: episode.hash,
        promptText: buildPredefinedPromptBoxValue(parseDocumentOrientation(doc.orientation)),
        status: "pending" as const,
        currentStage: "pending" as const,
        attemptCount: 0,
        createdAt: now,
        updatedAt: now,
      }))
    ).run();
  });
  startPredefinedBulkRun(runId);
  return getPredefinedBulkRun(input.documentId, runId);
}

function episodeSectionToDraft(section: ReturnType<typeof parseEpisodeSections>[number]): string {
  const body = section.content
    .split(/\r?\n/)
    .filter((line) => !/^\[H\d\]/.test(line))
    .map((line) => line.replace(/^\[(?:P|UL|OL)\]\s*/, ""))
    .join("\n")
    .trim();
  return `Episode ${section.episodeNumber}\n\n${body}`;
}

function normalizeDraftText(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join("\n");
}

function stagedDraftContext(item: Pick<BulkItem, "episodeTitle" | "draftOutput">) {
  return {
    content: `[H3] ${item.episodeTitle}\n${item.draftOutput?.trim() ?? ""}`.trim(),
  };
}

async function loadCompletedStagedSource(documentId: string, sourceRunId: string) {
  const sourceRun = await db.query.predefinedBulkRuns.findFirst({
    where: and(
      eq(predefinedBulkRuns.id, sourceRunId),
      eq(predefinedBulkRuns.documentId, documentId)
    ),
  });
  if (
    !sourceRun ||
    sourceRun.workflowVersion < 2 ||
    !["generate", "feedback"].includes(sourceRun.runKind)
  ) {
    throw new PredefinedBulkError("SOURCE_RUN_NOT_FOUND", "The staged bulk batch is unavailable.", 404);
  }
  if (sourceRun.status !== "completed") {
    throw new PredefinedBulkError("SOURCE_RUN_INCOMPLETE", "Finish the staged batch before continuing.", 409);
  }
  const sourceItems = await db.query.predefinedBulkRunItems.findMany({
    where: eq(predefinedBulkRunItems.runId, sourceRun.id),
    orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  if (!sourceItems.length || sourceItems.some((item) => item.status !== "completed" || !item.draftOutput)) {
    throw new PredefinedBulkError("SOURCE_RUN_INCOMPLETE", "The staged batch is missing a completed draft.", 409);
  }
  return { sourceRun, sourceItems };
}

export async function inferPredefinedBulkFeedbackTargets(input: {
  documentId: string;
  userId: string;
  sourceRunId: string;
  feedback: string;
}): Promise<FeedbackTargetInference> {
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, input.documentId) });
  if (!doc || doc.ownerId !== input.userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  const { sourceItems } = await loadCompletedStagedSource(input.documentId, input.sourceRunId);
  return inferFeedbackTargets(
    input.feedback,
    sourceItems.map((item) => ({
      episodeNumber: item.episodeNumber,
      episodeTitle: item.episodeTitle,
      draftText: item.draftOutput ?? "",
    }))
  );
}

export async function createPredefinedBulkFeedbackRun(input: {
  documentId: string;
  userId: string;
  sourceRunId: string;
  feedback: string;
  confirmedEpisodeNumbers: number[];
}) {
  const feedback = input.feedback.trim();
  if (!feedback) throw new PredefinedBulkError("FEEDBACK_REQUIRED", "Feedback is required.", 400);
  const { doc } = await loadDocumentTabs(input.documentId);
  if (doc.ownerId !== input.userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  const { sourceRun, sourceItems } = await loadCompletedStagedSource(input.documentId, input.sourceRunId);
  const available = new Set(sourceItems.map((item) => item.episodeNumber));
  const confirmed = [...new Set(input.confirmedEpisodeNumbers)]
    .filter((episode) => Number.isInteger(episode) && available.has(episode))
    .sort((a, b) => a - b);
  if (!confirmed.length) {
    throw new PredefinedBulkError("TARGETS_REQUIRED", "Confirm at least one episode for feedback.", 400);
  }

  const [activeRun, activeJob] = await Promise.all([
    db.query.predefinedBulkRuns.findFirst({
      where: and(
        eq(predefinedBulkRuns.documentId, input.documentId),
        inArray(predefinedBulkRuns.status, ["pending", "running", "paused"])
      ),
    }),
    db.query.aiJobs.findFirst({
      where: and(eq(aiJobs.documentId, input.documentId), inArray(aiJobs.status, ["pending", "running"])),
    }),
  ]);
  if (activeRun) throw new PredefinedBulkError("RUN_ACTIVE", "A bulk run is already active for this document.", 409);
  if (activeJob) throw new PredefinedBulkError("AI_BUSY", "Another document generation is already running.", 409);

  const copies = buildFeedbackItemCopies(
    sourceItems.map((item) => ({ ...item, draftText: item.draftOutput ?? "" })),
    confirmed
  );
  const runId = `pbulk_${nanoid(12)}`;
  const now = new Date();
  db.transaction((tx) => {
    tx.insert(predefinedBulkRuns).values({
      id: runId,
      runKind: "feedback",
      workflowVersion: 2,
      sourceRunId: sourceRun.id,
      feedbackText: feedback,
      confirmedEpisodeTargets: JSON.stringify(confirmed),
      documentId: input.documentId,
      plotTabId: sourceRun.plotTabId,
      predefinedTabId: sourceRun.predefinedTabId,
      status: "pending",
      modelId: sourceRun.modelId,
      thinking: sourceRun.thinking,
      planHash: `feedback:${sourceRun.id}:${confirmed.join(",")}:${nanoid(8)}`,
      totalItems: copies.length,
      completedItems: copies.filter((item) => !item.targeted).length,
      skippedItems: 0,
      createdBy: input.userId,
      createdAt: now,
      updatedAt: now,
    }).run();
    tx.insert(predefinedBulkRunItems).values(
      copies.map((item) => ({
        id: `pbi_${nanoid(12)}`,
        runId,
        episodeNumber: item.episodeNumber,
        episodeTitle: item.episodeTitle,
        positionIndex: item.positionIndex,
        plotSectionUid: item.plotSectionUid,
        plotText: item.plotText,
        plotHash: item.plotHash,
        promptText: item.promptText,
        status: item.targeted ? "pending" as const : "completed" as const,
        currentStage: item.targeted ? "pending" as const : "complete" as const,
        beatsOutput: item.beatsOutput,
        dialogueOutput: item.dialogueOutput,
        draftOutput: item.draftText,
        generationRunId: item.generationRunId,
        attemptCount: 0,
        revisionStatus: item.revisionStatus,
        completedAt: item.targeted ? null : now,
        createdAt: now,
        updatedAt: now,
      }))
    ).run();
  });
  startPredefinedBulkRun(runId);
  return getPredefinedBulkRun(input.documentId, runId);
}

export async function createPredefinedBulkEnhancementRun(input: {
  documentId: string;
  userId: string;
  sourceRunId: string;
}) {
  const { doc, predefinedTab } = await loadDocumentTabs(input.documentId);
  if (doc.ownerId !== input.userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  const sourceRun = await db.query.predefinedBulkRuns.findFirst({
    where: and(
      eq(predefinedBulkRuns.id, input.sourceRunId),
      eq(predefinedBulkRuns.documentId, input.documentId)
    ),
  });
  if (!sourceRun || sourceRun.runKind !== "generate") {
    throw new PredefinedBulkError("SOURCE_RUN_NOT_FOUND", "The completed generation run is unavailable.", 404);
  }
  if (sourceRun.status !== "completed") {
    throw new PredefinedBulkError("SOURCE_RUN_INCOMPLETE", "Finish Bulk Generate before enhancing its episodes.", 409);
  }
  if (sourceRun.workflowVersion >= 2) {
    throw new PredefinedBulkError(
      "WORKFLOW_V2_STAGED",
      "Workflow-v2 drafts stay in Bulk Predefined. Use batch feedback, then approve the complete batch.",
      409
    );
  }
  const sourceItems = await db.query.predefinedBulkRunItems.findMany({
    where: and(
      eq(predefinedBulkRunItems.runId, sourceRun.id),
      eq(predefinedBulkRunItems.status, "completed")
    ),
    orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  const liveSections = parseEpisodeSections(predefinedTab.content);
  const targets = sourceItems.flatMap((item) => {
    if (!item.savedSectionUid) return [];
    const section = liveSections.find((candidate) => candidate.sectionUid === item.savedSectionUid);
    return section ? [{ item, section }] : [];
  });
  if (!targets.length) {
    throw new PredefinedBulkError("NOTHING_TO_ENHANCE", "This run has no saved episodes available to enhance.", 409);
  }
  if (targets.length !== sourceItems.filter((item) => item.savedSectionUid).length) {
    throw new PredefinedBulkError(
      "SOURCE_CHANGED",
      "One or more generated episodes were removed or lost their section identity. Review Predefined Episodes before enhancing.",
      409
    );
  }
  const [activeRun, activeJob] = await Promise.all([
    db.query.predefinedBulkRuns.findFirst({
      where: and(
        eq(predefinedBulkRuns.documentId, input.documentId),
        inArray(predefinedBulkRuns.status, ["pending", "running", "paused"])
      ),
    }),
    db.query.aiJobs.findFirst({
      where: and(eq(aiJobs.documentId, input.documentId), inArray(aiJobs.status, ["pending", "running"])),
    }),
  ]);
  if (activeRun) throw new PredefinedBulkError("RUN_ACTIVE", "A bulk run is already active for this document.", 409);
  if (activeJob) throw new PredefinedBulkError("AI_BUSY", "Another document generation is already running.", 409);

  const runId = `pbulk_${nanoid(12)}`;
  const now = new Date();
  db.transaction((tx) => {
    tx.insert(predefinedBulkRuns).values({
      id: runId,
      runKind: "enhance",
      workflowVersion: 1,
      sourceRunId: sourceRun.id,
      documentId: input.documentId,
      plotTabId: sourceRun.plotTabId,
      predefinedTabId: sourceRun.predefinedTabId,
      status: "pending",
      modelId: "gemini-3.1-pro-preview",
      thinking: true,
      planHash: `enhance:${sourceRun.id}:${targets.map(({ section }) => section.hash).join(":")}`,
      totalItems: targets.length,
      completedItems: 0,
      skippedItems: 0,
      createdBy: input.userId,
      createdAt: now,
      updatedAt: now,
    }).run();
    tx.insert(predefinedBulkRunItems).values(
      targets.map(({ item, section }, index) => ({
        id: `pbi_${nanoid(12)}`,
        runId,
        episodeNumber: item.episodeNumber,
        episodeTitle: item.episodeTitle,
        positionIndex: index,
        plotSectionUid: item.plotSectionUid,
        plotText: item.plotText,
        plotHash: section.hash,
        promptText: item.promptText,
        status: "pending" as const,
        currentStage: "pending" as const,
        beatsOutput: episodeSectionToDraft(section),
        generationRunId: item.generationRunId,
        savedSectionUid: item.savedSectionUid,
        attemptCount: 0,
        createdAt: now,
        updatedAt: now,
      }))
    ).run();
  });
  startPredefinedBulkRun(runId);
  return getPredefinedBulkRun(input.documentId, runId);
}

async function resolveSystemPrompt(mode: GenerationMode | EnhancementMode, orientation: ReturnType<typeof parseDocumentOrientation>) {
  const stored = await db.query.prompts.findFirst({ where: eq(prompts.id, mode) });
  const base = composePromptForOrientation(stored?.content || FALLBACK_PROMPTS[mode], mode, orientation);
  if (mode === "predef_lab_dialogue_design") return base;
  if (mode === "predef_lab_draft") {
    return `${base}\n\n## Final-Export Performance Guide\n${await getActivePredefinedLabDialogueGuide()}`;
  }
  if (mode === "predef_lab_dialogue_pass") {
    return `${base}\n\n## Dialogue Quality Guide\n${await getActivePredefinedLabDialogueGuide()}\n\n## Dialogue Reference Pack\n${await getActivePredefinedLabDialogueReferencePack()}`;
  }
  if (mode === "predef_lab_visual_pass") {
    return `${base}\n\n## Final-Export Performance Guide\n${await getActivePredefinedLabDialogueGuide()}`;
  }
  return base;
}

async function generateStage(input: StageGeneratorInput): Promise<string> {
  if (testStageGenerator) return testStageGenerator(input);
  let context = input.context;
  if (input.mode === "predef_lab_dialogue_design") {
    const supplemental = `## Dialogue Quality Guide\n${await getActivePredefinedLabDialogueGuide()}\n\n## Dialogue Reference Pack\n${await getActivePredefinedLabDialogueReferencePack()}`;
    context = context.includes("## Approved / Current Key Beats")
      ? context.replace("## Approved / Current Key Beats", `${supplemental}\n\n## Approved / Current Key Beats`)
      : `${context}\n\n${supplemental}`;
  }
  const modelId = input.mode === "predef_lab_dialogue_design" || input.mode === "predef_lab_intention_repair"
    ? "gemini-3.1-pro-preview"
    : input.modelId;
  let streamError: unknown = null;
  const result = streamText({
    model: await getAIModel(modelId, true),
    system: await resolveSystemPrompt(input.mode, input.orientation),
    messages: [{ role: "user", content: context }],
    abortSignal: input.signal,
    providerOptions: input.mode === "predef_lab_intention_repair"
      ? { google: { thinkingConfig: { thinkingLevel: "high" } } }
      : {
          anthropic: { thinking: { type: "enabled", budgetTokens: 10000 } },
          google: { thinkingConfig: { thinkingBudget: 10000 } },
        },
    onError: ({ error }) => {
      streamError = error;
    },
  });
  let output = "";
  try {
    for await (const chunk of result.textStream) output += chunk;
  } catch (error) {
    if (input.signal.aborted) throw error;
    streamError = error;
  }
  if (streamError) {
    const message = streamError instanceof Error ? streamError.message : String(streamError);
    if (/API key not valid|API_KEY_INVALID/i.test(message)) {
      const provider = modelId.startsWith("gemini-") ? "Gemini" : "AI provider";
      throw new Error(`${provider} API key is invalid. Update it in Admin Settings, then retry this episode.`);
    }
    throw new Error(`Model request failed: ${message.slice(0, 300)}`);
  }
  if (!output.trim()) throw new Error("No output returned from the model.");
  return output.trim();
}

async function generateEnhancementStage(input: {
  mode: EnhancementMode;
  orientation: ReturnType<typeof parseDocumentOrientation>;
  context: string;
  signal: AbortSignal;
}): Promise<string> {
  let streamError: unknown = null;
  const modelLabel = "Gemini 3.1 Pro";
  const result = streamText({
    model: await getAIModel("gemini-3.1-pro-preview", true),
    system: await resolveSystemPrompt(input.mode, input.orientation),
    messages: [{ role: "user", content: input.context }],
    abortSignal: input.signal,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: "high" } } },
    onError: ({ error }) => {
      streamError = error;
    },
  });
  let output = "";
  try {
    for await (const chunk of result.textStream) output += chunk;
  } catch (error) {
    if (input.signal.aborted) throw error;
    streamError = error;
  }
  if (streamError) {
    const message = streamError instanceof Error ? streamError.message : String(streamError);
    if (/API key not valid|API_KEY_INVALID/i.test(message)) {
      throw new Error("Gemini API key is invalid. Update it in Admin Settings, then retry this episode.");
    }
    throw new Error(`${modelLabel} request failed: ${message.slice(0, 300)}`);
  }
  if (!output.trim()) throw new Error(`No output returned from ${modelLabel}.`);
  return output.trim();
}

function validateDraft(draft: string): string | null {
  if (draft.trim().length < 400) return "The generated draft was incomplete.";
  if (!/^\s*Episode\s+\d+\b/im.test(draft)) return "The generated draft did not identify its episode.";
  if (!/^\s*Seq\s+\d+\s*[—–-]/im.test(draft)) return "The generated draft did not contain a sequence.";
  if (!/^\s*\(Visual:/im.test(draft)) return "The generated draft did not contain a visual beat.";
  if (/^\s*\[(H\d|P|UL|OL)\]/m.test(draft)) return "The generated draft used import tags instead of the Lab format.";
  return null;
}

async function repairGeneratedDraft(input: {
  run: BulkRun;
  item: BulkItem;
  draft: string;
  sourceContext: string;
  finalAuthority: string;
  orientation: ReturnType<typeof parseDocumentOrientation>;
  signal: AbortSignal;
}): Promise<string> {
  try {
    const repairContext = `${input.sourceContext}\n\n## Newly Generated Draft To Audit And Repair\n${input.draft}\n\n## Final Source Authority Recheck\n${input.finalAuthority}`;
    const repaired = await generateStage({
      mode: "predef_lab_intention_repair",
      modelId: input.run.modelId,
      orientation: input.orientation,
      signal: input.signal,
      context: repairContext,
    });
    let normalizedRepaired = normalizeNarrativeDayAgainstEvidence(
      normalizePredefinedLabReadableOutput(repaired),
      input.item.plotText,
      input.sourceContext
    );
    let formatError = validateDraft(normalizedRepaired);
    let contract = validateNewPredefinedDraft(normalizedRepaired);
    const firstCoverage = p1AnnotationCoverage(normalizedRepaired);
    if (formatError || !contract.ok || !firstCoverage.complete) {
      warnTrace("predefined_bulk.annotation_regeneration_requested", {
        runId: input.run.id,
        episodeNumber: input.item.episodeNumber,
        formatError,
        contractErrors: contract.errors,
        ...firstCoverage,
      });
      const retried = await generateStage({
        mode: "predef_lab_intention_repair",
        modelId: input.run.modelId,
        orientation: input.orientation,
        signal: input.signal,
        context: `${input.sourceContext}\n\n## Newly Generated Draft To Audit And Repair\n${normalizedRepaired}\n\n## Required Correction\nThe previous pass failed these output-contract checks:\n- ${contract.errors.join("\n- ")}\n\nThe annotation pass covered ${firstCoverage.dramaCoveredSequenceCount}/${firstCoverage.sequenceCount} sequences with Drama and ${firstCoverage.intentionCoveredSequenceCount}/${firstCoverage.sequenceCount} with an adjacent key-Visual Intention. Regenerate the complete episode with exactly one Drama and one key-Visual Intention per sequence, no more than 3 of either per episode. Preserve all other useful Visual beats; Visual count is not capped.\n\n## Final Source Authority Recheck\n${input.finalAuthority}`,
      });
      const normalizedRetried = normalizeNarrativeDayAgainstEvidence(
        normalizePredefinedLabReadableOutput(retried),
        input.item.plotText,
        input.sourceContext
      );
      const retriedFormatError = validateDraft(normalizedRetried);
      const retriedContract = validateNewPredefinedDraft(normalizedRetried);
      if (!retriedFormatError && retriedContract.ok) {
        normalizedRepaired = normalizedRetried;
        formatError = null;
        contract = retriedContract;
      }
    }
    if (formatError || !contract.ok) {
      warnTrace("predefined_bulk.intention_repair_rejected", {
        runId: input.run.id,
        episodeNumber: input.item.episodeNumber,
        errors: [formatError, ...contract.errors].filter(Boolean),
      });
      return normalizeNarrativeDayAgainstEvidence(input.draft, input.item.plotText, input.sourceContext);
    }
    return normalizedRepaired;
  } catch (error) {
    if (input.signal.aborted) throw error;
    warnTrace("predefined_bulk.intention_repair_failed", {
      runId: input.run.id,
      episodeNumber: input.item.episodeNumber,
      error: error instanceof Error ? error.message : String(error),
    });
    return normalizeNarrativeDayAgainstEvidence(input.draft, input.item.plotText, input.sourceContext);
  }
}

function traceGeneratedDraftContract(run: BulkRun, item: BulkItem, draft: string) {
  const contract = validateNewPredefinedDraft(draft);
  if (!contract.ok) {
    warnTrace("predefined_bulk.intention_contract_warning", {
      runId: run.id,
      episodeNumber: item.episodeNumber,
      errors: contract.errors,
    });
  }
  const coverageWarnings = intentionCoverageWarnings(draft);
  if (coverageWarnings.length > 0) {
    warnTrace("predefined_bulk.intention_coverage_warning", {
      runId: run.id,
      episodeNumber: item.episodeNumber,
      warnings: coverageWarnings,
    });
  }
}

function appendDraftToTiptap(input: {
  contentJson: string | null;
  title: string;
  draft: string;
  sectionUid: string;
  spineId: string | null;
  spineRevisionId: string | null;
  generationRunId: string;
}): string {
  let doc: { type: "doc"; content: Array<Record<string, unknown>> };
  try {
    const parsed = JSON.parse(input.contentJson ?? "") as typeof doc;
    doc = parsed?.type === "doc" && Array.isArray(parsed.content) ? parsed : { type: "doc", content: [] };
  } catch {
    doc = { type: "doc", content: [] };
  }
  const bodyLines = input.draft
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (/^Episode\s+\d+\b/i.test(bodyLines[0] ?? "")) bodyLines.shift();
  doc.content.push({
    type: "heading",
    attrs: {
      level: 3,
      anwSectionUid: input.sectionUid,
      anwSpineId: input.spineId,
      anwSpineRevisionId: input.spineRevisionId,
      anwGenerationRunId: input.generationRunId,
    },
    content: [{ type: "text", text: input.title }],
  });
  for (const line of bodyLines) {
    doc.content.push({ type: "paragraph", content: [{ type: "text", text: line }] });
  }
  return JSON.stringify(doc);
}

function replaceEpisodeSectionContent(input: {
  contentJson: string | null;
  sectionUid: string;
  draft: string;
}): string {
  let doc: { type: "doc"; content: Array<Record<string, unknown>> };
  try {
    const parsed = JSON.parse(input.contentJson ?? "") as typeof doc;
    if (parsed?.type !== "doc" || !Array.isArray(parsed.content)) throw new Error("Invalid document");
    doc = parsed;
  } catch {
    throw new PredefinedBulkError("SOURCE_CHANGED", "Predefined Episodes could not be read safely.", 409);
  }
  const start = doc.content.findIndex((node) => {
    if (node.type !== "heading") return false;
    const attrs = node.attrs as Record<string, unknown> | undefined;
    return attrs?.anwSectionUid === input.sectionUid;
  });
  if (start < 0) {
    throw new PredefinedBulkError("SOURCE_CHANGED", "The generated episode section is no longer available.", 409);
  }
  let end = doc.content.length;
  for (let index = start + 1; index < doc.content.length; index += 1) {
    if (doc.content[index]?.type === "heading") {
      end = index;
      break;
    }
  }
  const bodyLines = input.draft
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (/^Episode\s+\d+\b/i.test(bodyLines[0] ?? "")) bodyLines.shift();
  const replacement = bodyLines.map((line) => ({
    type: "paragraph",
    content: [{ type: "text", text: line }],
  }));
  doc.content.splice(start + 1, end - start - 1, ...replacement);
  return JSON.stringify(doc);
}

async function checkpointVersion(documentId: string, tabId: string, content: string, userId: string) {
  const latest = await db.query.documentVersions.findFirst({
    where: and(eq(documentVersions.documentId, documentId), eq(documentVersions.tabId, tabId)),
    orderBy: [desc(documentVersions.createdAt)],
  });
  if (latest?.content === content) return;
  await db.insert(documentVersions).values({
    id: nanoid(12), documentId, tabId, content, createdBy: userId, createdAt: new Date(),
  });
  const rows = await db.query.documentVersions.findMany({
    where: and(eq(documentVersions.documentId, documentId), eq(documentVersions.tabId, tabId)),
    orderBy: [desc(documentVersions.createdAt)],
  });
  if (rows.length > 10) {
    const keep = new Set(rows.slice(0, 10).map((row) => row.id));
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const nowIst = Date.now() + istOffsetMs;
    const startOfTodayIst = new Date(Math.floor(nowIst / 86_400_000) * 86_400_000 - istOffsetMs);
    const dailyAnchor = rows.find((row) => row.createdAt < startOfTodayIst);
    if (dailyAnchor) keep.add(dailyAnchor.id);
    const toDelete = rows.filter((row) => !keep.has(row.id)).map((row) => row.id);
    if (toDelete.length > 0) {
      await db.delete(documentVersions).where(inArray(documentVersions.id, toDelete));
    }
  }
}

async function previousEpisodeContexts(run: BulkRun, episodeNumber: number) {
  const target = await db.query.tabs.findFirst({ where: eq(tabs.id, run.predefinedTabId) });
  const byEpisode = new Map<number, { content: string }>();
  for (const episode of parseEpisodeSections(target?.content ?? null)) {
    if (episode.episodeNumber < episodeNumber) byEpisode.set(episode.episodeNumber, episode);
  }
  if (run.workflowVersion >= 2) {
    const staged = await db.query.predefinedBulkRunItems.findMany({
      where: eq(predefinedBulkRunItems.runId, run.id),
      orderBy: [asc(predefinedBulkRunItems.positionIndex)],
    });
    for (const earlier of staged) {
      if (earlier.episodeNumber < episodeNumber && earlier.draftOutput) {
        byEpisode.set(earlier.episodeNumber, stagedDraftContext(earlier));
      }
    }
  }
  return [...byEpisode.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, episode]) => episode);
}

async function stageItem(run: BulkRun, item: BulkItem): Promise<void> {
  const draft = item.draftOutput ?? "";
  const validation = validateDraft(draft);
  if (validation) throw new Error(validation);
  traceGeneratedDraftContract(run, item, draft);
  const generated = await createOrReuseGenerationRun({
    documentId: run.documentId,
    createdBy: run.createdBy,
    labRunId: item.id,
    targetPlotText: item.plotText,
    targetPlotSectionUid: item.plotSectionUid,
    targetEpisodeNumber: item.episodeNumber,
    targetTitle: item.episodeTitle,
    selectedContext: { source: "predefined_bulk", runId: run.id, previousEpisodePolicy: "all_earlier" },
    writerInstruction: run.runKind === "feedback" ? run.feedbackText ?? item.promptText : item.promptText,
    modelId: run.modelId,
    promptMode: run.runKind === "feedback" ? "predef_lab_iterate" : "predef_lab_draft",
  });
  await captureTextSnapshot({
    documentId: run.documentId,
    tabId: run.predefinedTabId,
    artifactType: "predefined_episode",
    sourceSurface: "predefined_lab",
    snapshotKind: run.runKind === "feedback" ? "interim_generation" : "first_generation",
    textRaw: draft,
    episodeNumber: item.episodeNumber,
    episodeTitle: item.episodeTitle,
    labRunId: generated.generationRunId,
    labTurnId: `${item.id}:${run.runKind === "feedback" ? "feedback" : "draft"}`,
    generationRunId: generated.generationRunId,
    spineId: generated.spineId,
    spineRevisionId: generated.spineRevisionId,
    matchConfidence: "high",
    matchReason: run.runKind === "feedback" ? "predefined_bulk_feedback" : "predefined_bulk_staged_generation",
    createdBy: run.createdBy,
    metadata: { bulkRunId: run.id, bulkItemId: item.id, sourceRunId: run.sourceRunId },
  });
  await db.update(predefinedBulkRunItems).set({
    generationRunId: generated.generationRunId,
    updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));
}

async function saveItem(run: BulkRun, item: BulkItem): Promise<"saved" | "skipped"> {
  const target = await db.query.tabs.findFirst({ where: eq(tabs.id, run.predefinedTabId) });
  if (!target) throw new Error("Predefined Episodes tab is unavailable.");
  if (parseEpisodeSections(target.content).some((episode) => episode.episodeNumber === item.episodeNumber)) {
    return "skipped";
  }
  const draft = item.draftOutput ?? "";
  const validation = validateDraft(draft);
  if (validation) throw new Error(validation);
  traceGeneratedDraftContract(run, item, draft);
  const generated = await createOrReuseGenerationRun({
    documentId: run.documentId,
    createdBy: run.createdBy,
    labRunId: item.id,
    targetPlotText: item.plotText,
    targetPlotSectionUid: item.plotSectionUid,
    targetEpisodeNumber: item.episodeNumber,
    targetTitle: item.episodeTitle,
    selectedContext: { source: "predefined_bulk", runId: run.id, previousEpisodePolicy: "all_earlier" },
    writerInstruction: item.promptText,
    modelId: run.modelId,
    promptMode: "predef_lab_draft",
  });
  await captureTextSnapshot({
    documentId: run.documentId,
    tabId: run.predefinedTabId,
    artifactType: "predefined_episode",
    sourceSurface: "predefined_lab",
    snapshotKind: "first_generation",
    textRaw: draft,
    episodeNumber: item.episodeNumber,
    episodeTitle: item.episodeTitle,
    labRunId: generated.generationRunId,
    labTurnId: `${item.id}:draft`,
    generationRunId: generated.generationRunId,
    spineId: generated.spineId,
    spineRevisionId: generated.spineRevisionId,
    matchConfidence: "high",
    matchReason: "predefined_bulk_generation",
    createdBy: run.createdBy,
    metadata: { bulkRunId: run.id, bulkItemId: item.id },
  });
  const sectionUid = `anwsec_${nanoid(12)}`;
  const content = appendDraftToTiptap({
    contentJson: target.content,
    title: item.episodeTitle,
    draft,
    sectionUid,
    spineId: generated.spineId,
    spineRevisionId: generated.spineRevisionId,
    generationRunId: generated.generationRunId,
  });
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db.update(tabs).set({ content, updatedAt: now }).where(eq(tabs.id, target.id));
  await db.update(documents).set({ updatedAt: now }).where(eq(documents.id, run.documentId));
  await checkpointVersion(run.documentId, target.id, content, run.createdBy);
  await capturePredefinedTiptapSnapshots({
    documentId: run.documentId,
    tabId: target.id,
    contentJson: content,
    sourceSurface: "predefined_tab",
    snapshotKind: "final_saved",
    createdBy: run.createdBy,
  });
  await db.update(predefinedBulkRunItems).set({
    generationRunId: generated.generationRunId,
    savedSectionUid: sectionUid,
    updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));
  return "saved";
}

async function processItem(run: BulkRun, item: BulkItem, signal: AbortSignal) {
  const plotTab = await db.query.tabs.findFirst({ where: eq(tabs.id, run.plotTabId) });
  const livePlot = parseEpisodeSections(plotTab?.content ?? null).find((episode) => episode.episodeNumber === item.episodeNumber);
  if (!livePlot || livePlot.hash !== item.plotHash) {
    throw new PredefinedBulkError("SOURCE_CHANGED", `Episode ${item.episodeNumber} plot changed after this run was confirmed.`, 409);
  }
  const previous = await previousEpisodeContexts(run, item.episodeNumber);
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, run.documentId) });
  const orientation = parseDocumentOrientation(doc?.orientation);
  await db.update(predefinedBulkRunItems).set({
    status: "running", attemptCount: item.attemptCount + 1, failureReason: null, updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));

  let beats = item.beatsOutput ?? "";
  let dialogue = item.dialogueOutput ?? "";
  let draft = item.draftOutput ?? "";
  if (!beats) {
    await db.update(predefinedBulkRunItems).set({ currentStage: "beats", updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
    beats = await generateStage({
      mode: "predef_lab_beats", modelId: run.modelId, orientation, signal,
      context: buildPredefinedLabContext({
        mode: "predef_lab_beats", selectedPredefs: previous, savedPlotText: item.plotText, guidanceText: item.promptText,
        turnInstruction: "Build key beats from the effective Target Episode.", beatPlan: "", dialogueDesign: "", draft: "",
      }),
    });
    await db.update(predefinedBulkRunItems).set({ beatsOutput: beats, updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
  }
  if (!dialogue) {
    await db.update(predefinedBulkRunItems).set({ currentStage: "dialogue", updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
    dialogue = await generateStage({
      mode: "predef_lab_dialogue_design", modelId: run.modelId, orientation, signal,
      context: buildPredefinedLabContext({
        mode: "predef_lab_dialogue_design", selectedPredefs: previous, savedPlotText: item.plotText, guidanceText: item.promptText,
        turnInstruction: DEFAULT_DIALOGUE_DESIGN_INSTRUCTION, beatPlan: beats, dialogueDesign: "", draft: "",
      }),
    });
    await db.update(predefinedBulkRunItems).set({ dialogueOutput: dialogue, updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
  }
  if (!draft) {
    await db.update(predefinedBulkRunItems).set({ currentStage: "draft", updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
    const draftContext = buildPredefinedLabContext({
      mode: "predef_lab_draft", selectedPredefs: previous, savedPlotText: item.plotText, guidanceText: item.promptText,
      turnInstruction: "Write episode draft from finalized key beats and approved dialogue design.", beatPlan: beats, dialogueDesign: dialogue, draft: "",
    });
    draft = await generateStage({
      mode: "predef_lab_draft", modelId: run.modelId, orientation, signal,
      context: draftContext,
    });
    draft = await repairGeneratedDraft({
      run,
      item,
      draft,
      sourceContext: draftContext,
      finalAuthority: `### Effective Target Episode\n${item.plotText}\n\n### Generation Instruction\n${item.promptText || "(none)"}`,
      orientation,
      signal,
    });
    await db.update(predefinedBulkRunItems).set({ draftOutput: draft, updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
  }
  const refreshed = await db.query.predefinedBulkRunItems.findFirst({ where: eq(predefinedBulkRunItems.id, item.id) });
  if (!refreshed) throw new Error("Bulk run item disappeared.");
  await db.update(predefinedBulkRunItems).set({ currentStage: "save", updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
  const completedItem = { ...refreshed, beatsOutput: beats, dialogueOutput: dialogue, draftOutput: draft };
  const result = run.workflowVersion >= 2
    ? (await stageItem(run, completedItem), "saved" as const)
    : await saveItem(run, completedItem);
  const completedAt = new Date();
  await db.update(predefinedBulkRunItems).set({
    status: result === "saved" ? "completed" : "skipped",
    currentStage: "complete",
    failureReason: null,
    completedAt,
    updatedAt: completedAt,
  }).where(eq(predefinedBulkRunItems.id, item.id));
}

async function processFeedbackItem(run: BulkRun, item: BulkItem, signal: AbortSignal) {
  if (!run.feedbackText?.trim()) throw new Error("Feedback text is unavailable.");
  if (!item.draftOutput) throw new Error("The previous staged draft is unavailable.");
  const previous = await previousEpisodeContexts(run, item.episodeNumber);
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, run.documentId) });
  const orientation = parseDocumentOrientation(doc?.orientation);
  await db.update(predefinedBulkRunItems).set({
    status: "running",
    currentStage: "draft",
    attemptCount: item.attemptCount + 1,
    failureReason: null,
    updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));

  const revisionContext = buildPredefinedLabContext({
    mode: "predef_lab_iterate",
    selectedPredefs: previous,
    savedPlotText: item.plotText,
    guidanceText: item.promptText,
    turnInstruction: run.feedbackText,
    beatPlan: item.beatsOutput ?? "",
    dialogueDesign: item.dialogueOutput ?? "",
    draft: item.draftOutput,
  });
  const generatedRevision = await generateStage({
    mode: "predef_lab_iterate",
    modelId: run.modelId,
    orientation,
    signal,
    context: revisionContext,
  });
  const revisedDraft = await repairGeneratedDraft({
    run,
    item,
    draft: generatedRevision,
    sourceContext: revisionContext,
    finalAuthority: `### Effective Target Episode\n${item.plotText}\n\n### Generation Instruction\n${item.promptText || "(none)"}\n\n### Current Writer Feedback\n${run.feedbackText}`,
    orientation,
    signal,
  });
  const validation = validateDraft(revisedDraft);
  if (validation) throw new Error(validation);
  const stagedItem = { ...item, draftOutput: revisedDraft };
  await db.update(predefinedBulkRunItems).set({
    draftOutput: revisedDraft,
    currentStage: "save",
    revisionStatus: "revised",
    updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));
  await stageItem(run, stagedItem);
  const completedAt = new Date();
  await db.update(predefinedBulkRunItems).set({
    status: "completed",
    currentStage: "complete",
    revisionStatus: "revised",
    failureReason: null,
    completedAt,
    updatedAt: completedAt,
  }).where(eq(predefinedBulkRunItems.id, item.id));
}

async function captureEnhancementSnapshot(
  run: BulkRun,
  item: BulkItem,
  textRaw: string,
  stage: "dialogue" | "visual"
) {
  await captureTextSnapshot({
    documentId: run.documentId,
    tabId: run.predefinedTabId,
    artifactType: "predefined_episode",
    sourceSurface: "predefined_lab",
    snapshotKind: "interim_generation",
    textRaw,
    episodeNumber: item.episodeNumber,
    episodeTitle: item.episodeTitle,
    labRunId: item.generationRunId ?? run.id,
    labTurnId: `${item.id}:${stage}`,
    generationRunId: item.generationRunId,
    matchConfidence: item.generationRunId ? "high" : "medium",
    matchReason: `predefined_bulk_${stage}_enhancement`,
    createdBy: run.createdBy,
    metadata: {
      bulkRunId: run.id,
      bulkItemId: item.id,
      sourceRunId: run.sourceRunId,
      enhancementStage: stage,
      modelId: "gemini-3.1-pro-preview",
    },
  });
}

async function processEnhancementItem(run: BulkRun, item: BulkItem, signal: AbortSignal) {
  if (!item.savedSectionUid) throw new Error("Enhancement target has no saved section identity.");
  const target = await db.query.tabs.findFirst({ where: eq(tabs.id, run.predefinedTabId) });
  const liveSection = parseEpisodeSections(target?.content ?? null).find(
    (episode) => episode.sectionUid === item.savedSectionUid
  );
  if (
    target &&
    liveSection &&
    liveSection.hash !== item.plotHash &&
    item.draftOutput &&
    normalizeDraftText(episodeSectionToDraft(liveSection)) === normalizeDraftText(item.draftOutput)
  ) {
    await capturePredefinedTiptapSnapshots({
      documentId: run.documentId,
      tabId: target.id,
      contentJson: target.content ?? "",
      sourceSurface: "predefined_tab",
      snapshotKind: "final_saved",
      createdBy: run.createdBy,
    });
    const completedAt = new Date();
    await db.update(predefinedBulkRunItems).set({
      status: "completed",
      currentStage: "complete",
      failureReason: null,
      completedAt,
      updatedAt: completedAt,
    }).where(eq(predefinedBulkRunItems.id, item.id));
    return;
  }
  if (!target || !liveSection || liveSection.hash !== item.plotHash) {
    throw new PredefinedBulkError(
      "SOURCE_CHANGED",
      `Episode ${item.episodeNumber} changed after enhancement was confirmed. The saved episode was not overwritten.`,
      409
    );
  }
  const previous = parseEpisodeSections(target.content)
    .filter((episode) => episode.episodeNumber < item.episodeNumber)
    .sort((a, b) => a.episodeNumber - b.episodeNumber);
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, run.documentId) });
  const orientation = parseDocumentOrientation(doc?.orientation);
  await db.update(predefinedBulkRunItems).set({
    status: "running",
    attemptCount: item.attemptCount + 1,
    failureReason: null,
    updatedAt: new Date(),
  }).where(eq(predefinedBulkRunItems.id, item.id));

  const rawDraft = item.beatsOutput ?? episodeSectionToDraft(liveSection);
  let dialogueDraft = item.dialogueOutput ?? "";
  let visualDraft = item.draftOutput ?? "";
  if (!dialogueDraft) {
    await db.update(predefinedBulkRunItems).set({
      currentStage: "dialogue_enhance",
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRunItems.id, item.id));
    dialogueDraft = await generateEnhancementStage({
      mode: "predef_lab_dialogue_pass",
      orientation,
      signal,
      context: buildPredefinedLabContext({
        mode: "predef_lab_dialogue_pass",
        selectedPredefs: previous,
        savedPlotText: item.plotText,
        guidanceText: item.promptText,
        turnInstruction: "Enhance dialogue rhythm and human response without changing meaning, facts, knowledge, order, outcome, or ending.",
        beatPlan: "",
        dialogueDesign: "",
        draft: rawDraft,
      }),
    });
    const validation = validateDialogueEnhancement(rawDraft, dialogueDraft);
    if (!validation.ok) {
      throw new Error(`Dialogue enhancement failed validation: ${validation.errors.join(" ")}`);
    }
    await db.update(predefinedBulkRunItems).set({
      dialogueOutput: dialogueDraft,
      currentStage: "visual_enhance",
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRunItems.id, item.id));
    await captureEnhancementSnapshot(run, item, dialogueDraft, "dialogue");
  }
  if (!visualDraft) {
    await db.update(predefinedBulkRunItems).set({
      currentStage: "visual_enhance",
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRunItems.id, item.id));
    visualDraft = await generateEnhancementStage({
      mode: "predef_lab_visual_pass",
      orientation,
      signal,
      context: buildPredefinedLabContext({
        mode: "predef_lab_visual_pass",
        selectedPredefs: previous,
        savedPlotText: item.plotText,
        guidanceText: item.promptText,
        turnInstruction: "Enhance visual performance while preserving every dialogue word, speaker, modality, and turn.",
        beatPlan: "",
        dialogueDesign: "",
        draft: dialogueDraft,
      }),
    });
    const validation = validateVisualEnhancement(dialogueDraft, visualDraft);
    if (!validation.ok) {
      throw new Error(`Visual enhancement failed validation: ${validation.errors.join(" ")}`);
    }
    await db.update(predefinedBulkRunItems).set({
      draftOutput: visualDraft,
      currentStage: "save",
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRunItems.id, item.id));
    await captureEnhancementSnapshot(run, item, visualDraft, "visual");
  }

  const currentTarget = await db.query.tabs.findFirst({ where: eq(tabs.id, run.predefinedTabId) });
  const currentSection = parseEpisodeSections(currentTarget?.content ?? null).find(
    (episode) => episode.sectionUid === item.savedSectionUid
  );
  if (!currentTarget || !currentSection || currentSection.hash !== item.plotHash) {
    throw new PredefinedBulkError(
      "SOURCE_CHANGED",
      `Episode ${item.episodeNumber} changed while enhancement was running. The writer's version was preserved.`,
      409
    );
  }
  const validation = validateDraft(visualDraft);
  if (validation) throw new Error(validation);
  const content = replaceEpisodeSectionContent({
    contentJson: currentTarget.content,
    sectionUid: item.savedSectionUid,
    draft: visualDraft,
  });
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  db.transaction((tx) => {
    tx.update(tabs).set({ content, updatedAt: now }).where(eq(tabs.id, currentTarget.id)).run();
    tx.update(documents).set({ updatedAt: now }).where(eq(documents.id, run.documentId)).run();
  });
  await checkpointVersion(run.documentId, currentTarget.id, content, run.createdBy);
  await capturePredefinedTiptapSnapshots({
    documentId: run.documentId,
    tabId: currentTarget.id,
    contentJson: content,
    sourceSurface: "predefined_tab",
    snapshotKind: "final_saved",
    createdBy: run.createdBy,
  });
  const completedAt = new Date();
  await db.update(predefinedBulkRunItems).set({
    status: "completed",
    currentStage: "complete",
    failureReason: null,
    completedAt,
    updatedAt: completedAt,
  }).where(eq(predefinedBulkRunItems.id, item.id));
}

async function runWorker(runId: string, controller: AbortController) {
  let run = await db.query.predefinedBulkRuns.findFirst({ where: eq(predefinedBulkRuns.id, runId) });
  if (!run || !["pending", "running"].includes(run.status)) return;
  await db.update(predefinedBulkRuns).set({
    status: "running", startedAt: run.startedAt ?? new Date(), failureReason: null, updatedAt: new Date(),
  }).where(eq(predefinedBulkRuns.id, runId));
  run = { ...run, status: "running", startedAt: run.startedAt ?? new Date() };
  const items = await db.query.predefinedBulkRunItems.findMany({
    where: eq(predefinedBulkRunItems.runId, runId), orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  for (const item of items) {
    if (controller.signal.aborted) return;
    if (["completed", "skipped", "cancelled"].includes(item.status)) continue;
    await db.update(predefinedBulkRuns).set({ currentEpisode: item.episodeNumber, updatedAt: new Date() }).where(eq(predefinedBulkRuns.id, runId));
    try {
      if (run.runKind === "feedback") {
        await processFeedbackItem(run, item, controller.signal);
      } else if (run.runKind === "enhance") {
        await processEnhancementItem(run, item, controller.signal);
      } else {
        await processItem(run, item, controller.signal);
      }
    } catch (error) {
      const liveRun = await db.query.predefinedBulkRuns.findFirst({ where: eq(predefinedBulkRuns.id, runId) });
      if (controller.signal.aborted || liveRun?.status === "cancelled") return;
      const reason = error instanceof Error ? error.message : "Bulk generation failed.";
      if (run.runKind === "feedback") {
        const completedAt = new Date();
        await db.update(predefinedBulkRunItems).set({
          status: "completed",
          currentStage: "complete",
          revisionStatus: "feedback_failed",
          failureReason: reason,
          completedAt,
          updatedAt: completedAt,
        }).where(eq(predefinedBulkRunItems.id, item.id));
        warnTrace("predefined_bulk.feedback_retained", {
          runId,
          episodeNumber: item.episodeNumber,
          reason,
        });
      } else {
      await db.update(predefinedBulkRunItems).set({ status: "failed", failureReason: reason, updatedAt: new Date() }).where(eq(predefinedBulkRunItems.id, item.id));
      await db.update(predefinedBulkRuns).set({ status: "paused", failureReason: reason, updatedAt: new Date() }).where(eq(predefinedBulkRuns.id, runId));
      warnTrace("predefined_bulk.paused", { runId, runKind: run.runKind, episodeNumber: item.episodeNumber, reason });
      return;
      }
    }
    const finished = await db.query.predefinedBulkRunItems.findMany({ where: eq(predefinedBulkRunItems.runId, runId) });
    await db.update(predefinedBulkRuns).set({
      completedItems: finished.filter((entry) => entry.status === "completed").length,
      skippedItems: finished.filter((entry) => entry.status === "skipped").length,
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRuns.id, runId));
  }
  const completedAt = new Date();
  await db.update(predefinedBulkRuns).set({
    status: "completed", currentEpisode: null, failureReason: null, completedAt, updatedAt: completedAt,
  }).where(eq(predefinedBulkRuns.id, runId));
  logEvent("predefined_bulk.completed", { runId, runKind: run.runKind, documentId: run.documentId, totalItems: run.totalItems });
}

export function startPredefinedBulkRun(runId: string) {
  if (activeWorkers.has(runId)) return;
  const controller = new AbortController();
  activeWorkers.set(runId, controller);
  void runWorker(runId, controller).finally(() => activeWorkers.delete(runId));
}

export async function approvePredefinedBulkRun(documentId: string, runId: string, userId: string) {
  const run = await db.query.predefinedBulkRuns.findFirst({
    where: and(eq(predefinedBulkRuns.id, runId), eq(predefinedBulkRuns.documentId, documentId)),
  });
  if (!run) throw new PredefinedBulkError("RUN_NOT_FOUND", "Bulk run not found.", 404);
  if (run.createdBy !== userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  if (run.workflowVersion < 2 || !["generate", "feedback"].includes(run.runKind)) {
    throw new PredefinedBulkError("LEGACY_RUN", "This historical run already used the legacy save workflow.", 409);
  }
  if (run.status === "approved") return getPredefinedBulkRun(documentId, runId);
  if (run.status !== "completed") {
    throw new PredefinedBulkError("RUN_INCOMPLETE", "Finish the complete staged batch before approval.", 409);
  }
  const items = await db.query.predefinedBulkRunItems.findMany({
    where: eq(predefinedBulkRunItems.runId, run.id),
    orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  if (!items.length || items.some((item) => item.status !== "completed" || !item.draftOutput || !item.generationRunId)) {
    throw new PredefinedBulkError("RUN_INCOMPLETE", "Every staged episode must have a complete draft and lineage before approval.", 409);
  }
  const [target, plotTab] = await Promise.all([
    db.query.tabs.findFirst({ where: eq(tabs.id, run.predefinedTabId) }),
    db.query.tabs.findFirst({ where: eq(tabs.id, run.plotTabId) }),
  ]);
  if (!target || !plotTab) throw new PredefinedBulkError("CANONICAL_TAB_MISSING", "Canonical tabs are unavailable.", 409);
  const existing = new Set(parseEpisodeSections(target.content).map((episode) => episode.episodeNumber));
  const conflicts = items.filter((item) => existing.has(item.episodeNumber)).map((item) => item.episodeNumber);
  if (conflicts.length) {
    throw new PredefinedBulkError(
      "SOURCE_CHANGED",
      `Predefined Episodes now contains Episode${conflicts.length === 1 ? "" : "s"} ${conflicts.join(", ")}. Review before approving the staged batch.`,
      409
    );
  }
  const livePlots = new Map(parseEpisodeSections(plotTab.content).map((episode) => [episode.episodeNumber, episode.hash]));
  const changedPlots = items
    .filter((item) => livePlots.get(item.episodeNumber) !== item.plotHash)
    .map((item) => item.episodeNumber);
  if (changedPlots.length) {
    throw new PredefinedBulkError(
      "SOURCE_CHANGED",
      `Microdrama Plot${changedPlots.length === 1 ? "" : "s"} ${changedPlots.join(", ")} changed after staging. Review before approval.`,
      409
    );
  }

  const sectionUids = new Map<number, string>();
  let content = target.content ?? JSON.stringify({ type: "doc", content: [] });
  for (const item of items) {
    const sectionUid = `anwsec_${nanoid(12)}`;
    sectionUids.set(item.episodeNumber, sectionUid);
    content = appendDraftToTiptap({
      contentJson: content,
      title: item.episodeTitle,
      draft: item.draftOutput ?? "",
      sectionUid,
      spineId: null,
      spineRevisionId: null,
      generationRunId: item.generationRunId ?? "",
    });
  }
  const approvedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  const versionId = nanoid(12);
  const approvalMetadata = JSON.stringify({
    sourceRunId: run.sourceRunId,
    approvedRunId: run.id,
    versionId,
    episodeNumbers: items.map((item) => item.episodeNumber),
    feedbackRun: run.runKind === "feedback",
  });
  let applied = false;
  db.transaction((tx) => {
    const current = tx.select({ status: predefinedBulkRuns.status })
      .from(predefinedBulkRuns)
      .where(eq(predefinedBulkRuns.id, run.id))
      .get();
    if (current?.status !== "completed") return;
    tx.update(tabs).set({ content, updatedAt: approvedAt }).where(eq(tabs.id, target.id)).run();
    tx.update(documents).set({ updatedAt: approvedAt }).where(eq(documents.id, run.documentId)).run();
    tx.insert(documentVersions).values({
      id: versionId,
      documentId: run.documentId,
      tabId: target.id,
      content,
      createdBy: userId,
      createdAt: approvedAt,
    }).run();
    for (const item of items) {
      tx.update(predefinedBulkRunItems).set({
        savedSectionUid: sectionUids.get(item.episodeNumber),
        updatedAt: approvedAt,
      }).where(eq(predefinedBulkRunItems.id, item.id)).run();
    }
    tx.update(predefinedBulkRuns).set({
      status: "approved",
      approvedBy: userId,
      approvedAt,
      approvalMetadata,
      updatedAt: approvedAt,
    }).where(eq(predefinedBulkRuns.id, run.id)).run();
    applied = true;
  });
  if (!applied) {
    const latest = await getPredefinedBulkRun(documentId, runId);
    if (latest.status === "approved") return latest;
    throw new PredefinedBulkError("RUN_INCOMPLETE", "The staged batch is no longer ready for approval.", 409);
  }
  await capturePredefinedTiptapSnapshots({
    documentId: run.documentId,
    tabId: target.id,
    contentJson: content ?? "",
    sourceSurface: "predefined_tab",
    snapshotKind: "final_saved",
    createdBy: userId,
  });
  logEvent("predefined_bulk.approved", {
    runId: run.id,
    documentId: run.documentId,
    episodeNumbers: items.map((item) => item.episodeNumber),
    versionId,
  });
  return getPredefinedBulkRun(documentId, runId);
}

export async function retryPredefinedBulkRun(documentId: string, runId: string, userId: string) {
  const run = await db.query.predefinedBulkRuns.findFirst({
    where: and(eq(predefinedBulkRuns.id, runId), eq(predefinedBulkRuns.documentId, documentId)),
  });
  if (!run) throw new PredefinedBulkError("RUN_NOT_FOUND", "Bulk run not found.", 404);
  if (run.createdBy !== userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  if (run.status !== "paused") throw new PredefinedBulkError("RUN_NOT_PAUSED", "Only a paused run can be resumed.", 409);
  const failed = await db.query.predefinedBulkRunItems.findFirst({
    where: and(eq(predefinedBulkRunItems.runId, runId), eq(predefinedBulkRunItems.status, "failed")),
    orderBy: [asc(predefinedBulkRunItems.positionIndex)],
  });
  if (failed) {
    const invalidDraftAtSave =
      failed.currentStage === "save" &&
      /generated draft|episode heading|did not contain a sequence|did not contain a visual beat|used import tags/i.test(
        failed.failureReason ?? ""
      );
    await db.update(predefinedBulkRunItems).set({
      status: "pending",
      currentStage: invalidDraftAtSave ? "draft" : failed.currentStage,
      draftOutput: invalidDraftAtSave ? null : failed.draftOutput,
      failureReason: null,
      updatedAt: new Date(),
    }).where(eq(predefinedBulkRunItems.id, failed.id));
  }
  await db.update(predefinedBulkRuns).set({ status: "pending", failureReason: null, updatedAt: new Date() }).where(eq(predefinedBulkRuns.id, runId));
  startPredefinedBulkRun(runId);
  return getPredefinedBulkRun(documentId, runId);
}

export async function cancelPredefinedBulkRun(documentId: string, runId: string, userId: string) {
  const run = await db.query.predefinedBulkRuns.findFirst({
    where: and(eq(predefinedBulkRuns.id, runId), eq(predefinedBulkRuns.documentId, documentId)),
  });
  if (!run) throw new PredefinedBulkError("RUN_NOT_FOUND", "Bulk run not found.", 404);
  if (run.createdBy !== userId) throw new PredefinedBulkError("FORBIDDEN", "Forbidden.", 403);
  if (["completed", "cancelled", "approved"].includes(run.status)) return getPredefinedBulkRun(documentId, runId);
  activeWorkers.get(runId)?.abort();
  const now = new Date();
  await db.update(predefinedBulkRunItems).set({ status: "cancelled", completedAt: now, updatedAt: now }).where(
    and(eq(predefinedBulkRunItems.runId, runId), inArray(predefinedBulkRunItems.status, ["pending", "running", "failed"]))
  );
  await db.update(predefinedBulkRuns).set({ status: "cancelled", currentEpisode: null, completedAt: now, updatedAt: now }).where(eq(predefinedBulkRuns.id, runId));
  return getPredefinedBulkRun(documentId, runId);
}

export async function recoverInterruptedPredefinedBulkRuns(): Promise<number> {
  const interrupted = await db.query.predefinedBulkRuns.findMany({
    where: inArray(predefinedBulkRuns.status, ["pending", "running"]),
  });
  if (!interrupted.length) return 0;
  const ids = interrupted.map((run) => run.id);
  const now = new Date();
  await db.update(predefinedBulkRunItems).set({
    status: "failed", failureReason: "The app restarted during this stage. Resume to retry it.", updatedAt: now,
  }).where(and(inArray(predefinedBulkRunItems.runId, ids), eq(predefinedBulkRunItems.status, "running")));
  await db.update(predefinedBulkRuns).set({
    status: "paused", failureReason: "The app restarted. Completed episodes are safe; resume to continue.", updatedAt: now,
  }).where(inArray(predefinedBulkRuns.id, ids));
  return interrupted.length;
}
