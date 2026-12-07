import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as authPost } from "@/app/api/auth/route";
import { GET as libraryGet } from "@/app/api/library/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as resendPost } from "@/app/api/auth/resend-verification/route";
import {
  GET as verifyEmailGet,
  POST as verifyEmailPost
} from "@/app/api/auth/verify-email/route";
import {
  createEmailVerificationToken,
  findUserByEmail,
  hashToken
} from "@/lib/auth-db";
import { resetAuthRateLimiter } from "@/lib/auth-rate-limit";
import {
  createInMemoryEmailCapture,
  sendEmail,
  setEmailTransportForTests
} from "@/lib/email";
import { openLibraryDb } from "@/lib/sqlite-store";

function extractCookieValue(
  setCookieHeader: string | null,
  name: string
): string | null {
  if (!setCookieHeader) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|,\\s*)${escaped}=([^;]+)`).exec(
    setCookieHeader
  );
  return match ? decodeURIComponent(match[1]) : null;
}

describe("email transport, signup, and email verification", () => {
  let originalCwd = process.cwd();
  let tempDir = "";
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-signup-"));
    process.chdir(tempDir);
    resetAuthRateLimiter();
    setEmailTransportForTests(null);
  });

  afterEach(() => {
    setEmailTransportForTests(null);
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("uses Resend HTTP API when RESEND_API_KEY and EMAIL_FROM are configured, logs in dev when unconfigured, and fails in production when unconfigured", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_HOST;

    // 1. Local dev console fallback
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    await sendEmail({
      to: "reader@example.com",
      subject: "Verify your email",
      html: "<p>Verify</p>",
      text: "Verify: http://localhost:3000/api/auth/verify-email?token=abc"
    });
    expect(infoSpy).toHaveBeenCalled();

    // 2. Production explicit failure when unconfigured
    (process.env as Record<string, string | undefined>).NODE_ENV =
      "production";
    await expect(
      sendEmail({
        to: "reader@example.com",
        subject: "Verify your email",
        html: "<p>Verify</p>",
        text: "Verify"
      })
    ).rejects.toThrow(/Email transport is not configured/i);

    // 3. Resend HTTP API when RESEND_API_KEY + EMAIL_FROM are set
    process.env.RESEND_API_KEY = "re_test_key_123";
    process.env.EMAIL_FROM = "Endpaper <noreply@milis-bookshelf.my.id>";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await sendEmail({
      to: "reader@example.com",
      subject: "Verify your email",
      html: "<p>Click</p>",
      text: "Click"
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer re_test_key_123"
    );
    const sentBody = JSON.parse(String(init.body));
    expect(sentBody.from).toBe("Endpaper <noreply@milis-bookshelf.my.id>");
    expect(sentBody.to).toEqual(["reader@example.com"]);
    expect(sentBody.subject).toBe("Verify your email");
  });

  it("validates signup input and rejects duplicate email or username with HTTP 409", async () => {
    const capture = createInMemoryEmailCapture();
    setEmailTransportForTests(capture.transport);

    const badEmailRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.1.0.1"
        },
        body: JSON.stringify({
          email: "not-an-email",
          password: "password-123"
        })
      })
    );
    expect(badEmailRes.status).toBe(400);

    const shortPwRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.1.0.1"
        },
        body: JSON.stringify({
          email: "valid@example.com",
          password: "short"
        })
      })
    );
    expect(shortPwRes.status).toBe(400);

    const okRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.1.0.2"
        },
        body: JSON.stringify({
          email: "Reader@Example.com",
          username: "ReaderOne",
          displayName: "Reader One",
          password: "secure-password-1"
        })
      })
    );
    expect(okRes.status).toBe(201);
    const okData = await okRes.json();
    expect(okData).toEqual({
      requiresVerification: true,
      email: "reader@example.com"
    });
    expect(capture.messages).toHaveLength(1);

    const dupEmailRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.1.0.3"
        },
        body: JSON.stringify({
          email: "reader@example.com",
          username: "otheruser",
          password: "secure-password-2"
        })
      })
    );
    expect(dupEmailRes.status).toBe(409);

    const dupUsernameRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.1.0.4"
        },
        body: JSON.stringify({
          email: "another@example.com",
          username: "readerone",
          password: "secure-password-2"
        })
      })
    );
    expect(dupUsernameRes.status).toBe(409);
  });

  it("blocks unverified login with 403, verifies link, provisions clean Personal Journal without For Mila, and rejects token replay", async () => {
    const capture = createInMemoryEmailCapture();
    setEmailTransportForTests(capture.transport);

    const regRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.2.0.1"
        },
        body: JSON.stringify({
          email: "sam@example.com",
          username: "samreader",
          displayName: "Sam",
          password: "sam-password-123"
        })
      })
    );
    expect(regRes.status).toBe(201);
    expect(capture.messages).toHaveLength(1);

    const sentMsg = capture.messages[0];
    expect(sentMsg.to).toBe("sam@example.com");
    const urlMatch = /https?:\/\/[^\s"'<>]+verify-email\?token=([a-f0-9]+)/i.exec(
      sentMsg.text
    );
    expect(urlMatch).not.toBeNull();
    const verifyUrl = urlMatch![0];
    const rawToken = urlMatch![1];

    // Token is stored hashed in DB, never plaintext
    const db = openLibraryDb();
    try {
      const user = findUserByEmail(db, "sam@example.com");
      expect(user).not.toBeNull();
      expect(user!.emailVerifiedAt).toBeNull();
      const row = db
        .prepare("SELECT token_hash FROM email_verification_tokens WHERE user_id = ?")
        .get(user!.id) as { token_hash: string };
      expect(row.token_hash).toBe(hashToken(rawToken));
      expect(row.token_hash).not.toBe(rawToken);
    } finally {
      db.close();
    }

    // Unverified sign-in is rejected with 403 EMAIL_NOT_VERIFIED
    const unverifiedLoginRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.2.0.1"
        },
        body: JSON.stringify({
          identifier: "sam@example.com",
          password: "sam-password-123"
        })
      })
    );
    expect(unverifiedLoginRes.status).toBe(403);
    const unverifiedData = await unverifiedLoginRes.json();
    expect(unverifiedData.code).toBe("EMAIL_NOT_VERIFIED");
    expect(unverifiedData.email).toBe("sam@example.com");

    // Click verification link -> redirects to / with session cookie
    const verifyRes = await verifyEmailGet(new Request(verifyUrl));
    expect(verifyRes.status).toBe(302);
    const location = verifyRes.headers.get("location") || "";
    expect(new URL(location, "http://localhost:3000").pathname).toBe("/");
    const sessionCookie = extractCookieValue(
      verifyRes.headers.get("set-cookie"),
      "endpaper_session"
    );
    expect(sessionCookie).toBeTruthy();

    // Library snapshot has only Sam's Journal, no For Mila, no starter sample books
    const libRes = await libraryGet(
      new Request("http://localhost:3000/api/library", {
        headers: {
          cookie: `endpaper_session=${encodeURIComponent(sessionCookie!)}`
        }
      })
    );
    expect(libRes.status).toBe(200);
    const snapshot = await libRes.json();
    expect(snapshot.books).toHaveLength(1);
    expect(snapshot.books[0].title).toBe("Sam's Journal");
    expect(snapshot.books[0].isPersonalJournal).toBe(true);
    expect(snapshot.books.some((b: { isBirthdayEdition?: boolean }) => b.isBirthdayEdition)).toBe(false);
    expect(snapshot.collections).toHaveLength(0);

    // Replaying the same verification token fails and redirects to /?authError=...
    const replayRes = await verifyEmailGet(new Request(verifyUrl));
    expect(replayRes.status).toBe(302);
    const replayLocation = new URL(
      replayRes.headers.get("location") || "",
      "http://localhost:3000"
    );
    expect(replayLocation.pathname).toBe("/");
    expect(replayLocation.searchParams.get("authError")).toBeTruthy();
  });

  it("rejects expired verification tokens and supports rate-limited resend-verification", async () => {
    const capture = createInMemoryEmailCapture();
    setEmailTransportForTests(capture.transport);

    await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.3.0.1"
        },
        body: JSON.stringify({
          email: "expired@example.com",
          displayName: "Elena",
          password: "elena-password-123"
        })
      })
    );

    // Insert an already-expired token directly in DB
    const db = openLibraryDb();
    try {
      const user = findUserByEmail(db, "expired@example.com")!;
      createEmailVerificationToken(db, {
        userId: user.id,
        rawToken: "expired-raw-token-123",
        expiresAt: new Date(Date.now() - 60_000).toISOString()
      });
    } finally {
      db.close();
    }

    const expiredRes = await verifyEmailPost(
      new Request("http://localhost:3000/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "expired-raw-token-123" })
      })
    );
    expect(expiredRes.status).toBe(400);

    // Neutral resend for unknown email (no email sent, 200 neutral)
    const unknownResend = await resendPost(
      new Request("http://localhost:3000/api/auth/resend-verification", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.3.0.99"
        },
        body: JSON.stringify({ email: "nobody@example.com" })
      })
    );
    expect(unknownResend.status).toBe(200);
    expect(capture.messages).toHaveLength(1); // only the initial signup email

    // Resend for unverified user sends a fresh email
    const resendRes = await resendPost(
      new Request("http://localhost:3000/api/auth/resend-verification", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.3.0.2"
        },
        body: JSON.stringify({ email: "expired@example.com" })
      })
    );
    expect(resendRes.status).toBe(200);
    expect(capture.messages).toHaveLength(2);

    // Rate limit kicks in after repeated resends from same IP/email
    let rateLimitedRes: Response | null = null;
    for (let i = 0; i < 6; i++) {
      const res = await resendPost(
        new Request("http://localhost:3000/api/auth/resend-verification", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-client-ip": "10.3.0.2"
          },
          body: JSON.stringify({ email: "expired@example.com" })
        })
      );
      if (res.status === 429) {
        rateLimitedRes = res;
        break;
      }
    }
    expect(rateLimitedRes).not.toBeNull();
    expect(rateLimitedRes!.headers.get("Retry-After")).toBeTruthy();
  });

  it("rate-limits repeated 409 duplicate email/username signup probes from the same IP", async () => {
    // Seed an existing account
    const seedRes = await registerPost(
      new Request("http://localhost:3000/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "10.4.0.1"
        },
        body: JSON.stringify({
          email: "target@example.com",
          username: "targetuser",
          password: "strong-password-123"
        })
      })
    );
    expect(seedRes.status).toBe(201);

    // Repeated 409 probes from a single attacker IP must hit HTTP 429
    let rateLimitedRes: Response | null = null;
    for (let i = 0; i < 6; i++) {
      const probeRes = await registerPost(
        new Request("http://localhost:3000/api/auth/register", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-client-ip": "10.4.0.99"
          },
          body: JSON.stringify({
            email: i % 2 === 0 ? "target@example.com" : `probe${i}@example.com`,
            username: i % 2 === 0 ? `probeuser${i}` : "targetuser",
            password: "strong-password-123"
          })
        })
      );
      if (probeRes.status === 429) {
        rateLimitedRes = probeRes;
        break;
      }
      expect(probeRes.status).toBe(409);
    }

    expect(rateLimitedRes).not.toBeNull();
    expect(rateLimitedRes!.headers.get("Retry-After")).toBeTruthy();
  });
});
