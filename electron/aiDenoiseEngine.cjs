const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

let ort = null;
function getOrt() {
  if (!ort) {
    try {
      ort = require('onnxruntime-node');
    } catch (err) {
      if (process.platform === 'darwin' && process.arch !== 'arm64') {
        throw new Error(
          'Local ONNX neural models on macOS require Apple Silicon (arm64). Please run the native Apple Silicon build (not Rosetta/x64), or use the built-in JS engines.'
        );
      }
      throw err;
    }
  }
  return ort;
}

const OFFLINE_MODEL_CATALOG = [
  // ======================== AI DENOISE MODELS ========================
  {
    id: 'scunet-real-psnr',
    category: 'denoise',
    scale: 1,
    name: 'SCUNet Real PSNR (Recommended)',
    architecture: 'Swin-Conv-UNet',
    sizeMb: 77,
    tileSize: 256,
    overlap: 32,
    description:
      'Blind real-world camera sensor denoiser (PSNR-optimized). Outstanding balance of high-ISO noise removal and natural fine detail for OM-System MFT & Fujifilm X/GFX.',
    files: [
      {
        filename: 'scunet_color_real_psnr.onnx',
        url: 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/main/scunet_color_real_psnr.onnx',
      },
      {
        filename: 'scunet_color_real_psnr.onnx.data',
        url: 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/main/scunet_color_real_psnr.onnx.data',
      },
    ],
    entryFile: 'scunet_color_real_psnr.onnx',
  },
  {
    id: 'scunet-real-gan',
    category: 'denoise',
    scale: 1,
    name: 'SCUNet Real GAN (Texture Crisp)',
    architecture: 'Swin-Conv-UNet GAN',
    sizeMb: 77,
    tileSize: 256,
    overlap: 32,
    description:
      'GAN-trained real-world denoiser that restores crisp micro-texture in foliage, feathers, and fabrics at extreme ISO 6400–25600.',
    files: [
      {
        filename: 'scunet_color_real_gan.onnx',
        url: 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/main/scunet_color_real_gan.onnx',
      },
      {
        filename: 'scunet_color_real_gan.onnx.data',
        url: 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/main/scunet_color_real_gan.onnx.data',
      },
    ],
    entryFile: 'scunet_color_real_gan.onnx',
  },
  {
    id: 'nafnet-sidd-w32',
    category: 'denoise',
    scale: 1,
    name: 'NAFNet-SIDD Fast (Width-32)',
    architecture: 'NAFNet',
    sizeMb: 117,
    tileSize: 512,
    overlap: 32,
    description:
      'Nonlinear Activation Free Network trained on real camera sensor noise (SIDD). Fast local inference with clean shadow color recovery.',
    files: [
      {
        filename: 'nafnet-sidd-w32.onnx',
        url: 'https://huggingface.co/tomfl/obscura-models/resolve/main/nafnet-sidd-w32.onnx',
      },
    ],
    entryFile: 'nafnet-sidd-w32.onnx',
  },
  {
    id: 'nafnet-sidd-w64',
    category: 'denoise',
    scale: 1,
    name: 'NAFNet-SIDD Studio Pro (Width-64)',
    architecture: 'NAFNet Pro',
    sizeMb: 468,
    tileSize: 512,
    overlap: 32,
    description:
      'Maximum-capacity real-world camera denoising neural network for critical studio and wildlife prints. Slower on CPU; best with GPU acceleration (DirectML / CoreML).',
    files: [
      {
        filename: 'NAFNet-SIDD-width64.onnx',
        url: 'https://huggingface.co/deepghs/image_restoration/resolve/main/NAFNet-SIDD-width64.onnx',
      },
    ],
    entryFile: 'NAFNet-SIDD-width64.onnx',
  },

  // ======================== 2x SUPER-RESOLUTION UPSCALERS ========================
  {
    id: 'nomos-uni-2x',
    category: 'upscale',
    scale: 2,
    name: 'NomosUni 2× Photo Compact (Recommended)',
    architecture: 'SRVGG Compact 2×',
    sizeMb: 2.4,
    tileSize: 256,
    overlap: 16,
    description:
      'Modern photographic 2× super-resolution model trained on real camera photography. Ultra-fast download (2.4 MB), crisp natural detail, zero plastic artifacts.',
    files: [
      {
        filename: '2xNomosUni_compact_otf_medium.onnx',
        url: 'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2xNomosUni_compact_otf_medium.onnx',
      },
    ],
    entryFile: '2xNomosUni_compact_otf_medium.onnx',
  },
  {
    id: 'span-2x-fast',
    category: 'upscale',
    scale: 2,
    name: 'SPAN 2× Ultra-Fast',
    architecture: 'SPAN 2×',
    sizeMb: 1.6,
    tileSize: 256,
    overlap: 16,
    description:
      'Swift Parameter-Free Attention Network (1.6 MB). Blazing-fast local 2× upscaling even on laptops without a dedicated GPU.',
    files: [
      {
        filename: '2x-spanx2-ch48.onnx',
        url: 'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2x-spanx2-ch48.onnx',
      },
    ],
    entryFile: '2x-spanx2-ch48.onnx',
  },
  {
    id: 'swinir-s-2x',
    category: 'upscale',
    scale: 2,
    name: 'SwinIR-S 2× Transformer',
    architecture: 'SwinIR 2×',
    sizeMb: 8,
    tileSize: 192,
    overlap: 16,
    description:
      'Swin Transformer 2× super-resolution network excelling at fine architectural lines, foliage, and natural optical micro-contrast.',
    files: [
      {
        filename: '002_lightweightSR_DIV2K_s64w8_SwinIR-S_x2.onnx',
        url: 'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/002_lightweightSR_DIV2K_s64w8_SwinIR-S_x2.onnx',
      },
    ],
    entryFile: '002_lightweightSR_DIV2K_s64w8_SwinIR-S_x2.onnx',
  },
  {
    id: 'realesrgan-x2plus',
    category: 'upscale',
    scale: 2,
    name: 'Real-ESRGAN x2plus Studio Pro',
    architecture: 'RRDBNet 2×',
    sizeMb: 67,
    tileSize: 256,
    overlap: 16,
    description:
      'Flagship RRDBNet 2× photographic super-resolution model for heavy texture reconstruction and large gallery prints. Best with GPU acceleration (DirectML / CoreML).',
    files: [
      {
        filename: '2x-realesrgan-x2plus.onnx',
        url: 'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2x-realesrgan-x2plus.onnx',
      },
    ],
    entryFile: '2x-realesrgan-x2plus.onnx',
  },

  // ======================== AI UNBLUR / DEBLUR MODELS ========================
  {
    id: 'gaterv3-sharpen-1x',
    category: 'deblur',
    scale: 1,
    name: '1× GaterV3 Photo Refocus & Sharpen (Recommended)',
    architecture: 'GaterV3 1× Photo',
    sizeMb: 86,
    tileSize: 256,
    overlap: 24,
    description:
      'Perceptual 1× photographic refocus & micro-detail restoration model (GaterV3 FP32). Recovers slight missed focus and softness while preserving skin, fur, and foliage grain.',
    files: [
      {
        filename: '1xgaterv3_r_sharpen_fp32_op17.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1xgaterv3_r_sharpen_fp32_op17.onnx',
      },
    ],
    entryFile: '1xgaterv3_r_sharpen_fp32_op17.onnx',
  },
  {
    id: 'refocus-cleanly-1x',
    category: 'deblur',
    scale: 1,
    name: '1× ReFocus Cleanly (Optical Defocus)',
    architecture: 'ESRGAN 1× Defocus',
    sizeMb: 67,
    tileSize: 256,
    overlap: 24,
    description:
      'Perceptual 1× ESRGAN defocus-correction network built to tighten out-of-focus edges and restore crispness on soft subjects without mushy smoothing.',
    files: [
      {
        filename: '1x-ReFocus-Cleanly.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1x-ReFocus-Cleanly.onnx',
      },
    ],
    entryFile: '1x-ReFocus-Cleanly.onnx',
  },
  {
    id: 'fatality-deblur-1x',
    category: 'deblur',
    scale: 1,
    name: '1× Fatality DeBlur GAN (Strong Blur)',
    architecture: 'ESRGAN 1× GAN',
    sizeMb: 67,
    tileSize: 256,
    overlap: 24,
    description:
      'Perceptual GAN 1× deblurring network for stronger optical blur and smear recovery while synthesizing natural edge acuity.',
    files: [
      {
        filename: '1x-Fatality-DeBlur.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1x-Fatality-DeBlur.onnx',
      },
    ],
    entryFile: '1x-Fatality-DeBlur.onnx',
  },
  {
    id: 'nafnet-deblur-opencv',
    category: 'deblur',
    scale: 1,
    name: 'NAFNet OpenCV (Heavy Camera Shake Only)',
    architecture: 'NAFNet PSNR',
    sizeMb: 92,
    tileSize: 512,
    overlap: 32,
    description:
      'Video motion-deblurring PSNR network (Heavy Camera Shake Only — may soften fine photo texture; pair with Preserve Original Detail).',
    files: [
      {
        filename: 'deblurring_nafnet_2025may.onnx',
        url: 'https://huggingface.co/opencv/deblurring_nafnet/resolve/main/deblurring_nafnet_2025may.onnx',
      },
    ],
    entryFile: 'deblurring_nafnet_2025may.onnx',
  },
  {
    id: 'nafnet-reds-w64',
    category: 'deblur',
    scale: 1,
    name: 'NAFNet-REDS W64 (Heavy Camera Shake Only)',
    architecture: 'NAFNet-REDS PSNR',
    sizeMb: 263,
    tileSize: 512,
    overlap: 32,
    description:
      'Width-64 NAFNet trained on REDS video frames (Heavy Camera Shake Only — may soften fine photo texture; pair with Preserve Original Detail).',
    files: [
      {
        filename: 'NAFNet-REDS-width64.onnx',
        url: 'https://huggingface.co/deepghs/image_restoration/resolve/main/NAFNet-REDS-width64.onnx',
      },
    ],
    entryFile: 'NAFNet-REDS-width64.onnx',
  },
  {
    id: 'nafnet-gopro-w64',
    category: 'deblur',
    scale: 1,
    name: 'NAFNet-GoPro W64 (Heavy Camera Shake Only)',
    architecture: 'NAFNet-GoPro PSNR',
    sizeMb: 263,
    tileSize: 512,
    overlap: 32,
    description:
      'Width-64 NAFNet trained on synthetic GoPro motion blur (Heavy Camera Shake Only — may soften fine photo texture; pair with Preserve Original Detail).',
    files: [
      {
        filename: 'NAFNet-GoPro-width64.onnx',
        url: 'https://huggingface.co/deepghs/image_restoration/resolve/main/NAFNet-GoPro-width64.onnx',
      },
    ],
    entryFile: 'NAFNet-GoPro-width64.onnx',
  },

  // ======================== AI SUBJECT SHARPENING MODELS ========================
  {
    id: 'faceup-dat-portrait',
    category: 'sharpen',
    scale: 4,
    supersampleTo1x: true,
    maxSupersampleInputDim: 640,
    name: 'FaceUp DAT Pro (Human Faces, Eyes & Portraits — Recommended)',
    architecture: 'DAT 4×→1× Portrait',
    sizeMb: 72,
    tileSize: 128,
    overlap: 16,
    description:
      'Dual-Aggregation Transformer (DAT) trained specifically for human faces, eyelashes, irises, and hair. Runs 4×→1× supersampled for studio-grade portrait clarity without harsh skin pores.',
    files: [
      {
        filename: '4xFaceUpDAT.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/4xFaceUpDAT.onnx',
      },
    ],
    entryFile: '4xFaceUpDAT.onnx',
  },
  {
    id: 'nomos-webphoto-plksr-portrait',
    category: 'sharpen',
    scale: 4,
    supersampleTo1x: true,
    maxSupersampleInputDim: 720,
    name: 'NomosWebPhoto RealPLKSR (Natural Portraits & Skin)',
    architecture: 'RealPLKSR 4×→1×',
    sizeMb: 30,
    tileSize: 192,
    overlap: 16,
    description:
      'Large-kernel RealPLKSR photographic restoration network tuned on real portraits and handheld photography to recover natural skin texture, lashes, and soft lens focus.',
    files: [
      {
        filename: '4xNomosWebPhoto_RealPLKSR.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/4xNomosWebPhoto_RealPLKSR.onnx',
      },
    ],
    entryFile: '4xNomosWebPhoto_RealPLKSR.onnx',
  },
  {
    id: 'itf-skin-detail-1x',
    category: 'sharpen',
    scale: 1,
    name: '1× ITF Skin & Micro-Detail (Native Portrait Skin & Fur)',
    architecture: 'ESRGAN 1× Detail',
    sizeMb: 21,
    tileSize: 256,
    overlap: 24,
    description:
      'High-acuity 1× neural detail enhancer tuned to bring out fine hair, eyes, eyelashes, fur, and feathers at full native resolution while keeping portraits natural.',
    files: [
      {
        filename: '1x-ITF-SkinDiffDetail-Lite-v1.onnx',
        url: 'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/1x-ITF-SkinDiffDetail-Lite-v1.onnx',
      },
    ],
    entryFile: '1x-ITF-SkinDiffDetail-Lite-v1.onnx',
  },
  {
    id: 'remacri-portrait-texture',
    category: 'sharpen',
    scale: 4,
    supersampleTo1x: true,
    maxSupersampleInputDim: 680,
    name: 'Remacri Natural Texture Pro (Skin Grain, Hair & Fabric)',
    architecture: 'ESRGAN 4×→1×',
    sizeMb: 72,
    tileSize: 192,
    overlap: 16,
    description:
      'Renowned photographic ESRGAN network that avoids plastic smoothing by preserving organic film/skin micro-grain, strands of hair, clothing weave, and animal fur via 4×→1× supersampling.',
    files: [
      {
        filename: '4x_foolhardy_Remacri.onnx',
        url: 'https://huggingface.co/yuvraj108c/ComfyUI-Upscaler-Onnx/resolve/main/4x_foolhardy_Remacri.onnx',
      },
    ],
    entryFile: '4x_foolhardy_Remacri.onnx',
  },
  {
    id: 'clear-reality-portrait',
    category: 'sharpen',
    scale: 4,
    supersampleTo1x: true,
    maxSupersampleInputDim: 768,
    name: 'ClearReality V1 Fast Portrait (Fast Eyes & Clean Skin)',
    architecture: 'SPAN 4×→1× Fast',
    sizeMb: 1.8,
    tileSize: 192,
    overlap: 16,
    description:
      'Compact 1.8 MB SPAN portrait model that tightens soft eyes, lips, and hair quickly via 4×→1× supersampling—ideal for fast multi-photo portrait editing on any CPU or GPU.',
    files: [
      {
        filename: '4x-ClearRealityV1.onnx',
        url: 'https://huggingface.co/yuvraj108c/ComfyUI-Upscaler-Onnx/resolve/main/4x-ClearRealityV1.onnx',
      },
    ],
    entryFile: '4x-ClearRealityV1.onnx',
  },
  {
    id: 'refocus-portrait-1x',
    category: 'sharpen',
    scale: 1,
    name: '1× ReFocus Cleanly (Soft Portrait / Missed Eye Focus)',
    architecture: 'ESRGAN 1× Defocus',
    sizeMb: 67,
    tileSize: 256,
    overlap: 24,
    description:
      'Native 1× optical defocus recovery network tailored for slightly missed portrait focus on faces, eyes, and subjects while keeping creamy background bokeh intact.',
    files: [
      {
        filename: '1x-ReFocus-Cleanly.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1x-ReFocus-Cleanly.onnx',
      },
    ],
    entryFile: '1x-ReFocus-Cleanly.onnx',
  },
  {
    id: 'nomos8k-dat-studio',
    category: 'sharpen',
    scale: 4,
    supersampleTo1x: true,
    maxSupersampleInputDim: 640,
    name: 'Nomos8K DAT Studio Ultra (Flagship All-Subject Transformer)',
    architecture: 'DAT 4×→1× Studio',
    sizeMb: 90,
    tileSize: 128,
    overlap: 16,
    description:
      'Maximum-capacity 8K Dual-Aggregation Transformer for flagship human portraits, wildlife plumage, and ultra-crisp fine-art landscapes via 4×→1× supersampling.',
    files: [
      {
        filename: '4xNomos8kDAT.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/4xNomos8kDAT.onnx',
      },
    ],
    entryFile: '4xNomos8kDAT.onnx',
  },
  {
    id: 'gaterv3-photo-sharpen-1x',
    category: 'sharpen',
    scale: 1,
    name: '1× GaterV3 Pro Photo Sharpen (Animals & Landscapes)',
    architecture: 'GaterV3 1× Photo',
    sizeMb: 86,
    tileSize: 256,
    overlap: 24,
    description:
      'Flagship 1× photographic sharpening & texture reconstruction network for wildlife plumage, rocky terrain, and foliage micro-contrast.',
    files: [
      {
        filename: '1xgaterv3_r_sharpen_fp32_op17.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1xgaterv3_r_sharpen_fp32_op17.onnx',
      },
    ],
    entryFile: '1xgaterv3_r_sharpen_fp32_op17.onnx',
  },
  {
    id: 'span-superscale-1x',
    category: 'sharpen',
    scale: 1,
    name: '1× SPAN Fast Detail Enhancer (Landscapes / Fast CPU)',
    architecture: 'SPAN 1× Fast',
    sizeMb: 1.6,
    tileSize: 256,
    overlap: 24,
    description:
      'Ultra-compact 1.6 MB attention network for crisp architectural & landscape edge definition with rapid inference even on CPU-only laptops.',
    files: [
      {
        filename: '1x-SuperScale_SPAN.onnx',
        url: 'https://huggingface.co/notaneimu/onnx-image-models/resolve/main/1x-SuperScale_SPAN.onnx',
      },
    ],
    entryFile: '1x-SuperScale_SPAN.onnx',
  },
];

// Active download abort controllers & cached ONNX sessions
const activeDownloads = new Map();
const sessionCache = new Map();

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getModelDir(modelsRoot, modelId) {
  return path.join(modelsRoot, modelId);
}

function getCustomModelsMetaPath(modelsRoot) {
  return path.join(modelsRoot, 'custom-models.json');
}

function loadCustomModels(modelsRoot) {
  try {
    const p = getCustomModelsMetaPath(modelsRoot);
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomModels(modelsRoot, list) {
  ensureDir(modelsRoot);
  fs.writeFileSync(getCustomModelsMetaPath(modelsRoot), JSON.stringify(list, null, 2), 'utf8');
}

function getAllModelsStatus(modelsRoot) {
  ensureDir(modelsRoot);
  const custom = loadCustomModels(modelsRoot);
  const combined = [...OFFLINE_MODEL_CATALOG, ...custom];

  return combined.map((m) => {
    const dir = getModelDir(modelsRoot, m.id);
    let installed = false;
    let diskBytes = 0;

    if (m.customPath) {
      if (fs.existsSync(m.customPath)) {
        installed = true;
        diskBytes = fs.statSync(m.customPath).size;
      }
    } else if (m.files && m.files.length > 0) {
      installed = m.files.every((f) => {
        const fp = path.join(dir, f.filename);
        if (!fs.existsSync(fp)) return false;
        const st = fs.statSync(fp);
        diskBytes += st.size;
        return st.size > 1024;
      });
    }

    return {
      id: m.id,
      category: m.category || 'denoise',
      scale: m.scale || 1,
      name: m.name,
      architecture: m.architecture,
      sizeMb: m.sizeMb || Math.max(1, Math.round(diskBytes / (1024 * 1024))),
      description: m.description,
      installed,
      isCustom: Boolean(m.customPath),
      downloading: activeDownloads.has(m.id),
      diskBytes,
      modelsDir: modelsRoot,
    };
  });
}

function downloadFileWithRedirects(url, destPath, onBytes, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      return reject(new Error('Download cancelled'));
    }

    const tmpPath = `${destPath}.part`;

    function requestUrl(targetUrl, redirects = 0) {
      if (redirects > 8) return reject(new Error('Too many redirects'));
      const mod = targetUrl.startsWith('https') ? https : http;
      const req = mod.get(
        targetUrl,
        {
          headers: { 'User-Agent': 'Cropfactor-Studio/1.0' },
        },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            const nextUrl = new URL(res.headers.location, targetUrl).toString();
            return requestUrl(nextUrl, redirects + 1);
          }

          if (res.statusCode !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${res.statusCode} downloading ${targetUrl}`));
          }

          const totalBytes = Number(res.headers['content-length'] || 0);
          let receivedBytes = 0;
          const out = fs.createWriteStream(tmpPath);

          const onAbort = () => {
            req.destroy();
            out.close(() => {
              if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            });
            reject(new Error('Download cancelled'));
          };
          signal.addEventListener('abort', onAbort, { once: true });

          res.on('data', (chunk) => {
            receivedBytes += chunk.length;
            onBytes(receivedBytes, totalBytes);
          });

          res.pipe(out);

          out.on('finish', () => {
            signal.removeEventListener('abort', onAbort);
            out.close(() => {
              try {
                if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
                fs.renameSync(tmpPath, destPath);
                resolve(receivedBytes);
              } catch (err) {
                reject(err);
              }
            });
          });

          out.on('error', (err) => {
            signal.removeEventListener('abort', onAbort);
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            reject(err);
          });
        }
      );

      req.on('error', (err) => {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        reject(err);
      });
    }

    requestUrl(url, 0);
  });
}

async function downloadOfflineModel(modelsRoot, modelId, onProgress) {
  const model = OFFLINE_MODEL_CATALOG.find((m) => m.id === modelId);
  if (!model) throw new Error(`Unknown model: ${modelId}`);
  if (activeDownloads.has(modelId)) throw new Error('Model is already downloading');

  const controller = new AbortController();
  activeDownloads.set(modelId, controller);

  const dir = getModelDir(modelsRoot, model.id);
  ensureDir(dir);

  try {
    const fileCount = model.files.length;
    for (let i = 0; i < fileCount; i++) {
      const f = model.files[i];
      const dest = path.join(dir, f.filename);
      let lastEmit = 0;

      await downloadFileWithRedirects(
        f.url,
        dest,
        (received, total) => {
          const now = Date.now();
          if (now - lastEmit < 120 && received < total) return;
          lastEmit = now;
          const filePct = total > 0 ? received / total : 0;
          const overallPct = Math.round(((i + filePct) / fileCount) * 100);
          onProgress({
            modelId,
            fileIndex: i + 1,
            fileCount,
            filename: f.filename,
            receivedBytes: received,
            totalBytes: total,
            percent: overallPct,
          });
        },
        controller.signal
      );
    }

    onProgress({
      modelId,
      fileIndex: fileCount,
      fileCount,
      filename: model.entryFile,
      receivedBytes: model.sizeMb * 1024 * 1024,
      totalBytes: model.sizeMb * 1024 * 1024,
      percent: 100,
    });
    return { ok: true };
  } finally {
    activeDownloads.delete(modelId);
  }
}

function cancelModelDownload(modelId) {
  const controller = activeDownloads.get(modelId);
  if (controller) {
    controller.abort();
    activeDownloads.delete(modelId);
    return true;
  }
  return false;
}

function deleteOfflineModel(modelsRoot, modelId) {
  cancelModelDownload(modelId);
  sessionCache.delete(modelId);

  const custom = loadCustomModels(modelsRoot);
  if (custom.some((m) => m.id === modelId)) {
    saveCustomModels(
      modelsRoot,
      custom.filter((m) => m.id !== modelId)
    );
    return true;
  }

  const dir = getModelDir(modelsRoot, modelId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return true;
}

function registerCustomOnnxModel(modelsRoot, onnxFilePath, category = 'denoise') {
  const custom = loadCustomModels(modelsRoot);
  const baseName = path.basename(onnxFilePath, '.onnx');
  const isUpscale = category === 'upscale';
  const isDeblur = category === 'deblur';
  const isSharpen = category === 'sharpen';
  const prefix = isUpscale ? 'up2x' : isDeblur ? 'deblur' : isSharpen ? 'sharp' : 'dn';
  const id = `custom-${prefix}-${Date.now()}`;
  const sizeBytes = fs.statSync(onnxFilePath).size;
  const entry = {
    id,
    category: isUpscale ? 'upscale' : isDeblur ? 'deblur' : isSharpen ? 'sharpen' : 'denoise',
    scale: isUpscale ? 2 : 1,
    name: `${baseName} (Custom Local ONNX)`,
    architecture: isUpscale ? 'Custom 2× ONNX' : isDeblur ? 'Custom Unblur ONNX' : isSharpen ? 'Custom Sharpen ONNX' : 'Custom ONNX',
    sizeMb: Math.max(1, Math.round(sizeBytes / (1024 * 1024))),
    tileSize: /nafnet/i.test(baseName) ? 512 : 256,
    overlap: isUpscale ? 16 : 32,
    description: `Imported from ${onnxFilePath}. Runs 100% locally via ONNX Runtime.`,
    customPath: onnxFilePath,
    entryFile: path.basename(onnxFilePath),
    files: [],
  };
  custom.push(entry);
  saveCustomModels(modelsRoot, custom);
  return entry;
}

function resolveModelEntryPath(modelsRoot, modelId) {
  const custom = loadCustomModels(modelsRoot).find((m) => m.id === modelId);
  if (custom && custom.customPath && fs.existsSync(custom.customPath)) {
    return {
      modelPath: custom.customPath,
      tileSize: custom.tileSize || 256,
      overlap: custom.overlap || 32,
      scale: custom.scale || 1,
      supersampleTo1x: Boolean(custom.supersampleTo1x),
      maxSupersampleInputDim: custom.maxSupersampleInputDim || 680,
    };
  }
  const builtIn = OFFLINE_MODEL_CATALOG.find((m) => m.id === modelId);
  if (!builtIn) return null;
  const modelPath = path.join(getModelDir(modelsRoot, builtIn.id), builtIn.entryFile);
  if (!fs.existsSync(modelPath)) return null;
  return {
    modelPath,
    tileSize: builtIn.tileSize || 256,
    overlap: builtIn.overlap || 32,
    scale: builtIn.scale || 1,
    supersampleTo1x: Boolean(builtIn.supersampleTo1x),
    maxSupersampleInputDim: builtIn.maxSupersampleInputDim || 680,
  };
}

async function createCpuOnlySession(ortMod, modelPath) {
  const session = await ortMod.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  });
  const providerUsed =
    process.platform === 'darwin' && process.arch === 'arm64'
      ? 'CPU (Apple Silicon NEON)'
      : 'CPU (AVX/SIMD)';
  return { session, providerUsed };
}

async function getOrCreateSession(modelsRoot, modelId, forceCpu = false) {
  if (!forceCpu && sessionCache.has(modelId)) {
    return sessionCache.get(modelId);
  }
  const resolved = resolveModelEntryPath(modelsRoot, modelId);
  if (!resolved) {
    throw new Error(`Offline model "${modelId}" is not installed. Download it in Offline AI Models first.`);
  }

  const ortMod = getOrt();
  let session = null;
  let providerUsed = 'cpu';

  if (forceCpu) {
    ({ session, providerUsed } = await createCpuOnlySession(ortMod, resolved.modelPath));
  } else if (process.platform === 'darwin') {
    // Try Apple CoreML (ANE/GPU) first, fall back cleanly to Apple Silicon NEON CPU
    try {
      session = await ortMod.InferenceSession.create(resolved.modelPath, {
        executionProviders: ['coreml', 'cpu'],
        graphOptimizationLevel: 'all',
      });
      providerUsed = 'Apple CoreML (ANE/GPU) / CPU';
    } catch {
      ({ session, providerUsed } = await createCpuOnlySession(ortMod, resolved.modelPath));
    }
  } else if (process.platform === 'win32') {
    // Try Windows DirectML GPU first, fall back cleanly to multi-threaded CPU
    try {
      session = await ortMod.InferenceSession.create(resolved.modelPath, {
        executionProviders: ['dml', 'cpu'],
        graphOptimizationLevel: 'all',
      });
      providerUsed = 'DirectML GPU / CPU';
    } catch {
      ({ session, providerUsed } = await createCpuOnlySession(ortMod, resolved.modelPath));
    }
  } else {
    ({ session, providerUsed } = await createCpuOnlySession(ortMod, resolved.modelPath));
  }

  const usedAccelerator = Boolean(
    !forceCpu && (providerUsed.includes('CoreML') || providerUsed.includes('DirectML'))
  );

  const entry = {
    session,
    providerUsed,
    usedAccelerator,
    tileSize: resolved.tileSize,
    overlap: resolved.overlap,
    scale: resolved.scale,
    supersampleTo1x: resolved.supersampleTo1x,
    maxSupersampleInputDim: resolved.maxSupersampleInputDim,
  };
  sessionCache.set(modelId, entry);
  return entry;
}

/**
 * Runs 100% local offline tiled ONNX Neural Network inference (1× Denoise, 1× Unblur/Deblur, and 2× Super-Resolution Upscale).
 * Uses raised-cosine feathering on overlapping tiles to eliminate seams completely and auto-escalates tile size if a
 * Test-Time Local Converter (TLSC / NAFNetLocal sca) graph hits a 0-dimension Pad constraint.
 */
async function executeTiledOnnxPass({ session, ortMod, providerUsed, modelId, tileSize, overlap, scale, width, height, src, onTileProgress }) {
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const outWidth = width * scale;
  const outHeight = height * scale;

  const accR = new Float32Array(outWidth * outHeight);
  const accG = new Float32Array(outWidth * outHeight);
  const accB = new Float32Array(outWidth * outHeight);
  const accW = new Float32Array(outWidth * outHeight);

  const step = Math.max(32, tileSize - overlap * 2);
  const cols = Math.max(1, Math.ceil((width - overlap * 2) / step));
  const rows = Math.max(1, Math.ceil((height - overlap * 2) / step));
  const totalTiles = cols * rows;

  const outTileSize = tileSize * scale;
  const outOverlap = overlap * scale;

  // Precompute smooth 1D feathering weights in output tile coordinates
  const weight1D = new Float32Array(outTileSize);
  for (let i = 0; i < outTileSize; i++) {
    if (outOverlap > 0 && i < outOverlap) {
      weight1D[i] = 0.5 * (1 - Math.cos((Math.PI * (i + 0.5)) / outOverlap));
    } else if (outOverlap > 0 && i >= outTileSize - outOverlap) {
      weight1D[i] = 0.5 * (1 - Math.cos((Math.PI * (outTileSize - 1 - i + 0.5)) / outOverlap));
    } else {
      weight1D[i] = 1.0;
    }
  }

  const inTilePixels = tileSize * tileSize;
  const inputTensorData = new Float32Array(3 * inTilePixels);

  let tileIdx = 0;
  for (let r = 0; r < rows; r++) {
    const yStart = Math.max(0, Math.min(height - tileSize, r * step));
    for (let c = 0; c < cols; c++) {
      const xStart = Math.max(0, Math.min(width - tileSize, c * step));

      for (let ty = 0; ty < tileSize; ty++) {
        const sy = Math.min(height - 1, yStart + ty);
        const sRow = sy * width;
        const tRow = ty * tileSize;
        for (let tx = 0; tx < tileSize; tx++) {
          const sx = Math.min(width - 1, xStart + tx);
          const sp = (sRow + sx) * 4;
          const tp = tRow + tx;
          inputTensorData[tp] = src[sp] / 255.0;
          inputTensorData[inTilePixels + tp] = src[sp + 1] / 255.0;
          inputTensorData[2 * inTilePixels + tp] = src[sp + 2] / 255.0;
        }
      }

      const tensor = new ortMod.Tensor('float32', inputTensorData, [1, 3, tileSize, tileSize]);
      const feeds = { [inputName]: tensor };
      const results = await session.run(feeds);
      const outTensor = results[outputName];
      const outData = outTensor.data;
      const actualOutH = outTensor.dims[2] || outTileSize;
      const actualOutW = outTensor.dims[3] || outTileSize;
      const outTilePixels = actualOutH * actualOutW;

      const isLeftEdge = xStart === 0;
      const isTopEdge = yStart === 0;
      const isRightEdge = xStart + tileSize >= width;
      const isBottomEdge = yStart + tileSize >= height;

      const outXStart = xStart * scale;
      const outYStart = yStart * scale;

      for (let ty = 0; ty < actualOutH; ty++) {
        const sy = outYStart + ty;
        if (sy >= outHeight) break;
        const wy =
          (isTopEdge && ty < outOverlap) || (isBottomEdge && ty >= actualOutH - outOverlap)
            ? 1.0
            : weight1D[Math.min(ty, outTileSize - 1)];
        const dRow = sy * outWidth;
        const tRow = ty * actualOutW;

        for (let tx = 0; tx < actualOutW; tx++) {
          const sx = outXStart + tx;
          if (sx >= outWidth) break;
          const wx =
            (isLeftEdge && tx < outOverlap) || (isRightEdge && tx >= actualOutW - outOverlap)
              ? 1.0
              : weight1D[Math.min(tx, outTileSize - 1)];
          const wgt = wx * wy + 1e-4;
          const tp = tRow + tx;
          const dp = dRow + sx;

          accR[dp] += Math.max(0, Math.min(1, outData[tp])) * wgt;
          accG[dp] += Math.max(0, Math.min(1, outData[outTilePixels + tp])) * wgt;
          accB[dp] += Math.max(0, Math.min(1, outData[2 * outTilePixels + tp])) * wgt;
          accW[dp] += wgt;
        }
      }

      tileIdx++;
      if (onTileProgress) {
        onTileProgress({
          modelId,
          tile: tileIdx,
          totalTiles,
          percent: Math.round((tileIdx / totalTiles) * 100),
          providerUsed,
        });
      }
    }
  }

  const outRgba = Buffer.allocUnsafe(outWidth * outHeight * 4);
  for (let i = 0; i < outWidth * outHeight; i++) {
    const invW = accW[i] > 0 ? 255 / accW[i] : 0;
    const p = i * 4;
    outRgba[p] = Math.max(0, Math.min(255, Math.round(accR[i] * invW)));
    outRgba[p + 1] = Math.max(0, Math.min(255, Math.round(accG[i] * invW)));
    outRgba[p + 2] = Math.max(0, Math.min(255, Math.round(accB[i] * invW)));
    outRgba[p + 3] = 255;
  }

  return {
    rgbaBase64: outRgba.toString('base64'),
    width: outWidth,
    height: outHeight,
    providerUsed,
  };
}

function resampleRgbaBuffer(src, srcW, srcH, dstW, dstH) {
  const out = Buffer.allocUnsafe(dstW * dstH * 4);
  if (dstW === srcW && dstH === srcH) {
    out.set(src.subarray(0, dstW * dstH * 4));
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return out;
  }

  const isDownscale = dstW < srcW || dstH < srcH;
  if (isDownscale) {
    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = dy * scaleY;
      const sy1 = (dy + 1) * scaleY;
      const iy0 = Math.floor(sy0);
      const iy1 = Math.min(srcH - 1, Math.ceil(sy1) - 1);
      const dstRow = dy * dstW * 4;

      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = dx * scaleX;
        const sx1 = (dx + 1) * scaleX;
        const ix0 = Math.floor(sx0);
        const ix1 = Math.min(srcW - 1, Math.ceil(sx1) - 1);

        let accR = 0;
        let accG = 0;
        let accB = 0;
        let accW = 0;

        for (let sy = iy0; sy <= iy1; sy++) {
          const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
          const srcRow = sy * srcW * 4;
          for (let sx = ix0; sx <= ix1; sx++) {
            const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
            const wgt = wx * wy;
            const p = srcRow + sx * 4;
            accR += src[p] * wgt;
            accG += src[p + 1] * wgt;
            accB += src[p + 2] * wgt;
            accW += wgt;
          }
        }

        const invW = accW > 0 ? 1 / accW : 1;
        const dp = dstRow + dx * 4;
        out[dp] = Math.max(0, Math.min(255, Math.round(accR * invW)));
        out[dp + 1] = Math.max(0, Math.min(255, Math.round(accG * invW)));
        out[dp + 2] = Math.max(0, Math.min(255, Math.round(accB * invW)));
        out[dp + 3] = 255;
      }
    }
    return out;
  }

  // Bilinear interpolation when upsampling
  for (let dy = 0; dy < dstH; dy++) {
    const gy = Math.max(0, Math.min(srcH - 1, ((dy + 0.5) * srcH) / dstH - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = gy - y0;
    const dstRow = dy * dstW * 4;

    for (let dx = 0; dx < dstW; dx++) {
      const gx = Math.max(0, Math.min(srcW - 1, ((dx + 0.5) * srcW) / dstW - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = gx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const dp = dstRow + dx * 4;

      for (let ch = 0; ch < 3; ch++) {
        const top = src[i00 + ch] + (src[i10 + ch] - src[i00 + ch]) * fx;
        const bot = src[i01 + ch] + (src[i11 + ch] - src[i01 + ch]) * fx;
        out[dp + ch] = Math.max(0, Math.min(255, Math.round(top + (bot - top) * fy)));
      }
      out[dp + 3] = 255;
    }
  }
  return out;
}

async function runLocalNeuralImagePass({ modelsRoot, modelId, width, height, rgbaBuffer, onTileProgress }) {
  let sessionEntry = await getOrCreateSession(modelsRoot, modelId);
  let { session, providerUsed } = sessionEntry;
  const { overlap, scale: configuredScale, supersampleTo1x, maxSupersampleInputDim } = sessionEntry;
  const ortMod = getOrt();
  let src = new Uint8Array(rgbaBuffer);
  let passW = width;
  let passH = height;
  const scale = configuredScale || 1;
  let effectiveTileSize = sessionEntry.tileSize || 256;
  let retriedOnCpu = false;

  // For 4x portrait/detail Transformers running as 1x sharpeners, cap working input safely, run 4x pass, then area-downsample cleanly to 1x
  if (supersampleTo1x && scale > 1) {
    const cap = maxSupersampleInputDim || 680;
    const maxEdge = Math.max(width, height);
    if (maxEdge > cap) {
      const s = cap / maxEdge;
      passW = Math.max(64, Math.round(width * s));
      passH = Math.max(64, Math.round(height * s));
      src = resampleRgbaBuffer(src, width, height, passW, passH);
    }
  }

  let rawResult;
  while (true) {
    try {
      rawResult = await executeTiledOnnxPass({
        session,
        ortMod,
        providerUsed,
        modelId,
        tileSize: effectiveTileSize,
        overlap,
        scale,
        width: passW,
        height: passH,
        src,
        onTileProgress,
      });
      break;
    } catch (err) {
      const msg = err?.message || String(err);
      const isZeroDimPad = /pad dimension with a value of 0|Input shape:\{[^}]*,0/i.test(msg);
      if (isZeroDimPad && effectiveTileSize < 768) {
        effectiveTileSize = effectiveTileSize < 512 ? 512 : 768;
        sessionEntry.tileSize = effectiveTileSize;
        continue;
      }
      if (!retriedOnCpu && sessionEntry.usedAccelerator) {
        retriedOnCpu = true;
        console.warn(
          `[AI] Accelerator (${providerUsed}) failed for "${modelId}", retrying on CPU:`,
          msg
        );
        sessionEntry = await getOrCreateSession(modelsRoot, modelId, true);
        session = sessionEntry.session;
        providerUsed = sessionEntry.providerUsed;
        continue;
      }
      throw err;
    }
  }

  if (supersampleTo1x && scale > 1) {
    const superBuf = Buffer.from(rawResult.rgbaBase64, 'base64');
    const finalBuf = resampleRgbaBuffer(superBuf, rawResult.width, rawResult.height, width, height);
    return {
      rgbaBase64: finalBuf.toString('base64'),
      width,
      height,
      providerUsed: `${rawResult.providerUsed} · 4×→1× Supersampled`,
    };
  }

  return rawResult;
}

module.exports = {
  OFFLINE_MODEL_CATALOG,
  resampleRgbaBuffer,
  getAllModelsStatus,
  downloadOfflineModel,
  cancelModelDownload,
  deleteOfflineModel,
  registerCustomOnnxModel,
  runLocalNeuralDenoise: runLocalNeuralImagePass,
  runLocalNeuralDeblur: runLocalNeuralImagePass,
  runLocalNeuralSharpen: runLocalNeuralImagePass,
  runLocalNeuralUpscale: runLocalNeuralImagePass,
};
