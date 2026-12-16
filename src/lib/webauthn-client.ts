/** Helpers for browser WebAuthn PRF extension results. */

export function bufferToBase64url(buf: ArrayBuffer | Uint8Array) {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf;
  let s = "";
  bytes.forEach((b) => {
    s += String.fromCharCode(b);
  });
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function withPrfEval<T extends Record<string, unknown>>(
  options: T,
  prfEvalFirstB64?: string | null,
): T {
  if (!prfEvalFirstB64) {
    return {
      ...options,
      extensions: {
        ...((options.extensions as object) || {}),
        prf: {},
      },
    };
  }
  return {
    ...options,
    extensions: {
      ...((options.extensions as object) || {}),
      prf: { eval: { first: base64ToBuffer(prfEvalFirstB64) } },
    },
  };
}

export function extractPrfFirst(credential: unknown): string | null {
  try {
    const ext = (credential as { clientExtensionResults?: { prf?: { results?: { first?: ArrayBuffer } } } })
      ?.clientExtensionResults?.prf?.results?.first;
    if (!ext) return null;
    return bufferToBase64url(ext);
  } catch {
    return null;
  }
}
