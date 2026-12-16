import { NextRequest, NextResponse } from "next/server";
import {
  getChat,
  listMessages,
  renameChat,
  replaceMessages,
  softDeleteChat,
  restoreChat,
  truncateAfterMessage,
  rewriteUserMessage,
  type ChatMessage,
} from "@/lib/chats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .map((m) => {
      const row = m as ChatMessage;
      if (!row?.id || (row.role !== "user" && row.role !== "assistant")) return null;
      return {
        id: String(row.id),
        role: row.role,
        content: String(row.content || ""),
        thinking: row.thinking ? String(row.thinking) : undefined,
        meta: row.meta ? String(row.meta) : undefined,
        stopped: !!row.stopped || undefined,
      } as ChatMessage;
    })
    .filter((m): m is ChatMessage => !!m);
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = (await ctx.params).id;
  const chat = getChat(id);
  if (!chat || chat.deleted) {
    return NextResponse.json({ error: "Chat not found." }, { status: 404 });
  }
  return NextResponse.json({
    id: chat.id,
    title: chat.title,
    createdAt: chat.created_at,
    updatedAt: chat.updated_at,
    messages: listMessages(chat.id),
  });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = (await ctx.params).id;
  const chat = getChat(id);
  if (!chat) return NextResponse.json({ error: "Chat not found." }, { status: 404 });

  const body = await req.json().catch(() => ({}));

  if (body?.restore === true) {
    restoreChat(id);
  }
  if (body?.deleted === true || body?.delete === true) {
    softDeleteChat(id);
  }
  if (typeof body?.title === "string") {
    renameChat(id, body.title);
  }
  if (Array.isArray(body?.messages)) {
    replaceMessages(id, parseMessages(body.messages));
  }
  if (typeof body?.truncateAfterId === "string") {
    truncateAfterMessage(id, body.truncateAfterId);
  }
  if (typeof body?.editMessageId === "string" && typeof body?.content === "string") {
    try {
      rewriteUserMessage(id, body.editMessageId, body.content);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  }

  const next = getChat(id)!;
  return NextResponse.json({
    id: next.id,
    title: next.title,
    createdAt: next.created_at,
    updatedAt: next.updated_at,
    deleted: !!next.deleted,
    messages: listMessages(id),
  });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = (await ctx.params).id;
  const chat = getChat(id);
  if (!chat) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
  softDeleteChat(id);
  return NextResponse.json({ ok: true });
}
