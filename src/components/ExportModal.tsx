import React, { useEffect, useMemo, useState } from 'react';
import { Cpu, Download, FolderHeart, FolderOpen, FolderPlus, ShieldCheck, Sparkles, X } from 'lucide-react';
import { renderFramedPhoto } from '../engine/borderRenderer';
import { getEffectiveDimensions, resolvePixelCrop } from '../engine/cropUtils';
import { embedExifInDataUrl } from '../engine/exifWriter';
import { renderEditedImage } from '../engine/imagePipeline';
import { resolvePhotoFullDataUrl } from '../engine/imageSourceLoader';
import { computeLocalNeuralUpscaleCanvas, getCachedNeuralDenoise, getCachedNeuralSharpen, getCachedNeuralUnblur } from '../engine/neuralDenoiseCache';
import { AiDenoiseTileProgress, CatalogAlbum, CatalogPhoto } from '../types';
import { joinDisplayPath } from '../utils/platform';
import { SliderControl } from './SliderControl';

export interface ExportToCatalogPayload {
  albumId: string;
  filename: string;
  filePath?: string;
  dataUrl: string;
  thumbUrl: string;
  width: number;
  height: number;
  format: 'jpeg' | 'png' | 'webp';
  fileSizeBytes: number;
  includeBorder: boolean;
  includeExif: boolean;
}

interface ExportModalProps {
  photo: CatalogPhoto;
  albums: CatalogAlbum[];
  editedPhotosDir: string;
  selectedUpscaleModelId?: string;
  onPickEditedPhotosDir: () => Promise<string | null>;
  onCreateAlbum: (name: string, parentId?: string) => string;
  onAddExportedPhotoToCatalog: (payload: ExportToCatalogPayload) => void;
  onOpenUpscaleModels: () => void;
  onClose: () => void;
  onExportSuccess: (message: string) => void;
}

function getAlbumPathSegments(albumId: string, albums: CatalogAlbum[]): string[] {
  const byId = new Map(albums.map((a) => [a.id, a]));
  const segments: string[] = [];
  const seen = new Set<string>();
  let cur = byId.get(albumId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    segments.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return segments;
}

function buildCanvasThumbnailUrl(sourceCanvas: HTMLCanvasElement): string {
  const scale = Math.min(1, 440 / Math.max(1, sourceCanvas.width, sourceCanvas.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  c.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, c.width, c.height);
  }
  return c.toDataURL('image/jpeg', 0.84);
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.max(0, Math.round((b64Len * 3) / 4));
}

export const ExportModal: React.FC<ExportModalProps> = ({
  photo,
  albums,
  editedPhotosDir,
  selectedUpscaleModelId,
  onPickEditedPhotosDir,
  onCreateAlbum,
  onAddExportedPhotoToCatalog,
  onOpenUpscaleModels,
  onClose,
  onExportSuccess,
}) => {
  const originalBaseName = photo.filename.replace(/\.[^.]+$/, '');
  const [destination, setDestination] = useState<'disk' | 'album'>('disk');
  const [targetAlbumId, setTargetAlbumId] = useState<string>(() => photo.albums[0] ?? albums[0]?.id ?? '');
  const [addToCatalogAlbum, setAddToCatalogAlbum] = useState(true);
  const [showNewAlbumInline, setShowNewAlbumInline] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState('');
  const [newAlbumParentId, setNewAlbumParentId] = useState<string>('');
  const [format, setFormat] = useState<'jpeg' | 'png' | 'webp'>('jpeg');
  const [quality, setQuality] = useState(94);
  const [maxQuality, setMaxQuality] = useState<boolean>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('cropfactor_export_max_quality') : null;
      return saved === '1';
    } catch {
      return false;
    }
  });
  const [includeBorder, setIncludeBorder] = useState(photo.border.enabled);
  const [includeExif, setIncludeExif] = useState<boolean>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('cropfactor_export_include_exif') : null;
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [superRes2x, setSuperRes2x] = useState(photo.edits.aiSuperRes2x);
  const [customName, setCustomName] = useState(
    `${originalBaseName}${photo.border.enabled ? '_framed' : '_edited'}`
  );
  const [nameEditedManually, setNameEditedManually] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [upscaleProgress, setUpscaleProgress] = useState<AiDenoiseTileProgress | null>(null);

  const albumOptions = useMemo(
    () =>
      albums.map((a) => ({
        id: a.id,
        segments: getAlbumPathSegments(a.id, albums),
        label: getAlbumPathSegments(a.id, albums).join(' / '),
      })),
    [albums]
  );

  useEffect(() => {
    if ((!targetAlbumId || !albums.some((a) => a.id === targetAlbumId)) && albums.length > 0) {
      setTargetAlbumId(albums[0].id);
    }
  }, [albums, targetAlbumId]);

  useEffect(() => {
    if (!window.electronAPI?.isElectron) return;
    return window.electronAPI.onAiUpscaleProgress((prog) => {
      setUpscaleProgress(prog);
    });
  }, []);

  const ext = format === 'jpeg' ? 'jpg' : format;
  const sanitizedBase =
    customName
      .trim()
      .replace(/[<>:"/\\|?*]+/g, '_')
      .replace(/\.(jpe?g|png|webp)$/i, '') || originalBaseName;
  const finalFilename = `${sanitizedBase}.${ext}`;

  const handleToggleBorder = () => {
    setIncludeBorder((prev) => {
      const next = !prev;
      if (!nameEditedManually) {
        setCustomName(`${originalBaseName}${next ? '_framed' : '_edited'}`);
      }
      return next;
    });
  };

  const { effW, effH } = getEffectiveDimensions(
    photo.exif.width || 1,
    photo.exif.height || 1,
    photo.edits.quarterTurns ?? 0
  );
  const { cropW, cropH } = resolvePixelCrop(photo.edits, effW, effH);
  const srScale = superRes2x
    ? Math.min(2, 12000 / Math.max(cropW, cropH))
    : 1;
  const outW = Math.round(cropW * srScale);
  const outH = Math.round(cropH * srScale);

  const handleCreateInlineAlbum = () => {
    const trimmed = newAlbumName.trim();
    if (!trimmed) return;
    const createdId = onCreateAlbum(trimmed, newAlbumParentId || undefined);
    setTargetAlbumId(createdId);
    setNewAlbumName('');
    setNewAlbumParentId('');
    setShowNewAlbumInline(false);
  };

  const selectedAlbumOption = albumOptions.find((o) => o.id === targetAlbumId);

  const handleExport = async () => {
    const isElectron = Boolean(window.electronAPI?.isElectron);
    let resolvedRootDir = editedPhotosDir;

    if (destination === 'album') {
      if (!selectedAlbumOption) {
        onExportSuccess('Please select or create an Album first.');
        return;
      }
      if (isElectron && !resolvedRootDir) {
        const picked = await onPickEditedPhotosDir();
        if (!picked) return;
        resolvedRootDir = picked;
      }
    }

    setExporting(true);
    try {
      const fullUrl = await resolvePhotoFullDataUrl(photo);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = fullUrl;
      });

      const neuralCanvas = getCachedNeuralDenoise(photo.id, photo.edits.aiNeuralModelId);
      const unblurCanvas = getCachedNeuralUnblur(photo.id, photo.edits.aiUnblurModelId);
      const sharpenCanvas = getCachedNeuralSharpen(photo.id, photo.edits.aiSharpenModelId);
      const useLocalOnnxUpscale = Boolean(superRes2x && selectedUpscaleModelId && isElectron);

      // Render edited photo (if using local ONNX 2x upscaler, render 1x first then run ONNX 2x neural pass!)
      const editedRes = renderEditedImage(
        img,
        { ...photo.edits, aiSuperRes2x: superRes2x && !useLocalOnnxUpscale },
        photo.exif,
        0,
        neuralCanvas,
        unblurCanvas,
        { neuralSharpenCanvas: sharpenCanvas }
      );

      let workingCanvas = editedRes.canvas;
      if (useLocalOnnxUpscale && selectedUpscaleModelId) {
        setUpscaleProgress({
          modelId: selectedUpscaleModelId,
          tile: 0,
          totalTiles: 1,
          percent: 2,
          providerUsed: 'Initializing Local 2× ONNX...',
        });
        const upRes = await computeLocalNeuralUpscaleCanvas(workingCanvas, selectedUpscaleModelId);
        workingCanvas = upRes.canvas;
      }

      const finalCanvas = includeBorder
        ? renderFramedPhoto(
            workingCanvas,
            photo.exif,
            photo.edits,
            { ...photo.border, enabled: true }
          )
        : workingCanvas;

      const mime =
        format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
      let dataUrl =
        format === 'png'
          ? finalCanvas.toDataURL(mime)
          : finalCanvas.toDataURL(mime, maxQuality ? 1 : quality / 100);
      if (includeExif) {
        dataUrl = embedExifInDataUrl(dataUrl, {
          format,
          exif: photo.exif,
          edits: photo.edits,
          border: photo.border,
          width: finalCanvas.width,
          height: finalCanvas.height,
        });
      }
      const defaultName = finalFilename;

      if (destination === 'album' && selectedAlbumOption) {
        const thumbUrl = buildCanvasThumbnailUrl(finalCanvas);

        if (isElectron && window.electronAPI) {
          const res = await window.electronAPI.saveExportToAlbum({
            rootDir: resolvedRootDir,
            albumPathSegments: selectedAlbumOption.segments,
            filename: defaultName,
            dataUrl,
            sourceFilePath: photo.filePath,
          });
          if (res.error) {
            onExportSuccess(res.error);
            return;
          }
          if (res.saved) {
            if (addToCatalogAlbum) {
              onAddExportedPhotoToCatalog({
                albumId: selectedAlbumOption.id,
                filename: res.filename || defaultName,
                filePath: res.filePath,
                dataUrl,
                thumbUrl,
                width: finalCanvas.width,
                height: finalCanvas.height,
                format,
                fileSizeBytes: res.fileSizeBytes ?? estimateDataUrlBytes(dataUrl),
                includeBorder,
                includeExif,
              });
            }
            onExportSuccess(
              `Saved "${res.filename || defaultName}"${includeExif ? ' (EXIF preserved)' : ''} to ${selectedAlbumOption.label}${
                addToCatalogAlbum ? ' & added to Catalog album' : ''
              }`
            );
            onClose();
          }
        } else {
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = defaultName;
          a.click();
          if (addToCatalogAlbum) {
            onAddExportedPhotoToCatalog({
              albumId: selectedAlbumOption.id,
              filename: defaultName,
              dataUrl,
              thumbUrl,
              width: finalCanvas.width,
              height: finalCanvas.height,
              format,
              fileSizeBytes: estimateDataUrlBytes(dataUrl),
              includeBorder,
              includeExif,
            });
          }
          onExportSuccess(
            addToCatalogAlbum
              ? `Exported "${defaultName}" & added to "${selectedAlbumOption.label}"`
              : `Exported ${defaultName} (${finalCanvas.width}×${finalCanvas.height}px)`
          );
          onClose();
        }
        return;
      }

      if (isElectron && window.electronAPI) {
        const res = await window.electronAPI.saveExportedImage({
          defaultName,
          dataUrl,
          format,
          sourceFilePath: photo.filePath,
        });
        if (res.error) {
          onExportSuccess(res.error);
          return;
        }
        if (res.saved) {
          onExportSuccess(
            `Exported full-resolution copy${includeExif ? ' with EXIF metadata' : ' (EXIF stripped)'} to ${res.filePath}`
          );
          onClose();
        }
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = defaultName;
        a.click();
        onExportSuccess(
          `Exported ${defaultName} (${finalCanvas.width}×${finalCanvas.height}px${includeExif ? ', EXIF included' : ', EXIF stripped'})`
        );
        onClose();
      }
    } catch (err) {
      onExportSuccess(err instanceof Error ? `Export error: ${err.message}` : 'Export failed');
    } finally {
      setExporting(false);
      setUpscaleProgress(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 500, maxHeight: '90vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={16} color="var(--accent-gold)" /> Export Photograph
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="panel-section">
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Source: {photo.filename}</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Output resolution: <strong>{outW} × {outH} px</strong> {includeBorder ? '+ EXIF Border Plaque' : ''}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Export Destination Switcher */}
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 5 }}>Export Destination</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${destination === 'disk' ? 'btn-active' : ''}`}
                onClick={() => setDestination('disk')}
              >
                <Download size={12} /> Save to PC
              </button>
              <button
                type="button"
                className={`btn btn-sm ${destination === 'album' ? 'btn-active' : ''}`}
                onClick={() => setDestination('album')}
              >
                <FolderHeart size={12} /> Export to Album
              </button>
            </div>
          </div>

          {destination === 'album' && (
            <div className="panel-section" style={{ padding: '9px 10px', gap: 8, background: 'var(--bg-input)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Target Album / Sub-Album
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 6px', fontSize: 11 }}
                  onClick={() => setShowNewAlbumInline((v) => !v)}
                >
                  <FolderPlus size={12} /> + New
                </button>
              </div>

              <select
                className="select"
                value={targetAlbumId}
                onChange={(e) => setTargetAlbumId(e.target.value)}
              >
                {albumOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {showNewAlbumInline && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: 7, borderRadius: 'var(--radius-sm)', background: 'var(--bg-panel)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      className="input"
                      placeholder={newAlbumParentId ? 'New sub-album name...' : 'New album name...'}
                      value={newAlbumName}
                      autoFocus
                      onChange={(e) => setNewAlbumName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreateInlineAlbum();
                        else if (e.key === 'Escape') setShowNewAlbumInline(false);
                      }}
                    />
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleCreateInlineAlbum}>
                      Create
                    </button>
                  </div>
                  {albumOptions.length > 0 && (
                    <select
                      className="select"
                      style={{ fontSize: 11, padding: '4px 6px' }}
                      value={newAlbumParentId}
                      onChange={(e) => setNewAlbumParentId(e.target.value)}
                    >
                      <option value="">Location: Top-level Album</option>
                      {albumOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          Sub-album inside: {opt.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {typeof window !== 'undefined' && window.electronAPI?.isElectron && (
                editedPhotosDir ? (
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', wordBreak: 'break-all', lineHeight: 1.4 }}>
                    Saves to:{' '}
                    <span style={{ color: 'var(--text-secondary)', fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace" }}>
                      {joinDisplayPath(
                        editedPhotosDir,
                        selectedAlbumOption ? selectedAlbumOption.segments : [],
                        finalFilename
                      )}
                    </span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 8px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-elevated)', border: '1px solid var(--border)' }}>
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      No Edited Photos Directory set yet.
                    </span>
                    <button type="button" className="btn btn-sm" onClick={onPickEditedPhotosDir}>
                      <FolderOpen size={11} /> Choose Folder...
                    </button>
                  </div>
                )
              )}

              <label className="toggle-row" style={{ paddingTop: 2 }}>
                <span style={{ fontSize: 11.5 }}>Also add edited copy to Catalog album</span>
                <div
                  className={`switch ${addToCatalogAlbum ? 'on' : ''}`}
                  onClick={() => setAddToCatalogAlbum((v) => !v)}
                />
              </label>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Export Filename</span>
              <span style={{ fontSize: 11, color: 'var(--accent-gold)', fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace" }}>
                {finalFilename}
              </span>
            </div>
            <input
              className="input"
              value={customName}
              onChange={(e) => {
                setCustomName(e.target.value);
                setNameEditedManually(true);
              }}
              onFocus={(e) => e.currentTarget.select()}
              placeholder={originalBaseName}
            />
          </div>

          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 5 }}>Output Format</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              {(['jpeg', 'png', 'webp'] as const).map((fmt) => (
                <button
                  key={fmt}
                  className={`btn btn-sm ${format === fmt ? 'btn-active' : ''}`}
                  onClick={() => setFormat(fmt)}
                >
                  {fmt.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {format !== 'png' && (
            <>
              <div
                className="toggle-row"
                style={{ alignItems: 'center' }}
                onClick={() => {
                  setMaxQuality((prev) => {
                    const next = !prev;
                    try {
                      window.localStorage.setItem('cropfactor_export_max_quality', next ? '1' : '0');
                    } catch {
                      // ignore storage errors
                    }
                    return next;
                  });
                }}
              >
                <div>
                  <span>Best Possible Quality (No Compression Loss)</span>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {maxQuality
                      ? `Exports ${format.toUpperCase()} at maximum 100% encoder quality.`
                      : 'Enable for 100% quality, or switch to PNG above for completely lossless output.'}
                  </div>
                </div>
                <div className={`switch ${maxQuality ? 'on' : ''}`} />
              </div>

              {!maxQuality && (
                <SliderControl
                  label="Compression Quality"
                  value={quality}
                  min={60}
                  max={100}
                  defaultValue={94}
                  unit="%"
                  onChange={setQuality}
                />
              )}
            </>
          )}

          <label className="toggle-row">
            <span>Include EXIF Border & Print Frame</span>
            <div
              className={`switch ${includeBorder ? 'on' : ''}`}
              onClick={handleToggleBorder}
            />
          </label>

          <div
            className="toggle-row"
            style={{ alignItems: 'center' }}
            onClick={() => {
              setIncludeExif((prev) => {
                const next = !prev;
                try {
                  window.localStorage.setItem('cropfactor_export_include_exif', next ? '1' : '0');
                } catch {
                  // ignore storage errors
                }
                return next;
              });
            }}
          >
            <div>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={13} /> Include EXIF Metadata
              </span>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {includeExif
                  ? 'Embeds camera, lens, exposure, date & film simulation tags.'
                  : 'Strips all camera & personal EXIF tags for privacy sharing.'}
              </div>
            </div>
            <div className={`switch ${includeExif ? 'on' : ''}`} />
          </div>

          <label className="toggle-row">
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={13} /> AI 2× Super-Resolution Upscale
            </span>
            <div
              className={`switch ${superRes2x ? 'on' : ''}`}
              onClick={() => setSuperRes2x((v) => !v)}
            />
          </label>

          {superRes2x && (
            <div
              className="panel-section"
              style={{ padding: '8px 10px', gap: 6, background: 'var(--bg-input)' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ fontSize: 11 }}>
                  <span style={{ color: 'var(--text-muted)' }}>2× Upscaler Engine: </span>
                  <span className={`chip ${selectedUpscaleModelId ? 'chip-fuji' : 'chip-om'}`}>
                    {selectedUpscaleModelId ? `Local ONNX: ${selectedUpscaleModelId}` : 'Built-In Fast 2×'}
                  </span>
                </div>
                <button
                  className="btn btn-sm"
                  disabled={exporting}
                  onClick={onOpenUpscaleModels}
                >
                  <Cpu size={11} /> 2× Models
                </button>
              </div>
              {upscaleProgress && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${upscaleProgress.percent}%` }} />
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      Local 2× Upscaling — Tile {upscaleProgress.tile}/{upscaleProgress.totalTiles} ({upscaleProgress.percent}%)
                    </span>
                    <span>{upscaleProgress.providerUsed}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button className="btn" onClick={onClose} disabled={exporting}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={handleExport} disabled={exporting}>
            <Download size={14} />{' '}
            {exporting
              ? upscaleProgress
                ? `Upscaling 2× (${upscaleProgress.percent}%)...`
                : 'Rendering Full-Res...'
              : 'Export Image'}
          </button>
        </div>
      </div>
    </div>
  );
};
