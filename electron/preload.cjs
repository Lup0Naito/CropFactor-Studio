const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  arch: process.arch,
  pickImageFiles: () => ipcRenderer.invoke('dialog:pickFiles'),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  importSingleFile: (filePath) => ipcRenderer.invoke('file:importOne', filePath),
  readFullImage: (filePath) => ipcRenderer.invoke('file:readFullImage', filePath),
  readExifHeader: (filePath) => ipcRenderer.invoke('file:readExifHeader', filePath),
  saveExportedImage: (options) => ipcRenderer.invoke('dialog:saveExport', options),
  pickExportDir: (defaultPath) => ipcRenderer.invoke('dialog:pickExportDir', defaultPath),
  ensureDir: (dirPath) => ipcRenderer.invoke('file:ensureDir', dirPath),
  saveExportToAlbum: (options) => ipcRenderer.invoke('file:saveExportToAlbum', options),
  openPath: (targetPath) => ipcRenderer.invoke('shell:openPath', targetPath),
  showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showItemInFolder', targetPath),
  loadCatalogState: () => ipcRenderer.invoke('catalog:load'),
  saveCatalogState: (state) => ipcRenderer.invoke('catalog:save', state),
  pickCubeLutFiles: () => ipcRenderer.invoke('dialog:pickCubeLuts'),
  saveCubeLutFile: (options) => ipcRenderer.invoke('dialog:saveCubeLut', options),
  loadCustomLuts: () => ipcRenderer.invoke('luts:load'),
  saveCustomLuts: (luts) => ipcRenderer.invoke('luts:save', luts),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  // Offline AI Model Manager & Local ONNX Neural Denoise + Unblur + 2x Upscale
  listAiModels: () => ipcRenderer.invoke('ai:listModels'),
  downloadAiModel: (modelId) => ipcRenderer.invoke('ai:downloadModel', modelId),
  cancelAiDownload: (modelId) => ipcRenderer.invoke('ai:cancelDownload', modelId),
  deleteAiModel: (modelId) => ipcRenderer.invoke('ai:deleteModel', modelId),
  importCustomAiModel: (category) => ipcRenderer.invoke('ai:importCustomModel', category),
  runLocalNeuralDenoise: (payload) => ipcRenderer.invoke('ai:runNeuralDenoise', payload),
  runLocalNeuralDeblur: (payload) => ipcRenderer.invoke('ai:runNeuralDeblur', payload),
  runLocalNeuralSharpen: (payload) => ipcRenderer.invoke('ai:runNeuralSharpen', payload),
  runLocalNeuralUpscale: (payload) => ipcRenderer.invoke('ai:runNeuralUpscale', payload),
  onAiDownloadProgress: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('ai:downloadProgress', handler);
    return () => ipcRenderer.removeListener('ai:downloadProgress', handler);
  },
  onAiDenoiseProgress: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('ai:denoiseProgress', handler);
    return () => ipcRenderer.removeListener('ai:denoiseProgress', handler);
  },
  onAiDeblurProgress: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('ai:deblurProgress', handler);
    return () => ipcRenderer.removeListener('ai:deblurProgress', handler);
  },
  onAiSharpenProgress: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('ai:sharpenProgress', handler);
    return () => ipcRenderer.removeListener('ai:sharpenProgress', handler);
  },
  onAiUpscaleProgress: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('ai:upscaleProgress', handler);
    return () => ipcRenderer.removeListener('ai:upscaleProgress', handler);
  },
  onMenuAction: (cb) => {
    const handler = (_e, action) => cb(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
});
