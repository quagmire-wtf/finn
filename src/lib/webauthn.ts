import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  loadVaultMeta,
  listVaultPasskeys,
  toB64url,
  fromB64url,
  upsertPasskey,
  getPrfEvalFirst,
  findVaultPasskey,
  updatePasskeyCounter,
  vaultPrfUnlockEnabled,
} from "./vault";
import { randomBytes } from "node:crypto";

const globalForWa = globalThis as unknown as {
  __finnWaChallenges?: Map<string, { type: "reg" | "auth"; challenge: string; expires: number }>;
};

function challenges() {
  if (!globalForWa.__finnWaChallenges) globalForWa.__finnWaChallenges = new Map();
  return globalForWa.__finnWaChallenges;
}

function hostnameFromHostHeader(host: string) {
  return host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").trim();
}

function requestHost(req: Request) {
  const forwarded = String(req.headers.get("x-forwarded-host") || "")
    .split(",")[0]
    ?.trim();
  return forwarded || String(req.headers.get("host") || "").trim();
}

function requestOrigin(req: Request) {
  const origin = String(req.headers.get("origin") || "").trim().replace(/\/$/, "");
  if (origin) return origin;
  const proto = String(req.headers.get("x-forwarded-proto") || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  const scheme = proto || (() => {
    try {
      return new URL(req.url).protocol.replace(":", "") || "http";
    } catch {
      return "http";
    }
  })();
  const host = requestHost(req) || "localhost:1688";
  return `${scheme}://${host}`;
}

/** Passkey RP follows the browser host unless FINN_RP_ID / FINN_ORIGIN pin it. */
export function webauthnConfig(req?: Request) {
  const rpName = "Finn";
  const envRp = String(process.env.FINN_RP_ID || "").trim();
  const envOrigin = String(process.env.FINN_ORIGIN || "").trim();
  if (envRp || envOrigin) {
    const rpID = envRp || "localhost";
    const origin = envOrigin || `http://${rpID}:1688`;
    return { rpID, rpName, origin };
  }
  if (req) {
    const host = requestHost(req);
    const rpID = hostnameFromHostHeader(host) || "localhost";
    return { rpID, rpName, origin: requestOrigin(req) };
  }
  return { rpID: "localhost", rpName, origin: "http://localhost:1688" };
}

function putChallenge(key: string, type: "reg" | "auth", challenge: string) {
  challenges().set(key, { type, challenge, expires: Date.now() + 5 * 60_000 });
}

function takeChallenge(key: string, type: "reg" | "auth") {
  const row = challenges().get(key);
  challenges().delete(key);
  if (!row || row.type !== type || row.expires < Date.now()) return null;
  return row.challenge;
}

export async function beginRegistration(req: Request, userId = "finn-owner") {
  const { rpID, rpName } = webauthnConfig(req);
  const meta = loadVaultMeta();
  const existing = listVaultPasskeys(meta);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: "Finn owner",
    userDisplayName: "Finn",
    userID: new TextEncoder().encode(userId),
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
      authenticatorAttachment: "platform",
    },
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: ["internal"] as AuthenticatorTransportFuture[],
    })),
  });
  putChallenge("reg", "reg", options.challenge);
  return options;
}

export async function finishRegistration(
  response: RegistrationResponseJSON,
  dek: Buffer,
  prfFirst?: ArrayBuffer | Buffer | null,
  prfEvalFirst?: Buffer | null,
  name?: string | null,
  req?: Request,
) {
  const expectedChallenge = takeChallenge("reg", "reg");
  if (!expectedChallenge) throw new Error("Registration challenge expired. Try again.");
  const { rpID, origin } = webauthnConfig(req);
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!verification.verified || !verification.registrationInfo) {
    throw new Error("Passkey registration failed.");
  }
  const { credential } = verification.registrationInfo;

  const credentialId =
    typeof credential.id === "string" ? credential.id : toB64url(Buffer.from(credential.id));
  const publicKey =
    typeof credential.publicKey === "string"
      ? credential.publicKey
      : toB64url(Buffer.from(credential.publicKey));

  const prfKey =
    prfFirst && (prfFirst as ArrayBuffer).byteLength
      ? Buffer.from(prfFirst as ArrayBuffer)
      : null;

  const result = upsertPasskey(dek, {
    credentialId,
    publicKey,
    counter: credential.counter ?? 0,
    name: name || undefined,
    prfKey,
    prfEvalFirst,
  });

  return result;
}

export async function beginAuthentication(req: Request) {
  const { rpID } = webauthnConfig(req);
  const meta = loadVaultMeta();
  const credentials = listVaultPasskeys(meta);
  if (!credentials.length) throw new Error("No passkey registered.");
  const evalFirst = getPrfEvalFirst();
  const prfEnabled = vaultPrfUnlockEnabled(meta);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: credentials.map((c) => ({
      id: c.id,
      transports: ["internal"] as AuthenticatorTransportFuture[],
    })),
  });
  putChallenge("auth", "auth", options.challenge);
  return {
    options,
    prfEnabled: Boolean(prfEnabled && evalFirst),
    prfEvalFirst: evalFirst ? evalFirst.toString("base64") : null,
  };
}

export async function finishAuthentication(response: AuthenticationResponseJSON, req: Request) {
  const expectedChallenge = takeChallenge("auth", "auth");
  if (!expectedChallenge) throw new Error("Authentication challenge expired. Try again.");
  const credentialId = String(response?.id || "").trim();
  const cred = findVaultPasskey(credentialId);
  if (!cred) throw new Error("Unknown passkey.");
  const { rpID, origin } = webauthnConfig(req);
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: fromB64url(cred.publicKey),
      counter: cred.counter ?? 0,
      transports: ["internal"],
    },
  });
  if (!verification.verified || !verification.authenticationInfo) {
    throw new Error("Passkey authentication failed.");
  }
  updatePasskeyCounter(cred.id, verification.authenticationInfo.newCounter);

  return {
    ok: true as const,
    credentialId: cred.id,
    prfEnabled: Boolean(cred.prfEnabled && cred.prfSalt && cred.prfWrap),
  };
}

export function decodeClientPrfFirst(raw: unknown): Buffer | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return fromB64url(raw);
    } catch {
      return null;
    }
  }
  return null;
}

/** Shared PRF eval bytes for registration; reuse vault salt when present. */
export function registrationPrfEvalFirst(): Buffer {
  return getPrfEvalFirst() || randomBytes(32);
}
