import assert from "node:assert/strict";
import { normalizeBeatActivationSchedule } from "../src/lib/plot-lab-v2/season-plan-ai";
import type { SeasonArc, SeasonMonetizationPlan, SeasonStoryIdea } from "../src/lib/plot-lab-v2/season-plan-contracts";

const selectedIdeaId = "power-beat_managers_leash";
const ideas = [{ id: selectedIdeaId, activationWindow: "post_monetization" }] as SeasonStoryIdea[];
const arc = (id: string, startEpisode: number, endEpisode: number, ideaIds: string[]): SeasonArc => ({
  id,
  order: startEpisode,
  title: id,
  startEpisode,
  endEpisode,
  status: "planned",
  phasePurpose: "Purpose",
  dramaticQuestion: "Question",
  entryState: "Entry",
  seasonChange: "Change",
  irreversibleTurn: "Turn",
  exitState: "Exit",
  ideaIds,
  newCanon: [],
  contractVersion: 1,
  artifactVersion: 1,
});
const monetizationPlan = {
  targetEpisode: 8,
  convergingIdeaIds: [selectedIdeaId],
} as SeasonMonetizationPlan;

const normalized = normalizeBeatActivationSchedule({
  ideas,
  selectedIdeaIds: [selectedIdeaId],
  arcs: [arc("opening", 1, 9, [selectedIdeaId]), arc("runway", 10, 18, [selectedIdeaId])],
  threadPlan: [{
    ideaId: selectedIdeaId,
    introducedArcId: "runway",
    developedArcIds: ["runway"],
    payoffArcId: "runway",
    resolution: "Resolution",
    setupEpisodeNumbers: [7, 10],
    activationEpisode: 8,
    turnEpisode: 12,
    payoffEpisode: 16,
  }],
  characterThreads: [{
    character: "Manager",
    linkedIdeaId: selectedIdeaId,
    introductionEpisode: 2,
    immediateEffect: "Pressure",
    returnEpisodes: [5, 12],
    payoffOrExit: "Exit",
  }],
  monetizationPlan,
});

assert.deepEqual(normalized.arcs[0].ideaIds, []);
assert.deepEqual(normalized.arcs[1].ideaIds, [selectedIdeaId]);
assert.deepEqual(normalized.monetizationPlan.convergingIdeaIds, []);
assert.deepEqual(normalized.threadPlan[0].setupEpisodeNumbers, [10]);
assert.equal(normalized.threadPlan[0].activationEpisode, 9);
assert.equal(normalized.characterThreads[0].introductionEpisode, 9);
assert.deepEqual(normalized.characterThreads[0].returnEpisodes, [12]);
assert.match(normalized.warnings.join("\n"), /premature setup was moved or removed without discarding the arc plan/);

console.log("Plot Lab arc normalization checks passed");
