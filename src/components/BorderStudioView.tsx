import React, { useEffect, useRef, useState } from 'react';
import { Download, Frame, PanelRightClose, PanelRightOpen, RotateCcw, Type } from 'lucide-react';
import { createDefaultBorder } from '../data/filmSimulations';
import { BORDER_TEMPLATES, renderFramedPhoto } from '../engine/borderRenderer';
import { renderEditedImage } from '../engine/imagePipeline';
import { resolvePhotoFullDataUrl } from '../engine/imageSourceLoader';
import { getCachedNeuralDenoise, getCachedNeuralSharpen, getCachedNeuralUnblur } from '../engine/neuralDenoiseCache';
import { BorderAspect, BorderSettings, CatalogPhoto } from '../types';
import { SliderControl } from './SliderControl';

interface BorderStudioViewProps {
  photos: CatalogPhoto[];
  activePhoto: CatalogPhoto | null;
  onSelectPhoto: (id: string) => void;
  onUpdateBorder: (photoId: string, border: BorderSettings) => void;
  onOpenExport: () => void;
  rightSidebarOpen: boolean;
  onToggleRightSidebar: () => void;
}

const COLOR_PRESETS = [
  { name: 'Museum White', bg: '#f8f8f5', text: '#17171a', accent: '#b89650' },
  { name: 'Instax Cream', bg: '#f6f4ee', text: '#23201c', accent: '#c94a38' },
  { name: 'Slide Kraft', bg: '#ece8de', text: '#262420', accent: '#b91c1c' },
  { name: 'Fuji Crisp', bg: '#ffffff', text: '#141416', accent: '#009b4d' },
  { name: 'XPan Noir', bg: '#0b0c0f', text: '#f3f4f6', accent: '#d4a94f' },
  { name: 'Amber Film', bg: '#0c0c0e', text: '#f59e0b', accent: '#f59e0b' },
];

const ASPECT_OPTIONS: Array<{ value: BorderAspect; label: string }> = [
  { value: 'auto', label: 'Original' },
  { value: '65:24', label: 'XPan 65:24' },
  { value: '2.39:1', label: '2.39:1 Scope' },
  { value: '16:9', label: '16:9' },
  { value: '3:2', label: '3:2' },
  { value: '4:3', label: '4:3' },
  { value: '5:4', label: '5:4' },
  { value: '1:1', label: '1:1 Square' },
  { value: '4:5', label: '4:5 IG' },
  { value: '3:4', label: '3:4 Instax' },
];

export const BorderStudioView: React.FC<BorderStudioViewProps> = ({
  photos,
  activePhoto,
  onSelectPhoto,
  onUpdateBorder,
  onOpenExport,
  rightSidebarOpen,
  onToggleRightSidebar,
}) => {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const editedPhotoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [editedRev, setEditedRev] = useState(0);

  // Render the edited base photo once when photo or edits change
  useEffect(() => {
    if (!activePhoto) return;
    let cancelled = false;
    (async () => {
      const fullUrl = await resolvePhotoFullDataUrl(activePhoto);
      if (cancelled || !fullUrl) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        const neuralCanvas = getCachedNeuralDenoise(activePhoto.id, activePhoto.edits.aiNeuralModelId);
        const unblurCanvas = getCachedNeuralUnblur(activePhoto.id, activePhoto.edits.aiUnblurModelId);
        const sharpenCanvas = getCachedNeuralSharpen(activePhoto.id, activePhoto.edits.aiSharpenModelId);
        const res = renderEditedImage(img, activePhoto.edits, activePhoto.exif, 1100, neuralCanvas, unblurCanvas, {
          neuralSharpenCanvas: sharpenCanvas,
        });
        editedPhotoCanvasRef.current = res.canvas;
        setEditedRev((r) => r + 1);
      };
      img.src = fullUrl;
    })();
    return () => {
      cancelled = true;
    };
  }, [activePhoto?.id, activePhoto?.dataUrl, activePhoto?.filePath, activePhoto?.edits, activePhoto?.exif]);

  // Re-render EXIF border instantaneously whenever border settings change
  useEffect(() => {
    if (!activePhoto || !editedPhotoCanvasRef.current || !previewCanvasRef.current) return;
    const framed = renderFramedPhoto(
      editedPhotoCanvasRef.current,
      activePhoto.exif,
      activePhoto.edits,
      activePhoto.border
    );
    const target = previewCanvasRef.current;
    target.width = framed.width;
    target.height = framed.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(framed, 0, 0);
  }, [activePhoto?.border, activePhoto?.exif, activePhoto?.edits, editedRev]);

  if (!activePhoto) {
    return (
      <div className="workspace" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
        Select a photo from the Catalog to design an EXIF border frame.
      </div>
    );
  }

  const border = activePhoto.border;
  const patchBorder = (patch: Partial<BorderSettings>) => {
    onUpdateBorder(activePhoto.id, { ...border, ...patch });
  };

  return (
    <div className="workspace">
      {/* CENTER FRAMED PREVIEW + FILMSTRIP */}
      <div className="develop-center">
        <div className="viewport-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Frame size={14} color="var(--accent-gold)" />
            <span style={{ fontWeight: 700 }}>EXIF Border & Print Frame Studio</span>
            <span className="chip">{activePhoto.filename}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={() => onUpdateBorder(activePhoto.id, createDefaultBorder())}
            >
              <RotateCcw size={12} /> Reset Frame
            </button>
            <button className="btn btn-primary btn-sm" onClick={onOpenExport}>
              <Download size={12} /> Export Framed Photo
            </button>
            <button
              className="btn btn-sm btn-icon"
              onClick={onToggleRightSidebar}
              title={rightSidebarOpen ? 'Collapse Right Sidebar (])' : 'Expand Right Sidebar (])'}
            >
              {rightSidebarOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            </button>
          </div>
        </div>

        <div className="viewport-stage">
          <canvas
            ref={previewCanvasRef}
            style={{
              maxWidth: '84%',
              maxHeight: '82%',
              width: 'auto',
              height: 'auto',
              boxShadow: '0 24px 60px rgba(0,0,0,0.68)',
              borderRadius: 2,
            }}
          />
        </div>

        <div className="filmstrip">
          {photos.map((p) => (
            <div
              key={p.id}
              className={`filmstrip-item ${p.id === activePhoto.id ? 'active' : ''}`}
              onClick={() => onSelectPhoto(p.id)}
              title={p.filename}
            >
              <img src={p.thumbUrl || p.dataUrl} alt={p.filename} />
              <span className="filmstrip-badge">{p.exif.rawFormat ?? 'IMG'}</span>
            </div>
          ))}
        </div>
      </div>

      {/* RIGHT BORDER STUDIO INSPECTOR */}
      <aside className={`inspector-right ${rightSidebarOpen ? '' : 'collapsed'}`}>
        <div className="inspector-scroll">
          {/* Master Toggle & Templates */}
          <div className="panel-section">
            <div className="panel-section-header">
              <div className="panel-section-title">EXIF Border Frame</div>
              <div
                className={`switch ${border.enabled ? 'on' : ''}`}
                onClick={() => patchBorder({ enabled: !border.enabled })}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 270, overflowY: 'auto', paddingRight: 2 }}>
              {BORDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  className={`film-card ${border.template === tpl.id ? 'active' : ''}`}
                  style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3, padding: '8px 10px', flexShrink: 0 }}
                  onClick={() =>
                    patchBorder({
                      enabled: true,
                      template: tpl.id,
                      ...tpl.defaults,
                    })
                  }
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 12 }}>{tpl.name}</span>
                    <span className="chip" style={{ fontSize: 9.5, padding: '1px 6px' }}>{tpl.tag}</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.35 }}>{tpl.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Photo Crop Inside Frame (XPan 65:24, Polaroid 1:1, Instax 3:4, etc.) */}
          <div className="panel-section">
            <div className="panel-section-title">Photo Crop Ratio (XPan / Instant / Print)</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
              {ASPECT_OPTIONS.map((ar) => (
                <button
                  key={`crop-${ar.value}`}
                  className={`btn btn-sm ${(border.photoCropAspect ?? 'auto') === ar.value ? 'btn-active' : ''}`}
                  onClick={() => patchBorder({ photoCropAspect: ar.value })}
                >
                  {ar.label}
                </button>
              ))}
            </div>
            {(border.photoCropAspect ?? 'auto') !== 'auto' && (
              <SliderControl
                label="Crop Framing Shift"
                value={border.photoCropOffset ?? 0}
                min={-50}
                max={50}
                defaultValue={0}
                unit="%"
                onChange={(v) => patchBorder({ photoCropOffset: v })}
              />
            )}
          </div>

          {/* Layout & Geometry */}
          <div className="panel-section">
            <div className="panel-section-title">Outer Frame Aspect &amp; Geometry</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
              {ASPECT_OPTIONS.map((ar) => (
                <button
                  key={`outer-${ar.value}`}
                  className={`btn btn-sm ${border.aspect === ar.value ? 'btn-active' : ''}`}
                  onClick={() => patchBorder({ aspect: ar.value })}
                >
                  {ar.value === 'auto' ? 'Auto Fit' : ar.label}
                </button>
              ))}
            </div>
            <SliderControl
              label="Border Padding"
              value={border.paddingPct}
              min={2}
              max={20}
              defaultValue={6}
              unit="%"
              onChange={(v) => patchBorder({ paddingPct: v })}
            />
            <SliderControl
              label="Footer / Instant Chin Height"
              value={border.bottomBarScale}
              min={0.7}
              max={2.6}
              step={0.05}
              defaultValue={1.0}
              unit="×"
              onChange={(v) => patchBorder({ bottomBarScale: v })}
            />
            <SliderControl
              label="Photo Corner Radius"
              value={border.cornerRadius}
              min={0}
              max={24}
              unit="px"
              onChange={(v) => patchBorder({ cornerRadius: v })}
            />
            <label className="toggle-row">
              <span>Print Drop Shadow</span>
              <div
                className={`switch ${border.dropShadow ? 'on' : ''}`}
                onClick={() => patchBorder({ dropShadow: !border.dropShadow })}
              />
            </label>
          </div>

          {/* Colors & Typography */}
          <div className="panel-section">
            <div className="panel-section-title">
              <Type size={12} /> Palette & Typography
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
              {COLOR_PRESETS.map((cp) => (
                <button
                  key={cp.name}
                  className="btn btn-sm"
                  style={{ fontSize: 10.5, gap: 5 }}
                  onClick={() => patchBorder({ bgColor: cp.bg, textColor: cp.text, accentColor: cp.accent })}
                >
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 3,
                      background: cp.bg,
                      border: `2px solid ${cp.accent}`,
                      flexShrink: 0,
                    }}
                  />
                  {cp.name.split(' ')[0]}
                </button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginTop: 2 }}>
              <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                Matte BG
                <input
                  type="color"
                  value={border.bgColor}
                  onChange={(e) => patchBorder({ bgColor: e.target.value })}
                  style={{ width: '100%', height: 26, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              </label>
              <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                Text Color
                <input
                  type="color"
                  value={border.textColor}
                  onChange={(e) => patchBorder({ textColor: e.target.value })}
                  style={{ width: '100%', height: 26, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              </label>
              <label style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                Accent
                <input
                  type="color"
                  value={border.accentColor}
                  onChange={(e) => patchBorder({ accentColor: e.target.value })}
                  style={{ width: '100%', height: 26, border: 'none', background: 'transparent', cursor: 'pointer' }}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
              {(['sans', 'serif', 'mono'] as const).map((ff) => (
                <button
                  key={ff}
                  className={`btn btn-sm ${border.fontFamily === ff ? 'btn-active' : ''}`}
                  onClick={() => patchBorder({ fontFamily: ff })}
                >
                  {ff === 'sans' ? 'Modern Sans' : ff === 'serif' ? 'Gallery Serif' : 'Film Mono'}
                </button>
              ))}
            </div>

            <SliderControl
              label="Font Size Scale"
              value={border.fontSizeScale}
              min={0.7}
              max={1.5}
              step={0.05}
              defaultValue={1.0}
              unit="×"
              onChange={(v) => patchBorder({ fontSizeScale: v })}
            />
          </div>

          {/* EXIF Fields Toggles */}
          <div className="panel-section">
            <div className="panel-section-title">Camera EXIF Data Fields</div>
            {(
              [
                ['showBrandBadge', 'Brand Badge / Accent Bar'],
                ['showCamera', 'Camera Body Model'],
                ['showLens', 'Lens Name'],
                ['showFocalLength', 'Focal Length (mm)'],
                ['showFocal35mm', '35mm Equivalent (MFT / APS-C / GFX)'],
                ['showAperture', 'Aperture (f-stop)'],
                ['showShutter', 'Shutter Speed'],
                ['showIso', 'ISO Sensitivity'],
                ['showFilmSim', 'Film Simulation / OM Profile'],
                ['showDate', 'Date Captured'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="toggle-row">
                <span>{label}</span>
                <div
                  className={`switch ${border[key] ? 'on' : ''}`}
                  onClick={() => patchBorder({ [key]: !border[key] })}
                />
              </label>
            ))}
          </div>

          {/* Custom Credits & Manual EXIF Overrides */}
          <div className="panel-section">
            <div className="panel-section-title">Credits & Manual Lens Override</div>
            <input
              className="input"
              placeholder="Photographer Name (© Credit)"
              value={border.photographerName}
              onChange={(e) => patchBorder({ photographerName: e.target.value })}
            />
            <input
              className="input"
              placeholder="Instagram Handle (e.g. @yourhandle)"
              value={border.instagramHandle ?? ''}
              onChange={(e) => patchBorder({ instagramHandle: e.target.value })}
            />
            <input
              className="input"
              placeholder="Location or Custom Caption (e.g. Kyoto, Japan)"
              value={border.customCaption}
              onChange={(e) => patchBorder({ customCaption: e.target.value })}
            />
            <input
              className="input"
              placeholder="Override Camera Text (optional)"
              value={border.overrideCameraText}
              onChange={(e) => patchBorder({ overrideCameraText: e.target.value })}
            />
            <input
              className="input"
              placeholder="Override Lens Text (e.g. Voigtländer 25mm F0.95)"
              value={border.overrideLensText}
              onChange={(e) => patchBorder({ overrideLensText: e.target.value })}
            />
            <input
              className="input"
              placeholder="Override Film Simulation (e.g. Classic Chrome / Cuban Negative)"
              value={border.overrideFilmSimText ?? ''}
              onChange={(e) => patchBorder({ overrideFilmSimText: e.target.value })}
            />
          </div>
        </div>
      </aside>
    </div>
  );
};
