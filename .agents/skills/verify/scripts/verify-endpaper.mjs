#!/usr/bin/env node
/**
 * Endpaper isolated verification driver.
 * Usage:
 *   node .agents/skills/verify/scripts/verify-endpaper.mjs launch [--port 3025] [--run-id <id>]
 *   node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id <id>
 *   node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id <id> --feature <name>
 *   node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id <id>
 */
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const INSTANCE_BASE = "/tmp/endpaper-verify";
const EVIDENCE_BASE = "/tmp/endpaper-verify-evidence";

const OWNER_EMAIL = "verify-owner@endpaper.local";
const OWNER_USERNAME = "verify_owner";
const OWNER_PASSWORD = "VerifyPass123!";

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, flags };
}

function getInstanceDir(runId) {
  if (!runId || !/^[a-zA-Z0-9_-]+$/.test(runId)) {
    throw new Error("Valid --run-id (alphanumeric, _, -) is required.");
  }
  return path.join(INSTANCE_BASE, runId);
}

function readState(runId) {
  const statePath = path.join(getInstanceDir(runId), "state.json");
  if (!fs.existsSync(statePath)) {
    throw new Error(`No verification instance found for run-id "${runId}" (${statePath}).`);
  }
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function resolveDistDir(flagDistDir) {
  const explicit =
    (typeof flagDistDir === "string" && flagDistDir.trim()) ||
    (process.env.NEXT_DIST_DIR || "").trim();
  if (explicit) return explicit;
  if (fs.existsSync(path.join(REPO_ROOT, ".next-verify", "BUILD_ID"))) {
    return ".next-verify";
  }
  return ".next";
}

function readRepoBuildId(distDir = ".next") {
  const buildIdPath = path.join(REPO_ROOT, distDir, "BUILD_ID");
  if (!fs.existsSync(buildIdPath)) return null;
  return fs.readFileSync(buildIdPath, "utf8").trim();
}

function readGitSha() {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd: REPO_ROOT,
      encoding: "utf8"
    }).trim();
  } catch {
    return "unknown";
  }
}

async function waitForHttp(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/auth`, { cache: "no-store" });
      if (res.ok) return true;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function waitForReady(url, dbPath, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/auth`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (typeof json.authenticated === "boolean" && fs.existsSync(dbPath)) {
          const db = new DatabaseSync(dbPath, { readOnly: true });
          try {
            const row = db
              .prepare("SELECT COUNT(*) AS cnt FROM users")
              .get();
            if (Number(row?.cnt ?? 0) >= 1) {
              return true;
            }
          } finally {
            db.close();
          }
        }
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function cmdLaunch(flags) {
  const runId = flags["run-id"] || `run-${Date.now()}`;
  const port = Number(flags.port || 3025);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid port: ${flags.port}`);
  }
  if (port === 3000) {
    throw new Error("Refusing to launch verification on production port 3000.");
  }

  const distDir = resolveDistDir(flags["dist-dir"]);
  const buildId = readRepoBuildId(distDir);
  if (!buildId) {
    throw new Error(
      `Missing ${distDir}/BUILD_ID. Run \`npm run build:verify\` (or \`npm run build\` in CI) first.`
    );
  }

  const instanceDir = getInstanceDir(runId);
  const appDir = path.join(instanceDir, "app");
  const dataDir = path.join(appDir, ".data");
  const dbPath = path.join(dataDir, "library.db");
  const emailCaptureFile = path.join(dataDir, "email-capture.jsonl");
  const logFile = path.join(instanceDir, "server.log");
  const evidenceDir = path.join(EVIDENCE_BASE, runId);

  if (fs.existsSync(instanceDir)) {
    throw new Error(
      `Instance directory already exists (${instanceDir}). Run cleanup first or pick a new --run-id.`
    );
  }

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(evidenceDir, { recursive: true });

  // Symlink read-only app assets into disposable appDir so process.cwd()/.data is 100% isolated
  for (const entry of [
    "package.json",
    "next.config.ts",
    "config",
    "public",
    "node_modules",
    distDir
  ]) {
    const src = path.join(REPO_ROOT, entry);
    const dst = path.join(appDir, entry);
    if (fs.existsSync(src)) {
      fs.symlinkSync(src, dst);
    }
  }

  const nextBin = path.join(REPO_ROOT, "node_modules", ".bin", "next");
  const outFd = fs.openSync(logFile, "a");
  const url = `http://127.0.0.1:${port}`;

  const child = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: appDir,
    detached: true,
    stdio: ["ignore", outFd, outFd],
    env: {
      ...process.env,
      NODE_ENV: "production",
      NEXT_DIST_DIR: distDir,
      APP_URL: url,
      EMAIL_CAPTURE_FILE: emailCaptureFile,
      OWNER_EMAIL,
      OWNER_USERNAME,
      OWNER_PASSWORD,
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      RESEND_API_KEY: "",
      EMAIL_FROM: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: ""
    }
  });
  child.unref();
  fs.closeSync(outFd);

  const state = {
    runId,
    pid: child.pid,
    port,
    url,
    appDir,
    dataDir,
    dbPath,
    emailCaptureFile,
    logFile,
    evidenceDir,
    distDir,
    buildId,
    gitSha: readGitSha(),
    owner: {
      email: OWNER_EMAIL,
      username: OWNER_USERNAME,
      password: OWNER_PASSWORD
    },
    startedAt: new Date().toISOString()
  };

  fs.writeFileSync(
    path.join(instanceDir, "state.json"),
    JSON.stringify(state, null, 2)
  );

  // Wait for HTTP readiness first, then trigger SQLite init & owner seed if DB does not exist yet
  const httpUp = await waitForHttp(url, 25_000);
  if (httpUp && !fs.existsSync(dbPath)) {
    try {
      const seedRes = await fetch(`${url}/api/auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: OWNER_USERNAME,
          password: OWNER_PASSWORD
        })
      });
      const setCookie = seedRes.headers.get("set-cookie");
      if (setCookie) {
        const cookiePair = setCookie.split(";")[0];
        await fetch(`${url}/api/auth`, {
          method: "DELETE",
          headers: { Cookie: cookiePair }
        });
      }
    } catch {
      // ignore; waitForReady below will report failure if seeding did not complete
    }
  }

  const readyAfterSeed = await waitForReady(url, dbPath, 15_000);
  if (!readyAfterSeed) {
    const tail = fs.existsSync(logFile)
      ? fs.readFileSync(logFile, "utf8").slice(-1200)
      : "";
    throw new Error(
      `Verification server failed readiness check at ${url}.\nLog tail:\n${tail}`
    );
  }

  console.log(JSON.stringify({ ok: true, ...state }, null, 2));
}

async function cmdDoctor(flags) {
  const state = readState(flags["run-id"]);
  const distDir = state.distDir || ".next";
  const checks = {
    pidAlive: isPidAlive(state.pid),
    buildMatches: readRepoBuildId(distDir) === state.buildId,
    isolatedDataDir:
      state.dataDir.startsWith(INSTANCE_BASE) &&
      fs.existsSync(state.dbPath) &&
      path.resolve(state.dbPath) !== path.resolve(REPO_ROOT, ".data", "library.db"),
    httpReady: false,
    ownerSeeded: false,
    pdf2epubReady: false
  };

  try {
    const res = await fetch(`${state.url}/api/auth`, { cache: "no-store" });
    checks.httpReady = res.ok;
  } catch {
    checks.httpReady = false;
  }

  if (checks.isolatedDataDir) {
    const db = new DatabaseSync(state.dbPath, { readOnly: true });
    try {
      const owner = db
        .prepare("SELECT id, email, username FROM users WHERE username = ?")
        .get(state.owner.username);
      checks.ownerSeeded = Boolean(owner);
    } finally {
      db.close();
    }
  }

  try {
    const r = await fetch("http://127.0.0.1:8080/readyz", {
      signal: AbortSignal.timeout(2000)
    });
    checks.pdf2epubReady = r.ok;
  } catch {
    checks.pdf2epubReady = false;
  }

  const ok =
    checks.pidAlive &&
    checks.buildMatches &&
    checks.isolatedDataDir &&
    checks.httpReady &&
    checks.ownerSeeded;

  console.log(
    JSON.stringify(
      {
        ok,
        runId: state.runId,
        url: state.url,
        pid: state.pid,
        gitSha: state.gitSha,
        buildId: state.buildId,
        dataDir: state.dataDir,
        evidenceDir: state.evidenceDir,
        checks
      },
      null,
      2
    )
  );
  if (!ok) process.exit(1);
}

async function cmdDrive(flags) {
  const state = readState(flags["run-id"]);
  const feature = flags.feature;
  if (!feature) {
    throw new Error(
      "--feature is required (auth-sessions | profile-update | add-book | shelf-and-journal | pdf2epub-health)."
    );
  }

  const outDir = path.join(flags["evidence-dir"] || state.evidenceDir, feature);
  fs.mkdirSync(outDir, { recursive: true });

  if (feature === "pdf2epub-health") {
    const res = await fetch("http://127.0.0.1:8080/readyz");
    const body = await res.text();
    const record = {
      feature,
      endpoint: "http://127.0.0.1:8080/readyz",
      status: res.status,
      body
    };
    fs.writeFileSync(
      path.join(outDir, "readyz.json"),
      JSON.stringify(record, null, 2)
    );
    console.log(JSON.stringify({ ok: res.ok, evidenceDir: outDir, record }, null, 2));
    if (!res.ok) process.exit(1);
    return;
  }

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 }
  });
  const page = await context.newPage();

  const runtimeErrors = [];
  const badResponses = [];
  page.on("pageerror", (err) => runtimeErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (!txt.includes("fonts.googleapis.com") && !txt.includes("covers.openlibrary.org")) {
        runtimeErrors.push(`console.error: ${txt}`);
      }
    }
  });
  page.on("response", (res) => {
    if (res.url().startsWith(state.url) && res.status() >= 400) {
      badResponses.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  const steps = [];
  const capture = async (name) => {
    const pngPath = path.join(outDir, `${name}.png`);
    const ariaPath = path.join(outDir, `${name}.aria.txt`);
    await page.screenshot({ path: pngPath, fullPage: false });
    const aria = await page.locator("body").ariaSnapshot();
    fs.writeFileSync(ariaPath, aria, "utf8");
    return { pngPath, ariaPath };
  };

  const dismissOwnerLetterIfOpen = async () => {
    const enterBtn = page.getByRole("button", { name: /enter your library/i });
    if (await enterBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await enterBtn.click();
      await enterBtn.waitFor({ state: "hidden", timeout: 10_000 });
    }
  };

  const signInOwner = async () => {
    await page.goto(state.url, { waitUntil: "networkidle" });
    await page.locator("#auth-identifier").fill(state.owner.username);
    await page.locator("#auth-password").fill(state.owner.password);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.getByTestId("bookshelf-3d").waitFor({ state: "visible", timeout: 15_000 });
    await dismissOwnerLetterIfOpen();
  };

  try {
    let dbCheck = {};

    if (feature === "profile-update") {
      await signInOwner();
      steps.push({ step: "signed-in", ...(await capture("01-before-profile")) });

      await page.getByTestId("desktop-account-btn").click();
      await page.locator("#account-modal-title").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /^edit$/i }).click();
      const targetName = `Verify Reader ${state.runId.slice(-4)}`;
      await page.locator("#account-display-name").fill(targetName);
      await page.getByRole("button", { name: /save profile/i }).click();
      await page.locator("[role='status']").first().waitFor({ state: "visible" });

      const headerTextBeforeReload = await page
        .getByTestId("desktop-account-btn")
        .innerText();
      const headerTitleBeforeReload = await page
        .getByTestId("desktop-account-btn")
        .getAttribute("title");
      steps.push({
        step: "saved-profile-immediate",
        headerTextBeforeReload,
        headerTitleBeforeReload,
        ...(await capture("02-after-save-immediate"))
      });

      if (!headerTextBeforeReload.includes(targetName)) {
        throw new Error(
          `Header did not update immediately. Expected "${targetName}", got "${headerTextBeforeReload}".`
        );
      }

      await page.reload({ waitUntil: "networkidle" });
      await page.getByTestId("bookshelf-3d").waitFor({ state: "visible" });
      const headerTextAfterReload = await page
        .getByTestId("desktop-account-btn")
        .innerText();
      steps.push({
        step: "persisted-after-reload",
        headerTextAfterReload,
        ...(await capture("03-after-reload"))
      });

      if (!headerTextAfterReload.includes(targetName)) {
        throw new Error(
          `Header did not persist after reload. Expected "${targetName}", got "${headerTextAfterReload}".`
        );
      }

      const db = new DatabaseSync(state.dbPath, { readOnly: true });
      try {
        const row = db
          .prepare("SELECT id, username, display_name FROM users WHERE username = ?")
          .get(state.owner.username);
        dbCheck = { userRow: row };
        if (row?.display_name !== targetName) {
          throw new Error(`DB display_name mismatch: ${JSON.stringify(row)}`);
        }
      } finally {
        db.close();
      }
    } else if (feature === "auth-sessions") {
      await page.goto(state.url, { waitUntil: "networkidle" });
      steps.push({ step: "auth-gate", ...(await capture("01-auth-gate")) });

      const rememberBox = page.locator("#auth-remember-me");
      const checkedByDefault = await rememberBox.isChecked();
      if (!checkedByDefault) {
        throw new Error("Expected #auth-remember-me to be checked by default.");
      }

      await page.locator("#auth-identifier").fill(state.owner.username);
      await page.locator("#auth-password").fill(state.owner.password);
      await page.getByRole("button", { name: /^sign in$/i }).click();
      await page.getByTestId("bookshelf-3d").waitFor({ state: "visible", timeout: 15_000 });
      await dismissOwnerLetterIfOpen();

      await page.getByTestId("desktop-account-btn").click();
      await page.getByTestId("active-sessions-section").waitFor({ state: "visible" });
      await page.getByText(/This device/i).waitFor({ state: "visible", timeout: 10_000 });
      steps.push({ step: "active-sessions-modal", ...(await capture("02-active-sessions")) });

      const db = new DatabaseSync(state.dbPath, { readOnly: true });
      let countBeforeSignOut = 0;
      let sessionsBeforeSignOut = [];
      try {
        const rows = db
          .prepare("SELECT id, remember_me, expires_at FROM auth_sessions")
          .all();
        countBeforeSignOut = rows.length;
        sessionsBeforeSignOut = rows;
        if (rows.length < 1 || !rows.some((r) => Number(r.remember_me) === 1)) {
          throw new Error(`Unexpected auth_sessions state: ${JSON.stringify(rows)}`);
        }
      } finally {
        db.close();
      }

      await page.getByRole("button", { name: /^sign out$/i }).click();
      await page.locator("#auth-identifier").waitFor({ state: "visible", timeout: 15_000 });
      const cookiesAfterSignOut = await context.cookies();
      const remainingSessionCookies = cookiesAfterSignOut.filter(
        (c) => c.name === "endpaper_session" || c.name === "ex_libris_mila_session"
      );
      if (remainingSessionCookies.length > 0) {
        throw new Error(
          `Expected session cookies to be cleared on Sign Out, found: ${JSON.stringify(remainingSessionCookies)}`
        );
      }
      steps.push({ step: "signed-out", ...(await capture("03-after-signout")) });

      const dbAfter = new DatabaseSync(state.dbPath, { readOnly: true });
      try {
        const rowsAfter = dbAfter
          .prepare("SELECT id, remember_me, expires_at FROM auth_sessions")
          .all();
        dbCheck = {
          activeSessionCount: countBeforeSignOut,
          activeSessionCountAfterSignOut: rowsAfter.length,
          sessions: sessionsBeforeSignOut
        };
        if (rowsAfter.length >= countBeforeSignOut) {
          throw new Error(
            `Expected auth_sessions count to decrease after Sign Out (before=${countBeforeSignOut}, after=${rowsAfter.length}).`
          );
        }
      } finally {
        dbAfter.close();
      }
    } else if (feature === "add-book") {
      await signInOwner();
      await page.getByRole("button", { name: /add book/i }).first().click();
      const dialog = page.getByRole("dialog", { name: /add a book/i });
      await dialog.waitFor({ state: "visible" });
      const heading = await dialog.locator("#add-book-heading").innerText();
      if (/mila/i.test(heading)) {
        throw new Error(`Found non-generic heading in AddBookModal: "${heading}"`);
      }
      steps.push({ step: "add-book-open", heading, ...(await capture("01-add-book-open")) });

      await dialog.getByRole("button", { name: /upload file/i }).click();
      await dialog.getByText(/BROWSE FILES/i).waitFor({ state: "visible" });
      steps.push({ step: "upload-tab", ...(await capture("02-upload-tab")) });

      await dialog.getByRole("button", { name: /manual/i }).click();
      const title = `Verification Manual Book ${state.runId.slice(-4)}`;
      await dialog.locator("input[required]").first().fill(title);
      await dialog.getByRole("button", { name: /add to shelf/i }).click();
      await dialog.waitFor({ state: "hidden", timeout: 15_000 });
      steps.push({ step: "book-created", title, ...(await capture("03-shelf-after-add")) });

      const db = new DatabaseSync(state.dbPath, { readOnly: true });
      try {
        const row = db
          .prepare("SELECT id, title, source FROM books WHERE title = ?")
          .get(title);
        dbCheck = { createdBook: row };
        if (!row) throw new Error(`Book "${title}" not persisted in SQLite.`);
      } finally {
        db.close();
      }
    } else if (feature === "shelf-and-journal") {
      await signInOwner();
      await page.getByRole("button", { name: "Journal", exact: true }).click();
      await page.getByRole("dialog", { name: /journal/i }).waitFor({ state: "visible" });
      await page.getByTestId("book-detail-header").waitFor({ state: "visible" });
      steps.push({ step: "journal-open", ...(await capture("01-journal-open")) });

      const db = new DatabaseSync(state.dbPath, { readOnly: true });
      try {
        const count = db.prepare("SELECT COUNT(*) AS cnt FROM books").get();
        const journalCount = db
          .prepare("SELECT COUNT(*) AS cnt FROM books WHERE is_personal_journal = 1")
          .get();
        const totalBooks = Number(count?.cnt ?? 0);
        const personalJournals = Number(journalCount?.cnt ?? 0);
        dbCheck = { totalBooks, personalJournals };
        if (totalBooks < 1 || personalJournals < 1) {
          throw new Error(
            `Expected at least 1 book and 1 personal journal in SQLite, got ${JSON.stringify(dbCheck)}.`
          );
        }
      } finally {
        db.close();
      }
    } else {
      throw new Error(`Unknown feature "${feature}".`);
    }

    const transcript = {
      ok: runtimeErrors.length === 0 && badResponses.length === 0,
      runId: state.runId,
      feature,
      url: state.url,
      runtimeErrors,
      badResponses,
      dbCheck,
      steps
    };
    fs.writeFileSync(
      path.join(outDir, "transcript.json"),
      JSON.stringify(transcript, null, 2)
    );
    console.log(JSON.stringify(transcript, null, 2));
    if (!transcript.ok) process.exit(1);
  } finally {
    await browser.close();
  }
}

async function cmdCleanup(flags) {
  const runId = flags["run-id"];
  const instanceDir = getInstanceDir(runId);
  const statePath = path.join(instanceDir, "state.json");
  let stoppedPid = null;
  let evidenceDir = path.join(EVIDENCE_BASE, runId);

  if (fs.existsSync(statePath)) {
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    evidenceDir = state.evidenceDir || evidenceDir;
    if (state.pid && isPidAlive(state.pid)) {
      try {
        process.kill(state.pid, "SIGTERM");
      } catch {
        // ignore
      }
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline && isPidAlive(state.pid)) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (isPidAlive(state.pid)) {
        try {
          process.kill(state.pid, "SIGKILL");
        } catch {
          // ignore
        }
      }
      stoppedPid = state.pid;
    }
  }

  if (fs.existsSync(instanceDir)) {
    fs.rmSync(instanceDir, { recursive: true, force: true });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        runId,
        stoppedPid,
        removedInstanceDir: instanceDir,
        preservedEvidenceDir: evidenceDir,
        evidenceExists: fs.existsSync(evidenceDir)
      },
      null,
      2
    )
  );
}

const { command, flags } = parseArgs(process.argv.slice(2));
try {
  if (command === "launch") await cmdLaunch(flags);
  else if (command === "doctor") await cmdDoctor(flags);
  else if (command === "drive") await cmdDrive(flags);
  else if (command === "cleanup") await cmdCleanup(flags);
  else {
    console.error(
      "Usage: verify-endpaper.mjs <launch|doctor|drive|cleanup> [--run-id <id>] [--port 3025] [--feature <name>]"
    );
    process.exit(2);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
