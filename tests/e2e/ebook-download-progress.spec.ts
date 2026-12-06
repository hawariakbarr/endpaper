import http from "node:http";
import type { AddressInfo } from "node:net";
import JSZip from "jszip";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertNoOverlap,
  assertWithinViewport,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

async function makePacedEpubBuffer(opts: {
  id: string;
  title: string;
  author: string;
  minBytes?: number;
}): Promise<Buffer> {
  const base = await makeReadableEpubBuffer();
  const minBytes = opts.minBytes ?? 44 * 1024;
  if (base.length >= minBytes && opts.title === "Cross-Device Quiet Reader") {
    return base;
  }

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
    <dc:identifier id="uid">urn:uuid:${opts.id}</dc:identifier>
    <dc:title>${opts.title}</dc:title>
    <dc:creator>${opts.author}</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-12-06T00:00:00Z</meta>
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

  const fillerSentence =
    "Warm archival paper and crisp serif lines keep long reading sessions calm across every viewport. ";
  const repeatCount = Math.max(20, Math.ceil(minBytes / fillerSentence.length));
  zip.file(
    "OEBPS/ch1.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One: ${opts.title}</h1>
    <p>Reading quietly in the built-in reader.</p>
    <p>${fillerSentence.repeat(repeatCount)}</p>
  </body>
</html>`,
    { compression: "STORE" }
  );
  zip.file(
    "OEBPS/ch2.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter Two</title></head>
  <body>
    <h1>Chapter Two: Quiet Margins</h1>
    <p>Second chapter text verifying reader navigation.</p>
  </body>
</html>`
  );
  return Buffer.from(
    await zip.generateAsync({ type: "nodebuffer", compression: "STORE" })
  );
}

interface CatalogBookSpec {
  slug: string;
  title: string;
  author: string;
  mode: "gated" | "fail-then-complete" | "immediate";
  buffer: Buffer;
}

interface StreamControl {
  release: () => void;
  fail: () => void;
}

async function startControlledOpdsServer(books: CatalogBookSpec[]) {
  const bySlug = new Map<string, CatalogBookSpec>(
    books.map((b) => [b.slug, b])
  );
  const attempts = new Map<string, number>();
  const activeStreams = new Map<string, StreamControl>();
  const abortedSlugs = new Set<string>();

  const server = http.createServer((req, res) => {
    const reqUrl = req.url || "/";
    if (reqUrl.startsWith("/opds")) {
      const entriesXml = books
        .map(
          (b) => `  <entry>
    <id>urn:opds:${b.slug}</id>
    <title>${b.title}</title>
    <author><name>${b.author}</name></author>
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/books/${b.slug}.epub" />
  </entry>`
        )
        .join("\n");

      const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Endpaper Controlled E2E OPDS</title>
${entriesXml}
</feed>`;
      res.writeHead(200, {
        "Content-Type": "application/atom+xml; charset=utf-8"
      });
      res.end(atomXml);
      return;
    }

    const match = /^\/books\/([a-z0-9-]+)\.epub$/.exec(reqUrl);
    if (match) {
      const slug = match[1];
      const spec = bySlug.get(slug);
      if (!spec) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const attempt = (attempts.get(slug) ?? 0) + 1;
      attempts.set(slug, attempt);

      const buf = spec.buffer;
      if (spec.mode === "immediate" || (spec.mode === "fail-then-complete" && attempt >= 2)) {
        res.writeHead(200, {
          "Content-Type": "application/epub+zip",
          "Content-Length": String(buf.length)
        });
        res.end(buf);
        return;
      }

      // Gated chunked response: write first 35% immediately, hold remainder until release/fail/close
      res.writeHead(200, {
        "Content-Type": "application/epub+zip",
        "Content-Length": String(buf.length)
      });
      const splitIndex = Math.max(256, Math.floor(buf.length * 0.35));
      res.write(buf.subarray(0, splitIndex));

      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        activeStreams.delete(slug);
      };

      activeStreams.set(slug, {
        release: () => {
          if (finished) return;
          cleanup();
          res.end(buf.subarray(splitIndex));
        },
        fail: () => {
          if (finished) return;
          cleanup();
          res.destroy(new Error("Simulated upstream transfer drop"));
        }
      });

      req.on("close", () => {
        if (!finished) {
          abortedSlugs.add(slug);
          cleanup();
        }
      });
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  const port = (server.address() as AddressInfo).port;
  const opdsUrl = `http://127.0.0.1:${port}/opds`;

  return {
    opdsUrl,
    releaseStream(slug: string) {
      activeStreams.get(slug)?.release();
    },
    failStream(slug: string) {
      activeStreams.get(slug)?.fail();
    },
    wasAborted(slug: string) {
      return abortedSlugs.has(slug);
    },
    async waitForStreamActive(slug: string) {
      await expect
        .poll(() => activeStreams.has(slug), { timeout: 10_000 })
        .toBe(true);
    },
    async close() {
      for (const ctrl of activeStreams.values()) {
        ctrl.fail();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

async function openAddBookModal(page: Page): Promise<Locator> {
  const vp = page.viewportSize()!;
  if (vp.width < 768) {
    await page
      .getByTestId("mobile-dock")
      .getByRole("button", { name: /add book/i })
      .click();
  } else {
    await page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /add book/i })
      .click();
  }
  const dialog = page.getByRole("dialog", { name: /add a book/i });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openIndexView(page: Page) {
  const vp = page.viewportSize()!;
  if (vp.width < 768) {
    await page
      .getByTestId("mobile-dock")
      .getByRole("button", { name: /switch to catalog index view/i })
      .click();
  } else {
    await page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /switch to catalog index view/i })
      .click();
  }
  await expect(page.getByTestId("index-collections-section")).toBeVisible();
}

async function connectPersonalOpds(page: Page, opdsUrl: string) {
  const dialog = await openAddBookModal(page);
  await page.getByTestId("add-book-opds-toggle").click();
  const opdsForm = page.getByTestId("add-book-opds-form");
  await expect(opdsForm).toBeVisible();
  await opdsForm.getByLabel(/personal opds feed url/i).fill(opdsUrl);
  const saveRes = page.waitForResponse(
    (r) => r.url().includes("/api/library") && r.request().method() === "PATCH"
  );
  await page.getByTestId("add-book-opds-save").click();
  expect((await saveRes).status()).toBe(200);
  await expect(opdsForm).toContainText(/personal opds saved/i);
  await dialog.getByRole("button", { name: /close add book dialog/i }).click();
  await expect(dialog).toBeHidden();
}

async function startPersonalOpdsBookDownload(
  page: Page,
  title: string
): Promise<{ bookId: string; dialog: Locator }> {
  const dialog = await openAddBookModal(page);
  await dialog
    .getByRole("button", { name: /^Personal(\s+Library)?$/i })
    .click();
  const personalTab = page.getByTestId("add-book-personal-tab");
  await expect(personalTab).toBeVisible();
  const row = personalTab.locator("li", { hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole("button", { name: /select & attach/i }).click();

  await expect(page.getByTestId("add-book-genre-select")).toBeVisible();
  const createBookResPromise = page.waitForResponse(
    (r) => r.url().endsWith("/api/books") && r.request().method() === "POST"
  );
  const attachResPromise = page.waitForResponse(
    (r) =>
      /\/api\/books\/[^/]+\/ebook$/.test(r.url()) &&
      r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: /add to shelf/i }).click();

  const createBookRes = await createBookResPromise;
  expect(createBookRes.status()).toBe(201);
  const createdJson = (await createBookRes.json()) as { book: { id: string } };
  const attachRes = await attachResPromise;
  expect(attachRes.status()).toBe(202);

  return { bookId: createdJson.book.id, dialog };
}

async function cleanupTrackedTestState(page: Page, createdBookIds: string[]) {
  try {
    const dlRes = await page.request.get("/api/books/downloads");
    if (dlRes.ok()) {
      const data = (await dlRes.json()) as {
        jobs?: Array<{ id: string; bookId: string; status: string }>;
      };
      for (const job of data.jobs ?? []) {
        if (
          job.status !== "completed" &&
          job.status !== "failed" &&
          job.status !== "cancelled"
        ) {
          await page.request
            .delete(
              `/api/books/${encodeURIComponent(job.bookId)}/ebook?jobId=${encodeURIComponent(job.id)}`
            )
            .catch(() => undefined);
        }
      }
    }
    for (const id of createdBookIds) {
      await page.request
        .delete(`/api/books/${encodeURIComponent(id)}`)
        .catch(() => undefined);
    }
    await page.request
      .patch("/api/library", { data: { opdsUrl: "" } })
      .catch(() => undefined);
  } catch {
    // Best-effort cleanup when page/context is already closed
  }
}

test.describe.serial("Ebook Download Byte Progress & Background Download Tray E2E", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("01. Add Book progress -> Finish in background -> parallel Download Tray, collapse/expand, reload rehydration, Cancel, Retry, Open reader", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const alphaBuf = await makePacedEpubBuffer({
      id: "e2e-alpha-01",
      title: "Background Voyage Alpha",
      author: "Elena Vance"
    });
    const betaBuf = await makePacedEpubBuffer({
      id: "e2e-beta-02",
      title: "Background Voyage Beta",
      author: "Marcus Thorne"
    });
    const gammaBuf = await makePacedEpubBuffer({
      id: "e2e-gamma-03",
      title: "Background Voyage Gamma",
      author: "Clara Lin"
    });

    const server = await startControlledOpdsServer([
      {
        slug: "alpha",
        title: "Background Voyage Alpha",
        author: "Elena Vance",
        mode: "gated",
        buffer: alphaBuf
      },
      {
        slug: "beta",
        title: "Background Voyage Beta",
        author: "Marcus Thorne",
        mode: "gated",
        buffer: betaBuf
      },
      {
        slug: "gamma",
        title: "Background Voyage Gamma",
        author: "Clara Lin",
        mode: "fail-then-complete",
        buffer: gammaBuf
      }
    ]);

    const createdBookIds: string[] = [];
    try {
      await unlockLibrary(page);
      await connectPersonalOpds(page, server.opdsUrl);

      // 1. Start Alpha and verify live byte progress inside AddBookModal
      const { bookId: alphaId, dialog: alphaDialog } =
        await startPersonalOpdsBookDownload(page, "Background Voyage Alpha");
      createdBookIds.push(alphaId);
      await server.waitForStreamActive("alpha");

      const modalBar = alphaDialog.getByRole("progressbar");
      await expect(modalBar).toBeVisible();
      await expect
        .poll(async () => Number(await modalBar.getAttribute("aria-valuenow")))
        .toBeGreaterThan(0);
      await expect(page.getByTestId("attach-job-stage")).toHaveText(
        /Downloading/i
      );
      await expect(page.getByTestId("attach-job-metrics")).toContainText(
        /\d+\s*\/\s*\d+\s*KB\s*·\s*\d+%\s*·\s*\d+(?:\.\d+)?\s*(KB|MB)\/s/i
      );

      // Move Alpha to background Download Tray
      await alphaDialog
        .getByRole("button", { name: /finish in background/i })
        .click();
      await expect(alphaDialog).toBeHidden();

      const tray = page.getByTestId("download-tray");
      await expect(tray).toBeVisible();
      await expect(
        page.getByTestId(`download-tray-item-${alphaId}`)
      ).toBeVisible();
      await expect(
        page.getByTestId(`download-tray-metrics-${alphaId}`)
      ).toContainText(/KB.*%.*\/s/i);

      // 2. Start Beta in parallel and move to background
      const { bookId: betaId, dialog: betaDialog } =
        await startPersonalOpdsBookDownload(page, "Background Voyage Beta");
      createdBookIds.push(betaId);
      await server.waitForStreamActive("beta");
      await expect(betaDialog.getByRole("progressbar")).toBeVisible();
      await betaDialog
        .getByRole("button", { name: /finish in background/i })
        .click();
      await expect(betaDialog).toBeHidden();

      await expect(
        page.getByTestId(`download-tray-item-${alphaId}`)
      ).toBeVisible();
      await expect(
        page.getByTestId(`download-tray-item-${betaId}`)
      ).toBeVisible();

      // 3. Collapse and expand the Download Tray
      await page.getByTestId("download-tray-toggle").click();
      await expect(tray).toHaveAttribute("data-collapsed", "true");
      await expect(tray).toContainText(/2 downloads/i);
      await expect(
        page.getByTestId(`download-tray-item-${alphaId}`)
      ).toBeHidden();

      await page.getByTestId("download-tray-toggle").click();
      await expect(tray).toHaveAttribute("data-collapsed", "false");
      await expect(
        page.getByTestId(`download-tray-item-${alphaId}`)
      ).toBeVisible();
      await expect(
        page.getByTestId(`download-tray-item-${betaId}`)
      ).toBeVisible();

      // 4. Full page reload -> Download Tray must rehydrate both active downloads
      await page.reload({ waitUntil: "load" });
      await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
        timeout: 15_000
      });
      await expect(tray).toBeVisible({ timeout: 10_000 });
      await expect(
        page.getByTestId(`download-tray-item-${alphaId}`)
      ).toBeVisible();
      await expect(
        page.getByTestId(`download-tray-item-${betaId}`)
      ).toBeVisible();

      // 5. Cancel Beta from Download Tray and verify server abort + Cancelled state (Dismiss only, no Retry)
      await page.getByTestId(`download-tray-cancel-${betaId}`).click();
      await expect(
        page.getByTestId(`download-tray-stage-${betaId}`)
      ).toHaveText(/Cancelled/i);
      await expect(
        page.getByTestId(`download-tray-retry-${betaId}`)
      ).toBeHidden();
      await expect(
        page.getByTestId(`download-tray-dismiss-${betaId}`)
      ).toBeVisible();
      await expect
        .poll(() => server.wasAborted("beta"), { timeout: 5_000 })
        .toBe(true);
      await page.getByTestId(`download-tray-dismiss-${betaId}`).click();
      await expect(
        page.getByTestId(`download-tray-item-${betaId}`)
      ).toBeHidden();

      // Release Alpha so it completes cleanly in the tray
      server.releaseStream("alpha");
      await expect(
        page.getByTestId(`download-tray-stage-${alphaId}`)
      ).toHaveText(/Ready/i, { timeout: 15_000 });
      await expect(
        page.getByTestId(`download-tray-open-${alphaId}`)
      ).toBeVisible();

      // 6. Start Gamma -> background -> fail stream -> Retry -> complete -> Open reader
      const { bookId: gammaId, dialog: gammaDialog } =
        await startPersonalOpdsBookDownload(page, "Background Voyage Gamma");
      createdBookIds.push(gammaId);
      await server.waitForStreamActive("gamma");
      await expect(gammaDialog.getByRole("progressbar")).toBeVisible();
      await gammaDialog
        .getByRole("button", { name: /finish in background/i })
        .click();
      await expect(gammaDialog).toBeHidden();

      await expect(
        page.getByTestId(`download-tray-item-${gammaId}`)
      ).toBeVisible();
      server.failStream("gamma");

      await expect(
        page.getByTestId(`download-tray-stage-${gammaId}`)
      ).toHaveText(/Failed/i, { timeout: 10_000 });
      const retryBtn = page.getByTestId(`download-tray-retry-${gammaId}`);
      await expect(retryBtn).toBeVisible();
      await retryBtn.click();

      await expect(
        page.getByTestId(`download-tray-stage-${gammaId}`)
      ).toHaveText(/Ready/i, { timeout: 15_000 });
      const openBtn = page.getByTestId(`download-tray-open-${gammaId}`);
      await expect(openBtn).toBeVisible();
      await openBtn.click();

      // Clicking Open launches BookDetailSheet straight into the EPUB reader
      const sheet = page.getByRole("dialog", {
        name: /Background Voyage Gamma/i
      });
      await expect(sheet).toBeVisible();
      const reader = page.getByTestId("ebook-reader-pane");
      await expect(reader).toBeVisible();
      await expect(reader.getByTestId("reader-active-shell")).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.locator("iframe").first()).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.getByText(/^Opening /i)).toBeHidden({
        timeout: 20_000
      });
      await page.waitForTimeout(200);

      await sheet.getByRole("button", { name: /close book sheet/i }).click();
      await expect(sheet).toBeHidden();

      guard.assertClean();
    } finally {
      await cleanupTrackedTestState(page, createdBookIds);
      await server.close();
    }
  });

  test("02. Opening a Book mid-download shows live byte progress in Book Detail Read tab and transitions automatically into the reader", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const detailBuf = await makePacedEpubBuffer({
      id: "e2e-detail-01",
      title: "Detail Sheet Live Stream",
      author: "Nadia Park"
    });

    const server = await startControlledOpdsServer([
      {
        slug: "detail",
        title: "Detail Sheet Live Stream",
        author: "Nadia Park",
        mode: "gated",
        buffer: detailBuf
      }
    ]);

    const createdBookIds: string[] = [];
    try {
      await unlockLibrary(page);
      await connectPersonalOpds(page, server.opdsUrl);

      const { bookId, dialog } = await startPersonalOpdsBookDownload(
        page,
        "Detail Sheet Live Stream"
      );
      createdBookIds.push(bookId);
      await server.waitForStreamActive("detail");
      await expect(dialog.getByRole("progressbar")).toBeVisible();
      await dialog
        .getByRole("button", { name: /finish in background/i })
        .click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("download-tray")).toBeVisible();
      // Collapse tray so it doesn't sit over Catalog Index action buttons on compact phones
      await page.getByTestId("download-tray-toggle").click();

      // Open the book from Catalog Index while its download is still streaming
      await openIndexView(page);
      const bookRow = page
        .locator("li", { hasText: "Detail Sheet Live Stream" })
        .first();
      await expect(bookRow).toBeVisible();
      await bookRow.getByRole("button", { name: /open journal/i }).click();

      const sheet = page.getByRole("dialog", {
        name: /Detail Sheet Live Stream/i
      });
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: /^Read/i }).click();

      const progressCard = page.getByTestId("reader-download-progress");
      await expect(progressCard).toBeVisible();
      await expect(
        page.getByRole("button", { name: /attach epub or pdf/i })
      ).toBeHidden();
      await expect(page.getByTestId("reader-download-stage")).toHaveText(
        /Downloading/i
      );
      const readTabBar = progressCard.getByRole("progressbar");
      await expect(readTabBar).toBeVisible();
      await expect
        .poll(async () => Number(await readTabBar.getAttribute("aria-valuenow")))
        .toBeGreaterThan(0);
      await expect(page.getByTestId("reader-download-metrics")).toContainText(
        /\d+\s*\/\s*\d+\s*KB\s*·\s*\d+%\s*·\s*\d+(?:\.\d+)?\s*(KB|MB)\/s/i
      );
      await expect(page.getByTestId("reader-download-cancel")).toBeVisible();

      // Release remaining bytes -> Read tab must transition automatically into the EPUB reader
      server.releaseStream("detail");
      const reader = page.getByTestId("ebook-reader-pane");
      await expect(progressCard).toBeHidden({ timeout: 15_000 });
      await expect(reader.getByTestId("reader-active-shell")).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.locator("iframe").first()).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.getByText(/^Opening /i)).toBeHidden({
        timeout: 20_000
      });
      await page.waitForTimeout(200);

      await sheet.getByRole("button", { name: /close book sheet/i }).click();
      await expect(sheet).toBeHidden();

      guard.assertClean();
    } finally {
      await cleanupTrackedTestState(page, createdBookIds);
      await server.close();
    }
  });

  test("03. Local EPUB upload byte progress via UploadProgressCard in Add Book and Reader pane", async ({
    page,
    browserName
  }) => {
    const guard = attachRuntimeGuards(page);
    const uploadBuf = await makePacedEpubBuffer({
      id: "e2e-upload-01",
      title: "Local XHR Progress Book",
      author: "Clara Upload",
      minBytes: 180 * 1024
    });
    const replacementBuf = await makePacedEpubBuffer({
      id: "e2e-upload-02",
      title: "Replaced XHR Progress Book",
      author: "Clara Replace",
      minBytes: 180 * 1024
    });

    await unlockLibrary(page);

    // Throttle upload throughput on Chromium so XHR upload.onprogress ticks cleanly across multiple frames
    const cdp =
      browserName === "chromium"
        ? await page.context().newCDPSession(page)
        : null;
    if (cdp) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 25,
        downloadThroughput: -1,
        uploadThroughput: 120 * 1024
      });
    }

    try {
      const dialog = await openAddBookModal(page);
      await dialog.getByRole("button", { name: /upload file/i }).click();

      const fileInput = dialog.locator('input[type="file"]');
      await fileInput.setInputFiles({
        name: "local-xhr-progress.epub",
        mimeType: "application/epub+zip",
        buffer: uploadBuf
      });

      if (cdp) {
        const parseCard = page.getByTestId("add-book-parse-upload-progress");
        await expect(parseCard).toBeVisible();
        await expect(parseCard.getByRole("progressbar")).toBeVisible();
        await expect(
          parseCard.getByTestId("upload-progress-metrics")
        ).toContainText(/KB/i);
      }

      // Confirm metadata draft & commit book -> observe local upload progress card
      await expect(page.getByTestId("add-book-genre-select")).toBeVisible({
        timeout: 20_000
      });
      await dialog.getByRole("button", { name: /add to shelf/i }).click();

      if (cdp) {
        const attachCard = page.getByTestId("add-book-local-upload-progress");
        await expect(attachCard).toBeVisible();
        await expect(attachCard.getByRole("progressbar")).toBeVisible();
        await expect(
          attachCard.getByTestId("upload-progress-metrics")
        ).toContainText(/KB/i);
      }

      await expect(dialog).toBeHidden({ timeout: 25_000 });

      // Open the uploaded book and verify it renders inside the EPUB reader
      await openIndexView(page);
      const bookRow = page
        .locator("li", { hasText: "Local XHR Progress Book" })
        .first();
      await expect(bookRow).toContainText(/EPUB ready/i);
      await bookRow.getByRole("button", { name: /open journal/i }).click();

      const sheet = page.getByRole("dialog", {
        name: /Local XHR Progress Book/i
      });
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: /^Read/i }).click();

      const reader = page.getByTestId("ebook-reader-pane");
      await expect(reader.getByTestId("reader-active-shell")).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.locator("iframe").first()).toBeVisible({
        timeout: 20_000
      });

      // Replace the EPUB inside EbookReaderPane and verify UploadProgressCard
      const directReplaceBtn = reader.getByRole("button", {
        name: /replace attached ebook/i
      });
      const chooserPromise = page.waitForEvent("filechooser");
      if (await directReplaceBtn.isVisible().catch(() => false)) {
        await directReplaceBtn.click();
      } else {
        await reader.getByTestId("reader-settings-toggle").click();
        await reader
          .getByRole("button", { name: /replace attached ebook/i })
          .click();
      }
      const chooser = await chooserPromise;
      await chooser.setFiles({
        name: "replaced-xhr-progress.epub",
        mimeType: "application/epub+zip",
        buffer: replacementBuf
      });

      if (cdp) {
        const replaceOverlay = page.getByTestId("reader-replace-upload-overlay");
        await expect(replaceOverlay).toBeVisible();
        const readerUploadCard = replaceOverlay.getByTestId(
          "reader-upload-progress"
        );
        await expect(readerUploadCard).toBeVisible();
        await expect(readerUploadCard.getByRole("progressbar")).toBeVisible();
        await expect(
          readerUploadCard.getByTestId("upload-progress-metrics")
        ).toContainText(/KB/i);
        await expect(replaceOverlay).toBeHidden({ timeout: 25_000 });
      }

      await expect(reader.getByTestId("reader-active-shell")).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.locator("iframe").first()).toBeVisible({
        timeout: 20_000
      });
      await expect(reader.getByText(/^Opening /i)).toBeHidden({
        timeout: 20_000
      });
      await page.waitForTimeout(200);

      await sheet.getByRole("button", { name: /close book sheet/i }).click();
      await expect(sheet).toBeHidden();
      guard.assertClean();
    } finally {
      if (cdp) {
        await cdp
          .send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1
          })
          .catch(() => undefined);
      }
    }
  });

  test("04. Responsive geometry across desktop (1280x800), mobile portrait (360x780), and phone landscape (780x360)", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const respBuf = await makePacedEpubBuffer({
      id: "e2e-resp-01",
      title: "Responsive Layout Check",
      author: "Aria Layout"
    });

    const server = await startControlledOpdsServer([
      {
        slug: "resp",
        title: "Responsive Layout Check",
        author: "Aria Layout",
        mode: "gated",
        buffer: respBuf
      }
    ]);

    const viewports = [
      { name: "desktop-1280x800", width: 1280, height: 800 },
      { name: "mobile-portrait-360x780", width: 360, height: 780 },
      { name: "phone-landscape-780x360", width: 780, height: 360 }
    ];

    const createdBookIds: string[] = [];
    try {
      await unlockLibrary(page);
      await connectPersonalOpds(page, server.opdsUrl);

      const { bookId, dialog } = await startPersonalOpdsBookDownload(
        page,
        "Responsive Layout Check"
      );
      createdBookIds.push(bookId);
      await server.waitForStreamActive("resp");
      await expect(dialog.getByRole("progressbar")).toBeVisible();

      // 1. Check Add Book progress view across all 3 viewports
      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(150);
        await assertNoHorizontalOverflow(page, `${vp.name} AddBook progress`);
        const modalCard = dialog.locator(".stationery-card").first();
        await assertWithinViewport(page, modalCard, `${vp.name} AddBook card`);
        await assertWithinViewport(
          page,
          dialog.getByRole("button", { name: /finish in background/i }),
          `${vp.name} Finish in background btn`
        );
      }

      // Move to background and check Download Tray across all 3 viewports
      await dialog
        .getByRole("button", { name: /finish in background/i })
        .click();
      await expect(dialog).toBeHidden();

      const tray = page.getByTestId("download-tray");
      const mobileDock = page.getByTestId("mobile-dock");
      const topbar = page.getByTestId("app-topbar");

      for (const vp of viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(150);
        await assertNoHorizontalOverflow(page, `${vp.name} DownloadTray expanded`);
        await assertWithinViewport(
          page,
          tray,
          `${vp.name} DownloadTray expanded`
        );
        if (await mobileDock.isVisible().catch(() => false)) {
          await assertNoOverlap(
            tray,
            mobileDock,
            `${vp.name} DownloadTray vs mobile-dock`
          );
        }
        if (await topbar.isVisible().catch(() => false)) {
          await assertNoOverlap(
            tray,
            topbar,
            `${vp.name} DownloadTray vs app-topbar`
          );
        }

        // Collapse tray and re-verify
        await page.getByTestId("download-tray-toggle").click();
        await expect(tray).toHaveAttribute("data-collapsed", "true");
        await assertWithinViewport(
          page,
          tray,
          `${vp.name} DownloadTray collapsed`
        );
        if (await mobileDock.isVisible().catch(() => false)) {
          await assertNoOverlap(
            tray,
            mobileDock,
            `${vp.name} collapsed DownloadTray vs mobile-dock`
          );
        }
        await page.getByTestId("download-tray-toggle").click();
        await expect(tray).toHaveAttribute("data-collapsed", "false");
      }

      // Clean up active job and OPDS setting
      await page.getByTestId(`download-tray-cancel-${bookId}`).click();
      await expect(
        page.getByTestId(`download-tray-stage-${bookId}`)
      ).toHaveText(/Cancelled/i);
      await page.getByTestId(`download-tray-dismiss-${bookId}`).click();

      guard.assertClean();
    } finally {
      await cleanupTrackedTestState(page, createdBookIds);
      await server.close();
    }
  });
});
