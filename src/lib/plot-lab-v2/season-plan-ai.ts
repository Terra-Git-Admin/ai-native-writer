import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, jsonSchema, Output, type LanguageModel } from "ai";
import { getProviderApiKey } from "@/lib/ai/providers";
import type {
  SeasonArc,
  SeasonCharacterThread,
  SeasonEpisodePlot,
  SeasonIdeaLens,
  SeasonIdeaPage,
  SeasonSpineMovement,
  SeasonSpineRevisionPreview,
  SeasonStoryIdea,
  SeasonStoryState,
  SeasonThreadPlan,
} from "@/lib/plot-lab-v2/season-plan-contracts";
import { MAX_SELECTED_STORY_BEATS, MIN_SELECTED_STORY_BEATS } from "@/lib/plot-lab-v2/season-plan-contracts";
import type { SeasonPlanSourcePacket } from "@/lib/plot-lab-v2/season-plan-source";
import { formatSeasonPlanSource } from "@/lib/plot-lab-v2/season-plan-source";
import {
  SEASON_ARC_PLANNER_PROMPT,
  SEASON_ARC_CRITIC_PROMPT,
  SEASON_ARC_REPAIR_PROMPT,
  SEASON_CONTINUITY_REVIEW_PROMPT,
  SEASON_CREATIVE_REVIEW_PROMPT,
  SEASON_EPISODE_WRITER_PROMPT,
  SEASON_IDEA_LENS_PROMPTS,
  SEASON_IDEA_PORTFOLIO_PROMPT,
  SEASON_IDEA_VARIANT_PROMPT,
  SEASON_MAPPER_PROMPT,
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
  selectedIdeaIds: string[];
  arcs: SeasonArc[];
  threadPlan: SeasonThreadPlan[];
  characterThreads: SeasonCharacterThread[];
}

export interface SeasonArcCritique { valid: boolean; findings: string[] }

export interface SeasonReviewFinding {
  severity: "blocking" | "advisory";
  message: string;
  episodeNumbers: number[];
  arcIds: string[];
}

export interface SeasonReviewResult {
  verdict: "ready" | "repair_required";
  findings: SeasonReviewFinding[];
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
    required: ["audiencePromise", "protagonistPursuit", "relationshipState", "oppositionState", "openPromises", "roleCapabilities", "recentPressurePatterns", "canonFacts", "groundedInferences", "characterAnchors"],
    properties: {
      audiencePromise: { type: "string" as const },
      protagonistPursuit: { type: "string" as const },
      relationshipState: { type: "string" as const },
      oppositionState: { type: "string" as const },
      openPromises: stringArray,
      roleCapabilities: stringArray,
      recentPressurePatterns: stringArray,
      canonFacts: stringArray,
      groundedInferences: stringArray,
      characterAnchors: { type: "array" as const, minItems: 2, maxItems: 3, items: characterAnchorSchema },
    },
};

const spineMovementSchema = {
  type: "object" as const,
  additionalProperties: false,
  required: ["id", "order", "title", "dramaticPurpose", "whatChanges", "dramaticQuestion", "irreversibleTurn", "approximateStartEpisode", "approximateEndEpisode", "establishedByExistingEpisodes", "artifactVersion"],
  properties: {
    id: { type: "string" as const }, order: { type: "integer" as const }, title: { type: "string" as const }, dramaticPurpose: { type: "string" as const },
    whatChanges: { type: "string" as const }, dramaticQuestion: { type: "string" as const }, irreversibleTurn: { type: "string" as const },
    approximateStartEpisode: { type: "integer" as const }, approximateEndEpisode: { type: "integer" as const }, establishedByExistingEpisodes: { type: "boolean" as const }, artifactVersion: { type: "integer" as const },
  },
};

const storyMapOutput = Output.object({
  name: "plot_lab_story_spine",
  schema: jsonSchema<{ storyState: SeasonStoryState; spine: SeasonSpineMovement[] }>({
    type: "object", additionalProperties: false, required: ["storyState", "spine"],
    properties: { storyState: storyStateSchema, spine: { type: "array", minItems: 4, maxItems: 6, items: spineMovementSchema } },
  }),
});

const spineRevisionOutput = Output.object({
  name: "plot_lab_story_spine_revision_preview",
  schema: jsonSchema<SeasonSpineRevisionPreview>({
    type: "object", additionalProperties: false,
    required: ["instruction", "proposedSpine", "directlyChangedMovementIds", "downstreamMovementIds", "preservedMovementIds", "explanation"],
    properties: {
      instruction: { type: "string" }, targetMovementId: { type: "string" }, proposedSpine: { type: "array", minItems: 4, maxItems: 6, items: spineMovementSchema },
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
  required: ["id", "title", "promise", "characters", "canonBridge", "exampleEscalation", "possiblePayoff", "episodeReach", "origin", "boldness", "spineJourney", "characterAnchorUses", "whyItWorks", "watchout"],
  properties: {
    id: { type: "string" as const },
    title: { type: "string" as const },
    promise: { type: "string" as const },
    characters: stringArray,
    canonBridge: { type: "string" as const },
    exampleEscalation: { type: "string" as const },
    possiblePayoff: { type: "string" as const },
    episodeReach: { type: "string" as const },
    origin: { type: "string" as const, enum: ["story", "role", "world", "film_mechanic"] },
    boldness: { type: "string" as const, enum: ["grounded", "expanded", "bold"] },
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
  schema: jsonSchema<{ pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }> }>({
    type: "object", additionalProperties: false, required: ["pages"],
    properties: { pages: { type: "array", minItems: 4, maxItems: 4, items: { type: "object", additionalProperties: false, required: ["id", "title", "lens", "ideas"], properties: { id: { type: "string" }, title: { type: "string" }, lens: { type: "string", enum: ["roles", "relationships", "power", "cinematic"] }, ideas: { type: "array", minItems: 2, maxItems: 2, items: ideaSchema } } } } },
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
    selectedIdeaIds: string[];
    arcs: Array<Omit<SeasonArc, "writerGuidance">>;
    threadPlan: SeasonThreadPlan[];
    characterThreads: SeasonCharacterThread[];
  }>({
    type: "object",
    additionalProperties: false,
    required: ["seasonPromise", "endingEpisode", "selectedIdeaIds", "arcs", "threadPlan", "characterThreads"],
    properties: {
      seasonPromise: { type: "string" },
      endingEpisode: { type: "integer", minimum: 20, maximum: 60 },
      selectedIdeaIds: { type: "array", maxItems: MAX_SELECTED_STORY_BEATS, items: { type: "string" } },
      arcs: {
        type: "array", minItems: 4, maxItems: 6,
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
      threadPlan: { type: "array", maxItems: MAX_SELECTED_STORY_BEATS, items: { type: "object", additionalProperties: false, required: ["ideaId", "introducedArcId", "developedArcIds", "payoffArcId", "resolution"], properties: { ideaId: { type: "string" }, introducedArcId: { type: "string" }, developedArcIds: stringArray, payoffArcId: { type: "string" }, resolution: { type: "string" } } } },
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
    },
  }),
});

const arcCritiqueOutput = Output.object({
  name: "plot_lab_season_arc_critique",
  schema: jsonSchema<SeasonArcCritique>({ type: "object", additionalProperties: false, required: ["valid", "findings"], properties: { valid: { type: "boolean" }, findings: stringArray } }),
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
          required: ["number", "arcId", "title", "plot", "ideaIds", "incomingCause", "characterChoice", "changedState", "outgoingPressure", "artifactVersion"],
          properties: {
            number: { type: "integer" }, arcId: { type: "string" }, title: { type: "string" }, plot: { type: "string" },
            ideaIds: stringArray, incomingCause: { type: "string" }, characterChoice: { type: "string" },
            changedState: { type: "string" }, outgoingPressure: { type: "string" },
            artifactVersion: { type: "integer" },
          },
        },
      },
    },
  }),
});

const reviewOutput = Output.object({
  name: "plot_lab_season_review",
  schema: jsonSchema<SeasonReviewResult>({
    type: "object", additionalProperties: false, required: ["verdict", "findings"],
    properties: {
      verdict: { type: "string", enum: ["ready", "repair_required"] },
      findings: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["severity", "message", "episodeNumbers", "arcIds"],
          properties: {
            severity: { type: "string", enum: ["blocking", "advisory"] }, message: { type: "string" },
            episodeNumbers: { type: "array", items: { type: "integer" } }, arcIds: stringArray,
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

export async function resolveSeasonPlanGemini(): Promise<SeasonPlanGemini> {
  const apiKey = await getProviderApiKey("google");
  if (!apiKey) throw new Error("Full-series planning requires a decryptable Google/Gemini API key in Settings.");
  const modelId = process.env.PLOT_LAB_SEASON_MODEL || "gemini-3.1-pro-preview";
  if (!ALLOWED_MODELS.has(modelId)) throw new Error("PLOT_LAB_SEASON_MODEL must be an approved Gemini Pro model.");
  return { modelId, model: createGoogleGenerativeAI({ apiKey })(modelId) };
}

function validatedSpine(spine: SeasonSpineMovement[], previous?: SeasonSpineMovement[]): SeasonSpineMovement[] {
  if (spine.length < 4 || spine.length > 6) throw new Error("Gemini must return four to six story-spine movements.");
  const ordered = [...spine].sort((a, b) => a.order - b.order);
  const ids = new Set(ordered.map((movement) => movement.id));
  if (ids.size !== ordered.length) throw new Error("Gemini returned duplicate story-spine movement IDs.");
  if (previous) {
    const previousIds = previous.map((movement) => movement.id).sort();
    const revisedIds = [...ids].sort();
    if (previousIds.length !== revisedIds.length || previousIds.some((id, index) => id !== revisedIds[index])) throw new Error("Gemini changed the approved story-spine movement IDs.");
  }
  if ((ordered.at(-1)?.approximateEndEpisode ?? 0) < 20 || (ordered.at(-1)?.approximateEndEpisode ?? 99) > 60) throw new Error("The story spine returned an unusable season length.");
  return ordered.map((movement, index) => ({ ...movement, order: index + 1, artifactVersion: Math.max(1, movement.artifactVersion || 1) }));
}

export async function mapSeasonStory(input: { source: SeasonPlanSourcePacket; model: SeasonPlanGemini; guidance?: string }): Promise<{ storyState: SeasonStoryState; spine: SeasonSpineMovement[] }> {
  const mapped = await call<{ storyState: SeasonStoryState; spine: SeasonSpineMovement[] }>(input.model.model, SEASON_MAPPER_PROMPT, { source: formatSeasonPlanSource(input.source), writerGuidance: input.guidance }, storyMapOutput);
  return { ...mapped, spine: validatedSpine(mapped.spine) };
}

export async function previewSpineRevision(input: { source: SeasonPlanSourcePacket; storyState: SeasonStoryState; spine: SeasonSpineMovement[]; instruction: string; targetMovementId?: string; model: SeasonPlanGemini }): Promise<SeasonSpineRevisionPreview> {
  const preview = await call<SeasonSpineRevisionPreview>(input.model.model, SEASON_SPINE_REVISION_PROMPT, { storyState: input.storyState, currentSpine: input.spine, writerInstruction: input.instruction, targetMovementId: input.targetMovementId, source: formatSeasonPlanSource(input.source) }, spineRevisionOutput);
  const protectedIds = new Set(input.spine.filter((movement) => movement.establishedByExistingEpisodes).map((movement) => movement.id));
  const currentById = new Map(input.spine.map((movement) => [movement.id, movement]));
  const proposedSpine = validatedSpine(preview.proposedSpine, input.spine).map((movement) => protectedIds.has(movement.id) ? currentById.get(movement.id)! : movement);
  return { ...preview, instruction: input.instruction, targetMovementId: input.targetMovementId, proposedSpine, directlyChangedMovementIds: preview.directlyChangedMovementIds.filter((id) => !protectedIds.has(id)), preservedMovementIds: [...new Set([...preview.preservedMovementIds, ...protectedIds])] };
}

function withValidSpineJourney(idea: SeasonStoryIdea, spine: SeasonSpineMovement[]): SeasonStoryIdea {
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
  const touched = new Set(Object.values(spineJourney).flat());
  if (spineJourney.introducedMovementIds.length && spineJourney.payoffMovementIds.length && touched.size >= Math.min(2, spine.length)) return { ...idea, spineJourney, characterAnchorUses };
  const ids = spine.map((movement) => movement.id);
  return {
    ...idea,
    characterAnchorUses,
    spineJourney: {
      introducedMovementIds: ids[0] ? [ids[0]] : [],
      developedMovementIds: ids.slice(1, -1),
      turnMovementIds: ids.length > 2 ? [ids[Math.floor(ids.length / 2)]] : [],
      payoffMovementIds: ids.at(-1) ? [ids.at(-1)!] : [],
      aftermathMovementIds: [],
    },
  };
}

export async function generateSeasonIdeaPortfolio(input: {
  source: SeasonPlanSourcePacket;
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  guidance: string;
  model: SeasonPlanGemini;
}): Promise<SeasonIdeaPage[]> {
  const result = await call<{ pages: Array<{ id: string; title: string; lens: SeasonIdeaLens; ideas: SeasonStoryIdea[] }> }>(
    input.model.model,
    SEASON_IDEA_PORTFOLIO_PROMPT,
    { storyState: input.storyState, completeProvisionalSpine: input.spine, bindingWriterGuidance: input.guidance, source: formatSeasonPlanSource(input.source) },
    ideaPagesOutput,
  );
  const now = new Date().toISOString();
  return result.pages.map((page, pageIndex) => ({
    ...page,
    id: page.id || `idea-page-${pageIndex + 1}`,
    generatedAt: now,
    ideas: page.ideas.map((idea, ideaIndex) => ({
      ...withValidSpineJourney(idea, input.spine),
      id: `${page.lens}-${idea.id || ideaIndex + 1}`,
      preference: "neutral",
      selected: false,
      artifactVersion: 1,
    })),
  }));
}

export async function generateSeasonIdeas(input: {
  source: SeasonPlanSourcePacket;
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  model: SeasonPlanGemini;
  lane: "additional";
  instruction?: string;
  priorIdeas?: Array<Pick<SeasonStoryIdea, "title" | "promise">>;
}): Promise<SeasonStoryIdea[]> {
  const result = await call<{ ideas: SeasonStoryIdea[] }>(
    input.model.model,
    SEASON_IDEA_LENS_PROMPTS[input.lane],
    { storyState: input.storyState, completeProvisionalSpine: input.spine, source: formatSeasonPlanSource(input.source), writerInstruction: input.instruction, priorStoryBeats: input.priorIdeas ?? [] },
    ideasOutput
  );
  return result.ideas.map((idea, index) => ({
    ...withValidSpineJourney(idea, input.spine),
    id: `${input.lane}-${idea.id || index + 1}`,
    preference: "neutral",
    selected: false,
    artifactVersion: 1,
  }));
}

export async function generateIdeaVariant(input: { parent: SeasonStoryIdea; instruction: string; storyState: SeasonStoryState; spine: SeasonSpineMovement[]; source: SeasonPlanSourcePacket; model: SeasonPlanGemini }): Promise<SeasonStoryIdea> {
  const result = await call<{ idea: SeasonStoryIdea }>(input.model.model, SEASON_IDEA_VARIANT_PROMPT, { parentStoryBeat: input.parent, writerInstruction: input.instruction, storyState: input.storyState, completeProvisionalSpine: input.spine, source: formatSeasonPlanSource(input.source) }, ideaVariantOutput);
  return { ...withValidSpineJourney(result.idea, input.spine), id: `variant-${Date.now().toString(36)}`, preference: "neutral", selected: false, parentIdeaId: input.parent.id, variantGroupId: input.parent.variantGroupId ?? input.parent.id, artifactVersion: 1 };
}

export function validateArcPlanLegacy(input: {
  result: SeasonArcPlanResult;
  startEpisode: number;
  ideaIds: Set<string>;
}): SeasonArcPlanResult {
  const { result, startEpisode, ideaIds } = input;
  if (result.endingEpisode < 32 || result.endingEpisode > 35) throw new Error("Gemini returned an ending outside Episodes 32–35.");
  if (result.arcs.length < 4 || result.arcs.length > 6) throw new Error("Gemini must return four to six major story arcs.");
  const selectedIdeaIds = result.selectedIdeaIds.filter((id) => ideaIds.has(id));
  if (selectedIdeaIds.length < 5 || selectedIdeaIds.length > 7) throw new Error("Gemini must select five to seven valid story ideas.");
  let expected = startEpisode;
  const arcs = [...result.arcs].sort((a, b) => a.order - b.order).map((arc, index) => {
    if (arc.startEpisode !== expected || arc.endEpisode < arc.startEpisode) throw new Error("Gemini returned a broken or overlapping story-arc range.");
    const length = arc.endEpisode - arc.startEpisode + 1;
    if (length < 4 || length > 9) throw new Error("Each major story arc must cover four to nine episodes.");
    if (arc.dominantIdeaId && !ideaIds.has(arc.dominantIdeaId)) throw new Error("A story arc references an unknown dominant story idea.");
    expected = arc.endEpisode + 1;
    return { ...arc, order: index + 1, supportingIdeaIds: (arc.supportingIdeaIds ?? []).filter((id) => ideaIds.has(id)), contractVersion: 1 };
  });
  if (expected - 1 !== result.endingEpisode) throw new Error("The story arcs do not reach the recommended ending episode.");
  return { ...result, selectedIdeaIds, arcs };
}

export function validateArcPlan(input: { result: SeasonArcPlanResult; nextEpisode: number; ideaIds: Set<string>; spine?: SeasonSpineMovement[] }): { result: SeasonArcPlanResult; warnings: string[]; blockingFindings: string[] } {
  const { result, nextEpisode, ideaIds, spine } = input;
  const warnings: string[] = [];
  const blockingFindings: string[] = [];
  const selectedIdeaIds = [...new Set(result.selectedIdeaIds.filter((id) => ideaIds.has(id)))];
  if (selectedIdeaIds.length < MIN_SELECTED_STORY_BEATS || selectedIdeaIds.length > MAX_SELECTED_STORY_BEATS) blockingFindings.push(`Preserve ${MIN_SELECTED_STORY_BEATS}–${MAX_SELECTED_STORY_BEATS} valid writer-selected Story beats.`);
  if (result.arcs.length < 4 || result.arcs.length > 6) blockingFindings.push("The complete season must contain four to six major arcs.");
  if (spine && result.arcs.length !== spine.length) blockingFindings.push("Final arcs must preserve every approved spine movement without adding a competing layer.");

  const ordered = [...result.arcs].sort((a, b) => a.order - b.order);
  const idMap = new Map<string, string>();
  ordered.forEach((arc, index) => idMap.set(arc.id, spine?.[index]?.id ?? arc.id));
  let expected = 1;
  const arcs = ordered.map((arc, index) => {
    const approvedId = spine?.[index]?.id ?? arc.id;
    if (arc.id !== approvedId) warnings.push(`Arc ${index + 1} was restored to its approved spine movement ID.`);
    if (arc.startEpisode !== expected || arc.endEpisode < arc.startEpisode) blockingFindings.push(`Arc ${index + 1} has a broken or overlapping episode range.`);
    const validIdeaIds = [...new Set((arc.ideaIds ?? []).filter((id) => selectedIdeaIds.includes(id)))];
    if (!validIdeaIds.length) warnings.push(`Arc ${index + 1} does not yet advance a selected Story beat.`);
    const status: "completed" | "current" | "planned" = arc.endEpisode < nextEpisode ? "completed" : arc.startEpisode < nextEpisode ? "current" : "planned";
    expected = arc.endEpisode + 1;
    return { ...arc, id: approvedId, order: index + 1, status, ideaIds: validIdeaIds, contractVersion: 1, artifactVersion: arc.artifactVersion || 1 };
  });
  const normalizedEnding = arcs.at(-1)?.endEpisode ?? result.endingEpisode;
  if (normalizedEnding < 20 || normalizedEnding > 60) blockingFindings.push("The proposed season length is outside the supported planning range.");
  if (expected - 1 !== normalizedEnding) blockingFindings.push("Arc ranges must reach the ending without gaps.");
  if (result.endingEpisode !== normalizedEnding) warnings.push("The ending episode was aligned to the final approved movement.");
  if (!arcs.at(-1)?.isClimaxClosure) warnings.push("The final arc should more clearly combine climax and closure.");
  if (!arcs.some((arc) => arc.status === "current" || arc.status === "planned")) blockingFindings.push(`The plan must continue after locked Episode ${nextEpisode - 1}.`);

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
  return { result: { ...result, endingEpisode: normalizedEnding, selectedIdeaIds, arcs, threadPlan, characterThreads }, warnings: [...new Set(warnings)], blockingFindings: [...new Set(blockingFindings)] };
}

export async function planSeasonArcs(input: {
  source: SeasonPlanSourcePacket;
  storyState: SeasonStoryState;
  spine: SeasonSpineMovement[];
  ideas: SeasonStoryIdea[];
  selectedIdeaIds?: string[];
  guidance: string;
  model: SeasonPlanGemini;
  repair?: { invalidPlan: SeasonArcPlanResult; findings: string[] };
}): Promise<{ result: SeasonArcPlanResult; warnings: string[]; blockingFindings: string[] }> {
  const startEpisode = Math.max(2, (input.source.latestPlottedEpisode ?? 1) + 1);
  const generated = await call<SeasonArcPlanResult>(input.model.model, input.repair ? SEASON_ARC_REPAIR_PROMPT : SEASON_ARC_PLANNER_PROMPT, {
    storyState: input.storyState,
    approvedProvisionalSpine: input.spine,
    storyBeats: input.ideas,
    writerSelectedIdeaIds: input.selectedIdeaIds ?? [],
    writerGuidance: input.guidance,
    requiredStartEpisode: startEpisode,
    lockedThroughEpisode: startEpisode - 1,
    targetEndingRange: [32, 35],
    episodeCountRule: "This is a creative target, not a hard limit. Choose the ending the approved story needs.",
    invalidPlan: input.repair?.invalidPlan,
    validationFindings: input.repair?.findings,
  }, arcPlanOutput);
  // Writer-approved selections are application state, not model-authored output.
  const result = input.selectedIdeaIds?.length ? { ...generated, selectedIdeaIds: [...new Set(input.selectedIdeaIds)] } : generated;
  const validated = validateArcPlan({ result, nextEpisode: startEpisode, ideaIds: new Set(input.ideas.map((idea) => idea.id)), spine: input.spine.length ? input.spine : undefined });
  return validated;
}

export async function critiqueSeasonArcs(input: { result: SeasonArcPlanResult; storyState: SeasonStoryState; model: SeasonPlanGemini }): Promise<SeasonArcCritique> {
  return call(input.model.model, SEASON_ARC_CRITIC_PROMPT, { storyState: input.storyState, arcPlan: input.result }, arcCritiqueOutput);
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
  characterThreads?: SeasonCharacterThread[];
  revisionInstruction?: string;
  requestedEpisodeNumbers?: number[];
}): Promise<{ episodes: SeasonEpisodePlot[]; missingEpisodeNumbers: number[] }> {
  const result = await call<{ episodes: SeasonEpisodePlot[] }>(input.model.model, SEASON_EPISODE_WRITER_PROMPT, {
    compactCanon: input.storyState,
    selectedIdeas: input.ideas.filter((idea) => idea.preference === "up"),
    assignedArcs: input.arcs,
    completeArcMap: input.allArcs,
    bindingWriterGuidance: input.guidance,
    immutableHistoryEnding: input.source.latestPlottedEpisode ?? 1,
    existingEpisodePlan: input.existingEpisodes ?? [],
    characterThreads: input.characterThreads ?? [],
    revisionInstruction: input.revisionInstruction ?? "",
    requestedEpisodeNumbers: input.requestedEpisodeNumbers ?? [],
  }, episodesOutput);
  const expected = input.requestedEpisodeNumbers?.length ? [...new Set(input.requestedEpisodeNumbers)].sort((a, b) => a - b) : input.arcs.flatMap((arc) => Array.from({ length: arc.endEpisode - arc.startEpisode + 1 }, (_, index) => arc.startEpisode + index));
  const byNumber = new Map(result.episodes.map((episode) => [episode.number, episode]));
  const arcById = new Map(input.allArcs.map((arc) => [arc.id, arc]));
  const assignedArcByEpisode = new Map(input.arcs.flatMap((arc) => Array.from(
    { length: arc.endEpisode - arc.startEpisode + 1 },
    (_, index) => [arc.startEpisode + index, arc.id] as const
  )));
  const validIdeaIds = new Set(input.ideas.map((idea) => idea.id));
  const episodes = expected.flatMap((number) => {
    const episode = byNumber.get(number);
    const assignedArcId = assignedArcByEpisode.get(number);
    if (!episode || !assignedArcId || episode.arcId !== assignedArcId) return [];
    const assignedArcIdeaIds = new Set(arcById.get(episode.arcId)?.ideaIds ?? []);
    return [{ ...episode, ideaIds: episode.ideaIds.filter((id) => validIdeaIds.has(id) && assignedArcIdeaIds.has(id)), arcContractVersion: arcById.get(episode.arcId)?.contractVersion ?? 1, artifactVersion: episode.artifactVersion || 1 }];
  });
  const completed = new Set(episodes.map((episode) => episode.number));
  return { episodes, missingEpisodeNumbers: expected.filter((number) => !completed.has(number)) };
}

export async function reviewSeasonPlan(input: {
  storyState: SeasonStoryState;
  ideas: SeasonStoryIdea[];
  arcs: SeasonArc[];
  characterThreads?: SeasonCharacterThread[];
  episodes: SeasonEpisodePlot[];
  model: SeasonPlanGemini;
  kind: "continuity" | "creative";
}): Promise<SeasonReviewResult> {
  return call(
    input.model.model,
    input.kind === "continuity" ? SEASON_CONTINUITY_REVIEW_PROMPT : SEASON_CREATIVE_REVIEW_PROMPT,
    { storyState: input.storyState, ideas: input.ideas.filter((idea) => idea.preference === "up"), arcs: input.arcs, characterThreads: input.characterThreads ?? [], episodes: input.episodes },
    reviewOutput
  );
}
