// Utilidades geométricas: cajas, distancias, simplificación y reconocimiento de formas.
// Los puntos se guardan como arreglos planos [x0, y0, x1, y1, ...] en coordenadas de página.

export function bboxOfPts(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const bbCache = new WeakMap();
export function itemBBox(it) {
  let b = bbCache.get(it);
  if (b) return b;
  if (it.t === 's') {
    const r = bboxOfPts(it.pts), m = it.w / 2;
    b = { x: r.x - m, y: r.y - m, w: r.w + it.w, h: r.h + it.w };
  } else {
    b = { x: it.x, y: it.y, w: it.w, h: it.h };
  }
  bbCache.set(it, b);
  return b;
}

export function unionBBox(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    const b = itemBBox(it);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function rectsIntersect(a, b) {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px, cy = ay + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

export function distToStroke(px, py, pts) {
  if (pts.length === 2) return Math.hypot(px - pts[0], py - pts[1]);
  let best = Infinity;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const d = distToSeg(px, py, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
    if (d < best) best = d;
  }
  return best;
}

export function pathLength(pts) {
  let L = 0;
  for (let i = 0; i < pts.length - 2; i += 2) L += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  return L;
}

// Inserta puntos intermedios para que ningún segmento supere `maxSeg`.
export function densify(pts, maxSeg) {
  if (pts.length < 4) return pts.slice();
  const out = [pts[0], pts[1]];
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / maxSeg);
    for (let k = 1; k <= n; k++) out.push(ax + (bx - ax) * k / n, ay + (by - ay) * k / n);
  }
  return out;
}

// Borrado parcial: devuelve los tramos del trazo que quedan fuera del círculo (cx, cy, r).
// null si el círculo no toca el trazo.
export function eraseFromStroke(pts, cx, cy, r) {
  const d = densify(pts, Math.max(1, r / 3));
  let touched = false;
  const runs = [];
  let cur = [];
  for (let i = 0; i < d.length; i += 2) {
    const inside = Math.hypot(d[i] - cx, d[i + 1] - cy) <= r;
    if (inside) {
      touched = true;
      if (cur.length >= 4) runs.push(cur);
      cur = [];
    } else cur.push(d[i], d[i + 1]);
  }
  if (cur.length >= 4) runs.push(cur);
  if (!touched) return null;
  return runs;
}

// Ramer–Douglas–Peucker sobre polilínea abierta.
export function rdp(pts, eps) {
  const n = pts.length / 2;
  if (n < 3) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[2 * i], pts[2 * i + 1], pts[2 * a], pts[2 * a + 1], pts[2 * b], pts[2 * b + 1]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

function angleDeg(ax, ay, bx, by, cx, cy) {
  // ángulo interior en b
  const v1x = ax - bx, v1y = ay - by, v2x = cx - bx, v2y = cy - by;
  const c = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
  return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
}

function snapAngle(x0, y0, x1, y1) {
  const a = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI;
  const L = Math.hypot(x1 - x0, y1 - y0);
  for (const target of [0, 90, 180, -90, -180, 45, 135, -45, -135]) {
    if (Math.abs(a - target) < 5) {
      const r = target * Math.PI / 180;
      return [x0, y0, x0 + Math.cos(r) * L, y0 + Math.sin(r) * L];
    }
  }
  return [x0, y0, x1, y1];
}

function ellipsePts(cx, cy, rx, ry, n = 72) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    out.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t));
  }
  return out;
}

// Intenta convertir un trazo a mano alzada en una forma limpia.
// Devuelve { kind, pts } o null.
export function recognizeShape(pts) {
  const n = pts.length / 2;
  if (n < 4) return null;
  const L = pathLength(pts);
  const bb = bboxOfPts(pts);
  const diag = Math.hypot(bb.w, bb.h);
  if (L < 25 || diag < 18) return null;
  const sx = pts[0], sy = pts[1], ex = pts[pts.length - 2], ey = pts[pts.length - 1];
  const gap = Math.hypot(ex - sx, ey - sy);

  // Línea recta
  const chord = gap;
  if (chord > 0.85 * L) {
    let maxDev = 0;
    for (let i = 0; i < pts.length; i += 2) maxDev = Math.max(maxDev, distToSeg(pts[i], pts[i + 1], sx, sy, ex, ey));
    if (maxDev < Math.max(6, 0.07 * chord)) return { kind: 'line', pts: snapAngle(sx, sy, ex, ey) };
  }

  const closed = gap < Math.max(0.2 * L, 15) && L > 2.2 * Math.max(bb.w, bb.h);
  if (!closed) return null;

  // Elipse / círculo (alineada a los ejes)
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2, rx = bb.w / 2, ry = bb.h / 2;
  if (rx > 4 && ry > 4) {
    let err = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const u = (pts[i] - cx) / rx, v = (pts[i + 1] - cy) / ry;
      err += Math.abs(Math.sqrt(u * u + v * v) - 1);
    }
    err /= n;
    if (err < 0.09) {
      if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) {
        const r = (rx + ry) / 2;
        return { kind: 'circle', pts: ellipsePts(cx, cy, r, r) };
      }
      return { kind: 'ellipse', pts: ellipsePts(cx, cy, rx, ry) };
    }
  }

  // Polígonos (triángulo, cuadrilátero, hasta hexágono)
  const closedPts = pts.concat([sx, sy]);
  let simp = rdp(closedPts, Math.max(5, 0.07 * diag));
  let v = [];
  for (let i = 0; i < simp.length - 2; i += 2) v.push([simp[i], simp[i + 1]]);
  // quita vértices casi rectos o lados diminutos (iterativo)
  let changed = true;
  while (changed && v.length > 3) {
    changed = false;
    for (let i = 0; i < v.length; i++) {
      const a = v[(i - 1 + v.length) % v.length], b = v[i], c = v[(i + 1) % v.length];
      const ang = angleDeg(a[0], a[1], b[0], b[1], c[0], c[1]);
      const side = Math.min(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(c[0] - b[0], c[1] - b[1]));
      if (ang > 155 || side < 0.08 * L) { v.splice(i, 1); changed = true; break; }
    }
  }
  if (v.length < 3 || v.length > 6) return null;

  if (v.length === 4) {
    // ¿rectángulo alineado a los ejes?
    let rightish = true, axisAligned = true;
    for (let i = 0; i < 4; i++) {
      const a = v[(i + 3) % 4], b = v[i], c = v[(i + 1) % 4];
      if (Math.abs(angleDeg(a[0], a[1], b[0], b[1], c[0], c[1]) - 90) > 18) rightish = false;
      const dx = Math.abs(c[0] - b[0]), dy = Math.abs(c[1] - b[1]);
      const off = Math.atan2(Math.min(dx, dy), Math.max(dx, dy)) * 180 / Math.PI;
      if (off > 12) axisAligned = false;
    }
    if (rightish && axisAligned) {
      const xs = v.map(p => p[0]).sort((a, b) => a - b), ys = v.map(p => p[1]).sort((a, b) => a - b);
      const x0 = (xs[0] + xs[1]) / 2, x1 = (xs[2] + xs[3]) / 2, y0 = (ys[0] + ys[1]) / 2, y1 = (ys[2] + ys[3]) / 2;
      return { kind: 'rect', pts: [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0] };
    }
  }
  const out = [];
  for (const p of v) out.push(p[0], p[1]);
  out.push(v[0][0], v[0][1]);
  return { kind: 'polygon', pts: out };
}

export function translatePts(pts, dx, dy) {
  const o = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) { o[i] = pts[i] + dx; o[i + 1] = pts[i + 1] + dy; }
  return o;
}

export function scalePts(pts, ox, oy, s) {
  const o = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) { o[i] = ox + (pts[i] - ox) * s; o[i + 1] = oy + (pts[i + 1] - oy) * s; }
  return o;
}

export function roundPts(pts) {
  return pts.map(v => Math.round(v * 10) / 10);
}
