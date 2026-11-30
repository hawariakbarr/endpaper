import JSZip from "jszip";
import { expect, test } from "@playwright/test";
import {
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeMultiPagePdfBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

async function makeMultiColumnEpubBuffer(): Promise<Buffer> {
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
    <dc:identifier id="uid">urn:uuid:kindle-mode-epub-001</dc:identifier>
    <dc:title>Kindle Mode Multi-Column Test</dc:title>
    <dc:creator>Mila Test</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-11-30T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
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
      <ol><li><a href="ch1.xhtml">Chapter One</a></li></ol>
    </nav>
  </body>
</html>`
  );
  const paragraphs = Array.from({ length: 48 }, (_, i) => {
    return `<p>Paragraph ${i + 1}: Quiet evening light across warm paper pages keeps multi-column pagination deterministic across tablet and mobile screens. Every sentence adds steady vertical rhythm so Chapter One spans multiple horizontal columns.</p>`;
  }).join("\n");
  zip.file(
    "OEBPS/ch1.xhtml",
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One</h1>
    ${paragraphs}
    <p id="chapter-end-marker">FINAL-SENTENCE-OF-CHAPTER-ONE</p>
  </body>
</html>`
  );
  return Buffer.from(await zip.generateAsync({ type: "nodebuffer" }));
}

test.describe.serial("Kindle Mode Zero-Reflow & Tap-Zone Verification", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("EPUB & PDF Kindle mode: zero height jump, no 450ms auto-close, multi-column tap zones, live margins, Night chrome, and layered Escape", async ({
    page
  }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // Create a clean test book via API so test does not depend on seed titles
    const createRes = await page.request.post("/api/books", {
      data: {
        title: "Kindle Geometry Probe Book",
        authors: ["Test Author"],
        status: "reading"
      }
    });
    expect(createRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Kindle Geometry Probe Book", exact: true })
      .click();

    const sheetHeader = page.getByTestId("book-detail-header");
    await expect(sheetHeader).toBeVisible();

    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    // 1. Attach multi-column EPUB
    const epubBytes = await makeMultiColumnEpubBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "kindle-probe.epub",
        mimeType: "application/epub+zip",
        buffer: epubBytes
      });

    const epubViewport = page.getByTestId("epub-viewport");
    const readerSurface = page.getByTestId("reader-surface");
    await expect(epubViewport.locator("iframe").first()).toBeVisible({
      timeout: 20_000
    });

    // Enter Kindle distraction-free mode
    await page.getByTestId("kindle-mode-toggle").click();

    // Bug 3 verification: outer BookDetailSheet header hides automatically; surface fills 100% of 820x1180 viewport
    await expect(sheetHeader).toBeHidden();
    await expect(page.getByTestId("reader-toolbar")).toBeHidden();
    const surfaceIdleBox = await readerSurface.boundingBox();
    expect(surfaceIdleBox).not.toBeNull();
    expect(surfaceIdleBox!.y).toBe(0);
    expect(surfaceIdleBox!.height).toBe(1180);

    // Stamp current iframe node so we prove center-tap NEVER destroys/recreates the iframe
    await epubViewport
      .locator("iframe")
      .first()
      .evaluate((el) => {
        (el as HTMLElement & { __probeAlive?: boolean }).__probeAlive = true;
      });

    // Bug 2 verification: center tap wakes toolbar + bottom bar with ZERO px surface height jump and same iframe instance
    await page.mouse.click(410, 590);
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();
    await expect(page.getByTestId("reader-bottom-bar")).toBeVisible();
    await expect(page.getByTestId("kindle-aa-toggle")).toBeHidden();
    const surfaceWokenBox = await readerSurface.boundingBox();
    expect(surfaceWokenBox!.height).toBe(1180);
    expect(surfaceWokenBox!.y).toBe(0);
    await page.waitForTimeout(220);
    const iframeStillSame = await epubViewport
      .locator("iframe")
      .first()
      .evaluate(
        (el) => Boolean((el as HTMLElement & { __probeAlive?: boolean }).__probeAlive)
      );
    expect(iframeStillSame).toBe(true);

    // Bug 1 verification: turning page with showKindleUi open does NOT slam toolbar shut after 450ms bookmark sync
    await page.getByTestId("reader-bottom-bar").getByRole("button", { name: "Next page" }).click();
    await page.waitForTimeout(750);
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();

    // Center tap hides woken Kindle chrome cleanly (still 1180px)
    await page.mouse.click(410, 590);
    await expect(page.getByTestId("reader-toolbar")).toBeHidden();
    expect((await readerSurface.boundingBox())!.height).toBe(1180);

    // Bug 4 verification: multi-column scrollLeft coordinate mapping on page 2+
    const getScrollLeft = () =>
      epubViewport.evaluate((el) => {
        const scroller = el.querySelector(".epub-container") as HTMLElement | null;
        return scroller ? scroller.scrollLeft : 0;
      });
    const scrollOnPage2 = await getScrollLeft();
    expect(scrollOnPage2).toBeGreaterThan(100);

    // Right-edge tap (x = 760 > 78% of 820) advances to page 3
    await page.mouse.click(760, 590);
    await expect.poll(getScrollLeft, { timeout: 5000 }).toBeGreaterThan(scrollOnPage2);
    const scrollOnPage3 = await getScrollLeft();

    // Center tap on page 3 (where scrollLeft > 1000) MUST wake controls, NOT turn to page 4!
    await page.mouse.click(410, 590);
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();
    expect(await getScrollLeft()).toBe(scrollOnPage3);
    // Hide controls again
    await page.mouse.click(410, 590);
    await expect(page.getByTestId("reader-toolbar")).toBeHidden();

    // Left-edge tap on page 3 (x = 60 < 22% of 820) goes back to page 2!
    await page.mouse.click(60, 590);
    await expect.poll(getScrollLeft, { timeout: 5000 }).toBeLessThan(scrollOnPage3);

    // Bug 5 & 6 verification: Aa popover margins actually resize epub-viewport, Night theme updates chrome, and outside tap dismisses Aa
    await page.getByTestId("kindle-aa-toggle").click();
    const aaPanel = page.getByTestId("kindle-aa-panel");
    await expect(aaPanel).toBeVisible();

    await aaPanel.getByRole("button", { name: "Narrow" }).click();
    const narrowWidth = (await epubViewport.boundingBox())!.width;
    await aaPanel.getByRole("button", { name: "Wide" }).click();
    const wideWidth = (await epubViewport.boundingBox())!.width;
    expect(narrowWidth - wideWidth).toBeGreaterThan(80);

    await aaPanel.getByRole("button", { name: "Night" }).click();
    await expect(page.getByTestId("reader-active-shell")).toHaveAttribute(
      "data-theme",
      "night"
    );

    // Enlarge font size via Aa panel and verify chapter multi-column width expands so end of chapter remains reachable
    const widthBeforeFontGrow = await epubViewport.evaluate((el) => {
      const iframe = el.querySelector("iframe") as HTMLElement | null;
      return iframe ? iframe.clientWidth : 0;
    });
    await aaPanel.getByRole("button", { name: "Increase font size" }).click();
    await aaPanel.getByRole("button", { name: "Increase font size" }).click();
    await expect
      .poll(
        () =>
          epubViewport.evaluate((el) => {
            const iframe = el.querySelector("iframe") as HTMLElement | null;
            return iframe ? iframe.clientWidth : 0;
          }),
        { timeout: 5000 }
      )
      .toBeGreaterThan(widthBeforeFontGrow);

    // Bug 7 verification: Escape closes Aa panel first without closing BookDetailSheet or exiting Kindle mode
    await page.keyboard.press("Escape");
    await expect(aaPanel).toBeHidden();
    await expect(sheetHeader).toBeHidden();

    // Second Escape exits Kindle mode and restores BookDetailSheet header without closing the book!
    await page.keyboard.press("Escape");
    await expect(sheetHeader).toBeVisible();
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();

    // 2. Replace with 3-page PDF and verify mobile 390x844 PDF Kindle mode
    await page.setViewportSize({ width: 390, height: 844 });
    const pdfBytes = await makeMultiPagePdfBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "kindle-probe.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });

    await expect(page.getByTestId("pdf-canvas")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Page 1 \/ 3\b/i)).toBeVisible();

    // Enter Kindle mode on mobile PDF
    await page.getByTestId("kindle-mode-toggle").click();
    await expect(sheetHeader).toBeHidden();
    const mobileSurfaceIdle = await readerSurface.boundingBox();
    expect(mobileSurfaceIdle!.y).toBe(0);
    expect(mobileSurfaceIdle!.height).toBe(844);

    // Center-tapping the middle of the PDF page (195, 422) wakes controls with 0px surface height jump!
    await page.mouse.click(195, 422);
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();
    expect((await readerSurface.boundingBox())!.height).toBe(844);

    // Center-tap hides controls again
    await page.mouse.click(195, 422);
    await expect(page.getByTestId("reader-toolbar")).toBeHidden();

    // Right-edge tap turns PDF to Page 2, and waking controls confirms Page 2 / 3 stays open past 700ms
    await page.mouse.click(360, 422);
    await page.mouse.click(195, 422);
    await expect(page.getByText(/Page 2 \/ 3\b/i)).toBeVisible();
    await page.waitForTimeout(700);
    await expect(page.getByTestId("reader-toolbar")).toBeVisible();

    // Hide controls, open Aa on PDF, verify PDF zoom controls exist inside Aa panel, and dismiss by tapping outside
    await page.mouse.click(195, 422);
    await page.getByTestId("kindle-aa-toggle").click();
    await expect(page.getByTestId("kindle-aa-panel")).toBeVisible();
    await page
      .getByTestId("kindle-aa-panel")
      .getByRole("button", { name: "Zoom in PDF" })
      .click();
    await expect(page.getByTestId("pdf-canvas")).toHaveAttribute(
      "data-zoom-multiplier",
      "1.25"
    );
    // Tap outside Aa panel -> closes Aa without changing PDF page
    await page.mouse.click(195, 200);
    await expect(page.getByTestId("kindle-aa-panel")).toBeHidden();

    guard.assertClean();
  });
});
