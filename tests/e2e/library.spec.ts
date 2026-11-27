import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { expect, test, type Page } from "@playwright/test";

const DATA_FILE = path.join(process.cwd(), ".data", "library.json");
const BACKUP_FILE = path.join(process.cwd(), ".data", "library.e2e-backup.json");

const COVERS_DIR = path.join(process.cwd(), ".data", "covers");
const EBOOKS_DIR = path.join(process.cwd(), ".data", "ebooks");
const existingCoverFiles = new Set<string>();
const existingEbookFiles = new Set<string>();

function readPasscodeFromEnv(): string {
  if (process.env.MILA_PASSCODE?.trim()) {
    return process.env.MILA_PASSCODE.trim().replace(/^['"]|['"]$/g, "");
  }
  const envPath = path.join(process.cwd(), ".env.local");
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*MILA_PASSCODE\s*=(.*)$/);
      if (m && m[1].trim().length > 0) {
        return m[1].trim().replace(/^['"]|['"]$/g, "");
      }
    }
  }
  return "mila";
}

const PASSCODE = readPasscodeFromEnv();

// 1x1 solid cobalt PNG (68 bytes)
const TINY_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWPjfDwAEfQHzbpFsPDAAAAAElFTkSuQmCC",
  "base64"
);

// Larger 64x64 cover PNG (>20px so BookCoverGraphic validates naturalWidth > 20)
function makeCoverPngBuffer(): Buffer {
  // Valid 32x32 PNG built cleanly via uncompressed zlib? Simpler: generate via Playwright canvas or prebuilt valid 32x32 PNG
  // Use a real minimal 24x24 solid PNG base64:
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAJElEQVR4nGP8z8DwnwENMKJpxqERoy1gGFUwqmBUwaiCUQUAqQMCAYo2X08AAAAASUVORK5CYII=",
    "base64"
  );
}

async function makeTestEpubBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "META-INF/container.xml",
    `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`
  );
  zip.file(
    "OEBPS/content.opf",
    `<package>
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>E2E Archive Book</dc:title>
        <dc:creator>Clara Archive</dc:creator>
        <dc:description>Parsed cleanly from a real EPUB archive during E2E testing.</dc:description>
        <dc:date>2025-05-01</dc:date>
        <dc:identifier>9780000000017</dc:identifier>
        <meta name="cover" content="cover-img"/>
      </metadata>
      <manifest>
        <item id="cover-img" href="cover.png" media-type="image/png" properties="cover-image"/>
      </manifest>
      <spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
    </package>`
  );
  zip.file("OEBPS/cover.png", makeCoverPngBuffer());
  const ab = await zip.generateAsync({ type: "nodebuffer" });
  return Buffer.from(ab);
}

async function makeTestPdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("E2E PDF Edition");
  doc.setAuthor("Nadia Paper");
  doc.setSubject("Parsed cleanly from a PDF file.");
  doc.addPage();
  doc.addPage();
  doc.addPage();
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

function attachRuntimeGuards(
  page: Page,
  options?: { allowLocal401?: boolean }
) {
  const errors: string[] = [];
  const badLocalResponses: string[] = [];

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
    if (!res.url().startsWith("http://127.0.0.1:3015")) return;
    if (options?.allowLocal401 && res.status() === 401 && res.url().includes("/api/auth")) {
      return;
    }
    if (res.status() >= 400) {
      badLocalResponses.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  return {
    assertClean() {
      expect(errors, `Unexpected runtime errors: ${errors.join("; ")}`).toEqual(
        []
      );
      expect(
        badLocalResponses,
        `Unexpected local HTTP 4xx/5xx responses: ${badLocalResponses.join("; ")}`
      ).toEqual([]);
    }
  };
}

async function unlockLibrary(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const passcodeInput = page.locator("#mila-passcode");
  if (await passcodeInput.isVisible({ timeout: 3000 }).catch(() => false)) {
    await passcodeInput.fill(PASSCODE);
    await page.getByRole("button", { name: "OPEN LIBRARY" }).click();
  }
  const enterBtn = page.getByRole("button", { name: "ENTER YOUR LIBRARY" });
  const shelf = page.getByTestId("bookshelf-3d");
  await expect(enterBtn.or(shelf)).toBeVisible({ timeout: 15_000 });
  if (await enterBtn.isVisible().catch(() => false)) {
    await enterBtn.click();
    await expect(enterBtn).toBeHidden();
  }
  await expect(shelf).toBeVisible();
}

test.describe.serial("Ex Libris, Mila Full E2E Suite", () => {
  test.beforeAll(() => {
    if (fs.existsSync(COVERS_DIR)) {
      for (const f of fs.readdirSync(COVERS_DIR)) existingCoverFiles.add(f);
    }
    if (fs.existsSync(EBOOKS_DIR)) {
      for (const f of fs.readdirSync(EBOOKS_DIR)) existingEbookFiles.add(f);
    }
    // Crash-safe: never overwrite an unrecovered backup file from an aborted run
    if (fs.existsSync(DATA_FILE) && !fs.existsSync(BACKUP_FILE)) {
      fs.copyFileSync(DATA_FILE, BACKUP_FILE);
    }
    if (fs.existsSync(DATA_FILE)) {
      fs.unlinkSync(DATA_FILE);
    }
  });

  test.afterAll(() => {
    if (fs.existsSync(DATA_FILE)) {
      fs.unlinkSync(DATA_FILE);
    }
    if (fs.existsSync(BACKUP_FILE)) {
      fs.renameSync(BACKUP_FILE, DATA_FILE);
    }
    if (fs.existsSync(COVERS_DIR)) {
      for (const f of fs.readdirSync(COVERS_DIR)) {
        if (!existingCoverFiles.has(f)) {
          fs.unlinkSync(path.join(COVERS_DIR, f));
        }
      }
    }
    if (fs.existsSync(EBOOKS_DIR)) {
      for (const f of fs.readdirSync(EBOOKS_DIR)) {
        if (!existingEbookFiles.has(f)) {
          fs.unlinkSync(path.join(EBOOKS_DIR, f));
        }
      }
    }
  });

  test("1. Passcode gate blocks unauthenticated access, rejects wrong passcode, and persists valid unlock", async ({
    page,
    request
  }) => {
    const guard = attachRuntimeGuards(page, { allowLocal401: true });

    // Unauthenticated API must return 401
    const unauthRes = await request.get("/api/library");
    expect(unauthRes.status()).toBe(401);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Ex Libris, Mila" })).toBeVisible();
    await expect(page.locator("#mila-passcode")).toBeVisible();

    // Wrong passcode shows error
    await page.locator("#mila-passcode").fill("wrong-code-999");
    await page.getByRole("button", { name: "OPEN LIBRARY" }).click();
    await expect(page.locator("form [role='alert']")).toContainText(
      "did not match"
    );

    // Valid passcode unlocks into birthday letter reveal
    await page.locator("#mila-passcode").fill(PASSCODE);
    await page.getByRole("button", { name: "OPEN LIBRARY" }).click();
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeVisible();

    // Reload keeps session authenticated
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#mila-passcode")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeVisible();

    guard.assertClean();
  });

  test("2. Birthday letter dismisses permanently and reopens via footer colophon", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#mila-passcode").fill(PASSCODE);
    await page.getByRole("button", { name: "OPEN LIBRARY" }).click();

    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeVisible();
    const patchDone = page.waitForResponse(
      (r) => r.url().includes("/api/library") && r.request().method() === "PATCH"
    );
    await page.getByRole("button", { name: "ENTER YOUR LIBRARY" }).click();
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeHidden();
    expect((await patchDone).status()).toBe(200);

    // Reload should NOT auto-open birthday letter again
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toHaveCount(0);

    // Reopen from footer colophon
    await page.getByRole("button", { name: /BIRTHDAY NOTE/i }).click();
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeVisible();
    await page.getByRole("button", { name: "Close birthday letter" }).click();
    await expect(
      page.getByRole("heading", { name: "Selamat ulang tahun, Mila." })
    ).toBeHidden();

    guard.assertClean();
  });

  test("3. 3D bookshelf navigation, keyboard controls, shelf tabs, and empty state", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();
    await expect(page.locator("[data-book-id]")).toHaveCount(6);

    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflowX).toBe(false);

    // Navigate via arrow button and keyboard
    const initialTitle = await page.locator(".shelf-cap-title").textContent();
    await page.getByRole("button", { name: "Next book" }).click();
    await expect(page.locator(".shelf-cap-title")).not.toHaveText(
      initialTitle || ""
    );

    const secondTitle = await page.locator(".shelf-cap-title").textContent();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".shelf-cap-title")).toHaveText(
      initialTitle || ""
    );
    expect(secondTitle).not.toBe(initialTitle);

    // Empty shelf state on Paused tab
    await page.getByRole("button", { name: /Paused/i }).click();
    await expect(
      page.getByRole("heading", { name: "Nothing resting on this shelf yet." })
    ).toBeVisible();
    await page.getByRole("button", { name: "VIEW ALL" }).click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    // Filter Finished tab (3 starter books)
    await page.getByRole("button", { name: /Finished/i }).click();
    await expect(page.locator("[data-book-id]")).toHaveCount(3);
    await page.getByRole("button", { name: /^All/i }).click();

    guard.assertClean();
  });

  test("4. Book intake via live AI/catalog search and manual entry with cover caching", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    await page.getByRole("button", { name: "Add book" }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeVisible();

    // Real hybrid search (9router + Google Books + Open Library)
    await page
      .getByPlaceholder(/Type a title, typo, or memory/i)
      .fill("novel kafe kembali ke masa lalu tokyo sebelum kopi dingin");
    const searchRespPromise = page.waitForResponse(
      (r) =>
        r.url().includes("/api/books/search") && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: "FIND BOOK" }).click();
    const searchResp = await searchRespPromise;
    expect(searchResp.status()).toBe(200);
    const searchBody = (await searchResp.json()) as {
      usedAi: boolean;
      elapsedMs?: number;
      candidates: Array<{
        title: string;
        synopsis: string;
        publishedYear?: number;
        authors: string[];
      }>;
    };
    expect(searchBody.usedAi).toBe(true);
    expect(searchBody.candidates.length).toBeGreaterThan(0);
    // Verify AI auto-fills rich synopsis directly (never blank placeholder)
    expect(searchBody.candidates[0].synopsis.length).toBeGreaterThan(40);
    expect(searchBody.candidates[0].synopsis).not.toContain(
      "Open Library catalog entry"
    );

    // Wait for search results list and verify clicking SELECT auto-fills Synopsis in the form
    await expect(
      page.getByRole("button", { name: "SELECT" }).first()
    ).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "SELECT" }).first().click();
    const filledSynopsis = await page
      .locator("[data-modal='true'] textarea")
      .inputValue();
    expect(filledSynopsis.length).toBeGreaterThan(40);
    await page.getByRole("button", { name: "BACK TO RESULTS" }).click();

    // Switch to Manual Entry and create a deterministic test book with cover upload
    await page.getByRole("button", { name: "Manual Entry" }).click();
    const modal = page.locator("[data-modal='true']");
    await modal.locator("input[required]").fill("E2E Test Novel");
    await modal.getByPlaceholder("Comma separated").fill("Test Author");
    await modal.locator("input[type='number']").nth(0).fill("2026");
    await modal.locator("input[type='number']").nth(1).fill("320");
    await modal
      .locator("textarea")
      .fill("A quiet story written specifically to verify E2E shelf persistence.");

    // Upload a real cover image to test cover caching
    const coverFileInput = modal.locator("input[type='file']").first();
    await coverFileInput.setInputFiles({
      name: "e2e-cover.png",
      mimeType: "image/png",
      buffer: makeCoverPngBuffer()
    });

    await page.getByRole("button", { name: "ADD TO SHELF" }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeHidden();

    // Verify new book persists across reload and has cached cover URL
    await page.reload({ waitUntil: "domcontentloaded" });
    const snap = await page.evaluate(async () => {
      const r = await fetch("/api/library");
      return r.json();
    });
    const added = snap.books.find(
      (b: { title: string }) => b.title === "E2E Test Novel"
    );
    expect(added).toBeTruthy();
    expect(added.coverUrl).toMatch(/^\/api\/covers\//);
    const coverRes = await page.request.get(added.coverUrl);
    expect(coverRes.status()).toBe(200);

    guard.assertClean();
  });

  test("5. Parse-only uploads: EPUB, PDF, Kindle My Clippings.txt, and cover photo", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // 5a. EPUB parse-only upload
    await page.getByRole("button", { name: "Add book" }).click();
    await page.getByRole("button", { name: /Upload File/i }).click();
    const fileInput = page.locator("[data-modal='true'] input[type='file']");

    const epubBuf = await makeTestEpubBuffer();
    await fileInput.setInputFiles({
      name: "quiet-archive.epub",
      mimeType: "application/epub+zip",
      buffer: epubBuf
    });

    await expect(page.locator("[data-modal='true'] input[required]")).toHaveValue(
      "E2E Archive Book"
    );
    await page.getByRole("button", { name: "BACK TO RESULTS" }).click();

    // 5b. PDF parse-only upload
    const pdfBuf = await makeTestPdfBuffer();
    await fileInput.setInputFiles({
      name: "nadia-edition.pdf",
      mimeType: "application/pdf",
      buffer: pdfBuf
    });
    await expect(page.locator("[data-modal='true'] input[required]")).toHaveValue(
      "E2E PDF Edition"
    );
    await expect(
      page.locator("[data-modal='true'] input[type='number']").nth(1)
    ).toHaveValue("3");
    await page.getByRole("button", { name: "BACK TO RESULTS" }).click();

    // 5c. Cover photo upload (exercises vision / graceful fallback)
    await fileInput.setInputFiles({
      name: "desk-cover.png",
      mimeType: "image/png",
      buffer: TINY_PNG_BUFFER
    });
    await expect(
      page.locator("[data-modal='true'] input[required]")
    ).toBeVisible({ timeout: 25_000 });
    await page.getByRole("button", { name: "BACK TO RESULTS" }).click();

    // 5d. Kindle My Clippings.txt upload + batch import into journal quote card
    const clippingsText = `Kindle Rain Notes (Sora Takahashi)
- Your Highlight on Location 88-92 | Added on Sunday, November 22, 2026 10:15:00 PM

Tea steam rises slower when the chapter is good.
==========`;

    await fileInput.setInputFiles({
      name: "My Clippings.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(clippingsText, "utf8")
    });

    await expect(page.getByText("Kindle Rain Notes")).toBeVisible();
    await page.getByRole("button", { name: /IMPORT 1 BOOKS/i }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeHidden({ timeout: 20_000 });

    // Open imported Kindle book via Index and confirm highlight quote card exists
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page
      .getByRole("button", { name: "Kindle Rain Notes", exact: true })
      .click();
    await expect(
      page.getByText("Tea steam rises slower when the chapter is good.")
    ).toBeVisible();

    guard.assertClean();
  });

  test("6. Dual-layer hybrid journal: keyboard persistence, pen-to-text OCR, keep ink, undo/redo, quotes, and multi-page", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // Open Mila's permanent journal from topbar
    await page.getByRole("button", { name: "Journal", exact: true }).click();
    const sheet = page.getByTestId("hybrid-journal-sheet");
    await expect(sheet).toBeVisible();

    // 6a. Keyboard auto-flow text + debounced auto-save
    const textarea = sheet.locator("textarea").first();
    const uniqueBody =
      "E2E keyboard journal entry written calmly before bedtime.";
    await textarea.fill(uniqueBody);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible({
      timeout: 5000
    });

    // 6b. Pen-to-text mode: draw freehand stroke on SVG layer + Convert Now
    await page.getByRole("button", { name: "PEN TO TEXT" }).click();
    const svg = sheet.locator('svg[aria-label="Freehand pen drawing layer"]');
    const box = await svg.boundingBox();
    expect(box).not.toBeNull();

    // Draw legible block letters "HI" in the right margin and prove 0px sheet Y shift after stroke 1
    const boxBeforeStroke1 = await svg.boundingBox();
    expect(boxBeforeStroke1).not.toBeNull();
    const sx = box!.x + box!.width * 0.58;
    const sy = box!.y + box!.height * 0.34;
    // Letter 'H': left vertical, right vertical, middle crossbar
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx, sy + 52, { steps: 6 });
    await page.mouse.up();

    // Assert zero layout shift on the canvas after the floating OCR pill appears
    await expect(page.getByRole("button", { name: "CONVERT NOW" })).toBeVisible();
    const boxAfterStroke1 = await svg.boundingBox();
    expect(Math.abs(boxAfterStroke1!.y - boxBeforeStroke1!.y)).toBeLessThanOrEqual(1);

    await page.mouse.move(sx + 30, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 30, sy + 52, { steps: 6 });
    await page.mouse.up();

    await page.mouse.move(sx, sy + 26);
    await page.mouse.down();
    await page.mouse.move(sx + 30, sy + 26, { steps: 5 });
    await page.mouse.up();

    // Letter 'I': vertical stroke with top and bottom serifs
    await page.mouse.move(sx + 56, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 76, sy, { steps: 4 });
    await page.mouse.up();

    await page.mouse.move(sx + 66, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 66, sy + 52, { steps: 6 });
    await page.mouse.up();

    await page.mouse.move(sx + 56, sy + 52);
    await page.mouse.down();
    await page.mouse.move(sx + 76, sy + 52, { steps: 4 });
    await page.mouse.up();

    // Click Convert Now and assert live 9router vision OCR actually transcribed "HI"
    const ocrRespPromise = page.waitForResponse(
      (r) =>
        r.url().includes("/api/journal/ocr") && r.request().method() === "POST",
      { timeout: 35_000 }
    );
    await page.getByRole("button", { name: "CONVERT NOW" }).click();
    const ocrResp = await ocrRespPromise;
    expect(ocrResp.status()).toBe(200);
    const ocrBody = (await ocrResp.json()) as {
      provider: string;
      text: string;
    };
    expect(ocrBody.provider).toBe("9router");
    expect(ocrBody.text.toUpperCase()).toContain("HI");

    // Wait for OCR request to settle and create a new positioned note
    await expect(page.getByText(/Reading your handwriting/i)).toBeHidden({
      timeout: 30_000
    });

    // Edit the newest spatial note so search test can deterministically find it
    const notes = sheet.locator(".pointer-events-auto.group.absolute");
    const noteCount = await notes.count();
    expect(noteCount).toBeGreaterThanOrEqual(2);

    const lastNote = notes.last();
    const noteTextarea = lastNote.locator("textarea");
    if (await noteTextarea.isVisible().catch(() => false)) {
      await noteTextarea.fill("E2E margin pin");
      await noteTextarea.blur();
    } else {
      await lastNote.locator("p").click();
      const ta = lastNote.locator("textarea");
      await ta.fill("E2E margin pin");
      await ta.blur();
    }
    await expect(sheet.getByText("E2E margin pin")).toBeVisible();

    // Toggle original ink visibility on that note
    await lastNote
      .getByRole("button", { name: "Toggle original handwriting ink" })
      .click();

    // 6c. Keep Ink doodle mode + Undo / Redo
    await page.getByRole("button", { name: "KEEP INK" }).click();
    const pathsBefore = await svg.locator("path").count();
    await page.mouse.move(box!.x + 120, box!.y + 420);
    await page.mouse.down();
    await page.mouse.move(box!.x + 210, box!.y + 450, { steps: 6 });
    await page.mouse.up();
    await expect(svg.locator("path")).toHaveCount(pathsBefore + 1);

    await page.getByRole("button", { name: "Undo canvas action" }).click();
    await expect(svg.locator("path")).toHaveCount(pathsBefore);
    await page.getByRole("button", { name: "Redo canvas action" }).click();
    await expect(svg.locator("path")).toHaveCount(pathsBefore + 1);

    // 6d. Paper style switch + Quote card + Multi-page create/delete
    await page.getByRole("button", { name: "ruled", exact: true }).click();
    await expect(sheet).toHaveClass(/notebook-paper-ruled/);

    await page.getByRole("button", { name: "ADD QUOTE" }).click();
    await page
      .getByPlaceholder(/Paste a favorite passage/i)
      .fill("E2E cherished quotation on quiet reading.");
    await page.getByPlaceholder(/Page 84/i).fill("Page 101");
    await page.getByRole("button", { name: "SAVE QUOTE" }).click();
    await expect(
      page.getByText("E2E cherished quotation on quiet reading.")
    ).toBeVisible();

    await expect(page.getByText("Saved", { exact: true })).toBeVisible({
      timeout: 5000
    });

    // Multi-page: add Page 2 then delete Page 2
    await page.getByRole("button", { name: "NEW PAGE" }).click();
    await expect(page.getByRole("button", { name: /P\.2/i })).toBeVisible();
    await page.getByRole("button", { name: "DELETE PAGE" }).click();
    await expect(page.getByRole("button", { name: /P\.2/i })).toHaveCount(0);

    // Verify keyboard text & pen margin note persisted across full page reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Journal", exact: true }).click();
    await expect(
      page.getByTestId("hybrid-journal-sheet").locator("textarea").first()
    ).toHaveValue(uniqueBody);
    await expect(page.getByText("E2E margin pin")).toBeVisible();

    guard.assertClean();
  });

  test("7. Book progress (page & Kindle %), rating, spine color, reading ledger goal, and safe deletion", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // Open E2E Test Novel via Index
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page
      .getByRole("button", { name: "E2E Test Novel", exact: true })
      .click();

    // Update progress in PAGE mode
    const progInput = page.getByRole("spinbutton", {
      name: "Reading progress value"
    });
    await progInput.fill("64");
    await page.getByRole("button", { name: "UPDATE" }).click();
    await expect(page.getByText(/p\. 64 \/ 320/i)).toBeVisible();

    // Switch to KINDLE % mode and update
    await page.getByRole("button", { name: "KINDLE %" }).click();
    await progInput.fill("80");
    await page.getByRole("button", { name: "UPDATE" }).click();
    await expect(
      page.locator("[data-modal='true']").getByText(/80% \(/i)
    ).toBeVisible();

    // Switch to Book & Progress Overview: rate 4/5, set Finished, change spine swatch
    await page.getByRole("button", { name: /BOOK & PROGRESS/i }).click();
    await page.getByRole("button", { name: "Rate 4 out of 5" }).click();
    await expect(page.getByText("4 / 5")).toBeVisible();
    await page.getByRole("button", { name: "Cobalt Cloth" }).click();

    // Close and verify Reading Ledger records sessions and saves yearly goal
    await page.getByRole("button", { name: "Close book sheet" }).click();
    await page.getByRole("button", { name: "Ledger", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: /Reading Year/i })
    ).toBeVisible();
    await expect(page.getByTestId("member-card")).toBeVisible();

    const goalSaved = page.waitForResponse(
      (r) =>
        r.url().includes("/api/library") &&
        r.request().method() === "PATCH" &&
        r.status() === 200
    );
    await page.locator("#goal-input").fill("30");
    await page.getByRole("button", { name: "SET" }).click();
    await goalSaved;
    await expect(page.getByText(/of 30 books finished/i)).toBeVisible();

    // Verify recent session logged under Sessions & Backup tab
    await page.getByRole("button", { name: /SESSIONS & BACKUP/i }).click();
    await expect(page.getByText("E2E Test Novel").first()).toBeVisible();
    await page.getByRole("button", { name: "Close reading ledger" }).click();

    // Confirm goal persisted after reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Ledger", exact: true }).click();
    await expect(page.getByText(/of 30 books finished/i)).toBeVisible();
    await page.getByRole("button", { name: "Close reading ledger" }).click();

    // Confirm Mila's Journal cannot be deleted
    await page.getByRole("button", { name: "Journal", exact: true }).click();
    await page.getByRole("button", { name: /BINDING/i }).click();
    await expect(
      page.getByRole("button", { name: "REMOVE FROM SHELF" })
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // Delete E2E Test Novel and confirm it stays gone after reload
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page
      .getByRole("button", { name: "E2E Test Novel", exact: true })
      .click();
    await page.getByRole("button", { name: /BOOK & PROGRESS/i }).click();
    await page.getByRole("button", { name: "REMOVE FROM SHELF" }).click();
    await page.getByRole("button", { name: "CONFIRM REMOVE" }).click();
    await expect(page.getByText("E2E Test Novel")).toHaveCount(0);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await expect(page.getByText("E2E Test Novel")).toHaveCount(0);

    guard.assertClean();
  });

  test("8. Ctrl+K global search across pen notes & quotes, Index filtering, Night Paper persistence, and Mobile 390px layout", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // 8a. Global Ctrl+K search finds pen margin note created in Test 6
    await page.keyboard.press("Control+k");
    const quickInput = page.getByPlaceholder(
      /Jump to a book, typed review, pen margin note/i
    );
    await expect(quickInput).toBeVisible();
    await quickInput.fill("E2E margin pin");
    await expect(page.getByText("pen note", { exact: true })).toBeVisible();
    await page.getByText("E2E margin pin").first().click();
    await expect(page.getByTestId("hybrid-journal-sheet")).toBeVisible();
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 8b. Index search + Jump back to 3D Shelf
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page.getByRole("button", { name: "kindle", exact: true }).click();
    await page
      .getByPlaceholder(/Search titles, authors/i)
      .fill("coffee");
    await expect(
      page.getByRole("button", {
        name: "Before the Coffee Gets Cold",
        exact: true
      })
    ).toBeVisible();
    await page.getByRole("button", { name: "ON SHELF" }).first().click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();
    await expect(page.locator(".shelf-cap-title")).toHaveText(
      "Before the Coffee Gets Cold"
    );

    // 8c. Night Paper theme toggle persists across reload
    await page
      .getByRole("button", { name: "Switch to Night Paper theme" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    await page
      .getByRole("button", { name: "Switch to Archival Paper theme" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");

    // 8d. Mobile 390x844 layout overflow check across 3D shelf, Index, and Journal
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      )
    ).toBe(false);

    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      )
    ).toBe(false);

    await page.getByRole("button", { name: "OPEN JOURNAL" }).first().click();
    await expect(page.getByTestId("hybrid-journal-sheet")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      )
    ).toBe(false);

    guard.assertClean();
  });

  test("9. Litmark-inspired features: Reading Timer, Shareable Quote Card, Member Card & Stamps, Goodreads/StoryGraph CSV import, and JSON Backup/Restore", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // 9a. Open Before the Coffee Gets Cold -> live Reading Timer + non-zero progress delta + reload persistence
    await page.getByRole("button", { name: /Open Before the Coffee Gets Cold/i }).click();
    await page.getByRole("button", { name: "START TIMER" }).click();
    await page.waitForTimeout(1100);
    await page.getByRole("button", { name: "Pause reading timer" }).click();
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    const summaryForm = page.getByTestId("session-summary-form");
    await expect(summaryForm).toBeVisible();
    await summaryForm.locator("input[type='number']").fill("68");
    await summaryForm
      .getByPlaceholder(/Late night chapter/i)
      .fill("E2E timed session");
    await summaryForm.getByRole("button", { name: "LOG SESSION" }).click();
    await expect(page.getByText(/Session saved:.*\+13 pages/i)).toBeVisible();

    // 9b. Shareable Quote Card PNG preview + real browser PNG download
    await page.getByRole("button", { name: "CARD", exact: true }).first().click();
    const quotePreview = page.getByTestId("quote-card-preview");
    await expect(quotePreview).toBeVisible();
    const imgSrc = await quotePreview.locator("img").getAttribute("src");
    expect(imgSrc).toMatch(/^data:image\/png;base64,/);
    await quotePreview.getByRole("button", { name: "night", exact: true }).click();
    const [quoteDownload] = await Promise.all([
      page.waitForEvent("download"),
      quotePreview.getByRole("button", { name: /DOWNLOAD PNG/i }).click()
    ]);
    expect(quoteDownload.suggestedFilename()).toMatch(/\.png$/);
    const quotePath = await quoteDownload.path();
    expect(quotePath).toBeTruthy();
    if (quotePath) {
      const buf = fs.readFileSync(quotePath);
      expect(buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    }
    await page
      .getByRole("button", { name: "Close quote card preview" })
      .click();
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 9c. Goodreads & StoryGraph CSV imports (with duplicate skipping + review carry-over)
    await page.getByRole("button", { name: "Add book" }).click();
    await page.getByRole("button", { name: /Upload File/i }).click();
    const csvSample = `Book Id,Title,Author,ISBN13,My Rating,Number of Pages,Original Publication Year,Date Read,Exclusive Shelf,Binding,My Review
201,E2E Goodreads Book,Haruki Murakami,9781400079278,5,310,2005,2026/05/01,read,Paperback,"Imported review line for E2E."
202,Pachinko,Min Jin Lee,9781455563920,5,490,2017,2026/10/02,read,Paperback,""`;

    await page
      .locator("[data-modal='true'] input[type='file']")
      .setInputFiles({
        name: "goodreads_library_export.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csvSample, "utf8")
      });

    await expect(page.getByText("E2E Goodreads Book")).toBeVisible();
    await page.getByRole("button", { name: /IMPORT 2 BOOKS/i }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeHidden();

    // Also import a StoryGraph CSV book
    await page.getByRole("button", { name: "Add book" }).click();
    await page.getByRole("button", { name: /Upload File/i }).click();
    const storyGraphSample = `Title,Authors,ISBN/UID,Format,Read Status,Dates Read,Star Rating,Review
E2E StoryGraph Book,Yoko Ogawa,9781101870600,digital,read,2026/06/01-2026/06/12,4.5,"StoryGraph review note."`;
    await page
      .locator("[data-modal='true'] input[type='file']")
      .setInputFiles({
        name: "storygraph_export.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(storyGraphSample, "utf8")
      });
    await expect(page.getByText("E2E StoryGraph Book")).toBeVisible();
    await page.getByRole("button", { name: /IMPORT 1 BOOKS/i }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeHidden();

    // Reload to prove timer progress, Goodreads, and StoryGraph imports persisted
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await expect(
      page.getByRole("button", { name: "Pachinko", exact: true })
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "E2E StoryGraph Book", exact: true })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "E2E Goodreads Book", exact: true })
      .click();
    await expect(
      page.getByTestId("hybrid-journal-sheet").locator("textarea").first()
    ).toHaveValue("Imported review line for E2E.");
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 9d. Member Card PNG download, Archival Stamps PNG download, and real non-empty Backup Export/Restore
    await page.getByRole("button", { name: "Ledger", exact: true }).click();
    await expect(page.getByTestId("member-card")).toBeVisible();
    await expect(page.getByTestId("member-card")).toContainText(/MEMBER CARD/i);

    const [memberDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /SAVE CARD PNG/i }).click()
    ]);
    expect(memberDownload.suggestedFilename()).toMatch(/member-card\.png$/);

    await page.getByRole("button", { name: /ARCHIVAL STAMPS/i }).click();
    await expect(page.getByTestId("archival-stamps-panel")).toBeVisible();
    await page.getByRole("button", { name: /The Arrival/i }).click();
    const [stampDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /SAVE STAMP PNG/i }).click()
    ]);
    expect(stampDownload.suggestedFilename()).toMatch(/stamp-the-arrival\.png$/);

    // Verify 390px mobile viewport renders Ledger Member Card & Stamps without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const stampsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(stampsOverflow).toBe(false);
    await page.getByRole("button", { name: /MEMBER CARD & GOAL/i }).click();
    const cardOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(cardOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 860 });

    // Export full JSON backup, delete E2E Goodreads Book, restore from backup, and verify both restoration & idempotency
    const exportRes = await page.request.get("/api/library/export");
    expect(exportRes.status()).toBe(200);
    const backupJson = await exportRes.json();
    expect(backupJson.version).toBe(1);
    const goodreadsBook = backupJson.books.find(
      (b: { title: string }) => b.title === "E2E Goodreads Book"
    );
    expect(goodreadsBook).toBeTruthy();
    expect(
      backupJson.readingSessions.some(
        (s: { note?: string; pagesDelta?: number }) =>
          s.note === "E2E timed session" && (s.pagesDelta || 0) > 0
      )
    ).toBe(true);

    // Delete E2E Goodreads Book via API, then restore it via SESSIONS & BACKUP tab
    const delRes = await page.request.delete(
      `/api/books/${encodeURIComponent(goodreadsBook.id)}`
    );
    expect(delRes.status()).toBe(200);

    await page.getByRole("button", { name: /SESSIONS & BACKUP/i }).click();
    await page
      .locator("[data-modal='true'] input[type='file']")
      .setInputFiles({
        name: "ex-libris-backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(backupJson), "utf8")
      });
    await expect(
      page.getByText(/Restored 1 book\(s\), 1 journal page\(s\), and 0 reading session\(s\)/i)
    ).toBeVisible();

    // Re-upload the same backup file to verify true idempotency (0 books, 0 pages, 0 sessions)
    await page
      .locator("[data-modal='true'] input[type='file']")
      .setInputFiles({
        name: "ex-libris-backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(backupJson), "utf8")
      });
    await expect(
      page.getByText(/Restored 0 book\(s\), 0 journal page\(s\), and 0 reading session\(s\)/i)
    ).toBeVisible();
    await page.getByRole("button", { name: "Close reading ledger" }).click();

    // Confirm restored book & review are back after reload
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await expect(
      page.getByRole("button", { name: "E2E Goodreads Book", exact: true })
    ).toBeVisible();

    guard.assertClean();
  });

  test("10. Built-in iPad EPUB & PDF Reader, landscape split-view journal, bookmark resume, and Personal OPDS connector", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // Build a valid readable 2-chapter EPUB archive with real XHTML content
    const epubZip = new JSZip();
    epubZip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    epubZip.file(
      "META-INF/container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    );
    epubZip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:mila-e2e-epub</dc:identifier>
    <dc:title>Mila iPad EPUB Novel</dc:title>
    <dc:creator>Clara Lin</dc:creator>
    <dc:language>en</dc:language>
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
    epubZip.file(
      "OEBPS/nav.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter One</a></li><li><a href="ch2.xhtml">Chapter Two</a></li></ol></nav></body>
</html>`
    );
    epubZip.file(
      "OEBPS/ch1.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter One</title></head>
<body><h1>Chapter One</h1><p>Quiet rain fell over the wooden bookshelf while Mila turned the first page on her iPad.</p></body>
</html>`
    );
    epubZip.file(
      "OEBPS/ch2.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter Two</title></head>
<body><h1>Chapter Two</h1><p>The second chapter opened with warm tea and fresh margin notes.</p></body>
</html>`
    );
    const epubBuffer = await epubZip.generateAsync({ type: "nodebuffer" });

    // 10a. Upload EPUB in Add Book -> confirms reader attachment checkbox -> saves readable EPUB
    await page.getByRole("button", { name: "Add book" }).click();
    await page.getByRole("button", { name: /Upload File/i }).click();
    await page
      .locator("[data-modal='true'] input[type='file']")
      .setInputFiles({
        name: "mila-ipad-novel.epub",
        mimeType: "application/epub+zip",
        buffer: epubBuffer
      });

    await expect(
      page.getByText(/Attach mila-ipad-novel\.epub to Mila/i)
    ).toBeVisible();
    await page.getByRole("button", { name: /ADD TO SHELF/i }).click();
    await expect(
      page.getByRole("heading", { name: /Add a book to Mila/i })
    ).toBeHidden();

    // Confirm EPUB ready badge appears in Index and open book on iPad Landscape (1024x768)
    await page.setViewportSize({ width: 1024, height: 768 });
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await expect(page.getByText(/EPUB ready/i).first()).toBeVisible();
    await page
      .getByRole("button", { name: "Mila iPad EPUB Novel", exact: true })
      .click();

    // Open built-in Read tab -> verify EPUB viewport renders real iframe chapter text
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    const epubViewport = page.getByTestId("epub-viewport");
    await expect(epubViewport).toBeVisible();
    await expect(
      epubViewport.frameLocator("iframe").first().getByText(/Quiet rain fell/i)
    ).toBeVisible({ timeout: 15000 });

    // Toggle iPad landscape Split-View (Read + Journal side-by-side) and confirm zero overflow
    await page.getByRole("button", { name: /Toggle split view with journal/i }).click();
    await expect(page.getByTestId("split-journal-pane")).toBeVisible();
    const ipadOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(ipadOverflow).toBe(false);

    // Switch reader theme to Sepia (verify background color) and turn to Chapter Two
    await page.getByRole("button", { name: "Sepia", exact: true }).click();
    await expect(page.getByTestId("reader-surface")).toHaveCSS(
      "background-color",
      "rgb(243, 233, 210)"
    );
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(
      epubViewport
        .frameLocator("iframe")
        .first()
        .getByText(/The second chapter opened with warm tea/i)
    ).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 10b. Attach a real 2-page PDF directly inside Before the Coffee Gets Cold -> verify canvas & Page 2 bookmark resume
    const pdfDoc = await PDFDocument.create();
    const p1 = pdfDoc.addPage([420, 580]);
    p1.drawText("Mila PDF Reader Page One", { x: 40, y: 500, size: 18 });
    const p2 = pdfDoc.addPage([420, 580]);
    p2.drawText("Mila PDF Reader Page Two Bookmark Test", {
      x: 40,
      y: 500,
      size: 18
    });
    const pdfBytes = Buffer.from(await pdfDoc.save());

    await page
      .getByRole("button", { name: "Before the Coffee Gets Cold", exact: true })
      .click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "coffee-reader.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });

    const pdfCanvas = page.getByTestId("pdf-canvas");
    await expect(pdfCanvas).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Page 1 \/ 2\b/i)).toBeVisible({ timeout: 15000 });

    // Turn to Page 2 and wait specifically for Page 2 bookmark sync PATCH
    const bookmarkSaved = page.waitForResponse(
      (r) =>
        r.url().includes("/api/books/book-before-the-coffee-gets-cold") &&
        r.request().method() === "PATCH" &&
        Boolean(r.request().postData()?.includes('"ebookBookmark":"2"'))
    );
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Page 2 \/ 2\b/i)).toBeVisible();
    expect((await bookmarkSaved).status()).toBe(200);

    // Reload and verify PDF resumes automatically at Page 2 / 2 (from IndexedDB cache + saved bookmark)
    await page.reload({ waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page
      .getByRole("button", { name: "Before the Coffee Gets Cold", exact: true })
      .click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    await expect(page.getByTestId("pdf-canvas")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Page 2 \/ 2\b/i)).toBeVisible({ timeout: 15000 });

    // Verify selectable PDF text highlight saves cleanly to Mila's Quotes (no duplicate pages)
    await page.getByText(/Selectable page text/i).click();
    const pdfTextEl = page.getByTestId("pdf-selectable-text");
    await expect(pdfTextEl).toContainText(/Mila PDF Reader Page Two Bookmark Test/i);
    await pdfTextEl.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await page.getByRole("button", { name: /Save to Quotes/i }).click();
    await expect(page.getByText(/Saved passage to Mila/i)).toBeVisible();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Journal \(/i })
      .click();
    await expect(
      page.getByText(/Mila PDF Reader Page Two Bookmark Test/i)
    ).toBeVisible();
    await page.getByRole("button", { name: "Close book sheet" }).click();

    // Verify RFC-7233 HTTP Range support (206 normal, 206 suffix, 416 out-of-bounds) on GET /api/books/[id]/ebook
    const rangeNormal = await page.request.get(
      "/api/books/book-before-the-coffee-gets-cold/ebook",
      { headers: { Range: "bytes=0-9" } }
    );
    expect(rangeNormal.status()).toBe(206);
    expect((await rangeNormal.body()).byteLength).toBe(10);

    const rangeSuffix = await page.request.get(
      "/api/books/book-before-the-coffee-gets-cold/ebook",
      { headers: { Range: "bytes=-10" } }
    );
    expect(rangeSuffix.status()).toBe(206);
    expect((await rangeSuffix.body()).byteLength).toBe(10);

    const rangeInvalid = await page.request.get(
      "/api/books/book-before-the-coffee-gets-cold/ebook",
      { headers: { Range: "bytes=9999999-10000000" } }
    );
    expect(rangeInvalid.status()).toBe(416);

    // 10c. Personal OPDS Library connector persistence in Ledger -> Sessions & Backup
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole("button", { name: "Ledger", exact: true }).click();
    await page.getByRole("button", { name: /Sessions & Backup/i }).click();
    const opdsInput = page.getByLabel("Personal OPDS feed URL");
    await opdsInput.fill("https://books.example.com/opds");
    await page.getByRole("button", { name: /Save OPDS/i }).click();
    await expect(
      page.getByText(/Personal OPDS catalog connected/i)
    ).toBeVisible();
    await page.getByRole("button", { name: "Close reading ledger" }).click();

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Ledger", exact: true }).click();
    await page.getByRole("button", { name: /Sessions & Backup/i }).click();
    await expect(page.getByLabel("Personal OPDS feed URL")).toHaveValue(
      "https://books.example.com/opds"
    );
    await page.getByRole("button", { name: "Close reading ledger" }).click();

    guard.assertClean();
  });
});
