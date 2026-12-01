import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDictionaryCache,
  DictionaryQueryError,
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
  beforeEach(() => {
    clearDictionaryCache();
    vi.restoreAllMocks();
  });

  describe("query validation and normalization", () => {
    it("trims and collapses internal whitespace", () => {
      expect(normalizeDictionaryQuery("   hello   world  ")).toBe("hello world");
    });

    it("rejects empty or whitespace-only queries", async () => {
      expect(() => normalizeDictionaryQuery("   ")).toThrow(DictionaryQueryError);
      await expect(lookupDictionaryWord("")).rejects.toThrow(DictionaryQueryError);
    });

    it("rejects queries longer than 80 characters", async () => {
      const tooLong = "a".repeat(81);
      expect(() => normalizeDictionaryQuery(tooLong)).toThrow(DictionaryQueryError);
      await expect(lookupDictionaryWord(tooLong)).rejects.toThrow(
        DictionaryQueryError
      );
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

  describe("GET /api/dictionary route", () => {
    it("returns 400 when word param is missing, empty, or > 80 chars", async () => {
      const missingRes = await GET(new Request("http://localhost/api/dictionary"));
      expect(missingRes.status).toBe(400);

      const emptyRes = await GET(
        new Request("http://localhost/api/dictionary?word=%20%20")
      );
      expect(emptyRes.status).toBe(400);

      const longRes = await GET(
        new Request(`http://localhost/api/dictionary?word=${"x".repeat(81)}`)
      );
      expect(longRes.status).toBe(400);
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
