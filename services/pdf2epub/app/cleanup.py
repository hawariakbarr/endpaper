from __future__ import annotations

import logging
import shutil
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.config import Settings, get_settings
from app.db import db_session, init_db, parse_iso
from app.logging_util import configure_logging, log_job
from app.models import ACTIVE_STATES, TERMINAL_STATES
from app.storage import ensure_data_dirs, inbox_pdf_path, output_epub_path

logger = logging.getLogger("pdf2epub.cleanup")


@dataclass(frozen=True)
class CleanupReport:
    purged_jobs: int
    removed_files: int
    removed_orphan_work_dirs: int


def run_cleanup(
    settings: Settings,
    *,
    now_dt: datetime | None = None,
) -> CleanupReport:
    ensure_data_dirs(settings)
    init_db(settings.db_path)

    now = now_dt or datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=settings.retention_hours)

    purged_jobs = 0
    removed_files = 0
    removed_orphans = 0

    active_state_names = tuple(s.value for s in ACTIVE_STATES)
    terminal_state_names = tuple(s.value for s in TERMINAL_STATES)

    with db_session(settings.db_path) as conn:
        active_rows = conn.execute(
            f"SELECT id FROM jobs WHERE state IN ({','.join('?' for _ in active_state_names)})",
            active_state_names,
        ).fetchall()
        active_ids = {str(r["id"]) for r in active_rows}

        term_rows = conn.execute(
            f"""
            SELECT id, finished_at, created_at FROM jobs
            WHERE state IN ({','.join('?' for _ in terminal_state_names)})
            """,
            terminal_state_names,
        ).fetchall()

        for row in term_rows:
            job_id = str(row["id"])
            ref_time = parse_iso(row["finished_at"]) or parse_iso(row["created_at"])
            if ref_time is None or ref_time > cutoff:
                continue

            deleted_any = False
            for path in (
                inbox_pdf_path(settings, job_id),
                output_epub_path(settings, job_id),
            ):
                if path.is_file():
                    path.unlink(missing_ok=True)
                    removed_files += 1
                    deleted_any = True

            if deleted_any:
                purged_jobs += 1
                log_job(
                    logger,
                    logging.INFO,
                    "Purged expired job artifacts",
                    job_id=job_id,
                )

    if settings.work_dir.is_dir():
        for entry in settings.work_dir.iterdir():
            if not entry.is_dir():
                continue
            if entry.name not in active_ids:
                shutil.rmtree(entry, ignore_errors=True)
                removed_orphans += 1
                log_job(
                    logger,
                    logging.INFO,
                    "Removed orphan work directory",
                    job_id=entry.name,
                )

    return CleanupReport(
        purged_jobs=purged_jobs,
        removed_files=removed_files,
        removed_orphan_work_dirs=removed_orphans,
    )


def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level, settings.logs_dir / "cleanup.log")
    report = run_cleanup(settings)
    log_job(
        logger,
        logging.INFO,
        "Cleanup sweep finished",
        purged_jobs=report.purged_jobs,
        removed_files=report.removed_files,
        removed_orphan_work_dirs=report.removed_orphan_work_dirs,
    )


if __name__ == "__main__":
    main()
