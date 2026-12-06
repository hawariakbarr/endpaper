from __future__ import annotations

import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.cleanup import run_cleanup
from app.config import Settings
from app.db import db_session, init_db, read_ocr_pages_total
from app.main import create_app
from app.storage import ensure_data_dirs, inbox_pdf_path, job_work_dir, output_epub_path
from app.worker import run_once
from tests.fixtures import create_scanned_pdf


def make_m4_settings(tmp_path: Path, **overrides: object) -> Settings:
    return Settings(
        data_dir=tmp_path / "data",
        min_free_disk_gb=0.0,
        ready_min_free_disk_gb=0.0,
        pipeline_backend="real",
        retention_hours=24,
        **overrides,
    )


def test_image_mode_produces_fixed_layout_pre_paginated_epub(tmp_path: Path) -> None:
    pdf_path = create_scanned_pdf(tmp_path / "comic.pdf")
    settings = make_m4_settings(tmp_path)
    app = create_app(settings)

    with TestClient(app) as client:
        with pdf_path.open("rb") as f:
            resp = client.post(
                "/v1/jobs",
                files={"file": ("comic.pdf", f, "application/pdf")},
                data={"mode": "image", "title": "Mila Comic"},
            )
        assert resp.status_code == 202
        job_id = resp.json()["job_id"]

        assert run_once(settings) == job_id
        st = client.get(f"/v1/jobs/{job_id}").json()
        assert st["state"] == "DONE"
        assert st["pages"] == 3
        assert read_ocr_pages_total(settings.db_path) == 0

        dl = client.get(f"/v1/jobs/{job_id}/result")
        assert dl.status_code == 200
        out_file = tmp_path / "comic.epub"
        out_file.write_bytes(dl.content)

        with zipfile.ZipFile(out_file, "r") as zf:
            names = set(zf.namelist())
            opf_name = next(n for n in names if n.endswith(".opf"))
            opf_xml = zf.read(opf_name).decode("utf-8")
            assert "rendition:layout" in opf_xml
            assert "pre-paginated" in opf_xml
            page_xhtmls = [n for n in names if n.endswith(".xhtml") and "page_" in n]
            assert len(page_xhtmls) == 3
            assert any("cover.jpg" in n for n in names)


def test_cleanup_purges_expired_artifacts_and_orphan_work_dirs(tmp_path: Path) -> None:
    settings = make_m4_settings(tmp_path)
    ensure_data_dirs(settings)
    init_db(settings.db_path)

    now = datetime.now(timezone.utc)
    old_ts = (now - timedelta(hours=30)).isoformat()
    fresh_ts = (now - timedelta(hours=2)).isoformat()

    with db_session(settings.db_path) as conn:
        for jid, state, created, finished in [
            ("old-done", "DONE", old_ts, old_ts),
            ("fresh-done", "DONE", fresh_ts, fresh_ts),
            ("active-job", "PROCESSING", fresh_ts, None),
        ]:
            conn.execute(
                """
                INSERT INTO jobs (id, state, mode, lang, filename, size_bytes, created_at, finished_at)
                VALUES (?, ?, 'auto', 'eng', 'a.pdf', 10, ?, ?)
                """,
                (jid, state, created, finished),
            )

    # Create artifacts
    for jid in ("old-done", "fresh-done", "active-job"):
        inbox_pdf_path(settings, jid).write_bytes(b"%PDF-1.4\n")
        output_epub_path(settings, jid).write_bytes(b"PK\x03\x04")

    active_work = job_work_dir(settings, "active-job")
    active_work.mkdir(parents=True)
    (active_work / "tmp.txt").write_text("in-use", encoding="utf-8")

    orphan_work = job_work_dir(settings, "orphan-999")
    orphan_work.mkdir(parents=True)
    (orphan_work / "stale.txt").write_text("orphan", encoding="utf-8")

    report = run_cleanup(settings, now_dt=now)
    assert report.purged_jobs == 1
    assert report.removed_orphan_work_dirs == 1

    assert not inbox_pdf_path(settings, "old-done").exists()
    assert not output_epub_path(settings, "old-done").exists()
    assert inbox_pdf_path(settings, "fresh-done").exists()
    assert output_epub_path(settings, "fresh-done").exists()
    assert active_work.exists()
    assert not orphan_work.exists()
