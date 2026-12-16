import { NextRequest, NextResponse } from "next/server";
import { askAdvisor } from "@/lib/ai";
import { loadAskReasoningEffort } from "@/lib/ask-agent";
import {
  getAskJob,
  getRunningAskJob,
  listAskJobs,
  startAskJob,
  type AskChatMsg,
} from "@/lib/ask-streams";
import {
  normalizeReasoningEffort,
  type AskAttachmentUpload,
  type ChatTurn,
} from "@/lib/ask-types";
import { getRequestSession } from "@/lib/session";
import { setBackgroundDek, withRequestDekAsync } from "@/lib/session-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function withUnlockedDek<T>(fn: () => Promise<T> | T): Promise<T> {
  const rec = await getRequestSession();
  if (rec?.dek) {
    setBackgroundDek(rec.dek);
    return withRequestDekAsync(rec.dek, async () => await fn());
  }
  return await fn();
}

function parseHistory(body: { history?: unknown }): ChatTurn[] {
  if (!Array.isArray(body.history)) return [];
  return (body.history as unknown[])
    .map((m) => {
      const row = m as ChatTurn;
      const role = row.role;
      if (
        role !== "user" &&
        role !== "assistant" &&
        role !== "tool" &&
        role !== "system"
      ) {
        return null;
      }
      return row;
    })
    .filter((m): m is ChatTurn => !!m);
}

function parseMessages(body: { messages?: unknown }): AskChatMsg[] {
  if (!Array.isArray(body.messages)) return [];
  return (body.messages as unknown[])
    .map((m) => {
      const row = m as AskChatMsg;
      if (!row?.id || (row.role !== "user" && row.role !== "assistant")) return null;
      return {
        id: String(row.id),
        role: row.role,
        content: String(row.content || ""),
        thinking: row.thinking ? String(row.thinking) : undefined,
        meta: row.meta ? String(row.meta) : undefined,
        live: !!row.live,
        stopped: !!row.stopped || undefined,
      } as AskChatMsg;
    })
    .filter((m): m is AskChatMsg => !!m);
}

function parseAttachments(body: { attachments?: unknown }): AskAttachmentUpload[] {
  if (!Array.isArray(body.attachments)) return [];
  return (body.attachments as unknown[])
    .map((a, i) => {
      const row = a as AskAttachmentUpload;
      if (!row || typeof row !== "object") return null;
      const name = String(row.name || `file-${i}`).slice(0, 200);
      const mime = String(row.mime || "application/octet-stream").slice(0, 120);
      return {
        id: String(row.id || `att_${i}`),
        name,
        mime,
        size: Number(row.size) || 0,
        kind: row.kind,
        dataUrl: row.dataUrl ? String(row.dataUrl) : undefined,
        dataBase64: row.dataBase64 ? String(row.dataBase64) : undefined,
        relativePath: row.relativePath,
      } as AskAttachmentUpload;
    })
    .filter((a): a is AskAttachmentUpload => !!a);
}

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const job = getAskJob(id);
    if (!job) return NextResponse.json({ error: "Stream not found." }, { status: 404 });
    return NextResponse.json({
      id: job.id,
      status: job.status,
      reply: job.reply,
      thinking: job.thinking,
      provider: job.provider,
      model: job.model,
      error: job.error,
      messages: job.messages,
      assistantId: job.assistantId,
      chatId: job.chatId,
      title: job.title,
      phaseLabel: job.phaseLabel,
      stats: job.stats,
      tools: job.tools,
    });
  }
  const running = getRunningAskJob();
  return NextResponse.json({
    streams: listAskJobs(),
    running: running
      ? {
          id: running.id,
          status: running.status,
          chatId: running.chatId,
          title: running.title,
          phaseLabel: running.phaseLabel,
          createdAt: running.createdAt,
        }
      : null,
    reasoningEffort: loadAskReasoningEffort(),
  });
}

export async function POST(req: NextRequest) {
  return withUnlockedDek(async () => {
    const body = await req.json();
    const question = String(body.question || "").trim();
    if (!question && !(Array.isArray(body.attachments) && body.attachments.length)) {
      return NextResponse.json({ error: "Ask something first." }, { status: 400 });
    }
    const history = parseHistory(body);
    const wantStream = body.stream === true || body.stream === "true" || body.stream === 1;

    if (!wantStream) {
      try {
        const result = await askAdvisor(question || "Describe the attached files.", history);
        return NextResponse.json(result);
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : String(e) },
          { status: 400 },
        );
      }
    }

    const assistantId = String(body.assistantId || "").trim() || `a_${Date.now()}`;
    let messages = parseMessages(body);
    const q = question || "(Attachment)";
    if (!messages.some((m) => m.id === assistantId)) {
      const userId = String(body.userId || "").trim() || `u_${Date.now()}`;
      if (!messages.some((m) => m.id === userId)) {
        messages = [
          ...messages,
          { id: userId, role: "user", content: q },
        ];
      }
      messages = [
        ...messages,
        { id: assistantId, role: "assistant", content: "", thinking: "", live: true },
      ];
    }

    const chatId = String(body.chatId || "").trim() || undefined;
    const attachments = parseAttachments(body);
    const reasoningEffort = body.reasoningEffort
      ? normalizeReasoningEffort(body.reasoningEffort)
      : loadAskReasoningEffort();

    try {
      const job = startAskJob({
        question: q,
        history,
        messages,
        assistantId,
        chatId,
        reasoningEffort,
        provider: body.provider ? String(body.provider) : undefined,
        baseUrl: body.baseUrl ? String(body.baseUrl) : undefined,
        apiKey: body.apiKey != null ? String(body.apiKey) : undefined,
        model: body.model ? String(body.model) : undefined,
        attachments,
      });
      return NextResponse.json({
        streamId: job.id,
        status: job.status,
        assistantId: job.assistantId,
        chatId: job.chatId,
        title: job.title,
        messages: job.messages,
      });
    } catch (e) {
      const status = (e as { status?: number })?.status === 409 ? 409 : 400;
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status },
      );
    }
  });
}
