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

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 800 }
] as const;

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
  ).toBeLessThanOrEqual(metrics.clientWidth + 2);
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
    const bookA = ((await bookARes.json()) as { book: { id: string } }).book;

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
        location: "Chapter_One_ExtremelyLongUnbrokenLocationHeaderWithoutAnySpacesAtAll",
        cfiRange: "epubcfi(/6/4!/4/2,/1:0,/1:24)"
      }
    });
    expect(annRes.status()).toBe(201);

    await page.reload({ waitUntil: "load" });
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // 1. Check 3D Shelf focused caption geometry against arrows
      const prevArrow = page.locator(".shelf-arrow-prev");
      const nextArrow = page.locator(".shelf-arrow-next");
      const captionBtn = page.getByTestId("shelf-caption-btn");

      // Step to one of our long-title books on shelf
      for (let i = 0; i < 6; i++) {
        const txt = (await captionBtn.innerText().catch(() => "")) || "";
        if (txt.includes("Murakami_haruki") || txt.includes("IELTS Writing")) {
          break;
        }
        await nextArrow.click();
      }

      await assertNoHorizontalOverflow(page, `${vp.name} 3D Shelf`);
      await assertWithinViewport(page, captionBtn, `${vp.name} shelf caption`);
      await assertNoOverlap(prevArrow, captionBtn, `${vp.name} prev arrow vs caption`);
      await assertNoOverlap(nextArrow, captionBtn, `${vp.name} next arrow vs caption`);
      await assertElementHasNoHorizontalScroll(
        page,
        '[data-testid="shelf-caption-btn"]',
        `${vp.name} shelf caption inner width`
      );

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

      // 3. Check BookDetailSheet (Journal + Book & Progress Overview + Read + Notes)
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
        const tabSwitcher = page
          .getByTestId("book-detail-header")
          .locator("div")
          .nth(2);
        await assertNoOverlap(
          headerTitle,
          tabSwitcher,
          `${vp.name} sheet header title vs tabs`
        );
      }

      // Check Read, Overview & Notes tabs with unbroken zero-space Book B
      await detailDialog.getByRole("button", { name: /close book sheet/i }).click();
      await expect(detailDialog).toBeHidden();

      await openJournalBtn.click();
      const unbrokenDialog = page.getByRole("dialog", { name: UNBROKEN_TITLE });
      await expect(unbrokenDialog).toBeVisible();
      await assertNoHorizontalOverflow(page, `${vp.name} unbroken journal`);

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

      // Return to Shelf before checking AddBookModal on next viewport
      if (vp.width < 768) {
        await page
          .getByTestId("mobile-dock")
          .getByRole("button", { name: /return to 3d bookshelf/i })
          .click();
      } else {
        await page
          .getByTestId("app-topbar")
          .getByRole("button", { name: /return to 3d bookshelf/i })
          .click();
      }
      await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

      // Spot-check AddBookModal Search & Manual Draft at each viewport
      await openAddBookModal(page);
      const addDialog = page.getByRole("dialog", { name: /add a book/i });
      await assertNoHorizontalOverflow(page, `${vp.name} AddBookModal`);
      await addDialog.getByRole("button", { name: /manual/i }).click();
      await addDialog.locator('input[required]').first().fill(UNBROKEN_TITLE);
      await assertNoHorizontalOverflow(page, `${vp.name} AddBookModal manual draft`);
      await addDialog.getByRole("button", { name: /close/i }).click();
      await expect(addDialog).toBeHidden();
    }

    // Touch QuickJumpModal once on desktop
    await page
      .getByTestId("app-topbar")
      .getByRole("button", { name: /quick search/i })
      .click();
    const qjInput = page.getByTestId("quick-jump-input");
    await expect(qjInput).toBeVisible();
    await qjInput.fill("IELTS");
    await assertNoHorizontalOverflow(page, "QuickJumpModal matching long title");
    await qjInput.fill(UNBROKEN_AUTHOR + "_NOT_FOUND");
    await assertNoHorizontalOverflow(page, "QuickJumpModal long unbroken query");
    await page.keyboard.press("Escape");

    // Ensure bookA ref didn't warn unused and verify book exists via cleanup check
    expect(bookA.id).toBeTruthy();
    guard.assertClean();
  });
});
