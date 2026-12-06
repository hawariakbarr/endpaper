from __future__ import annotations

from pathlib import Path

import fitz


def create_text_pdf(path: Path, *, num_chapters: int = 3) -> Path:
    """Create a real multi-page PDF with embedded fonts, headings, and body text."""
    doc = fitz.open()
    for idx in range(1, num_chapters + 1):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 90), f"CHAPTER {idx}: THE JOURNEY BEGINS", fontsize=18)
        body = (
            f"This is chapter {idx} of Mila's sample digital book. "
            "It contains embedded vector fonts and enough alphanumeric text "
            "to exceed the two hundred character threshold per page cleanly. "
            "Reading reflowable EPUB books on phones and tablets feels calm "
            "when paragraphs wrap smoothly without horizontal scrolling. "
        ) * 2
        page.insert_textbox(fitz.Rect(72, 130, 523, 760), body, fontsize=11)
    doc.set_metadata({"title": "Sample Digital Book", "author": "Mila Author"})
    doc.set_toc([[1, f"Chapter {i}: The Journey Begins", i] for i in range(1, num_chapters + 1)])
    path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(path))
    doc.close()
    return path


def create_scanned_pdf(path: Path, *, pages_text: list[str] | None = None) -> Path:
    """Create a real image-only scanned PDF (no text layer, rasterized text pages)."""
    texts = pages_text or [
        "CHAPTER 1\n\nHello scanned world from page one. Clear printed letters for OCR testing.",
        "CHAPTER 2\n\nSecond scanned page with readable English prose for tesseract recognition.",
        "CHAPTER 3\n\nFinal scanned page confirming reflowable EPUB output from image scans.",
    ]
    src = fitz.open()
    out = fitz.open()
    for text in texts:
        p = src.new_page(width=595, height=842)
        p.insert_textbox(fitz.Rect(72, 90, 523, 750), text, fontsize=18)
        pix = p.get_pixmap(dpi=200)
        img_bytes = pix.tobytes("png")
        out_page = out.new_page(width=595, height=842)
        out_page.insert_image(fitz.Rect(0, 0, 595, 842), stream=img_bytes)
    path.parent.mkdir(parents=True, exist_ok=True)
    out.save(str(path))
    src.close()
    out.close()
    return path


def create_mixed_pdf(path: Path) -> Path:
    """Create a 2-page MIXED PDF: page 1 has digital text, page 2 is a scanned image."""
    out = fitz.open()
    # Page 1: real text layer (~160 alnum chars so average across 2 pages is ~80 -> MIXED)
    p1 = out.new_page(width=595, height=842)
    p1.insert_textbox(
        fitz.Rect(72, 90, 523, 400),
        "CHAPTER 1 DIGITAL PAGE\n\n"
        "This first page has a native embedded text layer with more than sixty "
        "alphanumeric characters so mixed mode reuses it directly without OCR.",
        fontsize=12,
    )
    # Page 2: image-only scanned page
    tmp = fitz.open()
    tp = tmp.new_page(width=595, height=842)
    tp.insert_textbox(
        fitz.Rect(72, 90, 523, 400),
        "SCANNED PAGE TWO\n\nThis second page is a scanned image that requires OCR.",
        fontsize=18,
    )
    pix = tp.get_pixmap(dpi=200)
    p2 = out.new_page(width=595, height=842)
    p2.insert_image(fitz.Rect(0, 0, 595, 842), stream=pix.tobytes("png"))
    tmp.close()
    path.parent.mkdir(parents=True, exist_ok=True)
    out.save(str(path))
    out.close()
    return path


def create_encrypted_pdf(path: Path) -> Path:
    """Create a password-protected PDF."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 90), "Top secret encrypted page")
    path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(
        str(path),
        encryption=fitz.PDF_ENCRYPT_AES_256,
        owner_pw="owner-secret",
        user_pw="user-secret",
    )
    doc.close()
    return path
