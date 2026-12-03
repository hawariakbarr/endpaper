import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { cacheCoverAsset } from "@/lib/book-lookup";
import { BOOK_GENRES } from "@/lib/categorization";
import { createBook, getLibrarySnapshot } from "@/lib/storage";
import type { BookGenre } from "@/types/library";

const bookGenreEnum = z.enum(
  BOOK_GENRES as unknown as [BookGenre, ...BookGenre[]]
);

const createBookSchema = z.object({
  title: z.string().min(1).max(240),
  subtitle: z.string().max(240).optional(),
  authors: z.array(z.string().min(1).max(120)).min(1).default(["Unknown Author"]),
  synopsis: z.string().max(4000).default(""),
  publishedYear: z.number().int().min(1000).max(2100).optional(),
  pageCount: z.number().int().min(1).max(10000).optional(),
  isbn: z.string().max(32).optional(),
  language: z.string().max(16).optional(),
  categories: z.array(z.string().max(80)).default([]),
  genre: bookGenreEnum.optional(),
  collectionIds: z.array(z.string().min(1).max(120)).max(50).optional(),
  coverUrl: z.string().optional(),
  spineColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  status: z
    .enum(["reading", "finished", "want_to_read", "paused"])
    .default("want_to_read"),
  format: z.enum(["physical", "kindle", "both"]).default("physical"),
  isFavorite: z.boolean().default(false),
  progressMode: z.enum(["pages", "percent"]).default("pages"),
  currentPage: z.number().int().min(0).default(0),
  percentComplete: z.number().int().min(0).max(100).default(0),
  rating: z.number().int().min(1).max(5).optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  source: z
    .enum([
      "manual",
      "ai_search",
      "epub",
      "pdf",
      "kindle_clippings",
      "cover_photo",
      "goodreads_csv",
      "storygraph_csv",
      "starter"
    ])
    .default("manual")
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = createBookSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid book fields.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const id = `book-${crypto.randomBytes(6).toString("hex")}`;
    const trimmedCover = parsed.data.coverUrl?.trim();
    if (trimmedCover?.startsWith("/api/covers/")) {
      const snapshot = await getLibrarySnapshot(auth.user.id);
      const ownsCover = snapshot.books.some((b) => b.coverUrl === trimmedCover);
      if (!ownsCover) {
        return NextResponse.json(
          { error: "Invalid cover URL." },
          { status: 400 }
        );
      }
    }

    const cachedCover = await cacheCoverAsset(parsed.data.coverUrl, id);
    const allowCachedCover = Boolean(
      cachedCover?.startsWith("/api/covers/") &&
        !trimmedCover?.startsWith("/api/covers/")
    );

    const book = await createBook(
      {
        ...parsed.data,
        id,
        coverUrl: cachedCover
      },
      auth.user.id,
      { allowCachedCover }
    );

    return NextResponse.json({ book }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create book" },
      { status: 500 }
    );
  }
}
