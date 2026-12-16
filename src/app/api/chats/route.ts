import { NextRequest, NextResponse } from "next/server";
import { createChat, listChatsForSidebar, listMessages } from "@/lib/chats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const includeDeleted = req.nextUrl.searchParams.get("deleted") === "1";
  const q = req.nextUrl.searchParams.get("q") || "";
  const chats = listChatsForSidebar({ includeDeleted, query: q }).map((c) => ({
    id: c.id,
    title: c.title,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    deleted: !!c.deleted,
    preview: c.preview,
    messageCount: c.messageCount,
  }));
  return NextResponse.json({ chats });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const title = String(body?.title || "New chat");
  const chat = createChat(title);
  return NextResponse.json({
    id: chat.id,
    title: chat.title,
    createdAt: chat.created_at,
    updatedAt: chat.updated_at,
    messages: listMessages(chat.id),
  });
}
