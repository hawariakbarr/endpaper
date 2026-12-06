# Ex Libris, Mila

Mila's personal digital library and reading journal for shelving books, organizing them into collections and genres, reading attached ebooks, and keeping notebook pages.

## Language

**Book**:
A published work shelved in Mila's library, tracked with reading status, format, progress, optional attached ebook, and journal pages.
_Avoid_: Item, record, entry

**Personal Journal**:
The permanent, un-deletable blank notebook pinned first on the shelf for freeform pages not tied to a single book.
_Avoid_: Diary, general notes

**Reading Status**:
A book's stage in Mila's reading lifecycle: Reading, Finished, Want to Read, or Paused.
_Avoid_: State, progress bucket

**Collection**:
A user-created, named shelf grouping (such as "Cozy Tokyo" or "Manga") that can hold any number of books, where a single book can belong to multiple collections.
_Avoid_: Folder, tag, category, custom shelf

**Genre**:
A single curated classification assigned to a book from the fixed 14-genre taxonomy, mapped from metadata and editable by Mila.
_Avoid_: Category, subject, raw tag

**Raw Subjects**:
Unnormalized subject strings imported from external book catalogs or files, preserved as source metadata rather than shown as shelf filters.
_Avoid_: Genres, tags, categories

**Shelf View**:
The active slice of Mila's library shown on the 3D Shelf or Index, formed by intersecting an optional Collection or Genre with a Reading Status tab or Favorites.
_Avoid_: Filter preset, tab group, view state

**Ebook Source**:
An approved public-domain, open-access, or self-hosted catalog (Personal OPDS, Standard Ebooks, Project Gutenberg, Internet Archive public domain, or DOAB) that supplies metadata and legal downloadable EPUB or PDF files.
_Avoid_: Scraper, mirror, provider

**Personal OPDS**:
Mila's own configured OPDS 1.2 or 2.0 feed (from Calibre-Web, Kavita, or Komga) used to discover and download personally owned ebooks into Ex Libris, Mila.
_Avoid_: Custom server, private feed

**Ebook Download**:
An asynchronous transfer that fetches an EPUB or PDF from an Ebook Source (or uploads a local file) and attaches it to a Book on a user's shelf, tracking transfer stage and live byte progress in the foreground modal or background Download Tray.
_Avoid_: Attach job, background sync, file task
