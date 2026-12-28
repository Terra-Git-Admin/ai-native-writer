import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/lib/db/schema";
import { db } from "@/lib/db";
import { aiJobs, contentLineages, contentTextSnapshots, documents, documentVersions, plotLabActions, plotLabMessages, plotLabSessions, storySpineRevisions, storySpines, tabs } from "@/lib/db/schema";
import { captureMicrodramaPlotSpines, captureTextSnapshot } from "@/lib/lineage/content-lineage";
import { extractEpisodeSections, removeEpisodeSections } from "@/lib/editor/episode-sections";
import type { PlotLabSessionState } from "@/lib/plot-lab-v2/contracts";
import {
  MAX_SELECTED_STORY_BEATS,
  MIN_SELECTED_STORY_BEATS,
  SEASON_BEAT_TYPES,
  createEmptySeasonPlanDraft,
  episodeBatchById,
  episodeBatchForNumber,
  episodeNumbersForBatch,
  firstMissingEpisodeNumberAtOrAfter,
  missingEpisodeNumbers,
  hydrateSeasonPlanDraft,
  isSeasonPlanAction,
  lockSeasonPhaseDecisions,
  seasonStepForPhase,
  selectedStoryBeatIds,
  syncSeasonEpisodeWorkflow,
  upsertSeasonCheckpoint,
  type PlotLabSeasonPlanAction,
  type PlotLabSeasonPlanDraft,
  type SeasonPhaseVersion,
  type SeasonEpisodeBatchId,
  type SeasonOpeningBrief,
  type SeasonPlanPhase,
  type SeasonPlanConflict,
  type SeasonPlanCheckpoint,
  type SeasonPlanStep,
  type SeasonPlanFlowType,
  type SeasonWriterDirective,
} from "@/lib/plot-lab-v2/season-plan-contracts";
import { resolveSeasonPlanGemini } from "@/lib/plot-lab-v2/season-plan-ai";
import { compileSeasonPlanSource, type SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";
import { DrizzlePlotLabRepository } from "@/lib/plot-lab-v2/repository";
import { startSeasonPlanJob } from "@/lib/plot-lab-v2/season-plan-runner";
import { isPlotLabActionId } from "@/lib/plot-lab-v2/action-idempotency";
import {
  managedSectionHash,
  managedTaggedBlock,
  removeLegacyCandidateSections,
  removeManagedSections,
  unwrapAllManagedSections,
  upsertManagedSection,
} from "@/lib/plot-lab-v2/season-plan-managed-content";
import { SEASON_PLAN_PROMPT_VERSION } from "@/lib/plot-lab-v2/season-plan-prompts";
import { buildRecoveredArcPlan, reconcilePlanWithCanon } from "@/lib/plot-lab-v2/season-plan-recovery";
import { isSeasonPlanPresetEnabled, PRESET_MODEL_ID } from "@/lib/plot-lab-v2/season-plan-presets";

type Database = BetterSQLite3Database<typeof schema>;

export interface SeasonPlanEnvelope {
  actionId: string;
  expectedRevision: number;
  action: PlotLabSeasonPlanAction;
}

export class SeasonPlanServiceError extends Error {
  readonly code: "INVALID_ACTION" | "SESSION_STALE" | "ACTION_IN_PROGRESS" | "SOURCE_CONFLICT" | "AI_UNAVAILABLE" | "LOCKED_CHANGE_CONFIRMATION_REQUIRED";
  readonly status: number;

  constructor(code: SeasonPlanServiceError["code"], message: string, status = 422) {
    super(message);
    this.name = "SeasonPlanServiceError";
    this.code = code;
    this.status = status;
  }
}

async function resolveSeasonPlanModel() {
  if (isSeasonPlanPresetEnabled()) return { modelId: PRESET_MODEL_ID, model: null as never };
  try {
    return await resolveSeasonPlanGemini();
  } catch (error) {
    throw new SeasonPlanServiceError("AI_UNAVAILABLE", error instanceof Error ? error.message : "Levi's AI provider is unavailable.", 503);
  }
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function nonEmpty(value: unknown, max = 20_000): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function writerDirective(input: {
  instruction: string;
  sourcePhase: SeasonWriterDirective["sourcePhase"];
  now: Date;
  voiceTakeId?: string;
  confirmedLockedChange?: boolean;
  target?: { artifactType?: string; artifactId?: string };
  flowType?: SeasonPlanFlowType;
  scopeStartEpisode?: number;
  scopeEndEpisode?: number;
}): SeasonWriterDirective {
  const targetEpisodes = [...new Set([...input.instruction.matchAll(/episode\s*(\d+)/gi)].map((match) => Number(match[1])).filter((number) => Number.isInteger(number) && number > 0))];
  const targetEpisode = targetEpisodes[0];
  const explicitTransitions = [...input.instruction.matchAll(/(?:episode\s*)?(\d+)\s*(?:->|to|into|and\s+(?:the\s+)?(?:start|opening)\s+of)\s*(?:episode\s*)?(\d+)/gi)]
    .map((match) => ({ fromEpisode: Number(match[1]), toEpisode: Number(match[2]) }))
    .filter((item) => item.fromEpisode > 0 && item.toEpisode > 0);
  const durableCharacterOrCanonNote = /\b(character|canon|always|never|is not|isn't|does not|doesn't|do not|don't)\b/i.test(input.instruction);
  const transitionLanguage = /\b(cliffhanger|continue|continuity|opening|start of|end of|next episode|time jump)\b/i.test(input.instruction);
  const targetTransitions = explicitTransitions.length
    ? explicitTransitions
    : transitionLanguage && targetEpisodes.length > 1
      ? targetEpisodes.slice(0, -1).map((episode, index) => ({ fromEpisode: episode, toEpisode: targetEpisodes[index + 1] }))
      : [];
  const directiveKind: NonNullable<SeasonWriterDirective["directiveKind"]> = durableCharacterOrCanonNote
    ? /\b(character|trait|personality|motive|want|need)\b/i.test(input.instruction) ? "character" : "canon"
    : targetTransitions.length ? "transition"
      : targetEpisodes.length ? "episode"
        : "global_style";
  const scope = targetEpisodes.length || input.target?.artifactId ? "target" as const : input.sourcePhase === "start" || input.sourcePhase === "chat" ? "global" as const : "phase" as const;
  return {
    id: randomUUID(), instruction: input.instruction.trim(), sourcePhase: input.sourcePhase,
    targetArtifactType: input.target?.artifactType as SeasonWriterDirective["targetArtifactType"], targetArtifactId: input.target?.artifactId,
    targetEpisode, targetEpisodes, targetTransitions, directiveKind, scope,
    persistsDownstream: input.sourcePhase !== "episode_plan" || !targetEpisode || durableCharacterOrCanonNote,
    flowType: input.flowType, status: "active", scopeStartEpisode: input.scopeStartEpisode, scopeEndEpisode: input.scopeEndEpisode,
    confirmedLockedChange: input.confirmedLockedChange === true,
    voiceTakeId: input.voiceTakeId, createdAt: input.now.toISOString(),
  };
}

function directiveScope(draft: Pick<PlotLabSeasonPlanDraft, "flowType" | "routeStartEpisode" | "routeEndEpisode">) {
  return { flowType: draft.flowType, scopeStartEpisode: draft.routeStartEpisode, scopeEndEpisode: draft.routeEndEpisode };
}

function activeRouteDirectives(draft: PlotLabSeasonPlanDraft): SeasonWriterDirective[] {
  const canonical = new Set(draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? []);
  return draft.writerDirectives.filter((directive) => {
    if (directive.status === "archived") return false;
    if (directive.flowType && draft.flowType && directive.flowType !== draft.flowType) return false;
    if (directive.targetEpisodes?.some((episode) => canonical.has(episode))) return false;
    return true;
  });
}

function sourceForRoute(source: SeasonPlanSourcePacket, draft: PlotLabSeasonPlanDraft): SeasonPlanSourcePacket {
  const routeStartEpisode = draft.routeStartEpisode ?? source.continuationEpisode;
  const preceding = source.canonicalEpisodes.filter((episode) => episode.number < routeStartEpisode).at(-1);
  return {
    ...source,
    continuationEpisode: routeStartEpisode,
    continuationAnchorEpisode: preceding?.number ?? Math.max(0, routeStartEpisode - 1),
    latestAcceptedEpisode: preceding ? { number: preceding.number, text: preceding.text } : undefined,
    latestAcceptedEpisodes: source.canonicalEpisodes.filter((episode) => episode.number < routeStartEpisode).slice(-3),
  };
}

export function parseSeasonPlanEnvelope(value: unknown): SeasonPlanEnvelope | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const action = raw.action as Record<string, unknown> | undefined;
  if (!action || typeof action.kind !== "string" || !isSeasonPlanAction({ kind: action.kind })) return null;
  if (!isPlotLabActionId(String(raw.actionId ?? "")) || !Number.isInteger(raw.expectedRevision) || Number(raw.expectedRevision) < 0) {
    throw new SeasonPlanServiceError("INVALID_ACTION", "A valid action ID and session revision are required.");
  }
  switch (action.kind) {
    case "prepare_season_plan":
      if (!(["direct", "guided"] as unknown[]).includes(action.mode) || !nonEmpty(action.guidance, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose how you want to build and give Levi at least one priority.");
      break;
    case "begin_season_plan":
      if (!(["direct", "guided"] as unknown[]).includes(action.mode) || !["pre_monet", "post_monet"].includes(String(action.flowType)) || (action.flowType === "post_monet" && (!Number.isInteger(action.monetizationEpisode) || Number(action.monetizationEpisode) < 2)) || (action.guidance != null && typeof action.guidance !== "string")) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid Plot Lab route and Post Monet boundary.");
      break;
    case "preview_spine_revision":
      if (!nonEmpty(action.instruction, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Describe how the story spine should change.");
      break;
    case "edit_established_spine_summary":
      if (
        !nonEmpty(action.movementId, 200) ||
        !nonEmpty(action.title, 200) ||
        !nonEmpty(action.dramaticPurpose, 2_000) ||
        !nonEmpty(action.whatChanges, 2_000) ||
        !nonEmpty(action.dramaticQuestion, 2_000) ||
        !nonEmpty(action.irreversibleTurn, 2_000)
      ) throw new SeasonPlanServiceError("INVALID_ACTION", "Complete every story-grounded movement field before saving.");
      break;
    case "set_story_idea":
      if (!nonEmpty(action.ideaId, 200) || typeof action.selected !== "boolean") throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid story idea.");
      break;
    case "set_story_beat_timing":
      if (!nonEmpty(action.ideaId, 200) || !["pre_monetization", "post_monetization"].includes(String(action.activationWindow))) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid Story beat timing.");
      break;
    case "replace_story_idea_selection":
      if (!nonEmpty(action.addIdeaId, 200) || !nonEmpty(action.removeIdeaId, 200) || action.addIdeaId === action.removeIdeaId) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose the shortlisted Story beat to replace.");
      break;
    case "rate_story_idea":
      if (!nonEmpty(action.ideaId, 200) || !["up", "down", "neutral"].includes(String(action.rating)) || (action.note != null && typeof action.note !== "string")) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid idea rating.");
      break;
    case "rate_season_artifact":
      if (!["spine", "arc", "episode"].includes(String(action.artifactType)) || !nonEmpty(action.artifactId, 200) || !["up", "down", "neutral"].includes(String(action.rating))) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid story-plan rating.");
      break;
    case "rate_season_session":
      if (!["up", "down", "neutral"].includes(String(action.rating))) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid session rating.");
      break;
    case "request_idea_page":
      if (!nonEmpty(action.instruction, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Describe the ideas you want Levi to explore.");
      break;
    case "request_idea_variant":
      if (!nonEmpty(action.ideaId, 200) || !nonEmpty(action.instruction, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose an idea and describe the different take.");
      break;
    case "season_chat":
      if (!nonEmpty(action.text, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Add a message for Levi.");
      break;
    case "add_story_idea":
      if (!nonEmpty(action.title, 200) || !nonEmpty(action.promise, 2_000) || !SEASON_BEAT_TYPES.includes(action.beatType as (typeof SEASON_BEAT_TYPES)[number]) || !["pre_monetization", "post_monetization"].includes(String(action.activationWindow))) throw new SeasonPlanServiceError("INVALID_ACTION", "A title, story promise, beat type, and timing are required.");
      break;
    case "approve_story_arcs":
      if (action.guidanceByArc != null && typeof action.guidanceByArc !== "object") throw new SeasonPlanServiceError("INVALID_ACTION", "Arc guidance must be an object.");
      break;
    case "set_episode_review_status":
      if (!Number.isInteger(action.episodeNumber) || !["kept", "discarded"].includes(String(action.status)) || !Number.isInteger(action.expectedArtifactVersion)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a current episode and mark it Keep or Discard.");
      break;
    case "regenerate_discarded_episodes":
      if (!["first", "remaining"].includes(String(action.batchId)) || !nonEmpty(action.instruction, 5_000) || !action.expectedArtifactVersions || typeof action.expectedArtifactVersions !== "object" || Object.values(action.expectedArtifactVersions).some((version) => !Number.isInteger(version))) throw new SeasonPlanServiceError("INVALID_ACTION", "Review the batch and describe what Levi should change.");
      break;
    case "approve_episode_batch":
    case "publish_episode_batch_to_plots":
      if (!["first", "remaining"].includes(String(action.batchId))) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid episode batch.");
      if (action.kind === "publish_episode_batch_to_plots" && action.confirmReplaceExisting != null && typeof action.confirmReplaceExisting !== "boolean") throw new SeasonPlanServiceError("INVALID_ACTION", "Plot replacement confirmation must be explicit.");
      break;
    case "edit_episode_plot":
      if (!Number.isInteger(action.episodeNumber) || !nonEmpty(action.plot, 10_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose an episode and add its plot.");
      if (action.confirmLockedChange != null && typeof action.confirmLockedChange !== "boolean") throw new SeasonPlanServiceError("INVALID_ACTION", "Locked-change confirmation must be explicit.");
      break;
    case "submit_phase_feedback":
      if (!["story_spine", "story_beats", "enriched_spine", "episode_plan"].includes(String(action.phase)) || !nonEmpty(action.instruction, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a phase and describe the change you want.");
      if (action.voiceTakeId != null && !/^[A-Za-z0-9_-]{1,200}$/.test(String(action.voiceTakeId))) throw new SeasonPlanServiceError("INVALID_ACTION", "The voice recording reference is invalid.");
      if (action.confirmLockedChange != null && typeof action.confirmLockedChange !== "boolean") throw new SeasonPlanServiceError("INVALID_ACTION", "Locked-change confirmation must be explicit.");
      break;
    case "confirm_locked_decision_change":
      if (!nonEmpty(action.impactId, 200) || (action.confirmSourceRetcon != null && typeof action.confirmSourceRetcon !== "boolean")) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid locked-decision change to confirm.");
      break;
    case "cancel_locked_decision_change":
      if (!nonEmpty(action.impactId, 200)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid locked-decision change to cancel.");
      break;
    case "restart_post_monet_flow":
      if (!Number.isInteger(action.monetizationEpisode) || Number(action.monetizationEpisode) < 2 || action.confirmDeleteEpisodes !== true) throw new SeasonPlanServiceError("INVALID_ACTION", "Review and confirm the Post Monet deletion before restarting.");
      break;
    case "prepare_next_landscape_chapter":
      break;
    case "approve_phase_version":
    case "reject_phase_version":
      if (!["story_spine", "story_beats", "enriched_spine", "episode_plan"].includes(String(action.phase)) || !nonEmpty(action.versionId, 200)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid proposed version.");
      break;
    case "edit_phase_item":
      if (!["story_spine", "story_beats", "enriched_spine", "episode_plan"].includes(String(action.phase)) || !nonEmpty(action.itemId, 200) || !action.patch || typeof action.patch !== "object") throw new SeasonPlanServiceError("INVALID_ACTION", "Choose a valid item to edit.");
      if (action.confirmLockedChange != null && typeof action.confirmLockedChange !== "boolean") throw new SeasonPlanServiceError("INVALID_ACTION", "Locked-change confirmation must be explicit.");
      break;
    case "fork_season_route":
      if (!["story_spine", "story_beats", "enriched_spine", "episode_plan"].includes(String(action.phase)) || !nonEmpty(action.versionId, 200)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose the approved version to fork from.");
      break;
    case "import_candidate_edits":
      if (!nonEmpty(action.taggedText, 150_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Paste the edited candidate route to import it.");
      break;
    case "preview_season_revision":
      if (!nonEmpty(action.instruction, 5_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Describe the story change you want.");
      break;
    case "resolve_season_conflict":
      if (!nonEmpty(action.conflictId, 200) || !["keep_existing", "change_direction"].includes(String(action.resolution))) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose how to resolve the story conflict.");
      break;
  }
  return raw as unknown as SeasonPlanEnvelope;
}

function routeLabel(draft: PlotLabSeasonPlanDraft): string {
  return draft.spine[0]?.title ? `${draft.spine[0].title} route` : "Levi story route";
}

function decisionsTagged(draft: PlotLabSeasonPlanDraft, uid: string): string {
  const selected = draft.ideas.filter((idea) => idea.preference === "up");
  const body = [
    `[H2] ${routeLabel(draft)}`,
    `[P] ${draft.seasonPromise ?? "Approved full-series direction"}`,
    `[H3] Story spine`,
    ...draft.spine.map((movement) => `[P] ${movement.order}. ${movement.title} (Episodes ${movement.approximateStartEpisode}-${movement.approximateEndEpisode}) — ${movement.whatChanges}`),
    `[H3] Shortlisted Story beats`,
    ...selected.map((idea) => `[P] ${idea.title} [${idea.beatType.replaceAll("_", " / ")}; ${idea.activationWindow === "post_monetization" ? "after paywall" : "before / at paywall"}]: ${idea.promise}`),
    `[H3] Enriched spine`,
    ...draft.arcs.flatMap((arc) => [
      `[P] ${arc.order}. ${arc.title} (Episodes ${arc.startEpisode}-${arc.endEpisode})`,
      `[P] Starts with: ${arc.entryState}`,
      `[P] What changes: ${arc.seasonChange}`,
      `[P] Ends with: ${arc.exitState}`,
    ]),
    `[H3] Episode plan`,
    ...draft.episodes.map((episode) => `[P] Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""} — ${episode.plot}`),
  ].join("\n");
  return managedTaggedBlock(uid, "Levi candidate route", body);
}

function episodeSectionUid(sessionId: string, episodeNumber: number): string {
  return `${sessionId}:episode:${episodeNumber}`;
}

function episodeTagged(sessionId: string, episode: PlotLabSeasonPlanDraft["episodes"][number], monetizationTurn = false): string {
  void sessionId;
  return [
    `[H3] Episode ${episode.number}${monetizationTurn ? " · Monetization turn" : ""}${episode.title ? `: ${episode.title}` : ""}`,
    `[P] (Narrative Day: ${episode.narrativeDay} | Transition: ${episode.narrativeTransition})`,
    `[P] ${episode.plot}`,
  ].join("\n");
}

function phaseContent(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase): unknown {
  if (phase === "story_spine") return { storyState: draft.storyState, spine: draft.spine };
  if (phase === "story_beats") return { ideaPages: draft.ideaPages, ideas: draft.ideas };
  if (phase === "enriched_spine") return { arcs: draft.arcs, threadPlan: draft.threadPlan, characterThreads: draft.characterThreads, seasonPromise: draft.seasonPromise };
  return { episodes: draft.episodes, episodeGenerationIssues: draft.episodeGenerationIssues };
}

function latestPhaseVersion(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, status?: SeasonPhaseVersion["status"]): SeasonPhaseVersion | undefined {
  return [...draft.phaseVersions].reverse().find((version) => version.phase === phase && (!status || version.status === status));
}

function restorePhaseContent(draft: PlotLabSeasonPlanDraft, version: SeasonPhaseVersion): PlotLabSeasonPlanDraft {
  if (version.phase === "story_spine") {
    if (Array.isArray(version.content)) return { ...draft, spine: version.content as PlotLabSeasonPlanDraft["spine"] };
    const content = version.content as { storyState?: PlotLabSeasonPlanDraft["storyState"]; spine: PlotLabSeasonPlanDraft["spine"] };
    return { ...draft, storyState: content.storyState ?? draft.storyState, spine: content.spine ?? [] };
  }
  if (version.phase === "story_beats") {
    const content = version.content as { ideaPages: PlotLabSeasonPlanDraft["ideaPages"]; ideas: PlotLabSeasonPlanDraft["ideas"] };
    const ideas = (content.ideas ?? []).map((idea) => ({ ...idea, characterAnchorUses: idea.characterAnchorUses ?? [] }));
    const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));
    const ideaPages = (content.ideaPages ?? []).map((page) => ({
      ...page,
      ideas: (page.ideas ?? []).map((idea) => ideaById.get(idea.id) ?? { ...idea, characterAnchorUses: idea.characterAnchorUses ?? [] }),
    }));
    return { ...draft, ideas, ideaPages };
  }
  if (version.phase === "enriched_spine") {
    const content = version.content as { arcs: PlotLabSeasonPlanDraft["arcs"]; threadPlan: PlotLabSeasonPlanDraft["threadPlan"]; characterThreads?: PlotLabSeasonPlanDraft["characterThreads"]; seasonPromise?: string };
    return { ...draft, ...content, characterThreads: content.characterThreads ?? [] };
  }
  const content = version.content as { episodes: PlotLabSeasonPlanDraft["episodes"]; episodeGenerationIssues: PlotLabSeasonPlanDraft["episodeGenerationIssues"] };
  return { ...draft, ...content };
}

function approvePhaseVersion(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, versionId: string): PlotLabSeasonPlanDraft {
  const selected = draft.phaseVersions.find((version) => version.id === versionId && version.phase === phase && version.status === "proposal");
  if (!selected) throw new SeasonPlanServiceError("INVALID_ACTION", "That proposed phase version is no longer available.");
  return {
    ...restorePhaseContent(draft, selected),
    phaseVersions: draft.phaseVersions.map((version) => version.phase !== phase ? version : version.id === versionId ? { ...version, status: "approved" as const } : version.status === "approved" ? { ...version, status: "superseded" as const } : version),
    activePhase: phase,
  };
}

function recordWriterVersion(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, summary: string, now: Date): PlotLabSeasonPlanDraft {
  const parent = latestPhaseVersion(draft, phase, "approved");
  const version: SeasonPhaseVersion = {
    id: randomUUID(),
    phase,
    parentVersionId: parent?.id,
    status: "approved",
    author: "writer",
    content: phaseContent(draft, phase),
    changeSummary: summary,
    preservedItemIds: [],
    changedItemIds: [],
    removedItemIds: [],
    createdAt: now.toISOString(),
  };
  return {
    ...draft,
    phaseVersions: [
      ...draft.phaseVersions.map((item) => item.phase === phase && item.status === "approved" ? { ...item, status: "superseded" as const } : item),
      version,
    ],
    activePhase: phase,
  };
}

function forkDraftAtVersion(draft: PlotLabSeasonPlanDraft, version: SeasonPhaseVersion, now: Date): PlotLabSeasonPlanDraft {
  let next = restorePhaseContent(draft, version);
  if (version.phase === "story_spine") next = { ...next, ideaPages: [], ideas: [], arcs: [], threadPlan: [], characterThreads: [], episodes: [], episodeGenerationIssues: [], status: "spine_ready" };
  if (version.phase === "story_beats") next = { ...next, arcs: [], threadPlan: [], characterThreads: [], episodes: [], episodeGenerationIssues: [], status: "ideas_ready" };
  if (version.phase === "enriched_spine") next = { ...next, episodes: [], episodeGenerationIssues: [], status: "arcs_ready" };
  if (version.phase === "episode_plan") next = { ...next, status: "review" };
  return {
    ...next,
    activePhase: version.phase,
    phaseVersions: next.phaseVersions.map((item) => item.status === "proposal" ? { ...item, status: "rejected" as const } : item),
    routeProjection: { managedPlotSectionUids: [], managedPlotSectionHashes: {} },
    conflicts: [],
    warnings: [],
    activeJobId: undefined,
    failedStage: undefined,
    savedAt: undefined,
    version: next.version + 1,
    updatedAt: now.toISOString(),
  };
}

function recordTargetedDownFeedback(
  draft: PlotLabSeasonPlanDraft,
  target: { artifactType: "spine" | "idea" | "arc" | "episode"; artifactId: string; artifactVersion: number },
  note: string,
  now: Date,
): PlotLabSeasonPlanDraft {
  const event = {
    id: randomUUID(),
    artifactType: target.artifactType,
    artifactId: target.artifactId,
    artifactVersion: target.artifactVersion,
    rating: "down" as const,
    note: note.trim(),
    createdAt: now.toISOString(),
  };
  if (target.artifactType === "idea") {
    const current = draft.ideas.find((idea) => idea.id === target.artifactId);
    if (!current || current.artifactVersion !== target.artifactVersion) throw new SeasonPlanServiceError("SESSION_STALE", "That Story beat changed before your feedback was saved.", 409);
    const ideas = draft.ideas.map((idea) => idea.id === current.id ? { ...idea, preference: "down" as const, selected: false, feedback: event.note } : idea);
    return {
      ...draft,
      ideas,
      ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((candidate) => candidate.id === idea.id) ?? idea) })),
      feedbackEvents: [...draft.feedbackEvents, event],
      updatedAt: now.toISOString(),
    };
  }
  const current = target.artifactType === "spine"
    ? draft.spine.find((item) => item.id === target.artifactId)
    : target.artifactType === "arc"
      ? draft.arcs.find((item) => item.id === target.artifactId)
      : draft.episodes.find((item) => String(item.number) === target.artifactId);
  if (!current || current.artifactVersion !== target.artifactVersion) throw new SeasonPlanServiceError("SESSION_STALE", "That story item changed before your feedback was saved.", 409);
  return {
    ...draft,
    spine: draft.spine.map((item) => item.id === target.artifactId ? { ...item, rating: "down" as const, feedback: event.note } : item),
    arcs: draft.arcs.map((item) => item.id === target.artifactId ? { ...item, rating: "down" as const, feedback: event.note } : item),
    episodes: draft.episodes.map((item) => String(item.number) === target.artifactId ? { ...item, rating: "down" as const, feedback: event.note } : item),
    feedbackEvents: [...draft.feedbackEvents, event],
    updatedAt: now.toISOString(),
  };
}

function jobMode(action: PlotLabSeasonPlanAction, failedStage?: string): "spine" | "spine_revision" | "ideas" | "arcs" | "episodes" | "full" | "revision" | "additional_page" | "variant" | null {
  if (action.kind === "begin_season_plan") return action.mode === "direct" ? "full" : "spine";
  if (action.kind === "submit_phase_feedback") {
    if (action.phase === "story_spine") return "spine_revision";
    if (action.phase === "story_beats") return "additional_page";
    if (action.phase === "enriched_spine") return "arcs";
    return "revision";
  }
  if (action.kind === "approve_story_spine") return "ideas";
  if (action.kind === "preview_spine_revision") return "spine_revision";
  if (action.kind === "build_story_arcs") return "arcs";
  if (action.kind === "generate_episodes_from_story_beats") return "full";
  if (action.kind === "retry_missing_episodes") return "episodes";
  if (action.kind === "regenerate_discarded_episodes" || action.kind === "generate_remaining_episodes") return "episodes";
  if (action.kind === "apply_season_revision") return "revision";
  if (action.kind === "request_idea_page") return "additional_page";
  if (action.kind === "request_idea_variant") return "variant";
  if (action.kind === "retry_season_stage") {
    if (failedStage === "season_mapping") return "spine";
    if (failedStage === "season_ideation") return "ideas";
    if (failedStage === "season_arc_planning") return "arcs";
    return "episodes";
  }
  return null;
}

function statusFor(mode: NonNullable<ReturnType<typeof jobMode>>): PlotLabSeasonPlanDraft["status"] {
  if (mode === "spine" || mode === "spine_revision") return "generating_spine";
  if (mode === "ideas" || mode === "full" || mode === "additional_page" || mode === "variant") return "generating_ideas";
  if (mode === "arcs") return "generating_arcs";
  return "generating_episodes";
}

const SEASON_STEPS: SeasonPlanStep[] = ["story_spine", "story_beats", "episode_plan"];

function checkpointForStep(draft: PlotLabSeasonPlanDraft, step: SeasonPlanStep): SeasonPlanCheckpoint | undefined {
  return [...draft.checkpoints].reverse().find((checkpoint) => checkpoint.step === step);
}

function compactBriefSentence(value: string, maxWords = 26): string {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const sentence = words.slice(0, maxWords).join(" ").replace(/[,:;\-]+$/, "");
  if (!sentence) return "The opening pressure forces a choice that changes the story.";
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function approveOpeningBrief(draft: PlotLabSeasonPlanDraft, source: Awaited<ReturnType<typeof compileSeasonPlanSource>>, now: Date): SeasonOpeningBrief {
  const targetEpisode = source.continuationAnchorEpisode || 1;
  const openingMovement = draft.spine.find((movement) => movement.approximateStartEpisode <= targetEpisode && movement.approximateEndEpisode >= targetEpisode) ?? draft.spine[0];
  if (!openingMovement) throw new SeasonPlanServiceError("INVALID_ACTION", "Approve a story spine before locking the opening brief.");
  const selected = draft.ideas.filter((idea) => idea.preference === "up");
  const brief = {
    openingMovementId: openingMovement.id,
    openingMovementVersion: openingMovement.artifactVersion,
    centralMovement: compactBriefSentence(openingMovement.whatChanges || openingMovement.irreversibleTurn),
    beatLines: selected.map((idea) => ({
      ideaId: idea.id,
      artifactVersion: idea.artifactVersion,
      activationWindow: idea.activationWindow,
      sentence: compactBriefSentence(idea.promise),
    })),
    latestAcceptedEpisode: source.latestAcceptedEpisode,
    approvedAt: now.toISOString(),
  };
  return { ...brief, contentHash: createHash("sha256").update(JSON.stringify(brief), "utf8").digest("hex") };
}

function assertUsableCanonicalSource(source: SeasonPlanSourcePacket): void {
  if (!source.canonicalEpisodes.some((episode) => episode.number === 1)) {
    throw new SeasonPlanServiceError("INVALID_ACTION", "Microdrama Plots must contain Episode 1 before planning the remaining story.");
  }
  if (source.canonicalPlotIssues.length) {
    throw new SeasonPlanServiceError("INVALID_ACTION", source.canonicalPlotIssues.join(" "));
  }
}

function assertSourceStillMatches(expected: SeasonPlanSourcePacket, current: SeasonPlanSourcePacket): void {
  if (
    expected.receipt.sourceHash !== current.receipt.sourceHash ||
    expected.receipt.canonicalPlotsHash !== current.receipt.canonicalPlotsHash
  ) {
    throw new SeasonPlanServiceError("SOURCE_CONFLICT", "The Writer source changed after confirmation. Review the latest saved canon and try again.", 409);
  }
}

function adoptCurrentCanon(draft: PlotLabSeasonPlanDraft, source: SeasonPlanSourcePacket, now: Date): PlotLabSeasonPlanDraft {
  assertUsableCanonicalSource(source);
  const canonicalByNumber = new Map(source.canonicalEpisodes.map((episode) => [episode.number, episode]));
  const changedReceipt = draft.sourceReceipt?.canonicalPlotsHash !== source.receipt.canonicalPlotsHash;
  const episodes = draft.episodes.map((episode) => {
    const canonical = canonicalByNumber.get(episode.number);
    if (!canonical) return episode;
    const lines = canonical.text.split("\n");
    const heading = lines.shift()?.trim() ?? canonical.label;
    const plot = lines.join("\n").trim();
    const title = heading.replace(new RegExp(`^episode\\s*${episode.number}\\s*(?::|[-—])?\\s*`, "i"), "").trim() || undefined;
    const contentChanged = episode.plot.trim() !== plot || (episode.title ?? "") !== (title ?? "");
    return { ...episode, title, plot, writerEdited: true, artifactVersion: contentChanged ? episode.artifactVersion + 1 : episode.artifactVersion };
  });
  const episodeReviews = { ...draft.episodeReviews };
  for (const episode of episodes) {
    if (!canonicalByNumber.has(episode.number)) continue;
    episodeReviews[String(episode.number)] = { status: "source_locked", artifactVersion: episode.artifactVersion, updatedAt: now.toISOString() };
  }
  return reconcilePlanWithCanon({
    ...draft,
    episodes,
    episodeReviews,
    sourceReceipt: source.receipt,
    sourceBaseline: source,
    openingBrief: changedReceipt ? undefined : draft.openingBrief,
    updatedAt: now.toISOString(),
  }, source.canonicalEpisodes.map((episode) => episode.number));
}

function buildDecisionImpact(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, instruction: string, now: Date) {
  const earliestAffectedStep = seasonStepForPhase(phase);
  const checkpoint = checkpointForStep(draft, earliestAffectedStep);
  if (!checkpoint) throw new SeasonPlanServiceError("INVALID_ACTION", `The ${earliestAffectedStep.replaceAll("_", " ")} checkpoint is unavailable. Restart from scratch instead.`);
  const canonicalEpisodeNumbers = new Set(draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? []);
  const lockedEpisodeNumbers = [...new Set([...instruction.matchAll(/episode\s*(\d+)/gi)].map((match) => Number(match[1])).filter((episode) => canonicalEpisodeNumbers.has(episode)))];
  const phaseIndex = SEASON_STEPS.indexOf(earliestAffectedStep);
  const relevantPhases = phase === "story_spine" ? ["story_spine"] : phase === "story_beats" ? ["story_beats"] : ["enriched_spine", "episode_plan"];
  const relevantDecisions = draft.lockedDecisions.filter((item) => item.status === "active" && relevantPhases.includes(item.sourcePhase));
  const conflictingDecisionIds = relevantDecisions.filter((item) => {
    if (item.category !== "character") return true;
    const name = item.statement.split(":")[0]?.trim();
    return Boolean(name && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(instruction));
  }).map((item) => item.id);
  const sourceRetconLanguage = /\b(change|replace|rename|remove|retcon|not|isn't|wasn't|never)\b/i.test(instruction);
  const touchesAcceptedSource = sourceRetconLanguage && draft.lockedDecisions.some((item) => item.status === "active" && item.source === "accepted_source" && item.statement.split(":")[0]?.trim() && new RegExp(`\\b${item.statement.split(":")[0].trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(instruction));
  return {
    id: randomUUID(), instruction: instruction.trim(), sourcePhase: phase, earliestAffectedStep, checkpointId: checkpoint.id,
    affectedSteps: SEASON_STEPS.slice(phaseIndex), conflictingDecisionIds,
    requiresSourceRetcon: lockedEpisodeNumbers.length > 0 || touchesAcceptedSource,
    lockedEpisodeNumbers, createdAt: now.toISOString(),
  };
}

function episodeBatchOrThrow(draft: PlotLabSeasonPlanDraft, batchId: SeasonEpisodeBatchId) {
  const batch = episodeBatchById(draft, batchId);
  if (!batch) throw new SeasonPlanServiceError("INVALID_ACTION", "That episode batch is not available for this season.");
  return batch;
}

function buildRegenerationDecisionImpact(
  draft: PlotLabSeasonPlanDraft,
  batchId: SeasonEpisodeBatchId,
  instruction: string,
  targetEpisodeNumbers: number[],
  expectedArtifactVersions: Record<string, number>,
  now: Date,
) {
  const riskyLanguage = /\b(canon|retcon|change|replace|remove|rename|kill|resurrect|no longer|instead of|never happened|wasn't|isn't)\b/i.test(instruction);
  if (!riskyLanguage) return undefined;
  const normalized = instruction.toLocaleLowerCase();
  const active = draft.lockedDecisions.filter((decision) => decision.status === "active");
  let conflictingDecisionIds = active.filter((decision) => {
    const subject = decision.statement.split(":")[0]?.trim().toLocaleLowerCase();
    if (subject && subject.length > 2 && normalized.includes(subject)) return true;
    const words = decision.statement.toLocaleLowerCase().match(/[a-z0-9']{5,}/g) ?? [];
    return words.some((word) => normalized.includes(word));
  }).map((decision) => decision.id);
  if (!conflictingDecisionIds.length && /\b(canon|retcon)\b/i.test(instruction)) conflictingDecisionIds = active.map((decision) => decision.id);
  const base = buildDecisionImpact(draft, "episode_plan", instruction, now);
  return {
    ...base,
    conflictingDecisionIds,
    resumeAction: "regenerate_discarded" as const,
    batchId,
    targetEpisodeNumbers,
    expectedArtifactVersions,
  };
}

function phaseItemEditInstruction(
  phase: SeasonPlanPhase,
  itemId: string,
  patch: Record<string, string | undefined>,
): string {
  const changes = Object.entries(patch)
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([field, value]) => `${field.replaceAll(/([A-Z])/g, " $1").toLowerCase()}: ${value!.trim()}`);
  return `Revise ${phase.replaceAll("_", " ")} item ${itemId}. ${changes.join("; ")}`.trim();
}

function revisionPreview(draft: PlotLabSeasonPlanDraft, instruction: string) {
  const explicit = [...instruction.matchAll(/episode\s*(\d+)/gi)].map((match) => Number(match[1])).filter(Number.isFinite);
  const target = explicit.length ? Math.min(...explicit) : undefined;
  const canonicalEpisodeNumbers = draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? [];
  const firstUnlocked = missingEpisodeNumbers(canonicalEpisodeNumbers, draft.endingEpisode ?? Math.max(...canonicalEpisodeNumbers, 1) + 1, 2)[0] ?? (draft.endingEpisode ?? 1) + 1;
  const first = target
    ? target < firstUnlocked ? firstUnlocked : Math.max(firstUnlocked, Math.min(target, draft.startEpisode ?? firstUnlocked))
    : draft.startEpisode ?? draft.episodes[0]?.number ?? firstUnlocked;
  const last = draft.endingEpisode ?? draft.episodes.at(-1)?.number ?? first;
  const affected = draft.arcs.filter((arc) => arc.endEpisode >= first).map((arc) => arc.id);
  return {
    instruction: instruction.trim(),
    firstAffectedEpisode: first,
    lastAffectedEpisode: last,
    affectedArcIds: affected,
    explanation: target
      ? `Levi will work backward from Episode ${target}, revise the necessary unlocked setup from Episode ${first}, and carry the consequences through Episode ${last}.`
      : `This changes Episode ${first} and carries the consequences through Episode ${last}.`,
  };
}

function mentionsLockedEpisode(instruction: string, canonicalEpisodeNumbers: Iterable<number>): number[] {
  const canonical = new Set(canonicalEpisodeNumbers);
  return [...instruction.matchAll(/episode\s*(\d+)/gi)]
    .map((match) => Number(match[1]))
    .filter((episode) => Number.isFinite(episode) && canonical.has(episode));
}

function lockedCanonInstructionMismatch(instruction: string, canonicalEpisodeNumbers: number[]): number[] | "canon" | null {
  const text = instruction.trim();
  if (!text) return null;
  const asksForCanonChange = /\b(?:change|rewrite|revise|redo|replace|remove|delete|retcon|alter|override)\b.{0,40}\b(?:canon|canonical|locked|existing)\b|\b(?:canon|canonical|locked)\b.{0,40}\b(?:change|rewrite|revise|redo|replace|remove|delete|retcon|alter|override)\b/i.test(text);
  const mutationLanguage = /\b(?:change|rewrite|revise|redo|replace|remove|delete|retcon|alter|override|fix|add|make|give|move|turn|needs?|should|must)\b/i;
  const preservationOnly = /\b(?:preserve|keep|respect|unchanged|do not change|don't change|continue from|build (?:on|from))\b/i;
  const locked = new Set(canonicalEpisodeNumbers);
  const affected = text
    .split(/(?<=[.!?\n])\s*/)
    .flatMap((sentence) => {
      if (!mutationLanguage.test(sentence) || (preservationOnly.test(sentence) && !/\b(?:but|instead|except)\b/i.test(sentence))) return [];
      return [...sentence.matchAll(/episode\s*(\d+)/gi)]
        .map((match) => Number(match[1]))
        .filter((episode) => locked.has(episode));
    });
  const unique = [...new Set(affected)].sort((left, right) => left - right);
  if (unique.length) return unique;
  return asksForCanonChange ? "canon" : null;
}

async function ensureSession(database: Database, input: { documentId: string; userId: string; isAdmin: boolean; expectedRevision: number; action: PlotLabSeasonPlanAction }): Promise<PlotLabSessionState> {
  const repository = new DrizzlePlotLabRepository(database);
  const existing = await repository.getActiveSession(input.documentId, input.userId, input.isAdmin);
  if (existing) return existing;
  if (!["prepare_season_plan", "begin_season_plan"].includes(input.action.kind) || input.expectedRevision !== 0) throw new SeasonPlanServiceError("SESSION_STALE", "Start a new Plot Lab session first.", 409);
  const document = database.select({ orientation: documents.orientation }).from(documents).where(eq(documents.id, input.documentId)).get();
  if (!document) throw new SeasonPlanServiceError("SESSION_STALE", "The document no longer exists.", 404);
  return repository.createIntakeSession({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, sessionId: randomUUID(), orientation: document.orientation });
}

async function captureWriterEpisodeLineage(input: { documentId: string; userId: string; sessionId: string; actionId: string; draft: PlotLabSeasonPlanDraft; episodes: PlotLabSeasonPlanDraft["episodes"] }): Promise<void> {
  for (const episode of input.episodes) {
    try {
      const sectionUid = episodeSectionUid(input.sessionId, episode.number);
      const lineage = db.select({ id: contentLineages.id }).from(contentLineages).where(and(eq(contentLineages.documentId, input.documentId), eq(contentLineages.artifactType, "plot_lab_plot"), eq(contentLineages.sectionUid, sectionUid))).limit(1).get();
      const parent = lineage ? db.select({ id: contentTextSnapshots.id }).from(contentTextSnapshots).where(eq(contentTextSnapshots.lineageId, lineage.id)).orderBy(desc(contentTextSnapshots.createdAt)).limit(1).get() : undefined;
      const applicableDirectives = input.draft.writerDirectives.filter((directive) => !directive.targetEpisodes?.length || directive.targetEpisodes.includes(episode.number) || directive.scope !== "target");
      await captureTextSnapshot({
        documentId: input.documentId,
        artifactType: "plot_lab_plot",
        sourceSurface: "plot_lab",
        snapshotKind: "interim_generation",
        createdBy: input.userId,
        textRaw: episode.plot,
        episodeNumber: episode.number,
        episodeTitle: episode.title,
        sectionUid,
        sourceId: input.actionId,
        labRunId: `${input.sessionId}:episode:${episode.number}`,
        labTurnId: input.actionId,
        parentSnapshotId: parent?.id ?? null,
        matchConfidence: "high",
        matchReason: "plot_lab_writer_edit",
        metadata: {
          plotLabSessionId: input.sessionId,
          actionId: input.actionId,
          messageIds: [`${input.actionId}:writer`],
          directiveIds: applicableDirectives.map((directive) => directive.id),
          writerDirectives: applicableDirectives.map(({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId }) => ({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId })),
          voiceTakeIds: applicableDirectives.map((directive) => directive.voiceTakeId).filter(Boolean),
          artifactVersion: episode.artifactVersion,
          arcId: episode.arcId,
          selectedIdeaIds: episode.ideaIds,
          promptVersion: SEASON_PLAN_PROMPT_VERSION,
          author: "writer",
          mutationKind: "writer_edit",
        },
      });
    } catch (error) {
      console.warn("Plot Lab writer lineage capture failed", { actionId: input.actionId, episodeNumber: episode.number, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

async function captureAcceptedEpisodeLineage(input: { documentId: string; userId: string; sessionId: string; actionId: string; batchId: SeasonEpisodeBatchId; draft: PlotLabSeasonPlanDraft }): Promise<void> {
  const episodeNumbers = new Set(episodeNumbersForBatch(episodeBatchOrThrow(input.draft, input.batchId)));
  for (const episode of input.draft.episodes.filter((candidate) => episodeNumbers.has(candidate.number))) {
    try {
      const sectionUid = episodeSectionUid(input.sessionId, episode.number);
      const lineage = db.select({ id: contentLineages.id }).from(contentLineages).where(and(eq(contentLineages.documentId, input.documentId), eq(contentLineages.artifactType, "plot_lab_plot"), eq(contentLineages.sectionUid, sectionUid))).limit(1).get();
      const parent = lineage ? db.select({ id: contentTextSnapshots.id }).from(contentTextSnapshots).where(eq(contentTextSnapshots.lineageId, lineage.id)).orderBy(desc(contentTextSnapshots.createdAt)).limit(1).get() : undefined;
      const applicableDirectives = input.draft.writerDirectives.filter((directive) => !directive.targetEpisodes?.length || directive.targetEpisodes.includes(episode.number) || directive.scope !== "target");
      await captureTextSnapshot({
        documentId: input.documentId,
        artifactType: "plot_lab_plot",
        sourceSurface: "plot_lab",
        snapshotKind: "final_saved",
        createdBy: input.userId,
        textRaw: episode.plot,
        episodeNumber: episode.number,
        episodeTitle: episode.title,
        sectionUid,
        sourceId: input.actionId,
        labRunId: `${input.sessionId}:episode:${episode.number}`,
        labTurnId: input.actionId,
        parentSnapshotId: parent?.id ?? null,
        matchConfidence: "high",
        matchReason: "plot_lab_writer_approved_batch",
        metadata: {
          plotLabSessionId: input.sessionId,
          actionId: input.actionId,
          messageIds: [],
          directiveIds: applicableDirectives.map((directive) => directive.id),
          writerDirectives: applicableDirectives.map(({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId }) => ({ id, instruction, sourcePhase, targetEpisodes, targetTransitions, directiveKind, scope, voiceTakeId })),
          voiceTakeIds: applicableDirectives.map((directive) => directive.voiceTakeId).filter(Boolean),
          artifactVersion: episode.artifactVersion,
          arcId: episode.arcId,
          selectedIdeaIds: episode.ideaIds,
          promptVersion: SEASON_PLAN_PROMPT_VERSION,
          author: "writer",
          mutationKind: "writer_approved_episode_batch",
          finalAcceptance: true,
          confirmationState: "writer_approved",
          batchId: input.batchId,
          episodeReview: input.draft.episodeReviews[String(episode.number)] ?? null,
        },
      });
    } catch (error) {
      console.warn("Plot Lab accepted-final lineage capture failed", { actionId: input.actionId, episodeNumber: episode.number, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

async function bindPromotedPlotsToLineage(input: { documentId: string; userId: string; sessionId: string; actionId: string; draft: PlotLabSeasonPlanDraft; episodeNumbers?: number[] }): Promise<void> {
  try {
    const plots = db.select().from(tabs).where(and(eq(tabs.documentId, input.documentId), eq(tabs.type, "microdrama_plots"))).get();
    if (!plots) return;
    const prepared = await captureMicrodramaPlotSpines({ documentId: input.documentId, tabId: plots.id, contentJson: plots.content, createdBy: input.userId });
    if (prepared.changed && prepared.contentJson) db.update(tabs).set({ content: prepared.contentJson, updatedAt: new Date() }).where(eq(tabs.id, plots.id)).run();
    const included = input.episodeNumbers ? new Set(input.episodeNumbers) : undefined;
    for (const episode of input.draft.episodes.filter((candidate) => !included || included.has(candidate.number))) {
      const sectionUid = episodeSectionUid(input.sessionId, episode.number);
      const spine = db.select({ id: storySpines.id }).from(storySpines).where(and(eq(storySpines.documentId, input.documentId), eq(storySpines.sourceSectionUid, sectionUid))).limit(1).get();
      if (!spine) continue;
      const revision = db.select({ id: storySpineRevisions.id }).from(storySpineRevisions).where(eq(storySpineRevisions.spineId, spine.id)).orderBy(desc(storySpineRevisions.createdAt)).limit(1).get();
      const lineage = db.select({ id: contentLineages.id }).from(contentLineages).where(and(eq(contentLineages.documentId, input.documentId), eq(contentLineages.artifactType, "plot_lab_plot"), eq(contentLineages.sectionUid, sectionUid))).limit(1).get();
      const parent = lineage ? db.select({ id: contentTextSnapshots.id }).from(contentTextSnapshots).where(eq(contentTextSnapshots.lineageId, lineage.id)).orderBy(desc(contentTextSnapshots.createdAt)).limit(1).get() : undefined;
      await captureTextSnapshot({
        documentId: input.documentId,
        tabId: plots.id,
        artifactType: "plot_lab_plot",
        sourceSurface: "plot_lab",
        snapshotKind: "final_saved",
        createdBy: input.userId,
        textRaw: episode.plot,
        episodeNumber: episode.number,
        episodeTitle: episode.title,
        sectionUid,
        spineId: spine.id,
        spineRevisionId: revision?.id ?? null,
        sourceId: input.actionId,
        labRunId: `${input.sessionId}:episode:${episode.number}`,
        labTurnId: input.actionId,
        parentSnapshotId: parent?.id ?? null,
        matchConfidence: revision ? "high" : "medium",
        matchReason: revision ? "plot_lab_workbook_spine_revision" : "plot_lab_workbook_section",
        metadata: { plotLabSessionId: input.sessionId, actionId: input.actionId, artifactVersion: episode.artifactVersion, author: "writer", mutationKind: "saved_to_microdrama_plots", finalAcceptance: false, confirmationState: "saved_to_workbook" },
      });
    }
  } catch (error) {
    console.warn("Plot Lab workbook lineage binding failed", { actionId: input.actionId, error: error instanceof Error ? error.message : String(error) });
  }
}

export async function executeSeasonPlanAction(input: {
  database: Database;
  documentId: string;
  userId: string;
  isAdmin: boolean;
  envelope: SeasonPlanEnvelope;
}): Promise<{ session: PlotLabSessionState; messages: unknown[] }> {
  const { database, envelope } = input;
  // Verify the provider before creating the first durable session so a local
  // configuration problem cannot leave behind a partial intake session.
  const startModel = envelope.action.kind === "begin_season_plan" ? await resolveSeasonPlanModel() : undefined;
  const session = await ensureSession(database, { ...input, expectedRevision: envelope.expectedRevision, action: envelope.action });
  if (session.revision !== envelope.expectedRevision) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
  const existingAction = database.select().from(plotLabActions).where(eq(plotLabActions.actionId, envelope.actionId)).get();
  const hash = requestHash(envelope);
  if (existingAction) {
    if (existingAction.requestHash !== hash) throw new SeasonPlanServiceError("INVALID_ACTION", "That action ID was already used for a different change.", 409);
    return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, limit: 50 });
  }
  if (session.activeJobId) throw new SeasonPlanServiceError("ACTION_IN_PROGRESS", "Levi is already building this story plan.", 409);
  if (session.seasonRoute?.disposition === "master" && !["fork_season_route", "prepare_next_landscape_chapter", "restart_post_monet_flow"].includes(envelope.action.kind)) {
    throw new SeasonPlanServiceError("INVALID_ACTION", "The master route is read-only. Start a new route before revising it.", 409);
  }

  const currentSource = await compileSeasonPlanSource(database, input.documentId);
  const now = new Date();
  let draft = session.seasonPlanDraft ? hydrateSeasonPlanDraft(session.seasonPlanDraft, now.toISOString()) : createEmptySeasonPlanDraft(envelope.action.kind === "begin_season_plan" || envelope.action.kind === "prepare_season_plan" ? envelope.action.mode : "guided", now.toISOString());
  const actionText = envelope.action as unknown as { instruction?: unknown; guidance?: unknown; text?: unknown };
  const candidateInstruction = [actionText.instruction, actionText.guidance, envelope.action.kind === "season_chat" ? actionText.text : undefined]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (candidateInstruction) {
    const mismatch = lockedCanonInstructionMismatch(candidateInstruction, currentSource.canonicalEpisodes.map((episode) => episode.number));
    if (mismatch) {
      const target = mismatch === "canon" ? "locked canon" : `locked ${mismatch.map((episode) => `Episode ${episode}`).join(", ")}`;
      throw new SeasonPlanServiceError("SOURCE_CONFLICT", `This instruction asks Plot Lab to change ${target}. Update those episodes in Microdrama Plots first, or revise the instruction so canon stays unchanged.`, 409);
    }
  }
  const invalidatesOpeningBrief = ["edit_established_spine_summary", "apply_spine_revision", "set_story_idea", "set_story_beat_timing", "replace_story_idea_selection", "add_story_idea", "resolve_idea_variant", "submit_phase_feedback"].includes(envelope.action.kind)
    || (envelope.action.kind === "edit_phase_item" && ["story_spine", "story_beats"].includes(envelope.action.phase));
  if (invalidatesOpeningBrief && draft.openingBrief) draft = { ...draft, openingBrief: undefined };
  const originalEpisodesByNumber = new Map(draft.episodes.map((episode) => [episode.number, episode]));
  let mode = jobMode(envelope.action, draft.failedStage);
  if (
    mode &&
    envelope.action.kind !== "begin_season_plan" &&
    envelope.action.kind !== "generate_remaining_episodes" &&
    envelope.action.kind !== "retry_missing_episodes" &&
    draft.sourceReceipt?.sourceHash &&
    draft.sourceReceipt.sourceHash !== currentSource.receipt.sourceHash
  ) {
    throw new SeasonPlanServiceError("SOURCE_CONFLICT", "Microdrama Plots changed after this route started. Restart the current Pre or Post Monet flow so Plot Lab uses the latest locked canon.", 409);
  }
  const source = currentSource;
  let startAt: SeasonPlanStep | undefined = envelope.action.kind === "begin_season_plan"
    ? "story_spine"
    : envelope.action.kind === "generate_episodes_from_story_beats"
      ? "episode_plan"
      : undefined;
  let saveCandidate = false;
  let promoteMaster = false;
  let publishBatchId: SeasonEpisodeBatchId | undefined;
  let targetEpisodeNumbers: number[] | undefined;
  let jobBatchId: SeasonEpisodeBatchId | undefined;
  let handledRegenerationConfirmation = false;

  if (envelope.action.kind === "confirm_locked_decision_change" && draft.pendingDecisionImpact?.resumeAction === "regenerate_discarded") {
    const impact = draft.pendingDecisionImpact;
    if (draft.sourceReceipt?.sourceHash && draft.sourceReceipt.sourceHash !== currentSource.receipt.sourceHash) throw new SeasonPlanServiceError("SOURCE_CONFLICT", "The Writer source changed before regeneration was confirmed. Review the current source before continuing.", 409);
    if (impact.id !== envelope.action.impactId || !impact.batchId || !impact.targetEpisodeNumbers?.length) throw new SeasonPlanServiceError("INVALID_ACTION", "That regeneration confirmation is no longer current.");
    if (impact.requiresSourceRetcon && envelope.action.confirmSourceRetcon !== true) throw new SeasonPlanServiceError("LOCKED_CHANGE_CONFIRMATION_REQUIRED", "Confirm that you understand this changes already accepted story facts before regenerating these episodes.", 409);
    for (const episodeNumber of impact.targetEpisodeNumbers) {
      const episode = draft.episodes.find((candidate) => candidate.number === episodeNumber);
      if (!episode || episode.artifactVersion !== impact.expectedArtifactVersions?.[String(episodeNumber)]) throw new SeasonPlanServiceError("SESSION_STALE", `Episode ${episodeNumber} changed before regeneration was confirmed.`, 409);
    }
    const confirmedDirective = writerDirective({ instruction: impact.instruction, sourcePhase: "episode_plan", now, confirmedLockedChange: true, ...directiveScope(draft) });
    draft = {
      ...draft,
      writerDirectives: [...draft.writerDirectives, { ...confirmedDirective, targetEpisode: impact.targetEpisodeNumbers[0], targetEpisodes: impact.targetEpisodeNumbers, scope: "target", persistsDownstream: false }],
      pendingDecisionImpact: undefined,
      updatedAt: now.toISOString(),
    };
    targetEpisodeNumbers = impact.targetEpisodeNumbers;
    jobBatchId = impact.batchId;
    mode = "episodes";
    handledRegenerationConfirmation = true;
  }

  if (envelope.action.kind === "confirm_locked_decision_change" && !handledRegenerationConfirmation) {
    throw new SeasonPlanServiceError("INVALID_ACTION", "Locked canon cannot be rebuilt from an intermediate checkpoint. Edit Microdrama Plots or restart the complete Pre or Post Monet flow.", 409);
  }

  if (envelope.action.kind === "prepare_next_landscape_chapter") {
    if (currentSource.orientation !== "landscape") throw new SeasonPlanServiceError("INVALID_ACTION", "Build next chapter is available only for Landscape stories.");
    if (!draft.episodeBatches.length || draft.episodeBatches.some((batch) => batch.status !== "published")) {
      throw new SeasonPlanServiceError("INVALID_ACTION", "Publish the current chapter before building the next chapter.");
    }
    assertUsableCanonicalSource(currentSource);
    const canonicalEpisodeNumbers = currentSource.canonicalEpisodes.map((episode) => episode.number).sort((left, right) => left - right);
    const latestCanonicalEpisode = canonicalEpisodeNumbers.at(-1) ?? 0;
    const firstCanonicalGap = Array.from({ length: latestCanonicalEpisode }, (_, index) => index + 1).find((episode) => !canonicalEpisodeNumbers.includes(episode));
    if (firstCanonicalGap) throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${firstCanonicalGap} is missing before later canon. Fix Microdrama Plots before building the next chapter.`);
    const monetizationEpisode = currentSource.monetizationEpisode ?? draft.monetizationEpisode;
    if (!monetizationEpisode || !canonicalEpisodeNumbers.includes(monetizationEpisode)) throw new SeasonPlanServiceError("INVALID_ACTION", "Finalize Chapter 1 with a saved monetization episode before building the next chapter.");
    const replacementSessionId = randomUUID();
    const routeStartEpisode = firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, monetizationEpisode + 1);
    const replacementDraft = {
      ...createEmptySeasonPlanDraft(draft.mode, now.toISOString(), "post_monet", monetizationEpisode),
      routeStartEpisode,
      sourceReceipt: currentSource.receipt,
      sourceBaseline: currentSource,
    };
    database.transaction((tx) => {
      assertSourceStillMatches(currentSource, compileSeasonPlanSource(tx as unknown as Database, input.documentId));
      const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision), eq(plotLabSessions.status, "active"))).get();
      if (!row) throw new SeasonPlanServiceError("SESSION_STALE", "The current chapter changed before the next chapter could begin.", 409);
      const archived = tx.update(plotLabSessions).set({ status: "archived", archivedAt: now, revision: row.revision + 1, updatedAt: now }).where(and(eq(plotLabSessions.id, row.id), eq(plotLabSessions.revision, row.revision))).run();
      if (archived.changes !== 1) throw new SeasonPlanServiceError("SESSION_STALE", "The current chapter changed before the next chapter could begin.", 409);
      const routeCount = tx.select({ id: plotLabSessions.id }).from(plotLabSessions).where(eq(plotLabSessions.documentId, input.documentId)).all().length;
      tx.insert(plotLabSessions).values({
        ...row,
        id: replacementSessionId,
        status: "active",
        phase: "complete",
        revision: 0,
        activeJobId: null,
        pendingSyncActionId: null,
        failedStage: null,
        seasonPlanDraftJson: JSON.stringify(replacementDraft),
        seasonRouteDisposition: "draft",
        seasonRouteLabel: `Landscape chapter ${routeCount + 1}`,
        seasonRouteParentSessionId: row.id,
        seasonRouteForkPhase: null,
        seasonRouteForkVersionId: null,
        seasonRouteMasteredAt: null,
        seasonRouteMasteredBy: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      }).run();
      tx.insert(plotLabActions).values({ id: envelope.actionId, actionId: envelope.actionId, documentId: input.documentId, sessionId: row.id, createdBy: input.userId, requestHash: hash, actionKind: envelope.action.kind, baseRevision: envelope.expectedRevision, status: "completed", requestJson: JSON.stringify(envelope), responseJson: JSON.stringify({ replacementSessionId }), jobId: null, createdAt: now, completedAt: now }).run();
    });
    return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, sessionId: replacementSessionId, limit: 50 });
  }

  if (envelope.action.kind === "restart_post_monet_flow") {
    const monetizationEpisode = envelope.action.monetizationEpisode;
    const canonicalEpisodeNumbers = currentSource.canonicalEpisodes.map((episode) => episode.number);
    if (!canonicalEpisodeNumbers.includes(monetizationEpisode)) throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${monetizationEpisode} must exist in Microdrama Plots before Post Monet can start.`);
    assertUsableCanonicalSource(currentSource);
    const deletedEpisodeNumbers = canonicalEpisodeNumbers.filter((episode) => episode > monetizationEpisode);
    const replacementSessionId = randomUUID();
    database.transaction((tx) => {
      assertSourceStillMatches(currentSource, compileSeasonPlanSource(tx as unknown as Database, input.documentId));
      const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision), eq(plotLabSessions.status, "active"))).get();
      if (!row) throw new SeasonPlanServiceError("SESSION_STALE", "The Post Monet route changed before it could restart.", 409);
      const archived = tx.update(plotLabSessions).set({ status: "archived", archivedAt: now, revision: row.revision + 1, updatedAt: now }).where(and(eq(plotLabSessions.id, row.id), eq(plotLabSessions.revision, row.revision))).run();
      if (archived.changes !== 1) throw new SeasonPlanServiceError("SESSION_STALE", "The Post Monet route changed before it could restart.", 409);
      const plots = tx.select().from(tabs).where(and(eq(tabs.documentId, input.documentId), eq(tabs.type, "microdrama_plots"))).get();
      if (!plots?.content) throw new SeasonPlanServiceError("INVALID_ACTION", "The Microdrama Plots tab is missing.");
      tx.insert(documentVersions).values({ id: randomUUID(), documentId: input.documentId, tabId: plots.id, content: plots.content, createdBy: input.userId, createdAt: now }).run();
      const retainedPlots = removeEpisodeSections(unwrapAllManagedSections(plots.content), deletedEpisodeNumbers);
      tx.update(tabs).set({ content: retainedPlots, updatedAt: now }).where(eq(tabs.id, plots.id)).run();
      const retainedSource = compileSeasonPlanSource(tx as unknown as Database, input.documentId);
      const replacementDraft = {
        ...createEmptySeasonPlanDraft(draft.mode, now.toISOString(), "post_monet", monetizationEpisode),
        routeStartEpisode: monetizationEpisode + 1,
        sourceReceipt: retainedSource.receipt,
        sourceBaseline: retainedSource,
      };
      const routeCount = tx.select({ id: plotLabSessions.id }).from(plotLabSessions).where(eq(plotLabSessions.documentId, input.documentId)).all().length;
      tx.insert(plotLabSessions).values({
        ...row, id: replacementSessionId, status: "active", phase: "complete", revision: 0, activeJobId: null,
        pendingSyncActionId: null, failedStage: null, seasonPlanDraftJson: JSON.stringify(replacementDraft), seasonRouteDisposition: "draft",
        seasonRouteLabel: `Post Monet route ${routeCount + 1}`, seasonRouteParentSessionId: row.id, seasonRouteForkPhase: null,
        seasonRouteForkVersionId: null, seasonRouteMasteredAt: null, seasonRouteMasteredBy: null,
        createdAt: now, updatedAt: now, archivedAt: null,
      }).run();
      tx.insert(plotLabActions).values({ id: envelope.actionId, actionId: envelope.actionId, documentId: input.documentId, sessionId: row.id, createdBy: input.userId, requestHash: hash, actionKind: envelope.action.kind, baseRevision: envelope.expectedRevision, status: "completed", requestJson: JSON.stringify(envelope), responseJson: JSON.stringify({ replacementSessionId }), jobId: null, createdAt: now, completedAt: now }).run();
    });
    return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, sessionId: replacementSessionId, limit: 50 });
  }

  if (envelope.action.kind === "prepare_season_plan") {
    assertUsableCanonicalSource(currentSource);
    const guidance = envelope.action.guidance.trim();
    draft = upsertSeasonCheckpoint({
      ...createEmptySeasonPlanDraft(envelope.action.mode, now.toISOString()), guidance,
      writerDirectives: [writerDirective({ instruction: guidance, sourcePhase: "start", now })],
      sourceReceipt: currentSource.receipt, sourceBaseline: currentSource,
    }, "story_spine", now.toISOString());
  } else if (envelope.action.kind === "begin_season_plan") {
    assertUsableCanonicalSource(currentSource);
    // Begin is the intake reconciliation point: the fresh route below pins the
    // latest saved canon. Source-drift guards remain active after generation starts.
    const guidance = envelope.action.guidance?.trim() ?? "";
    const flowType = envelope.action.flowType;
    const monetizationEpisode = flowType === "post_monet" ? envelope.action.monetizationEpisode : undefined;
    const canonicalEpisodeNumbers = currentSource.canonicalEpisodes.map((episode) => episode.number);
    if (flowType === "pre_monet" && canonicalEpisodeNumbers.some((episode) => episode > 1)) {
      throw new SeasonPlanServiceError("INVALID_ACTION", "Pre Monet starts from Episode 1. Use Restart Pre Monet to preview and remove later canonical episodes first.", 409);
    }
    if (flowType === "post_monet" && (!monetizationEpisode || !canonicalEpisodeNumbers.includes(monetizationEpisode))) {
      throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${monetizationEpisode} must exist in Microdrama Plots before Post Monet can start.`, 409);
    }
    if (currentSource.orientation === "landscape" && flowType === "post_monet") {
      const latestCanonicalEpisode = canonicalEpisodeNumbers.length ? Math.max(...canonicalEpisodeNumbers) : 0;
      const firstCanonicalGap = Array.from({ length: latestCanonicalEpisode }, (_, index) => index + 1).find((episode) => !canonicalEpisodeNumbers.includes(episode));
      if (firstCanonicalGap) throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${firstCanonicalGap} is missing before later canon. Fix Microdrama Plots before building the next chapter.`);
    }
    const routeStartEpisode = flowType === "pre_monet"
      ? firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, canonicalEpisodeNumbers.includes(1) ? 2 : 1)
      : firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, monetizationEpisode! + 1);
    const routeEndEpisode = undefined;
    const empty = createEmptySeasonPlanDraft(envelope.action.mode, now.toISOString(), flowType, monetizationEpisode);
    draft = upsertSeasonCheckpoint({
      ...empty, guidance, routeStartEpisode, routeEndEpisode,
      endingEpisode: routeEndEpisode, recommendedEndingEpisode: routeEndEpisode,
      writerDirectives: guidance ? [writerDirective({ instruction: guidance, sourcePhase: "start", now, flowType, scopeStartEpisode: routeStartEpisode, scopeEndEpisode: routeEndEpisode })] : [],
      sourceReceipt: currentSource.receipt, sourceBaseline: currentSource,
    }, "story_spine", now.toISOString());
  } else if (envelope.action.kind === "approve_story_spine") {
    const proposal = latestPhaseVersion(draft, "story_spine", "proposal");
    if (proposal) draft = approvePhaseVersion(draft, "story_spine", proposal.id);
    draft = lockSeasonPhaseDecisions(draft, "story_spine", now.toISOString());
    const hasPreGeneratedBeats = draft.ideas.length > 0 && draft.ideaPages.length > 0;
    draft = upsertSeasonCheckpoint({ ...draft, activePhase: "story_beats", status: hasPreGeneratedBeats ? "ideas_ready" : draft.status, updatedAt: now.toISOString() }, "story_beats", now.toISOString());
    if (hasPreGeneratedBeats) mode = null;
  } else if (envelope.action.kind === "submit_phase_feedback") {
    const action = envelope.action;
    const approved = latestPhaseVersion(draft, action.phase, "approved");
    if (action.baseVersionId && approved?.id !== action.baseVersionId) throw new SeasonPlanServiceError("SESSION_STALE", "That phase changed before your feedback was submitted.", 409);
    const canonicalEpisodeNumbers = draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? [];
    const lockedEpisodes = mentionsLockedEpisode(action.instruction, canonicalEpisodeNumbers);
    if (approved || lockedEpisodes.length) {
      draft = { ...draft, pendingDecisionImpact: buildDecisionImpact(draft, action.phase, action.instruction, now), updatedAt: now.toISOString() };
      mode = null;
    } else {
      draft = {
        ...draft,
        activePhase: action.phase,
        guidance: [draft.guidance, `[${action.phase.replaceAll("_", " ")} feedback] ${action.instruction.trim()}`].filter(Boolean).join("\n"),
        writerDirectives: [...draft.writerDirectives, writerDirective({ instruction: action.instruction, sourcePhase: action.phase, now, voiceTakeId: action.voiceTakeId, ...directiveScope(draft) })],
        revisionPreview: action.phase === "episode_plan" ? revisionPreview(draft, action.instruction) : draft.revisionPreview,
        updatedAt: now.toISOString(),
      };
    }
  } else if (envelope.action.kind === "cancel_locked_decision_change") {
    if (draft.pendingDecisionImpact?.id !== envelope.action.impactId) throw new SeasonPlanServiceError("INVALID_ACTION", "That locked-decision preview is no longer current.");
    draft = { ...draft, pendingDecisionImpact: undefined, updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "approve_phase_version") {
    draft = { ...approvePhaseVersion(draft, envelope.action.phase, envelope.action.versionId), updatedAt: now.toISOString() };
    if (envelope.action.phase === "episode_plan") draft = lockSeasonPhaseDecisions(draft, "episode_plan", now.toISOString());
  } else if (envelope.action.kind === "reject_phase_version") {
    const action = envelope.action;
    const proposal = draft.phaseVersions.find((version) => version.id === action.versionId && version.phase === action.phase && version.status === "proposal");
    const approved = latestPhaseVersion(draft, action.phase, "approved");
    if (!proposal || !approved) throw new SeasonPlanServiceError("INVALID_ACTION", "That phase comparison is no longer available.");
    draft = {
      ...restorePhaseContent(draft, approved),
      phaseVersions: draft.phaseVersions.map((version) => version.id === proposal.id ? { ...version, status: "rejected" as const } : version),
      spineRevisionPreview: action.phase === "story_spine" ? undefined : draft.spineRevisionPreview,
      revisionPreview: action.phase === "episode_plan" ? undefined : draft.revisionPreview,
      updatedAt: now.toISOString(),
    };
  } else if (envelope.action.kind === "edit_phase_item") {
    const { phase, itemId, patch } = envelope.action;
    const canonicalEpisodeNumbers = new Set(draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? []);
    const approved = latestPhaseVersion(draft, phase, "approved");
    const lockedMovement = phase === "story_spine" && draft.spine.some((movement) => movement.id === itemId && Array.from({ length: movement.approximateEndEpisode - movement.approximateStartEpisode + 1 }, (_, index) => movement.approximateStartEpisode + index).some((number) => canonicalEpisodeNumbers.has(number)));
    const lockedEpisode = phase === "episode_plan" && canonicalEpisodeNumbers.has(Number(itemId));
    if (approved || lockedMovement || lockedEpisode) {
      draft = {
        ...draft,
        pendingDecisionImpact: buildDecisionImpact(
          draft,
          phase,
          phaseItemEditInstruction(phase, itemId, patch),
          now,
        ),
        updatedAt: now.toISOString(),
      };
      mode = null;
    } else if (phase === "story_spine") {
      if (!draft.spine.some((item) => item.id === itemId)) throw new SeasonPlanServiceError("INVALID_ACTION", "That spine movement no longer exists.");
      draft = { ...draft, spine: draft.spine.map((item) => item.id !== itemId ? item : { ...item, title: patch.title?.trim() || item.title, dramaticPurpose: patch.dramaticPurpose?.trim() || item.dramaticPurpose, whatChanges: patch.whatChanges?.trim() || item.whatChanges, dramaticQuestion: patch.dramaticQuestion?.trim() || item.dramaticQuestion, irreversibleTurn: patch.irreversibleTurn?.trim() || item.irreversibleTurn, artifactVersion: item.artifactVersion + 1 }) };
      draft = { ...recordWriterVersion(draft, phase, "Edited by the writer.", now), updatedAt: now.toISOString() };
    } else if (phase === "story_beats") {
      if (!draft.ideas.some((item) => item.id === itemId)) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat no longer exists.");
      const ideas = draft.ideas.map((item) => item.id !== itemId ? item : { ...item, title: patch.title?.trim() || item.title, promise: patch.promise?.trim() || item.promise, whyItWorks: patch.whyItWorks?.trim() || item.whyItWorks, watchout: patch.watchout?.trim() || item.watchout, artifactVersion: item.artifactVersion + 1 });
      draft = { ...draft, ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((item) => ideas.find((candidate) => candidate.id === item.id) ?? item) })) };
      draft = { ...recordWriterVersion(draft, phase, "Edited by the writer.", now), updatedAt: now.toISOString() };
    } else if (phase === "enriched_spine") {
      if (!draft.arcs.some((item) => item.id === itemId)) throw new SeasonPlanServiceError("INVALID_ACTION", "That spine section no longer exists.");
      draft = { ...draft, arcs: draft.arcs.map((item) => item.id !== itemId ? item : { ...item, title: patch.title?.trim() || item.title, phasePurpose: patch.phasePurpose?.trim() || item.phasePurpose, seasonChange: patch.seasonChange?.trim() || item.seasonChange, dramaticQuestion: patch.dramaticQuestion?.trim() || item.dramaticQuestion, irreversibleTurn: patch.irreversibleTurn?.trim() || item.irreversibleTurn, artifactVersion: item.artifactVersion + 1 }) };
      draft = { ...recordWriterVersion(draft, phase, "Edited by the writer.", now), updatedAt: now.toISOString() };
    } else {
      const episodeNumber = Number(itemId);
      if (!draft.episodes.some((item) => item.number === episodeNumber)) throw new SeasonPlanServiceError("INVALID_ACTION", "That episode no longer exists.");
      const episodes = draft.episodes.map((item) => item.number !== episodeNumber ? item : { ...item, title: patch.title?.trim() || item.title, plot: patch.plot?.trim() || item.plot, writerEdited: true, artifactVersion: item.artifactVersion + 1 });
      const edited = episodes.find((episode) => episode.number === episodeNumber)!;
      const batch = episodeBatchForNumber(draft, episodeNumber);
      draft = { ...draft, episodes, episodeReviews: { ...draft.episodeReviews, [String(episodeNumber)]: { status: "unreviewed", artifactVersion: edited.artifactVersion, updatedAt: now.toISOString() } }, episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === batch?.id ? { ...candidate, status: "review" as const, approvedAt: undefined, publishedAt: undefined } : candidate), updatedAt: now.toISOString() };
    }
  } else if (envelope.action.kind === "preview_spine_revision" && envelope.action.target) {
    draft = recordTargetedDownFeedback(draft, envelope.action.target, envelope.action.instruction, now);
  } else if (envelope.action.kind === "edit_established_spine_summary") {
    const action = envelope.action;
    const { movementId } = action;
    const movement = draft.spine.find((item) => item.id === movementId);
    if (!movement?.establishedByExistingEpisodes) throw new SeasonPlanServiceError("INVALID_ACTION", "Only story-grounded movement summaries can be edited directly.");
    draft = {
      ...draft,
      pendingDecisionImpact: buildDecisionImpact(draft, "story_spine", phaseItemEditInstruction("story_spine", movementId, {
        title: action.title,
        dramaticPurpose: action.dramaticPurpose,
        whatChanges: action.whatChanges,
        dramaticQuestion: action.dramaticQuestion,
        irreversibleTurn: action.irreversibleTurn,
      }), now),
      updatedAt: now.toISOString(),
    };
    mode = null;
  } else if (envelope.action.kind === "set_story_idea") {
    const { ideaId, selected } = envelope.action;
    if (draft.status !== "ideas_ready") throw new SeasonPlanServiceError("INVALID_ACTION", "Wait until the story ideas are ready.");
    const target = draft.ideas.find((idea) => idea.id === ideaId);
    if (!target) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat no longer exists.");
    if (selected && target.preference !== "up" && selectedStoryBeatIds(draft).length >= MAX_SELECTED_STORY_BEATS) throw new SeasonPlanServiceError("INVALID_ACTION", `Replace one shortlisted Story beat to keep the maximum of ${MAX_SELECTED_STORY_BEATS}.`);
    const preference = selected ? "up" as const : "neutral" as const;
    const ideas = draft.ideas.map((idea) => idea.id === ideaId ? { ...idea, selected, preference } : idea);
    draft = { ...draft, activePhase: "story_beats", ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "set_story_beat_timing") {
    const { ideaId, activationWindow } = envelope.action;
    if (draft.status !== "ideas_ready") throw new SeasonPlanServiceError("INVALID_ACTION", "Wait until the story ideas are ready.");
    if (!draft.ideas.some((idea) => idea.id === ideaId)) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat no longer exists.");
    const requiredWindow = draft.flowType === "post_monet" ? "post_monetization" : draft.flowType === "pre_monet" ? "pre_monetization" : undefined;
    if (requiredWindow && activationWindow !== requiredWindow) throw new SeasonPlanServiceError("INVALID_ACTION", `This ${draft.flowType === "post_monet" ? "Post Monet" : "Pre Monet"} route only accepts ${requiredWindow === "post_monetization" ? "after-paywall" : "before/at-paywall"} beats.`);
    const ideas = draft.ideas.map((idea) => idea.id === ideaId ? { ...idea, activationWindow, artifactVersion: idea.artifactVersion + 1 } : idea);
    draft = { ...draft, ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "replace_story_idea_selection") {
    const { addIdeaId, removeIdeaId } = envelope.action;
    if (!draft.ideas.some((idea) => idea.id === addIdeaId) || !draft.ideas.some((idea) => idea.id === removeIdeaId && idea.preference === "up")) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat replacement is no longer available.");
    const ideas = draft.ideas.map((idea) => idea.id === addIdeaId ? { ...idea, selected: true, preference: "up" as const } : idea.id === removeIdeaId ? { ...idea, selected: false, preference: "neutral" as const } : idea);
    draft = { ...draft, activePhase: "story_beats", ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "rate_story_idea") {
    const { ideaId, rating, note } = envelope.action;
    const selectedCount = draft.ideas.filter((idea) => idea.preference === "up" && idea.id !== ideaId).length;
    if (rating === "up" && selectedCount >= MAX_SELECTED_STORY_BEATS) throw new SeasonPlanServiceError("INVALID_ACTION", `Choose no more than ${MAX_SELECTED_STORY_BEATS} Story beats.`);
    const target = draft.ideas.find((idea) => idea.id === ideaId); if (!target) throw new SeasonPlanServiceError("INVALID_ACTION", "That story idea no longer exists.");
    const ideas = draft.ideas.map((idea) => idea.id === ideaId ? { ...idea, preference: rating, selected: rating === "up", feedback: note?.trim() || idea.feedback } : idea);
    const event = { id: randomUUID(), artifactType: "idea" as const, artifactId: ideaId, artifactVersion: target.artifactVersion, rating, note: note?.trim() || undefined, createdAt: now.toISOString() };
    draft = { ...draft, ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), feedbackEvents: [...draft.feedbackEvents, event], updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "resolve_idea_variant") {
    const { parentIdeaId, variantIdeaId, resolution } = envelope.action;
    const parent = draft.ideas.find((idea) => idea.id === parentIdeaId);
    const variant = draft.ideas.find((idea) => idea.id === variantIdeaId && idea.parentIdeaId === parentIdeaId);
    if (!parent || !variant) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat comparison is no longer available.");
    const selectedWithoutPair = draft.ideas.filter((idea) => idea.preference === "up" && idea.id !== parentIdeaId && idea.id !== variantIdeaId).length;
    if (selectedWithoutPair >= MAX_SELECTED_STORY_BEATS) throw new SeasonPlanServiceError("INVALID_ACTION", "Replace one shortlisted Story beat before choosing this take.");
    const chosenId = resolution === "use_variant" ? variantIdeaId : parentIdeaId;
    const rejectedId = resolution === "use_variant" ? parentIdeaId : variantIdeaId;
    const ideas = draft.ideas.map((idea) => idea.id === chosenId ? { ...idea, preference: "up" as const, selected: true } : idea.id === rejectedId ? { ...idea, preference: "down" as const, selected: false } : idea);
    const events = [
      { id: randomUUID(), artifactType: "idea" as const, artifactId: chosenId, artifactVersion: (chosenId === variantIdeaId ? variant : parent).artifactVersion, rating: "up" as const, note: resolution === "use_variant" ? "Accepted regenerated take." : "Kept original take.", createdAt: now.toISOString() },
      { id: randomUUID(), artifactType: "idea" as const, artifactId: rejectedId, artifactVersion: (rejectedId === variantIdeaId ? variant : parent).artifactVersion, rating: "down" as const, note: resolution === "use_variant" ? "Replaced by accepted regenerated take." : "Regenerated take rejected.", createdAt: now.toISOString() },
    ];
    draft = { ...draft, ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), feedbackEvents: [...draft.feedbackEvents, ...events], updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "request_idea_variant" && envelope.action.recordAsFeedback) {
    const action = envelope.action;
    const target = draft.ideas.find((idea) => idea.id === action.ideaId);
    if (!target) throw new SeasonPlanServiceError("INVALID_ACTION", "That Story beat no longer exists.");
    draft = recordTargetedDownFeedback(draft, { artifactType: "idea", artifactId: target.id, artifactVersion: target.artifactVersion }, action.instruction, now);
  } else if (envelope.action.kind === "rate_season_artifact") {
    const { artifactType, artifactId, rating, note } = envelope.action;
    const spineMovement = artifactType === "spine" ? draft.spine.find((item) => item.id === artifactId) : undefined;
    const arc = artifactType === "arc" ? draft.arcs.find((item) => item.id === artifactId) : undefined;
    const episode = artifactType === "episode" ? draft.episodes.find((item) => String(item.number) === artifactId) : undefined;
    const version = spineMovement?.artifactVersion ?? arc?.artifactVersion ?? episode?.artifactVersion; if (!version) throw new SeasonPlanServiceError("INVALID_ACTION", "That generated item no longer exists.");
    draft = { ...draft, spine: draft.spine.map((item) => item.id === artifactId ? { ...item, rating, feedback: note?.trim() || item.feedback } : item), arcs: draft.arcs.map((item) => item.id === artifactId ? { ...item, rating, feedback: note?.trim() || item.feedback } : item), episodes: draft.episodes.map((item) => String(item.number) === artifactId ? { ...item, rating, feedback: note?.trim() || item.feedback } : item), feedbackEvents: [...draft.feedbackEvents, { id: randomUUID(), artifactType, artifactId, artifactVersion: version, rating, note: note?.trim() || undefined, createdAt: now.toISOString() }], updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "rate_season_session") {
    const { rating, note } = envelope.action;
    draft = { ...draft, sessionRating: rating, sessionFeedback: note?.trim() || draft.sessionFeedback, feedbackEvents: [...draft.feedbackEvents, { id: randomUUID(), artifactType: "session", artifactId: session.sessionId, artifactVersion: draft.version, rating, note: note?.trim() || undefined, createdAt: now.toISOString() }], updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "add_story_idea") {
    const shouldShortlist = selectedStoryBeatIds(draft).length < MAX_SELECTED_STORY_BEATS;
    const firstMovement = draft.spine[0]?.id; const lastMovement = draft.spine.at(-1)?.id;
    const activationWindow = draft.flowType === "post_monet" ? "post_monetization" as const : draft.flowType === "pre_monet" ? "pre_monetization" as const : envelope.action.activationWindow;
    const idea = { id: `writer-${randomUUID()}`, title: envelope.action.title.trim(), promise: envelope.action.promise.trim(), characters: [], canonBridge: "Added by the writer.", exampleEscalation: "Levi will develop this across the approved spine.", possiblePayoff: "Levi will close this by the ending.", episodeReach: "Across multiple spine movements.", origin: "writer" as const, boldness: "grounded" as const, beatType: envelope.action.beatType, recommendedActivationWindow: activationWindow, activationWindow, spineJourney: { introducedMovementIds: firstMovement ? [firstMovement] : [], developedMovementIds: draft.spine.slice(1, -1).map((movement) => movement.id), turnMovementIds: draft.spine.length > 2 ? [draft.spine[Math.floor(draft.spine.length / 2)].id] : [], payoffMovementIds: lastMovement ? [lastMovement] : [], aftermathMovementIds: [] }, characterAnchorUses: [], selected: shouldShortlist, preference: shouldShortlist ? "up" as const : "neutral" as const, whyItWorks: "This is an explicit writer priority.", watchout: "Levi should connect it to existing canon rather than bolt it on.", artifactVersion: 1 };
    const pageIndex = draft.ideaPages.findIndex((page) => page.lens === "writer");
    const ideaPages = pageIndex >= 0 ? draft.ideaPages.map((page, index) => index === pageIndex ? { ...page, ideas: [...page.ideas, idea] } : page) : [...draft.ideaPages, { id: "writer-ideas", title: "My ideas", lens: "writer" as const, ideas: [idea], generatedAt: now.toISOString() }];
    draft = { ...draft, ideas: [...draft.ideas, idea], ideaPages, updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "continue_with_approved_spine") {
    if (draft.failedStage !== "season_arc_planning" || !draft.storyState || !draft.spine.length) {
      throw new SeasonPlanServiceError("INVALID_ACTION", "There is no failed major-arc step to recover.");
    }
    const recovered = buildRecoveredArcPlan({
      storyState: draft.storyState,
      spine: draft.spine,
      ideas: draft.ideas,
      selectedIdeaIds: selectedStoryBeatIds(draft),
      nextEpisode: draft.routeStartEpisode ?? Math.max(2, currentSource.continuationEpisode),
    });
    const recoveredArcs = recovered.arcs
      .filter((arc) => arc.endEpisode >= (draft.routeStartEpisode ?? 1) && (!draft.routeEndEpisode || arc.startEpisode <= draft.routeEndEpisode))
      .map((arc) => ({ ...arc, startEpisode: Math.max(arc.startEpisode, draft.routeStartEpisode ?? arc.startEpisode), endEpisode: draft.routeEndEpisode ? Math.min(arc.endEpisode, draft.routeEndEpisode) : arc.endEpisode }))
      .filter((arc) => arc.endEpisode >= arc.startEpisode);
    draft = syncSeasonEpisodeWorkflow({
      ...draft,
      arcs: recoveredArcs,
      threadPlan: recovered.threadPlan,
      characterThreads: recovered.characterThreads,
      monetizationPlan: draft.flowType === "post_monet" ? undefined : recovered.monetizationPlan,
      seasonPromise: recovered.seasonPromise,
      startEpisode: draft.routeStartEpisode ?? Math.max(2, currentSource.continuationEpisode),
      endingEpisode: draft.routeEndEpisode ?? recovered.endingEpisode,
      recommendedEndingEpisode: draft.routeEndEpisode ?? recovered.endingEpisode,
      warnings: [...new Set([...draft.warnings.filter((warning) => !warning.includes("complete major-arc map")), ...recovered.warnings])],
      failure: undefined,
      failedStage: undefined,
      status: "arcs_ready",
      activePhase: "episode_plan",
      updatedAt: now.toISOString(),
    });
    draft = lockSeasonPhaseDecisions(draft, "enriched_spine", now.toISOString());
  } else if (envelope.action.kind === "approve_story_arcs") {
    const proposal = latestPhaseVersion(draft, "enriched_spine", "proposal");
    if (proposal) draft = approvePhaseVersion(draft, "enriched_spine", proposal.id);
    const guidanceByArc = envelope.action.guidanceByArc ?? {};
    draft = { ...draft, arcs: draft.arcs.map((arc) => {
      const nextGuidance = String(guidanceByArc[arc.id] ?? "").trim() || undefined;
      const changed = nextGuidance !== arc.writerGuidance;
      return { ...arc, writerGuidance: nextGuidance, contractVersion: changed ? (arc.contractVersion ?? 1) + 1 : (arc.contractVersion ?? 1) };
    }), activePhase: "episode_plan", updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "season_chat") {
    draft = { ...draft, guidance: [draft.guidance, envelope.action.text.trim()].filter(Boolean).join("\n"), writerDirectives: [...draft.writerDirectives, writerDirective({ instruction: envelope.action.text, sourcePhase: "chat", now, target: envelope.action.target, ...directiveScope(draft) })], updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "build_story_arcs" || envelope.action.kind === "generate_episodes_from_story_beats") {
    if (envelope.action.kind === "generate_episodes_from_story_beats" && draft.sourceReceipt?.canonicalPlotsHash !== currentSource.receipt.canonicalPlotsHash) {
      throw new SeasonPlanServiceError("SOURCE_CONFLICT", "Microdrama Plots changed after this plan was created. Reopen Plot Lab from the latest episodes before generating.", 409);
    }
    const actionInstruction = "instruction" in envelope.action ? envelope.action.instruction?.trim() : undefined;
    const actionTarget = "target" in envelope.action ? envelope.action.target : undefined;
    if (actionInstruction) draft = { ...draft, guidance: [draft.guidance, actionInstruction].filter(Boolean).join("\n"), writerDirectives: [...draft.writerDirectives, writerDirective({ instruction: actionInstruction, sourcePhase: "story_beats", now, target: actionTarget, ...directiveScope(draft) })], updatedAt: now.toISOString() };
    draft = { ...draft, openingBrief: approveOpeningBrief(draft, currentSource, now), updatedAt: now.toISOString() };
    draft = lockSeasonPhaseDecisions(draft, "story_beats", now.toISOString());
    draft = upsertSeasonCheckpoint(draft, "episode_plan", now.toISOString());
  } else if (envelope.action.kind === "set_episode_review_status") {
    const { episodeNumber, status, expectedArtifactVersion } = envelope.action;
    const episode = draft.episodes.find((candidate) => candidate.number === episodeNumber);
    const batch = episodeBatchForNumber(draft, episodeNumber);
    if (!episode || !batch) throw new SeasonPlanServiceError("INVALID_ACTION", "That episode is not part of a reviewable batch.");
    if (episode.artifactVersion !== expectedArtifactVersion) throw new SeasonPlanServiceError("SESSION_STALE", `Episode ${episodeNumber} changed before its review was saved.`, 409);
    if (["approved", "published"].includes(batch.status)) throw new SeasonPlanServiceError("INVALID_ACTION", "This batch is already approved. Reopen it through the revision flow before changing review decisions.");
    draft = {
      ...draft,
      episodeReviews: { ...draft.episodeReviews, [String(episodeNumber)]: { status, artifactVersion: episode.artifactVersion, updatedAt: now.toISOString() } },
      episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === batch.id ? { ...candidate, status: "review" as const } : candidate),
      updatedAt: now.toISOString(),
    };
  } else if (envelope.action.kind === "regenerate_discarded_episodes") {
    const batch = episodeBatchOrThrow(draft, envelope.action.batchId);
    if (["approved", "published"].includes(batch.status)) throw new SeasonPlanServiceError("INVALID_ACTION", "This batch is already approved. Start a revision before regenerating it.");
    const episodeNumbers = episodeNumbersForBatch(batch);
    const reviewable = draft.episodes.filter((episode) => episodeNumbers.includes(episode.number));
    const missing = episodeNumbers.filter((number) => !reviewable.some((episode) => episode.number === number));
    if (missing.length) throw new SeasonPlanServiceError("INVALID_ACTION", `Generate Episode ${missing[0]}${missing.length > 1 ? ` and ${missing.length - 1} more` : ""} before reviewing this batch.`);
    const unreviewed = reviewable.filter((episode) => !draft.episodeReviews[String(episode.number)] || draft.episodeReviews[String(episode.number)].status === "unreviewed");
    if (unreviewed.length) throw new SeasonPlanServiceError("INVALID_ACTION", `Review ${unreviewed.length} more episode${unreviewed.length === 1 ? "" : "s"} before regenerating.`);
    const discarded = reviewable.filter((episode) => draft.episodeReviews[String(episode.number)]?.status === "discarded");
    if (!discarded.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Mark at least one episode Discard before regenerating.");
    for (const episode of discarded) {
      if (envelope.action.expectedArtifactVersions[String(episode.number)] !== episode.artifactVersion) throw new SeasonPlanServiceError("SESSION_STALE", `Episode ${episode.number} changed before regeneration started.`, 409);
    }
    const discardedNumbers = discarded.map((episode) => episode.number);
    const impact = buildRegenerationDecisionImpact(draft, batch.id, envelope.action.instruction, discardedNumbers, envelope.action.expectedArtifactVersions, now);
    if (impact && (impact.conflictingDecisionIds.length || impact.requiresSourceRetcon)) {
      draft = { ...draft, pendingDecisionImpact: impact, updatedAt: now.toISOString() };
      mode = null;
    } else {
      const directive = writerDirective({ instruction: envelope.action.instruction, sourcePhase: "episode_plan", now, ...directiveScope(draft) });
      draft = {
        ...draft,
        writerDirectives: [...draft.writerDirectives, { ...directive, targetEpisode: discardedNumbers[0], targetEpisodes: discardedNumbers, scope: "target", persistsDownstream: false }],
        episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === batch.id ? { ...candidate, status: "generating" as const } : candidate),
        updatedAt: now.toISOString(),
      };
      targetEpisodeNumbers = discardedNumbers;
      jobBatchId = batch.id;
    }
  } else if (envelope.action.kind === "approve_episode_batch") {
    const batch = episodeBatchOrThrow(draft, envelope.action.batchId);
    const episodeNumbers = episodeNumbersForBatch(batch);
    const incomplete = episodeNumbers.filter((number) => !draft.episodes.some((episode) => episode.number === number));
    if (incomplete.length) throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${incomplete[0]} is still missing from this batch.`);
    const notKept = draft.episodes.filter((episode) => episodeNumbers.includes(episode.number) && !["kept", "source_locked"].includes(draft.episodeReviews[String(episode.number)]?.status ?? "unreviewed"));
    if (notKept.length) throw new SeasonPlanServiceError("INVALID_ACTION", `Keep every episode before approving this batch. ${notKept.length} still need review.`);
    if (draft.episodeGenerationIssues.some((issue) => episodeNumbers.includes(issue.episodeNumber))) throw new SeasonPlanServiceError("INVALID_ACTION", "Retry the missing episodes before approving this batch.");
    draft = { ...draft, episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === batch.id ? { ...candidate, status: "approved" as const, approvedAt: now.toISOString() } : candidate), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "publish_episode_batch_to_plots") {
    const batch = episodeBatchOrThrow(draft, envelope.action.batchId);
    if (!["approved", "published"].includes(batch.status)) throw new SeasonPlanServiceError("INVALID_ACTION", "Approve every episode in this batch before moving it to Microdrama Plots.");
    if (draft.sourceReceipt?.canonicalPlotsHash !== currentSource.receipt.canonicalPlotsHash) {
      throw new SeasonPlanServiceError("SOURCE_CONFLICT", "Microdrama Plots changed after these episodes were generated. Refresh Plot Lab so canonical episodes are preserved.", 409);
    }
    publishBatchId = batch.id;
  } else if (envelope.action.kind === "generate_remaining_episodes") {
    const generationEndEpisode = draft.routeEndEpisode ?? draft.endingEpisode;
    const generationStartEpisode = draft.routeStartEpisode ?? draft.startEpisode;
    if (!draft.flowType || !draft.arcs.length || !generationEndEpisode || !generationStartEpisode) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose Pre or Post Monet and finish the three planning steps before generating episodes.");
    assertUsableCanonicalSource(currentSource);
    const canonicalEpisodeNumbers = currentSource.canonicalEpisodes.map((episode) => episode.number);
    const missingNumbers = missingEpisodeNumbers(canonicalEpisodeNumbers, generationEndEpisode, generationStartEpisode);
    if (!missingNumbers.length) {
      draft = { ...adoptCurrentCanon(draft, currentSource, now), startEpisode: generationEndEpisode + 1, episodeBatches: [], status: "review", updatedAt: now.toISOString() };
      mode = null;
    } else {
      draft = syncSeasonEpisodeWorkflow(adoptCurrentCanon({ ...draft, startEpisode: missingNumbers[0] }, currentSource, now), now.toISOString());
      draft = {
        ...draft,
        episodeBatches: draft.episodeBatches.map((batch) => batch.id === "first" ? {
          ...batch,
          startEpisode: missingNumbers[0],
          endEpisode: missingNumbers.at(-1)!,
          episodeNumbers: missingNumbers,
        } : batch),
      };
      const remaining = episodeBatchOrThrow(draft, "first");
      if (["generating", "review", "approved", "published"].includes(remaining.status)) throw new SeasonPlanServiceError("INVALID_ACTION", "The remaining episodes have already been started.");
      targetEpisodeNumbers = episodeNumbersForBatch(remaining);
      jobBatchId = "first";
      if (!targetEpisodeNumbers.length) {
        draft = { ...draft, episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === "first" ? { ...candidate, status: "approved" as const, approvedAt: now.toISOString() } : candidate), updatedAt: now.toISOString() };
        mode = null;
      } else {
        mode = "episodes";
        startAt = "episode_plan";
        draft = { ...draft, episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === "first" ? { ...candidate, status: "generating" as const } : candidate), updatedAt: now.toISOString() };
      }
    }
  } else if (envelope.action.kind === "edit_episode_plot") {
    const { episodeNumber, plot } = envelope.action;
    const approved = latestPhaseVersion(draft, "episode_plan", "approved");
    const canonicalEpisodeNumbers = new Set(draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? []);
    if (approved || canonicalEpisodeNumbers.has(episodeNumber)) {
      draft = {
        ...draft,
        pendingDecisionImpact: buildDecisionImpact(draft, "episode_plan", `Revise Episode ${episodeNumber} plot: ${plot.trim()}`, now),
        updatedAt: now.toISOString(),
      };
      mode = null;
    } else {
      const episodes = draft.episodes.map((episode) => episode.number === episodeNumber ? { ...episode, plot: plot.trim(), writerEdited: true, artifactVersion: episode.artifactVersion + 1 } : episode);
      const edited = episodes.find((episode) => episode.number === episodeNumber)!;
      const batch = episodeBatchForNumber(draft, episodeNumber);
      draft = { ...draft, episodes, episodeReviews: { ...draft.episodeReviews, [String(episodeNumber)]: { status: "unreviewed", artifactVersion: edited.artifactVersion, updatedAt: now.toISOString() } }, episodeBatches: draft.episodeBatches.map((candidate) => candidate.id === batch?.id ? { ...candidate, status: "review" as const, approvedAt: undefined, publishedAt: undefined } : candidate), updatedAt: now.toISOString() };
    }
  } else if (envelope.action.kind === "import_candidate_edits") {
    const matches = [...envelope.action.taggedText.matchAll(/^\[P\]\s+Episode\s+(\d+)(?::\s*[^—\n]+)?\s+—\s+(.+)$/gmi)];
    const imported = new Map(matches.map((match) => [Number(match[1]), match[2].trim()]));
    const expected = new Set(draft.episodes.map((episode) => episode.number));
    if (imported.size !== expected.size || [...expected].some((number) => !imported.has(number))) throw new SeasonPlanServiceError("INVALID_ACTION", "The edited route must contain every planned episode exactly once.");
    draft = { ...draft, episodes: draft.episodes.map((episode) => ({ ...episode, plot: imported.get(episode.number)!, writerEdited: true, artifactVersion: episode.artifactVersion + 1 })), updatedAt: now.toISOString() };
    draft = recordWriterVersion(draft, "episode_plan", "Imported reviewed edits from Plot Lab Decisions.", now);
  } else if (envelope.action.kind === "preview_season_revision") {
    if (envelope.action.target && ["spine", "arc", "episode"].includes(envelope.action.target.artifactType)) {
      draft = recordTargetedDownFeedback(draft, envelope.action.target as { artifactType: "spine" | "arc" | "episode"; artifactId: string; artifactVersion: number }, envelope.action.instruction, now);
    }
    draft = { ...draft, revisionPreview: revisionPreview(draft, envelope.action.instruction), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "apply_spine_revision") {
    if (!draft.spineRevisionPreview) throw new SeasonPlanServiceError("INVALID_ACTION", "Preview the spine change before applying it.");
    draft = { ...draft, storyState: draft.spineRevisionPreview.proposedStoryState ?? draft.storyState, spine: draft.spineRevisionPreview.proposedSpine, spineRevisionPreview: undefined, status: "spine_ready", updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "resolve_season_conflict") {
    const { conflictId, resolution } = envelope.action;
    draft = { ...draft, conflicts: draft.conflicts.map((conflict) => conflict.id === conflictId ? { ...conflict, resolution } : conflict), updatedAt: now.toISOString() };
  }

  if (envelope.action.kind === "build_story_arcs" || envelope.action.kind === "generate_episodes_from_story_beats") {
    const selected = selectedStoryBeatIds(draft).length;
    if (selected < MIN_SELECTED_STORY_BEATS || selected > MAX_SELECTED_STORY_BEATS) throw new SeasonPlanServiceError("INVALID_ACTION", `Shortlist ${MIN_SELECTED_STORY_BEATS}–${MAX_SELECTED_STORY_BEATS} Story beats before finishing the remaining-story plan.`);
  }
  if (envelope.action.kind === "approve_story_spine" && !draft.spine.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Build the story spine before exploring Story beats.");
  if (envelope.action.kind === "apply_season_revision" && !draft.revisionPreview) throw new SeasonPlanServiceError("INVALID_ACTION", "Preview the story change before applying it.");
  if (envelope.action.kind === "retry_missing_episodes") {
    draft = adoptCurrentCanon(draft, currentSource, now);
    const presentEpisodeNumbers = new Set(draft.episodes.map((episode) => episode.number));
    const canonicalEpisodeNumbers = new Set(currentSource.canonicalEpisodes.map((episode) => episode.number));
    draft = {
      ...draft,
      episodeBatches: draft.episodeBatches.flatMap((batch) => {
        const stillMissing = episodeNumbersForBatch(batch).filter((episodeNumber) => !canonicalEpisodeNumbers.has(episodeNumber));
        return stillMissing.length ? [{ ...batch, startEpisode: stillMissing[0], endEpisode: stillMissing.at(-1)!, episodeNumbers: stillMissing }] : [];
      }),
    };
    const absentEpisodeNumbers = draft.episodeBatches
      .filter((batch) => batch.status === "review")
      .flatMap((batch) => episodeNumbersForBatch(batch))
      .filter((episodeNumber) => !presentEpisodeNumbers.has(episodeNumber) && !canonicalEpisodeNumbers.has(episodeNumber));
    targetEpisodeNumbers = [...new Set([
      ...draft.episodeGenerationIssues.map((issue) => issue.episodeNumber).filter((episodeNumber) => !canonicalEpisodeNumbers.has(episodeNumber)),
      ...absentEpisodeNumbers,
    ])].sort((left, right) => left - right);
    if (!targetEpisodeNumbers.length) throw new SeasonPlanServiceError("INVALID_ACTION", "There are no missing episodes to retry.");
    jobBatchId = episodeBatchForNumber(draft, targetEpisodeNumbers[0])?.id;
  }

  if (envelope.action.kind === "fork_season_route") {
    const action = envelope.action;
    const version = draft.phaseVersions.find((item) => item.id === action.versionId && item.phase === action.phase && item.status === "approved");
    if (!version) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose an approved phase version to start the new route.");
    const replacementSessionId = randomUUID();
    const replacementDraft = forkDraftAtVersion(draft, version, now);
    database.transaction((tx) => {
      const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision), eq(plotLabSessions.status, "active"))).get();
      if (!row) throw new SeasonPlanServiceError("SESSION_STALE", "The story route changed before it could be forked.", 409);
      const archived = tx.update(plotLabSessions).set({ status: "archived", archivedAt: now, revision: row.revision + 1, updatedAt: now }).where(and(eq(plotLabSessions.id, row.id), eq(plotLabSessions.revision, row.revision))).run();
      if (archived.changes !== 1) throw new SeasonPlanServiceError("SESSION_STALE", "The story route changed before it could be forked.", 409);
      const routeCount = tx.select({ id: plotLabSessions.id }).from(plotLabSessions).where(eq(plotLabSessions.documentId, input.documentId)).all().length;
      tx.insert(plotLabSessions).values({
        ...row,
        id: replacementSessionId,
        status: "active",
        phase: "complete",
        revision: 0,
        activeJobId: null,
        pendingSyncActionId: null,
        failedStage: null,
        seasonPlanDraftJson: JSON.stringify(replacementDraft),
        seasonRouteDisposition: "draft",
        seasonRouteLabel: `Story route ${routeCount + 1}`,
        seasonRouteParentSessionId: row.id,
        seasonRouteForkPhase: action.phase,
        seasonRouteForkVersionId: action.versionId,
        seasonRouteMasteredAt: null,
        seasonRouteMasteredBy: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      }).run();
      tx.insert(plotLabActions).values({ id: envelope.actionId, actionId: envelope.actionId, documentId: input.documentId, sessionId: row.id, createdBy: input.userId, requestHash: hash, actionKind: envelope.action.kind, baseRevision: envelope.expectedRevision, status: "completed", requestJson: JSON.stringify(envelope), responseJson: JSON.stringify({ replacementSessionId }), jobId: null, createdAt: now, completedAt: now }).run();
    });
    return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, sessionId: replacementSessionId, limit: 50 });
  }

  if (["save_season_plan", "save_candidate_route", "promote_route_to_master"].includes(envelope.action.kind)) {
    const approvedBatches = draft.episodeBatches.filter((batch) => ["approved", "published"].includes(batch.status));
    if (!approvedBatches.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Approve the current episode batch before saving this route.");
    if (envelope.action.kind === "promote_route_to_master" && draft.episodeBatches.some((batch) => !["approved", "published"].includes(batch.status))) throw new SeasonPlanServiceError("INVALID_ACTION", "Approve every episode batch before making this the master route.");
    const changed = draft.sourceReceipt?.sourceHash !== currentSource.receipt.sourceHash;
    const acceptedConflict = draft.conflicts.some((conflict) => conflict.resolution === "change_direction");
    if (changed && !acceptedConflict) {
      const conflict: SeasonPlanConflict = { id: randomUUID(), message: "The source story changed after this plan was created, so choose whether to preserve the existing story or use this new direction.", sourceRef: "Current Plot Lab source", proposedChange: "Save the approved full-series plan" };
      draft = { ...draft, conflicts: [conflict], status: "review", updatedAt: now.toISOString() };
    } else if (draft.conflicts.some((conflict) => conflict.resolution === "keep_existing")) {
      draft = { ...draft, status: "review", warnings: [...draft.warnings, "The existing story was kept; this plan was not saved."], updatedAt: now.toISOString() };
    } else {
      if (!draft.episodes.length || !draft.arcs.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Build and review the episode plan before saving.");
      const approvedNumbers = new Set(approvedBatches.flatMap(episodeNumbersForBatch));
      if (draft.episodeGenerationIssues.some((issue) => approvedNumbers.has(issue.episodeNumber))) throw new SeasonPlanServiceError("INVALID_ACTION", "Retry the missing episodes in the approved batch before saving the plan.");
      saveCandidate = true;
      promoteMaster = envelope.action.kind === "promote_route_to_master";
      draft = { ...draft, status: "saved", savedAt: now.toISOString(), updatedAt: now.toISOString() };
    }
  }

  let jobId: string | undefined;
  let modelId = "none";
  if (mode) {
    const model = startModel ?? (await resolveSeasonPlanModel());
    modelId = model.modelId;
    jobId = randomUUID();
    const nextStatus = mode === "full" && startAt === "story_spine" ? "generating_spine" : statusFor(mode);
    draft = { ...draft, status: nextStatus, activeJobId: jobId, failedStage: undefined, updatedAt: now.toISOString() };
  }
  const jobDraft = { ...draft, writerDirectives: activeRouteDirectives(draft) };
  const jobSource = sourceForRoute(source, jobDraft);

  database.transaction((tx) => {
    if (envelope.action.kind === "generate_remaining_episodes") {
      assertSourceStillMatches(currentSource, compileSeasonPlanSource(tx as unknown as Database, input.documentId));
    }
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision))).get();
    if (!row) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
    if (saveCandidate || publishBatchId || promoteMaster) {
      const tabRows = tx.select().from(tabs).where(eq(tabs.documentId, input.documentId)).all();
      const plots = tabRows.find((tab) => tab.type === "microdrama_plots");
      const decisions = tabRows.find((tab) => tab.type === "plot_lab_decisions");
      if (!plots) throw new SeasonPlanServiceError("INVALID_ACTION", "The Microdrama Plots tab is missing.");
      if (saveCandidate) {
        if (!decisions) throw new SeasonPlanServiceError("INVALID_ACTION", "The Plot Lab Decisions tab is missing.");
        const candidateUid = draft.routeProjection.decisionsSectionUid ?? `${session.sessionId}:candidate`;
        const currentCandidateHash = managedSectionHash(decisions.content, candidateUid);
        if (draft.routeProjection.decisionsSectionHash && currentCandidateHash !== draft.routeProjection.decisionsSectionHash) {
          throw new SeasonPlanServiceError("SOURCE_CONFLICT", "The candidate route was edited in Plot Lab Decisions. Import and preview those edits before making it master.", 409);
        }
        const candidate = upsertManagedSection(decisions.content, candidateUid, decisionsTagged(draft, candidateUid));
        tx.update(tabs).set({ content: candidate.content, updatedAt: now }).where(eq(tabs.id, decisions.id)).run();
        draft = { ...draft, routeProjection: { ...draft.routeProjection, decisionsSectionUid: candidateUid, decisionsSectionHash: candidate.hash } };
      }

      if (publishBatchId) {
        if (decisions) {
          const cleanedDecisions = removeLegacyCandidateSections(decisions.content);
          if (cleanedDecisions !== decisions.content) tx.update(tabs).set({ content: cleanedDecisions, updatedAt: now }).where(eq(tabs.id, decisions.id)).run();
          draft = { ...draft, routeProjection: { ...draft.routeProjection, decisionsSectionUid: undefined, decisionsSectionHash: undefined } };
        }
        const batch = episodeBatchOrThrow(draft, publishBatchId);
        const batchNumbers = new Set(episodeNumbersForBatch(batch));
        const batchEpisodes = draft.episodes.filter((episode) => batchNumbers.has(episode.number));
        const missing = [...batchNumbers].filter((number) => !batchEpisodes.some((episode) => episode.number === number));
        if (missing.length) throw new SeasonPlanServiceError("INVALID_ACTION", `Episode ${missing[0]} is missing and cannot be moved to Microdrama Plots.`);
        const batchUids = batchEpisodes.map((episode) => episodeSectionUid(session.sessionId, episode.number));
        for (const uid of batchUids) {
          const expectedHash = draft.routeProjection.managedPlotSectionHashes[uid];
          if (expectedHash && managedSectionHash(plots.content, uid) !== expectedHash) throw new SeasonPlanServiceError("SOURCE_CONFLICT", "A previously published episode was edited in Microdrama Plots. Preserve or import that edit before publishing again.", 409);
        }
        let nextPlots = removeManagedSections(plots.content, batchUids);
        const existingNumbers = new Set(extractEpisodeSections(nextPlots).map((episode) => episode.number).filter((number) => batchNumbers.has(number)));
        if (existingNumbers.size && envelope.action.kind === "publish_episode_batch_to_plots" && !envelope.action.confirmReplaceExisting) {
          throw new SeasonPlanServiceError("SOURCE_CONFLICT", `Microdrama Plots already contains Episode ${[...existingNumbers].sort((a, b) => a - b).join(", ")}. Confirm replacement before moving this batch.`, 409);
        }
        if (existingNumbers.size) nextPlots = removeEpisodeSections(nextPlots, existingNumbers);
        const managedPlotSectionUids = [...draft.routeProjection.managedPlotSectionUids.filter((uid) => !batchUids.includes(uid))];
        const managedPlotSectionHashes = { ...draft.routeProjection.managedPlotSectionHashes };
        for (const episode of batchEpisodes) {
          const uid = episodeSectionUid(session.sessionId, episode.number);
          const result = upsertManagedSection(nextPlots, uid, episodeTagged(session.sessionId, episode, draft.flowType === "pre_monet" && episode.number === draft.monetizationEpisode));
          nextPlots = result.content;
          managedPlotSectionUids.push(uid);
          managedPlotSectionHashes[uid] = result.hash;
        }
        tx.update(tabs).set({ content: nextPlots, updatedAt: now }).where(eq(tabs.id, plots.id)).run();
        draft = {
          ...draft,
          episodeBatches: draft.episodeBatches.map((candidateBatch) => candidateBatch.id === publishBatchId ? { ...candidateBatch, status: "published" as const, publishedAt: now.toISOString() } : candidateBatch),
          routeProjection: { ...draft.routeProjection, managedPlotSectionUids, managedPlotSectionHashes },
        };
      }

      if (promoteMaster) {
        const previousMaster = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.documentId, input.documentId), eq(plotLabSessions.seasonRouteDisposition, "master"), ne(plotLabSessions.id, session.sessionId))).get();
        const previousDraft = previousMaster?.seasonPlanDraftJson ? hydrateSeasonPlanDraft(JSON.parse(previousMaster.seasonPlanDraftJson)) : undefined;
        const previousUids = previousDraft?.routeProjection.managedPlotSectionUids ?? [];
        const editedPrevious = previousUids.some((uid) => managedSectionHash(plots.content, uid) !== previousDraft?.routeProjection.managedPlotSectionHashes[uid]);
        if (editedPrevious) throw new SeasonPlanServiceError("SOURCE_CONFLICT", "The current master was edited after promotion. Import or preserve those edits before replacing it.", 409);
        const editedCurrent = draft.routeProjection.managedPlotSectionUids.some((uid) => managedSectionHash(plots.content, uid) !== draft.routeProjection.managedPlotSectionHashes[uid]);
        if (editedCurrent) throw new SeasonPlanServiceError("SOURCE_CONFLICT", "A published episode in this route was edited in Microdrama Plots. Preserve or import that edit before making the route master.", 409);

        let nextPlots = removeManagedSections(plots.content, [...new Set([...previousUids, ...draft.routeProjection.managedPlotSectionUids])]);
        const existingNumbers = new Set(extractEpisodeSections(nextPlots).map((episode) => episode.number));
        const duplicate = draft.episodes.find((episode) => existingNumbers.has(episode.number));
        if (duplicate) throw new SeasonPlanServiceError("SOURCE_CONFLICT", `Episode ${duplicate.number} already exists outside Levi's managed master sections.`, 409);
        const managedPlotSectionUids: string[] = [];
        const managedPlotSectionHashes: Record<string, string> = {};
        for (const episode of draft.episodes) {
          const uid = episodeSectionUid(session.sessionId, episode.number);
          const result = upsertManagedSection(nextPlots, uid, episodeTagged(session.sessionId, episode, draft.flowType === "pre_monet" && episode.number === draft.monetizationEpisode));
          nextPlots = result.content;
          managedPlotSectionUids.push(uid);
          managedPlotSectionHashes[uid] = result.hash;
        }
        tx.update(tabs).set({ content: nextPlots, updatedAt: now }).where(eq(tabs.id, plots.id)).run();
        if (previousMaster) tx.update(plotLabSessions).set({ seasonRouteDisposition: "superseded", updatedAt: now }).where(eq(plotLabSessions.id, previousMaster.id)).run();
        draft = { ...draft, routeProjection: { ...draft.routeProjection, managedPlotSectionUids, managedPlotSectionHashes } };
      }
    }
    if (jobId && mode) {
      tx.insert(aiJobs).values({ id: jobId, documentId: input.documentId, promptKind: "plot_lab_season_plan", status: "pending", modelId, thinking: true, createdBy: input.userId, plotLabSessionId: session.sessionId, concurrencyKey: `plot-lab-season:${session.sessionId}`, sessionRevision: envelope.expectedRevision + 1, inputSnapshotJson: JSON.stringify({ mode, startAt, source: jobSource, draft: jobDraft, actionId: envelope.actionId, instruction: "instruction" in envelope.action ? envelope.action.instruction : handledRegenerationConfirmation ? draft.writerDirectives.at(-1)?.instruction : undefined, voiceTakeId: envelope.action.kind === "submit_phase_feedback" ? envelope.action.voiceTakeId : undefined, targetIdeaId: envelope.action.kind === "request_idea_variant" ? envelope.action.ideaId : undefined, targetEpisodeNumbers, batchId: jobBatchId, target: "target" in envelope.action ? envelope.action.target : undefined, refreshCanon: false }), currentStage: mode === "arcs" || (mode === "full" && startAt === "episode_plan") ? "season_arc_planning" : mode === "episodes" || mode === "revision" ? "season_episode_writing" : mode === "ideas" || mode === "additional_page" || mode === "variant" ? "season_ideation" : "season_mapping", createdAt: now }).run();
    }
    tx.insert(plotLabActions).values({ id: envelope.actionId, actionId: envelope.actionId, documentId: input.documentId, sessionId: session.sessionId, createdBy: input.userId, requestHash: hash, actionKind: envelope.action.kind, baseRevision: envelope.expectedRevision, status: jobId ? "queued" : "completed", requestJson: JSON.stringify(envelope), responseJson: jobId ? null : JSON.stringify({ seasonPlan: true }), jobId: jobId ?? null, createdAt: now, completedAt: jobId ? null : now }).run();
    const messageText = envelope.action.kind === "season_chat" ? envelope.action.text : envelope.action.kind === "request_idea_page" || envelope.action.kind === "request_idea_variant" || envelope.action.kind === "preview_spine_revision" || envelope.action.kind === "build_story_arcs" || envelope.action.kind === "preview_season_revision" || envelope.action.kind === "submit_phase_feedback" || envelope.action.kind === "regenerate_discarded_episodes" ? envelope.action.instruction : envelope.action.kind === "rate_story_idea" || envelope.action.kind === "rate_season_artifact" || envelope.action.kind === "rate_season_session" ? envelope.action.note : undefined;
    if (messageText?.trim()) {
      const latest = tx.select({ sequence: plotLabMessages.sequence }).from(plotLabMessages).where(eq(plotLabMessages.sessionId, session.sessionId)).orderBy(desc(plotLabMessages.sequence)).limit(1).get();
      tx.insert(plotLabMessages).values({ id: `${envelope.actionId}:writer`, sessionId: session.sessionId, sequence: (latest?.sequence ?? 0) + 1, role: "writer", kind: envelope.action.kind === "season_chat" ? "season_chat" : "season_feedback", content: messageText.trim(), payloadJson: JSON.stringify({ action: envelope.action }), actionId: envelope.actionId, dependencyIdsJson: "[]", replayScope: "session", createdAt: now }).run();
    }
    const update = tx.update(plotLabSessions).set({ seasonPlanDraftJson: JSON.stringify(draft), seasonRouteDisposition: promoteMaster ? "master" : saveCandidate ? "candidate" : row.seasonRouteDisposition ?? (draft.spine.length ? "draft" : null), seasonRouteLabel: row.seasonRouteLabel ?? routeLabel(draft), seasonRouteMasteredAt: promoteMaster ? now : row.seasonRouteMasteredAt, seasonRouteMasteredBy: promoteMaster ? input.userId : row.seasonRouteMasteredBy, revision: envelope.expectedRevision + 1, phase: jobId ? "queued" : "complete", activeJobId: jobId ?? null, failedStage: null, updatedAt: now }).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision))).run();
    if (update.changes !== 1) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
  });

  const writerEditedEpisodes = draft.episodes.filter((episode) => {
    const previous = originalEpisodesByNumber.get(episode.number);
    return previous && (previous.plot !== episode.plot || previous.title !== episode.title || previous.artifactVersion !== episode.artifactVersion);
  });
  if (writerEditedEpisodes.length && !jobId) {
    await captureWriterEpisodeLineage({ documentId: input.documentId, userId: input.userId, sessionId: session.sessionId, actionId: envelope.actionId, draft, episodes: writerEditedEpisodes });
  }
  if (envelope.action.kind === "approve_episode_batch") {
    await captureAcceptedEpisodeLineage({ documentId: input.documentId, userId: input.userId, sessionId: session.sessionId, actionId: envelope.actionId, batchId: envelope.action.batchId, draft });
  }
  if (promoteMaster || publishBatchId) {
    const episodeNumbers = publishBatchId ? episodeNumbersForBatch(episodeBatchOrThrow(draft, publishBatchId)) : undefined;
    await bindPromotedPlotsToLineage({ documentId: input.documentId, userId: input.userId, sessionId: session.sessionId, actionId: envelope.actionId, draft, episodeNumbers });
  }

  if (jobId) startSeasonPlanJob(jobId);
  return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, limit: 50 });
}
