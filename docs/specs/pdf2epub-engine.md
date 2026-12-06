# PDF → EPUB Conversion Engine — Revised PRD & Implementation Spec

Target host: Shared Linux VPS (Ubuntu 24.04) · 2 vCPU · 3.6 GiB RAM (1.9 GiB swap) · no GPU · ≥40 GB disk (co-hosted with `ex-libris-mila` on `:3000`, `9router` on `:20128`, Calibre-Web on `:8083`).
Repo location: `services/pdf2epub/` inside `/opt/ex-libris-mila`.

## 1. Product Overview

Self-hosted HTTP conversion service turning PDFs into valid EPUB 3 files with zero external daemons (no Redis, no DB server, no cloud OCR APIs, no GPU).

### Phase Plan
- **Phase 1 (M1–M5)**: Build and verify standalone `services/pdf2epub/` service end-to-end.
- **Phase 2**: Integrate into Endpaper (`ex-libris-mila`): dual-format storage (`<bookId>.epub` + **Source PDF** `<bookId>.pdf`), persisted SQLite `ebook_conversion_jobs`, Add Book auto-convert (auto-skip `Manga and Comics` with manual `mode=image` option), reader toggle EPUB / Source PDF, and per-format bookmarks/annotations.

### Goals & Non-Goals
- **G1**: Valid reflowable EPUB 3 passing `epubcheck` (0 errors) for TEXT PDFs (toggleable via `ENABLE_EPUBCHECK`).
- **G2**: Clean reflowable EPUB 3 for scanned/mixed PDFs via local Tesseract OCR (`eng` + `ind`).
- **G3**: Fixed-layout EPUB (`mode=image`) for manga/comics/photo books.
- **G4**: Safe inside shared 3.6 GiB RAM (`300M` API + `1800M` worker, `OOMScoreAdjust=+500` so worker is killed before Endpaper).
- **Non-Goals**: DRM removal (reject encrypted PDFs with `422 ENCRYPTED_PDF`), MOBI/AZW3, cloud/GPU/LLM OCR, Web UI.

## 2. Mandated Stack (Revised for Ubuntu 24.04)
- **Python 3.12** (`python3.12-venv`), FastAPI + uvicorn (1 worker), pydantic v2 + pydantic-settings
- **SQLite WAL** as job store + single serial worker queue (no Redis)
- **PyMuPDF (`pymupdf` / `fitz`)** as primary TEXT-PDF structured extractor (real PDF TOC, font-size heading detection, embedded figures) + `pdftotext` fallback → `ebooklib` + `lxml`
- **Poppler (`poppler-utils`)** for probing/rasterizing (`pdfinfo`, `pdffonts`, `pdftotext`, `pdftoppm`)
- **Tesseract (`tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-ind`)** with `OMP_THREAD_LIMIT=2` (not `--threads`), `--oem 1 --psm 3`
- **`epubcheck.jar`** (optional Java JRE `default-jre-headless`) enabled for TEXT pipeline only (`ENABLE_EPUBCHECK=true`)
- **Optional static Bearer auth**: `PDF2EPUB_API_KEY` (required on all `/v1/*` routes when set; skipped only when unset on loopback `127.0.0.1`)

## 3. Functional Requirements & State Machine

- `POST /v1/jobs`: multipart `file` (required, ≤ `MAX_UPLOAD_MB` default 300 MB → `413`), `mode=auto|text|ocr|image` (default `auto`), `lang=eng` (supports `eng`, `ind`, `eng+ind`), `title?`, `author?`, `dedupe=false` → `202 {job_id, state, detected_type}`
- `GET /v1/jobs/{id}`: full job status including `progress: {phase, current, total}`, `pages`, `download_url`, `error_code`, `error_message`
- `GET /v1/jobs/{id}/result`: `200 application/epub+zip` (`409` if state != `DONE`, `404` if missing)
- `DELETE /v1/jobs/{id}`: `202`, sets `cancel_requested=1` (immediately `CANCELED` if `QUEUED`)
- `GET /healthz`: `{"status":"ok"}`
- `GET /readyz`: `200` iff worker heartbeat < 120s AND free disk > 2 GB (else `503`)
- `GET /metrics`: Prometheus text (`jobs_total{state}`, `job_duration_seconds`, `ocr_pages_total`, `disk_free_bytes`, `worker_heartbeat_timestamp`)
- Error codes: `401` unauthorized (when `PDF2EPUB_API_KEY` is set), `413` oversized, `422` (`ENCRYPTED_PDF`, `INVALID_PDF`, `TOO_MANY_PAGES`), `507` `DISK_FULL`.

### Job State Machine
`QUEUED → CLASSIFYING → PROCESSING → BUILDING → VALIDATING → DONE`
Any non-terminal → `FAILED`; `QUEUED | CLASSIFYING | PROCESSING | BUILDING | VALIDATING` → `CANCELED`.
- Retries: max 2 (backoff 30s, then 120s) ONLY for transient errors (`DISK_IO`, `SUBPROCESS_TIMEOUT`, `WORKER_CRASH`).
- Never retry: `ENCRYPTED_PDF`, `TOO_MANY_PAGES`, `INVALID_PDF`, `VALIDATION_FAILED`, `DISK_FULL`.
- Recovery: on worker startup, jobs stuck in active states with `claimed_at` older than 10 min reset to `QUEUED` (`attempts += 1`; `FAILED` if `attempts > 2`).

## 4. Pipeline Rules
- **Classifier**: Inspect via PyMuPDF/Poppler (`pages`, `encrypted`, embedded fonts on pages 1..5, alnum score on pages 1..10). `fonts > 0 and score >= 200` → `TEXT`; `score < 40` → `SCANNED`; else `MIXED`. Honor explicit `mode` while persisting `detected_type` and `probe_score`.
- **TEXT Pipeline**: PyMuPDF (`fitz`) structured extraction (TOC, font-size headings, paragraphs, embedded images) → `ebooklib` builder; fallback `pdftotext -layout` → `ebooklib`. Always enrich cover/nav/metadata/CSS. Run `epubcheck` when `ENABLE_EPUBCHECK=true`.
- **OCR Pipeline (clean text, memory-safe)**: Sequential page loop `1..N`, checking `cancel_requested` between pages. For MIXED pages with `alnum >= 60` and fonts, reuse text layer. Else `pdftoppm -f i -l i -r {OCR_DPI} -gray -png` → `tesseract` with `OMP_THREAD_LIMIT={OCR_THREADS}` → delete PNG immediately. **Clean OCR text only** per page; embed a downscaled JPEG (max 1400px, q=75) ONLY for page 1 cover, non-text illustration pages (`<10` alnum chars with visual content), or `OCR_FAILED` fallback pages.
- **IMAGE Pipeline**: `pdftoppm -r 150 -jpeg -jpegopt quality=80` → fixed-layout EPUB (`rendition:layout=pre-paginated`), 1 XHTML per page, full-bleed image, no OCR, no epubcheck.

## 5. VPS Systemd & Resource Limits
- `pdf2epub-api.service`: `127.0.0.1:8080`, `MemoryMax=300M`, `CPUQuota=40%`, `OOMScoreAdjust=+300`, `Restart=always`
- `pdf2epub-worker.service`: `MemoryHigh=1400M`, `MemoryMax=1800M`, `CPUQuota=140%`, `Nice=10`, `OOMScoreAdjust=+500`, `Restart=always`
- `pdf2epub-cleanup.timer`: hourly `python -m app.cleanup` (purges artifacts > `RETENTION_HOURS` default 24h and orphan `work/` dirs)
- Swap: leave existing 1.9 GiB `/swap.img` untouched by default; provide optional `--add-swap` flag in `install.sh`.

## 6. Milestones (Phase 1)
- **M1 (stop for review)**: Repo skeleton (`services/pdf2epub/`), config, SQLite WAL schema, queue, storage + disk guard, worker loop + heartbeat + recovery + stub pipeline, FastAPI routes + optional Bearer auth, `/healthz`, `/readyz`, `/metrics`, and pytest end-to-end verification (`upload → QUEUED → DONE`).
- **M2**: Classifier + PyMuPDF TEXT pipeline + `ebooklib` builder + `epubcheck` gate.
- **M3**: OCR pipeline (Poppler + Tesseract `eng`/`ind`, clean text + fallback JPEG, progress, cancel, recovery).
- **M4**: IMAGE fixed-layout pipeline, cleanup sweeper, systemd units, `install.sh`.
- **M5**: Retries/backoff, full acceptance tests, README runbook.
