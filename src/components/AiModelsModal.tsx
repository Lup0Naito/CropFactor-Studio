import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Focus,
  FolderOpen,
  HardDrive,
  Maximize2,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { AiDownloadProgress, OfflineAiModelInfo } from '../types';
import { aiAcceleratorLabel, isMacPlatform } from '../utils/platform';

interface AiModelsModalProps {
  initialTab?: 'denoise' | 'deblur' | 'sharpen' | 'upscale';
  activeDenoiseModelId?: string;
  activeDeblurModelId?: string;
  activeSharpenModelId?: string;
  activeUpscaleModelId?: string;
  onSelectDenoiseModel: (modelId: string | undefined) => void;
  onSelectDeblurModel: (modelId: string | undefined) => void;
  onSelectSharpenModel: (modelId: string | undefined) => void;
  onSelectUpscaleModel: (modelId: string | undefined) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const AiModelsModal: React.FC<AiModelsModalProps> = ({
  initialTab = 'denoise',
  activeDenoiseModelId,
  activeDeblurModelId,
  activeSharpenModelId,
  activeUpscaleModelId,
  onSelectDenoiseModel,
  onSelectDeblurModel,
  onSelectSharpenModel,
  onSelectUpscaleModel,
  onClose,
  onNotify,
}) => {
  const [categoryTab, setCategoryTab] = useState<'denoise' | 'deblur' | 'sharpen' | 'upscale'>(initialTab);
  const [models, setModels] = useState<OfflineAiModelInfo[]>([]);
  const [downloads, setDownloads] = useState<Record<string, AiDownloadProgress>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isElectron = Boolean(window.electronAPI?.isElectron);

  const refreshModels = async () => {
    if (!window.electronAPI?.isElectron) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await window.electronAPI.listAiModels();
      setModels(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshModels();
    if (!window.electronAPI?.isElectron) return;
    const unsub = window.electronAPI.onAiDownloadProgress((prog) => {
      setDownloads((prev) => ({ ...prev, [prog.modelId]: prog }));
    });
    return unsub;
  }, []);

  const visibleModels = models.filter((m) => m.category === categoryTab);
  const activeIdForTab =
    categoryTab === 'denoise'
      ? activeDenoiseModelId
      : categoryTab === 'deblur'
        ? activeDeblurModelId
        : categoryTab === 'sharpen'
          ? activeSharpenModelId
          : activeUpscaleModelId;
  const setActiveForTab = (id: string | undefined) => {
    if (categoryTab === 'denoise') onSelectDenoiseModel(id);
    else if (categoryTab === 'deblur') onSelectDeblurModel(id);
    else if (categoryTab === 'sharpen') onSelectSharpenModel(id);
    else onSelectUpscaleModel(id);
  };

  const handleDownload = async (model: OfflineAiModelInfo) => {
    if (!window.electronAPI?.isElectron) return;
    setErrorMsg(null);
    setDownloads((prev) => ({
      ...prev,
      [model.id]: {
        modelId: model.id,
        fileIndex: 1,
        fileCount: 1,
        filename: model.name,
        receivedBytes: 0,
        totalBytes: model.sizeMb * 1024 * 1024,
        percent: 1,
      },
    }));

    const res = await window.electronAPI.downloadAiModel(model.id);
    setDownloads((prev) => {
      const copy = { ...prev };
      delete copy[model.id];
      return copy;
    });

    if (res.ok) {
      await refreshModels();
      if (model.category === 'upscale') {
        onSelectUpscaleModel(model.id);
      } else if (model.category === 'deblur') {
        onSelectDeblurModel(model.id);
      } else if (model.category === 'sharpen') {
        onSelectSharpenModel(model.id);
      } else {
        onSelectDenoiseModel(model.id);
      }
      onNotify(`Downloaded ${model.name} for 100% offline local AI processing`);
    } else if (res.error && !res.error.includes('cancelled')) {
      setErrorMsg(`Download failed for ${model.name}: ${res.error}`);
    }
  };

  const handleCancel = async (modelId: string) => {
    if (!window.electronAPI?.isElectron) return;
    await window.electronAPI.cancelAiDownload(modelId);
    setDownloads((prev) => {
      const copy = { ...prev };
      delete copy[modelId];
      return copy;
    });
  };

  const handleDelete = async (model: OfflineAiModelInfo) => {
    if (!window.electronAPI?.isElectron) return;
    await window.electronAPI.deleteAiModel(model.id);
    if (model.category === 'denoise' && activeDenoiseModelId === model.id) onSelectDenoiseModel(undefined);
    if (model.category === 'deblur' && activeDeblurModelId === model.id) onSelectDeblurModel(undefined);
    if (model.category === 'sharpen' && activeSharpenModelId === model.id) onSelectSharpenModel(undefined);
    if (model.category === 'upscale' && activeUpscaleModelId === model.id) onSelectUpscaleModel(undefined);
    await refreshModels();
    onNotify(`Removed offline model ${model.name}`);
  };

  const handleImportCustom = async () => {
    if (!window.electronAPI?.isElectron) return;
    const added = await window.electronAPI.importCustomAiModel(categoryTab);
    if (added) {
      await refreshModels();
      setActiveForTab(added.id);
      onNotify(`Imported custom local ONNX model: ${added.name}`);
    }
  };

  const installedDenoiseCount = models.filter((m) => m.category === 'denoise' && m.installed).length;
  const installedDeblurCount = models.filter((m) => m.category === 'deblur' && m.installed).length;
  const installedSharpenCount = models.filter((m) => m.category === 'sharpen' && m.installed).length;
  const installedUpscaleCount = models.filter((m) => m.category === 'upscale' && m.installed).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 660, maxHeight: '88vh', overflow: 'hidden' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Cpu size={17} /> Offline Local AI Models (ONNX)
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Category Switcher Tabs */}
        <div className="nav-tabs" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          <button
            className={`nav-tab ${categoryTab === 'denoise' ? 'active' : ''}`}
            onClick={() => setCategoryTab('denoise')}
          >
            <Sparkles size={13} /> AI Denoise ({installedDenoiseCount} offline)
          </button>
          <button
            className={`nav-tab ${categoryTab === 'deblur' ? 'active' : ''}`}
            onClick={() => setCategoryTab('deblur')}
          >
            <Focus size={13} /> AI Unblur ({installedDeblurCount} offline)
          </button>
          <button
            className={`nav-tab ${categoryTab === 'sharpen' ? 'active' : ''}`}
            onClick={() => setCategoryTab('sharpen')}
          >
            <Zap size={13} /> AI Sharpen ({installedSharpenCount} offline)
          </button>
          <button
            className={`nav-tab ${categoryTab === 'upscale' ? 'active' : ''}`}
            onClick={() => setCategoryTab('upscale')}
          >
            <Maximize2 size={13} /> 2× Super-Resolution ({installedUpscaleCount} offline)
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {categoryTab === 'denoise' ? (
            <>
              Download open-source neural camera denoisers (<strong>SCUNet</strong> &amp; <strong>NAFNet-SIDD</strong>) once to your computer for <strong>100% offline local denoising</strong> via {aiAcceleratorLabel()}.
            </>
          ) : categoryTab === 'deblur' ? (
            <>
              Download 1× perceptual focus-recovery models (<strong>1× GaterV3 Photo Refocus</strong>, <strong>1× ReFocus Cleanly</strong> &amp; <strong>1× Fatality DeBlur GAN</strong>) for soft/out-of-focus photos, or <strong>NAFNet</strong> for heavy camera shake — all running <strong>100% offline</strong> via {aiAcceleratorLabel()}.
            </>
          ) : categoryTab === 'sharpen' ? (
            <>
              Download flagship portrait &amp; detail sharpeners — including human-specialist Transformers (<strong>FaceUp DAT Pro</strong>, <strong>NomosWebPhoto RealPLKSR</strong>, <strong>ITF Skin &amp; Micro-Detail</strong>, <strong>Remacri</strong>, <strong>ClearReality</strong>, <strong>Nomos8K DAT</strong>). 4× portrait models run <strong>4×→1× supersampled</strong> locally and fuse cleanly through the People, Animals &amp; Landscapes subject masks.
            </>
          ) : (
            <>
              Download open-source <strong>2× Super-Resolution</strong> upscalers (<strong>NomosUni 2×</strong>, <strong>SPAN 2×</strong>, <strong>SwinIR 2×</strong>, <strong>Real-ESRGAN x2plus</strong>) to run 100% local neural upscaling when exporting with 2× Super-Resolution enabled.
            </>
          )}
        </div>

        {!isElectron && (
          <div className="panel-section" style={{ borderColor: 'rgba(212,169,79,0.45)', background: 'var(--accent-gold-soft)' }}>
            <div style={{ fontWeight: 700, color: 'var(--accent-gold)' }}>Desktop App Mode Required for Local ONNX Models</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-primary)' }}>
              {isMacPlatform() ? (
                <>
                  Launch <code>Cropfactor Studio.app</code> or run <code>Launch-Cropfactor.command</code> on macOS to download and run local offline ONNX models.
                </>
              ) : (
                <>
                  Launch Cropfactor Studio using <code>Launch-Cropfactor.bat</code> on Windows to download and run local offline ONNX models.
                </>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="panel-section" style={{ borderColor: 'rgba(239,68,68,0.5)', color: '#fca5a5', fontSize: 12 }}>
            {errorMsg}
          </div>
        )}

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 2 }}>
          {/* Built-in Zero-Download Option */}
          <div
            className="panel-section"
            style={{ borderColor: !activeIdForTab ? 'var(--accent-gold)' : undefined }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>
                    {categoryTab === 'denoise'
                      ? 'Built-In Patch-NLM + Multi-Scale Chroma'
                      : categoryTab === 'deblur'
                        ? 'Built-In Richardson-Lucy Optical Deconvolution'
                        : categoryTab === 'sharpen'
                          ? 'Built-In Subject-Aware Multi-Scale AI Sharpening'
                          : 'Built-In Fast Edge-Directed 2× Upscaler'}
                  </span>
                  <span className="chip chip-om">Instant</span>
                  <span className="chip">0 MB</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                  {categoryTab === 'denoise'
                    ? '3×3 texture patch similarity Non-Local Means + two-scale chroma blotch removal + micro-detail restoration.'
                    : categoryTab === 'deblur'
                      ? 'Edge-damped iterative Richardson-Lucy optical deconvolution for slight out-of-focus softness and handheld shake with halo protection.'
                      : categoryTab === 'sharpen'
                        ? '3-band Gaussian detail pyramid with skin, bokeh, sky & halo shielding tuned for People, Animals & Landscapes. Runs live with zero download.'
                        : 'Fast bicubic interpolation with edge-directed micro-sharpening. Runs instantly with zero model download.'}
                </div>
              </div>
              <button
                className={`btn btn-sm ${!activeIdForTab ? 'btn-active' : ''}`}
                onClick={() => setActiveForTab(undefined)}
              >
                {!activeIdForTab ? <CheckCircle2 size={12} /> : null}
                {!activeIdForTab ? 'Active' : 'Use Built-In'}
              </button>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--text-muted)' }}>
              Scanning local offline models...
            </div>
          ) : (
            visibleModels.map((m) => {
              const dl = downloads[m.id];
              const isSelected = activeIdForTab === m.id;
              return (
                <div
                  key={m.id}
                  className="panel-section"
                  style={{ borderColor: isSelected ? 'var(--accent-gold)' : undefined }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>{m.name}</span>
                        <span className="chip chip-fuji">{m.architecture}</span>
                        <span className="chip">{m.sizeMb} MB</span>
                        {m.installed && (
                          <span className="chip chip-gold">
                            <HardDrive size={10} /> Offline Ready
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.4 }}>
                        {m.description}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                      {m.installed ? (
                        <>
                          <button
                            className={`btn btn-sm ${isSelected ? 'btn-active' : 'btn-ai'}`}
                            onClick={() => setActiveForTab(m.id)}
                          >
                            {isSelected ? <CheckCircle2 size={12} /> : <Sparkles size={12} />}
                            {isSelected ? 'Active' : 'Select'}
                          </button>
                          <button
                            className="btn btn-sm btn-ghost"
                            onClick={() => handleDelete(m)}
                            title="Delete offline model from disk"
                          >
                            <Trash2 size={13} color="var(--accent-danger)" />
                          </button>
                        </>
                      ) : dl ? (
                        <button
                          className="btn btn-sm"
                          style={{ color: '#fca5a5' }}
                          onClick={() => handleCancel(m.id)}
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={!isElectron}
                          onClick={() => handleDownload(m)}
                        >
                          <Download size={12} /> Download
                        </button>
                      )}
                    </div>
                  </div>

                  {dl && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${dl.percent}%` }} />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
                        <span>
                          Downloading ({dl.fileIndex}/{dl.fileCount}): {dl.filename}
                        </span>
                        <span>
                          {(dl.receivedBytes / (1024 * 1024)).toFixed(1)} MB
                          {dl.totalBytes > 0 ? ` / ${(dl.totalBytes / (1024 * 1024)).toFixed(1)} MB` : ''} ({dl.percent}%)
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4, borderTop: '1px solid var(--border)' }}>
          <button className="btn btn-sm" disabled={!isElectron} onClick={handleImportCustom}>
            <FolderOpen size={13} /> Import Local {categoryTab === 'upscale' ? '2× Upscaler' : categoryTab === 'deblur' ? 'Unblur' : categoryTab === 'sharpen' ? 'Sharpen' : 'Denoise'} .onnx
          </button>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
