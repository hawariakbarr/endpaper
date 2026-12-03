import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as googleStartGet } from "@/app/api/auth/google/route";
import { GET as googleCallbackGet } from "@/app/api/auth/google/callback/route";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  createEmailVerificationToken,
  createUser,
  findOAuthAccount,
  findUserByEmail,
  hashPassword
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";
import { getLibrarySnapshot, provisionUserLibrary } from "@/lib/storage";

function extractSetCookies(headers: Headers): string[] {
  const getSetCookie = (
    headers as unknown as { getSetCookie?: () => string[] }
  ).getSetCookie;
  if (typeof getSetCookie === "function") {
    return getSetCookie.call(headers);
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

function findSetCookie(headers: Headers, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`^${escaped}=([^;]+)`);
  for (const cookie of extractSetCookies(headers)) {
    const match = regex.exec(cookie.trim());
    if (match) return cookie;
  }
  return null;
}

function extractCookieValue(headers: Headers, name: string): string | null {
  const cookie = findSetCookie(headers, name);
  if (!cookie) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^${escaped}=([^;]+)`).exec(cookie.trim());
  return match ? decodeURIComponent(match[1]) : null;
}

function computeS256Challenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

describe("Google OAuth 2.0 + PKCE and account linking", () => {
  let originalCwd = process.cwd();
  let tempDir = "";
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-google-oauth-"));
    process.chdir(tempDir);
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
    process.env.APP_URL = "https://library.example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    process.chdir(originalCwd);
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns a clean error when Google OAuth is unconfigured", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    const startRes = await googleStartGet(
      new Request("http://localhost:3000/api/auth/google")
    );
    expect(startRes.status).toBe(503);
    const startJson = (await startRes.json()) as { error?: string };
    expect(startJson.error).toMatch(/not configured/i);

    const cbRes = await googleCallbackGet(
      new Request("http://localhost:3000/api/auth/google/callback?code=abc&state=xyz")
    );
    expect(cbRes.status).toBe(503);
    const cbJson = (await cbRes.json()) as { error?: string };
    expect(cbJson.error).toMatch(/not configured/i);
  });

  it("generates PKCE S256 challenge and HttpOnly SameSite=Lax state cookie on start", async () => {
    const res = await googleStartGet(
      new Request("http://localhost:3000/api/auth/google")
    );
    expect(res.status).toBe(302);

    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    const authUrl = new URL(location!);
    expect(authUrl.origin + authUrl.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(authUrl.searchParams.get("client_id")).toBe("test-google-client-id");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      "https://library.example.com/api/auth/google/callback"
    );
    expect(authUrl.searchParams.get("response_type")).toBe("code");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");

    const stateParam = authUrl.searchParams.get("state");
    const challengeParam = authUrl.searchParams.get("code_challenge");
    expect(stateParam).toBeTruthy();
    expect(stateParam!.length).toBeGreaterThanOrEqual(20);
    expect(challengeParam).toBeTruthy();

    const oauthCookie = findSetCookie(res.headers, "ex_libris_mila_google_oauth");
    expect(oauthCookie).toBeTruthy();
    expect(oauthCookie!.toLowerCase()).toContain("httponly");
    expect(oauthCookie!.toLowerCase()).toContain("samesite=lax");

    const cookiePayload = JSON.parse(
      extractCookieValue(res.headers, "ex_libris_mila_google_oauth")!
    ) as { state: string; codeVerifier: string };
    expect(cookiePayload.state).toBe(stateParam);
    expect(computeS256Challenge(cookiePayload.codeVerifier)).toBe(challengeParam);

    // Also falls back to request origin when APP_URL is unset
    delete process.env.APP_URL;
    const localRes = await googleStartGet(
      new Request("http://localhost:3000/api/auth/google")
    );
    const localAuthUrl = new URL(localRes.headers.get("location")!);
    expect(localAuthUrl.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/auth/google/callback"
    );
  });

  it("rejects state mismatch, missing cookie, and cancelled consent cleanly", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const startRes = await googleStartGet(
      new Request("https://library.example.com/api/auth/google")
    );
    const rawCookieValue = extractCookieValue(
      startRes.headers,
      "ex_libris_mila_google_oauth"
    )!;
    const cookieHeader = `ex_libris_mila_google_oauth=${encodeURIComponent(rawCookieValue)}`;

    // 1. State mismatch
    const mismatchRes = await googleCallbackGet(
      new Request(
        "https://library.example.com/api/auth/google/callback?code=auth-code&state=wrong-state",
        { headers: { cookie: cookieHeader } }
      )
    );
    expect(mismatchRes.status).toBe(302);
    expect(mismatchRes.headers.get("location")).toContain("/?authError=");
    expect(findSetCookie(mismatchRes.headers, SESSION_COOKIE_NAME)).toBeNull();

    // 2. Missing cookie
    const missingCookieRes = await googleCallbackGet(
      new Request(
        "https://library.example.com/api/auth/google/callback?code=auth-code&state=some-state"
      )
    );
    expect(missingCookieRes.status).toBe(302);
    expect(missingCookieRes.headers.get("location")).toContain("/?authError=");

    // 3. Cancelled consent
    const cancelledRes = await googleCallbackGet(
      new Request(
        "https://library.example.com/api/auth/google/callback?error=access_denied&state=any",
        { headers: { cookie: cookieHeader } }
      )
    );
    expect(cancelledRes.status).toBe(302);
    expect(cancelledRes.headers.get("location")).toContain("/?authError=");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects Google accounts where email_verified is not true", async () => {
    const startRes = await googleStartGet(
      new Request("https://library.example.com/api/auth/google")
    );
    const rawCookieValue = extractCookieValue(
      startRes.headers,
      "ex_libris_mila_google_oauth"
    )!;
    const { state } = JSON.parse(rawCookieValue) as { state: string };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({ access_token: "google-access-token" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(
          JSON.stringify({
            sub: "google-sub-unverified",
            email: "unverified@gmail.com",
            email_verified: false,
            name: "Unverified User"
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as unknown as typeof fetch;

    const cbRes = await googleCallbackGet(
      new Request(
        `https://library.example.com/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`,
        {
          headers: {
            cookie: `ex_libris_mila_google_oauth=${encodeURIComponent(rawCookieValue)}`
          }
        }
      )
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toContain("/?authError=");
    expect(findSetCookie(cbRes.headers, SESSION_COOKIE_NAME)).toBeNull();

    const db = openLibraryDb();
    try {
      expect(findUserByEmail(db, "unverified@gmail.com")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("provisions a new verified Google user with <Name>'s Journal and no For Mila/sample books", async () => {
    const startRes = await googleStartGet(
      new Request("https://library.example.com/api/auth/google")
    );
    const rawCookieValue = extractCookieValue(
      startRes.headers,
      "ex_libris_mila_google_oauth"
    )!;
    const { state, codeVerifier } = JSON.parse(rawCookieValue) as {
      state: string;
      codeVerifier: string;
    };

    let seenCodeVerifier: string | null = null;
    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://oauth2.googleapis.com/token") {
          const bodyParams = new URLSearchParams(String(init?.body ?? ""));
          seenCodeVerifier = bodyParams.get("code_verifier");
          return new Response(
            JSON.stringify({ access_token: "google-access-token" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
          return new Response(
            JSON.stringify({
              sub: "google-sub-elena-123",
              email: "Elena.Vance@gmail.com",
              email_verified: true,
              name: "Elena Vance"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }
    ) as unknown as typeof fetch;

    const cbRes = await googleCallbackGet(
      new Request(
        `https://library.example.com/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`,
        {
          headers: {
            cookie: `ex_libris_mila_google_oauth=${encodeURIComponent(rawCookieValue)}`
          }
        }
      )
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("https://library.example.com/");
    expect(seenCodeVerifier).toBe(codeVerifier);
    expect(extractCookieValue(cbRes.headers, SESSION_COOKIE_NAME)).toBeTruthy();

    const db = openLibraryDb();
    let userId = "";
    try {
      const user = findUserByEmail(db, "elena.vance@gmail.com");
      expect(user).not.toBeNull();
      expect(user!.displayName).toBe("Elena Vance");
      expect(user!.passwordHash).toBeNull();
      expect(user!.emailVerifiedAt).toBeTruthy();
      expect(user!.isOwner).toBe(false);
      userId = user!.id;

      const oauth = findOAuthAccount(db, "google", "google-sub-elena-123");
      expect(oauth).not.toBeNull();
      expect(oauth!.userId).toBe(userId);
    } finally {
      db.close();
    }

    const snapshot = await getLibrarySnapshot(userId);
    expect(snapshot.books).toHaveLength(1);
    expect(snapshot.books[0].isPersonalJournal).toBe(true);
    expect(snapshot.books[0].title).toBe("Elena Vance's Journal");
    expect(snapshot.books.some((b) => b.isBirthdayEdition)).toBe(false);
  });

  it("auto-links Google when a verified password user with matching email exists", async () => {
    const db = openLibraryDb();
    let existingUserId = "";
    const existingPasswordHash = hashPassword("alex-secure-password");
    try {
      const user = createUser(db, {
        email: "alex@example.com",
        username: "alex",
        displayName: "Alex",
        passwordHash: existingPasswordHash,
        emailVerifiedAt: new Date().toISOString()
      });
      existingUserId = user.id;
    } finally {
      db.close();
    }
    await provisionUserLibrary(existingUserId, { displayName: "Alex" });

    const startRes = await googleStartGet(
      new Request("https://library.example.com/api/auth/google")
    );
    const rawCookieValue = extractCookieValue(
      startRes.headers,
      "ex_libris_mila_google_oauth"
    )!;
    const { state } = JSON.parse(rawCookieValue) as { state: string };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({ access_token: "google-access-token" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(
          JSON.stringify({
            sub: "google-sub-alex-456",
            email: "ALEX@example.com",
            email_verified: true,
            name: "Alex Reader"
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as unknown as typeof fetch;

    const cbRes = await googleCallbackGet(
      new Request(
        `https://library.example.com/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`,
        {
          headers: {
            cookie: `ex_libris_mila_google_oauth=${encodeURIComponent(rawCookieValue)}`
          }
        }
      )
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("https://library.example.com/");
    expect(extractCookieValue(cbRes.headers, SESSION_COOKIE_NAME)).toBeTruthy();

    const dbAfter = openLibraryDb();
    try {
      const user = findUserByEmail(dbAfter, "alex@example.com");
      expect(user!.id).toBe(existingUserId);
      expect(user!.passwordHash).toBe(existingPasswordHash);
      const oauth = findOAuthAccount(dbAfter, "google", "google-sub-alex-456");
      expect(oauth).not.toBeNull();
      expect(oauth!.userId).toBe(existingUserId);
    } finally {
      dbAfter.close();
    }
  });

  it("clears unverified password hash and pending verification tokens to prevent pre-hijacking", async () => {
    const db = openLibraryDb();
    let pendingUserId = "";
    try {
      const user = createUser(db, {
        email: "victim@example.com",
        username: "attacker_chosen",
        displayName: "Attacker Name",
        passwordHash: hashPassword("attacker-password-123"),
        emailVerifiedAt: null
      });
      pendingUserId = user.id;
      createEmailVerificationToken(db, {
        userId: pendingUserId,
        rawToken: "pending-verification-secret",
        expiresAt: new Date(Date.now() + 3600_000).toISOString()
      });
    } finally {
      db.close();
    }

    const startRes = await googleStartGet(
      new Request("https://library.example.com/api/auth/google")
    );
    const rawCookieValue = extractCookieValue(
      startRes.headers,
      "ex_libris_mila_google_oauth"
    )!;
    const { state } = JSON.parse(rawCookieValue) as { state: string };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(
          JSON.stringify({ access_token: "google-access-token" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
        return new Response(
          JSON.stringify({
            sub: "google-sub-victim-789",
            email: "victim@example.com",
            email_verified: true,
            name: "Real Victim"
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as unknown as typeof fetch;

    const cbRes = await googleCallbackGet(
      new Request(
        `https://library.example.com/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`,
        {
          headers: {
            cookie: `ex_libris_mila_google_oauth=${encodeURIComponent(rawCookieValue)}`
          }
        }
      )
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("https://library.example.com/");
    expect(extractCookieValue(cbRes.headers, SESSION_COOKIE_NAME)).toBeTruthy();

    const dbAfter = openLibraryDb();
    try {
      const user = findUserByEmail(dbAfter, "victim@example.com");
      expect(user!.id).toBe(pendingUserId);
      expect(user!.username).toBeNull();
      expect(user!.displayName).toBe("Real Victim");
      expect(user!.passwordHash).toBeNull();
      expect(user!.emailVerifiedAt).toBeTruthy();

      const pendingTokens = dbAfter
        .prepare(
          "SELECT COUNT(*) AS cnt FROM email_verification_tokens WHERE user_id = ?"
        )
        .get(pendingUserId) as { cnt: number };
      expect(pendingTokens.cnt).toBe(0);

      const oauth = findOAuthAccount(dbAfter, "google", "google-sub-victim-789");
      expect(oauth).not.toBeNull();
      expect(oauth!.userId).toBe(pendingUserId);
    } finally {
      dbAfter.close();
    }

    const snapshot = await getLibrarySnapshot(pendingUserId);
    expect(snapshot.books).toHaveLength(1);
    expect(snapshot.books[0].isPersonalJournal).toBe(true);
    expect(snapshot.books[0].title).toBe("Real Victim's Journal");
  });
});
