import { createHash } from "node:crypto";
import { resolveProductionFactsForExport } from "../src/lib/export/production-facts-repair";
import {
  filterTiptapEpisodesByRange,
  parsePredefinedEpisodes,
  parsePredefinedProductionFacts,
} from "../src/lib/export/tiptap-parser";

interface SourceRow {
  documentId: string;
  documentTitle: string;
  type: "microdrama_plots" | "predefined_episodes";
  content: string | null;
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { value += chunk; });
    process.stdin.on("end", () => resolve(value));
    process.stdin.on("error", reject);
  });
}

function mergeTiptap(documents: string[]): string {
  return JSON.stringify({
    type: "doc",
    content: documents.flatMap((document) => JSON.parse(document).content ?? []),
  });
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

async function main() {
  const rawInput = await readStdin();
  const payload = JSON.parse(rawInput.startsWith("BASE64:")
    ? Buffer.from(rawInput.slice("BASE64:".length).trim(), "base64").toString("utf8")
    : rawInput) as { rows: SourceRow[] };
  const selections = [
    { documentId: "uRZ0GefzCFH-", label: "Spill", from: 5, to: 6 },
    { documentId: "hjN9JA95H_1M", label: "Maid of Honor", from: 3, to: 4 },
  ];
  const predefinedDocuments: string[] = [];
  const plotDocuments: string[] = [];
  const sourceEpisodes: Record<string, number[]> = {};
  for (const selection of selections) {
    const rows = payload.rows.filter((row) => row.documentId === selection.documentId);
    const predefined = rows.find((row) => row.type === "predefined_episodes")?.content ?? null;
    const plots = rows.find((row) => row.type === "microdrama_plots")?.content ?? null;
    const selectedPredefined = filterTiptapEpisodesByRange(predefined, selection);
    const selectedPlots = filterTiptapEpisodesByRange(plots, selection);
    if (!selectedPredefined || !selectedPlots) throw new Error(`Missing selected source for ${selection.label}.`);
    predefinedDocuments.push(selectedPredefined);
    plotDocuments.push(selectedPlots);
    sourceEpisodes[selection.label] = parsePredefinedEpisodes(selectedPredefined).map((episode) => episode.episodeNumber);
  }
  const predefinedContentJson = mergeTiptap(predefinedDocuments);
  const plotContentJson = mergeTiptap(plotDocuments);
  const beforeHash = hash(predefinedContentJson);
  const existing = parsePredefinedProductionFacts(predefinedContentJson);
  const preview = await resolveProductionFactsForExport({
    predefinedContentJson,
    plotContentJson,
    enabled: true,
  });
  process.stdout.write(JSON.stringify({
    sourceEpisodes,
    existing,
    preview,
    sourceHashBefore: beforeHash,
    sourceHashAfter: hash(predefinedContentJson),
    sourceContentMutated: beforeHash !== hash(predefinedContentJson),
  }, null, 2));
}

void main();
