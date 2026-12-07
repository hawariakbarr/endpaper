# Responsive Text Overflow & Long Metadata Hardening Spec

## Problem Statement

Books with long titles (`150+` chars), unbroken underscore/hyphen strings with zero spaces (e.g. `Murakami_haruki_koniec_swiata_i_hardboiled_wonderland-TOM-2-STUDENT`), long multi-author lists (`200+` chars), long filenames, or long quotes/URLs overflow containers, force horizontal scrolling, or collide with sibling controls (shelf arrows, tab switchers, `ON SHELF` / `OPEN JOURNAL` buttons, modal close/select buttons).

## Systemic Root Causes

1. **`.lbl` forces `white-space: nowrap`** (`src/app/globals.css:133-140`). Dynamic text (authors, metadata lines, ebook source pills, chapter labels) inherits `nowrap` without `truncate` or `whitespace-normal`.
2. **Custom CSS Grid `fr` tracks lack `min-w-0`** (`BookDetailSheet`, `AddBookModal`, `IndexCatalogView`, `BirthdayStoryStudio`). Bare `1fr` resolves to `minmax(auto, 1fr)`, allowing unbroken tokens to stretch columns past the viewport.
3. **Missing `[overflow-wrap:anywhere]` and flex `min-w-0` / `flex-1` / `shrink-0` discipline** on dynamic headings, synopses, notes, filenames, and sibling action buttons.

## Wrapping vs. Truncation Policy

- **Compact surfaces (clamp + full hover `title` tooltip)**:
  - 3D Shelf caption (`Bookshelf3D`): `2`-line clamped title (`[overflow-wrap:anywhere]`), `1`-line truncated author list, wrapping metadata strip constrained inside the shelf arrow gutter.
  - Fallback cloth covers (`BookArtwork`): clamped title (`line-clamp-3` compact, `line-clamp-4` large) and subtitle (`line-clamp-2`) with `[overflow-wrap:anywhere]`.
  - Catalog book rows & collection cards (`IndexCatalogView`): `2`-line clamped title, `1`-line truncated author list, truncated collection chips, capped `<select>` width (`max-w-[200px]`).
  - Topbar account name (`LibraryApp`) and sheet header (`BookDetailSheet`): `1`-line `truncate` with `min-w-0 overflow-hidden` so center tabs and navigation never collide.
- **Detail, Reader, Notes, and Add Book views (wrap cleanly)**:
  - Book Detail Overview (`BookDetailSheet`), Add Book search/OPDS/draft cards (`AddBookModal`), Reader empty/loading/TOC/search/inspector/conversion banner (`EbookReaderPane`), Notes & Journal (`BookNotesTab`, `HybridJournalCanvas`), and Secondary Modals wrap across multiple lines using `min-w-0`, `whitespace-normal`, and `[overflow-wrap:anywhere]` so full metadata remains readable without horizontal overflow.

## Stress-Test Fixtures

Every fix must hold without overflow (`document.documentElement.scrollWidth <= window.innerWidth`, container `scrollWidth <= clientWidth`, and zero sibling button overlap) at `375x812` (mobile), `768x1024` (tablet), and `1280x800` (desktop) for:

1. **Long spaced title (`167` chars)**: `IELTS Writing 9.0 Proficiency Task 1. IELTS Academic + IELTS General Writing Task 1. Includes IELTS Writing Samples for Task 1 in IELTS Academic Training & IELTS Gen`
2. **Unbroken zero-space title & filename (`67` chars)**: `Murakami_haruki_koniec_swiata_i_hardboiled_wonderland-TOM-2-STUDENT`
3. **Long multi-author array (`200+` chars)**: `["Rowling", "J. K.", "author", "Rowling", "J. K. Harry Potter and the philosopher's stone", "Rowling", "J. K. Harry Potter and the Chamber of Secrets", "Rowling", "J. K. Harry Potter and the prisoner of Azkaban"]`
4. **Long unbroken URL / note / collection name (`80+` chars without spaces)**.

## Ordered Ticket Breakdown

1. **#14 (P0) — Shelf, Fallback Covers, Catalog & Topbar Overflow Hardening**
   - Scope: `src/app/globals.css`, `src/components/Bookshelf3D.tsx`, `src/components/BookArtwork.tsx`, `src/components/IndexCatalogView.tsx`, `src/components/LibraryApp.tsx`.
2. **#15 (P0) — BookDetailSheet Header, Overview Grid & Split-View Hardening**
   - Scope: `src/components/BookDetailSheet.tsx`.
3. **#16 (P0) — AddBookModal Search, OPDS, Draft Grid & Importer Hardening**
   - Scope: `src/components/AddBookModal.tsx`.
4. **#17 (P1) — Reader, Notes Tab & Journal Canvas Overflow Hardening**
   - Scope: `src/components/EbookReaderPane.tsx`, `src/components/BookNotesTab.tsx`, `src/components/HybridJournalCanvas.tsx`.
5. **#18 (P1) — Secondary Modals Hardening & Playwright Geometric Overflow Regression Suite**
   - Scope: `src/components/DownloadTray.tsx`, `src/components/QuickJumpModal.tsx`, `src/components/ReadingLogModal.tsx`, `src/components/ReadingWrapUpModal.tsx`, `src/components/BirthdayStoryStudio.tsx`, `src/components/AccountModal.tsx`, `src/components/AuthGate.tsx`, and `tests/e2e/responsive-overflow.spec.ts`.
   - Blocked by: `#14`, `#15`, `#16`, `#17`.
