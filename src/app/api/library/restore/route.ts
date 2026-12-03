import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { BOOK_GENRES } from "@/lib/categorization";
import { isValidIsoDate } from "@/lib/reading-metrics";
import { restoreLibraryBackup } from "@/lib/storage";
import type { BookGenre, LibraryBackupPayload } from "@/types/library";

const bookGenreEnum = z.enum(
  BOOK_GENRES as unknown as [BookGenre, ...BookGenre[]]
);

const backupCollectionSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullish()
    .transform((v) => v ?? undefined),
  description: z
    .string()
    .max(160)
    .nullish()
    .transform((v) => v ?? undefined),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const backupBookSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(300),
  subtitle: z.string().max(300).optional(),
  authors: z.array(z.string()).default(["Unknown Author"]),
  synopsis: z.string().default(""),
  publishedYear: z.number().int().optional(),
  pageCount: z.number().int().nonnegative().optional(),
  isbn: z.string().optional(),
  language: z.string().optional(),
  categories: z.array(z.string()).default([]),
  genre: bookGenreEnum
    .nullish()
    .transform((v) => v ?? undefined),
  collectionIds: z
    .array(z.string().min(1).max(120))
    .max(50)
    .nullish()
    .transform((v) => v ?? undefined),
  coverUrl: z.string().optional(),
  spineColor: z.string().default("#263B59"),
  spineTextColor: z.string().default("#F4F2ED"),
  status: z.enum(["reading", "finished", "want_to_read", "paused"]).default("want_to_read"),
  format: z.enum(["physical", "kindle", "both"]).default("physical"),
  isFavorite: z.boolean().default(false),
  isPersonalJournal: z.boolean().default(false),
  isBirthdayEdition: z.boolean().optional(),
  birthdayStoryMeta: z
    .object({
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
    })
    .optional(),
  progressMode: z.enum(["pages", "percent"]).default("pages"),
  currentPage: z.number().int().nonnegative().default(0),
  percentComplete: z.number().int().min(0).max(100).default(0),
  rating: z.number().int().min(1).max(5).optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  ebookFormat: z.enum(["epub", "pdf"]).optional(),
  ebookFileName: z.string().optional(),
  ebookSizeBytes: z.number().int().nonnegative().optional(),
  ebookBookmark: z.string().optional(),
  ebookSourceLabel: z.string().optional(),
  source: z
    .enum([
      "starter",
      "ai_search",
      "manual",
      "epub",
      "pdf",
      "kindle_clippings",
      "cover_photo",
      "goodreads_csv",
      "storygraph_csv"
    ])
    .default("manual"),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const backupJournalPageSchema = z.object({
  id: z.string().min(1),
  bookId: z.string().min(1),
  pageNumber: z.number().int().positive().default(1),
  entryDate: z.string().default(() => new Date().toISOString().slice(0, 10)),
  title: z.string().default("Untitled Entry"),
  paperStyle: z.enum(["plain", "dots", "ruled"]).default("ruled"),
  bodyText: z.string().default(""),
  inkStrokes: z.array(z.any()).default([]),
  spatialNotes: z.array(z.any()).default([]),
  quotes: z.array(z.any()).default([]),
  mood: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const backupSessionSchema = z.object({
  id: z.string().min(1),
  bookId: z.string().min(1),
  sessionDate: z
    .string()
    .refine((v) => isValidIsoDate(v.slice(0, 10)), "Invalid sessionDate"),
  pagesDelta: z.number().int().min(0).default(0),
  percentDelta: z.number().int().min(0).max(100).default(0),
  durationSeconds: z.number().int().min(0).max(86400).optional(),
  note: z.string().max(240).optional(),
  createdAt: z.string().optional()
});

const backupAnnotationNoteSchema = z.object({
  id: z.string().min(1).max(120),
  text: z.string().min(1).max(2000),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const backupAnnotationSchema = z.object({
  id: z.string().min(1),
  bookId: z.string().min(1),
  format: z.enum(["epub", "pdf"]),
  color: z.enum(["amber", "sage", "terracotta", "cobalt", "rose"]),
  style: z.enum(["highlight", "underline"]).optional(),
  text: z.string().min(1).max(8000),
  note: z.string().max(2000).optional(),
  notes: z.array(backupAnnotationNoteSchema).max(100).optional(),
  location: z.string().max(240).optional(),
  cfiRange: z.string().max(500).optional(),
  pageNumber: z.number().int().min(1).max(10000).optional(),
  rects: z
    .array(
      z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        w: z.number().min(0).max(1),
        h: z.number().min(0).max(1)
      })
    )
    .max(200)
    .optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const backupSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  exportedAt: z.string(),
  books: z.array(backupBookSchema).max(1000),
  collections: z.array(backupCollectionSchema).max(200).optional(),
  journalPages: z.array(backupJournalPageSchema).max(5000),
  readingSessions: z.array(backupSessionSchema).max(10000),
  readerAnnotations: z.array(backupAnnotationSchema).max(15000).optional(),
  settings:
    z
      .object({
        id: z.string(),
        yearlyGoal: z.number().int().min(1).max(365),
        birthdayLetterSeen: z.boolean(),
        birthdayBookSeeded: z.boolean().optional(),
        theme: z.enum(["paper", "night"]),
        opdsUrl: z
          .string()
          .max(500)
          .refine(
            (v) => v === "" || /^https?:\/\/[^/\s]+/i.test(v),
            "Invalid OPDS URL"
          )
          .optional(),
        updatedAt: z.string()
      })
      .optional()
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = backupSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            "Invalid backup file. Expected an Endpaper v1 or v2 JSON export."
        },
        { status: 400 }
      );
    }

    const result = await restoreLibraryBackup(
      parsed.data as unknown as LibraryBackupPayload,
      auth.user.id
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Backup restore failed" },
      { status: 500 }
    );
  }
}
