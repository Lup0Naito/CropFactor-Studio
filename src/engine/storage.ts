import { AppSettings, CatalogAlbum, CatalogPhoto, CustomLutRecord, UserPreset } from '../types';

export interface PersistedCatalog {
  photos: CatalogPhoto[];
  albums: CatalogAlbum[];
  presets: UserPreset[];
  settings?: AppSettings;
}

const DB_NAME = 'cropfactor_studio_db';
const STORE_NAME = 'catalog_state';
const STATE_KEY = 'main';
const LUTS_KEY = 'custom_luts';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadPersistedCatalog(): Promise<PersistedCatalog | null> {
  try {
    if (window.electronAPI?.isElectron) {
      const res = await window.electronAPI.loadCatalogState();
      if (res && Array.isArray(res.photos)) {
        return {
          photos: res.photos,
          albums: res.albums ?? [],
          presets: res.presets ?? [],
          settings: res.settings,
        };
      }
      return null;
    }

    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(STATE_KEY);
      getReq.onsuccess = () => resolve((getReq.result as PersistedCatalog) ?? null);
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    return null;
  }
}

export async function savePersistedCatalog(state: PersistedCatalog): Promise<void> {
  try {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.saveCatalogState(state);
      return;
    }

    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(state, STATE_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    // ignore quota errors gracefully
  }
}

export async function loadPersistedLuts(): Promise<CustomLutRecord[]> {
  try {
    if (window.electronAPI?.isElectron) {
      const res = await window.electronAPI.loadCustomLuts();
      return Array.isArray(res) ? res : [];
    }

    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(LUTS_KEY);
      getReq.onsuccess = () => resolve(Array.isArray(getReq.result) ? (getReq.result as CustomLutRecord[]) : []);
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    return [];
  }
}

export async function savePersistedLuts(luts: CustomLutRecord[]): Promise<void> {
  try {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.saveCustomLuts(luts);
      return;
    }

    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(luts, LUTS_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    // ignore quota errors gracefully
  }
}
