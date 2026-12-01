import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  makeMultiPagePdfBuffer,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

test.describe.serial("In-Book Search, Dictionary Lookup & QuickJump Notes", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("PDF search stepping, EPUB Define + Indonesian toggle + Save to Notes, and QuickJumpModal highlight/note search", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);

    await page.route("**/api/dictionary**", async (route) => {
      const url = new URL(route.request().url());
      const word = (url.searchParams.get("word") || "quietly").trim();
      const translate = url.searchParams.get("translate") === "id" ? "id" : "none";
      const wordCount = word.split(/\s+/).filter(Boolean).length;

      if (wordCount > 3) {
        const idText =
          translate === "id"
            ? "Membaca dengan tenang di layar apa pun terasa nyaman dan jelas."
            : null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            found: true,
            mode: "sentence",
            query: word,
            word,
            phonetic: null,
            audioUrl: null,
            meanings: [],
            sourceUrl: null,
            indonesianTranslation: idText,
            translateTo: translate,
            sentenceExplanation: {
              plainMeaning: "A calm, easy-to-read experience on any screen.",
              indonesianTranslation: idText,
              keyWords: [
                { word: "legible", meaning: "clear enough to read" },
                { word: "calm", meaning: "peaceful and relaxed" }
              ],
              provider: "ai"
            }
          })
        });
        return;
      }

      const isLegible = word.toLowerCase() === "legible";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          found: true,
          mode: "word",
          query: word,
          word: word.toLowerCase(),
          phonetic: isLegible ? "/ˈlɛdʒəbəl/" : "/ˈkwaɪətli/",
          audioUrl: null,
          meanings: [
            {
              partOfSpeech: isLegible ? "adjective" : "adverb",
              definitions: [
                {
                  definition: isLegible
                    ? "Clear enough to read."
                    : "In a quiet manner; without making noise.",
                  example: isLegible
                    ? "The handwriting was neat and legible."
                    : "She read quietly by the window.",
                  synonyms: isLegible
                    ? ["readable", "clear"]
                    : ["silently", "calmly"]
                }
              ]
            }
          ],
          sourceUrl: null,
          indonesianTranslation:
            translate === "id"
              ? isLegible
                ? "mudah dibaca"
                : "dengan tenang"
              : null,
          translateTo: translate
        })
      });
    });

    await unlockLibrary(page);

    // 1. Create a PDF book and test in-book PDF search + Match X of Y stepping
    const pdfBookRes = await page.request.post("/api/books", {
      data: {
        title: "Searchable PDF Atlas",
        authors: ["Mila Tester"],
        status: "reading"
      }
    });
    expect(pdfBookRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Searchable PDF Atlas", exact: true })
      .first()
      .click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    const pdfBytes = await makeMultiPagePdfBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "searchable-atlas.pdf",
        mimeType: "application/pdf",
        buffer: pdfBytes
      });

    await expect(page.getByTestId("pdf-canvas")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Loading PDF/i)).toBeHidden({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page, "PDF reader loaded");

    await page.getByTestId("reader-drawer-toggle").click();
    await page
      .getByTestId("ebook-reader-pane")
      .getByRole("button", { name: "Search", exact: true })
      .click();

    await page.getByTestId("in-book-search-input").fill("Page");
    await page
      .getByTestId("ebook-reader-pane")
      .getByRole("button", { name: "Find", exact: true })
      .click();

    const matchBar = page.getByTestId("search-match-bar");
    await expect(matchBar).toContainText("Match 1 of 3", { timeout: 15_000 });
    await page.getByTestId("search-next-match").click();
    await expect(matchBar).toContainText("Match 2 of 3");
    await page.getByTestId("search-prev-match").click();
    await expect(matchBar).toContainText("Match 1 of 3");
    await assertNoHorizontalOverflow(page, "PDF search drawer open");

    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 2. Create an EPUB book, test EPUB search, selection Define -> ID toggle -> Save to Notes
    const epubBookRes = await page.request.post("/api/books", {
      data: {
        title: "Quietly Annotated EPUB",
        authors: ["Clara Test"],
        status: "reading"
      }
    });
    expect(epubBookRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Quietly Annotated EPUB", exact: true })
      .click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();

    const epubBytes = await makeReadableEpubBuffer();
    await page
      .getByTestId("ebook-reader-pane")
      .locator("input[type='file']")
      .setInputFiles({
        name: "quietly-annotated.epub",
        mimeType: "application/epub+zip",
        buffer: epubBytes
      });

    const epubViewport = page.getByTestId("epub-viewport");
    await expect(epubViewport.locator("iframe").first()).toBeVisible({
      timeout: 20_000
    });
    await assertNoHorizontalOverflow(page, "EPUB reader loaded");

    // Select "quietly" inside EPUB iframe and click "Define"
    await epubViewport
      .locator("iframe")
      .first()
      .evaluate((el, target) => {
        const iframe = el as HTMLIFrameElement;
        const doc = iframe.contentDocument!;
        const win = iframe.contentWindow!;
        const pList = Array.from(doc.querySelectorAll("p"));
        const node =
          pList.find((p) => (p.textContent || "").includes(target)) || pList[0];
        const textNode = node.firstChild!;
        const full = textNode.textContent || "";
        const idx = Math.max(0, full.indexOf(target));
        const range = doc.createRange();
        range.setStart(textNode, idx);
        range.setEnd(textNode, Math.min(full.length, idx + target.length));
        const sel = win.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      }, "quietly");

    const miniTrigger = page.getByTestId("selection-mini-trigger");
    const selectionCard = page.getByTestId("selection-action-card");
    await expect(miniTrigger).toBeVisible({ timeout: 10_000 });
    await expect(selectionCard).toBeHidden();
    await page.getByTestId("selection-mini-open-btn").click();
    await expect(selectionCard).toBeVisible({ timeout: 10_000 });
    await selectionCard.getByRole("button", { name: "Define", exact: true }).click();

    const dictPanel = page.getByTestId("dictionary-panel");
    await expect(dictPanel).toBeVisible();
    await expect(dictPanel).toContainText("quietly");
    await expect(dictPanel).toContainText("/ˈkwaɪətli/");
    await expect(dictPanel).toContainText("In a quiet manner; without making noise.");

    await page.getByTestId("dictionary-translate-toggle").click();
    await expect(dictPanel).toContainText("dengan tenang");
    await assertNoHorizontalOverflow(page, "Dictionary panel with ID translation");

    await page.getByTestId("dictionary-save-note-btn").click();
    await expect(page.getByTestId("dictionary-save-note-btn")).toBeEnabled({
      timeout: 10_000
    });

    // 2b. Select a multi-word sentence -> Explain -> Save to Notes -> Key-word chip drilldown
    await epubViewport
      .locator("iframe")
      .first()
      .evaluate((el, target) => {
        const iframe = el as HTMLIFrameElement;
        const doc = iframe.contentDocument!;
        const win = iframe.contentWindow!;
        const pList = Array.from(doc.querySelectorAll("p"));
        const node =
          pList.find((p) => (p.textContent || "").includes(target)) || pList[0];
        const textNode = node.firstChild!;
        const full = textNode.textContent || "";
        const idx = Math.max(0, full.indexOf(target));
        const range = doc.createRange();
        range.setStart(textNode, idx);
        range.setEnd(textNode, Math.min(full.length, idx + target.length));
        const sel = win.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      }, "Reading quietly on any phone, tablet, or desktop browser should feel calm and legible.");

    await expect(miniTrigger).toBeVisible({ timeout: 10_000 });
    await expect(selectionCard).toBeHidden();
    await page.getByTestId("selection-mini-open-btn").click();
    await expect(selectionCard).toBeVisible({ timeout: 10_000 });
    await selectionCard.getByRole("button", { name: "Explain", exact: true }).click();

    await expect(dictPanel).toContainText("Plain Meaning");
    await expect(dictPanel).toContainText("A calm, easy-to-read experience on any screen.");
    await expect(dictPanel).toContainText("Indonesian");
    await expect(dictPanel).toContainText(
      "Membaca dengan tenang di layar apa pun terasa nyaman dan jelas."
    );
    await assertNoHorizontalOverflow(page, "Dictionary panel with sentence explanation");

    await page.getByTestId("dictionary-save-note-btn").click();
    await expect(page.getByTestId("dictionary-save-note-btn")).toBeEnabled({
      timeout: 10_000
    });

    const keywordChips = page.getByTestId("dictionary-keyword-chip");
    await expect(keywordChips.first()).toContainText("legible");
    await keywordChips.first().click();
    await expect(dictPanel).toContainText("/ˈlɛdʒəbəl/");
    await expect(dictPanel).toContainText("Clear enough to read.");
    await expect(dictPanel).toContainText("mudah dibaca");

    await page.getByRole("button", { name: "Close book sheet" }).click();

    // 3. Search saved highlight/note from QuickJumpModal (Ctrl+K)
    await page.keyboard.press("Control+k");
    const quickJumpInput = page.getByTestId("quick-jump-input");
    await expect(quickJumpInput).toBeVisible();
    await quickJumpInput.fill("dengan tenang");

    const modal = page.locator("[data-modal='true']");
    await expect(modal).toContainText("Quietly Annotated EPUB");
    await expect(modal).toContainText("note");
    await expect(modal).toContainText("dengan tenang");
    await assertNoHorizontalOverflow(page, "QuickJumpModal annotation search");

    await modal
      .getByRole("button", { name: /Quietly Annotated EPUB/i })
      .first()
      .click();

    const notesTab = page.getByTestId("book-notes-tab");
    await expect(notesTab).toBeVisible({ timeout: 10_000 });
    await expect(notesTab).toContainText("quietly");
    await expect(notesTab).toContainText("dengan tenang");
    await assertNoHorizontalOverflow(page, "BookNotesTab opened from QuickJump");

    guard.assertClean();
  });
});
