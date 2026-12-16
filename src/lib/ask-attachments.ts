import fs from "node:fs";
import path from "node:path";
import { defaultSettingsPath } from "@/lib/bootstrap";
import type { AskAttachmentKind, AskAttachmentMeta, AskAttachmentUpload } from "@/lib/ask-types";

function attachmentsRoot() {
  const base = process.env.FINN_ATTACHMENTS_DIR?.trim()
    ? path.resolve(process.env.FINN_ATTACHMENTS_DIR.trim())
    : path.join(path.dirname(defaultSettingsPath()), "ask-attachments");
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function safeSegment(s: string) {
  return String(s || "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .slice(0, 80);
}

function kindOf(mime: string, name: string): AskAttachmentKind {
  const m = (mime || "").toLowerCase();
  const n = (name || "").toLowerCase();
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(n)) return "image";
  if (m === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (
    m.startsWith("text/") ||
    m === "application/json" ||
    /\.(txt|md|csv|json|log)$/i.test(n)
  ) {
    return "text";
  }
  return "file";
}

function decodeData(att: AskAttachmentUpload): Buffer | null {
  const raw = att.dataUrl || att.dataBase64 || "";
  if (!raw) return null;
  const m = String(raw).match(/^data:[^;]+;base64,(.+)$/i);
  const b64 = m ? m[1] : String(raw).replace(/^base64,/i, "");
  try {
    return Buffer.from(b64, "base64");
  } catch {
    return null;
  }
}

const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_PDF = 10 * 1024 * 1024;
const MAX_TEXT = 1 * 1024 * 1024;

export function persistAskAttachments(
  chatId: string,
  messageId: string,
  uploads: AskAttachmentUpload[],
): AskAttachmentMeta[] {
  if (!uploads?.length) return [];
  const root = attachmentsRoot();
  const dir = path.join(root, safeSegment(chatId));
  fs.mkdirSync(dir, { recursive: true });
  const out: AskAttachmentMeta[] = [];

  uploads.forEach((att, i) => {
    const id = String(att.id || `att_${i}`).slice(0, 64);
    const name = String(att.name || `file-${i}`).slice(0, 200);
    const mime = String(att.mime || "application/octet-stream").slice(0, 120);
    const kind = att.kind || kindOf(mime, name);
    const buf = decodeData(att);
    if (!buf || !buf.length) {
      out.push({ id, name, mime, size: att.size || 0, kind });
      return;
    }
    const max =
      kind === "image" ? MAX_IMAGE : kind === "pdf" ? MAX_PDF : kind === "text" ? MAX_TEXT : MAX_PDF;
    if (buf.length > max) {
      throw new Error(`Attachment ${name} exceeds the ${Math.round(max / 1024 / 1024)}MB limit.`);
    }
    const ext =
      path.extname(name).slice(0, 12) ||
      (kind === "image" ? ".png" : kind === "pdf" ? ".pdf" : kind === "text" ? ".txt" : ".bin");
    const fileName = `${safeSegment(messageId)}-${i}${ext}`;
    const abs = path.join(dir, fileName);
    fs.writeFileSync(abs, buf);
    const relativePath = path.join(safeSegment(chatId), fileName);
    out.push({
      id,
      name,
      mime,
      size: buf.length,
      kind,
      relativePath,
    });
  });

  return out;
}

export function resolveAskAttachmentPath(relativePath: string): string | null {
  const rel = String(relativePath || "").replace(/\\/g, "/");
  if (!rel || rel.includes("..") || rel.startsWith("/")) return null;
  const parts = rel.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(parts[0]) || !/^[a-zA-Z0-9._-]+$/.test(parts[1])) {
    return null;
  }
  const abs = path.join(attachmentsRoot(), parts[0], parts[1]);
  if (!abs.startsWith(attachmentsRoot())) return null;
  if (!fs.existsSync(abs)) return null;
  return abs;
}

export function readAskAttachment(relativePath: string): {
  path: string;
  mime: string;
  name: string;
} | null {
  const abs = resolveAskAttachmentPath(relativePath);
  if (!abs) return null;
  const name = path.basename(abs);
  const ext = path.extname(name).toLowerCase();
  const mime =
    ext === ".png"
      ? "image/png"
      : ext === ".jpg" || ext === ".jpeg"
        ? "image/jpeg"
        : ext === ".gif"
          ? "image/gif"
          : ext === ".webp"
            ? "image/webp"
            : ext === ".pdf"
              ? "application/pdf"
              : ext === ".json"
                ? "application/json"
                : ext === ".md" || ext === ".txt" || ext === ".csv" || ext === ".log"
                  ? "text/plain"
                  : "application/octet-stream";
  return { path: abs, mime, name };
}

export function readAskAttachmentBuffer(relativePath: string): Buffer | null {
  const abs = resolveAskAttachmentPath(relativePath);
  if (!abs) return null;
  try {
    return fs.readFileSync(abs);
  } catch {
    return null;
  }
}

/** Best-effort text pull from a PDF without a heavy parser (enough for amounts/dates/merchants). */
export function extractPdfRoughText(buf: Buffer, maxChars = 24_000): string {
  const raw = buf.toString("latin1");
  const chunks: string[] = [];
  let m: RegExpExecArray | null;
  const lit = /\((?:\\.|[^\\)]){2,}\)/g;
  while ((m = lit.exec(raw)) && chunks.join("").length < maxChars) {
    const inner = m[0].slice(1, -1);
    const decoded = inner
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\(.)/g, "$1");
    if (/[A-Za-z0-9$]/.test(decoded)) chunks.push(decoded);
  }
  // Fallback: long printable runs
  if (chunks.join("").length < 80) {
    const runs = raw.match(/[\x20-\x7E]{5,}/g) || [];
    for (const r of runs) {
      if (chunks.join("").length >= maxChars) break;
      if (/[A-Za-z]{3,}/.test(r)) chunks.push(r);
    }
  }
  return chunks.join("\n").slice(0, maxChars).trim();
}

/** Strip bulky payloads so ask POST / LLM bodies stay small. */
export function stripAttachmentPayloads(
  uploads: AskAttachmentUpload[] | undefined,
): AskAttachmentUpload[] {
  if (!uploads?.length) return [];
  return uploads.map((a) => ({
    id: a.id,
    name: a.name,
    mime: a.mime,
    size: a.size,
    kind: a.kind,
    relativePath: a.relativePath,
  }));
}
