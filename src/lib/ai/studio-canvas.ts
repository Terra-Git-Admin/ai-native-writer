import { jsonSchema } from "ai";
import type { StudioContextSourceSnapshot } from "@/lib/ai/studio-conversation";

export const STUDIO_CANVAS_SCHEMA_VERSION = 1 as const;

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

export interface StudioCanvasSourceRef {
  id: string;
  title: string;
  type: "document_tab" | "attachment";
}

export interface StudioCanvasV1 {
  schemaVersion: typeof STUDIO_CANVAS_SCHEMA_VERSION;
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

export interface StudioCanvasGeneration {
  kind: StudioCanvasKind;
  title: string;
  description: string;
  summary: string;
  stages: StudioCanvasStage[];
  lanes: StudioCanvasLane[];
  beats: StudioCanvasBeat[];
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

const identifier = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  pattern: "^[a-zA-Z0-9_-]+$",
} as const;
const shortLabel = { type: "string", minLength: 1, maxLength: 80 } as const;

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
    "beats",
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
    title: { type: "string", minLength: 1, maxLength: 100 },
    description: { type: "string", minLength: 1, maxLength: 240 },
    summary: { type: "string", minLength: 1, maxLength: 600 },
    stages: {
      type: "array",
      minItems: 2,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "order"],
        properties: {
          id: identifier,
          label: shortLabel,
          order: { type: "integer", minimum: 0, maximum: 20 },
        },
      },
    },
    lanes: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "order"],
        properties: {
          id: identifier,
          label: shortLabel,
          order: { type: "integer", minimum: 0, maximum: 40 },
        },
      },
    },
    beats: {
      type: "array",
      minItems: 2,
      maxItems: 40,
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
          body: { type: "string", maxLength: 320 },
          sourceIds: {
            type: "array",
            minItems: 1,
            maxItems: 8,
            uniqueItems: true,
            items: identifier,
          },
          grounding: { type: "string", enum: ["source", "inference"] },
          order: { type: "integer", minimum: 0, maximum: 100 },
        },
      },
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

export function validateStudioCanvasGeneration(
  input: StudioCanvasGeneration,
  options: {
    sourceFingerprint: string;
    sources: StudioContextSourceSnapshot[];
  },
): StudioCanvasV1 {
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
  const stageIds = uniqueIds(stages, "Stages");
  const laneIds = uniqueIds(lanes, "Lanes");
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
      };
    })
    .sort(
      (left, right) =>
        left.order - right.order || left.label.localeCompare(right.label),
    );
  uniqueIds(beats, "Beats");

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
    beats,
    sources: options.sources.map((source) => ({
      id: source.id,
      title: source.title,
      type: source.type,
    })),
  };
}

export function getCanvasBeatContext(
  canvasMessageId: string,
  canvas: StudioCanvasV1,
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
