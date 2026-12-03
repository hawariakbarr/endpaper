import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as authPost, GET as authGet } from "@/app/api/auth/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as resetPasswordPost } from "@/app/api/auth/reset-password/route";
import { createUserSession } from "@/lib/auth";
import {
  createPasswordResetToken,
  createUser,
  hashPassword,
  hashToken,
  linkOAuthAccount
} from "@/lib/auth-db";
import { resetAuthRateLimiter } from "@/lib/auth-rate-limit";
import {
  createInMemoryEmailCapture,
  setEmailTransportForTests
} from "@/lib/email";
import { openLibraryDb } from "@/lib/sqlite-store";

describe("password recovery and account password management", () => {
  let originalCwd = process.cwd();
  let tempDir = "";
  const originalEnv = { ...process.env };

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-pw-"));
    process.chdir(tempDir);
    resetAuthRateLimiter();
    setEmailTransportForTests(null);
  });

  afterEach(() => {
    setEmailTransportForTests(null);
    process.env = { ...originalEnv };
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("returns uniform neutral 200 for forgot-password, sends 1-hour hashed reset token when user exists, and enforces 429 rate limiting", async () => {
    const capture = createInMemoryEmailCapture();
    setEmailTransportForTests(capture.transport);

    const db = openLibraryDb();
    const user = createUser(db, {
      email: "reader@example.com",
      username: "reader1",
      displayName: "Reader One",
      passwordHash: hashPassword("initial-secret-1"),
      emailVerifiedAt: new Date().toISOString()
    });
    db.close();

    // 1. Unknown email returns neutral 200 and sends no email
    const unknownRes = await forgotPasswordPost(
      new Request("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.10"
        },
        body: JSON.stringify({ email: "nobody@example.com" })
      })
    );
    expect(unknownRes.status).toBe(200);
    const unknownBody = (await unknownRes.json()) as {
      ok: boolean;
      message: string;
    };
    expect(unknownBody.ok).toBe(true);
    expect(capture.messages).toHaveLength(0);

    // 2. Existing email returns identical neutral 200 and sends reset email with 1-hour SHA-256 token
    const knownRes = await forgotPasswordPost(
      new Request("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.11"
        },
        body: JSON.stringify({ email: "Reader@Example.com" })
      })
    );
    expect(knownRes.status).toBe(200);
    const knownBody = (await knownRes.json()) as {
      ok: boolean;
      message: string;
    };
    expect(knownBody.ok).toBe(true);
    expect(knownBody.message).toBe(unknownBody.message);
    expect(capture.messages).toHaveLength(1);
    expect(capture.messages[0].to).toBe("reader@example.com");

    const urlMatch = /https?:\/\/[^\s"'<>]+resetToken=([a-f0-9]+)/i.exec(
      capture.messages[0].text
    );
    expect(urlMatch).not.toBeNull();
    const rawToken = decodeURIComponent(urlMatch![1]);

    // Verify SHA-256 hashed token stored with ~1 hour TTL
    const verifyDb = openLibraryDb();
    const row = verifyDb
      .prepare(
        "SELECT token_hash, user_id, expires_at, used_at FROM password_reset_tokens WHERE user_id = ?"
      )
      .get(user.id) as
      | {
          token_hash: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;
    verifyDb.close();

    expect(row).toBeDefined();
    expect(row!.token_hash).toBe(hashToken(rawToken));
    expect(row!.token_hash).not.toBe(rawToken);
    expect(row!.used_at).toBeNull();
    const ttlMs = new Date(row!.expires_at).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(55 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(60 * 60 * 1000 + 5000);

    // 3. Rate limit returns 429 after repeated requests
    let blockedStatus = 0;
    for (let i = 0; i < 6; i++) {
      const res = await forgotPasswordPost(
        new Request("http://localhost:3000/api/auth/forgot-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-client-ip": "203.0.113.12"
          },
          body: JSON.stringify({ email: "ratelimit@example.com" })
        })
      );
      if (res.status === 429) {
        blockedStatus = res.status;
        expect(res.headers.get("Retry-After")).toBeTruthy();
        break;
      }
    }
    expect(blockedStatus).toBe(429);
  });

  it("resets password with valid token, updates scrypt hash, revokes all active sessions, and rejects replay or expired tokens", async () => {
    const capture = createInMemoryEmailCapture();
    setEmailTransportForTests(capture.transport);

    const db = openLibraryDb();
    const user = createUser(db, {
      email: "resetme@example.com",
      username: "resetme",
      displayName: "Reset Me",
      passwordHash: hashPassword("old-password-1"),
      emailVerifiedAt: new Date().toISOString()
    });
    db.close();

    // Sign in on two devices to create 2 active auth_sessions
    const login1 = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.20"
        },
        body: JSON.stringify({
          identifier: "resetme@example.com",
          password: "old-password-1"
        })
      })
    );
    expect(login1.status).toBe(200);
    const cookie1 = login1.headers.get("set-cookie")!.split(";")[0];

    const login2 = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.21"
        },
        body: JSON.stringify({
          identifier: "resetme",
          password: "old-password-1"
        })
      })
    );
    expect(login2.status).toBe(200);
    const cookie2 = login2.headers.get("set-cookie")!.split(";")[0];

    // Request password reset
    const forgotRes = await forgotPasswordPost(
      new Request("http://localhost:3000/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.22"
        },
        body: JSON.stringify({ email: "resetme@example.com" })
      })
    );
    expect(forgotRes.status).toBe(200);
    const urlMatch = /resetToken=([a-f0-9]+)/i.exec(capture.messages[0].text);
    expect(urlMatch).not.toBeNull();
    const rawToken = decodeURIComponent(urlMatch![1]);

    // Reject short password (< 8 chars)
    const shortRes = await resetPasswordPost(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: rawToken, password: "short" })
      })
    );
    expect(shortRes.status).toBe(400);

    // Valid reset succeeds
    const resetRes = await resetPasswordPost(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: rawToken,
          password: "brand-new-password-99"
        })
      })
    );
    expect(resetRes.status).toBe(200);

    // Both old sessions are revoked
    const auth1 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: cookie1 }
      })
    );
    expect(((await auth1.json()) as { authenticated: boolean }).authenticated).toBe(false);

    const auth2 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: cookie2 }
      })
    );
    expect(((await auth2.json()) as { authenticated: boolean }).authenticated).toBe(false);

    // Replay of the same token fails with 400
    const replayRes = await resetPasswordPost(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: rawToken,
          password: "another-password-99"
        })
      })
    );
    expect(replayRes.status).toBe(400);

    // Expired token fails with 400
    const expiredDb = openLibraryDb();
    createPasswordResetToken(expiredDb, {
      userId: user.id,
      rawToken: "expired-reset-token-123",
      expiresAt: new Date(Date.now() - 60_000).toISOString()
    });
    expiredDb.close();

    const expiredRes = await resetPasswordPost(
      new Request("http://localhost:3000/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: "expired-reset-token-123",
          password: "another-password-99"
        })
      })
    );
    expect(expiredRes.status).toBe(400);

    // Old password fails; new password succeeds
    const oldLoginRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.23"
        },
        body: JSON.stringify({
          identifier: "resetme@example.com",
          password: "old-password-1"
        })
      })
    );
    expect(oldLoginRes.status).toBe(401);

    const newLoginRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.24"
        },
        body: JSON.stringify({
          identifier: "resetme@example.com",
          password: "brand-new-password-99"
        })
      })
    );
    expect(newLoginRes.status).toBe(200);
  });

  it("supports authenticated change-password (requiring current password) and initial set-password for Google-only users", async () => {
    // 1. Unauthenticated request returns 401
    const unauthRes = await changePasswordPost(
      new Request("http://localhost:3000/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: "anything",
          newPassword: "new-password-123"
        })
      })
    );
    expect(unauthRes.status).toBe(401);

    // 2. Password user must supply valid currentPassword
    const db = openLibraryDb();
    createUser(db, {
      email: "pwuser@example.com",
      username: "pwuser",
      displayName: "PW User",
      passwordHash: hashPassword("current-secret-1"),
      emailVerifiedAt: new Date().toISOString()
    });
    const googleUser = createUser(db, {
      email: "googleonly@example.com",
      username: "googleonly",
      displayName: "Google Only",
      passwordHash: null,
      emailVerifiedAt: new Date().toISOString()
    });
    linkOAuthAccount(db, {
      userId: googleUser.id,
      provider: "google",
      providerAccountId: "google-sub-999",
      providerEmail: "googleonly@example.com"
    });
    const googleSession = createUserSession(db, googleUser.id);
    db.close();

    const pwLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.30"
        },
        body: JSON.stringify({
          identifier: "pwuser@example.com",
          password: "current-secret-1"
        })
      })
    );
    expect(pwLogin.status).toBe(200);
    const pwCookie = pwLogin.headers.get("set-cookie")!.split(";")[0];

    // Wrong current password -> 401 (or 400)
    const wrongCurrentRes = await changePasswordPost(
      new Request("http://localhost:3000/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: pwCookie
        },
        body: JSON.stringify({
          currentPassword: "wrong-password",
          newPassword: "rotated-secret-2"
        })
      })
    );
    expect([400, 401]).toContain(wrongCurrentRes.status);

    // Valid current password -> 200
    const changeRes = await changePasswordPost(
      new Request("http://localhost:3000/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: pwCookie
        },
        body: JSON.stringify({
          currentPassword: "current-secret-1",
          newPassword: "rotated-secret-2"
        })
      })
    );
    expect(changeRes.status).toBe(200);
    const changeBody = (await changeRes.json()) as {
      ok: boolean;
      hasPassword: boolean;
    };
    expect(changeBody.ok).toBe(true);
    expect(changeBody.hasPassword).toBe(true);

    // Verify rotated password works for login
    const rotatedLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.31"
        },
        body: JSON.stringify({
          identifier: "pwuser@example.com",
          password: "rotated-secret-2"
        })
      })
    );
    expect(rotatedLogin.status).toBe(200);

    // 3. Google-only user (hasPassword === false) can set initial password without currentPassword
    const googleCookie = `${googleSession.cookieOptions.name}=${encodeURIComponent(googleSession.rawToken)}`;
    const setRes = await changePasswordPost(
      new Request("http://localhost:3000/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: googleCookie
        },
        body: JSON.stringify({
          newPassword: "initial-google-pw-88"
        })
      })
    );
    expect(setRes.status).toBe(200);
    const setBody = (await setRes.json()) as {
      ok: boolean;
      hasPassword: boolean;
    };
    expect(setBody.ok).toBe(true);
    expect(setBody.hasPassword).toBe(true);

    // Session status now reports hasPassword === true and password login works
    const statusRes = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: googleCookie }
      })
    );
    const statusBody = (await statusRes.json()) as {
      authenticated: boolean;
      user: { hasPassword: boolean; googleConnected: boolean };
    };
    expect(statusBody.authenticated).toBe(true);
    expect(statusBody.user.hasPassword).toBe(true);
    expect(statusBody.user.googleConnected).toBe(true);

    const googlePwLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.32"
        },
        body: JSON.stringify({
          identifier: "googleonly",
          password: "initial-google-pw-88"
        })
      })
    );
    expect(googlePwLogin.status).toBe(200);
  });

  it("keeps forgot-password and resend-verification neutral 200 even if outbound email fails", async () => {
    const db = openLibraryDb();
    try {
      createUser(db, {
        email: "failing-mail@example.com",
        displayName: "Mail User",
        passwordHash: hashPassword("secret-pass-1"),
        emailVerifiedAt: null
      });
    } finally {
      db.close();
    }

    setEmailTransportForTests(async () => {
      throw new Error("Simulated email transport outage");
    });

    const { POST: resendPost } = await import("@/app/api/auth/resend-verification/route");
    const forgotRes = await forgotPasswordPost(
      new Request("https://milis-bookshelf.my.id/api/auth/forgot-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.55"
        },
        body: JSON.stringify({ email: "failing-mail@example.com" })
      })
    );
    expect(forgotRes.status).toBe(200);

    const resendRes = await resendPost(
      new Request("https://milis-bookshelf.my.id/api/auth/resend-verification", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.56"
        },
        body: JSON.stringify({ email: "failing-mail@example.com" })
      })
    );
    expect(resendRes.status).toBe(200);
  });
});
