// Everything RefPad keeps on the iPhone lives in this browser database (IndexedDB), on the phone only:
//   "blobs": every page and picture (bytes + type), key = its name in the export, e.g. "b1a2…/0001.jpg"
//   "meta":  the library and practice list ("state")

const NAME = "refpad", VERSION = 1;
let opening = null;

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { opening = null; reject(r.error); };
    });
  }
  return opening;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    let out;
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Cancelado"));
  });
}

// Stored as plain bytes (not Blob objects): the most reliable kind of data across iOS versions.
export async function putFiles(pairs) {
  return run("blobs", "readwrite", (s) => { for (const [key, bytes, type] of pairs) s.put({ b: bytes, t: type }, key); });
}

export async function getFile(key) {
  const v = await run("blobs", "readonly", (s) => s.get(key));
  return v ? new Blob([v.b], { type: v.t || "image/jpeg" }) : null;
}

export async function deletePrefix(prefix) {
  return run("blobs", "readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, prefix + "￿")));
}

export async function deleteKeys(keys) {
  return run("blobs", "readwrite", (s) => { for (const k of keys) s.delete(k); });
}

export const getMeta = (key) => run("meta", "readonly", (s) => s.get(key));
export const putMeta = (key, value) => run("meta", "readwrite", (s) => s.put(value, key));
