from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
import shutil
import signal
import threading
import time
from typing import Callable

from app.classifier import (
    EncryptedPdfError,
    InvalidPdfStructureError,
    TooManyPagesError,
    classify_pdf,
)
from app.config import Settings, get_settings
from app.db import init_db, write_worker_heartbeat
from app.epub_builder import validate_epub_with_epubcheck
from app.logging_util import configure_logging, log_job
from app.models import (
    DetectedType,
    ErrorCode,
    JobMode,
    JobRecord,
    JobState,
    TRANSIENT_ERROR_CODES,
)
from app.pipelines.image_epub import run_image_pipeline
from app.pipelines.ocr_pdf import run_ocr_pipeline
from app.pipelines.stub import build_stub_epub
from app.pipelines.text_pdf import run_text_pipeline
from app.queue import (
    claim_next_job,
    is_cancel_requested,
    recover_stale_jobs,
    set_state,
    update_progress,
)
from app.storage import (
    atomic_move_file,
    ensure_data_dirs,
    inbox_pdf_path,
    job_work_dir,
    output_epub_path,
)
from app.subprocess_util import SubprocessTimeoutError

logger = logging.getLogger("pdf2epub.worker")


class JobCanceledError(Exception):
    pass


class JobPipelineError(Exception):
    def __init__(self, code: ErrorCode, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


PipelineRunner = Callable[[Settings, JobRecord], None]


def _check_cancel(settings: Settings, job_id: str) -> None:
    if is_cancel_requested(settings.db_path, job_id):
        raise JobCanceledError()


def run_stub_pipeline(settings: Settings, job: JobRecord) -> None:
    pdf_path = inbox_pdf_path(settings, job.id)
    if not pdf_path.is_file():
        raise JobPipelineError(
            ErrorCode.DISK_IO, f"Input PDF missing from inbox: {pdf_path.name}"
        )

    _check_cancel(settings, job.id)
    work_dir = job_work_dir(settings, job.id)
    work_dir.mkdir(parents=True, exist_ok=True)
    staged_epub = work_dir / "book.epub"

    detected_type = build_stub_epub(job, staged_epub)
    set_state(
        settings.db_path,
        job.id,
        JobState.PROCESSING,
        progress_phase="processing",
        detected_type=detected_type,
        pages=1,
        probe_score=0.0,
        has_fonts=1,
    )
    update_progress(settings.db_path, job.id, phase="processing", current=1, total=1)
    _check_cancel(settings, job.id)

    set_state(settings.db_path, job.id, JobState.BUILDING, progress_phase="building")
    _check_cancel(settings, job.id)

    set_state(settings.db_path, job.id, JobState.VALIDATING, progress_phase="validating")
    _check_cancel(settings, job.id)

    atomic_move_file(staged_epub, output_epub_path(settings, job.id))
    set_state(settings.db_path, job.id, JobState.DONE, progress_phase="done")


def _resolve_effective_mode(requested: JobMode, detected: DetectedType) -> JobMode:
    if requested != JobMode.AUTO:
        return requested
    if detected == DetectedType.TEXT:
        return JobMode.TEXT
    return JobMode.OCR


def run_real_pipeline(settings: Settings, job: JobRecord) -> None:
    pdf_path = inbox_pdf_path(settings, job.id)
    if not pdf_path.is_file():
        raise JobPipelineError(
            ErrorCode.DISK_IO, f"Input PDF missing from inbox: {pdf_path.name}"
        )

    _check_cancel(settings, job.id)
    try:
        classification = classify_pdf(
            pdf_path,
            max_pages=settings.max_pages,
            timeout_sec=min(60.0, float(settings.job_timeout_sec)),
        )
    except EncryptedPdfError as exc:
        raise JobPipelineError(ErrorCode.ENCRYPTED_PDF, str(exc)) from exc
    except TooManyPagesError as exc:
        raise JobPipelineError(ErrorCode.TOO_MANY_PAGES, str(exc)) from exc
    except InvalidPdfStructureError as exc:
        raise JobPipelineError(ErrorCode.INVALID_PDF, str(exc)) from exc

    effective_mode = _resolve_effective_mode(job.mode, classification.detected_type)
    work_dir = job_work_dir(settings, job.id)
    work_dir.mkdir(parents=True, exist_ok=True)
    staged_epub = work_dir / "book.epub"

    set_state(
        settings.db_path,
        job.id,
        JobState.PROCESSING,
        progress_phase=f"processing:{effective_mode.value}",
        detected_type=classification.detected_type,
        pages=classification.pages,
        probe_score=classification.probe_score,
        has_fonts=classification.has_fonts,
    )
    update_progress(
        settings.db_path,
        job.id,
        phase=f"processing:{effective_mode.value}",
        current=0,
        total=classification.pages,
    )

    def _on_progress(current: int, total: int) -> None:
        update_progress(
            settings.db_path,
            job.id,
            phase=f"processing:{effective_mode.value}",
            current=current,
            total=total,
        )

    def _cancel_check() -> None:
        _check_cancel(settings, job.id)

    if effective_mode == JobMode.TEXT:
        run_text_pipeline(
            pdf_path,
            staged_epub,
            job,
            classification,
            timeout_sec=float(settings.job_timeout_sec),
            on_progress=_on_progress,
            check_cancel=_cancel_check,
        )
    elif effective_mode == JobMode.OCR:
        run_ocr_pipeline(
            pdf_path,
            staged_epub,
            work_dir,
            job,
            classification,
            settings,
            on_progress=_on_progress,
            check_cancel=_cancel_check,
        )
    elif effective_mode == JobMode.IMAGE:
        run_image_pipeline(
            pdf_path,
            staged_epub,
            work_dir,
            job,
            classification,
            settings,
            on_progress=_on_progress,
            check_cancel=_cancel_check,
        )
    else:
        raise JobPipelineError(
            ErrorCode.INTERNAL_ERROR,
            f"Unsupported pipeline mode: {effective_mode.value}",
        )

    _check_cancel(settings, job.id)
    set_state(settings.db_path, job.id, JobState.BUILDING, progress_phase="building")
    _check_cancel(settings, job.id)

    should_validate = settings.enable_epubcheck and (
        not settings.epubcheck_text_only or effective_mode == JobMode.TEXT
    )
    if should_validate:
        set_state(
            settings.db_path,
            job.id,
            JobState.VALIDATING,
            progress_phase="validating",
        )
        errors = validate_epub_with_epubcheck(
            staged_epub,
            timeout_sec=min(180.0, float(settings.job_timeout_sec)),
        )
        if errors:
            raise JobPipelineError(
                ErrorCode.VALIDATION_FAILED,
                "; ".join(errors[:5]),
            )

    _check_cancel(settings, job.id)
    atomic_move_file(staged_epub, output_epub_path(settings, job.id))
    set_state(settings.db_path, job.id, JobState.DONE, progress_phase="done")


RETRY_BACKOFF_SECONDS: tuple[int, ...] = (30, 120)


def _handle_pipeline_failure(
    settings: Settings,
    job: JobRecord,
    code: ErrorCode,
    message: str,
) -> JobState:
    if code in TRANSIENT_ERROR_CODES and job.attempts < len(RETRY_BACKOFF_SECONDS):
        backoff_sec = RETRY_BACKOFF_SECONDS[job.attempts]
        retry_at = (
            datetime.now(timezone.utc) + timedelta(seconds=backoff_sec)
        ).isoformat()
        set_state(
            settings.db_path,
            job.id,
            JobState.QUEUED,
            progress_phase="queued",
            error_code=code.value,
            error_message=message,
            retry_after=retry_at,
            increment_attempts=True,
        )
        log_job(
            logger,
            logging.WARNING,
            "Transient error; job scheduled for retry",
            job_id=job.id,
            error_code=code.value,
            attempt=job.attempts + 1,
            backoff_sec=backoff_sec,
        )
        return JobState.QUEUED

    set_state(
        settings.db_path,
        job.id,
        JobState.FAILED,
        progress_phase="failed",
        error_code=code.value,
        error_message=message,
    )
    log_job(
        logger,
        logging.ERROR,
        "Job failed with pipeline error",
        job_id=job.id,
        error_code=code.value,
        error_message=message,
    )
    return JobState.FAILED


def process_job(
    settings: Settings,
    job: JobRecord,
    *,
    runner: PipelineRunner | None = None,
) -> JobState:
    default_runner = (
        run_real_pipeline if settings.pipeline_backend == "real" else run_stub_pipeline
    )
    active_runner = runner or default_runner
    work_dir = job_work_dir(settings, job.id)
    log_job(
        logger,
        logging.INFO,
        "Claimed job for processing",
        job_id=job.id,
        mode=job.mode.value,
        lang=job.lang,
        attempts=job.attempts,
    )
    try:
        active_runner(settings, job)
        log_job(logger, logging.INFO, "Job completed", job_id=job.id)
        return JobState.DONE
    except JobCanceledError:
        set_state(
            settings.db_path,
            job.id,
            JobState.CANCELED,
            progress_phase="canceled",
        )
        log_job(logger, logging.INFO, "Job canceled", job_id=job.id)
        return JobState.CANCELED
    except SubprocessTimeoutError as exc:
        return _handle_pipeline_failure(
            settings, job, ErrorCode.SUBPROCESS_TIMEOUT, str(exc)
        )
    except OSError as exc:
        return _handle_pipeline_failure(
            settings, job, ErrorCode.DISK_IO, f"{type(exc).__name__}: {exc}"
        )
    except JobPipelineError as exc:
        return _handle_pipeline_failure(settings, job, exc.code, exc.message)
    except Exception as exc:  # noqa: BLE001
        set_state(
            settings.db_path,
            job.id,
            JobState.FAILED,
            progress_phase="failed",
            error_code=ErrorCode.INTERNAL_ERROR.value,
            error_message=f"{type(exc).__name__}: {exc}",
        )
        log_job(
            logger,
            logging.ERROR,
            "Job failed with unexpected error",
            job_id=job.id,
            error=f"{type(exc).__name__}: {exc}",
        )
        return JobState.FAILED
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
        write_worker_heartbeat(settings.db_path, settings.heartbeat_path)


def run_once(
    settings: Settings,
    *,
    runner: PipelineRunner | None = None,
) -> str | None:
    """Claim and process at most one queued job. Returns processed job_id or None."""
    write_worker_heartbeat(settings.db_path, settings.heartbeat_path)
    job = claim_next_job(settings.db_path)
    if job is None:
        return None
    process_job(settings, job, runner=runner)
    return job.id


def run_forever(settings: Settings) -> None:
    ensure_data_dirs(settings)
    configure_logging(settings.log_level, settings.logs_dir / "worker.log")
    init_db(settings.db_path)

    stop_event = threading.Event()

    def _handle_signal(signum: int, _frame: object) -> None:
        log_job(logger, logging.INFO, "Shutdown signal received", signum=signum)
        stop_event.set()

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    recovered = recover_stale_jobs(
        settings.db_path,
        stale_after_minutes=settings.stale_claim_minutes,
    )
    if recovered:
        log_job(
            logger,
            logging.WARNING,
            "Recovered stale jobs on startup",
            recovered_job_ids=recovered,
        )

    write_worker_heartbeat(settings.db_path, settings.heartbeat_path)

    def _heartbeat_loop() -> None:
        while not stop_event.wait(settings.worker_heartbeat_interval_sec):
            try:
                write_worker_heartbeat(settings.db_path, settings.heartbeat_path)
            except Exception as exc:  # noqa: BLE001
                log_job(logger, logging.ERROR, "Heartbeat write failed", error=str(exc))

    hb_thread = threading.Thread(target=_heartbeat_loop, name="worker-heartbeat", daemon=True)
    hb_thread.start()

    log_job(
        logger,
        logging.INFO,
        "Worker started",
        pipeline_backend=settings.pipeline_backend,
    )

    while not stop_event.is_set():
        processed = run_once(settings)
        if processed is None:
            stop_event.wait(settings.worker_poll_interval_sec)

    log_job(logger, logging.INFO, "Worker stopped cleanly")


def main() -> None:
    run_forever(get_settings())


if __name__ == "__main__":
    main()
