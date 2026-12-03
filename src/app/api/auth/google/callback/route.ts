import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createUserSession, isGoogleOAuthConfigured } from "@/lib/auth";
import {
  createUser,
  deleteEmailVerificationTokensForUser,
  deletePasswordResetTokensForUser,
  findOAuthAccount,
  findUserByEmail,
  findUserById,
  linkOAuthAccount,
  updateUser
} from "@/lib/auth-db";
import {
  clearGoogleOAuthCookieOptions,
  GOOGLE_OAUTH_COOKIE_NAME,
  isHttpsOriginOrRequest,
  readCookieFromRequest,
  resolveOAuthOrigin
} from "@/lib/google-oauth";
import { openLibraryDb } from "@/lib/sqlite-store";
import { provisionUserLibrary } from "@/lib/storage";

const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";

interface GoogleTokenResponse {
  access_token?: string;
}

interface GoogleUserInfo {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
}

function redirectWithAuthError(origin: string, message: string) {
  const url = new URL("/", origin);
  url.searchParams.set("authError", message);
  const res = NextResponse.redirect(url.toString(), { status: 302 });
  res.cookies.set(clearGoogleOAuthCookieOptions());
  return res;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function GET(request: Request) {
  if (!isGoogleOAuthConfigured()) {
    return NextResponse.json(
      { error: "Google Sign-In is not configured." },
      { status: 503 }
    );
  }

  const origin = resolveOAuthOrigin(request);
  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    const message =
      oauthError === "access_denied"
        ? "Google sign-in was cancelled."
        : "Google sign-in failed. Please try again.";
    return redirectWithAuthError(origin, message);
  }

  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();
  const rawCookie = readCookieFromRequest(request, GOOGLE_OAUTH_COOKIE_NAME);
  if (!code || !state || !rawCookie) {
    return redirectWithAuthError(
      origin,
      "Google sign-in session expired or did not match. Please try again."
    );
  }

  let cookieState = "";
  let codeVerifier = "";
  try {
    const parsed = JSON.parse(rawCookie) as {
      state?: unknown;
      codeVerifier?: unknown;
    };
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      !parsed.state ||
      !parsed.codeVerifier
    ) {
      return redirectWithAuthError(
        origin,
        "Google sign-in session was invalid. Please try again."
      );
    }
    cookieState = parsed.state;
    codeVerifier = parsed.codeVerifier;
  } catch {
    return redirectWithAuthError(
      origin,
      "Google sign-in session was invalid. Please try again."
    );
  }

  if (!timingSafeEqualString(state, cookieState)) {
    return redirectWithAuthError(
      origin,
      "Google sign-in state mismatch. Please try again."
    );
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET!.trim();
  const redirectUri = `${origin}/api/auth/google/callback`;

  let accessToken = "";
  try {
    const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier
      }).toString()
    });
    if (!tokenRes.ok) {
      return redirectWithAuthError(
        origin,
        "Could not complete Google sign-in. Please try again."
      );
    }
    const tokenJson = (await tokenRes.json()) as GoogleTokenResponse;
    if (!tokenJson.access_token) {
      return redirectWithAuthError(
        origin,
        "Google did not return an access token. Please try again."
      );
    }
    accessToken = tokenJson.access_token;
  } catch {
    return redirectWithAuthError(
      origin,
      "Network error while contacting Google. Please try again."
    );
  }

  let sub = "";
  let email = "";
  let displayName: string | null = null;
  try {
    const userInfoRes = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!userInfoRes.ok) {
      return redirectWithAuthError(
        origin,
        "Could not verify your Google profile. Please try again."
      );
    }
    const info = (await userInfoRes.json()) as GoogleUserInfo;
    if (info.email_verified !== true) {
      return redirectWithAuthError(
        origin,
        "Your Google email address must be verified before signing in."
      );
    }
    if (
      typeof info.sub !== "string" ||
      !info.sub.trim() ||
      typeof info.email !== "string" ||
      !info.email.trim()
    ) {
      return redirectWithAuthError(
        origin,
        "Google profile is missing required email information."
      );
    }
    sub = info.sub.trim();
    email = info.email.trim().toLowerCase();
    displayName =
      typeof info.name === "string" && info.name.trim() ? info.name.trim() : null;
  } catch {
    return redirectWithAuthError(
      origin,
      "Network error while verifying your Google profile."
    );
  }

  let resolvedUserId = "";
  let provisionDisplayName: string | null = null;
  let needsProvisioning = false;

  const db = openLibraryDb();
  try {
    const now = new Date().toISOString();
    const existingOAuth = findOAuthAccount(db, "google", sub);
    if (existingOAuth) {
      const linkedUser = findUserById(db, existingOAuth.userId);
      if (linkedUser) {
        if (!linkedUser.emailVerifiedAt) {
          updateUser(db, linkedUser.id, { emailVerifiedAt: now });
        }
        resolvedUserId = linkedUser.id;
      }
    }

    if (!resolvedUserId) {
      const existingByEmail = findUserByEmail(db, email);
      if (existingByEmail) {
        if (existingByEmail.emailVerifiedAt) {
          // Safe auto-link for an already-verified account
          linkOAuthAccount(db, {
            userId: existingByEmail.id,
            provider: "google",
            providerAccountId: sub,
            providerEmail: email
          });
          resolvedUserId = existingByEmail.id;
        } else {
          // Pre-hijacking protection: claim unverified pending password signup
          // by clearing its password hash and pending verification/reset tokens.
          const updated = updateUser(db, existingByEmail.id, {
            passwordHash: null,
            emailVerifiedAt: now,
            displayName: existingByEmail.displayName || displayName
          });
          deleteEmailVerificationTokensForUser(db, existingByEmail.id);
          deletePasswordResetTokensForUser(db, existingByEmail.id);
          linkOAuthAccount(db, {
            userId: existingByEmail.id,
            provider: "google",
            providerAccountId: sub,
            providerEmail: email
          });
          resolvedUserId = existingByEmail.id;
          needsProvisioning = true;
          provisionDisplayName = updated?.displayName ?? displayName;
        }
      } else {
        const created = createUser(db, {
          email,
          displayName,
          passwordHash: null,
          emailVerifiedAt: now
        });
        linkOAuthAccount(db, {
          userId: created.id,
          provider: "google",
          providerAccountId: sub,
          providerEmail: email
        });
        resolvedUserId = created.id;
        needsProvisioning = true;
        provisionDisplayName = created.displayName;
      }
    }
  } finally {
    db.close();
  }

  if (needsProvisioning) {
    await provisionUserLibrary(resolvedUserId, {
      displayName: provisionDisplayName
    });
  }

  const sessionDb = openLibraryDb();
  let sessionCookieOptions;
  try {
    const session = createUserSession(sessionDb, resolvedUserId, {
      isHttps: isHttpsOriginOrRequest(request, origin),
      userAgent: request.headers.get("user-agent")
    });
    sessionCookieOptions = session.cookieOptions;
  } finally {
    sessionDb.close();
  }

  const redirectRes = NextResponse.redirect(`${origin}/`, { status: 302 });
  redirectRes.cookies.set(sessionCookieOptions);
  redirectRes.cookies.set(clearGoogleOAuthCookieOptions());
  return redirectRes;
}
