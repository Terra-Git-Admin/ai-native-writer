import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { documents, tabs } from "@/lib/db/schema";
import { isRecoveryOnlyTabType } from "@/lib/feature-lifecycle";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const document = await db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { id: true, title: true, ownerId: true },
  });
  if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const rows = await db
    .select({
      id: tabs.id,
      title: tabs.title,
      type: tabs.type,
      content: tabs.content,
      updatedAt: tabs.updatedAt,
    })
    .from(tabs)
    .where(eq(tabs.documentId, id))
    .orderBy(tabs.position);

  return NextResponse.json({
    document,
    tabs: rows.filter((row) => isRecoveryOnlyTabType(row.type)),
  });
}
