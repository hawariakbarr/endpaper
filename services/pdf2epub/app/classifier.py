from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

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
    score = count_alnum_chars(probe_text) / float(max(1, text_probe_pages))
    detected = score_classification(font_count, score)

    return ClassificationResult(
        detected_type=detected,
        pages=info.pages,
        has_fonts=font_count,
        probe_score=round(score, 2),
        title=info.title,
        author=info.author,
        producer=info.producer,
    )
