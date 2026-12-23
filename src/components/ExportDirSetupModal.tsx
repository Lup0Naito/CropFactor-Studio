import React, { useEffect, useState } from 'react';
import { FolderCheck, FolderOpen, ShieldCheck, X } from 'lucide-react';

interface ExportDirSetupModalProps {
  initialDir: string;
  onConfirm: (dirPath: string) => Promise<void>;
  onSkip: () => void;
}

export const ExportDirSetupModal: React.FC<ExportDirSetupModalProps> = ({
  initialDir,
  onConfirm,
  onSkip,
}) => {
  const [dirPath, setDirPath] = useState(initialDir);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialDir && !dirPath) {
      setDirPath(initialDir);
    }
  }, [initialDir, dirPath]);

  const handleChooseDifferent = async () => {
    if (!window.electronAPI?.isElectron) return;
    const picked = await window.electronAPI.pickExportDir(dirPath || initialDir);
    if (picked) {
      setDirPath(picked);
      setError(null);
    }
  };

  const handleCreateAndUse = async () => {
    const trimmed = dirPath.trim();
    if (!trimmed) {
      setError('Please choose a local folder for your edited photos.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create directory.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 490 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <FolderCheck size={17} color="var(--accent)" /> Set Up Edited Photos Folder
          </div>
          <button className="btn btn-ghost btn-icon" onClick={onSkip} disabled={busy} title="Skip for now">
            <X size={16} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Choose where Cropfactor Studio should save your finished edited photos when exporting to an{' '}
          <strong style={{ color: 'var(--text-primary)' }}>Album</strong> or{' '}
          <strong style={{ color: 'var(--text-primary)' }}>Sub-Album</strong> (so they stay neatly organized on your computer for Instagram or sharing later).
        </div>

        <div className="panel-section" style={{ gap: 8 }}>
          <div className="panel-section-title">Local Edited Photos Directory</div>
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-input)',
              border: '1px solid var(--border)',
              fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
              fontSize: 11.5,
              color: 'var(--text-primary)',
              wordBreak: 'break-all',
            }}
          >
            {dirPath || 'No folder selected yet'}
          </div>
          <button
            className="btn btn-sm"
            onClick={handleChooseDifferent}
            disabled={busy}
          >
            <FolderOpen size={13} /> Choose Different Folder...
          </button>
        </div>

        {error && (
          <div style={{ fontSize: 11.5, color: 'var(--accent-danger)', fontWeight: 600 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
          <ShieldCheck size={14} style={{ flexShrink: 0 }} />
          <span>
            Your original RAW/JPEG files are never touched. Album exports create matching subfolders inside this directory, and you can change it anytime in Settings.
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={onSkip} disabled={busy}>
            Skip for Now
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleCreateAndUse} disabled={busy || !dirPath.trim()}>
            <FolderCheck size={13} /> {busy ? 'Creating...' : 'Create & Use This Folder'}
          </button>
        </div>
      </div>
    </div>
  );
};
