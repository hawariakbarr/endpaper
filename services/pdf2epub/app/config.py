from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_host: str = "127.0.0.1"
    app_port: int = 8080
    data_dir: Path = Field(
        default_factory=lambda: Path(__file__).resolve().parent.parent / "data"
    )
    pdf2epub_api_key: str = ""

    max_upload_mb: int = 300
    max_pages: int = 2000
    job_timeout_sec: int = 3600
    page_timeout_sec: int = 120

    ocr_dpi: int = 300
    ocr_lang: str = "eng"
    ocr_threads: int = 2

    enable_epubcheck: bool = True
    epubcheck_text_only: bool = True

    retention_hours: int = 24
    min_free_disk_gb: float = 5.0
    ready_min_free_disk_gb: float = 2.0

    log_level: str = "INFO"
    worker_poll_interval_sec: float = 2.0
    worker_heartbeat_interval_sec: float = 10.0
    stale_claim_minutes: int = 10

    pipeline_backend: Literal["stub", "real"] = "real"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    @property
    def inbox_dir(self) -> Path:
        return self.data_dir / "inbox"

    @property
    def out_dir(self) -> Path:
        return self.data_dir / "out"

    @property
    def work_dir(self) -> Path:
        return self.data_dir / "work"

    @property
    def logs_dir(self) -> Path:
        return self.data_dir / "logs"

    @property
    def heartbeat_path(self) -> Path:
        return self.data_dir / "worker_heartbeat.json"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
