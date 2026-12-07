import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DELETE as authDelete,
  GET as authGet,
  PATCH as authPatch,
  POST as authPost
} from "@/app/api/auth/route";
import {
  DELETE as sessionsDelete,
  GET as sessionsGet
} from "@/app/api/auth/sessions/route";
import {
  computeSlidingSessionExpiry,
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_ABSOLUTE_MAX_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  SHORT_SESSION_TTL_SECONDS
} from "@/lib/auth";
import { createUser, hashPassword, hashToken } from "@/lib/auth-db";
import { resetAuthRateLimiter } from "@/lib/auth-rate-limit";
import { openLibraryDb } from "@/lib/sqlite-store";

function extractCookieValue(setCookieHeader: string | null, name: string): string | null {
  if (!setCookieHeader) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|,\\s*)${escaped}=([^;]+)`).exec(setCookieHeader);
  return match ? decodeURIComponent(match[1]) : null;
}

describe("auth route: password sign-in, DB-backed sessions, rate limiting, and sign-out", () => {
  let originalCwd = process.cwd();
  let tempDir = "";
  const originalEnv = { ...process.env };

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-auth-"));
    process.chdir(tempDir);
    resetAuthRateLimiter();
    process.env.OWNER_EMAIL = "mila@endpaper.local";
    process.env.OWNER_USERNAME = "mila";
    process.env.OWNER_PASSWORD = "correct-horse-battery";
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    process.env = { ...originalEnv };
    resetAuthRateLimiter();
  });

  it("GET /api/auth returns HTTP 200 with unauthenticated status and googleEnabled flag", async () => {
    const res = await authGet(new Request("http://localhost:3000/api/auth"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      authenticated: false,
      user: null,
      session: null,
      googleEnabled: false
    });
  });

  it("POST /api/auth signs in with email or username, stores only SHA-256 session hash, and sets HttpOnly cookie", async () => {
    const loginEmailRes = await authPost(
      new Request("https://milis-bookshelf.my.id/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.10",
          "x-forwarded-proto": "https"
        },
        body: JSON.stringify({
          identifier: "MILA@endpaper.local",
          password: "correct-horse-battery"
        })
      })
    );

    expect(loginEmailRes.status).toBe(200);
    const loginJson = await loginEmailRes.json();
    expect(loginJson.authenticated).toBe(true);
    expect(loginJson.user).toMatchObject({
      email: "mila@endpaper.local",
      username: "mila",
      displayName: "Mila",
      isOwner: true,
      hasPassword: true,
      googleConnected: false
    });

    const setCookie = loginEmailRes.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie?.toLowerCase()).toContain("samesite=lax");
    expect(setCookie).toContain("Secure");
    const rawToken = extractCookieValue(setCookie, "endpaper_session");
    expect(rawToken).toBeTruthy();

    const db = openLibraryDb();
    try {
      const byRaw = db
        .prepare("SELECT * FROM auth_sessions WHERE token_hash = ?")
        .get(rawToken!);
      expect(byRaw).toBeUndefined();

      const byHash = db
        .prepare("SELECT * FROM auth_sessions WHERE token_hash = ?")
        .get(hashToken(rawToken!)) as { user_id: string } | undefined;
      expect(byHash).toBeDefined();
      expect(byHash?.user_id).toBe(loginJson.user.id);
    } finally {
      db.close();
    }

    const statusRes = await authGet(
      new Request("https://milis-bookshelf.my.id/api/auth", {
        headers: { cookie: `endpaper_session=${rawToken}` }
      })
    );
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.authenticated).toBe(true);
    expect(statusJson.user.id).toBe(loginJson.user.id);

    const loginUsernameRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "203.0.113.11"
        },
        body: JSON.stringify({
          identifier: "mila",
          password: "correct-horse-battery"
        })
      })
    );
    expect(loginUsernameRes.status).toBe(200);
  });

  it("rejects wrong password or unknown identifier with identical generic 401 and throttles by IP and identifier", async () => {
    const unknownRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "198.51.100.1" },
        body: JSON.stringify({ identifier: "nobody@example.com", password: "wrong-password" })
      })
    );
    const wrongPwRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "198.51.100.2" },
        body: JSON.stringify({ identifier: "mila@endpaper.local", password: "wrong-password" })
      })
    );

    expect(unknownRes.status).toBe(401);
    expect(wrongPwRes.status).toBe(401);
    const unknownBody = await unknownRes.json();
    const wrongPwBody = await wrongPwRes.json();
    expect(unknownBody.error).toBe(wrongPwBody.error);

    for (let i = 0; i < 4; i++) {
      await authPost(
        new Request("http://localhost:3000/api/auth", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-client-ip": `198.51.100.${10 + i}`
          },
          body: JSON.stringify({ identifier: "MILA@endpaper.local", password: "wrong-password" })
        })
      );
    }

    const throttledByIdent = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "198.51.100.99" },
        body: JSON.stringify({ identifier: "mila@endpaper.local", password: "correct-horse-battery" })
      })
    );
    expect(throttledByIdent.status).toBe(429);
    expect(Number(throttledByIdent.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("blocks unverified password user with HTTP 403 EMAIL_NOT_VERIFIED", async () => {
    const db = openLibraryDb();
    try {
      createUser(db, {
        email: "alex@example.com",
        username: "alex",
        displayName: "Alex",
        passwordHash: hashPassword("secret-pass-123"),
        emailVerifiedAt: null
      });
    } finally {
      db.close();
    }

    const res = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "203.0.113.55" },
        body: JSON.stringify({ identifier: "alex", password: "secret-pass-123" })
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("EMAIL_NOT_VERIFIED");
    expect(json.email).toBe("alex@example.com");
  });

  it("DELETE /api/auth revokes current session and ?all=true revokes all sessions for that user", async () => {
    const login1 = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "203.0.113.20" },
        body: JSON.stringify({ identifier: "mila", password: "correct-horse-battery" })
      })
    );
    const login2 = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "203.0.113.21" },
        body: JSON.stringify({ identifier: "mila", password: "correct-horse-battery" })
      })
    );
    const token1 = extractCookieValue(login1.headers.get("set-cookie"), "endpaper_session")!;
    const token2 = extractCookieValue(login2.headers.get("set-cookie"), "endpaper_session")!;
    expect(token1).not.toBe(token2);

    const logout1 = await authDelete(
      new Request("http://localhost:3000/api/auth", {
        method: "DELETE",
        headers: { cookie: `endpaper_session=${token1}` }
      })
    );
    expect(logout1.status).toBe(200);

    const check1 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `endpaper_session=${token1}` }
      })
    );
    expect((await check1.json()).authenticated).toBe(false);

    const check2 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `endpaper_session=${token2}` }
      })
    );
    expect((await check2.json()).authenticated).toBe(true);

    const login3 = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "203.0.113.22" },
        body: JSON.stringify({ identifier: "mila", password: "correct-horse-battery" })
      })
    );
    const token3 = extractCookieValue(login3.headers.get("set-cookie"), "endpaper_session")!;

    const logoutAll = await authDelete(
      new Request("http://localhost:3000/api/auth?all=true", {
        method: "DELETE",
        headers: { cookie: `endpaper_session=${token2}` }
      })
    );
    expect(logoutAll.status).toBe(200);

    const check2After = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `endpaper_session=${token2}` }
      })
    );
    const check3After = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `endpaper_session=${token3}` }
      })
    );
    expect((await check2After.json()).authenticated).toBe(false);
    expect((await check3After.json()).authenticated).toBe(false);
  });

  it("PATCH /api/auth updates displayName and username with uniqueness and format validation", async () => {
    const unauthed = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: "Nope", username: "nope" })
      })
    );
    expect(unauthed.status).toBe(401);

    const db = openLibraryDb();
    try {
      createUser(db, {
        email: "alice@example.com",
        username: "alice_reads",
        displayName: "Alice",
        passwordHash: hashPassword("alice-password-9"),
        emailVerifiedAt: new Date().toISOString()
      });
      createUser(db, {
        email: "bob@example.com",
        username: "bob_books",
        displayName: "Bob",
        passwordHash: hashPassword("bob-password-9"),
        emailVerifiedAt: new Date().toISOString()
      });
    } finally {
      db.close();
    }

    const loginRes = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "203.0.113.40" },
        body: JSON.stringify({ identifier: "alice@example.com", password: "alice-password-9" })
      })
    );
    const cookie = extractCookieValue(loginRes.headers.get("set-cookie"), "endpaper_session")!;

    const badUsername = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          cookie: `endpaper_session=${cookie}`
        },
        body: JSON.stringify({ displayName: "Alice W", username: "ab" })
      })
    );
    expect(badUsername.status).toBe(400);

    const dupUsername = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          cookie: `endpaper_session=${cookie}`
        },
        body: JSON.stringify({ displayName: "Alice W", username: "BOB_BOOKS" })
      })
    );
    expect(dupUsername.status).toBe(409);

    const updatedRes = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          cookie: `endpaper_session=${cookie}`
        },
        body: JSON.stringify({ displayName: "Alice Wonder", username: "alice.w" })
      })
    );
    expect(updatedRes.status).toBe(200);
    const updatedJson = (await updatedRes.json()) as {
      user: { displayName: string | null; username: string | null; email: string };
    };
    expect(updatedJson.user.displayName).toBe("Alice Wonder");
    expect(updatedJson.user.username).toBe("alice.w");
    expect(updatedJson.user.email).toBe("alice@example.com");

    const clearedUsername = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          cookie: `endpaper_session=${cookie}`
        },
        body: JSON.stringify({ displayName: "Alice W", username: "" })
      })
    );
    expect(clearedUsername.status).toBe(200);
    const clearedJson = (await clearedUsername.json()) as {
      user: { displayName: string | null; username: string | null };
    };
    expect(clearedJson.user.displayName).toBe("Alice W");
    expect(clearedJson.user.username).toBeNull();
  });

  it("supports 30-day sliding vs 24-hour shared sessions, legacy cookie upgrade, and active session management", async () => {
    const db = openLibraryDb();
    try {
      const now = new Date().toISOString();
      createUser(db, {
        email: "reader@example.com",
        username: "reader1",
        displayName: "Reader One",
        passwordHash: hashPassword("ReaderPass123!"),
        emailVerifiedAt: now
      });
      createUser(db, {
        email: "other@example.com",
        username: "other1",
        displayName: "Other User",
        passwordHash: hashPassword("OtherPass123!"),
        emailVerifiedAt: now
      });
    } finally {
      db.close();
    }

    // 1. Short 24h session when rememberMe is false
    const shortLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0",
          "x-client-ip": "198.51.100.31"
        },
        body: JSON.stringify({
          identifier: "reader1",
          password: "ReaderPass123!",
          rememberMe: false
        })
      })
    );
    expect(shortLogin.status).toBe(200);
    const shortSetCookie = shortLogin.headers.get("set-cookie") || "";
    expect(shortSetCookie).toContain(`Max-Age=${SHORT_SESSION_TTL_SECONDS}`);
    const shortToken = extractCookieValue(shortSetCookie, SESSION_COOKIE_NAME)!;

    // 2. Persistent 30d sliding session when rememberMe is true (default)
    const longLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1",
          "x-client-ip": "198.51.100.32"
        },
        body: JSON.stringify({
          identifier: "reader1",
          password: "ReaderPass123!",
          rememberMe: true
        })
      })
    );
    expect(longLogin.status).toBe(200);
    const longSetCookie = longLogin.headers.get("set-cookie") || "";
    expect(longSetCookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    const longToken = extractCookieValue(longSetCookie, SESSION_COOKIE_NAME)!;

    // 3. Legacy ex_libris_mila_session cookie is accepted and transparently upgraded
    const legacyRes = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `${LEGACY_SESSION_COOKIE_NAME}=${longToken}` }
      })
    );
    expect(legacyRes.status).toBe(200);
    expect((await legacyRes.json()).authenticated).toBe(true);
    expect(legacyRes.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=`);

    // 4. List active sessions and revoke the other device
    const listRes = await sessionsGet(
      new Request("http://localhost:3000/api/auth/sessions", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${longToken}` }
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      currentSessionId: string;
      sessions: Array<{
        id: string;
        deviceLabel: string;
        rememberMe: boolean;
        isCurrent: boolean;
      }>;
    };
    expect(listJson.sessions).toHaveLength(2);
    const currentSess = listJson.sessions.find((s) => s.isCurrent)!;
    const otherSess = listJson.sessions.find((s) => !s.isCurrent)!;
    expect(currentSess.deviceLabel).toBe("Safari on iPhone");
    expect(currentSess.rememberMe).toBe(true);
    expect(otherSess.deviceLabel).toBe("Chrome on macOS");
    expect(otherSess.rememberMe).toBe(false);

    // Other user cannot revoke reader1's session
    const otherLogin = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-client-ip": "198.51.100.33"
        },
        body: JSON.stringify({
          identifier: "other1",
          password: "OtherPass123!"
        })
      })
    );
    const otherUserToken = extractCookieValue(
      otherLogin.headers.get("set-cookie"),
      SESSION_COOKIE_NAME
    )!;
    const crossRevoke = await sessionsDelete(
      new Request(
        `http://localhost:3000/api/auth/sessions?id=${encodeURIComponent(otherSess.id)}`,
        {
          method: "DELETE",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${otherUserToken}` }
        }
      )
    );
    expect(crossRevoke.status).toBe(404);

    // reader1 revokes the Chrome session; Safari session remains valid
    const revokeRes = await sessionsDelete(
      new Request(
        `http://localhost:3000/api/auth/sessions?id=${encodeURIComponent(otherSess.id)}`,
        {
          method: "DELETE",
          headers: { cookie: `${SESSION_COOKIE_NAME}=${longToken}` }
        }
      )
    );
    expect(revokeRes.status).toBe(200);

    const shortAfter = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${shortToken}` }
      })
    );
    expect((await shortAfter.json()).authenticated).toBe(false);

    const longAfter = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${longToken}` }
      })
    );
    expect((await longAfter.json()).authenticated).toBe(true);

    // 5. Sliding renewal extends active remembered session up to 90-day hard cap
    const dayMs = 24 * 60 * 60 * 1000;
    const createdMs = Date.UTC(2026, 0, 1);
    const initialExpMs = createdMs + SESSION_TTL_SECONDS * 1000;

    // Active at day 10 -> renews to day 40
    const renewed = computeSlidingSessionExpiry(
      {
        createdAt: new Date(createdMs).toISOString(),
        expiresAt: new Date(initialExpMs).toISOString(),
        rememberMe: true
      },
      createdMs + 10 * dayMs
    );
    expect(renewed.expiredByHardCap).toBe(false);
    expect(renewed.nextExpiresAt).toBe(new Date(createdMs + 40 * dayMs).toISOString());

    // Short session never extends
    const noRenewShort = computeSlidingSessionExpiry(
      {
        createdAt: new Date(createdMs).toISOString(),
        expiresAt: new Date(createdMs + dayMs).toISOString(),
        rememberMe: false
      },
      createdMs + 12 * 60 * 60 * 1000
    );
    expect(noRenewShort.nextExpiresAt).toBeUndefined();

    // Past 90-day hard cap -> expired
    const capped = computeSlidingSessionExpiry(
      {
        createdAt: new Date(createdMs).toISOString(),
        expiresAt: new Date(createdMs + 100 * dayMs).toISOString(),
        rememberMe: true
      },
      createdMs + (SESSION_ABSOLUTE_MAX_SECONDS + 1) * 1000
    );
    expect(capped.expiredByHardCap).toBe(true);
  });
});
