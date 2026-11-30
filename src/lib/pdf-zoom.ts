export const PDF_ZOOM_MIN = 0.75;
export const PDF_ZOOM_MAX = 2.5;
export const PDF_ZOOM_STEP = 0.25;
export const PDF_ZOOM_DEFAULT = 1.0;

/**
 * Cap total canvas pixel area below iOS Safari WebKit's ~16.7M px GPU limit
 * so zooming to 250% on 3x DPR phones never produces a blank canvas.
 */
export const PDF_MAX_CANVAS_AREA_PX = 12_000_000;

export function clampPdfZoomMultiplier(value: number): number {
  if (!Number.isFinite(value)) return PDF_ZOOM_DEFAULT;
  const clamped = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value));
  return Math.round(clamped * 100) / 100;
}

export function computePdfFitScale(
  containerWidthPx: number,
  pageWidthAtScale1: number,
  horizontalPaddingPx = 24,
  maxFitScale = 1.5
): number {
  if (
    !Number.isFinite(containerWidthPx) ||
    !Number.isFinite(pageWidthAtScale1) ||
    containerWidthPx <= 0 ||
    pageWidthAtScale1 <= 0
  ) {
    return 1;
  }
  const usableWidth = Math.max(120, containerWidthPx - horizontalPaddingPx);
  const rawScale = usableWidth / pageWidthAtScale1;
  return Math.min(maxFitScale, Math.max(0.25, rawScale));
}

export function computeSafePdfRenderDpr(
  viewportWidthCss: number,
  viewportHeightCss: number,
  devicePixelRatio: number,
  maxCanvasAreaPx = PDF_MAX_CANVAS_AREA_PX
): number {
  const desired = Math.min(
    Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1),
    2
  );
  if (
    !Number.isFinite(viewportWidthCss) ||
    !Number.isFinite(viewportHeightCss) ||
    viewportWidthCss <= 0 ||
    viewportHeightCss <= 0
  ) {
    return desired;
  }
  const budget =
    Number.isFinite(maxCanvasAreaPx) && maxCanvasAreaPx > 0
      ? maxCanvasAreaPx
      : PDF_MAX_CANVAS_AREA_PX;
  const area = viewportWidthCss * viewportHeightCss;
  if (area * desired * desired <= budget) {
    return desired;
  }
  const capped = Math.sqrt(budget / area);
  return Math.max(0.1, Math.min(desired, capped));
}

export function computePinchScrollOffsets(params: {
  prevScrollLeft: number;
  prevScrollTop: number;
  focalViewportX: number;
  focalViewportY: number;
  scaleRatio: number;
  prevOffsetX?: number;
  prevOffsetY?: number;
  nextOffsetX?: number;
  nextOffsetY?: number;
}): { scrollLeft: number; scrollTop: number } {
  const ratio =
    Number.isFinite(params.scaleRatio) && params.scaleRatio > 0
      ? params.scaleRatio
      : 1;
  const prevOffsetX = params.prevOffsetX ?? 0;
  const prevOffsetY = params.prevOffsetY ?? 0;
  const nextOffsetX = params.nextOffsetX ?? prevOffsetX;
  const nextOffsetY = params.nextOffsetY ?? prevOffsetY;
  const canvasFocalX = params.prevScrollLeft + params.focalViewportX - prevOffsetX;
  const canvasFocalY = params.prevScrollTop + params.focalViewportY - prevOffsetY;
  return {
    scrollLeft: Math.max(
      0,
      Math.round(nextOffsetX + canvasFocalX * ratio - params.focalViewportX)
    ),
    scrollTop: Math.max(
      0,
      Math.round(nextOffsetY + canvasFocalY * ratio - params.focalViewportY)
    )
  };
}

export function isHorizontalSwipePageTurn(params: {
  dx: number;
  dy: number;
  touchCount: number;
  zoomMultiplier: number;
  thresholdPx?: number;
}): "prev" | "next" | null {
  if (params.touchCount !== 1) return null;
  if (params.zoomMultiplier > 1.05) return null;
  const threshold = params.thresholdPx ?? 64;
  if (Math.abs(params.dx) < threshold) return null;
  if (Math.abs(params.dx) <= Math.abs(params.dy) * 1.4) return null;
  return params.dx > 0 ? "prev" : "next";
}

export interface PdfClientRectInput {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PdfNormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Normalizes DOM selection ClientRects relative to the PDF canvas box (0..1)
 * and merges adjacent same-line boxes so highlights render cleanly without gaps.
 */
export function normalizePdfClientRects(
  clientRects: PdfClientRectInput[],
  canvasBounds: PdfClientRectInput
): PdfNormalizedBox[] {
  if (
    !Number.isFinite(canvasBounds.width) ||
    !Number.isFinite(canvasBounds.height) ||
    canvasBounds.width <= 1 ||
    canvasBounds.height <= 1
  ) {
    return [];
  }

  const normalized: PdfNormalizedBox[] = [];
  for (const r of clientRects) {
    if (!Number.isFinite(r.left) || !Number.isFinite(r.top)) continue;
    if (r.width < 1.5 || r.height < 1.5) continue;

    const rawX = (r.left - canvasBounds.left) / canvasBounds.width;
    const rawY = (r.top - canvasBounds.top) / canvasBounds.height;
    const rawRight = (r.left + r.width - canvasBounds.left) / canvasBounds.width;
    const rawBottom =
      (r.top + r.height - canvasBounds.top) / canvasBounds.height;

    const x = Math.max(0, Math.min(1, rawX));
    const y = Math.max(0, Math.min(1, rawY));
    const right = Math.max(0, Math.min(1, rawRight));
    const bottom = Math.max(0, Math.min(1, rawBottom));
    const w = right - x;
    const h = bottom - y;
    if (w <= 0.001 || h <= 0.001) continue;

    normalized.push({
      x: Math.round(x * 10000) / 10000,
      y: Math.round(y * 10000) / 10000,
      w: Math.round(w * 10000) / 10000,
      h: Math.round(h * 10000) / 10000
    });
  }

  if (normalized.length <= 1) return normalized;

  normalized.sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: PdfNormalizedBox[] = [];
  for (const box of normalized) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const midYPrev = prev.y + prev.h / 2;
      const midYCur = box.y + box.h / 2;
      const sameLine = Math.abs(midYPrev - midYCur) <= Math.max(prev.h, box.h) * 0.55;
      const horizontallyClose = box.x <= prev.x + prev.w + 0.012;
      if (sameLine && horizontallyClose) {
        const nextX = Math.min(prev.x, box.x);
        const nextY = Math.min(prev.y, box.y);
        const nextRight = Math.max(prev.x + prev.w, box.x + box.w);
        const nextBottom = Math.max(prev.y + prev.h, box.y + box.h);
        prev.x = Math.round(nextX * 10000) / 10000;
        prev.y = Math.round(nextY * 10000) / 10000;
        prev.w = Math.round((nextRight - nextX) * 10000) / 10000;
        prev.h = Math.round((nextBottom - nextY) * 10000) / 10000;
        continue;
      }
    }
    merged.push({ ...box });
  }
  return merged;
}
