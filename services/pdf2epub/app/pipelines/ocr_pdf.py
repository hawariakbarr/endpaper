from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
import logging
import re
import time
from pathlib import Path

import pymupdf as fitz

from app.classifier import count_alnum_chars, is_garbled_text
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
PAGE_COUNTER_RE = re.compile(
    r"^(?:[-–—·•]\s*)?(?:\d{1,4}\s*/\s*\d{1,4}|page\s+\d{1,4}(?:\s+of\s+\d{1,4})?|\d{1,4})(?:\s*[-–—·•])?$",
    re.IGNORECASE,
)
SENTENCE_END_CHARS = frozenset('.!?:…"”’\u00bb)')
DIALOGUE_OPEN_CHARS = frozenset('“”‘„«—–-')
BACKMATTER_TOC_PREFIXES = (
    "about the author",
    "other books",
    "also by",
    "acknowledgment",
    "copyright",
    "permissions",
    "title page",
)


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
    if count_alnum_chars(text) >= 60 and not is_garbled_text(text):
        return text
    return None


def _page_has_large_scan_image(page: fitz.Page) -> bool:
    page_area = max(1.0, float(page.rect.width) * float(page.rect.height))
    for img in page.get_images(full=True):
        xref = int(img[0])
        for rect in page.get_image_rects(xref):
            clipped = rect & page.rect
            if (clipped.width * clipped.height) / page_area >= 0.65:
                return True
    return False


def _ocr_single_page(
    pdf_path: Path,
    page_num: int,
    pages_dir: Path,
    *,
    dpi: int,
    lang: str,
    threads: int,
    timeout_sec: float,
    vector_page: fitz.Page | None = None,
) -> PageOcrResult:
    pages_dir.mkdir(parents=True, exist_ok=True)
    prefix = pages_dir / f"p{page_num:05d}"
    temp_images: list[Path] = []

    try:
        image_input: Path | None = None
        if vector_page is not None:
            # Sharp embedded vector typography renders cleanly & faster via MuPDF PGM at <=220 DPI
            vec_dpi = min(dpi, 220)
            pix = vector_page.get_pixmap(dpi=vec_dpi, colorspace=fitz.csGRAY, alpha=False)
            pgm_path = pages_dir / f"{prefix.name}.pgm"
            pgm_path.write_bytes(
                f"P5\n{pix.width} {pix.height}\n255\n".encode("ascii") + bytes(pix.samples)
            )
            temp_images = [pgm_path]
            image_input = pgm_path
        else:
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
            temp_images = sorted(pages_dir.glob(f"{prefix.name}*.png"))
            if render_res.returncode != 0 or not temp_images:
                return _failed_ocr_page(pdf_path, page_num)
            image_input = temp_images[0]

        ocr_res = run_with_timeout(
            [
                "tesseract",
                str(image_input),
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
        for img in temp_images or list(pages_dir.glob(f"{prefix.name}.*")):
            img.unlink(missing_ok=True)


def _split_ocr_paragraphs(raw_text: str) -> list[str]:
    """Group OCR text into paragraphs separated by blank lines, joining line wraps."""
    cleaned = strip_control_chars(raw_text).replace("\r\n", "\n").replace("\r", "\n")
    paras: list[str] = []
    buf: list[str] = []
    for raw_ln in cleaned.split("\n"):
        ln = raw_ln.strip()
        if not ln:
            if buf:
                paras.append(" ".join(buf))
                buf.clear()
        else:
            if buf and buf[-1].endswith("-") and ln[0].islower():
                buf[-1] = buf[-1][:-1] + ln
            else:
                buf.append(ln)
    if buf:
        paras.append(" ".join(buf))
    return paras


def _normalize_ocr_noise_key(para: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\d+", "", para)).strip().lower()


def _detect_repeating_ocr_edges(
    page_paras: dict[int, list[str]],
    total_pages: int,
) -> frozenset[str]:
    if total_pages < 8:
        return frozenset()
    counts: Counter[str] = Counter()
    for paras in page_paras.values():
        if not paras:
            continue
        edges = {paras[0], paras[-1]}
        seen: set[str] = set()
        for edge in edges:
            key = _normalize_ocr_noise_key(edge)
            if 2 <= len(key) <= 60:
                seen.add(key)
        for key in seen:
            counts[key] += 1
    threshold = max(4, int(total_pages * 0.15))
    return frozenset(k for k, c in counts.items() if c >= threshold)


def _is_ocr_noise_para(para: str, repeating_edges: frozenset[str]) -> bool:
    stripped = para.strip()
    if not stripped:
        return True
    if PAGE_COUNTER_RE.match(stripped):
        return True
    return _normalize_ocr_noise_key(stripped) in repeating_edges


def _format_contents_title(raw: str) -> str:
    clean = re.sub(r"\s+", " ", raw).strip()
    letters = [c for c in clean if c.isalpha()]
    if letters and (sum(1 for c in letters if c.isupper()) / len(letters)) >= 0.85:
        return clean.title()
    return clean


def _build_ocr_outline_map(
    raw_toc: list[list],
    page_paras: dict[int, list[str]],
    repeating_edges: frozenset[str],
    total_pages: int,
) -> tuple[dict[int, str], set[int]]:
    """Resolve chapter boundaries & titles from PDF outline + CONTENTS pages."""
    outline_titles: dict[int, str] = {}
    blank_outline_pages: list[int] = []
    contents_page: int | None = None

    for entry in raw_toc:
        if len(entry) < 3 or int(entry[0]) != 1:
            continue
        pnum = int(entry[2])
        if not (1 <= pnum <= total_pages):
            continue
        raw_title = strip_control_chars(str(entry[1])).strip()
        clean_title = "" if is_garbled_text(raw_title) else re.sub(r"\s+", " ", raw_title)

        if pnum not in outline_titles and pnum not in blank_outline_pages:
            if clean_title:
                outline_titles[pnum] = clean_title
                if clean_title.lower() == "contents":
                    contents_page = pnum
            else:
                blank_outline_pages.append(pnum)

    # Resolve blank outline entries from OCR'd CONTENTS pages if available
    if blank_outline_pages and contents_page is not None:
        end_contents = min(
            contents_page + 6,
            min((p for p in blank_outline_pages if p > contents_page), default=contents_page + 6),
        )
        toc_candidates: list[str] = []
        for pg in range(contents_page, end_contents):
            for para in page_paras.get(pg, []):
                if _is_ocr_noise_para(para, repeating_edges):
                    continue
                low = para.strip().lower()
                if low == "contents" or any(low.startswith(pref) for pref in BACKMATTER_TOC_PREFIXES):
                    continue
                if len(para.strip()) <= 160:
                    toc_candidates.append(_format_contents_title(para))

        if len(toc_candidates) >= len(blank_outline_pages):
            for idx, pg in enumerate(blank_outline_pages):
                outline_titles[pg] = toc_candidates[idx]
        else:
            for idx, pg in enumerate(blank_outline_pages):
                outline_titles[pg] = (
                    toc_candidates[idx] if idx < len(toc_candidates) else f"Section {idx + 1}"
                )
    else:
        for idx, pg in enumerate(blank_outline_pages):
            outline_titles[pg] = f"Section {idx + 1}"

    return outline_titles, set(blank_outline_pages)


def _join_ocr_paragraphs(prev: str, next_para: str) -> str:
    prev_s = prev.rstrip()
    next_s = next_para.lstrip()
    if prev_s.endswith("-") and not prev_s.endswith("--") and next_s and next_s[0].islower():
        return prev_s[:-1] + next_s
    return f"{prev_s} {next_s}"


def _should_merge_cross_page(prev_para: str, next_para: str) -> bool:
    if not prev_para or not next_para:
        return False
    prev_end = prev_para.rstrip()[-1]
    if prev_end in SENTENCE_END_CHARS:
        return False
    if next_para[0] in DIALOGUE_OPEN_CHARS:
        return False
    if is_heading_candidate(next_para, followed_by_blank=True):
        return False
    return True


def _assemble_ocr_chapters(
    page_results: list[PageOcrResult],
    *,
    raw_toc: list[list] | None = None,
    pages_per_chapter: int = 25,
) -> list[ChapterContent]:
    total_pages = len(page_results)
    page_paras: dict[int, list[str]] = {
        pr.page_num: _split_ocr_paragraphs(pr.text) if pr.text else []
        for pr in page_results
    }
    repeating_edges = _detect_repeating_ocr_edges(page_paras, total_pages)
    outline_titles, blank_outline_pages = _build_ocr_outline_map(
        raw_toc or [], page_paras, repeating_edges, total_pages
    )

    chapters: list[ChapterContent] = []
    current: ChapterContent | None = None
    pages_in_current = 0
    can_merge_prev_para = False

    def ensure_chapter(default_title: str) -> ChapterContent:
        nonlocal current, pages_in_current, can_merge_prev_para
        if current is None:
            current = ChapterContent(title=default_title)
            pages_in_current = 0
            can_merge_prev_para = False
        return current

    for pr in page_results:
        if pr.page_num in outline_titles:
            if current is not None and (current.paragraphs or current.images):
                chapters.append(current)
            current = ChapterContent(title=outline_titles[pr.page_num])
            pages_in_current = 0
            can_merge_prev_para = False

        if pr.ocr_failed:
            ch = ensure_chapter(f"Section {len(chapters) + 1}")
            note = f"[OCR failed on print page {pr.page_num}; original scan embedded below.]"
            ch.paragraphs.append(note)
            can_merge_prev_para = False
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
                can_merge_prev_para = False
                pages_in_current += 1
            continue

        cleaned_paras = [
            p
            for p in page_paras.get(pr.page_num, [])
            if not _is_ocr_noise_para(p, repeating_edges)
        ]
        if not cleaned_paras:
            continue

        # On stylized blank-outline title pages matched from CONTENTS, drop fuzzy duplicate
        # title fragments while preserving any genuine body prose paragraphs on that page.
        if pr.page_num in blank_outline_pages and current is not None:
            title_low = current.title.lower()
            filtered_paras: list[str] = []
            for p in cleaned_paras:
                words = p.split()
                p_low = p.lower()
                sim = SequenceMatcher(None, p_low, title_low).ratio()
                is_short_fragment = len(words) <= 10 and not p.rstrip().endswith(".")
                is_fuzzy_title = len(words) <= 14 and sim >= 0.45
                is_low_conf_art = (
                    is_short_fragment
                    and pr.mean_confidence is not None
                    and pr.mean_confidence < 78.0
                )
                if not filtered_paras and (is_fuzzy_title or is_low_conf_art):
                    continue
                filtered_paras.append(p)
            cleaned_paras = filtered_paras
            if not cleaned_paras:
                pages_in_current += 1
                continue

        # Heading-based split when document has no PDF outline
        started_new_chapter = pr.page_num in outline_titles
        if not outline_titles:
            first_para = cleaned_paras[0]
            if is_heading_candidate(first_para, followed_by_blank=len(cleaned_paras) > 1):
                if current is not None and (current.paragraphs or current.images):
                    chapters.append(current)
                current = ChapterContent(title=first_para)
                pages_in_current = 0
                can_merge_prev_para = False
                cleaned_paras = cleaned_paras[1:]
                started_new_chapter = True

        if (
            not started_new_chapter
            and not outline_titles
            and pages_in_current >= pages_per_chapter
        ):
            if current is not None and (current.paragraphs or current.images):
                chapters.append(current)
            current = ChapterContent(title=f"Section {len(chapters) + 1}")
            pages_in_current = 0
            can_merge_prev_para = False

        ch = ensure_chapter(f"Section {len(chapters) + 1}")

        # Avoid duplicating TOC heading as first body paragraph
        if (
            started_new_chapter
            and cleaned_paras
            and not ch.paragraphs
            and cleaned_paras[0].strip().lower() == ch.title.strip().lower()
        ):
            cleaned_paras = cleaned_paras[1:]

        for idx_p, para in enumerate(cleaned_paras):
            if (
                idx_p == 0
                and can_merge_prev_para
                and ch.paragraphs
                and _should_merge_cross_page(ch.paragraphs[-1], para)
            ):
                ch.paragraphs[-1] = _join_ocr_paragraphs(ch.paragraphs[-1], para)
            else:
                ch.paragraphs.append(para)

        can_merge_prev_para = bool(ch.paragraphs)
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
        raw_toc = doc.get_toc(simple=True) or []
        for page_num in range(1, total_pages + 1):
            ctx.check_canceled()

            page_start = time.monotonic()
            page_obj = doc[page_num - 1]
            page_has_fonts = bool(page_obj.get_fonts())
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
                vector_page = (
                    page_obj
                    if page_has_fonts and not _page_has_large_scan_image(page_obj)
                    else None
                )
                result = _ocr_single_page(
                    ctx.pdf_path,
                    page_num,
                    pages_dir,
                    dpi=ctx.settings.ocr_dpi,
                    lang=lang,
                    threads=ctx.settings.ocr_threads,
                    timeout_sec=float(ctx.settings.page_timeout_sec),
                    vector_page=vector_page,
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
    chapters = _assemble_ocr_chapters(page_results, raw_toc=raw_toc)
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
