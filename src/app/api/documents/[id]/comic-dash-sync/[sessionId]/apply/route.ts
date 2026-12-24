import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { ComicDashSyncError } from "@/lib/comic-dash-sync/client";
import { cleanupExpiredComicDashCredentials } from "@/lib/comic-dash-sync/credential-store";
import { applySyncReview } from "@/lib/comic-dash-sync/review-service";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, sessionId } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await cleanupExpiredComicDashCredentials();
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
    const credentialExpired = ["REVISION_CREDENTIAL_EXPIRED", "REVISION_CREDENTIAL_INVALID"].includes(message);
    const upstream = cause instanceof ComicDashSyncError ? cause : null;
    const status = upstream && [401, 403, 410, 429].includes(upstream.status)
      ? upstream.status
      : credentialExpired ? 410 : conflict ? 409 : 400;
    const headers = upstream?.retryAfter ? { "Retry-After": upstream.retryAfter } : undefined;
    return NextResponse.json({ error: message, code: upstream?.code ?? message }, { status, headers });
  }
}

