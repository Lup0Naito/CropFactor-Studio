const fs = require('fs');
const path = require('path');

const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.orf', '.raf', '.rw2', '.dng', '.arw']);
const SOI_PREFIX = Buffer.from([0xff, 0xd8, 0xff]);

function u16(buf, off, le) {
  if (off < 0 || off + 2 > buf.length) return 0;
  return le ? buf.readUInt16LE(off) : buf.readUInt16BE(off);
}

function u32(buf, off, le) {
  if (off < 0 || off + 4 > buf.length) return 0;
  return le ? buf.readUInt32LE(off) : buf.readUInt32BE(off);
}

function writeU32(buf, off, val, le) {
  if (off < 0 || off + 4 > buf.length) return;
  const v = val >>> 0;
  if (le) buf.writeUInt32LE(v, off);
  else buf.writeUInt32BE(v, off);
}

const TIFF_TYPE_SIZES = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  6: 1,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  13: 4,
};

/**
 * Returns `true` for Little-Endian TIFF/ORF/RW2/DNG, `false` for Big-Endian, or `null` if invalid.
 */
function parseTiffEndianness(buf) {
  if (!buf || buf.length < 16) return null;
  if (buf[0] === 0x49 && buf[1] === 0x49) {
    if (
      (buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[2] === 0x52 && (buf[3] === 0x4f || buf[3] === 0x53)) || // IIRO / IIRS (.ORF)
      (buf[2] === 0x55 && buf[3] === 0x00) // IIU\0 (.RW2)
    ) {
      return true;
    }
  } else if (buf[0] === 0x4d && buf[1] === 0x4d) {
    if ((buf[2] === 0x00 && buf[3] === 0x2a) || (buf[2] === 0x4f && buf[3] === 0x52)) {
      return false;
    }
  }
  return null;
}

function readAscii(buf, start, len) {
  const end = Math.min(buf.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = buf[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out;
}

/**
 * Exact Fujifilm .RAF header parser:
 * RAF files start with "FUJIFILMCCD-RAW " (16 bytes).
 * Offset 0x54 (84): uint32BE jpegOffset
 * Offset 0x58 (88): uint32BE jpegLength
 */
function extractFujifilmRafJpeg(buffer) {
  if (!buffer || buffer.length < 104) return null;
  const magic = buffer.subarray(0, 15).toString('ascii');
  if (magic !== 'FUJIFILMCCD-RAW') return null;

  const jpegOffset = buffer.readUInt32BE(84);
  const jpegLength = buffer.readUInt32BE(88);
  if (
    jpegOffset >= 96 &&
    jpegOffset + 4096 <= buffer.length &&
    buffer[jpegOffset] === 0xff &&
    buffer[jpegOffset + 1] === 0xd8
  ) {
    const end =
      jpegLength > 4096 && jpegOffset + jpegLength <= buffer.length
        ? jpegOffset + jpegLength
        : Math.min(buffer.length, jpegOffset + 8 * 1024 * 1024);
    return buffer.subarray(jpegOffset, end);
  }
  return null;
}

/**
 * Checks if a byte is a valid first JPEG marker right after SOI (0xFF 0xD8 0xFF <m>)
 */
function isValidFirstJpegMarker(m) {
  return (
    (m >= 0xe0 && m <= 0xef) || // APP0..APP15 (JFIF, EXIF, XMP, ICC, etc.)
    m === 0xdb || // DQT (Olympus/OM-System PreviewImage frequently starts here!)
    m === 0xc4 || // DHT
    (m >= 0xc0 && m <= 0xc2) || // SOF0..SOF2 (skip 0xC3 Lossless CFA JPEG used inside DNG raw data)
    m === 0xdd || // DRI
    m === 0xfe // COM (Comment / custom firmware)
  );
}

/**
 * Checks whether a JPEG buffer's APP1 EXIF header already contains an Orientation tag (0x0112).
 */
function jpegHasExifOrientation(buf, start, end) {
  let pos = start + 2;
  const limit = Math.min(end, start + 65536);
  while (pos + 4 < limit) {
    if (buf[pos] !== 0xff) break;
    while (pos < limit && buf[pos] === 0xff) pos++;
    if (pos >= limit) break;
    const marker = buf[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > limit) break;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > limit) break;

    if (marker === 0xe1 && segLen >= 22) {
      const pStart = pos + 2;
      if (readAscii(buf, pStart, 6) === 'Exif') {
        const tiffStart = pStart + 6;
        const le = buf[tiffStart] === 0x49 && buf[tiffStart + 1] === 0x49;
        const be = buf[tiffStart] === 0x4d && buf[tiffStart + 1] === 0x4d;
        if (le || be) {
          const ifd0Rel = u32(buf, tiffStart + 4, le);
          const ifd0Abs = tiffStart + ifd0Rel;
          if (ifd0Abs + 2 <= pos + segLen) {
            const cnt = u16(buf, ifd0Abs, le);
            for (let i = 0; i < Math.min(cnt, 128); i++) {
              const eOff = ifd0Abs + 2 + i * 12;
              if (eOff + 12 > pos + segLen) break;
              if (u16(buf, eOff, le) === 0x0112) return true;
            }
          }
        }
      }
    }
    pos += segLen;
  }
  return false;
}

/**
 * Builds a minimal, spec-compliant EXIF APP1 segment containing ONLY the Orientation tag (0x0112),
 * and injects it right after the JPEG SOI marker (0xFF 0xD8).
 */
function injectExifOrientation(jpegBuf, orientation) {
  if (!jpegBuf || jpegBuf.length < 4 || jpegBuf[0] !== 0xff || jpegBuf[1] !== 0xd8) return jpegBuf;
  if (!orientation || orientation < 2 || orientation > 8) return jpegBuf;

  // APP1 header (4 bytes) + "Exif\0\0" (6 bytes) + TIFF header (8 bytes) + IFD0 count (2 bytes) + 1 entry (12 bytes) + nextIFD (4 bytes) = 36 bytes
  const app1 = Buffer.alloc(36);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(34, 2); // segment length excluding FF E1
  app1.write('Exif\0\0', 4, 'ascii');
  // Little-endian TIFF header at offset 10
  app1.write('II', 10, 'ascii');
  app1.writeUInt16LE(0x002a, 12);
  app1.writeUInt32LE(8, 14); // IFD0 offset = 8 (at byte 18)
  app1.writeUInt16LE(1, 18); // 1 IFD entry
  app1.writeUInt16LE(0x0112, 20); // Tag: Orientation
  app1.writeUInt16LE(3, 22); // Type: SHORT
  app1.writeUInt32LE(1, 24); // Count: 1
  app1.writeUInt16LE(orientation, 28); // Value: orientation (1..8)
  app1.writeUInt16LE(0, 30);
  app1.writeUInt32LE(0, 32); // next IFD = 0

  return Buffer.concat([jpegBuf.subarray(0, 2), app1, jpegBuf.subarray(2)]);
}

/**
 * Spec-compliant structural JPEG stream parser.
 * Walks JPEG marker segments by exact length (skipping nested EXIF thumbnails cleanly!),
 * reads pixel width & height from SOF0/SOF1/SOF2, parses byte-stuffed entropy scan data
 * after SOS, and locates the exact EOI (0xFF 0xD9).
 */
function parseJpegAt(buf, start, maxEnd = buf.length) {
  const limit = Math.min(buf.length, maxEnd);
  if (start < 0 || start + 16 > limit) return null;
  if (buf[start] !== 0xff || buf[start + 1] !== 0xd8 || buf[start + 2] !== 0xff) return null;
  if (!isValidFirstJpegMarker(buf[start + 3])) return null;

  let pos = start + 2;
  let width = 0;
  let height = 0;
  let seenSof = false;
  let seenSos = false;
  let hasMetadata = false;

  while (pos + 1 < limit) {
    if (buf[pos] !== 0xff) return null;
    while (pos < limit && buf[pos] === 0xff) pos++;
    if (pos >= limit) return null;
    const marker = buf[pos++];

    if (marker === 0xd9) {
      if (!seenSof || !seenSos || width < 64 || height < 64) return null;
      return {
        start,
        end: pos,
        length: pos - start,
        width,
        height,
        hasMetadata,
      };
    }

    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // Unexpected byte-stuffing or nested SOI outside APP segment
    if (marker === 0x00 || marker === 0xd8) return null;

    if (pos + 2 > limit) return null;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > limit) return null;

    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      hasMetadata = true;
    }

    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 9) {
      height = (buf[pos + 3] << 8) | buf[pos + 4];
      width = (buf[pos + 5] << 8) | buf[pos + 6];
      seenSof = true;
    }

    pos += segLen;

    // SOS (Start of Scan): advance through entropy-coded scan until next real marker
    if (marker === 0xda) {
      seenSos = true;
      while (pos < limit - 1) {
        if (buf[pos] !== 0xff) {
          pos++;
          continue;
        }
        const next = buf[pos + 1];
        if (next === 0x00) {
          pos += 2; // byte-stuffed literal 0xFF
          continue;
        }
        if (next === 0xff) {
          pos++; // fill byte
          continue;
        }
        if (next >= 0xd0 && next <= 0xd7) {
          pos += 2; // RST0..RST7 restart marker
          continue;
        }
        // Found a real JPEG marker (EOI 0xD9, progressive DHT/SOS, etc.)
        break;
      }
    }
  }

  return null;
}

/**
 * Reads IFD0 Orientation and Olympus/OM-System MakerNote PreviewImageStart / PreviewImageLength
 * directly from .ORF / .RW2 / .DNG / .TIF containers (supports IIRO, IIRS, MMOR, IIU\0, II*\0, MM\0*).
 */
function inspectTiffRawStructure(buf) {
  const le = parseTiffEndianness(buf);
  if (le === null) return { orientation: 1, previewCandidates: [] };

  const readIfd = (baseBuf, ifdOff, isLe) => {
    const map = new Map();
    if (ifdOff < 0 || ifdOff + 2 > baseBuf.length) return { map, nextIfd: 0 };
    const count = u16(baseBuf, ifdOff, isLe);
    if (count === 0 || count > 512) return { map, nextIfd: 0 };
    for (let i = 0; i < count; i++) {
      const eOff = ifdOff + 2 + i * 12;
      if (eOff + 12 > baseBuf.length) break;
      const tag = u16(baseBuf, eOff, isLe);
      const type = u16(baseBuf, eOff + 2, isLe);
      const cnt = u32(baseBuf, eOff + 4, isLe);
      const valOff = u32(baseBuf, eOff + 8, isLe);
      const val16 = u16(baseBuf, eOff + 8, isLe);
      map.set(tag, { type, count: cnt, valOff, val16 });
    }
    const nextPos = ifdOff + 2 + count * 12;
    const nextIfd = nextPos + 4 <= baseBuf.length ? u32(baseBuf, nextPos, isLe) : 0;
    return { map, nextIfd };
  };

  let orientation = 1;
  const previewCandidates = [];
  const seenOffsets = new Set();

  const addPreviewCandidate = (offset, length) => {
    if (!offset || offset < 16 || offset + 16 >= buf.length) return;
    if (buf[offset] !== 0xff || buf[offset + 1] !== 0xd8) return;
    if (seenOffsets.has(offset)) return;
    seenOffsets.add(offset);
    previewCandidates.push({
      offset,
      length: length && offset + length <= buf.length ? length : 0,
    });
  };

  const inspectDngPreviewIfd = (ifdMap) => {
    const photoInterp = ifdMap.get(0x0106)?.val16 ?? 0;
    // Skip RAW mosaic / linear RAW image IFDs (CFA = 32803, LinearRaw = 34892)
    if (photoInterp === 32803 || photoInterp === 34892) return;

    const jpgOff = ifdMap.get(0x0201)?.valOff ?? 0; // JPEGInterchangeFormat
    const jpgLen = ifdMap.get(0x0202)?.valOff ?? 0; // JPEGInterchangeFormatLength
    if (jpgOff >= 16) addPreviewCandidate(jpgOff, jpgLen);

    const comp = ifdMap.get(0x0103)?.val16 ?? 0; // Compression: 6=OJPEG, 7=JPEG
    const stripOffEntry = ifdMap.get(0x0111); // StripOffsets
    const stripLenEntry = ifdMap.get(0x0117); // StripByteCounts
    if (stripOffEntry && stripOffEntry.count === 1 && (comp === 6 || comp === 7 || buf[stripOffEntry.valOff] === 0xff)) {
      addPreviewCandidate(stripOffEntry.valOff, stripLenEntry?.valOff ?? 0);
    }
  };

  // Walk IFD0 -> IFD1 -> IFD2 -> IFD3 chain and any DNG SubIFDs (0x014A)
  let curIfdOff = u32(buf, 4, le);
  let ifd0 = new Map();
  const visitedIfds = new Set();
  for (let hop = 0; hop < 8 && curIfdOff >= 8 && curIfdOff < buf.length && !visitedIfds.has(curIfdOff); hop++) {
    visitedIfds.add(curIfdOff);
    const { map, nextIfd } = readIfd(buf, curIfdOff, le);
    if (hop === 0) ifd0 = map;
    inspectDngPreviewIfd(map);

    const subEntry = map.get(0x014a); // SubIFDs
    if (subEntry && subEntry.count > 0 && subEntry.count <= 16) {
      const subOffsets = [];
      if (subEntry.count === 1) {
        subOffsets.push(subEntry.valOff);
      } else if (subEntry.valOff >= 8 && subEntry.valOff + subEntry.count * 4 <= buf.length) {
        for (let s = 0; s < subEntry.count; s++) {
          subOffsets.push(u32(buf, subEntry.valOff + s * 4, le));
        }
      }
      for (const sOff of subOffsets) {
        if (sOff >= 8 && sOff < buf.length && !visitedIfds.has(sOff)) {
          visitedIfds.add(sOff);
          const { map: subMap } = readIfd(buf, sOff, le);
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

  // Check EXIF IFD (0x8769) -> MakerNote (0x927C) -> Olympus/OM-System PreviewImageStart
  const exifEntry = ifd0.get(0x8769);
  if (exifEntry && exifEntry.valOff >= 8 && exifEntry.valOff < buf.length) {
    const { map: exifIfd } = readIfd(buf, exifEntry.valOff, le);
    const mnEntry = exifIfd.get(0x927c);
    if (mnEntry && mnEntry.valOff >= 8 && mnEntry.valOff + 20 < buf.length) {
      const mnOff = mnEntry.valOff;
      const hdr = readAscii(buf, mnOff, 14);
      if (hdr.startsWith('OLYMPUS') || hdr.startsWith('OM SYSTEM')) {
        let mnLe = le;
        let mnIfdOff = mnOff + 8;

        // Detect II / MM endianness inside OLYMPUS or OM SYSTEM MakerNote header
        for (let k = 8; k <= 18; k++) {
          if (mnOff + k + 4 <= buf.length) {
            if (buf[mnOff + k] === 0x49 && buf[mnOff + k + 1] === 0x49) {
              mnLe = true;
              mnIfdOff = mnOff + k + 4;
              break;
            }
            if (buf[mnOff + k] === 0x4d && buf[mnOff + k + 1] === 0x4d) {
              mnLe = false;
              mnIfdOff = mnOff + k + 4;
              break;
            }
          }
        }

        const { map: mnRoot } = readIfd(buf, mnIfdOff, mnLe);

        const pushPreview = (startVal, lenVal) => {
          if (!startVal || startVal < 16) return;
          // Try both absolute file offset (standard for ORF) and MakerNote-relative offset
          for (const absOff of [startVal, mnOff + startVal]) {
            addPreviewCandidate(absOff, lenVal);
          }
        };

        // Legacy MakerNote root 0x0088 / 0x0089
        const rootStart = mnRoot.get(0x0088);
        const rootLen = mnRoot.get(0x0089);
        if (rootStart) pushPreview(rootStart.valOff, rootLen ? rootLen.valOff : 0);

        // Modern Olympus / OM-System CameraSettings Sub-IFD (0x2020) -> 0x0101 PreviewImageStart / 0x0102 PreviewImageLength
        const csEntry = mnRoot.get(0x2020);
        if (csEntry && csEntry.valOff > 0) {
          for (const csOff of [mnOff + csEntry.valOff, csEntry.valOff]) {
            if (csOff > 8 && csOff + 2 < buf.length) {
              const { map: csIfd } = readIfd(buf, csOff, mnLe);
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
 * Extracts the largest full-resolution embedded JPEG preview from OM-System (.ORF),
 * Fujifilm (.RAF), Lumix (.RW2), and Adobe (.DNG) RAW files, preserving camera orientation.
 */
function extractEmbeddedJpeg(buffer) {
  if (!buffer || buffer.length < 32) return null;

  // 1. Fast exact path for Fujifilm .RAF
  const rafJpeg = extractFujifilmRafJpeg(buffer);
  if (rafJpeg) {
    return { jpegBuf: rafJpeg, orientation: 1, injectedOrientation: false, width: 0, height: 0 };
  }

  const tiffInfo = inspectTiffRawStructure(buffer);
  let best = null;

  const consider = (parsed) => {
    if (!parsed) return;
    const area = parsed.width * parsed.height;
    const bestArea = best ? best.width * best.height : 0;
    if (!best || area > bestArea || (area === bestArea && parsed.length > best.length)) {
      best = parsed;
    }
  };

  // 2. Fast exact path for OM-System .ORF / Olympus MakerNote PreviewImageStart pointers
  for (const cand of tiffInfo.previewCandidates) {
    const parsed = parseJpegAt(
      buffer,
      cand.offset,
      cand.length > 4096 ? Math.min(buffer.length, cand.offset + cand.length + 64) : buffer.length
    );
    if (parsed) {
      consider(parsed);
    } else if (
      cand.length > 12000 &&
      cand.offset + cand.length <= buffer.length &&
      buffer[cand.offset] === 0xff &&
      buffer[cand.offset + 1] === 0xd8
    ) {
      // Exact slice pointed to by Olympus PreviewImageStart + PreviewImageLength
      consider({
        start: cand.offset,
        end: cand.offset + cand.length,
        length: cand.length,
        width: 1600,
        height: 1200,
        hasMetadata: false,
      });
    }
  }

  // 3. Universal structural JPEG stream scan across entire RAW file (fast C++ Buffer.indexOf!)
  //    Only needed if MakerNote didn't already give us a high-res preview (>= 1200px wide)
  if (!best || Math.max(best.width, best.height) < 1200) {
    let searchPos = 0;
    while (searchPos < buffer.length - 16) {
      const idx = buffer.indexOf(SOI_PREFIX, searchPos);
      if (idx === -1) break;
      const parsed = parseJpegAt(buffer, idx);
      if (parsed) {
        consider(parsed);
        searchPos = parsed.end;
      } else {
        searchPos = idx + 3;
      }
    }
  }

  if (!best || best.length < 4096) return null;

  let jpegBuf = buffer.subarray(best.start, best.end);
  let injectedOrientation = false;

  // Preserve portrait / rotated orientation from .ORF TIFF IFD0 when the embedded preview JPEG lacks EXIF Orientation
  if (tiffInfo.orientation >= 2 && tiffInfo.orientation <= 8) {
    const alreadyHasOrient = jpegHasExifOrientation(buffer, best.start, best.end);
    const needsRotation =
      !alreadyHasOrient &&
      (tiffInfo.orientation === 3 ||
        tiffInfo.orientation === 2 ||
        tiffInfo.orientation === 4 ||
        best.width >= best.height);
    if (needsRotation) {
      jpegBuf = injectExifOrientation(jpegBuf, tiffInfo.orientation);
      injectedOrientation = true;
    }
  }

  return {
    jpegBuf,
    orientation: tiffInfo.orientation,
    injectedOrientation,
    width: best.width,
    height: best.height,
  };
}

/**
 * Extracts all JPEG APP0..APP15 + COM metadata segments up to SOS (0xFF 0xDA)
 */
function extractJpegHeaderUpToSos(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let pos = 2;
  while (pos + 4 < buf.length) {
    if (buf[pos] !== 0xff) {
      pos++;
      continue;
    }
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xda || marker === 0xd9) {
      return buf.subarray(0, Math.min(buf.length, pos + 2));
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > buf.length) break;
    const segLen = (buf[pos] << 8) | buf[pos + 1];
    if (segLen < 2 || pos + segLen > buf.length) break;
    pos += segLen;
  }
  return buf.subarray(0, Math.min(buf.length, 524288));
}

/**
 * Compacts TIFF/DNG containers whose IFD0 sits near the end of the file (e.g. Ricoh GR IV .DNG,
 * where IFD0 + XMP + IPTC sit after the RAW image strips at ~32 MB while ExifIFD/SubIFDs/DNGPrivateData
 * live in the first ~222 KB) into a valid <=2.5 MB TIFF header buffer with relocated tail pointers.
 */
function repackTailIfdTiffHeader(rawBuf) {
  if (!rawBuf || rawBuf.length <= 2097152) return null;
  const le = parseTiffEndianness(rawBuf);
  if (le === null) return null;

  const ifd0Offset = u32(rawBuf, 4, le);
  if (ifd0Offset < 1572864 || ifd0Offset >= rawBuf.length - 2) return null;

  const headLen = Math.min(ifd0Offset, 1572864);
  let tailStart = ifd0Offset;

  // Include any non-pixel tail metadata blocks referenced just before IFD0 (within last 1 MB)
  const ifd0Count = u16(rawBuf, ifd0Offset, le);
  if (ifd0Count > 0 && ifd0Count <= 512) {
    for (let i = 0; i < ifd0Count; i++) {
      const eOff = ifd0Offset + 2 + i * 12;
      if (eOff + 12 > rawBuf.length) break;
      const tag = u16(rawBuf, eOff, le);
      if (tag === 0x0111 || tag === 0x0144 || tag === 0x0201) continue;
      const type = u16(rawBuf, eOff + 2, le);
      const cnt = u32(rawBuf, eOff + 4, le);
      const byteLen = (TIFF_TYPE_SIZES[type] || 0) * cnt;
      const isPtr = tag === 0x8769 || tag === 0x8825 || tag === 0xa005 || tag === 0x014a;
      if (isPtr || !byteLen || byteLen > 4) {
        const valOff = u32(rawBuf, eOff + 8, le);
        if (valOff >= headLen && valOff < tailStart && rawBuf.length - valOff <= 1048576) {
          tailStart = valOff;
        }
      }
    }
  }

  const tailLen = Math.min(rawBuf.length - tailStart, 1048576);
  if (tailLen <= 2) return null;

  const out = Buffer.allocUnsafe(headLen + tailLen);
  rawBuf.copy(out, 0, 0, headLen);
  rawBuf.copy(out, headLen, tailStart, tailStart + tailLen);

  const delta = headLen - tailStart;
  const inTail = (off) => off >= tailStart && off < tailStart + tailLen;
  const inRangeOrRelocated = (off) => off < headLen || inTail(off);

  writeU32(out, 4, (ifd0Offset + delta) >>> 0, le);

  const visited = new Set();
  const relocateIfd = (origIfdOff) => {
    if (!origIfdOff || visited.has(origIfdOff) || !inRangeOrRelocated(origIfdOff)) return;
    visited.add(origIfdOff);

    const mappedOff = inTail(origIfdOff) ? origIfdOff + delta : origIfdOff;
    if (mappedOff < 8 || mappedOff + 2 > out.length) return;
    const count = u16(out, mappedOff, le);
    if (count === 0 || count > 512) return;

    for (let i = 0; i < count; i++) {
      const eOff = mappedOff + 2 + i * 12;
      if (eOff + 12 > out.length) break;
      const tag = u16(out, eOff, le);
      const type = u16(out, eOff + 2, le);
      const cnt = u32(out, eOff + 4, le);
      const byteLen = (TIFF_TYPE_SIZES[type] || 0) * cnt;
      const isInline = byteLen > 0 && byteLen <= 4;
      const isPtrTag = tag === 0x8769 || tag === 0x8825 || tag === 0xa005 || tag === 0x014a;
      const origValOff = u32(out, eOff + 8, le);

      if (!isInline || isPtrTag) {
        if (inTail(origValOff) && (!isInline || (isPtrTag && cnt === 1))) {
          writeU32(out, eOff + 8, (origValOff + delta) >>> 0, le);
        }
        if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) {
          relocateIfd(origValOff);
        } else if (tag === 0x014a) {
          if (cnt === 1) {
            relocateIfd(origValOff);
          } else if (cnt > 1 && cnt <= 16 && inRangeOrRelocated(origValOff)) {
            const arrOff = inTail(origValOff) ? origValOff + delta : origValOff;
            for (let s = 0; s < cnt; s++) {
              const slotOff = arrOff + s * 4;
              if (slotOff + 4 > out.length) break;
              const origSub = u32(out, slotOff, le);
              if (inTail(origSub)) {
                writeU32(out, slotOff, (origSub + delta) >>> 0, le);
              }
              relocateIfd(origSub);
            }
          }
        }
      }
    }

    const nextPos = mappedOff + 2 + count * 12;
    if (nextPos + 4 <= out.length) {
      const origNext = u32(out, nextPos, le);
      if (inTail(origNext)) {
        writeU32(out, nextPos, (origNext + delta) >>> 0, le);
      }
      if (origNext >= 8) relocateIfd(origNext);
    }
  };

  relocateIfd(ifd0Offset);
  return out;
}

/**
 * Extracts complete metadata header bytes for EXIF/XMP/IPTC/COM/MakerNote parsing:
 * - JPEG: full header up to SOS
 * - Fujifilm .RAF: extracts the embedded JPEG's complete EXIF/MakerNote header (where all RAF EXIF lives!)
 * - OM-System .ORF / Lumix .RW2 / .DNG: repacks tail-IFD0 DNGs (Ricoh GR IV) or returns the first 2MB
 */
function extractFullMetadataHeader(rawBuf, extHint = '') {
  if (!rawBuf || rawBuf.length < 16) return rawBuf;

  // 1. Standard JPEG
  if (rawBuf[0] === 0xff && rawBuf[1] === 0xd8) {
    return extractJpegHeaderUpToSos(rawBuf) || rawBuf.subarray(0, Math.min(rawBuf.length, 524288));
  }

  // 2. Fujifilm .RAF ("FUJIFILMCCD-RAW ") -> jump directly to embedded JPEG containing full EXIF + Fuji MakerNote!
  const rafJpeg = extractFujifilmRafJpeg(rawBuf);
  if (rafJpeg) {
    return extractJpegHeaderUpToSos(rafJpeg) || rafJpeg.subarray(0, Math.min(rafJpeg.length, 524288));
  }

  // 3. OM-System .ORF / Lumix .RW2 / .DNG -> repack tail-IFD0 containers (e.g. Ricoh GR IV .DNG) or slice first 2MB
  void extHint;
  const repacked = repackTailIfdTiffHeader(rawBuf);
  if (repacked) return repacked;
  return rawBuf.subarray(0, Math.min(rawBuf.length, 2097152));
}

function getDisplayBuffer(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) return null;

  const rawBuf = fs.readFileSync(filePath);
  const filename = path.basename(filePath);
  const rawFormat = ext.replace('.', '').toUpperCase();

  let displayBuf = rawBuf;
  let mime = 'image/jpeg';
  let orientation = 1;
  let injectedOrientation = false;
  let previewHeaderBuf = null;

  if (ext === '.png') mime = 'image/png';
  else if (ext === '.webp') mime = 'image/webp';
  else if (ext === '.orf' || ext === '.raf' || ext === '.rw2' || ext === '.dng' || ext === '.arw') {
    const extracted = extractEmbeddedJpeg(rawBuf);
    if (!extracted || !extracted.jpegBuf) return null;
    displayBuf = extracted.jpegBuf;
    orientation = extracted.orientation || 1;
    injectedOrientation = Boolean(extracted.injectedOrientation);
    mime = 'image/jpeg';
    // Also grab the preview JPEG's metadata header (COM/XMP/APP1) in case custom firmware wrote comments there
    const pHdr = extractJpegHeaderUpToSos(displayBuf);
    if (pHdr && pHdr.length > 64) {
      previewHeaderBuf = pHdr;
    }
  }

  return {
    rawBuf,
    displayBuf,
    mime,
    filename,
    rawFormat,
    fileSizeBytes: rawBuf.length,
    orientation,
    injectedOrientation,
    previewHeaderBuf,
  };
}

function readPhotoFileForRenderer(filePath) {
  const info = getDisplayBuffer(filePath);
  if (!info) return null;
  const exifSlice = extractFullMetadataHeader(info.rawBuf, path.extname(filePath).toLowerCase());
  return {
    filePath,
    filename: info.filename,
    rawFormat: info.rawFormat,
    dataUrl: `data:${info.mime};base64,${info.displayBuf.toString('base64')}`,
    exifBufferBase64: exifSlice.toString('base64'),
    previewExifBase64: info.previewHeaderBuf ? info.previewHeaderBuf.toString('base64') : undefined,
  };
}

function listFolderImagePaths(dirPath, maxFiles = 2000) {
  const results = [];
  function walk(cur) {
    if (results.length >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (SUPPORTED_EXTS.has(path.extname(entry.name).toLowerCase())) {
        results.push(full);
      }
    }
  }
  walk(dirPath);
  return results;
}

module.exports = {
  getDisplayBuffer,
  extractEmbeddedJpeg,
  extractFullMetadataHeader,
  repackTailIfdTiffHeader,
  extractJpegHeaderUpToSos,
  readPhotoFileForRenderer,
  listFolderImagePaths,
};
