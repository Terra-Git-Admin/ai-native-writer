export interface EnhancementValidation {
  ok: boolean;
  errors: string[];
}

export interface DialogueFingerprintEntry {
  speaker: string;
  modality: "spoken" | "V.O." | "O.S.";
  text: string;
}

const IMPORT_TAG_RE = /^\s*\[(?:H\d|P|UL|OL)\]/m;
const SEQUENCE_RE = /^\s*Seq\s+\d+\s+[—-].+$/gim;
const DIALOGUE_RE = /^\s*([^:\n]+?)(?:\s+\(([^)]*)\))?:\s*(.+?)\s*$/;
const TONE_RE = /\s+\[[^\]]+\]\s*$/;
const VISUAL_LINE_RE = /^\s*\(Visual:\s*\S.*\)\s*$/;
const INTENTION_LINE_RE = /^\s*\(Intention:\s*\S.*\)\s*$/;
const CONCRETE_TOKEN_RE = /(?:[$€£¥₹]\s*\d[\d.,]*|\b\d[\d.,]*(?:%|:\d\d|\/[\d/]+|-\d+)?\b)/g;
const DELIBERATE_ACTION_VERB_RE = /\b(?:adjust(?:s|ed|ing)?|aim(?:s|ed|ing)?|approach(?:es|ed|ing)?|bolt(?:s|ed|ing)?|close(?:s|d|ing)?|draw(?:s|ing)?|drop(?:s|ped|ping)?|enter(?:s|ed|ing)?|exit(?:s|ed|ing)?|grab(?:s|bed|bing)?|hide(?:s|d|ing)?|holster(?:s|ed|ing)?|leave(?:s|ing)?|lock(?:s|ed|ing)?|open(?:s|ed|ing)?|pull(?:s|ed|ing)?|push(?:es|ed|ing)?|reach(?:es|ed|ing)?|run(?:s|ning)?|secure(?:s|d|ing)?|sit(?:s|ting)?|stand(?:s|ing)?|throw(?:s|ing)?|turn(?:s|ed|ing)?|walk(?:s|ed|ing)?|wipe(?:s|d|ing)?)\b/gi;

export function normalizePredefinedLabReadableOutput(script: string): string {
  return script
    .replace(/^[ \t]*\[(?:H[1-6]|P|UL|OL)\][ \t]*/gm, "")
    .trim();
}

export function intentionCoverageWarnings(script: string): string[] {
  return script.split(/\r?\n/).flatMap((line, index) => {
    if (!VISUAL_LINE_RE.test(line) || !/(?:\b(?:and|then)\b|;)/i.test(line)) return [];
    const deliberateActions = Array.from(line.matchAll(DELIBERATE_ACTION_VERB_RE), (match) => match[0]);
    if (deliberateActions.length < 2) return [];
    return [
      `Visual line ${index + 1} may combine multiple deliberate actions (${deliberateActions.join(", ")}); confirm one Intention covers the whole action chain or split it into atomic Visual/Intention pairs.`,
    ];
  });
}

function normalizeSpeaker(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function modalityFromParenthetical(value: string): DialogueFingerprintEntry["modality"] {
  if (/(?:V\.O\.|VOICE\s*OVER)/i.test(value)) return "V.O.";
  if (/(?:O\.S\.|OFF[ -]?SCREEN)/i.test(value)) return "O.S.";
  return "spoken";
}

function parseDialogueLine(line: string): (DialogueFingerprintEntry & { performance: string }) | null {
  if (/^\s*\((?:Visual|Drama|Intention):/i.test(line) || /^\s*(?:Episode\b|Seq\s+\d+\b)/i.test(line)) return null;
  const match = line.match(DIALOGUE_RE);
  if (!match) return null;
  const speaker = normalizeSpeaker(match[1]);
  if (!speaker || speaker.length > 80 || !/[A-Z]/i.test(speaker)) return null;
  const parenthetical = (match[2] ?? "").trim();
  const rawText = match[3].trim();
  const tone = rawText.match(TONE_RE)?.[0]?.trim() ?? "";
  const text = rawText.replace(TONE_RE, "").trim();
  if (!text) return null;
  const modality = modalityFromParenthetical(parenthetical);
  const gesture = modality === "spoken" ? parenthetical : parenthetical.replace(/(?:V\.O\.|O\.S\.|VOICE\s*OVER|OFF[ -]?SCREEN)/gi, "").trim();
  return { speaker, modality, text, performance: `${speaker}|${gesture}|${tone}` };
}

export function dialogueFingerprint(script: string): DialogueFingerprintEntry[] {
  return script
    .split(/\r?\n/)
    .map(parseDialogueLine)
    .filter((entry): entry is DialogueFingerprintEntry & { performance: string } => Boolean(entry))
    .map(({ speaker, modality, text }) => ({ speaker, modality, text }));
}

export function sequenceHeaders(script: string): string[] {
  return Array.from(script.matchAll(SEQUENCE_RE), (match) => match[0].trim().replace(/\s+/g, " "));
}

export function revealSequenceHeaders(script: string): string[] {
  return script
    .split(/\r?\n/)
    .filter((line) => /^\s*Seq\s+\d+\s+[—-].*\s\(reveal\)\s*$/.test(line))
    .map((line) => line.trim().replace(/\s+/g, " "));
}

export function dramaLines(script: string): string[] {
  return script
    .split(/\r?\n/)
    .filter((line) => /^\s*\(Drama:\s*\S.*\)\s*$/.test(line))
    .map((line) => line.trim().replace(/\s+/g, " "));
}

export function intentionLines(script: string): string[] {
  return script
    .split(/\r?\n/)
    .filter((line) => INTENTION_LINE_RE.test(line))
    .map((line) => line.trim());
}

function visualLines(script: string): string[] {
  return script
    .split(/\r?\n/)
    .filter((line) => VISUAL_LINE_RE.test(line))
    .map((line) => line.trim());
}

function intentionContractErrors(script: string, requireAny: boolean): string[] {
  const lines = script.split(/\r?\n/);
  const errors: string[] = [];
  const metadataMentions = lines.filter(
    (line) => /\(Intent(?:ion)?:/i.test(line) || /^\s*Intent(?:ion)?:/i.test(line)
  );
  const validIndexes = lines.flatMap((line, index) => (INTENTION_LINE_RE.test(line) ? [index] : []));

  if (metadataMentions.length !== validIndexes.length) {
    errors.push("Every Intention line must use the exact non-empty format (Intention: ...).");
  }
  if (requireAny && validIndexes.length === 0) {
    errors.push("A newly generated Predefined episode must contain at least one Intention line.");
  }

  for (const index of validIndexes) {
    const previous = lines[index - 1] ?? "";
    if (INTENTION_LINE_RE.test(previous)) {
      errors.push(`Intention line ${index + 1} is consecutive; each Intention must belong to one Visual.`);
      continue;
    }
    if (!VISUAL_LINE_RE.test(previous)) {
      errors.push(`Intention line ${index + 1} must appear immediately after an exact (Visual: ...) line.`);
    }
  }

  return errors;
}

function dramaContractErrors(script: string): string[] {
  const lines = script.split(/\r?\n/);
  const errors: string[] = [];
  const allDramaLines = lines.filter((line) => /\(Drama:/i.test(line));
  const validDramaLines = dramaLines(script);
  if (allDramaLines.length !== validDramaLines.length) {
    errors.push("Every Drama line must use the exact format (Drama: ...).");
  }

  const headerIndexes = lines.flatMap((line, index) => (/^\s*Seq\s+\d+\s+[—-].+$/.test(line) ? [index] : []));
  for (let sequenceIndex = 0; sequenceIndex < headerIndexes.length; sequenceIndex += 1) {
    const start = headerIndexes[sequenceIndex];
    const end = headerIndexes[sequenceIndex + 1] ?? lines.length;
    const body = lines.slice(start + 1, end);
    const nonEmpty = body.filter((line) => line.trim().length > 0);
    const sequenceDrama = nonEmpty.filter((line) => /^\s*\(Drama:\s*\S.*\)\s*$/.test(line));
    if (sequenceDrama.length !== 1) {
      errors.push(`Sequence ${sequenceIndex + 1} must contain exactly one Drama line.`);
    } else if (nonEmpty[0] !== sequenceDrama[0]) {
      errors.push(`Sequence ${sequenceIndex + 1} must place its Drama line immediately below the sequence heading.`);
    }
  }

  if (validDramaLines.length !== headerIndexes.length) {
    errors.push("Drama lines must appear once per sequence and nowhere else.");
  }
  return errors;
}

export function performanceFingerprint(script: string): string {
  const lines = script.split(/\r?\n/);
  return lines
    .flatMap((line) => {
      if (/^\s*\(Visual:/i.test(line)) return [line.trim().replace(/\s+/g, " ")];
      const parsed = parseDialogueLine(line);
      return parsed ? [parsed.performance] : [];
    })
    .join("\n");
}

function concreteTokens(script: string): Set<string> {
  return new Set(Array.from(script.matchAll(CONCRETE_TOKEN_RE), (match) => match[0].toLowerCase()));
}

function baseErrors(script: string, requireIntention: boolean): string[] {
  const errors: string[] = [];
  if (!/^\s*Episode\s+\d+/im.test(script)) errors.push("Episode heading is missing.");
  if (sequenceHeaders(script).length === 0) errors.push("No sequence heading was found.");
  if (IMPORT_TAG_RE.test(script)) errors.push("Import tags are not allowed in a Lab draft.");
  const revealLines = script.split(/\r?\n/).filter((line) => /\(reveal\)/i.test(line));
  if (revealLines.some((line) => !line.trimEnd().endsWith("(reveal)"))) {
    errors.push("Every reveal marker must use exact lowercase (reveal) at the end of its sequence heading.");
  }
  if (revealSequenceHeaders(script).length !== revealLines.length) {
    errors.push("A reveal marker is attached anywhere other than a sequence heading.");
  }
  errors.push(...dramaContractErrors(script));
  errors.push(...intentionContractErrors(script, requireIntention));
  return errors;
}

function preservationErrors(before: string, after: string): string[] {
  const errors: string[] = [];
  if (JSON.stringify(sequenceHeaders(before)) !== JSON.stringify(sequenceHeaders(after))) {
    errors.push("Sequence headings or sequence order changed.");
  }
  const beforeDrama = dramaLines(before);
  if (beforeDrama.length > 0 && JSON.stringify(beforeDrama) !== JSON.stringify(dramaLines(after))) {
    errors.push("Existing Drama lines were changed, removed, moved, or reordered.");
  }
  const beforeIntentions = intentionLines(before);
  const afterIntentions = intentionLines(after);
  if (beforeIntentions.length === 0 && afterIntentions.length > 0) {
    errors.push("Legacy drafts without Intention lines must not be backfilled during enhancement.");
  } else if (JSON.stringify(beforeIntentions) !== JSON.stringify(afterIntentions)) {
    errors.push("Existing Intention lines were changed, removed, added, or reordered.");
  }
  const beforeSpeakers = new Set(dialogueFingerprint(before).map((entry) => entry.speaker));
  const afterSpeakers = new Set(dialogueFingerprint(after).map((entry) => entry.speaker));
  if (JSON.stringify([...beforeSpeakers].sort()) !== JSON.stringify([...afterSpeakers].sort())) {
    errors.push("The set of speaking characters changed.");
  }
  const beforeConcrete = concreteTokens(before);
  const novelConcrete = [...concreteTokens(after)].filter((token) => !beforeConcrete.has(token));
  if (novelConcrete.length > 0) {
    errors.push(`New concrete specificity appeared: ${novelConcrete.slice(0, 5).join(", ")}.`);
  }
  return errors;
}

export function validateDialogueEnhancement(before: string, after: string): EnhancementValidation {
  const errors = [...baseErrors(after, false), ...preservationErrors(before, after)];
  if (JSON.stringify(visualLines(before)) !== JSON.stringify(visualLines(after))) {
    errors.push("Dialogue Enhance changed Visual lines; Visual metadata must be preserved exactly.");
  }
  const beforeDialogue = dialogueFingerprint(before);
  const afterDialogue = dialogueFingerprint(after);
  if (beforeDialogue.length > 0 && afterDialogue.length === 0) {
    errors.push("Dialogue was removed.");
  }
  return { ok: errors.length === 0, errors };
}

export function validateVisualEnhancement(before: string, after: string): EnhancementValidation {
  const errors = [...baseErrors(after, false), ...preservationErrors(before, after)];
  if (JSON.stringify(dialogueFingerprint(before)) !== JSON.stringify(dialogueFingerprint(after))) {
    errors.push("Visual Enhance changed dialogue words, speakers, modality, or turn order.");
  }
  return { ok: errors.length === 0, errors };
}

export function validateNewPredefinedDraft(script: string): EnhancementValidation {
  const errors = baseErrors(script, true);
  return { ok: errors.length === 0, errors };
}
