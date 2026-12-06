from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from app.classifier import ClassificationResult
from app.config import Settings
from app.db import write_worker_heartbeat
from app.epub_builder import EpubMetadata, render_cover_jpeg
from app.logging_util import log_job
from app.models import JobRecord

ProgressCallback = Callable[[int, int], None]
CancelCheck = Callable[[], None]
PhaseCallback = Callable[[], None]


class JobCanceledError(Exception):
    pass


@dataclass(frozen=True)
class PipelineContext:
    pdf_path: Path
    output_epub: Path
    work_dir: Path
    job: JobRecord
    classification: ClassificationResult
    settings: Settings
    on_progress: ProgressCallback | None = None
    on_building: PhaseCallback | None = None
    check_cancel: CancelCheck | None = None

    def check_canceled(self) -> None:
        if self.check_cancel:
            self.check_cancel()

    def report_progress(self, current: int, total: int) -> None:
        if self.on_progress:
            self.on_progress(current, total)

    def enter_building(self) -> None:
        self.check_canceled()
        if self.on_building:
            self.on_building()


def build_epub_metadata(
    job: JobRecord,
    classification: ClassificationResult,
    *,
    language: str | None = None,
) -> EpubMetadata:
    title = job.title or classification.title or Path(job.filename).stem or "Untitled"
    author = job.author or classification.author
    return EpubMetadata(
        job_id=job.id,
        title=title,
        author=author,
        language=language or job.lang,
    )


def safe_render_cover_jpeg(
    pdf_path: Path,
    *,
    job_id: str,
    logger: logging.Logger,
) -> bytes | None:
    try:
        return render_cover_jpeg(pdf_path, dpi=150, max_dim=1400, quality=75)
    except Exception as exc:  # noqa: BLE001
        log_job(
            logger,
            logging.WARNING,
            "Cover render failed; proceeding without cover",
            job_id=job_id,
            error=str(exc),
        )
        return None


class HeartbeatThrottler:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._last = time.monotonic()

    def maybe_ping(self) -> None:
        now = time.monotonic()
        if now - self._last >= self._settings.worker_heartbeat_interval_sec:
            write_worker_heartbeat(
                self._settings.db_path, self._settings.heartbeat_path
            )
            self._last = now
