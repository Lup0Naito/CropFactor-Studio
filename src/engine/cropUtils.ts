import { CropAspectPreset, CropRect, EditSettings } from '../types';

export type CropHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

export const DEFAULT_CROP_RECT: CropRect = { x: 0, y: 0, w: 1, h: 1 };

const MIN_CROP_FRAC = 0.05;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function isDefaultCropRect(rect?: CropRect): boolean {
  if (!rect) return true;
  return (
    Math.abs(rect.x) < 0.002 &&
    Math.abs(rect.y) < 0.002 &&
    Math.abs(rect.w - 1) < 0.002 &&
    Math.abs(rect.h - 1) < 0.002
  );
}

export function getEffectiveDimensions(
  srcW: number,
  srcH: number,
  quarterTurns = 0
): { effW: number; effH: number } {
  const q = ((quarterTurns % 4) + 4) % 4;
  return q % 2 === 1 ? { effW: srcH, effH: srcW } : { effW: srcW, effH: srcH };
}

export function resolveAspectNumeric(
  aspectRatio: CropAspectPreset,
  effW: number,
  effH: number,
  customW = 3,
  customH = 2
): number | null {
  switch (aspectRatio) {
    case 'free':
      return null;
    case 'original':
      return effW > 0 && effH > 0 ? effW / effH : 1;
    case '4:3':
      return 4 / 3;
    case '3:2':
      return 3 / 2;
    case '16:9':
      return 16 / 9;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '5:4':
      return 5 / 4;
    case '2:3':
      return 2 / 3;
    case '3:4':
      return 3 / 4;
    case '9:16':
      return 9 / 16;
    case '65:24':
      return 65 / 24;
    case '2.39:1':
      return 2.39;
    case 'custom':
      return customW > 0 && customH > 0 ? customW / customH : null;
    default:
      return effW > 0 && effH > 0 ? effW / effH : 1;
  }
}

export function clampCropRect(rect: CropRect): CropRect {
  const w = clamp(rect.w, MIN_CROP_FRAC, 1);
  const h = clamp(rect.h, MIN_CROP_FRAC, 1);
  const x = clamp(rect.x, 0, 1 - w);
  const y = clamp(rect.y, 0, 1 - h);
  return { x, y, w, h };
}

export function computeCenteredCropForAspect(
  effW: number,
  effH: number,
  targetRatio: number
): CropRect {
  if (effW <= 0 || effH <= 0 || targetRatio <= 0) return { ...DEFAULT_CROP_RECT };
  const imgRatio = effW / effH;
  let w = 1;
  let h = 1;
  if (imgRatio > targetRatio) {
    w = clamp(targetRatio / imgRatio, MIN_CROP_FRAC, 1);
  } else {
    h = clamp(imgRatio / targetRatio, MIN_CROP_FRAC, 1);
  }
  return {
    x: (1 - w) * 0.5,
    y: (1 - h) * 0.5,
    w,
    h,
  };
}

/**
 * Adjusts an existing crop rectangle to match `targetRatio` while keeping its current center and scale
 * as closely as possible and staying strictly within [0..1].
 */
export function fitCropToAspect(
  current: CropRect,
  effW: number,
  effH: number,
  targetRatio: number
): CropRect {
  if (effW <= 0 || effH <= 0 || targetRatio <= 0) return clampCropRect(current);
  const normRatio = targetRatio * (effH / effW);
  const curCx = current.x + current.w * 0.5;
  const curCy = current.y + current.h * 0.5;
  const curArea = Math.max(MIN_CROP_FRAC * MIN_CROP_FRAC, current.w * current.h);

  const minH = normRatio >= 1 ? MIN_CROP_FRAC : Math.min(1, MIN_CROP_FRAC / normRatio);
  const maxH = Math.min(1, 1 / normRatio);

  let h = Math.sqrt(curArea / normRatio);
  h = clamp(h, minH, maxH);
  const w = h * normRatio;

  const x = clamp(curCx - w * 0.5, 0, 1 - w);
  const y = clamp(curCy - h * 0.5, 0, 1 - h);
  return { x, y, w, h };
}

export function invertCropAspect(
  current: CropRect,
  effW: number,
  effH: number,
  currentRatio?: number | null
): CropRect {
  const curPxRatio =
    currentRatio && currentRatio > 0
      ? currentRatio
      : effH > 0
        ? (current.w * effW) / Math.max(1e-6, current.h * effH)
        : 1;
  return fitCropToAspect(current, effW, effH, 1 / curPxRatio);
}

/** Rotates a normalized CropRect 90deg clockwise (direction=1) or counter-clockwise (direction=-1). */
export function rotateCropRectQuarter(rect: CropRect, direction: 1 | -1): CropRect {
  if (direction === 1) {
    return clampCropRect({
      x: 1 - (rect.y + rect.h),
      y: rect.x,
      w: rect.h,
      h: rect.w,
    });
  }
  return clampCropRect({
    x: rect.y,
    y: 1 - (rect.x + rect.w),
    w: rect.h,
    h: rect.w,
  });
}

/** Smoothly translates the crop box inside [0..1] bounds while preserving exact width & height. */
export function moveCropRect(start: CropRect, dxNorm: number, dyNorm: number): CropRect {
  const safe = clampCropRect(start);
  return {
    x: clamp(safe.x + dxNorm, 0, 1 - safe.w),
    y: clamp(safe.y + dyNorm, 0, 1 - safe.h),
    w: safe.w,
    h: safe.h,
  };
}

/**
 * Resizes a CropRect from any of the 8 handles (`nw,ne,sw,se,n,s,e,w`).
 * When `lockedRatio` (pixel width / height) is non-null, enforces exact static aspect ratio lock
 * and clamps cleanly against [0..1] boundaries without aspect drift.
 */
export function resizeCropRect(
  start: CropRect,
  handle: CropHandle,
  dxNorm: number,
  dyNorm: number,
  effW: number,
  effH: number,
  lockedRatio: number | null
): CropRect {
  const s = clampCropRect(start);

  if (lockedRatio === null || lockedRatio <= 0 || effW <= 0 || effH <= 0) {
    let x1 = s.x;
    let y1 = s.y;
    let x2 = s.x + s.w;
    let y2 = s.y + s.h;

    if (handle.includes('w')) x1 = clamp(s.x + dxNorm, 0, x2 - MIN_CROP_FRAC);
    if (handle.includes('e')) x2 = clamp(s.x + s.w + dxNorm, x1 + MIN_CROP_FRAC, 1);
    if (handle.includes('n')) y1 = clamp(s.y + dyNorm, 0, y2 - MIN_CROP_FRAC);
    if (handle.includes('s')) y2 = clamp(s.y + s.h + dyNorm, y1 + MIN_CROP_FRAC, 1);

    return {
      x: x1,
      y: y1,
      w: Math.max(MIN_CROP_FRAC, x2 - x1),
      h: Math.max(MIN_CROP_FRAC, y2 - y1),
    };
  }

  // Normalized ratio n = w / h matching exact pixel aspect ratio lockedRatio = (w*effW)/(h*effH)
  const normRatio = lockedRatio * (effH / effW);
  const minW = normRatio >= 1 ? Math.min(1, MIN_CROP_FRAC * normRatio) : MIN_CROP_FRAC;
  const minH = minW / normRatio;

  // 1. Corner handles: anchor opposite corner strictly
  if (handle === 'nw' || handle === 'ne' || handle === 'sw' || handle === 'se') {
    const ax = handle.includes('w') ? s.x + s.w : s.x;
    const ay = handle.includes('n') ? s.y + s.h : s.y;
    const maxW = handle.includes('w') ? ax : 1 - ax;
    const maxH = handle.includes('n') ? ay : 1 - ay;

    const reqW = Math.max(0.01, handle.includes('w') ? s.w - dxNorm : s.w + dxNorm);
    const reqH = Math.max(0.01, handle.includes('n') ? s.h - dyNorm : s.h + dyNorm);

    // Orthogonal projection onto (normRatio, 1) ensures dragging smoothly on either X or Y shrinks/grows cleanly
    const maxAvailH = Math.max(minH, Math.min(maxH, maxW / normRatio));
    let h = (reqW * normRatio + reqH) / (normRatio * normRatio + 1);
    h = clamp(h, Math.min(minH, maxAvailH), maxAvailH);
    const w = h * normRatio;

    const x = handle.includes('w') ? ax - w : ax;
    const y = handle.includes('n') ? ay - h : ay;
    return {
      x: clamp(x, 0, 1 - w),
      y: clamp(y, 0, 1 - h),
      w,
      h,
    };
  }

  // 2. Top/Bottom edge handles: anchor opposite vertical edge, scale width symmetrically around center
  if (handle === 'n' || handle === 's') {
    const ay = handle === 'n' ? s.y + s.h : s.y;
    const cx = s.x + s.w * 0.5;
    const maxH = Math.max(minH, Math.min(handle === 'n' ? ay : 1 - ay, 1 / normRatio));
    const reqH = handle === 'n' ? s.h - dyNorm : s.h + dyNorm;
    const h = clamp(reqH, Math.min(minH, maxH), maxH);
    const w = Math.min(1, h * normRatio);
    const finalH = w / normRatio;
    const x = clamp(cx - w * 0.5, 0, 1 - w);
    const y = handle === 'n' ? ay - finalH : ay;
    return { x, y: clamp(y, 0, 1 - finalH), w, h: finalH };
  }

  // 3. Left/Right edge handles: anchor opposite horizontal edge, scale height symmetrically around center
  const ax = handle === 'w' ? s.x + s.w : s.x;
  const cy = s.y + s.h * 0.5;
  const maxW = Math.max(minW, Math.min(handle === 'w' ? ax : 1 - ax, normRatio));
  const reqW = handle === 'w' ? s.w - dxNorm : s.w + dxNorm;
  const w = clamp(reqW, Math.min(minW, maxW), maxW);
  const h = Math.min(1, w / normRatio);
  const finalW = h * normRatio;
  const x = handle === 'w' ? ax - finalW : ax;
  const y = clamp(cy - h * 0.5, 0, 1 - h);
  return { x: clamp(x, 0, 1 - finalW), y, w: finalW, h };
}

/** Creates a brand-new CropRect by dragging across the dimmed canvas outside the existing crop frame. */
export function createCropFromDrag(
  startX: number,
  startY: number,
  curX: number,
  curY: number,
  effW: number,
  effH: number,
  lockedRatio: number | null
): CropRect {
  const sx = clamp(startX, 0, 1);
  const sy = clamp(startY, 0, 1);
  const cx = clamp(curX, 0, 1);
  const cy = clamp(curY, 0, 1);
  const dirX = cx >= sx ? 1 : -1;
  const dirY = cy >= sy ? 1 : -1;

  if (lockedRatio === null || lockedRatio <= 0 || effW <= 0 || effH <= 0) {
    const w = clamp(Math.abs(cx - sx), MIN_CROP_FRAC, dirX > 0 ? 1 - sx : sx);
    const h = clamp(Math.abs(cy - sy), MIN_CROP_FRAC, dirY > 0 ? 1 - sy : sy);
    const x = dirX > 0 ? sx : Math.max(0, sx - w);
    const y = dirY > 0 ? sy : Math.max(0, sy - h);
    return clampCropRect({ x, y, w, h });
  }

  const normRatio = lockedRatio * (effH / effW);
  const minW = normRatio >= 1 ? Math.min(1, MIN_CROP_FRAC * normRatio) : MIN_CROP_FRAC;
  const minH = minW / normRatio;
  const maxW = Math.max(0.01, dirX > 0 ? 1 - sx : sx);
  const maxH = Math.max(0.01, dirY > 0 ? 1 - sy : sy);

  const rawW = Math.abs(cx - sx);
  const rawH = Math.abs(cy - sy);
  const maxAvailH = Math.max(minH, Math.min(maxH, maxW / normRatio));
  let h = (rawW * normRatio + rawH) / (normRatio * normRatio + 1);
  h = clamp(h, Math.min(minH, maxAvailH), maxAvailH);
  const w = h * normRatio;

  const x = dirX > 0 ? sx : sx - w;
  const y = dirY > 0 ? sy : sy - h;
  return {
    x: clamp(x, 0, 1 - w),
    y: clamp(y, 0, 1 - h),
    w,
    h,
  };
}

/** Resolves exact integer pixel crop box from modern `cropRect` or legacy `aspectRatio`-only edits. */
export function resolvePixelCrop(
  edits: EditSettings,
  effW: number,
  effH: number
): { cropX: number; cropY: number; cropW: number; cropH: number } {
  if (effW <= 0 || effH <= 0) {
    return { cropX: 0, cropY: 0, cropW: 1, cropH: 1 };
  }
  const rect = edits.cropRect
    ? clampCropRect(edits.cropRect)
    : edits.aspectRatio && edits.aspectRatio !== 'original' && edits.aspectRatio !== 'free'
      ? computeCenteredCropForAspect(
          effW,
          effH,
          resolveAspectNumeric(edits.aspectRatio, effW, effH, edits.customAspectW, edits.customAspectH) ?? effW / effH
        )
      : DEFAULT_CROP_RECT;

  const cropX = Math.max(0, Math.min(effW - 1, Math.round(rect.x * effW)));
  const cropY = Math.max(0, Math.min(effH - 1, Math.round(rect.y * effH)));
  const cropW = Math.max(1, Math.min(effW - cropX, Math.round(rect.w * effW)));
  const cropH = Math.max(1, Math.min(effH - cropY, Math.round(rect.h * effH)));
  return { cropX, cropY, cropW, cropH };
}
