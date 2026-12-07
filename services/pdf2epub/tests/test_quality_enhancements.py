from __future__ import annotations

import re
import zipfile
from pathlib import Path

import pymupdf

from app.classifier import classify_pdf
from app.config import Settings
from app.db import init_db
from app.epub_builder import validate_epub_with_epubcheck
from app.models import DetectedType, JobMode, JobRecord, JobState
from app.pipelines.common import PipelineContext
from app.pipelines.ocr_pdf import _parse_tesseract_tsv
from app.pipelines.text_pdf import (
    TextRun,
    clean_ocr_layer_text,
    join_wrapped_runs,
    render_runs_html,
    run_text_pipeline,
)
from app.worker import _resolve_effective_mode


def _make_job(pdf_path: Path, *, title: str = "Quality Test") -> JobRecord:
    return JobRecord(
        id="job-quality-test",
        state=JobState.PROCESSING,
        mode=JobMode.TEXT,
        detected_type=DetectedType.TEXT,
        lang="eng",
        title=title,
        filename=pdf_path.name,
        size_bytes=pdf_path.stat().st_size,
        created_at="2026-12-07T00:00:00Z",
        updated_at="2026-12-07T00:00:00Z",
    )


def test_join_wrapped_runs_dehyphenates_and_preserves_reduplication() -> None:
    # Soft hyphen always drops hyphen and joins without space
    soft = join_wrapped_runs([TextRun("seruan ter\u00ad")], [TextRun("tahan di aula.")])
    assert "".join(r.text for r in soft) == "seruan tertahan di aula."

    # Standard English hard hyphen wrap joins seamlessly
    eng = join_wrapped_runs([TextRun("came shoul-")], [TextRun("dering through")])
    assert "".join(r.text for r in eng) == "came shouldering through"

    # Indonesian reduplication preserves hyphen with no space
    indo = join_wrapped_runs([TextRun("dari sekolah-")], [TextRun("sekolah lain")])
    assert "".join(r.text for r in indo) == "dari sekolah-sekolah lain"

    # Styled inline HTML preserves em/strong and escapes entities cleanly
    html_out = render_runs_html(
        [TextRun("He whispered "), TextRun("quietly & calmly", italic=True), TextRun(" now.")]
    )
    assert html_out == "He whispered <em>quietly &amp; calmly</em> now."


def test_clean_ocr_layer_text_fixes_isolated_pipe_pronoun() -> None:
    assert clean_ocr_layer_text("If | could just let her out") == "If I could just let her out"
    assert clean_ocr_layer_text("‘| meant please!’") == "‘I meant please!’"


def test_parse_tesseract_tsv_groups_paragraphs_and_computes_confidence() -> None:
    tsv = "\n".join(
        [
            "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
            "5\t1\t1\t1\t1\t1\t10\t10\t50\t20\t92\tHello",
            "5\t1\t1\t1\t1\t2\t65\t10\t50\t20\t88\tworld-",
            "5\t1\t1\t1\t2\t1\t10\t35\t50\t20\t90\twide",
            "5\t1\t2\t1\t1\t1\t10\t80\t50\t20\t86\tSecond",
            "5\t1\t2\t1\t1\t2\t65\t80\t50\t20\t94\tparagraph.",
        ]
    )
    text, conf = _parse_tesseract_tsv(tsv)
    assert text == "Hello worldwide\n\nSecond paragraph."
    assert conf == 90.0


def test_text_pipeline_strips_watermarks_headers_scan_backdrops_and_merges_paragraphs(
    tmp_path: Path,
) -> None:
    pdf_path = tmp_path / "novel_with_noise.pdf"
    doc = pymupdf.open()

    # Create a full-page scan backdrop image (like Internet Archive MRC layer)
    backdrop_pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 600, 900), False)
    backdrop_pix.clear_with(245)
    backdrop_bytes = backdrop_pix.tobytes("jpeg", jpg_quality=70)

    for pg in range(1, 7):
        page = doc.new_page(width=400, height=600)
        # Full-page scan backdrop covering 100% of page
        page.insert_image(page.rect, stream=backdrop_bytes)
        # Running header & bare page number in margins
        page.insert_text((36, 30), f"{pg}  THE LIGHTHOUSE", fontsize=9, fontname="helv")
        page.insert_text((195, 575), str(pg), fontsize=9, fontname="helv")
        # Repeated watermark inside page body
        page.insert_text(
            (100, 300),
            "watermarked-site.blogspot.com",
            fontsize=18,
            fontname="helv",
            rotate=90,
        )
        # Bold body-size chapter heading on pages 1 and 4
        y = 80
        if pg in (1, 4):
            page.insert_text((50, y), f"Chapter {1 if pg == 1 else 2} - Dawn", fontsize=12, fontname="hebo")
            y += 28
        # Wrapped body lines with 1.5x leading and italic span
        page.insert_text((82, y), "This is an indented paragraph that wraps smoothly", fontsize=12, fontname="helv")
        page.insert_text((50, y + 20), "across multiple lines with a soft\u00ad", fontsize=12, fontname="helv")
        page.insert_text((50, y + 40), "hyphen and ", fontsize=12, fontname="helv")
        page.insert_text((112, y + 40), "italic emphasis", fontsize=12, fontname="heit")
        page.insert_text((195, y + 40), " preserved.", fontsize=12, fontname="helv")
    doc.save(str(pdf_path))
    doc.close()

    settings = Settings(data_dir=tmp_path / "data")
    init_db(settings.db_path)
    cls = classify_pdf(pdf_path, max_pages=2000)
    epub_out = tmp_path / "out.epub"
    work_dir = tmp_path / "work"
    work_dir.mkdir()

    ctx = PipelineContext(
        pdf_path=pdf_path,
        output_epub=epub_out,
        work_dir=work_dir,
        job=_make_job(pdf_path, title="The Lighthouse"),
        classification=cls,
        settings=settings,
        on_progress=lambda c, t: None,
        on_building=lambda: None,
        check_cancel=lambda: None,
    )
    run_text_pipeline(ctx)

    with zipfile.ZipFile(epub_out) as zf:
        xhtmls = sorted(n for n in zf.namelist() if n.endswith(".xhtml") and "nav" not in n)
        imgs = [n for n in zf.namelist() if n.endswith(".jpg")]
        all_html = "\n".join(zf.read(n).decode("utf-8") for n in xhtmls)

    # Full-page scan backdrops stripped (only cover.jpg remains)
    assert imgs == ["EPUB/images/cover.jpg"]
    # Bold headings split into 2 chapters
    assert len(xhtmls) == 2
    # Watermarks and running headers removed
    assert "watermarked-site.blogspot.com" not in all_html
    assert "THE LIGHTHOUSE" not in all_html
    # Soft hyphen joined cleanly and italic tag preserved
    assert "softhyphen" in all_html
    assert "\u00ad" not in all_html
    assert "<em>italic emphasis</em>" in all_html
    # Zero EPUBCheck errors
    assert validate_epub_with_epubcheck(epub_out) == []


def test_classifier_auto_routes_color_picture_book_to_image_layout(tmp_path: Path) -> None:
    pdf_path = tmp_path / "picture_book.pdf"
    doc = pymupdf.open()

    # Full-bleed colorful illustration image
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 300, 400), False)
    pix.set_rect(pymupdf.IRect(0, 0, 300, 200), (20, 140, 230))
    pix.set_rect(pymupdf.IRect(0, 200, 300, 400), (235, 180, 40))
    img_bytes = pix.tobytes("jpeg", jpg_quality=80)

    for i in range(6):
        page = doc.new_page(width=300, height=400)
        page.insert_image(page.rect, stream=img_bytes)
        page.insert_text(
            (20, 355),
            f"A bright blue turtle swam across the sunny reef on page {i + 1}.",
            fontsize=10,
            fontname="helv",
        )
        page.insert_text(
            (20, 372),
            "Little silver fish darted playfully around the glowing coral.",
            fontsize=10,
            fontname="helv",
        )
    doc.save(str(pdf_path))
    doc.close()

    cls = classify_pdf(pdf_path, max_pages=2000)
    assert cls.detected_type == DetectedType.MIXED
    assert cls.prefer_image_layout is True
    assert (
        _resolve_effective_mode(
            JobMode.AUTO, cls.detected_type, prefer_image_layout=cls.prefer_image_layout
        )
        == JobMode.IMAGE
    )
