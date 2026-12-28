import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, jsonSchema, Output, type LanguageModel } from "ai";
import { getProviderApiKey } from "@/lib/ai/providers";
import type { DocumentOrientation } from "@/lib/document-orientation";
import type {
  SeasonArc,
  SeasonCharacterThread,
  SeasonEpisodePlot,
  SeasonIdeaLens,
  SeasonIdeaPage,
  SeasonMonetizationPlan,
  SeasonOpeningBrief,
  SeasonPlanFlowType,
  SeasonSpineMovement,
  SeasonSpineRevisionPreview,
  SeasonStoryIdea,
  SeasonStoryState,
  SeasonThreadPlan,
  SeasonWriterDirective,
} from "@/lib/plot-lab-v2/season-plan-contracts";
import { MAX_SELECTED_STORY_BEATS, MIN_SELECTED_STORY_BEATS, SEASON_BEAT_TYPES } from "@/lib/plot-lab-v2/season-plan-contracts";
import type { SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";
import { formatSeasonPlanSource } from "@/lib/plot-lab-v2/season-plan-source";
import {
  SEASON_ARC_PLANNER_PROMPT,
  SEASON_EPISODE_WRITER_PROMPT,
  SEASON_IDEA_LENS_PROMPTS,
  SEASON_IDEA_PORTFOLIO_PROMPT,
  SEASON_IDEA_VARIANT_PROMPT,
  SEASON_MAPPER_PROMPT,
  seasonPromptForOrientation,
  SEASON_SPINE_REVISION_PROMPT,
} from "@/lib/plot-lab-v2/season-plan-prompts";

const ALLOWED_MODELS = new Set(["gemini-3.1-pro-preview", "gemini-2.5-pro"]);

export interface SeasonPlanGemini {
  modelId: string;
  model: LanguageModel;
}

export interface SeasonArcPlanResult {
  seasonPromise: string;
  endingEpisode: number;
  endingExtensionRationale: string;
  selectedIdeaIds: string[];
  arcs: SeasonArc[];
  threadPlan: SeasonThreadPlan[];
  characterThreads: SeasonCharacterThread[];
  monetizationPlan: SeasonMonetizationPlan;
  warnings: string[];
}

const stringArray = { type: "array" as const, items: { type: "string" as const } };

const characterAnchorSchema = {
  type: "object" as const,
  additionalProperties: false,
  required: ["character", "role", "anchor", "dramaticMeaning", "sourceEvidence", "origin"],
  properties: {
    character: { type: "string" as const },
    role: { type: "string" as const, enum: ["protagonist", "primary_counterpart", "key_supporting"] },
    anchor: { type: "string" as const },
    dramaticMeaning: { type: "string" as const },
    sourceEvidence: { type: "string" as const },
    origin: { type: "string" as const, enum: ["source", "invented"] },
  },
};

const characterAnchorUseSchema = {
  type: "object" as const,
  additionalProperties: false,
  required: ["character", "anchor", "function", "movementIds", "effect"],
  properties: {
    character: { type: "string" as const },
    anchor: { type: "string" as const },
    function: { type: "string" as const, enum: ["pull_closer", "push_apart", "advance_plot"] },
    movementIds: stringArray,
    effect: { type: "string" as const },
  },
};

const storyStateSchema = {
    type: "object" as const,
    additionalProperties: false,
    required: ["audiencePromise", "protagonistPursuit", "relationshipState", "oppositionState", "romanceLed", "primaryRomanceCharacters", "openPromises", "roleCapabilities", "recentPressurePatterns", "canonFacts", "groundedInferences", "characterAnchors", "behavioralRules"],
    properties: {
      audiencePromise: { type: "string" as const },
      protagonistPursuit: { type: "string" as const },
      relationshipState: { type: "string" as const },
      oppositionState: { type: "string" as const },
      romanceLed: { type: "boolean" as const },
      primaryRomanceCharacters: { type: "array" as const, maxItems: 2, items: { type: "string" as const } },
      openPromises: stringArray,
      roleCapabilities: stringArray,
      recentPressurePatterns: stringArray,
      canonFacts: stringArray,
      groundedInferences: stringArray,
      characterAnchors: { type: "array" as const, minItems: 2, maxItems: 3, items: characterAnchorSchema },
      behavioralRules: { type: "array" as const, minItems: 2, maxItems: 6, items: { type: "string" as const, maxLength: 240 } },
    },
};

const spineMovementSchema = {
  type: "object" as const,
  additionalProperties: false,
  required: ["id", "order", "title", "dramaticPurpose", "whatChanges", "dramaticQuestion", "irreversibleTurn", "approximateStartEpisode", "approximateEndEpisode", "establishedByExistingEpisodes", "artifactVersion"],
  properties: {
    id: { type: "string" as const }, order: { type: "integer" as const }, title: { type: "string" as const, maxLength: 80 }, dramaticPurpose: { type: "string" as const, maxLength: 180 },
    whatChanges: { type: "string" as const, maxLength: 180 }, dramaticQuestion: { type: "string" as const, maxLength: 180 }, irreversibleTurn: { type: "string" as const, maxLength: 180 },
    approximateStartEpisode: { type: "integer" as const }, approximateEndEpisode: { type: "integer" as const }, establishedByExistingEpisodes: { type: "boolean" as const }, artifactVersion: { type: "integer" as const },
  },
};

const spineRevisionOutput = Output.object({
  name: "plot_lab_story_spine_revision_preview",
  schema: jsonSchema<SeasonSpineRevisionPreview>({
    type: "object", additionalProperties: false,
    required: ["instruction", "proposedStoryState", "proposedSpine", "directlyChangedMovementIds", "downstreamMovementIds", "preservedMovementIds", "explanation"],
    properties: {
      instruction: { type: "string" }, targetMovementId: { type: "string" }, proposedStoryState: storyStateSchema, proposedSpine: { type: "array", minItems: 1, items: spineMovementSchema },
      directlyChangedMovementIds: stringArray, downstreamMovementIds: stringArray, preservedMovementIds: stringArray, explanation: { type: "string" },
    },
  }),
});

const spineJourneySchema = {
  type: "object" as const, additionalProperties: false,
  required: ["introducedMovementIds", "developedMovementIds", "turnMovementIds", "payoffMovementIds", "aftermathMovementIds"],
  properties: { introducedMovementIds: stringArray, developedMovementIds: stringArray, turnMovementIds: stringArray, payoffMovementIds: stringArray, aftermathMovementIds: stringArray },
};

const ideaSchema = {
  type: "object" as const,
  additionalProperties: false,
  required: ["id", "title", "promise", "characters", "canonBridge", "exampleEscalation", "possiblePayoff", "episodeReach", "origin", "boldness", "beatType", "recommendedActivationWindow", "spineJourney", "characterAnchorUses", "whyItWorks", "watchout"],
  properties: {
    id: { type: "string" as const },
    title: { type: "string" as const, maxLength: 60 },
    promise: { type: "string" as const, maxLength: 140 },
    characters: stringArray,
    canonBridge: { type: "string" as const },
    exampleEscalation: { type: "string" as const },
    possiblePayoff: { type: "string" as const },
    episodeReach: { type: "string" as const },
    origin: { type: "string" as const, enum: ["story", "role", "world", "film_mechanic"] },
    boldness: { type: "string" as const, enum: ["grounded", "expanded", "bold"] },
    beatType: { type: "string" as const, enum: [...SEASON_BEAT_TYPES] },
    recommendedActivationWindow: { type: "string" as const, enum: ["pre_monetization", "post_monetization"] },
    spineJourney: spineJourneySchema,
    characterAnchorUses: { type: "array" as const, maxItems: 3, items: characterAnchorUseSchema },
    whyItWorks: { type: "string" as const },
    watchout: { type: "string" as const },
  },
};

const ideasOutput = Output.object({
  name: "plot_lab_season_story_ideas",
  schema: jsonSchema<{ ideas: SeasonStoryIdea[] }>({
    type: "object",
    additionalProperties: false,
    required: ["ideas"],
    properties: { ideas: { type: "array", minItems: 4, maxItems: 4, items: ideaSchema } },
  }),
});

const ideaPagesOutput = Output.object({
  name: "plot_lab_season_idea_portfolio",
  schema: jsonSchema<{ pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }>; recommendedIdeaIds: string[] }>({
    type: "object", additionalProperties: false, required: ["pages", "recommendedIdeaIds"],
    properties: {
      pages: { type: "array", minItems: 4, maxItems: 4, items: { type: "object", additionalProperties: false, required: ["id", "title", "lens", "ideas"], properties: { id: { type: "string" }, title: { type: "string" }, lens: { type: "string", enum: ["roles", "relationships", "power", "cinematic"] }, ideas: { type: "array", minItems: 2, maxItems: 2, items: ideaSchema } } } },
      recommendedIdeaIds: { type: "array", minItems: 3, maxItems: 3, items: { type: "string" } },
    },
  }),
});

const storyMapOutput = Output.object({
  name: "plot_lab_story_spine_and_beats",
  schema: jsonSchema<{
    storyState: SeasonStoryState;
    spine: SeasonSpineMovement[];
    monetizationEpisode: number;
    pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }>;
    recommendedIdeaIds: string[];
  }>({
    type: "object", additionalProperties: false, required: ["storyState", "spine", "monetizationEpisode", "pages", "recommendedIdeaIds"],
    properties: {
      storyState: storyStateSchema,
      spine: { type: "array", minItems: 1, items: spineMovementSchema },
      monetizationEpisode: { type: "integer", minimum: 2 },
      pages: { type: "array", minItems: 4, maxItems: 4, items: { type: "object", additionalProperties: false, required: ["id", "title", "lens", "ideas"], properties: { id: { type: "string" }, title: { type: "string" }, lens: { type: "string", enum: ["roles", "relationships", "power", "cinematic"] }, ideas: { type: "array", minItems: 2, maxItems: 2, items: ideaSchema } } } },
      recommendedIdeaIds: { type: "array", minItems: 3, maxItems: 3, items: { type: "string" } },
    },
  }),
});

const ideaVariantOutput = Output.object({
  name: "plot_lab_season_idea_variant",
  schema: jsonSchema<{ idea: SeasonStoryIdea }>({ type: "object", additionalProperties: false, required: ["idea"], properties: { idea: ideaSchema } }),
});

const arcPlanOutput = Output.object({
  name: "plot_lab_season_arc_plan",
  schema: jsonSchema<{
    seasonPromise: string;
    endingEpisode: number;
    endingExtensionRationale: string;
    selectedIdeaIds: string[];
    arcs: Array<Omit<SeasonArc, "writerGuidance">>;
    threadPlan: SeasonThreadPlan[];
    characterThreads: SeasonCharacterThread[];
    monetizationPlan: SeasonMonetizationPlan;
    warnings: string[];
  }>({
    type: "object",
    additionalProperties: false,
    required: ["seasonPromise", "endingEpisode", "endingExtensionRationale", "selectedIdeaIds", "arcs", "threadPlan", "characterThreads", "monetizationPlan", "warnings"],
    properties: {
      seasonPromise: { type: "string" },
      endingEpisode: { type: "integer", minimum: 1 },
      endingExtensionRationale: { type: "string" },
      selectedIdeaIds: { type: "array", maxItems: MAX_SELECTED_STORY_BEATS, items: { type: "string" } },
      arcs: {
        type: "array", minItems: 1,
        items: {
          type: "object", additionalProperties: false,
          required: ["id", "order", "title", "startEpisode", "endEpisode", "status", "phasePurpose", "dramaticQuestion", "entryState", "seasonChange", "irreversibleTurn", "exitState", "ideaIds", "isClimaxClosure", "newCanon", "contractVersion", "artifactVersion"],
          properties: {
            id: { type: "string" }, order: { type: "integer" }, title: { type: "string" },
            startEpisode: { type: "integer" }, endEpisode: { type: "integer" },
            status: { type: "string", enum: ["completed", "current", "planned"] }, phasePurpose: { type: "string" }, dramaticQuestion: { type: "string" },
            entryState: { type: "string" }, seasonChange: { type: "string" }, irreversibleTurn: { type: "string" }, exitState: { type: "string" },
            ideaIds: stringArray, isClimaxClosure: { type: "boolean" }, newCanon: stringArray, contractVersion: { type: "integer" }, artifactVersion: { type: "integer" },
          },
        },
      },
      threadPlan: { type: "array", maxItems: MAX_SELECTED_STORY_BEATS, items: { type: "object", additionalProperties: false, required: ["ideaId", "introducedArcId", "developedArcIds", "payoffArcId", "resolution", "setupEpisodeNumbers", "activationEpisode", "turnEpisode", "payoffEpisode"], properties: { ideaId: { type: "string" }, introducedArcId: { type: "string" }, developedArcIds: stringArray, payoffArcId: { type: "string" }, resolution: { type: "string" }, setupEpisodeNumbers: { type: "array", items: { type: "integer" } }, activationEpisode: { type: "integer" }, turnEpisode: { type: "integer" }, payoffEpisode: { type: "integer" } } } },
      characterThreads: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["character", "linkedIdeaId", "introductionEpisode", "immediateEffect", "returnEpisodes", "payoffOrExit"],
          properties: {
            character: { type: "string" }, linkedIdeaId: { type: "string" }, introductionEpisode: { type: "integer" },
            immediateEffect: { type: "string" }, returnEpisodes: { type: "array", minItems: 1, items: { type: "integer" } }, payoffOrExit: { type: "string" },
          },
        },
      },
      monetizationPlan: {
        type: "object", additionalProperties: false,
        required: ["targetEpisode", "eventOnsetEpisode", "paywallImage", "desiredTurn", "viewerInvestment", "responsibleCharacters", "motiveAccessOpportunity", "setupSteps", "episode7Trigger", "setupDependencies", "convergingIdeaIds", "nextEpisodeConsequence", "paidStoryPromise"],
        properties: {
          targetEpisode: { type: "integer", minimum: 1 }, eventOnsetEpisode: { type: "integer", minimum: 1 }, paywallImage: { type: "string" }, desiredTurn: { type: "string" }, viewerInvestment: { type: "string" },
          responsibleCharacters: stringArray, motiveAccessOpportunity: { type: "string" },
          setupSteps: { type: "array", items: { type: "object", additionalProperties: false, required: ["episodeNumber", "purpose", "visibleSetup"], properties: { episodeNumber: { type: "integer", minimum: 1 }, purpose: { type: "string" }, visibleSetup: { type: "string" } } } },
          episode7Trigger: { type: "string" }, setupDependencies: stringArray,
          convergingIdeaIds: { type: "array", maxItems: MAX_SELECTED_STORY_BEATS, items: { type: "string" } }, nextEpisodeConsequence: { type: "string" },
          paidStoryPromise: { type: "string" },
        },
      },
      warnings: stringArray,
    },
  }),
});

const episodesOutput = Output.object({
  name: "plot_lab_season_episode_plots",
  schema: jsonSchema<{ episodes: SeasonEpisodePlot[] }>({
    type: "object", additionalProperties: false, required: ["episodes"],
    properties: {
      episodes: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["number", "arcId", "title", "plot", "ideaIds", "incomingCause", "narrativeDay", "narrativeTransition", "episodeFunction", "primarySituation", "dramaticMovements", "openingResponse", "continuityMode", "characterChoice", "changedState", "outgoingHandoffType", "outgoingPressure", "artifactVersion"],
          properties: {
            number: { type: "integer" }, arcId: { type: "string" }, title: { type: "string", maxLength: 80 }, plot: { type: "string", maxLength: 900 },
            ideaIds: stringArray, incomingCause: { type: "string", maxLength: 220 }, openingResponse: { type: "string", maxLength: 220 },
            narrativeDay: { type: "string", pattern: "^(?:Day [+-]?\\d+|Unknown)$" },
            narrativeTransition: { type: "string", enum: ["Start", "Same day", "Later same day", "Next day", "Flashback", "Flashforward", "Unknown"] },
            episodeFunction: { type: "string", maxLength: 180 }, primarySituation: { type: "string", maxLength: 180 },
            dramaticMovements: { type: "array", minItems: 1, maxItems: 2, items: { type: "string" } },
            continuityMode: { type: "string", enum: ["continuous", "response_then_time_jump", "deliberate_deferral", "new_sequence"] },
            characterChoice: { type: "string", maxLength: 260 }, changedState: { type: "string", maxLength: 220 },
            outgoingHandoffType: { type: "string", enum: ["revelation", "threat", "demand", "relationship_reversal", "decision", "obstruction", "consequence", "active_action", "imminent_exposure"] },
            outgoingPressure: { type: "string", maxLength: 220 },
            artifactVersion: { type: "integer" },
          },
        },
      },
    },
  }),
});


async function call<T>(model: LanguageModel, system: string, prompt: unknown, output: Parameters<typeof generateText>[0]["output"]): Promise<T> {
  const result = await generateText({ model, system, prompt: typeof prompt === "string" ? prompt : JSON.stringify(prompt), output });
  return result.output as T;
}

export function seasonSystemPrompt(base: string, _promptId: string, orientation: DocumentOrientation): string {
  return seasonPromptForOrientation(base, orientation);
}

export function validateSeasonMonetizationBoundary(input: {
  flowType?: SeasonPlanFlowType;
  monetizationEpisode?: number;
  routeStartEpisode?: number;
}): number {
  const monetizationEpisode = input.monetizationEpisode;
  if (!monetizationEpisode || monetizationEpisode < 2) throw new Error("Levi returned an invalid monetization episode for this route.");
  if (input.flowType === "post_monet") {
    if (input.routeStartEpisode && input.routeStartEpisode <= monetizationEpisode) throw new Error("Post Monet must begin after the canonical monetization episode.");
    return monetizationEpisode;
  }
  if (monetizationEpisode < Math.max(2, input.routeStartEpisode ?? 1)) throw new Error("Levi returned an invalid monetization episode for this route.");
  return monetizationEpisode;
}

export function seasonEpisodeCountRule(input: {
  orientation: DocumentOrientation;
  startEpisode: number;
  routeEndEpisode?: number;
}): string {
  if (input.routeEndEpisode) return `End exactly at ${input.orientation === "landscape" ? "Milestone" : "Episode"} ${input.routeEndEpisode}.`;
  if (input.orientation === "landscape") return `Plan one complete landscape chapter as 5-6 sequential episode milestones beginning at compatibility-labelled Episode ${input.startEpisode}. Choose an ending at Episode ${input.startEpisode + 4} or ${input.startEpisode + 5}; do not expand beyond this chapter boundary.`;
  return `Choose a natural ending no earlier than Episode ${Math.max(30, input.startEpisode)}. Episodes 33-35 are typical only when they are after the required start; extend farther when the story or existing canon needs it. Do not fail because the ending exceeds that typical range.`;
}

export async function resolveSeasonPlanGemini(): Promise<SeasonPlanGemini> {
  const apiKey = await getProviderApiKey("google");
  if (!apiKey) throw new Error("Full-series planning requires a decryptable Google/Gemini API key in Settings.");
  const modelId = process.env.PLOT_LAB_SEASON_MODEL || "gemini-3.1-pro-preview";
  if (!ALLOWED_MODELS.has(modelId)) throw new Error("PLOT_LAB_SEASON_MODEL must be an approved Gemini Pro model.");
  return { modelId, model: createGoogleGenerativeAI({ apiKey })(modelId) };
}

function validatedSpine(spine: SeasonSpineMovement[], previous?: SeasonSpineMovement[]): SeasonSpineMovement[] {
  if (!spine.length) throw new Error("Gemini returned no story-spine movements.");
  const ordered = [...spine].sort((a, b) => a.order - b.order);
  const ids = new Set(ordered.map((movement) => movement.id));
  if (ids.size !== ordered.length) throw new Error("Gemini returned duplicate story-spine movement IDs.");
  if (previous) {
    const previousIds = previous.map((movement) => movement.id).sort();
    const revisedIds = [...ids].sort();
    if (previousIds.length !== revisedIds.length || previousIds.some((id, index) => id !== revisedIds[index])) throw new Error("Gemini changed the approved story-spine movement IDs.");
  }
  return ordered.map((movement, index) => ({ ...movement, order: index + 1, artifactVersion: Math.max(1, movement.artifactVersion || 1) }));
}

function beatCreativeContext(storyState: SeasonStoryState) {
  return {
    audiencePromise: storyState.audiencePromise,
    protagonistPursuit: storyState.protagonistPursuit,
    relationshipState: storyState.relationshipState,
    oppositionState: storyState.oppositionState,
    romanceLed: storyState.romanceLed,
    primaryRomanceCharacters: storyState.primaryRomanceCharacters,
    roleCapabilities: storyState.roleCapabilities,
    behavioralRules: storyState.behavioralRules ?? [],
  };
}

export async function mapSeasonStory(input: { source: SeasonPlanSourcePacket; model: SeasonPlanGemini; guidance?: string; flowType?: SeasonPlanFlowType; monetizationEpisode?: number; routeStartEpisode?: number }): Promise<{ storyState: SeasonStoryState; spine: SeasonSpineMovement[]; monetizationEpisode: number; pages: SeasonIdeaPage[]; ideas: SeasonStoryIdea[]; recommendedIdeaIds: string[]; warnings: string[] }> {
  const mapped = await call<{
    storyState: SeasonStoryState;
    spine: SeasonSpineMovement[];
    monetizationEpisode: number;
    pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }>;
    recommendedIdeaIds: string[];
  }>(input.model.model, seasonSystemPrompt(SEASON_MAPPER_PROMPT, "season_plan_mapper", input.source.orientation), { source: formatSeasonPlanSource(input.source), writerGuidance: input.guidance, flowType: input.flowType, canonicalMonetizationEpisode: input.monetizationEpisode, routeStartEpisode: input.routeStartEpisode }, storyMapOutput);
  const spine = validatedSpine(mapped.spine);
  const monetizationEpisode = validateSeasonMonetizationBoundary({
    flowType: input.flowType,
    monetizationEpisode: input.flowType === "post_monet" ? input.monetizationEpisode : mapped.monetizationEpisode,
    routeStartEpisode: input.routeStartEpisode,
  });
  const portfolio = normalizeIdeaPortfolio({ pages: mapped.pages, recommendedIdeaIds: mapped.recommendedIdeaIds, storyState: mapped.storyState, spine });
  return { storyState: mapped.storyState, spine, monetizationEpisode, ...portfolio };
}

export async function previewSpineRevision(input: { source: SeasonPlanSourcePacket; storyState: SeasonStoryState; spine: SeasonSpineMovement[]; instruction: string; targetMovementId?: string; model: SeasonPlanGemini }): Promise<SeasonSpineRevisionPreview> {
  const preview = await call<SeasonSpineRevisionPreview>(input.model.model, seasonSystemPrompt(SEASON_SPINE_REVISION_PROMPT, "season_plan_spine_revision", input.source.orientation), { storyState: input.storyState, currentSpine: input.spine, writerInstruction: input.instruction, targetMovementId: input.targetMovementId, source: formatSeasonPlanSource(input.source) }, spineRevisionOutput);
  const proposedSpine = validatedSpine(preview.proposedSpine, input.spine);
  return { ...preview, instruction: input.instruction, targetMovementId: input.targetMovementId, proposedStoryState: preview.proposedStoryState ?? input.storyState, proposedSpine };
}

function withFilteredSpineJourney(idea: SeasonStoryIdea, spine: SeasonSpineMovement[]): SeasonStoryIdea {
  const valid = new Set(spine.map((movement) => movement.id));
  const filter = (ids: string[] | undefined) => [...new Set((ids ?? []).filter((id) => valid.has(id)))];
  const characterAnchorUses = (idea.characterAnchorUses ?? []).map((use) => ({ ...use, movementIds: filter(use.movementIds) }));
  const spineJourney = {
    introducedMovementIds: filter(idea.spineJourney?.introducedMovementIds),
    developedMovementIds: filter(idea.spineJourney?.developedMovementIds),
    turnMovementIds: filter(idea.spineJourney?.turnMovementIds),
    payoffMovementIds: filter(idea.spineJourney?.payoffMovementIds),
    aftermathMovementIds: filter(idea.spineJourney?.aftermathMovementIds),
  };
  return { ...idea, spineJourney, characterAnchorUses };
}

function withActivationRecommendation(idea: SeasonStoryIdea): SeasonStoryIdea {
  return { ...idea, activationWindow: idea.recommendedActivationWindow };
}

export function validateSeasonIdeaPortfolio(ideas: SeasonStoryIdea[], storyState: SeasonStoryState): string[] {
  const warnings: string[] = [];
  if (ideas.length !== 8) warnings.push(`Levi returned ${ideas.length} Story beats instead of eight; the usable beats were preserved for writer review.`);
  const distinctTypes = new Set(ideas.map((idea) => idea.beatType));
  if (distinctTypes.size < 5) warnings.push("The Story beats cover fewer than five dramatic types; the writer can adjust the mix before generation.");
  if (!storyState.romanceLed) return warnings;
  const romanceIdeas = ideas.filter((idea) => idea.beatType === "romance");
  if (romanceIdeas.length !== 3) warnings.push(`This romance-led story has ${romanceIdeas.length} Romance beats instead of the recommended three.`);
  const pair = storyState.primaryRomanceCharacters.map((name) => name.trim().toLocaleLowerCase()).filter(Boolean);
  if (pair.length !== 2 || romanceIdeas.some((idea) => !pair.every((name) => idea.characters.some((character) => character.trim().toLocaleLowerCase() === name)))) {
    warnings.push("At least one Romance beat does not center the canonical primary romance pair; review it before keeping the beat.");
  }
  if (new Set(ideas.filter((idea) => idea.beatType !== "romance").map((idea) => idea.beatType)).size < 4) {
    warnings.push("The non-romance Story beats have limited dramatic variety; the writer can replace or edit them before generation.");
  }
  return warnings;
}

function recommendedShortlist(ideas: SeasonStoryIdea[], requestedIds: string[], romanceLed: boolean): string[] {
  const byId = new Map(ideas.map((idea) => [idea.id, idea]));
  const requested = [...new Set(requestedIds)].map((id) => byId.get(id)).filter((idea): idea is SeasonStoryIdea => Boolean(idea));
  const ordered = [...requested, ...ideas.filter((idea) => !requested.some((candidate) => candidate.id === idea.id))];
  const selected: SeasonStoryIdea[] = [];
  const add = (idea: SeasonStoryIdea | undefined) => { if (idea && !selected.some((candidate) => candidate.id === idea.id) && selected.length < 3) selected.push(idea); };
  if (romanceLed) {
    add(ordered.find((idea) => idea.beatType === "romance"));
    add(ordered.find((idea) => idea.beatType !== "romance"));
  }
  for (const idea of ordered) {
    if (selected.length >= 3) break;
    const introducesType = !selected.some((candidate) => candidate.beatType === idea.beatType);
    if (introducesType) add(idea);
  }
  for (const idea of ordered) add(idea);
  return selected.map((idea) => idea.id);
}

function normalizeIdeaPortfolio(input: {
  pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }>;
  recommendedIdeaIds: string[];
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
}): { pages: SeasonIdeaPage[]; ideas: SeasonStoryIdea[]; recommendedIdeaIds: string[]; warnings: string[] } {
  const now = new Date().toISOString();
  const rawToStable = new Map<string, string>();
  const pages = input.pages.map((page, pageIndex) => ({
    ...page,
    id: page.id || `idea-page-${pageIndex + 1}`,
    generatedAt: now,
    ideas: page.ideas.map((idea, ideaIndex) => {
      const stableId = `${page.lens}-${idea.id || ideaIndex + 1}`;
      rawToStable.set(idea.id, stableId);
      return {
        ...withActivationRecommendation(withFilteredSpineJourney(idea, input.spine)),
        id: stableId,
        characterAnchorUses: [],
        preference: "neutral" as const,
        selected: false,
        artifactVersion: 1,
      };
    }),
  }));
  const ideas = pages.flatMap((page) => page.ideas);
  const warnings = validateSeasonIdeaPortfolio(ideas, input.storyState);
  const validIds = new Set(ideas.map((idea) => idea.id));
  const requestedIds = [...new Set(input.recommendedIdeaIds.map((id) => rawToStable.get(id) ?? id).filter((id) => validIds.has(id)))];
  const fallback = [...ideas];
  return { pages, ideas, recommendedIdeaIds: recommendedShortlist(fallback, requestedIds, input.storyState.romanceLed), warnings };
}

export async function generateSeasonIdeaPortfolio(input: {
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  guidance: string;
  model: SeasonPlanGemini;
  orientation: DocumentOrientation;
}): Promise<{ pages: SeasonIdeaPage[]; recommendedIdeaIds: string[]; warnings: string[] }> {
  const result = await call<{ pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }>; recommendedIdeaIds: string[] }>(
    input.model.model,
    seasonSystemPrompt(SEASON_IDEA_PORTFOLIO_PROMPT, "season_plan_story_beats", input.orientation),
    { storyState: beatCreativeContext(input.storyState), nonBindingProvisionalSpine: input.spine, bindingWriterGuidance: input.guidance },
    ideaPagesOutput,
  );
  const portfolio = normalizeIdeaPortfolio({ ...result, storyState: input.storyState, spine: input.spine });
  return { pages: portfolio.pages, recommendedIdeaIds: portfolio.recommendedIdeaIds, warnings: portfolio.warnings };
}

export async function generateSeasonIdeas(input: {
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  model: SeasonPlanGemini;
  lane: "additional";
  instruction?: string;
  priorIdeas?: Array<Pick<SeasonStoryIdea, "title" | "promise">>;
  orientation: DocumentOrientation;
}): Promise<SeasonStoryIdea[]> {
  const result = await call<{ ideas: SeasonStoryIdea[] }>(
    input.model.model,
    seasonSystemPrompt(SEASON_IDEA_LENS_PROMPTS[input.lane], "season_plan_story_beats", input.orientation),
    { storyState: beatCreativeContext(input.storyState), nonBindingProvisionalSpine: input.spine, writerInstruction: input.instruction, priorStoryBeats: input.priorIdeas ?? [] },
    ideasOutput
  );
  return result.ideas.map((idea, index) => ({
    ...withActivationRecommendation(withFilteredSpineJourney(idea, input.spine)),
    id: `${input.lane}-${idea.id || index + 1}`,
    characterAnchorUses: [],
    preference: "neutral",
    selected: false,
    artifactVersion: 1,
  }));
}

export async function generateIdeaVariant(input: { parent: SeasonStoryIdea; instruction: string; storyState: SeasonStoryState; spine: SeasonSpineMovement[]; model: SeasonPlanGemini; orientation: DocumentOrientation }): Promise<SeasonStoryIdea> {
  const result = await call<{ idea: SeasonStoryIdea }>(input.model.model, seasonSystemPrompt(SEASON_IDEA_VARIANT_PROMPT, "season_plan_story_beats", input.orientation), { parentStoryBeat: input.parent, writerInstruction: input.instruction, storyState: beatCreativeContext(input.storyState), nonBindingProvisionalSpine: input.spine }, ideaVariantOutput);
  return { ...withActivationRecommendation(withFilteredSpineJourney(result.idea, input.spine)), id: `variant-${Date.now().toString(36)}`, characterAnchorUses: [], preference: "neutral", selected: false, parentIdeaId: input.parent.id, variantGroupId: input.parent.variantGroupId ?? input.parent.id, artifactVersion: 1 };
}

export function normalizeBeatActivationSchedule(input: { ideas: SeasonStoryIdea[]; selectedIdeaIds: string[]; arcs: SeasonArc[]; threadPlan: SeasonThreadPlan[]; characterThreads: SeasonCharacterThread[]; monetizationPlan: SeasonMonetizationPlan }): { arcs: SeasonArc[]; threadPlan: SeasonThreadPlan[]; characterThreads: SeasonCharacterThread[]; monetizationPlan: SeasonMonetizationPlan; warnings: string[] } {
  const { ideas, selectedIdeaIds, arcs, threadPlan, characterThreads, monetizationPlan } = input;
  const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));
  const targetEpisode = monetizationPlan.targetEpisode;
  const postIdeaIds = new Set(selectedIdeaIds.filter((ideaId) => ideaById.get(ideaId)?.activationWindow === "post_monetization"));
  const warnings: string[] = [];
  const normalizedMonetizationPlan = {
    ...monetizationPlan,
    convergingIdeaIds: monetizationPlan.convergingIdeaIds.filter((ideaId) => !postIdeaIds.has(ideaId)),
  };
  if (normalizedMonetizationPlan.convergingIdeaIds.length !== monetizationPlan.convergingIdeaIds.length) warnings.push("A post-monetization Story beat was removed from the paywall convergence and preserved for the later runway.");
  let normalizedArcs = arcs.map((arc) => ({ ...arc, ideaIds: [...arc.ideaIds] }));
  const normalizedThreads = threadPlan.map((thread) => ({ ...thread, setupEpisodeNumbers: [...(thread.setupEpisodeNumbers ?? [])] }));
  let normalizedCharacterThreads = characterThreads.map((thread) => ({ ...thread, returnEpisodes: [...thread.returnEpisodes] }));
  for (const ideaId of selectedIdeaIds) {
    const idea = ideaById.get(ideaId);
    const thread = normalizedThreads.find((candidate) => candidate.ideaId === ideaId);
    if (!idea || !thread?.activationEpisode) {
      warnings.push(`Selected Story beat ${ideaId} needs a clearer activation episode; the usable arc plan was preserved for review.`);
      continue;
    }
    if (idea.activationWindow === "pre_monetization" && thread.activationEpisode > targetEpisode) {
      thread.activationEpisode = targetEpisode;
      thread.setupEpisodeNumbers = thread.setupEpisodeNumbers.filter((episode) => episode <= targetEpisode);
      warnings.push(`Story beat ${ideaId} was moved to the pre-monetization runway so it activates by Episode ${targetEpisode}.`);
    }
    if (idea.activationWindow !== "post_monetization") continue;
    const firstEligibleEpisode = targetEpisode + 1;
    const hadEarlySchedule = [thread.activationEpisode, thread.turnEpisode, thread.payoffEpisode, ...thread.setupEpisodeNumbers].some((episode) => typeof episode === "number" && Number.isInteger(episode) && episode <= targetEpisode);
    thread.setupEpisodeNumbers = [...new Set(thread.setupEpisodeNumbers.filter((episode) => episode > targetEpisode))];
    thread.activationEpisode = Math.max(thread.activationEpisode, firstEligibleEpisode);
    thread.turnEpisode = Math.max(thread.turnEpisode ?? thread.activationEpisode, thread.activationEpisode);
    thread.payoffEpisode = Math.max(thread.payoffEpisode ?? thread.turnEpisode, thread.turnEpisode);
    const earlyArcCount = normalizedArcs.filter((arc) => arc.startEpisode <= targetEpisode && arc.ideaIds.includes(ideaId)).length;
    normalizedArcs = normalizedArcs.map((arc) => arc.startEpisode <= targetEpisode ? { ...arc, ideaIds: arc.ideaIds.filter((candidate) => candidate !== ideaId) } : arc);
    let adjustedCharacterThread = false;
    normalizedCharacterThreads = normalizedCharacterThreads.map((characterThread) => {
      if (characterThread.linkedIdeaId !== ideaId) return characterThread;
      const introductionEpisode = Math.max(characterThread.introductionEpisode, firstEligibleEpisode);
      const returnEpisodes = [...new Set(characterThread.returnEpisodes.filter((episode) => episode >= introductionEpisode))];
      adjustedCharacterThread ||= introductionEpisode !== characterThread.introductionEpisode || returnEpisodes.length !== characterThread.returnEpisodes.length;
      return { ...characterThread, introductionEpisode, returnEpisodes };
    });
    if (hadEarlySchedule || earlyArcCount || adjustedCharacterThread) warnings.push(`Story beat ${ideaId} was kept dormant through Episode ${targetEpisode}; premature setup was moved or removed without discarding the arc plan.`);
  }
  return { arcs: normalizedArcs, threadPlan: normalizedThreads, characterThreads: normalizedCharacterThreads, monetizationPlan: normalizedMonetizationPlan, warnings: [...new Set(warnings)] };
}

export function normalizeArcPlan(input: { result: SeasonArcPlanResult; nextEpisode: number; ideas: SeasonStoryIdea[]; spine?: SeasonSpineMovement[] }): { result: SeasonArcPlanResult; warnings: string[] } {
  const { result, nextEpisode, ideas, spine } = input;
  const ideaIds = new Set(ideas.map((idea) => idea.id));
  const warnings: string[] = [...(result.warnings ?? [])];
  const selectedIdeaIds = [...new Set(result.selectedIdeaIds.filter((id) => ideaIds.has(id)))];
  if (selectedIdeaIds.length < MIN_SELECTED_STORY_BEATS || selectedIdeaIds.length > MAX_SELECTED_STORY_BEATS) warnings.push(`Levi preserved ${selectedIdeaIds.length} valid selected Story beats; review the beat coverage.`);
  if (spine && result.arcs.length !== spine.length) warnings.push("The internal architecture did not map one-to-one to every approved spine movement; the usable plan was preserved.");

  const ordered = [...result.arcs].sort((a, b) => a.order - b.order);
  const idMap = new Map<string, string>();
  ordered.forEach((arc, index) => idMap.set(arc.id, spine?.[index]?.id ?? arc.id));
  let expectedFuture = nextEpisode;
  let reachedWritableStory = false;
  const arcs = ordered.map((arc, index) => {
    const approvedId = spine?.[index]?.id ?? arc.id;
    if (arc.id !== approvedId) warnings.push(`Arc ${index + 1} was restored to its approved spine movement ID.`);
    const requestedLength = Math.max(1, arc.endEpisode - arc.startEpisode + 1);
    const modelStart = Math.max(1, arc.startEpisode);
    const modelEnd = Math.max(modelStart, arc.endEpisode);
    const isLockedMovement = !reachedWritableStory && modelEnd < nextEpisode;
    const crossesLockBoundary = !reachedWritableStory && modelStart < nextEpisode && modelEnd >= nextEpisode;
    const startEpisode = isLockedMovement || crossesLockBoundary ? modelStart : expectedFuture;
    const endEpisode = isLockedMovement || crossesLockBoundary ? modelEnd : startEpisode + requestedLength - 1;
    if (arc.startEpisode !== startEpisode || arc.endEpisode !== endEpisode) warnings.push(`Arc ${index + 1}'s episode range was normalized without changing its story content.`);
    const validIdeaIds = [...new Set((arc.ideaIds ?? []).filter((id) => selectedIdeaIds.includes(id)))];
    if (!validIdeaIds.length) warnings.push(`Arc ${index + 1} does not yet advance a selected Story beat.`);
    const status: "completed" | "current" | "planned" = endEpisode < nextEpisode ? "completed" : startEpisode < nextEpisode ? "current" : "planned";
    if (!isLockedMovement) {
      reachedWritableStory = true;
      expectedFuture = endEpisode + 1;
    }
    return { ...arc, id: approvedId, order: index + 1, startEpisode, endEpisode, status, ideaIds: validIdeaIds, contractVersion: 1, artifactVersion: arc.artifactVersion || 1 };
  });
  if (arcs.length && !arcs.some((arc) => arc.status === "current" || arc.status === "planned")) {
    const last = arcs.at(-1)!;
    last.endEpisode = Math.max(last.endEpisode, nextEpisode + 3);
    last.status = "current";
    warnings.push(`The ending was extended to Episode ${last.endEpisode} so the active story can continue after locked Episode ${nextEpisode - 1}.`);
  }
  const normalizedEnding = arcs.at(-1)?.endEpisode ?? Math.max(result.endingEpisode, nextEpisode);
  if (result.endingEpisode !== normalizedEnding) warnings.push("The ending episode was aligned to the final approved movement.");
  if (!arcs.at(-1)?.isClimaxClosure) warnings.push("The final arc should more clearly combine climax and closure.");

  const threadPlan = (result.threadPlan ?? [])
    .filter((thread) => selectedIdeaIds.includes(thread.ideaId))
    .map((thread) => ({
      ...thread,
      introducedArcId: idMap.get(thread.introducedArcId) ?? thread.introducedArcId,
      developedArcIds: [...new Set((thread.developedArcIds ?? []).map((id) => idMap.get(id) ?? id))],
      payoffArcId: idMap.get(thread.payoffArcId) ?? thread.payoffArcId,
    }));
  const threadByIdea = new Map(threadPlan.map((thread) => [thread.ideaId, thread]));
  const arcById = new Map(arcs.map((arc) => [arc.id, arc]));
  for (const ideaId of selectedIdeaIds) {
    const thread = threadByIdea.get(ideaId);
    if (!thread?.introducedArcId || !thread.payoffArcId || !thread.resolution?.trim()) warnings.push(`Selected Story beat ${ideaId} needs a clearer introduction, payoff, or resolution.`);
    if (!thread) continue;
    for (const arcId of [...new Set([thread.introducedArcId, ...(thread.developedArcIds ?? []), thread.payoffArcId])]) {
      const arc = arcById.get(arcId);
      if (!arc) warnings.push(`Selected Story beat ${ideaId} references missing arc ${arcId}.`);
      else if (!arc.ideaIds.includes(ideaId)) warnings.push(`Selected Story beat ${ideaId} is not visibly carried by arc ${arcId}.`);
    }
  }
  const characterThreads = (result.characterThreads ?? []).filter((thread) => selectedIdeaIds.includes(thread.linkedIdeaId));
  const monetizationPlan = {
    ...result.monetizationPlan,
    eventOnsetEpisode: result.monetizationPlan.targetEpisode,
    convergingIdeaIds: (result.monetizationPlan?.convergingIdeaIds ?? []).filter((id) => selectedIdeaIds.includes(id)),
  };
  if (result.monetizationPlan.eventOnsetEpisode && result.monetizationPlan.eventOnsetEpisode !== result.monetizationPlan.targetEpisode) warnings.push(`The monetization event onset was moved to Episode ${result.monetizationPlan.targetEpisode} so buildup does not begin the headline event early.`);
  const activation = normalizeBeatActivationSchedule({ ideas, selectedIdeaIds, arcs, threadPlan, characterThreads, monetizationPlan });
  const uniqueWarnings = [...new Set([...warnings, ...activation.warnings])];
  return { result: { ...result, endingEpisode: normalizedEnding, selectedIdeaIds, arcs: activation.arcs, threadPlan: activation.threadPlan, characterThreads: activation.characterThreads, monetizationPlan: activation.monetizationPlan, warnings: uniqueWarnings }, warnings: uniqueWarnings };
}

export async function planSeasonArcs(input: {
  source: SeasonPlanSourcePacket;
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  ideas: SeasonStoryIdea[];
  selectedIdeaIds?: string[];
  guidance: string;
  writerDirectives?: SeasonWriterDirective[];
  openingBrief?: SeasonOpeningBrief;
  flowType?: SeasonPlanFlowType;
  monetizationEpisode?: number;
  routeStartEpisode?: number;
  routeEndEpisode?: number;
  model: SeasonPlanGemini;
}): Promise<{ result: SeasonArcPlanResult; warnings: string[] }> {
  const startEpisode = input.routeStartEpisode ?? Math.max(1, input.source.continuationEpisode);
  const episodeCountRule = seasonEpisodeCountRule({ orientation: input.source.orientation, startEpisode, routeEndEpisode: input.routeEndEpisode });
  const request = {
    storyState: input.storyState,
    approvedProvisionalSpine: input.spine,
    storyBeats: input.ideas,
    writerSelectedIdeaIds: input.selectedIdeaIds ?? [],
    writerGuidance: input.guidance,
    writerDirectiveLedger: input.writerDirectives ?? [],
    approvedOpeningBrief: input.openingBrief,
    requiredStartEpisode: startEpisode,
    planningFlow: input.flowType,
    configuredMonetizationEpisode: input.monetizationEpisode,
    requiredEndingEpisode: input.routeEndEpisode,
    immutableCanonicalEpisodeNumbers: input.source.canonicalEpisodes.map((episode) => episode.number),
    episodeCountRule,
  };
  let generated = await call<SeasonArcPlanResult>(input.model.model, seasonSystemPrompt(SEASON_ARC_PLANNER_PROMPT, "season_plan_arc_planner", input.source.orientation), request, arcPlanOutput);
  const canonical = new Set(input.source.canonicalEpisodes.map((episode) => episode.number));
  const violations = (result: SeasonArcPlanResult) => [...new Set([
    ...result.threadPlan.flatMap((thread) => [...(thread.setupEpisodeNumbers ?? []), thread.activationEpisode, thread.turnEpisode, thread.payoffEpisode]),
    ...result.characterThreads.flatMap((thread) => [thread.introductionEpisode, ...(thread.returnEpisodes ?? [])]),
    ...(input.flowType === "post_monet" ? [] : result.monetizationPlan.setupSteps.map((step) => step.episodeNumber)),
  ].filter((episode): episode is number => typeof episode === "number" && canonical.has(episode)))].sort((left, right) => left - right);
  let lockedTargets = violations(generated);
  if (lockedTargets.length) {
    generated = await call<SeasonArcPlanResult>(input.model.model, seasonSystemPrompt(SEASON_ARC_PLANNER_PROMPT, "season_plan_arc_planner", input.source.orientation), {
      ...request,
      validationCorrection: `Your previous plan targeted immutable canonical ${lockedTargets.map((episode) => `Episode ${episode}`).join(", ")}. Move every generated setup, activation, turn, payoff, and character-thread episode into an unlocked missing episode.`,
    }, arcPlanOutput);
    lockedTargets = violations(generated);
  }
  if (lockedTargets.length) throw new Error(`The episode architecture still targets locked canonical ${lockedTargets.map((episode) => `Episode ${episode}`).join(", ")}.`);
  // Writer-approved selections are application state, not model-authored output.
  const result = input.selectedIdeaIds?.length ? { ...generated, selectedIdeaIds: [...new Set(input.selectedIdeaIds)] } : generated;
  return normalizeArcPlan({ result, nextEpisode: startEpisode, ideas: input.ideas, spine: input.spine.length ? input.spine : undefined });
}

export async function writeSeasonArcEpisodes(input: {
  source: SeasonPlanSourcePacket;
  storyState: SeasonStoryState;
  ideas: SeasonStoryIdea[];
  arcs: SeasonArc[];
  allArcs: SeasonArc[];
  guidance: string;
  model: SeasonPlanGemini;
  existingEpisodes?: SeasonEpisodePlot[];
  threadPlan?: SeasonThreadPlan[];
  monetizationPlan?: SeasonMonetizationPlan;
  monetizationEpisode?: number;
  characterThreads?: SeasonCharacterThread[];
  revisionInstruction?: string;
  requestedEpisodeNumbers?: number[];
  writerDirectives?: SeasonWriterDirective[];
  openingBrief?: SeasonOpeningBrief;
}): Promise<{ episodes: SeasonEpisodePlot[]; missingEpisodeNumbers: number[] }> {
  const expected = input.requestedEpisodeNumbers?.length ? [...new Set(input.requestedEpisodeNumbers)].sort((a, b) => a - b) : input.arcs.flatMap((arc) => Array.from({ length: arc.endEpisode - arc.startEpisode + 1 }, (_, index) => arc.startEpisode + index));
  const selectedIdeas = input.ideas.filter((idea) => idea.preference === "up");
  const monetizationEpisode = input.monetizationEpisode ?? input.monetizationPlan?.targetEpisode ?? Number.MAX_SAFE_INTEGER;
  const beatEligibilityByEpisode = expected.map((episodeNumber) => ({
    episodeNumber,
    eligibleIdeaIds: selectedIdeas.filter((idea) => idea.activationWindow === "pre_monetization" || episodeNumber > monetizationEpisode).map((idea) => idea.id),
  }));
  const result = await call<{ episodes: SeasonEpisodePlot[] }>(input.model.model, seasonSystemPrompt(SEASON_EPISODE_WRITER_PROMPT, "season_plan_episode_writer", input.source.orientation), {
    compactCanon: input.storyState,
    selectedIdeas,
    assignedArcs: input.arcs,
    completeArcMap: input.allArcs,
    bindingWriterGuidance: input.guidance,
    writerDirectiveLedger: input.writerDirectives ?? [],
    immutableHistoryEnding: input.source.continuationAnchorEpisode || 1,
    immutableCanonicalEpisodes: input.source.canonicalEpisodes,
    latestAcceptedEpisode: input.source.latestAcceptedEpisode,
    latestAcceptedEpisodes: input.source.latestAcceptedEpisodes,
    approvedOpeningBrief: input.openingBrief,
    existingEpisodePlan: input.existingEpisodes ?? [],
    selectedBeatTrajectories: input.threadPlan ?? [],
    monetizationPlan: input.monetizationPlan,
    characterThreads: input.characterThreads ?? [],
    beatEligibilityByEpisode,
    revisionInstruction: input.revisionInstruction ?? "",
    requestedEpisodeNumbers: input.requestedEpisodeNumbers ?? [],
  }, episodesOutput);
  const byNumber = new Map(result.episodes.map((episode) => [episode.number, episode]));
  const arcById = new Map(input.allArcs.map((arc) => [arc.id, arc]));
  const assignedArcByEpisode = new Map(input.arcs.flatMap((arc) => Array.from(
    { length: arc.endEpisode - arc.startEpisode + 1 },
    (_, index) => [arc.startEpisode + index, arc.id] as const
  )));
  const validIdeaIds = new Set(input.ideas.map((idea) => idea.id));
  const eligibleIdeaIdsByEpisode = new Map(beatEligibilityByEpisode.map((item) => [item.episodeNumber, new Set(item.eligibleIdeaIds)]));
  const episodes = expected.flatMap((number) => {
    const episode = byNumber.get(number);
    const assignedArcId = assignedArcByEpisode.get(number);
    if (!episode || !assignedArcId || episode.arcId !== assignedArcId) return [];
    const movements = Array.isArray(episode.dramaticMovements) ? episode.dramaticMovements.map((movement) => movement.trim()).filter(Boolean) : [];
    if (!episode.episodeFunction?.trim() || !episode.primarySituation?.trim() || movements.length < 1 || movements.length > 2) return [];
    const eligibleIdeaIds = eligibleIdeaIdsByEpisode.get(number) ?? new Set<string>();
    if (episode.ideaIds.some((id) => !eligibleIdeaIds.has(id))) return [];
    const assignedArcIdeaIds = new Set(arcById.get(episode.arcId)?.ideaIds ?? []);
    return [{ ...episode, episodeFunction: episode.episodeFunction.trim(), primarySituation: episode.primarySituation.trim(), dramaticMovements: movements, ideaIds: episode.ideaIds.filter((id) => validIdeaIds.has(id) && assignedArcIdeaIds.has(id)), arcContractVersion: arcById.get(episode.arcId)?.contractVersion ?? 1, artifactVersion: episode.artifactVersion || 1 }];
  });
  const completed = new Set(episodes.map((episode) => episode.number));
  return { episodes, missingEpisodeNumbers: expected.filter((number) => !completed.has(number)) };
}
