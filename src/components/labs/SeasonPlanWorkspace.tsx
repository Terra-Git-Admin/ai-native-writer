"use client";

import { ChevronDown, ClipboardCopy, Download, Loader2, Pencil, Plus, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import InlineVoiceRecorder from "@/components/voice/InlineVoiceRecorder";
import type { PlotLabAction, PlotLabMessage, PlotLabSessionState } from "@/lib/plot-lab-v2/contracts";
import type { PlotLabSeasonPlanDraft, SeasonPhaseVersion, SeasonPlanPhase, SeasonSpineMovement, SeasonStoryIdea, SeasonArc } from "@/lib/plot-lab-v2/season-plan-contracts";

interface Props {
  documentId: string;
  session: PlotLabSessionState | null;
  messages: PlotLabMessage[];
  mutating: boolean;
  error: string | null;
  readOnly?: boolean;
  sendAction: (action: PlotLabAction) => Promise<boolean>;
}

type EditableItem =
  | { phase: "story_spine"; id: string; values: Pick<SeasonSpineMovement, "title" | "dramaticPurpose" | "whatChanges" | "dramaticQuestion" | "irreversibleTurn"> }
  | { phase: "story_beats"; id: string; values: Pick<SeasonStoryIdea, "title" | "promise" | "whyItWorks" | "watchout"> }
  | { phase: "enriched_spine"; id: string; values: Pick<SeasonArc, "title" | "phasePurpose" | "seasonChange" | "dramaticQuestion" | "irreversibleTurn"> }
  | { phase: "episode_plan"; id: string; values: { title: string; plot: string } };

const PHASES: Array<{ id: SeasonPlanPhase; label: string; decision: string }> = [
  { id: "story_spine", label: "Story spine", decision: "Is this the right high-level shape?" },
  { id: "story_beats", label: "Story beats", decision: "Which narrative threads deserve space?" },
  { id: "enriched_spine", label: "Enriched spine", decision: "Are the selected beats woven into the story shape?" },
  { id: "episode_plan", label: "Episode plan", decision: "Does every episode perform a clear job?" },
];

const busyStatuses = new Set(["generating_spine", "generating_ideas", "generating_arcs", "generating_episodes", "saving"]);
const buttonBase = "inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50";

function latestVersion(draft: PlotLabSeasonPlanDraft, phase: SeasonPlanPhase, status: SeasonPhaseVersion["status"]) {
  return [...draft.phaseVersions].reverse().find((version) => version.phase === phase && version.status === status);
}

function insertTranscript(current: string, transcript: string, textarea: HTMLTextAreaElement | null) {
  const start = textarea?.selectionStart ?? current.length;
  const end = textarea?.selectionEnd ?? current.length;
  const before = current.slice(0, start);
  const after = current.slice(end);
  return `${before}${before && !before.endsWith("\n") ? "\n\n" : ""}${transcript}${after && !after.startsWith("\n") ? "\n\n" : ""}${after}`;
}

function DisclosureRow({ id, open, onToggle, summary, meta, changed, children }: { id: string; open: boolean; onToggle: () => void; summary: React.ReactNode; meta?: React.ReactNode; changed?: boolean; children: React.ReactNode }) {
  return <div className="border-b border-border last:border-b-0">
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`${id}-details`} className="flex min-h-14 w-full items-start gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500">
      <span className="min-w-0 flex-1">{summary}{meta ? <span className="mt-1 block text-sm text-muted-foreground">{meta}</span> : null}</span>
      {changed ? <span className="mt-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">Changed</span> : null}
      <ChevronDown className={`mt-0.5 h-5 w-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
    {open ? <div id={`${id}-details`} className="pb-5 text-base leading-7">{children}</div> : null}
  </div>;
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="mt-3"><p className="text-sm font-semibold text-foreground">{label}</p><div className="mt-1 text-muted-foreground">{children}</div></div>;
}

function Editor({ item, busy, onChange, onCancel, onSave }: { item: EditableItem; busy: boolean; onChange: (next: EditableItem) => void; onCancel: () => void; onSave: () => void }) {
  const fields = Object.entries(item.values);
  return <div className="mt-4 space-y-3 rounded-lg border border-border bg-muted/30 p-3">
    {fields.map(([key, value]) => <label key={key} className="block text-sm font-medium capitalize">{key.replace(/([A-Z])/g, " $1")}
      {key === "title" ? <input value={value} onChange={(event) => onChange({ ...item, values: { ...item.values, [key]: event.target.value } } as EditableItem)} className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-2 focus:ring-indigo-500" /> : <textarea value={value} rows={key === "plot" ? 8 : 3} onChange={(event) => onChange({ ...item, values: { ...item.values, [key]: event.target.value } } as EditableItem)} className="mt-1.5 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500" />}
    </label>)}
    <div className="flex justify-end gap-2"><button type="button" onClick={onCancel} className={`${buttonBase} hover:bg-muted`}>Cancel</button><button type="button" disabled={busy || fields.some(([, value]) => !value.trim())} onClick={onSave} className={`${buttonBase} bg-indigo-600 text-white`}>Save</button></div>
  </div>;
}

export default function SeasonPlanWorkspace({ documentId, session, messages, mutating, error, readOnly = false, sendAction }: Props) {
  const draft = session?.seasonPlanDraft;
  const phase = draft?.activePhase ?? "story_spine";
  const phaseIndex = Math.max(0, PHASES.findIndex((item) => item.id === phase));
  const phaseContract = PHASES[phaseIndex];
  const [guidance, setGuidance] = useState("");
  const [composerDrafts, setComposerDrafts] = useState<Partial<Record<SeasonPlanPhase, string>>>({});
  const composer = composerDrafts[phase] ?? "";
  const setComposer = (next: string | ((current: string) => string)) => setComposerDrafts((drafts) => ({ ...drafts, [phase]: typeof next === "function" ? next(drafts[phase] ?? "") : next }));
  const [voiceTakeId, setVoiceTakeId] = useState<string | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<EditableItem | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customPromise, setCustomPromise] = useState("");
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const guidanceRef = useRef<HTMLTextAreaElement>(null);
  const clientEvents = useRef<Array<Record<string, string>>>([]);
  const phaseReadOnly = readOnly;

  const isBusy = Boolean(draft && busyStatuses.has(draft.status));
  const selectedIdeas = draft?.ideas.filter((idea) => idea.preference === "up") ?? [];
  const proposal = draft ? latestVersion(draft, phase, "proposal") : undefined;
  const approved = draft ? latestVersion(draft, phase, "approved") : undefined;
  const changedIds = useMemo(() => new Set(proposal?.changedItemIds ?? []), [proposal]);
  const spine = draft?.spineRevisionPreview?.proposedSpine ?? draft?.spine ?? [];
  const episodeGroups = useMemo(() => draft?.arcs.filter((section) => section.status !== "completed").map((section) => ({ section, episodes: draft.episodes.filter((episode) => episode.arcId === section.id) })) ?? [], [draft]);

  useEffect(() => {
    if (phase === "episode_plan" && episodeGroups[0]) setOpenRows(new Set([`section-${episodeGroups[0].section.id}`]));
    else setOpenRows(new Set(changedIds));
    setEditor(null);
  }, [changedIds, episodeGroups, phase, proposal?.id]);

  useEffect(() => {
    const handleVoiceBusy = (event: Event) => setVoiceBusy(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener("plot-lab-voice-busy", handleVoiceBusy);
    return () => window.removeEventListener("plot-lab-voice-busy", handleVoiceBusy);
  }, []);

  const toggle = (id: string) => setOpenRows((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const addTranscript = (transcript: string, target: "guidance" | "composer") => {
    if (target === "guidance") {
      setGuidance((current) => insertTranscript(current, transcript, guidanceRef.current));
      window.requestAnimationFrame(() => guidanceRef.current?.focus());
    } else {
      setComposer((current) => insertTranscript(current, transcript, composerRef.current));
      window.requestAnimationFrame(() => composerRef.current?.focus());
    }
  };

  const sendFeedback = async () => {
    if (!draft || !composer.trim() || phaseReadOnly || voiceBusy) return;
    const ok = await sendAction({ kind: "submit_phase_feedback", phase, instruction: composer.trim(), baseVersionId: approved?.id, voiceTakeId: voiceTakeId ?? undefined });
    if (ok) { setComposer(""); setVoiceTakeId(null); }
  };

  const saveEditor = async () => {
    if (!editor) return;
    const ok = await sendAction({ kind: "edit_phase_item", phase: editor.phase, itemId: editor.id, patch: editor.values });
    if (ok) setEditor(null);
  };

  const copyEpisodes = async () => {
    if (!draft?.episodes.length) return;
    await navigator.clipboard.writeText(draft.episodes.map((episode) => `Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}\n${episode.plot}`).join("\n\n"));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const exportSession = async () => {
    if (!session) return;
    setExporting(true);
    try {
      const response = await fetch(`/api/documents/${documentId}/plot-lab/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session.sessionId, clientEvents: clientEvents.current }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Could not export this test session.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `plot-lab-test-session-${session.sessionId}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } finally { setExporting(false); }
  };

  if (!draft) return <section className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" aria-label="Full story planner">
    <div className="mx-auto max-w-xl">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"><Sparkles className="h-5 w-5" aria-hidden="true" /></div>
      <h3 className="mt-4 text-xl font-semibold">Build the full story</h3>
      <p className="mt-2 text-base leading-7 text-muted-foreground">Levi will shape the story spine, explore Story beats, and turn the approved direction into an episode plan.</p>
      <label htmlFor="season-guidance" className="mt-6 block text-sm font-semibold">What should Levi protect or explore?</label>
      <p className="mt-1 text-sm text-muted-foreground">Give Levi at least one priority before choosing how you want to build.</p>
      <div className="mt-2 grid grid-cols-[1fr_auto] items-end gap-2"><textarea ref={guidanceRef} id="season-guidance" value={guidance} onChange={(event) => setGuidance(event.target.value)} rows={5} placeholder="Keep the romance slow-burn, give the rival a redemptive turn…" className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500" /><InlineVoiceRecorder documentId={documentId} disabled={mutating} onTranscript={(text) => addTranscript(text, "guidance")} onBusyChange={setVoiceBusy} /></div>
      {error ? <p role="alert" className="mt-3 text-sm text-red-600">{error}</p> : null}
      <button type="button" disabled={mutating || !guidance.trim()} onClick={() => void sendAction({ kind: "begin_season_plan", mode: "direct", guidance: guidance.trim() })} className={`${buttonBase} mt-6 w-full justify-start border border-indigo-500 bg-indigo-600 px-4 text-left text-white`}><span><span className="block">Autobuild with Levi (I am feeling lucky)</span><span className="mt-1 block text-xs font-normal text-indigo-100">Levi creates the complete episode plan. You review before anything is saved.</span></span></button>
      <button type="button" disabled={mutating || !guidance.trim()} onClick={() => void sendAction({ kind: "begin_season_plan", mode: "guided", guidance: guidance.trim() })} className={`${buttonBase} mt-3 w-full justify-start border border-border bg-background px-4 text-left hover:bg-muted`}><span><span className="block">Build slowly with Levi</span><span className="mt-1 block text-xs font-normal text-muted-foreground">Review the spine, choose beats, and approve each stage.</span></span></button>
    </div>
  </section>;

  const approveProposal = async () => {
    if (!proposal) return;
    if (phase === "story_spine") await sendAction({ kind: "approve_story_spine" });
    else if (phase === "enriched_spine") await sendAction({ kind: "approve_story_arcs" });
    else await sendAction({ kind: "approve_phase_version", phase, versionId: proposal.id });
  };

  const proposalBanner = proposal ? <div className="mb-5 flex flex-wrap items-center gap-3 border-y border-indigo-200 bg-indigo-50/70 px-1 py-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/20"><div className="min-w-48 flex-1"><p className="font-semibold">Revision proposed</p><p className="mt-1 text-muted-foreground">{proposal.changeSummary}</p></div><button type="button" disabled={mutating || phaseReadOnly} onClick={() => void approveProposal()} className={`${buttonBase} bg-indigo-600 text-white`}>{phase === "story_spine" ? "Use this spine" : phase === "enriched_spine" ? "Use spine & write episodes" : "Use this version"}</button>{proposal.parentVersionId ? <button type="button" disabled={mutating || phaseReadOnly} onClick={() => void sendAction({ kind: "reject_phase_version", phase, versionId: proposal.id })} className={`${buttonBase} border border-border bg-background`}>Keep current</button> : null}</div> : null;

  const renderSpine = () => <div>{proposalBanner}<div className="border-t border-border">{spine.map((movement) => <DisclosureRow key={movement.id} id={movement.id} open={openRows.has(movement.id)} onToggle={() => toggle(movement.id)} changed={changedIds.has(movement.id)} summary={<span className="text-base font-semibold">{movement.order}. {movement.title}</span>} meta={<>Episodes {movement.approximateStartEpisode}–{movement.approximateEndEpisode} · {movement.whatChanges}{movement.establishedByExistingEpisodes ? " · From your story" : ""}</>}><Detail label="Purpose">{movement.dramaticPurpose}</Detail><Detail label="Central question">{movement.dramaticQuestion}</Detail><Detail label="Irreversible turn">{movement.irreversibleTurn}</Detail>{!readOnly ? <button type="button" onClick={() => setEditor({ phase: "story_spine", id: movement.id, values: { title: movement.title, dramaticPurpose: movement.dramaticPurpose, whatChanges: movement.whatChanges, dramaticQuestion: movement.dramaticQuestion, irreversibleTurn: movement.irreversibleTurn } })} className={`${buttonBase} mt-3 gap-2 px-0 text-indigo-700 dark:text-indigo-300`}><Pencil className="h-4 w-4" aria-hidden="true" />Edit movement</button> : null}{editor?.phase === "story_spine" && editor.id === movement.id ? <Editor item={editor} busy={mutating} onChange={setEditor} onCancel={() => setEditor(null)} onSave={() => void saveEditor()} /> : null}</DisclosureRow>)}</div></div>;

  const renderBeats = () => <div><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground"><span className="font-semibold text-foreground">{selectedIdeas.length} shortlisted</span> · Aim for 5–7 when the story supports it.</p><div className="flex gap-2"><button type="button" disabled={mutating || readOnly} onClick={() => void sendAction({ kind: "request_idea_page", instruction: "Generate another distinct batch of Story beats that adds new narrative substance without repeating the current options." })} className={`${buttonBase} border border-border bg-background`}>More Story beats</button><button type="button" disabled={readOnly} onClick={() => setCustomOpen((open) => !open)} className={`${buttonBase} gap-2 border border-border bg-background`}><Plus className="h-4 w-4" aria-hidden="true" />Add my own</button></div></div>
    {customOpen ? <div className="mb-5 space-y-3 rounded-lg border border-border bg-muted/30 p-3"><label className="block text-sm font-medium">Beat title<input value={customTitle} onChange={(event) => setCustomTitle(event.target.value)} className="mt-1.5 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base" /></label><label className="block text-sm font-medium">Story promise<textarea value={customPromise} onChange={(event) => setCustomPromise(event.target.value)} rows={3} className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-base leading-7" /></label><div className="flex justify-end gap-2"><button type="button" onClick={() => setCustomOpen(false)} className={buttonBase}>Cancel</button><button type="button" disabled={mutating || !customTitle.trim() || !customPromise.trim()} onClick={async () => { if (await sendAction({ kind: "add_story_idea", title: customTitle.trim(), promise: customPromise.trim() })) { setCustomOpen(false); setCustomTitle(""); setCustomPromise(""); } }} className={`${buttonBase} bg-indigo-600 text-white`}>Add & shortlist</button></div></div> : null}
    <div className="grid gap-3">{draft.ideaPages.flatMap((page) => page.ideas).map((idea) => { const selected = idea.preference === "up"; return <article key={idea.id} className={`rounded-lg border p-4 ${selected ? "border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-border"}`}><div className="flex items-start gap-3"><div className="min-w-0 flex-1"><h4 className="text-base font-semibold">{idea.title}</h4><p className="mt-1 text-base leading-7 text-muted-foreground">{idea.promise}</p><p className="mt-2 text-sm"><span className="font-semibold">Why it matters:</span> <span className="text-muted-foreground">{idea.whyItWorks}</span></p></div><button type="button" disabled={mutating || readOnly} aria-pressed={selected} onClick={() => void sendAction({ kind: "set_story_idea", ideaId: idea.id, selected: !selected })} className={`${buttonBase} shrink-0 border ${selected ? "border-indigo-500 bg-indigo-600 text-white" : "border-border bg-background"}`}>{selected ? "✓ Shortlisted" : "Shortlist"}</button></div><DisclosureRow id={`beat-${idea.id}`} open={openRows.has(`beat-${idea.id}`)} onToggle={() => toggle(`beat-${idea.id}`)} summary={<span className="text-sm font-semibold">Details</span>}><Detail label="Possible payoff">{idea.possiblePayoff}</Detail><Detail label="Risk to watch">{idea.watchout}</Detail><Detail label="Characters">{idea.characters.join(", ") || "Levi will determine this from the approved spine."}</Detail>{!readOnly ? <button type="button" onClick={() => setEditor({ phase: "story_beats", id: idea.id, values: { title: idea.title, promise: idea.promise, whyItWorks: idea.whyItWorks, watchout: idea.watchout } })} className={`${buttonBase} mt-3 gap-2 px-0 text-indigo-700 dark:text-indigo-300`}><Pencil className="h-4 w-4" aria-hidden="true" />Edit Story beat</button> : null}{editor?.phase === "story_beats" && editor.id === idea.id ? <Editor item={editor} busy={mutating} onChange={setEditor} onCancel={() => setEditor(null)} onSave={() => void saveEditor()} /> : null}</DisclosureRow></article>; })}</div>{!readOnly ? <button type="button" disabled={mutating || selectedIdeas.length < 1} onClick={() => void sendAction({ kind: "build_story_arcs" })} className={`${buttonBase} mt-6 w-full bg-indigo-600 text-white`}>Continue to enriched spine</button> : null}</div>;

  const renderEnriched = () => <div>{proposalBanner}<p className="mb-4 text-sm text-muted-foreground">Selected Story beats have been woven through the approved spine.</p><div className="border-t border-border">{draft.arcs.map((section) => <DisclosureRow key={section.id} id={section.id} open={openRows.has(section.id)} onToggle={() => toggle(section.id)} changed={changedIds.has(section.id)} summary={<span className="text-base font-semibold">{section.order}. {section.title}</span>} meta={<>Episodes {section.startEpisode}–{section.endEpisode} · {section.seasonChange} · {section.ideaIds.length} selected beat{section.ideaIds.length === 1 ? "" : "s"}</>}><Detail label="Purpose">{section.phasePurpose}</Detail><Detail label="Central question">{section.dramaticQuestion}</Detail><Detail label="Irreversible turn">{section.irreversibleTurn}</Detail><Detail label="Included Story beats">{section.ideaIds.map((id) => draft.ideas.find((idea) => idea.id === id)?.title ?? id).join(", ") || "No selected beat"}</Detail>{!readOnly ? <button type="button" onClick={() => setEditor({ phase: "enriched_spine", id: section.id, values: { title: section.title, phasePurpose: section.phasePurpose, seasonChange: section.seasonChange, dramaticQuestion: section.dramaticQuestion, irreversibleTurn: section.irreversibleTurn } })} className={`${buttonBase} mt-3 gap-2 px-0 text-indigo-700 dark:text-indigo-300`}><Pencil className="h-4 w-4" aria-hidden="true" />Edit spine section</button> : null}{editor?.phase === "enriched_spine" && editor.id === section.id ? <Editor item={editor} busy={mutating} onChange={setEditor} onCancel={() => setEditor(null)} onSave={() => void saveEditor()} /> : null}</DisclosureRow>)}</div></div>;

  const renderEpisodes = () => <div>{proposalBanner}<div className="mb-5 flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">Series promise</p><p className="mt-1 max-w-[75ch] text-base leading-7">{draft.seasonPromise}</p></div><button type="button" onClick={() => void copyEpisodes()} className={`${buttonBase} gap-2 border border-border bg-background`}><ClipboardCopy className="h-4 w-4" aria-hidden="true" />{copied ? "Copied" : "Copy full episode plan"}</button></div><div className="mb-3 flex justify-end gap-2"><button type="button" onClick={() => setOpenRows(new Set(episodeGroups.map(({ section }) => `section-${section.id}`)))} className="min-h-11 px-2 text-sm font-medium text-muted-foreground hover:text-foreground">Expand all</button><button type="button" onClick={() => setOpenRows(new Set())} className="min-h-11 px-2 text-sm font-medium text-muted-foreground hover:text-foreground">Collapse all</button></div>
    <div className="border-t border-border">{episodeGroups.map(({ section, episodes }) => <DisclosureRow key={section.id} id={`section-${section.id}`} open={openRows.has(`section-${section.id}`)} onToggle={() => toggle(`section-${section.id}`)} summary={<span className="text-base font-semibold">{section.title}</span>} meta={<>Episodes {section.startEpisode}–{section.endEpisode} · {episodes.length} episodes</>}><div className="border-t border-border">{episodes.map((episode) => <DisclosureRow key={episode.number} id={`episode-${episode.number}`} open={openRows.has(`episode-${episode.number}`)} onToggle={() => toggle(`episode-${episode.number}`)} summary={<span className="text-base font-semibold">Episode {episode.number}{episode.title ? ` · ${episode.title}` : ""}</span>} meta={<>{episode.changedState || episode.plot.slice(0, 160)} · Beat: {episode.ideaIds.map((id) => draft.ideas.find((idea) => idea.id === id)?.title ?? id).join(", ") || "No selected beat"}</>}><Detail label="Episode summary">{episode.plot}</Detail><Detail label="Purpose">{episode.changedState || episode.characterChoice}</Detail>{!readOnly ? <button type="button" onClick={() => setEditor({ phase: "episode_plan", id: String(episode.number), values: { title: episode.title ?? "", plot: episode.plot } })} className={`${buttonBase} mt-3 gap-2 px-0 text-indigo-700 dark:text-indigo-300`}><Pencil className="h-4 w-4" aria-hidden="true" />Edit episode</button> : null}{editor?.phase === "episode_plan" && editor.id === String(episode.number) ? <Editor item={editor} busy={mutating} onChange={setEditor} onCancel={() => setEditor(null)} onSave={() => void saveEditor()} /> : null}</DisclosureRow>)}{draft.episodeGenerationIssues.filter((issue) => issue.arcId === section.id).map((issue) => <div key={issue.episodeNumber} className="border-b border-border py-4"><p className="font-semibold">Episode {issue.episodeNumber} · Missing</p><p className="mt-1 text-sm text-muted-foreground">{issue.message}</p><button type="button" disabled={mutating || readOnly} onClick={() => void sendAction({ kind: "retry_missing_episodes" })} className={`${buttonBase} mt-2 border border-border bg-background`}>Retry missing episode</button></div>)}</div></DisclosureRow>)}</div>
    {!readOnly ? <div className="mt-6 grid gap-3"><button type="button" disabled={mutating || draft.episodeGenerationIssues.length > 0} onClick={() => void sendAction({ kind: "save_candidate_route" })} className={`${buttonBase} border border-border bg-background`}>Save as candidate route</button><button type="button" disabled={mutating || draft.episodeGenerationIssues.length > 0} onClick={() => { if (window.confirm("Make this the one master route and replace the current Levi-managed episode plan? Previous routes remain recoverable.")) void sendAction({ kind: "promote_route_to_master", confirmReplaceEditedMaster: true }); }} className={`${buttonBase} bg-indigo-600 text-white`}>Make master & promote to Microdrama Plots</button></div> : null}</div>;

  return <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Full story planner"><header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4"><div className="min-w-0"><p className="truncate text-sm font-semibold">Step {phaseIndex + 1} of 4 · {phaseContract.label}</p><p className="truncate text-xs text-muted-foreground">{phaseContract.decision}</p></div><div className="flex items-center gap-2"><span className="hidden text-xs font-medium capitalize text-muted-foreground sm:inline">{session.seasonRoute?.disposition ?? "draft"}</span><button type="button" onClick={() => void exportSession()} disabled={exporting} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" aria-label="Download test session"><Download className={`h-4 w-4 ${exporting ? "animate-pulse" : ""}`} aria-hidden="true" /></button></div></header>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 [scroll-padding-bottom:12rem] sm:px-6"><div className="mx-auto max-w-4xl">{readOnly ? <p className="mb-4 rounded-lg border border-border bg-muted/40 p-3 text-sm font-medium">This saved route is read-only.</p> : null}{isBusy ? <div className="mb-5 flex items-center gap-3 border-y border-indigo-200 bg-indigo-50/70 py-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/20" role="status" aria-atomic="true"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /><span>Levi is working on the {phaseContract.label.toLowerCase()}. Approved work remains safe.</span></div> : null}{draft.status === "recoverable_error" ? <div className="mb-5 border-y border-red-200 bg-red-50/70 py-3 text-sm dark:border-red-900 dark:bg-red-950/20"><p className="font-semibold">This phase needs attention</p><p className="mt-1 text-muted-foreground">{draft.failure?.message}</p><button type="button" disabled={mutating || readOnly} onClick={() => void sendAction({ kind: "retry_season_stage" })} className={`${buttonBase} mt-2 border border-border bg-background`}>Retry this phase</button></div> : null}<ol className="mb-6 grid grid-cols-4 gap-1" aria-label="Story planning progress">{PHASES.map((item, index) => <li key={item.id} className={`border-t-2 pt-2 text-xs font-medium ${index <= phaseIndex ? "border-indigo-500 text-foreground" : "border-border text-muted-foreground"}`} aria-current={item.id === phase ? "step" : undefined}><span className="hidden sm:inline">{item.label}</span><span className="sm:hidden">{index + 1}</span></li>)}</ol><h3 className="text-xl font-semibold">{phaseContract.label}</h3><p className="mt-1 text-base leading-7 text-muted-foreground">{phaseContract.decision}</p><div className="mt-6">{phase === "story_spine" ? renderSpine() : phase === "story_beats" ? renderBeats() : phase === "enriched_spine" ? renderEnriched() : renderEpisodes()}</div>{error ? <p role="alert" className="mt-5 text-sm text-red-600 dark:text-red-300">{error}</p> : null}{messages.length ? <details className="mt-6 border-t border-border py-4"><summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-muted-foreground">View Levi history ({messages.length})</summary><div className="mt-3 space-y-3">{messages.slice(-10).map((message) => <div key={message.id} className="text-sm leading-6"><span className="font-semibold">{message.role === "levi" ? "Levi" : "You"}:</span> <span className="text-muted-foreground">{message.content}</span></div>)}</div></details> : null}</div></div>
    {!readOnly ? <footer className="border-t border-border bg-background p-3"><div className="mx-auto grid max-w-4xl grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_auto_auto]"><label htmlFor="season-phase-feedback" className="col-span-full text-sm font-semibold">Feedback on this {phaseContract.label.toLowerCase()}</label><textarea ref={composerRef} id="season-phase-feedback" value={composer} onChange={(event) => setComposer(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); void sendFeedback(); } }} rows={2} placeholder={`Tell Levi what should change in this ${phaseContract.label.toLowerCase()}…`} className="col-span-2 min-h-12 resize-none rounded-lg border border-border bg-background px-3 py-2 text-base leading-7 outline-none focus:ring-2 focus:ring-indigo-500 sm:col-span-1" /><InlineVoiceRecorder documentId={documentId} disabled={mutating || isBusy} onTranscript={(text) => addTranscript(text, "composer")} onTakeId={setVoiceTakeId} /><button type="button" disabled={!composer.trim() || mutating || isBusy} onClick={() => void sendFeedback()} className={`${buttonBase} min-w-20 bg-indigo-600 text-white`}>Send</button></div></footer> : null}</section>;
}
