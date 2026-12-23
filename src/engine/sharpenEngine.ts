import { AiSharpenSubject, EditSettings } from '../types';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = Math.max(1e-5, edge1 - edge0);
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

export function getSubjectSharpenPreset(subject: AiSharpenSubject): Partial<EditSettings> {
  switch (subject) {
    case 'people':
      return {
        aiSharpenSubject: 'people',
        aiSharpenEnabled: true,
        aiSharpenAmount: 38,
        aiSharpenRadius: 1.0,
        aiSharpenTextureBoost: 24,
        aiSharpenMasking: 55,
        aiSharpenHaloSuppress: 78,
        aiSharpenSkinProtect: 75,
      };
    case 'animals':
      return {
        aiSharpenSubject: 'animals',
        aiSharpenEnabled: true,
        aiSharpenAmount: 55,
        aiSharpenRadius: 1.1,
        aiSharpenTextureBoost: 68,
        aiSharpenMasking: 48,
        aiSharpenHaloSuppress: 72,
        aiSharpenSkinProtect: 0,
      };
    case 'landscapes':
      return {
        aiSharpenSubject: 'landscapes',
        aiSharpenEnabled: true,
        aiSharpenAmount: 52,
        aiSharpenRadius: 1.4,
        aiSharpenTextureBoost: 56,
        aiSharpenMasking: 35,
        aiSharpenHaloSuppress: 76,
        aiSharpenSkinProtect: 0,
      };
    case 'auto':
    default:
      return {
        aiSharpenSubject: 'auto',
        aiSharpenEnabled: true,
        aiSharpenAmount: 42,
        aiSharpenRadius: 1.2,
        aiSharpenTextureBoost: 40,
        aiSharpenMasking: 42,
        aiSharpenHaloSuppress: 70,
        aiSharpenSkinProtect: 45,
      };
  }
}

export function getSubjectSharpenDescription(subject: AiSharpenSubject): string {
  switch (subject) {
    case 'people':
      return 'Tightens eyes, lashes, eyebrows, and hair strands while shielding smooth skin tones from pores or noise.';
    case 'animals':
      return 'Boosts fine fur, whiskers, and feather micro-contrast while keeping out-of-focus bokeh backgrounds silky clean.';
    case 'landscapes':
      return 'Enhances foliage, rocks, bark, and mountain ridgelines with sky noise protection and tight halo suppression.';
    case 'auto':
    default:
      return 'Automatically detects skin tones, smooth skies/bokeh, and crisp subject edges to balance clarity everywhere.';
  }
}

function buildGaussianKernel1D(sigma: number): { kernel: Float32Array; rad: number } {
  const rad = Math.max(1, Math.min(10, Math.ceil(sigma * 2.4)));
  const len = rad * 2 + 1;
  const kernel = new Float32Array(len);
  const invTwoVar = 1 / (2 * Math.max(0.12, sigma * sigma));
  let sum = 0;
  for (let i = -rad; i <= rad; i++) {
    const w = Math.exp(-i * i * invTwoVar);
    kernel[i + rad] = w;
    sum += w;
  }
  for (let i = 0; i < len; i++) kernel[i] /= sum;
  return { kernel, rad };
}

function separableGaussianBlur(
  src: Float32Array,
  tmp: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  sigma: number,
): void {
  const { kernel, rad } = buildGaussianKernel1D(sigma);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        const sx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k;
        acc += src[row + sx] * kernel[k + rad];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -rad; k <= rad; k++) {
        const sy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k;
        acc += tmp[sy * w + x] * kernel[k + rad];
      }
      dst[row + x] = acc;
    }
  }
}

function smooth3x3(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < w ? x + 1 : w - 1;
      tmp[row + x] = (src[row + xm] + 2 * src[row + x] + src[row + xp]) * 0.25;
    }
  }
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < h ? y + 1 : h - 1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      dst[row + x] = (tmp[ym * w + x] + 2 * tmp[row + x] + tmp[yp * w + x]) * 0.25;
    }
  }
}

export interface SubjectAwareMasks {
  luma: Float32Array;
  detailMask: Float32Array;
  fineMask: Float32Array;
}

export function computeSubjectAwareMasks(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  subject: AiSharpenSubject,
  maskingPct: number,
  skinProtectPct: number,
): SubjectAwareMasks {
  const n = w * h;
  const luma = new Float32Array(n);
  const skinRaw = new Float32Array(n);
  const edgeRaw = new Float32Array(n);
  const edgeSmooth = new Float32Array(n);
  const skinSmooth = new Float32Array(n);
  const tmp = new Float32Array(n);

  let skinSum = 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;

    if (y > 38) {
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const cbProb = smoothstep(66, 80, cb) * (1 - smoothstep(125, 138, cb));
      const crProb = smoothstep(124, 136, cr) * (1 - smoothstep(171, 184, cr));
      const lumaOk = smoothstep(38, 68, y);
      const sp = cbProb * crProb * lumaOk;
      skinRaw[i] = sp;
      skinSum += sp;
    }
  }

  smooth3x3(skinRaw, tmp, skinSmooth, w, h);

  // Normalized Sobel structure energy on luminance
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        (-luma[idx - w - 1] + luma[idx - w + 1] +
         -2 * luma[idx - 1] + 2 * luma[idx + 1] +
         -luma[idx + w - 1] + luma[idx + w + 1]) *
        0.25;
      const gy =
        (-luma[idx - w - 1] - 2 * luma[idx - w] - luma[idx - w + 1] +
         luma[idx + w - 1] + 2 * luma[idx + w] + luma[idx + w + 1]) *
        0.25;
      edgeRaw[idx] = Math.hypot(gx, gy);
    }
  }
  smooth3x3(edgeRaw, tmp, edgeSmooth, w, h);

  const maskNorm = clamp(maskingPct / 100, 0, 1);
  const skinNorm = clamp(skinProtectPct / 100, 0, 1);
  const avgSkin = n > 0 ? skinSum / n : 0;

  // In Auto mode, scale skin shield dynamically when human skin is meaningfully present
  const effectiveSkinShield =
    subject === 'people'
      ? skinNorm
      : subject === 'auto'
        ? skinNorm * clamp(avgSkin * 5.0, 0.2, 1.0)
        : 0;

  const protectSky = subject === 'landscapes' || subject === 'auto';
  const edgeLo = 2.5 + maskNorm * 14.0;
  const edgeHi = edgeLo + 14.0 + maskNorm * 16.0;

  const detailMask = new Float32Array(n);
  const fineMask = new Float32Array(n);

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const e = edgeSmooth[i];
    const structMask = smoothstep(edgeLo, edgeHi, e);
    // Allow some micro-detail sharpening when masking is low; strongly suppress flat noise/bokeh when masking is high
    let m = (1 - maskNorm) * (0.45 + 0.55 * structMask) + maskNorm * structMask;

    // Keep strong eye/lash/brow/hairlines sharp even inside People skin shield
    const featureProtect = smoothstep(14, 34, e);
    if (effectiveSkinShield > 0 && skinSmooth[i] > 0.01) {
      const skinDamp = 1 - effectiveSkinShield * skinSmooth[i] * (1 - featureProtect * 0.88);
      m *= clamp(skinDamp, 0.06, 1);
    }

    // Shield smooth blue skies and calm bright water against amplifying grain
    if (protectSky) {
      const r = data[p];
      const b = data[p + 2];
      const y = luma[i];
      if (b > r + 6 && y > 85 && e < 16) {
        const blueBias = clamp((b - r - 6) / 24, 0, 1);
        const skyLuma = clamp((y - 85) / 50, 0, 1);
        const flatSky = 1 - smoothstep(4, 16, e);
        const skyDamp = 1 - blueBias * skyLuma * flatSky * (subject === 'landscapes' ? 0.9 : 0.72);
        m *= clamp(skyDamp, 0.08, 1);
      }
    }

    detailMask[i] = clamp(m, 0, 1);
    fineMask[i] = clamp(m * (0.55 + 0.45 * featureProtect), 0, 1);
  }

  return { luma, detailMask, fineMask };
}

function applyLuminanceDeltaWithEnvelope(
  data: Uint8ClampedArray,
  origY: Float32Array,
  deltaY: Float32Array,
  w: number,
  h: number,
  haloSuppressPct: number,
): void {
  const halo = clamp(haloSuppressPct / 100, 0, 1);
  const brightSlack = 44 - halo * 41.5; // 44 down to 2.5 luma levels above local 3x3 max
  const darkSlack = 44 - halo * 38.0; // 44 down to 6.0 luma levels below local 3x3 min

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < h ? y + 1 : h - 1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const d = deltaY[idx];
      if (Math.abs(d) < 0.05) continue;

      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < w ? x + 1 : w - 1;

      const y00 = origY[ym * w + xm];
      const y10 = origY[ym * w + x];
      const y20 = origY[ym * w + xp];
      const y01 = origY[row + xm];
      const yC = origY[idx];
      const y21 = origY[row + xp];
      const y02 = origY[yp * w + xm];
      const y12 = origY[yp * w + x];
      const y22 = origY[yp * w + xp];

      const localMin = Math.min(y00, y10, y20, y01, yC, y21, y02, y12, y22);
      const localMax = Math.max(y00, y10, y20, y01, yC, y21, y02, y12, y22);

      const minAllowed = Math.max(0, localMin - darkSlack);
      const maxAllowed = Math.min(255, localMax + brightSlack);
      const newY = clamp(yC + d, minAllowed, maxAllowed);
      const applied = newY - yC;
      if (Math.abs(applied) < 0.04) continue;

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      // Preserve color ratios cleanly when bright enough; blend toward additive luma in deep shadows
      const ratioBlend = smoothstep(8, 36, yC);
      const scale = yC > 1 ? newY / yC : 1;

      const rRatio = r * scale;
      const gRatio = g * scale;
      const bRatio = b * scale;

      const rAdd = r + applied;
      const gAdd = g + applied;
      const bAdd = b + applied;

      data[p] = clamp255(Math.round(rAdd + (rRatio - rAdd) * ratioBlend));
      data[p + 1] = clamp255(Math.round(gAdd + (gRatio - gAdd) * ratioBlend));
      data[p + 2] = clamp255(Math.round(bAdd + (bRatio - bAdd) * ratioBlend));
    }
  }
}

export function applySubjectAwareAiSharpen(img: ImageData, edits: EditSettings): void {
  const { width: w, height: h, data } = img;
  const amount = edits.aiSharpenAmount ?? 0;
  if (!edits.aiSharpenEnabled || amount <= 0 || w < 4 || h < 4) return;

  const subject: AiSharpenSubject = edits.aiSharpenSubject ?? 'auto';
  const texNorm = clamp((edits.aiSharpenTextureBoost ?? 40) / 100, 0, 1);
  const maskingPct = edits.aiSharpenMasking ?? 42;
  const haloPct = edits.aiSharpenHaloSuppress ?? 70;
  const skinProtectPct = edits.aiSharpenSkinProtect ?? 45;
  const radius = clamp(edits.aiSharpenRadius ?? 1.2, 0.5, 3.0);

  const { luma, detailMask, fineMask } = computeSubjectAwareMasks(
    data,
    w,
    h,
    subject,
    maskingPct,
    skinProtectPct,
  );

  const n = w * h;
  const tmp = new Float32Array(n);
  const b1 = new Float32Array(n);
  const b2 = new Float32Array(n);
  const b3 = new Float32Array(n);

  const sigma1 = clamp(radius * 0.85, 0.55, 2.6);
  const sigma2 = clamp(radius * 1.85, 1.2, 5.2);
  const sigma3 = clamp(radius * 3.6, 2.5, 9.0);

  separableGaussianBlur(luma, tmp, b1, w, h, sigma1);
  separableGaussianBlur(luma, tmp, b2, w, h, sigma2);
  separableGaussianBlur(luma, tmp, b3, w, h, sigma3);

  let wFine: number;
  let wMid: number;
  let wCoarse: number;
  if (subject === 'people') {
    wFine = 1.15 + texNorm * 0.60;
    wMid = 0.72 + texNorm * 0.30;
    wCoarse = 0.15;
  } else if (subject === 'animals') {
    wFine = 1.25 + texNorm * 0.90;
    wMid = 0.82 + texNorm * 0.45;
    wCoarse = 0.20;
  } else if (subject === 'landscapes') {
    wFine = 1.05 + texNorm * 0.70;
    wMid = 0.85 + texNorm * 0.45;
    wCoarse = 0.38;
  } else {
    wFine = 1.10 + texNorm * 0.70;
    wMid = 0.75 + texNorm * 0.35;
    wCoarse = 0.25;
  }

  const strength = clamp(amount / 100, 0, 1) * 1.95;
  const noiseFloor = 1.2 + (maskingPct / 100) * 3.5;
  const deltaY = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const fineBand = luma[i] - b1[i];
    const midBand = b1[i] - b2[i];
    const coarseBand = b2[i] - b3[i];

    const coring = smoothstep(0, noiseFloor, Math.abs(fineBand));
    const combined =
      fineBand * coring * wFine * fineMask[i] +
      (midBand * wMid + coarseBand * wCoarse) * detailMask[i];

    deltaY[i] = strength * combined;
  }

  applyLuminanceDeltaWithEnvelope(data, luma, deltaY, w, h, haloPct);
}

export function blendNeuralSharpenWithSubjectMask(
  origImg: ImageData,
  neuralImg: ImageData,
  edits: EditSettings,
): void {
  const { width: w, height: h, data: oData } = origImg;
  if (!edits.aiSharpenEnabled || neuralImg.width !== w || neuralImg.height !== h || w < 4 || h < 4) return;

  const blend = clamp((edits.aiSharpenNeuralBlend ?? 85) / 100, 0, 1);
  if (blend <= 0) return;

  const subject: AiSharpenSubject = edits.aiSharpenSubject ?? 'auto';
  const maskingPct = edits.aiSharpenMasking ?? 42;
  const haloPct = edits.aiSharpenHaloSuppress ?? 70;
  const skinProtectPct = edits.aiSharpenSkinProtect ?? 45;

  const { luma: origY, detailMask } = computeSubjectAwareMasks(
    oData,
    w,
    h,
    subject,
    maskingPct,
    skinProtectPct,
  );

  const nData = neuralImg.data;
  const n = w * h;
  const halo = clamp(haloPct / 100, 0, 1);
  const brightSlack = 50 - halo * 43.0;
  const darkSlack = 50 - halo * 38.0;

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < h ? y + 1 : h - 1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const wBlend = blend * detailMask[idx];
      if (wBlend <= 0.005) continue;

      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < w ? x + 1 : w - 1;

      const y00 = origY[ym * w + xm];
      const y10 = origY[ym * w + x];
      const y20 = origY[ym * w + xp];
      const y01 = origY[row + xm];
      const yC = origY[idx];
      const y21 = origY[row + xp];
      const y02 = origY[yp * w + xm];
      const y12 = origY[yp * w + x];
      const y22 = origY[yp * w + xp];

      const localMin = Math.min(y00, y10, y20, y01, yC, y21, y02, y12, y22);
      const localMax = Math.max(y00, y10, y20, y01, yC, y21, y02, y12, y22);
      const minAllowed = Math.max(0, localMin - darkSlack);
      const maxAllowed = Math.min(255, localMax + brightSlack);

      const p = idx * 4;
      let r = oData[p] + (nData[p] - oData[p]) * wBlend;
      let g = oData[p + 1] + (nData[p + 1] - oData[p + 1]) * wBlend;
      let b = oData[p + 2] + (nData[p + 2] - oData[p + 2]) * wBlend;

      const newY = 0.299 * r + 0.587 * g + 0.114 * b;
      const clampedY = clamp(newY, minAllowed, maxAllowed);
      if (Math.abs(clampedY - newY) > 0.2) {
        const diff = clampedY - newY;
        r += diff;
        g += diff;
        b += diff;
      }

      oData[p] = clamp255(Math.round(r));
      oData[p + 1] = clamp255(Math.round(g));
      oData[p + 2] = clamp255(Math.round(b));
    }
  }
}
