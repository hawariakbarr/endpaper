from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable

import fitz

from app.classifier import ClassificationResult
from app.epub_builder import (
    ChapterContent,
    ChapterImage,
    EpubMetadata,
    build_reflowable_epub,
    has_meaningful_text,
    render_cover_jpeg,
    split_into_chapters,
    strip_control_chars,
)
from app.logging_util import log_job
from app.models import JobRecord
from app.subprocess_util import run_with_timeout

logger = logging.getLogger("pdf2epub.text_pdf")

ProgressCallback = Callable[[int, int], None]
CancelCheck = Callable[[], None]


def _extract_embedded_images(
    doc: fitz.Document,
    page: fitz.Page,
    seen_xrefs: set[int],
    counter: list[int],
) -> list[ChapterImage]:
    images: list[ChapterImage] = []
    for img_info in page.get_images(full=True):
        xref = int(img_info[0])
        if xref in seen_xrefs:
            continue
        seen_xrefs.add(xref)
        try:
            pix = fitz.Pixmap(doc, xref)
            try:
                if pix.width < 64 or pix.height < 64:
                    continue
                if pix.n - pix.alpha > 3:
                    converted = fitz.Pixmap(fitz.csRGB, pix)
                    pix = converted
                elif pix.alpha:
                    converted = fitz.Pixmap(pix, 0)
                    pix = converted
                jpg_bytes = pix.tobytes("jpeg", jpg_quality=78)
            finally:
                pix = None
        except Exception:  # noqa: BLE001
            continue

        counter[0] += 1
        images.append(
            ChapterImage(
                filename=f"fig_{counter[0]:04d}.jpg",
                media_type="image/jpeg",
                data=jpg_bytes,
                alt=f"Figure {counter[0]}",
            )
        )
    return images


def _extract_page_paragraphs_and_headings(
    page: fitz.Page,
) -> tuple[list[tuple[bool, str]], float]:
    """Return list of (is_heading, text) items and estimated median body font size."""
    raw = page.get_text("dict")
    blocks = raw.get("blocks", []) if isinstance(raw, dict) else []

    font_sizes: list[float] = []
    block_records: list[tuple[float, str]] = []

    for blk in blocks:
        if blk.get("type") != 0:
            continue
        lines_text: list[str] = []
        blk_sizes: list[float] = []
        for line in blk.get("lines", []):
            spans = line.get("spans", [])
            line_parts: list[str] = []
            for sp in spans:
                txt = strip_control_chars(str(sp.get("text", "")))
                if txt.strip():
                    line_parts.append(txt)
                    size = float(sp.get("size", 11.0))
                    if size > 0:
                        blk_sizes.append(size)
                        font_sizes.append(size)
            joined = "".join(line_parts).strip()
            if joined:
                lines_text.append(joined)

        para_text = " ".join(lines_text).strip()
        if para_text:
            avg_size = sum(blk_sizes) / len(blk_sizes) if blk_sizes else 11.0
            block_records.append((avg_size, para_text))

    if not font_sizes:
        return [], 11.0

    font_sizes.sort()
    median_size = font_sizes[len(font_sizes) // 2]
    heading_threshold = max(median_size * 1.25, median_size + 2.5)

    items: list[tuple[bool, str]] = []
    for avg_size, para_text in block_records:
        is_heading = (
            avg_size >= heading_threshold
            and len(para_text) <= 100
            and para_text[-1] not in ".,;"
        )
        items.append((is_heading, para_text))

    return items, median_size


def _extract_chapters_pymupdf(
    pdf_path: Path,
    *,
    on_progress: ProgressCallback | None = None,
    check_cancel: CancelCheck | None = None,
) -> list[ChapterContent]:
    doc = fitz.open(str(pdf_path))
    try:
        total_pages = len(doc)
        toc = doc.get_toc(simple=True) or []
        toc_by_page: dict[int, str] = {}
        for entry in toc:
            if len(entry) >= 3:
                level, title, page_num = int(entry[0]), str(entry[1]).strip(), int(entry[2])
                if level == 1 and title and 1 <= page_num <= total_pages and page_num not in toc_by_page:
                    toc_by_page[page_num] = title

        chapters: list[ChapterContent] = []
        current: ChapterContent | None = None
        seen_xrefs: set[int] = set()
        img_counter = [0]

        for page_idx in range(total_pages):
            if check_cancel:
                check_cancel()

            page_num = page_idx + 1
            page = doc[page_idx]
            page_images = _extract_embedded_images(doc, page, seen_xrefs, img_counter)
            items, _ = _extract_page_paragraphs_and_headings(page)

            if page_num in toc_by_page:
                if current is not None and (current.paragraphs or current.images):
                    chapters.append(current)
                current = ChapterContent(title=toc_by_page[page_num])

            for is_heading, text in items:
                if is_heading and not toc_by_page:
                    if current is not None and (current.paragraphs or current.images):
                        chapters.append(current)
                    current = ChapterContent(title=text)
                else:
                    if current is None:
                        current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
                    # Avoid duplicating the exact TOC title as first body line
                    if (
                        is_heading
                        and current.title
                        and text.strip().lower() == current.title.strip().lower()
                        and not current.paragraphs
                    ):
                        continue
                    current.paragraphs.append(text)

            if page_images:
                if current is None:
                    current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
                current.images.extend(page_images)

            if on_progress:
                on_progress(page_num, total_pages)

        if current is not None and (current.paragraphs or current.images):
            chapters.append(current)

        # If a whole book landed in 1 chapter without TOC/headings, apply regex/20k splitter
        if len(chapters) == 1 and not toc_by_page and not chapters[0].images:
            combined = "\n\n".join(chapters[0].paragraphs)
            if has_meaningful_text(combined, min_alnum=10):
                return split_into_chapters(combined)

        return chapters
    finally:
        doc.close()


def _extract_chapters_pdftotext_fallback(
    pdf_path: Path,
    *,
    timeout_sec: float,
) -> list[ChapterContent]:
    res = run_with_timeout(
        ["pdftotext", "-layout", str(pdf_path), "-"],
        timeout_sec=timeout_sec,
    )
    if res.returncode != 0:
        return []
    return split_into_chapters(res.stdout)


def run_text_pipeline(
    pdf_path: Path,
    output_epub: Path,
    job: JobRecord,
    classification: ClassificationResult,
    *,
    timeout_sec: float = 3600.0,
    on_progress: ProgressCallback | None = None,
    check_cancel: CancelCheck | None = None,
) -> Path:
    chapters: list[ChapterContent] = []
    try:
        chapters = _extract_chapters_pymupdf(
            pdf_path,
            on_progress=on_progress,
            check_cancel=check_cancel,
        )
    except Exception as exc:  # noqa: BLE001
        log_job(
            logger,
            logging.WARNING,
            "PyMuPDF extraction failed; falling back to pdftotext",
            job_id=job.id,
            error=str(exc),
        )

    has_any_text = any(
        has_meaningful_text(" ".join(ch.paragraphs), min_alnum=10) or ch.images
        for ch in chapters
    )
    if not has_any_text:
        chapters = _extract_chapters_pdftotext_fallback(
            pdf_path, timeout_sec=min(timeout_sec, 300.0)
        )

    cover_jpeg: bytes | None = None
    try:
        cover_jpeg = render_cover_jpeg(pdf_path, dpi=150)
    except Exception as exc:  # noqa: BLE001
        log_job(
            logger,
            logging.WARNING,
            "Cover render failed; proceeding without cover",
            job_id=job.id,
            error=str(exc),
        )

    title = job.title or classification.title or Path(job.filename).stem or "Untitled"
    author = job.author or classification.author
    meta = EpubMetadata(
        job_id=job.id,
        title=title,
        author=author,
        language=job.lang,
    )
    return build_reflowable_epub(chapters, meta, output_epub, cover_jpeg=cover_jpeg)
