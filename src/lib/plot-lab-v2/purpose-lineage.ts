import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { contentLineages, contentTextSnapshots } from "@/lib/db/schema";
import { captureTextSnapshot } from "@/lib/lineage/content-lineage";
import { logEvent } from "@/lib/saveTrace";
import type { PlotLabConnectedBatch } from "@/lib/plot-lab-v2/contracts";

export async function capturePurposeBatchLineage(input: {
  documentId: string;
  createdBy: string;
  sessionId: string;
  jobId: string;
  batch: PlotLabConnectedBatch;
  modelId: string;
  mutationKind?: string;
  promptVersions?: Record<string, string>;
}): Promise<{ captured: number; skipped: number; failed: number }> {
  let captured = 0;
  let skipped = 0;
  let failed = 0;

  for (const [positionIndex, unit] of input.batch.units.entries()) {
    try {
      const sectionUid = `${input.sessionId}:episode:${unit.number}`;
      const lineage = await db
        .select({ id: contentLineages.id })
        .from(contentLineages)
        .where(and(
          eq(contentLineages.documentId, input.documentId),
          eq(contentLineages.artifactType, "plot_lab_plot"),
          eq(contentLineages.sectionUid, sectionUid)
        ))
        .limit(1);
      const parent = lineage[0]
        ? await db
            .select({ id: contentTextSnapshots.id })
            .from(contentTextSnapshots)
            .where(eq(contentTextSnapshots.lineageId, lineage[0].id))
            .orderBy(desc(contentTextSnapshots.createdAt))
            .limit(1)
        : [];
      const result = await captureTextSnapshot({
        lineageId: lineage[0]?.id ?? null,
        documentId: input.documentId,
        artifactType: "plot_lab_plot",
        sourceSurface: "plot_lab",
        snapshotKind: input.batch.version === 1 ? "first_generation" : "interim_generation",
        createdBy: input.createdBy,
        textRaw: unit.visiblePlot,
        episodeNumber: unit.number,
        episodeTitle: unit.title ?? `Episode ${unit.number}`,
        sectionUid,
        positionIndex,
        sourceId: input.jobId,
        labRunId: sectionUid,
        labTurnId: input.jobId,
        parentSnapshotId: parent[0]?.id ?? null,
        matchConfidence: "high",
        matchReason: input.batch.version === 1 ? "plot_lab_first_generation" : "plot_lab_revision",
        metadata: {
          plotLabSessionId: input.sessionId,
          outputVersion: input.batch.version,
          promptVersions: input.promptVersions ?? {},
          modelId: input.modelId,
          mutationKind: input.mutationKind ?? (input.batch.version === 1 ? "initial_generation" : "ai_revision"),
          author: "levi",
        },
      });
      if (result.skipped) skipped += 1;
      else captured += 1;
    } catch (error) {
      failed += 1;
      logEvent("plot_lab_v2.lineage.capture_failed", {
        documentId: input.documentId,
        sessionId: input.sessionId,
        jobId: input.jobId,
        episodeNumber: unit.number,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  logEvent("plot_lab_v2.lineage.batch_captured", {
    documentId: input.documentId,
    sessionId: input.sessionId,
    jobId: input.jobId,
    outputVersion: input.batch.version,
    captured,
    skipped,
    failed,
  });
  return { captured, skipped, failed };
}
