import exifr from 'exifr';
import { matchCameraBody } from '../data/cameras';
import { getLensById, matchLensProfile } from '../data/lenses';
import { PhotoExif } from '../types';
import { detectFilmSimulationFromExif } from './makerNoteParser';
import { extractRafEmbeddedJpegBytes } from './rawPreviewBrowser';
import { isTiffLikeRawHeader, parseRawTiffExif } from './rawTiffParser';

export function formatShutterSpeed(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds >= 1) {
    return `${Number(seconds.toFixed(1))}s`;
  }
  const denom = Math.round(1 / seconds);
  return `1/${denom}s`;
}

export function formatAperture(fNumber?: number): string {
  if (!fNumber || !Number.isFinite(fNumber)) return '';
  const rounded = Math.round(fNumber * 10) / 10;
  return `f/${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}`;
}

export function formatDateShort(dateStr?: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 10);
  return d.toISOString().slice(0, 10).replace(/-/g, '.');
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatMegapixels(width?: number, height?: number): string {
  if (!width || !height || width <= 0 || height <= 0) return '';
  const mp = (width * height) / 1_000_000;
  if (mp >= 100) return `${Math.round(mp)} MP`;
  return `${mp.toFixed(1)} MP`;
}

export function detectRawFormatFromName(filename: string): PhotoExif['rawFormat'] {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'orf') return 'ORF';
  if (ext === 'raf') return 'RAF';
  if (ext === 'rw2') return 'RW2';
  if (ext === 'dng') return 'DNG';
  if (ext === 'arw') return 'ARW';
  if (ext === 'png') return 'PNG';
  if (ext === 'webp') return 'WEBP';
  if (ext === 'tif' || ext === 'tiff') return 'TIFF';
  return 'JPEG';
}

const EXIFR_OPTIONS = {
  tiff: true,
  exif: true,
  gps: true,
  interop: true,
  xmp: true,
  iptc: true,
  jfif: true,
  icc: false,
  makerNote: true,
  userComment: true,
  mergeOutput: true,
  translateKeys: true,
  translateValues: true,
  reviveValues: true,
  sanitize: false,
};

/**
 * Normalizes proprietary RAW TIFF magic bytes on a copy so `exifr` parses them natively:
 * - OM-System / Olympus .ORF: "IIRO" (0x4F52) / "IIRS" (0x5352) -> standard TIFF "II\x2A\x00"
 * - Big-Endian Olympus .ORF: "MMOR" -> standard TIFF "MM\x00\x2A"
 * - Panasonic Lumix .RW2: "II\x55\x00" -> standard TIFF "II\x2A\x00"
 */
function normalizeRawTiffHeader(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 16) return null;

  // Little-Endian Olympus .ORF ("IIRO" / "IIRS") or Lumix .RW2 ("IIU\0")
  if (
    bytes[0] === 0x49 &&
    bytes[1] === 0x49 &&
    ((bytes[2] === 0x52 && (bytes[3] === 0x4f || bytes[3] === 0x53)) ||
      (bytes[2] === 0x55 && bytes[3] === 0x00))
  ) {
    const copy = new Uint8Array(bytes);
    copy[2] = 0x2a;
    copy[3] = 0x00;
    return copy;
  }

  // Big-Endian Olympus .ORF ("MMOR")
  if (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x4f && bytes[3] === 0x52) {
    const copy = new Uint8Array(bytes);
    copy[2] = 0x00;
    copy[3] = 0x2a;
    return copy;
  }

  return null;
}

/**
 * Finds the first embedded JPEG (0xFF 0xD8 0xFF 0xE1 / 0xE0) inside an ORF / RW2 / DNG buffer
 * to extract any JPEG-level EXIF, XMP, or COM metadata stored in the preview!
 */
function findEmbeddedJpegSlice(bytes: Uint8Array): Uint8Array | null {
  // Exact Fujifilm .RAF path first
  const rafJpeg = extractRafEmbeddedJpegBytes(bytes);
  if (rafJpeg) return rafJpeg;

  // Don't re-scan if buffer already starts with JPEG SOI
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return null;

  const limit = Math.min(bytes.length - 4, 1572864);
  for (let i = 16; i < limit; i++) {
    if (
      bytes[i] === 0xff &&
      bytes[i + 1] === 0xd8 &&
      bytes[i + 2] === 0xff &&
      (bytes[i + 3] === 0xe1 || bytes[i + 3] === 0xe0)
    ) {
      return bytes.subarray(i, Math.min(bytes.length, i + 524288));
    }
  }
  return null;
}

async function safeParseExifr(input: Uint8Array | ArrayBuffer | Blob | string): Promise<Record<string, unknown>> {
  try {
    const res = await exifr.parse(input, EXIFR_OPTIONS);
    return res && typeof res === 'object' ? (res as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function extractPhotoExif(
  source: ArrayBuffer | Uint8Array | Blob | string,
  width: number,
  height: number,
  filename: string,
  previewExifBytes?: Uint8Array,
  fileSizeBytes?: number
): Promise<PhotoExif> {
  const base: PhotoExif = {
    width,
    height,
    fileSizeBytes,
    rawFormat: detectRawFormatFromName(filename),
  };

  try {
    let rawBytes: Uint8Array | undefined;
    if (source instanceof Uint8Array) {
      rawBytes = source;
    } else if (source instanceof ArrayBuffer) {
      rawBytes = new Uint8Array(source);
    } else if (source instanceof Blob) {
      rawBytes = new Uint8Array(await source.arrayBuffer());
    }

    let safeParsed: Record<string, unknown> = {};
    let scanBytes = rawBytes;
    let tiffBytesForMakerNote: Uint8Array | undefined;
    let makerNoteOffset: number | undefined;
    let dngPrivateData: Uint8Array | undefined;
    let extraJpegBytes: Uint8Array | undefined = previewExifBytes;

    if (rawBytes && rawBytes.length >= 16) {
      // 1. Fujifilm .RAF ("FUJIFILMCCD-RAW ") -> extract embedded JPEG containing full EXIF + Fuji MakerNote!
      const rafJpeg = extractRafEmbeddedJpegBytes(rawBytes);
      if (rafJpeg) {
        safeParsed = await safeParseExifr(rafJpeg);
        scanBytes = rafJpeg;
      } else if (isTiffLikeRawHeader(rawBytes)) {
        // 2. OM-System .ORF ("IIRO"/"IIRS"/"MMOR"), Sony .ARW, Lumix .RW2 ("IIU\0"), Ricoh .DNG, or .TIF:
        //    Run our fault-tolerant native TIFF/ORF/DNG parser FIRST (never crashes on out-of-bounds IFD0 tags!),
        //    then merge with exifr + embedded preview JPEG EXIF/COM/XMP if present.
        tiffBytesForMakerNote = rawBytes;
        const nativeTiff = parseRawTiffExif(rawBytes);
        makerNoteOffset = nativeTiff?.makerNoteOffset;
        dngPrivateData = nativeTiff?.dngPrivateData;

        const normalizedTiff = normalizeRawTiffHeader(rawBytes);
        const exifrTiff = await safeParseExifr(normalizedTiff ?? rawBytes);

        const embJpeg = previewExifBytes ?? findEmbeddedJpegSlice(rawBytes);
        const jpegParsed = embJpeg ? await safeParseExifr(embJpeg) : {};
        if (embJpeg) extraJpegBytes = embJpeg;

        // Merge: preview JPEG base -> exifr TIFF -> fault-tolerant native TIFF (preserving MakerNote!)
        safeParsed = {
          ...jpegParsed,
          ...exifrTiff,
          ...(nativeTiff?.parsed ?? {}),
        };
        if (nativeTiff?.makerNote) {
          safeParsed.MakerNote = nativeTiff.makerNote;
        } else if (!safeParsed.MakerNote && jpegParsed.MakerNote) {
          safeParsed.MakerNote = jpegParsed.MakerNote;
        }
        scanBytes = rawBytes;
      } else {
        // 3. Standard JPEG / PNG / WebP
        safeParsed = await safeParseExifr(rawBytes);
        if (Object.keys(safeParsed).length === 0) {
          const embJpeg = previewExifBytes ?? findEmbeddedJpegSlice(rawBytes);
          if (embJpeg) {
            safeParsed = await safeParseExifr(embJpeg);
            scanBytes = embJpeg;
          }
        }
      }
    } else {
      safeParsed = await safeParseExifr(source);
    }

    const filmDetected = detectFilmSimulationFromExif(safeParsed, scanBytes, {
      tiffBytes: tiffBytesForMakerNote,
      makerNoteOffset,
      dngPrivateData,
      extraJpegBytes,
    });

    const make = typeof safeParsed.Make === 'string' ? safeParsed.Make.trim() : undefined;
    const modelRaw =
      typeof safeParsed.Model === 'string'
        ? safeParsed.Model.trim()
        : typeof safeParsed.UniqueCameraModel === 'string'
          ? safeParsed.UniqueCameraModel.trim()
          : undefined;
    const model = modelRaw || undefined;
    const rawLensModel =
      typeof safeParsed.LensModel === 'string'
        ? safeParsed.LensModel.trim()
        : typeof safeParsed.Lens === 'string'
          ? safeParsed.Lens.trim()
          : filmDetected.makerNoteLensModel;

    const matchedBody = matchCameraBody(make, model);
    const matchedLens =
      matchLensProfile(rawLensModel, matchedBody?.mount) ??
      getLensById(matchedBody?.fixedLensId);

    const focalLength = typeof safeParsed.FocalLength === 'number' ? Math.round(safeParsed.FocalLength * 10) / 10 : undefined;
    const crop = matchedBody?.cropFactor ?? 1;
    const focalLength35mm =
      typeof safeParsed.FocalLengthIn35mmFormat === 'number'
        ? Math.round(safeParsed.FocalLengthIn35mmFormat)
        : focalLength
          ? Math.round(focalLength * crop)
          : undefined;

    const exposureTime = typeof safeParsed.ExposureTime === 'number' ? safeParsed.ExposureTime : undefined;
    const fNumber = typeof safeParsed.FNumber === 'number' ? Math.round(safeParsed.FNumber * 10) / 10 : undefined;
    const iso = typeof safeParsed.ISO === 'number' ? Math.round(safeParsed.ISO) : undefined;
    const dateVal = safeParsed.DateTimeOriginal ?? safeParsed.CreateDate ?? safeParsed.ModifyDate;
    const dateTimeOriginal =
      dateVal instanceof Date
        ? dateVal.toISOString()
        : typeof dateVal === 'string'
          ? dateVal
          : undefined;

    // Resolve true full-resolution dimensions for RAW files (e.g. OM-3 50MP 8160x6120 / 80MP 10368x7776 / 20MP 5184x3888)
    // instead of reporting the smaller embedded 3200x2400 preview JPEG dimensions!
    const isRawContainer = base.rawFormat === 'ORF' || base.rawFormat === 'RAF' || base.rawFormat === 'RW2' || base.rawFormat === 'DNG';
    let resolvedW = width;
    let resolvedH = height;

    if (isRawContainer) {
      const exifW = typeof safeParsed.ExifImageWidth === 'number' ? Math.round(safeParsed.ExifImageWidth) : 0;
      const exifH = typeof safeParsed.ExifImageHeight === 'number' ? Math.round(safeParsed.ExifImageHeight) : 0;
      const tiffW = typeof safeParsed.ImageWidth === 'number' ? Math.round(safeParsed.ImageWidth) : 0;
      const tiffH = typeof safeParsed.ImageHeight === 'number' ? Math.round(safeParsed.ImageHeight) : 0;
      const mnW = filmDetected.makerNoteRawWidth ?? 0;
      const mnH = filmDetected.makerNoteRawHeight ?? 0;

      // Priority: Olympus active AspectFrame/CropWidth -> TIFF IFD0/SubIFD ImageWidth -> EXIF ImageWidth (largest valid)
      let candW = 0;
      let candH = 0;
      if (mnW >= 1000 && mnH >= 1000) {
        candW = mnW;
        candH = mnH;
      }
      if (tiffW >= 1000 && tiffH >= 1000 && tiffW * tiffH > candW * candH) {
        // Prefer Olympus active crop (e.g. 8160x6120) over raw border-padded sensor (8224x6144) when within 4%
        const ratio = candW * candH > 0 ? (tiffW * tiffH) / (candW * candH) : 99;
        if (ratio > 1.05) {
          candW = tiffW;
          candH = tiffH;
        }
      }
      if (exifW >= 1000 && exifH >= 1000 && exifW * exifH > candW * candH * 1.05) {
        candW = exifW;
        candH = exifH;
      }

      if (candW * candH > width * height) {
        const orientRaw = safeParsed.Orientation;
        const isRotated90 =
          orientRaw === 5 ||
          orientRaw === 6 ||
          orientRaw === 7 ||
          orientRaw === 8 ||
          (typeof orientRaw === 'string' && /90|270/.test(orientRaw));
        if (isRotated90 && candW > candH) {
          resolvedW = candH;
          resolvedH = candW;
        } else {
          resolvedW = candW;
          resolvedH = candH;
        }
      }
    }

    const previewWidth = resolvedW * resolvedH > width * height * 1.15 ? width : undefined;
    const previewHeight = previewWidth ? height : undefined;

    // Detect OM-System / Lumix / GFX High-Res Multi-Shot modes (50MP Handheld / 80MP Tripod / 400MP Pixel Shift)
    const megapixels = (resolvedW * resolvedH) / 1_000_000;
    let highResMode: string | undefined;
    if (matchedBody?.mount === 'MFT' || base.rawFormat === 'ORF') {
      if (megapixels >= 72) {
        highResMode = '80MP Tripod High-Res';
      } else if (megapixels >= 42) {
        highResMode = '50MP Handheld High-Res';
      } else if (filmDetected.stackedImageMode) {
        highResMode = filmDetected.stackedImageMode;
      }
    } else if (matchedBody?.mount === 'GFX' && megapixels >= 350) {
      highResMode = '400MP Pixel Shift High-Res';
    } else if (filmDetected.stackedImageMode) {
      highResMode = filmDetected.stackedImageMode;
    }

    return {
      ...base,
      width: resolvedW,
      height: resolvedH,
      previewWidth,
      previewHeight,
      fileSizeBytes,
      highResMode,
      make,
      model,
      lensModel: rawLensModel ?? matchedLens?.name,
      focalLength,
      focalLength35mm,
      fNumber,
      exposureTime,
      shutterDisplay: formatShutterSpeed(exposureTime),
      iso,
      exposureBias: typeof safeParsed.ExposureCompensation === 'number' ? safeParsed.ExposureCompensation : undefined,
      dateTimeOriginal,
      whiteBalance: typeof safeParsed.WhiteBalance === 'string' ? safeParsed.WhiteBalance : undefined,
      meteringMode: typeof safeParsed.MeteringMode === 'string' ? safeParsed.MeteringMode : undefined,
      filmSimulation: filmDetected.filmSimulation,
      filmSimulationSource: filmDetected.filmSimulationSource,
      otherComment: filmDetected.otherComment,
      rawExifTags: filmDetected.allExifTags,
      matchedBodyId: matchedBody?.id,
      matchedLensId: matchedLens?.id ?? matchedBody?.fixedLensId,
    };
  } catch {
    return base;
  }
}
