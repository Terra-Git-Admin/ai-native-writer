import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { auth } from "@/lib/auth";
import { db, getDb } from "@/lib/db";
import {
  comicDashEpisodeBindings,
  comicDashExportEpisodeReleases,
  documents,
  handoffExports,
} from "@/lib/db/schema";
import { ComicDashSyncError, getComicDashImportStatus } from "@/lib/comic-dash-sync/client";
import { logEvent } from "@/lib/saveTrace";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; exportId: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, exportId } = await params;
  const body = await req.json().catch(() => null) as { writerSectionUid?: unknown; confirmedNoExternalImport?: unknown } | null;
  const writerSectionUid = typeof body?.writerSectionUid === "string" ? body.writerSectionUid.trim() : "";
  if (!writerSectionUid || body?.confirmedNoExternalImport !== true) {
    return NextResponse.json({ error: "Explicit release confirmation is required.", code: "RELEASE_CONFIRMATION_REQUIRED" }, { status: 400 });
  }

  const [doc, handoff, priorRelease] = await Promise.all([
    db.query.documents.findFirst({ where: eq(documents.id, id) }),
    db.query.handoffExports.findFirst({ where: and(eq(handoffExports.id, exportId), eq(handoffExports.documentId, id)) }),
    db.query.comicDashExportEpisodeReleases.findFirst({ where: and(
      eq(comicDashExportEpisodeReleases.exportId, exportId),
      eq(comicDashExportEpisodeReleases.writerSectionUid, writerSectionUid)
    ) }),
  ]);
  if (!doc || !handoff) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (doc.ownerId !== session.user.id && session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (priorRelease) {
    return NextResponse.json({ released: true, replayed: true, exportId, writerSectionUid, episodeNumber: priorRelease.episodeNumber });
  }

  const binding = await db.query.comicDashEpisodeBindings.findFirst({ where: and(
    eq(comicDashEpisodeBindings.documentId, id),
    eq(comicDashEpisodeBindings.writerSectionUid, writerSectionUid),
    eq(comicDashEpisodeBindings.importBatchId, exportId)
  ) });
  if (!binding) return NextResponse.json({ error: "This episode is not reserved by this export.", code: "EXPORT_BINDING_NOT_FOUND" }, { status: 409 });

  let upstream;
  try {
    upstream = await getComicDashImportStatus({ exportId, writerSectionUid });
  } catch (cause) {
    logEvent("export.release.blocked", { documentId: id, exportId, reason: cause instanceof ComicDashSyncError ? cause.code : "NETWORK_ERROR" });
    return NextResponse.json({ error: "Comic Dash import status is unknown. Nothing was released.", code: "IMPORT_STATUS_UNKNOWN" }, { status: 502 });
  }
  if (upstream.status !== "not_imported") {
    if (upstream.status === "imported") {
      await db.update(comicDashEpisodeBindings).set({ handoffStatus: "dash_owned", updatedAt: new Date() }).where(and(
        eq(comicDashEpisodeBindings.documentId, id),
        eq(comicDashEpisodeBindings.importBatchId, exportId)
      ));
    }
    logEvent("export.release.blocked", { documentId: id, exportId, reason: upstream.status });
    return NextResponse.json({
      error: upstream.status === "pending" ? "Comic Dash has an import open or running. Close or finish it, then try again later." : "Comic Dash already imported this export. The episode cannot be released.",
      code: upstream.status === "pending" ? "IMPORT_PENDING" : "ALREADY_IMPORTED",
      status: upstream.status,
    }, { status: 409 });
  }

  const now = new Date();
  try {
    getDb().transaction((tx) => {
      const active = tx.select({ id: comicDashEpisodeBindings.id }).from(comicDashEpisodeBindings).where(and(
        eq(comicDashEpisodeBindings.id, binding.id),
        eq(comicDashEpisodeBindings.importBatchId, exportId)
      )).get();
      if (!active) throw new Error("EXPORT_BINDING_CHANGED");
      tx.insert(comicDashExportEpisodeReleases).values({
        id: `cdrelease_${nanoid(16)}`,
        documentId: id,
        exportId,
        writerSectionUid,
        episodeNumber: binding.episodeNumber,
        upstreamStatus: "not_imported",
        upstreamCheckedAt: now,
        confirmedBy: session.user.id,
        releasedAt: now,
      }).run();
      tx.delete(comicDashEpisodeBindings).where(eq(comicDashEpisodeBindings.id, binding.id)).run();
    });
  } catch (cause) {
    const replay = await db.query.comicDashExportEpisodeReleases.findFirst({ where: and(
      eq(comicDashExportEpisodeReleases.exportId, exportId),
      eq(comicDashExportEpisodeReleases.writerSectionUid, writerSectionUid)
    ) });
    if (replay) return NextResponse.json({ released: true, replayed: true, exportId, writerSectionUid, episodeNumber: replay.episodeNumber });
    if (cause instanceof Error && cause.message === "EXPORT_BINDING_CHANGED") {
      return NextResponse.json({ error: "Episode ownership changed while release was being confirmed.", code: "EXPORT_BINDING_CHANGED" }, { status: 409 });
    }
    throw cause;
  }

  logEvent("export.release.ok", { documentId: id, exportId, writerSectionUid, episodeNumber: binding.episodeNumber });
  return NextResponse.json({ released: true, replayed: false, exportId, writerSectionUid, episodeNumber: binding.episodeNumber });
}
