import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createAuthSession,
  deleteAllAuthSessionsForUser,
  deleteAuthSessionByIdForUser,
  deleteAuthSessionByToken,
  findAuthSessionByToken,
  findUserById,
  hasOAuthProvider,
  listActiveAuthSessionsForUser,
  touchAuthSession,
  type AuthSessionRecord,
  type UserRecord
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";

export const SESSION_COOKIE_NAME = "endpaper_session";
export const LEGACY_SESSION_COOKIE_NAME = "ex_libris_mila_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days (sliding when remembered)
export const SHORT_SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours (shared device)
export const SESSION_ABSOLUTE_MAX_SECONDS = 60 * 60 * 24 * 90; // 90-day hard cap
export const SESSION_SLIDING_RENEW_THRESHOLD_SECONDS = 60 * 60 * 24; // 24h throttle

export interface SessionCookieOptions {
  name: string;
  value: string;
  httpOnly: boolean;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
}

export interface SessionContext {
  user: AuthenticatedUser;
  session: AuthSessionRecord;
  renewedCookie?: SessionCookieOptions;
}

export interface ActiveSessionSummary {
  id: string;
  deviceLabel: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  rememberMe: boolean;
  isCurrent: boolean;
}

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

async function extractSessionToken(
  request?: Request
): Promise<{ token: string; fromLegacyCookie: boolean } | null> {
  if (request) {
    const cookieHeader = request.headers.get("cookie");
    const primary = parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);
    if (primary) return { token: primary, fromLegacyCookie: false };
    const legacy = parseCookieHeader(cookieHeader, LEGACY_SESSION_COOKIE_NAME);
    if (legacy) return { token: legacy, fromLegacyCookie: true };
    return null;
  }
  try {
    const cookieStore = await cookies();
    const primary = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (primary) return { token: primary, fromLegacyCookie: false };
    const legacy = cookieStore.get(LEGACY_SESSION_COOKIE_NAME)?.value;
    if (legacy) return { token: legacy, fromLegacyCookie: true };
    return null;
  } catch {
    return null;
  }
}

export function computeSlidingSessionExpiry(
  session: Pick<AuthSessionRecord, "createdAt" | "expiresAt" | "rememberMe">,
  nowMs = Date.now()
): { expiredByHardCap: boolean; nextExpiresAt?: string } {
  const createdMs = Date.parse(session.createdAt);
  const currentExpMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(createdMs) || !Number.isFinite(currentExpMs)) {
    return { expiredByHardCap: false };
  }

  const hardCapMs = createdMs + SESSION_ABSOLUTE_MAX_SECONDS * 1000;
  if (nowMs >= hardCapMs) {
    return { expiredByHardCap: true };
  }

  if (!session.rememberMe) {
    return { expiredByHardCap: false };
  }

  const desiredExpMs = Math.min(nowMs + SESSION_TTL_SECONDS * 1000, hardCapMs);
  if (desiredExpMs - currentExpMs >= SESSION_SLIDING_RENEW_THRESHOLD_SECONDS * 1000) {
    return {
      expiredByHardCap: false,
      nextExpiresAt: new Date(desiredExpMs).toISOString()
    };
  }
  return { expiredByHardCap: false };
}

export function parseSessionDeviceLabel(userAgent: string | null): string {
  if (!userAgent || !userAgent.trim()) return "Unknown device";
  const ua = userAgent;

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/CriOS\//i.test(ua) || (/Chrome\//i.test(ua) && !/Chromium/i.test(ua))) {
    browser = "Chrome";
  } else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) {
    browser = "Safari";
  }

  let os = "Device";
  if (/iPhone/i.test(ua)) os = "iPhone";
  else if (/iPad/i.test(ua)) os = "iPad";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Macintosh|Mac OS X/i.test(ua)) os = "macOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Linux/i.test(ua)) os = "Linux";

  return `${browser} on ${os}`;
}

export async function getSessionContext(
  request?: Request
): Promise<SessionContext | null> {
  const extracted = await extractSessionToken(request);
  if (!extracted) return null;

  const db = openLibraryDb();
  try {
    const session = findAuthSessionByToken(db, extracted.token);
    if (!session) return null;

    const nowMs = Date.now();
    const sliding = computeSlidingSessionExpiry(session, nowMs);
    if (sliding.expiredByHardCap) {
      deleteAuthSessionByToken(db, extracted.token);
      return null;
    }

    const user = findUserById(db, session.userId);
    if (!user || !user.emailVerifiedAt) return null;

    const nowIso = new Date(nowMs).toISOString();
    touchAuthSession(db, session.id, nowIso, sliding.nextExpiresAt);

    const effectiveExpiresAt = sliding.nextExpiresAt ?? session.expiresAt;
    const updatedSession: AuthSessionRecord = {
      ...session,
      lastSeenAt: nowIso,
      expiresAt: effectiveExpiresAt
    };

    let renewedCookie: SessionCookieOptions | undefined;
    if (sliding.nextExpiresAt || extracted.fromLegacyCookie) {
      const remainingSeconds = Math.max(
        60,
        Math.floor((Date.parse(effectiveExpiresAt) - nowMs) / 1000)
      );
      renewedCookie = {
        name: SESSION_COOKIE_NAME,
        value: extracted.token,
        httpOnly: true,
        sameSite: "lax",
        secure: request ? isHttpsOriginOrRequest(request) : false,
        path: "/",
        maxAge: remainingSeconds
      };
    }

    return {
      user: toAuthenticatedUser(db, user),
      session: updatedSession,
      renewedCookie
    };
  } finally {
    db.close();
  }
}

export async function getSessionUser(
  request?: Request
): Promise<AuthenticatedUser | null> {
  const ctx = await getSessionContext(request);
  return ctx?.user ?? null;
}

export async function requireSessionContext(
  request?: Request
): Promise<
  | { context: SessionContext; response?: never }
  | { context?: never; response: NextResponse }
> {
  const context = await getSessionContext(request);
  if (!context) {
    return {
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    };
  }
  return { context };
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
  options?: {
    isHttps?: boolean;
    userAgent?: string | null;
    rememberMe?: boolean;
  }
) {
  const rememberMe = options?.rememberMe !== false;
  const ttlSeconds = rememberMe
    ? SESSION_TTL_SECONDS
    : SHORT_SESSION_TTL_SECONDS;
  const rawToken = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  const record = createAuthSession(db, {
    userId,
    rawToken,
    expiresAt,
    userAgent: options?.userAgent ?? null,
    rememberMe
  });

  const cookieOptions: SessionCookieOptions = {
    name: SESSION_COOKIE_NAME,
    value: rawToken,
    httpOnly: true,
    sameSite: "lax",
    secure: Boolean(options?.isHttps),
    path: "/",
    maxAge: ttlSeconds
  };

  return {
    id: record.id,
    rawToken,
    expiresAt,
    rememberMe,
    cookieOptions
  };
}

export function listUserActiveSessions(
  userId: string,
  currentSessionId: string
): ActiveSessionSummary[] {
  const db = openLibraryDb();
  try {
    return listActiveAuthSessionsForUser(db, userId).map((s) => ({
      id: s.id,
      deviceLabel: parseSessionDeviceLabel(s.userAgent),
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      rememberMe: s.rememberMe,
      isCurrent: s.id === currentSessionId
    }));
  } finally {
    db.close();
  }
}

export function revokeUserSessionById(userId: string, sessionId: string): boolean {
  const db = openLibraryDb();
  try {
    return deleteAuthSessionByIdForUser(db, sessionId, userId);
  } finally {
    db.close();
  }
}

export async function revokeCurrentSession(request?: Request): Promise<boolean> {
  const extracted = await extractSessionToken(request);
  if (!extracted) return false;

  const db = openLibraryDb();
  try {
    return deleteAuthSessionByToken(db, extracted.token);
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

export function clearSessionCookieOptions(isHttps = false): SessionCookieOptions {
  return {
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 0
  };
}

export function clearLegacySessionCookieOptions(
  isHttps = false
): SessionCookieOptions {
  return {
    name: LEGACY_SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 0
  };
}
