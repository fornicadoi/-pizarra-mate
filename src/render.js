// Dibujo de fondos y elementos. El contexto ya viene transformado a coordenadas de página.
import { drawElement } from './elements.js';

export const PAGE_W = 2000, PAGE_H = 900, CELL = 50;

export const BACKGROUNDS = [
  { id: 'grid', name: 'Cuadrícula' },
  { id: 'mm', name: 'Milimetrado' },
  { id: 'dots', name: 'Puntos' },
  { id: 'lines', name: 'Renglones' },
  { id: 'cartesian', name: 'Plano cartesiano' },
  { id: 'numberline', name: 'Recta numérica' },
  { id: 'venn2', name: 'Venn (2)' },
  { id: 'venn3', name: 'Venn (3)' },
  { id: 'blank', name: 'Blanco' },
];

export function fmtNum(v) {
  const r = Math.round(v * 1000) / 1000;
  return String(r).replace('.', ',').replace('-', '−');
}

// Conversión entre coordenadas matemáticas del plano cartesiano y la página.
export function cartesian(page) {
  const unit = page.unit || 1;
  const ox = PAGE_W / 2, oy = PAGE_H / 2;
  return {
    unit,
    toWorld: (X, Y) => [ox + (X / unit) * CELL, oy - (Y / unit) * CELL],
    xMin: -(ox / CELL) * unit, xMax: (ox / CELL) * unit,
  };
}

function hLines(ctx, step, color, width, x0 = 0, x1 = PAGE_W) {
  ctx.beginPath();
  for (let y = step; y < PAGE_H; y += step) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}
function vLines(ctx, step, color, width) {
  ctx.beginPath();
  for (let x = step; x < PAGE_W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, PAGE_H); }
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}
function gridLines(ctx, step, color, width) { hLines(ctx, step, color, width); vLines(ctx, step, color, width); }

function arrowHead(ctx, x, y, dir, size) {
  ctx.beginPath();
  if (dir === 'r') { ctx.moveTo(x, y); ctx.lineTo(x - size, y - size * 0.55); ctx.lineTo(x - size, y + size * 0.55); }
  if (dir === 'l') { ctx.moveTo(x, y); ctx.lineTo(x + size, y - size * 0.55); ctx.lineTo(x + size, y + size * 0.55); }
  if (dir === 'u') { ctx.moveTo(x, y); ctx.lineTo(x - size * 0.55, y + size); ctx.lineTo(x + size * 0.55, y + size); }
  ctx.closePath(); ctx.fill();
}

export function drawBackground(ctx, page) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  const bg = page.bg || 'grid';
  ctx.lineCap = 'butt';
  if (bg === 'grid') gridLines(ctx, CELL, '#d3dde8', 1.4);
  else if (bg === 'mm') { gridLines(ctx, 10, '#eef2f6', 0.8); gridLines(ctx, CELL, '#cbd6e2', 1.5); }
  else if (bg === 'dots') {
    ctx.fillStyle = '#a9b6c4';
    for (let x = CELL; x < PAGE_W; x += CELL) for (let y = CELL; y < PAGE_H; y += CELL) {
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill();
    }
  } else if (bg === 'lines') {
    hLines(ctx, 60, '#c9d7ea', 1.6);
    ctx.beginPath(); ctx.moveTo(110, 0); ctx.lineTo(110, PAGE_H); ctx.strokeStyle = '#f2a7a7'; ctx.lineWidth = 2; ctx.stroke();
  } else if (bg === 'cartesian') {
    gridLines(ctx, CELL, '#dde5ee', 1.3);
    const cx = PAGE_W / 2, cy = PAGE_H / 2, unit = page.unit || 1;
    ctx.strokeStyle = '#334155'; ctx.fillStyle = '#334155'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(8, cy); ctx.lineTo(PAGE_W - 8, cy); ctx.moveTo(cx, PAGE_H - 8); ctx.lineTo(cx, 8); ctx.stroke();
    arrowHead(ctx, PAGE_W - 4, cy, 'r', 22); arrowHead(ctx, cx, 4, 'u', 22);
    ctx.font = 'italic 600 26px system-ui, sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('x', PAGE_W - 12, cy + 14);
    ctx.textAlign = 'left'; ctx.fillText('y', cx + 14, 6);
    ctx.font = '17px system-ui, sans-serif'; ctx.fillStyle = '#475569'; ctx.lineWidth = 2;
    const nx = Math.floor(cx / CELL) - 1, ny = Math.floor(cy / CELL) - 1;
    ctx.beginPath();
    for (let i = -nx; i <= nx; i++) { if (!i) continue; const x = cx + i * CELL; ctx.moveTo(x, cy - 7); ctx.lineTo(x, cy + 7); }
    for (let j = -ny; j <= ny; j++) { if (!j) continue; const y = cy - j * CELL; ctx.moveTo(cx - 7, y); ctx.lineTo(cx + 7, y); }
    ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = -nx; i <= nx; i++) if (i && i % 2 === 0) ctx.fillText(fmtNum(i * unit), cx + i * CELL, cy + 10);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let j = -ny; j <= ny; j++) if (j && j % 2 === 0) ctx.fillText(fmtNum(j * unit), cx - 10, cy - j * CELL);
    ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('0', cx - 8, cy + 8);
  } else if (bg === 'numberline') {
    const y = PAGE_H / 2, x0 = 70, x1 = PAGE_W - 70, step = 100;
    ctx.strokeStyle = '#1f2937'; ctx.fillStyle = '#1f2937'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    arrowHead(ctx, x1 + 6, y, 'r', 26); arrowHead(ctx, x0 - 6, y, 'l', 26);
    ctx.font = '30px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.beginPath();
    for (let i = -9; i <= 9; i++) {
      const x = PAGE_W / 2 + i * step;
      ctx.moveTo(x, y - (i ? 14 : 20)); ctx.lineTo(x, y + (i ? 14 : 20));
      for (let k = 1; k < 4 && i < 9; k++) { const xm = x + k * step / 4; ctx.moveTo(xm, y - 6); ctx.lineTo(xm, y + 6); }
    }
    ctx.lineWidth = 2.4; ctx.stroke();
    for (let i = -9; i <= 9; i++) ctx.fillText(fmtNum(i * (page.unit || 1)), PAGE_W / 2 + i * step, y + 26);
  } else if (bg === 'venn2' || bg === 'venn3') {
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 3;
    ctx.strokeRect(160, 70, PAGE_W - 320, PAGE_H - 140);
    ctx.fillStyle = '#334155'; ctx.font = 'italic 600 40px system-ui, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('U', 180, 82);
    // [cx, cy, r, etiqueta, color, xEtiqueta, yEtiqueta]
    const circles = bg === 'venn2'
      ? [[820, 450, 290, 'A', '#2563eb', 560, 215], [1180, 450, 290, 'B', '#dc2626', 1440, 215]]
      : [[870, 355, 220, 'A', '#2563eb', 625, 170], [1130, 355, 220, 'B', '#dc2626', 1375, 170],
         [1000, 580, 220, 'C', '#16a34a', 1255, 740]];
    for (const [x, y, r, label, col, lx, ly] of circles) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = col + '0f'; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 3.2; ctx.stroke();
      ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly);
    }
  }
}

// ---------- Elementos ----------

const pathCache = new WeakMap();
function strokePath(it) {
  let p = pathCache.get(it);
  if (p) return p;
  p = new Path2D();
  const pts = it.pts;
  if (pts.length === 2) {
    p.arc(pts[0], pts[1], it.w / 2, 0, Math.PI * 2);
    p.dot = true;
  } else if (it.k || pts.length < 6) {
    p.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  } else {
    p.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length - 2; i += 2) {
      const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
      p.quadraticCurveTo(pts[i], pts[i + 1], mx, my);
    }
    p.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  }
  pathCache.set(it, p);
  return p;
}

export function drawStroke(ctx, it) {
  const p = strokePath(it);
  ctx.save();
  if (it.hl) { ctx.globalAlpha = 0.38; ctx.globalCompositeOperation = 'multiply'; }
  if (p.dot) { ctx.fillStyle = it.color; ctx.fill(p); }
  else {
    ctx.strokeStyle = it.color; ctx.lineWidth = it.w;
    ctx.lineCap = it.hl ? 'butt' : 'round'; ctx.lineJoin = 'round';
    if (it.dash) ctx.setLineDash([Math.max(9, it.w * 3), Math.max(9, it.w * 3)]);
    ctx.stroke(p);
  }
  ctx.restore();
}

// Trazo en curso (puntos sin congelar) con cola predicha opcional.
export function drawLiveStroke(ctx, pts, style, predicted) {
  if (!pts.length) return;
  ctx.save();
  if (style.hl) ctx.globalAlpha = 0.38;
  ctx.strokeStyle = style.color; ctx.fillStyle = style.color;
  ctx.lineWidth = style.w; ctx.lineCap = style.hl ? 'butt' : 'round'; ctx.lineJoin = 'round';
  if (style.dash) ctx.setLineDash([Math.max(9, style.w * 3), Math.max(9, style.w * 3)]);
  if (pts.length === 2) { ctx.beginPath(); ctx.arc(pts[0], pts[1], style.w / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
  ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
  if (style.k) for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  else {
    for (let i = 2; i < pts.length - 2; i += 2) {
      ctx.quadraticCurveTo(pts[i], pts[i + 1], (pts[i] + pts[i + 2]) / 2, (pts[i + 1] + pts[i + 3]) / 2);
    }
    ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  }
  if (predicted && predicted.length) for (let i = 0; i < predicted.length; i += 2) ctx.lineTo(predicted[i], predicted[i + 1]);
  ctx.stroke();
  ctx.restore();
}

const imgCache = new Map();
export function getImage(src, onload) {
  let im = imgCache.get(src);
  if (!im) {
    im = new Image();
    im.decoding = 'async';
    im.onload = () => onload && onload();
    im.src = src;
    imgCache.set(src, im);
  }
  return im;
}

export function drawItem(ctx, it, onImgLoad) {
  if (it.t === 's') return drawStroke(ctx, it);
  if (it.t === 'e') return drawElement(ctx, it);
  if (it.t === 'i' || it.t === 'f') {
    const im = getImage(it.src, onImgLoad);
    if (im.complete && im.naturalWidth) ctx.drawImage(im, it.x, it.y, it.w, it.h);
    else { ctx.save(); ctx.strokeStyle = '#cbd5e1'; ctx.setLineDash([8, 6]); ctx.strokeRect(it.x, it.y, it.w, it.h); ctx.restore(); }
  }
}

export function drawPage(ctx, page, onImgLoad) {
  drawBackground(ctx, page);
  for (const it of page.items) drawItem(ctx, it, onImgLoad);
}

// Miniatura de fondo para el menú
export function drawBgThumb(canvas, bgId) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const s = Math.max(w / PAGE_W, h / PAGE_H);
  ctx.setTransform(s, 0, 0, s, (w - PAGE_W * s) / 2, (h - PAGE_H * s) / 2);
  drawBackground(ctx, { bg: bgId, unit: 1 });
}
