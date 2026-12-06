from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.epub_builder import validate_epub_with_epubcheck
from app.main import create_app
from app.models import ErrorCode, JobRecord
from app.queue import request_cancel
from app.worker import JobPipelineError, run_once
from tests.fixtures import create_text_pdf

MINIMAL_PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"


def test_non_loopback_bind_requires_api_key(tmp_path: Path) -> None:
    settings = Settings(
        data_dir=tmp_path / "data",
        app_host="0.0.0.0",
        pdf2epub_api_key="",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="stub",
    )
    app = create_app(settings)
    with TestClient(app) as client:
        resp = client.post(
            "/v1/jobs",
            files={"file": ("a.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        )
        assert resp.status_code == 401


def test_text_pipeline_propagates_cancel_instead_of_falling_back(tmp_path: Path) -> None:
    pdf_path = create_text_pdf(tmp_path / "cancel_text.pdf", num_chapters=3)
    settings = Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="real",
        enable_epubcheck=False,
    )
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            job_id = client.post(
                "/v1/jobs",
                files={"file": ("cancel_text.pdf", f, "application/pdf")},
            ).json()["job_id"]

        # Cancel immediately after job enters PROCESSING via worker progress hook
        import app.queue as q_mod

        orig_update_progress = q_mod.update_progress

        def cancel_on_first_page(*args, **kwargs):
            orig_update_progress(*args, **kwargs)
            request_cancel(settings.db_path, job_id)

        import app.worker as w_mod

        orig_worker_upd = w_mod.update_progress
        w_mod.update_progress = cancel_on_first_page
        try:
            assert run_once(settings) == job_id
        finally:
            w_mod.update_progress = orig_worker_upd

        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "CANCELED"


def test_missing_epubcheck_jar_fails_loudly(tmp_path: Path) -> None:
    fake_epub = tmp_path / "x.epub"
    fake_epub.write_bytes(b"PK\x03\x04")
    errors = validate_epub_with_epubcheck(
        fake_epub, epubcheck_jar=tmp_path / "does-not-exist.jar"
    )
    assert len(errors) == 1
    assert "not found" in errors[0].lower()


def test_job_status_exposes_top_level_error_code_and_message(tmp_path: Path) -> None:
    settings = Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="stub",
    )
    app = create_app(settings)

    with TestClient(app) as client:
        job_id = client.post(
            "/v1/jobs",
            files={"file": ("e.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf")},
        ).json()["job_id"]

        def fail_once(_cfg: Settings, _job: JobRecord) -> None:
            raise JobPipelineError(ErrorCode.VALIDATION_FAILED, "bad xhtml")

        run_once(settings, runner=fail_once)
        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "FAILED"
        assert st["error_code"] == "VALIDATION_FAILED"
        assert st["error_message"] == "bad xhtml"
        assert st["error"] == {"code": "VALIDATION_FAILED", "message": "bad xhtml"}
