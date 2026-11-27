---
title: Cross-Device Responsiveness, Universal Browser Support, and Mobile PDF Reader Zoom
status: ready-for-agent
labels:
  - ready-for-agent
created: 2026-11-27
---

# Cross-Device Responsiveness, Universal Browser Support, and Mobile PDF Reader Zoom

## Problem Statement

Ex Libris, Mila was built with an iPad and desktop layout mindset and breaks down on smaller phones and across different mobile browsers. On a Samsung S23 phone browser (360px viewport), several everyday interactions fail or degrade:

1. In reading mode for PDF books, tapping zoom in (`+`) and zoom out (`-`) produces no visible change on the phone even though zoom works on a laptop browser. Pinch-to-zoom is also blocked by the page viewport lock, leaving small PDF print unreadable on phones.
2. Navigation and chrome overflow or vanish on narrow phones: the three-column floating top bar clips its buttons at 360px, Mila's personal Journal shortcut disappears completely below tablet width, and stacked headers plus multi-row reader toolbars consume nearly half the vertical reading screen.
3. Multiple modals and panels overflow or cramp on 360px screens, including the Reading Ledger weekly streak bubbles, the 12-week consistency grid, Catalog Intake mode tabs, the Book Detail journal progress row, and the Birthday Note close button.
4. Touch-only devices lose access to hover-only controls (such as deleting a saved quote), struggle with undersized pen-toolbar tap targets, and lose bottom controls behind mobile browser address bars due to static `100vh` sizing.
5. Interface copy repeatedly refers to the built-in reader as an "iPad reader" or "iPad Safari" feature even when opened on Android phones, iPhones, or desktop browsers.
6. Automated end-to-end verification currently tests only one desktop Chromium-family viewport (`1280x800`), leaving Android Chromium and iOS/iPadOS WebKit regressions undetected before deployment.

## Solution

Make Ex Libris, Mila work reliably across all common phone, tablet, and desktop viewports in both Chromium-based browsers (Chrome, Edge, Samsung Internet) and WebKit browsers (iOS and iPadOS Safari):

1. Rebuild PDF zoom and panning so every PDF opens at Auto Fit-to-Width for the current viewport, scales smoothly from Fit up to 250% using `+`, `-`, `Fit`, or two-finger pinch-to-zoom, pans cleanly in both directions without clipping either margin, and stays within safe mobile GPU memory limits.
2. Collapse secondary reader controls into a single mobile Reader Settings popover below tablet width so phone readers get a clean single-row bar and maximum page height.
3. Introduce a phone-first navigation shell below tablet width: a compact single-row top bar (brand mark left, Search and Theme right) paired with a fixed bottom pill dock (Shelf/Index, Journal, Add, Ledger, Note) sized with dynamic viewport height (`100dvh`) and safe-area insets, while preserving the existing editorial floating top bar and colophon footer on tablets and desktops.
4. Fix every responsive overflow, overlap, touch-target, hover-dependency, and safe-area defect across the Passcode Gate, Birthday Note, 3D Tactile Bookshelf, Index Catalog View, Quick Jump search, Catalog Intake modal, Reading Ledger modal, Book Detail sheet, and Dual-Layer Hybrid Notebook, and replace iPad-specific copy with device-agnostic wording.
5. Expand automated verification to run Playwright across Chromium and WebKit on five device profiles (Samsung S23, iPhone, iPad Portrait, iPad Landscape, Desktop), deploy the verified build to the live production site, and confirm all five viewports live over HTTPS.

## User Stories

1. As a phone reader on a Samsung S23, I want a PDF book to open automatically fitted to my phone screen width, so that I can start reading immediately without scrolling sideways or staring at a tiny shrunken page.
2. As a phone reader, I want tapping the PDF zoom in (`+`) button to enlarge the rendered PDF page beyond my screen width up to 250%, so that small print and footnotes become easy to read.
3. As a phone reader, I want tapping the PDF zoom out (`-`) button to shrink a zoomed PDF page back down smoothly, so that I can step back to a wider view whenever needed.
4. As a phone reader, I want a one-tap Fit button in the PDF controls, so that I can return instantly from any zoom level to exact fit-to-width framing.
5. As a phone or tablet reader, I want to pinch with two fingers directly on a PDF page to zoom in and out smoothly around my focal point, so that reading feels natural on touchscreens.
6. As a phone reader viewing a zoomed-in PDF, I want to pan freely left, right, up, and down across the entire page without the left margin getting cut off or stuck, so that every word on every line stays reachable.
7. As a phone reader viewing a zoomed-in PDF, I want horizontal panning gestures not to trigger accidental page turns, so that I can read across wide lines without jumping to the next page.
8. As a phone reader viewing a PDF at fit-to-width, I want a clean single-finger horizontal swipe to turn to the previous or next page while vertical scrolling still works, so that one-handed reading stays effortless.
9. As a phone or tablet reader using two fingers to pinch-zoom a PDF, I want the pinch release never to trigger an accidental page turn, so that zooming stays predictable.
10. As an iPhone or Samsung S23 reader zooming a PDF to 250% on a high-DPI display, I want the canvas resolution capped safely within browser GPU memory limits, so that pages stay crisp and never turn blank in Safari WebKit or mobile Chromium.
11. As a phone reader in reading mode, I want secondary reader options (Paper/Sepia/Night theme pills, Auto-timer, file size badge, replace ebook, remove ebook) tucked into a compact Reader Settings popover, so that the book page occupies almost the entire screen height.
12. As a tablet or desktop reader in reading mode, I want the full reader toolbar and Split-View Journal toggle directly visible on the top bar, so that wider screens keep one-click access to every control.
13. As a phone reader viewing an EPUB book, I want `A-` and `A+` font scaling, chapter navigation, swipe page turns, and theme switching to fit within the phone screen without clipping, so that EPUB books read cleanly in both Chrome and Safari.
14. As a phone reader using Focus Mode, I want the sheet header hidden and the bottom Prev/Next bar padded above the phone gesture indicator, so that I get an uncluttered full-screen reading view with unobstructed page controls.
15. As a phone reader selecting a passage in a PDF or EPUB, I want the highlight-to-quote banner to wrap cleanly within 360px, so that I can save quotes to Mila's Quotes without horizontal clipping.
16. As a phone visitor on the main shelf, I want a compact top bar showing the library title on the left and Search plus Theme toggles on the right with zero crowding or clipping at 360px, so that the header looks calm and balanced on narrow screens.
17. As a phone visitor, I want a bottom pill navigation dock giving one-tap access to Shelf/Index, Mila's personal Journal, Add Book, Reading Ledger, and Birthday Note, so that no feature is hidden on mobile.
18. As an iPad or desktop visitor, I want to keep the existing floating editorial top bar and colophon footer unchanged, so that larger screens preserve their calm stationery layout.
19. As a mobile browser user on Android Chrome, Samsung Internet, or iOS Safari, I want the app shell and full-screen overlays to use dynamic viewport height (`100dvh`) and safe-area insets, so that bottom docks, reader navigation bars, and modals never hide behind browser toolbars or home indicators.
20. As a mobile user rotating my phone or opening the site with the browser address bar expanded, I want the 3D Tactile Bookshelf, Shelf Filter Tabs, Active Book Caption, and navigation arrows to stay separated with zero overlap, so that titles and controls never collide.
21. As a mobile user browsing the 3D Tactile Bookshelf on a narrow screen, I want the floating Open Ring button beside the centered cover to stay comfortably inside the viewport bounds, so that it is never clipped off the left edge.
22. As a mobile user opening the Book Detail sheet, I want the top header (Shelf back button, Read/Journal/Info view switch, and Favorite star) to stay compact without wrapping into three tall rows, so that content starts near the top of the screen.
23. As a mobile user updating my reading progress inside the Book Journal view, I want the Page/Kindle % toggle, progress input, Update button, and reading timer controls to wrap neatly inside 360px, so that the bar never overflows horizontally.
24. As a mobile user opening the Dual-Layer Hybrid Notebook, I want comfortable tap sizes for ink color swatches and Undo/Redo/Clear buttons, so that switching tools with a finger feels reliable.
25. As a touch-screen user viewing saved quotes in the Hybrid Notebook, I want the delete quote action visible without requiring mouse hover, so that I can manage quotes on phones and tablets.
26. As a touch-screen user writing with a stylus while Palm Rejection is enabled, I want finger touches to scroll the notebook smoothly instead of being blocked by the drawing layer, so that palm rejection behaves as promised.
27. As a touch-screen user repositioning a converted Spatial Note on the notebook page, I want dragging the note handle to move the note cleanly without scrolling the page underneath, so that margin notes stay easy to arrange on mobile.
28. As a phone user reading a converted Spatial Note on a narrow notebook sheet, I want the note box to maintain a readable minimum width while staying inside the page bounds, so that note text never squashes into an unreadable narrow column.
29. As a phone user adding a quote inside the Hybrid Notebook, I want the location input field to shrink fluidly with the container width, so that the quote composer never causes horizontal page scrolling.
30. As a phone user opening the Reading Ledger modal, I want the Member Card, 7-day weekly streak circles, lifetime counters, and 12-week consistency calendar to fit completely within 360px, so that every day bubble and square stays readable without horizontal overflow.
31. As a phone user opening the Catalog Intake modal, I want the mode tabs (Search, Upload, Manual), search input, metadata fields (Year, Pages, ISBN), and Kindle/CSV batch headers to fit cleanly without overflowing or squeezing fields, so that adding books on a phone is frictionless.
32. As a phone user opening Quick Jump search, I want a tappable Close button inside the search header instead of only a desktop `ESC` key hint, so that I can dismiss search easily even when the mobile keyboard covers the backdrop.
33. As a phone user opening the Birthday Note modal, I want the Close button aligned in a clean header row beside the greeting instead of floating over the title text, so that the letter reads cleanly on 360px screens.
34. As a user browsing the Index Catalog View on a phone, tablet, or desktop, I want search controls, shelf filter chips, and book cards to wrap cleanly with zero horizontal overflow, so that browsing by list works on every screen size.
35. As a user unlocking the Passcode Gate on a phone, I want the unlock card centered within dynamic viewport height with comfortable input sizing and device-agnostic description text, so that signing in feels native on any device.
36. As a reader using Android, iPhone, Windows, macOS, or iPad across Chrome, Edge, Samsung Internet, or Safari, I want interface copy to refer to the "built-in reader" and "your browser" rather than assuming an iPad, so that the app welcomes every device equally.
37. As a maintainer, I want automated Playwright tests running across both Chromium and WebKit on five device profiles (Samsung S23, iPhone, iPad Portrait, iPad Landscape, Desktop) that assert zero overflow, zero overlapping navigation elements, genuine PDF zoom and pan growth, EPUB rendering, and zero console or network errors, so that responsive regressions cannot ship unnoticed.
38. As the site owner, I want the verified release deployed to the production VPS and checked live over HTTPS across all five device profiles, so that I know the live site works cleanly on Samsung S23, iPhone, iPad, and desktop browsers.

## Implementation Decisions

### Universal Viewport & Safe-Area Foundation

- Remove the viewport zoom lock (`maximumScale` and `userScalable: false`) from the root viewport configuration so mobile browsers preserve standard accessibility zoom and do not fight touch zoom interactions, and enable cover viewport fitting so `env(safe-area-inset-*)` values apply on notched Android and iOS devices.
- Replace static `100vh` and `90vh` viewport heights across the library shell, Passcode Gate, full-screen Book Detail sheet, and centered modal cards with dynamic viewport height units (`100dvh` and `90dvh`) paired with safe-area top and bottom padding.
- Replace all hardcoded "iPad reader" and "iPad Safari" user-facing strings across the Passcode Gate, Book Detail sheet, Catalog Intake modal, Reading Ledger modal, and Built-in Ebook Reader pane with device-agnostic wording ("built-in reader" and "your browser").

### Phone Navigation Shell & 3D Bookshelf Geometry

- Split top-level navigation cleanly at the `768px` breakpoint:
  - Below `768px`, render the top bar as a flexible two-sided bar with the brand mark on the left and compact Search and Theme buttons on the right, eliminating symmetric three-column overflow at 360px.
  - Below `768px`, render a fixed bottom pill dock pinned above `env(safe-area-inset-bottom)` with five clear touch targets (`>= 44px` tap height): Shelf/Index switch, Mila's personal Journal, Add Book, Reading Ledger, and Birthday Note. Hide the duplicate floating footer bar on phones.
  - At `768px` and above (iPad Portrait, iPad Landscape, Desktop), keep the existing three-column floating editorial top bar and colophon footer unchanged.
- Adjust 3D Bookshelf stage vertical layout rules on narrow and short viewports:
  - Bound book height (`--H`) using dynamic viewport units on phones so the shelf never crowds the top bar or bottom dock even when a mobile browser's URL bar is expanded or the phone rotates to landscape.
  - Clamp the Shelf Filter Tabs top offset below the top bar and clamp the Active Book Caption above the bottom dock with two-line title truncation so long book titles never overlap bottom navigation.
  - Clamp the floating Open Ring horizontal coordinate inside a minimum left margin so it remains fully visible on narrow screens.

### PDF Reader Zoom, Panning, Pinch-to-Zoom & Collapsible Mobile Toolbar

- Introduce a pure PDF zoom geometry module encapsulating:
  - Dynamic Fit-to-Width scale calculation from container width, horizontal padding, and intrinsic page width at scale 1.
  - Zoom multiplier clamping (`0.75` to `2.5` relative to Fit-to-Width, default `1.0`).
  - Pinch focal-point scroll offset calculation so zooming keeps the reader's focal point centered under their fingers.
  - Safe GPU canvas pixel-area capping (`width * height <= 12_000_000`) to prevent WebKit and high-DPR Android blank-canvas failures at 250% zoom.
- Update the Built-in Ebook Reader pane for PDF documents:
  - Observe scroll viewport container width via `ResizeObserver` to maintain accurate Fit-to-Width scaling across orientation changes, split-view toggles, and focus mode transitions.
  - Remove the `max-w-full` constraint from the rendered PDF canvas so zoom multipliers above `1.0` genuinely grow the canvas past viewport width on phones.
  - Render the canvas inside an `overflow-auto` scroll container with a fit-content minimum-full-width centered inner wrapper (`items-start` outer alignment + auto horizontal margins on the inner canvas wrapper) so zoomed pages stay centered when narrower than the viewport and pan smoothly to both left and right edges without clipping when wider than the viewport.
  - Support two-axis touch scrolling (`pan-x pan-y`) when zoomed in and attach two-finger pinch-to-zoom listeners (`touchstart`, `touchmove`, `touchend` when exactly two touch points are active) that apply instant smooth transform preview during the pinch gesture and commit a crisp PDF.js re-render upon finger release.
  - Restrict single-finger horizontal page-turn swipes (for both PDF and EPUB) to single-touch gestures (`touches.length === 1`) with clear horizontal dominance (`|dx| > |dy| * 1.4`), and disable PDF swipe page turns whenever zoomed beyond fit (`zoomMultiplier > 1.05`).
- Restructure the Built-in Ebook Reader toolbar below `768px`:
  - Keep one compact primary bar on phones showing Chapters (EPUB only), zoom controls (`-`, zoom percentage / `Fit`, `+` for PDF; `A-`, `%`, `A+` for EPUB), a Reader Settings popover toggle, and Focus Mode toggle.
  - Move secondary controls (file format/size/offline status badge, Paper/Sepia/Night theme pills, Auto-timer toggle, Replace ebook, Remove ebook) into the collapsible Reader Settings popover on phones, while keeping them inline on tablets and desktops.
  - Add safe-area bottom padding to the bottom Prev/Next navigation bar.

### Sheet, Notebook & Modal Mobile Ergonomics

- Book Detail Sheet: keep the mobile header to a compact single row on phones (compact Shelf back control, tighter segmented view labels `Read / Journal / Info` below `640px`, Favorite toggle) and enable wrapping on the Journal progress and reading timer bar so it fits inside 360px without horizontal overflow.
- Dual-Layer Hybrid Notebook: increase touch targets on ink color swatches and Undo/Redo/Clear controls, keep quote delete actions visible on touchscreens without requiring hover, disable native touch scrolling on the Spatial Note drag handle so dragging moves notes instead of scrolling, allow vertical finger scrolling on the ink canvas layer when Palm Rejection is enabled, clamp Spatial Note minimum readable width while preventing horizontal overflow, and make the quote location field fluid.
- Reading Ledger Modal: tighten mobile modal and card padding, adjust the 7-day weekly streak grid sizing so all seven day bubbles fit comfortably inside 360px, and display the 12-week reading consistency heatmap in a 12-column grid on phones while keeping the 21-column grid on tablets and desktops.
- Catalog Intake Modal: make mode tabs horizontally scrollable with concise mobile labels so they never overflow 360px, stack the Year/Pages/ISBN grid cleanly on narrow phones, allow the search form and Kindle/CSV batch headers to wrap gracefully, and keep modal confirmation footers wrappable.
- Quick Jump Modal: replace the desktop-only `ESC` indicator on phones with a tappable Close button while retaining the `ESC` hint on larger screens.
- Birthday Note Modal: align the Close button inside a flex header row beside the greeting and date so it never overlaps text on narrow phones.
- Index Catalog View: verify and ensure header controls, search input, shelf filters, and book cards stay free of horizontal overflow across all viewports.

### Production Rollout Scope

- Commit all verified changes locally on `main` (without pushing to a remote or triggering external release workflows unless explicitly requested).
- Sync the verified build to the production VPS, build cleanly on the host, restart the application service, verify healthy service status and clean logs, and run a live read-only Playwright cross-device check across all five profiles against the live HTTPS domain.

## Testing Decisions

### What Makes a Good Test

Tests verify only external, user-observable behavior through real interfaces, never internal React state, hook order, CSS class names, or private helper plumbing:

- Layout integrity is verified through real rendered DOM geometry: document horizontal overflow (`scrollWidth <= innerWidth`), interactive element containment within the viewport, non-overlapping bounding boxes between top chrome, shelf content, and bottom navigation, and adequate touch target dimensions.
- PDF zoom and panning are verified through real PDF.js canvas rendering: initial rendered canvas fits inside the viewport, clicking `+` grows the rendered bounding box width measurably beyond the fit width, the scroll container becomes horizontally scrollable and pans cleanly from left edge (`scrollLeft === 0`) to right edge without clipping, two-finger pinch-zoom increases rendered size, `Fit` resets back to viewport width, and page navigation advances cleanly.
- EPUB reading is verified through real EPUB.js rendering in both Chromium and WebKit: book text renders, font size controls function, Chapters drawer fits within the screen, and page turns work.
- Every browser session enforces zero uncaught runtime page errors, zero unexpected console errors, and zero local HTTP 4xx/5xx responses.

### Testing Seams & Modules Covered

1. Primary seam (highest, existing): the Playwright E2E test suite running against the real production-built Next.js server across five configured browser/device projects, serialized cleanly (`workers: 1`) to protect shared local library data with automatic backup and restore:
   - Desktop Chromium (`1280x800`): full existing library regression suite plus layout invariants.
   - Samsung S23 Chromium (`360x780`, touch, 3x DPR): full cross-device layout, navigation dock, modals, EPUB, and PDF zoom/pan/pinch verification.
   - iPhone WebKit (`390x844`, touch, 3x DPR): same cross-device suite under WebKit to verify Safari `100dvh`, safe-area layout, GPU canvas DPR cap, and EPUB iframe touch.
   - iPad Portrait WebKit (`768x1024`, touch, 2x DPR): tablet floating top bar, modals, Hybrid Notebook, and reader verification.
   - iPad Landscape WebKit (`1024x768`, touch, 2x DPR): tablet Split-View Journal side-by-side reader and full catalog verification.
   - Live HTTPS read-only smoke verification using the same Playwright browser seam against the production deployment across all five profiles.
2. Secondary seam (existing unit seam): Vitest unit tests covering the new pure PDF zoom geometry module (Fit-to-Width scale calculation, zoom clamping, pinch focal-point scroll offset math, and safe GPU DPR capping).

### Prior Art in the Codebase

- Existing end-to-end suite already provides the production-server Playwright harness, automatic library snapshot backup/restore, runtime console/network error guards, and synthetic multi-page EPUB and PDF fixture generators.
- Existing Vitest unit test suite already tests pure geometry and domain modules directly (such as 3D bookshelf pose math, spine color contrast, reading metrics, parsers, and auth rate limiting) with zero framework mocking.

## Out of Scope

- Firefox desktop or Firefox mobile Playwright automation (deferred to keep the E2E matrix focused on Chromium and WebKit, which cover Chrome, Edge, Samsung Internet, and iOS/iPadOS Safari).
- Rewriting the 3D Bookshelf physics engine or replacing EPUB.js / PDF.js with alternative rendering engines.
- Adding new backend database tables, changing Supabase migrations, or altering existing REST API contracts.
- Automated visual pixel-diff snapshots gated in external CI (visual inspection of captured multi-device screenshots is performed manually during verification instead).
- Pushing to a remote git repository or executing automated release workflows without explicit user permission.

## Further Notes

- Triage status: `ready-for-agent`. Because this repository does not yet have a remote git origin or configured issue tracker, this spec is published locally in the repository specs directory. Once a GitHub or Linear issue tracker is connected, this document can be posted verbatim as an issue with the `ready-for-agent` label.
- Live deployment target for post-verification rollout: the production VPS serving `https://milis-bookshelf.my.id` (`43.163.89.252`).
- Existing data protection: all local E2E runs must continue backing up and restoring the local library data file and cleaning up temporary test covers and ebooks.
