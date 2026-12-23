import { CatalogPhoto } from '../types';

const MAX_CACHE = 12;
const fullImageCache = new Map<string, string>();

/**
 * Resolves the full-resolution image data URL for any CatalogPhoto.
 * - If the photo already has an embedded `dataUrl` (samples or browser imports), returns it immediately.
 * - If running in Windows Electron with a native `filePath`, loads the full-res file on-demand from disk with LRU caching.
 * - Falls back to `thumbUrl` if the disk file is unavailable.
 */
export async function resolvePhotoFullDataUrl(photo: CatalogPhoto): Promise<string> {
  if (photo.dataUrl) return photo.dataUrl;

  if (photo.filePath) {
    const cached = fullImageCache.get(photo.filePath);
    if (cached) {
      // Refresh LRU position
      fullImageCache.delete(photo.filePath);
      fullImageCache.set(photo.filePath, cached);
      return cached;
    }

    if (window.electronAPI?.isElectron) {
      const loaded = await window.electronAPI.readFullImage(photo.filePath);
      if (loaded) {
        if (fullImageCache.size >= MAX_CACHE) {
          const oldestKey = fullImageCache.keys().next().value;
          if (oldestKey) fullImageCache.delete(oldestKey);
        }
        fullImageCache.set(photo.filePath, loaded);
        return loaded;
      }
    }
  }

  return photo.thumbUrl;
}
