import { getFilmSimulationById } from '../data/filmSimulations';
import { CustomLutRecord, EditSettings, HslChannel } from '../types';
import { APP_VERSION_LABEL } from '../version';
import { isDefaultCropRect } from './cropUtils';
import { applyCubeLutRgb, compileCubeLut, getCompiledCustomLutById } from './cubeLut';

export type LutGridSize = 17 | 33 | 65;

export interface LutBakeOptions {
  name: string;
  size: LutGridSize;
  includeExposure: boolean;
  includeWhiteBalance: boolean;
  includeFilmSimulation: boolean;
  includeAstroColor: boolean;
}

export interface LutBakeAnalysis {
  activeBakedItems: string[];
  skippedSpatialItems: string[];
  hasExposure: boolean;
  hasWhiteBalance: boolean;
  hasFilmSimulation: boolean;
  hasAstroColor: boolean;
  activeFilmName?: string;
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

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function applySCurve(x: number, amount: number): number {
  if (Math.abs(amount) < 0.001) return x;
  const s = x * x * (3 - 2 * x);
  return clamp01(x + (s - x) * amount * 1.45);
}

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

function hasActiveHsl(hsl: EditSettings['hsl']): boolean {
  for (const k of Object.keys(hsl) as HslChannel[]) {
    const a = hsl[k];
    if (a.hue !== 0 || a.saturation !== 0 || a.luminance !== 0) return true;
  }
  return false;
}

function encodeBytesBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

export function sanitizeCubeFilename(name: string): string {
  const cleaned = (name || '')
    .replace(/\.cube$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .trim();
  return `${cleaned || 'Custom-LUT'}.cube`;
}

export function analyzeEditsForLut(
  edits: EditSettings,
  options?: Partial<Pick<LutBakeOptions, 'includeExposure' | 'includeWhiteBalance' | 'includeFilmSimulation' | 'includeAstroColor'>>
): LutBakeAnalysis {
  const includeExposure = options?.includeExposure ?? true;
  const includeWhiteBalance = options?.includeWhiteBalance ?? true;
  const includeFilmSimulation = options?.includeFilmSimulation ?? true;
  const includeAstroColor = options?.includeAstroColor ?? true;

  const hasExposure = Math.abs(edits.exposure) > 0.001;
  const hasWhiteBalance =
    edits.temperature !== 0 ||
    edits.tint !== 0 ||
    edits.wbShiftR !== 0 ||
    edits.wbShiftB !== 0;

  const film = getFilmSimulationById(edits.filmSimulation);
  const hasFilmSimulation = film.id !== 'none' && edits.filmIntensity > 0;

  const astroBlackPt = edits.astroBlackPoint ?? 0;
  const astroStretch = edits.astroArcsinhStretch ?? 0;
  const astroScnr = edits.astroScnrGreen ?? 0;
  const astroHAlpha = edits.astroHAlphaBoost ?? 0;
  const hasAstroColor = astroBlackPt > 0 || astroStretch > 0 || astroScnr > 0 || astroHAlpha > 0;

  const activeBakedItems: string[] = [];

  if (includeExposure && hasExposure) {
    const sign = edits.exposure > 0 ? '+' : '';
    activeBakedItems.push(`Exposure ${sign}${edits.exposure.toFixed(2)} EV`);
  }
  if (includeWhiteBalance && hasWhiteBalance) {
    activeBakedItems.push('White Balance');
  }
  if (edits.contrast !== 0) activeBakedItems.push('Contrast');
  if (edits.highlights !== 0) activeBakedItems.push('Highlights');
  if (edits.shadows !== 0) activeBakedItems.push('Shadows');
  if (edits.whites !== 0) activeBakedItems.push('Whites');
  if (edits.blacks !== 0) activeBakedItems.push('Blacks');
  if (edits.aiDehaze !== 0) activeBakedItems.push('AI Dehaze');
  if (edits.colorChromeEffect > 0) activeBakedItems.push('Color Chrome');
  if (edits.colorChromeFxBlue > 0) activeBakedItems.push('FX Blue');
  if (edits.vibrance !== 0) activeBakedItems.push('Vibrance');
  if (edits.saturation !== 0) activeBakedItems.push('Saturation');
  if (hasActiveHsl(edits.hsl)) {
    const activeChannels = (Object.keys(edits.hsl) as HslChannel[]).filter((ch) => {
      const a = edits.hsl[ch];
      return a.hue !== 0 || a.saturation !== 0 || a.luminance !== 0;
    });
    activeBakedItems.push(`HSL (${activeChannels.length})`);
  }
  if (includeFilmSimulation && hasFilmSimulation) {
    activeBakedItems.push(
      edits.filmIntensity < 100 ? `${film.name} (${edits.filmIntensity}%)` : film.name
    );
  }
  if (includeAstroColor && hasAstroColor) {
    const parts: string[] = [];
    if (astroBlackPt > 0) parts.push('Black Pt');
    if (astroStretch > 0) parts.push('Arcsinh');
    if (astroScnr > 0) parts.push('SCNR');
    if (astroHAlpha > 0) parts.push('H-α');
    activeBakedItems.push(`Astro (${parts.join(', ')})`);
  }

  const skippedSpatialItems: string[] = [];
  if (edits.grainAmount > 0) skippedSpatialItems.push('Film Grain');
  if (edits.clarity !== 0) skippedSpatialItems.push('Clarity');
  if (edits.texture !== 0) skippedSpatialItems.push('Texture');
  if (edits.creativeVignette !== 0) skippedSpatialItems.push('Vignette');
  if (edits.aiDenoiseEnabled && (edits.aiDenoiseLuma > 0 || edits.aiDenoiseChroma > 0)) {
    skippedSpatialItems.push('AI Denoise');
  }
  if (edits.aiUnblurEnabled) skippedSpatialItems.push('AI Unblur');
  if (edits.aiSharpenEnabled) skippedSpatialItems.push('AI Sharpen');
  if (edits.aiDiffractionComp > 0) skippedSpatialItems.push('Diffraction Comp');
  if (edits.aiSkyEnhance > 0 || edits.aiSkyTemp !== 0) skippedSpatialItems.push('AI Sky');
  if (edits.aiSubjectPop > 0) skippedSpatialItems.push('Subject Pop');
  if (edits.liveGndEnabled && edits.liveGndStops > 0) skippedSpatialItems.push('Live GND');
  if (edits.lensCorrectionEnabled) skippedSpatialItems.push('Lens Correction');
  if (edits.caLateralEnabled) skippedSpatialItems.push('Lateral CA');
  if (edits.caDefringePurple > 0 || edits.caDefringeGreen > 0) skippedSpatialItems.push('Defringe');
  if ((edits.astroBgExtract ?? 0) > 0) skippedSpatialItems.push('Astro ABE');
  if ((edits.astroBgNeutralize ?? 0) > 0) skippedSpatialItems.push('Sky Neutralize');
  if ((edits.astroDustContrast ?? 0) > 0) skippedSpatialItems.push('Dust Contrast');
  if ((edits.astroStarReduction ?? 0) > 0) skippedSpatialItems.push('Star Reduction');
  if ((edits.astroStarColor ?? 0) !== 0) skippedSpatialItems.push('Star Color');
  if ((edits.astroHotPixelRemoval ?? 0) > 0) skippedSpatialItems.push('Hot Pixel Removal');
  const hasCropOrGeo =
    (edits.cropRect && !isDefaultCropRect(edits.cropRect)) ||
    Math.abs(edits.rotation) > 0.01 ||
    (edits.quarterTurns ?? 0) !== 0 ||
    edits.flipH ||
    edits.flipV ||
    edits.perspectiveV !== 0 ||
    edits.perspectiveH !== 0;
  if (hasCropOrGeo) skippedSpatialItems.push('Crop / Geometry');

  return {
    activeBakedItems,
    skippedSpatialItems,
    hasExposure,
    hasWhiteBalance,
    hasFilmSimulation,
    hasAstroColor,
    activeFilmName: hasFilmSimulation ? film.name : undefined,
  };
}

/**
 * Builds a pure floating-point RGB -> RGB evaluator that mirrors the exact math and order of
 * Cropfactor Studio's point-wise passes (`astroEngine.ts` Stage A + `imagePipeline.ts` tone/color/film steps).
 */
export function createPointColorEvaluator(
  edits: EditSettings,
  options: Pick<LutBakeOptions, 'includeExposure' | 'includeWhiteBalance' | 'includeFilmSimulation' | 'includeAstroColor'>
): (r: number, g: number, b: number, out: [number, number, number]) => void {
  // Astro Stage A setup
  const stretch = options.includeAstroColor ? edits.astroArcsinhStretch ?? 0 : 0;
  const blackPt = options.includeAstroColor ? edits.astroBlackPoint ?? 0 : 0;
  const scnr = options.includeAstroColor ? edits.astroScnrGreen ?? 0 : 0;
  const hAlpha = options.includeAstroColor ? edits.astroHAlphaBoost ?? 0 : 0;
  const astroActive = stretch > 0 || blackPt > 0 || scnr > 0 || hAlpha > 0;
  const bp = (blackPt / 100) * 0.22;
  const invRange = bp < 0.95 ? 1 / (1 - bp) : 1;
  const beta = stretch > 0 ? 1 + Math.pow(stretch / 100, 1.35) * 30 : 1;
  const invAsinhBeta = stretch > 0 ? 1 / Math.asinh(beta) : 1;
  const scnrAmt = scnr / 100;
  const hAlphaAmt = hAlpha / 100;

  // Exposure & White Balance
  const expMul = options.includeExposure ? Math.pow(2, edits.exposure) : 1;
  const tempShift = options.includeWhiteBalance
    ? (edits.temperature / 100) * 0.24 + (edits.wbShiftR / 9) * 0.08 - (edits.wbShiftB / 9) * 0.05
    : 0;
  const tintShift = options.includeWhiteBalance ? (edits.tint / 100) * 0.18 : 0;
  const blueShift = options.includeWhiteBalance
    ? -(edits.temperature / 100) * 0.24 + (edits.wbShiftB / 9) * 0.1
    : 0;

  // Tone / Color / Presence
  const dehazeAmt = edits.aiDehaze / 100;
  const contrastAmt = edits.contrast / 100;
  const hiAmt = edits.highlights / 100;
  const shAmt = edits.shadows / 100;
  const whAmt = edits.whites / 100;
  const blAmt = edits.blacks / 100;
  const colorChromeAmt = edits.colorChromeEffect / 100;
  const colorChromeBlueAmt = edits.colorChromeFxBlue / 100;
  const vibAmt = edits.vibrance / 100;
  const satAmt = edits.saturation / 100;
  const hslActive = hasActiveHsl(edits.hsl);

  // Film Simulation / OM Profile / Stacked Custom .cube LUT
  const film = getFilmSimulationById(edits.filmSimulation);
  const filmBlend = options.includeFilmSimulation ? clamp01(edits.filmIntensity / 100) : 0;
  const customLut = film.isCustomLut && filmBlend > 0 ? getCompiledCustomLutById(film.id) : undefined;
  const lutTmp: [number, number, number] = [0, 0, 0];

  return (inR: number, inG: number, inB: number, out: [number, number, number]) => {
    let r = inR;
    let g = inG;
    let b = inB;

    // 1. Astro Stage A (Black Point, Arcsinh Stretch, SCNR Green Removal, H-Alpha Boost)
    if (astroActive) {
      if (bp > 0.0005) {
        const sr = (r - bp) * invRange;
        const sg = (g - bp) * invRange;
        const sb = (b - bp) * invRange;
        r = sr <= 0 ? 0 : sr;
        g = sg <= 0 ? 0 : sg;
        b = sb <= 0 ? 0 : sb;
      }

      if (stretch > 0) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum > 1e-5) {
          const targetLum = Math.asinh(beta * lum) * invAsinhBeta;
          const scale = targetLum / lum;
          r *= scale;
          g *= scale;
          b *= scale;
          const peak = Math.max(r, g, b);
          if (peak > 1.0) {
            const compress = (1.0 + Math.tanh((peak - 1.0) * 0.65) * 0.12) / peak;
            r = clamp01(r * compress);
            g = clamp01(g * compress);
            b = clamp01(b * compress);
          }
        }
      }

      if (scnrAmt > 0) {
        const neutral = 0.5 * (r + b);
        if (g > neutral) {
          g = g + (neutral - g) * scnrAmt;
        }
      }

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

      r = clamp01(r);
      g = clamp01(g);
      b = clamp01(b);
    }

    // 2. White Balance & Exposure (matches imagePipeline Step 4)
    r *= expMul * (1 + tempShift + tintShift * 0.5);
    g *= expMul * (1 - tintShift * 0.5);
    b *= expMul * (1 + blueShift + tintShift * 0.35);

    // 3. AI Dehaze (matches imagePipeline Step 5)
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

    // 4. Highlights, Shadows, Whites, Blacks, Contrast (matches imagePipeline Step 7)
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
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

    // 5. Fujifilm Color Chrome Effect & Color Chrome FX Blue (matches imagePipeline Step 9)
    if (colorChromeAmt > 0 || colorChromeBlueAmt > 0) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      if (colorChromeAmt > 0 && sat > 0.18) {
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

    // 6. Vibrance & Saturation (matches imagePipeline Step 10)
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

    // 7. HSL Color Mixer (matches imagePipeline Step 11)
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

    // 8. Film Simulation / OM Profile / Stacked Custom .cube LUT (matches imagePipeline Step 12)
    if (film.id !== 'none' && filmBlend > 0) {
      if (customLut) {
        applyCubeLutRgb(customLut, r, g, b, lutTmp);
        r = r + (lutTmp[0] - r) * filmBlend;
        g = g + (lutTmp[1] - g) * filmBlend;
        b = b + (lutTmp[2] - b) * filmBlend;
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

        fr = applySCurve(fr, film.contrastCurve);
        fg = applySCurve(fg, film.contrastCurve);
        fb = applySCurve(fb, film.contrastCurve);

        const flum = 0.299 * fr + 0.587 * fg + 0.114 * fb;
        const shMask = (1 - flum) * (1 - flum);
        const hiMask = flum * flum;

        fr = clamp01(
          fr +
            film.shadowLift * shMask -
            film.highlightRolloff * 0.14 * hiMask +
            film.shadowTint[0] * shMask +
            film.highlightTint[0] * hiMask
        );
        fg = clamp01(
          fg +
            film.shadowLift * shMask -
            film.highlightRolloff * 0.14 * hiMask +
            film.shadowTint[1] * shMask +
            film.highlightTint[1] * hiMask
        );
        fb = clamp01(
          fb +
            film.shadowLift * shMask -
            film.highlightRolloff * 0.14 * hiMask +
            film.shadowTint[2] * shMask +
            film.highlightTint[2] * hiMask
        );

        r = r + (fr - r) * filmBlend;
        g = g + (fg - g) * filmBlend;
        b = b + (fb - b) * filmBlend;
      }
    }

    out[0] = clamp01(r);
    out[1] = clamp01(g);
    out[2] = clamp01(b);
  };
}

/**
 * Bakes current Develop edits into a reusable 3D `CustomLutRecord` in Adobe `.cube` R-fastest order.
 */
export function bakeEditsToCustomLut(edits: EditSettings, options: LutBakeOptions): CustomLutRecord {
  const size = options.size;
  const maxIdx = size - 1;
  const invMax = 1 / maxIdx;
  const totalTriplets = size * size * size;
  const rawBytes = new Uint8Array(totalTriplets * 6);
  const evalRgb = createPointColorEvaluator(edits, options);
  const rgbOut: [number, number, number] = [0, 0, 0];

  let byteOffset = 0;
  for (let bi = 0; bi < size; bi++) {
    const b = bi * invMax;
    for (let gi = 0; gi < size; gi++) {
      const g = gi * invMax;
      for (let ri = 0; ri < size; ri++) {
        const r = ri * invMax;
        evalRgb(r, g, b, rgbOut);
        const qr = Math.round(clamp01(rgbOut[0]) * 65535);
        const qg = Math.round(clamp01(rgbOut[1]) * 65535);
        const qb = Math.round(clamp01(rgbOut[2]) * 65535);
        rawBytes[byteOffset] = qr & 0xff;
        rawBytes[byteOffset + 1] = (qr >> 8) & 0xff;
        rawBytes[byteOffset + 2] = qg & 0xff;
        rawBytes[byteOffset + 3] = (qg >> 8) & 0xff;
        rawBytes[byteOffset + 4] = qb & 0xff;
        rawBytes[byteOffset + 5] = (qb >> 8) & 0xff;
        byteOffset += 6;
      }
    }
  }

  const trimmedName = options.name.trim() || 'Custom LUT';
  const id = `lut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    id,
    name: trimmedName,
    filename: sanitizeCubeFilename(trimmedName),
    type: '3d',
    size,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    valueMin: 0,
    valueMax: 1,
    dataBase64: encodeBytesBase64(rawBytes),
    importedAt: new Date().toISOString(),
    origin: 'created',
  };
}

/**
 * Serializes any 3D or 1D `CustomLutRecord` (newly created or previously imported)
 * into standards-compliant Adobe `.cube` text.
 */
export function serializeCustomLutToCube(record: CustomLutRecord, commentLines?: string[]): string {
  const compiled = compileCubeLut(record);
  const safeTitle = (record.name || 'Custom LUT').replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim();
  const lines: string[] = [
    `# Created with Cropfactor Studio ${APP_VERSION_LABEL}`,
  ];
  if (commentLines) {
    for (const line of commentLines) {
      const clean = line.replace(/[\r\n]+/g, ' ').trim();
      if (clean) lines.push(`# ${clean}`);
    }
  }

  lines.push(`TITLE "${safeTitle}"`);
  if (compiled.type === '1d') {
    lines.push(`LUT_1D_SIZE ${compiled.size}`);
  } else {
    lines.push(`LUT_3D_SIZE ${compiled.size}`);
  }
  lines.push(
    `DOMAIN_MIN ${compiled.domainMin[0].toFixed(6)} ${compiled.domainMin[1].toFixed(6)} ${compiled.domainMin[2].toFixed(6)}`
  );
  lines.push(
    `DOMAIN_MAX ${compiled.domainMax[0].toFixed(6)} ${compiled.domainMax[1].toFixed(6)} ${compiled.domainMax[2].toFixed(6)}`
  );
  lines.push('');

  const tripletCount =
    compiled.type === '1d' ? compiled.size : compiled.size * compiled.size * compiled.size;
  const t = compiled.table;
  for (let i = 0; i < tripletCount; i++) {
    const o = i * 3;
    lines.push(`${t[o].toFixed(6)} ${t[o + 1].toFixed(6)} ${t[o + 2].toFixed(6)}`);
  }

  return `${lines.join('\n')}\n`;
}

export async function exportCustomLutFile(
  record: CustomLutRecord,
  commentLines?: string[]
): Promise<{ saved: boolean; filePath?: string; filename: string; error?: string }> {
  const filename = sanitizeCubeFilename(record.name || record.filename);
  const content = serializeCustomLutToCube(record, commentLines);

  if (typeof window !== 'undefined' && window.electronAPI?.isElectron) {
    const res = await window.electronAPI.saveCubeLutFile({ defaultName: filename, content });
    return {
      saved: res.saved,
      filePath: res.filePath,
      filename,
      error: res.error,
    };
  }

  if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, filename };
  }

  return { saved: false, filename, error: 'File export is unavailable in this environment.' };
}
