export const PLOT_REVISION_START = "[PLOT_REVISION_START]";
export const PLOT_REVISION_END = "[PLOT_REVISION_END]";

export interface WorkbookPlotRevision {
  taggedContent: string;
  episodeNumbers: number[];
}

interface EpisodeSection {
  title: string;
  content: string;
}

function extractEpisodeNumber(title: string): number | null {
  const match = title.match(/episode\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

function splitEpisodeSections(taggedContent: string): EpisodeSection[] {
  const sections: EpisodeSection[] = [];
  let current: EpisodeSection | null = null;
  for (const line of taggedContent.split("\n")) {
    const heading = line.match(/^\[H3\]\s*(Episode\s+\d+[^\n]*)/i);
    if (heading) {
      if (current) sections.push(current);
      current = { title: heading[1].trim(), content: line.trim() };
    } else if (current && line.trim()) {
      current.content += `\n${line.trim()}`;
    }
  }
  if (current) sections.push(current);
  return sections;
}

export function parseWorkbookPlotRevision(text: string): WorkbookPlotRevision | null {
  const start = text.indexOf(PLOT_REVISION_START);
  const end = text.indexOf(PLOT_REVISION_END, start + PLOT_REVISION_START.length);
  if (start < 0 || end < 0 || end <= start) return null;

  const outside = `${text.slice(0, start)} ${text.slice(end + PLOT_REVISION_END.length)}`.trim();
  if (outside) {
    const wordCount = outside.split(/\s+/).filter(Boolean).length;
    const sentenceEndings = outside.match(/[.!?]+(?=\s|$)/g)?.length ?? 0;
    if (wordCount > 30 || sentenceEndings > 1 || outside.includes("\n\n")) return null;
  }

  const taggedContent = text.slice(start + PLOT_REVISION_START.length, end).trim();
  if (taggedContent.split("\n").some((line) => line.trim() && !/^\[(?:H3|P)\]\s+\S/.test(line.trim()))) {
    return null;
  }
  const sections = splitEpisodeSections(taggedContent);
  const episodeNumbers = sections
    .map((section) => extractEpisodeNumber(section.title))
    .filter((number): number is number => number != null);
  if (!taggedContent || episodeNumbers.length === 0 || episodeNumbers.length !== sections.length) return null;
  if (sections.some((section) => !/^\[H3\][\s\S]*\n\[P\]\s+\S/m.test(section.content))) return null;
  if (new Set(episodeNumbers).size !== episodeNumbers.length) return null;
  return { taggedContent, episodeNumbers: episodeNumbers.sort((a, b) => a - b) };
}

export function stripWorkbookPlotRevisionMarkers(text: string): string {
  return text
    .replaceAll(PLOT_REVISION_START, "")
    .replaceAll(PLOT_REVISION_END, "")
    .trim();
}

function preambleBeforeFirstEpisode(taggedContent: string): string[] {
  const lines = taggedContent.split("\n");
  const firstEpisode = lines.findIndex((line) => /^\[H3\]\s*Episode\s+\d+/i.test(line));
  return (firstEpisode < 0 ? lines : lines.slice(0, firstEpisode)).filter((line) => line.trim());
}

export function mergeWorkbookPlotRevision(
  currentTaggedContent: string,
  revisionTaggedContent: string,
): string {
  const currentSections = splitEpisodeSections(currentTaggedContent);
  const revisionSections = splitEpisodeSections(revisionTaggedContent);
  const replacements = new Map<number, string>();
  for (const section of revisionSections) {
    const number = extractEpisodeNumber(section.title);
    if (number != null) replacements.set(number, section.content.trim());
  }

  const merged: Array<{ number: number; content: string }> = [];
  const seen = new Set<number>();
  for (const section of currentSections) {
    const number = extractEpisodeNumber(section.title);
    if (number == null) continue;
    merged.push({ number, content: replacements.get(number) ?? section.content.trim() });
    seen.add(number);
  }
  for (const [number, content] of replacements) {
    if (!seen.has(number)) merged.push({ number, content });
  }
  merged.sort((a, b) => a.number - b.number);

  const preamble = preambleBeforeFirstEpisode(currentTaggedContent);
  if (!preamble.some((line) => /^\[H1\]/.test(line))) preamble.unshift("[H1] Microdrama Plots");
  return [...preamble, ...merged.map((section) => section.content)].filter(Boolean).join("\n\n");
}
