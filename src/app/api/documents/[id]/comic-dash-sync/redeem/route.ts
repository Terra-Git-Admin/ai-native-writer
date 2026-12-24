import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { ComicDashSyncError, redeemComicDashPackage } from "@/lib/comic-dash-sync/client";
import { cleanupExpiredComicDashCredentials } from "@/lib/comic-dash-sync/credential-store";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { ingestComicDashPackage } from "@/lib/comic-dash-sync/ingestion";
import { db } from "@/lib/db";
import { comicDashSyncRedemptions, comicDashSyncSessions, documents } from "@/lib/db/schema";
import { encrypt } from "@/lib/crypto";

export const runtime = "nodejs";
const ID_RE = /^[A-Za-z0-9._~-]{1,500}$/;

function redactCredential(message: string, credential: string): string {
  return credential ? message.split(credential).join("[REDACTED]") : message;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)),
    columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await cleanupExpiredComicDashCredentials();
  const body = await request.json().catch(() => ({})) as { comicDashSyncId?: unknown; code?: unknown };
  const syncId = typeof body.comicDashSyncId === "string" ? body.comicDashSyncId : "";
  const code = typeof body.code === "string" ? body.code : "";
  if (!ID_RE.test(syncId) || !ID_RE.test(code)) return NextResponse.json({ error: "Invalid Comic Dash sync link." }, { status: 400 });

  const existing = await db.query.comicDashSyncSessions.findFirst({
    where: and(eq(comicDashSyncSessions.documentId, id), eq(comicDashSyncSessions.comicDashSyncId, syncId)),
  });
  if (existing) return NextResponse.json({ sessionId: existing.id, status: existing.status, replayed: true });

  let redemption = await db.query.comicDashSyncRedemptions.findFirst({
    where: and(eq(comicDashSyncRedemptions.documentId, id), eq(comicDashSyncRedemptions.comicDashSyncId, syncId)),
  });
  if (!redemption) {
    const now = new Date();
    let encryptedSyncCode: string;
    try {
      encryptedSyncCode = encrypt(code);
    } catch {
      return NextResponse.json({ error: "Writer encryption is not configured for reverse sync." }, { status: 503 });
    }
    try {
      await db.insert(comicDashSyncRedemptions).values({
        id: `cdredeem_${randomUUID()}`,
        documentId: id,
        comicDashSyncId: syncId,
        idempotencyKey: randomUUID(),
        encryptedSyncCode,
        status: "redeeming",
        createdAt: now,
        updatedAt: now,
      });
    } catch {
      // A concurrent request may have created the durable attempt.
    }
    redemption = await db.query.comicDashSyncRedemptions.findFirst({
      where: and(eq(comicDashSyncRedemptions.documentId, id), eq(comicDashSyncRedemptions.comicDashSyncId, syncId)),
    });
  }
  if (!redemption) return NextResponse.json({ error: "Could not create a redemption attempt." }, { status: 500 });
  if (!redemption.encryptedSyncCode) {
    try {
      await db.update(comicDashSyncRedemptions).set({
        encryptedSyncCode: encrypt(code),
        updatedAt: new Date(),
      }).where(eq(comicDashSyncRedemptions.id, redemption.id));
    } catch {
      return NextResponse.json({ error: "Writer encryption is not configured for reverse sync." }, { status: 503 });
    }
  }
  if (redemption.sessionId) return NextResponse.json({ sessionId: redemption.sessionId, status: "review", replayed: true });

  try {
    const pkg = await redeemComicDashPackage({ syncId, code, documentId: id, idempotencyKey: redemption.idempotencyKey });
    if (new Date(pkg.sync.expiresAt).getTime() <= Date.now()) {
      throw new ComicDashSyncError("This Comic Dash sync link has expired.", 410, "SYNC_EXPIRED");
    }
    const created = await ingestComicDashPackage({ documentId: id, userId: user.user.id, pkg });
    const redeemedAt = new Date();
    await db.update(comicDashSyncRedemptions).set({
      status: "redeemed",
      sessionId: created.id,
      redeemedAt,
      revisionCredentialExpiresAt: new Date(redeemedAt.getTime() + 24 * 60 * 60 * 1000),
      failureCode: null,
      failureMessage: null,
      updatedAt: new Date(),
    }).where(eq(comicDashSyncRedemptions.id, redemption.id));
    return NextResponse.json({ sessionId: created.id, status: created.status, replayed: false });
  } catch (cause) {
    const concurrent = await db.query.comicDashSyncSessions.findFirst({
      where: and(eq(comicDashSyncSessions.documentId, id), eq(comicDashSyncSessions.comicDashSyncId, syncId)),
    });
    if (concurrent) {
      await db.update(comicDashSyncRedemptions).set({
        status: "redeemed",
        sessionId: concurrent.id,
        failureCode: null,
        failureMessage: null,
        updatedAt: new Date(),
      }).where(eq(comicDashSyncRedemptions.id, redemption.id));
      return NextResponse.json({ sessionId: concurrent.id, status: concurrent.status, replayed: true });
    }
    const upstream = cause instanceof ComicDashSyncError ? cause : null;
    const message = redactCredential(
      cause instanceof Error ? cause.message : "Comic Dash sync could not be imported.",
      code
    );
    const unboundEpisode = message.startsWith("UNBOUND_EPISODE:");
    const codeValue = upstream?.code ?? (unboundEpisode ? "UNBOUND_EPISODE" : "WRITER_INGESTION_FAILED");
    const discardCredential = upstream ? [401, 403, 410].includes(upstream.status) : false;
    await db.update(comicDashSyncRedemptions).set({
      status: "failed",
      encryptedSyncCode: discardCredential ? null : redemption.encryptedSyncCode,
      failureCode: codeValue,
      failureMessage: message.slice(0, 1_000),
      updatedAt: new Date(),
    }).where(eq(comicDashSyncRedemptions.id, redemption.id));
    const status = upstream && [401, 403, 409, 410, 413, 422, 429].includes(upstream.status)
      ? upstream.status
      : unboundEpisode ? 422 : 502;
    const headers = upstream?.retryAfter ? { "Retry-After": upstream.retryAfter } : undefined;
    return NextResponse.json({ error: message, code: codeValue }, { status, headers });
  }
}
