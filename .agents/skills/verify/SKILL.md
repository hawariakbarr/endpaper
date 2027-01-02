---
name: verify
description: Launch an isolated local Endpaper Next.js web app (and check the local pdf2epub service), drive user-facing browser journeys with Playwright Chromium, verify SQLite persistence, capture screenshots and ARIA snapshots, and tear down cleanly without touching live data on port 3000. Use whenever proving UI, auth, session, catalog, reader, or conversion changes in Endpaper.
---

# Verify Endpaper

Endpaper is a Next.js 16 App Router web application backed by local SQLite (`.data/library.db`) and an optional local Python PDF-to-EPUB worker (`services/pdf2epub` on `127.0.0.1:8080`). Because backend modules resolve `.data/` from `process.cwd()`, every verification run launches in a disposable directory under `/tmp/endpaper-verify/<run-id>/app` on a non-production port (default `3025`) so it never touches `/opt/ex-libris-mila/.data/` or port `3000`.

Read the [feature map](./features/README.md) before driving a feature.

## Launch

Ensure an isolated verification build exists (`.next-verify/BUILD_ID`) without overwriting live production `.next`:

```bash
npm run build:verify
```

(`verify-endpaper.mjs` automatically prefers `.next-verify` when present and falls back to `.next` in CI.)

Start an isolated verification instance with an empty disposable `.data/` directory and a unique `RUN_ID` and port (`!= 3000`):

```bash
RUN_ID="v-$(date +%s)"
node .agents/skills/verify/scripts/verify-endpaper.mjs launch --run-id "$RUN_ID" --port 3025
```

`launch` creates `/tmp/endpaper-verify/$RUN_ID/app` (symlinking `.next`, `public`, `node_modules`, `package.json`, `next.config.ts` and creating a fresh `.data/`), starts `next start -H 127.0.0.1 -p 3025` with external SMTP/OAuth/Supabase disabled and `EMAIL_CAPTURE_FILE` pointed inside the disposable `.data/`, and blocks until both `GET /api/auth` returns HTTP `200` and `.data/library.db` has its seeded owner user (`verify_owner` / `VerifyPass123!`).

Two verification runs can run side by side by choosing distinct `--run-id` and `--port` values. Never drive port `3000` (`ex-libris-mila.service`).

## Doctor

Run this read-only check before driving any feature and whenever an instance looks unhealthy:

```bash
node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"
```

`doctor` exits `0` only when:

- The launched PID is alive.
- `.next/BUILD_ID` matches the running instance.
- `dataDir` resolves under `/tmp/endpaper-verify/` (never repo `.data/library.db`).
- `GET /api/auth` returns HTTP `200`.
- `verify_owner` exists in the isolated `users` table.

It also reports `checks.pdf2epubReady` (`http://127.0.0.1:8080/readyz`) for conversion checks.

## Drive

Run a mapped user journey through headless Playwright Chromium:

```bash
node .agents/skills/verify/scripts/verify-endpaper.mjs drive \
  --run-id "$RUN_ID" \
  --feature profile-update
```

Available `--feature` values (documented in [features/README.md](./features/README.md)):

- `auth-sessions` — Sign-in form (`#auth-identifier`, `#auth-password`, `#auth-remember-me`), `bookshelf-3d` load, Account modal `active-sessions-section` (`This device`), `auth_sessions` SQLite row verification, and `Sign Out` cookie/DB cleanup.
- `profile-update` — Edit Display Name in Account modal (`#account-display-name`), immediate header update (`desktop-account-btn`) without page refresh, asserted persistence after reload, and `users.display_name` SQLite check.
- `add-book` — Open Add Book dialog (`#add-book-heading` generic check), switch to `Upload File / Kindle / Cover`, create a book via `Manual Entry`, and verify `books` row in SQLite.
- `shelf-and-journal` — Open Personal Journal from topbar (`Journal`, `exact: true`), verify `dialog` (`name: /journal/i`) and `book-detail-header` render with zero runtime errors, and assert SQLite `books` and `is_personal_journal = 1` counts.
- `pdf2epub-health` — Verify `http://127.0.0.1:8080/readyz` returns HTTP `200` and record response body (`status`, `worker_heartbeat_age_sec`, `disk_free_gb`, `detail`).

For deeper cross-viewport geometric checks (`375px`, `768px`, `1280px`), run the repo Playwright suites against Chromium:

```bash
npx playwright test tests/e2e/multi-user-auth.spec.ts --project=desktop-chromium
npx playwright test tests/e2e/responsive-overflow.spec.ts --project=desktop-chromium
```

*(Note: WebKit iOS/iPad Playwright projects require `npx playwright install webkit`; only Chromium is pre-installed on this host.)*

## Evidence

`drive` writes proof artifacts outside the disposable instance directory at:

```text
/tmp/endpaper-verify-evidence/<run-id>/<feature>/
```

Each browser run writes:

- Action and post-action PNG screenshots (`01-*.png`, `02-*.png`, `03-*.png`)
- Matching ARIA accessibility snapshots (`*.aria.txt`)
- `transcript.json` containing URL, feature ID, captured steps, `runtimeErrors`, `badResponses`, and read-only SQLite `dbCheck`

Proof standards:

- Exercise the real user path via ARIA roles, labels, and `data-testid` handles—never call internal state setters or direct DB writes to simulate UI mutations.
- Capture both the action and the resulting persisted state (for mutations, verify both UI after reload and the isolated SQLite row).
- Mock only external third-party book search APIs where Playwright route interception already isolates network boundaries; never mock Endpaper's own `/api/*` routes.
- Any `pageerror`, unexpected `console.error`, or local HTTP `>= 400` response fails the run.

## Cleanup

Always tear down the instance after driving (including after failed iterations):

```bash
node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"
```

`cleanup` sends `SIGTERM` (then `SIGKILL` after `3s`) strictly to the recorded PID in `/tmp/endpaper-verify/<run-id>/state.json`, never kills by process name (`next` or `node`), deletes `/tmp/endpaper-verify/<run-id>`, and preserves `/tmp/endpaper-verify-evidence/<run-id>/`.

Confirm proof survived cleanup:

```bash
ls -la "/tmp/endpaper-verify-evidence/$RUN_ID"
```

## Helpers

- [scripts/verify-endpaper.mjs](./scripts/verify-endpaper.mjs) — Executable Node.js harness (`launch`, `doctor`, `drive`, `cleanup`) using Playwright Chromium and built-in `node:sqlite`.
- [features/README.md](./features/README.md) — Feature verification index and per-feature recipes.
