import type { ComicDashSyncPackage } from "./types";
import { syncHash } from "./canonical-json";

const HASH_RE = /^[a-f0-9]{64}$/;

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string.`);
  return value;
}

function date(value: unknown, label: string): Date {
  const parsed = new Date(text(value, label));
  if (Number.isNaN(parsed.getTime())) throw new Error(`${label} must be a valid timestamp.`);
  return parsed;
}

export function validateComicDashSyncPackage(value: unknown): ComicDashSyncPackage {
  const root = object(value, "package");
  if (root.schema !== "comic_dash.writer_sync" || root.version !== 1) {
    throw new Error("Unsupported Comic Dash sync package.");
  }
  const sync = object(root.sync, "sync");
  const source = object(root.source, "source");
  const target = object(root.target, "target");
  const content = object(root.content, "content");
  const arrays = ["predefinedEpisodes", "characters", "locations"] as const;
  for (const key of arrays) {
    if (!Array.isArray(content[key])) throw new Error(`content.${key} must be an array.`);
  }
  for (const [index, value] of (content.predefinedEpisodes as unknown[]).entries()) {
    const episode = object(value, `content.predefinedEpisodes[${index}]`);
    if (!Array.isArray(episode.writingBlocks)) throw new Error(`content.predefinedEpisodes[${index}].writingBlocks must be an array.`);
    const derivation = object(episode.derivationContext, `content.predefinedEpisodes[${index}].derivationContext`);
    const sourceContext = object(derivation.sourceContext, `content.predefinedEpisodes[${index}].derivationContext.sourceContext`);
    for (const [required, label] of [
      [derivation.pipelineKey, "pipelineKey"],
      [derivation.promptTemplateKey, "promptTemplateKey"],
      [derivation.promptVersion, "promptVersion"],
      [derivation.transformationGoal, "transformationGoal"],
      [sourceContext.writerEpisodeText, "sourceContext.writerEpisodeText"],
    ] as const) {
      if (!text(required, `derivationContext.${label}`).trim()) throw new Error(`derivationContext.${label} cannot be empty.`);
    }
    date(derivation.generatedAt, `content.predefinedEpisodes[${index}].derivationContext.generatedAt`);
    if (!Array.isArray(derivation.generatedBaselineWritingBlocks)) {
      throw new Error(`content.predefinedEpisodes[${index}].derivationContext.generatedBaselineWritingBlocks must be an array.`);
    }
    if (!Array.isArray(sourceContext.characterCanon) || !Array.isArray(sourceContext.locationCanon) || !Array.isArray(sourceContext.additionalInstructions)) {
      throw new Error(`content.predefinedEpisodes[${index}].derivationContext source lists must be arrays.`);
    }
  }
  if (!Array.isArray(root.tombstones) || !Array.isArray(root.warnings)) {
    throw new Error("tombstones and warnings must be arrays.");
  }
  for (const [valueToCheck, label] of [
    [sync.id, "sync.id"],
    [source.scriptId, "source.scriptId"],
    [source.revision, "source.revision"],
    [target.writerDocumentId, "target.writerDocumentId"],
  ] as const) {
    if (!text(valueToCheck, label).trim()) throw new Error(`${label} cannot be empty.`);
  }
  date(sync.createdAt, "sync.createdAt");
  date(sync.expiresAt, "sync.expiresAt");
  date(source.updatedAt, "source.updatedAt");
  if (!HASH_RE.test(text(sync.packageHash, "sync.packageHash"))) {
    throw new Error("sync.packageHash must be a lowercase SHA-256 hash.");
  }
  const typed = value as ComicDashSyncPackage;
  const { packageHash, ...syncWithoutHash } = typed.sync;
  if (syncHash({ ...typed, sync: syncWithoutHash }) !== packageHash) {
    throw new Error("Comic Dash sync package hash does not match its content.");
  }
  return typed;
}

