export interface DictionaryDefinition {
  definition: string;
  example?: string;
  synonyms: string[];
}

export interface DictionaryMeaning {
  partOfSpeech: string;
  definitions: DictionaryDefinition[];
}

export interface DictionaryLookupResult {
  found: boolean;
  query: string;
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  meanings: DictionaryMeaning[];
  sourceUrl: string | null;
  indonesianTranslation: string | null;
  translateTo: "id" | "none";
}

export interface DictionaryLookupOptions {
  translateTo?: "id" | "none";
  fetchImpl?: typeof fetch;
}

export class DictionaryQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DictionaryQueryError";
  }
}

const MAX_QUERY_LENGTH = 80;
const MAX_CACHE_ENTRIES = 250;
const MAX_MEANINGS = 4;
const MAX_DEFINITIONS_PER_MEANING = 3;
const ENGLISH_TIMEOUT_MS = 5000;
const INDONESIAN_TIMEOUT_MS = 4000;

const dictionaryCache = new Map<string, DictionaryLookupResult>();

/**
 * Normalizes and validates a dictionary query string.
 * Collapses internal whitespace and rejects empty or > 80 char inputs.
 */
export function normalizeDictionaryQuery(raw: string): string {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (!normalized) {
    throw new DictionaryQueryError("Word query is required.");
  }
  if (normalized.length > MAX_QUERY_LENGTH) {
    throw new DictionaryQueryError(
      `Word query must be ${MAX_QUERY_LENGTH} characters or fewer.`
    );
  }
  return normalized;
}

/**
 * Clears the in-memory dictionary LRU cache (primarily for unit tests).
 */
export function clearDictionaryCache(): void {
  dictionaryCache.clear();
}

function getCachedResult(key: string): DictionaryLookupResult | undefined {
  const cached = dictionaryCache.get(key);
  if (!cached) return undefined;
  // Refresh insertion order for LRU eviction.
  dictionaryCache.delete(key);
  dictionaryCache.set(key, cached);
  return cached;
}

function setCachedResult(key: string, result: DictionaryLookupResult): void {
  if (dictionaryCache.has(key)) {
    dictionaryCache.delete(key);
  } else if (dictionaryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = dictionaryCache.keys().next().value;
    if (oldestKey !== undefined) {
      dictionaryCache.delete(oldestKey);
    }
  }
  dictionaryCache.set(key, result);
}

interface RawPhonetic {
  text?: unknown;
  audio?: unknown;
}

interface RawDefinition {
  definition?: unknown;
  example?: unknown;
  synonyms?: unknown;
}

interface RawMeaning {
  partOfSpeech?: unknown;
  definitions?: unknown;
  synonyms?: unknown;
}

interface RawDictionaryEntry {
  word?: unknown;
  phonetic?: unknown;
  phonetics?: unknown;
  meanings?: unknown;
  sourceUrls?: unknown;
}

interface EnglishEntryData {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  meanings: DictionaryMeaning[];
  sourceUrl: string | null;
}

function normalizeAudioUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return trimmed;
}

function extractStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseEnglishEntry(
  payload: unknown,
  fallbackWord: string
): EnglishEntryData | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  const entry = payload[0] as RawDictionaryEntry | undefined;
  if (!entry || typeof entry !== "object") return null;

  const phonetics = Array.isArray(entry.phonetics)
    ? (entry.phonetics as RawPhonetic[])
    : [];

  let phonetic: string | null =
    typeof entry.phonetic === "string" && entry.phonetic.trim()
      ? entry.phonetic.trim()
      : null;

  let audioUrl: string | null = null;

  for (const item of phonetics) {
    if (!item || typeof item !== "object") continue;
    if (!phonetic && typeof item.text === "string" && item.text.trim()) {
      phonetic = item.text.trim();
    }
    if (!audioUrl && typeof item.audio === "string") {
      audioUrl = normalizeAudioUrl(item.audio);
    }
  }

  const rawMeanings = Array.isArray(entry.meanings)
    ? (entry.meanings as RawMeaning[])
    : [];

  const meanings: DictionaryMeaning[] = [];
  for (const rawMeaning of rawMeanings) {
    if (meanings.length >= MAX_MEANINGS) break;
    if (!rawMeaning || typeof rawMeaning !== "object") continue;

    const partOfSpeech =
      typeof rawMeaning.partOfSpeech === "string" &&
      rawMeaning.partOfSpeech.trim()
        ? rawMeaning.partOfSpeech.trim()
        : "unknown";

    const rawDefs = Array.isArray(rawMeaning.definitions)
      ? (rawMeaning.definitions as RawDefinition[])
      : [];

    const meaningSynonyms = extractStringArray(rawMeaning.synonyms);
    const definitions: DictionaryDefinition[] = [];

    for (const rawDef of rawDefs) {
      if (definitions.length >= MAX_DEFINITIONS_PER_MEANING) break;
      if (!rawDef || typeof rawDef !== "object") continue;
      if (typeof rawDef.definition !== "string" || !rawDef.definition.trim()) {
        continue;
      }
      const defSynonyms = extractStringArray(rawDef.synonyms);
      const synonyms =
        defSynonyms.length > 0 ? defSynonyms : meaningSynonyms.slice(0, 5);

      const def: DictionaryDefinition = {
        definition: rawDef.definition.trim(),
        synonyms
      };
      if (typeof rawDef.example === "string" && rawDef.example.trim()) {
        def.example = rawDef.example.trim();
      }
      definitions.push(def);
    }

    if (definitions.length > 0) {
      meanings.push({ partOfSpeech, definitions });
    }
  }

  const sourceUrls = extractStringArray(entry.sourceUrls);
  const word =
    typeof entry.word === "string" && entry.word.trim()
      ? entry.word.trim()
      : fallbackWord;

  return {
    word,
    phonetic,
    audioUrl,
    meanings,
    sourceUrl: sourceUrls[0] ?? null
  };
}

async function fetchEnglishDefinition(
  word: string,
  fetchImpl: typeof fetch
): Promise<EnglishEntryData | null> {
  const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
    word.toLowerCase()
  )}`;
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(ENGLISH_TIMEOUT_MS),
      headers: { Accept: "application/json" }
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return parseEnglishEntry(data, word);
  } catch {
    return null;
  }
}

async function fetchIndonesianTranslation(
  text: string,
  fetchImpl: typeof fetch
): Promise<string | null> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=en|id`;
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(INDONESIAN_TIMEOUT_MS),
      headers: { Accept: "application/json" }
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      responseStatus?: unknown;
      responseData?: { translatedText?: unknown };
    } | null;

    if (
      data?.responseStatus !== undefined &&
      data.responseStatus !== 200
    ) {
      return null;
    }

    const translated = data?.responseData?.translatedText;
    if (typeof translated !== "string" || !translated.trim()) {
      return null;
    }
    return translated.trim();
  } catch {
    return null;
  }
}

/**
 * Looks up an English word's definitions and optional Indonesian translation.
 * Uses an in-memory LRU cache (250 entries) and degrades gracefully on partial failures.
 */
export async function lookupDictionaryWord(
  word: string,
  options?: DictionaryLookupOptions
): Promise<DictionaryLookupResult> {
  const normalized = normalizeDictionaryQuery(word);
  const translateTo: "id" | "none" =
    options?.translateTo === "id" ? "id" : "none";
  const cacheKey = `${normalized.toLowerCase()}::${translateTo}`;

  const cached = getCachedResult(cacheKey);
  if (cached) {
    return cached;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;

  const [english, indonesianTranslation] = await Promise.all([
    fetchEnglishDefinition(normalized, fetchImpl),
    translateTo === "id"
      ? fetchIndonesianTranslation(normalized, fetchImpl)
      : Promise.resolve(null)
  ]);

  const found = Boolean(english || indonesianTranslation);

  const result: DictionaryLookupResult = {
    found,
    query: normalized,
    word: english?.word ?? normalized,
    phonetic: english?.phonetic ?? null,
    audioUrl: english?.audioUrl ?? null,
    meanings: english?.meanings ?? [],
    sourceUrl: english?.sourceUrl ?? null,
    indonesianTranslation,
    translateTo
  };

  if (found) {
    setCachedResult(cacheKey, result);
  }

  return result;
}
