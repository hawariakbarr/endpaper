export interface BookBoxDimensions {
  H: number;
  ws: number;
  d: number;
  gap: number;
}

export interface BookPose {
  o: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  rotX: number;
  rotZ: number;
  zIndex: number;
  spineShade: number;
  coverShade: number;
  transform: string;
}

export interface InkBlobSpec {
  readonly cx: number;
  readonly cy: number;
  readonly delay: number;
}

export const INK_BLOBS: readonly InkBlobSpec[] = [
  { cx: 150, cy: 260, delay: 0 },
  { cx: 340, cy: 520, delay: 90 },
  { cx: 250, cy: 110, delay: 160 },
  { cx: 95, cy: 620, delay: 220 },
  { cx: 395, cy: 220, delay: 270 },
  { cx: 260, cy: 700, delay: 320 },
  { cx: 230, cy: 400, delay: 130 }
];

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function smoothstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth opening step B(r) adapted from the reference 3D shelf engine:
 * creates horizontal room around r = 0 so the focused book rotates 90deg to
 * display its full cover without clipping adjacent spines.
 */
export function bumpStep(r: number): number {
  if (Math.abs(r) < 1) {
    return (r + Math.sin(Math.PI * r) / Math.PI) / 2;
  }
  return r > 0 ? 0.5 : -0.5;
}

/**
 * Real hardcover / trade book proportions (2:3 cover width vs height, crisp spine).
 */
export function computeBookDimensions(H: number): BookBoxDimensions {
  return {
    H,
    ws: H * 0.165,
    d: H * 0.66,
    gap: H * 0.032
  };
}

export function computeShelfX(r: number, dims: BookBoxDimensions): number {
  return (
    r * (dims.ws + dims.gap) +
    (dims.d - dims.ws + 1.7 * dims.gap) * bumpStep(r)
  );
}

export function wrapRelativeIndex(
  v: number,
  s: number,
  total: number,
  cyclic: boolean
): number {
  if (!cyclic) {
    return v - s;
  }
  const half = total / 2;
  let r = (((v - s) % total) + total) % total;
  if (r > half) {
    r -= total;
  }
  return r;
}

export function normalizeScroll(
  s: number,
  T: number,
  itemCount: number,
  totalSlots: number,
  cyclic: boolean
): { s: number; T: number } {
  if (!cyclic || itemCount <= 0) {
    const maxIdx = Math.max(0, itemCount - 1);
    return {
      s: clamp(s, -0.35, maxIdx + 0.35),
      T: clamp(T, 0, maxIdx)
    };
  }
  const limit = itemCount * 4;
  if (Math.abs(s) <= limit) {
    return { s, T };
  }
  const shift = Math.trunc(s / totalSlots) * totalSlots;
  if (shift === 0) return { s, T };
  return { s: s - shift, T: T - shift };
}

export function bookIndexFromScroll(
  s: number,
  itemCount: number,
  cyclic: boolean
): number {
  if (itemCount <= 0) return 0;
  if (!cyclic) {
    return clamp(Math.round(s), 0, itemCount - 1);
  }
  return ((Math.round(s) % itemCount) + itemCount) % itemCount;
}

export function shortestLoopTarget(
  currentTarget: number,
  desiredIndex: number,
  itemCount: number,
  cyclic: boolean
): number {
  if (itemCount <= 0) return 0;
  if (!cyclic) {
    return clamp(desiredIndex, 0, itemCount - 1);
  }
  const base = Math.round(currentTarget);
  const currentIdx = ((base % itemCount) + itemCount) % itemCount;
  let delta = (((desiredIndex - currentIdx) % itemCount) + itemCount) % itemCount;
  if (delta > itemCount / 2) {
    delta -= itemCount;
  }
  return base + delta;
}

export function computeBookPose(
  r: number,
  lift: number,
  tiltX: number,
  tiltY: number,
  dims: BookBoxDimensions
): BookPose {
  const absR = Math.abs(r);
  const o = smoothstep(Math.max(0, 1 - absR));
  const x = computeShelfX(r, dims);
  const y = -o * 0.025 * dims.H - lift * 0.042 * dims.H;
  const z = o * 0.2 * dims.H;
  const rotY = o === 0 ? 0 : -90 * o + tiltY * o;
  const rotX = o === 0 ? 0 : tiltX * o;
  const rotZ = o === 0 ? 0 : -3.2 * o;
  const zIndex = Math.round(100 - absR * 4);
  const spineShade = o * 0.45;
  const coverShade = (1 - o) * 0.65;
  const transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateZ(${rotZ.toFixed(3)}deg) rotateX(${rotX.toFixed(3)}deg) rotateY(${rotY.toFixed(3)}deg)`;

  return {
    o,
    x,
    y,
    z,
    rotY,
    rotX,
    rotZ,
    zIndex,
    spineShade,
    coverShade,
    transform
  };
}

export function computeInkBlobRadius(
  elapsedMs: number,
  delayMs: number,
  durationMs = 950,
  maxRadius = 680
): number {
  const p = clamp((elapsedMs - delayMs) / durationMs, 0, 1);
  const eased = 1 - Math.pow(1 - p, 3);
  return maxRadius * eased;
}

export function computeOpenRingScale(
  T: number,
  s: number,
  isHidden: boolean
): number {
  if (isHidden) return 0;
  return smoothstep(Math.max(0, 1 - Math.abs(T - s) * 3));
}
