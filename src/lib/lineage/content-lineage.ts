import { and, desc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import {
  contentExportEvents,
  contentLineages,
  contentTextSnapshots,
  generationRuns,
  plotLabOutputs,
  storySpineRevisions,
  storySpines,
} from "@/lib/db/schema";
import { contentHash, logEvent } from "@/lib/saveTrace";
import { parseEpisodeHeading } from "@/lib/export/tiptap-parser";

export type ArtifactType = "predefined_episode" | "plot_lab_plot";
export type SourceSurface =
  | "predefined_lab"
  | "predefined_tab"
  | "handoff_export"
  | "comic_dash_sync"
  | "plot_lab"
  | "ai_studio"
  | "microdrama_plots";
export type SnapshotKind =
  | "first_generation"
  | "final_saved"
  | "final_export"
  | "interim_generation"
  | "tombstone";
export type MatchConfidence = "high" | "medium" | "low" | "none";

interface TiptapNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  text?: string;
}

interface ParsedDoc extends TiptapNode {
  type: "doc";
  content?: TiptapNode[];
}

interface ExtractedSection {
  episodeNumber: number | null;
  episodeTitle: string;
  sectionUid: string | null;
  spineId: string | null;
  spineRevisionId: string | null;
  generationRunId: string | null;
  positionIndex: number;
  textRaw: string;
  metadata: Record<string, unknown>;
}

export interface TextSnapshotInput {
  lineageId?: string | null;
  documentId: string;
  tabId?: string | null;
  artifactType: ArtifactType;
  sourceSurface: SourceSurface;
  snapshotKind: SnapshotKind;
  createdBy: string;
  textRaw: string;
  episodeNumber?: number | null;
  episodeTitle?: string | null;
  sectionUid?: string | null;
  spineId?: string | null;
  spineRevisionId?: string | null;
  generationRunId?: string | null;
  positionIndex?: number | null;
  matchConfidence?: MatchConfidence;
  matchReason?: string | null;
  sourceId?: string | null;
  labRunId?: string | null;
  labTurnId?: string | null;
  parentSnapshotId?: string | null;
  turnIndex?: number | null;
  metadata?: Record<string, unknown>;
  capturedAt?: Date;
}

export interface CaptureResult {
  lineageId: string;
  snapshotId: string | null;
  skipped: boolean;
  reason?: "empty" | "duplicate" | "first_generation_exists";
  textHash?: string;
  textLength?: number;
  sectionUid?: string | null;
  spineId?: string | null;
  spineRevisionId?: string | null;
  generationRunId?: string | null;
  episodeNumber?: number | null;
  episodeTitle?: string | null;
}

export interface LineageContentResult {
  contentJson: string | null;
  changed: boolean;
}

export interface StudioPlotLineageReceipt {
  conversationId: string;
  turnIndex: number;
  linked: Array<{
    episodeNumber: number;
    lineageId: string;
    snapshotId: string | null;
    parentSnapshotId: string | null;
  }>;
  unlinkedEpisodeNumbers: number[];
}

function readAttr(node: TiptapNode, key: string): string | null {
  const value = node.attrs?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function setAttr(node: TiptapNode, key: string, value: string | null): void {
  node.attrs = node.attrs ?? {};
  if (value) node.attrs[key] = value;
  else delete node.attrs[key];
}

function newSectionUid(): string {
  return `anwsec_${nanoid(12)}`;
}

function recordFromJson(value: string | null | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function plotLabSessionIdFrom(lineageRunId: string | null | undefined, metadata: Record<string, unknown>): string | null {
  if (typeof metadata.plotLabSessionId === "string" && metadata.plotLabSessionId.trim()) return metadata.plotLabSessionId;
  const match = lineageRunId?.match(/^(.+):episode:\d+$/);
  return match?.[1] ?? null;
}

function parseDoc(contentJson: string | null): ParsedDoc | null {
  if (!contentJson) return null;
  try {
    const parsed = JSON.parse(contentJson) as ParsedDoc;
    return parsed?.type === "doc" ? parsed : null;
  } catch {
    return null;
  }
}

function textOf(node: TiptapNode): string {
  if (typeof node.text === "string") return node.text;
  if (!node.content) return "";
  return node.content.map(textOf).join("");
}

function taggedLine(node: TiptapNode): string | null {
  if (node.type === "heading") {
    const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
    const text = textOf(node).trim();
    return text ? `[H${level}] ${text}` : null;
  }
  if (node.type === "paragraph") {
    const text = textOf(node).trim();
    return text ? `[P] ${text}` : null;
  }
  if (node.type === "orderedList" || node.type === "bulletList") {
    const tag = node.type === "orderedList" ? "[OL]" : "[UL]";
    const lines: string[] = [];
    for (const item of node.content ?? []) {
      const text = textOf(item).trim();
      if (text) lines.push(`${tag} ${text}`);
    }
    return lines.join("\n") || null;
  }
  return null;
}

function stripStructuralTags(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/^\[(?:H[1-6]|P|UL|OL)\]\s*/, ""))
    .join("\n")
    .trim();
}

export function normalizeComparableText(text: string): string {
  return stripStructuralTags(text)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function countDialogueLines(text: string): number {
  return text
    .split("\n")
    .filter((line) => /\b[A-Z][A-Z0-9 .'\-()]*:\s*["“]/.test(line)).length;
}

function countVisualBeats(text: string): number {
  return text.split("\n").filter((line) => /\bVisual\s*:/i.test(line)).length;
}

function countVoiceoverLines(text: string): number {
  return text.split("\n").filter((line) => /\bV\.?O\.?\b/i.test(line)).length;
}

function buildMetadata(text: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dialogueLines: countDialogueLines(text),
    visualBeats: countVisualBeats(text),
    voiceoverLines: countVoiceoverLines(text),
    lineCount: text.split("\n").filter((line) => line.trim()).length,
    ...extra,
  };
}

function comparableBodyForMatch(text: string): string {
  const lines = normalizeComparableText(text).split("\n");
  if (/^episode\s+\d+\b/i.test(lines[0] ?? "")) lines.shift();
  return lines.join("\n").trim();
}

function tokenSetForMatch(text: string): Set<string> {
  return new Set(
    comparableBodyForMatch(text)
      .toLowerCase()
      .replace(/[^a-z0-9' ]+/g, " ")
      .split(/\s+/)
      .filter((token) => token.length > 2)
  );
}

function diceSimilarity(a: string, b: string): number {
  const left = tokenSetForMatch(a);
  const right = tokenSetForMatch(b);
  if (left.size < 40 || right.size < 40) return 0;
  let overlap = 0;
  for (const token of left) {
    if (right.has(token)) overlap++;
  }
  return (2 * overlap) / (left.size + right.size);
}

function isEpisodeHeading(node: TiptapNode): boolean {
  if (node.type !== "heading") return false;
  const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
  if (level > 3) return false;
  return parseEpisodeHeading(textOf(node).trim()) != null;
}

export function ensureEpisodeSectionUids(contentJson: string | null): LineageContentResult {
  const doc = parseDoc(contentJson);
  if (!doc?.content) return { contentJson, changed: false };

  let changed = false;
  const seen = new Set<string>();
  for (const node of doc.content) {
    if (!isEpisodeHeading(node)) continue;
    const existing = readAttr(node, "anwSectionUid");
    if (!existing || seen.has(existing)) {
      const uid = newSectionUid();
      setAttr(node, "anwSectionUid", uid);
      seen.add(uid);
      changed = true;
    } else {
      seen.add(existing);
    }
  }

  return { contentJson: changed ? JSON.stringify(doc) : contentJson, changed };
}

function extractEpisodeSections(contentJson: string | null): ExtractedSection[] {
  const doc = parseDoc(contentJson);
  if (!doc?.content) return [];

  const sections: ExtractedSection[] = [];
  let current:
    | {
        heading: TiptapNode;
        episodeNumber: number | null;
        episodeTitle: string;
        lines: string[];
      }
    | null = null;

  const flush = () => {
    if (!current) return;
    const taggedText = current.lines.join("\n").trim();
    const bodyText = stripStructuralTags(current.lines.slice(1).join("\n")).trim();
    const textRaw = stripStructuralTags(taggedText);
    if (bodyText && textRaw) {
      sections.push({
        episodeNumber: current.episodeNumber,
        episodeTitle: current.episodeTitle,
        sectionUid: readAttr(current.heading, "anwSectionUid"),
        spineId: readAttr(current.heading, "anwSpineId"),
        spineRevisionId: readAttr(current.heading, "anwSpineRevisionId"),
        generationRunId: readAttr(current.heading, "anwGenerationRunId"),
        positionIndex: sections.length,
        textRaw,
        metadata: buildMetadata(textRaw, {
          parser: "tiptap_episode_sections",
          structuralTagsStripped: true,
          taggedTextLength: taggedText.length,
        }),
      });
    }
    current = null;
  };

  for (const node of doc.content) {
    if (node.type === "heading") {
      const parsed = parseEpisodeHeading(textOf(node).trim());
      if (parsed) {
        flush();
        current = {
          heading: node,
          episodeNumber: parsed.episodeNumber,
          episodeTitle: parsed.title,
          lines: [taggedLine(node) ?? ""],
        };
        continue;
      }
      flush();
      continue;
    }
    if (current) {
      const line = taggedLine(node);
      if (line) current.lines.push(line);
    }
  }
  flush();
  return sections;
}

async function latestSpineRevisionId(input: {
  spineId: string;
  textHash?: string;
}): Promise<string | null> {
  const where = input.textHash
    ? and(eq(storySpineRevisions.spineId, input.spineId), eq(storySpineRevisions.textHash, input.textHash))
    : eq(storySpineRevisions.spineId, input.spineId);
  const rows = await db
    .select({ id: storySpineRevisions.id })
    .from(storySpineRevisions)
    .where(where)
    .orderBy(desc(storySpineRevisions.createdAt))
    .limit(1);
  return rows[0]?.id ?? null;
}

async function findOrCreateSpine(input: {
  documentId: string;
  tabId?: string | null;
  sectionUid?: string | null;
  episodeNumber?: number | null;
  episodeTitle?: string | null;
  positionIndex?: number | null;
}): Promise<string> {
  const now = new Date();
  if (input.sectionUid) {
    const existing = await db
      .select({ id: storySpines.id })
      .from(storySpines)
      .where(
        and(
          eq(storySpines.documentId, input.documentId),
          eq(storySpines.sourceSectionUid, input.sectionUid)
        )
      )
      .limit(1);
    if (existing[0]?.id) {
      await db
        .update(storySpines)
        .set({
          sourceTabId: input.tabId ?? null,
          currentEpisodeNumber: input.episodeNumber ?? null,
          currentTitle: input.episodeTitle ?? null,
          currentPositionIndex: input.positionIndex ?? null,
          status: "active",
          updatedAt: now,
          lastSeenAt: now,
        })
        .where(eq(storySpines.id, existing[0].id));
      return existing[0].id;
    }
  }

  const id = nanoid(12);
  await db.insert(storySpines).values({
    id,
    documentId: input.documentId,
    sourceTabId: input.tabId ?? null,
    sourceSectionUid: input.sectionUid ?? null,
    initialEpisodeNumber: input.episodeNumber ?? null,
    initialTitle: input.episodeTitle ?? null,
    currentEpisodeNumber: input.episodeNumber ?? null,
    currentTitle: input.episodeTitle ?? null,
    currentPositionIndex: input.positionIndex ?? null,
    status: "active",
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
  });
  return id;
}

async function ensureSpineRevision(input: {
  spineId: string;
  documentId: string;
  tabId?: string | null;
  sectionUid?: string | null;
  episodeNumber?: number | null;
  episodeTitle?: string | null;
  positionIndex?: number | null;
  textRaw: string;
  snapshotKind?: "plot_saved" | "plot_selected" | "plot_replaced" | "tombstone";
  createdBy?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const textComparable = normalizeComparableText(input.textRaw);
  const hash = contentHash(textComparable);
  const existing = await latestSpineRevisionId({ spineId: input.spineId, textHash: hash });
  if (existing) return existing;

  const id = nanoid(12);
  await db.insert(storySpineRevisions).values({
    id,
    spineId: input.spineId,
    documentId: input.documentId,
    tabId: input.tabId ?? null,
    sectionUid: input.sectionUid ?? null,
    episodeNumber: input.episodeNumber ?? null,
    episodeTitle: input.episodeTitle ?? null,
    positionIndex: input.positionIndex ?? null,
    textRaw: input.textRaw.trim(),
    textComparable,
    textHash: hash,
    textLength: input.textRaw.trim().length,
    snapshotKind: input.snapshotKind ?? "plot_saved",
    metadataJson: JSON.stringify(input.metadata ?? {}),
    createdBy: input.createdBy ?? null,
    createdAt: new Date(),
  });
  return id;
}

export async function captureMicrodramaPlotSpines(input: {
  documentId: string;
  tabId: string;
  contentJson: string | null;
  createdBy: string;
  revisionMetadata?: Record<string, unknown>;
  captureFinalSnapshots?: boolean;
  sourceId?: string | null;
}): Promise<LineageContentResult & { sectionsSeen: number; revisionsCreatedOrMatched: number }> {
  const ensured = ensureEpisodeSectionUids(input.contentJson);
  const doc = parseDoc(ensured.contentJson);
  if (!doc?.content) return { ...ensured, sectionsSeen: 0, revisionsCreatedOrMatched: 0 };

  const seenSpines: string[] = [];
  let sectionsSeen = 0;
  let revisionsCreatedOrMatched = 0;
  let changed = ensured.changed;
  let currentHeading: TiptapNode | null = null;
  let currentLines: string[] = [];
  let currentNumber: number | null = null;
  let currentTitle = "";

  const flush = async () => {
    if (!currentHeading) return;
    const textRaw = stripStructuralTags(currentLines.join("\n"));
    const bodyTextRaw = stripStructuralTags(currentLines.slice(1).join("\n"));
    if (!textRaw) return;
    const sectionUid = readAttr(currentHeading, "anwSectionUid");
    const positionIndex = sectionsSeen++;
    const spineId = await findOrCreateSpine({
      documentId: input.documentId,
      tabId: input.tabId,
      sectionUid,
      episodeNumber: currentNumber,
      episodeTitle: currentTitle,
      positionIndex,
    });
    if (readAttr(currentHeading, "anwSpineId") !== spineId) {
      setAttr(currentHeading, "anwSpineId", spineId);
      changed = true;
    }
    seenSpines.push(spineId);
    const spineRevisionId = await ensureSpineRevision({
      spineId,
      documentId: input.documentId,
      tabId: input.tabId,
      sectionUid,
      episodeNumber: currentNumber,
      episodeTitle: currentTitle,
      positionIndex,
      textRaw,
      snapshotKind: "plot_saved",
      createdBy: input.createdBy,
      metadata: { source: "microdrama_plots_save", ...(input.revisionMetadata ?? {}) },
    });
    if (readAttr(currentHeading, "anwSpineRevisionId") !== spineRevisionId) {
      setAttr(currentHeading, "anwSpineRevisionId", spineRevisionId);
      changed = true;
    }
    if (input.captureFinalSnapshots) {
      const savedTextHash = contentHash(normalizeComparableText(bodyTextRaw || textRaw));
      const acceptedParentBase = () => db
        .select({
          id: contentTextSnapshots.id,
          lineageId: contentTextSnapshots.lineageId,
          labRunId: contentTextSnapshots.labRunId,
          metadataJson: contentTextSnapshots.metadataJson,
          snapshotKind: contentTextSnapshots.snapshotKind,
        })
        .from(contentTextSnapshots)
        .innerJoin(plotLabOutputs, eq(plotLabOutputs.jobId, contentTextSnapshots.sourceId));
      const exactAcceptedParent = currentNumber == null
        ? []
        : await acceptedParentBase()
            .where(and(
              eq(contentTextSnapshots.documentId, input.documentId),
              eq(contentTextSnapshots.artifactType, "plot_lab_plot"),
              eq(contentTextSnapshots.episodeNumber, currentNumber),
              eq(contentTextSnapshots.textHash, savedTextHash),
              eq(contentTextSnapshots.snapshotStatus, "active"),
              isNotNull(plotLabOutputs.acceptedAt)
            ))
            .orderBy(desc(plotLabOutputs.acceptedAt), desc(contentTextSnapshots.createdAt), sql`content_text_snapshots.rowid desc`)
            .limit(1);
      const acceptedParent = exactAcceptedParent[0]
        ? exactAcceptedParent
        : currentNumber == null
          ? []
          : await acceptedParentBase()
              .where(and(
                eq(contentTextSnapshots.documentId, input.documentId),
                eq(contentTextSnapshots.artifactType, "plot_lab_plot"),
                eq(contentTextSnapshots.episodeNumber, currentNumber),
                eq(contentTextSnapshots.snapshotStatus, "active"),
                isNotNull(plotLabOutputs.acceptedAt)
              ))
              .orderBy(desc(plotLabOutputs.acceptedAt), desc(contentTextSnapshots.createdAt), sql`content_text_snapshots.rowid desc`)
              .limit(1);
      const existingLineages = currentNumber == null
        ? []
        : await db
            .select({ id: contentLineages.id })
            .from(contentLineages)
            .where(
              and(
                eq(contentLineages.documentId, input.documentId),
                eq(contentLineages.artifactType, "plot_lab_plot"),
                eq(contentLineages.currentNumber, currentNumber),
                eq(contentLineages.status, "active")
              )
            )
            .orderBy(desc(contentLineages.updatedAt), sql`rowid desc`);
      const lineageId = acceptedParent[0]?.lineageId ?? existingLineages[0]?.id ?? null;
      const latestLineageParent = lineageId
        ? await db
            .select({
              id: contentTextSnapshots.id,
              labRunId: contentTextSnapshots.labRunId,
              metadataJson: contentTextSnapshots.metadataJson,
              snapshotKind: contentTextSnapshots.snapshotKind,
            })
            .from(contentTextSnapshots)
            .where(eq(contentTextSnapshots.lineageId, lineageId))
            .orderBy(desc(contentTextSnapshots.createdAt), sql`rowid desc`)
            .limit(1)
        : [];
      const parent = latestLineageParent[0]?.snapshotKind === "final_saved"
        ? latestLineageParent
        : acceptedParent[0]
          ? acceptedParent
          : latestLineageParent;
      const parentMetadata = recordFromJson(parent[0]?.metadataJson);
      const plotLabSessionId = plotLabSessionIdFrom(parent[0]?.labRunId, parentMetadata);
      await captureTextSnapshot({
        lineageId,
        documentId: input.documentId,
        tabId: input.tabId,
        artifactType: "plot_lab_plot",
        sourceSurface: "microdrama_plots",
        snapshotKind: "final_saved",
        createdBy: input.createdBy,
        textRaw,
        episodeNumber: currentNumber,
        episodeTitle: currentTitle,
        sectionUid,
        spineId,
        spineRevisionId,
        positionIndex,
        sourceId: `${input.sourceId ?? "microdrama_plots"}:${spineRevisionId}`,
        labRunId: parent[0]?.labRunId ?? null,
        parentSnapshotId: parent[0]?.id ?? null,
        matchConfidence: lineageId ? "high" : "medium",
        matchReason: exactAcceptedParent[0]
          ? "microdrama_plot_exact_accepted_output"
          : acceptedParent[0]
            ? "microdrama_plot_latest_accepted_output"
            : lineageId
              ? "microdrama_plot_episode_identity"
              : "microdrama_plot_spine_identity",
        metadata: {
          source: "microdrama_plots_save",
          finalAcceptance: true,
          plotLabSessionId,
          studioConversationId: typeof parentMetadata.studioConversationId === "string" ? parentMetadata.studioConversationId : null,
          studioAssistantMessageId: typeof parentMetadata.studioAssistantMessageId === "string" ? parentMetadata.studioAssistantMessageId : null,
          ...(input.revisionMetadata ?? {}),
        },
      });
    }
    revisionsCreatedOrMatched += 1;
  };

  for (const node of doc.content) {
    if (node.type === "heading") {
      await flush();
      const parsed = parseEpisodeHeading(textOf(node).trim());
      if (parsed) {
        currentHeading = node;
        currentNumber = parsed.episodeNumber;
        currentTitle = parsed.title;
        currentLines = [taggedLine(node) ?? ""];
      } else {
        currentHeading = null;
        currentLines = [];
      }
      continue;
    }
    if (currentHeading) {
      const line = taggedLine(node);
      if (line) currentLines.push(line);
    }
  }
  await flush();

  if (seenSpines.length > 0) {
    await db
      .update(storySpines)
      .set({ status: "deleted", updatedAt: new Date() })
      .where(
        and(
          eq(storySpines.documentId, input.documentId),
          eq(storySpines.sourceTabId, input.tabId),
          notInArray(storySpines.id, seenSpines)
        )
      );
  }

  return {
    contentJson: changed ? JSON.stringify(doc) : ensured.contentJson,
    changed,
    sectionsSeen,
    revisionsCreatedOrMatched,
  };
}

async function findOrCreateLineage(input: {
  lineageId?: string | null;
  documentId: string;
  tabId?: string | null;
  artifactType: ArtifactType;
  episodeNumber?: number | null;
  episodeTitle?: string | null;
  sectionUid?: string | null;
  spineId?: string | null;
  generationRunId?: string | null;
}): Promise<string> {
  const now = new Date();
  const numberValue = input.episodeNumber ?? null;

  if (input.lineageId) {
    const exact = await db
      .select({
        id: contentLineages.id,
        sectionUid: contentLineages.sectionUid,
        spineId: contentLineages.spineId,
        generationRunId: contentLineages.generationRunId,
      })
      .from(contentLineages)
      .where(
        and(
          eq(contentLineages.id, input.lineageId),
          eq(contentLineages.documentId, input.documentId),
          eq(contentLineages.artifactType, input.artifactType),
          eq(contentLineages.status, "active")
        )
      )
      .limit(1);
    if (exact[0]) {
      await db
        .update(contentLineages)
        .set({
          tabId: input.tabId ?? null,
          currentNumber: numberValue,
          currentTitle: input.episodeTitle ?? null,
          sectionUid: input.sectionUid ?? exact[0].sectionUid ?? null,
          spineId: input.spineId ?? exact[0].spineId ?? null,
          generationRunId: input.generationRunId ?? exact[0].generationRunId ?? null,
          updatedAt: now,
          lastSeenAt: now,
        })
        .where(eq(contentLineages.id, exact[0].id));
      return exact[0].id;
    }
  }

  const candidates = [];
  if (input.generationRunId) {
    candidates.push(
      and(
        eq(contentLineages.documentId, input.documentId),
        eq(contentLineages.artifactType, input.artifactType),
        eq(contentLineages.generationRunId, input.generationRunId),
        eq(contentLineages.status, "active")
      )
    );
  }
  if (input.spineId) {
    candidates.push(
      and(
        eq(contentLineages.documentId, input.documentId),
        eq(contentLineages.artifactType, input.artifactType),
        eq(contentLineages.spineId, input.spineId),
        eq(contentLineages.status, "active")
      )
    );
  }
  if (input.sectionUid) {
    candidates.push(
      and(
        eq(contentLineages.documentId, input.documentId),
        eq(contentLineages.artifactType, input.artifactType),
        eq(contentLineages.sectionUid, input.sectionUid),
        eq(contentLineages.status, "active")
      )
    );
  }
  if (numberValue != null && !input.generationRunId && !input.spineId && !input.sectionUid) {
    candidates.push(
      and(
        eq(contentLineages.documentId, input.documentId),
        eq(contentLineages.artifactType, input.artifactType),
        eq(contentLineages.currentNumber, numberValue),
        eq(contentLineages.status, "active")
      )
    );
  }

  for (const where of candidates) {
    if (!where) continue;
    const existing = await db
      .select({
        id: contentLineages.id,
        sectionUid: contentLineages.sectionUid,
        spineId: contentLineages.spineId,
        generationRunId: contentLineages.generationRunId,
      })
      .from(contentLineages)
      .where(where)
      .limit(1);
    if (existing[0]?.id) {
      await db
        .update(contentLineages)
        .set({
          tabId: input.tabId ?? null,
          currentNumber: numberValue,
          currentTitle: input.episodeTitle ?? null,
          sectionUid: input.sectionUid ?? existing[0].sectionUid ?? null,
          spineId: input.spineId ?? existing[0].spineId ?? null,
          generationRunId: input.generationRunId ?? existing[0].generationRunId ?? null,
          updatedAt: now,
          lastSeenAt: now,
        })
        .where(eq(contentLineages.id, existing[0].id));
      return existing[0].id;
    }
  }

  const id = nanoid(12);
  await db.insert(contentLineages).values({
    id,
    documentId: input.documentId,
    tabId: input.tabId ?? null,
    artifactType: input.artifactType,
    currentNumber: numberValue,
    currentTitle: input.episodeTitle ?? null,
    sectionUid: input.sectionUid ?? null,
    spineId: input.spineId ?? null,
    generationRunId: input.generationRunId ?? null,
    status: "active",
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
  });
  return id;
}

export async function createOrReuseGenerationRun(input: {
  documentId: string;
  createdBy: string;
  labRunId?: string | null;
  targetPlotText?: string | null;
  targetPlotSectionUid?: string | null;
  targetPlotSpineId?: string | null;
  targetPlotSpineRevisionId?: string | null;
  baseTargetPlotSpineRevisionId?: string | null;
  targetEpisodeNumber?: number | null;
  targetTitle?: string | null;
  selectedContext?: unknown;
  writerInstruction?: string | null;
  modelId?: string | null;
  promptMode?: string | null;
}): Promise<{ generationRunId: string; spineId: string | null; spineRevisionId: string | null }> {
  const id = input.labRunId?.trim() || nanoid(12);
  const existing = await db.select({ id: generationRuns.id, spineId: generationRuns.spineId, spineRevisionId: generationRuns.spineRevisionId }).from(generationRuns).where(eq(generationRuns.id, id)).limit(1);
  if (existing[0]) {
    return {
      generationRunId: existing[0].id,
      spineId: existing[0].spineId ?? null,
      spineRevisionId: existing[0].spineRevisionId ?? null,
    };
  }

  let spineId: string | null = null;
  let spineRevisionId: string | null = null;
  if (input.targetPlotSpineId && input.targetPlotSpineRevisionId) {
    const exactRevision = await db
      .select({ id: storySpineRevisions.id })
      .from(storySpineRevisions)
      .where(
        and(
          eq(storySpineRevisions.id, input.targetPlotSpineRevisionId),
          eq(storySpineRevisions.spineId, input.targetPlotSpineId),
          eq(storySpineRevisions.documentId, input.documentId)
        )
      )
      .limit(1);
    if (!exactRevision[0]) {
      throw new Error("Selected plot lineage revision does not belong to this document.");
    }
    spineId = input.targetPlotSpineId;
    spineRevisionId = input.targetPlotSpineRevisionId;
  } else if (input.targetPlotText?.trim()) {
    spineId = await findOrCreateSpine({
      documentId: input.documentId,
      sectionUid: input.targetPlotSectionUid ?? null,
      episodeNumber: input.targetEpisodeNumber ?? null,
      episodeTitle: input.targetTitle ?? null,
      positionIndex: null,
    });
    spineRevisionId = await ensureSpineRevision({
      spineId,
      documentId: input.documentId,
      sectionUid: input.targetPlotSectionUid ?? null,
      episodeNumber: input.targetEpisodeNumber ?? null,
      episodeTitle: input.targetTitle ?? null,
      textRaw: input.targetPlotText,
      snapshotKind: "plot_selected",
      createdBy: input.createdBy,
      metadata: {
        source: "predefined_lab_generation_run",
        workingCopy: true,
        baseTargetPlotSpineRevisionId: input.baseTargetPlotSpineRevisionId ?? null,
      },
    });
  }

  const instruction = input.writerInstruction?.trim() ?? "";
  await db.insert(generationRuns).values({
    id,
    documentId: input.documentId,
    spineId,
    spineRevisionId,
    sourceSurface: "predefined_lab",
    targetEpisodeNumber: input.targetEpisodeNumber ?? null,
    targetTitle: input.targetTitle ?? null,
    writerInstructionHash: instruction ? contentHash(normalizeComparableText(instruction)) : null,
    writerInstructionLength: instruction.length,
    selectedContextJson: JSON.stringify(input.selectedContext ?? null),
    modelId: input.modelId ?? null,
    promptMode: input.promptMode ?? null,
    createdBy: input.createdBy,
    createdAt: new Date(),
  });

  return { generationRunId: id, spineId, spineRevisionId };
}

async function resolveGeneratedLineageByContent(input: TextSnapshotInput, textRaw: string): Promise<TextSnapshotInput> {
  let resolved = input;
  if (resolved.spineRevisionId) {
    const revision = await db
      .select({ spineId: storySpineRevisions.spineId })
      .from(storySpineRevisions)
      .where(and(eq(storySpineRevisions.id, resolved.spineRevisionId), eq(storySpineRevisions.documentId, resolved.documentId)))
      .limit(1);
    if (revision[0]) {
      resolved = { ...resolved, spineId: resolved.spineId ?? revision[0].spineId };
    } else {
      resolved = {
        ...resolved,
        spineRevisionId: null,
        matchReason: "stale_spine_revision_attr",
        metadata: { ...(resolved.metadata ?? {}), staleSpineRevisionId: input.spineRevisionId },
      };
    }
  }
  if (resolved.generationRunId && (!resolved.spineId || !resolved.spineRevisionId)) {
    const run = await db
      .select({ spineId: generationRuns.spineId, spineRevisionId: generationRuns.spineRevisionId })
      .from(generationRuns)
      .where(and(eq(generationRuns.id, resolved.generationRunId), eq(generationRuns.documentId, resolved.documentId)))
      .limit(1);
    if (run[0]) {
      resolved = {
        ...resolved,
        spineId: resolved.spineId ?? run[0].spineId ?? null,
        spineRevisionId: resolved.spineRevisionId ?? run[0].spineRevisionId ?? null,
        matchConfidence: resolved.matchConfidence ?? "high",
        matchReason: resolved.matchReason === "stale_spine_revision_attr" ? "generation_run_recovered_stale_revision" : resolved.matchReason ?? "generation_run_identity",
      };
    }
    // A supplied run ID is authoritative even when an older row is incomplete.
    // Never replace it with a similarity match from another generation.
    return resolved;
  }
  if (
    resolved.artifactType !== "predefined_episode" ||
    !["final_saved", "final_export"].includes(resolved.snapshotKind) ||
    resolved.spineRevisionId ||
    !textRaw.trim()
  ) {
    return resolved;
  }

  const comparableHash = contentHash(normalizeComparableText(textRaw));
  const rows = await db
    .select({
      id: contentTextSnapshots.id,
      lineageId: contentTextSnapshots.lineageId,
      textRaw: contentTextSnapshots.textRaw,
      textHash: contentTextSnapshots.textHash,
      episodeNumber: contentTextSnapshots.episodeNumber,
      episodeTitle: contentTextSnapshots.episodeTitle,
      sectionUid: contentTextSnapshots.sectionUid,
      spineId: contentTextSnapshots.spineId,
      spineRevisionId: contentTextSnapshots.spineRevisionId,
      generationRunId: contentTextSnapshots.generationRunId,
    })
    .from(contentTextSnapshots)
    .where(
      and(
        eq(contentTextSnapshots.documentId, resolved.documentId),
        eq(contentTextSnapshots.artifactType, resolved.artifactType),
        eq(contentTextSnapshots.snapshotKind, "first_generation")
      )
    )
    .orderBy(desc(contentTextSnapshots.createdAt))
    .limit(50);

  let best:
    | ((typeof rows)[number] & {
        score: number;
      })
    | null = null;

  for (const row of rows) {
    if (!row.generationRunId && !row.spineId) continue;
    if (resolved.spineId && row.spineId !== resolved.spineId) continue;
    const score = row.textHash === comparableHash ? 1 : diceSimilarity(row.textRaw, textRaw);
    if (!best || score > best.score) best = { ...row, score };
  }

  if (!best || best.score < 0.92) return resolved;

  return {
    ...resolved,
    spineId: resolved.spineId ?? best.spineId ?? null,
    spineRevisionId: best.spineRevisionId ?? resolved.spineRevisionId ?? null,
    generationRunId: resolved.generationRunId ?? best.generationRunId ?? null,
    matchConfidence: "high",
    matchReason: `content_similarity:${best.score.toFixed(3)}:first_generation:${best.id}`,
    metadata: {
      ...(resolved.metadata ?? {}),
      lineageContentMatch: {
        firstGenerationSnapshotId: best.id,
        firstGenerationLineageId: best.lineageId,
        firstGenerationEpisodeNumber: best.episodeNumber,
        firstGenerationEpisodeTitle: best.episodeTitle,
        firstGenerationSectionUid: best.sectionUid,
        score: Number(best.score.toFixed(3)),
      },
    },
  };
}

function studioEpisodeSections(content: string): Array<{
  episodeNumber: number;
  episodeTitle: string;
  textRaw: string;
  positionIndex: number;
}> {
  const sections: Array<{ episodeNumber: number; episodeTitle: string; textRaw: string; positionIndex: number }> = [];
  let current: { episodeNumber: number; episodeTitle: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const textRaw = stripStructuralTags(current.lines.join("\n"));
    if (textRaw) {
      sections.push({
        episodeNumber: current.episodeNumber,
        episodeTitle: current.episodeTitle,
        textRaw,
        positionIndex: sections.length,
      });
    }
    current = null;
  };
  for (const rawLine of content.replaceAll("\r\n", "\n").split("\n")) {
    const line = rawLine.trim();
    const heading = line.match(/^(?:\[H3\]\s*|###\s*)?Episode\s+(\d+)\s*(?::|-)?\s*(.*)$/i);
    if (heading) {
      flush();
      current = {
        episodeNumber: Number(heading[1]),
        episodeTitle: heading[2]?.trim() || `Episode ${heading[1]}`,
        lines: [line],
      };
    } else if (current) {
      current.lines.push(line);
    }
  }
  flush();
  return sections;
}

export async function captureStudioPlotSnapshots(input: {
  documentId: string;
  createdBy: string;
  assistantMessageId: string;
  userMessageId: string;
  conversationId: string;
  turnIndex: number;
  textRaw: string;
  modelId?: string | null;
  promptTemplateId?: string | null;
  promptTemplateHash?: string | null;
  contextReceipt?: unknown;
}): Promise<StudioPlotLineageReceipt> {
  const receipt: StudioPlotLineageReceipt = {
    conversationId: input.conversationId,
    turnIndex: input.turnIndex,
    linked: [],
    unlinkedEpisodeNumbers: [],
  };
  for (const section of studioEpisodeSections(input.textRaw)) {
    const lineages = await db
      .select({
        id: contentLineages.id,
        tabId: contentLineages.tabId,
        sectionUid: contentLineages.sectionUid,
        spineId: contentLineages.spineId,
        generationRunId: contentLineages.generationRunId,
      })
      .from(contentLineages)
      .where(
        and(
          eq(contentLineages.documentId, input.documentId),
          eq(contentLineages.artifactType, "plot_lab_plot"),
          eq(contentLineages.currentNumber, section.episodeNumber),
          eq(contentLineages.status, "active")
        )
      )
      .orderBy(desc(contentLineages.updatedAt), sql`rowid desc`);
    const lineage = lineages[0];
    if (!lineage) {
      receipt.unlinkedEpisodeNumbers.push(section.episodeNumber);
      continue;
    }
    const parent = await db
      .select({
        id: contentTextSnapshots.id,
        labRunId: contentTextSnapshots.labRunId,
        metadataJson: contentTextSnapshots.metadataJson,
      })
      .from(contentTextSnapshots)
      .where(eq(contentTextSnapshots.lineageId, lineage.id))
      .orderBy(desc(contentTextSnapshots.createdAt), sql`rowid desc`)
      .limit(1);
    const parentMetadata = recordFromJson(parent[0]?.metadataJson);
    const lineageRunId = parent[0]?.labRunId ?? input.conversationId;
    const plotLabSessionId = plotLabSessionIdFrom(lineageRunId, parentMetadata);
    const captured = await captureTextSnapshot({
      lineageId: lineage.id,
      documentId: input.documentId,
      tabId: lineage.tabId,
      artifactType: "plot_lab_plot",
      sourceSurface: "ai_studio",
      snapshotKind: "interim_generation",
      createdBy: input.createdBy,
      textRaw: section.textRaw,
      episodeNumber: section.episodeNumber,
      episodeTitle: section.episodeTitle,
      sectionUid: lineage.sectionUid,
      spineId: lineage.spineId,
      generationRunId: lineage.generationRunId,
      positionIndex: section.positionIndex,
      sourceId: input.assistantMessageId,
      labRunId: lineageRunId,
      labTurnId: input.assistantMessageId,
      parentSnapshotId: parent[0]?.id ?? null,
      turnIndex: input.turnIndex,
      matchConfidence: "high",
      matchReason: "ai_studio_episode_identity",
      metadata: {
        source: "ai_studio",
        plotLabSessionId,
        studioConversationId: input.conversationId,
        studioUserMessageId: input.userMessageId,
        studioAssistantMessageId: input.assistantMessageId,
        modelId: input.modelId ?? null,
        promptTemplateId: input.promptTemplateId ?? null,
        promptTemplateHash: input.promptTemplateHash ?? null,
        contextReceipt: input.contextReceipt ?? null,
        author: "studio",
        mutationKind: "ai_revision",
      },
    });
    receipt.linked.push({
      episodeNumber: section.episodeNumber,
      lineageId: captured.lineageId,
      snapshotId: captured.snapshotId,
      parentSnapshotId: parent[0]?.id ?? null,
    });
  }
  return receipt;
}

export async function captureTextSnapshot(input: TextSnapshotInput): Promise<CaptureResult> {
  const textRaw = input.textRaw.trim();
  const resolvedInput = await resolveGeneratedLineageByContent(input, textRaw);
  const lineageId = await findOrCreateLineage({
    ...resolvedInput,
    lineageId: resolvedInput.lineageId,
  });
  const lineage = await db
    .select({
      sectionUid: contentLineages.sectionUid,
      spineId: contentLineages.spineId,
      generationRunId: contentLineages.generationRunId,
    })
    .from(contentLineages)
    .where(eq(contentLineages.id, lineageId))
    .limit(1);
  const effectiveSectionUid = resolvedInput.sectionUid ?? lineage[0]?.sectionUid ?? null;
  const effectiveSpineId = resolvedInput.spineId ?? lineage[0]?.spineId ?? null;
  const effectiveGenerationRunId = resolvedInput.generationRunId ?? lineage[0]?.generationRunId ?? null;
  if (!textRaw) {
    return {
      lineageId,
      snapshotId: null,
      skipped: true,
      reason: "empty",
      sectionUid: effectiveSectionUid,
      spineId: effectiveSpineId,
      spineRevisionId: resolvedInput.spineRevisionId ?? null,
      generationRunId: effectiveGenerationRunId,
      episodeNumber: resolvedInput.episodeNumber ?? null,
      episodeTitle: resolvedInput.episodeTitle ?? null,
    };
  }

  const textComparable = normalizeComparableText(textRaw);
  const hash = contentHash(textComparable);

  if (resolvedInput.snapshotKind === "first_generation" && resolvedInput.labRunId) {
    const existingFirst = await db
      .select({
        id: contentTextSnapshots.id,
        sectionUid: contentTextSnapshots.sectionUid,
        spineId: contentTextSnapshots.spineId,
        spineRevisionId: contentTextSnapshots.spineRevisionId,
        generationRunId: contentTextSnapshots.generationRunId,
      })
      .from(contentTextSnapshots)
      .where(
        and(
          eq(contentTextSnapshots.lineageId, lineageId),
          eq(contentTextSnapshots.snapshotKind, "first_generation"),
          eq(contentTextSnapshots.labRunId, resolvedInput.labRunId)
        )
      )
      .limit(1);
    if (existingFirst[0]?.id) {
      return {
        lineageId,
        snapshotId: existingFirst[0].id,
        skipped: true,
        reason: "first_generation_exists",
        textHash: hash,
        textLength: textRaw.length,
        sectionUid: existingFirst[0].sectionUid ?? effectiveSectionUid,
        spineId: existingFirst[0].spineId ?? effectiveSpineId,
        spineRevisionId: existingFirst[0].spineRevisionId ?? resolvedInput.spineRevisionId ?? null,
        generationRunId: existingFirst[0].generationRunId ?? effectiveGenerationRunId,
        episodeNumber: resolvedInput.episodeNumber ?? null,
        episodeTitle: resolvedInput.episodeTitle ?? null,
      };
    }
  }

  const latest = await db
    .select({
      id: contentTextSnapshots.id,
      textHash: contentTextSnapshots.textHash,
      sourceId: contentTextSnapshots.sourceId,
      sectionUid: contentTextSnapshots.sectionUid,
      spineId: contentTextSnapshots.spineId,
      spineRevisionId: contentTextSnapshots.spineRevisionId,
      generationRunId: contentTextSnapshots.generationRunId,
    })
    .from(contentTextSnapshots)
    .where(and(eq(contentTextSnapshots.lineageId, lineageId), eq(contentTextSnapshots.snapshotKind, resolvedInput.snapshotKind)))
    .orderBy(desc(contentTextSnapshots.createdAt))
    .limit(1);

  const sameExport = resolvedInput.snapshotKind !== "final_export" || !resolvedInput.sourceId || latest[0]?.sourceId === resolvedInput.sourceId;
  if (latest[0]?.textHash === hash && sameExport) {
    const enrichedSpineId = latest[0].spineId ?? effectiveSpineId;
    const enrichedSpineRevisionId = latest[0].spineRevisionId ?? resolvedInput.spineRevisionId ?? null;
    const enrichedGenerationRunId = latest[0].generationRunId ?? effectiveGenerationRunId;
    if (
      enrichedSpineId !== latest[0].spineId ||
      enrichedSpineRevisionId !== latest[0].spineRevisionId ||
      enrichedGenerationRunId !== latest[0].generationRunId
    ) {
      await db
        .update(contentTextSnapshots)
        .set({
          spineId: enrichedSpineId,
          spineRevisionId: enrichedSpineRevisionId,
          generationRunId: enrichedGenerationRunId,
        })
        .where(eq(contentTextSnapshots.id, latest[0].id));
    }
    return {
      lineageId,
      snapshotId: latest[0].id,
      skipped: true,
      reason: "duplicate",
      textHash: hash,
      textLength: textRaw.length,
      sectionUid: latest[0].sectionUid ?? effectiveSectionUid,
      spineId: enrichedSpineId,
      spineRevisionId: enrichedSpineRevisionId,
      generationRunId: enrichedGenerationRunId,
      episodeNumber: resolvedInput.episodeNumber ?? null,
      episodeTitle: resolvedInput.episodeTitle ?? null,
    };
  }

  const snapshotId = nanoid(12);
  const metadata = buildMetadata(textRaw, resolvedInput.metadata ?? {});
  await db.insert(contentTextSnapshots).values({
    id: snapshotId,
    lineageId,
    documentId: resolvedInput.documentId,
    tabId: resolvedInput.tabId ?? null,
    artifactType: resolvedInput.artifactType,
    sourceSurface: resolvedInput.sourceSurface,
    snapshotKind: resolvedInput.snapshotKind,
    snapshotStatus: "active",
    sourceId: resolvedInput.sourceId ?? null,
    labRunId: resolvedInput.labRunId ?? null,
    labTurnId: resolvedInput.labTurnId ?? null,
    parentSnapshotId: resolvedInput.parentSnapshotId ?? null,
    turnIndex: resolvedInput.turnIndex ?? null,
    episodeNumber: resolvedInput.episodeNumber ?? null,
    episodeTitle: resolvedInput.episodeTitle ?? null,
    sectionUid: effectiveSectionUid,
    spineId: effectiveSpineId,
    spineRevisionId: resolvedInput.spineRevisionId ?? null,
    generationRunId: effectiveGenerationRunId,
    positionIndex: resolvedInput.positionIndex ?? null,
    matchConfidence: resolvedInput.matchConfidence ?? (effectiveGenerationRunId || effectiveSpineId ? "medium" : "none"),
    matchReason: resolvedInput.matchReason ?? (effectiveGenerationRunId || effectiveSpineId ? "inherited_lineage" : null),
    textRaw,
    textComparable,
    textHash: hash,
    textLength: textRaw.length,
    metadataJson: JSON.stringify(metadata),
    createdBy: resolvedInput.createdBy,
    createdAt: resolvedInput.capturedAt ?? new Date(),
  });

  logEvent("content.lineage.snapshot.created", {
    documentId: resolvedInput.documentId,
    artifactType: resolvedInput.artifactType,
    sourceSurface: resolvedInput.sourceSurface,
    snapshotKind: resolvedInput.snapshotKind,
    lineageId,
    snapshotId,
    episodeNumber: resolvedInput.episodeNumber ?? null,
    sectionUid: effectiveSectionUid,
    spineId: effectiveSpineId,
    generationRunId: effectiveGenerationRunId,
    episodeTitle: resolvedInput.episodeTitle ?? null,
    textHash: hash,
  });

  return {
    lineageId,
    snapshotId,
    skipped: false,
    textHash: hash,
    textLength: textRaw.length,
    sectionUid: effectiveSectionUid,
    spineId: effectiveSpineId,
    spineRevisionId: resolvedInput.spineRevisionId ?? null,
    generationRunId: effectiveGenerationRunId,
    episodeNumber: resolvedInput.episodeNumber ?? null,
    episodeTitle: resolvedInput.episodeTitle ?? null,
  };
}

async function previousExportEvent(lineageId: string) {
  const rows = await db
    .select({ id: contentExportEvents.id, textHash: contentExportEvents.textHash })
    .from(contentExportEvents)
    .where(eq(contentExportEvents.lineageId, lineageId))
    .orderBy(desc(contentExportEvents.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function capturePredefinedTiptapSnapshots(input: {
  documentId: string;
  tabId: string;
  contentJson: string | null;
  sourceSurface: Extract<SourceSurface, "predefined_tab" | "handoff_export" | "comic_dash_sync">;
  snapshotKind: Extract<SnapshotKind, "final_saved" | "final_export">;
  createdBy: string;
  sourceId?: string | null;
  exportUrl?: string | null;
  capturedAt?: Date;
}): Promise<CaptureResult[]> {
  const episodes = extractEpisodeSections(input.contentJson);
  const results: CaptureResult[] = [];

  for (const episode of episodes) {
    const result = await captureTextSnapshot({
      documentId: input.documentId,
      tabId: input.tabId,
      artifactType: "predefined_episode",
      sourceSurface: input.sourceSurface,
      snapshotKind: input.snapshotKind,
      createdBy: input.createdBy,
      sourceId: input.sourceId ?? null,
      episodeNumber: episode.episodeNumber,
      episodeTitle: episode.episodeTitle,
      sectionUid: episode.sectionUid,
      spineId: episode.spineId,
      spineRevisionId: episode.spineRevisionId,
      generationRunId: episode.generationRunId,
      positionIndex: episode.positionIndex,
      matchConfidence: episode.generationRunId || episode.spineId || episode.sectionUid ? "high" : "medium",
      matchReason: episode.generationRunId ? "generation_run_attr" : episode.spineId ? "spine_attr" : episode.sectionUid ? "section_uid" : "episode_number_fallback",
      textRaw: episode.textRaw,
      metadata: episode.metadata,
      capturedAt: input.capturedAt,
    });
    results.push(result);

    if (input.sourceSurface === "handoff_export" && input.sourceId && result.textHash) {
      const previous = await previousExportEvent(result.lineageId);
      await db.insert(contentExportEvents).values({
        id: nanoid(12),
        documentId: input.documentId,
        exportId: input.sourceId,
        exportUrl: input.exportUrl ?? null,
        lineageId: result.lineageId,
        snapshotId: result.snapshotId,
        previousExportEventId: previous?.id ?? null,
        changedSincePreviousExport: previous ? previous.textHash !== result.textHash : true,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.episodeTitle,
        sectionUid: result.sectionUid ?? episode.sectionUid,
        spineId: result.spineId ?? episode.spineId,
        spineRevisionId: result.spineRevisionId ?? null,
        generationRunId: result.generationRunId ?? episode.generationRunId,
        positionIndex: episode.positionIndex,
        textHash: result.textHash,
        textLength: result.textLength ?? episode.textRaw.length,
        matchConfidence:
          result.generationRunId || result.spineId || result.sectionUid ? "high" : "medium",
        matchReason: result.generationRunId
          ? "generation_run"
          : result.spineId
            ? "spine"
            : result.sectionUid
              ? "section_uid"
              : "episode_number_fallback",
        createdBy: input.createdBy,
        createdAt: input.capturedAt ?? new Date(),
      });
    }
  }
  return results;
}
