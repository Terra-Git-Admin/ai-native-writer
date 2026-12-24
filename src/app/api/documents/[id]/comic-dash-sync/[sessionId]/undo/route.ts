import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { undoSyncReview } from "@/lib/comic-dash-sync/review-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, sessionId } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    return NextResponse.json(undoSyncReview({ documentId: id, sessionId, userId: user.user.id }));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Sync could not be undone.";
    const status = message === "UNDO_EXPIRED" ? 410 : message === "WRITER_CHANGED_AFTER_SYNC" ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
