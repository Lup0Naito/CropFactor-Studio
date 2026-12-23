const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const isMac = process.platform === 'darwin';
const {
  getDisplayBuffer,
  extractEmbeddedJpeg,
  extractFullMetadataHeader,
  extractJpegHeaderUpToSos,
  listFolderImagePaths,
} = require('./rawHelper.cjs');
const {
  getAllModelsStatus,
  downloadOfflineModel,
  cancelModelDownload,
  deleteOfflineModel,
  registerCustomOnnxModel,
  runLocalNeuralDenoise,
  runLocalNeuralDeblur,
  runLocalNeuralSharpen,
  runLocalNeuralUpscale,
} = require('./aiDenoiseEngine.cjs');

let mainWindow = null;
let splashWindow = null;
let mainReady = false;
let splashDone = false;
let mainShown = false;
let splashSafetyTimer = null;

function getCatalogFilePath() {
  return path.join(app.getPath('userData'), 'cropfactor-catalog.json');
}

function getCustomLutsFilePath() {
  return path.join(app.getPath('userData'), 'cropfactor-custom-luts.json');
}

function getModelsRootPath() {
  return path.join(app.getPath('userData'), 'models');
}

function getDefaultExportDir() {
  return path.join(app.getPath('pictures'), 'Cropfactor Studio Edited');
}

function sanitizeSegment(name, fallback = 'Export') {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned.slice(0, 120);
}

/**
 * Seamlessly migrates existing catalog & downloaded ONNX models from the previous
 * "optiklab-studio" userData folder on first launch after renaming to Cropfactor Studio.
 */
function migrateLegacyUserDataIfNeeded() {
  try {
    const newDir = app.getPath('userData');
    const legacyDir = path.join(path.dirname(newDir), 'optiklab-studio');
    if (!fs.existsSync(legacyDir) || path.resolve(legacyDir) === path.resolve(newDir)) return;

    if (!fs.existsSync(newDir)) fs.mkdirSync(newDir, { recursive: true });

    const newCatalog = getCatalogFilePath();
    const oldCatalog = path.join(legacyDir, 'optiklab-catalog.json');
    if (!fs.existsSync(newCatalog) && fs.existsSync(oldCatalog)) {
      fs.copyFileSync(oldCatalog, newCatalog);
    }

    const newModels = getModelsRootPath();
    const oldModels = path.join(legacyDir, 'models');
    if (!fs.existsSync(newModels) && fs.existsSync(oldModels)) {
      fs.cpSync(oldModels, newModels, { recursive: true });
    }
  } catch {
    // non-fatal if migration skipped
  }
}

function tryRevealMainWindow(force = false) {
  if (mainShown) return;
  if (!force && (!mainReady || !splashDone)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  mainShown = true;
  if (splashSafetyTimer) {
    clearTimeout(splashSafetyTimer);
    splashSafetyTimer = null;
  }

  mainWindow.maximize();
  mainWindow.show();
  mainWindow.focus();

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
}

function sendMenuAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('menu:action', action);
}

function setupApplicationMenu() {
  if (!isMac) return;

  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-settings'),
        },
        {
          label: 'Offline AI Models…',
          click: () => sendMenuAction('open-ai-models'),
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'Import Photos…',
          accelerator: 'CmdOrCtrl+I',
          click: () => sendMenuAction('import-files'),
        },
        {
          label: 'Import Folder…',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => sendMenuAction('import-folder'),
        },
        { type: 'separator' },
        {
          label: 'Export…',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => sendMenuAction('export'),
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuAction('undo'),
        },
        {
          label: 'Redo',
          accelerator: 'Shift+CmdOrCtrl+Z',
          click: () => sendMenuAction('redo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Catalog',
          accelerator: 'CmdOrCtrl+1',
          click: () => sendMenuAction('tab-catalog'),
        },
        {
          label: 'Develop & AI',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendMenuAction('tab-develop'),
        },
        {
          label: 'EXIF Borders',
          accelerator: 'CmdOrCtrl+3',
          click: () => sendMenuAction('tab-border'),
        },
        { type: 'separator' },
        {
          label: 'Toggle Inspector Sidebar',
          click: () => sendMenuAction('toggle-sidebar'),
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(process.env.VITE_DEV_SERVER_URL
          ? [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]
          : []),
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createSplashWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  splashWindow = new BrowserWindow({
    width: 560,
    height: 360,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    ...(isMac ? { hasShadow: false } : {}),
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'splashPreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  splashWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.show();
    }
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html'), {
    query: { v: app.getVersion() },
  });

  splashWindow.on('closed', () => {
    splashWindow = null;
    splashDone = true;
    tryRevealMainWindow();
  });
}

ipcMain.on('splash:done', () => {
  splashDone = true;
  tryRevealMainWindow();
});

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainReady = false;
  mainShown = false;
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#2B2B2B',
    title: 'Cropfactor Studio — Cropped Sensor AI Enhanced Dark Room',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 14, y: 17 },
        }
      : {
          autoHideMenuBar: true,
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainReady = true;
    tryRevealMainWindow();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    mainReady = false;
    mainShown = false;
  });
}

app.whenReady().then(() => {
  migrateLegacyUserDataIfNeeded();
  if (isMac && app.dock) {
    const macIcon = path.join(__dirname, '..', 'build', 'icon-mac.png');
    const fallbackIcon = path.join(__dirname, '..', 'build', 'icon.png');
    const dockIcon = fs.existsSync(macIcon) ? macIcon : fallbackIcon;
    if (fs.existsSync(dockIcon)) app.dock.setIcon(dockIcon);
  }
  setupApplicationMenu();
  splashDone = false;
  createSplashWindow();
  splashSafetyTimer = setTimeout(() => {
    mainReady = true;
    splashDone = true;
    tryRevealMainWindow(true);
  }, 6000);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      splashDone = true;
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Step 1A: Pick image file paths instantaneously (so UI can show Import Progress modal!)
ipcMain.handle('dialog:pickFiles', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Photographs & Camera RAW Files',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Photos & Camera RAW (OM ORF / Fuji RAF / Sony ARW / Lumix RW2 / Ricoh DNG / JPEG)',
        extensions: ['orf', 'raf', 'rw2', 'dng', 'arw', 'jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff'],
      },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (canceled || !filePaths.length) return [];
  return filePaths;
});

// Step 1B: Pick folder & scan file paths instantaneously
ipcMain.handle('dialog:pickFolder', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Photo Folder to Import into Cropfactor Studio Catalog',
    properties: ['openDirectory'],
  });
  if (canceled || !filePaths.length) return [];
  return listFolderImagePaths(filePaths[0], 2000);
});

// Step 2: Import a single file with fast C++ thumbnail generation & complete EXIF/XMP/IPTC/COM/RAW header
ipcMain.handle('file:importOne', async (_event, filePath) => {
  try {
    const info = getDisplayBuffer(filePath);
    if (!info) return null;

    const exifSlice = extractFullMetadataHeader(info.rawBuf, path.extname(filePath).toLowerCase());
    const previewExifBase64 = info.previewHeaderBuf ? info.previewHeaderBuf.toString('base64') : undefined;

    // For rotated/portrait RAW previews where EXIF Orientation was injected, let Chromium decode the
    // thumbnail so EXIF orientation is automatically applied right-side-up (nativeImage ignores EXIF orientation).
    if (!info.injectedOrientation) {
      const nImg = nativeImage.createFromBuffer(info.displayBuf);

      if (!nImg.isEmpty()) {
        const size = nImg.getSize();
        const scale = Math.min(1, 440 / Math.max(size.width || 1, size.height || 1));
        const resized = nImg.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
          quality: 'good',
        });
        const thumbJpeg = resized.toJPEG(82);
        return {
          filePath,
          filename: info.filename,
          rawFormat: info.rawFormat,
          width: size.width,
          height: size.height,
          fileSizeBytes: info.fileSizeBytes,
          thumbUrl: `data:image/jpeg;base64,${thumbJpeg.toString('base64')}`,
          exifBufferBase64: exifSlice.toString('base64'),
          previewExifBase64,
        };
      }
    }

    // Fallback for WebP/TIFF or EXIF-rotated RAW previews: renderer decodes accurately with EXIF orientation
    return {
      filePath,
      filename: info.filename,
      rawFormat: info.rawFormat,
      width: 0,
      height: 0,
      fileSizeBytes: info.fileSizeBytes,
      dataUrl: `data:${info.mime};base64,${info.displayBuf.toString('base64')}`,
      exifBufferBase64: exifSlice.toString('base64'),
      previewExifBase64,
    };
  } catch {
    return null;
  }
});

// Step 3: On-demand full-resolution image reader for Develop / Border / Export
ipcMain.handle('file:readFullImage', async (_event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const info = getDisplayBuffer(filePath);
    if (!info) return null;
    return `data:${info.mime};base64,${info.displayBuf.toString('base64')}`;
  } catch {
    return null;
  }
});

// Fast complete EXIF/XMP/IPTC/COM/RAW header + file size reader for re-scanning existing catalog photos without touching originals
ipcMain.handle('file:readExifHeader', async (_event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const rawBuf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const headerSlice = extractFullMetadataHeader(rawBuf, ext);
    let previewExifBase64;
    if (ext === '.orf' || ext === '.raf' || ext === '.rw2' || ext === '.dng' || ext === '.arw') {
      const extracted = extractEmbeddedJpeg(rawBuf);
      if (extracted && extracted.jpegBuf) {
        const pHdr = extractJpegHeaderUpToSos(extracted.jpegBuf);
        if (pHdr && pHdr.length > 64) {
          previewExifBase64 = pHdr.toString('base64');
        }
      }
    }
    return {
      exifBufferBase64: headerSlice.toString('base64'),
      previewExifBase64,
      fileSizeBytes: rawBuf.length,
    };
  } catch {
    return null;
  }
});

// Native Save Dialog for Exported / Framed Photos (Strictly non-destructive: protects original source files)
ipcMain.handle('dialog:saveExport', async (_event, options) => {
  const ext = options.format === 'jpeg' ? 'jpg' : options.format;
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Edited Copy (Original File Is Never Modified)',
    defaultPath: options.defaultName,
    filters: [{ name: `${options.format.toUpperCase()} Image`, extensions: [ext] }],
  });

  if (canceled || !filePath) return { saved: false };

  // Hard safeguard: never allow overwriting the original imported camera file
  if (
    options.sourceFilePath &&
    path.resolve(filePath).toLowerCase() === path.resolve(options.sourceFilePath).toLowerCase()
  ) {
    return {
      saved: false,
      error: 'Export blocked to protect your original photo! Please choose a different filename or folder.',
    };
  }

  const base64Data = options.dataUrl.replace(/^data:image\/\w+;base64,/, '');
  fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
  return { saved: true, filePath };
});

// Pick local root directory for edited photo exports (Organized by Album / Sub-Album)
ipcMain.handle('dialog:pickExportDir', async (_event, defaultPath) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Edited Photos Directory',
    defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : app.getPath('pictures'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths.length) return null;
  return filePaths[0];
});

ipcMain.handle('file:ensureDir', async (_event, dirPath) => {
  try {
    if (!dirPath) return { ok: false, error: 'Directory path is empty.' };
    const resolved = path.resolve(dirPath);
    fs.mkdirSync(resolved, { recursive: true });
    return { ok: true, dirPath: resolved };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

// Export edited photo directly into <rootDir>\<Album>\<Sub-Album>\<filename> without overwriting existing or source files
ipcMain.handle('file:saveExportToAlbum', async (_event, options) => {
  try {
    const { rootDir, albumPathSegments, filename, dataUrl, sourceFilePath } = options || {};
    if (!rootDir) return { saved: false, error: 'Edited Photos Directory is not configured.' };

    const resolvedRoot = path.resolve(rootDir);
    const safeSegments = Array.isArray(albumPathSegments)
      ? albumPathSegments.map((seg) => sanitizeSegment(seg, 'Album')).filter(Boolean)
      : [];
    const targetDir = path.resolve(resolvedRoot, ...safeSegments);

    // Ensure targetDir remains inside resolvedRoot
    const rel = path.relative(resolvedRoot, targetDir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return { saved: false, error: 'Invalid album target path.' };
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const baseName = path.basename(String(filename || 'export.jpg'));
    const dotIdx = baseName.lastIndexOf('.');
    const rawStem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
    const rawExt = dotIdx > 0 ? baseName.slice(dotIdx).replace(/[^a-zA-Z0-9.]/g, '') : '.jpg';
    const safeStem = sanitizeSegment(rawStem, 'export');
    const safeExt = rawExt || '.jpg';

    let candidateName = `${safeStem}${safeExt}`;
    let filePath = path.join(targetDir, candidateName);
    let counter = 2;
    while (
      fs.existsSync(filePath) ||
      (sourceFilePath && path.resolve(filePath).toLowerCase() === path.resolve(sourceFilePath).toLowerCase())
    ) {
      candidateName = `${safeStem}_${counter}${safeExt}`;
      filePath = path.join(targetDir, candidateName);
      counter++;
    }

    // Hard safeguard: never overwrite the original source camera file
    if (
      sourceFilePath &&
      path.resolve(filePath).toLowerCase() === path.resolve(sourceFilePath).toLowerCase()
    ) {
      return {
        saved: false,
        error: 'Export blocked to protect your original photo! Please choose a different filename or folder.',
      };
    }

    const base64Data = String(dataUrl || '').replace(/^data:image\/[\w+.-]+;base64,/, '');
    const buf = Buffer.from(base64Data, 'base64');
    fs.writeFileSync(filePath, buf);
    return { saved: true, filePath, filename: candidateName, fileSizeBytes: buf.length };
  } catch (err) {
    return { saved: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('shell:openPath', async (_event, targetPath) => {
  if (!targetPath) return false;
  try {
    await shell.openPath(path.resolve(targetPath));
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('shell:showItemInFolder', async (_event, targetPath) => {
  if (!targetPath) return false;
  try {
    shell.showItemInFolder(path.resolve(targetPath));
    return true;
  } catch {
    return false;
  }
});

// Persistent Local Catalog Database
ipcMain.handle('catalog:load', async () => {
  try {
    const file = getCatalogFilePath();
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
});

ipcMain.handle('catalog:save', async (_event, state) => {
  try {
    const file = getCatalogFilePath();
    // Strip bloated full-res dataUrls for disk-backed photos (loaded on-demand via file:readFullImage!)
    const compacted = {
      ...state,
      photos: (state.photos || []).map((p) =>
        p.filePath && p.thumbUrl ? { ...p, dataUrl: '' } : p
      ),
    };
    fs.writeFileSync(file, JSON.stringify(compacted), 'utf8');
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('app:info', async () => ({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  catalogPath: getCatalogFilePath(),
  modelsPath: getModelsRootPath(),
  defaultExportDir: getDefaultExportDir(),
}));

// ================= OFFLINE AI MODELS & LOCAL ONNX NEURAL DENOISE =================
ipcMain.handle('ai:listModels', async () => {
  return getAllModelsStatus(getModelsRootPath());
});

ipcMain.handle('ai:downloadModel', async (_event, modelId) => {
  try {
    return await downloadOfflineModel(getModelsRootPath(), modelId, (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ai:downloadProgress', progress);
      }
    });
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('ai:cancelDownload', async (_event, modelId) => {
  return cancelModelDownload(modelId);
});

ipcMain.handle('ai:deleteModel', async (_event, modelId) => {
  return deleteOfflineModel(getModelsRootPath(), modelId);
});

ipcMain.handle('ai:importCustomModel', async (_event, category = 'denoise') => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title:
      category === 'upscale'
        ? 'Import Local 2x Super-Resolution ONNX Model (.onnx)'
        : category === 'deblur'
          ? 'Import Local AI Unblur / Deblur ONNX Model (.onnx)'
          : category === 'sharpen'
            ? 'Import Local AI Sharpening ONNX Model (.onnx)'
            : 'Import Local ONNX Denoising Model (.onnx)',
    properties: ['openFile'],
    filters: [{ name: 'ONNX Neural Network Model', extensions: ['onnx'] }],
  });
  if (canceled || !filePaths.length) return null;
  return registerCustomOnnxModel(getModelsRootPath(), filePaths[0], category);
});

ipcMain.handle('ai:runNeuralDenoise', async (_event, payload) => {
  try {
    const rgbaBuffer = Buffer.from(payload.rgbaBase64, 'base64');
    const result = await runLocalNeuralDenoise({
      modelsRoot: getModelsRootPath(),
      modelId: payload.modelId,
      width: payload.width,
      height: payload.height,
      rgbaBuffer,
      onTileProgress: (prog) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:denoiseProgress', prog);
        }
      },
    });
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('ai:runNeuralDeblur', async (_event, payload) => {
  try {
    const rgbaBuffer = Buffer.from(payload.rgbaBase64, 'base64');
    const result = await runLocalNeuralDeblur({
      modelsRoot: getModelsRootPath(),
      modelId: payload.modelId,
      width: payload.width,
      height: payload.height,
      rgbaBuffer,
      onTileProgress: (prog) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:deblurProgress', prog);
        }
      },
    });
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('ai:runNeuralSharpen', async (_event, payload) => {
  try {
    const rgbaBuffer = Buffer.from(payload.rgbaBase64, 'base64');
    const result = await runLocalNeuralSharpen({
      modelsRoot: getModelsRootPath(),
      modelId: payload.modelId,
      width: payload.width,
      height: payload.height,
      rgbaBuffer,
      onTileProgress: (prog) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:sharpenProgress', prog);
        }
      },
    });
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('ai:runNeuralUpscale', async (_event, payload) => {
  try {
    const rgbaBuffer = Buffer.from(payload.rgbaBase64, 'base64');
    const result = await runLocalNeuralUpscale({
      modelsRoot: getModelsRootPath(),
      modelId: payload.modelId,
      width: payload.width,
      height: payload.height,
      rgbaBuffer,
      onTileProgress: (prog) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:upscaleProgress', prog);
        }
      },
    });
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

// ================= IMPORTED .CUBE LUTs =================
ipcMain.handle('dialog:pickCubeLuts', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Import .cube Film LUTs',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '3D / 1D Cube LUTs (.cube)', extensions: ['cube'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (canceled || !filePaths.length) return [];

  const results = [];
  for (const fp of filePaths) {
    try {
      const stat = fs.statSync(fp);
      if (stat.size > 32 * 1024 * 1024) continue;
      results.push({
        filename: path.basename(fp),
        text: fs.readFileSync(fp, 'utf8'),
      });
    } catch {
      // skip unreadable file
    }
  }
  return results;
});

ipcMain.handle('dialog:saveCubeLut', async (_event, options) => {
  try {
    const rawName = String(options?.defaultName || 'Custom-LUT.cube')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    const safeName = /\.cube$/i.test(rawName) ? rawName : `${rawName || 'Custom-LUT'}.cube`;
    const defaultPath = path.join(getDefaultExportDir(), safeName);

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Export .cube LUT',
      defaultPath,
      filters: [
        { name: 'Adobe Cube LUT (.cube)', extensions: ['cube'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (canceled || !filePath) {
      return { saved: false };
    }
    const content = String(options?.content ?? '');
    fs.writeFileSync(filePath, content, 'utf8');
    return { saved: true, filePath };
  } catch (err) {
    return { saved: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('luts:load', async () => {
  try {
    const file = getCustomLutsFilePath();
    if (!fs.existsSync(file)) return [];
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
});

ipcMain.handle('luts:save', async (_event, luts) => {
  try {
    const file = getCustomLutsFilePath();
    fs.writeFileSync(file, JSON.stringify(Array.isArray(luts) ? luts : []), 'utf8');
    return true;
  } catch {
    return false;
  }
});
