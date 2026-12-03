import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({
  requireSessionUser: vi.fn(async () => ({
    user: {
      id: "user-owner-mila",
      email: "mila@endpaper.local",
      username: "mila",
      displayName: "Mila",
      isOwner: true,
      hasPassword: true,
      googleConnected: false
    }
  }))
}));

import {
  classifyDictionaryMode,
  clearDictionaryCache,
  DictionaryQueryError,
  extractUncommonWords,
  lookupDictionaryWord,
  normalizeDictionaryQuery
} from "@/lib/dictionary";
import { GET } from "@/app/api/dictionary/route";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function makeEnglishPayload(word = "serendipity") {
  return [
    {
      word,
      phonetics: [
        { text: "/ˌsɛɹ.ənˈdɪp.ɪ.ti/", audio: "" },
        {
          text: "",
          audio: "//ssl.gstatic.com/dictionary/static/sounds/20200429/serendipity--_us_1.mp3"
        }
      ],
      meanings: [
        {
          partOfSpeech: "noun",
          definitions: [
            {
              definition: "A fortunate accident or pleasant surprise.",
              example: "Meeting her at the bookstore was pure serendipity.",
              synonyms: ["luck", "fortuity"]
            },
            {
              definition: "Second definition.",
              synonyms: []
            },
            {
              definition: "Third definition.",
              synonyms: ["chance"]
            },
            {
              definition: "Fourth definition should be truncated.",
              synonyms: []
            }
          ]
        },
        {
          partOfSpeech: "verb",
          definitions: [{ definition: "Verb sense." }]
        },
        {
          partOfSpeech: "adjective",
          definitions: [{ definition: "Adjective sense." }]
        },
        {
          partOfSpeech: "adverb",
          definitions: [{ definition: "Adverb sense." }]
        },
        {
          partOfSpeech: "interjection",
          definitions: [{ definition: "Fifth part of speech should be truncated." }]
        }
      ],
      sourceUrls: ["https://en.wiktionary.org/wiki/serendipity"]
    }
  ];
}

describe("dictionary helper and API route", () => {
  const originalAiBaseUrl = process.env.AI_BASE_URL;
  const originalAiApiKey = process.env.AI_API_KEY;
  const originalAiTextModel = process.env.AI_TEXT_MODEL;

  beforeEach(() => {
    clearDictionaryCache();
    delete process.env.AI_BASE_URL;
    delete process.env.AI_API_KEY;
    delete process.env.AI_TEXT_MODEL;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalAiBaseUrl === undefined) delete process.env.AI_BASE_URL;
    else process.env.AI_BASE_URL = originalAiBaseUrl;
    if (originalAiApiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalAiApiKey;
    if (originalAiTextModel === undefined) delete process.env.AI_TEXT_MODEL;
    else process.env.AI_TEXT_MODEL = originalAiTextModel;
  });

  describe("query validation and normalization", () => {
    it("trims and collapses internal whitespace", () => {
      expect(normalizeDictionaryQuery("   hello   world  ")).toBe("hello world");
    });

    it("rejects empty or whitespace-only queries", async () => {
      expect(() => normalizeDictionaryQuery("   ")).toThrow(DictionaryQueryError);
      await expect(lookupDictionaryWord("")).rejects.toThrow(DictionaryQueryError);
    });

    it("accepts queries up to 500 characters and rejects > 500 characters", async () => {
      const exactMax = "a".repeat(500);
      expect(normalizeDictionaryQuery(exactMax)).toBe(exactMax);

      const tooLong = "a".repeat(501);
      expect(() => normalizeDictionaryQuery(tooLong)).toThrow(DictionaryQueryError);
      await expect(lookupDictionaryWord(tooLong)).rejects.toThrow(
        DictionaryQueryError
      );
    });
  });

  describe("word vs sentence mode classification", () => {
    it("classifies 1-3 words without sentence punctuation as word mode", () => {
      expect(classifyDictionaryMode("serendipity")).toBe("word");
      expect(classifyDictionaryMode("in the dark")).toBe("word");
      expect(classifyDictionaryMode("well-known author")).toBe("word");
    });

    it("classifies 4+ words or sentence-ending punctuation as sentence mode", () => {
      expect(classifyDictionaryMode("Hello.")).toBe("sentence");
      expect(classifyDictionaryMode("Why now?")).toBe("sentence");
      expect(classifyDictionaryMode("Watch out!")).toBe("sentence");
      expect(
        classifyDictionaryMode("The morning mist lingered over the valley")
      ).toBe("sentence");
    });
  });

  describe("English lexical normalization", () => {
    it("extracts phonetic, protocol-normalized audioUrl, capped meanings/definitions, and sourceUrl", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        expect(url).toBe(
          "https://api.dictionaryapi.dev/api/v2/entries/en/serendipity"
        );
        return makeJsonResponse(makeEnglishPayload("serendipity"));
      });

      const result = await lookupDictionaryWord("  Serendipity ", {
        translateTo: "none",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        found: true,
        mode: "word",
        query: "Serendipity",
        word: "serendipity",
        phonetic: "/ˌsɛɹ.ənˈdɪp.ɪ.ti/",
        audioUrl:
          "https://ssl.gstatic.com/dictionary/static/sounds/20200429/serendipity--_us_1.mp3",
        meanings: [
          {
            partOfSpeech: "noun",
            definitions: [
              {
                definition: "A fortunate accident or pleasant surprise.",
                example: "Meeting her at the bookstore was pure serendipity.",
                synonyms: ["luck", "fortuity"]
              },
              {
                definition: "Second definition.",
                synonyms: []
              },
              {
                definition: "Third definition.",
                synonyms: ["chance"]
              }
            ]
          },
          {
            partOfSpeech: "verb",
            definitions: [{ definition: "Verb sense.", synonyms: [] }]
          },
          {
            partOfSpeech: "adjective",
            definitions: [{ definition: "Adjective sense.", synonyms: [] }]
          },
          {
            partOfSpeech: "adverb",
            definitions: [{ definition: "Adverb sense.", synonyms: [] }]
          }
        ],
        sourceUrl: "https://en.wiktionary.org/wiki/serendipity",
        indonesianTranslation: null,
        translateTo: "none"
      });
    });
  });

  describe("Indonesian translation toggle", () => {
    it("fetches Indonesian translation only when translateTo === 'id'", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("dictionaryapi.dev")) {
          return makeJsonResponse(makeEnglishPayload("ephemeral"));
        }
        if (url.includes("mymemory.translated.net")) {
          return makeJsonResponse({
            responseStatus: 200,
            responseData: { translatedText: "singkat" }
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const result = await lookupDictionaryWord("ephemeral", {
        translateTo: "id",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.found).toBe(true);
      expect(result.word).toBe("ephemeral");
      expect(result.indonesianTranslation).toBe("singkat");
      expect(result.translateTo).toBe("id");
    });
  });

  describe("graceful partial and total failure fallback", () => {
    it("returns English data with indonesianTranslation: null when Indonesian translation fails", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("dictionaryapi.dev")) {
          return makeJsonResponse(makeEnglishPayload("lucid"));
        }
        return makeJsonResponse({ error: "rate limited" }, 429);
      });

      const result = await lookupDictionaryWord("lucid", {
        translateTo: "id",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(result.found).toBe(true);
      expect(result.meanings.length).toBeGreaterThan(0);
      expect(result.indonesianTranslation).toBeNull();
    });

    it("returns Indonesian translation with empty meanings when English lookup fails", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("dictionaryapi.dev")) {
          return makeJsonResponse({ title: "No Definitions Found" }, 404);
        }
        return makeJsonResponse({
          responseStatus: 200,
          responseData: { translatedText: "tidak diketahui" }
        });
      });

      const result = await lookupDictionaryWord("unknownish", {
        translateTo: "id",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(result.found).toBe(true);
      expect(result.meanings).toEqual([]);
      expect(result.phonetic).toBeNull();
      expect(result.audioUrl).toBeNull();
      expect(result.indonesianTranslation).toBe("tidak diketahui");
    });

    it("returns found: false when both English and Indonesian lookups fail", async () => {
      const fetchMock = vi.fn(async () => {
        throw new Error("Network timeout");
      });

      const result = await lookupDictionaryWord("blargh", {
        translateTo: "id",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(result).toEqual({
        found: false,
        mode: "word",
        query: "blargh",
        word: "blargh",
        phonetic: null,
        audioUrl: null,
        meanings: [],
        sourceUrl: null,
        indonesianTranslation: null,
        translateTo: "id"
      });
    });
  });

  describe("in-memory LRU cache", () => {
    it("serves repeated queries from cache keyed by word::translateTo", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("dictionaryapi.dev")) {
          return makeJsonResponse(makeEnglishPayload("solitude"));
        }
        return makeJsonResponse({
          responseStatus: 200,
          responseData: { translatedText: "kesendirian" }
        });
      });

      const first = await lookupDictionaryWord("Solitude", {
        translateTo: "none",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      const second = await lookupDictionaryWord("  solitude  ", {
        translateTo: "none",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(first.word).toBe("solitude");
      expect(second).toEqual(first);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Different translateTo key triggers fresh lookup.
      const withId = await lookupDictionaryWord("solitude", {
        translateTo: "id",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      expect(withId.indonesianTranslation).toBe("kesendirian");
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("evicts the least recently used entry when exceeding 250 entries", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const word = decodeURIComponent(url.split("/").pop() ?? "word");
        return makeJsonResponse(makeEnglishPayload(word));
      });

      for (let i = 0; i < 251; i += 1) {
        await lookupDictionaryWord(`word-${i}`, {
          translateTo: "none",
          fetchImpl: fetchMock as unknown as typeof fetch
        });
      }
      expect(fetchMock).toHaveBeenCalledTimes(251);

      // word-1 should still be cached, word-0 was evicted.
      await lookupDictionaryWord("word-1", {
        translateTo: "none",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      expect(fetchMock).toHaveBeenCalledTimes(251);

      await lookupDictionaryWord("word-0", {
        translateTo: "none",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      expect(fetchMock).toHaveBeenCalledTimes(252);
    });
  });

  describe("sentence explanation (AI and fallback)", () => {
    it("uses AI chat completions when configured and caches by query::translateTo::bookTitle", async () => {
      process.env.AI_BASE_URL = "https://ai.example.com/v1";
      process.env.AI_API_KEY = "test-key";
      process.env.AI_TEXT_MODEL = "openai/gpt-4o-mini";

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        expect(url).toBe("https://ai.example.com/v1/chat/completions");
        const body = JSON.parse(String(init?.body)) as {
          model: string;
          messages: Array<{ role: string; content: string }>;
        };
        expect(body.model).toBe("openai/gpt-4o-mini");
        if (fetchMock.mock.calls.length === 1) {
          expect(body.messages[1].content).toContain("The Great Gatsby");
          expect(body.messages[1].content).toContain("F. Scott Fitzgerald");
        } else {
          expect(body.messages[1].content).toContain("Other Book");
        }

        return makeJsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  plainMeaning:
                    "Gatsby reaches out toward a distant goal that feels within grasp yet keeps slipping away.",
                  indonesianTranslation:
                    "Gatsby menggapai harapan yang tampak dekat namun selalu menjauh.",
                  keyWords: [
                    { word: "elusive", meaning: "Difficult to find or achieve." },
                    { word: "unwavering", meaning: "Steady and resolute." }
                  ]
                })
              }
            }
          ]
        });
      });

      const sentence =
        "So we beat on, boats against the current, borne back ceaselessly into the past.";
      const result = await lookupDictionaryWord(sentence, {
        translateTo: "id",
        bookTitle: "The Great Gatsby",
        bookAuthor: "F. Scott Fitzgerald",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(result.found).toBe(true);
      expect(result.mode).toBe("sentence");
      expect(result.indonesianTranslation).toBe(
        "Gatsby menggapai harapan yang tampak dekat namun selalu menjauh."
      );
      expect(result.sentenceExplanation).toEqual({
        plainMeaning:
          "Gatsby reaches out toward a distant goal that feels within grasp yet keeps slipping away.",
        indonesianTranslation:
          "Gatsby menggapai harapan yang tampak dekat namun selalu menjauh.",
        keyWords: [
          { word: "elusive", meaning: "Difficult to find or achieve." },
          { word: "unwavering", meaning: "Steady and resolute." }
        ],
        provider: "ai"
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Same sentence + translateTo + bookTitle hits cache.
      const cached = await lookupDictionaryWord(sentence, {
        translateTo: "id",
        bookTitle: "the great gatsby",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      expect(cached).toEqual(result);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Different bookTitle misses cache.
      await lookupDictionaryWord(sentence, {
        translateTo: "id",
        bookTitle: "Other Book",
        fetchImpl: fetchMock as unknown as typeof fetch
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("forces indonesianTranslation to null in AI sentence mode when translateTo === 'none'", async () => {
      process.env.AI_BASE_URL = "https://ai.example.com/v1";
      process.env.AI_API_KEY = "test-key";

      const fetchMock = vi.fn(async () =>
        makeJsonResponse({
          choices: [
            {
              message: {
                content:
                  '```json\n{"plainMeaning":"A calm reflection on time.","indonesianTranslation":"Should be ignored","keyWords":[{"word":"ephemeral","meaning":"Lasting a very short time."}]}\n```'
              }
            }
          ]
        })
      );

      const result = await lookupDictionaryWord(
        "Time moves in ephemeral, quiet waves.",
        {
          translateTo: "none",
          fetchImpl: fetchMock as unknown as typeof fetch
        }
      );

      expect(result.found).toBe(true);
      expect(result.indonesianTranslation).toBeNull();
      expect(result.sentenceExplanation?.indonesianTranslation).toBeNull();
      expect(result.sentenceExplanation?.provider).toBe("ai");
    });

    it("falls back to MyMemory + key-word lookup when AI is unconfigured", async () => {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("mymemory.translated.net")) {
          return makeJsonResponse({
            responseStatus: 200,
            responseData: {
              translatedText: "Ketenangan senja menyelimuti lembah yang sunyi."
            }
          });
        }
        if (url.includes("dictionaryapi.dev/api/v2/entries/en/")) {
          const word = decodeURIComponent(url.split("/").pop() ?? "");
          return makeJsonResponse(makeEnglishPayload(word));
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const sentence =
        "An ephemeral serenity enveloped the quiet valley at twilight.";
      const extracted = extractUncommonWords(sentence, 4);
      expect(extracted.length).toBe(4);
      expect(extracted.every((w) => w.length >= 5)).toBe(true);

      const result = await lookupDictionaryWord(sentence, {
        translateTo: "id",
        bookTitle: "Quiet Horizons",
        fetchImpl: fetchMock as unknown as typeof fetch
      });

      expect(result.found).toBe(true);
      expect(result.mode).toBe("sentence");
      expect(result.indonesianTranslation).toBe(
        "Ketenangan senja menyelimuti lembah yang sunyi."
      );
      expect(result.sentenceExplanation?.provider).toBe("fallback");
      expect(result.sentenceExplanation?.plainMeaning).toContain("Quiet Horizons");
      expect(result.sentenceExplanation?.keyWords).toHaveLength(4);
      expect(result.sentenceExplanation?.keyWords[0].meaning).toBe(
        "A fortunate accident or pleasant surprise."
      );
    });

    it("falls back cleanly when AI returns invalid JSON", async () => {
      process.env.AI_BASE_URL = "https://ai.example.com/v1";
      process.env.AI_API_KEY = "test-key";

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/chat/completions")) {
          return makeJsonResponse({
            choices: [{ message: { content: "not valid json at all" } }]
          });
        }
        if (url.includes("mymemory.translated.net")) {
          return makeJsonResponse({
            responseStatus: 200,
            responseData: { translatedText: "Terjemahan cadangan." }
          });
        }
        if (url.includes("dictionaryapi.dev")) {
          const word = decodeURIComponent(url.split("/").pop() ?? "");
          return makeJsonResponse(makeEnglishPayload(word));
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const result = await lookupDictionaryWord(
        "Melancholy shadows stretched across the courtyard.",
        {
          translateTo: "id",
          fetchImpl: fetchMock as unknown as typeof fetch
        }
      );

      expect(result.found).toBe(true);
      expect(result.sentenceExplanation?.provider).toBe("fallback");
      expect(result.indonesianTranslation).toBe("Terjemahan cadangan.");
    });
  });

  describe("GET /api/dictionary route", () => {
    it("returns 400 when word param is missing, empty, or > 500 chars", async () => {
      const missingRes = await GET(new Request("http://localhost/api/dictionary"));
      expect(missingRes.status).toBe(400);

      const emptyRes = await GET(
        new Request("http://localhost/api/dictionary?word=%20%20")
      );
      expect(emptyRes.status).toBe(400);

      const longRes = await GET(
        new Request(`http://localhost/api/dictionary?word=${"x".repeat(501)}`)
      );
      expect(longRes.status).toBe(400);
    });

    it("accepts 500-char sentence queries and passes bookTitle/bookAuthor to lookup", async () => {
      process.env.AI_BASE_URL = "https://ai.example.com/v1";
      process.env.AI_API_KEY = "test-key";

      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(
          makeJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    plainMeaning: "Explained in context.",
                    indonesianTranslation: "Dijelaskan dalam konteks.",
                    keyWords: [{ word: "context", meaning: "Surrounding situation." }]
                  })
                }
              }
            ]
          })
        );

      const longSentence = `${"word ".repeat(99)}end.`;
      expect(longSentence.length).toBeLessThanOrEqual(500);

      const res = await GET(
        new Request(
          `http://localhost/api/dictionary?word=${encodeURIComponent(
            longSentence
          )}&translate=id&bookTitle=Dune&bookAuthor=Frank%20Herbert`
        )
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        found: boolean;
        mode: string;
        sentenceExplanation?: { plainMeaning: string; provider: string } | null;
      };
      expect(body.found).toBe(true);
      expect(body.mode).toBe("sentence");
      expect(body.sentenceExplanation?.provider).toBe("ai");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("returns 200 JSON even when word is not found", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(makeJsonResponse({ title: "Not Found" }, 404));

      const res = await GET(
        new Request("http://localhost/api/dictionary?word=zzzznotaword&translate=none")
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { found: boolean; word: string };
      expect(body.found).toBe(false);
      expect(body.word).toBe("zzzznotaword");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });
});
