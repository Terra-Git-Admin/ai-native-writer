import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { comicDashEpisodeBindings, documents, handoffExports } from "@/lib/db/schema";
import { ComicDashSyncError, getComicDashImportStatus } from "@/lib/comic-dash-sync/client";
import { logEvent } from "@/lib/saveTrace";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string; exportId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, exportId } = await params;
  const writerSectionUid = new URL(req.url).searchParams.get("writerSectionUid")?.trim();
  if (!writerSectionUid) return NextResponse.json({ error: "writerSectionUid is required" }, { status: 400 });

  const [doc, handoff, binding] = await Promise.all([
    db.query.documents.findFirst({ where: eq(documents.id, id) }),
    db.query.handoffExports.findFirst({ where: and(eq(handoffExports.id, exportId), eq(handoffExports.documentId, id)) }),
    db.query.comicDashEpisodeBindings.findFirst({ where: and(
      eq(comicDashEpisodeBindings.documentId, id),
      eq(comicDashEpisodeBindings.importBatchId, exportId),
      eq(comicDashEpisodeBindings.writerSectionUid, writerSectionUid)
    ) }),
  ]);
  if (!doc || !handoff) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (doc.ownerId !== session.user.id && session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!binding) return NextResponse.json({ error: "This episode is not reserved by this export.", code: "EXPORT_BINDING_NOT_FOUND" }, { status: 409 });

  try {
    const result = await getComicDashImportStatus({ exportId, writerSectionUid });
    if (result.status === "imported") {
      await db.update(comicDashEpisodeBindings).set({ handoffStatus: "dash_owned", updatedAt: new Date() }).where(and(
        eq(comicDashEpisodeBindings.documentId, id),
        eq(comicDashEpisodeBindings.importBatchId, exportId)
      ));
    }
    logEvent("export.import_status.checked", { documentId: id, exportId, status: result.status });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    logEvent("export.import_status.unknown", {
      documentId: id,
      exportId,
      code: cause instanceof ComicDashSyncError ? cause.code : "NETWORK_ERROR",
    });
    return NextResponse.json({ error: "Comic Dash import status is unknown. Nothing was released.", code: "IMPORT_STATUS_UNKNOWN" }, { status: 502 });
  }
}
