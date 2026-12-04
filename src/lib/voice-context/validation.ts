import type {
  VoiceContextAnalyzerInput,
  VoiceMacroContext,
  VoiceTargetKind,
  VoiceTranscriptAnalysis,
} from "./contracts";

const ALLOWED_TARGETS: Record<VoiceMacroContext, ReadonlySet<VoiceTargetKind>> = {
  story_context: new Set(["source_notes", "characters", "locations"]),
};

const TAGGED_LINE = /^\[(H1|H2|H3|P|UL|OL)\]\s+\S.*$/;

export class VoiceContextValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid voice context analysis:\n- ${issues.join("\n- ")}`);
    this.name = "VoiceContextValidationError";
    this.issues = issues;
  }
}

function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function validateEvidence(
  label: string,
  evidenceSegmentIds: string[],
  segmentIds: ReadonlySet<string>,
  issues: string[]
) {
  if (evidenceSegmentIds.length === 0) issues.push(`${label} has no transcript evidence.`);
  if (new Set(evidenceSegmentIds).size !== evidenceSegmentIds.length) {
    issues.push(`${label} contains duplicate transcript evidence IDs.`);
  }
  for (const id of evidenceSegmentIds) {
    if (!segmentIds.has(id)) issues.push(`${label} cites unknown transcript segment ${id}.`);
  }
}

function validateTaggedText(label: string, text: string, issues: string[]) {
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    if (!TAGGED_LINE.test(line)) issues.push(`${label} line ${index + 1} is not valid Writer tagged text.`);
    if (/\[\/(H1|H2|H3|P|UL|OL)\]/.test(line)) issues.push(`${label} line ${index + 1} contains a closing tag.`);
  }
}

export function validateVoiceContextAnalysis(
  input: VoiceContextAnalyzerInput,
  analysis: VoiceTranscriptAnalysis
): VoiceTranscriptAnalysis {
  const issues: string[] = [];
  const segmentIds = new Set(input.transcriptSegments.map((segment) => segment.id));
  const targetByRef = new Map(input.targetCatalog.map((target) => [target.targetRef, target]));

  if (segmentIds.size !== input.transcriptSegments.length) issues.push("Transcript segment IDs must be unique.");
  if (targetByRef.size !== input.targetCatalog.length) issues.push("Target catalog refs must be unique.");

  const summaryWords = wordCount(analysis.summary);
  if (summaryWords > 250) issues.push("Summary must be at most 250 words.");
  if (wordCount(analysis.memoryProposal.updatedMacroMemory) > 1200) issues.push("Macro memory must be at most 1200 words.");
  const logWords = wordCount(analysis.memoryProposal.confirmedLogEntry);
  if (logWords > 200) issues.push("Confirmed log entry must be at most 200 words.");

  analysis.findings.forEach((item, index) =>
    validateEvidence(`findings[${index}]`, item.evidenceSegmentIds, segmentIds, issues)
  );
  validateEvidence("memoryProposal", analysis.memoryProposal.evidenceSegmentIds, segmentIds, issues);
  analysis.normalizedReferences.forEach((item, index) =>
    validateEvidence(`normalizedReferences[${index}]`, item.evidenceSegmentIds, segmentIds, issues)
  );
  analysis.outOfContext.forEach((item, index) =>
    validateEvidence(`outOfContext[${index}]`, item.evidenceSegmentIds, segmentIds, issues)
  );
  if (analysis.outOfContext.length > 0) {
    issues.push("Smart Mic V1 must retain useful free-form material in Summary, not outOfContext.");
  }
  analysis.ambiguities.forEach((item, index) =>
    validateEvidence(`ambiguities[${index}]`, item.evidenceSegmentIds, segmentIds, issues)
  );

  analysis.changes.forEach((change, index) => {
    const label = `changes[${index}]`;
    validateEvidence(label, change.evidenceSegmentIds, segmentIds, issues);
    validateTaggedText(label, change.proposedTaggedText, issues);

    if (change.disposition === "ready" && !change.targetRef) {
      issues.push(`${label} is ready but has no targetRef.`);
      return;
    }
    if (change.disposition === "ready" && !change.proposedTaggedText.trim()) {
      issues.push(`${label} is ready but has no proposed tagged text.`);
    }
    if (change.disposition === "needs_target" && change.targetRef) {
      issues.push(`${label} needs a target but already names targetRef ${change.targetRef}.`);
    }
    if (!change.targetRef) return;

    const target = targetByRef.get(change.targetRef);
    if (!target) {
      issues.push(`${label} references targetRef ${change.targetRef}, which is not in targetCatalog.`);
      return;
    }
    if (!ALLOWED_TARGETS[input.selectedContext].has(target.kind)) {
      issues.push(`${label} targets ${target.kind}, which is outside ${input.selectedContext}.`);
    }
    if (target.containsCommentMarks) issues.push(`${label} targets text with comment marks and cannot be ready.`);
    if (change.operation !== "append") issues.push(`${label} uses ${change.operation}; Smart Mic V1 is append-only.`);
    const changeEvidence = new Set(change.evidenceSegmentIds);
    const hasMatchingCorrection = analysis.findings.some(
      (finding) => finding.kind === "correction"
        && finding.evidenceSegmentIds.some((id) => changeEvidence.has(id))
    );
    if (change.operation === "replace" && !hasMatchingCorrection) {
      issues.push(`${label} requests replace without an explicit correction finding.`);
    }
  });

  if (issues.length > 0) throw new VoiceContextValidationError(issues);
  return analysis;
}
