import { getDb } from "./db";

export type ChatMessageRow = {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  thinking: string;
  meta: string;
  stopped: number;
  created_at: number;
  sort: number;
};

export type ChatRow = {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  deleted: number;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  meta?: string;
  live?: boolean;
  stopped?: boolean;
};

function uid(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function ensureChatsSchema() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'New chat',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS chats_updated ON chats(updated_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL DEFAULT '',
      thinking TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '',
      stopped INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages(chat_id, sort);
  `);
}

function touchChat(chatId: string, at = Date.now()) {
  getDb().prepare("UPDATE chats SET updated_at = ? WHERE id = ?").run(at, chatId);
}

export function listChats(includeDeleted = false): ChatRow[] {
  ensureChatsSchema();
  if (includeDeleted) {
    return getDb()
      .prepare("SELECT * FROM chats ORDER BY updated_at DESC")
      .all() as ChatRow[];
  }
  return getDb()
    .prepare("SELECT * FROM chats WHERE deleted = 0 ORDER BY updated_at DESC")
    .all() as ChatRow[];
}

export function getChat(id: string): ChatRow | null {
  ensureChatsSchema();
  return (
    (getDb().prepare("SELECT * FROM chats WHERE id = ?").get(id) as ChatRow | undefined) || null
  );
}

export function createChat(title = "New chat"): ChatRow {
  ensureChatsSchema();
  const now = Date.now();
  const id = uid("chat");
  getDb()
    .prepare(
      "INSERT INTO chats (id, title, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 0)",
    )
    .run(id, title.slice(0, 120) || "New chat", now, now);
  return getChat(id)!;
}

export function renameChat(id: string, title: string) {
  ensureChatsSchema();
  const next = String(title || "").trim().slice(0, 120) || "New chat";
  getDb().prepare("UPDATE chats SET title = ?, updated_at = ? WHERE id = ?").run(next, Date.now(), id);
  return getChat(id);
}

export function softDeleteChat(id: string) {
  ensureChatsSchema();
  getDb()
    .prepare("UPDATE chats SET deleted = 1, updated_at = ? WHERE id = ?")
    .run(Date.now(), id);
  return getChat(id);
}

export function restoreChat(id: string) {
  ensureChatsSchema();
  getDb()
    .prepare("UPDATE chats SET deleted = 0, updated_at = ? WHERE id = ?")
    .run(Date.now(), id);
  return getChat(id);
}

export function listMessages(chatId: string): ChatMessage[] {
  ensureChatsSchema();
  const rows = getDb()
    .prepare(
      "SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY sort ASC, created_at ASC",
    )
    .all(chatId) as ChatMessageRow[];
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    thinking: r.thinking || undefined,
    meta: r.meta || undefined,
    stopped: r.stopped ? true : undefined,
  }));
}

export function replaceMessages(chatId: string, messages: ChatMessage[]) {
  ensureChatsSchema();
  const db = getDb();
  const del = db.prepare("DELETE FROM chat_messages WHERE chat_id = ?");
  const ins = db.prepare(
    `INSERT INTO chat_messages
      (id, chat_id, role, content, thinking, meta, stopped, created_at, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = Date.now();
  db.exec("BEGIN");
  try {
    del.run(chatId);
    messages.forEach((m, i) => {
      ins.run(
        m.id,
        chatId,
        m.role,
        m.content || "",
        m.thinking || "",
        m.meta || "",
        m.stopped ? 1 : 0,
        now + i,
        i,
      );
    });
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  touchChat(chatId, now);
  maybeAutoTitle(chatId, messages);
}

export function upsertMessage(chatId: string, message: ChatMessage, sort?: number) {
  ensureChatsSchema();
  const db = getDb();
  const existing = db
    .prepare("SELECT sort FROM chat_messages WHERE id = ?")
    .get(message.id) as { sort: number } | undefined;
  const nextSort =
    sort ??
    existing?.sort ??
    (
      (db
        .prepare("SELECT COALESCE(MAX(sort), -1) AS n FROM chat_messages WHERE chat_id = ?")
        .get(chatId) as { n: number }).n + 1
    );
  db.prepare(
    `INSERT INTO chat_messages
      (id, chat_id, role, content, thinking, meta, stopped, created_at, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       content = excluded.content,
       thinking = excluded.thinking,
       meta = excluded.meta,
       stopped = excluded.stopped,
       sort = excluded.sort`,
  ).run(
    message.id,
    chatId,
    message.role,
    message.content || "",
    message.thinking || "",
    message.meta || "",
    message.stopped ? 1 : 0,
    Date.now(),
    nextSort,
  );
  touchChat(chatId);
}

/** Keep the named message and drop every turn after it. */
export function truncateAfterMessage(chatId: string, messageId: string) {
  ensureChatsSchema();
  const db = getDb();
  const row = db
    .prepare("SELECT sort FROM chat_messages WHERE chat_id = ? AND id = ?")
    .get(chatId, messageId) as { sort: number } | undefined;
  if (!row) return listMessages(chatId);
  db.prepare("DELETE FROM chat_messages WHERE chat_id = ? AND sort > ?").run(chatId, row.sort);
  touchChat(chatId);
  return listMessages(chatId);
}

/** Rewrite a user prompt, drop replies after it, and mark edited (edit + regenerate). */
export function rewriteUserMessage(chatId: string, messageId: string, content: string) {
  ensureChatsSchema();
  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, role, content, thinking, meta, stopped, sort FROM chat_messages WHERE chat_id = ? AND id = ?",
    )
    .get(chatId, messageId) as ChatMessageRow | undefined;
  if (!row || row.role !== "user") {
    throw new Error("User message not found");
  }
  const next = String(content ?? "").trim();
  if (!next) throw new Error("Prompt cannot be empty");
  db.prepare("DELETE FROM chat_messages WHERE chat_id = ? AND sort > ?").run(chatId, row.sort);
  let meta = row.meta || "";
  try {
    const parsed = meta.trim().startsWith("{") ? JSON.parse(meta) : {};
    meta = JSON.stringify({
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      editedAt: Date.now(),
    });
  } catch {
    meta = JSON.stringify({ editedAt: Date.now() });
  }
  db.prepare(
    "UPDATE chat_messages SET content = ?, meta = ? WHERE chat_id = ? AND id = ?",
  ).run(next, meta, chatId, messageId);
  touchChat(chatId);
  return listMessages(chatId);
}

function maybeAutoTitle(chatId: string, messages: ChatMessage[]) {
  const chat = getChat(chatId);
  if (!chat || chat.deleted) return;
  const generic = !chat.title || chat.title === "New chat" || chat.title.length > 80;
  if (!generic) return;
  const firstUser = messages.find((m) => m.role === "user" && m.content.trim());
  if (!firstUser) return;
  const title = firstUser.content.trim().replace(/\s+/g, " ").slice(0, 60);
  if (title) renameChat(chatId, title);
}

export function titleFromQuestion(question: string) {
  return String(question || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 60) || "New chat";
}

export type ChatListItem = ChatRow & {
  preview?: string;
  messageCount?: number;
};

/** List chats with a short preview for sidebar search (title + body). */
export function listChatsForSidebar(opts?: {
  includeDeleted?: boolean;
  query?: string;
}): ChatListItem[] {
  ensureChatsSchema();
  const q = String(opts?.query || "")
    .trim()
    .toLowerCase();
  const chats = listChats(!!opts?.includeDeleted);
  const db = getDb();
  const countStmt = db.prepare(
    "SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = ?",
  );
  const previewStmt = db.prepare(
    `SELECT content FROM chat_messages
     WHERE chat_id = ? AND role = 'user' AND trim(content) != ''
     ORDER BY sort ASC LIMIT 1`,
  );
  const searchStmt = q
    ? db.prepare(
        `SELECT 1 AS ok FROM chat_messages
         WHERE chat_id = ? AND lower(content) LIKE ? LIMIT 1`,
      )
    : null;
  const like = q ? `%${q.replace(/%/g, "")}%` : "";

  const out: ChatListItem[] = [];
  for (const c of chats) {
    const titleHit = !q || c.title.toLowerCase().includes(q);
    const bodyHit =
      !!q && !titleHit && searchStmt
        ? !!(searchStmt.get(c.id, like) as { ok?: number } | undefined)?.ok
        : false;
    if (q && !titleHit && !bodyHit) continue;
    const previewRow = previewStmt.get(c.id) as { content?: string } | undefined;
    const countRow = countStmt.get(c.id) as { n: number };
    out.push({
      ...c,
      preview: String(previewRow?.content || "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 120),
      messageCount: countRow?.n ?? 0,
    });
  }
  return out;
}
