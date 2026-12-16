import { and, asc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db, getDb } from "@/lib/db";
import {
  comicDashSyncApplyReceipts,
  comicDashSyncDeltas,
  comicDashSyncSessions,
  documents,
  documentVersions,
  tabs,
} from "@/lib/db/schema";
import { capturePredefinedTiptapSnapshots } from "@/lib/lineage/content-lineage";
import { contentHash } from "@/lib/saveTrace";
import { getComicDashRevision } from "./client";
import { syncHash } from "./canonical-json";
import { applyDialogueChanges, type DialogueChange } from "./dialogue-diff";

function isWritingContentDelta(fieldPath: string): boolean {
  return fieldPath.startsWith("dialogue:") || fieldPath.startsWith("beat:") || fieldPath.startsWith("sequence:");
}
import { parseWriterDocument, serializeDocument, type SectionKind, type TiptapNode } from "./sections";
import type { SyncCategory, SyncDecision } from "./types";

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export async function getSyncReview(documentId: string, sessionId: string) {
  const session = await db.query.comicDashSyncSessions.findFirst({
    where: and(eq(comicDashSyncSessions.id, sessionId), eq(comicDashSyncSessions.documentId, documentId)),
  });
  if (!session) return null;
  const deltas = await db.query.comicDashSyncDeltas.findMany({
    where: eq(comicDashSyncDeltas.sessionId, sessionId),
    orderBy: [asc(comicDashSyncDeltas.category), asc(comicDashSyncDeltas.positionIndex), asc(comicDashSyncDeltas.createdAt)],
  });
  return {
    session: { ...session, packageJson: undefined, warnings: parseJson(session.warningJson) },
    deltas: deltas.map((delta) => ({
      ...delta,
      baseline: parseJson(delta.baselineJson),
      currentWriter: parseJson(delta.currentWriterJson),
      comicDash: parseJson(delta.comicDashJson),
      proposedWriter: parseJson(delta.editedWriterJson ?? delta.proposedWriterJson),
      baselineJson: undefined,
      currentWriterJson: undefined,
      comicDashJson: undefined,
      proposedWriterJson: undefined,
      editedWriterJson: undefined,
    })),
  };
}

export function updateSyncDecision(input: {
  documentId: string;
  sessionId: string;
  deltaId: string;
  expectedRevision: number;
  decision: SyncDecision;
  editedWriterJson?: unknown;
  deleteConfirmed?: boolean;
  userId: string;
}) {
  const now = new Date();
  return getDb().transaction((tx) => {
    const session = tx.select().from(comicDashSyncSessions).where(and(
      eq(comicDashSyncSessions.id, input.sessionId),
      eq(comicDashSyncSessions.documentId, input.documentId)
    )).get();
    if (!session || session.status !== "review") throw new Error("SYNC_NOT_REVIEWABLE");
    if (session.revision !== input.expectedRevision) throw new Error("SESSION_CHANGED");
    const delta = tx.select().from(comicDashSyncDeltas).where(and(
      eq(comicDashSyncDeltas.id, input.deltaId),
      eq(comicDashSyncDeltas.sessionId, input.sessionId)
    )).get();
    if (!delta) throw new Error("DELTA_NOT_FOUND");

    let edited: string | null = null;
    let editedHash: string | null = delta.proposedHash;
    if (input.editedWriterJson !== undefined && input.editedWriterJson !== null) {
      const dialogueEdit = isWritingContentDelta(delta.fieldPath);
      if (!dialogueEdit && !Array.isArray(input.editedWriterJson)) throw new Error("INVALID_EDIT");
      if (dialogueEdit && (typeof input.editedWriterJson !== "object" || Array.isArray(input.editedWriterJson))) throw new Error("INVALID_EDIT");
      edited = JSON.stringify(input.editedWriterJson);
      editedHash = syncHash(input.editedWriterJson);
    }
    tx.update(comicDashSyncDeltas).set({
      decision: input.decision,
      editedWriterJson: edited,
      proposedHash: editedHash,
      deleteConfirmed: input.deleteConfirmed ?? false,
      decisionBy: input.userId,
      decisionAt: now,
      updatedAt: now,
    }).where(eq(comicDashSyncDeltas.id, input.deltaId)).run();
    tx.update(comicDashSyncSessions).set({ revision: session.revision + 1, updatedAt: now })
      .where(eq(comicDashSyncSessions.id, input.sessionId)).run();
    return { revision: session.revision + 1 };
  });
}

function categoryTabType(category: SyncCategory) {
  if (category === "predefined_episode") return "predefined_episodes";
  return category === "character" ? "characters" : "locations";
}

function nodes(value: string | null): TiptapNode[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed)) throw new Error("An approved sync item has invalid Writer content.");
  return parsed as TiptapNode[];
}

function dialogueChange(value: string | null): DialogueChange {
  const parsed = parseJson(value) as DialogueChange | null;
  if (!parsed || !["add", "remove", "edit"].includes(parsed.kind)) {
    throw new Error("An approved dialogue change is invalid.");
  }
  return parsed;
}

async function captureAppliedPredefined(input: { documentId: string; sessionId: string; userId: string }) {
  const tab = await db.query.tabs.findFirst({
    where: and(eq(tabs.documentId, input.documentId), eq(tabs.type, "predefined_episodes")),
  });
  if (!tab?.content) return;
  await capturePredefinedTiptapSnapshots({
    documentId: input.documentId,
    tabId: tab.id,
    contentJson: tab.content,
    sourceSurface: "comic_dash_sync",
    snapshotKind: "final_saved",
    createdBy: input.userId,
    sourceId: input.sessionId,
  });
}

export async function applySyncReview(input: {
  documentId: string;
  sessionId: string;
  expectedRevision: number;
  userId: string;
}) {
  const session = await db.query.comicDashSyncSessions.findFirst({
    where: and(eq(comicDashSyncSessions.id, input.sessionId), eq(comicDashSyncSessions.documentId, input.documentId)),
  });
  if (!session) throw new Error("SYNC_NOT_FOUND");
  const receipt = await db.query.comicDashSyncApplyReceipts.findFirst({
    where: eq(comicDashSyncApplyReceipts.sessionId, input.sessionId),
  });
  if (receipt) {
    const savedResult = JSON.parse(receipt.resultJson) as { changedTabs?: string[] };
    if (savedResult.changedTabs?.includes("predefined_episodes")) await captureAppliedPredefined(input);
    return { ...savedResult, replayed: true };
  }
  if (session.status !== "review" || session.revision !== input.expectedRevision) throw new Error("SESSION_CHANGED");
  if (session.reviewExpiresAt.getTime() <= Date.now()) throw new Error("SYNC_EXPIRED");

  const deltas = await db.query.comicDashSyncDeltas.findMany({
    where: eq(comicDashSyncDeltas.sessionId, input.sessionId),
    orderBy: [asc(comicDashSyncDeltas.positionIndex)],
  });
  if (deltas.some((delta) => delta.deltaKind !== "noop" && delta.decision === "pending")) {
    throw new Error("DECISIONS_INCOMPLETE");
  }
  if (deltas.some((delta) => delta.deltaKind === "delete" && delta.decision === "approved" && !isWritingContentDelta(delta.fieldPath) && !delta.deleteConfirmed)) {
    throw new Error("DELETE_NOT_CONFIRMED");
  }
  const localFixture = process.env.NODE_ENV !== "production" && session.sourceScriptId.startsWith("local_story_");
  if (!localFixture) {
    const currentRevision = await getComicDashRevision(session.sourceScriptId);
    if (currentRevision !== session.sourceRevision) {
      await db.update(comicDashSyncSessions).set({ status: "stale", updatedAt: new Date() })
        .where(eq(comicDashSyncSessions.id, input.sessionId));
      throw new Error("COMIC_DASH_CHANGED");
    }
  }

  const tabRows = await db.query.tabs.findMany({ where: eq(tabs.documentId, input.documentId) });
  const updates: Array<{ tabId: string; type: string; before: string; after: string }> = [];
  for (const category of ["predefined_episode", "character", "location"] as const) {
    const accepted = deltas.filter((delta) => delta.category === category && delta.decision === "approved" && delta.deltaKind !== "noop");
    if (!accepted.length) continue;
    const tab = tabRows.find((entry) => entry.type === categoryTabType(category));
    if (!tab) throw new Error(`Writer is missing its ${categoryTabType(category)} tab.`);
    const parsed = parseWriterDocument(tab.content, category as SectionKind);
    const sections = [...parsed.sections];
    const dialogueDeltas = category === "predefined_episode"
      ? accepted.filter((delta) => isWritingContentDelta(delta.fieldPath))
      : [];
    const dialogueGroups = new Map<string, typeof dialogueDeltas>();
    for (const delta of dialogueDeltas) {
      const key = delta.writerSectionUid ?? `${delta.sourceEntityId}:${delta.currentWriterHash}`;
      dialogueGroups.set(key, [...(dialogueGroups.get(key) ?? []), delta]);
    }
    for (const group of dialogueGroups.values()) {
      const first = group[0];
      let sectionIndex = sections.findIndex((section) => section.uid === first.writerSectionUid);
      if (sectionIndex < 0 && first.currentWriterHash) {
        const matches = sections.map((section, index) => ({ section, index })).filter(({ section }) => section.hash === first.currentWriterHash);
        if (matches.length === 1) sectionIndex = matches[0].index;
      }
      if (sectionIndex < 0 || sections[sectionIndex].hash !== first.currentWriterHash) throw new Error("WRITER_CHANGED");
      const changes = group.map((delta) => dialogueChange(delta.editedWriterJson ?? delta.proposedWriterJson));
      const replacement = applyDialogueChanges(sections[sectionIndex].nodes, changes);
      sections[sectionIndex] = {
        ...sections[sectionIndex],
        uid: first.writerSectionUid,
        nodes: replacement,
        hash: syncHash(replacement),
      };
    }
    for (const delta of accepted.filter((entry) => !isWritingContentDelta(entry.fieldPath))) {
      let index = sections.findIndex((section) => section.uid === delta.writerSectionUid);
      if (index < 0 && delta.currentWriterHash) {
        const hashMatches = sections
          .map((section, sectionIndex) => ({ section, sectionIndex }))
          .filter(({ section }) => section.hash === delta.currentWriterHash);
        if (hashMatches.length === 1) index = hashMatches[0].sectionIndex;
      }
      if (delta.deltaKind !== "add") {
        if (index < 0 || sections[index].hash !== delta.currentWriterHash) throw new Error("WRITER_CHANGED");
      }
      if (delta.deltaKind === "delete") {
        sections.splice(index, 1);
      } else {
        const replacement = nodes(delta.editedWriterJson ?? delta.proposedWriterJson);
        const nextSection = {
          ...(index >= 0 ? sections[index] : { key: "", name: "", position: sections.length }),
          uid: delta.writerSectionUid,
          nodes: replacement,
          hash: syncHash(replacement),
        };
        if (index >= 0) sections[index] = nextSection;
        else sections.push(nextSection);
      }
    }
    const after = serializeDocument(parsed.preamble, sections.map((section) => section.nodes));
    updates.push({ tabId: tab.id, type: tab.type, before: tab.content ?? JSON.stringify({ type: "doc", content: [] }), after });
  }

  const decisionSetHash = syncHash(deltas.map((delta) => ({
    id: delta.id,
    decision: delta.decision,
    deleteConfirmed: delta.deleteConfirmed,
    proposedHash: delta.proposedHash,
  })));
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const beforeVersionIds: Record<string, string> = {};
  const afterTabHashes: Record<string, string> = {};
  const result = getDb().transaction((tx) => {
    for (const update of updates) {
      const beforeId = nanoid();
      beforeVersionIds[update.tabId] = beforeId;
      tx.insert(documentVersions).values({
        id: beforeId,
        documentId: input.documentId,
        tabId: update.tabId,
        content: update.before,
        createdBy: input.userId,
        createdAt: now,
        reason: "comic_dash_sync_before",
        sourceId: input.sessionId,
      }).run();
      tx.update(tabs).set({ content: update.after, updatedAt: now })
        .where(and(eq(tabs.id, update.tabId), eq(tabs.documentId, input.documentId))).run();
      tx.insert(documentVersions).values({
        id: nanoid(),
        documentId: input.documentId,
        tabId: update.tabId,
        content: update.after,
        createdBy: input.userId,
        createdAt: now,
        reason: "comic_dash_sync_after",
        sourceId: input.sessionId,
      }).run();
      afterTabHashes[update.tabId] = contentHash(update.after);
    }
    tx.update(documents).set({ updatedAt: now }).where(eq(documents.id, input.documentId)).run();
    tx.update(comicDashSyncSessions).set({ status: "applied", appliedBy: input.userId, appliedAt: now, updatedAt: now })
      .where(eq(comicDashSyncSessions.id, input.sessionId)).run();
    const response = { ok: true, sessionId: input.sessionId, appliedAt: now.toISOString(), changedTabs: updates.map((item) => item.type) };
    tx.insert(comicDashSyncApplyReceipts).values({
      id: `cdapply_${nanoid(16)}`,
      sessionId: input.sessionId,
      documentId: input.documentId,
      sourceRevision: session.sourceRevision,
      decisionSetHash,
      beforeVersionIdsJson: JSON.stringify(beforeVersionIds),
      afterTabHashesJson: JSON.stringify(afterTabHashes),
      resultJson: JSON.stringify(response),
      appliedBy: input.userId,
      appliedAt: now,
    }).run();
    return response;
  });

  const predefined = updates.find((update) => update.type === "predefined_episodes");
  if (predefined) {
    await captureAppliedPredefined(input);
  }
  return { ...result, replayed: false };
}

