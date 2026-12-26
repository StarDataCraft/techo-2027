import { CONFIG } from './config.js';
import { H } from './templates.js';
import * as S from './store.js';
import { openPdf, renderCrop, getDoc } from './pdf.js';
import { recognise, chapters, findToday, pageFields, pageScope, MAP_VERSION, iso } from './planner.js';
import { exportPdf } from './export.js';

const $ = id => document.getElementById(id), ua = navigator.userAgent;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const svg = (inner, box = '0 0 24 24', cls = '') => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="${box}" class="${cls}" aria-hidden="true">${inner}</svg>`; return t.content.firstChild; };
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const wide = () => innerWidth >= 900;
if (isIOS) document.querySelector('meta[name=viewport]').content += ',maximum-scale=1'; // 只是不让 iOS 点输入框时自动放大，双指缩放照常

let map, chs = [], gi = 0, pi = 0, full = false, placing = null, prefs = { hint: true, tips: {} }, pdfBuf = null;

/* ---------- 小工具 ---------- */
let toastT;
function toast(msg, act, fn) {
  const t = $('toast'); t.replaceChildren(el('span', { textContent: msg }));
  if (act) t.append(el('button', { textContent: act, onclick: () => { t.classList.remove('show'); fn(); } }));
  t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? 6000 : 3200);
}
let edits = 0;
async function put(k, v) {
  try { await S.put(k, v); edits++; S.setKV('edits', edits).catch(() => {}); }
  catch { toast('这次没有保存成功，可能是手机空间不够了'); }
}
const savePrefs = () => S.setKV('prefs', prefs).catch(() => {});
async function saveFile(blob, name) {
  if (window.claude) return toast('预览版不能存文件，正式网址里可以'), false;
  const f = new File([blob], name, { type: blob.type });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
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
  try { const n = await S.restoreBackup(await f.text()); toast(map ? `已恢复 ${n} 处内容` : `已恢复 ${n} 处内容，再导入手帐就能看到`); if (map) { closeSheet(); draw(); } }
  catch { toast('这不是手帐的备份文件'); }
}
$('restore0').onchange = restore;

/* ---------- 翻页 ---------- */
function start(m) {
  map = m; chs = chapters(m); $('welcome').hidden = true; $('app').hidden = false;
  goToday(true);
}
const cur = () => chs[gi].panels[pi] || chs[gi].panels[0];
const gById = id => chs.findIndex(g => g.id === id);
function go(g, p = 0) { if (g < 0) return; gi = g; pi = Math.max(0, p); placing = null; draw(true); S.setKV('at', [chs[gi].id, pi]).catch(() => {}); }
let banner = '';
function goToday(first) {
  const t = findToday(chs, new Date()); banner = '';
  if (t.g) return go(chs.indexOf(t.g), t.i), t.where === 'weekend' && !first ? toast('周末没有单独的一栏，来写这周的回顾吧') : 0;
  if (t.where === 'before') {
    const n = Math.round((new Date(CONFIG.year, 0, 1) - new Date(new Date().toDateString())) / 864e5);
    banner = `${CONFIG.year} 年 1 月 1 日开始，还有 ${n} 天。先从开头这几页写起吧。`;
    return go(Math.max(0, gById('f4')), 0);
  }
  go(t.where === 'after' ? chs.length - 1 : 0, 0);
}
function goMonth(m) { const i = gById('m' + m); i >= 0 ? go(i) : toast('这份手帐里没找到这个月'); }
function step(d) {
  const list = chs[gi].panels; let n = pi + d;
  // 宽屏一次看一整页，所以跳到下一张“页”
  if (wide() || full) while (list[n] && list[n].page === cur().page) n += d;
  if (list[n]) return go(gi, n);
  const g = gi + d; if (!chs[g]) return toast(d > 0 ? '已经是最后一页了' : '已经是第一页了');
  go(g, d > 0 ? 0 : chs[g].panels.length - 1);
}
$('prev').onclick = () => gi > 0 ? go(gi - 1) : toast('已经是第一页了');
$('next').onclick = () => gi < chs.length - 1 ? go(gi + 1) : toast('已经是最后一页了');
$('title').onclick = () => openToc();
$('zoom').onclick = () => { full = !full; draw(true); };
$('pen').onclick = () => { placing = placing ? null : { new: true }; draw(); if (placing) toast('点一下想写字的地方'); };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  const t = b.dataset.tab;
  if (t === 'today') goToday(); else if (t === 'month') goMonth(new Date().getFullYear() === CONFIG.year ? new Date().getMonth() + 1 : 1); else if (t === 'toc') openToc(); else openMore();
});
addEventListener('keydown', e => { if (e.key === 'Escape') return closeSheet(); if (!openId && !$('app').hidden && !e.target.closest('input,textarea')) { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); } });
{ // 左右滑动翻页
  let t0 = null; const st = $('stage');
  st.addEventListener('touchstart', e => { t0 = e.touches.length === 1 && (window.visualViewport?.scale || 1) < 1.05 ? [e.touches[0].clientX, e.touches[0].clientY, Date.now()] : null; }, { passive: true });
  st.addEventListener('touchend', e => { if (!t0) return; const t = e.changedTouches[0], x = t.clientX - t0[0], y = t.clientY - t0[1]; if (Math.abs(x) > 60 && Math.abs(x) > Math.abs(y) * 2 && Date.now() - t0[2] < 600) step(x < 0 ? 1 : -1); t0 = null; }, { passive: true });
}
let rz, lastW = innerWidth; addEventListener('resize', () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rz); rz = setTimeout(() => map && !$('app').hidden && draw(), 200); });

/* ---------- 画一页 ---------- */
let turn = 0;
function crops(p) { return wide() || full ? [[0, 0, 1, 1]] : p.crops; }
let aspect = 1.419;
async function draw(top) {
  const me = ++turn, g = chs[gi], p = cur(), today = iso(new Date());
  $('title').textContent = g.title;
  $('zoom').hidden = wide() || p.crops[0].join() === '0,0,1,1'; $('zoom').setAttribute('aria-pressed', full);
  $('zoom').lastElementChild.textContent = full ? '放大' : '整页';
  $('pen').hidden = !!g.free; $('pen').setAttribute('aria-pressed', !!placing); $('pen').lastElementChild.textContent = placing ? '取消' : '随处写';
  $('prev').disabled = gi === 0; $('next').disabled = gi === chs.length - 1;
  $('chips').hidden = g.panels.length < 2;
  $('chips').replaceChildren(...g.panels.map((q, i) => {
    const b = el('button', { onclick: () => go(gi, i), className: q.date === today ? 'today' : '' }, el('b', { textContent: q.sub ? q.label.replace('周', '') : q.label }), q.sub || '');
    b.setAttribute('aria-current', i === pi); if (q.sub) b.setAttribute('aria-label', `${q.label} ${q.sub}日`); return b;
  }));
  const chip = $('chips').children[pi]; if (chip) $('chips').scrollLeft = chip.offsetLeft - ($('chips').clientWidth - chip.offsetWidth) / 2;
  const t = findToday(chs, new Date());
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-current', (b.dataset.tab === 'today' && t.g === g && t.i === pi) || (b.dataset.tab === 'month' && g.kind === 'month')));
  drawNotice(g, p);

  const stage = $('stage'), W = wide() ? Math.min(stage.clientWidth - 32, 1240, Math.max(760, (stage.clientHeight - 20) * aspect)) : Math.min(stage.clientWidth, full ? 9999 : 620);
  const paper = $('paper'); paper.style.width = W + 'px'; paper.className = (prefs.hint ? 'hint ' : '') + (placing ? 'placing' : '');
  try { const v = (await getDoc().getPage(p.page.n)).getViewport({ scale: 1 }); aspect = v.width / v.height; } catch { return; }
  if (me !== turn) return;
  const strips = crops(p).map(c => {
    const w = c[2] - c[0], h = c[3] - c[1], s = el('div', { className: 'strip wait' }); s.style.aspectRatio = `${w * aspect} / ${h}`; s.crop = c; s.k = W / w; // k：整页在当前放大倍数下有多宽
    s.onclick = e => { if (placing || (g.free && !e.target.closest('.f'))) placeAt(s, e); };
    fillStrip(s, p.page); return s;
  });
  paper.replaceChildren(...strips); fitAll();
  if (top) stage.scrollTop = 0;
  const px = Math.min(window.devicePixelRatio || 1, 2.5) * W;
  for (const s of strips) {
    try { const c = await renderCrop(p.page.n, s.crop, px); if (me !== turn) return; s.prepend(c); s.classList.remove('wait'); tint(c, me); }
    catch (e) { console.error(e); if (me === turn) toast('这一页没画出来，换一页再回来试试'); }
  }
  // 提前画好下一栏，翻过去就不用等
  const nx = g.panels[pi + 1] || chs[gi + 1]?.panels[0]; if (nx) setTimeout(() => { if (me === turn) for (const c of crops(nx)) renderCrop(nx.page.n, c, px).catch(() => {}); }, 300);
}
function tint(c, me) { try { const d = c.getContext('2d').getImageData(3, c.height >> 1, 1, 1).data; if (me === turn) $('app').style.background = `rgb(${d[0]},${d[1]},${d[2]})`; } catch { /* 取不到颜色就用默认底色 */ } }
function drawNotice(g, p) {
  const n = $('notice'); n.replaceChildren();
  const tip = (t, act, fn) => n.append(el('div', { className: 'tip' }, el('span', { textContent: t }), el('button', { textContent: act, onclick: fn })));
  if (banner && g.id === 'f4') tip(banner, '目录', openToc);
  const k = g.kind === 'front' || g.kind === 'other' ? (g.free ? 'free' : g.tip || g.id) : g.tip || g.kind;
  if (g.guide && !prefs.tips[k]) tip(g.guide, '知道了', () => { prefs.tips[k] = 1; savePrefs(); drawNotice(g, p); });
  if (edits > 40 && Date.now() - (prefs.backupAt || prefs.since || Date.now()) > 7 * 864e5) tip('有一阵子没备份了，存一份更放心。', '备份', backup);
  if (p.id === 'health') {
    const now = new Date(), d = now.getFullYear() === CONFIG.year && now.getMonth() + 1 === g.month ? now.getDate() : 1;
    n.append(el('button', { className: 'btn quick', textContent: `记录 ${g.month}月${d}日`, onclick: () => openHealth(p.page, pageFields(p.page).find(f => f.id === 'h' + d)) }));
  }
}
const place = (e, s, f) => { const [x0, y0, x1, y1] = s.crop, w = x1 - x0, h = y1 - y0; e.style.cssText += `left:${(f.x0 - x0) / w * 100}%;top:${(f.y0 - y0) / h * 100}%;width:${(f.x1 - f.x0) / w * 100}%;height:${(f.y1 - f.y0) / h * 100}%;`; };
const inside = (f, c) => { const x = (f.x0 + f.x1) / 2, y = (f.y0 + f.y1) / 2; return x > c[0] && x < c[2] && y > c[1] && y < c[3]; };
const TICK = '<path d="M5 13l5 5L20 6"/>', DOT = '<circle cx="12" cy="12" r="5" fill="currentColor"/>';
function fillStrip(s, page) {
  s.querySelectorAll('.f,.marks,.vt').forEach(e => e.remove());
  const sc = pageScope(page) + '|', hs = []; let marks = '';
  for (const f of pageFields(page)) {
    if (!inside(f, s.crop)) continue;
    const b = el('button', { className: 'f ' + f.kind, type: 'button' }), key = sc + f.id; b.f = f; b.key = key; b.setAttribute('aria-label', f.label);
    if (f.kind === 'text') { if (!f.one && !f.center) b.classList.add('big'); if (f.center) b.classList.add('mid'); if (f.right) b.classList.add('end'); setText(b, S.val(key)); b.onclick = () => openEditor(page, f); }
    if (f.kind === 'check') { const show = () => { const on = !!S.val(key); b.replaceChildren(...(on ? [svg(f.mark === 'dot' ? DOT : TICK)] : [])); b.setAttribute('aria-pressed', on); b.classList.toggle('has', on); }; b.setAttribute('aria-label', f.label + (f.mark === 'dot' ? ' 标重点' : ' 打勾')); show(); b.onclick = () => { put(key, !S.val(key)); show(); }; }
    if (f.kind === 'goto') b.onclick = () => goMonth(f.month);
    if (f.kind === 'trackers') {
      b.onclick = () => openTrackers(page);
      for (let i = 0; i < 7; i++) { const t = S.val(`${sc}tr${i}`); if (t) { const v = el('i', { className: 'vt', textContent: t }); place(v, s, { x0: H.tr(i) - 0.0085, x1: H.tr(i) + 0.0085, y0: f.y0, y1: f.y1 }); v.style.fontSize = Math.max(8, s.k * 0.0115) + 'px'; v.style.fontStyle = 'normal'; s.append(v); } }
    }
    if (f.kind === 'health') {
      const v = k => S.val(`${key}.${k}`), cy = (f.y0 + f.y1) / 2, dot = x => { marks += `<circle cx="${x * 1000}" cy="${cy * 1000 / aspect}" r="4"/>`; };
      if (isNum(v('mood'))) dot(H.mood[v('mood')]);
      if (isNum(v('sleep'))) { dot(H.sleep[v('sleep')]); hs.push([H.sleep[v('sleep')], cy, f.n]); }
      for (let i = 0; i < 7; i++) if (v('t' + i)) dot(H.tr(i));
      if (v('memo')) { const m = el('div', { className: 'f has' }); m.style.pointerEvents = 'none'; m.f = { one: true }; place(m, s, { x0: 0.832, x1: 0.949, y0: f.y0, y1: f.y1 }); setText(m, v('memo')); s.append(m); }
      b.onclick = () => openHealth(page, f);
    }
    place(b, s, f); s.append(b);
  }
  if (marks) {
    let ln = ''; hs.forEach((a, i) => { const q = hs[i - 1]; if (q && a[2] - q[2] === 1) ln += `<polyline points="${q[0] * 1000},${q[1] * 1000 / aspect} ${a[0] * 1000},${a[1] * 1000 / aspect}"/>`; });
    const c = s.crop, m = svg(ln + marks, `${c[0] * 1000} ${c[1] * 1000 / aspect} ${(c[2] - c[0]) * 1000} ${(c[3] - c[1]) * 1000 / aspect}`, 'marks'); m.setAttribute('preserveAspectRatio', 'none'); s.append(m);
  }
  for (const [k, e] of S.entries) if (k.startsWith(sc + 'free.') && S.filled(e)) {
    const o = e.v, c = s.crop; if (o.x < c[0] - 0.005 || o.x > c[2] || o.y < c[1] - 0.005 || o.y > c[3]) continue;
    const b = el('button', { className: 'f free has', type: 'button' }, el('span', { textContent: o.t })); b.key = k;
    b.style.cssText = `left:${(o.x - c[0]) / (c[2] - c[0]) * 100}%;top:${(o.y - c[1]) / (c[3] - c[1]) * 100}%;width:${o.w / (c[2] - c[0]) * 100}%;font-size:${Math.max(11, s.k * 0.0135)}px`;
    b.setAttribute('aria-label', '自由文字：' + o.t); b.onclick = ev => { if (placing) return; ev.stopPropagation(); openFree(page, k); }; s.append(b);
  }
}
const isNum = v => typeof v === 'number';
function setText(b, v) { b.classList.toggle('has', !!v); b.replaceChildren(...(v ? [el('span', { textContent: v })] : [])); if (b.f?.cover) b.style.backgroundColor = v ? '#f6f3ebe8' : ''; }
function fit(b) {
  const s = b.firstElementChild; if (!s || b.classList.contains('free') || s.tagName !== 'SPAN') return;
  const h = b.clientHeight, k = b.closest('.strip').k, max = Math.max(9, Math.min(h * 0.62, b.f.one || b.f.center ? 17 : 16, k * 0.0165));
  let z = max; b.style.fontSize = z + 'px'; while (z > 7 && (s.scrollHeight > h + 1 || s.scrollWidth > b.clientWidth + 1)) b.style.fontSize = (z -= 0.75) + 'px';
}
const fitAll = () => $('paper').querySelectorAll('.f.has').forEach(fit);
function refresh() { $('paper').querySelectorAll('.strip').forEach(s => fillStrip(s, cur().page)); fitAll(); }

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
  $('paper').querySelectorAll('.on').forEach(e => e.classList.remove('on')); $('stage').style.paddingBottom = '';
  if (pushed) { pushed = false; if (fromBack !== true) history.back(); }
}
addEventListener('popstate', () => { if (openId) closeSheet(true); });
$('veil').onclick = () => closeSheet();
function lift() { const v = window.visualViewport; if (!openId || !v || v.scale > 1.05) return; const k = Math.max(0, innerHeight - v.height - v.offsetTop); $(openId).style.bottom = k > 60 ? k + 'px' : ''; }
window.visualViewport?.addEventListener('resize', lift); window.visualViewport?.addEventListener('scroll', lift);
addEventListener('visibilitychange', () => { if (document.hidden) flush?.(); }); addEventListener('pagehide', () => flush?.());
const head = (t, x = '完成') => el('header', {}, el('h2', { id: 'shTitle', textContent: t }), el('button', { className: 'x', textContent: x, onclick: () => closeSheet() }));
function showField(key) {
  $('paper').querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  const b = [...$('paper').querySelectorAll('.f')].find(e => e.key === key); if (!b) return; b.classList.add('on');
  const st = $('stage'); st.style.paddingBottom = '70vh'; const r = b.getBoundingClientRect(), q = st.getBoundingClientRect();
  st.scrollTop += r.top - q.top - Math.min(90, q.height * 0.15);
  return b;
}
function openEditor(page, f) {
  flush?.(); flush = null; const sc = pageScope(page) + '|', key = sc + f.id, old = S.val(key) || '';
  const list = pageFields(page).filter(q => q.kind === 'text' && !q.dup && crops(cur()).some(c => inside(q, c))), i = list.findIndex(q => q.id === f.id);
  showField(key);
  const ta = el('textarea', { id: 'ta', value: old, rows: f.one ? 2 : 5, placeholder: '写在这里', enterKeyHint: f.one ? 'next' : 'enter' }); ta.setAttribute('aria-labelledby', 'shTitle');
  let t, last = old; const save = () => { clearTimeout(t); const v = ta.value.trimEnd(); if (v !== last) { last = v; put(key, v); } };
  const same = () => [...$('paper').querySelectorAll('.f')].filter(e => e.key === key);
  ta.oninput = () => { for (const e of same()) { setText(e, ta.value); fit(e); } clearTimeout(t); t = setTimeout(save, 400); };
  const nav = d => { const q = list[i + d]; if (q) openEditor(page, q); else closeSheet(); };
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && f.one && !e.shiftKey) { e.preventDefault(); nav(1); } };
  const btn = (txt, fn, off, cls = '') => el('button', { className: 'btn ' + cls, textContent: txt, onclick: fn, disabled: off, style: off ? 'opacity:.4' : '' });
  $('sheet').replaceChildren(head(f.label), f.hint ? el('p', { textContent: f.hint }) : '', ta, el('div', { className: 'row' },
    btn('清空', () => { const v = ta.value; if (!v) return; ta.value = ''; ta.oninput(); save(); toast('已清空', '撤销', () => { put(key, v); if (openId === 'sheet' && ta.isConnected) { ta.value = last = v; ta.oninput(); } else refresh(); }); }, false, 's'),
    btn('上一格', () => nav(-1), i <= 0), btn('下一格', () => nav(1), i < 0 || i >= list.length - 1, 'main')));
  flush = save; openSheet('sheet'); ta.focus({ preventScroll: true }); ta.setSelectionRange(old.length, old.length);
}
/* 自由文字 */
function placeAt(s, e) {
  const r = s.getBoundingClientRect(), c = s.crop, x = c[0] + (e.clientX - r.left) / r.width * (c[2] - c[0]), y = c[1] + (e.clientY - r.top) / r.height * (c[3] - c[1]) - 0.012;
  const w = Math.min(0.32, Math.max(0.07, (x < 0.5 && c[2] > 0.55 ? 0.49 : Math.min(c[2], 0.985)) - x)), page = cur().page, mv = placing?.move; placing = null; $('toast').classList.remove('show');
  if (mv) { put(mv, { ...S.val(mv), x, y, w }); return draw(); }
  openFree(page, `${pageScope(page)}|free.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, { x, y, w, t: '' });
}
function openFree(page, key, fresh) {
  flush?.(); flush = null; const o = fresh || S.val(key); let t, last = o.t;
  const ta = el('textarea', { value: o.t, rows: 3, placeholder: '写在这里' }); ta.setAttribute('aria-labelledby', 'shTitle');
  const save = () => { clearTimeout(t); const v = ta.value.trimEnd(); if (v !== last) { last = v; put(key, v ? { ...o, t: v } : ''); refresh(); } };
  ta.oninput = () => { clearTimeout(t); t = setTimeout(save, 400); };
  $('sheet').replaceChildren(head('自由写'), ta, el('div', { className: 'row' },
    el('button', { className: 'btn', textContent: '删除', onclick: () => { const v = S.val(key); ta.value = ''; save(); closeSheet(); if (v) toast('已删除', '撤销', () => { put(key, v); refresh(); }); } }),
    el('button', { className: 'btn', textContent: '换个位置', onclick: () => { save(); if (!S.val(key)) return; closeSheet(); placing = { move: key }; draw(); toast('点一下新的位置'); } })));
  draw(); flush = save; openSheet('sheet'); ta.focus({ preventScroll: true });
}
/* 健康记录 */
const FACES = ['<circle cx="12" cy="12" r="9"/><path d="M8.5 16.2c2-2 5-2 7 0M9 10h.01M15 10h.01"/>', '<circle cx="12" cy="12" r="9"/><path d="M8.5 15h7M9 10h.01M15 10h.01"/>', '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.3c2 2.4 5 2.4 7 0M9 10h.01M15 10h.01"/>'];
function openHealth(page, f) {
  flush?.(); flush = null; const sc = pageScope(page) + '|', key = sc + f.id;
  const pick = (k, opts, label) => { const r = el('div', { className: 'pickrow' }); r.setAttribute('role', 'group'); r.setAttribute('aria-label', label); opts.forEach(([kids, name], i) => { const b = el('button', {}, ...kids); b.setAttribute('aria-label', `${label}：${name}`); const on = () => S.val(`${key}.${k}`) === i; b.setAttribute('aria-pressed', on()); b.onclick = () => { put(`${key}.${k}`, on() ? '' : i); [...r.children].forEach((c, j) => c.setAttribute('aria-pressed', S.val(`${key}.${k}`) === j)); refresh(); }; r.append(b); }); return r; };
  const face = i => { const s = svg(FACES[i], undefined, 'face'); return s; };
  const tr = el('div', { className: 'pickrow wrap' }); for (let i = 0; i < 7; i++) { const k = `${key}.t${i}`, name = S.val(`${sc}tr${i}`); if (!name && !S.val(k)) continue; const b = el('button', { textContent: name || `打卡 ${i + 1}` }); b.setAttribute('aria-pressed', !!S.val(k)); b.onclick = () => { put(k, !S.val(k)); b.setAttribute('aria-pressed', !!S.val(k)); refresh(); }; tr.append(b); }
  const memo = el('input', { type: 'text', value: S.val(key + '.memo') || '', placeholder: '备注，比如：头疼、跑步 3 公里' }); memo.setAttribute('aria-label', '备注');
  let last = memo.value; const save = () => { if (memo.value !== last) { last = memo.value; put(key + '.memo', memo.value.trim()); refresh(); } }; memo.onchange = save;
  const all = pageFields(page).filter(q => q.kind === 'health'), nav = d => { const q = all[f.n - 1 + d]; if (q) openHealth(page, q); };
  $('sheet').replaceChildren(head(f.label), el('h3', { textContent: '感觉' }), pick('mood', [[[face(0)], '不好'], [[face(1)], '一般'], [[face(2)], '很好']], '感觉'),
    el('h3', { textContent: '睡眠时间（0 是刚好）' }), pick('sleep', ['-2', '-1', '0', '+1', '+2'].map(t => [[t], t]), '睡眠'),
    el('h3', { textContent: '打卡' }), tr.children.length ? tr : '', el('button', { className: 'link', style: 'min-height:36px', textContent: tr.children.length ? '修改打卡项' : '先定几个打卡项，比如喝水、运动', onclick: () => openTrackers(page, f) }), el('h3', { textContent: '备注' }), memo,
    el('div', { className: 'row' }, el('button', { className: 'btn', textContent: '前一天', disabled: f.n === 1, onclick: () => nav(-1) }), el('button', { className: 'btn', textContent: '后一天', disabled: f.n === f.max, onclick: () => nav(1) })));
  flush = save; openSheet('sheet'); showField(key);
}
function openTrackers(page, back) {
  flush?.(); flush = null; const sc = pageScope(page) + '|', ins = [...Array(7).keys()].map(i => { const x = el('input', { type: 'text', value: S.val(`${sc}tr${i}`) || '', maxLength: 6, placeholder: ['喝水', '运动', '早睡', '阅读', '吃药', '不熬夜', '写日记'][i], style: 'margin-bottom:8px' }); x.setAttribute('aria-label', `打卡项 ${i + 1}`); return x; });
  const save = () => { ins.forEach((x, i) => { const v = x.value.trim(); if (v !== (S.val(`${sc}tr${i}`) || '')) put(`${sc}tr${i}`, v); }); refresh(); };
  $('sheet').replaceChildren(head('这个月的打卡项'), el('p', { textContent: '最多 7 个，每个 2 到 4 个字最好看。' }), ...ins, back ? el('button', { className: 'btn main', textContent: `回到 ${back.label.split(' ')[0]}`, onclick: () => { save(); openHealth(page, back); } }) : '');
  flush = save; openSheet('sheet');
}

/* ---------- 目录、更多 ---------- */
function openToc() {
  const now = chs[gi], btn = (g, t) => el('button', { textContent: t || g.title, className: g === now ? 'now' : '', onclick: () => { closeSheet(); go(chs.indexOf(g)); } });
  const kids = [head('目录', '关闭')], fr = chs.filter(g => g.kind === 'front' && !(g.free && g.panels[0].page.n < 3));
  if (fr.length) kids.push(el('h3', { textContent: '认识自己' }), el('div', { className: 'tocrow' }, ...fr.map(g => btn(g))));
  const ms = chs.filter(g => g.kind === 'month'); if (ms.length) kids.push(el('h3', { textContent: '每个月、每一周' }));
  for (const m of ms) kids.push(el('div', { className: 'mon' }, btn(m), el('div', { className: 'tocrow' }, ...chs.filter(g => g.kind === 'week' && g.months.includes(m.month)).map(g => btn(g, g.title.replace(/ /g, ''))), ...chs.filter(g => g.kind === 'other' && g.month === m.month).map(g => btn(g)))));
  const en = chs.filter(g => g.kind === 'end'); if (en.length) kids.push(el('h3', { textContent: '探索卡和年末' }), el('div', { className: 'tocrow' }, ...en.map(g => btn(g))));
  const ot = chs.filter(g => g.kind === 'other' && !ms.some(m => m.month === g.month)); if (ot.length) kids.push(el('h3', { textContent: '其他' }), el('div', { className: 'tocrow' }, ...ot.map(g => btn(g))));
  $('toc').replaceChildren(...kids); openSheet('toc'); $('toc').querySelector('.now')?.scrollIntoView({ block: 'center' });
}
async function backup() {
  if (await saveFile(new Blob([S.makeBackup(CONFIG.year)], { type: 'application/json' }), `${CONFIG.name}-备份-${iso(new Date())}.json`)) { prefs.backupAt = Date.now(); edits = 0; S.setKV('edits', 0).catch(() => {}); savePrefs(); toast('备份好了，建议再存一份到网盘或电脑'); if (openId === 'more') openMore(); else draw(); }
}
function openMore() {
  const item = (t, d, fn, cls = '') => el('button', { onclick: fn, className: cls }, t, el('small', { textContent: d }));
  const pick = (t, d, accept, fn) => el('label', {}, t, el('small', { textContent: d }), el('input', { type: 'file', accept, onchange: fn }));
  const n = [...S.entries.values()].filter(S.filled).length;
  $('more').replaceChildren(head('更多', '关闭'), el('div', { className: 'list' },
    item('备份我写的内容', prefs.backupAt ? `上次备份：${new Date(prefs.backupAt).toLocaleDateString('zh-CN')}` : `现在有 ${n} 处内容。换手机、清理浏览器之前一定要备份。`, backup),
    pick('从备份恢复', '换了设备：先导入手帐，再选备份文件。', 'application/json,.json', restore),
    item('导出写好的 PDF', '把写的内容印在手帐上，存成一份新 PDF，可以打印。', doExport),
    item(prefs.hint ? '不标出能写的格子' : '标出能写的格子', prefs.hint ? '现在能写的地方有一层淡蓝色。' : '用淡蓝色显示哪里能写。', () => { prefs.hint = !prefs.hint; savePrefs(); closeSheet(); draw(); }),
    item('重新看每页的说明', '每种页面第一次打开时的用法提示。', () => { prefs.tips = {}; savePrefs(); closeSheet(); draw(); }),
    pick('换一份手帐文件', '比如卖家更新了版本。写过的内容会保留。', 'application/pdf,.pdf', e => { const f = e.target.files[0]; e.target.value = ''; if (f) { closeSheet(); welcome(); importPdf(f); } }),
    item('全部删除', '删掉这台设备上的手帐和写过的内容。', wipe, 'danger')),
    el('p', { style: 'margin-top:16px', textContent: '手帐和内容只存在这台设备的浏览器里，不会上传，也不会自动同步到别的设备。' }));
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
    await S.loadEntries(); Object.assign(prefs, await S.getKV('prefs')); prefs.since ||= Date.now(); savePrefs(); edits = await S.getKV('edits') || 0;
    const buf = await S.getKV('pdf'); if (!buf) return welcome();
    await openPdf(buf); let m = await S.getKV('map');
    if (!m || m.v !== MAP_VERSION) { m = await recognise(getDoc().numPages); await S.setKV('map', m).catch(() => {}); }
    pdfBuf = null; start(m);
  } catch (e) { console.error(e); welcome(); if (e?.name) fail('这个浏览器现在不能保存内容。如果开了无痕模式，请关掉再试。'); }
})();
if ('serviceWorker' in navigator && isSecureContext && !window.claude) navigator.serviceWorker.register('./sw.js').catch(() => {});
