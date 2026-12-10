export interface FeedbackTargetItem {
  episodeNumber: number;
  episodeTitle: string;
  draftText: string;
}

export interface FeedbackTargetInference {
  episodeNumbers: number[];
  defaultedToAll: boolean;
  reason: "episode_number" | "title_or_text" | "entire_batch";
}

function normalize(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function explicitEpisodeNumbers(feedback: string): number[] {
  const numbers = new Set<number>();
  const rangePattern = /\b(?:episodes?|eps?\.?)[\s#]*(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\b/gi;
  for (const match of feedback.matchAll(rangePattern)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end <= 0) continue;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    if (high - low > 500) continue;
    for (let episode = low; episode <= high; episode += 1) numbers.add(episode);
  }

  const bareRangePattern = /\b(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\b/gi;
  for (const match of feedback.matchAll(bareRangePattern)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end <= 0) continue;
    const low = Math.min(start, end);
    const high = Math.max(start, end);
    if (high - low > 500) continue;
    for (let episode = low; episode <= high; episode += 1) numbers.add(episode);
  }

  const listPattern = /\b(?:episodes?|eps?\.?)[\s#]*((?:\d+\s*(?:,|&|and)\s*)+\d+|\d+)\b/gi;
  for (const match of feedback.matchAll(listPattern)) {
    for (const value of match[1].match(/\d+/g) ?? []) numbers.add(Number(value));
  }
  return [...numbers].sort((a, b) => a - b);
}

function titleNeedle(title: string): string {
  return normalize(title.replace(/^\s*(?:episode|ep)\s*#?\s*\d+\s*[:\-–—]?\s*/i, ""));
}

function quotedNeedles(feedback: string): string[] {
  const needles: string[] = [];
  for (const match of feedback.matchAll(/["“”']([^"“”']{8,})["“”']/g)) {
    const candidate = normalize(match[1]);
    if (candidate.split(" ").length >= 2) needles.push(candidate);
  }
  return needles;
}

export function inferFeedbackTargets(
  feedback: string,
  items: FeedbackTargetItem[],
): FeedbackTargetInference {
  const available = new Set(items.map((item) => item.episodeNumber));
  const explicit = explicitEpisodeNumbers(feedback).filter((episode) => available.has(episode));
  if (explicit.length > 0) {
    return { episodeNumbers: explicit, defaultedToAll: false, reason: "episode_number" };
  }

  const normalizedFeedback = normalize(feedback);
  const quotes = quotedNeedles(feedback);
  const matched = items
    .filter((item) => {
      const title = titleNeedle(item.episodeTitle);
      if (title.length >= 4 && normalizedFeedback.includes(title)) return true;
      const draft = normalize(item.draftText);
      return quotes.some((quote) => draft.includes(quote));
    })
    .map((item) => item.episodeNumber)
    .sort((a, b) => a - b);
  if (matched.length > 0) {
    return { episodeNumbers: matched, defaultedToAll: false, reason: "title_or_text" };
  }

  return {
    episodeNumbers: [...available].sort((a, b) => a - b),
    defaultedToAll: true,
    reason: "entire_batch",
  };
}

export function buildFeedbackItemCopies<T extends FeedbackTargetItem & { draftText: string }>(
  items: T[],
  confirmedEpisodeNumbers: number[],
): Array<T & { targeted: boolean; revisionStatus: "unchanged" | null }> {
  const targets = new Set(confirmedEpisodeNumbers);
  return items.map((item) => ({
    ...item,
    draftText: item.draftText,
    targeted: targets.has(item.episodeNumber),
    revisionStatus: targets.has(item.episodeNumber) ? null : "unchanged",
  }));
}
