// Calibración completa del lápiz en 5 pasos:
// 1 Puntería (9 puntos, manteniendo)  2 Líneas diagonales guiadas  3 Guiones cortos
// 4 Dedo vs lápiz  5 Resultados con antes/después y zona de prueba.
import { correct, offsetAt, fitLinearity, wobbleRms, linError, postSmooth, OneEuro } from './inkfilter.js';

const $ = (q) => document.querySelector(q);
const STEPS = ['Puntería', 'Líneas', 'Guiones', 'Dedo', 'Resultado'];
const FX = [0.1, 0.5, 0.9], FY = [0.18, 0.5, 0.82];
const median = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))] : 0; };
const size = (e) => Math.max(e.width || 0, e.height || 0);
const vib = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };

let S = null; // estado de la sesión de calibración

export function closeCalibration() {
  if (!S) return;
  S.cancelAnim && cancelAnimationFrame(S.cancelAnim);
  $('#calib').classList.add('hidden');
  S = null;
}
export const calibrationOpen = () => !!S;

export function openCalibration({ first = false, onSave, current }) {
  const root = $('#calib');
  root.innerHTML = `
    <canvas id="cal-cv"></canvas>
    <div class="cal-top">
      <div class="cal-steps">${STEPS.map((s, i) => `<span data-s="${i}"><i>${i + 1}</i>${s}</span>`).join('')}</div>
      <button id="cal-x" aria-label="Cerrar">✕</button>
    </div>
    <div class="cal-msg" id="cal-msg"></div>
    <div class="cal-live" id="cal-live"></div>
    <div class="cal-res hidden" id="cal-res"></div>
    <div class="cal-bottom hidden" id="cal-bottom"></div>`;
  root.classList.remove('hidden');
  const cv = $('#cal-cv');
  const dpr = window.devicePixelRatio || 1;
  const W = window.innerWidth, H = window.innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext('2d');
  S = {
    first, onSave, current, W, H, ctx, dpr, step: 0, idx: 0,
    aim: [], traces: [], dashes: [], finger: [], allPen: [],
    active: null,
  };
  $('#cal-x').onclick = () => { if (first && onSave) onSave(null); closeCalibration(); };
  cv.addEventListener('pointerdown', down);
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  startStep(0);
}

function setSteps() {
  document.querySelectorAll('.cal-steps span').forEach((el, i) => {
    el.classList.toggle('on', i === S.step); el.classList.toggle('done', i < S.step);
  });
}
function msg(html) { $('#cal-msg').innerHTML = html; }
function live(e) { $('#cal-live').textContent = e ? `Contacto: ${(e.width || 0).toFixed(1)} × ${(e.height || 0).toFixed(1)} px` : ''; }

// ---------- dibujo ----------
function clear() { const { ctx, dpr, W, H } = S; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); }
function cross(x, y, color, r = 20, prog = 0) {
  const c = S.ctx;
  c.save(); c.strokeStyle = color; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(x - r - 14, y); c.lineTo(x + r + 14, y); c.moveTo(x, y - r - 14); c.lineTo(x, y + r + 14); c.stroke();
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke();
  if (prog > 0) { c.lineWidth = 5; c.strokeStyle = '#2563eb'; c.beginPath(); c.arc(x, y, r + 6, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); c.stroke(); }
  c.fillStyle = color; c.beginPath(); c.arc(x, y, 1.6, 0, Math.PI * 2); c.fill();
  c.restore();
}
function poly(pts, color, w = 2) {
  const c = S.ctx; if (pts.length < 4) return;
  c.save(); c.strokeStyle = color; c.lineWidth = w; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.stroke(); c.restore();
}

// ---------- pasos ----------
function aimTargets() { const t = []; for (const fy of FY) for (const fx of FX) t.push([fx * S.W, fy * S.H]); return t; }
function lineGuides() {
  const { W, H } = S;
  return [[[0.12, 0.93], [0.88, 0.24]], [[0.12, 0.24], [0.88, 0.93]], [[0.07, 0.82], [0.93, 0.42]], [[0.3, 0.24], [0.6, 0.95]], [[0.42, 0.95], [0.72, 0.24]]]
    .map(([a, b]) => [[a[0] * W, a[1] * H], [b[0] * W, b[1] * H]]);
}
function dashTargets() {
  const n = 12, y = S.H * 0.58, x0 = S.W * 0.14, x1 = S.W * 0.86, t = [];
  for (let i = 0; i < n; i++) { const cx = x0 + (x1 - x0) * i / (n - 1); t.push({ x: cx, y: y + Math.sin(i * 0.9) * 8, hit: false }); }
  return t;
}

function startStep(step) {
  S.step = step; S.idx = 0; setSteps();
  $('#cal-res').classList.add('hidden'); $('#cal-bottom').classList.add('hidden');
  if (step === 0) { S.targets = aimTargets(); drawAim(); }
  if (step === 1) { S.guides = lineGuides(); drawLines(); }
  if (step === 2) { S.dt = dashTargets(); drawDashes(); }
  if (step === 3) drawFinger();
  if (step === 4) results();
}

function drawAim(prog = 0) {
  clear();
  S.targets.forEach(([x, y], i) => cross(x, y, i === S.idx ? '#dc2626' : i < S.idx ? '#16a34a' : '#d1d5db', i === S.idx ? 20 : 12, i === S.idx ? prog : 0));
  msg(`<b>Paso 1 · Puntería (${S.idx + 1} de 9)</b><br>Apoya el lápiz en el centro de la cruz roja, <b>inclinado como cuando escribes</b>, y mantenlo quieto hasta que se llene el círculo.`);
}
function drawLines(cur) {
  clear();
  S.guides.forEach(([a, b], i) => {
    if (i < S.idx) { poly(S.traces[i].pts, '#16a34a', 1.6); return; }
    if (i > S.idx) return;
    const c = S.ctx; c.save(); c.setLineDash([7, 7]); c.strokeStyle = '#94a3b8'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); c.restore();
    c.fillStyle = '#16a34a'; c.beginPath(); c.arc(a[0], a[1], 9, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#dc2626'; c.beginPath(); c.arc(b[0], b[1], 6, 0, Math.PI * 2); c.fill();
  });
  if (cur) poly(cur, '#111827', 2);
  msg(S.idx === 0 ? `<b>Paso 2 · Líneas (1 de ${S.guides.length})</b> · traza encima de la guía, <b>del punto verde al rojo</b>, a tu velocidad normal`
    : `<b>Línea ${S.idx + 1} de ${S.guides.length}</b> · del punto verde al rojo`);
}
function drawDashes(cur) {
  clear();
  for (const t of S.dt) {
    const c = S.ctx; c.save(); c.strokeStyle = t.hit ? '#16a34a' : '#94a3b8'; c.lineWidth = t.hit ? 4 : 2.5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(t.x - 10, t.y); c.lineTo(t.x + 10, t.y); c.stroke(); c.restore();
  }
  for (const d of S.dashes) poly(d.pts, '#111827', 2.4);
  if (cur) poly(cur, '#111827', 2.4);
  const hits = S.dt.filter(t => t.hit).length;
  msg(`<b>Paso 3 · Guiones (${hits} de ${S.dt.length})</b><br>Haz un <b>guion corto y rápido</b> encima de cada rayita gris, como cuando haces una línea punteada.`);
  if (hits === S.dt.length || S.dashes.length >= S.dt.length + 6) setTimeout(() => S && S.step === 2 && startStep(3), 500);
}
function drawFinger() {
  clear();
  const x = S.W / 2, y = S.H * 0.62, c = S.ctx;
  c.save(); c.fillStyle = '#eff6ff'; c.strokeStyle = '#93c5fd'; c.lineWidth = 2;
  c.beginPath(); c.arc(x, y, 70, 0, Math.PI * 2); c.fill(); c.stroke(); c.restore();
  c.fillStyle = '#1d4ed8'; c.font = '600 15px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(`${S.finger.length} / 4`, x, y);
  msg(`<b>Paso 4 · Dedo</b><br>Toca <b>4 veces con la yema de un dedo</b> (no con el lápiz) dentro del círculo. Así la app aprende a distinguir el lápiz de tus dedos.`);
  const b = $('#cal-bottom'); b.classList.remove('hidden');
  b.innerHTML = '<button id="cal-skipf">No uso los dedos en la pantalla · saltar</button>';
  $('#cal-skipf').onclick = () => startStep(4);
}

// ---------- eventos ----------
function samplesOf(e) { const ev = e.getCoalescedEvents ? e.getCoalescedEvents() : []; return ev.length ? ev : [e]; }
function down(e) {
  if (!S || S.active !== null || S.step === 4) return;
  e.preventDefault();
  try { e.target.setPointerCapture(e.pointerId); } catch {}
  S.active = e.pointerId; live(e);
  const now = performance.now();
  S.cur = { pts: [e.clientX, e.clientY], sizes: [size(e)], t0: now, times: [now] };
  if (S.step === 0) {
    const [tx, ty] = S.targets[S.idx];
    if (Math.hypot(e.clientX - tx, e.clientY - ty) > 110) { S.cur.far = true; return; }
    const tick = () => {
      if (!S || !S.cur || S.step !== 0) return;
      const p = Math.min(1, (performance.now() - S.cur.t0) / 800);
      drawAim(p);
      if (p >= 1 && !S.cur.ok) { S.cur.ok = true; vib(15); }
      S.cancelAnim = requestAnimationFrame(tick);
    };
    tick();
  }
}
function move(e) {
  if (!S || S.active !== e.pointerId || !S.cur) return;
  live(e);
  for (const ev of samplesOf(e)) { S.cur.pts.push(ev.clientX, ev.clientY); S.cur.sizes.push(size(ev)); S.cur.times.push(ev.timeStamp || performance.now()); }
  if (S.step === 1) drawLines(S.cur.pts);
  if (S.step === 2) drawDashes(S.cur.pts);
}
function up(e) {
  if (!S || S.active !== e.pointerId) return;
  S.active = null;
  cancelAnimationFrame(S.cancelAnim);
  const cur = S.cur; S.cur = null;
  if (!cur) return;
  if (S.step === 0) return upAim(cur);
  if (S.step === 1) return upLine(cur);
  if (S.step === 2) return upDash(cur, e.type === 'pointercancel');
  if (S.step === 3) return upFinger(cur);
}

function upAim(cur) {
  if (cur.far) { drawAim(); msg('<b>Un poco más cerca</b><br>Apoya el lápiz justo en el centro de la cruz roja.'); return; }
  if (!cur.ok) { drawAim(); msg('<b>Mantén un poco más</b><br>Deja el lápiz quieto hasta que se llene el círculo azul.'); return; }
  const n = cur.pts.length / 2, xs = [], ys = [];
  for (let i = 0; i < n; i++) if (cur.times[i] - cur.t0 > 150) { xs.push(cur.pts[2 * i]); ys.push(cur.pts[2 * i + 1]); }
  if (xs.length < 3) for (let i = 0; i < n; i++) { xs.push(cur.pts[2 * i]); ys.push(cur.pts[2 * i + 1]); }
  const mx = median(xs), my = median(ys);
  const jit = Math.sqrt(xs.reduce((a, x, i) => a + (x - mx) ** 2 + (ys[i] - my) ** 2, 0) / xs.length);
  const [tx, ty] = S.targets[S.idx];
  S.aim.push({ tx, ty, mx, my, jit, size: median(cur.sizes) });
  S.allPen.push(...cur.sizes);
  S.idx++;
  if (S.idx < 9) drawAim(); else startStep(1);
}
function gridFromAim() {
  return { fx: FX, fy: FY, dx: S.aim.map(a => a.tx - a.mx), dy: S.aim.map(a => a.ty - a.my) };
}
function upLine(cur) {
  const [a, b] = S.guides[S.idx];
  const grid = gridFromAim();
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  let tMin = Infinity, tMax = -Infinity, dev = 0;
  const n = cur.pts.length / 2;
  for (let i = 0; i < n; i++) {
    const [x, y] = correct({ grid }, cur.pts[2 * i], cur.pts[2 * i + 1], S.W, S.H);
    const t = ((x - a[0]) * ux + (y - a[1]) * uy) / L;
    tMin = Math.min(tMin, t); tMax = Math.max(tMax, t);
    dev += Math.abs((x - a[0]) * -uy + (y - a[1]) * ux);
  }
  dev /= n;
  if (n < 20 || tMin > 0.15 || tMax < 0.85 || dev > 28) {
    drawLines();
    msg(`<b>Otra vez esa línea</b><br>${dev > 28 ? 'Te alejaste mucho de la guía.' : 'Recórrela completa, del punto verde al rojo.'}`);
    return;
  }
  S.traces.push({ pts: cur.pts, a, b });
  S.allPen.push(...cur.sizes);
  vib(10);
  S.idx++;
  if (S.idx < S.guides.length) drawLines(); else startStep(2);
}
function upDash(cur, cancelled) {
  const grid = gridFromAim();
  const n = cur.pts.length / 2;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { const [x, y] = correct({ grid }, cur.pts[2 * i], cur.pts[2 * i + 1], S.W, S.H); cx += x; cy += y; }
  cx /= n; cy /= n;
  const dur = performance.now() - cur.t0;
  S.dashes.push({ pts: cur.pts, sizes: cur.sizes, dur, cancelled });
  S.allPen.push(...cur.sizes);
  let best = null, bd = 30;
  for (const t of S.dt) { const d = Math.hypot(t.x - cx, t.y - cy); if (!t.hit && d < bd) { bd = d; best = t; } }
  if (best) best.hit = true;
  drawDashes();
}
function upFinger(cur) {
  S.finger.push(median(cur.sizes));
  vib(10);
  if (S.finger.length >= 4) startStep(4); else drawFinger();
}

// ---------- resultados ----------
function results() {
  const grid = gridFromAim();
  const offFn = (x, y) => { const [ox, oy] = offsetAt({ grid }, x, y, S.W, S.H); return [x + ox, y + oy]; };
  const model = fitLinearity(S.traces, offFn) || { on: false };
  const corrFn = (x, y) => correct({ grid, model }, x, y, S.W, S.H);
  const before = wobbleRms(S.traces, offFn);
  const afterModel = wobbleRms(S.traces, corrFn);
  // suavizado: el menor sigma que consigue casi todo el beneficio
  const cands = [0, 1, 1.5, 2, 2.5, 3, 4, 5];
  const rms = cands.map(sg => wobbleRms(S.traces, corrFn, sg ? (p) => postSmooth(p, sg) : null));
  const minR = Math.min(...rms);
  let sigma = cands[cands.length - 1];
  for (let i = 0; i < cands.length; i++) if (rms[i] <= Math.max(0.3, minR * 1.15)) { sigma = cands[i]; break; }
  if (model.on) sigma = Math.min(sigma, model.px / 3);
  sigma = Math.max(1, sigma); // un mínimo de suavizado deja el trazo limpio sin deformar la letra
  const after = rms[cands.indexOf(sigma)] ?? afterModel;
  const jit = median(S.aim.map(a => a.jit));
  const minCutoff = jit < 0.25 ? 3 : jit < 0.6 ? 2 : 1.2;
  // tamaños: lápiz vs dedo vs palma
  const reports = S.allPen.some(s => s > 1.5);
  const penP95 = pct(S.allPen.filter(s => s > 0), 0.95);
  const fin = S.finger.filter(s => s > 0);
  const finP10 = pct(fin, 0.1), finP90 = pct(fin, 0.9);
  const separable = reports && fin.length >= 3 && finP10 > penP95 * 1.25;
  const penMax = separable ? (penP95 + finP10) / 2 : penP95;
  const palm = !reports ? 0 : separable ? Math.round(Math.max(finP90 * 1.6, penP95 * 2.4)) : Math.round(Math.max(penP95 * 1.9, penP95 + 12));
  const dashRegistered = S.dashes.length;
  const dashOk = S.dashes.filter(d => !palm || median(d.sizes) <= palm).length;
  const aimSpread = Math.sqrt(S.aim.reduce((a, p) => a + (p.tx - p.mx - median(grid.dx)) ** 2 + (p.ty - p.my - median(grid.dy)) ** 2, 0) / S.aim.length);

  S.result = {
    calib: { grid, model, sigma, minCutoff, beta: 0.03, W: S.W, H: S.H, penMax: reports ? penMax : 0, finger: separable ? finP10 : 0 },
    palm, penOnly: separable,
  };
  const red = before > 0 ? Math.round((1 - after / before) * 100) : 0;
  const oy = median(grid.dy);
  clear();
  msg('');
  const res = $('#cal-res'); res.classList.remove('hidden');
  res.innerHTML = `
    <div class="cr-left">
      <h3>Calibración lista</h3>
      <div class="cr-m"><b>Desfase corregido</b><span>${oy < -0.5 ? `marcaba ${Math.abs(oy).toFixed(1)} px más abajo` : oy > 0.5 ? `marcaba ${oy.toFixed(1)} px más arriba` : 'casi sin desfase'} · varía ${aimSpread.toFixed(1)} px según la zona (corregido por zonas)</span></div>
      <div class="cr-m"><b>Ondulación en diagonales</b><span>${before.toFixed(2)} px → <em>${after.toFixed(2)} px</em> (${red > 0 ? '−' + red + '%' : 'sin cambio'})${model.on ? ` · patrón de la pantalla cada ${model.px.toFixed(1)} px` : ''}</span></div>
      <div class="cr-m"><b>Guiones</b><span>${dashOk} de ${dashRegistered} aceptados con el filtro nuevo${dashRegistered < S.dt.length ? ` · la pantalla no registró ${S.dt.length - Math.min(S.dt.length, dashRegistered)} toques muy cortos` : ''}</span></div>
      <div class="cr-m"><b>Lápiz y dedos</b><span>${!reports ? 'Tu pantalla no informa el tamaño del toque: se usa el bloqueo de segundo toque.' : separable ? `Distinguidos ✓ · <em>solo el lápiz dibuja</em>; un dedo mueve la hoja, dos hacen zoom` : 'No se pudieron distinguir con seguridad: el dedo también dibuja.'}</span></div>
      <div class="cr-btns"><button id="cal-redo">Repetir</button><button id="cal-save" class="primary">Guardar</button></div>
    </div>
    <div class="cr-right">
      <div class="cr-ba"><div><small>Antes</small><canvas id="cal-before"></canvas></div><div><small>Después</small><canvas id="cal-after"></canvas></div></div>
      <div class="cr-pad"><small>Prueba aquí con la corrección nueva <button id="cal-padclr">Limpiar</button></small><canvas id="cal-pad"></canvas></div>
    </div>`;
  drawBeforeAfter(offFn, corrFn, sigma);
  setupPad();
  $('#cal-redo').onclick = () => openCalibration({ first: S.first, onSave: S.onSave, current: S.current });
  $('#cal-save').onclick = () => { const r = S.result, cb = S.onSave; closeCalibration(); cb && cb(r); };
}

function drawBeforeAfter(offFn, corrFn, sigma) {
  const tr = S.traces[0]; if (!tr) return;
  const n = tr.pts.length / 2, mid = Math.floor(n / 2);
  const cx = tr.pts[2 * mid], cy = tr.pts[2 * mid + 1];
  const span = 70; // px de pantalla mostrados alrededor del centro
  const draw = (id, fn, smooth) => {
    const c = document.getElementById(id), r = c.getBoundingClientRect(), d = S.dpr;
    c.width = r.width * d; c.height = r.height * d;
    const x = c.getContext('2d'), k = Math.min(r.width, r.height) / span;
    x.setTransform(d, 0, 0, d, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, r.width, r.height);
    x.strokeStyle = '#e2e8f0'; x.lineWidth = 1;
    for (let g = 0; g < r.width; g += 10 * k) { x.beginPath(); x.moveTo(g, 0); x.lineTo(g, r.height); x.stroke(); }
    let pts = []; for (let i = 0; i < n; i++) { const [a, b] = fn(tr.pts[2 * i], tr.pts[2 * i + 1]); pts.push(a, b); }
    if (smooth) pts = postSmooth(pts, sigma);
    const [ox, oy] = fn(cx, cy);
    x.strokeStyle = smooth ? '#1d4ed8' : '#b91c1c'; x.lineWidth = 2.2; x.lineJoin = 'round'; x.beginPath();
    for (let i = 0; i < n; i++) { const px = r.width / 2 + (pts[2 * i] - ox) * k, py = r.height / 2 + (pts[2 * i + 1] - oy) * k; i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.stroke();
  };
  draw('cal-before', offFn, false);
  draw('cal-after', corrFn, true);
}

function setupPad() {
  const c = $('#cal-pad'), r = c.getBoundingClientRect(), d = S.dpr;
  c.width = r.width * d; c.height = r.height * d;
  const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0);
  S.pad = { c, x, r, strokes: [] };
  const paint = () => {
    x.clearRect(0, 0, r.width, r.height); x.fillStyle = '#fff'; x.fillRect(0, 0, r.width, r.height);
    x.strokeStyle = '#eef2f7'; x.lineWidth = 1;
    for (let g = 0; g < r.width; g += 22) { x.beginPath(); x.moveTo(g, 0); x.lineTo(g, r.height); x.stroke(); }
    for (let g = 0; g < r.height; g += 22) { x.beginPath(); x.moveTo(0, g); x.lineTo(r.width, g); x.stroke(); }
    x.strokeStyle = '#111827'; x.lineWidth = 2.2; x.lineCap = 'round'; x.lineJoin = 'round';
    for (const s of S.pad.strokes) { if (s.length < 4) continue; x.beginPath(); x.moveTo(s[0] - r.left, s[1] - r.top); for (let i = 2; i < s.length; i += 2) x.lineTo(s[i] - r.left, s[i + 1] - r.top); x.stroke(); }
  };
  S.pad.paint = paint; paint();
  $('#cal-padclr').onclick = () => { S.pad.strokes = []; paint(); };
  c.addEventListener('pointerdown', (e) => { e.stopPropagation(); padDown(e); try { c.setPointerCapture(e.pointerId); } catch {} });
  c.addEventListener('pointermove', (e) => padMove(e));
  c.addEventListener('pointerup', () => padUp());
  c.addEventListener('pointercancel', () => padUp());
}
function padDown(e) {
  const cal = S.result.calib;
  S.pad.f = new OneEuro(cal.minCutoff, cal.beta);
  const [x, y] = correct(cal, e.clientX, e.clientY, S.W, S.H);
  S.pad.raw = [x, y]; S.pad.live = [...S.pad.f.filter(x, y, e.timeStamp)];
  S.pad.strokes.push(S.pad.live);
}
function padMove(e) {
  if (!S.pad.live) return;
  const cal = S.result.calib;
  for (const ev of samplesOf(e)) {
    const [x, y] = correct(cal, ev.clientX, ev.clientY, S.W, S.H);
    S.pad.raw.push(x, y);
    const [fx, fy] = S.pad.f.filter(x, y, ev.timeStamp); S.pad.live.push(fx, fy);
  }
  S.pad.paint();
}
function padUp() {
  if (!S || !S.pad || !S.pad.live) return;
  const sm = postSmooth(S.pad.raw, S.result.calib.sigma);
  S.pad.strokes[S.pad.strokes.length - 1] = sm;
  S.pad.live = null; S.pad.paint();
}

// Para pruebas automáticas
window.__calTest = { state: () => S };
