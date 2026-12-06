from __future__ import annotations

import logging
import secrets
import uuid
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse, JSONResponse

from app.classifier import (
    EncryptedPdfError,
    InvalidPdfStructureError,
    probe_pdf_info,
)
from app.config import Settings, get_settings
from app.db import init_db, read_worker_heartbeat_ts, utc_now_ts
from app.logging_util import configure_logging, log_job
from app.metrics import render_prometheus_metrics
from app.models import (
    CancelJobResponse,
    ErrorCode,
    HealthResponse,
    JobCreateResponse,
    JobMode,
    JobState,
    JobStatusResponse,
    ReadyResponse,
    to_job_status_response,
)
from app.queue import enqueue_job, find_dedupe_job, get_job, request_cancel
from app.storage import (
    DiskFullError,
    InvalidPdfError,
    UploadTooLargeError,
    check_min_free_disk,
    ensure_data_dirs,
    get_free_disk_gb,
    output_epub_path,
    sanitize_download_filename,
    stream_upload_to_inbox,
)

logger = logging.getLogger("pdf2epub.api")

HEARTBEAT_STALE_SEC = 120.0


def _error_response(status_code: int, code: ErrorCode, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": {"code": code.value, "message": message}},
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        ensure_data_dirs(cfg)
        configure_logging(cfg.log_level, cfg.logs_dir / "api.log")
        init_db(cfg.db_path)
        log_job(logger, logging.INFO, "API service ready", data_dir=str(cfg.data_dir))
        yield

    app = FastAPI(title="pdf2epub", version="0.1.0", lifespan=lifespan)
    app.state.settings = cfg

    LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost", "testclient"})

    def verify_api_key(
        request: Request,
        authorization: Annotated[str | None, Header()] = None,
    ) -> None:
        expected = cfg.pdf2epub_api_key.strip()
        if not expected:
            client_host = request.client.host if request.client else ""
            if cfg.app_host in LOOPBACK_HOSTS and client_host in LOOPBACK_HOSTS:
                return
            raise HTTPException(
                status_code=401,
                detail="PDF2EPUB_API_KEY is required for non-loopback access.",
            )
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Missing or invalid Bearer token.")
        supplied = authorization[7:].strip()
        if not secrets.compare_digest(supplied, expected):
            raise HTTPException(status_code=401, detail="Invalid API key.")

    @app.get("/healthz", response_model=HealthResponse)
    def healthz() -> HealthResponse:
        return HealthResponse(status="ok")

    @app.get("/readyz", response_model=ReadyResponse)
    def readyz() -> Response:
        free_gb = round(get_free_disk_gb(cfg.data_dir), 3)
        hb_ts = read_worker_heartbeat_ts(cfg.db_path, cfg.heartbeat_path)
        hb_age = round(max(0.0, utc_now_ts() - hb_ts), 2) if hb_ts is not None else None

        reasons: list[str] = []
        if hb_age is None:
            reasons.append("worker heartbeat missing")
        elif hb_age >= HEARTBEAT_STALE_SEC:
            reasons.append(f"worker heartbeat stale ({hb_age:.1f}s)")
        if free_gb <= cfg.ready_min_free_disk_gb:
            reasons.append(
                f"free disk {free_gb:.2f} GB <= {cfg.ready_min_free_disk_gb:.2f} GB"
            )

        if reasons:
            payload = ReadyResponse(
                status="not_ready",
                worker_heartbeat_age_sec=hb_age,
                disk_free_gb=free_gb,
                detail="; ".join(reasons),
            )
            return JSONResponse(status_code=503, content=payload.model_dump())

        payload = ReadyResponse(
            status="ready",
            worker_heartbeat_age_sec=hb_age,
            disk_free_gb=free_gb,
        )
        return JSONResponse(status_code=200, content=payload.model_dump())

    @app.get("/metrics")
    def metrics() -> Response:
        return Response(
            content=render_prometheus_metrics(cfg),
            media_type="text/plain; version=0.0.4; charset=utf-8",
        )

    @app.post(
        "/v1/jobs",
        status_code=202,
        response_model=JobCreateResponse,
        dependencies=[Depends(verify_api_key)],
    )
    def create_job(
        file: Annotated[UploadFile, File(...)],
        mode: Annotated[JobMode, Form()] = JobMode.AUTO,
        lang: Annotated[str, Form()] = "eng",
        title: Annotated[str | None, Form()] = None,
        author: Annotated[str | None, Form()] = None,
        dedupe_form: Annotated[bool, Form(alias="dedupe")] = False,
        dedupe_query: Annotated[bool, Query(alias="dedupe")] = False,
    ) -> Response:
        try:
            check_min_free_disk(cfg)
        except DiskFullError as exc:
            return _error_response(507, ErrorCode.DISK_FULL, str(exc))

        job_id = str(uuid.uuid4())
        filename = (file.filename or "upload.pdf").strip() or "upload.pdf"
        clean_lang = (lang or cfg.ocr_lang).strip() or cfg.ocr_lang

        try:
            stored_path, size_bytes, digest = stream_upload_to_inbox(
                file.file, cfg, job_id
            )
        except UploadTooLargeError as exc:
            return _error_response(413, ErrorCode.INVALID_PDF, str(exc))
        except InvalidPdfError as exc:
            return _error_response(422, ErrorCode.INVALID_PDF, str(exc))
        finally:
            file.file.close()

        if cfg.pipeline_backend == "real":
            try:
                info = probe_pdf_info(stored_path, timeout_sec=15.0)
            except EncryptedPdfError as exc:
                stored_path.unlink(missing_ok=True)
                return _error_response(422, ErrorCode.ENCRYPTED_PDF, str(exc))
            except InvalidPdfStructureError as exc:
                stored_path.unlink(missing_ok=True)
                return _error_response(422, ErrorCode.INVALID_PDF, str(exc))

            if info.pages > cfg.max_pages:
                stored_path.unlink(missing_ok=True)
                return _error_response(
                    422,
                    ErrorCode.TOO_MANY_PAGES,
                    f"PDF has {info.pages} pages, exceeding MAX_PAGES ({cfg.max_pages}).",
                )

        if dedupe_form or dedupe_query:
            existing = find_dedupe_job(
                cfg.db_path, sha256=digest, mode=mode, lang=clean_lang
            )
            if existing is not None:
                stored_path.unlink(missing_ok=True)
                log_job(
                    logger,
                    logging.INFO,
                    "Deduplicated upload to existing job",
                    job_id=existing.id,
                )
                return JSONResponse(
                    status_code=202,
                    content=JobCreateResponse(
                        job_id=existing.id,
                        state=existing.state,
                        detected_type=existing.detected_type,
                    ).model_dump(),
                )

        job = enqueue_job(
            cfg.db_path,
            job_id=job_id,
            mode=mode,
            lang=clean_lang,
            filename=filename,
            size_bytes=size_bytes,
            sha256=digest,
            title=title.strip() if title and title.strip() else None,
            author=author.strip() if author and author.strip() else None,
        )
        log_job(
            logger,
            logging.INFO,
            "Enqueued PDF conversion job",
            job_id=job.id,
            size_bytes=size_bytes,
            mode=mode.value,
        )
        return JSONResponse(
            status_code=202,
            content=JobCreateResponse(
                job_id=job.id,
                state=job.state,
                detected_type=job.detected_type,
            ).model_dump(),
        )

    @app.get(
        "/v1/jobs/{job_id}",
        response_model=JobStatusResponse,
        dependencies=[Depends(verify_api_key)],
    )
    def read_job(job_id: str) -> JobStatusResponse:
        job = get_job(cfg.db_path, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        return to_job_status_response(job)

    @app.get(
        "/v1/jobs/{job_id}/result",
        dependencies=[Depends(verify_api_key)],
    )
    def download_result(job_id: str) -> Response:
        job = get_job(cfg.db_path, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        if job.state != JobState.DONE:
            raise HTTPException(
                status_code=409,
                detail=f"Job result not ready (state={job.state.value}).",
            )
        epub_path = output_epub_path(cfg, job.id)
        if not epub_path.is_file():
            raise HTTPException(status_code=404, detail="Result EPUB file missing.")

        download_name = sanitize_download_filename(job.title or job.filename, job.id)
        return FileResponse(
            path=epub_path,
            media_type="application/epub+zip",
            filename=download_name,
        )

    @app.delete(
        "/v1/jobs/{job_id}",
        status_code=202,
        response_model=CancelJobResponse,
        dependencies=[Depends(verify_api_key)],
    )
    def cancel_job(job_id: str) -> CancelJobResponse:
        job = request_cancel(cfg.db_path, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        log_job(
            logger,
            logging.INFO,
            "Cancel requested for job",
            job_id=job.id,
            state=job.state.value,
        )
        return CancelJobResponse(
            job_id=job.id,
            state=job.state,
            cancel_requested=job.cancel_requested,
        )

    return app


app = create_app()
