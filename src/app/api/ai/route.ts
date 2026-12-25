import { NextRequest, NextResponse } from "next/server";
import {
  listProviderModels,
  loadAiConfigFor,
  testAiConnection,
  type AiConfig,
  type AiProvider,
} from "@/lib/ai";
import { getRequestSession } from "@/lib/session";
import { setBackgroundDek, withRequestDekAsync } from "@/lib/session-sync";

export const runtime = "nodejs";

async function withUnlockedDek<T>(fn: () => Promise<T> | T): Promise<T> {
  const rec = await getRequestSession();
  if (rec?.dek) {
    setBackgroundDek(rec.dek);
    return withRequestDekAsync(rec.dek, async () => await fn());
  }
  return await fn();
}

const PROVIDERS: AiProvider[] = ["lmstudio", "openrouter", "custom"];

function resolveDraftConfig(body: {
  provider?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
}): AiConfig {
  const saved = loadAiConfigFor(body.provider != null ? String(body.provider) : null);
  const providerRaw = String(body.provider ?? saved.provider).toLowerCase();
  const provider = (PROVIDERS.includes(providerRaw as AiProvider)
    ? providerRaw
    : saved.provider) as AiProvider;
  const apiKeyRaw = body.apiKey !== undefined ? String(body.apiKey) : undefined;
  const apiKey =
    apiKeyRaw !== undefined && apiKeyRaw !== "••••••••"
      ? apiKeyRaw.trim()
      : saved.apiKey;
  return {
    ...saved,
    provider,
    baseUrl: body.baseUrl !== undefined ? String(body.baseUrl).trim().replace(/\/+$/, "") : saved.baseUrl,
    apiKey: apiKey || (provider === "lmstudio" ? "lmstudio" : ""),
    model: body.model !== undefined ? String(body.model).trim() : saved.model,
  };
}

/** List models and/or probe chat for the AI provider (supports unsaved Settings drafts). */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "models").toLowerCase();

  return withUnlockedDek(async () => {
    const cfg = resolveDraftConfig(body || {});

    if (action === "test") {
      const result = await testAiConnection(cfg);
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    }

    if (action === "models") {
      try {
        const models = await listProviderModels(cfg);
        return NextResponse.json({
          ok: true,
          models,
          provider: cfg.provider,
          baseUrl: cfg.baseUrl,
        });
      } catch (e) {
        return NextResponse.json(
          {
            ok: false,
            error: e instanceof Error ? e.message : String(e),
            models: [],
          },
          { status: 400 },
        );
      }
    }

    return NextResponse.json(
      { error: 'Unknown action. Use "models" or "test".' },
      { status: 400 },
    );
  });
}
