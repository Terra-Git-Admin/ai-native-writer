import type {
  EpisodeProductionFacts,
  NarrativeDayBasis,
  NarrativeDayCoordinate,
  NarrativeTransition,
} from "@/lib/production-continuity";

const DAY_LABEL_RE = /^Day\s+([+-]?\d+)$/i;

export interface ProductionTimelineOptions {
  originDayIndex?: number;
}

export function parseNarrativeDayIndex(value: string | null | undefined): number | null {
  const match = value?.trim().match(DAY_LABEL_RE);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isSafeInteger(index) ? index : null;
}

export function narrativeDayLabel(index: number | null): string {
  return index === null ? "Unknown" : `Day ${index}`;
}

function coordinate(input: {
  index: number | null;
  transition: NarrativeTransition;
  basis: NarrativeDayBasis;
  evidence?: string | null;
  advancesMainline: boolean;
}): NarrativeDayCoordinate {
  return {
    day: narrativeDayLabel(input.index),
    transition: input.transition,
    dayIndex: input.index,
    basis: input.basis,
    evidence: input.evidence ?? null,
    advancesMainline: input.advancesMainline,
  };
}

export function deriveProductionTimeline(
  episodes: EpisodeProductionFacts[],
  options: ProductionTimelineOptions = {}
): EpisodeProductionFacts[] {
  const origin = options.originDayIndex ?? 0;
  let mainlineCursor: number | null = null;
  let hasSeenMainline = false;

  return episodes.map((episode) => ({
    ...episode,
    sequences: episode.sequences.map((sequence) => {
      const marker = sequence.narrativeDay;
      const transition = marker?.transition ?? "Unknown";
      const explicitIndex = parseNarrativeDayIndex(marker?.day);
      const evidence = marker?.evidence ?? null;
      let derived: NarrativeDayCoordinate;

      if (!hasSeenMainline && transition !== "Flashback" && transition !== "Flashforward") {
        if (explicitIndex !== null) {
          derived = coordinate({
            index: explicitIndex,
            transition,
            basis: "explicit_marker",
            evidence: evidence ?? marker?.day ?? null,
            advancesMainline: true,
          });
          mainlineCursor = explicitIndex;
        } else {
          derived = coordinate({
            index: origin,
            transition: "Start",
            basis: "series_origin",
            evidence: null,
            advancesMainline: true,
          });
          mainlineCursor = origin;
        }
        hasSeenMainline = true;
        return { ...sequence, narrativeDay: derived };
      }

      if (explicitIndex !== null) {
        const temporary = transition === "Flashback" || transition === "Flashforward";
        derived = coordinate({
          index: explicitIndex,
          transition,
          basis: transition === "Flashback"
            ? "temporary_flashback"
            : transition === "Flashforward"
              ? "temporary_flashforward"
              : "explicit_marker",
          evidence: evidence ?? marker?.day ?? null,
          advancesMainline: !temporary,
        });
        if (!temporary) mainlineCursor = explicitIndex;
      } else if (!marker && mainlineCursor !== null) {
        derived = coordinate({
          index: mainlineCursor,
          transition: "Same day",
          basis: "same_day_carry",
          evidence: null,
          advancesMainline: true,
        });
      } else if ((transition === "Same day" || transition === "Later same day") && mainlineCursor !== null) {
        derived = coordinate({
          index: mainlineCursor,
          transition,
          basis: "same_day_carry",
          evidence,
          advancesMainline: true,
        });
      } else if (transition === "Next day" && mainlineCursor !== null) {
        mainlineCursor += 1;
        derived = coordinate({
          index: mainlineCursor,
          transition,
          basis: "next_day_increment",
          evidence,
          advancesMainline: true,
        });
      } else if (transition === "Flashback") {
        derived = coordinate({
          index: null,
          transition,
          basis: "temporary_flashback",
          evidence,
          advancesMainline: false,
        });
      } else if (transition === "Flashforward") {
        derived = coordinate({
          index: null,
          transition,
          basis: "temporary_flashforward",
          evidence,
          advancesMainline: false,
        });
      } else {
        derived = coordinate({
          index: null,
          transition,
          basis: "unknown",
          evidence,
          advancesMainline: false,
        });
        mainlineCursor = null;
      }

      return { ...sequence, narrativeDay: derived };
    }),
  }));
}
