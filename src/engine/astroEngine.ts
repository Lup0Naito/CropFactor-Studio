import { EditSettings } from '../types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Solves a small N×N linear system A*x = b via Gaussian elimination with partial pivoting.
 * Used for 2D quadratic polynomial background surface fitting (ABE: 6×6 system).
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const piv = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= piv;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Fast separable 1D-H + 1D-V box blur on normalized luminance [0..1]
 */
function computeBlurredLuma01(data: Uint8ClampedArray, w: number, h: number, radius: number): Float32Array {
  const n = w * h;
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    src[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
  }

  const tmp = new Float32Array(n);
  const dst = new Float32Array(n);
  const win = radius * 2 + 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cx = k < 0 ? 0 : k >= w ? w - 1 : k;
      sum += src[row + cx];
    }
    tmp[row] = sum / win;
    for (let x = 1; x < w; x++) {
      const addX = x + radius < w ? x + radius : w - 1;
      const remX = x - radius - 1 >= 0 ? x - radius - 1 : 0;
      sum += src[row + addX] - src[row + remX];
      tmp[row + x] = sum / win;
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = k < 0 ? 0 : k >= h ? h - 1 : k;
      sum += tmp[cy * w + x];
    }
    dst[x] = sum / win;
    for (let y = 1; y < h; y++) {
      const addY = y + radius < h ? y + radius : h - 1;
      const remY = y - radius - 1 >= 0 ? y - radius - 1 : 0;
      sum += tmp[addY * w + x] - tmp[remY * w + x];
      dst[y * w + x] = sum / win;
    }
  }

  return dst;
}

/**
 * 1. Isolated Long-Exposure Hot / Stuck Pixel Rejection (CosmeticCorrection)
 * Detects single-pixel spikes that exceed their brightest 8-connected neighbor by a threshold,
 * eliminating red/green/blue/white sensor hot pixels while keeping real multi-pixel stars crisp.
 */
function applyHotPixelRemoval(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  if (strength <= 0 || w < 4 || h < 4) return;
  const copy = new Uint8ClampedArray(data);
  // Lower threshold = more aggressive rejection (100 -> ~24, 30 -> ~72)
  const threshold = Math.max(18, Math.round(96 - (strength / 100) * 74));

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = (y * w + x) * 4;
      const pL = p - 4;
      const pR = p + 4;
      const pU = p - w * 4;
      const pD = p + w * 4;
      const pUL = pU - 4;
      const pUR = pU + 4;
      const pDL = pD - 4;
      const pDR = pD + 4;

      for (let c = 0; c < 3; c++) {
        const v = copy[p + c];
        if (v < threshold) continue;
        const maxN = Math.max(
          copy[pL + c],
          copy[pR + c],
          copy[pU + c],
          copy[pD + c],
          copy[pUL + c],
          copy[pUR + c],
          copy[pDL + c],
          copy[pDR + c]
        );
        if (v - maxN > threshold) {
          // Isolated hot pixel spike -> replace with cardinal neighbor average
          data[p + c] = Math.round((copy[pL + c] + copy[pR + c] + copy[pU + c] + copy[pD + c]) * 0.25);
        }
      }
    }
  }
}

/**
 * 2. Automatic Background Extraction (ABE — 2D Quadratic Polynomial Light-Pollution Gradient Removal)
 * Samples dark-sky percentile pixels across an 8×8 grid (rejecting stars & nebulae via MAD),
 * solves a 6-term 2D polynomial per RGB channel, and subtracts uneven skyglow/moonlight gradients.
 */
function applyBackgroundExtraction(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  if (strength <= 0 || w < 32 || h < 32) return;

  const gridCols = 8;
  const gridRows = 8;
  const cellW = w / gridCols;
  const cellH = h / gridRows;

  interface SamplePt {
    nx: number;
    ny: number;
    r: number;
    g: number;
    b: number;
    luma: number;
  }

  const samples: SamplePt[] = [];

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor(gx * cellW);
      const y0 = Math.floor(gy * cellH);
      const x1 = Math.min(w, Math.floor((gx + 1) * cellW));
      const y1 = Math.min(h, Math.floor((gy + 1) * cellH));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 14));
      const stepY = Math.max(1, Math.floor((y1 - y0) / 14));

      const cellPixels: Array<{ l: number; r: number; g: number; b: number }> = [];
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const p = (y * w + x) * 4;
          const r = data[p] / 255;
          const g = data[p + 1] / 255;
          const b = data[p + 2] / 255;
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          cellPixels.push({ l, r, g, b });
        }
      }
      if (cellPixels.length < 8) continue;
      cellPixels.sort((a, b) => a.l - b.l);

      // Average the 10th..26th percentile dark-sky pixels (rejects both black dead borders and stars/nebulae)
      const lo = Math.floor(cellPixels.length * 0.1);
      const hi = Math.max(lo + 1, Math.floor(cellPixels.length * 0.26));
      let sr = 0, sg = 0, sb = 0, sl = 0;
      for (let k = lo; k < hi; k++) {
        sr += cellPixels[k].r;
        sg += cellPixels[k].g;
        sb += cellPixels[k].b;
        sl += cellPixels[k].l;
      }
      const cnt = hi - lo;
      samples.push({
        nx: ((gx + 0.5) / gridCols) * 2 - 1,
        ny: ((gy + 0.5) / gridRows) * 2 - 1,
        r: sr / cnt,
        g: sg / cnt,
        b: sb / cnt,
        luma: sl / cnt,
      });
    }
  }

  if (samples.length < 10) return;

  // MAD outlier rejection so bright nebulae/foreground objects don't skew the sky model
  const lumas = samples.map((s) => s.luma).sort((a, b) => a - b);
  const medL = lumas[Math.floor(lumas.length * 0.5)];
  const devs = lumas.map((v) => Math.abs(v - medL)).sort((a, b) => a - b);
  const mad = Math.max(0.015, devs[Math.floor(devs.length * 0.5)]);
  const filtered = samples.filter((s) => s.luma <= medL + mad * 2.6);
  const pts = filtered.length >= 10 ? filtered : samples;

  // Build normal equations A^T A (6×6) for basis [1, x, y, x^2, xy, y^2]
  const ATA: number[][] = Array.from({ length: 6 }, () => new Array(6).fill(0));
  const ATbR = new Array(6).fill(0);
  const ATbG = new Array(6).fill(0);
  const ATbB = new Array(6).fill(0);

  for (const s of pts) {
    const phi = [1, s.nx, s.ny, s.nx * s.nx, s.nx * s.ny, s.ny * s.ny];
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) ATA[i][j] += phi[i] * phi[j];
      ATbR[i] += phi[i] * s.r;
      ATbG[i] += phi[i] * s.g;
      ATbB[i] += phi[i] * s.b;
    }
  }
  // Tiny Tikhonov regularization for guaranteed numerical stability
  for (let i = 0; i < 6; i++) ATA[i][i] += 1e-4;

  const cR = solveLinearSystem(ATA, ATbR);
  const cG = solveLinearSystem(ATA, ATbG);
  const cB = solveLinearSystem(ATA, ATbB);
  if (!cR || !cG || !cB) return;

  // Target flat sky floor = 20th-percentile of the fitted dark-sky samples (neutralized slightly)
  const rSorted = pts.map((p) => p.r).sort((a, b) => a - b);
  const gSorted = pts.map((p) => p.g).sort((a, b) => a - b);
  const bSorted = pts.map((p) => p.b).sort((a, b) => a - b);
  const q = Math.floor(pts.length * 0.2);
  const targetFloor = Math.min(0.065, (rSorted[q] + gSorted[q] + bSorted[q]) / 3);

  const amt = (strength / 100) * 0.92;
  const invW = 2 / Math.max(1, w - 1);
  const invH = 2 / Math.max(1, h - 1);

  for (let y = 0; y < h; y++) {
    const ny = y * invH - 1;
    const ny2 = ny * ny;
    for (let x = 0; x < w; x++) {
      const nx = x * invW - 1;
      const nx2 = nx * nx;
      const nxy = nx * ny;

      const bgR = cR[0] + cR[1] * nx + cR[2] * ny + cR[3] * nx2 + cR[4] * nxy + cR[5] * ny2;
      const bgG = cG[0] + cG[1] * nx + cG[2] * ny + cG[3] * nx2 + cG[4] * nxy + cG[5] * ny2;
      const bgB = cB[0] + cB[1] * nx + cB[2] * ny + cB[3] * nx2 + cB[4] * nxy + cB[5] * ny2;

      const p = (y * w + x) * 4;
      const r = data[p] / 255;
      const g = data[p + 1] / 255;
      const b = data[p + 2] / 255;

      // Protect bright star cores from dimming while smoothly subtracting skyglow gradient
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const skyWeight = 1 - smoothstep(0.55, 0.96, luma);
      const wAmt = amt * skyWeight;

      const outR = r - Math.max(-0.04, bgR - targetFloor) * wAmt;
      const outG = g - Math.max(-0.04, bgG - targetFloor) * wAmt;
      const outB = b - Math.max(-0.04, bgB - targetFloor) * wAmt;

      data[p] = clamp255(outR * 255);
      data[p + 1] = clamp255(outG * 255);
      data[p + 2] = clamp255(outB * 255);
    }
  }
}

/**
 * 3. Background Neutralization
 * Measures the dark-sky shadow floor RGB and neutralizes orange/green urban skyglow
 * into a clean neutral space charcoal while keeping star and nebula colors intact.
 */
function applyBackgroundNeutralization(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  if (strength <= 0) return;
  const total = w * h;
  const step = Math.max(1, Math.floor(total / 6000));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let i = 0; i < total; i += step) {
    const p = i * 4;
    const r = data[p] / 255;
    const g = data[p + 1] / 255;
    const b = data[p + 2] / 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    if (l > 0.004 && l < 0.48) {
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }
  if (rs.length < 30) return;

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const idx = Math.floor(rs.length * 0.18);
  const skyR = rs[idx];
  const skyG = gs[idx];
  const skyB = bs[idx];

  const neutralTarget = Math.min(0.055, Math.min(skyR, skyG, skyB) * 0.85 + ((skyR + skyG + skyB) / 3) * 0.15);
  const dR = neutralTarget - skyR;
  const dG = neutralTarget - skyG;
  const dB = neutralTarget - skyB;
  const amt = strength / 100;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = data[p] / 255;
    const g = data[p + 1] / 255;
    const b = data[p + 2] / 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    // Strongest in dark sky shadows, tapering smoothly away in bright nebulae & stars
    const shadowMask = Math.exp(-l * 3.1) * amt;
    data[p] = clamp255((r + dR * shadowMask) * 255);
    data[p + 1] = clamp255((g + dG * shadowMask) * 255);
    data[p + 2] = clamp255((b + dB * shadowMask) * 255);
  }
}

/**
 * ASTRO PRE-PASS (Runs BEFORE Denoise & Tone/Color):
 * Hot Pixel Rejection -> Automatic Background Extraction (ABE) -> Background Neutralization
 */
export function applyAstroPrePass(img: ImageData, edits: EditSettings): void {
  const hotPix = edits.astroHotPixelRemoval ?? 0;
  const bgExt = edits.astroBgExtract ?? 0;
  const bgNeut = edits.astroBgNeutralize ?? 0;
  if (hotPix <= 0 && bgExt <= 0 && bgNeut <= 0) return;

  const { width: w, height: h, data } = img;
  if (hotPix > 0) applyHotPixelRemoval(data, w, h, hotPix);
  if (bgExt > 0) applyBackgroundExtraction(data, w, h, bgExt);
  if (bgNeut > 0) applyBackgroundNeutralization(data, w, h, bgNeut);
}

/**
 * ASTRO POST-PASS (Runs AFTER Denoise, BEFORE final Film Sim / Sharpen / Grain):
 * Sky Black Point -> Lupton/PixInsight Color-Preserving Arcsinh Stretch -> SCNR Green Removal ->
 * H-Alpha Emission Boost -> Dark Nebula Local Contrast -> Morphological Star Reduction & Star Color
 */
export function applyAstroPostPass(img: ImageData, edits: EditSettings): void {
  const stretch = edits.astroArcsinhStretch ?? 0;
  const blackPt = edits.astroBlackPoint ?? 0;
  const scnr = edits.astroScnrGreen ?? 0;
  const hAlpha = edits.astroHAlphaBoost ?? 0;
  const dust = edits.astroDustContrast ?? 0;
  const starRed = edits.astroStarReduction ?? 0;
  const starCol = edits.astroStarColor ?? 0;

  if (
    stretch <= 0 &&
    blackPt <= 0 &&
    scnr <= 0 &&
    hAlpha <= 0 &&
    dust <= 0 &&
    starRed <= 0 &&
    starCol === 0
  ) {
    return;
  }

  const { width: w, height: h, data } = img;
  const n = w * h;

  // Stage A: Per-pixel Sky Black Point + Color-Preserving Arcsinh Stretch + SCNR + H-Alpha Boost
  if (stretch > 0 || blackPt > 0 || scnr > 0 || hAlpha > 0) {
    const bp = (blackPt / 100) * 0.22;
    const invRange = bp < 0.95 ? 1 / (1 - bp) : 1;
    const beta = stretch > 0 ? 1 + Math.pow(stretch / 100, 1.35) * 30 : 1;
    const invAsinhBeta = stretch > 0 ? 1 / Math.asinh(beta) : 1;
    const scnrAmt = scnr / 100;
    const hAlphaAmt = hAlpha / 100;

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      let r = data[p] / 255;
      let g = data[p + 1] / 255;
      let b = data[p + 2] / 255;

      // 1. Sky Black Point with smooth soft-toe shadow rolloff
      if (bp > 0.0005) {
        const softClip = (v: number) => {
          const shifted = (v - bp) * invRange;
          return shifted <= 0 ? 0 : shifted;
        };
        r = softClip(r);
        g = softClip(g);
        b = softClip(b);
      }

      // 2. Lupton / PixInsight Color-Preserving Arcsinh Stretch
      if (stretch > 0) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum > 1e-5) {
          const targetLum = Math.asinh(beta * lum) * invAsinhBeta;
          const scale = targetLum / lum;
          r *= scale;
          g *= scale;
          b *= scale;
          // Preserve star core chromaticity when one channel pushes above 1.0
          const peak = Math.max(r, g, b);
          if (peak > 1.0) {
            const compress = (1.0 + Math.tanh((peak - 1.0) * 0.65) * 0.12) / peak;
            r = clamp01(r * compress);
            g = clamp01(g * compress);
            b = clamp01(b * compress);
          }
        }
      }

      // 3. SCNR (Subtractive Chromatic Noise Reduction — PixInsight Average-Neutral Green Cast Removal)
      if (scnrAmt > 0) {
        const neutral = 0.5 * (r + b);
        if (g > neutral) {
          g = g + (neutral - g) * scnrAmt;
        }
      }

      // 4. H-Alpha (656.3nm) Emission Boost (enhances crimson/magenta hydrogen nebulae, ignores yellow skyglow)
      if (hAlphaAmt > 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const redDom = Math.max(0, r - g);
        const redPurity = clamp01((redDom / (r + 0.04)) * 2.1);
        const midMask = smoothstep(0.03, 0.16, lum) * (1 - smoothstep(0.75, 0.98, lum));
        const haWeight = redPurity * midMask * hAlphaAmt;
        if (haWeight > 0.001) {
          r = clamp01(r + redDom * haWeight * 0.95 + 0.07 * haWeight);
          g = clamp01(g * (1 - haWeight * 0.14));
          b = clamp01(b + redDom * haWeight * 0.18);
        }
      }

      data[p] = clamp255(r * 255);
      data[p + 1] = clamp255(g * 255);
      data[p + 2] = clamp255(b * 255);
    }
  }

  // Stage B: Dark Nebula & Milky Way Dust Lane Local Contrast (star-protected wide-radius micro-contrast)
  if (dust > 0) {
    const blurWide = computeBlurredLuma01(data, w, h, 11);
    const dustAmt = (dust / 100) * 0.85;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = data[p] / 255;
      const g = data[p + 1] / 255;
      const b = data[p + 2] / 255;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      // Protect dark noise floor & bright stars (prevents black ringing halos around stars)
      const mask = smoothstep(0.035, 0.14, lum) * (1 - smoothstep(0.58, 0.88, lum));
      const detail = (lum - blurWide[i]) * dustAmt * mask;
      if (Math.abs(detail) > 0.0005) {
        const ratio = lum > 0.01 ? clamp01((lum + detail) / lum) : 1;
        const clampedRatio = Math.max(0.55, Math.min(1.65, ratio));
        data[p] = clamp255(r * clampedRatio * 255);
        data[p + 1] = clamp255(g * clampedRatio * 255);
        data[p + 2] = clamp255(b * clampedRatio * 255);
      }
    }
  }

  // Stage C: Morphological Star Reduction & Star Halo Color Vibrance
  if (starRed > 0 || starCol !== 0) {
    const localBlur = computeBlurredLuma01(data, w, h, 3);
    const copy = starRed > 0 ? new Uint8ClampedArray(data) : null;
    const redAmt = (starRed / 100) * 0.88;
    const colAmt = starCol / 100;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const p = i * 4;
        const srcBuf = copy ?? data;
        let r = srcBuf[p] / 255;
        let g = srcBuf[p + 1] / 255;
        let b = srcBuf[p + 2] / 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        // Compact bright point-source star mask (high on star cores/halos, ~0 on nebulae & sky)
        const excess = lum - localBlur[i];
        const starMask = smoothstep(0.045, 0.24, excess) * smoothstep(0.16, 0.42, lum);
        if (starMask < 0.01) continue;

        // Morphological 3×3 circular minimum erosion on stars
        if (copy && redAmt > 0) {
          const pL = p - 4;
          const pR = p + 4;
          const pU = p - w * 4;
          const pD = p + w * 4;
          const minR = Math.min(copy[p], copy[pL], copy[pR], copy[pU], copy[pD]) / 255;
          const minG = Math.min(copy[p + 1], copy[pL + 1], copy[pR + 1], copy[pU + 1], copy[pD + 1]) / 255;
          const minB = Math.min(copy[p + 2], copy[pL + 2], copy[pR + 2], copy[pU + 2], copy[pD + 2]) / 255;
          const blend = starMask * redAmt;
          r = r + (minR - r) * blend;
          g = g + (minG - g) * blend;
          b = b + (minB - b) * blend;
        }

        // Star halo color vibrance (restores blue O/B and golden K/M star hues)
        if (colAmt !== 0) {
          const newLum = 0.299 * r + 0.587 * g + 0.114 * b;
          const haloWeight = starMask * (1 - smoothstep(0.88, 0.99, newLum));
          const satMul = Math.max(0.2, 1 + colAmt * 1.15 * haloWeight);
          r = clamp01(newLum + (r - newLum) * satMul);
          g = clamp01(newLum + (g - newLum) * satMul);
          b = clamp01(newLum + (b - newLum) * satMul);
        }

        data[p] = clamp255(r * 255);
        data[p + 1] = clamp255(g * 255);
        data[p + 2] = clamp255(b * 255);
      }
    }
  }
}

/**
 * Analyzes a night-sky photo and computes an intelligent Auto-Calibrate Night Sky recipe
 * (Background Extraction, Background Neutralization, Arcsinh Stretch, SCNR Green Cast, Dust Contrast).
 */
export function computeAutoAstroCalibration(
  sourceImg: HTMLImageElement | HTMLCanvasElement
): Partial<EditSettings> {
  const srcW = sourceImg instanceof HTMLImageElement ? sourceImg.naturalWidth || sourceImg.width : sourceImg.width;
  const srcH = sourceImg instanceof HTMLImageElement ? sourceImg.naturalHeight || sourceImg.height : sourceImg.height;
  const scale = Math.min(1, 240 / Math.max(1, srcW, srcH));
  const w = Math.max(16, Math.round(srcW * scale));
  const h = Math.max(16, Math.round(srcH * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      astroBgExtract: 45,
      astroBgNeutralize: 50,
      astroArcsinhStretch: 32,
      astroBlackPoint: 15,
      astroScnrGreen: 45,
      astroDustContrast: 25,
      astroStarReduction: 20,
      astroHotPixelRemoval: 35,
    };
  }
  ctx.drawImage(sourceImg, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const quadLuma = [0, 0, 0, 0];
  const quadCnt = [0, 0, 0, 0];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const r = data[p] / 255;
      const g = data[p + 1] / 255;
      const b = data[p + 2] / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      rs.push(r);
      gs.push(g);
      bs.push(b);
      if (l < 0.45) {
        const q = (y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1);
        quadLuma[q] += l;
        quadCnt[q]++;
      }
    }
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const p20 = Math.floor(n * 0.2);
  const skyR = rs[p20];
  const skyG = gs[p20];
  const skyB = bs[p20];
  const skyL = 0.299 * skyR + 0.587 * skyG + 0.114 * skyB;

  const qMeans = quadLuma.map((s, i) => (quadCnt[i] > 0 ? s / quadCnt[i] : skyL));
  const gradientSpread = Math.max(...qMeans) - Math.min(...qMeans);
  const colorCast = Math.max(Math.abs(skyR - skyB), Math.abs(skyR - skyG), Math.abs(skyG - skyB));
  const greenExcess = Math.max(0, skyG - 0.5 * (skyR + skyB));

  const astroBgExtract = Math.min(85, Math.max(25, Math.round(25 + gradientSpread * 380)));
  const astroBgNeutralize = Math.min(85, Math.max(20, Math.round(22 + colorCast * 420)));
  const astroScnrGreen = Math.min(90, Math.max(30, Math.round(35 + greenExcess * 700)));
  const astroArcsinhStretch = skyL < 0.08 ? 42 : skyL < 0.16 ? 28 : 16;
  const astroBlackPoint = skyL > 0.14 ? 22 : skyL > 0.07 ? 14 : 8;

  return {
    astroHotPixelRemoval: 40,
    astroBgExtract,
    astroBgNeutralize,
    astroArcsinhStretch,
    astroBlackPoint,
    astroScnrGreen,
    astroDustContrast: 30,
    astroStarReduction: 22,
    astroStarColor: 25,
  };
}
