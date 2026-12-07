from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from app.models import DetectedType
from app.subprocess_util import run_with_timeout


class EncryptedPdfError(ValueError):
    pass


class TooManyPagesError(ValueError):
    pass


class InvalidPdfStructureError(ValueError):
    pass


@dataclass(frozen=True)
class PdfInfoResult:
    pages: int
    encrypted: bool
    title: str | None = None
    author: str | None = None
    producer: str | None = None


@dataclass(frozen=True)
class ClassificationResult:
    detected_type: DetectedType
    pages: int
    has_fonts: int
    probe_score: float
    title: str | None = None
    author: str | None = None
    producer: str | None = None
    prefer_image_layout: bool = False


def score_classification(font_count: int, alnum_per_page: float) -> DetectedType:
    if font_count > 0 and alnum_per_page >= 200.0:
        return DetectedType.TEXT
    if alnum_per_page < 40.0:
        return DetectedType.SCANNED
    return DetectedType.MIXED


def probe_pdf_info(pdf_path: Path, *, timeout_sec: float = 30.0) -> PdfInfoResult:
    res = run_with_timeout(["pdfinfo", str(pdf_path)], timeout_sec=timeout_sec)
    stderr_lower = res.stderr.lower()
    if res.returncode != 0:
        if "incorrect password" in stderr_lower or "encrypted" in stderr_lower:
            raise EncryptedPdfError("PDF is encrypted and cannot be converted.")
        raise InvalidPdfStructureError(
            f"pdfinfo failed on {pdf_path.name}: {res.stderr.strip() or 'unknown error'}"
        )

    pages = 0
    encrypted = False
    title: str | None = None
    author: str | None = None
    producer: str | None = None

    for line in res.stdout.splitlines():
        if ":" not in line:
            continue
        key, raw_val = line.split(":", 1)
        key = key.strip().lower()
        val = raw_val.strip()
        if key == "pages":
            try:
                pages = int(val)
            except ValueError:
                pages = 0
        elif key == "encrypted":
            encrypted = val.lower().startswith("yes")
        elif key == "title" and val:
            title = val
        elif key == "author" and val:
            author = val
        elif key == "producer" and val:
            producer = val

    if encrypted:
        raise EncryptedPdfError("PDF is encrypted and cannot be converted.")
    if pages <= 0:
        raise InvalidPdfStructureError("PDF has zero readable pages.")

    return PdfInfoResult(
        pages=pages,
        encrypted=encrypted,
        title=title,
        author=author,
        producer=producer,
    )


def count_embedded_fonts(
    pdf_path: Path,
    *,
    last_page: int,
    timeout_sec: float = 30.0,
) -> int:
    res = run_with_timeout(
        ["pdffonts", "-f", "1", "-l", str(max(1, last_page)), str(pdf_path)],
        timeout_sec=timeout_sec,
    )
    if res.returncode != 0:
        return 0
    lines = [ln for ln in res.stdout.splitlines() if ln.strip()]
    # First 2 lines are table header and dashed separator
    if len(lines) <= 2:
        return 0
    return len(lines) - 2


def count_alnum_chars(text: str) -> int:
    return len(re.findall(r"[A-Za-z0-9]", text))


CORRUPT_TOKEN_RE = re.compile(
    r"[A-Za-z0-9][;,<>*&^%$#@~`\\|=+_/][A-Za-z0-9]"
    r"|[;,<>*&^%$#@~`\\|=+_][A-Za-z]{2,}"
    r"|[A-Za-z]+\d+[A-Za-z]+"
)
WEIRD_GARBLE_CHARS = frozenset(";,<>*&^%$#@~`\\|=+")
EDGE_PUNCT_CHARS = "\"'([]{}<>“”‘’«»-–—.,?!:;)"
INTERNAL_WORD_JOIN_CHARS = frozenset("'’-–—")


def _is_clean_prose_token(token: str) -> bool:
    core = token.strip(EDGE_PUNCT_CHARS)
    if not core:
        return False
    if core.isdigit():
        return True
    has_letter = False
    for ch in core:
        if ch.isalpha():
            has_letter = True
        elif ch not in INTERNAL_WORD_JOIN_CHARS:
            return False
    return has_letter


def is_garbled_text(text: str) -> bool:
    """Detect broken-ToUnicode / custom-cipher PDF text layers containing symbol gibberish."""
    tokens = [t for t in re.split(r"\s+", text.strip()) if t]
    if len(tokens) < 8:
        return False

    non_space = re.sub(r"\s+", "", text)
    if not non_space:
        return False

    clean_count = sum(1 for t in tokens if _is_clean_prose_token(t))
    corrupt_count = sum(1 for t in tokens if CORRUPT_TOKEN_RE.search(t))
    weird_count = sum(1 for ch in non_space if ch in WEIRD_GARBLE_CHARS)

    clean_ratio = clean_count / len(tokens)
    corrupt_ratio = corrupt_count / len(tokens)
    weird_ratio = weird_count / len(non_space)

    if corrupt_ratio >= 0.22 or weird_ratio >= 0.14:
        return True
    if len(tokens) >= 15 and clean_ratio < 0.45 and weird_ratio >= 0.05:
        return True

    alpha_chars = [ch for ch in non_space if ch.isalpha()]
    ascii_alpha = [ch.lower() for ch in alpha_chars if "a" <= ch.lower() <= "z"]
    if len(ascii_alpha) >= 40 and (len(ascii_alpha) / max(1, len(alpha_chars))) >= 0.60:
        vowel_ratio = sum(1 for ch in ascii_alpha if ch in "aeiouy") / len(ascii_alpha)
        if vowel_ratio < 0.16 and clean_ratio < 0.50:
            return True

    return False


def _detect_illustrated_book(
    pdf_path: Path,
    *,
    pages: int,
    detected: DetectedType,
) -> bool:
    """Return True when a non-TEXT PDF is a sparse-text color picture book or comic.

    Runs only for SCANNED/MIXED PDFs up to 120 pages so normal text novels and
    grayscale scanned books stay on the reflowable path.
    """
    if detected == DetectedType.TEXT or pages <= 0 or pages > 120:
        return False

    try:
        doc = pymupdf.open(str(pdf_path))
    except Exception:  # noqa: BLE001
        return False

    try:
        n = len(doc)
        if n == 0:
            return False
        # Sample up to 6 evenly spaced pages for fast bbox image coverage
        sample_indices = sorted(
            {min(n - 1, int(round(i * (n - 1) / max(1, min(6, n) - 1)))) for i in range(min(6, n))}
        )
        full_img_pages = 0
        for idx in sample_indices:
            page = doc[idx]
            page_area = max(1.0, page.rect.width * page.rect.height)
            max_cov = 0.0
            for info in page.get_image_info(xrefs=True):
                rect = pymupdf.Rect(info["bbox"]) & page.rect
                max_cov = max(max_cov, (rect.width * rect.height) / page_area)
            if max_cov >= 0.60:
                full_img_pages += 1

        if (full_img_pages / len(sample_indices)) < 0.70:
            return False

        # Sample up to 3 interior pages at tiny 12 DPI to distinguish color picture
        # books from B&W/grayscale scanned text novels.
        if n <= 3:
            color_indices = list(range(n))
        else:
            color_indices = sorted(
                {max(0, min(n - 1, int(n * frac))) for frac in (0.25, 0.5, 0.75)}
            )

        color_ratios: list[float] = []
        for idx in color_indices:
            pix = doc[idx].get_pixmap(dpi=12, alpha=False)
            samples = pix.samples
            if not samples:
                continue
            rs, gs, bs = samples[0::3], samples[1::3], samples[2::3]
            colorful = sum(
                1 for r_, g_, b_ in zip(rs, gs, bs) if max(r_, g_, b_) - min(r_, g_, b_) > 25
            )
            color_ratios.append(colorful / max(1, len(rs)))

        if not color_ratios:
            return False
        color_ratios.sort()
        median_color = color_ratios[len(color_ratios) // 2]

        if detected == DetectedType.MIXED:
            return median_color >= 0.08
        # SCANNED (no text layer): require stronger color density and <= 80 pages
        return pages <= 80 and median_color >= 0.12
    except Exception:  # noqa: BLE001
        return False
    finally:
        doc.close()


def classify_pdf(
    pdf_path: Path,
    *,
    max_pages: int = 2000,
    timeout_sec: float = 30.0,
) -> ClassificationResult:
    info = probe_pdf_info(pdf_path, timeout_sec=timeout_sec)
    if info.pages > max_pages:
        raise TooManyPagesError(
            f"PDF has {info.pages} pages, exceeding MAX_PAGES ({max_pages})."
        )

    font_probe_pages = min(5, info.pages)
    text_probe_pages = min(10, info.pages)

    font_count = count_embedded_fonts(
        pdf_path, last_page=font_probe_pages, timeout_sec=timeout_sec
    )

    text_res = run_with_timeout(
        ["pdftotext", "-f", "1", "-l", str(text_probe_pages), str(pdf_path), "-"],
        timeout_sec=timeout_sec,
    )
    probe_text = text_res.stdout if text_res.returncode == 0 else ""
    if probe_text and is_garbled_text(probe_text):
        score = 0.0
        detected = DetectedType.SCANNED
    else:
        score = count_alnum_chars(probe_text) / float(max(1, text_probe_pages))
        detected = score_classification(font_count, score)
    prefer_image_layout = _detect_illustrated_book(
        pdf_path, pages=info.pages, detected=detected
    )

    return ClassificationResult(
        detected_type=detected,
        pages=info.pages,
        has_fonts=font_count,
        probe_score=round(score, 2),
        title=info.title,
        author=info.author,
        producer=info.producer,
        prefer_image_layout=prefer_image_layout,
    )
