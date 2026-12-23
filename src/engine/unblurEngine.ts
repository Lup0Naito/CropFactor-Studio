import { EditSettings } from '../types';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function buildGaussianKernel1D(sigma: number): { kernel: Float32Array; radius: number } {
  const rad = Math.max(1, Math.min(8, Math.ceil(sigma * 2.1)));
  const len = rad * 2 + 1;
  const kernel = new Float32Array(len);
  const invTwoVar = 1 / (2 * Math.max(0.15, sigma * sigma));
  let sum = 0;
  for (let i = -rad; i <= rad; i++) {
    const w = Math.exp(-i * i * invTwoVar);
    kernel[i + rad] = w;
    sum += w;
  }
  for (let i = 0; i < len; i++) kernel[i] /= sum;
  return { kernel, radius: rad };
}

function convolveFocusPsf(
  src: Float32Array,
  dst: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  kernel: Float32Array,
  rad: number
): void {
  // Horizontal pass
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
  // Vertical pass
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

function sampleGrayBilinear(buf: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const v00 = buf[y0 * w + x0];
  const v10 = buf[y0 * w + x1];
  const v01 = buf[y1 * w + x0];
  const v11 = buf[y1 * w + x1];
  return (v00 + (v10 - v00) * fx) * (1 - fy) + (v01 + (v11 - v01) * fx) * fy;
}

function convolveMotionPsf(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  halfLen: number,
  angleDeg: number
): void {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const count = halfLen * 2 + 1;
  const weights = new Float32Array(count);
  let wSum = 0;
  for (let k = -halfLen; k <= halfLen; k++) {
    const wt = 1 - Math.abs(k) / (halfLen + 1.4);
    weights[k + halfLen] = wt;
    wSum += wt;
  }
  for (let i = 0; i < count; i++) weights[i] /= wSum;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -halfLen; k <= halfLen; k++) {
        acc += sampleGrayBilinear(src, w, h, x + k * dx, y + k * dy) * weights[k + halfLen];
      }
      dst[row + x] = acc;
    }
  }
}

/** Fast 3x3 binomial [1, 2, 1] / 4 separable smoothing for high-frequency detail extraction */
function computeLowPass3x3(src: Float32Array, tmp: Float32Array, dst: Float32Array, w: number, h: number): void {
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

/**
 * Frequency-Selective Neural Unblur Fusion:
 * Blends `neuralImg` onto `origImg` while protecting original crisp micro-detail.
 * Whenever a neural network (such as PSNR-trained NAFNet) smooths away existing fine detail
 * (|origHi| > |neuralHi|), the lost high-frequency luminance texture is injected back in proportion
 * to `detailProtectPct`, ensuring blurry zones sharpen while crisp areas never become mushy.
 */
export function blendNeuralUnblurPreservingDetail(
  origImg: ImageData,
  neuralImg: ImageData,
  blendPct = 88,
  detailProtectPct = 80
): void {
  const { width: w, height: h, data: oData } = origImg;
  if (neuralImg.width !== w || neuralImg.height !== h || w < 2 || h < 2) return;
  const nData = neuralImg.data;
  const blend = clamp(blendPct / 100, 0, 1);
  const protect = clamp(detailProtectPct / 100, 0, 1);
  if (blend <= 0) return;

  const total = w * h;
  const origY = new Float32Array(total);
  const neuralY = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    origY[i] = 0.299 * oData[p] + 0.587 * oData[p + 1] + 0.114 * oData[p + 2];
    neuralY[i] = 0.299 * nData[p] + 0.587 * nData[p + 1] + 0.114 * nData[p + 2];
  }

  const protectEff = protect > 0 ? Math.min(1, protect * 1.15) : 0;
  let origLow: Float32Array | null = null;
  let neuralLow: Float32Array | null = null;
  if (protectEff > 0) {
    const tmp = new Float32Array(total);
    origLow = new Float32Array(total);
    neuralLow = new Float32Array(total);
    computeLowPass3x3(origY, tmp, origLow, w, h);
    computeLowPass3x3(neuralY, tmp, neuralLow, w, h);
  }

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    let r = oData[p] + (nData[p] - oData[p]) * blend;
    let g = oData[p + 1] + (nData[p + 1] - oData[p + 1]) * blend;
    let b = oData[p + 2] + (nData[p + 2] - oData[p + 2]) * blend;

    if (origLow && neuralLow) {
      const origHi = origY[i] - origLow[i];
      const neuralHi = neuralY[i] - neuralLow[i];
      // Preserve crisp original texture wherever neural output lost high-frequency energy
      if (Math.abs(origHi) > Math.abs(neuralHi) * 1.02) {
        const lostHi = clamp((origHi - neuralHi) * protectEff * blend, -48, 48);
        r += lostHi;
        g += lostHi;
        b += lostHi;
      }
    }

    oData[p] = clamp255(r);
    oData[p + 1] = clamp255(g);
    oData[p + 2] = clamp255(b);
  }
}

/**
 * Built-In Edge-Damped Iterative Richardson-Lucy + Multi-Scale Focus Tightening:
 * Recovers slight focus softness ('focus' isotropic PSF) or handheld camera shake ('motion' directional PSF)
 * in luminance (Y) space with Sobel edge weighting and halo/bokeh protection.
 */
export function applyBuiltInBlurReduction(img: ImageData, edits: EditSettings): void {
  if (!edits.aiUnblurEnabled || (edits.aiUnblurStrength ?? 0) <= 0) return;

  const { width: w, height: h, data } = img;
  if (w < 4 || h < 4) return;
  const total = w * h;

  const strength = clamp(edits.aiUnblurStrength ?? 45, 0, 100);
  const radius = clamp(edits.aiUnblurRadius ?? 1.8, 0.8, 4.0);
  const mode = edits.aiUnblurMode === 'motion' ? 'motion' : 'focus';
  const angle = clamp(edits.aiUnblurAngle ?? 0, 0, 180);
  const haloProt = clamp(edits.aiUnblurSuppressHalo ?? 55, 0, 100) / 100;

  const origY = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    origY[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
  }

  // Sobel edge activity map so smooth sky/bokeh backgrounds remain clean while soft edges recover
  const activity = new Float32Array(total);
  for (let y = 0; y < h; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y + 1 < h ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x + 1 < w ? x + 1 : w - 1;
      const tl = origY[ym1 * w + xm1];
      const tc = origY[ym1 * w + x];
      const tr = origY[ym1 * w + xp1];
      const ml = origY[y * w + xm1];
      const mr = origY[y * w + xp1];
      const bl = origY[yp1 * w + xm1];
      const bc = origY[yp1 * w + x];
      const br = origY[yp1 * w + xp1];
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy) * 0.25;
      activity[y * w + x] = clamp((mag - 0.005) / 0.042, 0, 1);
    }
  }

  const est = new Float32Array(origY);
  const estBlur = new Float32Array(total);
  const ratio = new Float32Array(total);
  const corr = new Float32Array(total);
  const tmp = new Float32Array(total);

  const gauss = mode === 'focus' ? buildGaussianKernel1D(radius * 0.85) : null;
  const motionHalf = Math.max(1, Math.min(9, Math.round(radius * 1.8)));

  const applyPsf = (src: Float32Array, dst: Float32Array) => {
    if (gauss) {
      convolveFocusPsf(src, dst, tmp, w, h, gauss.kernel, gauss.radius);
    } else {
      convolveMotionPsf(src, dst, w, h, motionHalf, angle);
    }
  };

  // Stage 1: Iterative Richardson-Lucy optical deconvolution
  const iterations = 6 + Math.round((strength / 100) * 8);
  const minDelta = -(0.7 - haloProt * 0.35);
  const maxDelta = 0.85 - haloProt * 0.38;

  for (let iter = 0; iter < iterations; iter++) {
    applyPsf(est, estBlur);

    for (let i = 0; i < total; i++) {
      ratio[i] = clamp(origY[i] / Math.max(estBlur[i], 0.008), 0.3, 3.0);
    }

    applyPsf(ratio, corr);

    for (let i = 0; i < total; i++) {
      const damp = (0.35 + 0.65 * activity[i]) * (1 - haloProt * 0.18);
      const deltaFactor = clamp(corr[i] - 1, minDelta, maxDelta);
      est[i] = clamp(est[i] * (1 + deltaFactor * damp), 0, 1);
    }
  }

  // Stage 2: Two-scale adaptive edge tightening (rebuilds soft out-of-focus edge transitions crisply)
  const tightPsf = buildGaussianKernel1D(clamp(radius * 0.5, 0.45, 2.0));
  const medPsf = buildGaussianKernel1D(clamp(radius * 1.15, 0.9, 3.8));
  const blur1 = estBlur; // reuse buffers cleanly
  const blur2 = ratio;
  convolveFocusPsf(est, blur1, tmp, w, h, tightPsf.kernel, tightPsf.radius);
  convolveFocusPsf(est, blur2, tmp, w, h, medPsf.kernel, medPsf.radius);

  const strength01 = strength / 100;
  const tightGain = 0.82 * strength01;
  const medGain = 0.62 * strength01;

  for (let i = 0; i < total; i++) {
    const mask = (1 - haloProt * 0.72) + haloProt * 0.72 * activity[i];
    const rlDelta = (est[i] - origY[i]) * strength01 * mask;
    const edgeTighten = ((est[i] - blur1[i]) * tightGain + (est[i] - blur2[i]) * medGain) * activity[i];

    // Cap per-pixel excursion based on halo protection to prevent ringing around high-contrast edges
    const maxShift = 0.36 - haloProt * 0.14;
    const targetY = clamp(origY[i] + clamp(rlDelta + edgeTighten, -maxShift, maxShift), 0, 1);
    const dy255 = (targetY - origY[i]) * 255;

    const p = i * 4;
    if (origY[i] > 0.025) {
      const scale = clamp(targetY / origY[i], 0.5, 2.0);
      const multR = data[p] * scale;
      const multG = data[p + 1] * scale;
      const multB = data[p + 2] * scale;
      const addR = data[p] + dy255;
      const addG = data[p + 1] + dy255;
      const addB = data[p + 2] + dy255;
      const addMix = origY[i] > 0.75 ? 0.65 : 0.35;
      data[p] = clamp255(multR * (1 - addMix) + addR * addMix);
      data[p + 1] = clamp255(multG * (1 - addMix) + addG * addMix);
      data[p + 2] = clamp255(multB * (1 - addMix) + addB * addMix);
    } else {
      data[p] = clamp255(data[p] + dy255);
      data[p + 1] = clamp255(data[p + 1] + dy255);
      data[p + 2] = clamp255(data[p + 2] + dy255);
    }
  }
}
