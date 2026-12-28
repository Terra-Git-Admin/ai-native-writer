import { nanoid } from "nanoid";
import { db, getDb } from "@/lib/db";
import { tabs, handoffExports, comicDashEpisodeBindings, contentExportEvents, contentLineages, contentTextSnapshots, storySpineRevisions, documentVersions } from "@/lib/db/schema";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import {
  filterTiptapEpisodesByRange,
  parseCharacterEntities,
  parseH2Entities,
  parseSeriesOverview,
  parsePredefinedEpisodes,
  ensureEntitySectionUids,
  parseWriterEntityItems,
  type WriterEntityExportItem,
  type EpisodeRange,
} from "./tiptap-parser";
import type { EpisodeProductionFacts, ProductionClassification } from "@/lib/production-continuity";
import { capturePredefinedTiptapSnapshots, captureTextSnapshot, ensureEpisodeSectionUids } from "@/lib/lineage/content-lineage";
import { contentHash, logEvent } from "@/lib/saveTrace";
import { parseWriterDocument } from "@/lib/comic-dash-sync/sections";
import { resolveProductionFactsForExport } from "./production-facts-repair";

export interface WriterExportBaseSnapshot {
  contentJson: string | null;
  contentTagged: string;
  updatedAt: string | null;
}

export interface WriterExportPredefinedSnapshot extends WriterExportBaseSnapshot {
  productionFacts: EpisodeProductionFacts[];
  items: Array<{
    writerSectionUid: string;
    writerItemNumber: number;
    writerItemNameAtImport: string;
    positionIndex: number;
    title: string;
    contentJson: string;
    contentTagged: string;
    writerBaselineHash: string;
  }>;
}

export interface WriterExportEntitySnapshot extends WriterExportBaseSnapshot {
  entities: Array<{ name: string; description: string }>;
  items: WriterEntityExportItem[];
}

export interface WriterExportCharacterSnapshot extends Omit<WriterExportEntitySnapshot, "entities"> {
  entities: Array<{
    name: string;
    description: string;
    productionClassification: ProductionClassification | null;
  }>;
}

export interface WriterExport {
  exportId: string;
  documentId: string;
  exportedAt: string;
  version: 4;
  series: {
    title: string;
    summary: string;
    logline: string;
  };
  storyContext: {
    characters: WriterExportCharacterSnapshot;
    locations: WriterExportEntitySnapshot;
  };
  predefinedEpisodes: WriterExportPredefinedSnapshot;
  episodeRange: {
    from: number;
    to: number;
    availableEpisodes: number;
    selectedEpisodes: number;
    selectedEpisodeDetails: Array<{ episodeNumber: number; title: string }>;
  } | null;
}

export interface WriterExportOptions {
  episodeRange?: EpisodeRange;
}

export class EpisodeAlreadyHandedOffError extends Error {
  readonly code = "EPISODE_ALREADY_HANDED_OFF";

  constructor(readonly episodeNumbers: number[]) {
    super(`Episodes ${episodeNumbers.join(", ")} were already handed to Comic Dash. Export only new episodes.`);
  }
}

export async function buildExport(
  documentId: string,
  documentTitle: string,
  userId: string,
  requestBaseUrl?: string,
  options: WriterExportOptions = {}
): Promise<{ exportId: string; exportUrl: string; export: WriterExport }> {
  const allTabs = await db.query.tabs.findMany({
    where: eq(tabs.documentId, documentId),
    orderBy: [asc(tabs.position), asc(tabs.createdAt)],
  });

  const now = new Date();
  const preparedTabs: Array<{ id: string; before: string | null; content: string }> = [];
  for (const tab of allTabs) {
    const prepared = tab.type === "predefined_episodes"
      ? ensureEpisodeSectionUids(tab.content)
      : tab.type === "characters" || tab.type === "locations"
        ? ensureEntitySectionUids(tab.content, tab.type === "characters" ? "character" : "location")
        : { contentJson: tab.content, changed: false };
    if (!prepared.changed || !prepared.contentJson) continue;
    preparedTabs.push({ id: tab.id, before: tab.content, content: prepared.contentJson });
  }
  if (preparedTabs.length) {
    getDb().transaction((tx) => {
      for (const prepared of preparedTabs) {
        const changed = tx.update(tabs).set({ content: prepared.content, updatedAt: now }).where(and(
          eq(tabs.id, prepared.id),
          eq(tabs.documentId, documentId),
          prepared.before === null ? isNull(tabs.content) : eq(tabs.content, prepared.before)
        )).run();
        if (changed.changes !== 1) throw new Error("Writer content changed while the export was being prepared. Retry the export.");
        tx.insert(documentVersions).values({
          id: nanoid(12),
          documentId,
          tabId: prepared.id,
          content: prepared.content,
          createdBy: userId,
          createdAt: now,
        }).run();
      }
    });
    for (const prepared of preparedTabs) {
      const tab = allTabs.find((entry) => entry.id === prepared.id);
      if (tab) {
        tab.content = prepared.content;
        tab.updatedAt = now;
      }
    }
  }

  const findTab = (type: string) => allTabs.find((t) => t.type === type);

  const overviewTab = findTab("series_overview");
  const charactersTab = findTab("characters");
  const locationsTab = findTab("locations");
  const episodesTab = findTab("predefined_episodes");
  const plotsTab = findTab("microdrama_plots");
  const episodeRange = options.episodeRange;
  const allEpisodes = parsePredefinedEpisodes(episodesTab?.content ?? null);
  const selectedEpisodesContent = filterTiptapEpisodesByRange(
    episodesTab?.content ?? null,
    episodeRange
  );

  const { summary, logline } = parseSeriesOverview(overviewTab?.content ?? null);
  const selectedEpisodes = parsePredefinedEpisodes(selectedEpisodesContent);

  const expiresAt = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const exportId = nanoid();
  const predefinedItems = parseWriterDocument(selectedEpisodesContent, "predefined_episode").sections.flatMap((section) => {
    const episodeNumber = Number(section.key);
    if (!section.uid || !Number.isInteger(episodeNumber)) return [];
    const fragment = JSON.stringify({ type: "doc", content: section.nodes });
    return [{
      writerSectionUid: section.uid,
      writerItemNumber: episodeNumber,
      writerItemNameAtImport: section.name,
      positionIndex: section.position,
      title: section.name,
      contentJson: JSON.stringify(section.nodes),
      contentTagged: tiptapJsonToTagged(fragment),
      writerBaselineHash: section.hash,
    }];
  });
  if (!predefinedItems.length) {
    throw new Error("The selected range does not contain any saved episodes.");
  }
  const duplicateEpisodeNumbers = [...new Set(predefinedItems
    .map((item) => item.writerItemNumber)
    .filter((episodeNumber, index, values) => values.indexOf(episodeNumber) !== index))]
    .sort((left, right) => left - right);
  if (duplicateEpisodeNumbers.length) {
    throw new Error(`Episode numbers must be unique across the Writer document. Renumber duplicate episode${duplicateEpisodeNumbers.length === 1 ? "" : "s"}: ${duplicateEpisodeNumbers.join(", ")}.`);
  }

  const selectedUids = predefinedItems.map((item) => item.writerSectionUid);
  const existingBindings = await db.query.comicDashEpisodeBindings.findMany({
    where: and(
      eq(comicDashEpisodeBindings.documentId, documentId),
      inArray(comicDashEpisodeBindings.writerSectionUid, selectedUids)
    ),
  });
  if (existingBindings.length) {
    throw new EpisodeAlreadyHandedOffError(existingBindings.map((binding) => binding.episodeNumber).sort((a, b) => a - b));
  }
  const productionFacts = await resolveProductionFactsForExport({
    predefinedContentJson: episodesTab?.content ?? null,
    plotContentJson: plotsTab?.content ?? null,
    episodeNumbers: selectedEpisodes.map((episode) => episode.episodeNumber),
  });
  const predefinedEpisodes: WriterExportPredefinedSnapshot = {
    contentJson: selectedEpisodesContent,
    contentTagged: tiptapJsonToTagged(selectedEpisodesContent ?? null),
    productionFacts,
    updatedAt: episodesTab?.updatedAt.toISOString() ?? null,
    items: predefinedItems,
  };
  const entitySnapshot = (tab: typeof charactersTab, kind: "character" | "location"): WriterExportEntitySnapshot => ({
    contentJson: tab?.content ?? null,
    contentTagged: tiptapJsonToTagged(tab?.content ?? null),
    entities: parseH2Entities(tab?.content ?? null),
    updatedAt: tab?.updatedAt.toISOString() ?? null,
    items: parseWriterEntityItems(tab?.content ?? null, kind),
  });
  const characterSnapshot = (tab: typeof charactersTab): WriterExportCharacterSnapshot => ({
    contentJson: tab?.content ?? null,
    contentTagged: tiptapJsonToTagged(tab?.content ?? null),
    entities: parseCharacterEntities(tab?.content ?? null),
    updatedAt: tab?.updatedAt.toISOString() ?? null,
    items: parseWriterEntityItems(tab?.content ?? null, "character"),
  });

  const writerExport: WriterExport = {
    exportId,
    documentId,
    exportedAt: now.toISOString(),
    version: 4,
    series: { title: documentTitle, summary, logline },
    storyContext: {
      characters: characterSnapshot(charactersTab),
      locations: entitySnapshot(locationsTab, "location"),
    },
    predefinedEpisodes,
    episodeRange: episodeRange
      ? {
          from: episodeRange.from,
          to: episodeRange.to,
          availableEpisodes: allEpisodes.length,
          selectedEpisodes: selectedEpisodes.length,
          selectedEpisodeDetails: selectedEpisodes.map((episode) => ({
            episodeNumber: episode.episodeNumber,
            title: episode.title,
          })),
        }
      : null,
  };

  const exportJson = JSON.stringify(writerExport);

  logEvent("export.build.snapshot", {
    documentId,
    userId,
    exportId,
    mode: "saved_snapshot",
    episodeRange: writerExport.episodeRange,
    predefinedUpdatedAt: predefinedEpisodes.updatedAt,
    payloadBytes: exportJson.length,
    payloadHash: contentHash(exportJson),
    predefinedBytes: predefinedEpisodes.contentJson?.length ?? 0,
  });

  try {
    getDb().transaction((tx) => {
      if (episodesTab?.id) {
        const current = tx.select({ content: tabs.content }).from(tabs).where(and(
          eq(tabs.id, episodesTab.id),
          eq(tabs.documentId, documentId)
        )).get();
        if (!current || current.content !== episodesTab.content) {
          throw new Error("Writer content changed while the export was being created. Retry the export.");
        }
      }

      tx.insert(handoffExports).values({
        id: exportId,
        documentId,
        createdBy: userId,
        exportJson,
        createdAt: now,
        expiresAt,
      }).run();
      tx.insert(comicDashEpisodeBindings).values(predefinedItems.map((item) => ({
        id: `cdbind_${nanoid(16)}`,
        documentId,
        writerSectionUid: item.writerSectionUid,
        episodeNumber: item.writerItemNumber,
        importBatchId: exportId,
        writerBaselineHash: item.writerBaselineHash,
        writerMirrorHash: item.writerBaselineHash,
        createdAt: now,
        updatedAt: now,
      }))).run();
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (message.includes("uq_comic_dash_episode_binding_doc_uid") || message.includes("UNIQUE constraint failed")) {
      throw new EpisodeAlreadyHandedOffError(predefinedItems.map((item) => item.writerItemNumber));
    }
    throw cause;
  }

  const baseUrl =
    requestBaseUrl ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "https://writer.plotpix.ai";
  const exportUrl = `${baseUrl}/api/export/${exportId}`;

  if (episodesTab?.id && selectedEpisodesContent) {
    const captureResults = await capturePredefinedTiptapSnapshots({
      documentId,
      tabId: episodesTab.id,
      contentJson: selectedEpisodesContent,
      sourceSurface: "handoff_export",
      snapshotKind: "final_export",
      sourceId: exportId,
      exportUrl,
      createdBy: userId,
      capturedAt: now,
    });

    let plotSnapshotsCreated = 0;
    let plotSnapshotsSkipped = 0;
    let plotRevisionsRecovered = 0;
    const plotLineageGaps: Record<string, number> = {};
    const recordGap = (reason: string, result: (typeof captureResults)[number]) => {
      plotLineageGaps[reason] = (plotLineageGaps[reason] ?? 0) + 1;
      logEvent("export.build.plot_lineage_gap", {
        documentId,
        userId,
        exportId,
        reason,
        episodeNumber: result.episodeNumber ?? null,
        sectionUid: result.sectionUid ?? null,
        spineId: result.spineId ?? null,
        spineRevisionId: result.spineRevisionId ?? null,
        generationRunId: result.generationRunId ?? null,
      });
    };

    for (const result of captureResults) {
      const exportedEpisode = selectedEpisodes.find((episode) => episode.episodeNumber === result.episodeNumber);
      const exportedEpisodeNumber = exportedEpisode?.episodeNumber ?? result.episodeNumber ?? null;
      let revision = result.spineRevisionId
        ? await db.query.storySpineRevisions.findFirst({
            where: and(eq(storySpineRevisions.documentId, documentId), eq(storySpineRevisions.id, result.spineRevisionId)),
          })
        : null;
      let spineId = result.spineId ?? revision?.spineId ?? null;
      const directRevisionEpisodeMismatch = Boolean(
        revision && exportedEpisodeNumber != null && revision.episodeNumber != null && revision.episodeNumber !== exportedEpisodeNumber
      );

      if ((!revision || directRevisionEpisodeMismatch) && spineId) {
        const acceptedSnapshots = await db
          .select({ spineRevisionId: contentTextSnapshots.spineRevisionId })
          .from(contentTextSnapshots)
          .where(
            and(
              eq(contentTextSnapshots.documentId, documentId),
              eq(contentTextSnapshots.artifactType, "plot_lab_plot"),
              eq(contentTextSnapshots.snapshotKind, "final_saved"),
              eq(contentTextSnapshots.spineId, spineId)
            )
          )
          .orderBy(desc(contentTextSnapshots.createdAt), desc(contentTextSnapshots.id))
          .limit(25);
        for (const accepted of acceptedSnapshots) {
          if (!accepted.spineRevisionId) continue;
          const candidate = await db.query.storySpineRevisions.findFirst({
            where: and(eq(storySpineRevisions.documentId, documentId), eq(storySpineRevisions.id, accepted.spineRevisionId)),
          });
          if (!candidate) continue;
          if (exportedEpisodeNumber != null && candidate.episodeNumber !== exportedEpisodeNumber) continue;
          revision = candidate;
          spineId = candidate.spineId;
          plotRevisionsRecovered += 1;
          break;
        }
      }

      if (!spineId) {
        recordGap("missing_spine_id", result);
        continue;
      }
      if (!revision) {
        recordGap(result.spineRevisionId ? "revision_not_found" : "missing_spine_revision_id", result);
        continue;
      }
      if (exportedEpisodeNumber != null && revision.episodeNumber != null && revision.episodeNumber !== exportedEpisodeNumber) {
        recordGap("revision_episode_mismatch", result);
        continue;
      }
      if (revision.id !== result.spineRevisionId && result.snapshotId) {
        await db
          .update(contentTextSnapshots)
          .set({ spineId, spineRevisionId: revision.id })
          .where(eq(contentTextSnapshots.id, result.snapshotId));
        await db
          .update(contentExportEvents)
          .set({ spineId, spineRevisionId: revision.id })
          .where(and(eq(contentExportEvents.exportId, exportId), eq(contentExportEvents.snapshotId, result.snapshotId)));
      }
      const lineage = await db.query.contentLineages.findFirst({
        where: and(eq(contentLineages.documentId, documentId), eq(contentLineages.artifactType, "plot_lab_plot"), eq(contentLineages.spineId, spineId)),
      });
      const parent = lineage ? await db.query.contentTextSnapshots.findFirst({
        where: eq(contentTextSnapshots.lineageId, lineage.id),
        orderBy: [desc(contentTextSnapshots.createdAt), desc(contentTextSnapshots.id)],
      }) : null;
      const plotCapture = await captureTextSnapshot({
        documentId,
        tabId: plotsTab?.id ?? null,
        artifactType: "plot_lab_plot",
        sourceSurface: "handoff_export",
        snapshotKind: "final_export",
        createdBy: userId,
        textRaw: revision.textRaw,
        episodeNumber: exportedEpisodeNumber ?? revision.episodeNumber ?? null,
        episodeTitle: exportedEpisode?.title ?? result.episodeTitle ?? revision.episodeTitle ?? null,
        sectionUid: revision.sectionUid,
        spineId,
        spineRevisionId: revision.id,
        generationRunId: result.generationRunId,
        sourceId: exportId,
        parentSnapshotId: parent?.id ?? null,
        matchConfidence: "high",
        matchReason: revision.id === result.spineRevisionId
          ? "writer_export_exact_spine_revision"
          : "writer_export_recovered_accepted_spine_revision",
        capturedAt: now,
        metadata: {
          exportId,
          exportUrl,
          finalAcceptance: true,
          confirmationState: "writer_exported",
          linkedPredefinedSnapshotId: result.snapshotId,
          exportedPredefinedEpisodeNumber: exportedEpisode?.episodeNumber ?? null,
        },
      });
      if (plotCapture.skipped) plotSnapshotsSkipped += 1;
      else plotSnapshotsCreated += 1;
    }

    logEvent("export.build.lineage_capture", {
      documentId,
      userId,
      exportId,
      snapshotsCreated: captureResults.filter((result) => !result.skipped).length,
      snapshotsSkipped: captureResults.filter((result) => result.skipped).length,
      plotSnapshotsCreated,
      plotSnapshotsSkipped,
      plotRevisionsRecovered,
      plotLineageGaps,
    });
  }

  return {
    exportId,
    exportUrl,
    export: writerExport,
  };
}
