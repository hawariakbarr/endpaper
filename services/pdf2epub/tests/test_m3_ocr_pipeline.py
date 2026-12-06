from __future__ import annotations

import threading
import time
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.db import read_ocr_pages_total
from app.main import create_app
from app.queue import request_cancel
from app.worker import JobCanceledError, run_once
from tests.fixtures import create_mixed_pdf, create_scanned_pdf


def make_ocr_settings(tmp_path: Path, **overrides: object) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="real",
        ocr_dpi=200,
        ocr_lang="eng",
        ocr_threads=2,
        enable_epubcheck=True,
        epubcheck_text_only=True,
        **overrides,
    )


def test_scanned_pdf_e2e_produces_clean_ocr_epub_with_cover(tmp_path: Path) -> None:
    pdf_path = create_scanned_pdf(tmp_path / "scan.pdf")
    settings = make_ocr_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("scan.pdf", f, "application/pdf")},
                data={"mode": "auto", "lang": "eng", "title": "Scanned Novel"},
            )
        assert resp.status_code == 202
        job_id = resp.json()["job_id"]

        assert run_once(settings) == job_id

        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "DONE"
        assert st["detected_type"] == "SCANNED"
        assert st["pages"] == 3
        assert read_ocr_pages_total(settings.db_path) == 3

        dl = client.get(f"/v1/jobs/{job_id}/result")
        assert dl.status_code == 200
        out_file = tmp_path / "scan.epub"
        out_file.write_bytes(dl.content)

        with zipfile.ZipFile(out_file, "r") as zf:
            names = set(zf.namelist())
            assert any("cover.jpg" in n for n in names)
            # Clean OCR text only: no duplicate per-page scanned JPEGs on readable text pages
            non_cover_imgs = [
                n for n in names if n.endswith(".jpg") and "cover.jpg" not in n
            ]
            assert non_cover_imgs == []

            all_xhtml = "\n".join(
                zf.read(n).decode("utf-8") for n in names if n.endswith(".xhtml")
            )
            assert "scanned" in all_xhtml.lower()
            assert "tesseract" in all_xhtml.lower()


def test_mixed_pdf_skips_ocr_on_text_page_and_ocrs_scanned_page(tmp_path: Path) -> None:
    pdf_path = create_mixed_pdf(tmp_path / "mixed.pdf")
    settings = make_ocr_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("mixed.pdf", f, "application/pdf")},
                data={"mode": "auto", "lang": "eng"},
            )
        job_id = resp.json()["job_id"]
        assert run_once(settings) == job_id

        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "DONE"
        assert st["detected_type"] == "MIXED"
        # Page 1 used native text layer, only page 2 ran OCR!
        assert read_ocr_pages_total(settings.db_path) == 1

        dl = client.get(f"/v1/jobs/{job_id}/result")
        out_file = tmp_path / "mixed.epub"
        out_file.write_bytes(dl.content)
        with zipfile.ZipFile(out_file, "r") as zf:
            all_xhtml = "\n".join(
                zf.read(n).decode("utf-8") for n in zf.namelist() if n.endswith(".xhtml")
            )
            assert "native embedded text layer" in all_xhtml
            assert "scanned" in all_xhtml.lower()


def test_delete_mid_ocr_cancels_job_promptly(tmp_path: Path, monkeypatch) -> None:
    pdf_path = create_scanned_pdf(tmp_path / "slow.pdf")
    settings = make_ocr_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("slow.pdf", f, "application/pdf")},
                data={"mode": "ocr", "lang": "eng"},
            )
        job_id = resp.json()["job_id"]

        # Cancel right after page 1 completes via on_progress hook in ocr_pdf
        import app.pipelines.ocr_pdf as ocr_mod

        orig_ocr_page = ocr_mod._ocr_single_page

        def slow_then_cancel(*args, **kwargs):
            result = orig_ocr_page(*args, **kwargs)
            request_cancel(settings.db_path, job_id)
            return result

        monkeypatch.setattr(ocr_mod, "_ocr_single_page", slow_then_cancel)

        assert run_once(settings) == job_id
        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "CANCELED"
        assert read_ocr_pages_total(settings.db_path) == 1
