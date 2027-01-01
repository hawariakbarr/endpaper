# Endpaper verification map

This directory is the maintained source for verifying user-facing behavior of Endpaper. Read this index before driving the app, then follow the matching feature file.

## Baseline preconditions

- Build the current checkout with `npm run build` so `.next/BUILD_ID` matches HEAD.
- Launch an isolated instance with `node .agents/skills/verify/scripts/verify-endpaper.mjs launch --run-id "$RUN_ID" --port 3025`.
- Keep each run's disposable data under `/tmp/endpaper-verify/$RUN_ID/app/.data` so concurrent runs and production port `3000` never share state.
- Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"` and require `ok: true` with matching `buildId` and isolated `dataDir`.
- Never drive an instance on port `3000` or one not started by this verification run.

## Driving conventions

- Start every recipe from a clean `launch` + passing `doctor` check.
- Prefer ARIA roles, accessible names, labels, and `data-testid` handles over CSS classes or coordinates.
- Treat commands as literal; keep quoted names and flags unchanged.
- Run scripted drives via `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature <name>`.
- Always run `cleanup` after every attempt (pass or fail). Never delete `/tmp/endpaper-verify-evidence/$RUN_ID`.
- On a fresh database, the seeded owner account (`verify_owner`) opens the owner-only Birthday Letter overlay on first login; dismiss it with `Enter Your Library` before interacting with topbar controls.

## Proof and skip reporting

- Capture both the user action and the resulting persisted state, not only the final screen.
- UI proof includes PNG screenshots, ARIA snapshots (`*.aria.txt`), and `transcript.json` with zero `runtimeErrors` and zero `badResponses`.
- Mutation proof includes a read-only SQLite verification (`dbCheck`) in `transcript.json`.
- Record the feature ID and entry point used with every artifact.
- Report any unreachable path with the attempted command and unmet precondition; never report a skipped entry point as verified via another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-endpaper` starts with `Preconditions:` and uses labeled bullets pairing each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Auth and active sessions](./auth-sessions.md) covers sign-in with sliding 30-day vs 24-hour shared session, Active Sessions viewing and revocation, session-expired recovery, and SQLite session persistence.
- [Profile update](./profile-update.md) covers editing Display Name and Username in the Account modal, immediate header update without refresh, and persistence across reload.
- [Add book](./add-book.md) covers Add Book modal header copy, switching across Search, Upload File, Manual Entry, and optional Personal Library tabs without overlap, and persisting a new book.
- [Shelf and personal journal](./shelf-and-journal.md) covers the 3D bookshelf, Shelf Switcher, Catalog Index, and opening the Personal Journal from the library topbar or mobile dock.
- [PDF-to-EPUB service health](./pdf2epub-health.md) covers verifying the local `pdf2epub` FastAPI and worker service readiness endpoint and Python test suite.
