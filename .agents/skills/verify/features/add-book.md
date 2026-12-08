# Add book

Add book lets a user open the Catalog Intake dialog, switch cleanly across Search, Upload File, and Manual Entry tabs without header or tab overlap, and save a new book to their shelf.

## Sub-features

- `add-book-header` renders the generic `Add a book to your shelf` heading.
- `add-book-tab-switch` switches between `AI & Title Search`, `Upload File / Kindle / Cover`, and `Manual Entry` without vertical flex collapse or overlap.
- `add-book-manual-save` creates a book via `Manual Entry` and persists it to SQLite `books`.

## How to get to it (user POV)

- Click the `Add Book` button in the library topbar (desktop) or the mobile dock.
- Choose `AI & Title Search`, `Upload File / Kindle / Cover`, or `Manual Entry` inside the `Add a book to your shelf` dialog.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output shows `"ok": true`.
- **Drive modal, tab switching, and creation.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature add-book`. The driver signs in, opens `Add Book`, verifies `#add-book-heading` contains no legacy owner name, switches to `Upload File / Kindle / Cover` (verifying `BROWSE FILES` is visible), switches to `Manual Entry`, fills the required title, submits `ADD TO SHELF`, waits for the dialog to close, and verifies the created row in SQLite `books`.
- **Verify proof.** Inspect `/tmp/endpaper-verify-evidence/$RUN_ID/add-book/transcript.json` and screenshots `01-add-book-open.png`, `02-upload-tab.png`, `03-shelf-after-add.png`. `dbCheck.createdBook.title` matches the entered title and `runtimeErrors` is empty.
- **Run geometric overlap sweep (optional deeper proof).** Run `npx playwright test tests/e2e/responsive-overflow.spec.ts --project=desktop-chromium` to assert zero bounding-box overlap between `#add-book-heading`, mode tabs, search results, and upload dropzone at `375px`, `768px`, and `1280px`.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`.

## Gotchas

- Never re-add `.tabs-scroll` to the vertical `flex-col` mode tab bar in `AddBookModal.tsx`; its unlayered `flex: 1 1 auto` rule overrides Tailwind `shrink-0` and causes tab overlap after search results render.
- Live external search hits third-party catalogs (Open Library, Google Books, Internet Archive, OpenStax, Wikisource); for deterministic offline search/overlap testing, use `tests/e2e/responsive-overflow.spec.ts` which mocks `/api/books/search`.
