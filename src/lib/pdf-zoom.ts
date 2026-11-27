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
