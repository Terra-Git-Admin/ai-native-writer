export const VOICE_MACRO_CONTEXTS = ["story_context", "plots", "predefined"] as const;
export type VoiceMacroContext = (typeof VOICE_MACRO_CONTEXTS)[number];

export const VOICE_TARGET_KINDS = [
  "source_notes",
  "characters",
  "locations",
  "microdrama_plots",
  "episode_sketches",
  "predefined_episodes",
] as const;
export type VoiceTargetKind = (typeof VOICE_TARGET_KINDS)[number];

export const VOICE_FINDING_KINDS = [
  "fact",
  "instruction",
  "correction",
  "constraint",
  "alternative",
  "open_question",
] as const;
export type VoiceFindingKind = (typeof VOICE_FINDING_KINDS)[number];

export interface VoiceTranscriptSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface VoiceTargetCatalogItem {
  targetRef: string;
  kind: VoiceTargetKind;
  label: string;
  stableLocator: string;
  baselineHash: string;
  currentTaggedText?: string;
  containsCommentMarks?: boolean;
}

export interface VoiceContextAnalyzerInput {
  selectedContext: VoiceMacroContext;
  activeTab: {
    id: string;
    type: string;
    title: string;
  } | null;
  activeSelection?: {
    text: string;
    nearestHeading?: string;
  } | null;
  currentMacroMemory: string;
  currentLivingBrief: string;
  targetCatalog: VoiceTargetCatalogItem[];
  transcriptSegments: VoiceTranscriptSegment[];
}

export interface VoiceEvidenceFinding {
  kind: VoiceFindingKind;
  statement: string;
  evidenceSegmentIds: string[];
}

export interface VoiceMemoryProposal {
  updatedMacroMemory: string;
  confirmedLogEntry: string;
  evidenceSegmentIds: string[];
}

export interface VoiceChangeProposal {
  disposition: "ready" | "needs_target";
  targetRef: string | null;
  operation: "append" | "replace";
  title: string;
  proposedTaggedText: string;
  rationale: string;
  evidenceSegmentIds: string[];
}

export interface VoiceNormalizedReference {
  spokenForm: string;
  normalizedForm: string;
  reason: string;
  evidenceSegmentIds: string[];
}

export interface VoiceOutOfContextItem {
  statement: string;
  suggestedContext: VoiceMacroContext;
  evidenceSegmentIds: string[];
}

export interface VoiceAmbiguity {
  question: string;
  whyItMatters: string;
  evidenceSegmentIds: string[];
}

export interface VoiceTranscriptAnalysis {
  summary: string;
  findings: VoiceEvidenceFinding[];
  memoryProposal: VoiceMemoryProposal;
  changes: VoiceChangeProposal[];
  normalizedReferences: VoiceNormalizedReference[];
  outOfContext: VoiceOutOfContextItem[];
  ambiguities: VoiceAmbiguity[];
}
