import React from 'react';
import { Check, Cpu, FolderOpen, Keyboard, Moon, Palette, ShieldCheck, Sliders, Sun, X } from 'lucide-react';
import { fileManagerName, modKey, openInFileManagerLabel, redoShortcutLabel } from '../utils/platform';
import { APP_VERSION_LABEL } from '../version';

export type AppTheme =
  | 'dark'
  | 'light'
  | 'kodak-amber'
  | 'fuji-forest'
  | 'om-cobalt'
  | 'warm-paper';

export interface ThemeMeta {
  id: AppTheme;
  name: string;
  mode: 'dark' | 'light';
  description: string;
  swatches: [string, string, string, string];
}

export const APP_THEMES: ThemeMeta[] = [
  {
    id: 'dark',
    name: 'Pepper & Salt',
    mode: 'dark',
    description: 'Neutral achromatic studio darkroom',
    swatches: ['#1C1C1C', '#2B2B2B', '#D4D4D4', '#FFFFFF'],
  },
  {
    id: 'light',
    name: 'Salt & Pepper',
    mode: 'light',
    description: 'Crisp daylight proofing gallery',
    swatches: ['#FFFFFF', '#D4D4D4', '#B3B3B3', '#2B2B2B'],
  },
  {
    id: 'kodak-amber',
    name: 'Kodak Amber',
    mode: 'dark',
    description: 'Warm obsidian & classic film-box gold',
    swatches: ['#141210', '#28241E', '#D4C8B8', '#F0B429'],
  },
  {
    id: 'fuji-forest',
    name: 'Fujifilm Forest',
    mode: 'dark',
    description: 'Deep evergreen darkroom & emerald',
    swatches: ['#0E1412', '#1E2B26', '#C5D6CE', '#2CC88B'],
  },
  {
    id: 'om-cobalt',
    name: 'OM Cobalt',
    mode: 'dark',
    description: 'Midnight slate & M.Zuiko PRO blue',
    swatches: ['#0E131B', '#1E2738', '#C4D0E3', '#5B9BFF'],
  },
  {
    id: 'warm-paper',
    name: 'Baryta Paper',
    mode: 'light',
    description: 'Warm archival cotton paper & bronze',
    swatches: ['#FAF6EE', '#E8DFCE', '#B8A990', '#8F4E27'],
  },
];

export function isValidAppTheme(value: string | null): value is AppTheme {
  return APP_THEMES.some((t) => t.id === value);
}

export function getThemeMeta(theme: AppTheme): ThemeMeta {
  return APP_THEMES.find((t) => t.id === theme) ?? APP_THEMES[0];
}

interface OptionsModalProps {
  theme: AppTheme;
  editedPhotosDir: string;
  onPickEditedPhotosDir: () => Promise<void> | void;
  onOpenEditedPhotosDir: () => void;
  onChangeTheme: (theme: AppTheme) => void;
  onToggleDarkMode: () => void;
  onOpenAiModels: () => void;
  onClose: () => void;
}

export const OptionsModal: React.FC<OptionsModalProps> = ({
  theme,
  editedPhotosDir,
  onPickEditedPhotosDir,
  onOpenEditedPhotosDir,
  onChangeTheme,
  onToggleDarkMode,
  onOpenAiModels,
  onClose,
}) => {
  const currentMeta = getThemeMeta(theme);
  const isDark = currentMeta.mode === 'dark';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 520, maxHeight: '90vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <Sliders size={16} /> Options &amp; Appearance
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* Appearance & Color Themes */}
        <div className="panel-section">
          <div className="panel-section-title">
            <Palette size={12} /> Appearance &amp; Color Themes
          </div>

          <div
            className="toggle-row"
            style={{ paddingTop: 2, paddingBottom: 4, borderBottom: '1px solid var(--border)' }}
            onClick={onToggleDarkMode}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isDark ? <Moon size={15} /> : <Sun size={15} />}
              <div>
                <div style={{ fontWeight: 600 }}>Dark Mode</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Active: {currentMeta.name} ({isDark ? 'Dark' : 'Light'})
                </div>
              </div>
            </div>
            <div className={`switch ${isDark ? 'on' : ''}`} />
          </div>

          <div className="theme-grid">
            {APP_THEMES.map((item) => {
              const active = item.id === theme;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`theme-card ${active ? 'active' : ''}`}
                  onClick={() => onChangeTheme(item.id)}
                  title={`${item.name} (${item.mode}) — ${item.swatches.join(' · ')}`}
                >
                  <div className="theme-card-swatches">
                    {item.swatches.map((hex, i) => (
                      <div key={i} style={{ background: hex }} />
                    ))}
                  </div>
                  <div className="theme-card-top">
                    <span className="theme-card-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {active && <Check size={12} />}
                      {item.name}
                    </span>
                    <span className="theme-mode-pill">{item.mode}</span>
                  </div>
                  <div className="theme-card-desc">{item.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Edited Photos Export Directory */}
        <div className="panel-section">
          <div className="panel-section-title">
            <FolderOpen size={12} /> Edited Photos Directory
          </div>
          {typeof window !== 'undefined' && window.electronAPI?.isElectron ? (
            <>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                Exporting to a Catalog Album or Sub-Album saves a finished copy inside matching subfolders of this directory.
              </div>
              <div
                style={{
                  padding: '7px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border)',
                  fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
                  fontSize: 11,
                  color: editedPhotosDir ? 'var(--text-primary)' : 'var(--text-muted)',
                  wordBreak: 'break-all',
                }}
              >
                {editedPhotosDir || 'Not configured yet'}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-sm" style={{ flex: 1 }} onClick={onPickEditedPhotosDir}>
                  <FolderOpen size={12} /> Change Folder...
                </button>
                <button
                  className="btn btn-sm"
                  disabled={!editedPhotosDir}
                  onClick={onOpenEditedPhotosDir}
                  title={`Open Edited Photos Directory in ${fileManagerName()}`}
                >
                  {openInFileManagerLabel()}
                </button>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
              Local folder organization for album exports is available in the desktop app (macOS / Windows).
            </div>
          )}
        </div>

        {/* Local AI Models Quick Access */}
        <div className="panel-section">
          <div className="panel-section-title">
            <Cpu size={12} /> Local Offline AI Processing
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            Manage downloadable offline ONNX models for Neural AI Denoise (SCUNet / NAFNet), AI Unblur &amp; Focus Recovery (1× GaterV3 / 1× ReFocus / NAFNet), and 2× Super-Resolution (NomosUni / SPAN / SwinIR / Real-ESRGAN).
          </div>
          <button
            className="btn btn-sm"
            onClick={() => {
              onClose();
              onOpenAiModels();
            }}
          >
            <Cpu size={12} /> Open Offline AI Models Manager
          </button>
        </div>

        {/* Keyboard Shortcuts */}
        <div className="panel-section">
          <div className="panel-section-title">
            <Keyboard size={12} /> Keyboard Shortcuts
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto',
              gap: '5px 12px',
              fontSize: 11.5,
              color: 'var(--text-secondary)',
            }}
          >
            <span>Hold to compare Before / After</span>
            <span className="chip">B</span>
            <span>Zoom In / Out (25% – 600%)</span>
            <span className="chip">Mouse Wheel</span>
            <span>Reset Zoom &amp; Pan to Fit</span>
            <span className="chip">Double-Click / {modKey()}0</span>
            <span>Undo / Redo Edit</span>
            <span className="chip">{modKey()}Z / {redoShortcutLabel()}</span>
            <span>Star Rating / Pick / Reject</span>
            <span className="chip">1–5 / P / X</span>
            <span>Collapse / Expand Right Sidebar</span>
            <span className="chip">]</span>
          </div>
        </div>

        {/* Privacy Notice */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, color: 'var(--text-muted)' }}>
          <ShieldCheck size={14} />
          <span>100% local &amp; non-destructive — original camera files are never modified.</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)', fontFamily: "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Consolas', monospace" }}>
            <span>Cropfactor Studio · {APP_VERSION_LABEL}</span>
            <span className="chip" style={{ fontSize: 9.5, padding: '1px 6px', textTransform: 'uppercase' }}>
              Beta
            </span>
          </div>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
