import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cancelStudioRun, StudioWorkspaceNotFoundError } from "@/lib/ai/studio-runtime";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    return NextResponse.json({ ok: await cancelStudioRun(id, session.user.id) });
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    throw error;
  }
}
