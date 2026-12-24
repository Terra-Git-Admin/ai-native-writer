import { NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { studioMessages, studioWorkspaces } from "@/lib/db/schema";
import { getOwnedStudioWorkspace, StudioWorkspaceNotFoundError } from "@/lib/ai/studio-runtime";

async function messageContext(params: Promise<{ id: string; messageId: string }>) {
  const session = await auth();
  if (!session?.user?.id) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { id, messageId } = await params;
  try {
    const workspace = await getOwnedStudioWorkspace(id, session.user.id);
    if (workspace.activeRunId) return { error: NextResponse.json({ error: "Stop the active response before changing history" }, { status: 409 }) };
    const messages = await db.select().from(studioMessages).where(eq(studioMessages.workspaceId, id)).orderBy(asc(studioMessages.createdAt));
    const index = messages.findIndex((message) => message.id === messageId);
    if (index < 0) return { error: NextResponse.json({ error: "Message not found" }, { status: 404 }) };
    return { id, messageId, messages, index };
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
    throw error;
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const result = await messageContext(params);
  if ("error" in result) return result.error;
  const body = await req.json().catch(() => ({}));
  const content = typeof body.content === "string" ? body.content.trim().slice(0, 100_000) : "";
  if (!content) return NextResponse.json({ error: "Message content is required" }, { status: 400 });
  const laterIds = result.messages.slice(result.index + 1).map((message) => message.id);
  const now = new Date();
  db.transaction((tx) => {
    if (laterIds.length) tx.delete(studioMessages).where(inArray(studioMessages.id, laterIds)).run();
    tx.update(studioMessages).set({ content, editedAt: now }).where(eq(studioMessages.id, result.messageId)).run();
    tx.update(studioWorkspaces).set({ updatedAt: now, lastMessageAt: now }).where(eq(studioWorkspaces.id, result.id)).run();
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; messageId: string }> }) {
  const result = await messageContext(params);
  if ("error" in result) return result.error;
  const deleteIds = result.messages.slice(result.index).map((message) => message.id);
  db.transaction((tx) => {
    if (deleteIds.length) tx.delete(studioMessages).where(inArray(studioMessages.id, deleteIds)).run();
    tx.update(studioWorkspaces).set({
      updatedAt: new Date(),
      lastMessageAt: result.index > 0 ? new Date(result.messages[result.index - 1].createdAt) : null,
    }).where(eq(studioWorkspaces.id, result.id)).run();
  });
  return NextResponse.json({ ok: true });
}
