export const RECOVERY_ONLY_TAB_TYPES = [
  "series_skeleton",
  "ads",
  "world_state",
  "beat_sequence",
  "episode_sketches",
  "story_logic",
  "pipeline_playground",
] as const;

export type RecoveryOnlyTabType = (typeof RECOVERY_ONLY_TAB_TYPES)[number];

const recoveryOnlyTabTypes = new Set<string>(RECOVERY_ONLY_TAB_TYPES);

export function isRecoveryOnlyTabType(type: unknown): type is RecoveryOnlyTabType {
  return typeof type === "string" && recoveryOnlyTabTypes.has(type);
}

export function isWriterVisibleTabType(type: unknown): boolean {
  return !isRecoveryOnlyTabType(type);
}

export const RETIRED_AI_JOB_KINDS = new Set<string>([
  "next_episode_plot",
  "next_reference_episode",
  "pilot_episode",
  "series_skeleton",
  "series_skeleton_predefined",
  "series_skeleton_auto",
]);

export const RETIRED_AI_MODES = new Set<string>([
  "pipe_world_state",
  "pipe_beat_gen",
  "pipe_causality",
  "pipe_plot_synth",
  "pipe_continuation_state",
  "pipe_continuation_beats",
  "pipe_continuation_logic",
  "pipe_continuation_synth",
  "ad_lab_beats",
  "ad_lab_dialogue_design",
  "ad_lab_draft",
  "ad_lab_iterate",
  "ad_lab_dialogue_pass",
]);

export const RETIRED_PROMPT_IDS = new Set<string>([
  "prepare_character_questionnaire",
  "next_episode_plot",
  "next_reference_episode",
  "pilot_episode",
  "series_skeleton",
  "pipe_world_state",
  "pipe_beat_gen",
  "pipe_causality",
  "pipe_plot_synth",
  "pipe_continuation_state",
  "pipe_continuation_beats",
  "pipe_continuation_logic",
  "pipe_continuation_synth",
  "ad_lab_beats",
  "ad_lab_dialogue_design",
  "ad_lab_draft",
  "ad_lab_iterate",
  "ad_lab_dialogue_pass",
]);

