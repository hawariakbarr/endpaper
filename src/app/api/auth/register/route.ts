import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createEmailVerificationToken,
  createUser,
  findUserByEmail,
  findUserByUsername,
  hashPassword,
  normalizeEmail,
  normalizeUsername
} from "@/lib/auth-db";
import {
  buildIdentifierBucketKey,
  checkAuthRateLimit,
  checkAuthRateLimits,
  extractClientIp,
  recordAuthFailures
} from "@/lib/auth-rate-limit";
import { resolveAppOrigin, sendVerificationEmail } from "@/lib/email";
import { openLibraryDb } from "@/lib/sqlite-store";

const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const registerSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  username: z
    .string()
    .trim()
    .max(32, "Username must be 32 characters or fewer.")
    .optional()
    .or(z.literal("")),
  displayName: z
    .string()
    .trim()
    .max(80, "Display name must be 80 characters or fewer.")
    .optional()
    .or(z.literal("")),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(256, "Password must be 256 characters or fewer.")
});

function tooManyRequestsResponse(retryAfterSeconds: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many requests. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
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
    return tooManyRequestsResponse(earlyLimit.retryAfterSeconds);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      { error: firstIssue?.message || "Invalid registration details." },
      { status: 400 }
    );
  }

  const email = normalizeEmail(parsed.data.email);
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
  const rateKeys = [clientIp, buildIdentifierBucketKey(email)];
  const syncLimit = checkAuthRateLimits(rateKeys);
  if (!syncLimit.allowed) {
    return tooManyRequestsResponse(syncLimit.retryAfterSeconds);
  }

  const rawToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS).toISOString();
  let createdUserId = "";

  const db = openLibraryDb();
  try {
    if (findUserByEmail(db, email)) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    if (username && findUserByUsername(db, username)) {
      return NextResponse.json(
        { error: "This username is already taken." },
        { status: 409 }
      );
    }

    const user = createUser(db, {
      email,
      username,
      displayName,
      passwordHash: hashPassword(parsed.data.password),
      isOwner: false,
      emailVerifiedAt: null
    });
    createdUserId = user.id;

    createEmailVerificationToken(db, {
      userId: user.id,
      rawToken,
      expiresAt
    });
  } finally {
    db.close();
  }

  recordAuthFailures(rateKeys);

  const origin = resolveAppOrigin(request);
  const verificationUrl = `${origin}/api/auth/verify-email?token=${encodeURIComponent(rawToken)}`;

  try {
    await sendVerificationEmail({
      to: email,
      displayName,
      verificationUrl
    });
  } catch (err) {
    // Roll back unverified user if email delivery fails so the visitor can retry cleanly
    const cleanupDb = openLibraryDb();
    try {
      cleanupDb.prepare("DELETE FROM users WHERE id = ?").run(createdUserId);
    } finally {
      cleanupDb.close();
    }
    const message =
      err instanceof Error ? err.message : "Failed to send verification email.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json(
    {
      requiresVerification: true,
      email
    },
    { status: 201 }
  );
}
