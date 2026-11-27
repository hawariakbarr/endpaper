import { NextResponse } from "next/server";
import { z } from "zod";
import {
  SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  isAuthenticated,
  isPasscodeCustomConfigured,
  verifyPasscodeInput
} from "@/lib/auth";
import {
  checkAuthRateLimit,
  clearAuthFailures,
  extractClientIp,
  recordAuthFailure
} from "@/lib/auth-rate-limit";

const loginSchema = z.object({
  passcode: z.string().min(1).max(128)
});

export async function GET() {
  const authed = await isAuthenticated();
  return NextResponse.json({
    authenticated: authed,
    defaultDevPasscodeHint: !isPasscodeCustomConfigured()
  });
}

function tooManyAttemptsResponse(retryAfterSeconds: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `Too many passcode attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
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
        { error: "Please enter a passcode." },
        { status: 400 }
      );
    }

    // Re-check synchronously after async body parse to prevent parallel HTTP/2 TOCTOU bypass
    const syncLimit = checkAuthRateLimit(clientIp);
    if (!syncLimit.allowed) {
      return tooManyAttemptsResponse(syncLimit.retryAfterSeconds);
    }

    if (!verifyPasscodeInput(parsed.data.passcode)) {
      recordAuthFailure(clientIp);
      return NextResponse.json(
        { error: "That passcode did not match. Try again." },
        { status: 401 }
      );
    }

    clearAuthFailures(clientIp);
    const forwardedProto = request.headers.get("x-forwarded-proto");
    const isHttps =
      forwardedProto === "https" || request.url.startsWith("https://");

    const res = NextResponse.json({ authenticated: true });
    res.cookies.set(getSessionCookieOptions(isHttps));
    return res;
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ authenticated: false });
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    path: "/",
    maxAge: 0
  });
  return res;
}
