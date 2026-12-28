import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { filterTiptapEpisodesByExcludedUids } from "./tiptap-parser";
import type { WriterExport } from "./writer-export";

export function projectReleasedEpisodesFromExport(
  source: WriterExport,
  released: Array<{ writerSectionUid: string }>
): WriterExport | null {
  if (!released.length || !source.predefinedEpisodes?.items?.length) return source;
  const excludedUids = new Set(released.map((entry) => entry.writerSectionUid));
  const remainingItems = source.predefinedEpisodes.items.filter((item) => !excludedUids.has(item.writerSectionUid));
  if (!remainingItems.length) return null;
  const filteredContent = filterTiptapEpisodesByExcludedUids(source.predefinedEpisodes.contentJson, excludedUids);
  const remainingNumbers = new Set(remainingItems.map((item) => item.writerItemNumber));
  return {
    ...source,
    predefinedEpisodes: {
      ...source.predefinedEpisodes,
      items: remainingItems,
      contentJson: filteredContent,
      contentTagged: tiptapJsonToTagged(filteredContent),
      productionFacts: source.predefinedEpisodes.productionFacts.filter((episode) => remainingNumbers.has(episode.episodeNumber)),
    },
    episodeRange: source.episodeRange ? {
      ...source.episodeRange,
      selectedEpisodes: remainingItems.length,
      selectedEpisodeDetails: source.episodeRange.selectedEpisodeDetails.filter((item) => remainingNumbers.has(item.episodeNumber)),
    } : null,
  };
}
