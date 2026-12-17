import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { authorizePlotLabV2, plotLabErrorResponse } from "@/lib/plot-lab-v2/route-support";
import { compileSeasonPlanSource } from "@/lib/plot-lab-v2/season-plan-source";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const { id: documentId } = await params;
  const authorization = await authorizePlotLabV2(session, documentId);
  if (!authorization.ok) return authorization.response;

  try {
    const source = compileSeasonPlanSource(db, documentId);
    return NextResponse.json({
      orientation: source.orientation,
      canonicalBoundary: source.latestPlottedEpisode ?? 0,
      continuationEpisode: source.continuationEpisode,
      canonicalEpisodeNumbers: source.canonicalEpisodes.map((episode) => episode.number),
      canonicalPlotIssues: source.canonicalPlotIssues,
      monetizationEpisode: source.monetizationEpisode,
      canonicalPlotsHash: source.receipt.canonicalPlotsHash,
    });
  } catch (error) {
    return plotLabErrorResponse(error);
  }
}
