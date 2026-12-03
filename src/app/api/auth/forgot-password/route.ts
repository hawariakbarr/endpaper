import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createPasswordResetToken,
  deletePasswordResetTokensForUser,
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
import { resolveAppOrigin, sendPasswordResetEmail } from "@/lib/email";
import { openLibraryDb } from "@/lib/sqlite-store";

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254)
});

const NEUTRAL_MESSAGE =
  "If an account exists for that email, a password reset link has been sent.";

function tooManyRequestsResponse(retryAfterSeconds: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many password reset requests. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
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

  const parsed = forgotPasswordSchema.safeParse(body);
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
    if (user) {
      deletePasswordResetTokensForUser(db, user.id);
      rawToken = crypto.randomBytes(32).toString("hex");
      displayName = user.displayName;
      createPasswordResetToken(db, {
        userId: user.id,
        rawToken,
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString()
      });
    }
  } finally {
    db.close();
  }

  if (rawToken) {
    const origin = resolveAppOrigin(request);
    const resetUrl = `${origin}/?resetToken=${encodeURIComponent(rawToken)}`;
    await sendPasswordResetEmail({
      to: email,
      displayName,
      resetUrl
    });
  }

  return NextResponse.json({ ok: true, message: NEUTRAL_MESSAGE });
}
