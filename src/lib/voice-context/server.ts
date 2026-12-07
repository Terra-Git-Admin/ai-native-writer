import { eq } from "drizzle-orm";

import { tiptapJsonToTagged } from "@/lib/ai/context-engine";
import { db } from "@/lib/db";
import { tabs } from "@/lib/db/schema";
import { contentHash } from "@/lib/saveTrace";

import type { VoiceTargetCatalogItem, VoiceTranscriptSegment } from "./contracts";

export const STORY_VOICE_CONTEXT = "story_context" as const;
export const PLOT_LAB_VOICE_CONTEXT = "plot_lab_feedback" as const;
export type WriterVoiceContext = typeof STORY_VOICE_CONTEXT | typeof PLOT_LAB_VOICE_CONTEXT;
export const LOCAL_STAGING_RECORDER = "https://stage-plotos-backend.plotpix.ai";

export function recorderBaseUrl() {
  const configured = process.env.WRITER_RECORDER_BASE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  return process.env.BYPASS_AUTH === "true" ? LOCAL_STAGING_RECORDER : null;
}

export function recorderIds(documentId: string, context: WriterVoiceContext = STORY_VOICE_CONTEXT) {
  return {
    scriptId: `writer_${documentId}`,
    episodeId: `notes_${context}`,
  };
}

export async function readRecorderResponse(response: Response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { error: text.slice(0, 500) };
  }
}

export async function fetchRecorderTake(documentId: string, email: string, takeId?: string) {
  const baseUrl = recorderBaseUrl();
  if (!baseUrl) throw new Error("Voice transcription backend is not configured.");
  const { scriptId, episodeId } = recorderIds(documentId);
  const path = takeId
    ? `/meeting-records/take/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}/${encodeURIComponent(takeId)}`
    : `/meeting-records/${encodeURIComponent(scriptId)}/${encodeURIComponent(episodeId)}`;
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { email },
    cache: "no-store",
  });
  const payload = await readRecorderResponse(response);
  if (!response.ok) {
    throw new Error(payload?.message || payload?.error || "Recorder status check failed.");
  }
  return payload?.data ?? null;
}

export function normalizeVoiceSegments(raw: unknown, transcript: string): VoiceTranscriptSegment[] {
  if (Array.isArray(raw)) {
    const normalized = raw.flatMap((item, index) => {
      if (!item || typeof item !== "object") return [];
      const value = item as Record<string, unknown>;
      const text = typeof value.text === "string" ? value.text.trim() : "";
      if (!text) return [];
      const startMs = Number(value.startMs ?? value.start_ms ?? 0);
      const endMs = Number(value.endMs ?? value.end_ms ?? startMs);
      return [{
        id: `seg_${index + 1}`,
        startMs: Number.isFinite(startMs) ? Math.max(0, startMs) : 0,
        endMs: Number.isFinite(endMs) ? Math.max(0, endMs) : 0,
        text,
      }];
    });
    if (normalized.length > 0) return normalized;
  }
  return [{ id: "seg_1", startMs: 0, endMs: 0, text: transcript.trim() }];
}

export async function buildStoryVoiceTargets(documentId: string): Promise<VoiceTargetCatalogItem[]> {
  const rows = await db
    .select({ id: tabs.id, type: tabs.type, title: tabs.title, content: tabs.content })
    .from(tabs)
    .where(eq(tabs.documentId, documentId));
  const allowed = new Map([
    ["series_overview", "source_notes"],
    ["characters", "characters"],
    ["locations", "locations"],
  ] as const);
  return rows.flatMap((tab) => {
    const kind = allowed.get(tab.type as "series_overview" | "characters" | "locations");
    if (!kind) return [];
    return [{
      targetRef: `tab:${tab.id}`,
      kind,
      label: tab.type === "series_overview" ? "Summary" : tab.title,
      stableLocator: `tabType:${tab.type}`,
      baselineHash: contentHash(tab.content ?? ""),
      currentTaggedText: tiptapJsonToTagged(tab.content ?? null).slice(0, 60_000),
      containsCommentMarks: (tab.content ?? "").includes("commentMark"),
    }];
  });
}
