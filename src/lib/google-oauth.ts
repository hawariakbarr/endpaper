import { isHttpsOriginOrRequest, readCookieFromRequest } from "@/lib/auth";

export { isHttpsOriginOrRequest, readCookieFromRequest };

export const GOOGLE_OAUTH_COOKIE_NAME = "ex_libris_mila_google_oauth";
export const GOOGLE_OAUTH_COOKIE_TTL_SECONDS = 60 * 10; // 10 minutes

export function resolveOAuthOrigin(request: Request): string {
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl) {
    return configuredAppUrl.replace(/\/+$/, "");
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.trim();
  if (forwardedHost) {
    const proto = forwardedProto === "https" ? "https" : "http";
    return `${proto}://${forwardedHost}`;
  }

  return new URL(request.url).origin;
}

export function clearGoogleOAuthCookieOptions() {
  return {
    name: GOOGLE_OAUTH_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0
  };
}
