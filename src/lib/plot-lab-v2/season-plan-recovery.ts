import type { SeasonArcPlanResult } from "@/lib/plot-lab-v2/season-plan-ai";
import type {
  SeasonArc,
  SeasonMonetizationPlan,
  SeasonSpineMovement,
  SeasonStoryIdea,
  SeasonStoryState,
  SeasonThreadPlan,
} from "@/lib/plot-lab-v2/season-plan-contracts";

export const ARC_RECOVERY_WARNING =
  "Levi could not finish the detailed major-arc map. Plot Lab kept the approved spine and Story-beat timing, built a safe fallback map, and continued to episode review. Review the amber notes before approving.";

export function reconcilePlanWithCanon<T extends {
  arcs: SeasonArc[];
  spine: SeasonSpineMovement[];
}>(plan: T, canonicalEpisodeNumbers: Iterable<number>): T {
  const canonical = new Set(canonicalEpisodeNumbers);
  const rangeIsCanonical = (start: number, end: number) => Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index).every((number) => canonical.has(number));
  const rangeHasCanon = (start: number, end: number) => Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index).some((number) => canonical.has(number));
  return {
    ...plan,
    spine: plan.spine.map((movement) => ({
      ...movement,
      establishedByExistingEpisodes: rangeIsCanonical(movement.approximateStartEpisode, movement.approximateEndEpisode),
    })),
    arcs: plan.arcs.map((arc) => ({
      ...arc,
      status:
        rangeIsCanonical(arc.startEpisode, arc.endEpisode)
          ? "completed"
          : rangeHasCanon(arc.startEpisode, arc.endEpisode)
            ? "current"
            : "planned",
    })),
  };
}

function eligibleMovements(
  spine: SeasonSpineMovement[],
  idea: SeasonStoryIdea,
  monetizationEpisode: number,
): SeasonSpineMovement[] {
  const journeyIds = new Set([
    ...(idea.spineJourney?.introducedMovementIds ?? []),
    ...(idea.spineJourney?.developedMovementIds ?? []),
    ...(idea.spineJourney?.turnMovementIds ?? []),
    ...(idea.spineJourney?.payoffMovementIds ?? []),
    ...(idea.spineJourney?.aftermathMovementIds ?? []),
  ]);
  const timed = spine.filter((movement) =>
    idea.activationWindow === "post_monetization"
      ? movement.approximateEndEpisode > monetizationEpisode
      : true,
  );
  const journey = timed.filter((movement) => journeyIds.has(movement.id));
  return journey.length ? journey : timed;
}

export function buildRecoveredArcPlan(input: {
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  ideas: SeasonStoryIdea[];
  selectedIdeaIds: string[];
  nextEpisode: number;
  monetizationEpisode?: number;
}): SeasonArcPlanResult {
  const monetizationEpisode = input.monetizationEpisode ?? 8;
  const selectedIdeas = input.selectedIdeaIds
    .map((ideaId) => input.ideas.find((idea) => idea.id === ideaId))
    .filter((idea): idea is SeasonStoryIdea => Boolean(idea));
  const movementIdsByIdea = new Map(
    selectedIdeas.map((idea) => [
      idea.id,
      new Set(eligibleMovements(input.spine, idea, monetizationEpisode).map((movement) => movement.id)),
    ]),
  );
  const arcs: SeasonArc[] = input.spine.map((movement, index) => ({
    id: movement.id,
    order: index + 1,
    title: movement.title,
    startEpisode: movement.approximateStartEpisode,
    endEpisode: movement.approximateEndEpisode,
    status:
      movement.approximateEndEpisode < input.nextEpisode
        ? "completed"
        : movement.approximateStartEpisode < input.nextEpisode
          ? "current"
          : "planned",
    phasePurpose: movement.dramaticPurpose,
    dramaticQuestion: movement.dramaticQuestion,
    entryState: index === 0 ? input.storyState.relationshipState : input.spine[index - 1].whatChanges,
    seasonChange: movement.whatChanges,
    irreversibleTurn: movement.irreversibleTurn,
    exitState: movement.whatChanges,
    ideaIds: selectedIdeas
      .filter((idea) => movementIdsByIdea.get(idea.id)?.has(movement.id))
      .map((idea) => idea.id),
    isClimaxClosure: index === input.spine.length - 1,
    newCanon: [],
    contractVersion: 1,
    artifactVersion: 1,
  }));
  const threadPlan: SeasonThreadPlan[] = selectedIdeas.flatMap((idea) => {
    const movements = eligibleMovements(input.spine, idea, monetizationEpisode);
    const first = movements[0];
    const last = movements.at(-1);
    if (!first || !last) return [];
    const activationEpisode = Math.max(
      first.approximateStartEpisode,
      idea.activationWindow === "post_monetization" ? monetizationEpisode + 1 : input.nextEpisode,
    );
    return [{
      ideaId: idea.id,
      introducedArcId: first.id,
      developedArcIds: movements.map((movement) => movement.id),
      payoffArcId: last.id,
      resolution: idea.possiblePayoff || idea.promise,
      setupEpisodeNumbers: [activationEpisode],
      activationEpisode,
      turnEpisode: Math.max(activationEpisode, Math.floor((activationEpisode + last.approximateEndEpisode) / 2)),
      payoffEpisode: Math.max(activationEpisode, last.approximateEndEpisode),
    }];
  });
  const preMonetizationIdeas = selectedIdeas
    .filter((idea) => idea.activationWindow === "pre_monetization")
    .map((idea) => idea.id);
  const monetizationMovement = input.spine.find(
    (movement) =>
      movement.approximateStartEpisode <= monetizationEpisode &&
      movement.approximateEndEpisode >= monetizationEpisode,
  ) ?? input.spine[0];
  const monetizationPlan: SeasonMonetizationPlan = {
    targetEpisode: monetizationEpisode,
    paywallImage: monetizationMovement?.irreversibleTurn ?? "The opening conflict reaches a decisive life-changing turn.",
    desiredTurn: monetizationMovement?.whatChanges ?? "The opening story changes direction.",
    viewerInvestment: input.storyState.audiencePromise,
    responsibleCharacters: input.storyState.primaryRomanceCharacters,
    motiveAccessOpportunity: monetizationMovement?.dramaticPurpose ?? input.storyState.oppositionState,
    setupSteps: [],
    episode7Trigger: monetizationMovement?.dramaticQuestion ?? "The opening pressure becomes unavoidable.",
    setupDependencies: input.storyState.openPromises,
    convergingIdeaIds: preMonetizationIdeas,
    nextEpisodeConsequence: monetizationMovement?.whatChanges ?? "The characters must deal with the immediate fallout.",
    paidStoryPromise: input.storyState.audiencePromise,
  };
  return {
    seasonPromise: input.storyState.audiencePromise,
    endingEpisode: arcs.at(-1)?.endEpisode ?? Math.max(input.nextEpisode, 35),
    endingExtensionRationale: "",
    selectedIdeaIds: selectedIdeas.map((idea) => idea.id),
    arcs,
    threadPlan,
    characterThreads: [],
    monetizationPlan,
    warnings: [ARC_RECOVERY_WARNING],
  };
}
