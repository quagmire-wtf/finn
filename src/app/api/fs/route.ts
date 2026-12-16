import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { assertSafeDbPath, fsBrowseRoots, isValidDbFileName } from "@/lib/bootstrap";

export const runtime = "nodejs";

function isPathAllowed(candidate: string) {
  const resolved = path.resolve(candidate);
  const roots = fsBrowseRoots().map((r) => path.resolve(r.path));
  return roots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
}

export async function GET(req: NextRequest) {
  const raw = String(req.nextUrl.searchParams.get("path") || "").trim();
  const target = raw ? path.resolve(raw) : os.homedir();

  if (!isPathAllowed(target)) {
    return NextResponse.json({ error: "Path not allowed." }, { status: 403 });
  }
  if (!fs.existsSync(target)) {
    return NextResponse.json({ error: "Path not found." }, { status: 404 });
  }

  const st = fs.statSync(target);
  if (!st.isDirectory()) {
    return NextResponse.json({ error: "Not a directory." }, { status: 400 });
  }

  const entries = fs
    .readdirSync(target, { withFileTypes: true })
    .map((d) => {
      const full = path.join(target, d.name);
      const isDir = d.isDirectory();
      const isDb = !isDir && d.name.toLowerCase().endsWith(".db");
      return {
        name: d.name,
        path: full,
        isDir,
        isDb,
      };
    })
    .filter((e) => e.isDir || e.isDb)
    .filter((e) => !e.name.startsWith("."))
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const parent = path.dirname(target);
  const parentAllowed = parent !== target && isPathAllowed(parent);

  return NextResponse.json({
    path: target,
    parent: parentAllowed ? parent : null,
    roots: fsBrowseRoots(),
    entries,
  });
}

export async function POST(req: NextRequest) {
  let body: { path?: string; create?: boolean; fileName?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  try {
    if (body.create) {
      const dir = path.resolve(String(body.path || "").trim());
      const fileName = String(body.fileName || "finn.db").trim();
      if (!isPathAllowed(dir)) {
        return NextResponse.json({ error: "Path not allowed." }, { status: 403 });
      }
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return NextResponse.json({ error: "Choose an existing folder." }, { status: 400 });
      }
      if (!isValidDbFileName(fileName)) {
        return NextResponse.json({ error: "File name must end with .db" }, { status: 400 });
      }
      const dbPath = assertSafeDbPath(path.join(dir, fileName));
      if (!isPathAllowed(path.dirname(dbPath))) {
        return NextResponse.json({ error: "Path not allowed." }, { status: 403 });
      }
      return NextResponse.json({ dbPath, exists: fs.existsSync(dbPath) });
    }

    const dbPath = assertSafeDbPath(String(body.path || ""));
    if (!isPathAllowed(dbPath) && !isPathAllowed(path.dirname(dbPath))) {
      return NextResponse.json({ error: "Path not allowed." }, { status: 403 });
    }
    return NextResponse.json({ dbPath, exists: fs.existsSync(dbPath) });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
  }
}
