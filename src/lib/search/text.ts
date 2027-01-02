const ANTHOLOGY_TITLE_PATTERNS: readonly RegExp[] = [
  /\bcomplete\s+(?:collection|series|trilogy|saga|set|works|novels|books)\b/i,
  /\b(?:box(?:ed)?\s*set|omnibus|anthology|compendium|bundle)\b/i,
  /\ball\s+\d+\s+books?\b/i,
  /\b\d+\s*[-\s]?\s*book\s+(?:set|collection|bundle|series|box)\b/i,
  /\b\d+\s+books?\s+in\s+1\b/i,
  /\b\d+\s*[-\s]?\s*in\s*[-\s]?\s*1\b/i,
  /\b(?:books?|vols?\.?|volumes?)\s*\d+\s*(?:-|–|—|to|&|\+)\s*\d+\b/i,
  /\(\s*1\s*(?:-|–|—|to)\s*(?:[2-9]|1\d|20)\s*\)/i
];

const VOLUME_TAG_RE =
  /\b(?:volume|vol\.?|book|bk\.?|part|tome|no\.?|episode|ep\.?)\s*(\d+|[ivxlcdm]+)\b|#(\d+)\b/i;

const ROMAN_NUMERALS: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
  xiii: 13,
  xiv: 14,
  xv: 15,
  xvi: 16,
  xvii: 17,
  xviii: 18,
  xix: 19,
  xx: 20
};

const UNKNOWN_AUTHOR_SET = new Set([
  "",
  "unknown",
  "unknown author",
  "anonymous",
  "anon",
  "various",
  "various authors"
]);

/**
 * Unicode-safe text normalization with NFKD diacritic folding.
 * Preserves all Unicode letters and digits (\p{L}\p{N}) across Latin, CJK, Cyrillic, Arabic, etc.
 */
export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cache-safe query key that preserves meaningful punctuation (+, #, &) and all Unicode scripts
 * so distinct queries like "C++" vs "C" or "村上春樹" vs "Война и мир" never collide.
 */
export function buildCacheQueryKey(rawQuery: string): string {
  return rawQuery
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isNonLatinScriptToken(token: string): boolean {
  return /[^\u0000-\u024f]/u.test(token);
}

/**
 * Splits normalized Unicode text into search tokens.
 * Keeps single-character non-Latin tokens (e.g. CJK) while applying minLength to Latin/numeric tokens.
 */
export function tokenizeSearchText(input: string, minLength = 1): string[] {
  const normalized = normalizeSearchText(input);
  if (!normalized) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of normalized.split(" ")) {
    if (!token) continue;
    if (token.length < minLength && !isNonLatinScriptToken(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

/**
 * Word-boundary token matcher against normalized text.
 * Exact whole-word match for all tokens, plus prefix match for tokens >= 4 chars
 * (prevents "art" from matching "earth" or "start").
 */
export function countWholeTokenMatches(
  haystack: string,
  queryTokens: readonly string[]
): number {
  if (queryTokens.length === 0) return 0;
  const hayTokens = tokenizeSearchText(haystack, 1);
  if (hayTokens.length === 0) return 0;
  const haySet = new Set(hayTokens);
  let matched = 0;
  for (const q of queryTokens) {
    if (haySet.has(q)) {
      matched += 1;
      continue;
    }
    if (isNonLatinScriptToken(q)) {
      if (hayTokens.some((t) => t.includes(q))) matched += 1;
      continue;
    }
    if (q.length >= 4 && hayTokens.some((t) => t.startsWith(q))) {
      matched += 1;
    }
  }
  return matched;
}

function computeIsbn13CheckDigit(twelveDigits: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = twelveDigits.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const mod = (10 - (sum % 10)) % 10;
  return String(mod);
}

function isValidIsbn10(ten: string): boolean {
  if (!/^\d{9}[\dX]$/.test(ten)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const ch = ten[i];
    const value = ch === "X" ? 10 : ch.charCodeAt(0) - 48;
    sum += (10 - i) * value;
  }
  return sum % 11 === 0;
}

function isValidIsbn13(thirteen: string): boolean {
  if (!/^(978|979)\d{10}$/.test(thirteen)) return false;
  return computeIsbn13CheckDigit(thirteen.slice(0, 12)) === thirteen[12];
}

/**
 * ISO 2108 ISBN validation and canonical ISBN-13 normalization.
 * Validates Mod-11 (ISBN-10) and Mod-10 (ISBN-13) check digits, converting ISBN-10 to 978-prefixed ISBN-13.
 * Returns undefined for invalid inputs like "XXXXXXXXXX" or bad check digits.
 */
export function normalizeIsbn13(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[\s-]/g, "").toUpperCase();
  if (cleaned.length === 13 && isValidIsbn13(cleaned)) {
    return cleaned;
  }
  if (cleaned.length === 10 && isValidIsbn10(cleaned)) {
    const stem = `978${cleaned.slice(0, 9)}`;
    return `${stem}${computeIsbn13CheckDigit(stem)}`;
  }
  return undefined;
}

/**
 * Detects whether a user search query is an ISBN (with optional "isbn:" prefix or hyphens).
 */
export function extractQueryIsbn(
  rawQuery: string
): { isbn13: string; cleanedInput: string } | undefined {
  const trimmed = rawQuery.trim().replace(/^isbn(?:[-:\s]+)?/i, "");
  if (!/^[\d\s-]+[xX]?$/.test(trimmed)) return undefined;
  const isbn13 = normalizeIsbn13(trimmed);
  if (!isbn13) return undefined;
  const cleanedInput = trimmed.replace(/[\s-]/g, "").toUpperCase();
  return { isbn13, cleanedInput };
}

/**
 * Normalizes "Last, First" author strings to "First Last".
 */
export function normalizeAuthorName(raw: string): string {
  const cleaned = raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/,\s*(?:author|illustrator|translator|editor)\b.*$/i, "")
    .trim();
  if (!cleaned) return "";
  const parts = cleaned.split(",");
  if (parts.length === 2) {
    const last = parts[0].trim();
    const first = parts[1].trim();
    if (first && last) return `${first} ${last}`;
  }
  return cleaned;
}

function normalizedAuthorTokens(rawAuthor: string): string[] {
  const norm = normalizeSearchText(normalizeAuthorName(rawAuthor));
  if (!norm || UNKNOWN_AUTHOR_SET.has(norm)) return [];
  return norm.split(" ").filter(Boolean);
}

/**
 * Extracts normalized author keys (full normalized name + surname token) across all authors.
 */
export function extractAuthorSurnames(authors: readonly string[]): string[] {
  const surnames = new Set<string>();
  for (const raw of authors) {
    const tokens = normalizedAuthorTokens(raw);
    if (tokens.length === 0) continue;
    const surname = tokens[tokens.length - 1];
    if (surname) surnames.add(surname);
  }
  return Array.from(surnames);
}

/**
 * Checks whether two author lists are compatible.
 * Compares ALL authors on both sides using whole-token surname or full-name equality
 * (prevents substring false positives like "Li" matching "William" or diacritic-split tokens).
 */
export function isCompatibleAuthor(
  candAuthors: readonly string[],
  matchAuthors: readonly string[] | undefined,
  options: { allowEmptyMatchAuthor?: boolean } = {}
): boolean {
  const candList = candAuthors
    .map(normalizedAuthorTokens)
    .filter((t) => t.length > 0);
  const matchList = (matchAuthors ?? [])
    .map(normalizedAuthorTokens)
    .filter((t) => t.length > 0);

  if (candList.length === 0) return true;
  if (matchList.length === 0) {
    return options.allowEmptyMatchAuthor ?? false;
  }

  for (const ct of candList) {
    const cFull = ct.join(" ");
    const cSurname = ct[ct.length - 1];
    for (const mt of matchList) {
      const mFull = mt.join(" ");
      const mSurname = mt[mt.length - 1];
      if (cFull === mFull) return true;
      if (cSurname && mSurname && cSurname === mSurname) {
        // When both have given names, ensure initials don't outright contradict if surname is short (<= 2 chars)
        if (cSurname.length <= 2 && ct.length > 1 && mt.length > 1) {
          if (ct[0][0] !== mt[0][0]) continue;
        }
        return true;
      }
      // Handle reversed order without comma ("Herbert Frank" vs "Frank Herbert")
      if (ct.length >= 2 && mt.length >= 2) {
        const cSet = new Set(ct);
        const overlap = mt.filter((tok) => tok.length >= 2 && cSet.has(tok));
        if (overlap.length >= 2) return true;
      }
    }
  }
  return false;
}

export function isAnthologyOrCollectionTitle(rawTitle: string): boolean {
  return ANTHOLOGY_TITLE_PATTERNS.some((re) => re.test(rawTitle));
}

/**
 * Extracts a normalized volume/book number tag (e.g. "Volume 2" -> "2", "(Book 1)" -> "1", "Part III" -> "3").
 */
export function extractVolumeTag(rawTitle: string): string | undefined {
  const match = VOLUME_TAG_RE.exec(rawTitle);
  if (!match) return undefined;
  const rawNum = (match[1] || match[2] || "").trim().toLowerCase();
  if (!rawNum) return undefined;
  if (/^\d+$/.test(rawNum)) {
    return String(Number(rawNum));
  }
  const roman = ROMAN_NUMERALS[rawNum];
  return roman !== undefined ? String(roman) : undefined;
}

export function extractBaseTitle(rawTitle: string): string {
  const withoutParens = rawTitle
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+#\d+\b/g, " ")
    .replace(/&/g, " and ");
  const beforeSubtitle =
    withoutParens.split(/\s*(?::|—|–|\s-\s)\s*/)[0] || withoutParens;
  return normalizeSearchText(beforeSubtitle);
}

/**
 * Scores compatibility between a candidate book title and a discovered match title (0..100).
 * Unicode-safe, anthology-aware, and volume-number-aware.
 */
export function scoreTitleCompatibility(
  rawCandidateTitle: string,
  rawMatchTitle: string
): number {
  const cTitle = normalizeSearchText(rawCandidateTitle);
  const mTitle = normalizeSearchText(rawMatchTitle);
  if (!cTitle || !mTitle) return 0;

  if (
    isAnthologyOrCollectionTitle(rawCandidateTitle) !==
    isAnthologyOrCollectionTitle(rawMatchTitle)
  ) {
    return 0;
  }

  const cVol = extractVolumeTag(rawCandidateTitle);
  const mVol = extractVolumeTag(rawMatchTitle);
  if (cVol && mVol && cVol !== mVol) {
    return 0;
  }

  if (mTitle === cTitle) return 100;

  const cBase = extractBaseTitle(rawCandidateTitle);
  const mBase = extractBaseTitle(rawMatchTitle);
  const minBaseLen = isNonLatinScriptToken(cBase) ? 2 : 3;
  if (cBase.length >= minBaseLen && mBase === cBase) return 90;

  const cTokens = cTitle.split(" ");
  const mTokens = mTitle.split(" ");
  const cBaseTokens = cBase ? cBase.split(" ") : [];
  const mBaseTokens = mBase ? mBase.split(" ") : [];

  if (
    cBase.length >= 5 &&
    mTitle.startsWith(`${cBase} `) &&
    mTokens.length - cBaseTokens.length <= 4
  ) {
    return 75;
  }

  if (
    mBase.length >= 5 &&
    cTitle.startsWith(`${mBase} `) &&
    mBaseTokens.length / cTokens.length >= 0.75
  ) {
    return 70;
  }

  return 0;
}

/**
 * Builds an Open Library Covers API URL with ?default=false so missing covers return HTTP 404
 * instead of a 42-byte 1x1 transparent GIF with HTTP 200.
 */
export function buildOpenLibraryCoverUrl(
  kind: "id" | "isbn",
  value: string
): string {
  const safe = encodeURIComponent(value.trim());
  return `https://covers.openlibrary.org/b/${kind}/${safe}-L.jpg?default=false`;
}
