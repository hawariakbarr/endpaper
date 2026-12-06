from __future__ import annotations

import zipfile
from pathlib import Path

from app.epub_builder import (
    ChapterContent,
    EpubMetadata,
    build_reflowable_epub,
    render_cover_jpeg,
    sanitize_text,
    split_into_chapters,
    validate_epub_with_epubcheck,
)
from tests.fixtures import create_text_pdf


def test_sanitize_text_strips_control_chars_and_escapes_html() -> None:
    raw = "Hello \x00\x07 <script>alert(1)</script> & world"
    cleaned = sanitize_text(raw)
    assert "\x00" not in cleaned
    assert "\x07" not in cleaned
    assert "<script>" not in cleaned
    assert "&lt;script&gt;" in cleaned
    assert "&amp; world" in cleaned


def test_split_into_chapters_on_headings() -> None:
    text = (
        "CHAPTER ONE\n\n"
        "First chapter body paragraph with readable prose.\n\n"
        "2.1 The Next Part\n\n"
        "Second chapter body paragraph.\n\n"
        "Not a heading because it ends with a period.\n\n"
        "Still inside second chapter.\n\n"
        "EPILOGUE\n\n"
        "Closing paragraph."
    )
    chapters = split_into_chapters(text)
    assert [c.title for c in chapters] == [
        "CHAPTER ONE",
        "2.1 The Next Part",
        "EPILOGUE",
    ]
    assert "Still inside second chapter." in chapters[1].paragraphs[-1]


def test_split_into_chapters_falls_back_to_20k_chunks() -> None:
    para = ("A calm sentence about reading books in the evening. " * 20).strip()
    big_text = "\n\n".join([para] * 30)  # ~30,000 chars, no heading lines
    chapters = split_into_chapters(big_text, chunk_chars=20_000)
    assert len(chapters) >= 2
    assert chapters[0].title == "Part 1"
    assert chapters[1].title == "Part 2"


def test_build_reflowable_epub_passes_epubcheck(tmp_path: Path) -> None:
    pdf = create_text_pdf(tmp_path / "source.pdf", num_chapters=3)
    cover = render_cover_jpeg(pdf, dpi=150)
    assert cover[:2] == b"\xff\xd8"  # JPEG magic bytes

    chapters = [
        ChapterContent(title="Chapter 1: Opening", paragraphs=["Hello world from chapter one."]),
        ChapterContent(title="Chapter 2: Middle", paragraphs=["Middle paragraph <safe> & clean."]),
        ChapterContent(title="Chapter 3: Ending", paragraphs=["Final words of the sample book."]),
    ]
    meta = EpubMetadata(
        job_id="12345678-1234-5678-1234-567812345678",
        title="Sample Digital Book",
        author="Mila Author",
        language="en",
    )
    out_epub = tmp_path / "built.epub"
    build_reflowable_epub(chapters, meta, out_epub, cover_jpeg=cover)

    with zipfile.ZipFile(out_epub, "r") as zf:
        names = set(zf.namelist())
        assert "mimetype" in names
        assert any(n.endswith("nav.xhtml") for n in names)
        assert any(n.endswith("style.css") for n in names)
        assert any("cover" in n and n.endswith(".jpg") for n in names)

    jar_path = Path(__file__).resolve().parent.parent / "lib" / "epubcheck.jar"
    errors = validate_epub_with_epubcheck(out_epub, epubcheck_jar=jar_path)
    assert errors == []
