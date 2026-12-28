import { productionFactRepairSources } from "../src/lib/export/production-facts-repair";
import { filterTiptapEpisodesByRange } from "../src/lib/export/tiptap-parser";

interface SourceRow {
  documentId: string;
  type: "microdrama_plots" | "predefined_episodes";
  content: string | null;
}

async function main() {
let input = "";
for await (const chunk of process.stdin) input += chunk;
const payload = JSON.parse(input.startsWith("BASE64:")
  ? Buffer.from(input.slice("BASE64:".length).trim(), "base64").toString("utf8")
  : input) as { rows: SourceRow[] };
const selections = [
  { documentId: "uRZ0GefzCFH-", from: 1, to: 6 },
  { documentId: "hjN9JA95H_1M", from: 1, to: 4 },
];
const selectedSources: Array<{ documentId: string; predefined: string; plot: string }> = [];
for (const selection of selections) {
  const rows = payload.rows.filter((row) => row.documentId === selection.documentId);
  const predefined = filterTiptapEpisodesByRange(rows.find((row) => row.type === "predefined_episodes")?.content ?? null, selection);
  const plot = filterTiptapEpisodesByRange(rows.find((row) => row.type === "microdrama_plots")?.content ?? null, selection);
  if (predefined && plot) selectedSources.push({ documentId: selection.documentId, predefined, plot });
}
const sources = selectedSources.flatMap((selection) => productionFactRepairSources(selection.predefined, selection.plot)
  .map((source) => ({ documentId: selection.documentId, source })));
process.stdout.write(JSON.stringify(sources.map(({ documentId, source }) => ({
  documentId,
  episodeNumber: source.episodeNumber,
  title: source.title,
  predefinedChars: source.predefined.length,
  evidenceLines: source.predefined.split(/\r?\n/).filter((line) => /^(?:Seq\s+\d+)|\b(?:next|later|blood|outfit|wedding)\b/i.test(line)),
  plotOpening: source.plot.split(/\r?\n/).filter(Boolean).slice(0, 8),
  plotEvidenceLines: source.plot.split(/\r?\n/).filter((line) => /\b(?:next|following|same|later|hours?|moments?|continuous|continuation|morning|afternoon|evening|night|wedding)\b/i.test(line)),
})), null, 2));
}

void main();
