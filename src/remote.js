import { logo } from './home.js';
// Pizarra en la PC: se conecta al teléfono (misma red Wi-Fi), carga la pizarra abierta
// y sincroniza en vivo en ambos sentidos.

const $ = (q) => document.querySelector(q);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let app, pin = '', es = null, loaded = false, buffer = [], lost = false;

function ui() {
  const el = document.createElement('div');
  el.id = 'remote';
  el.innerHTML = `
    <div class="h-bg"><div class="blob b1"></div><div class="blob b2"></div><div class="h-gridbg"></div></div>
    <div class="rm-box">
      <div class="rm-head"><div class="rm-logo"></div><div><h1>Pizarra Mate en tu PC</h1><p id="rm-sub">Conectando con el teléfono…</p></div></div>
      <div id="rm-pin" class="hidden">
        <p>Escribe el PIN que aparece en el teléfono, en <b>Conectar con PC</b>.</p>
        <div class="rm-digits">${'<input inputmode="numeric" maxlength="1">'.repeat(4)}</div>
        <div class="rm-err" id="rm-err"></div>
      </div>
      <div id="rm-choose" class="hidden">
        <p id="rm-choose-msg">Elige una pizarra. También se abrirá en el teléfono.</p>
        <div class="rm-cards" id="rm-cards"></div>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('.rm-logo').innerHTML = logo();
  const ins = [...el.querySelectorAll('.rm-digits input')];
  ins.forEach((inp, i) => {
    inp.addEventListener('input', async () => {
      inp.value = inp.value.replace(/\D/g, '').slice(-1);
      if (inp.value && i < 3) ins[i + 1].focus();
      const code = ins.map(x => x.value).join('');
      if (code.length === 4) {
        pin = code;
        const ok = await connect();
        if (!ok) { $('#rm-err').textContent = 'PIN incorrecto. Revisa el número en el teléfono.'; ins.forEach(x => x.value = ''); ins[0].focus(); }
      }
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !inp.value && i > 0) ins[i - 1].focus(); });
    inp.addEventListener('paste', (e) => {
      const t = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 4);
      if (t.length === 4) { e.preventDefault(); t.split('').forEach((c, k) => ins[k].value = c); ins[3].dispatchEvent(new Event('input')); }
    });
  });
  $('#rm-cards').addEventListener('click', (e) => {
    const c = e.target.closest('[data-id]'); if (!c) return;
    c.classList.add('pressed');
    $('#rm-sub').textContent = 'Abriendo la pizarra en el teléfono…';
    send({ op: 'openReq', nb: c.dataset.id, from: 'pc' });
  });
}
function show(which) {
  $('#remote').classList.remove('hidden', 'out');
  $('#rm-pin').classList.toggle('hidden', which !== 'pin');
  $('#rm-choose').classList.toggle('hidden', which !== 'choose');
  if (which === 'pin') setTimeout(() => $('.rm-digits input').focus(), 50);
}
function hide() {
  const r = $('#remote'); r.classList.add('out');
  setTimeout(() => r.classList.add('hidden'), 380);
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 3600) return `hace ${Math.max(1, Math.round(s / 60))} min`; if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}
function choose(list, msg) {
  $('#rm-sub').textContent = 'Conectado al teléfono';
  $('#rm-choose-msg').textContent = msg || 'Elige una pizarra. También se abrirá en el teléfono.';
  $('#rm-cards').innerHTML = (list || []).length ? list.map((n, i) => `
    <div class="h-card" data-id="${n.id}" style="--i:${i}">
      <div class="h-thumb">${n.thumb ? `<img src="${n.thumb}" alt="">` : '<div class="h-thumb-empty"></div>'}</div>
      <div class="h-meta"><div class="h-name">${esc(n.name)}</div><div class="h-sub">${ago(n.updated)} · ${n.pages} pág.</div></div>
    </div>`).join('') : '<p class="rm-empty">Todavía no hay pizarras. Crea una en el teléfono.</p>';
  show('choose');
}

async function api(path, opts = {}) {
  return fetch(path + (path.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(pin), { cache: 'no-store', ...opts });
}
function send(o) {
  fetch('/api/op', { method: 'POST', headers: { 'X-Pin': pin, 'Content-Type': 'application/json' }, body: JSON.stringify(o) })
    .then(r => { if (!r.ok) throw new Error(); if (lost) { lost = false; app.toast('Conexión recuperada'); } })
    .catch(() => { if (!lost) { lost = true; app.toast('Sin conexión con el teléfono: revisa el Wi-Fi', 3500); } });
}

function handle(o) {
  if (o.op === 'openReq') return;
  if (o.op === 'open') { loaded = true; app.loadRemoteDoc(o); hide(); app.toast(`Pizarra: ${o.name}`); return; }
  if (o.op === 'close') { loaded = false; choose(o.list, 'El teléfono volvió al inicio. Elige una pizarra para seguir.'); return; }
  app.applyOp(o);
}

function listen() {
  if (es) es.close();
  es = new EventSource('/api/events?pin=' + encodeURIComponent(pin));
  es.onmessage = (ev) => {
    let o; try { o = JSON.parse(ev.data); } catch { return; }
    if (!loaded && o.op !== 'open' && o.op !== 'close') { buffer.push(o); return; }
    handle(o);
  };
  es.onerror = () => { if (!lost) { lost = true; app.toast('Reconectando con el teléfono…', 2500); } };
  es.onopen = () => { if (lost) { lost = false; app.toast('Conexión recuperada'); refresh(); } };
}

async function refresh() {
  const r = await api('/api/state');
  const st = await r.json();
  if (st.nb && st.doc) {
    loaded = true; app.loadRemoteDoc(st); hide();
    const pending = buffer.filter(o => o.nb === st.nb); buffer = [];
    pending.forEach(handle);
  } else choose(st.list);
}

async function connect() {
  try {
    const r = await api('/api/state');
    if (r.status === 401) return false;
    if (!r.ok) throw new Error();
    try { localStorage.setItem('pizarra-pin', pin); } catch {}
    app.setTransport({ active: () => loaded, send });
    listen();
    const st = await r.json();
    if (st.nb && st.doc) { loaded = true; app.loadRemoteDoc(st); hide(); app.toast(`Conectado · ${st.name}`); }
    else choose(st.list);
    return true;
  } catch {
    $('#rm-sub').textContent = 'No encuentro el teléfono. ¿Está la app abierta y en la misma red Wi-Fi?';
    setTimeout(() => connect(), 3000);
    return true;
  }
}

export async function initRemote(appApi) {
  app = appApi;
  ui();
  app.remoteHooks.choose = async () => {
    try { const r = await api('/api/state'); const st = await r.json(); choose(st.list, 'Elige otra pizarra. También se abrirá en el teléfono.'); } catch {}
  };
  app.remoteHooks.onMeta = (o) => handle(o);
  try { pin = localStorage.getItem('pizarra-pin') || ''; } catch {}
  show('none');
  if (pin && await connect()) return;
  $('#rm-sub').textContent = 'Necesito el PIN del teléfono';
  show('pin');
}
