from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    mode TEXT NOT NULL,
    detected_type TEXT,
    lang TEXT NOT NULL DEFAULT 'eng',
    title TEXT,
    author TEXT,
    filename TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT,
    pages INTEGER,
    probe_score REAL,
    has_fonts INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    progress_phase TEXT,
    progress_current INTEGER NOT NULL DEFAULT 0,
    progress_total INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    claimed_at TEXT,
    started_at TEXT,
    finished_at TEXT,
    retry_after TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_sha256 ON jobs(sha256, mode, lang, created_at);

CREATE TABLE IF NOT EXISTS worker_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def utc_now_ts() -> float:
    return datetime.now(timezone.utc).timestamp()


def parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    return datetime.fromisoformat(raw)


def connect_db(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=5.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db(db_path: Path) -> None:
    conn = connect_db(db_path)
    try:
        conn.executescript(SCHEMA_DDL)
    finally:
        conn.close()


@contextmanager
def db_session(db_path: Path) -> Iterator[sqlite3.Connection]:
    conn = connect_db(db_path)
    try:
        yield conn
    finally:
        conn.close()


def write_worker_heartbeat(
    db_path: Path,
    heartbeat_path: Path,
    *,
    ts: float | None = None,
) -> float:
    now_ts = ts if ts is not None else utc_now_ts()
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO worker_meta (key, value) VALUES ('heartbeat_ts', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (str(now_ts),),
        )
    heartbeat_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = heartbeat_path.with_suffix(".json.tmp")
    tmp_path.write_text(
        json.dumps({"heartbeat_ts": now_ts, "pid": os.getpid()}),
        encoding="utf-8",
    )
    os.replace(tmp_path, heartbeat_path)
    return now_ts


def read_worker_heartbeat_ts(db_path: Path, heartbeat_path: Path) -> float | None:
    if heartbeat_path.is_file():
        try:
            data = json.loads(heartbeat_path.read_text(encoding="utf-8"))
            val = float(data["heartbeat_ts"])
            if val > 0:
                return val
        except (ValueError, KeyError, OSError):
            pass

    if not db_path.is_file():
        return None
    with db_session(db_path) as conn:
        row = conn.execute(
            "SELECT value FROM worker_meta WHERE key = 'heartbeat_ts'"
        ).fetchone()
        if not row:
            return None
        try:
            return float(row["value"])
        except ValueError:
            return None


def increment_ocr_pages_total(db_path: Path, delta: int = 1) -> int:
    with db_session(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT value FROM worker_meta WHERE key = 'ocr_pages_total'"
        ).fetchone()
        current = int(row["value"]) if row else 0
        updated = current + delta
        conn.execute(
            """
            INSERT INTO worker_meta (key, value) VALUES ('ocr_pages_total', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (str(updated),),
        )
        conn.execute("COMMIT")
        return updated


def read_ocr_pages_total(db_path: Path) -> int:
    if not db_path.is_file():
        return 0
    with db_session(db_path) as conn:
        row = conn.execute(
            "SELECT value FROM worker_meta WHERE key = 'ocr_pages_total'"
        ).fetchone()
        if not row:
            return 0
        try:
            return int(row["value"])
        except ValueError:
            return 0
