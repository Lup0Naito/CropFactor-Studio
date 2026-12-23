/**
 * In-memory cache of locally computed ONNX neural-denoised canvases keyed by `${photoId}::${modelId}`
 */
const neuralCanvasCache = new Map<string, HTMLCanvasElement>();
const neuralUnblurCache = new Map<string, HTMLCanvasElement>();
const neuralSharpenCache = new Map<string, HTMLCanvasElement>();

export function getCachedNeuralDenoise(photoId: string, modelId?: string): HTMLCanvasElement | null {
  if (!modelId) return null;
  return neuralCanvasCache.get(`${photoId}::${modelId}`) ?? null;
}

export function setCachedNeuralDenoise(photoId: string, modelId: string, canvas: HTMLCanvasElement) {
  // Keep up to 10 cached neural results to prevent excess RAM usage
  if (neuralCanvasCache.size >= 10) {
    const oldest = neuralCanvasCache.keys().next().value;
    if (oldest) neuralCanvasCache.delete(oldest);
  }
  neuralCanvasCache.set(`${photoId}::${modelId}`, canvas);
}

export function clearCachedNeuralDenoise(photoId: string, modelId?: string) {
  if (modelId) {
    neuralCanvasCache.delete(`${photoId}::${modelId}`);
  } else {
    for (const k of Array.from(neuralCanvasCache.keys())) {
      if (k.startsWith(`${photoId}::`)) neuralCanvasCache.delete(k);
    }
  }
}

export function getCachedNeuralUnblur(photoId: string, modelId?: string): HTMLCanvasElement | null {
  if (!modelId) return null;
  return neuralUnblurCache.get(`${photoId}::${modelId}`) ?? null;
}

export function setCachedNeuralUnblur(photoId: string, modelId: string, canvas: HTMLCanvasElement) {
  if (neuralUnblurCache.size >= 10) {
    const oldest = neuralUnblurCache.keys().next().value;
    if (oldest) neuralUnblurCache.delete(oldest);
  }
  neuralUnblurCache.set(`${photoId}::${modelId}`, canvas);
}

export function clearCachedNeuralUnblur(photoId: string, modelId?: string) {
  if (modelId) {
    neuralUnblurCache.delete(`${photoId}::${modelId}`);
  } else {
    for (const k of Array.from(neuralUnblurCache.keys())) {
      if (k.startsWith(`${photoId}::`)) neuralUnblurCache.delete(k);
    }
  }
}

export function getCachedNeuralSharpen(photoId: string, modelId?: string): HTMLCanvasElement | null {
  if (!modelId) return null;
  return neuralSharpenCache.get(`${photoId}::${modelId}`) ?? null;
}

export function setCachedNeuralSharpen(photoId: string, modelId: string, canvas: HTMLCanvasElement) {
  if (neuralSharpenCache.size >= 10) {
    const oldest = neuralSharpenCache.keys().next().value;
    if (oldest) neuralSharpenCache.delete(oldest);
  }
  neuralSharpenCache.set(`${photoId}::${modelId}`, canvas);
}

export function clearCachedNeuralSharpen(photoId: string, modelId?: string) {
  if (modelId) {
    neuralSharpenCache.delete(`${photoId}::${modelId}`);
  } else {
    for (const k of Array.from(neuralSharpenCache.keys())) {
      if (k.startsWith(`${photoId}::`)) neuralSharpenCache.delete(k);
    }
  }
}

function uint8ToBase64(bytes: Uint8ClampedArray): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function base64ToUint8Clamped(b64: string): Uint8ClampedArray {
  const bin = atob(b64);
  const out = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeSourceToRgbaPayload(
  source: HTMLImageElement | HTMLCanvasElement,
  maxDim: number
): { width: number; height: number; rgbaBase64: string } {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  let w = srcW;
  let h = srcH;
  if (maxDim > 0 && Math.max(w, h) > maxDim) {
    const s = maxDim / Math.max(w, h);
    w = Math.max(64, Math.round(w * s));
    h = Math.max(64, Math.round(h * s));
  }

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, rgbaBase64: uint8ToBase64(imgData.data) };
}

function decodeRgbaPayloadToCanvas(rgbaBase64: string, width: number, height: number): HTMLCanvasElement {
  const outBytes = base64ToUint8Clamped(rgbaBase64);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = new ImageData(new Uint8ClampedArray(outBytes), width, height);
  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Runs 100% local offline ONNX Neural Network Denoising via the Electron main process (macOS CoreML / Windows DirectML / CPU).
 */
export async function computeLocalNeuralDenoiseCanvas(
  sourceImg: HTMLImageElement,
  modelId: string,
  maxDim = 1800
): Promise<{ canvas: HTMLCanvasElement; providerUsed: string }> {
  if (!window.electronAPI?.isElectron) {
    throw new Error('Local ONNX neural models require the Cropfactor Studio desktop app.');
  }

  const { width: w, height: h, rgbaBase64 } = encodeSourceToRgbaPayload(sourceImg, maxDim);
  const res = await window.electronAPI.runLocalNeuralDenoise({
    modelId,
    width: w,
    height: h,
    rgbaBase64,
  });

  if (!res.ok || !res.rgbaBase64 || !res.width || !res.height) {
    throw new Error(res.error || 'Neural denoise inference failed');
  }

  return {
    canvas: decodeRgbaPayloadToCanvas(res.rgbaBase64, res.width, res.height),
    providerUsed: res.providerUsed || 'Local ONNX Runtime',
  };
}

/**
 * Runs 100% local offline ONNX Neural Unblur / Focus Recovery via the Electron main process (macOS CoreML / Windows DirectML / CPU).
 */
export async function computeLocalNeuralDeblurCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  modelId: string,
  maxDim = 1800
): Promise<{ canvas: HTMLCanvasElement; providerUsed: string }> {
  if (!window.electronAPI?.isElectron) {
    throw new Error('Local ONNX unblur models require the Cropfactor Studio desktop app.');
  }

  const { width: w, height: h, rgbaBase64 } = encodeSourceToRgbaPayload(source, maxDim);
  const res = await window.electronAPI.runLocalNeuralDeblur({
    modelId,
    width: w,
    height: h,
    rgbaBase64,
  });

  if (!res.ok || !res.rgbaBase64 || !res.width || !res.height) {
    throw new Error(res.error || 'Neural unblur inference failed');
  }

  return {
    canvas: decodeRgbaPayloadToCanvas(res.rgbaBase64, res.width, res.height),
    providerUsed: res.providerUsed || 'Local ONNX Runtime',
  };
}

/**
 * Runs 100% local offline ONNX Neural Sharpening via the Electron main process (macOS CoreML / Windows DirectML / CPU).
 */
export async function computeLocalNeuralSharpenCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  modelId: string,
  maxDim = 2400
): Promise<{ canvas: HTMLCanvasElement; providerUsed: string }> {
  if (!window.electronAPI?.isElectron) {
    throw new Error('Local ONNX sharpening models require the Cropfactor Studio desktop app.');
  }

  const { width: w, height: h, rgbaBase64 } = encodeSourceToRgbaPayload(source, maxDim);
  const res = await window.electronAPI.runLocalNeuralSharpen({
    modelId,
    width: w,
    height: h,
    rgbaBase64,
  });

  if (!res.ok || !res.rgbaBase64 || !res.width || !res.height) {
    throw new Error(res.error || 'Neural sharpening inference failed');
  }

  return {
    canvas: decodeRgbaPayloadToCanvas(res.rgbaBase64, res.width, res.height),
    providerUsed: res.providerUsed || 'Local ONNX Runtime',
  };
}

/**
 * Runs 100% local offline 2× Super-Resolution ONNX Upscaling on an edited canvas
 * (uniform aspect-locked scaling capped safely at 12000px long edge).
 */
export async function computeLocalNeuralUpscaleCanvas(
  sourceCanvas: HTMLCanvasElement,
  modelId: string
): Promise<{ canvas: HTMLCanvasElement; providerUsed: string }> {
  if (!window.electronAPI?.isElectron) {
    throw new Error('Local 2× Super-Resolution ONNX models require the Cropfactor Studio desktop app.');
  }

  // Cap input so 2× output never exceeds 12000px on long edge (uniform scale preserves exact aspect ratio!)
  const MAX_OUT_DIM = 12000;
  const maxInDim = MAX_OUT_DIM / 2;
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  let inW = srcW;
  let inH = srcH;
  if (Math.max(inW, inH) > maxInDim) {
    const s = maxInDim / Math.max(inW, inH);
    inW = Math.max(64, Math.round(inW * s));
    inH = Math.max(64, Math.round(inH * s));
  }

  const work = document.createElement('canvas');
  work.width = inW;
  work.height = inH;
  const ctx = work.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, inW, inH);

  const imgData = ctx.getImageData(0, 0, inW, inH);
  const rgbaBase64 = uint8ToBase64(imgData.data);

  const res = await window.electronAPI.runLocalNeuralUpscale({
    modelId,
    width: inW,
    height: inH,
    rgbaBase64,
  });

  if (!res.ok || !res.rgbaBase64 || !res.width || !res.height) {
    throw new Error(res.error || 'Local 2× neural upscaling failed');
  }

  const outBytes = base64ToUint8Clamped(res.rgbaBase64);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = res.width;
  outCanvas.height = res.height;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = new ImageData(new Uint8ClampedArray(outBytes), res.width, res.height);
  outCtx.putImageData(outImg, 0, 0);

  return {
    canvas: outCanvas,
    providerUsed: res.providerUsed || 'Local ONNX Runtime',
  };
}
