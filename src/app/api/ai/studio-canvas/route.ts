import { createHash } from "node:crypto";
import { generateText, Output } from "ai";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { getAIModel, getReasoningProviderOptions } from "@/lib/ai/providers";
import { AI_STUDIO_CANVAS_PROMPT_VERSION, AI_STUDIO_CANVAS_SYSTEM_PROMPT } from "@/lib/ai/prompts";
import { removeInconsistentSetupPayoffLinks, studioCanvasGenerationSchema, validateStudioCanvasGeneration } from "@/lib/ai/studio-canvas";
import type { StudioContextSourceSnapshot } from "@/lib/ai/studio-conversation";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({})) as {
    documentId?: string;
    modelId?: string;
    messages?: Array<{ role: "user" | "assistant"; content: string }>;
    sources?: StudioContextSourceSnapshot[];
    contextFingerprint?: string;
  };
  const document = body.documentId
    ? await db.query.documents.findFirst({ where: eq(documents.id, body.documentId) })
    : null;
  if (!document || document.ownerId !== session.user.id) {
    return NextResponse.json({ error: "Document not found." }, { status: 404 });
  }
  const sources = Array.isArray(body.sources)
    ? body.sources.filter((source) =>
        source && typeof source.id === "string" && typeof source.title === "string" &&
        typeof source.content === "string" && source.content.trim() &&
        (source.type === "document_tab" || source.type === "attachment") &&
        typeof source.contentVersion === "string",
      )
    : [];
  if (!sources.length) {
    return NextResponse.json({ error: "Add Microdrama Plots or Predefined Episodes to create a story map." }, { status: 400 });
  }
  if (!Array.isArray(body.messages) || !body.messages.length) {
    return NextResponse.json({ error: "A story map request is required." }, { status: 400 });
  }
  const modelId = body.modelId && /^(?:gemini-|gpt-)/.test(body.modelId)
    ? body.modelId
    : "gemini-3.1-pro-preview";
  const promptHash = createHash("sha256").update(AI_STUDIO_CANVAS_SYSTEM_PROMPT).digest("hex");
  const requestHash = createHash("sha256")
    .update(JSON.stringify({ system: AI_STUDIO_CANVAS_SYSTEM_PROMPT, messages: body.messages }))
    .digest("hex");
  try {
    const result = await generateText({
      model: await getAIModel(modelId, true),
      system: AI_STUDIO_CANVAS_SYSTEM_PROMPT,
      messages: body.messages,
      output: Output.object({ schema: studioCanvasGenerationSchema, name: "studio_story_analysis_canvas" }),
      providerOptions: getReasoningProviderOptions(modelId, true),
    });
    const canvas = validateStudioCanvasGeneration(removeInconsistentSetupPayoffLinks(result.output), {
      sourceFingerprint: body.contextFingerprint || createHash("sha256").update(JSON.stringify(sources)).digest("hex"),
      sources,
    });
    return NextResponse.json({
      canvas,
      modelId,
      requestHash,
      promptProvenance: {
        id: "studio_canvas",
        version: AI_STUDIO_CANVAS_PROMPT_VERSION,
        source: "code",
        hash: promptHash,
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Story map generation failed." }, { status: 422 });
  }
}
