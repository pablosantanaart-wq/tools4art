// RefPad for iPhone: gesture practice and a page viewer for the books exported from RefPad on the PC.
// Works offline; books and photos are kept on the phone only (see db.js). No network requests at all.
import { readZip } from "./zip.js";
import * as db from "./db.js";

const $ = (s) => document.querySelector(s);
const PRESETS = [30, 45, 60, 120, 180, 300, 600];
const RELAX = 0, MIN_SEC = 5, MAX_SEC = 3 * 3600;
const PAGE_SIDE = 2048, THUMB_SIDE = 360;

// Everything that is remembered (in the phone's database).
const S = {
  books: [],      // {id, title, pages, sizes, lastPage}
  pics: [],       // {id, title, w, h}
  practice: [],   // poses: [bookId, page] or [pictureId]
  index: 0,
  interval: 60, flip: false, gray: false, chime: true, shuffle: false, memory: false,
  imported: "",
};

// ------------------------------------------------------------------ small helpers
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const n4 = (i) => String(i + 1).padStart(4, "0");
const pageKey = (id, page, thumb) => `${id}/${thumb ? "t" : ""}${n4(page)}.jpg`;
const picKey = (id, thumb) => `pics/${thumb ? "t" : ""}${id}.jpg`;
const poseKey = (pose, thumb) => (pose.length === 2 ? pageKey(pose[0], pose[1], thumb) : picKey(pose[0], thumb));
const samePose = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

function timeLabel(sec) {
  if (sec === RELAX) return "Relax";
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return s ? `${m} min ${s} s` : `${m} min`;
}

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
                   : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A time written freely -> seconds (null if it can't be read). A plain number is minutes, like on the PC. */
export function parseDuration(text) {
  const t = String(text || "").trim().toLowerCase().replace(",", ".");
  if (["relax", "0", "no", "∞"].includes(t)) return RELAX;
  let sec;
  let m = t.match(/^(\d+):([0-5]?\d)$/);
  if (m) sec = +m[1] * 60 + +m[2];
  else if (/^\d+(\.\d+)?$/.test(t)) sec = Math.round(parseFloat(t) * 60);
  else {
    m = t.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|horas?|hours?))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutos?|minutes?))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|seg|segs|segundos?|sec|secs|seconds?))?$/);
    if (!t || !m || !(m[1] || m[2] || m[3])) return null;
    sec = Math.round((parseFloat(m[1] || 0) * 3600) + (parseFloat(m[2] || 0) * 60) + parseFloat(m[3] || 0));
  }
  return sec >= MIN_SEC && sec <= MAX_SEC ? sec : null;
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

let toastTimer;
function toast(text, ms = 3600) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function busy(text, frac) {
  $("#busy").hidden = false;
  $("#busy-text").textContent = text;
  $("#busy-bar").style.width = `${Math.round((frac || 0) * 100)}%`;
}
const idle = () => { $("#busy").hidden = true; };

let saveTimer;
function save(now = false) {
  clearTimeout(saveTimer);
  const write = () => db.putMeta("state", JSON.parse(JSON.stringify(S))).catch(() => toast("No se pudo guardar"));
  if (now) return write();
  saveTimer = setTimeout(write, 400);
}

// Picture URLs made from the stored bytes, the most recent ones kept.
const urls = new Map();
async function urlFor(key) {
  if (urls.has(key)) {
    const u = urls.get(key);
    urls.delete(key);
    urls.set(key, u);
    return u;
  }
  const blob = await db.getFile(key);
  if (!blob) return "";
  const u = URL.createObjectURL(blob);
  urls.set(key, u);
  while (urls.size > 120) {
    const [k, v] = urls.entries().next().value;
    urls.delete(k);
    URL.revokeObjectURL(v);
  }
  return u;
}
function forgetUrls(prefix) {
  for (const [k, v] of [...urls]) if (k.startsWith(prefix)) { urls.delete(k); URL.revokeObjectURL(v); }
}

// ------------------------------------------------------------------ collections: a book, or "pics" (all photos)
function collection(id) {
  if (id === "pics") {
    return { id, title: "Fotos", count: S.pics.length, isPics: true,
             key: (i, t) => picKey(S.pics[i].id, t), pose: (i) => [S.pics[i].id],
             owns: (p) => p.length === 1 && S.pics.some((x) => x.id === p[0]) };
  }
  const b = S.books.find((x) => x.id === id);
  if (!b) return null;
  return { id, title: b.title, count: b.pages, book: b,
           key: (i, t) => pageKey(id, i, t), pose: (i) => [id, i], owns: (p) => p.length === 2 && p[0] === id };
}
const inPractice = (col) => S.practice.some(col.owns);

/** Adds every pose of a collection that isn't in the list yet; `lead` (a pose) comes first. Returns its index. */
function addToPractice(col, lead = null) {
  const have = new Set(S.practice.filter(col.owns).map((p) => p.join("|")));
  let poses = [];
  for (let i = 0; i < col.count; i++) {
    const p = col.pose(i);
    if (!have.has(p.join("|"))) poses.push(p);
  }
  if (S.shuffle) {
    shuffle(poses);
    if (lead) {
      const at = poses.findIndex((p) => samePose(p, lead));
      if (at > 0) poses.unshift(poses.splice(at, 1)[0]);
    }
  }
  const first = S.practice.length;
  S.practice.push(...poses);
  save();
  if (!lead) return poses.length ? first : S.practice.findIndex(col.owns);
  return S.practice.findIndex((p) => samePose(p, lead));
}

function removeFromPractice(test) {
  const current = S.practice[S.index];
  const keep = S.practice.filter((p) => !test(p));
  if (keep.length === S.practice.length) return;
  let index = keep.findIndex((p) => samePose(p, current));
  if (index < 0) {
    const later = S.practice.slice(S.index + 1).find((p) => !test(p));
    index = later ? keep.findIndex((p) => samePose(p, later)) : 0;
  }
  S.practice = keep;
  S.index = Math.max(0, index);
  save();
}

// ------------------------------------------------------------------ screens
let screen = "library";
function show(id) {
  for (const s of document.querySelectorAll(".screen")) s.hidden = s.id !== id;
  screen = id;
  if (id !== "practice") pause();
  window.scrollTo(0, 0);
}

function back() {
  if (screen === "reader") return reader.col && !reader.fromPractice ? openBook(reader.col.id) : openLibrary();
  if (screen === "practice" && practiceFrom) return practiceFrom();
  openLibrary();
}

// ------------------------------------------------------------------ library
async function openLibrary() {
  practiceFrom = null;
  show("library");
  const n = S.practice.length;
  $("#btn-practice").disabled = !n;
  $("#btn-practice .t").textContent = n ? `Practicar · ${plural(n, "pose", "poses")} · ${timeLabel(S.interval)}` : "Practicar";
  $("#empty").hidden = S.books.length > 0 || S.pics.length > 0;
  $("#h-books").hidden = !(S.books.length || S.pics.length);
  $("#imported").textContent = S.imported ? `Última importación del PC: ${S.imported.replace("T", " ").slice(0, 16)}` : "";
  const ul = $("#books");
  ul.textContent = "";
  const rows = S.books.map((b) => collection(b.id));
  if (S.pics.length) rows.push(collection("pics"));
  for (const col of rows) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.className = "cover";
    img.alt = "";
    const startAt = col.book ? Math.min(col.book.lastPage || 0, col.count - 1) : 0;
    urlFor(col.key(col.book ? 0 : 0, true)).then((u) => { img.src = u; });
    const text = document.createElement("div");
    text.style.minWidth = "0";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = col.title;
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = col.isPics ? plural(col.count, "foto", "fotos") : `${col.count} páginas`
      + (col.book && startAt ? ` · ibas en la ${startAt + 1}` : "");
    if (inPractice(col)) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = " · en práctica";
      sub.append(tag);
    }
    text.append(name, sub);
    li.append(img, text);
    li.onclick = () => openBook(col.id);
    ul.append(li);
  }
  try {
    const e = await navigator.storage?.estimate?.();
    $("#storage").textContent = e && e.usage ? `${Math.round(e.usage / 1e6).toLocaleString("es")} MB` : "";
  } catch { /* not available */ }
}

// ------------------------------------------------------------------ one book (or the photos): every page
let current = null;
let observer = null;
function openBook(id) {
  const col = collection(id);
  if (!col || !col.count) return openLibrary();
  current = col;
  show("book");
  $("#book-title").textContent = col.title;
  $("#book-sub").textContent = col.isPics ? plural(col.count, "foto", "fotos") : `${col.count} páginas`;
  const on = inPractice(col);
  $("#book-toggle").textContent = on ? "Quitar de la práctica" : "Añadir a la práctica";
  $("#book-practise").textContent = col.isPics ? "Practicar las fotos" : "Practicar este libro";
  $("#book-delete").textContent = col.isPics ? "Borrar todas las fotos del iPhone" : "Borrar este libro del iPhone";
  const grid = $("#grid");
  grid.textContent = "";
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const cell = en.target;
      observer.unobserve(cell);
      urlFor(col.key(+cell.dataset.i, true)).then((u) => { if (u) cell.querySelector("img").src = u; });
    }
  }, { rootMargin: "600px 0px" });
  const inList = new Set(S.practice.filter(col.owns).map((p) => p.join("|")));
  const frag = document.createDocumentFragment();
  for (let i = 0; i < col.count; i++) {
    const cell = document.createElement("div");
    cell.className = "cell" + (inList.has(col.pose(i).join("|")) ? " on" : "");
    cell.dataset.i = i;
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    const num = document.createElement("span");
    num.textContent = i + 1;
    cell.append(img, num);
    cell.onclick = () => openReader(col.id, i);
    frag.append(cell);
    observer.observe(cell);
  }
  grid.append(frag);
}

async function deleteCurrent() {
  const col = current;
  if (!col) return;
  const what = col.isPics ? `las ${col.count} fotos` : `“${col.title}”`;
  if (!confirm(`¿Borrar ${what} de este iPhone? En tu PC no se toca nada.`)) return;
  busy("Borrando…", 0.5);
  try {
    if (col.isPics) {
      const ids = S.pics.map((p) => p.id);
      removeFromPractice(col.owns);
      await db.deleteKeys(ids.flatMap((id) => [picKey(id, false), picKey(id, true)]));
      forgetUrls("pics/");
      S.pics = [];
    } else {
      removeFromPractice(col.owns);
      await db.deletePrefix(col.id + "/");
      forgetUrls(col.id + "/");
      S.books = S.books.filter((b) => b.id !== col.id);
    }
    await save(true);
    toast(`Borrado: ${col.title}`);
  } finally {
    idle();
  }
  openLibrary();
}

// ------------------------------------------------------------------ zoom, pan and swipe on a picture
class Zoomer {
  constructor(box, target, { onSwipe, onTap }) {
    Object.assign(this, { box, target, onSwipe, onTap, s: 1, x: 0, y: 0, pts: new Map(), start: null, pinch: null });
    box.addEventListener("pointerdown", (e) => this.down(e));
    box.addEventListener("pointermove", (e) => this.move(e));
    box.addEventListener("pointerup", (e) => this.up(e));
    box.addEventListener("pointercancel", (e) => { this.pts.delete(e.pointerId); this.start = null; this.pinch = null; });
    box.addEventListener("wheel", (e) => {   // trackpad or mouse (iPad, or testing on a computer)
      e.preventDefault();
      this.zoomAt(e.clientX, e.clientY, this.s * Math.exp(-e.deltaY / 300));
    }, { passive: false });
    box.addEventListener("gesturestart", (e) => e.preventDefault());   // Safari's own pinch: we do it ourselves
  }
  center() { const r = this.box.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  apply() { this.target.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.s})`; }
  clamp() {
    const mx = ((this.s - 1) * this.box.clientWidth) / 2, my = ((this.s - 1) * this.box.clientHeight) / 2;
    this.x = Math.max(-mx, Math.min(mx, this.x));
    this.y = Math.max(-my, Math.min(my, this.y));
  }
  reset(animate = false) {
    this.s = 1; this.x = 0; this.y = 0;
    if (animate) this.animate();
    this.apply();
  }
  animate() { this.target.classList.add("anim"); setTimeout(() => this.target.classList.remove("anim"), 230); }
  zoomAt(cx, cy, scale, from = { s: this.s, x: this.x, y: this.y }) {
    const c = this.center();
    const px = (cx - c.x - from.x) / from.s, py = (cy - c.y - from.y) / from.s;
    this.s = Math.max(1, Math.min(8, scale));
    this.x = cx - c.x - px * this.s;
    this.y = cy - c.y - py * this.s;
    if (this.s <= 1.001) { this.s = 1; this.x = 0; this.y = 0; }
    this.clamp();
    this.apply();
  }
  down(e) {
    try { this.box.setPointerCapture(e.pointerId); } catch { /* not every pointer can be captured */ }
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pts.size === 1) {
      this.start = { x: e.clientX, y: e.clientY, t: performance.now(), ox: this.x, oy: this.y };
      this.moved = false;
    } else if (this.pts.size === 2) {
      const [a, b] = [...this.pts.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
                     from: { s: this.s, x: this.x, y: this.y } };
      this.moved = true;
    }
  }
  move(e) {
    if (!this.pts.has(e.pointerId)) return;
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pts.size >= 2 && this.pinch) {
      const [a, b] = [...this.pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const f = this.pinch.from;
      this.zoomAt(this.pinch.mid.x, this.pinch.mid.y, (f.s * d) / this.pinch.d, f);
      this.x += mid.x - this.pinch.mid.x;
      this.y += mid.y - this.pinch.mid.y;
      this.clamp();
      this.apply();
    } else if (this.start) {
      const dx = e.clientX - this.start.x, dy = e.clientY - this.start.y;
      if (Math.hypot(dx, dy) > 10) this.moved = true;
      if (this.s > 1) {
        this.x = this.start.ox + dx;
        this.y = this.start.oy + dy;
        this.clamp();
        this.apply();
      }
    }
  }
  up(e) {
    this.pts.delete(e.pointerId);
    if (this.pts.size === 1) {   // one finger lifted from a pinch: keep panning with the other
      const r = [...this.pts.values()][0];
      this.start = { x: r.x, y: r.y, t: 0, ox: this.x, oy: this.y };
      this.pinch = null;
      return;
    }
    if (this.pts.size) return;
    this.pinch = null;
    const st = this.start;
    this.start = null;
    if (!st) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y, dt = performance.now() - st.t;
    if (this.s <= 1.01 && st.t && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3 && dt < 800) {
      this.onSwipe?.(dx < 0 ? 1 : -1);
      return;
    }
    if (this.moved || !st.t) return;
    const now = performance.now();
    if (this.lastTap && now - this.lastTap.t < 300 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 40) {
      clearTimeout(this.tapTimer);
      this.lastTap = null;
      this.animate();
      if (this.s > 1.01) this.reset();
      else this.zoomAt(e.clientX, e.clientY, 2.5);
    } else {
      this.lastTap = { t: now, x: e.clientX, y: e.clientY };
      this.tapTimer = setTimeout(() => { this.lastTap = null; this.onTap?.(); }, 300);
    }
  }
}

async function showPicture(img, key, preload = []) {
  const u = await urlFor(key);
  if (img.dataset.key !== key) {
    img.dataset.key = key;
    img.src = u;
  }
  for (const k of preload) urlFor(k).then((p) => { if (p) { const im = new Image(); im.src = p; } });
}

// ------------------------------------------------------------------ reader: one page at a time
const reader = { col: null, i: 0, fromPractice: false };
let readerZoom;
function openReader(id, i) {
  reader.col = collection(id);
  reader.i = i;
  reader.fromPractice = false;
  show("reader");
  $("#r-delete").hidden = !reader.col.isPics;
  $("#reader").classList.remove("ui-off");
  showReaderPage();
}

function showReaderPage() {
  const { col } = reader;
  if (!col || !col.count) return openLibrary();
  reader.i = Math.max(0, Math.min(col.count - 1, reader.i));
  const i = reader.i;
  $("#r-count").textContent = `${i + 1} / ${col.count}`;
  readerZoom.reset();
  showPicture($("#r-img"), col.key(i, false),
              [i + 1, i - 1].filter((n) => n >= 0 && n < col.count).map((n) => col.key(n, false)));
  if (col.book && col.book.lastPage !== i) {
    col.book.lastPage = i;
    save();
  }
}

function readerStep(d) {
  const n = reader.i + d;
  if (n < 0 || n >= reader.col.count) return;
  reader.i = n;
  showReaderPage();
}

function practiseFromHere() {
  const { col, i } = reader;
  const lead = col.pose(i);
  let at = S.practice.findIndex((p) => samePose(p, lead));
  if (at < 0) at = addToPractice(col, lead);
  S.index = Math.max(0, at);
  save();
  openPractice(() => openReader(col.id, reader.i));
}

async function deleteReaderPhoto() {
  const pic = S.pics[reader.i];
  if (!pic || !confirm("¿Borrar esta foto de este iPhone?")) return;
  removeFromPractice((p) => p.length === 1 && p[0] === pic.id);
  await db.deleteKeys([picKey(pic.id, false), picKey(pic.id, true)]);
  forgetUrls(`pics/${pic.id}`);
  forgetUrls(`pics/t${pic.id}`);
  S.pics.splice(reader.i, 1);
  await save(true);
  if (!S.pics.length) return openLibrary();
  reader.col = collection("pics");
  showReaderPage();
}

// ------------------------------------------------------------------ practice
const T = { running: false, remaining: 0, last: 0, phase: "look", timer: 0 };
let practiceZoom;
let practiceFrom = null;
const isRelax = () => S.interval === RELAX;

function openPractice(from = null) {
  if (!S.practice.length) return toast("Añade un libro o fotos a la práctica primero");
  practiceFrom = from;
  show("practice");
  $("#practice").classList.remove("ui-off");
  T.phase = "look";
  restartPose();
  showPose();
}

function restartPose() {
  T.remaining = isRelax() ? 0 : S.interval * 1000;
  T.last = performance.now();
  paint();
}

function showPose() {
  const n = S.practice.length;
  if (!n) return back();
  S.index = ((S.index % n) + n) % n;
  const pose = S.practice[S.index];
  const img = $("#p-img");
  img.classList.toggle("flip", S.flip);
  img.classList.toggle("gray", S.gray);
  img.classList.toggle("gone", T.phase === "draw");
  $("#p-memory").hidden = T.phase !== "draw";
  practiceZoom.reset();
  showPicture(img, poseKey(pose, false), [poseKey(S.practice[(S.index + 1) % n], false)]);
  paint();
}

function step(d, auto = false) {
  if (!S.practice.length) return;
  T.phase = "look";
  S.index += d;
  restartPose();
  showPose();
  save();
  if (auto && S.chime) chime();
}

function paint() {
  const n = S.practice.length;
  const relax = isRelax();
  const shown = relax ? -T.remaining : T.remaining;
  const text = n ? clock(shown) : "–:––";
  $("#p-clock").textContent = text;
  $("#p-mini").textContent = text;
  $("#p-count").textContent = n ? `${relax ? "Relax · " : ""}${T.phase === "draw" ? "de memoria · " : ""}${S.index % n + 1} de ${n}` : "";
  $("#p-time-t").textContent = timeLabel(S.interval);
  $("#p-progress").style.width = relax ? "0" : `${Math.min(100, Math.max(0, (1 - T.remaining / (S.interval * 1000)) * 100))}%`;
  $(".progress").classList.toggle("paused", !T.running);
  $("#p-play-path").setAttribute("d", T.running ? "M6 19h4V5H6v14zm8-14v14h4V5h-4z" : "M8 5v14l11-7z");
  $("#p-flip").classList.toggle("on", S.flip);
  $("#p-gray").classList.toggle("on", S.gray);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(1000, now - T.last);   // after the phone slept, don't skip poses
  T.last = now;
  T.remaining -= dt;
  if (!isRelax() && T.remaining <= 0) {
    if (S.memory && T.phase === "look") {
      T.phase = "draw";                       // hide the pose: draw it from memory, for the same time
      T.remaining = S.interval * 1000;
      if (S.chime) chime();
      showPose();
    } else {
      step(1, true);
    }
  }
  paint();
}

function play() {
  if (T.running || !S.practice.length) return;
  unlockAudio();
  T.running = true;
  T.last = performance.now();
  T.timer = setInterval(tick, 100);
  keepAwake(true);
  paint();
}

function pause() {
  if (!T.running) return;
  tick();
  T.running = false;
  clearInterval(T.timer);
  keepAwake(false);
  paint();
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}

let audio = null;
function unlockAudio() {   // iOS only lets a page make sound after a tap
  try {
    if (!audio) { const A = window.AudioContext || window.webkitAudioContext; if (A) audio = new A(); }
    if (audio && audio.state === "suspended") audio.resume();
  } catch { audio = null; }
}

function chime() {
  if (!audio) return;
  const t = audio.currentTime + 0.02;
  for (const [freq, at] of [[880, 0], [1318.5, 0.12]]) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(0.3, t + at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.7);
    o.connect(g).connect(audio.destination);
    o.start(t + at);
    o.stop(t + at + 0.75);
  }
}

// ------------------------------------------------------------------ time per pose and options
function openSheet() {
  const chips = $("#chips");
  chips.textContent = "";
  const options = [RELAX, ...new Set([...PRESETS, S.interval].filter((s) => s !== RELAX))].sort((a, b) => (a === RELAX ? -1 : b === RELAX ? 1 : a - b));
  for (const sec of options) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = sec === RELAX ? "Relax (sin timer)" : timeLabel(sec);
    b.classList.toggle("on", sec === S.interval);
    b.onclick = () => { setInterval_(sec); openSheet(); };
    chips.append(b);
  }
  $("#custom-err").hidden = true;
  $("#opt-chime").checked = S.chime;
  $("#opt-memory").checked = S.memory;
  $("#opt-shuffle").checked = S.shuffle;
  $("#sheet").hidden = false;
}

function setInterval_(sec) {
  S.interval = sec;
  T.phase = "look";
  restartPose();
  showPose();
  save();
}

function shuffleNow() {
  if (S.practice.length < 2) return;
  const cur = S.practice[S.index];
  const rest = S.practice.filter((p, i) => i !== S.index);
  S.practice = [cur, ...shuffle(rest)];
  S.index = 0;
  save();
  paint();
  toast("Poses barajadas");
}

// ------------------------------------------------------------------ importing the file from the PC
export async function importPack(file) {
  busy("Abriendo el archivo…", 0);
  try {
    const zip = await readZip(file);
    if (!zip.has("refpad-pack.json")) throw new Error("Este .zip no es una exportación de RefPad (Export to iPhone).");
    const pack = JSON.parse(await zip.text("refpad-pack.json"));
    if (pack.format !== "refpad-pack") throw new Error("Este archivo no es de RefPad.");
    if ((pack.version || 1) > 1) throw new Error("Este archivo es de una versión más nueva de RefPad.");
    const books = (pack.books || []).filter((b) => b && typeof b.id === "string" && b.pages > 0);
    const pics = (pack.pictures || []).filter((p) => p && typeof p.id === "string");
    const keys = [];
    for (const b of books) for (let i = 0; i < b.pages; i++) keys.push(pageKey(b.id, i, false), pageKey(b.id, i, true));
    for (const p of pics) keys.push(picKey(p.id, false), picKey(p.id, true));
    try { await navigator.storage?.persist?.(); } catch { /* the phone decides */ }
    for (const b of books) { await db.deletePrefix(b.id + "/"); forgetUrls(b.id + "/"); }
    forgetUrls("pics/");
    let batch = [], done = 0;
    for (const key of keys) {
      batch.push([key, await (await zip.blob(key, "image/jpeg")).arrayBuffer(), "image/jpeg"]);
      done++;
      if (batch.length >= 16) { await db.putFiles(batch); batch = []; }
      if (done % 8 === 0 || done === keys.length) busy(`Guardando en el iPhone… ${Math.round((done / keys.length) * 100)} %`, done / keys.length);
    }
    if (batch.length) await db.putFiles(batch);

    for (const b of books) {
      const nb = { id: b.id, title: String(b.title || "Libro"), pages: b.pages, sizes: b.sizes || [],
                   lastPage: Math.max(0, Math.min(b.pages - 1, b.last_page | 0)) };
      const at = S.books.findIndex((x) => x.id === b.id);
      if (at >= 0) S.books[at] = nb; else S.books.push(nb);
    }
    for (const p of pics) {
      const np = { id: p.id, title: String(p.title || "Foto"), w: p.w | 0, h: p.h | 0 };
      const at = S.pics.findIndex((x) => x.id === p.id);
      if (at >= 0) S.pics[at] = np; else S.pics.push(np);
    }
    const valid = (pose) => Array.isArray(pose) && (pose.length === 2
      ? S.books.some((b) => b.id === pose[0] && pose[1] >= 0 && pose[1] < b.pages)
      : S.pics.some((x) => x.id === pose[0]));
    const order = (pack.practice || []).filter(valid);
    if (order.length) {             // the practice list becomes the one on the PC (same order and pose)
      S.practice = order;
      S.index = Math.max(0, Math.min(order.length - 1, pack.practice_index | 0));
    }
    const st = pack.settings || {};
    if (Number.isInteger(st.interval) && (st.interval === RELAX || (st.interval >= MIN_SEC && st.interval <= MAX_SEC))) S.interval = st.interval;
    for (const k of ["flip", "gray", "chime", "shuffle"]) if (typeof st[k] === "boolean") S[k] = st[k];
    S.imported = String(pack.created || new Date().toISOString());
    await save(true);
    idle();
    const pages = books.reduce((a, b) => a + b.pages, 0);
    toast(`Listo: ${plural(books.length, "libro", "libros")} (${pages} páginas)` + (pics.length ? `, ${plural(pics.length, "foto", "fotos")}` : "")
          + (order.length ? " · práctica igual que en el PC" : ""), 5000);
    openLibrary();
  } catch (e) {
    idle();
    const full = e && (e.name === "QuotaExceededError" || /quota/i.test(e.message || ""));
    toast(full ? "No hay espacio suficiente en el iPhone para este archivo. Exporta menos libros." : (e.message || "No se pudo importar"), 6000);
    openLibrary();
  }
}

// ------------------------------------------------------------------ adding photos from the iPhone
async function decode(file) {
  try { return await createImageBitmap(file); } catch { /* older iOS: use an <img> */ }
  const u = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = u;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(u);
  }
}

function jpeg(src, side, quality) {
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const k = Math.min(1, side / Math.max(w0, h0));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w0 * k));
  c.height = Math.max(1, Math.round(h0 * k));
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res({ blob: b, w: c.width, h: c.height }) : rej(new Error("jpeg"))), "image/jpeg", quality));
}

async function addPhotos(files) {
  if (!files.length) return;
  const added = [];
  let failed = 0;
  try {
    for (const [n, f] of [...files].entries()) {
      busy(`Añadiendo fotos… ${n + 1} de ${files.length}`, n / files.length);
      try {
        const src = await decode(f);
        const full = await jpeg(src, PAGE_SIDE, 0.86);
        const thumb = await jpeg(src, THUMB_SIDE, 0.78);
        src.close?.();
        const id = "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        await db.putFiles([[picKey(id, false), await full.blob.arrayBuffer(), "image/jpeg"],
                           [picKey(id, true), await thumb.blob.arrayBuffer(), "image/jpeg"]]);
        S.pics.push({ id, title: (f.name || "Foto").replace(/\.[^.]+$/, ""), w: full.w, h: full.h });
        added.push([id]);
      } catch (e) {
        if (e && e.name === "QuotaExceededError") throw e;
        failed++;
      }
    }
  } catch (e) {
    toast("No hay espacio suficiente en el iPhone", 5000);
  } finally {
    idle();
  }
  if (S.shuffle) shuffle(added);
  const wasEmpty = !S.practice.length;
  S.practice.push(...added);
  if (wasEmpty) S.index = 0;
  await save(true);
  if (added.length) toast(`${plural(added.length, "foto añadida", "fotos añadidas")} a la práctica` + (failed ? ` · ${failed} no se pudieron leer` : ""));
  openLibrary();
}

// ------------------------------------------------------------------ start
function sanitize(v) {
  if (!v || typeof v !== "object") return {};
  const out = {};
  if (Array.isArray(v.books)) out.books = v.books.filter((b) => b && typeof b.id === "string" && b.pages > 0);
  if (Array.isArray(v.pics)) out.pics = v.pics.filter((p) => p && typeof p.id === "string");
  if (Array.isArray(v.practice)) out.practice = v.practice.filter((p) => Array.isArray(p) && (p.length === 1 || p.length === 2));
  if (Number.isInteger(v.index)) out.index = Math.max(0, v.index);
  if (Number.isInteger(v.interval) && (v.interval === RELAX || (v.interval >= MIN_SEC && v.interval <= MAX_SEC))) out.interval = v.interval;
  for (const k of ["flip", "gray", "chime", "shuffle", "memory"]) if (typeof v[k] === "boolean") out[k] = v[k];
  if (typeof v.imported === "string") out.imported = v.imported;
  return out;
}

function bind() {
  for (const b of document.querySelectorAll("[data-back]")) b.onclick = back;
  $("#btn-practice").onclick = () => openPractice(null);
  $("#in-pack").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importPack(f); };
  $("#in-photos").onchange = (e) => { const fs = [...e.target.files]; e.target.value = ""; addPhotos(fs); };

  $("#book-toggle").onclick = () => {
    if (inPractice(current)) removeFromPractice(current.owns); else addToPractice(current);
    openBook(current.id);
  };
  $("#book-practise").onclick = () => {
    const col = current;
    let at = S.practice.findIndex(col.owns);
    if (at < 0) at = addToPractice(col);
    S.index = Math.max(0, at);
    save();
    openPractice(() => openBook(col.id));
  };
  $("#book-delete").onclick = deleteCurrent;

  readerZoom = new Zoomer($("#r-stage"), $("#r-zoom"), {
    onSwipe: (d) => readerStep(d),
    onTap: () => $("#reader").classList.toggle("ui-off"),
  });
  $("#r-prev").onclick = () => readerStep(-1);
  $("#r-next").onclick = () => readerStep(1);
  $("#r-practise").onclick = practiseFromHere;
  $("#r-delete").onclick = deleteReaderPhoto;

  practiceZoom = new Zoomer($("#p-stage"), $("#p-zoom"), {
    onSwipe: (d) => step(d),
    onTap: () => $("#practice").classList.toggle("ui-off"),
  });
  $("#p-play").onclick = () => (T.running ? pause() : play());
  $("#p-prev").onclick = () => step(-1);
  $("#p-next").onclick = () => step(1);
  $("#p-restart").onclick = () => { T.phase = "look"; restartPose(); showPose(); };
  $("#p-flip").onclick = () => { S.flip = !S.flip; showPose(); save(); };
  $("#p-gray").onclick = () => { S.gray = !S.gray; showPose(); save(); };
  $("#p-time").onclick = openSheet;

  $("#sheet").onclick = (e) => { if (e.target.id === "sheet") $("#sheet").hidden = true; };
  $("#sheet-done").onclick = () => { $("#sheet").hidden = true; };
  $("#custom-form").onsubmit = (e) => {
    e.preventDefault();
    const sec = parseDuration($("#custom").value);
    if (sec === null) { $("#custom-err").hidden = false; return; }
    $("#custom").value = "";
    $("#custom").blur();
    setInterval_(sec);
    openSheet();
  };
  $("#opt-chime").onchange = (e) => { S.chime = e.target.checked; if (S.chime) { unlockAudio(); chime(); } save(); };
  $("#opt-memory").onchange = (e) => { S.memory = e.target.checked; if (!S.memory && T.phase === "draw") { T.phase = "look"; showPose(); } save(); };
  $("#opt-shuffle").onchange = (e) => { S.shuffle = e.target.checked; save(); };
  $("#btn-shuffle").onclick = shuffleNow;

  document.addEventListener("visibilitychange", () => { if (document.hidden) { pause(); save(true); } });
  document.addEventListener("keydown", (e) => {   // a keyboard on an iPad (or testing on a computer)
    if (e.target.tagName === "INPUT") return;
    if (screen === "practice") {
      if (e.key === " ") { e.preventDefault(); T.running ? pause() : play(); }
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "h" || e.key === "H") $("#p-flip").click();
      else if (e.key === "g" || e.key === "G") $("#p-gray").click();
      else if (e.key === "Escape") back();
    } else if (screen === "reader") {
      if (e.key === "ArrowRight") readerStep(1);
      else if (e.key === "ArrowLeft") readerStep(-1);
      else if (e.key === "Escape") back();
    }
  });
}

async function start() {
  bind();
  const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  $("#install").hidden = standalone || !ios;
  try { Object.assign(S, sanitize(await db.getMeta("state"))); } catch { toast("No se pudo leer lo guardado"); }
  openLibrary();
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  if ("serviceWorker" in navigator && (location.protocol === "https:" || local)) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

window.RefPad = { importPack, parseDuration, state: S };   // handy for checking things from the console
start();
