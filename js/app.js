import { CONFIG } from './config.js';
import { H } from './templates.js';
import * as S from './store.js';
import { openPdf, renderCrop, getDoc } from './pdf.js';
import { recognise, chapters, findToday, pageFields, pageScope, MAP_VERSION, iso, pageTag } from './planner.js';
import { exportPdf } from './export.js';
import { initInk } from './ink.js';

const $ = id => document.getElementById(id), ua = navigator.userAgent;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const svg = (inner, box = '0 0 24 24', cls = '') => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="${box}" class="${cls}" aria-hidden="true">${inner}</svg>`; return t.content.firstChild; };
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const wide = () => innerWidth >= 900 && innerHeight > 480;
const flat = () => innerHeight <= 480 && innerWidth >= 540; // 手机横过来。只看高度不行：安卓弹出键盘时页面也会变矮
if (isIOS) document.querySelector('meta[name=viewport]').content += ',maximum-scale=1'; // 只是不让 iOS 点输入框时自动放大，双指缩放照常

const BK = 'application/json,.json,text/plain,.txt'; // 安卓不加限制：微信存下来的文件常被改成 .txt.1，加了会选不中
let map, chs = [], pn = 1, zoom = 1, placing = null, prefs = {}, pdfBuf = null;

/* ---------- 小工具 ---------- */
let toastT;
function toast(msg, act, fn) {
  const t = $('toast'); t.replaceChildren(el('span', { textContent: msg }));
  if (act) t.append(el('button', { textContent: act, onclick: () => { t.classList.remove('show'); fn(); } }));
  t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? 6000 : 3200);
}
let failed = false, saveNo = 0;
const state = t => { const e = $('saved'); if (e) { e.textContent = t; e.classList.toggle('bad', failed); } };
async function put(k, v) {
  const mine = ++saveNo; state('正在保存…');
  try { await S.put(k, v); failed = false; if (mine === saveNo) state('已保存'); }
  catch { failed = true; state('没有保存成功'); toast('这次没有保存成功，可能是手机空间不够了'); }
}
const savePrefs = () => S.setKV('prefs', prefs).catch(() => {});
async function saveFile(blob, name) {
  if (window.claude) return toast('预览版不能存文件，正式网址里可以'), false;
  const f = new File([blob], name, { type: blob.type });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); return 'saved';
}

/* ---------- 导入页 ---------- */
function welcome() {
  $('app').hidden = true; $('welcome').hidden = false;
  let s = ''; for (let i = 0, r = 7; i < 90; i++) { const n = () => (r = r * 16807 % 2147483647) / 2147483647; s += `<circle cx="${n() * 400}" cy="${n() * 300}" r="${0.3 + n() ** 3 * 1.3}" fill="${n() > .85 ? '#f2d48a' : '#fff'}" opacity="${0.35 + n() * .6}"/>`; }
  $('stars').innerHTML = s;
  const step = (t, d) => el('li', {}, t, d ? el('small', { textContent: d }) : null);
  const first = isIOS && !standalone && !window.claude;
  $('steps').replaceChildren(...(first ? [step('先把这个网页放到桌面', '点浏览器的分享按钮，选“添加到主屏幕”。'), step('从桌面的图标打开', '在桌面图标里导入，内容才不容易丢。')] : []),
    step('把买到的手帐存到这台设备', isIOS ? '在收到手帐的 App 里点分享，选“存储到文件”。' : '微信里收到的话，点开文件，再选“保存”或“用其他应用打开”。'),
    step('点下面的按钮，选中它', '只需要做一次。'));
  $('pickNote').textContent = first ? '在这里也能直接导入，但不会自动带到桌面图标里。' : '';
  if (CONFIG.shopUrl) { $('shop').href = CONFIG.shopUrl; $('shop').hidden = false; }
}
const fail = m => { $('err').textContent = m; $('err').hidden = !m; };
async function importPdf(file) {
  fail(''); const pr = $('progress'), bar = $('progBar'); pr.hidden = false; $('pick').hidden = true; bar.style.width = '3%'; $('progText').textContent = '正在打开手帐…';
  try {
    const buf = await file.arrayBuffer(), head = new TextDecoder('latin1').decode(buf.slice(0, 1024));
    if (!head.includes('%PDF')) throw new Error('not-pdf');
    const doc = await openPdf(buf);
    $('progText').textContent = '正在认每一页是哪一天…';
    const m = await recognise(doc.numPages, (n, all) => { bar.style.width = 3 + 97 * n / all + '%'; });
    try { await S.setKV('pdf', buf); await S.setKV('map', m); } catch { toast('空间不够，手帐没能存下来，下次打开要重新导入'); }
    navigator.storage?.persist?.().catch(() => {});
    pdfBuf = buf; start(m);
    if (!chs.some(g => g.kind === 'week')) toast('没认出这是 2027手帐，不过照样能翻页、写字');
  } catch (e) {
    console.error(e);
    fail(e.message === 'not-pdf' ? '这个文件不是 PDF。请选择购买时收到的手帐 PDF 文件。' : e.name === 'PasswordException' ? '这份 PDF 有密码，打不开。请联系卖家要一份没有密码的。' : '这个文件打不开，可能没有下载完整。请重新下载后再试一次。');
  }
  pr.hidden = true; $('pick').hidden = false;
}
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importPdf(f); };
async function restore(e) {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const r = await S.restoreBackup(await f.text()), got = [r.n && `${r.n} 处内容`, r.pens && `${r.pens} 笔手写`].filter(Boolean).join('、'), msg = got ? `找回了 ${got}` : '这份备份里的内容，这里都已经有了';
    if (r.whole) { prefs.backupU = S.unsaved().top; prefs.backupAt = Math.max(r.at, prefs.backupAt || 0) || Date.now(); savePrefs(); }
    if (map) { closeSheet(); refresh(); ink.refresh(); toast(msg); remind(); } else { $('found').textContent = `${msg}。再选手帐文件，就会回到原来的格子里。`; $('found').hidden = false; fail(''); }
  } catch { const m = /\.pdf$/i.test(f.name) ? '这是 PDF，不是备份。请选名字里有“备份”的那个文件。' : '这不是手帐的备份文件。请选名字里有“备份”的那个文件。'; map ? toast(m) : fail(m); }
}
$('restore0').onchange = restore; if (!/Android/.test(ua)) $('restore0').accept = BK;

/* ---------- 翻页：和原来的 PDF 一样的顺序，一次一整页 ---------- */
const N = () => map.pages.length, page = () => map.pages[pn - 1];
const chapter = n => chs.find(g => g.panels.some(p => p.page.n === n)) || chs[0];
function start(m, at) {
  map = m; chs = chapters(m); $('slide').max = N(); $('welcome').hidden = true; $('app').hidden = false;
  const t = findToday(chs, new Date());
  go(t.g ? t.g.panels[t.i].page.n : at || 1);
  if (!prefs.tipped) { $('tip').hidden = false; $('tip').firstElementChild.textContent = wide() ? '点格子就能写，按左右方向键翻页。' : '左右滑动翻页。点一下放大，再点格子就能写。'; }
  remind();
}
$('tip').lastElementChild.onclick = () => { $('tip').hidden = true; prefs.tipped = 1; savePrefs(); remind(); };
function go(n) {
  pn = Math.max(1, Math.min(N(), n)); placing = null; zoom = 1; turnPage(); S.setKV('at', pn).catch(() => {});
}
function goToday() {
  const t = findToday(chs, new Date());
  if (t.g) { go(t.g.panels[t.i].page.n); if (t.where === 'weekend') toast('周末没有单独的一栏，可以写右边的本周回顾'); return; }
  const n = Math.round((new Date(CONFIG.year, 0, 1) - new Date(new Date().toDateString())) / 864e5);
  toast(t.where === 'before' ? `${CONFIG.year} 年 1 月 1 日开始，还有 ${n} 天` : t.where === 'after' ? '这本手帐已经写完一整年了' : '没认出每页的日期，请用目录翻页');
}
function goMonth(m) { const g = chs.find(g => g.id === 'm' + m); g ? go(g.panels[0].page.n) : toast('这份手帐里没找到这个月'); }
$('prev').onclick = () => go(pn - 1); $('next').onclick = () => go(pn + 1); $('title').onclick = () => openToc();
$('slide').oninput = e => { $('tNo').textContent = `${e.target.value} / ${N()}`; $('tName').textContent = chapter(+e.target.value).title; };
$('slide').onchange = e => go(+e.target.value);
$('draw').onclick = () => { placing = null; ink.toggle(true); };
$('erase').onclick = () => { placing = null; ink.toggle(true, true); };
$('pen').onclick = () => { placing = placing ? null : { new: true }; buttons(); if (placing) toast('点一下想写字的地方'); };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  const t = b.dataset.tab;
  if (t === 'today') goToday(); else if (t === 'month') goMonth(new Date().getFullYear() === CONFIG.year ? new Date().getMonth() + 1 : 1); else if (t === 'toc') openToc(); else openMore();
});
addEventListener('keydown', e => { if (e.key === 'Escape') return openId ? closeSheet() : ink.toggle(false);
  if (ink.on && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return document.querySelector(`#inkbar [data-id=${e.shiftKey ? 're' : 'un'}]`).click(); }
  if (!openId && map && !$('app').hidden && !e.target.closest('input,textarea')) { if (e.key === 'ArrowLeft') go(pn - 1); if (e.key === 'ArrowRight') go(pn + 1); } });

/* ---------- 放大缩小 ---------- */
let aspect = 1.415, W0 = 0, left = 0, topp = 0;
const INK = 2100, small = () => W0 < 760;
// focus：让页面上的 (cx, cy) 落在屏幕的 (vx, vy)
function layout(z, focus) {
  const st = $('stage'), sw = st.clientWidth, sh = st.clientHeight, pad = wide() && sh > 480 ? 20 : 0, paper = $('paper');
  W0 = Math.max(200, Math.min(sw - pad * 2 - (flat() ? 144 : 0), (sh - pad * 2) * aspect)); zoom = Math.max(1, Math.min(7, z));
  const W = W0 * zoom, h = W / aspect; left = Math.max(0, (sw - W) / 2); topp = Math.max(0, (sh - h) / 2);
  paper.style.transform = ''; paper.style.width = W + 'px'; paper.style.height = h + 'px'; paper.style.margin = `${topp}px 0 ${zoom > 1.05 ? 80 : 0}px ${left}px`;
  $('ink').style.height = INK / aspect + 'px'; $('ink').style.transform = `scale(${W / INK})`;
  if (focus) { st.scrollLeft = left + focus.cx * W - focus.vx; st.scrollTop = topp + focus.cy * h - focus.vy; }
  buttons();
}
function buttons() {
  $('zoom').lastElementChild.textContent = zoom > 1.05 ? '看整页' : '放大';
  $('pen').setAttribute('aria-pressed', !!placing); $('pen').lastElementChild.textContent = placing ? '取消' : '随处写';
  $('paper').className = [prefs.mark && 'mark', placing && 'placing', $('paper').classList.contains('wait') && 'wait'].filter(Boolean).join(' ');
}
const at = (x, y) => { const r = $('paper').getBoundingClientRect(), q = $('stage').getBoundingClientRect(); return { cx: (x - r.left) / r.width, cy: (y - r.top) / r.height, vx: x - q.left, vy: y - q.top }; };
function zoomTo(z, focus) { layout(z, focus); paint(); }
// 点哪里，就把哪一栏放大到和屏幕一样宽（只是放大，页面还是完整的，往旁边拖就能看到别的栏）
function zoomAt(x, y) {
  const p = at(x, y), st = $('stage');
  const c = chs.flatMap(g => g.panels).filter(q => q.page.n === pn).flatMap(q => q.crops).filter(c => c[2] - c[0] < 0.6 && p.cx > c[0] && p.cx < c[2] && p.cy > c[1] && p.cy < c[3]).sort((a, b) => (a[2] - a[0]) - (b[2] - b[0]))[0];
  const vy = Math.min(p.vy, st.clientHeight * 0.4);
  if (c) zoomTo(st.clientWidth / ((c[2] - c[0]) * W0), { cx: c[0], cy: p.cy, vx: 0, vy }); else zoomTo(small() ? 2.6 : 1.8, { ...p, vx: st.clientWidth / 2, vy: st.clientHeight / 2 });
}
$('zoom').onclick = () => { if (zoom > 1.05) return zoomTo(1); const r = $('stage').getBoundingClientRect(); const t = chapterDay(); t ? zoomTo(r.width / ((t[2] - t[0]) * W0), { cx: t[0], cy: 0, vx: 0, vy: 0 }) : zoomTo(small() ? 2.2 : 1.6, { cx: 0, cy: 0, vx: 0, vy: 0 }); };
const chapterDay = () => { const d = iso(new Date()); return small() && chs.flatMap(g => g.panels).find(q => q.page.n === pn && q.date === d)?.crops[0]; };
{ // 手势：一根手指左右滑翻页，两根手指放大缩小
  let t0 = null, pz = null; const st = $('stage'), mid = t => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2], gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  st.addEventListener('touchstart', e => {
    if (ink.busy()) return;
    if (e.touches.length === 2) { const m = mid(e.touches); pz = { d: gap(e.touches), z: zoom, f: at(...m), m, r: 1 }; t0 = null; const r = $('paper').getBoundingClientRect(); $('paper').style.transformOrigin = `${m[0] - r.left}px ${m[1] - r.top}px`; }
    else t0 = e.touches.length === 1 && zoom < 1.05 && !ink.on ? [e.touches[0].clientX, e.touches[0].clientY, Date.now()] : null;
  }, { passive: true });
  st.addEventListener('touchmove', e => {
    if (!pz || e.touches.length !== 2) return; e.preventDefault();
    const m = mid(e.touches); pz.r = Math.max(0.8 / pz.z, Math.min(7 / pz.z, gap(e.touches) / pz.d)); pz.now = m;
    $('paper').style.transform = `translate(${m[0] - pz.m[0]}px,${m[1] - pz.m[1]}px) scale(${pz.r})`;
  }, { passive: false });
  const end = e => {
    if (pz && e.touches.length < 2) { const p = pz; pz = null; const q = st.getBoundingClientRect(), m = p.now || p.m; $('paper').style.transformOrigin = '0 0'; const z = p.z * p.r; return zoomTo(z < 1.1 ? 1 : z, { cx: p.f.cx, cy: p.f.cy, vx: m[0] - q.left, vy: m[1] - q.top }); }
    if (!t0 || !e.changedTouches.length) return; const t = e.changedTouches[0], x = t.clientX - t0[0], y = t.clientY - t0[1];
    if (e.type === 'touchend' && Math.abs(x) > 50 && Math.abs(x) > Math.abs(y) * 1.6 && Date.now() - t0[2] < 800) go(pn + (x < 0 ? 1 : -1)); t0 = null;
  };
  st.addEventListener('touchend', end, { passive: true }); st.addEventListener('touchcancel', end, { passive: true });
  st.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); layout(zoom * Math.exp(-e.deltaY / 200), at(e.clientX, e.clientY)); clearTimeout(st.w); st.w = setTimeout(paint, 200); }, { passive: false });
}
// 手机上整页时格子太小，第一下先放大，第二下才写
$('paper').addEventListener('click', e => {
  if (ink.on) return e.stopPropagation();
  const f = e.target.closest('.f');
  if (e.detail && zoom < 1.05 && small() && !placing && !f?.classList.contains('goto')) { e.stopPropagation(); return zoomAt(e.clientX, e.clientY); }
  if (placing || (!f && chapter(pn).free)) { e.stopPropagation(); placeAt($('ink'), e); }
}, true);
let rz, lastW = innerWidth; addEventListener('resize', () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rz); rz = setTimeout(() => { if (map && !$('app').hidden) { zoomTo(1); if (ink.on) ink.turned(); } }, 200); });

/* ---------- 手写 ---------- */
// 屏幕上能看的地方变高变矮时，页面大小不变，左上角也不动
function relayout() {
  const st = $('stage'), W = W0 * zoom, h = W / aspect, f = { cx: (st.scrollLeft - left) / W, cy: (st.scrollTop - topp) / h, vx: 0, vy: 0 }, z = zoom; layout(z);
  if (z < 1.05) return zoomTo(1); zoomTo(W / W0, f);
}
// 这一页上写过的全部内容：[键, 内容]。分成手写和其他（打字、打勾、健康记录、随处写）
function written() {
  const p = page(), sc = pageScope(p) + '|', tag = pageTag(p), ids = new Set();
  for (const f of pageFields(p)) if (f.kind === 'health') for (const x of ['mood', 'sleep', 'memo', ...Array(7).keys()]) ids.add(`${sc}${f.id}.${typeof x === 'number' ? 't' + x : x}`); else if (f.kind === 'trackers') for (let i = 0; i < 7; i++) ids.add(`${sc}tr${i}`); else ids.add(sc + f.id);
  const pens = [], rest = [];
  for (const [k, e] of S.entries) { if (!S.filled(e)) continue; if (k.startsWith(`${sc}ink.${tag}.`)) pens.push([k, e.v]); else if (ids.has(k) || (k.startsWith(sc + 'free.') && (e.v.p ?? tag) === tag)) rest.push([k, e.v]); }
  return { pens, rest };
}
// 橡皮点到打的字、打的勾、健康记录
function clearAt(x, y) {
  const on = [...$('ink').querySelectorAll('.f')].filter(b => b.key).map(b => [b, b.getBoundingClientRect()]).filter(([, r]) => x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3).sort((a, b) => a[1].width * a[1].height - b[1].width * b[1].height);
  for (const [b] of on) {
    const list = [...S.entries].filter(([k, e]) => S.filled(e) && (k === b.key || (b.f?.kind === 'health' && k.startsWith(b.key + '.')))).map(([k, e]) => [k, e.v]);
    if (list.length) { for (const [k] of list) put(k, ''); refresh(); return list; }
  }
  return [];
}
// 圈选：圈里有哪些打的字、打的勾、健康记录。test(x, y) 用的是“页宽 = 2100”的坐标
function itemsIn(test) {
  const r = $('paper').getBoundingClientRect(), k = INK / r.width, out = [], keys = new Set(), add = key => { const v = S.val(key); if (S.filled(S.entries.get(key)) && !keys.has(key)) { keys.add(key); out.push([key, v]); } };
  for (const b of $('ink').querySelectorAll('.f')) {
    if (!b.key) continue; const f = b.f;
    if (f?.kind === 'health') {
      const y = (f.y0 + f.y1) / 2 * INK / aspect, at = (x, key) => { if (x !== undefined && test(x * INK, y)) add(key); }, m = S.val(b.key + '.mood'), s = S.val(b.key + '.sleep');
      if (isNum(m)) at(H.mood[m], b.key + '.mood'); if (isNum(s)) at(H.sleep[s], b.key + '.sleep'); for (let i = 0; i < 7; i++) at(H.tr(i), `${b.key}.t${i}`); at(0.87, b.key + '.memo'); continue;
    }
    if (!b.classList.contains('has')) continue;
    const q = (b.firstElementChild?.tagName === 'SPAN' ? b.firstElementChild : b).getBoundingClientRect(); // 看字在哪里，不看格子有多大
    if (test((q.left + q.width / 2 - r.left) * k, (q.top + q.height / 2 - r.top) * k)) add(b.key);
  }
  return out;
}
function askClear() {
  const { pens, rest } = written(), n = pens.length + rest.length;
  if (!n) return toast('这一页还没有写东西');
  const b = (t, list) => el('button', { className: 'btn clr', style: 'margin-top:10px', textContent: t, onclick: () => { closeSheet(); ink.clear(list); } });
  $('sheet').replaceChildren(head('清空这一页', '取消'), el('p', { textContent: '只清掉你写的内容，手帐页面不会变。清错了可以撤销。' }),
    ...(pens.length && rest.length ? [b(`只清手写（${pens.length} 笔）`, pens), b(`只清打字和打勾（${rest.length} 处）`, rest)] : []), b(`全部清空（${[rest.length && rest.length + ' 处', pens.length && pens.length + ' 笔手写'].filter(Boolean).join('、')}）`, [...rest, ...pens]));
  openSheet('sheet');
}
const ink = initInk({ redraw: () => refresh(), clearAt, itemsIn, askClear, $, S, put, toast, prefs, savePrefs, scope: () => pageScope(page()), tag: () => pageTag(page()), fields: () => pageFields(page()), aspect: () => aspect, small, zoomAt, isZoomed: () => zoom > 1.05,
  renderCrop: (crop, px) => renderCrop(pn, crop, px), relayout, today: () => chapterDay(), enter: () => { if (small() && zoom < 1.05) $('zoom').onclick(); },
  onToggle: (on, erase) => { $('tip').hidden = true; if (on && erase) toast(small() ? '点一下要清掉的字；两根手指可以拖动' : '点一下要清掉的字，手写擦过去就没了'); else if (on && !prefs.drawn) { prefs.drawn = 1; savePrefs(); toast(small() ? '点上面选一格，在下面放大了写' : '直接在页面上写，两根手指可以放大'); } } });

/* ---------- 画一页 ---------- */
let turn = 0;
async function turnPage() {
  const me = ++turn, g = chapter(pn);
  $('tName').textContent = g.title; $('tNo').textContent = `${pn} / ${N()}`; $('slide').value = pn; $('slide').setAttribute('aria-valuetext', `第 ${pn} 页，${g.title}`);
  $('prev').disabled = pn === 1; $('next').disabled = pn === N(); $('pen').hidden = !!g.free;
  const t = findToday(chs, new Date()), tp = t.g?.panels[t.i].page.n;
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-current', (b.dataset.tab === 'today' && tp === pn) || (b.dataset.tab === 'month' && g.kind === 'month')));
  $('paper').querySelector('canvas')?.remove(); $('ink').replaceChildren(); $('paper').classList.add('wait');
  try { const v = (await getDoc().getPage(pn)).getViewport({ scale: 1 }); aspect = v.width / v.height; } catch { return; }
  if (me !== turn) return;
  layout(1); $('stage').scrollTop = $('stage').scrollLeft = 0; refresh(); ink.turned(); paint();
}
let paintNo = 0;
async function paint() {
  const me = ++paintNo, n = pn, dpr = Math.min(window.devicePixelRatio || 1, 2.5), all = [0, 0, 1, 1];
  try {
    const c = await renderCrop(n, all, dpr * W0 * zoom); if (me !== paintNo || n !== pn) return;
    const old = $('paper').querySelector('canvas'); if (old !== c) { old?.remove(); $('paper').prepend(c); } $('paper').classList.remove('wait');
  } catch (e) { console.error(e); if (me === paintNo) toast('这一页没画出来，翻一页再回来试试'); return; }
  if (zoom < 1.05) setTimeout(async () => { for (const k of [n + 1, n - 1]) if (me === paintNo && k > 0 && k <= N()) await renderCrop(k, all, dpr * W0).catch(() => {}); }, 150);
}
const place = (e, f) => { e.style.cssText += `left:${f.x0 * 100}%;top:${f.y0 * 100}%;width:${(f.x1 - f.x0) * 100}%;height:${(f.y1 - f.y0) * 100}%;`; };
const TICK = '<path d="M5 13l5 5L20 6"/>', DOT = '<circle cx="12" cy="12" r="5" fill="currentColor"/>';
function fill(s, page) {
  s.replaceChildren();
  const sc = pageScope(page) + '|', hs = []; let marks = '';
  for (const f of pageFields(page)) {
    const b = el('button', { className: 'f ' + f.kind, type: 'button' }), key = sc + f.id; b.f = f; b.key = key; b.setAttribute('aria-label', f.label);
    if (f.kind === 'text') { if (!f.one && !f.center) b.classList.add('big'); if (f.center) b.classList.add('mid'); if (f.right) b.classList.add('end'); setText(b, S.val(key)); b.onclick = () => openEditor(page, f); }
    if (f.kind === 'check') { const show = () => { const on = !!S.val(key); b.replaceChildren(...(on ? [svg(f.mark === 'dot' ? DOT : TICK)] : [])); b.setAttribute('aria-pressed', on); b.classList.toggle('has', on); }; b.setAttribute('aria-label', f.label + (f.mark === 'dot' ? ' 标重点' : ' 打勾')); show(); b.onclick = () => { put(key, !S.val(key)); show(); }; }
    if (f.kind === 'goto') b.onclick = () => goMonth(f.month);
    if (f.kind === 'trackers') {
      b.onclick = () => openTrackers(page);
      for (let i = 0; i < 7; i++) { const t = S.val(`${sc}tr${i}`); if (t) { const v = el('i', { className: 'vt', textContent: t }); place(v, { x0: H.tr(i) - 0.0085, x1: H.tr(i) + 0.0085, y0: f.y0, y1: f.y1 }); v.style.fontSize = INK * 0.0105 + 'px'; v.style.fontStyle = 'normal'; s.append(v); } }
    }
    if (f.kind === 'health') {
      const v = k => S.val(`${key}.${k}`), cy = (f.y0 + f.y1) / 2, dot = x => { marks += `<circle cx="${x * 1000}" cy="${cy * 1000 / aspect}" r="4"/>`; };
      if (isNum(v('mood'))) dot(H.mood[v('mood')]);
      if (isNum(v('sleep'))) { dot(H.sleep[v('sleep')]); hs.push([H.sleep[v('sleep')], cy, f.n]); }
      for (let i = 0; i < 7; i++) if (v('t' + i)) dot(H.tr(i));
      if (v('memo')) { const m = el('div', { className: 'f has' }); m.style.pointerEvents = 'none'; m.f = { one: true }; place(m, { x0: 0.832, x1: 0.949, y0: f.y0, y1: f.y1 }); setText(m, v('memo')); s.append(m); }
      b.onclick = () => openHealth(page, f);
    }
    place(b, f); s.append(b);
  }
  if (marks) {
    let ln = ''; hs.forEach((a, i) => { const q = hs[i - 1]; if (q && a[2] - q[2] === 1) ln += `<polyline points="${q[0] * 1000},${q[1] * 1000 / aspect} ${a[0] * 1000},${a[1] * 1000 / aspect}"/>`; });
    s.append(svg(ln + marks, `0 0 1000 ${1000 / aspect}`, 'marks'));
  }
  for (const [k, e] of S.entries) if (k.startsWith(sc + 'free.') && S.filled(e) && (e.v.p ?? pageTag(page)) === pageTag(page)) {
    const o = e.v, b = el('button', { className: 'f free has', type: 'button' }, el('span', { textContent: o.t })); b.key = k;
    b.style.cssText = `left:${o.x * 100}%;top:${o.y * 100}%;width:${o.w * 100}%;font-size:${INK * 0.012}px`;
    b.setAttribute('aria-label', '自由文字：' + o.t); b.onclick = ev => { if (placing) return; ev.stopPropagation(); openFree(page, k); }; s.append(b);
  }
}
const isNum = v => typeof v === 'number';
function setText(b, v) { b.classList.remove('cut'); b.classList.toggle('has', !!v); b.replaceChildren(...(v ? [el('span', { textContent: v })] : [])); }
function fit(b) {
  const s = b.firstElementChild; if (!s || b.classList.contains('free') || s.tagName !== 'SPAN') return;
  const h = b.clientHeight; let z = Math.min(h * 0.62, INK * (b.f.one || b.f.center ? 0.0112 : 0.012));
  b.style.fontSize = z + 'px'; while (z > 11 && (s.scrollHeight > h + 1 || s.scrollWidth > b.clientWidth + 1)) b.style.fontSize = (z -= 1) + 'px';
  b.classList.toggle('cut', s.scrollHeight > h + 4); // 写得太长，格子里放不下
}
function refresh() { fill($('ink'), page()); $('ink').querySelectorAll('.f.has').forEach(fit); }

/* ---------- 面板 ---------- */
let openId = null, pushed = false, flush = null;
function openSheet(id) {
  if (openId && openId !== id) { flush?.(); flush = null; $(openId).hidden = true; }
  openId = id; $(id).hidden = false; $('veil').hidden = false; $(id).scrollTop = 0;
  if (!pushed) try { history.pushState({ sheet: 1 }, ''); pushed = true; } catch { /* 有的环境不让改历史 */ }
  lift();
}
function closeSheet(fromBack) {
  if (!openId) return; flush?.(); flush = null; $(openId).hidden = true; $('veil').hidden = true; openId = null; document.activeElement?.blur?.();
  $('paper').querySelectorAll('.on').forEach(e => e.classList.remove('on')); $('stage').style.paddingBottom = ''; showing = null;
  if (pushed) { pushed = false; if (fromBack !== true) history.back(); }
}
addEventListener('popstate', () => { if (openId) closeSheet(true); });
$('veil').onclick = () => closeSheet();
function lift() {
  const v = window.visualViewport; if (!openId || !v || v.scale > 1.05) return;
  const k = Math.max(0, innerHeight - v.height - v.offsetTop); $(openId).style.bottom = k > 60 ? k + 'px' : '';
  if (showing) showField(showing); // 键盘弹出来以后，正在写的那一格也要看得见
}
addEventListener('resize', () => { if (openId) lift(); });
window.visualViewport?.addEventListener('resize', lift); window.visualViewport?.addEventListener('scroll', lift);
addEventListener('visibilitychange', () => { if (document.hidden) flush?.(); else if (map) remind(); }); addEventListener('pagehide', () => flush?.());
const head = (t, x = '完成') => el('header', {}, el('h2', { id: 'shTitle', textContent: t }), x === '完成' ? el('span', { id: 'saved' }) : '', el('button', { className: 'x', textContent: x, onclick: () => closeSheet() }));
let showing = null;
function showField(key) {
  showing = key;
  $('paper').querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  const b = [...$('paper').querySelectorAll('.f')].find(e => e.key === key); if (!b) return; b.classList.add('on');
  const st = $('stage'); st.style.paddingBottom = '70vh'; const r = b.getBoundingClientRect(), q = st.getBoundingClientRect();
  st.scrollTop += r.top - q.top - Math.min(90, q.height * 0.15);
  if (r.left < q.left || r.right > q.right) st.scrollLeft += r.left - q.left - Math.max(8, (q.width - r.width) / 2);
  return b;
}
function openEditor(page, f) {
  $('tip').hidden = true; if (!prefs.tipped) { prefs.tipped = 1; savePrefs(); }
  flush?.(); flush = null; const sc = pageScope(page) + '|', key = sc + f.id, old = S.val(key) || '';
  const list = pageFields(page).filter(q => q.kind === 'text' && !q.dup), i = list.findIndex(q => q.id === f.id);
  showField(key);
  const ta = el('textarea', { id: 'ta', value: old, rows: f.one ? 2 : 5, placeholder: '写在这里', enterKeyHint: f.one ? 'next' : 'enter' }); ta.setAttribute('aria-labelledby', 'shTitle');
  let last = old; const save = () => { const v = ta.value.trimEnd(); if (v !== last) { last = v; put(key, v); } };
  const same = () => [...$('paper').querySelectorAll('.f')].filter(e => e.key === key);
  ta.oninput = () => { for (const e of same()) { setText(e, ta.value); fit(e); } save(); }; // 每打一个字就存一次
  const nav = d => { const q = list[i + d]; if (q) openEditor(page, q); else closeSheet(); };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && f.one && !e.shiftKey) { e.preventDefault(); nav(1); } };
  const btn = (txt, fn, off, cls = '') => el('button', { className: 'btn ' + cls, textContent: txt, onclick: fn, disabled: off, style: off ? 'opacity:.4' : '' });
  $('sheet').replaceChildren(head(f.label), f.hint ? el('p', { textContent: f.hint }) : '', ta, el('div', { className: 'row' },
    btn('清空这格', () => { const v = ta.value; if (!v) return; ta.value = ''; ta.oninput(); save(); toast('已清空', '撤销', () => { put(key, v); if (openId === 'sheet' && ta.isConnected) { ta.value = last = v; ta.oninput(); } else refresh(); }); }, false, 's clr'),
    btn('上一格', () => nav(-1), i <= 0), btn('下一格', () => nav(1), i < 0 || i >= list.length - 1, 'main')));
  flush = save; openSheet('sheet'); ta.focus({ preventScroll: true }); ta.setSelectionRange(old.length, old.length);
}
/* 自由文字 */
function placeAt(s, e) {
  const r = s.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height - 0.012;
  const w = Math.max(0.07, Math.min(0.32, (x < 0.5 ? 0.49 : 0.985) - x)), mv = placing?.move; placing = null; $('toast').classList.remove('show'); buttons();
  if (mv) { put(mv, { ...S.val(mv), x, y, w }); return refresh(); }
  if (small() && zoom < 1.05) zoomAt(e.clientX, e.clientY);
  openFree(page(), `${pageScope(page())}|free.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, { x, y, w, t: '', p: pageTag(page()) });
}
function openFree(page, key, fresh) {
  flush?.(); flush = null; const o = fresh || S.val(key); let last = o.t;
  const ta = el('textarea', { value: o.t, rows: 3, placeholder: '写在这里' }); ta.setAttribute('aria-labelledby', 'shTitle');
  const save = () => { const v = ta.value.trimEnd(); if (v !== last) { last = v; put(key, v ? { ...o, t: v } : ''); refresh(); } };
  ta.oninput = save;
  $('sheet').replaceChildren(head('自由写'), ta, el('div', { className: 'row' },
    el('button', { className: 'btn', textContent: '删除', onclick: () => { const v = S.val(key); ta.value = ''; save(); closeSheet(); if (v) toast('已删除', '撤销', () => { put(key, v); refresh(); }); } }),
    el('button', { className: 'btn', textContent: '换个位置', onclick: () => { save(); if (!S.val(key)) return; closeSheet(); placing = { move: key }; buttons(); toast('点一下新的位置'); } })));
  flush = save; openSheet('sheet'); ta.focus({ preventScroll: true });
}
/* 健康记录 */
const FACES = ['<circle cx="12" cy="12" r="9"/><path d="M8.5 16.2c2-2 5-2 7 0M9 10h.01M15 10h.01"/>', '<circle cx="12" cy="12" r="9"/><path d="M8.5 15h7M9 10h.01M15 10h.01"/>', '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.3c2 2.4 5 2.4 7 0M9 10h.01M15 10h.01"/>'];
function openHealth(page, f) {
  flush?.(); flush = null; const sc = pageScope(page) + '|', key = sc + f.id;
  const pick = (k, opts, label) => { const r = el('div', { className: 'pickrow' }); r.setAttribute('role', 'group'); r.setAttribute('aria-label', label); opts.forEach(([kids, name], i) => { const b = el('button', {}, ...kids); b.setAttribute('aria-label', `${label}：${name}`); const on = () => S.val(`${key}.${k}`) === i; b.setAttribute('aria-pressed', on()); b.onclick = () => { put(`${key}.${k}`, on() ? '' : i); [...r.children].forEach((c, j) => c.setAttribute('aria-pressed', S.val(`${key}.${k}`) === j)); refresh(); }; r.append(b); }); return r; };
  const face = i => { const s = svg(FACES[i], undefined, 'face'); return s; };
  const tr = el('div', { className: 'pickrow wrap' }); for (let i = 0; i < 7; i++) { const k = `${key}.t${i}`, name = S.val(`${sc}tr${i}`); if (!name && !S.val(k)) continue; const b = el('button', { textContent: name || `打卡 ${i + 1}` }); b.setAttribute('aria-pressed', !!S.val(k)); b.onclick = () => { put(k, !S.val(k)); b.setAttribute('aria-pressed', !!S.val(k)); refresh(); }; tr.append(b); }
  const memo = el('input', { type: 'text', value: S.val(key + '.memo') || '', placeholder: '备注，比如：头疼、跑步 3 公里' }); memo.setAttribute('aria-label', '备注');
  let last = memo.value; const save = () => { if (memo.value !== last) { last = memo.value; put(key + '.memo', memo.value.trim()); refresh(); } }; memo.oninput = save;
  const all = pageFields(page).filter(q => q.kind === 'health'), nav = d => { const q = all[f.n - 1 + d]; if (q) openHealth(page, q); };
  $('sheet').replaceChildren(head(f.label), el('h3', { textContent: '感觉' }), pick('mood', [[[face(0)], '不好'], [[face(1)], '一般'], [[face(2)], '很好']], '感觉'),
    el('h3', { textContent: '睡眠时间（0 是刚好）' }), pick('sleep', ['-2', '-1', '0', '+1', '+2'].map(t => [[t], t]), '睡眠'),
    el('h3', { textContent: '打卡' }), tr.children.length ? tr : '', el('button', { className: 'link', style: 'min-height:36px', textContent: tr.children.length ? '修改打卡项' : '先定几个打卡项，比如喝水、运动', onclick: () => openTrackers(page, f) }), el('h3', { textContent: '备注' }), memo,
    el('div', { className: 'row' }, el('button', { className: 'btn clr', textContent: '清空这天', onclick: () => { const l = [...S.entries].filter(([k, e]) => k.startsWith(key + '.') && S.filled(e)).map(([k, e]) => [k, e.v]); if (!l.length) return; last = memo.value = ''; l.forEach(([k]) => put(k, '')); openHealth(page, f); refresh(); toast('已清空', '撤销', () => { l.forEach(([k, v]) => put(k, v)); refresh(); if (openId === 'sheet') openHealth(page, f); }); } }), el('button', { className: 'btn', textContent: '前一天', disabled: f.n === 1, onclick: () => nav(-1) }), el('button', { className: 'btn', textContent: '后一天', disabled: f.n === f.max, onclick: () => nav(1) })));
  flush = save; openSheet('sheet'); showField(key);
}
function openTrackers(page, back) {
  flush?.(); flush = null; const sc = pageScope(page) + '|', ins = [...Array(7).keys()].map(i => { const x = el('input', { type: 'text', value: S.val(`${sc}tr${i}`) || '', maxLength: 6, placeholder: ['喝水', '运动', '早睡', '阅读', '吃药', '不熬夜', '写日记'][i], style: 'margin-bottom:8px' }); x.setAttribute('aria-label', `打卡项 ${i + 1}`); return x; });
  const save = () => { ins.forEach((x, i) => { const v = x.value.trim(); if (v !== (S.val(`${sc}tr${i}`) || '')) put(`${sc}tr${i}`, v); }); refresh(); };
  $('sheet').replaceChildren(head('这个月的打卡项'), el('p', { textContent: '最多 7 个，每个 2 到 4 个字最好看。' }), ...ins, back ? el('button', { className: 'btn main', textContent: `回到 ${back.label.split(' ')[0]}`, onclick: () => { save(); openHealth(page, back); } }) : '');
  ins.forEach(x => { x.oninput = save; });
  flush = save; openSheet('sheet');
}

/* ---------- 目录、更多 ---------- */
function openToc() {
  const now = chapter(pn), btn = (g, t) => el('button', { textContent: t || g.title, className: g === now ? 'now' : '', onclick: () => { closeSheet(); go(g.panels[0].page.n); } });
  const kids = [head('目录', '关闭')], fr = chs.filter(g => g.kind === 'front' && !(g.free && g.panels[0].page.n < 3));
  if (fr.length) kids.push(el('h3', { textContent: '认识自己' }), el('div', { className: 'tocrow' }, ...fr.map(g => btn(g))));
  const ms = chs.filter(g => g.kind === 'month'); if (ms.length) kids.push(el('h3', { textContent: '每个月、每一周' }));
  for (const m of ms) kids.push(el('div', { className: 'mon' }, btn(m), el('div', { className: 'tocrow' }, ...chs.filter(g => g.kind === 'week' && g.months.includes(m.month)).map(g => btn(g, g.title.replace(/ /g, ''))), ...chs.filter(g => g.kind === 'other' && g.month === m.month).map(g => btn(g)))));
  const en = chs.filter(g => g.kind === 'end'); if (en.length) kids.push(el('h3', { textContent: '探索卡和年末' }), el('div', { className: 'tocrow' }, ...en.map(g => btn(g))));
  const ot = chs.filter(g => g.kind === 'other' && !ms.some(m => m.month === g.month)); if (ot.length) kids.push(el('h3', { textContent: '其他' }), el('div', { className: 'tocrow' }, ...ot.map(g => btn(g))));
  $('toc').replaceChildren(...kids); openSheet('toc'); $('toc').querySelector('.now')?.scrollIntoView({ block: 'center' });
}
/* 备份：存到买家自己的网盘。写了新内容、隔几天还没存，打开时提醒 */
const DAY = 864e5, days = t => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY);
const ago = t => { const d = days(t); return d < 1 ? '今天' : d === 1 ? '昨天' : `${d} 天前`; };
const lastU = () => prefs.backupU ?? prefs.backupAt ?? 0;
function remind() {
  const r = S.unsaved(lastU()), late = r.n > 0 && days(r.from) >= (prefs.backupAt ? 3 : 1);
  document.querySelector('[data-tab=more]').classList.toggle('dot', late);
  const show = late && !(prefs.later > Date.now()) && !openId;
  $('remind').hidden = !show; if (!show) return;
  $('tip').hidden = true;
  $('remText').textContent = prefs.backupAt ? `上次备份：${ago(prefs.backupAt)}。之后又写了新内容。` : '写的内容还没有备份过。手机丢了、坏了就找不回来。';
}
$('remLater').onclick = () => { prefs.later = new Date().setHours(24, 0, 0, 0); savePrefs(); remind(); };
$('remGo').onclick = () => backup();
async function backup() {
  flush?.(); const now = new Date(), top = S.unsaved().top, two = n => String(n).padStart(2, '0');
  // 用 .txt：安卓的分享菜单不收 .json
  const how = await saveFile(new Blob([S.makeBackup(CONFIG.year)], { type: 'text/plain' }), `${CONFIG.name}-备份-${iso(now)}-${two(now.getHours())}${two(now.getMinutes())}.txt`);
  if (!how) return;
  prefs.backupAt = +now; prefs.backupU = top; delete prefs.later; savePrefs(); remind(); if (openId === 'more') openMore();
  toast(how === 'shared' ? '备份交给你选的 App 了，去看一眼有没有存好' : '备份存到“下载”里了，再放一份到网盘或微信更稳');
}
function openMove() {
  const li = (t, d, ...k) => el('li', {}, t, el('small', { textContent: d }), ...k), url = location.origin + location.pathname;
  const copy = el('button', { className: 'btn', textContent: '复制网址', onclick: async () => { try { await navigator.clipboard.writeText(url); copy.textContent = '已复制'; } catch { copy.textContent = url; } } });
  $('sheet').replaceChildren(head('换手机、换平板', '关闭'), el('p', { textContent: '先在这台旧设备上存一份备份，再到新设备上打开。' }), el('ol', { className: 'move' },
    li('在这台设备上存一份备份', '选微信的“文件传输助手”，或者 iCloud、百度网盘。', el('button', { className: 'btn main', textContent: '存一份备份', onclick: backup })),
    li('新设备上打开这个网址', 'iPhone、iPad 先“添加到主屏幕”，再从桌面图标打开。', copy),
    li('把两个文件存到新设备', '买到的手帐 PDF，和刚才那份备份。'),
    li('先点“找回写过的内容”选备份，再选手帐', '写过的字、打的勾和手写，都会回到原来的格子里。')));
  openSheet('sheet');
}
function openMore() {
  const item = (t, d, fn, cls = '') => el('button', { onclick: fn, className: cls }, t, el('small', { textContent: d }));
  const pick = (t, d, accept, fn) => el('label', {}, t, el('small', { textContent: d }), el('input', { type: 'file', accept, onchange: fn }));
  const all = [...S.entries].filter(([, e]) => S.filled(e)), pens = all.filter(([k]) => k.includes('|ink.')).length, n = all.length - pens, fresh = S.unsaved(lastU()).n;
  $('more').replaceChildren(head('更多', '关闭'), el('div', { className: 'list' },
    item('备份我写的内容', `点一下，存到微信、iCloud 或网盘。${prefs.backupAt ? `上次备份：${ago(prefs.backupAt)}${fresh ? '，之后又写了新内容' : '，没有新内容'}。` : `现在有 ${n} 处内容${pens ? `、${pens} 笔手写` : ''}，还没备份过。`}`, backup),
    item('换手机、换平板', '跟着四步做，写过的都带过去。', openMove),
    pick('从备份恢复', '选名字里有“备份”的文件。这台设备上更新的内容会保留。', /Android/.test(ua) ? '' : BK, restore),
    item('导出写好的 PDF', '把写的内容印在手帐上，存成一份新 PDF，可以打印。', doExport),
    ...(chapter(pn).guide ? [item('这一页怎么写', chapter(pn).guide, () => closeSheet())] : []),
    item(prefs.mark ? '不标出能写的格子' : '标出能写的格子', prefs.mark ? '现在能写的地方有一层淡蓝色。' : '平时保持原样，需要时用淡蓝色显示哪里能写。', () => { prefs.mark = !prefs.mark; savePrefs(); closeSheet(); buttons(); }),
    pick('换一份手帐文件', '比如卖家更新了版本。写过的内容会保留。', 'application/pdf,.pdf', e => { const f = e.target.files[0]; e.target.value = ''; if (f) { closeSheet(); welcome(); importPdf(f); } }),
    item('全部删除', '删掉这台设备上的手帐和写过的内容。', wipe, 'danger')),
    el('p', { style: 'margin-top:16px', textContent: '手帐和内容只存在这台设备的浏览器里，不会上传，也不会自动同步到别的设备。' }),
    isIOS && !standalone ? el('p', { textContent: '你现在是在 Safari 这类浏览器里打开的。Safari 可能会清掉连续 7 天没打开的网站内容，所以最好“添加到主屏幕”，从桌面图标用。桌面图标里要重新导入手帐，写过的内容用备份带过去。' }) : '');
  openSheet('more');
}
function wipe() {
  $('sheet').replaceChildren(head('确定全部删除？', '取消'), el('p', { textContent: '手帐和写过的内容都会从这台设备上删掉，不能撤销。没备份的内容找不回来。' }), el('div', { className: 'row' },
    el('button', { className: 'btn', textContent: '先备份', onclick: backup }), el('button', { className: 'btn', style: 'background:#a3271f;color:#fff', textContent: '全部删除', onclick: async () => { flush = null; await S.wipeAll(); location.reload(); } })));
  openSheet('sheet');
}
async function doExport() {
  const p = el('p', { textContent: '正在把内容印到手帐上，请不要关掉页面…' }); $('sheet').replaceChildren(head('导出 PDF', '关闭'), p); openSheet('sheet');
  try {
    pdfBuf ||= await S.getKV('pdf'); const blob = await exportPdf(pdfBuf, map, n => { p.textContent = `已经印好 ${n} 页…`; });
    p.textContent = `做好了，${(blob.size / 1048576).toFixed(1)} MB。这份文件里有完整的手帐，请只留给自己用。`;
    p.after(el('button', { className: 'btn main', textContent: '保存 PDF', onclick: () => saveFile(blob, `${CONFIG.name}-${iso(new Date())}.pdf`) }));
  } catch (e) { console.error(e); p.textContent = '没有导出成功。可以先用“备份我写的内容”存一份，再换电脑浏览器试试。'; }
}

/* ---------- 开始 ---------- */
if (/MicroMessenger|QQ\/|Weibo|XiaoHongShu|xhsdiscover|aweme|BytedanceWebview|AlipayClient|DingTalk/i.test(ua)) {
  $('inapp').hidden = false; $('stay').onclick = () => { $('inapp').hidden = true; };
  $('copyUrl').onclick = async () => { try { await navigator.clipboard.writeText(location.href); $('copyUrl').textContent = '已复制，去浏览器里粘贴'; } catch { $('copyUrl').textContent = location.href; } };
}
document.title = CONFIG.name;
(async () => {
  try {
    await S.loadEntries(); Object.assign(prefs, await S.getKV('prefs')); prefs.since ||= Date.now(); savePrefs();
    const buf = await S.getKV('pdf'); if (!buf) return welcome();
    await openPdf(buf); let m = await S.getKV('map');
    if (!m || m.v !== MAP_VERSION) { m = await recognise(getDoc().numPages); await S.setKV('map', m).catch(() => {}); }
    pdfBuf = null; const last = await S.getKV('at'); start(m, typeof last === 'number' ? last : 1);
  } catch (e) { console.error(e); welcome(); if (e?.name) fail('这个浏览器现在不能保存内容。如果开了无痕模式，请关掉再试。'); }
})();
if ('serviceWorker' in navigator && isSecureContext && !window.claude) navigator.serviceWorker.register('./sw.js').catch(() => {});
