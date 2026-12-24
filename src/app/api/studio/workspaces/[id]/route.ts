import { NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  documents,
  studioContextRefs,
  studioMessages,
  studioRuns,
  studioWorkspaces,
  tabs,
} from "@/lib/db/schema";
import {
  getOwnedStudioWorkspace,
  StudioWorkspaceNotFoundError,
} from "@/lib/ai/studio-runtime";
import { nanoid } from "nanoid";
import { isRecoveryOnlyTabType } from "@/lib/feature-lifecycle";

async function owned(id: string, userId: string) {
  try {
    return await getOwnedStudioWorkspace(id, userId);
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) return null;
    throw error;
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const workspace = await owned(id, session.user.id);
  if (!workspace) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [messages, refs, activeRun] = await Promise.all([
    db.select().from(studioMessages).where(eq(studioMessages.workspaceId, id)).orderBy(asc(studioMessages.createdAt)),
    db
      .select({
        id: studioContextRefs.id,
        documentId: studioContextRefs.documentId,
        documentTitle: documents.title,
        tabId: studioContextRefs.tabId,
        tabTitle: tabs.title,
        tabType: tabs.type,
        content: tabs.content,
        updatedAt: tabs.updatedAt,
      })
      .from(studioContextRefs)
      .innerJoin(documents, eq(documents.id, studioContextRefs.documentId))
      .innerJoin(tabs, eq(tabs.id, studioContextRefs.tabId))
      .where(eq(studioContextRefs.workspaceId, id)),
    workspace.activeRunId
      ? db.query.studioRuns.findFirst({ where: eq(studioRuns.id, workspace.activeRunId) })
      : Promise.resolve(undefined),
  ]);
  return NextResponse.json({ workspace, messages, contextRefs: refs, activeRun });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const workspace = await owned(id, session.user.id);
  if (!workspace) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const changes: Partial<typeof studioWorkspaces.$inferInsert> = { updatedAt: new Date() };
  if (typeof body.draftText === "string") changes.draftText = body.draftText.slice(0, 100_000);
  if (typeof body.instructions === "string") changes.instructions = body.instructions.slice(0, 20_000);
  if (typeof body.instructionsLocked === "boolean") changes.instructionsLocked = body.instructionsLocked;
  if (workspace.scope === "global" && typeof body.title === "string" && body.title.trim()) {
    changes.title = body.title.trim().slice(0, 120);
  }
  if (workspace.scope === "global" && (body.status === "active" || body.status === "archived")) {
    changes.status = body.status;
  }
  await db.update(studioWorkspaces).set(changes).where(eq(studioWorkspaces.id, id));

  if (Array.isArray(body.contextTabIds)) {
    const ids: string[] = Array.from(
      new Set<string>(
        (body.contextTabIds as unknown[]).filter(
          (value: unknown): value is string => typeof value === "string"
        )
      )
    );
    const selected = ids.length
      ? await db
          .select({ tabId: tabs.id, tabType: tabs.type, documentId: tabs.documentId, ownerId: documents.ownerId, archivedAt: documents.archivedAt })
          .from(tabs)
          .innerJoin(documents, eq(documents.id, tabs.documentId))
          .where(inArray(tabs.id, ids))
      : [];
    const containsUnavailable = selected.some((item) =>
      isRecoveryOnlyTabType(item.tabType) ||
      (workspace.scope === "document"
        ? item.documentId !== workspace.documentId
        : Boolean(item.archivedAt && item.ownerId !== session.user.id))
    );
    if (selected.length !== ids.length || containsUnavailable) {
      return NextResponse.json({ error: "One or more context tabs are unavailable" }, { status: 403 });
    }
    db.transaction((tx) => {
      tx.delete(studioContextRefs).where(eq(studioContextRefs.workspaceId, id)).run();
      if (selected.length) {
        tx.insert(studioContextRefs).values(selected.map((item) => ({
          id: nanoid(12),
          workspaceId: id,
          documentId: item.documentId,
          tabId: item.tabId,
          addedBy: session.user.id,
          addedAt: new Date(),
        }))).run();
      }
    });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const workspace = await owned(id, session.user.id);
  if (!workspace || workspace.scope !== "global") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const active = await db.query.studioRuns.findFirst({
    where: and(eq(studioRuns.workspaceId, id), inArray(studioRuns.status, ["pending", "running"])),
  });
  if (active) return NextResponse.json({ error: "Stop the active response before deleting" }, { status: 409 });
  await db.delete(studioWorkspaces).where(eq(studioWorkspaces.id, id));
  return NextResponse.json({ ok: true });
}
