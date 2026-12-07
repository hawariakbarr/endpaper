from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass
from pathlib import Path

import pymupdf as fitz

from app.classifier import count_alnum_chars
from app.db import increment_ocr_pages_total
from app.epub_builder import (
    ChapterContent,
    ChapterImage,
    build_reflowable_epub,
    has_meaningful_text,
    is_heading_candidate,
    strip_control_chars,
)
from app.logging_util import log_job
from app.models import JobMode
from app.pipelines.common import (
    HeartbeatThrottler,
    PipelineContext,
    build_epub_metadata,
    safe_render_cover_jpeg,
)
from app.subprocess_util import SubprocessTimeoutError, run_with_timeout

logger = logging.getLogger("pdf2epub.ocr_pdf")

OCR_LANG_RE = re.compile(r"^[a-z]{2,3}(?:\+[a-z]{2,3})*$")


MIN_OCR_MEAN_CONFIDENCE = 45.0


@dataclass(frozen=True)
class PageOcrResult:
    page_num: int
    text: str
    used_ocr: bool
    ocr_failed: bool = False
    fallback_jpeg: bytes | None = None
    mean_confidence: float | None = None
    low_confidence_swapped: bool = False


def _parse_tesseract_tsv(tsv_output: str) -> tuple[str, float | None]:
    """Parse Tesseract TSV into paragraph-grouped text and mean word confidence."""
    lines = tsv_output.splitlines()
    if not lines or not lines[0].startswith("level\t"):
        return strip_control_chars(tsv_output).strip(), None

    paragraphs: dict[tuple[int, int], list[list[str]]] = {}
    para_order: list[tuple[int, int]] = []
    line_map: dict[tuple[int, int, int], list[str]] = {}
    confs: list[float] = []

    for row in lines[1:]:
        cols = row.split("\t")
        if len(cols) < 12:
            continue
        word = strip_control_chars(cols[11]).strip()
        if not word:
            continue
        try:
            block_num = int(cols[2])
            par_num = int(cols[3])
            line_num = int(cols[4])
            conf = float(cols[10])
        except ValueError:
            continue
        if conf >= 0:
            confs.append(conf)
        p_key = (block_num, par_num)
        l_key = (block_num, par_num, line_num)
        if p_key not in paragraphs:
            paragraphs[p_key] = []
            para_order.append(p_key)
        if l_key not in line_map:
            words_list: list[str] = []
            line_map[l_key] = words_list
            paragraphs[p_key].append(words_list)
        line_map[l_key].append(word)

    rendered_paras: list[str] = []
    for p_key in para_order:
        joined_lines: list[str] = []
        for words in paragraphs[p_key]:
            line_text = " ".join(words).strip()
            if not line_text:
                continue
            if joined_lines and joined_lines[-1].endswith("-") and line_text[0].islower():
                joined_lines[-1] = joined_lines[-1][:-1] + line_text
            else:
                joined_lines.append(line_text)
        para_str = " ".join(joined_lines).strip()
        if para_str:
            rendered_paras.append(para_str)

    mean_conf = round(sum(confs) / len(confs), 1) if confs else None
    return "\n\n".join(rendered_paras), mean_conf


def sanitize_ocr_lang(raw: str | None, default: str = "eng") -> str:
    candidate = (raw or "").strip().lower()
    if OCR_LANG_RE.match(candidate):
        return candidate
    return default


def _page_has_visual_content(pdf_path: Path, page_num: int) -> bool:
    """Return True if a low-res grayscale sample has >0.5% non-white pixels."""
    doc = fitz.open(str(pdf_path))
    try:
        page = doc[page_num - 1]
        pix = page.get_pixmap(dpi=36, colorspace=fitz.csGRAY, alpha=False)
        samples = pix.samples
        total = len(samples)
        if total == 0:
            return False
        non_white = sum(1 for px in samples if px < 245)
        return (non_white / total) > 0.005
    except Exception:  # noqa: BLE001
        return True
    finally:
        doc.close()


def _render_downscaled_page_jpeg(
    pdf_path: Path,
    page_num: int,
    *,
    max_dim: int = 1400,
    quality: int = 75,
) -> bytes | None:
    doc = fitz.open(str(pdf_path))
    try:
        page = doc[page_num - 1]
        rect = page.rect
        longest = max(rect.width, rect.height, 1.0)
        scale = min(2.0, max_dim / longest)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
        return pix.tobytes("jpeg", jpg_quality=quality)
    except Exception:  # noqa: BLE001
        return None
    finally:
        doc.close()


def _failed_ocr_page(pdf_path: Path, page_num: int) -> PageOcrResult:
    return PageOcrResult(
        page_num=page_num,
        text="",
        used_ocr=True,
        ocr_failed=True,
        fallback_jpeg=_render_downscaled_page_jpeg(pdf_path, page_num),
    )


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
            return _failed_ocr_page(pdf_path, page_num)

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
                "tsv",
            ],
            timeout_sec=timeout_sec,
            env={"OMP_THREAD_LIMIT": str(max(1, threads))},
        )
        if ocr_res.returncode != 0:
            return _failed_ocr_page(pdf_path, page_num)

        text, mean_conf = _parse_tesseract_tsv(ocr_res.stdout)
        fallback_jpeg: bytes | None = None
        low_confidence_swapped = False

        # Swap garbled low-confidence OCR pages to clean page images instead of junk text
        if (
            mean_conf is not None
            and mean_conf < MIN_OCR_MEAN_CONFIDENCE
            and _page_has_visual_content(pdf_path, page_num)
        ):
            fallback_jpeg = _render_downscaled_page_jpeg(pdf_path, page_num)
            if fallback_jpeg:
                text = ""
                low_confidence_swapped = True
        # Embed page image ONLY if page has <10 alnum chars AND real visual content (skip blank pages)
        elif not has_meaningful_text(text, min_alnum=10) and _page_has_visual_content(
            pdf_path, page_num
        ):
            fallback_jpeg = _render_downscaled_page_jpeg(pdf_path, page_num)

        return PageOcrResult(
            page_num=page_num,
            text=text,
            used_ocr=True,
            ocr_failed=False,
            fallback_jpeg=fallback_jpeg,
            mean_confidence=mean_conf,
            low_confidence_swapped=low_confidence_swapped,
        )
    except SubprocessTimeoutError:
        return _failed_ocr_page(pdf_path, page_num)
    finally:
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


def run_ocr_pipeline(ctx: PipelineContext) -> Path:
    total_pages = ctx.classification.pages
    lang = sanitize_ocr_lang(ctx.job.lang, default=ctx.settings.ocr_lang)
    pages_dir = ctx.work_dir / "pages"
    allow_mixed_passthrough = ctx.job.mode != JobMode.OCR

    page_results: list[PageOcrResult] = []
    throttler = HeartbeatThrottler(ctx.settings)
    total_words = 0

    doc = fitz.open(str(ctx.pdf_path))
    try:
        for page_num in range(1, total_pages + 1):
            ctx.check_canceled()

            page_start = time.monotonic()
            page_has_fonts = bool(doc[page_num - 1].get_fonts())
            native_text = (
                _try_native_text_page(
                    ctx.pdf_path,
                    page_num,
                    timeout_sec=float(ctx.settings.page_timeout_sec),
                )
                if allow_mixed_passthrough and page_has_fonts
                else None
            )

            if native_text is not None:
                result = PageOcrResult(page_num=page_num, text=native_text, used_ocr=False)
            else:
                result = _ocr_single_page(
                    ctx.pdf_path,
                    page_num,
                    pages_dir,
                    dpi=ctx.settings.ocr_dpi,
                    lang=lang,
                    threads=ctx.settings.ocr_threads,
                    timeout_sec=float(ctx.settings.page_timeout_sec),
                )
                increment_ocr_pages_total(ctx.settings.db_path, 1)

            total_words += len(result.text.split())
            page_results.append(result)

            elapsed_ms = round((time.monotonic() - page_start) * 1000, 1)
            log_job(
                logger,
                logging.INFO,
                "Processed OCR page",
                job_id=ctx.job.id,
                page=page_num,
                total_pages=total_pages,
                used_ocr=result.used_ocr,
                ocr_failed=result.ocr_failed,
                elapsed_ms=elapsed_ms,
            )

            ctx.report_progress(page_num, total_pages)
            throttler.maybe_ping()
    finally:
        doc.close()

    ctx.enter_building()
    chapters = _assemble_ocr_chapters(page_results)
    cover_jpeg = safe_render_cover_jpeg(ctx.pdf_path, job_id=ctx.job.id, logger=logger)

    words_per_100 = (total_words / max(1, total_pages)) * 100.0
    if ctx.settings.ocr_dpi < 200 or words_per_100 < 200.0:
        log_job(
            logger,
            logging.WARNING,
            "Low OCR text density detected",
            job_id=ctx.job.id,
            ocr_dpi=ctx.settings.ocr_dpi,
            words_per_100_pages=round(words_per_100, 1),
        )

    meta = build_epub_metadata(ctx.job, ctx.classification, language=lang)
    return build_reflowable_epub(chapters, meta, ctx.output_epub, cover_jpeg=cover_jpeg)
