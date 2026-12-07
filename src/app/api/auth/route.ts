import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearLegacySessionCookieOptions,
  clearSessionCookieOptions,
  createUserSession,
  getSessionContext,
  getSessionUser,
  isGoogleOAuthConfigured,
  isHttpsOriginOrRequest,
  requireSessionUser,
  revokeAllUserSessions,
  revokeCurrentSession,
  toAuthenticatedUser
} from "@/lib/auth";
import {
  findUserByIdentifier,
  findUserByUsername,
  normalizeUsername,
  updateUser,
  verifyPassword
} from "@/lib/auth-db";
import {
  buildIdentifierBucketKey,
  checkAuthRateLimit,
  checkAuthRateLimits,
  clearAuthFailuresForKeys,
  extractClientIp,
  recordAuthFailures
} from "@/lib/auth-rate-limit";
import { openLibraryDb } from "@/lib/sqlite-store";

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
  rememberMe: z.boolean().optional().default(true)
});

const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(80, "Display name must be 80 characters or fewer.")
    .optional()
    .or(z.literal("")),
  username: z
    .string()
    .trim()
    .max(32, "Username must be 32 characters or fewer.")
    .optional()
    .or(z.literal(""))
});

export async function GET(request?: Request) {
  const ctx = await getSessionContext(request);
  const res = NextResponse.json(
    {
      authenticated: Boolean(ctx?.user),
      user: ctx?.user ?? null,
      session: ctx
        ? {
            id: ctx.session.id,
            expiresAt: ctx.session.expiresAt,
            rememberMe: ctx.session.rememberMe
          }
        : null,
      googleEnabled: isGoogleOAuthConfigured()
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  if (ctx?.renewedCookie) {
    res.cookies.set(ctx.renewedCookie);
  }
  return res;
}

function tooManyAttemptsResponse(retryAfterSeconds: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many sign-in attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
    },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) }
    }
  );
}

export async function POST(request: Request) {
  const clientIp = extractClientIp(request);
  const earlyLimit = checkAuthRateLimit(clientIp);
  if (!earlyLimit.allowed) {
    return tooManyAttemptsResponse(earlyLimit.retryAfterSeconds);
  }

  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please enter your email or username and password." },
        { status: 400 }
      );
    }

    const identKey = buildIdentifierBucketKey(parsed.data.identifier);
    const rateKeys = [clientIp, identKey];

    // Re-check synchronously after async body parse to prevent parallel HTTP/2 TOCTOU bypass
    const syncLimit = checkAuthRateLimits(rateKeys);
    if (!syncLimit.allowed) {
      return tooManyAttemptsResponse(syncLimit.retryAfterSeconds);
    }

    const db = openLibraryDb();
    try {
      const user = findUserByIdentifier(db, parsed.data.identifier);
      if (
        !user ||
        !user.passwordHash ||
        !verifyPassword(parsed.data.password, user.passwordHash)
      ) {
        recordAuthFailures(rateKeys);
        return NextResponse.json(
          { error: "Invalid email/username or password." },
          { status: 401 }
        );
      }

      if (!user.emailVerifiedAt) {
        return NextResponse.json(
          {
            error: "Please verify your email address before signing in.",
            code: "EMAIL_NOT_VERIFIED",
            email: user.email
          },
          { status: 403 }
        );
      }

      clearAuthFailuresForKeys(rateKeys);
      const session = createUserSession(db, user.id, {
        isHttps: isHttpsOriginOrRequest(request),
        userAgent: request.headers.get("user-agent"),
        rememberMe: parsed.data.rememberMe
      });

      const res = NextResponse.json({
        authenticated: true,
        user: toAuthenticatedUser(db, user),
        session: {
          id: session.id,
          expiresAt: session.expiresAt,
          rememberMe: session.rememberMe
        }
      });
      res.cookies.set(session.cookieOptions);
      return res;
    } finally {
      db.close();
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

export async function DELETE(request?: Request) {
  let revokeAll = false;
  if (request) {
    try {
      const url = new URL(request.url);
      if (url.searchParams.get("all") === "true") {
        revokeAll = true;
      }
    } catch {
      // ignore invalid URL
    }

    if (!revokeAll) {
      const contentType = request.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        try {
          const body = (await request.json()) as { all?: boolean };
          if (body?.all === true) revokeAll = true;
        } catch {
          // ignore empty/invalid body
        }
      }
    }
  }

  if (revokeAll) {
    const user = await getSessionUser(request);
    if (user) {
      revokeAllUserSessions(user.id);
    } else {
      await revokeCurrentSession(request);
    }
  } else {
    await revokeCurrentSession(request);
  }

  const isHttps = request ? isHttpsOriginOrRequest(request) : false;
  const res = NextResponse.json({ authenticated: false });
  res.cookies.set(clearSessionCookieOptions(isHttps));
  res.cookies.set(clearLegacySessionCookieOptions(isHttps));
  return res;
}

export async function PATCH(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      { error: firstIssue?.message || "Invalid profile details." },
      { status: 400 }
    );
  }

  const rawUsername = parsed.data.username?.trim() || "";
  const username = rawUsername ? normalizeUsername(rawUsername) : null;
  if (username && (username.length < 3 || !/^[a-z0-9_.-]+$/.test(username))) {
    return NextResponse.json(
      {
        error:
          "Username must be at least 3 characters and use only letters, numbers, dots, underscores, or hyphens."
      },
      { status: 400 }
    );
  }

  const displayName = parsed.data.displayName?.trim() || null;

  const db = openLibraryDb();
  try {
    if (username) {
      const conflict = findUserByUsername(db, username);
      if (conflict && conflict.id !== auth.user.id) {
        return NextResponse.json(
          { error: "This username is already taken." },
          { status: 409 }
        );
      }
    }

    const updated = updateUser(db, auth.user.id, {
      displayName,
      username
    });
    if (!updated) {
      return NextResponse.json(
        { error: "Account not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      user: toAuthenticatedUser(db, updated)
    });
  } finally {
    db.close();
  }
}
