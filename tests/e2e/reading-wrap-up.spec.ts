import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  createDataSnapshotLifecycle,
  unlockLibrary
} from "./helpers";

const lifecycle = createDataSnapshotLifecycle();

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function shiftDays(base: Date, deltaDays: number): string {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
  return toLocalIsoDate(copy);
}

async function openWrapUpFromNav(page: Page) {
  const btn = page.getByRole("button", { name: /Open reading wrap-up/i });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.getByTestId("wrap-up-modal")).toBeVisible();
}

test.describe.serial("Reading Wrap-Up Story Deck, Overview & 1080x1920 PNG Export", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("seeds library data, navigates all 6 Story slides, switches themes & periods, persists goal in Overview, and exports 1080x1920 PNGs", async ({
    page
  }, testInfo) => {
    const guard = attachRuntimeGuards(page);
    await unlockLibrary(page);

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const todayIso = toLocalIsoDate(now);
    const monthStartIso = `${currentYear}-${pad2(currentMonth)}-01`;
    const prevMonthSameYearIso =
      currentMonth > 1
        ? `${currentYear}-${pad2(currentMonth - 1)}-15`
        : `${currentYear}-01-01`;
    const prevYearIso = `${currentYear - 1}-08-15`;

    const createBook = async (payload: Record<string, unknown>) => {
      const res = await page.request.post("/api/books", { data: payload });
      expect(res.status()).toBe(201);
      const body = (await res.json()) as { book: { id: string } };
      return body.book.id;
    };

    const book1Id = await createBook({
      title: "The Quiet Archive",
      authors: ["Elena Vance"],
      genre: "Literary Fiction",
      categories: ["Literary Fiction"],
      pageCount: 412,
      currentPage: 412,
      status: "finished",
      rating: 5,
      isFavorite: true,
      spineColor: "#2B4C7E",
      startedAt: monthStartIso,
      finishedAt: todayIso
    });

    const book2Id = await createBook({
      title: "Notes from a Greenhouse",
      authors: ["Clara Lin"],
      genre: "Essays",
      categories: ["Essays"],
      pageCount: 168,
      currentPage: 168,
      status: "finished",
      rating: 4,
      isFavorite: false,
      spineColor: "#8C4A32",
      startedAt: monthStartIso,
      finishedAt: todayIso
    });

    await createBook({
      title: "Stillness & Margin",
      authors: ["Julian Ward"],
      genre: "Poetry",
      categories: ["Poetry"],
      pageCount: 240,
      currentPage: 240,
      status: "finished",
      rating: 4,
      spineColor: "#3D5A45",
      startedAt: prevMonthSameYearIso,
      finishedAt: prevMonthSameYearIso
    });

    await createBook({
      title: "Cartography of Dusk",
      authors: ["M. Solis"],
      genre: "Historical",
      categories: ["Historical"],
      pageCount: 320,
      currentPage: 145,
      status: "reading",
      spineColor: "#5C4738",
      startedAt: monthStartIso
    });

    await createBook({
      title: "Winter Almanac",
      authors: ["Nora Bell"],
      genre: "Non-Fiction",
      categories: ["Non-Fiction"],
      pageCount: 290,
      currentPage: 290,
      status: "finished",
      rating: 5,
      spineColor: "#2F4858",
      startedAt: prevYearIso,
      finishedAt: prevYearIso
    });

    const sessionPayloads = [
      {
        bookId: book1Id,
        sessionDate: todayIso,
        pagesDelta: 48,
        durationSeconds: 3600,
        note: "Wrap-up morning sitting"
      },
      {
        bookId: book2Id,
        sessionDate: shiftDays(now, -1),
        pagesDelta: 36,
        durationSeconds: 2400,
        note: "Wrap-up evening sitting"
      },
      {
        bookId: book1Id,
        sessionDate: shiftDays(now, -2),
        pagesDelta: 30,
        durationSeconds: 1800,
        note: "Wrap-up late reading"
      }
    ];
    for (const s of sessionPayloads) {
      const res = await page.request.post("/api/sessions", { data: s });
      expect(res.status()).toBe(201);
    }

    const ann1Res = await page.request.post(
      `/api/books/${encodeURIComponent(book1Id)}/annotations`,
      {
        data: {
          format: "epub",
          color: "amber",
          style: "highlight",
          text: "We read in order to notice what the quiet light leaves behind.",
          location: "Chapter III · p. 84",
          cfiRange: "epubcfi(/6/4!/4/2/2,/1:0,/1:28)",
          notes: [{ text: "Keep this line for winter." }]
        }
      }
    );
    expect(ann1Res.status()).toBe(201);

    const ann2Res = await page.request.post(
      `/api/books/${encodeURIComponent(book2Id)}/annotations`,
      {
        data: {
          format: "epub",
          color: "cobalt",
          style: "underline",
          text: "Every quiet room holds the echo of its favorite books.",
          location: "Chapter VII · p. 142",
          cfiRange: "epubcfi(/6/6!/4/2/2,/1:0,/1:24)"
        }
      }
    );
    expect(ann2Res.status()).toBe(201);

    await page.reload({ waitUntil: "load" });
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    await openWrapUpFromNav(page);
    const modal = page.getByTestId("wrap-up-modal");
    await expect(modal).toContainText(`${currentYear} Year in Review`);

    const downloadAndVerifyPng = async (saveName?: string) => {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        modal.getByTestId("wrap-up-export-png").click()
      ]);
      const filePath = await download.path();
      expect(filePath).toBeTruthy();
      const bytes = fs.readFileSync(filePath!);
      const dims = readPngDimensions(bytes);
      expect(dims).toEqual({ width: 1080, height: 1920 });
      expect(bytes.length).toBeGreaterThan(15_000);

      const debugDir = process.env.WRAP_UP_DEBUG_DIR;
      if (saveName && debugDir && testInfo.project.name === "desktop-chromium") {
        fs.mkdirSync(debugDir, { recursive: true });
        fs.writeFileSync(path.join(debugDir, saveName), bytes);
      }
    };

    // Pause auto-play so slide stepping assertions stay deterministic, then verify theme defaults to Wrapped
    const autoplayToggle = modal.getByTestId("wrap-up-autoplay-toggle");
    await expect(autoplayToggle).toBeVisible();
    await autoplayToggle.click();

    const themeToggle = modal.getByTestId("wrap-up-theme-toggle");
    await expect(themeToggle).toContainText("Wrapped");

    // Slide 1: Opening (Wrapped vibrant theme)
    const slide1 = modal.getByTestId("wrap-up-slide-opening");
    await expect(slide1).toBeVisible();
    await expect(slide1).toContainText(/BOOK(S)? FINISHED/i);
    await expect(slide1).toContainText(/Pages turned/i);
    await expect(slide1).toContainText(/YEARLY GOAL/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 1 Opening");
    await downloadAndVerifyPng("wrap-up-vibrant-1-opening.png");

    // Slide 2: Reading Aura, Persona & Genres (Wrapped vibrant theme)
    await modal.getByTestId("wrap-up-next-slide").click();
    const slide2 = modal.getByTestId("wrap-up-slide-persona");
    await expect(slide2).toBeVisible();
    await expect(slide2).toContainText(/READING PERSONA/i);
    await expect(slide2).toContainText(/TOP GENRES/i);
    await expect(slide2).toContainText(/Literary Fiction/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 2 Persona");
    await downloadAndVerifyPng("wrap-up-vibrant-2-persona.png");

    // Slide 3: Bookshelf Mosaic & Standouts
    await modal.getByTestId("wrap-up-next-slide").click();
    const slide3 = modal.getByTestId("wrap-up-slide-mosaic");
    await expect(slide3).toBeVisible();
    await expect(slide3).toContainText(/THE BOOKSHELF MOSAIC/i);
    await expect(slide3).toContainText("The Quiet Archive");
    await expect(slide3).toContainText("Notes from a Greenhouse");
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 3 Mosaic");

    // Slide 4: Rhythm & Peak
    await modal.getByTestId("wrap-up-next-slide").click();
    const slide4 = modal.getByTestId("wrap-up-slide-rhythm");
    await expect(slide4).toBeVisible();
    await expect(slide4).toContainText(/READING RHYTHM & PEAK/i);
    await expect(slide4).toContainText(/STREAK/i);
    await expect(slide4).toContainText(/PACE/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 4 Rhythm");

    // Slide 5: Lines You Kept (and cycle kept lines)
    await modal.getByTestId("wrap-up-next-slide").click();
    const slide5 = modal.getByTestId("wrap-up-slide-lines");
    await expect(slide5).toBeVisible();
    await expect(slide5).toContainText(/LINES YOU KEPT/i);
    await expect(slide5).toContainText(
      /We read in order to notice what the quiet light leaves behind|Every quiet room holds the echo of its favorite books/i
    );
    const cycleBtn = modal.getByTestId("wrap-up-cycle-line");
    await expect(cycleBtn).toContainText(/Next line \(1\/\d+\)/);
    await cycleBtn.click();
    await expect(cycleBtn).toContainText(/Next line \(2\/\d+\)/);
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 5 Lines");

    // Slide 6: Final Wrap-Up Poster (Wrapped vibrant PNG export + cycle Paper & Night themes)
    await modal.getByTestId("wrap-up-next-slide").click();
    const slide6 = modal.getByTestId("wrap-up-slide-poster");
    await expect(slide6).toBeVisible();
    await expect(slide6).toContainText(/KEEPSAKE POSTER/i);
    await expect(slide6).toContainText(/TOP GENRE/i);
    await expect(slide6).toContainText(/READING PERSONA/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 6 Poster Wrapped");
    await downloadAndVerifyPng("wrap-up-vibrant-6-poster.png");

    // Cycle themes: Wrapped -> Paper -> Night -> Wrapped
    await themeToggle.click();
    await expect(themeToggle).toContainText("Paper");
    await expect(modal.locator("[data-theme='paper']")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 6 Poster Paper");

    await themeToggle.click();
    await expect(themeToggle).toContainText("Night");
    await expect(modal.locator("[data-theme='night']")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Wrap-Up Slide 6 Poster Night");
    await downloadAndVerifyPng("wrap-up-slide-6-poster-night.png");

    await themeToggle.click();
    await expect(themeToggle).toContainText("Wrapped");

    // Switch Period: Month -> All Time -> Year
    const periodGroup = modal.getByRole("group", {
      name: "Wrap-up period type"
    });
    await periodGroup.getByRole("button", { name: "Month", exact: true }).click();
    await expect(slide6).toContainText(/Monthly Wrap-Up/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up Month period");

    await periodGroup
      .getByRole("button", { name: "All Time", exact: true })
      .click();
    await expect(modal).toContainText("All-Time Shelf");
    await expect(slide6).toContainText(/Complete Archive/i);
    await assertNoHorizontalOverflow(page, "Wrap-Up All Time period");

    await periodGroup.getByRole("button", { name: "Year", exact: true }).click();
    await expect(modal).toContainText(`${currentYear} Year in Review`);

    // Switch to Overview mode, update Yearly Goal, reload, and verify persistence
    await modal.getByTestId("wrap-up-mode-overview").click();
    const overview = modal.getByTestId("wrap-up-overview");
    await expect(overview).toBeVisible();
    await expect(overview.getByTestId("wrap-up-aura-banner")).toBeVisible();
    await expect(overview).toContainText("The Quiet Archive");
    await assertNoHorizontalOverflow(page, "Wrap-Up Overview");

    const goalSaved = page.waitForResponse(
      (r) =>
        r.url().includes("/api/library") &&
        r.request().method() === "PATCH" &&
        r.status() === 200
    );
    await overview.getByTestId("wrap-up-goal-input").fill("24");
    await overview.getByRole("button", { name: "Save Goal" }).click();
    await goalSaved;
    await expect(overview).toContainText(/of 24 books/i);

    await modal.getByRole("button", { name: "Close reading wrap-up" }).click();
    await expect(modal).toBeHidden();

    // Reload and confirm updated Yearly Goal persisted
    await page.reload({ waitUntil: "load" });
    await openWrapUpFromNav(page);
    await modal.getByTestId("wrap-up-mode-overview").click();
    await expect(modal.getByTestId("wrap-up-overview")).toContainText(
      /of 24 books/i
    );
    await expect(modal.getByTestId("wrap-up-goal-input")).toHaveValue("24");

    await modal.getByRole("button", { name: "Close reading wrap-up" }).click();
    guard.assertClean();
  });
});
