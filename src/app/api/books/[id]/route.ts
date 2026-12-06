import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { cacheCoverAsset } from "@/lib/book-lookup";
import { BOOK_GENRES } from "@/lib/categorization";
import { cancelPdfConversionForBook } from "@/lib/ebook-conversion";
import { normalizeToIsoLanguage } from "@/lib/language";
import {
  deleteBook,
  getLibrarySnapshot,
  recordReadingSession,
  updateBook
} from "@/lib/storage";
import type { BookGenre } from "@/types/library";

const bookGenreEnum = z.enum(
  BOOK_GENRES as unknown as [BookGenre, ...BookGenre[]]
);

const birthdayStoryMetaSchema = z.object({
  editionSubtitle: z.string().max(120),
  byline: z.string().max(120),
  chapterNumber: z.string().max(24).optional(),
  specDate: z.string().max(60),
  specEdition: z.string().max(60),
  specGenre: z.string().max(80),
  dedicationQuote: z.string().max(600),
  photoFocusX: z.number().min(0).max(100),
  photoFocusY: z.number().min(0).max(100),
  photoZoom: z.number().min(1).max(2.2),
  preferredTemplate: z.enum(["cover", "dedication", "colophon"]),
  preferredCardTheme: z.enum(["paper", "night"])
});

const patchBookSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  subtitle: z.string().max(240).nullable().optional(),
  authors: z.array(z.string().trim().min(1).max(120)).min(1).optional(),
  synopsis: z.string().max(4000).optional(),
  publishedYear: z.number().int().min(1000).max(2100).nullable().optional(),
  pageCount: z.number().int().min(1).max(10000).nullable().optional(),
  isbn: z.string().max(32).nullable().optional(),
  language: z.string().max(32).nullable().optional(),
  categories: z.array(z.string().max(80)).optional(),
  genre: bookGenreEnum.optional(),
  collectionIds: z.array(z.string().min(1).max(120)).max(50).optional(),
  coverUrl: z.string().nullable().optional(),
  spineColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  status: z.enum(["reading", "finished", "want_to_read", "paused"]).optional(),
  format: z.enum(["physical", "kindle", "both"]).optional(),
  isFavorite: z.boolean().optional(),
  birthdayStoryMeta: birthdayStoryMetaSchema.optional(),
  progressMode: z.enum(["pages", "percent"]).optional(),
  currentPage: z.number().int().min(0).optional(),
  percentComplete: z.number().int().min(0).max(100).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  startedAt: z.string().nullable().optional(),
  finishedAt: z.string().nullable().optional(),
  ebookBookmark: z.string().max(500).nullable().optional(),
  sourcePdfBookmark: z.string().max(500).nullable().optional(),
  logSession: z.boolean().optional()
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  try {
    const raw = await request.json();
    const parsed = patchBookSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid update fields.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const {
      logSession,
      subtitle,
      publishedYear,
      pageCount,
      isbn,
      language,
      coverUrl: rawCoverUrl,
      rating,
      startedAt,
      finishedAt,
      ebookBookmark,
      sourcePdfBookmark,
      ...rest
    } = parsed.data;
    const snapshot = await getLibrarySnapshot(auth.user.id);
    const before = snapshot.books.find((b) => b.id === id);
    if (!before) {
      return NextResponse.json({ error: "Book not found." }, { status: 404 });
    }

    let resolvedCoverUrl: string | undefined;
    let allowCachedCover = false;
    const hasCoverPatch = rawCoverUrl !== undefined;
    if (typeof rawCoverUrl === "string" && rawCoverUrl.trim()) {
      const trimmed = rawCoverUrl.trim();
      if (trimmed.startsWith("/api/covers/")) {
        const ownsCover = snapshot.books.some((b) => b.coverUrl === trimmed);
        if (!ownsCover) {
          return NextResponse.json(
            { error: "Invalid cover URL." },
            { status: 400 }
          );
        }
        resolvedCoverUrl = trimmed;
      } else {
        resolvedCoverUrl =
          trimmed !== before.coverUrl
            ? await cacheCoverAsset(trimmed, id)
            : trimmed;
        allowCachedCover = Boolean(
          resolvedCoverUrl?.startsWith("/api/covers/") &&
            trimmed !== before.coverUrl
        );
      }
    } else if (hasCoverPatch) {
      resolvedCoverUrl = undefined;
    }

    const normalizedLanguage =
      language === undefined
        ? undefined
        : language === null || !language.trim()
          ? undefined
          : (normalizeToIsoLanguage(language) ??
            language.trim().toLowerCase().slice(0, 16));

    const patch: Record<string, unknown> = {
      ...rest,
      ...(subtitle !== undefined
        ? { subtitle: subtitle && subtitle.trim() ? subtitle.trim() : undefined }
        : {}),
      ...(publishedYear !== undefined
        ? { publishedYear: publishedYear ?? undefined }
        : {}),
      ...(pageCount !== undefined ? { pageCount: pageCount ?? undefined } : {}),
      ...(isbn !== undefined
        ? { isbn: isbn && isbn.trim() ? isbn.trim() : undefined }
        : {}),
      ...(language !== undefined ? { language: normalizedLanguage } : {}),
      ...(hasCoverPatch ? { coverUrl: resolvedCoverUrl } : {}),
      ...(rating !== undefined ? { rating: rating ?? undefined } : {}),
      ...(startedAt !== undefined ? { startedAt: startedAt ?? undefined } : {}),
      ...(finishedAt !== undefined ? { finishedAt: finishedAt ?? undefined } : {}),
      ...(ebookBookmark !== undefined
        ? { ebookBookmark: ebookBookmark ?? undefined }
        : {}),
      ...(sourcePdfBookmark !== undefined
        ? { sourcePdfBookmark: sourcePdfBookmark ?? undefined }
        : {})
    };

    const updated = await updateBook(id, patch, auth.user.id, {
      allowCachedCover
    });
    if (!updated) {
      return NextResponse.json({ error: "Book not found." }, { status: 404 });
    }

    // Automatically log reading session if progress increased
    let session = null;
    const pagesDelta = Math.max(0, updated.currentPage - before.currentPage);
    const percentDelta = Math.max(
      0,
      updated.percentComplete - before.percentComplete
    );
    if (logSession && (pagesDelta > 0 || percentDelta > 0)) {
      session = await recordReadingSession(
        {
          bookId: id,
          pagesDelta,
          percentDelta
        },
        auth.user.id
      );
    }

    return NextResponse.json({ book: updated, session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update book" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const existing = snapshot.books.find((b) => b.id === id);
  if (!existing) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }
  if (existing.isPersonalJournal) {
    return NextResponse.json(
      { error: "Cannot delete your Personal Journal." },
      { status: 400 }
    );
  }
  await cancelPdfConversionForBook(id, auth.user.id).catch(() => undefined);
  const removed = await deleteBook(id, auth.user.id);
  if (!removed) {
    return NextResponse.json(
      { error: "Book not found." },
      { status: 404 }
    );
  }
  return NextResponse.json({ deleted: true });
}
