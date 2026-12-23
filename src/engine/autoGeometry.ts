import { getEffectiveDimensions } from './cropUtils';
import { drawOrientedCroppedSource } from './imagePipeline';

export type AutoGeometryMode = 'auto' | 'horizon' | 'verticals';

export interface AutoGeometryResult {
  rotation: number;
  perspectiveV: number;
  confidence: number;
  horizonLinesUsed: number;
  verticalEdgesUsed: number;
  summary: string;
}

interface LineSegment {
  mx: number;
  my: number;
  vx: number;
  vy: number;
  length: number;
  angleDeg: number;
  foldedDeg: number;
  weight: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function resolveAnalysisCropPixels(
  effW: number,
  effH: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
): { pxX: number; pxY: number; pxW: number; pxH: number } {
  const pxX = Math.round(clamp(cropX, 0, 1) * effW);
  const pxY = Math.round(clamp(cropY, 0, 1) * effH);
  const pxW = Math.max(1, Math.min(effW - pxX, Math.round(clamp(cropW, 0.01, 1) * effW)));
  const pxH = Math.max(1, Math.min(effH - pxY, Math.round(clamp(cropH, 0.01, 1) * effH)));
  return { pxX, pxY, pxW, pxH };
}

function buildSmoothedLuma(data: Uint8ClampedArray, w: number, h: number): Float32Array {
  const n = w * h;
  let cur = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    cur[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(n);
    next.set(cur);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        next[idx] =
          (cur[idx - w - 1] + 2 * cur[idx - w] + cur[idx - w + 1] +
           2 * cur[idx - 1] + 4 * cur[idx] + 2 * cur[idx + 1] +
           cur[idx + w - 1] + 2 * cur[idx + w] + cur[idx + w + 1]) *
          0.0625;
      }
    }
    cur = next;
  }
  return cur;
}

function bilinearSample(arr: Float32Array, w: number, h: number, fx: number, fy: number): number {
  const cx = clamp(fx, 0, w - 1);
  const cy = clamp(fy, 0, h - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const dx = cx - x0;
  const dy = cy - y0;
  return (
    arr[y0 * w + x0] * (1 - dx) * (1 - dy) +
    arr[y0 * w + x1] * dx * (1 - dy) +
    arr[y1 * w + x0] * (1 - dx) * dy +
    arr[y1 * w + x1] * dx * dy
  );
}

function extractLineSegments(data: Uint8ClampedArray, w: number, h: number): LineSegment[] {
  const lum = buildSmoothedLuma(data, w, h);
  const n = w * h;
  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
  const magArr = new Float32Array(n);
  const nmsArr = new Float32Array(n);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        (-3 * lum[idx - w - 1] + 3 * lum[idx - w + 1] -
         10 * lum[idx - 1] + 10 * lum[idx + 1] -
         3 * lum[idx + w - 1] + 3 * lum[idx + w + 1]) *
        0.0625;
      const gy =
        (-3 * lum[idx - w - 1] - 10 * lum[idx - w] - 3 * lum[idx - w + 1] +
         3 * lum[idx + w - 1] + 10 * lum[idx + w] + 3 * lum[idx + w + 1]) *
        0.0625;
      gxArr[idx] = gx;
      gyArr[idx] = gy;
      magArr[idx] = Math.hypot(gx, gy);
    }
  }

  const margin = Math.max(5, Math.floor(Math.min(w, h) * 0.025));
  const nmsMags: number[] = [];

  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const idx = row + x;
      const mag = magArr[idx];
      if (mag <= 1.5) continue;
      const ux = gxArr[idx] / mag;
      const uy = gyArr[idx] / mag;
      const mPlus = bilinearSample(magArr, w, h, x + ux, y + uy);
      const mMinus = bilinearSample(magArr, w, h, x - ux, y - uy);
      if (mag >= mPlus - 1e-6 && mag >= mMinus - 1e-6) {
        nmsArr[idx] = mag;
        nmsMags.push(mag);
      }
    }
  }

  if (nmsMags.length < 16) return [];

  nmsMags.sort((a, b) => a - b);
  const p70 = nmsMags[Math.min(nmsMags.length - 1, Math.floor(nmsMags.length * 0.7))];
  const highThresh = Math.max(5.5, p70 * 0.72);
  const lowThresh = highThresh * 0.55;

  const seeds: number[] = [];
  for (let y = margin; y < h - margin; y++) {
    const row = y * w;
    for (let x = margin; x < w - margin; x++) {
      const idx = row + x;
      if (nmsArr[idx] >= highThresh) seeds.push(idx);
    }
  }
  seeds.sort((a, b) => nmsArr[b] - nmsArr[a]);

  const visited = new Uint8Array(n);
  const minLen = Math.max(12, Math.round(Math.min(w, h) * 0.038));
  const segments: LineSegment[] = [];

  const traceDirection = (
    chain: number[],
    startX: number,
    startY: number,
    seedGx: number,
    seedGy: number,
    seedMag: number,
    dirSign: number,
  ) => {
    let cx = startX;
    let cy = startY;
    let curGx = seedGx;
    let curGy = seedGy;
    let curMag = seedMag;

    // Seed tangent vector (-gy, gx)
    const dirX = (-seedGy / seedMag) * dirSign;
    const dirY = (seedGx / seedMag) * dirSign;

    while (chain.length < 1024) {
      let bestIdx = -1;
      let bestScore = -1;

      for (let r = 1; r <= 2; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < margin || nx >= w - margin || ny < margin || ny >= h - margin) continue;
            const nIdx = ny * w + nx;
            if (visited[nIdx]) continue;
            const nMag = nmsArr[nIdx];
            if (nMag < lowThresh) continue;

            // Step must move forward along the segment direction
            const stepLen = Math.hypot(dx, dy);
            const fwd = (dx * dirX + dy * dirY) / stepLen;
            if (fwd < 0.35) continue;

            // Keep points collinear with the traced line from seed
            const perp = Math.abs((nx - startX) * dirY - (ny - startY) * dirX);
            if (perp > 1.8) continue;

            // Edge normal coherence (allow opposite gradient polarity across thin bars? No, same sign/axis)
            const dot = Math.abs(curGx * gxArr[nIdx] + curGy * gyArr[nIdx]) / (curMag * nMag);
            if (dot < 0.92) continue;

            const score = (r === 1 ? 2.0 : 1.0) * fwd * nMag;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = nIdx;
            }
          }
        }
        if (bestIdx >= 0) break;
      }

      if (bestIdx < 0) break;
      visited[bestIdx] = 1;
      chain.push(bestIdx);
      cx = bestIdx % w;
      cy = (bestIdx - cx) / w;
      curGx = gxArr[bestIdx];
      curGy = gyArr[bestIdx];
      curMag = nmsArr[bestIdx];
    }
  };

  for (let s = 0; s < seeds.length; s++) {
    const seedIdx = seeds[s];
    if (visited[seedIdx]) continue;

    visited[seedIdx] = 1;
    const sx = seedIdx % w;
    const sy = (seedIdx - sx) / w;
    const seedGx = gxArr[seedIdx];
    const seedGy = gyArr[seedIdx];
    const seedMag = nmsArr[seedIdx];

    const chain: number[] = [seedIdx];
    traceDirection(chain, sx, sy, seedGx, seedGy, seedMag, 1);
    traceDirection(chain, sx, sy, seedGx, seedGy, seedMag, -1);

    if (chain.length < 8) continue;

    // Weighted 2x2 PCA covariance
    let sw = 0;
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < chain.length; i++) {
      const idx = chain[i];
      const mag = nmsArr[idx];
      const px = idx % w;
      const py = (idx - px) / w;
      sw += mag;
      sumX += mag * px;
      sumY += mag * py;
    }
    if (sw <= 0) continue;

    const mx = sumX / sw;
    const my = sumY / sw;
    let cxx = 0;
    let cxy = 0;
    let cyy = 0;
    for (let i = 0; i < chain.length; i++) {
      const idx = chain[i];
      const mag = nmsArr[idx];
      const dx = (idx % w) - mx;
      const dy = (idx - (idx % w)) / w - my;
      cxx += mag * dx * dx;
      cxy += mag * dx * dy;
      cyy += mag * dy * dy;
    }
    cxx /= sw;
    cxy /= sw;
    cyy /= sw;

    const tr = cxx + cyy;
    const diff = cxx - cyy;
    const disc = Math.hypot(diff, 2 * cxy);
    const lambda1 = 0.5 * (tr + disc);
    const lambda2 = Math.max(0, 0.5 * (tr - disc));

    if (Math.sqrt(lambda2) > 1.7) continue;
    if (lambda1 / (lambda2 + 0.05) < 14) continue;

    let vx: number;
    let vy: number;
    if (Math.abs(cxy) <= 1e-9 && Math.abs(diff) <= 1e-9) {
      vx = -seedGy / seedMag;
      vy = seedGx / seedMag;
    } else if (cxx >= cyy) {
      vx = lambda1 - cyy;
      vy = cxy;
    } else {
      vx = cxy;
      vy = lambda1 - cxx;
    }
    const vNorm = Math.hypot(vx, vy);
    if (vNorm < 1e-9) continue;
    vx /= vNorm;
    vy /= vNorm;
    if (vx < 0 || (Math.abs(vx) < 1e-9 && vy < 0)) {
      vx = -vx;
      vy = -vy;
    }

    let minProj = Infinity;
    let maxProj = -Infinity;
    for (let i = 0; i < chain.length; i++) {
      const idx = chain[i];
      const px = idx % w;
      const py = (idx - px) / w;
      const proj = (px - mx) * vx + (py - my) * vy;
      if (proj < minProj) minProj = proj;
      if (proj > maxProj) maxProj = proj;
    }
    const length = maxProj - minProj;
    if (length < minLen) continue;

    const angleDeg = (Math.atan2(vy, vx) * 180) / Math.PI;
    let foldedDeg = angleDeg;
    if (foldedDeg > 45) foldedDeg -= 90;
    else if (foldedDeg <= -45) foldedDeg += 90;

    const meanMag = sw / chain.length;
    const weight = length * length * Math.sqrt(meanMag);

    segments.push({
      mx,
      my,
      vx,
      vy,
      length,
      angleDeg,
      foldedDeg,
      weight,
    });
  }

  return segments;
}

function estimateHistogramPeak(
  entries: Array<{ deg: number; weight: number; length: number }>,
  maxAngle: number,
  minLenTotal: number,
): {
  peakDeg: number;
  snr: number;
  inlierLen: number;
  inlierWeightFrac: number;
  inlierCount: number;
} {
  if (entries.length === 0) {
    return { peakDeg: 0, snr: 0, inlierLen: 0, inlierWeightFrac: 0, inlierCount: 0 };
  }

  const binStep = 0.25;
  const binCount = Math.round((maxAngle * 2) / binStep) + 1;
  const hist = new Float64Array(binCount);
  let totalWeight = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (Math.abs(e.deg) > maxAngle) continue;
    const pos = (e.deg + maxAngle) / binStep;
    const b0 = Math.floor(pos);
    const frac = pos - b0;
    if (b0 >= 0 && b0 < binCount) hist[b0] += e.weight * (1 - frac);
    if (b0 + 1 >= 0 && b0 + 1 < binCount) hist[b0 + 1] += e.weight * frac;
    totalWeight += e.weight;
  }

  if (totalWeight <= 0) {
    return { peakDeg: 0, snr: 0, inlierLen: 0, inlierWeightFrac: 0, inlierCount: 0 };
  }

  // Gaussian-like smoothing over ~4 bins
  let smoothed = new Float64Array(hist);
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float64Array(binCount);
    next[0] = smoothed[0];
    next[binCount - 1] = smoothed[binCount - 1];
    for (let i = 1; i < binCount - 1; i++) {
      next[i] = 0.25 * smoothed[i - 1] + 0.5 * smoothed[i] + 0.25 * smoothed[i + 1];
    }
    smoothed = next;
  }

  let peakIdx = 0;
  let peakVal = -1;
  let sumBins = 0;
  for (let i = 0; i < binCount; i++) {
    sumBins += smoothed[i];
    if (smoothed[i] > peakVal) {
      peakVal = smoothed[i];
      peakIdx = i;
    }
  }

  const meanBinVal = sumBins / binCount;
  const snr = meanBinVal > 0 ? peakVal / meanBinVal : 0;

  let refinedBin = peakIdx;
  if (peakIdx > 0 && peakIdx < binCount - 1) {
    const l = smoothed[peakIdx - 1];
    const c = smoothed[peakIdx];
    const r = smoothed[peakIdx + 1];
    const denom = l - 2 * c + r;
    if (Math.abs(denom) > 1e-9) {
      refinedBin = peakIdx + clamp((0.5 * (l - r)) / denom, -0.5, 0.5);
    }
  }
  const coarsePeakDeg = -maxAngle + refinedBin * binStep;

  let inlierW = 0;
  let inlierSum = 0;
  let inlierLen = 0;
  let inlierCount = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (Math.abs(e.deg - coarsePeakDeg) <= 2.0) {
      inlierW += e.weight;
      inlierSum += e.weight * e.deg;
      inlierLen += e.length;
      inlierCount++;
    }
  }

  if (inlierCount === 0 || inlierLen < minLenTotal || snr < 2.0 || inlierW <= 0) {
    return {
      peakDeg: 0,
      snr,
      inlierLen,
      inlierWeightFrac: inlierW / totalWeight,
      inlierCount,
    };
  }

  return {
    peakDeg: inlierSum / inlierW,
    snr,
    inlierLen,
    inlierWeightFrac: inlierW / totalWeight,
    inlierCount,
  };
}

function estimateHorizonRoll(
  segments: LineSegment[],
  w: number,
  h: number,
): {
  angleDeg: number;
  confidence: number;
  used: number;
  inlierLen: number;
} {
  const horizEntries: Array<{ deg: number; weight: number; length: number }> = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (Math.abs(s.angleDeg) <= 42) {
      horizEntries.push({ deg: s.angleDeg, weight: s.weight, length: s.length });
    }
  }

  const minLenTotal = Math.max(36, Math.min(w, h) * 0.14);
  const peak = estimateHistogramPeak(horizEntries, 42, minLenTotal);
  if (peak.inlierCount === 0 || peak.inlierLen < minLenTotal || peak.snr < 2.0) {
    return { angleDeg: 0, confidence: 0, used: 0, inlierLen: peak.inlierLen };
  }

  const correctiveDeg = Math.round(-peak.peakDeg * 10) / 10;
  const snrScore = clamp((peak.snr - 2.0) / 12, 0.15, 1);
  const lenScore = clamp(peak.inlierLen / (Math.min(w, h) * 0.65), 0.25, 1);
  const concScore = clamp(peak.inlierWeightFrac / 0.35, 0.3, 1);
  const confidence = clamp(snrScore * lenScore * concScore, 0, 1);

  return {
    angleDeg: Math.abs(correctiveDeg) < 0.3 ? 0 : clamp(correctiveDeg, -42, 42),
    confidence,
    used: peak.inlierCount,
    inlierLen: peak.inlierLen,
  };
}

function estimateVerticalModel(
  segments: LineSegment[],
  w: number,
  h: number,
  rollSeedDeg: number,
): {
  perspectiveV: number;
  rollResidualDeg: number;
  confidence: number;
  used: number;
  inlierWeight: number;
  medianResidual: number;
} {
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const maxR = Math.hypot(halfW, halfH);
  const rotRad = (-rollSeedDeg * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  interface VertLine {
    nx: number;
    ny: number;
    slopeNorm: number;
    baseW: number;
    length: number;
  }

  const pts: VertLine[] = [];
  let leftW = 0;
  let rightW = 0;
  let totalVertLen = 0;

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    // Rotate segment direction and normalized midpoint into roll-corrected coordinates
    const vx1 = s.vx * cosR + s.vy * sinR;
    const vy1 = -s.vx * sinR + s.vy * cosR;
    if (Math.abs(vy1) <= Math.abs(vx1) * 1.88) continue;

    const slopeNorm = vx1 / vy1;
    if (Math.abs(slopeNorm) > 0.53) continue;

    const nx0 = (s.mx - halfW) / maxR;
    const ny0 = (s.my - halfH) / maxR;
    const nx1 = nx0 * cosR + ny0 * sinR;
    const ny1 = -nx0 * sinR + ny0 * cosR;

    if (nx1 < -0.04) leftW += s.weight;
    else if (nx1 > 0.04) rightW += s.weight;

    totalVertLen += s.length;
    pts.push({
      nx: nx1,
      ny: ny1,
      slopeNorm,
      baseW: s.weight,
      length: s.length,
    });
  }

  const minVertLen = Math.max(40, h * 0.18);
  if (pts.length < 2 || leftW <= 0 || rightW <= 0 || totalVertLen < minVertLen) {
    return {
      perspectiveV: 0,
      rollResidualDeg: 0,
      confidence: 0,
      used: 0,
      inlierWeight: 0,
      medianResidual: 1,
    };
  }

  const balance = (2 * Math.min(leftW, rightW)) / (leftW + rightW);
  if (balance < 0.10) {
    return {
      perspectiveV: 0,
      rollResidualDeg: 0,
      confidence: 0,
      used: 0,
      inlierWeight: 0,
      medianResidual: 1,
    };
  }

  let pV = 0;
  let b0 = 0;
  let k = 0;
  const huberDelta = 0.032;

  for (let iter = 0; iter < 4; iter++) {
    let sw = 0;
    let su = 0;
    let sy = 0;
    let suu = 0;
    let suy = 0;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const denom = 1 - pV * p.ny;
      const u = Math.abs(denom) > 0.2 ? p.nx / denom : p.nx;
      let irls = p.baseW;
      if (iter > 0) {
        const res = Math.abs(p.slopeNorm - (b0 + k * u));
        if (res > huberDelta) irls *= huberDelta / res;
      }
      sw += irls;
      su += irls * u;
      sy += irls * p.slopeNorm;
      suu += irls * u * u;
      suy += irls * u * p.slopeNorm;
    }

    if (sw <= 0) break;
    const meanU = su / sw;
    const meanY = sy / sw;
    const varU = suu / sw - meanU * meanU;
    if (varU < 0.01) {
      return {
        perspectiveV: 0,
        rollResidualDeg: 0,
        confidence: 0,
        used: 0,
        inlierWeight: 0,
        medianResidual: 1,
      };
    }
    const covUY = suy / sw - meanU * meanY;
    k = covUY / varU;
    b0 = meanY - k * meanU;
    pV = clamp(-k, -45 / 220, 45 / 220);
  }

  let inlierCount = 0;
  let inlierLen = 0;
  let inlierW = 0;
  let totalW = 0;
  const residuals: number[] = [];

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const denom = 1 - pV * p.ny;
    const u = Math.abs(denom) > 0.2 ? p.nx / denom : p.nx;
    const res = Math.abs(p.slopeNorm - (b0 + k * u));
    residuals.push(res);
    totalW += p.baseW;
    if (res <= 0.048) {
      inlierCount++;
      inlierLen += p.length;
      inlierW += p.baseW;
    }
  }

  residuals.sort((a, b) => a - b);
  const medianResidual = residuals[Math.floor(residuals.length * 0.5)] ?? 1;
  const inlierFrac = totalW > 0 ? inlierW / totalW : 0;

  if (inlierCount < 2 || inlierFrac < 0.25 || inlierLen < minVertLen) {
    return {
      perspectiveV: 0,
      rollResidualDeg: 0,
      confidence: 0,
      used: inlierCount,
      inlierWeight: inlierW,
      medianResidual,
    };
  }

  const rawPersp = Math.round(pV * 220);
  const perspectiveV = Math.abs(rawPersp) < 2 ? 0 : clamp(rawPersp, -45, 45);
  // Residual vertical slope b0 = -tan(roll), so corrective edits.rotation = atan(b0)
  const rollResidualDeg = clamp((Math.atan(b0) * 180) / Math.PI, -42, 42);
  const lenFactor = clamp(inlierLen / (h * 0.7), 0.25, 1);
  const confidence = clamp(inlierFrac * (0.55 + 0.45 * balance) * lenFactor, 0, 1);

  return {
    perspectiveV,
    rollResidualDeg,
    confidence,
    used: inlierCount,
    inlierWeight: inlierW,
    medianResidual,
  };
}

function estimateVerticalSeedRoll(segments: LineSegment[], w: number, h: number): number {
  const entries: Array<{ deg: number; weight: number; length: number }> = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (Math.abs(s.angleDeg) >= 48) {
      entries.push({ deg: s.foldedDeg, weight: s.weight, length: s.length });
    }
  }
  const peak = estimateHistogramPeak(entries, 42, Math.max(36, h * 0.16));
  if (peak.inlierCount >= 2 && peak.snr >= 2.0) {
    return clamp(-peak.peakDeg, -42, 42);
  }
  if (entries.length === 0) return 0;

  // Weighted median fallback over vertical-ish segments
  const sorted = [...entries].sort((a, b) => a.deg - b.deg);
  let totalW = 0;
  for (let i = 0; i < sorted.length; i++) totalW += sorted[i].weight;
  let acc = 0;
  for (let i = 0; i < sorted.length; i++) {
    acc += sorted[i].weight;
    if (acc >= totalW * 0.5) {
      return clamp(-sorted[i].deg, -42, 42);
    }
  }
  return 0;
}

export function analyzeGeometryFromRgba(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  mode: AutoGeometryMode = 'auto',
): AutoGeometryResult {
  if (w < 32 || h < 32 || data.length < w * h * 4) {
    return {
      rotation: 0,
      perspectiveV: 0,
      confidence: 0,
      horizonLinesUsed: 0,
      verticalEdgesUsed: 0,
      summary: 'Image too small for geometry analysis',
    };
  }

  const segments = extractLineSegments(data, w, h);
  if (segments.length === 0) {
    return {
      rotation: 0,
      perspectiveV: 0,
      confidence: 0,
      horizonLinesUsed: 0,
      verticalEdgesUsed: 0,
      summary: 'No clear horizon or vertical lines detected',
    };
  }

  const horizEst = estimateHorizonRoll(segments, w, h);

  let chosenSeed = 0;
  let vertEst: ReturnType<typeof estimateVerticalModel>;

  if (horizEst.confidence >= 0.35) {
    chosenSeed = horizEst.angleDeg;
    vertEst = estimateVerticalModel(segments, w, h, chosenSeed);
  } else {
    const vertSeed = estimateVerticalSeedRoll(segments, w, h);
    const vAtZero = estimateVerticalModel(segments, w, h, 0);
    const vAtSeed = Math.abs(vertSeed) >= 0.5 ? estimateVerticalModel(segments, w, h, vertSeed) : vAtZero;
    const pickSeed =
      vAtSeed.confidence > 0 &&
      (vAtZero.confidence === 0 ||
        vAtSeed.inlierWeight > vAtZero.inlierWeight * 1.05 ||
        (vAtSeed.inlierWeight >= vAtZero.inlierWeight * 0.9 && vAtSeed.medianResidual < vAtZero.medianResidual));
    chosenSeed = pickSeed ? vertSeed : 0;
    vertEst = pickSeed ? vAtSeed : vAtZero;
  }

  let finalRoll = horizEst.angleDeg;
  let rollConfidence = horizEst.confidence;

  if (horizEst.confidence >= 0.45) {
    const vertCandidate = clamp(chosenSeed + vertEst.rollResidualDeg, -42, 42);
    if (vertEst.confidence >= 0.4 && Math.abs(vertCandidate - horizEst.angleDeg) <= 2.5) {
      finalRoll = (horizEst.angleDeg * horizEst.confidence + vertCandidate * vertEst.confidence * 0.5) /
        (horizEst.confidence + vertEst.confidence * 0.5);
    } else {
      finalRoll = horizEst.angleDeg;
    }
  } else if (vertEst.confidence >= 0.30) {
    finalRoll = clamp(chosenSeed + vertEst.rollResidualDeg, -42, 42);
    rollConfidence = vertEst.confidence * 0.9;
  } else if (horizEst.confidence > 0) {
    finalRoll = horizEst.angleDeg;
    rollConfidence = horizEst.confidence;
  } else {
    finalRoll = 0;
    rollConfidence = 0;
  }

  finalRoll = Math.round(clamp(finalRoll, -42, 42) * 10) / 10;
  if (Math.abs(finalRoll) < 0.3) finalRoll = 0;

  if (Math.abs(finalRoll - chosenSeed) >= 0.3) {
    vertEst = estimateVerticalModel(segments, w, h, finalRoll);
  }

  const outRotation = mode === 'verticals' ? 0 : finalRoll;
  const outPerspV = mode === 'horizon' ? 0 : vertEst.perspectiveV;
  const confidence =
    mode === 'horizon'
      ? rollConfidence
      : mode === 'verticals'
      ? vertEst.confidence
      : Math.max(rollConfidence, vertEst.confidence);

  let summary: string;
  if (horizEst.used === 0 && vertEst.used === 0) {
    summary = 'No clear horizon or vertical lines detected';
  } else {
    const parts: string[] = [];
    if (mode !== 'verticals') {
      parts.push(
        outRotation !== 0
          ? `Roll ${outRotation > 0 ? '+' : ''}${outRotation.toFixed(1)}°`
          : 'Horizon already level',
      );
    }
    if (mode !== 'horizon') {
      parts.push(
        outPerspV !== 0
          ? `Keystone V ${outPerspV > 0 ? '+' : ''}${outPerspV}`
          : 'Verticals upright',
      );
    }
    summary = parts.join(' · ');
  }

  return {
    rotation: outRotation,
    perspectiveV: outPerspV,
    confidence,
    horizonLinesUsed: horizEst.used,
    verticalEdgesUsed: vertEst.used,
    summary,
  };
}

export function computeAutoStraightenAndVerticals(
  source: HTMLImageElement | HTMLCanvasElement,
  quarterTurns: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  mode: AutoGeometryMode = 'auto',
): AutoGeometryResult {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const { effW, effH } = getEffectiveDimensions(srcW, srcH, quarterTurns);
  const { pxX, pxY, pxW, pxH } = resolveAnalysisCropPixels(effW, effH, cropX, cropY, cropW, cropH);

  // Downscale to <= 480px longest edge for fast, crisp line-segment analysis
  const maxDim = 480;
  const scale = Math.min(1, maxDim / Math.max(pxW, pxH));
  const outW = Math.max(32, Math.round(pxW * scale));
  const outH = Math.max(32, Math.round(pxH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      rotation: 0,
      perspectiveV: 0,
      confidence: 0,
      horizonLinesUsed: 0,
      verticalEdgesUsed: 0,
      summary: 'Canvas unavailable for geometry analysis',
    };
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawOrientedCroppedSource(ctx, source, quarterTurns, pxX, pxY, pxW, pxH, outW, outH);
  const imgData = ctx.getImageData(0, 0, outW, outH);
  return analyzeGeometryFromRgba(imgData.data, outW, outH, mode);
}
