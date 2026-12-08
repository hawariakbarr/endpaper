# Shelf and personal journal

Shelf and personal journal let a user view their 3D bookshelf and open their pinned Personal Journal directly from the library topbar.

## Sub-features

- `shelf-render` displays the signed-in user's 3D bookshelf (`bookshelf-3d`) with seeded books.
- `journal-open-topbar` opens the Personal Journal book detail sheet from the topbar `Journal` button (`Open your Personal Journal`).
- `journal-db-consistency` confirms the library database contains the user's books with zero runtime or HTTP errors.

## How to get to it (user POV)

- Sign in to reach the default 3D Shelf View (`/`).
- Click the `Journal` button (`title="Open your Personal Journal"`) in the desktop topbar or mobile dock.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true`.
- **Drive shelf and journal.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature shelf-and-journal`. The driver signs in, waits for `bookshelf-3d`, clicks the `Open your Personal Journal` button, waits for the journal dialog to appear, captures screenshot + ARIA snapshot, and verifies `books` row count in SQLite.
- **Verify proof.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/shelf-and-journal/transcript.json` and `01-journal-open.png`. `transcript.json` reports `"ok": true`, empty `runtimeErrors`, and `dbCheck.totalBooks >= 1`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`.

## Gotchas

- Non-owner accounts start with only their own `<Name>'s Journal` (no starter sample books); `verify_owner` is the seeded owner account and starts with starter books plus the personal journal.
- Do not modify `/opt/ex-libris-mila/.data/library.db` directly; verify journal mutations only inside the isolated `/tmp/endpaper-verify/$RUN_ID/` instance.
