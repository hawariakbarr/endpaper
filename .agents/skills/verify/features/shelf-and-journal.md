# Shelf and personal journal

Shelf and personal journal let a user browse their 3D bookshelf, filter by collection, genre, or reading status, switch to Catalog Index view, and open their pinned Personal Journal directly from the library topbar or mobile dock.

## Sub-features

- `shelf-render` displays the signed-in user's 3D bookshelf (`bookshelf-3d`) with `shelf-caption-btn` and seeded books, or `section[aria-label="Empty shelf"]` when a filter matches zero books.
- `shelf-switcher-and-index` filters books via `shelf-switcher-trigger` / portaled `shelf-switcher-popover` (`All Books`, `COLLECTIONS`, `GENRES`), status tabs, and the `Index` / `3D Shelf` view toggle (`IndexCatalogView`).
- `journal-open-topbar` opens the Personal Journal book detail sheet (`role="dialog"` with `aria-label` matching `/journal/i` and `book-detail-header`) from the desktop topbar `Journal` button or mobile dock button.
- `journal-db-consistency` confirms the isolated SQLite `books` table contains seeded books (`totalBooks >= 1`) and a Personal Journal row (`is_personal_journal = 1`) with zero runtime or HTTP errors.

## How to get to it (user POV)

- Sign in to reach the default 3D Shelf View (`/`), use `shelf-switcher-trigger` or status tabs to filter, or click `Index` to open Catalog Index view.
- Click the desktop topbar `Journal` button (accessible name `"Journal"`, `exact: true`, `title="Open your Personal Journal"`, `>= 768px`) or the bottom mobile dock button (`mobile-dock` -> `aria-label="Open Personal Journal"`, `< 768px`, no `title`).

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true`.
- **Drive shelf and journal.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature shelf-and-journal`. The driver signs in, waits for `bookshelf-3d`, dismisses `Enter Your Library` if visible, clicks `getByRole("button", { name: "Journal", exact: true })`, waits for `getByRole("dialog", { name: /journal/i })` and `book-detail-header`, captures screenshot + ARIA snapshot, and asserts `totalBooks >= 1` and `personalJournals >= 1` in SQLite.
- **Verify proof.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/shelf-and-journal/transcript.json` and `01-journal-open.png`. `transcript.json` reports `"ok": true`, empty `runtimeErrors` and `badResponses`, `dbCheck.totalBooks >= 1`, and `dbCheck.personalJournals >= 1`.
- **Drive Shelf Styles E2E (20+ books, real wheel scroll, last-book click, mobile 375px).** Run:
  ```bash
  VERIFY_BASE_URL="http://127.0.0.1:3025" VERIFY_USERNAME="verify_owner" VERIFY_PASSWORD="VerifyPass123!" \
    npx playwright test tests/e2e/shelf-styles.spec.ts --project=desktop-chromium
  ```
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`.

## Gotchas

- The desktop `Journal` button has visible text `Journal` and `title="Open your Personal Journal"` with no `aria-label`, so its W3C accessible name is `"Journal"` (not `"Open your Personal Journal"`). On `< 768px`, the mobile dock button uses `aria-label="Open Personal Journal"`.
- Both `ShelfSwitcher` popover (`shelf-switcher-popover`) and `BookDetailSheet` use `role="dialog"`; wait on `getByRole("dialog", { name: /journal/i })` and `book-detail-header` instead of a bare `role="dialog"`.
- On a fresh database, `verify_owner` opens the owner-only `BirthdayLetterModal` (`Enter Your Library`) after sign-in and blocks topbar clicks until dismissed.
- Non-owner accounts start with only their own `<Name>'s Journal` (or `"My Journal"` when Display Name is empty) and no starter sample books; `verify_owner` starts with starter books plus the personal journal.
- Do not modify `/opt/ex-libris-mila/.data/library.db` directly; verify shelf and journal mutations only inside the isolated `/tmp/endpaper-verify/$RUN_ID/` instance.
