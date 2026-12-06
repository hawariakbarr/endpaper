from __future__ import annotations

from prometheus_client import CollectorRegistry, Gauge, Histogram, generate_latest

from app.config import Settings
from app.db import read_ocr_pages_total, read_worker_heartbeat_ts
from app.queue import count_jobs_by_state, list_completed_durations_sec
from app.storage import get_free_disk_bytes


def render_prometheus_metrics(settings: Settings) -> bytes:
    """Build a fresh Prometheus snapshot directly from SQLite and host stats."""
    registry = CollectorRegistry()

    jobs_total = Gauge(
        "jobs_total",
        "Total jobs grouped by current state",
        ["state"],
        registry=registry,
    )
    for state_name, count in count_jobs_by_state(settings.db_path).items():
        jobs_total.labels(state=state_name).set(count)

    duration_hist = Histogram(
        "job_duration_seconds",
        "Observed duration of finished jobs in seconds",
        buckets=(1, 5, 15, 30, 60, 120, 300, 600, 1200, 3600),
        registry=registry,
    )
    for sec in list_completed_durations_sec(settings.db_path):
        duration_hist.observe(sec)

    ocr_pages = Gauge(
        "ocr_pages_total",
        "Cumulative OCR pages processed by worker",
        registry=registry,
    )
    ocr_pages.set(read_ocr_pages_total(settings.db_path))

    disk_free = Gauge(
        "disk_free_bytes",
        "Free bytes available on DATA_DIR filesystem",
        registry=registry,
    )
    disk_free.set(get_free_disk_bytes(settings.data_dir))

    hb_gauge = Gauge(
        "worker_heartbeat_timestamp",
        "Unix timestamp of the latest worker heartbeat",
        registry=registry,
    )
    hb_ts = read_worker_heartbeat_ts(settings.db_path, settings.heartbeat_path)
    hb_gauge.set(hb_ts or 0.0)

    return generate_latest(registry)
