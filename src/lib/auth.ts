import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createAuthSession,
  deleteAllAuthSessionsForUser,
  deleteAuthSessionByToken,
  findAuthSessionByToken,
  findUserById,
  hasOAuthProvider,
  touchAuthSession,
  type UserRecord
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";

export const SESSION_COOKIE_NAME = "ex_libris_mila_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface AuthenticatedUser {
  id: string;
  email: string;
  username: string | null;
  displayName: string | null;
  isOwner: boolean;
  hasPassword: boolean;
  googleConnected: boolean;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

export function toAuthenticatedUser(
  db: DatabaseSync,
  user: UserRecord
): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    isOwner: user.isOwner,
    hasPassword: Boolean(user.passwordHash),
    googleConnected: hasOAuthProvider(db, user.id, "google")
  };
}

export function isHttpsOriginOrRequest(request: Request, origin?: string): boolean {
  if (origin?.startsWith("https://")) return true;
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  return request.url.startsWith("https://");
}

export function readCookieFromRequest(
  request: Request,
  name: string
): string | undefined {
  return parseCookieHeader(request.headers.get("cookie"), name);
}

function parseCookieHeader(
  cookieHeader: string | null,
  name: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const rawVal = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return undefined;
}

async function extractSessionToken(request?: Request): Promise<string | undefined> {
  if (request) {
    return parseCookieHeader(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  }
  try {
    const cookieStore = await cookies();
    return cookieStore.get(SESSION_COOKIE_NAME)?.value;
  } catch {
    return undefined;
  }
}

export async function getSessionUser(
  request?: Request
): Promise<AuthenticatedUser | null> {
  const rawToken = await extractSessionToken(request);
  if (!rawToken) return null;

  const db = openLibraryDb();
  try {
    const session = findAuthSessionByToken(db, rawToken);
    if (!session) return null;

    const user = findUserById(db, session.userId);
    if (!user || !user.emailVerifiedAt) return null;

    touchAuthSession(db, session.id);
    return toAuthenticatedUser(db, user);
  } finally {
    db.close();
  }
}

export async function requireSessionUser(
  request?: Request
): Promise<
  | { user: AuthenticatedUser; response?: never }
  | { user?: never; response: NextResponse }
> {
  const user = await getSessionUser(request);
  if (!user) {
    return {
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    };
  }
  return { user };
}

export function createUserSession(
  db: DatabaseSync,
  userId: string,
  options?: { isHttps?: boolean; userAgent?: string | null }
) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_SECONDS * 1000
  ).toISOString();

  createAuthSession(db, {
    userId,
    rawToken,
    expiresAt,
    userAgent: options?.userAgent ?? null
  });

  return {
    rawToken,
    expiresAt,
    cookieOptions: {
      name: SESSION_COOKIE_NAME,
      value: rawToken,
      httpOnly: true,
      sameSite: "lax" as const,
      secure: Boolean(options?.isHttps),
      path: "/",
      maxAge: SESSION_TTL_SECONDS
    }
  };
}

export async function revokeCurrentSession(request?: Request): Promise<boolean> {
  const rawToken = await extractSessionToken(request);
  if (!rawToken) return false;

  const db = openLibraryDb();
  try {
    return deleteAuthSessionByToken(db, rawToken);
  } finally {
    db.close();
  }
}

export function revokeAllUserSessions(userId: string): number {
  const db = openLibraryDb();
  try {
    return deleteAllAuthSessionsForUser(db, userId);
  } finally {
    db.close();
  }
}

export function clearSessionCookieOptions(isHttps = false) {
  return {
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps,
    path: "/",
    maxAge: 0
  };
}
