// Dibujo de fondos y elementos. El contexto ya viene transformado a coordenadas de página.
import { drawElement } from './elements.js';
import { itemBBox, rectsIntersect } from './geometry.js';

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

// Paso adaptativo: al alejar el zoom las líneas se espacian (nunca a menos de `minPx` en pantalla)
function adapt(step, s, minPx) {
  let st = step;
  while (st * s < minPx) st *= 2;
  return st;
}
function gridLines(ctx, R, step, color, width, s, minPx = 7) {
  const st = adapt(step, s, minPx);
  ctx.beginPath();
  for (let x = Math.ceil(R.x / st) * st; x <= R.x + R.w; x += st) { ctx.moveTo(x, R.y); ctx.lineTo(x, R.y + R.h); }
  for (let y = Math.ceil(R.y / st) * st; y <= R.y + R.h; y += st) { ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); }
  ctx.strokeStyle = color; ctx.lineWidth = Math.max(width, 0.7 / s); ctx.stroke();
}

function arrowHead(ctx, x, y, dir, size) {
  ctx.beginPath();
  if (dir === 'r') { ctx.moveTo(x, y); ctx.lineTo(x - size, y - size * 0.55); ctx.lineTo(x - size, y + size * 0.55); }
  if (dir === 'l') { ctx.moveTo(x, y); ctx.lineTo(x + size, y - size * 0.55); ctx.lineTo(x + size, y + size * 0.55); }
  if (dir === 'u') { ctx.moveTo(x, y); ctx.lineTo(x - size * 0.55, y + size); ctx.lineTo(x + size * 0.55, y + size); }
  ctx.closePath(); ctx.fill();
}

// Fondo infinito: se dibuja solo la parte visible R (coordenadas de página); s = escala en pantalla.
export function drawBackground(ctx, page, R, s) {
  R = R || { x: 0, y: 0, w: PAGE_W, h: PAGE_H };
  s = s || 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(R.x, R.y, R.w, R.h);
  const bg = page.bg || 'grid';
  ctx.lineCap = 'butt';
  if (bg === 'grid') gridLines(ctx, R, CELL, '#d3dde8', 1.4, s);
  else if (bg === 'mm') { if (10 * s >= 5) gridLines(ctx, R, 10, '#eef2f6', 0.8, s, 5); gridLines(ctx, R, CELL, '#cbd6e2', 1.5, s); }
  else if (bg === 'dots') {
    const st = adapt(CELL, s, 9), d = Math.max(4.4, 2 / s);
    ctx.fillStyle = '#a9b6c4';
    for (let x = Math.ceil(R.x / st) * st; x <= R.x + R.w; x += st)
      for (let y = Math.ceil(R.y / st) * st; y <= R.y + R.h; y += st) ctx.fillRect(x - d / 2, y - d / 2, d, d);
  } else if (bg === 'lines') {
    const st = adapt(60, s, 7);
    ctx.beginPath();
    for (let y = Math.ceil(R.y / st) * st; y <= R.y + R.h; y += st) { ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); }
    ctx.strokeStyle = '#c9d7ea'; ctx.lineWidth = Math.max(1.6, 0.7 / s); ctx.stroke();
    if (R.x <= 110 && R.x + R.w >= 110) { ctx.beginPath(); ctx.moveTo(110, R.y); ctx.lineTo(110, R.y + R.h); ctx.strokeStyle = '#f2a7a7'; ctx.lineWidth = Math.max(2, 0.8 / s); ctx.stroke(); }
  } else if (bg === 'cartesian') {
    gridLines(ctx, R, CELL, '#dde5ee', 1.3, s);
    const cx = PAGE_W / 2, cy = PAGE_H / 2, unit = page.unit || 1;
    const lw = Math.max(2.6, 1.2 / s);
    ctx.strokeStyle = '#334155'; ctx.fillStyle = '#334155'; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(R.x, cy); ctx.lineTo(R.x + R.w, cy); ctx.moveTo(cx, R.y + R.h); ctx.lineTo(cx, R.y); ctx.stroke();
    // marcas y números (cada cuántos cuadros según el zoom)
    let every = 2; while (every * CELL * s < 42) every *= every === 2 ? 2.5 : 2;
    const fs = Math.max(17, 11 / s);
    ctx.font = `${fs}px system-ui, sans-serif`; ctx.fillStyle = '#475569'; ctx.lineWidth = Math.max(2, 1 / s);
    const tk = Math.max(7, 4 / s);
    const i0 = Math.ceil((R.x - cx) / (CELL * every)), i1 = Math.floor((R.x + R.w - cx) / (CELL * every));
    const j0 = Math.ceil((cy - R.y - R.h) / (CELL * every)), j1 = Math.floor((cy - R.y) / (CELL * every));
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) { if (!i) continue; const x = cx + i * every * CELL; ctx.moveTo(x, cy - tk); ctx.lineTo(x, cy + tk); }
    for (let j = j0; j <= j1; j++) { if (!j) continue; const y = cy - j * every * CELL; ctx.moveTo(cx - tk, y); ctx.lineTo(cx + tk, y); }
    ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = i0; i <= i1; i++) if (i) ctx.fillText(fmtNum(i * every * unit), cx + i * every * CELL, cy + tk + 3 / s);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let j = j0; j <= j1; j++) if (j) ctx.fillText(fmtNum(j * every * unit), cx - tk - 3 / s, cy - j * every * CELL);
    ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('0', cx - 8, cy + 8);
    // etiquetas x, y en el borde visible
    ctx.font = `italic 600 ${Math.max(26, 14 / s)}px system-ui, sans-serif`; ctx.fillStyle = '#334155';
    if (cy > R.y && cy < R.y + R.h) { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('x', R.x + R.w - 70 / s, cy + 14 / s); }
    if (cx > R.x && cx < R.x + R.w) { ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('y', cx + 14 / s, R.y + 40 / s); }
  } else if (bg === 'numberline') {
    const y = PAGE_H / 2, unit = page.unit || 1;
    let step = 100; while (step * s < 34) step *= step / 100 === 2 ? 2.5 : 2;
    ctx.strokeStyle = '#1f2937'; ctx.fillStyle = '#1f2937'; ctx.lineWidth = Math.max(3, 1.2 / s);
    ctx.beginPath(); ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); ctx.stroke();
    ctx.font = `${Math.max(30, 12 / s)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const i0 = Math.ceil((R.x - PAGE_W / 2) / step), i1 = Math.floor((R.x + R.w - PAGE_W / 2) / step);
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) {
      const x = PAGE_W / 2 + i * step, big = i === 0;
      ctx.moveTo(x, y - (big ? 20 : 14)); ctx.lineTo(x, y + (big ? 20 : 14));
      if (step === 100) for (let k = 1; k < 4; k++) { const xm = x + k * 25; ctx.moveTo(xm, y - 6); ctx.lineTo(xm, y + 6); }
    }
    ctx.lineWidth = Math.max(2.4, 1 / s); ctx.stroke();
    for (let i = i0; i <= i1; i++) ctx.fillText(fmtNum(i * (step / 100) * unit), PAGE_W / 2 + i * step, y + 26);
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

const textFont = (size, bold) => `${bold ? '700' : '500'} ${size}px system-ui, -apple-system, Roboto, "Segoe UI", sans-serif`;
let mctx = null;
export function measureText(text, size, bold) {
  mctx = mctx || document.createElement('canvas').getContext('2d');
  mctx.font = textFont(size, bold);
  const lines = text.split('\n');
  return { w: Math.max(size * 0.5, ...lines.map(l => mctx.measureText(l).width)), h: lines.length * size * 1.25 };
}
function drawText(ctx, it) {
  ctx.save();
  ctx.translate(it.x, it.y);
  const k = it.w / it.baseW; ctx.scale(k, k);
  ctx.font = textFont(it.size, it.bold); ctx.fillStyle = it.color; ctx.textBaseline = 'top';
  it.text.split('\n').forEach((l, i) => ctx.fillText(l, 0, i * it.size * 1.25 + it.size * 0.1));
  ctx.restore();
}

export function drawItem(ctx, it, onImgLoad) {
  if (it.t === 's') return drawStroke(ctx, it);
  if (it.t === 'x') return drawText(ctx, it);
  if (it.t === 'e') return drawElement(ctx, it);
  if (it.t === 'i' || it.t === 'f') {
    const im = getImage(it.src, onImgLoad);
    if (im.complete && im.naturalWidth) ctx.drawImage(im, it.x, it.y, it.w, it.h);
    else { ctx.save(); ctx.strokeStyle = '#cbd5e1'; ctx.setLineDash([8, 6]); ctx.strokeRect(it.x, it.y, it.w, it.h); ctx.restore(); }
  }
}

// R: zona visible (para no dibujar lo que está fuera de la pantalla en un lienzo infinito)
export function drawPage(ctx, page, onImgLoad, R, s) {
  drawBackground(ctx, page, R, s);
  for (const it of page.items) {
    if (R && !rectsIntersect(itemBBox(it), R)) continue;
    drawItem(ctx, it, onImgLoad);
  }
}

// Miniatura de fondo para el menú
export function drawBgThumb(canvas, bgId) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const s = Math.max(w / PAGE_W, h / PAGE_H);
  ctx.setTransform(s, 0, 0, s, (w - PAGE_W * s) / 2, (h - PAGE_H * s) / 2);
  drawBackground(ctx, { bg: bgId, unit: 1 }, { x: 0, y: 0, w: PAGE_W, h: PAGE_H }, 1);
}
