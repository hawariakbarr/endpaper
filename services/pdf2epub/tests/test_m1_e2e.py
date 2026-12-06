from __future__ import annotations

import io
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import db_session, init_db, write_worker_heartbeat
from app.main import create_app
from app.models import JobState
from app.queue import recover_stale_jobs
from app.worker import run_once

MINIMAL_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


def make_settings(tmp_path: Path, **overrides: object) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="stub",
        **overrides,
    )


def test_upload_queue_worker_stub_done_and_download(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        assert client.get("/healthz").json() == {"status": "ok"}

        # Before worker heartbeat, /readyz returns 503
        assert client.get("/readyz").status_code == 503

        # Upload PDF -> 202 QUEUED
        resp = client.post(
            "/v1/jobs",
            files={"file": ("sample.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
            data={"mode": "auto", "lang": "eng", "title": "Mila Sample"},
        )
        assert resp.status_code == 202
        body = resp.json()
        job_id = body["job_id"]
        assert body["state"] == "QUEUED"

        # Result before DONE -> 409
        assert client.get(f"/v1/jobs/{job_id}/result").status_code == 409

        # Run serial worker once -> processes stub -> DONE + writes heartbeat
        processed = run_once(settings)
        assert processed == job_id

        # Now /readyz is 200
        ready = client.get("/readyz")
        assert ready.status_code == 200
        assert ready.json()["status"] == "ready"

        # Job status is DONE with download_url
        status = client.get(f"/v1/jobs/{job_id}")
        assert status.status_code == 200
        sdata = status.json()
        assert sdata["state"] == "DONE"
        assert sdata["detected_type"] == "TEXT"
        assert sdata["download_url"] == f"/v1/jobs/{job_id}/result"
        assert sdata["progress"] == {"phase": "done", "current": 1, "total": 1}

        # Download result -> valid EPUB ZIP
        dl = client.get(f"/v1/jobs/{job_id}/result")
        assert dl.status_code == 200
        assert dl.headers["content-type"] == "application/epub+zip"
        with zipfile.ZipFile(io.BytesIO(dl.content)) as zf:
            names = set(zf.namelist())
            assert "mimetype" in names
            assert "META-INF/container.xml" in names
            assert "OEBPS/content.opf" in names
            assert "OEBPS/nav.xhtml" in names
            assert zf.read("mimetype") == b"application/epub+zip"

        # Work dir cleaned up
        assert not (settings.work_dir / job_id).exists()

        # Metrics endpoint exposes required counters/gauges
        metrics = client.get("/metrics")
        assert metrics.status_code == 200
        text = metrics.text
        assert 'jobs_total{state="DONE"} 1.0' in text
        assert "worker_heartbeat_timestamp" in text
        assert "disk_free_bytes" in text


def test_optional_bearer_auth(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, pdf2epub_api_key="super-secret-token")
    app = create_app(settings)

    with TestClient(app) as client:
        # Healthz stays public
        assert client.get("/healthz").status_code == 200

        # Missing token -> 401
        r_unauth = client.post(
            "/v1/jobs",
            files={"file": ("a.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        assert r_unauth.status_code == 401

        # Wrong token -> 401
        r_wrong = client.post(
            "/v1/jobs",
            headers={"Authorization": "Bearer wrong"},
            files={"file": ("a.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        assert r_wrong.status_code == 401

        # Valid token -> 202
        r_ok = client.post(
            "/v1/jobs",
            headers={"Authorization": "Bearer super-secret-token"},
            files={"file": ("a.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        assert r_ok.status_code == 202


def test_reject_invalid_pdf_and_oversized_upload(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, max_upload_mb=1)
    app = create_app(settings)

    with TestClient(app) as client:
        bad = client.post(
            "/v1/jobs",
            files={"file": ("fake.pdf", io.BytesIO(b"<html>not a pdf</html>"), "application/pdf")},
        )
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "INVALID_PDF"

        oversized = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 100))
        big = client.post(
            "/v1/jobs",
            files={"file": ("big.pdf", io.BytesIO(oversized), "application/pdf")},
        )
        assert big.status_code == 413


def test_dedupe_and_cancel_queued_job(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        r1 = client.post(
            "/v1/jobs?dedupe=true",
            files={"file": ("doc.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        r2 = client.post(
            "/v1/jobs?dedupe=true",
            files={"file": ("doc2.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        assert r1.status_code == 202
        assert r2.status_code == 202
        job_id = r1.json()["job_id"]
        assert r2.json()["job_id"] == job_id

        # DELETE while QUEUED immediately sets CANCELED
        c = client.delete(f"/v1/jobs/{job_id}")
        assert c.status_code == 202
        assert c.json()["state"] == "CANCELED"
        assert run_once(settings) is None


def test_stale_claim_recovery(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    init_db(settings.db_path)
    app = create_app(settings)

    with TestClient(app) as client:
        r = client.post(
            "/v1/jobs",
            files={"file": ("stuck.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        job_id = r.json()["job_id"]

    stale_time = (datetime.now(timezone.utc) - timedelta(minutes=15)).isoformat()
    with db_session(settings.db_path) as conn:
        conn.execute(
            "UPDATE jobs SET state = 'PROCESSING', claimed_at = ?, attempts = 0 WHERE id = ?",
            (stale_time, job_id),
        )

    recovered = recover_stale_jobs(settings.db_path, stale_after_minutes=10)
    assert recovered == [job_id]

    write_worker_heartbeat(settings.db_path, settings.heartbeat_path)
    processed = run_once(settings)
    assert processed == job_id

    with TestClient(app) as client:
        assert client.get(f"/v1/jobs/{job_id}").json()["state"] == JobState.DONE.value
