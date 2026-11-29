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

## Attaching ebooks from Z-Library / WeLib

Optional server-side connectors for personal accounts (credentials stay in gitignored `.env.local` and are never committed):

1. **Z-Library**: Fill `ZLIB_DOMAIN` (default `https://z-lib.gd`), `ZLIB_EMAIL`, and `ZLIB_PASSWORD` in `.env.local`. Works immediately (search runs anonymously; downloads use your account with `.data/zlib-session.json` caching, 10 downloads/day on a premium account).
2. **WeLib** (~2 minutes, repeat when expired):
   - Open `https://welib.gl` in your browser and log in.
   - Solve the hCaptcha gate (appears even after login).
   - Open DevTools -> Network -> select any request to `welib.gl` -> copy the full `Cookie:` request header value.
   - Paste it into `WELIB_COOKIE=` in `.env.local` and restart the dev server.
3. **Expiry signals**:
   - WeLib chips disappear from search (or attaching returns HTTP 503 asking to re-export `WELIB_COOKIE`): re-solve hCaptcha in your browser and paste the fresh `Cookie:` header.
   - Z-Library `"Please login"`: the client refreshes `.data/zlib-session.json` automatically once; only fails if `ZLIB_PASSWORD` changed or daily quota (HTTP 429) is exhausted.

### Attaching ebooks from LibGen (`libgen.li`)

Works anonymously out of the box with no credentials, captcha, or account setup. Search results show `LibGen · epub · <size>` or `LibGen · pdf · <size>` chips; clicking one queues a background attach job that mints a fresh download key per request.

1. Optional domain override: set `LIBGEN_DOMAIN` in `.env.local` (defaults to `https://libgen.li`).
2. Optional proxy for cloud VPS hosts: LibGen+ blocks many datacenter IP ranges with HTTP `503`. Set `LIBGEN_PROXY_URL` (for example `socks5h://127.0.0.1:9050` using local Tor SOCKS5) to route only LibGen traffic through the proxy while keeping all other sources direct.
3. Transient upstream errors: if the LibGen download page temporarily hits an upstream database connection spike, the attach job fails with HTTP `502`; retrying usually succeeds.

### Personal library via Calibre-Web (OPDS)

The app can index your own ebook library served by Calibre-Web's OPDS feed. Set the OPDS URL in Settings to `http://127.0.0.1:8083/opds/search` (with anonymous browsing and download enabled on a localhost-bound Calibre-Web container). Uploaded personal EPUBs appear as `Personal OPDS (EPUB)` chips and attach to the built-in reader like any other source.
