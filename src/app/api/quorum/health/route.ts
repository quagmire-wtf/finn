import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Prefer lightweight identity; fall back to /api/health for older Quorum builds. */
const QUORUM_INFO_URLS = [
  "http://127.0.0.1:8989/api/info",
  "http://127.0.0.1:8989/info.json",
  "http://127.0.0.1:8989/api/health",
] as const;
const TIMEOUT_MS = 1200;

function isQuorumPayload(data: { ok?: boolean; name?: string } | null | undefined) {
  if (!data || data.ok === false) return false;
  return String(data.name || "").toLowerCase() === "quorum";
}

/** Probe local Quorum: only `up` when the peer identifies as Quorum. */
export async function GET() {
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);

  try {
    let lastStatus = 0;
    let lastError = "unreachable";

    for (const url of QUORUM_INFO_URLS) {
      try {
        const res = await fetch(url, {
          method: "GET",
          signal: ac.signal,
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        lastStatus = res.status;
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          continue;
        }
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          name?: string;
          finnUrl?: string;
        } | null;
        if (!isQuorumPayload(data)) {
          lastError = "not quorum";
          continue;
        }
        clearTimeout(timer);
        return NextResponse.json(
          {
            ok: true,
            up: true,
            status: res.status,
            ms: Date.now() - started,
            name: "quorum",
            url: "http://127.0.0.1:8989",
            finnUrl:
              typeof data?.finnUrl === "string" && data.finnUrl
                ? data.finnUrl
                : "http://127.0.0.1:8989/?persona=finn",
            via: url,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") {
          lastError = "timeout";
          break;
        }
        lastError = e instanceof Error ? e.message : String(e);
      }
    }

    clearTimeout(timer);
    return NextResponse.json(
      {
        ok: false,
        up: false,
        status: lastStatus,
        ms: Date.now() - started,
        error: lastError,
        url: "http://127.0.0.1:8989",
        finnUrl: "http://127.0.0.1:8989/?persona=finn",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    clearTimeout(timer);
    const msg =
      e instanceof Error
        ? e.name === "AbortError"
          ? "timeout"
          : e.message
        : String(e);
    return NextResponse.json(
      {
        ok: false,
        up: false,
        status: 0,
        ms: Date.now() - started,
        error: msg,
        url: "http://127.0.0.1:8989",
        finnUrl: "http://127.0.0.1:8989/?persona=finn",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
