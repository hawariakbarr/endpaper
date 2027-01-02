---
name: project-goals
description: Endpaper's measurable success criteria, numeric baselines, and subsystem guardrails. Load when scoping work, defining acceptance tests, reviewing metrics, or checking if a change is ready to ship.
---

Measurable success criteria for Endpaper (`https://endpaper.site`) and its subsystems. Every change must satisfy its subsystem gate before merge and deploy.

## Overall project targets

- **Host stability:** Production (`ex-libris-mila.service`) stays `active` on 2 vCPU / 3.6 GiB RAM with zero OOM kills of Next.js (`pdf2epub-worker` keeps `OOMScoreAdjust=+500`, API cap `300M`, worker cap `1800M`).
- **Zero data loss:** Pre-deploy WAL checkpoint + `.bak` snapshot succeeds; SQLite schema migrations preserve 100% of existing users, books, collections, sessions, and journal pages.
- **Clean runtime:** Zero `pageerror`, zero unexpected `console.error`, and zero local HTTP `>= 400` responses during verified user journeys.
- **CI and build bar:** `npx tsc --noEmit` (0 errors), full `npx vitest run --no-file-parallelism` (100% pass), `npm run build` (clean), and `CI/verify` green on every PR.

## Subsystem metrics and gates

| Subsystem | Success metric | Hard gate / verification |
|---|---|---|
| **Shelf & Shelf Styles** | Real wheel/touch scroll (`window.scrollY > 0`) reaches and opens the bottom-most book with 20 to 30+ books across `Bookcase`, `Bookshop Ledge`, `Reading Stacks`; `Carousel` resets `scrollY === 0`; every Bookcase spine stays strictly inside `.arch-shelf-ledge` (`375px` to `1440px`); `0` horizontal overflow (`scrollWidth <= innerWidth + 1`). | `npx playwright test tests/e2e/shelf-styles.spec.ts --project=desktop-chromium --project=samsung-s23-chromium` against isolated `VERIFY_BASE_URL` |
| **Search & Discovery** | Local search queries FTS5 (`catalog_index_fts`) with typo/prefix tolerance; external Add Book search streams NDJSON progressively so first results render before slow **Ebook Sources** finish; empty **Ebook Source** responses never poison cache. | `src/lib/__tests__/search-*.test.ts` + `open-catalogs.test.ts` |
| **Reader & PDF Conversion** | Attached PDFs open immediately without blocking on conversion; `pdf2epub` `/readyz` returns HTTP `200`; switching between converted EPUB and **Source PDF** keeps separate annotations intact; reader zoom and toolbar stay inside viewport on desktop and `375px` mobile. | `verify` (`pdf2epub-health`) + `tests/e2e/cross-device.spec.ts` + `tests/e2e/s23-reader-toolbar.spec.ts` against isolated `VERIFY_BASE_URL` |
| **Storage, Journal & Auth** | Concurrent writes stay serialized via SQLite/lock invariants; Personal Journal stays un-deletable and pinned first; sign-in, Active Sessions revocation, and profile updates persist across reload. | `src/lib/__tests__/storage-invariants.formal.test.ts` + `verify` (`auth-sessions`, `profile-update`, `shelf-and-journal`) |
| **Visual & Responsive Polish** | Scrolled content fades behind `.shelf-gallery-scrim` with zero `z-index` bleed over fixed topbar/tabs; no overlapping controls or clipped hover states across `375px`, `768px`, `1110px`, `1280px`, `1440px`. | Screenshot inspection + `tests/e2e/responsive-overflow.spec.ts` + `tests/e2e/shelf-styles.spec.ts` against isolated `VERIFY_BASE_URL` |

## Definition of done

Work is done only when:
1. Every affected subsystem gate above has been executed and observed green on the current build.
2. Live deployment (when requested) confirms `systemctl is-active ex-libris-mila`, local `http://127.0.0.1:3000/api/auth` HTTP `200`, and public `https://endpaper.site/` HTTP `200`.
