# Auth and active sessions

Auth and active sessions let a user sign in with a 30-day sliding session ("Keep me signed in", 90-day absolute cap) or a 24-hour shared-device session, inspect active signed-in devices in the Account modal, recover from expired sessions, and revoke individual or all sessions.

## Sub-features

- `auth-remember-default` renders `#auth-remember-me` (`Keep me signed in`) checked by default on the Sign In form (`30 days (auto-renews)` when checked; `24h shared session` when unchecked).
- `auth-signin-sliding` authenticates the user, loads `bookshelf-3d`, and persists an `auth_sessions` row with `remember_me = 1` (or `remember_me = 0` for a 24-hour shared session).
- `auth-active-sessions` displays signed-in devices in `active-sessions-section` with a `This device` badge on the current session and a `Revoke` button (`DELETE /api/auth/sessions?id=<id>`) on non-current sessions.
- `auth-signout` revokes the current session (`Sign Out`, `DELETE /api/auth`) or every device (`Sign Out All Devices`, `DELETE /api/auth?all=true`) and clears both `endpaper_session` and legacy `ex_libris_mila_session` cookies.
- `auth-session-expired` intercepts unauthenticated `GET /api/auth` checks and non-`/api/auth` `401` responses in `LibraryApp` to open `session-expired-dialog` (`Please sign in again` -> `Sign In Again` -> `/?session=expired`).

## How to get to it (user POV)

- Open `/` while signed out to view the `Sign In` / `Create Account` AuthGate (`?session=expired` shows the session-expired status banner).
- After signing in, open the Account modal from the top-right desktop Account button (`desktop-account-btn`, `>= 768px`) or the bottom mobile navigation dock (`mobile-dock` -> `mobile-account-btn`, `< 768px`), then scroll to `Active Sessions` and the footer `Sign Out` / `Sign Out All Devices` buttons.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched (`node .agents/skills/verify/scripts/verify-endpaper.mjs launch --run-id "$RUN_ID" --port 3025`) and healthy (`doctor` reports `ok: true`).
- Seeded owner credentials (`verify_owner` / `VerifyPass123!`) exist in the disposable SQLite database.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true` and `checks.ownerSeeded: true`.
- **Drive sign-in, active sessions, and sign-out.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature auth-sessions`. The driver opens `/`, asserts `#auth-remember-me` is checked, signs in with `#auth-identifier` and `#auth-password`, waits for `bookshelf-3d`, dismisses the first-login `Enter Your Library` overlay if visible, opens `desktop-account-btn`, waits for `active-sessions-section` and `This device`, checks `auth_sessions` (`remember_me = 1`), clicks `Sign Out`, and verifies `#auth-identifier` returns with session cookies cleared and `auth_sessions` decremented.
- **Verify proof artifacts.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/auth-sessions/transcript.json`, `01-auth-gate.png`, `02-active-sessions.png`, `03-after-signout.png`, and their `.aria.txt` snapshots. `transcript.json` shows `"ok": true`, empty `runtimeErrors` and `badResponses`, `dbCheck.activeSessionCount >= 1`, and `dbCheck.activeSessionCountAfterSignOut < dbCheck.activeSessionCount`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`. The server PID stops and `/tmp/endpaper-verify-evidence/$RUN_ID/auth-sessions/` remains intact.

## Gotchas

- On a fresh database, `verify_owner` opens the owner-only `BirthdayLetterModal` (`Enter Your Library`) after first sign-in and blocks clicks on `desktop-account-btn` until dismissed.
- Never test sign-in against port `3000`; `POST /api/auth` enforces rate limiting (`429`) on both client IP (`x-client-ip`, defaulting to `"local"` when absent) and normalized identifier after 5 failed attempts in 10 minutes.
- Individual `Revoke` buttons render only for non-current sessions (`!s.isCurrent`), so live remote-revoke and `session-expired-dialog` verification requires two separate browser contexts.
- Google OAuth is intentionally disabled in isolated verification launches (`GOOGLE_CLIENT_ID=""`); verify OAuth route logic via `npx vitest run src/lib/__tests__/google-oauth.test.ts`.
- New account sign-up requires reading the verification URL from `state.emailCaptureFile` (`.data/email-capture.jsonl`) because both Resend (`RESEND_API_KEY=""`) and SMTP (`SMTP_HOST=""`) are disabled in verification runs.
