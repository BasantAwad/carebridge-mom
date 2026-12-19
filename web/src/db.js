// Thin IndexedDB wrapper (offline-first local store + sync outbox). Browser-only; not unit-tested in Node.
const DB = 'carebridge', VER = 1;
const STORES = ['dose_logs', 'measurements', 'medications', 'schedules', 'outbox', 'rejected'];

let _db;
function open() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s, { keyPath: 'id' }));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _db;
}
const tx = async (store, mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store), out = fn(s);
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
  });
};
export const put = (store, v) => tx(store, 'readwrite', s => s.put(v));
export const del = (store, id) => tx(store, 'readwrite', s => s.delete(id));
export const all = (store) => tx(store, 'readonly', s => s.getAll());

export const uuid = () => crypto.randomUUID();

/** Local write + outbox enqueue in ONE transaction group (idempotent by event id). */
export async function writeAndQueue(store, record, entity) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction([store, 'outbox'], 'readwrite');
    t.objectStore(store).put(record);
    t.objectStore('outbox').put({ id: uuid(), entity, payload: record, created_at: new Date().toISOString() });
    t.oncomplete = () => res(record);
    t.onerror = () => rej(t.error);
  });
}

/** Queue an event with no local record (e.g. SOS). */
export const enqueue = (entity, payload) =>
  put('outbox', { id: uuid(), entity, payload, created_at: new Date().toISOString() });
