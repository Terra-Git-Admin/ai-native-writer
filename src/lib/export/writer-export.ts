import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { tabs, handoffExports, contentExportEvents, contentLineages, contentTextSnapshots, storySpineRevisions } from "@/lib/db/schema";
import { and, asc, desc, eq } from "drizzle-orm";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import {
  filterTiptapEpisodesByRange,
  parseCharacterEntities,
  parseH2Entities,
  parsePredefinedProductionFacts,
  parseSeriesOverview,
  parsePredefinedEpisodes,
  type EpisodeRange,
} from "./tiptap-parser";
import type { EpisodeProductionFacts, ProductionClassification } from "@/lib/production-continuity";
import { capturePredefinedTiptapSnapshots, captureTextSnapshot } from "@/lib/lineage/content-lineage";
import { contentHash, logEvent } from "@/lib/saveTrace";

export interface WriterExportPredefinedSnapshot {
  contentJson: string | null;
  contentTagged: string;
  productionFacts: EpisodeProductionFacts[];
  updatedAt: string | null;
}

export interface WriterExportEntitySnapshot {
  contentJson: string | null;
  contentTagged: string;
  entities: Array<{ name: string; description: string }>;
  updatedAt: string | null;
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

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const exportId = nanoid();
  const predefinedEpisodes: WriterExportPredefinedSnapshot = {
    contentJson: selectedEpisodesContent,
    contentTagged: tiptapJsonToTagged(selectedEpisodesContent ?? null),
    productionFacts: parsePredefinedProductionFacts(selectedEpisodesContent),
    updatedAt: episodesTab?.updatedAt.toISOString() ?? null,
  };
  const entitySnapshot = (tab: typeof charactersTab): WriterExportEntitySnapshot => ({
    contentJson: tab?.content ?? null,
    contentTagged: tiptapJsonToTagged(tab?.content ?? null),
    entities: parseH2Entities(tab?.content ?? null),
    updatedAt: tab?.updatedAt.toISOString() ?? null,
  });
  const characterSnapshot = (tab: typeof charactersTab): WriterExportCharacterSnapshot => ({
    contentJson: tab?.content ?? null,
    contentTagged: tiptapJsonToTagged(tab?.content ?? null),
    entities: parseCharacterEntities(tab?.content ?? null),
    updatedAt: tab?.updatedAt.toISOString() ?? null,
  });

  const writerExport: WriterExport = {
    exportId,
    documentId,
    exportedAt: now.toISOString(),
    version: 4,
    series: { title: documentTitle, summary, logline },
    storyContext: {
      characters: characterSnapshot(charactersTab),
      locations: entitySnapshot(locationsTab),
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

  await db.insert(handoffExports).values({
    id: exportId,
    documentId,
    createdBy: userId,
    exportJson,
    createdAt: now,
    expiresAt,
  });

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
