from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import pymupdf as fitz
from ebooklib import epub

from app.subprocess_util import run_with_timeout

CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
NUMBERED_HEADING_RE = re.compile(r"^\d+(?:\.\d+)*\s+\S")
ALNUM_RE = re.compile(r"[A-Za-z0-9]")

DEFAULT_STYLE_CSS = """
body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.6;
  margin: 0;
  padding: 0;
}
h1, h2, h3 {
  line-height: 1.3;
  margin-top: 1.5em;
  margin-bottom: 0.75em;
  text-indent: 0;
  page-break-after: avoid;
  break-after: avoid;
}
h1 {
  font-size: 1.45em;
}
h2 {
  font-size: 1.18em;
}
p {
  margin: 0.35em 0;
  text-indent: 1.4em;
  text-align: left;
}
p.first {
  text-indent: 0;
}
hr.scene-break {
  border: 0;
  margin: 1.4em auto;
  width: 30%;
  border-top: 1px solid currentColor;
  opacity: 0.35;
}
figure {
  margin: 1.2em auto;
  text-align: center;
  page-break-inside: avoid;
  break-inside: avoid;
}
figure img {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 0 auto;
}
.ocr-note {
  font-style: italic;
  text-indent: 0;
  color: #555;
}
""".strip()

LANG_3_TO_2 = {
    "eng": "en",
    "ind": "id",
    "msa": "ms",
    "fra": "fr",
    "deu": "de",
    "spa": "es",
    "ita": "it",
    "por": "pt",
    "jpn": "ja",
    "kor": "ko",
    "zho": "zh",
    "ara": "ar",
    "rus": "ru",
}


@dataclass(frozen=True)
class ChapterImage:
    filename: str
    media_type: str
    data: bytes
    alt: str = "Illustration"


@dataclass(frozen=True)
class ChapterBlock:
    kind: Literal["p", "h2", "hr", "img"]
    text: str = ""
    html_content: str | None = None
    image_filename: str | None = None
    image_alt: str | None = None


@dataclass(frozen=True)
class FixedLayoutPage:
    page_num: int
    jpeg_bytes: bytes
    width: int
    height: int


@dataclass
class ChapterContent:
    title: str
    paragraphs: list[str] = field(default_factory=list)
    blocks: list[ChapterBlock] = field(default_factory=list)
    images: list[ChapterImage] = field(default_factory=list)
    page_note: str | None = None


@dataclass(frozen=True)
class EpubMetadata:
    job_id: str
    title: str
    language: str = "en"
    author: str | None = None


def normalize_bcp47_lang(raw: str | None) -> str:
    if not raw:
        return "en"
    primary = re.split(r"[+_,;\s-]+", raw.strip().lower())[0]
    if primary in LANG_3_TO_2:
        return LANG_3_TO_2[primary]
    if len(primary) == 2 and primary.isalpha():
        return primary
    return "en"


def strip_control_chars(text: str) -> str:
    return CONTROL_CHARS_RE.sub("", text)


def sanitize_text(text: str) -> str:
    return html.escape(strip_control_chars(text), quote=False)


def has_meaningful_text(text: str, min_alnum: int = 10) -> bool:
    return len(ALNUM_RE.findall(text)) >= min_alnum


def is_heading_candidate(line: str, *, followed_by_blank: bool) -> bool:
    stripped = line.strip()
    if not stripped or not followed_by_blank:
        return False
    if len(stripped) > 80:
        return False
    if stripped[-1] in ".,;":
        return False
    letters = [c for c in stripped if c.isalpha()]
    is_all_caps = bool(letters) and all(c.isupper() for c in letters)
    is_numbered = bool(NUMBERED_HEADING_RE.match(stripped))
    return is_all_caps or is_numbered


def split_into_chapters(
    raw_text: str,
    *,
    chunk_chars: int = 20_000,
) -> list[ChapterContent]:
    cleaned = strip_control_chars(raw_text).replace("\r\n", "\n").replace("\r", "\n")
    lines = cleaned.split("\n")

    chapters: list[ChapterContent] = []
    current_title: str | None = None
    current_paras: list[str] = []
    para_buf: list[str] = []

    def flush_para() -> None:
        if para_buf:
            joined = " ".join(part.strip() for part in para_buf if part.strip())
            if joined:
                current_paras.append(joined)
            para_buf.clear()

    def flush_chapter() -> None:
        flush_para()
        if current_title is not None or current_paras:
            chapters.append(
                ChapterContent(
                    title=current_title or f"Part {len(chapters) + 1}",
                    paragraphs=list(current_paras),
                )
            )
            current_paras.clear()

    n = len(lines)
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            flush_para()
            continue

        followed_by_blank = (idx + 1 < n) and (not lines[idx + 1].strip())
        if not para_buf and is_heading_candidate(stripped, followed_by_blank=followed_by_blank):
            if current_title is not None or current_paras:
                flush_chapter()
            current_title = stripped
        else:
            para_buf.append(stripped)

    flush_chapter()

    # If no headings produced a split (single huge chapter), fall back to fixed-size chunks
    if len(chapters) == 1 and current_title is None:
        paras = chapters[0].paragraphs
        total_len = sum(len(p) for p in paras)
        if total_len > chunk_chars:
            chunked: list[ChapterContent] = []
            buf: list[str] = []
            buf_len = 0
            for para in paras:
                if buf and buf_len + len(para) > chunk_chars:
                    chunked.append(
                        ChapterContent(title=f"Part {len(chunked) + 1}", paragraphs=buf)
                    )
                    buf = []
                    buf_len = 0
                buf.append(para)
                buf_len += len(para)
            if buf:
                chunked.append(
                    ChapterContent(title=f"Part {len(chunked) + 1}", paragraphs=buf)
                )
            return chunked

    return chapters or [ChapterContent(title="Content", paragraphs=[])]


def render_cover_jpeg(
    pdf_path: Path,
    *,
    dpi: int = 150,
    max_dim: int = 1400,
    quality: int = 75,
) -> bytes:
    """Render page 1 of a PDF to a downscaled JPEG cover image."""
    doc = fitz.open(str(pdf_path))
    try:
        if len(doc) == 0:
            raise ValueError("Cannot render cover from an empty PDF.")
        page = doc[0]
        rect = page.rect
        base_scale = dpi / 72.0
        longest = max(rect.width, rect.height, 1.0)
        scale = min(base_scale, max_dim / longest)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
        return pix.tobytes("jpeg", jpg_quality=quality)
    finally:
        doc.close()


def _create_base_epub_book(meta: EpubMetadata) -> tuple[epub.EpubBook, str]:
    lang = normalize_bcp47_lang(meta.language)
    book = epub.EpubBook()
    book.set_identifier(f"urn:uuid:{meta.job_id}")
    book.set_title(strip_control_chars(meta.title).strip() or "Untitled")
    book.set_language(lang)
    if meta.author and meta.author.strip():
        book.add_author(strip_control_chars(meta.author).strip())
    return book, lang


def _render_chapter_xhtml(chapter: ChapterContent, lang: str) -> str:
    safe_title = sanitize_text(chapter.title or "Chapter")
    parts: list[str] = [f"<h1>{safe_title}</h1>"]

    if chapter.page_note:
        parts.append(f'<p class="ocr-note">{sanitize_text(chapter.page_note)}</p>')

    placed_images: set[str] = set()
    is_opening_para = True

    if chapter.blocks:
        for blk in chapter.blocks:
            if blk.kind == "hr":
                parts.append('<hr class="scene-break"/>')
                is_opening_para = True
                continue
            if blk.kind == "img" and blk.image_filename:
                placed_images.add(blk.image_filename)
                safe_alt = sanitize_text(blk.image_alt or "Illustration")
                parts.append(
                    f'<figure><img src="images/{html.escape(blk.image_filename, quote=True)}" '
                    f'alt="{safe_alt}"/></figure>'
                )
                is_opening_para = True
                continue
            if not blk.text.strip() and not (blk.html_content and blk.html_content.strip()):
                continue
            if blk.kind == "h2":
                parts.append(f"<h2>{sanitize_text(blk.text)}</h2>")
                is_opening_para = True
            else:
                inner = blk.html_content if blk.html_content is not None else sanitize_text(blk.text)
                cls = ' class="first"' if is_opening_para else ""
                parts.append(f"<p{cls}>{inner}</p>")
                is_opening_para = False
    else:
        for para in chapter.paragraphs:
            if para.strip():
                cls = ' class="first"' if is_opening_para else ""
                parts.append(f"<p{cls}>{sanitize_text(para)}</p>")
                is_opening_para = False

    for img in chapter.images:
        if img.filename in placed_images:
            continue
        safe_alt = sanitize_text(img.alt or "Illustration")
        parts.append(
            f'<figure><img src="images/{html.escape(img.filename, quote=True)}" '
            f'alt="{safe_alt}"/></figure>'
        )

    body = "\n".join(parts)
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!DOCTYPE html>\n"
        f'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{lang}" lang="{lang}">\n'
        "<head>\n"
        f"  <title>{safe_title}</title>\n"
        '  <link rel="stylesheet" type="text/css" href="style/style.css"/>\n'
        "</head>\n"
        "<body>\n"
        f"{body}\n"
        "</body>\n"
        "</html>\n"
    )


def build_reflowable_epub(
    chapters: list[ChapterContent],
    meta: EpubMetadata,
    output_path: Path,
    *,
    cover_jpeg: bytes | None = None,
) -> Path:
    book, lang = _create_base_epub_book(meta)

    css_item = epub.EpubItem(
        uid="style_default",
        file_name="style/style.css",
        media_type="text/css",
        content=DEFAULT_STYLE_CSS.encode("utf-8"),
    )
    book.add_item(css_item)

    if cover_jpeg:
        book.set_cover("images/cover.jpg", cover_jpeg, create_page=False)

    valid_chapters = [
        ch
        for ch in chapters
        if ch.images
        or ch.page_note
        or has_meaningful_text(
            " ".join([b.text for b in ch.blocks] if ch.blocks else ch.paragraphs),
            min_alnum=1,
        )
    ]
    if not valid_chapters:
        valid_chapters = [
            ChapterContent(
                title=meta.title or "Document",
                paragraphs=["No extractable text was found in this document."],
            )
        ]

    epub_chapters: list[epub.EpubHtml] = []
    added_images: set[str] = set()

    for idx, ch in enumerate(valid_chapters, start=1):
        for img in ch.images:
            if img.filename in added_images:
                continue
            added_images.add(img.filename)
            img_item = epub.EpubImage(
                uid=f"img_{len(added_images)}",
                file_name=f"images/{img.filename}",
                media_type=img.media_type,
                content=img.data,
            )
            book.add_item(img_item)

        xhtml = _render_chapter_xhtml(ch, lang)
        item = epub.EpubHtml(
            title=strip_control_chars(ch.title).strip() or f"Chapter {idx}",
            file_name=f"chap_{idx:04d}.xhtml",
            lang=lang,
        )
        item.content = xhtml.encode("utf-8")
        item.add_item(css_item)
        book.add_item(item)
        epub_chapters.append(item)

    book.toc = tuple(epub_chapters)
    book.add_item(epub.EpubNcx())
    nav = epub.EpubNav()
    nav.add_item(css_item)
    book.add_item(nav)
    book.spine = ["nav", *epub_chapters]

    output_path.parent.mkdir(parents=True, exist_ok=True)
    epub.write_epub(str(output_path), book, {"epub3_pages": False})
    return output_path


def build_fixed_layout_epub(
    pages: list[FixedLayoutPage],
    meta: EpubMetadata,
    output_path: Path,
) -> Path:
    """Build a pre-paginated fixed-layout EPUB 3 with one full-bleed JPEG per page."""
    book, lang = _create_base_epub_book(meta)

    book.add_metadata(None, "meta", "pre-paginated", {"property": "rendition:layout"})
    book.add_metadata(None, "meta", "auto", {"property": "rendition:orientation"})
    book.add_metadata(None, "meta", "auto", {"property": "rendition:spread"})

    fxl_css = (
        "html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }\n"
        "img { width: 100%; height: 100%; object-fit: contain; display: block; }\n"
    )
    css_item = epub.EpubItem(
        uid="style_fxl",
        file_name="style/fxl.css",
        media_type="text/css",
        content=fxl_css.encode("utf-8"),
    )
    book.add_item(css_item)

    if pages:
        book.set_cover("images/cover.jpg", pages[0].jpeg_bytes, create_page=False)

    epub_pages: list[epub.EpubHtml] = []
    for page in pages:
        img_name = f"page_{page.page_num:04d}.jpg"
        book.add_item(
            epub.EpubImage(
                uid=f"img_p{page.page_num:04d}",
                file_name=f"images/{img_name}",
                media_type="image/jpeg",
                content=page.jpeg_bytes,
            )
        )
        xhtml = (
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<!DOCTYPE html>\n"
            f'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{lang}" lang="{lang}">\n'
            "<head>\n"
            f"  <title>Page {page.page_num}</title>\n"
            f'  <meta name="viewport" content="width={max(1, page.width)}, height={max(1, page.height)}"/>\n'
            '  <link rel="stylesheet" type="text/css" href="style/fxl.css"/>\n'
            "</head>\n"
            "<body>\n"
            f'  <img src="images/{img_name}" alt="Page {page.page_num}"/>\n'
            "</body>\n"
            "</html>\n"
        )
        item = epub.EpubHtml(
            title=f"Page {page.page_num}",
            file_name=f"page_{page.page_num:04d}.xhtml",
            lang=lang,
        )
        item.content = xhtml.encode("utf-8")
        item.add_item(css_item)
        book.add_item(item)
        epub_pages.append(item)

    book.toc = tuple(epub_pages[:1]) if epub_pages else ()
    book.add_item(epub.EpubNcx())
    nav = epub.EpubNav()
    book.add_item(nav)
    book.spine = list(epub_pages)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    epub.write_epub(str(output_path), book, {"epub3_pages": False})
    return output_path


def default_epubcheck_jar() -> Path:
    return Path(__file__).resolve().parent.parent / "lib" / "epubcheck.jar"


def validate_epub_with_epubcheck(
    epub_path: Path,
    *,
    epubcheck_jar: Path | None = None,
    timeout_sec: float = 120.0,
) -> list[str]:
    jar = epubcheck_jar or default_epubcheck_jar()
    if not jar.is_file():
        return [f"epubcheck.jar not found at {jar}; install epubcheck or set ENABLE_EPUBCHECK=false."]

    res = run_with_timeout(
        ["java", "-jar", str(jar), "--json", "-", str(epub_path)],
        timeout_sec=timeout_sec,
    )
    errors: list[str] = []

    try:
        payload = json.loads(res.stdout)
        for msg in payload.get("messages", []):
            severity = str(msg.get("severity", "")).upper()
            if severity in {"ERROR", "FATAL"}:
                text = str(msg.get("message", "")).strip()
                mid = str(msg.get("ID", "")).strip()
                errors.append(f"{severity}({mid}): {text}" if mid else f"{severity}: {text}")
    except json.JSONDecodeError:
        if res.returncode != 0:
            for line in (res.stderr + "\n" + res.stdout).splitlines():
                if "ERROR(" in line or "FATAL(" in line:
                    errors.append(line.strip())
            if not errors:
                errors.append(
                    f"epubcheck exited with code {res.returncode}: {(res.stderr or res.stdout).strip()[:300]}"
                )

    return errors
