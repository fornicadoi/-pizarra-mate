import * as store from './store.js';
import { initHome, runSplash } from './home.js';
import { initPcLink } from './pclink.js';
import { initUpdater } from './updater.js';
import { ICONS } from './icons.js';
import {
  PAGE_W, PAGE_H, BACKGROUNDS, drawPage, drawLiveStroke, drawBgThumb, getImage,
} from './render.js';
import {
  itemBBox, unionBBox, rectsIntersect, distToStroke, eraseFromStroke, recognizeShape,
  translatePts, scalePts, roundPts, pathLength,
} from './geometry.js';
import { loadMathJax, texToSvg, svgDataUrl } from './formula.js';
import { ELEMENTS, newElement, drawElementThumb, sampleExplicit, sampleImplicit } from './elements.js';
import { buildPdf, savePdf, fileStamp } from './pdf.js';

// ============================================================
// Estado
// ============================================================
const DEFAULTS = {
  offX: 0, offY: 0, palm: 0, thumbShow: true, smooth: 0.45, thumb: 'eraser', left: false, ghost: true, autohide: true,
  color: '#111827', width: 4, hl: false, shapes: true, eraserSize: 26, eraserMode: 'partial', calibrated: false,
};
let settings = { ...DEFAULTS };
let doc = null;            // pizarra abierta: { pages: [...], cur }
let tool = 'pen';
let thumbHeld = false;
const history = new Map(); // pageId -> { u: [], r: [] }
let selection = [];        // elementos seleccionados (referencias dentro de page.items)

const $ = (q) => document.querySelector(q);
const $$ = (q) => [...document.querySelectorAll(q)];
const uid = () => Math.random().toString(36).slice(2, 10);
const page = () => doc.pages[doc.cur];
const COLORS = ['#111827', '#2563eb', '#dc2626', '#16a34a', '#ea580c', '#7c3aed', '#db2777', '#0891b2', '#facc15', '#ffffff'];

function newPage(bg = 'grid') { return { id: uid(), bg, unit: 1, items: [] }; }

// ============================================================
// Persistencia: varias pizarras (una por alumno o tema)
// ============================================================
let nbIndex = [];          // [{ id, name, created, updated, pages, thumb }]
let currentNb = null;
let saveTimer = 0;
function markDirty() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}
function makeThumb(d) {
  try {
    const c = document.createElement('canvas'); c.width = 480; c.height = 216;
    const x = c.getContext('2d');
    x.setTransform(480 / PAGE_W, 0, 0, 216 / PAGE_H, 0, 0);
    drawPage(x, d.pages[Math.min(d.cur || 0, d.pages.length - 1)]);
    return c.toDataURL('image/jpeg', 0.78);
  } catch { return ''; }
}
function saveNow() {
  clearTimeout(saveTimer);
  if (!doc || !currentNb) return;
  store.set('nb:' + currentNb, { pages: doc.pages, cur: doc.cur });
  const e = nbIndex.find(n => n.id === currentNb);
  if (e) { e.updated = Date.now(); e.pages = doc.pages.length; e.thumb = makeThumb(doc); }
  nbIndex.sort((a, b) => b.updated - a.updated);
  store.set('nbIndex', nbIndex);
}
function saveSettings() { store.set('settings', { ...settings }); }
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

async function loadIndex() {
  nbIndex = (await store.get('nbIndex')) || [];
  if (!nbIndex.length) {
    const old = await store.get('doc'); // versión anterior: una sola pizarra
    if (old && old.pages && old.pages.some(p => p.items.length)) {
      const id = uid();
      await store.set('nb:' + id, old);
      nbIndex = [{ id, name: 'Mi primera pizarra', created: Date.now(), updated: Date.now(), pages: old.pages.length, thumb: makeThumb(old) }];
      await store.set('nbIndex', nbIndex);
      await store.del('doc');
    }
  }
}
const notebooksApi = {
  listNotebooks: () => nbIndex.slice().sort((a, b) => b.updated - a.updated),
  async createNotebook(name) {
    const id = uid(), d = { pages: [newPage()], cur: 0 };
    await store.set('nb:' + id, d);
    nbIndex.unshift({ id, name, created: Date.now(), updated: Date.now(), pages: 1, thumb: makeThumb(d) });
    await store.set('nbIndex', nbIndex);
    return id;
  },
  async renameNotebook(id, name) { const e = nbIndex.find(n => n.id === id); if (e) { e.name = name; await store.set('nbIndex', nbIndex); } },
  async duplicateNotebook(id) {
    const e = nbIndex.find(n => n.id === id); if (!e) return;
    if (id === currentNb) saveNow();
    const d = await store.get('nb:' + id); const nid = uid();
    await store.set('nb:' + nid, d);
    nbIndex.unshift({ ...e, id: nid, name: e.name + ' (copia)', created: Date.now(), updated: Date.now() });
    await store.set('nbIndex', nbIndex);
  },
  async deleteNotebook(id) {
    nbIndex = nbIndex.filter(n => n.id !== id);
    await store.set('nbIndex', nbIndex); await store.del('nb:' + id);
    if (currentNb === id) { currentNb = null; doc = null; }
  },
  openNotebook: (id, fromEl) => openNotebook(id, fromEl),
  openCalibration: () => openCalibration(),
  openSettings: () => openSettings(),
  openPc: () => window.dispatchEvent(new Event('open-pc')),
};

async function openNotebook(id, fromEl) {
  if (currentNb && currentNb !== id) saveNow();
  const d = await store.get('nb:' + id);
  doc = d && d.pages && d.pages.length ? d : { pages: [newPage()], cur: 0 };
  if (doc.cur >= doc.pages.length) doc.cur = 0;
  currentNb = id;
  history.clear(); selection = []; $('#sel-bar').classList.add('hidden');
  setTool('pen');
  setZoom(1);
  updatePageBadge(); updateUndoButtons();
  drawStaticNow(); renderLive();
  // animación: la miniatura "vuela" hasta ocupar la hoja
  const img = fromEl && fromEl.querySelector('img');
  if (img && fromEl.animate) {
    const r0 = fromEl.getBoundingClientRect();
    const fly = document.createElement('div'); fly.className = 'fly';
    fly.innerHTML = `<img src="${img.src}">`;
    Object.assign(fly.style, { left: r0.left + 'px', top: r0.top + 'px', width: r0.width + 'px', height: r0.height + 'px' });
    document.body.appendChild(fly);
    const tx = view.ox - r0.left, ty = view.oy - r0.top;
    const sx = PAGE_W * view.s / r0.width, sy = PAGE_H * view.s / r0.height;
    home.hide();
    const anim = fly.animate([
      { transform: 'translate(0,0) scale(1,1)', borderRadius: '10px', opacity: 1 },
      { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`, borderRadius: '0px', opacity: 1, offset: 0.85 },
      { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`, borderRadius: '0px', opacity: 0 },
    ], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
    fly.style.transformOrigin = '0 0';
    anim.onfinish = () => fly.remove();
  } else home.hide();
}
function goHome() {
  saveNow();
  closePopovers(); clearSelection();
  home.show(true);
}

// ============================================================
// Deshacer / rehacer
// ============================================================
function hist() {
  const id = page().id;
  if (!history.has(id)) history.set(id, { u: [], r: [] });
  return history.get(id);
}
function snapshot() {
  const h = hist();
  h.u.push(page().items.slice());
  if (h.u.length > 80) h.u.shift();
  h.r.length = 0;
  updateUndoButtons();
}
function dropSnapshot() { hist().u.pop(); updateUndoButtons(); }
function undo() {
  const h = hist(); if (!h.u.length) return;
  h.r.push(page().items); page().items = h.u.pop();
  clearSelection(); afterChange();
}
function redo() {
  const h = hist(); if (!h.r.length) return;
  h.u.push(page().items); page().items = h.r.pop();
  clearSelection(); afterChange();
}
function updateUndoButtons() {
  const h = doc && currentNb ? hist() : { u: [], r: [] };
  $('[data-act="undo"]').classList.toggle('disabled', !h.u.length);
  $('[data-act="redo"]').classList.toggle('disabled', !h.r.length);
}
function afterChange() { renderStatic(); renderLive(); markDirty(); updateUndoButtons(); }

// ============================================================
// Vista (zoom y desplazamiento)
// ============================================================
const view = { s: 1, ox: 0, oy: 0, z: 1 };
let cw = 0, ch = 0, dpr = 1;
const cvS = $('#cv-static'), cvL = $('#cv-live');
let ctxS = cvS.getContext('2d');
let ctxL = cvL.getContext('2d');

function availRect() {
  const bar = 46;
  return settings.left ? { x: 0, y: 0, w: cw - bar, h: ch } : { x: bar, y: 0, w: cw - bar, h: ch };
}
function baseScale() { const a = availRect(); return Math.min(a.w / PAGE_W, a.h / PAGE_H); }
function clampView() {
  const a = availRect();
  const pw = PAGE_W * view.s, ph = PAGE_H * view.s;
  view.ox = pw <= a.w ? a.x + (a.w - pw) / 2 : Math.min(a.x, Math.max(a.x + a.w - pw, view.ox));
  view.oy = ph <= a.h ? a.y + (a.h - ph) / 2 : Math.min(a.y, Math.max(a.y + a.h - ph, view.oy));
}
function setZoom(z, cx, cy) {
  z = Math.max(1, Math.min(5, z));
  const a = availRect();
  if (cx === undefined) { cx = a.x + a.w / 2; cy = a.y + a.h / 2; }
  const wx = (cx - view.ox) / view.s, wy = (cy - view.oy) / view.s;
  view.z = z; view.s = baseScale() * z;
  view.ox = cx - wx * view.s; view.oy = cy - wy * view.s;
  clampView();
  updateZoomUI();
}
function updateZoomUI() {
  const z = Math.round(view.z * 10) / 10;
  $('#btn-zoom span').textContent = (Number.isInteger(z) ? z : z.toFixed(1)) + '×';
}
const toWorld = (sx, sy) => [(sx - view.ox) / view.s, (sy - view.oy) / view.s];
const toScreen = (wx, wy) => [wx * view.s + view.ox, wy * view.s + view.oy];

function resize() {
  dpr = window.devicePixelRatio || 1;
  cw = window.innerWidth; ch = window.innerHeight;
  for (const c of [cvS, cvL]) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); }
  const z = view.z;
  view.s = baseScale() * z;
  clampView();
  renderStatic(); renderLive();
}

// ============================================================
// Dibujo
// ============================================================
let staticQueued = false;
function renderStatic() {
  if (staticQueued) return;
  staticQueued = true;
  requestAnimationFrame(() => { staticQueued = false; drawStaticNow(); });
}
function drawStaticNow() {
  if (!doc) return;
  const c = ctxS;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cvS.width, cvS.height);
  c.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.ox, dpr * view.oy);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 12 / view.s;
  c.fillStyle = '#fff'; c.fillRect(0, 0, PAGE_W, PAGE_H);
  c.restore();
  c.save();
  c.beginPath(); c.rect(0, 0, PAGE_W, PAGE_H); c.clip();
  drawPage(c, page(), renderStatic);
  c.restore();
}

let liveQueued = false;
function renderLive() {
  if (liveQueued) return;
  liveQueued = true;
  requestAnimationFrame(() => { liveQueued = false; drawLiveNow(); });
}
function drawLiveNow() {
  const c = ctxL;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cvL.width, cvL.height);
  // en coordenadas de página
  c.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.ox, dpr * view.oy);
  if (cur && cur.kind === 'draw') {
    c.save(); c.beginPath(); c.rect(0, 0, PAGE_W, PAGE_H); c.clip();
    if (cur.shape) drawLiveStroke(c, cur.shape.pts, { ...cur.style, k: true });
    else drawLiveStroke(c, cur.pts, cur.style, cur.pred);
    c.restore();
  }
  // en coordenadas de pantalla
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (selection.length) drawSelectionBox(c);
  if (cur && cur.kind === 'sel-rect') {
    const [x0, y0] = toScreen(cur.wx0, cur.wy0), [x1, y1] = toScreen(cur.wx, cur.wy);
    c.save(); c.setLineDash([6, 5]); c.strokeStyle = '#2563eb'; c.lineWidth = 1.5;
    c.fillStyle = 'rgba(37,99,235,.08)';
    c.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    c.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); c.restore();
  }
  if (cur && cur.kind === 'erase') {
    c.save(); c.beginPath(); c.arc(cur.sx, cur.sy, settings.eraserSize / 2, 0, Math.PI * 2);
    c.fillStyle = 'rgba(239,68,68,.12)'; c.fill(); c.strokeStyle = '#ef4444'; c.lineWidth = 1.5; c.stroke(); c.restore();
  }
  drawLaser(c);
  if (cur && settings.ghost && (cur.kind === 'draw') && !cur.shape) drawGhost(c, cur.sx, cur.sy);
  if (laserTrail.length) renderLive();
}

function drawGhost(c, x, y) {
  c.save();
  c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 3;
  const g = () => {
    c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2);
    c.moveTo(x - 13, y); c.lineTo(x - 4, y); c.moveTo(x + 4, y); c.lineTo(x + 13, y);
    c.moveTo(x, y - 13); c.lineTo(x, y - 4); c.moveTo(x, y + 4); c.lineTo(x, y + 13);
  };
  g(); c.stroke();
  c.strokeStyle = '#ef4444'; c.lineWidth = 1.3; g(); c.stroke();
  c.restore();
}

// ---- Láser ----
const laserTrail = [];
function drawLaser(c) {
  const now = performance.now(), life = 650;
  while (laserTrail.length && now - laserTrail[0].t > life) laserTrail.shift();
  if (!laserTrail.length) return;
  c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
  for (let i = 1; i < laserTrail.length; i++) {
    const a = laserTrail[i - 1], b = laserTrail[i];
    if (b.gap) continue;
    const k = 1 - (now - b.t) / life;
    c.strokeStyle = `rgba(239,68,68,${0.85 * k})`; c.lineWidth = 2 + 4 * k;
    c.shadowColor = 'rgba(255,0,0,.8)'; c.shadowBlur = 10;
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
  }
  const h = laserTrail[laserTrail.length - 1];
  if (cur && cur.kind === 'laser') {
    c.shadowColor = 'rgba(255,0,0,1)'; c.shadowBlur = 16; c.fillStyle = '#ff2a2a';
    c.beginPath(); c.arc(h.x, h.y, 6, 0, Math.PI * 2); c.fill();
  }
  c.restore();
}

// ---- Caja de selección ----
function selBBoxScreen() {
  const b = unionBBox(selection);
  const [x0, y0] = toScreen(b.x, b.y), [x1, y1] = toScreen(b.x + b.w, b.y + b.h);
  return { x: x0 - 6, y: y0 - 6, w: x1 - x0 + 12, h: y1 - y0 + 12 };
}
function drawSelectionBox(c) {
  const r = selBBoxScreen();
  c.save();
  c.setLineDash([6, 4]); c.strokeStyle = '#2563eb'; c.lineWidth = 1.5;
  c.strokeRect(r.x, r.y, r.w, r.h);
  c.setLineDash([]);
  c.fillStyle = '#fff'; c.strokeStyle = '#2563eb'; c.lineWidth = 2;
  c.beginPath(); c.arc(r.x + r.w, r.y + r.h, 9, 0, Math.PI * 2); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(r.x + r.w - 4, r.y + r.h + 4); c.lineTo(r.x + r.w + 4, r.y + r.h - 4); c.stroke();
  c.restore();
  positionSelBar(r);
}
function positionSelBar(r) {
  const bar = $('#sel-bar');
  const showCrop = selection.length === 1 && selection[0].t === 'i';
  bar.querySelector('[data-sel="crop"]').classList.toggle('hidden', !showCrop);
  let edit = bar.querySelector('[data-sel="edit"]');
  if (selection.length === 1 && (selection[0].t === 'f' || selection[0].t === 'e')) {
    if (!edit) { edit = document.createElement('button'); edit.dataset.sel = 'edit'; edit.textContent = 'Editar'; bar.prepend(edit); }
  } else if (edit) edit.remove();
  bar.classList.remove('hidden');
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let x = r.x + r.w / 2 - bw / 2, y = r.y - bh - 10;
  if (y < 4) y = r.y + r.h + 14;
  if (y + bh > ch - 4) y = Math.max(4, ch - bh - 4);
  x = Math.max(52, Math.min(cw - bw - 4, x));
  bar.style.left = x + 'px'; bar.style.top = y + 'px';
}
function clearSelection() {
  selection = [];
  $('#sel-bar').classList.add('hidden');
  renderLive();
}
function setSelection(items) {
  selection = items;
  if (!items.length) $('#sel-bar').classList.add('hidden');
  renderLive();
}

// ============================================================
// Entrada: lápiz, palma, gestos
// ============================================================
const pointers = new Map(); // id -> { x, y, palm, ignored }
let cur = null;             // acción en curso
let mode = 'idle';          // idle | action | pinch | blocked
let pinch = null;
let lastContact = '—';

function contactSize(e) { return Math.max(e.width || 0, e.height || 0); }
function isPalm(e) {
  return settings.palm > 0 && e.pointerType !== 'mouse' && contactSize(e) > settings.palm;
}
function effectiveTool() {
  if (thumbHeld) return settings.thumb;
  return tool;
}

cvL.addEventListener('pointerdown', onDown);
cvL.addEventListener('pointermove', onMove);
cvL.addEventListener('pointerup', onUp);
cvL.addEventListener('pointercancel', onUp);
cvL.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) onUp(e); });
document.addEventListener('contextmenu', (e) => e.preventDefault());

function onDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  try { cvL.setPointerCapture(e.pointerId); } catch {}
  const size = contactSize(e);
  lastContact = size ? size.toFixed(1) + ' px' : 'no informado';
  const live = $('#set-palm-live'); if (live) live.textContent = lastContact;
  const p = { x: e.clientX, y: e.clientY, palm: isPalm(e), ignored: false, t: performance.now() };
  pointers.set(e.pointerId, p);
  if (p.palm) return;
  if (closePopovers()) { p.ignored = true; return; }

  if (mode === 'idle') {
    startAction(e);
  } else if (mode === 'action') {
    // ¿Segundo dedo justo después del primero? => gesto de zoom/desplazamiento
    const quick = performance.now() - cur.t0 < 260 && cur.travel < 28;
    if (quick && cur.kind !== 'sel-move' && cur.kind !== 'sel-scale') {
      const first = cur.id;
      cancelAction();
      startPinch(first, e.pointerId);
    } else p.ignored = true; // bloqueado: el lápiz manda
  } else p.ignored = true;
}

function onMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  if (!p.palm && !p.ignored && isPalm(e)) {
    // el toque creció: era la palma
    p.palm = true;
    if (mode === 'action' && cur.id === e.pointerId) { cancelAction(); mode = 'blocked'; }
    if (mode === 'pinch' && pinch.ids.includes(e.pointerId)) { pinch = null; mode = 'blocked'; }
    return;
  }
  if (p.palm || p.ignored) return;
  if (mode === 'pinch' && pinch.ids.includes(e.pointerId)) {
    p.x = e.clientX; p.y = e.clientY;
    updatePinch();
    return;
  }
  if (mode === 'action' && cur.id === e.pointerId) {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e];
    for (const ev of list) moveAction(ev.clientX + settings.offX, ev.clientY + settings.offY);
    if (cur && cur.kind === 'draw' && e.getPredictedEvents) {
      const pr = e.getPredictedEvents().slice(0, 2);
      cur.pred = [];
      for (const ev of pr) { const w = toWorld(ev.clientX + settings.offX, ev.clientY + settings.offY); cur.pred.push(w[0], w[1]); }
    }
    renderLive();
  }
}

function onUp(e) {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!p) return;
  if (mode === 'action' && cur && cur.id === e.pointerId) {
    if (e.type === 'pointercancel' && cur.kind !== 'draw') cancelAction(); else endAction();
  } else if (mode === 'pinch' && pinch && pinch.ids.includes(e.pointerId)) {
    pinch = null; mode = 'blocked';
  }
  const active = [...pointers.values()].some(q => !q.palm && !q.ignored);
  if (!active && mode !== 'action') mode = 'idle';
  if (!pointers.size) mode = mode === 'action' ? mode : 'idle';
}

// ---------- Pinza (2 dedos) ----------
function startPinch(a, b) {
  const pa = pointers.get(a), pb = pointers.get(b);
  mode = 'pinch';
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  pinch = { ids: [a, b], d0: Math.hypot(pa.x - pb.x, pa.y - pb.y) || 1, z0: view.z, w: toWorld(mx, my) };
}
function updatePinch() {
  const pa = pointers.get(pinch.ids[0]), pb = pointers.get(pinch.ids[1]);
  if (!pa || !pb) return;
  const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  view.z = Math.max(1, Math.min(5, pinch.z0 * d / pinch.d0));
  view.s = baseScale() * view.z;
  view.ox = mx - pinch.w[0] * view.s; view.oy = my - pinch.w[1] * view.s;
  clampView(); updateZoomUI();
  renderStatic(); renderLive();
}

// ---------- Acciones de un solo puntero ----------
function startAction(e) {
  const sx = e.clientX + settings.offX, sy = e.clientY + settings.offY;
  const t = effectiveTool();
  mode = 'action';
  cur = { id: e.pointerId, t0: performance.now(), travel: 0, sx, sy, sx0: sx, sy0: sy };
  if (t === 'pen') startDraw(sx, sy);
  else if (t === 'eraser') startErase(sx, sy);
  else if (t === 'laser') { cur.kind = 'laser'; laserTrail.push({ x: sx, y: sy, t: performance.now(), gap: true }); }
  else if (t === 'select') startSelect(sx, sy);
  if (settings.autohide && (cur.kind === 'draw' || cur.kind === 'erase' || cur.kind === 'laser')) document.body.classList.add('drawing');
  renderLive();
}

function moveAction(sx, sy) {
  if (!cur) return;
  cur.travel = Math.max(cur.travel, Math.hypot(sx - cur.sx0, sy - cur.sy0));
  const psx = cur.sx, psy = cur.sy;
  cur.sx = sx; cur.sy = sy;
  if (cur.kind === 'draw') moveDraw(sx, sy);
  else if (cur.kind === 'erase') moveErase(psx, psy, sx, sy);
  else if (cur.kind === 'laser') laserTrail.push({ x: sx, y: sy, t: performance.now() });
  else if (cur.kind && cur.kind.startsWith('sel')) moveSelect(sx, sy);
}

function endAction() {
  if (!cur) return;
  if (cur.kind === 'draw') endDraw();
  else if (cur.kind === 'erase') endErase();
  else if (cur.kind && cur.kind.startsWith('sel')) endSelect();
  clearTimeout(cur.holdTimer);
  cur = null; mode = 'idle';
  document.body.classList.remove('drawing');
  renderLive();
}

function cancelAction() {
  if (!cur) return;
  clearTimeout(cur.holdTimer);
  if (cur.kind === 'erase' || cur.kind === 'sel-move' || cur.kind === 'sel-scale') {
    if (cur.snap) { page().items = hist().u.pop(); updateUndoButtons(); renderStatic(); }
  }
  cur = null; mode = 'idle';
  document.body.classList.remove('drawing');
  renderLive();
}

// ---------- Lápiz ----------
function startDraw(sx, sy) {
  cur.kind = 'draw';
  cur.style = { color: settings.color, w: settings.hl ? Math.max(14, settings.width * 4) : settings.width, hl: settings.hl };
  cur.sm = { x: sx, y: sy };
  cur.last = { x: sx, y: sy };
  const [wx, wy] = toWorld(sx, sy);
  cur.pts = [wx, wy];
  cur.pred = null;
  armHold(sx, sy);
}
function moveDraw(sx, sy) {
  if (cur.shape) return;
  const a = 1 - settings.smooth;
  cur.sm.x += a * (sx - cur.sm.x); cur.sm.y += a * (sy - cur.sm.y);
  if (Math.hypot(cur.sm.x - cur.last.x, cur.sm.y - cur.last.y) < 0.7) return;
  cur.last = { x: cur.sm.x, y: cur.sm.y };
  const [wx, wy] = toWorld(cur.sm.x, cur.sm.y);
  cur.pts.push(wx, wy);
  if (Math.hypot(sx - cur.holdX, sy - cur.holdY) > 5) armHold(sx, sy);
}
function armHold(sx, sy) {
  cur.holdX = sx; cur.holdY = sy;
  clearTimeout(cur.holdTimer);
  if (!settings.shapes || settings.hl) return;
  cur.holdTimer = setTimeout(() => {
    if (!cur || cur.kind !== 'draw' || cur.shape) return;
    if (pathLength(cur.pts) * view.s < 30) return;
    const rec = recognizeShape(cur.pts);
    if (rec) {
      cur.shape = rec;
      try { navigator.vibrate && navigator.vibrate(12); } catch {}
      renderLive();
    }
  }, 480);
}
function endDraw() {
  let pts, k = 0;
  if (cur.shape) { pts = cur.shape.pts; k = 1; }
  else {
    pts = cur.pts;
    const [wx, wy] = toWorld(cur.sx, cur.sy);
    const lx = pts[pts.length - 2], ly = pts[pts.length - 1];
    if (Math.hypot(wx - lx, wy - ly) * view.s > 0.6) pts.push(wx, wy);
  }
  const it = { t: 's', id: uid(), color: cur.style.color, w: cur.style.w, pts: roundPts(pts) };
  if (cur.style.hl) it.hl = 1;
  if (k) it.k = 1;
  snapshot();
  page().items = page().items.concat([it]);
  // dibuja el trazo en la capa fija sin esperar
  afterChange();
}

// ---------- Borrador ----------
function startErase(sx, sy) {
  cur.kind = 'erase';
  snapshot(); cur.snap = true; cur.changed = false;
  eraseAt(sx, sy);
}
function moveErase(psx, psy, sx, sy) {
  const r = settings.eraserSize / 2;
  const d = Math.hypot(sx - psx, sy - psy);
  const n = Math.max(1, Math.ceil(d / (r * 0.6)));
  for (let i = 1; i <= n; i++) eraseAt(psx + (sx - psx) * i / n, psy + (sy - psy) * i / n);
}
function eraseAt(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  const r = settings.eraserSize / 2 / view.s;
  const box = { x: wx - r, y: wy - r, w: 2 * r, h: 2 * r };
  const items = page().items;
  let out = null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let repl = undefined; // undefined = sin cambio, [] = eliminar, [..] = reemplazo
    if (rectsIntersect(box, itemBBox(it))) {
      if (it.t === 's') {
        if (settings.eraserMode === 'stroke') {
          if (distToStroke(wx, wy, it.pts) <= r + it.w / 2) repl = [];
        } else {
          const runs = eraseFromStroke(it.pts, wx, wy, r + it.w / 2);
          if (runs) repl = runs.map(pts => ({ ...it, id: uid(), pts: roundPts(pts) }));
        }
      } else if (settings.eraserMode === 'stroke') {
        const b = itemBBox(it);
        if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) repl = [];
      }
    }
    if (repl !== undefined) {
      if (!out) out = items.slice(0, i);
      out.push(...repl);
      cur.changed = true;
    } else if (out) out.push(it);
  }
  if (out) { page().items = out; renderStatic(); }
}
function endErase() {
  if (!cur.changed) dropSnapshot();
  else { if (selection.length) clearSelection(); afterChange(); }
}

// ---------- Selección ----------
function hitItem(wx, wy) {
  const items = page().items, tol = 12 / view.s;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i], b = itemBBox(it);
    if (wx < b.x - tol || wx > b.x + b.w + tol || wy < b.y - tol || wy > b.y + b.h + tol) continue;
    if (it.t === 's') { if (distToStroke(wx, wy, it.pts) <= tol + it.w / 2) return it; }
    else return it;
  }
  return null;
}
function withGroup(it) {
  if (!it.g) return [it];
  return page().items.filter(x => x.g === it.g);
}
function startSelect(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  cur.wx0 = wx; cur.wy0 = wy; cur.wx = wx; cur.wy = wy;
  if (selection.length) {
    const r = selBBoxScreen();
    if (Math.hypot(sx - (r.x + r.w), sy - (r.y + r.h)) < 26) return beginTransform('sel-scale');
    if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return beginTransform('sel-move');
  }
  const hit = hitItem(wx, wy);
  if (hit) { setSelection(withGroup(hit)); return beginTransform('sel-move'); }
  clearSelection();
  cur.kind = 'sel-rect';
}
function beginTransform(kind) {
  cur.kind = kind;
  cur.orig = selection.slice();
  cur.idx = cur.orig.map(it => page().items.indexOf(it));
  cur.bb = unionBBox(cur.orig);
  snapshot(); cur.snap = true;
}
function moveSelect(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  cur.wx = wx; cur.wy = wy;
  if (cur.kind === 'sel-rect') return;
  let next;
  if (cur.kind === 'sel-move') {
    const dx = wx - cur.wx0, dy = wy - cur.wy0;
    next = cur.orig.map(it => moveItem(it, dx, dy));
  } else {
    const b = cur.bb;
    const fx = (wx - b.x) / Math.max(1, cur.wx0 - b.x), fy = (wy - b.y) / Math.max(1, cur.wy0 - b.y);
    const f = Math.max(0.08, Math.min(12, (fx + fy) / 2));
    next = cur.orig.map(it => scaleItem(it, b.x, b.y, f));
  }
  const items = page().items.slice();
  cur.idx.forEach((i, k) => { if (i >= 0) items[i] = next[k]; });
  page().items = items;
  selection = next;
  renderStatic();
}
function endSelect() {
  if (cur.kind === 'sel-rect') {
    const x0 = Math.min(cur.wx0, cur.wx), y0 = Math.min(cur.wy0, cur.wy);
    const rect = { x: x0, y: y0, w: Math.abs(cur.wx - cur.wx0), h: Math.abs(cur.wy - cur.wy0) };
    if (rect.w * view.s < 6 && rect.h * view.s < 6) return clearSelection();
    const picked = page().items.filter(it => {
      const b = itemBBox(it), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
    });
    setSelection(picked);
    return;
  }
  if (cur.travel < 3) { dropSnapshot(); return; }
  afterChange();
}
function moveItem(it, dx, dy) {
  if (it.t === 's') return { ...it, pts: roundPts(translatePts(it.pts, dx, dy)) };
  return { ...it, x: it.x + dx, y: it.y + dy };
}
function scaleItem(it, ox, oy, f) {
  if (it.t === 's') return { ...it, pts: roundPts(scalePts(it.pts, ox, oy, f)), w: Math.max(0.8, it.w * f) };
  return { ...it, x: ox + (it.x - ox) * f, y: oy + (it.y - oy) * f, w: it.w * f, h: it.h * f, scale: (it.scale || 1) * f };
}

$('#sel-bar').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !selection.length) return;
  const act = b.dataset.sel;
  if (act === 'delete') {
    snapshot();
    const set = new Set(selection);
    page().items = page().items.filter(it => !set.has(it));
    clearSelection(); afterChange();
  } else if (act === 'dup') {
    snapshot();
    const gmap = new Map();
    const copies = selection.map(it => {
      const c = moveItem(it, 30, 30); c.id = uid();
      if (it.g) { if (!gmap.has(it.g)) gmap.set(it.g, uid()); c.g = gmap.get(it.g); }
      return c;
    });
    page().items = page().items.concat(copies);
    setSelection(copies); afterChange();
  } else if (act === 'front') {
    snapshot();
    const set = new Set(selection);
    page().items = page().items.filter(it => !set.has(it)).concat(selection);
    afterChange();
  } else if (act === 'crop') openCrop(selection[0]);
  else if (act === 'edit') { if (selection[0].t === 'f') openFormula(selection[0]); else openElementEdit(selection[0]); }
});

// ============================================================
// Botón del pulgar
// ============================================================
const thumb = $('#thumb');
function updateThumbIcon() {
  thumb.innerHTML = settings.thumb === 'laser' ? ICONS.laser : ICONS.eraser;
  thumb.classList.toggle('laser', settings.thumb === 'laser');
  thumb.setAttribute('aria-label', settings.thumb === 'laser' ? 'Mantén presionado para el puntero láser' : 'Mantén presionado para borrar');
}
thumb.addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation();
  try { thumb.setPointerCapture(e.pointerId); } catch {}
  thumbHeld = true; thumb.classList.add('held');
});
const releaseThumb = () => { thumbHeld = false; thumb.classList.remove('held'); };
thumb.addEventListener('pointerup', releaseThumb);
thumb.addEventListener('pointercancel', releaseThumb);
thumb.addEventListener('lostpointercapture', releaseThumb);

// ============================================================
// Barra de herramientas y popovers
// ============================================================
function setupToolbar() {
  const map = { pen: 'pen', eraser: 'eraser', laser: 'laser', select: 'select' };
  for (const [k, ic] of Object.entries(map)) $(`[data-tool="${k}"]`).innerHTML = ICONS[ic] + (k === 'pen' ? '<i></i>' : '');
  $('[data-act="undo"]').innerHTML = ICONS.undo;
  $('[data-act="redo"]').innerHTML = ICONS.redo;
  $('[data-pop="insert"]').innerHTML = ICONS.insert;
  $('[data-pop="bg"]').innerHTML = ICONS.bg;
  $('[data-pop="menu"]').innerHTML = ICONS.menu;
  updatePenDot();
}
function updatePenDot() { const i = $('[data-tool="pen"] i'); if (i) i.style.background = settings.color; }

function setTool(t) {
  tool = t;
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  if (t !== 'select') clearSelection();
}

let openPop = null;
function closePopovers() {
  if (!openPop) return false;
  openPop.classList.add('hidden'); openPop = null;
  return true;
}
function showPop(id, anchor) {
  const pop = $('#pop-' + id);
  if (openPop === pop) { closePopovers(); return; }
  closePopovers();
  pop.classList.remove('hidden');
  openPop = pop;
  const r = anchor.getBoundingClientRect();
  const ph = pop.offsetHeight, pw = pop.offsetWidth;
  if (anchor.closest('#hud')) {
    pop.style.top = (r.bottom + 6) + 'px';
    if (settings.left) { pop.style.right = ''; pop.style.left = Math.max(6, r.left) + 'px'; }
    else { pop.style.left = ''; pop.style.right = Math.max(6, cw - r.right) + 'px'; }
    return;
  }
  let top = Math.max(6, Math.min(ch - ph - 6, r.top + r.height / 2 - ph / 2));
  pop.style.top = top + 'px';
  if (settings.left) { pop.style.left = ''; pop.style.right = (cw - r.left + 8) + 'px'; }
  else { pop.style.right = ''; pop.style.left = Math.min(cw - pw - 6, r.right + 8) + 'px'; }
}

function onBarClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tool) {
    const t = b.dataset.tool;
    if (tool === t && (t === 'pen' || t === 'eraser')) { syncPopovers(); showPop(t, b); return; }
    closePopovers(); setTool(t); return;
  }
  if (b.dataset.act === 'undo') { closePopovers(); undo(); }
  if (b.dataset.act === 'redo') { closePopovers(); redo(); }
  if (b.dataset.act === 'zoom') {
    closePopovers();
    const next = view.z < 1.5 ? 2 : view.z < 2.5 ? 3 : 1;
    setZoom(next); renderStatic(); renderLive();
  }
  if (b.dataset.pop) { syncPopovers(); showPop(b.dataset.pop, b); }
}
$('#toolbar').addEventListener('click', onBarClick);
$('#hud').addEventListener('click', onBarClick);

function syncPopovers() {
  // lápiz
  const cols = $('#pop-pen .colors');
  if (!cols.children.length) {
    for (const c of COLORS) {
      const btn = document.createElement('button');
      btn.style.background = c; btn.dataset.color = c; btn.setAttribute('aria-label', 'Color ' + c);
      if (c === '#ffffff') btn.style.boxShadow = 'inset 0 0 0 1px #94a3b8';
      cols.appendChild(btn);
    }
  }
  [...cols.children].forEach(b => b.classList.toggle('on', b.dataset.color === settings.color));
  $('#pen-width').value = settings.width; $('#pen-width-val').textContent = settings.width;
  $('#pen-hl').checked = settings.hl; $('#pen-shapes').checked = settings.shapes;
  $('#nudge-val').textContent = `${fmt(settings.offX)}, ${fmt(settings.offY)}`;
  // borrador
  $('#eraser-size').value = settings.eraserSize; $('#eraser-size-val').textContent = settings.eraserSize;
  $$('input[name="emode"]').forEach(r => { r.checked = r.value === settings.eraserMode; });
  // páginas
  $('#pg-label').textContent = `${doc.cur + 1} / ${doc.pages.length}`;
  // fondo
  const grid = $('#pop-bg .bg-grid');
  if (!grid.children.length) {
    for (const bg of BACKGROUNDS) {
      const btn = document.createElement('button'); btn.dataset.bg = bg.id;
      const cv = document.createElement('canvas'); cv.width = 152; cv.height = 92;
      btn.appendChild(cv);
      const sp = document.createElement('span'); sp.textContent = bg.name; btn.appendChild(sp);
      grid.appendChild(btn);
      drawBgThumb(cv, bg.id);
    }
  }
  [...grid.children].forEach(b => b.classList.toggle('on', b.dataset.bg === (page().bg || 'grid')));
  $('#axis-unit').value = String(page().unit || 1);
  $('#unit-row').classList.toggle('hidden', !['cartesian', 'numberline'].includes(page().bg));
}
const fmt = (v) => (Math.round(v * 10) / 10).toString();

$('#pop-pen').addEventListener('click', (e) => {
  const c = e.target.closest('[data-color]');
  if (c) {
    settings.color = c.dataset.color;
    if (settings.color === '#facc15') settings.hl = true;
    syncPopovers(); updatePenDot(); saveSettings();
  }
  const n = e.target.closest('[data-nudge]');
  if (n) {
    const [dx, dy] = n.dataset.nudge.split(',').map(Number);
    settings.offX += dx; settings.offY += dy;
    syncPopovers(); saveSettings();
  }
});
$('#pen-width').addEventListener('input', (e) => { settings.width = +e.target.value; $('#pen-width-val').textContent = settings.width; saveSettings(); });
$('#pen-hl').addEventListener('change', (e) => { settings.hl = e.target.checked; saveSettings(); });
$('#pen-shapes').addEventListener('change', (e) => { settings.shapes = e.target.checked; saveSettings(); });
$('#eraser-size').addEventListener('input', (e) => { settings.eraserSize = +e.target.value; $('#eraser-size-val').textContent = settings.eraserSize; saveSettings(); });
$$('input[name="emode"]').forEach(r => r.addEventListener('change', () => { settings.eraserMode = r.value; saveSettings(); }));

$('#pop-bg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bg]'); if (!b) return;
  page().bg = b.dataset.bg;
  syncPopovers(); renderStatic(); markDirty();
});
$('#axis-unit').addEventListener('change', (e) => { page().unit = +e.target.value; renderStatic(); markDirty(); });

$('#pop-pages').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pg]'); if (!b) return;
  const a = b.dataset.pg;
  if (a === 'prev' && doc.cur > 0) goPage(doc.cur - 1);
  if (a === 'next') { if (doc.cur < doc.pages.length - 1) goPage(doc.cur + 1); else { addPage(); } }
  if (a === 'new') { addPage(); closePopovers(); }
  if (a === 'dup') {
    const p = page();
    doc.pages.splice(doc.cur + 1, 0, { id: uid(), bg: p.bg, unit: p.unit, items: p.items.slice() });
    goPage(doc.cur + 1); closePopovers(); toast('Página duplicada');
  }
  if (a === 'clear') {
    if (!page().items.length) return;
    snapshot(); page().items = []; clearSelection(); afterChange(); closePopovers();
  }
  if (a === 'delete') {
    if (doc.pages.length === 1) { snapshot(); page().items = []; afterChange(); closePopovers(); return; }
    if (!confirm('¿Eliminar esta página?')) return;
    doc.pages.splice(doc.cur, 1);
    goPage(Math.min(doc.cur, doc.pages.length - 1)); closePopovers();
  }
  syncPopovers();
});
function addPage() {
  doc.pages.splice(doc.cur + 1, 0, newPage(page().bg));
  goPage(doc.cur + 1);
  toast(`Página ${doc.cur + 1}`);
}
function goPage(i) {
  doc.cur = i;
  clearSelection();
  setZoom(1);
  updatePageBadge(); updateUndoButtons();
  renderStatic(); renderLive(); markDirty();
}
function updatePageBadge() { $('#page-badge').textContent = `${doc.cur + 1}/${doc.pages.length}`; }

$('#pop-insert').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ins]'); if (!b) return;
  closePopovers();
  const a = b.dataset.ins;
  if (a === 'formula') openFormula();
  if (a === 'graph') openGraph();
  if (a === 'elements') openElements();
  if (a === 'inbox') window.dispatchEvent(new Event('open-inbox'));
  if (a === 'image') $('#file-img').click();
  if (a === 'paste') pasteImage();
});

$('#pop-menu').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-menu]'); if (!b) return;
  closePopovers();
  const a = b.dataset.menu;
  if (a === 'home') goHome();
  if (a === 'calibrate') openCalibration();
  if (a === 'settings') openSettings();
  if (a === 'pdf') exportPdf();
});

// ============================================================
// Diálogos genéricos
// ============================================================
function openDlg(id) { closePopovers(); $(id).classList.remove('hidden'); }
function closeDlg(id) { $(id).classList.add('hidden'); hideMathKeyboard(); }
$$('.dlg').forEach(d => {
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.closest('[data-close]')) { d.classList.add('hidden'); hideMathKeyboard(); }
  });
});
function anyDialogOpen() { return $$('.dlg').some(d => !d.classList.contains('hidden')) || !$('#calib').classList.contains('hidden'); }

let toastTimer = 0;
function toast(msg, ms = 1800) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function viewCenterWorld() {
  const a = availRect();
  return toWorld(a.x + a.w / 2, a.y + a.h / 2);
}
function visibleWorldSize() { const a = availRect(); return [a.w / view.s, a.h / view.s]; }

// ============================================================
// Editor visual (MathLive) — se carga solo cuando hace falta
// ============================================================
let mathkitP = null;
function loadMathKit() {
  if (window.MathKit) return Promise.resolve(window.MathKit);
  if (!mathkitP) mathkitP = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/mathkit.js';
    sc.onload = () => res(window.MathKit);
    sc.onerror = () => { mathkitP = null; rej(new Error('No se pudo cargar el editor de ecuaciones')); };
    document.head.appendChild(sc);
  });
  return mathkitP;
}
const cleanTex = (t) => (t || '').replace(/\\placeholder(\[[^\]]*\])?\{[^}]*\}/g, '').trim();
function hideMathKeyboard() { try { window.mathVirtualKeyboard && window.mathVirtualKeyboard.hide(); } catch {} }
function mountField(wrapSel, value) {
  return loadMathKit().then((MK) => {
    const wrap = $(wrapSel);
    wrap.innerHTML = '';
    const mf = MK.makeField(wrap, value);
    setTimeout(() => { mf.focus(); try { window.mathVirtualKeyboard.show({ animate: true }); } catch {} }, 80);
    return mf;
  }).catch((err) => { $(wrapSel).innerHTML = `<span class="mf-loading">${err.message}</span>`; throw err; });
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============================================================
// Fórmulas
// ============================================================
let editingFormula = null;
let texField = null;
function openFormula(item = null) {
  editingFormula = item;
  $('#tex-size').value = item ? String(item.size || 1) : '1';
  $('#tex-ok').textContent = item ? 'Guardar' : 'Insertar';
  openDlg('#dlg-formula');
  texField = null;
  mountField('#tex-wrap', item ? item.tex : '').then(mf => { texField = mf; }).catch(() => {});
  loadMathJax().catch(() => {});
}
$('#tex-ok').addEventListener('click', async () => {
  if (!texField) return;
  const tex = cleanTex(texField.value);
  if (!tex) { toast('Escribe una fórmula'); return; }
  try { await loadMathJax(); } catch (err) { toast(err.message); return; }
  let r;
  const color = editingFormula ? editingFormula.color : (settings.color === '#ffffff' ? '#111827' : settings.color);
  try { r = texToSvg(tex, color); } catch (err) { toast('Revisa la fórmula: ' + err.message, 2600); return; }
  const size = +$('#tex-size').value;
  const ex = 20 * size;
  const w = r.wEx * ex, h = r.hEx * ex;
  const src = svgDataUrl(r.svg, Math.ceil(w * 2), Math.ceil(h * 2));
  snapshot();
  if (editingFormula) {
    const old = editingFormula;
    const it = { ...old, tex, size, src, w: w * (old.w / (old.baseW || old.w)) || w, h: h * (old.w / (old.baseW || old.w)) || h, baseW: w };
    page().items = page().items.map(x => x === old ? it : x);
    setSelection([it]);
  } else {
    const [cx, cy] = viewCenterWorld();
    const it = { t: 'f', id: uid(), tex, size, color, src, x: cx - w / 2, y: cy - h / 2, w, h, baseW: w };
    page().items = page().items.concat([it]);
    setTool('select'); setSelection([it]);
  }
  closeDlg('#dlg-formula');
  afterChange();
});

// ============================================================
// Gráficas (siempre dentro de un plano cartesiano arrastrable)
// ============================================================
const GRAPH_COLORS = ['#dc2626', '#2563eb', '#16a34a', '#7c3aed', '#ea580c', '#111827'];
let fxField = null, fxTarget = null, fxColor = GRAPH_COLORS[0];
function openGraph(target = null) {
  fxTarget = target;
  $('#fx-err').textContent = '';
  const sw = $('#fx-colors');
  if (!sw.children.length) for (const c of GRAPH_COLORS) {
    const b = document.createElement('button'); b.style.background = c; b.dataset.c = c;
    b.addEventListener('click', () => { fxColor = c; [...sw.children].forEach(x => x.classList.toggle('on', x.dataset.c === c)); });
    sw.appendChild(b);
  }
  const plane = target || findPlane();
  const used = new Set((plane?.graphs || []).map(g => g.color));
  fxColor = GRAPH_COLORS.find(c => !used.has(c)) || GRAPH_COLORS[0];
  [...sw.children].forEach(x => x.classList.toggle('on', x.dataset.c === fxColor));
  openDlg('#dlg-graph');
  fxField = null;
  mountField('#fx-wrap', '').then(mf => {
    fxField = mf;
    mf.addEventListener('input', () => {
      $('#fx-err').textContent = '';
      $('#fx-prefix').style.visibility = mf.value.includes('=') ? 'hidden' : 'visible';
    });
    $('#fx-prefix').style.visibility = 'visible';
  }).catch(() => {});
}
function findPlane() {
  if (selection.length === 1 && selection[0].t === 'e' && selection[0].kind === 'plane') return selection[0];
  const planes = page().items.filter(it => it.t === 'e' && it.kind === 'plane');
  return planes[planes.length - 1] || null;
}
function graphSpec(latex, MK) {
  const s = cleanTex(latex);
  if (!s) throw new Error('Escribe una ecuación');
  const parts = s.split('=');
  const isY = (t) => /^(y|f\(x\)|f\\left\(x\\right\))$/.test(t.replace(/\s+/g, ''));
  let kind, f;
  if (parts.length === 1) { f = MK.compileReal(s); kind = 'fn'; }
  else if (parts.length === 2) {
    const [L, R] = parts.map(t => t.trim());
    if (!L || !R) throw new Error('Falta un lado de la ecuación');
    if (isY(L) && !/(^|[^a-z\\])y/.test(R)) { f = MK.compileReal(R); kind = 'fn'; }
    else if (isY(R) && !/(^|[^a-z\\])y/.test(L)) { f = MK.compileReal(L); kind = 'fn'; }
    else { f = MK.compileReal(`\\left(${L}\\right)-\\left(${R}\\right)`); kind = 'imp'; }
  } else throw new Error('Usa un solo signo =');
  const ok = new Set(kind === 'fn' ? ['x'] : ['x', 'y']);
  const extra = f.symbols.filter(v => !ok.has(v) && !['e', 'ExponentialE', 'Pi', 'pi', 'Pi'].includes(v));
  if (extra.length) throw new Error(`No sé cuánto vale ${extra.join(', ')}. Usa solo x${kind === 'imp' ? ' e y' : ''}.`);
  return { kind, f };
}
function sampleGraph(spec, plane) {
  if (spec.kind === 'fn') return { mode: 'fn', segs: sampleExplicit(spec.f, plane) };
  return { mode: 'seg', segs: sampleImplicit(spec.f, plane) };
}
$('#fx-ok').addEventListener('click', async () => {
  if (!fxField) return;
  const MK = await loadMathKit();
  const latex = cleanTex(fxField.value);
  let spec;
  try { spec = graphSpec(latex, MK); } catch (err) { $('#fx-err').textContent = err.message; return; }
  let plane = fxTarget && page().items.includes(fxTarget) ? fxTarget : findPlane();
  let created = false;
  if (!plane) {
    const [cx, cy] = viewCenterWorld();
    plane = newElement('plane', cx, cy, uid);
    const [vw, vh] = visibleWorldSize();
    const k = Math.min(1, vw * 0.85 / plane.w, vh * 0.85 / plane.h);
    plane = scaleItem(plane, cx, cy, k);
    created = true;
  }
  const g = { latex, color: fxColor, ...sampleGraph(spec, plane) };
  if (!g.segs.length) { $('#fx-err').textContent = 'La gráfica no pasa por esta zona del plano. Cambia el rango en Editar.'; return; }
  const nu = { ...plane, graphs: [...(plane.graphs || []), g] };
  snapshot();
  page().items = created ? page().items.concat([nu]) : page().items.map(x => x === plane ? nu : x);
  closeDlg('#dlg-graph');
  setTool('select'); setSelection([nu]);
  afterChange();
});

// ============================================================
// Elementos
// ============================================================
function openElements() {
  const grid = $('#dlg-elements .el-grid');
  if (!grid.children.length) {
    ELEMENTS.forEach((el, i) => {
      const b = document.createElement('button'); b.dataset.kind = el.kind; b.style.animationDelay = (i * 40) + 'ms';
      const cv = document.createElement('canvas'); cv.width = 360; cv.height = 168; b.appendChild(cv);
      const sp = document.createElement('span'); sp.textContent = el.name; b.appendChild(sp);
      grid.appendChild(b);
      drawElementThumb(cv, el.kind);
    });
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]'); if (!b) return;
      insertElement(b.dataset.kind);
    });
  } else [...grid.children].forEach(b => { b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; });
  openDlg('#dlg-elements');
}
function insertElement(kind) {
  const [cx, cy] = viewCenterWorld();
  let it = newElement(kind, cx, cy, uid);
  const [vw, vh] = visibleWorldSize();
  const k = Math.min(1, vw * 0.8 / it.w, vh * 0.8 / it.h);
  if (k < 1) it = scaleItem(it, cx, cy, k);
  snapshot();
  page().items = page().items.concat([it]);
  closeDlg('#dlg-elements');
  setTool('select'); setSelection([it]);
  afterChange();
}

let editing = null;
function numField(label, id, v) { return `<div class="ed-row"><label for="${id}">${label}</label><input type="number" id="${id}" value="${v}" step="any"></div>`; }
async function openElementEdit(it) {
  editing = it;
  const body = $('#edit-body');
  const names = Object.fromEntries(ELEMENTS.map(e => [e.kind, e.name]));
  $('#edit-title').textContent = names[it.kind] || 'Editar';
  if (it.kind === 'plane') {
    body.innerHTML = `<div class="ed-row"><label>Eje x</label>de <input type="number" id="ed-xmin" value="${it.xmin}" step="any"> a <input type="number" id="ed-xmax" value="${it.xmax}" step="any"></div>
      <div class="ed-row"><label>Eje y</label>de <input type="number" id="ed-ymin" value="${it.ymin}" step="any"> a <input type="number" id="ed-ymax" value="${it.ymax}" step="any"></div>
      <div class="ed-row"><label class="chk"><input type="checkbox" id="ed-grid" ${it.grid !== false ? 'checked' : ''}> Cuadrícula</label></div>
      <div class="ed-graphs" id="ed-graphs"></div>
      <button class="ed-add" id="ed-addgraph">＋ Añadir gráfica a este plano</button>`;
    editing.graphsDraft = (it.graphs || []).slice();
    renderGraphList();
    $('#ed-addgraph').onclick = () => { closeDlg('#dlg-edit'); openGraph(it); };
  } else if (it.kind === 'numberline') {
    body.innerHTML = numField('Desde', 'ed-min', it.min) + numField('Hasta', 'ed-max', it.max) + numField('Cada', 'ed-step', it.step);
  } else if (it.kind === 'venn2' || it.kind === 'venn3') {
    const n = it.kind === 'venn2' ? 2 : 3;
    body.innerHTML = [...Array(n)].map((_, i) => `<div class="ed-row"><label>Conjunto ${i + 1}</label><input type="text" id="ed-l${i}" value="${escapeHtml(it.labels[i] || '')}" maxlength="12"></div>`).join('');
  } else if (it.kind === 'unitcircle') {
    body.innerHTML = `<div class="ed-row"><label>Mostrar</label><select id="ed-mode">
      <option value="deg">Grados</option><option value="rad">Radianes</option><option value="coords">Coordenadas (cos, sen)</option></select></div>`;
    $('#ed-mode').value = it.mode;
  } else if (it.kind === 'table') {
    body.innerHTML = numField('Filas', 'ed-rows', it.rows) + numField('Columnas', 'ed-cols', it.cols) +
      `<div class="ed-row"><label>Encabezados</label><input type="text" id="ed-head" style="width:220px" value="${escapeHtml((it.head || []).join(', '))}" placeholder="x, y"></div>`;
  }
  openDlg('#dlg-edit');
}
async function renderGraphList() {
  const box = $('#ed-graphs'); if (!box) return;
  box.innerHTML = editing.graphsDraft.length ? '' : '<div class="hint">Este plano aún no tiene gráficas.</div>';
  let mj = null;
  try { await loadMathJax(); mj = true; } catch {}
  editing.graphsDraft.forEach((g, i) => {
    const row = document.createElement('div'); row.className = 'ed-graph';
    let tex = escapeHtml(g.latex);
    if (mj) { try { tex = texToSvg(g.latex, '#111').svg; } catch {} }
    row.innerHTML = `<i style="background:${g.color}"></i><div class="tex">${tex}</div><button>Quitar</button>`;
    row.querySelector('button').onclick = () => { editing.graphsDraft.splice(i, 1); renderGraphList(); };
    box.appendChild(row);
  });
}
const num = (id, d) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : d; };
$('#edit-ok').addEventListener('click', async () => {
  const it = editing; if (!it) return;
  let nu = { ...it }; delete nu.graphsDraft;
  if (it.kind === 'plane') {
    const xmin = num('#ed-xmin', it.xmin), xmax = num('#ed-xmax', it.xmax), ymin = num('#ed-ymin', it.ymin), ymax = num('#ed-ymax', it.ymax);
    if (!(xmax > xmin) || !(ymax > ymin)) { toast('El inicio del eje debe ser menor que el final'); return; }
    Object.assign(nu, { xmin, xmax, ymin, ymax, grid: $('#ed-grid').checked });
    // conserva el centro y cabe en la caja que ocupaba antes
    const ratio = (ymax - ymin) / (xmax - xmin);
    const boxW = it.w, boxH = Math.max(it.h, it.w * 0.6);
    nu.w = Math.min(boxW, boxH / ratio); nu.h = nu.w * ratio;
    nu.x = it.x + it.w / 2 - nu.w / 2; nu.y = it.y + it.h / 2 - nu.h / 2;
    const changed = xmin !== it.xmin || xmax !== it.xmax || ymin !== it.ymin || ymax !== it.ymax;
    let graphs = it.graphsDraft || it.graphs || [];
    if (changed && graphs.length) {
      const MK = await loadMathKit();
      graphs = graphs.map(g => { try { return { ...g, ...sampleGraph(graphSpec(g.latex, MK), nu) }; } catch { return g; } });
    }
    nu.graphs = graphs;
  } else if (it.kind === 'numberline') {
    const min = num('#ed-min', it.min), max = num('#ed-max', it.max), step = Math.abs(num('#ed-step', it.step));
    if (!(max > min) || !(step > 0) || (max - min) / step > 200) { toast('Revisa el rango y el paso'); return; }
    Object.assign(nu, { min, max, step });
  } else if (it.kind === 'venn2' || it.kind === 'venn3') {
    nu.labels = [0, 1, 2].slice(0, it.kind === 'venn2' ? 2 : 3).map(i => $('#ed-l' + i).value.trim() || 'ABC'[i]);
  } else if (it.kind === 'unitcircle') nu.mode = $('#ed-mode').value;
  else if (it.kind === 'table') {
    const rows = Math.round(Math.min(30, Math.max(1, num('#ed-rows', it.rows))));
    const cols = Math.round(Math.min(10, Math.max(1, num('#ed-cols', it.cols))));
    nu.w = it.w * cols / it.cols; nu.h = it.h * rows / it.rows;
    Object.assign(nu, { rows, cols, head: $('#ed-head').value.split(',').map(s => s.trim()) });
  }
  delete it.graphsDraft;
  snapshot();
  page().items = page().items.map(x => x === it ? nu : x);
  closeDlg('#dlg-edit');
  setSelection([nu]);
  afterChange();
});

// ============================================================
// Imágenes
// ============================================================
$('#file-img').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (file) insertImageBlob(file);
});
async function pasteImage() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.read) throw new Error();
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find(t => t.startsWith('image/'));
      if (type) { insertImageBlob(await it.getType(type)); return; }
    }
    toast('No hay ninguna imagen copiada');
  } catch {
    toast('No se pudo leer el portapapeles. Usa "Imagen de la galería".', 2600);
  }
}
document.addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (f) { e.preventDefault(); insertImageBlob(f); }
});
function blobToImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { res(im); URL.revokeObjectURL(url); };
    im.onerror = () => { rej(new Error('Imagen no válida')); URL.revokeObjectURL(url); };
    im.src = url;
  });
}
function imageToDataUrl(im, sx = 0, sy = 0, sw = im.naturalWidth, sh = im.naturalHeight, max = 1800) {
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  c.getContext('2d').drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
  let url = c.toDataURL('image/webp', 0.9);
  if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/png');
  return { url, w: c.width, h: c.height };
}
async function insertImageBlob(blob) {
  try {
    const im = await blobToImage(blob);
    const { url, w, h } = imageToDataUrl(im);
    const [vw, vh] = visibleWorldSize();
    const k = Math.min(vw * 0.6 / w, vh * 0.6 / h);
    const [cx, cy] = viewCenterWorld();
    const it = { t: 'i', id: uid(), src: url, x: cx - w * k / 2, y: cy - h * k / 2, w: w * k, h: h * k };
    snapshot();
    page().items = page().items.concat([it]);
    setTool('select'); setSelection([it]);
    afterChange();
    toast('Arrastra para mover · esquina azul para cambiar tamaño');
  } catch (err) { toast(err.message); }
}

// ---------- Recorte ----------
let crop = null;
function openCrop(item) {
  const im = getImage(item.src);
  if (!im.complete) { toast('Cargando imagen…'); return; }
  openDlg('#dlg-crop');
  const cv = $('#crop-cv');
  requestAnimationFrame(() => {
    const r = cv.getBoundingClientRect();
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    const W = im.naturalWidth, H = im.naturalHeight;
    const k = Math.min(r.width / W, r.height / H) * 0.94;
    crop = { item, im, k, ox: (r.width - W * k) / 2, oy: (r.height - H * k) / 2, rect: { x: 0, y: 0, w: W, h: H }, drag: null };
    drawCrop();
  });
}
function drawCrop() {
  const cv = $('#crop-cv'), c = cv.getContext('2d'), { im, k, ox, oy, rect } = crop;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, cv.width, cv.height);
  c.drawImage(im, ox, oy, im.naturalWidth * k, im.naturalHeight * k);
  const x = ox + rect.x * k, y = oy + rect.y * k, w = rect.w * k, h = rect.h * k;
  c.fillStyle = 'rgba(0,0,0,.55)';
  c.fillRect(ox, oy, im.naturalWidth * k, y - oy);
  c.fillRect(ox, y + h, im.naturalWidth * k, oy + im.naturalHeight * k - y - h);
  c.fillRect(ox, y, x - ox, h);
  c.fillRect(x + w, y, ox + im.naturalWidth * k - x - w, h);
  c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(x, y, w, h);
  c.fillStyle = '#3b82f6';
  for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h], [x + w / 2, y], [x + w / 2, y + h], [x, y + h / 2], [x + w, y + h / 2]]) {
    c.beginPath(); c.arc(hx, hy, 8, 0, Math.PI * 2); c.fill();
  }
}
{
  const cv = $('#crop-cv');
  cv.addEventListener('pointerdown', (e) => {
    if (!crop || crop.drag) return;
    cv.setPointerCapture(e.pointerId);
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const { k, ox, oy, rect } = crop;
    const x0 = ox + rect.x * k, y0 = oy + rect.y * k, x1 = x0 + rect.w * k, y1 = y0 + rect.h * k;
    const T = 26;
    const edges = { l: Math.abs(mx - x0) < T, r: Math.abs(mx - x1) < T, t: Math.abs(my - y0) < T, b: Math.abs(my - y1) < T };
    const within = mx > x0 - T && mx < x1 + T && my > y0 - T && my < y1 + T;
    if (!within) return;
    const any = edges.l || edges.r || edges.t || edges.b;
    crop.drag = { id: e.pointerId, mx, my, start: { ...rect }, edges: any ? edges : null };
  });
  cv.addEventListener('pointermove', (e) => {
    if (!crop || !crop.drag || crop.drag.id !== e.pointerId) return;
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const d = crop.drag, s = d.start, k = crop.k, W = crop.im.naturalWidth, H = crop.im.naturalHeight;
    const dx = (mx - d.mx) / k, dy = (my - d.my) / k, min = 20 / k;
    const rect = { ...s };
    if (!d.edges) {
      rect.x = Math.max(0, Math.min(W - s.w, s.x + dx)); rect.y = Math.max(0, Math.min(H - s.h, s.y + dy));
    } else {
      if (d.edges.l) { rect.x = Math.max(0, Math.min(s.x + s.w - min, s.x + dx)); rect.w = s.x + s.w - rect.x; }
      if (d.edges.r) rect.w = Math.max(min, Math.min(W - s.x, s.w + dx));
      if (d.edges.t) { rect.y = Math.max(0, Math.min(s.y + s.h - min, s.y + dy)); rect.h = s.y + s.h - rect.y; }
      if (d.edges.b) rect.h = Math.max(min, Math.min(H - s.y, s.h + dy));
    }
    crop.rect = rect; drawCrop();
  });
  const end = (e) => { if (crop && crop.drag && crop.drag.id === e.pointerId) crop.drag = null; };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
}
$('#crop-ok').addEventListener('click', () => {
  if (!crop) return;
  const { item, im, rect } = crop;
  const W = im.naturalWidth, H = im.naturalHeight;
  const { url } = imageToDataUrl(im, rect.x, rect.y, rect.w, rect.h, 2400);
  const sx = item.w / W, sy = item.h / H;
  const it = { ...item, id: uid(), src: url, x: item.x + rect.x * sx, y: item.y + rect.y * sy, w: rect.w * sx, h: rect.h * sy };
  snapshot();
  page().items = page().items.map(x => x === item ? it : x);
  setSelection([it]);
  closeDlg('#dlg-crop'); crop = null;
  afterChange();
});

// ============================================================
// PDF
// ============================================================
async function exportPdf() {
  toast('Generando PDF…', 10000);
  try {
    const pdf = await buildPdf(doc.pages);
    const r = await savePdf(pdf, `pizarra_${fileStamp()}.pdf`);
    toast(r === 'shared' ? 'PDF listo' : 'PDF descargado');
  } catch (err) {
    console.error(err);
    toast('No se pudo exportar: ' + (err.message || err), 3000);
  }
}

// ============================================================
// Ajustes
// ============================================================
function openSettings() {
  $('#set-palm').value = settings.palm; $('#set-palm-val').textContent = settings.palm ? settings.palm + ' px' : 'desactivado';
  $('#set-palm-live').textContent = lastContact;
  $('#set-smooth').value = settings.smooth; $('#set-smooth-val').textContent = Math.round(settings.smooth * 100) + '%';
  $('#set-thumb').value = settings.thumb;
  $('#set-thumbshow').checked = settings.thumbShow;
  $('#set-left').checked = settings.left;
  $('#set-ghost').checked = settings.ghost;
  $('#set-hide').checked = settings.autohide;
  openDlg('#dlg-settings');
}
$('#set-palm').addEventListener('input', (e) => { settings.palm = +e.target.value; $('#set-palm-val').textContent = settings.palm ? settings.palm + ' px' : 'desactivado'; saveSettings(); });
$('#set-smooth').addEventListener('input', (e) => { settings.smooth = +e.target.value; $('#set-smooth-val').textContent = Math.round(settings.smooth * 100) + '%'; saveSettings(); });
$('#set-thumb').addEventListener('change', (e) => { settings.thumb = e.target.value; updateThumbIcon(); saveSettings(); });
$('#set-thumbshow').addEventListener('change', (e) => { settings.thumbShow = e.target.checked; thumb.classList.toggle('hidden', !settings.thumbShow); saveSettings(); });
$('#set-left').addEventListener('change', (e) => { settings.left = e.target.checked; applyHand(); saveSettings(); });
$('#set-ghost').addEventListener('change', (e) => { settings.ghost = e.target.checked; saveSettings(); });
$('#set-hide').addEventListener('change', (e) => { settings.autohide = e.target.checked; document.body.classList.toggle('autohide', settings.autohide); saveSettings(); });
function applyHand() {
  document.body.classList.toggle('left-handed', settings.left);
  document.body.classList.toggle('right-handed', !settings.left);
  setZoom(view.z); renderStatic(); renderLive();
}

// ============================================================
// Calibración
// ============================================================
const calib = { on: false, idx: 0, targets: [], samples: [], results: [], active: null, test: [], phase: 'aim' };
const cvC = $('#calib-cv');
function calibTargets() {
  const W = window.innerWidth, H = window.innerHeight;
  return [[0.14, 0.2], [0.86, 0.2], [0.5, 0.5], [0.14, 0.8], [0.86, 0.8]].map(([a, b]) => [W * a, H * b]);
}
function openCalibration(first = false) {
  closePopovers();
  calib.on = true; calib.idx = 0; calib.results = []; calib.phase = 'aim'; calib.test = []; calib.first = first;
  calib.targets = calibTargets();
  $('#calib').classList.remove('hidden');
  $('#calib-actions').classList.add('hidden');
  cvC.width = window.innerWidth * dpr; cvC.height = window.innerHeight * dpr;
  calibMsg();
  drawCalib();
}
function calibMsg() {
  const m = $('#calib-msg');
  if (calib.phase === 'aim') {
    m.innerHTML = `<span class="big">${calib.first ? 'Calibremos tu lápiz' : 'Calibración del lápiz'} · punto ${calib.idx + 1} de 5</span>
      Toca el <b>centro de la cruz roja</b> con el lápiz, <b>inclinado como cuando escribes</b>, y levántalo.`;
  }
}
function drawCalib() {
  const c = cvC.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, cvC.width, cvC.height);
  calib.targets.forEach(([x, y], i) => {
    const activeT = calib.phase === 'aim' && i === calib.idx;
    const done = i < calib.idx || calib.phase !== 'aim';
    c.strokeStyle = activeT ? '#dc2626' : done ? '#16a34a' : '#cbd5e1';
    c.lineWidth = activeT ? 2 : 1.5;
    c.beginPath();
    c.arc(x, y, activeT ? 22 : 14, 0, Math.PI * 2);
    c.moveTo(x - 34, y); c.lineTo(x + 34, y); c.moveTo(x, y - 34); c.lineTo(x, y + 34);
    c.stroke();
    if (activeT) { c.fillStyle = '#dc2626'; c.beginPath(); c.arc(x, y, 2, 0, Math.PI * 2); c.fill(); }
  });
  // marcas de toques medidos
  for (const r of calib.results) {
    c.fillStyle = 'rgba(37,99,235,.8)';
    c.beginPath(); c.arc(r.mx, r.my, 3.5, 0, Math.PI * 2); c.fill();
  }
  // trazos de prueba con el desfase nuevo
  if (calib.phase === 'test') {
    c.strokeStyle = '#111827'; c.lineWidth = 2.5; c.lineCap = 'round'; c.lineJoin = 'round';
    for (const s of calib.test) {
      c.beginPath(); s.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
    }
  }
}
const median = (arr) => { const a = arr.slice().sort((x, y) => x - y); const n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0; };
cvC.addEventListener('pointerdown', (e) => {
  if (calib.active !== null) return;
  e.preventDefault();
  try { cvC.setPointerCapture(e.pointerId); } catch {}
  calib.active = e.pointerId;
  calib.samples = [{ x: e.clientX, y: e.clientY, s: contactSize(e) }];
  $('#calib-live').textContent = `Contacto: ${(e.width || 0).toFixed(1)} × ${(e.height || 0).toFixed(1)} px`;
  if (calib.phase === 'test') calib.test.push([[e.clientX + calib.dx, e.clientY + calib.dy]]);
});
cvC.addEventListener('pointermove', (e) => {
  if (calib.active !== e.pointerId) return;
  calib.samples.push({ x: e.clientX, y: e.clientY, s: contactSize(e) });
  $('#calib-live').textContent = `Contacto: ${(e.width || 0).toFixed(1)} × ${(e.height || 0).toFixed(1)} px`;
  if (calib.phase === 'test') { calib.test[calib.test.length - 1].push([e.clientX + calib.dx, e.clientY + calib.dy]); drawCalib(); }
});
const calibUp = (e) => {
  if (calib.active !== e.pointerId) return;
  calib.active = null;
  if (calib.phase !== 'aim') return;
  const smp = calib.samples;
  const use = smp.slice(Math.floor(smp.length * 0.3)); // ignora el aterrizaje
  const mx = median(use.map(s => s.x)), my = median(use.map(s => s.y)), size = median(smp.map(s => s.s));
  const [tx, ty] = calib.targets[calib.idx];
  if (Math.hypot(tx - mx, ty - my) > 90) {
    $('#calib-msg').innerHTML = `<span class="big">Muy lejos de la cruz</span>Vuelve a tocar el centro de la cruz roja (punto ${calib.idx + 1} de 5).`;
    return;
  }
  calib.results.push({ dx: tx - mx, dy: ty - my, size, mx, my });
  calib.idx++;
  if (calib.idx < 5) { calibMsg(); drawCalib(); return; }
  finishCalibration();
};
cvC.addEventListener('pointerup', calibUp);
cvC.addEventListener('pointercancel', calibUp);

function finishCalibration() {
  const R = calib.results;
  const dx = R.reduce((a, r) => a + r.dx, 0) / R.length, dy = R.reduce((a, r) => a + r.dy, 0) / R.length;
  const spread = Math.max(...R.map(r => Math.hypot(r.dx - dx, r.dy - dy)));
  const tip = Math.max(...R.map(r => r.size));
  const reports = tip > 1.5;
  const palm = reports ? Math.round(Math.max(tip * 1.8, tip + 12)) : 0;
  calib.dx = dx; calib.dy = dy; calib.palm = palm;
  calib.phase = 'test';
  const dirY = Math.abs(dy) < 0.5 ? '' : dy < 0 ? ' (tu lápiz marcaba más abajo)' : ' (marcaba más arriba)';
  $('#calib-msg').innerHTML = `<span class="big">Listo</span>
    Corrección: <b>X ${dx >= 0 ? '+' : ''}${dx.toFixed(1)} px</b>, <b>Y ${dy >= 0 ? '+' : ''}${dy.toFixed(1)} px</b>${dirY}.<br>
    Variación entre puntos: ${spread.toFixed(1)} px${spread > 6 ? ' — <b>bastante</b>; intenta mantener la misma inclinación' : ''}.<br>
    ${reports ? `Tamaño de la punta: ${tip.toFixed(1)} px → rechazo de palma a partir de <b>${palm} px</b>.`
              : 'Tu pantalla no informa el tamaño del toque: el rechazo de palma usará solo el bloqueo de segundo toque.'}<br>
    <span style="color:#6b7280">Prueba: traza sobre las cruces para comprobarlo.</span>`;
  $('#calib-actions').classList.remove('hidden');
  drawCalib();
}
$('#calib-save').addEventListener('click', () => {
  settings.offX = Math.round(calib.dx * 10) / 10; settings.offY = Math.round(calib.dy * 10) / 10;
  settings.palm = calib.palm; settings.calibrated = true;
  saveSettings(); closeCalibration(); toast('Calibración guardada');
});
$('#calib-redo').addEventListener('click', () => openCalibration(calib.first));
$('#calib-cancel').addEventListener('click', closeCalibration);
$('#calib-close').addEventListener('click', () => {
  if (calib.first) { settings.calibrated = true; saveSettings(); }
  closeCalibration();
});
function closeCalibration() { calib.on = false; $('#calib').classList.add('hidden'); }

// ============================================================
// Botón "atrás" de Android (enviado por la app nativa)
// ============================================================
window.addEventListener('pizarraBack', () => {
  if (!$('#calib').classList.contains('hidden')) return closeCalibration();
  const dlg = $$('.dlg').find(d => !d.classList.contains('hidden'));
  if (dlg) { const c = dlg.querySelector('[data-cancel],[data-close]'); if (c) c.click(); else dlg.classList.add('hidden'); hideMathKeyboard(); return; }
  if (closePopovers()) return;
  if (!$('#card-menu').classList.contains('hidden')) return $('#card-menu').classList.add('hidden');
  if (home.visible()) return toast('Para salir, desliza desde abajo');
  if (selection.length) return clearSelection();
  goHome();
});

// Atajos de teclado (útiles en computadora)
document.addEventListener('keydown', (e) => {
  if (anyDialogOpen() || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) $('[data-sel="delete"]').click();
});
cvL.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || Math.abs(e.deltaY) > 0 && !e.shiftKey) setZoom(view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
  renderStatic(); renderLive();
}, { passive: false });

// ============================================================
// Inicio
// ============================================================
let home = null;
async function init() {
  try {
    const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (native) ctxL = cvL.getContext('2d', { desynchronized: true }) || ctxL;
  } catch {}
  const splash = runSplash();
  const s = await store.get('settings');
  if (s) settings = { ...DEFAULTS, ...s };
  await loadIndex();
  setupToolbar(); updateThumbIcon();
  thumb.classList.toggle('hidden', !settings.thumbShow);
  document.body.classList.toggle('autohide', settings.autohide);
  home = initHome(notebooksApi);
  applyHand();
  resize();
  window.addEventListener('resize', resize);
  initPcLink(appApi);
  initUpdater(appApi);
  await splash;
  home.show(false);
  if (!settings.calibrated) setTimeout(() => openCalibration(true), 900);
  // precarga el editor de ecuaciones cuando el teléfono esté libre
  setTimeout(() => { loadMathKit().catch(() => {}); }, 4000);
}
// API para los módulos de PC y actualizaciones
const appApi = {
  get home() { return home; },
  toast, insertImageBlob, saveNow: () => saveNow(),
  isBoardOpen: () => !!doc && !home.visible(),
  addPagesWithImages: (urls) => addPagesWithImages(urls),
};
function addPagesWithImages(list) {
  if (!doc) return;
  snapshot();
  const start = doc.cur + 1;
  list.forEach(({ url, w, h }, i) => {
    const k = Math.min(PAGE_W * 0.96 / w, PAGE_H * 0.96 / h);
    const it = { t: 'i', id: uid(), src: url, w: w * k, h: h * k, x: (PAGE_W - w * k) / 2, y: (PAGE_H - h * k) / 2 };
    doc.pages.splice(start + i, 0, { id: uid(), bg: 'blank', unit: 1, items: [it] });
  });
  goPage(start);
  toast(`${list.length} ${list.length === 1 ? 'página añadida' : 'páginas añadidas'}`);
}
init();

// Para pruebas automáticas
window.__pizarra = { get doc() { return doc; }, get settings() { return settings; }, get view() { return view; }, get selection() { return selection; } };
