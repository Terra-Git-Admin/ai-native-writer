"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TabRow } from "@/components/editor/TabRail";
import { splitTabByH3, tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { clientTrace } from "@/lib/clientTrace";
import { handleTextareaLineMoveKeyDown } from "@/lib/editing/line-move";
import type { DocumentOrientation } from "@/lib/document-orientation";
import {
  DEFAULT_DIALOGUE_DESIGN_INSTRUCTION,
  buildEpisodeSourceContract,
  buildPredefinedLabContext,
  buildPredefinedPromptBoxValue,
  parsePredefinedPromptBoxValue,
  type PredefinedLabMode,
  type PredefinedLabWriterInstruction,
} from "@/lib/ai/predefined-lab-runtime";
import PredefinedBulkWorkspace, { type PredefinedBulkRunSummary } from "@/components/labs/PredefinedBulkWorkspace";
import {
  intentionCoverageWarnings,
  normalizeNarrativeDayAgainstEvidence,
  normalizePredefinedLabReadableOutput,
  p1AnnotationCoverage,
  validateDialogueEnhancement,
  validateNewPredefinedDraft,
  validateVisualEnhancement,
} from "@/lib/ai/predefined-lab-enhancement-validation";

type LabMode = PredefinedLabMode;
type LabStage = "inputs" | "beats" | "dialogue" | "draft";
type TurnStage = "beats" | "dialogue" | "draft";
type TurnStatus = "running" | "complete" | "failed";
type AutoPipelineStep = "idle" | "beats" | "dialogue" | "draft" | "complete" | "failed";

function newLabRunId(): string {
  return `predef-lab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface SectionOption {
  id: string;
  title: string;
  content: string;
  episodeNumber: number | null;
  sectionUid: string | null;
  spineId: string | null;
  spineRevisionId: string | null;
  generationRunId: string | null;
}

interface RunSourceSnapshot {
  selectedPlot: SectionOption;
  selectedPreviousEpisodes: SectionOption[];
  allPredefinedEpisodes: SectionOption[];
  effectiveTargetEpisode: string;
  targetWasEdited: boolean;
  writerGuidance: string;
}

interface TiptapNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  text?: string;
}

interface LabTurn {
  id: string;
  stage: TurnStage;
  userInstruction: string;
  agentTitle: string;
  mode: LabMode;
  output: string;
  status: TurnStatus;
  version: number;
  error?: string;
  createdAt: number;
  sourceTurnId?: string;
  sourceDraft?: string;
  invalidated?: boolean;
  canonOverrideConfirmed?: boolean;
  contextSnapshot?: {
    selectedPlot: SectionOption;
    selectedPreviousEpisodes: SectionOption[];
    editablePrompt: string;
    effectiveTargetEpisode: string;
    writerGuidance: string;
    beatPlan: string;
    dialogueDesign: string;
    draft: string;
    requestContext: string;
    modelId: string;
    thinking: boolean;
    writerInstructionHistory: PredefinedLabWriterInstruction[];
  };
}

interface FinalizedArtifacts {
  beats?: {
    output: string;
    version: number;
    finalizedAt: number;
  };
  dialogue?: {
    output: string;
    version: number;
    finalizedAt: number;
  };
}

interface ConfirmDialogState {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  onCancel?: () => void | Promise<void>;
  onConfirm: () => void | Promise<void>;
}

interface PredefinedLabStageWorkspaceProps {
  tabs: TabRow[];
  documentId: string;
  orientation: DocumentOrientation;
  modelId: string;
  thinking: boolean;
  onRefreshTabs?: () => Promise<TabRow[]>;
  onPrepareRunSource?: () => Promise<TabRow[]>;
  onBulkRunStateChange?: (run: PredefinedBulkRunSummary | null) => void;
  onReviewPredefinedEpisodes?: () => void;
  initialBulkRunSummary?: PredefinedBulkRunSummary | null;
}

function episodeNumberFromTitle(title: string): number | null {
  const match = title.match(/\b(?:episode|ep)\s*#?\s*(\d+)\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isInteger(value) ? value : null;
}

function cleanHeading(title: string): string {
  return title.replace(/\s+/g, " ").trim();
}

function shortHeading(title: string, maxLength = 10): string {
  const clean = cleanHeading(title);
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength).trim()}...`;
}

function getTaggedForTab(tabs: TabRow[], type: TabRow["type"]): string {
  const tab = tabs.find((t) => t.type === type);
  return tiptapJsonToTagged(tab?.content ?? null);
}

function getSections(tabs: TabRow[], type: TabRow["type"]): SectionOption[] {
  const tab = tabs.find((t) => t.type === type);
  if (!tab?.content) return [];
  try {
    const doc = JSON.parse(tab.content) as { content?: TiptapNode[] };
    const sections: SectionOption[] = [];
    let current:
      | {
          title: string;
          lines: string[];
          sectionUid: string | null;
          spineId: string | null;
          spineRevisionId: string | null;
          generationRunId: string | null;
        }
      | null = null;
    const textOf = (node: TiptapNode): string => {
      if (typeof node?.text === "string") return node.text;
      if (!Array.isArray(node?.content)) return "";
      return node.content.map(textOf).join("");
    };
    const lineOf = (node: TiptapNode): string | null => {
      if (node?.type === "heading") {
        const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
        const text = textOf(node).trim();
        return text ? `[H${level}] ${text}` : null;
      }
      if (node?.type === "paragraph") {
        const text = textOf(node).trim();
        return text ? `[P] ${text}` : null;
      }
      if (node?.type === "orderedList" || node?.type === "bulletList") {
        const tag = node.type === "orderedList" ? "[OL]" : "[UL]";
        return (node.content ?? [])
          .map((item) => textOf(item).trim())
          .filter(Boolean)
          .map((text: string) => `${tag} ${text}`)
          .join("\n");
      }
      return null;
    };
    const flush = () => {
      if (!current || !cleanHeading(current.title)) return;
      sections.push({
        id: current.sectionUid ?? `${type}-${sections.length}`,
        title: current.title,
        content: current.lines.join("\n").trim(),
        episodeNumber: episodeNumberFromTitle(current.title),
        sectionUid: current.sectionUid,
        spineId: current.spineId,
        spineRevisionId: current.spineRevisionId,
        generationRunId: current.generationRunId,
      });
    };
    for (const node of doc.content ?? []) {
      if (node.type === "heading") {
        const title = textOf(node).trim();
        if (episodeNumberFromTitle(title) != null) {
          flush();
          current = {
            title,
            lines: [lineOf(node)].filter(Boolean) as string[],
            sectionUid: typeof node.attrs?.anwSectionUid === "string" ? node.attrs.anwSectionUid : null,
            spineId: typeof node.attrs?.anwSpineId === "string" ? node.attrs.anwSpineId : null,
            spineRevisionId:
              typeof node.attrs?.anwSpineRevisionId === "string" ? node.attrs.anwSpineRevisionId : null,
            generationRunId:
              typeof node.attrs?.anwGenerationRunId === "string" ? node.attrs.anwGenerationRunId : null,
          };
          continue;
        }
        flush();
        current = null;
        continue;
      }
      if (current) {
        const line = lineOf(node);
        if (line) current.lines.push(line);
      }
    }
    flush();
    return sections;
  } catch {
    const tagged = getTaggedForTab(tabs, type);
    return splitTabByH3(tagged)
      .filter((section) => cleanHeading(section.title).length > 0)
      .map((section) => ({
        id: `${type}-${section.index}`,
        title: section.title,
        content: section.content,
        episodeNumber: episodeNumberFromTitle(section.title),
        sectionUid: null,
        spineId: null,
        spineRevisionId: null,
        generationRunId: null,
      }));
  }
}

function compactLabel(option: SectionOption): string {
  return option.episodeNumber ? `Ep${option.episodeNumber}` : shortHeading(option.title);
}

function hasBodyContent(tagged: string): boolean {
  return tagged.split("\n").some((line) => /^\[(P|UL|OL)\]/.test(line));
}

function latestCompleteTurn(turns: LabTurn[], stage: TurnStage): LabTurn | null {
  const complete = turns.filter(
    (turn) => turn.stage === stage && turn.status === "complete" && !turn.invalidated
  );
  return complete.length > 0 ? complete[complete.length - 1] : null;
}

function latestCompleteMode(turns: LabTurn[], modes: LabMode[]): LabTurn | null {
  const modeSet = new Set(modes);
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.status === "complete" && !turn.invalidated && modeSet.has(turn.mode)) return turn;
  }
  return null;
}

function countDialogueLines(text: string): number {
  return text
    .split("\n")
    .filter((line) => /^\s*[A-Z][A-Z0-9 .'-]*(?:\s*\([^)]*\))?\s*:/.test(line))
    .length;
}

function looksLikeLockedTruthChange(instruction: string): boolean {
  const text = instruction.trim();
  if (!text) return false;
  return (
    /^\s*(?:no\b|actually\b)/i.test(text) ||
    /\b(?:instead|rather than|replace|remove|delete|retcon|canon|continuity|no longer|never happened|did not happen|does not happen|immediate continuation|same (?:moment|scene|day|night)|already knows|does not know|doesn't know|must not|should not)\b/i.test(text) ||
    /\bchange\b.{0,50}\b(?:continuity|participant|character|relationship|event|revelation|knowledge|order|ending|location|time|day)\b/i.test(text)
  );
}

export default function PredefinedLabStageWorkspace({
  tabs,
  documentId,
  orientation,
  modelId,
  thinking,
  onRefreshTabs,
  onPrepareRunSource,
  onBulkRunStateChange,
  onReviewPredefinedEpisodes,
  initialBulkRunSummary,
}: PredefinedLabStageWorkspaceProps) {
  const plotOptions = useMemo(() => getSections(tabs, "microdrama_plots"), [tabs]);
  const predefOptions = useMemo(() => getSections(tabs, "predefined_episodes"), [tabs]);
  const predefTagged = useMemo(() => getTaggedForTab(tabs, "predefined_episodes"), [tabs]);

  const [selectedPlotId, setSelectedPlotId] = useState("");
  const [selectedPredefIds, setSelectedPredefIds] = useState<string[]>([]);
  const [predefManuallyChanged, setPredefManuallyChanged] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [autoRunToDraft, setAutoRunToDraft] = useState(false);
  const [autoPipelineStep, setAutoPipelineStep] = useState<AutoPipelineStep>("idle");
  const [autoPipelineStartedAt, setAutoPipelineStartedAt] = useState<number | null>(null);
  const [composerText, setComposerText] = useState("");
  const [canonOverrideRequested, setCanonOverrideRequested] = useState(false);
  const [stage, setStage] = useState<LabStage>("inputs");
  const [turns, setTurns] = useState<LabTurn[]>([]);
  const [finalized, setFinalized] = useState<FinalizedArtifacts>({});
  const [isStreaming, setIsStreaming] = useState(false);
  const [runningLabel, setRunningLabel] = useState("");
  const [loadingDotCount, setLoadingDotCount] = useState(1);
  const [copyTarget, setCopyTarget] = useState<string | null>(null);
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [predefPickerOpen, setPredefPickerOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<"single" | "bulk">(
    initialBulkRunSummary && ["pending", "running", "paused"].includes(initialBulkRunSummary.status) ? "bulk" : "single"
  );
  const [bulkRunSummary, setBulkRunSummary] = useState<PredefinedBulkRunSummary | null>(initialBulkRunSummary ?? null);
  const [sourceRefreshError, setSourceRefreshError] = useState<string | null>(null);
  const predefPickerRef = useRef<HTMLDivElement | null>(null);
  const runSourceRef = useRef<RunSourceSnapshot | null>(null);
  const promptLoadedPlotIdRef = useRef<string | null>(null);
  const labRunIdRef = useRef(newLabRunId());
  const writerInstructionHistoryRef = useRef<PredefinedLabWriterInstruction[]>([]);

  const handleBulkRunStateChange = useCallback((run: PredefinedBulkRunSummary | null) => {
    setBulkRunSummary(run);
    onBulkRunStateChange?.(run);
  }, [onBulkRunStateChange]);

  const handleBulkSaved = useCallback(async () => {
    await onRefreshTabs?.();
  }, [onRefreshTabs]);

  const handleReviewPredefinedEpisodes = useCallback(() => {
    onReviewPredefinedEpisodes?.();
  }, [onReviewPredefinedEpisodes]);

  const bulkRunActive = bulkRunSummary != null && ["pending", "running", "paused"].includes(bulkRunSummary.status);

  useEffect(() => {
    if (!initialBulkRunSummary || !["pending", "running", "paused"].includes(initialBulkRunSummary.status)) return;
    setBulkRunSummary(initialBulkRunSummary);
    setWorkspaceMode("bulk");
  }, [initialBulkRunSummary]);

  useEffect(() => {
    if (selectedPlotId || plotOptions.length === 0) return;
    const predefEpisodeNumbers = new Set(
      predefOptions
        .map((episode) => episode.episodeNumber)
        .filter((episodeNumber): episodeNumber is number => episodeNumber != null)
    );
    const numberedPlots = plotOptions
      .filter((plot) => plot.episodeNumber != null)
      .sort((a, b) => a.episodeNumber! - b.episodeNumber!);
    const firstMissingPlot = numberedPlots.find((plot) => !predefEpisodeNumbers.has(plot.episodeNumber!));
    const latestPlot =
      numberedPlots[numberedPlots.length - 1] ?? plotOptions[plotOptions.length - 1];
    setSelectedPlotId((firstMissingPlot ?? latestPlot).id);
  }, [plotOptions, predefOptions, selectedPlotId]);

  function handleSelectedPlotChange(nextPlotId: string) {
    setPredefManuallyChanged(false);
    runSourceRef.current = null;
    setSourceRefreshError(null);
    labRunIdRef.current = newLabRunId();
    writerInstructionHistoryRef.current = [];
    promptLoadedPlotIdRef.current = null;
    setSelectedPlotId(nextPlotId);
  }

  useEffect(() => {
    if (predefManuallyChanged) return;
    const activePlot = plotOptions.find((plot) => plot.id === selectedPlotId);
    if (!activePlot?.episodeNumber) {
      setSelectedPredefIds([]);
      return;
    }
    setSelectedPredefIds(
      predefOptions
        .filter((episode) => episode.episodeNumber != null && episode.episodeNumber < activePlot.episodeNumber!)
        .map((episode) => episode.id)
    );
  }, [plotOptions, predefManuallyChanged, predefOptions, selectedPlotId]);

  useEffect(() => {
    if (!selectedPlotId) return;
    if (runSourceRef.current) return;
    if (!plotOptions.find((plot) => plot.id === selectedPlotId)) {
      setSelectedPlotId("");
    }
  }, [plotOptions, selectedPlotId]);

  useEffect(() => {
    if (!predefPickerOpen) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setPredefPickerOpen(false);
    }

    function closeOnOutsidePointer(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && !predefPickerRef.current?.contains(target)) {
        setPredefPickerOpen(false);
      }
    }

    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
    };
  }, [predefPickerOpen]);

  const selectedPlot = plotOptions.find((p) => p.id === selectedPlotId) ?? null;
  const latestBeat = latestCompleteTurn(turns, "beats");
  const latestDialogue = latestCompleteTurn(turns, "dialogue");
  const latestDraft = latestCompleteTurn(turns, "draft");
  const latestBaseDraft = latestCompleteMode(turns, ["predef_lab_draft", "predef_lab_iterate"]);
  const latestDialogueEnhancement = latestBaseDraft
    ? [...turns].reverse().find(
        (turn) =>
          turn.mode === "predef_lab_dialogue_pass" &&
          turn.status === "complete" &&
          !turn.invalidated &&
          turn.sourceTurnId === latestBaseDraft.id
      ) ?? null
    : null;
  const latestVisualEnhancement = latestDialogueEnhancement
    ? [...turns].reverse().find(
        (turn) =>
          turn.mode === "predef_lab_visual_pass" &&
          turn.status === "complete" &&
          !turn.invalidated &&
          turn.sourceTurnId === latestDialogueEnhancement.id
      ) ?? null
    : null;
  const visualEnhancementFailed = latestDialogueEnhancement
    ? [...turns].reverse().some(
        (turn) =>
          turn.mode === "predef_lab_visual_pass" &&
          turn.status === "failed" &&
          !turn.invalidated &&
          turn.sourceTurnId === latestDialogueEnhancement.id
      )
    : false;
  const visibleTurns = turns.filter(
    (turn) =>
      turn.stage === stage &&
      !(turn.mode === "predef_lab_dialogue_pass" && turn.status === "complete")
  );
  const visibleRunningLabel =
    runningLabel === "Dialogue Enhancer" || runningLabel === "Visual Enhancer"
      ? "Dialogue + Visual Enhancer"
      : runningLabel;
  const existingPredefForPlot =
    selectedPlot?.episodeNumber != null
      ? predefOptions.find((p) => p.episodeNumber === selectedPlot.episodeNumber) ?? null
      : null;
  const predefSummary =
    predefOptions.length === 0
      ? "None available"
      : selectedPredefIds.length === predefOptions.length
        ? "All"
        : selectedPredefIds.length === 0
          ? "None selected"
          : "Selected episodes";
  const missingPredefHeadings = predefOptions.length === 0 && hasBodyContent(predefTagged);

  useEffect(() => {
    if (!selectedPlotId) {
      setInstruction("");
      promptLoadedPlotIdRef.current = null;
      return;
    }
    if (!selectedPlot || promptLoadedPlotIdRef.current === selectedPlotId) return;
    setInstruction(buildPredefinedPromptBoxValue(orientation, selectedPlot.content));
    promptLoadedPlotIdRef.current = selectedPlotId;
  }, [orientation, selectedPlot, selectedPlotId]);

  function nextVersion(turnStage: TurnStage) {
    return turns.filter((turn) => turn.stage === turnStage && turn.status === "complete").length + 1;
  }

  function resolveFreshOption(options: SectionOption[], selected: SectionOption): SectionOption | null {
    if (selected.sectionUid) {
      return options.find((option) => option.sectionUid === selected.sectionUid) ?? null;
    }
    const sameId = options.find((option) => option.id === selected.id);
    if (sameId) return sameId;
    if (selected.episodeNumber == null) return null;
    const sameEpisode = options.filter((option) => option.episodeNumber === selected.episodeNumber);
    return sameEpisode.length === 1 ? sameEpisode[0] : null;
  }

  async function prepareRunSourceSnapshot(): Promise<RunSourceSnapshot | null> {
    if (!selectedPlot) {
      setSourceRefreshError("Select a Microdrama Plot before starting the run.");
      return null;
    }

    const selectedPlotBeforeRefresh = selectedPlot;
    const parsedWorkingSource = parsePredefinedPromptBoxValue(instruction);
    if (parsedWorkingSource.error) {
      setSourceRefreshError(parsedWorkingSource.error);
      return null;
    }
    const selectedPredefsBeforeRefresh = predefOptions.filter((episode) =>
      selectedPredefIds.includes(episode.id)
    );
    setSourceRefreshError(null);

    try {
      const freshTabs = onPrepareRunSource
        ? await onPrepareRunSource()
        : onRefreshTabs
          ? await onRefreshTabs()
          : tabs;
      if (freshTabs.length === 0) {
        throw new Error("Could not load the latest saved tabs.");
      }

      const freshPlotOptions = getSections(freshTabs, "microdrama_plots");
      const freshPredefOptions = getSections(freshTabs, "predefined_episodes");
      const activeSelectedPlot = resolveFreshOption(freshPlotOptions, selectedPlotBeforeRefresh);
      if (!activeSelectedPlot) {
        throw new Error("The selected plot changed or was removed. Refresh and select it again.");
      }

      const activeSelectedPredefs = selectedPredefsBeforeRefresh
        .map((episode) => resolveFreshOption(freshPredefOptions, episode))
        .filter((episode): episode is SectionOption => episode != null);
      const snapshot: RunSourceSnapshot = {
        selectedPlot: activeSelectedPlot,
        selectedPreviousEpisodes: activeSelectedPredefs,
        allPredefinedEpisodes: freshPredefOptions,
        effectiveTargetEpisode: parsedWorkingSource.targetEpisode,
        targetWasEdited:
          parsedWorkingSource.targetEpisode.trim() !== activeSelectedPlot.content.trim(),
        writerGuidance: parsedWorkingSource.instruction,
      };
      runSourceRef.current = snapshot;
      if (activeSelectedPlot.id !== selectedPlotId) {
        setSelectedPlotId(activeSelectedPlot.id);
      }
      return snapshot;
    } catch (error) {
      setSourceRefreshError(
        error instanceof Error ? error.message : "Could not load the latest saved plot."
      );
      return null;
    }
  }

  async function runWithLabPreflight(action: () => Promise<void> | void) {
    if (isStreaming) return;
    if (!runSourceRef.current && !(await prepareRunSourceSnapshot())) return;
    await action();
  }

  async function refreshLatestInputs() {
    if (isStreaming) return;
    setSourceRefreshError(null);
    try {
      const refreshedTabs = onPrepareRunSource
        ? await onPrepareRunSource()
        : onRefreshTabs
          ? await onRefreshTabs()
          : tabs;
      if (refreshedTabs.length === 0) {
        throw new Error("Could not load the latest saved plots.");
      }
      if (selectedPlot) {
        const refreshedPlot = resolveFreshOption(getSections(refreshedTabs, "microdrama_plots"), selectedPlot);
        const parsedWorkingSource = parsePredefinedPromptBoxValue(instruction);
        if (
          refreshedPlot &&
          !parsedWorkingSource.error &&
          parsedWorkingSource.targetEpisode.trim() === selectedPlot.content.trim()
        ) {
          setInstruction(buildPredefinedPromptBoxValue(orientation, refreshedPlot.content));
        }
      }
    } catch (error) {
      setSourceRefreshError(
        error instanceof Error ? error.message : "Could not load the latest saved plots."
      );
    }
  }

  useEffect(() => {
    if (!copyTarget) return;
    const timeout = window.setTimeout(() => setCopyTarget(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [copyTarget]);

  useEffect(() => {
    if (!isStreaming) {
      setLoadingDotCount(1);
      return;
    }
    const interval = window.setInterval(() => {
      setLoadingDotCount((count) => (count >= 3 ? 1 : count + 1));
    }, 450);
    return () => window.clearInterval(interval);
  }, [isStreaming]);

  async function copyText(text: string, target: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopyTarget(target);
    } catch {
      setCopyTarget(null);
    }
  }

  function downloadTrainingJson() {
    const runSource = runSourceRef.current;
    if (!runSource) return;
    const completedTurns = turns.filter((turn) => turn.status === "complete" && turn.output.trim());
    if (completedTurns.length === 0) return;

    const exportedAt = new Date().toISOString();
    const latestTarget = latestCompleteTurn(turns, "draft");
    const payload = {
      schema: "plot-to-predefined-training/v1",
      exportedAt,
      documentId,
      labRunId: labRunIdRef.current,
      orientation,
      source: {
        baselinePlot: runSource.selectedPlot,
        effectiveTargetEpisode: runSource.effectiveTargetEpisode,
        targetWasEdited: runSource.targetWasEdited,
        sourceAuthority: "editable_target_episode",
        editablePrompt: instruction,
        writerGuidance: runSource.writerGuidance,
        selectedPreviousEpisodes: runSource.selectedPreviousEpisodes,
        writerInstructionHistory: writerInstructionHistoryRef.current,
      },
      pipeline: {
        finalizedArtifacts: finalized,
        turns: turns.map((turn) => ({
          id: turn.id,
          stage: turn.stage,
          mode: turn.mode,
          version: turn.version,
          status: turn.status,
          writerInstruction: turn.userInstruction,
          output: turn.output,
          error: turn.error ?? null,
          createdAt: new Date(turn.createdAt).toISOString(),
          sourceTurnId: turn.sourceTurnId ?? null,
          invalidated: turn.invalidated ?? false,
          canonOverrideConfirmed: turn.canonOverrideConfirmed ?? false,
          context: turn.contextSnapshot ?? null,
        })),
      },
      trainingPairs: completedTurns.map((turn) => ({
        stage: turn.stage,
        mode: turn.mode,
        version: turn.version,
        input: {
          writerInstruction: turn.userInstruction,
          context: turn.contextSnapshot ?? null,
        },
        output: turn.output,
      })),
      finalTarget: latestTarget
        ? {
            turnId: latestTarget.id,
            mode: latestTarget.mode,
            version: latestTarget.version,
            output: latestTarget.output,
          }
        : null,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const episodeLabel = runSource.selectedPlot.episodeNumber
      ? `episode-${runSource.selectedPlot.episodeNumber}`
      : "selected-plot";
    anchor.href = url;
    anchor.download = `plot-to-predefined-${episodeLabel}-${exportedAt.replace(/[:.]/g, "-")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function runTurn({
    turnStage,
    mode,
    userInstruction,
    retryTurnId,
    beatPlanOverride,
    dialogueDesignOverride,
    draftOverride,
    sourceTurnId,
    visibleStage,
    skipInputWarnings = false,
    canonOverrideConfirmed = false,
  }: {
    turnStage: TurnStage;
    mode: LabMode;
    userInstruction: string;
    retryTurnId?: string;
    beatPlanOverride?: string;
    dialogueDesignOverride?: string;
    draftOverride?: string;
    sourceTurnId?: string;
    visibleStage?: LabStage;
    skipInputWarnings?: boolean;
    canonOverrideConfirmed?: boolean;
  }): Promise<LabTurn | null> {
    if (isStreaming) return null;
    const runSource = runSourceRef.current;
    if (!runSource) {
      setSourceRefreshError("Start a new run to load the latest saved plot.");
      return null;
    }
    const activeSelectedPlot = runSource.selectedPlot;
    const activeSelectedPredefs = runSource.selectedPreviousEpisodes;

    if (turnStage === "beats" && stage === "inputs" && !skipInputWarnings) {
      const activeExistingPredefForPlot =
        activeSelectedPlot.episodeNumber != null
          ? runSource.allPredefinedEpisodes.find(
              (p) => p.episodeNumber === activeSelectedPlot.episodeNumber
            ) ?? null
          : null;
      if (activeExistingPredefForPlot) {
        setConfirmDialog({
          title: "Predefined already exists",
          body: `${cleanHeading(activeSelectedPlot.title)} already appears to have a predefined episode (${cleanHeading(activeExistingPredefForPlot.title)}). Continue anyway?`,
          confirmLabel: "Continue",
          onConfirm: () => {
            setConfirmDialog(null);
            void runTurn({
              turnStage,
              mode,
              userInstruction,
              retryTurnId,
              beatPlanOverride,
              dialogueDesignOverride,
              draftOverride,
              sourceTurnId,
              visibleStage,
              skipInputWarnings: true,
              canonOverrideConfirmed,
            });
          },
        });
        return null;
      }
    }

    const priorBeatPlan = beatPlanOverride ?? finalized.beats?.output ?? latestBeat?.output ?? "";
    const priorDialogueDesign =
      dialogueDesignOverride ?? finalized.dialogue?.output ?? latestDialogue?.output ?? "";
    const priorDraft = draftOverride ?? latestDraft?.output ?? "";
    const writerInstructionHistory = writerInstructionHistoryRef.current;
    const context = buildPredefinedLabContext({
      mode,
      selectedPredefs: activeSelectedPredefs,
      savedPlotText: runSource.effectiveTargetEpisode,
      guidanceText: runSource.writerGuidance,
      turnInstruction: userInstruction,
      beatPlan: priorBeatPlan,
      dialogueDesign: priorDialogueDesign,
      draft: priorDraft,
      writerInstructionHistory,
      currentInstructionCanonOverrideConfirmed: canonOverrideConfirmed,
    });
    clientTrace("predefined_lab.request", {
      documentId,
      mode,
      turnStage,
      plotTitle: cleanHeading(activeSelectedPlot.title),
      plotEpisodeNumber: activeSelectedPlot.episodeNumber,
      plotChars: runSource.effectiveTargetEpisode.length,
      targetWasEdited: runSource.targetWasEdited,
      selectedPredefs: activeSelectedPredefs.map((episode) => ({
        title: cleanHeading(episode.title),
        episodeNumber: episode.episodeNumber,
        chars: episode.content.length,
      })),
      promptBoxChars: runSource.writerGuidance.trim().length,
      turnInstructionChars: userInstruction.trim().length,
      beatPlanChars: priorBeatPlan.length,
      dialogueDesignChars: priorDialogueDesign.length,
      sourceContractChars: buildEpisodeSourceContract({
        savedPlotText: runSource.effectiveTargetEpisode,
        guidanceText: runSource.writerGuidance,
        turnInstruction: userInstruction,
        writerInstructionHistory,
        currentInstructionCanonOverrideConfirmed: canonOverrideConfirmed,
      }).length,
      draftChars: priorDraft.length,
      draftDialogueLines: countDialogueLines(priorDraft),
    });
    const agentTitle =
      turnStage === "beats"
        ? "Beat Builder"
        : turnStage === "dialogue"
        ? "Dialogue Designer"
        : mode === "predef_lab_dialogue_pass"
          ? "Dialogue Enhancer"
          : mode === "predef_lab_visual_pass"
            ? "Dialogue + Visual Enhancer"
          : mode === "predef_lab_iterate"
          ? "Draft Reviser"
          : "Episode Writer";
    const turnId = retryTurnId ?? `${Date.now()}-${turnStage}`;
    const contextSnapshot: NonNullable<LabTurn["contextSnapshot"]> = {
      selectedPlot: activeSelectedPlot,
      selectedPreviousEpisodes: activeSelectedPredefs,
      editablePrompt: instruction,
      effectiveTargetEpisode: runSource.effectiveTargetEpisode,
      writerGuidance: runSource.writerGuidance,
      beatPlan: priorBeatPlan,
      dialogueDesign: priorDialogueDesign,
      draft: priorDraft,
      requestContext: context,
      modelId,
      thinking,
      writerInstructionHistory: [
        ...writerInstructionHistory,
        { stage: turnStage, instruction: userInstruction, canonOverrideConfirmed },
      ],
    };

    setStage(visibleStage ?? turnStage);
    setIsStreaming(true);
    setRunningLabel(agentTitle);
    setCopyTarget(null);

    if (retryTurnId) {
      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === retryTurnId
            ? { ...turn, status: "running", output: "", error: undefined }
            : turn
        )
      );
    } else {
      const nextTurn: LabTurn = {
        id: turnId,
        stage: turnStage,
        userInstruction,
        agentTitle,
        mode,
        output: "",
        status: "running",
        version: nextVersion(turnStage),
        createdAt: Date.now(),
        sourceTurnId,
        sourceDraft: priorDraft,
        canonOverrideConfirmed,
        contextSnapshot,
      };
      setTurns((prev) => [...prev, nextTurn]);
    }

    try {
      const res = await fetch("/api/ai/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          documentId,
          modelId,
          thinking,
          messages: [{ role: "user", content: context }],
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "Predefined Lab request failed");
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        setTurns((prev) =>
          prev.map((turn) => (turn.id === turnId ? { ...turn, output: accumulated } : turn))
        );
      }

      if (!accumulated.trim()) {
        throw new Error("No output returned from the model.");
      }

      if (mode === "predef_lab_draft" || mode === "predef_lab_iterate") {
        const generatedDraft = accumulated;
        const finalSourceContract = buildEpisodeSourceContract({
          savedPlotText: runSource.effectiveTargetEpisode,
          guidanceText: runSource.writerGuidance,
          turnInstruction: userInstruction,
          writerInstructionHistory,
          currentInstructionCanonOverrideConfirmed: canonOverrideConfirmed,
        });
        try {
          setRunningLabel("Intention + Fidelity Check");
          const repairRes = await fetch("/api/ai/edit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "predef_lab_intention_repair",
              documentId,
              modelId,
              thinking,
              messages: [{
                role: "user",
                content: `${context}\n\n## Newly Generated Draft To Audit And Repair\n${generatedDraft}\n\n## Final Source Authority Recheck\n### Effective Target Episode\n${runSource.effectiveTargetEpisode}\n\n### Generation Instruction\n${runSource.writerGuidance || "(none)"}\n\n### Episode Source Contract\n${finalSourceContract}`,
              }],
            }),
          });
          if (!repairRes.ok) {
            const data = (await repairRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(data.error || "Intention repair request failed");
          }
          const repairReader = repairRes.body?.getReader();
          const repairDecoder = new TextDecoder();
          let repairedDraft = "";
          while (repairReader) {
            const { done, value } = await repairReader.read();
            if (done) break;
            repairedDraft += repairDecoder.decode(value, { stream: true });
          }
          let normalizedRepairedDraft = normalizeNarrativeDayAgainstEvidence(
            normalizePredefinedLabReadableOutput(repairedDraft),
            runSource.effectiveTargetEpisode,
            context
          );
          let repairedValidation = validateNewPredefinedDraft(normalizedRepairedDraft);
          const firstCoverage = p1AnnotationCoverage(normalizedRepairedDraft);
          if (normalizedRepairedDraft && (!repairedValidation.ok || !firstCoverage.complete)) {
            clientTrace("predefined_lab.annotation_regeneration_requested", {
              documentId,
              mode,
              turnStage,
              ...firstCoverage,
            });
            const retryRes = await fetch("/api/ai/edit", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "predef_lab_intention_repair",
                documentId,
                modelId,
                thinking,
                messages: [{
                  role: "user",
                  content: `${context}\n\n## Newly Generated Draft To Audit And Repair\n${normalizedRepairedDraft}\n\n## Required Correction\nThe previous pass failed these output-contract checks:\n- ${repairedValidation.errors.join("\n- ")}\n\nThe annotation pass covered ${firstCoverage.dramaCoveredSequenceCount}/${firstCoverage.sequenceCount} sequences with Drama and ${firstCoverage.intentionCoveredSequenceCount}/${firstCoverage.sequenceCount} with an adjacent key-Visual Intention. Regenerate the complete episode with exactly one Drama and one key-Visual Intention per sequence, no more than 3 of either per episode. Preserve all other useful Visual beats; Visual count is not capped.\n\n## Final Source Authority Recheck\n### Effective Target Episode\n${runSource.effectiveTargetEpisode}\n\n### Generation Instruction\n${runSource.writerGuidance || "(none)"}\n\n### Episode Source Contract\n${finalSourceContract}`,
                }],
              }),
            });
            if (retryRes.ok) {
              const retryReader = retryRes.body?.getReader();
              const retryDecoder = new TextDecoder();
              let retriedDraft = "";
              while (retryReader) {
                const { done, value } = await retryReader.read();
                if (done) break;
                retriedDraft += retryDecoder.decode(value, { stream: true });
              }
              const normalizedRetriedDraft = normalizeNarrativeDayAgainstEvidence(
                normalizePredefinedLabReadableOutput(retriedDraft),
                runSource.effectiveTargetEpisode,
                context
              );
              const retriedValidation = validateNewPredefinedDraft(normalizedRetriedDraft);
              if (normalizedRetriedDraft && retriedValidation.ok) {
                normalizedRepairedDraft = normalizedRetriedDraft;
                repairedValidation = retriedValidation;
              }
            }
          }
          if (!normalizedRepairedDraft || !repairedValidation.ok) {
            clientTrace("predefined_lab.intention_repair_rejected", {
              documentId,
              mode,
              turnStage,
              errors: normalizedRepairedDraft
                ? repairedValidation.errors
                : ["The repair pass returned no output."],
            });
          } else {
            accumulated = normalizedRepairedDraft;
            setTurns((prev) =>
              prev.map((turn) => (turn.id === turnId ? { ...turn, output: accumulated } : turn))
            );
            clientTrace("predefined_lab.intention_repair_applied", {
              documentId,
              mode,
              turnStage,
              beforeChars: generatedDraft.length,
              afterChars: accumulated.length,
            });
          }
        } catch (repairError) {
          clientTrace("predefined_lab.intention_repair_failed", {
            documentId,
            mode,
            turnStage,
            error: repairError instanceof Error ? repairError.message : String(repairError),
          });
        } finally {
          setRunningLabel(agentTitle);
        }

        const validation = validateNewPredefinedDraft(accumulated);
        if (!validation.ok) {
          clientTrace("predefined_lab.intention_contract_warning", {
            documentId,
            mode,
            turnStage,
            errors: validation.errors,
          });
        }
        const coverageWarnings = intentionCoverageWarnings(accumulated);
        if (coverageWarnings.length > 0) {
          clientTrace("predefined_lab.intention_coverage_warning", {
            documentId,
            mode,
            turnStage,
            warnings: coverageWarnings,
          });
        }
      }
      if (mode === "predef_lab_dialogue_pass") {
        const validation = validateDialogueEnhancement(priorDraft, accumulated);
        if (!validation.ok) {
          throw new Error(`Dialogue enhancement failed validation: ${validation.errors.join(" ")}`);
        }
      }
      if (mode === "predef_lab_visual_pass") {
        const validation = validateVisualEnhancement(priorDraft, accumulated);
        if (!validation.ok) {
          throw new Error(`Visual enhancement failed validation: ${validation.errors.join(" ")}`);
        }
      }

      const originalTurn = retryTurnId ? turns.find((turn) => turn.id === retryTurnId) : null;
      const completedTurn: LabTurn = {
        id: turnId,
        stage: turnStage,
        userInstruction,
        agentTitle,
        mode,
        output: accumulated,
        status: "complete",
        version: originalTurn?.version ?? nextVersion(turnStage),
        createdAt: originalTurn?.createdAt ?? Date.now(),
        sourceTurnId: originalTurn?.sourceTurnId ?? sourceTurnId,
        sourceDraft: originalTurn?.sourceDraft ?? priorDraft,
        canonOverrideConfirmed,
        contextSnapshot,
      };
      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === turnId
            ? {
                ...turn,
                status: "complete",
                output: accumulated,
                sourceTurnId: originalTurn?.sourceTurnId ?? sourceTurnId,
                sourceDraft: originalTurn?.sourceDraft ?? priorDraft,
                canonOverrideConfirmed,
                contextSnapshot,
              }
            : turn
        )
      );
      const normalizedInstruction = userInstruction.trim();
      const latestWriterInstruction = writerInstructionHistoryRef.current.at(-1);
      if (
        normalizedInstruction &&
        (latestWriterInstruction?.stage !== turnStage ||
          latestWriterInstruction.instruction.trim() !== normalizedInstruction ||
          Boolean(latestWriterInstruction.canonOverrideConfirmed) !== canonOverrideConfirmed)
      ) {
        writerInstructionHistoryRef.current = [
          ...writerInstructionHistoryRef.current,
          {
            stage: turnStage,
            instruction: normalizedInstruction,
            canonOverrideConfirmed,
          },
        ];
      }
      clientTrace("predefined_lab.response", {
        documentId,
        mode,
        turnStage,
        outputChars: accumulated.length,
        dialogueLines: countDialogueLines(accumulated),
        beforeDialogueLines: countDialogueLines(priorDraft),
        leakedImportTags: /^\s*\[(H\d|P|UL|OL)\]/m.test(accumulated),
        hasCommentary: /\b(rationale|analysis|knowledge audit|here is|here's)\b/i.test(accumulated),
      });
      if (mode === "predef_lab_draft" && turnStage === "draft" && !priorDraft.trim() && !retryTurnId) {
        clientTrace("predefined_lab.first_draft_text", {
          documentId,
          modelId,
          thinking,
          outputChars: accumulated.length,
          dialogueLines: countDialogueLines(accumulated),
          text: accumulated,
        });
        try {
          const captureRes = await fetch(`/api/documents/${documentId}/lineage-snapshots`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceSurface: "predefined_lab",
              snapshotKind: "first_generation",
              textRaw: accumulated,
              episodeNumber: activeSelectedPlot.episodeNumber,
              episodeTitle: cleanHeading(activeSelectedPlot.title),
              labRunId: labRunIdRef.current,
              labTurnId: turnId,
              turnIndex: completedTurn.version,
              targetPlotText: runSource.effectiveTargetEpisode,
              targetPlotSectionUid: activeSelectedPlot.sectionUid,
              targetPlotSpineId: runSource.targetWasEdited ? null : activeSelectedPlot.spineId,
              targetPlotSpineRevisionId: runSource.targetWasEdited ? null : activeSelectedPlot.spineRevisionId,
              baseTargetPlotSpineRevisionId: activeSelectedPlot.spineRevisionId,
              writerInstruction: runSource.writerGuidance,
              modelId,
              promptMode: mode,
              selectedPreviousEpisodes: activeSelectedPredefs.map((episode) => ({
                sectionUid: episode.sectionUid,
                spineId: episode.spineId,
                generationRunId: episode.generationRunId,
                episodeNumber: episode.episodeNumber,
                title: cleanHeading(episode.title),
                chars: episode.content.length,
              })),
            }),
          });
          clientTrace("predefined_lab.first_generation_capture", {
            documentId,
            ok: captureRes.ok,
            status: captureRes.status,
            labRunId: labRunIdRef.current,
            turnId,
          });
        } catch (captureErr) {
          clientTrace("predefined_lab.first_generation_capture_failed", {
            documentId,
            labRunId: labRunIdRef.current,
            turnId,
            message: captureErr instanceof Error ? captureErr.message : String(captureErr),
          });
        }
      }
      if (mode === "predef_lab_dialogue_pass" || mode === "predef_lab_visual_pass") {
        try {
          await fetch(`/api/documents/${documentId}/lineage-snapshots`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceSurface: "predefined_lab",
              snapshotKind: "interim_generation",
              enhancementStage: mode === "predef_lab_dialogue_pass" ? "dialogue" : "visual",
              textRaw: accumulated,
              episodeNumber: activeSelectedPlot.episodeNumber,
              episodeTitle: cleanHeading(activeSelectedPlot.title),
              labRunId: labRunIdRef.current,
              labTurnId: turnId,
              turnIndex: completedTurn.version,
              targetPlotText: runSource.effectiveTargetEpisode,
              targetPlotSectionUid: activeSelectedPlot.sectionUid,
              targetPlotSpineId: runSource.targetWasEdited ? null : activeSelectedPlot.spineId,
              targetPlotSpineRevisionId: runSource.targetWasEdited ? null : activeSelectedPlot.spineRevisionId,
              baseTargetPlotSpineRevisionId: activeSelectedPlot.spineRevisionId,
              writerInstruction: userInstruction,
              modelId: "gemini-3.1-pro-preview",
              promptMode: mode,
              selectedPreviousEpisodes: activeSelectedPredefs.map((episode) => ({
                sectionUid: episode.sectionUid,
                spineId: episode.spineId,
                generationRunId: episode.generationRunId,
                episodeNumber: episode.episodeNumber,
                title: cleanHeading(episode.title),
                chars: episode.content.length,
              })),
            }),
          });
        } catch (captureErr) {
          clientTrace("predefined_lab.enhancement_capture_failed", {
            documentId,
            mode,
            turnId,
            message: captureErr instanceof Error ? captureErr.message : String(captureErr),
          });
        }
      }
      return completedTurn;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Predefined Lab failed";
      clientTrace("predefined_lab.failed", {
        documentId,
        mode,
        turnStage,
        message,
      });
      setTurns((prev) =>
        prev.map((turn) =>
          turn.id === turnId ? { ...turn, status: "failed", error: message } : turn
        )
      );
      const originalTurn = retryTurnId ? turns.find((turn) => turn.id === retryTurnId) : null;
      return {
        id: turnId,
        stage: turnStage,
        userInstruction,
        agentTitle,
        mode,
        output: "",
        status: "failed",
        version: originalTurn?.version ?? nextVersion(turnStage),
        error: message,
        createdAt: originalTurn?.createdAt ?? Date.now(),
        sourceTurnId: originalTurn?.sourceTurnId ?? sourceTurnId,
        sourceDraft: originalTurn?.sourceDraft ?? priorDraft,
      };
    } finally {
      setIsStreaming(false);
      setRunningLabel("");
    }
  }

  async function buildInitialBeats() {
    const parsedWorkingSource = parsePredefinedPromptBoxValue(instruction);
    if (parsedWorkingSource.error) {
      setSourceRefreshError(parsedWorkingSource.error);
      return;
    }
    const defaultInstruction = selectedPlot
      ? parsePredefinedPromptBoxValue(
          buildPredefinedPromptBoxValue(orientation, selectedPlot.content)
        ).instruction
      : "";
    const promptWasEdited = parsedWorkingSource.instruction.trim() !== defaultInstruction.trim();
    await runWithCanonChangeConfirmation(
      parsedWorkingSource.instruction,
      async (canonOverrideConfirmed) => {
        await runWithLabPreflight(async () => {
          setCanonOverrideRequested(false);
          if (autoRunToDraft) {
            await runAutoPipeline(canonOverrideConfirmed);
            return;
          }
          await runTurn({
            turnStage: "beats",
            mode: "predef_lab_beats",
            userInstruction: "Build key beats from the effective Target Episode.",
            canonOverrideConfirmed,
          });
        });
      },
      promptWasEdited
    );
  }

  async function runAutoPipeline(canonOverrideConfirmed = false) {
    const startedAt = Date.now();
    setAutoPipelineStartedAt(startedAt);
    setAutoPipelineStep("beats");
    setStage("draft");
    setComposerText("");
    const beat = await runTurn({
      turnStage: "beats",
      mode: "predef_lab_beats",
      userInstruction: "Build key beats from the effective Target Episode.",
      visibleStage: "draft",
      skipInputWarnings: true,
      canonOverrideConfirmed,
    });
    if (!beat || beat.status !== "complete") {
      setAutoPipelineStep("failed");
      setStage("beats");
      return;
    }

    const finalizedBeat = {
      output: beat.output,
      version: beat.version,
      finalizedAt: Date.now(),
    };
    setFinalized({ beats: finalizedBeat });

    setAutoPipelineStep("dialogue");
    const dialogue = await runTurn({
      turnStage: "dialogue",
      mode: "predef_lab_dialogue_design",
      userInstruction: DEFAULT_DIALOGUE_DESIGN_INSTRUCTION,
      beatPlanOverride: finalizedBeat.output,
      visibleStage: "draft",
      skipInputWarnings: true,
    });
    if (!dialogue || dialogue.status !== "complete") {
      setAutoPipelineStep("failed");
      setStage("dialogue");
      return;
    }

    const finalizedDialogue = {
      output: dialogue.output,
      version: dialogue.version,
      finalizedAt: Date.now(),
    };
    setFinalized({ beats: finalizedBeat, dialogue: finalizedDialogue });

    setAutoPipelineStep("draft");
    const draft = await runTurn({
      turnStage: "draft",
      mode: "predef_lab_draft",
      userInstruction: "Write episode draft from finalized key beats and approved dialogue design.",
      beatPlanOverride: finalizedBeat.output,
      dialogueDesignOverride: finalizedDialogue.output,
      visibleStage: "draft",
      skipInputWarnings: true,
    });
    setAutoPipelineStep(draft?.status === "complete" ? "complete" : "failed");
  }

  async function runWithCanonChangeConfirmation(
    feedback: string,
    action: (canonOverrideConfirmed: boolean) => Promise<void>,
    requireReview = false
  ) {
    const needsConfirmation =
      feedback.trim().length > 0 &&
      (requireReview || canonOverrideRequested || looksLikeLockedTruthChange(feedback));
    if (!needsConfirmation) {
      await action(false);
      return;
    }

    setConfirmDialog({
      title: "Does this conflict with the plot or previous episodes?",
      body: "This note may conflict with the selected plot or something already shown in previous episodes, such as who is present, what happened, what the characters know, the order of events, or the ending. Choose whether to follow those existing details or use your change in this episode and every following step.",
      cancelLabel: "No, follow existing details",
      confirmLabel: "Yes, use my change",
      onCancel: async () => {
        setConfirmDialog(null);
        setCanonOverrideRequested(false);
        await action(false);
      },
      onConfirm: async () => {
        setConfirmDialog(null);
        setCanonOverrideRequested(false);
        await action(true);
      },
    });
  }

  async function sendComposer() {
    const text = composerText.trim();
    if (isStreaming) return;
    const firstDialogue = stage === "dialogue" && !latestDialogue && finalized.beats;
    const firstDraft = stage === "draft" && !latestDraft && finalized.beats && finalized.dialogue;
    if (!text && !firstDialogue && !firstDraft) return;
    await runWithCanonChangeConfirmation(text, async (canonOverrideConfirmed) => {
      await runWithLabPreflight(async () => {
        setComposerText("");
        setCanonOverrideRequested(false);
        await runTurn({
          turnStage: stage === "draft" ? "draft" : stage === "dialogue" ? "dialogue" : "beats",
          mode:
            stage === "draft"
              ? firstDraft
                ? "predef_lab_draft"
                : "predef_lab_iterate"
              : stage === "dialogue"
                ? "predef_lab_dialogue_design"
                : "predef_lab_beats",
          userInstruction:
            text ||
            (stage === "dialogue"
              ? DEFAULT_DIALOGUE_DESIGN_INSTRUCTION
              : "Write episode draft from finalized key beats and approved dialogue design."),
          canonOverrideConfirmed,
        });
      });
    });
  }

  async function retryTurn(turn: LabTurn) {
    await runWithLabPreflight(async () => {
      const retried = await runTurn({
        turnStage: turn.stage,
        mode: turn.mode,
        userInstruction: turn.userInstruction,
        retryTurnId: turn.id,
        draftOverride: turn.sourceDraft,
        sourceTurnId: turn.sourceTurnId,
        canonOverrideConfirmed: turn.canonOverrideConfirmed ?? false,
      });
      if (turn.mode === "predef_lab_dialogue_pass" && retried?.status === "complete") {
        await runVisualEnhancer(retried);
      }
    });
  }

  async function rerunTurn(turn: LabTurn) {
    if (isStreaming) return;
    const feedback = composerText.trim();
    await runWithCanonChangeConfirmation(feedback, async (canonOverrideConfirmed) => {
      await runWithLabPreflight(async () => {
        setComposerText("");
        setCanonOverrideRequested(false);
        await runTurn({
          turnStage: turn.stage,
          mode: turn.mode,
          userInstruction: feedback || `Rerun ${turn.agentTitle} from the latest saved output and current context.`,
          draftOverride:
            turn.mode === "predef_lab_dialogue_pass" || turn.mode === "predef_lab_visual_pass"
              ? turn.sourceDraft
              : undefined,
          sourceTurnId: turn.sourceTurnId,
          canonOverrideConfirmed,
        });
      });
    });
  }

  function startEditTurn(turn: LabTurn) {
    setEditingTurnId(turn.id);
    setEditingText(turn.output);
  }

  function cancelEditTurn() {
    setEditingTurnId(null);
    setEditingText("");
  }

  function saveEditedTurn(turn: LabTurn) {
    const output = editingText;
    if (turn.mode === "predef_lab_dialogue_pass" && turn.sourceDraft) {
      const validation = validateDialogueEnhancement(turn.sourceDraft, output);
      if (!validation.ok) {
        setConfirmDialog({
          title: "Dialogue edit cannot be saved",
          body: validation.errors.join(" "),
          confirmLabel: "Keep editing",
          cancelLabel: "Cancel edit",
          onConfirm: () => setConfirmDialog(null),
          onCancel: () => {
            setConfirmDialog(null);
            cancelEditTurn();
          },
        });
        return;
      }
    }
    if (turn.mode === "predef_lab_visual_pass" && turn.sourceDraft) {
      const validation = validateVisualEnhancement(turn.sourceDraft, output);
      if (!validation.ok) {
        setConfirmDialog({
          title: "Visual edit cannot be saved",
          body: validation.errors.join(" "),
          confirmLabel: "Keep editing",
          cancelLabel: "Cancel edit",
          onConfirm: () => setConfirmDialog(null),
          onCancel: () => {
            setConfirmDialog(null);
            cancelEditTurn();
          },
        });
        return;
      }
    }
    setTurns((prev) =>
      prev.map((item) => {
        if (item.id === turn.id) return { ...item, output };
        if (item.sourceTurnId === turn.id) return { ...item, invalidated: true };
        const parent = prev.find((candidate) => candidate.id === item.sourceTurnId);
        if (parent?.sourceTurnId === turn.id) return { ...item, invalidated: true };
        return item;
      })
    );
    setFinalized((prev) => {
      if (turn.stage === "beats" && prev.beats?.version === turn.version) {
        return { ...prev, beats: { ...prev.beats, output } };
      }
      if (turn.stage === "dialogue" && prev.dialogue?.version === turn.version) {
        return { ...prev, dialogue: { ...prev.dialogue, output } };
      }
      return prev;
    });
    cancelEditTurn();
  }

  async function generateDialogueFromFinalizedBeats() {
    if (!latestBeat || isStreaming) return;
    await runWithLabPreflight(async () => {
      const finalizedBeat = {
        output: latestBeat.output,
        version: latestBeat.version,
        finalizedAt: Date.now(),
      };
      setFinalized((prev) => ({ ...prev, beats: finalizedBeat }));
      setStage("dialogue");
      await runTurn({
        turnStage: "dialogue",
        mode: "predef_lab_dialogue_design",
        userInstruction: DEFAULT_DIALOGUE_DESIGN_INSTRUCTION,
        beatPlanOverride: finalizedBeat.output,
      });
    });
  }

  async function generateDraftFromApprovedDialogue() {
    if (!latestDialogue || !finalized.beats || isStreaming) return;
    await runWithLabPreflight(async () => {
      const finalizedDialogue = {
        output: latestDialogue.output,
        version: latestDialogue.version,
        finalizedAt: Date.now(),
      };
      setFinalized((prev) => ({ ...prev, dialogue: finalizedDialogue }));
      setStage("draft");
      setComposerText("");
      await runTurn({
        turnStage: "draft",
        mode: "predef_lab_draft",
        userInstruction: "Write episode draft from finalized key beats and approved dialogue design.",
        dialogueDesignOverride: finalizedDialogue.output,
      });
    });
  }

  async function runVisualEnhancer(dialogueTurn: LabTurn) {
    return runTurn({
      turnStage: "draft",
      mode: "predef_lab_visual_pass",
      userInstruction: "Enhance visual performance while preserving every dialogue word, speaker, modality, and turn.",
      draftOverride: dialogueTurn.output,
      sourceTurnId: dialogueTurn.id,
      visibleStage: "draft",
      skipInputWarnings: true,
    });
  }

  async function runDialogueEnhancer() {
    if (!latestBaseDraft || isStreaming) return;
    await runWithLabPreflight(async () => {
      setComposerText("");
      setTurns((prev) =>
        prev.map((turn) =>
          turn.stage === "draft" &&
          (turn.mode === "predef_lab_dialogue_pass" || turn.mode === "predef_lab_visual_pass")
            ? { ...turn, invalidated: true }
            : turn
        )
      );
      const dialogueTurn = await runTurn({
        turnStage: "draft",
        mode: "predef_lab_dialogue_pass",
        userInstruction: "Enhance dialogue rhythm and human response without changing meaning, facts, knowledge, order, outcome, or ending.",
        draftOverride: latestBaseDraft.output,
        sourceTurnId: latestBaseDraft.id,
        visibleStage: "draft",
        skipInputWarnings: true,
      });
      if (!dialogueTurn || dialogueTurn.status !== "complete") return;
      await runVisualEnhancer(dialogueTurn);
    });
  }

  async function regenerateVisuals() {
    if (!latestDialogueEnhancement || isStreaming) return;
    await runWithLabPreflight(async () => {
      setTurns((prev) =>
        prev.map((turn) =>
          turn.mode === "predef_lab_visual_pass" && turn.sourceTurnId === latestDialogueEnhancement.id
            ? { ...turn, invalidated: true }
            : turn
        )
      );
      await runVisualEnhancer(latestDialogueEnhancement);
    });
  }

  function editInputs() {
    if (turns.length > 0) {
      setConfirmDialog({
        title: "Edit inputs?",
        body: "This clears the current Lab run and returns to input selection.",
        confirmLabel: "Edit inputs",
        onConfirm: () => {
          setConfirmDialog(null);
          setStage("inputs");
          setTurns([]);
          setFinalized({});
          setComposerText("");
          setCanonOverrideRequested(false);
          setEditingTurnId(null);
          setEditingText("");
          setCopyTarget(null);
          setAutoRunToDraft(false);
          setAutoPipelineStep("idle");
          setAutoPipelineStartedAt(null);
          runSourceRef.current = null;
          setSourceRefreshError(null);
          labRunIdRef.current = newLabRunId();
          writerInstructionHistoryRef.current = [];
          promptLoadedPlotIdRef.current = selectedPlotId;
        },
      });
      return;
    }
    setStage("inputs");
    setTurns([]);
    setFinalized({});
    setComposerText("");
    setCanonOverrideRequested(false);
    setEditingTurnId(null);
    setEditingText("");
    setCopyTarget(null);
    setAutoRunToDraft(false);
    setAutoPipelineStep("idle");
    setAutoPipelineStartedAt(null);
    runSourceRef.current = null;
    setSourceRefreshError(null);
    labRunIdRef.current = newLabRunId();
    writerInstructionHistoryRef.current = [];
  }

  function nextRun() {
    setConfirmDialog({
      title: "Move to next episode?",
      body: "This closes the current Lab run. Copy anything you want to keep before moving on.",
      confirmLabel: "Next episode",
      onConfirm: () => {
        setConfirmDialog(null);
        setStage("inputs");
        setSelectedPlotId("");
        setSelectedPredefIds([]);
        setPredefManuallyChanged(false);
        setInstruction("");
        promptLoadedPlotIdRef.current = null;
        setTurns([]);
        setFinalized({});
        setComposerText("");
        setCanonOverrideRequested(false);
        setEditingTurnId(null);
        setEditingText("");
        setCopyTarget(null);
        setAutoRunToDraft(false);
        setAutoPipelineStep("idle");
        setAutoPipelineStartedAt(null);
        runSourceRef.current = null;
        setSourceRefreshError(null);
        labRunIdRef.current = newLabRunId();
        writerInstructionHistoryRef.current = [];
      },
    });
  }

  function renderTurnBadge(turn: LabTurn) {
    if (turn.invalidated) return "STALE";
    if (turn.status === "running") return "RUNNING";
    if (turn.status === "failed") return "FAILED";
    const latest = latestCompleteTurn(turns, turn.stage);
    return latest?.id === turn.id ? `LATEST v${turn.version}` : `OLD v${turn.version}`;
  }

  function copyButtonClass(target: string, extra = "") {
    const copied = copyTarget === target;
    return `${extra} ${
      copied
        ? "border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700"
        : "border-border text-muted-foreground hover:bg-muted"
    }`;
  }

  function animatedWaitingText(label = "Generating") {
    return `${label}${".".repeat(loadingDotCount)}`;
  }

  function renderInputs() {
    return (
      <section className="rounded-lg border border-border bg-card p-4 shadow-sm">
        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="predefined-lab-plot" className="text-sm font-medium text-foreground">
                Select Microdrama Plot
              </label>
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => void refreshLatestInputs()}
                className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                Refresh
              </button>
            </div>
            <select
              id="predefined-lab-plot"
              value={selectedPlotId}
              onChange={(e) => handleSelectedPlotChange(e.target.value)}
              disabled={isStreaming}
              className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none"
            >
              <option value="">Select...</option>
              {plotOptions.map((plot) => (
                <option key={plot.id} value={plot.id}>
                  {shortHeading(plot.title)}
                </option>
              ))}
            </select>
          </div>

          {sourceRefreshError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
              {sourceRefreshError}
            </div>
          )}

          {selectedPlot && existingPredefForPlot && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              {compactLabel(selectedPlot)} already has a predefined episode. You can continue, but this may overwrite the same episode intent.
            </div>
          )}

          <div ref={predefPickerRef}>
            <label className="block">
              <span className="text-sm font-medium text-foreground">Previous predefined episodes to send</span>
              <button
                type="button"
                disabled={isStreaming || predefOptions.length === 0}
                aria-expanded={predefPickerOpen}
                onClick={() => setPredefPickerOpen((open) => !open)}
                className="mt-1 flex w-full items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-left text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{predefSummary}</span>
                <span className="text-xs text-muted-foreground">
                  {selectedPredefIds.length}/{predefOptions.length}
                </span>
              </button>
            </label>
            {predefPickerOpen && (
              <div className="mt-2 rounded-md border border-border bg-background p-2">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {selectedPredefIds.length}/{predefOptions.length} selected
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPredefManuallyChanged(true);
                        setSelectedPredefIds(predefOptions.map((episode) => episode.id));
                      }}
                      className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPredefManuallyChanged(true);
                        setSelectedPredefIds([]);
                      }}
                      className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      None
                    </button>
                    <button
                      type="button"
                      onClick={() => setPredefPickerOpen(false)}
                      className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-muted"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto">
                  {predefOptions.map((episode) => {
                    const active = selectedPredefIds.includes(episode.id);
                    return (
                      <label
                        key={episode.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-muted"
                        title={cleanHeading(episode.title)}
                      >
                        <input
                          type="checkbox"
                          checked={active}
                          disabled={isStreaming}
                          onChange={() => {
                            setPredefManuallyChanged(true);
                            setSelectedPredefIds((prev) =>
                              active ? prev.filter((id) => id !== episode.id) : [...prev, episode.id]
                            );
                          }}
                          className="h-4 w-4 rounded border-border text-emerald-600 focus:ring-emerald-500"
                        />
                        <span className="min-w-0 truncate">{compactLabel(episode)}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="mt-2 flex justify-end border-t border-border pt-2">
                  <button
                    type="button"
                    onClick={() => setPredefPickerOpen(false)}
                    className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>

          {missingPredefHeadings && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              Predefined Episodes has content but no H3 episode headings, so previous episode context cannot be selected.
            </div>
          )}

          <label className="block">
            <span className="text-sm font-medium text-foreground">Target episode + instruction</span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              Edit the preloaded Target Episode directly, then adjust the Instruction if needed. These edits apply to this Lab run only and do not change the Microdrama Plots tab.
            </span>
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={handleTextareaLineMoveKeyDown}
              disabled={isStreaming}
              placeholder={'Target Episode:\n<selected plot>\n\nInstruction:\n<generation instruction>'}
              className="mt-2 h-64 min-h-56 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed text-foreground focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <label className="flex min-w-[220px] items-start gap-3">
            <input
              type="checkbox"
              checked={autoRunToDraft}
              onChange={(event) => setAutoRunToDraft(event.target.checked)}
              disabled={isStreaming}
              className="mt-1 h-4 w-4 rounded border-border text-emerald-600 focus:ring-emerald-500"
            />
            <span>
              <span className="block text-sm font-medium text-foreground">Auto-run to Draft</span>
              <span className="block text-xs leading-relaxed text-muted-foreground">
                Runs key beats, dialogue, and draft without stopping for review.
              </span>
            </span>
          </label>
          <button
            type="button"
            disabled={!selectedPlot || !instruction.trim() || isStreaming}
            onClick={buildInitialBeats}
            className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isStreaming
              ? `Running ${visibleRunningLabel || "Pipeline"}...`
              : autoRunToDraft
                ? "Generate Draft"
                : "Build Key Beats"}
          </button>
        </div>
      </section>
    );
  }

  function renderContextBar() {
    return (
      <section className="rounded-lg border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-foreground">
              {stage === "draft" || stage === "dialogue" ? "Finalized Context" : "Context"}
            </span>
            <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              Plot: {selectedPlot ? shortHeading(selectedPlot.title, 24) : "None"}
            </span>
            <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              Previous predefined: {predefSummary}
            </span>
            {(stage === "draft" || stage === "dialogue") && finalized.beats && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                Key Beats: Finalized v{finalized.beats.version}
              </span>
            )}
            {stage === "draft" && finalized.dialogue && (
              <span className="rounded-full bg-cyan-50 px-2.5 py-1 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300">
                Dialogue: Approved v{finalized.dialogue.version}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={isStreaming}
            onClick={editInputs}
            className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            Edit inputs
          </button>
        </div>
      </section>
    );
  }

  function renderTimeline() {
    if (visibleTurns.length === 0) {
      return (
        <section className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          {stage === "draft"
            ? autoPipelineStep === "complete"
              ? "First draft generated from auto-run. Review it below, or add a change request and rerun."
              : autoPipelineStartedAt
                ? "Auto-run is building your first draft. The generated draft will appear here."
                : "Add a change request below, or generate the episode draft from the approved pipeline context."
            : stage === "dialogue"
              ? "Key beats are finalized. Build a dialogue design, then approve it for episode drafting."
              : "Key beat generation will appear here."}
        </section>
      );
    }

    return (
      <section className="space-y-4">
        {visibleTurns.map((turn) => {
          const latestForStage = latestCompleteTurn(turns, turn.stage);
          const isLatestTurn = latestForStage?.id === turn.id;
          const isEditing = editingTurnId === turn.id;
          const visibleOutput = isEditing ? editingText : turn.output;
          return (
          <div key={turn.id} className="space-y-3">
            {turn.mode !== "predef_lab_visual_pass" && (
              <article className="rounded-lg border border-border bg-muted p-4">
                <h2 className="mb-2 text-sm font-semibold text-foreground">User</h2>
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">
                  {turn.userInstruction}
                </pre>
              </article>
            )}

            <article
              className={`rounded-lg border p-4 ${
                turn.invalidated
                  ? "border-border bg-muted/60"
                  : turn.status === "failed"
                  ? "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30"
                  : "border-emerald-200 bg-card dark:border-emerald-900"
              }`}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{turn.agentTitle}</h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      turn.invalidated
                        ? "bg-muted text-muted-foreground"
                        : turn.status === "failed"
                        ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200"
                        : turn.status === "running"
                          ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-200"
                          : latestCompleteTurn(turns, turn.stage)?.id === turn.id
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200"
                            : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {renderTurnBadge(turn)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {turn.status === "complete" && (
                    <>
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={() => saveEditedTurn(turn)}
                            className="rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={cancelEditTurn}
                            className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => startEditTurn(turn)}
                          className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
                        >
                          Edit
                        </button>
                      )}
                      {isLatestTurn && !isEditing && (
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => void rerunTurn(turn)}
                          className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
                        >
                          Rerun
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyText(visibleOutput, `${turn.id}-top`)}
                        className={copyButtonClass(
                          `${turn.id}-top`,
                          "rounded-md border px-2 py-1 text-xs transition-colors"
                        )}
                      >
                        {copyTarget === `${turn.id}-top` ? "Copied" : "Copy"}
                      </button>
                    </>
                  )}
                  {turn.status === "failed" && (
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => retryTurn(turn)}
                      className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
                    >
                      Retry
                    </button>
                  )}
                </div>
              </div>
              {isEditing ? (
                <textarea
                  value={editingText}
                  onChange={(event) => setEditingText(event.target.value)}
                  onKeyDown={handleTextareaLineMoveKeyDown}
                  className="min-h-72 w-full resize-y rounded-md border border-border bg-background px-3 py-2 font-sans text-sm leading-relaxed text-foreground focus:border-emerald-500 focus:outline-none"
                />
              ) : (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">
                  {turn.status === "failed"
                    ? `Failed: ${turn.error ?? "Predefined Lab failed"}`
                    : turn.output || animatedWaitingText()}
                </pre>
              )}
              {turn.status === "complete" && (
                <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        disabled={isStreaming}
                        onClick={cancelEditTurn}
                        className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isStreaming}
                        onClick={() => saveEditedTurn(turn)}
                        className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Save
                      </button>
                    </>
                  ) : isLatestTurn ? (
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => void rerunTurn(turn)}
                      className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
                    >
                      Rerun
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => copyText(visibleOutput, `${turn.id}-bottom`)}
                    className={copyButtonClass(
                      `${turn.id}-bottom`,
                      "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
                    )}
                  >
                    {copyTarget === `${turn.id}-bottom` ? "Copied" : "Copy"}
                  </button>
                </div>
              )}
            </article>
          </div>
          );
        })}
      </section>
    );
  }

  function renderAutoPipelineProgress() {
    if (!autoPipelineStartedAt || autoPipelineStep === "idle") return null;

    const statusCopy: Record<AutoPipelineStep, { title: string; detail: string }> = {
      idle: { title: "", detail: "" },
      beats: {
        title: animatedWaitingText("Building key beats"),
        detail: "Auto-run is working in the background.",
      },
      dialogue: {
        title: animatedWaitingText("Designing dialogue"),
        detail: "Key beats are done. Dialogue design is running now.",
      },
      draft: {
        title: animatedWaitingText("Writing first draft"),
        detail: "Dialogue design is done. The episode draft is being generated.",
      },
      complete: {
        title: "Base draft ready.",
        detail: "Review it, then press Enhance Dialogue + Visuals to run both passes and return one final result.",
      },
      failed: {
        title: "Auto-run stopped.",
        detail: "A pipeline step failed. Review the visible stage and rerun that step.",
      },
    };
    const copy = statusCopy[autoPipelineStep];
    const isFailed = autoPipelineStep === "failed";
    const isComplete = autoPipelineStep === "complete";

    return (
      <section
        className={`rounded-md border px-4 py-3 shadow-sm ${
          isFailed
            ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900/70 dark:bg-red-950/30 dark:text-red-100"
            : isComplete
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/20 dark:text-emerald-100"
              : "border-cyan-200 bg-cyan-50/70 text-cyan-900 dark:border-cyan-900/60 dark:bg-cyan-950/20 dark:text-cyan-100"
        }`}
      >
        <p className="text-sm font-semibold">{copy.title}</p>
        <p className="mt-1 text-xs opacity-80">{copy.detail}</p>
      </section>
    );
  }

  function renderPipelineSummary() {
    if (stage !== "draft") return null;
    const pipelineTurns = turns.filter(
      (turn) => turn.stage !== "draft" && turn.status === "complete"
    );
    if (pipelineTurns.length === 0) return null;

    return (
      <details className="rounded-lg border border-border bg-card shadow-sm">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground">
          Pipeline
        </summary>
        <div className="space-y-3 border-t border-border px-4 py-3">
          {pipelineTurns.map((turn) => (
            <section key={`pipeline-${turn.id}`} className="rounded-md border border-border bg-background p-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-foreground">
                  {turn.agentTitle} v{turn.version}
                </span>
                <button
                  type="button"
                  onClick={() => copyText(turn.output, `${turn.id}-pipeline`)}
                  className={copyButtonClass(
                    `${turn.id}-pipeline`,
                    "rounded-md border px-2 py-1 text-xs transition-colors"
                  )}
                >
                  {copyTarget === `${turn.id}-pipeline` ? "Copied" : "Copy"}
                </button>
              </div>
              <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-foreground">
                {turn.output}
              </pre>
            </section>
          ))}
        </div>
      </details>
    );
  }

  function renderComposer() {
    const isDraftStage = stage === "draft";
    const isDialogueStage = stage === "dialogue";
    const isFirstDialogue = isDialogueStage && !latestDialogue && finalized.beats;
    const isFirstDraft = isDraftStage && !latestDraft && finalized.beats && finalized.dialogue;
    const canSend = !isStreaming && (composerText.trim().length > 0 || Boolean(isFirstDialogue) || Boolean(isFirstDraft));
    const composerLabel = isDraftStage
      ? latestDraft
        ? "What should change in the episode draft?"
        : "Change request for episode draft"
      : isDialogueStage
        ? latestDialogue
          ? "What should change in the dialogue design?"
          : "Change request for dialogue design"
        : "What should change in the key beats?";
    const composerPlaceholder = isDraftStage
      ? latestDraft
        ? "Example: Make Sophie more defensive; preserve everything else."
        : "Optional. Example: Keep it to about 12 dialogue lines and preserve the archive-room physical comedy."
      : isDialogueStage
        ? latestDialogue
          ? "Example: Make the power shift sharper and add one better V.O. anchor."
          : "Optional. Example: Make the exchange more romantic without losing the threat."
        : "Example: Make the archive-room reveal sharper and funnier.";
    return (
      <div className="border-t border-border bg-card px-6 py-4">
        <div className="mx-auto max-w-6xl">
          <label className="block">
            <span className="text-sm font-medium text-foreground">
              {composerLabel}
            </span>
            <textarea
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onKeyDown={handleTextareaLineMoveKeyDown}
              disabled={isStreaming}
              placeholder={composerPlaceholder}
              className="mt-2 h-20 w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
          </label>

          {(latestBeat || latestDialogue || latestDraft) && (
            <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={canonOverrideRequested}
                onChange={(event) => setCanonOverrideRequested(event.target.checked)}
                disabled={isStreaming}
                className="mt-0.5 h-4 w-4 rounded border-border text-amber-600 focus:ring-amber-500"
              />
              <span>This note changes the plot or something established in previous episodes.</span>
            </label>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {stage === "beats" ? (
                <>
                  <button
                    type="button"
                    disabled={!latestBeat || isStreaming}
                    onClick={generateDialogueFromFinalizedBeats}
                    className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Approve Beats & Build Dialogue
                  </button>
                </>
              ) : isDialogueStage ? (
                <>
                  <button
                    type="button"
                    disabled={!latestDialogue || isStreaming}
                    onClick={generateDraftFromApprovedDialogue}
                    className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Approve Dialogue & Generate Episode
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!latestBaseDraft || isStreaming}
                    onClick={() => void runDialogueEnhancer()}
                    title="Runs dialogue and visual enhancement together with Gemini 3.1 Pro and returns one final result"
                    className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Enhance Dialogue + Visuals
                  </button>
                  {visualEnhancementFailed && latestDialogueEnhancement && !latestVisualEnhancement && (
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() => void regenerateVisuals()}
                      className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
                    >
                      Regenerate Visuals
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={nextRun}
                    className="rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50"
                  >
                    Next Episode
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={!canSend}
                onClick={sendComposer}
                className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isStreaming
                  ? `Running ${visibleRunningLabel}...`
                  : isFirstDialogue
                    ? "Build Dialogue Design"
                    : isFirstDraft
                      ? "Generate Episode"
                      : "Give Feedback"}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderConfirmDialog() {
    if (!confirmDialog) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-confirm-title"
      >
        <section className="w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-2xl">
          <h2 id="lab-confirm-title" className="text-base font-semibold text-foreground">
            {confirmDialog.title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{confirmDialog.body}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (confirmDialog.onCancel) {
                  void confirmDialog.onCancel();
                  return;
                }
                setConfirmDialog(null);
              }}
              className="rounded-md border border-border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted"
            >
              {confirmDialog.cancelLabel ?? "Cancel"}
            </button>
            <button
              type="button"
              onClick={() => void confirmDialog.onConfirm()}
              className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
            >
              {confirmDialog.confirmLabel}
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="sticky top-0 z-10 border-b border-border bg-card px-5 py-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600">Predefined Lab</p>
            <h1 className="mt-1 truncate text-base font-semibold text-foreground">
              {workspaceMode === "bulk"
                ? "Bulk Generate"
                : selectedPlot
                ? selectedPlot.episodeNumber
                  ? `Episode ${selectedPlot.episodeNumber}`
                  : "Selected Plot"
                : "Build Predefined Episodes"}
            </h1>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {workspaceMode === "bulk"
                ? "Generate every missing predefined episode in sequence"
                : selectedPlot ? cleanHeading(selectedPlot.title) : "Select a target plot and previous episodes"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {workspaceMode === "single" && (
              <button
                type="button"
                onClick={downloadTrainingJson}
                disabled={!selectedPlot || !turns.some((turn) => turn.status === "complete" && turn.output.trim())}
                title="Download the source, writer feedback, intermediate steps, and latest draft as training JSON"
                className="min-h-9 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                Download JSON
              </button>
            )}
            <div className="flex rounded-md border border-border bg-muted p-1 text-xs" aria-label="Predefined Lab mode">
            <button
              type="button"
              disabled={bulkRunActive}
              aria-pressed={workspaceMode === "single"}
              onClick={() => setWorkspaceMode("single")}
              className={`min-h-9 whitespace-nowrap rounded px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 ${workspaceMode === "single" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Single episode
            </button>
            <button
              type="button"
              aria-pressed={workspaceMode === "bulk"}
              onClick={() => setWorkspaceMode("bulk")}
              className={`min-h-9 whitespace-nowrap rounded px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${workspaceMode === "bulk" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Bulk generate
            </button>
            </div>
          </div>
        </div>
        {workspaceMode === "single" && (
          <div className="mt-3 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
            {(["inputs", "beats", "dialogue", "draft"] as LabStage[]).map((item) => (
              <span key={item} className={`rounded-full px-2.5 py-1 capitalize ${stage === item ? "bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-muted"}`}>
                {item === "inputs" ? "Inputs" : item === "beats" ? "Key Beats" : item === "dialogue" ? "Dialogue" : "Draft"}
              </span>
            ))}
          </div>
        )}
      </div>

      {workspaceMode === "bulk" ? (
        <div className="@container min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <PredefinedBulkWorkspace
            documentId={documentId}
            modelId={modelId}
            thinking={thinking}
            onPrepareStart={async () => {
              if (!onPrepareRunSource) return true;
              try {
                return (await onPrepareRunSource()).length > 0;
              } catch {
                return false;
              }
            }}
            onSaved={handleBulkSaved}
            onRunStateChange={handleBulkRunStateChange}
            onReviewEpisodes={handleReviewPredefinedEpisodes}
          />
        </div>
      ) : stage === "inputs" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{renderInputs()}</div>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {renderContextBar()}
            {renderAutoPipelineProgress()}
            {renderPipelineSummary()}
            {renderTimeline()}
          </div>
          {renderComposer()}
        </>
      )}
      {renderConfirmDialog()}
    </main>
  );
}
