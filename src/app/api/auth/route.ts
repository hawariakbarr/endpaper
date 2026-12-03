import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearSessionCookieOptions,
  createUserSession,
  getSessionUser,
  isGoogleOAuthConfigured,
  revokeAllUserSessions,
  revokeCurrentSession,
  toAuthenticatedUser
} from "@/lib/auth";
import { findUserByIdentifier, verifyPassword } from "@/lib/auth-db";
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
  password: z.string().min(1).max(256)
});

export async function GET(request?: Request) {
  const user = await getSessionUser(request);
  return NextResponse.json(
    {
      authenticated: Boolean(user),
      user,
      googleEnabled: isGoogleOAuthConfigured()
    },
    { status: 200 }
  );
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
      const forwardedProto = request.headers.get("x-forwarded-proto");
      const isHttps =
        forwardedProto === "https" || request.url.startsWith("https://");
      const session = createUserSession(db, user.id, {
        isHttps,
        userAgent: request.headers.get("user-agent")
      });

      const res = NextResponse.json({
        authenticated: true,
        user: toAuthenticatedUser(db, user)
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

  const res = NextResponse.json({ authenticated: false });
  res.cookies.set(clearSessionCookieOptions());
  return res;
}
