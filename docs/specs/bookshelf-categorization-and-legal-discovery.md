---
title: Bookshelf Categorization and Legal Ebook Discovery
status: ready-for-agent
labels:
  - ready-for-agent
created: 2026-11-28
---

# Bookshelf Categorization and Legal Ebook Discovery

## Problem Statement

As Mila's library grows beyond a handful of books, a single flat row of Reading Status tabs is no longer enough to find and organize books calmly across moods, themes, and literary styles:

1. Books cannot be grouped into personal, custom-named shelves (such as "Cozy Tokyo", "Rainy Day Reads", or "Manga"), forcing Mila to scroll through every title or rely only on text search.
2. External book catalogs and file imports attach noisy Raw Subjects (such as "Fiction / General", "Books About Books", or inconsistent casing) that cannot be used directly as clean filters without turning the bookshelf into cluttered tag soup.
3. Goodreads and StoryGraph CSV imports currently discard a reader's custom shelves and tags, making library migrations lose years of personal organization.
4. When searching for books to add with readable EPUB or PDF files, legitimate open-access non-fiction catalogs (such as DOAB) are not searched, and matches found on Mila's configured Personal OPDS server or public-domain catalogs are silently dropped whenever Google Books or Open Library do not return a matching metadata card.
5. Configuring a Personal OPDS feed (from Calibre-Web, Kavita, or Komga) currently requires navigating away to the Reading Ledger modal rather than getting clear, lightweight guidance right inside Add Book search.

## Solution

Introduce a calm, editorial bookshelf categorization system paired with expanded legal open-access and Personal OPDS ebook discovery, designed in Ex Libris, Mila's warm monochrome editorial style (`1px` crisp hairlines, Phosphor icons, muted archival accents, zero pill soup, and full responsiveness across phones, tablets, and desktops):

1. Split book organization into two clear domain concepts: user-created many-to-many **Collections** (with optional quiet archival dot swatches) and a single editable **Genre** per book mapped deterministically from a fixed 14-genre taxonomy while keeping Raw Subjects as preserved background metadata.
2. Keep the 3D Bookshelf stage calm by adding a single quiet **Shelf Switcher** popover beside the Reading Status bar (showing All Books, Collections, Genres with live counts, and inline `+ New Collection`), while giving the **Index Catalog** view flat `1px` bordered Collection cards, inline rename/delete controls, a bulk "Add books" picker inside each Collection, and a clean Genre filter.
3. Intersect any active Collection or Genre with the Reading Status tabs (updating tab counts to that Shelf View) and automatically reset Reading Status to All when switching Collections or Genres so Mila never lands on an accidental empty shelf. Keep Mila's permanent Personal Journal out of Genre counts and include it in a Collection only if Mila explicitly adds it.
4. Auto-backfill Genres for existing books on load without forcing unwanted starter collections on existing libraries, seed optional starter collections only on brand-new empty libraries, import Goodreads `Bookshelves` and StoryGraph `Tags` as Collections during CSV import, and preserve Collections and Genres across backward-compatible JSON backup export and restore.
5. Upgrade legal ebook discovery by adding DOAB (Directory of Open Access Books) EPUB and PDF discovery restricted to allowlisted OAPEN open-access hosts, promoting unmatched Personal OPDS and approved open-access catalog hits into standalone search result cards inside Add Book, and adding a compact inline Personal OPDS setup helper right in Add Book search.

## User Stories

### Collections and Shelf Switcher (3D Bookshelf)

1. As a reader on the 3D Bookshelf, I want a single quiet Shelf Switcher trigger beside the Reading Status tabs, so that I can switch into any Collection or Genre without crowding the stage with extra chip bars.
2. As a reader opening the Shelf Switcher popover, I want to see All Books, my named Collections (each with its muted dot swatch and book count), and active Genres (each with its book count), so that I can jump to any slice of my library in two taps.
3. As a reader on the 3D Bookshelf, I want to create a new Collection directly from `+ New Collection` inside the Shelf Switcher (choosing a name and an optional muted archival dot color), so that I can start a themed shelf on impulse without leaving the 3D view.
4. As a reader viewing a Collection or Genre on the 3D Bookshelf, I want the Shelf Switcher button to show the active Collection or Genre name with a one-tap clear action to return to All Books, so that I always know which Shelf View I am browsing.
5. As a reader on a 360px Samsung S23 or 390px iPhone, I want the Shelf Switcher trigger and popover to fit cleanly inside the viewport without horizontal overflow or overlapping the top bar, 3D book covers, or bottom dock, so that categorizing works comfortably on phones.
6. As a keyboard user on desktop or tablet, I want pressing Escape or clicking outside the Shelf Switcher popover to close it cleanly without triggering unintended 3D shelf navigation, so that focus stays predictable.

### Shelf View Intersection and Personal Journal Behavior

7. As a reader browsing a Collection (such as "Cozy Tokyo"), I want the Reading Status tabs (`All`, `Reading`, `Finished`, `Want to Read`, `Paused`, `Favorites`) to narrow books within that Collection and display counts scoped to that Collection, so that I can see which books in "Cozy Tokyo" I still want to read.
8. As a reader currently on the `Reading` tab who switches to another Collection or Genre, I want Reading Status to reset automatically to `All`, so that I never land on an accidental empty shelf when the newly chosen Collection only has Finished books.
9. As a reader browsing by Genre, I want `Mila's Journal` (the permanent Personal Journal) excluded from Genre counts and Genre-filtered shelves, so that my freeform notebook never distorts literary genre totals.
10. As a reader organizing Collections, I want `Mila's Journal` excluded from Collections by default yet assignable to a Collection if I explicitly choose to add it, so that I stay in control of where my notebook appears.
11. As a reader jumping to a specific book from Quick Jump search (`Ctrl/Cmd+K`) or Index Catalog, I want the Shelf View to clear any active Collection or Genre filter that would hide that book, so that jumping to a title always brings it front and center on the 3D Shelf.

### Index Catalog View (Collection Cards, Bulk Picker, Genre Filter)

12. As a reader in the Index Catalog view, I want a clean flat `1px` bordered grid of my Collections showing each Collection's muted dot swatch, name, and book count (with an editorial `+ New Collection` card when I have none yet), so that I can scan my personal shelves at a glance.
13. As a reader in the Index Catalog view, I want to click any Collection card to focus the list on that Collection and show a compact Collection header with Rename, Color, Add Books, and Delete actions, so that I can curate a shelf in one calm workspace.
14. As a reader inside a Collection view in Index Catalog, I want an inline "Add books" picker listing my other shelved books with search and checkboxes, so that I can add ten existing books into a brand-new Collection in seconds instead of editing each book one by one.
15. As a reader renaming a Collection or changing its muted dot swatch, I want the change reflected immediately on the Index Catalog, Shelf Switcher, and Book Detail views, so that my library stays consistent everywhere.
16. As a reader deleting a Collection, I want a clear inline confirmation telling me that deleting the Collection never deletes any Books inside it, so that I can reorganize shelves without fear of losing books or journal notes.
17. As a reader in the Index Catalog view, I want a restrained Genre selector (dropdown or compact editorial strip showing only Genres present in my library plus All Genres) alongside the existing format and Reading Status filters, so that I can combine text search, format, Genre, Collection, and Reading Status without pill clutter.
18. As a reader viewing book rows in the Index Catalog, I want each book row to show its Genre as quiet editorial metadata and up to two subtle Collection labels (with a `+N` overflow count if it belongs to more), so that catalog rows stay scannable with zero badge overload.
19. As a reader typing a Genre name or Collection name into the Index Catalog search bar or Quick Jump modal, I want matching books surfaced, so that searching "Manga" or "Cozy Tokyo" finds the right books immediately.

### Curated 14-Genre Taxonomy, Backfill, and Book Assignment

20. As a reader adding or importing any book from Google Books, Open Library, EPUB, PDF, AI search, or DOAB, I want its Raw Subjects mapped deterministically to one of the 14 curated Genres (`Literary Fiction`, `Japanese and Asian Lit`, `Fantasy`, `Romance`, `Mystery and Thriller`, `Sci-Fi`, `Historical`, `Manga and Comics`, `Essays`, `Self-Growth`, `Poetry`, `Non-Fiction`, `Children and YA`, `Other`), so that every book lands in a clean genre automatically without manual cleanup.
21. As an existing user whose live library already holds books saved before this release, I want every existing book's Genre backfilled automatically from its saved Raw Subjects on load without losing those Raw Subjects and without auto-creating unwanted Collections, so that upgrading feels effortless and uncluttered.
22. As a new reader starting with a brand-new empty library, I want starter books pre-assigned to their accurate Genres and optional starter Collections seeded cleanly, so that the categorization experience is immediately understandable out of the box.
23. As a reader inside Book Detail (`Book & Progress` tab), I want a clean Genre selector showing the 14 curated Genres, so that I can override any automatic genre mapping with one tap.
24. As a reader inside Book Detail (`Book & Progress` tab), I want a quiet Collections checklist showing my existing Collections (with toggles to add or remove the book from multiple Collections) plus a quick inline `+ New Collection` input, so that I can shelve a book into several Collections while reviewing it.
25. As a reader reviewing a book inside the Add Book modal before saving it to the shelf, I want to see and adjust its auto-mapped Genre and optionally tick one or more Collections (or create a new Collection inline), so that every newly added book starts organized from day one.
26. As a reader editing a book's Raw Subjects or inspecting metadata, I want Raw Subjects kept intact in storage even after I change a book's Genre, so that original catalog provenance is never destroyed.

### CSV Imports and JSON Backup/Restore

27. As a reader importing a Goodreads CSV export, I want custom shelves from the `Bookshelves` column automatically converted into Collections (while ignoring built-in reading status shelves like `read`, `currently-reading`, `to-read`, and `did-not-finish`) and linked to the imported books without creating duplicate Collections, so that my Goodreads organization carries straight into Ex Libris, Mila.
28. As a reader importing a StoryGraph CSV export, I want tags from the `Tags` column automatically converted into Collections and linked to the imported books, so that my StoryGraph groupings carry over cleanly.
29. As a reader exporting a JSON backup from the Reading Ledger, I want all Collections, book-to-collection memberships, and book Genres included in the exported file, so that my entire shelf organization is safely backed up.
30. As a reader restoring either a legacy v1 JSON backup (without Collections or Genres) or a new backup (with Collections and Genres), I want the restore to merge idempotently without duplicating existing Collections or Books, auto-backfilling Genres on legacy books and remapping Collection memberships to deduplicated book IDs, so that old and new backups both restore reliably.

### Legal Open-Access and Personal OPDS Ebook Discovery

31. As a reader searching in Add Book for open-access non-fiction, humanities, or academic titles, I want Ex Libris, Mila to search the DOAB (Directory of Open Access Books) catalog in parallel with existing sources and surface free legal PDF and EPUB downloads hosted on allowlisted OAPEN domains, so that I can discover and read open-access books directly in the built-in reader.
32. As a reader with a configured Personal OPDS server (such as Calibre-Web, Kavita, or Komga) containing indie, regional, or self-hosted titles that Google Books and Open Library miss, I want unmatched Personal OPDS results promoted directly into selectable Add Book search result cards with one-click EPUB/PDF attachment, so that my personal library is always searchable inside Ex Libris, Mila.
33. As a reader searching for public-domain or open-access books from Project Gutenberg, Standard Ebooks, or DOAB that Google Books or Open Library miss or rank poorly, I want unmatched legal catalog hits promoted into standalone search result cards with clear source labels, so that legal downloadable editions are never silently hidden.
34. As a reader opening the Add Book Search tab who has not yet configured a Personal OPDS server (or wants to update it), I want a collapsible, calm "Personal OPDS" helper right below the search bar showing connection status, an inline URL input with Save, and concise setup hints for Calibre-Web, Kavita, and Komga, so that I can connect my own ebook library without hunting through other modals.
35. As a security-conscious host owner, I want server-side remote ebook downloads restricted strictly to explicitly allowlisted open-access hosts (`gutenberg.org`, `standardebooks.org`, `archive.org`, `openlibrary.org`, `books.google.com`, `directory.doabooks.org`, `library.oapen.org`) or the exact origin of the configured Personal OPDS URL (with cloud metadata IPs blocked on every redirect hop), so that adding DOAB never opens an SSRF vulnerability.
36. As a reader searching in Add Book when DOAB or a Personal OPDS server is slow or temporarily offline, I want bounded per-source timeouts so search results from the other catalogs still appear promptly without failing the whole search, so that adding books stays fast and reliable.

### Visual Polish and Cross-Device Verification

37. As a reader switching between Archival Paper and Night Paper themes, I want the Shelf Switcher popover, Collection cards, muted dot swatches, bulk picker, and Personal OPDS helper to inherit the active theme's warm monochrome CSS tokens with crisp `1px` borders and readable contrast, so that night reading stays comfortable.
38. As a maintainer, I want automated Vitest domain tests and 5-device Playwright E2E tests (Samsung S23, iPhone, iPad Portrait, iPad Landscape, Desktop across Chromium and WebKit) covering Collections, Genres, Reading Status intersection, CSV shelf imports, backup/restore, DOAB parsing, standalone Personal OPDS search/download, and zero layout overflow, so that regressions are caught before shipping.

## Implementation Decisions

### Domain Model and Schema Changes

- Follow the canonical vocabulary in the project domain glossary (`Book`, `Personal Journal`, `Reading Status`, `Collection`, `Genre`, `Raw Subjects`, `Shelf View`, `Ebook Source`, `Personal OPDS`) and honor ADR-0001 and ADR-0002 across all types, APIs, UI copy, and tests.
- Define a `BookGenre` union and ordered taxonomy constant containing exactly 14 curated Genres: `Literary Fiction`, `Japanese and Asian Lit`, `Fantasy`, `Romance`, `Mystery and Thriller`, `Sci-Fi`, `Historical`, `Manga and Comics`, `Essays`, `Self-Growth`, `Poetry`, `Non-Fiction`, `Children and YA`, `Other`.
- Define a `Collection` domain entity with:
  - `id`: unique string identifier (slug/random suffix).
  - `name`: trimmed non-empty display name (1 to 60 characters, case-insensitive uniqueness enforced on create and rename).
  - `color`: optional muted archival dot swatch chosen from a constrained palette of warm editorial tones (matching existing archival spine and ink palette tokens, defaulting to warm graphite when unset).
  - `description`: optional short note (up to 160 characters).
  - `createdAt` and `updatedAt` ISO timestamps.
- Extend the `Book` record with:
  - `genre?: BookGenre` (optional on raw stored legacy rows for zero-downtime migration; always normalized to a valid `BookGenre` for non-journal books in the snapshot read path, and `undefined` for `Personal Journal`).
  - `collectionIds: string[]` (deduplicated array of valid `Collection` IDs, defaulting to `[]`, cleaned automatically whenever a Collection is deleted).
  - Retain `categories: string[]` strictly as preserved Raw Subjects provenance.
- Extend `LibrarySnapshot` to include `collections: Collection[]` alongside `books`, `journalPages`, `readingSessions`, `settings`, `storageMode`, and `aiConfigured`.
- Extend `LibraryBackupPayload` to accept both `version: 1` (legacy exports without `collections`, `book.genre`, or `book.collectionIds`) and `version: 2` (new exports carrying `collections`, `book.genre`, and `book.collectionIds`). Export emits `version: 2` with `collections` included; restore merges Collections idempotently by `id` or case-insensitive `name`, remaps book IDs onto deduplicated books, unions `collectionIds` onto matched books, and backfills missing `genre` values via the deterministic genre mapper.
- Provide an additive Supabase SQL migration creating:
  - `collections` table (`id`, `name`, `color`, `description`, `created_at`, `updated_at`).
  - `book_collections` join table (`book_id` referencing `books(id)` with cascade delete, `collection_id` referencing `collections(id)` with cascade delete, composite primary key).
  - Nullable `genre` text column on `books` with a check constraint matching the 14 valid `BookGenre` values.
- Keep full parity between the local JSON storage backend and the Supabase storage backend in the library storage repository:
  - Local store adds `collections: Collection[]` (defaulting to `[]` if absent on existing `.data/library.json` files without mutating disk until a write occurs, while auto-backfilling `book.genre` in memory and persisting on update).
  - Deleting a Collection removes the Collection and strips its ID from every book's `collectionIds` (or cascades `book_collections` rows in Supabase) without deleting any Book, JournalPage, or ReadingSession.
  - Deleting a Book removes it cleanly from all Collection memberships (already cascaded in Supabase; book removal in local store naturally drops its `collectionIds`).
  - Brand-new empty seed initialization optionally seeds two curated starter Collections (`Cozy Tokyo` and `Historical & Memory`) linked to the matching starter books; existing live libraries receive zero forced Collections on upgrade.

### Pure Genre Normalization and Shelf View Filtering Module

- Build a pure, deterministic categorization module with zero external dependencies covering:
  - `inferGenreFromRawSubjects(rawSubjects, hints)`: normalizes casing and punctuation across Raw Subjects (plus optional language/title/author fallback signals only for clear cases like manga/comics or Japanese/Indonesian/Korean literature cues) and maps deterministically onto the 14 curated Genres with priority ordering (specific genres such as `Manga and Comics`, `Poetry`, `Japanese and Asian Lit`, `Mystery and Thriller`, `Sci-Fi`, `Fantasy`, `Romance`, `Historical`, `Children and YA`, `Essays`, `Self-Growth`, `Non-Fiction` before broader `Literary Fiction`, falling back to `Other`).
  - `normalizeBookGenre(book)`: returns `undefined` for `Personal Journal`, keeps an already-valid `book.genre`, or computes via `inferGenreFromRawSubjects`.
  - `extractCustomCsvShelves(rawCell)`: splits comma/semicolon-separated Goodreads `Bookshelves` or StoryGraph `Tags`, strips built-in status values (`read`, `currently-reading`, `to-read`, `did-not-finish`, `dnf`, `owned`, `favorites` only if colliding with status — wait: preserve personal shelves like `favorites` only if distinct, skip status tokens `read`, `currently-reading`, `to-read`, `did-not-finish`, `dnf`, `paused`, `want-to-read`, `want to read`), normalizes human-readable title casing (e.g., `japanese-lit` -> `Japanese Lit`), deduplicates case-insensitively, and caps per-book shelves reasonably.
  - `filterBooksForShelfView(books, scope, activeTab)`: pure Shelf View selector enforcing:
    1. Scope filter first: `all` (every book), `collection:<id>` (books whose `collectionIds` includes `<id>`), or `genre:<genre>` (non-journal books whose normalized `genre === <genre>`).
    2. Status tab counts computed from the scope-filtered book list so every Reading Status badge reflects the active Collection or Genre.
    3. Reading Status / Favorites intersection applied second.
  - `computeCategoryCounts(books, collections)`: returns accurate counts per Collection and per Genre (strictly excluding `Personal Journal` from Genre counts; including `Personal Journal` in a Collection count only when explicitly present in `collectionIds`).

### API Contracts

- All new and modified routes require authentication via the existing session auth guard and validate request bodies strictly with Zod.
- Add Collection management endpoints:
  - Collection list and creation (`POST /api/collections`): validates `{ name, color?, description? }`, enforces case-insensitive name uniqueness (`409` on duplicate), persists the new Collection, and returns `{ collection }` (`201`).
  - Single Collection update and delete (`PATCH /api/collections/[id]`, `DELETE /api/collections/[id]`):
    - `PATCH` updates `name`, `color`, `description`, and optionally bulk book memberships via `{ bookIds?: string[] }` (reconciling which non-deleted books belong to this Collection in one atomic repository write so the Index bulk "Add books" picker commits cleanly in a single request), returning `{ collection, updatedBookIds }` (`200`).
    - `DELETE` deletes the Collection and strips its ID from every Book without deleting any Book, returning `{ deleted: true }` (`200`).
- Extend Book creation (`POST /api/books`) and Book update (`PATCH /api/books/[id]`):
  - Accept optional `genre` (validated against the 14 curated Genres) and optional `collectionIds` (array of strings validated against existing Collection IDs in storage, silently dropping stale IDs).
  - On Book creation, if `genre` is omitted and the book is not the Personal Journal, compute `genre` deterministically from `categories` (Raw Subjects) before persisting.
- Extend CSV import (`POST /api/books/import-csv` and CSV parser):
  - Parse Goodreads `Bookshelves` and StoryGraph `Tags` into optional `shelfNames: string[]` on each imported row.
  - During batch import, idempotently find-or-create matching Collections (case-insensitive by name, assigning deterministic muted archival dot swatches) and attach their IDs to newly imported books in the same atomic storage write.
- Extend Backup export (`GET /api/library/export`) and restore (`POST /api/library/restore`):
  - Export includes `version: 2`, `collections`, and updated `books` with `genre` and `collectionIds`.
  - Restore accepts both `version: 1` and `version: 2`, preserving full backward compatibility with older exports.

### Legal Open-Access and Personal OPDS Ebook Discovery

- Extend `EbookMatch` source union to include `"doab"`.
- Extend `BookSearchCandidate` source union to allow `"personal_opds"`, `"doab"`, `"gutendex"`, and `"standard_ebooks"` for standalone promoted catalog candidates.
- Build a DOAB open-access discovery adapter inside the ebook discovery engine:
  - Query the official DOAB REST search endpoint with a bounded timeout (around `2500ms`) and strict JSON parsing.
  - Inspect each returned book's metadata (`title`, `authors`, `year`, `isbn`, `abstract`, `subjects`, `bitstreams`/`handle`/`oapen` links) and extract EPUB and PDF download URLs ONLY when their host passes the explicit SSRF allowlist (`directory.doabooks.org` or `library.oapen.org`). Never emit non-allowlisted third-party publisher URLs as server-downloadable `EbookMatch` items.
  - Label matches clearly (e.g., `Open PDF · DOAB / OAPEN` or `Open EPUB · DOAB / OAPEN`).
- Update the remote ebook host allowlist in the ebook storage module:
  - Add `directory.doabooks.org` and `library.oapen.org` to the HTTPS open-access allowlist alongside `gutenberg.org` (`*.gutenberg.org`), `standardebooks.org`, `archive.org` (`*.archive.org`), `openlibrary.org`, and `books.google.com`.
  - Keep exact-origin matching for the configured Personal OPDS URL and keep cloud metadata IP blocking enforced across all redirect hops.
  - Update user-facing allowlist error copy to include DOAB / OAPEN.
- Upgrade hybrid book search candidate merging:
  - Run DOAB discovery in parallel with Personal OPDS, Standard Ebooks, Gutendex, Open Library, Google Books, and 9router AI inside the existing bounded parallel Promise batch.
  - After attaching discovered `EbookMatch` items onto matching Google Books, Open Library, and AI candidates, promote any remaining unmatched `Personal OPDS` matches first (highest priority, since they are Mila's own books), followed by unmatched `Standard Ebooks`, `DOAB`, and `Gutendex` matches into standalone `BookSearchCandidate` cards with their title, authors, synopsis/subjects (when available), source attribution, and pre-attached `ebookMatches`, deduplicated cleanly and capped within the search result list limit.
- Add a collapsible, calm **Personal OPDS** helper inside the Add Book Search tab:
  - Displays a single quiet status bar (`Personal OPDS connected` with hostname or `Connect Personal OPDS`) right beneath the search input.
  - Expands inline to edit and save the Personal OPDS feed URL (calling the existing settings `PATCH /api/library` endpoint and updating live app state) with brief plain-language examples for Calibre-Web (`/opds`), Kavita (`/api/opds/...`), and Komga (`/opds/v1.2/catalog`), plus a Clear button.
  - Keeps existing Personal OPDS settings in Reading Ledger in sync because both read and write `settings.opdsUrl`.

### Editorial Minimalist UI/UX Decisions

- Follow warm monochrome editorial minimalism (`minimalist-ui`) and Ex Libris, Mila's existing typography (`Newsreader` serif titles, `Inter Tight` tracked uppercase labels, `JetBrains Mono` numeric counts), CSS tokens (`--paper`, `--sheet`, `--surface`, `--ink`, `--muted`, `--hairline`, `--cobalt`, `--sage`), and `1px` crisp borders across both Archival Paper and Night Paper themes.
- Strictly avoid AI-slop patterns: no gradients, no glow shadows, no decorative emoji headers, no loud multi-color tag pill walls, and no heavy stacked toolbar rows. Use Phosphor icons consistently.
- **3D Bookshelf Shelf Switcher**:
  - Place one compact editorial trigger button directly beside the existing Reading Status tabs container (`All Books` by default, or `<Dot> <Collection Name>` / `<Genre Name>` when active, with a quiet chevron and an inline clear `x` button when filtered).
  - On phones (`< 768px`), ensure the Shelf Switcher trigger and horizontally scrollable Reading Status tabs sit cleanly without horizontal page overflow or overlap with the top bar or 3D cover stage.
  - Clicking the trigger opens a crisp `1px` bordered surface popover anchored neatly within viewport bounds (full-width sheet-like popover on narrow phones, anchored popover on tablet/desktop) containing:
    1. `All Books` row with total count.
    2. `Collections` section listing each Collection with its `8px` muted dot swatch, name, and count, plus an inline `+ New Collection` composer (name input + 7 muted dot swatch buttons + Save).
    3. `Genres` section listing only Genres that currently contain at least one book (sorted by count descending, then alphabetically) with tabular counts so empty genres never clutter the menu.
  - Selecting any Collection or Genre updates the active Shelf View and automatically resets `activeTab` to `"all"` so the user never lands on an accidental empty shelf.
- **Index Catalog View**:
  - Add a calm **Collections** section above the book list using a responsive flat grid of `1px` bordered cards (1-2 columns on phone, 3-4 columns on tablet/desktop), each showing an `8px` muted dot swatch, Collection name, and tabular book count, plus a `+ New Collection` trigger card.
  - When a Collection card is selected, show an understated editorial Collection banner above the filtered book list with inline actions: `Add books` (opens a compact searchable multi-select checklist modal/drawer for bulk membership management), `Rename / Color`, `Delete` (with inline confirmation stating books are preserved), and `Back to All`.
  - Add a single restrained Genre filter `<select>` control beside the existing Physical/Kindle format selector so Index filtering stays clean on `360px` screens without wrapping into a giant wall of genre pills.
  - In each book row, render the normalized Genre as quiet plain metadata alongside format/progress and at most two crisp `1px` hairline Collection indicators (with muted dot swatch and `+N` overflow text if > 2).
- **Book Detail (`Book & Progress` tab) and Add Book Review**:
  - Add a clean `Genre` dropdown (14 curated options, hidden for `Personal Journal`) and a quiet `Collections` selector (tappable `1px` bordered rows/checkboxes with dot swatches + inline `+ New Collection` creator) in Book Detail `Book & Progress` tab.
  - In Add Book review (before committing a new book), pre-populate `Genre` using the deterministic mapper from the candidate's Raw Subjects (editable before saving) and provide the same lightweight `Collections` selector so Mila can categorize on intake.
  - Preserve `>= 16px` input font sizes on mobile (preventing iOS Safari auto-zoom) and `>= 44px` tap targets on mobile controls.

## Testing Decisions

### What Makes a Good Test

- Test external user-visible behavior and domain contracts only, never internal React state hooks, CSS class internals, or private helper implementation details.
- Verify real persistence round-trips (creating a Collection, reloading the page, exporting/restoring JSON, importing CSV) and real layout geometry (`scrollWidth <= innerWidth`, zero overlapping chrome, accessible tap targets) across both Chromium and WebKit viewports.
- Keep external network tests deterministic: exercise DOAB parsing and SSRF allowlists against realistic recorded fixtures in Vitest, and test live Personal OPDS discovery end-to-end against a deterministic local loopback OPDS HTTP server during Playwright E2E so CI never flakes on third-party uptime.

### Modules and Seams Tested

1. **Primary Seam (End-to-End 5-Device Playwright Harness)**:
   - Runs across all five device profiles (`desktop-chromium`, `samsung-s23-chromium`, `iphone-webkit`, `ipad-portrait-webkit`, `ipad-landscape-webkit`) with isolated library data snapshot lifecycle and strict console/pageerror/HTTP guards.
   - Verifies Shelf Switcher popover opening, inline Collection creation with muted swatch, switching Collections and Genres, Reading Status tab intersection + smart reset to `All`, Personal Journal exclusion from Genre counts, and zero horizontal overflow or overlap on `360px` S23 and WebKit.
   - Verifies Index Catalog Collection cards, bulk "Add books" picker, Collection rename, Collection delete preserving books, Genre filter, Book Detail Genre/Collection editing persisting across reload, Goodreads CSV shelf import creating Collections, and JSON backup export/restore round-trip.
   - Spins up a lightweight local loopback OPDS Atom XML server during E2E, configures its URL through the new Add Book Personal OPDS helper, searches a unique title absent from Google Books/Open Library, confirms standalone Personal OPDS candidate promotion, saves the book with one-click EPUB download, and verifies it opens cleanly in the built-in reader.
2. **Secondary Seam (Pure Domain & External Contract Vitest Suite)**:
   - Tests the deterministic 14-Genre taxonomy mapper across diverse Raw Subjects (literary, Japanese/Indonesian/Korean lit, manga/comics, fantasy, sci-fi, romance, mystery/thriller, historical, essays, self-growth, poetry, non-fiction, children/YA, unknown fallback) and verifies `Personal Journal` returns `undefined`.
   - Tests Shelf View filtering, Reading Status count scoping, Personal Journal exclusion from Genres vs opt-in Collection membership, and Goodreads/StoryGraph custom shelf extraction (stripping built-in status shelves and normalizing casing).
   - Tests DOAB REST JSON payload parsing (accepting allowlisted `library.oapen.org` and `directory.doabooks.org` PDF/EPUB bitstreams while dropping non-allowlisted publisher links), standalone candidate promotion ordering (`Personal OPDS` prioritized ahead of public open-access sources), and strict SSRF host allowlist checks (`isApprovedRemoteEbookUrl` allowing `directory.doabooks.org` and `library.oapen.org` while rejecting arbitrary domains, shadow-library hosts, and cloud metadata IPs).
   - Tests backward-compatible JSON backup restore handling both legacy v1 payloads (backfilling Genres) and v2 payloads (merging Collections without duplicates).

### Prior Art in the Codebase

- End-to-end prior art: the existing 5-device cross-device Playwright suite (which uses isolated data snapshot lifecycle, zero-overflow/overlap/within-viewport assertions, runtime error guards, and real EPUB/PDF fixture generation).
- Domain unit prior art: the existing Vitest library suite (which already covers 3D shelf math, OPDS 1.2/2.0 and Gutendex parsers, Goodreads/StoryGraph CSV parsing, remote ebook SSRF allowlisting, and PDF zoom math).

## Out of Scope

- Inspecting, scraping, proxying, or integrating shadow libraries (including `welib.gl`, `z-library.sk`, or any copyright-infringing or DRM-bypassing source).
- Proxying remote ebook downloads from arbitrary non-allowlisted publisher hosts outside the explicit open-access allowlist or the user's configured Personal OPDS origin.
- Nested sub-collections (folder hierarchies), multiple Genres per book, drag-and-drop manual book ordering inside a Collection, or collaborative/multi-user shared shelves.
- Calling an LLM automatically on page load to reclassify existing books (Genre mapping is deterministic and instant; Mila can override any book's Genre manually).
- External borrowing/DRM checkout flows (such as OverDrive/Libby or Adobe DRM fulfillment).

## Further Notes

- Grounded directly in the project's domain glossary (`CONTEXT.md`) and architectural decision records (`ADR-0001` Dual Collections and Fixed Genre Taxonomy; `ADR-0002` Legal Open-Access and Personal OPDS Ebook Boundary).
- Production rollout note: when deploying to the live VPS running local JSON storage, existing books retain all their journal pages, covers, attached EPUB/PDF files, and reading sessions intact; Genres backfill automatically on load and zero unwanted starter Collections are injected into the existing library. If Supabase is later enabled, applying the additive SQL migration adds the `collections`, `book_collections`, and `books.genre` schema cleanly.
