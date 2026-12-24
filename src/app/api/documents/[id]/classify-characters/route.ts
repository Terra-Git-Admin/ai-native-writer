import { generateText } from "ai";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  applyProductionClassifications,
  isProductionKind,
  isProductionRole,
  isProductionTier,
  parseProductionClassificationOutput,
  validateProductionClassifications,
  type NamedProductionClassification,
} from "@/lib/character-production-classification";
import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { CHARACTER_PRODUCTION_CLASSIFICATION_PROMPT } from "@/lib/ai/prompts";
import { getAIModel } from "@/lib/ai/providers";
import { db } from "@/lib/db";
import { documents, prompts, tabs } from "@/lib/db/schema";
import { parseCharacterEntities, parseEpisodeHeading } from "@/lib/export/tiptap-parser";

function plottedEpisodeNumbers(tagged: string): Set<number> {
  const numbers = new Set<number>();
  for (const line of tagged.split("\n")) {
    const heading = line.match(/^\[H[123]\]\s*(.+)$/i);
    const episode = heading ? parseEpisodeHeading(heading[1].trim()) : null;
    if (episode) numbers.add(episode.episodeNumber);
  }
  return numbers;
}

function classificationsFromBody(value: unknown): NamedProductionClassification[] | null {
  if (!Array.isArray(value)) return null;
  const parsed: NamedProductionClassification[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const classification = row.classification as Record<string, unknown> | undefined;
    if (
      typeof row.name !== "string" ||
      !classification ||
      typeof classification.tier !== "string" ||
      typeof classification.role !== "string" ||
      typeof classification.kind !== "string" ||
      !isProductionTier(classification.tier) ||
      !isProductionRole(classification.role) ||
      !isProductionKind(classification.kind) ||
      !(
        classification.introducedEpisode === null ||
        (typeof classification.introducedEpisode === "number" &&
          Number.isInteger(classification.introducedEpisode) &&
          classification.introducedEpisode > 0)
      )
    ) {
      return null;
    }
    parsed.push({
      name: row.name,
      classification: {
        tier: classification.tier,
        role: classification.role,
        kind: classification.kind,
        introducedEpisode: classification.introducedEpisode,
      },
    });
  }
  return parsed;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const document = await db.query.documents.findFirst({
    where: eq(documents.id, id),
    columns: { ownerId: true },
  });
  if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (document.ownerId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = body.action === "apply" ? "apply" : "preview";
  const rows = await db.query.tabs.findMany({
    where: eq(tabs.documentId, id),
    columns: { id: true, type: true, content: true, updatedAt: true },
  });
  const charactersTab = rows.find((tab) => tab.type === "characters");
  const plotsTab = rows.find((tab) => tab.type === "microdrama_plots");
  const researchTab = rows.find((tab) => tab.type === "series_overview");
  if (!charactersTab || !plotsTab) {
    return NextResponse.json({ error: "Characters or Microdrama Plots tab is missing." }, { status: 409 });
  }

  const characters = parseCharacterEntities(charactersTab.content);
  if (characters.length === 0) {
    return NextResponse.json({ error: "Add Character entries before classifying them." }, { status: 409 });
  }
  const characterNames = characters.map((character) => character.name);

  if (action === "apply") {
    const baselineUpdatedAt = typeof body.baselineUpdatedAt === "string" ? body.baselineUpdatedAt : "";
    if (charactersTab.updatedAt.toISOString() !== baselineUpdatedAt) {
      return NextResponse.json(
        { error: "Characters changed after the preview. Generate a fresh preview before applying." },
        { status: 409 }
      );
    }
    const classifications = classificationsFromBody(body.classifications);
    if (!classifications) {
      return NextResponse.json({ error: "Invalid classification payload." }, { status: 400 });
    }
    const errors = validateProductionClassifications(classifications, characterNames);
    if (errors.length > 0) return NextResponse.json({ error: errors.join(" "), errors }, { status: 422 });

    const applied = applyProductionClassifications(charactersTab.content, classifications);
    if (applied.updatedNames.length !== characterNames.length) {
      return NextResponse.json(
        { error: "Not every Character entry could be matched. Refresh the tab and preview again." },
        { status: 409 }
      );
    }
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    await db
      .update(tabs)
      .set({ content: applied.contentJson, updatedAt: now })
      .where(and(eq(tabs.id, charactersTab.id), eq(tabs.documentId, id)));
    await db.update(documents).set({ updatedAt: now }).where(eq(documents.id, id));
    return NextResponse.json({ applied: applied.updatedNames });
  }

  const plotsTagged = tiptapJsonToTagged(plotsTab.content ?? null);
  const availableEpisodes = plottedEpisodeNumbers(plotsTagged);
  const missingEpisodes = Array.from({ length: 8 }, (_, index) => index + 1).filter(
    (episode) => !availableEpisodes.has(episode)
  );
  if (missingEpisodes.length > 0) {
    return NextResponse.json(
      { error: `Production classification requires plotted Episodes 1-8. Missing: ${missingEpisodes.join(", ")}.` },
      { status: 409 }
    );
  }

  const storedPrompt = await db.query.prompts.findFirst({
    where: eq(prompts.id, "character_production_classification"),
  });
  const model = await getAIModel("gemini-3.1-flash-lite-preview");
  const { text } = await generateText({
    model,
    system: storedPrompt?.content || CHARACTER_PRODUCTION_CLASSIFICATION_PROMPT,
    prompt: `## Existing Character Entries\n${tipTapCharacterHeadings(characterNames)}\n\n## Characters Tab\n${tipTapOrNone(charactersTab.content)}\n\n## Microdrama Plots\n${plotsTagged}\n\n## Original Research\n${tipTapOrNone(researchTab?.content ?? null)}`,
  });
  const classifications = parseProductionClassificationOutput(text);
  const errors = validateProductionClassifications(classifications, characterNames);
  if (errors.length > 0) {
    return NextResponse.json(
      { error: "The generated classification failed validation.", errors },
      { status: 422 }
    );
  }

  return NextResponse.json({
    classifications,
    baselineUpdatedAt: charactersTab.updatedAt.toISOString(),
  });
}

function tipTapCharacterHeadings(names: string[]): string {
  return names.map((name) => `[H2] ${name}`).join("\n");
}

function tipTapOrNone(contentJson: string | null): string {
  return tiptapJsonToTagged(contentJson ?? null) || "(none)";
}
