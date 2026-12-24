import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { studioWorkspaces } from "@/lib/db/schema";
import { createGlobalStudioWorkspace } from "@/lib/ai/studio-runtime";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = await db
    .select()
    .from(studioWorkspaces)
    .where(eq(studioWorkspaces.ownerId, session.user.id))
    .orderBy(desc(studioWorkspaces.updatedAt));
  return NextResponse.json(rows.filter((row) => row.scope === "global"));
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const workspace = await createGlobalStudioWorkspace(
    session.user.id,
    typeof body.title === "string" ? body.title : undefined
  );
  return NextResponse.json(workspace, { status: 201 });
}
