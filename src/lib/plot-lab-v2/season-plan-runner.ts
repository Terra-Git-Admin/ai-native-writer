import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { aiJobs, contentLineages, contentTextSnapshots, plotLabActions, plotLabMessages, plotLabSessions } from "@/lib/db/schema";
import { captureTextSnapshot } from "@/lib/lineage/content-lineage";
import type { PlotLabGenerationStage } from "@/lib/plot-lab-v2/contracts";
import { assertNoSupersededEntityLeak, episodeBatchById, episodeBatchForNumber, episodeNumbersForBatch, formatWriterDirectives, hydrateSeasonPlanDraft, landscapeChapterEndEpisode, lockSeasonPhaseDecisions, syncSeasonEpisodeWorkflow, upsertSeasonCheckpoint, type PlotLabSeasonPlanDraft, type SeasonArc, type SeasonEpisodeBatchId, type SeasonEpisodeGenerationIssue, type SeasonEpisodePlot, type SeasonOpeningBrief, type SeasonPhaseVersion, type SeasonPlanPhase, type SeasonPlanStep, type SeasonSpineMovement } from "@/lib/plot-lab-v2/season-plan-contracts";
import {
  generateIdeaVariant, generateSeasonIdeaPortfolio, generateSeasonIdeas, mapSeasonStory, planSeasonArcs, previewSpineRevision,
  resolveSeasonPlanGemini, writeSeasonArcEpisodes,
} from "@/lib/plot-lab-v2/season-plan-ai";
import { SEASON_PLAN_PROMPT_VERSION } from "@/lib/plot-lab-v2/season-plan-prompts";
import type { SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";
import { buildRecoveredArcPlan } from "@/lib/plot-lab-v2/season-plan-recovery";
import {
  isSeasonPlanPresetEnabled,
  PRESET_MODEL_ID,
  presetAdditionalIdeas,
  presetArcPlan,
  presetEpisodes,
  presetIdeaPortfolio,
  presetIdeaVariant,
  presetSpineRevision,
  presetStoryMap,
} from "@/lib/plot-lab-v2/season-plan-presets";

type JobMode = "spine" | "spine_revision" | "ideas" | "arcs" | "episodes" | "full" | "revision" | "additional_page" | "variant";
interface JobInput { mode: JobMode; startAt?: SeasonPlanStep; source: SeasonPlanSourcePacket; draft: PlotLabSeasonPlanDraft; actionId: string; instruction?: string; voiceTakeId?: string; targetIdeaId?: string; targetEpisodeNumbers?: number[]; batchId?: SeasonEpisodeBatchId; refreshCanon?: boolean; target?: { artifactType: string; artifactId: string; artifactVersion: number } }
interface TraceAttempt { stage: string; attempt: number; status: "completed" | "failed"; startedAt: string; completedAt: string; durationMs: number; modelId: string; promptVersion: string; input: unknown; output?: unknown; error?: { code: string; message: string } }

const running = new Set<string>();

export function routeInstruction(draft: PlotLabSeasonPlanDraft, orientation: SeasonPlanSourcePacket["orientation"]): string {
  if (!draft.flowType || !draft.routeStartEpisode) return "";
  if (draft.flowType === "pre_monet") {
    if (!draft.monetizationEpisode) return `PRE MONET ROUTE: Start at Episode ${draft.routeStartEpisode}. Choose the strongest earned monetization turn, make that episode the route endpoint, and do not plan later episodes.`;
    return `PRE MONET ROUTE: Plan only Episodes ${draft.routeStartEpisode}-${draft.monetizationEpisode}. Episode ${draft.monetizationEpisode} is the configured monetization turn and the route endpoint. Do not plan later episodes.`;
  }
  if (!draft.monetizationEpisode) return "";
  const routeScope = draft.routeEndEpisode
    ? `Plan only Episodes ${draft.routeStartEpisode}-${draft.routeEndEpisode}.`
    : orientation === "landscape"
      ? `Plan exactly one next chapter of 5-6 episode milestones beginning at Episode ${draft.routeStartEpisode}.`
      : `Plan the complete remaining season route beginning at Episode ${draft.routeStartEpisode} and continue through its natural ending.`;
  return `POST MONET ROUTE: Monetization already happened in canonical Episode ${draft.monetizationEpisode}. ${routeScope} All canonical episode numbers are immutable history. Do not backplan, revise, or add setup inside them, and do not create a new monetization plan.`;
}

function spineForRoute(draft: PlotLabSeasonPlanDraft, spine: SeasonSpineMovement[], orientation: SeasonPlanSourcePacket["orientation"]): SeasonSpineMovement[] {
  const start = draft.routeStartEpisode;
  const end = draft.routeEndEpisode;
  if (!start) return spine;
  const effectiveEnd = end ?? (orientation === "landscape" && draft.flowType === "post_monet" ? start + 5 : undefined);
  let scoped = spine
    .filter((movement) => movement.approximateEndEpisode >= start && (!effectiveEnd || movement.approximateStartEpisode <= effectiveEnd))
    .map((movement) => ({
      ...movement,
      approximateStartEpisode: Math.max(start, movement.approximateStartEpisode),
      approximateEndEpisode: effectiveEnd ? Math.min(effectiveEnd, movement.approximateEndEpisode) : movement.approximateEndEpisode,
      establishedByExistingEpisodes: false,
    }))
    .filter((movement) => movement.approximateEndEpisode >= movement.approximateStartEpisode)
    .map((movement, index) => ({ ...movement, order: index + 1 }));
  if (!scoped.length && draft.flowType === "post_monet" && spine.length) {
    const finalMovement = spine.at(-1)!;
    scoped = [{
      ...finalMovement,
      order: 1,
      approximateStartEpisode: start,
      approximateEndEpisode: orientation === "landscape" ? start + 4 : Math.max(30, start + 3),
      establishedByExistingEpisodes: false,
    }];
  }
  if (!scoped.length) throw new Error("Levi did not return a story spine inside the selected route range.");
  if (draft.flowType === "post_monet" && !end) {
    const finalMovement = scoped.at(-1)!;
    finalMovement.approximateEndEpisode = orientation === "landscape"
      ? landscapeChapterEndEpisode(start, finalMovement.approximateEndEpisode)
      : Math.max(finalMovement.approximateEndEpisode, 30, start);
  }
  return scoped;
}

function compactBriefSentence(value: string, maxWords = 26): string {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const sentence = words.slice(0, maxWords).join(" ").replace(/[,:;\-]+$/, "");
  if (!sentence) return "The opening pressure forces a choice that changes the story.";
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function refreshedOpeningBrief(draft: PlotLabSeasonPlanDraft, source: SeasonPlanSourcePacket): SeasonOpeningBrief | undefined {
  const boundary = source.continuationAnchorEpisode || 1;
  const openingMovement = draft.spine.find((movement) => movement.approximateStartEpisode <= boundary && movement.approximateEndEpisode >= boundary) ?? draft.spine[0];
  if (!openingMovement) return undefined;
  const brief = {
    openingMovementId: openingMovement.id,
    openingMovementVersion: openingMovement.artifactVersion,
    centralMovement: compactBriefSentence(openingMovement.whatChanges || openingMovement.irreversibleTurn),
    beatLines: draft.ideas.filter((idea) => idea.preference === "up").map((idea) => ({
      ideaId: idea.id,
      artifactVersion: idea.artifactVersion,
      activationWindow: idea.activationWindow,
      sentence: compactBriefSentence(idea.promise),
    })),
    latestAcceptedEpisode: source.latestAcceptedEpisode,
    approvedAt: new Date().toISOString(),
  };
  return { ...brief, contentHash: createHash("sha256").update(JSON.stringify(brief), "utf8").digest("hex") };
}

function errorInfo(error: unknown): { code: string; message: string; publicMessage: string; retryable: boolean } {
  const message = error instanceof Error ? error.message : String(error);
  if (/API key|decryptable|approved Gemini/i.test(message)) return { code: "PROVIDER_CONFIGURATION", message, publicMessage: message, retryable: false };
  if (/timeout|timed out|network|fetch/i.test(message)) return { code: "PROVIDER_TRANSIENT", message, publicMessage: "Gemini did not respond in time. Your work is safe; try this step again.", retryable: true };
  if (/episode range|incomplete episode|episode.*arc/i.test(message)) return { code: "INVALID_EPISODE_RANGE", message, publicMessage: "Levi could not finish one major arc's episodes. Completed arcs are safe; retry the unfinished arc.", retryable: true };
  if (/arc|thread|ending|range|climax|selected idea/i.test(message)) return { code: "INVALID_ARC_STRUCTURE", message, publicMessage: "Levi could not produce a complete major-arc map. Your shortlist is safe; try this step again.", retryable: true };
  return { code: "SEASON_PLAN_FAILED", message, publicMessage: "Levi could not finish this story-planning step. Your approved work is safe; try again.", retryable: true };
}

function appendTrace(jobId: string, attempt: TraceAttempt): void {
  db.transaction((tx) => {
    const row = tx.select({ attempts: aiJobs.stageAttemptsJson }).from(aiJobs).where(eq(aiJobs.id, jobId)).get();
    const attempts = row?.attempts ? JSON.parse(row.attempts) as TraceAttempt[] : [];
    tx.update(aiJobs).set({ stageAttemptsJson: JSON.stringify([...attempts, attempt]) }).where(eq(aiJobs.id, jobId)).run();
  });
}

async function traced<T>(jobId: string, stage: string, modelId: string, input: unknown, work: () => Promise<T>, attempt = 1): Promise<T> {
  const started = Date.now();
  try {
    const output = await work();
    appendTrace(jobId, { stage, attempt, status: "completed", startedAt: new Date(started).toISOString(), completedAt: new Date().toISOString(), durationMs: Date.now() - started, modelId, promptVersion: SEASON_PLAN_PROMPT_VERSION, input, output });
    return output;
  } catch (error) {
    const info = errorInfo(error);
    appendTrace(jobId, { stage, attempt, status: "failed", startedAt: new Date(started).toISOString(), completedAt: new Date().toISOString(), durationMs: Date.now() - started, modelId, promptVersion: SEASON_PLAN_PROMPT_VERSION, input, error: { code: info.code, message: info.message.slice(0, 100_000) } });
    throw error;
  }
}

async function writeEpisodes(jobId: string, input: { source: SeasonPlanSourcePacket; draft: PlotLabSeasonPlanDraft; arcs: SeasonArc[]; model: Awaited<ReturnType<typeof resolveSeasonPlanGemini>>; revisionInstruction?: string; targetEpisodeNumbers?: number[] }): Promise<{ episodes: SeasonEpisodePlot[]; issues: SeasonEpisodeGenerationIssue[]; generatedEpisodeNumbers: number[] }> {
  const guidance = formatWriterDirectives(input.draft.writerDirectives, input.draft.guidance);
  const existingNumbers = new Set(input.draft.episodes.map((episode) => episode.number));
  const targetNumbers = input.targetEpisodeNumbers?.length ? new Set(input.targetEpisodeNumbers) : undefined;
  const firstWritableEpisode = input.targetEpisodeNumbers?.length
    ? Math.min(...input.targetEpisodeNumbers)
    : input.draft.routeStartEpisode ?? Math.max(1, input.source.continuationEpisode);
  const shouldWrite = (number: number) => targetNumbers ? targetNumbers.has(number) : input.revisionInstruction ? true : !existingNumbers.has(number);
  const arcs = input.arcs.filter((arc) => (targetNumbers || arc.status !== "completed") && arc.endEpisode >= firstWritableEpisode && Array.from({ length: arc.endEpisode - Math.max(arc.startEpisode, firstWritableEpisode) + 1 }, (_, index) => Math.max(arc.startEpisode, firstWritableEpisode) + index).some(shouldWrite));
  const requests = arcs.flatMap((arc) => {
    const numbers = Array.from({ length: arc.endEpisode - Math.max(arc.startEpisode, firstWritableEpisode) + 1 }, (_, index) => Math.max(arc.startEpisode, firstWritableEpisode) + index).filter(shouldWrite);
    return Array.from({ length: Math.ceil(numbers.length / 5) }, (_, index) => ({ arc, numbers: numbers.slice(index * 5, index * 5 + 5) })).filter((request) => request.numbers.length);
  });
  let combined = [...input.draft.episodes];
  const issues: SeasonEpisodeGenerationIssue[] = [];
  const generatedNumbers = new Set<number>();
  for (const { arc, numbers } of requests) {
    const firstNumber = numbers[0];
    const lastNumber = numbers.at(-1)!;
    const priorContext = combined.filter((episode) => episode.number < firstNumber).slice(-2);
    const revisionContext = combined.filter((episode) => numbers.includes(episode.number) || episode.number === lastNumber + 1);
    const existingEpisodePlan = replaceEpisodes(priorContext, revisionContext);
    const stageName = `season_episode_writing_${arc.id}_${firstNumber}_${lastNumber}`;
    let missing = [...numbers];
    try {
      const written = await traced(jobId, stageName, input.model.modelId, { arcIds: [arc.id], requestedEpisodeNumbers: numbers, revisionInstruction: input.revisionInstruction, guidance, directiveIds: input.draft.writerDirectives.map((directive) => directive.id) }, () => isSeasonPlanPresetEnabled() ? Promise.resolve(presetEpisodes([arc], numbers, input.draft.ideas)) : writeSeasonArcEpisodes({ source: input.source, storyState: input.draft.storyState!, ideas: input.draft.ideas, arcs: [arc], allArcs: input.draft.arcs, guidance, writerDirectives: input.draft.writerDirectives, openingBrief: input.draft.openingBrief, model: input.model, existingEpisodes: existingEpisodePlan, threadPlan: input.draft.threadPlan, monetizationPlan: input.draft.monetizationPlan, monetizationEpisode: input.draft.monetizationEpisode, characterThreads: input.draft.characterThreads, revisionInstruction: input.revisionInstruction, requestedEpisodeNumbers: numbers }));
      const replacements = written.episodes.map((episode) => {
        const previous = combined.find((candidate) => candidate.number === episode.number);
        return { ...episode, artifactVersion: previous ? previous.artifactVersion + 1 : episode.artifactVersion || 1 };
      });
      combined = replaceEpisodes(combined, replacements);
      replacements.forEach((episode) => generatedNumbers.add(episode.number));
      missing = written.missingEpisodeNumbers;
      if (written.episodes.length) checkpoint(jobId, { ...input.draft, episodes: combined, status: "generating_episodes" });
    } catch {
      missing = [...numbers];
    }
    if (missing.length) {
      try {
        const repaired = await traced(jobId, `season_episode_repair_${arc.id}_${missing[0]}_${missing.at(-1)}`, input.model.modelId, { arcIds: [arc.id], requestedEpisodeNumbers: missing, guidance, directiveIds: input.draft.writerDirectives.map((directive) => directive.id) }, () => isSeasonPlanPresetEnabled() ? Promise.resolve(presetEpisodes([arc], missing, input.draft.ideas)) : writeSeasonArcEpisodes({ source: input.source, storyState: input.draft.storyState!, ideas: input.draft.ideas, arcs: [arc], allArcs: input.draft.arcs, guidance, writerDirectives: input.draft.writerDirectives, openingBrief: input.draft.openingBrief, model: input.model, existingEpisodes: combined.filter((episode) => episode.number < missing[0]).slice(-2), threadPlan: input.draft.threadPlan, monetizationPlan: input.draft.monetizationPlan, monetizationEpisode: input.draft.monetizationEpisode, characterThreads: input.draft.characterThreads, requestedEpisodeNumbers: missing, revisionInstruction: [input.revisionInstruction, "Generate only the missing episode slots. Preserve completed episodes and begin by engaging the nearest completed episode's exact outgoing pressure."].filter(Boolean).join("\n") }), 2);
        const replacements = repaired.episodes.map((episode) => {
          const previous = combined.find((candidate) => candidate.number === episode.number);
          return { ...episode, artifactVersion: previous ? previous.artifactVersion + 1 : episode.artifactVersion || 1 };
        });
        combined = replaceEpisodes(combined, replacements);
        replacements.forEach((episode) => generatedNumbers.add(episode.number));
        missing = repaired.missingEpisodeNumbers;
      } catch {
        // A technical retry may still fail. Preserve every completed episode and report only the missing slots.
      }
    }
    issues.push(...missing.map((episodeNumber) => ({ episodeNumber, arcId: arc.id, message: "Levi could not complete this episode yet.", attempts: 2 })));
  }
  await captureEpisodeLineage(jobId, input.draft, combined.filter((episode) => generatedNumbers.has(episode.number)), input.model.modelId);
  checkpoint(jobId, { ...input.draft, episodes: combined, episodeGenerationIssues: issues, status: "generating_episodes" });
  return { episodes: combined, issues, generatedEpisodeNumbers: [...generatedNumbers].sort((a, b) => a - b) };
}

async function captureEpisodeLineage(jobId: string, original: PlotLabSeasonPlanDraft, episodes: SeasonEpisodePlot[], modelId: string): Promise<void> {
  if (!episodes.length) return;
  const job = db.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get();
  if (!job?.plotLabSessionId) return;
  const messageIds = db.select({ id: plotLabMessages.id }).from(plotLabMessages).where(eq(plotLabMessages.actionId, (JSON.parse(job.inputSnapshotJson ?? "{}") as JobInput).actionId)).all().map((item) => item.id);
  const originalNumbers = new Set(original.episodes.map((episode) => episode.number));
  for (const episode of episodes) {
    try {
      const sectionUid = `${job.plotLabSessionId}:episode:${episode.number}`;
      const lineage = db.select({ id: contentLineages.id }).from(contentLineages).where(and(eq(contentLineages.documentId, job.documentId), eq(contentLineages.artifactType, "plot_lab_plot"), eq(contentLineages.sectionUid, sectionUid))).limit(1).get();
      const parent = lineage ? db.select({ id: contentTextSnapshots.id }).from(contentTextSnapshots).where(eq(contentTextSnapshots.lineageId, lineage.id)).orderBy(desc(contentTextSnapshots.createdAt)).limit(1).get() : undefined;
      const applicableDirectives = original.writerDirectives.filter((directive) => !directive.targetEpisodes?.length || directive.targetEpisodes.includes(episode.number) || directive.scope !== "target");
      await captureTextSnapshot({
        documentId: job.documentId,
        artifactType: "plot_lab_plot",
        sourceSurface: "plot_lab",
        snapshotKind: originalNumbers.has(episode.number) ? "interim_generation" : "first_generation",
        createdBy: job.createdBy,
        textRaw: episode.plot,
        episodeNumber: episode.number,
        episodeTitle: episode.title,
        sectionUid,
        sourceId: jobId,
        labRunId: `${job.plotLabSessionId}:episode:${episode.number}`,
        labTurnId: jobId,
        parentSnapshotId: originalNumbers.has(episode.number) ? parent?.id ?? null : null,
        matchConfidence: "high",
        matchReason: originalNumbers.has(episode.number) ? "plot_lab_revision" : "plot_lab_first_generation",
        metadata: {
          plotLabSessionId: job.plotLabSessionId,
          actionId: (JSON.parse(job.inputSnapshotJson ?? "{}") as JobInput).actionId,
          messageIds,
          directiveIds: applicableDirectives.map((directive) => directive.id),
          writerDirectives: applicableDirectives.map(({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId }) => ({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId })),
          voiceTakeIds: applicableDirectives.map((directive) => directive.voiceTakeId).filter(Boolean),
          artifactVersion: episode.artifactVersion,
          arcId: episode.arcId,
          selectedIdeaIds: episode.ideaIds,
          promptVersion: SEASON_PLAN_PROMPT_VERSION,
          modelId,
          author: "levi",
          mutationKind: originalNumbers.has(episode.number) ? "ai_revision" : "first_generation",
        },
      });
    } catch (error) {
      console.warn("Plot Lab episode lineage capture failed", { jobId, episodeNumber: episode.number, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

function replaceEpisodes(current: SeasonEpisodePlot[], replacements: SeasonEpisodePlot[]): SeasonEpisodePlot[] {
  const byNumber = new Map(current.map((episode) => [episode.number, episode]));
  for (const episode of replacements) byNumber.set(episode.number, episode);
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

function setStage(jobId: string, stage: PlotLabGenerationStage, status: PlotLabSeasonPlanDraft["status"]): void {
  const now = new Date();
  db.transaction((tx) => {
    const job = tx.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get();
    if (!job?.plotLabSessionId || !["pending", "running"].includes(job.status)) throw new Error("Season planning job is no longer active.");
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, job.plotLabSessionId), eq(plotLabSessions.activeJobId, jobId))).get();
    if (!row) throw new Error("Season planning session changed.");
    const draft = hydrateSeasonPlanDraft(JSON.parse(row.seasonPlanDraftJson ?? "{}"));
    tx.update(aiJobs).set({ status: "running", currentStage: stage, startedAt: job.startedAt ?? now }).where(eq(aiJobs.id, jobId)).run();
    tx.update(plotLabSessions).set({ phase: stage === "season_mapping" || stage === "season_arc_planning" ? "orchestrating" : stage === "season_episode_writing" ? "creative" : "reviewing", failedStage: null, revision: row.revision + 1, seasonPlanDraftJson: JSON.stringify({ ...draft, status, failure: undefined, updatedAt: now.toISOString() }), updatedAt: now }).where(eq(plotLabSessions.id, row.id)).run();
  });
}

function checkpoint(jobId: string, draft: PlotLabSeasonPlanDraft): void {
  const now = new Date();
  db.transaction((tx) => {
    const job = tx.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get();
    if (!job?.plotLabSessionId) throw new Error("Season planning job is missing its session.");
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, job.plotLabSessionId), eq(plotLabSessions.activeJobId, jobId))).get();
    if (!row) throw new Error("Season planning session changed.");
    tx.update(aiJobs).set({ stageCheckpointJson: JSON.stringify({ draft }) }).where(eq(aiJobs.id, jobId)).run();
    tx.update(plotLabSessions).set({ seasonPlanDraftJson: JSON.stringify({ ...draft, activeJobId: jobId, updatedAt: now.toISOString() }), revision: row.revision + 1, updatedAt: now }).where(eq(plotLabSessions.id, row.id)).run();
  });
}

function phaseContent(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, mode: JobMode): unknown {
  if (phase === "story_spine") return { storyState: mode === "spine_revision" && draft.spineRevisionPreview?.proposedStoryState ? draft.spineRevisionPreview.proposedStoryState : draft.storyState, spine: mode === "spine_revision" && draft.spineRevisionPreview ? draft.spineRevisionPreview.proposedSpine : draft.spine };
  if (phase === "story_beats") return { ideaPages: draft.ideaPages, ideas: draft.ideas };
  if (phase === "enriched_spine") return { arcs: draft.arcs, threadPlan: draft.threadPlan, characterThreads: draft.characterThreads, seasonPromise: draft.seasonPromise };
  return { episodes: draft.episodes, episodeGenerationIssues: draft.episodeGenerationIssues };
}

function versionForPhase(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, mode: JobMode, jobId: string, now: Date, author: SeasonPhaseVersion["author"], status: SeasonPhaseVersion["status"], voiceTakeId?: string): SeasonPhaseVersion {
  const parent = [...draft.phaseVersions].reverse().find((version) => version.phase === phase && version.status === "approved");
  const changedItemIds = phase === "story_spine" && draft.spineRevisionPreview
    ? draft.spineRevisionPreview.directlyChangedMovementIds
    : [];
  const preservedItemIds = phase === "story_spine" && draft.spineRevisionPreview
    ? draft.spineRevisionPreview.preservedMovementIds
    : [];
  return {
    id: randomUUID(),
    phase,
    parentVersionId: parent?.id,
    status,
    author,
    content: phaseContent(draft, phase, mode),
    changeSummary: inputSummary(mode, draft),
    preservedItemIds,
    changedItemIds,
    removedItemIds: [],
    jobId,
    voiceTakeId,
    createdAt: now.toISOString(),
  };
}

function inputSummary(mode: JobMode, draft: PlotLabSeasonPlanDraft): string {
  if (mode === "spine_revision") return draft.spineRevisionPreview?.explanation ?? "Revised the story spine.";
  if (mode === "additional_page") return "Added another Story beat batch.";
  if (mode === "arcs") return "Wove the selected Story beats into the episode plan.";
  if (mode === "revision") return "Revised the episode plan while preserving approved upstream phases.";
  if (mode === "episodes" || mode === "full") return "Built the episode plan from the enriched spine.";
  if (mode === "ideas" || mode === "variant") return "Generated Story beats against the approved spine.";
  return "Built the high-level story spine from the existing story.";
}

function comparablePhaseContent(value: unknown): string {
  return JSON.stringify(value, (key, item) => ["artifactVersion", "rating", "feedback", "generatedByJobId"].includes(key) ? undefined : item);
}

function addCompletionVersions(draft: PlotLabSeasonPlanDraft, input: JobInput, jobId: string, now: Date): PlotLabSeasonPlanDraft {
  const author: SeasonPhaseVersion["author"] = input.mode === "full" ? "autobuild" : "levi";
  const add = (current: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, status: SeasonPhaseVersion["status"], mode = input.mode): PlotLabSeasonPlanDraft => {
    const version = versionForPhase(current, phase, mode, jobId, now, author, status, input.voiceTakeId);
    const parent = version.parentVersionId ? current.phaseVersions.find((item) => item.id === version.parentVersionId) : undefined;
    if (status === "proposal" && parent && comparablePhaseContent(parent.content) === comparablePhaseContent(version.content)) {
      return { ...current, activePhase: phase, warnings: [...new Set([...current.warnings, `No changes were proposed for the ${phase.replaceAll("_", " ")}; the approved version remains in place.`])] };
    }
    return {
      ...current,
      activePhase: phase,
      phaseVersions: [
        ...current.phaseVersions.map((item) => item.phase === phase && item.status === "proposal" ? { ...item, status: "rejected" as const } : item),
        version,
      ],
    };
  };
  if (input.mode === "full") {
    const startAt = input.startAt ?? "story_spine";
    let next = draft;
    if (startAt === "story_spine") next = add(next, "story_spine", "approved", "spine");
    if (startAt !== "episode_plan") next = add(next, "story_beats", "approved", "ideas");
    return add(next, "enriched_spine", "approved", "arcs");
  }
  if (input.mode === "spine" || input.mode === "spine_revision") return add(draft, "story_spine", "proposal");
  if (["ideas", "additional_page", "variant"].includes(input.mode)) return add(draft, "story_beats", "approved");
  if (input.mode === "arcs") {
    return add(draft, "enriched_spine", "approved");
  }
  if (input.mode === "revision") return add(draft, "episode_plan", "proposal");
  return draft;
}

function applyEpisodeGenerationResult(
  draft: PlotLabSeasonPlanDraft,
  input: JobInput,
  generated: Awaited<ReturnType<typeof writeEpisodes>>,
): PlotLabSeasonPlanDraft {
  const now = new Date().toISOString();
  let next = syncSeasonEpisodeWorkflow({ ...draft, episodes: generated.episodes }, now);
  const generatedSet = new Set(generated.generatedEpisodeNumbers);
  const targetSet = new Set(input.targetEpisodeNumbers ?? generated.generatedEpisodeNumbers);
  const retainedIssues = draft.episodeGenerationIssues.filter((issue) => !targetSet.has(issue.episodeNumber));
  const episodeReviews = { ...next.episodeReviews };
  for (const episode of next.episodes) {
    if (!generatedSet.has(episode.number)) continue;
    episodeReviews[String(episode.number)] = { status: "unreviewed", artifactVersion: episode.artifactVersion, updatedAt: now };
  }
  const batchId = input.batchId ?? episodeBatchForNumber(next, generated.generatedEpisodeNumbers[0] ?? input.targetEpisodeNumbers?.[0] ?? -1)?.id ?? "first";
  next = {
    ...next,
    episodeReviews,
    episodeGenerationIssues: [...retainedIssues, ...generated.issues].sort((a, b) => a.episodeNumber - b.episodeNumber),
    episodeBatches: next.episodeBatches.map((batch) => batch.id === batchId ? {
      ...batch,
      status: generated.issues.length ? "review" : "approved",
      approvedAt: generated.issues.length ? undefined : now,
      publishedAt: undefined,
    } : batch),
  };
  return next;
}

function refreshCheckpointLineage(draft: PlotLabSeasonPlanDraft): PlotLabSeasonPlanDraft {
  const steps: SeasonPlanStep[] = ["story_spine", "story_beats", "episode_plan"];
  const phaseStep = (phase: SeasonPlanPhase): SeasonPlanStep => phase === "story_spine" ? "story_spine" : phase === "story_beats" ? "story_beats" : "episode_plan";
  return {
    ...draft,
    checkpoints: draft.checkpoints.map((checkpoint) => {
      const checkpointIndex = steps.indexOf(checkpoint.step);
      return {
        ...checkpoint,
        snapshot: {
          ...checkpoint.snapshot,
          phaseVersions: draft.phaseVersions.filter((version) => steps.indexOf(phaseStep(version.phase)) < checkpointIndex),
          lockedDecisions: draft.lockedDecisions.filter((decision) => steps.indexOf(phaseStep(decision.sourcePhase)) < checkpointIndex),
        },
      };
    }),
  };
}

function complete(jobId: string, input: JobInput, draft: PlotLabSeasonPlanDraft): void {
  assertNoSupersededEntityLeak(draft);
  const now = new Date();
  db.transaction((tx) => {
    const job = tx.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get();
    if (!job?.plotLabSessionId) throw new Error("Season planning job is missing its session.");
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, job.plotLabSessionId), eq(plotLabSessions.activeJobId, jobId))).get();
    if (!row) throw new Error("Season planning session changed.");
    const versionedDraft = refreshCheckpointLineage(addCompletionVersions(draft, input, jobId, now));
    const finalDraft = { ...versionedDraft, activeJobId: undefined, failedStage: undefined, failure: undefined, version: draft.version + 1, updatedAt: now.toISOString() };
    const latest = tx.select({ sequence: plotLabMessages.sequence }).from(plotLabMessages).where(eq(plotLabMessages.sessionId, row.id)).orderBy(desc(plotLabMessages.sequence)).limit(1).get();
    const applied = input.instruction?.trim() ? ` I applied your instruction from the ${finalDraft.activePhase.replaceAll("_", " ")} and carried its causal effects downstream.` : "";
    const content = (input.mode === "spine" ? "I built a provisional high-level story spine from the existing story." : input.mode === "spine_revision" ? "I prepared the requested spine change and its downstream impact for approval." : input.mode === "additional_page" ? "I added another page of spine-linked Story beats around your instruction." : input.mode === "variant" ? "I kept the theme and added a different spine-linked Story beat take beside the original." : input.mode === "arcs" || input.mode === "episodes" || input.mode === "revision" || input.mode === "full" ? "I finished the causal episode plan, including Story-beat setup and monetization handoffs." : "I created four pages of distinct Story beats against the complete spine.") + applied;
    tx.insert(plotLabMessages).values({ id: `${jobId}:levi`, sessionId: row.id, sequence: (latest?.sequence ?? 0) + 1, role: "levi", kind: "season_result", content, payloadJson: JSON.stringify({ mode: input.mode, seasonPlanVersion: finalDraft.version }), actionId: input.actionId, dependencyIdsJson: "[]", replayScope: "derived", createdAt: now }).run();
    tx.update(aiJobs).set({ status: "completed", resultJson: JSON.stringify({ seasonPlanVersion: finalDraft.version, finalDraft }), completedAt: now }).where(eq(aiJobs.id, jobId)).run();
    tx.update(plotLabActions).set({ status: "completed", responseJson: JSON.stringify({ seasonPlanVersion: finalDraft.version }), completedAt: now }).where(eq(plotLabActions.actionId, input.actionId)).run();
    tx.update(plotLabSessions).set({ phase: "complete", activeJobId: null, failedStage: null, seasonPlanDraftJson: JSON.stringify(finalDraft), seasonRouteDisposition: row.seasonRouteDisposition ?? "draft", seasonRouteLabel: row.seasonRouteLabel ?? "Story route 1", revision: row.revision + 1, updatedAt: now }).where(eq(plotLabSessions.id, row.id)).run();
  });
}

function fail(jobId: string, stage: PlotLabGenerationStage, error: unknown): void {
  const now = new Date(); const info = errorInfo(error);
  db.transaction((tx) => {
    const job = tx.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get(); if (!job?.plotLabSessionId) return;
    const row = tx.select().from(plotLabSessions).where(eq(plotLabSessions.id, job.plotLabSessionId)).get(); if (!row || row.activeJobId !== jobId) return;
    const draft = hydrateSeasonPlanDraft(JSON.parse(row.seasonPlanDraftJson ?? "{}"));
    const warning = [...new Set([...(draft.warnings ?? []).filter((item) => item !== info.publicMessage), info.publicMessage])];
    tx.update(aiJobs).set({ status: "failed", failureReason: info.publicMessage, currentStage: stage, completedAt: now }).where(eq(aiJobs.id, jobId)).run();
    tx.update(plotLabActions).set({ status: "failed", responseJson: JSON.stringify({ error: info.publicMessage, code: info.code }), completedAt: now }).where(eq(plotLabActions.jobId, jobId)).run();
    tx.update(plotLabSessions).set({ phase: "recoverable_error", failedStage: stage, activeJobId: null, seasonPlanDraftJson: JSON.stringify({ ...draft, status: "recoverable_error", activeJobId: undefined, failedStage: stage, warnings: warning, failure: { stage, code: info.code, message: info.publicMessage, retryable: info.retryable, repairAttempted: stage === "season_arc_planning" }, updatedAt: now.toISOString() }), revision: row.revision + 1, updatedAt: now }).where(eq(plotLabSessions.id, row.id)).run();
  });
}

async function run(jobId: string): Promise<void> {
  let stage: PlotLabGenerationStage = "season_mapping";
  try {
    const job = db.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get(); if (!job?.inputSnapshotJson || job.status !== "pending") return;
    const input = JSON.parse(job.inputSnapshotJson) as JobInput;
    let draft = hydrateSeasonPlanDraft(input.draft);
    const presetMode = isSeasonPlanPresetEnabled();
    const model = presetMode ? { modelId: PRESET_MODEL_ID, model: null as never } : await resolveSeasonPlanGemini();
    const writerGuidance = [routeInstruction(draft, input.source.orientation), formatWriterDirectives(draft.writerDirectives, draft.guidance)].filter(Boolean).join("\n");
    const startAt = input.startAt ?? "story_spine";
    const fullRunsSpine = input.mode === "full" && startAt === "story_spine";
    const fullRunsIdeas = input.mode === "full" && startAt !== "episode_plan";

    if (input.refreshCanon) {
      stage = "season_mapping";
      setStage(jobId, stage, "generating_spine");
      const mapped = await traced(jobId, "season_canon_refresh", model.modelId, { source: input.source, guidance: writerGuidance, preserveSpine: startAt !== "story_spine", preserveStoryBeats: startAt === "episode_plan" }, () => presetMode ? Promise.resolve(presetStoryMap(input.source, draft.endingEpisode, draft.flowType, draft.monetizationEpisode)) : mapSeasonStory({ source: input.source, model, guidance: writerGuidance, flowType: draft.flowType, monetizationEpisode: draft.monetizationEpisode, routeStartEpisode: draft.routeStartEpisode }));
      draft = {
        ...draft,
        storyState: mapped.storyState,
        spine: presetMode ? mapped.spine : draft.spine,
        sourceReceipt: input.source.receipt,
        sourceBaseline: input.source,
        openingBrief: startAt === "episode_plan" ? refreshedOpeningBrief(draft, input.source) : undefined,
        warnings: [...new Set([...draft.warnings, ...mapped.warnings])],
      };
      checkpoint(jobId, draft);
    }

    if (input.mode === "spine" || fullRunsSpine) {
      stage = "season_mapping"; setStage(jobId, stage, "generating_spine");
      const mapped = await traced(jobId, stage, model.modelId, { source: input.source, guidance: writerGuidance }, () => presetMode ? Promise.resolve(presetStoryMap(input.source, draft.endingEpisode, draft.flowType, draft.monetizationEpisode)) : mapSeasonStory({ source: input.source, model, guidance: writerGuidance, flowType: draft.flowType, monetizationEpisode: draft.monetizationEpisode, routeStartEpisode: draft.routeStartEpisode }));
      const recommended = new Set(mapped.recommendedIdeaIds);
      const ideas = input.mode === "full"
        ? mapped.ideas.map((idea) => ({ ...idea, preference: recommended.has(idea.id) ? "up" as const : "neutral" as const, selected: recommended.has(idea.id) }))
        : mapped.ideas;
      const ideaPages = mapped.pages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) }));
      const resolvedMonetizationEpisode = draft.flowType === "pre_monet" ? mapped.monetizationEpisode : draft.monetizationEpisode;
      const routeDraft = draft.flowType === "pre_monet"
        ? { ...draft, monetizationEpisode: resolvedMonetizationEpisode, routeEndEpisode: resolvedMonetizationEpisode, endingEpisode: resolvedMonetizationEpisode, recommendedEndingEpisode: resolvedMonetizationEpisode }
        : draft;
      const routeSpine = spineForRoute(routeDraft, mapped.spine, input.source.orientation);
      const lockedLandscapeChapterEnd = input.source.orientation === "landscape" && draft.flowType === "post_monet"
        ? routeSpine.at(-1)!.approximateEndEpisode
        : routeDraft.routeEndEpisode;
      const routeActivationWindow = draft.flowType === "post_monet" ? "post_monetization" as const : "pre_monetization" as const;
      const routeIdeas = ideas.map((idea) => ({ ...idea, activationWindow: routeActivationWindow, recommendedActivationWindow: routeActivationWindow }));
      const routePages = ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => routeIdeas.find((candidate) => candidate.id === idea.id) ?? idea) }));
      draft = { ...routeDraft, storyState: mapped.storyState, spine: routeSpine, ideaPages: routePages, ideas: routeIdeas, sourceReceipt: input.source.receipt, routeEndEpisode: lockedLandscapeChapterEnd, endingEpisode: lockedLandscapeChapterEnd ?? routeDraft.endingEpisode, recommendedEndingEpisode: lockedLandscapeChapterEnd ?? routeDraft.recommendedEndingEpisode, warnings: [...new Set([...draft.warnings, ...mapped.warnings])], status: input.mode === "spine" ? "spine_ready" : "generating_arcs" };
      if (input.mode === "full") {
        draft = lockSeasonPhaseDecisions(draft, "story_spine");
        draft = upsertSeasonCheckpoint(draft, "story_beats");
        draft = lockSeasonPhaseDecisions(draft, "story_beats");
        draft = upsertSeasonCheckpoint(draft, "episode_plan");
      }
      checkpoint(jobId, draft);
      if (input.mode === "spine") return complete(jobId, input, draft);
    }

    if (input.mode === "spine_revision") {
      stage = "season_mapping"; setStage(jobId, stage, "generating_spine");
      const spineRevisionPreview = await traced(jobId, "season_spine_revision", model.modelId, { instruction: input.instruction, target: input.target }, () => presetMode ? Promise.resolve(presetSpineRevision(draft.storyState!, draft.spine, input.instruction ?? "Revise the story spine.", input.target?.artifactType === "spine" ? input.target.artifactId : undefined)) : previewSpineRevision({ source: input.source, storyState: draft.storyState!, spine: draft.spine, instruction: input.instruction ?? "Revise the story spine.", targetMovementId: input.target?.artifactType === "spine" ? input.target.artifactId : undefined, model }));
      draft = { ...draft, spineRevisionPreview, status: "spine_ready" };
      return complete(jobId, input, draft);
    }

    if (input.mode === "ideas" || (fullRunsIdeas && !draft.ideas.length)) {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const storyState = draft.storyState!;
      const portfolio = await traced(jobId, "season_idea_portfolio", model.modelId, { storyState, spine: draft.spine, guidance: writerGuidance }, () => presetMode ? Promise.resolve(presetIdeaPortfolio(draft.spine)) : generateSeasonIdeaPortfolio({ storyState, spine: draft.spine, guidance: writerGuidance, model, orientation: input.source.orientation }));
      let ideaPages = portfolio.pages;
      let ideas = ideaPages.flatMap((page) => page.ideas);
      const routeActivationWindow = draft.flowType === "post_monet" ? "post_monetization" as const : "pre_monetization" as const;
      ideas = ideas.map((idea) => ({ ...idea, activationWindow: routeActivationWindow, recommendedActivationWindow: routeActivationWindow }));
      ideaPages = ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((candidate) => candidate.id === idea.id) ?? idea) }));
      if (input.mode === "full") {
        const chosen = new Set(portfolio.recommendedIdeaIds);
        ideas = ideas.map((idea) => ({ ...idea, preference: chosen.has(idea.id) ? "up" : "neutral", selected: chosen.has(idea.id) }));
        for (const page of ideaPages) page.ideas = page.ideas.map((idea) => ideas.find((item) => item.id === idea.id)!);
      }
      draft = { ...draft, ideaPages, ideas, warnings: [...new Set([...draft.warnings, ...portfolio.warnings])], status: input.mode === "ideas" ? "ideas_ready" : "generating_arcs" };
      if (input.mode === "full") {
        draft = lockSeasonPhaseDecisions(draft, "story_beats");
        draft = upsertSeasonCheckpoint(draft, "episode_plan");
      }
      checkpoint(jobId, draft);
      if (input.mode === "ideas") return complete(jobId, input, draft);
    }

    if (input.mode === "additional_page") {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const generated = await traced(jobId, "season_ideation_additional", model.modelId, { instruction: input.instruction, spine: draft.spine, priorIdeas: draft.ideas.map(({ title, promise }) => ({ title, promise })) }, () => presetMode ? Promise.resolve(presetAdditionalIdeas(draft.spine, input.instruction)) : generateSeasonIdeas({ storyState: draft.storyState!, spine: draft.spine, model, lane: "additional", instruction: input.instruction, priorIdeas: draft.ideas.map(({ title, promise }) => ({ title, promise })), orientation: input.source.orientation }));
      const pageNumber = draft.ideaPages.length + 1;
      const ideas = generated.map((idea, index) => ({ ...idea, id: `additional-${pageNumber}-${index + 1}` }));
      const page = { id: `idea-page-${pageNumber}`, title: input.instruction || "More ideas", lens: "additional" as const, instruction: input.instruction, ideas, generatedAt: new Date().toISOString() };
      draft = { ...draft, ideaPages: [...draft.ideaPages, page], ideas: [...draft.ideas, ...ideas], status: "ideas_ready" }; return complete(jobId, input, draft);
    }

    if (input.mode === "variant") {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const parent = draft.ideas.find((idea) => idea.id === input.targetIdeaId); if (!parent) throw new Error("The parent story idea no longer exists.");
      const variant = await traced(jobId, "season_idea_variant", model.modelId, { parent, instruction: input.instruction, spine: draft.spine }, () => presetMode ? Promise.resolve(presetIdeaVariant(parent)) : generateIdeaVariant({ parent, instruction: input.instruction ?? "Create a different take.", storyState: draft.storyState!, spine: draft.spine, model, orientation: input.source.orientation }));
      const pageIndex = draft.ideaPages.findIndex((page) => page.ideas.some((idea) => idea.id === parent.id));
      const pages = draft.ideaPages.map((page, index) => index === pageIndex ? { ...page, ideas: [...page.ideas, variant] } : page);
      draft = { ...draft, ideaPages: pages, ideas: [...draft.ideas, variant], status: "ideas_ready" }; return complete(jobId, input, draft);
    }

    if (input.mode === "arcs" || input.mode === "full") {
      stage = "season_arc_planning"; setStage(jobId, stage, "generating_arcs");
      const selectedIdeaIds = draft.ideas.filter((idea) => idea.preference === "up").map((idea) => idea.id);
      let planned: Awaited<ReturnType<typeof planSeasonArcs>>;
      try {
        const routeStartEpisode = draft.routeStartEpisode ?? Math.max(1, input.source.continuationEpisode);
        planned = await traced(jobId, stage, model.modelId, { selectedIdeaIds, spine: draft.spine, guidance: writerGuidance, directiveIds: draft.writerDirectives.map((directive) => directive.id), target: input.target, flowType: draft.flowType }, () => presetMode ? Promise.resolve(presetArcPlan(draft.storyState!, draft.spine, draft.ideas, selectedIdeaIds, routeStartEpisode)) : planSeasonArcs({ source: input.source, storyState: draft.storyState!, spine: draft.spine, ideas: draft.ideas, selectedIdeaIds, guidance: writerGuidance, writerDirectives: draft.writerDirectives, openingBrief: draft.openingBrief, flowType: draft.flowType, monetizationEpisode: draft.monetizationEpisode, routeStartEpisode, routeEndEpisode: draft.routeEndEpisode, model }));
      } catch (error) {
        const info = errorInfo(error);
        if (info.code === "PROVIDER_CONFIGURATION" || info.code === "PROVIDER_TRANSIENT") throw error;
        const recovered = buildRecoveredArcPlan({
          storyState: draft.storyState!,
          spine: draft.spine,
          ideas: draft.ideas,
          selectedIdeaIds,
          nextEpisode: draft.routeStartEpisode ?? Math.max(1, input.source.continuationEpisode),
        });
        planned = { result: recovered, warnings: recovered.warnings };
      }
      const result = planned.result;
      const routeArcs = result.arcs
        .filter((arc) => arc.endEpisode >= (draft.routeStartEpisode ?? 1) && (!draft.routeEndEpisode || arc.startEpisode <= draft.routeEndEpisode))
        .map((arc) => ({ ...arc, startEpisode: Math.max(arc.startEpisode, draft.routeStartEpisode ?? arc.startEpisode), endEpisode: draft.routeEndEpisode ? Math.min(arc.endEpisode, draft.routeEndEpisode) : arc.endEpisode }))
        .filter((arc) => arc.endEpisode >= arc.startEpisode)
        .map((arc, index) => ({ ...arc, order: index + 1, status: "planned" as const }));
      if (!routeArcs.length) throw new Error("Levi did not return an episode architecture inside the selected route range.");
      const firstEpisodeToWrite = routeArcs[0]?.startEpisode;
      const endingEpisode = draft.routeEndEpisode ?? routeArcs.at(-1)!.endEpisode;
      draft = syncSeasonEpisodeWorkflow({ ...draft, arcs: routeArcs, threadPlan: result.threadPlan, characterThreads: result.characterThreads, monetizationPlan: draft.flowType === "post_monet" ? undefined : result.monetizationPlan, seasonPromise: result.seasonPromise, startEpisode: firstEpisodeToWrite, endingEpisode, routeEndEpisode: endingEpisode, recommendedEndingEpisode: endingEpisode, endingExtensionRationale: result.endingExtensionRationale || undefined, warnings: [...new Set([...draft.warnings, ...planned.warnings])], status: "arcs_ready" });
      draft = lockSeasonPhaseDecisions(draft, "enriched_spine");
      checkpoint(jobId, draft);
    }

    if (input.mode === "episodes" || (input.mode === "full" && startAt === "episode_plan")) {
      stage = "season_episode_writing"; setStage(jobId, stage, "generating_episodes");
      const firstBatch = episodeBatchById(draft, "first");
      const targetEpisodeNumbers = input.targetEpisodeNumbers ?? (firstBatch ? episodeNumbersForBatch(firstBatch) : undefined);
      const batchId = input.batchId ?? "first";
      draft = { ...draft, episodeBatches: draft.episodeBatches.map((batch) => batch.id === batchId ? { ...batch, status: "generating" } : batch) };
      const generated = await writeEpisodes(jobId, { source: input.source, draft, arcs: draft.arcs.filter((arc) => arc.status !== "completed"), model, revisionInstruction: input.instruction, targetEpisodeNumbers });
      draft = applyEpisodeGenerationResult(draft, { ...input, targetEpisodeNumbers, batchId }, generated); checkpoint(jobId, draft);
    }

    if (input.mode === "revision") {
      stage = "season_episode_writing"; setStage(jobId, stage, "generating_episodes"); const preview = draft.revisionPreview!;
      const arcs = draft.arcs.filter((arc) => preview.affectedArcIds.includes(arc.id) && arc.status !== "completed");
      const revised = await writeEpisodes(jobId, { source: input.source, draft, arcs, model, revisionInstruction: preview.instruction });
      draft = { ...applyEpisodeGenerationResult(draft, input, revised), revisionPreview: undefined }; checkpoint(jobId, draft);
    }

    if (draft.episodeGenerationIssues.length) {
      draft = { ...draft, status: "review", warnings: [...new Set([...draft.warnings, `${draft.episodeGenerationIssues.length} episode${draft.episodeGenerationIssues.length === 1 ? "" : "s"} still need generation. Completed episodes were preserved.`])] };
      complete(jobId, input, draft);
      return;
    }

    draft = { ...draft, status: "review" }; complete(jobId, input, draft);
  } catch (error) { fail(jobId, stage, error); }
}

export function startSeasonPlanJob(jobId: string): void { if (running.has(jobId)) return; running.add(jobId); void run(jobId).finally(() => running.delete(jobId)); }
