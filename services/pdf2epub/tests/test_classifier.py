from __future__ import annotations

from pathlib import Path

import pytest

from app.classifier import (
    EncryptedPdfError,
    TooManyPagesError,
    classify_pdf,
    score_classification,
)
from app.models import DetectedType
from tests.fixtures import (
    create_encrypted_pdf,
    create_mixed_pdf,
    create_scanned_pdf,
    create_text_pdf,
)


def test_score_classification_boundaries() -> None:
    assert score_classification(font_count=1, alnum_per_page=200.0) == DetectedType.TEXT
    assert score_classification(font_count=0, alnum_per_page=500.0) == DetectedType.MIXED
    assert score_classification(font_count=2, alnum_per_page=199.9) == DetectedType.MIXED
    assert score_classification(font_count=2, alnum_per_page=40.0) == DetectedType.MIXED
    assert score_classification(font_count=2, alnum_per_page=39.9) == DetectedType.SCANNED
    assert score_classification(font_count=0, alnum_per_page=0.0) == DetectedType.SCANNED


def test_classify_text_pdf(tmp_path: Path) -> None:
    pdf = create_text_pdf(tmp_path / "text.pdf", num_chapters=3)
    res = classify_pdf(pdf, max_pages=2000)
    assert res.detected_type == DetectedType.TEXT
    assert res.pages == 3
    assert res.has_fonts > 0
    assert res.probe_score >= 200.0
    assert res.title == "Sample Digital Book"


def test_classify_scanned_pdf(tmp_path: Path) -> None:
    pdf = create_scanned_pdf(tmp_path / "scanned.pdf")
    res = classify_pdf(pdf, max_pages=2000)
    assert res.detected_type == DetectedType.SCANNED
    assert res.pages == 3
    assert res.probe_score < 40.0


def test_classify_mixed_pdf(tmp_path: Path) -> None:
    pdf = create_mixed_pdf(tmp_path / "mixed.pdf")
    res = classify_pdf(pdf, max_pages=2000)
    assert res.detected_type == DetectedType.MIXED
    assert res.pages == 2


def test_classify_rejects_encrypted_and_too_many_pages(tmp_path: Path) -> None:
    enc = create_encrypted_pdf(tmp_path / "enc.pdf")
    with pytest.raises(EncryptedPdfError):
        classify_pdf(enc, max_pages=2000)

    pdf = create_text_pdf(tmp_path / "three.pdf", num_chapters=3)
    with pytest.raises(TooManyPagesError):
        classify_pdf(pdf, max_pages=2)
