import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertWithinViewport,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeMultiPagePdfBuffer,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

test.describe.serial("Reader Multi-Color Highlights, Hide/Show Notes & Quote Coexistence", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("EPUB & PDF multi-color highlights, hidden/shown notes, global visibility toggle, Save Quote coexistence, and reload sync", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const createRes = await page.request.post("/api/books", {
      data: {
        title: "Annotated Quiet Reader",
        authors: ["Mila Tester"],
        status: "reading"
      }
    });
    expect(createRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Annotated Quiet Reader", exact: true })
      .click();

    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    // 1. Upload 2-chapter EPUB and wait for iframe
    const epubBytes = await makeReadableEpubBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "annotated-reader.epub",
        mimeType: "application/epub+zip",
        buffer: epubBytes
      });

    const epubViewport = page.getByTestId("epub-viewport");
    await expect(epubViewport.locator("iframe").first()).toBeVisible({
      timeout: 20_000
    });

    // Helper: select a sentence inside EPUB iframe, trigger selection, and return its screen center
    const selectInEpub = async (matchText: string) => {
      return await epubViewport
        .locator("iframe")
        .first()
        .evaluate((el, target) => {
          const iframe = el as HTMLIFrameElement;
          const doc = iframe.contentDocument!;
          const win = iframe.contentWindow!;
          const pList = Array.from(doc.querySelectorAll("p"));
          const node =
            pList.find((p) => (p.textContent || "").includes(target)) ||
            pList[0];
          const textNode = node.firstChild!;
          const full = textNode.textContent || "";
          const idx = Math.max(0, full.indexOf(target));
          const range = doc.createRange();
          range.setStart(textNode, idx);
          range.setEnd(textNode, Math.min(full.length, idx + target.length));
          const sel = win.getSelection()!;
          sel.removeAllRanges();
          sel.addRange(range);
          const r = range.getBoundingClientRect();
          const ifr = iframe.getBoundingClientRect();
          node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          return {
            x: Math.round(ifr.left + r.left + Math.min(r.width, 40) / 2),
            y: Math.round(ifr.top + r.top + r.height / 2)
          };
        }, matchText);
    };

    const getEpubSvgHighlightStats = async () => {
      return await epubViewport.evaluate((vp) => {
        const gs = Array.from(vp.querySelectorAll("svg g"));
        const populated = gs.filter((g) => g.querySelectorAll("rect").length > 0);
        const emptyOrphans = gs.filter((g) => g.querySelectorAll("rect").length === 0);
        const noted = populated.filter((g) =>
          g.classList.contains("endpaper-hl-noted")
        );
        return {
          totalG: gs.length,
          populatedG: populated.length,
          emptyOrphans: emptyOrphans.length,
          notedG: noted.length
        };
      });
    };

    // 2. Select text -> Unified Selection Action Card opens cleanly inside viewport with 5 colors, + Note, Save Quote
    await selectInEpub("Reading quietly on any phone");
    const actionCard = page.getByTestId("selection-action-card");
    await expect(actionCard).toBeVisible();
    await assertWithinViewport(page, actionCard, "Selection Action Card");
    await assertNoHorizontalOverflow(page, "Selection Action Card");

    await expect(actionCard.getByRole("button", { name: "Highlight Amber" })).toBeVisible();
    await expect(actionCard.getByRole("button", { name: "Highlight Sage" })).toBeVisible();
    await expect(actionCard.getByRole("button", { name: "Highlight Terracotta" })).toBeVisible();
    await expect(actionCard.getByRole("button", { name: "Highlight Cobalt" })).toBeVisible();
    await expect(actionCard.getByRole("button", { name: "Highlight Rose" })).toBeVisible();

    // Tap Sage -> highlight persists and card closes
    await actionCard.getByRole("button", { name: "Highlight Sage" }).click();
    await expect(actionCard).toBeHidden({ timeout: 5000 });
    await expect
      .poll(async () => (await getEpubSvgHighlightStats()).populatedG)
      .toBe(1);

    // 3. Select second passage -> + Note -> type note -> change color while editing (must NOT close textarea!) -> save hidden note
    const notedCenter = await selectInEpub("Warm archival paper");
    await expect(actionCard).toBeVisible();
    await actionCard.getByRole("button", { name: "+ Note" }).click();
    const noteInput = page.getByTestId("annotation-note-input");
    await expect(noteInput).toBeVisible();
    await noteInput.fill("Read this line again on Sunday");
    await actionCard.getByRole("button", { name: "Change color to Rose" }).click();
    await expect(noteInput).toBeVisible();
    await expect(noteInput).toHaveValue("Read this line again on Sunday");
    await actionCard.getByRole("button", { name: "Save Note" }).click();

    // Note is visible in inspector card AND both EPUB highlights (including noted highlight!) actually render with 0 orphan <g>s
    await expect(actionCard.getByText("Read this line again on Sunday")).toBeVisible();
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({ totalG: 2, populatedG: 2, emptyOrphans: 0, notedG: 1 });

    await actionCard.getByRole("button", { name: "Hide note" }).click();
    await expect(actionCard).toBeHidden();

    // Tapping directly on the noted highlight re-opens the inspector card and shows the hidden note
    await page.mouse.click(notedCenter.x, notedCenter.y);
    await expect(page.getByTestId("annotation-inspector-card")).toBeVisible();
    await expect(actionCard.getByText("Read this line again on Sunday")).toBeVisible();
    await actionCard.getByRole("button", { name: "Hide note" }).click();
    await expect(actionCard).toBeHidden();

    // 4. Open Reader Drawer -> Highlights (2) tab shows both items and lets us promote one to Quote + toggle global visibility
    await page.getByTestId("reader-drawer-toggle").click();
    const drawer = page.getByTestId("reader-drawer");
    await drawer.getByRole("button", { name: /Highlights \(2\)/i }).click();
    await expect(drawer.getByText(/Reading quietly on any phone/i)).toBeVisible();
    await expect(drawer.getByText("Read this line again on Sunday")).toBeVisible();

    // Hide note bodies inside drawer list, then show again
    await drawer.getByRole("button", { name: "Hide notes" }).click();
    await expect(drawer.getByText("Read this line again on Sunday")).toBeHidden();
    await drawer.getByRole("button", { name: "Show notes" }).click();
    await expect(drawer.getByText("Read this line again on Sunday")).toBeVisible();

    // Promote first highlight to Quotes and confirm Quotes (1) increments without removing highlight
    await drawer.getByRole("button", { name: "Quote", exact: true }).first().click();
    await expect(drawer.getByRole("button", { name: /Quotes \(1\)/i })).toBeVisible();

    // Global Show/Hide annotations toggle hides EPUB highlight SVG nodes and restores them cleanly
    await drawer.getByRole("button", { name: /Shown on page/i }).click();
    await expect(drawer.getByRole("button", { name: /Hidden on page/i })).toBeVisible();
    await expect
      .poll(async () => (await getEpubSvgHighlightStats()).populatedG)
      .toBe(0);
    await drawer.getByRole("button", { name: /Hidden on page/i }).click();
    await expect(drawer.getByRole("button", { name: /Shown on page/i })).toBeVisible();
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({ totalG: 2, populatedG: 2, emptyOrphans: 0, notedG: 1 });
    await page.getByRole("button", { name: "Close reader drawer" }).click();

    // 5. Full reload persistence check: EPUB highlights (2) including the noted highlight survive reload and render cleanly!
    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Annotated Quiet Reader", exact: true })
      .click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    await expect(page.getByTestId("epub-viewport").locator("iframe").first()).toBeVisible({
      timeout: 20_000
    });
    await expect
      .poll(async () => await getEpubSvgHighlightStats(), { timeout: 10_000 })
      .toEqual({ totalG: 2, populatedG: 2, emptyOrphans: 0, notedG: 1 });
    await page.getByTestId("reader-drawer-toggle").click();
    await expect(
      page.getByTestId("reader-drawer").getByRole("button", { name: /Highlights \(2\)/i })
    ).toBeVisible();
    await page.getByRole("button", { name: "Close reader drawer" }).click();

    // 6. Replace with PDF and verify direct TextLayer selection + normalized highlight rects + zoom sync!
    const pdfBytes = await makeMultiPagePdfBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "annotated-pdf.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });
    await expect(page.getByTestId("pdf-canvas")).toBeVisible({ timeout: 20_000 });
    const textLayer = page.getByTestId("pdf-text-layer");
    await expect(textLayer.locator("span").first()).toBeVisible({ timeout: 15_000 });

    await textLayer.evaluate((el) => {
      const spans = Array.from(el.querySelectorAll("span"));
      const targetSpan =
        spans.find((s) => (s.textContent || "").includes("Cross-Device")) ||
        spans[0];
      const textNode = targetSpan.firstChild!;
      const range = document.createRange();
      range.selectNodeContents(textNode);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      targetSpan.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });

    await expect(actionCard).toBeVisible();
    await actionCard.getByRole("button", { name: "Highlight Cobalt" }).click();
    await expect(page.getByTestId("pdf-highlight-rect").first()).toBeVisible();

    // Tap the rendered PDF highlight rect -> opens Annotation Inspector Card
    await page.getByTestId("pdf-highlight-rect").first().click();
    await expect(page.getByTestId("annotation-inspector-card")).toBeVisible();
    await page
      .getByTestId("annotation-inspector-card")
      .getByRole("button", { name: "Hide note" })
      .click();
    await expect(page.getByTestId("annotation-inspector-card")).toBeHidden();

    // Toggle global visibility in Kindle Aa menu -> hides PDF highlight rect, then restores it
    await page.getByTestId("kindle-mode-toggle").click();
    await page.getByTestId("kindle-aa-toggle").click();
    await page.getByTestId("kindle-aa-toggle-annotations").click();
    await expect(page.getByTestId("pdf-highlight-rect")).toHaveCount(0);
    await page.getByTestId("kindle-aa-toggle-annotations").click();
    await expect(page.getByTestId("pdf-highlight-rect").first()).toBeVisible();

    guard.assertClean();
  });
});
