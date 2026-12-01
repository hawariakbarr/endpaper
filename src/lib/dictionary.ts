import { getAiConfig, isAiConfigured } from "@/lib/ai";

export interface DictionaryDefinition {
  definition: string;
  example?: string;
  synonyms: string[];
}

export interface DictionaryMeaning {
  partOfSpeech: string;
  definitions: DictionaryDefinition[];
}

export interface SentenceKeyWord {
  word: string;
  meaning: string;
}

export interface SentenceExplanation {
  plainMeaning: string;
  indonesianTranslation: string | null;
  keyWords: SentenceKeyWord[];
  provider: "ai" | "fallback";
}

export interface DictionaryLookupResult {
  found: boolean;
  mode: "word" | "sentence";
  query: string;
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  meanings: DictionaryMeaning[];
  sourceUrl: string | null;
  indonesianTranslation: string | null;
  translateTo: "id" | "none";
  sentenceExplanation?: SentenceExplanation | null;
}

export interface DictionaryLookupOptions {
  translateTo?: "id" | "none";
  bookTitle?: string;
  bookAuthor?: string;
  fetchImpl?: typeof fetch;
}

export class DictionaryQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DictionaryQueryError";
  }
}

const MAX_QUERY_LENGTH = 500;
const MAX_CACHE_ENTRIES = 250;
const MAX_MEANINGS = 4;
const MAX_DEFINITIONS_PER_MEANING = 3;
const MAX_KEY_WORDS = 4;
const ENGLISH_TIMEOUT_MS = 5000;
const INDONESIAN_TIMEOUT_MS = 4000;
const AI_TIMEOUT_MS = 8000;

const STOPWORDS = new Set([
  "about", "above", "after", "again", "against", "almost", "alone", "along",
  "already", "also", "although", "always", "among", "another", "anyone",
  "anything", "around", "because", "before", "behind", "below", "beneath",
  "beside", "between", "beyond", "both", "could", "does", "doing", "done",
  "down", "during", "each", "either", "enough", "even", "every", "everyone",
  "everything", "few", "first", "found", "from", "further", "gave", "give",
  "given", "goes", "going", "gone", "good", "great", "have", "having",
  "here", "hers", "herself", "himself", "however", "into", "itself", "just",
  "keep", "kept", "knew", "know", "known", "large", "last", "later",
  "least", "less", "like", "little", "long", "look", "looked", "looking",
  "made", "make", "making", "many", "might", "more", "most", "much", "must",
  "myself", "near", "need", "neither", "never", "next", "none", "nothing",
  "often", "once", "only", "onto", "other", "others", "ours", "ourselves",
  "over", "part", "people", "perhaps", "place", "point", "quite", "rather",
  "really", "right", "said", "same", "says", "seem", "seemed", "seems",
  "seen", "several", "shall", "should", "show", "since", "small", "some",
  "someone", "something", "sometimes", "soon", "still", "such", "take",
  "taken", "taking", "than", "that", "their", "theirs", "them",
  "themselves", "then", "there", "these", "they", "thing", "things",
  "think", "this", "those", "though", "thought", "three", "through", "thus",
  "time", "today", "together", "toward", "towards", "under", "until",
  "upon", "used", "using", "very", "want", "wanted", "well", "were",
  "what", "whatever", "when", "where", "whether", "which", "while", "whom",
  "whose", "will", "with", "within", "without", "work", "world", "would",
  "year", "years", "your", "yours", "yourself", "the", "and", "for", "are",
  "but", "not", "you", "all", "can", "had", "her", "was", "one", "our",
  "out", "day", "get", "has", "him", "his", "how", "man", "new", "now",
  "old", "see", "two", "way", "who", "boy", "did", "its", "let", "put",
  "say", "she", "too", "use"
]);

const dictionaryCache = new Map<string, DictionaryLookupResult>();

/**
 * Normalizes and validates a dictionary query string.
 * Collapses internal whitespace and rejects empty or > 500 char inputs.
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
 * Classifies a normalized query as single/short word lookup or sentence explanation.
 */
export function classifyDictionaryMode(normalized: string): "word" | "sentence" {
  const words = normalized.split(/\s+/).filter(Boolean);
  const hasSentencePunctuation = /[.!?]/.test(normalized);
  if (words.length <= 3 && !hasSentencePunctuation) {
    return "word";
  }
  return "sentence";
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
 * Extracts up to `limit` uncommon content words from a sentence,
 * preferring longer words (>= 5 chars) and ignoring common stopwords.
 */
export function extractUncommonWords(
  sentence: string,
  limit = MAX_KEY_WORDS
): string[] {
  const tokens = sentence.split(/[^a-zA-Z'-]+/);
  const seen = new Set<string>();
  const candidates: string[] = [];

  for (const rawToken of tokens) {
    const cleaned = rawToken.replace(/^['-]+|['-]+$/g, "").trim();
    if (cleaned.length < 3) continue;
    const lower = cleaned.toLowerCase();
    if (STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    candidates.push(cleaned);
  }

  candidates.sort((a, b) => {
    const aLong = a.length >= 5 ? 0 : 1;
    const bLong = b.length >= 5 ? 0 : 1;
    if (aLong !== bLong) return aLong - bLong;
    return b.length - a.length;
  });

  return candidates.slice(0, limit);
}

function parseJsonLoose<T>(raw: string): T | null {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startObj = cleaned.indexOf("{");
    const endObj = cleaned.lastIndexOf("}");
    if (startObj !== -1 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

interface RawChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}

function extractChatContent(res: RawChatCompletionResponse): string {
  const raw = res.choices?.[0]?.message?.content;
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (part) =>
          !part.type || part.type === "text" || part.type === "output_text"
      )
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n")
      .trim();
  }
  return "";
}

async function fetchAiSentenceExplanation(
  sentence: string,
  translateTo: "id" | "none",
  bookTitle: string | undefined,
  bookAuthor: string | undefined,
  fetchImpl: typeof fetch
): Promise<SentenceExplanation | null> {
  if (!isAiConfigured()) return null;
  const cfg = getAiConfig();

  const bookContextParts: string[] = [];
  if (bookTitle) bookContextParts.push(`Book: "${bookTitle}"`);
  if (bookAuthor) bookContextParts.push(`Author: ${bookAuthor}`);
  const bookContext =
    bookContextParts.length > 0 ? `\nContext: ${bookContextParts.join(", ")}` : "";

  const translationInstruction =
    translateTo === "id"
      ? '"indonesianTranslation": "natural Indonesian translation of the sentence",'
      : '"indonesianTranslation": null,';

  try {
    const response = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.textModel,
        reasoning_effort: "none",
        temperature: 0.2,
        max_tokens: 500,
        messages: [
          {
            role: "system",
            content:
              `You explain English sentences or passages from books in plain, clear language. Return strict JSON only with this exact shape: {"plainMeaning":"concise plain-English explanation in context",${translationInstruction}"keyWords":[{"word":"uncommon word from sentence","meaning":"concise 3-10 word definition"}]}. Include up to ${MAX_KEY_WORDS} keyWords.`
          },
          {
            role: "user",
            content: `Explain this passage:${bookContext}\n"${sentence}"`
          }
        ]
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS)
    });

    if (!response.ok) return null;
    const data = (await response.json()) as RawChatCompletionResponse;
    const content = extractChatContent(data);
    if (!content) return null;

    const parsed = parseJsonLoose<{
      plainMeaning?: unknown;
      indonesianTranslation?: unknown;
      keyWords?: unknown;
    }>(content);

    if (
      !parsed ||
      typeof parsed.plainMeaning !== "string" ||
      !parsed.plainMeaning.trim()
    ) {
      return null;
    }

    const indonesianTranslation =
      translateTo === "none"
        ? null
        : typeof parsed.indonesianTranslation === "string" &&
            parsed.indonesianTranslation.trim()
          ? parsed.indonesianTranslation.trim()
          : null;

    const keyWords: SentenceKeyWord[] = Array.isArray(parsed.keyWords)
      ? parsed.keyWords
          .filter(
            (item): item is { word: string; meaning: string } =>
              Boolean(item) &&
              typeof item === "object" &&
              typeof (item as { word?: unknown }).word === "string" &&
              typeof (item as { meaning?: unknown }).meaning === "string" &&
              (item as { word: string }).word.trim().length > 0 &&
              (item as { meaning: string }).meaning.trim().length > 0
          )
          .map((item) => ({
            word: item.word.trim(),
            meaning: item.meaning.trim()
          }))
          .slice(0, MAX_KEY_WORDS)
      : [];

    return {
      plainMeaning: parsed.plainMeaning.trim(),
      indonesianTranslation,
      keyWords,
      provider: "ai"
    };
  } catch {
    return null;
  }
}

async function buildFallbackSentenceExplanation(
  sentence: string,
  translateTo: "id" | "none",
  bookTitle: string | undefined,
  fetchImpl: typeof fetch
): Promise<SentenceExplanation> {
  const candidateWords = extractUncommonWords(sentence, MAX_KEY_WORDS);

  const [indonesianTranslation, wordEntries] = await Promise.all([
    translateTo === "id"
      ? fetchIndonesianTranslation(sentence, fetchImpl)
      : Promise.resolve(null),
    Promise.all(
      candidateWords.map(async (word) => {
        const entry = await fetchEnglishDefinition(word, fetchImpl);
        const firstDef = entry?.meanings[0]?.definitions[0]?.definition;
        if (!firstDef) return null;
        return {
          word: entry.word,
          meaning: firstDef
        };
      })
    )
  ]);

  const keyWords = wordEntries.filter(
    (item): item is SentenceKeyWord => item !== null
  );

  let plainMeaning = "";
  const fromBook = bookTitle ? ` from "${bookTitle}"` : "";
  if (indonesianTranslation && keyWords.length > 0) {
    plainMeaning = `Indonesian translation and key vocabulary breakdown for this passage${fromBook}.`;
  } else if (indonesianTranslation) {
    plainMeaning = `Indonesian translation for this passage${fromBook}.`;
  } else if (keyWords.length > 0) {
    plainMeaning = `Key vocabulary breakdown for this passage${fromBook}.`;
  }

  return {
    plainMeaning,
    indonesianTranslation,
    keyWords,
    provider: "fallback"
  };
}

/**
 * Looks up an English word's definitions (word mode) or explains a sentence/passage
 * with AI or MyMemory + key-word fallback (sentence mode).
 * Uses an in-memory LRU cache (250 entries) and degrades gracefully on partial failures.
 */
export async function lookupDictionaryWord(
  word: string,
  options?: DictionaryLookupOptions
): Promise<DictionaryLookupResult> {
  const normalized = normalizeDictionaryQuery(word);
  const translateTo: "id" | "none" =
    options?.translateTo === "id" ? "id" : "none";
  const mode = classifyDictionaryMode(normalized);
  const bookTitle = options?.bookTitle?.trim() || undefined;
  const bookAuthor = options?.bookAuthor?.trim() || undefined;

  const cacheKey =
    mode === "sentence"
      ? `${normalized.toLowerCase()}::${translateTo}::${(bookTitle || "").toLowerCase()}`
      : `${normalized.toLowerCase()}::${translateTo}`;

  const cached = getCachedResult(cacheKey);
  if (cached) {
    return cached;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;

  if (mode === "sentence") {
    const aiResult = await fetchAiSentenceExplanation(
      normalized,
      translateTo,
      bookTitle,
      bookAuthor,
      fetchImpl
    );

    const sentenceExplanation =
      aiResult ??
      (await buildFallbackSentenceExplanation(
        normalized,
        translateTo,
        bookTitle,
        fetchImpl
      ));

    const found = Boolean(
      sentenceExplanation.plainMeaning ||
        sentenceExplanation.indonesianTranslation ||
        sentenceExplanation.keyWords.length > 0
    );

    const result: DictionaryLookupResult = {
      found,
      mode: "sentence",
      query: normalized,
      word: normalized,
      phonetic: null,
      audioUrl: null,
      meanings: [],
      sourceUrl: null,
      indonesianTranslation: sentenceExplanation.indonesianTranslation,
      translateTo,
      sentenceExplanation: found ? sentenceExplanation : null
    };

    if (found) {
      setCachedResult(cacheKey, result);
    }

    return result;
  }

  const [english, indonesianTranslation] = await Promise.all([
    fetchEnglishDefinition(normalized, fetchImpl),
    translateTo === "id"
      ? fetchIndonesianTranslation(normalized, fetchImpl)
      : Promise.resolve(null)
  ]);

  const found = Boolean(english || indonesianTranslation);

  const result: DictionaryLookupResult = {
    found,
    mode: "word",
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
