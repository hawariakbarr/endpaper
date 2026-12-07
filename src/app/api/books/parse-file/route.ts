import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { identifyBookFromCoverImage, isAiConfigured } from "@/lib/ai";
import { searchGoogleBooks, searchOpenLibrary } from "@/lib/book-lookup";
import {
  parseEpubMetadata,
  parseKindleClippings,
  parsePdfMetadata
} from "@/lib/parsers";
import { parseLibraryCsv } from "@/lib/csv-import";
import { MAX_EBOOK_BYTES, MAX_EBOOK_MB } from "@/lib/ebook-storage";
import type { BookSearchCandidate } from "@/types/library";

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Attach an EPUB, PDF, Kindle My Clippings.txt, or cover photo." },
        { status: 400 }
      );
    }

    if (file.size > MAX_EBOOK_BYTES) {
      return NextResponse.json(
        { error: `File exceeds the ${MAX_EBOOK_MB} MB upload limit.` },
        { status: 413 }
      );
    }

    const name = file.name || "upload";
    const lower = name.toLowerCase();

    // 0. Goodreads / The StoryGraph CSV library export
    if (lower.endsWith(".csv") || file.type === "text/csv") {
      const text = await file.text();
      const parsed = parseLibraryCsv(text);
      if (parsed.books.length === 0) {
        return NextResponse.json(
          {
            error:
              "No books found in this CSV. Expected a Goodreads or The StoryGraph export with a Title column."
          },
          { status: 422 }
        );
      }
      return NextResponse.json({
        kind: "library_csv",
        platform: parsed.platform,
        csvBooks: parsed.books
      });
    }

    // 1. Kindle My Clippings.txt
    if (lower.endsWith(".txt") || file.type === "text/plain") {
      const text = await file.text();
      const kindleBooks = parseKindleClippings(text);
      if (kindleBooks.length === 0) {
        return NextResponse.json(
          {
            error:
              "No Kindle highlights found in this text file. Expected standard Kindle My Clippings.txt format."
          },
          { status: 422 }
        );
      }
      return NextResponse.json({
        kind: "kindle_clippings",
        kindleBooks
      });
    }

    // 2. Cover photo / Kindle screenshot via 9router Vision
    if (
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|webp)$/i.test(lower)
    ) {
      const ab = await file.arrayBuffer();
      const mime = file.type || "image/jpeg";
      const dataUrl = `data:${mime};base64,${Buffer.from(ab).toString("base64")}`;

      const vision = await identifyBookFromCoverImage(dataUrl);
      if (!vision) {
        return NextResponse.json({
          kind: "cover_photo",
          candidates: [
            {
              id: "photo-manual",
              title: name.replace(/\.(png|jpe?g|webp)$/i, "").replace(/[_-]+/g, " "),
              authors: ["Unknown Author"],
              synopsis: isAiConfigured()
                ? "Could not read title from this cover photo. Edit the details below before adding."
                : "9router vision API is not configured yet. Uploaded image is attached as your book cover; enter the title below.",
              categories: [],
              coverUrl: dataUrl,
              source: "ai_resolved"
            } satisfies BookSearchCandidate
          ],
          note: isAiConfigured()
            ? "Vision could not read the title clearly; edit manually or try another angle."
            : "Set AI_BASE_URL, AI_API_KEY, and AI_VISION_MODEL to identify cover photos automatically."
        });
      }

      const query = vision.isbn
        ? vision.isbn
        : `${vision.title} ${vision.author || ""}`.trim();
      const [gb, ol] = await Promise.all([
        searchGoogleBooks(query, 4),
        searchOpenLibrary(query, 3)
      ]);
      const primary: BookSearchCandidate = gb[0] || ol[0] || {
        id: "photo-vision-primary",
        title: vision.title,
        subtitle: vision.subtitle,
        authors: vision.author ? [vision.author] : ["Unknown Author"],
        synopsis: vision.confidenceNote || "Identified from your cover photo.",
        isbn: vision.isbn,
        categories: [],
        coverUrl: dataUrl,
        source: "ai_resolved"
      };

      const candidates: BookSearchCandidate[] = [
        {
          ...primary,
          coverUrl: primary.coverUrl || dataUrl,
          source: "ai_resolved",
          confidenceNote:
            vision.confidenceNote || "Identified via 9router vision"
        },
        ...gb.slice(1, 4)
      ];

      return NextResponse.json({
        kind: "cover_photo",
        candidates,
        note: `Identified "${vision.title}" from cover photo.`
      });
    }

    // 3. EPUB / PDF parse-only metadata extraction + catalog enrichment
    if (lower.endsWith(".epub") || lower.endsWith(".pdf")) {
      const ab = await file.arrayBuffer();
      const parsed = lower.endsWith(".epub")
        ? await parseEpubMetadata(ab, name)
        : await parsePdfMetadata(ab, name);

      const lookupQuery = parsed.isbn
        ? parsed.isbn
        : `${parsed.title} ${parsed.authors[0] !== "Unknown Author" ? parsed.authors[0] : ""}`.trim();

      const [gb, ol] = await Promise.all([
        searchGoogleBooks(lookupQuery, 4),
        searchOpenLibrary(lookupQuery, 3)
      ]);

      const catalogBest = gb[0] || ol[0];
      const extractedCandidate: BookSearchCandidate = {
        id: `file-${parsed.format}-primary`,
        title: parsed.title,
        authors: parsed.authors,
        synopsis:
          parsed.synopsis ||
          catalogBest?.synopsis ||
          `Extracted from ${name}.`,
        publishedYear: parsed.publishedYear || catalogBest?.publishedYear,
        pageCount: parsed.pageCount || catalogBest?.pageCount,
        isbn: parsed.isbn || catalogBest?.isbn,
        categories:
          parsed.categories && parsed.categories.length > 0
            ? parsed.categories
            : catalogBest?.categories || [],
        coverUrl: parsed.coverDataUrl || catalogBest?.coverUrl,
        source: "ai_resolved",
        confidenceNote: `Parsed from ${parsed.format.toUpperCase()} metadata${parsed.coverDataUrl ? " + embedded cover" : ""} · ready for built-in reader`
      };

      return NextResponse.json({
        kind: parsed.format,
        candidates: [extractedCandidate, ...gb.slice(0, 3), ...ol.slice(0, 2)],
        note: `Metadata ready from ${name}. Saving will also attach this ${parsed.format.toUpperCase()} to Endpaper's built-in reader.`
      });
    }

    return NextResponse.json(
      {
        error:
          "Unsupported file format. Upload .epub, .pdf, Kindle My Clippings.txt, or a cover image (.jpg/.png/.webp)."
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to parse file" },
      { status: 500 }
    );
  }
}
