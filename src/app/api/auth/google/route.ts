import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isGoogleOAuthConfigured } from "@/lib/auth";
import {
  GOOGLE_OAUTH_COOKIE_NAME,
  GOOGLE_OAUTH_COOKIE_TTL_SECONDS,
  isHttpsOriginOrRequest,
  resolveOAuthOrigin
} from "@/lib/google-oauth";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

export async function GET(request: Request) {
  if (!isGoogleOAuthConfigured()) {
    return NextResponse.json(
      { error: "Google Sign-In is not configured." },
      { status: 503 }
    );
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const origin = resolveOAuthOrigin(request);
  const redirectUri = `${origin}/api/auth/google/callback`;

  const state = crypto.randomBytes(32).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");

  const response = NextResponse.redirect(authUrl.toString(), { status: 302 });
  response.cookies.set({
    name: GOOGLE_OAUTH_COOKIE_NAME,
    value: JSON.stringify({ state, codeVerifier }),
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsOriginOrRequest(request, origin),
    path: "/",
    maxAge: GOOGLE_OAUTH_COOKIE_TTL_SECONDS
  });

  return response;
}
