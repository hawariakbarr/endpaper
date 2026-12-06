from __future__ import annotations

import html
import zipfile
from pathlib import Path

from app.models import DetectedType, JobRecord


def build_stub_epub(job: JobRecord, output_path: Path) -> DetectedType:
    """Write a minimal valid EPUB 3 zip archive for M1 end-to-end verification."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    title = html.escape(job.title or Path(job.filename).stem or "Untitled")
    author = html.escape(job.author or "Unknown Author")
    lang = html.escape((job.lang or "eng").split("+")[0][:2] or "en")

    container_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        "  <rootfiles>\n"
        '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n'
        "  </rootfiles>\n"
        "</container>\n"
    )

    content_opf = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        f'    <dc:identifier id="pub-id">urn:uuid:{job.id}</dc:identifier>\n'
        f"    <dc:title>{title}</dc:title>\n"
        f"    <dc:creator>{author}</dc:creator>\n"
        f"    <dc:language>{lang}</dc:language>\n"
        "  </metadata>\n"
        "  <manifest>\n"
        '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n'
        '    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>\n'
        "  </manifest>\n"
        "  <spine>\n"
        '    <itemref idref="ch1"/>\n'
        "  </spine>\n"
        "</package>\n"
    )

    nav_xhtml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">\n'
        f"<head><title>{title}</title></head>\n"
        "<body>\n"
        '  <nav epub:type="toc">\n'
        "    <h1>Table of Contents</h1>\n"
        '    <ol><li><a href="chapter1.xhtml">Stub Chapter</a></li></ol>\n'
        "  </nav>\n"
        "</body>\n"
        "</html>\n"
    )

    chapter_xhtml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml">\n'
        f"<head><title>{title}</title></head>\n"
        "<body>\n"
        f"  <h1>{title}</h1>\n"
        f"  <p>M1 stub EPUB output for job {html.escape(job.id)}.</p>\n"
        "</body>\n"
        "</html>\n"
    )

    with zipfile.ZipFile(output_path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr("META-INF/container.xml", container_xml, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/content.opf", content_opf, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/nav.xhtml", nav_xhtml, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/chapter1.xhtml", chapter_xhtml, compress_type=zipfile.ZIP_DEFLATED)

    return DetectedType.TEXT
