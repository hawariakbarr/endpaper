from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.db import db_session, parse_iso
from app.main import create_app
from app.models import ErrorCode, JobRecord, JobState
from app.queue import get_job
from app.subprocess_util import SubprocessTimeoutError
from app.worker import JobPipelineError, run_once, run_stub_pipeline

MINIMAL_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


def make_m5_settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="stub",
    )


def _clear_retry_after(settings: Settings, job_id: str) -> None:
    past = (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat()
    with db_session(settings.db_path) as conn:
        conn.execute("UPDATE jobs SET retry_after = ? WHERE id = ?", (past, job_id))


def test_transient_error_retries_twice_with_30s_then_120s_backoff(tmp_path: Path) -> None:
    settings = make_m5_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        r = client.post(
            "/v1/jobs",
            files={"file": ("retry.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        job_id = r.json()["job_id"]

    def always_timeout(_settings: Settings, _job: JobRecord) -> None:
        raise SubprocessTimeoutError(["tesseract"], timeout_sec=120.0)

    # Attempt 1 -> requeued with ~30s backoff
    before_1 = datetime.now(timezone.utc)
    assert run_once(settings, runner=always_timeout) == job_id
    j1 = get_job(settings.db_path, job_id)
    assert j1 is not None
    assert j1.state == JobState.QUEUED
    assert j1.attempts == 1
    assert j1.retry_after is not None
    delta1 = (parse_iso(j1.retry_after) - before_1).total_seconds()
    assert 25 <= delta1 <= 40

    # While retry_after is in the future, worker must NOT claim it
    assert run_once(settings, runner=always_timeout) is None

    # Attempt 2 -> requeued with ~120s backoff
    _clear_retry_after(settings, job_id)
    before_2 = datetime.now(timezone.utc)
    assert run_once(settings, runner=always_timeout) == job_id
    j2 = get_job(settings.db_path, job_id)
    assert j2 is not None
    assert j2.state == JobState.QUEUED
    assert j2.attempts == 2
    delta2 = (parse_iso(j2.retry_after) - before_2).total_seconds()
    assert 115 <= delta2 <= 130

    # Attempt 3 (past max 2 retries) -> terminal FAILED
    _clear_retry_after(settings, job_id)
    assert run_once(settings, runner=always_timeout) == job_id
    j3 = get_job(settings.db_path, job_id)
    assert j3 is not None
    assert j3.state == JobState.FAILED
    assert j3.error_code == ErrorCode.SUBPROCESS_TIMEOUT.value


def test_permanent_errors_never_retry(tmp_path: Path) -> None:
    settings = make_m5_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        r = client.post(
            "/v1/jobs",
            files={"file": ("bad.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        job_id = r.json()["job_id"]

    def fail_validation(_settings: Settings, _job: JobRecord) -> None:
        raise JobPipelineError(ErrorCode.VALIDATION_FAILED, "epubcheck error")

    assert run_once(settings, runner=fail_validation) == job_id
    job = get_job(settings.db_path, job_id)
    assert job is not None
    assert job.state == JobState.FAILED
    assert job.attempts == 0
    assert job.error_code == ErrorCode.VALIDATION_FAILED.value


def test_worker_survives_single_job_crash_and_processes_next(tmp_path: Path) -> None:
    settings = make_m5_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        j1 = client.post(
            "/v1/jobs",
            files={"file": ("one.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        ).json()["job_id"]
        j2 = client.post(
            "/v1/jobs",
            files={"file": ("two.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        ).json()["job_id"]

    calls = {"n": 0}

    def crash_first_only(cfg: Settings, job: JobRecord) -> None:
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("boom")
        run_stub_pipeline(cfg, job)

    assert run_once(settings, runner=crash_first_only) == j1
    assert run_once(settings, runner=crash_first_only) == j2

    assert get_job(settings.db_path, j1).state == JobState.FAILED
    assert get_job(settings.db_path, j2).state == JobState.DONE
