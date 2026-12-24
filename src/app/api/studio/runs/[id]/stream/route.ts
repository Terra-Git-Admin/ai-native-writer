import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { studioRuns } from "@/lib/db/schema";
import {
  getActiveStudioRunner,
  getOwnedStudioWorkspace,
  StudioWorkspaceNotFoundError,
} from "@/lib/ai/studio-runtime";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const initialRun = await db.query.studioRuns.findFirst({ where: eq(studioRuns.id, id) });
  if (!initialRun) return Response.json({ error: "Run not found" }, { status: 404 });
  try {
    await getOwnedStudioWorkspace(initialRun.workspaceId, session.user.id);
  } catch (error) {
    if (error instanceof StudioWorkspaceNotFoundError) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
    throw error;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let run = initialRun;
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      const close = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        try { controller.close(); } catch {}
      };
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          close();
        }
      };

      let runner = getActiveStudioRunner(id);
      if (!runner && (run.status === "pending" || run.status === "running")) {
        for (let attempt = 0; attempt < 10 && !runner; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          runner = getActiveStudioRunner(id);
        }
        run = (await db.query.studioRuns.findFirst({ where: eq(studioRuns.id, id) })) ?? run;
      }

      if (!runner) {
        if (run.partialOutput) send("snapshot", run.partialOutput);
        if (run.status === "completed") {
          send("done", {
            content: run.resultText ?? run.partialOutput,
            messageId: run.assistantMessageId,
            metadata: run.responseMetadata ? JSON.parse(run.responseMetadata) : null,
          });
        } else if (run.status === "cancelled") {
          send("cancelled", { content: run.resultText ?? run.partialOutput });
        } else {
          send("error", { reason: run.failureReason ?? "run_unavailable" });
        }
        close();
        return;
      }

      if (runner.buffer) send("snapshot", runner.buffer);
      if (runner.status === "completed") {
        send("done", { content: runner.buffer, messageId: run.assistantMessageId });
        close();
        return;
      }

      const onToken = (chunk: string) => send("token", chunk);
      const onDone = (payload: unknown) => { send("done", payload); cleanup(); close(); };
      const onError = (payload: unknown) => { send("error", payload); cleanup(); close(); };
      const onCancelled = (payload: unknown) => { send("cancelled", payload); cleanup(); close(); };
      const cleanup = () => {
        runner?.emitter.off("token", onToken);
        runner?.emitter.off("done", onDone);
        runner?.emitter.off("error", onError);
        runner?.emitter.off("cancelled", onCancelled);
      };
      runner.emitter.on("token", onToken);
      runner.emitter.on("done", onDone);
      runner.emitter.on("error", onError);
      runner.emitter.on("cancelled", onCancelled);
      heartbeat = setInterval(() => {
        try { controller.enqueue(encoder.encode(":keepalive\n\n")); } catch { cleanup(); close(); }
      }, 15_000);
      req.signal.addEventListener("abort", () => { cleanup(); close(); });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
