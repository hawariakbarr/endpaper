import type { BookFormat, BookStatus, CsvImportedBook } from "@/types/library";
import { extractCustomCsvShelves } from "@/lib/categorization";
import { isValidIsoDate } from "@/lib/reading-metrics";

/**
 * Pure RFC-4180 CSV parser supporting quoted fields, escaped quotes (""),
 * embedded newlines, and UTF-8 BOM stripping.
 */
export function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function cleanIsbn(raw?: string): string | undefined {
  if (!raw) return undefined;
  // Goodreads wraps ISBNs like ="9781455563920"
  const digits = raw.replace(/[^0-9Xx]/g, "");
  return digits.length === 13 || digits.length === 10 ? digits : undefined;
}

function parseIsoDate(raw?: string, takeLast = false): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim();
  const matches = Array.from(clean.matchAll(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/g));
  if (matches.length === 0) return undefined;
  const chosen = takeLast ? matches[matches.length - 1] : matches[0];
  const candidate = `${chosen[1]}-${chosen[2].padStart(2, "0")}-${chosen[3].padStart(2, "0")}`;
  return isValidIsoDate(candidate) ? candidate : undefined;
}

function mapStatus(raw?: string): BookStatus {
  const s = (raw || "").toLowerCase().trim();
  if (s === "read" || s === "finished") return "finished";
  if (s === "currently-reading" || s === "currently reading" || s === "reading") {
    return "reading";
  }
  if (s === "did-not-finish" || s === "dnf" || s === "paused") return "paused";
  return "want_to_read";
}

function mapFormat(raw?: string): BookFormat {
  const f = (raw || "").toLowerCase().trim();
  if (f.includes("kindle") || f.includes("ebook") || f.includes("digital")) {
    return "kindle";
  }
  return "physical";
}

function clampRating(raw?: string): number | undefined {
  if (!raw) return undefined;
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : undefined;
}

function parseYear(raw?: string): number | undefined {
  if (!raw) return undefined;
  const m = raw.match(/\b(1\d{3}|20\d{2})\b/);
  return m ? Number(m[1]) : undefined;
}

function stripHtml(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .trim();
  return clean.length > 0 ? clean : undefined;
}

/**
 * Auto-detects and parses Goodreads and The StoryGraph CSV library exports.
 */
export function parseLibraryCsv(rawText: string): {
  platform: "goodreads" | "storygraph";
  books: CsvImportedBook[];
} {
  const rows = parseCsvRows(rawText);
  if (rows.length < 2) {
    return { platform: "goodreads", books: [] };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name.toLowerCase());

  const isStoryGraph =
    idx("read status") !== -1 ||
    idx("star rating") !== -1 ||
    idx("isbn/uid") !== -1;

  const isGoodreads =
    idx("exclusive shelf") !== -1 ||
    idx("my rating") !== -1 ||
    idx("book id") !== -1;

  if (!isStoryGraph && !isGoodreads && idx("title") === -1) {
    return { platform: "goodreads", books: [] };
  }

  const platform: "goodreads" | "storygraph" = isStoryGraph
    ? "storygraph"
    : "goodreads";

  const get = (row: string[], ...names: string[]): string => {
    for (const name of names) {
      const i = idx(name);
      if (i >= 0 && row[i] && row[i].trim().length > 0) {
        return row[i].trim();
      }
    }
    return "";
  };

  const books: CsvImportedBook[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const title = get(row, "title").slice(0, 300).trim();
    if (!title) continue;

    if (platform === "storygraph") {
      const rawAuthors = get(row, "authors", "author");
      const authors = rawAuthors
        ? rawAuthors
            .split(/[,;&]/)
            .map((a) => a.trim())
            .filter(Boolean)
        : ["Unknown Author"];
      const lastDateRead = get(row, "last date read");
      const datesRead = get(row, "dates read");
      const shelfNames = extractCustomCsvShelves(get(row, "tags"));
      books.push({
        title,
        authors,
        isbn: cleanIsbn(get(row, "isbn/uid", "isbn")),
        status: mapStatus(get(row, "read status", "status")),
        format: mapFormat(get(row, "format")),
        rating: clampRating(get(row, "star rating", "rating")),
        finishedAt: lastDateRead
          ? parseIsoDate(lastDateRead)
          : parseIsoDate(datesRead, true),
        review: stripHtml(get(row, "review")),
        ...(shelfNames.length > 0 ? { shelfNames } : {}),
        sourcePlatform: "storygraph"
      });
    } else {
      const mainAuthor = get(row, "author");
      const extraAuthors = get(row, "additional authors");
      const authors = [
        ...(mainAuthor ? [mainAuthor] : []),
        ...(extraAuthors
          ? extraAuthors
              .split(",")
              .map((a) => a.trim())
              .filter(Boolean)
          : [])
      ];
      const pagesRaw = Number(get(row, "number of pages"));
      const shelfNames = extractCustomCsvShelves(get(row, "bookshelves"));
      books.push({
        title,
        authors: authors.length ? authors : ["Unknown Author"],
        isbn: cleanIsbn(get(row, "isbn13", "isbn")),
        pageCount:
          Number.isFinite(pagesRaw) && pagesRaw > 0
            ? Math.round(pagesRaw)
            : undefined,
        publishedYear: parseYear(
          get(row, "original publication year", "year published")
        ),
        status: mapStatus(get(row, "exclusive shelf", "bookshelves")),
        format: mapFormat(get(row, "binding")),
        rating: clampRating(get(row, "my rating")),
        finishedAt: parseIsoDate(get(row, "date read")),
        review: stripHtml(get(row, "my review")),
        ...(shelfNames.length > 0 ? { shelfNames } : {}),
        sourcePlatform: "goodreads"
      });
    }
  }

  return { platform, books };
}
