import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  createStudioRun,
  StudioRunBlockedError,
  StudioWorkspaceNotFoundError,
  type StudioRunRequest,
} from "@/lib/ai/studio-runtime";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({})) as {
    workspaceId?: string;
    modelId?: string;
    thinking?: boolean;
    idempotencyKey?: string;
    request?: StudioRunRequest;
  };
  if (!body.workspaceId || !body.idempotencyKey || !body.request?.userContent?.trim() || !body.request.messages?.length) {
    return NextResponse.json({ error: "workspaceId, idempotencyKey, and request are required" }, { status: 400 });
  }
  try {
    const result = await createStudioRun({
      workspaceId: body.workspaceId,
      userId: session.user.id,
      modelId: body.modelId || "gemini-3.1-pro-preview",
      thinking: Boolean(body.thinking),
      idempotencyKey: body.idempotencyKey,
      request: body.request,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof StudioRunBlockedError) {
      return NextResponse.json({ error: error.message, runId: error.runId }, { status: 409 });
    }
    if (error instanceof StudioWorkspaceNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
