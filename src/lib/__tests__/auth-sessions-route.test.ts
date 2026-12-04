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
    const rawToken = extractCookieValue(setCookie, "ex_libris_mila_session");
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
        headers: { cookie: `ex_libris_mila_session=${rawToken}` }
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
    const token1 = extractCookieValue(login1.headers.get("set-cookie"), "ex_libris_mila_session")!;
    const token2 = extractCookieValue(login2.headers.get("set-cookie"), "ex_libris_mila_session")!;
    expect(token1).not.toBe(token2);

    const logout1 = await authDelete(
      new Request("http://localhost:3000/api/auth", {
        method: "DELETE",
        headers: { cookie: `ex_libris_mila_session=${token1}` }
      })
    );
    expect(logout1.status).toBe(200);

    const check1 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `ex_libris_mila_session=${token1}` }
      })
    );
    expect((await check1.json()).authenticated).toBe(false);

    const check2 = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `ex_libris_mila_session=${token2}` }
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
    const token3 = extractCookieValue(login3.headers.get("set-cookie"), "ex_libris_mila_session")!;

    const logoutAll = await authDelete(
      new Request("http://localhost:3000/api/auth?all=true", {
        method: "DELETE",
        headers: { cookie: `ex_libris_mila_session=${token2}` }
      })
    );
    expect(logoutAll.status).toBe(200);

    const check2After = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `ex_libris_mila_session=${token2}` }
      })
    );
    const check3After = await authGet(
      new Request("http://localhost:3000/api/auth", {
        headers: { cookie: `ex_libris_mila_session=${token3}` }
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
    const cookie = extractCookieValue(loginRes.headers.get("set-cookie"), "ex_libris_mila_session")!;

    const badUsername = await authPatch(
      new Request("http://localhost:3000/api/auth", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          cookie: `ex_libris_mila_session=${cookie}`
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
          cookie: `ex_libris_mila_session=${cookie}`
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
          cookie: `ex_libris_mila_session=${cookie}`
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
          cookie: `ex_libris_mila_session=${cookie}`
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
});
