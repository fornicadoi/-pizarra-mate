// Busca versiones nuevas publicadas en GitHub y las instala desde la app.
import { Capacitor, registerPlugin } from '@capacitor/core';

const Updater = registerPlugin('Updater');
const REPO = 'fornicadoi/-pizarra-mate';
const native = Capacitor.isNativePlatform();
const $ = (q) => document.querySelector(q);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let app, current = { versionCode: 0, versionName: 'web' }, available = null, lastCheck = 0, nagged = false;

function notesHtml(body) {
  const lines = (body || '').split('\n').map(l => l.trim()).filter(Boolean);
  const items = lines.filter(l => /^[-*•]\s+/.test(l)).map(l => l.replace(/^[-*•]\s+/, ''));
  if (!items.length) return `<p>${esc(lines.join(' ')) || 'Mejoras y correcciones.'}</p>`;
  return `<ul>${items.map((t, i) => `<li style="animation-delay:${i * 50}ms">${esc(t)}</li>`).join('')}</ul>`;
}

async function check(force = false) {
  if (!native) return;
  if (!force && Date.now() - lastCheck < 20 * 60 * 1000) return;
  lastCheck = Date.now();
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return;
    const rel = await r.json();
    const n = parseInt(String(rel.tag_name || '').split('.').pop(), 10);
    const asset = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
    if (!asset || !(n > current.versionCode)) { available = null; app.home.setUpdate(null); return; }
    available = { n, name: rel.name || `Versión 1.0.${n}`, body: rel.body || '', url: asset.browser_download_url, size: asset.size };
    app.home.setUpdate(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/></svg>
      <div><b>Nueva versión 1.0.${n} disponible</b><small>Toca para ver las novedades</small></div><span class="go">Actualizar</span>`, openDialog);
    if (app.isBoardOpen() && !nagged) { nagged = true; app.toast('Hay una actualización: instálala desde Inicio cuando termines la clase', 3500); }
  } catch {}
}

function openDialog() {
  if (!available) return;
  $('.upd-icon').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>';
  $('#upd-title').textContent = `Novedades · versión 1.0.${available.n}`;
  $('#upd-notes').innerHTML = notesHtml(available.body);
  $('#upd-size').textContent = available.size ? `${(available.size / 1048576).toFixed(1)} MB · tus pizarras se conservan` : '';
  $('#upd-bar').classList.add('hidden'); $('#upd-perm').classList.add('hidden');
  $('#upd-go').disabled = false; $('#upd-go').textContent = 'Actualizar ahora';
  $('#dlg-update').classList.remove('hidden');
}

async function install() {
  if (!available) return;
  app.saveNow();
  const info = await Updater.info();
  if (!info.canInstall) { $('#upd-perm').classList.remove('hidden'); return; }
  const btn = $('#upd-go'); btn.disabled = true; btn.textContent = 'Descargando…';
  $('#upd-bar').classList.remove('hidden'); $('#upd-bar i').style.width = '0%';
  const sub = await Updater.addListener('progress', (e) => {
    $('#upd-bar i').style.width = e.pct + '%'; btn.textContent = `Descargando… ${e.pct}%`;
  });
  try {
    await Updater.install({ url: available.url });
    btn.textContent = 'Abriendo el instalador…';
  } catch (err) {
    const msg = String(err.message || err);
    if (msg.includes('PERMISO')) $('#upd-perm').classList.remove('hidden');
    else app.toast(msg, 3500);
    btn.disabled = false; btn.textContent = 'Reintentar';
  } finally { sub.remove(); }
}

export async function initUpdater(appApi) {
  app = appApi;
  if (native) { try { current = await Updater.info(); } catch {} }
  app.home.setVersion(native ? `Versión ${current.versionName}` : 'Versión web');
  $('#upd-go').addEventListener('click', install);
  $('#upd-perm-btn').addEventListener('click', () => Updater.openInstallSettings());
  $('#dlg-update').addEventListener('click', (e) => { if (e.target === $('#dlg-update') || e.target.closest('[data-close]')) $('#dlg-update').classList.add('hidden'); });
  setTimeout(() => check(true), 2500);
  setInterval(() => check(), 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    check();
    // al volver de los ajustes de permisos, reintenta solo
    if (!$('#upd-perm').classList.contains('hidden')) Updater.info().then(i => { if (i.canInstall) { $('#upd-perm').classList.add('hidden'); install(); } });
  });
  window.__updTest = { show: (n, body) => { available = { n, body, url: '', size: 4.3 * 1048576 }; openDialog(); app.home.setUpdate(`<div><b>Nueva versión 1.0.${n} disponible</b><small>Toca para ver las novedades</small></div><span class="go">Actualizar</span>`, openDialog); } };
}
