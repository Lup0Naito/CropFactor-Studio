import { CustomLutRecord } from '../types';

export interface CompiledCubeLut {
  id: string;
  type: '3d' | '1d';
  size: number;
  size2: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  invSpan: [number, number, number];
  table: Float32Array;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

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

function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function cleanStemName(filename: string): string {
  const base = filename.split(/[/\\]/).pop() || filename;
  const noExt = base.replace(/\.cube$/i, '');
  const spaced = noExt.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return spaced || 'Custom LUT';
}

export function formatLutBadge(lut: Pick<CustomLutRecord, 'type' | 'size'>): string {
  if (lut.type === '1d') return '1D';
  return `${lut.size}³`;
}

export function parseCubeLutFile(text: string, filename: string): CustomLutRecord {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error(`"${filename}" is empty.`);
  }

  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let title = '';
  let size3d: number | null = null;
  let size1d: number | null = null;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    let raw = lines[lineIdx].trim();
    if (!raw || raw.startsWith('#')) continue;

    // Handle TITLE before stripping '#' so names like "Film #2" keep their hash
    if (/^TITLE\b/i.test(raw)) {
      let rest = raw.slice(5).trim();
      if ((rest.startsWith('"') && rest.endsWith('"')) || (rest.startsWith("'") && rest.endsWith("'"))) {
        rest = rest.slice(1, -1).trim();
      } else {
        const hashIdx = rest.indexOf('#');
        if (hashIdx >= 0) rest = rest.slice(0, hashIdx).trim();
      }
      if (rest) title = rest;
      continue;
    }

    const hashIdx = raw.indexOf('#');
    if (hashIdx >= 0) {
      raw = raw.slice(0, hashIdx).trim();
      if (!raw) continue;
    }

    const parts = raw.split(/\s+/);
    const key = parts[0].toUpperCase();

    if (key === 'LUT_3D_SIZE') {
      const n = Number(parts[1]);
      if (!Number.isInteger(n) || n < 2 || n > 129) {
        throw new Error(`Invalid LUT_3D_SIZE "${parts[1] ?? ''}" in "${filename}".`);
      }
      size3d = n;
      continue;
    }

    if (key === 'LUT_1D_SIZE') {
      const n = Number(parts[1]);
      if (!Number.isInteger(n) || n < 2 || n > 65536) {
        throw new Error(`Invalid LUT_1D_SIZE "${parts[1] ?? ''}" in "${filename}".`);
      }
      size1d = n;
      continue;
    }

    if (key === 'DOMAIN_MIN' && parts.length >= 4) {
      const a = Number(parts[1]);
      const b = Number(parts[2]);
      const c = Number(parts[3]);
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
        domainMin = [a, b, c];
      }
      continue;
    }

    if (key === 'DOMAIN_MAX' && parts.length >= 4) {
      const a = Number(parts[1]);
      const b = Number(parts[2]);
      const c = Number(parts[3]);
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
        domainMax = [a, b, c];
      }
      continue;
    }

    if ((key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') && parts.length >= 3) {
      const lo = Number(parts[1]);
      const hi = Number(parts[2]);
      if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
        domainMin = [lo, lo, lo];
        domainMax = [hi, hi, hi];
      }
      continue;
    }

    if (
      key === 'LUT_1D_INPUT_RANGE' ||
      key === 'LUT_3D_INPUT_RANGE' ||
      key === 'LUT_IN_BITDEPTH' ||
      key === 'LUT_OUT_BITDEPTH'
    ) {
      continue;
    }

    if (parts.length === 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
        continue;
      }
    }

    // Ignore unrecognized metadata lines with alphabetic headers; error only on numeric-looking malformed rows
    if (/^[+-.\d]/.test(parts[0])) {
      throw new Error(`Malformed LUT entry on line ${lineIdx + 1} in "${filename}".`);
    }
  }

  if (size3d !== null && size1d !== null) {
    throw new Error(`"${filename}" specifies both 1D and 3D LUT sizes.`);
  }
  if (size3d === null && size1d === null) {
    throw new Error(`"${filename}" is missing LUT_3D_SIZE or LUT_1D_SIZE.`);
  }

  const type: '3d' | '1d' = size3d !== null ? '3d' : '1d';
  const size = (size3d ?? size1d) as number;
  const expectedTriplets = type === '3d' ? size * size * size : size;
  const actualTriplets = values.length / 3;

  if (actualTriplets !== expectedTriplets) {
    throw new Error(
      `"${filename}" expected ${expectedTriplets} RGB entries for ${type.toUpperCase()} size ${size}, found ${actualTriplets}.`,
    );
  }

  for (let ch = 0; ch < 3; ch++) {
    if (!(domainMax[ch] > domainMin[ch])) {
      throw new Error(`Invalid DOMAIN_MIN / DOMAIN_MAX range in "${filename}".`);
    }
  }

  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < dataMin) dataMin = v;
    if (v > dataMax) dataMax = v;
  }

  const valueMin = dataMin >= 0 && dataMax <= 1 ? 0 : dataMin;
  const valueMax = dataMin >= 0 && dataMax <= 1 ? 1 : dataMax > valueMin + 1e-6 ? dataMax : valueMin + 1;
  const invValueSpan = 65535 / (valueMax - valueMin);

  const rawBytes = new Uint8Array(values.length * 2);
  for (let i = 0; i < values.length; i++) {
    const q = Math.round(clamp((values[i] - valueMin) * invValueSpan, 0, 65535));
    rawBytes[i * 2] = q & 0xff;
    rawBytes[i * 2 + 1] = (q >> 8) & 0xff;
  }

  const id = `lut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const baseName = title || cleanStemName(filename);

  return {
    id,
    name: baseName,
    filename: filename.split(/[/\\]/).pop() || filename,
    type,
    size,
    domainMin,
    domainMax,
    valueMin,
    valueMax,
    dataBase64: encodeBytesBase64(rawBytes),
    importedAt: new Date().toISOString(),
  };
}

export function compileCubeLut(record: CustomLutRecord): CompiledCubeLut {
  const bytes = decodeBase64Bytes(record.dataBase64);
  const expectedFloats = (record.type === '3d' ? record.size * record.size * record.size : record.size) * 3;
  const count = Math.min(expectedFloats, Math.floor(bytes.length / 2));
  const table = new Float32Array(expectedFloats);
  const scale = (record.valueMax - record.valueMin) / 65535;
  const offset = record.valueMin;

  for (let i = 0; i < count; i++) {
    const q = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    table[i] = offset + q * scale;
  }

  const invSpan: [number, number, number] = [
    1 / Math.max(1e-6, record.domainMax[0] - record.domainMin[0]),
    1 / Math.max(1e-6, record.domainMax[1] - record.domainMin[1]),
    1 / Math.max(1e-6, record.domainMax[2] - record.domainMin[2]),
  ];

  return {
    id: record.id,
    type: record.type,
    size: record.size,
    size2: record.size * record.size,
    domainMin: record.domainMin,
    domainMax: record.domainMax,
    invSpan,
    table,
  };
}

export function applyCubeLutRgb(
  lut: CompiledCubeLut,
  r: number,
  g: number,
  b: number,
  out: [number, number, number],
): void {
  const size = lut.size;
  const maxIdx = size - 1;
  const table = lut.table;

  const xr = clamp((r - lut.domainMin[0]) * lut.invSpan[0], 0, 1) * maxIdx;
  const xg = clamp((g - lut.domainMin[1]) * lut.invSpan[1], 0, 1) * maxIdx;
  const xb = clamp((b - lut.domainMin[2]) * lut.invSpan[2], 0, 1) * maxIdx;

  if (lut.type === '1d') {
    const r0 = Math.floor(xr);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const dr = xr - r0;

    const g0 = Math.floor(xg);
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const dg = xg - g0;

    const b0 = Math.floor(xb);
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;
    const db = xb - b0;

    out[0] = clamp(table[r0 * 3] + (table[r1 * 3] - table[r0 * 3]) * dr, 0, 1);
    out[1] = clamp(table[g0 * 3 + 1] + (table[g1 * 3 + 1] - table[g0 * 3 + 1]) * dg, 0, 1);
    out[2] = clamp(table[b0 * 3 + 2] + (table[b1 * 3 + 2] - table[b0 * 3 + 2]) * db, 0, 1);
    return;
  }

  const size2 = lut.size2;
  const r0 = Math.floor(xr);
  const g0 = Math.floor(xg);
  const b0 = Math.floor(xb);
  const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
  const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
  const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

  const dr = xr - r0;
  const dg = xg - g0;
  const db = xb - b0;

  // Adobe .cube 3D layout: R changes fastest, then G, then B
  const base = b0 * size2 + g0 * size + r0;
  const dR = (r1 - r0) * 3;
  const dG = (g1 - g0) * size * 3;
  const dB = (b1 - b0) * size2 * 3;
  const i000 = base * 3;
  const i111 = i000 + dR + dG + dB;

  let ia: number;
  let ib: number;
  let w0: number;
  let w1: number;
  let w2: number;
  let w3: number;

  if (dr >= dg && dg >= db) {
    ia = i000 + dR;
    ib = ia + dG;
    w0 = 1 - dr;
    w1 = dr - dg;
    w2 = dg - db;
    w3 = db;
  } else if (dr >= db && db > dg) {
    ia = i000 + dR;
    ib = ia + dB;
    w0 = 1 - dr;
    w1 = dr - db;
    w2 = db - dg;
    w3 = dg;
  } else if (db > dr && dr >= dg) {
    ia = i000 + dB;
    ib = ia + dR;
    w0 = 1 - db;
    w1 = db - dr;
    w2 = dr - dg;
    w3 = dg;
  } else if (dg > dr && dr >= db) {
    ia = i000 + dG;
    ib = ia + dR;
    w0 = 1 - dg;
    w1 = dg - dr;
    w2 = dr - db;
    w3 = db;
  } else if (dg >= db && db > dr) {
    ia = i000 + dG;
    ib = ia + dB;
    w0 = 1 - dg;
    w1 = dg - db;
    w2 = db - dr;
    w3 = dr;
  } else {
    ia = i000 + dB;
    ib = ia + dG;
    w0 = 1 - db;
    w1 = db - dg;
    w2 = dg - dr;
    w3 = dr;
  }

  out[0] = clamp(w0 * table[i000] + w1 * table[ia] + w2 * table[ib] + w3 * table[i111], 0, 1);
  out[1] = clamp(w0 * table[i000 + 1] + w1 * table[ia + 1] + w2 * table[ib + 1] + w3 * table[i111 + 1], 0, 1);
  out[2] = clamp(w0 * table[i000 + 2] + w1 * table[ia + 2] + w2 * table[ib + 2] + w3 * table[i111 + 2], 0, 1);
}

// Global in-memory LUT registry + compiled cache for fast pipeline lookups
let registeredCustomLuts: CustomLutRecord[] = [];
const compiledCache = new Map<string, { sig: string; compiled: CompiledCubeLut }>();

export function setRegisteredCustomLuts(luts: CustomLutRecord[]): void {
  registeredCustomLuts = luts;
  const activeIds = new Set(luts.map((l) => l.id));
  for (const key of compiledCache.keys()) {
    if (!activeIds.has(key)) compiledCache.delete(key);
  }
}

export function getRegisteredCustomLuts(): CustomLutRecord[] {
  return registeredCustomLuts;
}

export function getCompiledCustomLutById(id: string): CompiledCubeLut | undefined {
  const rec = registeredCustomLuts.find((l) => l.id === id);
  if (!rec) return undefined;
  const sig = `${rec.id}:${rec.dataBase64.length}:${rec.size}:${rec.type}`;
  const hit = compiledCache.get(id);
  if (hit && hit.sig === sig) return hit.compiled;
  const compiled = compileCubeLut(rec);
  compiledCache.set(id, { sig, compiled });
  return compiled;
}
