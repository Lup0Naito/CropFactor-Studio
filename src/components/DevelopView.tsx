import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture,
  ArrowLeftRight,
  Check,
  Columns2,
  Cpu,
  Crop,
  Download,
  Eye,
  FlipHorizontal,
  FlipVertical,
  Layers,
  Lock,
  MoonStar,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  RotateCw,
  Save,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CAMERA_BODIES, getCameraBodyById } from '../data/cameras';
import {
  createDefaultEdits,
  customLutToFilmProfile,
  FILM_SIMULATIONS,
  FilmSimulationProfile,
  getFilmSimulationById,
  HSL_CHANNELS,
} from '../data/filmSimulations';
import { getLensById, LENS_DATABASE } from '../data/lenses';
import { computeAutoAstroCalibration } from '../engine/astroEngine';
import { AutoGeometryMode, computeAutoStraightenAndVerticals } from '../engine/autoGeometry';
import { modKey } from '../utils/platform';
import {
  clampCropRect,
  DEFAULT_CROP_RECT,
  fitCropToAspect,
  getEffectiveDimensions,
  invertCropAspect,
  isDefaultCropRect,
  moveCropRect,
  resolveAspectNumeric,
  resolvePixelCrop,
  rotateCropRectQuarter,
} from '../engine/cropUtils';
import { formatLutBadge, parseCubeLutFile } from '../engine/cubeLut';
import { exportCustomLutFile } from '../engine/lutBaker';
import { formatAperture, formatShutterSpeed } from '../engine/exifParser';
import {
  computeSensorAwareAutoDenoise,
  drawOrientedCroppedSource,
  HistogramData,
  renderEditedImage,
} from '../engine/imagePipeline';
import { resolvePhotoFullDataUrl } from '../engine/imageSourceLoader';
import {
  clearCachedNeuralDenoise,
  clearCachedNeuralSharpen,
  clearCachedNeuralUnblur,
  computeLocalNeuralDeblurCanvas,
  computeLocalNeuralDenoiseCanvas,
  computeLocalNeuralSharpenCanvas,
  getCachedNeuralDenoise,
  getCachedNeuralSharpen,
  getCachedNeuralUnblur,
  setCachedNeuralDenoise,
  setCachedNeuralSharpen,
  setCachedNeuralUnblur,
} from '../engine/neuralDenoiseCache';
import { getSubjectSharpenDescription, getSubjectSharpenPreset } from '../engine/sharpenEngine';
import {
  AiDenoiseTileProgress,
  AiSharpenSubject,
  CatalogPhoto,
  CropAspectPreset,
  CropGuideType,
  CropRect,
  CustomLutRecord,
  EditSettings,
  HslChannel,
  UserPreset,
} from '../types';
import { CreateLutModal } from './CreateLutModal';
import { CropOverlay } from './CropOverlay';
import { HistogramPanel } from './HistogramPanel';
import { SliderControl } from './SliderControl';

interface DevelopViewProps {
  photos: CatalogPhoto[];
  activePhoto: CatalogPhoto | null;
  presets: UserPreset[];
  customLuts: CustomLutRecord[];
  selectedAiModelId?: string;
  selectedDeblurModelId?: string;
  selectedSharpenModelId?: string;
  selectedUpscaleModelId?: string;
  onSelectPhoto: (id: string) => void;
  onUpdateEdits: (photoId: string, edits: EditSettings) => void;
  onSavePreset: (name: string, edits: EditSettings) => void;
  onDeletePreset: (presetId: string) => void;
  onImportCustomLuts: (luts: CustomLutRecord[]) => void;
  onRenameCustomLut: (lutId: string, nextName: string) => void;
  onDeleteCustomLut: (lutId: string) => void;
  onOpenAiModels: (initialTab?: 'denoise' | 'deblur' | 'sharpen' | 'upscale') => void;
  onNotify: (msg: string) => void;
  rightSidebarOpen: boolean;
  onToggleRightSidebar: () => void;
}

type InspectorTab = 'ai' | 'astro' | 'optics' | 'color' | 'light' | 'crop';

const HSL_SWATCH: Record<HslChannel, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  aqua: '#06b6d4',
  blue: '#3b82f6',
  purple: '#a855f7',
  magenta: '#ec4899',
};

export const DevelopView: React.FC<DevelopViewProps> = ({
  photos,
  activePhoto,
  presets,
  customLuts,
  selectedAiModelId,
  selectedDeblurModelId,
  selectedSharpenModelId,
  selectedUpscaleModelId,
  onSelectPhoto,
  onUpdateEdits,
  onSavePreset,
  onDeletePreset,
  onImportCustomLuts,
  onRenameCustomLut,
  onDeleteCustomLut,
  onOpenAiModels,
  onNotify,
  rightSidebarOpen,
  onToggleRightSidebar,
}) => {
  const [tab, setTab] = useState<InspectorTab>('ai');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [histogram, setHistogram] = useState<HistogramData | null>(null);
  const [processingMs, setProcessingMs] = useState<number>(0);
  const [filmBrandFilter, setFilmBrandFilter] = useState<'All' | 'Fujifilm' | 'OM-System' | 'Community' | 'LUT'>('All');
  const [communityToneFilter, setCommunityToneFilter] = useState<'all' | 'color' | 'bw'>('all');
  const [manageLuts, setManageLuts] = useState(false);
  const [showCreateLutModal, setShowCreateLutModal] = useState(false);
  const [renamingLutId, setRenamingLutId] = useState<string | null>(null);
  const [renameLutDraft, setRenameLutDraft] = useState('');
  const [confirmDeleteLutId, setConfirmDeleteLutId] = useState<string | null>(null);
  const [activeHslChannel, setActiveHslChannel] = useState<HslChannel>('red');
  const [presetName, setPresetName] = useState('');
  const [managePresets, setManagePresets] = useState(false);
  const [neuralRunning, setNeuralRunning] = useState(false);
  const [neuralProgress, setNeuralProgress] = useState<AiDenoiseTileProgress | null>(null);
  const [unblurRunning, setUnblurRunning] = useState(false);
  const [unblurProgress, setUnblurProgress] = useState<AiDenoiseTileProgress | null>(null);
  const [sharpenRunning, setSharpenRunning] = useState(false);
  const [sharpenProgress, setSharpenProgress] = useState<AiDenoiseTileProgress | null>(null);
  const [neuralRev, setNeuralRev] = useState(0);
  const [cropEditing, setCropEditing] = useState(false);

  const srcImgRef = useRef<HTMLImageElement | null>(null);
  const lutFileInputRef = useRef<HTMLInputElement | null>(null);
  const [loadedSrcId, setLoadedSrcId] = useState<string>('');
  const afterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const edits = activePhoto?.edits ?? createDefaultEdits();
  const activeNeuralModel = edits.aiNeuralModelId ?? selectedAiModelId;
  const cachedNeuralCanvas = activePhoto ? getCachedNeuralDenoise(activePhoto.id, activeNeuralModel) : null;
  const activeDeblurModel = edits.aiUnblurModelId ?? selectedDeblurModelId;
  const cachedUnblurCanvas = activePhoto ? getCachedNeuralUnblur(activePhoto.id, activeDeblurModel) : null;
  const activeSharpenModel = edits.aiSharpenModelId ?? selectedSharpenModelId;
  const cachedSharpenCanvas = activePhoto ? getCachedNeuralSharpen(activePhoto.id, activeSharpenModel) : null;

  const srcPixelW =
    (srcImgRef.current?.naturalWidth || srcImgRef.current?.width) ??
    activePhoto?.exif.width ??
    1;
  const srcPixelH =
    (srcImgRef.current?.naturalHeight || srcImgRef.current?.height) ??
    activePhoto?.exif.height ??
    1;
  const { effW, effH } = getEffectiveDimensions(srcPixelW, srcPixelH, edits.quarterTurns ?? 0);

  const currentCropRect: CropRect = useMemo(() => {
    if (edits.cropRect) return clampCropRect(edits.cropRect);
    if (edits.aspectRatio !== 'original' && edits.aspectRatio !== 'free') {
      const r = resolveAspectNumeric(
        edits.aspectRatio,
        effW,
        effH,
        edits.customAspectW,
        edits.customAspectH
      );
      if (r) return fitCropToAspect(DEFAULT_CROP_RECT, effW, effH, r);
    }
    return DEFAULT_CROP_RECT;
  }, [edits.cropRect, edits.aspectRatio, edits.customAspectW, edits.customAspectH, effW, effH]);

  const lockedRatio = useMemo(() => {
    if (edits.aspectRatio === 'free' || edits.cropLocked === false) return null;
    return resolveAspectNumeric(
      edits.aspectRatio,
      effW,
      effH,
      edits.customAspectW,
      edits.customAspectH
    );
  }, [edits.aspectRatio, edits.cropLocked, edits.customAspectW, edits.customAspectH, effW, effH]);

  const cropPixelSize = useMemo(
    () => resolvePixelCrop({ ...edits, cropRect: currentCropRect }, effW, effH),
    [edits, currentCropRect, effW, effH]
  );

  // Automatically enter interactive Crop Mode when switching to Crop tab
  useEffect(() => {
    if (tab === 'crop') {
      setCropEditing(true);
      setSplitCompare(false);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setCropEditing(false);
    }
  }, [tab]);

  // Ref snapshot for keyboard crop shortcuts (X flip orientation, O cycle guide, Arrows nudge, Enter commit)
  const cropShortcutRef = useRef({
    cropEditing: false,
    activePhoto,
    edits,
    effW,
    effH,
    currentCropRect,
    lockedRatio,
  });
  cropShortcutRef.current = {
    cropEditing,
    activePhoto,
    edits,
    effW,
    effH,
    currentCropRect,
    lockedRatio,
  };

  // Hold 'B' key to temporarily show original unprocessed photo + Crop Mode shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!e.repeat) setHoldOriginal(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }

      const cs = cropShortcutRef.current;
      if (!cs.cropEditing || !cs.activePhoto || e.ctrlKey || e.metaKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === 'enter') {
        e.preventDefault();
        setCropEditing(false);
      } else if (k === 'o') {
        e.preventDefault();
        const order: CropGuideType[] = ['thirds', 'golden', 'grid', 'diagonal', 'center', 'none'];
        const cur = cs.edits.cropOverlayGuide ?? 'thirds';
        const next = order[(order.indexOf(cur) + 1) % order.length];
        onUpdateEdits(cs.activePhoto.id, { ...cs.edits, cropOverlayGuide: next });
      } else if (k === 'x') {
        e.preventDefault();
        const flipMap: Partial<Record<CropAspectPreset, CropAspectPreset>> = {
          '4:3': '3:4',
          '3:4': '4:3',
          '3:2': '2:3',
          '2:3': '3:2',
          '16:9': '9:16',
          '9:16': '16:9',
          '4:5': '5:4',
          '5:4': '4:5',
        };
        const nextPreset = flipMap[cs.edits.aspectRatio] ?? cs.edits.aspectRatio;
        const nextCustomW = cs.edits.aspectRatio === 'custom' ? cs.edits.customAspectH ?? 2 : cs.edits.customAspectW;
        const nextCustomH = cs.edits.aspectRatio === 'custom' ? cs.edits.customAspectW ?? 3 : cs.edits.customAspectH;
        const nextRect = invertCropAspect(cs.currentCropRect, cs.effW, cs.effH, cs.lockedRatio);
        onUpdateEdits(cs.activePhoto.id, {
          ...cs.edits,
          aspectRatio: nextPreset,
          customAspectW: nextCustomW,
          customAspectH: nextCustomH,
          cropRect: nextRect,
        });
      } else if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
        e.preventDefault();
        const step = e.shiftKey ? 0.03 : 0.006;
        const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
        const dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
        onUpdateEdits(cs.activePhoto.id, {
          ...cs.edits,
          cropRect: moveCropRect(cs.currentCropRect, dx, dy),
        });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'b') {
        setHoldOriginal(false);
      }
    };
    const onBlur = () => setHoldOriginal(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [onUpdateEdits]);

  // Subscribe to local ONNX neural denoise & unblur tile progress
  useEffect(() => {
    if (!window.electronAPI?.isElectron) return;
    const unsubDenoise = window.electronAPI.onAiDenoiseProgress((prog) => {
      setNeuralProgress(prog);
    });
    const unsubDeblur = window.electronAPI.onAiDeblurProgress((prog) => {
      setUnblurProgress(prog);
    });
    const unsubSharpen = window.electronAPI.onAiSharpenProgress((prog) => {
      setSharpenProgress(prog);
    });
    return () => {
      unsubDenoise();
      unsubDeblur();
      unsubSharpen();
    };
  }, []);

  // Reset pan when switching photos or returning to fit zoom
  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [activePhoto?.id]);

  // Drag-to-pan mouse listeners when zoomed in
  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: MouseEvent) => {
      const st = panStartRef.current;
      if (!st) return;
      setPan({ x: st.px + (e.clientX - st.mx), y: st.py + (e.clientY - st.my) });
    };
    const onUp = () => {
      setIsPanning(false);
      panStartRef.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning]);

  // Load full-resolution source image (from cache/disk in Electron or dataUrl in browser) when activePhoto changes
  useEffect(() => {
    if (!activePhoto) {
      srcImgRef.current = null;
      setLoadedSrcId('');
      return;
    }
    let cancelled = false;
    (async () => {
      const fullUrl = await resolvePhotoFullDataUrl(activePhoto);
      if (cancelled || !fullUrl) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        srcImgRef.current = img;
        setLoadedSrcId(`${activePhoto.id}:${fullUrl.length}`);
      };
      img.src = fullUrl;
    })();
    return () => {
      cancelled = true;
    };
  }, [activePhoto?.id, activePhoto?.dataUrl, activePhoto?.filePath]);

  // Run image pipeline (debounced via rAF for silky smooth sliders; boosts resolution when pixel-peeping > 160%)
  const renderMaxDim = zoom > 1.6 ? 1900 : 1050;
  useEffect(() => {
    if (!activePhoto || !srcImgRef.current || !loadedSrcId) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (cancelled || !srcImgRef.current) return;
      const neuralCanvas = getCachedNeuralDenoise(activePhoto.id, activePhoto.edits.aiNeuralModelId ?? selectedAiModelId);
      const unblurCanvas = getCachedNeuralUnblur(activePhoto.id, activePhoto.edits.aiUnblurModelId ?? selectedDeblurModelId);
      const sharpenCanvas = getCachedNeuralSharpen(activePhoto.id, activePhoto.edits.aiSharpenModelId ?? selectedSharpenModelId);
      const result = renderEditedImage(
        srcImgRef.current,
        activePhoto.edits,
        activePhoto.exif,
        renderMaxDim,
        neuralCanvas,
        unblurCanvas,
        { skipCrop: cropEditing, neuralSharpenCanvas: sharpenCanvas }
      );
      if (cancelled) return;

      setHistogram(result.histogram);
      setProcessingMs(result.processingMs);

      const afterCanvas = afterCanvasRef.current;
      if (afterCanvas) {
        afterCanvas.width = result.canvas.width;
        afterCanvas.height = result.canvas.height;
        const ctx = afterCanvas.getContext('2d');
        ctx?.drawImage(result.canvas, 0, 0);
      }

      const beforeCanvas = beforeCanvasRef.current;
      if (beforeCanvas) {
        beforeCanvas.width = result.canvas.width;
        beforeCanvas.height = result.canvas.height;
        const bctx = beforeCanvas.getContext('2d');
        if (bctx) {
          bctx.clearRect(0, 0, beforeCanvas.width, beforeCanvas.height);
          const q = activePhoto.edits.quarterTurns ?? 0;
          const rw = srcImgRef.current.naturalWidth || srcImgRef.current.width;
          const rh = srcImgRef.current.naturalHeight || srcImgRef.current.height;
          const { effW: ew, effH: eh } = getEffectiveDimensions(rw, rh, q);
          const { cropX, cropY, cropW, cropH } = cropEditing
            ? { cropX: 0, cropY: 0, cropW: ew, cropH: eh }
            : resolvePixelCrop(activePhoto.edits, ew, eh);
          drawOrientedCroppedSource(
            bctx,
            srcImgRef.current,
            q,
            cropX,
            cropY,
            cropW,
            cropH,
            beforeCanvas.width,
            beforeCanvas.height
          );
        }
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activePhoto?.edits, activePhoto?.exif, loadedSrcId, renderMaxDim, selectedAiModelId, selectedDeblurModelId, selectedSharpenModelId, neuralRev, cropEditing, customLuts]);

  // Split divider mouse tracking
  useEffect(() => {
    if (!draggingSplit) return;
    const onMove = (e: MouseEvent) => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pct = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
      setSplitPct(pct);
    };
    const onUp = () => setDraggingSplit(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [draggingSplit]);

  const matchedBody = useMemo(
    () => (activePhoto ? getCameraBodyById(activePhoto.edits.overrideBodyId ?? activePhoto.exif.matchedBodyId) : undefined),
    [activePhoto]
  );
  const matchedLens = useMemo(
    () => (activePhoto ? getLensById(activePhoto.edits.overrideLensId ?? activePhoto.exif.matchedLensId) : undefined),
    [activePhoto]
  );

  const patchEdits = (patch: Partial<EditSettings>) => {
    if (!activePhoto) return;
    onUpdateEdits(activePhoto.id, { ...activePhoto.edits, ...patch });
  };

  const patchHsl = (ch: HslChannel, field: 'hue' | 'saturation' | 'luminance', val: number) => {
    if (!activePhoto) return;
    onUpdateEdits(activePhoto.id, {
      ...activePhoto.edits,
      hsl: {
        ...activePhoto.edits.hsl,
        [ch]: {
          ...activePhoto.edits.hsl[ch],
          [field]: val,
        },
      },
    });
  };

  const handleSensorAutoDenoise = () => {
    if (!activePhoto) return;
    const suggested = computeSensorAwareAutoDenoise(matchedBody, activePhoto.exif, matchedLens);
    patchEdits(suggested);
    onNotify(
      `Sensor-Aware AI Denoise tuned for ${matchedBody ? `${matchedBody.brand} ${matchedBody.model}` : 'sensor'} @ ISO ${activePhoto.exif.iso ?? 400}`
    );
  };

  const handleResetAll = () => {
    if (!activePhoto) return;
    clearCachedNeuralDenoise(activePhoto.id);
    clearCachedNeuralUnblur(activePhoto.id);
    clearCachedNeuralSharpen(activePhoto.id);
    onUpdateEdits(activePhoto.id, createDefaultEdits());
    setNeuralRev((r) => r + 1);
    onNotify('All develop adjustments reset');
  };

  const handleRunLocalNeuralDenoise = async () => {
    if (!activePhoto || !srcImgRef.current) return;
    if (!activeNeuralModel) {
      onOpenAiModels();
      return;
    }
    setNeuralRunning(true);
    setNeuralProgress({ modelId: activeNeuralModel, tile: 0, totalTiles: 1, percent: 2, providerUsed: 'Initializing ONNX...' });
    try {
      const { canvas, providerUsed } = await computeLocalNeuralDenoiseCanvas(srcImgRef.current, activeNeuralModel, 1800);
      setCachedNeuralDenoise(activePhoto.id, activeNeuralModel, canvas);
      patchEdits({
        aiDenoiseEnabled: true,
        aiNeuralModelId: activeNeuralModel,
        aiNeuralBlend: edits.aiNeuralBlend > 0 ? edits.aiNeuralBlend : 88,
      });
      setNeuralRev((r) => r + 1);
      onNotify(`Local Neural Denoise complete (${providerUsed}) — Hold B to compare!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Local Neural Denoise failed');
    } finally {
      setNeuralRunning(false);
      setNeuralProgress(null);
    }
  };

  const handleRunLocalNeuralUnblur = async () => {
    if (!activePhoto || !srcImgRef.current) return;
    if (!activeDeblurModel) {
      onOpenAiModels('deblur');
      return;
    }
    setUnblurRunning(true);
    setUnblurProgress({ modelId: activeDeblurModel, tile: 0, totalTiles: 1, percent: 2, providerUsed: 'Initializing ONNX...' });
    try {
      const denoiseInput = getCachedNeuralDenoise(activePhoto.id, activeNeuralModel);
      const sourceForUnblur = denoiseInput && edits.aiDenoiseEnabled ? denoiseInput : srcImgRef.current;
      const { canvas, providerUsed } = await computeLocalNeuralDeblurCanvas(sourceForUnblur, activeDeblurModel, 2400);
      setCachedNeuralUnblur(activePhoto.id, activeDeblurModel, canvas);
      patchEdits({
        aiUnblurEnabled: true,
        aiUnblurModelId: activeDeblurModel,
        aiUnblurNeuralBlend: (edits.aiUnblurNeuralBlend ?? 0) > 0 ? edits.aiUnblurNeuralBlend : 88,
        aiUnblurDetailProtect: edits.aiUnblurDetailProtect ?? 80,
      });
      setNeuralRev((r) => r + 1);
      onNotify(`Local Neural Unblur complete (${providerUsed}) — Hold B to compare!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Local Neural Unblur failed');
    } finally {
      setUnblurRunning(false);
      setUnblurProgress(null);
    }
  };

  const handleRunLocalNeuralSharpen = async () => {
    if (!activePhoto || !srcImgRef.current) return;
    if (!activeSharpenModel) {
      onOpenAiModels('sharpen');
      return;
    }
    setSharpenRunning(true);
    setSharpenProgress({ modelId: activeSharpenModel, tile: 0, totalTiles: 1, percent: 2, providerUsed: 'Initializing ONNX...' });
    try {
      const denoiseInput = getCachedNeuralDenoise(activePhoto.id, activeNeuralModel);
      const unblurInput = getCachedNeuralUnblur(activePhoto.id, activeDeblurModel);
      const sourceForSharpen =
        unblurInput && edits.aiUnblurEnabled
          ? unblurInput
          : denoiseInput && edits.aiDenoiseEnabled
            ? denoiseInput
            : srcImgRef.current;
      const { canvas, providerUsed } = await computeLocalNeuralSharpenCanvas(sourceForSharpen, activeSharpenModel, 2400);
      setCachedNeuralSharpen(activePhoto.id, activeSharpenModel, canvas);
      patchEdits({
        aiSharpenEnabled: true,
        aiSharpenModelId: activeSharpenModel,
        aiSharpenNeuralBlend: (edits.aiSharpenNeuralBlend ?? 0) > 0 ? edits.aiSharpenNeuralBlend : 85,
      });
      setNeuralRev((r) => r + 1);
      onNotify(`Local AI Sharpen (${edits.aiSharpenSubject ?? 'auto'}) complete via ${providerUsed} — Hold B to compare!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Local AI Sharpen failed');
    } finally {
      setSharpenRunning(false);
      setSharpenProgress(null);
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (splitCompare || cropEditing) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((prev) => {
      const next = Math.max(0.25, Math.min(6, Number((prev * factor).toFixed(3))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (splitCompare || cropEditing || zoom <= 1 || draggingSplit || e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
  };

  const handleSelectAspectPreset = (preset: CropAspectPreset) => {
    if (!activePhoto) return;
    if (preset === 'free') {
      patchEdits({
        aspectRatio: 'free',
        cropLocked: false,
        cropRect: currentCropRect,
      });
      return;
    }
    if (preset === 'original') {
      const nextRect = isDefaultCropRect(currentCropRect)
        ? { ...DEFAULT_CROP_RECT }
        : fitCropToAspect(currentCropRect, effW, effH, effW / effH);
      patchEdits({
        aspectRatio: 'original',
        cropLocked: true,
        cropRect: nextRect,
      });
      return;
    }
    const targetRatio = resolveAspectNumeric(
      preset,
      effW,
      effH,
      edits.customAspectW ?? 3,
      edits.customAspectH ?? 2
    );
    const nextRect = targetRatio
      ? fitCropToAspect(currentCropRect, effW, effH, targetRatio)
      : currentCropRect;
    patchEdits({
      aspectRatio: preset,
      cropLocked: true,
      cropRect: nextRect,
    });
  };

  const handleInvertCropOrientation = () => {
    if (!activePhoto) return;
    const flipMap: Partial<Record<CropAspectPreset, CropAspectPreset>> = {
      '4:3': '3:4',
      '3:4': '4:3',
      '3:2': '2:3',
      '2:3': '3:2',
      '16:9': '9:16',
      '9:16': '16:9',
      '4:5': '5:4',
      '5:4': '4:5',
    };
    const nextPreset = flipMap[edits.aspectRatio] ?? edits.aspectRatio;
    const nextCustomW = edits.aspectRatio === 'custom' ? edits.customAspectH ?? 2 : edits.customAspectW;
    const nextCustomH = edits.aspectRatio === 'custom' ? edits.customAspectW ?? 3 : edits.customAspectH;
    const nextRect = invertCropAspect(currentCropRect, effW, effH, lockedRatio);
    patchEdits({
      aspectRatio: nextPreset,
      customAspectW: nextCustomW,
      customAspectH: nextCustomH,
      cropRect: nextRect,
    });
  };

  const handleQuarterRotate = (dir: 1 | -1) => {
    if (!activePhoto) return;
    const nextTurns = ((((edits.quarterTurns ?? 0) + dir) % 4 + 4) % 4) as 0 | 1 | 2 | 3;
    patchEdits({
      quarterTurns: nextTurns,
      cropRect: rotateCropRectQuarter(currentCropRect, dir),
    });
  };

  const handleResetCrop = () => {
    patchEdits({
      aspectRatio: 'original',
      cropRect: { ...DEFAULT_CROP_RECT },
      cropLocked: true,
      quarterTurns: 0,
      rotation: 0,
      perspectiveV: 0,
      perspectiveH: 0,
      flipH: false,
      flipV: false,
    });
    onNotify('Reset crop & geometry');
  };

  const handleAutoGeometry = (mode: AutoGeometryMode) => {
    const img = srcImgRef.current;
    if (!img || !activePhoto) return;
    const result = computeAutoStraightenAndVerticals(
      img,
      edits.quarterTurns ?? 0,
      cropEditing ? 0 : currentCropRect.x,
      cropEditing ? 0 : currentCropRect.y,
      cropEditing ? 1 : currentCropRect.w,
      cropEditing ? 1 : currentCropRect.h,
      mode,
    );
    const patch: Partial<EditSettings> = {};
    if (mode !== 'verticals') patch.rotation = result.rotation;
    if (mode !== 'horizon') patch.perspectiveV = result.perspectiveV;
    patchEdits(patch);
    onNotify(`Auto Geometry: ${result.summary}`);
  };

  const allFilmsWithCustomLuts = useMemo(
    () => [...FILM_SIMULATIONS, ...customLuts.map(customLutToFilmProfile)],
    [customLuts]
  );

  const filteredFilms = useMemo(() => {
    if (filmBrandFilter === 'All') return allFilmsWithCustomLuts;
    if (filmBrandFilter === 'LUT') {
      return allFilmsWithCustomLuts.filter((f) => f.brand === 'Standard' || f.brand === 'LUT');
    }
    if (filmBrandFilter === 'Community') {
      return allFilmsWithCustomLuts.filter((f) => {
        if (f.brand === 'Standard') return true;
        if (f.brand !== 'Community') return false;
        if (communityToneFilter === 'bw') return Boolean(f.isMono);
        if (communityToneFilter === 'color') return !f.isMono;
        return true;
      });
    }
    return allFilmsWithCustomLuts.filter((f) => f.brand === 'Standard' || f.brand === filmBrandFilter);
  }, [allFilmsWithCustomLuts, filmBrandFilter, communityToneFilter]);

  const activeFilmProfile = useMemo(
    () => getFilmSimulationById(edits.filmSimulation),
    [edits.filmSimulation, customLuts]
  );

  const processImportedCubeEntries = (entries: Array<{ filename: string; text: string }>) => {
    const parsed: CustomLutRecord[] = [];
    const errors: string[] = [];
    for (const entry of entries) {
      try {
        parsed.push(parseCubeLutFile(entry.text, entry.filename));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Failed to parse ${entry.filename}`);
      }
    }

    if (parsed.length > 0) {
      onImportCustomLuts(parsed);
      setFilmBrandFilter('LUT');
      setManageLuts(false);
      handleSelectFilmSimulation(customLutToFilmProfile(parsed[0]));
      onNotify(
        parsed.length === 1
          ? `Imported & applied .cube LUT "${parsed[0].name}"`
          : `Imported ${parsed.length} .cube LUTs (applied "${parsed[0].name}")`
      );
    }
    if (errors.length > 0) {
      onNotify(errors[0]);
    }
  };

  const handleImportCubeLuts = async () => {
    if (window.electronAPI?.isElectron) {
      const entries = await window.electronAPI.pickCubeLutFiles();
      if (entries.length > 0) processImportedCubeEntries(entries);
      return;
    }
    lutFileInputRef.current?.click();
  };

  const handleBrowserCubeFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!fileList.length) return;
    const entries: Array<{ filename: string; text: string }> = [];
    for (const file of fileList) {
      try {
        entries.push({ filename: file.name, text: await file.text() });
      } catch {
        onNotify(`Could not read "${file.name}"`);
      }
    }
    processImportedCubeEntries(entries);
  };

  const handleExportLutRecord = async (lut: CustomLutRecord) => {
    const res = await exportCustomLutFile(lut);
    if (res.saved) {
      onNotify(`Exported "${lut.name}" to ${res.filePath || res.filename}`);
    } else if (res.error) {
      onNotify(`Export failed: ${res.error}`);
    }
  };

  const handleSelectFilmSimulation = (sim: FilmSimulationProfile) => {
    const prevWasCommunity = activeFilmProfile.brand === 'Community';
    const neutralRecipeReset: Partial<EditSettings> = {
      temperature: 0,
      tint: 0,
      wbShiftR: 0,
      wbShiftB: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      saturation: 0,
      vibrance: 0,
      colorChromeEffect: 0,
      colorChromeFxBlue: 0,
      clarity: 0,
      grainAmount: 0,
      grainSize: 1.5,
    };

    if (sim.recipeEdits) {
      patchEdits({
        ...neutralRecipeReset,
        ...sim.recipeEdits,
        filmSimulation: sim.id,
        filmIntensity: 100,
      });
      onNotify(`Applied Community Film Sim: ${sim.name}`);
    } else if (prevWasCommunity) {
      patchEdits({
        ...neutralRecipeReset,
        filmSimulation: sim.id,
      });
    } else {
      patchEdits({ filmSimulation: sim.id });
    }
  };

  if (!activePhoto) {
    return (
      <div className="workspace" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
        Select or import a photograph in the Catalog to start editing.
      </div>
    );
  }

  return (
    <div className="workspace">
      {/* CENTER VIEWPORT + FILMSTRIP */}
      <div className="develop-center">
        {/* Viewport Top Telemetry Bar */}
        <div className="viewport-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden', whiteSpace: 'nowrap', minWidth: 0 }}>
            <span style={{ fontWeight: 700, fontSize: 12.5, flexShrink: 0 }}>{activePhoto.filename}</span>
            {matchedBody && (
              <span className={`chip ${matchedBody.system === 'OM-System' ? 'chip-om' : matchedBody.mount === 'GFX' ? 'chip-gold' : 'chip-fuji'}`} style={{ flexShrink: 0 }}>
                {matchedBody.brand} {matchedBody.model}
              </span>
            )}
            {matchedLens && (
              <span className="chip" style={{ maxWidth: 210, overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }} title={matchedLens.name}>
                {matchedLens.name}
              </span>
            )}
            {activePhoto.exif.filmSimulation && (
              <span className="chip chip-gold" style={{ flexShrink: 0 }} title={`Camera EXIF Film Simulation (${activePhoto.exif.filmSimulationSource ?? 'EXIF'})`}>
                {activePhoto.exif.filmSimulation}
              </span>
            )}
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace", overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {[
                activePhoto.exif.focalLength ? `${activePhoto.exif.focalLength}mm` : '',
                formatAperture(activePhoto.exif.fNumber),
                activePhoto.exif.shutterDisplay || formatShutterSpeed(activePhoto.exif.exposureTime),
                activePhoto.exif.iso ? `ISO ${activePhoto.exif.iso}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              className={`btn btn-sm ${splitCompare ? 'btn-active' : ''}`}
              onClick={() =>
                setSplitCompare((v) => {
                  const next = !v;
                  if (next) {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setCropEditing(false);
                  }
                  return next;
                })
              }
              title="Toggle Before/After Split Wipe (resets & locks zoom to Fit)"
            >
              <Columns2 size={13} /> Before / After
            </button>
            <button
              className={`btn btn-sm ${holdOriginal ? 'btn-active' : ''}`}
              onMouseDown={() => setHoldOriginal(true)}
              onMouseUp={() => setHoldOriginal(false)}
              onMouseLeave={() => setHoldOriginal(false)}
              title="Hold mouse button or hold 'B' key on keyboard to view original unprocessed photo"
            >
              <Eye size={13} /> Before (Hold B)
            </button>
            <div style={{ width: 1, height: 18, background: 'var(--border)' }} />
            <button
              className="btn btn-sm btn-icon"
              disabled={splitCompare || cropEditing}
              onClick={() =>
                setZoom((z) => {
                  const next = Math.max(0.25, Number((z / 1.25).toFixed(2)));
                  if (next <= 1) setPan({ x: 0, y: 0 });
                  return next;
                })
              }
              title={
                splitCompare
                  ? 'Zoom disabled in Before / After mode'
                  : cropEditing
                    ? 'Zoom locked while editing crop frame (double-click crop or click Apply Crop to zoom)'
                    : 'Zoom Out (or scroll mouse wheel down)'
              }
            >
              <ZoomOut size={13} />
            </button>
            <span
              style={{
                fontSize: 11,
                fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
                minWidth: 42,
                textAlign: 'center',
                cursor: splitCompare || cropEditing ? 'default' : 'pointer',
                opacity: splitCompare || cropEditing ? 0.5 : 1,
              }}
              onClick={() => {
                if (splitCompare || cropEditing) return;
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title={
                splitCompare
                  ? 'Zoom locked to 100% in Before / After mode'
                  : cropEditing
                    ? 'Fit view active while cropping'
                    : `Click or double-click photo to reset zoom to Fit (${modKey()}0)`
              }
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              className="btn btn-sm btn-icon"
              disabled={splitCompare || cropEditing}
              onClick={() => setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))))}
              title={
                splitCompare
                  ? 'Zoom disabled in Before / After mode'
                  : cropEditing
                    ? 'Zoom locked while editing crop frame'
                    : 'Zoom In up to 600% (or scroll mouse wheel up)'
              }
            >
              <ZoomIn size={13} />
            </button>
            <button className="btn btn-sm" onClick={handleResetAll} title="Reset all edits">
              <RotateCcw size={12} /> Reset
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

        {/* Main Canvas Stage (Mouse Wheel Zoom + Click-Drag Pan + Interactive Crop Overlay) */}
        <div
          className="viewport-stage"
          onWheel={handleViewportWheel}
          onMouseDown={handleStageMouseDown}
          onDoubleClick={() => {
            if (cropEditing) return;
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          style={{
            cursor: cropEditing ? 'default' : zoom > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default',
          }}
        >
          <div
            ref={wrapperRef}
            className="canvas-wrapper"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              maxWidth: '92%',
              maxHeight: '90%',
            }}
          >
            {/* Edited Canvas */}
            <canvas
              ref={afterCanvasRef}
              style={{
                display: 'block',
                maxWidth: rightSidebarOpen ? '72vw' : '92vw',
                maxHeight: '68vh',
                width: 'auto',
                height: 'auto',
              }}
            />

            {/* Interactive Mouse Crop Overlay */}
            {cropEditing && !holdOriginal && (
              <CropOverlay
                rect={currentCropRect}
                effW={effW}
                effH={effH}
                lockedRatio={lockedRatio}
                guide={edits.cropOverlayGuide ?? 'thirds'}
                aspectLabel={
                  edits.aspectRatio === 'custom'
                    ? `${edits.customAspectW ?? 3}:${edits.customAspectH ?? 2}`
                    : edits.aspectRatio === 'free'
                      ? 'Freeform'
                      : edits.aspectRatio === 'original'
                        ? 'Original'
                        : edits.aspectRatio
                }
                onChange={(nextRect) => patchEdits({ cropRect: nextRect })}
                onCommit={() => setCropEditing(false)}
              />
            )}

            {/* Before Original Overlay (Split Wipe or Hold Original) */}
            <canvas
              ref={beforeCanvasRef}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                opacity: holdOriginal || splitCompare ? 1 : 0,
                clipPath: holdOriginal
                  ? 'inset(0 0 0 0)'
                  : splitCompare
                    ? `inset(0 ${100 - splitPct}% 0 0)`
                    : 'inset(0 100% 0 0)',
              }}
            />

            {splitCompare && !holdOriginal && (
              <>
                <div className="split-badge" style={{ left: 10 }}>
                  Original
                </div>
                <div className="split-badge" style={{ right: 10 }}>
                  Cropfactor AI
                </div>
                <div
                  className="split-handle"
                  style={{ left: `${splitPct}%` }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setDraggingSplit(true);
                  }}
                >
                  <div className="split-handle-line" />
                  <div className="split-knob">⇄</div>
                </div>
              </>
            )}

            {holdOriginal && (
              <div className="split-badge" style={{ left: 10 }}>
                BEFORE · Original Unprocessed (Release B)
              </div>
            )}
          </div>
        </div>

        {/* Bottom Filmstrip */}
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

      {/* RIGHT STUDIO INSPECTOR */}
      <aside className={`inspector-right ${rightSidebarOpen ? '' : 'collapsed'}`}>
        <HistogramPanel histogram={histogram} processingMs={processingMs} />

        {/* 6 Inspector Tabs */}
        <div className="inspector-tabs">
          <button className={`inspector-tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>
            <Sparkles size={14} /> AI Suite
          </button>
          <button className={`inspector-tab ${tab === 'astro' ? 'active' : ''}`} onClick={() => setTab('astro')}>
            <MoonStar size={14} /> Astro
          </button>
          <button className={`inspector-tab ${tab === 'optics' ? 'active' : ''}`} onClick={() => setTab('optics')}>
            <Aperture size={14} /> Optics
          </button>
          <button className={`inspector-tab ${tab === 'color' ? 'active' : ''}`} onClick={() => setTab('color')}>
            <Palette size={14} /> Color
          </button>
          <button className={`inspector-tab ${tab === 'light' ? 'active' : ''}`} onClick={() => setTab('light')}>
            <Sun size={14} /> Light
          </button>
          <button className={`inspector-tab ${tab === 'crop' ? 'active' : ''}`} onClick={() => setTab('crop')}>
            <Crop size={14} /> Crop
          </button>
        </div>

        <div className="inspector-scroll">
          {/* ===================== TAB 1: AI SUITE ===================== */}
          {tab === 'ai' && (
            <>
              <div className="panel-section">
                <div className="panel-section-title">
                  <Wand2 size={13} /> Sensor-Aware AI Tuning
                </div>
                <button className="btn btn-ai" onClick={handleSensorAutoDenoise}>
                  <Sliders size={13} /> AI Auto-Denoise
                </button>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Tuned for{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {matchedBody ? `${matchedBody.brand} ${matchedBody.model}` : 'Generic Sensor'}
                  </strong>
                  {matchedBody ? ` (${matchedBody.sensorType}, base noise ISO ${matchedBody.noiseProfile.baseNoiseIso})` : ''}.
                </div>
              </div>

              {/* AI Denoise (Built-In Patch-NLM + Optional Offline Local ONNX Neural Models) */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">AI Denoise Engine</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => onOpenAiModels('denoise')} title="Download or select local offline ONNX AI denoise models">
                      <Cpu size={11} /> Offline Models
                    </button>
                    <div
                      className={`switch ${edits.aiDenoiseEnabled ? 'on' : ''}`}
                      onClick={() => patchEdits({ aiDenoiseEnabled: !edits.aiDenoiseEnabled })}
                    />
                  </div>
                </div>

                {/* Local Offline Neural Model Runner */}
                <div
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '7px 8px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Engine:</span>
                    <span className={`chip ${activeNeuralModel ? 'chip-fuji' : 'chip-om'}`}>
                      {activeNeuralModel ? `ONNX: ${activeNeuralModel}` : 'Patch-NLM + Multi-Chroma'}
                    </span>
                  </div>

                  {activeNeuralModel ? (
                    <>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button
                          className="btn btn-ai btn-sm"
                          style={{ flex: 1 }}
                          disabled={neuralRunning}
                          onClick={handleRunLocalNeuralDenoise}
                        >
                          <Sparkles size={12} />
                          {neuralRunning
                            ? `Denoising (${neuralProgress?.percent ?? 0}%)...`
                            : cachedNeuralCanvas
                              ? 'Re-Run Neural Denoise'
                              : 'Run Local Neural Denoise'}
                        </button>
                        {cachedNeuralCanvas && (
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              clearCachedNeuralDenoise(activePhoto.id, activeNeuralModel);
                              setNeuralRev((r) => r + 1);
                              onNotify('Cleared neural denoise pass (switched back to Patch-NLM)');
                            }}
                            title="Clear cached neural pass"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {neuralRunning && neuralProgress && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div className="progress-track">
                            <div className="progress-fill" style={{ width: `${neuralProgress.percent}%` }} />
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                            <span>Tile {neuralProgress.tile}/{neuralProgress.totalTiles}</span>
                            <span>{neuralProgress.providerUsed}</span>
                          </div>
                        </div>
                      )}

                      {cachedNeuralCanvas && (
                        <SliderControl
                          label="Neural Clean Blend Strength"
                          value={edits.aiNeuralBlend ?? 85}
                          min={0}
                          max={100}
                          defaultValue={85}
                          unit="%"
                          onChange={(v) => patchEdits({ aiDenoiseEnabled: true, aiNeuralBlend: v })}
                        />
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Upgraded 3×3 Patch-NLM runs live. Click <strong>Offline Models</strong> to download SCUNet or NAFNet ONNX neural weights locally.
                    </div>
                  )}
                </div>

                {!cachedNeuralCanvas && (
                  <>
                    <SliderControl
                      label="Luminance Patch-NLM Denoise"
                      value={edits.aiDenoiseLuma}
                      min={0}
                      max={100}
                      defaultValue={35}
                      onChange={(v) => patchEdits({ aiDenoiseEnabled: true, aiDenoiseLuma: v })}
                    />
                    <SliderControl
                      label="Multi-Scale Chroma Denoise"
                      value={edits.aiDenoiseChroma}
                      min={0}
                      max={100}
                      defaultValue={45}
                      onChange={(v) => patchEdits({ aiDenoiseEnabled: true, aiDenoiseChroma: v })}
                    />
                    <SliderControl
                      label="Micro-Detail Restoration"
                      value={edits.aiDenoiseDetail}
                      min={0}
                      max={100}
                      defaultValue={70}
                      onChange={(v) => patchEdits({ aiDenoiseEnabled: true, aiDenoiseDetail: v })}
                    />
                  </>
                )}
              </div>

              {/* AI Unblur & Focus Recovery (Built-In Richardson-Lucy + Offline NAFNet ONNX Models) */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">AI Unblur &amp; Blur Reduction</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => onOpenAiModels('deblur')}
                      title="Download or select local offline ONNX AI Unblur models in Settings / Models Manager"
                    >
                      <Cpu size={11} /> Offline Models
                    </button>
                    <div
                      className={`switch ${edits.aiUnblurEnabled ? 'on' : ''}`}
                      onClick={() => patchEdits({ aiUnblurEnabled: !edits.aiUnblurEnabled })}
                    />
                  </div>
                </div>

                {/* Local Offline Neural Unblur Runner */}
                <div
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '7px 8px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Engine:</span>
                    <span className={`chip ${activeDeblurModel ? 'chip-fuji' : 'chip-om'}`}>
                      {activeDeblurModel ? `ONNX: ${activeDeblurModel}` : 'Richardson-Lucy Optical'}
                    </span>
                  </div>

                  {activeDeblurModel ? (
                    <>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button
                          className="btn btn-ai btn-sm"
                          style={{ flex: 1 }}
                          disabled={unblurRunning}
                          onClick={handleRunLocalNeuralUnblur}
                        >
                          <Sparkles size={12} />
                          {unblurRunning
                            ? `Unblurring (${unblurProgress?.percent ?? 0}%)...`
                            : cachedUnblurCanvas
                              ? 'Re-Run Neural Unblur'
                              : 'Run Local Neural Unblur'}
                        </button>
                        {cachedUnblurCanvas && (
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              clearCachedNeuralUnblur(activePhoto.id, activeDeblurModel);
                              setNeuralRev((r) => r + 1);
                              onNotify('Cleared neural unblur pass (switched back to Optical Deconvolution)');
                            }}
                            title="Clear cached neural unblur pass"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {unblurRunning && unblurProgress && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div className="progress-track">
                            <div className="progress-fill" style={{ width: `${unblurProgress.percent}%` }} />
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                            <span>Tile {unblurProgress.tile}/{unblurProgress.totalTiles}</span>
                            <span>{unblurProgress.providerUsed}</span>
                          </div>
                        </div>
                      )}

                      {cachedUnblurCanvas && (
                        <>
                          <SliderControl
                            label="Neural Unblur Blend"
                            value={edits.aiUnblurNeuralBlend ?? 88}
                            min={0}
                            max={100}
                            defaultValue={88}
                            unit="%"
                            onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurNeuralBlend: v })}
                          />
                          <SliderControl
                            label="Preserve Original Detail"
                            value={edits.aiUnblurDetailProtect ?? 80}
                            min={0}
                            max={100}
                            defaultValue={80}
                            unit="%"
                            onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurDetailProtect: v })}
                          />
                        </>
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Built-in optical recovery runs live. Click <strong>Offline Models</strong> to download <strong>1× GaterV3 Photo Refocus</strong> or <strong>1× ReFocus Cleanly</strong> for out-of-focus photos.
                    </div>
                  )}
                </div>

                {!cachedUnblurCanvas && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${(edits.aiUnblurMode ?? 'focus') === 'focus' ? 'btn-active' : ''}`}
                        onClick={() => patchEdits({ aiUnblurEnabled: true, aiUnblurMode: 'focus' })}
                      >
                        Out of Focus
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${edits.aiUnblurMode === 'motion' ? 'btn-active' : ''}`}
                        onClick={() => patchEdits({ aiUnblurEnabled: true, aiUnblurMode: 'motion' })}
                      >
                        Motion / Shake
                      </button>
                    </div>
                    <SliderControl
                      label="Blur Recovery Strength"
                      value={edits.aiUnblurStrength ?? 45}
                      min={0}
                      max={100}
                      defaultValue={45}
                      onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurStrength: v })}
                    />
                    <SliderControl
                      label="PSF Blur Radius"
                      value={edits.aiUnblurRadius ?? 1.8}
                      min={0.8}
                      max={4.0}
                      step={0.1}
                      defaultValue={1.8}
                      unit="px"
                      onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurRadius: v })}
                    />
                    {edits.aiUnblurMode === 'motion' && (
                      <SliderControl
                        label="Shake Direction Angle"
                        value={edits.aiUnblurAngle ?? 0}
                        min={0}
                        max={180}
                        defaultValue={0}
                        unit="°"
                        onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurAngle: v })}
                      />
                    )}
                    <SliderControl
                      label="Halo &amp; Bokeh Protection"
                      value={edits.aiUnblurSuppressHalo ?? 55}
                      min={0}
                      max={100}
                      defaultValue={55}
                      unit="%"
                      onChange={(v) => patchEdits({ aiUnblurEnabled: true, aiUnblurSuppressHalo: v })}
                    />
                  </>
                )}
              </div>

              {/* Powerful Local AI Sharpening (People, Animals & Landscapes) & Diffraction Compensation */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Local AI Sharpening</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => onOpenAiModels('sharpen')}
                      title="Download or select local offline ONNX AI Sharpening models"
                    >
                      <Cpu size={11} /> Offline Models
                    </button>
                    <div
                      className={`switch ${edits.aiSharpenEnabled ? 'on' : ''}`}
                      onClick={() => patchEdits({ aiSharpenEnabled: !edits.aiSharpenEnabled })}
                    />
                  </div>
                </div>

                {/* Subject Mode Switcher: Auto, People, Animals, Landscapes */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                  {(
                    [
                      ['auto', 'Auto'],
                      ['people', 'People'],
                      ['animals', 'Animals'],
                      ['landscapes', 'Landscapes'],
                    ] as Array<[AiSharpenSubject, string]>
                  ).map(([subj, label]) => (
                    <button
                      key={subj}
                      type="button"
                      className={`btn btn-sm ${(edits.aiSharpenSubject ?? 'auto') === subj ? 'btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '4px 4px' }}
                      onClick={() => {
                        patchEdits(getSubjectSharpenPreset(subj));
                        onNotify(`AI Sharpen tuned for ${label}`);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  {getSubjectSharpenDescription(edits.aiSharpenSubject ?? 'auto')}
                </div>

                {/* Local Offline Neural Sharpen Runner */}
                <div
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '7px 8px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Engine:</span>
                    <span className={`chip ${activeSharpenModel ? 'chip-fuji' : 'chip-om'}`}>
                      {activeSharpenModel ? `ONNX: ${activeSharpenModel}` : 'Subject-Aware Multi-Scale'}
                    </span>
                  </div>

                  {activeSharpenModel ? (
                    <>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button
                          className="btn btn-ai btn-sm"
                          style={{ flex: 1 }}
                          disabled={sharpenRunning}
                          onClick={handleRunLocalNeuralSharpen}
                        >
                          <Sparkles size={12} />
                          {sharpenRunning
                            ? `Sharpening (${sharpenProgress?.percent ?? 0}%)...`
                            : cachedSharpenCanvas
                              ? 'Re-Run Neural Sharpen'
                              : 'Run Local Neural Sharpen'}
                        </button>
                        {cachedSharpenCanvas && (
                          <button
                            className="btn btn-sm"
                            onClick={() => {
                              clearCachedNeuralSharpen(activePhoto.id, activeSharpenModel);
                              setNeuralRev((r) => r + 1);
                              onNotify('Cleared neural sharpen pass (switched back to Live Subject-Aware)');
                            }}
                            title="Clear cached neural sharpen pass"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {sharpenRunning && sharpenProgress && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div className="progress-track">
                            <div className="progress-fill" style={{ width: `${sharpenProgress.percent}%` }} />
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                            <span>Tile {sharpenProgress.tile}/{sharpenProgress.totalTiles}</span>
                            <span>{sharpenProgress.providerUsed}</span>
                          </div>
                        </div>
                      )}

                      {cachedSharpenCanvas && (
                        <SliderControl
                          label="Neural Sharpen Blend"
                          value={edits.aiSharpenNeuralBlend ?? 85}
                          min={0}
                          max={100}
                          defaultValue={85}
                          unit="%"
                          onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenNeuralBlend: v })}
                        />
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                      Live Subject-Aware Multi-Scale engine active. Click <strong>Offline Models</strong> to download powerful local portrait &amp; detail neural models (<strong>FaceUp DAT Pro</strong>, <strong>NomosWebPhoto RealPLKSR</strong>, <strong>ITF Skin</strong>, <strong>Nomos8K DAT</strong>).
                    </div>
                  )}
                </div>

                {!cachedSharpenCanvas && (
                  <>
                    <SliderControl
                      label="AI Sharpen Strength"
                      value={edits.aiSharpenAmount}
                      min={0}
                      max={100}
                      defaultValue={35}
                      onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenAmount: v })}
                    />
                    <SliderControl
                      label="Micro-Detail / Texture Boost"
                      value={edits.aiSharpenTextureBoost ?? 40}
                      min={0}
                      max={100}
                      defaultValue={40}
                      onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenTextureBoost: v })}
                    />
                    <SliderControl
                      label="Micro-Radius"
                      value={edits.aiSharpenRadius}
                      min={0.5}
                      max={3.0}
                      step={0.1}
                      defaultValue={1.2}
                      unit="px"
                      onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenRadius: v })}
                    />
                  </>
                )}

                <SliderControl
                  label="Noise &amp; Bokeh Mask"
                  value={edits.aiSharpenMasking ?? 42}
                  min={0}
                  max={100}
                  defaultValue={42}
                  unit="%"
                  onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenMasking: v })}
                />
                <SliderControl
                  label="Halo Suppression"
                  value={edits.aiSharpenHaloSuppress ?? 70}
                  min={0}
                  max={100}
                  defaultValue={70}
                  unit="%"
                  onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenHaloSuppress: v })}
                />
                {(edits.aiSharpenSubject === 'people' || (edits.aiSharpenSubject ?? 'auto') === 'auto') && (
                  <SliderControl
                    label="Skin Protection"
                    value={edits.aiSharpenSkinProtect ?? 45}
                    min={0}
                    max={100}
                    defaultValue={45}
                    unit="%"
                    onChange={(v) => patchEdits({ aiSharpenEnabled: true, aiSharpenSkinProtect: v })}
                  />
                )}
                <SliderControl
                  label="Aperture Diffraction Comp."
                  value={edits.aiDiffractionComp}
                  min={0}
                  max={100}
                  defaultValue={0}
                  onChange={(v) => patchEdits({ aiDiffractionComp: v })}
                />
                {matchedLens && activePhoto.exif.fNumber && activePhoto.exif.fNumber >= matchedLens.optical.diffractionOnsetFStop && (
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
                    Shot at f/{activePhoto.exif.fNumber} (diffraction onset f/{matchedLens.optical.diffractionOnsetFStop} on {matchedLens.mount}). Recovery recommended.
                  </div>
                )}
              </div>

              {/* AI Scene & Sky / Subject */}
              <div className="panel-section">
                <div className="panel-section-title">AI Scene, Sky & Subject</div>
                <SliderControl
                  label="AI Atmospheric Dehaze"
                  value={edits.aiDehaze}
                  min={-50}
                  max={100}
                  onChange={(v) => patchEdits({ aiDehaze: v })}
                />
                <SliderControl
                  label="AI Sky Enhance"
                  value={edits.aiSkyEnhance}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ aiSkyEnhance: v })}
                />
                <SliderControl
                  label="AI Sky Temperature"
                  value={edits.aiSkyTemp}
                  min={-50}
                  max={50}
                  onChange={(v) => patchEdits({ aiSkyTemp: v })}
                />
                <SliderControl
                  label="AI Subject Pop / Depth"
                  value={edits.aiSubjectPop}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ aiSubjectPop: v })}
                />
              </div>

              {/* OM-System Live GND Simulator */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">OM-System Live GND Simulator</div>
                  <div
                    className={`switch ${edits.liveGndEnabled ? 'on' : ''}`}
                    onClick={() => patchEdits({ liveGndEnabled: !edits.liveGndEnabled })}
                  />
                </div>
                <SliderControl
                  label="Filter Density (GND2 / 4 / 8)"
                  value={edits.liveGndStops}
                  min={0}
                  max={3}
                  step={0.1}
                  defaultValue={1.5}
                  unit=" EV"
                  onChange={(v) => patchEdits({ liveGndEnabled: true, liveGndStops: v })}
                />
                <SliderControl
                  label="Horizon Split Position"
                  value={edits.liveGndPosition}
                  min={10}
                  max={90}
                  defaultValue={45}
                  unit="%"
                  onChange={(v) => patchEdits({ liveGndEnabled: true, liveGndPosition: v })}
                />
                <SliderControl
                  label="Transition Softness"
                  value={edits.liveGndSoftness}
                  min={5}
                  max={60}
                  defaultValue={28}
                  unit="%"
                  onChange={(v) => patchEdits({ liveGndEnabled: true, liveGndSoftness: v })}
                />
                <SliderControl
                  label="Horizon Tilt Angle"
                  value={edits.liveGndAngle}
                  min={-45}
                  max={45}
                  unit="°"
                  onChange={(v) => patchEdits({ liveGndEnabled: true, liveGndAngle: v })}
                />
              </div>

              {/* AI Super-Res 2x Export */}
              <div className="panel-section">
                <label className="toggle-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>AI High-Res 2× Super-Resolution</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {selectedUpscaleModelId
                        ? `Local ONNX Model: ${selectedUpscaleModelId}`
                        : 'Built-in 2× (or download offline 2× ONNX model)'}
                    </div>
                  </div>
                  <div
                    className={`switch ${edits.aiSuperRes2x ? 'on' : ''}`}
                    onClick={() => patchEdits({ aiSuperRes2x: !edits.aiSuperRes2x })}
                  />
                </label>
                <button
                  className="btn btn-sm"
                  onClick={() => onOpenAiModels('upscale')}
                  title="Download offline local 2x Super-Resolution ONNX models (NomosUni 2x, SPAN 2x, SwinIR 2x, Real-ESRGAN x2plus)"
                >
                  <Cpu size={11} /> Manage Offline 2× Upscaler Models
                </button>
              </div>
            </>
          )}

          {/* ===================== TAB 2: OPTICS & LENS ===================== */}
          {tab === 'optics' && (
            <>
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Camera & Lens Profile Match</div>
                </div>

                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Camera Body Profile</div>
                  <select
                    className="select"
                    value={edits.overrideBodyId ?? activePhoto.exif.matchedBodyId ?? ''}
                    onChange={(e) => patchEdits({ overrideBodyId: e.target.value || undefined })}
                  >
                    <option value="">Auto-Detect ({activePhoto.exif.model ?? 'None'})</option>
                    {CAMERA_BODIES.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.brand} {b.model} ({b.mount})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                    Lens Optical Profile (Supports Manual 3rd-Party!)
                  </div>
                  <select
                    className="select"
                    value={edits.overrideLensId ?? activePhoto.exif.matchedLensId ?? ''}
                    onChange={(e) => patchEdits({ overrideLensId: e.target.value || undefined })}
                  >
                    <option value="">Auto-Detect ({activePhoto.exif.lensModel ?? 'None'})</option>
                    {LENS_DATABASE.map((l) => (
                      <option key={l.id} value={l.id}>
                        [{l.mount}] {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                {matchedLens && (
                  <div className="gear-spec-grid">
                    <div>
                      <div className="gear-spec-label">Distortion</div>
                      <div className="gear-spec-val">{(matchedLens.optical.distortionK1 * 100).toFixed(1)}%</div>
                    </div>
                    <div>
                      <div className="gear-spec-label">CA R/B</div>
                      <div className="gear-spec-val">
                        {(matchedLens.optical.caRed * 1000).toFixed(1)}/{(matchedLens.optical.caBlue * 1000).toFixed(1)}
                      </div>
                    </div>
                    <div>
                      <div className="gear-spec-label">Vignette</div>
                      <div className="gear-spec-val">{matchedLens.optical.vignetteStrength}%</div>
                    </div>
                  </div>
                )}
              </div>

              {/* Distortion & Vignetting */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Lens Distortion & Vignette</div>
                  <div
                    className={`switch ${edits.lensCorrectionEnabled ? 'on' : ''}`}
                    onClick={() => patchEdits({ lensCorrectionEnabled: !edits.lensCorrectionEnabled })}
                  />
                </div>
                <label className="toggle-row">
                  <span>Use Database Distortion Profile</span>
                  <div
                    className={`switch ${edits.useProfileDistortion ? 'on' : ''}`}
                    onClick={() => {
                      const next = !edits.useProfileDistortion;
                      patchEdits({
                        useProfileDistortion: next,
                        lensCorrectionEnabled: next ? true : edits.lensCorrectionEnabled,
                        distortionAmount: next && edits.distortionAmount === 0 ? 100 : edits.distortionAmount,
                      });
                    }}
                  />
                </label>
                <SliderControl
                  label="Distortion Correction Amount"
                  value={edits.distortionAmount}
                  min={-100}
                  max={200}
                  defaultValue={0}
                  unit="%"
                  onChange={(v) => patchEdits({ lensCorrectionEnabled: v !== 0 || edits.vignetteCorrection !== 0, distortionAmount: v })}
                />
                <SliderControl
                  label="Optical Vignette Correction"
                  value={edits.vignetteCorrection}
                  min={0}
                  max={150}
                  defaultValue={0}
                  unit="%"
                  onChange={(v) => patchEdits({ lensCorrectionEnabled: v !== 0 || edits.distortionAmount !== 0, vignetteCorrection: v })}
                />
                <SliderControl
                  label="Creative Post-Crop Vignette"
                  value={edits.creativeVignette}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ creativeVignette: v })}
                />
              </div>

              {/* Chromatic Aberration Compensation */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Chromatic Aberration (CA)</div>
                  <div
                    className={`switch ${edits.caLateralEnabled ? 'on' : ''}`}
                    onClick={() => patchEdits({ caLateralEnabled: !edits.caLateralEnabled })}
                  />
                </div>
                <SliderControl
                  label="Lateral CA — Red / Cyan Shift"
                  value={edits.caRedScale}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ caLateralEnabled: true, caRedScale: v })}
                />
                <SliderControl
                  label="Lateral CA — Blue / Yellow Shift"
                  value={edits.caBlueScale}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ caLateralEnabled: true, caBlueScale: v })}
                />
                <SliderControl
                  label="Longitudinal CA — Purple Defringe"
                  value={edits.caDefringePurple}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ caDefringePurple: v })}
                />
                <SliderControl
                  label="Longitudinal CA — Green Defringe"
                  value={edits.caDefringeGreen}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ caDefringeGreen: v })}
                />
              </div>
            </>
          )}

          {/* ===================== TAB 3: COLOR & FILM ===================== */}
          {tab === 'color' && (
            <>
              <div className="panel-section">
                <div className="panel-section-header" style={{ flexWrap: 'wrap', gap: 5 }}>
                  <div className="panel-section-title">Film Simulations &amp; OM Profiles</div>
                  <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                    {(['All', 'Fujifilm', 'OM-System', 'Community', 'LUT'] as const).map((br) => (
                      <button
                        key={br}
                        className={`btn btn-sm ${filmBrandFilter === br ? 'btn-active' : 'btn-ghost'}`}
                        style={{ padding: '2px 6px', fontSize: 10 }}
                        onClick={() => {
                          setFilmBrandFilter(br);
                          if (br !== 'LUT' && br !== 'All') setManageLuts(false);
                        }}
                      >
                        {br === 'OM-System'
                          ? 'OM'
                          : br === 'LUT'
                            ? customLuts.length > 0
                              ? `LUTs (${customLuts.length})`
                              : 'LUTs'
                            : br}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  ref={lutFileInputRef}
                  type="file"
                  accept=".cube,.CUBE"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleBrowserCubeFileInput}
                />

                <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  <button
                    className="btn btn-sm btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => setShowCreateLutModal(true)}
                    title="Create a reusable 3D .cube LUT from your current Develop settings"
                  >
                    <Layers size={12} /> Create LUT
                  </button>
                  <button
                    className="btn btn-sm"
                    style={{ flex: 1 }}
                    onClick={handleImportCubeLuts}
                    title="Import 1D or 3D .cube LUT files as reusable Film Simulations"
                  >
                    <Upload size={12} /> Import .cube
                  </button>
                  {customLuts.length > 0 && (
                    <button
                      className={`btn btn-sm ${manageLuts ? 'btn-active' : 'btn-ghost'}`}
                      style={{ padding: '4px 8px', fontSize: 10.5 }}
                      onClick={() => {
                        setManageLuts((v) => !v);
                        setRenamingLutId(null);
                        setConfirmDeleteLutId(null);
                      }}
                      title="Export, rename, or delete custom .cube LUTs"
                    >
                      {manageLuts ? 'Done' : 'Manage'}
                    </button>
                  )}
                </div>

                {filmBrandFilter === 'Community' && !manageLuts && (
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(
                      [
                        ['all', 'All Community (15)'],
                        ['color', 'Color (10)'],
                        ['bw', 'B&W (5)'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        className={`btn btn-sm ${communityToneFilter === mode ? 'btn-active' : ''}`}
                        style={{ flex: 1, fontSize: 10, padding: '3px 6px' }}
                        onClick={() => setCommunityToneFilter(mode)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {manageLuts ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 248, overflowY: 'auto', paddingRight: 2 }}>
                    {customLuts.length === 0 ? (
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '6px 2px' }}>
                        No imported .cube LUTs yet. Click &ldquo;Import .cube LUT&rdquo; above to add one.
                      </div>
                    ) : (
                      customLuts.map((lut) => {
                        const dimsLabel = lut.type === '3d' ? `${lut.size}×${lut.size}×${lut.size}` : `${lut.size}-pt`;
                        const isRenaming = renamingLutId === lut.id;
                        const isConfirmingDel = confirmDeleteLutId === lut.id;
                        return (
                          <div
                            key={lut.id}
                            style={{
                              background: 'var(--bg-input)',
                              border: `1px solid ${edits.filmSimulation === lut.id ? 'var(--accent)' : 'var(--border)'}`,
                              borderRadius: 6,
                              padding: '6px 8px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 5,
                            }}
                          >
                            {isRenaming ? (
                              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                <input
                                  className="input"
                                  style={{ flex: 1, fontSize: 11, padding: '3px 6px' }}
                                  value={renameLutDraft}
                                  autoFocus
                                  onChange={(e) => setRenameLutDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && renameLutDraft.trim()) {
                                      onRenameCustomLut(lut.id, renameLutDraft);
                                      setRenamingLutId(null);
                                    } else if (e.key === 'Escape') {
                                      setRenamingLutId(null);
                                    }
                                  }}
                                />
                                <button
                                  className="btn btn-sm btn-primary"
                                  style={{ padding: '3px 6px' }}
                                  onClick={() => {
                                    if (renameLutDraft.trim()) {
                                      onRenameCustomLut(lut.id, renameLutDraft);
                                      setRenamingLutId(null);
                                    }
                                  }}
                                  title="Save name"
                                >
                                  <Check size={11} />
                                </button>
                                <button
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: '3px 6px' }}
                                  onClick={() => setRenamingLutId(null)}
                                  title="Cancel rename"
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span className="film-badge lut">{formatLutBadge(lut)}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div
                                    style={{
                                      fontSize: 11,
                                      fontWeight: 600,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {lut.name}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 9.5,
                                      color: 'var(--text-muted)',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {lut.type.toUpperCase()} {dimsLabel} · {lut.filename}
                                  </div>
                                </div>
                                {isConfirmingDel ? (
                                  <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                                    <button
                                      className="btn btn-sm"
                                      style={{
                                        padding: '2px 6px',
                                        fontSize: 10,
                                        background: 'var(--accent-danger)',
                                        borderColor: 'var(--accent-danger)',
                                        color: '#fff',
                                      }}
                                      onClick={() => {
                                        onDeleteCustomLut(lut.id);
                                        setConfirmDeleteLutId(null);
                                        if (customLuts.length <= 1) setManageLuts(false);
                                      }}
                                    >
                                      Delete
                                    </button>
                                    <button
                                      className="btn btn-ghost btn-sm"
                                      style={{ padding: '2px 6px', fontSize: 10 }}
                                      onClick={() => setConfirmDeleteLutId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                                    <button
                                      className="btn btn-ghost btn-sm btn-icon"
                                      onClick={() => handleExportLutRecord(lut)}
                                      title={`Export "${lut.name}" as .cube file`}
                                    >
                                      <Download size={11} />
                                    </button>
                                    <button
                                      className="btn btn-ghost btn-sm btn-icon"
                                      onClick={() => {
                                        setConfirmDeleteLutId(null);
                                        setRenamingLutId(lut.id);
                                        setRenameLutDraft(lut.name);
                                      }}
                                      title={`Rename "${lut.name}"`}
                                    >
                                      <Pencil size={11} />
                                    </button>
                                    <button
                                      className="btn btn-ghost btn-sm btn-icon"
                                      onClick={() => {
                                        setRenamingLutId(null);
                                        setConfirmDeleteLutId(lut.id);
                                      }}
                                      title={`Delete "${lut.name}"`}
                                    >
                                      <Trash2 size={11} color="var(--accent-danger)" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                  <>
                    {filmBrandFilter === 'LUT' && customLuts.length === 0 ? (
                      <div
                        style={{
                          background: 'var(--bg-input)',
                          border: '1px dashed var(--border)',
                          borderRadius: 6,
                          padding: '10px 10px',
                          fontSize: 11,
                          color: 'var(--text-secondary)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div>
                          Import 1D or 3D <code>.cube</code> LUT files to use them alongside Fujifilm &amp; OM profiles, with full Profile Intensity blending.
                        </div>
                        <button className="btn btn-sm btn-primary" onClick={handleImportCubeLuts}>
                          <Upload size={12} /> Import .cube Files
                        </button>
                      </div>
                    ) : (
                      <div className="film-grid" style={{ maxHeight: 248, overflowY: 'auto', paddingRight: 2 }}>
                        {filteredFilms.map((sim) => (
                          <button
                            key={sim.id}
                            className={`film-card ${edits.filmSimulation === sim.id ? 'active' : ''}`}
                            onClick={() => handleSelectFilmSimulation(sim)}
                            title={sim.recipeFormula ? `${sim.description}\n${sim.recipeFormula}` : sim.description}
                          >
                            <span
                              className={`film-badge ${
                                sim.brand === 'LUT'
                                  ? 'lut'
                                  : sim.brand === 'Fujifilm'
                                    ? 'fuji'
                                    : sim.brand === 'OM-System' || sim.brand === 'Community'
                                      ? 'om'
                                      : ''
                              }`}
                            >
                              {sim.badge}
                            </span>
                            <span style={{ fontSize: 11, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {sim.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {activeFilmProfile.recipeFormula && (
                  <div
                    style={{
                      fontSize: 10.5,
                      lineHeight: 1.4,
                      color: 'var(--text-secondary)',
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 2 }}>
                      {activeFilmProfile.name} {activeFilmProfile.isMono ? '(B&W Recipe)' : '(Color Recipe)'}
                    </div>
                    <div>{activeFilmProfile.recipeFormula}</div>
                  </div>
                )}

                {activeFilmProfile.isCustomLut && activeFilmProfile.lutMeta && (() => {
                  const activeLutRecord = customLuts.find((l) => l.id === activeFilmProfile.id);
                  return (
                    <div
                      style={{
                        fontSize: 10.5,
                        lineHeight: 1.4,
                        color: 'var(--text-secondary)',
                        background: 'var(--bg-input)',
                        border: '1px solid var(--border)',
                        borderRadius: 6,
                        padding: '6px 8px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 2 }}>
                          {activeFilmProfile.name}
                        </div>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {activeLutRecord?.origin === 'created' ? 'Created' : 'Custom'}{' '}
                          {activeFilmProfile.lutMeta.type.toUpperCase()} LUT (
                          {activeFilmProfile.lutMeta.type === '3d'
                            ? `${activeFilmProfile.lutMeta.size}×${activeFilmProfile.lutMeta.size}×${activeFilmProfile.lutMeta.size}`
                            : `${activeFilmProfile.lutMeta.size}-pt`}
                          ) · {activeFilmProfile.lutMeta.filename}
                        </div>
                      </div>
                      {activeLutRecord && (
                        <button
                          className="btn btn-sm"
                          style={{ flexShrink: 0, padding: '3px 7px', fontSize: 10 }}
                          onClick={() => handleExportLutRecord(activeLutRecord)}
                          title={`Export "${activeLutRecord.name}" as .cube file`}
                        >
                          <Download size={11} /> Export .cube
                        </button>
                      )}
                    </div>
                  );
                })()}

                <SliderControl
                  label="Profile Intensity"
                  value={edits.filmIntensity}
                  min={0}
                  max={100}
                  defaultValue={100}
                  unit="%"
                  onChange={(v) => patchEdits({ filmIntensity: v })}
                />
              </div>

              {/* Fujifilm Recipe Controls */}
              <div className="panel-section">
                <div className="panel-section-title">Fujifilm Recipe & Grain Lab</div>
                <SliderControl
                  label="Color Chrome Effect"
                  value={edits.colorChromeEffect}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ colorChromeEffect: v })}
                />
                <SliderControl
                  label="Color Chrome FX Blue"
                  value={edits.colorChromeFxBlue}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ colorChromeFxBlue: v })}
                />
                <SliderControl
                  label="WB Shift — Red (R)"
                  value={edits.wbShiftR}
                  min={-9}
                  max={9}
                  onChange={(v) => patchEdits({ wbShiftR: v })}
                />
                <SliderControl
                  label="WB Shift — Blue (B)"
                  value={edits.wbShiftB}
                  min={-9}
                  max={9}
                  onChange={(v) => patchEdits({ wbShiftB: v })}
                />
                <SliderControl
                  label="Film Grain Amount"
                  value={edits.grainAmount}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ grainAmount: v })}
                />
                <SliderControl
                  label="Grain Size"
                  value={edits.grainSize}
                  min={1}
                  max={3}
                  step={0.5}
                  defaultValue={1.5}
                  onChange={(v) => patchEdits({ grainSize: v })}
                />
              </div>

              {/* 8-Channel HSL Color Mixer */}
              <div className="panel-section">
                <div className="panel-section-title">HSL Color Mixer</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  {HSL_CHANNELS.map((ch) => (
                    <button
                      key={ch}
                      onClick={() => setActiveHslChannel(ch)}
                      style={{
                        flex: 1,
                        height: 22,
                        borderRadius: 5,
                        border: activeHslChannel === ch ? '2px solid #fff' : '1px solid var(--border)',
                        background: HSL_SWATCH[ch],
                        cursor: 'pointer',
                        opacity: activeHslChannel === ch ? 1 : 0.6,
                      }}
                      title={ch}
                    />
                  ))}
                </div>
                <SliderControl
                  label={`${activeHslChannel.toUpperCase()} Hue`}
                  value={edits.hsl[activeHslChannel].hue}
                  min={-100}
                  max={100}
                  onChange={(v) => patchHsl(activeHslChannel, 'hue', v)}
                />
                <SliderControl
                  label={`${activeHslChannel.toUpperCase()} Saturation`}
                  value={edits.hsl[activeHslChannel].saturation}
                  min={-100}
                  max={100}
                  onChange={(v) => patchHsl(activeHslChannel, 'saturation', v)}
                />
                <SliderControl
                  label={`${activeHslChannel.toUpperCase()} Luminance`}
                  value={edits.hsl[activeHslChannel].luminance}
                  min={-100}
                  max={100}
                  onChange={(v) => patchHsl(activeHslChannel, 'luminance', v)}
                />
              </div>

              {/* Studio Presets */}
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Studio Presets &amp; Recipes</div>
                  {presets.length > 0 && (
                    <button
                      className={`btn btn-sm ${managePresets ? 'btn-active' : 'btn-ghost'}`}
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      onClick={() => setManagePresets((v) => !v)}
                      title="Toggle delete buttons for saved presets"
                    >
                      {managePresets ? 'Done' : 'Manage'}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {presets.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '4px 2px' }}>
                      No saved presets yet. Enter a name below to save your current look.
                    </div>
                  ) : (
                    presets.map((pr) => (
                      <div key={pr.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          className="btn btn-sm"
                          style={{ flex: 1, justifyContent: 'space-between', minWidth: 0 }}
                          onClick={() => {
                            patchEdits(pr.edits);
                            onNotify(`Applied preset: ${pr.name}`);
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {pr.name}
                          </span>
                          <span className="chip">{pr.category}</span>
                        </button>
                        {managePresets && (
                          <button
                            className="btn btn-ghost btn-sm btn-icon"
                            onClick={() => onDeletePreset(pr.id)}
                            title={`Delete preset "${pr.name}"`}
                          >
                            <Trash2 size={12} color="var(--accent-danger)" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
                <div style={{ display: 'flex', gap: 5, marginTop: 4 }}>
                  <input
                    className="input"
                    placeholder="Save current look as preset..."
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      if (!presetName.trim()) return;
                      onSavePreset(presetName.trim(), edits);
                      setPresetName('');
                    }}
                  >
                    <Save size={12} />
                  </button>
                </div>
                <button
                  className="btn btn-sm"
                  style={{ width: '100%', justifyContent: 'center', marginTop: 2 }}
                  onClick={() => setShowCreateLutModal(true)}
                  title="Bake your current color, tone & film settings into a reusable .cube 3D LUT"
                >
                  <Layers size={12} /> Bake Current Look as .cube LUT
                </button>
              </div>
            </>
          )}

          {/* ===================== TAB 4: LIGHT & TONE ===================== */}
          {tab === 'light' && (
            <>
              <div className="panel-section">
                <div className="panel-section-title">Exposure & Dynamic Range</div>
                <SliderControl
                  label="Exposure"
                  value={edits.exposure}
                  min={-3}
                  max={3}
                  step={0.05}
                  unit=" EV"
                  onChange={(v) => patchEdits({ exposure: v })}
                />
                <SliderControl
                  label="Contrast"
                  value={edits.contrast}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ contrast: v })}
                />
                <SliderControl
                  label="Highlights"
                  value={edits.highlights}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ highlights: v })}
                />
                <SliderControl
                  label="Shadows"
                  value={edits.shadows}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ shadows: v })}
                />
                <SliderControl
                  label="Whites"
                  value={edits.whites}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ whites: v })}
                />
                <SliderControl
                  label="Blacks"
                  value={edits.blacks}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ blacks: v })}
                />
              </div>

              <div className="panel-section">
                <div className="panel-section-title">White Balance & Presence</div>
                <SliderControl
                  label="Temperature (Cool ↔ Warm)"
                  value={edits.temperature}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ temperature: v })}
                />
                <SliderControl
                  label="Tint (Green ↔ Magenta)"
                  value={edits.tint}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ tint: v })}
                />
                <SliderControl
                  label="Vibrance"
                  value={edits.vibrance}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ vibrance: v })}
                />
                <SliderControl
                  label="Saturation"
                  value={edits.saturation}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ saturation: v })}
                />
                <SliderControl
                  label="Clarity"
                  value={edits.clarity}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ clarity: v })}
                />
                <SliderControl
                  label="Texture"
                  value={edits.texture}
                  min={-100}
                  max={100}
                  onChange={(v) => patchEdits({ texture: v })}
                />
              </div>
            </>
          )}

          {/* ===================== TAB 5: CROP & GEOMETRY ===================== */}
          {tab === 'crop' && (
            <>
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">
                    <Crop size={13} /> Interactive Crop &amp; Reframe
                  </div>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={handleResetCrop}
                    title="Reset crop frame, rotation, flip & keystone"
                  >
                    <RotateCcw size={11} /> Reset
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className={`btn btn-sm ${cropEditing ? 'btn-primary' : 'btn-active'}`}
                    style={{ flex: 1 }}
                    onClick={() => {
                      if (!cropEditing) {
                        setSplitCompare(false);
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                        setCropEditing(true);
                      } else {
                        setCropEditing(false);
                      }
                    }}
                  >
                    {cropEditing ? <Check size={13} /> : <Crop size={13} />}
                    {cropEditing ? 'Apply & Preview Crop' : 'Edit Crop Frame'}
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => patchEdits({ cropRect: { ...DEFAULT_CROP_RECT }, aspectRatio: 'original' })}
                    title="Expand crop frame back to 100% of full sensor area"
                  >
                    Full Frame
                  </button>
                </div>

                <div
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '6px 9px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 11,
                    fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
                  }}
                >
                  <span>
                    {cropPixelSize.cropW} × {cropPixelSize.cropH} px ·{' '}
                    {((cropPixelSize.cropW * cropPixelSize.cropH) / 1_000_000).toFixed(1)} MP
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {Math.round((currentCropRect.w * currentCropRect.h) * 100)}% area
                  </span>
                </div>

                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Drag inside frame to reframe, drag corners/edges to resize, drag outside to draw a new crop, or double-click to apply. Keys: <code>X</code> flip ratio · <code>O</code> guide · Arrows nudge.
                </div>
              </div>

              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">Static Aspect Ratio</div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className={`btn btn-sm ${edits.cropLocked !== false && edits.aspectRatio !== 'free' ? 'btn-active' : ''}`}
                      disabled={edits.aspectRatio === 'free'}
                      onClick={() => patchEdits({ cropLocked: edits.cropLocked === false })}
                      title="Lock static aspect ratio while dragging handles (hold Shift for temporary lock)"
                    >
                      {edits.cropLocked !== false && edits.aspectRatio !== 'free' ? (
                        <Lock size={11} />
                      ) : (
                        <Unlock size={11} />
                      )}
                      {edits.cropLocked !== false && edits.aspectRatio !== 'free' ? 'Locked' : 'Unlocked'}
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={handleInvertCropOrientation}
                      title="Swap Landscape ↔ Portrait orientation (X key)"
                    >
                      <ArrowLeftRight size={11} /> Swap
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['original', 'Original'],
                      ['free', 'Freeform (Unlock)'],
                      ['4:3', '4:3 (MFT / GFX)'],
                      ['3:2', '3:2 (Fuji / GR)'],
                      ['1:1', '1:1 Square'],
                      ['4:5', '4:5 IG Portrait'],
                      ['5:4', '5:4 Large Fmt'],
                      ['16:9', '16:9 Cinema'],
                      ['2:3', '2:3 Vertical'],
                      ['3:4', '3:4 Vertical'],
                      ['9:16', '9:16 Story / Reel'],
                      ['65:24', '65:24 XPan'],
                      ['2.39:1', '2.39:1 Scope'],
                      ['custom', 'Custom W:H'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      className={`btn btn-sm ${edits.aspectRatio === val ? 'btn-active' : ''}`}
                      onClick={() => handleSelectAspectPreset(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {edits.aspectRatio === 'custom' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      className="input"
                      style={{ flex: 1, textAlign: 'center' }}
                      value={edits.customAspectW ?? 3}
                      onChange={(e) => {
                        const w = Math.max(1, Number(e.target.value) || 1);
                        const h = edits.customAspectH ?? 2;
                        patchEdits({
                          customAspectW: w,
                          cropLocked: true,
                          cropRect: fitCropToAspect(currentCropRect, effW, effH, w / h),
                        });
                      }}
                    />
                    <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>:</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      className="input"
                      style={{ flex: 1, textAlign: 'center' }}
                      value={edits.customAspectH ?? 2}
                      onChange={(e) => {
                        const h = Math.max(1, Number(e.target.value) || 1);
                        const w = edits.customAspectW ?? 3;
                        patchEdits({
                          customAspectH: h,
                          cropLocked: true,
                          cropRect: fitCropToAspect(currentCropRect, effW, effH, w / h),
                        });
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="panel-section">
                <div className="panel-section-title">Composition Guide Overlay (O)</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['thirds', 'Thirds'],
                      ['golden', 'Golden'],
                      ['grid', 'Grid'],
                      ['diagonal', 'Diagonal'],
                      ['center', 'Center'],
                      ['none', 'Off'],
                    ] as const
                  ).map(([g, label]) => (
                    <button
                      key={g}
                      className={`btn btn-sm ${(edits.cropOverlayGuide ?? 'thirds') === g ? 'btn-active' : ''}`}
                      onClick={() => patchEdits({ cropOverlayGuide: g })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="panel-section">
                <div className="panel-section-title">Rotate, Flip &amp; Perspective Keystone</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 6 }}>
                  <button
                    className="btn btn-sm btn-ai"
                    onClick={() => handleAutoGeometry('auto')}
                    title="One-click auto horizon leveling & skewed vertical keystone correction"
                  >
                    <Wand2 size={12} /> Auto Straighten &amp; Verticals
                  </button>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => handleAutoGeometry('horizon')}
                      title="Automatically detect and level tilted horizons"
                    >
                      Level Horizon
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => handleAutoGeometry('verticals')}
                      title="Automatically straighten converging building verticals"
                    >
                      Fix Verticals
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, marginBottom: 4 }}>
                  <button
                    className="btn btn-sm"
                    onClick={() => handleQuarterRotate(-1)}
                    title="Rotate 90° Counter-Clockwise"
                  >
                    <RotateCcw size={12} /> 90°
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => handleQuarterRotate(1)}
                    title="Rotate 90° Clockwise"
                  >
                    <RotateCw size={12} /> 90°
                  </button>
                  <button
                    className={`btn btn-sm ${edits.flipH ? 'btn-active' : ''}`}
                    onClick={() => patchEdits({ flipH: !edits.flipH })}
                    title="Flip Horizontally"
                  >
                    <FlipHorizontal size={12} /> H
                  </button>
                  <button
                    className={`btn btn-sm ${edits.flipV ? 'btn-active' : ''}`}
                    onClick={() => patchEdits({ flipV: !edits.flipV })}
                    title="Flip Vertically"
                  >
                    <FlipVertical size={12} /> V
                  </button>
                </div>
                <SliderControl
                  label="Rotate / Straighten"
                  value={edits.rotation}
                  min={-45}
                  max={45}
                  step={0.1}
                  unit="°"
                  onChange={(v) => patchEdits({ rotation: v })}
                />
                <SliderControl
                  label="Vertical Keystone"
                  value={edits.perspectiveV}
                  min={-50}
                  max={50}
                  onChange={(v) => patchEdits({ perspectiveV: v })}
                />
                <SliderControl
                  label="Horizontal Keystone"
                  value={edits.perspectiveH}
                  min={-50}
                  max={50}
                  onChange={(v) => patchEdits({ perspectiveH: v })}
                />
              </div>
            </>
          )}

          {/* ===================== TAB 2: ASTROPHOTOGRAPHY SUITE ===================== */}
          {tab === 'astro' && (
            <>
              <div className="panel-section">
                <div className="panel-section-header">
                  <div className="panel-section-title">
                    <MoonStar size={13} /> Astrophotography Darkroom
                  </div>
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      patchEdits({
                        astroBgExtract: 0,
                        astroBgNeutralize: 0,
                        astroArcsinhStretch: 0,
                        astroBlackPoint: 0,
                        astroScnrGreen: 0,
                        astroStarReduction: 0,
                        astroStarColor: 0,
                        astroHAlphaBoost: 0,
                        astroDustContrast: 0,
                        astroHotPixelRemoval: 0,
                      });
                      onNotify('Reset Astrophotography tools');
                    }}
                    title="Reset only Astrophotography sliders"
                  >
                    <RotateCcw size={11} /> Reset
                  </button>
                </div>

                <button
                  className="btn btn-ai"
                  onClick={() => {
                    if (!srcImgRef.current) return;
                    const calibrated = computeAutoAstroCalibration(srcImgRef.current);
                    patchEdits(calibrated);
                    onNotify('Auto-calibrated night sky (ABE, Neutralization, Arcsinh Stretch & SCNR)');
                  }}
                >
                  <Wand2 size={13} /> Auto-Calibrate Night Sky
                </button>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      patchEdits({
                        astroHotPixelRemoval: 40,
                        astroBgExtract: 55,
                        astroBgNeutralize: 50,
                        astroArcsinhStretch: 34,
                        astroBlackPoint: 14,
                        astroScnrGreen: 45,
                        astroDustContrast: 42,
                        astroStarReduction: 28,
                        astroStarColor: 25,
                        astroHAlphaBoost: 15,
                      });
                      onNotify('Applied Milky Way Nightscape astro workflow');
                    }}
                    title="Balanced Milky Way core stretch, gradient removal, dust lanes & mild star reduction"
                  >
                    Milky Way
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      patchEdits({
                        astroHotPixelRemoval: 55,
                        astroBgExtract: 68,
                        astroBgNeutralize: 65,
                        astroArcsinhStretch: 58,
                        astroBlackPoint: 20,
                        astroScnrGreen: 75,
                        astroDustContrast: 48,
                        astroStarReduction: 45,
                        astroStarColor: 35,
                        astroHAlphaBoost: 45,
                      });
                      onNotify('Applied Deep-Sky / Nebula Stretch workflow');
                    }}
                    title="Deep Arcsinh stretch, strong ABE & SCNR green removal, H-Alpha boost & star reduction"
                  >
                    Deep-Sky
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      patchEdits({
                        filmSimulation: 'om-astro-halpha',
                        filmIntensity: 85,
                        astroHotPixelRemoval: 50,
                        astroBgExtract: 60,
                        astroBgNeutralize: 60,
                        astroArcsinhStretch: 44,
                        astroBlackPoint: 16,
                        astroScnrGreen: 65,
                        astroHAlphaBoost: 62,
                        astroDustContrast: 38,
                        astroStarReduction: 35,
                        astroStarColor: 30,
                      });
                      onNotify('Applied OM-3 Astro H-Alpha workflow');
                    }}
                    title="Tuned for OM-3 Astro & H-Alpha emission nebulae"
                  >
                    OM-3 H-Alpha
                  </button>
                </div>

                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  PixInsight &amp; Siril-inspired pipeline: Hot Pixel Rejection → Background Extraction → Arcsinh Stretch → SCNR → Star &amp; Nebula Control.
                </div>
              </div>

              {/* 1. Background Extraction & Sky Neutralization */}
              <div className="panel-section">
                <div className="panel-section-title">Light Pollution &amp; Sky Calibration</div>
                <SliderControl
                  label="Background Extraction (ABE)"
                  value={edits.astroBgExtract ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroBgExtract: v })}
                />
                <SliderControl
                  label="Background Neutralization"
                  value={edits.astroBgNeutralize ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroBgNeutralize: v })}
                />
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Fits a 2D polynomial sky model across star-rejected dark-sky samples to flatten moonlight &amp; city skyglow gradients.
                </div>
              </div>

              {/* 2. Non-Linear Stretch & SCNR Green Cast Removal */}
              <div className="panel-section">
                <div className="panel-section-title">Histogram Stretch &amp; SCNR</div>
                <SliderControl
                  label="Arcsinh Stretch (Color-Safe)"
                  value={edits.astroArcsinhStretch ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroArcsinhStretch: v })}
                />
                <SliderControl
                  label="Sky Black Point"
                  value={edits.astroBlackPoint ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroBlackPoint: v })}
                />
                <SliderControl
                  label="SCNR Green Cast Removal"
                  value={edits.astroScnrGreen ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroScnrGreen: v })}
                />
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Arcsinh lifts faint Milky Way dust &amp; nebulae without washing out star cores. SCNR strips Bayer/airglow green casts.
                </div>
              </div>

              {/* 3. Star Field Control */}
              <div className="panel-section">
                <div className="panel-section-title">Star Field Control</div>
                <SliderControl
                  label="Star Reduction (Morphological)"
                  value={edits.astroStarReduction ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroStarReduction: v })}
                />
                <SliderControl
                  label="Star Color Vibrance"
                  value={edits.astroStarColor ?? 0}
                  min={-50}
                  max={100}
                  onChange={(v) => patchEdits({ astroStarColor: v })}
                />
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Shrinks bloated star halos using a point-source star mask so faint nebulae pop, while restoring blue/gold stellar colors.
                </div>
              </div>

              {/* 4. Nebula Structure & Long-Exposure Sensor Cleanup */}
              <div className="panel-section">
                <div className="panel-section-title">Nebula, Dust &amp; Sensor Cleanup</div>
                <SliderControl
                  label="H-Alpha (656nm) Emission Boost"
                  value={edits.astroHAlphaBoost ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroHAlphaBoost: v })}
                />
                <SliderControl
                  label="Dark Nebula & Dust Contrast"
                  value={edits.astroDustContrast ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroDustContrast: v })}
                />
                <SliderControl
                  label="Hot Pixel Rejection"
                  value={edits.astroHotPixelRemoval ?? 0}
                  min={0}
                  max={100}
                  onChange={(v) => patchEdits({ astroHotPixelRemoval: v })}
                />
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  Star-protected local contrast deepens dark dust lanes without ringing halos; Hot Pixel Rejection removes isolated long-exposure stuck pixels.
                </div>
              </div>
            </>
          )}
        </div>
      </aside>

      {showCreateLutModal && activePhoto && (
        <CreateLutModal
          activePhoto={activePhoto}
          onSaveLutToLibrary={(lut) => {
            onImportCustomLuts([lut]);
            setFilmBrandFilter('LUT');
            setManageLuts(false);
            onNotify(
              `Saved ${lut.size}³ LUT "${lut.name}" to LUT Library — select another photo to apply it!`
            );
          }}
          onClose={() => setShowCreateLutModal(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
