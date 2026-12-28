export const PRODUCTION_TIERS = ["T1", "T2", "T3"] as const;
export type ProductionTier = (typeof PRODUCTION_TIERS)[number];

export const PRODUCTION_ROLES = [
  "Lead Actor",
  "Lead Actress",
  "Villain",
  "Supporting",
  "Other",
] as const;
export type ProductionRole = (typeof PRODUCTION_ROLES)[number];

export const PRODUCTION_KINDS = ["Person", "Group"] as const;
export type ProductionKind = (typeof PRODUCTION_KINDS)[number];

export interface ProductionClassification {
  tier: ProductionTier;
  role: ProductionRole;
  kind: ProductionKind;
  introducedEpisode: number | null;
}

export const NARRATIVE_TRANSITIONS = [
  "Start",
  "Same day",
  "Next day",
  "Later same day",
  "Flashback",
  "Flashforward",
  "Unknown",
] as const;
export type NarrativeTransition = (typeof NARRATIVE_TRANSITIONS)[number];

export type NarrativeDayBasis =
  | "explicit_marker"
  | "explicit_source"
  | "series_origin"
  | "same_day_carry"
  | "next_day_increment"
  | "explicit_day_offset"
  | "temporary_flashback"
  | "temporary_flashforward"
  | "unknown";

export interface NarrativeDayCoordinate {
  day: string;
  transition: NarrativeTransition;
  dayIndex?: number | null;
  basis?: NarrativeDayBasis;
  evidence?: string | null;
  advancesMainline?: boolean;
}

export type AppearanceEffectStatus = "Starts" | "Ongoing" | "Resolved";

export type ProductionFactEvent =
  | {
      type: "appearance_requirement";
      subject: string;
      occasion: string | null;
      requirement: string;
      lockedDetails: string[];
    }
  | {
      type: "continuity_fact";
      subject: string;
      fact: string;
    }
  | {
      type: "appearance_effect";
      subject: string;
      effect: string;
      status: AppearanceEffectStatus;
      severity: string | null;
      detail: string;
    }
  | {
      type: "group_requirement";
      subject: string;
      appearance: string;
      speakingMembers: string[];
    };

export interface SequenceProductionFacts {
  sequenceNumber: number;
  narrativeDay: NarrativeDayCoordinate | null;
  events: ProductionFactEvent[];
}

export interface EpisodeProductionFacts {
  episodeNumber: number;
  title: string;
  sequences: SequenceProductionFacts[];
}
