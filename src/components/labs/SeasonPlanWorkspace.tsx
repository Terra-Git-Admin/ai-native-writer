"use client";

import { Check, ClipboardCopy, Download, Loader2, MessageCircle, Pencil, Plus, Sparkles, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PlotLabAction, PlotLabMessage, PlotLabSessionState } from "@/lib/plot-lab-v2/contracts";
import type { SeasonArtifactType, SeasonPlanRating, SeasonSpineMovement, SeasonStoryIdea } from "@/lib/plot-lab-v2/season-plan-contracts";

interface Props { documentId: string; session: PlotLabSessionState | null; messages: PlotLabMessage[]; mutating: boolean; error: string | null; sendAction: (action: PlotLabAction) => Promise<boolean> }
interface ComposerTarget { artifactType: SeasonArtifactType; artifactId: string; artifactVersion: number; label: string }
const busyStatuses = new Set(["generating_spine", "generating_ideas", "generating_arcs", "generating_episodes", "saving"]);
const buttonBase = "inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50";

export default function SeasonPlanWorkspace({ documentId, session, messages, mutating, error, sendAction }: Props) {
  const draft = session?.seasonPlanDraft;
  const [guidance, setGuidance] = useState("");
  const [activePage, setActivePage] = useState(0);
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customPromise, setCustomPromise] = useState("");
  const [episodeEdits, setEpisodeEdits] = useState<Record<number, string>>({});
  const [composer, setComposer] = useState("");
  const [composerTarget, setComposerTarget] = useState<ComposerTarget | null>(null);
  const [pendingTarget, setPendingTarget] = useState<ComposerTarget | null>(null);
  const [activeBeatId, setActiveBeatId] = useState<string | null>(null);
  const [beatMapOpen, setBeatMapOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [feedbackEditor, setFeedbackEditor] = useState<{ target: ComposerTarget; text: string } | null>(null);
  const [movementEditor, setMovementEditor] = useState<SeasonSpineMovement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const clientEvents = useRef<Array<Record<string, string>>>([]);

  const trace = (event: string, extra: Record<string, string> = {}) => {
    clientEvents.current = [...clientEvents.current.slice(-499), { event, ts: new Date().toISOString(), ...extra }];
    if (session?.sessionId) try { window.sessionStorage.setItem(`plot-lab-events:${session.sessionId}`, JSON.stringify(clientEvents.current)); } catch { /* Export still includes events from this page lifetime. */ }
  };
  const selectedCount = draft?.ideas.filter((idea) => idea.preference === "up").length ?? 0;
  const selectedIdeas = draft?.ideas.filter((idea) => idea.preference === "up") ?? [];
  const selectedLensCounts = useMemo(() => Object.fromEntries((draft?.ideaPages ?? []).map((page) => [page.lens, page.ideas.filter((idea) => idea.preference === "up").length])), [draft]);
  const emptyCoreLenses = (["roles", "relationships", "power", "cinematic"] as const).filter((lens) => !selectedLensCounts[lens]);
  const pendingVariants = draft?.ideas.filter((idea) => idea.parentIdeaId && idea.preference === "neutral") ?? [];
  const isBusy = Boolean(draft && busyStatuses.has(draft.status));
  const hasIdeas = Boolean(draft?.ideaPages.length || draft?.ideas.length);
  const hasArcs = Boolean(draft?.arcs.length);
  const hasEpisodes = Boolean(draft?.episodes.length);
  const currentPage = draft?.ideaPages[Math.min(activePage, Math.max(0, draft.ideaPages.length - 1))];
  const episodeGroups = useMemo(() => draft?.arcs.filter((arc) => arc.status !== "completed").map((arc) => ({ arc, episodes: draft.episodes.filter((episode) => episode.arcId === arc.id) })) ?? [], [draft]);
  const activeBeat = draft?.ideas.find((idea) => idea.id === activeBeatId);

  useEffect(() => { if (!draft?.activeJobId) setPendingTarget(null); }, [draft?.activeJobId]);
  useEffect(() => {
    if (!session?.sessionId) return;
    try { clientEvents.current = JSON.parse(window.sessionStorage.getItem(`plot-lab-events:${session.sessionId}`) ?? "[]") as Array<Record<string, string>>; } catch { clientEvents.current = []; }
  }, [session?.sessionId]);

  const focusComposer = (text: string, target?: ComposerTarget) => {
    setComposer(text); setComposerTarget(target ?? null); trace("composer.prefilled", target ? { artifactType: target.artifactType, artifactId: target.artifactId } : {});
    window.requestAnimationFrame(() => composerRef.current?.focus());
  };

  const rate = async (artifactType: "spine" | "idea" | "arc" | "episode", artifactId: string, version: number, rating: SeasonPlanRating, label: string) => {
    trace("feedback.clicked", { artifactType, artifactId, rating });
    if (rating === "down") {
      setFeedbackEditor({ target: { artifactType, artifactId, artifactVersion: version, label }, text: "" });
      trace("feedback.explanation_opened", { artifactType, artifactId });
      return;
    }
    setFeedbackEditor((current) => current?.target.artifactType === artifactType && current.target.artifactId === artifactId ? null : current);
    if (artifactType === "idea") await sendAction({ kind: "rate_story_idea", ideaId: artifactId, rating });
    else await sendAction({ kind: "rate_season_artifact", artifactType, artifactId, rating });
  };

  const submitTargetedFeedback = async () => {
    if (!feedbackEditor?.text.trim()) return;
    const { target } = feedbackEditor;
    const instruction = feedbackEditor.text.trim();
    trace("feedback.explanation_sent", { artifactType: target.artifactType, artifactId: target.artifactId });
    const ok = target.artifactType === "idea"
      ? await sendAction({ kind: "request_idea_variant", ideaId: target.artifactId, instruction, recordAsFeedback: true })
      : target.artifactType === "spine"
        ? await sendAction({ kind: "preview_spine_revision", instruction, target: { artifactType: "spine", artifactId: target.artifactId, artifactVersion: target.artifactVersion } })
        : await sendAction({ kind: "preview_season_revision", instruction, target });
    if (ok) setFeedbackEditor(null);
  };

  const targetedFeedbackFor = (artifactType: ComposerTarget["artifactType"], artifactId: string) => feedbackEditor?.target.artifactType === artifactType && feedbackEditor.target.artifactId === artifactId ? (
    <InlineFeedbackEditor
      label={feedbackEditor.target.label}
      artifactType={artifactType}
      value={feedbackEditor.text}
      busy={mutating || isBusy}
      onChange={(text) => setFeedbackEditor((current) => current ? { ...current, text } : null)}
      onCancel={() => setFeedbackEditor(null)}
      onSubmit={() => void submitTargetedFeedback()}
    />
  ) : null;

  const saveMovementEditor = async () => {
    if (!movementEditor) return;
    const ok = await sendAction({
      kind: "edit_established_spine_summary",
      movementId: movementEditor.id,
      title: movementEditor.title,
      dramaticPurpose: movementEditor.dramaticPurpose,
      whatChanges: movementEditor.whatChanges,
      dramaticQuestion: movementEditor.dramaticQuestion,
      irreversibleTurn: movementEditor.irreversibleTurn,
    });
    if (ok) setMovementEditor(null);
  };

  const copyAllEpisodes = async () => {
    if (!draft?.episodes.length) return;
    const text = draft.episodes.map((episode) => `Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}\n${episode.plot}`).join("\n\n");
    await navigator.clipboard.writeText(text);
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1800);
  };

  const sendComposer = async () => {
    const text = composer.trim(); if (!text || !draft) return;
    trace("composer.sent", composerTarget ? { artifactType: composerTarget.artifactType, artifactId: composerTarget.artifactId } : {});
    setPendingTarget(composerTarget);
    let ok = false;
    if (draft.status === "spine_ready") ok = await sendAction({ kind: "preview_spine_revision", instruction: text, target: composerTarget?.artifactType === "spine" ? { artifactType: "spine", artifactId: composerTarget.artifactId, artifactVersion: composerTarget.artifactVersion } : undefined });
    else if (composerTarget?.artifactType === "idea") ok = await sendAction({ kind: "request_idea_variant", ideaId: composerTarget.artifactId, instruction: text });
    else if (hasArcs && !hasEpisodes) ok = await sendAction({ kind: "build_story_arcs", instruction: text, target: composerTarget ? { artifactType: composerTarget.artifactType, artifactId: composerTarget.artifactId, artifactVersion: composerTarget.artifactVersion } : undefined });
    else if (hasEpisodes) ok = await sendAction({ kind: "preview_season_revision", instruction: text, target: composerTarget ? { artifactType: composerTarget.artifactType, artifactId: composerTarget.artifactId, artifactVersion: composerTarget.artifactVersion } : undefined });
    else ok = await sendAction({ kind: "request_idea_page", instruction: text });
    if (ok) setComposer(""); else setPendingTarget(null);
  };

  const addCustomIdea = async () => {
    if (!customTitle.trim() || !customPromise.trim()) return;
    if (await sendAction({ kind: "add_story_idea", title: customTitle.trim(), promise: customPromise.trim() })) { setCustomTitle(""); setCustomPromise(""); setCustomOpen(false); }
  };

  const exportSession = async () => {
    if (!session) return; setExporting(true); trace("export.clicked");
    try {
      const response = await fetch(`/api/documents/${documentId}/plot-lab/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session.sessionId, clientEvents: clientEvents.current }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Could not export this test session.");
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
      const disposition = response.headers.get("Content-Disposition") ?? ""; anchor.download = disposition.match(/filename="([^"]+)"/)?.[1] ?? `plot-lab-test-session-${session.sessionId}.json`; anchor.href = url; anchor.click(); URL.revokeObjectURL(url); trace("export.downloaded");
    } catch (caught) { trace("export.failed", { code: caught instanceof Error ? caught.message : "unknown" }); alert(caught instanceof Error ? caught.message : "Could not export this test session."); }
    finally { setExporting(false); }
  };

  const retry = () => void sendAction({ kind: "retry_season_stage" });
  const stageCopy = draft?.status === "generating_spine" ? pendingTarget ? `Levi is revising ${pendingTarget.label} and checking downstream impact.` : "Levi is building one high-level story spine from the existing story." : draft?.status === "generating_ideas" ? pendingTarget ? `Levi is creating a new take on ${pendingTarget.label}.` : "Levi is building and curating distinct Story beats against the complete spine." : draft?.status === "generating_arcs" ? "Levi is enriching the approved spine and checking every Story beat closes." : "Levi is writing episode plots arc by arc, then reviewing continuity and payoff.";

  return <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Full story planner">
    {draft ? <header className="flex min-h-14 items-center justify-between gap-3 border-b border-border px-4">
      <div><h3 className="text-sm font-semibold text-foreground">Build the full story</h3><p className="text-xs text-muted-foreground">{selectedCount ? `${selectedCount} Story beats selected` : "Story spine → Story beats → episode plots"}</p></div>
      <button type="button" onClick={() => void exportSession()} disabled={exporting} className={`${buttonBase} gap-2 border border-border bg-background font-medium hover:bg-muted`}><Download className="h-4 w-4" aria-hidden="true" />{exporting ? "Preparing…" : "Download test session"}</button>
    </header> : null}

    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      {!draft ? <div className="mx-auto max-w-xl">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"><Sparkles className="h-5 w-5" /></div>
        <h3 className="mt-4 text-lg font-semibold">Build the full story</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">Levi will first shape one high-level story spine from what is already written. Then you can explore Story beats across that spine before it becomes the final episode plan.</p>
        <label htmlFor="season-guidance" className="mt-5 block text-sm font-medium">What should Levi protect or explore?</label>
        <p className="mt-1 text-xs text-muted-foreground">Give Levi at least one priority before choosing how you want to build.</p>
        <textarea id="season-guidance" value={guidance} onChange={(event) => setGuidance(event.target.value)} rows={4} placeholder="Keep the romance slow-burn, give the rival a redemptive turn…" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm leading-6 outline-none focus:ring-2 focus:ring-indigo-500" />
        {error ? <p role="alert" className="mt-3 text-sm text-red-600">{error}</p> : null}
        <button type="button" disabled={mutating || !guidance.trim()} onClick={() => void sendAction({ kind: "begin_season_plan", mode: "direct", guidance: guidance.trim() })} className={`${buttonBase} mt-5 w-full gap-2 bg-indigo-600 text-white hover:bg-indigo-500`}><Sparkles className="h-4 w-4" /> Let Levi build my story</button>
        <button type="button" disabled={mutating || !guidance.trim()} onClick={() => void sendAction({ kind: "begin_season_plan", mode: "guided", guidance: guidance.trim() })} className={`${buttonBase} mt-2 w-full border border-border bg-background hover:bg-muted`}>Build it with Levi</button>
      </div> : <>
        {isBusy ? <div className="mb-4 flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100" aria-live="polite"><Loader2 className="h-5 w-5 animate-spin" /><span>{stageCopy}</span></div> : null}
        {draft.status === "recoverable_error" ? <div className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/30"><h4 className="text-sm font-semibold text-red-950 dark:text-red-100">Levi paused here</h4><p className="mt-1 text-sm text-red-800 dark:text-red-200">{draft.failure?.message ?? draft.warnings.at(-1)}</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={mutating || draft.failure?.retryable === false} onClick={retry} className={`${buttonBase} bg-red-700 text-white`}>Try this step again</button><button type="button" onClick={() => void exportSession()} className={`${buttonBase} border border-red-300 bg-background text-red-800`}>Download debug JSON</button></div></div> : null}
        {!hasEpisodes && draft.episodeGenerationIssues.length ? <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"><p className="font-semibold">The episode plan needs another pass.</p><p className="mt-1 text-sm">Your spine, beats, and arcs are safe. Levi will retry only the missing episodes.</p><button type="button" disabled={mutating || isBusy} onClick={() => void sendAction({ kind: "retry_missing_episodes" })} className={`${buttonBase} mt-3 bg-amber-700 text-white`}>Try missing episodes again</button></div> : null}

        {hasEpisodes ? <div className="mx-auto max-w-5xl">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold">Episode plan</h3><p className="mt-1 text-sm text-muted-foreground">Episodes stay grouped under the major arc they advance.</p></div><button type="button" onClick={() => void copyAllEpisodes()} className={`${buttonBase} gap-2 border border-border bg-background hover:bg-muted`}><ClipboardCopy className="h-4 w-4" aria-hidden="true" />{copiedAll ? "Copied all episodes" : "Copy all episodes"}</button></div>
          <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Series promise</p><p className="mt-2 leading-7">{draft.seasonPromise}</p></div>
          {draft.episodeGenerationIssues.length ? <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"><p className="font-semibold">{draft.episodes.length} episodes are ready. {draft.episodeGenerationIssues.length} still need Levi.</p><p className="mt-1 text-sm">The completed episodes are safe. Missing: {draft.episodeGenerationIssues.map((issue) => issue.episodeNumber).join(", ")}.</p><button type="button" disabled={mutating || isBusy} onClick={() => void sendAction({ kind: "retry_missing_episodes" })} className={`${buttonBase} mt-3 bg-amber-700 text-white`}>Try missing episodes again</button></div> : null}
          <div className="mt-5 space-y-6">{episodeGroups.map(({ arc, episodes }) => <section key={arc.id}><div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-3"><h4 className="font-semibold">{arc.order}. {arc.title}</h4><span className="text-xs text-muted-foreground">Episodes {arc.startEpisode}-{arc.endEpisode}</span></div><p className="mt-2 text-sm text-muted-foreground">{arc.seasonChange}</p><div className="mt-3 grid gap-3 lg:grid-cols-2">{episodes.map((episode) => <article key={episode.number} className="rounded-xl border border-border bg-card p-4"><div className="flex items-start justify-between gap-2"><label htmlFor={`episode-${episode.number}`} className="text-sm font-semibold">Episode {episode.number}{episode.title ? `: ${episode.title}` : ""}</label><Rating rating={episode.rating} onRate={(rating) => void rate("episode", String(episode.number), episode.artifactVersion, rating, `Episode ${episode.number}${episode.title ? `: ${episode.title}` : ""}`)} /></div><textarea id={`episode-${episode.number}`} value={episodeEdits[episode.number] ?? episode.plot} onChange={(event) => setEpisodeEdits((current) => ({ ...current, [episode.number]: event.target.value }))} onBlur={() => { const value = episodeEdits[episode.number]?.trim(); if (value && value !== episode.plot) void sendAction({ kind: "edit_episode_plot", episodeNumber: episode.number, plot: value }); }} rows={6} className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-indigo-500" />{targetedFeedbackFor("episode", String(episode.number))}</article>)}</div></section>)}</div>
          {draft.revisionPreview ? <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 dark:bg-indigo-950/30 dark:text-indigo-100"><p className="font-semibold">Review the targeted rewrite</p><p className="mt-1">{draft.revisionPreview.explanation}</p><p className="mt-1 text-xs opacity-80">Nothing changes until you approve this rewrite.</p><button type="button" onClick={() => void sendAction({ kind: "apply_season_revision" })} className={`${buttonBase} mt-3 bg-indigo-600 text-white`}>Rewrite Episodes {draft.revisionPreview.firstAffectedEpisode}-{draft.revisionPreview.lastAffectedEpisode}</button></div> : null}
          {draft.status !== "saved" ? <button type="button" disabled={mutating || Boolean(draft.episodeGenerationIssues.length)} onClick={() => void sendAction({ kind: "save_season_plan" })} className={`${buttonBase} mt-6 w-full gap-2 bg-indigo-600 text-white`}><Check className="h-4 w-4" /> Save arcs and episode plots</button> : <div className="mt-5 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">Saved to Plot Lab Decisions and Microdrama Plots.</div>}
          <SessionRating rating={draft.sessionRating} onRate={(rating) => void sendAction({ kind: "rate_season_session", rating })} />
        </div> : hasArcs ? <div className="mx-auto max-w-4xl">
          <h3 className="text-lg font-semibold">Enriched story spine</h3><p className="mt-1 text-sm text-muted-foreground">Your approved movements, now shaped by the Story beats you selected. Episode ranges are flexible.</p>
          <div className="mt-4 grid gap-4">{draft.arcs.map((arc) => <article key={arc.id} className={`rounded-xl border p-4 ${arc.isClimaxClosure ? "border-indigo-300 bg-indigo-50/50 dark:bg-indigo-950/20" : "border-border bg-card"}`}><div className="flex items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">{arc.order}. {arc.title}</h4>{arc.status === "completed" ? <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase">From your story</span> : null}{arc.isClimaxClosure ? <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-indigo-800">Climax & closure</span> : null}</div><p className="mt-1 text-xs text-muted-foreground">Episodes {arc.startEpisode}-{arc.endEpisode}</p></div><Rating rating={arc.rating} onRate={(rating) => void rate("arc", arc.id, arc.artifactVersion, rating, arc.title)} /></div><dl className="mt-3 space-y-2 text-sm leading-6"><div><dt className="font-medium">Question</dt><dd className="text-muted-foreground">{arc.dramaticQuestion}</dd></div><div><dt className="font-medium">What changes</dt><dd className="text-muted-foreground">{arc.seasonChange}</dd></div><div><dt className="font-medium">Irreversible turn</dt><dd className="text-muted-foreground">{arc.irreversibleTurn}</dd></div></dl>{arc.status !== "completed" ? <button type="button" onClick={() => focusComposer(`Change “${arc.title}” so that `, { artifactType: "arc", artifactId: arc.id, artifactVersion: arc.artifactVersion, label: arc.title })} className="mt-3 text-sm font-semibold text-indigo-700 hover:underline">Change this arc</button> : null}{targetedFeedbackFor("arc", arc.id)}</article>)}</div>
          <div className="mt-4 rounded-xl border border-border bg-card p-4"><p className="text-sm font-semibold">How your Story beats changed the spine</p><div className="mt-3 grid gap-3">{draft.arcs.map((arc) => <div key={`${arc.id}-beats`} className="rounded-lg bg-muted/50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{arc.title}</p><p className="mt-1 text-sm">{arc.ideaIds.map((ideaId) => draft.ideas.find((idea) => idea.id === ideaId)?.title).filter(Boolean).join(", ") || "Existing story only"}</p></div>)}</div></div>
          <p className="mt-4 text-sm font-medium">{draft.threadPlan.length} of {selectedCount} selected Story beats have a planned resolution.</p>
          <button type="button" disabled={mutating || isBusy} onClick={() => void sendAction({ kind: "approve_story_arcs" })} className={`${buttonBase} mt-5 w-full bg-indigo-600 text-white`}>Approve arcs and generate episode plots</button>
        </div> : hasIdeas ? <div className="mx-auto max-w-4xl">
          {draft.spine.length ? <SpineMap spine={draft.spine} activeBeat={activeBeat} /> : null}
          <div className="mt-6 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Step 2</p><h3 className="mt-1 text-lg font-semibold">Choose the Story beats worth carrying</h3><p className="mt-1 text-sm text-muted-foreground">Each beat travels through multiple spine movements. Select a card to see its complete path above.</p></div><span className="rounded-full bg-indigo-100 px-3 py-1 text-sm font-semibold text-indigo-800">{selectedCount}/7 selected</span></div>
          <div className="mt-4 flex gap-2 overflow-x-auto pb-2" role="tablist">{draft.ideaPages.map((page, index) => <button key={page.id} type="button" role="tab" aria-selected={index === activePage} onClick={() => setActivePage(index)} className={`${buttonBase} shrink-0 border ${index === activePage ? "border-indigo-500 bg-indigo-50 text-indigo-800" : "border-border bg-background"}`}>{page.title}<span className="ml-2 text-xs">{page.ideas.filter((idea) => idea.preference === "up").length}</span></button>)}</div>
          {selectedCount >= 7 && emptyCoreLenses.length ? <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">Your shortlist is full, but {emptyCoreLenses.map((lens) => lens === "roles" ? "Roles" : lens === "relationships" ? "Relationships" : lens === "power" ? "Power & secrets" : "Cinematic expansion").join(" and ")} {emptyCoreLenses.length === 1 ? "has" : "have"} no selected beat. Remove one selected beat before adding another.</p> : null}
          <div className="mt-3 grid gap-3 md:grid-cols-2">{(currentPage?.ideas ?? draft.ideas).map((idea) => {
            const movementCount = beatMovementIds(idea).length;
            const targetedBusy = isBusy && pendingTarget?.artifactId === idea.id;
            return <article key={idea.id} tabIndex={0} onMouseEnter={() => setActiveBeatId(idea.id)} onFocus={() => setActiveBeatId(idea.id)} aria-busy={targetedBusy} className={`rounded-xl border p-4 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${targetedBusy ? "border-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/30" : idea.preference === "up" ? "border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20" : idea.preference === "down" ? "border-red-200 bg-red-50/40 dark:bg-red-950/10" : "border-border bg-card"}`}><div className="flex items-start justify-between gap-3"><div><h4 className="text-sm font-semibold">{idea.title}{idea.parentIdeaId ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] uppercase">Variation</span> : null}</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">{idea.promise}</p></div><Rating rating={idea.preference} upDisabled={selectedCount >= 7 && idea.preference !== "up"} onRate={(rating) => void rate("idea", idea.id, idea.artifactVersion, rating, idea.title)} /></div><p className="mt-3 text-xs font-semibold text-indigo-700">Travels through {movementCount} spine movement{movementCount === 1 ? "" : "s"}</p><p className="mt-2 text-xs leading-5"><span className="font-semibold text-emerald-700">Why this could work:</span> <span className="text-muted-foreground">{idea.whyItWorks}</span></p><p className="mt-1 text-xs leading-5"><span className="font-semibold text-amber-700">Risk to watch:</span> <span className="text-muted-foreground">{idea.watchout}</span></p>{targetedBusy ? <p role="status" className="mt-3 flex items-center gap-2 text-sm font-medium text-indigo-700"><Loader2 className="h-4 w-4 animate-spin" />Levi is creating another take on this beat.</p> : <button type="button" onClick={() => focusComposer(`Keep the theme of “${idea.title}”, but give me a different take where `, { artifactType: "idea", artifactId: idea.id, artifactVersion: idea.artifactVersion, label: idea.title })} className="mt-3 text-sm font-semibold text-indigo-700 hover:underline">Another take</button>}{targetedFeedbackFor("idea", idea.id)}</article>;
          })}</div>
          {pendingVariants.length ? <section className="mt-4 rounded-xl border border-indigo-300 bg-indigo-50 p-4 dark:bg-indigo-950/30"><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">New take ready</p><div className="mt-3 space-y-3">{pendingVariants.map((variant) => { const parent = draft.ideas.find((idea) => idea.id === variant.parentIdeaId); return <article key={`${variant.id}-decision`} className="rounded-lg border border-border bg-background p-3"><p className="text-sm text-muted-foreground">Instead of <span className="font-semibold text-foreground">{parent?.title ?? "the original beat"}</span></p><h4 className="mt-1 font-semibold">{variant.title}</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">{variant.promise}</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => void sendAction({ kind: "resolve_idea_variant", parentIdeaId: variant.parentIdeaId!, variantIdeaId: variant.id, resolution: "use_variant" })} className={`${buttonBase} bg-indigo-600 text-white`}>Use this take</button><button type="button" onClick={() => void sendAction({ kind: "resolve_idea_variant", parentIdeaId: variant.parentIdeaId!, variantIdeaId: variant.id, resolution: "keep_original" })} className={`${buttonBase} border border-border bg-background`}>Keep original</button><button type="button" onClick={() => focusComposer(`Refine “${variant.title}” so that `, { artifactType: "idea", artifactId: variant.id, artifactVersion: variant.artifactVersion, label: variant.title })} className={`${buttonBase} border border-border bg-background`}>Refine again</button></div></article>; })}</div></section> : null}
          <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => focusComposer("Give me six more Story beats focused on ")} className={`${buttonBase} border border-border bg-background`}><Sparkles className="mr-2 h-4 w-4" /> More Story beats</button><button type="button" onClick={() => setCustomOpen(true)} className={`${buttonBase} border border-border bg-background`}><Plus className="mr-2 h-4 w-4" /> Add my own Story beat</button></div>
          {customOpen ? <div className="mt-3 rounded-xl border border-border bg-card p-4"><input value={customTitle} onChange={(event) => setCustomTitle(event.target.value)} placeholder="Short title" className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm" /><textarea value={customPromise} onChange={(event) => setCustomPromise(event.target.value)} rows={3} placeholder="What changes across the story, and why will the audience care?" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /><button type="button" onClick={() => void addCustomIdea()} disabled={!customTitle.trim() || !customPromise.trim()} className={`${buttonBase} mt-3 bg-foreground text-background`}>Add my Story beat</button></div> : null}
          {beatMapOpen && selectedCount >= 5 && selectedCount <= 7 ? <BeatMap spine={draft.spine} beats={selectedIdeas} /> : null}
          {!beatMapOpen ? <button type="button" disabled={mutating || isBusy || selectedCount < 5 || selectedCount > 7} onClick={() => setBeatMapOpen(true)} className={`${buttonBase} mt-5 w-full bg-indigo-600 text-white`}>Review Story Beat Map ({selectedCount} selected)</button> : <button type="button" disabled={mutating || isBusy} onClick={() => void sendAction({ kind: "build_story_arcs" })} className={`${buttonBase} mt-5 w-full bg-indigo-600 text-white`}>Build enriched story spine</button>}
        </div> : draft.spine.length ? <div className="mx-auto max-w-4xl">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Step 1</p><h3 className="mt-1 text-lg font-semibold">Your story spine</h3><p className="mt-1 text-sm text-muted-foreground">Five high-level movements built from the existing story. This spine stays in place while you add Story beats.</p></div>
          <div className="mt-4 grid gap-4">{draft.spine.map((movement) => { const targetedBusy = isBusy && pendingTarget?.artifactId === movement.id; return <article key={movement.id} aria-busy={targetedBusy} className={`rounded-xl border p-4 ${targetedBusy ? "border-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/30" : "border-border bg-card"}`}><div className="flex items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">{movement.order}. {movement.title}</h4>{movement.establishedByExistingEpisodes ? <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase">From your story</span> : null}</div><p className="mt-1 text-xs text-muted-foreground">About Episodes {movement.approximateStartEpisode}-{movement.approximateEndEpisode}</p></div><Rating rating={movement.rating} onRate={(rating) => void rate("spine", movement.id, movement.artifactVersion, rating, movement.title)} /></div><dl className="mt-3 space-y-2 text-sm leading-6"><div><dt className="font-medium">Purpose</dt><dd className="text-muted-foreground">{movement.dramaticPurpose}</dd></div><div><dt className="font-medium">What changes</dt><dd className="text-muted-foreground">{movement.whatChanges}</dd></div><div><dt className="font-medium">Central question</dt><dd className="text-muted-foreground">{movement.dramaticQuestion}</dd></div><div><dt className="font-medium">Irreversible turn</dt><dd className="text-muted-foreground">{movement.irreversibleTurn}</dd></div></dl>{movement.establishedByExistingEpisodes ? <><p className="mt-2 text-xs text-muted-foreground">Existing episodes stay protected. You can edit how this movement is named, summarized, and carried forward.</p><button type="button" onClick={() => setMovementEditor({ ...movement })} className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-indigo-700 hover:underline"><Pencil className="h-4 w-4" aria-hidden="true" />Edit story-grounded movement</button>{movementEditor?.id === movement.id ? <MovementEditor movement={movementEditor} busy={mutating} onChange={setMovementEditor} onCancel={() => setMovementEditor(null)} onSave={() => void saveMovementEditor()} /> : null}{targetedFeedbackFor("spine", movement.id)}</> : targetedBusy ? <p role="status" className="mt-3 flex items-center gap-2 text-sm font-medium text-indigo-700"><Loader2 className="h-4 w-4 animate-spin" />Levi is revising this movement and checking what follows.</p> : <><button type="button" onClick={() => focusComposer(`Change “${movement.title}” so that `, { artifactType: "spine", artifactId: movement.id, artifactVersion: movement.artifactVersion, label: movement.title })} className="mt-3 text-sm font-semibold text-indigo-700 hover:underline">Change this movement</button>{targetedFeedbackFor("spine", movement.id)}</>}</article>; })}</div>
          {draft.spineRevisionPreview ? <div className="mt-4 rounded-xl border border-indigo-300 bg-indigo-50 p-4 text-sm text-indigo-950 dark:bg-indigo-950/30 dark:text-indigo-100"><p className="font-semibold">Before Levi changes the spine</p><p className="mt-1 leading-6">{draft.spineRevisionPreview.explanation}</p><div className="mt-3 grid gap-2 sm:grid-cols-3"><ImpactList label="Directly changes" ids={draft.spineRevisionPreview.directlyChangedMovementIds} spine={draft.spine} /><ImpactList label="Consequences update" ids={draft.spineRevisionPreview.downstreamMovementIds} spine={draft.spine} /><ImpactList label="Protected" ids={draft.spineRevisionPreview.preservedMovementIds} spine={draft.spine} /></div><button type="button" onClick={() => void sendAction({ kind: "apply_spine_revision" })} className={`${buttonBase} mt-4 bg-indigo-600 text-white`}>Apply changes</button></div> : null}
          <button type="button" disabled={mutating || isBusy || Boolean(draft.spineRevisionPreview)} onClick={() => void sendAction({ kind: "approve_story_spine" })} className={`${buttonBase} mt-5 w-full bg-indigo-600 text-white`}>Approve spine and explore Story beats</button>
        </div> : <div className="flex min-h-[300px] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-indigo-600" /></div>}
      </>}
    </div>

    {draft ? <footer className="border-t border-border bg-background p-3">
      {messages.length ? <div className="mx-auto mb-2 max-w-4xl"><button type="button" onClick={() => setTranscriptOpen((value) => !value)} className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><MessageCircle className="h-3.5 w-3.5" />{transcriptOpen ? "Hide" : "Show"} Levi conversation ({messages.length})</button>{transcriptOpen ? <div className="mt-2 max-h-36 space-y-2 overflow-y-auto rounded-lg bg-muted/50 p-3">{messages.slice(-12).map((message) => <p key={message.id} className="text-xs leading-5"><span className="font-semibold">{message.role === "writer" ? "You" : "Levi"}:</span> {message.content}</p>)}</div> : null}</div> : null}
      <div className="mx-auto max-w-4xl"><div className={`mb-2 flex min-h-8 items-center justify-between rounded-md px-3 py-1.5 text-xs ${composerTarget ? "bg-indigo-50 text-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-100" : "bg-muted/60 text-muted-foreground"}`}><span className="font-medium">{composerTarget ? `Your feedback applies to: ${composerTarget.label}` : "Discussing the whole story"}</span>{composerTarget ? <button type="button" onClick={() => setComposerTarget(null)} className="min-h-8 font-semibold">Discuss whole story</button> : null}</div><div className="flex items-end gap-2"><textarea ref={composerRef} value={composer} onChange={(event) => setComposer(event.target.value)} rows={2} aria-label={composerTarget ? `Message Levi about ${composerTarget.label}` : "Message Levi about the whole story"} placeholder={draft.status === "spine_ready" ? composerTarget ? "Tell Levi how this movement should change…" : "Tell Levi how the whole spine should change…" : hasEpisodes ? "Tell Levi what should change in the episode plan…" : hasArcs ? "Tell Levi how the major arcs should change…" : composerTarget ? "Describe the different Story beat take you want…" : "Ask for more Story beats or discuss the whole story…"} className="min-h-12 flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500" /><button type="button" disabled={!composer.trim() || mutating || isBusy} onClick={() => void sendComposer()} className={`${buttonBase} min-w-20 bg-indigo-600 text-white`}>Send</button></div></div>
      {error ? <p role="alert" className="mx-auto mt-2 max-w-4xl text-sm text-red-600">{error}</p> : null}
    </footer> : null}
  </section>;
}

function beatMovementIds(beat?: SeasonStoryIdea): string[] {
  if (!beat?.spineJourney) return [];
  return [...new Set([
    ...beat.spineJourney.introducedMovementIds,
    ...beat.spineJourney.developedMovementIds,
    ...beat.spineJourney.turnMovementIds,
    ...beat.spineJourney.payoffMovementIds,
    ...beat.spineJourney.aftermathMovementIds,
  ])];
}

function SpineMap({ spine, activeBeat }: { spine: SeasonSpineMovement[]; activeBeat?: SeasonStoryIdea }) {
  const touched = new Set(beatMovementIds(activeBeat));
  return <section aria-label="Story spine" className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-baseline justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Story spine</p><h3 className="mt-1 font-semibold">The five movements stay visible</h3></div><p className="text-xs text-muted-foreground">{activeBeat ? `Showing the path of “${activeBeat.title}”` : "Select a Story beat to see where it travels"}</p></div><ol className="mt-4 grid gap-2 sm:grid-cols-5">{spine.map((movement) => { const active = touched.has(movement.id); return <li key={movement.id} className={`rounded-lg border p-3 transition-colors ${active ? "border-indigo-500 bg-indigo-100 text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100" : "border-border bg-background text-muted-foreground"}`}><p className="text-[10px] font-semibold uppercase tracking-wide">Movement {movement.order}</p><p className="mt-1 text-xs font-semibold leading-5">{movement.title}</p>{active ? <p className="mt-2 text-[10px] font-semibold uppercase text-indigo-700 dark:text-indigo-300">This beat appears here</p> : null}</li>; })}</ol></section>;
}

function BeatMap({ spine, beats }: { spine: SeasonSpineMovement[]; beats: SeasonStoryIdea[] }) {
  const labelFor = (beat: SeasonStoryIdea, movementId: string) => {
    const journey = beat.spineJourney;
    if (!journey) return "—";
    const labels = [
      journey.introducedMovementIds.includes(movementId) ? "Introduced" : "",
      journey.developedMovementIds.includes(movementId) ? "Develops" : "",
      journey.turnMovementIds.includes(movementId) ? "Turns" : "",
      journey.payoffMovementIds.includes(movementId) ? "Pays off" : "",
      journey.aftermathMovementIds.includes(movementId) ? "Aftermath" : "",
    ].filter(Boolean);
    return labels.join(" · ") || "—";
  };
  return <section className="mt-5 rounded-xl border border-indigo-300 bg-indigo-50/50 p-4 dark:bg-indigo-950/20" aria-label="Story Beat Map"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">Interim review</p><h3 className="mt-1 font-semibold">Story Beat Map</h3><p className="mt-1 text-sm text-muted-foreground">Check how every selected beat enters, develops, turns, and pays off before Levi enriches the spine.</p></div><div className="mt-4 space-y-3">{beats.map((beat) => <article key={`${beat.id}-map`} className="rounded-lg border border-border bg-background p-3"><p className="text-sm font-semibold">{beat.title}</p><div className="mt-2 grid gap-2 sm:grid-cols-5">{spine.map((movement) => <div key={`${beat.id}-${movement.id}`} className="rounded-md bg-muted/60 p-2"><p className="text-[10px] font-semibold uppercase text-muted-foreground">{movement.order}. {movement.title}</p><p className="mt-1 text-xs font-medium">{labelFor(beat, movement.id)}</p></div>)}</div></article>)}</div></section>;
}

function ImpactList({ label, ids, spine }: { label: string; ids: string[]; spine: SeasonSpineMovement[] }) {
  const titles = ids.map((id) => spine.find((movement) => movement.id === id)?.title ?? id);
  return <div className="rounded-lg bg-background/80 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 leading-5">{titles.length ? titles.join(", ") : "None"}</p></div>;
}

function InlineFeedbackEditor({ label, artifactType, value, busy, onChange, onCancel, onSubmit }: { label: string; artifactType: ComposerTarget["artifactType"]; value: string; busy: boolean; onChange: (value: string) => void; onCancel: () => void; onSubmit: () => void }) {
  const id = `feedback-${artifactType}-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  const actionLabel = artifactType === "idea" ? "Generate another take" : artifactType === "spine" ? "Ask Levi for a revised movement" : "Save feedback and review rewrite";
  return <div className="mt-3 rounded-lg border border-red-300 bg-red-50/70 p-3 text-red-950 dark:border-red-900 dark:bg-red-950/20 dark:text-red-100"><div className="flex items-start justify-between gap-3"><div><label htmlFor={id} className="text-sm font-semibold">What should change in {label}?</label><p className="mt-1 text-xs opacity-80">This feedback stays attached to this item. Nothing else changes until you approve the next step.</p></div><button type="button" onClick={onCancel} aria-label={`Cancel feedback for ${label}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-950"><X className="h-4 w-4" aria-hidden="true" /></button></div><textarea id={id} autoFocus value={value} onChange={(event) => onChange(event.target.value)} rows={3} placeholder="Explain what is wrong and what the episode or beat should do instead…" className="mt-2 w-full rounded-lg border border-red-300 bg-background px-3 py-2 text-sm leading-6 text-foreground outline-none focus:ring-2 focus:ring-red-500" /><div className="mt-2 flex justify-end"><button type="button" disabled={busy || !value.trim()} onClick={onSubmit} className={`${buttonBase} bg-red-700 text-white hover:bg-red-600`}>{actionLabel}</button></div></div>;
}

function MovementEditor({ movement, busy, onChange, onCancel, onSave }: { movement: SeasonSpineMovement; busy: boolean; onChange: (movement: SeasonSpineMovement) => void; onCancel: () => void; onSave: () => void }) {
  const field = (key: "title" | "dramaticPurpose" | "whatChanges" | "dramaticQuestion" | "irreversibleTurn", value: string) => onChange({ ...movement, [key]: value });
  const complete = [movement.title, movement.dramaticPurpose, movement.whatChanges, movement.dramaticQuestion, movement.irreversibleTurn].every((value) => value.trim());
  return <div className="mt-3 rounded-lg border border-indigo-300 bg-indigo-50/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/20"><p className="text-sm font-semibold">Edit story-grounded movement</p><p className="mt-1 text-xs text-muted-foreground">Episodes {movement.approximateStartEpisode}-{movement.approximateEndEpisode} remain immutable. These fields control how Levi carries their meaning forward.</p><label className="mt-3 block text-xs font-semibold" htmlFor={`movement-${movement.id}-title`}>Title</label><input id={`movement-${movement.id}-title`} value={movement.title} onChange={(event) => field("title", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm" /><label className="mt-3 block text-xs font-semibold" htmlFor={`movement-${movement.id}-purpose`}>Purpose</label><textarea id={`movement-${movement.id}-purpose`} value={movement.dramaticPurpose} onChange={(event) => field("dramaticPurpose", event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6" /><label className="mt-3 block text-xs font-semibold" htmlFor={`movement-${movement.id}-change`}>What changes</label><textarea id={`movement-${movement.id}-change`} value={movement.whatChanges} onChange={(event) => field("whatChanges", event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6" /><label className="mt-3 block text-xs font-semibold" htmlFor={`movement-${movement.id}-question`}>Central question</label><textarea id={`movement-${movement.id}-question`} value={movement.dramaticQuestion} onChange={(event) => field("dramaticQuestion", event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6" /><label className="mt-3 block text-xs font-semibold" htmlFor={`movement-${movement.id}-turn`}>Irreversible turn</label><textarea id={`movement-${movement.id}-turn`} value={movement.irreversibleTurn} onChange={(event) => field("irreversibleTurn", event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6" /><div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={onCancel} className={`${buttonBase} border border-border bg-background`}>Cancel</button><button type="button" disabled={busy || !complete} onClick={onSave} className={`${buttonBase} bg-indigo-600 text-white`}>Save movement details</button></div></div>;
}

function Rating({ rating = "neutral", upDisabled = false, onRate }: { rating?: SeasonPlanRating; upDisabled?: boolean; onRate: (rating: SeasonPlanRating) => void }) {
  return <div className="flex shrink-0 gap-1" aria-label="Rate this generated item"><button type="button" aria-label={upDisabled ? "Works, unavailable because seven Story beats are already selected" : "Works"} title={upDisabled ? "Remove a selected Story beat before adding another." : undefined} aria-pressed={rating === "up"} disabled={upDisabled} onClick={() => onRate(rating === "up" ? "neutral" : "up")} className={`flex h-11 w-11 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40 ${rating === "up" ? "border-emerald-400 bg-emerald-100 text-emerald-800" : "border-border bg-background text-muted-foreground"}`}><ThumbsUp className="h-4 w-4" /></button><button type="button" aria-label="Does not work" aria-pressed={rating === "down"} onClick={() => onRate(rating === "down" ? "neutral" : "down")} className={`flex h-11 w-11 items-center justify-center rounded-lg border ${rating === "down" ? "border-red-400 bg-red-100 text-red-800" : "border-border bg-background text-muted-foreground"}`}><ThumbsDown className="h-4 w-4" /></button></div>;
}

function SessionRating({ rating, onRate }: { rating?: SeasonPlanRating; onRate: (rating: SeasonPlanRating) => void }) {
  return <div className="mt-5 flex items-center justify-between rounded-xl border border-border bg-card p-4"><div><p className="text-sm font-semibold">How did the full flow work?</p><p className="text-xs text-muted-foreground">Your rating is included in the test-session JSON.</p></div><Rating rating={rating} onRate={onRate} /></div>;
}
