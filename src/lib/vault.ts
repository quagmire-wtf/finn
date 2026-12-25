import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getDb, getSetting, setSetting } from "./db";

const VAULT_META_KEY = "vault_meta";
const VAULT_SFIN_KEY = "vault_simplefin_access_url";
const VAULT_PLAID_SECRET_KEY = "vault_plaid_secret";
const VAULT_PLAID_TOKENS_KEY = "vault_plaid_access_tokens";
const AUTO_LOCK_KEY = "pref_auto_lock_minutes";

/** One registered WebAuthn credential that can unlock (when PRF-enabled). */
export type VaultPasskey = {
  id: string; // credentialId base64url
  publicKey: string; // base64url
  counter: number;
  name: string;
  createdAt: number;
  prfEnabled: boolean;
  /** Salt mixed with this credential's PRF output via scrypt. */
  prfSalt?: string;
  prfWrap?: string;
};

export type VaultMeta = {
  version: 1;
  /** Present when a recovery passphrase can unlock the vault. */
  passSalt?: string; // base64
  passWrap?: string; // base64 iv+tag+ct
  /** Present when a 4-digit PIN can unlock the vault. */
  pinSalt?: string; // base64
  pinWrap?: string; // base64 iv+tag+ct
  /**
   * Shared PRF eval.first input for every passkey.
   * Same bytes are sent on register/auth so each authenticator derives its own wrap.
   */
  prfEvalFirst?: string;
  credentials?: VaultPasskey[];
  /** @deprecated Migrated into credentials[] on load. */
  prfSalt?: string;
  /** @deprecated Migrated into credentials[] on load. */
  prfWrap?: string;
  /** @deprecated Migrated into credentials[] on load. */
  credentialId?: string;
  /** @deprecated Migrated into credentials[] on load. */
  credentialPublicKey?: string;
  /** @deprecated Migrated into credentials[] on load. */
  credentialCounter?: number;
  /** @deprecated Migrated into credentials[] on load. */
  prfEnabled?: boolean;
};

export type VaultPasskeyPublic = {
  id: string;
  name: string;
  createdAt: number;
  prfEnabled: boolean;
};

export function listVaultPasskeys(meta: VaultMeta | null | undefined): VaultPasskey[] {
  return Array.isArray(meta?.credentials) ? meta!.credentials! : [];
}

export function vaultHasPassphrase(meta: VaultMeta | null | undefined) {
  return Boolean(meta?.passSalt && meta?.passWrap);
}

export function vaultHasPin(meta: VaultMeta | null | undefined) {
  return Boolean(meta?.pinSalt && meta?.pinWrap);
}

export function vaultHasPasskey(meta: VaultMeta | null | undefined) {
  return listVaultPasskeys(meta).length > 0;
}

export function vaultPrfUnlockEnabled(meta: VaultMeta | null | undefined) {
  return listVaultPasskeys(meta).some(
    (c) => Boolean(c.prfEnabled && c.prfSalt && c.prfWrap),
  );
}

export function vaultStatusPayload(meta: VaultMeta | null = loadVaultMeta()) {
  const passkeys: VaultPasskeyPublic[] = listVaultPasskeys(meta).map((c) => ({
    id: c.id,
    name: c.name || "Passkey",
    createdAt: c.createdAt || 0,
    prfEnabled: Boolean(c.prfEnabled && c.prfSalt && c.prfWrap),
  }));
  return {
    vaultConfigured: meta != null,
    hasPassphrase: vaultHasPassphrase(meta),
    hasPin: vaultHasPin(meta),
    hasPasskey: passkeys.length > 0,
    prfEnabled: passkeys.some((c) => c.prfEnabled),
    passkeys,
  };
}

/** Exactly four decimal digits. */
export function normalizePin(pin: string) {
  const trimmed = String(pin || "").trim();
  if (!/^\d{4}$/.test(trimmed)) {
    throw new Error("PIN must be exactly 4 digits.");
  }
  return trimmed;
}

export type SecretBox = {
  iv: string;
  tag: string;
  ct: string;
};

function b64(buf: Buffer) {
  return buf.toString("base64");
}

function fromB64(s: string) {
  return Buffer.from(s, "base64");
}

function b64url(buf: Buffer) {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function fromB64url(s: string) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

export function toB64url(buf: Buffer) {
  return b64url(buf);
}

function stripLegacyCredentialFields(meta: VaultMeta): VaultMeta {
  const next: VaultMeta = { ...meta };
  delete next.credentialId;
  delete next.credentialPublicKey;
  delete next.credentialCounter;
  delete next.prfEnabled;
  delete next.prfSalt;
  delete next.prfWrap;
  return next;
}

/** Migrate single-credential vault_meta into credentials[]. */
export function normalizeVaultMeta(raw: VaultMeta): { meta: VaultMeta; dirty: boolean } {
  let dirty = false;
  const credentials = [...listVaultPasskeys(raw)];

  if (raw.credentialId && raw.credentialPublicKey) {
    const already = credentials.some((c) => c.id === raw.credentialId);
    if (!already) {
      credentials.push({
        id: raw.credentialId,
        publicKey: raw.credentialPublicKey,
        counter: raw.credentialCounter ?? 0,
        name: "Passkey",
        createdAt: Date.now(),
        prfEnabled: Boolean(raw.prfEnabled && raw.prfSalt && raw.prfWrap),
        prfSalt: raw.prfSalt,
        prfWrap: raw.prfWrap,
      });
      dirty = true;
    }
  }

  let meta: VaultMeta = {
    ...stripLegacyCredentialFields(raw),
    credentials,
  };

  if (raw.credentialId || raw.credentialPublicKey || raw.prfSalt || raw.prfWrap) {
    dirty = true;
  }

  // Ensure shared PRF eval salt exists when any credential uses PRF.
  if (!meta.prfEvalFirst && credentials.some((c) => c.prfEnabled)) {
    meta = { ...meta, prfEvalFirst: b64(randomBytes(32)) };
    dirty = true;
  }

  if (!meta.credentials) {
    meta = { ...meta, credentials: [] };
    dirty = true;
  }

  return { meta, dirty };
}

function packBox(iv: Buffer, tag: Buffer, ct: Buffer) {
  return b64(Buffer.concat([iv, tag, ct]));
}

function unpackBox(packed: string) {
  const raw = fromB64(packed);
  if (raw.length < 28) throw new Error("Corrupt vault wrap.");
  return {
    iv: raw.subarray(0, 12),
    tag: raw.subarray(12, 28),
    ct: raw.subarray(28),
  };
}

export function generateDek() {
  return randomBytes(32);
}

function aesEncrypt(key: Buffer, plaintext: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv, tag, ct };
}

function aesDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function wrapKey(kek: Buffer, dek: Buffer) {
  const { iv, tag, ct } = aesEncrypt(kek, dek);
  return packBox(iv, tag, ct);
}

export function unwrapKey(kek: Buffer, packed: string) {
  const { iv, tag, ct } = unpackBox(packed);
  return aesDecrypt(kek, iv, tag, ct);
}

export function derivePassphraseKek(passphrase: string, salt: Buffer) {
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function encryptSecret(dek: Buffer, plaintext: string): SecretBox {
  const { iv, tag, ct } = aesEncrypt(dek, Buffer.from(plaintext, "utf8"));
  return { iv: b64(iv), tag: b64(tag), ct: b64(ct) };
}

export function decryptSecret(dek: Buffer, box: SecretBox) {
  const plain = aesDecrypt(dek, fromB64(box.iv), fromB64(box.tag), fromB64(box.ct));
  return plain.toString("utf8");
}

export function loadVaultMeta(): VaultMeta | null {
  const raw = getSetting(VAULT_META_KEY, "");
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as VaultMeta;
    if (j?.version !== 1) return null;
    const { meta, dirty } = normalizeVaultMeta(j);
    const hasPass = vaultHasPassphrase(meta);
    const hasPin = vaultHasPin(meta);
    const hasPrf = vaultPrfUnlockEnabled(meta);
    // At least one DEK unlock method must remain.
    if (!hasPass && !hasPin && !hasPrf) return null;
    if (dirty) saveVaultMeta(meta);
    return meta;
  } catch {
    return null;
  }
}

export function saveVaultMeta(meta: VaultMeta) {
  const cleaned = stripLegacyCredentialFields({
    ...meta,
    credentials: listVaultPasskeys(meta),
  });
  setSetting(VAULT_META_KEY, JSON.stringify(cleaned));
}

export function vaultConfigured() {
  return loadVaultMeta() != null;
}

export function createVaultWithPassphrase(passphrase: string, dek = generateDek()) {
  const trimmed = passphrase.trim();
  if (trimmed.length < 8) throw new Error("Recovery passphrase must be at least 8 characters.");
  const passSalt = randomBytes(16);
  const kek = derivePassphraseKek(trimmed, passSalt);
  const passWrap = wrapKey(kek, dek);
  const meta: VaultMeta = {
    version: 1,
    passSalt: b64(passSalt),
    passWrap,
    credentials: [],
  };
  saveVaultMeta(meta);
  return { dek, meta };
}

export function unlockDekWithPassphrase(passphrase: string) {
  const meta = loadVaultMeta();
  if (!meta || !vaultHasPassphrase(meta) || !meta.passSalt || !meta.passWrap) {
    throw new Error("No recovery passphrase is set. Unlock with your PIN or passkey.");
  }
  const kek = derivePassphraseKek(passphrase.trim(), fromB64(meta.passSalt));
  try {
    return unwrapKey(kek, meta.passWrap);
  } catch {
    throw new Error("Incorrect recovery passphrase.");
  }
}

/** Set or replace the recovery passphrase using an already-unlocked DEK. */
export function setPassphraseFromDek(dek: Buffer, passphrase: string) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  const trimmed = passphrase.trim();
  if (trimmed.length < 8) throw new Error("Recovery passphrase must be at least 8 characters.");
  const passSalt = randomBytes(16);
  const kek = derivePassphraseKek(trimmed, passSalt);
  saveVaultMeta({
    ...meta,
    passSalt: b64(passSalt),
    passWrap: wrapKey(kek, dek),
  });
}

/** Set or replace the 4-digit PIN using an already-unlocked DEK. */
export function setPinFromDek(dek: Buffer, pin: string) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  const normalized = normalizePin(pin);
  const pinSalt = randomBytes(16);
  const kek = derivePassphraseKek(normalized, pinSalt);
  saveVaultMeta({
    ...meta,
    pinSalt: b64(pinSalt),
    pinWrap: wrapKey(kek, dek),
  });
}

/** Process-local throttle for weak PIN guesses (single-user Finn). */
let pinFailCount = 0;
let pinLockedUntil = 0;

export function assertPinUnlockAllowed() {
  const now = Date.now();
  if (now < pinLockedUntil) {
    const secs = Math.max(1, Math.ceil((pinLockedUntil - now) / 1000));
    throw new Error(`Too many incorrect PIN attempts. Try again in ${secs}s.`);
  }
}

function recordPinUnlockFailure() {
  pinFailCount += 1;
  if (pinFailCount >= 5) {
    pinLockedUntil = Date.now() + 60_000;
    pinFailCount = 0;
  }
}

function recordPinUnlockSuccess() {
  pinFailCount = 0;
  pinLockedUntil = 0;
}

function unwrapDekWithPin(pin: string) {
  const meta = loadVaultMeta();
  if (!meta || !vaultHasPin(meta) || !meta.pinSalt || !meta.pinWrap) {
    throw new Error("No PIN is set. Unlock with your passphrase or passkey.");
  }
  const normalized = normalizePin(pin);
  const kek = derivePassphraseKek(normalized, fromB64(meta.pinSalt));
  try {
    return unwrapKey(kek, meta.pinWrap);
  } catch {
    throw new Error("Incorrect PIN.");
  }
}

/** Verify the current PIN while settings are unlocked (no attempt throttle). */
export function assertCurrentPin(pin: string) {
  unwrapDekWithPin(pin);
}

export function unlockDekWithPin(pin: string) {
  assertPinUnlockAllowed();
  try {
    const dek = unwrapDekWithPin(pin);
    recordPinUnlockSuccess();
    return dek;
  } catch (e) {
    if (String((e as Error).message || e) === "Incorrect PIN.") {
      recordPinUnlockFailure();
    }
    throw e;
  }
}

/** Drop passphrase unlock: only allowed when PIN or a PRF passkey can still unlock. */
export function removePassphrase() {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  if (!vaultHasPin(meta) && !vaultPrfUnlockEnabled(meta)) {
    throw new Error("Add a PIN or a passkey with secure unlock before removing your passphrase.");
  }
  const next: VaultMeta = { ...meta };
  delete next.passSalt;
  delete next.passWrap;
  saveVaultMeta(next);
}

/** Drop PIN unlock: only allowed when passphrase or a PRF passkey can still unlock. */
export function removePin() {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  if (!vaultHasPassphrase(meta) && !vaultPrfUnlockEnabled(meta)) {
    throw new Error("Add a recovery passphrase or a passkey with secure unlock before removing your PIN.");
  }
  const next: VaultMeta = { ...meta };
  delete next.pinSalt;
  delete next.pinWrap;
  saveVaultMeta(next);
}

function canRemovePasskey(meta: VaultMeta, credentialId: string) {
  const remaining = listVaultPasskeys(meta).filter((c) => c.id !== credentialId);
  const remainingPrf = remaining.some((c) => Boolean(c.prfEnabled && c.prfSalt && c.prfWrap));
  return vaultHasPassphrase(meta) || vaultHasPin(meta) || remainingPrf;
}

/** Drop one registered passkey. Keeps at least one DEK unlock method. */
export function removePasskey(credentialId: string) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  const id = String(credentialId || "").trim();
  if (!id) throw new Error("Passkey id required.");
  const credentials = listVaultPasskeys(meta);
  if (!credentials.some((c) => c.id === id)) {
    throw new Error("Passkey not found.");
  }
  if (!canRemovePasskey(meta, id)) {
    throw new Error(
      "Set a PIN, recovery passphrase, or keep another passkey with secure unlock before removing this one.",
    );
  }
  const nextCreds = credentials.filter((c) => c.id !== id);
  const next: VaultMeta = { ...meta, credentials: nextCreds };
  if (!nextCreds.some((c) => c.prfEnabled)) {
    delete next.prfEvalFirst;
  }
  saveVaultMeta(next);
}

export function renamePasskey(credentialId: string, name: string) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  const id = String(credentialId || "").trim();
  const label = String(name || "").trim().slice(0, 64);
  if (!id) throw new Error("Passkey id required.");
  if (!label) throw new Error("Name required.");
  const credentials = listVaultPasskeys(meta);
  const idx = credentials.findIndex((c) => c.id === id);
  if (idx < 0) throw new Error("Passkey not found.");
  const next = [...credentials];
  next[idx] = { ...next[idx], name: label };
  saveVaultMeta({ ...meta, credentials: next });
}

export function findVaultPasskey(credentialId: string): VaultPasskey | null {
  const meta = loadVaultMeta();
  if (!meta) return null;
  return listVaultPasskeys(meta).find((c) => c.id === credentialId) || null;
}

export function updatePasskeyCounter(credentialId: string, counter: number) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");
  const credentials = listVaultPasskeys(meta);
  const idx = credentials.findIndex((c) => c.id === credentialId);
  if (idx < 0) throw new Error("Passkey not found.");
  const next = [...credentials];
  next[idx] = { ...next[idx], counter };
  saveVaultMeta({ ...meta, credentials: next });
}

/** Register or replace a passkey entry; with PRF wraps the DEK for that credential. */
export function upsertPasskey(
  dek: Buffer,
  opts: {
    credentialId: string;
    publicKey: string;
    counter?: number;
    name?: string;
    prfKey?: Buffer | null;
    prfEvalFirst?: Buffer | null;
  },
) {
  const meta = loadVaultMeta();
  if (!meta) throw new Error("Vault is not configured.");

  const credentialId = String(opts.credentialId || "").trim();
  const publicKey = String(opts.publicKey || "").trim();
  if (!credentialId || !publicKey) throw new Error("Invalid passkey credential.");

  const credentials = listVaultPasskeys(meta);
  const existingIdx = credentials.findIndex((c) => c.id === credentialId);
  const existing = existingIdx >= 0 ? credentials[existingIdx] : null;
  const name =
    String(opts.name || "").trim().slice(0, 64) ||
    existing?.name ||
    `Passkey ${credentials.length + (existing ? 0 : 1)}`;

  let prfEnabled = false;
  let prfSalt: string | undefined;
  let prfWrap: string | undefined;
  let sharedEval = meta.prfEvalFirst;

  if (opts.prfKey && opts.prfKey.length) {
    const evalFirst =
      opts.prfEvalFirst?.length
        ? Buffer.from(opts.prfEvalFirst)
        : sharedEval
          ? fromB64(sharedEval)
          : randomBytes(32);
    sharedEval = b64(evalFirst);
    prfSalt = b64(randomBytes(16));
    const kek = scryptSync(opts.prfKey, fromB64(prfSalt), 32, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    prfWrap = wrapKey(kek, dek);
    prfEnabled = true;
  } else if (
    !vaultHasPassphrase(meta) &&
    !vaultHasPin(meta) &&
    !vaultPrfUnlockEnabled(meta)
  ) {
    throw new Error(
      "This device did not return a PRF key. Keep a PIN or recovery passphrase, or use a passkey that supports secure unlock.",
    );
  } else if (!vaultHasPassphrase(meta) && !vaultHasPin(meta)) {
    throw new Error(
      "This device did not return a PRF key. Keep a PIN or recovery passphrase, or use a passkey that supports secure unlock.",
    );
  }

  const row: VaultPasskey = {
    id: credentialId,
    publicKey,
    counter: opts.counter ?? existing?.counter ?? 0,
    name,
    createdAt: existing?.createdAt || Date.now(),
    prfEnabled,
    prfSalt,
    prfWrap,
  };

  const nextCreds = [...credentials];
  if (existingIdx >= 0) nextCreds[existingIdx] = row;
  else nextCreds.push(row);

  const next: VaultMeta = {
    ...meta,
    credentials: nextCreds,
  };
  if (sharedEval) next.prfEvalFirst = sharedEval;
  saveVaultMeta(next);
  return { credentialId, prfEnabled, name };
}

/** @deprecated Prefer upsertPasskey: kept for older call sites. */
export function attachPrfWrap(
  dek: Buffer,
  prfKey: Buffer,
  credentialId: string,
  publicKey: string,
  prfEvalFirst?: Buffer,
) {
  return upsertPasskey(dek, {
    credentialId,
    publicKey,
    prfKey,
    prfEvalFirst,
  });
}

export function getPrfEvalFirst(): Buffer | null {
  const meta = loadVaultMeta();
  if (!meta?.prfEvalFirst) return null;
  return fromB64(meta.prfEvalFirst);
}

export function unlockDekWithPrf(prfKey: Buffer, credentialId?: string | null) {
  const meta = loadVaultMeta();
  if (!meta || !vaultPrfUnlockEnabled(meta)) {
    throw new Error("Passkey unlock is not available. Use your recovery passphrase.");
  }
  const credentials = listVaultPasskeys(meta).filter((c) =>
    Boolean(c.prfEnabled && c.prfSalt && c.prfWrap),
  );
  const ordered = credentialId
    ? [
        ...credentials.filter((c) => c.id === credentialId),
        ...credentials.filter((c) => c.id !== credentialId),
      ]
    : credentials;

  for (const cred of ordered) {
    try {
      const kek = scryptSync(prfKey, fromB64(cred.prfSalt!), 32, {
        N: 16384,
        r: 8,
        p: 1,
        maxmem: 64 * 1024 * 1024,
      });
      return unwrapKey(kek, cred.prfWrap!);
    } catch {
      /* try next credential */
    }
  }
  throw new Error("Passkey unlock failed.");
}

export function saveEncryptedSimplefinUrl(dek: Buffer, accessUrl: string) {
  const box = encryptSecret(dek, accessUrl.trim());
  setSetting(VAULT_SFIN_KEY, JSON.stringify(box));
  // Clear legacy plaintext setting when vaulting.
  setSetting("simplefin_access_url", "");
}

export function loadEncryptedSimplefinUrl(dek: Buffer): string {
  const raw = getSetting(VAULT_SFIN_KEY, "");
  if (!raw) return "";
  try {
    const box = JSON.parse(raw) as SecretBox;
    if (!box?.iv || !box?.tag || !box?.ct) return "";
    return decryptSecret(dek, box);
  } catch {
    return "";
  }
}

function saveEncryptedVaultValue(dek: Buffer, key: string, plaintext: string) {
  const box = encryptSecret(dek, plaintext);
  setSetting(key, JSON.stringify(box));
}

function loadEncryptedVaultValue(dek: Buffer, key: string): string {
  const raw = getSetting(key, "");
  if (!raw) return "";
  try {
    const box = JSON.parse(raw) as SecretBox;
    if (!box?.iv || !box?.tag || !box?.ct) return "";
    return decryptSecret(dek, box);
  } catch {
    return "";
  }
}

export function saveEncryptedPlaidSecret(dek: Buffer, secret: string) {
  saveEncryptedVaultValue(dek, VAULT_PLAID_SECRET_KEY, secret.trim());
  setSetting("plaid_secret", "");
}

export function loadEncryptedPlaidSecret(dek: Buffer): string {
  return loadEncryptedVaultValue(dek, VAULT_PLAID_SECRET_KEY);
}

export function saveEncryptedPlaidTokens(dek: Buffer, tokensJson: string) {
  saveEncryptedVaultValue(dek, VAULT_PLAID_TOKENS_KEY, tokensJson);
  setSetting("plaid_access_tokens", "");
}

export function loadEncryptedPlaidTokens(dek: Buffer): string {
  return loadEncryptedVaultValue(dek, VAULT_PLAID_TOKENS_KEY);
}

export function clearVaultSecrets() {
  const db = getDb();
  db.prepare("DELETE FROM settings WHERE key IN (?, ?, ?, ?, ?)").run(
    VAULT_META_KEY,
    VAULT_SFIN_KEY,
    VAULT_PLAID_SECRET_KEY,
    VAULT_PLAID_TOKENS_KEY,
    AUTO_LOCK_KEY,
  );
}

export function getAutoLockMinutes() {
  const n = Number(getSetting(AUTO_LOCK_KEY, "15"));
  if (!Number.isFinite(n) || n < 0) return 15;
  return Math.min(240, Math.floor(n));
}

export function setAutoLockMinutes(minutes: number) {
  const n = Math.min(240, Math.max(0, Math.floor(minutes)));
  setSetting(AUTO_LOCK_KEY, String(n));
  return n;
}

export function safeEqualStr(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
