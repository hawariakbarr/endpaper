import { expect, test } from "@playwright/test";
import {
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

async function dispatchPenStroke(
  page: import("@playwright/test").Page,
  selector: string,
  points: Array<{ xRel: number; yRel: number }>,
  options?: {
    pointerType?: "pen" | "touch" | "mouse";
    stepDelayMs?: number;
    endWithCancel?: boolean;
    lockInitialTarget?: boolean;
  }
) {
  const pointerType = options?.pointerType ?? "pen";
  const stepDelayMs = options?.stepDelayMs ?? 0;
  const endWithCancel = options?.endWithCancel ?? false;
  const lockInitialTarget = options?.lockInitialTarget ?? true;
  const target = page.locator(selector);
  const box = await target.boundingBox();
  expect(box).not.toBeNull();

  // Simulate real iPad Safari WebKit hit-target locking: pointermove/pointerup target the element hit at pointerdown!
  await page.evaluate(
    ({ sel, cx, cy }) => {
      const host = document.querySelector(sel) as HTMLElement | null;
      const hit = (document.elementFromPoint(cx, cy) as Element | null) || host;
      (window as Window & { __webkitLockedTarget?: Element | null }).__webkitLockedTarget =
        hit;
    },
    {
      sel: selector,
      cx: box!.x + box!.width * points[0].xRel,
      cy: box!.y + box!.height * points[0].yRel
    }
  );

  const fire = async (
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    xRel: number,
    yRel: number,
    buttons: number,
    pressure: number
  ) => {
    const clientX = box!.x + box!.width * xRel;
    const clientY = box!.y + box!.height * yRel;
    await page.evaluate(
      ({ sel, evType, cx, cy, pType, btns, press, useLocked }) => {
        const host = document.querySelector(sel) as HTMLElement | null;
        if (!host) throw new Error(`Missing host ${sel}`);
        const locked = (window as Window & { __webkitLockedTarget?: Element | null })
          .__webkitLockedTarget;
        const hit =
          (useLocked && locked?.isConnected
            ? locked
            : (document.elementFromPoint(cx, cy) as Element | null)) || host;
        const ev = new PointerEvent(evType, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 41,
          pointerType: pType,
          isPrimary: true,
          button: 0,
          buttons: btns,
          clientX: cx,
          clientY: cy,
          pressure: press
        });
        hit.dispatchEvent(ev);
      },
      {
        sel: selector,
        evType: type,
        cx: clientX,
        cy: clientY,
        pType: pointerType,
        btns: buttons,
        press: pressure,
        useLocked: lockInitialTarget && type !== "pointerdown"
      }
    );
  };

  const first = points[0];
  await fire("pointerdown", first.xRel, first.yRel, 1, 0.65);
  for (let i = 1; i < points.length; i++) {
    if (stepDelayMs > 0) await page.waitForTimeout(stepDelayMs);
    await fire("pointermove", points[i].xRel, points[i].yRel, 1, 0.72);
  }
  const last = points[points.length - 1];
  await fire(
    endWithCancel ? "pointercancel" : "pointerup",
    last.xRel,
    last.yRel,
    0,
    0
  );
}

test.describe.serial("iPad Safari WebKit Pen-to-Text Verification", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("Apple Pencil takeover from Keyboard mode, draft->saved autosave mid-stroke survival, i-dot preservation, palm cancel, editable header, and clean fallback note on iPad WebKit", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);

    let ocrCallCount = 0;
    const ocrPayloads: Array<{ imageDataUrl: string; bookTitle?: string }> = [];
    await page.route("**/api/journal/ocr", async (route) => {
      ocrCallCount++;
      const body = route.request().postDataJSON() as {
        imageDataUrl: string;
        bookTitle?: string;
      };
      ocrPayloads.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          ocrCallCount === 1
            ? { text: "Catatan malam di iPad", provider: "9router" }
            : { text: "", provider: "9router" }
        )
      });
    });

    await unlockLibrary(page);

    const createRes = await page.request.post("/api/books", {
      data: {
        title: "Safari Pen Test Book",
        authors: ["Mila"],
        status: "reading"
      }
    });
    expect(createRes.ok()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.getByRole("button", { name: "Switch to catalog index view" }).click();
    await page
      .getByRole("button", { name: "Safari Pen Test Book", exact: true })
      .click();

    const canvasArea = page.getByTestId("hybrid-journal-canvas-area");
    await expect(canvasArea).toBeVisible();

    // 1. Automatic Apple Pencil takeover while in default "Keyboard" mode (even with WebKit target locked on <textarea>!)
    await dispatchPenStroke(
      page,
      '[data-testid="hybrid-journal-canvas-area"]',
      [
        { xRel: 0.22, yRel: 0.28 },
        { xRel: 0.28, yRel: 0.29 },
        { xRel: 0.34, yRel: 0.28 }
      ],
      { pointerType: "pen", lockInitialTarget: true }
    );

    await expect(
      page.getByRole("button", { name: /^Pen to Text$/i })
    ).toHaveAttribute("aria-pressed", "true");

    // 2. Entry Header inputs remain interactive while Pen to Text is active!
    const moodInput = page.getByPlaceholder("Mood");
    await moodInput.click();
    await moodInput.fill("Calm");
    await expect(moodInput).toHaveValue("Calm");

    // 3. Cross the 650ms initial-page autosave boundary mid-stroke without losing activeStroke or pendingStrokeIds!
    await page.waitForTimeout(450);
    await dispatchPenStroke(
      page,
      '[data-testid="hybrid-journal-canvas-area"]',
      [
        { xRel: 0.38, yRel: 0.28 },
        { xRel: 0.43, yRel: 0.31 },
        { xRel: 0.49, yRel: 0.28 }
      ],
      { pointerType: "pen", stepDelayMs: 180 }
    );

    // 4. Single-tap dot (e.g. dotting an "i" or period) is preserved, while a cancelled palm contact is discarded!
    await dispatchPenStroke(
      page,
      '[data-testid="hybrid-journal-canvas-area"]',
      [{ xRel: 0.52, yRel: 0.24 }],
      { pointerType: "pen" }
    );
    await dispatchPenStroke(
      page,
      '[data-testid="hybrid-journal-canvas-area"]',
      [
        { xRel: 0.7, yRel: 0.7 },
        { xRel: 0.75, yRel: 0.74 }
      ],
      { pointerType: "touch", endWithCancel: true }
    );

    await expect(page.getByText(/3 pen strokes ready to convert/i)).toBeVisible();

    // 5. Convert batch 1 -> renders crisp OCR text at written position
    await page.getByRole("button", { name: /convert now/i }).click();
    await expect(page.getByText("Catatan malam di iPad")).toBeVisible();
    expect(ocrPayloads.length).toBe(1);
    expect(ocrPayloads[0].imageDataUrl).toMatch(/^data:image\/png;base64,/);

    // 6. Draw batch 2 returning empty OCR -> note textarea starts empty (not polluted with placeholder text) and deletes on 1st tap
    await canvasArea.scrollIntoViewIfNeeded();
    await dispatchPenStroke(
      page,
      '[data-testid="hybrid-journal-canvas-area"]',
      [
        { xRel: 0.62, yRel: 0.34 },
        { xRel: 0.74, yRel: 0.36 }
      ],
      { pointerType: "pen" }
    );
    await page.getByRole("button", { name: /convert now/i }).click();
    const noteEditor = canvasArea.locator('[data-spatial-note="true"] textarea');
    await expect(noteEditor).toBeVisible();
    await expect(noteEditor).toHaveValue("");
    await canvasArea
      .locator('[data-spatial-note="true"]')
      .nth(1)
      .getByRole("button", { name: "Delete margin note" })
      .click();
    await expect(canvasArea.locator('[data-spatial-note="true"]')).toHaveCount(1);

    guard.assertClean();
  });
});
