from __future__ import annotations

import hashlib
import os
import re
import shutil
import uuid
from pathlib import Path
from typing import BinaryIO

from app.config import Settings

PDF_HEADER_RE = re.compile(rb"%PDF-\d\.\d")
DANGEROUS_PREFIX_RE = re.compile(rb"<(?:!doctype|html|script|svg|body|head)\b", re.IGNORECASE)


class DiskFullError(RuntimeError):
    pass


class UploadTooLargeError(ValueError):
    pass


class InvalidPdfError(ValueError):
    pass


def ensure_data_dirs(settings: Settings) -> None:
    for d in (
        settings.data_dir,
        settings.inbox_dir,
        settings.out_dir,
        settings.work_dir,
        settings.logs_dir,
    ):
        d.mkdir(parents=True, exist_ok=True)


def get_free_disk_bytes(path: Path) -> int:
    target = path if path.exists() else path.parent
    while not target.exists() and target != target.parent:
        target = target.parent
    return shutil.disk_usage(target).free


def get_free_disk_gb(path: Path) -> float:
    return get_free_disk_bytes(path) / (1024**3)


def check_min_free_disk(settings: Settings) -> None:
    free_gb = get_free_disk_gb(settings.data_dir)
    if free_gb < settings.min_free_disk_gb:
        raise DiskFullError(
            f"Insufficient free disk space: {free_gb:.2f} GB < {settings.min_free_disk_gb:.2f} GB"
        )


def inbox_pdf_path(settings: Settings, job_id: str) -> Path:
    return settings.inbox_dir / f"{job_id}.pdf"


def output_epub_path(settings: Settings, job_id: str) -> Path:
    return settings.out_dir / f"{job_id}.epub"


def job_work_dir(settings: Settings, job_id: str) -> Path:
    return settings.work_dir / job_id


def atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp_path.write_bytes(data)
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def atomic_move_file(src: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        shutil.copyfile(src, tmp_path)
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def validate_pdf_header(head: bytes) -> None:
    if len(head) < 8:
        raise InvalidPdfError("Uploaded file is too small to be a valid PDF.")
    match = PDF_HEADER_RE.search(head[:1024])
    if not match:
        raise InvalidPdfError("Uploaded file does not contain a valid %PDF- header.")
    prefix = head[: match.start()]
    if DANGEROUS_PREFIX_RE.search(prefix):
        raise InvalidPdfError("Uploaded file has an invalid HTML/script prefix before %PDF-.")


def stream_upload_to_inbox(
    stream: BinaryIO,
    settings: Settings,
    job_id: str,
    *,
    chunk_size: int = 1024 * 1024,
) -> tuple[Path, int, str]:
    """Stream upload directly to disk with size limit, PDF magic check, and SHA-256."""
    ensure_data_dirs(settings)
    target = inbox_pdf_path(settings, job_id)
    tmp_path = target.with_name(f".{job_id}.{uuid.uuid4().hex[:8]}.upload.tmp")
    hasher = hashlib.sha256()
    total = 0
    head_buf = bytearray()
    header_checked = False

    try:
        with tmp_path.open("wb") as out:
            while True:
                chunk = stream.read(chunk_size)
                if not chunk:
                    break
                total += len(chunk)
                if total > settings.max_upload_bytes:
                    raise UploadTooLargeError(
                        f"Upload exceeds MAX_UPLOAD_MB ({settings.max_upload_mb} MB)."
                    )
                if not header_checked:
                    head_buf.extend(chunk)
                    if len(head_buf) >= 1024:
                        validate_pdf_header(bytes(head_buf))
                        header_checked = True
                hasher.update(chunk)
                out.write(chunk)

        if not header_checked:
            validate_pdf_header(bytes(head_buf))

        os.replace(tmp_path, target)
        return target, total, hasher.hexdigest()
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def sanitize_download_filename(raw: str | None, fallback_id: str) -> str:
    base = Path(raw or fallback_id).stem
    clean = re.sub(r"[^A-Za-z0-9._\s-]", "", base).strip()[:120]
    if not clean:
        clean = fallback_id
    return f"{clean}.epub"
