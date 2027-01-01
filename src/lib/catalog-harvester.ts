import type { DatabaseSync } from "node:sqlite";
import * as cheerio from "cheerio";
import type { EbookFormat } from "@/types/library";
import {
  type CatalogIndexItem,
  type CatalogSourceStatus,
  recordSourceHealth,
  upsertCatalogIndexItems
} from "@/lib/catalog-index";
import {
  parseGutendexPayload,
  parseStandardEbooksCatalogHtml
} from "@/lib/ebook-discovery";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import { normalizeToIsoLanguage } from "@/lib/language";
import { getHarvestSources, type SourceRecord } from "@/lib/source-registry";
import { openLibraryDb } from "@/lib/sqlite-store";

export interface RateLimiter {
  schedule<T>(fn: () => Promise<T>): Promise<T>;
}

export interface PreFlightResult {
  ok: boolean;
  reason?: string;
}

export type SkipReason =
  | "commercial_skip"
  | "view_only"
  | "missing_rights_marker"
  | "unsupported_format"
  | "unapproved_host"
  | "no_download_link";

export type SkipCounts = Record<SkipReason, number>;

export interface HtmlCandidate {
  title: string;
  authors: string[];
  detailUrl?: string;
  directDownloadUrl?: string;
  directFormat?: EbookFormat;
  coverUrl?: string;
  synopsis?: string;
  publishedYear?: number;
  rightsEvidence?: string;
}

export interface HtmlCandidateExtraction {
  candidates: HtmlCandidate[];
  skipped: SkipCounts;
  nextPageUrl?: string;
}

export type HtmlDownloadExtraction =
  | {
      ok: true;
      format: EbookFormat;
      downloadUrl: string;
      title?: string;
      authors?: string[];
      coverUrl?: string;
      synopsis?: string;
      rightsEvidence?: string;
    }
  | {
      ok: false;
      reason: Exclude<SkipReason, "missing_rights_marker">;
    };

export interface GallicaSruRecord {
  arkId: string;
  title: string;
  authors: string[];
  publishedYear?: number;
  language?: string;
  synopsis?: string;
  ocrSample?: string;
  rightsEvidence?: string;
  epubUrl?: string;
  pdfUrl?: string;
  coverUrl: string;
}

export interface GallicaSruParseResult {
  records: GallicaSruRecord[];
  skipped: SkipCounts;
  nextStartRecord?: number;
  totalRecords?: number;
}

export interface HarvestOptions {
  sourceId?: string;
  query?: string;
  fallbackQueries?: string[];
  maxPages?: number;
  dryRun?: boolean;
  db?: DatabaseSync;
  dbPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  skipRateDelay?: boolean;
}

export interface SourceHarvestReport {
  sourceId: string;
  sourceName: string;
  priority: number;
  engine: SourceRecord["engine"];
  status: CatalogSourceStatus;
  attempts: number;
  pagesFetched: number;
  itemsHarvested: number;
  substitutedCount: number;
  skippedCount: number;
  skipped: SkipCounts;
  error?: string;
  items: CatalogIndexItem[];
}

export interface CatalogHarvestSummary {
  ok: boolean;
  dryRun: boolean;
  ranAt: string;
  sources: SourceHarvestReport[];
}

const DEFAULT_DOWN_MARKERS = [
  "cf-mitigated",
  "attention required!",
  "just a moment",
  "scheduled maintenance"
];

const DEFAULT_USER_AGENT =
  "EndpaperCatalogHarvester/1.0 (+https://github.com/hawariakbarr/endpaper; open-access)";

function createEmptySkipCounts(): SkipCounts {
  return {
    commercial_skip: 0,
    view_only: 0,
    missing_rights_marker: 0,
    unsupported_format: 0,
    unapproved_host: 0,
    no_download_link: 0
  };
}

function mergeSkipCounts(target: SkipCounts, delta: Partial<SkipCounts>): void {
  for (const key of Object.keys(target) as SkipReason[]) {
    target[key] += delta[key] ?? 0;
  }
}

function totalSkipped(counts: SkipCounts): number {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}

function normalizeFold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function findMatchingMarker(text: string, markers?: string[]): string | undefined {
  if (!markers || markers.length === 0) return undefined;
  const folded = normalizeFold(text);
  for (const marker of markers) {
    const foldedMarker = normalizeFold(marker.trim());
    if (foldedMarker && folded.includes(foldedMarker)) {
      return marker.trim();
    }
  }
  return undefined;
}

function resolveAbsoluteUrl(href: string, baseUrl: string): string | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    /^javascript:/i.test(trimmed) ||
    /^mailto:/i.test(trimmed)
  ) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

function detectLinkFormat(
  href: string,
  anchorText: string,
  typeAttr = ""
): "epub" | "pdf" | "mobi" | "txt" | null {
  const combined = `${href} ${typeAttr}`.toLowerCase();
  const text = anchorText.toLowerCase();

  if (
    /\.epub(?:[?#]|$)/i.test(href) ||
    /[?&](?:format|type)=epub\b/i.test(href) ||
    /\/download\/epub\b/i.test(href) ||
    combined.includes("application/epub") ||
    /\bepub\b/i.test(text)
  ) {
    return "epub";
  }
  if (
    /\.pdf(?:[?#]|$)/i.test(href) ||
    /[?&](?:format|type)=pdf\b/i.test(href) ||
    /\/download\/pdf\b/i.test(href) ||
    combined.includes("application/pdf") ||
    /\bpdf\b/i.test(text)
  ) {
    return "pdf";
  }
  if (
    /\.(?:mobi|azw3?|prc)(?:[?#]|$)/i.test(href) ||
    /[?&](?:format|type)=(?:mobi|kindle|azw3?)\b/i.test(href) ||
    /\b(?:mobi|kindle|azw3?)\b/i.test(text)
  ) {
    return "mobi";
  }
  if (
    /\.txt(?:[?#]|$)/i.test(href) ||
    /[?&](?:format|type)=(?:txt|text)\b/i.test(href) ||
    /\b(?:plain\s*text|txt)\b/i.test(text)
  ) {
    return "txt";
  }
  return null;
}

/**
 * Enforces both max concurrent in-flight tasks and minimum inter-request spacing
 * (>= 1000 / rps ms between consecutive starts).
 */
export function createRateLimiter(
  rps: number,
  concurrency: number
): RateLimiter {
  const safeRps = Number.isFinite(rps) && rps > 0 ? rps : 0.5;
  const safeConcurrency =
    Number.isFinite(concurrency) && concurrency >= 1
      ? Math.floor(concurrency)
      : 1;
  const minIntervalMs = Math.ceil(1000 / safeRps);

  let inFlight = 0;
  let nextAllowedAt = 0;
  const waiters: Array<() => void> = [];

  const acquireSlot = async (): Promise<void> => {
    if (inFlight >= safeConcurrency) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    }
    inFlight += 1;
  };

  const releaseSlot = (): void => {
    inFlight = Math.max(0, inFlight - 1);
    const next = waiters.shift();
    if (next) next();
  };

  const waitForSpacing = async (): Promise<void> => {
    const now = Date.now();
    const scheduledAt = Math.max(now, nextAllowedAt);
    nextAllowedAt = scheduledAt + minIntervalMs;
    const delayMs = scheduledAt - now;
    if (delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  };

  return {
    async schedule<T>(fn: () => Promise<T>): Promise<T> {
      await acquireSlot();
      try {
        await waitForSpacing();
        return await fn();
      } finally {
        releaseSlot();
      }
    }
  };
}

/**
 * Evaluates a pre-flight HTTP response for Cloudflare challenges, maintenance
 * pages, HTTP errors, or empty/unusable HTML/SRU bodies.
 */
export function checkPreFlightResponse(
  status: number,
  headers: Headers,
  body: string,
  source: SourceRecord
): PreFlightResult {
  const cfMitigated = headers.get("cf-mitigated")?.toLowerCase() ?? "";
  if (cfMitigated.includes("challenge") || cfMitigated.includes("block")) {
    return { ok: false, reason: "cloudflare_challenge" };
  }

  if (status === 403 || status === 429 || status === 503 || status >= 500) {
    return { ok: false, reason: `http_${status}` };
  }

  const markers = Array.from(
    new Set([
      ...DEFAULT_DOWN_MARKERS,
      ...(source.pre_flight?.down_markers ?? [])
    ])
  );
  const hitMarker = findMatchingMarker(body, markers);
  if (hitMarker) {
    return { ok: false, reason: `down_marker:${hitMarker}` };
  }

  if (status < 200 || status >= 400) {
    return { ok: false, reason: `http_${status}` };
  }

  if (source.engine === "html") {
    const $ = cheerio.load(body);
    let discoverableLinks = 0;
    $("a[href]").each((_idx, el) => {
      const href = $(el).attr("href") ?? "";
      if (resolveAbsoluteUrl(href, "https://example.invalid/")) {
        discoverableLinks += 1;
      }
    });
    const minLinks = source.pre_flight?.min_links ?? 1;
    if (discoverableLinks < minLinks) {
      return { ok: false, reason: "zero_discoverable_links" };
    }
  } else if (source.engine === "sru") {
    if (!/<(?:[a-z0-9_-]+:)?(?:searchRetrieveResponse|record)\b/i.test(body)) {
      return { ok: false, reason: "invalid_sru_response" };
    }
  }

  return { ok: true };
}

/**
 * Parses an HTML catalog/search listing page, filtering out commercial and
 * view-only items, verifying rights markers, and extracting candidate links.
 */
export function extractHtmlCandidates(
  html: string,
  baseUrl: string,
  source: SourceRecord
): HtmlCandidateExtraction {
  const $ = cheerio.load(html);
  const skipped = createEmptySkipCounts();
  const candidates: HtmlCandidate[] = [];
  const seenKeys = new Set<string>();

  const paginationSelector =
    source.discover?.pagination_selector ||
    "a[rel='next'], a.next, a.pager-next, li.next a";
  let nextPageUrl: string | undefined;
  const nextHref = $(paginationSelector).first().attr("href");
  if (nextHref) {
    const resolvedNext = resolveAbsoluteUrl(nextHref, baseUrl);
    if (resolvedNext && resolvedNext !== baseUrl) {
      nextPageUrl = resolvedNext;
    }
  }

  const itemSelector =
    source.discover?.item_selector ||
    "article, [itemtype*='Book'], .book, .book-card, .book-item, .result, .record, .item, li";
  const getTagName = (node: unknown): string =>
    typeof node === "object" &&
    node !== null &&
    "tagName" in node &&
    typeof (node as { tagName?: unknown }).tagName === "string"
      ? (node as { tagName: string }).tagName.toLowerCase()
      : "";

  const matchedNodes = $(itemSelector)
    .toArray()
    .filter((node) => {
      const $node = $(node);
      if ($node.find("a[href]").length === 0) return false;
      // Avoid outer wrapper elements that wrap multiple candidate cards
      if ($node.find(itemSelector).length > 0 && getTagName(node) !== "li") {
        return false;
      }
      return true;
    });

  const nodesToInspect =
    matchedNodes.length > 0 ? matchedNodes : $("a[href]").toArray();

  const rightsMarkers = source.rights_marker ?? [];
  const anyNodeHasRightsMarker =
    rightsMarkers.length > 0 &&
    nodesToInspect.some((node) =>
      Boolean(findMatchingMarker($(node).text(), rightsMarkers))
    );
  const pageRightsEvidence =
    rightsMarkers.length > 0
      ? findMatchingMarker($.root().text(), rightsMarkers)
      : undefined;

  const skipMarkers = source.extract?.skip_markers ?? [];
  const viewOnlyMarkers = source.extract?.view_only_markers ?? [];
  const skipFormats = new Set(
    (source.extract?.skip_formats ?? []).map((f) => f.toLowerCase())
  );
  const formatPreference = source.extract?.format_preference ?? ["epub", "pdf"];

  for (const node of nodesToInspect) {
    const $node = $(node);
    const nodeText = $node.text().replace(/\s+/g, " ").trim();
    const links =
      getTagName(node) === "a" ? [node] : $node.find("a[href]").toArray();
    const hrefs = links
      .map((a) => ({
        rawHref: $(a).attr("href") ?? "",
        resolved: resolveAbsoluteUrl($(a).attr("href") ?? "", baseUrl),
        text: $(a).text().replace(/\s+/g, " ").trim(),
        type: $(a).attr("type") ?? ""
      }))
      .filter((entry) => Boolean(entry.resolved));

    if (hrefs.length === 0) continue;

    // Skip pagination links themselves when falling back to anchor scanning
    if (
      hrefs.length === 1 &&
      nextPageUrl &&
      hrefs[0].resolved === nextPageUrl
    ) {
      continue;
    }

    const combinedSearchText = `${nodeText} ${hrefs.map((h) => h.rawHref).join(" ")}`;

    if (findMatchingMarker(combinedSearchText, skipMarkers)) {
      skipped.commercial_skip += 1;
      continue;
    }

    if (findMatchingMarker(nodeText, viewOnlyMarkers)) {
      skipped.view_only += 1;
      continue;
    }

    let rightsEvidence: string | undefined;
    if (rightsMarkers.length > 0) {
      rightsEvidence = findMatchingMarker(nodeText, rightsMarkers);
      if (!rightsEvidence) {
        if (anyNodeHasRightsMarker || !pageRightsEvidence) {
          skipped.missing_rights_marker += 1;
          continue;
        }
        rightsEvidence = pageRightsEvidence;
      }
    }

    // Separate direct download links from detail page links
    const directByFormat = new Map<EbookFormat, string>();
    let sawSkippedFormat = false;
    let detailUrl: string | undefined;

    for (const link of hrefs) {
      const resolved = link.resolved!;
      const detected = detectLinkFormat(resolved, link.text, link.type);
      if (detected === "epub" || detected === "pdf") {
        if (!directByFormat.has(detected)) {
          directByFormat.set(detected, resolved);
        }
      } else if (detected && skipFormats.has(detected)) {
        sawSkippedFormat = true;
      } else if (!detailUrl) {
        detailUrl = resolved;
      }
    }

    let directFormat: EbookFormat | undefined;
    let directDownloadUrl: string | undefined;
    for (const preferred of formatPreference) {
      const url = directByFormat.get(preferred);
      if (url) {
        directFormat = preferred;
        directDownloadUrl = url;
        break;
      }
    }

    if (!directDownloadUrl && !detailUrl) {
      if (sawSkippedFormat) {
        skipped.unsupported_format += 1;
      } else {
        skipped.no_download_link += 1;
      }
      continue;
    }

    const titleSelector =
      source.discover?.title_selector ||
      "h1, h2, h3, h4, .title, .book-title, [itemprop='name']";
    const authorSelector =
      source.discover?.author_selector || ".author, [itemprop='author']";

    const rawTitle =
      $node.find(titleSelector).first().text().replace(/\s+/g, " ").trim() ||
      hrefs.find((h) => h.text.length >= 2)?.text ||
      "";
    const title = rawTitle.trim();
    if (!title) continue;

    const authors = $node
      .find(authorSelector)
      .toArray()
      .map((el) => $(el).text().replace(/\s+/g, " ").trim())
      .filter(Boolean);

    const coverSrc = $node.find("img[src]").first().attr("src");
    const coverUrl = coverSrc
      ? resolveAbsoluteUrl(coverSrc, baseUrl) ?? undefined
      : undefined;

    const yearMatch = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(nodeText);
    const publishedYear = yearMatch ? Number(yearMatch[1]) : undefined;

    const dedupeKey = directDownloadUrl || detailUrl || title.toLowerCase();
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    candidates.push({
      title,
      authors,
      ...(detailUrl ? { detailUrl } : {}),
      ...(directDownloadUrl ? { directDownloadUrl, directFormat } : {}),
      ...(coverUrl ? { coverUrl } : {}),
      ...(publishedYear ? { publishedYear } : {}),
      ...(rightsEvidence ? { rightsEvidence } : {})
    });
  }

  return {
    candidates,
    skipped,
    ...(nextPageUrl ? { nextPageUrl } : {})
  };
}

/**
 * Extracts the preferred EPUB or PDF download URL from a book detail page HTML,
 * rejecting commercial/view-only pages and MOBI/TXT-only records.
 */
export function extractHtmlDownloadLink(
  html: string,
  pageUrl: string,
  source: SourceRecord
): HtmlDownloadExtraction {
  const $ = cheerio.load(html);
  const pageText = $.root().text().replace(/\s+/g, " ").trim();
  const allHrefs = $("a[href]")
    .toArray()
    .map((el) => $(el).attr("href") ?? "")
    .join(" ");

  if (
    findMatchingMarker(
      `${pageText} ${allHrefs}`,
      source.extract?.skip_markers ?? []
    )
  ) {
    return { ok: false, reason: "commercial_skip" };
  }

  if (findMatchingMarker(pageText, source.extract?.view_only_markers ?? [])) {
    return { ok: false, reason: "view_only" };
  }

  const skipFormats = new Set(
    (source.extract?.skip_formats ?? []).map((f) => f.toLowerCase())
  );
  const formatPreference = source.extract?.format_preference ?? ["epub", "pdf"];
  const foundByFormat = new Map<EbookFormat, string>();
  let sawSkippedFormat = false;
  let sawUnapprovedHost = false;

  $("a[href]").each((_idx, el) => {
    const rawHref = $(el).attr("href") ?? "";
    const resolved = resolveAbsoluteUrl(rawHref, pageUrl);
    if (!resolved) return;

    const anchorText = $(el).text().replace(/\s+/g, " ").trim();
    const typeAttr = $(el).attr("type") ?? "";
    const detected = detectLinkFormat(resolved, anchorText, typeAttr);

    if (detected === "epub" || detected === "pdf") {
      if (!isApprovedRemoteEbookUrl(resolved)) {
        sawUnapprovedHost = true;
        return;
      }
      if (!foundByFormat.has(detected)) {
        foundByFormat.set(detected, resolved);
      }
    } else if (detected && skipFormats.has(detected)) {
      sawSkippedFormat = true;
    }
  });

  for (const format of formatPreference) {
    const downloadUrl = foundByFormat.get(format);
    if (downloadUrl) {
      const title =
        $("h1").first().text().replace(/\s+/g, " ").trim() || undefined;
      const authors = $(".author, [itemprop='author']")
        .toArray()
        .map((el) => $(el).text().replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const coverSrc = $("img[src]").first().attr("src");
      const coverUrl = coverSrc
        ? resolveAbsoluteUrl(coverSrc, pageUrl) ?? undefined
        : undefined;
      const rightsEvidence = findMatchingMarker(pageText, source.rights_marker);

      return {
        ok: true,
        format,
        downloadUrl,
        ...(title ? { title } : {}),
        ...(authors.length > 0 ? { authors } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        ...(rightsEvidence ? { rightsEvidence } : {})
      };
    }
  }

  if (sawSkippedFormat) {
    return { ok: false, reason: "unsupported_format" };
  }
  if (sawUnapprovedHost) {
    return { ok: false, reason: "unapproved_host" };
  }
  return { ok: false, reason: "no_download_link" };
}

function getXmlFieldValues(
  $: cheerio.CheerioAPI,
  recordEl: Parameters<cheerio.CheerioAPI>[0],
  localName: string
): string[] {
  const lower = localName.toLowerCase();
  const values: string[] = [];
  $(recordEl)
    .find("*")
    .each((_idx, el) => {
      const tagName =
        "tagName" in el && typeof el.tagName === "string"
          ? el.tagName.toLowerCase()
          : "";
      const stripped = tagName.includes(":")
        ? tagName.split(":").pop() || ""
        : tagName;
      if (stripped === lower) {
        const text = $(el).text().replace(/\s+/g, " ").trim();
        if (text) values.push(text);
      }
    });
  return values;
}

/**
 * Pure parser for Gallica BnF SRU 1.2 XML searchRetrieve responses.
 * Validates rights markers, extracts ARK identifiers, and expands EPUB/PDF templates.
 */
export function parseGallicaSruXml(
  xml: string,
  source: SourceRecord
): GallicaSruParseResult {
  const $ = cheerio.load(xml, { xmlMode: true });
  const skipped = createEmptySkipCounts();
  const records: GallicaSruRecord[] = [];
  const seenArks = new Set<string>();

  const rootNodes = $.root().find("*").toArray();
  let nextStartRecord: number | undefined;
  let totalRecords: number | undefined;
  const recordNodes: typeof rootNodes = [];

  for (const node of rootNodes) {
    const tag =
      "tagName" in node && typeof node.tagName === "string"
        ? node.tagName.toLowerCase()
        : "";
    const local = tag.includes(":") ? tag.split(":").pop() || "" : tag;
    if (local === "record") {
      recordNodes.push(node);
    } else if (local === "nextrecordposition" && nextStartRecord === undefined) {
      const num = Number($(node).text().trim());
      if (Number.isInteger(num) && num > 0) nextStartRecord = num;
    } else if (local === "numberofrecords" && totalRecords === undefined) {
      const num = Number($(node).text().trim());
      if (Number.isInteger(num) && num >= 0) totalRecords = num;
    }
  }

  const epubTemplate =
    source.extract?.url_templates?.epub ||
    "https://gallica.bnf.fr/ark:/12148/<<ARK>>.epub";
  const pdfTemplate =
    source.extract?.url_templates?.pdf ||
    "https://gallica.bnf.fr/ark:/12148/<<ARK>>.pdf";

  for (const recordEl of recordNodes) {
    const titles = getXmlFieldValues($, recordEl, "title");
    const title = titles[0];
    if (!title) continue;

    const identifiers = getXmlFieldValues($, recordEl, "identifier");
    let arkId: string | undefined;
    for (const ident of identifiers) {
      const match = /ark:\/12148\/([a-z0-9]+)/i.exec(ident);
      if (match) {
        arkId = match[1];
        break;
      }
    }
    if (!arkId || seenArks.has(arkId)) continue;

    const rightsTexts = getXmlFieldValues($, recordEl, "rights");
    const rightsJoined = rightsTexts.join(" ");
    let rightsEvidence: string | undefined;
    if (source.rights_marker && source.rights_marker.length > 0) {
      rightsEvidence =
        findMatchingMarker(rightsJoined, source.rights_marker) ||
        findMatchingMarker(rightsJoined, ["public domain"]);
      if (!rightsEvidence) {
        skipped.missing_rights_marker += 1;
        continue;
      }
    }

    const creators = getXmlFieldValues($, recordEl, "creator").slice(0, 4);
    const dates = getXmlFieldValues($, recordEl, "date");
    const yearMatch = dates.join(" ").match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    const publishedYear = yearMatch ? Number(yearMatch[1]) : undefined;

    const langs = getXmlFieldValues($, recordEl, "language");
    const language =
      normalizeToIsoLanguage(langs[0]) ||
      normalizeToIsoLanguage(source.language);

    const descriptions = getXmlFieldValues($, recordEl, "description");
    const fullDescription = descriptions[0];
    const synopsis = fullDescription?.slice(0, 600);
    const ocrSample = fullDescription?.slice(0, 5000);

    seenArks.add(arkId);
    records.push({
      arkId,
      title,
      authors: creators.length > 0 ? creators : ["Unknown Author"],
      ...(publishedYear ? { publishedYear } : {}),
      ...(language ? { language } : {}),
      ...(synopsis ? { synopsis } : {}),
      ...(ocrSample ? { ocrSample } : {}),
      ...(rightsEvidence ? { rightsEvidence } : {}),
      epubUrl: epubTemplate.replace(/<<ARK>>/g, arkId),
      pdfUrl: pdfTemplate.replace(/<<ARK>>/g, arkId),
      coverUrl: `https://gallica.bnf.fr/ark:/12148/${arkId}.thumbnail`
    });
  }

  return {
    records,
    skipped,
    ...(nextStartRecord !== undefined ? { nextStartRecord } : {}),
    ...(totalRecords !== undefined ? { totalRecords } : {})
  };
}

function isGarbledOcrToken(rawToken: string): boolean {
  if (!rawToken) return false;
  if (/[\uFFFD\u0000-\u001F]/.test(rawToken)) return true;

  const core = rawToken.replace(/^[.,;:!?'"()[\]{}«»—–-]+|[.,;:!?'"()[\]{}«»—–-]+$/g, "");
  if (!core) {
    // Pure punctuation runs of 3+ non-ellipsis characters indicate OCR noise
    return rawToken.length >= 3 && rawToken !== "...";
  }

  // Pure numbers or years are valid tokens
  if (/^\d+(?:[.,/-]\d+)*$/.test(core)) return false;

  // Embedded OCR noise characters inside words (e.g. "m@ison", "l|vre", "t~xt", "§")
  if (/[^a-zA-Z\u00C0-\u024F0-9'’-]/.test(core)) return true;

  // Digits embedded inside letters (e.g., "m1s3rables", "b00k")
  if (/[a-zA-Z\u00C0-\u024F]\d+[a-zA-Z\u00C0-\u024F]/.test(core)) return true;
  if (/^\d+[a-zA-Z\u00C0-\u024F]{2,}$/.test(core)) return true;

  // Repeated punctuation or abnormal alternating case (e.g., "aBcDe")
  if (/[a-z][A-Z][a-z][A-Z]/.test(core)) return true;

  // 6+ consecutive consonants or >=5 letters with no vowel (excluding Roman numerals)
  if (
    core.length >= 5 &&
    !/^[ivxlcdm]+$/i.test(core) &&
    !/[aeiouyàâäéèêëîïôöùûüáíóúñœæ]/i.test(core)
  ) {
    return true;
  }
  if (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(core)) return true;

  return false;
}

/**
 * Inspects up to 500 words of extracted text and flags "low" when > 5% of tokens
 * appear garbled or non-word (OCR corruption threshold for digitized scans).
 */
export function scoreOcrQuality(sampleText: string): "ok" | "low" {
  const tokens = sampleText
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 500);
  if (tokens.length < 10) return "ok";

  let garbled = 0;
  for (const token of tokens) {
    if (isGarbledOcrToken(token)) {
      garbled += 1;
    }
  }
  return garbled / tokens.length > 0.05 ? "low" : "ok";
}

function renderSourceEntryUrl(source: SourceRecord, query?: string): string {
  const entries = source.entry ?? [];
  const trimmedQuery = query?.trim();

  if (source.engine === "sru") {
    const template = entries[0] || "";
    const cql = trimmedQuery
      ? `gallica all "${trimmedQuery.replace(/"/g, "")}"`
      : source.discover?.default_cql || 'dc.type all "monographie"';
    return template.replace(/<<CQL>>/g, encodeURIComponent(cql));
  }

  if (trimmedQuery) {
    const searchEntry = entries.find((entry) => entry.includes("<<QUERY>>"));
    if (searchEntry) {
      return searchEntry.replace(/<<QUERY>>/g, encodeURIComponent(trimmedQuery));
    }
  }

  const staticEntry =
    entries.find((entry) => !entry.includes("<<QUERY>>") && !entry.includes("<<CQL>>")) ||
    entries[0] ||
    "";
  return staticEntry
    .replace(/<<QUERY>>/g, encodeURIComponent(trimmedQuery || ""))
    .replace(
      /<<CQL>>/g,
      encodeURIComponent(source.discover?.default_cql || 'dc.type all "monographie"')
    );
}

async function timedFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        ...(init.headers as Record<string, string> | undefined)
      },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveFallbackSubstitutions(
  downSource: SourceRecord,
  queries: string[],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<CatalogIndexItem[]> {
  const fallbackIds = downSource.fallback_sources ?? [];
  if (fallbackIds.length === 0 || queries.length === 0) {
    return [];
  }

  const substituted: CatalogIndexItem[] = [];
  const seenUrls = new Set<string>();

  for (const rawQuery of queries) {
    const query = rawQuery.trim();
    if (!query) continue;

    for (const fallbackId of fallbackIds) {
      try {
        if (fallbackId === "gutendex") {
          const url = `https://gutendex.com/books/?search=${encodeURIComponent(query)}`;
          const res = await timedFetch(fetchImpl, url, { method: "GET" }, timeoutMs);
          if (!res.ok) continue;
          const payload = (await res.json()) as Parameters<typeof parseGutendexPayload>[0];
          const matches = parseGutendexPayload(payload).slice(0, 4);
          for (const match of matches) {
            if (
              !match.title ||
              seenUrls.has(match.downloadUrl) ||
              !isApprovedRemoteEbookUrl(match.downloadUrl)
            ) {
              continue;
            }
            seenUrls.add(match.downloadUrl);
            substituted.push({
              sourceId: "gutendex",
              title: match.title,
              authors: match.authors ?? [],
              format: match.format,
              downloadUrl: match.downloadUrl,
              language: match.language,
              rightsEvidence: "Project Gutenberg public domain fallback",
              sourceSubstitutedFrom: downSource.id
            });
          }
        } else if (fallbackId === "standard_ebooks") {
          const url = `https://standardebooks.org/ebooks?query=${encodeURIComponent(query)}`;
          const res = await timedFetch(
            fetchImpl,
            url,
            { method: "GET", headers: { Accept: "text/html,application/xhtml+xml" } },
            timeoutMs
          );
          if (!res.ok) continue;
          const html = await res.text();
          const matches = parseStandardEbooksCatalogHtml(html).slice(0, 4);
          for (const match of matches) {
            if (
              !match.title ||
              seenUrls.has(match.downloadUrl) ||
              !isApprovedRemoteEbookUrl(match.downloadUrl)
            ) {
              continue;
            }
            seenUrls.add(match.downloadUrl);
            substituted.push({
              sourceId: "standard_ebooks",
              title: match.title,
              authors: match.authors ?? [],
              format: match.format,
              downloadUrl: match.downloadUrl,
              coverUrl: match.coverUrl,
              language: "en",
              rightsEvidence: "Standard Ebooks public domain fallback",
              sourceSubstitutedFrom: downSource.id
            });
          }
        }
      } catch {
        // Try the next fallback source cleanly
      }
    }
  }

  return substituted;
}

async function probeUrlAvailable(
  url: string,
  limiter: RateLimiter,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<boolean> {
  if (!isApprovedRemoteEbookUrl(url)) return false;
  try {
    const res = await limiter.schedule(() =>
      timedFetch(fetchImpl, url, { method: "HEAD", redirect: "follow" }, timeoutMs)
    );
    if (!res.ok) return false;
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("text/html")) return false;
    return true;
  } catch {
    return false;
  }
}

export async function harvestSource(
  source: SourceRecord,
  options: HarvestOptions = {}
): Promise<SourceHarvestReport> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const dryRun = Boolean(options.dryRun);
  const maxPages = Math.max(
    1,
    options.maxPages ?? Math.min(source.discover?.max_pages ?? 1, 5)
  );
  const limiter = options.skipRateDelay
    ? createRateLimiter(1000, source.rate.concurrency)
    : createRateLimiter(source.rate.rps, source.rate.concurrency);

  const entryUrl = renderSourceEntryUrl(source, options.query);
  const preFlightUrl = source.pre_flight?.check_url || entryUrl;
  const maxRetries = source.pre_flight?.max_retries ?? 1;
  const skipped = createEmptySkipCounts();
  const checkedAt = new Date().toISOString();

  let preFlightBody = "";
  let preFlightResult: PreFlightResult = { ok: false, reason: "no_entry_url" };
  let attempts = 0;

  if (preFlightUrl) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      attempts += 1;
      try {
        const res = await limiter.schedule(() =>
          timedFetch(
            fetchImpl,
            preFlightUrl,
            {
              method: "GET",
              headers: {
                Accept:
                  source.engine === "sru"
                    ? "application/xml, text/xml"
                    : "text/html, application/xhtml+xml, application/json"
              }
            },
            timeoutMs
          )
        );
        preFlightBody = await res.text();
        preFlightResult = checkPreFlightResponse(
          res.status,
          res.headers,
          preFlightBody,
          source
        );
        if (preFlightResult.ok) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        preFlightResult = { ok: false, reason: `network_error:${msg}` };
      }
    }
  }

  if (!preFlightResult.ok) {
    const queries = [
      ...(options.query ? [options.query] : []),
      ...(options.fallbackQueries ?? [])
    ];
    const substitutedItems = await resolveFallbackSubstitutions(
      source,
      queries,
      fetchImpl,
      timeoutMs
    );

    if (!dryRun) {
      if (substitutedItems.length > 0) {
        upsertCatalogIndexItems(substitutedItems, options.db);
      }
      recordSourceHealth(
        {
          sourceId: source.id,
          status: "DOWN",
          lastCheckedAt: checkedAt,
          lastError: preFlightResult.reason ?? "pre_flight_failed",
          itemCount: 0,
          skippedCount: totalSkipped(skipped),
          substitutedCount: substitutedItems.length
        },
        options.db
      );
    }

    return {
      sourceId: source.id,
      sourceName: source.name,
      priority: source.priority,
      engine: source.engine,
      status: "DOWN",
      attempts,
      pagesFetched: 0,
      itemsHarvested: 0,
      substitutedCount: substitutedItems.length,
      skippedCount: totalSkipped(skipped),
      skipped,
      error: preFlightResult.reason ?? "pre_flight_failed",
      items: substitutedItems
    };
  }

  const harvestedItems: CatalogIndexItem[] = [];
  const seenDownloadUrls = new Set<string>();
  let pagesFetched = 0;

  if (source.engine === "sru") {
    let startRecord = 1;
    for (let page = 0; page < maxPages; page += 1) {
      const pageUrl =
        page === 0
          ? entryUrl
          : `${entryUrl}${entryUrl.includes("?") ? "&" : "?"}startRecord=${startRecord}`;

      let xmlText: string;
      if (page === 0 && preFlightUrl === entryUrl) {
        xmlText = preFlightBody;
      } else {
        try {
          const res = await limiter.schedule(() =>
            timedFetch(
              fetchImpl,
              pageUrl,
              { method: "GET", headers: { Accept: "application/xml, text/xml" } },
              timeoutMs
            )
          );
          if (!res.ok) break;
          xmlText = await res.text();
        } catch {
          break;
        }
      }
      pagesFetched += 1;

      const parsed = parseGallicaSruXml(xmlText, source);
      mergeSkipCounts(skipped, parsed.skipped);

      for (const rec of parsed.records) {
        let chosenFormat: EbookFormat | null = null;
        let chosenUrl: string | null = null;

        if (
          rec.epubUrl &&
          (await probeUrlAvailable(rec.epubUrl, limiter, fetchImpl, timeoutMs))
        ) {
          chosenFormat = "epub";
          chosenUrl = rec.epubUrl;
        } else if (
          rec.pdfUrl &&
          (await probeUrlAvailable(rec.pdfUrl, limiter, fetchImpl, timeoutMs))
        ) {
          chosenFormat = "pdf";
          chosenUrl = rec.pdfUrl;
        }

        if (!chosenFormat || !chosenUrl) {
          skipped.unsupported_format += 1;
          continue;
        }
        if (seenDownloadUrls.has(chosenUrl)) continue;
        seenDownloadUrls.add(chosenUrl);

        const ocrQuality =
          source.extract?.ocr_check && (rec.ocrSample ?? rec.synopsis)
            ? scoreOcrQuality(rec.ocrSample ?? rec.synopsis ?? "")
            : undefined;

        harvestedItems.push({
          sourceId: source.id,
          title: rec.title,
          authors: rec.authors,
          format: chosenFormat,
          downloadUrl: chosenUrl,
          coverUrl: rec.coverUrl,
          synopsis: rec.synopsis,
          language: rec.language ?? source.language,
          publishedYear: rec.publishedYear,
          rightsEvidence: rec.rightsEvidence,
          ...(ocrQuality ? { ocrQuality } : {})
        });
      }

      if (!parsed.nextStartRecord) break;
      startRecord = parsed.nextStartRecord;
    }
  } else if (source.engine === "html") {
    let nextUrl: string | undefined = entryUrl;
    const visitedPages = new Set<string>();

    for (let page = 0; page < maxPages && nextUrl; page += 1) {
      if (visitedPages.has(nextUrl)) break;
      visitedPages.add(nextUrl);

      let pageHtml: string;
      if (page === 0 && preFlightUrl === nextUrl) {
        pageHtml = preFlightBody;
      } else {
        try {
          const res = await limiter.schedule(() =>
            timedFetch(
              fetchImpl,
              nextUrl!,
              { method: "GET", headers: { Accept: "text/html,application/xhtml+xml" } },
              timeoutMs
            )
          );
          if (!res.ok) break;
          pageHtml = await res.text();
        } catch {
          break;
        }
      }
      pagesFetched += 1;

      const extracted = extractHtmlCandidates(pageHtml, nextUrl, source);
      mergeSkipCounts(skipped, extracted.skipped);

      for (const candidate of extracted.candidates) {
        if (candidate.directDownloadUrl && candidate.directFormat) {
          if (!isApprovedRemoteEbookUrl(candidate.directDownloadUrl)) {
            skipped.unapproved_host += 1;
            continue;
          }
          if (seenDownloadUrls.has(candidate.directDownloadUrl)) continue;
          seenDownloadUrls.add(candidate.directDownloadUrl);
          harvestedItems.push({
            sourceId: source.id,
            title: candidate.title,
            authors:
              candidate.authors.length > 0
                ? candidate.authors
                : ["Unknown Author"],
            format: candidate.directFormat,
            downloadUrl: candidate.directDownloadUrl,
            coverUrl: candidate.coverUrl,
            synopsis: candidate.synopsis,
            language: source.language,
            publishedYear: candidate.publishedYear,
            rightsEvidence: candidate.rightsEvidence
          });
          continue;
        }

        if (!candidate.detailUrl) {
          skipped.no_download_link += 1;
          continue;
        }

        try {
          const detailRes = await limiter.schedule(() =>
            timedFetch(
              fetchImpl,
              candidate.detailUrl!,
              { method: "GET", headers: { Accept: "text/html,application/xhtml+xml" } },
              timeoutMs
            )
          );
          if (!detailRes.ok) {
            skipped.no_download_link += 1;
            continue;
          }
          const detailHtml = await detailRes.text();
          const dl = extractHtmlDownloadLink(
            detailHtml,
            candidate.detailUrl,
            source
          );
          if (!dl.ok) {
            skipped[dl.reason] += 1;
            continue;
          }
          if (seenDownloadUrls.has(dl.downloadUrl)) continue;
          seenDownloadUrls.add(dl.downloadUrl);

          harvestedItems.push({
            sourceId: source.id,
            title: candidate.title || dl.title || "Untitled",
            authors:
              candidate.authors.length > 0
                ? candidate.authors
                : dl.authors && dl.authors.length > 0
                  ? dl.authors
                  : ["Unknown Author"],
            format: dl.format,
            downloadUrl: dl.downloadUrl,
            coverUrl: candidate.coverUrl ?? dl.coverUrl,
            synopsis: candidate.synopsis ?? dl.synopsis,
            language: source.language,
            publishedYear: candidate.publishedYear,
            rightsEvidence: candidate.rightsEvidence ?? dl.rightsEvidence
          });
        } catch {
          skipped.no_download_link += 1;
        }
      }

      nextUrl = extracted.nextPageUrl;
    }
  } else if (source.engine === "json") {
    pagesFetched = 1;
    try {
      const parsed: unknown = JSON.parse(preFlightBody);
      const rawItems = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === "object" &&
            Array.isArray((parsed as { items?: unknown }).items)
          ? (parsed as { items: unknown[] }).items
          : [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== "object") continue;
        const rec = raw as Record<string, unknown>;
        const title = typeof rec.title === "string" ? rec.title.trim() : "";
        const downloadUrl =
          typeof rec.download_url === "string"
            ? rec.download_url.trim()
            : typeof rec.downloadUrl === "string"
              ? rec.downloadUrl.trim()
              : "";
        const format =
          rec.format === "epub" || rec.format === "pdf" ? rec.format : null;
        if (!title || !downloadUrl || !format) {
          skipped.unsupported_format += 1;
          continue;
        }
        if (!isApprovedRemoteEbookUrl(downloadUrl)) {
          skipped.unapproved_host += 1;
          continue;
        }
        if (seenDownloadUrls.has(downloadUrl)) continue;
        seenDownloadUrls.add(downloadUrl);

        const authors = Array.isArray(rec.authors)
          ? rec.authors.filter((a): a is string => typeof a === "string")
          : ["Unknown Author"];
        harvestedItems.push({
          sourceId: source.id,
          title,
          authors,
          format,
          downloadUrl,
          language:
            typeof rec.language === "string" ? rec.language : source.language
        });
      }
    } catch {
      skipped.no_download_link += 1;
    }
  }

  if (!dryRun) {
    if (harvestedItems.length > 0) {
      upsertCatalogIndexItems(harvestedItems, options.db);
    }
    recordSourceHealth(
      {
        sourceId: source.id,
        status: "UP",
        lastCheckedAt: checkedAt,
        lastSuccessAt: checkedAt,
        itemCount: harvestedItems.length,
        skippedCount: totalSkipped(skipped),
        substitutedCount: 0
      },
      options.db
    );
  }

  return {
    sourceId: source.id,
    sourceName: source.name,
    priority: source.priority,
    engine: source.engine,
    status: "UP",
    attempts,
    pagesFetched,
    itemsHarvested: harvestedItems.length,
    substitutedCount: 0,
    skippedCount: totalSkipped(skipped),
    skipped,
    items: harvestedItems
  };
}

export async function runCatalogHarvest(
  options: HarvestOptions = {}
): Promise<CatalogHarvestSummary> {
  const sources = getHarvestSources(options.sourceId);
  if (options.sourceId && sources.length === 0) {
    throw new Error(`Unknown or non-harvest source "${options.sourceId}".`);
  }

  const ownedDb =
    !options.dryRun && !options.db ? openLibraryDb(options.dbPath) : undefined;
  const db = options.db ?? ownedDb;

  try {
    const reports: SourceHarvestReport[] = [];
    for (const source of sources) {
      const report = await harvestSource(source, { ...options, db });
      reports.push(report);
    }

    return {
      ok: true,
      dryRun: Boolean(options.dryRun),
      ranAt: new Date().toISOString(),
      sources: reports
    };
  } finally {
    ownedDb?.close();
  }
}
