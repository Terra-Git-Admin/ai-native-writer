import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db, getDb } from "@/lib/db";
import {
  comicDashEpisodeBindings,
  comicDashSyncApplyReceipts,
  comicDashSyncDeltas,
  comicDashSyncRedemptions,
  comicDashSyncSessions,
  contentLineages,
  contentTextSnapshots,
  documents,
  documentVersions,
  tabs,
} from "@/lib/db/schema";
import { decrypt } from "@/lib/crypto";
import { contentHash } from "@/lib/saveTrace";
import { ComicDashSyncError, getComicDashRevision } from "./client";
import { syncHash } from "./canonical-json";
import { applyDialogueChanges, type DialogueChange } from "./dialogue-diff";

function isWritingContentDelta(fieldPath: string): boolean {
  return fieldPath.startsWith("dialogue:") || fieldPath.startsWith("beat:") || fieldPath.startsWith("sequence:") || fieldPath.startsWith("annotation:");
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
  const [bindings, episodeTab] = await Promise.all([
    db.query.comicDashEpisodeBindings.findMany({
      where: eq(comicDashEpisodeBindings.documentId, documentId),
    }),
    db.query.tabs.findFirst({
      where: and(eq(tabs.documentId, documentId), eq(tabs.type, "predefined_episodes")),
    }),
  ]);
  const bindingByUid = new Map(bindings.map((binding) => [binding.writerSectionUid, binding]));
  const currentEpisodeHashByUid = new Map(
    parseWriterDocument(episodeTab?.content ?? null, "predefined_episode").sections
      .filter((section) => section.uid)
      .map((section) => [section.uid!, section.hash])
  );
  return {
    session: { ...session, packageJson: undefined, warnings: parseJson(session.warningJson) },
    deltas: deltas.map((delta) => {
      const binding = delta.writerSectionUid ? bindingByUid.get(delta.writerSectionUid) : null;
      const currentEpisodeHash = delta.writerSectionUid ? currentEpisodeHashByUid.get(delta.writerSectionUid) : null;
      const writerLocallyDiverged = delta.category === "predefined_episode" && Boolean(
        binding && (
          binding.locallyDivergedAt
          || (currentEpisodeHash && currentEpisodeHash !== binding.writerMirrorHash)
        )
      );
      return {
        ...delta,
        writerLocallyDiverged,
        writerLocalDivergedAt: binding?.locallyDivergedAt ?? null,
        baseline: parseJson(delta.baselineJson),
        currentWriter: parseJson(delta.currentWriterJson),
        comicDash: parseJson(delta.comicDashJson),
        proposedWriter: parseJson(delta.editedWriterJson ?? delta.proposedWriterJson),
        baselineJson: undefined,
        currentWriterJson: undefined,
        comicDashJson: undefined,
        proposedWriterJson: undefined,
        editedWriterJson: undefined,
      };
    }),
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
    if (input.decision === "approved" && delta.deltaKind === "conflict") throw new Error("CONFLICT_REQUIRES_RELINK");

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
  if (!parsed || !["add", "remove", "edit", "move"].includes(parsed.kind)) {
    throw new Error("An approved dialogue change is invalid.");
  }
  return parsed;
}

function textOfNodes(nodes: TiptapNode[]): string {
  const text = (node: TiptapNode): string => typeof node.text === "string" ? node.text : node.content?.map(text).join("") ?? "";
  return nodes.map(text).filter(Boolean).join("\n").trim();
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
    const redemption = await db.query.comicDashSyncRedemptions.findFirst({
      where: and(
        eq(comicDashSyncRedemptions.documentId, input.documentId),
        eq(comicDashSyncRedemptions.sessionId, input.sessionId)
      ),
    });
    if (!redemption?.encryptedSyncCode || !redemption.revisionCredentialExpiresAt
      || redemption.revisionCredentialExpiresAt.getTime() <= Date.now()) {
      if (redemption?.id) {
        await db.update(comicDashSyncRedemptions).set({ encryptedSyncCode: null, updatedAt: new Date() })
          .where(eq(comicDashSyncRedemptions.id, redemption.id));
      }
      throw new Error("REVISION_CREDENTIAL_EXPIRED");
    }
    let code: string;
    try {
      code = decrypt(redemption.encryptedSyncCode);
    } catch {
      throw new Error("REVISION_CREDENTIAL_INVALID");
    }
    let currentRevision: string;
    try {
      currentRevision = await getComicDashRevision({
        scriptId: session.sourceScriptId,
        syncId: session.comicDashSyncId,
        code,
      });
    } catch (cause) {
      if (cause instanceof ComicDashSyncError && cause.status === 410) {
        await db.update(comicDashSyncRedemptions).set({ encryptedSyncCode: null, updatedAt: new Date() })
          .where(eq(comicDashSyncRedemptions.id, redemption.id));
      }
      throw cause;
    }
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
        else sections.splice(Math.max(0, Math.min(delta.positionIndex, sections.length)), 0, nextSection);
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
        pinnedUntil: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      }).run();
      const changed = tx.update(tabs).set({ content: update.after, updatedAt: now })
        .where(and(eq(tabs.id, update.tabId), eq(tabs.documentId, input.documentId), eq(tabs.content, update.before))).run();
      if (changed.changes !== 1) throw new Error("WRITER_CHANGED");
      tx.insert(documentVersions).values({
        id: nanoid(),
        documentId: input.documentId,
        tabId: update.tabId,
        content: update.after,
        createdBy: input.userId,
        createdAt: now,
        reason: "comic_dash_sync_after",
        sourceId: input.sessionId,
        pinnedUntil: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      }).run();
      afterTabHashes[update.tabId] = contentHash(update.after);
    }
    const predefinedUpdate = updates.find((update) => update.type === "predefined_episodes");
    if (predefinedUpdate) {
      const appliedSections = parseWriterDocument(predefinedUpdate.after, "predefined_episode").sections;
      const accepted = deltas.filter((delta) => delta.category === "predefined_episode" && delta.decision === "approved" && delta.deltaKind !== "noop");
      const byUid = new Map<string, typeof accepted>();
      for (const delta of accepted) {
        if (!delta.writerSectionUid) continue;
        byUid.set(delta.writerSectionUid, [...(byUid.get(delta.writerSectionUid) ?? []), delta]);
      }
      for (const [sectionUid, episodeDeltas] of byUid) {
        const section = appliedSections.find((entry) => entry.uid === sectionUid);
        if (!section) continue;
        let lineage = tx.select().from(contentLineages).where(and(
          eq(contentLineages.documentId, input.documentId),
          eq(contentLineages.artifactType, "predefined_episode"),
          eq(contentLineages.sectionUid, sectionUid)
        )).orderBy(desc(contentLineages.updatedAt)).get();
        if (!lineage) {
          const lineageId = `lineage_${nanoid(16)}`;
          tx.insert(contentLineages).values({
            id: lineageId,
            documentId: input.documentId,
            tabId: predefinedUpdate.tabId,
            artifactType: "predefined_episode",
            currentNumber: Number(section.key) || null,
            currentTitle: section.name,
            sectionUid,
            status: "active",
            createdAt: now,
            updatedAt: now,
            lastSeenAt: now,
          }).run();
          lineage = tx.select().from(contentLineages).where(eq(contentLineages.id, lineageId)).get();
        }
        if (!lineage) throw new Error("LINEAGE_CREATE_FAILED");
        const parent = tx.select().from(contentTextSnapshots).where(eq(contentTextSnapshots.lineageId, lineage.id))
          .orderBy(desc(contentTextSnapshots.createdAt), desc(contentTextSnapshots.id)).get();
        const sourceText = episodeDeltas.map((delta) => {
          const parsed = parseJson(delta.editedWriterJson ?? delta.proposedWriterJson);
          if (Array.isArray(parsed)) return textOfNodes(parsed as TiptapNode[]);
          const change = parsed as DialogueChange | null;
          return change?.incoming?.text ?? (change?.current ? `[Removed] ${change.current.text}` : String(delta.fieldPath || "Episode changed"));
        }).join("\n").trim();
        const appliedText = textOfNodes(section.nodes);
        const sourceSnapshotId = `snapshot_${nanoid(16)}`;
        const metadata = JSON.stringify({
          syncSessionId: input.sessionId,
          comicDashSyncId: session.comicDashSyncId,
          sourceScriptId: session.sourceScriptId,
          sourceRevision: session.sourceRevision,
          packageHash: session.packageHash,
          writerSectionUid: sectionUid,
          deltaIds: episodeDeltas.map((delta) => delta.id),
          decisionTypes: episodeDeltas.map((delta) => delta.editedWriterJson ? "edited_then_approved" : "approved"),
        });
        tx.insert(contentTextSnapshots).values({
          id: sourceSnapshotId,
          lineageId: lineage.id,
          documentId: input.documentId,
          tabId: predefinedUpdate.tabId,
          artifactType: "predefined_episode",
          sourceSurface: "comic_dash_sync",
          snapshotKind: "external_sync_source",
          sourceId: `${input.sessionId}:source:${sectionUid}`,
          parentSnapshotId: parent?.id ?? null,
          episodeNumber: Number(section.key) || null,
          episodeTitle: section.name,
          sectionUid,
          positionIndex: section.position,
          matchConfidence: "high",
          matchReason: "comic_dash_approved_delta",
          textRaw: sourceText,
          textComparable: sourceText.toLocaleLowerCase(),
          textHash: contentHash(sourceText),
          textLength: sourceText.length,
          metadataJson: metadata,
          createdBy: input.userId,
          createdAt: now,
        }).run();
        tx.insert(contentTextSnapshots).values({
          id: `snapshot_${nanoid(16)}`,
          lineageId: lineage.id,
          documentId: input.documentId,
          tabId: predefinedUpdate.tabId,
          artifactType: "predefined_episode",
          sourceSurface: "comic_dash_sync",
          snapshotKind: "external_sync_applied",
          sourceId: `${input.sessionId}:applied:${sectionUid}`,
          parentSnapshotId: sourceSnapshotId,
          episodeNumber: Number(section.key) || null,
          episodeTitle: section.name,
          sectionUid,
          positionIndex: section.position,
          matchConfidence: "high",
          matchReason: "comic_dash_approved_delta_applied",
          textRaw: appliedText,
          textComparable: appliedText.toLocaleLowerCase(),
          textHash: contentHash(appliedText),
          textLength: appliedText.length,
          metadataJson: metadata,
          createdBy: input.userId,
          createdAt: now,
        }).run();
      }
    }
    tx.update(documents).set({ updatedAt: now }).where(eq(documents.id, input.documentId)).run();
    tx.update(comicDashSyncSessions).set({ status: "applied", appliedBy: input.userId, appliedAt: now, updatedAt: now })
      .where(eq(comicDashSyncSessions.id, input.sessionId)).run();
    const finalPredefined = updates.find((item) => item.type === "predefined_episodes")?.after
      ?? tabRows.find((item) => item.type === "predefined_episodes")?.content
      ?? JSON.stringify({ type: "doc", content: [] });
    const finalEpisodeSections = parseWriterDocument(finalPredefined, "predefined_episode").sections;
    const episodeDeltaGroups = new Map<string, typeof deltas>();
    for (const delta of deltas.filter((item) => item.category === "predefined_episode" && item.writerSectionUid)) {
      episodeDeltaGroups.set(delta.writerSectionUid!, [...(episodeDeltaGroups.get(delta.writerSectionUid!) ?? []), delta]);
    }
    for (const [writerSectionUid, group] of episodeDeltaGroups) {
      if (group.some((delta) => delta.deltaKind !== "noop" && delta.decision !== "approved")) continue;
      const section = finalEpisodeSections.find((item) => item.uid === writerSectionUid);
      if (!section) continue;
      tx.update(comicDashEpisodeBindings).set({
        writerMirrorHash: section.hash,
        comicDashContentHash: group[0]?.comicDashHash ?? null,
        sourceRevision: session.sourceRevision,
        locallyDivergedAt: null,
        lastSyncedAt: now,
        updatedAt: now,
      }).where(and(
        eq(comicDashEpisodeBindings.documentId, input.documentId),
        eq(comicDashEpisodeBindings.writerSectionUid, writerSectionUid)
      )).run();
    }
    tx.update(comicDashSyncRedemptions).set({ encryptedSyncCode: null, updatedAt: now })
      .where(eq(comicDashSyncRedemptions.sessionId, input.sessionId)).run();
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

  return { ...result, replayed: false };
}

export function undoSyncReview(input: {
  documentId: string;
  sessionId: string;
  userId: string;
}) {
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  return getDb().transaction((tx) => {
    const session = tx.select().from(comicDashSyncSessions).where(and(
      eq(comicDashSyncSessions.id, input.sessionId),
      eq(comicDashSyncSessions.documentId, input.documentId)
    )).get();
    if (!session) throw new Error("SYNC_NOT_FOUND");
    const receipt = tx.select().from(comicDashSyncApplyReceipts)
      .where(eq(comicDashSyncApplyReceipts.sessionId, input.sessionId)).get();
    if (!receipt) throw new Error("SYNC_NOT_APPLIED");
    if (session.status === "undone" || receipt.undoneAt) {
      return { ok: true, sessionId: input.sessionId, undoneAt: (receipt.undoneAt ?? session.undoneAt)?.toISOString() ?? null, replayed: true };
    }
    if (session.status !== "applied") throw new Error("SYNC_NOT_APPLIED");
    if (receipt.appliedAt.getTime() + 24 * 60 * 60 * 1000 <= Date.now()) throw new Error("UNDO_EXPIRED");

    const beforeVersionIds = parseJson(receipt.beforeVersionIdsJson);
    const afterTabHashes = parseJson(receipt.afterTabHashesJson);
    if (!beforeVersionIds || typeof beforeVersionIds !== "object" || Array.isArray(beforeVersionIds)
      || !afterTabHashes || typeof afterTabHashes !== "object" || Array.isArray(afterTabHashes)) {
      throw new Error("UNDO_RECEIPT_INVALID");
    }
    const versionMap = beforeVersionIds as Record<string, unknown>;
    const hashMap = afterTabHashes as Record<string, unknown>;
    const tabIds = Object.keys(versionMap);
    if (tabIds.some((tabId) => typeof versionMap[tabId] !== "string" || typeof hashMap[tabId] !== "string")) {
      throw new Error("UNDO_RECEIPT_INVALID");
    }

    for (const tabId of tabIds) {
      const tab = tx.select().from(tabs).where(and(eq(tabs.id, tabId), eq(tabs.documentId, input.documentId))).get();
      const before = tx.select().from(documentVersions).where(and(
        eq(documentVersions.id, versionMap[tabId] as string),
        eq(documentVersions.documentId, input.documentId),
        eq(documentVersions.tabId, tabId)
      )).get();
      if (!tab || !before) throw new Error("UNDO_RECEIPT_INVALID");
      const current = tab.content ?? JSON.stringify({ type: "doc", content: [] });
      if (contentHash(current) !== hashMap[tabId]) throw new Error("WRITER_CHANGED_AFTER_SYNC");
      const changed = tx.update(tabs).set({ content: before.content, updatedAt: now })
        .where(and(
          eq(tabs.id, tabId),
          eq(tabs.documentId, input.documentId),
          tab.content === null ? isNull(tabs.content) : eq(tabs.content, tab.content)
        )).run();
      if (changed.changes !== 1) throw new Error("WRITER_CHANGED_AFTER_SYNC");
      tx.insert(documentVersions).values({
        id: nanoid(),
        documentId: input.documentId,
        tabId,
        content: before.content,
        createdBy: input.userId,
        createdAt: now,
        reason: "comic_dash_sync_undo",
        sourceId: input.sessionId,
        pinnedUntil: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      }).run();
    }
    tx.update(documents).set({ updatedAt: now }).where(eq(documents.id, input.documentId)).run();
    tx.update(comicDashSyncSessions).set({ status: "undone", undoneAt: now, updatedAt: now })
      .where(eq(comicDashSyncSessions.id, input.sessionId)).run();
    tx.update(comicDashSyncApplyReceipts).set({ undoneBy: input.userId, undoneAt: now })
      .where(eq(comicDashSyncApplyReceipts.id, receipt.id)).run();
    const episodeUids = tx.select({ writerSectionUid: comicDashSyncDeltas.writerSectionUid })
      .from(comicDashSyncDeltas)
      .where(and(
        eq(comicDashSyncDeltas.sessionId, input.sessionId),
        eq(comicDashSyncDeltas.category, "predefined_episode")
      )).all()
      .map((row) => row.writerSectionUid)
      .filter((value): value is string => Boolean(value));
    for (const writerSectionUid of new Set(episodeUids)) {
      tx.update(comicDashEpisodeBindings).set({ locallyDivergedAt: now, updatedAt: now })
        .where(and(
          eq(comicDashEpisodeBindings.documentId, input.documentId),
          eq(comicDashEpisodeBindings.writerSectionUid, writerSectionUid)
        )).run();
    }
    return { ok: true, sessionId: input.sessionId, undoneAt: now.toISOString(), replayed: false };
  });
}

