import crypto from "node:crypto";
import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { EbookFormat, EbookMatch } from "@/types/library";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";
import {
  extractQueryIsbn,
  normalizeIsbn13,
  normalizeSearchText,
  tokenizeSearchText
} from "@/lib/search/text";
import { getSourceRecord } from "@/lib/source-registry";
import {
  ensureCatalogIndexSchema,
  getLibraryDbPath,
  openLibraryDb
} from "@/lib/sqlite-store";

export type CatalogSourceStatus = "UP" | "DOWN" | "DEGRADED";

export interface CatalogSourceHealth {
  sourceId: string;
  status: CatalogSourceStatus;
  lastCheckedAt: string;
  lastSuccessAt?: string;
  lastError?: string;
  itemCount: number;
  skippedCount: number;
  substitutedCount: number;
}

export interface CatalogIndexItem {
  id?: string;
  sourceId: string;
  title: string;
  authors: string[];
  isbn?: string;
  format: EbookFormat;
  downloadUrl: string;
  coverUrl?: string;
  synopsis?: string;
  language?: string;
  publishedYear?: number;
  rightsEvidence?: string;
  ocrQuality?: "ok" | "low";
  sourceSubstitutedFrom?: string;
  harvestedAt?: string;
}

const KNOWN_EBOOK_SOURCES = new Set<EbookMatch["source"]>([
  "gutendex",
  "standard_ebooks",
  "internet_archive",
  "personal_opds",
  "doab",
  "wikisource",
  "openstax",
  "mit_ocw",
  "open_textbook_library",
  "bne_digital",
  "gallica",
  "manybooks",
  "feedbooks",
  "catalog_index",
  "zlib",
  "welib",
  "libgen"
]);

function resolveEbookMatchSource(sourceId: string): EbookMatch["source"] {
  for (const candidate of KNOWN_EBOOK_SOURCES) {
    if (candidate === sourceId) return candidate;
  }
  return "catalog_index";
}

export function normalizeCatalogText(value: string): string {
  return normalizeSearchText(value);
}

export function buildCatalogItemId(sourceId: string, downloadUrl: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${sourceId.trim().toLowerCase()}::${downloadUrl.trim()}`)
    .digest("hex")
    .slice(0, 24);
  return `${sourceId.trim().toLowerCase()}:${digest}`;
}

function escapeLikePattern(token: string): string {
  return token.replace(/[\\%_]/g, "\\$&");
}

function buildFts5MatchExpression(tokens: readonly string[]): string {
  return tokens
    .map((tok) => {
      const escaped = tok.replace(/"/g, '""');
      return tok.length >= 2 ? `"${escaped}"*` : `"${escaped}"`;
    })
    .join(" AND ");
}

function withWritableDb<T>(
  providedDb: DatabaseSync | undefined,
  fn: (db: DatabaseSync) => T
): T {
  const db = providedDb ?? openLibraryDb();
  try {
    ensureCatalogIndexSchema(db);
    return fn(db);
  } finally {
    if (!providedDb) {
      db.close();
    }
  }
}

export function upsertCatalogIndexItems(
  items: CatalogIndexItem[],
  db?: DatabaseSync
): number {
  if (items.length === 0) return 0;

  return withWritableDb(db, (targetDb) => {
    const stmt = targetDb.prepare(`
      INSERT INTO catalog_index (
        id,
        source_id,
        title,
        normalized_title,
        authors_json,
        isbn,
        format,
        download_url,
        cover_url,
        synopsis,
        language,
        published_year,
        rights_evidence,
        ocr_quality,
        source_substituted_from,
        harvested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source_id = excluded.source_id,
        title = excluded.title,
        normalized_title = excluded.normalized_title,
        authors_json = excluded.authors_json,
        isbn = COALESCE(excluded.isbn, catalog_index.isbn),
        format = excluded.format,
        download_url = excluded.download_url,
        cover_url = COALESCE(excluded.cover_url, catalog_index.cover_url),
        synopsis = COALESCE(excluded.synopsis, catalog_index.synopsis),
        language = COALESCE(excluded.language, catalog_index.language),
        published_year = COALESCE(excluded.published_year, catalog_index.published_year),
        rights_evidence = COALESCE(excluded.rights_evidence, catalog_index.rights_evidence),
        ocr_quality = COALESCE(excluded.ocr_quality, catalog_index.ocr_quality),
        source_substituted_from = COALESCE(
          excluded.source_substituted_from,
          catalog_index.source_substituted_from
        ),
        harvested_at = excluded.harvested_at
    `);

    const nowIso = new Date().toISOString();
    let count = 0;

    targetDb.exec("BEGIN IMMEDIATE;");
    try {
      for (const item of items) {
        const title = item.title.trim();
        const downloadUrl = item.downloadUrl.trim();
        if (!title || !downloadUrl) continue;
        const id = item.id?.trim() || buildCatalogItemId(item.sourceId, downloadUrl);
        const normalizedTitle = normalizeCatalogText(title);
        const authors = item.authors.map((a) => a.trim()).filter(Boolean);
        const normalizedIsbn = normalizeIsbn13(item.isbn) ?? null;
        const normalizedLang = normalizeToIsoLanguage(item.language);

        stmt.run(
          id,
          item.sourceId.trim(),
          title,
          normalizedTitle,
          JSON.stringify(authors),
          normalizedIsbn,
          item.format,
          downloadUrl,
          item.coverUrl?.trim() || null,
          item.synopsis?.trim() || null,
          normalizedLang ?? null,
          typeof item.publishedYear === "number" && Number.isFinite(item.publishedYear)
            ? Math.trunc(item.publishedYear)
            : null,
          item.rightsEvidence?.trim() || null,
          item.ocrQuality ?? null,
          item.sourceSubstitutedFrom?.trim() || null,
          item.harvestedAt?.trim() || nowIso
        );
        count += 1;
      }
      targetDb.exec("COMMIT;");
    } catch (err) {
      targetDb.exec("ROLLBACK;");
      throw err;
    }

    return count;
  });
}

export function recordSourceHealth(
  health: CatalogSourceHealth,
  db?: DatabaseSync
): void {
  withWritableDb(db, (targetDb) => {
    targetDb
      .prepare(
        `
        INSERT INTO catalog_source_health (
          source_id,
          status,
          last_checked_at,
          last_success_at,
          last_error,
          item_count,
          skipped_count,
          substituted_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_id) DO UPDATE SET
          status = excluded.status,
          last_checked_at = excluded.last_checked_at,
          last_success_at = COALESCE(
            excluded.last_success_at,
            catalog_source_health.last_success_at
          ),
          last_error = excluded.last_error,
          item_count = excluded.item_count,
          skipped_count = excluded.skipped_count,
          substituted_count = excluded.substituted_count
        `
      )
      .run(
        health.sourceId.trim(),
        health.status,
        health.lastCheckedAt,
        health.lastSuccessAt ?? null,
        health.lastError ?? null,
        Math.max(0, Math.trunc(health.itemCount)),
        Math.max(0, Math.trunc(health.skippedCount)),
        Math.max(0, Math.trunc(health.substitutedCount))
      );
  });
}

export function getAllSourceHealth(db?: DatabaseSync): CatalogSourceHealth[] {
  if (!db && !fs.existsSync(getLibraryDbPath())) {
    return [];
  }
  const targetDb = db ?? openLibraryDb();
  try {
    ensureCatalogIndexSchema(targetDb);
    const rows = targetDb
      .prepare(
        `
        SELECT
          source_id,
          status,
          last_checked_at,
          last_success_at,
          last_error,
          item_count,
          skipped_count,
          substituted_count
        FROM catalog_source_health
        ORDER BY source_id ASC
        `
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      sourceId: String(row.source_id),
      status:
        row.status === "UP" || row.status === "DOWN" || row.status === "DEGRADED"
          ? row.status
          : "DOWN",
      lastCheckedAt: String(row.last_checked_at),
      ...(row.last_success_at != null
        ? { lastSuccessAt: String(row.last_success_at) }
        : {}),
      ...(row.last_error != null ? { lastError: String(row.last_error) } : {}),
      itemCount: Number(row.item_count ?? 0),
      skippedCount: Number(row.skipped_count ?? 0),
      substitutedCount: Number(row.substituted_count ?? 0)
    }));
  } finally {
    if (!db) {
      targetDb.close();
    }
  }
}

function parseAuthorsJson(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function mapRowsToMatches(
  rows: Array<Record<string, unknown>>,
  limit: number
): EbookMatch[] {
  const matches: EbookMatch[] = [];
  const seenUrls = new Set<string>();

  for (const row of rows) {
    const downloadUrl = String(row.download_url ?? "").trim();
    if (!downloadUrl || seenUrls.has(downloadUrl)) continue;
    if (!isApprovedRemoteEbookUrl(downloadUrl)) continue;

    const format: EbookFormat = row.format === "pdf" ? "pdf" : "epub";
    const sourceId = String(row.source_id ?? "").trim();
    const source = resolveEbookMatchSource(sourceId);
    const record = sourceId ? getSourceRecord(sourceId) : undefined;
    const sourceDisplayName = record?.name || sourceId || "Catalog Index";
    const language =
      row.language != null
        ? normalizeToIsoLanguage(String(row.language))
        : undefined;
    const ocrQuality =
      row.ocr_quality === "low"
        ? "low"
        : row.ocr_quality === "ok"
          ? "ok"
          : undefined;
    const sourceSubstitutedFrom =
      row.source_substituted_from != null &&
      String(row.source_substituted_from).trim()
        ? String(row.source_substituted_from).trim()
        : undefined;
    const isbn =
      row.isbn != null && String(row.isbn).trim()
        ? String(row.isbn).trim()
        : undefined;

    const labelParts = [
      `Open ${format.toUpperCase()} · ${sourceDisplayName}${languageLabelSuffix(language)}`
    ];
    if (ocrQuality === "low") {
      labelParts.push("Low OCR");
    }

    seenUrls.add(downloadUrl);
    matches.push({
      format,
      source,
      label: labelParts.join(" · "),
      downloadUrl,
      title: String(row.title ?? "").trim(),
      authors: parseAuthorsJson(row.authors_json),
      ...(isbn ? { isbn } : {}),
      ...(row.cover_url != null && String(row.cover_url).trim()
        ? { coverUrl: String(row.cover_url).trim() }
        : {}),
      ...(row.synopsis != null && String(row.synopsis).trim()
        ? { synopsis: String(row.synopsis).trim() }
        : {}),
      ...(row.published_year != null
        ? { publishedYear: Number(row.published_year) }
        : {}),
      ...(language ? { language } : {}),
      ...(ocrQuality ? { ocrQuality } : {}),
      ...(sourceSubstitutedFrom ? { sourceSubstitutedFrom } : {}),
      registrySourceId: sourceId
    });

    if (matches.length >= limit) break;
  }

  return matches;
}

export function searchCatalogIndex(
  query: string,
  limit = 8,
  db?: DatabaseSync
): EbookMatch[] {
  const normalizedQuery = normalizeCatalogText(query);
  if (!normalizedQuery) return [];

  const queryIsbn = extractQueryIsbn(query);
  const tokens = tokenizeSearchText(query, 2).slice(0, 6);
  const effectiveTokens =
    tokens.length > 0 ? tokens : tokenizeSearchText(query, 1).slice(0, 6);
  if (!queryIsbn && effectiveTokens.length === 0) return [];

  if (!db && !fs.existsSync(getLibraryDbPath())) {
    return [];
  }

  const targetDb = db ?? openLibraryDb();
  try {
    ensureCatalogIndexSchema(targetDb);
    const sqlLimit = Math.max(limit * 3, 24);

    // 1. Direct indexed ISBN-13 lookup
    if (queryIsbn) {
      const isbnRows = targetDb
        .prepare(
          `
          SELECT
            id, source_id, title, normalized_title, authors_json, isbn, format,
            download_url, cover_url, synopsis, language, published_year,
            rights_evidence, ocr_quality, source_substituted_from, harvested_at
          FROM catalog_index
          WHERE isbn = ?
          ORDER BY
            CASE WHEN format = 'epub' THEN 0 ELSE 1 END ASC,
            harvested_at DESC
          LIMIT ?
          `
        )
        .all(queryIsbn.isbn13, sqlLimit) as Array<Record<string, unknown>>;
      if (isbnRows.length > 0) {
        return mapRowsToMatches(isbnRows, limit);
      }
    }

    // 2. Indexed SQLite FTS5 query (exact title -> BM25 relevance -> format -> recency)
    const ftsExpr = buildFts5MatchExpression(effectiveTokens);
    const prefixPattern = `${escapeLikePattern(normalizedQuery)}%`;
    let rows = targetDb
      .prepare(
        `
        SELECT
          c.id,
          c.source_id,
          c.title,
          c.normalized_title,
          c.authors_json,
          c.isbn,
          c.format,
          c.download_url,
          c.cover_url,
          c.synopsis,
          c.language,
          c.published_year,
          c.rights_evidence,
          c.ocr_quality,
          c.source_substituted_from,
          c.harvested_at
        FROM catalog_index_fts f
        JOIN catalog_index c ON c.rowid = f.rowid
        WHERE catalog_index_fts MATCH ?
        ORDER BY
          CASE
            WHEN c.normalized_title = ? THEN 0
            WHEN c.normalized_title LIKE ? ESCAPE '\\' THEN 1
            ELSE 2
          END ASC,
          bm25(catalog_index_fts, 10.0, 4.0, 8.0) ASC,
          CASE WHEN c.format = 'epub' THEN 0 ELSE 1 END ASC,
          c.harvested_at DESC
        LIMIT ?
        `
      )
      .all(ftsExpr, normalizedQuery, prefixPattern, sqlLimit) as Array<
      Record<string, unknown>
    >;

    // 3. CJK / non-Latin substring fallback when unicode61 tokenizer doesn't segment inside phrases
    if (rows.length === 0 && /[^\u0000-\u024f]/u.test(normalizedQuery)) {
      const conditions = effectiveTokens.map(
        () => "(normalized_title LIKE ? ESCAPE '\\' OR authors_json LIKE ? ESCAPE '\\')"
      );
      const params: Array<string | number> = [];
      for (const token of effectiveTokens) {
        const pattern = `%${escapeLikePattern(token)}%`;
        params.push(pattern, pattern);
      }
      rows = targetDb
        .prepare(
          `
          SELECT
            id, source_id, title, normalized_title, authors_json, isbn, format,
            download_url, cover_url, synopsis, language, published_year,
            rights_evidence, ocr_quality, source_substituted_from, harvested_at
          FROM catalog_index
          WHERE ${conditions.join(" AND ")}
          ORDER BY
            CASE
              WHEN normalized_title = ? THEN 0
              WHEN normalized_title LIKE ? ESCAPE '\\' THEN 1
              ELSE 2
            END ASC,
            CASE WHEN format = 'epub' THEN 0 ELSE 1 END ASC,
            harvested_at DESC
          LIMIT ?
          `
        )
        .all(...params, normalizedQuery, prefixPattern, sqlLimit) as Array<
        Record<string, unknown>
      >;
    }

    return mapRowsToMatches(rows, limit);
  } finally {
    if (!db) {
      targetDb.close();
    }
  }
}
