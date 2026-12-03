import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createEmailVerificationToken,
  deleteEmailVerificationTokensForUser,
  findUserByEmail,
  normalizeEmail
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

const resendSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254)
});

const NEUTRAL_MESSAGE =
  "If an unverified account exists for that email, a verification link has been sent.";

function tooManyRequestsResponse(retryAfterSeconds: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many resend attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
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

  const parsed = resendSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Please enter a valid email." },
      { status: 400 }
    );
  }

  const email = normalizeEmail(parsed.data.email);
  const rateKeys = [clientIp, buildIdentifierBucketKey(email)];
  const syncLimit = checkAuthRateLimits(rateKeys);
  if (!syncLimit.allowed) {
    return tooManyRequestsResponse(syncLimit.retryAfterSeconds);
  }

  recordAuthFailures(rateKeys);

  let rawToken: string | null = null;
  let displayName: string | null = null;

  const db = openLibraryDb();
  try {
    const user = findUserByEmail(db, email);
    if (user && !user.emailVerifiedAt) {
      deleteEmailVerificationTokensForUser(db, user.id);
      rawToken = crypto.randomBytes(32).toString("hex");
      displayName = user.displayName;
      createEmailVerificationToken(db, {
        userId: user.id,
        rawToken,
        expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS).toISOString()
      });
    }
  } finally {
    db.close();
  }

  if (rawToken) {
    const origin = resolveAppOrigin(request);
    const verificationUrl = `${origin}/api/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
    await sendVerificationEmail({
      to: email,
      displayName,
      verificationUrl
    });
  }

  return NextResponse.json({ ok: true, message: NEUTRAL_MESSAGE });
}
