import React, { useEffect, useRef, useState } from 'react';
import {
  createCropFromDrag,
  CropHandle,
  moveCropRect,
  resizeCropRect,
} from '../engine/cropUtils';
import { CropGuideType, CropRect } from '../types';

interface CropOverlayProps {
  rect: CropRect;
  effW: number;
  effH: number;
  lockedRatio: number | null;
  guide: CropGuideType;
  aspectLabel?: string;
  onChange: (next: CropRect) => void;
  onCommit: () => void;
}

type DragSession =
  | {
      kind: 'move';
      startClientX: number;
      startClientY: number;
      startRect: CropRect;
      boxW: number;
      boxH: number;
    }
  | {
      kind: 'resize';
      handle: CropHandle;
      startClientX: number;
      startClientY: number;
      startRect: CropRect;
      boxW: number;
      boxH: number;
    }
  | {
      kind: 'draw';
      startNormX: number;
      startNormY: number;
      startClientX: number;
      startClientY: number;
      boxLeft: number;
      boxTop: number;
      boxW: number;
      boxH: number;
    };

export const CropOverlay: React.FC<CropOverlayProps> = ({
  rect,
  effW,
  effH,
  lockedRatio,
  guide,
  aspectLabel,
  onChange,
  onCommit,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<DragSession | null>(null);
  const latestOnChange = useRef(onChange);
  latestOnChange.current = onChange;

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: MouseEvent) => {
      e.preventDefault();
      if (dragState.kind === 'move') {
        const dxNorm = (e.clientX - dragState.startClientX) / Math.max(1, dragState.boxW);
        const dyNorm = (e.clientY - dragState.startClientY) / Math.max(1, dragState.boxH);
        latestOnChange.current(moveCropRect(dragState.startRect, dxNorm, dyNorm));
      } else if (dragState.kind === 'resize') {
        const dxNorm = (e.clientX - dragState.startClientX) / Math.max(1, dragState.boxW);
        const dyNorm = (e.clientY - dragState.startClientY) / Math.max(1, dragState.boxH);
        const effectiveLock =
          lockedRatio !== null
            ? lockedRatio
            : e.shiftKey && effH > 0
              ? (dragState.startRect.w * effW) / Math.max(1e-6, dragState.startRect.h * effH)
              : null;
        latestOnChange.current(
          resizeCropRect(
            dragState.startRect,
            dragState.handle,
            dxNorm,
            dyNorm,
            effW,
            effH,
            effectiveLock
          )
        );
      } else {
        const dist = Math.hypot(e.clientX - dragState.startClientX, e.clientY - dragState.startClientY);
        if (dist < 5) return;
        const curNormX = (e.clientX - dragState.boxLeft) / Math.max(1, dragState.boxW);
        const curNormY = (e.clientY - dragState.boxTop) / Math.max(1, dragState.boxH);
        const effectiveLock = lockedRatio !== null ? lockedRatio : e.shiftKey ? 1 : null;
        latestOnChange.current(
          createCropFromDrag(
            dragState.startNormX,
            dragState.startNormY,
            curNormX,
            curNormY,
            effW,
            effH,
            effectiveLock
          )
        );
      }
    };

    const onUp = () => setDragState(null);

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragState, effW, effH, lockedRatio]);

  const startMove = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const box = overlayRef.current?.getBoundingClientRect();
    if (!box || box.width < 4 || box.height < 4) return;
    setDragState({
      kind: 'move',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: rect,
      boxW: box.width,
      boxH: box.height,
    });
  };

  const startResize = (handle: CropHandle) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const box = overlayRef.current?.getBoundingClientRect();
    if (!box || box.width < 4 || box.height < 4) return;
    setDragState({
      kind: 'resize',
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: rect,
      boxW: box.width,
      boxH: box.height,
    });
  };

  const startDrawFromExterior = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const box = overlayRef.current?.getBoundingClientRect();
    if (!box || box.width < 4 || box.height < 4) return;
    const startNormX = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const startNormY = Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    setDragState({
      kind: 'draw',
      startNormX,
      startNormY,
      startClientX: e.clientX,
      startClientY: e.clientY,
      boxLeft: box.left,
      boxTop: box.top,
      boxW: box.width,
      boxH: box.height,
    });
  };

  const leftPct = `${rect.x * 100}%`;
  const topPct = `${rect.y * 100}%`;
  const widthPct = `${rect.w * 100}%`;
  const heightPct = `${rect.h * 100}%`;
  const rightPct = `${Math.max(0, (1 - (rect.x + rect.w)) * 100)}%`;
  const bottomPct = `${Math.max(0, (1 - (rect.y + rect.h)) * 100)}%`;

  const outW = Math.max(1, Math.round(rect.w * effW));
  const outH = Math.max(1, Math.round(rect.h * effH));
  const mp = ((outW * outH) / 1_000_000).toFixed(1);

  return (
    <div
      ref={overlayRef}
      className="crop-overlay"
      onMouseDown={startDrawFromExterior}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onCommit();
      }}
      title="Drag inside to reframe · Drag corners/edges to resize · Drag outside to draw a new crop · Double-click to apply"
    >
      {/* 4 Dimmed Exterior Scrim Panels */}
      <div className="crop-scrim" style={{ top: 0, left: 0, right: 0, height: topPct }} />
      <div className="crop-scrim" style={{ bottom: 0, left: 0, right: 0, height: bottomPct }} />
      <div className="crop-scrim" style={{ top: topPct, bottom: bottomPct, left: 0, width: leftPct }} />
      <div className="crop-scrim" style={{ top: topPct, bottom: bottomPct, right: 0, width: rightPct }} />

      {/* Active Crop Box */}
      <div
        className="crop-box"
        style={{
          left: leftPct,
          top: topPct,
          width: widthPct,
          height: heightPct,
          cursor: dragState?.kind === 'move' ? 'grabbing' : 'move',
        }}
        onMouseDown={startMove}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onCommit();
        }}
      >
        {/* Composition Overlay Guides */}
        {guide !== 'none' && (
          <svg
            className="crop-guide-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {guide === 'thirds' && (
              <>
                <line x1="33.33" y1="0" x2="33.33" y2="100" />
                <line x1="66.67" y1="0" x2="66.67" y2="100" />
                <line x1="0" y1="33.33" x2="100" y2="33.33" />
                <line x1="0" y1="66.67" x2="100" y2="66.67" />
              </>
            )}
            {guide === 'golden' && (
              <>
                <line x1="38.2" y1="0" x2="38.2" y2="100" />
                <line x1="61.8" y1="0" x2="61.8" y2="100" />
                <line x1="0" y1="38.2" x2="100" y2="38.2" />
                <line x1="0" y1="61.8" x2="100" y2="61.8" />
              </>
            )}
            {guide === 'grid' && (
              <>
                {[16.67, 33.33, 50, 66.67, 83.33].map((pos) => (
                  <React.Fragment key={pos}>
                    <line x1={pos} y1="0" x2={pos} y2="100" />
                    <line x1="0" y1={pos} x2="100" y2={pos} />
                  </React.Fragment>
                ))}
              </>
            )}
            {guide === 'diagonal' && (
              <>
                <line x1="0" y1="0" x2="100" y2="100" />
                <line x1="100" y1="0" x2="0" y2="100" />
                <line x1="0" y1="100" x2="38.2" y2="0" />
                <line x1="100" y1="0" x2="61.8" y2="100" />
              </>
            )}
            {guide === 'center' && (
              <>
                <line x1="50" y1="0" x2="50" y2="100" />
                <line x1="0" y1="50" x2="100" y2="50" />
                <circle cx="50" cy="50" r="12" fill="none" />
              </>
            )}
          </svg>
        )}

        {/* Corner Resize Handles (L-Brackets) */}
        <div className="crop-handle crop-handle-corner crop-handle-nw" onMouseDown={startResize('nw')} />
        <div className="crop-handle crop-handle-corner crop-handle-ne" onMouseDown={startResize('ne')} />
        <div className="crop-handle crop-handle-corner crop-handle-sw" onMouseDown={startResize('sw')} />
        <div className="crop-handle crop-handle-corner crop-handle-se" onMouseDown={startResize('se')} />

        {/* Edge Resize Bars */}
        <div className="crop-handle crop-handle-edge crop-handle-n" onMouseDown={startResize('n')} />
        <div className="crop-handle crop-handle-edge crop-handle-s" onMouseDown={startResize('s')} />
        <div className="crop-handle crop-handle-edge crop-handle-w" onMouseDown={startResize('w')} />
        <div className="crop-handle crop-handle-edge crop-handle-e" onMouseDown={startResize('e')} />
      </div>

      {/* Live Pixel & Aspect HUD */}
      <div className="crop-hud" onMouseDown={(e) => e.stopPropagation()}>
        <span>
          {outW} × {outH} px · {mp} MP
        </span>
        <span style={{ opacity: 0.72 }}>
          {aspectLabel ? `${aspectLabel} · ` : ''}
          {lockedRatio !== null ? 'Locked' : 'Freeform'}
        </span>
      </div>
    </div>
  );
};
