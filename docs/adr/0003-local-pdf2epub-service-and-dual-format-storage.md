---
status: accepted
---

# Local PDF-to-EPUB Service and Dual-Format Storage

Ex Libris, Mila runs on a shared 2-vCPU, 3.6 GiB RAM Linux VPS with no NVIDIA GPU alongside `9router` and Calibre-Web, and users want PDFs downloaded from any **Ebook Source** to become reflowable EPUB 3 files without cloud OCR bills or blocking reading. We decided to build a self-hosted local HTTP service (`services/pdf2epub`, FastAPI + SQLite WAL + serial Python 3.12 worker using PyMuPDF, Poppler, Tesseract, `ebooklib`, and optional `epubcheck`) with strict cgroup memory caps (`300M` API / `1800M` worker, `OOMScoreAdjust=+500`), while storing both the converted EPUB and the **Source PDF** per **Book** with separate per-format bookmarks and annotations.

## Considered Options

- **External `pdf2epub-ai` (PaddleOCR + Vision LLM)**: Rejected because CPU-only PaddleOCR takes ~5–8 s/page with high RAM spikes on 3.6 GiB RAM, its web UI uses ephemeral per-restart tokens, and it carries a PolyForm Noncommercial license.
- **External `oomol-lab/pdf-craft` (DeepSeek-OCR / MiniCPM-OCR)**: Rejected because local OCR requires an NVIDIA CUDA GPU and vendor OCR bills per page even for born-digital text PDFs.
- **Calibre `ebook-convert` CLI or synchronous single-format replacement**: Rejected because Calibre adds ~500 MB of heavy dependencies with unpredictable RAM spikes, and deleting the PDF or blocking Add Book for minutes degrades reading UX.

## Consequences

- Phase 1 ships `services/pdf2epub` as an isolated standalone service (`127.0.0.1:8080`, optional `PDF2EPUB_API_KEY`) using PyMuPDF (`fitz`) for TEXT PDFs, Poppler + Tesseract (`eng` + `ind`, `OMP_THREAD_LIMIT=2`, clean OCR text only) for SCANNED/MIXED PDFs, and fixed-layout JPEG assembly for `mode=image`.
- Phase 2 wires Endpaper to attach downloaded PDFs immediately, auto-queue **PDF Conversion** (auto-skipping `Manga and Comics` with a manual `mode=image` trigger), persist conversion state in SQLite, retain both `<bookId>.epub` and `<bookId>.pdf`, and let the reader toggle between EPUB and **Source PDF** without migrating annotations across formats.
- `OOMScoreAdjust=+500` on `pdf2epub-worker.service` ensures Linux terminates the converter before `ex-libris-mila.service` or `9router.service` under memory pressure.
