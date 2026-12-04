import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export const runtime = "nodejs";

// Smart Mic V1 intentionally supports only the Story Summary context. Keep the
// context value stable so future contexts can be enabled without moving saved
// recordings to a different recorder key.
const VALID_CONTEXTS = new Set(["story_context"]);
const LOCAL_STAGING_RECORDER = "https://stage-plotos-backend.plotpix.ai";

function recorderBaseUrl() {
  const configured = process.env.WRITER_RECORDER_BASE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  return process.env.BYPASS_AUTH === "true" ? LOCAL_STAGING_RECORDER : null;
}

async function ownedDocument(id: string, userId: string) {
  const doc = await db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { id: true, title: true, ownerId: true },
  });
  return doc?.ownerId === userId ? doc : null;
}

function recorderIds(documentId: string, context: string) {
  return {
    scriptId: `writer_${documentId}`,
    episodeId: `notes_${context}`,
  };
}

async function readRecorderResponse(response: Response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { error: text.slice(0, 500) };
  }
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
  const doc = await ownedDocument(id, session.user.id);
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const baseUrl = recorderBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Voice transcription backend is not configured." },
      { status: 503 }
    );
  }

  const incoming = await request.formData();
  const audio = incoming.get("audio");
  const context = String(incoming.get("context") ?? "");
  if (!(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: "Missing audio recording." }, { status: 400 });
  }
  if (!VALID_CONTEXTS.has(context)) {
    return NextResponse.json({ error: "Invalid voice-note context." }, { status: 400 });
  }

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
  if (!(await ownedDocument(id, session.user.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(request.url);
  const context = url.searchParams.get("context") ?? "";
  const takeId = url.searchParams.get("takeId") ?? "";
  const audio = url.searchParams.get("audio") ?? "";
  const download = url.searchParams.get("download") ?? "";
  if (!VALID_CONTEXTS.has(context) || (takeId && !/^[A-Za-z0-9_-]{1,200}$/.test(takeId))) {
    return NextResponse.json({ error: "Invalid transcription lookup." }, { status: 400 });
  }

  const baseUrl = recorderBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Voice transcription backend is not configured." },
      { status: 503 }
    );
  }

  const { scriptId, episodeId } = recorderIds(id, context);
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

