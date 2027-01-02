import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument, rgb } from "pdf-lib";
import { expect, type Locator, type Page } from "@playwright/test";

export const DATA_FILE = path.join(process.cwd(), ".data", "library.json");
export const BACKUP_FILE = path.join(
  process.cwd(),
  ".data",
  "library.cross-device-backup.json"
);
export const DB_FILE = path.join(process.cwd(), ".data", "library.db");
export const DB_BACKUP_FILE = path.join(
  process.cwd(),
  ".data",
  "library.cross-device-backup.db"
);
export const COVERS_DIR = path.join(process.cwd(), ".data", "covers");
export const EBOOKS_DIR = path.join(process.cwd(), ".data", "ebooks");
export const E2E_EMAIL_CAPTURE_FILE = path.join(
  process.cwd(),
  ".data",
  "e2e-email-capture.jsonl"
);

function readEnvValue(key: string): string | undefined {
  if (process.env[key]?.trim()) {
    return process.env[key]!.trim().replace(/^['"]|['"]$/g, "");
  }
  const envPath = path.join(process.cwd(), ".env.local");
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    const pattern = new RegExp(`^\\s*${key}\\s*=(.*)$`);
    for (const line of lines) {
      const m = line.match(pattern);
      if (m && m[1].trim().length > 0) {
        return m[1].trim().replace(/^['"]|['"]$/g, "");
      }
    }
  }
  return undefined;
}

export function readOwnerUsernameFromEnv(): string {
  return readEnvValue("OWNER_USERNAME") || "mila";
}

export function readPasscodeFromEnv(): string {
  return (
    readEnvValue("OWNER_PASSWORD") ||
    readEnvValue("MILA_PASSCODE") ||
    "mila"
  );
}

export function attachRuntimeGuards(
  page: Page,
  options?: { allowLocal401?: boolean; originPrefix?: string }
) {
  const errors: string[] = [];
  const badResponses: string[] = [];
  const originPrefix = options?.originPrefix ?? "http://127.0.0.1:3015";

  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (
        txt.includes("fonts.googleapis.com") ||
        txt.includes("covers.openlibrary.org") ||
        (options?.allowLocal401 && txt.includes("401"))
      ) {
        return;
      }
      errors.push(`console.error: ${txt}`);
    }
  });
  page.on("response", (res) => {
    if (!res.url().startsWith(originPrefix)) return;
    if (
      options?.allowLocal401 &&
      res.status() === 401 &&
      res.url().includes("/api/auth")
    ) {
      return;
    }
    if (res.status() >= 400) {
      badResponses.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  return {
    assertClean() {
      expect(
        errors,
        `Unexpected runtime errors: ${errors.join("; ")}`
      ).toEqual([]);
      expect(
        badResponses,
        `Unexpected HTTP 4xx/5xx responses: ${badResponses.join("; ")}`
      ).toEqual([]);
    }
  };
}

export async function unlockLibrary(
  page: Page,
  password = readPasscodeFromEnv(),
  identifier = readOwnerUsernameFromEnv()
) {
  await page.route("**/stats/count.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: ""
    })
  );
  await page.goto("/", { waitUntil: "load" });
  const identifierInput = page.locator("#auth-identifier");
  const passwordInput = page.locator("#auth-password");
  const enterBtn = page.getByRole("button", { name: /enter your library/i });
  const shelf = page.getByTestId("bookshelf-3d");
  await expect(identifierInput.or(enterBtn).or(shelf).first()).toBeVisible({
    timeout: 15_000
  });
  if (await identifierInput.isVisible().catch(() => false)) {
    await identifierInput.fill(identifier);
    await passwordInput.fill(password);
    const authRes = page.waitForResponse(
      (r) => r.url().includes("/api/auth") && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: /sign in/i }).click();
    expect((await authRes).status()).toBe(200);
  }
  await expect(enterBtn.or(shelf).first()).toBeVisible({ timeout: 15_000 });
  if (await enterBtn.isVisible().catch(() => false)) {
    await enterBtn.click();
    await expect(enterBtn).toBeHidden();
  }
  await expect(shelf).toBeVisible();
}

export async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth
  }));
  expect(
    metrics.scrollWidth,
    `${label}: horizontal overflow (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

export async function assertWithinViewport(
  page: Page,
  locator: Locator,
  label: string
) {
  const box = await locator.boundingBox();
  const vp = page.viewportSize();
  expect(box, `${label}: element has no bounding box`).not.toBeNull();
  expect(vp, `${label}: viewport size missing`).not.toBeNull();
  if (!box || !vp) return;
  expect(box.x, `${label}: clipped on left (x=${box.x})`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${label}: clipped on top (y=${box.y})`).toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    `${label}: clipped on right (right=${box.x + box.width}, vw=${vp.width})`
  ).toBeLessThanOrEqual(vp.width + 1);
  expect(
    box.y + box.height,
    `${label}: clipped on bottom (bottom=${box.y + box.height}, vh=${vp.height})`
  ).toBeLessThanOrEqual(vp.height + 1);
}

export async function assertNoOverlap(
  a: Locator,
  b: Locator,
  label: string
) {
  const boxA = await a.boundingBox();
  const boxB = await b.boundingBox();
  expect(boxA, `${label}: first element missing`).not.toBeNull();
  expect(boxB, `${label}: second element missing`).not.toBeNull();
  if (!boxA || !boxB) return;

  const horizontalOverlap =
    Math.min(boxA.x + boxA.width, boxB.x + boxB.width) -
    Math.max(boxA.x, boxB.x);
  const verticalOverlap =
    Math.min(boxA.y + boxA.height, boxB.y + boxB.height) -
    Math.max(boxA.y, boxB.y);

  const overlaps = horizontalOverlap > 1 && verticalOverlap > 1;
  expect(
    overlaps,
    `${label}: boxes overlap by ${horizontalOverlap.toFixed(1)}x${verticalOverlap.toFixed(1)}px (A=${JSON.stringify(boxA)}, B=${JSON.stringify(boxB)})`
  ).toBe(false);
}

export async function makeMultiPagePdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("Cross-Device Zoom Verification PDF");
  doc.setAuthor("Mila Archive");
  for (let i = 1; i <= 3; i++) {
    const page = doc.addPage([612, 792]);
    page.drawRectangle({
      x: 36,
      y: 36,
      width: 540,
      height: 720,
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 2
    });
    page.drawText(`Cross-Device PDF Page ${i} of 3`, {
      x: 64,
      y: 700,
      size: 24,
      color: rgb(0.1, 0.1, 0.1)
    });
    page.drawText(
      "LEFT-EDGE-MARKER ------------------------------------------------ RIGHT-EDGE-MARKER",
      {
        x: 44,
        y: 520,
        size: 11,
        color: rgb(0.15, 0.15, 0.15)
      }
    );
  }
  return Buffer.from(await doc.save());
}

export async function makeReadableEpubBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:cross-device-epub-001</dc:identifier>
    <dc:title>Cross-Device Quiet Reader</dc:title>
    <dc:creator>Clara Test</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-11-27T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`
  );
  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="ch1.xhtml">Chapter One: Warm Paper</a></li>
        <li><a href="ch2.xhtml">Chapter Two: Quiet Margins</a></li>
      </ol>
    </nav>
  </body>
</html>`
  );
  zip.file(
    "OEBPS/ch1.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One: Warm Paper</h1>
    <p>Reading quietly on any phone, tablet, or desktop browser should feel calm and legible.</p>
    <p>${"Warm archival paper and crisp serif lines keep long reading sessions comfortable. ".repeat(14)}</p>
  </body>
</html>`
  );
  zip.file(
    "OEBPS/ch2.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter Two</title></head>
  <body>
    <h1>Chapter Two: Quiet Margins</h1>
    <p>Second chapter text verifying navigation across browsers and viewports.</p>
  </body>
</html>`
  );
  return Buffer.from(await zip.generateAsync({ type: "nodebuffer" }));
}

export function createDataSnapshotLifecycle() {
  const existingCovers = new Set<string>();
  const existingEbooks = new Set<string>();

  return {
    beforeAll() {
      if (process.env.VERIFY_BASE_URL) return;
      if (fs.existsSync(COVERS_DIR)) {
        for (const f of fs.readdirSync(COVERS_DIR)) existingCovers.add(f);
      }
      if (fs.existsSync(EBOOKS_DIR)) {
        for (const f of fs.readdirSync(EBOOKS_DIR)) existingEbooks.add(f);
      }
      if (fs.existsSync(DATA_FILE) && !fs.existsSync(BACKUP_FILE)) {
        fs.copyFileSync(DATA_FILE, BACKUP_FILE);
      }
      if (fs.existsSync(DATA_FILE)) {
        fs.unlinkSync(DATA_FILE);
      }
      if (fs.existsSync(DB_FILE) && !fs.existsSync(DB_BACKUP_FILE)) {
        fs.copyFileSync(DB_FILE, DB_BACKUP_FILE);
      }
      for (const suffix of ["", "-wal", "-shm"]) {
        const p = `${DB_FILE}${suffix}`;
        if (fs.existsSync(p)) {
          fs.rmSync(p, { force: true, maxRetries: 5, retryDelay: 150 });
        }
      }
      if (fs.existsSync(E2E_EMAIL_CAPTURE_FILE)) {
        fs.rmSync(E2E_EMAIL_CAPTURE_FILE, { force: true });
      }
    },
    afterAll() {
      if (process.env.VERIFY_BASE_URL) return;
      if (fs.existsSync(DATA_FILE)) {
        fs.unlinkSync(DATA_FILE);
      }
      if (fs.existsSync(BACKUP_FILE)) {
        fs.copyFileSync(BACKUP_FILE, DATA_FILE);
        fs.unlinkSync(BACKUP_FILE);
      }
      for (const suffix of ["", "-wal", "-shm"]) {
        const p = `${DB_FILE}${suffix}`;
        if (fs.existsSync(p)) {
          fs.rmSync(p, { force: true, maxRetries: 5, retryDelay: 150 });
        }
      }
      if (fs.existsSync(DB_BACKUP_FILE)) {
        fs.copyFileSync(DB_BACKUP_FILE, DB_FILE);
        fs.unlinkSync(DB_BACKUP_FILE);
      }
      if (fs.existsSync(E2E_EMAIL_CAPTURE_FILE)) {
        fs.rmSync(E2E_EMAIL_CAPTURE_FILE, { force: true });
      }
      if (fs.existsSync(COVERS_DIR)) {
        for (const f of fs.readdirSync(COVERS_DIR)) {
          if (!existingCovers.has(f)) {
            fs.rmSync(path.join(COVERS_DIR, f), { force: true });
          }
        }
      }
      if (fs.existsSync(EBOOKS_DIR)) {
        for (const f of fs.readdirSync(EBOOKS_DIR)) {
          if (!existingEbooks.has(f)) {
            fs.rmSync(path.join(EBOOKS_DIR, f), { force: true });
          }
        }
      }
    }
  };
}
