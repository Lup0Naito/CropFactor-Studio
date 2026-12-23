export function getPlatform(): string {
  if (typeof window !== 'undefined' && window.electronAPI?.platform) {
    return window.electronAPI.platform;
  }
  if (typeof navigator !== 'undefined') {
    const p = (navigator.platform || '').toLowerCase();
    const ua = (navigator.userAgent || '').toLowerCase();
    if (p.includes('mac') || ua.includes('macintosh') || ua.includes('mac os')) {
      return 'darwin';
    }
    if (p.includes('win') || ua.includes('windows')) {
      return 'win32';
    }
  }
  return 'other';
}

export function isMacPlatform(): boolean {
  return getPlatform() === 'darwin';
}

export function isElectronDesktop(): boolean {
  return Boolean(typeof window !== 'undefined' && window.electronAPI?.isElectron);
}

export function pathSep(): string {
  return isMacPlatform() ? '/' : '\\';
}

export function modKey(): string {
  return isMacPlatform() ? '⌘' : 'Ctrl+';
}

export function redoShortcutLabel(): string {
  return isMacPlatform() ? '⇧⌘Z' : 'Ctrl+Y';
}

export function fileManagerName(): string {
  return isMacPlatform() ? 'Finder' : 'Windows Explorer';
}

export function revealInFileManagerLabel(): string {
  return isMacPlatform() ? 'Reveal in Finder' : 'Show in Folder';
}

export function openInFileManagerLabel(): string {
  return isMacPlatform() ? 'Open in Finder' : 'Open in Explorer';
}

export function aiAcceleratorLabel(): string {
  return isMacPlatform() ? 'Apple CoreML (ANE/GPU) / CPU' : 'Windows DirectML GPU / CPU';
}

export function joinDisplayPath(rootDir: string, segments: string[], filename: string): string {
  const sep = pathSep();
  const cleanRoot = String(rootDir || '').replace(/[\\/]+$/, '');
  const parts = [cleanRoot, ...segments.map((s) => String(s || '').replace(/^[\\/]+|[\\/]+$/g, '')), String(filename || '').replace(/^[\\/]+/, '')].filter(Boolean);
  return parts.join(sep);
}
