import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  contentTextSnapshots,
  studioContextRefs,
  studioMessages,
  studioRuns,
  studioWorkspaces,
} from "@/lib/db/schema";
import { getOwnedStudioWorkspace, StudioWorkspaceNotFoundError } from "@/lib/ai/studio-runtime";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const workspace = await getOwnedStudioWorkspace(id, session.user.id);
    if (workspace.scope !== "document") {
      return NextResponse.json({ error: "Global conversations are preserved; create a new one instead." }, { status: 400 });
    }
    const active = await db.query.studioRuns.findFirst({
      where: and(eq(studioRuns.workspaceId, id), inArray(studioRuns.status, ["pending", "running"])),
    });
    if (active) return NextResponse.json({ error: "Stop the active response before resetting Studio." }, { status: 409 });
    const messageIds = (await db.select({ id: studioMessages.id }).from(studioMessages).where(eq(studioMessages.workspaceId, id))).map((item) => item.id);
    db.transaction((tx) => {
      if (messageIds.length) {
        tx.update(contentTextSnapshots)
          .set({ snapshotStatus: "abandoned_by_reset" })
          .where(and(eq(contentTextSnapshots.sourceSurface, "ai_studio"), inArray(contentTextSnapshots.labTurnId, messageIds)))
          .run();
      }
      tx.delete(studioRuns).where(eq(studioRuns.workspaceId, id)).run();
      tx.delete(studioMessages).where(eq(studioMessages.workspaceId, id)).run();
      tx.delete(studioContextRefs).where(eq(studioContextRefs.workspaceId, id)).run();
      tx.update(studioWorkspaces).set({
        draftText: "",
        instructions: "",
        instructionsLocked: false,
        activeRunId: null,
        lastMessageAt: null,
        updatedAt: new Date(),
      }).where(eq(studioWorkspaces.id, id)).run();
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw error;
  }
}
