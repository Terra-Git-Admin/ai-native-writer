import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { studioWorkspaces, users } from "@/lib/db/schema";

export async function GET() {
  const session = await auth();
  if (!session?.user || session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const rows = await db
    .select({
      id: studioWorkspaces.id,
      scope: studioWorkspaces.scope,
      documentId: studioWorkspaces.documentId,
      title: studioWorkspaces.title,
      status: studioWorkspaces.status,
      ownerId: studioWorkspaces.ownerId,
      ownerName: users.name,
      ownerEmail: users.email,
      updatedAt: studioWorkspaces.updatedAt,
      lastMessageAt: studioWorkspaces.lastMessageAt,
    })
    .from(studioWorkspaces)
    .innerJoin(users, eq(users.id, studioWorkspaces.ownerId))
    .orderBy(desc(studioWorkspaces.updatedAt));
  return NextResponse.json(rows);
}
