import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertNoOverlap,
  assertWithinViewport,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeMultiPagePdfBuffer,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();
const VISUAL_DIR = path.join(process.cwd(), "test-results", "visual-audit");

test.describe.serial("Cross-Device UI/UX & Reader Verification", () => {
  test.beforeAll(() => {
    lifecycle.beforeAll();
    fs.mkdirSync(VISUAL_DIR, { recursive: true });
  });
  test.afterAll(() => lifecycle.afterAll());

  test("01. Viewport foundation, Passcode Gate, and unlock flow fit cleanly", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const viewportContent = await page
      .locator('meta[name="viewport"]')
      .getAttribute("content");
    expect(viewportContent).toContain("width=device-width");
    expect(viewportContent).toContain("viewport-fit=cover");
    expect(viewportContent).not.toContain("user-scalable=no");
    expect(viewportContent).not.toContain("maximum-scale=1");

    const identifierInput = page.locator("#auth-identifier");
    if (await identifierInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      await assertNoHorizontalOverflow(page, "Auth Gate");
      await assertWithinViewport(page, identifierInput, "Auth identifier input");
      const passwordInput = page.locator("#auth-password");
      await assertWithinViewport(page, passwordInput, "Auth password input");
      const signInBtn = page.getByRole("button", { name: /^sign in$/i });
      await assertWithinViewport(page, signInBtn, "Sign In button");
      await expect(page.getByText(/iPad reader/i)).toHaveCount(0);
    }

    await unlockLibrary(page);
    await assertNoHorizontalOverflow(page, "Unlocked 3D Shelf");

    guard.assertClean();
  });

  test("02. Phone dock, compact topbar, and 3D Bookshelf geometry never clip or overlap", async ({
    page
  }, testInfo) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const vp = page.viewportSize()!;
    const isPhone = vp.width < 768;

    const topbar = page.getByTestId("app-topbar");
    const tabsNav = page.locator(".tabs-nav");
    const caption = page.locator(".shelf-caption");
    const mobileDock = page.getByTestId("mobile-dock");
    const desktopFooter = page.getByTestId("desktop-footer");

    await expect(topbar).toBeVisible();
    await assertWithinViewport(page, topbar, "Topbar");
    await assertWithinViewport(page, tabsNav, "Shelf filter tabs");
    await assertWithinViewport(page, caption, "Active book caption");
    await assertNoOverlap(topbar, tabsNav, "Topbar vs shelf tabs");

    // Verify 3D active book cover actually renders face-forward (catches WebKit preserve-3d flattening)
    const activeCover = page.locator(
      '.book-3d[data-active="true"] .book-cover-face'
    );
    await expect(activeCover).toBeVisible();
    await expect
      .poll(async () => (await activeCover.boundingBox())?.width ?? 0, {
        timeout: 5000
      })
      .toBeGreaterThan(75);

    if (isPhone) {
      await expect(mobileDock).toBeVisible();
      await expect(desktopFooter).toBeHidden();
      await assertWithinViewport(page, mobileDock, "Mobile bottom dock");
      await assertNoOverlap(caption, mobileDock, "Book caption vs mobile dock");

      // Verify every phone dock button meets >=44px tap target height
      const dockButtons = mobileDock.locator("button");
      const btnCount = await dockButtons.count();
      expect(btnCount).toBe(5);
      for (let i = 0; i < btnCount; i++) {
        const btn = dockButtons.nth(i);
        const box = await btn.boundingBox();
        expect(box, `Mobile dock button #${i}`).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        await assertWithinViewport(page, btn, `Mobile dock button #${i}`);
      }

      // Verify open-ring stays inside narrow phone viewport
      const openRing = page.locator(".open-ring");
      await expect(openRing).toBeVisible();
      await assertWithinViewport(page, openRing, "Phone open ring");

      // Open Mila's personal Journal directly from phone dock
      await mobileDock
        .getByRole("button", { name: /open mila's journal/i })
        .click();
      await expect(page.getByTestId("hybrid-journal-sheet")).toBeVisible();
      await assertNoHorizontalOverflow(page, "Phone personal journal");
      await page.getByRole("button", { name: "Close book sheet" }).click();
      await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

      // Verify short mobile viewport (simulating expanded Samsung Internet URL bar)
      await page.setViewportSize({ width: vp.width, height: 640 });
      await page.waitForTimeout(150);
      await assertNoHorizontalOverflow(page, "Short phone 3D shelf");
      await assertNoOverlap(topbar, tabsNav, "Short phone topbar vs tabs");
      await assertNoOverlap(caption, mobileDock, "Short phone caption vs dock");

      // Verify phone landscape (780x360) keeps topbar separated from shelf filter tabs
      await page.setViewportSize({ width: 780, height: 360 });
      await page.waitForTimeout(150);
      await assertNoHorizontalOverflow(page, "Landscape phone 3D shelf");
      await assertNoOverlap(topbar, tabsNav, "Landscape phone topbar vs tabs");

      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
    } else {
      await expect(mobileDock).toBeHidden();
      await expect(desktopFooter).toBeVisible();
      await assertNoOverlap(
        caption,
        desktopFooter,
        "Book caption vs desktop footer"
      );
    }

    await page.screenshot({
      path: path.join(VISUAL_DIR, `${testInfo.project.name}-shelf-paper.png`)
    });

    guard.assertClean();
  });

  test("03-04. PDF Fit-to-Width, 250% zoom/pan, pinch-to-zoom, collapsible mobile bar, and EPUB work cleanly", async ({
    page
  }, testInfo) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const vp = page.viewportSize()!;
    const isPhone = vp.width < 768;

    // Open Catalog Index via visible nav (phone dock on phones, topbar on tablet/desktop)
    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await assertNoHorizontalOverflow(page, "Catalog Index");

    await page
      .getByRole("button", { name: "Before the Coffee Gets Cold", exact: true })
      .click();

    const header = page.getByTestId("book-detail-header");
    await expect(header).toBeVisible();
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    if (isPhone) {
      expect(
        headerBox!.height,
        `Mobile Book Detail header should stay compact (<=68px), got ${headerBox!.height}`
      ).toBeLessThanOrEqual(68);
    }

    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    await expect(page.getByText(/iPad reader/i)).toHaveCount(0);
    await expect(page.getByText(/iPad Safari/i)).toHaveCount(0);

    // Upload 3-page US Letter PDF
    const pdfBytes = await makeMultiPagePdfBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "cross-device-zoom.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });

    const pdfCanvas = page.getByTestId("pdf-canvas");
    const scroller = page.getByTestId("pdf-scroll-container");
    await expect(pdfCanvas).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Page 1 \/ 3\b/i)).toBeVisible({
      timeout: 20_000
    });
    await expect(pdfCanvas).toHaveAttribute("data-zoom-multiplier", "1.00");

    // Verify Auto Fit-to-Width fits inside viewport cleanly with zero document overflow
    await assertNoHorizontalOverflow(page, "PDF Reader initial Fit-to-Width");
    const fitBox = await pdfCanvas.boundingBox();
    expect(fitBox).not.toBeNull();
    expect(fitBox!.width).toBeGreaterThan(200);
    expect(fitBox!.width).toBeLessThanOrEqual(vp.width + 1);

    if (isPhone) {
      const toolbarBox = await page.getByTestId("reader-toolbar").boundingBox();
      expect(toolbarBox).not.toBeNull();
      expect(
        toolbarBox!.height,
        `Compact phone reader toolbar should stay single-row (<=64px), got ${toolbarBox!.height}`
      ).toBeLessThanOrEqual(64);

      // Verify collapsible Reader Settings popover on phones
      await page.getByTestId("reader-settings-toggle").click();
      const settingsPanel = page.getByTestId("reader-settings-panel");
      await expect(settingsPanel).toBeVisible();
      await assertWithinViewport(page, settingsPanel, "Reader settings popover");
      await settingsPanel.getByRole("button", { name: "Sepia" }).click();
      await page.getByTestId("reader-settings-toggle").click();
      await expect(settingsPanel).toBeHidden();
    }

    // Click Zoom In (+) twice (100% -> 125% -> 150%) and prove canvas genuinely grows!
    const zoomInBtn = page.getByRole("button", { name: "Zoom in PDF" });
    await zoomInBtn.click();
    await zoomInBtn.click();
    await expect(pdfCanvas).toHaveAttribute("data-zoom-multiplier", "1.50");

    await expect
      .poll(async () => (await pdfCanvas.boundingBox())?.width ?? 0, {
        timeout: 10_000
      })
      .toBeGreaterThan(fitBox!.width * 1.35);

    const zoomedBox = await pdfCanvas.boundingBox();
    expect(zoomedBox!.width).toBeGreaterThan(fitBox!.width * 1.35);

    // Document itself must never overflow; scroll stays isolated inside pdf-scroll-container
    await assertNoHorizontalOverflow(page, "PDF Reader zoomed 150%");

    // Verify both left and right edges are cleanly pannable without left-edge flex clipping
    const panMetrics = await scroller.evaluate((el) => {
      const canvas = el.querySelector(
        '[data-testid="pdf-canvas"]'
      ) as HTMLElement;
      el.scrollLeft = 0;
      const scrollerRect = el.getBoundingClientRect();
      const leftEdgeAtZero = canvas.getBoundingClientRect().left;
      const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = maxScrollLeft;
      const rightEdgeAtMax = canvas.getBoundingClientRect().right;
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        maxScrollLeft,
        scrollerLeft: scrollerRect.left,
        scrollerRight: scrollerRect.right,
        leftEdgeAtZero,
        rightEdgeAtMax
      };
    });

    if (zoomedBox!.width > vp.width - 20) {
      expect(panMetrics.scrollWidth).toBeGreaterThan(panMetrics.clientWidth);
      expect(panMetrics.maxScrollLeft).toBeGreaterThan(10);
      expect(
        panMetrics.leftEdgeAtZero,
        "Zoomed PDF left margin must not be clipped into negative scroll"
      ).toBeGreaterThanOrEqual(panMetrics.scrollerLeft - 2);
      expect(
        panMetrics.rightEdgeAtMax,
        "Zoomed PDF right margin must be reachable at max scrollLeft"
      ).toBeLessThanOrEqual(panMetrics.scrollerRight + 2);
    }

    // Two-finger pinch-out gesture increases zoom further without flipping page
    if (isPhone || vp.width === 768) {
      await scroller.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const makeTouch = (id: number, x: number, y: number): Touch => {
          if (typeof Touch === "function") {
            try {
              return new Touch({
                identifier: id,
                target: el,
                clientX: x,
                clientY: y,
                pageX: x,
                pageY: y
              });
            } catch {
              // WebKit exposes Touch as a non-constructable interface
            }
          }
          return {
            identifier: id,
            target: el,
            clientX: x,
            clientY: y
          } as unknown as Touch;
        };

        const startTouches = [
          makeTouch(1, cx - 40, cy),
          makeTouch(2, cx + 40, cy)
        ];
        const moveTouches = [
          makeTouch(1, cx - 64, cy),
          makeTouch(2, cx + 64, cy)
        ];

        const dispatch = (
          type: string,
          touches: Touch[],
          changedTouches: Touch[]
        ) => {
          try {
            const ev = new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches,
              targetTouches: touches,
              changedTouches
            });
            el.dispatchEvent(ev);
          } catch {
            const ev = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(ev, "touches", { value: touches });
            Object.defineProperty(ev, "targetTouches", { value: touches });
            Object.defineProperty(ev, "changedTouches", {
              value: changedTouches
            });
            el.dispatchEvent(ev);
          }
        };

        dispatch("touchstart", startTouches, startTouches);
        dispatch("touchmove", moveTouches, moveTouches);
        dispatch("touchend", [], moveTouches);
      });

      await expect
        .poll(
          async () =>
            Number(
              (await pdfCanvas.getAttribute("data-zoom-multiplier")) || "0"
            ),
          { timeout: 10_000 }
        )
        .toBeGreaterThan(1.75);
      await expect(page.getByText(/Page 1 \/ 3\b/i)).toBeVisible();
    }

    await page.screenshot({
      path: path.join(VISUAL_DIR, `${testInfo.project.name}-reader-pdf.png`)
    });

    // Verify PDF canvas actually painted non-blank dark ink pixels (catches WebKit GPU blank canvas)
    const inkPixelCount = await pdfCanvas.evaluate((c) => {
      const canvas = c as HTMLCanvasElement;
      const ctx = canvas.getContext("2d");
      if (!ctx || canvas.width === 0 || canvas.height === 0) return 0;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] > 200 && data[i] < 120 && data[i + 1] < 120 && data[i + 2] < 120) {
          dark++;
        }
      }
      return dark;
    });
    expect(inkPixelCount, "Rendered PDF canvas must contain visible ink").toBeGreaterThan(20);

    // Reset zoom via one-tap Fit button, test zoom out (75%), then back to Fit and turn to Page 2
    await page
      .getByRole("button", { name: "Reset PDF zoom to fit width" })
      .click();
    await expect(pdfCanvas).toHaveAttribute("data-zoom-multiplier", "1.00");
    await expect
      .poll(async () => (await pdfCanvas.boundingBox())?.width ?? 9999, {
        timeout: 10_000
      })
      .toBeLessThanOrEqual(vp.width + 1);

    await page.getByRole("button", { name: "Zoom out PDF" }).click();
    await expect(pdfCanvas).toHaveAttribute("data-zoom-multiplier", "0.75");
    await page
      .getByRole("button", { name: "Reset PDF zoom to fit width" })
      .click();
    await expect(pdfCanvas).toHaveAttribute("data-zoom-multiplier", "1.00");

    // Verify Focus Mode hides sheet header cleanly on mobile and restores it on exit
    if (isPhone) {
      await page.getByRole("button", { name: "Enter focus reading mode" }).click();
      await expect(header).toBeHidden();
      await page.getByRole("button", { name: "Exit focus reading mode" }).click();
      await expect(header).toBeVisible();
    }

    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Page 2 \/ 3\b/i)).toBeVisible();

    // Verify Split-View Journal on iPad Landscape & Desktop
    if (vp.width >= 1024) {
      await page
        .getByRole("button", { name: "Toggle split view with journal" })
        .click();
      await expect(page.getByTestId("split-journal-pane")).toBeVisible();
      await page.getByRole("button", { name: "Hide Journal" }).click();
    }

    // Replace with real 2-chapter EPUB and verify EPUB reading + font scaling + Chapters drawer
    const epubBytes = await makeReadableEpubBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "cross-device-quiet.epub",
        mimeType: "application/epub+zip",
        buffer: epubBytes
      });

    await expect(page.getByTestId("epub-viewport")).toBeVisible({
      timeout: 20_000
    });
    await expect(
      page.getByTestId("epub-viewport").locator("iframe").first()
    ).toBeVisible({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page, "EPUB Reader");

    await page.getByRole("button", { name: "Increase font size" }).click();
    await expect(page.getByText("120%")).toBeVisible();

    const chaptersBtn = page.getByRole("button", {
      name: "Toggle table of contents"
    });
    if (await chaptersBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await chaptersBtn.click();
      const drawer = page.locator("aside").filter({ hasText: "Chapters" });
      await expect(drawer).toBeVisible();
      await assertWithinViewport(page, drawer, "EPUB chapters drawer");
      await page.getByRole("button", { name: "Close chapters" }).click();
    }

    await page.getByRole("button", { name: "Close book sheet" }).click();
    guard.assertClean();
  });

  test("05. Book Journal progress bar and Hybrid Notebook touch ergonomics fit cleanly", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    await page
      .getByRole("button", { name: "Switch to catalog index view" })
      .click();
    await page
      .getByRole("button", { name: "Before the Coffee Gets Cold", exact: true })
      .click();

    await expect(page.getByTestId("book-read-tab-btn")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.getByTestId("book-journal-tab-btn").click();
    await expect(page.getByTestId("hybrid-journal-sheet")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Book Journal view");

    // Switch to Pen to Text and verify comfortable touch targets & Palm Rejection scroll mode
    await page.getByRole("button", { name: "Pen to Text" }).click();
    const inkBtn = page.getByRole("button", { name: "Cobalt Ink" });
    const inkBox = await inkBtn.boundingBox();
    expect(inkBox).not.toBeNull();
    expect(inkBox!.width).toBeGreaterThanOrEqual(34);
    expect(inkBox!.height).toBeGreaterThanOrEqual(34);

    const penLayer = page.getByLabel("Freehand pen drawing layer");
    await expect(penLayer).toHaveClass(/touch-none/);
    await page.getByRole("button", { name: "Palm" }).click();
    await expect(penLayer).toHaveClass(/touch-pan-y/);

    // Add quote and verify Delete quote is visible without hover on touchscreens
    await page.getByRole("button", { name: /add quote/i }).click();
    await assertNoHorizontalOverflow(page, "Journal quote composer");
    await page
      .getByPlaceholder("Paste a favorite passage or Kindle line...")
      .fill("Touch-safe quote verification passage.");
    await page.getByRole("button", { name: /save quote/i }).click();

    const newQuoteRow = page
      .getByRole("listitem")
      .filter({ hasText: "Touch-safe quote verification passage." });
    const deleteQuoteBtn = newQuoteRow.getByRole("button", {
      name: "Delete quote"
    });
    await expect(deleteQuoteBtn).toBeVisible();
    await deleteQuoteBtn.click();
    await expect(
      page.getByText("Touch-safe quote verification passage.")
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Close book sheet" }).click();
    guard.assertClean();
  });

  test("06. All modals, Index Catalog, and Night Paper theme fit with zero overflow or overlap", async ({
    page
  }, testInfo) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const vp = page.viewportSize()!;
    const isPhone = vp.width < 768;

    // 1. Reading Wrap-Up (Story Deck + Overview)
    if (isPhone) {
      await page
        .getByTestId("mobile-dock")
        .getByRole("button", { name: /open reading wrap-up/i })
        .click();
    } else {
      await page.getByRole("button", { name: /open reading wrap-up/i }).click();
    }
    const wrapUpModal = page.getByTestId("wrap-up-modal");
    await expect(wrapUpModal).toBeVisible();
    await expect(wrapUpModal.getByTestId("wrap-up-slide-opening")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Reading Wrap-Up Story Opening");

    await wrapUpModal.getByTestId("wrap-up-next-slide").click();
    await expect(wrapUpModal.getByTestId("wrap-up-slide-persona")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Reading Wrap-Up Story Persona");

    await wrapUpModal.getByTestId("wrap-up-mode-overview").click();
    await expect(wrapUpModal.getByTestId("wrap-up-overview")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Reading Wrap-Up Overview");
    await expect(page.getByText(/iPad reader/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Close reading wrap-up" }).click();

    // 2. Catalog Intake (Add Book modal: Search, Upload, Manual)
    await page.getByRole("button", { name: "Add book" }).click();
    await assertNoHorizontalOverflow(page, "Add Book Search tab");
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /upload/i })
      .click();
    await assertNoHorizontalOverflow(page, "Add Book Upload tab");
    await expect(page.getByText(/iPad reader/i)).toHaveCount(0);
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /manual/i })
      .click();
    await assertNoHorizontalOverflow(page, "Add Book Manual form");
    await page.getByRole("button", { name: "Close add book dialog" }).click();

    // 3. Quick Jump search modal (mobile tappable Close button vs desktop Escape)
    await page
      .getByRole("button", { name: "Quick search library and journal notes" })
      .click();
    await assertNoHorizontalOverflow(page, "Quick Jump modal");
    const searchDialog = page.getByRole("dialog", {
      name: "Quick search library and journal notes"
    });
    if (vp.width < 640) {
      await page.getByRole("button", { name: "Close quick search" }).click();
    } else {
      await page.keyboard.press("Escape");
    }
    await expect(searchDialog).toBeHidden();

    // 4. Birthday Note modal (Close button must not overlap greeting heading)
    if (isPhone) {
      await page
        .getByTestId("mobile-dock")
        .getByRole("button", { name: /open birthday note/i })
        .click();
    } else {
      await page.getByRole("button", { name: /birthday note/i }).click();
    }
    await assertNoHorizontalOverflow(page, "Birthday Note modal");
    await assertNoOverlap(
      page.locator("#birthday-letter-heading"),
      page.getByRole("button", { name: "Close birthday letter" }),
      "Birthday heading vs Close button"
    );
    await page.getByRole("button", { name: "Close birthday letter" }).click();

    // 5. Night Paper visual check & revert back to Paper
    await page
      .getByRole("button", { name: "Switch to Night Paper theme" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
    await assertNoHorizontalOverflow(page, "Night Paper 3D shelf");
    await page.screenshot({
      path: path.join(VISUAL_DIR, `${testInfo.project.name}-shelf-night.png`)
    });
    await page
      .getByRole("button", { name: "Switch to Archival Paper theme" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");

    guard.assertClean();
  });
});
