import { getCameraBodyById } from '../data/cameras';
import { getFilmSimulationById } from '../data/filmSimulations';
import { getLensById } from '../data/lenses';
import { BorderAspect, BorderSettings, EditSettings, PhotoExif } from '../types';
import { formatAperture, formatDateShort, formatShutterSpeed } from './exifParser';

export interface BorderTemplateMeta {
  id: BorderSettings['template'];
  name: string;
  tag: string;
  description: string;
  defaults: Partial<BorderSettings>;
}

export const BORDER_TEMPLATES: BorderTemplateMeta[] = [
  {
    id: 'gallery-mat',
    name: 'Gallery Archival Mat',
    tag: 'Classic',
    description: 'Museum white border with centered brand wordmark and refined EXIF typography.',
    defaults: {
      bgColor: '#f8f8f5',
      textColor: '#18181b',
      accentColor: '#b89650',
      paddingPct: 7,
      bottomBarScale: 1.15,
      fontFamily: 'serif',
      dropShadow: true,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'instant-film',
    name: 'Instant Film (Polaroid / Instax)',
    tag: 'Analog',
    description: 'Iconic thick-chin instant photo print with recessed paper bezel and handwritten-style EXIF stamp.',
    defaults: {
      bgColor: '#f6f4ee',
      textColor: '#23201c',
      accentColor: '#c94a38',
      paddingPct: 6,
      bottomBarScale: 2.1,
      fontFamily: 'serif',
      dropShadow: true,
      cornerRadius: 2,
      aspect: 'auto',
      photoCropAspect: '1:1',
    },
  },
  {
    id: 'xpan-cinema',
    name: 'XPan 65:24 Panoramic Cinema',
    tag: 'XPan',
    description: 'Hasselblad XPan / Fujifilm TX-1 65:24 panoramic letterbox with matte obsidian frame & amber telemetry.',
    defaults: {
      bgColor: '#0b0c0f',
      textColor: '#f3f4f6',
      accentColor: '#d4a94f',
      paddingPct: 5,
      bottomBarScale: 1.2,
      fontFamily: 'mono',
      dropShadow: false,
      cornerRadius: 0,
      aspect: 'auto',
      photoCropAspect: '65:24',
    },
  },
  {
    id: 'fujifilm-strip',
    name: 'Fujifilm Film Strip',
    tag: 'Fujifilm',
    description: 'Bottom-weighted Fujifilm card with Film Simulation pill badge and exposure specs.',
    defaults: {
      bgColor: '#ffffff',
      textColor: '#141416',
      accentColor: '#009b4d',
      paddingPct: 5,
      bottomBarScale: 1.35,
      fontFamily: 'sans',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'om-minimal-bar',
    name: 'OM-System Minimal Bar',
    tag: 'OM',
    description: 'Sleek studio dark/light bottom plaque with precision gold/blue divider & telemetry.',
    defaults: {
      bgColor: '#111216',
      textColor: '#f2f3f5',
      accentColor: '#d4af37',
      paddingPct: 4,
      bottomBarScale: 1.1,
      fontFamily: 'sans',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'film-contact',
    name: '35mm Film Contact Sheet',
    tag: '35mm',
    description: 'Dark 35mm negative rebate with sprocket perforations and amber LED EXIF data stamp.',
    defaults: {
      bgColor: '#0c0c0e',
      textColor: '#f59e0b',
      accentColor: '#f59e0b',
      paddingPct: 8,
      bottomBarScale: 1.0,
      fontFamily: 'mono',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'medium-format-120',
    name: '120 Medium Format Rebate',
    tag: '120 Film',
    description: 'Authentic 120 roll film negative border with emulsion edge markings, frame arrows & exposure data.',
    defaults: {
      bgColor: '#0d0d0f',
      textColor: '#e5b869',
      accentColor: '#e5b869',
      paddingPct: 6,
      bottomBarScale: 1.05,
      fontFamily: 'mono',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: '4:3',
    },
  },
  {
    id: 'slide-mount',
    name: '35mm Slide Transparency Mount',
    tag: 'Slide',
    description: 'Classic archival cardboard slide mount with rounded film aperture and stamped top/bottom legends.',
    defaults: {
      bgColor: '#ece8de',
      textColor: '#262420',
      accentColor: '#b91c1c',
      paddingPct: 10,
      bottomBarScale: 1.15,
      fontFamily: 'mono',
      dropShadow: false,
      cornerRadius: 12,
      photoCropAspect: '3:2',
    },
  },
  {
    id: 'darkroom-print',
    name: 'Fine Art Darkroom Keyline',
    tag: 'Gallery',
    description: 'Crisp negative-carrier black keyline around the print inside a generous warm cotton-rag gallery border.',
    defaults: {
      bgColor: '#f4f1ea',
      textColor: '#1f1d1a',
      accentColor: '#1f1d1a',
      paddingPct: 9,
      bottomBarScale: 1.15,
      fontFamily: 'serif',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'ambient-blur',
    name: 'Ambient Blur Matte',
    tag: 'Modern',
    description: 'Soft Gaussian-blurred photo backdrop framing a floating print with luminous EXIF caption.',
    defaults: {
      bgColor: '#18181c',
      textColor: '#ffffff',
      accentColor: '#e2e8f0',
      paddingPct: 9,
      bottomBarScale: 1.15,
      fontFamily: 'sans',
      dropShadow: true,
      cornerRadius: 8,
      photoCropAspect: 'auto',
    },
  },
  {
    id: 'editorial-split',
    name: 'Split Editorial Plaque',
    tag: 'Editorial',
    description: 'Two-column magazine footer: Gear & Film Profile left, Exposure Triad & Date right.',
    defaults: {
      bgColor: '#f3f1ec',
      textColor: '#1c1b18',
      accentColor: '#c94a38',
      paddingPct: 5,
      bottomBarScale: 1.05,
      fontFamily: 'sans',
      dropShadow: false,
      cornerRadius: 0,
      photoCropAspect: 'auto',
    },
  },
];

export function getBorderAspectValue(aspect?: BorderAspect): number | null {
  switch (aspect) {
    case '65:24': return 65 / 24;
    case '2.39:1': return 2.39;
    case '16:9': return 16 / 9;
    case '3:2': return 3 / 2;
    case '4:3': return 4 / 3;
    case '5:4': return 5 / 4;
    case '1:1': return 1;
    case '4:5': return 4 / 5;
    case '3:4': return 3 / 4;
    default: return null;
  }
}

function getFontStack(family: BorderSettings['fontFamily']): string {
  switch (family) {
    case 'serif':
      return '"Georgia", "Times New Roman", serif';
    case 'mono':
      return '"SF Mono", "Cascadia Mono", "Consolas", "Menlo", "Courier New", monospace';
    default:
      return '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Optionally crops the photo canvas to the requested `photoCropAspect` (e.g., XPan 65:24 or Polaroid 1:1)
 * with user-adjustable vertical/horizontal pan offset (-50..+50%).
 */
function cropPhotoForBorder(
  photoCanvas: HTMLCanvasElement,
  cropAspect?: BorderAspect,
  cropOffsetPct = 0
): HTMLCanvasElement {
  const targetRatio = getBorderAspectValue(cropAspect);
  if (!targetRatio) return photoCanvas;

  const srcW = photoCanvas.width;
  const srcH = photoCanvas.height;
  const curRatio = srcW / srcH;
  if (Math.abs(curRatio - targetRatio) < 0.005) return photoCanvas;

  let cropW = srcW;
  let cropH = srcH;
  if (curRatio > targetRatio) {
    cropW = Math.round(srcH * targetRatio);
  } else {
    cropH = Math.round(srcW / targetRatio);
  }

  const norm = Math.max(-0.5, Math.min(0.5, cropOffsetPct / 100));
  const maxOffsetX = srcW - cropW;
  const maxOffsetY = srcH - cropH;
  const sx = Math.round(maxOffsetX * (0.5 + norm));
  const sy = Math.round(maxOffsetY * (0.5 + norm));

  const cropped = document.createElement('canvas');
  cropped.width = cropW;
  cropped.height = cropH;
  const ctx = cropped.getContext('2d')!;
  ctx.drawImage(photoCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
  return cropped;
}

export function buildExifDisplayStrings(
  exif: PhotoExif,
  edits: EditSettings,
  border: BorderSettings
) {
  const body = getCameraBodyById(edits.overrideBodyId ?? exif.matchedBodyId);
  const lens = getLensById(edits.overrideLensId ?? exif.matchedLensId);
  const film = getFilmSimulationById(edits.filmSimulation);

  const brandTag =
    body?.brand === 'OM-System'
      ? 'OM SYSTEM'
      : body?.brand === 'Olympus'
        ? 'OLYMPUS'
        : body?.brand === 'Panasonic Lumix'
          ? 'LUMIX'
          : body?.brand === 'Ricoh'
            ? 'RICOH'
            : body?.brand === 'Sony'
              ? 'SONY ALPHA'
              : body?.mount === 'GFX'
                ? 'FUJIFILM GFX'
                : body?.brand === 'Fujifilm'
                  ? 'FUJIFILM'
                  : (exif.make ?? 'CROPFACTOR').toUpperCase();

  const cameraLine = border.overrideCameraText.trim()
    ? border.overrideCameraText.trim()
    : body
      ? body.brand === 'Panasonic Lumix'
        ? `PANASONIC ${body.model}`
        : `${body.brand === 'OM-System' ? 'OM SYSTEM' : body.brand.toUpperCase()} ${body.model}`
      : [exif.make, exif.model].filter(Boolean).join(' ') || 'Digital Camera';

  const lensLine = border.overrideLensText.trim()
    ? border.overrideLensText.trim()
    : lens?.name ?? exif.lensModel ?? '';

  const focalParts: string[] = [];
  if (border.showFocalLength && exif.focalLength) {
    let f = `${exif.focalLength}mm`;
    if (border.showFocal35mm && exif.focalLength35mm && exif.focalLength35mm !== Math.round(exif.focalLength)) {
      f += ` (${exif.focalLength35mm}mm eq.)`;
    }
    focalParts.push(f);
  }
  if (border.showAperture && exif.fNumber) {
    focalParts.push(formatAperture(exif.fNumber));
  }
  if (border.showShutter && (exif.shutterDisplay || exif.exposureTime)) {
    focalParts.push(exif.shutterDisplay || formatShutterSpeed(exif.exposureTime));
  }
  if (border.showIso && exif.iso) {
    focalParts.push(`ISO ${exif.iso}`);
  }

  const exposureLine = focalParts.join('  ·  ');
  const dateStr = border.showDate ? formatDateShort(exif.dateTimeOriginal) : '';
  const overrideFilm = (border.overrideFilmSimText ?? '').trim();
  const filmStr = border.showFilmSim
    ? overrideFilm || (film.id !== 'none' ? film.name : exif.filmSimulation ?? '')
    : '';
  const rawIg = (border.instagramHandle ?? '').trim().replace(/^@+/, '');
  const instagramStr = rawIg ? `IG @${rawIg}` : '';

  return {
    brandTag,
    cameraLine,
    lensLine,
    exposureLine,
    dateStr,
    filmStr,
    instagramStr,
    system: body?.system ?? 'Other',
  };
}

export function renderFramedPhoto(
  rawPhotoCanvas: HTMLCanvasElement,
  exif: PhotoExif,
  edits: EditSettings,
  border: BorderSettings
): HTMLCanvasElement {
  if (!border.enabled) return rawPhotoCanvas;

  // Apply optional photo crop inside frame (e.g. XPan 65:24 or Polaroid 1:1)
  const photoCanvas = cropPhotoForBorder(
    rawPhotoCanvas,
    border.photoCropAspect,
    border.photoCropOffset ?? 0
  );

  const pw = photoCanvas.width;
  const ph = photoCanvas.height;
  // Use geometric mean so ultra-wide XPan (65:24) still gets balanced padding & legible typography!
  const refDim = Math.round(Math.sqrt(pw * ph));
  const pad = Math.round(refDim * (border.paddingPct / 100));

  const isTopHeaderTemplate =
    border.template === 'slide-mount' ||
    border.template === 'medium-format-120' ||
    border.template === 'film-contact';

  const topExtra =
    border.template === 'slide-mount'
      ? Math.round(refDim * 0.055)
      : border.template === 'medium-format-120'
        ? Math.round(refDim * 0.032)
        : border.template === 'film-contact'
          ? Math.round(pad * 0.35)
          : 0;

  const baseBarRatio = border.template === 'instant-film' ? 0.145 : 0.132;
  const bottomBarH = Math.round(Math.max(76, refDim * baseBarRatio) * border.bottomBarScale);

  let canvasW = pw + pad * 2;
  let canvasH =
    ph +
    pad +
    topExtra +
    bottomBarH +
    (border.template === 'film-contact' ? Math.round(pad * 0.5) : 0);

  // Enforce requested outer frame aspect ratio (e.g. 65:24 XPan, 4:5 Instagram, 1:1 Square, 3:4 Instax)
  const targetRatio = getBorderAspectValue(border.aspect);
  if (targetRatio) {
    const curRatio = canvasW / canvasH;
    if (curRatio > targetRatio) {
      canvasH = Math.round(canvasW / targetRatio);
    } else {
      canvasW = Math.round(canvasH * targetRatio);
    }
  }

  const out = document.createElement('canvas');
  out.width = canvasW;
  out.height = canvasH;
  const ctx = out.getContext('2d')!;

  // 1. Background Fill
  if (border.template === 'ambient-blur') {
    ctx.save();
    ctx.filter = `blur(${Math.max(18, Math.round(refDim * 0.045))}px) brightness(0.62) saturate(1.25)`;
    const scale = Math.max(canvasW / pw, canvasH / ph) * 1.15;
    const bw = pw * scale;
    const bh = ph * scale;
    ctx.drawImage(photoCanvas, (canvasW - bw) / 2, (canvasH - bh) / 2, bw, bh);
    ctx.restore();
    const grad = ctx.createLinearGradient(0, canvasH - bottomBarH * 1.6, 0, canvasH);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
  } else {
    ctx.fillStyle = border.bgColor;
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  // Subtle paper vignette / texture tint for Instant Film & Slide Mount
  if (border.template === 'instant-film' || border.template === 'slide-mount') {
    const paperGrad = ctx.createLinearGradient(0, 0, canvasW, canvasH);
    paperGrad.addColorStop(0, 'rgba(255,255,255,0.22)');
    paperGrad.addColorStop(0.5, 'rgba(0,0,0,0)');
    paperGrad.addColorStop(1, 'rgba(0,0,0,0.06)');
    ctx.fillStyle = paperGrad;
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  // Compute photo placement inside frame
  const availW = canvasW - pad * 2;
  const topPad = pad + topExtra;
  const availH = canvasH - topPad - bottomBarH;
  const imgScale = Math.min(availW / pw, availH / ph);
  const drawW = Math.round(pw * imgScale);
  const drawH = Math.round(ph * imgScale);
  const drawX = Math.round((canvasW - drawW) / 2);
  const drawY = Math.round(
    isTopHeaderTemplate ? topPad + (availH - drawH) * 0.5 : topPad + (availH - drawH) * 0.5
  );

  const info = buildExifDisplayStrings(exif, edits, border);
  const fontStack = getFontStack(border.fontFamily);
  const fsBase = Math.max(12, Math.round(refDim * 0.0205 * border.fontSizeScale));
  const fsSub = Math.max(10, Math.round(fsBase * 0.72));
  const fsMicro = Math.max(9, Math.round(fsBase * 0.62));

  // Pre-photo frame decorations (Sprockets, 120 markings, Slide Mount top header)
  if (border.template === 'film-contact') {
    const holeW = Math.max(10, Math.round(refDim * 0.022));
    const holeH = Math.max(14, Math.round(refDim * 0.032));
    const step = Math.round(holeW * 2.1);
    const topY = Math.round((drawY - holeH) * 0.55);
    const botY = Math.round(drawY + drawH + (canvasH - (drawY + drawH)) * 0.58);
    ctx.fillStyle = '#1f2026';
    for (let sx = pad * 0.6; sx < canvasW - pad * 0.6 - holeW; sx += step) {
      drawRoundedRectPath(ctx, sx, topY, holeW, holeH, 3);
      ctx.fill();
      drawRoundedRectPath(ctx, sx, botY, holeW, holeH, 3);
      ctx.fill();
    }
    ctx.save();
    ctx.fillStyle = border.accentColor;
    ctx.globalAlpha = 0.78;
    ctx.font = `600 ${Math.max(10, Math.round(refDim * 0.015))}px ${getFontStack('mono')}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `${(info.filmStr || info.brandTag).toUpperCase()}  ▲ 24A`,
      drawX,
      Math.max(14, topY - 4)
    );
    ctx.textAlign = 'right';
    ctx.fillText('SAFETY FILM  25A ▲', drawX + drawW, Math.max(14, topY - 4));
    ctx.restore();
  }

  if (border.template === 'medium-format-120') {
    ctx.save();
    ctx.fillStyle = border.accentColor;
    ctx.globalAlpha = 0.85;
    ctx.font = `700 ${Math.max(10, Math.round(fsSub * 0.92))}px ${getFontStack('mono')}`;
    ctx.textBaseline = 'middle';
    const topMid = drawY * 0.52;
    ctx.textAlign = 'left';
    ctx.fillText(`◀ 12   ${(info.filmStr || info.brandTag).toUpperCase()} 120`, drawX, topMid);
    ctx.textAlign = 'center';
    ctx.fillText('•  •  •', canvasW * 0.5, topMid);
    ctx.textAlign = 'right';
    ctx.fillText('6×7  SAFETY FILM   12A ▶', drawX + drawW, topMid);
    ctx.restore();
  }

  if (border.template === 'slide-mount') {
    // Embossed cardboard outer frame line & corner registration marks
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = Math.max(1.5, Math.round(refDim * 0.002));
    const inset = Math.round(pad * 0.28);
    drawRoundedRectPath(ctx, inset, inset, canvasW - inset * 2, canvasH - inset * 2, 10);
    ctx.stroke();

    // Top stamped slide legend (Brand + Film Sim + Slide #)
    const topMid = drawY * 0.54;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = border.accentColor;
    ctx.font = `800 ${Math.round(fsBase * 0.92)}px ${getFontStack('mono')}`;
    ctx.textAlign = 'left';
    ctx.fillText(info.brandTag, drawX, topMid);

    if (info.filmStr) {
      ctx.fillStyle = border.textColor;
      ctx.globalAlpha = 0.78;
      ctx.font = `700 ${fsSub}px ${getFontStack('mono')}`;
      ctx.textAlign = 'center';
      ctx.fillText(info.filmStr.toUpperCase(), canvasW * 0.5, topMid);
    }

    ctx.fillStyle = border.textColor;
    ctx.globalAlpha = 0.65;
    ctx.font = `700 ${fsSub}px ${getFontStack('mono')}`;
    ctx.textAlign = 'right';
    ctx.fillText(info.dateStr ? `SLIDE · ${info.dateStr}` : '35MM TRANSPARENCY', drawX + drawW, topMid);
    ctx.restore();
  }

  // 2. Draw Photo with optional Drop Shadow, Darkroom Keyline, or Recessed Instant Film Bezel
  ctx.save();
  if (border.dropShadow && border.template !== 'instant-film' && border.template !== 'slide-mount') {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
    ctx.shadowBlur = Math.max(14, Math.round(refDim * 0.035));
    ctx.shadowOffsetY = Math.max(4, Math.round(refDim * 0.01));
    ctx.fillStyle = '#000';
    drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, border.cornerRadius);
    ctx.fill();
  }
  ctx.restore();

  // Darkroom black negative-carrier keyline around print
  if (border.template === 'darkroom-print') {
    const keyW = Math.max(4, Math.round(refDim * 0.008));
    ctx.fillStyle = '#141414';
    ctx.fillRect(drawX - keyW, drawY - keyW, drawW + keyW * 2, drawH + keyW * 2);
  }

  ctx.save();
  if (border.cornerRadius > 0) {
    drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, border.cornerRadius);
    ctx.clip();
  }
  ctx.drawImage(photoCanvas, drawX, drawY, drawW, drawH);

  // Instant Film & Slide Mount recessed inner window shadow (gives physical paper depth!)
  if (border.template === 'instant-film' || border.template === 'slide-mount') {
    const bevel = Math.max(2, Math.round(refDim * 0.004));
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = bevel * 2;
    drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, border.cornerRadius);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle hairline frame stroke on gallery / xpan / editorial
  if (border.template === 'gallery-mat' || border.template === 'editorial-split') {
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = Math.max(1, Math.round(refDim * 0.0015));
    drawRoundedRectPath(ctx, drawX, drawY, drawW, drawH, border.cornerRadius);
    ctx.stroke();
    ctx.restore();
  } else if (border.template === 'xpan-cinema') {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = Math.max(1, Math.round(refDim * 0.0015));
    ctx.strokeRect(drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  // 3. Draw EXIF Footer Typography
  const barTop = drawY + drawH;
  const barHeight = canvasH - barTop;
  const barMidY = barTop + barHeight * 0.5;

  ctx.save();
  ctx.fillStyle = border.textColor;
  ctx.textBaseline = 'middle';

  if (border.template === 'instant-film') {
    // Classic Polaroid / Instax wide bottom chin typography
    const centerX = canvasW * 0.5;
    ctx.textAlign = 'center';

    const captionText =
      border.customCaption.trim() ||
      (info.filmStr ? info.filmStr : border.showCamera ? info.cameraLine : info.brandTag);

    // Handwritten / italic editorial title centered on the thick chin
    ctx.fillStyle = border.textColor;
    ctx.font = `italic 600 ${Math.round(fsBase * 1.32)}px "Georgia", "Palatino Linotype", serif`;
    ctx.fillText(captionText, centerX, barMidY - fsSub * 1.05);

    // Subtle accent divider dot/rule
    const ruleW = Math.round(Math.min(drawW * 0.22, fsBase * 4.5));
    ctx.strokeStyle = border.accentColor;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1.5, Math.round(fsBase * 0.08));
    ctx.beginPath();
    ctx.moveTo(centerX - ruleW * 0.5, barMidY - fsSub * 0.1);
    ctx.lineTo(centerX + ruleW * 0.5, barMidY - fsSub * 0.1);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Camera + Lens line
    ctx.font = `600 ${Math.round(fsSub * 1.02)}px ${getFontStack('sans')}`;
    ctx.globalAlpha = 0.82;
    const gearParts = [
      border.showCamera ? info.cameraLine : '',
      border.showLens ? info.lensLine : '',
    ].filter(Boolean);
    if (gearParts.length) {
      ctx.fillText(gearParts.join('  ·  '), centerX, barMidY + fsSub * 0.85);
    }

    // Exposure triad + Date + Credit + Instagram
    ctx.font = `500 ${fsMicro}px ${getFontStack('mono')}`;
    ctx.globalAlpha = 0.62;
    const footParts = [
      info.exposureLine,
      border.customCaption.trim() && info.filmStr ? info.filmStr : '',
      info.dateStr,
      border.photographerName.trim() ? `© ${border.photographerName.trim()}` : '',
      info.instagramStr,
    ].filter(Boolean);
    ctx.fillText(footParts.join('   ·   '), centerX, barMidY + fsSub * 2.0);
  } else if (border.template === 'xpan-cinema') {
    const centerX = canvasW * 0.5;
    const leftX = drawX;
    const rightX = drawX + drawW;

    // Left: XPAN 65:24 badge + Camera & Lens
    ctx.textAlign = 'left';
    let lx = leftX;
    if (border.showBrandBadge) {
      const badgeTxt = border.photoCropAspect === '2.39:1' ? '2.39:1 SCOPE' : 'XPAN 65:24';
      ctx.font = `700 ${fsMicro}px ${getFontStack('mono')}`;
      const bw = ctx.measureText(badgeTxt).width + fsBase * 0.9;
      const bh = fsMicro * 1.95;
      ctx.strokeStyle = border.accentColor;
      ctx.lineWidth = Math.max(1.2, fsBase * 0.07);
      drawRoundedRectPath(ctx, lx, barMidY - bh * 0.5, bw, bh, 3);
      ctx.stroke();
      ctx.fillStyle = border.accentColor;
      ctx.textAlign = 'center';
      ctx.fillText(badgeTxt, lx + bw * 0.5, barMidY + 0.5);
      lx += bw + fsBase * 0.75;
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = border.textColor;
    ctx.font = `600 ${Math.round(fsBase * 0.92)}px ${fontStack}`;
    ctx.fillText(border.showCamera ? info.cameraLine : info.brandTag, lx, barMidY - fsSub * 0.62);

    ctx.globalAlpha = 0.66;
    ctx.font = `400 ${fsMicro}px ${fontStack}`;
    ctx.fillText(
      [border.showLens ? info.lensLine : '', info.filmStr].filter(Boolean).join('  //  '),
      lx,
      barMidY + fsSub * 0.72
    );
    ctx.globalAlpha = 1;

    // Right: Wide-spaced cinema exposure telemetry
    ctx.textAlign = 'right';
    ctx.fillStyle = border.textColor;
    ctx.font = `600 ${Math.round(fsBase * 0.85)}px ${fontStack}`;
    ctx.fillText(info.exposureLine, rightX, barMidY - fsSub * 0.62);

    ctx.globalAlpha = 0.62;
    ctx.font = `400 ${fsMicro}px ${fontStack}`;
    ctx.fillText(
      [
        info.dateStr,
        border.photographerName.trim() ? `© ${border.photographerName.trim()}` : '',
        info.instagramStr,
        border.customCaption.trim(),
      ]
        .filter(Boolean)
        .join('   ·   '),
      rightX,
      barMidY + fsSub * 0.72
    );
    void centerX;
  } else if (border.template === 'medium-format-120') {
    const midY = drawY + drawH + barHeight * 0.5;
    ctx.fillStyle = border.textColor;
    ctx.font = `700 ${Math.round(fsSub * 1.02)}px ${getFontStack('mono')}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      [border.showCamera ? info.cameraLine : '', border.showLens ? info.lensLine : '']
        .filter(Boolean)
        .join('  //  '),
      drawX,
      midY
    );
    ctx.textAlign = 'right';
    ctx.fillText([info.exposureLine, info.dateStr, info.instagramStr].filter(Boolean).join('   '), drawX + drawW, midY);
  } else if (border.template === 'slide-mount') {
    const centerX = canvasW * 0.5;
    ctx.textAlign = 'center';
    ctx.fillStyle = border.textColor;
    ctx.font = `700 ${Math.round(fsBase * 0.9)}px ${fontStack}`;
    const line1 = [border.showCamera ? info.cameraLine : '', border.showLens ? info.lensLine : '']
      .filter(Boolean)
      .join('  —  ');
    ctx.fillText(line1, centerX, barMidY - fsSub * 0.58);

    ctx.globalAlpha = 0.7;
    ctx.font = `500 ${fsMicro}px ${fontStack}`;
    ctx.fillText(
      [
        info.exposureLine,
        border.photographerName.trim() ? `© ${border.photographerName.trim()}` : '',
        info.instagramStr,
        border.customCaption.trim(),
      ]
        .filter(Boolean)
        .join('   ·   '),
      centerX,
      barMidY + fsSub * 0.72
    );
  } else if (border.template === 'darkroom-print') {
    // Minimalist bottom-right gallery edition signature + bottom-left film/title
    const leftX = drawX;
    const rightX = drawX + drawW;

    ctx.textAlign = 'left';
    ctx.fillStyle = border.textColor;
    ctx.font = `italic 600 ${Math.round(fsBase * 1.02)}px ${fontStack}`;
    const titleLeft = border.customCaption.trim() || info.filmStr || info.brandTag;
    ctx.fillText(titleLeft, leftX, barMidY - fsSub * 0.55);

    ctx.globalAlpha = 0.64;
    ctx.font = `400 ${fsMicro}px ${getFontStack('sans')}`;
    ctx.fillText(
      [border.showCamera ? info.cameraLine : '', border.showLens ? info.lensLine : ''].filter(Boolean).join('  ·  '),
      leftX,
      barMidY + fsSub * 0.75
    );
    ctx.globalAlpha = 1;

    ctx.textAlign = 'right';
    ctx.font = `500 ${fsSub}px ${getFontStack('mono')}`;
    ctx.fillText(info.exposureLine, rightX, barMidY - fsSub * 0.55);

    ctx.globalAlpha = 0.64;
    ctx.font = `italic 400 ${fsSub}px ${fontStack}`;
    ctx.fillText(
      [
        border.photographerName.trim() ? `${border.photographerName.trim()}` : '',
        info.instagramStr,
        info.dateStr,
      ]
        .filter(Boolean)
        .join('  ·  '),
      rightX,
      barMidY + fsSub * 0.75
    );
  } else if (border.template === 'editorial-split' || border.template === 'om-minimal-bar') {
    const leftX = drawX;
    const rightX = drawX + drawW;

    let textStartX = leftX;
    if (border.showBrandBadge) {
      ctx.fillStyle = border.accentColor;
      const pillW = Math.max(4, Math.round(fsBase * 0.2));
      const pillH = Math.round(fsBase * 2.15);
      ctx.fillRect(leftX, barMidY - pillH * 0.5, pillW, pillH);
      textStartX = leftX + pillW + Math.round(fsBase * 0.65);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = border.textColor;
    ctx.font = `700 ${fsBase}px ${fontStack}`;
    const primaryLeft = border.showCamera ? info.cameraLine : info.brandTag;
    ctx.fillText(primaryLeft, textStartX, barMidY - fsSub * 0.72);

    ctx.globalAlpha = 0.72;
    ctx.font = `400 ${fsSub}px ${fontStack}`;
    const secondaryParts = [
      border.showLens ? info.lensLine : '',
      info.filmStr ? `[${info.filmStr}]` : '',
    ].filter(Boolean);
    ctx.fillText(secondaryParts.join('  ·  '), textStartX, barMidY + fsSub * 0.78);
    ctx.globalAlpha = 1;

    ctx.textAlign = 'right';
    ctx.font = `600 ${Math.round(fsBase * 0.88)}px ${fontStack}`;
    ctx.fillText(info.exposureLine, rightX, barMidY - fsSub * 0.72);

    ctx.globalAlpha = 0.68;
    ctx.font = `400 ${fsMicro}px ${fontStack}`;
    const rightSub = [
      info.dateStr,
      border.photographerName.trim() ? `© ${border.photographerName.trim()}` : '',
      info.instagramStr,
      border.customCaption.trim(),
    ]
      .filter(Boolean)
      .join('   |   ');
    ctx.fillText(rightSub, rightX, barMidY + fsSub * 0.78);
  } else if (border.template === 'fujifilm-strip') {
    const leftX = drawX;
    const rightX = drawX + drawW;

    ctx.textAlign = 'left';
    if (border.showBrandBadge) {
      ctx.fillStyle = border.accentColor;
      ctx.font = `800 ${Math.round(fsBase * 0.84)}px ${fontStack}`;
      ctx.fillText(info.brandTag, leftX, barMidY - fsSub * 1.15);
    }
    ctx.fillStyle = border.textColor;
    ctx.font = `700 ${fsBase}px ${fontStack}`;
    if (border.showCamera) {
      ctx.fillText(info.cameraLine, leftX, barMidY + fsSub * 0.15);
    }
    if (border.showLens && info.lensLine) {
      ctx.globalAlpha = 0.68;
      ctx.font = `400 ${fsMicro}px ${fontStack}`;
      ctx.fillText(info.lensLine, leftX, barMidY + fsSub * 1.45);
      ctx.globalAlpha = 1;
    }

    if (info.filmStr) {
      ctx.font = `700 ${fsMicro}px ${fontStack}`;
      const label = info.filmStr.toUpperCase();
      const tw = ctx.measureText(label).width + fsBase * 1.1;
      const th = fsMicro * 1.85;
      const px = rightX - tw;
      const py = barMidY - fsSub * 1.55 - th * 0.5;
      ctx.save();
      ctx.strokeStyle = border.accentColor;
      ctx.lineWidth = Math.max(1.5, fsBase * 0.08);
      drawRoundedRectPath(ctx, px, py, tw, th, 4);
      ctx.stroke();
      ctx.fillStyle = border.accentColor;
      ctx.textAlign = 'center';
      ctx.fillText(label, px + tw * 0.5, py + th * 0.52);
      ctx.restore();
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = border.textColor;
    ctx.font = `600 ${Math.round(fsBase * 0.88)}px ${fontStack}`;
    ctx.fillText(info.exposureLine, rightX, barMidY + fsSub * 0.35);

    ctx.globalAlpha = 0.65;
    ctx.font = `400 ${fsMicro}px ${fontStack}`;
    const metaRight = [
      info.dateStr,
      border.photographerName.trim(),
      info.instagramStr,
      border.customCaption.trim(),
    ]
      .filter(Boolean)
      .join('  ·  ');
    ctx.fillText(metaRight, rightX, barMidY + fsSub * 1.58);
    ctx.globalAlpha = 1;
  } else if (border.template === 'film-contact') {
    const centerY = drawY + drawH + (canvasH - (drawY + drawH)) * 0.32;
    ctx.textAlign = 'left';
    ctx.fillStyle = border.textColor;
    ctx.font = `700 ${Math.round(fsSub * 1.05)}px ${fontStack}`;
    const leftStamp = [border.showCamera ? info.cameraLine : '', border.showLens ? info.lensLine : '']
      .filter(Boolean)
      .join('  //  ');
    ctx.fillText(leftStamp, drawX, centerY);

    ctx.textAlign = 'right';
    ctx.fillText([info.exposureLine, info.dateStr, info.instagramStr].filter(Boolean).join('   '), drawX + drawW, centerY);
  } else {
    // Gallery Mat & Ambient Blur — Centered Museum Typography
    const centerX = canvasW * 0.5;
    ctx.textAlign = 'center';

    let yCursor = barMidY - fsSub * 1.15;
    if (border.showBrandBadge) {
      ctx.fillStyle = border.accentColor;
      ctx.font = `700 ${fsMicro}px ${getFontStack('sans')}`;
      ctx.fillText(info.brandTag.split('').join(' '), centerX, yCursor);
      yCursor += fsBase * 1.15;
    }

    ctx.fillStyle = border.textColor;
    ctx.font = `600 ${fsBase}px ${fontStack}`;
    const headline = [border.showCamera ? info.cameraLine : '', border.showLens ? info.lensLine : '']
      .filter(Boolean)
      .join('  —  ');
    if (headline) {
      ctx.fillText(headline, centerX, yCursor);
      yCursor += fsSub * 1.35;
    }

    ctx.globalAlpha = 0.74;
    ctx.font = `400 ${fsSub}px ${fontStack}`;
    const subParts = [
      info.exposureLine,
      info.filmStr,
      info.dateStr,
      border.photographerName.trim() ? `© ${border.photographerName.trim()}` : '',
      info.instagramStr,
      border.customCaption.trim(),
    ].filter(Boolean);
    ctx.fillText(subParts.join('   ·   '), centerX, yCursor);
  }

  ctx.restore();
  return out;
}
