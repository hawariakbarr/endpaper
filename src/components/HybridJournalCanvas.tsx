"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getStroke } from "perfect-freehand";
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  DotsSixVertical,
  DownloadSimple,
  Eraser,
  Eye,
  EyeSlash,
  HandPalm,
  ImageSquare,
  PenNib,
  Plus,
  Quotes,
  ScribbleLoop,
  Sparkle,
  TextT,
  Trash,
  X
} from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";
import { downloadDataUrl, renderQuoteCardPng } from "@/lib/card-export";
import type {
  BookQuote,
  InkColor,
  InkStroke,
  InkStrokePoint,
  JournalPage,
  PaperStyle,
  SpatialNote
} from "@/types/library";

interface HybridJournalCanvasProps {
  bookTitle: string;
  bookAuthors: string[];
  theme: "paper" | "night";
  page: JournalPage;
  aiConfigured: boolean;
  onChangePage: (updated: JournalPage) => void;
}

type ToolMode = "type" | "pen-text" | "pen-ink";

const LOGICAL_W = 1000;
const LOGICAL_H = 1280;
const EMPTY_NOTE_PLACEHOLDER = "Tap to type handwritten note...";

const INK_COLORS: Array<{ hex: InkColor; label: string }> = [
  { hex: "#1F3FB0", label: "Cobalt Ink" },
  { hex: "#141414", label: "Charcoal" },
  { hex: "#9E3B2B", label: "Terracotta" },
  { hex: "#2E5A44", label: "Forest" }
];

function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return "";
  const d = stroke.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...stroke[0], "Q"] as Array<string | number>
  );
  d.push("Z");
  return d.join(" ");
}

function normalizeStrokePoints(points: InkStrokePoint[]): InkStrokePoint[] {
  if (points.length === 1) {
    const p0 = points[0];
    return [
      p0,
      {
        x: p0.x + 0.35,
        y: p0.y + 0.35,
        pressure: p0.pressure
      }
    ];
  }
  return points;
}

function strokeToPath(
  points: InkStrokePoint[],
  width: number,
  isComplete = true
): string {
  if (points.length === 0) return "";
  const normalized = normalizeStrokePoints(points);
  const hasRealPressure = normalized.some(
    (p) => Math.abs(p.pressure - 0.5) > 0.02
  );
  const input = normalized.map((p) => [p.x, p.y, p.pressure]);
  const outline = getStroke(input, {
    size: width,
    thinning: 0.52,
    smoothing: 0.58,
    streamline: 0.5,
    simulatePressure: !hasRealPressure,
    last: isComplete
  });
  return getSvgPathFromStroke(outline);
}

function strokeToPixelPath(
  stroke: InkStroke,
  widthPx: number,
  heightPx: number,
  isComplete = true
): string {
  const sx = Math.max(240, widthPx) / LOGICAL_W;
  const sy = Math.max(240, heightPx) / LOGICAL_H;
  const pxPoints = stroke.points.map((p) => ({
    x: p.x * sx,
    y: p.y * sy,
    pressure: p.pressure
  }));
  const scaledWidth = Math.max(2.6, stroke.width * ((sx + sy) / 2));
  return strokeToPath(pxPoints, scaledWidth, isComplete);
}

function renderStrokesToPng(
  strokes: InkStroke[],
  sheetWidthPx: number,
  sheetHeightPx: number
): {
  dataUrl: string;
  xPct: number;
  yPct: number;
  widthPct: number;
} | null {
  const allPts = strokes.flatMap((s) => s.points);
  if (allPts.length < 1) return null;

  // Map logical coordinates back to true rendered pixel aspect ratio so OCR never sees stretched letters
  const wPx = Math.max(300, sheetWidthPx || LOGICAL_W);
  const hPx = Math.max(300, sheetHeightPx || LOGICAL_H);
  const sx = wPx / LOGICAL_W;
  const sy = hPx / LOGICAL_H;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minLogX = Infinity;
  let minLogY = Infinity;
  let maxLogX = -Infinity;

  for (const p of allPts) {
    const px = p.x * sx;
    const py = p.y * sy;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (p.x < minLogX) minLogX = p.x;
    if (p.y < minLogY) minLogY = p.y;
    if (p.x > maxLogX) maxLogX = p.x;
  }

  const pad = 36;
  const boxX = minX - pad;
  const boxY = minY - pad;
  const boxW = Math.max(120, maxX - minX + pad * 2);
  const boxH = Math.max(80, maxY - minY + pad * 2);

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(boxW * scale);
  canvas.height = Math.round(boxH * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-boxX, -boxY);

  const avgScale = (sx + sy) / 2;
  for (const stroke of strokes) {
    const pxPoints = stroke.points.map((p) => ({
      x: p.x * sx,
      y: p.y * sy,
      pressure: p.pressure
    }));
    const nibWidth = Math.max(3.6, stroke.width * avgScale);
    const pathD = strokeToPath(pxPoints, nibWidth, true);
    if (!pathD) continue;
    const p2d = new Path2D(pathD);
    ctx.fillStyle = "#111111";
    ctx.fill(p2d);
  }

  const widthPct = Math.max(
    22,
    Math.min(54, ((maxLogX - minLogX) / LOGICAL_W) * 100 + 12)
  );
  const rawXPct = Math.max(2, (minLogX / LOGICAL_W) * 100);
  const xPct = Math.max(2, Math.min(Math.min(94, 96 - widthPct), rawXPct));

  return {
    dataUrl: canvas.toDataURL("image/png"),
    xPct,
    yPct: Math.max(2, Math.min(84, (minLogY / LOGICAL_H) * 100)),
    widthPct
  };
}

export function HybridJournalCanvas({
  bookTitle,
  bookAuthors,
  theme,
  page,
  aiConfigured,
  onChangePage
}: HybridJournalCanvasProps) {
  const [tool, setTool] = useState<ToolMode>("type");
  const [inkColor, setInkColor] = useState<InkColor>("#1F3FB0");
  const [autoConvert, setAutoConvert] = useState(true);
  const [palmRejection, setPalmRejection] = useState(false);

  const [activeStroke, setActiveStroke] = useState<InkStroke | null>(null);
  const [pendingStrokeIds, setPendingStrokeIds] = useState<string[]>([]);
  const [converting, setConverting] = useState(false);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: LOGICAL_W,
    h: LOGICAL_H
  });
  const [quoteCardPreview, setQuoteCardPreview] = useState<{
    quote: BookQuote;
    cardTheme: "paper" | "night";
    dataUrl: string;
  } | null>(null);

  // Undo / Redo history for canvas strokes & spatial notes
  const [undoStack, setUndoStack] = useState<
    Array<{ inkStrokes: InkStroke[]; spatialNotes: SpatialNote[] }>
  >([]);
  const [redoStack, setRedoStack] = useState<
    Array<{ inkStrokes: InkStroke[]; spatialNotes: SpatialNote[] }>
  >([]);

  // Quote composer state
  const [showQuoteInput, setShowQuoteInput] = useState(false);
  const [newQuoteText, setNewQuoteText] = useState("");
  const [newQuoteLoc, setNewQuoteLoc] = useState("");

  // Dragging positioned margin note state (live preview + single commit on pointerup)
  const [dragNote, setDragNote] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origXPct: number;
    origYPct: number;
    curXPct: number;
    curYPct: number;
  } | null>(null);

  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const idleTimerRef = useRef<number | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const autoAttemptedIdsRef = useRef<Set<string>>(new Set());
  const toolRef = useRef<ToolMode>(tool);
  toolRef.current = tool;
  const autoConvertRef = useRef(autoConvert);
  autoConvertRef.current = autoConvert;
  const palmRejectionRef = useRef(palmRejection);
  palmRejectionRef.current = palmRejection;
  const pendingStrokeIdsRef = useRef(pendingStrokeIds);
  pendingStrokeIdsRef.current = pendingStrokeIds;
  const convertingRef = useRef(converting);
  convertingRef.current = converting;
  const pageRef = useRef(page);
  pageRef.current = page;

  const commitPage = useCallback(
    (recipe: JournalPage | ((cur: JournalPage) => JournalPage)) => {
      const next =
        typeof recipe === "function" ? recipe(pageRef.current) : recipe;
      pageRef.current = next;
      onChangePage(next);
    },
    [onChangePage]
  );

  // Measure drawing body container for undistorted SVG stroke paths and accurate OCR aspect ratio
  useEffect(() => {
    const el = canvasAreaRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w >= 120 && h >= 120) {
        setCanvasSize((prev) =>
          Math.abs(prev.w - w) >= 2 || Math.abs(prev.h - h) >= 2
            ? { w, h }
            : prev
        );
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-grow body textarea so typed text and spatial ink/notes share one non-scrolling plane
  useEffect(() => {
    const ta = bodyTextareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.max(540, ta.scrollHeight)}px`;
  }, [page.bodyText, page.id]);

  // Clear pending state and abort any in-flight OCR when switching pages or unmounting
  useEffect(() => {
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    detachWindowStrokeListeners();
    autoAttemptedIdsRef.current.clear();
    setPendingStrokeIds([]);
    activeStrokeRef.current = null;
    activePointerIdRef.current = null;
    setActiveStroke(null);
    setEditingNoteId(null);
    setOcrMessage(null);
    setUndoStack([]);
    setRedoStack([]);
    return () => {
      ocrAbortRef.current?.abort();
    };
  }, [page.id]);

  // Keep pendingStrokeIds pruned to surviving unconverted strokes (handles Undo / Clear)
  useEffect(() => {
    setPendingStrokeIds((prev) => {
      if (prev.length === 0) return prev;
      const validIds = new Set(
        page.inkStrokes.filter((s) => s.mode === "ink").map((s) => s.id)
      );
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [page.inkStrokes]);

  // Prevent iPadOS Safari native vertical scroll / loupe from cancelling an active Apple Pencil stroke
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const preventStylusGesture = (ev: TouchEvent) => {
      const hasStylusTouch = Array.from(ev.touches).some(
        (t) => (t as Touch & { touchType?: string }).touchType === "stylus"
      );
      if (activeStrokeRef.current !== null || hasStylusTouch) {
        if (ev.cancelable) ev.preventDefault();
      }
    };
    svg.addEventListener("touchstart", preventStylusGesture, { passive: false });
    svg.addEventListener("touchmove", preventStylusGesture, { passive: false });
    return () => {
      svg.removeEventListener("touchstart", preventStylusGesture);
      svg.removeEventListener("touchmove", preventStylusGesture);
    };
  }, []);

  // Auto-dismiss transient OCR status message after 5s
  useEffect(() => {
    if (!ocrMessage || pendingStrokeIds.length > 0 || converting) return;
    const t = window.setTimeout(() => setOcrMessage(null), 5000);
    return () => window.clearTimeout(t);
  }, [ocrMessage, pendingStrokeIds.length, converting]);

  const pushHistory = useCallback(() => {
    const cur = pageRef.current;
    setUndoStack((prev) => [
      ...prev.slice(-24),
      {
        inkStrokes: structuredClone(cur.inkStrokes),
        spatialNotes: structuredClone(cur.spatialNotes)
      }
    ]);
    setRedoStack([]);
  }, []);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    const cur = pageRef.current;
    setRedoStack((r) => [
      ...r,
      {
        inkStrokes: structuredClone(cur.inkStrokes),
        spatialNotes: structuredClone(cur.spatialNotes)
      }
    ]);
    setUndoStack((u) => u.slice(0, -1));
    commitPage((latest) => ({
      ...latest,
      inkStrokes: prev.inkStrokes,
      spatialNotes: prev.spatialNotes
    }));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    const cur = pageRef.current;
    setUndoStack((u) => [
      ...u,
      {
        inkStrokes: structuredClone(cur.inkStrokes),
        spatialNotes: structuredClone(cur.spatialNotes)
      }
    ]);
    setRedoStack((r) => r.slice(0, -1));
    commitPage((latest) => ({
      ...latest,
      inkStrokes: next.inkStrokes,
      spatialNotes: next.spatialNotes
    }));
  };

  const convertPendingStrokes = useCallback(
    async (idsToConvert: string[]) => {
      if (idsToConvert.length === 0) return;
      for (const id of idsToConvert) {
        autoAttemptedIdsRef.current.add(id);
      }
      const curPage = pageRef.current;
      const targetStrokes = curPage.inkStrokes.filter(
        (s) => idsToConvert.includes(s.id) && s.mode === "ink"
      );
      if (targetStrokes.length === 0) {
        setPendingStrokeIds((prev) =>
          prev.filter((id) => !idsToConvert.includes(id))
        );
        return;
      }

      const areaRect = canvasAreaRef.current?.getBoundingClientRect();
      const rendered = renderStrokesToPng(
        targetStrokes,
        areaRect?.width || LOGICAL_W,
        areaRect?.height || LOGICAL_H
      );
      if (!rendered) {
        setPendingStrokeIds((prev) =>
          prev.filter((id) => !idsToConvert.includes(id))
        );
        return;
      }

      const targetPageId = curPage.id;
      ocrAbortRef.current?.abort();
      const controller = new AbortController();
      ocrAbortRef.current = controller;

      setConverting(true);
      setOcrMessage(null);
      try {
        const res = await fetch("/api/journal/ocr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageDataUrl: rendered.dataUrl,
            bookTitle
          }),
          signal: controller.signal
        });
        const data = (await res.json().catch(() => ({}))) as {
          text?: string;
          warning?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "Handwriting conversion failed.");
        }

        // Guard against page switch while OCR was in flight
        const latest = pageRef.current;
        if (latest.id !== targetPageId) return;

        const existingIds = new Set(
          latest.inkStrokes.filter((s) => s.mode === "ink").map((s) => s.id)
        );
        const survivingStrokeIds = idsToConvert.filter((id) =>
          existingIds.has(id)
        );
        if (survivingStrokeIds.length === 0) return;

        const noteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const now = new Date().toISOString();
        const ocrText =
          typeof data.text === "string" && data.text.trim().length > 0
            ? data.text.trim()
            : "";

        const newNote: SpatialNote = {
          id: noteId,
          xPct: rendered.xPct,
          yPct: rendered.yPct,
          widthPct: rendered.widthPct,
          text: ocrText,
          color: targetStrokes[0]?.color || inkColor,
          sourceStrokeIds: survivingStrokeIds,
          showOriginalInk: !ocrText,
          createdAt: now,
          updatedAt: now
        };

        pushHistory();
        commitPage((cur) => ({
          ...cur,
          inkStrokes: cur.inkStrokes.map((s) =>
            survivingStrokeIds.includes(s.id)
              ? { ...s, mode: "converted" as const, linkedNoteId: noteId }
              : s
          ),
          spatialNotes: [...cur.spatialNotes, newNote]
        }));

        setPendingStrokeIds((prev) =>
          prev.filter((id) => !idsToConvert.includes(id))
        );

        if (!ocrText) {
          setEditingNoteId(noteId);
          setOcrMessage(
            data.warning ||
              "Handwriting pinned at your spot. Tap the note to type or toggle ink."
          );
        } else {
          setOcrMessage("Converted pen handwriting at exact page position.");
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setOcrMessage(
          err instanceof Error && err.message
            ? `${err.message} Tap CONVERT NOW to retry.`
            : "Could not convert right now; your strokes remain saved on the page."
        );
      } finally {
        if (ocrAbortRef.current === controller) {
          ocrAbortRef.current = null;
          setConverting(false);
        }
      }
    },
    [bookTitle, inkColor, commitPage, pushHistory]
  );

  const setActiveTool = useCallback(
    (next: ToolMode) => {
      const prev = toolRef.current;
      toolRef.current = next;
      setTool(next);
      if (
        prev === "pen-text" &&
        next !== "pen-text" &&
        autoConvertRef.current &&
        pendingStrokeIdsRef.current.length > 0 &&
        !convertingRef.current
      ) {
        void convertPendingStrokes([...pendingStrokeIdsRef.current]);
      }
    },
    [convertPendingStrokes]
  );

  // Auto-convert timer after 1.5s of idle when in pen-text mode (attempts each stroke batch once automatically)
  useEffect(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    const hasUnattempted = pendingStrokeIds.some(
      (id) => !autoAttemptedIdsRef.current.has(id)
    );
    if (
      tool === "pen-text" &&
      autoConvert &&
      pendingStrokeIds.length > 0 &&
      hasUnattempted &&
      !activeStroke &&
      !converting
    ) {
      const snapshotIds = [...pendingStrokeIds];
      idleTimerRef.current = window.setTimeout(() => {
        void convertPendingStrokes(snapshotIds);
      }, 1500);
    }
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [
    tool,
    autoConvert,
    pendingStrokeIds,
    activeStroke,
    converting,
    convertPendingStrokes
  ]);

  // Global drag listeners for moving positioned spatial notes (commits once on pointerup)
  const dragNoteRef = useRef(dragNote);
  dragNoteRef.current = dragNote;

  useEffect(() => {
    if (!dragNote?.id) return;
    const activeId = dragNote.id;
    const onMove = (e: PointerEvent) => {
      const curDrag = dragNoteRef.current;
      const rect = canvasAreaRef.current?.getBoundingClientRect();
      if (!curDrag || !rect || rect.width <= 0 || rect.height <= 0) return;
      const noteObj = pageRef.current.spatialNotes.find(
        (n) => n.id === curDrag.id
      );
      if (!noteObj) return;
      const dxPct = ((e.clientX - curDrag.startClientX) / rect.width) * 100;
      const dyPct = ((e.clientY - curDrag.startClientY) / rect.height) * 100;
      const effectiveWidthPct = Math.max(
        noteObj.widthPct,
        (148 / Math.max(200, rect.width)) * 100
      );
      const maxXPct = Math.min(94, Math.max(1, 98 - effectiveWidthPct));
      const nextXPct = Math.max(1, Math.min(maxXPct, curDrag.origXPct + dxPct));
      const nextYPct = Math.max(1, Math.min(86, curDrag.origYPct + dyPct));
      setDragNote((prev) =>
        prev && prev.id === activeId
          ? { ...prev, curXPct: nextXPct, curYPct: nextYPct }
          : prev
      );
    };
    const finishDrag = (commit: boolean) => {
      const curDrag = dragNoteRef.current;
      setDragNote(null);
      if (
        commit &&
        curDrag &&
        (Math.abs(curDrag.curXPct - curDrag.origXPct) > 0.05 ||
          Math.abs(curDrag.curYPct - curDrag.origYPct) > 0.05)
      ) {
        pushHistory();
        commitPage((cur) => ({
          ...cur,
          spatialNotes: cur.spatialNotes.map((n) =>
            n.id === curDrag.id
              ? {
                  ...n,
                  xPct: curDrag.curXPct,
                  yPct: curDrag.curYPct,
                  updatedAt: new Date().toISOString()
                }
              : n
          )
        }));
      }
    };
    const onUp = () => finishDrag(true);
    const onCancel = () => finishDrag(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [dragNote?.id, commitPage, pushHistory]);

  const toLogicalPointFromCoords = (
    clientX: number,
    clientY: number,
    pressure: number,
    pointerType: string
  ): InkStrokePoint | null => {
    const rect = canvasAreaRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const resolvedPressure =
      pointerType === "pen" && pressure > 0 ? pressure : 0.5;
    return {
      x: ((clientX - rect.left) / rect.width) * LOGICAL_W,
      y: ((clientY - rect.top) / rect.height) * LOGICAL_H,
      pressure: resolvedPressure
    };
  };

  const windowStrokeCleanupRef = useRef<(() => void) | null>(null);

  const detachWindowStrokeListeners = useCallback(() => {
    windowStrokeCleanupRef.current?.();
    windowStrokeCleanupRef.current = null;
  }, []);

  useEffect(() => {
    return () => detachWindowStrokeListeners();
  }, [detachWindowStrokeListeners]);

  const appendSamplesFromNativePointer = useCallback((ev: PointerEvent) => {
    const current = activeStrokeRef.current;
    if (!current) return;
    if (
      activePointerIdRef.current !== null &&
      ev.pointerId !== activePointerIdRef.current
    ) {
      return;
    }

    const withCoalesced = ev as PointerEvent & {
      getCoalescedEvents?: () => PointerEvent[];
    };
    const coalesced =
      typeof withCoalesced.getCoalescedEvents === "function"
        ? withCoalesced.getCoalescedEvents()
        : [];
    const samples = coalesced.length > 0 ? coalesced : [ev];

    const appended: InkStrokePoint[] = [];
    for (const sample of samples) {
      const pt = toLogicalPointFromCoords(
        sample.clientX,
        sample.clientY,
        sample.pressure,
        sample.pointerType || ev.pointerType
      );
      if (pt) appended.push(pt);
    }
    if (appended.length === 0) return;

    const updated: InkStroke = {
      ...current,
      points: [...current.points, ...appended]
    };
    activeStrokeRef.current = updated;
    setActiveStroke(updated);
  }, []);

  const releaseSvgPointer = useCallback(
    (pointerId?: number) => {
      detachWindowStrokeListeners();
      const id = pointerId ?? activePointerIdRef.current;
      activePointerIdRef.current = null;
      if (id !== null) {
        try {
          svgRef.current?.releasePointerCapture(id);
        } catch {
          // ignore if not captured
        }
      }
    },
    [detachWindowStrokeListeners]
  );

  const finishStrokeById = useCallback(
    (pointerId?: number) => {
      if (
        typeof pointerId === "number" &&
        activePointerIdRef.current !== null &&
        pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      releaseSvgPointer(pointerId);
      const finished = activeStrokeRef.current;
      if (!finished) return;
      activeStrokeRef.current = null;
      setActiveStroke(null);

      if (finished.points.length >= 1) {
        const normalizedStroke: InkStroke = {
          ...finished,
          points: normalizeStrokePoints(finished.points)
        };
        pushHistory();
        commitPage((cur) => ({
          ...cur,
          inkStrokes: [...cur.inkStrokes, normalizedStroke]
        }));
        if (toolRef.current === "pen-text") {
          setPendingStrokeIds((prev) => [...prev, normalizedStroke.id]);
        }
      }
    },
    [commitPage, pushHistory, releaseSvgPointer]
  );

  // Discard cancelled palm/pinch/gesture strokes cleanly instead of committing stray marks
  const cancelStrokeById = useCallback(
    (pointerId?: number) => {
      if (
        typeof pointerId === "number" &&
        activePointerIdRef.current !== null &&
        pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      releaseSvgPointer(pointerId);
      activeStrokeRef.current = null;
      setActiveStroke(null);
    },
    [releaseSvgPointer]
  );

  const beginStrokeFromPointer = (
    clientX: number,
    clientY: number,
    pressure: number,
    pointerId: number,
    pointerType: string
  ): boolean => {
    const pt = toLogicalPointFromCoords(clientX, clientY, pressure, pointerType);
    if (!pt) return false;
    detachWindowStrokeListeners();
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      // Synchronous window listeners below guarantee full stroke tracking on Safari WebKit
    }
    activePointerIdRef.current = pointerId;
    const nextStroke: InkStroke = {
      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      points: [pt],
      color: inkColor,
      width: pointerType === "pen" ? 5.2 : 4.4,
      mode: "ink",
      createdAt: new Date().toISOString()
    };
    activeStrokeRef.current = nextStroke;
    setActiveStroke(nextStroke);

    const onWinMove = (ev: PointerEvent) => appendSamplesFromNativePointer(ev);
    const onWinUp = (ev: PointerEvent) => finishStrokeById(ev.pointerId);
    const onWinCancel = (ev: PointerEvent) => cancelStrokeById(ev.pointerId);
    window.addEventListener("pointermove", onWinMove);
    window.addEventListener("pointerup", onWinUp);
    window.addEventListener("pointercancel", onWinCancel);
    windowStrokeCleanupRef.current = () => {
      window.removeEventListener("pointermove", onWinMove);
      window.removeEventListener("pointerup", onWinUp);
      window.removeEventListener("pointercancel", onWinCancel);
    };
    return true;
  };

  // Intercept Apple Pencil contact even when in Keyboard ("type") mode, blocking iPadOS Scribble takeover
  const handleBodyPointerDownCapture = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (toolRef.current !== "type" || e.pointerType !== "pen") return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-spatial-note="true"], button, a[href]')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      (activeEl.tagName === "TEXTAREA" || activeEl.tagName === "INPUT")
    ) {
      activeEl.blur();
    }
    setActiveTool("pen-text");
    beginStrokeFromPointer(
      e.clientX,
      e.clientY,
      e.pressure,
      e.pointerId,
      e.pointerType
    );
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (toolRef.current === "type" && e.pointerType !== "pen") return;
    if (palmRejectionRef.current && e.pointerType === "touch") return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    e.preventDefault();
    if (toolRef.current === "type" && e.pointerType === "pen") {
      setActiveTool("pen-text");
    }
    beginStrokeFromPointer(
      e.clientX,
      e.clientY,
      e.pressure,
      e.pointerId,
      e.pointerType
    );
  };

  const visibleStrokes = useMemo(() => {
    const showInkForNote = new Set(
      page.spatialNotes.filter((n) => n.showOriginalInk).map((n) => n.id)
    );
    return page.inkStrokes.filter(
      (s) =>
        s.mode === "ink" ||
        (s.linkedNoteId && showInkForNote.has(s.linkedNoteId))
    );
  }, [page.inkStrokes, page.spatialNotes]);

  const handleAddQuote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuoteText.trim()) return;
    const q: BookQuote = {
      id: `quote-${Date.now()}`,
      text: newQuoteText.trim(),
      location: newQuoteLoc.trim() || undefined,
      source: "manual",
      createdAt: new Date().toISOString()
    };
    commitPage((cur) => ({
      ...cur,
      quotes: [...cur.quotes, q]
    }));
    setNewQuoteText("");
    setNewQuoteLoc("");
    setShowQuoteInput(false);
  };

  const openQuoteCard = (quote: BookQuote, chosenTheme: "paper" | "night") => {
    const dataUrl = renderQuoteCardPng({
      text: quote.text,
      bookTitle,
      authors: bookAuthors,
      location: quote.location,
      recipientName: BIRTHDAY_CONFIG.recipientName,
      theme: chosenTheme
    });
    setQuoteCardPreview({ quote, cardTheme: chosenTheme, dataUrl });
  };

  const paperClass =
    page.paperStyle === "dots"
      ? "notebook-paper-dots"
      : page.paperStyle === "ruled"
        ? "notebook-paper-ruled"
        : "notebook-paper-plain";

  return (
    <div className="flex flex-col gap-4">
      {/* Warm Tactile Notebook Control Ribbon (stable height, zero mid-stroke layout shift) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2">
        {/* Primary input mode switch */}
        <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Writing mode">
          <button
            type="button"
            aria-pressed={tool === "type"}
            onClick={() => setActiveTool("type")}
            className={`lbl flex h-8 items-center gap-1.5 rounded-full border px-3 transition-colors ${
              tool === "type"
                ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <TextT size={13} weight="bold" />
            Keyboard
          </button>
          <button
            type="button"
            aria-pressed={tool === "pen-text"}
            onClick={() => setActiveTool("pen-text")}
            className={`lbl flex h-8 items-center gap-1.5 rounded-full border px-3 transition-colors ${
              tool === "pen-text"
                ? "border-transparent bg-[var(--cobalt)] text-white"
                : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
            title="Write anywhere with pen; converts to positioned text at your exact spot"
          >
            <PenNib size={13} weight="bold" />
            Pen to Text
          </button>
          <button
            type="button"
            aria-pressed={tool === "pen-ink"}
            onClick={() => setActiveTool("pen-ink")}
            className={`lbl flex h-8 items-center gap-1.5 rounded-full border px-3 transition-colors ${
              tool === "pen-ink"
                ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
            title="Keep freehand ink as margin doodles without OCR conversion"
          >
            <ScribbleLoop size={13} weight="bold" />
            Keep Ink
          </button>
        </div>

        {/* Ink colors, palm rejection, undo/redo, paper style */}
        <div className="flex flex-wrap items-center gap-2">
          {tool !== "type" && (
            <>
              <div className="flex items-center gap-0.5 border-r border-[var(--hairline)] pr-2">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    aria-label={c.label}
                    title={c.label}
                    onClick={() => setInkColor(c.hex)}
                    className="flex h-9 w-9 items-center justify-center rounded-full"
                  >
                    <span
                      className={`h-5 w-5 rounded-full border ${
                        inkColor === c.hex
                          ? "scale-110 border-[var(--ink)] ring-1 ring-[var(--ink)]"
                          : "border-transparent opacity-80"
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  </button>
                ))}
              </div>

              {tool === "pen-text" && (
                <label className="lbl flex h-9 cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={autoConvert}
                    onChange={(e) => setAutoConvert(e.target.checked)}
                    className="accent-[var(--cobalt)]"
                  />
                  Auto 1.5s
                </label>
              )}

              <button
                type="button"
                aria-pressed={palmRejection}
                onClick={() => setPalmRejection((v) => !v)}
                className={`lbl flex h-9 items-center gap-1 rounded-full border px-3 text-[10.5px] sm:h-8 ${
                  palmRejection
                    ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)]"
                }`}
                title="When active, finger touches scroll the page and only stylus draws"
              >
                <HandPalm size={13} />
                Palm
              </button>
            </>
          )}

          <div className="flex items-center gap-1 border-l border-[var(--hairline)] pl-2">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--sheet)] disabled:opacity-35 sm:h-8 sm:w-8"
              aria-label="Undo canvas action"
              title="Undo"
            >
              <ArrowCounterClockwise size={14} />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--sheet)] disabled:opacity-35 sm:h-8 sm:w-8"
              aria-label="Redo canvas action"
              title="Redo"
            >
              <ArrowClockwise size={14} />
            </button>
            <button
              type="button"
              disabled={page.inkStrokes.length === 0}
              onClick={() => {
                pushHistory();
                setPendingStrokeIds([]);
                commitPage((cur) => ({
                  ...cur,
                  inkStrokes: cur.inkStrokes.filter(
                    (s) => s.mode === "converted"
                  )
                }));
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--danger)] disabled:opacity-35 sm:h-8 sm:w-8"
              aria-label="Clear freehand ink"
              title="Clear freehand ink"
            >
              <Eraser size={14} />
            </button>
          </div>

          <div className="flex items-center gap-1 border-l border-[var(--hairline)] pl-2">
            {(["plain", "dots", "ruled"] as PaperStyle[]).map((style) => (
              <button
                key={style}
                type="button"
                aria-pressed={page.paperStyle === style}
                onClick={() =>
                  commitPage((cur) => ({ ...cur, paperStyle: style }))
                }
                className={`lbl h-8 rounded-full border px-2.5 text-[10.5px] capitalize ${
                  page.paperStyle === style
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)]"
                }`}
              >
                {style}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Floating zero-CLS status pill for pen-to-text conversion (pointer-events-none shell so bottom-of-screen Pencil strokes never get blocked) */}
      {(pendingStrokeIds.length > 0 || converting || ocrMessage) && (
        <div className="pointer-events-none fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-[75] flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-full border border-[var(--cobalt)]/30 bg-[var(--sheet)]/95 px-5 py-2.5 text-xs shadow-lg backdrop-blur-sm">
          <span className="text-[var(--ink)]">
            {converting
              ? "Reading your handwriting via 9router vision..."
              : pendingStrokeIds.length > 0
                ? `${pendingStrokeIds.length} pen stroke${pendingStrokeIds.length > 1 ? "s" : ""} ready to convert at written position.`
                : ocrMessage}
          </span>
          {pendingStrokeIds.length > 0 && !converting && (
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => void convertPendingStrokes(pendingStrokeIds)}
                className="lbl box-btn box-btn-cobalt h-7 px-3"
              >
                <Sparkle size={12} weight="fill" />
                CONVERT NOW
              </button>
              <button
                type="button"
                onClick={() => setPendingStrokeIds([])}
                className="lbl text-[10px] text-[var(--muted)] hover:text-[var(--ink)]"
              >
                KEEP AS INK
              </button>
            </div>
          )}
          {pendingStrokeIds.length === 0 && !converting && ocrMessage && (
            <button
              type="button"
              onClick={() => setOcrMessage(null)}
              className="pointer-events-auto lbl text-[10px] text-[var(--muted)] hover:text-[var(--ink)]"
              aria-label="Dismiss handwriting status"
            >
              DISMISS
            </button>
          )}
        </div>
      )}

      {/* Dual-Layer Hybrid Notebook Sheet */}
      <div
        className={`flex min-h-[680px] w-full flex-col overflow-hidden rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] shadow-sm`}
        data-testid="hybrid-journal-sheet"
      >
        {/* Entry Header (kept outside drawing SVG so Title/Date/Mood stay interactive in Pen mode) */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] bg-[var(--sheet)] px-6 py-4 sm:px-9">
          <input
            value={page.title}
            onChange={(e) =>
              commitPage((cur) => ({ ...cur, title: e.target.value }))
            }
            placeholder="Entry title..."
            className="serif min-w-[200px] flex-1 bg-transparent text-2xl font-normal tracking-[-0.02em] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
          />
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={page.entryDate}
              onChange={(e) =>
                commitPage((cur) => ({ ...cur, entryDate: e.target.value }))
              }
              className="mono border border-[var(--hairline)] bg-transparent px-2 py-1 text-[11px] text-[var(--muted)]"
            />
            <input
              value={page.mood || ""}
              onChange={(e) =>
                commitPage((cur) => ({
                  ...cur,
                  mood: e.target.value || undefined
                }))
              }
              placeholder="Mood"
              className="lbl w-24 border border-[var(--hairline)] bg-transparent px-2 py-1.5 text-center text-[10px] text-[var(--ink)] placeholder:text-[var(--muted)]"
            />
          </div>
        </div>

        {/* Dedicated Notebook Drawing & Writing Surface */}
        <div
          ref={canvasAreaRef}
          data-testid="hybrid-journal-canvas-area"
          onPointerDownCapture={handleBodyPointerDownCapture}
          className={`relative min-h-[612px] w-full flex-1 pb-14 ${paperClass}`}
        >
          {/* Layer 1: Keyboard Auto-Flow Editorial Text Area */}
          <div className="relative z-10 px-6 pt-6 pb-8 sm:px-9">
            <textarea
              ref={bodyTextareaRef}
              value={page.bodyText}
              onChange={(e) =>
                commitPage((cur) => ({ ...cur, bodyText: e.target.value }))
              }
              placeholder={
                tool === "type"
                  ? "Write your thoughts cleanly here... or switch to Pen to Text (or touch with Apple Pencil) to write anywhere on the page."
                  : "Pen layer is active. Switch back to Keyboard anytime to type here."
              }
              rows={18}
              className={`serif min-h-[540px] w-full resize-none overflow-hidden bg-transparent text-[18px] leading-[32px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]/60 ${
                tool === "type" ? "pointer-events-auto" : "pointer-events-none"
              }`}
            />
          </div>

          {/* Layer 2: Vector Ink Stroke Canvas (Stylus Pressure-Sensitive, Undistorted Pixel Space) */}
          <svg
            ref={svgRef}
            data-testid="hybrid-journal-ink-svg"
            viewBox={`0 0 ${canvasSize.w} ${canvasSize.h}`}
            onPointerDown={handleCanvasPointerDown}
            className={`absolute inset-0 z-20 h-full w-full select-none [-webkit-touch-callout:none] ${
              tool === "type"
                ? "pointer-events-none"
                : palmRejection
                  ? "pointer-events-auto cursor-crosshair touch-pan-y"
                  : "pointer-events-auto cursor-crosshair touch-none"
            }`}
            aria-label="Freehand pen drawing layer"
          >
            {visibleStrokes.map((stroke) => (
              <path
                key={stroke.id}
                pointerEvents="none"
                d={strokeToPixelPath(stroke, canvasSize.w, canvasSize.h, true)}
                fill={stroke.color}
                opacity={stroke.mode === "converted" ? 0.35 : 0.92}
              />
            ))}
            {activeStroke && (
              <path
                pointerEvents="none"
                d={strokeToPixelPath(
                  activeStroke,
                  canvasSize.w,
                  canvasSize.h,
                  false
                )}
                fill={activeStroke.color}
                opacity={0.95}
              />
            )}
          </svg>

          {/* Layer 3: Positioned Pen-Converted Spatial Notes */}
          <div className="pointer-events-none absolute inset-0 z-30">
            {page.spatialNotes.map((note) => {
              const isEditing = editingNoteId === note.id;
              const isDraggingThis = dragNote?.id === note.id;
              const dispXPct = isDraggingThis ? dragNote.curXPct : note.xPct;
              const dispYPct = isDraggingThis ? dragNote.curYPct : note.yPct;
              const isEmptyNote = note.text.trim().length === 0;
              return (
                <div
                  key={note.id}
                  data-spatial-note="true"
                  style={{
                    left: `clamp(2%, ${dispXPct}%, min(calc(98% - ${note.widthPct}%), calc(100% - 148px)))`,
                    top: `${dispYPct}%`,
                    width: `${note.widthPct}%`,
                    borderColor: note.color
                  }}
                  className="pointer-events-auto group absolute min-w-[140px] max-w-[92%] border-l-2 bg-[var(--surface)]/92 px-2.5 py-1.5 shadow-xs backdrop-blur-[1px]"
                >
                  {/* Compact note controls */}
                  <div className="mb-1 flex items-center justify-between gap-1 opacity-85 transition-opacity group-hover:opacity-100">
                    <button
                      type="button"
                      aria-label="Move handwritten note"
                      title="Drag to reposition"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDragNote({
                          id: note.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origXPct: note.xPct,
                          origYPct: note.yPct,
                          curXPct: note.xPct,
                          curYPct: note.yPct
                        });
                      }}
                      className="-m-1 cursor-grab touch-none p-1.5 text-[var(--muted)] hover:text-[var(--ink)]"
                    >
                      <DotsSixVertical size={13} />
                    </button>
                    <div className="flex items-center gap-1">
                      {note.sourceStrokeIds.length > 0 && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.preventDefault()}
                          onClick={() => {
                            commitPage((cur) => ({
                              ...cur,
                              spatialNotes: cur.spatialNotes.map((n) =>
                                n.id === note.id
                                  ? {
                                      ...n,
                                      showOriginalInk: !n.showOriginalInk
                                    }
                                  : n
                              )
                            }));
                          }}
                          className="p-0.5 text-[var(--muted)] hover:text-[var(--cobalt)]"
                          title={
                            note.showOriginalInk
                              ? "Hide original ink"
                              : "Show original handwriting ink"
                          }
                          aria-label="Toggle original handwriting ink"
                        >
                          {note.showOriginalInk ? (
                            <EyeSlash size={12} />
                          ) : (
                            <Eye size={12} />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => {
                          pushHistory();
                          if (editingNoteId === note.id) setEditingNoteId(null);
                          commitPage((cur) => ({
                            ...cur,
                            spatialNotes: cur.spatialNotes.filter(
                              (n) => n.id !== note.id
                            ),
                            inkStrokes: cur.inkStrokes.filter(
                              (s) => s.linkedNoteId !== note.id
                            )
                          }));
                        }}
                        className="p-0.5 text-[var(--muted)] hover:text-[var(--danger)]"
                        aria-label="Delete margin note"
                        title="Delete note"
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <textarea
                      autoFocus
                      rows={3}
                      value={note.text}
                      placeholder="Type handwritten note..."
                      onChange={(e) => {
                        const val = e.target.value;
                        commitPage((cur) => ({
                          ...cur,
                          spatialNotes: cur.spatialNotes.map((n) =>
                            n.id === note.id
                              ? {
                                  ...n,
                                  text: val,
                                  updatedAt: new Date().toISOString()
                                }
                              : n
                          )
                        }));
                      }}
                      onBlur={() => setEditingNoteId(null)}
                      style={{ color: note.color }}
                      className="serif w-full resize-none bg-transparent text-base italic leading-snug outline-none placeholder:text-[var(--muted)]/65"
                    />
                  ) : (
                    <p
                      onClick={() => setEditingNoteId(note.id)}
                      style={{ color: note.color }}
                      title="Tap to edit OCR text"
                      className={`serif cursor-text whitespace-pre-wrap text-[15px] italic leading-snug [overflow-wrap:anywhere] ${
                        isEmptyNote ? "opacity-65" : ""
                      }`}
                    >
                      {isEmptyNote ? EMPTY_NOTE_PLACEHOLDER : note.text}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Quiet corner helper when in pen mode */}
          <div className="pointer-events-none absolute right-4 bottom-3 z-10 flex items-center gap-2 text-[10px] text-[var(--muted)]">
            <span className="lbl">
              {tool === "type"
                ? "KEYBOARD AUTO-FLOW"
                : tool === "pen-text"
                  ? aiConfigured
                    ? "PEN TO TEXT · 9ROUTER READY"
                    : "PEN TO TEXT · LOCAL PIN MODE"
                  : "FREEHAND INK DOODLE"}
            </span>
          </div>
        </div>
      </div>

      {/* Quotes & Kindle Clippings Section */}
      <section className="border border-[var(--hairline)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Quotes size={15} className="text-[var(--cobalt)]" />
            <span className="lbl">QUOTES & KINDLE HIGHLIGHTS</span>
            <span className="mono text-xs text-[var(--muted)]">
              ({page.quotes.length})
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowQuoteInput((v) => !v)}
            className="lbl box-btn"
          >
            <Plus size={11} weight="bold" />
            ADD QUOTE
          </button>
        </div>

        {showQuoteInput && (
          <form onSubmit={handleAddQuote} className="mt-4 space-y-2.5 border-t border-[var(--hairline)] pt-4">
            <textarea
              required
              rows={2}
              value={newQuoteText}
              onChange={(e) => setNewQuoteText(e.target.value)}
              placeholder="Paste a favorite passage or Kindle line..."
              className="serif w-full border border-[var(--hairline)] bg-[var(--sheet)] p-2.5 text-base italic sm:text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                value={newQuoteLoc}
                onChange={(e) => setNewQuoteLoc(e.target.value)}
                placeholder="Page 84 or Kindle Loc. 1420"
                className="mono h-9 min-w-0 flex-1 border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 text-base sm:h-8 sm:w-56 sm:flex-none sm:text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuoteInput(false)}
                  className="lbl box-btn"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  className="lbl box-btn box-btn-cobalt"
                >
                  SAVE QUOTE
                </button>
              </div>
            </div>
          </form>
        )}

        {page.quotes.length > 0 && (
          <ul className="mt-4 space-y-3">
            {page.quotes.map((q) => (
              <li
                key={q.id}
                className="group flex items-start justify-between gap-3 border-l-2 border-[var(--cobalt)] pl-3.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="serif text-[15px] italic leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
                    &ldquo;{q.text}&rdquo;
                  </p>
                  <p className="mono mt-1 text-[10.5px] text-[var(--muted)] [overflow-wrap:anywhere]">
                    {q.location ? `${q.location} · ` : ""}
                    {q.source.toUpperCase()}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openQuoteCard(q, theme)}
                    className="lbl box-btn h-6 px-2 text-[9px]"
                    title="Preview and download shareable Quote Card PNG"
                  >
                    <ImageSquare size={11} />
                    CARD
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitPage((cur) => ({
                        ...cur,
                        quotes: cur.quotes.filter((item) => item.id !== q.id)
                      }))
                    }
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted)] opacity-80 transition-opacity hover:text-[var(--danger)] sm:opacity-0 sm:group-hover:opacity-100"
                    aria-label="Delete quote"
                  >
                    <Trash size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* Inline Shareable Quote Card Preview */}
        {quoteCardPreview && (
          <div
            data-testid="quote-card-preview"
            className="mt-5 flex flex-col gap-4 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 shadow-sm sm:flex-row sm:items-center"
          >
            <img
              src={quoteCardPreview.dataUrl}
              alt="Shareable quote card preview"
              className="h-56 w-auto self-center rounded-xl border border-[var(--hairline)] object-contain shadow-xs"
            />
            <div className="flex flex-1 flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="lbl text-[var(--cobalt)]">
                  Shareable Quote Card (1080 × 1350)
                </span>
                <button
                  type="button"
                  onClick={() => setQuoteCardPreview(null)}
                  className="text-[var(--muted)] hover:text-[var(--ink)]"
                  aria-label="Close quote card preview"
                >
                  <X size={14} />
                </button>
              </div>
              <p className="serif text-sm text-[var(--muted)]">
                Sized cleanly for Instagram Stories or sharing directly in chat.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {(["paper", "night"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => openQuoteCard(quoteCardPreview.quote, t)}
                    className={`lbl h-8 rounded-full border px-3.5 capitalize ${
                      quoteCardPreview.cardTheme === t
                        ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                        : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    downloadDataUrl(
                      quoteCardPreview.dataUrl,
                      `endpaper-quote-${quoteCardPreview.quote.id}.png`
                    )
                  }
                  className="lbl box-btn box-btn-solid h-8 px-4"
                >
                  <DownloadSimple size={12} />
                  Download PNG
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
