# PDF-to-EPUB service health

PDF-to-EPUB service health checks that the local `pdf2epub` FastAPI server (`127.0.0.1:8080`) and its serial conversion worker (`pdf2epub-worker.service`) are active, have a fresh worker heartbeat, and have free disk space.

## Sub-features

- `pdf2epub-readyz` verifies `GET http://127.0.0.1:8080/readyz` returns HTTP `200` with JSON fields `status` (`"ready"`), `worker_heartbeat_age_sec`, `disk_free_gb`, and `detail` (`null` on `200`, error string on `503`).
- `pdf2epub-unit-suite` verifies PDF classification, garbled-font OCR routing, chapter assembly, and EPUBCheck validation via `pytest`.

## How to get to it (user POV)

- Attach or open a PDF book in Endpaper's built-in reader and click **Convert to EPUB** (or upload a PDF with auto-convert enabled).
- Operators check service readiness via `http://127.0.0.1:8080/readyz`.

## Driving it with verify-endpaper

Preconditions:

- `pdf2epub-api.service` and `pdf2epub-worker.service` are running on localhost port `8080`.
- An isolated verification run (`launch`) has been initialized so evidence writes under `/tmp/endpaper-verify-evidence/$RUN_ID/pdf2epub-health/`.

- **Drive readiness check.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature pdf2epub-health`. Output shows `"ok": true`, HTTP `200`, and writes `/tmp/endpaper-verify-evidence/$RUN_ID/pdf2epub-health/readyz.json` with `body` as the raw JSON string containing `status`, `worker_heartbeat_age_sec`, `disk_free_gb`, and `detail`.
- **Run Python pipeline verification (optional full conversion proof).** Run `cd services/pdf2epub && .venv/bin/pytest -v`. All tests (including OCR, garbled-font detection, and EPUBCheck validation) exit `0`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`.

## Gotchas

- `pdf2epub-health` is read-only against the live localhost `127.0.0.1:8080/readyz` endpoint; it does not enqueue conversion jobs against production `.data/ebooks/`.
- Worker heartbeat intervals depend on state: idle poll writes every `2.0s`, active job heartbeat ticks every `10.0s`, the stale cutoff is `120.0s`, and systemd post-crash restart waits `RestartSec=5`.
- After editing `services/pdf2epub/app/**/*.py`, restart both `pdf2epub-api.service` and `pdf2epub-worker.service` before verifying live conversion behavior.
