import crypto from "node:crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "ex_libris_mila_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 180; // 180 days persistent on Mila's devices

function getSessionSecret(): string {
  return (
    process.env.AUTH_SESSION_SECRET ||
    process.env.MILA_PASSCODE ||
    "ex-libris-mila-local-dev-secret-2026"
  );
}

export function getConfiguredPasscode(): string {
  return (process.env.MILA_PASSCODE || "mila").trim();
}

export function isPasscodeCustomConfigured(): boolean {
  return Boolean(process.env.MILA_PASSCODE && process.env.MILA_PASSCODE.trim().length > 0);
}

export function createSessionToken(): string {
  const issuedAt = Date.now().toString();
  const payload = `mila:${issuedAt}`;
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("hex");
  return `${payload}:${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(":");
  if (parts.length !== 3) return false;
  const [user, issuedAt, providedSig] = parts;
  if (user !== "mila") return false;
  const issuedMs = Number(issuedAt);
  if (!Number.isFinite(issuedMs)) return false;
  if (Date.now() - issuedMs > SESSION_TTL_SECONDS * 1000) return false;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(`${user}:${issuedAt}`)
    .digest("hex");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyPasscodeInput(input: string): boolean {
  const expected = getConfiguredPasscode();
  const normalized = input.trim();
  const a = Buffer.from(normalized.toLowerCase(), "utf8");
  const b = Buffer.from(expected.toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function isAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export function getSessionCookieOptions(isHttps = false) {
  return {
    name: SESSION_COOKIE_NAME,
    value: createSessionToken(),
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps,
    path: "/",
    maxAge: SESSION_TTL_SECONDS
  };
}
