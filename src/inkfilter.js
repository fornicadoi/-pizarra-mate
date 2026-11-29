// Motor de precisión del trazo para lápices capacitivos universales.
//
// Cadena por cada muestra:  crudo -> desfase por zona (3x3) -> corrección de linealidad
// (error periódico de los electrodos, causa del zigzag en diagonales) -> filtro One Euro (en vivo).
// Al levantar el lápiz: suavizado gaussiano sin retraso que respeta las esquinas.

// ---------------- Desfase por zonas ----------------
// grid: { fx: [3], fy: [3], dx: [9], dy: [9] } en fracciones de la pantalla.
export function offsetAt(calib, x, y, W, H) {
  const g = calib && calib.grid;
  if (!g) return [calib ? calib.offX || 0 : 0, calib ? calib.offY || 0 : 0];
  const u = x / W, v = y / H;
  const seg = (arr, t) => {
    if (t <= arr[0]) return [0, 0];
    if (t >= arr[2]) return [1, 1];
    const i = t < arr[1] ? 0 : 1;
    return [i, (t - arr[i]) / (arr[i + 1] - arr[i])];
  };
  const [i, a] = seg(g.fx, u), [j, b] = seg(g.fy, v);
  const at = (arr, ii, jj) => arr[jj * 3 + ii];
  const i2 = Math.min(2, i + 1), j2 = Math.min(2, j + 1);
  const lerp2 = (arr) => {
    const top = at(arr, i, j) * (1 - a) + at(arr, i2, j) * a;
    const bot = at(arr, i, j2) * (1 - a) + at(arr, i2, j2) * a;
    return top * (1 - b) + bot * b;
  };
  return [lerp2(g.dx), lerp2(g.dy)];
}

// ---------------- Linealidad (modelo periódico separable) ----------------
// ex(x) = Σ a_k cos(2πkx/px) + b_k sin(2πkx/px) ; ey(y) igual con py.
const K = 2;
function basisX(x, p, out, o) {
  for (let k = 1; k <= K; k++) { const w = 2 * Math.PI * k * x / p; out[o++] = Math.cos(w); out[o++] = Math.sin(w); }
  return o;
}
export function linError(model, x, y) {
  if (!model || !model.on) return [0, 0];
  let ex = 0, ey = 0;
  for (let k = 1; k <= K; k++) {
    const wx = 2 * Math.PI * k * x / model.px, wy = 2 * Math.PI * k * y / model.py;
    ex += model.ax[2 * k - 2] * Math.cos(wx) + model.ax[2 * k - 1] * Math.sin(wx);
    ey += model.ay[2 * k - 2] * Math.cos(wy) + model.ay[2 * k - 1] * Math.sin(wy);
  }
  return [ex, ey];
}

// Corrige una muestra cruda (coordenadas de pantalla en px CSS).
export function correct(calib, x, y, W, H) {
  const [ex, ey] = linError(calib && calib.model, x, y);
  const [ox, oy] = offsetAt(calib, x, y, W, H);
  return [x - ex + ox, y - ey + oy];
}

// ---------------- Filtro One Euro ----------------
function alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
export class OneEuro {
  constructor(minCutoff = 2, beta = 0.02, dCutoff = 1.2) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.reset(); }
  reset() { this.t = null; this.x = this.y = this.dx = this.dy = 0; }
  filter(x, y, tMs) {
    if (this.t === null) { this.t = tMs; this.x = x; this.y = y; this.dx = this.dy = 0; return [x, y]; }
    const dt = Math.max(0.001, (tMs - this.t) / 1000); this.t = tMs;
    const ad = alpha(this.dCutoff, dt);
    this.dx = ad * ((x - this.x) / dt) + (1 - ad) * this.dx;
    this.dy = ad * ((y - this.y) / dt) + (1 - ad) * this.dy;
    const cutoff = this.minCutoff + this.beta * Math.hypot(this.dx, this.dy);
    const a = alpha(cutoff, dt);
    this.x = a * x + (1 - a) * this.x; this.y = a * y + (1 - a) * this.y;
    return [this.x, this.y];
  }
}

// ---------------- Suavizado sin retraso al levantar el lápiz ----------------
function arclen(pts) {
  const s = new Float64Array(pts.length / 2);
  for (let i = 1; i < s.length; i++) s[i] = s[i - 1] + Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  return s;
}
function gaussianRun(pts, s, from, to, sigma, out) {
  // suaviza los índices [from, to] (incluidos) sin cruzar sus extremos; extremos fijos
  for (let i = from; i <= to; i++) {
    const sig = Math.min(sigma, (s[i] - s[from]) / 2, (s[to] - s[i]) / 2);
    if (sig < 0.3 || i === from || i === to) { out[2 * i] = pts[2 * i]; out[2 * i + 1] = pts[2 * i + 1]; continue; }
    let wx = 0, wy = 0, ws = 0;
    const lim = 3 * sig, inv = 1 / (2 * sig * sig);
    for (let j = i; j >= from && s[i] - s[j] <= lim; j--) { const d = s[i] - s[j], w = Math.exp(-d * d * inv); wx += w * pts[2 * j]; wy += w * pts[2 * j + 1]; ws += w; }
    for (let j = i + 1; j <= to && s[j] - s[i] <= lim; j++) { const d = s[j] - s[i], w = Math.exp(-d * d * inv); wx += w * pts[2 * j]; wy += w * pts[2 * j + 1]; ws += w; }
    out[2 * i] = wx / ws; out[2 * i + 1] = wy / ws;
  }
}
// Detecta esquinas (cambios de dirección fuertes) para no redondearlas.
function corners(pts, s, span) {
  const n = s.length, res = [];
  let j0 = 0, j1 = 0;
  const ang = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    while (j0 < i && s[i] - s[j0] > span) j0++;
    while (j1 < n - 1 && s[j1] - s[i] < span) j1++;
    if (j0 === i || j1 === i) continue;
    const ax = pts[2 * i] - pts[2 * j0], ay = pts[2 * i + 1] - pts[2 * j0 + 1];
    const bx = pts[2 * j1] - pts[2 * i], by = pts[2 * j1 + 1] - pts[2 * i + 1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < span * 0.5 || lb < span * 0.5) continue;
    ang[i] = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
  }
  for (let i = 1; i < n - 1; i++) {
    if (ang[i] > 1.05 && ang[i] >= ang[i - 1] && ang[i] >= ang[i + 1]) {
      if (!res.length || s[i] - s[res[res.length - 1]] > span) res.push(i);
    }
  }
  return res;
}
export function postSmooth(pts, sigma) {
  if (!sigma || sigma < 0.3 || pts.length < 8) return pts.slice();
  const s = arclen(pts);
  const L = s[s.length - 1];
  if (L < 2.5 * sigma) return pts.slice();
  const cs = corners(pts, s, Math.max(4, sigma * 1.6));
  const cuts = [0, ...cs, s.length - 1];
  const out = new Array(pts.length);
  for (let c = 0; c < cuts.length - 1; c++) gaussianRun(pts, s, cuts[c], cuts[c + 1], sigma, out);
  return out;
}

// ---------------- Análisis de trazos guiados (calibración) ----------------
// trace: { pts: [x,y,...] crudos, a: [x,y], b: [x,y] } (guía ideal de a hasta b)
function movingAvg(vals, s, W) {
  const n = vals.length, out = new Float64Array(n);
  let lo = 0, hi = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && s[hi] - s[i] <= W / 2) sum += vals[hi++];
    while (s[i] - s[lo] > W / 2) sum -= vals[lo++];
    out[i] = sum / (hi - lo);
  }
  return out;
}
const HP_W = 110;
function prepTrace(tr, pre) {
  const n = tr.pts.length / 2;
  const pts = new Array(tr.pts.length);
  for (let i = 0; i < n; i++) { const [x, y] = pre(tr.pts[2 * i], tr.pts[2 * i + 1]); pts[2 * i] = x; pts[2 * i + 1] = y; }
  const s = arclen(pts);
  const dx = tr.b[0] - tr.a[0], dy = tr.b[1] - tr.a[1], L = Math.hypot(dx, dy);
  const nx = -dy / L, ny = dx / L;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = (pts[2 * i] - tr.a[0]) * nx + (pts[2 * i + 1] - tr.a[1]) * ny;
  const keep = []; const S = s[n - 1];
  for (let i = 0; i < n; i++) if (s[i] > HP_W / 2 && s[i] < S - HP_W / 2) keep.push(i);
  return { pts, raw: tr.pts, s, d, nx, ny, keep };
}
function highpass(vals, s) { const m = movingAvg(vals, s, HP_W); const o = new Float64Array(vals.length); for (let i = 0; i < vals.length; i++) o[i] = vals[i] - m[i]; return o; }

// RMS de la ondulación (componente de alta frecuencia perpendicular a la guía)
export function wobbleRms(traces, pre = (x, y) => [x, y], post = null) {
  let ss = 0, n = 0;
  for (const tr of traces) {
    let P = prepTrace(tr, pre);
    if (post) {
      const sm = post(P.pts);
      P = prepTrace({ pts: sm, a: tr.a, b: tr.b }, (x, y) => [x, y]);
    }
    const hp = highpass(P.d, P.s);
    for (const i of P.keep) { ss += hp[i] * hp[i]; n++; }
  }
  return n ? Math.sqrt(ss / n) : 0;
}

function solve(A, b, m) {
  // Gauss con pivoteo (m x m)
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < m; c++) {
    let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < m; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[m] / r[i]);
}

function fitFixed(preps, px, py) {
  const m = 4 * K, A = Array.from({ length: m }, () => new Array(m).fill(0)), bvec = new Array(m).fill(0);
  let tss = 0;
  const cols = [];
  for (const P of preps) {
    const n = P.d.length;
    const C = Array.from({ length: m }, () => new Float64Array(n));
    const row = new Float64Array(m);
    for (let i = 0; i < n; i++) {
      const x = P.raw[2 * i], y = P.raw[2 * i + 1];
      let o = basisX(x, px, row, 0); basisX(y, py, row, o);
      for (let j = 0; j < 2 * K; j++) C[j][i] = P.nx * row[j];
      for (let j = 2 * K; j < m; j++) C[j][i] = P.ny * row[j];
    }
    const Ch = C.map(c => highpass(c, P.s));
    const dh = highpass(P.d, P.s);
    cols.push({ Ch, dh, keep: P.keep });
    for (const i of P.keep) {
      tss += dh[i] * dh[i];
      for (let r = 0; r < m; r++) {
        bvec[r] += Ch[r][i] * dh[i];
        for (let c = r; c < m; c++) A[r][c] += Ch[r][i] * Ch[c][i];
      }
    }
  }
  for (let r = 0; r < m; r++) { for (let c = 0; c < r; c++) A[r][c] = A[c][r]; A[r][r] += 1e-3; }
  const th = solve(A, bvec, m);
  if (!th) return null;
  let rss = 0;
  for (const { Ch, dh, keep } of cols) for (const i of keep) { let p = 0; for (let r = 0; r < m; r++) p += Ch[r][i] * th[r]; rss += (dh[i] - p) ** 2; }
  return { th, score: tss ? 1 - rss / tss : 0 };
}

// Ajusta el modelo de linealidad con los trazos diagonales.
export function fitLinearity(traces, offsetFn) {
  const preps = traces.map(t => prepTrace(t, offsetFn));
  if (!preps.length) return null;
  let best = null;
  for (let p = 8; p <= 48; p += 0.5) {
    const r = fitFixed(preps, p, p);
    if (r && (!best || r.score > best.score)) best = { ...r, px: p, py: p };
  }
  if (!best) return null;
  // refinamiento independiente de px y py
  for (let round = 0; round < 2; round++) {
    for (const axis of ['px', 'py']) {
      for (let d = -2; d <= 2; d += 0.25) {
        const px = axis === 'px' ? best.px + d : best.px, py = axis === 'py' ? best.py + d : best.py;
        if (px < 6 || py < 6) continue;
        const r = fitFixed(preps, px, py);
        if (r && r.score > best.score) best = { ...r, px, py };
      }
    }
  }
  const model = { on: true, px: best.px, py: best.py, ax: best.th.slice(0, 2 * K), ay: best.th.slice(2 * K), score: best.score };
  // validación cruzada: ajusta sin un trazo y mide en ese trazo
  if (traces.length >= 3) {
    let before = 0, after = 0;
    for (let k = 0; k < traces.length; k++) {
      const train = preps.filter((_, i) => i !== k);
      const r = fitFixed(train, model.px, model.py); if (!r) continue;
      const mk = { on: true, px: model.px, py: model.py, ax: r.th.slice(0, 2 * K), ay: r.th.slice(2 * K) };
      const t = [traces[k]];
      before += wobbleRms(t, offsetFn) ** 2;
      after += wobbleRms(t, (x, y) => { const [ex, ey] = linError(mk, x, y); const [a, b] = offsetFn(x, y); return [a - ex, b - ey]; }) ** 2;
    }
    model.cvGain = before ? 1 - Math.sqrt(after / before) : 0;
    if (model.cvGain < 0.12) model.on = false;
  }
  return model;
}
