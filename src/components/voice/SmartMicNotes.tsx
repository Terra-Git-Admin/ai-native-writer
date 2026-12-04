"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, LoaderCircle, Mic, Pause, Sparkles, Square, Trash2, X } from "lucide-react";
import { appendTiptapDocument } from "@/lib/ad-lab";
import { taggedToTiptapJson } from "@/lib/ai/tagged-tiptap";

type VoiceContext = "story_context" | "plots" | "predefined";
type CapturePhase = "idle" | "choosing" | "recording" | "recorded" | "review";
type ProcessingState = "idle" | "uploading" | "transcribing" | "ready" | "failed";
type AnalysisState = "idle" | "analyzing" | "ready" | "failed";
type ApplyState = "idle" | "applying" | "done" | "failed";
type TranscriptSegment = { startMs?: number; endMs?: number; start_ms?: number; end_ms?: number; text: string };
type AnalysisTarget = { targetRef: string; kind: string; label: string; baselineHash: string };
type AnalysisChange = {
  disposition: "ready" | "needs_target";
  targetRef: string | null;
  operation: "append" | "replace";
  title: string;
  proposedTaggedText: string;
  rationale: string;
  evidenceSegmentIds: string[];
};
type TranscriptAnalysis = {
  summary: string;
  changes: AnalysisChange[];
  ambiguities: Array<{ question: string; whyItMatters: string }>;
  outOfContext: Array<{ statement: string; suggestedContext: VoiceContext }>;
};

function contentHash(value: string | null | undefined) {
  if (!value) return "0";
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

const CONTEXTS: Array<{ id: VoiceContext; label: string; help: string; available: boolean }> = [
  { id: "story_context", label: "Story Summary", help: "Sort story notes into Original Research, Characters, and Locations", available: true },
  { id: "plots", label: "Plots", help: "Work in progress", available: false },
  { id: "predefined", label: "Predefined", help: "Work in progress", available: false },
];

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function SmartMicNotes({
  documentId,
  activeTabId,
  activeTabType,
  activeTabTitle,
}: {
  documentId: string;
  activeTabId?: string;
  activeTabType?: string;
  activeTabTitle?: string;
}) {
  const [phase, setPhase] = useState<CapturePhase>("idle");
  const [context, setContext] = useState<VoiceContext>("story_context");
  const [seconds, setSeconds] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [transcript, setTranscript] = useState("");
  const [selectionHint, setSelectionHint] = useState("");
  const [processing, setProcessing] = useState<ProcessingState>("idle");
  const [transcriptSegments, setTranscriptSegments] = useState<TranscriptSegment[]>([]);
  const [analysisState, setAnalysisState] = useState<AnalysisState>("idle");
  const [analysis, setAnalysis] = useState<TranscriptAnalysis | null>(null);
  const [analysisTargets, setAnalysisTargets] = useState<AnalysisTarget[]>([]);
  const [appliedChanges, setAppliedChanges] = useState<Set<string>>(new Set());
  const [applyState, setApplyState] = useState<ApplyState>("idle");
  const [savedTakeId, setSavedTakeId] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const selectedContext = useMemo(
    () => CONTEXTS.find((item) => item.id === context) ?? CONTEXTS[0],
    [context]
  );
  const readyChanges = useMemo(
    () => (analysis?.changes ?? []).filter((change) =>
      change.disposition === "ready"
      && change.operation === "append"
      && !!change.targetRef
      && !!change.proposedTaggedText.trim()
      && analysisTargets.some((target) => target.targetRef === change.targetRef)
    ),
    [analysis, analysisTargets]
  );
  const groupedChanges = useMemo(
    () => analysisTargets.flatMap((target) => {
      const changes = (analysis?.changes ?? []).filter((change) => change.targetRef === target.targetRef);
      return changes.length > 0 ? [{ target, changes }] : [];
    }),
    [analysis, analysisTargets]
  );
  const unresolvedChanges = useMemo(
    () => (analysis?.changes ?? []).filter((change) => !change.targetRef),
    [analysis]
  );
  const readyTargetCount = useMemo(
    () => new Set(readyChanges.map((change) => change.targetRef)).size,
    [readyChanges]
  );

  useEffect(() => {
    if (phase !== "recording" || paused) return;
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [paused, phase]);

  useEffect(() => () => {
    uploadControllerRef.current?.abort();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioUrlRef.current?.startsWith("blob:")) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  async function submitForTranscription(blob: Blob) {
    const controller = new AbortController();
    uploadControllerRef.current?.abort();
    uploadControllerRef.current = controller;
    setProcessing("uploading");
    setTranscript("");
    setTranscriptSegments([]);
    setAnalysisState("idle");
    setAnalysis(null);
    setAnalysisTargets([]);
    setAppliedChanges(new Set());
    setApplyState("idle");
    setError(null);

    try {
      const extension = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      const form = new FormData();
      form.set("audio", blob, `writer-note.${extension}`);
      form.set("context", context);
      const upload = await fetch(`/api/documents/${encodeURIComponent(documentId)}/voice-intakes`, {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const uploaded = await upload.json();
      if (!upload.ok || !uploaded.takeId) {
        throw new Error(uploaded.error || "The recording could not be uploaded.");
      }
      setSavedTakeId(String(uploaded.takeId));

      setProcessing("transcribing");
      for (let attempt = 0; attempt < 120; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 3000));
        const query = new URLSearchParams({ context, takeId: uploaded.takeId });
        const poll = await fetch(
          `/api/documents/${encodeURIComponent(documentId)}/voice-intakes?${query}`,
          { cache: "no-store", signal: controller.signal }
        );
        const result = await poll.json();
        if (!poll.ok) throw new Error(result.error || "Transcription status could not be checked.");
        if (result.status === "failed") throw new Error(result.error || "Whisper could not transcribe this recording.");
        if (result.status === "ready") {
          const readyTranscript = String(result.transcript ?? "").trim();
          const readySegments = Array.isArray(result.transcriptSegments) ? result.transcriptSegments : [];
          if (!readyTranscript) throw new Error("No speech was detected in the recording.");
          setTranscript(readyTranscript);
          setTranscriptSegments(readySegments);
          setProcessing("ready");
          uploadControllerRef.current = null;
          void analyzeTranscript(readyTranscript, readySegments);
          return;
        }
      }
      throw new Error("Transcription is taking longer than expected. Your recording is preserved on staging.");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setProcessing("failed");
      setError(cause instanceof Error ? cause.message : "Transcription failed.");
      uploadControllerRef.current = null;
    }
  }

  async function analyzeTranscript(
    sourceTranscript = transcript,
    sourceSegments = transcriptSegments
  ) {
    if (!sourceTranscript.trim()) return;
    setAnalysisState("analyzing");
    setAnalysis(null);
    setAnalysisTargets([]);
    setAppliedChanges(new Set());
    setApplyState("idle");
    setError(null);
    try {
      const response = await fetch(
        `/api/documents/${encodeURIComponent(documentId)}/voice-intakes/analyze`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            context,
            transcript: sourceTranscript,
            transcriptSegments: sourceSegments,
            selectionHint,
            activeTab: activeTabId
              ? { id: activeTabId, type: activeTabType ?? "", title: activeTabTitle ?? "" }
              : null,
          }),
        }
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Smart Mic could not organize these notes.");
      setAnalysis(payload.analysis as TranscriptAnalysis);
      setAnalysisTargets(Array.isArray(payload.targets) ? payload.targets : []);
      setAnalysisState("ready");
    } catch (cause) {
      setAnalysisState("failed");
      setError(cause instanceof Error ? cause.message : "Smart Mic categorization failed.");
    }
  }

  async function resumeLatestTake() {
    setError(null);
    setProcessing("transcribing");
    try {
      const query = new URLSearchParams({ context });
      const response = await fetch(
        `/api/documents/${encodeURIComponent(documentId)}/voice-intakes?${query}`,
        { cache: "no-store" }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The latest recording could not be loaded.");
      if (!result.takeId) throw new Error(`No saved ${selectedContext.label} recording was found.`);
      if (result.status === "failed") throw new Error(result.error || "The latest recording failed to transcribe.");
      if (result.status !== "ready" || !String(result.transcript ?? "").trim()) {
        throw new Error("The latest recording is still being transcribed. Try again shortly.");
      }
      setTranscript(String(result.transcript));
      setSavedTakeId(String(result.takeId));
      const savedAudioUrl = `/api/documents/${encodeURIComponent(documentId)}/voice-intakes?${new URLSearchParams({
        context,
        takeId: String(result.takeId),
        audio: "1",
      })}`;
      setAudioUrl((current) => {
        if (current?.startsWith("blob:")) URL.revokeObjectURL(current);
        audioUrlRef.current = savedAudioUrl;
        return savedAudioUrl;
      });
      const restoredSegments = Array.isArray(result.transcriptSegments) ? result.transcriptSegments : [];
      setTranscriptSegments(restoredSegments);
      setAnalysisState("idle");
      setAnalysis(null);
      setAnalysisTargets([]);
      setAppliedChanges(new Set());
      setProcessing("ready");
      setPhase("review");
      void analyzeTranscript(String(result.transcript), restoredSegments);
    } catch (cause) {
      setProcessing("idle");
      setError(cause instanceof Error ? cause.message : "The latest recording could not be loaded.");
    }
  }

  async function applyAllChanges() {
    if (readyChanges.length === 0 || applyState === "applying") return;
    setError(null);
    setApplyState("applying");
    const groups = new Map<string, AnalysisChange[]>();
    for (const change of readyChanges) {
      if (!change.targetRef) continue;
      groups.set(change.targetRef, [...(groups.get(change.targetRef) ?? []), change]);
    }
    const completedKeys = new Set<string>();
    try {
      for (const [targetRef, changes] of groups) {
        const target = analysisTargets.find((item) => item.targetRef === targetRef);
        const tabId = targetRef.startsWith("tab:") ? targetRef.slice(4) : "";
        if (!target || !tabId) throw new Error("Smart Mic returned an invalid Story Summary target.");
        const currentResponse = await fetch(
          `/api/documents/${encodeURIComponent(documentId)}/tabs/${encodeURIComponent(tabId)}/content`,
          { cache: "no-store" }
        );
        const current = await currentResponse.json();
        if (!currentResponse.ok) throw new Error(current.error || `Could not read ${target.label}.`);
        let nextContent = typeof current.content === "string" ? current.content : null;
        for (const change of changes) {
          nextContent = appendTiptapDocument(nextContent, taggedToTiptapJson(change.proposedTaggedText));
        }
        const save = await fetch(
          `/api/documents/${encodeURIComponent(documentId)}/tabs/${encodeURIComponent(tabId)}/content`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: nextContent,
              forceVersion: true,
              versionReason: "voice_context_batch_apply",
            }),
          }
        );
        const savedPayload = await save.json().catch(() => ({}));
        if (!save.ok) throw new Error(savedPayload.error || `Could not update ${target.label}.`);
        for (const change of changes) {
          completedKeys.add(contentHash(`${change.targetRef}\n${change.title}\n${change.proposedTaggedText}`));
        }
        setAnalysisTargets((currentTargets) => currentTargets.map((item) =>
          item.targetRef === targetRef ? { ...item, baselineHash: contentHash(nextContent) } : item
        ));
      }
      setAppliedChanges((currentSet) => new Set([...currentSet, ...completedKeys]));
      setApplyState("done");
    } catch (cause) {
      if (completedKeys.size > 0) {
        setAppliedChanges((currentSet) => new Set([...currentSet, ...completedKeys]));
      }
      setApplyState("failed");
      setError(cause instanceof Error ? cause.message : "The proposed update could not be applied.");
    }
  }

  function openAppliedTab(targetRef?: string | null) {
    if (!targetRef?.startsWith("tab:")) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", targetRef.slice(4));
    window.location.assign(url.toString());
  }

  function openContextPicker() {
    const selected = window.getSelection()?.toString().trim() ?? "";
    setContext("story_context");
    setSelectionHint(selected.slice(0, 180));
    setError(null);
    setProcessing("idle");
    setTranscriptSegments([]);
    setAnalysisState("idle");
    setAnalysis(null);
    setAnalysisTargets([]);
    setAppliedChanges(new Set());
    setApplyState("idle");
    setPhase("choosing");
  }

  async function startRecording() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser does not support microphone recording. Try current Chrome or Edge.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      const candidates = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const nextUrl = URL.createObjectURL(blob);
        setAudioUrl((current) => {
          if (current?.startsWith("blob:")) URL.revokeObjectURL(current);
          audioUrlRef.current = nextUrl;
          return nextUrl;
        });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setPaused(false);
        setPhase("review");
        void submitForTranscription(blob);
      };
      streamRef.current = stream;
      recorderRef.current = recorder;
      setSeconds(0);
      recorder.start(1000);
      setPhase("recording");
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : "";
      setError(name === "NotAllowedError"
        ? "Microphone access was blocked. Allow it in the browser address bar and try again."
        : "The microphone could not start. Check that another app is not using it.");
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function togglePause() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.state === "recording") { recorder.pause(); setPaused(true); }
    else if (recorder.state === "paused") { recorder.resume(); setPaused(false); }
  }

  function discard() {
    uploadControllerRef.current?.abort();
    uploadControllerRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioUrl?.startsWith("blob:")) URL.revokeObjectURL(audioUrl);
    audioUrlRef.current = null;
    recorderRef.current = null;
    streamRef.current = null;
    chunksRef.current = [];
    setAudioUrl(null);
    setTranscript("");
    setSeconds(0);
    setPaused(false);
    setProcessing("idle");
    setTranscriptSegments([]);
    setAnalysisState("idle");
    setAnalysis(null);
    setAnalysisTargets([]);
    setAppliedChanges(new Set());
    setApplyState("idle");
    setSavedTakeId(null);
    setError(null);
    setPhase("idle");
  }

  function downloadAudio() {
    if (!audioUrl) return;
    const anchor = document.createElement("a");
    if (audioUrl.startsWith("blob:")) {
      anchor.href = audioUrl;
    } else {
      const downloadUrl = new URL(audioUrl, window.location.origin);
      downloadUrl.searchParams.delete("audio");
      downloadUrl.searchParams.set("download", "audio");
      anchor.href = downloadUrl.toString();
    }
    anchor.download = `writer-notes-${documentId}-${savedTakeId ?? Date.now()}.${audioUrl.startsWith("blob:") ? "webm" : "mp3"}`;
    anchor.click();
  }

  return (
    <>
      <div className="relative">
        <button type="button" onClick={openContextPicker} disabled={phase !== "idle"}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
          aria-label="Record voice notes">
          <Mic className="h-4 w-4" aria-hidden="true" /> Record notes
        </button>

        {phase === "choosing" && (
          <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-border bg-card p-3 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div><p className="text-sm font-semibold">What are these notes about?</p><p className="mt-1 text-xs text-muted-foreground">One context keeps the review focused.</p></div>
              <button type="button" onClick={() => setPhase("idle")} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-muted" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-2" role="radiogroup" aria-label="Recording context">
              {CONTEXTS.map((item) => (
                <button key={item.id} type="button" role="radio" aria-checked={context === item.id} onClick={() => item.available && setContext(item.id)} disabled={!item.available}
                  className={`w-full rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${context === item.id ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30" : "border-border hover:bg-muted"} disabled:cursor-not-allowed disabled:opacity-55`}>
                  <span className="flex items-center justify-between gap-3 text-sm font-semibold"><span>{item.label}</span>{!item.available && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Work in progress</span>}</span><span className="mt-1 block text-xs text-muted-foreground">{item.help}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">From: {activeTabTitle ?? "Current document"}{selectionHint ? " · Selected passage captured" : ""}</div>
            {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{error}</p>}
            <button type="button" onClick={() => void startRecording()} className="mt-3 min-h-11 w-full rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500">Start recording</button>
            <button type="button" onClick={() => void resumeLatestTake()} disabled={processing === "transcribing"} className="mt-2 min-h-11 w-full rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted disabled:cursor-wait disabled:opacity-60">{processing === "transcribing" ? "Loading latest recording…" : `Resume latest ${selectedContext.label} recording`}</button>
          </div>
        )}
      </div>

      {(phase === "recording" || phase === "recorded") && (
        <div className="fixed bottom-4 left-1/2 z-[80] w-[min(94vw,680px)] -translate-x-1/2 rounded-2xl border border-border bg-card p-3 shadow-2xl" role="region" aria-label="Voice note recorder">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-36 flex-1"><p className="text-sm font-semibold">{selectedContext.label}</p><p className="text-xs text-muted-foreground">{phase === "recording" ? (paused ? "Paused" : "Recording locally") : "Recording ready"} · {formatTime(seconds)}</p></div>
            {phase === "recording" ? <>
              <button type="button" onClick={togglePause} className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted"><Pause className="h-4 w-4" />{paused ? "Resume" : "Pause"}</button>
              <button type="button" onClick={stopRecording} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-rose-600 px-3 text-sm font-semibold text-white hover:bg-rose-700"><Square className="h-4 w-4" />Stop</button>
            </> : <>
              {audioUrl && <audio src={audioUrl} controls className="h-10 max-w-56" />}
              <button type="button" onClick={downloadAudio} className="grid h-11 w-11 place-items-center rounded-lg border hover:bg-muted" aria-label="Download audio"><Download className="h-4 w-4" /></button>
              <button type="button" onClick={() => setPhase("review")} className="min-h-11 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700">Review notes</button>
            </>}
            <button type="button" onClick={discard} className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-red-600" aria-label="Discard recording"><Trash2 className="h-4 w-4" /></button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Stopping sends this take to the staging Whisper recorder for transcription.</p>
        </div>
      )}

      {phase === "review" && (
        <aside className="fixed inset-y-0 right-0 z-[90] flex w-full max-w-[460px] flex-col border-l border-border bg-card shadow-2xl" aria-label="Review voice notes">
          <div className="flex items-start justify-between border-b p-4"><div><p className="text-base font-semibold">Review recording</p><p className="mt-1 text-xs text-muted-foreground">{selectedContext.label} · Smart Mic</p></div><button type="button" onClick={() => setPhase("recorded")} className="grid h-11 w-11 place-items-center rounded-lg hover:bg-muted" aria-label="Close review"><X className="h-4 w-4" /></button></div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {audioUrl && <audio src={audioUrl} controls className="w-full" />}
            {(processing === "uploading" || processing === "transcribing") && <div role="status" className="flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100"><LoaderCircle className="h-5 w-5 animate-spin" /><div><p className="font-semibold">{processing === "uploading" ? "Saving your recording…" : "Transcribing your recording…"}</p><p className="mt-1 text-xs opacity-75">Longer notes can take a few minutes. You can keep this panel open.</p></div></div>}
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
            {transcript && analysisState === "failed" && <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-950/30"><div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-indigo-600" /><p className="text-sm font-semibold">Smart Mic could not finish the categorization</p></div><p className="mt-2 text-sm leading-6 text-muted-foreground">Your recording and transcript are preserved. Retry without recording again.</p><button type="button" onClick={() => void analyzeTranscript()} className="mt-3 min-h-11 w-full rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700">Retry categorization</button></div>}
            {analysisState === "analyzing" && <div role="status" className="flex items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/30 dark:text-indigo-100"><LoaderCircle className="h-5 w-5 animate-spin" /><div><p className="font-semibold">Organizing the transcript…</p><p className="mt-1 text-xs opacity-75">Matching each supported note to its Writer tab.</p></div></div>}
            {analysis && (
              <div className="space-y-4">
                <section className="rounded-xl border border-border p-4">
                  <p className="text-sm font-semibold">Recording summary</p>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{analysis.summary}</p>
                </section>

                {groupedChanges.length > 0 && (
                  <section aria-labelledby="proposed-tab-updates" className="space-y-3">
                    <div>
                      <h2 id="proposed-tab-updates" className="text-sm font-semibold">Proposed tab updates</h2>
                      <p className="mt-1 text-xs text-muted-foreground">Review exactly what will be saved under each tab.</p>
                    </div>
                    {groupedChanges.map(({ target, changes }) => {
                      const groupApplied = changes.every((change) => appliedChanges.has(contentHash(`${change.targetRef}\n${change.title}\n${change.proposedTaggedText}`)));
                      return (
                        <div key={target.targetRef} className="overflow-hidden rounded-xl border border-border">
                          <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3">
                            <div><p className="text-sm font-semibold">{target.label}</p><p className="mt-0.5 text-xs text-muted-foreground">{changes.length} {changes.length === 1 ? "update" : "updates"}</p></div>
                            {groupApplied && <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label="Saved" />}
                          </div>
                          <div className="space-y-3 p-4">
                            {changes.map((change, index) => (
                              <div key={`${change.title}-${index}`}>
                                <p className="text-sm font-medium">{change.title}</p>
                                {change.proposedTaggedText && <div className="mt-2 whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm leading-6">{change.proposedTaggedText.replace(/^\[(H1|H2|H3|P|UL|OL)\]\s*/gm, "")}</div>}
                              </div>
                            ))}
                            {groupApplied && <button type="button" onClick={() => openAppliedTab(target.targetRef)} className="min-h-11 w-full rounded-lg border px-3 text-sm font-semibold hover:bg-muted">Open {target.label}</button>}
                          </div>
                        </div>
                      );
                    })}
                  </section>
                )}

                {unresolvedChanges.length > 0 && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30"><p className="text-sm font-semibold">Needs clarification before saving</p>{unresolvedChanges.map((change, index) => <div key={`${change.title}-${index}`} className="mt-3"><p className="text-sm font-medium">{change.title}</p><p className="mt-1 text-sm leading-6 text-muted-foreground">{change.rationale}</p></div>)}</section>}
                {analysis.ambiguities.length > 0 && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30"><p className="text-sm font-semibold">Questions before saving</p>{analysis.ambiguities.map((item, index) => <p key={index} className="mt-2 text-sm leading-6">{item.question}</p>)}</section>}
                {analysis.outOfContext.length > 0 && <section className="rounded-xl border border-border p-4"><p className="text-sm font-semibold">Not included in Story Summary</p>{analysis.outOfContext.map((item, index) => <p key={index} className="mt-2 text-sm leading-6 text-muted-foreground">{item.statement} <span className="font-medium">({item.suggestedContext.replace("_", " ")} · work in progress)</span></p>)}</section>}
              </div>
            )}
          </div>
          <div className="space-y-2 border-t p-4">{analysis && readyChanges.length > 0 && applyState !== "done" && <button type="button" onClick={() => void applyAllChanges()} disabled={applyState === "applying"} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-70">{applyState === "applying" && <LoaderCircle className="h-4 w-4 animate-spin" />}{applyState === "applying" ? "Saving approved updates…" : `Approve and save ${readyChanges.length} ${readyChanges.length === 1 ? "update" : "updates"} to ${readyTargetCount} ${readyTargetCount === 1 ? "tab" : "tabs"}`}</button>}{applyState === "done" && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-center text-sm font-medium text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">All approved updates were saved to their Writer tabs.</p>}<button type="button" onClick={discard} className="min-h-11 w-full rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted">Finish and close</button></div>
        </aside>
      )}
    </>
  );
}
