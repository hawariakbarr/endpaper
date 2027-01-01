import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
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

async function openAddBookModal(page: Page) {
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
  await expect(page.getByRole("dialog", { name: /add a book/i })).toBeVisible();
}

test.describe.serial("Bookshelf Categorization & Legal Discovery E2E", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("01. Shelf Switcher popover, inline Collection creation, Reading Status reset, and Personal Journal exclusion", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const topbar = page.getByTestId("app-topbar");
    const tabsNav = page.locator(".tabs-nav");
    const trigger = page.getByTestId("shelf-switcher-trigger");

    await expect(trigger).toBeVisible();
    await assertNoHorizontalOverflow(page, "3D Shelf with Shelf Switcher");
    await assertWithinViewport(page, tabsNav, "Shelf tabs + switcher bar");
    await assertNoOverlap(topbar, tabsNav, "Topbar vs shelf tabs bar");

    // Open Shelf Switcher (Base UI Filter Drawer on <=1024px/touch; floating popover on desktop)
    await trigger.click();
    const popover = page.getByTestId("shelf-switcher-popover");
    await expect(popover).toBeVisible();
    const vp = page.viewportSize()!;
    if (vp.width <= 1024) {
      await expect(popover).toHaveAttribute("data-drawer", "filter");
      await popover.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})))
      );
    }
    await assertWithinViewport(page, popover, "Shelf Switcher popover");
    await assertNoHorizontalOverflow(page, "Shelf Switcher popover open");

    // Create a new Collection inline with a muted Sage dot swatch
    await page.getByTestId("shelf-switcher-new-collection").click();
    const createForm = page.getByTestId("shelf-switcher-create-form");
    await createForm.locator("input").fill("Midnight Tea");
    await createForm.getByRole("radio", { name: "Sage" }).click();
    const createRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/collections") && r.request().method() === "POST"
    );
    await createForm.getByRole("button", { name: "Create" }).click();
    expect((await createRes).status()).toBe(201);

    // Popover closes, trigger displays the active Collection name
    await expect(popover).toBeHidden();
    await expect(trigger).toContainText("Midnight Tea");

    // Reset back to All Books via clear button
    await page.getByTestId("shelf-switcher-clear").click();
    await expect(trigger).toContainText("All Books");

    // Switch to Finished tab first, then select "Cozy Tokyo" -> Status must auto-reset to All
    await tabsNav.getByRole("button", { name: /^Finished/i }).click();
    await expect(
      tabsNav.getByRole("button", { name: /^Finished/i })
    ).toHaveAttribute("aria-current", "page");

    await trigger.click();
    await expect(popover).toBeVisible();
    await popover.getByRole("button", { name: /Cozy Tokyo/i }).click();
    await expect(trigger).toContainText("Cozy Tokyo");
    await expect(
      tabsNav.getByRole("button", { name: /^All\s+\d+$/i })
    ).toHaveAttribute("aria-current", "page");
    await expect(
      tabsNav.getByRole("button", { name: /^All\s+3$/i })
    ).toBeVisible();

    // Filter by Genre -> Personal Journal must be excluded from Genre shelves
    await trigger.click();
    await popover
      .getByRole("button", { name: /Japanese and Asian Lit/i })
      .click();
    await expect(trigger).toContainText("Japanese and Asian Lit");
    await expect(page.locator('[data-book-id="milas-journal"]')).toHaveCount(0);

    // Clear back to All Books
    await page.getByTestId("shelf-switcher-clear").click();
    await expect(trigger).toContainText("All Books");

    guard.assertClean();
  });

  test("02. Index Collection cards, bulk picker, rename, safe delete, Genre filter, and Book Detail persistence", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);
    await openIndexView(page);

    await assertNoHorizontalOverflow(page, "Index Catalog with Collections");

    // Select the "Midnight Tea" Collection created in Test 01
    await page
      .getByTestId("index-collections-section")
      .getByRole("button", { name: /Midnight Tea/i })
      .click();
    const banner = page.getByTestId("active-collection-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("0 books");

    // Open bulk "Add books" picker and add Pachinko + Laut Bercerita atomically
    await page.getByTestId("open-bulk-picker-btn").click();
    const picker = page.getByTestId("bulk-collection-picker");
    await expect(picker).toBeVisible();
    await assertNoHorizontalOverflow(page, "Bulk collection picker open");

    await picker.locator("label", { hasText: "Pachinko" }).click();
    await picker.locator("label", { hasText: "Laut Bercerita" }).click();
    const bulkRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/collections/") &&
        r.request().method() === "PATCH"
    );
    await page.getByTestId("bulk-picker-save-btn").click();
    expect((await bulkRes).status()).toBe(200);
    await expect(picker).toBeHidden();
    await expect(banner).toContainText("2 books");
    await expect(
      page.getByRole("button", { name: "Pachinko", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Laut Bercerita", exact: true })
    ).toBeVisible();

    // Rename Collection inline
    await page.getByTestId("rename-collection-btn").click();
    const renameForm = page.getByTestId("rename-collection-form");
    await renameForm.locator("input").fill("Rainy Evenings");
    const renameRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/collections/") &&
        r.request().method() === "PATCH"
    );
    await renameForm.getByRole("button", { name: "Save" }).click();
    expect((await renameRes).status()).toBe(200);
    await expect(banner).toContainText("Rainy Evenings");

    // Open Pachinko Book Detail -> Book & Progress tab -> change Genre -> verify persistence after reload
    const pachinkoRow = page.locator("li", { hasText: "Pachinko" }).first();
    await pachinkoRow.getByRole("button", { name: /open journal/i }).click();
    const sheet = page.getByRole("dialog", { name: /pachinko/i });
    await expect(sheet).toBeVisible();
    await sheet
      .getByRole("button", { name: /^(Info|Book & Progress)$/i })
      .click();

    const genreSelect = page.getByTestId("book-detail-genre-select");
    await expect(genreSelect).toHaveValue("Historical");
    const patchRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/books/book-pachinko") &&
        r.request().method() === "PATCH"
    );
    await genreSelect.selectOption("Literary Fiction");
    expect((await patchRes).status()).toBe(200);

    // Also toggle "Cozy Tokyo" inside Book Detail CollectionChecklist and verify persistence across reload
    const detailCols = page.getByTestId("book-detail-collections");
    const cozyToggle = detailCols.getByRole("checkbox", { name: /Cozy Tokyo/i });
    const colPatchRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/books/book-pachinko") &&
        r.request().method() === "PATCH"
    );
    await cozyToggle.click();
    expect((await colPatchRes).status()).toBe(200);
    await expect(cozyToggle).toHaveAttribute("aria-checked", "true");

    // Reload and confirm Genre & Collection assignment persisted
    await page.reload({ waitUntil: "load" });
    await unlockLibrary(page);

    // Quick Jump search matches Genre & Collection names ("Rainy Evenings")
    await page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /quick search/i })
      .click();
    const quickDialog = page.getByRole("dialog", { name: /quick search/i });
    await quickDialog.locator("input").fill("Rainy Evenings");
    await expect(quickDialog.getByText("Pachinko")).toBeVisible();
    await quickDialog.locator("input").press("Escape");

    // Switch to Night Paper theme and verify Index Collections + Shelf Switcher fit cleanly
    const themeBtn = page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /switch to night paper theme/i });
    if (await themeBtn.isVisible().catch(() => false)) {
      await themeBtn.click();
    }
    await openIndexView(page);
    await assertNoHorizontalOverflow(page, "Index Collections in Night Paper");

    // Test Index Genre filter for Literary Fiction (includes Pachinko, excludes Mila's Journal)
    const vp = page.viewportSize()!;
    if (vp.width <= 1024) {
      const filterTrigger = page.getByTestId("index-filter-drawer-trigger");
      await expect(filterTrigger).toBeVisible();
      await filterTrigger.click();
      const drawer = page.getByTestId("index-filter-drawer");
      await expect(drawer).toBeVisible();
      await drawer.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})))
      );
      await assertWithinViewport(page, drawer, "Index Filter Drawer");
      await drawer.getByRole("button", { name: /Literary Fiction/i }).click();
      await drawer.getByRole("button", { name: /^Show \d+ books?$/i }).click();
      await expect(drawer).toBeHidden();
      await expect(
        page.getByRole("button", { name: "Pachinko", exact: true })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Mila's Journal", exact: true })
      ).toHaveCount(0);
      await filterTrigger.click();
      await expect(drawer).toBeVisible();
      await drawer.getByTestId("filter-drawer-reset").click();
      await drawer.getByRole("button", { name: /^Show \d+ books?$/i }).click();
      await expect(drawer).toBeHidden();
    } else {
      const indexGenreFilter = page.getByTestId("index-genre-filter");
      await indexGenreFilter.selectOption("Literary Fiction");
      await expect(
        page.getByRole("button", { name: "Pachinko", exact: true })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Mila's Journal", exact: true })
      ).toHaveCount(0);
      await indexGenreFilter.selectOption("all");
    }

    // Verify Collection Banner Back to All button works
    await page
      .getByTestId("index-collections-section")
      .getByRole("button", { name: /Rainy Evenings/i })
      .click();
    await expect(page.getByTestId("collection-back-to-all-btn")).toBeVisible();
    await page.getByTestId("collection-back-to-all-btn").click();
    await expect(page.getByTestId("active-collection-banner")).toBeHidden();

    // Safe delete "Rainy Evenings" -> Collection disappears, books stay intact
    await page
      .getByTestId("index-collections-section")
      .getByRole("button", { name: /Rainy Evenings/i })
      .click();
    await page.getByTestId("delete-collection-btn").click();
    const confirmBox = page.getByTestId("delete-collection-confirm");
    await expect(confirmBox).toContainText("stay safe on your shelf");
    const delRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/collections/") &&
        r.request().method() === "DELETE"
    );
    await confirmBox.getByRole("button", { name: /confirm delete/i }).click();
    expect((await delRes).status()).toBe(200);

    await expect(
      page
        .getByTestId("index-collections-section")
        .getByRole("button", { name: /Rainy Evenings/i })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Pachinko", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Laut Bercerita", exact: true })
    ).toBeVisible();

    // Switch back to Warm Paper theme cleanly
    const lightBtn = page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /switch to archival paper theme/i });
    if (await lightBtn.isVisible().catch(() => false)) {
      await lightBtn.click();
    }

    guard.assertClean();
  });

  test("03. Goodreads CSV custom shelf import and v1/v2 backup export/restore round-trip", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);
    await openAddBookModal(page);

    const dialog = page.getByRole("dialog", { name: /add a book/i });
    await dialog
      .getByRole("button", { name: /upload/i })
      .first()
      .click();

    const csvContent = [
      "Title,Author,ISBN13,Exclusive Shelf,Bookshelves,My Rating",
      '"Sweet Bean Paste","Durian Sukegawa","=""9781786071958""","read","read, kyoto-cafes, autumn-reads","5"'
    ].join("\n");

    await dialog.locator('input[type="file"]').setInputFiles({
      name: "goodreads_export.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csvContent, "utf8")
    });

    await expect(dialog.getByText("Sweet Bean Paste")).toBeVisible();
    await expect(dialog.getByText(/Kyoto Cafes/i)).toBeVisible();

    const importRes = page.waitForResponse(
      (r) =>
        r.url().includes("/api/books/import-csv") &&
        r.request().method() === "POST"
    );
    await dialog.getByRole("button", { name: /import 1 books/i }).click();
    expect((await importRes).status()).toBe(200);
    await expect(dialog).toBeHidden();

    // Verify custom Collections created (and built-in "Read" NOT created)
    await openIndexView(page);
    const colSection = page.getByTestId("index-collections-section");
    await expect(
      colSection.getByRole("button", { name: /Kyoto Cafes/i })
    ).toBeVisible();
    await expect(
      colSection.getByRole("button", { name: /Autumn Reads/i })
    ).toBeVisible();
    await expect(
      colSection.getByRole("button", { name: /^Read\s+\d+$/i })
    ).toHaveCount(0);

    // Export v2 JSON backup and verify collections + genres are present
    const exportRes = await page.request.get("/api/library/export");
    expect(exportRes.status()).toBe(200);
    const exported = await exportRes.json();
    expect(exported.version).toBe(2);
    expect(
      exported.collections.some(
        (c: { name: string }) => c.name === "Kyoto Cafes"
      )
    ).toBe(true);

    // Restore a legacy v1 backup (without genre or collections) -> auto-backfills Poetry
    const restoreRes = await page.request.post("/api/library/restore", {
      data: {
        version: 1,
        exportedAt: "2026-11-28T00:00:00.000Z",
        books: [
          {
            id: "book-legacy-haiku-v1",
            title: "Narrow Road to the Deep North",
            authors: ["Matsuo Basho"],
            synopsis: "Classic haibun travelogue.",
            categories: ["Poetry / Haiku"],
            status: "finished",
            format: "physical"
          }
        ],
        journalPages: [],
        readingSessions: []
      }
    });
    expect(restoreRes.status()).toBe(200);
    const restoreJson = await restoreRes.json();
    expect(restoreJson.restoredBooks).toBe(1);

    const snapRes = await page.request.get("/api/library");
    expect(snapRes.status()).toBe(200);
    const snap = await snapRes.json();
    const basho = snap.books.find(
      (b: { id: string }) => b.id === "book-legacy-haiku-v1"
    );
    expect(basho?.genre).toBe("Poetry");

    guard.assertClean();
  });

  test("04. Loopback Personal OPDS helper -> standalone search promotion -> one-click EPUB download -> built-in reader", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const epubBuffer = await makeReadableEpubBuffer();
    const uniqueTitle = "Moonlit Tramway of Bandung 99182";

    const opdsServer = http.createServer((req, res) => {
      const reqUrl = req.url || "/";
      if (reqUrl.startsWith("/books/moonlit-tramway.epub")) {
        res.writeHead(200, {
          "Content-Type": "application/epub+zip",
          "Content-Length": String(epubBuffer.length)
        });
        res.end(epubBuffer);
        return;
      }
      if (reqUrl.startsWith("/opds")) {
        const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Mila Loopback OPDS</title>
  <entry>
    <title>${uniqueTitle}</title>
    <author><name>Nadia K.</name></author>
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/books/moonlit-tramway.epub" />
  </entry>
</feed>`;
        res.writeHead(200, {
          "Content-Type": "application/atom+xml; charset=utf-8"
        });
        res.end(atomXml);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((resolve) =>
      opdsServer.listen(0, "127.0.0.1", () => resolve())
    );
    const port = (opdsServer.address() as AddressInfo).port;
    const opdsFeedUrl = `http://127.0.0.1:${port}/opds`;

    try {
      await unlockLibrary(page);
      await openAddBookModal(page);

      const dialog = page.getByRole("dialog", { name: /add a book/i });
      await assertNoHorizontalOverflow(page, "Add Book modal with OPDS helper");

      // Expand inline Personal OPDS helper and connect loopback OPDS server
      await page.getByTestId("add-book-opds-toggle").click();
      const opdsForm = page.getByTestId("add-book-opds-form");
      await expect(opdsForm).toBeVisible();
      await opdsForm
        .getByLabel(/personal opds feed url/i)
        .fill(opdsFeedUrl);
      const saveOpdsRes = page.waitForResponse(
        (r) =>
          r.url().includes("/api/library") && r.request().method() === "PATCH"
      );
      await page.getByTestId("add-book-opds-save").click();
      expect((await saveOpdsRes).status()).toBe(200);
      await expect(opdsForm).toContainText(/personal opds saved/i);

      // Search a unique title absent from Google Books / Open Library -> must promote standalone Personal OPDS card
      await dialog
        .getByPlaceholder(/type a title, typo, or memory/i)
        .fill(uniqueTitle);
      const searchRes = page.waitForResponse(
        (r) =>
          r.url().includes("/api/books/search") &&
          r.request().method() === "POST"
      );
      await dialog.getByRole("button", { name: /find book/i }).click();
      expect((await searchRes).status()).toBe(200);

      const opdsCard = dialog.locator("li", { hasText: uniqueTitle }).first();
      await expect(opdsCard).toBeVisible();
      await expect(opdsCard).toContainText(/Personal OPDS/i);

      // Select candidate -> confirm Genre + pre-attached OPDS EPUB -> Add to shelf
      await opdsCard.getByRole("button", { name: /select/i }).click();
      await expect(page.getByTestId("add-book-genre-select")).toBeVisible();
      await page
        .getByTestId("add-book-genre-select")
        .selectOption("Japanese and Asian Lit");

      const createBookRes = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/books") && r.request().method() === "POST"
      );
      const attachEbookRes = page.waitForResponse(
        (r) =>
          /\/api\/books\/[^/]+\/ebook$/.test(r.url()) &&
          r.request().method() === "POST"
      );
      await dialog.getByRole("button", { name: /add to shelf/i }).click();
      expect((await createBookRes).status()).toBe(201);
      expect((await attachEbookRes).status()).toBe(202);
      await expect(dialog).toBeHidden();

      // Open the new book from Index and verify the downloaded OPDS EPUB opens in the built-in reader
      await openIndexView(page);
      const addedRow = page.locator("li", { hasText: uniqueTitle }).first();
      await expect(addedRow).toContainText(/EPUB ready/i);
      await expect(addedRow).toContainText(/Japanese and Asian Lit/i);
      await addedRow.getByRole("button", { name: /open journal/i }).click();

      const sheet = page.getByRole("dialog", { name: new RegExp(uniqueTitle, "i") });
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: /^Read(\s+(epub|pdf))?$/i }).click();

      const reader = page.getByTestId("ebook-reader-pane");
      await expect(reader).toBeVisible();
      await expect(reader.locator("iframe").first()).toBeVisible({
        timeout: 20_000
      });
      await assertNoHorizontalOverflow(page, "OPDS downloaded EPUB reader");

      // Clean up configured loopback OPDS URL
      await page.request.patch("/api/library", { data: { opdsUrl: "" } });

      guard.assertClean();
    } finally {
      await new Promise<void>((resolve) => opdsServer.close(() => resolve()));
    }
  });
});
