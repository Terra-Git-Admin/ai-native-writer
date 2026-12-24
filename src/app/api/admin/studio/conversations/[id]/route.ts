import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { studioMessages, studioRuns, studioWorkspaces } from "@/lib/db/schema";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await params;
  const workspace = await db.query.studioWorkspaces.findFirst({
    where: eq(studioWorkspaces.id, id),
  });
  if (!workspace) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [messages, runs] = await Promise.all([
    db.select().from(studioMessages).where(eq(studioMessages.workspaceId, id)).orderBy(asc(studioMessages.createdAt)),
    db.select().from(studioRuns).where(eq(studioRuns.workspaceId, id)).orderBy(asc(studioRuns.createdAt)),
  ]);
  return NextResponse.json({ workspace, messages, runs });
}
