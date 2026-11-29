import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { PAGE_W, PAGE_H, drawPage, getImage } from './render.js';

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

export async function buildPdf(pages) {
  await waitImages(pages);
  const scale = 1.25;
  const cv = document.createElement('canvas');
  cv.width = Math.round(PAGE_W * scale); cv.height = Math.round(PAGE_H * scale);
  const ctx = cv.getContext('2d');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [PAGE_W * 0.4, PAGE_H * 0.4], compress: true });
  pages.forEach((page, i) => {
    if (i > 0) pdf.addPage([PAGE_W * 0.4, PAGE_H * 0.4], 'landscape');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawPage(ctx, page);
    const data = cv.toDataURL('image/jpeg', 0.9);
    pdf.addImage(data, 'JPEG', 0, 0, PAGE_W * 0.4, PAGE_H * 0.4, undefined, 'FAST');
  });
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
