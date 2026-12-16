import { generateText } from "ai";

import { getAIModel } from "@/lib/ai/providers";
import { diffDialogue, extractComicDashContent, extractComicDashDialogue, type DialogueChange, type DialogueLine } from "./dialogue-diff";
import type { ComicDashEpisode } from "./types";

// Prompt changelog:
// 2026-12-16 — v1.0.0: map verified Comic Dash editorial changes back to Writer dialogue without generating prose.
export const COMIC_DASH_CONTENT_MAPPING_PROMPT_VERSION = "comic-dash-content-mapper-v1.0.0";

interface EditorialCandidate {
  kind: "edit" | "remove" | "add";
  baseline: DialogueLine | null;
  incoming: DialogueLine | null;
}

interface AiMapping {
  candidateIndex: number;
  writerIndex: number | null;
  reason: string;
  confidence: "high" | "medium" | "low";
}

function editorialCandidates(episode: ComicDashEpisode): EditorialCandidate[] {
  const baseline = extractComicDashContent(episode.derivationContext.generatedBaselineWritingBlocks);
  const current = extractComicDashContent(episode.writingBlocks);
  const currentById = new Map(current.filter((line) => line.sourceBlockId).map((line) => [line.sourceBlockId!, line]));
  const baselineIds = new Set(baseline.map((line) => line.sourceBlockId).filter(Boolean));
  const changes: EditorialCandidate[] = [];

  for (const original of baseline) {
    const edited = original.sourceBlockId ? currentById.get(original.sourceBlockId) : undefined;
    if (!edited) changes.push({ kind: "remove", baseline: original, incoming: null });
    else if (original.comparable !== edited.comparable) changes.push({ kind: "edit", baseline: original, incoming: edited });
  }
  for (const added of current) {
    if (!added.sourceBlockId || !baselineIds.has(added.sourceBlockId)) {
      changes.push({ kind: "add", baseline: null, incoming: added });
    }
  }
  return changes.sort((left, right) =>
    (left.incoming?.order ?? left.baseline?.order ?? 0) - (right.incoming?.order ?? right.baseline?.order ?? 0)
  );
}

function parseMappings(raw: string): AiMapping[] {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned) as { mappings?: unknown };
  if (!Array.isArray(parsed.mappings)) throw new Error("AI content mapping returned invalid JSON.");
  return parsed.mappings.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const item = value as Record<string, unknown>;
    const candidateIndex = Number(item.candidateIndex);
    const writerIndex = item.writerIndex === null ? null : Number(item.writerIndex);
    const confidence = item.confidence === "high" || item.confidence === "medium" || item.confidence === "low"
      ? item.confidence
      : "low";
    if (!Number.isInteger(candidateIndex) || (writerIndex !== null && !Number.isInteger(writerIndex))) return [];
    return [{ candidateIndex, writerIndex, reason: String(item.reason ?? "Semantic content match"), confidence }];
  });
}

async function mapAmbiguousCandidates(input: {
  episode: ComicDashEpisode;
  writerDialogue: DialogueLine[];
  candidates: EditorialCandidate[];
  candidateIndexes: number[];
}): Promise<Map<number, AiMapping>> {
  const context = input.episode.derivationContext;
  const model = await getAIModel("gemini-2.5-flash");
  const { text } = await generateText({
    model,
    system: [
      `Prompt title/version: ${COMIC_DASH_CONTENT_MAPPING_PROMPT_VERSION}`,
      "You map verified human editorial changes in Comic Dash back to their source dialogue in Writer.",
      "Do not rewrite, summarize, or invent text. Portal formatting, shot splitting, labels, punctuation style, and prompt-generated adaptation are not editorial changes.",
      "Use the generation context to understand how the immutable Comic Dash baseline was derived from Writer.",
      "Return JSON only: {\"mappings\":[{\"candidateIndex\":0,\"writerIndex\":1|null,\"reason\":\"short evidence\",\"confidence\":\"high|medium|low\"}]}.",
      "Use null when there is no defensible Writer source line. Each Writer index may be used at most once.",
    ].join("\n"),
    prompt: JSON.stringify({
      generationContext: {
        pipelineKey: context.pipelineKey,
        promptTemplateKey: context.promptTemplateKey,
        promptVersion: context.promptVersion,
        transformationGoal: context.transformationGoal,
        sourceContext: context.sourceContext,
      },
      writerDialogue: input.writerDialogue.map((line, writerIndex) => ({ writerIndex, speaker: line.speaker, text: line.text })),
      editorialCandidates: input.candidateIndexes.map((candidateIndex) => ({
        candidateIndex,
        kind: input.candidates[candidateIndex].kind,
        generatedBaseline: input.candidates[candidateIndex].baseline,
        currentComicDash: input.candidates[candidateIndex].incoming,
      })),
    }),
  });
  const result = new Map<number, AiMapping>();
  const usedWriterIndexes = new Set<number>();
  for (const mapping of parseMappings(text)) {
    if (!input.candidateIndexes.includes(mapping.candidateIndex)) continue;
    if (mapping.writerIndex !== null) {
      if (mapping.writerIndex < 0 || mapping.writerIndex >= input.writerDialogue.length || usedWriterIndexes.has(mapping.writerIndex)) continue;
      usedWriterIndexes.add(mapping.writerIndex);
    }
    result.set(mapping.candidateIndex, mapping);
  }
  return result;
}

export async function detectEpisodeContentChanges(input: {
  episode: ComicDashEpisode;
  writerDialogue: DialogueLine[];
}): Promise<{ changes: DialogueChange[]; usedAi: boolean }> {
  if (!input.episode.derivationContext) {
    return {
      changes: diffDialogue(input.writerDialogue, extractComicDashDialogue(input.episode.writingBlocks)).map((change) => ({
        ...change,
        detection: {
          origin: "legacy_direct_comparison",
          mapping: "sequence_fallback",
          reason: "Comic Dash did not provide a generated baseline; compared current content directly.",
          confidence: "low",
        },
      })),
      usedAi: false,
    };
  }

  const candidates = editorialCandidates(input.episode);
  const writerIndexByComparable = new Map<string, number[]>();
  input.writerDialogue.forEach((line, index) => writerIndexByComparable.set(line.comparable, [...(writerIndexByComparable.get(line.comparable) ?? []), index]));
  const mapped = new Map<number, AiMapping>();
  const ambiguous: number[] = [];

  candidates.forEach((candidate, index) => {
    if (candidate.kind === "add") return;
    const exact = candidate.baseline ? writerIndexByComparable.get(candidate.baseline.comparable) ?? [] : [];
    if (exact.length === 1) {
      mapped.set(index, { candidateIndex: index, writerIndex: exact[0], reason: "The generated baseline matches this Writer dialogue exactly after formatting normalization.", confidence: "high" });
    } else ambiguous.push(index);
  });

  if (ambiguous.length) {
    const aiMappings = await mapAmbiguousCandidates({ ...input, candidates, candidateIndexes: ambiguous });
    for (const index of ambiguous) {
      const mapping = aiMappings.get(index);
      if (!mapping || mapping.writerIndex === null || mapping.confidence === "low") {
        throw new Error("Writer could not confidently map a Comic Dash content edit to its source. Regenerate the sync package with complete derivation context.");
      }
      mapped.set(index, mapping);
    }
  }

  const changes = candidates.map((candidate, index): DialogueChange => {
    const mapping = mapped.get(index);
    const current = mapping?.writerIndex !== null && mapping?.writerIndex !== undefined
      ? input.writerDialogue[mapping.writerIndex]
      : null;
    return {
      kind: candidate.kind,
      current,
      incoming: candidate.incoming,
      insertBeforeNodeIndex: null,
      detection: {
        origin: "comic_dash_editorial_change",
        mapping: mapping && ambiguous.includes(index) ? "ai_semantic_mapping" : "stable_block_and_exact_content",
        reason: candidate.kind === "add"
          ? "This dialogue block was added after Comic Dash generated its editable baseline."
          : mapping?.reason ?? "This block changed after Comic Dash generated its editable baseline.",
        confidence: candidate.kind === "add" ? "high" : mapping?.confidence ?? "medium",
      },
    };
  });
  return { changes, usedAi: ambiguous.length > 0 };
}
