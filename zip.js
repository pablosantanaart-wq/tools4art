// Reads the file made by RefPad's "Export to iPhone" (an uncompressed .zip) straight from disk:
// only the directory at the end is read up front, each picture is sliced out when it is needed.

const EOCD = 0x06054b50, EOCD64 = 0x06064b50, LOC64 = 0x07064b50, CEN = 0x02014b50, LOC = 0x04034b50;

async function view(file, start, end) {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

export async function readZip(file) {
  const size = file.size;
  if (size < 22) throw new Error("Este archivo no es de RefPad.");
  const tailStart = Math.max(0, size - (65536 + 22));
  const tail = await view(file, tailStart, size);
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) { e = i; break; }
  }
  if (e < 0) throw new Error("Este archivo no es de RefPad (no es un .zip).");
  let count = tail.getUint16(e + 10, true);
  let cdSize = tail.getUint32(e + 12, true);
  let cdOffset = tail.getUint32(e + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {   // ZIP64 (very big exports)
    const loc = e - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== LOC64) throw new Error("Archivo dañado.");
    const recAt = Number(tail.getBigUint64(loc + 8, true));
    const rec = await view(file, recAt, recAt + 56);
    if (rec.getUint32(0, true) !== EOCD64) throw new Error("Archivo dañado.");
    count = Number(rec.getBigUint64(32, true));
    cdSize = Number(rec.getBigUint64(40, true));
    cdOffset = Number(rec.getBigUint64(48, true));
  }
  const cd = await view(file, cdOffset, cdOffset + cdSize);
  const dec = new TextDecoder();
  const entries = new Map();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CEN) throw new Error("Archivo dañado.");
    const method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true);
    let usize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let local = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 1) {   // ZIP64 sizes and offset
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (local === 0xffffffff) { local = Number(cd.getBigUint64(q, true)); q += 8; }
      }
      x += 4 + len;
    }
    entries.set(name, { method, size: csize, local });
    p = xEnd + commentLen;
  }

  async function slice(name, type) {
    const en = entries.get(name);
    if (!en) throw new Error(`Falta ${name} en el archivo.`);
    if (en.method !== 0) throw new Error("El archivo fue comprimido de nuevo: expórtalo otra vez desde RefPad.");
    const h = await view(file, en.local, en.local + 30);
    if (h.getUint32(0, true) !== LOC) throw new Error("Archivo dañado.");
    const start = en.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    return file.slice(start, start + en.size, type);
  }

  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    blob: slice,
    text: async (name) => (await slice(name, "application/json")).text(),
  };
}
