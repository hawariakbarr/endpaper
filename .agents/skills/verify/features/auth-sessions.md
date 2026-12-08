# Auth and active sessions

Auth and active sessions let a user sign in with a 30-day sliding session ("Keep me signed in") or a 24-hour shared-device session, inspect active signed-in devices in the Account modal, and revoke individual or all sessions.

## Sub-features

- `auth-remember-default` renders the `Keep me signed in` checkbox checked by default on the Sign In form.
- `auth-signin-sliding` authenticates the user, loads the 3D bookshelf, and persists an `auth_sessions` row with `remember_me = 1`.
- `auth-active-sessions` displays the signed-in device with a `This device` badge inside the Account modal.
- `auth-signout` revokes the session and clears both `endpaper_session` and legacy `ex_libris_mila_session` cookies.

## How to get to it (user POV)

- Open `/` while signed out to view the `Sign In` / `Create Account` AuthGate.
- After signing in, click the top-right Account button (`desktop-account-btn` on desktop or `mobile-account-btn` on mobile) and scroll to `Active Sessions`.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and healthy (`doctor` reports `ok: true`).
- Seeded owner credentials (`verify_owner` / `VerifyPass123!`) exist in the disposable SQLite database.

- **Launch and verify health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true` and `checks.ownerSeeded: true`.
- **Drive sign-in and active sessions.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature auth-sessions`. The driver opens `/`, asserts `#auth-remember-me` is checked, signs in with `#auth-identifier` and `#auth-password`, waits for `bookshelf-3d`, opens `desktop-account-btn`, and waits for `active-sessions-section` and `This device`.
- **Verify proof artifacts.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/auth-sessions/transcript.json`, `01-auth-gate.png`, `02-active-sessions.png`, and their `.aria.txt` snapshots. `transcript.json` shows `"ok": true`, empty `runtimeErrors` and `badResponses`, and `dbCheck.activeSessionCount >= 1` with `remember_me: 1`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`. The server PID stops and `/tmp/endpaper-verify-evidence/$RUN_ID/auth-sessions/` remains intact.

## Gotchas

- Never test sign-in against port `3000`; repeated failed attempts trigger `/api/auth` IP rate limiting (`429`) on the live server.
- Google OAuth is intentionally disabled in isolated verification launches (`GOOGLE_CLIENT_ID=""`); verify OAuth route logic via `npx vitest run src/lib/__tests__/google-oauth.test.ts`.
- New account sign-up requires reading the verification URL from `state.emailCaptureFile` (`.data/email-capture.jsonl`) because SMTP is disabled in verification runs.
