import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { applySyncReview } from "@/lib/comic-dash-sync/review-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, sessionId } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (!Number.isInteger(body.expectedSessionRevision)) {
    return NextResponse.json({ error: "Invalid sync revision." }, { status: 400 });
  }
  try {
    return NextResponse.json(await applySyncReview({
      documentId: id,
      sessionId,
      expectedRevision: body.expectedSessionRevision as number,
      userId: user.user.id,
    }));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Sync could not be applied.";
    const conflict = ["SESSION_CHANGED", "WRITER_CHANGED", "COMIC_DASH_CHANGED"].includes(message);
    return NextResponse.json({ error: message }, { status: conflict ? 409 : 400 });
  }
}

