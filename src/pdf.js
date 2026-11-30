import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { PAGE_W, PAGE_H, drawPage, getImage } from './render.js';
import { unionBBox, itemBBox, rectsIntersect } from './geometry.js';

function waitImages(pages) {
  const srcs = new Set();
  for (const p of pages) for (const it of p.items) if (it.src) srcs.add(it.src);
  return Promise.all([...srcs].map(src => new Promise(res => {
    const im = getImage(src);
    if (im.complete && im.naturalWidth) return res();
    im.addEventListener('load', res, { once: true });
    im.addEventListener('error', res, { once: true });
  })));
}

// Zonas a exportar de una página del lienzo infinito:
// - si todo cabe en el marco inicial, el marco (como siempre);
// - si es algo más grande, un solo recuadro que lo abarca;
// - si es enorme, mosaicos del tamaño del marco (se omiten los vacíos).
export function pageRegions(page) {
  const frame = { x: 0, y: 0, w: PAGE_W, h: PAGE_H };
  if (!page.items.length) return [frame];
  const b = unionBBox(page.items);
  if (b.x >= -5 && b.y >= -5 && b.x + b.w <= PAGE_W + 5 && b.y + b.h <= PAGE_H + 5) return [frame];
  const pad = 40;
  const r = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  if (r.w <= PAGE_W * 1.6 && r.h <= PAGE_H * 1.6) {
    // conserva proporción 20:9 si es posible, para que se vea como una hoja
    const k = Math.max(r.w / PAGE_W, r.h / PAGE_H);
    const w = PAGE_W * k, h = PAGE_H * k;
    return [{ x: r.x + r.w / 2 - w / 2, y: r.y + r.h / 2 - h / 2, w, h }];
  }
  const out = [];
  const cols = Math.ceil(r.w / PAGE_W), rows = Math.ceil(r.h / PAGE_H);
  const x0 = r.x + r.w / 2 - cols * PAGE_W / 2, y0 = r.y + r.h / 2 - rows * PAGE_H / 2;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const t = { x: x0 + i * PAGE_W, y: y0 + j * PAGE_H, w: PAGE_W, h: PAGE_H };
    if (page.items.some(it => rectsIntersect(itemBBox(it), t))) out.push(t);
  }
  return out.length ? out : [frame];
}

export async function buildPdf(pages) {
  await waitImages(pages);
  let pdf = null;
  for (const page of pages) {
    for (const r of pageRegions(page)) {
      const scale = Math.min(2.2, 2600 / Math.max(r.w, r.h));
      const cv = document.createElement('canvas');
      cv.width = Math.round(r.w * scale); cv.height = Math.round(r.h * scale);
      const ctx = cv.getContext('2d');
      ctx.setTransform(scale, 0, 0, scale, -r.x * scale, -r.y * scale);
      drawPage(ctx, page, null, r, scale);
      const pw = r.w * 0.4 * (PAGE_W / Math.max(r.w, PAGE_W)), ph = pw * r.h / r.w;
      const orient = pw >= ph ? 'landscape' : 'portrait';
      if (!pdf) pdf = new jsPDF({ orientation: orient, unit: 'pt', format: [pw, ph], compress: true });
      else pdf.addPage([pw, ph], orient);
      pdf.addImage(cv.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, pw, ph, undefined, 'FAST');
    }
  }
  return pdf;
}

export function fileStamp() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}

// Guarda/comparte el PDF. En el APK usa el menú "Compartir" de Android; en un navegador lo descarga.
export async function savePdf(pdf, name) {
  if (Capacitor.isNativePlatform()) {
    const b64 = pdf.output('datauristring').split(',')[1];
    const res = await Filesystem.writeFile({ path: name, data: b64, directory: Directory.Cache });
    await Share.share({ title: name, dialogTitle: 'Guardar o enviar el PDF', files: [res.uri] });
    return 'shared';
  }
  pdf.save(name);
  return 'downloaded';
}
