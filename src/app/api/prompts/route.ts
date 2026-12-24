import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { prompts } from "@/lib/db/schema";
import { seedPromptsFromCode } from "@/lib/ai/seed-prompts";
import { PITCH_LAB_TASTE_BRIEF_PROMPT_ID } from "@/lib/ai/pitch-lab-framework";
import { RETIRED_PROMPT_IDS } from "@/lib/feature-lifecycle";

function visiblePromptsForSession<T extends { id: string }>(
  rows: T[],
  session: { user?: { role?: string } } | null
): T[] {
  const activeRows = rows.filter((row) => !RETIRED_PROMPT_IDS.has(row.id));
  if (session?.user?.role === "admin") return activeRows;
  return activeRows.filter((row) => row.id !== PITCH_LAB_TASTE_BRIEF_PROMPT_ID);
}

// GET /api/prompts — list all prompts (readable by everyone)
export async function GET() {
  const session = await auth();
  if (!session?.user || session.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Always seed if the table is empty — guards against stale GCS backups
  // that predate the prompts table, and against the in-memory `seeded` flag
  // surviving a DB wipe mid-run.
  const all = await db.select().from(prompts);
  if (all.length === 0) {
    await seedPromptsFromCode();
    const reseeded = await db.select().from(prompts);
    return NextResponse.json(visiblePromptsForSession(reseeded, session));
  }

  return NextResponse.json(visiblePromptsForSession(all, session));
}

// PUT /api/prompts — update a prompt (admin only)
export async function PUT(req: Request) {
  void req;
  return NextResponse.json(
    { error: "Prompts are managed in code and cannot be edited here.", code: "READ_ONLY_REGISTRY" },
    { status: 405, headers: { Allow: "GET" } }
  );
}
