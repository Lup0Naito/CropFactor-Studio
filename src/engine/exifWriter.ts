import { getCameraBodyById } from '../data/cameras';
import { getLensById } from '../data/lenses';
import { BorderSettings, EditSettings, PhotoExif } from '../types';
import { APP_VERSION_LABEL } from '../version';

export interface EmbedExifOptions {
  format: 'jpeg' | 'png' | 'webp';
  exif: PhotoExif;
  edits?: EditSettings;
  border?: BorderSettings;
  width: number;
  height: number;
}

interface TiffTagInput {
  tag: number;
  type: number; // 1=BYTE, 2=ASCII, 3=SHORT, 4=LONG, 5=RATIONAL, 7=UNDEFINED, 10=SRATIONAL
  count: number;
  data: Uint8Array;
}

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sanitizeAscii(text: string): string {
  return text
    .replace(/[äàáâãå]/g, 'a')
    .replace(/[ÄÀÁÂÃÅ]/g, 'A')
    .replace(/[ëèéê]/g, 'e')
    .replace(/[ËÈÉÊ]/g, 'E')
    .replace(/[ïìíî]/g, 'i')
    .replace(/[ÏÌÍÎ]/g, 'I')
    .replace(/[öòóôõø]/g, 'o')
    .replace(/[ÖÒÓÔÕØ]/g, 'O')
    .replace(/[üùúû]/g, 'u')
    .replace(/[ÜÙÚÛ]/g, 'U')
    .replace(/[·•–—]/g, '-')
    .replace(/×/g, 'x')
    .replace(/©/g, '(c)')
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
}

function makeAsciiTag(tag: number, value: string): TiffTagInput | null {
  const clean = sanitizeAscii(value);
  if (!clean) return null;
  const data = new Uint8Array(clean.length + 1);
  for (let i = 0; i < clean.length; i++) data[i] = clean.charCodeAt(i);
  data[clean.length] = 0;
  return { tag, type: 2, count: data.length, data };
}

function makeShortTag(tag: number, value: number): TiffTagInput {
  const data = new Uint8Array(2);
  new DataView(data.buffer).setUint16(0, Math.max(0, Math.min(65535, Math.round(value))), true);
  return { tag, type: 3, count: 1, data };
}

function makeLongTag(tag: number, value: number): TiffTagInput {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, value >>> 0, true);
  return { tag, type: 4, count: 1, data };
}

function makeRationalTag(tag: number, num: number, den: number): TiffTagInput {
  const data = new Uint8Array(8);
  const dv = new DataView(data.buffer);
  dv.setUint32(0, num >>> 0, true);
  dv.setUint32(4, Math.max(1, den) >>> 0, true);
  return { tag, type: 5, count: 1, data };
}

function makeSRationalTag(tag: number, num: number, den: number): TiffTagInput {
  const data = new Uint8Array(8);
  const dv = new DataView(data.buffer);
  dv.setInt32(0, Math.round(num), true);
  dv.setInt32(4, Math.max(1, Math.round(den)), true);
  return { tag, type: 10, count: 1, data };
}

function makeUndefinedTag(tag: number, bytes: Uint8Array): TiffTagInput {
  return { tag, type: 7, count: bytes.length, data: bytes };
}

function formatExifDateTime(dateStr?: string): string | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  const m = trimmed.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2}))?/);
  if (m) {
    return `${m[1]}:${m[2]}:${m[3]} ${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function encodeMeteringMode(mode?: string): number | null {
  if (!mode) return null;
  const m = mode.toLowerCase();
  if (m.includes('average') && !m.includes('center')) return 1;
  if (m.includes('center')) return 2;
  if (m.includes('multi-spot')) return 4;
  if (m.includes('spot')) return 3;
  if (m.includes('multi') || m.includes('matrix') || m.includes('evaluative') || m.includes('pattern')) return 5;
  if (m.includes('partial')) return 6;
  return null;
}

function encodeIfdBlock(
  entries: TiffTagInput[],
  startOffset: number
): { bytes: Uint8Array; entryOffsetByTag: Map<number, number> } {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const dirSize = 2 + sorted.length * 12 + 4;
  let dataSize = 0;
  for (const e of sorted) {
    if (e.data.length > 4) {
      dataSize += e.data.length + (e.data.length % 2);
    }
  }

  const out = new Uint8Array(dirSize + dataSize);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, sorted.length, true);

  let dataCursor = dirSize;
  const entryOffsetByTag = new Map<number, number>();

  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    const recOff = 2 + i * 12;
    entryOffsetByTag.set(e.tag, startOffset + recOff);
    dv.setUint16(recOff, e.tag, true);
    dv.setUint16(recOff + 2, e.type, true);
    dv.setUint32(recOff + 4, e.count >>> 0, true);

    if (e.data.length <= 4) {
      out.set(e.data, recOff + 8);
    } else {
      dv.setUint32(recOff + 8, (startOffset + dataCursor) >>> 0, true);
      out.set(e.data, dataCursor);
      dataCursor += e.data.length + (e.data.length % 2);
    }
  }

  // Next IFD offset = 0
  dv.setUint32(2 + sorted.length * 12, 0, true);
  return { bytes: out, entryOffsetByTag };
}

/**
 * Builds a complete, Little-Endian TIFF 6.0 / EXIF 2.32 metadata block (`II*\0...`)
 * preserving camera, lens, exposure, date, credits, and film simulation info.
 */
export function buildExifTiffBytes(options: Omit<EmbedExifOptions, 'format'>): Uint8Array {
  const { exif, edits, border, width, height } = options;
  const body = getCameraBodyById(edits?.overrideBodyId ?? exif.matchedBodyId);
  const lens = getLensById(edits?.overrideLensId ?? exif.matchedLensId);

  const resolvedMake = exif.make || body?.brand;
  const resolvedModel = exif.model || body?.model;
  const resolvedLensModel = exif.lensModel || lens?.name;
  const resolvedLensMake = lens?.brand;
  const exifDate = formatExifDateTime(exif.dateTimeOriginal);
  const credit = sanitizeAscii(border?.photographerName || border?.instagramHandle || '');

  const overrideFilm = (border?.overrideFilmSimText ?? '').trim();
  const commentParts: string[] = [];
  if (overrideFilm) {
    commentParts.push(`Film Simulation: ${overrideFilm}`);
  } else if (exif.otherComment) {
    commentParts.push(exif.otherComment);
  } else if (exif.filmSimulation) {
    commentParts.push(`Film Simulation: ${exif.filmSimulation}`);
  }
  const descriptionText = commentParts[0];

  // 1. Collect ExifIFD entries
  const exifEntries: TiffTagInput[] = [];
  const exVer = new Uint8Array([0x30, 0x32, 0x33, 0x32]); // "0232"
  exifEntries.push(makeUndefinedTag(0x9000, exVer));
  exifEntries.push(makeShortTag(0xa001, 1)); // sRGB

  if (width > 0) exifEntries.push(makeLongTag(0xa002, width));
  if (height > 0) exifEntries.push(makeLongTag(0xa003, height));

  if (exif.exposureTime && Number.isFinite(exif.exposureTime) && exif.exposureTime > 0) {
    if (exif.exposureTime < 0.5) {
      const denom = Math.max(1, Math.round(1 / exif.exposureTime));
      exifEntries.push(makeRationalTag(0x829a, 1, denom));
    } else {
      exifEntries.push(makeRationalTag(0x829a, Math.round(exif.exposureTime * 100), 100));
    }
  }

  if (exif.fNumber && Number.isFinite(exif.fNumber) && exif.fNumber > 0) {
    exifEntries.push(makeRationalTag(0x829d, Math.round(exif.fNumber * 100), 100));
  }

  if (exif.iso && Number.isFinite(exif.iso) && exif.iso > 0) {
    const isoRounded = Math.round(exif.iso);
    exifEntries.push(makeShortTag(0x8827, Math.min(65535, isoRounded)));
    if (isoRounded > 65535) {
      exifEntries.push(makeLongTag(0x8832, isoRounded)); // RecommendedExposureIndex
    }
  }

  if (exifDate) {
    const dto = makeAsciiTag(0x9003, exifDate);
    const dtd = makeAsciiTag(0x9004, exifDate);
    if (dto) exifEntries.push(dto);
    if (dtd) exifEntries.push(dtd);
  }

  if (typeof exif.exposureBias === 'number' && Number.isFinite(exif.exposureBias)) {
    exifEntries.push(makeSRationalTag(0x9204, Math.round(exif.exposureBias * 100), 100));
  }

  const mmCode = encodeMeteringMode(exif.meteringMode);
  if (mmCode !== null) exifEntries.push(makeShortTag(0x9207, mmCode));

  if (exif.focalLength && Number.isFinite(exif.focalLength) && exif.focalLength > 0) {
    exifEntries.push(makeRationalTag(0x920a, Math.round(exif.focalLength * 100), 100));
  }

  if (descriptionText) {
    const cleanComment = sanitizeAscii(descriptionText);
    if (cleanComment) {
      const uc = new Uint8Array(8 + cleanComment.length);
      uc.set([0x41, 0x53, 0x43, 0x49, 0x49, 0x00, 0x00, 0x00], 0); // "ASCII\0\0\0"
      for (let i = 0; i < cleanComment.length; i++) uc[8 + i] = cleanComment.charCodeAt(i);
      exifEntries.push(makeUndefinedTag(0x9286, uc));
    }
  }

  if (exif.whiteBalance) {
    const wbCode = exif.whiteBalance.toLowerCase().includes('auto') ? 0 : 1;
    exifEntries.push(makeShortTag(0xa403, wbCode));
  }

  if (exif.focalLength35mm && Number.isFinite(exif.focalLength35mm) && exif.focalLength35mm > 0) {
    exifEntries.push(makeShortTag(0xa405, Math.round(exif.focalLength35mm)));
  }

  if (resolvedLensMake) {
    const t = makeAsciiTag(0xa433, resolvedLensMake);
    if (t) exifEntries.push(t);
  }

  if (resolvedLensModel) {
    const t = makeAsciiTag(0xa434, resolvedLensModel);
    if (t) exifEntries.push(t);
  }

  // 2. Collect IFD0 entries
  const ifd0Entries: TiffTagInput[] = [
    makeShortTag(0x0112, 1), // Orientation = 1 (upright canvas output)
    makeRationalTag(0x011a, 300, 1), // XResolution
    makeRationalTag(0x011b, 300, 1), // YResolution
    makeShortTag(0x0128, 2), // ResolutionUnit = inches
    makeLongTag(0x8769, 0), // ExifIFD pointer placeholder
  ];

  if (descriptionText) {
    const t = makeAsciiTag(0x010e, descriptionText);
    if (t) ifd0Entries.push(t);
  }
  if (resolvedMake) {
    const t = makeAsciiTag(0x010f, resolvedMake);
    if (t) ifd0Entries.push(t);
  }
  if (resolvedModel) {
    const t = makeAsciiTag(0x0110, resolvedModel);
    if (t) ifd0Entries.push(t);
  }
  const swTag = makeAsciiTag(0x0131, `Cropfactor Studio ${APP_VERSION_LABEL}`);
  if (swTag) ifd0Entries.push(swTag);

  if (exifDate) {
    const dtTag = makeAsciiTag(0x0132, exifDate);
    if (dtTag) ifd0Entries.push(dtTag);
  }

  if (credit) {
    const artistTag = makeAsciiTag(0x013b, credit);
    const copyTag = makeAsciiTag(0x8298, `(c) ${credit}`);
    if (artistTag) ifd0Entries.push(artistTag);
    if (copyTag) ifd0Entries.push(copyTag);
  }

  const TIFF_HEADER_SIZE = 8;
  const ifd0 = encodeIfdBlock(ifd0Entries, TIFF_HEADER_SIZE);
  const exifIfdOffset = TIFF_HEADER_SIZE + ifd0.bytes.length;
  const exifIfd = encodeIfdBlock(exifEntries, exifIfdOffset);

  const tiff = new Uint8Array(exifIfdOffset + exifIfd.bytes.length);
  const tdv = new DataView(tiff.buffer);
  // Little-endian TIFF header "II*\0" + IFD0 offset 8
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  tdv.setUint16(2, 0x002a, true);
  tdv.setUint32(4, TIFF_HEADER_SIZE, true);

  tiff.set(ifd0.bytes, TIFF_HEADER_SIZE);
  tiff.set(exifIfd.bytes, exifIfdOffset);

  // Patch ExifIFD pointer value inside IFD0
  const exifPtrRecOff = ifd0.entryOffsetByTag.get(0x8769);
  if (exifPtrRecOff !== undefined) {
    tdv.setUint32(exifPtrRecOff + 8, exifIfdOffset >>> 0, true);
  }

  return tiff;
}

/** Inserts an `Exif\0\0` APP1 segment cleanly into a JPEG byte array right after SOI/APP0. */
export function injectExifIntoJpeg(jpegBytes: Uint8Array, tiffBytes: Uint8Array): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }

  const app1PayloadLen = 6 + tiffBytes.length;
  if (2 + app1PayloadLen > 65535) return jpegBytes;

  const app1 = new Uint8Array(4 + app1PayloadLen);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1[2] = ((2 + app1PayloadLen) >> 8) & 0xff;
  app1[3] = (2 + app1PayloadLen) & 0xff;
  app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4); // "Exif\0\0"
  app1.set(tiffBytes, 10);

  const chunks: Uint8Array[] = [jpegBytes.subarray(0, 2)];
  let pos = 2;
  let inserted = false;

  // Keep APP0 JFIF first if present, strip any existing Exif APP1, insert our APP1 before scan data
  while (pos + 4 <= jpegBytes.length && jpegBytes[pos] === 0xff) {
    const marker = jpegBytes[pos + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(jpegBytes.subarray(pos, pos + 2));
      pos += 2;
      continue;
    }
    const segLen = (jpegBytes[pos + 2] << 8) | jpegBytes[pos + 3];
    if (segLen < 2 || pos + 2 + segLen > jpegBytes.length) break;

    const isExistingExif =
      marker === 0xe1 &&
      segLen >= 8 &&
      jpegBytes[pos + 4] === 0x45 &&
      jpegBytes[pos + 5] === 0x78 &&
      jpegBytes[pos + 6] === 0x69 &&
      jpegBytes[pos + 7] === 0x66 &&
      jpegBytes[pos + 8] === 0x00 &&
      jpegBytes[pos + 9] === 0x00;

    if (!isExistingExif) {
      chunks.push(jpegBytes.subarray(pos, pos + 2 + segLen));
      if (marker === 0xe0 && !inserted) {
        chunks.push(app1);
        inserted = true;
      }
    }
    pos += 2 + segLen;
    if (!inserted && marker !== 0xe0) {
      // Insert APP1 cleanly right after SOI/APP0
      chunks.splice(chunks.length - (isExistingExif ? 0 : 1), 0, app1);
      inserted = true;
    }
  }

  if (!inserted) {
    chunks.push(app1);
  }
  chunks.push(jpegBytes.subarray(pos));

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length >>> 0, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  const crcVal = crc32(chunk.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crcVal >>> 0, false);
  return chunk;
}

/** Inserts a PNG 1.5 `eXIf` chunk right after `IHDR`, replacing any existing `eXIf` chunk. */
export function injectExifIntoPng(pngBytes: Uint8Array, tiffBytes: Uint8Array): Uint8Array {
  if (pngBytes.length < 33) return pngBytes;
  for (let i = 0; i < 8; i++) {
    if (pngBytes[i] !== PNG_SIG[i]) return pngBytes;
  }

  const exifChunk = buildPngChunk('eXIf', tiffBytes);
  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  let pos = 8;
  let inserted = false;

  while (pos + 12 <= pngBytes.length) {
    const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset + pos, 8);
    const len = dv.getUint32(0, false);
    const totalChunkLen = 12 + len;
    if (pos + totalChunkLen > pngBytes.length) break;

    const type = String.fromCharCode(
      pngBytes[pos + 4],
      pngBytes[pos + 5],
      pngBytes[pos + 6],
      pngBytes[pos + 7]
    );

    if (type !== 'eXIf') {
      parts.push(pngBytes.subarray(pos, pos + totalChunkLen));
      if (type === 'IHDR' && !inserted) {
        parts.push(exifChunk);
        inserted = true;
      }
    }
    pos += totalChunkLen;
  }

  if (pos < pngBytes.length) parts.push(pngBytes.subarray(pos));

  const outLen = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(outLen);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function buildWebpChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2;
  const chunk = new Uint8Array(8 + payload.length + pad);
  for (let i = 0; i < 4; i++) chunk[i] = fourCC.charCodeAt(i);
  new DataView(chunk.buffer).setUint32(4, payload.length >>> 0, true);
  chunk.set(payload, 8);
  return chunk;
}

/** Embeds a RIFF `EXIF` chunk into a WebP container (promoting simple VP8/VP8L to extended VP8X if needed). */
export function injectExifIntoWebp(
  webpBytes: Uint8Array,
  tiffBytes: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  if (webpBytes.length < 20) return webpBytes;
  const fourCC = (off: number) =>
    String.fromCharCode(webpBytes[off], webpBytes[off + 1], webpBytes[off + 2], webpBytes[off + 3]);
  if (fourCC(0) !== 'RIFF' || fourCC(8) !== 'WEBP') return webpBytes;

  let pos = 12;
  let hasVp8x = false;
  let hasAlpha = false;
  const keptChunks: Array<{ type: string; payload: Uint8Array }> = [];

  while (pos + 8 <= webpBytes.length) {
    const type = fourCC(pos);
    const len = new DataView(webpBytes.buffer, webpBytes.byteOffset + pos + 4, 4).getUint32(0, true);
    if (pos + 8 + len > webpBytes.length) break;
    const payload = webpBytes.subarray(pos + 8, pos + 8 + len);

    if (type === 'VP8X' && payload.length >= 10) {
      hasVp8x = true;
      const updated = new Uint8Array(payload);
      updated[0] |= 0x08; // EXIF bit
      keptChunks.push({ type, payload: updated });
    } else if (type !== 'EXIF') {
      if (type === 'VP8L' && payload.length >= 5) {
        hasAlpha = ((payload[4] >> 4) & 1) === 1;
      } else if (type === 'ALPH') {
        hasAlpha = true;
      }
      keptChunks.push({ type, payload });
    }

    pos += 8 + len + (len % 2);
  }

  const outChunks: Uint8Array[] = [];
  if (!hasVp8x && width > 0 && height > 0) {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | (hasAlpha ? 0x10 : 0x00);
    const wMinus1 = Math.max(0, width - 1);
    const hMinus1 = Math.max(0, height - 1);
    vp8x[4] = wMinus1 & 0xff;
    vp8x[5] = (wMinus1 >> 8) & 0xff;
    vp8x[6] = (wMinus1 >> 16) & 0xff;
    vp8x[7] = hMinus1 & 0xff;
    vp8x[8] = (hMinus1 >> 8) & 0xff;
    vp8x[9] = (hMinus1 >> 16) & 0xff;
    outChunks.push(buildWebpChunk('VP8X', vp8x));
  }

  for (const ch of keptChunks) {
    outChunks.push(buildWebpChunk(ch.type, ch.payload));
  }
  outChunks.push(buildWebpChunk('EXIF', tiffBytes));

  const bodyLen = 4 + outChunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(8 + bodyLen);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  new DataView(out.buffer).setUint32(4, bodyLen >>> 0, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"

  let off = 12;
  for (const ch of outChunks) {
    out.set(ch, off);
    off += ch.length;
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    bin += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(bin);
}

/**
 * Re-embeds EXIF metadata into an exported `data:image/...;base64,...` URI (JPEG, PNG, or WebP).
 */
export function embedExifInDataUrl(dataUrl: string, options: EmbedExifOptions): string {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl;
  const prefix = dataUrl.slice(0, commaIdx + 1);
  const rawB64 = dataUrl.slice(commaIdx + 1);

  try {
    const rawBytes = base64ToBytes(rawB64);
    const tiffBytes = buildExifTiffBytes(options);

    let outBytes: Uint8Array;
    if (options.format === 'jpeg') {
      outBytes = injectExifIntoJpeg(rawBytes, tiffBytes);
    } else if (options.format === 'png') {
      outBytes = injectExifIntoPng(rawBytes, tiffBytes);
    } else if (options.format === 'webp') {
      outBytes = injectExifIntoWebp(rawBytes, tiffBytes, options.width, options.height);
    } else {
      return dataUrl;
    }

    return `${prefix}${bytesToBase64(outBytes)}`;
  } catch {
    return dataUrl;
  }
}
