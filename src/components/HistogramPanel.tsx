import React, { useEffect, useRef } from 'react';
import { HistogramData } from '../engine/imagePipeline';

interface HistogramPanelProps {
  histogram: HistogramData | null;
  processingMs?: number;
}

export const HistogramPanel: React.FC<HistogramPanelProps> = ({ histogram, processingMs }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !histogram) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const gridColor = styles.getPropertyValue('--hist-grid').trim() || 'rgba(128,128,128,0.12)';
    const lumaFill = styles.getPropertyValue('--hist-luma-fill').trim() || 'rgba(128,128,128,0.2)';
    const lumaStroke = styles.getPropertyValue('--hist-luma-stroke').trim() || 'rgba(128,128,128,0.6)';
    const isLight = document.documentElement.getAttribute('data-theme') !== 'dark';

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle zone gridlines (Shadows / Midtones / Highlights)
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const gx = Math.round((w * i) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    const drawChannel = (bins: number[], fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const norm = Math.min(1, bins[i] / histogram.maxVal);
        const y = h - norm * (h - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.globalCompositeOperation = isLight ? 'multiply' : 'screen';
    drawChannel(histogram.r, 'rgba(220, 38, 38, 0.28)', 'rgba(220, 38, 38, 0.68)');
    drawChannel(histogram.g, 'rgba(22, 163, 74, 0.26)', 'rgba(22, 163, 74, 0.66)');
    drawChannel(histogram.b, 'rgba(37, 99, 235, 0.28)', 'rgba(37, 99, 235, 0.70)');
    ctx.globalCompositeOperation = 'source-over';
    drawChannel(histogram.luma, lumaFill, lumaStroke);
  }, [histogram]);

  return (
    <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.07em', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
          RGB Live Histogram
        </span>
        {processingMs !== undefined && (
          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: "ui-monospace, 'SF Mono', Consolas, monospace" }}>
            {processingMs}ms
          </span>
        )}
      </div>
      <canvas
        ref={canvasRef}
        width={308}
        height={66}
        style={{
          width: '100%',
          height: 66,
          display: 'block',
          background: 'var(--hist-bg)',
          borderRadius: 6,
          border: '1px solid var(--border)',
        }}
      />
    </div>
  );
};
