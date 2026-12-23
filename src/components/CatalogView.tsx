import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ClipboardPaste,
  Film,
  Flag,
  FolderOpen,
  FolderPlus,
  Frame,
  ImagePlus,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { getCameraBodyById } from '../data/cameras';
import { getLensById } from '../data/lenses';
import { fileManagerName, revealInFileManagerLabel } from '../utils/platform';
import {
  formatAperture,
  formatDateShort,
  formatFileSize,
  formatMegapixels,
  formatShutterSpeed,
} from '../engine/exifParser';
import { CatalogAlbum, CatalogPhoto, ColorLabel, FlagStatus } from '../types';

interface CatalogViewProps {
  photos: CatalogPhoto[];
  albums: CatalogAlbum[];
  selectedPhotoId: string | null;
  copiedEditsAvailable: boolean;
  onSelectPhoto: (id: string) => void;
  onOpenDevelop: (id: string) => void;
  onOpenBorder: (id: string) => void;
  onUpdatePhoto: (id: string, patch: Partial<CatalogPhoto>) => void;
  onDeletePhoto: (id: string) => void;
  onCreateAlbum: (name: string, parentId?: string) => void;
  onRenameAlbum: (albumId: string, newName: string) => void;
  onDeleteAlbum: (albumId: string) => void;
  onTogglePhotoAlbum: (photoId: string, albumId: string) => void;
  onAddPhotosToAlbum: (photoIds: string[], albumId: string, sourceLabel?: string) => void;
  onCopyEdits: (photoId: string) => void;
  onPasteEdits: (photoId: string) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onRescanExif: () => void;
  onDropFiles: (files: FileList) => void;
  rightSidebarOpen: boolean;
  onToggleRightSidebar: () => void;
}

const COLOR_MAP: Record<ColorLabel, string> = {
  none: 'transparent',
  red: '#ef4444',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#38bdf8',
  purple: '#a855f7',
};

export const CatalogView: React.FC<CatalogViewProps> = ({
  photos,
  albums,
  selectedPhotoId,
  copiedEditsAvailable,
  onSelectPhoto,
  onOpenDevelop,
  onOpenBorder,
  onUpdatePhoto,
  onDeletePhoto,
  onCreateAlbum,
  onRenameAlbum,
  onDeleteAlbum,
  onTogglePhotoAlbum,
  onAddPhotosToAlbum,
  onCopyEdits,
  onPasteEdits,
  onImportFiles,
  onImportFolder,
  onRescanExif,
  onDropFiles,
  rightSidebarOpen,
  onToggleRightSidebar,
}) => {
  const [collectionFilter, setCollectionFilter] = useState<string>('all');
  const [systemFilter, setSystemFilter] = useState<'all' | 'OM-System' | 'Lumix' | 'Fujifilm-X' | 'Fujifilm-GFX' | 'Ricoh' | 'Sony'>('all');
  const [bodyFilter, setBodyFilter] = useState<string>('all');
  const [lensFilter, setLensFilter] = useState<string>('all');
  const [minRating, setMinRating] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'rating' | 'iso'>('date');
  const [newAlbumName, setNewAlbumName] = useState('');
  const [newAlbumParentId, setNewAlbumParentId] = useState<string>('');
  const [showAlbumInput, setShowAlbumInput] = useState(false);
  const [subAlbumTargetId, setSubAlbumTargetId] = useState<string | null>(null);
  const [subAlbumDraft, setSubAlbumDraft] = useState('');
  const [collapsedAlbumIds, setCollapsedAlbumIds] = useState<Record<string, boolean>>({});
  const [managingAlbums, setManagingAlbums] = useState(false);
  const [renamingAlbumId, setRenamingAlbumId] = useState<string | null>(null);
  const [renameAlbumDraft, setRenameAlbumDraft] = useState('');
  const [pendingDeleteAlbum, setPendingDeleteAlbum] = useState<CatalogAlbum | null>(null);
  const [newTagInput, setNewTagInput] = useState('');
  const [showRawTags, setShowRawTags] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [activeDrag, setActiveDrag] = useState<{ photoIds: string[]; label: string; sourceKey: string } | null>(null);
  const [dragOverAlbumId, setDragOverAlbumId] = useState<string | null>(null);

  const getPhotoIdsForSystem = (sys: 'all' | 'OM-System' | 'Lumix' | 'Fujifilm-X' | 'Fujifilm-GFX' | 'Ricoh' | 'Sony'): string[] => {
    if (sys === 'all') return photos.map((p) => p.id);
    return photos
      .filter((p) => {
        const b = getCameraBodyById(p.edits.overrideBodyId ?? p.exif.matchedBodyId);
        if (sys === 'OM-System') return b?.system === 'OM-System';
        if (sys === 'Lumix') return b?.system === 'Lumix';
        if (sys === 'Fujifilm-X') return b?.system === 'Fujifilm' && b.mount !== 'GFX';
        if (sys === 'Fujifilm-GFX') return b?.mount === 'GFX';
        if (sys === 'Ricoh') return b?.system === 'Ricoh';
        if (sys === 'Sony') return b?.system === 'Sony';
        return false;
      })
      .map((p) => p.id);
  };

  const startInternalDrag = (
    e: React.DragEvent,
    photoIds: string[],
    label: string,
    sourceKey: string
  ) => {
    if (!photoIds.length) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'copy';
    try {
      e.dataTransfer.setData(
        'application/x-cropfactor-photos',
        JSON.stringify({ photoIds, label })
      );
      e.dataTransfer.setData('text/plain', label);
    } catch {
      // fallback to React state
    }
    setActiveDrag({ photoIds, label, sourceKey });
  };

  const clearInternalDrag = () => {
    setActiveDrag(null);
    setDragOverAlbumId(null);
  };

  const handleDropOnAlbum = (e: React.DragEvent, albumId: string) => {
    e.preventDefault();
    e.stopPropagation();
    let payload: { photoIds: string[]; label?: string } | null = activeDrag;
    if (!payload) {
      try {
        const raw = e.dataTransfer.getData('application/x-cropfactor-photos');
        if (raw) payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    if (payload?.photoIds?.length) {
      onAddPhotosToAlbum(payload.photoIds, albumId, payload.label);
    }
    clearInternalDrag();
  };

  const selectedPhoto = photos.find((p) => p.id === selectedPhotoId) ?? null;

  const uniqueBodies = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of photos) {
      const b = getCameraBodyById(p.edits.overrideBodyId ?? p.exif.matchedBodyId);
      if (b) map.set(b.id, `${b.brand} ${b.model}`);
      else if (p.exif.model) map.set(p.exif.model, p.exif.model);
    }
    return Array.from(map.entries());
  }, [photos]);

  const uniqueLenses = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of photos) {
      const l = getLensById(p.edits.overrideLensId ?? p.exif.matchedLensId);
      if (l) map.set(l.id, l.name);
      else if (p.exif.lensModel) map.set(p.exif.lensModel, p.exif.lensModel);
    }
    return Array.from(map.entries());
  }, [photos]);

  const getAlbumDescendantIds = (rootId: string): string[] => {
    const visited = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const a of albums) {
        if (a.parentId === cur && !visited.has(a.id)) {
          visited.add(a.id);
          queue.push(a.id);
        }
      }
    }
    return Array.from(visited);
  };

  const getAlbumFullPath = (albumId: string): string => {
    const byId = new Map(albums.map((a) => [a.id, a]));
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur = byId.get(albumId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return parts.join(' / ');
  };

  const filteredPhotos = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeAlbumScope = collectionFilter.startsWith('album:')
      ? new Set(getAlbumDescendantIds(collectionFilter.slice(6)))
      : null;

    return photos
      .filter((p) => {
        if (collectionFilter === 'favorites' && p.rating < 4) return false;
        if (collectionFilter === 'picked' && p.flag !== 'pick') return false;
        if (collectionFilter === 'rejected' && p.flag !== 'reject') return false;
        if (activeAlbumScope && !p.albums.some((id) => activeAlbumScope.has(id))) return false;

        const body = getCameraBodyById(p.edits.overrideBodyId ?? p.exif.matchedBodyId);
        const lens = getLensById(p.edits.overrideLensId ?? p.exif.matchedLensId);

        if (systemFilter === 'OM-System' && body?.system !== 'OM-System') return false;
        if (systemFilter === 'Lumix' && body?.system !== 'Lumix') return false;
        if (systemFilter === 'Fujifilm-X' && !(body?.system === 'Fujifilm' && body.mount !== 'GFX')) return false;
        if (systemFilter === 'Fujifilm-GFX' && body?.mount !== 'GFX') return false;
        if (systemFilter === 'Ricoh' && body?.system !== 'Ricoh') return false;
        if (systemFilter === 'Sony' && body?.system !== 'Sony') return false;

        if (bodyFilter !== 'all' && body?.id !== bodyFilter && p.exif.model !== bodyFilter) return false;
        if (lensFilter !== 'all' && lens?.id !== lensFilter && p.exif.lensModel !== lensFilter) return false;
        if (p.rating < minRating) return false;

        if (q) {
          const hay = [
            p.filename,
            body?.model,
            body?.brand,
            lens?.name,
            lens?.brand,
            p.exif.model,
            p.exif.lensModel,
            p.exif.filmSimulation,
            ...p.tags,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.filename.localeCompare(b.filename);
        if (sortBy === 'rating') return b.rating - a.rating;
        if (sortBy === 'iso') return (b.exif.iso ?? 0) - (a.exif.iso ?? 0);
        return (b.exif.dateTimeOriginal ?? b.importedAt).localeCompare(a.exif.dateTimeOriginal ?? a.importedAt);
      });
  }, [photos, albums, collectionFilter, systemFilter, bodyFilter, lensFilter, minRating, search, sortBy]);

  const counts = useMemo(() => {
    let om = 0;
    let lumix = 0;
    let fujiX = 0;
    let fujiGfx = 0;
    let ricoh = 0;
    let sony = 0;
    let fav = 0;
    let pick = 0;
    let rej = 0;
    for (const p of photos) {
      const b = getCameraBodyById(p.edits.overrideBodyId ?? p.exif.matchedBodyId);
      if (b?.system === 'OM-System') om++;
      if (b?.system === 'Lumix') lumix++;
      if (b?.system === 'Fujifilm' && b.mount !== 'GFX') fujiX++;
      if (b?.mount === 'GFX') fujiGfx++;
      if (b?.system === 'Ricoh') ricoh++;
      if (b?.system === 'Sony') sony++;
      if (p.rating >= 4) fav++;
      if (p.flag === 'pick') pick++;
      if (p.flag === 'reject') rej++;
    }
    return { om, lumix, fujiX, fujiGfx, ricoh, sony, fav, pick, rej };
  }, [photos]);

  useEffect(() => {
    if (
      (systemFilter === 'OM-System' && counts.om === 0) ||
      (systemFilter === 'Lumix' && counts.lumix === 0) ||
      (systemFilter === 'Fujifilm-X' && counts.fujiX === 0) ||
      (systemFilter === 'Fujifilm-GFX' && counts.fujiGfx === 0) ||
      (systemFilter === 'Ricoh' && counts.ricoh === 0) ||
      (systemFilter === 'Sony' && counts.sony === 0)
    ) {
      setSystemFilter('all');
    }
  }, [systemFilter, counts.om, counts.lumix, counts.fujiX, counts.fujiGfx, counts.ricoh, counts.sony]);

  useEffect(() => {
    if (albums.length === 0 && managingAlbums) {
      setManagingAlbums(false);
      setRenamingAlbumId(null);
    }
  }, [albums.length, managingAlbums]);

  const handleStartRenameAlbum = (alb: CatalogAlbum) => {
    setRenamingAlbumId(alb.id);
    setRenameAlbumDraft(alb.name);
  };

  const handleCommitRenameAlbum = () => {
    if (!renamingAlbumId) return;
    const trimmed = renameAlbumDraft.trim();
    if (trimmed) {
      onRenameAlbum(renamingAlbumId, trimmed);
    }
    setRenamingAlbumId(null);
    setRenameAlbumDraft('');
  };

  const handleCancelRenameAlbum = () => {
    setRenamingAlbumId(null);
    setRenameAlbumDraft('');
  };

  useEffect(() => {
    if (!pendingDeleteAlbum) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingDeleteAlbum(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDeleteAlbum]);

  const handleConfirmDeleteAlbum = () => {
    if (!pendingDeleteAlbum) return;
    const targetId = pendingDeleteAlbum.id;
    const deletedIds = new Set(getAlbumDescendantIds(targetId));
    if (collectionFilter.startsWith('album:') && deletedIds.has(collectionFilter.slice(6))) {
      setCollectionFilter('all');
    }
    onDeleteAlbum(targetId);
    setPendingDeleteAlbum(null);
  };

  const handleAddAlbum = () => {
    const trimmed = newAlbumName.trim();
    if (!trimmed) return;
    const parentId = newAlbumParentId || undefined;
    onCreateAlbum(trimmed, parentId);
    if (parentId) {
      setCollapsedAlbumIds((prev) => ({ ...prev, [parentId]: false }));
    }
    setNewAlbumName('');
    setNewAlbumParentId('');
    setShowAlbumInput(false);
  };

  const handleAddSubAlbum = () => {
    if (!subAlbumTargetId) return;
    const trimmed = subAlbumDraft.trim();
    if (!trimmed) return;
    onCreateAlbum(trimmed, subAlbumTargetId);
    setCollapsedAlbumIds((prev) => ({ ...prev, [subAlbumTargetId]: false }));
    setSubAlbumDraft('');
    setSubAlbumTargetId(null);
  };

  const handleAddTag = () => {
    if (!selectedPhoto) return;
    const t = newTagInput.trim().toLowerCase();
    if (!t || selectedPhoto.tags.includes(t)) return;
    onUpdatePhoto(selectedPhoto.id, { tags: [...selectedPhoto.tags, t] });
    setNewTagInput('');
  };

  return (
    <div className="workspace">
      {/* LEFT CATALOG SIDEBAR */}
      <aside className="sidebar-left">
        <div className="side-group">
          <div className="side-group-title">Library</div>
          <button
            className={`side-item ${collectionFilter === 'all' && systemFilter === 'all' ? 'active' : ''}`}
            onClick={() => {
              setCollectionFilter('all');
              setSystemFilter('all');
            }}
          >
            <span>All Photographs</span>
            <span className="chip">{photos.length}</span>
          </button>
          <button
            className={`side-item ${collectionFilter === 'favorites' ? 'active' : ''}`}
            onClick={() => setCollectionFilter('favorites')}
          >
            <span>Favorites (4★+)</span>
            <span className="chip">{counts.fav}</span>
          </button>
          <button
            className={`side-item ${collectionFilter === 'picked' ? 'active' : ''}`}
            onClick={() => setCollectionFilter('picked')}
          >
            <span>Picked</span>
            <span className="chip">{counts.pick}</span>
          </button>
          <button
            className={`side-item ${collectionFilter === 'rejected' ? 'active' : ''}`}
            onClick={() => setCollectionFilter('rejected')}
          >
            <span>Rejected</span>
            <span className="chip">{counts.rej}</span>
          </button>
        </div>

        <div className="side-group">
          <div className="side-group-title">Camera Systems</div>
          <button
            className={`side-item ${systemFilter === 'all' && collectionFilter === 'all' ? 'active' : ''} ${
              activeDrag?.sourceKey === 'sys:all' ? 'dragging' : ''
            }`}
            draggable={photos.length > 0}
            onDragStart={(e) => startInternalDrag(e, getPhotoIdsForSystem('all'), 'All Systems', 'sys:all')}
            onDragEnd={clearInternalDrag}
            onClick={() => {
              setSystemFilter('all');
              setCollectionFilter('all');
            }}
            title="Click to filter, or drag onto an Album to add all photos"
          >
            <span>All Systems</span>
            <span className="chip">{photos.length}</span>
          </button>
          {counts.om > 0 && (
            <button
              className={`side-item ${systemFilter === 'OM-System' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:OM-System' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('OM-System'), 'OM-System (MFT)', 'sys:OM-System')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('OM-System');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all OM-System photos"
            >
              <span>OM-System (MFT)</span>
              <span className="chip chip-om">{counts.om}</span>
            </button>
          )}
          {counts.lumix > 0 && (
            <button
              className={`side-item ${systemFilter === 'Lumix' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:Lumix' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('Lumix'), 'Lumix (MFT)', 'sys:Lumix')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('Lumix');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all Lumix photos"
            >
              <span>Lumix (MFT)</span>
              <span className="chip chip-om">{counts.lumix}</span>
            </button>
          )}
          {counts.fujiX > 0 && (
            <button
              className={`side-item ${systemFilter === 'Fujifilm-X' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:Fujifilm-X' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('Fujifilm-X'), 'Fujifilm X-Series', 'sys:Fujifilm-X')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('Fujifilm-X');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all Fujifilm X-Series photos"
            >
              <span>Fujifilm X-Series</span>
              <span className="chip chip-fuji">{counts.fujiX}</span>
            </button>
          )}
          {counts.fujiGfx > 0 && (
            <button
              className={`side-item ${systemFilter === 'Fujifilm-GFX' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:Fujifilm-GFX' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('Fujifilm-GFX'), 'Fujifilm GFX (MF)', 'sys:Fujifilm-GFX')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('Fujifilm-GFX');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all Fujifilm GFX photos"
            >
              <span>Fujifilm GFX (MF)</span>
              <span className="chip chip-gold">{counts.fujiGfx}</span>
            </button>
          )}
          {counts.ricoh > 0 && (
            <button
              className={`side-item ${systemFilter === 'Ricoh' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:Ricoh' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('Ricoh'), 'Ricoh GR', 'sys:Ricoh')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('Ricoh');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all Ricoh GR photos"
            >
              <span>Ricoh GR</span>
              <span className="chip chip-om">{counts.ricoh}</span>
            </button>
          )}
          {counts.sony > 0 && (
            <button
              className={`side-item ${systemFilter === 'Sony' ? 'active' : ''} ${
                activeDrag?.sourceKey === 'sys:Sony' ? 'dragging' : ''
              }`}
              draggable
              onDragStart={(e) =>
                startInternalDrag(e, getPhotoIdsForSystem('Sony'), 'Sony (Full-Frame)', 'sys:Sony')
              }
              onDragEnd={clearInternalDrag}
              onClick={() => {
                setSystemFilter('Sony');
                setCollectionFilter('all');
              }}
              title="Click to filter, or drag onto an Album to add all Sony Full-Frame photos"
            >
              <span>Sony (Full-Frame)</span>
              <span className="chip chip-gold">{counts.sony}</span>
            </button>
          )}
        </div>

        <div className="side-group">
          <div className="side-group-title">
            <span>Albums</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {albums.length > 0 && (
                <button
                  className={`btn btn-sm ${managingAlbums ? 'btn-active' : 'btn-ghost'}`}
                  style={{ padding: '1px 6px', fontSize: 10 }}
                  onClick={() => {
                    setManagingAlbums((v) => {
                      if (v) {
                        setRenamingAlbumId(null);
                        setRenameAlbumDraft('');
                        setSubAlbumTargetId(null);
                        setSubAlbumDraft('');
                      }
                      return !v;
                    });
                  }}
                  title={managingAlbums ? 'Finish managing albums' : 'Rename, add sub-albums, or remove albums'}
                >
                  {managingAlbums ? 'Done' : 'Manage'}
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm"
                style={{ padding: '2px 4px' }}
                onClick={() => setShowAlbumInput((v) => !v)}
                title="New Album or Sub-Album"
              >
                <FolderPlus size={13} />
              </button>
            </div>
          </div>
          {activeDrag && (
            <div className="album-drop-hint">
              Drop onto an album ({activeDrag.photoIds.length}{' '}
              {activeDrag.photoIds.length === 1 ? 'photo' : 'photos'})
            </div>
          )}
          {showAlbumInput && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 6px' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  className="input"
                  placeholder={newAlbumParentId ? 'Sub-album name...' : 'Album name...'}
                  value={newAlbumName}
                  autoFocus
                  onChange={(e) => setNewAlbumName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddAlbum();
                    else if (e.key === 'Escape') setShowAlbumInput(false);
                  }}
                />
                <button className="btn btn-primary btn-sm" onClick={handleAddAlbum}>
                  Add
                </button>
              </div>
              {albums.length > 0 && (
                <select
                  className="select"
                  style={{ fontSize: 11, padding: '4px 6px' }}
                  value={newAlbumParentId}
                  onChange={(e) => setNewAlbumParentId(e.target.value)}
                  title="Choose whether to create a top-level album or a sub-album inside an existing album"
                >
                  <option value="">Location: Top-level Album</option>
                  {albums.map((a) => (
                    <option key={a.id} value={a.id}>
                      Sub-album inside: {getAlbumFullPath(a.id)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {(() => {
            const albumIdSet = new Set(albums.map((a) => a.id));
            const renderAlbumNodes = (parentId: string | undefined, depth: number): React.ReactNode => {
              const list = albums.filter((a) =>
                parentId ? a.parentId === parentId : !a.parentId || !albumIdSet.has(a.parentId)
              );
              return list.map((alb) => {
                const descendantIds = getAlbumDescendantIds(alb.id);
                const descendantSet = new Set(descendantIds);
                const count = photos.filter((p) => p.albums.some((id) => descendantSet.has(id))).length;
                const childAlbums = albums.filter((a) => a.parentId === alb.id);
                const hasChildren = childAlbums.length > 0;
                const isCollapsed = Boolean(collapsedAlbumIds[alb.id]);
                const key = `album:${alb.id}`;
                const isDropTarget = dragOverAlbumId === alb.id;

                return (
                  <div key={alb.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 2,
                        marginLeft: depth > 0 ? Math.min(depth, 4) * 12 : 0,
                        paddingLeft: depth > 0 ? 6 : 0,
                        borderLeft: depth > 0 ? '1px solid var(--border)' : undefined,
                      }}
                      onDragOver={(e) => {
                        if (!activeDrag && !e.dataTransfer.types.includes('application/x-cropfactor-photos')) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        if (dragOverAlbumId !== alb.id) setDragOverAlbumId(alb.id);
                      }}
                      onDragEnter={(e) => {
                        if (!activeDrag && !e.dataTransfer.types.includes('application/x-cropfactor-photos')) return;
                        e.preventDefault();
                        setDragOverAlbumId(alb.id);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setDragOverAlbumId((cur) => (cur === alb.id ? null : cur));
                        }
                      }}
                      onDrop={(e) => handleDropOnAlbum(e, alb.id)}
                    >
                      {hasChildren && (
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 2px', flexShrink: 0 }}
                          onClick={() =>
                            setCollapsedAlbumIds((prev) => ({ ...prev, [alb.id]: !prev[alb.id] }))
                          }
                          title={isCollapsed ? 'Expand sub-albums' : 'Collapse sub-albums'}
                        >
                          {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        </button>
                      )}
                      {managingAlbums && renamingAlbumId === alb.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 3, width: '100%', padding: '2px 2px' }}>
                          <input
                            className="input"
                            style={{ padding: '4px 6px', fontSize: 11.5 }}
                            value={renameAlbumDraft}
                            autoFocus
                            onChange={(e) => setRenameAlbumDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommitRenameAlbum();
                              else if (e.key === 'Escape') handleCancelRenameAlbum();
                            }}
                          />
                          <button
                            className="btn btn-primary btn-sm"
                            style={{ padding: '4px 5px' }}
                            onClick={handleCommitRenameAlbum}
                            title="Save album name"
                          >
                            <Check size={11} />
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: 4 }}
                            onClick={handleCancelRenameAlbum}
                            title="Cancel rename"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            className={`side-item ${collectionFilter === key ? 'active' : ''} ${
                              isDropTarget ? 'drop-target' : activeDrag ? 'drop-ready' : ''
                            }`}
                            style={depth > 0 ? { padding: '5px 8px', fontSize: 11.5 } : undefined}
                            onClick={() => {
                              setCollectionFilter(key);
                              setSystemFilter('all');
                            }}
                            title={getAlbumFullPath(alb.id)}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {alb.name}
                            </span>
                            <span className="chip">{count}</span>
                          </button>
                          {managingAlbums && (
                            <>
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ padding: 4 }}
                                onClick={() => {
                                  setSubAlbumTargetId(subAlbumTargetId === alb.id ? null : alb.id);
                                  setSubAlbumDraft('');
                                  setCollapsedAlbumIds((prev) => ({ ...prev, [alb.id]: false }));
                                }}
                                title={`New sub-album inside "${alb.name}"`}
                              >
                                <FolderPlus size={11} />
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ padding: 4 }}
                                onClick={() => handleStartRenameAlbum(alb)}
                                title={`Rename album "${alb.name}"`}
                              >
                                <Pencil size={11} />
                              </button>
                              {alb.id !== 'album-favorites' && (
                                <button
                                  className="btn btn-ghost btn-sm"
                                  style={{ padding: 4, color: 'var(--accent-danger)' }}
                                  onClick={() => setPendingDeleteAlbum(alb)}
                                  title={`Delete album "${alb.name}"`}
                                >
                                  <X size={12} />
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>

                    {subAlbumTargetId === alb.id && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 3,
                          marginLeft: Math.min(depth + 1, 4) * 12,
                          paddingLeft: 6,
                          borderLeft: '1px solid var(--border)',
                          paddingTop: 2,
                          paddingBottom: 2,
                        }}
                      >
                        <input
                          className="input"
                          style={{ padding: '4px 6px', fontSize: 11.5 }}
                          placeholder={`Sub-album in ${alb.name}...`}
                          value={subAlbumDraft}
                          autoFocus
                          onChange={(e) => setSubAlbumDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleAddSubAlbum();
                            else if (e.key === 'Escape') {
                              setSubAlbumTargetId(null);
                              setSubAlbumDraft('');
                            }
                          }}
                        />
                        <button className="btn btn-primary btn-sm" style={{ padding: '4px 6px' }} onClick={handleAddSubAlbum}>
                          Add
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 4 }}
                          onClick={() => {
                            setSubAlbumTargetId(null);
                            setSubAlbumDraft('');
                          }}
                          title="Cancel"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    )}

                    {hasChildren && !isCollapsed && renderAlbumNodes(alb.id, depth + 1)}
                  </div>
                );
              });
            };
            return renderAlbumNodes(undefined, 0);
          })()}
        </div>

        <div className="side-group" style={{ marginTop: 'auto', paddingBottom: 14, gap: 6 }}>
          <div className="side-group-title">Quick Import</div>
          <button className="btn btn-primary" onClick={onImportFiles}>
            <ImagePlus size={14} /> Import Photos / RAW
          </button>
          <button className="btn" onClick={onImportFolder}>
            <Layers size={14} /> Import Folder
          </button>
          <button className="btn btn-sm" onClick={onRescanExif} title="Re-read EXIF & OM-3/Fujifilm film simulations for existing catalog photos">
            <RefreshCw size={12} /> Re-Scan EXIF &amp; Film Sims
          </button>
        </div>
      </aside>

      {/* MAIN CATALOG GRID */}
      <main
        className="catalog-main"
        onDragOver={(e) => {
          if (activeDrag || !Array.from(e.dataTransfer.types).includes('Files')) return;
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragging(false);
          }
        }}
        onDrop={(e) => {
          setIsDragging(false);
          if (activeDrag || !e.dataTransfer.files?.length) return;
          e.preventDefault();
          onDropFiles(e.dataTransfer.files);
        }}
      >
        <div className="catalog-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, flexWrap: 'wrap', minWidth: 260 }}>
            <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 185, maxWidth: 280 }}>
              <Search
                size={13}
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                className="input"
                style={{ paddingLeft: 28 }}
                placeholder="Search camera, lens, filename, tag..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select className="select" style={{ width: 155, flexShrink: 0 }} value={bodyFilter} onChange={(e) => setBodyFilter(e.target.value)}>
              <option value="all">All Bodies</option>
              {uniqueBodies.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>

            <select className="select" style={{ width: 175, flexShrink: 0 }} value={lensFilter} onChange={(e) => setLensFilter(e.target.value)}>
              <option value="all">All Lenses</option>
              {uniqueLenses.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              {[0, 1, 2, 3, 4, 5].map((r) => (
                <button
                  key={r}
                  className={`btn btn-sm ${minRating === r ? 'btn-active' : 'btn-ghost'}`}
                  onClick={() => setMinRating(r)}
                  title={r === 0 ? 'All ratings' : `${r}+ stars`}
                >
                  {r === 0 ? 'All ★' : `${r}★+`}
                </button>
              ))}
            </div>
            <select className="select" style={{ width: 118 }} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
              <option value="date">Date Taken</option>
              <option value="rating">Star Rating</option>
              <option value="iso">ISO High→Low</option>
              <option value="name">Filename</option>
            </select>
            <button
              className="btn btn-sm btn-icon"
              onClick={onToggleRightSidebar}
              title={rightSidebarOpen ? 'Collapse Right Sidebar (])' : 'Expand Right Sidebar (])'}
            >
              {rightSidebarOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            </button>
          </div>
        </div>

        {isDragging && (
          <div
            style={{
              margin: 14,
              padding: 28,
              borderRadius: 12,
              border: '2px dashed var(--accent-gold)',
              background: 'var(--accent-gold-soft)',
              textAlign: 'center',
              fontWeight: 700,
              color: 'var(--accent-gold)',
            }}
          >
            Drop OM-System (.ORF), Fujifilm (.RAF), Ricoh (.DNG), Lumix (.RW2), JPEG, or PNG photos to import into your Catalog
          </div>
        )}

        {filteredPhotos.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: 32,
              color: 'var(--text-secondary)',
            }}
          >
            <Camera size={42} strokeWidth={1.3} color="var(--accent-gold)" />
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              {photos.length === 0 ? 'Your Cropfactor Studio Photo Catalog is Empty' : 'No photos match current filters'}
            </div>
            <div style={{ maxWidth: 420, textAlign: 'center', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Import OM-System (.ORF), Fujifilm (.RAF), Lumix (.RW2), Ricoh (.DNG), or JPEG photos directly from your PC, or drag and drop files anywhere onto this catalog.
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
              <button className="btn btn-primary" onClick={onImportFiles}>
                <ImagePlus size={14} /> Import Photos
              </button>
              <button className="btn" onClick={onImportFolder}>
                <Layers size={14} /> Import Folder
              </button>
            </div>
          </div>
        ) : (
          <div className="catalog-grid">
            {filteredPhotos.map((photo) => {
              const body = getCameraBodyById(photo.edits.overrideBodyId ?? photo.exif.matchedBodyId);
              const lens = getLensById(photo.edits.overrideLensId ?? photo.exif.matchedLensId);
              const isSelected = photo.id === selectedPhotoId;

              return (
                <div
                  key={photo.id}
                  className={`photo-card ${isSelected ? 'selected' : ''} ${
                    activeDrag?.sourceKey === `photo:${photo.id}` ? 'dragging' : ''
                  }`}
                  draggable
                  onDragStart={(e) => startInternalDrag(e, [photo.id], photo.filename, `photo:${photo.id}`)}
                  onDragEnd={clearInternalDrag}
                  onClick={() => onSelectPhoto(photo.id)}
                  onDoubleClick={() => onOpenDevelop(photo.id)}
                  title="Click to select, double-click to Develop, or drag onto an Album"
                >
                  <div className="photo-thumb-box">
                    <img src={photo.thumbUrl || photo.dataUrl} alt={photo.filename} loading="lazy" draggable={false} />

                    {/* Top badges */}
                    <div style={{ position: 'absolute', top: 7, left: 7, display: 'flex', gap: 4 }}>
                      {photo.exif.rawFormat && (
                        <span
                          className="chip"
                          style={{ background: 'rgba(28,28,28,0.84)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.2)' }}
                        >
                          {photo.exif.rawFormat}
                        </span>
                      )}
                      {photo.isExportedCopy && (
                        <span
                          className="chip"
                          style={{ background: 'rgba(44,200,139,0.9)', color: '#081a12', border: 'none' }}
                          title="Exported finished copy (ready for sharing)"
                        >
                          EDITED
                        </span>
                      )}
                      {photo.exif.highResMode && (
                        <span
                          className="chip"
                          style={{ background: 'rgba(28,28,28,0.84)', color: '#f0b429', borderColor: 'rgba(240,180,41,0.45)' }}
                          title={photo.exif.highResMode}
                        >
                          {photo.exif.highResMode.includes('80MP')
                            ? '80MP HR'
                            : photo.exif.highResMode.includes('50MP')
                              ? '50MP HR'
                              : photo.exif.highResMode.includes('400MP')
                                ? '400MP HR'
                                : 'HI-RES'}
                        </span>
                      )}
                      {photo.flag === 'pick' && (
                        <span className="chip" style={{ background: '#ffffff', color: '#2b2b2b', border: '1px solid #2b2b2b' }}>
                          <Check size={10} /> Pick
                        </span>
                      )}
                      {photo.flag === 'reject' && (
                        <span className="chip" style={{ background: '#b91c1c', color: '#ffffff', border: 'none' }}>
                          <X size={10} /> Rej
                        </span>
                      )}
                    </div>

                    {/* Color label dot */}
                    {photo.colorLabel !== 'none' && (
                      <span
                        className="color-dot"
                        style={{
                          position: 'absolute',
                          top: 9,
                          right: 9,
                          background: COLOR_MAP[photo.colorLabel],
                          boxShadow: '0 0 0 2px rgba(0,0,0,0.6)',
                        }}
                      />
                    )}

                    {/* Quick Hover Actions */}
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 6,
                        right: 6,
                        display: 'flex',
                        gap: 4,
                      }}
                    >
                      <button
                        className="btn btn-sm"
                        style={{ background: 'rgba(28,28,28,0.84)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.2)' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDevelop(photo.id);
                        }}
                        title="Open in AI Develop"
                      >
                        <Sliders size={11} /> Edit
                      </button>
                      <button
                        className="btn btn-sm"
                        style={{ background: 'rgba(28,28,28,0.84)', color: '#ffffff', borderColor: 'rgba(255,255,255,0.2)' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenBorder(photo.id);
                        }}
                        title="EXIF Border Studio"
                      >
                        <Frame size={11} />
                      </button>
                    </div>
                  </div>

                  <div className="photo-card-body">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div className="photo-filename" title={photo.filename}>
                        {photo.filename}
                      </div>
                      <div style={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <Star
                            key={star}
                            size={11}
                            fill={star <= photo.rating ? 'var(--accent)' : 'none'}
                            color={star <= photo.rating ? 'var(--accent)' : 'var(--border-strong)'}
                            style={{ cursor: 'pointer' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdatePhoto(photo.id, { rating: photo.rating === star ? 0 : star });
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="photo-meta-line">
                      {body ? `${body.brand} ${body.model}` : photo.exif.model ?? 'Unknown Body'}
                      {photo.exif.iso ? ` · ISO ${photo.exif.iso}` : ''}
                    </div>
                    <div className="photo-meta-line" style={{ color: 'var(--text-secondary)' }}>
                      {lens?.name ?? photo.exif.lensModel ?? 'Assign Lens Profile in Optics'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* RIGHT METADATA & CATALOG INSPECTOR */}
      <aside className={`inspector-right ${rightSidebarOpen ? '' : 'collapsed'}`}>
        {selectedPhoto ? (
          <div className="inspector-scroll">
            <div className="panel-section">
              <div className="panel-section-header">
                <div className="panel-section-title">Selected Photo</div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => onOpenDevelop(selectedPhoto.id)}>
                    <Sliders size={12} /> Develop
                  </button>
                  <button className="btn btn-sm" onClick={() => onOpenBorder(selectedPhoto.id)}>
                    <Frame size={12} /> Frame
                  </button>
                </div>
              </div>
              <div style={{ fontWeight: 700, fontSize: 13, wordBreak: 'break-all' }}>{selectedPhoto.filename}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                {selectedPhoto.exif.width} × {selectedPhoto.exif.height} px
                {formatMegapixels(selectedPhoto.exif.width, selectedPhoto.exif.height)
                  ? ` · ${formatMegapixels(selectedPhoto.exif.width, selectedPhoto.exif.height)}`
                  : ''}
                {selectedPhoto.exif.fileSizeBytes
                  ? ` · ${formatFileSize(selectedPhoto.exif.fileSizeBytes)}`
                  : ''}
                {' · '}
                {formatDateShort(selectedPhoto.exif.dateTimeOriginal) || 'No EXIF Date'}
              </div>
              {selectedPhoto.exif.highResMode && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  <span className="chip chip-gold">{selectedPhoto.exif.highResMode}</span>
                </div>
              )}

              {/* Quick Rating & Flags */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
                <div style={{ display: 'flex', gap: 3 }}>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={16}
                      fill={s <= selectedPhoto.rating ? 'var(--accent)' : 'none'}
                      color={s <= selectedPhoto.rating ? 'var(--accent)' : 'var(--border-strong)'}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onUpdatePhoto(selectedPhoto.id, { rating: selectedPhoto.rating === s ? 0 : s })}
                    />
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  {(['pick', 'reject'] as FlagStatus[]).map((fl) => (
                    <button
                      key={fl}
                      className={`btn btn-sm ${selectedPhoto.flag === fl ? 'btn-active' : ''}`}
                      onClick={() => onUpdatePhoto(selectedPhoto.id, { flag: selectedPhoto.flag === fl ? 'none' : fl })}
                    >
                      <Flag size={11} /> {fl === 'pick' ? 'Pick' : 'Reject'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Color Labels */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, paddingTop: 4 }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Label:</span>
                {(['none', 'red', 'yellow', 'green', 'blue', 'purple'] as ColorLabel[]).map((col) => (
                  <button
                    key={col}
                    onClick={() => onUpdatePhoto(selectedPhoto.id, { colorLabel: col })}
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: '50%',
                      border: selectedPhoto.colorLabel === col ? '2px solid var(--accent)' : '1px solid var(--border-strong)',
                      background: col === 'none' ? 'var(--bg-input)' : COLOR_MAP[col],
                      cursor: 'pointer',
                    }}
                    title={col}
                  />
                ))}
              </div>
            </div>

            {/* EXIF Telemetry Card */}
            <div className="panel-section">
              <div className="panel-section-title">
                <Camera size={13} /> Camera & EXIF Telemetry
              </div>
              {(() => {
                const body = getCameraBodyById(selectedPhoto.edits.overrideBodyId ?? selectedPhoto.exif.matchedBodyId);
                const lens = getLensById(selectedPhoto.edits.overrideLensId ?? selectedPhoto.exif.matchedLensId);
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                    <div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Body</div>
                      <div style={{ fontWeight: 600 }}>
                        {body ? `${body.brand} ${body.model}` : [selectedPhoto.exif.make, selectedPhoto.exif.model].filter(Boolean).join(' ') || 'Unmatched'}
                      </div>
                      {body && <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{body.sensorType} · {body.mount}</div>}
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Lens Profile</div>
                      <div style={{ fontWeight: 600 }}>{lens?.name ?? selectedPhoto.exif.lensModel ?? 'None detected'}</div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                        <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <Film size={11} /> Film Simulation / Profile
                        </span>
                        {selectedPhoto.exif.filmSimulationSource && (
                          <span style={{ fontSize: 9.5, color: 'var(--accent-om)' }}>
                            {selectedPhoto.exif.filmSimulationSource}
                          </span>
                        )}
                      </div>
                      <input
                        className="input"
                        style={{ padding: '4px 7px', fontSize: 11.5, fontWeight: 600 }}
                        placeholder="Not detected in EXIF (click to set manually)"
                        value={selectedPhoto.exif.filmSimulation ?? ''}
                        onChange={(e) =>
                          onUpdatePhoto(selectedPhoto.id, {
                            exif: {
                              ...selectedPhoto.exif,
                              filmSimulation: e.target.value || undefined,
                              filmSimulationSource: e.target.value ? 'Custom / Edited' : undefined,
                            },
                          })
                        }
                      />
                    </div>
                    {selectedPhoto.exif.otherComment && (
                      <div>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                          Other (EXIF / Comment / Description)
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-primary)', fontWeight: 500, wordBreak: 'break-word' }}>
                          {selectedPhoto.exif.otherComment}
                        </div>
                      </div>
                    )}
                    <div className="gear-spec-grid">
                      <div>
                        <div className="gear-spec-label">Focal</div>
                        <div className="gear-spec-val">{selectedPhoto.exif.focalLength ? `${selectedPhoto.exif.focalLength}mm` : '—'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">Aperture</div>
                        <div className="gear-spec-val">{formatAperture(selectedPhoto.exif.fNumber) || '—'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">Shutter</div>
                        <div className="gear-spec-val">{selectedPhoto.exif.shutterDisplay || formatShutterSpeed(selectedPhoto.exif.exposureTime) || '—'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">ISO</div>
                        <div className="gear-spec-val">{selectedPhoto.exif.iso ?? '—'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">35mm Eq.</div>
                        <div className="gear-spec-val">{selectedPhoto.exif.focalLength35mm ? `${selectedPhoto.exif.focalLength35mm}mm` : '—'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">Format</div>
                        <div className="gear-spec-val">{selectedPhoto.exif.rawFormat ?? 'IMG'}</div>
                      </div>
                      <div>
                        <div className="gear-spec-label">Resolution</div>
                        <div className="gear-spec-val">
                          {formatMegapixels(selectedPhoto.exif.width, selectedPhoto.exif.height) || '—'}
                        </div>
                      </div>
                      <div>
                        <div className="gear-spec-label">Dimensions</div>
                        <div className="gear-spec-val">
                          {selectedPhoto.exif.width}×{selectedPhoto.exif.height}
                        </div>
                      </div>
                      <div>
                        <div className="gear-spec-label">File Size</div>
                        <div className="gear-spec-val">
                          {formatFileSize(selectedPhoto.exif.fileSizeBytes) || '—'}
                        </div>
                      </div>
                    </div>
                    {selectedPhoto.exif.previewWidth && selectedPhoto.exif.previewHeight && (
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        Full RAW: {selectedPhoto.exif.width} × {selectedPhoto.exif.height} px · Embedded preview:{' '}
                        {selectedPhoto.exif.previewWidth} × {selectedPhoto.exif.previewHeight} px
                      </div>
                    )}
                    {selectedPhoto.exif.rawExifTags && Object.keys(selectedPhoto.exif.rawExifTags).length > 0 && (
                      <div>
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 4px', fontSize: 10.5 }}
                          onClick={() => setShowRawTags((v) => !v)}
                        >
                          {showRawTags
                            ? `▾ Hide All EXIF Data (${Object.keys(selectedPhoto.exif.rawExifTags).length} tags)`
                            : `▸ Show All EXIF Data (${Object.keys(selectedPhoto.exif.rawExifTags).length} tags)`}
                        </button>
                        {showRawTags && (
                          <div
                            style={{
                              marginTop: 5,
                              padding: 7,
                              borderRadius: 6,
                              background: 'var(--bg-input)',
                              border: '1px solid var(--border)',
                              fontSize: 10.5,
                              fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace",
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 3,
                              maxHeight: 220,
                              overflowY: 'auto',
                            }}
                          >
                            {Object.entries(selectedPhoto.exif.rawExifTags)
                              .sort(([a], [b]) => a.localeCompare(b))
                              .map(([k, v]) => (
                                <div key={k} style={{ wordBreak: 'break-word' }}>
                                  <span style={{ color: 'var(--accent-gold)' }}>{k}:</span> {v}
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Albums Assignment */}
            <div className="panel-section">
              <div className="panel-section-title">Albums</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {albums.map((alb) => {
                  const active = selectedPhoto.albums.includes(alb.id);
                  return (
                    <button
                      key={alb.id}
                      className={`btn btn-sm ${active ? 'btn-active' : ''}`}
                      onClick={() => onTogglePhotoAlbum(selectedPhoto.id, alb.id)}
                      title={getAlbumFullPath(alb.id)}
                    >
                      {active && <Check size={11} />} {getAlbumFullPath(alb.id)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tags */}
            <div className="panel-section">
              <div className="panel-section-title">
                <Tag size={12} /> Keywords / Tags
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {selectedPhoto.tags.map((t) => (
                  <span key={t} className="chip" style={{ gap: 5 }}>
                    #{t}
                    <X
                      size={10}
                      style={{ cursor: 'pointer' }}
                      onClick={() =>
                        onUpdatePhoto(selectedPhoto.id, {
                          tags: selectedPhoto.tags.filter((x) => x !== t),
                        })
                      }
                    />
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  className="input"
                  placeholder="Add keyword..."
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                />
                <button className="btn btn-sm" onClick={handleAddTag}>
                  Add
                </button>
              </div>
            </div>

            {/* Edit Sync & Delete */}
            <div className="panel-section">
              <div className="panel-section-title">Catalog Actions</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button className="btn btn-sm" onClick={() => onCopyEdits(selectedPhoto.id)}>
                  <Copy size={12} /> Copy Edits
                </button>
                <button
                  className="btn btn-sm"
                  disabled={!copiedEditsAvailable}
                  onClick={() => onPasteEdits(selectedPhoto.id)}
                >
                  <ClipboardPaste size={12} /> Paste Edits
                </button>
              </div>
              {typeof window !== 'undefined' && window.electronAPI?.isElectron && selectedPhoto.filePath && (
                <button
                  className="btn btn-sm"
                  onClick={() => window.electronAPI?.showItemInFolder(selectedPhoto.filePath!)}
                  title={`Locate this file in ${fileManagerName()}`}
                >
                  <FolderOpen size={12} /> {revealInFileManagerLabel()}
                </button>
              )}
              <button
                className="btn btn-sm"
                style={{ color: 'var(--accent-danger)', borderColor: 'var(--border-strong)' }}
                onClick={() => onDeletePhoto(selectedPhoto.id)}
              >
                <Trash2 size={12} /> Remove from Catalog
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: 24, color: 'var(--text-muted)', textAlign: 'center', marginTop: 40 }}>
            Select a photo to inspect EXIF metadata, ratings, albums, and lens profiles.
          </div>
        )}
      </aside>

      {/* CONFIRM DELETE ALBUM DIALOG */}
      {pendingDeleteAlbum && (() => {
        const descendantIds = getAlbumDescendantIds(pendingDeleteAlbum.id);
        const descendantSet = new Set(descendantIds);
        const subAlbumCount = descendantIds.length - 1;
        const albumPhotoCount = photos.filter((p) => p.albums.some((id) => descendantSet.has(id))).length;
        return (
          <div className="modal-backdrop" onClick={() => setPendingDeleteAlbum(null)}>
            <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                  <Trash2 size={16} color="var(--accent-danger)" /> Delete Album?
                </div>
                <button className="btn btn-ghost btn-icon" onClick={() => setPendingDeleteAlbum(null)}>
                  <X size={16} />
                </button>
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                Are you sure you want to delete the album <strong>“{pendingDeleteAlbum.name}”</strong>
                {subAlbumCount > 0
                  ? ` and its ${subAlbumCount} sub-${subAlbumCount === 1 ? 'album' : 'albums'}`
                  : ''}
                {albumPhotoCount > 0
                  ? ` (${albumPhotoCount} ${albumPhotoCount === 1 ? 'photo' : 'photos'} currently grouped in it)`
                  : ''}
                ?
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 9,
                  padding: '10px 11px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.45,
                }}
              >
                <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1, color: 'var(--accent)' }} />
                <span>
                  Your original photo files will remain completely safe on your PC and will stay in your Catalog — only this album grouping is removed.
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 2 }}>
                <button className="btn btn-sm" onClick={() => setPendingDeleteAlbum(null)}>
                  Cancel
                </button>
                <button
                  className="btn btn-sm"
                  style={{
                    background: 'var(--accent-danger)',
                    borderColor: 'var(--accent-danger)',
                    color: '#ffffff',
                  }}
                  onClick={handleConfirmDeleteAlbum}
                >
                  <Trash2 size={12} /> Delete Album
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
