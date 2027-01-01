"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpenText, Plus } from "@phosphor-icons/react";
import type {
  Book,
  BookGenre,
  Collection,
  ShelfScope,
  ShelfStyle,
  ShelfTabId
} from "@/types/library";
import { normalizeBookGenre } from "@/lib/categorization";
import {
  bookIndexFromScroll,
  computeBookDimensions,
  computeBookPose,
  computeOpenRingScale,
  normalizeScroll,
  shortestLoopTarget,
  wrapRelativeIndex,
  type BookBoxDimensions
} from "@/lib/shelf-math";
import { BookCoverGraphic, BookSpineGraphic } from "@/components/BookArtwork";
import { ShelfGalleryViews } from "@/components/ShelfGalleryViews";
import { ShelfStyleSwitcher } from "@/components/ShelfStyleSwitcher";
import { ShelfSwitcher } from "@/components/ShelfSwitcher";
import { shelfScopeKey, type ShelfFacetCounts } from "@/lib/categorization";
import { spineThicknessScale } from "@/lib/spine";

interface Bookshelf3DProps {
  books: Book[];
  totalBooksCount: number;
  collections: Collection[];
  collectionCounts: Record<string, number>;
  genreCounts: Array<{ genre: BookGenre; count: number }>;
  facets: ShelfFacetCounts;
  activeScope: ShelfScope;
  switcherOpen: boolean;
  onSwitcherOpenChange: (open: boolean) => void;
  onSelectScope: (scope: ShelfScope) => void;
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onOpenAutoCategorize: () => void;
  activeTab: ShelfTabId;
  tabCounts: Record<ShelfTabId, number>;
  shelfStyle: ShelfStyle;
  onSelectShelfStyle: (style: ShelfStyle) => void;
  jumpTargetBookId: string | null;
  onJumpConsumed: () => void;
  onSelectTab: (tab: ShelfTabId) => void;
  onOpenBook: (book: Book) => void;
  onOpenAddModal: () => void;
  paused: boolean;
}

const SHELF_TABS: Array<{ id: ShelfTabId; label: string }> = [
  { id: "all", label: "All" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
  { id: "want_to_read", label: "Want to Read" },
  { id: "paused", label: "Paused" },
  { id: "favorites", label: "Favorites" }
];

export function Bookshelf3D({
  books,
  totalBooksCount,
  collections,
  collectionCounts,
  genreCounts,
  facets,
  activeScope,
  switcherOpen,
  onSwitcherOpenChange,
  onSelectScope,
  onCreateCollection,
  onOpenAutoCategorize,
  activeTab,
  tabCounts,
  shelfStyle,
  onSelectShelfStyle,
  jumpTargetBookId,
  onJumpConsumed,
  onSelectTab,
  onOpenBook,
  onOpenAddModal,
  paused
}: Bookshelf3DProps) {
  const probeRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const openRingRef = useRef<HTMLButtonElement>(null);
  const tabIndRef = useRef<HTMLDivElement>(null);
  const tabBtnRefs = useRef<Map<ShelfTabId, HTMLButtonElement>>(new Map());
  const bookRefs = useRef<Array<HTMLDivElement | null>>([]);
  const spineRefs = useRef<Array<HTMLDivElement | null>>([]);
  const spineShadeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const coverRefs = useRef<Array<HTMLDivElement | null>>([]);
  const coverShadeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pagesEdgeRefs = useRef<Array<HTMLDivElement | null>>([]);

  const count = books.length;
  const cyclic = count >= 7;
  const copies = cyclic ? 3 : 1;
  const totalSlots = count * copies;

  // Pick initial focus: prefer first currently reading non-journal book on "all", else index 0
  const initialIndex = useMemo(() => {
    if (count === 0) return 0;
    if (activeTab === "all") {
      const idx = books.findIndex(
        (b) => !b.isPersonalJournal && b.status === "reading"
      );
      return idx >= 0 ? idx : 0;
    }
    return 0;
  }, [books, count, activeTab]);

  const [focusedIndex, setFocusedIndex] = useState(initialIndex);

  // Imperative 60fps animation state kept in refs for silky zero-re-render physics
  const animState = useRef({
    s: cyclic ? initialIndex + count : initialIndex,
    T: cyclic ? initialIndex + count : initialIndex,
    hoverSlot: -1,
    activeIdx: initialIndex,
    lifts: new Float32Array(Math.max(1, totalSlots)),
    dims: computeBookDimensions(340) as BookBoxDimensions,
    W: 1280,
    shelfCy: 420,
    mx: -200,
    my: -200,
    hasPointer: false,
    tiltX: 0,
    tiltY: 0,
    dragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartT: 0,
    suppressClickUntil: 0,
    wheelSnapTimer: null as number | null
  });

  const scopeKey = shelfScopeKey(activeScope);

  // Reset shelf scroll when tab/scope/book list shape changes
  useEffect(() => {
    const startPos = cyclic ? initialIndex + count : initialIndex;
    animState.current.s = startPos;
    animState.current.T = startPos;
    animState.current.activeIdx = initialIndex;
    animState.current.lifts = new Float32Array(Math.max(1, totalSlots));
    setFocusedIndex(initialIndex);
    if (shelfStyle !== "carousel" && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [activeTab, scopeKey, count, cyclic, initialIndex, totalSlots, shelfStyle]);

  // Handle quick-search jump to a specific book id (Carousel mode only; gallery handles its own scroll + pulse)
  useEffect(() => {
    if (shelfStyle !== "carousel" || !jumpTargetBookId || count === 0) return;
    const idx = books.findIndex((b) => b.id === jumpTargetBookId);
    if (idx >= 0) {
      animState.current.T = shortestLoopTarget(
        animState.current.T,
        idx,
        count,
        cyclic
      );
    }
    onJumpConsumed();
  }, [shelfStyle, jumpTargetBookId, books, count, cyclic, onJumpConsumed]);

  // Sliding cobalt indicator on shelf tabs
  useEffect(() => {
    const updateIndicator = (instant: boolean) => {
      const ind = tabIndRef.current;
      const btn = tabBtnRefs.current.get(activeTab);
      if (!ind || !btn) return;
      if (instant) ind.classList.add("no-anim");
      ind.style.width = `${btn.offsetWidth}px`;
      ind.style.transform = `translateX(${btn.offsetLeft}px)`;
      if (instant) {
        void ind.offsetWidth;
        ind.classList.remove("no-anim");
      }
    };
    updateIndicator(false);
    let settleTimer: number | null = null;
    const onResize = () => {
      updateIndicator(true);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => updateIndicator(true), 200);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [activeTab, tabCounts, shelfStyle]);

  // Keep latest callbacks in refs for the rAF & DOM event loop
  const booksRef = useRef(books);
  booksRef.current = books;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onOpenBookRef = useRef(onOpenBook);
  onOpenBookRef.current = onOpenBook;

  // Core 3D Shelf Engine rAF loop + pointer/wheel/keyboard interaction (Carousel mode only)
  useEffect(() => {
    if (shelfStyle !== "carousel" || count === 0) return;
    const shelfEl = shelfRef.current;
    const stageEl = stageRef.current;
    const probeEl = probeRef.current;
    if (!shelfEl || !stageEl || !probeEl) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const measure = () => {
      const st = animState.current;
      st.W = window.innerWidth;
      const hPx =
        probeEl.getBoundingClientRect().height ||
        Math.min(window.innerHeight * 0.46, window.innerWidth * 0.3);
      st.dims = computeBookDimensions(hPx);
      stageEl.style.setProperty("--ws-base", `${st.dims.ws.toFixed(2)}px`);
      stageEl.style.setProperty("--ws", `${st.dims.ws.toFixed(2)}px`);
      stageEl.style.setProperty("--d", `${st.dims.d.toFixed(2)}px`);
      const rect = shelfEl.getBoundingClientRect();
      st.shelfCy = rect.top + rect.height / 2;
    };

    measure();
    let orientTimer: number | null = null;
    const scheduleMeasure = () => {
      measure();
      requestAnimationFrame(measure);
      if (orientTimer !== null) window.clearTimeout(orientTimer);
      orientTimer = window.setTimeout(() => {
        orientTimer = null;
        measure();
      }, 200);
    };
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("orientationchange", scheduleMeasure);
    window.visualViewport?.addEventListener("resize", scheduleMeasure);
    const resizeObs =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => measure())
        : null;
    resizeObs?.observe(probeEl);
    resizeObs?.observe(shelfEl);

    const onPointerMoveWindow = (e: PointerEvent) => {
      const st = animState.current;
      if (e.pointerType !== "touch") {
        st.mx = e.clientX;
        st.my = e.clientY;
        st.hasPointer = true;
      }
      if (!st.dragging) return;
      const dx = e.clientX - st.dragStartX;
      if (!st.dragMoved && Math.abs(dx) > 5) {
        st.dragMoved = true;
      }
      if (st.dragMoved) {
        const pitch = st.dims.ws + st.dims.gap;
        const nextT = st.dragStartT - dx / Math.max(pitch, 32);
        st.T = cyclic ? nextT : Math.max(-0.2, Math.min(count - 0.8, nextT));
      }
    };

    const onPointerDownShelf = (e: PointerEvent) => {
      if (pausedRef.current) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const st = animState.current;
      if (st.dragging) return;
      st.dragging = true;
      st.dragMoved = false;
      st.dragStartX = e.clientX;
      st.dragStartT = st.T;
    };

    const endDrag = () => {
      const st = animState.current;
      if (!st.dragging) return;
      st.dragging = false;
      if (st.dragMoved) {
        st.T = cyclic
          ? Math.round(st.T)
          : Math.max(0, Math.min(count - 1, Math.round(st.T)));
        st.suppressClickUntil = performance.now() + 90;
      }
      st.dragMoved = false;
    };

    const onWheel = (e: WheelEvent) => {
      if (pausedRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest("[data-modal='true'], .tabs-nav")) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      const st = animState.current;
      const pitch = st.dims.ws + st.dims.gap;
      const nextT = st.T + (delta / Math.max(pitch, 36)) * 0.45;
      st.T = cyclic ? nextT : Math.max(0, Math.min(count - 1, nextT));
      if (st.wheelSnapTimer !== null) window.clearTimeout(st.wheelSnapTimer);
      st.wheelSnapTimer = window.setTimeout(() => {
        st.T = cyclic
          ? Math.round(st.T)
          : Math.max(0, Math.min(count - 1, Math.round(st.T)));
        st.wheelSnapTimer = null;
      }, 150);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      const st = animState.current;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        st.T = cyclic
          ? Math.round(st.T) - 1
          : Math.max(0, Math.round(st.T) - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        st.T = cyclic
          ? Math.round(st.T) + 1
          : Math.min(count - 1, Math.round(st.T) + 1);
      } else if (e.key === "Enter" && document.activeElement === document.body) {
        e.preventDefault();
        const activeBook = booksRef.current[st.activeIdx];
        if (activeBook) onOpenBookRef.current(activeBook);
      }
    };

    shelfEl.addEventListener("pointerdown", onPointerDownShelf);
    window.addEventListener("pointermove", onPointerMoveWindow);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const st = animState.current;

      // 1. Scroll spring
      const diff = st.T - st.s;
      if (reducedMotion || Math.abs(diff) < 1e-4) {
        st.s = st.T;
      } else if (dt > 0) {
        const k = st.dragging ? 18 : 6.2;
        st.s += diff * (1 - Math.exp(-k * dt));
        if (Math.abs(st.T - st.s) < 1e-4) st.s = st.T;
      }

      // 2. Normalize cyclic or clamp non-cyclic
      const norm = normalizeScroll(st.s, st.T, count, totalSlots, cyclic);
      st.s = norm.s;
      st.T = norm.T;

      // 3. Sync React focused index only when active book actually changes
      const idx = bookIndexFromScroll(st.s, count, cyclic);
      if (idx !== st.activeIdx) {
        st.activeIdx = idx;
        setFocusedIndex(idx);
      }

      // 4. Subtle pointer tilt on centered cover
      const settled = Math.abs(st.T - st.s) < 0.28;
      const onCover =
        st.hasPointer &&
        !pausedRef.current &&
        settled &&
        Math.abs(st.mx - st.W / 2) <= 0.55 * st.dims.d &&
        Math.abs(st.my - st.shelfCy) <= 0.55 * st.dims.H;

      const targetTiltY =
        st.hasPointer && !pausedRef.current
          ? onCover
            ? ((st.mx - st.W / 2) / (0.55 * st.dims.d)) * 8
            : ((st.mx - st.W / 2) / Math.max(st.W, 1)) * 4
          : 0;
      const targetTiltX =
        st.hasPointer && onCover
          ? -((st.my - st.shelfCy) / (st.dims.H / 2)) * 5
          : 0;

      if (reducedMotion) {
        st.tiltX = 0;
        st.tiltY = 0;
      } else if (dt > 0) {
        const alpha = 1 - Math.exp(-7 * dt);
        st.tiltX += (targetTiltX - st.tiltX) * alpha;
        st.tiltY += (targetTiltY - st.tiltY) * alpha;
      }

      // 5. Transform every 3D book slot
      const cullLimit = st.W / 2 + 1.6 * st.dims.d;
      const liftAlpha = reducedMotion ? 1 : dt > 0 ? 1 - Math.exp(-12 * dt) : 0;

      for (let v = 0; v < totalSlots; v++) {
        const el = bookRefs.current[v];
        if (!el) continue;

        const r = wrapRelativeIndex(v, st.s, totalSlots, cyclic);
        const isHoveredSpine =
          !pausedRef.current && st.hoverSlot === v && Math.abs(r) > 0.5;
        const targetLift = isHoveredSpine ? 1 : 0;
        st.lifts[v] += (targetLift - st.lifts[v]) * liftAlpha;
        if (Math.abs(targetLift - st.lifts[v]) < 1e-4) st.lifts[v] = targetLift;

        const pose = computeBookPose(r, st.lifts[v], st.tiltX, st.tiltY, st.dims);

        if (Math.abs(pose.x) > cullLimit) {
          el.style.visibility = "hidden";
          continue;
        }

        el.style.visibility = "visible";
        el.style.zIndex = String(pose.zIndex);
        el.dataset.active = Math.abs(r) < 0.5 ? "true" : "false";

        const book = booksRef.current[v % count];
        const slotWs =
          st.dims.ws * spineThicknessScale(book?.pageCount);
        const halfD = (st.dims.d / 2).toFixed(2);
        const halfWs = (slotWs / 2).toFixed(2);
        const backZ = Math.max(1, st.dims.d / 2 - 2).toFixed(2);

        // Project each face with one combined 4x4 3D matrix (no preserve-3d nesting),
        // keeping Chromium and Safari WebKit 100% visually identical with zero flattening.
        const sp = spineRefs.current[v];
        const spShade = spineShadeRefs.current[v];
        const cv = coverRefs.current[v];
        const cvShade = coverShadeRefs.current[v];
        const pg = pagesEdgeRefs.current[v];
        if (sp) {
          const showSpine = pose.rotY > -88.5;
          sp.style.visibility = showSpine ? "visible" : "hidden";
          if (showSpine) {
            sp.style.transform = `perspective(2200px) ${pose.transform} translateZ(${halfD}px)`;
            if (spShade) {
              spShade.style.opacity = pose.spineShade.toFixed(3);
            }
          }
        }
        if (cv) {
          const showCover = pose.rotY < -1;
          cv.style.visibility = showCover ? "visible" : "hidden";
          if (showCover) {
            cv.style.transform = `perspective(2200px) ${pose.transform} rotateY(90deg) translateZ(${halfWs}px)`;
            if (cvShade) {
              cvShade.style.opacity = pose.coverShade.toFixed(3);
            }
          }
        }
        if (pg) {
          const showPages = pose.rotY < -90.5;
          pg.style.visibility = showPages ? "visible" : "hidden";
          if (showPages) {
            pg.style.transform = `perspective(2200px) ${pose.transform} rotateY(180deg) translateZ(${backZ}px)`;
          }
        }
      }

      // 6. Position Open Journal ring button beside focused cover
      const ring = openRingRef.current;
      if (ring) {
        const scale = computeOpenRingScale(st.T, st.s, pausedRef.current);
        const isCompactLandscape = st.dims.H < 170;
        const left = isCompactLandscape
          ? Math.min(st.W - 36, st.W / 2 + 0.5 * st.dims.d + 10)
          : Math.max(28, st.W / 2 - 0.5 * st.dims.d - 8);
        const top = isCompactLandscape
          ? st.shelfCy + 0.34 * st.dims.H
          : st.shelfCy + 0.36 * st.dims.H;
        const visualScale = isCompactLandscape ? scale * 0.82 : scale;
        ring.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) scale(${visualScale.toFixed(4)})`;
        ring.style.pointerEvents =
          scale > 0.25 && !pausedRef.current ? "auto" : "none";
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("orientationchange", scheduleMeasure);
      window.visualViewport?.removeEventListener("resize", scheduleMeasure);
      resizeObs?.disconnect();
      if (orientTimer !== null) window.clearTimeout(orientTimer);
      shelfEl.removeEventListener("pointerdown", onPointerDownShelf);
      window.removeEventListener("pointermove", onPointerMoveWindow);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      if (animState.current.wheelSnapTimer !== null) {
        window.clearTimeout(animState.current.wheelSnapTimer);
      }
    };
  }, [shelfStyle, count, cyclic, totalSlots]);

  const stepShelf = (delta: number) => {
    const st = animState.current;
    st.T = cyclic
      ? Math.round(st.T) + delta
      : Math.max(0, Math.min(count - 1, Math.round(st.T) + delta));
  };

  const slots = useMemo(() => {
    if (count === 0) return [];
    return Array.from({ length: totalSlots }, (_, v) => ({
      v,
      book: books[v % count]
    }));
  }, [books, count, totalSlots]);

  const focusedBook = books[focusedIndex] || books[0];

  const formatProgressLabel = (book: Book) => {
    if (book.isPersonalJournal) return "RANDOM JOURNAL";
    if (book.isBirthdayEdition) return "DEC 01 · BIRTHDAY EDITION";
    if (book.status === "finished") return "FINISHED";
    if (book.status === "want_to_read") return "WANT TO READ";
    if (book.progressMode === "percent") {
      return `${book.percentComplete}% ON ${book.format.toUpperCase()}`;
    }
    if (book.pageCount) {
      return `P. ${book.currentPage} / ${book.pageCount}`;
    }
    return `P. ${book.currentPage}`;
  };

  return (
    <>
      <div className="h-probe" ref={probeRef} aria-hidden="true" />

      {/* Shelf Switcher + Status Filter Tabs + Shelf Style Switcher */}
      <nav
        className={`tabs-nav ${shelfStyle !== "carousel" ? "is-gallery-mode" : ""}`}
        aria-label="Book shelves"
      >
        <ShelfSwitcher
          totalBooksCount={totalBooksCount}
          matchingCount={books.length}
          collections={collections}
          collectionCounts={collectionCounts}
          genreCounts={genreCounts}
          facets={facets}
          activeScope={activeScope}
          activeTab={activeTab}
          tabCounts={tabCounts}
          open={switcherOpen}
          onOpenChange={onSwitcherOpenChange}
          onSelectScope={onSelectScope}
          onSelectTab={onSelectTab}
          onCreateCollection={onCreateCollection}
          onOpenAutoCategorize={onOpenAutoCategorize}
        />
        <div className="tabs-divider" aria-hidden="true" />
        <div className="tabs-scroll">
          <div className="tabs">
            <div className="tab-ind" ref={tabIndRef} aria-hidden="true" />
            {SHELF_TABS.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`lbl tab-btn ${isActive ? "is-active" : ""}`}
                  aria-current={isActive ? "page" : undefined}
                  ref={(el) => {
                    if (el) tabBtnRefs.current.set(tab.id, el);
                    else tabBtnRefs.current.delete(tab.id);
                  }}
                  onClick={() => onSelectTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="mono text-[9px] opacity-65">
                    {tabCounts[tab.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="tabs-divider" aria-hidden="true" />
        <ShelfStyleSwitcher
          activeStyle={shelfStyle}
          onSelectStyle={onSelectShelfStyle}
        />
      </nav>

      {/* Empty shelf state (intentional editorial copy, never blank) */}
      {count === 0 ? (
        <section
          className="fixed inset-0 flex flex-col items-center justify-center px-6 text-center"
          aria-label="Empty shelf"
        >
          <p className="lbl text-[var(--muted)]">EMPTY SHELF</p>
          <h2 className="serif mt-3 text-3xl font-normal tracking-[-0.02em]">
            Nothing resting on this shelf yet.
          </h2>
          <p className="serif mt-2 max-w-md text-base text-[var(--muted)]">
            {activeScope.kind !== "all"
              ? "Assign books to this Collection or Genre from Index or Book Detail, add a new book, or return to All Books."
              : "Add a book by title, upload an EPUB or Kindle clippings file, or return to all shelves."}
          </p>
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              className="lbl box-btn box-btn-cobalt h-9 px-4"
              onClick={onOpenAddModal}
            >
              <Plus size={13} weight="bold" />
              ADD BOOK
            </button>
            <button
              type="button"
              className="lbl box-btn h-9 px-4"
              onClick={() => {
                onSelectScope({ kind: "all" });
                onSelectTab("all");
              }}
            >
              VIEW ALL
            </button>
          </div>
        </section>
      ) : shelfStyle !== "carousel" ? (
        <ShelfGalleryViews
          style={shelfStyle}
          books={books}
          jumpTargetBookId={jumpTargetBookId}
          onJumpConsumed={onJumpConsumed}
          onOpenBook={onOpenBook}
        />
      ) : (
        <>
          {/* 3D Interactive Spine-to-Cover Shelf */}
          <section
            className="shelf-stage-wrap"
            ref={shelfRef}
            aria-label="Interactive 3D bookshelf"
            data-testid="bookshelf-3d"
            onClick={(e) => {
              if (paused) return;
              const st = animState.current;
              if (performance.now() < st.suppressClickUntil) return;
              if (Math.abs(st.T - st.s) >= 0.3) return;
              const inCoverZone =
                Math.abs(e.clientX - st.W / 2) <= 0.52 * st.dims.d &&
                Math.abs(e.clientY - st.shelfCy) <= 0.52 * st.dims.H;
              if (inCoverZone && focusedBook) {
                onOpenBook(focusedBook);
              }
            }}
          >
            <div className="shelf-stage" ref={stageRef}>
              {slots.map(({ v, book }) => (
                <div
                  key={`${scopeKey}-${activeTab}-${v}-${book.id}`}
                  className="book-3d"
                  data-slot={v}
                  data-book-id={book.id}
                  style={
                    {
                      "--ws": `calc(var(--ws-base, 56px) * ${spineThicknessScale(book.pageCount).toFixed(2)})`
                    } as React.CSSProperties
                  }
                  ref={(el) => {
                    bookRefs.current[v] = el;
                  }}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== "touch") {
                      animState.current.hoverSlot = v;
                    }
                  }}
                  onPointerLeave={() => {
                    if (animState.current.hoverSlot === v) {
                      animState.current.hoverSlot = -1;
                    }
                  }}
                  onClick={(e) => {
                    if (paused) return;
                    const st = animState.current;
                    if (performance.now() < st.suppressClickUntil) return;
                    e.stopPropagation();
                    const r = wrapRelativeIndex(v, st.s, totalSlots, cyclic);
                    if (Math.abs(r) < 0.5) {
                      onOpenBook(book);
                    } else {
                      const target = Math.round(st.T + r);
                      st.T = cyclic
                        ? target
                        : Math.max(0, Math.min(count - 1, target));
                    }
                  }}
                >
                  <div
                    className="book-face book-spine-face"
                    ref={(el) => {
                      spineRefs.current[v] = el;
                    }}
                  >
                    <BookSpineGraphic book={book} />
                    <div
                      className="book-face-shade"
                      aria-hidden="true"
                      ref={(el) => {
                        spineShadeRefs.current[v] = el;
                      }}
                    />
                  </div>
                  <div
                    className="book-face book-cover-face"
                    ref={(el) => {
                      coverRefs.current[v] = el;
                    }}
                  >
                    <BookCoverGraphic book={book} />
                    <div
                      className="book-face-shade"
                      aria-hidden="true"
                      ref={(el) => {
                        coverShadeRefs.current[v] = el;
                      }}
                    />
                  </div>
                  <div
                    className="book-pages-edge"
                    aria-hidden="true"
                    ref={(el) => {
                      pagesEdgeRefs.current[v] = el;
                    }}
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Open Journal Ring beside active cover */}
          <button
            type="button"
            className="open-ring"
            ref={openRingRef}
            aria-label={
              focusedBook
                ? `Open ${focusedBook.title} and its journal`
                : "Open book"
            }
            title="Open book & journal"
            onClick={() => focusedBook && onOpenBook(focusedBook)}
          >
            <BookOpenText size={16} weight="regular" />
          </button>

          {/* Focused Book Caption */}
          {focusedBook && (
            <div className="shelf-caption" aria-live="polite">
              <button
                type="button"
                data-testid="shelf-caption-btn"
                className="group flex w-full max-w-full min-w-0 flex-col items-center gap-2 focus-visible:outline-2"
                onClick={() => onOpenBook(focusedBook)}
              >
                <h1
                  title={focusedBook.title}
                  className="shelf-cap-title transition-colors duration-200 group-hover:text-[var(--cobalt)]"
                >
                  {focusedBook.title}
                </h1>
                <span
                  title={focusedBook.authors.join(", ")}
                  className="lbl shelf-cap-author"
                >
                  {focusedBook.authors.join(", ")}
                </span>
                <div className="lbl shelf-cap-meta">
                  <span>{formatProgressLabel(focusedBook)}</span>
                  {!focusedBook.isPersonalJournal && normalizeBookGenre(focusedBook) && (
                    <>
                      <span aria-hidden="true">/</span>
                      <span>{normalizeBookGenre(focusedBook)}</span>
                    </>
                  )}
                  {focusedBook.publishedYear && (
                    <>
                      <span aria-hidden="true">/</span>
                      <span className="mono">{focusedBook.publishedYear}</span>
                    </>
                  )}
                  {focusedBook.rating && (
                    <>
                      <span aria-hidden="true">/</span>
                      <span className="mono">{focusedBook.rating}/5</span>
                    </>
                  )}
                </div>
              </button>
            </div>
          )}

          {/* Previous / Next Navigation Arrows */}
          {count > 1 && (
            <>
              <button
                type="button"
                className="shelf-arrow shelf-arrow-prev"
                aria-label="Previous book"
                onClick={() => stepShelf(-1)}
              >
                <ArrowLeft size={18} weight="regular" />
              </button>
              <button
                type="button"
                className="shelf-arrow shelf-arrow-next"
                aria-label="Next book"
                onClick={() => stepShelf(1)}
              >
                <ArrowRight size={18} weight="regular" />
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
