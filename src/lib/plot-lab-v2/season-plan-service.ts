import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@/lib/db/schema";
import { aiJobs, documents, plotLabActions, plotLabMessages, plotLabSessions, tabs } from "@/lib/db/schema";
import { taggedToTiptapJson } from "@/lib/ai/tagged-tiptap";
import { extractEpisodeSections } from "@/lib/editor/episode-sections";
import type { PlotLabSessionState } from "@/lib/plot-lab-v2/contracts";
import {
  createEmptySeasonPlanDraft,
  hydrateSeasonPlanDraft,
  isSeasonPlanAction,
  type PlotLabSeasonPlanAction,
  type PlotLabSeasonPlanDraft,
  type SeasonPlanConflict,
} from "@/lib/plot-lab-v2/season-plan-contracts";
import { resolveSeasonPlanGemini } from "@/lib/plot-lab-v2/season-plan-ai";
import { compileSeasonPlanSource } from "@/lib/plot-lab-v2/season-plan-source";
import { DrizzlePlotLabRepository } from "@/lib/plot-lab-v2/repository";
import { startSeasonPlanJob } from "@/lib/plot-lab-v2/season-plan-runner";
import { isPlotLabActionId } from "@/lib/plot-lab-v2/action-idempotency";

type Database = BetterSQLite3Database<typeof schema>;

export interface SeasonPlanEnvelope {
  actionId: string;
  expectedRevision: number;
  action: PlotLabSeasonPlanAction;
}

export class SeasonPlanServiceError extends Error {
  readonly code: "INVALID_ACTION" | "SESSION_STALE" | "ACTION_IN_PROGRESS" | "SOURCE_CONFLICT";
  readonly status: number;

  constructor(code: SeasonPlanServiceError["code"], message: string, status = 422) {
    super(message);
    this.name = "SeasonPlanServiceError";
    this.code = code;
    this.status = status;
  }
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function nonEmpty(value: unknown, max = 20_000): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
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
    case "begin_season_plan":
      if (!(["direct", "guided"] as unknown[]).includes(action.mode) || (action.guidance != null && typeof action.guidance !== "string")) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose how you want to build the story.");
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
      if (!nonEmpty(action.title, 200) || !nonEmpty(action.promise, 2_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "A title and story promise are required.");
      break;
    case "approve_story_arcs":
      if (action.guidanceByArc != null && typeof action.guidanceByArc !== "object") throw new SeasonPlanServiceError("INVALID_ACTION", "Arc guidance must be an object.");
      break;
    case "edit_episode_plot":
      if (!Number.isInteger(action.episodeNumber) || !nonEmpty(action.plot, 10_000)) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose an episode and add its plot.");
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

function appendTagged(existing: string | null, tagged: string): string {
  const current = existing ? JSON.parse(existing) as { type: string; content?: unknown[] } : { type: "doc", content: [] };
  const addition = JSON.parse(taggedToTiptapJson(tagged)) as { content?: unknown[] };
  return JSON.stringify({ type: "doc", content: [...(current.content ?? []), ...(addition.content ?? [])] });
}

function decisionsTagged(draft: PlotLabSeasonPlanDraft): string {
  return [
    `[H2] Levi full-series plan v${draft.version}`,
    `[P] ${draft.seasonPromise ?? "Approved full-series direction"}`,
    ...draft.arcs.flatMap((arc) => [
      `[H3] Story arc ${arc.order}: ${arc.title} (Episodes ${arc.startEpisode}-${arc.endEpisode})`,
      `[P] Starts with: ${arc.entryState}`,
      `[P] What changes: ${arc.seasonChange}`,
      `[P] Ends with: ${arc.exitState}`,
    ]),
  ].join("\n");
}

function plotsTagged(draft: PlotLabSeasonPlanDraft): string {
  return draft.episodes.map((episode) => [
    `[H3] Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}`,
    `[P] ${episode.plot}`,
  ].join("\n")).join("\n");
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
  if (action.kind === "approve_story_spine") return "ideas";
  if (action.kind === "preview_spine_revision") return "spine_revision";
  if (action.kind === "build_story_arcs") return "arcs";
  if (action.kind === "approve_story_arcs") return "episodes";
  if (action.kind === "retry_missing_episodes") return "episodes";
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

function revisionPreview(draft: PlotLabSeasonPlanDraft, instruction: string) {
  const explicit = [...instruction.matchAll(/episode\s*(\d+)/gi)].map((match) => Number(match[1])).filter(Number.isFinite);
  const first = explicit.length ? Math.min(...explicit) : draft.startEpisode ?? draft.episodes[0]?.number ?? 2;
  const last = draft.endingEpisode ?? draft.episodes.at(-1)?.number ?? first;
  const affected = draft.arcs.filter((arc) => arc.endEpisode >= first).map((arc) => arc.id);
  return {
    instruction: instruction.trim(),
    firstAffectedEpisode: first,
    lastAffectedEpisode: last,
    affectedArcIds: affected,
    explanation: `This changes Episode ${first} and carries the consequences through Episode ${last}.`,
  };
}

async function ensureSession(database: Database, input: { documentId: string; userId: string; isAdmin: boolean; expectedRevision: number; action: PlotLabSeasonPlanAction }): Promise<PlotLabSessionState> {
  const repository = new DrizzlePlotLabRepository(database);
  const existing = await repository.getActiveSession(input.documentId, input.userId, input.isAdmin);
  if (existing) return existing;
  if (input.action.kind !== "begin_season_plan" || input.expectedRevision !== 0) throw new SeasonPlanServiceError("SESSION_STALE", "Start a new Plot Lab session first.", 409);
  const document = database.select({ orientation: documents.orientation }).from(documents).where(eq(documents.id, input.documentId)).get();
  if (!document) throw new SeasonPlanServiceError("SESSION_STALE", "The document no longer exists.", 404);
  return repository.createIntakeSession({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, sessionId: randomUUID(), orientation: document.orientation });
}

export async function executeSeasonPlanAction(input: {
  database: Database;
  documentId: string;
  userId: string;
  isAdmin: boolean;
  envelope: SeasonPlanEnvelope;
}): Promise<{ session: PlotLabSessionState; messages: unknown[] }> {
  const { database, envelope } = input;
  const session = await ensureSession(database, { ...input, expectedRevision: envelope.expectedRevision, action: envelope.action });
  if (session.revision !== envelope.expectedRevision) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
  const existingAction = database.select().from(plotLabActions).where(eq(plotLabActions.actionId, envelope.actionId)).get();
  const hash = requestHash(envelope);
  if (existingAction) {
    if (existingAction.requestHash !== hash) throw new SeasonPlanServiceError("INVALID_ACTION", "That action ID was already used for a different change.", 409);
    return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, limit: 50 });
  }
  if (session.activeJobId) throw new SeasonPlanServiceError("ACTION_IN_PROGRESS", "Levi is already building this story plan.", 409);

  const source = await compileSeasonPlanSource(database, input.documentId);
  const now = new Date();
  let draft = session.seasonPlanDraft ? hydrateSeasonPlanDraft(session.seasonPlanDraft, now.toISOString()) : createEmptySeasonPlanDraft(envelope.action.kind === "begin_season_plan" ? envelope.action.mode : "guided", now.toISOString());
  const mode = jobMode(envelope.action, draft.failedStage);
  let persistPlan = false;

  if (envelope.action.kind === "begin_season_plan") {
    draft = { ...createEmptySeasonPlanDraft(envelope.action.mode, now.toISOString()), guidance: envelope.action.guidance?.trim() ?? "", sourceReceipt: source.receipt };
  } else if (envelope.action.kind === "preview_spine_revision" && envelope.action.target) {
    draft = recordTargetedDownFeedback(draft, envelope.action.target, envelope.action.instruction, now);
  } else if (envelope.action.kind === "edit_established_spine_summary") {
    const action = envelope.action;
    const { movementId } = action;
    const movement = draft.spine.find((item) => item.id === movementId);
    if (!movement?.establishedByExistingEpisodes) throw new SeasonPlanServiceError("INVALID_ACTION", "Only story-grounded movement summaries can be edited directly.");
    draft = {
      ...draft,
      spine: draft.spine.map((item) => item.id === movement.id ? {
        ...item,
        title: action.title.trim(),
        dramaticPurpose: action.dramaticPurpose.trim(),
        whatChanges: action.whatChanges.trim(),
        dramaticQuestion: action.dramaticQuestion.trim(),
        irreversibleTurn: action.irreversibleTurn.trim(),
        artifactVersion: item.artifactVersion + 1,
      } : item),
      updatedAt: now.toISOString(),
    };
  } else if (envelope.action.kind === "set_story_idea") {
    const { ideaId, selected } = envelope.action;
    if (draft.status !== "ideas_ready") throw new SeasonPlanServiceError("INVALID_ACTION", "Wait until the story ideas are ready.");
    const selectedCount = draft.ideas.filter((idea) => idea.preference === "up").length;
    if (selected && selectedCount >= 7) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose no more than seven story ideas.");
    const preference = selected ? "up" as const : "neutral" as const;
    const ideas = draft.ideas.map((idea) => idea.id === ideaId ? { ...idea, selected, preference } : idea);
    draft = { ...draft, ideas, ideaPages: draft.ideaPages.map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideas.find((item) => item.id === idea.id) ?? idea) })), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "rate_story_idea") {
    const { ideaId, rating, note } = envelope.action;
    const selectedCount = draft.ideas.filter((idea) => idea.preference === "up" && idea.id !== ideaId).length;
    if (rating === "up" && selectedCount >= 7) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose no more than seven story ideas.");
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
    if (selectedWithoutPair >= 7) throw new SeasonPlanServiceError("INVALID_ACTION", "Remove one shortlisted Story beat before choosing this take.");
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
    if (draft.ideas.filter((idea) => idea.preference === "up").length >= 7) throw new SeasonPlanServiceError("INVALID_ACTION", "Remove one shortlisted idea before adding another in-story idea.");
    const firstMovement = draft.spine[0]?.id; const lastMovement = draft.spine.at(-1)?.id;
    const idea = { id: `writer-${randomUUID()}`, title: envelope.action.title.trim(), promise: envelope.action.promise.trim(), characters: [], canonBridge: "Added by the writer.", exampleEscalation: "Levi will develop this across the approved spine.", possiblePayoff: "Levi will close this by the ending.", episodeReach: "Across multiple spine movements.", origin: "writer" as const, boldness: "grounded" as const, spineJourney: { introducedMovementIds: firstMovement ? [firstMovement] : [], developedMovementIds: draft.spine.slice(1, -1).map((movement) => movement.id), turnMovementIds: draft.spine.length > 2 ? [draft.spine[Math.floor(draft.spine.length / 2)].id] : [], payoffMovementIds: lastMovement ? [lastMovement] : [], aftermathMovementIds: [] }, selected: true, preference: "up" as const, whyItWorks: "This is an explicit writer priority.", watchout: "Levi should connect it to existing canon rather than bolt it on.", artifactVersion: 1 };
    const pageIndex = draft.ideaPages.findIndex((page) => page.lens === "writer");
    const ideaPages = pageIndex >= 0 ? draft.ideaPages.map((page, index) => index === pageIndex ? { ...page, ideas: [...page.ideas, idea] } : page) : [...draft.ideaPages, { id: "writer-ideas", title: "My ideas", lens: "writer" as const, ideas: [idea], generatedAt: now.toISOString() }];
    draft = { ...draft, ideas: [...draft.ideas, idea], ideaPages, updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "approve_story_arcs") {
    const guidanceByArc = envelope.action.guidanceByArc ?? {};
    draft = { ...draft, arcs: draft.arcs.map((arc) => {
      const nextGuidance = String(guidanceByArc[arc.id] ?? "").trim() || undefined;
      const changed = nextGuidance !== arc.writerGuidance;
      return { ...arc, writerGuidance: nextGuidance, contractVersion: changed ? (arc.contractVersion ?? 1) + 1 : (arc.contractVersion ?? 1) };
    }), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "season_chat") {
    draft = { ...draft, guidance: [draft.guidance, envelope.action.text.trim()].filter(Boolean).join("\n"), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "build_story_arcs" && envelope.action.instruction?.trim()) {
    draft = { ...draft, guidance: [draft.guidance, envelope.action.instruction.trim()].filter(Boolean).join("\n"), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "edit_episode_plot") {
    const { episodeNumber, plot } = envelope.action;
    draft = { ...draft, episodes: draft.episodes.map((episode) => episode.number === episodeNumber ? { ...episode, plot: plot.trim(), writerEdited: true } : episode), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "preview_season_revision") {
    if (envelope.action.target && ["spine", "arc", "episode"].includes(envelope.action.target.artifactType)) {
      draft = recordTargetedDownFeedback(draft, envelope.action.target as { artifactType: "spine" | "arc" | "episode"; artifactId: string; artifactVersion: number }, envelope.action.instruction, now);
    }
    draft = { ...draft, revisionPreview: revisionPreview(draft, envelope.action.instruction), updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "apply_spine_revision") {
    if (!draft.spineRevisionPreview) throw new SeasonPlanServiceError("INVALID_ACTION", "Preview the spine change before applying it.");
    draft = { ...draft, spine: draft.spineRevisionPreview.proposedSpine, spineRevisionPreview: undefined, status: "spine_ready", updatedAt: now.toISOString() };
  } else if (envelope.action.kind === "resolve_season_conflict") {
    const { conflictId, resolution } = envelope.action;
    draft = { ...draft, conflicts: draft.conflicts.map((conflict) => conflict.id === conflictId ? { ...conflict, resolution } : conflict), updatedAt: now.toISOString() };
  }

  if (envelope.action.kind === "build_story_arcs") {
    const selected = draft.ideas.filter((idea) => idea.preference === "up").length;
    if (selected < 5 || selected > 7) throw new SeasonPlanServiceError("INVALID_ACTION", "Choose five to seven story ideas before building the arcs.");
  }
  if (envelope.action.kind === "approve_story_spine" && !draft.spine.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Build the story spine before exploring Story beats.");
  if (envelope.action.kind === "retry_missing_episodes" && !draft.episodeGenerationIssues.length) throw new SeasonPlanServiceError("INVALID_ACTION", "There are no missing episodes to retry.");
  if (envelope.action.kind === "apply_season_revision" && !draft.revisionPreview) throw new SeasonPlanServiceError("INVALID_ACTION", "Preview the story change before applying it.");

  if (envelope.action.kind === "save_season_plan") {
    const changed = draft.sourceReceipt?.sourceHash !== source.receipt.sourceHash;
    const acceptedConflict = draft.conflicts.some((conflict) => conflict.resolution === "change_direction");
    if (changed && !acceptedConflict) {
      const conflict: SeasonPlanConflict = { id: randomUUID(), message: "The source story changed after this plan was created, so choose whether to preserve the existing story or use this new direction.", sourceRef: "Current Plot Lab source", proposedChange: "Save the approved full-series plan" };
      draft = { ...draft, conflicts: [conflict], status: "review", updatedAt: now.toISOString() };
    } else if (draft.conflicts.some((conflict) => conflict.resolution === "keep_existing")) {
      draft = { ...draft, status: "review", warnings: [...draft.warnings, "The existing story was kept; this plan was not saved."], updatedAt: now.toISOString() };
    } else {
      if (!draft.episodes.length || !draft.arcs.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Build and review the episode plan before saving.");
      if (draft.episodeGenerationIssues.length) throw new SeasonPlanServiceError("INVALID_ACTION", "Retry the missing episodes before saving the plan.");
      persistPlan = true;
      draft = { ...draft, status: "saved", savedAt: now.toISOString(), updatedAt: now.toISOString() };
    }
  }

  let jobId: string | undefined;
  let modelId = "none";
  if (mode) {
    const model = await resolveSeasonPlanGemini();
    modelId = model.modelId;
    jobId = randomUUID();
    draft = { ...draft, status: statusFor(mode), activeJobId: jobId, failedStage: undefined, updatedAt: now.toISOString() };
  }

  database.transaction((tx) => {
    const row = tx.select().from(plotLabSessions).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision))).get();
    if (!row) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
    if (persistPlan) {
      const tabRows = tx.select().from(tabs).where(eq(tabs.documentId, input.documentId)).all();
      const plots = tabRows.find((tab) => tab.type === "microdrama_plots");
      const decisions = tabRows.find((tab) => tab.type === "plot_lab_decisions");
      if (!plots || !decisions) throw new SeasonPlanServiceError("INVALID_ACTION", "The canonical Plot Lab tabs are missing.");
      const existingNumbers = new Set(extractEpisodeSections(plots.content).map((episode) => episode.number));
      const duplicate = draft.episodes.find((episode) => existingNumbers.has(episode.number));
      if (duplicate) throw new SeasonPlanServiceError("SOURCE_CONFLICT", `Episode ${duplicate.number} already exists in Microdrama Plots.`, 409);
      tx.update(tabs).set({ content: appendTagged(decisions.content, decisionsTagged(draft)), updatedAt: now }).where(eq(tabs.id, decisions.id)).run();
      tx.update(tabs).set({ content: appendTagged(plots.content, plotsTagged(draft)), updatedAt: now }).where(eq(tabs.id, plots.id)).run();
    }
    if (jobId && mode) {
      tx.insert(aiJobs).values({ id: jobId, documentId: input.documentId, promptKind: "plot_lab_season_plan", status: "pending", modelId, thinking: true, createdBy: input.userId, plotLabSessionId: session.sessionId, concurrencyKey: `plot-lab-season:${session.sessionId}`, sessionRevision: envelope.expectedRevision + 1, inputSnapshotJson: JSON.stringify({ mode, source, draft, actionId: envelope.actionId, instruction: "instruction" in envelope.action ? envelope.action.instruction : undefined, targetIdeaId: envelope.action.kind === "request_idea_variant" ? envelope.action.ideaId : undefined, target: "target" in envelope.action ? envelope.action.target : undefined }), currentStage: mode === "arcs" ? "season_arc_planning" : mode === "episodes" || mode === "revision" ? "season_episode_writing" : mode === "ideas" || mode === "additional_page" || mode === "variant" ? "season_ideation" : "season_mapping", createdAt: now }).run();
    }
    tx.insert(plotLabActions).values({ id: envelope.actionId, actionId: envelope.actionId, documentId: input.documentId, sessionId: session.sessionId, createdBy: input.userId, requestHash: hash, actionKind: envelope.action.kind, baseRevision: envelope.expectedRevision, status: jobId ? "queued" : "completed", requestJson: JSON.stringify(envelope), responseJson: jobId ? null : JSON.stringify({ seasonPlan: true }), jobId: jobId ?? null, createdAt: now, completedAt: jobId ? null : now }).run();
    const messageText = envelope.action.kind === "season_chat" ? envelope.action.text : envelope.action.kind === "request_idea_page" || envelope.action.kind === "request_idea_variant" || envelope.action.kind === "preview_spine_revision" || envelope.action.kind === "build_story_arcs" || envelope.action.kind === "preview_season_revision" ? envelope.action.instruction : envelope.action.kind === "rate_story_idea" || envelope.action.kind === "rate_season_artifact" || envelope.action.kind === "rate_season_session" ? envelope.action.note : undefined;
    if (messageText?.trim()) {
      const latest = tx.select({ sequence: plotLabMessages.sequence }).from(plotLabMessages).where(eq(plotLabMessages.sessionId, session.sessionId)).orderBy(desc(plotLabMessages.sequence)).limit(1).get();
      tx.insert(plotLabMessages).values({ id: `${envelope.actionId}:writer`, sessionId: session.sessionId, sequence: (latest?.sequence ?? 0) + 1, role: "writer", kind: envelope.action.kind === "season_chat" ? "season_chat" : "season_feedback", content: messageText.trim(), payloadJson: JSON.stringify({ action: envelope.action }), actionId: envelope.actionId, dependencyIdsJson: "[]", replayScope: "session", createdAt: now }).run();
    }
    const update = tx.update(plotLabSessions).set({ seasonPlanDraftJson: JSON.stringify(draft), revision: envelope.expectedRevision + 1, phase: jobId ? "queued" : "complete", activeJobId: jobId ?? null, failedStage: null, updatedAt: now }).where(and(eq(plotLabSessions.id, session.sessionId), eq(plotLabSessions.revision, envelope.expectedRevision))).run();
    if (update.changes !== 1) throw new SeasonPlanServiceError("SESSION_STALE", "The story plan changed in another window.", 409);
  });

  if (jobId) startSeasonPlanJob(jobId);
  return new DrizzlePlotLabRepository(database).getSessionThread({ documentId: input.documentId, userId: input.userId, isAdmin: input.isAdmin, limit: 50 });
}
