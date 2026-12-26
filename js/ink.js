// 手写。一笔 = 一串落笔点，坐标以“页宽 = 2100”为单位，和屏幕大小、放大倍数都没有关系。
// 屏幕上和导出 PDF 用的是同一条矢量轮廓，所以放多大都清楚，印出来也和写的时候一样。
export const UNIT = 2100;
const Q = 50; // 存的时候精确到 1/50 单位，约等于 A4 纸上的 0.003 毫米

/* ---------- 存和取 ---------- */
export function encode(pts) {
  const out = []; let a = 0, b = 0, c = 0;
  for (const p of pts) { const x = Math.round(p[0] * Q), y = Math.round(p[1] * Q), z = Math.round(p[2] * 100); out.push(x - a, y - b, z - c); a = x; b = y; c = z; }
  return out;
}
export function decode(d) {
  const pts = []; let a = 0, b = 0, c = 0;
  for (let i = 0; i < d.length; i += 3) { a += d[i]; b += d[i + 1]; c += d[i + 2]; pts.push([a / Q, b / Q, c / 100]); }
  return pts;
}

/* ---------- 点 → 曲线 ---------- */
const turn = (a, b, c) => { const x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = c[0] - b[0], y2 = c[1] - b[1]; return Math.abs(Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2)); };
// 只抹掉屏幕取整造成的细小锯齿：前后各看一个点（不会拖后），急转弯的地方不动，
// 而且最多只挪 lim（大约三分之一个像素），所以写得再快也不会把弯儿抹平。
export function smooth(p, lim = 0.1) {
  if (p.length < 3) return p.map(q => [...q]);
  return p.map((q, i) => {
    if (!i || i === p.length - 1) return [...q];
    const a = p[i - 1], b = p[i + 1], z = (a[2] + 2 * q[2] + b[2]) / 4;
    if (turn(a, q, b) > 1.1) return [q[0], q[1], z];
    const x = (a[0] + b[0] - 2 * q[0]) / 4, y = (a[1] + b[1] - 2 * q[1]) / 4, s = Math.min(1, lim / (Math.hypot(x, y) || 1));
    return [q[0] + x * s, q[1] + y * s, z];
  });
}
// 去掉多余的点：去掉以后，线的位置最多差 tol
export function thin(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1; const st = [[0, p.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(), a = p[i], b = p[j], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; let m = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const t = L ? Math.max(0, Math.min(1, ((p[k][0] - a[0]) * dx + (p[k][1] - a[1]) * dy) / L)) : 0;
      const d = Math.max(Math.hypot(p[k][0] - a[0] - t * dx, p[k][1] - a[1] - t * dy), Math.abs(p[k][2] - a[2] - t * (b[2] - a[2])) * 1.5);
      if (d > m) { m = d; at = k; }
    }
    if (m > tol) { keep[at] = 1; st.push([i, at], [at, j]); }
  }
  return p.filter((_, i) => keep[i]);
}
// 曲线一定穿过每一个落笔点（向心 Catmull-Rom），再切成足够细的小段
export function curve(p) {
  if (p.length < 3) return p;
  const out = [p[0]], n = p.length, D = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  for (let i = 0; i < n - 1; i++) {
    const b = p[i], c = p[i + 1], a = p[i - 1] || [2 * b[0] - c[0], 2 * b[1] - c[1], b[2]], d = p[i + 2] || [2 * c[0] - b[0], 2 * c[1] - b[1], c[2]];
    const t1 = D(a, b), t2 = t1 + D(b, c), t3 = t2 + D(c, d);
    const at = t => [0, 1].map(k => {
      const A1 = (t1 - t) / t1 * a[k] + t / t1 * b[k], A2 = (t2 - t) / (t2 - t1) * b[k] + (t - t1) / (t2 - t1) * c[k], A3 = (t3 - t) / (t3 - t2) * c[k] + (t - t2) / (t3 - t2) * d[k];
      return (t2 - t) / (t2 - t1) * ((t2 - t) / t2 * A1 + t / t2 * A2) + (t - t1) / (t2 - t1) * ((t3 - t) / (t3 - t1) * A2 + (t - t1) / (t3 - t1) * A3);
    });
    // 急转弯处不要绕圈
    const sharp = (p[i - 1] && turn(a, b, c) > 1.4) || (p[i + 2] && turn(b, c, d) > 1.4);
    const h = at((t1 + t2) / 2), dev = Math.hypot(h[0] - (b[0] + c[0]) / 2, h[1] - (b[1] + c[1]) / 2), k = sharp ? 1 : Math.min(12, 1 + Math.floor(Math.sqrt(dev / 0.02)));
    for (let s = 1; s < k; s++) { const [x, y] = at(t1 + (t2 - t1) * s / k); out.push([x, y, b[2] + (c[2] - b[2]) * s / k]); }
    out.push(c);
  }
  return out;
}
const n2 = v => +v.toFixed(2);
const disc = (x, y, r) => `M${n2(x - r)} ${n2(y)}a${n2(r)} ${n2(r)} 0 1 0 ${n2(2 * r)} 0a${n2(r)} ${n2(r)} 0 1 0 ${n2(-2 * r)} 0Z`;
const widthOf = (v, p) => v.f ? v.w * (0.45 + 0.95 * Math.sqrt(p)) : v.w;
// 笔迹轮廓。每小段是一个四边形，转弯和两头补圆，方向全部一致，所以不会出现空洞
export function outline(v, pts = decode(v.d)) {
  const c = curve(pts).filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 0.01), n = c.length, r = c.map(p => widthOf(v, p[2]) / 2);
  if (n === 1) return disc(c[0][0], c[0][1], Math.max(r[0], v.w * 0.55));
  const dir = [], len = []; for (let i = 0; i < n - 1; i++) { const x = c[i + 1][0] - c[i][0], y = c[i + 1][1] - c[i][1], l = Math.hypot(x, y); len.push(l); dir.push([x / l, y / l]); }
  let d = disc(c[0][0], c[0][1], r[0]) + disc(c[n - 1][0], c[n - 1][1], r[n - 1]); const joint = [];
  for (let i = 1; i < n - 1; i++) {
    const a = dir[i - 1], b = dir[i], t = Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]));
    if (t > 0.35 || Math.tan(t / 2) * r[i] > 0.45 * Math.min(len[i - 1], len[i])) { joint[i] = null; d += disc(c[i][0], c[i][1], r[i]); }
    else { const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y); joint[i] = [x / l, y / l]; }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = joint[i] || dir[i], b = joint[i + 1] || dir[i], p = c[i], q = c[i + 1], s = r[i], t = r[i + 1];
    // 和圆的走向保持一致（屏幕坐标里逆时针）
    d += `M${n2(p[0] - a[1] * s)} ${n2(p[1] + a[0] * s)}L${n2(q[0] - b[1] * t)} ${n2(q[1] + b[0] * t)}L${n2(q[0] + b[1] * t)} ${n2(q[1] - b[0] * t)}L${n2(p[0] + a[1] * s)} ${n2(p[1] - a[0] * s)}Z`;
  }
  return d;
}
const memo = new WeakMap();
export const pathOf = v => { let d = memo.get(v); if (!d) memo.set(v, d = outline(v)); return d; };
export const HL = 0.42; // 荧光笔的透明度

/* ---------- 写字的界面 ---------- */
const PENS = ['#23408f', '#22252e', '#c2362b', '#1e7a4c'], LIGHTS = ['#ffcf3f', '#ff9db0', '#8fd3ff', '#a8e08a'];
const WPEN = [1.5, 2.4, 4.2], WHL = [14, 24, 36];
const COLOR = { '#23408f': '蓝色', '#22252e': '黑色', '#c2362b': '红色', '#1e7a4c': '绿色', '#ffcf3f': '黄色', '#ff9db0': '粉色', '#8fd3ff': '浅蓝', '#a8e08a': '浅绿' };

export function initInk(h) {
  // h：app.js 给的工具 { $, S, put, toast, prefs, savePrefs, page, scope, tag, fields, aspect, small, zoomAt, isZoomed, renderCrop, onToggle }
  const { $, S } = h, NS = 'http://www.w3.org/2000/svg', st = $('stage'), svg = $('strokes'), g = $('inkg'), live = $('live'), pad = $('padBox'), padSvg = $('padSvg'), padLive = $('padLive');
  let on = false, tool = 'pen', erasing = false, lasso = false, cur = null, box = null, undo = [], redo = [], seq = 0, penAt = -1e4, penDown = false, seen = false;
  const set = () => { h.prefs.ink ||= { pc: 0, pw: 1, hc: 0, hw: 1 }; return h.prefs.ink; };
  const H = () => UNIT / h.aspect(), pre = () => `${h.scope()}|ink.${h.tag()}.`;
  const strokes = () => { const p = pre(), o = []; for (const [k, e] of S.entries) if (k.startsWith(p) && S.filled(e)) o.push([k, e.v]); return o.sort((a, b) => (a[0] < b[0] ? -1 : 1)); };

  function add(k, v) {
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', pathOf(v)); p.setAttribute('fill', v.c); p.key = k;
    if (v.k === 'hl') { p.setAttribute('opacity', HL); p.style.mixBlendMode = 'multiply'; }
    // 荧光笔永远垫在字下面
    if (v.k === 'hl') g.insertBefore(p, [...g.children].find(e => !e.style.mixBlendMode) || null); else g.append(p);
  }
  function refresh() {
    g.replaceChildren(); svg.setAttribute('viewBox', `0 0 ${UNIT} ${H()}`); for (const [k, v] of strokes()) add(k, v);
  }
  const redraw = () => { refresh(); h.redraw(); };
  const drop = k => { for (const e of [...g.children]) if (e.key === k) e.remove(); };
  const save = (k, v) => { h.put(k, v); };
  function did(a) { undo.push(a); if (undo.length > 300) undo.shift(); redo = []; bar(); }
  function step(from, to, back) {
    const a = from.pop(); if (!a) return; to.push(a);
    for (const [k, v] of back ? a.add : a.del) { save(k, ''); drop(k); }
    for (const [k, v] of back ? a.del : a.add) save(k, v);
    redraw(); bar();
  }

  /* 两块可以写的地方：整页，和下面的放大格 */
  const main = { el: st, cv: live, rect: () => $('paper').getBoundingClientRect(), map: (r, x, y) => [(x - r.left) / r.width * UNIT, (y - r.top) / r.width * UNIT], k: r => r.width / UNIT, org: r => { const q = st.getBoundingClientRect(); return [r.left - q.left, r.top - q.top]; } };
  const zoomPad = { el: $('pad'), cv: padLive, rect: () => $('pad').getBoundingClientRect(), map: (r, x, y) => [box.x + (x - r.left) / r.width * box.w, box.y + (y - r.top) / r.width * box.w], k: r => r.width / box.w, org: r => [-box.x * r.width / box.w, -box.y * r.width / box.w] };
  function sizeCanvas(cv, el) { const d = window.devicePixelRatio || 1, w = Math.round(el.clientWidth * d), q = Math.round(el.clientHeight * d); if (cv.width !== w || cv.height !== q) { cv.width = w; cv.height = q; } if (cv === live) { const r = st.getBoundingClientRect(), a = $('app').getBoundingClientRect(); cv.style.cssText = `left:${r.left - a.left}px;top:${r.top - a.top}px;width:${st.clientWidth}px;height:${st.clientHeight}px`; } }
  function paintLive() {
    const c = cur, cv = c.s.cv, x = cv.getContext('2d'), d = window.devicePixelRatio || 1; c.raf = 0;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height);
    x.setTransform(c.k * d, 0, 0, c.k * d, c.o[0] * d, c.o[1] * d); x.globalAlpha = c.v.k === 'hl' ? HL : 1; x.fillStyle = c.v.c; x.fill(new Path2D(outline(c.v, smooth(c.raw, 0.33 / c.k))));
  }
  const wipe = s => { const x = s.cv.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, s.cv.width, s.cv.height); };

  function begin(s, e) {
    const r = s.rect(), p = set(), hl = tool === 'hl'; sizeCanvas(s.cv, s.el);
    cur = { s, r, lasso, id: e.pointerId, k: s.k(r), o: s.org(r), raw: [], gone: [], x: e.clientX, y: e.clientY, far: 0, R: e.pointerType === 'touch' ? 13 : 7, erase: erasing || (e.pointerType === 'pen' && (e.buttons & 32)), v: { k: hl ? 'hl' : 'pen', c: hl ? LIGHTS[p.hc] : PENS[p.pc], w: hl ? WHL[p.hw] : WPEN[p.pw], f: !hl && e.pointerType === 'pen' ? 1 : 0 } };
    try { s.el.setPointerCapture(e.pointerId); } catch { /* 有的浏览器不支持 */ }
    move(e);
  }
  function move(e) {
    const c = cur, list = e.getCoalescedEvents?.() || [], evs = list.length ? list : [e]; // 屏幕刷新之间的落笔点也一个不漏
    for (const q of evs) {
      const [x, y] = c.s.map(c.r, q.clientX, q.clientY), l = c.raw[c.raw.length - 1];
      if (l && Math.hypot(x - l[0], y - l[1]) * c.k < 0.35) { if (q.pressure > l[2]) l[2] = q.pressure; continue; }
      c.raw.push([x, y, c.v.f ? q.pressure : 0.5]);
      if (c.erase && !c.lasso) rub(c, l || [x, y], [x, y]);
    }
    c.far = Math.max(c.far, Math.hypot(e.clientX - c.x, e.clientY - c.y)); if (c.erase) c.lasso ? loop(c) : ring(c, e);
    if (!c.erase && !c.raf) c.raf = requestAnimationFrame(() => cur === c && paintLive());
  }
  function end(e, cancel) {
    const c = cur; if (!c || (e && e.pointerId !== c.id)) return; cur = null; cancelAnimationFrame(c.raf);
    // 点一下（没有拖）又没碰到手写：清掉那里打的字、打的勾
    if (c.erase && c.lasso && c.far >= 10) { wipe(c.s); if (!cancel) inside(c); return; }
    if (c.erase) { wipe(c.s); if (c.lasso && !cancel) rub(c, c.raw[0], c.raw[0]); if (!cancel && !c.gone.length && c.far < 10 && c.s === main) c.gone.push(...h.clearAt(c.x, c.y)); if (c.gone.length) did({ add: [], del: c.gone }); return; }
    if (cancel || !c.raw.length) return wipe(c.s);
    const v = { ...c.v, d: encode(thin(smooth(c.raw, 0.33 / c.k), 0.12 / c.k)) }, k = `${pre()}${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 4)}`;
    add(k, v); wipe(c.s); save(k, v); did({ add: [[k, v]], del: [] }); // 每写完一笔马上存
  }
  // 圈选：画出来的圈
  function loop(c) {
    const x = c.s.cv.getContext('2d'), d = window.devicePixelRatio || 1; wipe(c.s); x.setTransform(c.k * d, 0, 0, c.k * d, c.o[0] * d, c.o[1] * d);
    x.beginPath(); c.raw.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); x.globalAlpha = 1; x.fillStyle = '#a3271f1c'; x.fill(); x.setLineDash([7 / c.k, 5 / c.k]); x.lineWidth = 2 / c.k; x.strokeStyle = '#a3271f'; x.stroke(); x.setLineDash([]);
  }
  // 清掉圈里的：一笔有六成以上在圈里才算，所以圈歪一点不会带走旁边的字
  function inside(c) {
    const g = c.raw, test = (x, y) => { let t = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < (g[j][0] - g[i][0]) * (y - g[i][1]) / (g[j][1] - g[i][1]) + g[i][0]) t = !t; return t; };
    const list = strokes().filter(([, v]) => { const p = curve(decode(v.d)), n = p.filter(q => test(q[0], q[1])).length; return n >= p.length * 0.6; });
    list.push(...h.itemsIn(test)); if (list.length) clear(list, '圈里的清掉了'); else h.toast('圈里没有写过的内容');
  }
  function ring(c, e) { const x = c.s.cv.getContext('2d'), d = window.devicePixelRatio || 1, q = c.s.cv.getBoundingClientRect(); wipe(c.s); x.setTransform(d, 0, 0, d, 0, 0); x.globalAlpha = 1; x.beginPath(); x.arc(e.clientX - q.left, e.clientY - q.top, c.R, 0, 7); x.fillStyle = '#ffffffb0'; x.fill(); x.lineWidth = 1.5; x.strokeStyle = '#14224f'; x.stroke(); }
  // 橡皮：碰到哪一笔就擦掉哪一笔
  function rub(c, a, b) {
    const R = c.R / c.k;
    for (const [k, v] of strokes()) {
      const p = decode(v.d), lim = R + v.w / 2;
      const hit = p.some((q, i) => { const n = p[i + 1] || q; return near(q, n, a, b) < lim; });
      if (hit) { c.gone.push([k, v]); save(k, ''); drop(k); }
    }
  }
  const seg = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = x * x + y * y, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / l)) : 0; return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y); };
  const cross = (a, b, c, d) => { const s = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0; };
  const near = (a, b, c, d) => cross(a, b, c, d) ? 0 : Math.min(seg(a, c, d), seg(b, c, d), seg(c, a, b), seg(d, a, b));

  /* 谁在写、谁在拖 */
  const palm = e => e.pointerType === 'touch' && (penDown || performance.now() - penAt < 500 || Math.max(e.width, e.height) > 60);
  const fingers = new Map(); let pan = null;
  st.addEventListener('pointerdown', e => {
    if (!on || (e.pointerType === 'mouse' && e.button)) return;
    if (e.pointerType === 'pen') { if (!seen) { seen = true; if (box) closePad(); toast1(); bar(); } penDown = true; pan = null; if (cur) end(null); e.preventDefault(); return begin(main, e); }
    if (e.pointerType === 'mouse') { e.preventDefault(); return box && !erasing ? aim(e) : begin(main, e); }
    if (palm(e)) return; fingers.set(e.pointerId, 1);
    if (fingers.size > 1) { if (cur) end({ pointerId: cur.id }, true); pan = null; return; }
    if (h.small() && !h.isZoomed()) { pan = { tap: 1, x: e.clientX, y: e.clientY, id: e.pointerId }; return; }
    if (erasing && !seen) return begin(main, e);
    if (box || seen) pan = { x: e.clientX, y: e.clientY, sx: st.scrollLeft, sy: st.scrollTop, id: e.pointerId, tap: 1 }; else begin(main, e);
  });
  st.addEventListener('pointermove', e => {
    if (!on) return; if (e.pointerType === 'pen') penAt = performance.now();
    if (cur && cur.s === main && e.pointerId === cur.id) return move(e);
    if (pan && e.pointerId === pan.id) { const x = e.clientX - pan.x, y = e.clientY - pan.y; if (Math.hypot(x, y) > 8) pan.tap = 0; if (!pan.tap && pan.sx !== undefined) { st.scrollLeft = pan.sx - x; st.scrollTop = pan.sy - y; } }
  });
  const up = e => {
    fingers.delete(e.pointerId); if (e.pointerType === 'pen') { penDown = false; penAt = performance.now(); }
    if (cur && cur.s === main && e.pointerId === cur.id) return end(e, e.type === 'pointercancel' && e.pointerType === 'touch');
    if (pan && e.pointerId === pan.id) { const p = pan; pan = null; if (p.tap && e.type === 'pointerup') { if (h.small() && !h.isZoomed()) { h.zoomAt(e.clientX, e.clientY); if (box) aim(e); } else if (erasing) { const gone = tapErase(e); if (gone.length) did({ add: [], del: gone }); } else if (box) aim(e); } }
  };
  function tapErase(e) { const r = main.rect(), p = main.map(r, e.clientX, e.clientY), c = { k: main.k(r), R: 13, gone: [] }; rub(c, p, p); return c.gone.length ? c.gone : h.clearAt(e.clientX, e.clientY); }
  for (const t of ['pointerup', 'pointercancel']) st.addEventListener(t, e => on && up(e));
  const P = $('pad');
  P.addEventListener('pointerdown', e => { if (!box || cur || (e.pointerType === 'mouse' && e.button) || palm(e)) return; if (e.pointerType === 'pen') { seen = true; penDown = true; } e.preventDefault(); begin(zoomPad, e); });
  P.addEventListener('pointermove', e => { if (e.pointerType === 'pen') penAt = performance.now(); if (cur && cur.s === zoomPad && e.pointerId === cur.id) move(e); });
  for (const t of ['pointerup', 'pointercancel']) P.addEventListener(t, e => { if (e.pointerType === 'pen') { penDown = false; penAt = performance.now(); } if (cur && cur.s === zoomPad) end(e, false); });
  for (const x of [st, P]) { x.addEventListener('contextmenu', e => on && e.preventDefault()); x.addEventListener('touchstart', e => { if (on && (x === P || e.touches.length === 1)) e.preventDefault(); }, { passive: false }); }
  let told = false; const toast1 = () => { if (!told) { told = true; h.toast('认出手写笔了：笔写字，手指只用来拖动和放大'); } };

  /* 放大格：上面选一格，下面放大了写 */
  const LINE = 56;
  function aim(e) { const [x, y] = main.map(main.rect(), e.clientX, e.clientY); target(x, y); }
  function target(x, y) {
    const f = h.fields().filter(f => f.kind !== 'goto' && x >= f.x0 * UNIT && x <= f.x1 * UNIT && y >= f.y0 * H() && y <= f.y1 * H()).sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
    if (!f) return aimBox({ x0: Math.max(0, x - 30), x1: UNIT, y0: 0, y1: H(), top: Math.max(0, y - LINE / 2), line: LINE, x: Math.max(0, x - 30) });
    const y0 = f.y0 * H(), y1 = f.y1 * H(), tall = y1 - y0 > LINE * 1.5, line = tall ? LINE : y1 - y0;
    aimBox({ x0: f.x0 * UNIT, x1: f.x1 * UNIT, y0, y1, line, top: tall ? y0 + Math.min(Math.floor((y - y0) / LINE), Math.floor((y1 - y0) / LINE) - 1) * LINE : y0, x: f.x0 * UNIT, id: f.id });
  }
  function aimBox(b) {
    const r = P.getBoundingClientRect(), m = b.line * 0.05; box = { ...b, h: b.line + 2 * m, y: b.top - m }; box.w = box.h * r.width / r.height; box.x = Math.max(-4, b.x - 4);
    padSvg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`); $('padUse').setAttribute('href', '#inkg');
    const t = $('aim'); for (const [k, v] of Object.entries({ x: box.x, y: box.y, width: box.w, height: box.h })) t.setAttribute(k, v); t.style.display = '';
    // 上面的整页跟着走，让正在写的地方看得见
    const q = main.rect(), z = st.getBoundingClientRect(), k = q.width / UNIT, L = q.left + box.x * k, T = q.top + box.y * k;
    if (T < z.top + 8 || T + box.h * k > z.bottom - 8) st.scrollTop += T - z.top - z.height * 0.4; if (L < z.left || L + box.w * k > z.right) st.scrollLeft += L - z.left - 12;
    padBack();
  }
  let backNo = 0;
  async function padBack() {
    const me = ++backNo, r = P.getBoundingClientRect(), c0 = $('padBg'), d = Math.min(window.devicePixelRatio || 1, 3), b = { ...box }; c0.width = Math.round(r.width * d); c0.height = Math.round(r.height * d);
    const x = c0.getContext('2d'), src = $('paper').querySelector('canvas'), crop = [b.x / UNIT, b.y / H(), (b.x + b.w) / UNIT, (b.y + b.h) / H()];
    x.fillStyle = '#fff'; x.fillRect(0, 0, c0.width, c0.height);
    if (src) x.drawImage(src, crop[0] * src.width, crop[1] * src.height, (crop[2] - crop[0]) * src.width, (crop[3] - crop[1]) * src.height, 0, 0, c0.width, c0.height);
    try { const c = await h.renderCrop(crop, c0.width); if (me === backNo && box) x.drawImage(c, 0, 0, c0.width, c0.height); } catch { /* 用上面放大的那张也能写 */ }
  }
  function slide(n) {
    if (!box) return; let x = box.x + 4 + n * box.w * 0.7;
    if (n > 0) { // 接在这一行最后一笔的后面，不会把字切成两半
      let R = -1; for (const [, v] of strokes()) for (const p of decode(v.d)) if (p[0] > box.x && p[0] < box.x + box.w && p[1] > box.y && p[1] < box.y + box.h && p[0] > R) R = p[0];
      if (R > box.x + box.w * 0.25) x = R + 5;
    }
    if (n > 0 && x > box.x1 - box.w * 0.15) return newline(1); aimBox({ ...box, x: Math.max(box.x0, x) });
  }
  function newline(n) {
    if (!box) return; const top = box.top + n * box.line;
    if (box.line === LINE && top >= box.y0 - 1 && top + box.line <= box.y1 + 1) return aimBox({ ...box, top, x: box.x0 });
    const all = h.fields().filter(f => f.kind === 'text' && !f.dup), i = all.findIndex(f => f.id === box.id), f = i < 0 ? null : all[i + n]; if (f) target((f.x0 + 0.001) * UNIT, (f.y0 + 0.002) * H());
  }
  $('padNext').onclick = () => slide(1); $('padBack').onclick = () => slide(-1); $('padLine').onclick = () => newline(1);
  function openPad() { pad.hidden = false; h.relayout(); const r = st.getBoundingClientRect(), q = main.rect(), d = h.today(); if (d) target((d[0] + 0.045) * UNIT, 0.12 * H()); else {
    // 对准屏幕中间附近、最近的一个能写的格子
    const [x, y] = main.map(q, r.left + r.width * 0.3, r.top + r.height * 0.35), f = h.fields().filter(f => f.kind === 'text').map(f => [Math.hypot(f.x0 * UNIT - x, f.y0 * H() - y), f]).sort((a, b) => a[0] - b[0])[0]?.[1];
    if (f) target((f.x0 + 0.001) * UNIT, (f.y0 + 0.002) * H()); else target(x, y);
  } bar(); }
  function closePad() { box = null; pad.hidden = true; $('aim').style.display = 'none'; h.relayout(); bar(); }

  /* 工具条 */
  const icons = { pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>', hl: '<path d="M6 15l8-9 4 4-8 8H6zM4 21h12"/>', er: '<path d="M4 15l8-8 6 6-6 6H8zM12 19h8"/>', un: '<path d="M8 5L4 9l4 4M4 9h9a6 6 0 010 11h-3"/>', re: '<path d="M16 5l4 4-4 4M20 9h-9a6 6 0 000 11h3"/>', pad: '<rect x="4" y="13" width="16" height="7" rx="1.5"/><rect x="5" y="5" width="5" height="4" rx="1"/><path d="M12 7h5"/>' };
  const btn = (id, label, ic, press, fn, off) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.id = id; b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ic}</svg><span>${label}</span>`; if (press !== null) b.setAttribute('aria-pressed', press); b.disabled = !!off; b.onclick = fn; return b; };
  function bar() {
    if (!on) return; const p = set(), hl = tool === 'hl', cs = hl ? LIGHTS : PENS, ws = hl ? WHL : WPEN, ci = hl ? 'hc' : 'pc', wi = hl ? 'hw' : 'pw';
    const pick = t => () => { tool = t; erasing = false; bar(); if (h.small() && !seen && !box) openPad(); };
    const colors = cs.map((c, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'dot'; b.style.setProperty('--c', c); b.setAttribute('aria-label', COLOR[c]); b.setAttribute('aria-pressed', p[ci] === i); b.onclick = () => { p[ci] = i; erasing = false; h.savePrefs(); bar(); }; return b; });
    const widths = ws.map((w, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'wid'; b.innerHTML = `<i style="height:${[2, 4, 7][i]}px"></i>`; b.setAttribute('aria-label', ['细', '中', '粗'][i]); b.setAttribute('aria-pressed', p[wi] === i); b.onclick = () => { p[wi] = i; erasing = false; h.savePrefs(); bar(); }; return b; });
    $('inkbar').replaceChildren(btn('pen', '笔', icons.pen, tool === 'pen' && !erasing, pick('pen')), btn('hl', '荧光笔', icons.hl, hl && !erasing, pick('hl')), btn('er', '橡皮', icons.er, erasing, () => { erasing = !erasing; bar(); }),
      btn('un', '撤销', icons.un, null, () => step(undo, redo, true), !undo.length), btn('re', '重做', icons.re, null, () => step(redo, undo, false), !redo.length), btn('pad', '放大格', icons.pad, !!box, () => (box ? closePad() : openPad())), btn('ok', '完成', '<path d="M5 13l5 5L20 6"/>', null, () => toggle(false)), ...(erasing ? wipeRow() : [...colors, ...widths]));
  }
  // 用橡皮时，第二排换成说明和“清空这一页”
  function wipeRow() {
    const mk = (t, c, fn, on) => { const b = document.createElement('button'); b.type = 'button'; b.className = c; b.textContent = t; if (on !== undefined) b.setAttribute('aria-pressed', on); b.onclick = fn; return b; };
    return [mk('点或擦', 'way', () => { lasso = false; bar(); h.toast('点一下要清掉的字，手写擦过去就没了'); }, !lasso), mk('圈选', 'way', () => { lasso = true; bar(); h.toast('圈住要清掉的地方，松手就清'); }, lasso), mk('清空这一页', 'all', () => h.askClear())];
  }
  // 清掉一批内容，算一步，可以一次撤销
  function clear(list, msg = '已清空') { for (const [k] of list) save(k, ''); redraw(); if (list.length) { did({ add: [], del: list }); const a = undo[undo.length - 1]; h.toast(msg, '撤销', () => { if (undo[undo.length - 1] === a) step(undo, redo, true); }); } }
  function toggle(v = !on, erase = false) {
    if (v === on) return; if (cur) end(null, true); on = v; erasing = v && erase; lasso = false; fingers.clear(); pan = null; undo = []; redo = []; st.classList.toggle('draw', on); $('app').classList.toggle('drawing', on); $('inkbar').hidden = !on; live.hidden = !on;
    if (on) { bar(); h.enter(); if (h.small() && !seen && !erase) openPad(); else h.relayout(); } else { if (box) { box = null; pad.hidden = true; $('aim').style.display = 'none'; } h.relayout(); }
    h.onToggle(on, erase);
  }
  // 翻页以后
  function turned() { if (cur) end(null, true); undo = []; redo = []; refresh(); if (on) { h.enter(); if (box) openPad(); bar(); } }
  return { refresh, toggle, turned, clear, strokes, get on() { return on; }, busy: () => penDown || performance.now() - penAt < 500 || (cur && cur.v.f), reframe: () => { if (box) aimBox({ ...box, x: box.x + 4 }); } };
}
