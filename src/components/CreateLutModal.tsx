import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Info, Layers, Save, Sparkles, X } from 'lucide-react';
import { getFilmSimulationById } from '../data/filmSimulations';
import { applyCubeLutRgb, compileCubeLut } from '../engine/cubeLut';
import {
  analyzeEditsForLut,
  bakeEditsToCustomLut,
  exportCustomLutFile,
  LutGridSize,
  sanitizeCubeFilename,
} from '../engine/lutBaker';
import { CatalogPhoto, CustomLutRecord } from '../types';

interface CreateLutModalProps {
  activePhoto: CatalogPhoto;
  onSaveLutToLibrary: (lut: CustomLutRecord) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const GRID_OPTIONS: Array<{ size: LutGridSize; label: string; sub: string }> = [
  { size: 17, label: '17³', sub: 'Compact / Camera' },
  { size: 33, label: '33³', sub: 'Standard (Best)' },
  { size: 65, label: '65³', sub: 'Mastering' },
];

function computeDefaultLutName(photo: CatalogPhoto): string {
  const film = getFilmSimulationById(photo.edits.filmSimulation);
  if (film.id !== 'none') {
    return `${film.name} Look`;
  }
  const stem = photo.filename.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  return stem ? `${stem} Look` : 'Custom Look';
}

export const CreateLutModal: React.FC<CreateLutModalProps> = ({
  activePhoto,
  onSaveLutToLibrary,
  onClose,
  onNotify,
}) => {
  const [name, setName] = useState<string>(() => computeDefaultLutName(activePhoto));
  const [size, setSize] = useState<LutGridSize>(33);
  const [includeExposure, setIncludeExposure] = useState(true);
  const [includeWhiteBalance, setIncludeWhiteBalance] = useState(true);
  const [includeFilmSimulation, setIncludeFilmSimulation] = useState(true);
  const [includeAstroColor, setIncludeAstroColor] = useState(true);
  const [busy, setBusy] = useState(false);

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lutCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbImgRef = useRef<HTMLImageElement | null>(null);
  const [thumbReady, setThumbReady] = useState(false);

  const edits = activePhoto.edits;
  const outputFilename = sanitizeCubeFilename(name);

  const analysis = useMemo(
    () =>
      analyzeEditsForLut(edits, {
        includeExposure,
        includeWhiteBalance,
        includeFilmSimulation,
        includeAstroColor,
      }),
    [edits, includeExposure, includeWhiteBalance, includeFilmSimulation, includeAstroColor]
  );

  // Load thumbnail image once for live Original vs Baked LUT preview
  useEffect(() => {
    const src = activePhoto.thumbUrl || activePhoto.dataUrl;
    if (!src) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      thumbImgRef.current = img;
      setThumbReady(true);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [activePhoto.thumbUrl, activePhoto.dataUrl]);

  // Render live side-by-side preview using a fast 17³ baked LUT
  useEffect(() => {
    if (!thumbReady || !thumbImgRef.current) return;
    const img = thumbImgRef.current;
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    const maxDim = 240;
    const scale = Math.min(1, maxDim / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));

    const origCanvas = origCanvasRef.current;
    const lutCanvas = lutCanvasRef.current;
    if (!origCanvas || !lutCanvas) return;

    origCanvas.width = w;
    origCanvas.height = h;
    lutCanvas.width = w;
    lutCanvas.height = h;

    const octx = origCanvas.getContext('2d', { willReadFrequently: true });
    const lctx = lutCanvas.getContext('2d', { willReadFrequently: true });
    if (!octx || !lctx) return;

    octx.drawImage(img, 0, 0, w, h);
    const imgData = octx.getImageData(0, 0, w, h);
    const d = imgData.data;

    const previewLut = compileCubeLut(
      bakeEditsToCustomLut(edits, {
        name: 'preview',
        size: 17,
        includeExposure,
        includeWhiteBalance,
        includeFilmSimulation,
        includeAstroColor,
      })
    );

    const out: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      applyCubeLutRgb(previewLut, d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, out);
      d[i] = Math.round(out[0] * 255);
      d[i + 1] = Math.round(out[1] * 255);
      d[i + 2] = Math.round(out[2] * 255);
    }
    lctx.putImageData(imgData, 0, 0);
  }, [thumbReady, edits, includeExposure, includeWhiteBalance, includeFilmSimulation, includeAstroColor]);

  const buildLutRecord = (): CustomLutRecord =>
    bakeEditsToCustomLut(edits, {
      name: name.trim() || 'Custom LUT',
      size,
      includeExposure,
      includeWhiteBalance,
      includeFilmSimulation,
      includeAstroColor,
    });

  const buildComments = (): string[] => {
    const comments: string[] = [`Source photo: ${activePhoto.filename}`];
    if (analysis.activeBakedItems.length > 0) {
      comments.push(`Included: ${analysis.activeBakedItems.join(', ')}`);
    }
    return comments;
  };

  const handleExportOnly = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Allow UI to show busy state before baking 65³ table
      await new Promise((r) => window.setTimeout(r, 15));
      const record = buildLutRecord();
      const res = await exportCustomLutFile(record, buildComments());
      if (res.saved) {
        onNotify(`Exported ${size}³ .cube LUT to ${res.filePath || res.filename}`);
      } else if (res.error) {
        onNotify(`Export failed: ${res.error}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveToLibrary = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await new Promise((r) => window.setTimeout(r, 15));
      const record = buildLutRecord();
      onSaveLutToLibrary(record);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await new Promise((r) => window.setTimeout(r, 15));
      const record = buildLutRecord();
      onSaveLutToLibrary(record);
      const res = await exportCustomLutFile(record, buildComments());
      if (res.saved) {
        onNotify(
          `Saved ${size}³ LUT "${record.name}" to library & exported ${res.filePath || res.filename}`
        );
      } else if (res.error) {
        onNotify(`Saved "${record.name}" to library, but export failed: ${res.error}`);
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const wbSummary = [
    edits.temperature !== 0 ? `Temp ${edits.temperature > 0 ? '+' : ''}${edits.temperature}` : '',
    edits.tint !== 0 ? `Tint ${edits.tint > 0 ? '+' : ''}${edits.tint}` : '',
    edits.wbShiftR !== 0 ? `R${edits.wbShiftR > 0 ? '+' : ''}${edits.wbShiftR}` : '',
    edits.wbShiftB !== 0 ? `B${edits.wbShiftB > 0 ? '+' : ''}${edits.wbShiftB}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 560, maxHeight: '92vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Layers size={16} /> Create 3D .cube LUT from Settings
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose} disabled={busy}>
            <X size={16} />
          </button>
        </div>

        {/* Live Side-by-Side Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
            background: 'var(--bg-stage)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 8,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Original
            </span>
            <canvas
              ref={origCanvasRef}
              style={{ maxWidth: '100%', maxHeight: 145, borderRadius: 4, display: 'block', background: '#000' }}
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase' }}>
              Baked LUT Preview
            </span>
            <canvas
              ref={lutCanvasRef}
              style={{ maxWidth: '100%', maxHeight: 145, borderRadius: 4, display: 'block', background: '#000' }}
            />
          </div>
        </div>

        {/* Name & Resolution */}
        <div className="panel-section">
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>LUT Name</span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace" }}>
                {outputFilename}
              </span>
            </div>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Golden Hour Street Look"
              autoFocus
            />
          </div>

          <div>
            <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 5 }}>3D Grid Resolution</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              {GRID_OPTIONS.map((opt) => (
                <button
                  key={opt.size}
                  type="button"
                  className={`btn btn-sm ${size === opt.size ? 'btn-active' : ''}`}
                  style={{ flexDirection: 'column', gap: 1, padding: '6px 8px', height: 'auto' }}
                  onClick={() => setSize(opt.size)}
                >
                  <span style={{ fontWeight: 700, fontSize: 12 }}>{opt.label}</span>
                  <span style={{ fontSize: 9.5, opacity: 0.85 }}>{opt.sub}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Baking Options */}
        <div className="panel-section">
          <div className="panel-section-title">Include in LUT</div>

          <div className="toggle-row" onClick={() => setIncludeExposure((v) => !v)}>
            <div>
              <div style={{ fontWeight: 600 }}>Include Exposure</div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {analysis.hasExposure
                  ? `Current: ${edits.exposure > 0 ? '+' : ''}${edits.exposure.toFixed(2)} EV`
                  : 'Currently neutral (0.00 EV)'}
              </div>
            </div>
            <div className={`switch ${includeExposure ? 'on' : ''}`} />
          </div>

          <div className="toggle-row" onClick={() => setIncludeWhiteBalance((v) => !v)}>
            <div>
              <div style={{ fontWeight: 600 }}>Include White Balance</div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {analysis.hasWhiteBalance ? wbSummary : 'Currently neutral (Temp / Tint / Shift at 0)'}
              </div>
            </div>
            <div className={`switch ${includeWhiteBalance ? 'on' : ''}`} />
          </div>

          {edits.filmSimulation !== 'none' && (
            <div className="toggle-row" onClick={() => setIncludeFilmSimulation((v) => !v)}>
              <div>
                <div style={{ fontWeight: 600 }}>Include Active Film Simulation / LUT</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {analysis.activeFilmName ?? edits.filmSimulation} ({edits.filmIntensity}% intensity)
                </div>
              </div>
              <div className={`switch ${includeFilmSimulation ? 'on' : ''}`} />
            </div>
          )}

          {analysis.hasAstroColor && (
            <div className="toggle-row" onClick={() => setIncludeAstroColor((v) => !v)}>
              <div>
                <div style={{ fontWeight: 600 }}>Include Astro Color Stretch</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  Black Point, Arcsinh Stretch, SCNR Green &amp; H-Alpha Boost
                </div>
              </div>
              <div className={`switch ${includeAstroColor ? 'on' : ''}`} />
            </div>
          )}
        </div>

        {/* Summary Chips & Spatial Notice */}
        <div className="panel-section">
          <div className="panel-section-title">
            <Sparkles size={12} /> Encoded Adjustments
          </div>
          {analysis.activeBakedItems.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {analysis.activeBakedItems.map((item) => (
                <span key={item} className="chip chip-gold">
                  {item}
                </span>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              No color or tone adjustments active — this will bake a neutral identity LUT.
            </div>
          )}

          {analysis.skippedSpatialItems.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: 7,
                alignItems: 'flex-start',
                fontSize: 10.5,
                lineHeight: 1.45,
                color: 'var(--text-secondary)',
                background: 'var(--bg-input)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '7px 9px',
              }}
            >
              <Info size={13} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>Not encoded in .cube LUTs:</strong> {analysis.skippedSpatialItems.join(', ')}. Spatial &amp;
                geometry tools cannot be stored in color lookup tables — save a <strong>Studio Preset</strong> if you
                want to copy those settings too.
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            paddingTop: 2,
          }}
        >
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={handleExportOnly} disabled={busy}>
              <Download size={12} /> {busy ? 'Baking...' : 'Export .cube Only'}
            </button>
            <button className="btn btn-sm" onClick={handleSaveToLibrary} disabled={busy}>
              <Save size={12} /> Save to LUT Library
            </button>
            <button className="btn btn-sm btn-primary" onClick={handleSaveAndExport} disabled={busy}>
              <Download size={12} /> {busy ? 'Baking...' : 'Save & Export .cube'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
