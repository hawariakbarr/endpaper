import { NextResponse } from "next/server";

export interface AuthRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  failures: number[];
  lastSeenMs: number;
}

export const AUTH_MAX_FAILED_ATTEMPTS = 5;
export const AUTH_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const AUTH_MAX_TRACKED_KEYS = 10_000;

const buckets = new Map<string, BucketEntry>();

function normalizeIpv6Prefix64(rawIp: string): string | null {
  const withoutZone = rawIp.split("%")[0].replace(/^\[|\]$/g, "").toLowerCase();
  if (!withoutZone.includes(":")) return null;

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:203.0.113.5)
  const v4Mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(withoutZone);
  if (v4Mapped) return v4Mapped[1];

  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;

  const groups = [
    ...left,
    ...new Array<string>(missing).fill("0"),
    ...right
  ];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) {
    return null;
  }

  return `${groups
    .slice(0, 4)
    .map((g) => g.padStart(4, "0"))
    .join(":")}::/64`;
}

function normalizeClientKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const v6Prefix = normalizeIpv6Prefix64(trimmed);
  if (v6Prefix) return v6Prefix;

  const cleaned = trimmed.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Extracts the client rate-limit bucket key strictly from the authoritative
 * `x-client-ip` header injected by Caddy. Never falls back to client-spoofable
 * headers (`x-forwarded-for`, `x-real-ip`, `cf-connecting-ip`). Normalizes
 * IPv6 addresses to `/64` prefixes so a single allocation cannot rotate buckets.
 */
export function extractClientIp(request: Request): string {
  return normalizeClientKey(request.headers.get("x-client-ip")) || "local";
}

function pruneEntry(entry: BucketEntry, nowMs: number): void {
  const cutoff = nowMs - AUTH_WINDOW_MS;
  if (entry.failures.length > 0 && entry.failures[0] <= cutoff) {
    entry.failures = entry.failures.filter((ts) => ts > cutoff);
  }
}

function retrySecondsFor(failures: number[], nowMs: number): number {
  const idx = Math.max(0, failures.length - AUTH_MAX_FAILED_ATTEMPTS);
  return Math.max(1, Math.ceil((failures[idx] + AUTH_WINDOW_MS - nowMs) / 1000));
}

function evictLruIfAtCap(): void {
  while (buckets.size >= AUTH_MAX_TRACKED_KEYS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

export function checkAuthRateLimit(
  clientKey: string,
  nowMs = Date.now()
): AuthRateLimitResult {
  const entry = buckets.get(clientKey);
  if (!entry) {
    return {
      allowed: true,
      remaining: AUTH_MAX_FAILED_ATTEMPTS,
      retryAfterSeconds: 0
    };
  }

  pruneEntry(entry, nowMs);
  if (entry.failures.length === 0) {
    buckets.delete(clientKey);
    return {
      allowed: true,
      remaining: AUTH_MAX_FAILED_ATTEMPTS,
      retryAfterSeconds: 0
    };
  }

  if (entry.failures.length >= AUTH_MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: retrySecondsFor(entry.failures, nowMs)
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, AUTH_MAX_FAILED_ATTEMPTS - entry.failures.length),
    retryAfterSeconds: 0
  };
}

export function recordAuthFailure(
  clientKey: string,
  nowMs = Date.now()
): AuthRateLimitResult {
  let entry = buckets.get(clientKey);
  if (entry) {
    pruneEntry(entry, nowMs);
    // Re-insert so Map iteration order reflects true LRU order in O(1)
    buckets.delete(clientKey);
  } else {
    evictLruIfAtCap();
    entry = { failures: [], lastSeenMs: nowMs };
  }

  entry.failures.push(nowMs);
  entry.lastSeenMs = nowMs;
  buckets.set(clientKey, entry);

  if (entry.failures.length >= AUTH_MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: retrySecondsFor(entry.failures, nowMs)
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, AUTH_MAX_FAILED_ATTEMPTS - entry.failures.length),
    retryAfterSeconds: 0
  };
}

export function clearAuthFailures(clientKey: string): void {
  buckets.delete(clientKey);
}

export function getAuthRateLimiterSize(): number {
  return buckets.size;
}

export function resetAuthRateLimiter(): void {
  buckets.clear();
}

export function buildIdentifierBucketKey(identifier: string): string {
  const normalized = identifier.trim().toLowerCase().slice(0, 128);
  return `id:${normalized}`;
}

export function checkAuthRateLimits(
  keys: string[],
  nowMs = Date.now()
): AuthRateLimitResult {
  let worstBlocked: AuthRateLimitResult | null = null;
  let minRemaining = AUTH_MAX_FAILED_ATTEMPTS;

  for (const key of keys) {
    if (!key) continue;
    const res = checkAuthRateLimit(key, nowMs);
    if (!res.allowed) {
      if (!worstBlocked || res.retryAfterSeconds > worstBlocked.retryAfterSeconds) {
        worstBlocked = res;
      }
    } else if (res.remaining < minRemaining) {
      minRemaining = res.remaining;
    }
  }

  return (
    worstBlocked ?? {
      allowed: true,
      remaining: minRemaining,
      retryAfterSeconds: 0
    }
  );
}

export function recordAuthFailures(
  keys: string[],
  nowMs = Date.now()
): AuthRateLimitResult {
  let worstBlocked: AuthRateLimitResult | null = null;
  let minRemaining = AUTH_MAX_FAILED_ATTEMPTS;

  for (const key of keys) {
    if (!key) continue;
    const res = recordAuthFailure(key, nowMs);
    if (!res.allowed) {
      if (!worstBlocked || res.retryAfterSeconds > worstBlocked.retryAfterSeconds) {
        worstBlocked = res;
      }
    } else if (res.remaining < minRemaining) {
      minRemaining = res.remaining;
    }
  }

  return (
    worstBlocked ?? {
      allowed: true,
      remaining: minRemaining,
      retryAfterSeconds: 0
    }
  );
}

export function clearAuthFailuresForKeys(keys: string[]): void {
  for (const key of keys) {
    if (key) clearAuthFailures(key);
  }
}

export function tooManyRequestsResponse(
  retryAfterSeconds: number,
  messagePrefix = "Too many requests"
) {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return NextResponse.json(
    {
      error: `${messagePrefix}. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`
    },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) }
    }
  );
}
