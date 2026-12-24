import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { cleanupExpiredComicDashCredentials } from "@/lib/comic-dash-sync/credential-store";
import { db } from "@/lib/db";
import { comicDashSyncSessions, documents } from "@/lib/db/schema";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, session.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await cleanupExpiredComicDashCredentials();
  const latest = await db.query.comicDashSyncSessions.findFirst({
    where: eq(comicDashSyncSessions.documentId, id),
    orderBy: [desc(comicDashSyncSessions.updatedAt)],
  });
  return NextResponse.json({ session: latest ? { id: latest.id, status: latest.status, updatedAt: latest.updatedAt } : null });
}

