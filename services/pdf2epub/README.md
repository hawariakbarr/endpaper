# pdf2epub (Ex Libris, Mila Local Conversion Engine)

Self-hosted Python 3.12 HTTP service converting PDFs into EPUB 3 files on a shared CPU-only Linux VPS (2 vCPU, 3.6 GiB RAM, no GPU, zero external daemons).

## Quick Install (Ubuntu 24.04 / Debian 12)

```bash
cd /opt/ex-libris-mila/services/pdf2epub
bash scripts/install.sh            # leaves existing swap untouched
# Optional: bash scripts/install.sh --add-swap
```

Smoke test after install:

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
curl -fsS -F "file=@sample.pdf" http://127.0.0.1:8080/v1/jobs
```

## API Endpoints

| Method & Path | Description |
| --- | --- |
| `POST /v1/jobs` | Multipart upload (`file`, `mode=auto\|text\|ocr\|image`, `lang=eng`, `title?`, `author?`, `dedupe=false`) → `202` |
| `GET /v1/jobs/{id}` | Job state, `detected_type`, `progress {phase, current, total}`, `pages`, `download_url`, `error` |
| `GET /v1/jobs/{id}/result` | `200 application/epub+zip` (`409` if not `DONE`, `404` if missing) |
| `DELETE /v1/jobs/{id}` | `202` cancel queued or active job |
| `GET /healthz` | Liveness probe (`200 {"status":"ok"}`) |
| `GET /readyz` | Readiness probe (`200` iff worker heartbeat < 120s and free disk > `READY_MIN_FREE_DISK_GB`) |
| `GET /metrics` | Prometheus metrics (`jobs_total`, `job_duration_seconds`, `ocr_pages_total`, `disk_free_bytes`, `worker_heartbeat_timestamp`) |

When `PDF2EPUB_API_KEY` is non-empty, all `/v1/*` routes require `Authorization: Bearer <key>` (returns `401` otherwise).

## Error Codes

| HTTP | `error.code` | Retryable | Meaning |
| --- | --- | --- | --- |
| `401` | — | No | Missing or invalid Bearer token |
| `413` | `INVALID_PDF` | No | File exceeds `MAX_UPLOAD_MB` |
| `422` | `INVALID_PDF` | No | Missing `%PDF-` header or corrupt structure |
| `422` | `ENCRYPTED_PDF` | No | Password-protected or DRM-encrypted PDF |
| `422` | `TOO_MANY_PAGES` | No | Page count exceeds `MAX_PAGES` |
| `507` | `DISK_FULL` | No | Free disk below `MIN_FREE_DISK_GB` |
| job `FAILED` | `VALIDATION_FAILED` | No | `epubcheck` reported errors on TEXT EPUB |
| job `QUEUED`/`FAILED` | `DISK_IO` | Yes (2x: 30s, 120s) | Filesystem read/write failure |
| job `QUEUED`/`FAILED` | `SUBPROCESS_TIMEOUT` | Yes (2x: 30s, 120s) | Subprocess exceeded timeout |
| job `QUEUED`/`FAILED` | `WORKER_CRASH` | Yes (2x: 30s, 120s) | Stale claim recovered after worker crash |

## Environment Variables (`.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `APP_HOST` | `127.0.0.1` | Bind host for uvicorn |
| `APP_PORT` | `8080` | Bind port for uvicorn |
| `DATA_DIR` | `./data` | Root directory for SQLite DB, inbox, out, work, logs |
| `PDF2EPUB_API_KEY` | `""` | Optional static Bearer token for `/v1/*` routes |
| `MAX_UPLOAD_MB` | `300` | Maximum upload size in MiB |
| `MAX_PAGES` | `2000` | Maximum PDF page count |
| `JOB_TIMEOUT_SEC` | `3600` | Job-level timeout in seconds |
| `PAGE_TIMEOUT_SEC` | `120` | Per-page Poppler/Tesseract timeout in seconds |
| `OCR_DPI` | `300` | Rasterization DPI for scanned OCR pages |
| `OCR_LANG` | `eng` | Default Tesseract language (`eng`, `ind`, `eng+ind`) |
| `OCR_THREADS` | `2` | Passed via `OMP_THREAD_LIMIT` to Tesseract |
| `ENABLE_EPUBCHECK` | `true` | Validate EPUB 3 using `lib/epubcheck.jar` |
| `EPUBCHECK_TEXT_ONLY` | `true` | Restrict `epubcheck` gate to TEXT pipeline |
| `RETENTION_HOURS` | `24` | Auto-purge inbox/out artifacts after N hours |
| `MIN_FREE_DISK_GB` | `5.0` | Reject new uploads below this free disk threshold |
| `READY_MIN_FREE_DISK_GB` | `2.0` | `/readyz` fails below this free disk threshold |
| `LOG_LEVEL` | `INFO` | Structured JSON log level |
| `WORKER_POLL_INTERVAL_SEC` | `2.0` | Queue poll sleep interval when idle |
| `WORKER_HEARTBEAT_INTERVAL_SEC` | `10.0` | Worker heartbeat write interval |
| `STALE_CLAIM_MINUTES` | `10` | Recovery threshold for stuck active jobs on worker boot |
| `PIPELINE_BACKEND` | `real` | `real` (production pipelines) or `stub` (M1 testing) |

## Operations Runbook

- **Inspect queue**: `sqlite3 data/app.db "SELECT id, state, mode, progress_current, progress_total, error_code FROM jobs ORDER BY created_at DESC LIMIT 20;"`
- **Tail logs**: `journalctl -u pdf2epub-api -u pdf2epub-worker -f` or `tail -f data/logs/worker.log`
- **Manual cleanup sweep**: `.venv/bin/python -m app.cleanup`
- **Change OCR language**: install pack (`sudo apt install tesseract-ocr-<lang>`) and pass `-F lang=eng+ind` or set `OCR_LANG=eng+ind` in `.env`
- **Tune OCR speed / RAM**: lower `OCR_DPI=200` in `.env` and restart `sudo systemctl restart pdf2epub-worker.service`
- **Run tests**: `.venv/bin/pytest -v`
