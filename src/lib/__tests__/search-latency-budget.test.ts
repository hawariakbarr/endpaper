import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAiFallbackCache } from "@/lib/ai";
import {
  resetBookSearchCaches,
  searchBooksHybrid
} from "@/lib/book-lookup";
import { clearOpenCatalogCaches } from "@/lib/ebook-sources/open-catalogs";

describe("searchBooksHybrid latency budget seam", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.AI_BASE_URL = "https://mock-9router.local/v1";
    process.env.AI_API_KEY = "sk-test-key";
    process.env.AI_TEXT_MODEL = "mock-text-model";
    delete process.env.WELIB_COOKIE;
    resetBookSearchCaches();
    resetAiFallbackCache();
    clearOpenCatalogCaches();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    resetBookSearchCaches();
    resetAiFallbackCache();
    clearOpenCatalogCaches();
    vi.restoreAllMocks();
  });

  it("resolves promptly with catalog and Ebook Source matches when AI stalls beyond budget", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      // Simulate stalled AI endpoint that would otherwise hang 15s
      if (url.includes("mock-9router.local")) {
        return await new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error("stalled"));
          }, 15_000);
          init?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        });
      }

      if (url.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: "/works/OL1W",
                title: "Pride and Prejudice",
                author_name: ["Jane Austen"],
                first_publish_year: 1813
              }
            ]
          }),
          { status: 200 }
        );
      }

      if (url.includes("gutendex.com/books")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 1342,
                title: "Pride and Prejudice",
                authors: [{ name: "Austen, Jane" }],
                formats: {
                  "application/epub+zip":
                    "https://www.gutenberg.org/ebooks/1342.epub.images"
                }
              }
            ]
          }),
          { status: 200 }
        );
      }

      return new Response("", { status: 404 });
    }) as typeof fetch;

    const start = Date.now();
    const res = await searchBooksHybrid("Pride and Prejudice", undefined, {
      totalBudgetMs: 400,
      aiTimeoutMs: 120
    });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1000);
    expect(res.usedAi).toBe(false);
    expect(res.candidates.length).toBeGreaterThanOrEqual(1);
    const pride = res.candidates.find((c) => c.title === "Pride and Prejudice");
    expect(pride).toBeDefined();
    expect(pride?.ebookMatches?.some((m) => m.source === "gutendex")).toBe(true);
  });

  it("preserves fast ebook source matches when another ebook source stalls beyond budget", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      // Simulate one slow ebook source (libgen) hanging past the search budget
      if (url.includes("libgen.li")) {
        return await new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error("stalled"));
          }, 15_000);
          init?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        });
      }

      if (url.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: "/works/OL2W",
                title: "Norwegian Wood",
                author_name: ["Haruki Murakami"],
                first_publish_year: 1987
              }
            ]
          }),
          { status: 200 }
        );
      }

      if (url.includes("gutendex.com/books")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 9999,
                title: "Norwegian Wood",
                authors: [{ name: "Murakami, Haruki" }],
                languages: ["en"],
                formats: {
                  "application/epub+zip":
                    "https://www.gutenberg.org/ebooks/9999.epub.images"
                }
              }
            ]
          }),
          { status: 200 }
        );
      }

      return new Response("", { status: 404 });
    }) as typeof fetch;

    const start = Date.now();
    const res = await searchBooksHybrid("Norwegian Wood", undefined, {
      totalBudgetMs: 400,
      aiTimeoutMs: 120
    });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1000);
    const wood = res.candidates.find((c) => c.title === "Norwegian Wood");
    expect(wood).toBeDefined();
    expect(wood?.ebookMatches?.some((m) => m.source === "gutendex")).toBe(true);
  });

  it("stays within deadline budget when MIT OCW and multilingual Wikisource fetches stall", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (
        url.includes("api.learn.mit.edu") ||
        url.includes(".wikisource.org")
      ) {
        return await new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error("stalled"));
          }, 15_000);
          init?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true }
          );
        });
      }

      if (url.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: "/works/OL3W",
                title: "Calculus Made Easy",
                author_name: ["Silvanus P. Thompson"],
                first_publish_year: 1910
              }
            ]
          }),
          { status: 200 }
        );
      }

      if (url.includes("gutendex.com/books")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 33283,
                title: "Calculus Made Easy",
                authors: [{ name: "Thompson, Silvanus P." }],
                languages: ["en"],
                formats: {
                  "application/epub+zip":
                    "https://www.gutenberg.org/ebooks/33283.epub.images"
                }
              }
            ]
          }),
          { status: 200 }
        );
      }

      return new Response("", { status: 404 });
    }) as typeof fetch;

    const start = Date.now();
    const res = await searchBooksHybrid("Calculus Made Easy", undefined, {
      totalBudgetMs: 400,
      aiTimeoutMs: 120
    });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1000);
    const calc = res.candidates.find((c) => c.title === "Calculus Made Easy");
    expect(calc).toBeDefined();
    expect(calc?.ebookMatches?.some((m) => m.source === "gutendex")).toBe(true);
  });
});
