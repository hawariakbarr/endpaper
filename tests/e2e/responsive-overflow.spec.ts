import { expect, test, type Page } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertNoOverlap,
  assertWithinViewport,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

const LONG_SPACED_TITLE =
  "IELTS Writing 9.0 Proficiency Task 1. IELTS Academic + IELTS General Writing Task 1. Includes IELTS Writing Samples for Task 1 in IELTS Academic Training & IELTS Gen";
const UNBROKEN_TITLE =
  "Murakami_haruki_koniec_swiata_i_hardboiled_wonderland-TOM-2-STUDENT";
const LONG_AUTHORS = [
  "Rowling",
  "J. K.",
  "author",
  "Rowling",
  "J. K. Harry Potter and the philosopher's stone",
  "Rowling",
  "J. K. Harry Potter and the Chamber of Secrets",
  "Rowling",
  "J. K. Harry Potter and the prisoner of Azkaban"
];
const UNBROKEN_AUTHOR =
  "VeryLongUnbrokenAuthorTokenWithoutSpaces_ArchiveMetadataEntry_2026_Edition";
const LONG_UNBROKEN_URL_SYNOPSIS =
  "Detailed commentary and archival source notes: https://archive.example.org/collections/literature/verylongunbrokenpathwithoutanyspacesorshortbreaks/volume-two/manuscript-edition-2026.html";
const LONG_COLLECTION_NAME =
  "UltraLongCollectionNameWithoutAnySpaces_OverflowCheck_2026";
const LONG_EBOOK_LABEL =
  "LibGen_UltraLongUnbrokenReleaseFilenameWithoutAnySpaces_EPUB_v2026_Edition_14MB";

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 800 }
] as const;

async function clickResponsiveNavButton(page: Page, name: RegExp) {
  const vp = page.viewportSize()!;
  const containerTestId = vp.width < 768 ? "mobile-dock" : "app-topbar";
  await page.getByTestId(containerTestId).getByRole("button", { name }).click();
}

async function openIndexView(page: Page) {
  await clickResponsiveNavButton(page, /switch to catalog index view/i);
  await expect(page.getByTestId("index-collections-section")).toBeVisible();
}

async function openAddBookModal(page: Page) {
  await clickResponsiveNavButton(page, /add book/i);
  await expect(page.getByRole("dialog", { name: /add a book/i })).toBeVisible();
}

async function assertFitsHorizontally(
  page: Page,
  locator: ReturnType<Page["locator"]>,
  label: string
) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const vp = page.viewportSize();
  expect(box, `${label}: element has no bounding box`).not.toBeNull();
  expect(vp, `${label}: viewport missing`).not.toBeNull();
  if (!box || !vp) return;
  expect(box.x, `${label}: clipped on left (x=${box.x})`).toBeGreaterThanOrEqual(-1);
  expect(
    box.x + box.width,
    `${label}: clipped on right (right=${box.x + box.width}, vw=${vp.width})`
  ).toBeLessThanOrEqual(vp.width + 1);
}

async function assertElementHasNoHorizontalScroll(
  page: Page,
  selector: string,
  label: string
) {
  const metrics = await page.locator(selector).first().evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth
  }));
  expect(
    metrics.scrollWidth,
    `${label}: internal scrollWidth (${metrics.scrollWidth}) > clientWidth (${metrics.clientWidth})`
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

test.describe.serial("Responsive Text Overflow & Long Metadata Regression", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("01. Long spaced & unbroken titles/authors never overflow or collide at 375px, 768px, or 1280px", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // Seed long collection + 2 stress-test books through public API
    const colRes = await page.request.post("/api/collections", {
      data: { name: LONG_COLLECTION_NAME, color: "#4F6D7A" }
    });
    expect(colRes.status()).toBe(201);
    const colData = (await colRes.json()) as { collection: { id: string } };

    const bookARes = await page.request.post("/api/books", {
      data: {
        title: LONG_SPACED_TITLE,
        subtitle: LONG_UNBROKEN_URL_SYNOPSIS,
        authors: LONG_AUTHORS,
        synopsis: LONG_UNBROKEN_URL_SYNOPSIS,
        publishedYear: 2026,
        pageCount: 512,
        isbn: "9781234567890123456789",
        collectionIds: [colData.collection.id],
        status: "reading",
        format: "kindle"
      }
    });
    expect(bookARes.status()).toBe(201);

    const bookBRes = await page.request.post("/api/books", {
      data: {
        title: UNBROKEN_TITLE,
        authors: [UNBROKEN_AUTHOR],
        synopsis: LONG_UNBROKEN_URL_SYNOPSIS,
        collectionIds: [colData.collection.id],
        status: "want_to_read",
        format: "kindle"
      }
    });
    expect(bookBRes.status()).toBe(201);
    const bookB = ((await bookBRes.json()) as { book: { id: string } }).book;

    const annRes = await page.request.post(`/api/books/${bookB.id}/annotations`, {
      data: {
        format: "epub",
        color: "amber",
        text: `Highlighted passage containing ${LONG_UNBROKEN_URL_SYNOPSIS}`,
        note: `Margin note link: https://notes.example.org/verylongunbrokenpathwithoutspaces/annotation/check`,
        location:
          "Chapter_One_ExtremelyLongUnbrokenLocationHeaderWithoutAnySpacesAtAll",
        cfiRange: "epubcfi(/6/4!/4/2,/1:0,/1:24)"
      }
    });
    expect(annRes.status()).toBe(201);

    // Mock Search endpoint so AddBookModal Search cards & SELECT buttons are deterministic
    await page.route("**/api/books/search", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          candidates: [
            {
              id: "cand-long-spaced",
              title: LONG_SPACED_TITLE,
              authors: LONG_AUTHORS,
              synopsis: LONG_UNBROKEN_URL_SYNOPSIS,
              publishedYear: 2026,
              pageCount: 480,
              categories: ["Study"],
              ebookMatches: [
                {
                  format: "epub",
                  label: LONG_EBOOK_LABEL,
                  downloadUrl: "https://standardebooks.org/ebooks/test.epub",
                  source: "remote_url"
                }
              ]
            },
            {
              id: "cand-unbroken",
              title: UNBROKEN_TITLE,
              authors: [UNBROKEN_AUTHOR],
              synopsis: LONG_UNBROKEN_URL_SYNOPSIS,
              categories: ["Fiction"]
            }
          ]
        })
      });
    });

    await page.reload({ waitUntil: "load" });
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // 1. Check 3D Shelf caption geometry against arrows & footer for BOTH stress books
      const prevArrow = page.locator(".shelf-arrow-prev");
      const nextArrow = page.locator(".shelf-arrow-next");
      const captionBtn = page.getByTestId("shelf-caption-btn");
      const bottomBar =
        vp.width < 768
          ? page.getByTestId("mobile-dock")
          : page.locator(".footer-bar");

      const seenTargets = new Set<string>();
      let stepDir: 1 | -1 = 1;
      let prevTxt = "";
      for (let i = 0; i < 24 && seenTargets.size < 2; i++) {
        const txt = (await captionBtn.innerText().catch(() => "")) || "";
        const matched = txt.includes("IELTS Writing")
          ? "bookA"
          : txt.includes("Murakami_haruki")
            ? "bookB"
            : null;
        if (matched && !seenTargets.has(matched)) {
          seenTargets.add(matched);
          await assertNoHorizontalOverflow(page, `${vp.name} 3D Shelf (${matched})`);
          await assertWithinViewport(
            page,
            captionBtn,
            `${vp.name} shelf caption (${matched})`
          );
          await assertNoOverlap(
            prevArrow,
            captionBtn,
            `${vp.name} prev arrow vs caption (${matched})`
          );
          await assertNoOverlap(
            nextArrow,
            captionBtn,
            `${vp.name} next arrow vs caption (${matched})`
          );
          await assertNoOverlap(
            captionBtn,
            bottomBar,
            `${vp.name} shelf caption vs bottom bar (${matched})`
          );
          await assertElementHasNoHorizontalScroll(
            page,
            '[data-testid="shelf-caption-btn"]',
            `${vp.name} shelf caption inner width (${matched})`
          );
        }
        if (seenTargets.size < 2) {
          if (i > 0 && txt === prevTxt) {
            stepDir = stepDir === 1 ? -1 : 1;
          }
          prevTxt = txt;
          if (stepDir === 1) {
            await nextArrow.click();
          } else {
            await prevArrow.click();
          }
        }
      }
      expect(seenTargets.size, `${vp.name}: both stress books must appear on shelf`).toBe(2);

      // 2. Check Index Catalog View (cards + book rows + action buttons)
      await openIndexView(page);
      await assertNoHorizontalOverflow(page, `${vp.name} Index View`);
      await assertElementHasNoHorizontalScroll(
        page,
        `[data-testid="collection-card-${colData.collection.id}"]`,
        `${vp.name} long collection card`
      );

      const unbrokenRow = page
        .locator("li")
        .filter({ hasText: UNBROKEN_TITLE })
        .first();
      await expect(unbrokenRow).toBeVisible();
      await assertFitsHorizontally(page, unbrokenRow, `${vp.name} unbroken book row`);

      const openJournalBtn = unbrokenRow.getByRole("button", {
        name: "OPEN JOURNAL"
      });
      const titleBtn = unbrokenRow.getByRole("button", {
        name: UNBROKEN_TITLE,
        exact: true
      });
      await assertFitsHorizontally(
        page,
        openJournalBtn,
        `${vp.name} OPEN JOURNAL button`
      );
      await assertNoOverlap(
        titleBtn,
        openJournalBtn,
        `${vp.name} unbroken title vs OPEN JOURNAL`
      );

      // 3. Check BookDetailSheet (Journal quotes + Book & Progress Overview + Read + Notes)
      const bookARow = page
        .locator("li")
        .filter({ hasText: "IELTS Writing 9.0 Proficiency" })
        .first();
      await bookARow.getByRole("button", { name: "OPEN JOURNAL" }).click();
      const detailDialog = page.getByRole("dialog", { name: LONG_SPACED_TITLE });
      await expect(detailDialog).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} BookDetailSheet journal`);

      await detailDialog.getByRole("button", { name: "Book & Progress" }).click();
      await expect(page.getByTestId("book-overview-title")).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} BookDetailSheet overview`);
      await assertElementHasNoHorizontalScroll(
        page,
        '[data-testid="book-overview-title"]',
        `${vp.name} overview h1`
      );

      if (vp.width >= 768) {
        const headerTitle = page.locator("#book-detail-title");
        const tabSwitcher = page.getByTestId("book-detail-tabs");
        await assertNoOverlap(
          headerTitle,
          tabSwitcher,
          `${vp.name} sheet header title vs tabs`
        );
      }

      await detailDialog.getByRole("button", { name: /close book sheet/i }).click();
      await expect(detailDialog).toBeHidden();

      // Switch to unbroken zero-space Book B (Journal quote check on first viewport + Overview + Read + Notes)
      await openJournalBtn.click();
      const unbrokenDialog = page.getByRole("dialog", { name: UNBROKEN_TITLE });
      await expect(unbrokenDialog).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} unbroken journal`);

      if (vp.name === "mobile-375") {
        await unbrokenDialog.getByRole("button", { name: /add quote/i }).click();
        await unbrokenDialog
          .getByPlaceholder(/paste a favorite passage/i)
          .fill(LONG_UNBROKEN_URL_SYNOPSIS);
        await unbrokenDialog.getByRole("button", { name: /save quote/i }).click();
      }
      const cardBtn = unbrokenDialog.getByRole("button", { name: "CARD" }).first();
      await expect(cardBtn).toBeVisible();
      await assertFitsHorizontally(page, cardBtn, `${vp.name} journal quote CARD btn`);

      await unbrokenDialog.getByRole("button", { name: "Book & Progress" }).click();
      await expect(page.getByTestId("book-overview-title")).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} unbroken Overview`);
      await assertElementHasNoHorizontalScroll(
        page,
        '[data-testid="book-overview-title"]',
        `${vp.name} unbroken overview h1`
      );

      await unbrokenDialog.getByRole("button", { name: /^Read$/i }).click();
      await assertNoHorizontalOverflow(page, `${vp.name} Read empty state`);

      await unbrokenDialog.getByTestId("book-notes-tab-btn").click();
      await expect(page.getByTestId("book-notes-tab")).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} Notes tab`);
      await assertElementHasNoHorizontalScroll(
        page,
        '[data-testid="book-notes-tab"]',
        `${vp.name} BookNotesTab scrollWidth`
      );

      await unbrokenDialog.getByRole("button", { name: /close book sheet/i }).click();
      await expect(unbrokenDialog).toBeHidden();

      // Return to Shelf and check AddBookModal Search (candidates + SELECT overlap) & Manual Draft
      await clickResponsiveNavButton(page, /return to 3d bookshelf/i);
      await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

      await openAddBookModal(page);
      const addDialog = page.getByRole("dialog", { name: /add a book/i });
      const searchTabBtn = addDialog.getByRole("button", { name: /search/i }).first();
      if (await searchTabBtn.isVisible().catch(() => false)) {
        await searchTabBtn.click();
      }
      await addDialog.getByPlaceholder(/type a title, typo, or memory/i).fill("IELTS");
      await addDialog.getByRole("button", { name: /find book/i }).click();

      const candTitle = addDialog.getByRole("heading", { name: LONG_SPACED_TITLE });
      await expect(candTitle).toBeVisible();
      const firstSelectBtn = addDialog.getByRole("button", { name: "SELECT" }).first();
      await assertNoHorizontalOverflow(page, `${vp.name} AddBookModal search`);
      await assertNoOverlap(
        addDialog.locator("#add-book-heading"),
        searchTabBtn,
        `${vp.name} AddBookModal header vs mode tabs`
      );
      await assertNoOverlap(
        searchTabBtn,
        addDialog.getByPlaceholder(/type a title, typo, or memory/i),
        `${vp.name} AddBookModal mode tabs vs search input`
      );
      await assertNoOverlap(
        candTitle,
        firstSelectBtn,
        `${vp.name} AddBookModal candidate title vs SELECT`
      );

      const uploadTabBtn = addDialog.getByRole("button", { name: /upload file/i });
      await uploadTabBtn.click();
      await expect(addDialog.getByText(/BROWSE FILES/i)).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} AddBookModal upload after search`);
      await assertNoOverlap(
        addDialog.locator("#add-book-heading"),
        uploadTabBtn,
        `${vp.name} AddBookModal header vs upload tab`
      );
      await assertNoOverlap(
        uploadTabBtn,
        addDialog.getByRole("button", { name: /BROWSE FILES/i }),
        `${vp.name} AddBookModal upload tab vs dropzone`
      );

      await addDialog.getByRole("button", { name: /manual/i }).click();
      await addDialog.locator("input[required]").first().fill(UNBROKEN_TITLE);
      await assertNoHorizontalOverflow(page, `${vp.name} AddBookModal manual draft`);
      await addDialog.getByRole("button", { name: /close/i }).click();
      await expect(addDialog).toBeHidden();
    }

    // Check secondary modals on desktop (QuickJumpModal + ReadingLogModal + AccountModal)
    await page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /quick search/i })
      .click();
    const qjInput = page.getByTestId("quick-jump-input");
    await expect(qjInput).toBeVisible();
    await qjInput.fill("IELTS");
    await assertNoHorizontalOverflow(page, "QuickJumpModal matching long title");
    await qjInput.fill(`${UNBROKEN_AUTHOR}_NOT_FOUND`);
    await assertNoHorizontalOverflow(page, "QuickJumpModal long unbroken query");
    await page.keyboard.press("Escape");

    await page.getByTestId("desktop-account-btn").click();
    await expect(page.getByRole("dialog", { name: /account/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, "AccountModal desktop");
    await page.keyboard.press("Escape");

    guard.assertClean();
  });
});
