// Elementos insertables y arrastrables: plano cartesiano (con gráficas), recta numérica,
// diagramas de Venn, círculo unitario y tabla. Todos viven en un rectángulo x, y, w, h.

import { fmtNum } from './render.js';

export const ELEMENTS = [
  { kind: 'plane', name: 'Plano cartesiano' },
  { kind: 'numberline', name: 'Recta numérica' },
  { kind: 'venn2', name: 'Venn de 2' },
  { kind: 'venn3', name: 'Venn de 3' },
  { kind: 'unitcircle', name: 'Círculo unitario' },
  { kind: 'table', name: 'Tabla de valores' },
];

export function newElement(kind, cx, cy, uid) {
  let e;
  if (kind === 'plane') e = { w: 900, h: 540, xmin: -10, xmax: 10, ymin: -6, ymax: 6, grid: true, graphs: [] };
  if (kind === 'numberline') e = { w: 1000, h: 140, min: -5, max: 5, step: 1 };
  if (kind === 'venn2') e = { w: 900, h: 540, labels: ['A', 'B'] };
  if (kind === 'venn3') e = { w: 820, h: 640, labels: ['A', 'B', 'C'] };
  if (kind === 'unitcircle') e = { w: 600, h: 600, mode: 'deg' };
  if (kind === 'table') e = { w: 520, h: 380, rows: 6, cols: 2, head: ['x', 'y'] };
  return { t: 'e', kind, id: uid(), x: cx - e.w / 2, y: cy - e.h / 2, ...e };
}

export function niceStep(range, target) {
  const raw = range / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

function arrow(ctx, x, y, ang, s) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-s, -s * 0.5); ctx.lineTo(-s, s * 0.5); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ---------------- Plano cartesiano ----------------
export function planeMap(e) {
  const sx = e.w / (e.xmax - e.xmin), sy = e.h / (e.ymax - e.ymin);
  return {
    X: (X) => e.x + (X - e.xmin) * sx,
    Y: (Y) => e.y + (e.ymax - Y) * sy,
    invX: (px) => e.xmin + (px - e.x) / sx,
    invY: (py) => e.ymax - (py - e.y) / sy,
  };
}

function drawPlane(ctx, e) {
  const k = e.w / 900;
  const m = planeMap(e);
  ctx.save();
  ctx.beginPath(); ctx.rect(e.x, e.y, e.w, e.h); ctx.clip();
  ctx.fillStyle = '#fff'; ctx.fillRect(e.x, e.y, e.w, e.h);
  const xr = e.xmax - e.xmin, yr = e.ymax - e.ymin;
  // cuadrícula
  if (e.grid !== false) {
    const gs = niceStep(Math.max(xr, yr), 26);
    ctx.beginPath();
    for (let X = Math.ceil(e.xmin / gs) * gs; X <= e.xmax; X += gs) { const px = m.X(X); ctx.moveTo(px, e.y); ctx.lineTo(px, e.y + e.h); }
    for (let Y = Math.ceil(e.ymin / gs) * gs; Y <= e.ymax; Y += gs) { const py = m.Y(Y); ctx.moveTo(e.x, py); ctx.lineTo(e.x + e.w, py); }
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.2 * k; ctx.stroke();
  }
  // ejes
  const ax = Math.min(Math.max(0, e.xmin), e.xmax), ay = Math.min(Math.max(0, e.ymin), e.ymax);
  const pxAxisY = m.Y(ay), pxAxisX = m.X(ax);
  ctx.strokeStyle = '#334155'; ctx.fillStyle = '#334155'; ctx.lineWidth = 2.4 * k;
  ctx.beginPath(); ctx.moveTo(e.x, pxAxisY); ctx.lineTo(e.x + e.w, pxAxisY); ctx.moveTo(pxAxisX, e.y + e.h); ctx.lineTo(pxAxisX, e.y); ctx.stroke();
  arrow(ctx, e.x + e.w - 2 * k, pxAxisY, 0, 18 * k); arrow(ctx, pxAxisX, e.y + 2 * k, -Math.PI / 2, 18 * k);
  // marcas y números
  const ls = niceStep(xr, 10), lsy = niceStep(yr, 7);
  ctx.font = `${17 * k}px system-ui, sans-serif`; ctx.fillStyle = '#475569'; ctx.lineWidth = 1.8 * k;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.beginPath();
  for (let X = Math.ceil(e.xmin / ls) * ls; X <= e.xmax - ls * 0.3; X += ls) {
    if (Math.abs(X) < ls * 1e-6) continue;
    const px = m.X(X); ctx.moveTo(px, pxAxisY - 6 * k); ctx.lineTo(px, pxAxisY + 6 * k);
    if (px > e.x + 10 * k) ctx.fillText(fmtNum(X), px, Math.min(pxAxisY + 9 * k, e.y + e.h - 22 * k));
  }
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let Y = Math.ceil(e.ymin / lsy) * lsy; Y <= e.ymax - lsy * 0.3; Y += lsy) {
    if (Math.abs(Y) < lsy * 1e-6) continue;
    const py = m.Y(Y); ctx.moveTo(pxAxisX - 6 * k, py); ctx.lineTo(pxAxisX + 6 * k, py);
    if (py < e.y + e.h - 10 * k) ctx.fillText(fmtNum(Y), Math.max(pxAxisX - 9 * k, e.x + 30 * k), py);
  }
  ctx.stroke();
  if (ax === 0 && ay === 0) { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('0', pxAxisX - 6 * k, pxAxisY + 6 * k); }
  ctx.font = `italic 600 ${22 * k}px system-ui, sans-serif`; ctx.fillStyle = '#334155';
  ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('x', e.x + e.w - 8 * k, pxAxisY - 8 * k);
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('y', pxAxisX + 10 * k, e.y + 6 * k);
  // gráficas
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const g of e.graphs || []) {
    ctx.strokeStyle = g.color; ctx.lineWidth = 3.4 * k;
    ctx.beginPath();
    if (g.mode === 'seg') {
      const s = g.segs;
      for (let i = 0; i < s.length; i += 4) { ctx.moveTo(m.X(s[i]), m.Y(s[i + 1])); ctx.lineTo(m.X(s[i + 2]), m.Y(s[i + 3])); }
    } else {
      for (const run of g.segs) {
        ctx.moveTo(m.X(run[0]), m.Y(run[1]));
        for (let i = 2; i < run.length; i += 2) ctx.lineTo(m.X(run[i]), m.Y(run[i + 1]));
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5 * k; ctx.strokeRect(e.x, e.y, e.w, e.h);
}

// Muestreo de y = f(x) en coordenadas matemáticas.
export function sampleExplicit(f, e, steps = 900) {
  const runs = []; let cur = [];
  const yr = e.ymax - e.ymin, lo = e.ymin - yr * 2, hi = e.ymax + yr * 2;
  const round = (v) => Math.round(v * 1e4) / 1e4;
  let prev = null;
  const flush = () => { if (cur.length >= 4) runs.push(cur); cur = []; };
  for (let i = 0; i <= steps; i++) {
    const X = e.xmin + (e.xmax - e.xmin) * i / steps;
    const Y = f({ x: X });
    if (!Number.isFinite(Y)) { flush(); prev = null; continue; }
    if (prev !== null && Math.abs(Y - prev) > yr * 1.2 && Math.sign(Y - (e.ymin + e.ymax) / 2) !== Math.sign(prev - (e.ymin + e.ymax) / 2)) flush();
    prev = Y;
    cur.push(round(X), round(Math.max(lo, Math.min(hi, Y))));
    if (Y < lo || Y > hi) { flush(); }
  }
  flush();
  return runs;
}

// Curvas implícitas F(x, y) = 0 con "marching squares".
export function sampleImplicit(F, e, n = 220) {
  const xr = e.xmax - e.xmin, yr = e.ymax - e.ymin;
  const nx = n, ny = Math.max(20, Math.round(n * yr / xr));
  const dx = xr / nx, dy = yr / ny;
  const val = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) val[j * (nx + 1) + i] = F({ x: e.xmin + i * dx, y: e.ymin + j * dy });
  const out = [];
  const round = (v) => Math.round(v * 1e4) / 1e4;
  const lerp = (a, b) => (a / (a - b));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = val[j * (nx + 1) + i], b = val[j * (nx + 1) + i + 1], c = val[(j + 1) * (nx + 1) + i + 1], d = val[(j + 1) * (nx + 1) + i];
    if (![a, b, c, d].every(Number.isFinite)) continue;
    const x0 = e.xmin + i * dx, y0 = e.ymin + j * dy;
    const pts = [];
    if ((a > 0) !== (b > 0)) pts.push([x0 + dx * lerp(a, b), y0]);
    if ((b > 0) !== (c > 0)) pts.push([x0 + dx, y0 + dy * lerp(b, c)]);
    if ((c > 0) !== (d > 0)) pts.push([x0 + dx * (1 - lerp(c, d)), y0 + dy]);
    if ((d > 0) !== (a > 0)) pts.push([x0, y0 + dy * (1 - lerp(d, a))]);
    if (pts.length < 2) continue;
    const maxC = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
    const pairs = pts.length === 4 ? [[pts[0], pts[1]], [pts[2], pts[3]]] : [[pts[0], pts[1]]];
    for (const [p, q] of pairs) {
      const mid = F({ x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 });
      if (!Number.isFinite(mid) || Math.abs(mid) > maxC) continue; // salto por asíntota, no es curva
      out.push(round(p[0]), round(p[1]), round(q[0]), round(q[1]));
    }
  }
  return out;
}

// ---------------- Otros elementos ----------------
function drawNumberLine(ctx, e) {
  const k = e.h / 140;
  const x0 = e.x + 40 * k, x1 = e.x + e.w - 40 * k, y = e.y + 62 * k;
  ctx.strokeStyle = '#1f2937'; ctx.fillStyle = '#1f2937'; ctx.lineWidth = 3 * k;
  ctx.beginPath(); ctx.moveTo(x0 - 20 * k, y); ctx.lineTo(x1 + 20 * k, y); ctx.stroke();
  arrow(ctx, x1 + 26 * k, y, 0, 22 * k); arrow(ctx, x0 - 26 * k, y, Math.PI, 22 * k);
  const n = Math.round((e.max - e.min) / e.step);
  if (n <= 0 || n > 200) return;
  ctx.lineWidth = 2.4 * k; ctx.font = `${26 * k}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const every = n > 24 ? Math.ceil(n / 24) : 1;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const v = e.min + i * e.step, px = x0 + (x1 - x0) * i / n, big = Math.abs(v) < 1e-9;
    ctx.moveTo(px, y - (big ? 18 : 12) * k); ctx.lineTo(px, y + (big ? 18 : 12) * k);
    if (i % every === 0) ctx.fillText(fmtNum(v), px, y + 22 * k);
  }
  ctx.stroke();
}

function drawVenn(ctx, e, three) {
  ctx.save(); ctx.translate(e.x, e.y);
  const bw = 1000, bh = three ? 780 : 600, k = e.w / bw;
  ctx.scale(k, e.h / bh);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, bw, bh);
  ctx.strokeStyle = '#334155'; ctx.lineWidth = 3; ctx.strokeRect(10, 10, bw - 20, bh - 20);
  ctx.fillStyle = '#334155'; ctx.font = 'italic 600 40px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText('U', 30, 24);
  const L = e.labels || [];
  const C = three
    ? [[400, 300, 210, '#2563eb', 170, 70], [600, 300, 210, '#dc2626', 830, 70], [500, 480, 210, '#16a34a', 760, 720]]
    : [[380, 300, 220, '#2563eb', 150, 70], [620, 300, 220, '#dc2626', 850, 70]];
  C.forEach(([x, y, r, col, lx, ly], i) => {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = col + '12'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 3.4; ctx.stroke();
    ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'italic 600 44px system-ui, sans-serif';
    ctx.fillText(L[i] || 'ABC'[i], lx, ly);
  });
  ctx.restore();
}

const UC = [
  [0, '0°', '0', '(1, 0)'], [30, '30°', 'π/6', '(√3/2, 1/2)'], [45, '45°', 'π/4', '(√2/2, √2/2)'], [60, '60°', 'π/3', '(1/2, √3/2)'],
  [90, '90°', 'π/2', '(0, 1)'], [120, '120°', '2π/3', '(−1/2, √3/2)'], [135, '135°', '3π/4', '(−√2/2, √2/2)'], [150, '150°', '5π/6', '(−√3/2, 1/2)'],
  [180, '180°', 'π', '(−1, 0)'], [210, '210°', '7π/6', '(−√3/2, −1/2)'], [225, '225°', '5π/4', '(−√2/2, −√2/2)'], [240, '240°', '4π/3', '(−1/2, −√3/2)'],
  [270, '270°', '3π/2', '(0, −1)'], [300, '300°', '5π/3', '(1/2, −√3/2)'], [315, '315°', '7π/4', '(√2/2, −√2/2)'], [330, '330°', '11π/6', '(√3/2, −1/2)'],
];
function drawUnitCircle(ctx, e) {
  ctx.save(); ctx.translate(e.x, e.y); const k = e.w / 600; ctx.scale(k, e.h / 600);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 600, 600);
  const cx = 300, cy = 300, r = e.mode === 'coords' ? 170 : 205;
  ctx.strokeStyle = '#334155'; ctx.fillStyle = '#334155'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(20, cy); ctx.lineTo(580, cy); ctx.moveTo(cx, 580); ctx.lineTo(cx, 20); ctx.stroke();
  arrow(ctx, 584, cy, 0, 16); arrow(ctx, cx, 16, -Math.PI / 2, 16);
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 3; ctx.stroke();
  ctx.font = e.mode === 'coords' ? '15px system-ui, sans-serif' : '19px system-ui, sans-serif';
  for (const [deg, d, rad, co] of UC) {
    const a = deg * Math.PI / 180, px = cx + r * Math.cos(a), py = cy - r * Math.sin(a);
    ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.stroke();
    ctx.fillStyle = '#dc2626'; ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
    const lab = e.mode === 'rad' ? rad : e.mode === 'coords' ? co : d;
    const lr = r + (e.mode === 'coords' ? 52 : 30);
    ctx.fillStyle = '#1f2937'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(lab, cx + lr * Math.cos(a), cy - lr * Math.sin(a));
  }
  ctx.restore();
}

function drawTable(ctx, e) {
  const rows = Math.max(1, e.rows | 0), cols = Math.max(1, e.cols | 0);
  const cw = e.w / cols, rh = e.h / rows, k = Math.min(cw / 200, rh / 60);
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.fillRect(e.x, e.y, e.w, e.h);
  ctx.fillStyle = '#e8eef8'; ctx.fillRect(e.x, e.y, e.w, rh);
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 2 * Math.max(0.6, k);
  ctx.beginPath();
  for (let i = 0; i <= cols; i++) { ctx.moveTo(e.x + i * cw, e.y); ctx.lineTo(e.x + i * cw, e.y + e.h); }
  for (let j = 0; j <= rows; j++) { ctx.moveTo(e.x, e.y + j * rh); ctx.lineTo(e.x + e.w, e.y + j * rh); }
  ctx.stroke();
  ctx.fillStyle = '#1e293b'; ctx.font = `italic 600 ${Math.max(12, rh * 0.45)}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i < cols; i++) if (e.head && e.head[i]) ctx.fillText(e.head[i], e.x + (i + 0.5) * cw, e.y + rh / 2);
  ctx.restore();
}

export function drawElement(ctx, e) {
  ctx.save();
  if (e.kind === 'plane') drawPlane(ctx, e);
  else if (e.kind === 'numberline') drawNumberLine(ctx, e);
  else if (e.kind === 'venn2') drawVenn(ctx, e, false);
  else if (e.kind === 'venn3') drawVenn(ctx, e, true);
  else if (e.kind === 'unitcircle') drawUnitCircle(ctx, e);
  else if (e.kind === 'table') drawTable(ctx, e);
  ctx.restore();
}

export function drawElementThumb(canvas, kind) {
  const ctx = canvas.getContext('2d');
  const e = newElement(kind, 0, 0, () => 'x');
  if (kind === 'plane') e.graphs = [{ color: '#dc2626', segs: sampleExplicit(({ x }) => 0.12 * x * x - 4, e) }];
  const s = Math.min(canvas.width / e.w, canvas.height / e.h) * 0.92;
  ctx.setTransform(s, 0, 0, s, canvas.width / 2, canvas.height / 2);
  drawElement(ctx, e);
}
