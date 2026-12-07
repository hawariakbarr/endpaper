from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import logging
from pathlib import Path
import re

import pymupdf as fitz

from app.epub_builder import (
    ChapterBlock,
    ChapterContent,
    ChapterImage,
    build_reflowable_epub,
    has_meaningful_text,
    sanitize_text,
    split_into_chapters,
    strip_control_chars,
)
from app.logging_util import log_job
from app.pipelines.common import (
    JobCanceledError,
    PipelineContext,
    build_epub_metadata,
    safe_render_cover_jpeg,
)
from app.subprocess_util import run_with_timeout

logger = logging.getLogger("pdf2epub.text_pdf")

SOFT_HYPHEN = "\u00ad"
PAGE_NUM_RE = re.compile(
    r"^(?:[-–—·•]\s*)?(?:\d{1,4}|[ivxlcdm]{1,6})(?:\s*[-–—·•])?$",
    re.IGNORECASE,
)
CHAPTER_KEYWORD_RE = re.compile(
    r"^(?:chapter|chap\.?|bab|episode|bagian|part|book|prologue|epilogue|"
    r"prolog|epilog|rozdział|rozdzial|babak|akt|section|appendix)\b",
    re.IGNORECASE,
)
ROMAN_HEADING_RE = re.compile(r"^[IVXLCDM]{1,6}$")
SCENE_BREAK_RE = re.compile(r"^(?:[*•·~#]\s*){2,}|^[-–—]{3,}$")
DROP_CAP_START_RE = re.compile(r"^[A-Z]{2,}(?:\b|[\s,.;:!?])")
SENTENCE_END_CHARS = frozenset('.!?:…"”’\u00bb)')
DIALOGUE_OPEN_CHARS = frozenset('“”‘„«—–-')
OCR_PIPE_MID_RE = re.compile(r"(?<=[\s‘“\"'(\[])\|(?=[\s.,!?;:'\"’”)\]])")
OCR_PIPE_START_RE = re.compile(r"^\|(?=\s)")
OCR_PIPE_END_RE = re.compile(r"(?<=\s)\|$")


@dataclass(frozen=True)
class TextRun:
    text: str
    italic: bool = False
    bold: bool = False


@dataclass
class PageLine:
    y0: float
    y1: float
    x0: float
    x1: float
    size: float
    is_bold: bool
    is_italic: bool
    runs: list[TextRun]
    text: str


TEXT_DICT_NO_IMAGES = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES


@dataclass(frozen=True)
class DocumentProfile:
    median_body_size: float
    median_line_height: float
    median_line_gap: float
    body_x0: float
    body_x1: float
    header_noise: frozenset[str]
    footer_noise: frozenset[str]
    global_watermark_noise: frozenset[str]
    is_ocr_scan_pdf: bool
    scan_backdrop_dims: tuple[int, int] | None = None


@dataclass
class _ParagraphBuilder:
    runs: list[TextRun]
    first_x0: float
    last_x0: float
    last_x1: float
    last_y1: float
    page_num: int


def _normalize_noise_key(text: str) -> str:
    stripped = re.sub(r"\d+", "", text)
    return re.sub(r"\s+", " ", stripped).strip().lower()


def _is_horizontal_dir(line_dir: tuple[float, float] | list[float] | None) -> bool:
    if not line_dir or len(line_dir) < 2:
        return True
    dx, dy = float(line_dir[0]), float(line_dir[1])
    return abs(dy) <= 0.12 and dx >= 0.85


def _span_style(span: dict) -> tuple[bool, bool]:
    flags = int(span.get("flags", 0))
    font_name = str(span.get("font", "")).lower()
    is_italic = bool(flags & 2) or ("italic" in font_name) or ("oblique" in font_name)
    is_bold = bool(flags & 16) or any(
        tok in font_name for tok in ("bold", "semibold", "demibold", "heavy", "black")
    )
    return is_italic, is_bold


def clean_ocr_layer_text(text: str) -> str:
    """Fix isolated pipe '|' misreads for pronoun 'I' on OCR'd scan PDFs."""
    cleaned = OCR_PIPE_MID_RE.sub("I", text)
    cleaned = OCR_PIPE_START_RE.sub("I", cleaned)
    cleaned = OCR_PIPE_END_RE.sub("I", cleaned)
    return re.sub(r"  +", " ", cleaned)


def _merge_adjacent_runs(runs: list[TextRun]) -> list[TextRun]:
    merged: list[TextRun] = []
    for run in runs:
        if not run.text:
            continue
        if merged and merged[-1].italic == run.italic and merged[-1].bold == run.bold:
            merged[-1] = TextRun(
                text=merged[-1].text + run.text,
                italic=run.italic,
                bold=run.bold,
            )
        else:
            merged.append(run)
    return merged


def _runs_plain_text(runs: list[TextRun]) -> str:
    return "".join(r.text for r in runs).strip()


def _should_keep_hyphen_on_join(left_word: str, right_word: str) -> bool:
    lw = left_word.lower()
    rw = right_word.lower()
    if len(lw) < 2 or len(rw) < 2:
        return False
    # Reduplication / stem-repeat compounds (e.g., Indonesian "sekolah-sekolah", "berlari-lari", "susul-menyusul")
    if lw == rw or rw.endswith(lw) or lw.endswith(rw):
        return True
    if len(lw) >= 4 and len(rw) >= 5 and rw.endswith(lw[1:]):
        return True
    return False


def join_wrapped_runs(prev_runs: list[TextRun], next_runs: list[TextRun]) -> list[TextRun]:
    """Join two wrapped lines of the same paragraph with clean de-hyphenation."""
    if not prev_runs:
        return _merge_adjacent_runs(next_runs)
    if not next_runs:
        return _merge_adjacent_runs(prev_runs)

    left = list(prev_runs)
    right = list(next_runs)

    # Trim trailing spaces on left and leading spaces on right
    left[-1] = TextRun(left[-1].text.rstrip(), left[-1].italic, left[-1].bold)
    right[0] = TextRun(right[0].text.lstrip(), right[0].italic, right[0].bold)
    left = [r for r in left if r.text]
    right = [r for r in right if r.text]
    if not left:
        return _merge_adjacent_runs(right)
    if not right:
        return _merge_adjacent_runs(left)

    left_text = left[-1].text
    right_text = right[0].text

    # 1. Soft hyphen at line end: always drop soft hyphen and concatenate directly
    if left_text.endswith(SOFT_HYPHEN):
        left[-1] = TextRun(left_text[:-1], left[-1].italic, left[-1].bold)
        return _merge_adjacent_runs(left + right)

    # 2. Hard hyphen at line end followed by lowercase letter
    if left_text.endswith("-") and not left_text.endswith("--") and right_text[0].islower():
        m_left = re.search(r"([A-Za-zÀ-ÖØ-öø-ÿ]+)-$", left_text)
        m_right = re.match(r"^([A-Za-zÀ-ÖØ-öø-ÿ]+)", right_text)
        if m_left and m_right:
            if _should_keep_hyphen_on_join(m_left.group(1), m_right.group(1)):
                # Keep hyphen with NO space ("susul-menyusul", "sekolah-sekolah")
                return _merge_adjacent_runs(left + right)
            # Drop line-wrap hyphen and join seamlessly ("shouldering")
            left[-1] = TextRun(left_text[:-1], left[-1].italic, left[-1].bold)
            return _merge_adjacent_runs(left + right)

    # 3. Standard wrapped line: join with a single space
    left[-1] = TextRun(left_text + " ", left[-1].italic, left[-1].bold)
    return _merge_adjacent_runs(left + right)


def render_runs_html(runs: list[TextRun]) -> str:
    """Render styled runs into strictly valid, escaped XHTML inline markup."""
    parts: list[str] = []
    for run in _merge_adjacent_runs(runs):
        clean = run.text.replace(SOFT_HYPHEN, "")
        if not clean:
            continue
        escaped = sanitize_text(clean)
        if run.bold and run.italic:
            parts.append(f"<strong><em>{escaped}</em></strong>")
        elif run.bold:
            parts.append(f"<strong>{escaped}</strong>")
        elif run.italic:
            parts.append(f"<em>{escaped}</em>")
        else:
            parts.append(escaped)
    return "".join(parts).strip()


def _extract_raw_page_lines(
    page: fitz.Page,
    *,
    is_ocr_scan_pdf: bool = False,
) -> list[PageLine]:
    raw = page.get_text("dict", flags=TEXT_DICT_NO_IMAGES)
    blocks = raw.get("blocks", []) if isinstance(raw, dict) else []
    page_lines: list[PageLine] = []

    for blk in blocks:
        if blk.get("type") != 0:
            continue
        for line in blk.get("lines", []):
            if not _is_horizontal_dir(line.get("dir")):
                continue
            spans = line.get("spans", [])
            runs: list[TextRun] = []
            sizes: list[tuple[float, int]] = []
            bold_chars = 0
            italic_chars = 0
            total_chars = 0

            for sp in spans:
                txt = strip_control_chars(str(sp.get("text", "")))
                if not txt:
                    continue
                if is_ocr_scan_pdf:
                    txt = clean_ocr_layer_text(txt)
                # Strip soft hyphens inside a line (keep trailing one for wrap joiner)
                if SOFT_HYPHEN in txt:
                    ends_shy = txt.endswith(SOFT_HYPHEN)
                    txt = txt.replace(SOFT_HYPHEN, "")
                    if ends_shy:
                        txt += SOFT_HYPHEN
                if not txt:
                    continue
                is_italic, is_bold = _span_style(sp)
                runs.append(TextRun(text=txt, italic=is_italic, bold=is_bold))
                non_space = len(txt.strip())
                if non_space > 0:
                    sz = float(sp.get("size", 11.0))
                    if sz > 0:
                        sizes.append((sz, non_space))
                    total_chars += non_space
                    if is_bold:
                        bold_chars += non_space
                    if is_italic:
                        italic_chars += non_space

            merged = _merge_adjacent_runs(runs)
            plain = _runs_plain_text(merged).replace(SOFT_HYPHEN, "")
            if not plain:
                continue

            bbox = line.get("bbox", [0.0, 0.0, 0.0, 0.0])
            x0, y0, x1, y1 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
            weighted_size = (
                sum(s * c for s, c in sizes) / sum(c for _, c in sizes)
                if sizes
                else 11.0
            )
            page_lines.append(
                PageLine(
                    y0=y0,
                    y1=y1,
                    x0=x0,
                    x1=x1,
                    size=weighted_size,
                    is_bold=(total_chars > 0 and (bold_chars / total_chars) >= 0.75),
                    is_italic=(total_chars > 0 and (italic_chars / total_chars) >= 0.75),
                    runs=merged,
                    text=plain,
                )
            )

    page_lines.sort(key=lambda ln: (round(ln.y0, 1), round(ln.x0, 1)))
    return page_lines


def _analyze_document_layout(doc: fitz.Document) -> DocumentProfile:
    """Scan document typography, margins, running headers/footers, watermarks, and scan layers."""
    total_pages = len(doc)
    size_weights: Counter[float] = Counter()
    line_heights: list[float] = []
    line_gaps: list[float] = []
    body_x0s: list[float] = []
    body_x1s: list[float] = []

    top_counts: Counter[str] = Counter()
    bottom_counts: Counter[str] = Counter()
    global_counts: Counter[str] = Counter()

    # Sample up to 6 pages for fast OCR scan backdrop detection (avoids decoding 260 JPX pages)
    scan_sample_indices = (
        {
            min(total_pages - 1, int(round(i * (total_pages - 1) / max(1, min(6, total_pages) - 1))))
            for i in range(min(6, total_pages))
        }
        if total_pages > 0
        else set()
    )
    scan_backdrop_pages = 0
    backdrop_widths: list[int] = []
    backdrop_heights: list[int] = []

    for page_idx in range(total_pages):
        page = doc[page_idx]
        page_h = max(1.0, float(page.rect.height))
        page_w = max(1.0, float(page.rect.width))
        page_area = page_w * page_h

        if page_idx in scan_sample_indices:
            for info in page.get_image_info(xrefs=True):
                rect = fitz.Rect(info["bbox"]) & page.rect
                cov = (rect.width * rect.height) / page_area
                if cov >= 0.72 or (rect.width / page_w >= 0.85 and rect.height / page_h >= 0.72):
                    scan_backdrop_pages += 1
                    w_px = int(info.get("width", 0))
                    h_px = int(info.get("height", 0))
                    if w_px > 0 and h_px > 0:
                        backdrop_widths.append(w_px)
                        backdrop_heights.append(h_px)
                    break

        raw = page.get_text("dict", flags=TEXT_DICT_NO_IMAGES)
        blocks = raw.get("blocks", []) if isinstance(raw, dict) else []
        seen_top: set[str] = set()
        seen_bottom: set[str] = set()
        seen_global: set[str] = set()
        page_body_ys: list[tuple[float, float]] = []

        for blk in blocks:
            if blk.get("type") != 0:
                continue
            for line in blk.get("lines", []):
                if not _is_horizontal_dir(line.get("dir")):
                    continue
                bbox = line.get("bbox", [0.0, 0.0, 0.0, 0.0])
                x0, y0, x1, y1 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
                parts: list[str] = []
                for sp in line.get("spans", []):
                    t = strip_control_chars(str(sp.get("text", "")))
                    if t.strip():
                        parts.append(t)
                        sz = round(float(sp.get("size", 11.0)), 1)
                        if sz > 0:
                            size_weights[sz] += len(t.strip())
                txt = "".join(parts).strip()
                if not txt:
                    continue

                lh = y1 - y0
                if 5.0 <= lh <= 40.0:
                    line_heights.append(lh)
                if len(txt) >= 30 and page_h * 0.12 <= y0 <= page_h * 0.88:
                    body_x0s.append(x0)
                    body_x1s.append(x1)
                    page_body_ys.append((y0, y1))

                key = _normalize_noise_key(txt)
                if key:
                    if y0 < page_h * 0.12:
                        seen_top.add(key)
                    if y1 > page_h * 0.88:
                        seen_bottom.add(key)
                    if len(key) <= 70:
                        seen_global.add(key)

        if len(page_body_ys) >= 2:
            page_body_ys.sort()
            for idx_y in range(1, len(page_body_ys)):
                gap = page_body_ys[idx_y][0] - page_body_ys[idx_y - 1][1]
                if 0.0 <= gap <= 30.0:
                    line_gaps.append(gap)

        for k in seen_top:
            top_counts[k] += 1
        for k in seen_bottom:
            bottom_counts[k] += 1
        for k in seen_global:
            global_counts[k] += 1

    # Weighted median body font size
    median_body_size = 11.0
    if size_weights:
        total_w = sum(size_weights.values())
        acc = 0
        for sz, w in sorted(size_weights.items()):
            acc += w
            if acc >= total_w / 2:
                median_body_size = sz
                break

    median_lh = (
        sorted(line_heights)[len(line_heights) // 2]
        if line_heights
        else max(12.0, median_body_size * 1.2)
    )
    median_gap = (
        sorted(line_gaps)[len(line_gaps) // 2]
        if line_gaps
        else max(2.0, median_lh * 0.25)
    )

    body_x0s.sort()
    body_x1s.sort()
    body_x0 = body_x0s[len(body_x0s) // 5] if body_x0s else 50.0
    body_x1 = body_x1s[int(len(body_x1s) * 0.90)] if body_x1s else 500.0

    margin_threshold = max(3, int(total_pages * 0.15)) if total_pages >= 5 else 999999
    global_threshold = max(4, int(total_pages * 0.22)) if total_pages >= 8 else 999999

    header_noise = frozenset(k for k, c in top_counts.items() if c >= margin_threshold)
    footer_noise = frozenset(k for k, c in bottom_counts.items() if c >= margin_threshold)
    global_watermark_noise = frozenset(
        k for k, c in global_counts.items() if c >= global_threshold
    )

    is_ocr_scan_pdf = bool(
        scan_sample_indices and (scan_backdrop_pages / len(scan_sample_indices)) >= 0.40
    )
    scan_backdrop_dims = (
        (
            sorted(backdrop_widths)[len(backdrop_widths) // 2],
            sorted(backdrop_heights)[len(backdrop_heights) // 2],
        )
        if is_ocr_scan_pdf and backdrop_widths and backdrop_heights
        else None
    )

    return DocumentProfile(
        median_body_size=median_body_size,
        median_line_height=median_lh,
        median_line_gap=median_gap,
        body_x0=body_x0,
        body_x1=body_x1,
        header_noise=header_noise,
        footer_noise=footer_noise,
        global_watermark_noise=global_watermark_noise,
        is_ocr_scan_pdf=is_ocr_scan_pdf,
        scan_backdrop_dims=scan_backdrop_dims,
    )


def _is_noise_line(
    line: PageLine,
    *,
    page_height: float,
    page_num: int,
    profile: DocumentProfile,
) -> bool:
    txt = line.text.strip()
    if not txt:
        return True

    key = _normalize_noise_key(txt)
    if key and key in profile.global_watermark_noise:
        return True

    in_top_band = line.y0 < page_height * 0.12
    in_bottom_band = line.y1 > page_height * 0.88

    if in_top_band and (not key or key in profile.header_noise or PAGE_NUM_RE.match(txt)):
        return True
    if in_bottom_band and (not key or key in profile.footer_noise or PAGE_NUM_RE.match(txt)):
        return True

    # Catch standalone page numbers slightly inside the margin band (within 18% of edge)
    if re.fullmatch(r"\d{1,4}", txt):
        num = int(txt)
        near_edge = line.y0 < page_height * 0.18 or line.y1 > page_height * 0.82
        if near_edge and abs(num - page_num) <= 40:
            return True

    return False


def _extract_inline_images(
    doc: fitz.Document,
    page: fitz.Page,
    *,
    page_alnum: int,
    profile: DocumentProfile,
    seen_xrefs: set[int],
    start_index: int,
    max_dim: int = 1400,
) -> tuple[list[tuple[float, ChapterImage]], int]:
    """Extract genuine inline illustrations sorted by vertical reading position.

    Skips full-page scan backdrops and MRC foreground/background layers on
    text-bearing pages so OCR'd scan PDFs stay lightweight and fast.
    """
    raw_imgs = page.get_images(full=True)
    if not raw_imgs:
        return [], start_index

    # Fast path for OCR'd scan PDFs (e.g. Internet Archive): skip full-page scan
    # images using PDF dictionary dimensions alone without triggering expensive
    # JPX/JBIG2 stream decoding on every page.
    if profile.is_ocr_scan_pdf and page_alnum >= 40:
        bd = profile.scan_backdrop_dims
        non_backdrop = []
        for entry in raw_imgs:
            xref = int(entry[0])
            w_px, h_px = int(entry[2]), int(entry[3])
            if xref in seen_xrefs or w_px < 64 or h_px < 64:
                continue
            if bd and w_px >= bd[0] * 0.70 and h_px >= bd[1] * 0.70:
                seen_xrefs.add(xref)
                continue
            non_backdrop.append(xref)
        if not non_backdrop:
            return [], start_index

    images: list[tuple[float, ChapterImage]] = []
    counter = start_index
    page_rect = page.rect
    page_w = max(1.0, float(page_rect.width))
    page_h = max(1.0, float(page_rect.height))
    page_area = page_w * page_h
    seen_bboxes: list[tuple[float, float, float, float]] = []

    for info in page.get_image_info(xrefs=True):
        xref = int(info.get("xref", 0))
        if xref <= 0 or xref in seen_xrefs:
            continue

        raw_w = int(info.get("width", 0))
        raw_h = int(info.get("height", 0))
        if raw_w < 64 or raw_h < 64:
            continue

        rect = fitz.Rect(info["bbox"]) & page_rect
        if rect.width < 24 or rect.height < 24:
            continue

        # Skip full-page scan backdrop / MRC mask images on text-bearing pages
        if page_alnum >= 40:
            cov = (rect.width * rect.height) / page_area
            if cov >= 0.72 or (rect.width / page_w >= 0.85 and rect.height / page_h >= 0.72):
                seen_xrefs.add(xref)
                continue

        # Deduplicate overlapping identical bboxes on the same page (MRC dual-layer)
        bbox_key = (round(rect.x0, 0), round(rect.y0, 0), round(rect.x1, 0), round(rect.y1, 0))
        if any(
            abs(b[0] - bbox_key[0]) <= 4
            and abs(b[1] - bbox_key[1]) <= 4
            and abs(b[2] - bbox_key[2]) <= 4
            and abs(b[3] - bbox_key[3]) <= 4
            for b in seen_bboxes
        ):
            seen_xrefs.add(xref)
            continue

        seen_xrefs.add(xref)
        try:
            pix = fitz.Pixmap(doc, xref)
            try:
                if pix.width < 64 or pix.height < 64:
                    continue
                if pix.n - pix.alpha > 3:
                    pix = fitz.Pixmap(fitz.csRGB, pix)
                elif pix.alpha:
                    pix = fitz.Pixmap(pix, 0)
                if max(pix.width, pix.height) > max_dim:
                    scale = max_dim / float(max(pix.width, pix.height))
                    pix = page.get_pixmap(
                        clip=rect,
                        matrix=fitz.Matrix(scale * (raw_w / max(1.0, rect.width)), scale * (raw_h / max(1.0, rect.height))),
                        alpha=False,
                    )
                jpg_bytes = pix.tobytes("jpeg", jpg_quality=78)
            finally:
                pix = None
        except Exception:  # noqa: BLE001
            continue

        seen_bboxes.append(bbox_key)
        counter += 1
        images.append(
            (
                float(rect.y0),
                ChapterImage(
                    filename=f"fig_{counter:04d}.jpg",
                    media_type="image/jpeg",
                    data=jpg_bytes,
                    alt=f"Figure {counter}",
                ),
            )
        )

    images.sort(key=lambda item: item[0])
    return images, counter


def _recover_vector_dropcap(
    page: fitz.Page,
    line: PageLine,
    *,
    profile: DocumentProfile,
    work_dir: Path,
    page_num: int,
) -> str | None:
    """Recover a single vector-outlined drop-cap letter sitting left of a chapter opening."""
    if not DROP_CAP_START_RE.match(line.text):
        return None
    if line.x0 < profile.body_x0 + 8.0:
        return None

    slot = fitz.Rect(
        max(0.0, profile.body_x0 - 6.0),
        max(0.0, line.y0 - 16.0),
        min(float(page.rect.width), line.x0 + 2.0),
        min(float(page.rect.height), line.y1 + profile.median_line_height * 1.6),
    )
    if slot.width < 6.0 or slot.height < 10.0:
        return None

    # Find only glyph-sized vector drawings inside the drop-cap slot (ignore full-page frames)
    glyph_rects: list[fitz.Rect] = []
    for d in page.get_drawings():
        r = d.get("rect")
        if r is None:
            continue
        dr = fitz.Rect(r)
        if dr.width > 65.0 or dr.height > 85.0:
            continue
        if (dr & slot).get_area() > 4.0:
            glyph_rects.append(dr)
    if not glyph_rects:
        return None

    union = fitz.Rect(glyph_rects[0])
    for dr in glyph_rects[1:]:
        union |= dr

    # Clip tightly around the glyph union (clamped left of the remaining word) and add pure white padding
    clip = fitz.Rect(
        max(0.0, union.x0 - 0.5),
        max(0.0, union.y0 - 0.5),
        min(line.x0 - 0.5, union.x1 + 0.5),
        min(float(page.rect.height), union.y1 + 0.5),
    )
    if clip.width < 5.0 or clip.height < 8.0:
        return None

    tmp_pgm = work_dir / f"dropcap_p{page_num}.pgm"
    try:
        pix = page.get_pixmap(clip=clip, dpi=300, colorspace=fitz.csGRAY, alpha=False)
        pad = 24
        padded_w = pix.width + pad * 2
        padded_h = pix.height + pad * 2
        samples = pix.samples
        stride = pix.width
        rows = [b"\xff" * padded_w] * pad
        for y in range(pix.height):
            rows.append(
                b"\xff" * pad + samples[y * stride : (y + 1) * stride] + b"\xff" * pad
            )
        rows.extend([b"\xff" * padded_w] * pad)
        tmp_pgm.write_bytes(
            f"P5\n{padded_w} {padded_h}\n255\n".encode("ascii") + b"".join(rows)
        )
        res = run_with_timeout(
            [
                "tesseract",
                str(tmp_pgm),
                "stdout",
                "--oem",
                "1",
                "--psm",
                "10",
                "-c",
                "tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZ",
            ],
            timeout_sec=5.0,
            env={"OMP_THREAD_LIMIT": "1"},
        )
        if res.returncode != 0:
            return None
        cand = re.sub(r"[^A-Z]", "", res.stdout.strip())
        if len(cand) == 1:
            return cand
        return None
    except Exception:  # noqa: BLE001
        return None
    finally:
        tmp_pgm.unlink(missing_ok=True)


def _is_heading_line(
    line: PageLine,
    *,
    prev_y1: float | None,
    profile: DocumentProfile,
) -> bool:
    txt = line.text.strip()
    if not txt or len(txt) > 100:
        return False
    if txt[-1] in ".,;":
        return False
    if SCENE_BREAK_RE.match(txt):
        return False

    size_threshold = max(profile.median_body_size * 1.22, profile.median_body_size + 2.0)
    if line.size >= size_threshold:
        return True

    gap = (line.y0 - prev_y1) if prev_y1 is not None else 999.0
    has_heading_gap = gap >= profile.median_line_height * 0.75

    # Bold standalone heading at body size (e.g. Polish/European editions like Murakami)
    if (
        line.is_bold
        and len(txt) <= 95
        and has_heading_gap
        and txt[0] not in DIALOGUE_OPEN_CHARS
        and not txt[0].islower()
    ):
        return True

    # Explicit chapter keyword or standalone Roman numeral with clear vertical gap
    if has_heading_gap and len(txt) <= 70:
        if CHAPTER_KEYWORD_RE.match(txt) or ROMAN_HEADING_RE.match(txt):
            return True

    return False


def _starts_new_paragraph(
    prev: _ParagraphBuilder,
    line: PageLine,
    *,
    profile: DocumentProfile,
) -> bool:
    gap = line.y0 - prev.last_y1
    gap_threshold = max(profile.median_line_gap * 1.45, profile.median_line_gap + 4.0)
    if gap > gap_threshold:
        return True

    indent_threshold = profile.body_x0 + max(8.0, profile.median_body_size * 0.65)
    if line.x0 >= indent_threshold:
        return True

    prev_text = _runs_plain_text(prev.runs)
    right_short_margin = profile.body_x1 - max(
        38.0, (profile.body_x1 - profile.body_x0) * 0.16
    )
    if (
        prev.last_x1 < right_short_margin
        and prev_text
        and prev_text[-1] in SENTENCE_END_CHARS
    ):
        return True

    # Dialogue turn boundary
    if (
        line.text
        and line.text[0] in DIALOGUE_OPEN_CHARS
        and prev_text
        and prev_text[-1] in SENTENCE_END_CHARS
    ):
        return True

    return False


def _split_giant_chapter(
    chapter: ChapterContent,
    *,
    chunk_chars: int = 25_000,
) -> list[ChapterContent]:
    """Split an unsplit single-chapter book into readable parts while keeping inline images."""
    if not chapter.blocks:
        combined = "\n\n".join(chapter.paragraphs)
        if has_meaningful_text(combined, min_alnum=10):
            return split_into_chapters(combined, chunk_chars=chunk_chars)
        return [chapter]

    img_by_name = {img.filename: img for img in chapter.images}
    parts: list[ChapterContent] = []
    cur_blocks: list[ChapterBlock] = []
    cur_paras: list[str] = []
    cur_imgs: list[ChapterImage] = []
    cur_len = 0

    def flush() -> None:
        nonlocal cur_blocks, cur_paras, cur_imgs, cur_len
        if cur_blocks or cur_imgs:
            title = chapter.title if not parts and chapter.title else f"Part {len(parts) + 1}"
            parts.append(
                ChapterContent(
                    title=title if len(parts) == 0 else f"Part {len(parts) + 1}",
                    blocks=cur_blocks,
                    paragraphs=cur_paras,
                    images=cur_imgs,
                )
            )
        cur_blocks = []
        cur_paras = []
        cur_imgs = []
        cur_len = 0

    for blk in chapter.blocks:
        blk_len = len(blk.text)
        if cur_blocks and cur_len + blk_len > chunk_chars and blk.kind != "img":
            flush()
        cur_blocks.append(blk)
        if blk.kind in {"p", "h2"} and blk.text:
            cur_paras.append(blk.text)
            cur_len += blk_len
        elif blk.kind == "img" and blk.image_filename and blk.image_filename in img_by_name:
            cur_imgs.append(img_by_name[blk.image_filename])

    flush()
    return parts or [chapter]


def _extract_chapters_pymupdf(ctx: PipelineContext) -> list[ChapterContent]:
    doc = fitz.open(str(ctx.pdf_path))
    try:
        total_pages = len(doc)
        profile = _analyze_document_layout(doc)

        toc = doc.get_toc(simple=True) or []
        toc_by_page: dict[int, str] = {}
        l1_entries = [e for e in toc if len(e) >= 3 and int(e[0]) == 1]
        l2_entries = [e for e in toc if len(e) >= 3 and int(e[0]) == 2]
        # Use level 2 as well if level 1 is only 1-2 coarse wrapper parts
        chosen_toc = l1_entries + l2_entries if 0 < len(l1_entries) <= 2 and len(l2_entries) >= 3 else l1_entries
        for entry in chosen_toc:
            title = strip_control_chars(str(entry[1])).strip()
            page_num = int(entry[2])
            if title and 1 <= page_num <= total_pages and page_num not in toc_by_page:
                toc_by_page[page_num] = title

        chapters: list[ChapterContent] = []
        current: ChapterContent | None = None
        seen_xrefs: set[int] = set()
        img_counter = 0

        # Track last emitted body paragraph in current chapter for cross-page merging
        last_para_runs: list[TextRun] | None = None
        expecting_chapter_opening = False

        def flush_open_para(pb: _ParagraphBuilder | None) -> None:
            nonlocal current, last_para_runs, expecting_chapter_opening
            if pb is None:
                return
            plain = _runs_plain_text(pb.runs).replace(SOFT_HYPHEN, "")
            if not plain:
                return
            if current is None:
                current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
            rendered_html = render_runs_html(pb.runs)
            current.blocks.append(
                ChapterBlock(kind="p", text=plain, html_content=rendered_html)
            )
            current.paragraphs.append(plain)
            last_para_runs = list(pb.runs)
            expecting_chapter_opening = False

        for page_idx in range(total_pages):
            ctx.check_canceled()

            page_num = page_idx + 1
            page = doc[page_idx]
            page_h = max(1.0, float(page.rect.height))

            raw_lines = _extract_raw_page_lines(
                page, is_ocr_scan_pdf=profile.is_ocr_scan_pdf
            )
            filtered_lines = [
                ln
                for ln in raw_lines
                if not _is_noise_line(
                    ln, page_height=page_h, page_num=page_num, profile=profile
                )
            ]
            page_alnum = sum(
                sum(1 for c in ln.text if c.isalnum()) for ln in filtered_lines
            )
            page_images, img_counter = _extract_inline_images(
                doc,
                page,
                page_alnum=page_alnum,
                profile=profile,
                seen_xrefs=seen_xrefs,
                start_index=img_counter,
            )

            if page_num in toc_by_page:
                if current is not None and (current.blocks or current.images):
                    chapters.append(current)
                current = ChapterContent(title=toc_by_page[page_num])
                last_para_runs = None
                expecting_chapter_opening = True

            # Merge text lines and inline images in vertical reading order
            events: list[tuple[float, int, PageLine | ChapterImage]] = []
            for ln in filtered_lines:
                events.append((ln.y0, 0, ln))
            for img_y, img_obj in page_images:
                events.append((img_y, 1, img_obj))
            events.sort(key=lambda ev: (round(ev[0], 1), ev[1]))

            open_para: _ParagraphBuilder | None = None
            prev_y1: float | None = None
            is_first_body_line_on_page = True

            for _, ev_kind, payload in events:
                if ev_kind == 1:
                    img_obj = payload  # type: ignore[assignment]
                    flush_open_para(open_para)
                    open_para = None
                    last_para_runs = None
                    if current is None:
                        current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
                    current.images.append(img_obj)
                    current.blocks.append(
                        ChapterBlock(
                            kind="img",
                            image_filename=img_obj.filename,
                            image_alt=img_obj.alt,
                        )
                    )
                    continue

                ln = payload  # type: ignore[assignment]
                if SCENE_BREAK_RE.match(ln.text):
                    flush_open_para(open_para)
                    open_para = None
                    last_para_runs = None
                    if current is None:
                        current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
                    current.blocks.append(ChapterBlock(kind="hr"))
                    prev_y1 = ln.y1
                    is_first_body_line_on_page = False
                    continue

                heading = _is_heading_line(ln, prev_y1=prev_y1, profile=profile)
                if heading:
                    flush_open_para(open_para)
                    open_para = None
                    last_para_runs = None
                    if not toc_by_page:
                        if current is not None and (current.blocks or current.images):
                            chapters.append(current)
                        current = ChapterContent(title=ln.text)
                        expecting_chapter_opening = True
                    else:
                        if current is None:
                            current = ChapterContent(title=f"Chapter {len(chapters) + 1}")
                        if (
                            current.title
                            and ln.text.strip().lower() == current.title.strip().lower()
                            and not current.blocks
                        ):
                            expecting_chapter_opening = True
                        else:
                            current.blocks.append(ChapterBlock(kind="h2", text=ln.text))
                            current.paragraphs.append(ln.text)
                            expecting_chapter_opening = True
                    prev_y1 = ln.y1
                    is_first_body_line_on_page = False
                    continue

                # Recover vector-outlined drop-cap on chapter opening line (e.g. "UKUL" -> "PUKUL")
                if expecting_chapter_opening and open_para is None:
                    drop_letter = _recover_vector_dropcap(
                        page,
                        ln,
                        profile=profile,
                        work_dir=ctx.work_dir,
                        page_num=page_num,
                    )
                    if drop_letter and ln.runs:
                        first_r = ln.runs[0]
                        ln.runs[0] = TextRun(
                            text=drop_letter + first_r.text,
                            italic=first_r.italic,
                            bold=first_r.bold,
                        )
                        ln.text = drop_letter + ln.text
                    expecting_chapter_opening = False

                # Cross-page paragraph continuation merge
                if (
                    is_first_body_line_on_page
                    and open_para is None
                    and last_para_runs is not None
                    and current is not None
                    and current.blocks
                    and current.blocks[-1].kind == "p"
                ):
                    prev_plain = _runs_plain_text(last_para_runs).replace(SOFT_HYPHEN, "")
                    indent_threshold = profile.body_x0 + max(8.0, profile.median_body_size * 0.65)
                    if (
                        prev_plain
                        and prev_plain[-1] not in SENTENCE_END_CHARS
                        and ln.x0 < indent_threshold
                        and ln.text
                        and ln.text[0] not in DIALOGUE_OPEN_CHARS
                    ):
                        combined_runs = join_wrapped_runs(last_para_runs, ln.runs)
                        # Pop last emitted paragraph back into open_para so remaining lines merge too
                        current.blocks.pop()
                        if current.paragraphs:
                            current.paragraphs.pop()
                        open_para = _ParagraphBuilder(
                            runs=combined_runs,
                            first_x0=ln.x0,
                            last_x0=ln.x0,
                            last_x1=ln.x1,
                            last_y1=ln.y1,
                            page_num=page_num,
                        )
                        last_para_runs = None
                        prev_y1 = ln.y1
                        is_first_body_line_on_page = False
                        continue

                is_first_body_line_on_page = False

                if open_para is None:
                    open_para = _ParagraphBuilder(
                        runs=list(ln.runs),
                        first_x0=ln.x0,
                        last_x0=ln.x0,
                        last_x1=ln.x1,
                        last_y1=ln.y1,
                        page_num=page_num,
                    )
                elif _starts_new_paragraph(open_para, ln, profile=profile):
                    flush_open_para(open_para)
                    open_para = _ParagraphBuilder(
                        runs=list(ln.runs),
                        first_x0=ln.x0,
                        last_x0=ln.x0,
                        last_x1=ln.x1,
                        last_y1=ln.y1,
                        page_num=page_num,
                    )
                else:
                    open_para.runs = join_wrapped_runs(open_para.runs, ln.runs)
                    open_para.last_x0 = ln.x0
                    open_para.last_x1 = ln.x1
                    open_para.last_y1 = ln.y1

                prev_y1 = ln.y1

            flush_open_para(open_para)
            ctx.report_progress(page_num, total_pages)

        if current is not None and (current.blocks or current.images):
            chapters.append(current)

        # Fallback splitter if entire book landed in 1 huge chapter (works even with inline images)
        if len(chapters) == 1 and not toc_by_page:
            total_chars = sum(len(b.text) for b in chapters[0].blocks) if chapters[0].blocks else sum(len(p) for p in chapters[0].paragraphs)
            if total_chars > 30_000:
                return _split_giant_chapter(chapters[0], chunk_chars=25_000)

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


def run_text_pipeline(ctx: PipelineContext) -> Path:
    chapters: list[ChapterContent] = []
    try:
        chapters = _extract_chapters_pymupdf(ctx)
    except JobCanceledError:
        raise
    except Exception as exc:  # noqa: BLE001
        log_job(
            logger,
            logging.WARNING,
            "PyMuPDF extraction failed; falling back to pdftotext",
            job_id=ctx.job.id,
            error=str(exc),
        )

    ctx.check_canceled()
    has_any_text = any(
        has_meaningful_text(" ".join(ch.paragraphs), min_alnum=10) or ch.images
        for ch in chapters
    )
    if not has_any_text:
        chapters = _extract_chapters_pdftotext_fallback(
            ctx.pdf_path, timeout_sec=min(float(ctx.settings.job_timeout_sec), 300.0)
        )

    ctx.enter_building()
    cover_jpeg = safe_render_cover_jpeg(ctx.pdf_path, job_id=ctx.job.id, logger=logger)
    meta = build_epub_metadata(ctx.job, ctx.classification)
    return build_reflowable_epub(chapters, meta, ctx.output_epub, cover_jpeg=cover_jpeg)
