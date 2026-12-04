import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { tabs, handoffExports } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import {
  filterTiptapEpisodesByRange,
  parseH2Entities,
  parseSeriesOverview,
  parsePredefinedEpisodes,
  type EpisodeRange,
} from "./tiptap-parser";
import { capturePredefinedTiptapSnapshots } from "@/lib/lineage/content-lineage";
import { contentHash, logEvent } from "@/lib/saveTrace";

export interface WriterExportPredefinedSnapshot {
  contentJson: string | null;
  contentTagged: string;
  updatedAt: string | null;
}

export interface WriterExportEntitySnapshot extends WriterExportPredefinedSnapshot {
  entities: Array<{ name: string; description: string }>;
}

export interface WriterExport {
  exportId: string;
  documentId: string;
  exportedAt: string;
  version: 3;
  series: {
    title: string;
    summary: string;
    logline: string;
  };
  storyContext: {
    characters: WriterExportEntitySnapshot;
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
    updatedAt: episodesTab?.updatedAt.toISOString() ?? null,
  };
  const entitySnapshot = (tab: typeof charactersTab): WriterExportEntitySnapshot => ({
    contentJson: tab?.content ?? null,
    contentTagged: tiptapJsonToTagged(tab?.content ?? null),
    entities: parseH2Entities(tab?.content ?? null),
    updatedAt: tab?.updatedAt.toISOString() ?? null,
  });

  const writerExport: WriterExport = {
    exportId,
    documentId,
    exportedAt: now.toISOString(),
    version: 3,
    series: { title: documentTitle, summary, logline },
    storyContext: {
      characters: entitySnapshot(charactersTab),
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
    });

    logEvent("export.build.lineage_capture", {
      documentId,
      userId,
      exportId,
      snapshotsCreated: captureResults.filter((result) => !result.skipped).length,
      snapshotsSkipped: captureResults.filter((result) => result.skipped).length,
    });
  }

  return {
    exportId,
    exportUrl,
    export: writerExport,
  };
}
