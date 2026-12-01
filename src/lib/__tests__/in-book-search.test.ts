import { describe, expect, it } from "vitest";
import {
  extractSnippet,
  findTextOccurrencesInPage,
  splitExcerptForQuery,
  stepSearchMatchIndex
} from "@/lib/in-book-search";

describe("extractSnippet", () => {
  it("extracts before, match, and after with ellipsis when truncated", () => {
    const text =
      "The quick brown fox jumps over the lazy dog in the quiet morning light.";
    const matchStart = text.indexOf("fox");
    const snippet = extractSnippet(text, matchStart, 3, 10);

    expect(snippet.match).toBe("fox");
    expect(snippet.before).toBe("…ick brown ");
    expect(snippet.after).toBe(" jumps ove…");
    expect(snippet.excerpt).toBe("…ick brown fox jumps ove…");
  });

  it("omits ellipsis when match is near start or end", () => {
    const text = "Hello world";
    const snippet = extractSnippet(text, 0, 5, 20);

    expect(snippet.before).toBe("");
    expect(snippet.match).toBe("Hello");
    expect(snippet.after).toBe(" world");
    expect(snippet.excerpt).toBe("Hello world");
  });

  it("handles empty text safely", () => {
    expect(extractSnippet("", 0, 3)).toEqual({
      before: "",
      match: "",
      after: "",
      excerpt: ""
    });
  });
});

describe("findTextOccurrencesInPage", () => {
  it("finds all case-insensitive occurrences on a page", () => {
    const pageText =
      "Whale songs echo. Another whale surfaces, and WHALE watchers cheer.";
    const hits = findTextOccurrencesInPage(pageText, "whale", 7);

    expect(hits).toHaveLength(3);
    expect(hits[0]).toMatchObject({
      id: "pdf-7-0",
      pageNumber: 7,
      matchIndexInPage: 0,
      match: "Whale"
    });
    expect(hits[1]).toMatchObject({
      id: "pdf-7-1",
      pageNumber: 7,
      matchIndexInPage: 1,
      match: "whale"
    });
    expect(hits[2]).toMatchObject({
      id: "pdf-7-2",
      pageNumber: 7,
      matchIndexInPage: 2,
      match: "WHALE"
    });
  });

  it("returns empty array for blank query or empty page text", () => {
    expect(findTextOccurrencesInPage("Some text", "   ", 1)).toEqual([]);
    expect(findTextOccurrencesInPage("", "text", 1)).toEqual([]);
  });

  it("caps matches at maxHits", () => {
    const repeated = Array.from({ length: 250 }, () => "word").join(" ");
    const hits = findTextOccurrencesInPage(repeated, "word", 2, 200);
    expect(hits).toHaveLength(200);
    expect(hits[199]?.id).toBe("pdf-2-199");
  });
});

describe("splitExcerptForQuery", () => {
  it("splits around the first case-insensitive match", () => {
    const res = splitExcerptForQuery("  Deep   Blue Ocean  ", "blue");
    expect(res).toEqual({
      before: "Deep ",
      match: "Blue",
      after: " Ocean",
      excerpt: "Deep Blue Ocean"
    });
  });

  it("returns full excerpt in before when query is not found", () => {
    const res = splitExcerptForQuery("Deep Ocean", "river");
    expect(res).toEqual({
      before: "Deep Ocean",
      match: "",
      after: "",
      excerpt: "Deep Ocean"
    });
  });
});

describe("stepSearchMatchIndex", () => {
  it("wraps circularly forward and backward", () => {
    expect(stepSearchMatchIndex(0, 1, 5)).toBe(1);
    expect(stepSearchMatchIndex(4, 1, 5)).toBe(0);
    expect(stepSearchMatchIndex(0, -1, 5)).toBe(4);
    expect(stepSearchMatchIndex(2, -1, 5)).toBe(1);
  });

  it("handles initial -1 index cleanly", () => {
    expect(stepSearchMatchIndex(-1, 1, 3)).toBe(0);
    expect(stepSearchMatchIndex(-1, -1, 3)).toBe(2);
  });

  it("returns -1 when total is 0 or negative", () => {
    expect(stepSearchMatchIndex(0, 1, 0)).toBe(-1);
    expect(stepSearchMatchIndex(0, -1, 0)).toBe(-1);
  });
});
