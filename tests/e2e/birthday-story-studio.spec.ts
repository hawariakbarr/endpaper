import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  // Standard PNG signature (8 bytes) + IHDR length/type (8 bytes) -> width (4 BE) + height (4 BE)
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

test.describe.serial("Mila Birthday Edition & Instagram Story Studio", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("opens via Birthday Letter & shelf, uploads portrait, renders 3 templates & themes, exports exact 1080x1920 PNG, and persists across reload", async ({
    page
  }, testInfo) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    // 1. Open Birthday Note modal and launch Birthday Story Studio directly
    await page.getByRole("button", { name: /birthday note/i }).first().click();
    const studioLaunchBtn = page.getByTestId("open-birthday-story-studio-btn");
    await expect(studioLaunchBtn).toBeVisible();
    await studioLaunchBtn.click();

    const studio = page.getByTestId("birthday-story-studio");
    await expect(studio).toBeVisible();
    await assertNoHorizontalOverflow(page, "Birthday Story Studio initial");

    // 2. Generate a realistic >100 KiB noisy portrait PNG in-browser (exceeding the 64 KiB fetch keepalive cap!)
    const portraitDataUrl = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 900;
      c.height = 1200;
      const ctx = c.getContext("2d")!;
      const img = ctx.createImageData(c.width, c.height);
      let s = 42;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const n = (s >>> 24) & 31;
        img.data[i] = 190 + n;
        img.data[i + 1] = 148 + n;
        img.data[i + 2] = 122 + n;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      ctx.fillStyle = "#4A2E25";
      ctx.beginPath();
      ctx.arc(450, 460, 180, 0, Math.PI * 2);
      ctx.fill();
      return c.toDataURL("image/jpeg", 0.92);
    });
    const portraitBuffer = Buffer.from(
      portraitDataUrl.replace(/^data:image\/jpeg;base64,/, ""),
      "base64"
    );
    expect(portraitBuffer.length).toBeGreaterThan(80_000);

    await studio.getByTestId("birthday-photo-input").setInputFiles({
      name: "mila-portrait.jpg",
      mimeType: "image/jpeg",
      buffer: portraitBuffer
    });
    await expect(studio.getByTestId("birthday-story-toast")).toContainText(
      /Portrait saved/i
    );

    // 3. Customize Chapter, cloth color, and check all 3 templates + Night Paper theme
    await studio.getByTestId("birthday-chapter-input").fill("28");
    await studio.getByRole("button", { name: "Cloth color Deep Cobalt" }).click();

    const downloadAndVerifyPng = async (saveName?: string) => {
      const downloadPromise = page.waitForEvent("download");
      await studio.getByTestId("download-story-png-btn").click();
      const download = await downloadPromise;
      const filePath = await download.path();
      expect(filePath).toBeTruthy();
      const bytes = fs.readFileSync(filePath!);
      const dims = readPngDimensions(bytes);
      expect(dims).toEqual({ width: 1080, height: 1920 });
      expect(bytes.length).toBeGreaterThan(20_000);
      const debugDir = process.env.BIRTHDAY_STORY_DEBUG_DIR;
      if (saveName && debugDir && testInfo.project.name === "desktop-chromium") {
        fs.mkdirSync(debugDir, { recursive: true });
        fs.writeFileSync(path.join(debugDir, saveName), bytes);
      }
    };

    // Slide 1 (Cover Poster - Archival Paper)
    await downloadAndVerifyPng("birthday-slide-1-cover.png");

    // Slide 2 (Dedication - Archival Paper)
    await studio.getByRole("tab", { name: /2\. Dedication/i }).click();
    await assertNoHorizontalOverflow(page, "Dedication tab");
    await downloadAndVerifyPng("birthday-slide-2-dedication.png");

    // Slide 3 (Colophon - Night Paper)
    await studio.getByRole("tab", { name: /3\. Colophon/i }).click();
    await studio.getByRole("button", { name: "Night Paper" }).click();
    await assertNoHorizontalOverflow(page, "Colophon Night Paper");
    await downloadAndVerifyPng("birthday-slide-3-colophon-night.png");

    // Wait for debounced save to finish
    await expect(studio.getByText("Saved to shelf")).toBeVisible({
      timeout: 5000
    });

    // 4. Reload page and verify portrait & Chapter 28 metadata persisted cleanly
    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page.getByRole("button", { name: "For Mila", exact: true }).click();
    await expect(page.getByTestId("birthday-story-studio")).toBeVisible();
    await expect(page.getByTestId("birthday-chapter-input")).toHaveValue("28");
    await expect(
      page.getByRole("button", { name: "Remove portrait photo" })
    ).toBeVisible();

    guard.assertClean();
  });
});
