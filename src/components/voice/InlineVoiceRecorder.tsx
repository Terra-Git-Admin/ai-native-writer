"use client";

import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, Mic, Pause, Play, RotateCcw, Square, Trash2 } from "lucide-react";

type RecorderState = "idle" | "recording" | "uploading" | "transcribing" | "ready" | "failed";

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function InlineVoiceRecorder({
  documentId,
  disabled = false,
  onTranscript,
  onTakeId,
  onBusyChange,
}: {
  documentId: string;
  disabled?: boolean;
  onTranscript: (transcript: string) => void;
  onTakeId?: (takeId: string | null) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [takeId, setTakeId] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const controllerRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (state !== "recording" || paused) return;
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [paused, state]);

  useEffect(() => {
    const busy = ["recording", "uploading", "transcribing"].includes(state);
    onBusyChange?.(busy);
    window.dispatchEvent(new CustomEvent("plot-lab-voice-busy", { detail: busy }));
  }, [onBusyChange, state]);

  useEffect(() => () => {
    controllerRef.current?.abort();
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function reset() {
    controllerRef.current?.abort();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setState("idle");
    setSeconds(0);
    setPaused(false);
    setError(null);
    setTakeId(null);
    onTakeId?.(null);
  }

  async function pollTranscript(id: string, controller: AbortController) {
    setState("transcribing");
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 3000));
      const query = new URLSearchParams({ context: "plot_lab_feedback", takeId: id });
      const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/voice-intakes?${query}`, { cache: "no-store", signal: controller.signal });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Transcription status could not be checked.");
      if (payload.status === "failed") throw new Error(payload.error || "The recording could not be transcribed.");
      if (payload.status === "ready") {
        const transcript = String(payload.transcript ?? "").trim();
        if (!transcript) throw new Error("No speech was detected in the recording.");
        onTranscript(transcript);
        setState("ready");
        return;
      }
    }
    throw new Error("Transcription is taking longer than expected. The recording is preserved; retry when ready.");
  }

  async function upload(blob: Blob) {
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    setState("uploading");
    setError(null);
    try {
      const extension = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      const form = new FormData();
      form.set("audio", blob, `plot-lab-feedback.${extension}`);
      form.set("context", "plot_lab_feedback");
      const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/voice-intakes`, { method: "POST", body: form, signal: controller.signal });
      const payload = await response.json();
      if (!response.ok || !payload.takeId) throw new Error(payload.error || "The recording could not be uploaded.");
      const id = String(payload.takeId);
      setTakeId(id);
      onTakeId?.(id);
      await pollTranscript(id, controller);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "Transcription failed.");
      setState("failed");
    }
  }

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not supported in this browser. Type your feedback instead.");
      setState("failed");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : undefined);
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      cancelledRef.current = false;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (cancelledRef.current) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 0) void upload(blob);
      };
      recorder.start(1000);
      setSeconds(0);
      setPaused(false);
      setError(null);
      setState("recording");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Microphone access was denied. Type your feedback instead.");
      setState("failed");
    }
  }

  function togglePause() {
    const recorder = recorderRef.current;
    if (!recorder || state !== "recording") return;
    if (recorder.state === "paused") recorder.resume();
    else recorder.pause();
    setPaused(recorder.state === "paused");
  }

  function stop() {
    if (recorderRef.current?.state === "recording" || recorderRef.current?.state === "paused") recorderRef.current.stop();
  }

  function cancelRecording() {
    if (seconds > 0 && !window.confirm("Discard this voice recording?")) return;
    cancelledRef.current = true;
    if (recorderRef.current?.state === "recording" || recorderRef.current?.state === "paused") recorderRef.current.stop();
    reset();
  }

  async function retry() {
    if (!takeId) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setError(null);
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/voice-intakes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context: "plot_lab_feedback", takeId, action: "retry_transcription" }),
        signal: controller.signal,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Transcription retry failed.");
      await pollTranscript(takeId, controller);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "Transcription retry failed.");
      setState("failed");
    }
  }

  if (state === "idle") {
    return <button type="button" onClick={() => void start()} disabled={disabled} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50" aria-label="Record feedback"><Mic className="h-4 w-4" aria-hidden="true" /></button>;
  }

  if (state === "ready") {
    return (
      <div className="col-span-full flex min-h-9 items-center gap-2 px-1 py-1" role="status" aria-live="polite">
        <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <span className="flex-1 text-sm text-muted-foreground">Voice transcript added — review before sending.</span>
        <button type="button" onClick={reset} className="min-h-9 rounded-md px-2 text-sm font-medium hover:bg-muted">Done</button>
      </div>
    );
  }

  return (
    <div className="col-span-full flex min-h-11 flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
      <span className="sr-only" role="status" aria-atomic="true">{state === "recording" ? paused ? "Recording paused." : "Recording feedback." : state === "uploading" ? "Saving recording." : state === "transcribing" ? "Transcribing recording." : "Voice recording failed. Use the visible recovery options."}</span>
      {state === "recording" ? <>
        <span className="min-w-24 flex-1 text-sm font-medium">{paused ? "Paused" : "Recording"} · {formatTime(seconds)}</span>
        <button type="button" onClick={togglePause} className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-background">{paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}{paused ? "Resume" : "Pause"}</button>
        <button type="button" onClick={stop} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-rose-600 px-3 text-sm font-semibold text-white"><Square className="h-4 w-4" aria-hidden="true" />Stop</button>
        <button type="button" onClick={cancelRecording} className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-red-600" aria-label="Cancel recording"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
      </> : state === "uploading" || state === "transcribing" ? <span className="flex items-center gap-2 text-sm font-medium"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />{state === "uploading" ? "Saving recording…" : "Transcribing…"}</span> : <>
        <span className="min-w-0 flex-1 text-sm text-red-700 dark:text-red-300">{error}</span>
        {takeId ? <button type="button" onClick={() => void retry()} className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-semibold hover:bg-background"><RotateCcw className="h-4 w-4" aria-hidden="true" />Retry</button> : <button type="button" onClick={() => void start()} className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-semibold hover:bg-background"><Play className="h-4 w-4" aria-hidden="true" />Try again</button>}
        <button type="button" onClick={reset} className="min-h-11 rounded-md px-3 text-sm font-medium hover:bg-background">Use typed feedback</button>
      </>}
    </div>
  );
}
