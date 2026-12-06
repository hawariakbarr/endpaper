from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict


class JobState(StrEnum):
    QUEUED = "QUEUED"
    CLASSIFYING = "CLASSIFYING"
    PROCESSING = "PROCESSING"
    BUILDING = "BUILDING"
    VALIDATING = "VALIDATING"
    DONE = "DONE"
    FAILED = "FAILED"
    CANCELED = "CANCELED"


TERMINAL_STATES: frozenset[JobState] = frozenset(
    {JobState.DONE, JobState.FAILED, JobState.CANCELED}
)

ACTIVE_STATES: frozenset[JobState] = frozenset(
    {
        JobState.CLASSIFYING,
        JobState.PROCESSING,
        JobState.BUILDING,
        JobState.VALIDATING,
    }
)

ALLOWED_TRANSITIONS: dict[JobState, frozenset[JobState]] = {
    JobState.QUEUED: frozenset(
        {JobState.CLASSIFYING, JobState.FAILED, JobState.CANCELED}
    ),
    JobState.CLASSIFYING: frozenset(
        {JobState.PROCESSING, JobState.FAILED, JobState.CANCELED, JobState.QUEUED}
    ),
    JobState.PROCESSING: frozenset(
        {JobState.BUILDING, JobState.FAILED, JobState.CANCELED, JobState.QUEUED}
    ),
    JobState.BUILDING: frozenset(
        {
            JobState.VALIDATING,
            JobState.DONE,
            JobState.FAILED,
            JobState.CANCELED,
            JobState.QUEUED,
        }
    ),
    JobState.VALIDATING: frozenset(
        {JobState.DONE, JobState.FAILED, JobState.CANCELED, JobState.QUEUED}
    ),
    JobState.DONE: frozenset(),
    JobState.FAILED: frozenset(),
    JobState.CANCELED: frozenset(),
}


class JobMode(StrEnum):
    AUTO = "auto"
    TEXT = "text"
    OCR = "ocr"
    IMAGE = "image"


class DetectedType(StrEnum):
    TEXT = "TEXT"
    SCANNED = "SCANNED"
    MIXED = "MIXED"


class ErrorCode(StrEnum):
    DISK_FULL = "DISK_FULL"
    DISK_IO = "DISK_IO"
    SUBPROCESS_TIMEOUT = "SUBPROCESS_TIMEOUT"
    WORKER_CRASH = "WORKER_CRASH"
    ENCRYPTED_PDF = "ENCRYPTED_PDF"
    TOO_MANY_PAGES = "TOO_MANY_PAGES"
    INVALID_PDF = "INVALID_PDF"
    VALIDATION_FAILED = "VALIDATION_FAILED"
    INTERNAL_ERROR = "INTERNAL_ERROR"


TRANSIENT_ERROR_CODES: frozenset[ErrorCode] = frozenset(
    {ErrorCode.DISK_IO, ErrorCode.SUBPROCESS_TIMEOUT, ErrorCode.WORKER_CRASH}
)


class JobProgress(BaseModel):
    phase: str | None = None
    current: int = 0
    total: int = 0


class JobRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    state: JobState
    mode: JobMode
    detected_type: DetectedType | None = None
    lang: str = "eng"
    title: str | None = None
    author: str | None = None
    filename: str
    size_bytes: int
    sha256: str | None = None
    pages: int | None = None
    probe_score: float | None = None
    has_fonts: int | None = None
    attempts: int = 0
    cancel_requested: bool = False
    progress_phase: str | None = None
    progress_current: int = 0
    progress_total: int = 0
    error_code: str | None = None
    error_message: str | None = None
    created_at: str
    claimed_at: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    retry_after: str | None = None


class JobCreateResponse(BaseModel):
    job_id: str
    state: JobState
    detected_type: DetectedType | None = None


class JobErrorResponse(BaseModel):
    code: str
    message: str


class JobStatusResponse(BaseModel):
    job_id: str
    state: JobState
    detected_type: DetectedType | None = None
    mode: JobMode
    lang: str
    progress: JobProgress
    pages: int | None = None
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    error: JobErrorResponse | None = None
    download_url: str | None = None


class CancelJobResponse(BaseModel):
    job_id: str
    state: JobState
    cancel_requested: bool


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"


class ReadyResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    worker_heartbeat_age_sec: float | None = None
    disk_free_gb: float
    detail: str | None = None


def to_job_status_response(job: JobRecord) -> JobStatusResponse:
    error = (
        JobErrorResponse(
            code=job.error_code or ErrorCode.INTERNAL_ERROR.value,
            message=job.error_message or "Job failed",
        )
        if job.error_code or job.error_message
        else None
    )
    return JobStatusResponse(
        job_id=job.id,
        state=job.state,
        detected_type=job.detected_type,
        mode=job.mode,
        lang=job.lang,
        progress=JobProgress(
            phase=job.progress_phase,
            current=job.progress_current,
            total=job.progress_total,
        ),
        pages=job.pages,
        created_at=job.created_at,
        started_at=job.started_at,
        finished_at=job.finished_at,
        error_code=job.error_code,
        error_message=job.error_message,
        error=error,
        download_url=f"/v1/jobs/{job.id}/result" if job.state == JobState.DONE else None,
    )
