import { and, asc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db, getDb } from "@/lib/db";
import { comicDashEpisodeBindings, comicDashSyncDeltas, comicDashSyncSessions, tabs } from "@/lib/db/schema";
import { syncHash } from "./canonical-json";
import { detectEpisodeContentChanges } from "./content-intelligence";
import { extractWriterContent } from "./dialogue-diff";
import {
  parseWriterDocument,
  mergeManagedEntitySection,
  projectCharacter,
  projectEpisode,
  projectLocation,
  type SectionKind,
  type TiptapNode,
  type WriterSection,
} from "./sections";
import type { ComicDashSyncPackage, SyncCategory, WriterSourceRef } from "./types";

interface ProposedItem {
  category: SyncCategory;
  sourceEntityId: string;
  order: number;
  lookupNumber: number | null;
  lookupName: string;
  sourceRef: WriterSourceRef | null;
  sourceHash: string;
  makeNodes: (uid: string) => TiptapNode[];
}

function tabType(category: SyncCategory) {
  if (category === "predefined_episode") return "predefined_episodes";
  return category === "character" ? "characters" : "locations";
}

function findMatch(item: ProposedItem, sections: WriterSection[]): {
  section: WriterSection | null;
  method: "stable_id" | "episode_number" | "exact_name" | "new_item";
} {
  const uid = item.sourceRef?.writerSectionUid;
  if (uid) {
    const section = sections.find((entry) => entry.uid === uid);
    if (section) return { section, method: "stable_id" };
  }
  if (item.category === "predefined_episode" && item.lookupNumber !== null) {
    const matches = sections.filter((entry) => entry.key === String(item.lookupNumber));
    if (matches.length === 1) return { section: matches[0], method: "episode_number" };
  }
  if (item.lookupName) {
    const normalized = (item.sourceRef?.writerItemNameAtImport || item.lookupName).trim().toLocaleLowerCase();
    const matches = sections.filter((entry) => entry.name.trim().toLocaleLowerCase() === normalized);
    if (matches.length === 1) return { section: matches[0], method: "exact_name" };
  }
  return { section: null, method: "new_item" };
}

function itemsFromPackage(pkg: ComicDashSyncPackage): ProposedItem[] {
  return [
    ...pkg.content.characters.map((character) => ({
      category: "character" as const,
      sourceEntityId: character.sourceCharacterId,
      order: character.order,
      lookupNumber: null,
      lookupName: character.canonical.name,
      sourceRef: character.writerSourceRef,
      sourceHash: character.currentContentHash || syncHash(character),
      makeNodes: (uid: string) => projectCharacter(character, uid),
    })),
    ...pkg.content.locations.map((location) => ({
      category: "location" as const,
      sourceEntityId: location.sourceLocationId,
      order: location.order,
      lookupNumber: null,
      lookupName: location.canonical.name,
      sourceRef: location.writerSourceRef,
      sourceHash: location.currentContentHash || syncHash(location),
      makeNodes: (uid: string) => projectLocation(location, uid),
    })),
  ];
}

function newUid(category: SyncCategory): string {
  const prefix = category === "predefined_episode" ? "anwsec" : category === "character" ? "anwchar" : "anwloc";
  return `${prefix}_${nanoid(12)}`;
}

export async function ingestComicDashPackage(input: {
  documentId: string;
  userId: string;
  pkg: ComicDashSyncPackage;
}) {
  const existing = await db.query.comicDashSyncSessions.findFirst({
    where: and(
      eq(comicDashSyncSessions.documentId, input.documentId),
      eq(comicDashSyncSessions.comicDashSyncId, input.pkg.sync.id)
    ),
  });
  if (existing) return existing;

  const tabRows = await db.query.tabs.findMany({
    where: eq(tabs.documentId, input.documentId),
    orderBy: [asc(tabs.position)],
  });
  const parsed = new Map<SyncCategory, ReturnType<typeof parseWriterDocument>>();
  for (const category of ["predefined_episode", "character", "location"] as const) {
    const tab = tabRows.find((entry) => entry.type === tabType(category));
    if (!tab) throw new Error(`Writer is missing its ${tabType(category)} tab.`);
    parsed.set(category, parseWriterDocument(tab.content, category as SectionKind));
  }
  const episodeBindings = await db.query.comicDashEpisodeBindings.findMany({
    where: eq(comicDashEpisodeBindings.documentId, input.documentId),
  });
  const bindingByUid = new Map(episodeBindings.map((binding) => [binding.writerSectionUid, binding]));

  const now = new Date();
  const sessionId = `cdsync_${nanoid(16)}`;
  const deltaRows: Array<typeof comicDashSyncDeltas.$inferInsert> = itemsFromPackage(input.pkg).map((item) => {
    const match = findMatch(item, parsed.get(item.category)!.sections);
    const uid = match.section?.uid ?? item.sourceRef?.writerSectionUid ?? newUid(item.category);
    const projectedNodes = item.makeNodes(uid);
    const proposedNodes = match.section && item.category !== "predefined_episode"
      ? mergeManagedEntitySection(match.section.nodes, projectedNodes)
      : projectedNodes;
    const proposedHash = syncHash(proposedNodes);
    const baselineHash = item.sourceRef?.writerBaselineHash || null;
    const currentHash = match.section?.hash ?? null;
    const unchanged = currentHash === proposedHash;
    const conflict = !!match.section && !!baselineHash && currentHash !== baselineHash && !unchanged;
    const writerOwnedEntityNeedsRelink = !item.sourceRef?.writerSectionUid || match.method !== "stable_id";
    return {
      id: `cddelta_${nanoid(16)}`,
      sessionId,
      category: item.category,
      reviewUnit: item.category === "predefined_episode" ? "episode" as const : "entity" as const,
      sourceEntityId: item.sourceEntityId,
      writerSectionUid: uid,
      fieldPath: "",
      positionIndex: item.order,
      // Characters and locations originate in Writer. Comic Dash may update the
      // managed design-reference portion of an exported entity, but it cannot
      // create or claim an entity through fuzzy/name matching.
      deltaKind: writerOwnedEntityNeedsRelink ? "conflict" as const : unchanged ? "noop" as const : conflict ? "conflict" as const : "update" as const,
      mappingMethod: match.method,
      mappingConfidence: writerOwnedEntityNeedsRelink ? "none" as const : "high" as const,
      baselineJson: null,
      currentWriterJson: match.section ? JSON.stringify(match.section.nodes) : null,
      comicDashJson: JSON.stringify(item),
      proposedWriterJson: JSON.stringify(proposedNodes),
      editedWriterJson: null,
      baselineHash,
      currentWriterHash: currentHash,
      comicDashHash: item.sourceHash,
      proposedHash,
      decision: unchanged ? "approved" as const : "pending" as const,
      deleteConfirmed: false,
      ingestionMethod: writerOwnedEntityNeedsRelink ? "manual" as const : "deterministic" as const,
      createdAt: now,
      updatedAt: now,
    };
  });

  for (const episode of input.pkg.content.predefinedEpisodes) {
    const sourceRef = episode.writerSourceRef;
    const binding = sourceRef?.writerSectionUid ? bindingByUid.get(sourceRef.writerSectionUid) : null;
    if (!sourceRef?.writerSectionUid || !binding) {
      throw new Error(`UNBOUND_EPISODE: Episode ${episode.episodeNumber} was not handed to Comic Dash by this Writer document.`);
    }
    if (binding.importBatchId !== sourceRef.importBatchId || binding.writerBaselineHash !== sourceRef.writerBaselineHash) {
      throw new Error(`UNBOUND_EPISODE: Episode ${episode.episodeNumber} has invalid Writer handoff provenance.`);
    }
    const item: ProposedItem = {
      category: "predefined_episode",
      sourceEntityId: episode.sourceEpisodeId,
      order: episode.order,
      lookupNumber: episode.episodeNumber,
      lookupName: episode.title,
      sourceRef: episode.writerSourceRef,
      sourceHash: episode.currentContentHash || syncHash(episode),
      makeNodes: (uid) => projectEpisode(episode, uid),
    };
    const match = findMatch(item, parsed.get("predefined_episode")!.sections);
    const uid = match.section?.uid ?? item.sourceRef?.writerSectionUid ?? newUid("predefined_episode");
    if (!match.section) {
      const proposedNodes = projectEpisode(episode, uid);
      deltaRows.push({
        id: `cddelta_${nanoid(16)}`,
        sessionId,
        category: "predefined_episode",
        reviewUnit: "episode",
        sourceEntityId: episode.sourceEpisodeId,
        writerSectionUid: uid,
        fieldPath: "",
        positionIndex: episode.order,
        deltaKind: "add",
        mappingMethod: "new_item",
        mappingConfidence: "none",
        baselineJson: null,
        currentWriterJson: null,
        comicDashJson: JSON.stringify({ episodeNumber: episode.episodeNumber, title: episode.title }),
        proposedWriterJson: JSON.stringify(proposedNodes),
        editedWriterJson: null,
        baselineHash: episode.writerSourceRef?.writerBaselineHash ?? null,
        currentWriterHash: null,
        comicDashHash: item.sourceHash,
        proposedHash: syncHash(proposedNodes),
        decision: "pending",
        deleteConfirmed: false,
        ingestionMethod: "deterministic",
        createdAt: now,
        updatedAt: now,
      });
      continue;
    }
    const matchedSection = match.section;

    const detected = detectEpisodeContentChanges({
      episode,
      writerContent: extractWriterContent(matchedSection.nodes),
    });
    if (detected.needsRelink) {
      deltaRows.push({
        id: `cddelta_${nanoid(16)}`,
        sessionId,
        category: "predefined_episode",
        reviewUnit: "episode",
        sourceEntityId: episode.sourceEpisodeId,
        writerSectionUid: uid,
        fieldPath: "relink_required",
        positionIndex: episode.order * 1000,
        deltaKind: "conflict",
        mappingMethod: match.method,
        mappingConfidence: "none",
        baselineJson: null,
        currentWriterJson: JSON.stringify(matchedSection.nodes),
        comicDashJson: JSON.stringify({ episodeNumber: episode.episodeNumber, title: episode.title, warning: "MISSING_BASELINE" }),
        proposedWriterJson: null,
        editedWriterJson: null,
        baselineHash: episode.writerSourceRef?.writerBaselineHash ?? null,
        currentWriterHash: matchedSection.hash,
        comicDashHash: item.sourceHash,
        proposedHash: null,
        decision: "pending",
        deleteConfirmed: false,
        ingestionMethod: "manual",
        createdAt: now,
        updatedAt: now,
      });
      continue;
    }
    const dialogueChanges = detected.changes;
    if (dialogueChanges.length === 0) {
      deltaRows.push({
        id: `cddelta_${nanoid(16)}`,
        sessionId,
        category: "predefined_episode",
        reviewUnit: "episode",
        sourceEntityId: episode.sourceEpisodeId,
        writerSectionUid: uid,
        fieldPath: "",
        positionIndex: episode.order * 1000,
        deltaKind: "noop",
        mappingMethod: match.method,
        mappingConfidence: "high",
        baselineJson: null,
        currentWriterJson: JSON.stringify(matchedSection.nodes),
        comicDashJson: JSON.stringify({ episodeNumber: episode.episodeNumber, title: episode.title }),
        proposedWriterJson: null,
        editedWriterJson: null,
        baselineHash: episode.writerSourceRef?.writerBaselineHash ?? null,
        currentWriterHash: matchedSection.hash,
        comicDashHash: item.sourceHash,
        proposedHash: null,
        decision: "approved",
        deleteConfirmed: false,
        ingestionMethod: "deterministic",
        createdAt: now,
        updatedAt: now,
      });
    }
    dialogueChanges.forEach((change, changeIndex) => {
      const identity = change.incoming?.sourceBlockId ?? `${change.kind}_${change.current?.order ?? change.incoming?.order ?? changeIndex}`;
      const contentType = change.incoming?.contentType ?? change.current?.contentType;
      const fieldGroup = contentType === "dialogue" || contentType === "voice_over"
        ? "dialogue"
        : contentType === "scene_heading"
          ? "sequence"
          : contentType === "note"
            ? "annotation"
          : "beat";
      const manual = change.detection?.mapping === "manual_required";
      deltaRows.push({
        id: `cddelta_${nanoid(16)}`,
        sessionId,
        category: "predefined_episode",
        reviewUnit: "field",
        sourceEntityId: episode.sourceEpisodeId,
        writerSectionUid: uid,
        fieldPath: `${fieldGroup}:${identity}:${changeIndex}`,
        positionIndex: episode.order * 1000 + changeIndex,
        deltaKind: manual ? "conflict" : change.kind === "move" ? "reorder" : change.kind === "edit" ? "update" : change.kind === "remove" ? "delete" : "add",
        mappingMethod: match.method,
        mappingConfidence: manual ? "low" : "high",
        baselineJson: null,
        currentWriterJson: change.current ? JSON.stringify(change.current) : null,
        comicDashJson: JSON.stringify({ episodeNumber: episode.episodeNumber, title: episode.title, change }),
        proposedWriterJson: JSON.stringify(change),
        editedWriterJson: null,
        baselineHash: episode.writerSourceRef?.writerBaselineHash ?? null,
        currentWriterHash: matchedSection.hash,
        comicDashHash: item.sourceHash,
        proposedHash: syncHash(change),
        decision: "pending",
        deleteConfirmed: false,
        ingestionMethod: manual ? "manual" : "deterministic",
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  for (const tombstone of input.pkg.tombstones) {
    const category = tombstone.entityType;
    if (category === "predefined_episode") {
      const binding = tombstone.writerSectionUid ? bindingByUid.get(tombstone.writerSectionUid) : null;
      if (!binding || binding.writerBaselineHash !== tombstone.writerBaselineHash) {
        throw new Error("UNBOUND_EPISODE: Comic Dash returned a deletion for an episode without valid Writer handoff provenance.");
      }
    }
    const sections = parsed.get(category)?.sections ?? [];
    const section = tombstone.writerSectionUid
      ? sections.find((entry) => entry.uid === tombstone.writerSectionUid)
      : category === "predefined_episode" && tombstone.writerItemNumber
        ? sections.find((entry) => entry.key === String(tombstone.writerItemNumber))
        : sections.find((entry) => entry.name.toLocaleLowerCase() === tombstone.writerItemNameAtImport?.toLocaleLowerCase());
    if (!section) continue;
    deltaRows.push({
      id: `cddelta_${nanoid(16)}`,
      sessionId,
      category,
      reviewUnit: category === "predefined_episode" ? "episode" : "entity",
      sourceEntityId: tombstone.sourceEntityId,
      writerSectionUid: section.uid,
      fieldPath: "",
      positionIndex: section.position,
      // Writer owns the existence of character/location records. Comic Dash
      // tombstones for those records are visible in review but never approvable.
      deltaKind: category !== "predefined_episode"
        ? "conflict"
        : section.hash === tombstone.writerBaselineHash ? "delete" : "conflict",
      mappingMethod: tombstone.writerSectionUid ? "stable_id" : category === "predefined_episode" ? "episode_number" : "exact_name",
      mappingConfidence: "high",
      baselineJson: null,
      currentWriterJson: JSON.stringify(section.nodes),
      comicDashJson: JSON.stringify(tombstone),
      proposedWriterJson: null,
      editedWriterJson: null,
      baselineHash: tombstone.writerBaselineHash,
      currentWriterHash: section.hash,
      comicDashHash: syncHash(tombstone),
      proposedHash: null,
      decision: "pending",
      deleteConfirmed: false,
      ingestionMethod: category === "predefined_episode" ? "deterministic" : "manual",
      createdAt: now,
      updatedAt: now,
    });
  }

  const session = {
    id: sessionId,
    documentId: input.documentId,
    comicDashSyncId: input.pkg.sync.id,
    sourceScriptId: input.pkg.source.scriptId,
    sourceRevision: input.pkg.source.revision,
    sourceUpdatedAt: new Date(input.pkg.source.updatedAt),
    packageSchema: input.pkg.schema,
    packageVersion: input.pkg.version,
    packageHash: input.pkg.sync.packageHash,
    packageJson: JSON.stringify(input.pkg),
    packageCreatedAt: new Date(input.pkg.sync.createdAt),
    packageExpiresAt: new Date(input.pkg.sync.expiresAt),
    reviewExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    status: "review" as const,
    revision: 0,
    warningJson: JSON.stringify(input.pkg.warnings),
    createdBy: input.userId,
    createdAt: now,
    updatedAt: now,
  };

  getDb().transaction((tx) => {
    tx.insert(comicDashSyncSessions).values(session).run();
    if (deltaRows.length) tx.insert(comicDashSyncDeltas).values(deltaRows).run();
    for (const episode of input.pkg.content.predefinedEpisodes) {
      const uid = episode.writerSourceRef?.writerSectionUid;
      if (!uid) continue;
      tx.update(comicDashEpisodeBindings).set({
        handoffStatus: "dash_owned",
        sourceEpisodeId: episode.sourceEpisodeId,
        comicDashContentHash: episode.currentContentHash,
        sourceRevision: input.pkg.source.revision,
        updatedAt: now,
      }).where(and(
        eq(comicDashEpisodeBindings.documentId, input.documentId),
        eq(comicDashEpisodeBindings.writerSectionUid, uid)
      )).run();
    }
  });
  return session;
}

