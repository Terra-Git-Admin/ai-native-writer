import { and, asc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db, getDb } from "@/lib/db";
import { comicDashSyncDeltas, comicDashSyncSessions, tabs } from "@/lib/db/schema";
import { syncHash } from "./canonical-json";
import { detectEpisodeContentChanges } from "./content-intelligence";
import { extractWriterContent } from "./dialogue-diff";
import {
  parseWriterDocument,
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
    const normalized = item.lookupName.trim().toLocaleLowerCase();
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

  const now = new Date();
  const sessionId = `cdsync_${nanoid(16)}`;
  const deltaRows: Array<typeof comicDashSyncDeltas.$inferInsert> = itemsFromPackage(input.pkg).map((item) => {
    const match = findMatch(item, parsed.get(item.category)!.sections);
    const uid = match.section?.uid ?? item.sourceRef?.writerSectionUid ?? newUid(item.category);
    const proposedNodes = item.makeNodes(uid);
    const proposedHash = syncHash(proposedNodes);
    const baselineHash = item.sourceRef?.writerBaselineHash || null;
    const currentHash = match.section?.hash ?? null;
    const unchanged = currentHash === proposedHash;
    const conflict = !!match.section && !!baselineHash && currentHash !== baselineHash && !unchanged;
    return {
      id: `cddelta_${nanoid(16)}`,
      sessionId,
      category: item.category,
      reviewUnit: item.category === "predefined_episode" ? "episode" as const : "entity" as const,
      sourceEntityId: item.sourceEntityId,
      writerSectionUid: uid,
      fieldPath: "",
      positionIndex: item.order,
      deltaKind: unchanged ? "noop" as const : conflict ? "conflict" as const : match.section ? "update" as const : "add" as const,
      mappingMethod: match.method,
      mappingConfidence: match.method === "new_item" ? "none" as const : "high" as const,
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
      ingestionMethod: "deterministic" as const,
      createdAt: now,
      updatedAt: now,
    };
  });

  for (const episode of input.pkg.content.predefinedEpisodes) {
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

    const detected = await detectEpisodeContentChanges({
      episode,
      writerDialogue: extractWriterContent(matchedSection.nodes),
    });
    const dialogueChanges = detected.changes;
    dialogueChanges.forEach((change, changeIndex) => {
      const identity = change.incoming?.sourceBlockId ?? `${change.kind}_${change.current?.order ?? change.incoming?.order ?? changeIndex}`;
      deltaRows.push({
        id: `cddelta_${nanoid(16)}`,
        sessionId,
        category: "predefined_episode",
        reviewUnit: "field",
        sourceEntityId: episode.sourceEpisodeId,
        writerSectionUid: uid,
        fieldPath: `${change.incoming?.contentType === "dialogue" || change.current?.contentType === "dialogue" ? "dialogue" : "beat"}:${identity}:${changeIndex}`,
        positionIndex: episode.order * 1000 + changeIndex,
        deltaKind: change.kind === "edit" ? "update" : change.kind === "remove" ? "delete" : "add",
        mappingMethod: match.method,
        mappingConfidence: "high",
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
        ingestionMethod: detected.usedAi ? "ai_semantic_mapping" : "deterministic",
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  for (const tombstone of input.pkg.tombstones) {
    const category = tombstone.entityType;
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
      deltaKind: section.hash === tombstone.writerBaselineHash ? "delete" : "conflict",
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
      ingestionMethod: "deterministic",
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
  });
  return session;
}

