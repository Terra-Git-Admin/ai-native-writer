import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { approvePredefinedBulkRun, PredefinedBulkError } from "@/lib/predefined-bulk/service";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string; runId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, runId } = await params;
  try {
    const run = await approvePredefinedBulkRun(id, runId, session.user.id);
    return NextResponse.json({ run });
  } catch (error) {
    if (error instanceof PredefinedBulkError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not approve the staged batch." },
      { status: 500 }
    );
  }
}
