// Instrumentos de geometría: regla y transportador (objetos que se mueven y giran sobre la hoja)
// y el compás (herramienta). Su tamaño es fijo en pantalla; las marcas miden en unidades de la hoja.

import { CELL, fmtNum } from './render.js';

const D2R = Math.PI / 180;
export const inst = {
  ruler: null,       // { cx, cy (página), a (radianes) }
  prot: null,        // { cx, cy, a }
};

let A = null; // api: { toScreen, toWorld, s(), unit(), cw(), ch() }
export function initInstruments(api) { A = api; }

const rulerDims = () => ({ L: Math.min(620, A.cw() * 0.72), W: 58 });
const protR = () => Math.min(175, A.ch() * 0.42);

export function toggleInstrument(name, cx, cy) {
  if (inst[name]) { inst[name] = null; return false; }
  inst[name] = { cx, cy, a: 0 };
  return true;
}
export const anyInstrument = () => !!(inst.ruler || inst.prot);

// ---------- geometría en pantalla ----------
function frame(o) {
  const [x, y] = A.toScreen(o.cx, o.cy);
  return { x, y, ux: Math.cos(o.a), uy: Math.sin(o.a), nx: -Math.sin(o.a), ny: Math.cos(o.a) };
}
const dot = (ax, ay, bx, by) => ax * bx + ay * by;

// ¿Qué toca el dedo? 'ruler' | 'prot' | null (cuerpo del instrumento, para moverlo)
export function hitBody(sx, sy) {
  if (inst.prot) {
    const f = frame(inst.prot), R = protR();
    const dx = sx - f.x, dy = sy - f.y, d = Math.hypot(dx, dy);
    const side = dot(dx, dy, -f.nx, -f.ny);
    if (d <= R - 12 && d > 30 && side >= -8) return 'prot';
  }
  if (inst.ruler) {
    const f = frame(inst.ruler), { L, W } = rulerDims();
    const dx = sx - f.x, dy = sy - f.y;
    if (Math.abs(dot(dx, dy, f.ux, f.uy)) <= L / 2 && Math.abs(dot(dx, dy, f.nx, f.ny)) <= W / 2 - 6) return 'ruler';
  }
  return null;
}

// ¿El lápiz empieza junto a un borde guía? Devuelve el modo de trazo guiado.
export function guideAt(sx, sy) {
  if (inst.prot) {
    const f = frame(inst.prot), R = protR();
    const dx = sx - f.x, dy = sy - f.y, d = Math.hypot(dx, dy);
    if (d <= 30) return { kind: 'ray', f };
    const side = dot(dx, dy, -f.nx, -f.ny);
    if (d >= R - 12 && d <= R + 30 && side >= -20) return { kind: 'arc', f, r: Math.max(R + 4, d), a0: Math.atan2(dy, dx), acc: 0, last: Math.atan2(dy, dx) };
  }
  if (inst.ruler) {
    const f = frame(inst.ruler), { L, W } = rulerDims();
    const dx = sx - f.x, dy = sy - f.y;
    const along = dot(dx, dy, f.ux, f.uy), across = dot(dx, dy, f.nx, f.ny);
    if (Math.abs(along) <= L / 2 + 24) {
      for (const sg of [-1, 1]) {
        const out = sg * across - W / 2;
        if (out >= -6 && out <= 28) {
          const off = sg * (W / 2 + 3);
          return { kind: 'ruler', f, ox: f.x + f.nx * off, oy: f.y + f.ny * off, t0: along };
        }
      }
    }
  }
  return null;
}

// Puntos (pantalla) del trazo guiado según la posición actual del lápiz + etiqueta
export function guidedPath(g, sx, sy) {
  const s = A.s(), unit = A.unit();
  if (g.kind === 'ruler') {
    const t = dot(sx - g.f.x, sy - g.f.y, g.f.ux, g.f.uy);
    const p0 = [g.ox + g.f.ux * g.t0, g.oy + g.f.uy * g.t0], p1 = [g.ox + g.f.ux * t, g.oy + g.f.uy * t];
    const len = Math.abs(t - g.t0) / s / CELL * unit;
    return { pts: [...p0, ...p1], label: fmtNum(Math.round(len * 10) / 10), at: p1 };
  }
  if (g.kind === 'ray') {
    const dx = sx - g.f.x, dy = sy - g.f.y, d = Math.hypot(dx, dy);
    // ángulo medido desde la base del transportador hacia su lado curvo
    let ang = Math.atan2(dot(dx, dy, -g.f.nx, -g.f.ny), dot(dx, dy, g.f.ux, g.f.uy)) / D2R;
    if (ang < 0) ang += 360;
    const deg = Math.round(ang);
    const r = deg * D2R;
    const ex = g.f.x + (Math.cos(r) * g.f.ux - Math.sin(r) * g.f.nx) * d, ey = g.f.y + (Math.cos(r) * g.f.uy - Math.sin(r) * g.f.ny) * d;
    return { pts: [g.f.x, g.f.y, ex, ey], label: `${deg}°`, at: [ex, ey] };
  }
  if (g.kind === 'arc') {
    const a = Math.atan2(sy - g.f.y, sx - g.f.x);
    let da = a - g.last; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    g.acc += da; g.last = a;
    const n = Math.max(2, Math.ceil(Math.abs(g.acc) / (2 * D2R)));
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = g.a0 + g.acc * i / n; pts.push(g.f.x + Math.cos(t) * g.r, g.f.y + Math.sin(t) * g.r); }
    return { pts, label: `${Math.round(Math.abs(g.acc) / D2R)}°`, at: [pts[pts.length - 2], pts[pts.length - 1]] };
  }
  return null;
}

// ---------- mover y girar con los dedos ----------
let manip = null; // { which, ids: [id], pts: Map(id -> [x,y]), start: {cx,cy,a}, ref }
export function manipStart(which, id, sx, sy) {
  const o = inst[which];
  manip = { which, pts: new Map([[id, [sx, sy]]]), base: null };
  rebase(o);
}
function rebase(o) {
  const P = [...manip.pts.values()];
  const mx = P.reduce((a, p) => a + p[0], 0) / P.length, my = P.reduce((a, p) => a + p[1], 0) / P.length;
  const ang = P.length >= 2 ? Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) : 0;
  const [sx, sy] = A.toScreen(o.cx, o.cy);
  manip.base = { mx, my, ang, ox: sx - mx, oy: sy - my, a: o.a };
}
export function manipAdd(id, sx, sy) { if (!manip || manip.pts.size >= 2) return false; manip.pts.set(id, [sx, sy]); rebase(inst[manip.which]); return true; }
export function manipOwns(id) { return !!manip && manip.pts.has(id); }
export function manipActive() { return !!manip; }
export function manipMove(id, sx, sy) {
  if (!manip || !manip.pts.has(id)) return null;
  manip.pts.set(id, [sx, sy]);
  const o = inst[manip.which], b = manip.base, P = [...manip.pts.values()];
  const mx = P.reduce((a, p) => a + p[0], 0) / P.length, my = P.reduce((a, p) => a + p[1], 0) / P.length;
  let da = 0;
  if (P.length >= 2) da = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) - b.ang;
  // girar alrededor del punto medio de los dedos
  const c = Math.cos(da), s = Math.sin(da);
  const nx = mx + b.ox * c - b.oy * s, ny = my + b.ox * s + b.oy * c;
  [o.cx, o.cy] = A.toWorld(nx, ny);
  let a = b.a + da;
  // imán a 0°, 15°, 30°, 45°…
  const deg = a / D2R, snap = Math.round(deg / 15) * 15;
  if (Math.abs(deg - snap) < 2.5) a = snap * D2R;
  o.a = a;
  return P.length >= 2 ? `${((Math.round(-a / D2R) % 360) + 360) % 360}°` : null;
}
export function manipEnd(id) {
  if (!manip || !manip.pts.has(id)) return;
  manip.pts.delete(id);
  if (!manip.pts.size) manip = null; else rebase(inst[manip.which]);
}

// ---------- dibujo (coordenadas de pantalla) ----------
export function drawInstruments(c, rotLabel) {
  const s = A.s(), unit = A.unit();
  if (inst.ruler) {
    const f = frame(inst.ruler), { L, W } = rulerDims();
    c.save(); c.translate(f.x, f.y); c.rotate(inst.ruler.a);
    c.fillStyle = 'rgba(253, 230, 138, .82)'; c.strokeStyle = 'rgba(146, 102, 4, .85)'; c.lineWidth = 1.2;
    c.beginPath(); c.roundRect ? c.roundRect(-L / 2, -W / 2, L, W, 6) : c.rect(-L / 2, -W / 2, L, W); c.fill(); c.stroke();
    // marcas en unidades de la hoja (1 cuadro = 1 unidad)
    const cellPx = CELL * s;
    let every = 1; while (cellPx * every < 26) every *= every === 1 ? 2 : every === 2 ? 2.5 : 2;
    const minor = cellPx / 5 >= 5 ? cellPx / 5 : cellPx / every >= 10 ? cellPx : 0;
    c.strokeStyle = '#78350f'; c.fillStyle = '#78350f'; c.font = '600 10.5px system-ui'; c.textAlign = 'center'; c.textBaseline = 'top';
    c.beginPath();
    const x0 = -L / 2 + 8;
    if (minor) for (let x = 0; x0 + x <= L / 2 - 4; x += minor) { c.moveTo(x0 + x, -W / 2); c.lineTo(x0 + x, -W / 2 + 7); c.moveTo(x0 + x, W / 2); c.lineTo(x0 + x, W / 2 - 7); }
    for (let i = 0, x = 0; x0 + x <= L / 2 - 4; i += every, x = i * cellPx) {
      c.moveTo(x0 + x, -W / 2); c.lineTo(x0 + x, -W / 2 + 14); c.moveTo(x0 + x, W / 2); c.lineTo(x0 + x, W / 2 - 14);
      c.fillText(fmtNum(i * unit), x0 + x, -W / 2 + 15);
    }
    c.lineWidth = 1; c.stroke();
    c.restore();
  }
  if (inst.prot) {
    const f = frame(inst.prot), R = protR();
    c.save(); c.translate(f.x, f.y); c.rotate(inst.prot.a);
    c.fillStyle = 'rgba(191, 219, 254, .72)'; c.strokeStyle = 'rgba(30, 64, 175, .85)'; c.lineWidth = 1.3;
    c.beginPath(); c.moveTo(-R, 0); c.arc(0, 0, R, Math.PI, 2 * Math.PI); c.closePath(); c.fill(); c.stroke();
    c.beginPath();
    for (let d = 0; d <= 180; d++) {
      const t = Math.PI + d * D2R, len = d % 10 === 0 ? 14 : d % 5 === 0 ? 9 : 5;
      c.moveTo(Math.cos(t) * R, Math.sin(t) * R); c.lineTo(Math.cos(t) * (R - len), Math.sin(t) * (R - len));
    }
    c.strokeStyle = '#1e3a8a'; c.lineWidth = 0.9; c.stroke();
    c.fillStyle = '#1e3a8a'; c.font = '600 10px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let d = 0; d <= 180; d += 10) {
      const t = -d * D2R; // 0° a la derecha, crece hacia la izquierda por arriba
      c.fillText(String(d), Math.cos(t) * (R - 24), Math.sin(t) * (R - 24));
    }
    // centro
    c.strokeStyle = '#1e3a8a'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(-10, 0); c.lineTo(10, 0); c.moveTo(0, -10); c.lineTo(0, 2); c.stroke();
    c.beginPath(); c.arc(0, 0, 3, 0, Math.PI * 2); c.stroke();
    c.restore();
  }
  if (rotLabel) badge(c, rotLabel, A.cw() / 2, 28);
}

export function badge(c, text, x, y) {
  c.save();
  c.font = '700 14px system-ui'; const w = c.measureText(text).width + 16;
  c.fillStyle = 'rgba(17,24,39,.88)';
  c.beginPath(); c.roundRect ? c.roundRect(x - w / 2, y - 13, w, 26, 13) : c.rect(x - w / 2, y - 13, w, 26); c.fill();
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, x, y + 1);
  c.restore();
}

// ---------- compás ----------
// Toca el centro, arrastra para el radio. Si sueltas: circunferencia completa.
// Si te quedas quieto medio segundo: entras en "arco" y trazas solo el arco que recorras.
export function compassPath(cp) {
  const { cx, cy, r } = cp;
  if (cp.arc) {
    const n = Math.max(2, Math.ceil(Math.abs(cp.acc) / (2 * D2R)));
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = cp.a0 + cp.acc * i / n; pts.push(cx + Math.cos(t) * r, cy + Math.sin(t) * r); }
    return pts;
  }
  const pts = [];
  for (let i = 0; i <= 120; i++) { const t = i / 120 * Math.PI * 2; pts.push(cx + Math.cos(t) * r, cy + Math.sin(t) * r); }
  return pts;
}
