export interface BudgetSignal {
  signal: AbortSignal;
  remainingMs: () => number;
  cleanup: () => void;
}

/**
 * Creates an AbortSignal bound to a deadline and optional parent signal.
 * Propagates cancellation cleanly to every downstream fetch and timer.
 */
export function createBudgetSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal
): BudgetSignal {
  const safeTimeout = Math.max(1, Math.trunc(timeoutMs));
  const deadline = Date.now() + safeTimeout;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Search budget exceeded", "TimeoutError"));
  }, safeTimeout);

  const signal = parentSignal
    ? AbortSignal.any([parentSignal, controller.signal])
    : controller.signal;

  const cleanup = () => {
    clearTimeout(timer);
  };

  if (parentSignal?.aborted) {
    cleanup();
  } else if (parentSignal) {
    parentSignal.addEventListener("abort", cleanup, { once: true });
  }

  return {
    signal,
    remainingMs: () => Math.max(0, deadline - Date.now()),
    cleanup
  };
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String(err.name) : "";
  return name === "AbortError" || name === "TimeoutError";
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  fallbackMs: number
): number {
  if (!headerValue) return fallbackMs;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(1000, Math.min(Number(trimmed) * 1000, 15 * 60 * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(delta, 15 * 60 * 1000);
  }
  return fallbackMs;
}

interface LruEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Bounded LRU cache with per-entry TTL and lazy + capacity eviction.
 */
export class BoundedLruCache<V> {
  private readonly store = new Map<string, LruEntry<V>>();
  private readonly maxEntries: number;

  constructor(maxEntries: number) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency (move to MRU position)
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number): void {
    if (ttlMs <= 0) return;
    const now = Date.now();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      // Sweep expired entries first; if still full, evict LRU (oldest key)
      for (const [k, v] of this.store) {
        if (v.expiresAt <= now) {
          this.store.delete(k);
        }
      }
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

interface BreakerState {
  state: "closed" | "open" | "half_open";
  consecutiveFailures: number;
  openUntil: number;
}

/**
 * 3-state per-provider circuit breaker (Closed / Open / Half-Open).
 * Honors Retry-After on HTTP 429 and ignores caller cancellations.
 */
export class ProviderCircuitBreaker {
  private readonly states = new Map<string, BreakerState>();
  private readonly failureThreshold: number;
  private readonly defaultCooldownMs: number;

  constructor(failureThreshold = 3, defaultCooldownMs = 60_000) {
    this.failureThreshold = failureThreshold;
    this.defaultCooldownMs = defaultCooldownMs;
  }

  canAttempt(providerId: string): boolean {
    const entry = this.states.get(providerId);
    if (!entry || entry.state === "closed") return true;
    const now = Date.now();
    if (entry.state === "open") {
      if (now >= entry.openUntil) {
        entry.state = "half_open";
        return true;
      }
      return false;
    }
    // half_open: allow probe
    return true;
  }

  recordSuccess(providerId: string): void {
    this.states.delete(providerId);
  }

  recordFailure(providerId: string, cooldownMs?: number): void {
    const entry = this.states.get(providerId) ?? {
      state: "closed" as const,
      consecutiveFailures: 0,
      openUntil: 0
    };
    entry.consecutiveFailures += 1;
    if (
      entry.state === "half_open" ||
      entry.consecutiveFailures >= this.failureThreshold
    ) {
      entry.state = "open";
      entry.openUntil = Date.now() + (cooldownMs ?? this.defaultCooldownMs);
    }
    this.states.set(providerId, entry);
  }

  openForRateLimit(providerId: string, retryAfterMs: number): void {
    this.states.set(providerId, {
      state: "open",
      consecutiveFailures: this.failureThreshold,
      openUntil: Date.now() + Math.max(1000, retryAfterMs)
    });
  }

  reset(): void {
    this.states.clear();
  }
}

/**
 * Coalesces concurrent identical upstream work so simultaneous callers share one execution.
 */
export class Singleflight<T> {
  private readonly inflight = new Map<string, Promise<T>>();

  run(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const promise = fn().finally(() => {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    });
    this.inflight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.inflight.clear();
  }
}
