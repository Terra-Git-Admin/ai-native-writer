import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/lib/db/schema";
import { aiJobs, plotLabActions, plotLabMessages, plotLabSessions } from "@/lib/db/schema";
import { hydrateSeasonPlanDraft } from "@/lib/plot-lab-v2/season-plan-contracts";

type Database = BetterSQLite3Database<typeof schema>;
export interface PlotLabClientEvent { event: string; ts: string; stage?: string; actionId?: string; jobId?: string; status?: string; code?: string }

function parse(value: string | null | undefined): unknown { if (!value) return null; try { return JSON.parse(value); } catch { return { parseError: true, value: value.slice(0, 100_000) }; } }
function iso(value: Date | null | undefined): string | null { return value ? value.toISOString() : null }
const secretKey = /api.?key|authorization|cookie|token|password|secret|credential|email|name/i;

export function redactPlotLabExport(value: unknown, key = ""): unknown {
  if (secretKey.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map((item) => redactPlotLabExport(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([childKey, child]) => [childKey, redactPlotLabExport(child, childKey)]));
  return value;
}

export function buildPlotLabSessionExport(input: { database: Database; documentId: string; sessionId: string; clientEvents?: PlotLabClientEvent[]; appBuild?: string }) {
  const session = input.database.select().from(plotLabSessions).where(eq(plotLabSessions.id, input.sessionId)).get();
  if (!session || session.documentId !== input.documentId) throw new Error("Plot Lab session not found.");
  const actions = input.database.select().from(plotLabActions).where(eq(plotLabActions.sessionId, session.id)).orderBy(asc(plotLabActions.createdAt)).all();
  const messages = input.database.select().from(plotLabMessages).where(eq(plotLabMessages.sessionId, session.id)).orderBy(asc(plotLabMessages.sequence)).all();
  const jobs = input.database.select().from(aiJobs).where(eq(aiJobs.plotLabSessionId, session.id)).orderBy(asc(aiJobs.createdAt)).all();
  const jobInputs = new Map(jobs.map((job) => [job.id, parse(job.inputSnapshotJson) as Record<string, unknown> | null]));
  const draft = hydrateSeasonPlanDraft(parse(session.seasonPlanDraftJson));
  const aiCalls = jobs.flatMap((job) => {
    const attempts = parse(job.stageAttemptsJson);
    return Array.isArray(attempts) ? attempts.map((attempt) => ({ jobId: job.id, ...attempt as Record<string, unknown> })) : [];
  });
  const decisionEvents = actions.map((action) => ({ id: action.actionId, type: action.actionKind, status: action.status, request: parse(action.requestJson), response: parse(action.responseJson), jobId: action.jobId, createdAt: action.createdAt.toISOString(), completedAt: iso(action.completedAt) }));
  const generationLinks = jobs.map((job) => {
    const jobInput = jobInputs.get(job.id) ?? {};
    const mode = String(jobInput.mode ?? "");
    const inputDraft = hydrateSeasonPlanDraft(jobInput.draft);
    const jobResult = parse(job.resultJson) as { finalDraft?: unknown } | null;
    const outputDraft = hydrateSeasonPlanDraft(jobResult?.finalDraft ?? jobInput.draft);
    const target = jobInput.target ?? (jobInput.targetIdeaId ? { artifactType: "idea", artifactId: jobInput.targetIdeaId } : null);
    const inputArtifactRefs = target ? [target] : mode === "arcs"
      ? inputDraft.ideas.filter((idea) => idea.preference === "up").map((idea) => ({ artifactType: "idea", artifactId: idea.id, artifactVersion: idea.artifactVersion }))
      : ["episodes", "revision"].includes(mode)
        ? inputDraft.arcs.filter((arc) => arc.status !== "completed").map((arc) => ({ artifactType: "arc", artifactId: arc.id, artifactVersion: arc.artifactVersion }))
        : [];
    const outputArtifactRefs = mode === "spine" || mode === "spine_revision"
      ? outputDraft.spine.map((movement) => ({ artifactType: "spine", artifactId: movement.id, artifactVersion: movement.artifactVersion }))
      : ["ideas", "additional_page", "variant"].includes(mode)
        ? outputDraft.ideas.map((idea) => ({ artifactType: "idea", artifactId: idea.id, artifactVersion: idea.artifactVersion }))
        : mode === "arcs"
          ? outputDraft.arcs.map((arc) => ({ artifactType: "arc", artifactId: arc.id, artifactVersion: arc.artifactVersion }))
          : ["episodes", "revision"].includes(mode)
            ? outputDraft.episodes.map((episode) => ({ artifactType: "episode", artifactId: String(episode.number), artifactVersion: episode.artifactVersion, parentArtifactId: episode.arcId }))
            : mode === "full"
              ? [
                  ...outputDraft.spine.map((movement) => ({ artifactType: "spine", artifactId: movement.id, artifactVersion: movement.artifactVersion })),
                  ...outputDraft.ideas.map((idea) => ({ artifactType: "idea", artifactId: idea.id, artifactVersion: idea.artifactVersion })),
                  ...outputDraft.arcs.map((arc) => ({ artifactType: "arc", artifactId: arc.id, artifactVersion: arc.artifactVersion })),
                  ...outputDraft.episodes.map((episode) => ({ artifactType: "episode", artifactId: String(episode.number), artifactVersion: episode.artifactVersion, parentArtifactId: episode.arcId })),
                ]
              : [];
    return {
      jobId: job.id,
      actionId: jobInput.actionId,
      mode,
      status: job.status,
      inputArtifactRefs,
      consumedMessageIds: messages.filter((message) => message.actionId === jobInput.actionId && message.role === "writer").map((message) => message.id),
      outputArtifactRefs,
    };
  });
  const currentRating = (type: string, id: string) => type === "idea" ? draft.ideas.find((item) => item.id === id)?.preference : type === "arc" ? draft.arcs.find((item) => item.id === id)?.rating : type === "episode" ? draft.episodes.find((item) => String(item.number) === id)?.rating : draft.sessionRating;
  const feedbackOutcomes = draft.feedbackEvents.map((event) => { const followups = generationLinks.filter((link) => link.inputArtifactRefs.some((ref) => (ref as { artifactType?: string; artifactId?: string }).artifactType === event.artifactType && (ref as { artifactId?: string }).artifactId === event.artifactId)); const current = currentRating(event.artifactType, event.artifactId); const outcome = current !== event.rating ? "superseded" : event.rating === "up" ? "accepted" : followups.some((item) => item.status === "completed") ? "pending" : event.rating === "down" ? "rejected" : "not-applied"; return { feedbackEventId: event.id, outcome, followupJobIds: followups.map((item) => item.jobId) }; });
  const timeline = [
    ...decisionEvents.map((event) => ({ at: event.createdAt, kind: "decision", ref: event.id, type: event.type, status: event.status })),
    ...messages.map((message) => ({ at: message.createdAt.toISOString(), kind: "message", ref: message.id, type: message.kind, role: message.role })),
    ...jobs.map((job) => ({ at: job.createdAt.toISOString(), kind: "job", ref: job.id, type: job.currentStage, status: job.status })),
    ...(input.clientEvents ?? []).map((event, index) => ({ at: event.ts, kind: "client", ref: `client-${index + 1}`, type: event.event, status: event.status })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    metadata: { app: "ai-native-writer", appBuild: input.appBuild ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local", environment: process.env.NODE_ENV ?? "development", documentId: input.documentId, sessionId: session.id },
    source: { sourceSnapshot: parse(session.sourceSnapshotJson), sourceHashes: parse(session.sourceHashesJson), receipt: draft.sourceReceipt },
    configuration: {
      mode: draft.mode,
      flowType: draft.flowType,
      monetizationEpisode: draft.monetizationEpisode,
      routeStartEpisode: draft.routeStartEpisode,
      routeEndEpisode: draft.routeEndEpisode,
      promptVersions: parse(session.promptVersionsJson),
      modelAssignments: parse(session.modelAssignmentsJson),
      trainingPackVersion: session.trainingPackVersion,
    },
    timeline,
    aiCalls,
    jobs: jobs.map((job) => ({ id: job.id, status: job.status, modelId: job.modelId, promptKind: job.promptKind, currentStage: job.currentStage, input: parse(job.inputSnapshotJson), checkpoint: parse(job.stageCheckpointJson), result: parse(job.resultJson), failureReason: job.failureReason, createdAt: job.createdAt.toISOString(), startedAt: iso(job.startedAt), completedAt: iso(job.completedAt) })),
    artifacts: { checkpoints: draft.checkpoints, lockedDecisions: draft.lockedDecisions, ideaPages: draft.ideaPages, ideas: draft.ideas, arcMaps: [{ version: draft.version, arcs: draft.arcs, threadPlan: draft.threadPlan, characterThreads: draft.characterThreads, seasonPromise: draft.seasonPromise }], episodes: draft.episodes },
    messages: messages.map((message) => ({ id: message.id, sequence: message.sequence, role: message.role, kind: message.kind, content: message.content, payload: parse(message.payloadJson), actionId: message.actionId, parentMessageId: message.parentMessageId, supersededAt: iso(message.supersededAt), createdAt: message.createdAt.toISOString() })),
    feedbackEvents: draft.feedbackEvents,
    feedbackOutcomes,
    decisionEvents,
    generationLinks,
    failures: jobs.filter((job) => job.status === "failed").map((job) => ({ jobId: job.id, stage: job.currentStage, reason: job.failureReason, attempts: parse(job.stageAttemptsJson) })),
    clientEvents: (input.clientEvents ?? []).slice(-500),
    finalState: draft,
    integrity: { counts: { actions: actions.length, messages: messages.length, jobs: jobs.length, aiCalls: aiCalls.length, ideas: draft.ideas.length, arcs: draft.arcs.length, episodes: draft.episodes.length, feedback: draft.feedbackEvents.length }, redactions: ["credentials", "authorization", "cookies", "tokens", "user email/name", "system prompt bodies"] },
  };
  const redacted = redactPlotLabExport(payload) as typeof payload;
  const hash = createHash("sha256").update(JSON.stringify(redacted), "utf8").digest("hex");
  return { ...redacted, integrity: { ...redacted.integrity, sha256: hash } };
}
