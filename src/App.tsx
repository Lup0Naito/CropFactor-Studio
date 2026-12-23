import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Aperture,
  Download,
  Frame,
  ImagePlus,
  LayoutGrid,
  Redo2,
  Settings,
  Sliders,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { AiModelsModal } from './components/AiModelsModal';
import { BorderStudioView } from './components/BorderStudioView';
import { CatalogView } from './components/CatalogView';
import { DevelopView } from './components/DevelopView';
import { ExportDirSetupModal } from './components/ExportDirSetupModal';
import { ExportModal, ExportToCatalogPayload } from './components/ExportModal';
import { ImportProgressModal, ImportProgressState } from './components/ImportProgressModal';
import { OptionsModal, AppTheme, getThemeMeta, isValidAppTheme } from './components/OptionsModal';
import { StartupSplash } from './components/StartupSplash';
import { APP_VERSION } from './version';
import { getCameraBodyById } from './data/cameras';
import {
  BUILTIN_PRESETS,
  createDefaultBorder,
  createDefaultEdits,
} from './data/filmSimulations';
import { getLensById } from './data/lenses';
import { setRegisteredCustomLuts } from './engine/cubeLut';
import { extractPhotoExif } from './engine/exifParser';
import { cleanFilmSimulationName } from './engine/makerNoteParser';
import { extractEmbeddedJpegFromRaw } from './engine/rawPreviewBrowser';
import { loadPersistedCatalog, loadPersistedLuts, savePersistedCatalog, savePersistedLuts } from './engine/storage';
import { modKey, redoShortcutLabel } from './utils/platform';
import {
  BorderSettings,
  CatalogAlbum,
  CatalogPhoto,
  CustomLutRecord,
  EditSettings,
  UserPreset,
  WorkspaceTab,
} from './types';

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function loadImageDimensionsAndThumb(dataUrl: string): Promise<{ width: number; height: number; thumbUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const scale = Math.min(1, 420 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      const ctx = c.getContext('2d');
      ctx?.drawImage(img, 0, 0, c.width, c.height);
      resolve({ width: w, height: h, thumbUrl: c.toDataURL('image/jpeg', 0.82) });
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<WorkspaceTab>('catalog');
  const [photos, setPhotos] = useState<CatalogPhoto[]>([]);
  const [albums, setAlbums] = useState<CatalogAlbum[]>([
    { id: 'album-favorites', name: 'Best Selects', createdAt: new Date().toISOString() },
  ]);
  const [presets, setPresets] = useState<UserPreset[]>(BUILTIN_PRESETS);
  const [customLuts, setCustomLuts] = useState<CustomLutRecord[]>([]);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [copiedEdits, setCopiedEdits] = useState<EditSettings | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [showAiModels, setShowAiModels] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [showStartupSplash, setShowStartupSplash] = useState<boolean>(() => !window.electronAPI?.isElectron);
  const [editedPhotosDir, setEditedPhotosDir] = useState<string>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('cropfactor_export_dir') || '' : '';
    } catch {
      return '';
    }
  });
  const [editedPhotosSetupDone, setEditedPhotosSetupDone] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined'
        ? window.localStorage.getItem('cropfactor_export_setup_done') === '1'
        : false;
    } catch {
      return false;
    }
  });
  const [defaultExportDir, setDefaultExportDir] = useState<string>('');
  const [showExportDirSetup, setShowExportDirSetup] = useState(false);
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('cropfactor_right_sidebar_open') : null;
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [theme, setTheme] = useState<AppTheme>(() => {
    const saved =
      typeof window !== 'undefined'
        ? window.localStorage.getItem('cropfactor_theme') ?? window.localStorage.getItem('optiklab_theme')
        : null;
    return isValidAppTheme(saved) ? saved : 'dark';
  });
  const lastDarkThemeRef = useRef<AppTheme>(getThemeMeta(theme).mode === 'dark' ? theme : 'dark');
  const lastLightThemeRef = useRef<AppTheme>(getThemeMeta(theme).mode === 'light' ? theme : 'light');
  const [aiModelsInitialTab, setAiModelsInitialTab] = useState<'denoise' | 'deblur' | 'sharpen' | 'upscale'>('denoise');
  const [selectedAiModelId, setSelectedAiModelId] = useState<string | undefined>(undefined);
  const [selectedDeblurModelId, setSelectedDeblurModelId] = useState<string | undefined>(undefined);
  const [selectedSharpenModelId, setSelectedSharpenModelId] = useState<string | undefined>(undefined);
  const [selectedUpscaleModelId, setSelectedUpscaleModelId] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressState>({
    active: false,
    total: 0,
    processed: 0,
    imported: 0,
    skipped: 0,
    currentFilename: '',
    lastMatchedGear: '',
    startedAt: 0,
    cancelling: false,
  });
  const importCancelRef = useRef(false);

  // Undo / Redo per-photo stacks
  const [undoStack, setUndoStack] = useState<Array<{ photoId: string; edits: EditSettings }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ photoId: string; edits: EditSettings }>>([]);

  const browserFileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Hydrate catalog & custom LUTs from disk (Electron) or IndexedDB (Browser), starting empty when fresh
  useEffect(() => {
    let active = true;
    (async () => {
      const [saved, loadedLuts] = await Promise.all([loadPersistedCatalog(), loadPersistedLuts()]);
      if (!active) return;
      if (Array.isArray(loadedLuts)) {
        setRegisteredCustomLuts(loadedLuts);
        setCustomLuts(loadedLuts);
      }
      if (saved) {
        const cleanedPhotos = (saved.photos || [])
          .filter((p) => !p.isSample)
          .map((p) => {
            const nextExif = p.exif.filmSimulation
              ? { ...p.exif, filmSimulation: cleanFilmSimulationName(p.exif.filmSimulation) }
              : p.exif;
            // Clean up old untouched auto-applied lens/vignette defaults from earlier imports
            const hasLegacyAutoOptics =
              p.edits.lensCorrectionEnabled === true &&
              p.edits.distortionAmount === 100 &&
              p.edits.vignetteCorrection === 50 &&
              p.edits.caRedScale === 0 &&
              p.edits.caBlueScale === 0;
            const nextEdits = hasLegacyAutoOptics
              ? {
                  ...p.edits,
                  lensCorrectionEnabled: false,
                  useProfileDistortion: false,
                  distortionAmount: 0,
                  caLateralEnabled: false,
                  vignetteCorrection: 0,
                }
              : p.edits;
            return { ...p, exif: nextExif, edits: nextEdits };
          });
        setPhotos(cleanedPhotos);
        if (saved.albums.length > 0) setAlbums(saved.albums);
        if (Array.isArray(saved.presets)) setPresets(saved.presets);
        if (saved.settings?.editedPhotosDir) {
          setEditedPhotosDir(saved.settings.editedPhotosDir);
        }
        if (saved.settings?.editedPhotosSetupDone) {
          setEditedPhotosSetupDone(true);
        }
        setSelectedPhotoId(cleanedPhotos[0]?.id ?? null);
      }
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Apply active color theme to root document and persist choice
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = getThemeMeta(theme);
    if (meta.mode === 'dark') lastDarkThemeRef.current = theme;
    else lastLightThemeRef.current = theme;
    try {
      window.localStorage.setItem('cropfactor_theme', theme);
    } catch {
      // ignore storage restrictions
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem('cropfactor_right_sidebar_open', rightSidebarOpen ? '1' : '0');
    } catch {
      // ignore storage restrictions
    }
  }, [rightSidebarOpen]);

  // Auto-detect any already-downloaded local offline AI models (Denoise & 2x Upscale) on startup
  useEffect(() => {
    if (!window.electronAPI?.isElectron) return;
    window.electronAPI
      .listAiModels()
      .then((list) => {
        const installedDenoise = list.find((m) => m.category === 'denoise' && m.installed);
        if (installedDenoise) setSelectedAiModelId(installedDenoise.id);
        const installedDeblur = list.find((m) => m.category === 'deblur' && m.installed);
        if (installedDeblur) setSelectedDeblurModelId(installedDeblur.id);
        const installedSharpen = list.find((m) => m.category === 'sharpen' && m.installed);
        if (installedSharpen) setSelectedSharpenModelId(installedSharpen.id);
        const installedUpscale = list.find((m) => m.category === 'upscale' && m.installed);
        if (installedUpscale) setSelectedUpscaleModelId(installedUpscale.id);
      })
      .catch(() => {});
  }, []);

  // Persist editedPhotosDir & setup status to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem('cropfactor_export_dir', editedPhotosDir);
      window.localStorage.setItem('cropfactor_export_setup_done', editedPhotosSetupDone ? '1' : '0');
    } catch {
      // ignore storage restrictions
    }
  }, [editedPhotosDir, editedPhotosSetupDone]);

  // Prompt first-time Edited Photos Directory setup on Windows desktop startup
  useEffect(() => {
    if (!hydrated || !window.electronAPI?.isElectron) return;
    window.electronAPI
      .getAppInfo()
      .then((info) => {
        if (info.defaultExportDir) {
          setDefaultExportDir(info.defaultExportDir);
        }
        if (!editedPhotosSetupDone && !editedPhotosDir) {
          setShowExportDirSetup(true);
        }
      })
      .catch(() => {});
  }, [hydrated, editedPhotosSetupDone, editedPhotosDir]);

  // Auto-save catalog whenever state changes
  useEffect(() => {
    if (!hydrated) return;
    const t = window.setTimeout(() => {
      savePersistedCatalog({
        photos,
        albums,
        presets,
        settings: { editedPhotosDir, editedPhotosSetupDone },
      });
    }, 450);
    return () => window.clearTimeout(t);
  }, [photos, albums, presets, editedPhotosDir, editedPhotosSetupDone, hydrated]);

  // Persist custom .cube LUTs independently so slider edits don't rewrite LUT payloads
  useEffect(() => {
    setRegisteredCustomLuts(customLuts);
    if (!hydrated) return;
    savePersistedLuts(customLuts);
  }, [customLuts, hydrated]);

  const activePhoto = photos.find((p) => p.id === selectedPhotoId) ?? photos[0] ?? null;

  // Keyboard shortcuts (ratings 1-5, P pick, X reject, Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z or Cmd/Ctrl+Y redo)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === ']' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setRightSidebarOpen((v) => !v);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        if (redoStack.length > 0) {
          const next = redoStack[redoStack.length - 1];
          const cur = photos.find((p) => p.id === next.photoId);
          if (cur) {
            setUndoStack((u) => [...u, { photoId: cur.id, edits: cur.edits }]);
            setPhotos((prev) => prev.map((p) => (p.id === next.photoId ? { ...p, edits: next.edits } : p)));
            setRedoStack((r) => r.slice(0, -1));
            notify('Redo');
          }
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (undoStack.length > 0) {
          const last = undoStack[undoStack.length - 1];
          const cur = photos.find((p) => p.id === last.photoId);
          if (cur) {
            setRedoStack((r) => [...r, { photoId: cur.id, edits: cur.edits }]);
            setPhotos((prev) => prev.map((p) => (p.id === last.photoId ? { ...p, edits: last.edits } : p)));
            setUndoStack((u) => u.slice(0, -1));
            notify('Undo');
          }
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        if (redoStack.length > 0) {
          const next = redoStack[redoStack.length - 1];
          const cur = photos.find((p) => p.id === next.photoId);
          if (cur) {
            setUndoStack((u) => [...u, { photoId: cur.id, edits: cur.edits }]);
            setPhotos((prev) => prev.map((p) => (p.id === next.photoId ? { ...p, edits: next.edits } : p)));
            setRedoStack((r) => r.slice(0, -1));
            notify('Redo');
          }
        }
        return;
      }

      if (!activePhoto) return;
      if (e.key >= '1' && e.key <= '5') {
        const rating = Number(e.key);
        setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, rating } : p)));
      } else if (e.key === '0') {
        setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, rating: 0 } : p)));
      } else if (e.key.toLowerCase() === 'p') {
        setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, flag: 'pick' } : p)));
      } else if (e.key.toLowerCase() === 'x') {
        setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, flag: 'reject' } : p)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activePhoto, photos, undoStack, redoStack, notify]);

  const ingestNativeFilePaths = async (filePaths: string[]) => {
    if (!filePaths.length || !window.electronAPI?.isElectron) return;
    importCancelRef.current = false;
    const startedAt = Date.now();
    setImportProgress({
      active: true,
      total: filePaths.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      currentFilename: filePaths[0].split(/[\\/]/).pop() ?? '',
      lastMatchedGear: '',
      startedAt,
      cancelling: false,
    });

    let importedCount = 0;
    let skippedCount = 0;
    let firstImportedId: string | null = null;
    let pendingBatch: CatalogPhoto[] = [];

    const flushBatch = () => {
      if (!pendingBatch.length) return;
      const toAdd = pendingBatch;
      pendingBatch = [];
      setPhotos((prev) => [...toAdd, ...prev]);
      if (!firstImportedId) {
        firstImportedId = toAdd[0].id;
        setSelectedPhotoId(firstImportedId);
      }
    };

    for (let i = 0; i < filePaths.length; i++) {
      if (importCancelRef.current) break;
      const fp = filePaths[i];
      const baseName = fp.split(/[\\/]/).pop() ?? fp;

      setImportProgress((prev) => ({
        ...prev,
        currentFilename: baseName,
      }));

      let matchedGearLabel = '';
      try {
        const item = await window.electronAPI.importSingleFile(fp);
        if (!item) {
          skippedCount++;
        } else {
          let width = item.width;
          let height = item.height;
          let thumbUrl = item.thumbUrl ?? '';

          if (!thumbUrl && item.dataUrl) {
            const dims = await loadImageDimensionsAndThumb(item.dataUrl);
            width = dims.width;
            height = dims.height;
            thumbUrl = dims.thumbUrl;
          }

          if (!thumbUrl) {
            skippedCount++;
          } else {
            const exifSource = item.exifBufferBase64
              ? base64ToUint8Array(item.exifBufferBase64)
              : thumbUrl;
            const previewExifBytes = item.previewExifBase64
              ? base64ToUint8Array(item.previewExifBase64)
              : undefined;
            const exif = await extractPhotoExif(
              exifSource,
              width || 1200,
              height || 900,
              item.filename,
              previewExifBytes,
              item.fileSizeBytes
            );
            const body = getCameraBodyById(exif.matchedBodyId);
            const lens = getLensById(exif.matchedLensId);
            if (body || lens) {
              matchedGearLabel = [body ? `${body.brand} ${body.model}` : '', lens?.name ?? '']
                .filter(Boolean)
                .join(' + ');
            }

            pendingBatch.push({
              id: `photo-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
              filename: item.filename,
              filePath: item.filePath,
              dataUrl: '', // Loaded on-demand from disk via file:readFullImage to keep 120+ photo catalogs fast!
              thumbUrl,
              importedAt: new Date().toISOString(),
              exif,
              edits: createDefaultEdits(),
              border: createDefaultBorder(),
              rating: 0,
              flag: 'none',
              colorLabel: 'none',
              albums: [],
              tags: [],
            });
            importedCount++;
          }
        }
      } catch {
        skippedCount++;
      }

      if (pendingBatch.length >= 4) {
        flushBatch();
      }

      setImportProgress((prev) => ({
        ...prev,
        processed: i + 1,
        imported: importedCount,
        skipped: skippedCount,
        lastMatchedGear: matchedGearLabel || prev.lastMatchedGear,
      }));

      // Yield to browser paint so progress bar animates smoothly
      await new Promise((r) => window.setTimeout(r, 0));
    }

    flushBatch();
    setImportProgress((prev) => ({ ...prev, active: false, cancelling: false }));

    if (importedCount > 0) {
      notify(
        importCancelRef.current
          ? `Import cancelled — kept ${importedCount} imported photograph${importedCount > 1 ? 's' : ''}`
          : `Imported ${importedCount} photograph${importedCount > 1 ? 's' : ''} with thumbnails & EXIF profiles`
      );
    } else if (!importCancelRef.current) {
      notify('No supported image files could be imported');
    }
  };

  const ingestBrowserFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    importCancelRef.current = false;
    const startedAt = Date.now();
    setImportProgress({
      active: true,
      total: files.length,
      processed: 0,
      imported: 0,
      skipped: 0,
      currentFilename: files[0].name,
      lastMatchedGear: '',
      startedAt,
      cancelling: false,
    });

    let importedCount = 0;
    let skippedCount = 0;
    let pendingBatch: CatalogPhoto[] = [];
    let firstId: string | null = null;

    const flushBatch = () => {
      if (!pendingBatch.length) return;
      const toAdd = pendingBatch;
      pendingBatch = [];
      setPhotos((prev) => [...toAdd, ...prev]);
      if (!firstId) {
        firstId = toAdd[0].id;
        setSelectedPhotoId(firstId);
      }
    };

    for (let i = 0; i < files.length; i++) {
      if (importCancelRef.current) break;
      const file = files[i];
      setImportProgress((prev) => ({ ...prev, currentFilename: file.name }));

      let matchedGearLabel = '';
      try {
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        const buf = await file.arrayBuffer();
        let displayBlob: Blob = file;

        if (['orf', 'raf', 'rw2', 'dng', 'arw'].includes(ext)) {
          const extracted = extractEmbeddedJpegFromRaw(buf);
          if (!extracted) {
            skippedCount++;
            continue;
          }
          displayBlob = extracted;
        }

        const dataUrl = await readBlobAsDataUrl(displayBlob);
        const { width, height, thumbUrl } = await loadImageDimensionsAndThumb(dataUrl);
        const previewExifBytes =
          displayBlob !== file ? new Uint8Array(await displayBlob.slice(0, 131072).arrayBuffer()) : undefined;
        const exif = await extractPhotoExif(buf, width, height, file.name, previewExifBytes, file.size);
        const body = getCameraBodyById(exif.matchedBodyId);
        const lens = getLensById(exif.matchedLensId);
        if (body || lens) {
          matchedGearLabel = [body ? `${body.brand} ${body.model}` : '', lens?.name ?? '']
            .filter(Boolean)
            .join(' + ');
        }

        pendingBatch.push({
          id: `photo-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          filename: file.name,
          dataUrl,
          thumbUrl,
          importedAt: new Date().toISOString(),
          exif,
          edits: createDefaultEdits(),
          border: createDefaultBorder(),
          rating: 0,
          flag: 'none',
          colorLabel: 'none',
          albums: [],
          tags: [],
        });
        importedCount++;
      } catch {
        skippedCount++;
      }

      if (pendingBatch.length >= 4) flushBatch();
      setImportProgress((prev) => ({
        ...prev,
        processed: i + 1,
        imported: importedCount,
        skipped: skippedCount,
        lastMatchedGear: matchedGearLabel || prev.lastMatchedGear,
      }));
      await new Promise((r) => window.setTimeout(r, 0));
    }

    flushBatch();
    setImportProgress((prev) => ({ ...prev, active: false, cancelling: false }));

    if (importedCount > 0) {
      notify(`Imported ${importedCount} photo${importedCount > 1 ? 's' : ''} into Catalog`);
    } else if (!importCancelRef.current) {
      notify('Could not decode selected files. Supported: JPG, PNG, WebP, ORF, RAF, ARW, RW2, DNG');
    }
  };

  const handleImportFiles = async () => {
    if (window.electronAPI?.isElectron) {
      const filePaths = await window.electronAPI.pickImageFiles();
      await ingestNativeFilePaths(filePaths);
    } else {
      browserFileInputRef.current?.click();
    }
  };

  const handleImportFolder = async () => {
    if (window.electronAPI?.isElectron) {
      const filePaths = await window.electronAPI.pickFolder();
      await ingestNativeFilePaths(filePaths);
    } else {
      browserFileInputRef.current?.click();
    }
  };

  const handleRescanExif = async () => {
    if (!photos.length) return;
    let updatedCount = 0;
    let foundFilmCount = 0;
    const updatedPhotos: CatalogPhoto[] = [];

    for (const p of photos) {
      if (p.filePath && window.electronAPI?.isElectron) {
        try {
          const res = await window.electronAPI.readExifHeader(p.filePath);
          const b64 = typeof res === 'string' ? res : res?.exifBufferBase64;
          const pB64 = typeof res === 'object' && res ? res.previewExifBase64 : undefined;
          const fileSizeBytes =
            typeof res === 'object' && res && res.fileSizeBytes ? res.fileSizeBytes : p.exif.fileSizeBytes;
          if (b64) {
            const bytes = base64ToUint8Array(b64);
            const previewBytes = pB64 ? base64ToUint8Array(pB64) : undefined;
            const fresh = await extractPhotoExif(
              bytes,
              p.exif.previewWidth ?? p.exif.width,
              p.exif.previewHeight ?? p.exif.height,
              p.filename,
              previewBytes,
              fileSizeBytes
            );
            updatedCount++;
            if (fresh.filmSimulation) foundFilmCount++;
            updatedPhotos.push({
              ...p,
              exif: {
                ...p.exif,
                ...fresh,
                // Keep user's manual film sim if fresh parse didn't find one
                filmSimulation: fresh.filmSimulation ?? p.exif.filmSimulation,
                filmSimulationSource: fresh.filmSimulationSource ?? p.exif.filmSimulationSource,
              },
            });
            continue;
          }
        } catch {
          // fall through to keep existing
        }
      }
      updatedPhotos.push(p);
    }

    setPhotos(updatedPhotos);
    notify(
      updatedCount > 0
        ? `Re-scanned EXIF on ${updatedCount} photos (${foundFilmCount} film simulation / color profiles detected)`
        : 'Re-scan applies to photos imported from disk in Windows desktop mode'
    );
  };

  const handleUpdateEdits = (photoId: string, nextEdits: EditSettings) => {
    setPhotos((prev) => {
      const existing = prev.find((p) => p.id === photoId);
      if (existing) {
        setUndoStack((u) => [...u.slice(-24), { photoId, edits: existing.edits }]);
        setRedoStack([]);
      }
      return prev.map((p) => (p.id === photoId ? { ...p, edits: nextEdits } : p));
    });
  };

  const handleUpdateBorder = (photoId: string, border: BorderSettings) => {
    setPhotos((prev) => prev.map((p) => (p.id === photoId ? { ...p, border } : p)));
  };

  const handleUpdatePhoto = (photoId: string, patch: Partial<CatalogPhoto>) => {
    setPhotos((prev) => prev.map((p) => (p.id === photoId ? { ...p, ...patch } : p)));
  };

  const handleDeletePhoto = (photoId: string) => {
    setPhotos((prev) => {
      const next = prev.filter((p) => p.id !== photoId);
      if (selectedPhotoId === photoId) {
        setSelectedPhotoId(next[0]?.id ?? null);
      }
      return next;
    });
    notify('Removed photo from catalog');
  };

  const handlePickEditedPhotosDir = async (): Promise<string | null> => {
    if (!window.electronAPI?.isElectron) return null;
    const picked = await window.electronAPI.pickExportDir(editedPhotosDir || defaultExportDir);
    if (!picked) return null;
    const ensured = await window.electronAPI.ensureDir(picked);
    const finalDir = ensured.ok && ensured.dirPath ? ensured.dirPath : picked;
    setEditedPhotosDir(finalDir);
    setEditedPhotosSetupDone(true);
    notify(`Edited Photos Directory set to "${finalDir}"`);
    return finalDir;
  };

  const handleCreateAlbum = (name: string, parentId?: string): string => {
    const newId = `album-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const parent = parentId ? albums.find((a) => a.id === parentId) : undefined;
    setAlbums((prev) => [
      ...prev,
      { id: newId, name, parentId, createdAt: new Date().toISOString() },
    ]);
    notify(parent ? `Created sub-album "${name}" inside "${parent.name}"` : `Created album "${name}"`);
    return newId;
  };

  const handleAddExportedPhotoToCatalog = (payload: ExportToCatalogPayload) => {
    if (!activePhoto) return;
    const rawFormatMap = { jpeg: 'JPEG', png: 'PNG', webp: 'WEBP' } as const;
    const exportedPhoto: CatalogPhoto = {
      id: `photo-exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      filename: payload.filename,
      filePath: payload.filePath,
      dataUrl: payload.filePath ? '' : payload.dataUrl,
      thumbUrl: payload.thumbUrl,
      importedAt: new Date().toISOString(),
      exif: payload.includeExif
        ? {
            ...activePhoto.exif,
            width: payload.width,
            height: payload.height,
            previewWidth: undefined,
            previewHeight: undefined,
            rawFormat: rawFormatMap[payload.format],
            fileSizeBytes: payload.fileSizeBytes,
          }
        : {
            width: payload.width,
            height: payload.height,
            rawFormat: rawFormatMap[payload.format],
            fileSizeBytes: payload.fileSizeBytes,
          },
      edits: createDefaultEdits(),
      border: { ...createDefaultBorder(), enabled: false },
      rating: activePhoto.rating,
      flag: 'pick',
      colorLabel: activePhoto.colorLabel,
      albums: [payload.albumId],
      tags: Array.from(new Set([...activePhoto.tags, 'edited'])),
      isExportedCopy: true,
    };
    setPhotos((prev) => [exportedPhoto, ...prev]);
  };

  const handleUndo = () => {
    if (!undoStack.length) return;
    const last = undoStack[undoStack.length - 1];
    const cur = photos.find((p) => p.id === last.photoId);
    if (!cur) return;
    setRedoStack((r) => [...r, { photoId: cur.id, edits: cur.edits }]);
    setPhotos((prev) => prev.map((p) => (p.id === last.photoId ? { ...p, edits: last.edits } : p)));
    setUndoStack((u) => u.slice(0, -1));
  };

  const handleRedo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    const cur = photos.find((p) => p.id === next.photoId);
    if (!cur) return;
    setUndoStack((u) => [...u, { photoId: cur.id, edits: cur.edits }]);
    setPhotos((prev) => prev.map((p) => (p.id === next.photoId ? { ...p, edits: next.edits } : p)));
    setRedoStack((r) => r.slice(0, -1));
  };

  // Native macOS application menu actions (always invoke fresh closures via ref)
  const menuActionHandlerRef = useRef<(action: string) => void>(() => {});
  menuActionHandlerRef.current = (action: string) => {
    switch (action) {
      case 'open-settings':
        setShowOptions(true);
        break;
      case 'open-ai-models':
        setShowAiModels(true);
        break;
      case 'import-files':
        void handleImportFiles();
        break;
      case 'import-folder':
        void handleImportFolder();
        break;
      case 'export':
        if (activePhoto) setShowExport(true);
        break;
      case 'tab-catalog':
        setTab('catalog');
        break;
      case 'tab-develop':
        setTab('develop');
        break;
      case 'tab-border':
        setTab('border');
        break;
      case 'toggle-sidebar':
        setRightSidebarOpen((v) => !v);
        break;
      case 'undo': {
        const el = document.activeElement as HTMLElement | null;
        if (el && (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable)) {
          document.execCommand('undo');
          return;
        }
        if (undoStack.length > 0) {
          handleUndo();
          notify('Undo');
        }
        break;
      }
      case 'redo': {
        const el = document.activeElement as HTMLElement | null;
        if (el && (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable)) {
          document.execCommand('redo');
          return;
        }
        if (redoStack.length > 0) {
          handleRedo();
          notify('Redo');
        }
        break;
      }
      default:
        break;
    }
  };

  useEffect(() => {
    const unsub = window.electronAPI?.onMenuAction?.((action) => {
      menuActionHandlerRef.current(action);
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  return (
    <div className="app-shell">
      {/* Hidden browser file input fallback */}
      <input
        ref={browserFileInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.tif,.tiff,.orf,.raf,.rw2,.dng,.arw,image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) {
            ingestBrowserFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* TOP STUDIO HEADER */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Aperture size={18} />
          </div>
          <div>
            <div className="brand-title">
              Cropfactor Studio
            </div>
            <div className="brand-sub">Cropped Sensor AI Enhanced Dark Room</div>
          </div>
        </div>

        <nav className="nav-tabs">
          <button className={`nav-tab ${tab === 'catalog' ? 'active' : ''}`} onClick={() => setTab('catalog')}>
            <LayoutGrid size={14} /> Catalog ({photos.length})
          </button>
          <button className={`nav-tab ${tab === 'develop' ? 'active' : ''}`} onClick={() => setTab('develop')}>
            <Sliders size={14} /> Develop &amp; AI
          </button>
          <button className={`nav-tab ${tab === 'border' ? 'active' : ''}`} onClick={() => setTab('border')}>
            <Frame size={14} /> EXIF Borders
          </button>
        </nav>

        <div className="topbar-actions">
          <button className="btn btn-ghost btn-icon" onClick={handleUndo} disabled={!undoStack.length} title={`Undo (${modKey()}Z)`}>
            <Undo2 size={14} />
          </button>
          <button className="btn btn-ghost btn-icon" onClick={handleRedo} disabled={!redoStack.length} title={`Redo (${redoShortcutLabel()})`}>
            <Redo2 size={14} />
          </button>
          <button className="btn" onClick={handleImportFiles}>
            <ImagePlus size={14} /> Import
          </button>
          <button className="btn btn-primary" disabled={!activePhoto} onClick={() => setShowExport(true)}>
            <Download size={14} /> Export
          </button>
          <button className="btn btn-icon" onClick={() => setShowOptions(true)} title="Settings, Themes & AI Models">
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* ACTIVE WORKSPACE */}
      {tab === 'catalog' && (
        <CatalogView
          photos={photos}
          albums={albums}
          selectedPhotoId={activePhoto?.id ?? null}
          copiedEditsAvailable={Boolean(copiedEdits)}
          onSelectPhoto={setSelectedPhotoId}
          onOpenDevelop={(id) => {
            setSelectedPhotoId(id);
            setTab('develop');
          }}
          onOpenBorder={(id) => {
            setSelectedPhotoId(id);
            setTab('border');
          }}
          onUpdatePhoto={handleUpdatePhoto}
          onDeletePhoto={handleDeletePhoto}
          onCreateAlbum={handleCreateAlbum}
          onRenameAlbum={(albumId, newName) => {
            const trimmed = newName.trim();
            if (!trimmed) return;
            setAlbums((prev) => prev.map((a) => (a.id === albumId ? { ...a, name: trimmed } : a)));
            notify(`Renamed album to "${trimmed}"`);
          }}
          onDeleteAlbum={(albumId) => {
            const target = albums.find((a) => a.id === albumId);
            const toDelete = new Set<string>([albumId]);
            let added = true;
            while (added) {
              added = false;
              for (const a of albums) {
                if (a.parentId && toDelete.has(a.parentId) && !toDelete.has(a.id)) {
                  toDelete.add(a.id);
                  added = true;
                }
              }
            }
            setAlbums((prev) => prev.filter((a) => !toDelete.has(a.id)));
            setPhotos((prev) => prev.map((p) => ({ ...p, albums: p.albums.filter((id) => !toDelete.has(id)) })));
            if (target) {
              const subCnt = toDelete.size - 1;
              notify(
                subCnt > 0
                  ? `Deleted "${target.name}" and ${subCnt} sub-${subCnt === 1 ? 'album' : 'albums'} (originals untouched)`
                  : `Deleted album "${target.name}" (originals untouched)`
              );
            }
          }}
          onTogglePhotoAlbum={(photoId, albumId) => {
            setPhotos((prev) =>
              prev.map((p) => {
                if (p.id !== photoId) return p;
                const has = p.albums.includes(albumId);
                return { ...p, albums: has ? p.albums.filter((x) => x !== albumId) : [...p.albums, albumId] };
              })
            );
          }}
          onAddPhotosToAlbum={(photoIds, albumId, sourceLabel) => {
            const album = albums.find((a) => a.id === albumId);
            if (!album || !photoIds.length) return;
            const idSet = new Set(photoIds);
            const toAddCount = photos.filter((p) => idSet.has(p.id) && !p.albums.includes(albumId)).length;
            if (toAddCount > 0) {
              setPhotos((prev) =>
                prev.map((p) => {
                  if (!idSet.has(p.id) || p.albums.includes(albumId)) return p;
                  return { ...p, albums: [...p.albums, albumId] };
                })
              );
              notify(
                toAddCount === 1 && sourceLabel
                  ? `Added "${sourceLabel}" to "${album.name}"`
                  : `Added ${toAddCount} ${toAddCount === 1 ? 'photo' : 'photos'} to "${album.name}"`
              );
            } else {
              notify(`Already in "${album.name}"`);
            }
          }}
          onCopyEdits={(photoId) => {
            const target = photos.find((p) => p.id === photoId);
            if (target) {
              setCopiedEdits({ ...target.edits });
              notify('Copied develop settings to clipboard');
            }
          }}
          onPasteEdits={(photoId) => {
            if (!copiedEdits) return;
            handleUpdateEdits(photoId, { ...copiedEdits });
            notify('Pasted develop settings');
          }}
          onImportFiles={handleImportFiles}
          onImportFolder={handleImportFolder}
          onRescanExif={handleRescanExif}
          onDropFiles={(files) => ingestBrowserFiles(files)}
          rightSidebarOpen={rightSidebarOpen}
          onToggleRightSidebar={() => setRightSidebarOpen((v) => !v)}
        />
      )}

      {tab === 'develop' && (
          <DevelopView
          photos={photos}
          activePhoto={activePhoto}
          presets={presets}
          customLuts={customLuts}
          selectedAiModelId={selectedAiModelId}
          selectedDeblurModelId={selectedDeblurModelId}
          selectedSharpenModelId={selectedSharpenModelId}
          selectedUpscaleModelId={selectedUpscaleModelId}
          onSelectPhoto={setSelectedPhotoId}
          onUpdateEdits={handleUpdateEdits}
          onSavePreset={(name, edits) => {
            setPresets((prev) => [
              ...prev,
              { id: `preset-${Date.now()}`, name, category: 'Custom', edits: { ...edits } },
            ]);
            notify(`Saved preset "${name}"`);
          }}
          onDeletePreset={(presetId) => {
            const target = presets.find((pr) => pr.id === presetId);
            setPresets((prev) => prev.filter((pr) => pr.id !== presetId));
            notify(target ? `Deleted preset "${target.name}"` : 'Deleted preset');
          }}
          onImportCustomLuts={(imported) => {
            if (!imported.length) return;
            setCustomLuts((prev) => {
              const next = [...prev, ...imported];
              setRegisteredCustomLuts(next);
              return next;
            });
          }}
          onRenameCustomLut={(lutId, nextName) => {
            const cleaned = nextName.trim();
            if (!cleaned) return;
            setCustomLuts((prev) => {
              const next = prev.map((l) => (l.id === lutId ? { ...l, name: cleaned } : l));
              setRegisteredCustomLuts(next);
              return next;
            });
            notify(`Renamed LUT to "${cleaned}"`);
          }}
          onDeleteCustomLut={(lutId) => {
            const target = customLuts.find((l) => l.id === lutId);
            setCustomLuts((prev) => {
              const next = prev.filter((l) => l.id !== lutId);
              setRegisteredCustomLuts(next);
              return next;
            });
            setPhotos((prev) =>
              prev.map((p) =>
                p.edits.filmSimulation === lutId
                  ? { ...p, edits: { ...p.edits, filmSimulation: 'none' } }
                  : p
              )
            );
            notify(target ? `Deleted LUT "${target.name}"` : 'Deleted LUT');
          }}
          onOpenAiModels={(initialTab = 'denoise') => {
            setAiModelsInitialTab(initialTab);
            setShowAiModels(true);
          }}
          onNotify={notify}
          rightSidebarOpen={rightSidebarOpen}
          onToggleRightSidebar={() => setRightSidebarOpen((v) => !v)}
        />
      )}

      {tab === 'border' && (
        <BorderStudioView
          photos={photos}
          activePhoto={activePhoto}
          onSelectPhoto={setSelectedPhotoId}
          onUpdateBorder={handleUpdateBorder}
          onOpenExport={() => setShowExport(true)}
          rightSidebarOpen={rightSidebarOpen}
          onToggleRightSidebar={() => setRightSidebarOpen((v) => !v)}
        />
      )}

      {/* IMPORT PROGRESS MODAL */}
      <ImportProgressModal
        progress={importProgress}
        onCancel={() => {
          importCancelRef.current = true;
          setImportProgress((prev) => ({ ...prev, cancelling: true }));
        }}
      />

      {/* OFFLINE AI MODELS MANAGER MODAL */}
      {showAiModels && (
        <AiModelsModal
          initialTab={aiModelsInitialTab}
          activeDenoiseModelId={selectedAiModelId}
          activeDeblurModelId={selectedDeblurModelId}
          activeSharpenModelId={selectedSharpenModelId}
          activeUpscaleModelId={selectedUpscaleModelId}
          onSelectDenoiseModel={(modelId) => {
            setSelectedAiModelId(modelId);
            if (activePhoto) {
              handleUpdateEdits(activePhoto.id, { ...activePhoto.edits, aiNeuralModelId: modelId });
            }
          }}
          onSelectDeblurModel={(modelId) => {
            setSelectedDeblurModelId(modelId);
            if (activePhoto) {
              handleUpdateEdits(activePhoto.id, { ...activePhoto.edits, aiUnblurModelId: modelId });
            }
          }}
          onSelectSharpenModel={(modelId) => {
            setSelectedSharpenModelId(modelId);
            if (activePhoto) {
              handleUpdateEdits(activePhoto.id, { ...activePhoto.edits, aiSharpenModelId: modelId });
            }
          }}
          onSelectUpscaleModel={(modelId) => {
            setSelectedUpscaleModelId(modelId);
          }}
          onClose={() => setShowAiModels(false)}
          onNotify={notify}
        />
      )}

      {/* OPTIONS & APPEARANCE MODAL */}
      {showOptions && (
        <OptionsModal
          theme={theme}
          editedPhotosDir={editedPhotosDir}
          onPickEditedPhotosDir={async () => {
            await handlePickEditedPhotosDir();
          }}
          onOpenEditedPhotosDir={() => {
            if (editedPhotosDir && window.electronAPI?.isElectron) {
              window.electronAPI.openPath(editedPhotosDir);
            }
          }}
          onChangeTheme={(next) => {
            setTheme(next);
            const meta = getThemeMeta(next);
            notify(`Switched to ${meta.name} (${meta.mode === 'dark' ? 'Dark' : 'Light'})`);
          }}
          onToggleDarkMode={() => {
            const isCurrentlyDark = getThemeMeta(theme).mode === 'dark';
            const next = isCurrentlyDark ? lastLightThemeRef.current : lastDarkThemeRef.current;
            setTheme(next);
            const meta = getThemeMeta(next);
            notify(`Switched to ${meta.name} (${meta.mode === 'dark' ? 'Dark' : 'Light'})`);
          }}
          onOpenAiModels={() => {
            setAiModelsInitialTab('denoise');
            setShowAiModels(true);
          }}
          onClose={() => setShowOptions(false)}
        />
      )}

      {/* FIRST-TIME EDITED PHOTOS DIRECTORY SETUP MODAL */}
      {showExportDirSetup && (
        <ExportDirSetupModal
          initialDir={editedPhotosDir || defaultExportDir}
          onConfirm={async (chosenDir) => {
            if (window.electronAPI?.isElectron) {
              const res = await window.electronAPI.ensureDir(chosenDir);
              if (!res.ok) {
                throw new Error(res.error || 'Could not create directory.');
              }
              setEditedPhotosDir(res.dirPath || chosenDir);
            } else {
              setEditedPhotosDir(chosenDir);
            }
            setEditedPhotosSetupDone(true);
            setShowExportDirSetup(false);
            notify(`Edited Photos Directory ready at "${chosenDir}"`);
          }}
          onSkip={() => {
            setEditedPhotosSetupDone(true);
            setShowExportDirSetup(false);
          }}
        />
      )}

      {/* EXPORT MODAL */}
      {showExport && activePhoto && (
        <ExportModal
          photo={activePhoto}
          albums={albums}
          editedPhotosDir={editedPhotosDir}
          selectedUpscaleModelId={selectedUpscaleModelId}
          onPickEditedPhotosDir={handlePickEditedPhotosDir}
          onCreateAlbum={handleCreateAlbum}
          onAddExportedPhotoToCatalog={handleAddExportedPhotoToCatalog}
          onOpenUpscaleModels={() => {
            setAiModelsInitialTab('upscale');
            setShowAiModels(true);
          }}
          onClose={() => setShowExport(false)}
          onExportSuccess={notify}
        />
      )}

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div className="toast">
          <Sparkles size={14} color="currentColor" />
          <span>{toast}</span>
        </div>
      )}

      {/* STARTUP SPLASH ANIMATION */}
      {showStartupSplash && (
        <StartupSplash version={APP_VERSION} onComplete={() => setShowStartupSplash(false)} />
      )}
    </div>
  );
};

export default App;
