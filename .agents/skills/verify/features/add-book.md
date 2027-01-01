# Add book

Add book lets a user open the Catalog Intake dialog, switch cleanly across Search, Upload File, Manual Entry, and optional Personal Library tabs without header or tab overlap, handle missing cover images gracefully, and save a new book to their shelf.

## Sub-features

- `add-book-header` renders the generic `Add a book to your shelf` heading (`#add-book-heading`).
- `add-book-tab-switch` switches between `AI & Title Search` (`Search` on `< 640px`), `Upload File / Kindle / Cover` (`Upload File` on `< 640px`), `Manual Entry` (`Manual` on `< 640px`), and conditional `Personal Library` (`Personal`, `add-book-personal-tab` when `opdsUrl` is configured) without flex collapse or overlap.
- `add-book-opds-panel` toggles the inline collapsible Personal OPDS feed setup panel (`add-book-opds-panel`) inside Search.
- `add-book-cover-fallback` falls back to a `NO COVER` / `CLOTH EDITION` placeholder when a remote cover image fails to load (`onError`).
- `add-book-manual-save` switches directly to the draft form (hiding the mode tab bar), creates a book via `Manual Entry`, and persists it to SQLite `books`.

## How to get to it (user POV)

- Click the `Add Book` button in the desktop topbar (`>= 768px`) or the `Add` button (`aria-label="Add book"`) in the bottom mobile dock (`< 768px`).
- Choose `AI & Title Search` (`Search`), `Upload File / Kindle / Cover` (`Upload File`), `Manual Entry` (`Manual`), or `Personal Library` (`Personal`, when OPDS is configured) inside the `Add a book to your shelf` dialog.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true`.
- **Drive modal, tab switching, and creation.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature add-book`. The driver signs in, opens `Add Book`, verifies `#add-book-heading` contains no legacy owner name, switches to `Upload File / Kindle / Cover` (verifying `BROWSE FILES` is visible), clicks `Manual Entry` (opening the draft form directly), fills the required title, submits `ADD TO SHELF`, waits for the dialog to close, and verifies the created row in SQLite `books`.
- **Verify proof.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/add-book/transcript.json` and screenshots `01-add-book-open.png`, `02-upload-tab.png`, `03-shelf-after-add.png`. `dbCheck.createdBook.title` matches the entered title and `runtimeErrors` is empty.
- **Run geometric overlap sweep (optional deeper proof).** Run `npx playwright test tests/e2e/responsive-overflow.spec.ts --project=desktop-chromium` to assert zero bounding-box overlap between `#add-book-heading`, mode tabs, search results, and upload dropzone at `375px`, `768px`, and `1280px`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`.

## Gotchas

- Never re-add `.tabs-scroll` to the horizontal `flex overflow-x-auto` mode tab bar inside the vertical `flex-col` shell of `AddBookModal.tsx`; its unlayered `flex: 1 1 auto` rule overrides Tailwind `shrink-0` and causes tab overlap when search results grow.
- Clicking `Manual Entry` immediately opens the draft form and hides the mode tab bar; click the back button inside the draft form to return to the mode tabs.
- Live external search queries third-party catalogs (Open Library, Google Books, Internet Archive, OpenStax, Open Textbook Library, Wikisource, Project Gutenberg via Gutendex, Standard Ebooks, plus optional Personal OPDS, Z-Library, WeLib, and LibGen); use `tests/e2e/responsive-overflow.spec.ts` (which mocks `/api/books/search`) for deterministic offline overlap testing.
