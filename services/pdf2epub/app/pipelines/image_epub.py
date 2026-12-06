from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Callable

import fitz

from app.classifier import ClassificationResult
from app.config import Settings
from app.db import write_worker_heartbeat
from app.epub_builder import EpubMetadata, build_fixed_layout_epub
from app.logging_util import log_job
from app.models import JobRecord
from app.subprocess_util import run_with_timeout

logger = logging.getLogger("pdf2epub.image_epub")

ProgressCallback = Callable[[int, int], None]
CancelCheck = Callable[[], None]


def run_image_pipeline(
    pdf_path: Path,
    output_epub: Path,
    work_dir: Path,
    job: JobRecord,
    classification: ClassificationResult,
    settings: Settings,
    *,
    dpi: int = 150,
    jpeg_quality: int = 80,
    on_progress: ProgressCallback | None = None,
    check_cancel: CancelCheck | None = None,
) -> Path:
    total_pages = classification.pages
    pages_dir = work_dir / "fxl_pages"
    pages_dir.mkdir(parents=True, exist_ok=True)

    page_jpegs: list[tuple[int, bytes, int, int]] = []
    last_hb = time.monotonic()

    doc = fitz.open(str(pdf_path))
    try:
        for page_num in range(1, total_pages + 1):
            if check_cancel:
                check_cancel()

            prefix = pages_dir / f"p{page_num:05d}"
            rendered_jpgs: list[Path] = []
            try:
                res = run_with_timeout(
                    [
                        "pdftoppm",
                        "-f",
                        str(page_num),
                        "-l",
                        str(page_num),
                        "-r",
                        str(dpi),
                        "-jpeg",
                        "-jpegopt",
                        f"quality={jpeg_quality}",
                        str(pdf_path),
                        str(prefix),
                    ],
                    timeout_sec=float(settings.page_timeout_sec),
                )
                rendered_jpgs = sorted(pages_dir.glob(f"{prefix.name}*.jpg"))
                if res.returncode == 0 and rendered_jpgs:
                    jpg_bytes = rendered_jpgs[0].read_bytes()
                    page_rect = doc[page_num - 1].rect
                    w = int(round(page_rect.width * dpi / 72.0))
                    h = int(round(page_rect.height * dpi / 72.0))
                else:
                    pix = doc[page_num - 1].get_pixmap(dpi=dpi, alpha=False)
                    jpg_bytes = pix.tobytes("jpeg", jpg_quality=jpeg_quality)
                    w, h = pix.width, pix.height
            finally:
                for p in rendered_jpgs or list(pages_dir.glob(f"{prefix.name}*.jpg")):
                    p.unlink(missing_ok=True)

            page_jpegs.append((page_num, jpg_bytes, w, h))

            if on_progress:
                on_progress(page_num, total_pages)

            now = time.monotonic()
            if now - last_hb >= settings.worker_heartbeat_interval_sec:
                write_worker_heartbeat(settings.db_path, settings.heartbeat_path)
                last_hb = now
    finally:
        doc.close()

    if check_cancel:
        check_cancel()

    title = job.title or classification.title or Path(job.filename).stem or "Untitled"
    author = job.author or classification.author
    meta = EpubMetadata(
        job_id=job.id,
        title=title,
        author=author,
        language=job.lang,
    )
    log_job(
        logger,
        logging.INFO,
        "Building fixed-layout image EPUB",
        job_id=job.id,
        pages=len(page_jpegs),
    )
    return build_fixed_layout_epub(page_jpegs, meta, output_epub)
