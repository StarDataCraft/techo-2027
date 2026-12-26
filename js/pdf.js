import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
const base = new URL('../vendor/pdfjs/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';

let doc = null;
export const getDoc = () => doc;
export async function openPdf(buf) {
  if (doc) await doc.loadingTask.destroy().catch(() => {});
  cache.clear();
  doc = await pdfjs.getDocument({
    data: new Uint8Array(buf.slice(0)), // pdf.js 会拿走这块内存，所以给它一份副本
    cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', isEvalSupported: false,
  }).promise;
  return doc;
}
export async function pageAspect(n = 1) {
  const v = (await doc.getPage(n)).getViewport({ scale: 1 });
  return v.width / v.height;
}
export async function pageText(n) {
  const p = await doc.getPage(n), v = p.getViewport({ scale: 1 }), t = await p.getTextContent();
  return t.items.filter(i => i.str && i.str.trim()).map(i => {
    const [x, y] = v.convertToViewportPoint(i.transform[4], i.transform[5]);
    return { s: i.str, x: x / v.width, y: y / v.height, w: i.width / v.width };
  });
}

// 把页面的一块画到画布上。crop 用 0–1 的比例表示
const cache = new Map();
export function renderCrop(n, crop, px) {
  const key = [n, crop.map(c => c.toFixed(4)), Math.round(px)].join('|');
  if (cache.has(key)) { const c = cache.get(key); cache.delete(key); cache.set(key, c); return c; }
  const job = (async () => {
    const p = await doc.getPage(n), v1 = p.getViewport({ scale: 1 }), [x0, y0, x1, y1] = crop;
    let scale = px / ((x1 - x0) * v1.width);
    const area = px * scale * (y1 - y0) * v1.height;
    if (area > 9e6) scale *= Math.sqrt(9e6 / area); // 手机浏览器的画布大小有上限
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((x1 - x0) * v1.width * scale));
    c.height = Math.max(1, Math.round((y1 - y0) * v1.height * scale));
    const viewport = p.getViewport({ scale, offsetX: -x0 * v1.width * scale, offsetY: -y0 * v1.height * scale });
    await p.render({ canvas: c, viewport }).promise;
    return c;
  })();
  cache.set(key, job);
  job.catch(() => cache.delete(key));
  job.then(trim, () => {});
  return job;
}
// 高清页面很占内存，手机上只留最近几张
async function trim() {
  let sum = 0;
  for (const [k, j] of [...cache].reverse()) {
    const c = await Promise.race([j.catch(() => null), Promise.resolve()]); if (!c) continue;
    sum += c.width * c.height;
    if (sum > 26e6 && !c.isConnected) { cache.delete(k); c.width = c.height = 0; }
  }
}
export async function raster(n, w = 1050) {
  const p = await doc.getPage(n), v1 = p.getViewport({ scale: 1 }), viewport = p.getViewport({ scale: w / v1.width });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
  await p.render({ canvas: c, viewport }).promise;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, g = new Float32Array(c.width * c.height);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  const r = { w: c.width, h: c.height, g };
  c.width = c.height = 0;
  return r;
}
