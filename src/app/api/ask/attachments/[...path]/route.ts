import fs from "node:fs";
import { NextRequest } from "next/server";
import { readAskAttachment } from "@/lib/ask-attachments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const parts = (await ctx.params).path || [];
  if (parts.length !== 2) {
    return new Response(JSON.stringify({ error: "Not found." }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const relativePath = `${parts[0]}/${parts[1]}`;
  const file = readAskAttachment(relativePath);
  if (!file) {
    return new Response(JSON.stringify({ error: "Not found." }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const buf = fs.readFileSync(file.path);
  return new Response(buf, {
    headers: {
      "Content-Type": file.mime,
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": `inline; filename="${file.name.replace(/"/g, "")}"`,
    },
  });
}
