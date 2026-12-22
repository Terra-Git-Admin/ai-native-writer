"use client";

import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ClipboardCopy,
  Download,
  Info,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import InlineVoiceRecorder from "@/components/voice/InlineVoiceRecorder";
import type {
  PlotLabAction,
  PlotLabMessage,
  PlotLabSessionState,
} from "@/lib/plot-lab-v2/contracts";
import {
  MAX_SELECTED_STORY_BEATS,
  MIN_SELECTED_STORY_BEATS,
  SEASON_BEAT_TYPES,
  episodeNumbersForBatch,
  firstMissingEpisodeNumber,
  firstMissingEpisodeNumberAtOrAfter,
  formatEpisodeNumberRanges,
  missingEpisodeNumbers,
  storyBeatSelectionMessage,
  type PlotLabSeasonPlanDraft,
  type SeasonPhaseVersion,
  type SeasonBeatActivationWindow,
  type SeasonEpisodeBatchId,
  type SeasonGeneratedBeatType,
  type SeasonPlanPhase,
  type SeasonPlanFlowType,
  type SeasonSpineMovement,
  type SeasonStoryIdea,
} from "@/lib/plot-lab-v2/season-plan-contracts";

interface Props {
  documentId: string;
  session: PlotLabSessionState | null;
  messages: PlotLabMessage[];
  mutating: boolean;
  error: string | null;
  readOnly?: boolean;
  onFlushPendingSave?: () => Promise<void>;
  sendAction: (action: PlotLabAction) => Promise<boolean>;
}
type EditableItem =
  | {
      phase: "story_spine";
      id: string;
      text: string;
    }
  | {
      phase: "episode_plan";
      id: string;
      values: { title: string; plot: string };
    };

const PHASES: Array<{ id: SeasonPlanPhase; label: string; decision: string }> =
  [
    {
      id: "story_spine",
      label: "Story spine",
      decision: "Is this the right high-level shape?",
    },
    {
      id: "story_beats",
      label: "Story beats",
      decision: "Which narrative threads deserve space?",
    },
    {
      id: "episode_plan",
      label: "Episode plan",
      decision: "Does every episode perform a clear job?",
    },
  ];
const LANDSCAPE_PHASES: typeof PHASES = [
  {
    id: "story_spine",
    label: "Chapter spine",
    decision: "Is this the right high-level shape for this chapter?",
  },
  {
    id: "story_beats",
    label: "Chapter beats",
    decision: "Which story turns belong in this chapter?",
  },
  {
    id: "episode_plan",
    label: "Chapter episode plan",
    decision: "Does each episode advance the chapter?",
  },
];
const busyStatuses = new Set([
  "generating_spine",
  "generating_ideas",
  "generating_arcs",
  "generating_episodes",
  "saving",
]);
const buttonBase =
  "inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50";
const beatTypeLabels: Record<SeasonGeneratedBeatType | "legacy", string> = {
  romance: "Romance",
  betrayal: "Betrayal",
  secret_reveal: "Secret / Reveal",
  rivalry_power: "Rivalry / Power",
  family_loyalty: "Family / Loyalty",
  revenge: "Revenge",
  danger: "Danger",
  ambition_duty: "Ambition / Duty",
  sacrifice_choice: "Sacrifice / Choice",
  legacy: "Earlier beat",
};
const timingLabels: Record<SeasonBeatActivationWindow, string> = {
  pre_monetization: "Before / at paywall",
  post_monetization: "After paywall",
};
type PlanningInstructionTemplate = {
  id: string;
  label: string;
  instruction: string;
};

const PLANNING_TEMPLATE_STORAGE_KEY = "plot-lab-planning-instruction-templates-v1";
const PLANNING_INSTRUCTION_TEMPLATES: PlanningInstructionTemplate[] = [];
const PRESET_TEST_MODE = process.env.NEXT_PUBLIC_PLOT_LAB_PRESET_GENERATION_ENABLED === "true";

function BeatTimingControl({
  idea,
  disabled,
  onChange,
  routeFlow,
}: {
  idea: SeasonStoryIdea;
  disabled: boolean;
  onChange: (activationWindow: SeasonBeatActivationWindow) => void;
  routeFlow?: SeasonPlanFlowType;
}) {
  const routeWindow: SeasonBeatActivationWindow | undefined = routeFlow === "post_monet"
    ? "post_monetization"
    : routeFlow === "pre_monet"
      ? "pre_monetization"
      : undefined;
  if (routeWindow) {
    return (
      <div className="mt-3">
        <p className="text-xs font-medium text-muted-foreground">
          Route timing: {timingLabels[routeWindow]}
        </p>
      </div>
    );
  }
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-muted-foreground">Activate this beat</p>
      <div role="group" className="mt-1.5 grid w-full max-w-sm grid-cols-1 rounded-lg border border-border bg-background p-1 sm:grid-cols-2" aria-label={`Timing for ${idea.title}`}>
        {(Object.keys(timingLabels) as SeasonBeatActivationWindow[]).map((window) => {
          const active = idea.activationWindow === window;
          return (
            <button
              key={window}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onChange(window)}
              className={`min-h-11 rounded-md px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 ${active ? "bg-indigo-600 text-white" : "text-muted-foreground hover:bg-muted"}`}
            >
              {timingLabels[window]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
const fieldLabels: Record<string, string> = {
  title: "Title",
  whatChanges: "Summary",
  seasonChange: "Summary",
  dramaticPurpose: "Key progression 1",
  phasePurpose: "Key progression 1",
  dramaticQuestion: "Key progression 2",
  irreversibleTurn: "Key progression 3",
  plot: "Episode summary",
};

function latestVersion(
  draft: PlotLabSeasonPlanDraft,
  phase: SeasonPlanPhase,
  status: SeasonPhaseVersion["status"],
) {
  return [...draft.phaseVersions]
    .reverse()
    .find((version) => version.phase === phase && version.status === status);
}
function displayedPhase(draft: PlotLabSeasonPlanDraft): SeasonPlanPhase {
  if (draft.status === "generating_spine") return "story_spine";
  if (draft.status === "generating_ideas") return "story_beats";
  if (draft.status === "generating_arcs") return "episode_plan";
  if (["generating_episodes", "review", "saving"].includes(draft.status))
    return "episode_plan";
  return draft.activePhase === "enriched_spine"
    ? "episode_plan"
    : draft.activePhase;
}

function spineDocument(movement: SeasonSpineMovement): string {
  const bullets = [
    movement.dramaticPurpose,
    movement.dramaticQuestion,
    ...movement.irreversibleTurn.split("\n"),
  ]
    .map((item) => item.replace(/^\s*[-•]\s*/, "").trim())
    .filter(Boolean);
  return [
    `# ${movement.title}`,
    "",
    movement.whatChanges,
    "",
    ...bullets.map((item) => `- ${item}`),
  ].join("\n");
}

function parseSpineDocument(text: string) {
  const lines = text.split("\n").map((line) => line.trim());
  const titleIndex = lines.findIndex(Boolean);
  if (titleIndex < 0) return null;
  const title = lines[titleIndex].replace(/^#\s*/, "").trim();
  const firstBulletIndex = lines.findIndex(
    (line, index) => index > titleIndex && /^[-•]\s+/.test(line),
  );
  if (firstBulletIndex < 0) return null;
  const whatChanges = lines
    .slice(titleIndex + 1, firstBulletIndex)
    .filter(Boolean)
    .join(" ");
  const bullets = lines
    .slice(firstBulletIndex)
    .filter(Boolean)
    .map((line) => line.replace(/^[-•]\s+/, "").trim())
    .filter(Boolean);
  if (!title || !whatChanges || !bullets.length) return null;
  return {
    title,
    whatChanges,
    dramaticPurpose: bullets[0],
    dramaticQuestion: bullets[1] ?? bullets[0],
    irreversibleTurn: bullets.slice(2).join("\n") || bullets.at(-1)!,
  };
}
function insertTranscript(
  current: string,
  transcript: string,
  textarea: HTMLTextAreaElement | null,
) {
  const start = textarea?.selectionStart ?? current.length;
  const end = textarea?.selectionEnd ?? current.length;
  const before = current.slice(0, start);
  const after = current.slice(end);
  return `${before}${before && !before.endsWith("\n") ? "\n\n" : ""}${transcript}${after && !after.startsWith("\n") ? "\n\n" : ""}${after}`;
}

function CompactRow({
  id,
  open,
  onToggle,
  onEdit,
  title,
  meta,
  subtitle,
  changed,
  editing = false,
  editor,
  reviewControls,
  collapsible = true,
  children,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  onEdit?: () => void;
  title: ReactNode;
  meta: ReactNode;
  subtitle: ReactNode;
  changed?: boolean;
  editing?: boolean;
  editor?: ReactNode;
  reviewControls?: ReactNode;
  collapsible?: boolean;
  children: ReactNode;
}) {
  if (editing)
    return (
      <article className="border-b border-border py-4 last:border-b-0">
        {editor}
      </article>
    );
  const rowLabel = (
    <>
      <span className="flex flex-wrap items-center gap-2">
        {title}
        {changed ? (
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            Changed
          </span>
        ) : null}
      </span>
      <span className="mt-1 block text-xs font-medium text-muted-foreground">
        {meta}
      </span>
      <span className="mt-1.5 block text-sm leading-6 text-muted-foreground">
        {subtitle}
      </span>
    </>
  );
  return (
    <article className="border-b border-border last:border-b-0">
      <div className="flex items-start gap-1 py-3">
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={`${id}-details`}
            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {rowLabel}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{rowLabel}</div>
        )}
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="Edit this section"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={`${id}-details`}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label={open ? "Collapse details" : "Expand details"}
          >
            <ChevronDown
              className={`h-5 w-5 transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>
      {reviewControls ? <div className="pb-3">{reviewControls}</div> : null}
      {open ? (
        <div id={`${id}-details`} className="pb-5 text-sm leading-6">
          {children}
        </div>
      ) : null}
    </article>
  );
}
function BulletDetails({ items }: { items: string[] }) {
  const bullets = items
    .flatMap((item) => item.split("\n"))
    .map((item) => item.replace(/^\s*[-•]\s*/, "").trim())
    .filter(Boolean);
  return (
    <ul className="space-y-2 pl-5 text-muted-foreground">
      {bullets.map((item, index) => (
        <li key={`${index}-${item.slice(0, 24)}`} className="list-disc pl-1">
          {item}
        </li>
      ))}
    </ul>
  );
}
function Editor({
  item,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  item: EditableItem;
  busy: boolean;
  onChange: (next: EditableItem) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (item.phase !== "story_spine") {
    const fields = Object.entries(item.values);
    return (
      <div>
        {fields.map(([key, value]) => (
          <label
            key={key}
            className={`block text-sm font-medium ${key === "title" ? "" : "mt-3"}`}
          >
            {fieldLabels[key] ?? key}
            {key === "title" ? (
              <input
                value={value}
                onChange={(event) =>
                  onChange({
                    ...item,
                    values: { ...item.values, [key]: event.target.value },
                  } as EditableItem)
                }
                className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500"
              />
            ) : (
              <textarea
                value={value}
                rows={8}
                onChange={(event) =>
                  onChange({
                    ...item,
                    values: { ...item.values, [key]: event.target.value },
                  } as EditableItem)
                }
                className="mt-1.5 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            )}
          </label>
        ))}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={`${buttonBase} hover:bg-muted`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || fields.some(([, value]) => !value.trim())}
            onClick={onSave}
            className={`${buttonBase} bg-indigo-600 text-white`}
          >
            Save changes
          </button>
        </div>
      </div>
    );
  }
  const parsed = parseSpineDocument(item.text);
  return (
    <div className="border-l-2 border-indigo-500 pl-4">
      <label className="block text-sm font-medium">
        Edit this story movement
        <span className="mt-1 block text-xs font-normal text-muted-foreground">
          Keep the first line as the title, the next paragraph as the summary,
          and use one dash per story progression. Add as many bullets as needed.
        </span>
        <textarea
          value={item.text}
          rows={Math.max(10, item.text.split("\n").length + 1)}
          onChange={(event) => onChange({ ...item, text: event.target.value })}
          className="mt-1.5 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={`${buttonBase} hover:bg-muted`}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !parsed}
          onClick={onSave}
          className={`${buttonBase} bg-indigo-600 text-white`}
        >
          Save changes
        </button>
      </div>
    </div>
  );
}
function LoadingPhase({ label }: { label: string }) {
  return (
    <div
      className="rounded-xl border border-indigo-300/50 bg-indigo-50/70 p-5 dark:border-indigo-900 dark:bg-indigo-950/25"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="flex items-center gap-3">
        <Loader2
          className="h-5 w-5 animate-spin text-indigo-600"
          aria-hidden="true"
        />
        <div>
          <p className="font-semibold">
            Levi is building the {label.toLowerCase()}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Approved work remains safe. This view will update when the new draft
            is ready.
          </p>
        </div>
      </div>
      <div className="mt-6 space-y-3" aria-hidden="true">
        <div className="h-5 w-2/3 animate-pulse rounded bg-indigo-200/60 dark:bg-indigo-900/50" />
        <div className="h-16 animate-pulse rounded bg-indigo-100/80 dark:bg-indigo-950/60" />
        <div className="h-16 animate-pulse rounded bg-indigo-100/80 dark:bg-indigo-950/60" />
        <div className="h-16 animate-pulse rounded bg-indigo-100/80 dark:bg-indigo-950/60" />
      </div>
    </div>
  );
}

function ConversationTimeline({ messages }: { messages: PlotLabMessage[] }) {
  const visible = messages.filter((message) => !message.supersededAt).slice(-8);
  if (!visible.length) return null;
  return (
    <details className="mb-4 border-b border-border pb-3">
      <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
        Levi notes ({visible.length})
      </summary>
      <div className="mt-4 space-y-4" aria-label="Levi conversation">
        {visible.map((message) => {
          if (message.role === "system")
            return (
              <div
                key={message.id}
                className="flex items-start gap-2 border-y border-border bg-muted/30 px-3 py-2.5 text-sm leading-6 text-muted-foreground"
              >
                <Info className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>{message.content}</p>
              </div>
            );
          if (message.role === "writer")
            return (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[75%] rounded-xl rounded-br-sm bg-indigo-600/90 px-4 py-3 text-sm leading-6 text-white">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-indigo-100">
                    You
                  </p>
                  <p className="whitespace-pre-wrap">{message.content}</p>
                </div>
              </div>
            );
          return (
            <div key={message.id} className="max-w-[72ch] text-sm leading-7">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Levi
              </p>
              <p className="whitespace-pre-wrap text-foreground">
                {message.content}
              </p>
            </div>
          );
        })}
      </div>
    </details>
  );
}

function ArtifactHeader({
  label,
  version,
  meta,
  revised,
}: {
  label: string;
  version?: number;
  meta: string;
  revised?: boolean;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-y border-border py-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-indigo-700 dark:text-indigo-300">
          {label}
          {version ? ` · Version ${version}` : ""}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{meta}</p>
      </div>
      {revised ? (
        <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
          Revision ready
        </span>
      ) : null}
    </div>
  );
}

export default function SeasonPlanWorkspace({
  documentId,
  session,
  messages,
  mutating,
  error,
  readOnly = false,
  onFlushPendingSave,
  sendAction,
}: Props) {
  const draft = session?.seasonPlanDraft;
  const [sourceOrientation, setSourceOrientation] = useState<"portrait" | "landscape">("portrait");
  const isLandscape = sourceOrientation === "landscape";
  const phases = isLandscape ? LANDSCAPE_PHASES : PHASES;
  const phase = draft ? displayedPhase(draft) : "story_spine";
  const phaseIndex = Math.max(
    0,
    phases.findIndex((item) => item.id === phase),
  );
  const phaseContract = phases[phaseIndex];
  const [guidance, setGuidance] = useState("");
  const [flowType, setFlowType] = useState<SeasonPlanFlowType | "">(draft?.flowType ?? "");
  const [monetizationEpisodeInput, setMonetizationEpisodeInput] = useState(draft?.monetizationEpisode ? String(draft.monetizationEpisode) : "");
  const [postRouteSetupOpen, setPostRouteSetupOpen] = useState(false);
  const [postRestartReviewOpen, setPostRestartReviewOpen] = useState(false);
  const [preResetReviewOpen, setPreResetReviewOpen] = useState(false);
  const [savedMonetizationEpisode, setSavedMonetizationEpisode] = useState<number | undefined>(draft?.sourceReceipt?.monetizationEpisode ?? draft?.monetizationEpisode);
  const [composerDrafts, setComposerDrafts] = useState<
    Partial<Record<SeasonPlanPhase, string>>
  >({});
  const composer = composerDrafts[phase] ?? "";
  const setComposer = (next: string | ((current: string) => string)) =>
    setComposerDrafts((drafts) => ({
      ...drafts,
      [phase]: typeof next === "function" ? next(drafts[phase] ?? "") : next,
    }));
  const [voiceTakeId, setVoiceTakeId] = useState<string | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<EditableItem | null>(null);
  const [lockedEdit, setLockedEdit] = useState<{
    item: EditableItem;
    rowId: string;
  } | null>(null);
  const [sourceRetconConfirmed, setSourceRetconConfirmed] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customPromise, setCustomPromise] = useState("");
  const [customBeatType, setCustomBeatType] = useState<SeasonGeneratedBeatType | "">("");
  const [morePromptOpen, setMorePromptOpen] = useState(false);
  const [moreInstruction, setMoreInstruction] = useState("");
  const [showMoreBeats, setShowMoreBeats] = useState(false);
  const [openBeatPageIds, setOpenBeatPageIds] = useState<Set<string>>(
    new Set(),
  );
  const [replacementCandidate, setReplacementCandidate] =
    useState<SeasonStoryIdea | null>(null);
  const [exporting, setExporting] = useState(false);
  const [remainingGenerationOpen, setRemainingGenerationOpen] = useState(false);
  const [canonicalEpisodeNumbersPreview, setCanonicalEpisodeNumbersPreview] = useState<number[] | null>(null);
  const [canonicalPreflightError, setCanonicalPreflightError] = useState<string | null>(null);
  const [publishReviewBatchId, setPublishReviewBatchId] = useState<SeasonEpisodeBatchId | null>(null);
  const [copiedAllEpisodes, setCopiedAllEpisodes] = useState(false);
  const [planningTemplateId, setPlanningTemplateId] = useState("");
  const [customPlanningTemplates, setCustomPlanningTemplates] = useState<PlanningInstructionTemplate[]>([]);
  const [templateSaveOpen, setTemplateSaveOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const guidanceRef = useRef<HTMLTextAreaElement>(null);
  const moreRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const replaceFirstRef = useRef<HTMLButtonElement>(null);
  const clientEvents = useRef<Array<Record<string, string>>>([]);
  const flushPendingSaveRef = useRef(onFlushPendingSave);
  flushPendingSaveRef.current = onFlushPendingSave;
  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    void (async () => {
      try {
        await flushPendingSaveRef.current?.();
        const response = await fetch(`/api/documents/${documentId}/plot-lab/source`, { cache: "no-store" });
        const body = await response.json() as { orientation?: "portrait" | "landscape"; canonicalBoundary?: number; canonicalEpisodeNumbers?: number[]; canonicalPlotIssues?: string[]; monetizationEpisode?: number; error?: string };
        if (!response.ok) throw new Error(body.error || "Could not read the latest Microdrama Plots canon.");
        if (cancelled) return;
        if (body.orientation) setSourceOrientation(body.orientation);
        setCanonicalEpisodeNumbersPreview(body.canonicalEpisodeNumbers ?? []);
        if (body.monetizationEpisode) {
          setSavedMonetizationEpisode(body.monetizationEpisode);
          setMonetizationEpisodeInput(String(body.monetizationEpisode));
        }
        setCanonicalPreflightError(body.canonicalPlotIssues?.length ? body.canonicalPlotIssues.join(" ") : null);
      } catch (caught) {
        if (!cancelled) setCanonicalPreflightError(caught instanceof Error ? caught.message : "Could not sync the latest Microdrama Plots canon.");
      }
    })();
    return () => { cancelled = true; };
  }, [documentId, readOnly, session?.sessionId]);
  const planningTemplates = useMemo(() => [...PLANNING_INSTRUCTION_TEMPLATES, ...customPlanningTemplates], [customPlanningTemplates]);
  const guidanceMatchesSelectedTemplate = planningTemplates.some(
    (template) => template.id === planningTemplateId
      && template.instruction.trim() === guidance.trim(),
  );

  const isBusy = Boolean(draft && busyStatuses.has(draft.status));
  const selectedIdeas =
    draft?.ideas.filter((idea) => idea.preference === "up") ?? [];
  const selectedBeforePaywall = selectedIdeas.filter((idea) => idea.activationWindow === "pre_monetization").length;
  const selectedAfterPaywall = selectedIdeas.length - selectedBeforePaywall;
  const proposal = draft ? latestVersion(draft, phase, "proposal") : undefined;
  const approved = draft ? latestVersion(draft, phase, "approved") : undefined;
  const changedIds = useMemo(
    () => new Set(proposal?.changedItemIds ?? []),
    [proposal],
  );
  const spine =
    draft?.spineRevisionPreview?.proposedSpine ?? draft?.spine ?? [];
  const episodeGroups = useMemo(
    () =>
      draft?.arcs
        .filter((section) => section.status !== "completed")
        .map((section) => ({
          section,
          episodes: draft.episodes.filter(
            (episode) => episode.arcId === section.id,
          ),
        })) ?? [],
    [draft],
  );
  const newBeatPages = useMemo(
    () =>
      [...(draft?.ideaPages ?? [])]
        .filter((page) => page.lens === "additional")
        .reverse(),
    [draft?.ideaPages],
  );
  const additionalIdeaIds = useMemo(
    () =>
      new Set(
        newBeatPages.flatMap((page) => page.ideas.map((idea) => idea.id)),
      ),
    [newBeatPages],
  );
  const primaryBeatIds = useMemo(
    () =>
      new Set(
        (draft?.ideaPages
          .filter((page) =>
            ["roles", "relationships", "power", "cinematic"].includes(
              page.lens,
            ),
          )
          .slice(0, 4)
          .map((page) => page.ideas[0]?.id)
          .filter(Boolean) ?? []) as string[],
      ),
    [draft?.ideaPages],
  );
  const visibleIdeas = useMemo(() => {
    if (!draft) return [];
    const existingIdeas = draft.ideas.filter(
      (idea) => !additionalIdeaIds.has(idea.id),
    );
    return showMoreBeats
      ? existingIdeas
      : existingIdeas.filter(
          (idea) => primaryBeatIds.has(idea.id) || idea.origin === "writer",
        );
  }, [additionalIdeaIds, draft, primaryBeatIds, showMoreBeats]);
  const hiddenBeatCount = Math.max(
    0,
    (draft?.ideas.filter((idea) => !additionalIdeaIds.has(idea.id)).length ??
      0) - visibleIdeas.length,
  );
  const receiptCanonicalEpisodeNumbers = draft?.sourceReceipt?.canonicalEpisodes?.map((episode) => episode.episodeNumber) ?? [];
  const canonicalEpisodeNumbers = canonicalEpisodeNumbersPreview ?? receiptCanonicalEpisodeNumbers;
  const canonicalEpisodeNumberSet = new Set(canonicalEpisodeNumbers);
  const hasCanonicalEpisodes = canonicalEpisodeNumbers.length > 0;
  const postMonetCanonicalChoices = canonicalEpisodeNumbers.filter((episode) => episode >= 2).sort((left, right) => left - right);
  const continuationEpisode = firstMissingEpisodeNumber(canonicalEpisodeNumbers);
  const latestLockedEpisode = Math.max(continuationEpisode - 1, 0);
  const firstEpisodeBatch = draft?.episodeBatches.find((batch) => batch.id === "first");
  const remainingEpisodeBatch = draft?.episodeBatches.find((batch) => batch.id === "remaining");
  const generationBatch = firstEpisodeBatch?.status === "not_started"
    ? firstEpisodeBatch
    : remainingEpisodeBatch?.status === "not_started"
      ? remainingEpisodeBatch
      : undefined;
  const plannedEndingEpisode = draft?.endingEpisode ?? draft?.spine.at(-1)?.approximateEndEpisode;
  const routeStartEpisode = draft?.routeStartEpisode ?? continuationEpisode;
  const routeEndingEpisode = draft?.routeEndEpisode ?? plannedEndingEpisode;
  const plannedMissingEpisodeNumbers = routeEndingEpisode ? missingEpisodeNumbers(canonicalEpisodeNumbers, routeEndingEpisode, routeStartEpisode) : [];
  const lockedCanonLabel = formatEpisodeNumberRanges(canonicalEpisodeNumbers) || "No canonical episodes";
  const remainingEpisodeLabel = routeEndingEpisode ? formatEpisodeNumberRanges(plannedMissingEpisodeNumbers) || "None" : `Episode ${routeStartEpisode} onward`;
  const planningOnly = !draft?.episodes.length && draft?.status !== "generating_episodes";
  const progressMessage = draft?.status === "generating_spine"
    ? isLandscape
      ? `Planning the chapter spine for ${remainingEpisodeLabel}`
      : `Planning the ${draft.flowType === "post_monet" ? "remaining-story" : "Pre Monet"} spine for ${remainingEpisodeLabel}`
    : draft?.status === "generating_ideas"
      ? isLandscape
        ? `Creating chapter beats for ${remainingEpisodeLabel}`
        : `Creating ${draft.flowType === "post_monet" ? "Post Monet" : "Pre Monet"} Story beats for ${remainingEpisodeLabel}`
      : draft?.status === "generating_arcs"
        ? `Building the ${isLandscape ? "chapter episode plan" : "episode plan"} for ${remainingEpisodeLabel}`
        : draft?.status === "generating_episodes"
          ? `Generating ${remainingEpisodeLabel}`
          : planningOnly ? "Planning only · no new episodes generated yet" : "Existing canon remains unchanged";
  const publishReviewBatch = draft?.episodeBatches.find((batch) => batch.id === publishReviewBatchId);
  const openingBatchFinalized = firstEpisodeBatch?.status === "published";
  const activeEpisodeBatch = openingBatchFinalized && remainingEpisodeBatch && remainingEpisodeBatch.status !== "not_started"
    ? remainingEpisodeBatch
    : firstEpisodeBatch;
  const activeBatchEpisodeNumbers = activeEpisodeBatch ? episodeNumbersForBatch(activeEpisodeBatch) : [];
  const activeBatchEpisodeNumberSet = new Set(activeBatchEpisodeNumbers);
  const activeBatchEpisodes = activeEpisodeBatch
    ? draft?.episodes.filter((episode) => activeBatchEpisodeNumberSet.has(episode.number)) ?? []
    : [];
  const allPlannedEpisodes = [...(draft?.episodes ?? [])].sort((left, right) => left.number - right.number);
  const activeBatchIssues = activeEpisodeBatch
    ? draft?.episodeGenerationIssues.filter((issue) => activeBatchEpisodeNumberSet.has(issue.episodeNumber)) ?? []
    : [];
  const prepareRemainingGeneration = async () => {
    if (!generationBatch || !routeEndingEpisode) return;
    try {
      setCanonicalPreflightError(null);
      await onFlushPendingSave?.();
      const response = await fetch(`/api/documents/${documentId}/plot-lab/source`, { cache: "no-store" });
      const body = await response.json() as { canonicalEpisodeNumbers?: number[]; canonicalPlotIssues?: string[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not read the latest Microdrama Plots canon.");
      if (body.canonicalPlotIssues?.length) throw new Error(body.canonicalPlotIssues.join(" "));
      const refreshedNumbers = body.canonicalEpisodeNumbers ?? [];
      setCanonicalEpisodeNumbersPreview(refreshedNumbers);
      if (!missingEpisodeNumbers(refreshedNumbers, routeEndingEpisode, routeStartEpisode).length) return;
      setRemainingGenerationOpen(true);
    } catch (caught) {
      setCanonicalPreflightError(caught instanceof Error ? caught.message : "Could not read the latest Microdrama Plots canon.");
    }
  };
  const generateFromStoryBeats = async () => {
    try {
      setCanonicalPreflightError(null);
      await onFlushPendingSave?.();
      const response = await fetch(`/api/documents/${documentId}/plot-lab/source`, { cache: "no-store" });
      const body = await response.json() as { canonicalEpisodeNumbers?: number[]; canonicalPlotIssues?: string[]; canonicalPlotsHash?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not read the latest Microdrama Plots.");
      if (body.canonicalPlotIssues?.length) throw new Error(body.canonicalPlotIssues.join(" "));
      setCanonicalEpisodeNumbersPreview(body.canonicalEpisodeNumbers ?? []);
      if (body.canonicalPlotsHash !== draft?.sourceReceipt?.canonicalPlotsHash) {
        throw new Error("Microdrama Plots changed after this plan was created. Reopen Plot Lab from the latest episodes before generating.");
      }
      await sendAction({ kind: "generate_episodes_from_story_beats" });
    } catch (caught) {
      setCanonicalPreflightError(caught instanceof Error ? caught.message : "Could not verify the latest Microdrama Plots.");
    }
  };
  const waitingToBegin =
    phase === "story_spine" &&
    !draft?.spine.length &&
    !isBusy &&
    draft?.status !== "recoverable_error";
  const episodeGroupsRef = useRef(episodeGroups);
  const changedIdsRef = useRef(changedIds);
  episodeGroupsRef.current = episodeGroups;
  changedIdsRef.current = changedIds;

  useEffect(() => {
    const currentEpisodeGroups = episodeGroupsRef.current;
    if (phase === "episode_plan" && currentEpisodeGroups[0])
      setOpenRows(new Set([`section-${currentEpisodeGroups[0].section.id}`]));
    else setOpenRows(new Set(changedIdsRef.current));
    setEditor(null);
    setLockedEdit(null);
    setSourceRetconConfirmed(false);
    setFeedbackOpen(false);
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [phase, proposal?.id]);
  useEffect(() => {
    if (!draft?.flowType || !draft.guidance) return;
    setGuidance((current) => current.trim() ? current : draft.guidance);
  }, [draft?.flowType, draft?.guidance]);
  useEffect(() => {
    if (draft?.flowType) setFlowType(draft.flowType);
    if (draft?.monetizationEpisode) setMonetizationEpisodeInput(String(draft.monetizationEpisode));
  }, [draft?.flowType, draft?.monetizationEpisode, draft?.routeEndEpisode]);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(PLANNING_TEMPLATE_STORAGE_KEY) ?? "[]") as unknown;
      if (!Array.isArray(saved)) return;
      setCustomPlanningTemplates(saved.filter((item): item is PlanningInstructionTemplate => Boolean(item && typeof item === "object" && typeof (item as PlanningInstructionTemplate).id === "string" && typeof (item as PlanningInstructionTemplate).label === "string" && typeof (item as PlanningInstructionTemplate).instruction === "string")));
    } catch {
      setCustomPlanningTemplates([]);
    }
  }, []);
  useEffect(() => {
    if (!replacementCandidate) return;
    replaceFirstRef.current?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setReplacementCandidate(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [replacementCandidate]);
  useEffect(() => {
    const handleVoiceBusy = (event: Event) =>
      setVoiceBusy(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener("plot-lab-voice-busy", handleVoiceBusy);
    return () =>
      window.removeEventListener("plot-lab-voice-busy", handleVoiceBusy);
  }, []);

  const toggle = (id: string) =>
    setOpenRows((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const startEditor = (item: EditableItem, rowId = item.id) => {
    setOpenRows((current) => new Set(current).add(rowId));
    setEditor(item);
  };
  const openEditor = (item: EditableItem, rowId = item.id, locked = false) => {
    if (locked) setLockedEdit({ item, rowId });
    else startEditor(item, rowId);
  };
  const addTranscript = (
    transcript: string,
    target: "guidance" | "composer" | "more",
  ) => {
    if (target === "guidance") {
      setGuidance((current) =>
        insertTranscript(current, transcript, guidanceRef.current),
      );
      window.requestAnimationFrame(() => guidanceRef.current?.focus());
    } else if (target === "more") {
      setMoreInstruction((current) =>
        insertTranscript(current, transcript, moreRef.current),
      );
      window.requestAnimationFrame(() => moreRef.current?.focus());
    } else {
      setComposer((current) =>
        insertTranscript(current, transcript, composerRef.current),
      );
      window.requestAnimationFrame(() => composerRef.current?.focus());
    }
  };
  const sendFeedback = async () => {
    if (!draft || !composer.trim() || readOnly || voiceBusy) return;
    if (
      await sendAction({
        kind: "submit_phase_feedback",
        phase,
        instruction: composer.trim(),
        baseVersionId: approved?.id,
        voiceTakeId: voiceTakeId ?? undefined,
      })
    ) {
      setComposer("");
      setVoiceTakeId(null);
      setFeedbackOpen(false);
    }
  };
  const saveEditor = async () => {
    const patch =
      editor?.phase === "story_spine"
        ? parseSpineDocument(editor.text)
        : editor?.values;
    if (
      editor &&
      patch &&
      (await sendAction({
        kind: "edit_phase_item",
        phase: editor.phase,
        itemId: editor.id,
        patch,
      }))
    ) {
      setEditor(null);
    }
  };
  const exportSession = async () => {
    if (!session) return;
    setExporting(true);
    try {
      const response = await fetch(
        `/api/documents/${documentId}/plot-lab/export`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: session.sessionId,
            clientEvents: clientEvents.current,
          }),
        },
      );
      if (!response.ok)
        throw new Error(
          (await response.json().catch(() => null))?.error ||
            "Could not export this test session.",
        );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `plot-lab-test-session-${session.sessionId}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  const selectedMonetizationEpisode = Number(monetizationEpisodeInput);
  const preMonetNeedsReset = flowType === "pre_monet" && canonicalEpisodeNumbers.some((episode) => episode > 1);
  const hasMonetizationEpisode = Number.isInteger(selectedMonetizationEpisode) && selectedMonetizationEpisode >= 2;
  const postMonetHasCanonicalTarget = flowType !== "post_monet" || (hasMonetizationEpisode && canonicalEpisodeNumberSet.has(selectedMonetizationEpisode));
  const routeChoiceValid = flowType === "pre_monet" || (flowType === "post_monet" && postMonetHasCanonicalTarget);
  const selectedRouteStart = flowType === "post_monet"
    ? firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, selectedMonetizationEpisode + 1)
    : firstMissingEpisodeNumberAtOrAfter(canonicalEpisodeNumbers, canonicalEpisodeNumberSet.has(1) ? 2 : 1);
  const selectedRouteMissingLabel = flowType === "post_monet" && routeChoiceValid
    ? isLandscape ? `Episode ${selectedRouteStart}, for one 5–6 episode chapter` : `Episode ${selectedRouteStart} onward`
    : "Through the monetization turn Levi identifies";
  const postRetainedEpisodeNumbers = hasMonetizationEpisode ? canonicalEpisodeNumbers.filter((episode) => episode <= selectedMonetizationEpisode) : [];
  const postDeletedEpisodeNumbers = hasMonetizationEpisode ? canonicalEpisodeNumbers.filter((episode) => episode > selectedMonetizationEpisode) : [];
  const postKnownGapNumbers = hasMonetizationEpisode && postDeletedEpisodeNumbers.length
    ? missingEpisodeNumbers(canonicalEpisodeNumbers, Math.max(...postDeletedEpisodeNumbers), selectedMonetizationEpisode + 1)
    : [];
  const preResetDeletedEpisodeNumbers = canonicalEpisodeNumbers.filter((episode) => episode > 1);

  const beginSelectedRoute = (mode: "direct" | "guided") => sendAction({
    kind: "begin_season_plan",
    mode,
    guidance: guidance.trim(),
    flowType: flowType as SeasonPlanFlowType,
    ...(flowType === "post_monet" ? { monetizationEpisode: selectedMonetizationEpisode } : {}),
  });

  if (!draft || waitingToBegin || !draft.flowType)
    return (
      <section
        className="min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-gutter:stable] sm:p-6"
        aria-label="Full story planner"
      >
        <div className="mx-auto max-w-xl">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-xl font-semibold">Choose the Plot Lab route</h3>
          <p className="mt-2 text-base leading-7 text-muted-foreground">
            {isLandscape
              ? `Chapter 1 runs from Episode 1 through its chapter-ending milestone. Later chapters continue from the episodes after it. Existing episodes: ${lockedCanonLabel}.`
              : `Episodes in Microdrama Plots: ${lockedCanonLabel}. Choose what you want to plan.`}
          </p>
          <fieldset className="mt-6 grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Planning route</legend>
            {(["pre_monet", "post_monet"] as const).map((candidate) => {
              const unavailable = candidate === "post_monet" && (isLandscape
                ? !savedMonetizationEpisode || !canonicalEpisodeNumberSet.has(savedMonetizationEpisode)
                : postMonetCanonicalChoices.length === 0);
              return (
              <label key={candidate} className={`rounded-xl border p-4 ${unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${flowType === candidate ? "border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/25" : "border-border"}`}>
                <span className="flex items-start gap-3">
                  <input type="radio" name="plot-lab-flow" disabled={unavailable} checked={flowType === candidate} onChange={() => {
                    setFlowType(candidate);
                    if (candidate === "post_monet") {
                      if (savedMonetizationEpisode) setMonetizationEpisodeInput(String(savedMonetizationEpisode));
                      if (!isLandscape) setPostRouteSetupOpen(true);
                    }
                  }} className="mt-1 h-4 w-4" />
                  <span>
                    <span className="block font-semibold">{isLandscape ? (candidate === "pre_monet" ? "Chapter 1 · Pre Monet" : "Build next chapter · Post Monet") : (candidate === "pre_monet" ? "Pre Monet" : "Post Monet")}</span>
                    <span className="mt-1 block text-sm leading-5 text-muted-foreground">{isLandscape
                      ? candidate === "pre_monet"
                        ? "Plan Chapter 1 from Episode 1 through its ending milestone."
                        : unavailable
                          ? "Finalize Chapter 1 with its ending milestone before building the next chapter."
                          : "Build one 5–6 episode chapter after the latest published canon."
                      : candidate === "pre_monet"
                        ? "Build the opening through the monetization episode."
                        : unavailable
                          ? "Add the monetization episode to Microdrama Plots before continuing after it."
                          : "Continue after the monetization episode without changing existing episodes."}</span>
                  </span>
                </span>
              </label>
              );
            })}
          </fieldset>
          {flowType === "pre_monet" ? (
            <p className="mt-4 text-sm leading-6 text-muted-foreground">
              {isLandscape
                ? "Levi will choose the strongest earned Chapter 1 ending milestone and label it in Microdrama Plots. Earlier milestones build toward it without needing their own cliffhangers."
                : "Levi will choose the strongest earned monetization episode and label it in Microdrama Plots. You do not need to enter a number."}
            </p>
          ) : flowType === "post_monet" && !isLandscape ? (
            <button type="button" onClick={() => setPostRouteSetupOpen(true)} className={`${buttonBase} mt-4 w-full border border-border bg-background`}>
              {routeChoiceValid ? `Post Monet starts at Episode ${selectedRouteStart}` : "Set Post Monet start"}
            </button>
          ) : null}
          {flowType === "post_monet" && routeChoiceValid ? (
            isLandscape ? (
              <div className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100">
                <p className="font-semibold">Next chapter starts at Episode {selectedRouteStart}</p>
                <p className="mt-1 text-indigo-700 dark:text-indigo-300">Locked canon: {lockedCanonLabel}. Levi will build one chapter of 5–6 episodes; published episodes remain unchanged.</p>
              </div>
            ) : <p className="mt-3 text-sm text-muted-foreground">Planning starts at {selectedRouteMissingLabel}. Existing episodes stay unchanged.</p>
          ) : null}
          {flowType === "post_monet" && hasMonetizationEpisode && !postMonetHasCanonicalTarget ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">Episode {selectedMonetizationEpisode} must exist in Microdrama Plots before Post Monet can start.</p> : null}
          {preMonetNeedsReset ? <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"><p><span className="font-semibold">Pre Monet already exists.</span> Resetting Pre Monet restarts the full series: Episode 1 stays and every later episode is removed.</p><button type="button" disabled={mutating} onClick={() => setPreResetReviewOpen(true)} className={`${buttonBase} mt-3 bg-red-600 text-white`}>Reset Pre Monet episodes</button></div> : null}
          {!preMonetNeedsReset ? <>
          <label htmlFor="planning-template" className="mt-6 block text-sm font-semibold">
            Instruction template
          </label>
          <select
            id="planning-template"
            value={planningTemplateId}
            onChange={(event) => {
              const templateId = event.target.value;
              setPlanningTemplateId(templateId);
              const template = planningTemplates.find((candidate) => candidate.id === templateId);
              if (template) setGuidance(template.instruction);
            }}
            className="mt-2 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">Custom writer instruction</option>
            {planningTemplates.map((template) => (
              <option key={template.id} value={template.id}>{template.label}</option>
            ))}
          </select>
          <p className="mt-1 text-sm text-muted-foreground">
            Selecting a template replaces the Writer instruction below.
          </p>
          <label
            htmlFor="season-guidance"
            className="mt-4 block text-sm font-semibold"
          >
            Writer instruction
          </label>
          <p className="mt-1 text-sm text-muted-foreground">
             {flowType === "post_monet"
               ? `What should happen in the next chapter? Focus only on ${routeChoiceValid ? selectedRouteMissingLabel : "the next chapter"}.`
               : isLandscape
                 ? "What should Plot Lab establish and protect on the way to the Chapter 1 ending turn?"
                 : "What should Plot Lab establish and protect on the way to monetization?"}
          </p>
          <div className="mt-2 grid grid-cols-[1fr_auto] items-end gap-2">
            <textarea
              ref={guidanceRef}
              id="season-guidance"
              value={guidance}
              onChange={(event) => {
                setPlanningTemplateId("");
                setGuidance(event.target.value);
              }}
              rows={5}
              placeholder="Keep the romance slow-burn, give the rival a redemptive turn…"
              className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <InlineVoiceRecorder
              documentId={documentId}
              disabled={mutating}
              onTranscript={(text) => addTranscript(text, "guidance")}
              onBusyChange={setVoiceBusy}
            />
          </div>
          <div className="mt-2">
            {!templateSaveOpen ? (
              <button
                type="button"
                disabled={!guidance.trim() || guidanceMatchesSelectedTemplate}
                onClick={() => setTemplateSaveOpen(true)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-950/30"
              >
                <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                Save as template
              </button>
            ) : (
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <label htmlFor="planning-template-name" className="block text-sm font-semibold">Template name</label>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input
                    id="planning-template-name"
                    value={templateName}
                    onChange={(event) => setTemplateName(event.target.value)}
                    autoFocus
                    maxLength={80}
                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button type="button" onClick={() => { setTemplateSaveOpen(false); setTemplateName(""); }} className={`${buttonBase} border border-border bg-background`}>Cancel</button>
                  <button
                    type="button"
                    disabled={!templateName.trim() || !guidance.trim()}
                    onClick={() => {
                      const template: PlanningInstructionTemplate = { id: `custom-${Date.now().toString(36)}`, label: templateName.trim(), instruction: guidance.trim() };
                      const next = [...customPlanningTemplates, template];
                      window.localStorage.setItem(PLANNING_TEMPLATE_STORAGE_KEY, JSON.stringify(next));
                      setCustomPlanningTemplates(next);
                      setPlanningTemplateId(template.id);
                      setTemplateName("");
                      setTemplateSaveOpen(false);
                    }}
                    className={`${buttonBase} bg-indigo-600 text-white`}
                  >
                    Save template
                  </button>
                </div>
              </div>
            )}
          </div>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            disabled={mutating || !guidance.trim() || !routeChoiceValid || preMonetNeedsReset}
            onClick={() => void beginSelectedRoute("direct")}
            className={`${buttonBase} mt-6 w-full justify-start border border-indigo-500 bg-indigo-600 px-4 text-left text-white`}
          >
            <span>
              <span className="block">
                Autobuild with Levi (I am feeling lucky)
              </span>
              <span className="mt-1 block text-xs font-normal text-indigo-100">
                Levi creates the complete {isLandscape ? "chapter episode plan" : "episode plan"}. You review before
                anything is saved.
              </span>
            </span>
          </button>
          <button
            type="button"
            disabled={mutating || !guidance.trim() || !routeChoiceValid || preMonetNeedsReset}
            onClick={() => void beginSelectedRoute("guided")}
            className={`${buttonBase} mt-3 w-full justify-start border border-border bg-background px-4 text-left hover:bg-muted`}
          >
            <span>
              <span className="block">Build slowly with Levi</span>
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {isLandscape ? "Review the chapter spine, choose chapter beats, and approve the episode plan." : "Review the spine, choose beats, and approve each stage."}
              </span>
            </span>
          </button>
          </> : null}
        </div>
        {postRouteSetupOpen && !isLandscape ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="post-monet-range-title">
            <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="post-monet-range-title" className="text-lg font-semibold">{isLandscape ? "Set where Chapter 1 ends" : "Choose the monetization episode"}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{isLandscape ? "Chapter 1 ends at its selected ending milestone. The next chapter begins with the first missing episode after it." : "Post Monet starts after this episode. Existing episodes will stay unchanged unless you choose to restart Post Monet."}</p>
                </div>
                <button type="button" autoFocus={Boolean(savedMonetizationEpisode)} onClick={() => setPostRouteSetupOpen(false)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" aria-label="Close Post Monet range">
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="mt-4">
                {savedMonetizationEpisode ? (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
                    <p className="font-semibold">{isLandscape ? "Chapter 1 ends at" : "Monetization episode:"} Episode {savedMonetizationEpisode}</p>
                    <p className="mt-1">Saved in Microdrama Plots when {isLandscape ? "Chapter 1" : "Pre Monet"} was finalized.</p>
                  </div>
                ) : (
                  <label className="block text-sm font-semibold">
                    {isLandscape ? "Which episode ends Chapter 1?" : "Which episode is the monetization episode?"}
                    <select autoFocus value={monetizationEpisodeInput} onChange={(event) => setMonetizationEpisodeInput(event.target.value)} className="mt-2 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base font-normal outline-none focus:ring-2 focus:ring-indigo-500">
                      <option value="">Choose an episode</option>
                      {postMonetCanonicalChoices.map((episode) => <option key={episode} value={episode}>Episode {episode}</option>)}
                    </select>
                    <span className="mt-2 block text-xs font-normal text-muted-foreground">{isLandscape ? "Choose the episode milestone that closes Chapter 1." : "Plot Lab asks only because these episodes do not have a saved monetization label."}</span>
                  </label>
                )}
              </div>
              {hasMonetizationEpisode && !postMonetHasCanonicalTarget ? <p role="alert" className="mt-3 text-sm font-medium text-red-600">Episode {selectedMonetizationEpisode} is not in Microdrama Plots. Choose one of the existing episodes.</p> : null}
              {routeChoiceValid ? (
                <div className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100">
                  <p className="font-semibold">{isLandscape ? "Keep Chapter 1 and plan the next chapter" : "Keep existing episodes and continue"}</p>
                  <p>{isLandscape ? "Chapter 1 kept" : "Kept"}: {lockedCanonLabel}</p>
                  {postKnownGapNumbers.length ? <p>Missing before later episodes: {formatEpisodeNumberRanges(postKnownGapNumbers)}.</p> : null}
                  <p>{isLandscape ? "Next chapter planning begins" : "Planning begins at the first missing episode after the turn"}: Episode {selectedRouteStart}.</p>
                </div>
              ) : null}
              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setPostRouteSetupOpen(false)} className={`${buttonBase} border border-border bg-background`}>Cancel</button>
                {postDeletedEpisodeNumbers.length ? <button type="button" disabled={!routeChoiceValid} onClick={() => { setPostRouteSetupOpen(false); setPostRestartReviewOpen(true); }} className={`${buttonBase} border border-red-400 bg-background text-red-700 dark:text-red-300`}>Review Post Monet restart</button> : null}
                <button type="button" disabled={!routeChoiceValid} onClick={() => setPostRouteSetupOpen(false)} className={`${buttonBase} bg-indigo-600 text-white`}>{isLandscape ? "Plan the next chapter" : "Keep episodes and continue"}</button>
              </div>
            </div>
          </div>
        ) : null}
        {postRestartReviewOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="post-monet-restart-title">
            <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-red-300 bg-background p-5 shadow-2xl dark:border-red-900">
              <h3 id="post-monet-restart-title" className="text-lg font-semibold">Restart Post Monet?</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">A recoverable version is saved first. Review exactly what will stay and what will be deleted.</p>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/30"><dt className="font-semibold text-emerald-800 dark:text-emerald-200">Retained</dt><dd className="mt-1">{formatEpisodeNumberRanges(postRetainedEpisodeNumbers) || "None"}</dd></div>
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/30"><dt className="font-semibold text-red-800 dark:text-red-200">Deleted from Microdrama Plots</dt><dd className="mt-1">{formatEpisodeNumberRanges(postDeletedEpisodeNumbers) || "None"}</dd></div>
                <div><dt className="font-semibold">New planning begins</dt><dd>Episode {selectedMonetizationEpisode + 1}</dd></div>
              </dl>
              <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setPostRestartReviewOpen(false)} className={`${buttonBase} border border-border bg-background`}>Go back</button><button type="button" disabled={mutating || !postDeletedEpisodeNumbers.length} onClick={async () => { if (await sendAction({ kind: "restart_post_monet_flow", monetizationEpisode: selectedMonetizationEpisode, confirmDeleteEpisodes: true })) setPostRestartReviewOpen(false); }} className={`${buttonBase} bg-red-600 text-white`}>Delete and restart Post Monet</button></div>
            </div>
          </div>
        ) : null}
        {preResetReviewOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="pre-monet-reset-title">
            <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-xl border border-red-300 bg-background p-5 shadow-2xl dark:border-red-900">
              <h3 id="pre-monet-reset-title" className="text-lg font-semibold">Reset the full series?</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Resetting Pre Monet also removes every Post Monet episode. A recoverable version is saved first.</p>
              <dl className="mt-4 space-y-3 text-sm"><div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/30"><dt className="font-semibold text-emerald-800 dark:text-emerald-200">Retained</dt><dd className="mt-1">Episode 1</dd></div><div className="rounded-lg border border-red-300 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/30"><dt className="font-semibold text-red-800 dark:text-red-200">Deleted from Microdrama Plots</dt><dd className="mt-1">{formatEpisodeNumberRanges(preResetDeletedEpisodeNumbers)}</dd></div><div><dt className="font-semibold">New planning begins</dt><dd>Episode 2, through the monetization turn Levi identifies</dd></div></dl>
              <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setPreResetReviewOpen(false)} className={`${buttonBase} border border-border bg-background`}>Go back</button><button type="button" disabled={mutating} onClick={async () => { if (await sendAction({ kind: "restart" })) setPreResetReviewOpen(false); }} className={`${buttonBase} bg-red-600 text-white`}>Delete episodes and reset series</button></div>
            </div>
          </div>
        ) : null}
      </section>
    );

  const approveProposal = async () => {
    if (!proposal) return;
    if (phase === "story_spine")
      await sendAction({ kind: "approve_story_spine" });
    else
      await sendAction({
        kind: "approve_phase_version",
        phase,
        versionId: proposal.id,
      });
  };
  const renderSpine = () => {
    const monetizationEpisode = draft.monetizationEpisode ?? draft.monetizationPlan?.targetEpisode;
    const existingBeforeMonetization = monetizationEpisode
      ? canonicalEpisodeNumbers.filter((episode) => episode < monetizationEpisode)
      : [];
    const existingAfterMonetization = monetizationEpisode
      ? canonicalEpisodeNumbers.filter((episode) => episode > monetizationEpisode)
      : [];
    const isPostMonetSpine = draft.flowType === "post_monet" && Boolean(monetizationEpisode);
    return (
    <div>
      <ArtifactHeader
        label={isLandscape ? "Chapter spine" : "Story spine"}
        version={draft.version}
        revised={Boolean(proposal?.parentVersionId)}
        meta={isLandscape ? `Chapter draft · ${remainingEpisodeLabel}` : `${lockedCanonLabel} locked · Missing: ${remainingEpisodeLabel}`}
      />
      {isLandscape ? (
        <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/25 dark:text-indigo-100">
          <p className="font-semibold">One chapter · {remainingEpisodeLabel}</p>
          <p className="mt-1 text-indigo-700 dark:text-indigo-300">The rows below are movements inside this chapter, not separate chapters.</p>
        </div>
      ) : null}
      {monetizationEpisode && !isPostMonetSpine ? (
        <div className="mb-3 flex flex-wrap gap-2 text-xs font-semibold" aria-label="Story spine color key">
          <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200">Before monetization</span>
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">Monetization episode {monetizationEpisode}</span>
        </div>
      ) : null}
      {isPostMonetSpine ? (
        <div className="mb-4 overflow-hidden rounded-xl border border-border" aria-label="Full story spine boundary">
          <div className="border-l-4 border-sky-400 bg-sky-50 px-4 py-3 dark:bg-sky-950/25">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-sky-950 dark:text-sky-100">{isLandscape ? "Chapter 1" : "Pre Monet story"} · {formatEpisodeNumberRanges([...existingBeforeMonetization, monetizationEpisode!])}</p>
              <span className="rounded-full border border-amber-400 bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100">Episode {monetizationEpisode} · Monetization</span>
            </div>
            <p className="mt-1 text-sm text-sky-800 dark:text-sky-200">Already in Microdrama Plots and unchanged.</p>
          </div>
          <div className="border-l-4 border-violet-500 border-t-4 border-t-amber-400 bg-violet-50 px-4 py-3 dark:border-t-amber-700 dark:bg-violet-950/25">
            <p className="font-semibold text-violet-950 dark:text-violet-100">{isLandscape ? "Chapter draft" : "Post Monet spine"} · {remainingEpisodeLabel}</p>
            <p className="mt-1 text-sm text-violet-800 dark:text-violet-200">{existingAfterMonetization.length ? `Later existing episodes ${formatEpisodeNumberRanges(existingAfterMonetization)} stay unchanged; Plot Lab fills the gaps around them.` : "The movements below plan the remaining story."}</p>
          </div>
        </div>
      ) : null}
      <div>
        {spine.map((movement, movementIndex) => {
          const ownsMonetization = monetizationEpisode !== undefined &&
            movement.approximateStartEpisode <= monetizationEpisode &&
            movement.approximateEndEpisode >= monetizationEpisode;
          const afterMonetization = monetizationEpisode !== undefined && movement.approximateStartEpisode > monetizationEpisode;
          const firstAfterMonetization = !isPostMonetSpine && afterMonetization && (movementIndex === 0 || spine[movementIndex - 1].approximateStartEpisode <= monetizationEpisode);
          const movementEpisodeNumbers = Array.from({ length: movement.approximateEndEpisode - movement.approximateStartEpisode + 1 }, (_, index) => movement.approximateStartEpisode + index);
          const lockedMovementEpisodes = movementEpisodeNumbers.filter((number) => canonicalEpisodeNumberSet.has(number));
          const locked = lockedMovementEpisodes.length > 0;
          const lockLabel = locked
            ? lockedMovementEpisodes.length === movementEpisodeNumbers.length
              ? `Locked · Episodes ${movement.approximateStartEpisode}–${movement.approximateEndEpisode}`
              : `Partly locked · ${formatEpisodeNumberRanges(lockedMovementEpisodes)}`
            : isLandscape
              ? `Chapter movement · Episodes ${movement.approximateStartEpisode}–${movement.approximateEndEpisode}`
              : `Planned · Episodes ${movement.approximateStartEpisode}–${movement.approximateEndEpisode}`;
          const editItem: EditableItem = {
            phase: "story_spine",
            id: movement.id,
            text: spineDocument(movement),
          };
          const editing =
            editor?.phase === "story_spine" && editor.id === movement.id;
          return (
            <div
              key={movement.id}
              className={ownsMonetization
                ? "my-2 rounded-lg border-l-4 border-amber-400 bg-amber-50/60 px-3 dark:bg-amber-950/20"
                : afterMonetization
                  ? "border-l-4 border-violet-400 bg-violet-50/40 px-3 dark:bg-violet-950/15"
                  : monetizationEpisode
                    ? "border-l-4 border-sky-300 bg-sky-50/30 px-3 dark:bg-sky-950/10"
                    : ""}
            >
              {firstAfterMonetization ? (
                <div className="-mx-3 border-y border-violet-300 bg-violet-100 px-3 py-2 text-sm font-semibold text-violet-900 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-100">
                  Post Monet begins after Episode {monetizationEpisode}
                </div>
              ) : null}
              <CompactRow
              id={movement.id}
              open={openRows.has(movement.id)}
              onToggle={() => toggle(movement.id)}
              changed={changedIds.has(movement.id)}
              onEdit={
                readOnly
                  ? undefined
                  : () => openEditor(editItem, movement.id, Boolean(approved))
              }
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold">
                    {movement.order}. {movement.title}
                  </span>
                  {ownsMonetization ? (
                    <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      Monetization paywall · E{monetizationEpisode}
                    </span>
                  ) : null}
                </span>
              }
              meta={lockLabel}
              subtitle={movement.whatChanges}
              editing={editing}
              editor={
                editing ? (
                  <Editor
                    item={editor!}
                    busy={mutating}
                    onChange={setEditor}
                    onCancel={() => setEditor(null)}
                    onSave={() => void saveEditor()}
                  />
                ) : null
              }
              >
                <BulletDetails
                  items={[
                    movement.dramaticPurpose,
                    movement.dramaticQuestion,
                    movement.irreversibleTurn,
                  ]}
                />
              </CompactRow>
            </div>
          );
        })}
      </div>
    </div>
    );
  };

  const chooseBeat = (idea: SeasonStoryIdea) => {
    if (idea.preference === "up")
      void sendAction({
        kind: "set_story_idea",
        ideaId: idea.id,
        selected: false,
      });
    else if (selectedIdeas.length >= MAX_SELECTED_STORY_BEATS)
      setReplacementCandidate(idea);
    else
      void sendAction({
        kind: "set_story_idea",
        ideaId: idea.id,
        selected: true,
      });
  };
  const renderBeats = () => (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Levi preselected {selectedIdeas.length} recommendation{selectedIdeas.length === 1 ? "" : "s"}. Keep or change them, with{" "}
          <span className="font-semibold text-foreground">
            {MIN_SELECTED_STORY_BEATS}–{MAX_SELECTED_STORY_BEATS}
          </span>{" "}
          selected before continuing.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={mutating || isBusy || readOnly}
            onClick={() => setMorePromptOpen((open) => !open)}
            className={`${buttonBase} border border-border bg-background`}
          >
            More Story beats
          </button>
          <button
            type="button"
            disabled={isBusy || readOnly}
            onClick={() => setCustomOpen((open) => !open)}
            className={`${buttonBase} gap-2 border border-border bg-background`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add my own
          </button>
        </div>
      </div>
      {draft.status === "generating_ideas" ? (
        <div
          className="mb-4 flex items-center gap-3 rounded-lg border border-indigo-300/60 bg-indigo-50/60 px-4 py-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/25"
          role="status"
          aria-live="polite"
        >
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-indigo-600"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold">Levi is creating more Story beats</p>
            <p className="text-muted-foreground">
              Keep reviewing the beats already here. The new batch will appear
              above this list when it is ready.
            </p>
          </div>
        </div>
      ) : null}
      {newBeatPages.map((page, pageIndex) => {
        const open = openBeatPageIds.has(page.id);
        return (
          <section
            key={page.id}
            className="mb-4 overflow-hidden rounded-lg border border-indigo-300/60 dark:border-indigo-900"
          >
            <button
              type="button"
              onClick={() =>
                setOpenBeatPageIds((current) => {
                  const next = new Set(current);
                  if (next.has(page.id)) next.delete(page.id);
                  else next.add(page.id);
                  return next;
                })
              }
              className="flex min-h-14 w-full items-center justify-between gap-3 bg-indigo-50/60 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:bg-indigo-950/25"
              aria-expanded={open}
            >
              <span>
                <span className="block text-sm font-semibold">
                  {pageIndex === 0
                    ? "New beats ready"
                    : "Earlier generated beats"}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {page.ideas.length} options · {page.instruction || page.title}
                </span>
              </span>
              <ChevronDown
                className={`h-5 w-5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            {open ? (
              <div className="divide-y divide-border px-4">
                {page.ideas.map((idea) => {
                  const selected = idea.preference === "up";
                  return (
                    <article
                      key={idea.id}
                      className="flex items-start gap-3 py-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {beatTypeLabels[idea.beatType] ?? "Story beat"}
                        </p>
                        <h4 className="mt-1 text-base font-semibold">
                          {idea.title}
                        </h4>
                        <p className="mt-1 text-sm leading-6 text-muted-foreground">
                          {idea.promise}
                        </p>
                        {selected ? (
                          <BeatTimingControl
                            idea={idea}
                            routeFlow={draft.flowType}
                            disabled={mutating || isBusy || readOnly}
                            onChange={(activationWindow) => void sendAction({ kind: "set_story_beat_timing", ideaId: idea.id, activationWindow })}
                          />
                        ) : (
                          <p className="mt-2 text-xs text-muted-foreground">Suggested: {timingLabels[idea.recommendedActivationWindow]}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={mutating || isBusy || readOnly}
                        aria-pressed={selected}
                        onClick={() => chooseBeat(idea)}
                        className={`${buttonBase} shrink-0 border ${selected ? "border-indigo-400 bg-background text-indigo-700 dark:text-indigo-300" : "border-border bg-background"}`}
                      >
                        {selected ? "Remove" : "Select"}
                      </button>
                    </article>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}
      {morePromptOpen ? (
        <div className="mb-5 rounded-lg border border-border bg-muted/30 p-3">
          <label htmlFor="more-story-beats" className="text-sm font-semibold">
            What kind of Story beats should Levi explore?
          </label>
          <div className="mt-2 grid grid-cols-[1fr_auto] items-end gap-2">
            <textarea
              ref={moreRef}
              id="more-story-beats"
              value={moreInstruction}
              onChange={(event) => setMoreInstruction(event.target.value)}
              rows={3}
              placeholder="Explore a thread around the rival's divided loyalty…"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <InlineVoiceRecorder
              documentId={documentId}
              disabled={mutating || isBusy}
              onTranscript={(text) => addTranscript(text, "more")}
            />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setMorePromptOpen(false)}
              className={buttonBase}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={mutating || isBusy || !moreInstruction.trim()}
              onClick={async () => {
                if (
                  await sendAction({
                    kind: "request_idea_page",
                    instruction: moreInstruction.trim(),
                  })
                ) {
                  setMoreInstruction("");
                  setMorePromptOpen(false);
                }
              }}
              className={`${buttonBase} bg-indigo-600 text-white`}
            >
              Generate 4 beats
            </button>
          </div>
        </div>
      ) : null}
      {customOpen ? (
        <div className="mb-5 space-y-3 border-l-2 border-indigo-500 pl-4">
          <label className="block text-sm font-medium">
            Beat title
            <input
              value={customTitle}
              onChange={(event) => setCustomTitle(event.target.value)}
              className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </label>
          <label className="block text-sm font-medium">
            Story promise
            <textarea
              value={customPromise}
              onChange={(event) => setCustomPromise(event.target.value)}
              rows={3}
              className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </label>
          <label className="block text-sm font-medium">
            Beat type
            <select
              value={customBeatType}
              onChange={(event) => setCustomBeatType(event.target.value as SeasonGeneratedBeatType)}
              className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="" disabled>Choose a beat type</option>
              {SEASON_BEAT_TYPES.map((beatType) => <option key={beatType} value={beatType}>{beatTypeLabels[beatType]}</option>)}
            </select>
          </label>
          <p className="text-sm font-medium text-muted-foreground">
            Route timing: {draft.flowType === "post_monet" ? timingLabels.post_monetization : timingLabels.pre_monetization}
          </p>
          {selectedIdeas.length >= MAX_SELECTED_STORY_BEATS ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              This will be added as an option. Choose it afterward to replace
              one of your four selected beats.
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCustomOpen(false)}
              className={buttonBase}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                mutating ||
                isBusy ||
                !customTitle.trim() ||
                !customPromise.trim() ||
                !customBeatType
              }
              onClick={async () => {
                if (
                  await sendAction({
                    kind: "add_story_idea",
                    title: customTitle.trim(),
                    promise: customPromise.trim(),
                    beatType: customBeatType as SeasonGeneratedBeatType,
                    activationWindow: draft.flowType === "post_monet" ? "post_monetization" : "pre_monetization",
                  })
                ) {
                  setCustomOpen(false);
                  setCustomTitle("");
                  setCustomPromise("");
                  setCustomBeatType("");
                }
              }}
              className={`${buttonBase} bg-indigo-600 text-white`}
            >
              {selectedIdeas.length >= MAX_SELECTED_STORY_BEATS
                ? "Add as option"
                : "Add & select"}
            </button>
          </div>
        </div>
      ) : null}
      <ArtifactHeader
        label={isLandscape ? "Chapter beats" : "Story beats"}
        version={draft.version}
        meta={isLandscape ? `Chapter draft · ${remainingEpisodeLabel} · ${selectedIdeas.length} beats selected` : `${selectedIdeas.length} selected · ${selectedBeforePaywall} before / at paywall · ${selectedAfterPaywall} after paywall`}
      />
      <div className="divide-y divide-border border-b border-border">
        {visibleIdeas.map((idea) => {
          const selected = idea.preference === "up";
          return (
            <article
              key={idea.id}
              className={`py-4 transition-colors ${selected ? "-mx-3 bg-indigo-50/70 px-3 dark:bg-indigo-950/25" : ""}`}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold uppercase tracking-wide">
                    {selected ? (
                      <span className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Selected ·{" "}
                        {selectedIdeas.findIndex(
                          (item) => item.id === idea.id,
                        ) + 1}{" "}
                        of {MAX_SELECTED_STORY_BEATS} max
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">
                      {beatTypeLabels[idea.beatType] ?? "Story beat"}
                    </span>
                  </div>
                  <h4 className="mt-1 text-base font-semibold">{idea.title}</h4>
                  <p className="mt-1 max-w-[72ch] text-sm leading-6 text-muted-foreground">
                    {idea.promise}
                  </p>
                  {selected ? (
                    <BeatTimingControl
                      idea={idea}
                      routeFlow={draft.flowType}
                      disabled={mutating || isBusy || readOnly}
                      onChange={(activationWindow) => void sendAction({ kind: "set_story_beat_timing", ideaId: idea.id, activationWindow })}
                    />
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">Suggested: {timingLabels[idea.recommendedActivationWindow]}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={mutating || isBusy || readOnly}
                  aria-pressed={selected}
                  onClick={() => chooseBeat(idea)}
                  className={`${buttonBase} shrink-0 border ${selected ? "border-indigo-400 bg-background text-indigo-700 dark:text-indigo-300" : "border-border bg-background"}`}
                >
                  {selected ? "Remove" : "Select"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {hiddenBeatCount ? (
        <button
          type="button"
          onClick={() => setShowMoreBeats(true)}
          className={`${buttonBase} mt-3 w-full border border-border bg-background`}
        >
          View {hiddenBeatCount} more
        </button>
      ) : null}
      {selectionValid ? (() => {
        const targetEpisode = latestLockedEpisode;
        const openingMovement = spine.find((movement) => movement.approximateStartEpisode <= targetEpisode && movement.approximateEndEpisode >= targetEpisode) ?? spine[0];
        return openingMovement ? (
          <section className="mt-5 rounded-xl border border-indigo-300/70 bg-indigo-50/50 p-4 dark:border-indigo-900 dark:bg-indigo-950/20" aria-labelledby="opening-brief-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="opening-brief-title" className="text-sm font-semibold">{hasCanonicalEpisodes ? `Canon handoff after Episode ${latestLockedEpisode}` : "Story opening"}</h3>
              <span className="text-xs text-muted-foreground">These choices will shape the generated episodes</span>
            </div>
            <p className="mt-3 text-sm leading-6">{openingMovement.whatChanges || openingMovement.irreversibleTurn}</p>
            <div className="mt-3 space-y-2 border-t border-indigo-200 pt-3 dark:border-indigo-900">
              {selectedIdeas.map((idea) => (
                <p key={idea.id} className="text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">{idea.title}:</span> {idea.promise}
                </p>
              ))}
            </div>
          </section>
        ) : null;
      })() : null}
    </div>
  );

  const renderEpisodes = () => (
    <div>
      {isLandscape ? (
        <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/25 dark:text-indigo-100">
          <p className="font-semibold">Chapter draft · {remainingEpisodeLabel}</p>
          <p className="mt-1 text-indigo-700 dark:text-indigo-300">Review the 5–6 episode milestones that make up this chapter.</p>
        </div>
      ) : null}
      {allPlannedEpisodes.length ? (
        <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-900 dark:bg-indigo-950/20">
          <p className="text-sm font-semibold">{isLandscape ? "Chapter episodes are ready" : "Episodes are ready"}</p>
          <p className="mt-1 text-sm text-muted-foreground">Copy every generated episode, or move the complete generated batch to Microdrama Plots.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={mutating || isBusy}
              onClick={async () => {
                const text = allPlannedEpisodes
                  .map((episode) => `Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}\n\n${episode.plot}`)
                  .join("\n\n");
                await navigator.clipboard.writeText(text);
                setCopiedAllEpisodes(true);
                window.setTimeout(() => setCopiedAllEpisodes(false), 2000);
              }}
              className={`${buttonBase} border border-border bg-background`}
            >
              <ClipboardCopy className="mr-2 h-4 w-4" aria-hidden="true" />
              {copiedAllEpisodes ? "All episodes copied" : `Copy all episodes (${formatEpisodeNumberRanges(allPlannedEpisodes.map((episode) => episode.number))})`}
            </button>
            {draft.episodeBatches.filter((batch) => batch.status === "approved").map((batch) => (
              <button
                key={batch.id}
                type="button"
                disabled={mutating || isBusy}
                onClick={() => setPublishReviewBatchId(batch.id)}
                className={`${buttonBase} bg-indigo-600 text-white`}
              >
                Move {formatEpisodeNumberRanges(episodeNumbersForBatch(batch))} to Microdrama Plots
              </button>
            ))}
          </div>
          {draft.episodeBatches.filter((batch) => batch.status === "published").map((batch) => (
            <p key={batch.id} className="mt-2 text-sm font-medium text-indigo-800 dark:text-indigo-200" role="status">{formatEpisodeNumberRanges(episodeNumbersForBatch(batch))} are in Microdrama Plots.</p>
          ))}
        </div>
      ) : null}
      <div className="space-y-3">
        {[...activeBatchEpisodes].sort((a, b) => a.number - b.number).map((episode) => {
                const editItem: EditableItem = {
                  phase: "episode_plan",
                  id: String(episode.number),
                  values: { title: episode.title ?? "", plot: episode.plot },
                };
                const editing =
                  editor?.phase === "episode_plan" &&
                  editor.id === String(episode.number);
                const episodeBatch = draft.episodeBatches.find((batch) => episodeNumbersForBatch(batch).includes(episode.number));
                const spineMovement = spine.find((movement) => episode.number >= movement.approximateStartEpisode && episode.number <= movement.approximateEndEpisode);
                return (
                  <div
                    key={episode.number}
                    className="rounded-xl border border-border bg-background px-3"
                  >
                  <CompactRow
                    id={`episode-${episode.number}`}
                    open={openRows.has(`episode-${episode.number}`)}
                    onToggle={() => toggle(`episode-${episode.number}`)}
                    onEdit={
                      readOnly
                        ? undefined
                        : () =>
                            openEditor(
                              editItem,
                              `episode-${episode.number}`,
                              episodeBatch?.status === "approved" || episodeBatch?.status === "published" || canonicalEpisodeNumberSet.has(episode.number),
                            )
                    }
                    title={
                      <>
                      <span className="text-base font-semibold">
                        Episode {episode.number}
                        {episode.title ? ` · ${episode.title}` : ""}
                      </span>
                      {spineMovement ? <span className="rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200">{isLandscape ? "Chapter movement" : "Spine"} {spineMovement.order}: {spineMovement.title}</span> : null}
                      </>
                    }
                    meta={spineMovement ? `${isLandscape ? "Chapter movement" : "Spine range"} · Episodes ${spineMovement.approximateStartEpisode}–${spineMovement.approximateEndEpisode}` : `${isLandscape ? "Chapter movement" : "Spine section"} unavailable`}
                    subtitle={episode.openingResponse || episode.changedState}
                    editing={editing}
                    editor={
                      editing ? (
                        <Editor
                          item={editor!}
                          busy={mutating}
                          onChange={setEditor}
                          onCancel={() => setEditor(null)}
                          onSave={() => void saveEditor()}
                        />
                      ) : null
                    }
                  >
                    <p className="text-muted-foreground"><span className="font-medium text-foreground">Full summary:</span> {episode.plot}</p>
                  </CompactRow>
                  </div>
                );
              })}
              {activeBatchIssues.map((issue) => (
                  <div
                    key={issue.episodeNumber}
                    className="rounded-xl border border-red-300 bg-red-50/40 p-4 dark:border-red-900 dark:bg-red-950/20"
                  >
                    <p className="font-semibold">
                      Episode {issue.episodeNumber} · Missing
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {issue.message}
                    </p>
                    <button
                      type="button"
                      disabled={mutating || readOnly}
                      onClick={() =>
                        void sendAction({ kind: "retry_missing_episodes" })
                      }
                      className={`${buttonBase} mt-2 border border-border bg-background`}
                    >
                      Retry missing episode
                    </button>
                  </div>
                ))}
      </div>
      {!readOnly && (generationBatch || draft.episodeBatches.some((batch) => ["approved", "published"].includes(batch.status))) ? (
        <div className="mt-6 grid gap-3">
          {generationBatch && plannedMissingEpisodeNumbers.length === 0 ? (
            <p className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-muted-foreground" role="status">All planned episodes already exist in Microdrama Plots.</p>
          ) : null}
          {draft.episodeBatches.length > 0 && draft.episodeBatches.every((batch) => batch.status === "published") ? isLandscape ? (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/25">
              <p className="font-semibold text-emerald-950 dark:text-emerald-100">Chapter published · {formatEpisodeNumberRanges(draft.episodeBatches.flatMap(episodeNumbersForBatch))}</p>
              <p className="mt-1 text-sm text-emerald-800 dark:text-emerald-200">These episodes are now locked canon. The next chapter will begin at the first missing episode.</p>
              <button
                type="button"
                disabled={mutating || isBusy}
                onClick={() => void sendAction({ kind: "prepare_next_landscape_chapter" })}
                className={`${buttonBase} mt-3 bg-indigo-600 text-white`}
              >
                Build next chapter
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={mutating || isBusy}
              onClick={() => {
                if (window.confirm("Make this fully published route the Plot Lab master? Previous routes remain recoverable.")) void sendAction({ kind: "promote_route_to_master", confirmReplaceEditedMaster: true });
              }}
              className={`${buttonBase} border border-border bg-background`}
            >
              Make full route master
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  const selectionValid =
    selectedIdeas.length >= MIN_SELECTED_STORY_BEATS &&
    selectedIdeas.length <= MAX_SELECTED_STORY_BEATS;
  const decision =
    draft.status === "recoverable_error" ? (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="min-w-48 flex-1 text-sm text-amber-800 dark:text-amber-200">
          {draft.failure?.message}
        </p>
        {draft.failedStage === "season_arc_planning" ? (
          <button
            type="button"
            disabled={mutating || readOnly}
            onClick={() => void sendAction({ kind: "continue_with_approved_spine" })}
            className={`${buttonBase} bg-indigo-600 text-white`}
          >
            Continue with approved spine
          </button>
        ) : null}
        <button
          type="button"
          disabled={mutating || readOnly}
          onClick={() => void sendAction({ kind: "retry_season_stage" })}
          className={`${buttonBase} border border-border bg-background`}
        >
          {draft.failedStage === "season_arc_planning" ? "Retry detailed plan" : "Retry this phase"}
        </button>
      </div>
    ) : proposal ? (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {proposal.parentVersionId ? (
          <>
            <button
              type="button"
              disabled={mutating || readOnly}
              onClick={() =>
                void sendAction({
                  kind: "reject_phase_version",
                  phase,
                  versionId: proposal.id,
                })
              }
              className={`${buttonBase} border border-border bg-background`}
            >
              Keep approved version
            </button>
            <button
              type="button"
              disabled={mutating || readOnly}
              onClick={() => void approveProposal()}
              className={`${buttonBase} bg-indigo-600 text-white`}
            >
              Approve revision
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={mutating || readOnly}
              onClick={() => setFeedbackOpen(true)}
              className={`${buttonBase} border border-border bg-background`}
            >
              <MessageSquare className="mr-2 h-4 w-4" aria-hidden="true" />
              Make changes
            </button>
            <button
              type="button"
              disabled={mutating || readOnly}
              onClick={() => void approveProposal()}
              className={`${buttonBase} bg-indigo-600 text-white`}
            >
              {phase === "story_spine"
                ? isLandscape ? "Approve chapter spine & explore chapter beats" : "Approve spine & explore Story beats"
                : isLandscape ? "Approve chapter episode plan" : "Approve episode plan"}
            </button>
          </>
        )}
      </div>
    ) : phase === "story_beats" ? (
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-48 flex-1 text-sm text-muted-foreground">
          <p>{storyBeatSelectionMessage(selectedIdeas.length)}</p>
          <p className="mt-1">This generates all missing episodes directly. You can then copy them or move them to Microdrama Plots.</p>
          {canonicalPreflightError ? <p role="alert" className="mt-1 font-medium text-red-600 dark:text-red-300">{canonicalPreflightError}</p> : null}
        </div>
        <button
          type="button"
          disabled={mutating || readOnly}
          onClick={() => setFeedbackOpen(true)}
          className={`${buttonBase} border border-border bg-background`}
        >
          <MessageSquare className="mr-2 h-4 w-4" aria-hidden="true" />
          Make changes
        </button>
        <button
          type="button"
          disabled={mutating || readOnly || !selectionValid}
          onClick={() => void generateFromStoryBeats()}
          className={`${buttonBase} bg-indigo-600 text-white`}
        >
          Generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}
        </button>
      </div>
    ) : phase === "episode_plan" && generationBatch && plannedMissingEpisodeNumbers.length > 0 ? (
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-48 flex-1 text-sm">
          <p className="font-semibold">Ready to generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}</p>
          <p className="mt-1 text-muted-foreground">Existing episodes stay unchanged. This generates only the missing episode numbers.</p>
          {draft.warnings.length ? <p className="mt-1 text-amber-700 dark:text-amber-300">{draft.warnings.length} review note{draft.warnings.length === 1 ? "" : "s"} will remain visible.</p> : null}
          {canonicalPreflightError ? <p role="alert" className="mt-1 font-medium text-red-600 dark:text-red-300">{canonicalPreflightError}</p> : null}
        </div>
        <button
          type="button"
          disabled={mutating || readOnly}
          onClick={() => void prepareRemainingGeneration()}
          className={`${buttonBase} bg-indigo-600 text-white`}
        >
          Generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}
        </button>
      </div>
    ) : draft.warnings.length ? (
      <p className="text-sm text-amber-700 dark:text-amber-300">
        Draft kept with {draft.warnings.length} review note
        {draft.warnings.length === 1 ? "" : "s"}.
      </p>
    ) : (
      <button
        type="button"
        disabled={mutating || readOnly}
        onClick={() => setFeedbackOpen(true)}
        className={`${buttonBase} border border-border bg-background`}
      >
        <MessageSquare className="mr-2 h-4 w-4" aria-hidden="true" />
        Make changes
      </button>
    );

  return (
    <section
      className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${isBusy ? "bg-indigo-50/20 dark:bg-indigo-950/10" : ""}`}
      aria-label="Full story planner"
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">
            Step {phaseIndex + 1} of {phases.length} · {phaseContract.label}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {phaseContract.decision}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-xs font-medium capitalize text-muted-foreground sm:inline">
            {session.seasonRoute?.disposition ?? "draft"}
          </span>
          <button
            type="button"
            onClick={() => void exportSession()}
            disabled={exporting}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="Download test session"
          >
            <Download
              className={`h-4 w-4 ${exporting ? "animate-pulse" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </header>
      <div className="border-b border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100" role="status">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-1">
          {PRESET_TEST_MODE ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Preset test mode · no AI calls</span> : null}
          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">{draft.flowType === "post_monet" ? "Post Monet" : "Pre Monet"}</span>
          <span className="font-semibold">Existing episodes: {lockedCanonLabel}</span>
          <span>Missing: {remainingEpisodeLabel}</span>
          <span className="w-full text-xs font-medium text-indigo-700 dark:text-indigo-300">{progressMessage}</span>
          {canonicalPreflightError ? <span className="w-full font-medium text-red-700 dark:text-red-300">Microdrama Plots needs attention: {canonicalPreflightError}</span> : null}
        </div>
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 [scroll-padding-bottom:12rem] [scrollbar-gutter:stable] [scrollbar-width:thin] sm:px-6"
      >
        <div className="mx-auto max-w-4xl">
          {readOnly ? (
            <p className="mb-4 rounded-lg border border-border bg-muted/40 p-3 text-sm font-medium">
              This saved route is read-only.
            </p>
          ) : null}
          <ol
            className="mb-6 grid grid-cols-3 gap-1"
            aria-label="Story planning progress"
          >
            {phases.map((item, index) => (
              <li
                key={item.id}
                className={`border-t-2 pt-2 text-xs font-medium ${index <= phaseIndex ? "border-indigo-500 text-foreground" : "border-border text-muted-foreground"}`}
                aria-current={item.id === phase ? "step" : undefined}
              >
                <span className="hidden sm:inline">{item.label}</span>
                <span className="sm:hidden">{index + 1}</span>
              </li>
            ))}
          </ol>
          <h3 className="text-xl font-semibold">{phaseContract.label}</h3>
          <p className="mt-1 text-base leading-7 text-muted-foreground">
            {phaseContract.decision}
          </p>
          {draft.warnings.length && !isBusy ? (
            <details className="mt-4 rounded-lg border border-amber-300/60 bg-amber-50/60 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/20" role="status">
              <summary className="cursor-pointer font-semibold text-amber-800 dark:text-amber-200">
                Draft kept · {draft.warnings.length} review note
                {draft.warnings.length === 1 ? "" : "s"}
              </summary>
              <ul className="mt-2 space-y-1 pl-5 text-muted-foreground">
                {draft.warnings.map((warning) => (
                  <li key={warning} className="list-disc">
                    {warning}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <div className="mt-6">
            <ConversationTimeline messages={messages} />
          </div>
          <div className="mt-6">
            {isBusy && phase !== "story_beats" ? (
              <LoadingPhase label={phaseContract.label} />
            ) : phase === "story_spine" ? (
              renderSpine()
            ) : phase === "story_beats" ? (
              renderBeats()
            ) : (
              renderEpisodes()
            )}
          </div>
        </div>
      </div>
      {!readOnly && !isBusy ? (
        <footer className="border-t border-border bg-background p-3">
          <div className="mx-auto max-w-4xl">
            {error ? (
              <p
                role="alert"
                className="mb-2 text-sm font-medium text-red-600 dark:text-red-300"
              >
                {error}
              </p>
            ) : null}
            {feedbackOpen ? (
              <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
                <label
                  htmlFor="season-phase-feedback"
                  className="col-span-full text-sm font-semibold"
                >
                  Make changes to this {phaseContract.label.toLowerCase()}
                </label>
                <textarea
                  ref={composerRef}
                  id="season-phase-feedback"
                  value={composer}
                  onChange={(event) => setComposer(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      (event.metaKey || event.ctrlKey) &&
                      event.key === "Enter"
                    ) {
                      event.preventDefault();
                      void sendFeedback();
                    }
                  }}
                  rows={2}
                  placeholder={`Tell Levi what should change in this ${phaseContract.label.toLowerCase()}…`}
                  className="col-span-2 min-h-12 resize-none rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500 sm:col-span-1"
                  disabled={isBusy}
                />
                <InlineVoiceRecorder
                  documentId={documentId}
                  disabled={mutating || isBusy}
                  onTranscript={(text) => addTranscript(text, "composer")}
                  onTakeId={setVoiceTakeId}
                />
                <button
                  type="button"
                  onClick={() => setFeedbackOpen(false)}
                  className={`${buttonBase} text-muted-foreground hover:bg-muted`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!composer.trim() || mutating || isBusy}
                  onClick={() => void sendFeedback()}
                  className={`${buttonBase} min-w-20 bg-indigo-600 text-white`}
                >
                  Send
                </button>
              </div>
            ) : (
              decision
            )}
          </div>
        </footer>
      ) : null}
      {publishReviewBatch ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="publish-batch-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-background p-5 shadow-2xl">
            <h3 id="publish-batch-title" className="text-lg font-semibold">
              Move {formatEpisodeNumberRanges(episodeNumbersForBatch(publishReviewBatch))} to Microdrama Plots?
            </h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Microdrama Plots becomes the single source of truth for these episodes. Plot Lab will recheck the latest episodes before publishing.
            </p>
            <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
              If any target episode now exists in Microdrama Plots, publishing will stop so an existing episode is never overwritten silently.
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setPublishReviewBatchId(null)} className={`${buttonBase} border border-border bg-background`}>
                Cancel
              </button>
              <button
                type="button"
                disabled={mutating || isBusy}
                onClick={async () => {
                  if (await sendAction({ kind: "publish_episode_batch_to_plots", batchId: publishReviewBatch.id, confirmReplaceExisting: true })) setPublishReviewBatchId(null);
                }}
                className={`${buttonBase} bg-indigo-600 text-white`}
              >
                Confirm & move
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {remainingGenerationOpen && generationBatch ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="remaining-generation-title"
        >
          <div className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-2xl">
            <h3 id="remaining-generation-title" className="text-lg font-semibold">
              Generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}?
            </h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Existing episodes: {lockedCanonLabel}. Levi will refresh the story from Microdrama Plots and generate only {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}. Episodes before or after a gap remain unchanged. This starts generation now.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setRemainingGenerationOpen(false)}
                className={`${buttonBase} border border-border bg-background`}
              >
                Not now
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={async () => {
                  if (await sendAction({ kind: "generate_remaining_episodes" })) setRemainingGenerationOpen(false);
                }}
                className={`${buttonBase} bg-indigo-600 text-white`}
              >
                Generate {formatEpisodeNumberRanges(plannedMissingEpisodeNumbers)}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {lockedEdit ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="locked-edit-title"
        >
          <div className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-2xl">
            <h3 id="locked-edit-title" className="text-lg font-semibold">
              Change locked story material?
            </h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              This section includes written episodes or an approved story
              decision. Editing it can change canon that Levi was told to
              preserve.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLockedEdit(null)}
                className={`${buttonBase} border border-border bg-background`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  startEditor(lockedEdit.item, lockedEdit.rowId);
                  setLockedEdit(null);
                }}
                className={`${buttonBase} bg-indigo-600 text-white`}
              >
                Edit locked section
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {draft.pendingDecisionImpact ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="locked-feedback-title"
        >
          <div className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-2xl">
            <h3 id="locked-feedback-title" className="text-lg font-semibold">
              Change locked story decisions?
            </h3>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {draft.pendingDecisionImpact.resumeAction === "regenerate_discarded"
                ? `This instruction may change previously locked story decisions. Only discarded Episodes ${draft.pendingDecisionImpact.targetEpisodeNumbers?.join(", ") ?? ""} will be regenerated after confirmation.`
                : `The current route will remain in history. Levi must restart from the ${draft.pendingDecisionImpact.earliestAffectedStep.replaceAll("_", " ")} checkpoint and regenerate ${draft.pendingDecisionImpact.affectedSteps.map((step) => step.replaceAll("_", " ")).join(", ")}.`}
            </p>
            <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Requested change</p>
              <p className="mt-1 text-sm leading-6">{draft.pendingDecisionImpact.instruction}</p>
            </div>
            {draft.pendingDecisionImpact.conflictingDecisionIds.length ? (
              <div className="mt-4">
                <p className="text-sm font-semibold">Locked decisions that may change</p>
                <ul className="mt-2 space-y-2 text-sm text-muted-foreground">
                  {draft.lockedDecisions.filter((item) => draft.pendingDecisionImpact?.conflictingDecisionIds.includes(item.id)).slice(0, 6).map((item) => <li key={item.id} className="rounded-md border border-border px-3 py-2">{item.statement}</li>)}
                </ul>
              </div>
            ) : null}
            {draft.pendingDecisionImpact.requiresSourceRetcon ? (
              <label className="mt-4 flex min-h-11 items-start gap-3 rounded-lg border border-amber-400/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/20">
                <input type="checkbox" checked={sourceRetconConfirmed} onChange={(event) => setSourceRetconConfirmed(event.target.checked)} className="mt-1 h-4 w-4" />
                <span><span className="font-semibold">I understand this changes already accepted story facts.</span><span className="mt-1 block text-muted-foreground">{draft.pendingDecisionImpact.lockedEpisodeNumbers.length ? `The facts were established in accepted Episode ${draft.pendingDecisionImpact.lockedEpisodeNumbers.join(", ")}.` : "The facts were established in accepted episode or script material."}</span></span>
              </label>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => void sendAction({ kind: "cancel_locked_decision_change", impactId: draft.pendingDecisionImpact!.id })}
                disabled={mutating}
                className={`${buttonBase} text-muted-foreground hover:bg-muted`}
              >
                Keep locked
              </button>
              <button
                type="button"
                disabled={mutating || (draft.pendingDecisionImpact.requiresSourceRetcon && !sourceRetconConfirmed)}
                onClick={() => void sendAction({ kind: "confirm_locked_decision_change", impactId: draft.pendingDecisionImpact!.id, confirmSourceRetcon: sourceRetconConfirmed || undefined })}
                className={`${buttonBase} bg-indigo-600 text-white`}
              >
                {draft.pendingDecisionImpact.resumeAction === "regenerate_discarded" ? "Confirm change & regenerate" : "Archive & regenerate"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {replacementCandidate ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="replace-story-beat-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-background p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3
                  id="replace-story-beat-title"
                  className="text-lg font-semibold"
                >
                  Four Story beats are already selected
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  To select{" "}
                  <span className="font-medium text-foreground">
                    {replacementCandidate.title}
                  </span>
                  , choose one selected beat to replace.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplacementCandidate(null)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                aria-label="Cancel replacement"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {selectedIdeas.map((idea, index) => (
                <button
                  ref={index === 0 ? replaceFirstRef : undefined}
                  key={idea.id}
                  type="button"
                  disabled={mutating}
                  onClick={async () => {
                    if (
                      await sendAction({
                        kind: "replace_story_idea_selection",
                        addIdeaId: replacementCandidate.id,
                        removeIdeaId: idea.id,
                      })
                    )
                      setReplacementCandidate(null);
                  }}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="font-medium">{idea.title}</span>
                  <span className="shrink-0 text-indigo-700 dark:text-indigo-300">
                    Replace this
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setReplacementCandidate(null)}
              className={`${buttonBase} mt-4 w-full border border-border bg-background`}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
