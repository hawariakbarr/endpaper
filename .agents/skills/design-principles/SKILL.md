---
name: design-principles
description: Endpaper's durable engineering and product trade-off principles. Load when evaluating a new feature, choosing between architectures, cutting scope, or resolving UX, data, or resource conflicts.
---

Durable decision rules for Endpaper (`Ex Libris, Mila`). Apply these in priority order when two goals collide. Pair with `project-goals` for numeric bounds and `GLOSSARY.md` for canonical terms.

## Priority order (when trade-offs collide)

1. **Data integrity over speed.** Never lose user books, reading progress, annotations, or Personal Journal pages. Keep SQLite WAL writes atomic, migrations backward-compatible, and backups verifiable (`verify-local-storage`).
2. **Calm editorial clarity over feature density.** Preserve the quiet book-and-paper aesthetic across `paper` and `night` Themes. Reject raw external metadata clutter, noisy chrome, or controls that crowd the shelf (see `docs/adr/0001-dual-collections-and-fixed-genre-taxonomy.md`).
3. **Small-VPS survivability over heavy tooling.** Production shares a 2-vCPU, 3.6 GiB RAM Linux host with zero GPU. Prefer local SQLite, FTS5, and bounded serial workers over external services, GPU models, or unbounded RAM spikes (see `docs/adr/0003-local-pdf2epub-service-and-dual-format-storage.md`).
4. **Cross-device usability over desktop-only polish.** Every interaction must work on `375px` mobile touch screens and `1280px` to `1440px` desktops with zero horizontal overflow, zero scroll traps, and real mouse-wheel/touch scrolling.
5. **Deep, single-source modules over clever abstractions.** Compute layout, ranking, and storage invariants in one pure function shared by UI and tests. Never let JS and CSS guess each other's geometry.

## Architectural invariants

- **Pin Personal Journal first.** Every **Shelf View** and **Shelf Style** keeps the un-deletable **Personal Journal** pinned at index `0` and excluded from **Genre** counts.
- **Keep Shelf Style independent of Theme.** Changing **Shelf Style** (`carousel`, `bookcase`, `ledge`, `stacks`) never alters **Theme** (`paper`, `night`) and never mutates **Shelf View** filters.
- **Preserve original user artifacts.** Retain **Source PDF** alongside converted EPUBs and keep per-format bookmarks/annotations separate rather than destructively replacing files.
- **Validate at boundaries, trust internal types.** Normalize external catalog payloads, OPDS feeds, uploads, and persisted DB values at the boundary; keep core logic pure.
- **Isolate verification from live state.** Never test against production port `3000` or `/opt/ex-libris-mila/.data/library.db`. Run browser verification through `verify` on disposable `/tmp/endpaper-verify/` instances.

## Rejection criteria (stop and redesign)

Reject or simplify a proposal when it:
- Requires a paid cloud API, GPU, or >512 MiB steady-state RAM inside Next.js.
- Leaks raw third-party subjects, unisolated `z-index` layers, or viewport-wide `overflow-hidden` onto scrollable views.
- Ships without a real falsifying check (unit invariant or Playwright journey that fails on the bug and passes on the fix).
