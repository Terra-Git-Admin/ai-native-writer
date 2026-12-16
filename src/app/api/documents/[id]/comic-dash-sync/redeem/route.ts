import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { redeemComicDashPackage } from "@/lib/comic-dash-sync/client";
import { ingestComicDashPackage } from "@/lib/comic-dash-sync/ingestion";
import { db } from "@/lib/db";
import { comicDashSyncSessions, documents } from "@/lib/db/schema";

export const runtime = "nodejs";
const ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)),
    columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { comicDashSyncId?: unknown; code?: unknown };
  const syncId = typeof body.comicDashSyncId === "string" ? body.comicDashSyncId : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!ID_RE.test(syncId) || !ID_RE.test(code)) {
    return NextResponse.json({ error: "Invalid Comic Dash sync link." }, { status: 400 });
  }
  const existing = await db.query.comicDashSyncSessions.findFirst({
    where: and(eq(comicDashSyncSessions.documentId, id), eq(comicDashSyncSessions.comicDashSyncId, syncId)),
  });
  if (existing) return NextResponse.json({ sessionId: existing.id, status: existing.status, replayed: true });
  try {
    const pkg = await redeemComicDashPackage({ syncId, code, documentId: id, idempotencyKey: randomUUID() });
    if (pkg.target.writerDocumentId !== id) {
      return NextResponse.json({ error: "This Comic Dash sync belongs to another Writer document." }, { status: 409 });
    }
    if (new Date(pkg.sync.expiresAt).getTime() <= Date.now()) {
      return NextResponse.json({ error: "This Comic Dash sync link has expired." }, { status: 410 });
    }
    const created = await ingestComicDashPackage({ documentId: id, userId: user.user.id, pkg });
    return NextResponse.json({ sessionId: created.id, status: created.status, replayed: false });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Comic Dash sync could not be imported.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

