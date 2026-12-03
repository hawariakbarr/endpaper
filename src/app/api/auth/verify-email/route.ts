import { NextResponse } from "next/server";
import { z } from "zod";
import { createUserSession, toAuthenticatedUser } from "@/lib/auth";
import {
  consumeEmailVerificationToken,
  findUserById,
  updateUser
} from "@/lib/auth-db";
import { resolveAppOrigin } from "@/lib/email";
import { openLibraryDb } from "@/lib/sqlite-store";
import { provisionUserLibrary } from "@/lib/storage";

const verifyPostSchema = z.object({
  token: z.string().trim().min(1)
});

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  return forwardedProto === "https" || request.url.startsWith("https://");
}

async function verifyTokenAndCreateSession(rawToken: string, request: Request) {
  let userId = "";
  let displayName: string | null = null;

  const db = openLibraryDb();
  try {
    const tokenRecord = consumeEmailVerificationToken(db, rawToken);
    if (!tokenRecord) {
      return { ok: false as const };
    }

    const user = findUserById(db, tokenRecord.userId);
    if (!user) {
      return { ok: false as const };
    }

    const verifiedAt = user.emailVerifiedAt || new Date().toISOString();
    const updated = updateUser(db, user.id, { emailVerifiedAt: verifiedAt });
    if (!updated) {
      return { ok: false as const };
    }

    userId = updated.id;
    displayName = updated.displayName;
  } finally {
    db.close();
  }

  await provisionUserLibrary(userId, { displayName });

  const sessionDb = openLibraryDb();
  try {
    const freshUser = findUserById(sessionDb, userId);
    if (!freshUser) {
      return { ok: false as const };
    }

    const session = createUserSession(sessionDb, userId, {
      isHttps: isHttpsRequest(request),
      userAgent: request.headers.get("user-agent")
    });

    return {
      ok: true as const,
      session,
      user: toAuthenticatedUser(sessionDb, freshUser)
    };
  } finally {
    sessionDb.close();
  }
}

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const url = new URL(request.url);
  const rawToken = url.searchParams.get("token")?.trim() || "";

  if (!rawToken) {
    return NextResponse.redirect(
      new URL("/?authError=verification_invalid", origin),
      302
    );
  }

  const result = await verifyTokenAndCreateSession(rawToken, request);
  if (!result.ok) {
    return NextResponse.redirect(
      new URL("/?authError=verification_invalid", origin),
      302
    );
  }

  const res = NextResponse.redirect(new URL("/", origin), 302);
  res.cookies.set(result.session.cookieOptions);
  return res;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const parsed = verifyPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Verification token is required.",
        code: "VERIFICATION_INVALID"
      },
      { status: 400 }
    );
  }

  const result = await verifyTokenAndCreateSession(parsed.data.token, request);
  if (!result.ok) {
    return NextResponse.json(
      {
        error: "This verification link is invalid or has expired.",
        code: "VERIFICATION_INVALID"
      },
      { status: 400 }
    );
  }

  const res = NextResponse.json({
    verified: true,
    authenticated: true,
    user: result.user
  });
  res.cookies.set(result.session.cookieOptions);
  return res;
}
