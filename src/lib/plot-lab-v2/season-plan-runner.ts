import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { aiJobs, plotLabActions, plotLabMessages, plotLabSessions } from "@/lib/db/schema";
import type { PlotLabGenerationStage } from "@/lib/plot-lab-v2/contracts";
import { hydrateSeasonPlanDraft, type PlotLabSeasonPlanDraft, type SeasonArc, type SeasonEpisodeGenerationIssue, type SeasonEpisodePlot, type SeasonPhaseVersion, type SeasonPlanPhase } from "@/lib/plot-lab-v2/season-plan-contracts";
import {
  critiqueSeasonArcs, generateIdeaVariant, generateSeasonIdeaPortfolio, generateSeasonIdeas, mapSeasonStory, planSeasonArcs, previewSpineRevision,
  resolveSeasonPlanGemini, reviewSeasonPlan, writeSeasonArcEpisodes,
} from "@/lib/plot-lab-v2/season-plan-ai";
import { SEASON_PLAN_PROMPT_VERSION } from "@/lib/plot-lab-v2/season-plan-prompts";
import type { SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";

type JobMode = "spine" | "spine_revision" | "ideas" | "arcs" | "episodes" | "full" | "revision" | "additional_page" | "variant";
interface JobInput { mode: JobMode; source: SeasonPlanSourcePacket; draft: PlotLabSeasonPlanDraft; actionId: string; instruction?: string; voiceTakeId?: string; targetIdeaId?: string; target?: { artifactType: string; artifactId: string; artifactVersion: number } }
interface TraceAttempt { stage: string; attempt: number; status: "completed" | "failed"; startedAt: string; completedAt: string; durationMs: number; modelId: string; promptVersion: string; input: unknown; output?: unknown; error?: { code: string; message: string } }

const running = new Set<string>();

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

async function writeEpisodes(jobId: string, input: { source: SeasonPlanSourcePacket; draft: PlotLabSeasonPlanDraft; arcs: SeasonArc[]; model: Awaited<ReturnType<typeof resolveSeasonPlanGemini>>; revisionInstruction?: string }): Promise<{ episodes: SeasonEpisodePlot[]; issues: SeasonEpisodeGenerationIssue[] }> {
  const existingNumbers = new Set(input.draft.episodes.map((episode) => episode.number));
  const firstWritableEpisode = (input.source.latestPlottedEpisode ?? 1) + 1;
  const arcs = input.arcs.filter((arc) => arc.status !== "completed" && arc.endEpisode >= firstWritableEpisode && (input.revisionInstruction || Array.from({ length: arc.endEpisode - Math.max(arc.startEpisode, firstWritableEpisode) + 1 }, (_, index) => Math.max(arc.startEpisode, firstWritableEpisode) + index).some((number) => !existingNumbers.has(number))));
  const requests = arcs.map((arc) => ({ arc, numbers: Array.from({ length: arc.endEpisode - Math.max(arc.startEpisode, firstWritableEpisode) + 1 }, (_, index) => Math.max(arc.startEpisode, firstWritableEpisode) + index).filter((number) => input.revisionInstruction || !existingNumbers.has(number)) }));
  const settled = await Promise.allSettled(requests.map(({ arc, numbers }) => traced(jobId, `season_episode_writing_${arc.id}`, input.model.modelId, { arcIds: [arc.id], requestedEpisodeNumbers: numbers, revisionInstruction: input.revisionInstruction, guidance: input.draft.guidance }, () => writeSeasonArcEpisodes({ source: input.source, storyState: input.draft.storyState!, ideas: input.draft.ideas, arcs: [arc], allArcs: input.draft.arcs, guidance: input.draft.guidance, model: input.model, existingEpisodes: input.draft.episodes, revisionInstruction: input.revisionInstruction, requestedEpisodeNumbers: numbers }))));
  const completed = settled.flatMap((result) => result.status === "fulfilled" ? result.value.episodes : []);
  let combined = replaceEpisodes(input.draft.episodes, completed);
  const missingByArc = requests.map(({ arc, numbers }, index) => ({ arc, numbers: settled[index].status === "fulfilled" ? settled[index].value.missingEpisodeNumbers : numbers })).filter((request) => request.numbers.length);
  if (completed.length) checkpoint(jobId, { ...input.draft, episodes: combined, status: "generating_episodes" });

  const repairs = await Promise.allSettled(missingByArc.map(({ arc, numbers }) => traced(jobId, `season_episode_repair_${arc.id}`, input.model.modelId, { arcIds: [arc.id], requestedEpisodeNumbers: numbers, guidance: input.draft.guidance }, () => writeSeasonArcEpisodes({ source: input.source, storyState: input.draft.storyState!, ideas: input.draft.ideas, arcs: [arc], allArcs: input.draft.arcs, guidance: input.draft.guidance, model: input.model, existingEpisodes: combined, requestedEpisodeNumbers: numbers, revisionInstruction: "Generate only the missing episode slots. Preserve all completed episodes and maintain the handoff from the nearest completed episode." }), 2)));
  const repaired = repairs.flatMap((result) => result.status === "fulfilled" ? result.value.episodes : []);
  combined = replaceEpisodes(combined, repaired);
  const issues = missingByArc.flatMap(({ arc, numbers }, index) => {
    const repairedNumbers = new Set(repairs[index]?.status === "fulfilled" ? repairs[index].value.episodes.map((episode) => episode.number) : []);
    return numbers.filter((number) => !repairedNumbers.has(number)).map((episodeNumber) => ({ episodeNumber, arcId: arc.id, message: "Levi could not complete this episode yet.", attempts: 2 }));
  });
  checkpoint(jobId, { ...input.draft, episodes: combined, episodeGenerationIssues: issues, status: "generating_episodes" });
  return { episodes: combined, issues };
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
  if (phase === "story_spine") return mode === "spine_revision" && draft.spineRevisionPreview ? draft.spineRevisionPreview.proposedSpine : draft.spine;
  if (phase === "story_beats") return { ideaPages: draft.ideaPages, ideas: draft.ideas };
  if (phase === "enriched_spine") return { arcs: draft.arcs, threadPlan: draft.threadPlan, seasonPromise: draft.seasonPromise };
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
    let next = add(draft, "story_spine", "approved", "spine");
    next = add(next, "story_beats", "approved", "ideas");
    next = add(next, "enriched_spine", "approved", "arcs");
    return add(next, "episode_plan", "proposal", "episodes");
  }
  if (input.mode === "spine" || input.mode === "spine_revision") return add(draft, "story_spine", "proposal");
  if (["ideas", "additional_page", "variant"].includes(input.mode)) return add(draft, "story_beats", "approved");
  if (input.mode === "arcs") {
    const next = add(draft, "enriched_spine", "approved");
    return add(next, "episode_plan", "proposal", "episodes");
  }
  return add(draft, "episode_plan", "proposal");
}

function complete(jobId: string, input: JobInput, draft: PlotLabSeasonPlanDraft): void {
  const now = new Date();
  db.transaction((tx) => {
    const job = tx.select().from(aiJobs).where(eq(aiJobs.id, jobId)).get();
    if (!job?.plotLabSessionId) throw new Error("Season planning job is missing its session.");
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, job.plotLabSessionId), eq(plotLabSessions.activeJobId, jobId))).get();
    if (!row) throw new Error("Season planning session changed.");
    const versionedDraft = addCompletionVersions(draft, input, jobId, now);
    const finalDraft = { ...versionedDraft, activeJobId: undefined, failedStage: undefined, failure: undefined, version: draft.version + 1, updatedAt: now.toISOString() };
    const latest = tx.select({ sequence: plotLabMessages.sequence }).from(plotLabMessages).where(eq(plotLabMessages.sessionId, row.id)).orderBy(desc(plotLabMessages.sequence)).limit(1).get();
    const content = input.mode === "spine" ? "I built a provisional five-movement story spine from the existing story." : input.mode === "spine_revision" ? "I prepared the requested spine change and its downstream impact for approval." : input.mode === "additional_page" ? "I added another page of Story beats around your instruction." : input.mode === "variant" ? "I kept the theme and added a different Story beat take beside the original." : input.mode === "arcs" || input.mode === "episodes" || input.mode === "revision" || input.mode === "full" ? "I finished the episode plan and reviewed continuity and payoff." : "I created four pages of distinct Story beats against the complete spine.";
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
    const input = JSON.parse(job.inputSnapshotJson) as JobInput; let draft = hydrateSeasonPlanDraft(input.draft); const model = await resolveSeasonPlanGemini();

    if (input.mode === "spine" || input.mode === "full") {
      stage = "season_mapping"; setStage(jobId, stage, "generating_spine");
      const mapped = await traced(jobId, stage, model.modelId, { source: input.source, guidance: draft.guidance }, () => mapSeasonStory({ source: input.source, model, guidance: draft.guidance }));
      draft = { ...draft, storyState: mapped.storyState, spine: mapped.spine, sourceReceipt: input.source.receipt, status: input.mode === "spine" ? "spine_ready" : "generating_ideas" }; checkpoint(jobId, draft);
      if (input.mode === "spine") return complete(jobId, input, draft);
    }

    if (input.mode === "spine_revision") {
      stage = "season_mapping"; setStage(jobId, stage, "generating_spine");
      const spineRevisionPreview = await traced(jobId, "season_spine_revision", model.modelId, { instruction: input.instruction, target: input.target }, () => previewSpineRevision({ source: input.source, storyState: draft.storyState!, spine: draft.spine, instruction: input.instruction ?? "Revise the story spine.", targetMovementId: input.target?.artifactType === "spine" ? input.target.artifactId : undefined, model }));
      draft = { ...draft, spineRevisionPreview, status: "spine_ready" };
      return complete(jobId, input, draft);
    }

    if (input.mode === "ideas" || input.mode === "full") {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const storyState = draft.storyState!;
      const ideaPages = await traced(jobId, "season_idea_portfolio", model.modelId, { storyState, spine: draft.spine, guidance: draft.guidance }, () => generateSeasonIdeaPortfolio({ source: input.source, storyState, spine: draft.spine, guidance: draft.guidance, model }));
      let ideas = ideaPages.flatMap((page) => page.ideas);
      if (input.mode === "full") {
        const chosen = new Set(ideaPages.slice(0, 3).map((page) => page.ideas[0]).filter(Boolean).map((idea) => idea.id));
        ideas = ideas.map((idea) => ({ ...idea, preference: chosen.has(idea.id) ? "up" : "neutral", selected: chosen.has(idea.id) }));
        for (const page of ideaPages) page.ideas = page.ideas.map((idea) => ideas.find((item) => item.id === idea.id)!);
      }
      draft = { ...draft, ideaPages, ideas, status: input.mode === "ideas" ? "ideas_ready" : "generating_arcs" }; checkpoint(jobId, draft);
      if (input.mode === "ideas") return complete(jobId, input, draft);
    }

    if (input.mode === "additional_page") {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const generated = await traced(jobId, "season_ideation_additional", model.modelId, { instruction: input.instruction, spine: draft.spine, priorIdeas: draft.ideas.map(({ title, promise }) => ({ title, promise })) }, () => generateSeasonIdeas({ source: input.source, storyState: draft.storyState!, spine: draft.spine, model, lane: "additional", instruction: input.instruction, priorIdeas: draft.ideas.map(({ title, promise }) => ({ title, promise })) }));
      const pageNumber = draft.ideaPages.length + 1;
      const ideas = generated.map((idea, index) => ({ ...idea, id: `additional-${pageNumber}-${index + 1}` }));
      const page = { id: `idea-page-${pageNumber}`, title: input.instruction || "More ideas", lens: "additional" as const, instruction: input.instruction, ideas, generatedAt: new Date().toISOString() };
      draft = { ...draft, ideaPages: [...draft.ideaPages, page], ideas: [...draft.ideas, ...ideas], status: "ideas_ready" }; return complete(jobId, input, draft);
    }

    if (input.mode === "variant") {
      stage = "season_ideation"; setStage(jobId, stage, "generating_ideas");
      const parent = draft.ideas.find((idea) => idea.id === input.targetIdeaId); if (!parent) throw new Error("The parent story idea no longer exists.");
      const variant = await traced(jobId, "season_idea_variant", model.modelId, { parent, instruction: input.instruction, spine: draft.spine }, () => generateIdeaVariant({ parent, instruction: input.instruction ?? "Create a different take.", storyState: draft.storyState!, spine: draft.spine, source: input.source, model }));
      const pageIndex = draft.ideaPages.findIndex((page) => page.ideas.some((idea) => idea.id === parent.id));
      const pages = draft.ideaPages.map((page, index) => index === pageIndex ? { ...page, ideas: [...page.ideas, variant] } : page);
      draft = { ...draft, ideaPages: pages, ideas: [...draft.ideas, variant], status: "ideas_ready" }; return complete(jobId, input, draft);
    }

    if (input.mode === "arcs" || input.mode === "full") {
      stage = "season_arc_planning"; setStage(jobId, stage, "generating_arcs");
      const selectedIdeaIds = draft.ideas.filter((idea) => idea.preference === "up").map((idea) => idea.id);
      let planned = await traced(jobId, stage, model.modelId, { selectedIdeaIds, spine: draft.spine, guidance: draft.guidance, target: input.target }, () => planSeasonArcs({ source: input.source, storyState: draft.storyState!, spine: draft.spine, ideas: draft.ideas, selectedIdeaIds, guidance: draft.guidance, model }));
      const critique = await traced(jobId, "season_arc_critic", model.modelId, planned.result, () => critiqueSeasonArcs({ result: planned.result, storyState: draft.storyState!, model }));
      const firstPassBlocking = planned.blockingFindings;
      let warnings = [...planned.warnings, ...(critique.valid ? [] : critique.findings)];
      const findings = [...firstPassBlocking, ...warnings];
      if (findings.length) {
        try {
          planned = await traced(jobId, "season_arc_repair", model.modelId, { invalidPlan: planned.result, findings }, () => planSeasonArcs({ source: input.source, storyState: draft.storyState!, spine: draft.spine, ideas: draft.ideas, selectedIdeaIds, guidance: draft.guidance, model, repair: { invalidPlan: planned.result, findings } }), 2);
          warnings = planned.warnings;
        } catch (error) {
          if (firstPassBlocking.length) throw error;
          warnings = [...warnings, "Levi could not refine every advisory point, so the complete first draft was preserved for your review."];
        }
      }
      if (planned.blockingFindings.length) throw new Error(`Arc validation failed after repair: ${planned.blockingFindings.join(" ")}`);
      const result = planned.result; const firstPlanned = result.arcs.find((arc) => arc.status !== "completed");
      const firstEpisodeToWrite = firstPlanned?.status === "current" ? (input.source.latestPlottedEpisode ?? 1) + 1 : firstPlanned?.startEpisode;
      draft = { ...draft, arcs: result.arcs, threadPlan: result.threadPlan, seasonPromise: result.seasonPromise, startEpisode: firstEpisodeToWrite, endingEpisode: result.endingEpisode, recommendedEndingEpisode: result.endingEpisode, warnings: [...new Set([...draft.warnings, ...warnings])], status: "generating_episodes" }; checkpoint(jobId, draft);
    }

    if (input.mode === "arcs" || input.mode === "episodes" || input.mode === "full") {
      stage = "season_episode_writing"; setStage(jobId, stage, "generating_episodes");
      const generated = await writeEpisodes(jobId, { source: input.source, draft, arcs: draft.arcs.filter((arc) => arc.status !== "completed"), model });
      draft = { ...draft, episodes: generated.episodes, episodeGenerationIssues: generated.issues }; checkpoint(jobId, draft);
    }

    if (input.mode === "revision") {
      stage = "season_episode_writing"; setStage(jobId, stage, "generating_episodes"); const preview = draft.revisionPreview!;
      const arcs = draft.arcs.filter((arc) => preview.affectedArcIds.includes(arc.id) && arc.status !== "completed");
      const revised = await writeEpisodes(jobId, { source: input.source, draft, arcs, model, revisionInstruction: preview.instruction });
      draft = { ...draft, episodes: replaceEpisodes(draft.episodes, revised.episodes), episodeGenerationIssues: revised.issues, revisionPreview: undefined }; checkpoint(jobId, draft);
    }

    if (draft.episodeGenerationIssues.length) {
      draft = { ...draft, status: "review", warnings: [...new Set([...draft.warnings, `${draft.episodeGenerationIssues.length} episode${draft.episodeGenerationIssues.length === 1 ? "" : "s"} still need generation. Completed episodes were preserved.`])] };
      complete(jobId, input, draft);
      return;
    }

    stage = "season_review"; setStage(jobId, stage, "generating_episodes");
    const [continuity, creative] = await Promise.all([
      traced(jobId, "season_review_continuity", model.modelId, { arcs: draft.arcs, episodes: draft.episodes }, () => reviewSeasonPlan({ storyState: draft.storyState!, ideas: draft.ideas, arcs: draft.arcs, episodes: draft.episodes, model, kind: "continuity" })),
      traced(jobId, "season_review_creative", model.modelId, { arcs: draft.arcs, episodes: draft.episodes }, () => reviewSeasonPlan({ storyState: draft.storyState!, ideas: draft.ideas, arcs: draft.arcs, episodes: draft.episodes, model, kind: "creative" })),
    ]);
    const findings = [...continuity.findings, ...creative.findings];
    const isLineageFinding = (message: string) => /idea id|beat id|tagged|mapping|mapped|wrong (?:story )?beat|thread payoff/i.test(message);
    const repairFindings = findings.filter((finding) => finding.severity === "blocking" || isLineageFinding(finding.message));
    const namedRepairArcIds = [...new Set(repairFindings.flatMap((finding) => finding.arcIds))];
    const repairAllPlannedArcs = repairFindings.some((finding) => !finding.arcIds.length);
    const repairArcIds = repairAllPlannedArcs ? draft.arcs.filter((arc) => arc.status !== "completed").map((arc) => arc.id) : namedRepairArcIds;
    if (repairArcIds.length) { stage = "season_repair"; setStage(jobId, stage, "generating_episodes"); const repairInstruction = repairFindings.map((finding) => finding.message).join(" "); const repairArcs = draft.arcs.filter((arc) => repairArcIds.includes(arc.id) && arc.status !== "completed"); const repaired = await writeEpisodes(jobId, { source: input.source, draft, arcs: repairArcs, model, revisionInstruction: repairInstruction }); draft = { ...draft, episodes: replaceEpisodes(draft.episodes, repaired.episodes), episodeGenerationIssues: repaired.issues, warnings: [...new Set([...draft.warnings, "Levi repaired continuity, payoff, or Story beat lineage issues before review."])] }; }
    const advisoryFindings = findings.filter((finding) => finding.severity === "advisory" && !isLineageFinding(finding.message));
    draft = { ...draft, status: "review", warnings: [...new Set([...draft.warnings, ...advisoryFindings.map((finding) => finding.message)])] }; complete(jobId, input, draft);
  } catch (error) { fail(jobId, stage, error); }
}

export function startSeasonPlanJob(jobId: string): void { if (running.has(jobId)) return; running.add(jobId); void run(jobId).finally(() => running.delete(jobId)); }
