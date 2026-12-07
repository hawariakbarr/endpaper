import { NextResponse } from "next/server";
import {
  clearLegacySessionCookieOptions,
  clearSessionCookieOptions,
  isHttpsOriginOrRequest,
  listUserActiveSessions,
  requireSessionContext,
  revokeUserSessionById
} from "@/lib/auth";

export async function GET(request: Request) {
  const auth = await requireSessionContext(request);
  if (auth.response) return auth.response;

  const { user, session, renewedCookie } = auth.context;
  const sessions = listUserActiveSessions(user.id, session.id);

  const res = NextResponse.json(
    {
      currentSessionId: session.id,
      sessions
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  if (renewedCookie) {
    res.cookies.set(renewedCookie);
  }
  return res;
}

export async function DELETE(request: Request) {
  const auth = await requireSessionContext(request);
  if (auth.response) return auth.response;

  const { user, session } = auth.context;
  let targetId = "";
  try {
    const url = new URL(request.url);
    targetId = (url.searchParams.get("id") || "").trim();
  } catch {
    // ignore invalid URL
  }

  if (!targetId) {
    try {
      const body = (await request.json()) as { id?: string };
      targetId = (body?.id || "").trim();
    } catch {
      // ignore empty/invalid body
    }
  }

  if (!targetId) {
    return NextResponse.json(
      { error: "Session id is required." },
      { status: 400 }
    );
  }

  const revoked = revokeUserSessionById(user.id, targetId);
  if (!revoked) {
    return NextResponse.json(
      { error: "Session not found." },
      { status: 404 }
    );
  }

  const revokedCurrent = targetId === session.id;
  const res = NextResponse.json(
    { revoked: true, revokedCurrent },
    { status: 200 }
  );
  if (revokedCurrent) {
    const isHttps = isHttpsOriginOrRequest(request);
    res.cookies.set(clearSessionCookieOptions(isHttps));
    res.cookies.set(clearLegacySessionCookieOptions(isHttps));
  }
  return res;
}
