import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type BootstrapConfig = {
  settingsPath: string;
  /** Currently attached / active ledger (live or a shelf). */
  transactionsPath: string;
  /** Writable working ledger; shelves are read-only when active !== live. */
  liveTransactionsPath: string;
  setupComplete: boolean;
  /** @deprecated Legacy single-file path; used only while migrating old bootstrap JSON. */
  dbPath?: string;
};

const root = process.cwd();
const BOOTSTRAP_PATH =
  process.env.FINN_BOOTSTRAP || path.join(root, "config", "finn-bootstrap.json");

function defaultDataDir() {
  return process.env.FINN_DATA_DIR || path.join(root, "data");
}

export function defaultSettingsPath() {
  if (process.env.FINN_SETTINGS_PATH?.trim()) {
    return path.resolve(process.env.FINN_SETTINGS_PATH.trim());
  }
  return path.join(defaultDataDir(), "settings.db");
}

export function defaultTransactionsPath(settingsPath = defaultSettingsPath()) {
  if (process.env.FINN_TRANSACTIONS_PATH?.trim()) {
    return path.resolve(process.env.FINN_TRANSACTIONS_PATH.trim());
  }
  return path.join(path.dirname(settingsPath), "transactions.db");
}

/** Legacy monolith path (FINN_DB_PATH or data/finn.db). */
export function legacyMonolithDbPath() {
  if (process.env.FINN_DB_PATH?.trim()) {
    return path.resolve(process.env.FINN_DB_PATH.trim());
  }
  return path.join(defaultDataDir(), "finn.db");
}

export function archivesDir(settingsPath = readBootstrap().settingsPath) {
  return path.join(path.dirname(settingsPath), "archives");
}

export function bootstrapPath() {
  return BOOTSTRAP_PATH;
}

function normalizeBootstrap(raw: Partial<BootstrapConfig> & { dbPath?: string }): BootstrapConfig | null {
  const settingsPath = String(raw.settingsPath || "").trim();
  const transactionsPath = String(raw.transactionsPath || "").trim();
  const liveTransactionsPath = String(raw.liveTransactionsPath || transactionsPath || "").trim();

  if (settingsPath && transactionsPath) {
    const settings = path.resolve(settingsPath);
    const tx = path.resolve(transactionsPath);
    const live = path.resolve(liveTransactionsPath || tx);
    return {
      settingsPath: settings,
      transactionsPath: tx,
      liveTransactionsPath: live,
      setupComplete: Boolean(raw.setupComplete),
    };
  }

  // Legacy: single dbPath → treat as monolith until migrate runs; expose as settingsPath
  // pointing at the monolith so recovery/session still resolve a file.
  const legacy = String(raw.dbPath || "").trim();
  if (legacy) {
    const resolved = path.resolve(legacy);
    return {
      settingsPath: resolved,
      transactionsPath: resolved,
      liveTransactionsPath: resolved,
      setupComplete: Boolean(raw.setupComplete),
      dbPath: resolved,
    };
  }

  return null;
}

let cachedBootstrap: { mtimeMs: number; config: BootstrapConfig } | null = null;

export function readBootstrap(): BootstrapConfig {
  try {
    const stat = fs.statSync(BOOTSTRAP_PATH);
    if (cachedBootstrap && cachedBootstrap.mtimeMs === stat.mtimeMs) {
      return cachedBootstrap.config;
    }
    const raw = fs.readFileSync(BOOTSTRAP_PATH, "utf8");
    const j = JSON.parse(raw) as Partial<BootstrapConfig> & { dbPath?: string };
    const normalized = normalizeBootstrap(j);
    if (normalized) {
      cachedBootstrap = { mtimeMs: stat.mtimeMs, config: normalized };
      return normalized;
    }
  } catch {
    cachedBootstrap = null;
    /* missing or invalid */
  }

  // Env-only defaults (no bootstrap file yet).
  if (process.env.FINN_DB_PATH?.trim() && !process.env.FINN_SETTINGS_PATH?.trim()) {
    const mono = path.resolve(process.env.FINN_DB_PATH.trim());
    return {
      settingsPath: mono,
      transactionsPath: mono,
      liveTransactionsPath: mono,
      setupComplete: false,
      dbPath: mono,
    };
  }

  const settingsPath = defaultSettingsPath();
  const transactionsPath = defaultTransactionsPath(settingsPath);
  return {
    settingsPath,
    transactionsPath,
    liveTransactionsPath: transactionsPath,
    setupComplete: false,
  };
}

export function writeBootstrap(next: BootstrapConfig) {
  const settingsPath = assertSafeDbPath(String(next.settingsPath || "").trim());
  const transactionsPath = assertSafeDbPath(String(next.transactionsPath || "").trim());
  const liveTransactionsPath = assertSafeDbPath(
    String(next.liveTransactionsPath || transactionsPath).trim(),
  );
  fs.mkdirSync(path.dirname(BOOTSTRAP_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.mkdirSync(path.dirname(transactionsPath), { recursive: true });
  fs.mkdirSync(path.dirname(liveTransactionsPath), { recursive: true });
  const payload: BootstrapConfig = {
    settingsPath,
    transactionsPath,
    liveTransactionsPath,
    setupComplete: Boolean(next.setupComplete),
  };
  fs.writeFileSync(BOOTSTRAP_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  try {
    cachedBootstrap = { mtimeMs: fs.statSync(BOOTSTRAP_PATH).mtimeMs, config: payload };
  } catch {
    cachedBootstrap = null;
  }
  return payload;
}

export function clearBootstrapSetup() {
  const cur = readBootstrap();
  return writeBootstrap({ ...cur, setupComplete: false });
}

export function isLedgerReadOnly(boot: BootstrapConfig = readBootstrap()) {
  return path.resolve(boot.transactionsPath) !== path.resolve(boot.liveTransactionsPath);
}

export function isValidDbFileName(name: string) {
  const base = path.basename(String(name || "").trim());
  return /^[^/\\]+\.db$/i.test(base) && !base.startsWith(".");
}

export function assertSafeDbPath(candidate: string) {
  const resolved = path.resolve(String(candidate || "").trim());
  if (!resolved.toLowerCase().endsWith(".db")) {
    throw new Error("Database path must end with .db");
  }
  if (!isValidDbFileName(path.basename(resolved))) {
    throw new Error("Invalid database file name.");
  }
  const banned = ["/", "/etc", "/bin", "/usr", "/System", "/private/etc"];
  const dir = path.dirname(resolved);
  if (banned.includes(dir)) {
    throw new Error("Choose a folder under your home directory or project data.");
  }
  return resolved;
}

/** Default live ledger path beside a chosen settings.db. */
export function companionTransactionsPath(settingsPath: string) {
  return path.join(path.dirname(assertSafeDbPath(settingsPath)), "transactions.db");
}

export function fsBrowseRoots() {
  const home = os.homedir();
  const roots: { label: string; path: string }[] = [
    { label: "Home", path: home },
    { label: "Project data", path: path.join(root, "data") },
  ];
  const volumes = "/Volumes";
  if (process.platform === "darwin" && fs.existsSync(volumes)) {
    roots.push({ label: "Volumes", path: volumes });
  }
  return roots;
}
