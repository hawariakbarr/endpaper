import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  unlockLibrary
} from "./helpers";

const isIsolatedExternalServer = Boolean(process.env.VERIFY_BASE_URL);
const snapshotLifecycle = createDataSnapshotLifecycle();
const captureShotsDir = process.env.CAPTURE_SHELF_SHOTS || "";

async function stubAnalyticsProxy(page: Page) {
  await page.route("**/stats/count.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: ""
    })
  );
}

async function maybeCapture(page: Page, name: string) {
  if (!captureShotsDir) return;
  fs.mkdirSync(captureShotsDir, { recursive: true });
  await page.screenshot({ path: path.join(captureShotsDir, `${name}.png`) });
}

async function seedExtraBooks(page: Page, totalWanted: number): Promise<string> {
  const createdLastTitle = await page.evaluate(async (targetCount) => {
    const libRes = await fetch("/api/library");
    const lib = (await libRes.json()) as { books: Array<{ title: string }> };
    let lastTitle = lib.books[lib.books.length - 1]?.title || "";
    const missing = Math.max(0, targetCount - lib.books.length);
    for (let i = 1; i <= missing; i += 1) {
      const title = `Scroll Audit Volume ${String(i).padStart(2, "0")}`;
      const res = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          authors: [`Archival Author ${i}`],
          synopsis:
            "Seeded book to prove multi-tier scrolling across every Shelf Style.",
          publishedYear: 2010 + (i % 15),
          pageCount: 160 + ((i * 53) % 480),
          genre: i % 2 === 0 ? "Literary Fiction" : "Essays",
          status: i % 3 === 0 ? "finished" : "reading",
          format: "physical",
          progressMode: "pages",
          currentPage: 40,
          percentComplete: 25,
          source: "manual"
        })
      });
      if (!res.ok) {
        throw new Error(`Failed to seed book ${i}: HTTP ${res.status}`);
      }
      lastTitle = title;
    }
    return lastTitle;
  }, totalWanted);

  await page.reload({ waitUntil: "networkidle" });
  return createdLastTitle;
}

async function wheelScrollDown(page: Page, deltaY = 1200): Promise<number> {
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < 4; i += 1) {
    await page.mouse.wheel(0, deltaY / 4);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(150);
  return page.evaluate(() => window.scrollY);
}

test.describe("Shelf Styles — scrolling, reachability, switching, and persistence", () => {
  test.beforeAll(() => {
    if (!isIsolatedExternalServer) snapshotLifecycle.beforeAll();
  });

  test.afterAll(() => {
    if (!isIsolatedExternalServer) snapshotLifecycle.afterAll();
  });

  test("desktop: every Shelf Style scrolls cleanly, opens bottom-most books, switches back to Carousel cleanly, and persists", async ({
    page
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chromium",
      "Desktop 1280x720 flow runs on desktop-chromium"
    );
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await stubAnalyticsProxy(page);
    const origin = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3015";
    const guards = attachRuntimeGuards(page, { originPrefix: origin });

    await unlockLibrary(
      page,
      process.env.VERIFY_PASSWORD || undefined,
      process.env.VERIFY_USERNAME || undefined
    );
    const lastBookTitle = await seedExtraBooks(page, 30);
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    // 1. BOOKCASE (24 books -> multi-tier vertical scroll + click last book)
    await page.getByTestId("shelf-style-bookcase").click();
    await expect(page.getByTestId("bookshelf-bookcase")).toBeVisible();
    await assertNoHorizontalOverflow(page, "bookcase desktop");

    const bookcaseFirst = await page
      .locator("[data-testid=bookshelf-bookcase] [data-shelf-book-id]")
      .first()
      .getAttribute("data-shelf-book-id");
    expect(bookcaseFirst).toBe("milas-journal");

    const bookcaseRowOverflow = await page
      .locator(".bookcase-row")
      .first()
      .evaluate((el) => getComputedStyle(el).overflowY);
    expect(bookcaseRowOverflow).toBe("visible");

    // Verify zero Bookcase books overlap past the shelf board across critical widths
    for (const vw of [1440, 1280, 1110, 1024, 768]) {
      await page.setViewportSize({ width: vw, height: 720 });
      await page.waitForTimeout(120);
      const boardViolations = await page.evaluate(() => {
        const tiers = Array.from(document.querySelectorAll(".bookcase-tier"));
        const bad: string[] = [];
        let prevLedgeBottom = -Infinity;
        for (let t = 0; t < tiers.length; t += 1) {
          const ledge = tiers[t].querySelector(".arch-shelf-ledge");
          if (!ledge) continue;
          const lRect = ledge.getBoundingClientRect();
          const spines = Array.from(
            tiers[t].querySelectorAll(".bookcase-spine-btn")
          );
          for (let b = 0; b < spines.length; b += 1) {
            const r = spines[b].getBoundingClientRect();
            if (r.right > lRect.right + 0.5) {
              bad.push(
                `tier ${t} book ${b}: right=${r.right.toFixed(1)} > ledge.right=${lRect.right.toFixed(1)}`
              );
            }
            if (r.left < lRect.left - 0.5) {
              bad.push(
                `tier ${t} book ${b}: left=${r.left.toFixed(1)} < ledge.left=${lRect.left.toFixed(1)}`
              );
            }
            if (r.bottom > lRect.top + 0.5) {
              bad.push(
                `tier ${t} book ${b}: bottom=${r.bottom.toFixed(1)} > ledge.top=${lRect.top.toFixed(1)}`
              );
            }
            if (r.top < prevLedgeBottom - 0.5) {
              bad.push(
                `tier ${t} book ${b}: top=${r.top.toFixed(1)} < prevLedgeBottom=${prevLedgeBottom.toFixed(1)}`
              );
            }
          }
          prevLedgeBottom = lRect.bottom;
        }
        return bad;
      });
      expect(
        boardViolations,
        `Bookcase at ${vw}px must keep every spine within its shelf board`
      ).toEqual([]);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(120);

    const bookcaseScrollY = await wheelScrollDown(page, 1400);
    expect(
      bookcaseScrollY,
      "Bookcase must vertically scroll down on mouse wheel"
    ).toBeGreaterThan(80);
    await maybeCapture(page, "desktop-bookcase-scrolled");

    const lastBookcaseBtn = page
      .locator("[data-testid=bookshelf-bookcase] [data-shelf-book-id]")
      .last();
    await lastBookcaseBtn.scrollIntoViewIfNeeded();
    await lastBookcaseBtn.click();
    await expect(page.getByTestId("book-detail-header")).toContainText(
      lastBookTitle
    );
    await expect(page.getByTestId("book-read-tab-btn")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-detail-header")).toBeHidden();

    // 2. BOOKSHOP LEDGE (24 books -> 5 tiers -> scroll down + click last book)
    await page.getByTestId("shelf-style-ledge").click();
    await expect(page.getByTestId("bookshelf-ledge")).toBeVisible();
    await assertNoHorizontalOverflow(page, "ledge desktop");
    await maybeCapture(page, "desktop-ledge-top");

    const ledgeScrollY = await wheelScrollDown(page, 1600);
    expect(
      ledgeScrollY,
      "Bookshop Ledge must vertically scroll down on mouse wheel"
    ).toBeGreaterThan(200);

    // Ensure BookCoverGraphic internal z-20/z-30 layers stay isolated below the top scrim/topbar
    const ledgeStacking = await page.evaluate(() => {
      const cover = document.querySelector(".ledge-book-cover > .cloth-texture");
      const content = document.querySelector(".shelf-gallery-stage > .relative");
      const scrim = document.querySelector(".shelf-gallery-scrim");
      return {
        coverIsolation: cover ? getComputedStyle(cover).isolation : "",
        contentZ: content ? Number(getComputedStyle(content).zIndex) : 0,
        scrimZ: scrim ? Number(getComputedStyle(scrim).zIndex) : 0
      };
    });
    expect(ledgeStacking.coverIsolation).toBe("isolate");
    expect(ledgeStacking.scrimZ).toBeGreaterThan(ledgeStacking.contentZ);
    await maybeCapture(page, "desktop-ledge-scrolled");

    const lastLedgeBtn = page
      .locator("[data-testid=bookshelf-ledge] [data-shelf-book-id]")
      .last();
    await lastLedgeBtn.scrollIntoViewIfNeeded();
    await lastLedgeBtn.click();
    await expect(page.getByTestId("book-detail-header")).toContainText(
      lastBookTitle
    );
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-detail-header")).toBeHidden();

    // 3. READING STACKS (24 books -> 5 stacks -> scroll down + click last book + QuickJump)
    await page.getByTestId("shelf-style-stacks").click();
    await expect(page.getByTestId("bookshelf-stacks")).toBeVisible();
    await assertNoHorizontalOverflow(page, "stacks desktop");
    await maybeCapture(page, "desktop-stacks-top");

    const stacksScrollY = await wheelScrollDown(page, 1400);
    expect(
      stacksScrollY,
      "Reading Stacks must vertically scroll down on mouse wheel"
    ).toBeGreaterThan(100);
    await maybeCapture(page, "desktop-stacks-scrolled");

    const lastStackBtn = page
      .locator("[data-testid=bookshelf-stacks] [data-shelf-book-id]")
      .last();
    await lastStackBtn.scrollIntoViewIfNeeded();
    await lastStackBtn.click();
    await expect(page.getByTestId("book-detail-header")).toContainText(
      lastBookTitle
    );
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-detail-header")).toBeHidden();

    // QuickJump SHELF preserves Reading Stacks and highlights target
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("quick-jump-input")).toBeVisible();
    await page.getByTestId("quick-jump-input").fill(lastBookTitle);
    await page
      .locator(
        '[aria-label="Quick search library and journal notes"] button:has-text("SHELF")'
      )
      .first()
      .click();
    await expect(page.getByTestId("bookshelf-stacks")).toBeVisible();
    await expect(page.locator(".shelf-jump-pulse").first()).toBeVisible();

    // Reload persistence
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("bookshelf-stacks")).toBeVisible();

    // 4. SWITCH BACK TO CAROUSEL FROM SCROLLED GALLERY -> resets scrollY to 0 & arrow/open works
    await wheelScrollDown(page, 900);
    await page.getByTestId("shelf-style-carousel").click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();
    const carouselScrollY = await page.evaluate(() => window.scrollY);
    expect(carouselScrollY).toBe(0);

    const beforeTitle = await page.getByTestId("shelf-caption-btn").innerText();
    await page.getByRole("button", { name: "Next book" }).click();
    await page.waitForTimeout(350);
    const afterTitle = await page.getByTestId("shelf-caption-btn").innerText();
    expect(afterTitle).not.toBe(beforeTitle);
    await page.getByTestId("shelf-caption-btn").click();
    await expect(page.getByTestId("book-detail-header")).toBeVisible();
    await page.keyboard.press("Escape");

    // 5. CONTINUE READING PILL -> 1 click opens Read tab directly
    const continuePill = page.getByTestId("continue-reading-pill");
    await expect(continuePill).toBeVisible();
    await page.getByTestId("continue-reading-btn").click();
    await expect(page.getByTestId("book-detail-header")).toBeVisible();
    await expect(page.getByTestId("book-read-tab-btn")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-detail-header")).toBeHidden();

    // 6. AUTO-CATEGORIZE FACETS (Authors & Details tabs) + Auto-Categorize Rules modal
    await page.getByTestId("shelf-switcher-trigger").click();
    await expect(page.getByTestId("shelf-switcher-popover")).toBeVisible();
    await page.getByTestId("shelf-switcher-tab-authors").click();
    await expect(
      page.getByTestId("shelf-switcher-popover").getByText("Archival Author 1").first()
    ).toBeVisible();
    await page.getByTestId("shelf-switcher-tab-details").click();
    await expect(
      page.getByTestId("shelf-switcher-popover").getByText("Physical").first()
    ).toBeVisible();
    await page.getByTestId("shelf-auto-categorize-btn").click();
    await expect(page.getByTestId("auto-categorize-modal")).toBeVisible();
    await page.getByTestId("auto-cat-mode-rules").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("auto-categorize-modal")).toBeHidden();

    // 7. COMMONPLACE BOOK, MARKDOWN EXPORT & READ NEXT (via Ctrl+K, zero topbar clutter)
    await page.keyboard.press("Control+k");
    await expect(page.getByTestId("quick-jump-commonplace-btn")).toBeVisible();
    await page.getByTestId("quick-jump-commonplace-btn").click();
    const cpModal = page.getByTestId("commonplace-modal");
    await expect(cpModal).toBeVisible();
    const [mdDownload] = await Promise.all([
      page.waitForEvent("download"),
      cpModal.getByTestId("commonplace-export-md").click()
    ]);
    expect(mdDownload.suggestedFilename()).toMatch(/\.md$/);
    await cpModal.getByTestId("commonplace-tab-next").click();
    await expect(
      cpModal.getByTestId("read-next-results").or(cpModal.getByText(/No Want to Read/i))
    ).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await expect(cpModal).toBeHidden();

    guards.assertClean();
  });

  test("mobile 375px: every Shelf Style switches via popover, scrolls cleanly, and opens bottom-most book", async ({
    page
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await stubAnalyticsProxy(page);
    const origin = process.env.VERIFY_BASE_URL || "http://127.0.0.1:3015";
    const guards = attachRuntimeGuards(page, { originPrefix: origin });

    await unlockLibrary(
      page,
      process.env.VERIFY_PASSWORD || undefined,
      process.env.VERIFY_USERNAME || undefined
    );
    const lastBookTitle = await seedExtraBooks(page, 30);

    for (const style of ["bookcase", "ledge", "stacks"] as const) {
      await page.getByTestId("shelf-style-trigger").click();
      await page.getByTestId(`shelf-style-option-${style}`).click();
      await expect(page.getByTestId(`bookshelf-${style}`)).toBeVisible();
      await assertNoHorizontalOverflow(page, `${style} mobile 375px`);

      if (style === "bookcase") {
        const mobileViolations = await page.evaluate(() => {
          const tiers = Array.from(document.querySelectorAll(".bookcase-tier"));
          const bad: string[] = [];
          for (let t = 0; t < tiers.length; t += 1) {
            const ledge = tiers[t].querySelector(".arch-shelf-ledge");
            if (!ledge) continue;
            const lRect = ledge.getBoundingClientRect();
            const spines = Array.from(
              tiers[t].querySelectorAll(".bookcase-spine-btn")
            );
            for (let b = 0; b < spines.length; b += 1) {
              const r = spines[b].getBoundingClientRect();
              if (r.right > lRect.right + 0.5 || r.left < lRect.left - 0.5 || r.bottom > lRect.top + 0.5) {
                bad.push(`tier ${t} book ${b}: [${r.left.toFixed(1)},${r.right.toFixed(1)},b=${r.bottom.toFixed(1)}] vs ledge [${lRect.left.toFixed(1)},${lRect.right.toFixed(1)},t=${lRect.top.toFixed(1)}]`);
              }
            }
          }
          return bad;
        });
        expect(mobileViolations).toEqual([]);
      }

      const mobileScroll = await wheelScrollDown(page, 1200);
      expect(
        mobileScroll,
        `${style} on 375px mobile must scroll down`
      ).toBeGreaterThan(150);
      await maybeCapture(page, `mobile-${style}-scrolled`);

      const lastBtn = page
        .locator(`[data-testid=bookshelf-${style}] [data-shelf-book-id]`)
        .last();
      await lastBtn.scrollIntoViewIfNeeded();
      await lastBtn.click();
      await expect(page.getByTestId("book-detail-header")).toContainText(
        lastBookTitle
      );
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("book-detail-header")).toBeHidden();
    }

    // Switch back to Carousel resets scroll to 0
    await page.getByTestId("shelf-style-trigger").click();
    await page.getByTestId("shelf-style-option-carousel").click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();
    const carouselScrollY = await page.evaluate(() => window.scrollY);
    expect(carouselScrollY).toBe(0);

    guards.assertClean();
  });
});
