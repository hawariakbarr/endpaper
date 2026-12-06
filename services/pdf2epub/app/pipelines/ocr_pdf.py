from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import fitz

from app.classifier import ClassificationResult, count_alnum_chars
from app.config import Settings
from app.db import increment_ocr_pages_total, write_worker_heartbeat
from app.epub_builder import (
    ChapterContent,
    ChapterImage,
    EpubMetadata,
    build_reflowable_epub,
    has_meaningful_text,
    is_heading_candidate,
    render_cover_jpeg,
    strip_control_chars,
)
from app.logging_util import log_job
from app.models import JobMode, JobRecord
from app.subprocess_util import SubprocessTimeoutError, run_with_timeout

logger = logging.getLogger("pdf2epub.ocr_pdf")

OCR_LANG_RE = re.compile(r"^[a-z]{2,3}(?:\+[a-z]{2,3})*$")

ProgressCallback = Callable[[int, int], None]
CancelCheck = Callable[[], None]


@dataclass(frozen=True)
class PageOcrResult:
    page_num: int
    text: str
    used_ocr: bool
    ocr_failed: bool = False
    fallback_jpeg: bytes | None = None


def sanitize_ocr_lang(raw: str | None, default: str = "eng") -> str:
    candidate = (raw or "").strip().lower()
    if OCR_LANG_RE.match(candidate):
        return candidate
    return default


def _render_downscaled_page_jpeg(
    pdf_path: Path,
    page_num: int,
    *,
    max_width: int = 1400,
    quality: int = 75,
) -> bytes | None:
    doc = fitz.open(str(pdf_path))
    try:
        page = doc[page_num - 1]
        rect = page.rect
        scale = min(2.0, max_width / max(1.0, rect.width))
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
        return pix.tobytes("jpeg", jpg_quality=quality)
    except Exception:  # noqa: BLE001
        return None
    finally:
        doc.close()


def _try_native_text_page(
    pdf_path: Path,
    page_num: int,
    *,
    timeout_sec: float,
) -> str | None:
    res = run_with_timeout(
        ["pdftotext", "-f", str(page_num), "-l", str(page_num), str(pdf_path), "-"],
        timeout_sec=min(timeout_sec, 30.0),
    )
    if res.returncode != 0:
        return None
    text = strip_control_chars(res.stdout).strip()
    if count_alnum_chars(text) >= 60:
        return text
    return None


def _ocr_single_page(
    pdf_path: Path,
    page_num: int,
    pages_dir: Path,
    *,
    dpi: int,
    lang: str,
    threads: int,
    timeout_sec: float,
) -> PageOcrResult:
    pages_dir.mkdir(parents=True, exist_ok=True)
    prefix = pages_dir / f"p{page_num:05d}"
    rendered_pngs: list[Path] = []

    try:
        render_res = run_with_timeout(
            [
                "pdftoppm",
                "-f",
                str(page_num),
                "-l",
                str(page_num),
                "-r",
                str(dpi),
                "-gray",
                "-png",
                str(pdf_path),
                str(prefix),
            ],
            timeout_sec=timeout_sec,
        )
        rendered_pngs = sorted(pages_dir.glob(f"{prefix.name}*.png"))
        if render_res.returncode != 0 or not rendered_pngs:
            return PageOcrResult(
                page_num=page_num,
                text="",
                used_ocr=True,
                ocr_failed=True,
                fallback_jpeg=_render_downscaled_page_jpeg(pdf_path, page_num),
            )

        png_path = rendered_pngs[0]
        ocr_res = run_with_timeout(
            [
                "tesseract",
                str(png_path),
                "stdout",
                "-l",
                lang,
                "--oem",
                "1",
                "--psm",
                "3",
            ],
            timeout_sec=timeout_sec,
            env={"OMP_THREAD_LIMIT": str(max(1, threads))},
        )
        if ocr_res.returncode != 0:
            return PageOcrResult(
                page_num=page_num,
                text="",
                used_ocr=True,
                ocr_failed=True,
                fallback_jpeg=_render_downscaled_page_jpeg(pdf_path, page_num),
            )

        text = strip_control_chars(ocr_res.stdout).strip()
        fallback_jpeg: bytes | None = None
        # Embed page image ONLY if page has almost no text (likely an illustration/diagram)
        if not has_meaningful_text(text, min_alnum=10):
            fallback_jpeg = _render_downscaled_page_jpeg(pdf_path, page_num)

        return PageOcrResult(
            page_num=page_num,
            text=text,
            used_ocr=True,
            ocr_failed=False,
            fallback_jpeg=fallback_jpeg,
        )
    except SubprocessTimeoutError:
        return PageOcrResult(
            page_num=page_num,
            text="",
            used_ocr=True,
            ocr_failed=True,
            fallback_jpeg=_render_downscaled_page_jpeg(pdf_path, page_num),
        )
    finally:
        # Delete per-page PNG immediately so disk never accumulates full-res scans
        for png in rendered_pngs or list(pages_dir.glob(f"{prefix.name}*.png")):
            png.unlink(missing_ok=True)


def _assemble_ocr_chapters(
    page_results: list[PageOcrResult],
    *,
    pages_per_chapter: int = 25,
) -> list[ChapterContent]:
    chapters: list[ChapterContent] = []
    current: ChapterContent | None = None
    pages_in_current = 0

    def ensure_chapter(default_title: str) -> ChapterContent:
        nonlocal current, pages_in_current
        if current is None:
            current = ChapterContent(title=default_title)
            pages_in_current = 0
        return current

    for pr in page_results:
        if pr.ocr_failed:
            ch = ensure_chapter(f"Section {len(chapters) + 1}")
            note = f"[OCR failed on print page {pr.page_num}; original scan embedded below.]"
            ch.paragraphs.append(note)
            if pr.fallback_jpeg:
                ch.images.append(
                    ChapterImage(
                        filename=f"page_{pr.page_num:04d}.jpg",
                        media_type="image/jpeg",
                        data=pr.fallback_jpeg,
                        alt=f"Page {pr.page_num} scan fallback",
                    )
                )
            pages_in_current += 1
            continue

        if not has_meaningful_text(pr.text, min_alnum=10):
            if pr.fallback_jpeg:
                ch = ensure_chapter(f"Section {len(chapters) + 1}")
                ch.images.append(
                    ChapterImage(
                        filename=f"page_{pr.page_num:04d}.jpg",
                        media_type="image/jpeg",
                        data=pr.fallback_jpeg,
                        alt=f"Page {pr.page_num} illustration",
                    )
                )
                pages_in_current += 1
            continue

        lines = [ln.strip() for ln in pr.text.replace("\r\n", "\n").split("\n")]
        first_non_empty_idx = next((i for i, ln in enumerate(lines) if ln), None)
        started_new_chapter = False

        if first_non_empty_idx is not None:
            first_line = lines[first_non_empty_idx]
            followed_by_blank = (first_non_empty_idx + 1 < len(lines)) and (
                not lines[first_non_empty_idx + 1]
            )
            if is_heading_candidate(first_line, followed_by_blank=followed_by_blank):
                if current is not None and (current.paragraphs or current.images):
                    chapters.append(current)
                current = ChapterContent(title=first_line)
                pages_in_current = 0
                lines = lines[first_non_empty_idx + 1 :]
                started_new_chapter = True

        if not started_new_chapter and pages_in_current >= pages_per_chapter:
            if current is not None and (current.paragraphs or current.images):
                chapters.append(current)
            current = ChapterContent(title=f"Section {len(chapters) + 1}")
            pages_in_current = 0

        ch = ensure_chapter(f"Section {len(chapters) + 1}")
        para_buf: list[str] = []
        for ln in lines:
            if not ln:
                if para_buf:
                    ch.paragraphs.append(" ".join(para_buf))
                    para_buf.clear()
            else:
                para_buf.append(ln)
        if para_buf:
            ch.paragraphs.append(" ".join(para_buf))
        pages_in_current += 1

    if current is not None and (current.paragraphs or current.images):
        chapters.append(current)

    return chapters


def run_ocr_pipeline(
    pdf_path: Path,
    output_epub: Path,
    work_dir: Path,
    job: JobRecord,
    classification: ClassificationResult,
    settings: Settings,
    *,
    on_progress: ProgressCallback | None = None,
    check_cancel: CancelCheck | None = None,
) -> Path:
    total_pages = classification.pages
    lang = sanitize_ocr_lang(job.lang, default=settings.ocr_lang)
    pages_dir = work_dir / "pages"
    allow_text_passthrough = classification.has_fonts > 0 and job.mode != JobMode.OCR

    page_results: list[PageOcrResult] = []
    last_hb = time.monotonic()
    total_words = 0

    for page_num in range(1, total_pages + 1):
        if check_cancel:
            check_cancel()

        page_start = time.monotonic()
        native_text = (
            _try_native_text_page(
                pdf_path, page_num, timeout_sec=float(settings.page_timeout_sec)
            )
            if allow_text_passthrough
            else None
        )

        if native_text is not None:
            result = PageOcrResult(page_num=page_num, text=native_text, used_ocr=False)
        else:
            result = _ocr_single_page(
                pdf_path,
                page_num,
                pages_dir,
                dpi=settings.ocr_dpi,
                lang=lang,
                threads=settings.ocr_threads,
                timeout_sec=float(settings.page_timeout_sec),
            )
            increment_ocr_pages_total(settings.db_path, 1)

        total_words += len(result.text.split())
        page_results.append(result)

        elapsed_ms = round((time.monotonic() - page_start) * 1000, 1)
        log_job(
            logger,
            logging.INFO,
            "Processed OCR page",
            job_id=job.id,
            page=page_num,
            total_pages=total_pages,
            used_ocr=result.used_ocr,
            ocr_failed=result.ocr_failed,
            elapsed_ms=elapsed_ms,
        )

        if on_progress:
            on_progress(page_num, total_pages)

        now = time.monotonic()
        if now - last_hb >= settings.worker_heartbeat_interval_sec:
            write_worker_heartbeat(settings.db_path, settings.heartbeat_path)
            last_hb = now

    if check_cancel:
        check_cancel()

    chapters = _assemble_ocr_chapters(page_results)
    cover_jpeg: bytes | None = None
    try:
        cover_jpeg = render_cover_jpeg(pdf_path, dpi=150)
    except Exception as exc:  # noqa: BLE001
        log_job(
            logger,
            logging.WARNING,
            "Cover render failed during OCR build",
            job_id=job.id,
            error=str(exc),
        )

    words_per_100 = (total_words / max(1, total_pages)) * 100.0
    quality = "low" if (settings.ocr_dpi < 200 or words_per_100 < 200.0) else None

    title = job.title or classification.title or Path(job.filename).stem or "Untitled"
    author = job.author or classification.author
    meta = EpubMetadata(
        job_id=job.id,
        title=title,
        author=author,
        language=lang,
        quality=quality,
    )
    return build_reflowable_epub(chapters, meta, output_epub, cover_jpeg=cover_jpeg)
