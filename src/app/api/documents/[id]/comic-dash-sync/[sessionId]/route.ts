import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { comicDashReverseSyncEnabled } from "@/lib/comic-dash-sync/feature";
import { getSyncReview } from "@/lib/comic-dash-sync/review-service";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  if (!comicDashReverseSyncEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await auth();
  if (!user?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, sessionId } = await params;
  const doc = await db.query.documents.findFirst({
    where: and(eq(documents.id, id), eq(documents.ownerId, user.user.id)),
    columns: { id: true },
  });
  if (!doc) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const review = await getSyncReview(id, sessionId);
  if (!review) return NextResponse.json({ error: "Sync review not found." }, { status: 404 });
  return NextResponse.json(review);
}

