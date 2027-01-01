import http from "node:http";
import https from "node:https";
import { SocksProxyAgent } from "socks-proxy-agent";
import type { EbookFormat, EbookMatch } from "@/types/library";
import {
  MAX_EBOOK_BYTES,
  REMOTE_EBOOK_SIZE_ERROR,
  createAbortError,
  isAbortError,
  isBlockedMetadataHost,
  parseSizeStringToBytes
} from "@/lib/ebook-storage";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";

const DEFAULT_LIBGEN_DOMAIN = "https://libgen.li";
const DEFAULT_SEARCH_TIMEOUT_MS = 4_000;
const ADS_TIMEOUT_MS = 15_000;
const CDN_TIMEOUT_MS = 60_000;
const DEFAULT_STALL_TIMEOUT_MS = 25_000;
const DEFAULT_BODY_TIMEOUT_MS = 120_000;
const DEFAULT_MIN_THROTTLE_PROBE_MS = 10_000;
const DEFAULT_PROGRESS_INTERVAL_MS = 200;
const THROTTLE_CHECK_MIN_BYTES = 4 * 1024 * 1024;
const PREFERRED_MAX_EPUB_BYTES = 8 * 1024 * 1024;
const SIZE_LIMIT_ERROR_MESSAGE = REMOTE_EBOOK_SIZE_ERROR;
const MAX_REDIRECT_HOPS = 5;
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class LibgenInvalidRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibgenInvalidRefError";
  }
}

export class LibgenDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibgenDownloadError";
  }
}

export interface LibgenProgressEvent {
  receivedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
}

export interface ResolveLibgenOptions {
  stallTimeoutMs?: number;
  bodyTimeoutMs?: number;
  minThrottleProbeMs?: number;
  progressIntervalMs?: number;
  onProgress?: (event: LibgenProgressEvent) => void;
  signal?: AbortSignal;
}

export interface ResolvedLibgenBuffer {
  buffer: Buffer;
  format: EbookFormat;
  filename: string;
}

export type LibgenProxyFetcher = (
  url: string,
  init: RequestInit,
  proxyUrl: string
) => Promise<Response>;

let customProxyFetcherForTests: LibgenProxyFetcher | null = null;
const socksAgentCache = new Map<string, SocksProxyAgent>();

export function setLibgenProxyFetcherForTests(
  fetcher: LibgenProxyFetcher | null
): void {
  customProxyFetcherForTests = fetcher;
}

function getLibgenDomain(): string {
  const raw = (process.env.LIBGEN_DOMAIN || DEFAULT_LIBGEN_DOMAIN).trim();
  return (raw || DEFAULT_LIBGEN_DOMAIN).replace(/\/+$/, "");
}

function getLibgenProxyUrl(): string | null {
  const raw = (process.env.LIBGEN_PROXY_URL || "").trim();
  return raw || null;
}

function getSocksAgent(proxyUrl: string): SocksProxyAgent {
  let agent = socksAgentCache.get(proxyUrl);
  if (!agent) {
    agent = new SocksProxyAgent(proxyUrl);
    socksAgentCache.set(proxyUrl, agent);
  }
  return agent;
}

function normalizeHeaders(
  headers?: HeadersInit
): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) {
    const out: Record<string, string> = {};
    headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    const out: Record<string, string> = {};
    for (const [k, v] of headers) out[k] = v;
    return out;
  }
  return { ...(headers as Record<string, string>) };
}

async function fetchViaSocksProxy(
  url: string,
  init: RequestInit,
  proxyUrl: string
): Promise<Response> {
  const parsed = new URL(url);
  const isHttps = parsed.protocol === "https:";
  const transport = isHttps ? https : http;
  const agent = getSocksAgent(proxyUrl);
  const reqHeaders = normalizeHeaders(init.headers);

  return new Promise<Response>((resolve, reject) => {
    const req = transport.request(
      parsed,
      {
        method: init.method || "GET",
        headers: reqHeaders,
        agent
      },
      (res) => {
        const status = res.statusCode || 500;
        const responseHeaders = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (Array.isArray(val)) {
            for (const item of val) responseHeaders.append(key, item);
          } else if (typeof val === "string") {
            responseHeaders.set(key, val);
          }
        }

        if (
          status === 204 ||
          status === 205 ||
          status === 304 ||
          (status >= 300 && status < 400)
        ) {
          res.resume();
          resolve(new Response(null, { status, headers: responseHeaders }));
          return;
        }

        let settled = false;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on("data", (chunk: Buffer) => {
              if (!settled) controller.enqueue(new Uint8Array(chunk));
            });
            res.on("end", () => {
              if (!settled) {
                settled = true;
                controller.close();
              }
            });
            res.on("error", (err) => {
              if (!settled) {
                settled = true;
                controller.error(err);
              }
            });
            res.on("aborted", () => {
              if (!settled) {
                settled = true;
                controller.error(
                  new LibgenDownloadError(
                    "LibGen CDN connection aborted mid-download."
                  )
                );
              }
            });
            res.on("close", () => {
              if (!settled && !res.complete) {
                settled = true;
                controller.error(
                  new LibgenDownloadError(
                    "LibGen CDN closed the connection before completing the download."
                  )
                );
              }
            });
          },
          cancel() {
            settled = true;
            res.destroy();
          }
        });

        resolve(new Response(body, { status, headers: responseHeaders }));
      }
    );

    const onAbort = () => {
      req.destroy(new Error("Request aborted"));
    };
    if (init.signal) {
      if (init.signal.aborted) {
        onAbort();
        return;
      }
      init.signal.addEventListener("abort", onAbort, { once: true });
    }

    req.on("error", (err) => {
      init.signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    req.on("close", () => {
      init.signal?.removeEventListener("abort", onAbort);
    });
    req.end();
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs: number }
): Promise<Response> {
  const { timeoutMs, signal: outerSignal, ...rest } = init;
  if (outerSignal?.aborted) {
    throw createAbortError(outerSignal);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const combinedSignal = outerSignal
    ? AbortSignal.any([controller.signal, outerSignal])
    : controller.signal;
  const proxyUrl = getLibgenProxyUrl();
  try {
    if (proxyUrl) {
      const proxyFn = customProxyFetcherForTests ?? fetchViaSocksProxy;
      return await proxyFn(url, { ...rest, signal: combinedSignal }, proxyUrl);
    }
    return await fetch(url, { ...rest, signal: combinedSignal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  init: RequestInit & { timeoutMs: number }
): Promise<Response> {
  const deadline = Date.now() + init.timeoutMs;
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw createAbortError(init.signal ?? undefined);
    }
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new LibgenDownloadError(
        `LibGen redirect used unsupported protocol: ${parsed.protocol}`
      );
    }
    if (isBlockedMetadataHost(parsed.hostname)) {
      throw new LibgenDownloadError(
        `LibGen download host blocked: ${parsed.hostname}.`
      );
    }

    let res: Response;
    try {
      res = await fetchWithTimeout(currentUrl, {
        ...init,
        timeoutMs: remainingMs,
        redirect: "manual"
      });
    } catch (err) {
      if (init.signal?.aborted || isAbortError(err)) throw err;
      if (err instanceof LibgenDownloadError) throw err;
      throw new LibgenDownloadError(
        `LibGen request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new LibgenDownloadError(
          `LibGen redirect (HTTP ${res.status}) missing Location header.`
        );
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new LibgenDownloadError("LibGen download exceeded maximum redirect hops.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new LibgenDownloadError("LibGen download exceeded maximum redirect hops.");
}

async function readResponseBytesBounded(
  res: Response,
  maxBytes: number,
  options?: ResolveLibgenOptions
): Promise<Buffer> {
  if (options?.signal?.aborted) {
    throw createAbortError(options.signal);
  }
  const rawLen = res.headers.get("content-length");
  const parsedLen = rawLen ? Number(rawLen) : NaN;
  const totalBytes =
    Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined;
  if (totalBytes !== undefined && totalBytes > maxBytes) {
    throw new Error(SIZE_LIMIT_ERROR_MESSAGE);
  }

  const stallTimeoutMs = options?.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const bodyTimeoutMs = options?.bodyTimeoutMs ?? DEFAULT_BODY_TIMEOUT_MS;
  const minThrottleProbeMs =
    options?.minThrottleProbeMs ?? DEFAULT_MIN_THROTTLE_PROBE_MS;
  const progressIntervalMs =
    options?.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const onProgress = options?.onProgress;
  const signal = options?.signal;

  const reader = res.body?.getReader();
  if (!reader) {
    let ab: ArrayBuffer;
    try {
      ab = await res.arrayBuffer();
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
      if (err instanceof LibgenDownloadError) throw err;
      throw new LibgenDownloadError(
        `LibGen CDN stream failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    if (ab.byteLength > maxBytes) {
      throw new Error(SIZE_LIMIT_ERROR_MESSAGE);
    }
    if (onProgress) {
      onProgress({
        receivedBytes: ab.byteLength,
        ...(totalBytes !== undefined ? { totalBytes } : {}),
        speedBytesPerSec: ab.byteLength
      });
    }
    return Buffer.from(ab);
  }

  const startedAt = Date.now();
  let lastProgressAt = 0;
  let lastEmittedBytes = -1;
  const chunks: Buffer[] = [];
  let total = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    if (force && total === lastEmittedBytes) return;
    const now = Date.now();
    if (
      !force &&
      progressIntervalMs > 0 &&
      lastProgressAt > 0 &&
      now - lastProgressAt < progressIntervalMs
    ) {
      return;
    }
    lastProgressAt = now;
    lastEmittedBytes = total;
    const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
    onProgress({
      receivedBytes: total,
      ...(totalBytes !== undefined ? { totalBytes } : {}),
      speedBytesPerSec: total / elapsedSec
    });
  };

  const readChunkWithTimeout = async (timeoutMs: number) => {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    if (timeoutMs <= 0) {
      throw new LibgenDownloadError(
        `LibGen CDN download timed out after ${(total / (1024 * 1024)).toFixed(1)} MB.`
      );
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const racers: Promise<ReadableStreamReadResult<Uint8Array>>[] = [
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              new LibgenDownloadError(
                `LibGen CDN download timed out after ${(total / (1024 * 1024)).toFixed(1)} MB.`
              )
            );
          }, timeoutMs);
        })
      ];
      if (signal) {
        racers.push(
          new Promise<never>((_, reject) => {
            onAbort = () => {
              void reader.cancel().catch(() => {});
              reject(createAbortError(signal));
            };
            signal.addEventListener("abort", onAbort, { once: true });
          })
        );
      }
      return await Promise.race(racers);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort && signal) signal.removeEventListener("abort", onAbort);
    }
  };

  try {
    for (;;) {
      const remainingBodyMs = bodyTimeoutMs - (Date.now() - startedAt);
      const stepTimeoutMs = Math.min(stallTimeoutMs, remainingBodyMs);
      const { done, value } = await readChunkWithTimeout(stepTimeoutMs);
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(SIZE_LIMIT_ERROR_MESSAGE);
        }
        chunks.push(Buffer.from(value));
        emitProgress(false);

        const elapsedMs = Date.now() - startedAt;
        if (
          totalBytes !== undefined &&
          totalBytes > THROTTLE_CHECK_MIN_BYTES &&
          elapsedMs >= minThrottleProbeMs &&
          total > 0 &&
          total < totalBytes
        ) {
          const speedBps = total / (elapsedMs / 1000);
          const estimatedTotalMs = (totalBytes / speedBps) * 1000;
          if (estimatedTotalMs > bodyTimeoutMs * 1.5) {
            await reader.cancel().catch(() => {});
            throw new LibgenDownloadError(
              `LibGen CDN is throttling this ${(totalBytes / (1024 * 1024)).toFixed(1)} MB file (~${Math.max(1, Math.round(speedBps / 1024))} KB/s). Pick a Z-Library/WeLib edition or a smaller EPUB.`
            );
          }
        }
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    if (signal?.aborted || isAbortError(err)) {
      throw signal?.aborted ? createAbortError(signal) : err;
    }
    if (err instanceof Error && err.message === SIZE_LIMIT_ERROR_MESSAGE) {
      throw err;
    }
    if (err instanceof LibgenDownloadError) {
      throw err;
    }
    throw new LibgenDownloadError(
      `LibGen CDN stream failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  emitProgress(true);
  return Buffer.concat(chunks);
}

// --- pure helpers ---

function decodeEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'");
}

function stripTags(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]*>/g, "")).trim();
}

function inferFormatFromMagic(buffer: Buffer): EbookFormat {
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return "epub";
  }
  return "pdf";
}

// --- public pure API ---

/** Pure: parse the libgen.li search table HTML into EbookMatch rows (epub/pdf only). */
export function parseLibgenSearchHtml(html: string): EbookMatch[] {
  const matches: EbookMatch[] = [];
  const seen = new Set<string>();
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  for (const row of rows) {
    const adsMatch = /href="(\/ads\.php\?md5=([0-9a-f]{32}))"/i.exec(row);
    const md5 = adsMatch ? adsMatch[2].toLowerCase() : null;
    if (!md5 || seen.has(md5)) continue;

    const extMatch =
      /<td[^>]*>\s*(epub|pdf|mobi|azw3|djvu|fb2|cbz|cbr)\s*<\/td>/i.exec(row);
    if (!extMatch) continue;
    const ext = extMatch[1].toLowerCase();
    if (ext !== "epub" && ext !== "pdf") continue;

    const cells = row.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? [];
    const titleCell = cells[0] || row;
    const titleMatch =
      /<a\b(?:"[^"]*"|'[^']*'|[^>"'])*>([\s\S]*?)<\/a>/i.exec(titleCell);
    const title = titleMatch ? stripTags(titleMatch[1]) : undefined;

    const authorCell = cells[1];
    const author = authorCell ? stripTags(authorCell) : undefined;
    const languageCell = cells[4];
    const language = normalizeToIsoLanguage(
      languageCell ? stripTags(languageCell) : undefined
    );

    const yearMatch = /<nobr>\s*(\d{4})\s*<\/nobr>/i.exec(row);
    const year = yearMatch ? Number(yearMatch[1]) : undefined;

    const sizeMatch = /\/file\.php\?id=\d+"[^>]*>([^<]+)</i.exec(row);
    const sizeToken = sizeMatch ? stripTags(sizeMatch[1]) : "";
    const sizeBytes = parseSizeStringToBytes(sizeToken);
    if (sizeBytes !== null && sizeBytes > MAX_EBOOK_BYTES) {
      continue;
    }

    const label = `${
      sizeToken ? `LibGen · ${ext} · ${sizeToken}` : `LibGen · ${ext}`
    }${languageLabelSuffix(language)}`;
    seen.add(md5);
    matches.push({
      format: ext,
      source: "libgen",
      label,
      downloadUrl: `libgen:${md5}`,
      ...(title ? { title } : {}),
      ...(author ? { authors: [author] } : {}),
      ...(year ? { publishedYear: year } : {}),
      ...(language ? { language } : {})
    });
  }
  return matches;
}

/** Pure: validate and normalize a "libgen:<md5>" source ref; returns the lowercase md5. */
export function parseLibgenSourceRef(ref: string): string {
  const trimmed = (ref || "").trim();
  const match = /^libgen:([a-fA-F0-9]{32})$/i.exec(trimmed);
  if (!match) {
    throw new LibgenInvalidRefError(
      `Invalid LibGen source reference: expected "libgen:<md5>".`
    );
  }
  return match[1].toLowerCase();
}

function rankByPreferredSize(matches: EbookMatch[]): EbookMatch[] {
  const preferred: EbookMatch[] = [];
  const oversized: EbookMatch[] = [];
  for (const match of matches) {
    const bytes = parseSizeStringToBytes(match.label);
    if (bytes !== null && bytes > PREFERRED_MAX_EPUB_BYTES) {
      oversized.push(match);
    } else {
      preferred.push(match);
    }
  }
  return [...preferred, ...oversized];
}

// --- network API ---

/** Never throws. Search libgen.li anonymously and return epub/pdf matches (cap 10). */
export async function searchLibgen(
  query: string,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<EbookMatch[]> {
  const trimmed = query.trim();
  if (!trimmed || signal?.aborted) return [];
  try {
    const url = `${getLibgenDomain()}/index.php?req=${encodeURIComponent(trimmed)}&res=25`;
    const res = await fetchWithSafeRedirects(url, {
      timeoutMs,
      signal,
      headers: { "user-agent": BROWSER_UA }
    });
    if (!res.ok) return [];
    const html = await res.text();
    const parsed = parseLibgenSearchHtml(html);
    const epubs = rankByPreferredSize(parsed.filter((m) => m.format === "epub"));
    const pdfs = rankByPreferredSize(parsed.filter((m) => m.format === "pdf"));
    return [...epubs, ...pdfs].slice(0, 10);
  } catch {
    return [];
  }
}

/**
 * Resolve "libgen:<md5>" to file bytes:
 *   GET /ads.php?md5=<md5>  ->  relative keyed link get.php?md5=<md5>&key=<KEY>
 *   GET <domain>/get.php?... (manual redirect loop with per-hop SSRF host validation)
 * The key is minted fresh per request; never persist it.
 */
export async function resolveLibgenBuffer(
  sourceRef: string,
  options?: ResolveLibgenOptions
): Promise<ResolvedLibgenBuffer> {
  if (options?.signal?.aborted) {
    throw createAbortError(options.signal);
  }
  const md5 = parseLibgenSourceRef(sourceRef);
  const domain = getLibgenDomain();

  const adsRes = await fetchWithSafeRedirects(`${domain}/ads.php?md5=${md5}`, {
    timeoutMs: ADS_TIMEOUT_MS,
    headers: { "user-agent": BROWSER_UA },
    signal: options?.signal
  });
  if (!adsRes.ok) {
    throw new LibgenDownloadError(
      `LibGen download page request failed with HTTP ${adsRes.status}.`
    );
  }
  const adsHtml = await adsRes.text();
  const linkMatch = /href="(get\.php\?md5=[0-9a-f]{32}&(?:amp;)?key=[^"]+)"/i.exec(
    adsHtml
  );
  if (!linkMatch) {
    throw new LibgenDownloadError(
      "LibGen download page did not expose a keyed get.php link."
    );
  }
  const getHref = decodeEntities(linkMatch[1]);
  const getUrl = `${domain}/${getHref}`;

  const cdnRes = await fetchWithSafeRedirects(getUrl, {
    timeoutMs: CDN_TIMEOUT_MS,
    headers: { "user-agent": BROWSER_UA },
    signal: options?.signal
  });
  if (!cdnRes.ok) {
    throw new LibgenDownloadError(
      `LibGen CDN request failed with HTTP ${cdnRes.status}.`
    );
  }
  const buffer = await readResponseBytesBounded(
    cdnRes,
    MAX_EBOOK_BYTES,
    options
  );
  const format = inferFormatFromMagic(buffer);
  return { buffer, format, filename: `libgen-${md5}.${format}` };
}
