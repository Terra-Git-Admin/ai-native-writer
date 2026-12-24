import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db, getDb } from "@/lib/db";
import { documents, tabs } from "@/lib/db/schema";
import { nanoid } from "nanoid";
import { and, eq, max } from "drizzle-orm";
import { logEvent, logTrace } from "@/lib/saveTrace";
import { inferTabType, type InferredTabType } from "@/lib/tab-type-inference";
import { CURRENT_CANONICAL_TABS_VERSION } from "@/lib/canonical-tabs";
import { insertMissingCanonicalTabs } from "@/lib/backfill-canonical-tabs";
import { isRecoveryOnlyTabType } from "@/lib/feature-lifecycle";

const VALID_TYPES: readonly string[] = [
  "custom",
  "series_overview",
  "characters",
  "locations",
  "series_skeleton",
  "episode_plot",
  "reference_episode",
  "research",
  "microdrama_plots",
  "predefined_episodes",
  "ads",
  "workbook",
  "ai_studio",
  "world_state",
  "beat_sequence",
  "episode_sketches",
  "plot_lab_decisions",
  "story_logic",
  "pipeline_playground",
];

// GET /api/documents/[id]/tabs
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const t0 = Date.now();
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { id: true, canonicalTabsVersion: true, activeTabId: true },
  });
  if (!doc) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let backfilledOnOpen = false;
  let insertedCount = 0;
  if ((doc.canonicalTabsVersion ?? 0) < CURRENT_CANONICAL_TABS_VERSION) {
    const dbi = getDb();
    dbi.transaction((tx) => {
      // Re-read the stamp inside the txn — a concurrent open may have just bumped it.
      const fresh = tx
        .select({ v: documents.canonicalTabsVersion })
        .from(documents)
        .where(eq(documents.id, id))
        .get();
      if ((fresh?.v ?? 0) >= CURRENT_CANONICAL_TABS_VERSION) return;
      const res = insertMissingCanonicalTabs(tx, id);
      insertedCount = res.inserted.length;
      backfilledOnOpen = true;
      tx.update(documents)
        .set({ canonicalTabsVersion: CURRENT_CANONICAL_TABS_VERSION })
        .where(eq(documents.id, id))
        .run();
    });
  }

  const tReadStart = Date.now();
  const rows = await db
    .select()
    .from(tabs)
    .where(eq(tabs.documentId, id))
    .orderBy(tabs.position);
  const msFinalRead = Date.now() - tReadStart;

  const visibleRows = rows
    .filter((row) => !isRecoveryOnlyTabType(row.type))
    .map((row) => row.type === "ai_studio" ? { ...row, title: "Document Studio" } : row);
  if (doc.activeTabId && !visibleRows.some((row) => row.id === doc.activeTabId)) {
    await db
      .update(documents)
      .set({ activeTabId: visibleRows[0]?.id ?? null })
      .where(eq(documents.id, id));
  }

  const tabCount = visibleRows.length;
  const totalContentBytes = visibleRows.reduce(
    (s, r) => s + (r.content?.length ?? 0),
    0
  );

  logEvent("tabs.get.timing", {
    phase: backfilledOnOpen ? "backfill" : "heal-skip",
    docId: id,
    tabCount,
    totalContentBytes,
    healRan: false,
    backfilledOnOpen,
    insertedCount,
    msHeals: 0,
    msFinalRead,
    msTotal: Date.now() - t0,
  });

  return NextResponse.json(visibleRows);
}

// POST /api/documents/[id]/tabs — create a new tab.
// Writer provides just a title; type + sequenceNumber are inferred from it.
// Callers (e.g. the split script) can still pass an explicit type / sequenceNumber.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const doc = await db.query.documents.findFirst({
    where: eq(documents.id, id),
  });
  if (!doc) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (doc.ownerId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const title: string = body.title?.toString().trim() || "Untitled";

  // Infer from title; caller can override with an explicit type.
  const inferred = inferTabType(title);
  const type: InferredTabType =
    body.type && VALID_TYPES.includes(body.type) ? body.type : inferred.type;
  if (isRecoveryOnlyTabType(type)) {
    return NextResponse.json(
      { error: "This tab type has been retired.", code: "FEATURE_RETIRED" },
      { status: 410 }
    );
  }

  // Sequence number: explicit override > inferred (for predefined_episodes) >
  // auto-increment max+1 for predefined_episodes > null.
  let sequenceNumber: number | null = null;
  if (typeof body.sequenceNumber === "number") {
    sequenceNumber = body.sequenceNumber;
  } else if (inferred.sequenceNumber != null && type === "predefined_episodes") {
    sequenceNumber = inferred.sequenceNumber;
  } else if (type === "predefined_episodes") {
    const maxRow = await db
      .select({ max: max(tabs.sequenceNumber) })
      .from(tabs)
      .where(and(eq(tabs.documentId, id), eq(tabs.type, "predefined_episodes")));
    sequenceNumber = (maxRow[0]?.max ?? 0) + 1;
  }

  // Position = end of list
  const maxPos = await db
    .select({ max: max(tabs.position) })
    .from(tabs)
    .where(eq(tabs.documentId, id));
  const position = (maxPos[0]?.max ?? -1) + 1;

  const tabId = nanoid(12);
  const now = new Date();
  await db.insert(tabs).values({
    id: tabId,
    documentId: id,
    title,
    type,
    sequenceNumber,
    content: body.content ?? null,
    position,
    createdAt: now,
    updatedAt: now,
  });

  logTrace("tab.create.ok", {
    docId: id,
    tabId,
    type,
    sequenceNumber,
    userId: session.user.id,
    inferredFromTitle: !body.type,
  });

  return NextResponse.json({
    id: tabId,
    documentId: id,
    title,
    type,
    sequenceNumber,
    content: body.content ?? null,
    position,
    createdAt: now,
    updatedAt: now,
  });
}
