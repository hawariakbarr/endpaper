import { describe, expect, it } from "vitest";
import {
  attachEbookMatchesToCandidates,
  parseDoabPayload,
  promoteUnmatchedLegalMatches
} from "@/lib/ebook-discovery";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import type { BookSearchCandidate, EbookMatch } from "@/types/library";

describe("DOAB Open-Access Parsing & SSRF Host Allowlist (Ticket 05)", () => {
  it("parses DOAB REST records and keeps only allowlisted OAPEN/DOAB PDF and EPUB links", () => {
    const samplePayload = [
      {
        handle: "20.500.12854/98765",
        name: "Quiet Architecture of Everyday Cities",
        metadata: [
          { key: "dc.title", value: "Quiet Architecture of Everyday Cities" },
          { key: "dc.contributor.author", value: "Sato, Kenji" },
          { key: "dc.date.issued", value: "2023" },
          {
            key: "dc.description.abstract",
            value: "An open-access study of neighborhood alleyways and small libraries."
          },
          { key: "dc.subject.other", value: "Architecture" },
          { key: "dc.subject.other", value: "Urban History" },
          { key: "oapen.identifier.isbn", value: "9781234567897" },
          {
            key: "oapen.relation.isFundedBy",
            value: "Open Access Foundation"
          }
        ],
        bitstreams: [
          {
            name: "book.pdf",
            mimeType: "application/pdf",
            retrieveLink:
              "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf"
          }
        ]
      },
      {
        handle: "20.500.12854/55555",
        name: "External Publisher Only",
        metadata: [
          { key: "dc.title", value: "External Publisher Only" },
          { key: "dc.contributor.author", value: "Doe, Jane" },
          {
            key: "dc.identifier.uri",
            value: "https://unapproved-third-party.example/download/file.pdf"
          }
        ],
        bitstreams: [
          {
            name: "external.pdf",
            mimeType: "application/pdf",
            retrieveLink:
              "https://unapproved-third-party.example/download/external.pdf"
          }
        ]
      },
      {
        handle: "20.500.12854/77777",
        name: "Relative OAPEN Handle Record",
        metadata: [
          { key: "dc.title", value: "Relative OAPEN Handle Record" },
          { key: "dc.contributor.author", value: "Tanaka, Yumi" }
        ],
        bitstreams: [
          {
            name: "essay.epub",
            mimeType: "application/epub+zip",
            retrieveLink: "/bitstream/handle/20.500.12854/77777/essay.epub"
          }
        ]
      }
    ];

    const matches = parseDoabPayload(samplePayload);
    expect(matches).toHaveLength(2);

    expect(matches[0]).toMatchObject({
      format: "pdf",
      source: "doab",
      label: "Open PDF · DOAB / OAPEN",
      downloadUrl:
        "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf",
      title: "Quiet Architecture of Everyday Cities",
      authors: ["Kenji Sato"],
      publishedYear: 2023,
      isbn: "9781234567897",
      categories: ["Architecture", "Urban History"]
    });
    expect(matches[0].synopsis).toContain("neighborhood alleyways");

    expect(matches[1]).toMatchObject({
      format: "epub",
      source: "doab",
      label: "Open EPUB · DOAB / OAPEN",
      downloadUrl:
        "https://directory.doabooks.org/bitstream/handle/20.500.12854/77777/essay.epub",
      title: "Relative OAPEN Handle Record",
      authors: ["Yumi Tanaka"]
    });
  });

  it("enforces strict SSRF allowlist including DOAB/OAPEN while rejecting unapproved and shadow-library hosts", () => {
    expect(
      isApprovedRemoteEbookUrl(
        "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "https://directory.doabooks.org/bitstream/handle/20.500.12854/77777/essay.epub"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("http://library.oapen.org/insecure.pdf")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "https://unapproved-third-party.example/book.pdf"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("https://welib.gl/download/book.epub")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("https://z-library.sk/dl/book.pdf")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.169.254/opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://metadata.google.internal./computeMetadata/v1/",
        "http://metadata.google.internal./opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://127.0.0.1:4199/books/mila-indie.epub",
        "http://127.0.0.1:4199/opds"
      )
    ).toBe(true);
  });

  it("promotes unmatched Personal OPDS first, then Standard Ebooks, DOAB, and Gutendex into standalone candidates", () => {
    const existing: BookSearchCandidate[] = [
      {
        id: "ol-1",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        synopsis: "Classic novel.",
        categories: ["Classics"],
        source: "open_library"
      }
    ];

    const discovered: EbookMatch[] = [
      {
        format: "epub",
        source: "gutendex",
        label: "Free EPUB · Project Gutenberg",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"]
      },
      {
        format: "pdf",
        source: "doab",
        label: "Open PDF · DOAB / OAPEN",
        downloadUrl: "https://library.oapen.org/bitstream/handle/1/city.pdf",
        title: "Quiet Architecture of Everyday Cities",
        authors: ["Kenji Sato"],
        publishedYear: 2023,
        synopsis: "Open-access urban architecture essays.",
        categories: ["Architecture"]
      },
      {
        format: "epub",
        source: "personal_opds",
        label: "Personal OPDS (EPUB)",
        downloadUrl: "http://127.0.0.1:4199/files/midnight-noodles.epub",
        title: "Midnight Noodles in Bandung",
        authors: ["Raka Pratama"]
      },
      {
        format: "epub",
        source: "standard_ebooks",
        label: "Free EPUB · Standard Ebooks",
        downloadUrl: "https://standardebooks.org/ebooks/saki/short-fiction.epub",
        title: "Short Fiction of Saki",
        authors: ["Saki"]
      }
    ];

    const withAttached = attachEbookMatchesToCandidates(existing, discovered);
    const promoted = promoteUnmatchedLegalMatches(withAttached, discovered);

    // Pride and Prejudice was already matched onto ol-1, so it must NOT be duplicated
    expect(
      promoted.filter((c) => c.title === "Pride and Prejudice")
    ).toHaveLength(1);
    expect(
      promoted.find((c) => c.title === "Pride and Prejudice")?.ebookMatches
    ).toHaveLength(1);

    // Personal OPDS standalone candidate must appear ahead of public catalogs
    const standalone = promoted.filter((c) => c.id !== "ol-1");
    expect(standalone.map((c) => c.source)).toEqual([
      "personal_opds",
      "standard_ebooks",
      "doab"
    ]);
    expect(standalone[0].title).toBe("Midnight Noodles in Bandung");
    expect(standalone[0].ebookMatches?.[0].downloadUrl).toBe(
      "http://127.0.0.1:4199/files/midnight-noodles.epub"
    );
    expect(standalone[2].publishedYear).toBe(2023);
    expect(standalone[2].categories).toEqual(["Architecture"]);

    // Even when 10 catalog hits exist, DOAB & Personal OPDS standalone matches are never starved
    const tenCatalogHits: BookSearchCandidate[] = Array.from(
      { length: 10 },
      (_, i) => ({
        id: `gb-${i}`,
        title: `Catalog Book ${i}`,
        authors: ["Author"],
        synopsis: "Synopsis",
        categories: [],
        source: "google_books"
      })
    );
    const nonStarved = promoteUnmatchedLegalMatches(
      tenCatalogHits,
      discovered,
      12
    );
    expect(nonStarved.some((c) => c.source === "personal_opds")).toBe(true);
    expect(nonStarved.some((c) => c.source === "doab")).toBe(true);
  });
});
