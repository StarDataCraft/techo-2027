// 把写的内容印回手帐，生成一份新的 PDF（在本机完成）
import { entries, filled, val } from './store.js';
import { pathOf, HL, UNIT } from './ink.js';
import { pageFields, pageScope, pageTag } from './planner.js';
import { H } from './templates.js';
const INK = '#23408f', FONT = '"Kaiti SC",STKaiti,KaiTi,"PingFang SC","Noto Sans CJK SC",sans-serif';

const loadLib = () => window.PDFLib ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = new URL('../vendor/pdf-lib/pdf-lib.min.js', import.meta.url).href;
  s.onload = ok; s.onerror = no; document.head.append(s);
});
function wrap(ctx, text, w) {
  const out = [];
  for (const para of text.split('\n')) {
    let l = '';
    for (const ch of para.match(/[A-Za-z0-9'’.,:;/%+-]+|\s|[^]/gu) || ['']) {
      if (l && ctx.measureText(l + ch).width > w) { out.push(l); l = ch.trim() ? ch : ''; } else l += ch;
      while (ctx.measureText(l).width > w && l.length > 1) { let k = l.length - 1; while (k > 1 && ctx.measureText(l.slice(0, k)).width > w) k--; out.push(l.slice(0, k)); l = l.slice(k); }
    }
    out.push(l);
  }
  return out;
}
function text(ctx, s, x, y, w, h, max, o = {}) {
  let size = max, ls;
  for (; ; size -= 0.5) { ctx.font = `${size}px ${FONT}`; ls = wrap(ctx, s, w); if (ls.length * size * 1.22 <= h || size <= 6) break; }
  const lh = size * 1.22, room = Math.max(1, Math.floor((h + lh * 0.25) / lh));
  if (ls.length > room) { ls = ls.slice(0, room); ls[room - 1] = ls[room - 1].slice(0, -1) + '…'; } // 放不下的不印到别的格子里
  const top = o.mid ? y + (h - ls.length * lh) / 2 : y;
  ctx.textBaseline = 'middle'; ctx.textAlign = o.center ? 'center' : o.right ? 'right' : 'left';
  ls.forEach((l, i) => ctx.fillText(l, o.center ? x + w / 2 : o.right ? x + w : x, top + (i + 0.5) * lh));
}
export function drawPage(ctx, p, W, HH) {
  const sc = pageScope(p) + '|', u = W / 1050;
  ctx.fillStyle = ctx.strokeStyle = INK; ctx.lineCap = ctx.lineJoin = 'round';
  const dot = (x, y, r) => { ctx.beginPath(); ctx.arc(x * W, y * HH, r * u, 0, 7); ctx.fill(); };
  let n = 0; const sleep = [];
  for (const f of pageFields(p)) {
    const x = f.x0 * W, y = f.y0 * HH, w = (f.x1 - f.x0) * W, h = (f.y1 - f.y0) * HH, v = val(sc + f.id);
    if (f.kind === 'text' && v) { n++; text(ctx, v, x + 2 * u, y, w - 4 * u, h, Math.min(h * 0.62, f.one || f.center ? 11.8 * u : 12.6 * u), { mid: f.one || f.center, center: f.center, right: f.right }); }
    if (f.kind === 'check' && v) {
      n++; const cx = x + w / 2, cy = y + h / 2, s = Math.min(w, h) * 0.32;
      if (f.mark === 'dot') dot(cx / W, cy / HH, 4); else { ctx.lineWidth = 2 * u; ctx.beginPath(); ctx.moveTo(cx - s, cy); ctx.lineTo(cx - s * 0.2, cy + s * 0.8); ctx.lineTo(cx + s * 1.2, cy - s); ctx.stroke(); }
    }
    if (f.kind === 'trackers') for (let i = 0; i < 7; i++) { const t = val(`${sc}tr${i}`); if (t) { n++; ctx.save(); ctx.translate(H.tr(i) * W, y + h - 2 * u); ctx.rotate(-Math.PI / 2); ctx.font = `${9 * u}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, 0, 0, h - 4 * u); ctx.restore(); } }
    if (f.kind === 'health') {
      const g = k => val(`${sc}${f.id}.${k}`), cy = (f.y0 + f.y1) / 2;
      if (g('mood') != null && g('mood') !== '') { n++; dot(H.mood[g('mood')], cy, 4); }
      if (g('sleep') != null && g('sleep') !== '') { n++; dot(H.sleep[g('sleep')], cy, 4); sleep.push([H.sleep[g('sleep')], cy, f.n]); }
      for (let i = 0; i < 7; i++) if (g('t' + i)) { n++; dot(H.tr(i), cy, 4); }
      if (g('memo')) { n++; text(ctx, g('memo'), 0.832 * W, y, 0.117 * W, h, 11 * u, { mid: true }); }
    }
  }
  ctx.globalAlpha = 0.55; ctx.lineWidth = 1.3 * u;
  sleep.forEach((s, i) => { const b = sleep[i - 1]; if (b && s[2] - b[2] === 1) { ctx.beginPath(); ctx.moveTo(b[0] * W, b[1] * HH); ctx.lineTo(s[0] * W, s[1] * HH); ctx.stroke(); } });
  ctx.globalAlpha = 1;
  for (const [k, e] of entries) if (k.startsWith(sc + 'free.') && filled(e) && (e.v.p ?? pageTag(p)) === pageTag(p)) { n++; const o = e.v; text(ctx, o.t, o.x * W, o.y * HH, o.w * W, (1 - o.y) * HH, 12.6 * u); }
  return n;
}
export async function exportPdf(buf, map, onStep) {
  await loadLib();
  const { PDFDocument, rgb, BlendMode } = window.PDFLib, d = await PDFDocument.load(buf, { ignoreEncryption: true }), ps = d.getPages();
  let done = 0;
  for (const p of map.pages) {
    const sc = pageScope(p) + '|';
    if (![...entries].some(([k, e]) => k.startsWith(sc) && filled(e))) continue;
    const mine = `${sc}ink.${pageTag(p)}.`, ink = [...entries].filter(([k, e]) => k.startsWith(mine) && filled(e)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, e]) => e.v);
    const pg = ps[p.n - 1], b = pg.getCropBox(), W = 2100, h = Math.round(W * b.height / b.width), c = document.createElement('canvas');
    c.width = W; c.height = h;
    const typed = drawPage(c.getContext('2d'), p, W, h);
    // 手写直接画成矢量线条，打印出来不会糊
    for (const v of [...ink.filter(v => v.k === 'hl'), ...ink.filter(v => v.k !== 'hl')]) {
      const n = parseInt(v.c.slice(1), 16), hl = v.k === 'hl';
      pg.drawSvgPath(pathOf(v), { x: b.x, y: b.y + b.height, scale: b.width / UNIT, color: rgb((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255), opacity: hl ? HL : 1, blendMode: hl ? BlendMode.Multiply : BlendMode.Normal });
    }
    if (ink.length || typed) onStep?.(++done);
    if (!typed) continue;
    const blob = await new Promise(r => c.toBlob(r, 'image/png')); c.width = c.height = 0;
    pg.drawImage(await d.embedPng(await blob.arrayBuffer()), { x: b.x, y: b.y, width: b.width, height: b.height });
  }
  return new Blob([await d.save()], { type: 'application/pdf' });
}
