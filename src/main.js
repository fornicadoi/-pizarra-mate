import * as store from './store.js';
import { initHome, runSplash } from './home.js';
import { correct, OneEuro, postSmooth } from './inkfilter.js';
import { inst, initInstruments, toggleInstrument, hitBody, guideAt, guidedPath, manipStart, manipAdd, manipOwns, manipActive, manipMove, manipEnd, drawInstruments, badge, compassPath } from './instruments.js';
import { openCalibration as runCalibration, closeCalibration, calibrationOpen } from './calibration.js';
import { initPcLink, openPdfFile } from './pclink.js';
import { initUpdater } from './updater.js';
import { initRemote } from './remote.js';
import { ICONS } from './icons.js';
import {
  PAGE_W, PAGE_H, CELL, BACKGROUNDS, drawPage, fmtNum, measureText, drawLiveStroke, drawBgThumb, getImage,
} from './render.js';
import {
  itemBBox, unionBBox, rectsIntersect, distToStroke, eraseFromStroke, recognizeShape,
  translatePts, scalePts, roundPts, pathLength,
} from './geometry.js';
import { loadMathJax, texToSvg, svgDataUrl } from './formula.js';
import { ELEMENTS, newElement, drawElementThumb, sampleExplicit, sampleImplicit } from './elements.js';
import { buildPdf, savePdf, fileStamp, pageRegions } from './pdf.js';

// ============================================================
// Estado
// ============================================================
const DEFAULTS = {
  offX: 0, offY: 0, palm: 0, thumbShow: true, calib: null, penOnly: false, dash: false, smooth: 0.45, thumb: 'eraser', left: false, ghost: true, autohide: true,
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
  closePending();
  syncDiff();
  if (REMOTE) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}
function makeThumb(d) {
  try {
    const pg = d.pages[Math.min(d.cur || 0, d.pages.length - 1)];
    const r = pageRegions(pg)[0];
    const c = document.createElement('canvas'); c.width = 480; c.height = 216;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 480, 216);
    const k = Math.min(480 / r.w, 216 / r.h);
    const vr = { x: r.x - (480 / k - r.w) / 2, y: r.y - (216 / k - r.h) / 2, w: 480 / k, h: 216 / k };
    x.setTransform(k, 0, 0, k, -vr.x * k, -vr.y * k);
    drawPage(x, pg, null, vr, k);
    return c.toDataURL('image/jpeg', 0.78);
  } catch { return ''; }
}
function saveNow() {
  clearTimeout(saveTimer);
  if (REMOTE || !doc || !currentNb) return;
  store.set('nb:' + currentNb, { pages: doc.pages, cur: doc.cur });
  const e = nbIndex.find(n => n.id === currentNb);
  if (e) { e.updated = Date.now(); e.pages = doc.pages.length; e.thumb = makeThumb(doc); }
  nbIndex.sort((a, b) => b.updated - a.updated);
  store.set('nbIndex', nbIndex);
}
function saveSettings() { store.set('settings', { ...settings }); }
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

// ============================================================
// Sincronización en vivo teléfono <-> PC
// ============================================================
const REMOTE = !!window.PIZARRA_REMOTE;          // esta copia corre en el navegador de la PC
const clientId = Math.random().toString(36).slice(2, 10);
let transport = null;                            // { send(op), active() }
const synced = new Map();                        // pageId -> arreglo de elementos ya enviado
let syncedMeta = '';
const metaKey = () => JSON.stringify(doc.pages.map(p => [p.id, p.bg || 'grid', p.unit || 1]));
function resetSync() {
  synced.clear();
  if (doc) { for (const p of doc.pages) synced.set(p.id, p.items); syncedMeta = metaKey(); }
}
function syncDiff() {
  if (!doc || !transport || !transport.active()) return;
  const mk = metaKey();
  if (mk !== syncedMeta) {
    const newPages = doc.pages.filter(p => !synced.has(p.id)).map(p => ({ id: p.id, bg: p.bg, unit: p.unit, items: p.items }));
    transport.send({ op: 'pages', nb: currentNb, from: clientId, metas: doc.pages.map(p => ({ id: p.id, bg: p.bg, unit: p.unit })), newPages });
    for (const p of newPages) synced.set(p.id, p.items);
    syncedMeta = mk;
  }
  for (const p of doc.pages) {
    const prev = synced.get(p.id);
    if (prev === p.items) continue;
    const before = new Map((prev || []).map(it => [it.id, it]));
    const upsert = p.items.filter(it => before.get(it.id) !== it);
    const now = new Set(p.items.map(it => it.id));
    const remove = (prev || []).filter(it => !now.has(it.id)).map(it => it.id);
    transport.send({ op: 'items', nb: currentNb, from: clientId, page: p.id, upsert, remove, order: p.items.map(it => it.id) });
    synced.set(p.id, p.items);
  }
}
function applyOp(o) {
  if (!o || o.from === clientId) return;
  if (o.op === 'open' || o.op === 'close' || o.op === 'openReq') return remoteHooks.onMeta && remoteHooks.onMeta(o);
  if (!doc || o.nb !== currentNb) return;
  if (o.op === 'pages') {
    const byId = new Map(doc.pages.map(p => [p.id, p]));
    const fresh = new Map((o.newPages || []).map(p => [p.id, p]));
    const curId = page().id;
    doc.pages = o.metas.map(m => {
      const ex = byId.get(m.id) || fresh.get(m.id) || { id: m.id, items: [] };
      ex.bg = m.bg; ex.unit = m.unit;
      if (!synced.has(ex.id)) synced.set(ex.id, ex.items);
      return ex;
    });
    const idx = doc.pages.findIndex(p => p.id === curId);
    doc.cur = idx >= 0 ? idx : Math.min(doc.cur, doc.pages.length - 1);
    syncedMeta = metaKey();
    updatePageBadge(); renderStatic(); renderLive(); markDirty();
    return;
  }
  if (o.op === 'items') {
    const pg = doc.pages.find(p => p.id === o.page); if (!pg) return;
    const m = new Map(pg.items.map(it => [it.id, it]));
    for (const it of o.upsert || []) m.set(it.id, it);
    for (const id of o.remove || []) m.delete(id);
    pg.items = (o.order || []).map(id => m.get(id)).filter(Boolean);
    synced.set(pg.id, pg.items);
    if (pg === page()) {
      if (selection.length && selection.some(it => !pg.items.includes(it))) clearSelection();
      renderStatic(); renderLive();
    }
    markDirty();
  }
}
const remoteHooks = {};
const notebookList = () => nbIndex.slice().sort((a, b) => b.updated - a.updated).map(n => ({ id: n.id, name: n.name, thumb: n.thumb, pages: n.pages, updated: n.updated }));
function docSnapshot(forceOpen = false) {
  const open = doc && currentNb && (forceOpen || !home.visible());
  return open
    ? { nb: currentNb, name: (nbIndex.find(n => n.id === currentNb) || {}).name || 'Pizarra', doc: { pages: doc.pages, cur: doc.cur }, list: notebookList() }
    : { nb: null, list: notebookList() };
}
// En la PC: carga la pizarra que está abierta en el teléfono
function loadRemoteDoc(st) {
  doc = st.doc; currentNb = st.nb;
  if (doc.cur >= doc.pages.length) doc.cur = 0;
  history.clear(); selection = []; $('#sel-bar').classList.add('hidden');
  resetSync();
  viewMem.clear(); homeView(); updatePageBadge(); updateUndoButtons();
  drawStaticNow(); renderLive();
  document.title = `${st.name} · Pizarra Mate`;
}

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
  resetSync();
  if (transport && transport.active() && !REMOTE) transport.send({ op: 'open', from: clientId, ...docSnapshot(true) });
  setTool('pen');
  viewMem.clear(); homeView();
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
  if (REMOTE) { remoteHooks.choose && remoteHooks.choose(); return; }
  saveNow();
  closePopovers(); clearSelection();
  if (transport && transport.active()) transport.send({ op: 'close', from: clientId, nb: null, list: notebookList() });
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
let pending = null; // acción en curso: { page, before }
function snapshot() {
  const h = hist();
  pending = { page: page().id, before: page().items.slice() };
  h.u.push(pending);
  if (h.u.length > 80) h.u.shift();
  h.r.length = 0;
  updateUndoButtons();
}
function dropSnapshot() { hist().u.pop(); pending = null; updateUndoButtons(); }
function closePending() {
  if (pending && doc && pending.page === page().id && !pending.after) pending.after = page().items;
  pending = null;
}
// Aplica a los elementos actuales solo el cambio from -> to (sin tocar lo que hizo otra pantalla)
function applyDelta(current, from, to) {
  const F = new Map(from.map(it => [it.id, it])), T = new Map(to.map(it => [it.id, it]));
  const out = [];
  for (const it of current) {
    if (F.has(it.id) && !T.has(it.id)) continue;                  // lo quitó la acción
    if (F.has(it.id) && T.has(it.id) && F.get(it.id) !== T.get(it.id)) { out.push(T.get(it.id)); continue; } // lo cambió
    out.push(it);
  }
  const have = new Set(out.map(it => it.id));
  to.forEach((it, i) => {                                         // lo que la acción añadió, en su posición
    if (have.has(it.id) || F.has(it.id)) return;
    let pos = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.findIndex(x => x.id === to[j].id); if (k >= 0) { pos = k + 1; break; } }
    out.splice(pos, 0, it); have.add(it.id);
  });
  return out;
}
function undo() {
  closePending();
  const h = hist(); if (!h.u.length) return;
  const e = h.u.pop();
  const after = e.after || page().items;
  page().items = applyDelta(page().items, after, e.before);
  e.after = after;
  h.r.push(e);
  clearSelection(); afterChange();
}
function redo() {
  closePending();
  const h = hist(); if (!h.r.length) return;
  const e = h.r.pop();
  page().items = applyDelta(page().items, e.before, e.after);
  h.u.push(e);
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
// Lienzo infinito: no hay bordes. Solo un límite enorme de seguridad.
const MIN_Z = 0.2, MAX_Z = 6;
function clampView() {
  const L = 4e5;
  view.ox = Math.max(-L, Math.min(L, view.ox));
  view.oy = Math.max(-L, Math.min(L, view.oy));
}
// Vista inicial: el "marco" 20:9 de la página centrado (lo que se ve al abrir)
function homeView() {
  const a = availRect();
  view.z = 1; view.s = baseScale();
  view.ox = a.x + (a.w - PAGE_W * view.s) / 2;
  view.oy = a.y + (a.h - PAGE_H * view.s) / 2;
  updateZoomUI();
}
function setZoom(z, cx, cy) {
  z = Math.max(MIN_Z, Math.min(MAX_Z, z));
  const a = availRect();
  if (cx === undefined) { cx = a.x + a.w / 2; cy = a.y + a.h / 2; }
  const wx = (cx - view.ox) / view.s, wy = (cy - view.oy) / view.s;
  view.z = z; view.s = baseScale() * z;
  view.ox = cx - wx * view.s; view.oy = cy - wy * view.s;
  clampView();
  updateZoomUI();
}
function updateZoomUI() {
  const z = view.z < 1 ? Math.round(view.z * 100) / 100 : Math.round(view.z * 10) / 10;
  $('#btn-zoom span').textContent = (Number.isInteger(z) ? z : z.toFixed(view.z < 1 ? 2 : 1).replace(/0$/, '')) + '×';
}
// "Ver todo": encuadra todo lo escrito en la página
function fitAll() {
  if (!doc) return;
  const items = page().items;
  if (!items.length) { homeView(); renderStatic(); renderLive(); return; }
  const b = unionBBox(items), pad = 40;
  const a = availRect();
  const z = Math.max(MIN_Z, Math.min(MAX_Z, Math.min(a.w / (b.w + 2 * pad), a.h / (b.h + 2 * pad)) / baseScale()));
  view.z = z; view.s = baseScale() * z;
  view.ox = a.x + a.w / 2 - (b.x + b.w / 2) * view.s;
  view.oy = a.y + a.h / 2 - (b.y + b.h / 2) * view.s;
  clampView(); updateZoomUI(); renderStatic(); renderLive();
}
// Cada página recuerda dónde la dejaste (mientras la app esté abierta)
const viewMem = new Map();
function rememberView() { if (doc) viewMem.set(page().id, { z: view.z, ox: view.ox, oy: view.oy }); }
function restoreView() {
  const v = doc && viewMem.get(page().id);
  if (!v) { homeView(); return; }
  view.z = v.z; view.s = baseScale() * v.z; view.ox = v.ox; view.oy = v.oy; updateZoomUI();
}
const toWorld = (sx, sy) => [(sx - view.ox) / view.s, (sy - view.oy) / view.s];
const toScreen = (wx, wy) => [wx * view.s + view.ox, wy * view.s + view.oy];

function resize() {
  dpr = window.devicePixelRatio || 1;
  cw = window.innerWidth; ch = window.innerHeight;
  for (const c of [cvS, cvL]) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); }
  if (!cw0) homeView();
  else {
    // conserva el punto del centro al girar o cambiar el tamaño de la ventana
    const wx = (cw0 / 2 - view.ox) / view.s, wy = (ch0 / 2 - view.oy) / view.s;
    view.s = baseScale() * view.z;
    view.ox = cw / 2 - wx * view.s; view.oy = ch / 2 - wy * view.s;
  }
  cw0 = cw; ch0 = ch;
  renderStatic(); renderLive();
}
let cw0 = 0, ch0 = 0;

// ============================================================
// Dibujo
// ============================================================
let staticQueued = false;
function renderStatic() {
  if (staticQueued) return;
  staticQueued = true;
  requestAnimationFrame(() => { staticQueued = false; drawStaticNow(); });
}
function visibleWorldRect() { return { x: -view.ox / view.s, y: -view.oy / view.s, w: cw / view.s, h: ch / view.s }; }
function drawStaticNow() {
  if (!doc) return;
  const c = ctxS;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#fff'; c.fillRect(0, 0, cvS.width, cvS.height);
  c.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.ox, dpr * view.oy);
  drawPage(c, page(), renderStatic, visibleWorldRect(), view.s);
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
    c.save();
    if (cur.shape) drawLiveStroke(c, cur.shape.pts, { ...cur.style, k: true });
    else drawLiveStroke(c, cur.pts, cur.style, cur.pred);
    c.restore();
  }
  if (cur && cur.kind === 'compass') {
    const cp = cur.cp;
    c.save();
    c.fillStyle = '#ef4444'; c.beginPath(); c.arc(cp.cx, cp.cy, 5 / view.s, 0, Math.PI * 2); c.fill();
    if (cp.r > 0) {
      c.strokeStyle = 'rgba(100,116,139,.7)'; c.lineWidth = 1.5 / view.s; c.setLineDash([6 / view.s, 6 / view.s]);
      c.beginPath(); c.arc(cp.cx, cp.cy, cp.r, 0, Math.PI * 2); c.stroke();
      const [ex, ey] = toWorld(cur.sx, cur.sy), a = Math.atan2(ey - cp.cy, ex - cp.cx);
      c.beginPath(); c.moveTo(cp.cx, cp.cy); c.lineTo(cp.cx + Math.cos(a) * cp.r, cp.cy + Math.sin(a) * cp.r); c.stroke();
      c.setLineDash([]);
      if (cp.arc) drawLiveStroke(c, compassPath(cp), { color: settings.color, w: settings.width, k: true, dash: settings.dash });
    }
    c.restore();
  }
  // en coordenadas de pantalla
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawInstruments(c, rotLabel);
  if (cur && cur.kind === 'draw' && cur.gp && cur.gp.label) badge(c, cur.gp.label, cur.gp.at[0], cur.gp.at[1] - 26);
  if (cur && cur.kind === 'compass' && cur.cp.r > 0) badge(c, cur.cp.arc ? `${Math.round(Math.abs(cur.cp.acc) * 180 / Math.PI)}°` : `r = ${unitLabel(cur.cp.r)}`, cur.sx, cur.sy - 30);
  if (selection.length) drawSelectionBox(c);
  if (cur && cur.kind === 'sel-rect' && cur.lasso.length >= 4) {
    const L = cur.lasso;
    c.save(); c.setLineDash([6, 5]); c.strokeStyle = '#2563eb'; c.lineWidth = 1.6; c.fillStyle = 'rgba(37,99,235,.08)';
    c.beginPath();
    for (let i = 0; i < L.length; i += 2) { const [x, y] = toScreen(L[i], L[i + 1]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.closePath(); c.fill(); c.stroke(); c.restore();
  }
  if (cur && cur.kind === 'erase') {
    c.save(); c.beginPath(); c.arc(cur.sx, cur.sy, settings.eraserSize / 2, 0, Math.PI * 2);
    c.fillStyle = 'rgba(239,68,68,.12)'; c.fill(); c.strokeStyle = '#ef4444'; c.lineWidth = 1.5; c.stroke(); c.restore();
  }
  drawLaser(c);
  if (cur && settings.ghost && !document.body.classList.contains('present') && (cur.kind === 'draw') && !cur.shape && !cur.guide) drawGhost(c, cur.sx, cur.sy);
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
  if (selection.length === 1 && (selection[0].t === 'f' || selection[0].t === 'e' || selection[0].t === 'x')) {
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
  $('#sel-colors').classList.add('hidden');
  $('#sel-bar').classList.add('hidden');
  renderLive();
}
function setSelection(items) {
  selection = items;
  if (!items.length) $('#sel-bar').classList.add('hidden');
  renderLive();
}

// ============================================================
// Entrada: lápiz, palma, dedos y gestos
// ============================================================
const pointers = new Map(); // id -> { x, y, kind: 'pen'|'finger'|'palm', ignored, t, last, big }
let cur = null;             // acción en curso
let mode = 'idle';          // idle | action | pinch | pan | blocked
let pinch = null, pan = null;
let lastContact = '—';
let rotLabel = null;

function contactSize(e) { return Math.max(e.width || 0, e.height || 0); }
function classify(e) {
  if (e.pointerType === 'mouse' || e.pointerType === 'pen') return 'pen';
  const sz = contactSize(e), c = settings.calib;
  if (settings.palm > 0 && sz > settings.palm) return 'palm';
  if (settings.penOnly && c && c.finger > 0 && c.penMax > 0 && sz > c.penMax) return 'finger';
  return 'pen';
}
function effectiveTool() {
  if (thumbHeld) return settings.thumb;
  return tool;
}
// Corrección de la muestra: desfase por zonas + ondulación de la pantalla + ajuste fino manual
function corrPt(e, x, y) {
  if (e.pointerType === 'mouse' || !settings.calib) return [x + settings.offX, y + settings.offY];
  const [cx, cy] = correct(settings.calib, x, y, window.innerWidth, window.innerHeight);
  return [cx + settings.offX, cy + settings.offY];
}
function smoothFactor() { return Math.max(0, settings.smooth) / 0.45; }
function inkSigma() { const c = settings.calib; return (c ? c.sigma : 1.5) * smoothFactor(); }
function inkCutoff() { const c = settings.calib; return (c ? c.minCutoff : 2) / Math.max(0.35, smoothFactor()); }

cvL.addEventListener('pointerdown', onDown);
cvL.addEventListener('pointermove', onMove);
cvL.addEventListener('pointerup', onUp);
cvL.addEventListener('pointercancel', onUp);
cvL.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) onUp(e); });
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Limpia toques "fantasma" (un pointerup que Android nunca envió) para que nada quede bloqueado
function purgeStale(now) {
  for (const [id, q] of pointers) {
    const busy = (cur && cur.id === id) || (pinch && pinch.ids.includes(id)) || (pan && pan.id === id);
    if (!busy && now - q.last > 2000) pointers.delete(id);
    if (busy && now - q.last > 5000) { pointers.delete(id); if (cur && cur.id === id) endAction(); if (pinch && pinch.ids.includes(id)) pinch = null; if (pan && pan.id === id) pan = null; }
  }
  if (mode === 'action' && (!cur || !pointers.has(cur.id))) { if (cur) endAction(); mode = 'idle'; }
  if (mode !== 'idle' && mode !== 'action' && ![...pointers.values()].some(q => q.kind !== 'palm' && !q.ignored)) mode = 'idle';
}

function onDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) { if (e.button === 1 || e.button === 2) startMousePan(e); return; }
  e.preventDefault();
  try { cvL.setPointerCapture(e.pointerId); } catch {}
  const now = performance.now();
  purgeStale(now);
  const size = contactSize(e);
  lastContact = size ? size.toFixed(1) + ' px' : 'no informado';
  const live = $('#set-palm-live'); if (live) live.textContent = lastContact;
  const p = { x: e.clientX, y: e.clientY, kind: classify(e), ignored: false, t: now, last: now, big: 0 };
  pointers.set(e.pointerId, p);
  if (p.kind === 'palm') return;
  if (closePopovers()) { p.ignored = true; return; }

  if (mode === 'idle') {
    const body = hitBody(e.clientX, e.clientY);
    if (body) { mode = 'instr'; manipStart(body, e.pointerId, e.clientX, e.clientY); renderLive(); }
    else if (p.kind === 'finger') startPan(e.pointerId); else startAction(e);
  } else if (mode === 'instr') {
    if (!manipAdd(e.pointerId, e.clientX, e.clientY)) p.ignored = true; // segundo dedo: girar
  } else if (mode === 'pan') {
    if (p.kind === 'finger') { const first = pan.id; pan = null; startPinch(first, e.pointerId); }
    else { pan = null; startAction(e); } // el lápiz manda
  } else if (mode === 'action') {
    // ¿Dos dedos casi a la vez? => zoom. Ventana corta para no confundir la palma con un gesto.
    const first = pointers.get(cur.id);
    const quick = now - cur.t0 < 150 && cur.travel < 14 && cur.kind !== 'sel-move' && cur.kind !== 'sel-scale';
    const fingers = !settings.penOnly || (first && first.kind === 'finger' && p.kind === 'finger');
    if (quick && fingers && Math.hypot(p.x - first.x, p.y - first.y) > 40) {
      const id = cur.id; cancelAction(); startPinch(id, e.pointerId);
    } else p.ignored = true;
  } else p.ignored = true;
}

function onMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p) { if (mousePan) moveMousePan(e); return; }
  p.last = performance.now();
  if (p.kind === 'palm' || p.ignored) return;
  // ¿El contacto creció de verdad? (dos muestras seguidas por encima) => era la palma
  if (settings.palm > 0 && e.pointerType === 'touch') {
    p.big = contactSize(e) > settings.palm ? p.big + 1 : 0;
    if (p.big >= 2) {
      p.kind = 'palm';
      if (mode === 'action' && cur && cur.id === e.pointerId) {
        const solid = cur.kind === 'draw' && performance.now() - cur.t0 > 180 && cur.travel > 25;
        if (solid) endAction(); else cancelAction();
        mode = 'blocked';
      }
      if (mode === 'pinch' && pinch && pinch.ids.includes(e.pointerId)) { pinch = null; mode = 'blocked'; }
      if (mode === 'pan' && pan && pan.id === e.pointerId) { pan = null; mode = 'blocked'; }
      return;
    }
  }
  p.x = e.clientX; p.y = e.clientY;
  if (mode === 'instr' && manipOwns(e.pointerId)) { rotLabel = manipMove(e.pointerId, e.clientX, e.clientY); renderLive(); return; }
  if (mode === 'pinch' && pinch && pinch.ids.includes(e.pointerId)) { updatePinch(); return; }
  if (mode === 'pan' && pan && pan.id === e.pointerId) { updatePan(); return; }
  if (mode === 'action' && cur && cur.id === e.pointerId) {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e];
    for (const ev of list) {
      const [x, y] = corrPt(e, ev.clientX, ev.clientY);
      moveAction(x, y, ev.timeStamp || performance.now());
    }
    if (cur && cur.kind === 'draw' && e.getPredictedEvents && !cur.shape) {
      const pr = e.getPredictedEvents().slice(0, 1);
      cur.pred = [];
      for (const ev of pr) { const [x, y] = corrPt(e, ev.clientX, ev.clientY); const w = toWorld(x, y); cur.pred.push(w[0], w[1]); }
    }
    renderLive();
  }
}

function onUp(e) {
  if (mousePan && e.pointerType === 'mouse') { mousePan = null; return; }
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!p) return;
  if (mode === 'instr' && manipOwns(e.pointerId)) {
    manipEnd(e.pointerId);
    if (!manipActive()) { mode = 'idle'; rotLabel = null; renderLive(); }
  } else if (mode === 'action' && cur && cur.id === e.pointerId) {
    if (e.type === 'pointercancel' && cur.kind !== 'draw') cancelAction(); else endAction();
  } else if (mode === 'pinch' && pinch && pinch.ids.includes(e.pointerId)) {
    pinch = null; mode = 'blocked';
  } else if (mode === 'pan' && pan && pan.id === e.pointerId) {
    pan = null; mode = 'idle';
  }
  const active = [...pointers.values()].some(q => q.kind !== 'palm' && !q.ignored);
  if (!active && mode !== 'action') mode = 'idle';
}

// ---------- Pinza (2 dedos) y arrastre con 1 dedo ----------
function startPinch(a, b) {
  const pa = pointers.get(a), pb = pointers.get(b);
  if (!pa || !pb) { mode = 'idle'; return; }
  mode = 'pinch';
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  pinch = { ids: [a, b], d0: Math.hypot(pa.x - pb.x, pa.y - pb.y) || 1, z0: view.z, w: toWorld(mx, my) };
}
function updatePinch() {
  const pa = pointers.get(pinch.ids[0]), pb = pointers.get(pinch.ids[1]);
  if (!pa || !pb) return;
  const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
  const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
  view.z = Math.max(MIN_Z, Math.min(MAX_Z, pinch.z0 * d / pinch.d0));
  view.s = baseScale() * view.z;
  view.ox = mx - pinch.w[0] * view.s; view.oy = my - pinch.w[1] * view.s;
  clampView(); updateZoomUI();
  renderStatic(); renderLive();
}
function startPan(id) {
  const p = pointers.get(id);
  mode = 'pan';
  pan = { id, x0: p.x, y0: p.y, ox: view.ox, oy: view.oy };
}
function updatePan() {
  const p = pointers.get(pan.id); if (!p) return;
  view.ox = pan.ox + (p.x - pan.x0); view.oy = pan.oy + (p.y - pan.y0);
  clampView(); renderStatic(); renderLive();
}
// En la PC: botón central o derecho del ratón arrastra la hoja
let mousePan = null;
function startMousePan(e) { e.preventDefault(); mousePan = { x0: e.clientX, y0: e.clientY, ox: view.ox, oy: view.oy }; }
function moveMousePan(e) {
  view.ox = mousePan.ox + (e.clientX - mousePan.x0); view.oy = mousePan.oy + (e.clientY - mousePan.y0);
  clampView(); renderStatic(); renderLive();
}
window.addEventListener('pointerup', (e) => { if (mousePan && e.pointerType === 'mouse') mousePan = null; });

// ---------- Acciones de un solo puntero ----------
function startAction(e) {
  if (document.body.classList.contains('reveal') && !openPop) document.body.classList.remove('reveal');
  const [sx, sy] = corrPt(e, e.clientX, e.clientY);
  const t = effectiveTool();
  mode = 'action';
  cur = { id: e.pointerId, t0: performance.now(), travel: 0, sx, sy, sx0: sx, sy0: sy };
  if (t === 'pen') startDraw(sx, sy, e.timeStamp || performance.now());
  else if (t === 'eraser') startErase(sx, sy);
  else if (t === 'laser') { cur.kind = 'laser'; laserTrail.push({ x: sx, y: sy, t: performance.now(), gap: true }); }
  else if (t === 'select') startSelect(sx, sy);
  else if (t === 'compass') startCompass(sx, sy);
  else if (t === 'text') { cur.kind = 'text'; }
  if (settings.autohide && (cur.kind === 'draw' || cur.kind === 'erase' || cur.kind === 'laser')) {
    // se oculta solo si el trazo dura un poco (los guiones rápidos no hacen parpadear la barra)
    cur.hideTimer = setTimeout(() => { if (cur) document.body.classList.add('drawing'); }, 160);
  }
  renderLive();
}

function moveAction(sx, sy, t) {
  if (!cur) return;
  cur.travel = Math.max(cur.travel, Math.hypot(sx - cur.sx0, sy - cur.sy0));
  const psx = cur.sx, psy = cur.sy;
  cur.sx = sx; cur.sy = sy;
  if (cur.kind === 'draw') moveDraw(sx, sy, t);
  else if (cur.kind === 'erase') moveErase(psx, psy, sx, sy);
  else if (cur.kind === 'laser') laserTrail.push({ x: sx, y: sy, t: performance.now() });
  else if (cur.kind && cur.kind.startsWith('sel')) moveSelect(sx, sy);
  else if (cur.kind === 'compass') moveCompass(sx, sy);
}

function endAction() {
  if (!cur) return;
  if (cur.kind === 'draw') endDraw();
  else if (cur.kind === 'compass') endCompass();
  else if (cur.kind === 'text') { if (cur.travel < 12) { const [wx, wy] = toWorld(cur.sx0, cur.sy0); setTimeout(() => openText(null, wx, wy), 0); } }
  else if (cur.kind === 'erase') endErase();
  else if (cur.kind && cur.kind.startsWith('sel')) endSelect();
  clearTimeout(cur.holdTimer); clearTimeout(cur.hideTimer);
  cur = null; mode = 'idle';
  document.body.classList.remove('drawing');
  renderLive();
}

function cancelAction() {
  if (!cur) return;
  clearTimeout(cur.holdTimer); clearTimeout(cur.hideTimer);
  if (cur.kind === 'erase' || cur.kind === 'sel-move' || cur.kind === 'sel-scale') {
    if (cur.snap) { const e = hist().u.pop(); pending = null; if (e) page().items = e.before; updateUndoButtons(); renderStatic(); }
  }
  cur = null; mode = 'idle';
  document.body.classList.remove('drawing');
  renderLive();
}

// ---------- Lápiz ----------
function startDraw(sx, sy, t) {
  cur.kind = 'draw';
  cur.style = { color: settings.color, w: settings.hl ? Math.max(14, settings.width * 4) : settings.width, hl: settings.hl, dash: settings.dash && !settings.hl };
  cur.f = new OneEuro(inkCutoff(), settings.calib ? settings.calib.beta : 0.03);
  cur.raw = [sx, sy];               // corregido, sin filtrar (para el suavizado final sin retraso)
  const [fx, fy] = cur.f.filter(sx, sy, t);
  cur.last = { x: fx, y: fy };
  const [wx, wy] = toWorld(fx, fy);
  cur.pts = [wx, wy];               // lo que se ve mientras escribes
  cur.pred = null;
  cur.guide = settings.hl ? null : guideAt(sx, sy);
  if (cur.guide) { cur.gp = guidedPath(cur.guide, sx, sy); cur.pts = screenToWorldPts(cur.gp.pts); return; }
  armHold(sx, sy);
}
function screenToWorldPts(sp) { const o = []; for (let i = 0; i < sp.length; i += 2) { const w = toWorld(sp[i], sp[i + 1]); o.push(w[0], w[1]); } return o; }
function moveDraw(sx, sy, t) {
  if (cur.guide) { cur.gp = guidedPath(cur.guide, sx, sy); cur.pts = screenToWorldPts(cur.gp.pts); return; }
  if (cur.shape) return;
  cur.raw.push(sx, sy);
  const [fx, fy] = cur.f.filter(sx, sy, t);
  if (Math.hypot(fx - cur.last.x, fy - cur.last.y) < 0.5) return;
  cur.last = { x: fx, y: fy };
  const [wx, wy] = toWorld(fx, fy);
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
  if (cur.guide) { pts = cur.pts; k = 1; if (pts.length === 4 && Math.hypot(pts[2] - pts[0], pts[3] - pts[1]) * view.s < 2) pts = pts.slice(0, 2); }
  else if (cur.shape) { pts = cur.shape.pts; k = 1; }
  else {
    // versión final: suavizado sin retraso sobre las muestras corregidas (quita la ondulación)
    const sm = postSmooth(cur.raw, inkSigma());
    pts = [];
    let lx = Infinity, ly = Infinity;
    for (let i = 0; i < sm.length; i += 2) {
      const last = i === sm.length - 2;
      if (!last && Math.hypot(sm[i] - lx, sm[i + 1] - ly) < 0.6) continue;
      lx = sm[i]; ly = sm[i + 1];
      const [wx, wy] = toWorld(lx, ly); pts.push(wx, wy);
    }
    if (pts.length === 4 && Math.hypot(pts[2] - pts[0], pts[3] - pts[1]) * view.s < 0.8) pts = pts.slice(0, 2);
  }
  const it = { t: 's', id: uid(), color: cur.style.color, w: cur.style.w, pts: roundPts(pts) };
  if (cur.style.hl) it.hl = 1;
  if (cur.style.dash) it.dash = 1;
  if (k) it.k = 1;
  snapshot();
  page().items = page().items.concat([it]);
  afterChange();
}

// ---------- Compás ----------
function startCompass(sx, sy) {
  cur.kind = 'compass';
  const [wx, wy] = toWorld(sx, sy);
  cur.cp = { cx: wx, cy: wy, r: 0, arc: false };
  cur.still = { x: sx, y: sy, t: performance.now() };
}
function moveCompass(sx, sy) {
  const cp = cur.cp;
  const [wx, wy] = toWorld(sx, sy);
  const a = Math.atan2(wy - cp.cy, wx - cp.cx);
  if (cp.arc) {
    let da = a - cp.last; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    cp.acc += da; cp.last = a;
  } else cp.r = Math.hypot(wx - cp.cx, wy - cp.cy);
  if (Math.hypot(sx - cur.still.x, sy - cur.still.y) > 4) {
    cur.still = { x: sx, y: sy, t: performance.now() };
    clearTimeout(cur.holdTimer);
    if (!cp.arc && cp.r * view.s > 14) cur.holdTimer = setTimeout(() => {
      if (!cur || cur.kind !== 'compass' || cp.arc) return;
      const [x, y] = toWorld(cur.sx, cur.sy);
      cp.arc = true; cp.a0 = cp.last = Math.atan2(y - cp.cy, x - cp.cx); cp.acc = 0;
      try { navigator.vibrate && navigator.vibrate(14); } catch {}
      renderLive();
    }, 450);
  }
}
function endCompass() {
  const cp = cur.cp;
  if (cp.r * view.s < 6 || (cp.arc && Math.abs(cp.acc) < 0.05)) return;
  const it = { t: 's', id: uid(), color: settings.color, w: settings.width, pts: roundPts(compassPath(cp)), k: 1 };
  if (settings.dash) it.dash = 1;
  snapshot();
  page().items = page().items.concat([it]);
  afterChange();
}
function unitLabel(worldLen) {
  const u = page().bg === 'cartesian' || page().bg === 'numberline' ? (page().unit || 1) : 1;
  return fmtNum(Math.round(worldLen / CELL * u * 10) / 10);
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
  cur.lasso = [wx, wy];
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
  if (cur.kind === 'sel-rect') { const l = cur.lasso; if (Math.hypot(wx - l[l.length - 2], wy - l[l.length - 1]) * view.s > 3) l.push(wx, wy); return; }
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
function inPoly(x, y, P) {
  let inside = false;
  for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
    const xi = P[i], yi = P[i + 1], xj = P[j], yj = P[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function endSelect() {
  if (cur.kind === 'sel-rect') {
    const L = cur.lasso;
    if (L.length < 8 || cur.travel < 12) return clearSelection();
    // un elemento entra si la mayor parte de él queda dentro del lazo
    const picked = page().items.filter(it => {
      if (it.t === 's') {
        let n = 0, k = 0; const step = Math.max(2, Math.floor(it.pts.length / 40) * 2);
        for (let i = 0; i < it.pts.length; i += step) { n++; if (inPoly(it.pts[i], it.pts[i + 1], L)) k++; }
        return n && k / n >= 0.5;
      }
      const b = itemBBox(it);
      return inPoly(b.x + b.w / 2, b.y + b.h / 2, L);
    });
    const grouped = new Set(picked);
    for (const it of picked) if (it.g) for (const x of page().items) if (x.g === it.g) grouped.add(x);
    setSelection(page().items.filter(it => grouped.has(it)));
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

async function recolorSelection(color) {
  const nu = [];
  let mj = false; try { if (selection.some(it => it.t === 'f')) { await loadMathJax(); mj = true; } } catch {}
  for (const it of selection) {
    if (it.t === 's' || it.t === 'x') nu.push({ ...it, color });
    else if (it.t === 'f' && mj) {
      try { const r = texToSvg(it.tex, color); nu.push({ ...it, color, src: svgDataUrl(r.svg, Math.ceil(it.w * 2), Math.ceil(it.h * 2)) }); } catch { nu.push(it); }
    } else nu.push(it);
  }
  snapshot();
  const map = new Map(selection.map((it, i) => [it, nu[i]]));
  page().items = page().items.map(it => map.get(it) || it);
  setSelection(nu); afterChange();
}
$('#sel-bar').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-sc]');
  if (sw) { recolorSelection(sw.dataset.sc); return; }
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
  else if (act === 'color') { $('#sel-colors').classList.toggle('hidden'); positionSelBar(selBBoxScreen()); }
  else if (act === 'edit') { const it = selection[0]; if (it.t === 'f') openFormula(it); else if (it.t === 'x') openText(it); else openElementEdit(it); }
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
function setupSelColors() {
  const box = $('#sel-colors');
  for (const c of COLORS.filter(c => c !== '#ffffff')) { const b = document.createElement('button'); b.style.background = c; b.dataset.sc = c; box.appendChild(b); }
}
function setupToolbar() {
  setupSelColors();
  const map = { pen: 'pen', eraser: 'eraser', laser: 'laser', select: 'select', text: 'text' };
  for (const [k, ic] of Object.entries(map)) $(`[data-tool="${k}"]`).innerHTML = ICONS[ic] + (k === 'pen' ? '<i></i>' : '');
  $('[data-act="undo"]').innerHTML = ICONS.undo;
  $('[data-act="redo"]').innerHTML = ICONS.redo;
  $('[data-pop="insert"]').innerHTML = ICONS.insert;
  $('[data-pop="geo"]').innerHTML = ICONS.geo;
  $('#btn-present').innerHTML = ICONS.present;
  $('[data-pop="menu"]').innerHTML = ICONS.menu;
  updatePenDot();
}
function updatePenDot() { const i = $('[data-tool="pen"] i'); if (i) i.style.background = settings.color; }

function setTool(t) {
  tool = t;
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  $('[data-pop="geo"]').classList.toggle('active', t === 'compass');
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
  if (b.dataset.act === 'fit') { closePopovers(); fitAll(); }
  if (b.dataset.act === 'present') { closePopovers(); setPresent(!document.body.classList.contains('present')); }
  if (b.dataset.act === 'undo') { closePopovers(); undo(); }
  if (b.dataset.act === 'redo') { closePopovers(); redo(); }
  if (b.dataset.act === 'zoom') {
    closePopovers();
    const next = view.z < 0.95 ? 1 : view.z < 1.5 ? 2 : view.z < 2.5 ? 3 : 1;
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
  $('#pen-hl').checked = settings.hl; $('#pen-shapes').checked = settings.shapes; $('#pen-dash').checked = settings.dash;
  $('#nudge-val').textContent = `${fmt(settings.offX)}, ${fmt(settings.offY)}`;
  // borrador
  $('#eraser-size').value = settings.eraserSize; $('#eraser-size-val').textContent = settings.eraserSize;
  $$('input[name="emode"]').forEach(r => { r.checked = r.value === settings.eraserMode; });
  // geometría
  $$('#pop-geo [data-on]').forEach(e => e.classList.toggle('on', !!inst[e.dataset.on]));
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
$('#pen-dash').addEventListener('change', (e) => { settings.dash = e.target.checked; saveSettings(); });
$('#eraser-size').addEventListener('input', (e) => { settings.eraserSize = +e.target.value; $('#eraser-size-val').textContent = settings.eraserSize; saveSettings(); });
$$('input[name="emode"]').forEach(r => r.addEventListener('change', () => { settings.eraserMode = r.value; saveSettings(); }));

$('#pop-geo').addEventListener('click', (e) => {
  const b = e.target.closest('[data-geo]'); if (!b) return;
  const g = b.dataset.geo;
  if (g === 'ruler' || g === 'prot') {
    const a = availRect();
    const [wx, wy] = toWorld(a.x + a.w / 2 + (g === 'prot' ? 60 : -40), a.y + a.h * (g === 'prot' ? 0.68 : 0.42));
    const on = toggleInstrument(g, wx, wy);
    toast(on ? (g === 'ruler' ? 'Regla: un dedo la mueve, dos la giran' : 'Transportador: un dedo lo mueve, dos lo giran') : (g === 'ruler' ? 'Regla guardada' : 'Transportador guardado'));
  }
  if (g === 'compass') { setTool('compass'); toast('Compás: toca el centro y arrastra. Quieto ½ s = solo un arco'); }
  if (g === 'off') { inst.ruler = null; inst.prot = null; if (tool === 'compass') setTool('pen'); }
  closePopovers(); renderLive();
});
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
  if (a === 'bg') { syncPopovers(); showPop('bg', $('#page-badge')); return; }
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
  rememberView();
  doc.cur = i;
  clearSelection();
  restoreView();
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
  if (a === 'present') setPresent(!document.body.classList.contains('present'));
  if (a === 'calibrate') openCalibration();
  if (a === 'settings') openSettings();
  if (a === 'pdf') exportPdf();
});

// ============================================================
// Modo presentación: los alumnos solo ven la hoja
// ============================================================
let revealTimer = 0;
function setPresent(on) {
  document.body.classList.toggle('present', on);
  document.body.classList.remove('reveal');
  $('#btn-present').classList.toggle('on', on);
  const it = $('[data-menu="present"]'); if (it) it.textContent = on ? '▣ Salir del modo presentación' : '▣ Modo presentación';
  if (on) toast('Modo presentación: toca la pestaña del borde para ver las herramientas', 2600);
  renderLive();
}
function reveal() {
  if (!document.body.classList.contains('present')) return;
  document.body.classList.add('reveal');
  clearTimeout(revealTimer);
  revealTimer = setTimeout(function hideLater() {
    if (openPop || anyDialogOpen()) { revealTimer = setTimeout(hideLater, 1500); return; }
    document.body.classList.remove('reveal');
  }, 4000);
}
$('#present-tab').addEventListener('click', reveal);
['#toolbar', '#hud'].forEach(q => $(q).addEventListener('pointerdown', () => { if (document.body.classList.contains('reveal')) reveal(); }));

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
// Texto
// ============================================================
let editingText = null, textAt = null, textColor = null;
const TEXT_SIZES = { s: 28, m: 40, l: 60, t: 84 };
function openText(item = null, wx, wy) {
  editingText = item; textAt = item ? null : [wx, wy];
  $('#txt-input').value = item ? item.text : '';
  $('#txt-size').value = item ? (Object.keys(TEXT_SIZES).find(k => TEXT_SIZES[k] === item.size) || 'm') : (settings.textSize || 'm');
  $('#txt-bold').checked = item ? !!item.bold : false;
  textColor = item ? item.color : (settings.color === '#ffffff' || settings.color === '#facc15' ? '#111827' : settings.color);
  const sw = $('#txt-colors');
  if (!sw.children.length) for (const c of COLORS.filter(c => c !== '#ffffff' && c !== '#facc15')) {
    const b = document.createElement('button'); b.style.background = c; b.dataset.c = c;
    b.addEventListener('click', () => { textColor = c; [...sw.children].forEach(x => x.classList.toggle('on', x.dataset.c === c)); });
    sw.appendChild(b);
  }
  [...sw.children].forEach(x => x.classList.toggle('on', x.dataset.c === textColor));
  $('#txt-ok').textContent = item ? 'Guardar' : 'Poner';
  openDlg('#dlg-text');
  setTimeout(() => $('#txt-input').focus(), 60);
}
$('#txt-ok').addEventListener('click', () => {
  const text = $('#txt-input').value.replace(/\s+$/, '');
  if (!text.trim()) { closeDlg('#dlg-text'); return; }
  const size = TEXT_SIZES[$('#txt-size').value] || 40, bold = $('#txt-bold').checked;
  settings.textSize = $('#txt-size').value; saveSettings();
  const m = measureText(text, size, bold);
  snapshot();
  if (editingText) {
    const old = editingText, k = old.w / old.baseW;
    const it = { ...old, text, size, bold, color: textColor, baseW: m.w, w: m.w * k, h: m.h * k };
    page().items = page().items.map(x => x === old ? it : x);
    setSelection([it]);
  } else {
    const it = { t: 'x', id: uid(), text, size, bold, color: textColor, x: textAt[0], y: textAt[1] - size * 0.6, w: m.w, h: m.h, baseW: m.w };
    page().items = page().items.concat([it]);
  }
  closeDlg('#dlg-text');
  afterChange();
});
$('#txt-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('#txt-ok').click(); });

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
  if (!doc || home.visible() || (e.target && e.target.closest && e.target.closest('input, textarea, math-field'))) return;
  const items = [...(e.clipboardData?.items || [])];
  const it = items.find(i => i.kind === 'file' && i.type.startsWith('image/'));
  const f = it ? it.getAsFile() : [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (f) { e.preventDefault(); insertImageBlob(f); }
});
document.addEventListener('dragover', (e) => { if (doc && !home.visible()) { e.preventDefault(); document.body.classList.add('dropping'); } });
document.addEventListener('dragleave', (e) => { if (e.target === document.documentElement || e.clientX <= 0 || e.clientY <= 0) document.body.classList.remove('dropping'); });
document.addEventListener('drop', async (e) => {
  document.body.classList.remove('dropping');
  if (!doc || home.visible()) return;
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])];
  for (const f of files) {
    if (f.type.startsWith('image/')) await insertImageBlob(f, e.clientX, e.clientY);
    else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) { openPdfFile(f, f.name); break; }
  }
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
async function insertImageBlob(blob, atX, atY) {
  try {
    const im = await blobToImage(blob);
    const { url, w, h } = imageToDataUrl(im);
    const [vw, vh] = visibleWorldSize();
    const k = Math.min(vw * 0.6 / w, vh * 0.6 / h);
    const [cx, cy] = atX !== undefined ? toWorld(atX, atY) : viewCenterWorld();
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
  const canPenOnly = !!(settings.calib && settings.calib.finger > 0);
  $('#set-penonly').checked = settings.penOnly && canPenOnly; $('#set-penonly').disabled = !canPenOnly;
  $('#set-penonly-hint').textContent = canPenOnly ? '' : 'Disponible cuando la calibración logra distinguir tu dedo del lápiz (paso 4).';
  $('#set-hide').checked = settings.autohide;
  openDlg('#dlg-settings');
}
$('#set-palm').addEventListener('input', (e) => { settings.palm = +e.target.value; $('#set-palm-val').textContent = settings.palm ? settings.palm + ' px' : 'desactivado'; saveSettings(); });
$('#set-smooth').addEventListener('input', (e) => { settings.smooth = +e.target.value; $('#set-smooth-val').textContent = Math.round(settings.smooth * 100) + '%'; saveSettings(); });
$('#set-thumb').addEventListener('change', (e) => { settings.thumb = e.target.value; updateThumbIcon(); saveSettings(); });
$('#set-thumbshow').addEventListener('change', (e) => { settings.thumbShow = e.target.checked; thumb.classList.toggle('hidden', !settings.thumbShow); saveSettings(); });
$('#set-left').addEventListener('change', (e) => { settings.left = e.target.checked; applyHand(); saveSettings(); });
$('#set-penonly').addEventListener('change', (e) => { settings.penOnly = e.target.checked; saveSettings(); });
$('#set-ghost').addEventListener('change', (e) => { settings.ghost = e.target.checked; saveSettings(); });
$('#set-hide').addEventListener('change', (e) => { settings.autohide = e.target.checked; document.body.classList.toggle('autohide', settings.autohide); saveSettings(); });
function applyHand() {
  document.body.classList.toggle('left-handed', settings.left);
  document.body.classList.toggle('right-handed', !settings.left);
  setZoom(view.z); renderStatic(); renderLive();
}

// ============================================================
// Calibración (módulo aparte)
// ============================================================
function openCalibration(first = false) {
  closePopovers();
  runCalibration({
    first,
    onSave: (r) => {
      if (!r) { if (first) { settings.calibrated = true; saveSettings(); } return; }
      settings.calib = r.calib; settings.palm = r.palm; settings.penOnly = r.penOnly;
      settings.offX = 0; settings.offY = 0; settings.calibrated = true;
      saveSettings(); toast('Calibración guardada');
    },
  });
}

// ============================================================
// Botón "atrás" de Android (enviado por la app nativa)
// ============================================================
window.addEventListener('pizarraBack', () => {
  if (calibrationOpen()) return closeCalibration();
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
  else if (!e.ctrlKey && !e.metaKey && !e.altKey && doc && !home.visible()) {
    const k = e.key.toLowerCase();
    const map = { p: 'pen', b: 'pen', e: 'eraser', l: 'laser', s: 'select', v: 'select', t: 'text', c: 'compass' };
    if (map[k]) setTool(map[k]);
    else if (k === 'arrowright' || k === 'pagedown') { if (doc.cur < doc.pages.length - 1) goPage(doc.cur + 1); }
    else if (k === 'arrowleft' || k === 'pageup') { if (doc.cur > 0) goPage(doc.cur - 1); }
  }
});
cvL.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) setZoom(view.z * Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY);
  else { view.ox -= e.shiftKey ? e.deltaY : e.deltaX; view.oy -= e.shiftKey ? 0 : e.deltaY; clampView(); }
  renderStatic(); renderLive();
}, { passive: false });

// ============================================================
// Inicio
// ============================================================
let home = null;
const homeStub = { visible: () => false, show() {}, hide() {}, render() {}, setPcStatus() {}, setVersion() {}, setUpdate() {} };
async function init() {
  try {
    const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (native) ctxL = cvL.getContext('2d', { desynchronized: true }) || ctxL;
  } catch {}
  const splash = runSplash();
  initInstruments({
    toScreen, toWorld, s: () => view.s, cw: () => cw, ch: () => ch,
    unit: () => (doc && (page().bg === 'cartesian' || page().bg === 'numberline') ? page().unit || 1 : 1),
  });
  const s = await store.get('settings');
  if (s) settings = { ...DEFAULTS, ...s };
  setupToolbar(); updateThumbIcon();
  thumb.classList.toggle('hidden', !settings.thumbShow);
  document.body.classList.toggle('autohide', settings.autohide);
  if (REMOTE) {
    document.body.classList.add('remote');
    settings.left = false; settings.thumbShow = false;
    home = homeStub;
    applyHand(); resize();
    window.addEventListener('resize', resize);
    initPcLink(appApi);
    await splash;
    initRemote(appApi);
    setTimeout(() => { loadMathKit().catch(() => {}); }, 3000);
    return;
  }
  await loadIndex();
  home = initHome(notebooksApi);
  applyHand();
  resize();
  window.addEventListener('resize', resize);
  initPcLink(appApi);
  initUpdater(appApi);
  remoteHooks.onMeta = (o) => {
    // la PC pide abrir una pizarra
    if (o.op === 'openReq' && o.nb) {
      if (o.nb === currentNb && !home.visible()) transport && transport.send({ op: 'open', from: clientId, ...docSnapshot() });
      else openNotebook(o.nb);
    }
  };
  await splash;
  home.show(false);
  // la calibración de precisión es nueva: se ofrece una vez aunque ya calibraras antes
  if (!settings.calib) setTimeout(() => openCalibration(true), 900);
  // precarga el editor de ecuaciones cuando el teléfono esté libre
  setTimeout(() => { loadMathKit().catch(() => {}); }, 4000);
}
// API para los módulos de PC y actualizaciones
const appApi = {
  get home() { return home; },
  toast, insertImageBlob, saveNow: () => saveNow(),
  isBoardOpen: () => !!doc && !home.visible(),
  applyOp: (o) => applyOp(o), snapshot: () => docSnapshot(), resetSync: () => resetSync(),
  setTransport: (t) => { transport = t; }, loadRemoteDoc: (st) => loadRemoteDoc(st), remoteHooks,
  openNotebook: (id) => openNotebook(id), get currentNb() { return currentNb; },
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
