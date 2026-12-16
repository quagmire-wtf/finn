import { NextRequest, NextResponse } from "next/server";
import { persistAskAttachments } from "@/lib/ask-attachments";
import type { AskAttachmentUpload } from "@/lib/ask-types";
import { createChat, titleFromQuestion } from "@/lib/chats";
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

/**
 * Upload Ask attachments.
 * Prefer multipart FormData (no giant base64 JSON) to avoid stack overflows.
 * JSON body with a single small attachment is still accepted.
 */
export async function POST(req: NextRequest) {
  return withUnlockedDek(async () => {
    const contentType = req.headers.get("content-type") || "";

    let chatId = "";
    let messageId = `u_${Date.now()}`;
    let titleHint = "New chat";
    const uploads: AskAttachmentUpload[] = [];

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      chatId = String(form.get("chatId") || "").trim();
      messageId = String(form.get("messageId") || messageId).trim();
      titleHint = String(form.get("title") || form.get("question") || titleHint).trim();
      const files = form.getAll("file");
      for (let i = 0; i < files.length; i++) {
        const entry = files[i];
        if (!entry || typeof entry === "string") continue;
        const file = entry as File;
        const buf = Buffer.from(await file.arrayBuffer());
        const mime = file.type || "application/octet-stream";
        const name = file.name || `file-${i}`;
        uploads.push({
          id: `att_${Date.now()}_${i}`,
          name,
          mime,
          size: buf.length,
          dataBase64: buf.toString("base64"),
        });
      }
    } else {
      const body = await req.json().catch(() => ({}));
      chatId = String(body.chatId || "").trim();
      messageId = String(body.messageId || messageId).trim();
      titleHint = String(body.title || body.question || titleHint).trim();
      const rawList = Array.isArray(body.attachments)
        ? body.attachments
        : body.attachment
          ? [body.attachment]
          : [];
      for (let i = 0; i < rawList.length; i++) {
        const row = rawList[i] as AskAttachmentUpload;
        uploads.push({
          id: String(row.id || `att_${i}`),
          name: String(row.name || `file-${i}`).slice(0, 200),
          mime: String(row.mime || "application/octet-stream").slice(0, 120),
          size: Number(row.size) || 0,
          kind: row.kind,
          dataUrl: row.dataUrl ? String(row.dataUrl) : undefined,
          dataBase64: row.dataBase64 ? String(row.dataBase64) : undefined,
        });
      }
    }

    if (!uploads.length) {
      return NextResponse.json({ error: "No attachments." }, { status: 400 });
    }

    if (!chatId) {
      const chat = createChat(titleFromQuestion(titleHint));
      chatId = chat.id;
    }

    try {
      const saved = persistAskAttachments(chatId, messageId, uploads);
      return NextResponse.json({ chatId, messageId, attachments: saved });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}
