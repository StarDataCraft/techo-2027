// 所有数据只存在这台设备的浏览器里（IndexedDB）
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('techo', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('entries'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
let dbp;
const db = () => (dbp ||= open().catch(e => { dbp = null; throw e; }));
async function run(store, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode, { durability: 'strict' }), r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const getKV = k => run('kv', 'readonly', s => s.get(k));
export const setKV = (k, v) => run('kv', 'readwrite', s => s.put(v, k));
export const delKV = k => run('kv', 'readwrite', s => s.delete(k));

// 填写的内容：键是“哪一周/月/页 + 哪一格”，值是 {v, u}（内容、修改时间）
export const entries = new Map();
export async function loadEntries() {
  const d = await db();
  entries.clear();
  await new Promise((ok, no) => {
    const r = d.transaction('entries').objectStore('entries').openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return ok(); entries.set(c.key, c.value); c.continue(); };
    r.onerror = () => no(r.error);
  });
  await recover();
}
export const val = k => entries.get(k)?.v;
// 每次改动先同步记一笔到 localStorage，再写进 IndexedDB，写成功了才把那一笔划掉。
// 这样就算打完字立刻刷新、或者浏览器突然被关，下次打开也能补回来。
const J = 'techo:';
const note = (k, e) => { try { e ? localStorage.setItem(J + k, JSON.stringify(e)) : localStorage.removeItem(J + k); } catch { /* 记不了就只靠 IndexedDB */ } };
export async function put(k, v) {
  // 清空也留一条记录，这样恢复旧备份时不会把删掉的内容带回来
  const e = { v, u: Math.max(Date.now(), (entries.get(k)?.u || 0) + 1) };
  entries.set(k, e); note(k, e);
  await run('entries', 'readwrite', s => s.put(e, k));
  if (entries.get(k) === e) note(k);
}
async function recover() {
  let left = [];
  try { left = Object.keys(localStorage).filter(k => k.startsWith(J)); } catch { return; }
  for (const key of left) {
    const k = key.slice(J.length); let e; try { e = JSON.parse(localStorage.getItem(key)); } catch { /* 坏掉的记录不要 */ }
    if (e && typeof e.u === 'number' && !(entries.get(k)?.u >= e.u)) { entries.set(k, e); try { await run('entries', 'readwrite', s => s.put(e, k)); } catch { continue; } }
    note(k);
  }
}
export const filled = e => e && e.v !== '' && e.v !== null && e.v !== undefined && e.v !== false;

export function makeBackup(year) {
  return JSON.stringify({ app: 'techo', format: 1, year, savedAt: new Date().toISOString(), entries: Object.fromEntries(entries) });
}
// 上次备份之后有没有新写的：n 是几处，from 是最早一处的时间，top 是最新一处的时间（存备份时记下来）
export function unsaved(since = 0) {
  let n = 0, from = Infinity, top = 0;
  for (const e of entries.values()) { if (e.u > top) top = e.u; if (e.u > since && (since || filled(e))) { n++; if (e.u < from) from = e.u; } }
  return { n, from, top };
}
export async function restoreBackup(text) {
  const b = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (b.app !== 'techo' || !b.entries) throw new Error('not-a-backup');
  const list = Object.entries(b.entries).filter(([k, e]) => e && typeof e.u === 'number' && !(entries.get(k)?.u >= e.u));
  await run('entries', 'readwrite', s => { for (const [k, e] of list) s.put(e, k); });
  for (const [k, e] of list) entries.set(k, e);
  // whole：这台设备上写过的，那份备份里全都有
  const whole = [...entries].every(([k, e]) => !filled(e) || b.entries[k]?.u >= e.u);
  const got = list.filter(([, e]) => filled(e)), pens = got.filter(([k]) => k.includes('|ink.')).length;
  return { n: got.length - pens, pens, whole, at: Date.parse(b.savedAt) || 0 };
}
export async function wipeAll() {
  await run('kv', 'readwrite', s => s.clear()); await run('entries', 'readwrite', s => s.clear()); entries.clear();
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(J)) localStorage.removeItem(k); } catch { /* 没有就算了 */ }
}
