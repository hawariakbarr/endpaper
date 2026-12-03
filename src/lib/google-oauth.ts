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

export function isHttpsOriginOrRequest(request: Request, origin?: string): boolean {
  if (origin?.startsWith("https://")) return true;
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  return request.url.startsWith("https://");
}

export function readCookieFromRequest(
  request: Request,
  name: string
): string | undefined {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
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
