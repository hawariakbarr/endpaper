import { expect, test } from "@playwright/test";
import {
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeMultiPagePdfBuffer,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

test.describe.serial("Samsung S23 & Responsive Reader Toolbar Non-Overlap", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("reader-toolbar, book-detail-header, and bottom-bar never overlap or clip across S23 portrait, zoomed, landscape, tablet, and split-view", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await page.setViewportSize({ width: 360, height: 780 });
    await unlockLibrary(page);

    const createRes = await page.request.post("/api/books", {
      data: {
        title: "The Hunger Games",
        authors: ["Suzanne Collins"],
        status: "reading"
      }
    });
    expect(createRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page.getByRole("button", { name: "The Hunger Games", exact: true }).click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    const pdfBytes = await makeMultiPagePdfBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "the-hunger-games.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });
    await expect(page.getByTestId("pdf-canvas")).toBeVisible({ timeout: 20000 });

    async function assertNoBarOverlaps(contextLabel: string) {
      const violations = await page.evaluate(() => {
        const vw = window.innerWidth;
        const problems: string[] = [];

        for (const sel of [
          '[data-testid="book-detail-header"]',
          '[data-testid="reader-toolbar"]',
          '[data-testid="reader-bottom-bar"]'
        ]) {
          const root = document.querySelector(sel);
          if (!root) continue;
          const rootRect = root.getBoundingClientRect();
          if (rootRect.width === 0 || rootRect.height === 0) continue;

          const controls = Array.from(
            root.querySelectorAll("button, span.rounded-full")
          ).filter((el) => {
            const style = window.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") {
              return false;
            }
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return false;
            if (el.tagName === "SPAN" && el.closest("button")) return false;
            return true;
          });

          const boxes = controls.map((el) => {
            const r = el.getBoundingClientRect();
            const name = (el.getAttribute("aria-label") || el.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 28);
            return {
              name,
              x: r.x,
              y: r.y,
              right: r.right,
              bottom: r.bottom
            };
          });

          for (let i = 0; i < boxes.length; i++) {
            const a = boxes[i];
            if (a.x < -1 || a.right > vw + 1) {
              problems.push(
                `${sel} control "${a.name}" clipped [${a.x.toFixed(1)}..${a.right.toFixed(1)}] outside vw=${vw}`
              );
            }
            for (let j = i + 1; j < boxes.length; j++) {
              const b = boxes[j];
              const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
              const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
              if (ox > 0.5 && oy > 0.5) {
                problems.push(
                  `${sel} overlap ${ox.toFixed(1)}x${oy.toFixed(1)}px between "${a.name}" [${a.x.toFixed(1)}..${a.right.toFixed(1)}] and "${b.name}" [${b.x.toFixed(1)}..${b.right.toFixed(1)}]`
                );
              }
            }
          }
        }
        return problems;
      });

      expect(
        violations,
        `${contextLabel}: ${violations.join(" | ")}`
      ).toEqual([]);
    }

    const sizes: Array<[number, number, string]> = [
      [338, 732, "s23_zoom_338x732"],
      [360, 780, "s23_360x780"],
      [384, 832, "s23_384x832"],
      [412, 915, "s23_ultra_412x915"],
      [780, 360, "s23_landscape_780x360"],
      [844, 390, "landscape_844x390"],
      [980, 1800, "desktop_site_980x1800"],
      [1024, 768, "tablet_1024x768"]
    ];

    for (const [vw, vh, tag] of sizes) {
      await page.setViewportSize({ width: vw, height: vh });
      await page.waitForTimeout(100);
      await assertNoBarOverlaps(`${tag}_pdf_normal`);

      await page.getByRole("button", { name: "Zoom in PDF" }).click();
      await assertNoBarOverlaps(`${tag}_pdf_zoomed125`);

      await page.getByRole("button", { name: "Enter focus reading mode" }).click();
      await assertNoBarOverlaps(`${tag}_pdf_focus_zoomed`);
      await page.getByRole("button", { name: "Exit focus reading mode" }).click();

      await page.getByTestId("kindle-mode-toggle").click();
      await page.mouse.click(Math.round(vw / 2), Math.round(vh / 2));
      await expect(page.getByTestId("reader-toolbar")).toBeVisible();
      await assertNoBarOverlaps(`${tag}_pdf_kindle_woken`);

      await page.getByTestId("kindle-mode-toggle").click();
      await page.getByRole("button", { name: "Reset PDF zoom to fit width" }).click();
    }

    // Verify collapsible settings drawer on S23 360x780
    await page.setViewportSize({ width: 360, height: 780 });
    await page.getByTestId("reader-settings-toggle").click();
    await expect(page.getByTestId("reader-settings-panel")).toBeVisible();
    await assertNoBarOverlaps("s23_360x780_pdf_settings_open");
    await page.getByTestId("reader-settings-toggle").click();

    // Switch to EPUB and verify all viewports + Split-View 1280x800 (640px reader pane!)
    const epubBytes = await makeReadableEpubBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "yesteryear.epub",
        mimeType: "application/epub+zip",
        buffer: epubBytes
      });
    await expect(page.getByTestId("epub-viewport")).toBeVisible({ timeout: 20000 });

    for (const [vw, vh, tag] of sizes) {
      await page.setViewportSize({ width: vw, height: vh });
      await page.waitForTimeout(100);
      await assertNoBarOverlaps(`${tag}_epub_normal`);

      await page.getByRole("button", { name: "Enter focus reading mode" }).click();
      await assertNoBarOverlaps(`${tag}_epub_focus`);
      await page.getByRole("button", { name: "Exit focus reading mode" }).click();

      await page.getByTestId("kindle-mode-toggle").click();
      await page.mouse.click(Math.round(vw / 2), Math.round(vh / 2));
      await expect(page.getByTestId("reader-toolbar")).toBeVisible();
      await assertNoBarOverlaps(`${tag}_epub_kindle_woken`);
      await page.getByTestId("kindle-mode-toggle").click();
    }

    // Verify 1280x800 Split-View (where window is xl=1280px while reader pane is 640px wide!)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(100);
    await assertNoBarOverlaps("desktop_1280x800_epub_full");
    await page.getByRole("button", { name: "Toggle split view with journal" }).click();
    await expect(page.getByTestId("split-journal-pane")).toBeVisible();
    await assertNoBarOverlaps("desktop_1280x800_epub_split_640px_pane");

    guard.assertClean();
  });
});
