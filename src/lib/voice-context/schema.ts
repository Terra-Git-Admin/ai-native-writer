import { jsonSchema, Output } from "ai";
import type { VoiceTranscriptAnalysis } from "./contracts";

const evidenceIds = {
  type: "array" as const,
  minItems: 1,
  items: { type: "string" as const, minLength: 1 },
};

export const VOICE_CONTEXT_ANALYZER_JSON_SCHEMA = {
  type: "object" as const,
  additionalProperties: false,
  required: [
    "summary",
    "findings",
    "memoryProposal",
    "changes",
    "normalizedReferences",
    "outOfContext",
    "ambiguities",
  ],
  properties: {
    summary: { type: "string" as const, minLength: 1 },
    findings: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        required: ["kind", "statement", "evidenceSegmentIds"],
        properties: {
          kind: {
            type: "string" as const,
            enum: ["fact", "instruction", "correction", "constraint", "alternative", "open_question"],
          },
          statement: { type: "string" as const, minLength: 1 },
          evidenceSegmentIds: evidenceIds,
        },
      },
    },
    memoryProposal: {
      type: "object" as const,
      additionalProperties: false,
      required: ["updatedMacroMemory", "confirmedLogEntry", "evidenceSegmentIds"],
      properties: {
        updatedMacroMemory: { type: "string" as const },
        confirmedLogEntry: { type: "string" as const },
        evidenceSegmentIds: evidenceIds,
      },
    },
    changes: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        required: ["disposition", "targetRef", "operation", "title", "proposedTaggedText", "rationale", "evidenceSegmentIds"],
        properties: {
          disposition: { type: "string" as const, enum: ["ready", "needs_target"] },
          targetRef: {
            anyOf: [
              { type: "string" as const, minLength: 1 },
              { type: "null" as const },
            ],
          },
          operation: { type: "string" as const, enum: ["append", "replace"] },
          title: { type: "string" as const, minLength: 1 },
          proposedTaggedText: { type: "string" as const },
          rationale: { type: "string" as const, minLength: 1 },
          evidenceSegmentIds: evidenceIds,
        },
      },
    },
    normalizedReferences: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        required: ["spokenForm", "normalizedForm", "reason", "evidenceSegmentIds"],
        properties: {
          spokenForm: { type: "string" as const, minLength: 1 },
          normalizedForm: { type: "string" as const, minLength: 1 },
          reason: { type: "string" as const, minLength: 1 },
          evidenceSegmentIds: evidenceIds,
        },
      },
    },
    outOfContext: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        required: ["statement", "suggestedContext", "evidenceSegmentIds"],
        properties: {
          statement: { type: "string" as const, minLength: 1 },
          suggestedContext: { type: "string" as const, enum: ["story_context", "plots", "predefined"] },
          evidenceSegmentIds: evidenceIds,
        },
      },
    },
    ambiguities: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        required: ["question", "whyItMatters", "evidenceSegmentIds"],
        properties: {
          question: { type: "string" as const, minLength: 1 },
          whyItMatters: { type: "string" as const, minLength: 1 },
          evidenceSegmentIds: evidenceIds,
        },
      },
    },
  },
};

export const VOICE_CONTEXT_ANALYZER_OUTPUT = Output.object({
  name: "voice_context_analysis",
  description: "Evidence-grounded interpretation of a Writer voice thought dump.",
  schema: jsonSchema<VoiceTranscriptAnalysis>(VOICE_CONTEXT_ANALYZER_JSON_SCHEMA),
});
