import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { DrizzlePlotLabRepository } from "@/lib/plot-lab-v2/repository";
import { authorizePlotLabV2, plotLabErrorResponse } from "@/lib/plot-lab-v2/route-support";
import { buildPlotLabSessionExport, type PlotLabClientEvent } from "@/lib/plot-lab-v2/season-plan-export";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth(); const { id: documentId } = await params;
  const authorization = await authorizePlotLabV2(session, documentId); if (!authorization.ok) return authorization.response;
  try {
    const body = await request.json().catch(() => ({})) as { sessionId?: string; clientEvents?: PlotLabClientEvent[] };
    const active = await new DrizzlePlotLabRepository(db).getActiveSession(documentId, authorization.userId, authorization.isAdmin);
    const sessionId = body.sessionId ?? active?.sessionId; if (!sessionId) return NextResponse.json({ error: "No Plot Lab session is available to export." }, { status: 404 });
    const clientEvents = Array.isArray(body.clientEvents) ? body.clientEvents.filter((event) => event && typeof event.event === "string" && typeof event.ts === "string").slice(-500) : [];
    const payload = buildPlotLabSessionExport({ database: db, documentId, sessionId, clientEvents });
    const stamp = payload.exportedAt.replace(/[:.]/g, "-");
    return new NextResponse(JSON.stringify(payload, null, 2), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="plot-lab-test-session-${sessionId.slice(0, 8)}-${stamp}.json"`, "Cache-Control": "no-store" } });
  } catch (error) { return plotLabErrorResponse(error); }
}
