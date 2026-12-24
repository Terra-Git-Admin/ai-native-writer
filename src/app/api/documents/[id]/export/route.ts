import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { comicDashEpisodeBindings, comicDashExportEpisodeReleases, documents, handoffExports } from "@/lib/db/schema";
import { asc, desc, eq } from "drizzle-orm";
import { buildExport, EpisodeAlreadyHandedOffError } from "@/lib/export/writer-export";
import { logEvent } from "@/lib/saveTrace";

function getPublicBaseUrl(req: Request): string {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL;
  }

  const forwardedHost = req.headers.get("x-forwarded-host");
  const forwardedProto = req.headers.get("x-forwarded-proto") ?? "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }

  return new URL(req.url).origin;
}

function parseEpisodeRange(body: unknown):
  | { episodeRange?: { from: number; to: number }; error?: never }
  | { episodeRange?: never; error: string } {
  if (!body || typeof body !== "object") return {};
  const value = (body as { episodeRange?: unknown }).episodeRange;
  if (value == null) return {};
  if (typeof value !== "object") {
    return { error: "Episode range must be an object" };
  }

  const rawRange = value as { from?: unknown; to?: unknown };
  const from = Number(rawRange.from);
  const to = Number(rawRange.to);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < 1) {
    return { error: "Episode range must use positive whole numbers" };
  }
  if (from > to) {
    return { error: "Start episode must be before end episode" };
  }

  return { episodeRange: { from, to } };
}

// GET /api/documents/[id]/export
// Returns only durable handoff ownership metadata. It never exposes export payloads.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const doc = await db.query.documents.findFirst({ where: eq(documents.id, id) });
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (doc.ownerId !== session.user.id && session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const [bindings, releases, exports] = await Promise.all([
    db.query.comicDashEpisodeBindings.findMany({
      where: eq(comicDashEpisodeBindings.documentId, id),
      orderBy: [asc(comicDashEpisodeBindings.episodeNumber)],
      columns: { episodeNumber: true, writerSectionUid: true, importBatchId: true, handoffStatus: true },
    }),
    db.query.comicDashExportEpisodeReleases.findMany({
      where: eq(comicDashExportEpisodeReleases.documentId, id),
      orderBy: [asc(comicDashExportEpisodeReleases.episodeNumber)],
    }),
    db.query.handoffExports.findMany({
      where: eq(handoffExports.documentId, id),
      orderBy: [desc(handoffExports.createdAt)],
    }),
  ]);
  const bindingByKey = new Map(bindings.map((entry) => [`${entry.importBatchId}:${entry.writerSectionUid}`, entry]));
  const releaseByKey = new Map(releases.map((entry) => [`${entry.exportId}:${entry.writerSectionUid}`, entry]));
  const now = Date.now();
  const exportBatches = exports.flatMap((entry) => {
    try {
      const payload = JSON.parse(entry.exportJson) as {
        predefinedEpisodes?: { items?: Array<{ writerSectionUid?: unknown; writerItemNumber?: unknown; title?: unknown; writerItemNameAtImport?: unknown }> };
      };
      const items = payload.predefinedEpisodes?.items;
      if (!Array.isArray(items)) return [];
      return [{
        exportId: entry.id,
        exportUrl: `${getPublicBaseUrl(req)}/api/export/${entry.id}`,
        createdAt: entry.createdAt.toISOString(),
        expiresAt: entry.expiresAt.toISOString(),
        linkActive: entry.expiresAt.getTime() > now,
        episodes: items.flatMap((item) => {
          if (typeof item.writerSectionUid !== "string" || !Number.isInteger(Number(item.writerItemNumber))) return [];
          const key = `${entry.id}:${item.writerSectionUid}`;
          const binding = bindingByKey.get(key);
          const release = releaseByKey.get(key);
          return [{
            writerSectionUid: item.writerSectionUid,
            episodeNumber: Number(item.writerItemNumber),
            title: typeof item.title === "string" ? item.title : typeof item.writerItemNameAtImport === "string" ? item.writerItemNameAtImport : "",
            state: release ? "released" : binding?.handoffStatus ?? "unbound",
            releasedAt: release?.releasedAt.toISOString() ?? null,
          }];
        }),
      }];
    } catch {
      return [];
    }
  });
  return NextResponse.json({ handedOffEpisodes: bindings, exportBatches }, { headers: { "Cache-Control": "no-store" } });
}

// POST /api/documents/[id]/export
// Creates a handoff export link for a document. Auth required, owner/admin only.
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
  if (doc.ownerId !== session.user.id && session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const rangeResult = parseEpisodeRange(body);
  if (rangeResult.error) {
    return NextResponse.json({ error: rangeResult.error }, { status: 400 });
  }

  const startedAt = Date.now();
  logEvent("export.route.start", {
    docId: id,
    userId: session.user.id,
    mode: "saved_snapshot",
    episodeRange: rangeResult.episodeRange ?? null,
  });

  try {
    const result = await buildExport(
      id,
      doc.title,
      session.user.id,
      getPublicBaseUrl(req),
      { episodeRange: rangeResult.episodeRange }
    );
    const payloadBytes = JSON.stringify(result.export).length;

    logEvent("export.route.ok", {
      docId: id,
      userId: session.user.id,
      exportId: result.exportId,
      mode: "saved_snapshot",
      episodeRange: result.export.episodeRange,
      elapsedMs: Date.now() - startedAt,
      payloadBytes,
      predefinedUpdatedAt: result.export.predefinedEpisodes.updatedAt,
    });

    return NextResponse.json({
      exportId: result.exportId,
      exportUrl: result.exportUrl,
      preview: {
        hasTitle: result.export.series.title.trim().length > 0,
        episodes: result.export.episodeRange?.selectedEpisodes ?? 0,
        hasSummary: result.export.series.summary.trim().length > 0,
        hasLogline: result.export.series.logline.trim().length > 0,
        episodeRange: result.export.episodeRange,
        payloadBytes,
      },
    });
  } catch (err) {
    logEvent("export.route.fail", {
      docId: id,
      userId: session.user.id,
      mode: "saved_snapshot",
      episodeRange: rangeResult.episodeRange ?? null,
      elapsedMs: Date.now() - startedAt,
      err: err instanceof Error ? err.message : String(err),
    });
    if (err instanceof EpisodeAlreadyHandedOffError) {
      return NextResponse.json({
        error: err.message,
        code: err.code,
        episodeNumbers: err.episodeNumbers,
      }, { status: 409 });
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : "Export failed" }, { status: 500 });
  }
}
