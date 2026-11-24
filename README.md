# Ex Libris, Mila

A personal 3D bookshelf, Kindle and physical reading tracker, and dual-layer hybrid pen-and-keyboard journal built as a birthday gift for Mila.

## Features

1. Tactile 3D Spine-to-Cover Shelf + Index Catalog View (`Cmd/Ctrl+K` quick search jump across books, typed notes, converted pen notes, and Kindle quotes).
2. Permanent "Mila's Journal" pinned on the shelf alongside per-book multi-page journals.
3. Dual-layer hybrid notebook page: auto-flowing keyboard prose + pressure-sensitive pen strokes (`perfect-freehand`, Apple Pencil / stylus palm rejection, ink-first 9router vision OCR pinned at exact `(x, y)` coordinates, original ink toggle, drag reposition, Undo/Redo, and Keep Ink doodle mode).
4. Hybrid AI book intake via your 9router OpenAI-compatible proxy paired with Google Books + Open Library metadata and cover caching.
5. Parse-only file uploads for `.epub`, `.pdf`, Kindle `My Clippings.txt` (batch imports highlights as quote cards), and cover photos.
6. Reading ledger with page OR Kindle `%` progress, Physical/Kindle format tracking, yearly goal, and 12-week reading consistency calendar.
7. Warm archival paper default (`#EDEBE6`) + Night Paper evening Kindle mode (`#181614`), installable PWA, and private passcode gate.

## Quick Start (Local Dev Mode)

Works immediately without Supabase or 9router credentials (uses `.data/library.json` and starter books):

```bash
npm install
npm run dev
```

Open `http://localhost:3000` and unlock with default local passcode **`mila`**.

## Personalize Before Gifting

Edit `src/config/birthday.ts` to customize:
- Birthday letter paragraphs, greeting, and sign-off
- Library title and colophon
- Starter books pre-stocked on Mila's shelf

## Production Setup (Vercel + Supabase + 9router)

1. Run `supabase/migrations/001_initial_schema.sql` in your Supabase SQL Editor (creates `books`, `journal_pages`, `reading_sessions`, `library_settings`, and the `book-assets` public storage bucket).
2. Copy `.env.example` to `.env.local` (or add the variables in Vercel Project Settings):
   - `MILA_PASSCODE` and `AUTH_SESSION_SECRET`
   - `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=book-assets`
   - `AI_BASE_URL` (your public 9router URL, e.g. `https://9router.yourdomain.com/v1`), `AI_API_KEY`, `AI_TEXT_MODEL`, `AI_VISION_MODEL`
3. Deploy to Vercel (`npm run build`).
