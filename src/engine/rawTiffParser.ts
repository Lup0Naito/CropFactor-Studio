/**
 * Fault-Tolerant Native TIFF / OM-System (.ORF) / Lumix (.RW2) / Adobe (.DNG) EXIF Parser
 *
 * Why this exists alongside `exifr`:
 * `exifr` aborts the entire IFD0 parse if ANY single tag in IFD0 (such as StripOffsets,
 * SubIFDs, XMP, or proprietary Olympus/OM-System tags) has an offset beyond the metadata
 * slice or uses a non-standard TIFF type. This parser reads every valid tag safely, skips
 * out-of-bounds/unknown tags without crashing, and preserves the exact byte offset of the
 * MakerNote block inside the TIFF container so OM-System OM-1 / OM-3 / OM-5 sub-IFDs
 * (0x2010 Equipment, 0x2020 CameraSettings) always resolve cleanly.
 */

export interface NativeTiffParseResult {
  parsed: Record<string, unknown>;
  makerNote?: Uint8Array;
  makerNoteOffset?: number;
  dngPrivateData?: Uint8Array;
  dngPrivateDataOffset?: number;
  orientation?: number;
  xmpXml?: string;
}

const TYPE_SIZES: Record<number, number> = {
  1: 1,  // BYTE
  2: 1,  // ASCII
  3: 2,  // SHORT
  4: 4,  // LONG
  5: 8,  // RATIONAL
  6: 1,  // SBYTE
  7: 1,  // UNDEFINED
  8: 2,  // SSHORT
  9: 4,  // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
  13: 4, // IFD (TIFF-EP / Olympus Sub-IFD pointer)
};

const METERING_MODES: Record<number, string> = {
  0: 'Unknown',
  1: 'Average',
  2: 'Center-Weighted Average',
  3: 'Spot',
  4: 'Multi-Spot',
  5: 'Multi-Segment',
  6: 'Partial',
  255: 'Other',
};

const EXPOSURE_PROGRAMS: Record<number, string> = {
  0: 'Not Defined',
  1: 'Manual',
  2: 'Program AE',
  3: 'Aperture-priority AE',
  4: 'Shutter speed priority AE',
  5: 'Creative (Slow speed)',
  6: 'Action (High speed)',
  7: 'Portrait',
  8: 'Landscape',
};

function u16(b: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 2 > b.length) return 0;
  return le ? b[off] | (b[off + 1] << 8) : (b[off] << 8) | b[off + 1];
}

function i16(b: Uint8Array, off: number, le: boolean): number {
  const v = u16(b, off, le);
  return v >= 0x8000 ? v - 0x10000 : v;
}

function u32(b: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 4 > b.length) return 0;
  if (le) {
    return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
  }
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

function i32(b: Uint8Array, off: number, le: boolean): number {
  return u32(b, off, le) | 0;
}

function readAscii(b: Uint8Array, off: number, len: number): string {
  const end = Math.min(b.length, off + len);
  let s = '';
  for (let i = off; i < end; i++) {
    const c = b[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) s += String.fromCharCode(c);
  }
  return s.trim();
}

function parseExifDateString(raw: string): string | undefined {
  const cleaned = raw.trim();
  if (!cleaned) return undefined;
  // Convert "2026:12:12 18:24:10" -> ISO-like "2026-12-12T18:24:10"
  const m = cleaned.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  }
  return cleaned;
}

interface RawIfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number;
  inlineOffset: number;
  byteLen: number;
}

function readIfdEntries(bytes: Uint8Array, ifdOffset: number, le: boolean): RawIfdEntry[] {
  const out: RawIfdEntry[] = [];
  if (ifdOffset < 8 || ifdOffset + 2 > bytes.length) return out;
  const numEntries = u16(bytes, ifdOffset, le);
  if (numEntries === 0 || numEntries > 512) return out;

  for (let i = 0; i < numEntries; i++) {
    const pos = ifdOffset + 2 + i * 12;
    if (pos + 12 > bytes.length) break;
    const tag = u16(bytes, pos, le);
    const type = u16(bytes, pos + 2, le);
    const count = u32(bytes, pos + 4, le);
    const typeSize = TYPE_SIZES[type] ?? 0;
    const byteLen = typeSize * count;
    const inlineOffset = pos + 8;
    const valueOffset = byteLen > 0 && byteLen <= 4 ? inlineOffset : u32(bytes, inlineOffset, le);
    out.push({ tag, type, count, valueOffset, inlineOffset, byteLen });
  }
  return out;
}

function readEntryString(bytes: Uint8Array, e: RawIfdEntry): string | undefined {
  if (e.count === 0 || e.count > 4096) return undefined;
  if (e.valueOffset < 0 || e.valueOffset >= bytes.length) return undefined;
  const s = readAscii(bytes, e.valueOffset, e.count);
  return s || undefined;
}

function readEntryNumber(bytes: Uint8Array, e: RawIfdEntry, le: boolean): number | undefined {
  const sz = TYPE_SIZES[e.type];
  if (!sz || e.count === 0) return undefined;
  const off = e.valueOffset;
  if (off < 0 || off + sz > bytes.length) return undefined;

  switch (e.type) {
    case 1:
      return bytes[off];
    case 3:
      return u16(bytes, off, le);
    case 4:
    case 13:
      return u32(bytes, off, le);
    case 5: {
      const num = u32(bytes, off, le);
      const den = u32(bytes, off + 4, le);
      return den !== 0 ? num / den : undefined;
    }
    case 6:
      return bytes[off] >= 128 ? bytes[off] - 256 : bytes[off];
    case 8:
      return i16(bytes, off, le);
    case 9:
      return i32(bytes, off, le);
    case 10: {
      const num = i32(bytes, off, le);
      const den = i32(bytes, off + 4, le);
      return den !== 0 ? num / den : undefined;
    }
    default:
      return undefined;
  }
}

function readEntryNumberArray(bytes: Uint8Array, e: RawIfdEntry, le: boolean, maxItems = 8): number[] {
  const sz = TYPE_SIZES[e.type];
  if (!sz || e.count === 0) return [];
  const count = Math.min(e.count, maxItems);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const off = e.valueOffset + i * sz;
    if (off < 0 || off + sz > bytes.length) break;
    const val = readEntryNumber(bytes, { ...e, count: 1, valueOffset: off }, le);
    if (val !== undefined && Number.isFinite(val)) out.push(val);
  }
  return out;
}

export function isTiffLikeRawHeader(bytes: Uint8Array): { le: boolean; isOrf: boolean; isRw2: boolean } | null {
  if (!bytes || bytes.length < 16) return null;

  // Little-endian: II*\0 (TIFF/DNG), IIRO / IIRS (OM-System / Olympus ORF), IIU\0 (Lumix RW2)
  if (bytes[0] === 0x49 && bytes[1] === 0x49) {
    if (bytes[2] === 0x2a && bytes[3] === 0x00) return { le: true, isOrf: false, isRw2: false };
    if (bytes[2] === 0x52 && (bytes[3] === 0x4f || bytes[3] === 0x53)) return { le: true, isOrf: true, isRw2: false };
    if (bytes[2] === 0x55 && bytes[3] === 0x00) return { le: true, isOrf: false, isRw2: true };
  }

  // Big-endian: MM\0* (TIFF/DNG), MMOR (Olympus ORF)
  if (bytes[0] === 0x4d && bytes[1] === 0x4d) {
    if (bytes[2] === 0x00 && bytes[3] === 0x2a) return { le: false, isOrf: false, isRw2: false };
    if (bytes[2] === 0x4f && bytes[3] === 0x52) return { le: false, isOrf: true, isRw2: false };
  }

  return null;
}

/**
 * Parses IFD0 + EXIF Sub-IFD directly from an .ORF / .RW2 / .DNG / .TIF buffer.
 * Never throws on out-of-bounds or proprietary tags.
 */
export function parseRawTiffExif(bytes: Uint8Array): NativeTiffParseResult | null {
  const hdr = isTiffLikeRawHeader(bytes);
  if (!hdr) return null;

  const { le } = hdr;
  const ifd0Offset = u32(bytes, 4, le);
  if (ifd0Offset < 8 || ifd0Offset + 2 > bytes.length) return null;

  const parsed: Record<string, unknown> = {};
  let exifIfdOffset = 0;
  let orientation: number | undefined;
  let xmpXml: string | undefined;
  let makerNote: Uint8Array | undefined;
  let makerNoteOffset: number | undefined;
  let dngPrivateData: Uint8Array | undefined;
  let dngPrivateDataOffset: number | undefined;
  let cropW = 0;
  let cropH = 0;

  const ifd0Entries = readIfdEntries(bytes, ifd0Offset, le);
  for (const e of ifd0Entries) {
    switch (e.tag) {
      case 0x0100: {
        const v = readEntryNumber(bytes, e, le);
        if (v) parsed.ImageWidth = v;
        break;
      }
      case 0x0101: {
        const v = readEntryNumber(bytes, e, le);
        if (v) parsed.ImageHeight = v;
        break;
      }
      case 0x010e: {
        const s = readEntryString(bytes, e);
        if (s) parsed.ImageDescription = s;
        break;
      }
      case 0x010f: {
        const s = readEntryString(bytes, e);
        if (s) parsed.Make = s;
        break;
      }
      case 0x0110: {
        const s = readEntryString(bytes, e);
        if (s) parsed.Model = s;
        break;
      }
      case 0x0112: {
        const v = readEntryNumber(bytes, e, le);
        if (v && v >= 1 && v <= 8) {
          orientation = v;
          parsed.Orientation = v;
        }
        break;
      }
      case 0x0131: {
        const s = readEntryString(bytes, e);
        if (s) parsed.Software = s;
        break;
      }
      case 0x0132: {
        const s = readEntryString(bytes, e);
        if (s) parsed.ModifyDate = parseExifDateString(s);
        break;
      }
      case 0x013b: {
        const s = readEntryString(bytes, e);
        if (s) parsed.Artist = s;
        break;
      }
      case 0x014a: {
        // SubIFDs (DNG / multi-resolution TIFF RAW): prefer CFA RAW / DefaultCropSize or largest full-res image dimensions
        const subOffsets = readEntryNumberArray(bytes, e, le, 16);
        let bestW = typeof parsed.ImageWidth === 'number' ? parsed.ImageWidth : 0;
        let bestH = typeof parsed.ImageHeight === 'number' ? parsed.ImageHeight : 0;
        let bestIsCfa = false;
        for (const subOff of subOffsets) {
          if (subOff >= 8 && subOff + 2 < bytes.length) {
            const subEntries = readIfdEntries(bytes, subOff, le);
            let sw = 0;
            let sh = 0;
            let photoInterp = 0;
            let dcw = 0;
            let dch = 0;
            for (const se of subEntries) {
              if (se.tag === 0x0100) sw = readEntryNumber(bytes, se, le) ?? 0;
              if (se.tag === 0x0101) sh = readEntryNumber(bytes, se, le) ?? 0;
              if (se.tag === 0x0106) photoInterp = readEntryNumber(bytes, se, le) ?? 0;
              if (se.tag === 0xc620) {
                const dc = readEntryNumberArray(bytes, se, le, 2);
                if (dc.length >= 2) {
                  dcw = Math.round(dc[0]);
                  dch = Math.round(dc[1]);
                }
              }
            }
            const effW = dcw >= 1000 && dch >= 1000 ? dcw : sw;
            const effH = dcw >= 1000 && dch >= 1000 ? dch : sh;
            const isCfa = photoInterp === 32803 || photoInterp === 34892;
            if (effW > 0 && effH > 0) {
              if ((isCfa && !bestIsCfa) || (isCfa === bestIsCfa && effW * effH > bestW * bestH)) {
                bestW = effW;
                bestH = effH;
                bestIsCfa = isCfa;
              }
            }
          }
        }
        if (bestW > 0 && bestH > 0) {
          parsed.ImageWidth = bestW;
          parsed.ImageHeight = bestH;
        }
        break;
      }
      case 0xc614: {
        // DNG UniqueCameraModel
        const s = readEntryString(bytes, e);
        if (s) {
          parsed.UniqueCameraModel = s;
          if (!parsed.Model) parsed.Model = s;
        }
        break;
      }
      case 0xc620: {
        // DNG DefaultCropSize [width, height]
        const dc = readEntryNumberArray(bytes, e, le, 2);
        if (dc.length >= 2 && dc[0] >= 1000 && dc[1] >= 1000) {
          cropW = Math.round(dc[0]);
          cropH = Math.round(dc[1]);
        }
        break;
      }
      case 0xc634: {
        // DNGPrivateData (Ricoh GR / Pentax MakerNote live inside 0xC634!)
        if (e.valueOffset >= 8 && e.byteLen > 8 && e.valueOffset < bytes.length) {
          dngPrivateDataOffset = e.valueOffset;
          dngPrivateData = bytes.subarray(
            e.valueOffset,
            Math.min(bytes.length, e.valueOffset + Math.min(e.byteLen, 262144))
          );
        }
        break;
      }
      case 0x02bc: {
        // Embedded XMP XML packet in IFD0
        if (e.valueOffset > 0 && e.byteLen > 20 && e.valueOffset + e.byteLen <= bytes.length) {
          try {
            xmpXml = new TextDecoder('utf-8', { fatal: false }).decode(
              bytes.subarray(e.valueOffset, e.valueOffset + e.byteLen)
            );
          } catch {
            // ignore
          }
        }
        break;
      }
      case 0x8298: {
        const s = readEntryString(bytes, e);
        if (s) parsed.Copyright = s;
        break;
      }
      case 0x8769: {
        const ptr = readEntryNumber(bytes, e, le);
        if (ptr && ptr >= 8 && ptr < bytes.length) exifIfdOffset = ptr;
        break;
      }
      default:
        break;
    }
  }

  // Parse EXIF Sub-IFD (0x8769)
  if (exifIfdOffset >= 8 && exifIfdOffset + 2 <= bytes.length) {
    const exifEntries = readIfdEntries(bytes, exifIfdOffset, le);
    for (const e of exifEntries) {
      switch (e.tag) {
        case 0x829a: {
          const v = readEntryNumber(bytes, e, le);
          if (v && v > 0) parsed.ExposureTime = v;
          break;
        }
        case 0x829d: {
          const v = readEntryNumber(bytes, e, le);
          if (v && v > 0) parsed.FNumber = v;
          break;
        }
        case 0x8822: {
          const v = readEntryNumber(bytes, e, le);
          if (v !== undefined && EXPOSURE_PROGRAMS[v]) parsed.ExposureProgram = EXPOSURE_PROGRAMS[v];
          break;
        }
        case 0x8827: {
          const v = readEntryNumber(bytes, e, le);
          if (v && v > 0) parsed.ISO = v;
          break;
        }
        case 0x9003: {
          const s = readEntryString(bytes, e);
          if (s) parsed.DateTimeOriginal = parseExifDateString(s);
          break;
        }
        case 0x9004: {
          const s = readEntryString(bytes, e);
          if (s) parsed.CreateDate = parseExifDateString(s);
          break;
        }
        case 0x9201: {
          // ShutterSpeedValue (APEX) fallback if ExposureTime missing
          if (parsed.ExposureTime === undefined) {
            const apex = readEntryNumber(bytes, e, le);
            if (apex !== undefined && Number.isFinite(apex)) {
              const sec = Math.pow(2, -apex);
              if (sec > 0 && sec < 3600) parsed.ExposureTime = sec;
            }
          }
          break;
        }
        case 0x9202: {
          // ApertureValue (APEX) fallback if FNumber missing
          if (parsed.FNumber === undefined) {
            const apex = readEntryNumber(bytes, e, le);
            if (apex !== undefined && Number.isFinite(apex)) {
              const fn = Math.pow(Math.SQRT2, apex);
              if (fn > 0.5 && fn < 128) parsed.FNumber = fn;
            }
          }
          break;
        }
        case 0x9204: {
          const v = readEntryNumber(bytes, e, le);
          if (v !== undefined && Number.isFinite(v)) {
            parsed.ExposureCompensation = Math.round(v * 100) / 100;
          }
          break;
        }
        case 0x9207: {
          const v = readEntryNumber(bytes, e, le);
          if (v !== undefined && METERING_MODES[v]) parsed.MeteringMode = METERING_MODES[v];
          break;
        }
        case 0x920a: {
          const v = readEntryNumber(bytes, e, le);
          if (v && v > 0) parsed.FocalLength = v;
          break;
        }
        case 0x927c: {
          // MakerNote! Preserve exact byte offset inside the TIFF buffer!
          if (e.valueOffset >= 8 && e.valueOffset < bytes.length) {
            makerNoteOffset = e.valueOffset;
            const end = Math.min(bytes.length, e.valueOffset + Math.max(e.byteLen, 16));
            makerNote = bytes.subarray(e.valueOffset, end);
            parsed.MakerNote = makerNote;
          }
          break;
        }
        case 0x9286: {
          // EXIF UserComment (binary buffer with 8-byte ASCII/UNICODE/JIS charset prefix)
          if (e.valueOffset >= 8 && e.byteLen > 0 && e.valueOffset + e.byteLen <= bytes.length) {
            parsed.UserComment = bytes.subarray(e.valueOffset, e.valueOffset + Math.min(e.byteLen, 512));
          }
          break;
        }
        case 0xa002: {
          const v = readEntryNumber(bytes, e, le);
          if (v) parsed.ExifImageWidth = v;
          break;
        }
        case 0xa003: {
          const v = readEntryNumber(bytes, e, le);
          if (v) parsed.ExifImageHeight = v;
          break;
        }
        case 0xa403: {
          const v = readEntryNumber(bytes, e, le);
          if (v === 0) parsed.WhiteBalance = 'Auto';
          else if (v === 1) parsed.WhiteBalance = 'Manual';
          break;
        }
        case 0xa405: {
          const v = readEntryNumber(bytes, e, le);
          if (v && v > 0) parsed.FocalLengthIn35mmFormat = v;
          break;
        }
        case 0xa431: {
          const s = readEntryString(bytes, e);
          if (s) parsed.BodySerialNumber = s;
          break;
        }
        case 0xa432: {
          const arr = readEntryNumberArray(bytes, e, le, 4);
          if (arr.length === 4) parsed.LensSpecification = arr;
          break;
        }
        case 0xa433: {
          const s = readEntryString(bytes, e);
          if (s) parsed.LensMake = s;
          break;
        }
        case 0xa434: {
          const s = readEntryString(bytes, e);
          if (s) parsed.LensModel = s;
          break;
        }
        default:
          break;
      }
    }
  }

  if (cropW >= 1000 && cropH >= 1000) {
    parsed.ImageWidth = cropW;
    parsed.ImageHeight = cropH;
  }

  return { parsed, makerNote, makerNoteOffset, dngPrivateData, dngPrivateDataOffset, orientation, xmpXml };
}
