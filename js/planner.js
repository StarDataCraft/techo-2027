// 认出每一页是什么：先读文字，读不出来再看格线的位置。最后排成“开头 / 每月 / 每周”。
import { CONFIG } from './config.js';
import * as TP from './templates.js';
import { pageText, raster } from './pdf.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const Y = CONFIG.year;
export const MAP_VERSION = 2;
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = s => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
export const daysIn = m => new Date(Y, m, 0).getDate();

/* ---------- 读文字 ---------- */
function lines(items) {
  const out = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let l = out.find(l => Math.abs(l.y - it.y) < 0.006);
    if (!l) out.push(l = { y: it.y, it: [] });
    l.it.push(it);
  }
  return out.map(l => {
    let s = ''; const at = [];
    for (const i of l.it.sort((a, b) => a.x - b.x)) for (let k = 0; k < i.s.length; k++) if (i.s[k].trim()) { s += i.s[k]; at.push(i.x + i.w * k / i.s.length); }
    return { y: l.y, s, at };
  });
}
export function readPage(items) {
  const ls = lines(items), all = ls.map(l => l.s).join('\n'), top = ls.filter(l => l.y < 0.1), info = {};
  const isMonth = /health/i.test(all) || /plan\/event/i.test(all);
  for (const l of top) {
    const r = l.s.match(/(\d{1,2})[\/.月](\d{1,2})日?[~～\-–—〜至](\d{1,2})[\/.月](\d{1,2})/);
    if (r) info.start = [+r[1], +r[2]];
    const m = l.s.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/);
    if (isMonth && m && l.at[0] < 0.12) return { type: 'month', month: MON.indexOf(m[1]) + 1 };
  }
  if (isMonth) return { type: 'month' };
  if (/plannerfor/i.test(all)) return { type: 'todo' };
  const days = [];
  for (const l of top) for (const m of l.s.matchAll(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/g)) {
    // 有的页整体偏了一点点（比如 4 月第一周），按印出来的位置算
    const x = l.at[m.index] - 0.0058;
    if (!days.some(d => Math.abs(d.x - x) < 0.05)) days.push({ day: m[1].toLowerCase(), x: +x.toFixed(4) });
  }
  if (days.length) return { type: 'week', days, goal: /本周主要/.test(all), review: /本周回顾/.test(all), ...info };
  if (/project/i.test(all) && /sheet/i.test(all)) return { type: 'project' };
  if (/todo/i.test(all)) return { type: 'todo2' };
  return { type: null, ...info };
}

/* ---------- 看格线 ---------- */
// 在 xa–xb 这一小条里，y 处是不是有一条横线（比上下都深）
function rowMean(r, y, xa, xb) {
  const a = Math.round(xa * r.w), b = Math.max(a + 2, Math.round(xb * r.w)); let s = 0;
  for (let x = a; x < b; x++) s += r.g[y * r.w + x];
  return s / (b - a);
}
export function hasLine(r, y, xa, xb, th = 3) {
  const c = Math.round(y * r.h); let min = 999, ref = 0, n = 0;
  for (let d = -2; d <= 2; d++) if (c + d >= 0 && c + d < r.h) min = Math.min(min, rowMean(r, c + d, xa, xb));
  for (const d of [-7, -6, 6, 7]) if (c + d >= 0 && c + d < r.h) { ref += rowMean(r, c + d, xa, xb); n++; }
  return ref / n - min > th;
}
const share = (r, ys, xa, xb) => ys.filter(y => hasLine(r, y, xa, xb)).length / ys.length;
const grid = (y0, step, n) => [...Array(n).keys()].map(i => y0 + i * step);
const isGrid = (r, y0, step, n, xa, xb) => share(r, grid(y0, step, n), xa, xb) > 0.8 && share(r, grid(y0 + step / 2, step, n - 1), xa, xb) < 0.35;
export function lookPage(r) {
  const has = x => { const a = x + 0.411 * TP.DAY_W, b = a + 0.007; return isGrid(r, TP.HOUR0 + TP.HOUR_STEP, TP.HOUR_STEP, 16, a, b); };
  // 周四在最左边；没有它，就是“周一二三”那一页（.2585 和 .2605 太近，不能两边都查）
  if (has(TP.SLOTS_B[0])) return { type: 'week', days: [{ day: 'thu', x: TP.SLOTS_B[0] }, ...(has(TP.SLOTS_B[1]) ? [{ day: 'fri', x: TP.SLOTS_B[1] }] : [])] };
  const a = TP.SLOTS_A.filter(has);
  if (a.length) return { type: 'week', days: a.map(x => ({ day: a.length === 1 ? null : ['mon', 'tue', 'wed'][TP.SLOTS_A.indexOf(x)], x })) };
  if (isGrid(r, 0.1101, 0.0269, 32, 0.08, 0.24)) return { type: 'month' };
  if (share(r, [0.202, 0.3696, 0.3926, 0.5601, 0.5845, 0.752, 0.775, 0.9426], 0.1, 0.16) > 0.85 && share(r, [0.285, 0.476, 0.668, 0.859], 0.1, 0.16) < 0.5 && isGrid(r, 0.4169, 0.0239, 22, 0.554, 0.567)) return { type: 'todo' };
  const g = findLists(r);
  if (g) return { type: 'todo2', grid: g };
  if (share(r, grid(0.2735, 0.04786, 14), 0.1, 0.27) > 0.8 && share(r, grid(0.2735, 0.04786, 14), 0.3, 0.48) > 0.6) return { type: 'project' };
  return { type: null };
}
// 第二张待办：量出每一栏小格子的起点和行距
export function findLists(r) {
  const cols = [[0.0518, 0.0851, 0.245], [0.2537, 0.287, 0.47], [0.5395, 0.5728, 0.735], [0.7415, 0.7748, 0.955]].map(([x0, x1, xe]) => ({ x0, x1, xe }));
  const xa = cols[0].x0 + 0.003, xb = cols[0].x1 - 0.003, step = 0.0239, end = 0.9426;
  let n = 0;
  while (end - (n + 1) * step > 0.02 && hasLine(r, end - (n + 1) * step, xa, xb)) n++;
  const ys = grid(end - n * step, step, n);
  if (n < 10 || share(r, ys, xb + 0.015, xb + 0.05) > 0.3 || !cols.every(c => isGrid(r, end - n * step, step, n, c.x0 + 0.003, c.x1 - 0.003))) return null;
  return { cols, n, step, y0: end - n * step };
}

/* ---------- 整本认一遍 ---------- */
// 前面的月份都对得上，就是核对过的 2027 版
const isKnown = (pages, n) => { const m = TP.EDITION.months.filter(k => k < n); return m.length && m.every(k => pages[k - 1]?.type === 'month'); };
const isEdition = pages => pages.length === TP.EDITION.pages && TP.EDITION.months.every((k, i) => pages[k - 1].type === 'month' && pages[k - 1].month === i + 1);
export async function recognise(count, onStep) {
  const pages = [], E = TP.EDITION, later = [];
  const look = async (n, p) => { try { const l = lookPage(await raster(n)); if (l.type) return { ...l, start: p.start }; } catch { /* 画不出来就当普通页 */ } return p.type === 'todo2' && !p.grid ? { type: null } : p; };
  for (let n = 1; n <= count; n++) {
    let p = { type: null };
    try { p = readPage(await pageText(n)); } catch { /* 这一页没有文字也没关系 */ }
    if (!p.type || p.type === 'todo2') {
      if (count === E.pages && (n < 12 || isKnown(pages, n))) later.push(n); // 多半是核对过的那一版，不用一页页看格线
      else p = await look(n, p);
    }
    pages.push(p);
    onStep?.(n, count);
  }
  if (!isEdition(pages)) for (const n of later) pages[n - 1] = await look(n, pages[n - 1]);
  return arrange(pages);
}

export function arrange(pages) {
  // 月份：没读到就按出现的顺序数
  let m = 0;
  for (const p of pages) if (p.type === 'month') m = p.month ||= m + 1;
  const E = TP.EDITION;
  if (isEdition(pages)) {
    for (const k of E.months) { pages[k] = { type: 'todo' }; pages[k + 1] = { type: 'todo2', grid: TP.TODO2 }; }
    E.quarter.forEach((k, i) => { pages[k - 1] = { type: 'special', key: 'quarter', q: i }; });
    E.project.forEach((k, i) => { pages[k - 1] = { type: 'project', q: i }; });
    for (const key of ['care', 'cards', 'card0', 'choice', 'year']) pages[E[key] - 1] = { type: 'special', key };
    for (const [k, title] of Object.entries(E.titles)) pages[k - 1] = { type: 'plain', title };
  }
  const firstMonth = pages.findIndex(p => p.type === 'month');
  // 开头几页的位置是固定的，1 月在第 12 页
  const shift = firstMonth - 11, known = firstMonth >= 0;
  if (known) pages.forEach((p, i) => { const k = i + 1 - shift; if (i >= firstMonth || ['project', 'plain'].includes(p.type)) return; p.type = null; if (TP.FRONT[k]) p.type = 'front', p.front = k; else if (k === 11) p.type = 'project'; });
  // 日期
  let cur = 0;
  pages.forEach((p, i) => {
    if (p.type === 'month') { cur = p.month; weeksOf(pages, i, cur); }
  });
  pages.forEach((p, i) => { p.n = i + 1; });
  return { v: MAP_VERSION, pages, recognised: pages.filter(p => p.type).length };
}
// 给这个月下面的每个星期页定日期
function weeksOf(pages, at, m) {
  let end = at + 1; while (end < pages.length && pages[end].type !== 'month') end++;
  const run = pages.slice(at + 1, end).filter(p => p.type === 'week'), sets = [];
  for (const p of run) {
    const last = sets[sets.length - 1], early = p.days.some(d => ['mon', 'tue', 'wed'].includes(d.day));
    // “周四周五”那一页接在“周一二三”后面，是同一个星期
    if (!last || p.start || early || last.done) sets.push({ pages: [p], start: p.start, done: !early }); else { last.pages.push(p); last.done = true; }
  }
  const first = new Date(Y, m - 1, 1), all = [];
  for (let d = mondayOf(first); d <= new Date(Y, m - 1, daysIn(m)); d = addDays(d, 7)) all.push(d);
  const real = s => { const [a, b] = s.start; return mondayOf(new Date(a === 12 && m === 1 ? Y - 1 : a === 1 && m === 12 ? Y + 1 : Y, a - 1, b)); };
  // 比实际星期少：说明跨月的那个星期归到了别的月，从本月第一个星期一算起
  const off = sets.length < all.length && first.getDay() !== 1 ? 1 : 0;
  sets.forEach((s, i) => {
    const mon = s.start ? real(s) : i > 0 && sets[i - 1].monday ? addDays(sets[i - 1].monday, 7)
      : sets[i + 1]?.start ? addDays(real(sets[i + 1]), -7) : all[Math.min(i + off, all.length - 1)];
    s.monday = mon;
    for (const p of s.pages) {
      p.monday = iso(mon); p.month = m;
      const single = p.days.length === 1 && !p.days[0].day;
      if (single) p.days[0].day = 'fri';
    }
  });
}

/* ---------- 每页有哪些格子 ---------- */
// 同一个星期分在两页上，写在页面空白处的东西要记住是哪一页
export const pageTag = p => (p.type === 'week' ? p.days[0].day : '');
export function pageScope(p) {
  if (p.type === 'week') return `w:${p.monday}`;
  if (p.type === 'month' || p.type === 'todo' || p.type === 'todo2') return `m:${p.of}${p.type === 'month' ? '' : ':' + p.type}`;
  if (p.type === 'special') return `s:${p.key}${p.q ?? ''}`;
  if (p.type === 'project' && p.q !== undefined) return `s:project${p.q}`;
  return `p:${p.type === 'front' ? 'f' + p.front : p.n}`;
}
const near = (p, xs) => p.days.some(d => xs.some(x => Math.abs(d.x - x) < 0.02));
const hasReview = p => p.review ?? !near(p, TP.SLOTS_A.slice(1));
const hasGoal = p => p.goal ?? (p.days.length > 1 && near(p, TP.SLOTS_A) && !near(p, TP.SLOTS_B.slice(0, 1)));
// 跨月的星期少几天，空出来的地方是一块蓝色空白栏
function blockOf(p) {
  const d = p.days.map(d => d.day).join();
  if (hasGoal(p)) return d === 'mon' ? { k: '5', x0: 0.549, y0: 0.036, x1: 0.963, y1: 0.968 } : null;
  if (d === 'tue,wed') return { k: '', x0: 0.021, y0: 0.103, x1: 0.47, y1: 0.957 };
  return near(p, TP.SLOTS_B.slice(0, 1)) ? null : { k: '', x0: 0.021, y0: 0.033, x1: 0.24, y1: 0.967 };
}
const fcache = new Map();
export function pageFields(p) {
  if (fcache.has(p)) return fcache.get(p);
  let f = [];
  if (p.type === 'week') {
    const b = blockOf(p);
    f = [...(hasGoal(p) ? TP.goalFields() : []), ...(b ? TP.blockFields(b) : []), ...p.days.flatMap(d => TP.dayFields(d.day, d.x)), ...(hasReview(p) ? TP.reviewFields() : [])];
  } else if (p.type === 'month') f = TP.monthFields(p.month, daysIn(p.month));
  else if (p.type === 'todo') f = TP.todoFields();
  else if (p.type === 'todo2') f = TP.todo2Fields(p.grid);
  else if (p.type === 'project') f = TP.PROJECT.fields();
  else if (p.type === 'special') f = TP.SPECIAL[p.key].fields();
  else if (p.type === 'front') f = TP.FRONT[p.front].fields();
  fcache.set(p, f);
  return f;
}

/* ---------- 排成能翻的目录 ---------- */
const md = d => `${d.getMonth() + 1}/${d.getDate()}`;
export function chapters(map) {
  const out = []; let of = 0;
  const byWeek = new Map();
  for (const p of map.pages) {
    if (p.type === 'month') of = p.month;
    p.of = p.type === 'week' ? p.month : of;
    if (p.type === 'week') {
      const mon = fromIso(p.monday), key = p.monday;
      let g = byWeek.get(key);
      if (!g) {
        g = { id: 'w' + key, kind: 'week', month: p.of, monday: key, title: `${md(mon)} – ${md(addDays(mon, 6))}`, guide: '先写“本周”的目标，再把事情放进每一天。周末翻到“回顾”。', panels: [], months: [] };
        byWeek.set(key, g); out.push(g);
      }
      if (!g.months.includes(p.of)) g.months.push(p.of);
      const b = blockOf(p), blk = b && { id: 'block' + b.k, label: g.panels.some(q => q.label === '空白栏') ? '空白栏 2' : '空白栏', page: p, crops: [[b.x0 - 0.008, 0.02, b.x1 + 0.008, 0.985]] };
      if (hasGoal(p)) g.panels.push({ id: 'goal', label: '本周', page: p, crops: [[0.012, 0.02, 0.2555, 0.985]] });
      if (blk && !b.k) g.panels.push(blk);
      for (const d of p.days) {
        const date = addDays(mon, TP.DAYS.indexOf(d.day));
        g.panels.push({ id: d.day, label: TP.DAY_CN[d.day], sub: String(date.getDate()), date: iso(date), page: p, crops: [[d.x - 0.004, 0.025, d.x + TP.DAY_W + 0.004, 0.98]] });
      }
      if (blk && b.k) g.panels.push(blk);
      if (hasReview(p)) g.panels.push({ id: 'review', label: '回顾', page: p, crops: [[0.512, 0.02, 0.97, 0.98]] });
      continue;
    }
    if (p.type === 'month') {
      out.push({ id: 'm' + p.month, kind: 'month', month: p.month, title: `${p.month}月`, guide: '“计划”里写有固定日期的事；“健康”每天点一下，记心情和睡眠。', panels: [
        { id: 'plan', label: '计划', page: p, crops: [[0.02, 0, 0.49, 0.086], [0.03, 0.088, 0.2585, 0.955]] },
        { id: 'block', label: '空白栏', page: p, crops: [[0.258, 0.098, 0.492, 0.955]] },
        { id: 'health', label: '健康', page: p, crops: [[0.524, 0, 0.962, 0.95]] }] });
      continue;
    }
    const month = out.find(g => g.kind === 'month' && g.month === of);
    if (p.type === 'todo' && month) {
      month.panels.push({ id: 'box', label: '十二格', page: p, crops: [[0.035, 0.05, 0.46, 0.965]] }, { id: 'todo', label: '待办', page: p, crops: [[0.54, 0.03, 0.965, 0.365], [0.546, 0.365, 0.755, 0.955], [0.748, 0.365, 0.962, 0.955]] });
      continue;
    }
    if (p.type === 'todo2' && month) {
      month.panels.push({ id: 'todo2', label: '更多待办', page: p, crops: p.grid.cols.flatMap((c, i) => [...(i % 2 ? [] : [[c.x0 - 0.012, 0.06, c.x0 + 0.42, 0.19]]), [c.x0 - 0.008, p.grid.y0 - 0.012, c.xe + 0.003, 0.955]]) });
      continue;
    }
    if (p.type === 'front') { const f = TP.FRONT[p.front]; out.push({ id: 'f' + p.front, kind: 'front', title: f.title, guide: f.guide, panels: f.panels.map(([label, crops], i) => ({ id: 'p' + i, label, page: p, crops })) }); continue; }
    const span = p.q !== undefined ? ` ${p.q * 3 + 1}–${p.q * 3 + 3}月` : '';
    if (p.type === 'special') { const f = TP.SPECIAL[p.key]; out.push({ id: 's' + p.key + (p.q ?? ''), kind: p.key === 'quarter' ? 'other' : 'end', month: of, title: f.title + span, guide: f.guide, tip: p.key, panels: f.panels.map(([label, crops], i) => ({ id: 'p' + i, label, page: p, crops })) }); continue; }
    if (p.type === 'project') { out.push({ id: 'p' + p.n, kind: of ? 'other' : 'front', month: of, tip: 'project', title: TP.PROJECT.title + span, guide: TP.PROJECT.guide, panels: TP.PROJECT.panels.map(([label, crops], i) => ({ id: 'p' + i, label, page: p, crops })) }); continue; }
    // 认不出来的页：点哪里就写在哪里
    out.push({ id: 'p' + p.n, kind: p.title && of ? 'end' : of ? 'other' : 'front', month: of, free: true, title: p.title || (p.n === 1 ? '封面' : `第 ${p.n} 页`), guide: p.n < 3 ? '' : '这一页可以随便写：点哪里，就写在哪里。', panels: [
      { id: 'all', label: '整页', page: p, crops: [[0, 0, 1, 1]] }, { id: 'l', label: '左半页', page: p, crops: [[0, 0, 0.5, 1]] }, { id: 'r', label: '右半页', page: p, crops: [[0.5, 0, 1, 1]] }] });
  }
  return out;
}
// 今天该翻到哪里
export function findToday(chs, now) {
  const today = iso(now), weeks = chs.filter(g => g.kind === 'week');
  if (!weeks.length) return { where: 'none' };
  if (now.getFullYear() < Y) return { where: 'before' }; // 12 月底那几天虽然和 1 月 1 日同一周，但手帐还没开始
  for (const g of weeks) { const i = g.panels.findIndex(p => p.date === today); if (i >= 0) return { where: 'day', g, i }; }
  const g = weeks.find(g => g.monday === iso(mondayOf(now)));
  if (g) { const i = g.panels.findIndex(p => p.id === 'review'); return { where: 'weekend', g, i: Math.max(0, i) }; }
  return { where: today < weeks[0].monday ? 'before' : 'after' };
}
