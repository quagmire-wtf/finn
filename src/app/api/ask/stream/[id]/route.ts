import { NextRequest } from "next/server";
import { getAskJob, stopAskJob, subscribeAskJobLive } from "@/lib/ask-streams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = (await ctx.params).id;
  const job = getAskJob(id);
  if (!job) {
    return new Response(JSON.stringify({ error: "Stream not found." }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const encoder = new TextEncoder();
  let unsubscribe = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          /* closed */
        }
      };

      // Snapshot first so a reconnecting client can restore UI immediately.
      send({
        type: "snapshot",
        status: job.status,
        messages: job.messages,
        assistantId: job.assistantId,
        chatId: job.chatId,
        title: job.title,
        phaseLabel: job.phaseLabel,
        reply: job.reply,
        thinking: job.thinking,
        provider: job.provider,
        model: job.model,
        error: job.error,
        stats: job.stats,
        tools: job.tools,
        createdAt: job.createdAt,
      });

      // Snapshot above already has accumulated state; only forward new events.
      unsubscribe = subscribeAskJobLive(id, (event) => {
        if (event.type === "replay_end") {
          send({ type: "replay_end", status: job.status });
          if (job.status !== "running") {
            // Job already finished: include a synthetic done for clients that
            // only listen to the stream (snapshot has the final text).
            if (job.status === "done" || job.status === "stopped") {
              send({
                type: "done",
                reply: job.reply,
                thinking: job.thinking,
                reasoning: job.reasoningBlocks,
                provider: job.provider || "unknown",
                model: job.model || "",
                stats: job.stats,
                tools: job.tools,
                stopped: job.status === "stopped",
              });
            } else if (job.status === "error") {
              send({ type: "error", error: job.error || "Error" });
            }
            send({ type: "done_notice", status: job.status });
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            try {
              controller.close();
            } catch {
              /* ignore */
            }
          }
          return;
        }
        send(event);
        if (event.type === "done" || event.type === "error") {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          try {
            controller.close();
          } catch {
            /* ignore */
          }
        }
      });

      req.signal.addEventListener("abort", () => {
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      });
    },
    cancel() {
      unsubscribe();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = (await ctx.params).id;
  const body = await req.json().catch(() => ({}));
  if (body?.action === "stop" || body?.stop === true) {
    const ok = await stopAskJob(id);
    if (!ok) {
      return Response.json({ error: "Stream not found." }, { status: 404 });
    }
    return Response.json({ ok: true, status: getAskJob(id)?.status || "stopped" });
  }
  return Response.json({ error: "Unknown action." }, { status: 400 });
}
