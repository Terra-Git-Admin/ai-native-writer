import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import type { Session } from "next-auth";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import {
  readRecorderResponse,
  recorderBaseUrl,
  recorderIds,
  PLOT_LAB_VOICE_CONTEXT,
  STORY_VOICE_CONTEXT,
  type WriterVoiceContext,
} from "@/lib/voice-context/server";
import { authorizePlotLabV2 } from "@/lib/plot-lab-v2/route-support";

export const runtime = "nodejs";

// Keep contexts stable and separately namespaced so Story Summary and Plot Lab
// recordings never share recorder history or take identifiers.
const VALID_CONTEXTS = new Set<WriterVoiceContext>([STORY_VOICE_CONTEXT, PLOT_LAB_VOICE_CONTEXT]);

function isValidContext(context: string): context is WriterVoiceContext {
  return VALID_CONTEXTS.has(context as WriterVoiceContext);
}

async function ownedDocument(id: string, userId: string) {
  const doc = await db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { id: true, title: true, ownerId: true },
  });
  return doc?.ownerId === userId ? doc : null;
}

async function authorizedDocument(
  id: string,
  context: WriterVoiceContext,
  session: Session | null
) {
  if (!session?.user?.id) return null;
  if (context === STORY_VOICE_CONTEXT) return ownedDocument(id, session.user.id);
  const authorization = await authorizePlotLabV2(session, id);
  if (!authorization.ok) return null;
  return db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { id: true, title: true, ownerId: true },
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const baseUrl = recorderBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Voice transcription backend is not configured." },
      { status: 503 }
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const context = String(body.context ?? "");
    const takeId = String(body.takeId ?? "");
    if (body.action !== "retry_transcription" || !isValidContext(context) || !/^[A-Za-z0-9_-]{1,200}$/.test(takeId)) {
      return NextResponse.json({ error: "Invalid transcription retry." }, { status: 400 });
    }
    if (!(await authorizedDocument(id, context, session))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { scriptId, episodeId } = recorderIds(id, context);
    const response = await fetch(
      `${baseUrl}/meeting-records/take/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}/${encodeURIComponent(takeId)}/retry`,
      { method: "POST", headers: { email: session.user.email }, cache: "no-store" }
    );
    const payload = await readRecorderResponse(response);
    if (!response.ok) {
      return NextResponse.json(
        { error: payload?.message || payload?.error || "Transcription retry failed." },
        { status: response.status }
      );
    }
    return NextResponse.json({ ok: true, status: "transcribing", takeId }, { status: 202 });
  }

  const incoming = await request.formData();
  const audio = incoming.get("audio");
  const context = String(incoming.get("context") ?? "");
  if (!(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: "Missing audio recording." }, { status: 400 });
  }
  if (!isValidContext(context)) {
    return NextResponse.json({ error: "Invalid voice-note context." }, { status: 400 });
  }
  const doc = await authorizedDocument(id, context, session);
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { scriptId, episodeId } = recorderIds(id, context);
  const outgoing = new FormData();
  outgoing.set("audio", audio, audio.name || "writer-note.webm");
  outgoing.set("seriesTitle", doc.title || "Writer voice notes");
  outgoing.set("episodeKey", context);

  const response = await fetch(
    `${baseUrl}/meeting-records/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}`,
    {
      method: "POST",
      headers: { email: session.user.email },
      body: outgoing,
      cache: "no-store",
    }
  );
  const payload = await readRecorderResponse(response);
  if (!response.ok) {
    return NextResponse.json(
      { error: payload?.message || payload?.error || "Recorder upload failed." },
      { status: response.status }
    );
  }

  return NextResponse.json({
    takeId: payload?.data?.takeId,
    status: payload?.data?.status ?? "transcribing",
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const url = new URL(request.url);
  const context = url.searchParams.get("context") ?? "";
  const takeId = url.searchParams.get("takeId") ?? "";
  const audio = url.searchParams.get("audio") ?? "";
  const download = url.searchParams.get("download") ?? "";
  const list = url.searchParams.get("list") ?? "";
  if (!isValidContext(context) || (takeId && !/^[A-Za-z0-9_-]{1,200}$/.test(takeId))) {
    return NextResponse.json({ error: "Invalid transcription lookup." }, { status: 400 });
  }
  if (!(await authorizedDocument(id, context, session))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const baseUrl = recorderBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Voice transcription backend is not configured." },
      { status: 503 }
    );
  }

  const { scriptId, episodeId } = recorderIds(id, context);
  if (list === "1") {
    const response = await fetch(
      `${baseUrl}/meeting-records/takes/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}`,
      { headers: { email: session.user.email }, cache: "no-store" }
    );
    const payload = await readRecorderResponse(response);
    if (!response.ok) {
      return NextResponse.json(
        { error: payload?.message || payload?.error || "Recording history could not be loaded." },
        { status: response.status }
      );
    }
    const all = Array.isArray(payload?.data) ? payload.data : [];
    const takes = all.slice(0, 50).map((record: Record<string, unknown>) => ({
      takeId: typeof record.takeId === "string" ? record.takeId : null,
      status: typeof record.status === "string" ? record.status : "transcribing",
      recordedAt: typeof record.recordedAt === "string" ? record.recordedAt : null,
      durationSec: typeof record.durationSec === "number" ? record.durationSec : null,
      error: typeof record.error === "string" ? record.error : null,
      hasAudio: typeof record.nasPath === "string" && record.nasPath.length > 0,
      hasTranscript: record.status === "ready",
    }));
    return NextResponse.json({ takes, hasMore: all.length > takes.length });
  }
  if (audio === "1" || download === "audio") {
    const audioPath = takeId
      ? `/meeting-records/take/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}/${encodeURIComponent(takeId)}/audio`
      : `/meeting-records/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}/audio`;
    const audioResponse = await fetch(`${baseUrl}${audioPath}`, {
      headers: { email: session.user.email },
      cache: "no-store",
    });
    if (!audioResponse.ok || !audioResponse.body) {
      const payload = await readRecorderResponse(audioResponse);
      return NextResponse.json(
        { error: payload?.message || payload?.error || "Saved recording could not be downloaded." },
        { status: audioResponse.status }
      );
    }
    return new Response(audioResponse.body, {
      status: audioResponse.status,
      headers: {
        "Content-Type": audioResponse.headers.get("content-type") || "audio/mpeg",
        "Content-Disposition": download === "audio"
          ? audioResponse.headers.get("content-disposition") || "attachment; filename=writer-notes.mp3"
          : "inline; filename=writer-notes.mp3",
        "Cache-Control": "private, no-store",
      },
    });
  }

  const recorderPath = takeId
    ? `/meeting-records/take/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}/${encodeURIComponent(takeId)}`
    : `/meeting-records/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}`;
  const response = await fetch(
    `${baseUrl}${recorderPath}`,
    { headers: { email: session.user.email }, cache: "no-store" }
  );
  const payload = await readRecorderResponse(response);
  if (!response.ok) {
    return NextResponse.json(
      { error: payload?.message || payload?.error || "Recorder status check failed." },
      { status: response.status }
    );
  }

  const record = payload?.data;
  return NextResponse.json({
    status: record?.status ?? "transcribing",
    transcript: record?.rawTranscript ?? "",
    transcriptSegments: Array.isArray(record?.transcriptSegments)
      ? record.transcriptSegments
      : [],
    takeId: record?.takeId ?? null,
    recordedAt: record?.recordedAt ?? null,
    error: record?.error ?? null,
  });
}

