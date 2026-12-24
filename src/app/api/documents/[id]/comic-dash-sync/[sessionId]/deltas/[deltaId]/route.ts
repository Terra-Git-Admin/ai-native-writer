import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { updateSyncDecision } from "@/lib/comic-dash-sync/review-service";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import type { SyncDecision } from "@/lib/comic-dash-sync/types";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; sessionId: string; deltaId: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, sessionId, deltaId } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)), columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const decision = body.decision as SyncDecision;
  if (!Number.isInteger(body.expectedSessionRevision) || !["approved", "rejected"].includes(decision)) {
    return NextResponse.json({ error: "Invalid review decision." }, { status: 400 });
  }
  try {
    const result = updateSyncDecision({
      documentId: id,
      sessionId,
      deltaId,
      expectedRevision: body.expectedSessionRevision as number,
      decision,
      editedWriterJson: body.editedWriterJson,
      deleteConfirmed: body.deleteConfirmed === true,
      userId: user.user.id,
    });
    return NextResponse.json(result);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Decision could not be saved.";
    return NextResponse.json({ error: message }, { status: message === "SESSION_CHANGED" ? 409 : 400 });
  }
}

