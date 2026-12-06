from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.db import db_session, parse_iso, utc_now_iso
from app.models import (
    ACTIVE_STATES,
    ALLOWED_TRANSITIONS,
    DetectedType,
    ErrorCode,
    JobMode,
    JobRecord,
    JobState,
    TERMINAL_STATES,
)


def _row_to_job(row: sqlite3.Row) -> JobRecord:
    return JobRecord(
        id=row["id"],
        state=JobState(row["state"]),
        mode=JobMode(row["mode"]),
        detected_type=DetectedType(row["detected_type"]) if row["detected_type"] else None,
        lang=row["lang"],
        title=row["title"],
        author=row["author"],
        filename=row["filename"],
        size_bytes=row["size_bytes"],
        sha256=row["sha256"],
        pages=row["pages"],
        probe_score=row["probe_score"],
        has_fonts=row["has_fonts"],
        attempts=row["attempts"],
        cancel_requested=bool(row["cancel_requested"]),
        progress_phase=row["progress_phase"],
        progress_current=row["progress_current"],
        progress_total=row["progress_total"],
        error_code=row["error_code"],
        error_message=row["error_message"],
        created_at=row["created_at"],
        claimed_at=row["claimed_at"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        retry_after=row["retry_after"],
    )


def find_dedupe_job(
    db_path: Path,
    *,
    sha256: str,
    mode: JobMode,
    lang: str,
) -> JobRecord | None:
    with db_session(db_path) as conn:
        row = conn.execute(
            """
            SELECT * FROM jobs
            WHERE sha256 = ? AND mode = ? AND lang = ?
              AND state NOT IN ('FAILED', 'CANCELED')
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (sha256, mode.value, lang),
        ).fetchone()
        return _row_to_job(row) if row else None


def enqueue_job(
    db_path: Path,
    *,
    job_id: str,
    mode: JobMode,
    lang: str,
    filename: str,
    size_bytes: int,
    sha256: str,
    title: str | None = None,
    author: str | None = None,
) -> JobRecord:
    now = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO jobs (
                id, state, mode, lang, title, author, filename, size_bytes,
                sha256, attempts, cancel_requested, progress_phase,
                progress_current, progress_total, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'queued', 0, 0, ?)
            """,
            (
                job_id,
                JobState.QUEUED.value,
                mode.value,
                lang,
                title,
                author,
                filename,
                size_bytes,
                sha256,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        assert row is not None
        return _row_to_job(row)


def get_job(db_path: Path, job_id: str) -> JobRecord | None:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return _row_to_job(row) if row else None


def claim_next_job(db_path: Path) -> JobRecord | None:
    """Atomically claim the oldest runnable QUEUED job and transition to CLASSIFYING."""
    now = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """
            SELECT * FROM jobs
            WHERE state = 'QUEUED'
              AND (retry_after IS NULL OR retry_after <= ?)
            ORDER BY created_at ASC
            LIMIT 1
            """,
            (now,),
        ).fetchone()
        if not row:
            conn.execute("COMMIT")
            return None

        if row["cancel_requested"]:
            conn.execute(
                """
                UPDATE jobs
                SET state = 'CANCELED', finished_at = ?, progress_phase = 'canceled'
                WHERE id = ?
                """,
                (now, row["id"]),
            )
            conn.execute("COMMIT")
            return None

        started_at = row["started_at"] or now
        conn.execute(
            """
            UPDATE jobs
            SET state = 'CLASSIFYING',
                claimed_at = ?,
                started_at = ?,
                progress_phase = 'classifying',
                error_code = NULL,
                error_message = NULL
            WHERE id = ?
            """,
            (now, started_at, row["id"]),
        )
        updated = conn.execute(
            "SELECT * FROM jobs WHERE id = ?", (row["id"],)
        ).fetchone()
        conn.execute("COMMIT")
        assert updated is not None
        return _row_to_job(updated)


def set_state(
    db_path: Path,
    job_id: str,
    new_state: JobState,
    *,
    progress_phase: str | None = None,
    detected_type: DetectedType | None = None,
    pages: int | None = None,
    probe_score: float | None = None,
    has_fonts: int | None = None,
    error_code: str | None = None,
    error_message: str | None = None,
    retry_after: str | None = None,
    increment_attempts: bool = False,
) -> JobRecord:
    now = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            conn.execute("ROLLBACK")
            raise KeyError(f"Job not found: {job_id}")

        current = JobState(row["state"])
        if current != new_state and new_state not in ALLOWED_TRANSITIONS[current]:
            conn.execute("ROLLBACK")
            raise ValueError(f"Invalid job state transition: {current} -> {new_state}")

        sets: list[str] = ["state = ?"]
        vals: list[Any] = [new_state.value]

        if progress_phase is not None:
            sets.append("progress_phase = ?")
            vals.append(progress_phase)
        if detected_type is not None:
            sets.append("detected_type = ?")
            vals.append(detected_type.value)
        if pages is not None:
            sets.append("pages = ?")
            vals.append(pages)
        if probe_score is not None:
            sets.append("probe_score = ?")
            vals.append(probe_score)
        if has_fonts is not None:
            sets.append("has_fonts = ?")
            vals.append(has_fonts)
        if error_code is not None:
            sets.append("error_code = ?")
            vals.append(error_code)
        if error_message is not None:
            sets.append("error_message = ?")
            vals.append(error_message)
        if retry_after is not None:
            sets.append("retry_after = ?")
            vals.append(retry_after)
        if increment_attempts:
            sets.append("attempts = attempts + 1")
        if new_state == JobState.QUEUED:
            sets.append("claimed_at = NULL")
        if new_state in TERMINAL_STATES:
            sets.append("finished_at = ?")
            vals.append(now)

        vals.append(job_id)
        conn.execute(f"UPDATE jobs SET {', '.join(sets)} WHERE id = ?", vals)
        updated = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        conn.execute("COMMIT")
        assert updated is not None
        return _row_to_job(updated)


def update_progress(
    db_path: Path,
    job_id: str,
    *,
    phase: str,
    current: int,
    total: int,
) -> None:
    with db_session(db_path) as conn:
        conn.execute(
            """
            UPDATE jobs
            SET progress_phase = ?, progress_current = ?, progress_total = ?
            WHERE id = ?
            """,
            (phase, current, total, job_id),
        )


def is_cancel_requested(db_path: Path, job_id: str) -> bool:
    with db_session(db_path) as conn:
        row = conn.execute(
            "SELECT cancel_requested, state FROM jobs WHERE id = ?", (job_id,)
        ).fetchone()
        if not row:
            return True
        return bool(row["cancel_requested"]) or row["state"] == JobState.CANCELED.value


def request_cancel(db_path: Path, job_id: str) -> JobRecord | None:
    now = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            conn.execute("COMMIT")
            return None

        state = JobState(row["state"])
        if state == JobState.QUEUED:
            conn.execute(
                """
                UPDATE jobs
                SET state = 'CANCELED', cancel_requested = 1,
                    progress_phase = 'canceled', finished_at = ?
                WHERE id = ?
                """,
                (now, job_id),
            )
        elif state in ACTIVE_STATES:
            conn.execute(
                "UPDATE jobs SET cancel_requested = 1 WHERE id = ?",
                (job_id,),
            )

        updated = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        conn.execute("COMMIT")
        assert updated is not None
        return _row_to_job(updated)


def recover_stale_jobs(
    db_path: Path,
    *,
    stale_after_minutes: int = 10,
    max_retries: int = 2,
    now_dt: datetime | None = None,
) -> list[str]:
    """Reset stale in-flight jobs on worker startup; fail those past max_retries."""
    now = now_dt or datetime.now(timezone.utc)
    cutoff = now - timedelta(minutes=stale_after_minutes)
    recovered_ids: list[str] = []

    with db_session(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            """
            SELECT * FROM jobs
            WHERE state IN ('CLASSIFYING', 'PROCESSING', 'BUILDING', 'VALIDATING')
            """
        ).fetchall()

        for row in rows:
            claimed = parse_iso(row["claimed_at"])
            if claimed is None or claimed <= cutoff:
                new_attempts = int(row["attempts"]) + 1
                if new_attempts > max_retries:
                    conn.execute(
                        """
                        UPDATE jobs
                        SET state = 'FAILED',
                            attempts = ?,
                            error_code = ?,
                            error_message = ?,
                            progress_phase = 'failed',
                            finished_at = ?
                        WHERE id = ?
                        """,
                        (
                            new_attempts,
                            ErrorCode.WORKER_CRASH.value,
                            "Worker crashed repeatedly while processing job.",
                            now.isoformat(),
                            row["id"],
                        ),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE jobs
                        SET state = 'QUEUED',
                            attempts = ?,
                            claimed_at = NULL,
                            progress_phase = 'queued',
                            error_code = NULL,
                            error_message = NULL
                        WHERE id = ?
                        """,
                        (new_attempts, row["id"]),
                    )
                recovered_ids.append(row["id"])

        conn.execute("COMMIT")

    return recovered_ids


def count_jobs_by_state(db_path: Path) -> dict[str, int]:
    counts = {state.value: 0 for state in JobState}
    if not db_path.is_file():
        return counts
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT state, COUNT(*) AS cnt FROM jobs GROUP BY state"
        ).fetchall()
        for row in rows:
            counts[row["state"]] = int(row["cnt"])
    return counts


def list_completed_durations_sec(db_path: Path) -> list[float]:
    if not db_path.is_file():
        return []
    durations: list[float] = []
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT started_at, finished_at FROM jobs
            WHERE started_at IS NOT NULL AND finished_at IS NOT NULL
              AND state IN ('DONE', 'FAILED', 'CANCELED')
            """
        ).fetchall()
        for row in rows:
            start = parse_iso(row["started_at"])
            end = parse_iso(row["finished_at"])
            if start and end:
                delta = (end - start).total_seconds()
                if delta >= 0:
                    durations.append(delta)
    return durations
