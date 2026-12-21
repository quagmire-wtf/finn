#!/usr/bin/env node
/**
 * post-commit: bump Finn's semver in package.json (+ package-lock.json) from the commit
 * message, then amend the bump into that same commit.
 *
 * The level comes from the commit message (Conventional Commits or plain English, since
 * IDE-generated messages usually look like "Add X ..." rather than "feat: X"):
 *   `type!:` header, `BREAKING CHANGE:` footer, or the word BREAKING     -> major
 *   `feat:` / `feat(scope):`, or a header starting with Add, Implement,
 *   Introduce, Create, Build, Support, Enable, Allow                      -> minor
 *   anything else (fix, chore, docs, Update, Refactor, ...)               -> patch
 *
 * Skipped for amends, merges, rebases, cherry-picks, and reverts in progress so rewriting
 * history doesn't re-bump. Set FINN_SKIP_VERSION_BUMP=1 to skip a single commit.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

if (process.env.FINN_SKIP_VERSION_BUMP === "1") process.exit(0);

const root = git("rev-parse", "--show-toplevel");
const gitDir = git("rev-parse", "--absolute-git-dir");

const inProgress = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"];
if (inProgress.some((f) => fs.existsSync(path.join(gitDir, f)))) process.exit(0);

// Also guards against re-running on our own amend below.
const reflogSubject = git("reflog", "-1", "--format=%gs");
if (/^commit \((amend|merge)\)/.test(reflogSubject)) process.exit(0);

const files = ["package.json", "package-lock.json"].filter((f) => fs.existsSync(path.join(root, f)));

// Never sweep unrelated, uncommitted edits to these files into the commit.
try {
  execFileSync("git", ["diff", "--quiet", "--", ...files], { cwd: root });
} catch {
  console.warn("[version] package.json or package-lock.json has uncommitted changes; skipping bump.");
  process.exit(0);
}

const message = git("log", "-1", "--format=%B");
const header = (message.split("\n", 1)[0] || "").trim();
const breaking =
  /^\w+(\([^)]*\))?!:/.test(header) || /^BREAKING[ -]CHANGE:/m.test(message) || /\bBREAKING\b/.test(header);
const feature =
  /^feat(\([^)]*\))?:/i.test(header) ||
  /^(add|adds|added|implement|implements|implemented|introduce|introduces|introduced|create|creates|created|build|builds|built|support|supports|enable|enables|allow|allows)\b/i.test(
    header,
  );
const level = breaking ? "major" : feature ? "minor" : "patch";

const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const current = String(pkg.version || "0.0.0");
const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(current);
if (!parts) {
  console.warn(`[version] "${current}" is not semver; skipping bump.`);
  process.exit(0);
}
let [major, minor, patch] = parts.slice(1).map(Number);
if (level === "major") {
  major += 1;
  minor = 0;
  patch = 0;
} else if (level === "minor") {
  minor += 1;
  patch = 0;
} else {
  patch += 1;
}
const next = `${major}.${minor}.${patch}`;

const writeJson = (file, data) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");

pkg.version = next;
writeJson(pkgPath, pkg);

const lockPath = path.join(root, "package-lock.json");
if (files.includes("package-lock.json")) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = next;
  if (lock.packages?.[""]) lock.packages[""].version = next;
  writeJson(lockPath, lock);
}

execFileSync("git", ["add", "--", ...files], { cwd: root });
execFileSync("git", ["commit", "--amend", "--no-edit", "--no-verify"], {
  cwd: root,
  stdio: "ignore",
  env: { ...process.env, FINN_SKIP_VERSION_BUMP: "1" },
});

console.log(`[version] Finn ${current} -> ${next} (${level})`);
