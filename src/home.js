// Pantalla de bienvenida animada e inicio con las pizarras guardadas.
import { ICONS } from './icons.js';

const $ = (q, r = document) => r.querySelector(q);
let logoN = 0;
export const logo = () => { const id = 'lg' + (logoN++); return `<svg viewBox="0 0 120 120" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs>
  <rect class="l-bg" x="4" y="4" width="112" height="112" rx="28" fill="url(#${id})"/>
  <rect class="l-board" x="20" y="26" width="80" height="68" rx="9" fill="#fff"/>
  <g class="l-grid" stroke="#dbe4f0" stroke-width="1.2">
    <path d="M36 28v64M52 28v64M68 28v64M84 28v64M22 44h76M22 60h76M22 76h76"/>
  </g>
  <path class="l-axes" d="M24 78h72M60 90V30" stroke="#334155" stroke-width="2.4" stroke-linecap="round" fill="none"/>
  <path class="l-curve" d="M30 36 Q60 118 90 36" stroke="#ef4444" stroke-width="5" stroke-linecap="round" fill="none"/>
</svg>`; };

const GLYPHS = ['π', '∑', '√x', 'x²', '∫', 'Δ', 'θ', '∞', 'ƒ(x)', '±', '≠', 'α', '÷', 'log', 'y = mx + b', 'sen θ'];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Buenas noches' : h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'hace un momento';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  if (d === 1) return 'ayer';
  if (d < 7) return `hace ${d} días`;
  return new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initHome(api) {
  const home = $('#home');
  $('.h-logo').innerHTML = logo();
  const spl = $('#splash .sp-logo'); if (spl) spl.innerHTML = logo();
  $('#h-new').insertAdjacentHTML('afterbegin', ICONS.plus);
  $('#h-pc i').innerHTML = ICONS.pc;
  $('#h-calib i').innerHTML = ICONS.target;
  $('#h-settings i').innerHTML = ICONS.gear;

  // símbolos flotando en el fondo
  const gl = $('.h-glyphs');
  GLYPHS.forEach((g, i) => {
    const sp = document.createElement('span');
    sp.textContent = g;
    sp.style.left = `${(i * 61) % 100}%`;
    sp.style.top = `${(i * 37 + 11) % 92}%`;
    sp.style.fontSize = `${18 + (i * 7) % 22}px`;
    sp.style.animationDuration = `${16 + (i * 5) % 14}s`;
    sp.style.animationDelay = `${-(i * 3) % 17}s`;
    gl.appendChild(sp);
  });

  let menuFor = null;
  const cards = $('#h-cards');

  function render() {
    const list = api.listNotebooks();
    $('#h-count').textContent = list.length ? `${list.length}` : '';
    if (!list.length) {
      cards.innerHTML = `<div class="h-empty"><div class="h-empty-art">${logo()}</div>
        <b>Todavía no tienes pizarras</b><span>Crea una por alumno o por tema. Se guardan solas.</span></div>`;
      return;
    }
    cards.innerHTML = list.map((nb, i) => `
      <div class="h-card" data-id="${nb.id}" style="--i:${i}">
        <div class="h-thumb">${nb.thumb ? `<img src="${nb.thumb}" alt="">` : '<div class="h-thumb-empty"></div>'}</div>
        <div class="h-meta">
          <div class="h-name">${esc(nb.name)}</div>
          <div class="h-sub">${ago(nb.updated)} · ${nb.pages} ${nb.pages === 1 ? 'página' : 'páginas'}</div>
        </div>
        <button class="h-more" aria-label="Opciones">${ICONS.dots}</button>
      </div>`).join('');
  }

  cards.addEventListener('click', (e) => {
    const card = e.target.closest('.h-card'); if (!card) return;
    if (e.target.closest('.h-more')) { openCardMenu(card); return; }
    card.classList.add('pressed');
    api.openNotebook(card.dataset.id, card.querySelector('.h-thumb'));
  });

  function openCardMenu(card) {
    const m = $('#card-menu');
    menuFor = card.dataset.id;
    const r = card.querySelector('.h-more').getBoundingClientRect();
    m.classList.remove('hidden');
    m.style.left = Math.min(window.innerWidth - m.offsetWidth - 8, r.left - m.offsetWidth + r.width) + 'px';
    m.style.top = Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4) + 'px';
  }
  document.addEventListener('pointerdown', (e) => {
    const m = $('#card-menu');
    if (!m.classList.contains('hidden') && !e.target.closest('#card-menu') && !e.target.closest('.h-more')) m.classList.add('hidden');
  });
  $('#card-menu').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cm]'); if (!b) return;
    $('#card-menu').classList.add('hidden');
    const id = menuFor, nb = api.listNotebooks().find(n => n.id === id); if (!nb) return;
    if (b.dataset.cm === 'rename') {
      const name = await askName('Renombrar pizarra', nb.name, 'Guardar');
      if (name) { await api.renameNotebook(id, name); render(); }
    } else if (b.dataset.cm === 'dup') { await api.duplicateNotebook(id); render(); }
    else if (b.dataset.cm === 'delete') {
      const ok = await confirmBox(`¿Eliminar “${nb.name}”?`, 'Se borran todas sus páginas. No se puede deshacer.', 'Eliminar');
      if (ok) {
        const el = cards.querySelector(`[data-id="${id}"]`);
        if (el) { el.classList.add('leaving'); await new Promise(r => setTimeout(r, 260)); }
        await api.deleteNotebook(id); render();
      }
    }
  });

  $('#h-new').addEventListener('click', async () => {
    const d = new Date();
    const def = `Clase ${d.toLocaleDateString('es', { day: 'numeric', month: 'short' })}`;
    const name = await askName('Nueva pizarra', def, 'Crear');
    if (!name) return;
    const id = await api.createNotebook(name);
    render();
    const card = cards.querySelector(`[data-id="${id}"]`);
    api.openNotebook(id, card && card.querySelector('.h-thumb'));
  });
  $('#h-calib').addEventListener('click', () => api.openCalibration());
  $('#h-settings').addEventListener('click', () => api.openSettings());
  $('#h-pc').addEventListener('click', () => api.openPc());

  function show(fromBoard = false) {
    $('#h-greet').textContent = `${greeting()}, profe`;
    render();
    home.classList.remove('hidden', 'out');
    home.classList.add(fromBoard ? 'back' : 'enter');
    // reinicia animaciones de entrada
    void home.offsetWidth;
    home.classList.add('play');
    setTimeout(() => home.classList.remove('enter', 'back', 'play'), 1200);
  }
  function hide() {
    home.classList.add('out');
    setTimeout(() => { home.classList.add('hidden'); home.classList.remove('out'); }, 380);
  }
  const visible = () => !home.classList.contains('hidden');

  return {
    show, hide, render, visible,
    setPcStatus(text, state) {
      $('#h-pc-status').textContent = text;
      $('#h-pc').dataset.state = state || '';
    },
    setVersion(v) { $('#h-version').textContent = v; },
    setUpdate(html, onClick) {
      const u = $('#h-update');
      if (!html) { u.classList.add('hidden'); return; }
      u.innerHTML = html; u.classList.remove('hidden'); u.onclick = onClick;
    },
  };
}

export function runSplash() {
  const sp = $('#splash');
  const t = $('#splash .sp-title');
  t.innerHTML = 'Pizarra Mate'.split('').map((c, i) => `<span style="--d:${i}">${c === ' ' ? '&nbsp;' : c}</span>`).join('');
  sp.classList.add('play');
  return new Promise((res) => {
    setTimeout(() => { sp.classList.add('out'); res(); }, 1500);
    setTimeout(() => sp.remove(), 2200);
  });
}

// ---------- Diálogos pequeños con estilo propio ----------
export function askName(title, value, okText) {
  return new Promise((resolve) => {
    const d = $('#dlg-name');
    $('#name-title').textContent = title;
    $('#name-ok').textContent = okText;
    const inp = $('#name-input');
    inp.value = value;
    d.classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
    const done = (v) => { d.classList.add('hidden'); cleanup(); resolve(v); };
    const ok = () => { const v = inp.value.trim(); if (v) done(v.slice(0, 60)); };
    const cancel = (e) => { if (e.target === d || e.target.closest('[data-cancel]')) done(null); };
    const key = (e) => { if (e.key === 'Enter') ok(); };
    $('#name-ok').addEventListener('click', ok);
    d.addEventListener('click', cancel);
    inp.addEventListener('keydown', key);
    function cleanup() { $('#name-ok').removeEventListener('click', ok); d.removeEventListener('click', cancel); inp.removeEventListener('keydown', key); }
  });
}
export function confirmBox(title, text, okText) {
  return new Promise((resolve) => {
    const d = $('#dlg-confirm');
    $('#confirm-title').textContent = title; $('#confirm-text').textContent = text; $('#confirm-ok').textContent = okText;
    d.classList.remove('hidden');
    const done = (v) => { d.classList.add('hidden'); $('#confirm-ok').onclick = null; d.onclick = null; resolve(v); };
    $('#confirm-ok').onclick = () => done(true);
    d.onclick = (e) => { if (e.target === d || e.target.closest('[data-cancel]')) done(false); };
  });
}
