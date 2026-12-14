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
const CONCRETE_TOKEN_RE = /(?:[$€£¥₹]\s*\d[\d.,]*|\b\d[\d.,]*(?:%|:\d\d|\/[\d/]+|-\d+)?\b)/g;

function normalizeSpeaker(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function modalityFromParenthetical(value: string): DialogueFingerprintEntry["modality"] {
  if (/(?:V\.O\.|VOICE\s*OVER)/i.test(value)) return "V.O.";
  if (/(?:O\.S\.|OFF[ -]?SCREEN)/i.test(value)) return "O.S.";
  return "spoken";
}

function parseDialogueLine(line: string): (DialogueFingerprintEntry & { performance: string }) | null {
  if (/^\s*\((?:Visual|Drama):/i.test(line) || /^\s*(?:Episode\b|Seq\s+\d+\b)/i.test(line)) return null;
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

function baseErrors(script: string): string[] {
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
  const errors = [...baseErrors(after), ...preservationErrors(before, after)];
  const beforeDialogue = dialogueFingerprint(before);
  const afterDialogue = dialogueFingerprint(after);
  if (beforeDialogue.length > 0 && afterDialogue.length === 0) {
    errors.push("Dialogue was removed.");
  }
  return { ok: errors.length === 0, errors };
}

export function validateVisualEnhancement(before: string, after: string): EnhancementValidation {
  const errors = [...baseErrors(after), ...preservationErrors(before, after)];
  if (JSON.stringify(dialogueFingerprint(before)) !== JSON.stringify(dialogueFingerprint(after))) {
    errors.push("Visual Enhance changed dialogue words, speakers, modality, or turn order.");
  }
  return { ok: errors.length === 0, errors };
}
