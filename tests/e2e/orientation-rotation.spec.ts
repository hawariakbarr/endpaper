import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  assertNoOverlap,
  createDataSnapshotLifecycle,
  makeReadableEpubBuffer,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

test.describe.serial("Portrait to Landscape Orientation Rotation", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("3D Shelf, Wrap-Up Story Deck, and EPUB Reader stay responsive and non-overlapping when rotated portrait -> landscape -> portrait", async ({
    page
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await unlockLibrary(page);

    const checkShelfGeometry = async (label: string) => {
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow(page, `${label} overflow`);

      const topbar = page.getByTestId("app-topbar");
      const tabs = page.locator(".tabs-nav");
      const caption = page.locator(".shelf-caption");
      const activeBookBox = await page.evaluate(() => {
        const probe = document.querySelector(".h-probe");
        const stage = document.querySelector(".shelf-stage-wrap");
        if (!probe || !stage) return null;
        const h = probe.getBoundingClientRect().height;
        const sr = stage.getBoundingClientRect();
        const cy = sr.top + sr.height / 2;
        return { top: cy - h / 2, bottom: cy + h / 2, height: h };
      });

      await assertNoOverlap(topbar, tabs, `${label}: topbar vs tabs`);
      const tabsBox = await tabs.boundingBox();
      const capBox = await caption.boundingBox();
      const vp = page.viewportSize()!;
      expect(tabsBox, `${label}: tabs box`).not.toBeNull();
      expect(capBox, `${label}: caption box`).not.toBeNull();
      expect(activeBookBox, `${label}: active book box`).not.toBeNull();

      expect(
        tabsBox!.y + tabsBox!.height,
        `${label}: tabs bottom (${tabsBox!.y + tabsBox!.height}) overlaps book top (${activeBookBox!.top})`
      ).toBeLessThanOrEqual(activeBookBox!.top + 2);

      expect(
        activeBookBox!.bottom,
        `${label}: book bottom (${activeBookBox!.bottom}) overlaps caption top (${capBox!.y})`
      ).toBeLessThanOrEqual(capBox!.y + 2);

      expect(
        capBox!.y + capBox!.height,
        `${label}: caption bottom (${capBox!.y + capBox!.height}) must fit inside viewport height (${vp.height})`
      ).toBeLessThanOrEqual(vp.height + 2);
    };

    // 1. Phone portrait (360x780) -> rotate to phone landscape (780x360)
    await checkShelfGeometry("Phone Portrait 360x780");
    await page.setViewportSize({ width: 780, height: 360 });
    await checkShelfGeometry("Phone Landscape 780x360");

    // 2. Also test iPhone landscape (844x390) and tablet landscape (1024x768)
    await page.setViewportSize({ width: 844, height: 390 });
    await checkShelfGeometry("iPhone Landscape 844x390");

    await page.setViewportSize({ width: 768, height: 1024 });
    await checkShelfGeometry("iPad Portrait 768x1024");
    await page.setViewportSize({ width: 1024, height: 768 });
    await checkShelfGeometry("iPad Landscape 1024x768");

    // 3. Test Reading Wrap-Up Story Deck in phone landscape (780x360)
    await page.setViewportSize({ width: 360, height: 780 });
    await page
      .getByTestId("mobile-dock")
      .getByRole("button", { name: /open reading wrap-up/i })
      .click();
    const wrapModal = page.getByTestId("wrap-up-modal");
    await expect(wrapModal).toBeVisible();
    await page.setViewportSize({ width: 780, height: 360 });
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, "Wrap-Up rotated to 780x360");
    const slide1 = wrapModal.getByTestId("wrap-up-slide-opening");
    await expect(slide1).toBeVisible();
    const slideBox = await slide1.boundingBox();
    expect(slideBox).not.toBeNull();
    // In 360px-tall landscape, the story card should remain reasonably scaled instead of 640px tall
    expect(
      slideBox!.height,
      `Wrap-Up card height (${slideBox!.height}) should not exceed 420px on 360px-tall landscape`
    ).toBeLessThanOrEqual(420);
    await wrapModal.getByRole("button", { name: "Close reading wrap-up" }).click();

    // 4. Test EPUB Reader portrait -> landscape rotation
    const bookRes = await page.request.post("/api/books", {
      data: {
        title: "Rotation Test EPUB",
        authors: ["Mila Tester"],
        status: "reading"
      }
    });
    expect(bookRes.ok()).toBe(true);
    const created = (await bookRes.json()) as { book: { id: string } };
    const epubBuf = await makeReadableEpubBuffer();
    const uploadRes = await page.request.post(
      `/api/books/${created.book.id}/ebook`,
      {
        multipart: {
          file: {
            name: "rotation-test.epub",
            mimeType: "application/epub+zip",
            buffer: epubBuf
          }
        }
      }
    );
    expect(uploadRes.ok()).toBe(true);

    await page.setViewportSize({ width: 360, height: 780 });
    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page.getByRole("button", { name: "Rotation Test EPUB", exact: true }).first().click();
    await page
      .locator("[data-modal='true']")
      .getByRole("button", { name: /^Read(\s|$)/i })
      .click();
    const epubViewport = page.getByTestId("epub-viewport");
    await expect(epubViewport.locator("iframe").first()).toBeVisible({
      timeout: 20_000
    });

    // Rotate to landscape 780x360 while reading EPUB
    await page.setViewportSize({ width: 780, height: 360 });
    await page.waitForTimeout(350);
    await assertNoHorizontalOverflow(page, "EPUB rotated to 780x360");

    const vpBox = await epubViewport.boundingBox();
    const epubContainerBox = await epubViewport
      .locator(".epub-container")
      .first()
      .boundingBox();
    const iframeBox = await epubViewport.locator("iframe").first().boundingBox();
    expect(vpBox).not.toBeNull();
    expect(epubContainerBox).not.toBeNull();
    expect(iframeBox).not.toBeNull();
    expect(
      Math.abs(epubContainerBox!.width - vpBox!.width),
      `EPUB spread container width (${epubContainerBox!.width}) must match landscape viewport (${vpBox!.width})`
    ).toBeLessThanOrEqual(80);
    expect(
      iframeBox!.height,
      `EPUB iframe height (${iframeBox!.height}) must fit inside landscape viewport (${vpBox!.height})`
    ).toBeLessThanOrEqual(vpBox!.height + 8);
  });
});
