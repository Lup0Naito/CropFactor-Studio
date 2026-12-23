import { getCameraBodyById } from '../data/cameras';
import { getFilmSimulationById } from '../data/filmSimulations';
import { getLensById } from '../data/lenses';
import { CameraBody, EditSettings, HslChannel, LensProfile, PhotoExif } from '../types';
import { applyAstroPostPass, applyAstroPrePass } from './astroEngine';
import { getEffectiveDimensions, resolvePixelCrop } from './cropUtils';
import { applyCubeLutRgb, getCompiledCustomLutById } from './cubeLut';
import { applySubjectAwareAiSharpen, blendNeuralSharpenWithSubjectMask } from './sharpenEngine';
import { applyBuiltInBlurReduction, blendNeuralUnblurPreservingDetail } from './unblurEngine';

export interface HistogramData {
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  maxVal: number;
}

export interface PipelineResult {
  canvas: HTMLCanvasElement;
  histogram: HistogramData;
  processingMs: number;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Smooth S-curve tone helper */
function applySCurve(x: number, amount: number): number {
  if (Math.abs(amount) < 0.001) return x;
  const s = x * x * (3 - 2 * x);
  return clamp01(x + (s - x) * amount * 1.45);
}

/** RGB [0..1] <-> HSL [0..1] helpers for HSL Color Mixer & Defringe */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

const HSL_CENTERS: Record<HslChannel, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 225,
  purple: 275,
  magenta: 320,
};

function hasActiveHsl(hsl: EditSettings['hsl']): boolean {
  for (const k of Object.keys(hsl) as HslChannel[]) {
    const a = hsl[k];
    if (a.hue !== 0 || a.saturation !== 0 || a.luminance !== 0) return true;
  }
  return false;
}

/** Bilinear sample helper from Uint8ClampedArray */
function sampleBilinearChannel(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  c: number
): number {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = (y0 * w + x0) * 4 + c;
  const i10 = (y0 * w + x1) * 4 + c;
  const i01 = (y1 * w + x0) * 4 + c;
  const i11 = (y1 * w + x1) * 4 + c;

  const top = data[i00] + (data[i10] - data[i00]) * fx;
  const bot = data[i01] + (data[i11] - data[i01]) * fx;
  return top + (bot - top) * fy;
}

/**
 * Optical Lens Distortion (Brown-Conrady) + Lateral Chromatic Aberration + Perspective Keystone
 */
function applyOpticalGeometryPass(
  src: ImageData,
  edits: EditSettings,
  lens?: LensProfile
): ImageData {
  const { width: w, height: h, data } = src;

  const profileK1 = edits.lensCorrectionEnabled && edits.useProfileDistortion && lens ? lens.optical.distortionK1 : 0;
  const profileK2 = edits.lensCorrectionEnabled && edits.useProfileDistortion && lens ? lens.optical.distortionK2 : 0;
  // distortionAmount=100 means full profile correction; user can also push beyond or manual override
  const manualDist = (edits.distortionAmount - (edits.useProfileDistortion && lens ? 100 : 0)) / 100;
  const k1 = edits.lensCorrectionEnabled
    ? (edits.useProfileDistortion && lens ? -profileK1 * (edits.distortionAmount / 100) : 0) + manualDist * 0.14
    : 0;
  const k2 = edits.lensCorrectionEnabled && edits.useProfileDistortion && lens
    ? -profileK2 * (edits.distortionAmount / 100)
    : 0;

  const profileCaR = edits.caLateralEnabled && lens ? -lens.optical.caRed : 0;
  const profileCaB = edits.caLateralEnabled && lens ? -lens.optical.caBlue : 0;
  const caR = edits.caLateralEnabled ? profileCaR + (edits.caRedScale / 100) * 0.008 : 0;
  const caB = edits.caLateralEnabled ? profileCaB + (edits.caBlueScale / 100) * 0.008 : 0;

  const rotRad = (-edits.rotation * Math.PI) / 180;
  const pV = edits.perspectiveV / 220;
  const pH = edits.perspectiveH / 220;

  const needsWarp =
    Math.abs(k1) > 0.0005 ||
    Math.abs(k2) > 0.0005 ||
    Math.abs(caR) > 0.0001 ||
    Math.abs(caB) > 0.0001 ||
    Math.abs(rotRad) > 0.0005 ||
    Math.abs(pV) > 0.0005 ||
    Math.abs(pH) > 0.0005 ||
    edits.flipH ||
    edits.flipV;

  if (!needsWarp) return src;

  const out = new ImageData(w, h);
  const dst = out.data;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxR = Math.hypot(cx, cy);
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  // Subtle auto-zoom to avoid black corners during positive barrel correction / rotation
  const autoZoom =
    1 +
    Math.max(0, -k1 * 0.38) +
    Math.abs(Math.sin(rotRad)) * 0.35 +
    (Math.abs(pV) + Math.abs(pH)) * 0.32;
  const invZoom = 1 / autoZoom;

  for (let y = 0; y < h; y++) {
    const ny0 = (y - cy) / maxR;
    for (let x = 0; x < w; x++) {
      let nx = (x - cx) / maxR;
      let ny = ny0;

      if (edits.flipH) nx = -nx;
      if (edits.flipV) ny = -ny;

      // Zoom inward slightly to avoid empty corners
      nx *= invZoom;
      ny *= invZoom;

      // Keystone perspective transform
      if (pV !== 0 || pH !== 0) {
        const denom = 1 + ny * pV + nx * pH;
        if (Math.abs(denom) > 0.1) {
          nx /= denom;
          ny /= denom;
        }
      }

      // Rotation
      if (rotRad !== 0) {
        const rx = nx * cosR - ny * sinR;
        const ry = nx * sinR + ny * cosR;
        nx = rx;
        ny = ry;
      }

      // Radial distortion
      const r2 = nx * nx + ny * ny;
      const distScale = 1 + k1 * r2 + k2 * r2 * r2;
      const dx = nx * distScale;
      const dy = ny * distScale;

      const gx = cx + dx * maxR;
      const gy = cy + dy * maxR;
      const idx = (y * w + x) * 4;

      if (Math.abs(caR) > 0.0001 || Math.abs(caB) > 0.0001) {
        const rx = cx + dx * (1 + caR) * maxR;
        const ry = cy + dy * (1 + caR) * maxR;
        const bx = cx + dx * (1 + caB) * maxR;
        const by = cy + dy * (1 + caB) * maxR;

        dst[idx] = sampleBilinearChannel(data, w, h, rx, ry, 0);
        dst[idx + 1] = sampleBilinearChannel(data, w, h, gx, gy, 1);
        dst[idx + 2] = sampleBilinearChannel(data, w, h, bx, by, 2);
      } else {
        dst[idx] = sampleBilinearChannel(data, w, h, gx, gy, 0);
        dst[idx + 1] = sampleBilinearChannel(data, w, h, gx, gy, 1);
        dst[idx + 2] = sampleBilinearChannel(data, w, h, gx, gy, 2);
      }
      dst[idx + 3] = 255;
    }
  }
  return out;
}

/**
 * Upgraded High-Accuracy AI Denoise:
 * 1. Patch-Based Non-Local Means (3×3 texture patch similarity across a 7×7 search window) on Luminance (Y)
 *    -> Preserves fine textures (fur, foliage, brickwork, eyelashes) while eliminating high-ISO shot noise.
 * 2. Two-Scale Structure-Guided Chrominance Denoise (Cb/Cr)
 *    -> Eliminates medium- and low-frequency purple/green high-ISO color blotches without bleeding across edges.
 * 3. Edge-Aware Micro-Detail Restoration
 *    -> Blends preserved structural edge energy according to `aiDenoiseDetail` so images stay crisp, never waxy.
 */
function applyAiDenoise(img: ImageData, edits: EditSettings, body?: CameraBody): ImageData {
  if (!edits.aiDenoiseEnabled || (edits.aiDenoiseLuma <= 0 && edits.aiDenoiseChroma <= 0)) {
    return img;
  }

  const { width: w, height: h, data } = img;
  const out = new ImageData(w, h);
  const dst = out.data;

  const lumaMul = body?.noiseProfile.lumaFactor ?? 1.0;
  const chromaMul = body?.noiseProfile.chromaFactor ?? 1.0;

  const lumaStrength = clamp01((edits.aiDenoiseLuma / 100) * lumaMul);
  const chromaStrength = clamp01((edits.aiDenoiseChroma / 100) * chromaMul);
  const detailKeep = clamp01(edits.aiDenoiseDetail / 100);

  const n = w * h;
  const Y = new Float32Array(n);
  const Cb = new Float32Array(n);
  const Cr = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    Cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    Cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
  }

  // Precompute 3×3 local mean & local gradient energy of Y for fast Patch-NLM + edge protection
  const patchMean = new Float32Array(n);
  const edgeEnergy = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < h ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < w ? x + 1 : w - 1;
      const idx = y * w + x;
      const sum =
        Y[ym * w + xm] + Y[ym * w + x] + Y[ym * w + xp] +
        Y[y * w + xm]  + Y[idx]        + Y[y * w + xp] +
        Y[yp * w + xm] + Y[yp * w + x] + Y[yp * w + xp];
      patchMean[idx] = sum / 9;

      const gx = Y[y * w + xp] - Y[y * w + xm];
      const gy = Y[yp * w + x] - Y[ym * w + x];
      edgeEnergy[idx] = Math.hypot(gx, gy);
    }
  }

  // Pass 1: Patch-Similarity Non-Local Means on Y + Wide Structure-Guided Chroma Filtering
  const YClean = new Float32Array(n);
  const CbClean = new Float32Array(n);
  const CrClean = new Float32Array(n);

  const searchR = lumaStrength > 0.45 ? 3 : 2; // 7x7 search window at medium-high denoise
  const hParam = 8 + lumaStrength * 34 * (1.2 - detailKeep * 0.55);
  const invH2 = 1 / (2 * hParam * hParam);

  // Chroma needs wider spatial radius to kill high-ISO purple/green blotches cleanly
  const chromaR = chromaStrength > 0.4 ? 4 : 2;
  const chromaStep = chromaR >= 4 ? 2 : 1;
  const sigmaChromaY = 18 + (1 - detailKeep) * 18;
  const inv2SigmaCY2 = 1 / (2 * sigmaChromaY * sigmaChromaY);
  const sigmaChromaC = 24 + chromaStrength * 58;
  const inv2SigmaCC2 = 1 / (2 * sigmaChromaC * sigmaChromaC);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const yc = Y[idx];
      const pmc = patchMean[idx];

      // --- Luminance Patch-NLM ---
      if (lumaStrength > 0.01) {
        let sumY = yc * 0.6; // center self-weight avoids over-smoothing isolated bright stars/highlights
        let wSumY = 0.6;

        const y0 = Math.max(1, y - searchR);
        const y1 = Math.min(h - 2, y + searchR);
        const x0 = Math.max(1, x - searchR);
        const x1 = Math.min(w - 2, x + searchR);

        // Compare 5-tap cross patch (center + 4 neighbors) + local patch mean for accurate texture matching
        const cU = Y[Math.max(0, y - 1) * w + x];
        const cD = Y[Math.min(h - 1, y + 1) * w + x];
        const cL = Y[row + Math.max(0, x - 1)];
        const cR = Y[row + Math.min(w - 1, x + 1)];

        for (let ny = y0; ny <= y1; ny++) {
          const nRow = ny * w;
          const nRowU = (ny - 1) * w;
          const nRowD = (ny + 1) * w;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = nRow + nx;
            if (nIdx === idx) continue;

            const dMean = patchMean[nIdx] - pmc;
            const d0 = Y[nIdx] - yc;
            const dU = Y[nRowU + nx] - cU;
            const dD = Y[nRowD + nx] - cD;
            const dL = Y[nRow + nx - 1] - cL;
            const dR = Y[nRow + nx + 1] - cR;

            const patchDist2 = (d0 * d0 + dU * dU + dD * dD + dL * dL + dR * dR) * 0.16 + dMean * dMean * 0.65;
            const wgt = Math.exp(-patchDist2 * invH2);
            sumY += Y[nIdx] * wgt;
            wSumY += wgt;
          }
        }

        const nlmY = sumY / wSumY;
        // Adaptive edge protection: keep sharper micro-contrast along strong structural edges
        const edgeProtect = clamp01((edgeEnergy[idx] - 18) / 55) * detailKeep * 0.55;
        const effectiveLuma = lumaStrength * (1 - edgeProtect);
        YClean[idx] = yc + (nlmY - yc) * effectiveLuma;
      } else {
        YClean[idx] = yc;
      }

      // --- Multi-Scale Structure-Guided Chrominance Denoise ---
      if (chromaStrength > 0.01) {
        const cbc = Cb[idx];
        const crc = Cr[idx];
        let sumCb = cbc;
        let sumCr = crc;
        let wSumC = 1;

        const cy0 = Math.max(0, y - chromaR);
        const cy1 = Math.min(h - 1, y + chromaR);
        const cx0 = Math.max(0, x - chromaR);
        const cx1 = Math.min(w - 1, x + chromaR);

        for (let ny = cy0; ny <= cy1; ny += chromaStep) {
          const nRow = ny * w;
          for (let nx = cx0; nx <= cx1; nx += chromaStep) {
            const nIdx = nRow + nx;
            const dY = patchMean[nIdx] - pmc;
            const dCb = Cb[nIdx] - cbc;
            const dCr = Cr[nIdx] - crc;
            const wC = Math.exp(-(dY * dY) * inv2SigmaCY2 - (dCb * dCb + dCr * dCr) * inv2SigmaCC2);
            sumCb += Cb[nIdx] * wC;
            sumCr += Cr[nIdx] * wC;
            wSumC += wC;
          }
        }

        CbClean[idx] = cbc + (sumCb / wSumC - cbc) * chromaStrength;
        CrClean[idx] = crc + (sumCr / wSumC - crc) * chromaStrength;
      } else {
        CbClean[idx] = Cb[idx];
        CrClean[idx] = Cr[idx];
      }
    }
  }

  // Pass 2: Micro-Detail Restoration on denoised luminance + convert back to RGB
  const microBoost = detailKeep * lumaStrength * 0.32;
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < h ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < w ? x + 1 : w - 1;
      const idx = y * w + x;
      let fy = YClean[idx];

      if (microBoost > 0.01 && edgeEnergy[idx] > 14) {
        const localAvg =
          (YClean[ym * w + x] + YClean[yp * w + x] + YClean[y * w + xm] + YClean[y * w + xp]) * 0.25;
        const hp = Math.max(-14, Math.min(14, fy - localAvg));
        fy += hp * microBoost;
      }

      const fcb = CbClean[idx];
      const fcr = CrClean[idx];
      const p = idx * 4;
      dst[p] = clamp255(fy + 1.402 * fcr);
      dst[p + 1] = clamp255(fy - 0.344136 * fcb - 0.714136 * fcr);
      dst[p + 2] = clamp255(fy + 1.772 * fcb);
      dst[p + 3] = 255;
    }
  }

  return out;
}

/** Fast separable box blur on luminance buffer for Clarity, AI Sharpen, and Subject Pop */
function computeBlurredLuma(data: Uint8ClampedArray, w: number, h: number, radius: number): Float32Array {
  const n = w * h;
  const luma = new Float32Array(n);
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  const r = Math.max(1, Math.round(radius));
  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) {
      sum += luma[row + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / count;
      const addIdx = x + r + 1;
      if (addIdx < w) {
        sum += luma[row + addIdx];
        count++;
      }
      const remIdx = x - r;
      if (remIdx >= 0) {
        sum -= luma[row + remIdx];
        count--;
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / count;
      const addIdx = y + r + 1;
      if (addIdx < h) {
        sum += tmp[addIdx * w + x];
        count++;
      }
      const remIdx = y - r;
      if (remIdx >= 0) {
        sum -= tmp[remIdx * w + x];
        count--;
      }
    }
  }
  return out;
}

/**
 * Main Pixel Tone, Film Simulation, AI Sky/Dehaze/Live-GND, Defringe, HSL, Vignette, Sharpen & Grain Pass
 */
function applyToneColorAndAiPass(
  img: ImageData,
  edits: EditSettings,
  lens?: LensProfile
): HistogramData {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const film = getFilmSimulationById(edits.filmSimulation);
  const filmBlend = clamp01(edits.filmIntensity / 100);
  const customLut = film.isCustomLut ? getCompiledCustomLutById(film.id) : undefined;
  const lutOut: [number, number, number] = [0, 0, 0];
  const hslActive = hasActiveHsl(edits.hsl);

  // Precompute detail/clarity blur maps only if needed
  const needFineSharpen =
    edits.aiDiffractionComp > 0 ||
    edits.texture !== 0;
  const needClarity = edits.clarity !== 0 || edits.aiSubjectPop > 0;

  const fineBlur = needFineSharpen
    ? computeBlurredLuma(data, w, h, Math.max(1, Math.round(edits.aiSharpenRadius)))
    : null;
  const coarseBlur = needClarity ? computeBlurredLuma(data, w, h, Math.max(4, Math.round(Math.min(w, h) * 0.015))) : null;

  const expMul = Math.pow(2, edits.exposure);
  const contrastAmt = edits.contrast / 100;
  const hiAmt = edits.highlights / 100;
  const shAmt = edits.shadows / 100;
  const whAmt = edits.whites / 100;
  const blAmt = edits.blacks / 100;

  // White balance + Fujifilm WB Shift (R/B)
  const tempShift = (edits.temperature / 100) * 0.24 + (edits.wbShiftR / 9) * 0.08 - (edits.wbShiftB / 9) * 0.05;
  const tintShift = (edits.tint / 100) * 0.18;
  const blueShift = -(edits.temperature / 100) * 0.24 + (edits.wbShiftB / 9) * 0.1;

  const vibAmt = edits.vibrance / 100;
  const satAmt = edits.saturation / 100;
  const dehazeAmt = edits.aiDehaze / 100;
  const skyAmt = edits.aiSkyEnhance / 100;
  const skyTempAmt = edits.aiSkyTemp / 100;
  const subjectPopAmt = edits.aiSubjectPop / 100;
  const colorChromeAmt = edits.colorChromeEffect / 100;
  const colorChromeBlueAmt = edits.colorChromeFxBlue / 100;

  // Vignette correction from lens profile + creative vignette
  const profileVig = edits.lensCorrectionEnabled && lens ? (lens.optical.vignetteStrength / 100) * (edits.vignetteCorrection / 100) : 0;
  const creativeVig = edits.creativeVignette / 100;

  // Live GND setup
  const gndAngleRad = (edits.liveGndAngle * Math.PI) / 180;
  const gndCos = Math.cos(gndAngleRad);
  const gndSin = Math.sin(gndAngleRad);
  const gndPos = edits.liveGndPosition / 100;
  const gndSoft = Math.max(0.03, edits.liveGndSoftness / 100);

  // Defringe
  const defringeP = edits.caDefringePurple / 100;
  const defringeG = edits.caDefringeGreen / 100;

  // Organic Gaussian-like Fujifilm film grain setup (fine 1px + subtle micro-clump blend, never blocky)
  const grainStr = (edits.grainAmount / 100) * 0.058;
  const grainClumpBlend = Math.max(0, Math.min(0.45, (edits.grainSize - 1) * 0.22));

  // Histogram bins
  const histR = new Array<number>(256).fill(0);
  const histG = new Array<number>(256).fill(0);
  const histB = new Array<number>(256).fill(0);
  const histL = new Array<number>(256).fill(0);

  const cx = w * 0.5;
  const cy = h * 0.5;
  const invMaxR = 1 / Math.hypot(cx, cy);

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;

      let r = data[p] / 255;
      let g = data[p + 1] / 255;
      let b = data[p + 2] / 255;

      // 1. Longitudinal CA Defringing (Purple/Magenta & Green halos along high-contrast edges)
      if (defringeP > 0 || defringeG > 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (defringeP > 0 && r > g + 0.05 && b > g + 0.04) {
          const purpleExcess = Math.min(r - g, b - g);
          const suppress = clamp01(purpleExcess * 3.8 * defringeP);
          r = r + (lum - r) * suppress * 0.85;
          b = b + (lum - b) * suppress * 0.85;
        }
        if (defringeG > 0 && g > r + 0.05 && g > b + 0.05) {
          const greenExcess = Math.min(g - r, g - b);
          const suppress = clamp01(greenExcess * 3.5 * defringeG);
          g = g + (lum - g) * suppress * 0.78;
        }
      }

      // 2. Optical Vignette Correction (radial cosine-4th lift)
      const dx = x - cx;
      const rad = Math.hypot(dx, dy) * invMaxR;
      const rad2 = rad * rad;
      if (profileVig !== 0) {
        const lift = 1 + profileVig * 0.65 * rad2 * rad2;
        r *= lift;
        g *= lift;
        b *= lift;
      }

      // 3. OM-System Live GND (Graduated ND Filter Simulator)
      if (edits.liveGndEnabled && edits.liveGndStops > 0) {
        const rx = (x / w - 0.5) * gndSin + (ny - 0.5) * gndCos + 0.5;
        const t = clamp01((gndPos + gndSoft * 0.5 - rx) / gndSoft);
        const smoothMask = t * t * (3 - 2 * t);
        const gndMul = Math.pow(2, -edits.liveGndStops * smoothMask);
        r *= gndMul;
        g *= gndMul;
        b *= gndMul;
      }

      // 4. White Balance & Exposure
      r *= expMul * (1 + tempShift + tintShift * 0.5);
      g *= expMul * (1 - tintShift * 0.5);
      b *= expMul * (1 + blueShift + tintShift * 0.35);

      // 5. AI Dehaze (dark-channel atmospheric transmission compensation)
      if (dehazeAmt !== 0) {
        const minC = Math.min(r, g, b);
        const hazeMask = clamp01(1 - minC * 0.85);
        const k = dehazeAmt * 0.35;
        r = (r - k * minC * 0.65) / (1 - k * 0.55);
        g = (g - k * minC * 0.65) / (1 - k * 0.55);
        b = (b - k * minC * 0.65) / (1 - k * 0.55);
        const l0 = 0.299 * r + 0.587 * g + 0.114 * b;
        const satBoost = 1 + dehazeAmt * 0.18 * hazeMask;
        r = l0 + (r - l0) * satBoost;
        g = l0 + (g - l0) * satBoost;
        b = l0 + (b - l0) * satBoost;
      }

      r = clamp01(r);
      g = clamp01(g);
      b = clamp01(b);

      // 6. AI Sky Enhance (spatial upper-frame + sky-blue/bright-cloud probability mask)
      if (skyAmt > 0 || skyTempAmt !== 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const verticalWeight = clamp01(1 - ny * 1.45);
        const skyColorWeight = clamp01((b - r * 0.72) * 2.6 + (lum > 0.45 ? (lum - 0.45) * 1.1 : 0));
        const skyMask = verticalWeight * verticalWeight * clamp01(skyColorWeight);
        if (skyMask > 0.01) {
          const evDrop = 1 - skyAmt * 0.28 * skyMask;
          r *= evDrop * (1 + skyTempAmt * 0.18 * skyMask);
          g *= evDrop;
          b *= evDrop * (1 + skyAmt * 0.22 * skyMask - skyTempAmt * 0.18 * skyMask);
        }
      }

      // 7. Highlights, Shadows, Whites, Blacks, Contrast
      let lum = 0.299 * r + 0.587 * g + 0.114 * b;
      let deltaL = 0;
      if (hiAmt !== 0) {
        const hiW = Math.pow(clamp01((lum - 0.42) / 0.58), 1.5);
        deltaL += hiAmt * 0.34 * hiW;
      }
      if (shAmt !== 0) {
        const shW = Math.pow(clamp01((0.58 - lum) / 0.58), 1.5);
        deltaL += shAmt * 0.34 * shW;
      }
      if (whAmt !== 0) {
        const whW = Math.pow(clamp01((lum - 0.72) / 0.28), 1.6);
        deltaL += whAmt * 0.22 * whW;
      }
      if (blAmt !== 0) {
        const blW = Math.pow(clamp01((0.28 - lum) / 0.28), 1.6);
        deltaL += blAmt * 0.22 * blW;
      }

      if (deltaL !== 0) {
        const scale = lum > 0.002 ? clamp01(lum + deltaL) / lum : 1;
        if (lum <= 0.002 && deltaL > 0) {
          r += deltaL;
          g += deltaL;
          b += deltaL;
        } else {
          r = clamp01(r * scale);
          g = clamp01(g * scale);
          b = clamp01(b * scale);
        }
      }

      if (contrastAmt !== 0) {
        r = applySCurve(r, contrastAmt * 0.65);
        g = applySCurve(g, contrastAmt * 0.65);
        b = applySCurve(b, contrastAmt * 0.65);
      }

      // 8. Clarity, Texture, AI Sharpen, Diffraction Comp, AI Subject Pop
      if (fineBlur || coarseBlur) {
        const curLum = (0.299 * r + 0.587 * g + 0.114 * b) * 255;
        let detailDelta = 0;

        if (fineBlur) {
          const hp = (curLum - fineBlur[idx]) / 255;
          const diffAmt = (edits.aiDiffractionComp / 100) * 0.85;
          const texAmt = (edits.texture / 100) * 0.55;
          // Halo suppression clamp on strong edges
          const clampedHp = Math.max(-0.18, Math.min(0.18, hp));
          detailDelta += clampedHp * (diffAmt + texAmt);
        }

        if (coarseBlur) {
          const midHp = (curLum - coarseBlur[idx]) / 255;
          const midWeight = 4 * clamp01(curLum / 255) * (1 - clamp01(curLum / 255));
          const clarAmt = (edits.clarity / 100) * 0.65;
          const subjectCenterW = clamp01(1 - rad * 1.15);
          const popAmt = subjectPopAmt * 0.72 * subjectCenterW;
          detailDelta += midHp * midWeight * (clarAmt + popAmt);
          if (popAmt > 0) {
            detailDelta += popAmt * 0.045;
          }
        }

        if (detailDelta !== 0) {
          r = clamp01(r + detailDelta);
          g = clamp01(g + detailDelta);
          b = clamp01(b + detailDelta);
        }
      }

      // 9. Fujifilm Color Chrome Effect & Color Chrome FX Blue
      if (colorChromeAmt > 0 || colorChromeBlueAmt > 0) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC - minC;
        if (colorChromeAmt > 0 && sat > 0.18) {
          // Deepens luminance of highly saturated reds/oranges/greens for rich tonal separation
          const warmMask = clamp01((r - b) * 1.6 + sat);
          const darken = 1 - colorChromeAmt * 0.24 * sat * warmMask;
          r *= darken;
          g *= darken;
          b *= darken;
        }
        if (colorChromeBlueAmt > 0 && b > r + 0.06 && b > g) {
          const blueMask = clamp01((b - Math.max(r, g)) * 2.8);
          const darken = 1 - colorChromeBlueAmt * 0.26 * blueMask;
          r *= darken * 0.96;
          g *= darken * 0.99;
          b *= darken * 1.04;
        }
      }

      // 10. Vibrance & Saturation
      if (vibAmt !== 0 || satAmt !== 0) {
        const l0 = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const curSat = maxC - minC;
        const vibGain = vibAmt * (1 - curSat) * 0.9;
        const totalSat = Math.max(0, 1 + satAmt + vibGain);
        r = clamp01(l0 + (r - l0) * totalSat);
        g = clamp01(l0 + (g - l0) * totalSat);
        b = clamp01(l0 + (b - l0) * totalSat);
      }

      // 11. HSL Color Mixer (8 channels)
      if (hslActive) {
        let [hh, ss, ll] = rgbToHsl(r, g, b);
        if (ss > 0.02) {
          const deg = hh * 360;
          let dH = 0;
          let dS = 0;
          let dL = 0;
          for (const ch of Object.keys(HSL_CENTERS) as HslChannel[]) {
            const adj = edits.hsl[ch];
            if (adj.hue === 0 && adj.saturation === 0 && adj.luminance === 0) continue;
            let dist = Math.abs(deg - HSL_CENTERS[ch]);
            if (dist > 180) dist = 360 - dist;
            if (dist < 48) {
              const weight = 0.5 * (1 + Math.cos((dist / 48) * Math.PI));
              dH += (adj.hue / 100) * 0.08 * weight;
              dS += (adj.saturation / 100) * 0.65 * weight;
              dL += (adj.luminance / 100) * 0.35 * weight;
            }
          }
          hh = (hh + dH + 1) % 1;
          ss = clamp01(ss * (1 + dS));
          ll = clamp01(ll + dL * ss);
          [r, g, b] = hslToRgb(hh, ss, ll);
        }
      }

      // 12. Fujifilm Film Simulation / OM-System Color Profile / Imported .cube LUT
      if (film.id !== 'none' && filmBlend > 0) {
        if (customLut) {
          applyCubeLutRgb(customLut, r, g, b, lutOut);
          r = r + (lutOut[0] - r) * filmBlend;
          g = g + (lutOut[1] - g) * filmBlend;
          b = b + (lutOut[2] - b) * filmBlend;
        } else {
          let fr: number;
          let fg: number;
          let fb: number;

          if (film.isMono && film.monoWeights) {
            const m = clamp01(
              r * film.monoWeights[0] + g * film.monoWeights[1] + b * film.monoWeights[2]
            );
            fr = m;
            fg = m;
            fb = m;
            if (film.sepiaAmount) {
              fr = clamp01(m * (1 + 0.14 * film.sepiaAmount));
              fg = clamp01(m * (1 + 0.04 * film.sepiaAmount));
              fb = clamp01(m * (1 - 0.18 * film.sepiaAmount));
            }
          } else {
            const [m0, m1, m2] = film.matrix;
            fr = clamp01(m0[0] * r + m0[1] * g + m0[2] * b);
            fg = clamp01(m1[0] * r + m1[1] * g + m1[2] * b);
            fb = clamp01(m2[0] * r + m2[1] * g + m2[2] * b);
            const fl = 0.299 * fr + 0.587 * fg + 0.114 * fb;
            fr = clamp01(fl + (fr - fl) * film.saturation);
            fg = clamp01(fl + (fg - fl) * film.saturation);
            fb = clamp01(fl + (fb - fl) * film.saturation);
          }

          // Film tonal curve + shadow lift + highlight rolloff + split tints
          fr = applySCurve(fr, film.contrastCurve);
          fg = applySCurve(fg, film.contrastCurve);
          fb = applySCurve(fb, film.contrastCurve);

          const flum = 0.299 * fr + 0.587 * fg + 0.114 * fb;
          const shMask = (1 - flum) * (1 - flum);
          const hiMask = flum * flum;

          fr = clamp01(fr + film.shadowLift * shMask - film.highlightRolloff * 0.14 * hiMask + film.shadowTint[0] * shMask + film.highlightTint[0] * hiMask);
          fg = clamp01(fg + film.shadowLift * shMask - film.highlightRolloff * 0.14 * hiMask + film.shadowTint[1] * shMask + film.highlightTint[1] * hiMask);
          fb = clamp01(fb + film.shadowLift * shMask - film.highlightRolloff * 0.14 * hiMask + film.shadowTint[2] * shMask + film.highlightTint[2] * hiMask);

          r = r + (fr - r) * filmBlend;
          g = g + (fg - g) * filmBlend;
          b = b + (fb - b) * filmBlend;
        }
      }

      // 13. Creative Vignette
      if (creativeVig !== 0) {
        const vigFactor = 1 + creativeVig * 0.72 * rad2 * rad;
        r = clamp01(r * vigFactor);
        g = clamp01(g * vigFactor);
        b = clamp01(b * vigFactor);
      }

      // 14. Authentic Organic Film Grain Effect (bell-curved Gaussian approximation, midtone-weighted, zero pixel blocks)
      if (grainStr > 0) {
        const h1 = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const h2 = Math.sin(x * 39.3468 + y * 11.135) * 24634.6345;
        const fineNoise = (h1 - Math.floor(h1)) + (h2 - Math.floor(h2)) - 1; // bell-curved [-1..+1]

        let noise = fineNoise;
        if (grainClumpBlend > 0.01) {
          const cx2 = x >> 1;
          const cy2 = y >> 1;
          const hc1 = Math.sin(cx2 * 19.19 + cy2 * 47.73) * 19453.213;
          const hc2 = Math.sin(cx2 * 73.11 + cy2 * 31.41) * 31791.421;
          const clumpNoise = (hc1 - Math.floor(hc1)) + (hc2 - Math.floor(hc2)) - 1;
          noise = fineNoise * (1 - grainClumpBlend) + clumpNoise * grainClumpBlend;
        }

        const curL = 0.299 * r + 0.587 * g + 0.114 * b;
        // Peak grain gently in midtones, taper cleanly in deep blacks & bright highlights
        const midBell = 4 * curL * (1 - curL);
        const lumWeight = 0.22 + 0.78 * midBell;
        const gDelta = noise * grainStr * lumWeight;
        r = clamp01(r + gDelta);
        g = clamp01(g + gDelta);
        b = clamp01(b + gDelta);
      }

      const ri = Math.round(r * 255);
      const gi = Math.round(g * 255);
      const bi = Math.round(b * 255);
      const li = Math.round(0.299 * ri + 0.587 * gi + 0.114 * bi);

      data[p] = ri;
      data[p + 1] = gi;
      data[p + 2] = bi;

      histR[ri]++;
      histG[gi]++;
      histB[bi]++;
      histL[li]++;
    }
  }

  let maxVal = 1;
  for (let i = 4; i < 252; i++) {
    maxVal = Math.max(maxVal, histR[i], histG[i], histB[i], histL[i]);
  }
  return { r: histR, g: histG, b: histB, luma: histL, maxVal };
}

/**
 * Draws an oriented (`quarterTurns` × 90° CW) and pixel-cropped region of `source` cleanly into `(0, 0, outW, outH)`
 * without allocating a temporary full-resolution rotated buffer.
 */
export function drawOrientedCroppedSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  quarterTurns: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  outW: number,
  outH: number
): void {
  const rawW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const rawH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const { effW, effH } = getEffectiveDimensions(rawW, rawH, quarterTurns);
  const q = ((quarterTurns % 4) + 4) % 4;

  ctx.save();
  ctx.scale(outW / Math.max(1, cropW), outH / Math.max(1, cropH));
  ctx.translate(-cropX, -cropY);
  if (q === 1) {
    ctx.translate(effW, 0);
    ctx.rotate(Math.PI / 2);
  } else if (q === 2) {
    ctx.translate(effW, effH);
    ctx.rotate(Math.PI);
  } else if (q === 3) {
    ctx.translate(0, effH);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(source, 0, 0, rawW, rawH);
  ctx.restore();
}

/**
 * Render an image through the full Cropfactor Studio AI & Optical pipeline.
 * Pass `maxDim` (e.g. 1100) for fast real-time interactive preview, or `0` for full-resolution export.
 * Optionally pass `neuralCleanCanvas` (SCUNet/NAFNet denoise) or `neuralUnblurCanvas` (NAFNet deblur) to blend offline neural passes.
 */
export function renderEditedImage(
  sourceImg: HTMLImageElement | HTMLCanvasElement,
  edits: EditSettings,
  exif: PhotoExif,
  maxDim = 1100,
  neuralCleanCanvas?: HTMLCanvasElement | null,
  neuralUnblurCanvas?: HTMLCanvasElement | null,
  options?: { skipCrop?: boolean; neuralSharpenCanvas?: HTMLCanvasElement | null }
): PipelineResult {
  const t0 = performance.now();
  const srcW = sourceImg instanceof HTMLImageElement ? sourceImg.naturalWidth || sourceImg.width : sourceImg.width;
  const srcH = sourceImg instanceof HTMLImageElement ? sourceImg.naturalHeight || sourceImg.height : sourceImg.height;
  const qTurns = edits.quarterTurns ?? 0;
  const { effW, effH } = getEffectiveDimensions(srcW, srcH, qTurns);

  const { cropX, cropY, cropW, cropH } = options?.skipCrop
    ? { cropX: 0, cropY: 0, cropW: effW, cropH: effH }
    : resolvePixelCrop(edits, effW, effH);

  let outW = cropW;
  let outH = cropH;
  if (maxDim > 0 && Math.max(outW, outH) > maxDim) {
    const s = maxDim / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * s));
    outH = Math.max(1, Math.round(outH * s));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawOrientedCroppedSource(ctx, sourceImg, qTurns, cropX, cropY, cropW, cropH, outW, outH);

  // If a local ONNX neural denoised canvas was computed for this photo, blend it smoothly by `aiNeuralBlend`
  const useNeuralClean = Boolean(neuralCleanCanvas && edits.aiDenoiseEnabled && (edits.aiNeuralBlend ?? 85) > 0);
  if (useNeuralClean && neuralCleanCanvas) {
    const { effW: nEffW, effH: nEffH } = getEffectiveDimensions(
      neuralCleanCanvas.width,
      neuralCleanCanvas.height,
      qTurns
    );
    const nCropX = (cropX / effW) * nEffW;
    const nCropY = (cropY / effH) * nEffH;
    const nCropW = (cropW / effW) * nEffW;
    const nCropH = (cropH / effH) * nEffH;
    ctx.save();
    ctx.globalAlpha = clamp01((edits.aiNeuralBlend ?? 85) / 100);
    drawOrientedCroppedSource(ctx, neuralCleanCanvas, qTurns, nCropX, nCropY, nCropW, nCropH, outW, outH);
    ctx.restore();
  }

  const body = getCameraBodyById(edits.overrideBodyId ?? exif.matchedBodyId);
  const lens = getLensById(edits.overrideLensId ?? exif.matchedLensId);

  let imgData = ctx.getImageData(0, 0, outW, outH);

  // If a local ONNX neural unblur/deblur canvas was computed, fuse it with high-frequency detail protection
  // so soft areas recover sharpness without overwriting crisp original micro-texture
  const useNeuralUnblur = Boolean(neuralUnblurCanvas && edits.aiUnblurEnabled && (edits.aiUnblurNeuralBlend ?? 88) > 0);
  if (useNeuralUnblur && neuralUnblurCanvas) {
    const { effW: uEffW, effH: uEffH } = getEffectiveDimensions(
      neuralUnblurCanvas.width,
      neuralUnblurCanvas.height,
      qTurns
    );
    const uCropX = (cropX / effW) * uEffW;
    const uCropY = (cropY / effH) * uEffH;
    const uCropW = (cropW / effW) * uEffW;
    const uCropH = (cropH / effH) * uEffH;
    const unblurTmp = document.createElement('canvas');
    unblurTmp.width = outW;
    unblurTmp.height = outH;
    const uctx = unblurTmp.getContext('2d', { willReadFrequently: true });
    if (uctx) {
      uctx.imageSmoothingEnabled = true;
      uctx.imageSmoothingQuality = 'high';
      drawOrientedCroppedSource(uctx, neuralUnblurCanvas, qTurns, uCropX, uCropY, uCropW, uCropH, outW, outH);
      const neuralImgData = uctx.getImageData(0, 0, outW, outH);
      blendNeuralUnblurPreservingDetail(
        imgData,
        neuralImgData,
        edits.aiUnblurNeuralBlend ?? 88,
        edits.aiUnblurDetailProtect ?? 80
      );
    }
  }

  imgData = applyOpticalGeometryPass(imgData, edits, lens);
  // Astrophotography Pre-Pass: Hot Pixel Rejection -> ABE Gradient Removal -> Background Neutralization
  applyAstroPrePass(imgData, edits);
  // Only run built-in Patch-NLM denoise when not already replaced by a local ONNX neural clean pass
  if (!useNeuralClean) {
    imgData = applyAiDenoise(imgData, edits, body);
  }
  // Built-in Richardson-Lucy optical blur reduction (skipped when local ONNX neural unblur pass is active)
  if (!useNeuralUnblur) {
    applyBuiltInBlurReduction(imgData, edits);
  }
  // Astrophotography Post-Pass: Arcsinh Stretch -> SCNR Green Removal -> H-Alpha -> Dust Contrast -> Star Reduction
  applyAstroPostPass(imgData, edits);

  // Subject-Aware Local AI Sharpening (People, Animals, Landscapes): runs before film grain
  const neuralSharpenCanvas = options?.neuralSharpenCanvas ?? null;
  const useNeuralSharpen = Boolean(
    neuralSharpenCanvas && edits.aiSharpenEnabled && (edits.aiSharpenNeuralBlend ?? 85) > 0
  );
  if (useNeuralSharpen && neuralSharpenCanvas) {
    const { effW: sEffW, effH: sEffH } = getEffectiveDimensions(
      neuralSharpenCanvas.width,
      neuralSharpenCanvas.height,
      qTurns
    );
    const sCropX = (cropX / effW) * sEffW;
    const sCropY = (cropY / effH) * sEffH;
    const sCropW = (cropW / effW) * sEffW;
    const sCropH = (cropH / effH) * sEffH;
    const sharpenTmp = document.createElement('canvas');
    sharpenTmp.width = outW;
    sharpenTmp.height = outH;
    const sctx = sharpenTmp.getContext('2d', { willReadFrequently: true });
    if (sctx) {
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      drawOrientedCroppedSource(sctx, neuralSharpenCanvas, qTurns, sCropX, sCropY, sCropW, sCropH, outW, outH);
      const neuralSharpenImgData = sctx.getImageData(0, 0, outW, outH);
      blendNeuralSharpenWithSubjectMask(imgData, neuralSharpenImgData, edits);
    }
  } else {
    applySubjectAwareAiSharpen(imgData, edits);
  }

  const histogram = applyToneColorAndAiPass(imgData, edits, lens);
  ctx.putImageData(imgData, 0, 0);

  // AI Super-Resolution 2x at full-res export (uniform aspect-locked scaling + micro-sharpening)
  if (maxDim === 0 && edits.aiSuperRes2x) {
    const MAX_DIM = 12000;
    const scale = Math.min(2, MAX_DIM / Math.max(outW, outH));
    const up = document.createElement('canvas');
    up.width = Math.max(1, Math.round(outW * scale));
    up.height = Math.max(1, Math.round(outH * scale));
    const uctx = up.getContext('2d', { willReadFrequently: true })!;
    uctx.imageSmoothingEnabled = true;
    uctx.imageSmoothingQuality = 'high';
    uctx.drawImage(canvas, 0, 0, up.width, up.height);
    const upData = uctx.getImageData(0, 0, up.width, up.height);
    const blur = computeBlurredLuma(upData.data, up.width, up.height, 1);
    const d = upData.data;
    for (let i = 0; i < up.width * up.height; i++) {
      const p = i * 4;
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      const delta = Math.max(-22, Math.min(22, (lum - blur[i]) * 0.55));
      d[p] = clamp255(d[p] + delta);
      d[p + 1] = clamp255(d[p + 1] + delta);
      d[p + 2] = clamp255(d[p + 2] + delta);
    }
    uctx.putImageData(upData, 0, 0);
    return { canvas: up, histogram, processingMs: Math.round(performance.now() - t0) };
  }

  return {
    canvas,
    histogram,
    processingMs: Math.round(performance.now() - t0),
  };
}

/**
 * Sensor-aware AI Denoise & Diffraction Auto-Tuning for OM-System (MFT) & Fujifilm (X-Trans / GFX)
 */
export function computeSensorAwareAutoDenoise(
  body?: CameraBody,
  exif?: PhotoExif,
  lens?: LensProfile
): Partial<EditSettings> {
  const iso = exif?.iso ?? 400;
  const baseNoiseIso = body?.noiseProfile.baseNoiseIso ?? 1200;
  const ratio = iso / baseNoiseIso;

  const enableDenoise = iso >= baseNoiseIso * 0.5;
  const luma = enableDenoise ? Math.min(88, Math.max(18, Math.round(22 + Math.log2(Math.max(1, ratio * 2)) * 22))) : 0;
  const chroma = enableDenoise ? Math.min(92, Math.max(30, Math.round(luma * 1.18))) : 0;
  const detail = body ? Math.round(body.noiseProfile.detailPreservation * 100) : 72;

  const fStop = exif?.fNumber ?? 4;
  const diffOnset = lens?.optical.diffractionOnsetFStop ?? (body?.mount === 'MFT' ? 8 : body?.mount === 'GFX' ? 16 : 11);
  const aiDiffractionComp = fStop >= diffOnset ? Math.min(85, Math.round((fStop - diffOnset + 2) * 14)) : 0;

  return {
    aiDenoiseEnabled: enableDenoise,
    aiDenoiseLuma: luma,
    aiDenoiseChroma: chroma,
    aiDenoiseDetail: detail,
    aiSharpenEnabled: true,
    aiSharpenAmount: enableDenoise ? 38 : 26,
    aiDiffractionComp,
    caDefringePurple: lens && lens.optical.loCaTendency > 32 && fStop <= 2.0 ? 45 : 0,
  };
}
