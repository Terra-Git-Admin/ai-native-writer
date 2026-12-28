import type { SeasonArcPlanResult } from "@/lib/plot-lab-v2/season-plan-ai";
import type {
  SeasonArc,
  SeasonIdeaPage,
  SeasonSpineMovement,
  SeasonSpineRevisionPreview,
  SeasonStoryIdea,
  SeasonStoryState,
  SeasonEpisodePlot,
} from "@/lib/plot-lab-v2/season-plan-contracts";
import { buildRecoveredArcPlan } from "@/lib/plot-lab-v2/season-plan-recovery";
import type { SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";

export const PRESET_MODEL_ID = "plot-lab-local-preset";
export const PRESET_WARNING = "Local preset test mode is active. No AI provider was called.";

export function isSeasonPlanPresetEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.PLOT_LAB_PRESET_GENERATION_ENABLED === "true";
}

function presetEndingEpisode(source: SeasonPlanSourcePacket, approvedEndingEpisode?: number): number {
  const configuredEndingEpisode = Number(process.env.PLOT_LAB_PRESET_ENDING_EPISODE);
  const endingEpisode = Number.isInteger(approvedEndingEpisode) && approvedEndingEpisode
    ? approvedEndingEpisode
    : configuredEndingEpisode;
  const highestCanonicalEpisode = Math.max(...source.canonicalEpisodes.map((episode) => episode.number), 1);
  if (!Number.isInteger(endingEpisode) || endingEpisode < highestCanonicalEpisode) {
    throw new Error("Preset test mode requires PLOT_LAB_PRESET_ENDING_EPISODE at or after the highest canonical episode.");
  }
  return endingEpisode;
}

function presetSpine(boundary: number, endingEpisode: number): SeasonSpineMovement[] {
  const futureEpisodeCount = endingEpisode - boundary;
  const movementSize = Math.max(1, Math.ceil(futureEpisodeCount / 3));
  const futureRanges: Array<[number, number]> = [];
  for (let start = boundary + 1; start <= endingEpisode; start += movementSize) {
    futureRanges.push([start, Math.min(endingEpisode, start + movementSize - 1)]);
  }
  const ranges: Array<[number, number]> = [...(boundary >= 1 ? [[1, boundary] as [number, number]] : []), ...futureRanges];
  const titles = ["Locked canon", "Immediate consequence", "Pressure reversal", "Season payoff"];
  return ranges.map(([start, end], index) => ({
    id: `preset-movement-${index + 1}`,
    order: index + 1,
    title: boundary >= 1 ? (titles[index] ?? `Season payoff ${index - 2}`) : (titles[index + 1] ?? `Season payoff ${index - 1}`),
    dramaticPurpose: boundary >= 1 && index === 0 ? "Preserve the accepted story exactly." : `Advance preset continuation movement ${index + 1}.`,
    whatChanges: boundary >= 1 && index === 0 ? "The accepted canon establishes the live handoff." : `The protagonist makes a consequential choice in movement ${index + 1}.`,
    dramaticQuestion: boundary >= 1 && index === 0 ? "What pressure remains unresolved?" : `Can the protagonist survive escalation ${index + 1}?`,
    irreversibleTurn: boundary >= 1 && index === 0 ? "The latest canonical episode creates the continuation pressure." : `Preset movement ${index + 1} ends with a concrete reversal.`,
    approximateStartEpisode: start,
    approximateEndEpisode: end,
    establishedByExistingEpisodes: boundary >= 1 && index === 0,
    artifactVersion: 1,
  }));
}

function presetIdeas(spine: SeasonSpineMovement[]): SeasonStoryIdea[] {
  const futureIds = spine.slice(1).map((movement) => movement.id);
  const specs = [
    ["preset-betrayal", "A trusted ally changes sides", "betrayal"],
    ["preset-secret", "A hidden fact changes the pursuit", "secret_reveal"],
    ["preset-danger", "The opposition closes the escape route", "danger"],
    ["preset-choice", "The protagonist pays a personal cost", "sacrifice_choice"],
  ] as const;
  return specs.map(([id, title, beatType], index) => ({
    id,
    title,
    promise: `${title}, forcing the remaining story into a new direction.`,
    characters: ["Protagonist", "Counterpart"],
    canonBridge: "Continues directly from the latest locked plot.",
    exampleEscalation: `Preset escalation ${index + 1} becomes unavoidable.`,
    possiblePayoff: `Preset payoff ${index + 1} resolves in the final movement.`,
    episodeReach: "Across the remaining episodes",
    origin: "story",
    boldness: index === 3 ? "bold" : "grounded",
    beatType,
    recommendedActivationWindow: "post_monetization",
    activationWindow: "post_monetization",
    spineJourney: {
      introducedMovementIds: futureIds.slice(0, 1),
      developedMovementIds: futureIds.slice(0, 2),
      turnMovementIds: futureIds.slice(1, 2),
      payoffMovementIds: futureIds.slice(-1),
      aftermathMovementIds: [],
    },
    characterAnchorUses: [],
    selected: index < 3,
    preference: index < 3 ? "up" : "neutral",
    whyItWorks: "It is deterministic test content linked to the locked canon boundary.",
    watchout: "Preset content is for workflow testing, not story-quality evaluation.",
    artifactVersion: 1,
  }));
}

function presetPages(ideas: SeasonStoryIdea[]): SeasonIdeaPage[] {
  const lenses = ["roles", "relationships", "power", "cinematic"] as const;
  return ideas.map((idea, index) => ({
    id: `preset-page-${index + 1}`,
    title: `Preset Story beats ${index + 1}`,
    lens: lenses[index],
    ideas: [idea],
    generatedAt: new Date().toISOString(),
  }));
}

export function presetStoryMap(source: SeasonPlanSourcePacket, approvedEndingEpisode?: number, flowType?: "pre_monet" | "post_monet", canonicalMonetizationEpisode?: number) {
  const boundary = source.continuationAnchorEpisode;
  const configuredMonetizationEpisode = Number(process.env.PLOT_LAB_PRESET_MONETIZATION_EPISODE || 8);
  const monetizationEpisode = flowType === "post_monet"
    ? canonicalMonetizationEpisode ?? source.monetizationEpisode
    : configuredMonetizationEpisode;
  if (typeof monetizationEpisode !== "number" || !Number.isInteger(monetizationEpisode) || monetizationEpisode < 2) throw new Error("Preset test mode requires a valid monetization episode.");
  const endingEpisode = flowType === "pre_monet" ? monetizationEpisode : presetEndingEpisode(source, approvedEndingEpisode);
  const spine = presetSpine(boundary, endingEpisode);
  const ideas = presetIdeas(spine);
  const storyState: SeasonStoryState = {
    audiencePromise: "A fast deterministic continuation used to test the Plot Lab workflow.",
    protagonistPursuit: "Resolve the pressure created by the latest canonical episode.",
    relationshipState: "Trust is unstable after the canonical handoff.",
    oppositionState: "The opposition has an immediate advantage.",
    romanceLed: false,
    primaryRomanceCharacters: [],
    openPromises: ["Resolve the latest canonical cliffhanger."],
    roleCapabilities: ["The protagonist can act decisively under pressure."],
    recentPressurePatterns: ["The latest plot ends with unresolved pressure."],
    canonFacts: source.latestAcceptedEpisode ? [source.latestAcceptedEpisode.text] : [],
    groundedInferences: [],
    characterAnchors: [],
    behavioralRules: ["Continue from the exact canonical handoff."],
  };
  return { storyState, spine, monetizationEpisode, pages: presetPages(ideas), ideas, recommendedIdeaIds: ideas.slice(0, 3).map((idea) => idea.id), warnings: [PRESET_WARNING] };
}

export function presetIdeaPortfolio(spine: SeasonSpineMovement[]) {
  const ideas = presetIdeas(spine);
  return { pages: presetPages(ideas), recommendedIdeaIds: ideas.slice(0, 3).map((idea) => idea.id), warnings: [PRESET_WARNING] };
}

export function presetAdditionalIdeas(spine: SeasonSpineMovement[], instruction = "More preset options"): SeasonStoryIdea[] {
  const idea = presetIdeas(spine)[3];
  return [{ ...idea, id: `preset-additional-${Date.now()}`, title: instruction, preference: "neutral", selected: false }];
}

export function presetIdeaVariant(parent: SeasonStoryIdea): SeasonStoryIdea {
  return { ...parent, id: `${parent.id}-preset-variant-${Date.now()}`, parentIdeaId: parent.id, variantGroupId: parent.variantGroupId ?? parent.id, title: `${parent.title} - Alternate`, preference: "neutral", selected: false, artifactVersion: 1 };
}

export function presetSpineRevision(storyState: SeasonStoryState, spine: SeasonSpineMovement[], instruction: string, targetMovementId?: string): SeasonSpineRevisionPreview {
  const targetId = targetMovementId ?? spine.find((movement) => !movement.establishedByExistingEpisodes)?.id ?? spine[0]?.id;
  const proposedSpine = spine.map((movement) => movement.id === targetId ? { ...movement, whatChanges: `${movement.whatChanges} Preset revision: ${instruction}`, artifactVersion: movement.artifactVersion + 1 } : movement);
  return { instruction, targetMovementId: targetId, proposedStoryState: storyState, proposedSpine, directlyChangedMovementIds: targetId ? [targetId] : [], downstreamMovementIds: [], preservedMovementIds: spine.filter((movement) => movement.id !== targetId).map((movement) => movement.id), explanation: "Applied a deterministic local preset revision without calling AI." };
}

export function presetArcPlan(storyState: SeasonStoryState, spine: SeasonSpineMovement[], ideas: SeasonStoryIdea[], selectedIdeaIds: string[], nextEpisode: number): { result: SeasonArcPlanResult; warnings: string[] } {
  const result = buildRecoveredArcPlan({ storyState, spine, ideas, selectedIdeaIds, nextEpisode, monetizationEpisode: Math.max(1, nextEpisode - 1) });
  const preset = { ...result, warnings: [PRESET_WARNING] };
  return { result: preset, warnings: preset.warnings };
}

export function presetEpisodes(arcs: SeasonArc[], requestedEpisodeNumbers: number[], ideas: SeasonStoryIdea[]): { episodes: SeasonEpisodePlot[]; missingEpisodeNumbers: number[] } {
  const selected = new Set(ideas.filter((idea) => idea.preference === "up").map((idea) => idea.id));
  const episodes = requestedEpisodeNumbers.map((number) => {
    const arc = arcs.find((candidate) => number >= candidate.startEpisode && number <= candidate.endEpisode) ?? arcs.at(-1)!;
    return {
      number,
      arcId: arc.id,
      title: `Preset Episode ${number}`,
      plot: `Episode ${number} responds to the previous cliffhanger, forces a concrete choice, and ends with preset pressure for Episode ${number + 1}.`,
      ideaIds: arc.ideaIds.filter((id) => selected.has(id)),
      incomingCause: number === requestedEpisodeNumbers[0] ? "The latest canonical episode creates immediate pressure." : `Episode ${number - 1} creates an unresolved consequence.`,
      narrativeDay: number === 1 ? "Day 0" : "Unknown",
      narrativeTransition: number === 1 ? "Start" as const : "Unknown" as const,
      episodeFunction: `Advance ${arc.title}.`,
      primarySituation: `The protagonist faces preset escalation ${number}.`,
      dramaticMovements: ["The prior pressure receives an immediate response.", "A new complication changes the available choice."],
      openingResponse: "The protagonist acts on the prior episode's exact pressure.",
      continuityMode: "continuous" as const,
      characterChoice: "The protagonist chooses the riskier path.",
      changedState: `The situation becomes harder after Episode ${number}.`,
      outgoingHandoffType: "consequence" as const,
      outgoingPressure: `A concrete consequence now demands action in Episode ${number + 1}.`,
      arcContractVersion: arc.contractVersion,
      artifactVersion: 1,
    };
  });
  return { episodes, missingEpisodeNumbers: [] };
}
