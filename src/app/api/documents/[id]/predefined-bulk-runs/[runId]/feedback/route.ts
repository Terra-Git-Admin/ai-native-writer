import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  createPredefinedBulkFeedbackRun,
  inferPredefinedBulkFeedbackTargets,
  PredefinedBulkError,
} from "@/lib/predefined-bulk/service";

function errorResponse(error: unknown) {
  if (error instanceof PredefinedBulkError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : "Could not process bulk feedback." },
    { status: 500 }
  );
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; runId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, runId } = await params;
  const body = await req.json().catch(() => ({})) as {
    feedback?: unknown;
    confirmedEpisodeNumbers?: unknown;
  };
  if (typeof body.feedback !== "string" || !body.feedback.trim()) {
    return NextResponse.json({ error: "feedback is required." }, { status: 400 });
  }
  try {
    if (!Array.isArray(body.confirmedEpisodeNumbers)) {
      const inference = await inferPredefinedBulkFeedbackTargets({
        documentId: id,
        userId: session.user.id,
        sourceRunId: runId,
        feedback: body.feedback,
      });
      return NextResponse.json({ inference });
    }
    const confirmedEpisodeNumbers = body.confirmedEpisodeNumbers.filter(
      (value): value is number => typeof value === "number" && Number.isInteger(value)
    );
    const run = await createPredefinedBulkFeedbackRun({
      documentId: id,
      userId: session.user.id,
      sourceRunId: runId,
      feedback: body.feedback,
      confirmedEpisodeNumbers,
    });
    return NextResponse.json({ run }, { status: 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
