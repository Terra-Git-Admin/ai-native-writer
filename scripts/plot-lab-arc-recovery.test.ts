import assert from "node:assert/strict";
import { ARC_RECOVERY_WARNING, buildRecoveredArcPlan, reconcilePlanWithCanon } from "../src/lib/plot-lab-v2/season-plan-recovery";
import { validateSeasonIdeaPortfolio } from "../src/lib/plot-lab-v2/season-plan-ai";
import { isSeasonPlanAction, type SeasonSpineMovement, type SeasonStoryIdea, type SeasonStoryState } from "../src/lib/plot-lab-v2/season-plan-contracts";

const spine: SeasonSpineMovement[] = [
  { id: "opening", order: 1, title: "Opening", dramaticPurpose: "Reach the paywall", whatChanges: "The couple survives together", dramaticQuestion: "Will they survive?", irreversibleTurn: "A life-or-death trap", approximateStartEpisode: 1, approximateEndEpisode: 8, establishedByExistingEpisodes: true, artifactVersion: 1 },
  { id: "romance", order: 2, title: "Romance", dramaticPurpose: "Deepen the relationship", whatChanges: "Trust becomes love", dramaticQuestion: "Will they commit?", irreversibleTurn: "They choose each other", approximateStartEpisode: 9, approximateEndEpisode: 18, establishedByExistingEpisodes: false, artifactVersion: 1 },
  { id: "climax", order: 3, title: "Climax", dramaticPurpose: "Resolve the threat", whatChanges: "The threat ends", dramaticQuestion: "Can love survive?", irreversibleTurn: "They win their future", approximateStartEpisode: 19, approximateEndEpisode: 35, establishedByExistingEpisodes: false, artifactVersion: 1 },
];
const ideas = [
  { id: "romance-beat", activationWindow: "pre_monetization", possiblePayoff: "They commit", promise: "Romance", preference: "up", spineJourney: { introducedMovementIds: ["opening"], developedMovementIds: ["romance"], turnMovementIds: [], payoffMovementIds: ["climax"], aftermathMovementIds: [] } },
  { id: "rivalry-beat", activationWindow: "post_monetization", possiblePayoff: "The rival loses", promise: "Rivalry", preference: "up", spineJourney: { introducedMovementIds: ["opening"], developedMovementIds: ["romance"], turnMovementIds: [], payoffMovementIds: ["climax"], aftermathMovementIds: [] } },
] as unknown as SeasonStoryIdea[];
const storyState = { audiencePromise: "A dangerous romance", relationshipState: "Strangers", oppositionState: "A rival", primaryRomanceCharacters: ["A", "B"], openPromises: [] } as unknown as SeasonStoryState;

const recovered = buildRecoveredArcPlan({ storyState, spine, ideas, selectedIdeaIds: ideas.map((idea) => idea.id), nextEpisode: 2 });

assert.equal(recovered.arcs.length, 3);
assert.ok(recovered.arcs[0].ideaIds.includes("romance-beat"));
assert.ok(!recovered.arcs[0].ideaIds.includes("rivalry-beat"));
assert.ok(recovered.arcs[1].ideaIds.includes("rivalry-beat"));
assert.equal(recovered.threadPlan.find((thread) => thread.ideaId === "rivalry-beat")?.activationEpisode, 9);
assert.ok(!recovered.monetizationPlan.convergingIdeaIds.includes("rivalry-beat"));
assert.deepEqual(recovered.warnings, [ARC_RECOVERY_WARNING]);
assert.equal(isSeasonPlanAction({ kind: "continue_with_approved_spine" }), true);
assert.doesNotThrow(() => validateSeasonIdeaPortfolio(ideas, storyState));
assert.ok(validateSeasonIdeaPortfolio(ideas, storyState).length > 0);

const reconciled = reconcilePlanWithCanon({ arcs: recovered.arcs, spine }, [1, 2, 3, 4, 5]);
assert.equal(reconciled.spine[0].establishedByExistingEpisodes, false);
assert.equal(reconciled.arcs[0].status, "current");
assert.equal(reconciled.arcs[1].status, "planned");

console.log("Plot Lab arc recovery checks passed");
