import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getOrCreateDocumentStudioWorkspace,
  StudioWorkspaceNotFoundError,
} from "@/lib/ai/studio-runtime";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ documentId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { documentId } = await params;
    return NextResponse.json(
      await getOrCreateDocumentStudioWorkspace(documentId, session.user.id)
    );
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
