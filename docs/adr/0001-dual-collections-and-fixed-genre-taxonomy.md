---
status: accepted
---

# Dual Collections and Fixed Genre Taxonomy

External book catalogs return inconsistent raw subject strings (such as "Fiction / General" or "Books About Books") that fragment filters and clutter the bookshelf when exposed directly. We decided to split categorization into user-created many-to-many **Collections** for personal groupings and a single editable **Genre** per book mapped deterministically to a fixed 14-genre taxonomy (`Literary Fiction`, `Japanese and Asian Lit`, `Fantasy`, `Romance`, `Mystery and Thriller`, `Sci-Fi`, `Historical`, `Manga and Comics`, `Essays`, `Self-Growth`, `Poetry`, `Non-Fiction`, `Children and YA`, `Other`), while keeping raw subjects only as preserved source metadata. This keeps the 3D Shelf and Index calm and readable while giving Mila personal curation alongside clean genre browsing.

## Considered Options

- **Expose raw API categories directly**: Rejected because Google Books, Open Library, and imports emit dozens of overlapping strings that break a calm editorial layout.
- **Freeform user tags only**: Rejected because mixing personal moods with literary genres creates duplicate spellings and gives new books no structured genre until manually tagged.

## Consequences

- Both local JSON storage and Supabase persist Collections, book-to-collection memberships, and a single `genre` per book alongside backward-compatible JSON backup/restore.
- Existing libraries auto-backfill each book's `genre` from raw subjects on load without forcing unwanted starter collections; brand-new empty libraries may seed curated starter collections.
- Goodreads `Bookshelves` and StoryGraph `Tags` map into Collections during CSV import, skipping built-in status shelves.
- `Personal Journal` stays out of Genre counts and only appears inside a Collection if Mila explicitly assigns it.
