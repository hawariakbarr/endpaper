import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  E2E_EMAIL_CAPTURE_FILE,
  assertNoHorizontalOverflow,
  assertNoOverlap,
  attachRuntimeGuards,
  createDataSnapshotLifecycle
} from "./helpers";

interface CapturedEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  capturedAt: string;
}

const lifecycle = createDataSnapshotLifecycle();

function readCapturedEmails(): CapturedEmail[] {
  if (!fs.existsSync(E2E_EMAIL_CAPTURE_FILE)) return [];
  const raw = fs.readFileSync(E2E_EMAIL_CAPTURE_FILE, "utf8").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CapturedEmail);
}

async function waitForCapturedLink(
  recipientEmail: string,
  subjectPart: string,
  afterCount: number
): Promise<{ url: string; totalCount: number }> {
  let matched: CapturedEmail | undefined;
  let totalCount = afterCount;

  await expect
    .poll(
      () => {
        const all = readCapturedEmails();
        totalCount = all.length;
        matched = all
          .slice(afterCount)
          .reverse()
          .find(
            (m) =>
              m.to.toLowerCase() === recipientEmail.toLowerCase() &&
              m.subject.toLowerCase().includes(subjectPart.toLowerCase())
          );
        return Boolean(matched);
      },
      { timeout: 10_000, intervals: [100, 200, 400] }
    )
    .toBe(true);

  const urlMatch = matched!.text.match(/https?:\/\/[^\s]+/);
  expect(urlMatch, `Expected link in email text: ${matched!.text}`).not.toBeNull();
  return { url: urlMatch![0], totalCount };
}

async function openAccountModal(page: Page) {
  const desktopBtn = page.getByTestId("desktop-account-btn");
  const mobileBtn = page.getByTestId("mobile-account-btn");
  if (await desktopBtn.isVisible().catch(() => false)) {
    await desktopBtn.click();
  } else {
    await mobileBtn.click();
  }
  await expect(page.locator("#account-modal-title")).toBeVisible();
}

async function signUpAndVerify(
  page: Page,
  user: {
    email: string;
    displayName: string;
    username: string;
    password: string;
  }
) {
  const beforeCount = readCapturedEmails().length;
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: /create account/i }).click();
  await page.locator("#signup-email").fill(user.email);
  await page.locator("#signup-display-name").fill(user.displayName);
  await page.locator("#signup-username").fill(user.username);
  await page.locator("#signup-password").fill(user.password);
  await page.getByRole("button", { name: /create account/i }).click();

  await expect(page.getByText(/check your inbox/i)).toBeVisible();
  const { url } = await waitForCapturedLink(user.email, "verify", beforeCount);

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
    timeout: 15_000
  });
}

test.describe.serial("Multi-User Auth, Isolation & Responsive E2E", () => {
  test.beforeAll(() => lifecycle.beforeAll());
  test.afterAll(() => lifecycle.afterAll());

  test("1. Sign Up -> verify email -> clean Shelf View with personalized journal and hidden Birthday Note -> cross-user book isolation", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);

    // Register and verify User A
    await signUpAndVerify(page, {
      email: "alice@example.com",
      displayName: "Alice",
      username: "alice",
      password: "AlicePassword123!"
    });

    // Clean Shelf View: Alice's Journal present, For Mila absent, Birthday Note hidden
    await expect(
      page.getByRole("button", { name: /Open birthday note/i })
    ).toHaveCount(0);
    await expect(
      page.locator(".shelf-cap-title", { hasText: "Alice's Journal" })
    ).toBeVisible();
    await expect(page.getByText("For Mila")).toHaveCount(0);

    // Add a book as User A
    const createRes = await page.request.post("/api/books", {
      data: {
        title: "Alice Private Folio",
        authors: ["Alice Author"],
        genre: "Literary Fiction",
        pageCount: 240,
        status: "reading",
        spineColor: "#263B59"
      }
    });
    expect(createRes.status()).toBe(201);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible();

    const aliceLibRes = await page.request.get("/api/library");
    expect(aliceLibRes.status()).toBe(200);
    const aliceLibBody = (await aliceLibRes.json()) as {
      books: Array<{ title: string }>;
    };
    expect(aliceLibBody.books.some((b) => b.title === "Alice Private Folio")).toBe(
      true
    );

    // Sign out via AccountModal
    await openAccountModal(page);
    await page.getByRole("button", { name: /^sign out$/i }).click();
    await expect(page.locator("#auth-identifier")).toBeVisible({
      timeout: 15_000
    });

    // Register and verify User B
    await signUpAndVerify(page, {
      email: "bob@example.com",
      displayName: "Bob",
      username: "bob",
      password: "BobPassword123!"
    });

    await expect(
      page.locator(".shelf-cap-title", { hasText: "Bob's Journal" })
    ).toBeVisible();
    await expect(page.getByText("Alice's Journal")).toHaveCount(0);
    await expect(page.getByText("Alice Private Folio")).toHaveCount(0);

    const bobLibRes = await page.request.get("/api/library");
    expect(bobLibRes.status()).toBe(200);
    const bobLibBody = (await bobLibRes.json()) as {
      books: Array<{ title: string }>;
    };
    expect(bobLibBody.books.some((b) => b.title === "Alice Private Folio")).toBe(
      false
    );
    expect(bobLibBody.books.some((b) => b.title === "Bob's Journal")).toBe(true);

    // Sign out User B so Test 2 starts on AuthGate
    await openAccountModal(page);
    await page.getByRole("button", { name: /^sign out$/i }).click();
    await expect(page.locator("#auth-identifier")).toBeVisible();

    guard.assertClean();
  });

  test("2. Forgot Password -> Reset Password -> Sign In -> AccountModal Change Password and Sign Out", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const beforeCount = readCapturedEmails().length;

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /forgot password\?/i }).click();
    await page.locator("#forgot-email").fill("alice@example.com");
    await page.getByRole("button", { name: /send reset link/i }).click();
    await expect(page.locator("form [role='status']")).toBeVisible();

    const { url: resetUrl } = await waitForCapturedLink(
      "alice@example.com",
      "reset",
      beforeCount
    );

    await page.goto(resetUrl, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#reset-password")).toBeVisible();
    await page.locator("#reset-password").fill("AliceReset456!");
    await page.locator("#reset-confirm-password").fill("AliceReset456!");
    await page.getByRole("button", { name: /^reset password$/i }).click();

    await expect(page.locator("form [role='status']")).toContainText(
      /password has been reset/i
    );

    // Sign in with new password
    await page.locator("#auth-identifier").fill("alice@example.com");
    await page.locator("#auth-password").fill("AliceReset456!");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
      timeout: 15_000
    });

    // Change Password in AccountModal
    await openAccountModal(page);
    await page.locator("#account-current-password").fill("AliceReset456!");
    await page.locator("#account-new-password").fill("AliceFinal789!");
    await page.locator("#account-confirm-password").fill("AliceFinal789!");
    await page.getByRole("button", { name: /update password/i }).click();
    await expect(page.locator("form [role='status']")).toContainText(
      /password updated/i
    );

    // Sign Out and verify the new password works
    await page.getByRole("button", { name: /^sign out$/i }).click();
    await expect(page.locator("#auth-identifier")).toBeVisible();

    await page.locator("#auth-identifier").fill("alice");
    await page.locator("#auth-password").fill("AliceFinal789!");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
      timeout: 15_000
    });

    guard.assertClean();
  });

  test("3. AuthGate and AccountModal have zero horizontal overflow and zero overlap across desktop, mobile portrait, and phone landscape (780x360)", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    const viewports = [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile-portrait", width: 360, height: 780 },
      { name: "phone-landscape", width: 780, height: 360 }
    ];

    // Check AuthGate across all 3 viewports
    await page.goto("/", { waitUntil: "domcontentloaded" });
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(150);

      await assertNoHorizontalOverflow(page, `AuthGate Sign In (${vp.name})`);
      const tablist = page.getByRole("tablist", { name: /authentication mode/i });
      const identifier = page.locator("#auth-identifier");
      const password = page.locator("#auth-password");
      const signInBtn = page.getByRole("button", { name: /^sign in$/i });

      await assertNoOverlap(tablist, identifier, `AuthGate tablist vs identifier (${vp.name})`);
      await assertNoOverlap(identifier, password, `AuthGate identifier vs password (${vp.name})`);
      await assertNoOverlap(password, signInBtn, `AuthGate password vs submit (${vp.name})`);

      await page.getByRole("tab", { name: /create account/i }).click();
      await assertNoHorizontalOverflow(page, `AuthGate Sign Up (${vp.name})`);
      await page.getByRole("tab", { name: /sign in/i }).click();
    }

    // Sign in and check AccountModal across all 3 viewports
    await page.locator("#auth-identifier").fill("alice");
    await page.locator("#auth-password").fill("AliceFinal789!");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
      timeout: 15_000
    });

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(150);
      await openAccountModal(page);
      await assertNoHorizontalOverflow(page, `AccountModal (${vp.name})`);

      const modalTitle = page.locator("#account-modal-title");
      const updatePwBtn = page.getByRole("button", { name: /update password/i });
      const signOutBtn = page.getByRole("button", { name: /^sign out$/i });
      await assertNoOverlap(modalTitle, updatePwBtn, `AccountModal title vs updatePw (${vp.name})`);
      await assertNoOverlap(updatePwBtn, signOutBtn, `AccountModal updatePw vs signOut (${vp.name})`);

      await page.getByRole("button", { name: /close account modal/i }).click();
      await expect(page.locator("#account-modal-title")).toBeHidden();
    }

    guard.assertClean();
  });

  test("4. Updating display name updates header immediately without manual refresh", async ({
    page
  }) => {
    const guard = attachRuntimeGuards(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    await page.locator("#auth-identifier").fill("alice");
    await page.locator("#auth-password").fill("AliceFinal789!");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page.getByTestId("bookshelf-3d")).toBeVisible({
      timeout: 15_000
    });

    await openAccountModal(page);
    await page.getByRole("button", { name: /^edit$/i }).click();
    await page.locator("#account-display-name").fill("Alice Updated");
    await page.getByRole("button", { name: /save profile/i }).click();

    await expect(page.locator("[role='status']")).toContainText(/profile updated/i);
    await expect(page.getByTestId("desktop-account-btn")).toContainText("Alice Updated");
    await expect(page.getByTestId("desktop-account-btn")).toHaveAttribute(
      "title",
      "Alice Updated"
    );

    guard.assertClean();
  });
});
