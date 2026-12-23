/**
 * Comprehensive EXIF, XMP, IPTC, JPEG COM (0xFF 0xFE), and Binary MakerNote Metadata Parser
 * - Captures EVERY available EXIF tag including Google Photos' "Other" fields (JPEG COM, UserComment,
 *   ImageDescription, XMP dc:description, IPTC Caption-Abstract, XPComment, XPSubject, Artist, etc.)
 * - Detects OM-3 custom firmware film simulations (e.g., "FILM 15 Cuban Negative") regardless of
 *   whether stored in JPEG COM, UserComment, ImageDescription, XMP, IPTC, or MakerNotes
 * - Decodes OM-System / Olympus binary MakerNotes (0x2020 -> 0x0520 PictureMode, 0x0525 BWFilter, 0x0529 ArtFilter)
 * - Decodes Fujifilm binary MakerNotes (0x1401 FilmMode, 0x1003 Saturation/Acros)
 */

const OLYMPUS_PICTURE_MODE: Record<number, string> = {
  1: 'Vivid',
  2: 'Natural',
  3: 'Muted',
  4: 'Portrait',
  5: 'i-Enhance',
  6: 'e-Portrait',
  7: 'Color Creator',
  9: 'Color Profile 1',
  10: 'Color Profile 2',
  11: 'Color Profile 3',
  12: 'Monochrome Profile 1',
  13: 'Monochrome Profile 2',
  14: 'Monochrome Profile 3',
  15: 'Color Profile 4',
  16: 'Monochrome Profile 4',
  256: 'Monotone',
  512: 'Sepia',
};

const OLYMPUS_BW_FILTER: Record<number, string> = {
  0: '',
  1: 'Ye',
  2: 'Or',
  3: 'R',
  4: 'G',
};

const OLYMPUS_ART_FILTER: Record<number, string> = {
  1: 'Soft Focus',
  2: 'Pop Art',
  3: 'Pale & Light Color',
  4: 'Light Tone',
  5: 'Pin Hole',
  6: 'Grainy Film',
  9: 'Diorama',
  10: 'Cross Process',
  12: 'Fish Eye',
  13: 'Drawing',
  14: 'Gentle Sepia',
  15: 'Pale & Light Color II',
  16: 'Pop Art II',
  17: 'Pin Hole II',
  18: 'Pin Hole III',
  19: 'Grainy Film II',
  20: 'Dramatic Tone',
  21: 'Punk',
  22: 'Soft Focus 2',
  23: 'Sparkle',
  24: 'Watercolor',
  25: 'Key Line',
  26: 'Key Line II',
  27: 'Miniature',
  28: 'Reflection',
  29: 'Fragmented',
  31: 'Cross Process II',
  32: 'Dramatic Tone II',
  33: 'Watercolor I',
  34: 'Watercolor II',
  35: 'Diorama II',
  36: 'Vintage',
  37: 'Vintage II',
  38: 'Vintage III',
  39: 'Partial Color',
  40: 'Partial Color II',
  41: 'Partial Color III',
  42: 'Bleach Bypass',
  43: 'Bleach Bypass II',
  44: 'Instant Film',
};

const FUJI_FILM_MODE: Record<number, string> = {
  0x0000: 'PROVIA / Standard',
  0x0100: 'Studio Portrait',
  0x0110: 'Studio Portrait Enhanced Saturation',
  0x0120: 'ASTIA / Soft',
  0x0130: 'Studio Portrait Increased Sharpness',
  0x0200: 'Velvia / Vivid',
  0x0300: 'Studio Portrait Ex',
  0x0400: 'Velvia',
  0x0500: 'PRO Neg. Std',
  0x0501: 'PRO Neg. Hi',
  0x0600: 'CLASSIC CHROME',
  0x0700: 'ETERNA / Cinema',
  0x0800: 'CLASSIC Neg.',
  0x0900: 'ETERNA Bleach Bypass',
  0x0a00: 'NOSTALGIC Neg.',
  0x0b00: 'REALA ACE',
};

const FUJI_SATURATION_MONO: Record<number, string> = {
  0x0300: 'Monochrome',
  0x0301: 'Monochrome + R Filter',
  0x0302: 'Monochrome + Ye Filter',
  0x0303: 'Monochrome + G Filter',
  0x0310: 'SEPIA',
  0x0500: 'ACROS',
  0x0501: 'ACROS + R Filter',
  0x0502: 'ACROS + Ye Filter',
  0x0503: 'ACROS + G Filter',
};

const RICOH_PENTAX_IMAGE_TONE: Record<number, string> = {
  0: 'Natural',
  1: 'Bright',
  2: 'Portrait',
  3: 'Landscape',
  4: 'Vibrant',
  5: 'Monochrome',
  6: 'Muted',
  7: 'Reversal Film',
  8: 'Bleach Bypass',
  9: 'Radiant',
  10: 'Cross Processing',
  11: 'Flat',
  12: 'Auto',
  256: 'Standard',
  257: 'Vivid',
  258: 'Monotone',
  259: 'Soft Monotone',
  260: 'Hard Monotone',
  261: 'Hi-Contrast B&W',
  262: 'Positive Film',
  263: 'Bleach Bypass',
  264: 'Retro',
  265: 'HDR Tone',
  266: 'Cross Processing',
  267: 'Negative Film',
  268: 'Cinema (Yellow)',
  269: 'Cinema (Green)',
};

const GENERIC_IGNORED_STRINGS = new Set([
  'olympus digital camera',
  'om digital solutions',
  'om system digital camera',
  'om system',
  'oi.share',
  'digital camera',
  'fujifilm',
  'default',
  'standard',
  'none',
  'unknown',
  '',
]);

const FILM_KEYWORD_REGEX =
  /\b(film\s*\d*|cuban|negative|neg\.|portra|kodak|fuji|velvia|provia|astia|chrome|classic|nostalgic|reala|eterna|acros|cinestill|tri-x|hp5|ilford|agfa|ektar|gold|ultramax|superia|pro\s*400|monochrome|mono|sepia|bleach|bypass|vintage|recipe|lut|velvia|velv|ektachrome|kodachrome|ilford|delta|tmax|t-max|pan\s*f|lomography|lomo|pro\s*neg|color\s*profile)\b/i;

function readU16(bytes: Uint8Array, offset: number, le: boolean): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return le ? bytes[offset] | (bytes[offset + 1] << 8) : (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes: Uint8Array, offset: number, le: boolean): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  if (le) {
    return (
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0
    );
  }
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function bytesToAscii(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

function decodeUtf8Safe(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return bytesToAscii(bytes, 0, bytes.length);
  }
}

/**
 * Decodes ANY EXIF/XMP/IPTC value (string, nested XMP `{ value, lang }`, UTF-16 XP* arrays,
 * EXIF UserComment byte buffers, arrays, numbers, dates) into a clean readable string.
 */
export function decodeMetadataValue(val: unknown): string {
  if (val === undefined || val === null) return '';

  if (typeof val === 'string') {
    return val
      .replace(/^(ASCII|UNICODE|JIS)\0+/i, '')
      .replace(/\0+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return Number.isInteger(val) ? String(val) : String(Math.round(val * 1000) / 1000);
  }

  if (typeof val === 'boolean') {
    return val ? 'Yes' : 'No';
  }

  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString().replace('T', ' ').slice(0, 19);
  }

  if (val instanceof Uint8Array || ArrayBuffer.isView(val)) {
    const arr = new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
    if (arr.length === 0) return '';
    // Skip very large binary blobs (like MakerNote or Thumbnail)
    if (arr.length > 512) return '';

    // Check EXIF UserComment 8-byte charset prefix
    const hdr = bytesToAscii(arr, 0, 8).toUpperCase();
    let start = 0;
    let forceUtf16 = false;
    if (hdr.startsWith('ASCII') || hdr.startsWith('JIS')) {
      start = 8;
    } else if (hdr.startsWith('UNICODE')) {
      start = 8;
      forceUtf16 = true;
    } else if (arr.length >= 4 && arr[1] === 0 && arr[3] === 0) {
      // Windows XPComment / XPSubject / XPTitle are UTF-16LE byte arrays
      forceUtf16 = true;
    }

    if (forceUtf16) {
      let str = '';
      for (let i = start; i + 1 < arr.length; i += 2) {
        const ch = arr[i] | (arr[i + 1] << 8);
        if (ch === 0) break;
        if (ch >= 32 && ch < 0xd800) str += String.fromCharCode(ch);
      }
      if (str.trim()) return str.replace(/\s+/g, ' ').trim();
    }

    const slice = arr.subarray(start);
    let printable = 0;
    for (let i = 0; i < slice.length; i++) {
      if ((slice[i] >= 32 && slice[i] <= 126) || slice[i] >= 128) printable++;
    }
    if (printable >= Math.max(2, slice.length * 0.45)) {
      return decodeUtf8Safe(slice).replace(/\0+/g, '').replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  if (Array.isArray(val)) {
    // Handle numeric byte arrays representing UTF-16 or ASCII strings
    if (val.length > 4 && val.every((x) => typeof x === 'number' && x >= 0 && x <= 255)) {
      return decodeMetadataValue(new Uint8Array(val));
    }
    return val
      .map((item) => decodeMetadataValue(item))
      .filter(Boolean)
      .slice(0, 12)
      .join(', ');
  }

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    // XMP localized objects: { lang: 'x-default', value: 'FILM 15 Cuban Negative' }
    if ('value' in obj) {
      return decodeMetadataValue(obj.value);
    }
    const entries = Object.entries(obj)
      .map(([k, v]) => {
        const s = decodeMetadataValue(v);
        return s ? `${k}: ${s}` : '';
      })
      .filter(Boolean);
    return entries.slice(0, 6).join(' · ');
  }

  return '';
}

function cleanMeaningfulString(raw: unknown): string {
  const s = decodeMetadataValue(raw);
  if (!s || s.length < 2 || s.length > 240) return '';
  if (GENERIC_IGNORED_STRINGS.has(s.toLowerCase())) return '';
  return s;
}

/**
 * Directly scans raw JPEG segments for:
 * - COM (0xFF 0xFE): JPEG Comment (used by OI.Share / custom firmware / Google Photos "Other"!)
 * - APP1 XMP (0xFF 0xE1): Raw XML metadata tags (<dc:description>, <tiff:ImageDescription>, <exif:UserComment>, etc.)
 * - APP13 IPTC (0xFF 0xED): IPTC-IIM Caption-Abstract (2:120), Headline (2:105), Keywords (2:25), Special Instructions (2:40)
 */
function scanRawJpegMetadataSegments(bytes?: Uint8Array): {
  jpegComments: string[];
  xmpFields: Record<string, string>;
  iptcFields: Record<string, string>;
} {
  const jpegComments: string[] = [];
  const xmpFields: Record<string, string> = {};
  const iptcFields: Record<string, string> = {};

  if (!bytes || bytes.length < 16) return { jpegComments, xmpFields, iptcFields };

  // Walk JPEG markers if SOI (FF D8) is present
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2;
    while (pos + 4 < bytes.length) {
      if (bytes[pos] !== 0xff) {
        pos++;
        continue;
      }
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];

      // SOS (0xDA) = start of compressed image scan, EOI (0xD9) = end
      if (marker === 0xda || marker === 0xd9) break;
      // Standalone markers without length
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

      if (pos + 2 > bytes.length) break;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) break;

      const payload = bytes.subarray(pos + 2, pos + segLen);

      // 1. JPEG Comment (0xFF 0xFE)
      if (marker === 0xfe) {
        const text = decodeUtf8Safe(payload).replace(/\0+/g, '').replace(/\s+/g, ' ').trim();
        if (text && !GENERIC_IGNORED_STRINGS.has(text.toLowerCase())) {
          jpegComments.push(text);
        }
      }

      // 2. APP1 XMP XML Packet (0xFF 0xE1)
      if (marker === 0xe1 && payload.length > 32) {
        const hdr = bytesToAscii(payload, 0, 29);
        if (hdr.startsWith('http://ns.adobe.com/xap/1.0/')) {
          const xml = decodeUtf8Safe(payload.subarray(29));
          extractXmpXmlTags(xml, xmpFields);
        }
      }

      // 3. APP13 Photoshop / IPTC-IIM (0xFF 0xED)
      if (marker === 0xed && payload.length > 20) {
        extractIptcFromApp13(payload, iptcFields);
      }

      pos += segLen;
    }
  } else {
    // For ORF/RAF/DNG/TIFF buffers, also scan for embedded XMP packet directly
    const fullAsciiProbe = decodeUtf8Safe(bytes.subarray(0, Math.min(bytes.length, 524288)));
    const xmpStart = fullAsciiProbe.indexOf('<x:xmpmeta');
    if (xmpStart >= 0) {
      const xmpEnd = fullAsciiProbe.indexOf('</x:xmpmeta>', xmpStart);
      if (xmpEnd > xmpStart) {
        extractXmpXmlTags(fullAsciiProbe.slice(xmpStart, xmpEnd + 12), xmpFields);
      }
    }
  }

  return { jpegComments, xmpFields, iptcFields };
}

function unescapeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmpXmlTags(xml: string, out: Record<string, string>) {
  // Capture <ns:Tag>...</ns:Tag> including <rdf:Alt>/<rdf:Bag>/<rdf:Seq> -> <rdf:li>value</rdf:li>
  const containerRegex =
    /<([a-zA-Z0-9_-]+:(?:description|title|subject|ImageDescription|UserComment|Headline|Instructions|Caption|Label|CameraProfile|Look|FilmSimulation|PictureMode|ColorProfile|CreatorTool|Software|Notes|Comment))\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = containerRegex.exec(xml)) !== null) {
    const tagName = m[1];
    const inner = m[2];
    const liMatches: string[] = [];
    const liRe = /<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/gi;
    let lm: RegExpExecArray | null;
    while ((lm = liRe.exec(inner)) !== null) {
      const v = unescapeXml(lm[1].replace(/<[^>]+>/g, ''));
      if (v) liMatches.push(v);
    }
    const value = liMatches.length > 0 ? liMatches.join(', ') : unescapeXml(inner.replace(/<[^>]+>/g, ''));
    if (value && !GENERIC_IGNORED_STRINGS.has(value.toLowerCase())) {
      out[`XMP:${tagName}`] = value;
    }
  }

  // Also capture XMP attribute form: exif:UserComment="..." or crs:CameraProfile="..."
  const attrRegex =
    /\b([a-zA-Z0-9_-]+:(?:description|title|ImageDescription|UserComment|Headline|Instructions|Label|CameraProfile|FilmSimulation|PictureMode|ColorProfile|Software))="([^"]+)"/gi;
  while ((m = attrRegex.exec(xml)) !== null) {
    const val = unescapeXml(m[2]);
    if (val && !GENERIC_IGNORED_STRINGS.has(val.toLowerCase())) {
      out[`XMP:${m[1]}`] = val;
    }
  }
}

const IPTC_DATASET_NAMES: Record<number, string> = {
  5: 'IPTC:ObjectName',
  25: 'IPTC:Keywords',
  40: 'IPTC:SpecialInstructions',
  80: 'IPTC:Byline',
  105: 'IPTC:Headline',
  115: 'IPTC:Source',
  116: 'IPTC:Copyright',
  120: 'IPTC:Caption',
};

function extractIptcFromApp13(payload: Uint8Array, out: Record<string, string>) {
  // Scan for IPTC record 2 markers: 0x1C 0x02 <dataset> <lenHi> <lenLo>
  for (let i = 0; i < payload.length - 5; i++) {
    if (payload[i] === 0x1c && payload[i + 1] === 0x02) {
      const dataset = payload[i + 2];
      const len = (payload[i + 3] << 8) | payload[i + 4];
      if (len > 0 && len < 1024 && i + 5 + len <= payload.length) {
        const name = IPTC_DATASET_NAMES[dataset];
        if (name) {
          const val = decodeUtf8Safe(payload.subarray(i + 5, i + 5 + len))
            .replace(/\0+/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (val && !GENERIC_IGNORED_STRINGS.has(val.toLowerCase())) {
            out[name] = out[name] ? `${out[name]}, ${val}` : val;
          }
        }
        i += 4 + len;
      }
    }
  }
}

/**
 * Parse Olympus / OM-System MakerNote binary block (Tag 0x927C)
 */
function parseOlympusMakerNote(
  mn: Uint8Array,
  fullTiff?: Uint8Array,
  makerNoteOffsetInTiff?: number
): {
  filmSimulation?: string;
  pictureModeCode?: number;
  artFilter?: string;
  firmware?: string;
  lensModel?: string;
  rawWidth?: number;
  rawHeight?: number;
  stackedImageMode?: string;
  customStrings: string[];
} {
  const customStrings: string[] = [];
  if (mn.length < 16) return { customStrings };

  const hdr14 = bytesToAscii(mn, 0, 14);
  if (!hdr14.startsWith('OLYMPUS') && !hdr14.startsWith('OM SYSTEM')) {
    return { customStrings };
  }

  let le = true;
  let ifdOffset = 8;
  let hasEmbeddedHeader = false;

  // Dynamically locate II (little-endian) or MM (big-endian) inside OLYMPUS / OM SYSTEM MakerNote header
  for (let k = 8; k <= 18 && k + 4 <= mn.length; k++) {
    if (mn[k] === 0x49 && mn[k + 1] === 0x49) {
      le = true;
      ifdOffset = k + 4;
      hasEmbeddedHeader = true;
      break;
    }
    if (mn[k] === 0x4d && mn[k + 1] === 0x4d) {
      le = false;
      ifdOffset = k + 4;
      hasEmbeddedHeader = true;
      break;
    }
  }

  // Build untruncated MakerNote-relative view when fullTiff + makerNoteOffsetInTiff are known
  const untruncatedMn =
    fullTiff && makerNoteOffsetInTiff !== undefined && makerNoteOffsetInTiff >= 8 && makerNoteOffsetInTiff < fullTiff.length
      ? fullTiff.subarray(makerNoteOffsetInTiff)
      : mn;

  // Scan printable ASCII runs inside MakerNote (and up to 64KB past MakerNote start) for OM-3 custom firmware strings
  const scanArea = untruncatedMn.subarray(0, Math.min(untruncatedMn.length, 65536));
  let run = '';
  for (let i = 0; i < scanArea.length; i++) {
    const c = scanArea[i];
    if (c >= 32 && c <= 126) {
      run += String.fromCharCode(c);
    } else {
      if (run.length >= 4 && run.length <= 96 && (FILM_KEYWORD_REGEX.test(run) || /^caduceus\b/i.test(run))) {
        const cleaned = run.trim();
        if (!GENERIC_IGNORED_STRINGS.has(cleaned.toLowerCase()) && !customStrings.includes(cleaned)) {
          customStrings.push(cleaned);
        }
      }
      run = '';
    }
  }

  const readSubIfd = (
    buf: Uint8Array,
    offset: number
  ): Map<number, { type: number; count: number; valOff: number; rawVal: number }> => {
    const map = new Map<number, { type: number; count: number; valOff: number; rawVal: number }>();
    if (offset < 0 || offset + 2 > buf.length) return map;
    const count = readU16(buf, offset, le);
    if (count === 0 || count > 400) return map;
    for (let i = 0; i < count; i++) {
      const eOff = offset + 2 + i * 12;
      if (eOff + 12 > buf.length) break;
      const tag = readU16(buf, eOff, le);
      const type = readU16(buf, eOff + 2, le);
      const cnt = readU32(buf, eOff + 4, le);
      const valOff = readU32(buf, eOff + 8, le);
      const rawVal = type === 3 && cnt === 1 ? readU16(buf, eOff + 8, le) : valOff;
      map.set(tag, { type, count: cnt, valOff, rawVal });
    }
    return map;
  };

  // Candidate base buffers in priority order: MakerNote-relative (untruncated), MakerNote slice, TIFF-relative
  const candidateBases: Uint8Array[] = hasEmbeddedHeader
    ? [untruncatedMn, mn, ...(fullTiff ? [fullTiff] : [])]
    : [...(fullTiff ? [fullTiff] : []), untruncatedMn, mn];

  const rootEntries = readSubIfd(untruncatedMn, ifdOffset);

  let pictureModeCode: number | undefined;
  let bwFilterCode = 0;
  let artFilterName: string | undefined;
  let firmware: string | undefined;
  let lensModel: string | undefined;
  let rawWidth: number | undefined;
  let rawHeight: number | undefined;
  let stackedImageMode: string | undefined;

  const readAsciiEntry = (
    buf: Uint8Array,
    entry?: { type: number; count: number; valOff: number; rawVal: number }
  ): string | undefined => {
    if (!entry || entry.type !== 2 || entry.count < 2 || entry.count > 128) return undefined;
    if (entry.valOff > 0 && entry.valOff + entry.count <= buf.length) {
      const s = bytesToAscii(buf, entry.valOff, entry.count);
      return s || undefined;
    }
    return undefined;
  };

  const resolveSubIfd = (
    ptrEntry?: { type: number; count: number; valOff: number; rawVal: number },
    expectedTagHints?: number[]
  ): { map: Map<number, { type: number; count: number; valOff: number; rawVal: number }>; base: Uint8Array } | null => {
    if (!ptrEntry || ptrEntry.valOff <= 0) return null;
    for (const base of candidateBases) {
      if (ptrEntry.valOff < base.length) {
        const m = readSubIfd(base, ptrEntry.valOff);
        if (m.size > 0) {
          if (!expectedTagHints || expectedTagHints.some((t) => m.has(t))) {
            return { map: m, base };
          }
        }
      }
    }
    for (const base of candidateBases) {
      if (ptrEntry.valOff < base.length) {
        const m = readSubIfd(base, ptrEntry.valOff);
        if (m.size > 0) return { map: m, base };
      }
    }
    return null;
  };

  // Equipment Sub-IFD (0x2010) -> BodyFirmwareVersion (0x0104) & LensModel (0x0203)
  const eqResolved = resolveSubIfd(rootEntries.get(0x2010), [0x0203, 0x0201, 0x0100, 0x0104]);
  if (eqResolved) {
    const { map: eqMap, base } = eqResolved;
    const fw = eqMap.get(0x0104);
    if (fw) firmware = String(fw.rawVal);
    lensModel = readAsciiEntry(base, eqMap.get(0x0203));
  }

  // CameraSettings Sub-IFD (0x2020) -> PictureMode (0x0520), BWFilter (0x0525), ArtFilter (0x0529)
  const csResolved = resolveSubIfd(rootEntries.get(0x2020), [0x0520, 0x0529, 0x0101, 0x0200]);
  if (csResolved) {
    const { map: csMap, base } = csResolved;

    const pmEntry = csMap.get(0x0520);
    if (pmEntry) {
      if (pmEntry.type === 3 && pmEntry.count <= 2) {
        pictureModeCode = pmEntry.valOff & 0xffff;
      } else if (pmEntry.valOff > 0 && pmEntry.valOff + 2 <= base.length) {
        pictureModeCode = readU16(base, pmEntry.valOff, le);
      }
    }

    const bwEntry = csMap.get(0x0525);
    if (bwEntry) {
      bwFilterCode =
        bwEntry.type === 3 && bwEntry.count <= 2
          ? bwEntry.valOff & 0xffff
          : readU16(base, bwEntry.valOff, le);
    }

    const artEntry = csMap.get(0x0529);
    if (artEntry) {
      const artCode =
        artEntry.type === 3 && artEntry.count <= 2
          ? artEntry.valOff & 0xffff
          : readU16(base, artEntry.valOff, le);
      if (artCode > 0 && OLYMPUS_ART_FILTER[artCode]) {
        artFilterName = OLYMPUS_ART_FILTER[artCode];
      }
    }

    // StackedImage (0x0804): uint16[2] -> [mode, count] (High-Res Shot, Focus Stacking, HDR, Live ND)
    const stackEntry = csMap.get(0x0804);
    if (stackEntry && stackEntry.count >= 1) {
      let stackType = 0;
      let stackCount = 0;
      if (stackEntry.type === 3 && stackEntry.count <= 2) {
        stackType = stackEntry.valOff & 0xffff;
        stackCount = (stackEntry.valOff >>> 16) & 0xffff;
      } else if (stackEntry.valOff > 0 && stackEntry.valOff + 4 <= base.length) {
        stackType = readU16(base, stackEntry.valOff, le);
        stackCount = readU16(base, stackEntry.valOff + 2, le);
      }
      if (stackType === 3) stackedImageMode = stackCount > 0 ? `Focus Stacked (${stackCount} frames)` : 'Focus Stacked';
      else if (stackType === 5) stackedImageMode = 'HDR Composite';
      else if (stackType === 6 || stackType === 9) stackedImageMode = 'Handheld High-Res Shot';
      else if (stackType === 8) stackedImageMode = 'Tripod High-Res Shot';
    }
  }

  // ImageProcessing Sub-IFD (0x2040) -> AspectFrame (0x1113) & CropWidth/Height (0x0612/0x0613)
  const ipResolved = resolveSubIfd(rootEntries.get(0x2040), [0x1113, 0x0612, 0x0613, 0x0100]);
  if (ipResolved) {
    const { map: ipMap, base } = ipResolved;
    // AspectFrame (0x1113): uint16[4] = [left, top, right, bottom] -> exact active sensor pixels!
    const afEntry = ipMap.get(0x1113);
    if (afEntry && afEntry.count >= 4 && afEntry.valOff > 0 && afEntry.valOff + 8 <= base.length) {
      const left = readU16(base, afEntry.valOff, le);
      const top = readU16(base, afEntry.valOff + 2, le);
      const right = readU16(base, afEntry.valOff + 4, le);
      const bottom = readU16(base, afEntry.valOff + 6, le);
      const afW = right - left + 1;
      const afH = bottom - top + 1;
      if (afW >= 1000 && afH >= 1000 && afW <= 30000 && afH <= 30000) {
        rawWidth = afW;
        rawHeight = afH;
      }
    }
    // CropWidth (0x0612) & CropHeight (0x0613) fallback
    if (!rawWidth || !rawHeight) {
      const cw = ipMap.get(0x0612)?.rawVal;
      const ch = ipMap.get(0x0613)?.rawVal;
      if (cw && ch && cw >= 1000 && ch >= 1000 && cw <= 30000 && ch <= 30000) {
        rawWidth = cw;
        rawHeight = ch;
      }
    }
  }

  let filmSimulation: string | undefined;
  if (artFilterName) {
    filmSimulation = `Art: ${artFilterName}`;
  } else if (pictureModeCode !== undefined && OLYMPUS_PICTURE_MODE[pictureModeCode]) {
    const baseName = OLYMPUS_PICTURE_MODE[pictureModeCode];
    const bwF = OLYMPUS_BW_FILTER[bwFilterCode];
    if (bwF && (baseName.includes('Mono') || baseName.includes('Monotone'))) {
      filmSimulation = `${baseName} (+${bwF})`;
    } else {
      filmSimulation = baseName;
    }
  }

  return {
    filmSimulation,
    pictureModeCode,
    artFilter: artFilterName,
    firmware,
    lensModel,
    rawWidth,
    rawHeight,
    stackedImageMode,
    customStrings,
  };
}

function parseFujifilmMakerNote(mn: Uint8Array): { filmSimulation?: string } {
  if (mn.length < 16) return {};
  const hdr = bytesToAscii(mn, 0, 8);
  if (hdr !== 'FUJIFILM') return {};

  const ifdOff = readU32(mn, 8, true);
  if (ifdOff < 12 || ifdOff + 2 > mn.length) return {};
  const count = readU16(mn, ifdOff, true);
  if (count === 0 || count > 300) return {};

  let filmModeCode: number | undefined;
  let satCode: number | undefined;

  for (let i = 0; i < count; i++) {
    const eOff = ifdOff + 2 + i * 12;
    if (eOff + 12 > mn.length) break;
    const tag = readU16(mn, eOff, true);
    const val = readU16(mn, eOff + 8, true);
    if (tag === 0x1401) filmModeCode = val;
    if (tag === 0x1003) satCode = val;
  }

  if (satCode !== undefined && FUJI_SATURATION_MONO[satCode]) {
    return { filmSimulation: FUJI_SATURATION_MONO[satCode] };
  }
  if (filmModeCode !== undefined && FUJI_FILM_MODE[filmModeCode]) {
    return { filmSimulation: FUJI_FILM_MODE[filmModeCode] };
  }
  return {};
}

/**
 * Parses Ricoh GR / Pentax MakerNotes (from standard MakerNote 0x927C OR DNGPrivateData 0xC634).
 * Handles "AOC\0" (MM/II), "PENTAX \0", "Pentax\0AOC\0...", and "RICOH\0" envelopes,
 * extracting Ricoh GR Image Control / ImageTone (Tag 0x004F).
 */
function parseRicohPentaxMakerNote(mn: Uint8Array): { filmSimulation?: string; imageToneCode?: number } {
  if (!mn || mn.length < 16) return {};

  // Locate AOC\0, PENTAX , or RICOH MakerNote envelope inside blob (supports DNGPrivateData prefix!)
  const probeLimit = Math.min(mn.length - 12, 96);
  let ifdStart = -1;
  let isLe = false; // Pentax/Ricoh AOC defaults to Big-Endian (MM)

  for (let i = 0; i <= probeLimit; i++) {
    // "AOC\0"
    if (mn[i] === 0x41 && mn[i + 1] === 0x4f && mn[i + 2] === 0x43 && mn[i + 3] === 0x00) {
      if (mn[i + 4] === 0x49 && mn[i + 5] === 0x49) {
        isLe = true;
        ifdStart = i + 6;
      } else if (mn[i + 4] === 0x4d && mn[i + 5] === 0x4d) {
        isLe = false;
        ifdStart = i + 6;
      } else {
        isLe = false;
        ifdStart = i + 6;
      }
      break;
    }
    // "PENTAX \0" (8 bytes) + MM/II (2 bytes)
    if (
      mn[i] === 0x50 &&
      mn[i + 1] === 0x45 &&
      mn[i + 2] === 0x4e &&
      mn[i + 3] === 0x54 &&
      mn[i + 4] === 0x41 &&
      mn[i + 5] === 0x58
    ) {
      if (mn[i + 8] === 0x49 && mn[i + 9] === 0x49) {
        isLe = true;
        ifdStart = i + 10;
      } else if (mn[i + 8] === 0x4d && mn[i + 9] === 0x4d) {
        isLe = false;
        ifdStart = i + 10;
      }
      if (ifdStart > 0) break;
    }
    // "RICOH\0"
    if (
      mn[i] === 0x52 &&
      mn[i + 1] === 0x49 &&
      mn[i + 2] === 0x43 &&
      mn[i + 3] === 0x4f &&
      mn[i + 4] === 0x48 &&
      mn[i + 5] === 0x00
    ) {
      if (mn[i + 6] === 0x49 && mn[i + 7] === 0x49) {
        isLe = true;
        ifdStart = i + 8;
      } else if (mn[i + 6] === 0x4d && mn[i + 7] === 0x4d) {
        isLe = false;
        ifdStart = i + 8;
      } else {
        isLe = true;
        ifdStart = i + 8;
      }
      break;
    }
  }

  if (ifdStart < 0 || ifdStart + 2 > mn.length) return {};

  const tryReadTone = (off: number, leOrder: boolean): number | undefined => {
    if (off < 0 || off + 2 > mn.length) return undefined;
    const count = readU16(mn, off, leOrder);
    if (count === 0 || count > 300 || off + 2 + count * 12 > mn.length) return undefined;
    for (let i = 0; i < count; i++) {
      const eOff = off + 2 + i * 12;
      const tag = readU16(mn, eOff, leOrder);
      const type = readU16(mn, eOff + 2, leOrder);
      if (tag === 0x004f) {
        return type === 3 ? readU16(mn, eOff + 8, leOrder) : readU32(mn, eOff + 8, leOrder);
      }
    }
    return undefined;
  };

  let imageToneCode = tryReadTone(ifdStart, isLe);
  if (imageToneCode === undefined) {
    // Fallback: some variants omit 2 endianness bytes or invert endianness
    imageToneCode = tryReadTone(ifdStart - 2, isLe) ?? tryReadTone(ifdStart, !isLe);
  }

  if (imageToneCode !== undefined && RICOH_PENTAX_IMAGE_TONE[imageToneCode]) {
    return {
      filmSimulation: RICOH_PENTAX_IMAGE_TONE[imageToneCode],
      imageToneCode,
    };
  }
  return {};
}

/**
 * Cleans custom firmware wrappers & encoded recipe payloads from film simulation strings.
 * Example:
 *   "Caduceus FILM 15 Cuban Negative om3.1.AAABEQERDw8AAAD_ACIQER_uEQHwABDwABAIEBAAAAA"
 *   -> "FILM 15 Cuban Negative"
 */
export function cleanFilmSimulationName(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  // Strip leading custom firmware / label prefixes (e.g. "Caduceus ", "FilmSim: ", "Recipe: ")
  s = s.replace(/^(?:caduceus(?:\s+firmware)?\s*[:\-]?\s*)/i, '');
  s = s.replace(/^(?:other|film\s*sim(?:ulation)?|profile|recipe|look)\s*[:=\-]\s*/i, '');
  // Strip trailing Caduceus / OM encoded recipe tokens (e.g. "om3.1.AAABEQERDw8AAAD_...")
  s = s.replace(/\s+(?:om\d+|em\d+|pen[a-z0-9-]*)\.\d+\.[A-Za-z0-9_+/=-]{6,}.*$/i, '');
  // Strip any standalone trailing long base64/encoded blob (20+ chars with no spaces)
  s = s.replace(/\s+[A-Za-z0-9_+/=-]{20,}$/, '');
  return s.trim() || raw.trim();
}

export interface FilmSimDetectionResult {
  filmSimulation?: string;
  filmSimulationSource?: string;
  otherComment?: string;
  makerNoteLensModel?: string;
  makerNoteRawWidth?: number;
  makerNoteRawHeight?: number;
  stackedImageMode?: string;
  allExifTags: Record<string, string>;
}

/**
 * Extracts ALL available EXIF/XMP/IPTC/JPEG-COM/MakerNote metadata and detects Film Simulation
 * (including Google Photos' "Other" fields such as "FILM 15 Cuban Negative").
 */
export function detectFilmSimulationFromExif(
  parsed: Record<string, unknown>,
  rawBytes?: Uint8Array,
  options?: {
    tiffBytes?: Uint8Array;
    makerNoteOffset?: number;
    dngPrivateData?: Uint8Array;
    extraJpegBytes?: Uint8Array;
  }
): FilmSimDetectionResult {
  const allExifTags: Record<string, string> = {};

  // 1. Collect ALL human-readable fields returned by exifr / native TIFF parser
  for (const [key, val] of Object.entries(parsed)) {
    if (key === 'MakerNote' || key === 'makerNote' || key === 'thumbnail' || key === 'PrintIM') continue;
    const decoded = decodeMetadataValue(val);
    if (decoded && decoded.length <= 240) {
      allExifTags[key] = decoded;
    }
  }

  // 2. Scan raw JPEG COM (0xFF 0xFE), raw XMP XML, and raw IPTC APP13 segments directly
  const rawSegs = scanRawJpegMetadataSegments(rawBytes);
  if (options?.extraJpegBytes && options.extraJpegBytes !== rawBytes) {
    const extraSegs = scanRawJpegMetadataSegments(options.extraJpegBytes);
    for (const c of extraSegs.jpegComments) {
      if (!rawSegs.jpegComments.includes(c)) rawSegs.jpegComments.push(c);
    }
    Object.assign(rawSegs.xmpFields, extraSegs.xmpFields);
    Object.assign(rawSegs.iptcFields, extraSegs.iptcFields);
  }
  rawSegs.jpegComments.forEach((c, idx) => {
    allExifTags[idx === 0 ? 'JPEGComment' : `JPEGComment_${idx + 1}`] = c;
  });
  for (const [k, v] of Object.entries(rawSegs.xmpFields)) {
    allExifTags[k] = v;
  }
  for (const [k, v] of Object.entries(rawSegs.iptcFields)) {
    allExifTags[k] = v;
  }

  // 3. Collect "Other" section fields (exact fields Google Photos displays under "Other")
  const otherCandidateKeys = [
    'JPEGComment',
    'UserComment',
    'ImageDescription',
    'XPComment',
    'XPSubject',
    'XPTitle',
    'XPKeywords',
    'Description',
    'Caption',
    'Headline',
    'SpecialInstructions',
    'XMP:dc:description',
    'XMP:tiff:ImageDescription',
    'XMP:exif:UserComment',
    'XMP:photoshop:Headline',
    'XMP:photoshop:Instructions',
    'XMP:dc:title',
    'XMP:dc:subject',
    'IPTC:Caption',
    'IPTC:Headline',
    'IPTC:SpecialInstructions',
    'IPTC:Keywords',
    'IPTC:ObjectName',
    'Artist',
  ];

  const otherValues: Array<{ key: string; value: string }> = [];
  const seenVals = new Set<string>();
  for (const k of otherCandidateKeys) {
    const cleaned = cleanMeaningfulString(allExifTags[k]);
    if (cleaned && !seenVals.has(cleaned.toLowerCase())) {
      seenVals.add(cleaned.toLowerCase());
      otherValues.push({ key: k, value: cleaned });
    }
  }

  // Also check ANY other parsed string tag whose value looks like a Film Simulation (e.g. "FILM 15 Cuban Negative")
  for (const [k, v] of Object.entries(allExifTags)) {
    if (['Make', 'Model', 'LensModel', 'LensMake', 'Software', 'DateTimeOriginal', 'CreateDate', 'ModifyDate'].includes(k)) {
      continue;
    }
    const cleaned = cleanMeaningfulString(v);
    if (cleaned && FILM_KEYWORD_REGEX.test(cleaned) && !seenVals.has(cleaned.toLowerCase())) {
      seenVals.add(cleaned.toLowerCase());
      otherValues.unshift({ key: k, value: cleaned });
    }
  }

  const otherComment = otherValues.length > 0 ? otherValues.map((o) => o.value).join(' · ') : undefined;

  // 4. Parse Binary MakerNotes (OM-System / Olympus & Fujifilm)
  const mnRaw = parsed.MakerNote ?? parsed.makerNote;
  let mnBytes: Uint8Array | undefined;
  if (mnRaw instanceof Uint8Array) {
    mnBytes = mnRaw;
  } else if (ArrayBuffer.isView(mnRaw)) {
    mnBytes = new Uint8Array(mnRaw.buffer, mnRaw.byteOffset, mnRaw.byteLength);
  }

  let makerNoteFilmSim: string | undefined;
  let makerNoteSource: string | undefined;
  let makerNoteLensModel: string | undefined;
  let makerNoteRawWidth: number | undefined;
  let makerNoteRawHeight: number | undefined;
  let stackedImageMode: string | undefined;
  if (mnBytes && mnBytes.length > 16) {
    const hdr = bytesToAscii(mnBytes, 0, 14);
    if (hdr.startsWith('OLYMPUS') || hdr.startsWith('OM SYSTEM')) {
      const oly = parseOlympusMakerNote(mnBytes, options?.tiffBytes ?? rawBytes, options?.makerNoteOffset);
      if (oly.firmware) allExifTags['BodyFirmwareVersion'] = oly.firmware;
      if (oly.lensModel) {
        allExifTags['OlympusLensModel'] = oly.lensModel;
        makerNoteLensModel = oly.lensModel;
      }
      if (oly.rawWidth && oly.rawHeight) {
        makerNoteRawWidth = oly.rawWidth;
        makerNoteRawHeight = oly.rawHeight;
        allExifTags['OlympusActiveResolution'] = `${oly.rawWidth} × ${oly.rawHeight}`;
      }
      if (oly.stackedImageMode) {
        stackedImageMode = oly.stackedImageMode;
        allExifTags['StackedImage'] = oly.stackedImageMode;
      }
      if (oly.filmSimulation) {
        allExifTags['OlympusPictureMode'] = oly.filmSimulation;
        makerNoteFilmSim = oly.filmSimulation;
        makerNoteSource = 'OM-System MakerNote (0x0520)';
      }
      if (oly.customStrings.length > 0) {
        allExifTags['MakerNoteFilmString'] = oly.customStrings[0];
        if (!otherValues.some((o) => FILM_KEYWORD_REGEX.test(o.value))) {
          otherValues.unshift({ key: 'MakerNote', value: oly.customStrings[0] });
        }
      }
    } else if (hdr.startsWith('FUJIFILM')) {
      const fuji = parseFujifilmMakerNote(mnBytes);
      if (fuji.filmSimulation) {
        allExifTags['FujifilmFilmMode'] = fuji.filmSimulation;
        makerNoteFilmSim = fuji.filmSimulation;
        makerNoteSource = 'Fujifilm MakerNote (0x1401)';
      }
    } else if (hdr.startsWith('AOC') || hdr.startsWith('PENTAX') || hdr.startsWith('RICOH') || hdr.startsWith('Pentax')) {
      const ricoh = parseRicohPentaxMakerNote(mnBytes);
      if (ricoh.filmSimulation) {
        allExifTags['RicohImageControl'] = ricoh.filmSimulation;
        makerNoteFilmSim = ricoh.filmSimulation;
        makerNoteSource = 'Ricoh MakerNote (0x004F)';
      }
    }
  }

  // Also parse Ricoh / Pentax DNGPrivateData (0xC634) used by GR III / GR IIIx / GR IV DNG files
  if (!makerNoteFilmSim && options?.dngPrivateData && options.dngPrivateData.length > 16) {
    const ricoh = parseRicohPentaxMakerNote(options.dngPrivateData);
    if (ricoh.filmSimulation) {
      allExifTags['RicohImageControl'] = ricoh.filmSimulation;
      makerNoteFilmSim = ricoh.filmSimulation;
      makerNoteSource = 'Ricoh DNGPrivateData (0x004F)';
    }
  }

  // 5. Film Simulation Detection Priority:
  // Priority A: Explicit FilmSimulation / FilmMode / Recipe / ColorProfile tags
  const explicitKeys = [
    'FilmSimulation',
    'CustomFilmSimulation',
    'FilmMode',
    'Recipe',
    'XMP:FilmSimulation',
    'XMP:ColorProfile',
    'XMP:CameraProfile',
    'ColorProfile',
    'CameraProfile',
    'Look',
    'ProfileName',
    'Preset',
    'PictureMode',
  ];
  const extraMeta = {
    otherComment,
    makerNoteLensModel,
    makerNoteRawWidth,
    makerNoteRawHeight,
    stackedImageMode,
    allExifTags,
  };

  for (const k of explicitKeys) {
    const cleaned = cleanMeaningfulString(allExifTags[k]);
    if (cleaned) {
      return {
        filmSimulation: cleanFilmSimulationName(cleaned),
        filmSimulationSource: `EXIF ${k}`,
        ...extraMeta,
      };
    }
  }

  // Priority B: Any "Other" / Comment / Description / XMP / IPTC / MakerNote field matching Film keywords (e.g. "Caduceus FILM 15 Cuban Negative om3.1.AAA...")
  for (const item of otherValues) {
    if (FILM_KEYWORD_REGEX.test(item.value) || /^caduceus\b/i.test(item.value)) {
      return {
        filmSimulation: cleanFilmSimulationName(item.value),
        filmSimulationSource: `Other (${item.key})`,
        ...extraMeta,
      };
    }
  }

  // Priority C: Concise custom text in UserComment / JPEGComment / ImageDescription / XMP Description / IPTC Caption
  for (const item of otherValues) {
    const formatted = cleanFilmSimulationName(item.value);
    if (
      formatted.length <= 64 &&
      !/^(\d{4}[:\-]\d{2}|http|www\.|copyright|©|oi\.share)/i.test(formatted)
    ) {
      return {
        filmSimulation: formatted,
        filmSimulationSource: `Other (${item.key})`,
        ...extraMeta,
      };
    }
  }

  // Priority D: Binary MakerNote PictureMode / Fujifilm FilmMode
  if (makerNoteFilmSim) {
    return {
      filmSimulation: makerNoteFilmSim,
      filmSimulationSource: makerNoteSource,
      ...extraMeta,
    };
  }

  return extraMeta;
}
