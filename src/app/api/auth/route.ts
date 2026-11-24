import { NextResponse } from "next/server";
import { z } from "zod";
import {
  SESSION_COOKIE_NAME,
  getSessionCookieOptions,
  isAuthenticated,
  isPasscodeCustomConfigured,
  verifyPasscodeInput
} from "@/lib/auth";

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

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please enter a passcode." },
        { status: 400 }
      );
    }

    if (!verifyPasscodeInput(parsed.data.passcode)) {
      return NextResponse.json(
        { error: "That passcode did not match. Try again." },
        { status: 401 }
      );
    }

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
