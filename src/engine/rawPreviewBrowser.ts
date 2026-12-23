/**
 * Spec-compliant Embedded JPEG Preview Extractor for Camera RAW files:
 * - Fujifilm .RAF (exact header offsets 0x54 / 0x58)
 * - OM-System / Olympus .ORF (exact MakerNote 0x2020 -> 0x0101 PreviewImageStart + structural JPEG stream scan)
 * - Panasonic Lumix .RW2 & Adobe .DNG (structural JPEG stream scan)
 * Preserves EXIF Orientation from RAW TIFF IFD0 when the embedded preview JPEG omits it.
 */

function u16(b: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 2 > b.length) return 0;
  return le ? b[off] | (b[off + 1] << 8) : (b[off] << 8) | b[off + 1];
}

function u32(b: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 4 > b.length) return 0;
  if (le) {
    return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
  }
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

function readAscii(b: Uint8Array, start: number, len: number): string {
  const end = Math.min(b.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = b[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out;
}

function isValidFirstJpegMarker(m: number): boolean {
  return (
    (m >= 0xe0 && m <= 0xef) ||
    m === 0xdb ||
    m === 0xc4 ||
    (m >= 0xc0 && m <= 0xc2) ||
    m === 0xdd ||
    m === 0xfe
  );
}

interface ParsedJpegInfo {
  start: number;
  end: number;
  length: number;
  width: number;
  height: number;
}

export function parseJpegStreamAt(
  bytes: Uint8Array,
  start: number,
  maxEnd = bytes.length
): ParsedJpegInfo | null {
  const limit = Math.min(bytes.length, maxEnd);
  if (start < 0 || start + 16 > limit) return null;
  if (bytes[start] !== 0xff || bytes[start + 1] !== 0xd8 || bytes[start + 2] !== 0xff) return null;
  if (!isValidFirstJpegMarker(bytes[start + 3])) return null;

  let pos = start + 2;
  let width = 0;
  let height = 0;
  let seenSof = false;
  let seenSos = false;

  while (pos + 1 < limit) {
    if (bytes[pos] !== 0xff) return null;
    while (pos < limit && bytes[pos] === 0xff) pos++;
    if (pos >= limit) return null;
    const marker = bytes[pos++];

    if (marker === 0xd9) {
      if (!seenSof || !seenSos || width < 64 || height < 64) return null;
      return { start, end: pos, length: pos - start, width, height };
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0x00 || marker === 0xd8) return null;

    if (pos + 2 > limit) return null;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > limit) return null;

    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 9) {
      height = (bytes[pos + 3] << 8) | bytes[pos + 4];
      width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      seenSof = true;
    }

    pos += segLen;

    if (marker === 0xda) {
      seenSos = true;
      while (pos < limit - 1) {
        if (bytes[pos] !== 0xff) {
          pos++;
          continue;
        }
        const next = bytes[pos + 1];
        if (next === 0x00) {
          pos += 2;
          continue;
        }
        if (next === 0xff) {
          pos++;
          continue;
        }
        if (next >= 0xd0 && next <= 0xd7) {
          pos += 2;
          continue;
        }
        break;
      }
    }
  }

  return null;
}

function jpegHasExifOrientation(bytes: Uint8Array, start: number, end: number): boolean {
  let pos = start + 2;
  const limit = Math.min(end, start + 65536);
  while (pos + 4 < limit) {
    if (bytes[pos] !== 0xff) break;
    while (pos < limit && bytes[pos] === 0xff) pos++;
    if (pos >= limit) break;
    const marker = bytes[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > limit) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2 || pos + segLen > limit) break;

    if (marker === 0xe1 && segLen >= 22) {
      const pStart = pos + 2;
      if (readAscii(bytes, pStart, 6) === 'Exif') {
        const tiffStart = pStart + 6;
        const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
        const be = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d;
        if (le || be) {
          const ifd0Abs = tiffStart + u32(bytes, tiffStart + 4, le);
          if (ifd0Abs + 2 <= pos + segLen) {
            const cnt = u16(bytes, ifd0Abs, le);
            for (let i = 0; i < Math.min(cnt, 128); i++) {
              const eOff = ifd0Abs + 2 + i * 12;
              if (eOff + 12 > pos + segLen) break;
              if (u16(bytes, eOff, le) === 0x0112) return true;
            }
          }
        }
      }
    }
    pos += segLen;
  }
  return false;
}

function injectExifOrientationBytes(jpegBytes: Uint8Array, orientation: number): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return jpegBytes;
  if (orientation < 2 || orientation > 8) return jpegBytes;

  const app1 = new Uint8Array(36);
  const dv = new DataView(app1.buffer);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  dv.setUint16(2, 34, false);
  app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4); // "Exif\0\0"
  app1[10] = 0x49;
  app1[11] = 0x49; // "II"
  dv.setUint16(12, 0x002a, true);
  dv.setUint32(14, 8, true);
  dv.setUint16(18, 1, true); // 1 entry
  dv.setUint16(20, 0x0112, true); // Orientation
  dv.setUint16(22, 3, true); // SHORT
  dv.setUint32(24, 1, true); // count 1
  dv.setUint16(28, orientation, true);
  dv.setUint16(30, 0, true);
  dv.setUint32(32, 0, true);

  const merged = new Uint8Array(jpegBytes.length + app1.length);
  merged.set(jpegBytes.subarray(0, 2), 0);
  merged.set(app1, 2);
  merged.set(jpegBytes.subarray(2), 2 + app1.length);
  return merged;
}

function inspectTiffRawStructureBrowser(bytes: Uint8Array): {
  orientation: number;
  previewCandidates: Array<{ offset: number; length: number }>;
} {
  if (bytes.length < 16) return { orientation: 1, previewCandidates: [] };

  let le = true;
  let valid = false;
  if (bytes[0] === 0x49 && bytes[1] === 0x49) {
    le = true;
    if (
      (bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[2] === 0x52 && (bytes[3] === 0x4f || bytes[3] === 0x53)) ||
      (bytes[2] === 0x55 && bytes[3] === 0x00)
    ) {
      valid = true;
    }
  } else if (bytes[0] === 0x4d && bytes[1] === 0x4d) {
    le = false;
    if ((bytes[2] === 0x00 && bytes[3] === 0x2a) || (bytes[2] === 0x4f && bytes[3] === 0x52)) {
      valid = true;
    }
  }
  if (!valid) return { orientation: 1, previewCandidates: [] };

  const readIfd = (ifdOff: number, isLe: boolean) => {
    const map = new Map<number, { count: number; valOff: number; val16: number }>();
    if (ifdOff < 0 || ifdOff + 2 > bytes.length) return { map, nextIfd: 0 };
    const count = u16(bytes, ifdOff, isLe);
    if (count === 0 || count > 512) return { map, nextIfd: 0 };
    for (let i = 0; i < count; i++) {
      const eOff = ifdOff + 2 + i * 12;
      if (eOff + 12 > bytes.length) break;
      const tag = u16(bytes, eOff, isLe);
      map.set(tag, {
        count: u32(bytes, eOff + 4, isLe),
        valOff: u32(bytes, eOff + 8, isLe),
        val16: u16(bytes, eOff + 8, isLe),
      });
    }
    const nextPos = ifdOff + 2 + count * 12;
    const nextIfd = nextPos + 4 <= bytes.length ? u32(bytes, nextPos, isLe) : 0;
    return { map, nextIfd };
  };

  let orientation = 1;
  const previewCandidates: Array<{ offset: number; length: number }> = [];
  const seenOffsets = new Set<number>();

  const addPreviewCandidate = (offset: number, length: number) => {
    if (!offset || offset < 16 || offset + 16 >= bytes.length) return;
    if (bytes[offset] !== 0xff || bytes[offset + 1] !== 0xd8) return;
    if (seenOffsets.has(offset)) return;
    seenOffsets.add(offset);
    previewCandidates.push({
      offset,
      length: length && offset + length <= bytes.length ? length : 0,
    });
  };

  const inspectDngPreviewIfd = (ifdMap: Map<number, { count: number; valOff: number; val16: number }>) => {
    const photoInterp = ifdMap.get(0x0106)?.val16 ?? 0;
    if (photoInterp === 32803 || photoInterp === 34892) return;

    const jpgOff = ifdMap.get(0x0201)?.valOff ?? 0;
    const jpgLen = ifdMap.get(0x0202)?.valOff ?? 0;
    if (jpgOff >= 16) addPreviewCandidate(jpgOff, jpgLen);

    const comp = ifdMap.get(0x0103)?.val16 ?? 0;
    const stripOffEntry = ifdMap.get(0x0111);
    const stripLenEntry = ifdMap.get(0x0117);
    if (stripOffEntry && stripOffEntry.count === 1 && (comp === 6 || comp === 7 || bytes[stripOffEntry.valOff] === 0xff)) {
      addPreviewCandidate(stripOffEntry.valOff, stripLenEntry?.valOff ?? 0);
    }
  };

  let curIfdOff = u32(bytes, 4, le);
  let ifd0 = new Map<number, { count: number; valOff: number; val16: number }>();
  const visitedIfds = new Set<number>();
  for (let hop = 0; hop < 8 && curIfdOff >= 8 && curIfdOff < bytes.length && !visitedIfds.has(curIfdOff); hop++) {
    visitedIfds.add(curIfdOff);
    const { map, nextIfd } = readIfd(curIfdOff, le);
    if (hop === 0) ifd0 = map;
    inspectDngPreviewIfd(map);

    const subEntry = map.get(0x014a);
    if (subEntry && subEntry.count > 0 && subEntry.count <= 16) {
      const subOffsets: number[] = [];
      if (subEntry.count === 1) {
        subOffsets.push(subEntry.valOff);
      } else if (subEntry.valOff >= 8 && subEntry.valOff + subEntry.count * 4 <= bytes.length) {
        for (let s = 0; s < subEntry.count; s++) {
          subOffsets.push(u32(bytes, subEntry.valOff + s * 4, le));
        }
      }
      for (const sOff of subOffsets) {
        if (sOff >= 8 && sOff < bytes.length && !visitedIfds.has(sOff)) {
          visitedIfds.add(sOff);
          const { map: subMap } = readIfd(sOff, le);
          inspectDngPreviewIfd(subMap);
        }
      }
    }

    curIfdOff = nextIfd;
  }

  const orientEntry = ifd0.get(0x0112);
  if (orientEntry && orientEntry.val16 >= 1 && orientEntry.val16 <= 8) {
    orientation = orientEntry.val16;
  }

  const exifEntry = ifd0.get(0x8769);
  if (exifEntry && exifEntry.valOff >= 8 && exifEntry.valOff < bytes.length) {
    const { map: exifIfd } = readIfd(exifEntry.valOff, le);
    const mnEntry = exifIfd.get(0x927c);
    if (mnEntry && mnEntry.valOff >= 8 && mnEntry.valOff + 20 < bytes.length) {
      const mnOff = mnEntry.valOff;
      const hdr = readAscii(bytes, mnOff, 14);
      if (hdr.startsWith('OLYMPUS') || hdr.startsWith('OM SYSTEM')) {
        let mnLe = le;
        let mnIfdOff = mnOff + 8;
        for (let k = 8; k <= 18; k++) {
          if (mnOff + k + 4 <= bytes.length) {
            if (bytes[mnOff + k] === 0x49 && bytes[mnOff + k + 1] === 0x49) {
              mnLe = true;
              mnIfdOff = mnOff + k + 4;
              break;
            }
            if (bytes[mnOff + k] === 0x4d && bytes[mnOff + k + 1] === 0x4d) {
              mnLe = false;
              mnIfdOff = mnOff + k + 4;
              break;
            }
          }
        }
        const { map: mnRoot } = readIfd(mnIfdOff, mnLe);

        const pushPreview = (startVal: number, lenVal: number) => {
          if (!startVal || startVal < 16) return;
          for (const absOff of [startVal, mnOff + startVal]) {
            addPreviewCandidate(absOff, lenVal);
          }
        };

        const rootStart = mnRoot.get(0x0088);
        const rootLen = mnRoot.get(0x0089);
        if (rootStart) pushPreview(rootStart.valOff, rootLen ? rootLen.valOff : 0);

        const csEntry = mnRoot.get(0x2020);
        if (csEntry && csEntry.valOff > 0) {
          for (const csOff of [mnOff + csEntry.valOff, csEntry.valOff]) {
            if (csOff > 8 && csOff + 2 < bytes.length) {
              const { map: csIfd } = readIfd(csOff, mnLe);
              const pStart = csIfd.get(0x0101);
              const pLen = csIfd.get(0x0102);
              if (pStart && pStart.valOff > 0) {
                pushPreview(pStart.valOff, pLen ? pLen.valOff : 0);
              }
            }
          }
        }
      }
    }
  }

  return { orientation, previewCandidates };
}

/**
 * Exact Fujifilm .RAF embedded JPEG preview extractor using the RAF header offsets
 * (Offset 0x54 = uint32BE jpegOffset, Offset 0x58 = uint32BE jpegLength).
 */
export function extractRafEmbeddedJpegBytes(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 104) return null;
  const sig = String.fromCharCode(...bytes.subarray(0, 15));
  if (sig !== 'FUJIFILMCCD-RAW') return null;

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jpegOffset = dv.getUint32(84, false);
  const jpegLength = dv.getUint32(88, false);
  if (
    jpegOffset >= 96 &&
    jpegOffset + 4096 <= bytes.length &&
    bytes[jpegOffset] === 0xff &&
    bytes[jpegOffset + 1] === 0xd8
  ) {
    const end =
      jpegLength > 4096 && jpegOffset + jpegLength <= bytes.length
        ? jpegOffset + jpegLength
        : Math.min(bytes.length, jpegOffset + 8 * 1024 * 1024);
    return bytes.subarray(jpegOffset, end);
  }
  return null;
}

/**
 * Extracts the largest full-resolution embedded JPEG preview from Fujifilm (.RAF),
 * OM-System (.ORF), Lumix (.RW2), or (.DNG) RAW files directly in memory.
 */
export function extractEmbeddedJpegFromRaw(buffer: ArrayBuffer): Blob | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 32) return null;

  // 1. Fast exact path for Fujifilm .RAF
  const rafBytes = extractRafEmbeddedJpegBytes(bytes);
  if (rafBytes) {
    return new Blob([new Uint8Array(rafBytes)], { type: 'image/jpeg' });
  }

  const tiffInfo = inspectTiffRawStructureBrowser(bytes);
  let best: ParsedJpegInfo | null = null;

  const pickBetter = (
    cur: ParsedJpegInfo | null,
    parsed: ParsedJpegInfo | null
  ): ParsedJpegInfo | null => {
    if (!parsed) return cur;
    const area = parsed.width * parsed.height;
    const curArea = cur ? cur.width * cur.height : 0;
    if (!cur || area > curArea || (area === curArea && parsed.length > cur.length)) {
      return parsed;
    }
    return cur;
  };

  // 2. Fast exact path for OM-System .ORF MakerNote PreviewImageStart pointers
  for (const cand of tiffInfo.previewCandidates) {
    const parsed = parseJpegStreamAt(
      bytes,
      cand.offset,
      cand.length > 4096 ? Math.min(bytes.length, cand.offset + cand.length + 64) : bytes.length
    );
    if (parsed) {
      best = pickBetter(best, parsed);
    } else if (
      cand.length > 12000 &&
      cand.offset + cand.length <= bytes.length &&
      bytes[cand.offset] === 0xff &&
      bytes[cand.offset + 1] === 0xd8
    ) {
      best = pickBetter(best, {
        start: cand.offset,
        end: cand.offset + cand.length,
        length: cand.length,
        width: 1600,
        height: 1200,
      });
    }
  }

  // 3. Universal structural JPEG stream scan across entire RAW buffer
  if (!best || Math.max(best.width, best.height) < 1200) {
    for (let i = 0; i < bytes.length - 16; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        const parsed = parseJpegStreamAt(bytes, i);
        if (parsed) {
          best = pickBetter(best, parsed);
          i = parsed.end - 1;
        }
      }
    }
  }

  if (!best || best.length < 4096) return null;

  let slice: Uint8Array = bytes.subarray(best.start, best.end);
  if (tiffInfo.orientation >= 2 && tiffInfo.orientation <= 8) {
    const alreadyHasOrient = jpegHasExifOrientation(bytes, best.start, best.end);
    const needsRotation =
      !alreadyHasOrient &&
      (tiffInfo.orientation === 3 ||
        tiffInfo.orientation === 2 ||
        tiffInfo.orientation === 4 ||
        best.width >= best.height);
    if (needsRotation) {
      slice = injectExifOrientationBytes(slice, tiffInfo.orientation);
    }
  }

  return new Blob([new Uint8Array(slice)], { type: 'image/jpeg' });
}
