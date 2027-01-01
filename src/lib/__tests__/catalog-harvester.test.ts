import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkPreFlightResponse,
  createRateLimiter,
  extractHtmlCandidates,
  extractHtmlDownloadLink,
  harvestSource,
  parseGallicaSruXml,
  scoreOcrQuality
} from "@/lib/catalog-harvester";
import {
  getAllSourceHealth,
  searchCatalogIndex,
  upsertCatalogIndexItems
} from "@/lib/catalog-index";
import { getSourceRecord } from "@/lib/source-registry";
import { openLibraryDb } from "@/lib/sqlite-store";

describe("Hybrid Catalog Harvester & SQLite Catalog Index", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detects DOWN on Cloudflare 403 and scheduled maintenance after max 1 retry, and substitutes from fallback sources", async () => {
    const feedbooks = getSourceRecord("feedbooks")!;
    const db = openLibraryDb(":memory:");
    try {
      // Pure checkPreFlightResponse checks
      expect(
        checkPreFlightResponse(
          403,
          new Headers({ "cf-mitigated": "challenge" }),
          "<html><title>Just a moment...</title></html>",
          feedbooks
        )
      ).toMatchObject({ ok: false, reason: "cloudflare_challenge" });

      expect(
        checkPreFlightResponse(
          200,
          new Headers(),
          "<html><body><h1>Scheduled maintenance</h1><p>Back soon</p></body></html>",
          feedbooks
        )
      ).toMatchObject({ ok: false, reason: "down_marker:scheduled maintenance" });

      let feedbooksCalls = 0;
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("feedbooks.com")) {
          feedbooksCalls += 1;
          return new Response("<html><title>Attention Required!</title></html>", {
            status: 403,
            headers: { "cf-mitigated": "challenge" }
          });
        }
        if (url.includes("gutendex.com/books")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 1342,
                  title: "Pride and Prejudice",
                  authors: [{ name: "Austen, Jane" }],
                  languages: ["en"],
                  formats: {
                    "application/epub+zip":
                      "https://www.gutenberg.org/ebooks/1342.epub3.images"
                  }
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("standardebooks.org/ebooks")) {
          return new Response(
            `<!doctype html><html><body><ol>
              <li typeof="schema:Book" about="/ebooks/jane-austen/pride-and-prejudice">
                <img src="/images/covers/jane-austen_pride-and-prejudice/cover.jpg" alt=""/>
                <p><a href="/ebooks/jane-austen/pride-and-prejudice" property="schema:url"><span property="schema:name">Pride and Prejudice</span></a></p>
                <p property="schema:author"><span property="schema:name">Jane Austen</span></p>
              </li>
            </ol></body></html>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        return new Response("", { status: 404 });
      }) as typeof fetch;

      const report = await harvestSource(feedbooks, {
        query: "Pride and Prejudice",
        db,
        fetchImpl: mockFetch,
        skipRateDelay: true
      });

      // max_retries: 1 => initial attempt + 1 retry = 2 total attempts
      expect(feedbooksCalls).toBe(2);
      expect(report.attempts).toBe(2);
      expect(report.status).toBe("DOWN");
      expect(report.itemsHarvested).toBe(0);
      expect(report.substitutedCount).toBe(2);
      expect(
        report.items.every((item) => item.sourceSubstitutedFrom === "feedbooks")
      ).toBe(true);

      const health = getAllSourceHealth(db);
      expect(health).toHaveLength(1);
      expect(health[0]).toMatchObject({
        sourceId: "feedbooks",
        status: "DOWN",
        substitutedCount: 2
      });

      const indexed = searchCatalogIndex("Pride and Prejudice", 8, db);
      expect(indexed).toHaveLength(2);
      expect(indexed.every((m) => m.sourceSubstitutedFrom === "feedbooks")).toBe(
        true
      );
    } finally {
      db.close();
    }
  });

  it("extracts BNE Digital and ManyBooks HTML fixtures, prefers EPUB over PDF, and skips commercial/view-only/unsupported formats", async () => {
    const bne = getSourceRecord("bne_digital")!;
    const bneListingHtml = `<!doctype html><html><body>
      <article class="record">
        <h2><a href="/item/quijote">Don Quijote de la Mancha</a></h2>
        <span class="author">Miguel de Cervantes</span>
        <span class="rights">Acceso libre · Dominio público (1605)</span>
      </article>
      <article class="record">
        <h2><a href="/item/solo-sala">Manuscrito Restringido</a></h2>
        <span class="rights">Acceso libre · Solo consulta en sala</span>
      </article>
      <article class="record">
        <h2><a href="/item/sin-licencia">Libro Contemporáneo</a></h2>
        <span class="rights">Todos los derechos reservados</span>
      </article>
      <a rel="next" href="/catalog?page=2">Siguiente</a>
    </body></html>`;

    const bneCandidates = extractHtmlCandidates(
      bneListingHtml,
      "https://bnedigital.bne.es/catalog?page=1",
      bne
    );
    expect(bneCandidates.candidates).toHaveLength(1);
    expect(bneCandidates.candidates[0]).toMatchObject({
      title: "Don Quijote de la Mancha",
      authors: ["Miguel de Cervantes"],
      detailUrl: "https://bnedigital.bne.es/item/quijote",
      publishedYear: 1605
    });
    expect(bneCandidates.skipped.view_only).toBe(1);
    expect(bneCandidates.skipped.missing_rights_marker).toBe(1);
    expect(bneCandidates.nextPageUrl).toBe(
      "https://bnedigital.bne.es/catalog?page=2"
    );

    const bneDetailHtml = `<!doctype html><html><body>
      <h1>Don Quijote de la Mancha</h1>
      <p>Dominio público</p>
      <a href="/downloads/quijote.pdf">Descargar PDF</a>
      <a href="/downloads/quijote.epub">Descargar EPUB</a>
    </body></html>`;
    const bneDownload = extractHtmlDownloadLink(
      bneDetailHtml,
      "https://bnedigital.bne.es/item/quijote",
      bne
    );
    expect(bneDownload).toMatchObject({
      ok: true,
      format: "epub",
      downloadUrl: "https://bnedigital.bne.es/downloads/quijote.epub"
    });

    const manybooks = getSourceRecord("manybooks")!;
    const manybooksListingHtml = `<!doctype html><html><body>
      <div class="book-card">
        <h3><a href="/titles/dracula">Dracula</a></h3>
        <span class="author">Bram Stoker</span>
        <span>Public Domain</span>
      </div>
      <div class="book-card">
        <h3><a href="https://amazon.com/dp/B001">Sponsored Thriller ($0.99)</a></h3>
        <span>Free preview</span>
      </div>
      <div class="book-card">
        <h3><a href="/titles/mobi-only">Old Kindle Only</a></h3>
        <span>Public Domain</span>
      </div>
    </body></html>`;

    const manybooksDetailMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://manybooks.net/categories") {
        return new Response(manybooksListingHtml, { status: 200 });
      }
      if (url === "https://manybooks.net/titles/dracula") {
        return new Response(
          `<html><body>
            <h1>Dracula</h1>
            <a href="/files/dracula.mobi">MOBI</a>
            <a href="/files/dracula.pdf">PDF</a>
            <a href="/files/dracula.epub">EPUB</a>
          </body></html>`,
          { status: 200 }
        );
      }
      if (url === "https://manybooks.net/titles/mobi-only") {
        return new Response(
          `<html><body>
            <h1>Old Kindle Only</h1>
            <a href="/files/old.mobi">MOBI</a>
            <a href="/files/old.txt">Plain Text</a>
          </body></html>`,
          { status: 200 }
        );
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const db = openLibraryDb(":memory:");
    try {
      const report = await harvestSource(manybooks, {
        maxPages: 1,
        db,
        fetchImpl: manybooksDetailMock,
        skipRateDelay: true
      });
      expect(report.status).toBe("UP");
      expect(report.itemsHarvested).toBe(1);
      expect(report.items[0]).toMatchObject({
        sourceId: "manybooks",
        title: "Dracula",
        format: "epub",
        downloadUrl: "https://manybooks.net/files/dracula.epub"
      });
      expect(report.skipped.commercial_skip).toBe(1);
      expect(report.skipped.unsupported_format).toBe(1);
    } finally {
      db.close();
    }
  });

  it("parses Gallica SRU XML, probes EPUB -> PDF fallback, skips unavailable items, and flags low OCR quality", async () => {
    const gallica = getSourceRecord("gallica")!;
    const cleanProse = Array.from(
      { length: 60 },
      () => "Les Misérables raconte la rédemption de Jean Valjean dans la France du dix-neuvième siècle."
    ).join(" ");
    const garbledProse = [
      ...Array.from({ length: 40 }, () => "Les Misérables roman historique"),
      ...Array.from({ length: 20 }, () => "x#9@q! m1s3r bcdgfklm \uFFFDnoise aBcDe")
    ].join(" ");

    expect(scoreOcrQuality(cleanProse)).toBe("ok");
    expect(scoreOcrQuality(garbledProse)).toBe("low");

    const sruXml = `<?xml version="1.0" encoding="UTF-8"?>
      <srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <srw:numberOfRecords>3</srw:numberOfRecords>
        <srw:records>
          <srw:record>
            <srw:recordData>
              <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/">
                <dc:title>Les Misérables</dc:title>
                <dc:creator>Victor Hugo</dc:creator>
                <dc:identifier>https://gallica.bnf.fr/ark:/12148/bpt6k1001</dc:identifier>
                <dc:rights>domaine public · libre accès</dc:rights>
                <dc:date>1862</dc:date>
                <dc:language>fre</dc:language>
                <dc:description>${garbledProse}</dc:description>
              </oai_dc:dc>
            </srw:recordData>
          </srw:record>
          <srw:record>
            <srw:recordData>
              <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/">
                <dc:title>Candide</dc:title>
                <dc:creator>Voltaire</dc:creator>
                <dc:identifier>https://gallica.bnf.fr/ark:/12148/bpt6k1002</dc:identifier>
                <dc:rights>libre accès</dc:rights>
                <dc:date>1759</dc:date>
                <dc:language>fre</dc:language>
              </oai_dc:dc>
            </srw:recordData>
          </srw:record>
          <srw:record>
            <srw:recordData>
              <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/">
                <dc:title>Scan Sans Format</dc:title>
                <dc:creator>Anonyme</dc:creator>
                <dc:identifier>https://gallica.bnf.fr/ark:/12148/bpt6k1003</dc:identifier>
                <dc:rights>domaine public</dc:rights>
              </oai_dc:dc>
            </srw:recordData>
          </srw:record>
          <srw:record>
            <srw:recordData>
              <oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/">
                <dc:title>Droits Réservés</dc:title>
                <dc:identifier>https://gallica.bnf.fr/ark:/12148/bpt6k1004</dc:identifier>
                <dc:rights>sous droits d'auteur</dc:rights>
              </oai_dc:dc>
            </srw:recordData>
          </srw:record>
        </srw:records>
      </srw:searchRetrieveResponse>`;

    const parsed = parseGallicaSruXml(sruXml, gallica);
    expect(parsed.records).toHaveLength(3);
    expect(parsed.skipped.missing_rights_marker).toBe(1);
    expect(parsed.records[0].epubUrl).toBe(
      "https://gallica.bnf.fr/ark:/12148/bpt6k1001.epub"
    );
    expect(parsed.records[0].pdfUrl).toBe(
      "https://gallica.bnf.fr/ark:/12148/bpt6k1001.pdf"
    );

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/SRU?")) {
        return new Response(sruXml, {
          status: 200,
          headers: { "Content-Type": "application/xml" }
        });
      }
      if (init?.method === "HEAD") {
        // bpt6k1001: EPUB 404 -> falls back to PDF 200
        if (url.endsWith("bpt6k1001.epub")) return new Response("", { status: 404 });
        if (url.endsWith("bpt6k1001.pdf")) {
          return new Response("", {
            status: 200,
            headers: { "Content-Type": "application/pdf" }
          });
        }
        // bpt6k1002: EPUB 200
        if (url.endsWith("bpt6k1002.epub")) {
          return new Response("", {
            status: 200,
            headers: { "Content-Type": "application/epub+zip" }
          });
        }
        // bpt6k1003: both 404 -> skipped
        return new Response("", { status: 404 });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const db = openLibraryDb(":memory:");
    try {
      const report = await harvestSource(gallica, {
        maxPages: 1,
        db,
        fetchImpl: mockFetch,
        skipRateDelay: true
      });
      expect(report.status).toBe("UP");
      expect(report.itemsHarvested).toBe(2);
      expect(report.skipped.missing_rights_marker).toBe(1);
      expect(report.skipped.unsupported_format).toBe(1);

      const lesMis = report.items.find((i) => i.title === "Les Misérables");
      expect(lesMis).toMatchObject({
        format: "pdf",
        downloadUrl: "https://gallica.bnf.fr/ark:/12148/bpt6k1001.pdf",
        ocrQuality: "low"
      });

      const candide = report.items.find((i) => i.title === "Candide");
      expect(candide).toMatchObject({
        format: "epub",
        downloadUrl: "https://gallica.bnf.fr/ark:/12148/bpt6k1002.epub"
      });
    } finally {
      db.close();
    }
  });

  it("enforces rate limiter concurrency and spacing", async () => {
    const limiter = createRateLimiter(50, 1); // 20ms min spacing, concurrency 1
    let active = 0;
    let maxActive = 0;
    const starts: number[] = [];

    await Promise.all(
      [1, 2, 3].map(() =>
        limiter.schedule(async () => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          starts.push(Date.now());
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
        })
      )
    );

    expect(maxActive).toBe(1);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(15);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(15);
  });

  it("upserts idempotently without duplicates and serves fast EPUB-first search with OCR & substitution metadata", () => {
    const db = openLibraryDb(":memory:");
    try {
      const batch = [
        {
          sourceId: "gallica",
          title: "Les Misérables",
          authors: ["Victor Hugo"],
          format: "pdf" as const,
          downloadUrl: "https://gallica.bnf.fr/ark:/12148/bpt6k1001.pdf",
          language: "fr",
          ocrQuality: "low" as const
        },
        {
          sourceId: "gutendex",
          title: "Les Misérables",
          authors: ["Victor Hugo"],
          format: "epub" as const,
          downloadUrl: "https://www.gutenberg.org/ebooks/135.epub3.images",
          language: "en",
          sourceSubstitutedFrom: "feedbooks"
        },
        {
          sourceId: "bne_digital",
          title: "Private Loopback Mirror",
          authors: ["Bad Actor"],
          format: "epub" as const,
          downloadUrl: "https://127.0.0.1/les-miserables.epub"
        }
      ];

      expect(upsertCatalogIndexItems(batch, db)).toBe(3);
      expect(upsertCatalogIndexItems(batch, db)).toBe(3);

      const rowCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM catalog_index")
        .get() as { cnt: number };
      expect(rowCount.cnt).toBe(3);

      const started = performance.now();
      const results = searchCatalogIndex("Les Miserables", 8, db);
      const elapsedMs = performance.now() - started;

      expect(elapsedMs).toBeLessThan(20);
      expect(results).toHaveLength(2);
      // EPUB must be ranked ahead of PDF
      expect(results[0]).toMatchObject({
        format: "epub",
        source: "gutendex",
        sourceSubstitutedFrom: "feedbooks",
        registrySourceId: "gutendex"
      });
      expect(results[1]).toMatchObject({
        format: "pdf",
        source: "gallica",
        ocrQuality: "low",
        registrySourceId: "gallica"
      });
      // Private/loopback SSRF target must be filtered out
      expect(
        results.some((r) => r.downloadUrl.includes("127.0.0.1"))
      ).toBe(false);
    } finally {
      db.close();
    }
  });
});
