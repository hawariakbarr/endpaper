from __future__ import annotations

import logging
from pathlib import Path

import pymupdf as fitz

from app.epub_builder import FixedLayoutPage, build_fixed_layout_epub
from app.logging_util import log_job
from app.pipelines.common import HeartbeatThrottler, PipelineContext, build_epub_metadata
from app.subprocess_util import run_with_timeout

logger = logging.getLogger("pdf2epub.image_epub")


def run_image_pipeline(
    ctx: PipelineContext,
    *,
    dpi: int = 150,
    jpeg_quality: int = 80,
    max_dim: int = 1600,
) -> Path:
    total_pages = ctx.classification.pages
    pages_dir = ctx.work_dir / "fxl_pages"
    pages_dir.mkdir(parents=True, exist_ok=True)

    fxl_pages: list[FixedLayoutPage] = []
    throttler = HeartbeatThrottler(ctx.settings)

    doc = fitz.open(str(ctx.pdf_path))
    try:
        for page_num in range(1, total_pages + 1):
            ctx.check_canceled()

            page_rect = doc[page_num - 1].rect
            longest_pt = max(page_rect.width, page_rect.height, 1.0)
            effective_dpi = max(72, min(dpi, int(round(max_dim * 72.0 / longest_pt))))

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
                        str(effective_dpi),
                        "-jpeg",
                        "-jpegopt",
                        f"quality={jpeg_quality}",
                        str(ctx.pdf_path),
                        str(prefix),
                    ],
                    timeout_sec=float(ctx.settings.page_timeout_sec),
                )
                rendered_jpgs = sorted(pages_dir.glob(f"{prefix.name}*.jpg"))
                if res.returncode == 0 and rendered_jpgs:
                    jpg_bytes = rendered_jpgs[0].read_bytes()
                    w = int(round(page_rect.width * effective_dpi / 72.0))
                    h = int(round(page_rect.height * effective_dpi / 72.0))
                else:
                    pix = doc[page_num - 1].get_pixmap(dpi=effective_dpi, alpha=False)
                    jpg_bytes = pix.tobytes("jpeg", jpg_quality=jpeg_quality)
                    w, h = pix.width, pix.height
            finally:
                for p in rendered_jpgs or list(pages_dir.glob(f"{prefix.name}*.jpg")):
                    p.unlink(missing_ok=True)

            fxl_pages.append(
                FixedLayoutPage(
                    page_num=page_num,
                    jpeg_bytes=jpg_bytes,
                    width=w,
                    height=h,
                )
            )
            ctx.report_progress(page_num, total_pages)
            throttler.maybe_ping()
    finally:
        doc.close()

    ctx.enter_building()
    meta = build_epub_metadata(ctx.job, ctx.classification)
    log_job(
        logger,
        logging.INFO,
        "Building fixed-layout image EPUB",
        job_id=ctx.job.id,
        pages=len(fxl_pages),
    )
    return build_fixed_layout_epub(fxl_pages, meta, ctx.output_epub)
