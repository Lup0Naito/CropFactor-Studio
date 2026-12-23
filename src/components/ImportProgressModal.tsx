import React from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';

export interface ImportProgressState {
  active: boolean;
  total: number;
  processed: number;
  imported: number;
  skipped: number;
  currentFilename: string;
  lastMatchedGear: string;
  startedAt: number;
  cancelling: boolean;
}

interface ImportProgressModalProps {
  progress: ImportProgressState;
  onCancel: () => void;
}

export const ImportProgressModal: React.FC<ImportProgressModalProps> = ({
  progress,
  onCancel,
}) => {
  if (!progress.active) return null;

  const pct = progress.total > 0 ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0;
  const elapsedSec = Math.max(0.1, (Date.now() - progress.startedAt) / 1000);
  const rate = progress.processed > 0 ? progress.processed / elapsedSec : 0;
  const remainingSec = rate > 0 ? Math.ceil((progress.total - progress.processed) / rate) : 0;

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 460 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
            <ImagePlus size={16} color="var(--accent-gold)" />
            Importing Photographs into Catalog
          </div>
          <span className="chip chip-gold">{pct}%</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
            <span style={{ fontWeight: 600 }}>
              {progress.processed} / {progress.total} files
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              {remainingSec > 0 ? `~${remainingSec}s remaining` : 'Finishing...'}
            </span>
          </div>
        </div>

        <div className="panel-section" style={{ gap: 6 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
            Current File
          </div>
          <div
            style={{
              fontWeight: 600,
              fontSize: 12.5,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={progress.currentFilename}
          >
            {progress.currentFilename || 'Scanning...'}
          </div>
          {progress.lastMatchedGear && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--accent-om)' }}>
              <Camera size={12} /> {progress.lastMatchedGear}
            </div>
          )}
          <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
            <span>Imported: <strong style={{ color: '#6ee7b7' }}>{progress.imported}</strong></span>
            {progress.skipped > 0 && (
              <span>Skipped: <strong style={{ color: '#fca5a5' }}>{progress.skipped}</strong></span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            className="btn btn-sm"
            disabled={progress.cancelling}
            onClick={onCancel}
            style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.4)' }}
          >
            <X size={13} /> {progress.cancelling ? 'Cancelling...' : 'Cancel Import'}
          </button>
        </div>
      </div>
    </div>
  );
};
