// Conexión con la PC por Wi-Fi + bandeja de ejercicios recibidos (imágenes y PDF).
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as store from './store.js';
import { ICONS } from './icons.js';

// Simulación del teléfono solo para pruebas automáticas (?simphone): imita el plugin nativo.
const SIM = typeof location !== 'undefined' && location.search.includes('simphone');
function simPlugin() {
  const base = 'http://127.0.0.1:8642', L = {};
  let es = null;
  const ensure = () => { if (es) return; es = new EventSource(base + '/sim/phone-events'); es.onmessage = (m) => { const { type, payload } = JSON.parse(m.data); (L[type] || []).forEach(cb => cb(payload)); }; };
  const st = { running: true, url: base, pin: '4831', ip: '127.0.0.1', port: 8642, lastPing: 0 };
  return {
    start: async () => { ensure(); return st; }, stop: async () => st, status: async () => st, remove: async () => ({}),
    broadcast: async ({ data }) => { await fetch(base + '/sim/broadcast', { method: 'POST', body: data }); },
    reply: async ({ rid, data }) => { await fetch(base + '/sim/reply?rid=' + rid, { method: 'POST', body: data }); },
    addListener: async (n, cb) => { ensure(); (L[n] = L[n] || []).push(cb); return { remove() {} }; },
  };
}
const PcLink = SIM ? simPlugin() : registerPlugin('PcLink');
const native = Capacitor.isNativePlatform() || SIM;
const $ = (q) => document.querySelector(q);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let app = null;
let inbox = [];            // [{ id, name, kind, time, thumb, pages }]
let state = { running: false, url: '', pin: '', ip: '' };
let connected = false;

// ---------- pdf.js (se carga solo si llega un PDF) ----------
let pdfjsP = null;
function pdfjs() {
  if (!pdfjsP) pdfjsP = import(/* @vite-ignore */ new URL('vendor/pdfjs/pdf.min.js', location.href).href).then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.js', location.href).href;
    return m;
  });
  return pdfjsP;
}
async function openPdf(blob) {
  const lib = await pdfjs();
  return lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
}
async function renderPdfPage(pdf, n, targetW) {
  const pg = await pdf.getPage(n);
  const v1 = pg.getViewport({ scale: 1 });
  const vp = pg.getViewport({ scale: targetW / v1.width });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  return c;
}
const canvasToBlob = (c, type = 'image/webp', q = 0.92) => new Promise(r => c.toBlob(r, type, q));

async function thumbOf(blob, kind) {
  try {
    let src;
    if (kind === 'pdf') {
      const pdf = await openPdf(blob);
      const c = await renderPdfPage(pdf, 1, 300);
      return { thumb: c.toDataURL('image/jpeg', 0.75), pages: pdf.numPages };
    }
    src = await createImageBitmap(blob);
    const k = Math.min(1, 300 / src.width);
    const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return { thumb: c.toDataURL('image/jpeg', 0.75) };
  } catch { return { thumb: '' }; }
}

// ---------- Recepción ----------
async function receiveBlob(blob, name, mime) {
  const kind = (mime === 'application/pdf' || /\.pdf$/i.test(name)) ? 'pdf' : 'image';
  const id = Math.random().toString(36).slice(2, 10);
  const meta = await thumbOf(blob, kind);
  const entry = { id, name, kind, time: Date.now(), ...meta };
  await store.set('inboxfile:' + id, blob);
  inbox.unshift(entry);
  await store.set('inbox', inbox);
  updateCounts();
  showArrival(entry);
  if (!$('#dlg-inbox').classList.contains('hidden')) renderInbox();
}

async function onNativeReceived(ev) {
  try {
    const url = Capacitor.convertFileSrc(ev.path.startsWith('file://') ? ev.path : 'file://' + ev.path);
    const blob = await (await fetch(url)).blob();
    await receiveBlob(blob, ev.name, ev.mime);
    PcLink.remove({ path: ev.path }).catch(() => {});
  } catch (err) {
    app.toast('No pude leer el archivo recibido');
  }
}

// ---------- Notificación de llegada ----------
let arrivalTimer = 0;
function showArrival(entry) {
  const a = $('#arrival');
  a.innerHTML = `<div class="ar-th" style="${entry.thumb ? `background-image:url(${entry.thumb})` : ''}">${entry.kind === 'pdf' ? '<b>PDF</b>' : ''}</div>
    <div class="ar-tx"><small>Llegó de la PC</small><div>${esc(entry.name)}</div></div>
    ${app.isBoardOpen() ? `<button class="ar-go">${entry.kind === 'pdf' ? 'Ver páginas' : 'Insertar'}</button>` : ''}
    <button class="ar-tray">Bandeja</button>`;
  a.classList.remove('hidden', 'leave');
  void a.offsetWidth; a.classList.add('show');
  const go = a.querySelector('.ar-go'); if (go) go.onclick = () => { hideArrival(); useEntry(entry); };
  a.querySelector('.ar-tray').onclick = () => { hideArrival(); openInbox(); };
  clearTimeout(arrivalTimer); arrivalTimer = setTimeout(hideArrival, 7000);
}
function hideArrival() {
  const a = $('#arrival'); a.classList.add('leave'); a.classList.remove('show');
  setTimeout(() => a.classList.add('hidden'), 300);
}

async function useEntry(entry) {
  if (!app.isBoardOpen()) { app.toast('Abre una pizarra para insertarlo'); return; }
  const blob = await store.get('inboxfile:' + entry.id);
  if (!blob) { app.toast('El archivo ya no está en la bandeja'); return; }
  if (entry.kind === 'pdf') return openPdfPicker(entry, blob);
  closeDialogs();
  app.insertImageBlob(blob);
}

// PDF soltado o pegado directamente (por ejemplo en la PC)
export function openPdfFile(blob, name) { return openPdfPicker({ name: name || 'documento.pdf' }, blob); }

// ---------- Selector de páginas de PDF ----------
async function openPdfPicker(entry, blob) {
  const d = $('#dlg-pdf');
  $('#pdf-title').textContent = entry.name;
  const grid = $('#pdf-pages'); grid.innerHTML = '<div class="hint">Abriendo PDF…</div>';
  $('#dlg-inbox').classList.add('hidden');
  d.classList.remove('hidden');
  let pdf;
  try { pdf = await openPdf(blob); } catch { grid.innerHTML = '<div class="err">No pude abrir este PDF.</div>'; return; }
  grid.innerHTML = '';
  for (let n = 1; n <= pdf.numPages; n++) {
    const b = document.createElement('button'); b.className = 'pdf-pg'; b.style.animationDelay = Math.min(n, 12) * 35 + 'ms';
    b.innerHTML = `<div class="pdf-th"></div><span>Página ${n}</span>`;
    b.onclick = async () => {
      app.toast('Insertando página…');
      const c = await renderPdfPage(pdf, n, 1800);
      closeDialogs();
      app.insertImageBlob(await canvasToBlob(c));
    };
    grid.appendChild(b);
  }
  $('#pdf-all').onclick = async () => {
    const btn = $('#pdf-all'); btn.disabled = true;
    const list = [];
    let split = false;
    for (let n = 1; n <= pdf.numPages; n++) {
      btn.textContent = `Preparando ${n} de ${pdf.numPages}…`;
      const c = await renderPdfPage(pdf, n, 1800);
      if (c.height > c.width * 0.8) {
        // hoja vertical: se parte en mitad superior e inferior para que se lea grande en la pantalla horizontal
        split = true;
        const half = Math.ceil(c.height / 2), ov = Math.round(c.height * 0.03);
        for (const [y0, hh] of [[0, half + ov], [half - ov, c.height - half + ov]]) {
          const p = document.createElement('canvas'); p.width = c.width; p.height = hh;
          p.getContext('2d').drawImage(c, 0, y0, c.width, hh, 0, 0, c.width, hh);
          list.push({ url: p.toDataURL('image/webp', 0.9), w: p.width, h: p.height });
        }
      } else list.push({ url: c.toDataURL('image/webp', 0.9), w: c.width, h: c.height });
    }
    btn.disabled = false; btn.textContent = 'Añadir todas como páginas nuevas';
    closeDialogs();
    app.addPagesWithImages(list);
    if (split) setTimeout(() => app.toast('Cada hoja vertical se partió en 2 páginas para que se lea grande', 3200), 1900);
  };
  // miniaturas progresivas
  const ths = [...grid.querySelectorAll('.pdf-th')];
  for (let n = 1; n <= pdf.numPages; n++) {
    if (d.classList.contains('hidden')) break;
    try { const c = await renderPdfPage(pdf, n, 260); ths[n - 1].style.backgroundImage = `url(${c.toDataURL('image/jpeg', 0.7)})`; } catch {}
  }
}

// ---------- Bandeja ----------
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'ahora'; if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`; return new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}
function renderInbox() {
  const g = $('#inbox-grid');
  if (!inbox.length) {
    g.innerHTML = `<div class="inbox-empty">${ICONS.inbox}<b>La bandeja está vacía</b><span>Activa <b>Conectar con PC</b> y envía imágenes o PDF desde el navegador de tu computadora.</span></div>`;
    return;
  }
  g.innerHTML = inbox.map((e, i) => `<div class="ib-item" data-id="${e.id}" style="animation-delay:${Math.min(i, 10) * 35}ms">
      <div class="ib-th" style="${e.thumb ? `background-image:url(${e.thumb})` : ''}">${e.kind === 'pdf' ? `<b>PDF${e.pages ? ' · ' + e.pages + ' pág.' : ''}</b>` : ''}</div>
      <div class="ib-nm">${esc(e.name)}</div><small>${ago(e.time)}</small>
      <button class="ib-del" aria-label="Quitar">✕</button></div>`).join('');
}
async function deleteEntry(id) {
  inbox = inbox.filter(e => e.id !== id);
  await store.set('inbox', inbox); await store.del('inboxfile:' + id);
  updateCounts(); renderInbox();
}
function openInbox() {
  renderInbox();
  $('#inbox-hint').textContent = app.isBoardOpen() ? 'Toca un archivo para ponerlo en la página actual.' : 'Abre una pizarra para insertar estos archivos.';
  $('#dlg-pc').classList.add('hidden');
  $('#dlg-inbox').classList.remove('hidden');
}
function updateCounts() {
  const n = inbox.length;
  $('#pc-inbox-btn').textContent = n ? `Ver bandeja (${n})` : 'Ver bandeja';
}
function closeDialogs() { ['#dlg-inbox', '#dlg-pdf', '#dlg-pc'].forEach(s => $(s).classList.add('hidden')); }

// ---------- Panel "Conectar con PC" ----------
function renderPc() {
  const body = $('#pc-body');
  $('#pc-switch').checked = state.running;
  if (!native) {
    body.innerHTML = `<div class="pc-off">Esta función usa el Wi-Fi del teléfono: funciona dentro de la app instalada.</div>`;
    return;
  }
  if (!state.running) {
    body.innerHTML = `<div class="pc-off">${ICONS.pc}<span>Actívalo para recibir imágenes y PDF desde el navegador de tu computadora.<br><small>Ambos deben estar en la misma red Wi-Fi.</small></span></div>`;
    return;
  }
  if (!state.url) {
    body.innerHTML = `<div class="pc-off">${ICONS.pc}<span><b>No encuentro la red Wi-Fi.</b><br><small>Conecta el teléfono a la misma red que la PC y vuelve a activar.</small></span></div>`;
    return;
  }
  body.innerHTML = `<div class="pc-steps">
      <div class="pc-step"><em>1</em><div><small>En la PC, abre en el navegador</small><div class="pc-url">${esc(state.url)}</div></div></div>
      <div class="pc-step"><em>2</em><div><small>Escribe este PIN</small><div class="pc-pin">${state.pin.split('').map((c, i) => `<span style="animation-delay:${i * 70}ms">${c}</span>`).join('')}</div></div></div>
    </div>
    <div class="pc-status ${connected ? 'on' : ''}"><i></i>${connected ? 'PC conectada: lo que hagas en una pantalla aparece en la otra' : 'Esperando a la PC…'}</div>
    <div class="hint" style="margin-top:6px">En la PC tendrás la pizarra completa: dibujar con el ratón, pegar imágenes con Ctrl+V, arrastrar imágenes o PDF, fórmulas y elementos. ¿Solo quieres mandar archivos a la bandeja? Usa <b>${esc(state.url)}/enviar</b></div>`;
}
async function setRunning(on) {
  if (!native) { renderPc(); return; }
  try {
    state = on ? await PcLink.start() : await PcLink.stop();
    if (!on) connected = false;
    await store.set('pcOn', on);
  } catch (err) { app.toast('No se pudo activar: ' + (err.message || err)); state.running = false; }
  renderPc(); updateHomeStatus();
}
function updateHomeStatus() {
  if (!app.home) return;
  if (!state.running) app.home.setPcStatus('Envía ejercicios por Wi-Fi', '');
  else if (connected) app.home.setPcStatus('PC conectada', 'on');
  else app.home.setPcStatus(state.url ? `Esperando · ${state.url.replace('http://', '')}` : 'Sin Wi-Fi', 'wait');
}
function openPc() {
  renderPc(); updateCounts();
  $('#dlg-pc').classList.remove('hidden');
}

export async function initPcLink(appApi) {
  app = appApi;
  inbox = (await store.get('inbox')) || [];
  updateCounts();
  $('#pc-switch').addEventListener('change', (e) => setRunning(e.target.checked));
  $('#pc-inbox-btn').addEventListener('click', openInbox);
  $('#inbox-clear').addEventListener('click', async () => {
    for (const e of inbox.slice()) await store.del('inboxfile:' + e.id);
    inbox = []; await store.set('inbox', inbox); updateCounts(); renderInbox();
  });
  $('#inbox-grid').addEventListener('click', (e) => {
    const it = e.target.closest('.ib-item'); if (!it) return;
    if (e.target.closest('.ib-del')) { it.classList.add('leaving'); setTimeout(() => deleteEntry(it.dataset.id), 220); return; }
    const entry = inbox.find(x => x.id === it.dataset.id); if (entry) useEntry(entry);
  });
  for (const id of ['#dlg-pc', '#dlg-inbox', '#dlg-pdf']) {
    $(id).addEventListener('click', (e) => { if (e.target === $(id) || e.target.closest('[data-close]')) $(id).classList.add('hidden'); });
  }
  window.addEventListener('open-pc', openPc);
  window.addEventListener('open-inbox', openInbox);
  if (native) {
    let clients = 0;
    app.setTransport({
      active: () => state.running && clients > 0,
      send: (o) => { PcLink.broadcast({ data: JSON.stringify(o) }).catch(() => {}); },
    });
    PcLink.addListener('clients', (e) => {
      const had = clients; clients = e.n || 0;
      if (!had && clients) { app.resetSync(); connected = true; renderPc(); updateHomeStatus(); app.toast('La PC abrió la pizarra'); }
      if (had && !clients) { connected = false; renderPc(); updateHomeStatus(); }
    });
    PcLink.addListener('stateRequest', (e) => {
      app.resetSync();
      PcLink.reply({ rid: e.rid, data: JSON.stringify(app.snapshot()) }).catch(() => {});
    });
    PcLink.addListener('op', (e) => { try { app.applyOp(JSON.parse(e.data)); } catch {} });
    PcLink.addListener('received', onNativeReceived);
    PcLink.addListener('pc', () => { connected = true; renderPc(); updateHomeStatus(); app.toast('PC conectada'); });
    if (await store.get('pcOn')) await setRunning(true);
    else { try { state = await PcLink.status(); } catch {} }
    // si la PC deja de responder, vuelve a "esperando"
    setInterval(async () => {
      if (!state.running) return;
      try { const s = await PcLink.status(); const was = connected; connected = Date.now() - s.lastPing < 15000; state = s; if (was !== connected) { renderPc(); updateHomeStatus(); } } catch {}
    }, 5000);
  }
  updateHomeStatus();
  // Para pruebas en navegador
  window.__pcTest = { receive: (blob, name, mime) => receiveBlob(blob, name, mime || blob.type) };
}
