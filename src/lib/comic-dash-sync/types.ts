export type SyncCategory = "predefined_episode" | "character" | "location";
export type SyncDecision = "pending" | "approved" | "rejected";

export interface WriterSourceRef {
  writerSectionUid: string | null;
  writerItemNumber: number | null;
  writerItemNameAtImport: string;
  writerBaselineHash: string;
  importBatchId: string;
  importedAt: string;
}

export interface ComicDashWritingBlock {
  sourceBlockId: string;
  sourceSequenceId?: string | null;
  sourceShotId?: string | null;
  order: number;
  type: "scene_heading" | "action" | "dialogue" | "voice_over" | "narration" | "transition" | "note";
  text: string;
  speakerKey: string | null;
  speakerName: string | null;
  delivery: {
    parenthetical: string;
    tag: string;
  } | null;
}

/**
 * Immutable context describing how Comic Dash derived its first editable
 * writing surface from Writer. Writer compares this generated baseline with
 * the current Comic Dash blocks so portal formatting and automatic prompt
 * transformations are not mistaken for writer-authored edits.
 */
export interface ComicDashDerivationContext {
  pipelineKey: string;
  promptTemplateKey: string;
  promptVersion: string;
  transformationGoal: string;
  generatedAt: string;
  sourceContext: {
    writerEpisodeText: string;
    characterCanon: string[];
    locationCanon: string[];
    additionalInstructions: string[];
  };
  generatedBaselineWritingBlocks: ComicDashWritingBlock[];
}

export interface ComicDashEpisode {
  sourceEpisodeId: string;
  order: number;
  episodeNumber: number;
  title: string;
  description: string;
  cliffhanger: string;
  writingBlocks: ComicDashWritingBlock[];
  derivationContext: ComicDashDerivationContext | null;
  baseline?: Record<string, unknown> | null;
  writerSourceRef: WriterSourceRef | null;
  currentContentHash: string;
}

export interface ComicDashCharacter {
  sourceCharacterId: string;
  order: number;
  canonical: {
    name: string;
    displayName: string;
    role: string;
    gender: string;
    description: string;
  };
  designReference: Record<string, unknown> | null;
  writerSourceRef: WriterSourceRef | null;
  currentContentHash: string;
}

export interface ComicDashLocation {
  sourceLocationId: string;
  order: number;
  canonical: {
    name: string;
    description: string;
    aliases: string[];
    tags: string[];
  };
  designReference: Record<string, unknown> | null;
  writerSourceRef: WriterSourceRef | null;
  currentContentHash: string;
}

export interface ComicDashTombstone {
  entityType: "predefined_episode" | "character" | "location";
  sourceEntityId: string;
  writerSectionUid: string | null;
  writerItemNumber?: number | null;
  writerItemNameAtImport?: string;
  writerBaselineHash: string;
  deletedAt: string;
}

export interface ComicDashSyncPackage {
  schema: "comic_dash.writer_sync";
  version: 1;
  sync: {
    id: string;
    createdAt: string;
    expiresAt: string;
    packageHash: string;
  };
  source: {
    scriptId: string;
    revision: string;
    updatedAt: string;
  };
  target: { writerDocumentId: string };
  content: {
    predefinedEpisodes: ComicDashEpisode[];
    characters: ComicDashCharacter[];
    locations: ComicDashLocation[];
  };
  tombstones: ComicDashTombstone[];
  warnings: Array<{
    code: string;
    entityType?: SyncCategory;
    sourceEntityId?: string;
    message: string;
  }>;
}

