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
    const t = d.transaction(store, mode), r = fn(t.objectStore(store));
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
}
export const val = k => entries.get(k)?.v;
export function put(k, v) {
  // 清空也留一条记录，这样恢复旧备份时不会把删掉的内容带回来
  const e = { v, u: Date.now() };
  entries.set(k, e);
  return run('entries', 'readwrite', s => s.put(e, k));
}
export const filled = e => e && e.v !== '' && e.v !== null && e.v !== undefined && e.v !== false;

export function makeBackup(year) {
  return JSON.stringify({ app: 'techo', format: 1, year, savedAt: new Date().toISOString(), entries: Object.fromEntries(entries) });
}
export async function restoreBackup(text) {
  const b = JSON.parse(text);
  if (b.app !== 'techo' || !b.entries) throw new Error('not-a-backup');
  const list = Object.entries(b.entries).filter(([k, e]) => e && typeof e.u === 'number' && !(entries.get(k)?.u >= e.u));
  await run('entries', 'readwrite', s => { for (const [k, e] of list) s.put(e, k); });
  for (const [k, e] of list) entries.set(k, e);
  return list.length;
}
export async function wipeAll() { await run('kv', 'readwrite', s => s.clear()); await run('entries', 'readwrite', s => s.clear()); entries.clear(); }
