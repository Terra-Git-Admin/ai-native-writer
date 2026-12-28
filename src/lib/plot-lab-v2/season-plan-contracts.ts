export type SeasonPlanMode = "direct" | "guided";
export type SeasonPlanFlowType = "pre_monet" | "post_monet";
export type SeasonPlanRating = "up" | "down" | "neutral";
export type SeasonArtifactType = "spine" | "idea" | "arc" | "episode" | "arc_map" | "episode_plan" | "session";
export type SeasonIdeaLens = "roles" | "relationships" | "power" | "cinematic" | "writer" | "additional" | "legacy";
export const SEASON_BEAT_TYPES = ["romance", "betrayal", "secret_reveal", "rivalry_power", "family_loyalty", "revenge", "danger", "ambition_duty", "sacrifice_choice"] as const;
export type SeasonGeneratedBeatType = typeof SEASON_BEAT_TYPES[number];
export type SeasonBeatType = SeasonGeneratedBeatType | "legacy";
export type SeasonBeatActivationWindow = "pre_monetization" | "post_monetization";
export type SeasonPlanPhase = "story_spine" | "story_beats" | "enriched_spine" | "episode_plan";
export type SeasonPlanStep = "story_spine" | "story_beats" | "episode_plan";
export type SeasonRouteDisposition = "draft" | "candidate" | "master" | "superseded";
export type SeasonPhaseVersionStatus = "proposal" | "approved" | "superseded" | "rejected";

export const MIN_SELECTED_STORY_BEATS = 3;
export const TARGET_SELECTED_STORY_BEATS = 3;
export const MAX_SELECTED_STORY_BEATS = 4;

export type SeasonPlanStatus = "idle" | "generating_spine" | "spine_ready" | "generating_ideas" | "ideas_ready" | "generating_arcs" | "arcs_ready" | "generating_episodes" | "review" | "saving" | "saved" | "recoverable_error";

export interface SeasonPlanSourceSection { key: string; label: string; hash: string; characters: number; sourceTabId?: string }
export interface CanonicalEpisodeReceipt { episodeNumber: number; contentHash: string }
export interface SeasonPlanSourceReceipt {
  capturedAt: string;
  sourceHash: string;
  canonicalPlotsHash?: string;
  canonicalEpisodes?: CanonicalEpisodeReceipt[];
  continuationEpisode?: number;
  continuationAnchorEpisode?: number;
  latestPlottedEpisode?: number;
  latestScriptedEpisode?: number;
  monetizationEpisode?: number;
  sections: SeasonPlanSourceSection[];
}
export type SeasonCharacterAnchorOrigin = "source" | "invented";
export type SeasonCharacterAnchorFunction = "pull_closer" | "push_apart" | "advance_plot";

export interface SeasonCharacterAnchor {
  character: string;
  role: "protagonist" | "primary_counterpart" | "key_supporting";
  anchor: string;
  dramaticMeaning: string;
  sourceEvidence: string;
  origin: SeasonCharacterAnchorOrigin;
}

export interface SeasonCharacterAnchorUse {
  character: string;
  anchor: string;
  function: SeasonCharacterAnchorFunction;
  movementIds: string[];
  effect: string;
}

export interface SeasonStoryState {
  audiencePromise: string; protagonistPursuit: string; relationshipState: string; oppositionState: string;
  romanceLed: boolean; primaryRomanceCharacters: string[];
  openPromises: string[]; roleCapabilities: string[]; recentPressurePatterns: string[]; canonFacts: string[]; groundedInferences: string[];
  characterAnchors: SeasonCharacterAnchor[];
  behavioralRules?: string[];
}

export interface SeasonSpineMovement {
  id: string; order: number; title: string; dramaticPurpose: string; whatChanges: string; dramaticQuestion: string; irreversibleTurn: string;
  approximateStartEpisode: number; approximateEndEpisode: number; establishedByExistingEpisodes: boolean; artifactVersion: number; rating?: SeasonPlanRating; feedback?: string;
}

export interface SeasonBeatJourney {
  introducedMovementIds: string[]; developedMovementIds: string[]; turnMovementIds: string[]; payoffMovementIds: string[]; aftermathMovementIds: string[];
}

export type SeasonStoryIdeaOrigin = "story" | "role" | "world" | "film_mechanic" | "writer";
export interface SeasonStoryIdea {
  id: string; title: string; promise: string; characters: string[]; canonBridge: string; exampleEscalation: string; possiblePayoff: string; episodeReach: string;
  origin: SeasonStoryIdeaOrigin; boldness: "grounded" | "expanded" | "bold";
  beatType: SeasonBeatType;
  recommendedActivationWindow: SeasonBeatActivationWindow;
  activationWindow: SeasonBeatActivationWindow;
  spineJourney?: SeasonBeatJourney;
  characterAnchorUses: SeasonCharacterAnchorUse[];
  /** Legacy v1 compatibility. v2 derives this from preference === "up". */
  selected?: boolean;
  preference: SeasonPlanRating; feedback?: string; whyItWorks: string; watchout: string;
  parentIdeaId?: string; variantGroupId?: string; artifactVersion: number; generatedByJobId?: string;
}

export interface SeasonIdeaPage { id: string; title: string; lens: SeasonIdeaLens; instruction?: string; ideas: SeasonStoryIdea[]; generatedAt: string }
export interface SeasonThreadPlan {
  ideaId: string;
  introducedArcId: string;
  developedArcIds: string[];
  payoffArcId: string;
  resolution: string;
  setupEpisodeNumbers?: number[];
  activationEpisode?: number;
  turnEpisode?: number;
  payoffEpisode?: number;
}
export interface SeasonCharacterThread {
  character: string;
  linkedIdeaId: string;
  introductionEpisode: number;
  immediateEffect: string;
  returnEpisodes: number[];
  payoffOrExit: string;
}

export interface SeasonArc {
  id: string; order: number; title: string; startEpisode: number; endEpisode: number; status?: "completed" | "current" | "planned";
  phasePurpose: string; dramaticQuestion: string; entryState: string; seasonChange: string; irreversibleTurn: string; exitState: string; ideaIds: string[];
  isClimaxClosure?: boolean;
  /** v1 compatibility aliases retained for saved drafts. */
  startsWith?: string; whatChanges?: string; endsWith?: string; dominantIdeaId?: string; supportingIdeaIds?: string[];
  writerGuidance?: string; newCanon: string[]; contractVersion: number; artifactVersion: number; rating?: SeasonPlanRating; feedback?: string;
}

export interface SeasonEpisodePlot {
  number: number; arcId: string; title?: string; plot: string; ideaIds: string[]; incomingCause: string;
  narrativeDay: string;
  narrativeTransition: "Start" | "Same day" | "Later same day" | "Next day" | "Flashback" | "Flashforward" | "Unknown";
  episodeFunction: string; primarySituation: string; dramaticMovements: string[];
  openingResponse: string;
  continuityMode: "continuous" | "response_then_time_jump" | "deliberate_deferral" | "new_sequence";
  characterChoice: string; changedState: string;
  outgoingHandoffType: "revelation" | "threat" | "demand" | "relationship_reversal" | "decision" | "obstruction" | "consequence" | "active_action" | "imminent_exposure";
  outgoingPressure: string;
  writerEdited?: boolean; arcContractVersion?: number; artifactVersion: number; rating?: SeasonPlanRating; feedback?: string;
}

export type SeasonEpisodeBatchId = "first" | "remaining";
export type SeasonEpisodeBatchStatus = "not_started" | "generating" | "review" | "approved" | "published";
export type SeasonEpisodeReviewStatus = "unreviewed" | "kept" | "discarded" | "source_locked";

export interface SeasonEpisodeBatch {
  id: SeasonEpisodeBatchId;
  startEpisode: number;
  endEpisode: number;
  episodeNumbers?: number[];
  status: SeasonEpisodeBatchStatus;
  approvedAt?: string;
  publishedAt?: string;
}

export interface SeasonEpisodeReview {
  status: SeasonEpisodeReviewStatus;
  artifactVersion: number;
  updatedAt: string;
}

export interface SeasonEpisodeGenerationIssue {
  episodeNumber: number; arcId: string; message: string; attempts: number;
}

export interface SeasonOpeningBrief {
  openingMovementId: string;
  openingMovementVersion: number;
  centralMovement: string;
  beatLines: Array<{ ideaId: string; artifactVersion: number; activationWindow: SeasonBeatActivationWindow; sentence: string }>;
  latestAcceptedEpisode?: { number: number; text: string };
  approvedAt: string;
  contentHash: string;
}

export interface SeasonMonetizationPlan {
  targetEpisode: number;
  eventOnsetEpisode?: number;
  paywallImage: string;
  desiredTurn: string;
  viewerInvestment: string;
  responsibleCharacters: string[];
  motiveAccessOpportunity: string;
  setupSteps: Array<{ episodeNumber: number; purpose: string; visibleSetup: string }>;
  episode7Trigger: string;
  setupDependencies: string[];
  convergingIdeaIds: string[];
  nextEpisodeConsequence: string;
  paidStoryPromise: string;
}

export interface SeasonWriterDirective {
  id: string;
  instruction: string;
  sourcePhase: SeasonPlanPhase | "start" | "chat";
  targetArtifactType?: SeasonArtifactType;
  targetArtifactId?: string;
  targetEpisode?: number;
  targetEpisodes?: number[];
  targetTransitions?: Array<{ fromEpisode: number; toEpisode: number }>;
  directiveKind?: "canon" | "character" | "episode" | "transition" | "global_style";
  scope: "global" | "phase" | "target";
  persistsDownstream: boolean;
  flowType?: SeasonPlanFlowType;
  status?: "active" | "archived";
  scopeStartEpisode?: number;
  scopeEndEpisode?: number;
  confirmedLockedChange?: boolean;
  voiceTakeId?: string;
  createdAt: string;
}

export interface SeasonPlanFailure { stage: string; code: string; message: string; retryable: boolean; repairAttempted: boolean }
export interface SeasonPlanFeedbackEvent { id: string; artifactType: SeasonArtifactType; artifactId: string; artifactVersion: number; rating: SeasonPlanRating; note?: string; createdAt: string }
export interface SeasonPlanConflict { id: string; message: string; sourceRef: string; proposedChange: string; resolution?: "keep_existing" | "change_direction" }
export interface SeasonPlanRevisionPreview { instruction: string; firstAffectedEpisode: number; lastAffectedEpisode: number; affectedArcIds: string[]; explanation: string }
export interface SeasonSpineRevisionPreview { instruction: string; targetMovementId?: string; proposedStoryState?: SeasonStoryState; proposedSpine: SeasonSpineMovement[]; directlyChangedMovementIds: string[]; downstreamMovementIds: string[]; preservedMovementIds: string[]; explanation: string }

export interface SeasonPhaseVersion {
  id: string;
  phase: SeasonPlanPhase;
  parentVersionId?: string;
  status: SeasonPhaseVersionStatus;
  author: "levi" | "writer" | "autobuild";
  content: unknown;
  changeSummary: string;
  preservedItemIds: string[];
  changedItemIds: string[];
  removedItemIds: string[];
  jobId?: string;
  voiceTakeId?: string;
  createdAt: string;
}

export interface SeasonLockedDecision {
  id: string;
  key: string;
  category: "story_promise" | "character" | "relationship" | "opposition" | "story_beat" | "plot_turn" | "monetization";
  statement: string;
  sourcePhase: SeasonPlanPhase;
  source: "accepted_source" | "writer" | "generated";
  sourceRefs: string[];
  status: "active" | "superseded";
  supersededBy?: string;
  lockedAt: string;
}

export interface SeasonCheckpointSnapshot {
  guidance: string;
  writerDirectives: SeasonWriterDirective[];
  storyState?: SeasonStoryState;
  spine: SeasonSpineMovement[];
  ideaPages: SeasonIdeaPage[];
  ideas: SeasonStoryIdea[];
  openingBrief?: SeasonOpeningBrief;
  phaseVersions: SeasonPhaseVersion[];
  lockedDecisions: SeasonLockedDecision[];
}

export interface SeasonPlanCheckpoint {
  id: string;
  step: SeasonPlanStep;
  label: string;
  createdAt: string;
  sourceHash: string;
  mode: SeasonPlanMode;
  snapshot: SeasonCheckpointSnapshot;
}

export interface SeasonDecisionImpact {
  id: string;
  instruction: string;
  sourcePhase: SeasonPlanPhase;
  earliestAffectedStep: SeasonPlanStep;
  checkpointId: string;
  affectedSteps: SeasonPlanStep[];
  conflictingDecisionIds: string[];
  requiresSourceRetcon: boolean;
  lockedEpisodeNumbers: number[];
  resumeAction?: "restart_from_checkpoint" | "regenerate_discarded";
  batchId?: SeasonEpisodeBatchId;
  targetEpisodeNumbers?: number[];
  expectedArtifactVersions?: Record<string, number>;
  createdAt: string;
}

export interface SeasonRouteProjection {
  decisionsSectionUid?: string;
  decisionsSectionHash?: string;
  managedPlotSectionUids: string[];
  managedPlotSectionHashes: Record<string, string>;
}

export interface PlotLabSeasonPlanDraft {
  schemaVersion: 11; mode: SeasonPlanMode; status: SeasonPlanStatus; guidance: string; storyState?: SeasonStoryState;
  flowType?: SeasonPlanFlowType; monetizationEpisode?: number; routeStartEpisode?: number; routeEndEpisode?: number;
  spine: SeasonSpineMovement[]; ideaPages: SeasonIdeaPage[]; ideas: SeasonStoryIdea[]; arcs: SeasonArc[]; threadPlan: SeasonThreadPlan[]; characterThreads: SeasonCharacterThread[]; episodes: SeasonEpisodePlot[]; episodeGenerationIssues: SeasonEpisodeGenerationIssue[]; feedbackEvents: SeasonPlanFeedbackEvent[];
  writerDirectives: SeasonWriterDirective[]; monetizationPlan?: SeasonMonetizationPlan;
  openingBrief?: SeasonOpeningBrief;
  sessionRating?: SeasonPlanRating; sessionFeedback?: string; startEpisode?: number; endingEpisode?: number; recommendedEndingEpisode?: number; endingExtensionRationale?: string; seasonPromise?: string;
  sourceReceipt?: SeasonPlanSourceReceipt; conflicts: SeasonPlanConflict[]; spineRevisionPreview?: SeasonSpineRevisionPreview; revisionPreview?: SeasonPlanRevisionPreview; warnings: string[]; failure?: SeasonPlanFailure;
  activePhase: SeasonPlanPhase; phaseVersions: SeasonPhaseVersion[]; checkpoints: SeasonPlanCheckpoint[]; lockedDecisions: SeasonLockedDecision[]; pendingDecisionImpact?: SeasonDecisionImpact; routeProjection: SeasonRouteProjection;
  episodeBatches: SeasonEpisodeBatch[]; episodeReviews: Record<string, SeasonEpisodeReview>;
  sourceBaseline?: unknown; migratedFromSchemaVersion?: number;
  version: number; activeJobId?: string; failedStage?: string; savedAt?: string; updatedAt: string;
}

export function selectedStoryBeatIds(draft: Pick<PlotLabSeasonPlanDraft, "ideas">): string[] {
  return draft.ideas.filter((idea) => idea.preference === "up").map((idea) => idea.id);
}

export function storyBeatSelectionMessage(count: number): string {
  if (count < MIN_SELECTED_STORY_BEATS) return `Select ${MIN_SELECTED_STORY_BEATS - count} more Story beat${MIN_SELECTED_STORY_BEATS - count === 1 ? "" : "s"}.`;
  if (count === TARGET_SELECTED_STORY_BEATS) return `${TARGET_SELECTED_STORY_BEATS} selected · Recommended`;
  if (count === MAX_SELECTED_STORY_BEATS) return `${MAX_SELECTED_STORY_BEATS} selected · Maximum`;
  return `Review the selection and keep ${MIN_SELECTED_STORY_BEATS}–${MAX_SELECTED_STORY_BEATS} Story beats.`;
}

export function createEmptySeasonPlanDraft(mode: SeasonPlanMode = "guided", now = new Date().toISOString(), flowType?: SeasonPlanFlowType, monetizationEpisode?: number): PlotLabSeasonPlanDraft {
  return { schemaVersion: 11, mode, status: "idle", guidance: "", flowType, monetizationEpisode, writerDirectives: [], spine: [], ideaPages: [], ideas: [], arcs: [], threadPlan: [], characterThreads: [], episodes: [], episodeGenerationIssues: [], feedbackEvents: [], conflicts: [], warnings: [], activePhase: "story_spine", phaseVersions: [], checkpoints: [], lockedDecisions: [], episodeBatches: [], episodeReviews: {}, routeProjection: { managedPlotSectionUids: [], managedPlotSectionHashes: {} }, version: 0, updatedAt: now };
}

export function landscapeChapterEndEpisode(startEpisode: number, proposedEndEpisode: number): number {
  return Math.min(Math.max(proposedEndEpisode, startEpisode + 4), startEpisode + 5);
}

export function episodeNumbersForBatch(batch: SeasonEpisodeBatch): number[] {
  if (batch.episodeNumbers?.length) return [...new Set(batch.episodeNumbers)].sort((left, right) => left - right);
  return Array.from({ length: Math.max(0, batch.endEpisode - batch.startEpisode + 1) }, (_, index) => batch.startEpisode + index);
}

export function missingEpisodeNumbers(canonicalEpisodeNumbers: Iterable<number>, endingEpisode: number, startingEpisode = 1): number[] {
  const canonical = new Set(canonicalEpisodeNumbers);
  return Array.from(
    { length: Math.max(0, endingEpisode - startingEpisode + 1) },
    (_, index) => startingEpisode + index,
  ).filter((episodeNumber) => !canonical.has(episodeNumber));
}

export function firstMissingEpisodeNumber(canonicalEpisodeNumbers: Iterable<number>): number {
  return firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, 1);
}

export function firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers: Iterable<number>, startingEpisode: number): number {
  const canonical = new Set(canonicalEpisodeNumbers);
  const start = Math.max(1, Math.floor(startingEpisode));
  const highest = canonical.size ? Math.max(...canonical) : start - 1;
  for (let episode = start; episode <= highest; episode += 1) {
    if (!canonical.has(episode)) return episode;
  }
  return Math.max(start, highest + 1);
}

export function episodeNumberRanges(episodeNumbers: Iterable<number>): Array<{ start: number; end: number }> {
  const sorted = [...new Set(episodeNumbers)].filter((number) => Number.isInteger(number) && number > 0).sort((left, right) => left - right);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const episodeNumber of sorted) {
    const current = ranges.at(-1);
    if (current && episodeNumber === current.end + 1) current.end = episodeNumber;
    else ranges.push({ start: episodeNumber, end: episodeNumber });
  }
  return ranges;
}

export function formatEpisodeNumberRanges(episodeNumbers: Iterable<number>): string {
  return episodeNumberRanges(episodeNumbers)
    .map((range) => range.start === range.end ? `Episode ${range.start}` : `Episodes ${range.start}–${range.end}`)
    .join(", ");
}

export function episodeBatchById(draft: Pick<PlotLabSeasonPlanDraft, "episodeBatches">, batchId: SeasonEpisodeBatchId): SeasonEpisodeBatch | undefined {
  return draft.episodeBatches.find((batch) => batch.id === batchId);
}

export function episodeBatchForNumber(draft: Pick<PlotLabSeasonPlanDraft, "episodeBatches">, episodeNumber: number): SeasonEpisodeBatch | undefined {
  return draft.episodeBatches.find((batch) => episodeNumbersForBatch(batch).includes(episodeNumber));
}

export function syncSeasonEpisodeWorkflow(
  draft: PlotLabSeasonPlanDraft,
  now = new Date().toISOString(),
  legacyApproved = false,
): PlotLabSeasonPlanDraft {
  const startEpisode = draft.routeStartEpisode ?? draft.startEpisode;
  const endingEpisode = draft.routeEndEpisode ?? draft.endingEpisode;
  if (!Number.isInteger(startEpisode) || !Number.isInteger(endingEpisode) || !startEpisode || !endingEpisode || endingEpisode < startEpisode) {
    return { ...draft, episodeBatches: draft.episodeBatches ?? [], episodeReviews: draft.episodeReviews ?? {} };
  }
  const canonicalEpisodeNumbers = draft.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? [];
  const plannedNumbers = missingEpisodeNumbers(canonicalEpisodeNumbers, endingEpisode, startEpisode);
  const ranges: Array<Pick<SeasonEpisodeBatch, "id" | "startEpisode" | "endEpisode" | "episodeNumbers">> = plannedNumbers.length ? [
    { id: "first", startEpisode: plannedNumbers[0], endEpisode: plannedNumbers.at(-1)!, episodeNumbers: plannedNumbers },
  ] : [];
  const previousBatches = new Map((draft.episodeBatches ?? []).map((batch) => [batch.id, batch]));
  const existingNumbers = new Set(draft.episodes.map((episode) => episode.number));
  const episodeReviews = { ...(draft.episodeReviews ?? {}) };
  for (const episode of draft.episodes) {
    const key = String(episode.number);
    const current = episodeReviews[key];
    if (!current || current.artifactVersion !== episode.artifactVersion) {
      episodeReviews[key] = {
        status: legacyApproved ? "kept" : "unreviewed",
        artifactVersion: episode.artifactVersion,
        updatedAt: now,
      };
    }
  }
  const episodeBatches = ranges.map((range): SeasonEpisodeBatch => {
    const previous = previousBatches.get(range.id);
    const sameRange = previous?.startEpisode === range.startEpisode && previous.endEpisode === range.endEpisode && JSON.stringify(previous.episodeNumbers ?? []) === JSON.stringify(range.episodeNumbers ?? []);
    if (sameRange && previous) return previous;
    const complete = episodeNumbersForBatch({ ...range, status: "not_started" }).every((number) => existingNumbers.has(number));
    return {
      ...range,
      status: legacyApproved && complete ? "approved" : complete ? "review" : "not_started",
      approvedAt: legacyApproved && complete ? now : undefined,
    };
  });
  return { ...draft, schemaVersion: 11, episodeBatches, episodeReviews };
}

export function seasonStepForPhase(phase: SeasonPlanPhase): SeasonPlanStep {
  return phase === "story_spine" ? "story_spine" : phase === "story_beats" ? "story_beats" : "episode_plan";
}

export function createSeasonCheckpoint(draft: PlotLabSeasonPlanDraft, step: SeasonPlanStep, now = new Date().toISOString()): SeasonPlanCheckpoint {
  const labels: Record<SeasonPlanStep, string> = { story_spine: "Story spine", story_beats: "Story beats", episode_plan: "Episode plan" };
  return {
    id: `checkpoint-${step}-${Date.parse(now) || now.replaceAll(/\W/g, "")}`,
    step,
    label: labels[step],
    createdAt: now,
    sourceHash: draft.sourceReceipt?.sourceHash ?? "",
    mode: draft.mode,
    snapshot: {
      guidance: draft.guidance,
      writerDirectives: draft.writerDirectives,
      storyState: draft.storyState,
      spine: draft.spine,
      ideaPages: step === "episode_plan" ? draft.ideaPages : [],
      ideas: step === "episode_plan" ? draft.ideas : [],
      openingBrief: step === "episode_plan" ? draft.openingBrief : undefined,
      phaseVersions: draft.phaseVersions,
      lockedDecisions: draft.lockedDecisions,
    },
  };
}

export function upsertSeasonCheckpoint(draft: PlotLabSeasonPlanDraft, step: SeasonPlanStep, now = new Date().toISOString()): PlotLabSeasonPlanDraft {
  const checkpoint = createSeasonCheckpoint(draft, step, now);
  return { ...draft, checkpoints: [...draft.checkpoints.filter((item) => item.step !== step), checkpoint] };
}

export function assertNoSupersededEntityLeak(draft: PlotLabSeasonPlanDraft): void {
  const retiredNames = draft.lockedDecisions
    .filter((item) => item.status === "superseded" && item.category === "character" && item.supersededBy === "writer-confirmed-change")
    .map((item) => item.statement.split(":")[0]?.trim())
    .filter((name): name is string => Boolean(name && name.length > 1));
  if (!retiredNames.length) return;
  const generated = JSON.stringify({ storyState: draft.storyState, spine: draft.spine, ideas: draft.ideas, arcs: draft.arcs, episodes: draft.episodes });
  const leaked = retiredNames.find((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(generated));
  if (leaked) throw new Error(`Superseded character ${leaked} still appears in regenerated story artifacts.`);
}

function decision(input: Omit<SeasonLockedDecision, "id" | "status" | "lockedAt">, now: string): SeasonLockedDecision {
  return { ...input, id: `${input.sourcePhase}:${input.key}:${Date.parse(now) || now}`, status: "active", lockedAt: now };
}

export function lockSeasonPhaseDecisions(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, now = new Date().toISOString()): PlotLabSeasonPlanDraft {
  const next: SeasonLockedDecision[] = [];
  if (phase === "story_spine" && draft.storyState) {
    next.push(
      decision({ key: "story.audience_promise", category: "story_promise", statement: draft.storyState.audiencePromise, sourcePhase: phase, source: "generated", sourceRefs: [] }, now),
      decision({ key: "story.protagonist_pursuit", category: "story_promise", statement: draft.storyState.protagonistPursuit, sourcePhase: phase, source: "generated", sourceRefs: [] }, now),
      decision({ key: "story.relationship_state", category: "relationship", statement: draft.storyState.relationshipState, sourcePhase: phase, source: "generated", sourceRefs: [] }, now),
      decision({ key: "story.opposition_state", category: "opposition", statement: draft.storyState.oppositionState, sourcePhase: phase, source: "generated", sourceRefs: [] }, now),
      ...draft.storyState.characterAnchors.map((anchor) => decision({ key: `character.${anchor.character.trim().toLocaleLowerCase()}`, category: "character", statement: `${anchor.character}: ${anchor.anchor}`, sourcePhase: phase, source: /\bepisode\s+\d+\b|accepted (?:plot|script)/i.test(anchor.sourceEvidence) ? "accepted_source" : anchor.origin === "source" ? "writer" : "generated", sourceRefs: [anchor.sourceEvidence] }, now)),
    );
  } else if (phase === "story_beats") {
    next.push(...draft.ideas.filter((idea) => idea.preference === "up").map((idea) => decision({ key: `beat.${idea.id}`, category: "story_beat", statement: `${idea.title}: ${idea.promise} (${idea.activationWindow})`, sourcePhase: phase, source: idea.origin === "writer" ? "writer" : "generated", sourceRefs: [] }, now)));
  } else if (phase === "enriched_spine" || phase === "episode_plan") {
    next.push(...draft.arcs.flatMap((arc) => arc.newCanon.map((statement, index) => decision({ key: `arc.${arc.id}.canon.${index + 1}`, category: "plot_turn", statement, sourcePhase: phase, source: "generated", sourceRefs: [arc.title] }, now))));
    if (draft.monetizationPlan) next.push(decision({ key: "season.monetization_turn", category: "monetization", statement: `Episode ${draft.monetizationPlan.targetEpisode}: ${draft.monetizationPlan.desiredTurn}`, sourcePhase: phase, source: "generated", sourceRefs: [] }, now));
  }
  if (!next.length) return draft;
  const nextKeys = new Set(next.map((item) => item.key));
  const lockedDecisions = draft.lockedDecisions.map((item) => item.status === "active" && nextKeys.has(item.key) ? { ...item, status: "superseded" as const, supersededBy: next.find((candidate) => candidate.key === item.key)?.id } : item);
  return { ...draft, lockedDecisions: [...lockedDecisions, ...next] };
}

function hydrateStoryIdea(idea: SeasonStoryIdea): SeasonStoryIdea {
  const recommendedActivationWindow = idea.recommendedActivationWindow ?? idea.activationWindow ?? "pre_monetization";
  return {
    ...idea,
    beatType: idea.beatType ?? "legacy",
    recommendedActivationWindow,
    activationWindow: idea.activationWindow ?? recommendedActivationWindow,
    characterAnchorUses: idea.characterAnchorUses ?? [],
  };
}

function hydrateEpisodePlot(episode: SeasonEpisodePlot): SeasonEpisodePlot {
  const fallbackMovement = episode.characterChoice?.trim() || episode.plot?.trim() || "Advance the current pressure.";
  const dramaticMovements = Array.isArray(episode.dramaticMovements)
    ? episode.dramaticMovements.map((movement) => movement.trim()).filter(Boolean).slice(0, 2)
    : [];
  const rawDay = String(episode.narrativeDay ?? "").trim();
  const dayMatch = rawDay.match(/^(?:Day\s+)?([+-]?\d+)$/i);
  const narrativeDay = dayMatch
    ? `Day ${Number(dayMatch[1])}`
    : episode.number === 1 ? "Day 0" : "Unknown";
  const allowedTransitions = new Set(["Start", "Same day", "Later same day", "Next day", "Flashback", "Flashforward", "Unknown"]);
  const narrativeTransition = allowedTransitions.has(episode.narrativeTransition)
    ? episode.narrativeTransition
    : episode.number === 1 ? "Start" : "Unknown";
  return {
    ...episode,
    episodeFunction: episode.episodeFunction?.trim() || episode.changedState?.trim() || episode.title?.trim() || "Advance the current pressure.",
    primarySituation: episode.primarySituation?.trim() || episode.openingResponse?.trim() || episode.incomingCause?.trim() || "Continue the current situation.",
    dramaticMovements: dramaticMovements.length ? dramaticMovements : [fallbackMovement],
    openingResponse: episode.openingResponse ?? episode.incomingCause,
    continuityMode: episode.continuityMode ?? "continuous",
    narrativeDay,
    narrativeTransition,
    outgoingHandoffType: episode.outgoingHandoffType ?? "consequence",
  };
}

/** Hydrates local v1 sessions without making the writer restart or lose selections. */
export function hydrateSeasonPlanDraft(value: unknown, now = new Date().toISOString()): PlotLabSeasonPlanDraft {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (raw.schemaVersion === 3 || raw.schemaVersion === 4 || raw.schemaVersion === 5 || raw.schemaVersion === 6 || raw.schemaVersion === 7 || raw.schemaVersion === 8 || raw.schemaVersion === 9 || raw.schemaVersion === 10 || raw.schemaVersion === 11) {
    const draft = raw as unknown as PlotLabSeasonPlanDraft;
    const characterAnchors = draft.storyState?.characterAnchors ?? [];
    const ideas = (draft.ideas ?? []).map(hydrateStoryIdea);
    const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));
    const ideaPages = (draft.ideaPages ?? []).map((page) => ({ ...page, ideas: page.ideas.map((idea) => ideaById.get(idea.id) ?? hydrateStoryIdea(idea)) }));
    const hydrated: PlotLabSeasonPlanDraft = {
      ...draft,
      schemaVersion: 11,
      migratedFromSchemaVersion: raw.schemaVersion !== 11 ? Number(raw.schemaVersion) : draft.migratedFromSchemaVersion,
      storyState: draft.storyState ? { ...draft.storyState, romanceLed: draft.storyState.romanceLed ?? false, primaryRomanceCharacters: draft.storyState.primaryRomanceCharacters ?? [], characterAnchors } : undefined,
      warnings: [...new Set(draft.warnings ?? [])], spine: draft.spine ?? [], ideaPages, ideas,
      threadPlan: draft.threadPlan ?? [], characterThreads: draft.characterThreads ?? [], episodeGenerationIssues: draft.episodeGenerationIssues ?? [],
      episodes: (draft.episodes ?? []).map(hydrateEpisodePlot),
      monetizationPlan: draft.monetizationPlan ? {
        ...draft.monetizationPlan,
        eventOnsetEpisode: draft.monetizationPlan.eventOnsetEpisode ?? draft.monetizationPlan.targetEpisode,
        paywallImage: draft.monetizationPlan.paywallImage ?? draft.monetizationPlan.desiredTurn,
        viewerInvestment: draft.monetizationPlan.viewerInvestment ?? draft.monetizationPlan.desiredTurn,
        responsibleCharacters: draft.monetizationPlan.responsibleCharacters ?? [],
        motiveAccessOpportunity: draft.monetizationPlan.motiveAccessOpportunity ?? "Use established motive, access, and opportunity.",
        setupSteps: draft.monetizationPlan.setupSteps ?? [],
        episode7Trigger: draft.monetizationPlan.episode7Trigger ?? draft.monetizationPlan.setupDependencies?.at(-1) ?? "Activate the planted paywall pressure.",
        paidStoryPromise: draft.monetizationPlan.paidStoryPromise ?? draft.monetizationPlan.nextEpisodeConsequence,
      } : undefined,
      writerDirectives: (draft.writerDirectives ?? (draft.guidance?.trim() ? [{ id: "legacy-guidance", instruction: draft.guidance.trim(), sourcePhase: "start", scope: "global", persistsDownstream: true, createdAt: draft.updatedAt ?? now }] : [])).map((directive) => ({
        ...directive,
        status: raw.schemaVersion === 10 || raw.schemaVersion === 11 ? directive.status ?? "active" : "archived",
        targetEpisodes: directive.targetEpisodes ?? (directive.targetEpisode ? [directive.targetEpisode] : []),
        targetTransitions: directive.targetTransitions ?? [],
      })),
      feedbackEvents: draft.feedbackEvents ?? [], phaseVersions: draft.phaseVersions ?? [], checkpoints: draft.checkpoints ?? [], lockedDecisions: draft.lockedDecisions ?? [], episodeBatches: draft.episodeBatches ?? [], episodeReviews: draft.episodeReviews ?? {}, routeProjection: draft.routeProjection ?? { managedPlotSectionUids: [], managedPlotSectionHashes: {} },
    };
    const legacyApproved = Number(raw.schemaVersion) < 10 && hydrated.phaseVersions.some((version) => version.phase === "episode_plan" && version.status === "approved");
    return syncSeasonEpisodeWorkflow(hydrated, now, legacyApproved);
  }
  const legacyIdeas = Array.isArray(raw.ideas) ? raw.ideas as Array<Record<string, unknown>> : [];
  const ideas: SeasonStoryIdea[] = legacyIdeas.map((idea, index) => ({
    ...(idea as unknown as Omit<SeasonStoryIdea, "preference" | "whyItWorks" | "watchout" | "artifactVersion">),
    id: String(idea.id ?? `legacy-${index + 1}`), preference: idea.selected === true ? "up" : "neutral", selected: idea.selected === true,
    beatType: "legacy", recommendedActivationWindow: "pre_monetization", activationWindow: "pre_monetization",
    characterAnchorUses: [], whyItWorks: String(idea.canonBridge ?? idea.promise ?? "Grounded in the existing story."), watchout: "Check that this develops across several episodes instead of repeating.", artifactVersion: 1,
  }));
  const legacyArcs = Array.isArray(raw.arcs) ? raw.arcs as Array<Record<string, unknown>> : [];
  const arcs: SeasonArc[] = legacyArcs.map((arc, index) => ({
    ...(arc as unknown as SeasonArc), id: String(arc.id ?? `legacy-arc-${index + 1}`), order: Number(arc.order ?? index + 1), title: String(arc.title ?? `Arc ${index + 1}`),
    startEpisode: Number(arc.startEpisode ?? 1), endEpisode: Number(arc.endEpisode ?? 1), phasePurpose: String(arc.whatChanges ?? "Advance the season."),
    dramaticQuestion: String(arc.whatChanges ?? "What changes now?"), entryState: String(arc.startsWith ?? "Existing story state"), seasonChange: String(arc.whatChanges ?? "The story changes materially."),
    irreversibleTurn: String(arc.endsWith ?? "A choice changes what is possible."), exitState: String(arc.endsWith ?? "A new story state"),
    ideaIds: [String(arc.dominantIdeaId ?? ""), ...(Array.isArray(arc.supportingIdeaIds) ? arc.supportingIdeaIds.map(String) : [])].filter(Boolean),
    newCanon: Array.isArray(arc.newCanon) ? arc.newCanon.map(String) : [], contractVersion: Number(arc.contractVersion ?? 1), artifactVersion: 1,
  }));
  const episodes = (Array.isArray(raw.episodes) ? raw.episodes as SeasonEpisodePlot[] : []).map((episode) => hydrateEpisodePlot({ ...episode, artifactVersion: episode.artifactVersion ?? 1 }));
  const mode: SeasonPlanMode = raw.mode === "direct" ? "direct" : "guided";
  const hydrated = { ...createEmptySeasonPlanDraft(mode, now), ...(raw as Partial<PlotLabSeasonPlanDraft>), schemaVersion: 11 as const, migratedFromSchemaVersion: Number(raw.schemaVersion ?? 1), mode,
    ideaPages: ideas.length ? [{ id: "legacy-ideas", title: "Earlier ideas", lens: "legacy" as const, ideas, generatedAt: String(raw.updatedAt ?? now) }] : [],
    ideas, arcs, episodes, threadPlan: [], characterThreads: [], writerDirectives: [], feedbackEvents: [], phaseVersions: [], checkpoints: [], lockedDecisions: [], episodeBatches: [], episodeReviews: {}, routeProjection: { managedPlotSectionUids: [], managedPlotSectionHashes: {} }, warnings: [...new Set(Array.isArray(raw.warnings) ? raw.warnings.map(String) : [])], updatedAt: String(raw.updatedAt ?? now) };
  return syncSeasonEpisodeWorkflow(hydrated, now);
}

export function formatWriterDirectives(directives: SeasonWriterDirective[], fallback = ""): string {
  const active = directives.filter((directive) => directive.status !== "archived");
  if (!active.length) return fallback.trim();
  return active.map((directive) => {
    const target = directive.targetEpisodes?.length
      ? `Episodes ${directive.targetEpisodes.join(", ")}`
      : directive.targetEpisode
      ? `Episode ${directive.targetEpisode}`
      : directive.targetArtifactType && directive.targetArtifactId
        ? `${directive.targetArtifactType} ${directive.targetArtifactId}`
        : directive.scope;
    const transitions = directive.targetTransitions?.length
      ? `; transitions ${directive.targetTransitions.map((item) => `${item.fromEpisode}->${item.toEpisode}`).join(", ")}`
      : "";
    return `[${directive.sourcePhase} -> ${target}${transitions}${directive.directiveKind ? `; ${directive.directiveKind}` : ""}${directive.persistsDownstream ? ", carry downstream" : ""}${directive.confirmedLockedChange ? ", locked change confirmed" : ""}] ${directive.instruction}`;
  }).join("\n");
}

export type PlotLabSeasonPlanAction =
  | { kind: "prepare_season_plan"; mode: SeasonPlanMode; guidance: string }
  | { kind: "begin_season_plan"; mode: SeasonPlanMode; guidance?: string; flowType: SeasonPlanFlowType; monetizationEpisode?: number; endingEpisode?: number }
  | { kind: "approve_story_spine" }
  | {
      kind: "edit_established_spine_summary";
      movementId: string;
      title: string;
      dramaticPurpose: string;
      whatChanges: string;
      dramaticQuestion: string;
      irreversibleTurn: string;
    }
  | { kind: "preview_spine_revision"; instruction: string; target?: { artifactType: "spine"; artifactId: string; artifactVersion: number } }
  | { kind: "apply_spine_revision" }
  | { kind: "set_story_idea"; ideaId: string; selected: boolean }
  | { kind: "set_story_beat_timing"; ideaId: string; activationWindow: SeasonBeatActivationWindow }
  | { kind: "replace_story_idea_selection"; addIdeaId: string; removeIdeaId: string }
  | { kind: "rate_story_idea"; ideaId: string; rating: SeasonPlanRating; note?: string }
  | { kind: "rate_season_artifact"; artifactType: "spine" | "arc" | "episode"; artifactId: string; rating: SeasonPlanRating; note?: string }
  | { kind: "rate_season_session"; rating: SeasonPlanRating; note?: string }
  | { kind: "add_story_idea"; title: string; promise: string; beatType: SeasonGeneratedBeatType; activationWindow: SeasonBeatActivationWindow }
  | { kind: "request_idea_page"; instruction: string }
  | { kind: "request_idea_variant"; ideaId: string; instruction: string; recordAsFeedback?: boolean }
  | { kind: "resolve_idea_variant"; parentIdeaId: string; variantIdeaId: string; resolution: "use_variant" | "keep_original" }
  | { kind: "season_chat"; text: string; target?: { artifactType: SeasonArtifactType; artifactId: string; artifactVersion: number } }
  | { kind: "build_story_arcs"; instruction?: string; target?: { artifactType: SeasonArtifactType; artifactId: string; artifactVersion: number } }
  | { kind: "generate_episodes_from_story_beats" }
  | { kind: "approve_story_arcs"; guidanceByArc?: Record<string, string> }
  | { kind: "retry_season_stage" }
  | { kind: "continue_with_approved_spine" }
  | { kind: "retry_missing_episodes" }
  | { kind: "set_episode_review_status"; episodeNumber: number; status: "kept" | "discarded"; expectedArtifactVersion: number }
  | { kind: "regenerate_discarded_episodes"; batchId: SeasonEpisodeBatchId; instruction: string; expectedArtifactVersions: Record<string, number> }
  | { kind: "approve_episode_batch"; batchId: SeasonEpisodeBatchId }
  | { kind: "publish_episode_batch_to_plots"; batchId: SeasonEpisodeBatchId; confirmReplaceExisting?: boolean }
  | { kind: "generate_remaining_episodes" }
  | { kind: "edit_episode_plot"; episodeNumber: number; plot: string; confirmLockedChange?: boolean }
  | { kind: "submit_phase_feedback"; phase: SeasonPlanPhase; instruction: string; baseVersionId?: string; voiceTakeId?: string; confirmLockedChange?: boolean }
  | { kind: "confirm_locked_decision_change"; impactId: string; confirmSourceRetcon?: boolean }
  | { kind: "cancel_locked_decision_change"; impactId: string }
  | { kind: "restart_post_monet_flow"; monetizationEpisode: number; confirmDeleteEpisodes: true }
  | { kind: "prepare_next_landscape_chapter" }
  | { kind: "approve_phase_version"; phase: SeasonPlanPhase; versionId: string }
  | { kind: "reject_phase_version"; phase: SeasonPlanPhase; versionId: string }
  | { kind: "edit_phase_item"; phase: SeasonPlanPhase; itemId: string; patch: Record<string, string>; confirmLockedChange?: boolean }
  | { kind: "fork_season_route"; phase: SeasonPlanPhase; versionId: string }
  | { kind: "save_candidate_route" }
  | { kind: "promote_route_to_master"; confirmReplaceEditedMaster?: boolean }
  | { kind: "import_candidate_edits"; taggedText: string }
  | { kind: "preview_season_revision"; instruction: string; target?: { artifactType: SeasonArtifactType; artifactId: string; artifactVersion: number } }
  | { kind: "apply_season_revision" }
  | { kind: "resolve_season_conflict"; conflictId: string; resolution: "keep_existing" | "change_direction" }
  | { kind: "save_season_plan" };

export function isSeasonPlanAction(action: { kind: string }): action is PlotLabSeasonPlanAction {
  return ["prepare_season_plan", "begin_season_plan", "approve_story_spine", "edit_established_spine_summary", "preview_spine_revision", "apply_spine_revision", "set_story_idea", "set_story_beat_timing", "replace_story_idea_selection", "rate_story_idea", "rate_season_artifact", "rate_season_session", "add_story_idea", "request_idea_page", "request_idea_variant", "resolve_idea_variant", "season_chat", "build_story_arcs", "generate_episodes_from_story_beats", "approve_story_arcs", "retry_season_stage", "continue_with_approved_spine", "retry_missing_episodes", "set_episode_review_status", "regenerate_discarded_episodes", "approve_episode_batch", "publish_episode_batch_to_plots", "generate_remaining_episodes", "edit_episode_plot", "submit_phase_feedback", "confirm_locked_decision_change", "cancel_locked_decision_change", "restart_post_monet_flow", "prepare_next_landscape_chapter", "approve_phase_version", "reject_phase_version", "edit_phase_item", "fork_season_route", "save_candidate_route", "promote_route_to_master", "import_candidate_edits", "preview_season_revision", "apply_season_revision", "resolve_season_conflict", "save_season_plan"].includes(action.kind);
}
