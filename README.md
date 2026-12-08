# Endpaper

A private multi-user 3D bookshelf, built-in EPUB/PDF reader, reading tracker, and hybrid ink-and-paper journal.

Live site: [`https://endpaper.site`](https://endpaper.site)

## Features

1. **Tactile 3D Bookshelf & Index View** — Spine-to-cover shelf with collections, reading status tabs, and `Cmd/Ctrl+K` quick jump across books, notes, and quotes.
2. **Multi-User Auth & Session Management** — Email/username + password sign-in, Google OAuth, email verification, password reset, **Keep me signed in** (`30-day` sliding renewal with `90-day` cap vs `24-hour` shared session), and per-device **Active Sessions** management.
3. **Built-In EPUB & PDF Reader** — Offline caching, bookmarks, highlights, annotations, dictionary lookup, quote cards, and automatic source preservation.
4. **PDF-to-EPUB Conversion Engine (`services/pdf2epub`)** — Local FastAPI + worker service using PyMuPDF and Tesseract OCR with automatic text/scanned/picture-book classification, garbled-font detection, chapter TOC assembly, and EPUBCheck validation.
5. **Expanded Open-Access Discovery** — Parallel search across Google Books, Open Library, **Standard Ebooks**, **Project Gutenberg**, **DOAB / OAPEN**, **Internet Archive** (DRM-free), **Wikisource**, **OpenStax**, **Open Textbook Library**, and your **Personal OPDS** server (Calibre-Web / Kavita / Komga), with live byte-level background downloads.
6. **File & Reading Log Importers** — Upload `.epub`, `.pdf`, Kindle `My Clippings.txt`, Goodreads/StoryGraph CSV exports, or cover photos.
7. **Dual-Layer Hybrid Journal** — Auto-flowing keyboard notes alongside pressure-sensitive pen strokes (`perfect-freehand`, palm rejection, vision OCR, and doodle mode) plus a pinned Personal Journal per account.
8. **Themes & Wrap-Up** — Warm archival paper (`#EDEBE6`) and Night Paper (`#181614`), reading consistency calendar, member card exports, and installable PWA.

## Quick Start (Local Dev)

Requires Node.js `20+` and Python `3.12+` (for optional `pdf2epub` conversion). Local data is stored in `.data/library.db` and `.data/ebooks/`.

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000` and create an account or sign in.

### Key Environment Variables (`.env.local`)

- `APP_URL` — Public base URL (e.g. `https://endpaper.site` in production, `http://localhost:3000` in dev)
- `OWNER_EMAIL` — Owner account email
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Optional Google Sign-In
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` — Verification & password-reset emails
- `AI_BASE_URL`, `AI_API_KEY`, `AI_TEXT_MODEL`, `AI_VISION_MODEL` — Optional OpenAI-compatible proxy for AI book lookup & handwriting OCR
- `PDF2EPUB_BASE_URL` — Local PDF-to-EPUB worker URL (default `http://127.0.0.1:8080`)

## PDF-to-EPUB Service (`services/pdf2epub`)

```bash
cd services/pdf2epub
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest -v
```

In production on the VPS, Caddy serves `https://endpaper.site` in front of `ex-libris-mila.service` (`127.0.0.1:3000`), `pdf2epub-api.service` (`127.0.0.1:8080`), and `pdf2epub-worker.service`.

## Verification

```bash
npm run typecheck
npm test
npm run build
npx playwright test --project=desktop-chromium
```

## Optional Connectors

- **Personal OPDS (Calibre-Web / Kavita / Komga)**: Set your OPDS search URL in Add Book or Reading Log settings (e.g. `http://127.0.0.1:8083/opds/search`).
- **Z-Library / WeLib / LibGen**: Optional `.env.local` connectors (`ZLIB_DOMAIN`, `ZLIB_EMAIL`, `ZLIB_PASSWORD`, `WELIB_COOKIE`, `LIBGEN_DOMAIN`, `LIBGEN_PROXY_URL`).
