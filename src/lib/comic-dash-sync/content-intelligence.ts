import { extractComicDashContent, type DialogueChange, type DialogueLine } from "./dialogue-diff";
import type { ComicDashEpisode } from "./types";

interface Candidate {
  kind: "edit" | "remove" | "add" | "move";
  baseline: DialogueLine | null;
  incoming: DialogueLine | null;
}

function annotationKind(line: DialogueLine): "drama" | "intention" | null {
  if (line.contentType !== "note") return null;
  if (/^\(Drama:/i.test(line.text.trim())) return "drama";
  if (/^\(Intention:/i.test(line.text.trim())) return "intention";
  return null;
}

function annotationCandidates(baseline: DialogueLine[], current: DialogueLine[]): Candidate[] {
  const unmatchedBaseline = new Set(baseline);
  const unmatchedCurrent = new Set(current);
  const changes: Candidate[] = [];

  for (const original of baseline) {
    const kind = annotationKind(original);
    const exact = [...unmatchedCurrent]
      .filter((incoming) => annotationKind(incoming) === kind && incoming.comparable === original.comparable)
      .sort((left, right) => {
        const leftSequence = left.sourceSequenceId === original.sourceSequenceId ? 0 : 1;
        const rightSequence = right.sourceSequenceId === original.sourceSequenceId ? 0 : 1;
        return leftSequence - rightSequence || Math.abs(left.order - original.order) - Math.abs(right.order - original.order);
      })[0];
    if (!exact) continue;
    unmatchedBaseline.delete(original);
    unmatchedCurrent.delete(exact);
    if (original.order !== exact.order || original.sourceSequenceId !== exact.sourceSequenceId) {
      changes.push({ kind: "move", baseline: original, incoming: exact });
    }
  }

  for (const original of [...unmatchedBaseline]) {
    const kind = annotationKind(original);
    const sameKindBaseline = [...unmatchedBaseline].filter((entry) => annotationKind(entry) === kind);
    const sameKindCurrent = [...unmatchedCurrent].filter((entry) => annotationKind(entry) === kind);
    const idMatch = sameKindCurrent.find((entry) => entry.sourceBlockId && entry.sourceBlockId === original.sourceBlockId);
    if (!idMatch) continue;
    const baselineInSequence = sameKindBaseline.filter((entry) => entry.sourceSequenceId === original.sourceSequenceId);
    const currentInSequence = sameKindCurrent.filter((entry) => entry.sourceSequenceId === idMatch.sourceSequenceId);
    const unambiguousInSequence = original.sourceSequenceId === idMatch.sourceSequenceId
      && baselineInSequence.length === 1
      && currentInSequence.length === 1;
    const unambiguousAcrossEpisode = sameKindBaseline.length === 1 && sameKindCurrent.length === 1;
    if (!unambiguousInSequence && !unambiguousAcrossEpisode) continue;
    unmatchedBaseline.delete(original);
    unmatchedCurrent.delete(idMatch);
    changes.push({
      kind: original.order !== idMatch.order || original.sourceSequenceId !== idMatch.sourceSequenceId ? "move" : "edit",
      baseline: original,
      incoming: idMatch,
    });
  }

  for (const original of unmatchedBaseline) changes.push({ kind: "remove", baseline: original, incoming: null });
  for (const incoming of unmatchedCurrent) changes.push({ kind: "add", baseline: null, incoming });
  return changes;
}

function candidates(episode: ComicDashEpisode): Candidate[] {
  if (!episode.derivationContext) return [];
  const baseline = extractComicDashContent(episode.derivationContext.generatedBaselineWritingBlocks);
  const current = extractComicDashContent(episode.writingBlocks);
  const annotationBaseline = baseline.filter((item) => annotationKind(item));
  const annotationCurrent = current.filter((item) => annotationKind(item));
  const ordinaryBaseline = baseline.filter((item) => !annotationKind(item));
  const ordinaryCurrent = current.filter((item) => !annotationKind(item));
  const currentById = new Map(ordinaryCurrent.filter((item) => item.sourceBlockId).map((item) => [item.sourceBlockId!, item]));
  const baselineIds = new Set(ordinaryBaseline.map((item) => item.sourceBlockId).filter(Boolean));
  const changes: Candidate[] = [];
  for (const original of ordinaryBaseline) {
    const incoming = original.sourceBlockId ? currentById.get(original.sourceBlockId) : undefined;
    if (!incoming) changes.push({ kind: "remove", baseline: original, incoming: null });
    else if (original.order !== incoming.order) changes.push({ kind: "move", baseline: original, incoming });
    else if (original.comparable !== incoming.comparable) changes.push({ kind: "edit", baseline: original, incoming });
  }
  for (const incoming of ordinaryCurrent) {
    if (!incoming.sourceBlockId || !baselineIds.has(incoming.sourceBlockId)) changes.push({ kind: "add", baseline: null, incoming });
  }
  changes.push(...annotationCandidates(annotationBaseline, annotationCurrent));
  return changes.sort((left, right) => (left.incoming?.order ?? left.baseline?.order ?? 0) - (right.incoming?.order ?? right.baseline?.order ?? 0));
}

export function detectEpisodeContentChanges(input: {
  episode: ComicDashEpisode;
  writerContent: DialogueLine[];
}): { changes: DialogueChange[]; needsRelink: boolean; hasManualMappings: boolean } {
  if (!input.episode.derivationContext) return { changes: [], needsRelink: true, hasManualMappings: false };
  const baseline = extractComicDashContent(input.episode.derivationContext.generatedBaselineWritingBlocks);
  const live = extractComicDashContent(input.episode.writingBlocks);
  const writerQueues = new Map<string, DialogueLine[]>();
  for (const line of input.writerContent) writerQueues.set(line.comparable, [...(writerQueues.get(line.comparable) ?? []), line]);
  const writerByBlockId = new Map<string, DialogueLine>();
  for (const source of baseline) {
    const match = writerQueues.get(source.comparable)?.shift();
    if (source.sourceBlockId && match) writerByBlockId.set(source.sourceBlockId, match);
  }
  const anchorFor = (incoming: DialogueLine | null): number | null => {
    if (!incoming) return null;
    for (const later of live.filter((item) => item.order > incoming.order).sort((a, b) => a.order - b.order)) {
      const anchor = later.sourceBlockId ? writerByBlockId.get(later.sourceBlockId) : null;
      if (anchor?.nodeIndex !== null && anchor?.nodeIndex !== undefined) return anchor.nodeIndex;
    }
    return null;
  };
  let hasManualMappings = false;
  const changes = candidates(input.episode).map((candidate): DialogueChange => {
    const current = candidate.baseline?.sourceBlockId ? writerByBlockId.get(candidate.baseline.sourceBlockId) ?? null : null;
    const manual = candidate.kind !== "add" && !current;
    if (manual) hasManualMappings = true;
    return {
      kind: candidate.kind,
      current,
      incoming: candidate.incoming,
      insertBeforeNodeIndex: anchorFor(candidate.incoming),
      detection: {
        origin: "comic_dash_editorial_change",
        mapping: manual ? "manual_required" : "stable_block_and_exact_content",
        reason: manual
          ? "The Comic Dash baseline block does not have one exact Writer content match."
          : "Matched the stored Comic Dash baseline block to Writer content without an AI call.",
        confidence: manual ? "low" : "high",
      },
    };
  });
  return { changes, needsRelink: false, hasManualMappings };
}
