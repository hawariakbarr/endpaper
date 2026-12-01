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

    // Plain physical book with no ebook and 0 highlights hides the Notes tab
    await expect(page.getByTestId("book-notes-tab-btn")).toHaveCount(0);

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
        const populated = gs.filter(
          (g) => g.querySelectorAll("rect").length > 0
        );
        const emptyOrphans = gs.filter(
          (g) => g.querySelectorAll("rect").length === 0
        );
        const noted = populated.filter(
          (g) =>
            g.classList.contains("endpaper-hl-noted") ||
            g.classList.contains("endpaper-ul-noted")
        );
        const underlined = populated.filter(
          (g) =>
            g.classList.contains("endpaper-ul") ||
            g.classList.contains("endpaper-ul-noted")
        );
        return {
          totalG: gs.length,
          populatedG: populated.length,
          emptyOrphans: emptyOrphans.length,
          notedG: noted.length,
          underlinedG: underlined.length
        };
      });
    };

    // Notes tab is now visible once an ebook is attached
    await expect(page.getByTestId("book-notes-tab-btn")).toBeVisible();

    // 2. Select text -> Mini-pill trigger opens first without blocking text, then expands Selection Action Card on tap
    await selectInEpub("Reading quietly on any phone");
    const miniTrigger = page.getByTestId("selection-mini-trigger");
    const actionCard = page.getByTestId("selection-action-card");
    await expect(miniTrigger).toBeVisible();
    await expect(actionCard).toBeHidden();
    await page.getByTestId("selection-mini-open-btn").click();
    await expect(actionCard).toBeVisible();
    await assertWithinViewport(page, actionCard, "Selection Action Card");
    await assertNoHorizontalOverflow(page, "Selection Action Card");

    await expect(actionCard.getByRole("button", { name: "Highlight style" })).toBeVisible();
    await expect(actionCard.getByRole("button", { name: "Underline style" })).toBeVisible();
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

    // 3. Select second passage -> expand mini-pill -> switch to Underline style -> + Note -> change color mid-edit -> add 2nd note -> verify badge count "2"!
    await selectInEpub("Warm archival paper");
    await expect(miniTrigger).toBeVisible();
    await page.getByTestId("selection-mini-open-btn").click();
    await expect(actionCard).toBeVisible();
    await actionCard.getByRole("button", { name: "Underline style" }).click();
    await actionCard.getByRole("button", { name: "+ Note" }).click();
    const noteInput = page.getByTestId("annotation-note-input");
    await expect(noteInput).toBeVisible();
    await noteInput.fill("Read this line again on Sunday");
    await actionCard.getByRole("button", { name: "Change color to Rose" }).click();
    await expect(noteInput).toBeVisible();
    await expect(noteInput).toHaveValue("Read this line again on Sunday");
    await actionCard.getByRole("button", { name: "Save Note" }).click();

    await expect(actionCard.getByText("Read this line again on Sunday")).toBeVisible();

    // Add a 2nd note onto the SAME underlined passage!
    await actionCard.getByRole("button", { name: /Add note/i }).click();
    await page.getByTestId("annotation-note-input").fill("Second thought on reread");
    await actionCard.getByRole("button", { name: "Save Note" }).click();
    await expect(actionCard.getByTestId("annotation-note-item")).toHaveCount(2);
    await expect(actionCard.getByText("Second thought on reread")).toBeVisible();

    // Verify 2 SVG marks (1 highlight + 1 noted underline) with 0 orphan <g>s
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({
        totalG: 2,
        populatedG: 2,
        emptyOrphans: 0,
        notedG: 1,
        underlinedG: 1
      });

    await actionCard.getByRole("button", { name: "Hide note" }).click();
    await expect(actionCard).toBeHidden();

    // On-page clickable note badge shows count "2", fits in viewport, and opens multi-note inspector on tap!
    const epubBadge = page.getByTestId("epub-note-badge").first();
    await expect(epubBadge).toBeVisible();
    await expect(epubBadge).toContainText("2");
    await assertWithinViewport(page, epubBadge, "EPUB Note Badge");
    await epubBadge.click();
    await expect(page.getByTestId("annotation-inspector-card")).toBeVisible();
    await expect(actionCard.getByTestId("annotation-note-item")).toHaveCount(2);

    // Edit 1st note inline, then delete 2nd note -> 1st edited note remains, badge stays visible without count "2", highlight remains!
    await actionCard.getByRole("button", { name: "Edit note entry" }).first().click();
    await page
      .getByTestId("annotation-note-input")
      .fill("Read this line again on Sunday evening");
    await actionCard.getByRole("button", { name: "Save Note" }).click();
    await expect(
      actionCard.getByText("Read this line again on Sunday evening")
    ).toBeVisible();

    // Switch style Underline -> Highlight -> Underline mid-session with 0 orphan <g>s
    await actionCard.getByRole("button", { name: "Use highlight style" }).click();
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({
        totalG: 2,
        populatedG: 2,
        emptyOrphans: 0,
        notedG: 1,
        underlinedG: 0
      });
    await actionCard.getByRole("button", { name: "Use underline style" }).click();
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({
        totalG: 2,
        populatedG: 2,
        emptyOrphans: 0,
        notedG: 1,
        underlinedG: 1
      });

    await actionCard.getByRole("button", { name: "Delete note entry" }).nth(1).click();
    await expect(actionCard.getByTestId("annotation-note-item")).toHaveCount(1);
    await actionCard.getByRole("button", { name: "Hide note" }).click();
    await expect(epubBadge).toBeVisible();
    await expect(epubBadge).not.toContainText("2");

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

    // Global Show/Hide annotations toggle hides EPUB marks + badges and restores them cleanly
    await drawer.getByRole("button", { name: /Shown on page/i }).click();
    await expect(drawer.getByRole("button", { name: /Hidden on page/i })).toBeVisible();
    await expect
      .poll(async () => (await getEpubSvgHighlightStats()).populatedG)
      .toBe(0);
    await expect(page.getByTestId("epub-note-badge")).toHaveCount(0);
    await drawer.getByRole("button", { name: /Hidden on page/i }).click();
    await expect(drawer.getByRole("button", { name: /Shown on page/i })).toBeVisible();
    await expect
      .poll(async () => await getEpubSvgHighlightStats())
      .toEqual({
        totalG: 2,
        populatedG: 2,
        emptyOrphans: 0,
        notedG: 1,
        underlinedG: 1
      });
    await expect(page.getByTestId("epub-note-badge")).toHaveCount(1);
    await page.getByRole("button", { name: "Close reader drawer" }).click();

    // 4b. Open per-book Notes (2) tab: verify chapter grouping, search, filters, inline + Add note, Send to Book Journal, and Jump to word!
    await page.getByTestId("book-notes-tab-btn").click();
    const notesTab = page.getByTestId("book-notes-tab");
    await expect(notesTab).toBeVisible();
    await assertNoHorizontalOverflow(page, "Per-book Notes Tab");
    await expect(notesTab.getByTestId("book-note-card")).toHaveCount(2);

    // Search filters by note body text
    await notesTab.getByTestId("book-notes-search").fill("Sunday");
    await expect(notesTab.getByTestId("book-note-card")).toHaveCount(1);
    await notesTab.getByTestId("book-notes-search").fill("");
    await expect(notesTab.getByTestId("book-note-card")).toHaveCount(2);

    // With Notes filter narrows to the 1 noted passage
    await notesTab.getByRole("button", { name: /With Notes \(1\)/i }).click();
    await expect(notesTab.getByTestId("book-note-card")).toHaveCount(1);

    // Add a 2nd note right inside the Notes tab
    await notesTab.getByRole("button", { name: "Add note", exact: true }).click();
    await notesTab
      .getByTestId("book-notes-inline-input")
      .fill("Added from Notes tab");
    await notesTab.getByRole("button", { name: "Save Note" }).click();
    await expect(notesTab.getByText("Added from Notes tab")).toBeVisible();

    // Pre-populate Journal text so we prove Send to Book Journal appends without overwriting
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Journal \(/i })
      .click();
    await page.locator("textarea").first().fill("Existing journal reflection.");
    await page.getByTestId("book-notes-tab-btn").click();
    await expect(notesTab).toBeVisible();
    await notesTab.getByRole("button", { name: /With Notes \(1\)/i }).click();

    // Copy Markdown button triggers feedback toast without errors
    await notesTab.getByRole("button", { name: "Copy Markdown" }).click();
    await expect(notesTab.getByTestId("book-notes-toast")).toBeVisible();

    // Send to Book Journal appends cleanly to Journal body text while preserving pre-existing text
    await notesTab.getByRole("button", { name: "Send to Book Journal" }).click();
    await expect(notesTab.getByTestId("book-notes-toast")).toContainText(
      /Book Journal/i
    );
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Journal \(/i })
      .click();
    await expect(page.locator("textarea").first()).toHaveValue(
      /Existing journal reflection\./i
    );
    await expect(page.locator("textarea").first()).toHaveValue(
      /Warm archival paper/i
    );
    await expect(page.locator("textarea").first()).toHaveValue(
      /Added from Notes tab/i
    );

    // Hide annotations on page first, then use Jump to word from Notes tab -> auto-re-enables visibility & opens Inspector Card!
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    await page.getByTestId("reader-drawer-toggle").click();
    await drawer.getByRole("button", { name: /Highlights \(2\)/i }).click();
    await drawer.getByRole("button", { name: /Shown on page/i }).click();
    await expect(drawer.getByRole("button", { name: /Hidden on page/i })).toBeVisible();
    await page.getByRole("button", { name: "Close reader drawer" }).click();

    await page.getByTestId("book-notes-tab-btn").click();
    await expect(notesTab).toBeVisible();
    await notesTab.getByRole("button", { name: /With Notes \(1\)/i }).click();
    await notesTab.getByRole("button", { name: "Jump to word" }).click();
    await expect(page.getByTestId("epub-viewport")).toBeVisible();
    await expect(page.getByTestId("annotation-inspector-card")).toBeVisible();
    await expect(actionCard.getByText("Added from Notes tab")).toBeVisible();
    await expect(page.getByTestId("epub-note-badge").first()).toBeVisible();
    await actionCard.getByRole("button", { name: "Hide note" }).click();

    // 5. Full reload persistence check: EPUB highlights (2), underline style, and 2-note badge survive reload cleanly!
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
      .toEqual({
        totalG: 2,
        populatedG: 2,
        emptyOrphans: 0,
        notedG: 1,
        underlinedG: 1
      });
    await expect(page.getByTestId("epub-note-badge").first()).toContainText("2");

    // 6. Replace with PDF and verify Underline style + multi-note + clickable pdf-note-badge + deleting last note keeps underline!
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

    await expect(miniTrigger).toBeVisible();
    await page.getByTestId("selection-mini-open-btn").click();
    await expect(actionCard).toBeVisible();
    await actionCard.getByRole("button", { name: "Underline style" }).click();
    await actionCard.getByRole("button", { name: "+ Note" }).click();
    await page.getByTestId("annotation-note-input").fill("PDF margin thought");
    await actionCard.getByRole("button", { name: "Save Note" }).click();
    await expect(actionCard.getByText("PDF margin thought")).toBeVisible();
    await actionCard.getByRole("button", { name: "Hide note" }).click();

    await expect(page.getByTestId("pdf-highlight-rect").first()).toHaveAttribute(
      "data-annotation-style",
      "underline"
    );
    const pdfBadge = page.getByTestId("pdf-note-badge").first();
    await expect(pdfBadge).toBeVisible();
    await pdfBadge.click();
    await expect(page.getByTestId("annotation-inspector-card")).toBeVisible();
    await expect(actionCard.getByText("PDF margin thought")).toBeVisible();

    // Deleting the last remaining note removes the badge while keeping the underline intact!
    await actionCard.getByRole("button", { name: "Delete note entry" }).first().click();
    await expect(page.getByTestId("pdf-note-badge")).toHaveCount(0);
    await expect(page.getByTestId("pdf-highlight-rect").first()).toBeVisible();
    await actionCard.getByRole("button", { name: "Hide note" }).click();

    // Toggle global visibility in Kindle Aa menu -> hides PDF mark, then restores it
    await page.getByTestId("kindle-mode-toggle").click();
    await page.getByTestId("kindle-aa-toggle").click();
    await page.getByTestId("kindle-aa-toggle-annotations").click();
    await expect(page.getByTestId("pdf-highlight-rect")).toHaveCount(0);
    await page.getByTestId("kindle-aa-toggle-annotations").click();
    await expect(page.getByTestId("pdf-highlight-rect").first()).toBeVisible();

    guard.assertClean();
  });
});
