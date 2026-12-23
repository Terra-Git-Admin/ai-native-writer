import type { DocumentOrientation } from "@/lib/document-orientation";

export type PredefinedLabMode =
  | "predef_lab_beats"
  | "predef_lab_dialogue_design"
  | "predef_lab_draft"
  | "predef_lab_iterate"
  | "predef_lab_dialogue_pass"
  | "predef_lab_visual_pass";

export interface PredefinedLabContextEpisode {
  content: string;
}

export interface PredefinedLabWriterInstruction {
  stage: string;
  instruction: string;
  canonOverrideConfirmed?: boolean;
}

export const DEFAULT_DIALOGUE_DESIGN_INSTRUCTION =
  "Build a source-bound dialogue plan from the finalized key beats and effective Target Episode. Preserve the plot facts and order; plan reciprocal participation and source-responsive dialogue density without adding new characters, conflicts, revelations, or scene events.";

const TARGET_EPISODE_HEADER = "Target Episode:";
const INSTRUCTION_HEADER = "Instruction:";

const PORTRAIT_PROMPT_BOX_INSTRUCTION =
  "Convert the selected plot into an approximately 1-1.5 minute playable microdrama episode. Preserve its causal events, character knowledge, relationships, order, and ending. Begin every scene already in motion. Use clear location geography, active character business, expressive blocking, setting-native props, stimulus-linked microexpressions, and emotionally responsive dialogue. Match dialogue density to whether the episode is dialogue-led, mixed, or action-led. Do not collapse a plot-specified conversation, argument, confrontation, or revelation into one character speaking at length while the other contributes only a token response. The episode may extend slightly when a meaningful reaction or exchange needs room.";

// Landscape prompt-box instruction v1.1
// Changelog:
// - 2026-12-22: Remove episode-level monetization cliffhanger pressure; the chapter owns the ending turn.
const LANDSCAPE_PROMPT_BOX_INSTRUCTION =
  "Write this approximately 2-minute story milestone in the established landscape format. Follow the selected plot faithfully and move the chapter forward through cinematic action, spatially clear staging, environment, dialogue, and internal voice where useful.";

export function buildPredefinedPromptBoxValue(
  orientation: DocumentOrientation,
  targetEpisode = ""
): string {
  const instruction =
    orientation === "landscape" ? LANDSCAPE_PROMPT_BOX_INSTRUCTION : PORTRAIT_PROMPT_BOX_INSTRUCTION;
  if (!targetEpisode.trim()) return instruction;
  return `${TARGET_EPISODE_HEADER}\n${targetEpisode.trim()}\n\n${INSTRUCTION_HEADER}\n${instruction}`;
}

export function parsePredefinedPromptBoxValue(value: string): {
  targetEpisode: string;
  instruction: string;
  error: string | null;
} {
  const lines = value.replace(/\r\n/g, "\n").split("\n");
  const targetIndex = lines.findIndex((line) => line.trim().toLowerCase() === TARGET_EPISODE_HEADER.toLowerCase());
  const instructionIndex = lines.findIndex(
    (line, index) => index > targetIndex && line.trim().toLowerCase() === INSTRUCTION_HEADER.toLowerCase()
  );
  if (targetIndex < 0 || instructionIndex < 0) {
    return {
      targetEpisode: "",
      instruction: "",
      error: 'Keep the "Target Episode:" and "Instruction:" headings in the working source.',
    };
  }
  const targetEpisode = lines.slice(targetIndex + 1, instructionIndex).join("\n").trim();
  const instruction = lines.slice(instructionIndex + 1).join("\n").trim();
  if (!targetEpisode) {
    return {
      targetEpisode,
      instruction,
      error: "Target Episode cannot be empty.",
    };
  }
  return { targetEpisode, instruction, error: null };
}

export function buildEpisodeSourceContract({
  savedPlotText,
  guidanceText,
  turnInstruction,
  writerInstructionHistory = [],
  currentInstructionCanonOverrideConfirmed = false,
}: {
  savedPlotText: string;
  guidanceText: string;
  turnInstruction: string;
  writerInstructionHistory?: PredefinedLabWriterInstruction[];
  currentInstructionCanonOverrideConfirmed?: boolean;
}): string {
  return `Authority:
- This contract separates locked plot intent from permitted dramatization for Dialogue Design and Draft.
- A specific instruction from the writer in the current turn has highest authority inside locked story truth. Apply every requested change. If it contradicts an earlier generated beat, dialogue plan, or draft, replace the contradicted generated material instead of preserving it.
- An instruction may change established continuity, participants, relationships, causal events, revelations, character knowledge, explicit order, or the ending only when the application marks it CANON OVERRIDE CONFIRMED. Without that confirmation, preserve those locked truths and apply the feedback only within them.
- A confirmed canon override remains authoritative for all downstream stages. Selected previous episodes remain continuity evidence for everything the confirmed override does not change.
- Generic workflow commands such as "Build key beats" or "Generate episode" do not change story facts.
- The Effective Target Episode below is source truth for this Lab run. It is the writer's editable working copy of the selected saved plot.
- Generation Instruction may add emphasis, skips, or focus notes. It does not silently restore details the writer deliberately changed in the Effective Target Episode.
- Earlier generated Key Beats, Dialogue Design, and Draft are revisable working artifacts, not canon. Never retain a detail merely because an earlier artifact introduced it.

Current Writer Instruction:
${turnInstruction.trim() || "(none)"}
Canon Override Status: ${currentInstructionCanonOverrideConfirmed ? "CONFIRMED" : "NOT CONFIRMED — preserve locked story truth"}

Earlier Writer Instructions From This Lab Run:
${writerInstructionHistory.length > 0
  ? writerInstructionHistory
      .map(
        (item, index) =>
          `${index + 1}. [${item.stage}${item.canonOverrideConfirmed ? "; CANON OVERRIDE CONFIRMED" : ""}] ${item.instruction.trim()}`
      )
      .join("\n")
  : "(none yet)"}

Carry-Forward Rule:
- Writer instructions are durable across stages. Feedback applied to Key Beats must survive Dialogue Design, Draft, and both enhancement passes. Feedback applied to Dialogue Design must survive Draft and enhancement. Feedback applied to a Draft must survive later revisions and enhancement.
- Apply the current instruction to the current stage. Do not rewrite a different stage's artifact in its place.
- When instructions accumulate, preserve all compatible instructions. If the writer explicitly replaces an earlier instruction inside the current locked truths, the newest instruction wins. A replacement that changes locked truth wins only when its canon override is confirmed.

Locked Plot Intent:
- Preserve participants, relationships, causal events, revelations, character knowledge, explicit event or line order, writer emphasis or exclusions, and the ending outcome.
- Treat source-established narrative day/transitions, appearance occasions or requirements, direct-continuation facts, appearance-changing incidents, injury severity and explicit ongoing/resolved mentions, and group appearance/speaking requirements as locked story facts. Preserve their order. They are facts for downstream Character Design, not permission to choose wardrobe, Variant, Mod, reuse, retain/change, or asset generation.
- Preserve names, role labels, and emotional targets. Do not name an unnamed character or turn confusion, concern, fear, care, or anger toward a different person.
- Preserve explicit modality and continuity: text that explicitly requires silence, no spoken response, written-only communication, or a nonverbal response stays nonverbal. Plot-summary prose is not a screenplay modality contract merely because it summarizes an interaction without quoting dialogue. Established location, time of day, injuries, possessions, and entrances persist unless the source changes them.
- Preserve specificity boundaries: do not invent a name, number, currency, amount, date, deadline, appointment, address, message, or written label when the source leaves it vague.
- Approved Key Beats may compress or clarify the Prompt box but may not create a new causal event, conflict, revelation, ability, relationship, future obligation, or character.
- Dialogue Design and Draft must reject details that contradict or reorder the locked plot intent.

Permitted Dramatization:
- You may add active character business, setting-native props, entrances and exits, spatial positioning, eye lines, microexpressions, reaction beats, sensory details, and non-causal connective actions that make the locked plot playable.
- You may dramatize source-supported interpersonal pressure with natural dialogue turns even when plot-summary prose describes the exchange as action or reported information rather than quoting speech. Do not add a new fact, event, participant, relationship, revelation, decision, or outcome.
- Keep a beat nonverbal only when the source explicitly requires silence, no spoken response, written-only communication, or meaning carried solely by action. Physical action by itself does not forbid dialogue around the action.
- Added dialogue must change a tactic, relationship, decision, or required action; do not add generic self-talk or commentary that merely narrates visible behavior.
- A staging prop may externalize an existing fact, emotion, decision, or relationship. It may not introduce new evidence, powers, relationships, causal events, revelations, or future obligations.
- Text visible on a phone, calendar, note, sign, document, or screen must come from the source or selected continuity; a prop cannot smuggle in a new factual event.
- Every scene begins already in motion. No character waits neutrally for another character, line, or plot event. Physical stillness must be an active emotional or tactical response.

Effective Target Episode:
${savedPlotText.trim() || "(none)"}

Generation Instruction:
${guidanceText.trim() || "(none)"}`;
}

export function buildPredefinedLabContext({
  mode,
  selectedPredefs,
  savedPlotText,
  guidanceText,
  turnInstruction,
  beatPlan,
  dialogueDesign,
  draft,
  writerInstructionHistory = [],
  currentInstructionCanonOverrideConfirmed = false,
}: {
  mode: PredefinedLabMode;
  selectedPredefs: PredefinedLabContextEpisode[];
  savedPlotText: string;
  guidanceText: string;
  turnInstruction: string;
  beatPlan: string;
  dialogueDesign: string;
  draft: string;
  writerInstructionHistory?: PredefinedLabWriterInstruction[];
  currentInstructionCanonOverrideConfirmed?: boolean;
}): string {
  const sourceContract = buildEpisodeSourceContract({
    savedPlotText,
    guidanceText,
    turnInstruction,
    writerInstructionHistory,
    currentInstructionCanonOverrideConfirmed,
  });

  if (mode === "predef_lab_dialogue_design") {
    return `## Current Turn Instruction
${turnInstruction.trim() || "(none)"}

## Episode Source Contract
${sourceContract}

## Approved / Current Key Beats
${beatPlan.trim() || "(none yet)"}

## Selected Previous Predefined Episodes
${selectedPredefs.length > 0 ? selectedPredefs.map((section) => section.content).join("\n\n") : "(none selected)"}

## Approved / Current Dialogue Design
${dialogueDesign.trim() || "(none yet)"}

## Important Context Rule
The Characters tab is intentionally excluded. Use the Episode Source Contract as the hard factual boundary, and selected previous predefined episodes only for voice, continuity, relationship state, and knowledge state.`;
  }

  return `## Current Turn Instruction
${turnInstruction.trim() || "(none)"}

## Episode Source Contract
${sourceContract}

## Selected Previous Predefined Episodes
${selectedPredefs.length > 0 ? selectedPredefs.map((section) => section.content).join("\n\n") : "(none selected)"}

## Approved / Current Key Beats
${beatPlan.trim() || "(none yet)"}

## Approved / Current Dialogue Design
${dialogueDesign.trim() || "(none yet)"}

## Current Draft
${draft.trim() || "(none yet)"}

## Important Context Rule
The Characters tab is intentionally excluded. Use selected previous predefined episodes for voice, continuity, and knowledge state.`;
}
