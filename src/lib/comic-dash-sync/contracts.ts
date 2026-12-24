import type { ComicDashSyncPackage, ComicDashWritingBlock } from "./types";
import { syncHash } from "./canonical-json";

const HASH_RE = /^(?:sha256:)?[a-f0-9]{64}$/;
const MAX_ITEMS = 500;
const MAX_BLOCKS_PER_EPISODE = 5_000;
const MAX_TEXT_CODE_POINTS = 200_000;

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string.`);
  if ([...value].length > MAX_TEXT_CODE_POINTS) throw new Error(`${label} is too large.`);
  return value;
}

function requiredText(value: unknown, label: string): string {
  const result = text(value, label);
  if (!result.trim()) throw new Error(`${label} cannot be empty.`);
  return result;
}

function date(value: unknown, label: string): Date {
  const parsed = new Date(text(value, label));
  if (Number.isNaN(parsed.getTime())) throw new Error(`${label} must be a valid timestamp.`);
  return parsed;
}

function nullableText(value: unknown, label: string): string | null {
  if (value === null) return null;
  return text(value, label);
}

function hash(value: unknown, label: string): string {
  const result = requiredText(value, label);
  if (!HASH_RE.test(result)) throw new Error(`${label} must be a SHA-256 hash.`);
  return result;
}

function stringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value.map((entry, index) => text(entry, `${label}[${index}]`));
}

function writerSourceRef(value: unknown, label: string) {
  if (value === null) return;
  const ref = object(value, label);
  nullableText(ref.writerSectionUid, `${label}.writerSectionUid`);
  if (ref.writerItemNumber !== null && !Number.isInteger(ref.writerItemNumber)) {
    throw new Error(`${label}.writerItemNumber must be an integer or null.`);
  }
  text(ref.writerItemNameAtImport, `${label}.writerItemNameAtImport`);
  hash(ref.writerBaselineHash, `${label}.writerBaselineHash`);
  requiredText(ref.importBatchId, `${label}.importBatchId`);
  date(ref.importedAt, `${label}.importedAt`);
}

function validateBlocks(value: unknown, label: string): ComicDashWritingBlock[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  if (value.length > MAX_BLOCKS_PER_EPISODE) throw new Error(`${label} exceeds the block limit.`);
  const ids = new Set<string>();
  const orders = new Set<number>();
  const sequenceIds = new Set<string>();
  for (const [index, raw] of value.entries()) {
    const block = object(raw, `${label}[${index}]`);
    const id = requiredText(block.sourceBlockId, `${label}[${index}].sourceBlockId`);
    if (ids.has(id)) throw new Error(`${label} contains duplicate sourceBlockId ${id}.`);
    ids.add(id);
    const type = requiredText(block.type, `${label}[${index}].type`);
    if (!["scene_heading", "action", "dialogue", "voice_over", "narration", "transition", "note"].includes(type)) {
      throw new Error(`${label}[${index}].type is unsupported.`);
    }
    if (!Number.isInteger(block.order)) throw new Error(`${label}[${index}].order must be an integer.`);
    if ((block.order as number) < 0 || orders.has(block.order as number)) throw new Error(`${label}[${index}].order must be unique and non-negative.`);
    orders.add(block.order as number);
    text(block.text, `${label}[${index}].text`);
    nullableText(block.speakerKey, `${label}[${index}].speakerKey`);
    nullableText(block.speakerName, `${label}[${index}].speakerName`);
    if (block.sourceSequenceId !== null && block.sourceSequenceId !== undefined) text(block.sourceSequenceId, `${label}[${index}].sourceSequenceId`);
    if (type === "scene_heading") {
      if (block.sourceSequenceId !== id) throw new Error(`${label}[${index}] scene heading must identify its own sequence.`);
      sequenceIds.add(id);
    }
    if (block.delivery !== null) {
      const delivery = object(block.delivery, `${label}[${index}].delivery`);
      text(delivery.parenthetical, `${label}[${index}].delivery.parenthetical`);
      text(delivery.tag, `${label}[${index}].delivery.tag`);
    }
  }
  for (const [index, raw] of value.entries()) {
    const block = raw as Record<string, unknown>;
    const sequenceId = typeof block.sourceSequenceId === "string" ? block.sourceSequenceId : null;
    if (sequenceId && sequenceIds.size && !sequenceIds.has(sequenceId)) {
      throw new Error(`${label}[${index}].sourceSequenceId does not reference a scene heading.`);
    }
  }
  return value as ComicDashWritingBlock[];
}

function assertUnique(items: unknown[], idKey: string, label: string) {
  const ids = new Set<string>();
  for (const [index, raw] of items.entries()) {
    const item = object(raw, `${label}[${index}]`);
    const id = requiredText(item[idKey], `${label}[${index}].${idKey}`);
    if (ids.has(id)) throw new Error(`${label} contains duplicate ${idKey} ${id}.`);
    ids.add(id);
  }
}

export function validateComicDashSyncPackage(value: unknown): ComicDashSyncPackage {
  const root = object(value, "package");
  if (root.schema !== "comic_dash.writer_sync" || root.version !== 1) throw new Error("Unsupported Comic Dash sync package.");
  const sync = object(root.sync, "sync");
  const source = object(root.source, "source");
  const target = object(root.target, "target");
  const content = object(root.content, "content");
  const arrays = ["predefinedEpisodes", "characters", "locations"] as const;
  for (const key of arrays) {
    if (!Array.isArray(content[key])) throw new Error(`content.${key} must be an array.`);
    if ((content[key] as unknown[]).length > MAX_ITEMS) throw new Error(`content.${key} exceeds the item limit.`);
  }
  assertUnique(content.predefinedEpisodes as unknown[], "sourceEpisodeId", "content.predefinedEpisodes");
  assertUnique(content.characters as unknown[], "sourceCharacterId", "content.characters");
  assertUnique(content.locations as unknown[], "sourceLocationId", "content.locations");

  for (const [index, value] of (content.predefinedEpisodes as unknown[]).entries()) {
    const episode = object(value, `content.predefinedEpisodes[${index}]`);
    if (!Number.isInteger(episode.order) || (episode.order as number) < 0) throw new Error(`content.predefinedEpisodes[${index}].order must be a non-negative integer.`);
    if (!Number.isInteger(episode.episodeNumber) || (episode.episodeNumber as number) < 1) throw new Error(`content.predefinedEpisodes[${index}].episodeNumber must be a positive integer.`);
    text(episode.title, `content.predefinedEpisodes[${index}].title`);
    validateBlocks(episode.writingBlocks, `content.predefinedEpisodes[${index}].writingBlocks`);
    text(episode.description, `content.predefinedEpisodes[${index}].description`);
    text(episode.cliffhanger, `content.predefinedEpisodes[${index}].cliffhanger`);
    writerSourceRef(episode.writerSourceRef, `content.predefinedEpisodes[${index}].writerSourceRef`);
    hash(episode.currentContentHash, `content.predefinedEpisodes[${index}].currentContentHash`);
    if (episode.derivationContext === null) continue;
    const derivation = object(episode.derivationContext, `content.predefinedEpisodes[${index}].derivationContext`);
    const sourceContext = object(derivation.sourceContext, `content.predefinedEpisodes[${index}].derivationContext.sourceContext`);
    for (const [required, label] of [
      [derivation.pipelineKey, "pipelineKey"],
      [derivation.promptTemplateKey, "promptTemplateKey"],
      [derivation.promptVersion, "promptVersion"],
      [derivation.transformationGoal, "transformationGoal"],
      [sourceContext.writerEpisodeText, "sourceContext.writerEpisodeText"],
    ] as const) requiredText(required, `derivationContext.${label}`);
    date(derivation.generatedAt, `content.predefinedEpisodes[${index}].derivationContext.generatedAt`);
    validateBlocks(derivation.generatedBaselineWritingBlocks, `content.predefinedEpisodes[${index}].derivationContext.generatedBaselineWritingBlocks`);
    stringList(sourceContext.characterCanon, `content.predefinedEpisodes[${index}].derivationContext.sourceContext.characterCanon`);
    stringList(sourceContext.locationCanon, `content.predefinedEpisodes[${index}].derivationContext.sourceContext.locationCanon`);
    stringList(sourceContext.additionalInstructions, `content.predefinedEpisodes[${index}].derivationContext.sourceContext.additionalInstructions`);
  }
  for (const [index, value] of (content.characters as unknown[]).entries()) {
    const character = object(value, `content.characters[${index}]`);
    if (!Number.isInteger(character.order) || (character.order as number) < 0) throw new Error(`content.characters[${index}].order must be a non-negative integer.`);
    const canonical = object(character.canonical, `content.characters[${index}].canonical`);
    requiredText(canonical.name, `content.characters[${index}].canonical.name`);
    for (const key of ["displayName", "role", "gender", "description"] as const) text(canonical[key], `content.characters[${index}].canonical.${key}`);
    if (character.designReference !== null) object(character.designReference, `content.characters[${index}].designReference`);
    writerSourceRef(character.writerSourceRef, `content.characters[${index}].writerSourceRef`);
    hash(character.currentContentHash, `content.characters[${index}].currentContentHash`);
  }
  for (const [index, value] of (content.locations as unknown[]).entries()) {
    const location = object(value, `content.locations[${index}]`);
    if (!Number.isInteger(location.order) || (location.order as number) < 0) throw new Error(`content.locations[${index}].order must be a non-negative integer.`);
    const canonical = object(location.canonical, `content.locations[${index}].canonical`);
    requiredText(canonical.name, `content.locations[${index}].canonical.name`);
    text(canonical.description, `content.locations[${index}].canonical.description`);
    stringList(canonical.aliases, `content.locations[${index}].canonical.aliases`);
    stringList(canonical.tags, `content.locations[${index}].canonical.tags`);
    if (location.designReference !== null) object(location.designReference, `content.locations[${index}].designReference`);
    writerSourceRef(location.writerSourceRef, `content.locations[${index}].writerSourceRef`);
    hash(location.currentContentHash, `content.locations[${index}].currentContentHash`);
  }
  if (!Array.isArray(root.tombstones) || !Array.isArray(root.warnings)) throw new Error("tombstones and warnings must be arrays.");
  if (root.tombstones.length > MAX_ITEMS * 3 || root.warnings.length > MAX_ITEMS * 3) throw new Error("tombstones or warnings exceed the item limit.");
  for (const [index, value] of root.tombstones.entries()) {
    const tombstone = object(value, `tombstones[${index}]`);
    if (!["predefined_episode", "character", "location"].includes(String(tombstone.entityType))) throw new Error(`tombstones[${index}].entityType is unsupported.`);
    requiredText(tombstone.sourceEntityId, `tombstones[${index}].sourceEntityId`);
    nullableText(tombstone.writerSectionUid, `tombstones[${index}].writerSectionUid`);
    if (tombstone.writerItemNumber !== undefined && tombstone.writerItemNumber !== null && !Number.isInteger(tombstone.writerItemNumber)) {
      throw new Error(`tombstones[${index}].writerItemNumber must be an integer or null.`);
    }
    if (tombstone.writerItemNameAtImport !== undefined) text(tombstone.writerItemNameAtImport, `tombstones[${index}].writerItemNameAtImport`);
    hash(tombstone.writerBaselineHash, `tombstones[${index}].writerBaselineHash`);
    date(tombstone.deletedAt, `tombstones[${index}].deletedAt`);
  }
  for (const [index, value] of root.warnings.entries()) {
    const warning = object(value, `warnings[${index}]`);
    requiredText(warning.code, `warnings[${index}].code`);
    requiredText(warning.message, `warnings[${index}].message`);
    if (warning.entityType !== undefined && !["predefined_episode", "character", "location"].includes(String(warning.entityType))) throw new Error(`warnings[${index}].entityType is unsupported.`);
    if (warning.sourceEntityId !== undefined) text(warning.sourceEntityId, `warnings[${index}].sourceEntityId`);
  }
  for (const [valueToCheck, label] of [
    [sync.id, "sync.id"],
    [source.scriptId, "source.scriptId"],
    [source.revision, "source.revision"],
    [target.writerDocumentId, "target.writerDocumentId"],
  ] as const) requiredText(valueToCheck, label);
  date(sync.createdAt, "sync.createdAt");
  date(sync.expiresAt, "sync.expiresAt");
  date(source.updatedAt, "source.updatedAt");
  const packageHash = hash(sync.packageHash, "sync.packageHash");
  const typed = value as ComicDashSyncPackage;
  const syncWithoutHash = Object.fromEntries(Object.entries(typed.sync).filter(([key]) => key !== "packageHash"));
  if (syncHash({ ...typed, sync: syncWithoutHash }) !== packageHash.replace(/^sha256:/, "")) {
    throw new Error("Comic Dash sync package hash does not match its content.");
  }
  return typed;
}

export function comicDashPackageBindingIssue(
  pkg: ComicDashSyncPackage,
  expected: { syncId: string; writerDocumentId: string }
): "sync_id_mismatch" | "writer_document_mismatch" | null {
  if (pkg.sync.id !== expected.syncId) return "sync_id_mismatch";
  if (pkg.target.writerDocumentId !== expected.writerDocumentId) return "writer_document_mismatch";
  return null;
}
