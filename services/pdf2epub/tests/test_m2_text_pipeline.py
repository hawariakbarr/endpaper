from __future__ import annotations

import io
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.epub_builder import default_epubcheck_jar, validate_epub_with_epubcheck
from app.main import create_app
from app.worker import run_once
from tests.fixtures import create_encrypted_pdf, create_text_pdf


def make_real_settings(tmp_path: Path, **overrides: object) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="real",
        enable_epubcheck=True,
        **overrides,
    )


def test_text_pdf_e2e_produces_valid_epub3_with_nav_and_cover(tmp_path: Path) -> None:
    pdf_path = create_text_pdf(tmp_path / "novel.pdf", num_chapters=3)
    settings = make_real_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("novel.pdf", f, "application/pdf")},
                data={"mode": "auto", "lang": "eng"},
            )
        assert resp.status_code == 202
        job_id = resp.json()["job_id"]

        assert run_once(settings) == job_id

        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "DONE"
        assert st["detected_type"] == "TEXT"
        assert st["pages"] == 3

        dl = client.get(f"/v1/jobs/{job_id}/result")
        assert dl.status_code == 200
        assert dl.headers["content-type"] == "application/epub+zip"

        out_file = tmp_path / "downloaded.epub"
        out_file.write_bytes(dl.content)

        # Verify EPUBCheck 0 errors
        assert validate_epub_with_epubcheck(out_file, epubcheck_jar=default_epubcheck_jar()) == []

        with zipfile.ZipFile(out_file, "r") as zf:
            names = set(zf.namelist())
            nav_name = next(n for n in names if n.endswith("nav.xhtml"))
            nav_html = zf.read(nav_name).decode("utf-8")
            assert nav_html.count("chap_") >= 3
            assert any("cover.jpg" in n for n in names)
            all_xhtml = "\n".join(
                zf.read(n).decode("utf-8") for n in names if n.endswith(".xhtml")
            )
            assert "Mila's sample digital book" in all_xhtml


def test_upload_rejects_encrypted_pdf_with_422(tmp_path: Path) -> None:
    enc_path = create_encrypted_pdf(tmp_path / "locked.pdf")
    settings = make_real_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with enc_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("locked.pdf", f, "application/pdf")},
            )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "ENCRYPTED_PDF"


def test_upload_rejects_too_many_pages_with_422(tmp_path: Path) -> None:
    pdf_path = create_text_pdf(tmp_path / "three.pdf", num_chapters=3)
    settings = make_real_settings(tmp_path, max_pages=2)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("three.pdf", f, "application/pdf")},
            )
        assert resp.status_code == 422
        assert resp.json()["error"]["code"] == "TOO_MANY_PAGES"
