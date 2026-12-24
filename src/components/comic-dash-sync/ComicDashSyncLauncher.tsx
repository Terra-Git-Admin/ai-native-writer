"use client";

import { ArrowLeft, ArrowRight, Check, Link2, MessageSquareText, RefreshCw, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { parseComicDashSyncLink } from "@/lib/comic-dash-sync/link";

type DialogueLine = { contentType?: string; speaker: string; text: string; display: string; order: number; delivery?: { parenthetical: string; tag: string } | null };
type DialogueChange = {
  kind: "add" | "remove" | "edit" | "move";
  current: DialogueLine | null;
  incoming: DialogueLine | null;
  insertBeforeNodeIndex: number | null;
  detection?: { origin: string; mapping: string; reason: string; confidence: "high" | "medium" | "low" };
};
type Node = { text?: string; content?: Node[] };
type Delta = {
  id: string;
  category: "predefined_episode" | "character" | "location";
  fieldPath: string;
  deltaKind: "add" | "update" | "delete" | "conflict" | "noop";
  decision: "pending" | "approved" | "rejected";
  comicDash: { episodeNumber?: number; title?: string } | null;
  currentWriter: DialogueLine | Node[] | null;
  proposedWriter: DialogueChange | Node[] | null;
  writerLocallyDiverged?: boolean;
  writerLocalDivergedAt?: string | null;
};
type Review = { session: { id: string; status: string; revision: number }; deltas: Delta[] };

function nodeLines(nodes: Node[] | null): string[] {
  if (!nodes) return [];
  const text = (node: Node): string => node.text ?? node.content?.map(text).join("") ?? "";
  return nodes.map(text).filter((value) => value.trim());
}

function categoryLabel(delta: Delta) {
  if (delta.category === "predefined_episode") return delta.comicDash?.episodeNumber ? `Episode ${delta.comicDash.episodeNumber}` : "Predefined episode";
  return delta.category === "character" ? "Character" : "Location";
}

function changeLabel(delta: Delta) {
  if (delta.fieldPath.startsWith("annotation:")) {
    const change = delta.proposedWriter as DialogueChange;
    const marker = change.incoming?.text ?? change.current?.text ?? "";
    const label = /^\(Drama:/i.test(marker) ? "Drama" : /^\(Intention:/i.test(marker) ? "Intention" : "Annotation";
    return change.kind === "add" ? `${label} added` : change.kind === "remove" ? `${label} removed` : change.kind === "move" ? `${label} moved` : `${label} meaning changed`;
  }
  if (delta.fieldPath.startsWith("dialogue:")) {
    const change = delta.proposedWriter as DialogueChange;
    return change.kind === "add" ? "Dialogue added" : change.kind === "remove" ? "Dialogue removed" : change.kind === "move" ? "Dialogue moved" : "Dialogue edited";
  }
  if (delta.fieldPath.startsWith("sequence:")) return delta.deltaKind === "add" ? "Sequence added" : delta.deltaKind === "delete" ? "Sequence removed" : "Sequence edited";
  if (delta.fieldPath.startsWith("beat:")) return delta.deltaKind === "add" ? "Beat added" : delta.deltaKind === "delete" ? "Beat removed" : "Beat edited";
  return delta.deltaKind === "add" ? "Added" : delta.deltaKind === "delete" ? "Removed" : delta.deltaKind === "conflict" ? "Needs careful review" : "Edited";
}

export default function ComicDashSyncLauncher({ documentId }: { documentId: string }) {
  const featureEnabled = process.env.NEXT_PUBLIC_COMIC_DASH_REVERSE_SYNC_ENABLED === "true" || process.env.NODE_ENV !== "production";
  const searchParams = useSearchParams();
  const linkInput = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const isDevelopment = process.env.NODE_ENV !== "production";

  const loadReview = useCallback(async (sessionId: string, resetIndex = true) => {
    const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/${sessionId}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "The sync review could not be loaded.");
    setReview(body); if (resetIndex) setIndex(0); setOpen(true);
  }, [documentId]);

  useEffect(() => {
    const sessionId = searchParams.get("comicDashSync");
    if (!sessionId) return;
    const timer = window.setTimeout(() => {
      loadReview(sessionId).catch((cause) => setMessage(cause instanceof Error ? cause.message : "The sync review could not be loaded."));
      window.history.replaceState(null, "", `/doc/${documentId}`);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [documentId, loadReview, searchParams]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setOpen(false);
      if (event.key !== "Tab") return;
      const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href]') ?? [])];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => { window.removeEventListener("keydown", onKeyDown); document.body.style.overflow = previousOverflow; };
  }, [busy, open]);

  useEffect(() => {
    if (!open || review) return;
    const timer = window.setTimeout(() => linkInput.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, review]);

  const actionable = useMemo(() => review?.deltas.filter((delta) => delta.deltaKind !== "noop") ?? [], [review]);
  const current = actionable[index];
  const pending = actionable.filter((delta) => delta.decision === "pending").length;
  const approved = actionable.filter((delta) => delta.decision === "approved").length;
  const rejected = actionable.filter((delta) => delta.decision === "rejected").length;
  const writingChange = current && /^(dialogue|beat|sequence|annotation):/.test(current.fieldPath) ? current.proposedWriter as DialogueChange : null;
  const defaultDraft = writingChange?.incoming?.text ?? (Array.isArray(current?.proposedWriter) ? nodeLines(current.proposedWriter).join("\n") : "");
  const draft = current ? drafts[current.id] ?? defaultDraft : "";

  function close() {
    if (busy) return;
    setOpen(false); setReview(null); setMessage(""); setLink("");
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }

  async function loadPastedLink() {
    setMessage("");
    let comicDashSyncId: string;
    let code: string;
    try {
      ({ syncId: comicDashSyncId, code } = parseComicDashSyncLink(link, documentId));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Paste the complete Comic Dash sync link.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/redeem`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comicDashSyncId, code }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The Comic Dash link could not be loaded.");
      await loadReview(body.sessionId);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "The Comic Dash link could not be loaded."); }
    finally { setBusy(false); }
  }

  async function openLatest() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not check existing sync reviews.");
      if (!body.session) throw new Error("No Comic Dash review has reached Writer yet. Paste a new sync link above.");
      await loadReview(body.session.id);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not open the latest review."); }
    finally { setBusy(false); }
  }

  async function createSample() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/dev-fixture`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not create the local sample review.");
      await loadReview(body.sessionId);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not create the local sample review."); }
    finally { setBusy(false); }
  }

  async function decide(decision: "approved" | "rejected") {
    if (!review || !current) return;
    const destructive = current.deltaKind === "delete" && !/^(dialogue|beat|sequence|annotation):/.test(current.fieldPath);
    if (decision === "approved" && current.deltaKind === "conflict") {
      setMessage("This change cannot be approved safely. Relink the Writer story in Comic Dash and create a new sync.");
      return;
    }
    const confirmedDelete = decision === "approved" && destructive
      ? window.confirm("Remove this complete section from Writer? This change will be preserved in version history.")
      : false;
    if (decision === "approved" && destructive && !confirmedDelete) return;
    setBusy(true); setMessage("");
    let editedWriterJson: unknown = null;
    if (decision === "approved" && writingChange?.incoming) {
      editedWriterJson = { ...writingChange, incoming: { ...writingChange.incoming, text: draft, display: `${writingChange.incoming.speaker ? `${writingChange.incoming.speaker}: ` : ""}${draft}` } };
    } else if (decision === "approved" && Array.isArray(current.proposedWriter)) editedWriterJson = current.proposedWriter;
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/${review.session.id}/deltas/${current.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedSessionRevision: review.session.revision, decision, editedWriterJson, deleteConfirmed: destructive && confirmedDelete }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The decision could not be saved.");
      await loadReview(review.session.id, false);
      setIndex((value) => Math.min(value + 1, Math.max(actionable.length - 1, 0)));
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "The decision could not be saved."); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (!review) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/${review.session.id}/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedSessionRevision: review.session.revision }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The approved changes could not be applied.");
      await loadReview(review.session.id, false);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "The approved changes could not be applied."); }
    finally { setBusy(false); }
  }

  async function undo() {
    if (!review) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/documents/${documentId}/comic-dash-sync/${review.session.id}/undo`, { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "WRITER_CHANGED_AFTER_SYNC" ? "Writer changed after this sync. Use version history to restore an earlier tab safely." : body.error || "The sync could not be undone.");
      await loadReview(review.session.id, false);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "The sync could not be undone."); }
    finally { setBusy(false); }
  }

  if (!featureEnabled) return null;
  return <>
    <button ref={triggerRef} type="button" onClick={() => { setOpen(true); setReview(null); }} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
      <RefreshCw className="h-4 w-4" aria-hidden="true" /> Sync
    </button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-6" role="dialog" aria-modal="true" aria-labelledby="comic-dash-sync-title">
      <div ref={dialogRef} className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700 dark:text-amber-300">Comic Dash → Writer</p><h2 id="comic-dash-sync-title" className="mt-1 text-xl font-semibold">{review ? "Review content changes" : "Load changes from Comic Dash"}</h2></div>
          <button type="button" onClick={close} aria-label="Close Comic Dash sync" className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"><X className="h-5 w-5" aria-hidden="true" /></button>
        </header>

        {!review ? <div className="overflow-y-auto px-5 py-6 sm:px-6"><div className="mx-auto max-w-2xl">
          <label htmlFor="comic-dash-sync-link" className="text-sm font-semibold">Comic Dash sync link</label><p id="comic-dash-sync-help" className="mt-1 text-sm leading-6 text-muted-foreground">Generate <strong className="text-foreground">Sync to Writer</strong> in Comic Dash, then paste the link here.</p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row"><div className="relative flex-1"><Link2 className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" /><input ref={linkInput} id="comic-dash-sync-link" aria-describedby="comic-dash-sync-help comic-dash-sync-error" value={link} onChange={(event) => setLink(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadPastedLink(); }} placeholder="Paste the complete sync link" className="min-h-11 w-full rounded-lg border border-input bg-background pl-10 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500" /></div><button type="button" disabled={busy || !link.trim()} onClick={loadPastedLink} className="min-h-11 cursor-pointer rounded-lg bg-foreground px-5 text-sm font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45">{busy ? "Loading…" : "Load changes"}</button></div>
          {message && <p id="comic-dash-sync-error" role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">{message}</p>}
          <div className="mt-8 border-t border-border pt-5"><div className="flex flex-wrap gap-3"><button type="button" disabled={busy} onClick={openLatest} className="min-h-11 cursor-pointer rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50">Resume unfinished review</button>{isDevelopment && <button type="button" disabled={busy} onClick={createSample} className="min-h-11 cursor-pointer rounded-lg border border-amber-300 bg-amber-50 px-4 text-sm font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">Load local sample</button>}</div></div>
        </div></div> : review.session.status === "applied" ? <div className="flex flex-1 items-center justify-center p-8"><div className="max-w-md text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"><Check className="h-6 w-6" aria-hidden="true" /></span><h3 className="mt-4 text-xl font-semibold">Approved changes applied</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">Writer was updated only with the content you approved. Rejected content was left unchanged.</p>{message && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100">{message}</p>}<div className="mt-6 flex flex-wrap justify-center gap-3"><button type="button" disabled={busy} onClick={undo} className="min-h-11 cursor-pointer rounded-lg border border-border px-5 text-sm font-semibold hover:bg-muted disabled:opacity-40">{busy ? "Undoing…" : "Undo this sync"}</button><button type="button" onClick={() => window.location.assign(`/doc/${documentId}`)} className="min-h-11 cursor-pointer rounded-lg bg-foreground px-5 text-sm font-semibold text-background">Reload document</button></div></div></div> : review.session.status === "undone" ? <div className="flex flex-1 items-center justify-center p-8"><div className="max-w-md text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-foreground"><RefreshCw className="h-6 w-6" aria-hidden="true" /></span><h3 className="mt-4 text-xl font-semibold">Sync changes undone</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">Writer restored every affected tab to its pre-sync version.</p><button type="button" onClick={() => window.location.assign(`/doc/${documentId}`)} className="mt-6 min-h-11 cursor-pointer rounded-lg bg-foreground px-5 text-sm font-semibold text-background">Reload document</button></div></div> : <>
          <div className="grid grid-cols-3 border-b border-border text-center text-xs font-semibold sm:text-sm"><div className="px-2 py-3 text-amber-800 dark:text-amber-200">{pending} pending</div><div className="border-x border-border px-2 py-3 text-emerald-800 dark:text-emerald-200">{approved} approved</div><div className="px-2 py-3 text-muted-foreground">{rejected} rejected</div></div>
          {current ? <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-5 sm:px-6"><div className="flex flex-wrap items-start justify-between gap-3"><div><span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{categoryLabel(current)}</span><h3 className="mt-3 flex items-center gap-2 text-lg font-semibold"><MessageSquareText className="h-5 w-5" aria-hidden="true" />{changeLabel(current)}</h3></div><p className="text-sm tabular-nums text-muted-foreground">Change {index + 1} of {actionable.length}</p></div>
            {current.writerLocallyDiverged && <div role="status" aria-live="polite" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100"><p className="font-semibold">Writer changed after this episode was handed to Comic Dash</p><p className="mt-1 leading-6">Comic Dash remains authoritative for this incoming delta. Writer will preserve the current local version in version history before Apply, so copy any local wording you want to retain before approving the Dash change.</p></div>}
            {writingChange ? <div className="mt-5 grid gap-4 md:grid-cols-2"><section className="rounded-xl border border-border bg-muted/35 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current in Writer</p>{writingChange.current ? <div className="mt-3"><p className="text-sm font-semibold">{writingChange.current.speaker || (current.fieldPath.startsWith("dialogue:") ? "Dialogue" : current.fieldPath.startsWith("annotation:") ? "Story annotation" : "Beat")}</p><p className={`mt-2 whitespace-pre-wrap text-base leading-7 ${writingChange.kind === "remove" || writingChange.kind === "edit" ? "line-through decoration-red-500 decoration-2" : ""}`}>{writingChange.current.text}</p></div> : <p className="mt-3 text-sm text-muted-foreground">Not present</p>}</section><section className="rounded-xl border border-border bg-background p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">From Comic Dash</p>{writingChange.incoming ? <div className="mt-3"><p className="text-sm font-semibold">{writingChange.incoming.speaker || (current.fieldPath.startsWith("dialogue:") ? "Dialogue" : current.fieldPath.startsWith("annotation:") ? "Story annotation" : "Beat")}</p><label htmlFor={`content-draft-${current.id}`} className="sr-only">Incoming content</label><textarea id={`content-draft-${current.id}`} value={draft} onChange={(event) => setDrafts((values) => ({ ...values, [current.id]: event.target.value }))} className="mt-2 min-h-28 w-full resize-y rounded-lg border border-input bg-background p-3 text-base leading-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500" /></div> : <p className="mt-3 text-sm font-medium text-red-700 dark:text-red-300">Removed in Comic Dash</p>}</section></div> : <div className="mt-5 grid gap-4 md:grid-cols-2"><section className="rounded-xl border border-border bg-muted/35 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Current in Writer</p><p className="mt-3 whitespace-pre-wrap text-sm leading-6">{Array.isArray(current.currentWriter) ? nodeLines(current.currentWriter).join("\n") : "Not present"}</p></section><section className="rounded-xl border border-border bg-background p-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">From Comic Dash</p><p className="mt-3 whitespace-pre-wrap text-sm leading-6">{Array.isArray(current.proposedWriter) ? nodeLines(current.proposedWriter).join("\n") : "Removed"}</p></section></div>}
            {message && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100">{message}</p>}</div> : <div className="flex flex-1 items-center justify-center p-8 text-center"><div><h3 className="font-semibold">No content changes found</h3><p className="mt-2 text-sm text-muted-foreground">The portals differ in formatting, but their reviewable content is already aligned.</p></div></div>}
          <footer className="flex flex-col gap-3 border-t border-border bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"><div className="flex gap-2"><button type="button" disabled={index === 0 || busy} onClick={() => setIndex((value) => value - 1)} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Previous</button><button type="button" disabled={index >= actionable.length - 1 || busy} onClick={() => setIndex((value) => value + 1)} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40">Next<ArrowRight className="h-4 w-4" aria-hidden="true" /></button></div><div className="flex flex-wrap gap-2 sm:justify-end"><button type="button" disabled={!current || busy} onClick={() => decide("rejected")} className="min-h-11 cursor-pointer rounded-lg border border-border px-5 text-sm font-semibold hover:bg-muted disabled:opacity-40">Reject</button><button type="button" disabled={!current || busy} onClick={() => decide("approved")} className="min-h-11 cursor-pointer rounded-lg bg-foreground px-5 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-40">Approve</button><button type="button" disabled={pending > 0 || busy} onClick={apply} className="min-h-11 cursor-pointer rounded-lg bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-40">Apply {approved} approved</button></div></footer>
        </>}
      </div>
    </div>}
  </>;
}
