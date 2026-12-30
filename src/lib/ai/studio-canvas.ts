import { jsonSchema } from "ai";
import type { StudioContextSourceSnapshot } from "@/lib/ai/studio-conversation";

export const STUDIO_CANVAS_SCHEMA_VERSION = 3 as const;

export type StudioCanvasKind =
  | "story_flow"
  | "character_threads"
  | "episode_progression"
  | "cause_effect"
  | "custom";

export type StudioCanvasRelation =
  | "because"
  | "therefore"
  | "but_then"
  | "meanwhile"
  | "result"
  | "missing_beat";

export const STUDIO_CANVAS_THREAD_TYPES = [
  "romance_intimacy",
  "investigation_mystery",
  "secret_deception",
  "betrayal_trust",
  "rivalry_power",
  "family_loyalty",
  "revenge_justice",
  "danger_survival",
  "ambition_duty",
  "identity_belonging",
  "sacrifice_moral_choice",
  "world_institutional_pressure",
] as const;

export type StudioCanvasThreadType =
  (typeof STUDIO_CANVAS_THREAD_TYPES)[number];

export const STUDIO_CANVAS_MOVEMENTS = [
  "advance",
  "complicate",
  "reverse",
  "reveal",
  "setup",
  "payoff",
] as const;

export type StudioCanvasMovement = (typeof STUDIO_CANVAS_MOVEMENTS)[number];

export const STUDIO_CANVAS_LINK_TYPES = [
  "causes",
  "motivates",
  "complicates",
  "setup_payoff",
] as const;

export type StudioCanvasLinkType =
  (typeof STUDIO_CANVAS_LINK_TYPES)[number];

export interface StudioCanvasStage {
  id: string;
  label: string;
  order: number;
}

export interface StudioCanvasLane {
  id: string;
  label: string;
  order: number;
}

export interface StudioCanvasCharacter {
  id: string;
  label: string;
  order: number;
}

export interface StudioCanvasBeat {
  id: string;
  laneId: string;
  stageId: string;
  relation: StudioCanvasRelation;
  label: string;
  body: string;
  sourceIds: string[];
  grounding: "source" | "inference";
  order: number;
}

export interface StudioCanvasThreadMovement {
  threadType: StudioCanvasThreadType;
  movement: StudioCanvasMovement;
}

export interface StudioCanvasBeatV2 extends StudioCanvasBeat {
  characterIds: string[];
  threadMovements: StudioCanvasThreadMovement[];
}

export interface StudioCanvasBeatV3 extends StudioCanvasBeatV2 {
  driverCharacterId: string | null;
  primaryThreadType: StudioCanvasThreadType;
}

export interface StudioCanvasLink {
  id: string;
  type: StudioCanvasLinkType;
  fromBeatId: string;
  toBeatId: string;
  threadType: StudioCanvasThreadType | null;
  sourceIds: string[];
  grounding: "source" | "inference";
}

export interface StudioCanvasSourceRef {
  id: string;
  title: string;
  type: "document_tab" | "attachment";
  sourceKind?: string;
  contentVersion?: string;
}

export interface StudioCanvasV1 {
  schemaVersion: 1;
  kind: StudioCanvasKind;
  title: string;
  description: string;
  summary: string;
  sourceFingerprint: string;
  stages: StudioCanvasStage[];
  lanes: StudioCanvasLane[];
  beats: StudioCanvasBeat[];
  sources: StudioCanvasSourceRef[];
}

export interface StudioCanvasV2 {
  schemaVersion: 2;
  kind: StudioCanvasKind;
  title: string;
  description: string;
  summary: string;
  sourceFingerprint: string;
  stages: StudioCanvasStage[];
  lanes: StudioCanvasLane[];
  characters: StudioCanvasCharacter[];
  beats: StudioCanvasBeatV2[];
  links: StudioCanvasLink[];
  sources: StudioCanvasSourceRef[];
}

export interface StudioCanvasV3 {
  schemaVersion: typeof STUDIO_CANVAS_SCHEMA_VERSION;
  kind: StudioCanvasKind;
  title: string;
  description: string;
  summary: string;
  sourceFingerprint: string;
  stages: StudioCanvasStage[];
  lanes: StudioCanvasLane[];
  characters: StudioCanvasCharacter[];
  beats: StudioCanvasBeatV3[];
  links: StudioCanvasLink[];
  spineBeatIds: string[];
  sources: StudioCanvasSourceRef[];
}

export type StudioCanvasStructured = StudioCanvasV2 | StudioCanvasV3;
export type StudioCanvas = StudioCanvasV1 | StudioCanvasStructured;

export interface StudioCanvasGeneration {
  kind: StudioCanvasKind;
  title: string;
  description: string;
  summary: string;
  stages: StudioCanvasStage[];
  lanes: StudioCanvasLane[];
  characters: StudioCanvasCharacter[];
  beats: StudioCanvasBeatV3[];
  links: StudioCanvasLink[];
  spineBeatIds: string[];
}

export interface SelectedCanvasBeatContext {
  canvasMessageId: string;
  beatId: string;
  label: string;
  body: string;
  relation: StudioCanvasRelation;
  laneLabel: string;
  stageLabel: string;
  sourceRefs: StudioCanvasSourceRef[];
  causes: Array<{ id: string; label: string; relation: string }>;
  effects: Array<{ id: string; label: string; relation: string }>;
  setupPayoffs: Array<{ id: string; label: string; direction: "setup" | "payoff" }>;
  diagnostics: StudioCanvasDiagnostic[];
}

export type StudioCanvasDiagnostic =
  | "causal_gap"
  | "open_setup"
  | "unprepared_payoff";

export interface StudioCanvasFilters {
  characterIds: string[];
  threadTypes: StudioCanvasThreadType[];
  diagnostic: StudioCanvasDiagnostic | null;
}

const CANVAS_KINDS = new Set<StudioCanvasKind>([
  "story_flow",
  "character_threads",
  "episode_progression",
  "cause_effect",
  "custom",
]);
const CANVAS_RELATIONS = new Set<StudioCanvasRelation>([
  "because",
  "therefore",
  "but_then",
  "meanwhile",
  "result",
  "missing_beat",
]);
const CANVAS_THREAD_TYPES = new Set<StudioCanvasThreadType>(
  STUDIO_CANVAS_THREAD_TYPES,
);
const CANVAS_MOVEMENTS = new Set<StudioCanvasMovement>(
  STUDIO_CANVAS_MOVEMENTS,
);
const CANVAS_LINK_TYPES = new Set<StudioCanvasLinkType>(
  STUDIO_CANVAS_LINK_TYPES,
);

const identifier = {
  type: "string",
} as const;
const shortLabel = { type: "string" } as const;

export const studioCanvasGenerationSchema = jsonSchema<StudioCanvasGeneration>({
  type: "object",
  additionalProperties: false,
  required: [
    "kind",
    "title",
    "description",
    "summary",
    "stages",
    "lanes",
    "characters",
    "beats",
    "links",
    "spineBeatIds",
  ],
  properties: {
    kind: {
      type: "string",
      enum: [
        "story_flow",
        "character_threads",
        "episode_progression",
        "cause_effect",
        "custom",
      ],
    },
    title: { type: "string" },
    description: { type: "string" },
    summary: { type: "string" },
    stages: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "order"],
        properties: {
          id: identifier,
          label: shortLabel,
          order: { type: "integer" },
        },
      },
    },
    lanes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "order"],
        properties: {
          id: identifier,
          label: shortLabel,
          order: { type: "integer" },
        },
      },
    },
    characters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "order"],
        properties: {
          id: identifier,
          label: shortLabel,
          order: { type: "integer" },
        },
      },
    },
    beats: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "laneId",
          "stageId",
          "relation",
          "label",
          "body",
          "sourceIds",
          "grounding",
          "order",
          "characterIds",
          "threadMovements",
          "driverCharacterId",
          "primaryThreadType",
        ],
        properties: {
          id: identifier,
          laneId: identifier,
          stageId: identifier,
          relation: {
            type: "string",
            enum: [
              "because",
              "therefore",
              "but_then",
              "meanwhile",
              "result",
              "missing_beat",
            ],
          },
          label: shortLabel,
          body: { type: "string" },
          sourceIds: {
            type: "array",
            items: identifier,
          },
          grounding: { type: "string", enum: ["source", "inference"] },
          order: { type: "integer" },
          characterIds: {
            type: "array",
            items: identifier,
          },
          threadMovements: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["threadType", "movement"],
              properties: {
                threadType: {
                  type: "string",
                  enum: [...STUDIO_CANVAS_THREAD_TYPES],
                },
                movement: {
                  type: "string",
                  enum: [...STUDIO_CANVAS_MOVEMENTS],
                },
              },
            },
          },
          driverCharacterId: {
            anyOf: [identifier, { type: "null" }],
          },
          primaryThreadType: {
            type: "string",
            enum: [...STUDIO_CANVAS_THREAD_TYPES],
          },
        },
      },
    },
    links: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "type",
          "fromBeatId",
          "toBeatId",
          "threadType",
          "sourceIds",
          "grounding",
        ],
        properties: {
          id: identifier,
          type: { type: "string", enum: [...STUDIO_CANVAS_LINK_TYPES] },
          fromBeatId: identifier,
          toBeatId: identifier,
          threadType: {
            anyOf: [
              { type: "string", enum: [...STUDIO_CANVAS_THREAD_TYPES] },
              { type: "null" },
            ],
          },
          sourceIds: {
            type: "array",
            items: identifier,
          },
          grounding: { type: "string", enum: ["source", "inference"] },
        },
      },
    },
    spineBeatIds: {
      type: "array",
      items: identifier,
    },
  },
});

function trimmed(
  value: unknown,
  name: string,
  max: number,
  allowEmpty = false,
): string {
  if (typeof value !== "string") throw new Error(`${name} must be text.`);
  const result = value.trim();
  if (!allowEmpty && !result) throw new Error(`${name} cannot be empty.`);
  if (result.length > max)
    throw new Error(`${name} exceeds ${max} characters.`);
  return result;
}

function uniqueIds(items: Array<{ id: string }>, name: string) {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id))
      throw new Error(`${name} contains duplicate id ${item.id}.`);
    ids.add(item.id);
  }
  return ids;
}

export function removeInconsistentSetupPayoffLinks(
  input: StudioCanvasGeneration,
): StudioCanvasGeneration {
  const beats = new Map(input.beats.map((beat) => [beat.id, beat]));
  const links = input.links.filter((link) => {
    if (link.type !== "setup_payoff" || !link.threadType) return true;
    const fromBeat = beats.get(link.fromBeatId);
    const toBeat = beats.get(link.toBeatId);
    // Leave missing beat references to the validator. Only remove semantic mismatches.
    if (!fromBeat || !toBeat) return true;
    return (
      fromBeat.threadMovements.some(
        (movement) =>
          movement.threadType === link.threadType && movement.movement === "setup",
      ) &&
      toBeat.threadMovements.some(
        (movement) =>
          movement.threadType === link.threadType && movement.movement === "payoff",
      )
    );
  });
  return links.length === input.links.length ? input : { ...input, links };
}

export function validateStudioCanvasGeneration(
  input: StudioCanvasGeneration,
  options: {
    sourceFingerprint: string;
    sources: StudioContextSourceSnapshot[];
  },
): StudioCanvasV3 {
  if (!CANVAS_KINDS.has(input.kind)) throw new Error("Canvas kind is invalid.");
  if (!options.sources.length)
    throw new Error("Canvas requires at least one selected context source.");
  if (
    !Array.isArray(input.stages) ||
    input.stages.length < 2 ||
    input.stages.length > 12
  )
    throw new Error("Canvas must contain 2 to 12 stages.");
  if (
    !Array.isArray(input.lanes) ||
    input.lanes.length < 1 ||
    input.lanes.length > 12
  )
    throw new Error("Canvas must contain 1 to 12 lanes.");
  if (!Array.isArray(input.characters) || input.characters.length > 24)
    throw new Error("Canvas must contain no more than 24 characters.");
  if (
    !Array.isArray(input.beats) ||
    input.beats.length < 2 ||
    input.beats.length > 40
  )
    throw new Error("Canvas must contain 2 to 40 beats.");

  const stages = input.stages
    .map((stage) => ({
      id: trimmed(stage.id, "Stage id", 64),
      label: trimmed(stage.label, "Stage label", 80),
      order: Number.isInteger(stage.order) ? stage.order : 0,
    }))
    .sort(
      (left, right) =>
        left.order - right.order || left.label.localeCompare(right.label),
    );
  const lanes = input.lanes
    .map((lane) => ({
      id: trimmed(lane.id, "Lane id", 64),
      label: trimmed(lane.label, "Lane label", 80),
      order: Number.isInteger(lane.order) ? lane.order : 0,
    }))
    .sort(
      (left, right) =>
        left.order - right.order || left.label.localeCompare(right.label),
    );
  const characters = input.characters
    .map((character) => ({
      id: trimmed(character.id, "Character id", 64),
      label: trimmed(character.label, "Character label", 80),
      order: Number.isInteger(character.order) ? character.order : 0,
    }))
    .sort(
      (left, right) =>
        left.order - right.order || left.label.localeCompare(right.label),
    );
  const stageIds = uniqueIds(stages, "Stages");
  const laneIds = uniqueIds(lanes, "Lanes");
  const characterIds = uniqueIds(characters, "Characters");
  const allowedSources = new Map(
    options.sources.map((source) => [source.id, source]),
  );

  const beats = input.beats
    .map((beat) => {
      const id = trimmed(beat.id, "Beat id", 64);
      const laneId = trimmed(beat.laneId, `Beat ${id} lane`, 64);
      const stageId = trimmed(beat.stageId, `Beat ${id} stage`, 64);
      if (!laneIds.has(laneId))
        throw new Error(`Beat ${id} references unknown lane ${laneId}.`);
      if (!stageIds.has(stageId))
        throw new Error(`Beat ${id} references unknown stage ${stageId}.`);
      if (!CANVAS_RELATIONS.has(beat.relation))
        throw new Error(`Beat ${id} has an invalid relation.`);
      if (beat.grounding !== "source" && beat.grounding !== "inference")
        throw new Error(`Beat ${id} has invalid grounding.`);
      if (!Array.isArray(beat.sourceIds) || !beat.sourceIds.length)
        throw new Error(`Beat ${id} has no source.`);
      const sourceIds = [
        ...new Set(
          beat.sourceIds.map((sourceId) =>
            trimmed(sourceId, `Beat ${id} source`, 64),
          ),
        ),
      ];
      for (const sourceId of sourceIds) {
        if (!allowedSources.has(sourceId))
          throw new Error(
            `Beat ${id} references unselected source ${sourceId}.`,
          );
      }
      if (beat.relation === "missing_beat" && beat.grounding !== "inference") {
        throw new Error(`Missing beat ${id} must be labeled as an inference.`);
      }
      if (!Array.isArray(beat.characterIds) || beat.characterIds.length > 8)
        throw new Error(`Beat ${id} has invalid characters.`);
      const beatCharacterIds = [
        ...new Set(
          beat.characterIds.map((characterId) =>
            trimmed(characterId, `Beat ${id} character`, 64),
          ),
        ),
      ];
      for (const characterId of beatCharacterIds) {
        if (!characterIds.has(characterId))
          throw new Error(
            `Beat ${id} references unknown character ${characterId}.`,
          );
      }
      if (
        !Array.isArray(beat.threadMovements) ||
        beat.threadMovements.length < 1 ||
        beat.threadMovements.length > 2
      )
        throw new Error(`Beat ${id} must move 1 or 2 story threads.`);
      const seenThreads = new Set<StudioCanvasThreadType>();
      const threadMovements = beat.threadMovements.map((movement) => {
        if (!CANVAS_THREAD_TYPES.has(movement.threadType))
          throw new Error(`Beat ${id} has an invalid story thread.`);
        if (!CANVAS_MOVEMENTS.has(movement.movement))
          throw new Error(`Beat ${id} has an invalid thread movement.`);
        if (seenThreads.has(movement.threadType))
          throw new Error(`Beat ${id} repeats a story thread.`);
        seenThreads.add(movement.threadType);
        return {
          threadType: movement.threadType,
          movement: movement.movement,
        };
      });
      const driverCharacterId = beat.driverCharacterId === null
        ? null
        : trimmed(beat.driverCharacterId, `Beat ${id} driver`, 64);
      if (driverCharacterId && !beatCharacterIds.includes(driverCharacterId))
        throw new Error(`Beat ${id} driver must materially participate.`);
      if (!CANVAS_THREAD_TYPES.has(beat.primaryThreadType))
        throw new Error(`Beat ${id} has an invalid primary story thread.`);
      if (!seenThreads.has(beat.primaryThreadType))
        throw new Error(`Beat ${id} primary story thread must materially move.`);
      return {
        id,
        laneId,
        stageId,
        relation: beat.relation,
        label: trimmed(beat.label, `Beat ${id} label`, 80),
        body: trimmed(beat.body, `Beat ${id} body`, 320, true),
        sourceIds,
        grounding: beat.grounding,
        order: Number.isInteger(beat.order) ? beat.order : 0,
        characterIds: beatCharacterIds,
        threadMovements,
        driverCharacterId,
        primaryThreadType: beat.primaryThreadType,
      };
    })
    .sort(
      (left, right) =>
        left.order - right.order || left.label.localeCompare(right.label),
    );
  uniqueIds(beats, "Beats");
  const beatIds = new Set(beats.map((beat) => beat.id));
  const beatPositions = new Map(
    beats.map((beat) => {
      const stageOrder =
        stages.find((stage) => stage.id === beat.stageId)?.order ?? 0;
      return [beat.id, stageOrder * 1_000 + beat.order] as const;
    }),
  );
  if (!Array.isArray(input.links) || input.links.length > 80)
    throw new Error("Canvas must contain no more than 80 links.");
  const links = input.links.map((link) => {
    const id = trimmed(link.id, "Link id", 64);
    const fromBeatId = trimmed(link.fromBeatId, `Link ${id} source beat`, 64);
    const toBeatId = trimmed(link.toBeatId, `Link ${id} target beat`, 64);
    if (!CANVAS_LINK_TYPES.has(link.type))
      throw new Error(`Link ${id} has an invalid type.`);
    if (!beatIds.has(fromBeatId) || !beatIds.has(toBeatId))
      throw new Error(`Link ${id} references an unknown beat.`);
    if (fromBeatId === toBeatId)
      throw new Error(`Link ${id} cannot reference the same beat twice.`);
    if ((beatPositions.get(fromBeatId) ?? 0) > (beatPositions.get(toBeatId) ?? 0))
      throw new Error(`Link ${id} cannot point backward in the story.`);
    if (link.grounding !== "source" && link.grounding !== "inference")
      throw new Error(`Link ${id} has invalid grounding.`);
    if (!Array.isArray(link.sourceIds) || !link.sourceIds.length)
      throw new Error(`Link ${id} has no source.`);
    const linkSourceIds = [
      ...new Set(
        link.sourceIds.map((sourceId) =>
          trimmed(sourceId, `Link ${id} source`, 64),
        ),
      ),
    ];
    for (const sourceId of linkSourceIds) {
      if (!allowedSources.has(sourceId))
        throw new Error(`Link ${id} references unselected source ${sourceId}.`);
    }
    if (
      link.threadType !== null &&
      !CANVAS_THREAD_TYPES.has(link.threadType)
    )
      throw new Error(`Link ${id} has an invalid story thread.`);
    if (link.type === "setup_payoff") {
      if (!link.threadType)
        throw new Error(`Setup-payoff link ${id} requires a story thread.`);
      const fromBeat = beats.find((beat) => beat.id === fromBeatId);
      const toBeat = beats.find((beat) => beat.id === toBeatId);
      if (
        !fromBeat?.threadMovements.some(
          (movement) =>
            movement.threadType === link.threadType &&
            movement.movement === "setup",
        )
      )
        throw new Error(`Setup-payoff link ${id} does not begin at a setup.`);
      if (
        !toBeat?.threadMovements.some(
          (movement) =>
            movement.threadType === link.threadType &&
            movement.movement === "payoff",
        )
      )
        throw new Error(`Setup-payoff link ${id} does not end at a payoff.`);
    } else if (link.threadType !== null) {
      throw new Error(`Causal link ${id} cannot set a story thread.`);
    }
    return {
      id,
      type: link.type,
      fromBeatId,
      toBeatId,
      threadType: link.threadType,
      sourceIds: linkSourceIds,
      grounding: link.grounding,
    };
  });
  uniqueIds(links, "Links");
  const linkKeys = new Set<string>();
  for (const link of links) {
    const key = `${link.type}:${link.fromBeatId}:${link.toBeatId}:${link.threadType ?? ""}`;
    if (linkKeys.has(key)) throw new Error(`Canvas contains duplicate link ${key}.`);
    linkKeys.add(key);
  }
  const causalLinks = links.filter((link) => link.type !== "setup_payoff");
  const outgoing = new Map<string, string[]>();
  for (const link of causalLinks) {
    outgoing.set(link.fromBeatId, [
      ...(outgoing.get(link.fromBeatId) ?? []),
      link.toBeatId,
    ]);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (beatId: string) => {
    if (visiting.has(beatId)) throw new Error("Canvas causal links form a cycle.");
    if (visited.has(beatId)) return;
    visiting.add(beatId);
    for (const nextId of outgoing.get(beatId) ?? []) visit(nextId);
    visiting.delete(beatId);
    visited.add(beatId);
  };
  for (const beat of beats) visit(beat.id);

  if (
    !Array.isArray(input.spineBeatIds) ||
    input.spineBeatIds.length < 2 ||
    input.spineBeatIds.length > 20
  )
    throw new Error("Canvas spine must contain 2 to 20 decisive beats.");
  const spineBeatIds = [
    ...new Set(
      input.spineBeatIds.map((beatId) =>
        trimmed(beatId, "Spine beat id", 64),
      ),
    ),
  ];
  if (spineBeatIds.length !== input.spineBeatIds.length)
    throw new Error("Canvas spine cannot repeat a beat.");
  for (const beatId of spineBeatIds) {
    if (!beatIds.has(beatId))
      throw new Error(`Canvas spine references unknown beat ${beatId}.`);
  }
  for (let index = 1; index < spineBeatIds.length; index += 1) {
    if (
      (beatPositions.get(spineBeatIds[index - 1]) ?? 0) >
      (beatPositions.get(spineBeatIds[index]) ?? 0)
    )
      throw new Error("Canvas spine must follow story order.");
  }

  return {
    schemaVersion: STUDIO_CANVAS_SCHEMA_VERSION,
    kind: input.kind,
    title: trimmed(input.title, "Canvas title", 100),
    description: trimmed(input.description, "Canvas description", 240),
    summary: trimmed(input.summary, "Canvas summary", 600),
    sourceFingerprint: trimmed(
      options.sourceFingerprint,
      "Source fingerprint",
      128,
    ),
    stages,
    lanes,
    characters,
    beats,
    links,
    spineBeatIds,
    sources: options.sources.map((source) => ({
      id: source.id,
      title: source.title,
      type: source.type,
      ...(source.sourceKind ? { sourceKind: source.sourceKind } : {}),
      contentVersion: source.contentVersion,
    })),
  };
}

export function getCanvasBeatContext(
  canvasMessageId: string,
  canvas: StudioCanvas,
  beatId: string,
): SelectedCanvasBeatContext | null {
  const beat = canvas.beats.find((candidate) => candidate.id === beatId);
  if (!beat) return null;
  const lane = canvas.lanes.find((candidate) => candidate.id === beat.laneId);
  const stage = canvas.stages.find(
    (candidate) => candidate.id === beat.stageId,
  );
  if (!lane || !stage) return null;
  const sources = new Map(canvas.sources.map((source) => [source.id, source]));
  const focus = isStudioCanvasStructured(canvas)
    ? getStudioCanvasFocus(canvas, beatId)
    : { causeIds: new Set<string>(), effectIds: new Set<string>() };
  const links = isStudioCanvasStructured(canvas) ? canvas.links : [];
  const beatById = new Map(canvas.beats.map((candidate) => [candidate.id, candidate]));
  return {
    canvasMessageId,
    beatId: beat.id,
    label: beat.label,
    body: beat.body,
    relation: beat.relation,
    laneLabel: lane.label,
    stageLabel: stage.label,
    sourceRefs: beat.sourceIds
      .map((sourceId) => sources.get(sourceId))
      .filter((source): source is StudioCanvasSourceRef => Boolean(source)),
    causes: [...focus.causeIds]
      .map((id) => beatById.get(id))
      .filter((candidate): candidate is StudioCanvasBeat => Boolean(candidate))
      .map((candidate) => ({
        id: candidate.id,
        label: candidate.label,
        relation:
          links.find(
            (link) =>
              link.fromBeatId === candidate.id && link.toBeatId === beatId,
          )?.type ?? "causes",
      })),
    effects: [...focus.effectIds]
      .map((id) => beatById.get(id))
      .filter((candidate): candidate is StudioCanvasBeat => Boolean(candidate))
      .map((candidate) => ({
        id: candidate.id,
        label: candidate.label,
        relation:
          links.find(
            (link) =>
              link.fromBeatId === beatId && link.toBeatId === candidate.id,
          )?.type ?? "causes",
      })),
    setupPayoffs: links
      .filter(
        (link) =>
          link.type === "setup_payoff" &&
          (link.fromBeatId === beatId || link.toBeatId === beatId),
      )
      .map((link) => {
        const direction = link.fromBeatId === beatId ? "payoff" : "setup";
        const candidate = beatById.get(
          direction === "payoff" ? link.toBeatId : link.fromBeatId,
        );
        return candidate
          ? { id: candidate.id, label: candidate.label, direction }
          : null;
      })
      .filter(
        (
          candidate,
        ): candidate is {
          id: string;
          label: string;
          direction: "setup" | "payoff";
        } => Boolean(candidate),
      ),
    diagnostics: isStudioCanvasStructured(canvas)
      ? diagnosticsForBeat(canvas, beatId)
      : [],
  };
}

export function isStudioCanvasV1(value: unknown): value is StudioCanvasV1 {
  if (!value || typeof value !== "object") return false;
  const canvas = value as Partial<StudioCanvasV1>;
  return (
    canvas.schemaVersion === 1 &&
    typeof canvas.title === "string" &&
    Array.isArray(canvas.stages) &&
    Array.isArray(canvas.lanes) &&
    Array.isArray(canvas.beats) &&
    Array.isArray(canvas.sources)
  );
}

export function isStudioCanvasV2(value: unknown): value is StudioCanvasV2 {
  if (!value || typeof value !== "object") return false;
  const canvas = value as Partial<StudioCanvasV2>;
  return (
    canvas.schemaVersion === 2 &&
    typeof canvas.title === "string" &&
    Array.isArray(canvas.stages) &&
    Array.isArray(canvas.lanes) &&
    Array.isArray(canvas.characters) &&
    Array.isArray(canvas.beats) &&
    Array.isArray(canvas.links) &&
    Array.isArray(canvas.sources)
  );
}

export function isStudioCanvasV3(value: unknown): value is StudioCanvasV3 {
  if (!value || typeof value !== "object") return false;
  const canvas = value as Partial<StudioCanvasV3>;
  return (
    canvas.schemaVersion === STUDIO_CANVAS_SCHEMA_VERSION &&
    typeof canvas.title === "string" &&
    Array.isArray(canvas.stages) &&
    Array.isArray(canvas.lanes) &&
    Array.isArray(canvas.characters) &&
    Array.isArray(canvas.beats) &&
    Array.isArray(canvas.links) &&
    Array.isArray(canvas.spineBeatIds) &&
    Array.isArray(canvas.sources)
  );
}

export function isStudioCanvasStructured(
  value: unknown,
): value is StudioCanvasStructured {
  return isStudioCanvasV2(value) || isStudioCanvasV3(value);
}

export function isStudioCanvas(value: unknown): value is StudioCanvas {
  return isStudioCanvasV1(value) || isStudioCanvasStructured(value);
}

export function getStudioCanvasDiagnostics(canvas: StudioCanvasStructured): Record<
  StudioCanvasDiagnostic,
  Set<string>
> {
  const result: Record<StudioCanvasDiagnostic, Set<string>> = {
    causal_gap: new Set(
      canvas.beats
        .filter((beat) => beat.relation === "missing_beat")
        .map((beat) => beat.id),
    ),
    open_setup: new Set(),
    unprepared_payoff: new Set(),
  };
  const setupLinks = canvas.links.filter((link) => link.type === "setup_payoff");
  for (const beat of canvas.beats) {
    for (const movement of beat.threadMovements) {
      if (
        movement.movement === "setup" &&
        !setupLinks.some(
          (link) =>
            link.fromBeatId === beat.id &&
            link.threadType === movement.threadType,
        )
      )
        result.open_setup.add(beat.id);
      if (
        movement.movement === "payoff" &&
        !setupLinks.some(
          (link) =>
            link.toBeatId === beat.id &&
            link.threadType === movement.threadType,
        )
      )
        result.unprepared_payoff.add(beat.id);
    }
  }
  return result;
}

export function diagnosticsForBeat(
  canvas: StudioCanvasStructured,
  beatId: string,
): StudioCanvasDiagnostic[] {
  const diagnostics = getStudioCanvasDiagnostics(canvas);
  return (Object.keys(diagnostics) as StudioCanvasDiagnostic[]).filter(
    (diagnostic) => diagnostics[diagnostic].has(beatId),
  );
}

export function getStudioCanvasFocus(canvas: StudioCanvasStructured, beatId: string) {
  const causalLinks = canvas.links.filter((link) => link.type !== "setup_payoff");
  const walk = (direction: "incoming" | "outgoing") => {
    const found = new Set<string>();
    const queue = [beatId];
    while (queue.length) {
      const current = queue.shift()!;
      for (const link of causalLinks) {
        const matches =
          direction === "incoming"
            ? link.toBeatId === current
            : link.fromBeatId === current;
        if (!matches) continue;
        const next =
          direction === "incoming" ? link.fromBeatId : link.toBeatId;
        if (next === beatId || found.has(next)) continue;
        found.add(next);
        queue.push(next);
      }
    }
    return found;
  };
  return {
    causeIds: walk("incoming"),
    effectIds: walk("outgoing"),
    setupPayoffIds: new Set(
      canvas.links
        .filter(
          (link) =>
            link.type === "setup_payoff" &&
            (link.fromBeatId === beatId || link.toBeatId === beatId),
        )
        .flatMap((link) => [link.fromBeatId, link.toBeatId])
        .filter((id) => id !== beatId),
    ),
  };
}

export function getStudioCanvasVisibleBeats(
  canvas: StudioCanvasStructured,
  filters: StudioCanvasFilters,
  selectedBeatId: string | null,
) {
  const diagnostics = getStudioCanvasDiagnostics(canvas);
  const matchingIds = new Set(
    canvas.beats
      .filter((beat) => {
        const characterMatch =
          !filters.characterIds.length ||
          filters.characterIds.some((id) => beat.characterIds.includes(id));
        const threadMatch =
          !filters.threadTypes.length ||
          filters.threadTypes.some((type) =>
            beat.threadMovements.some(
              (movement) => movement.threadType === type,
            ),
          );
        const diagnosticMatch =
          !filters.diagnostic ||
          diagnostics[filters.diagnostic].has(beat.id);
        return characterMatch && threadMatch && diagnosticMatch;
      })
      .map((beat) => beat.id),
  );
  const visibleIds = new Set(matchingIds);
  const contextIds = new Set<string>();
  if (selectedBeatId && matchingIds.has(selectedBeatId)) {
    const focus = getStudioCanvasFocus(canvas, selectedBeatId);
    for (const id of [
      ...focus.causeIds,
      ...focus.effectIds,
      ...focus.setupPayoffIds,
    ]) {
      visibleIds.add(id);
      if (!matchingIds.has(id)) contextIds.add(id);
    }
  }
  return { matchingIds, visibleIds, contextIds };
}

export function getStudioCanvasFrequency(
  canvas: StudioCanvasStructured,
  mode: "characters" | "threads",
) {
  if (mode === "characters") {
    return canvas.characters.map((character) => ({
      id: character.id,
      label: character.label,
      counts: canvas.stages.map(
        (stage) =>
          canvas.beats.filter(
            (beat) =>
              beat.stageId === stage.id &&
              beat.characterIds.includes(character.id),
          ).length,
      ),
    }));
  }
  return STUDIO_CANVAS_THREAD_TYPES.map((threadType) => ({
    id: threadType,
    label: threadType,
    counts: canvas.stages.map(
      (stage) =>
        canvas.beats.filter(
          (beat) =>
            beat.stageId === stage.id &&
            beat.threadMovements.some(
              (movement) => movement.threadType === threadType,
            ),
        ).length,
    ),
  })).filter((row) => row.counts.some(Boolean));
}
