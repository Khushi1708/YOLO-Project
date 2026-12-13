/**
 * Records what the detector actually did so the dashboard can show real numbers.
 *
 * What is stored (only in this browser, via localStorage): per session, the mode, the source name
 * (“Webcam” or the video file’s name), start and end time, frame count, detection counts per class,
 * summed confidence and speed. Frames, images and video are never stored.
 *
 * Live sessions write a heartbeat every couple of seconds, so a dashboard open in another tab can
 * show “active now”. A heartbeat older than STALE_MS is ignored (the tab closed or crashed).
 */

const SESSIONS_KEY = "yolovision.sessions.v1";
const ACTIVE_KEY = "yolovision.active.v1";
const MODES = new Set(["webcam", "video", "image"]);
export const MAX_SESSIONS = 200;
export const BEAT_MS = 2000;
export const STALE_MS = 6000;

/** localStorage when it works; otherwise a memory-only stand-in so the app keeps running. */
export function safeStorage() {
  try {
    const k = "yolovision.probe";
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return { persistent: true, getItem: (k2) => localStorage.getItem(k2), setItem: (k2, v) => localStorage.setItem(k2, v), removeItem: (k2) => localStorage.removeItem(k2) };
  } catch {
    const mem = new Map();
    return { persistent: false, getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => void mem.set(k, String(v)), removeItem: (k) => void mem.delete(k) };
  }
}

const MAX_TIME = 8.64e15;   // the largest millisecond timestamp a JS Date can hold
const int = (v, max = MAX_TIME) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : null);

/** Validate one stored session. Returns a clean copy, or null if it is unusable (corrupt data never reaches the UI). */
export function sanitizeSession(r) {
  if (!r || typeof r !== "object") return null;
  const startedAt = int(r.startedAt), endedAt = int(r.endedAt), frames = int(r.frames), detections = int(r.detections);
  const fpsN = int(r.fpsN), fpsMs = int(r.fpsMs), peak = int(r.peak);
  if ([startedAt, endedAt, frames, detections, fpsN, fpsMs, peak].some((v) => v === null) || endedAt < startedAt) return null;
  if (typeof r.id !== "string" || !r.id || !MODES.has(r.mode)) return null;
  if (!Number.isFinite(r.confSum) || r.confSum < 0) return null;
  const classes = {};
  if (r.classes && typeof r.classes === "object") {
    for (const [name, n] of Object.entries(r.classes).slice(0, 500)) {
      const c = int(n);
      if (c !== null && c > 0) classes[String(name).slice(0, 60)] = c;
    }
  }
  return {
    id: r.id.slice(0, 40), mode: r.mode, source: typeof r.source === "string" ? r.source.slice(0, 120) : "",
    startedAt, endedAt, frames, detections, fpsN, fpsMs, peak, classes,
    confSum: Math.min(r.confSum, detections),   // a score is at most 1
    unique: int(r.unique) ?? 0,                 // objects counted once each (only when tracking was on)
  };
}

export class Activity {
  /**
   * @param {{ storage?: object, now?: () => number, newId?: () => string, isEnabled?: () => boolean, listen?: boolean }} [opts]
   */
  constructor({ storage = safeStorage(), now = () => Date.now(), newId, isEnabled = () => true, listen = true } = {}) {
    this.storage = storage;
    this.now = now;
    this.newId = newId || (() => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
    this.isEnabled = isEnabled;
    this.cur = null;
    this._lastBeat = 0;
    this._timer = 0;
    this._subs = new Set();
    if (listen && typeof globalThis.addEventListener === "function") {
      globalThis.addEventListener("storage", (e) => { if (!e.key || e.key === SESSIONS_KEY || e.key === ACTIVE_KEY) this._emit(); });
    }
  }

  /** False when the browser blocks storage: data then lives only until this tab closes. */
  get persistent() { return this.storage.persistent !== false; }
  get isRecording() { return this.cur !== null; }

  _read(key) { try { return JSON.parse(this.storage.getItem(key)); } catch { return null; } }
  _write(key, value) { try { this.storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }

  /** All saved sessions, oldest first. */
  sessions() {
    const raw = this._read(SESSIONS_KEY);
    return Array.isArray(raw) ? raw.map(sanitizeSession).filter(Boolean) : [];
  }

  /** Sessions that are running right now in any open tab of this site. */
  active() {
    const map = this._read(ACTIVE_KEY);
    if (!map || typeof map !== "object") return [];
    const t = this.now();
    return Object.values(map).filter((a) => a && typeof a.id === "string" && Number.isFinite(a.beat) && t - a.beat <= STALE_MS && a.beat <= t + STALE_MS)
      .map((a) => ({ id: a.id, mode: MODES.has(a.mode) ? a.mode : "webcam", source: String(a.source || "").slice(0, 120), startedAt: a.startedAt, fps: Number.isFinite(a.fps) ? a.fps : null, detections: Number.isFinite(a.detections) ? a.detections : 0 }));
  }

  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
  _emit() { this._subs.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }

  /** Start recording a session. Returns false (and records nothing) when recording is switched off. */
  begin({ mode, source }) {
    this.end();
    if (!this.isEnabled()) return false;
    const t = this.now();
    this.cur = { id: this.newId(), mode: MODES.has(mode) ? mode : "webcam", source: String(source || "").slice(0, 120), startedAt: t, frames: 0, detections: 0, confSum: 0, classes: {}, peak: 0, fpsN: 0, fpsMs: 0, unique: 0 };
    this._beat(true);
    this._timer = setInterval(() => this._beat(true), BEAT_MS);
    this._emit();
    return true;
  }

  /**
   * Add one processed frame.
   * @param {{cls:number, score:number}[]} dets  detections that were shown (after class filtering)
   * @param {string[]} names  class names of the loaded model
   * @param {number|null} dtMs  time since the previous result, or null for the first result after a start/resume
   */
  record(dets, names, dtMs) {
    const c = this.cur;
    if (!c) return;
    c.frames++;
    if (dtMs > 0 && dtMs < 5000) { c.fpsN++; c.fpsMs += dtMs; }
    if (dets.length > c.peak) c.peak = dets.length;
    for (const d of dets) {
      c.detections++;
      c.confSum += d.score;
      const name = String((names && names[d.cls]) ?? `class ${d.cls}`).slice(0, 60);
      c.classes[name] = (c.classes[name] || 0) + 1;
    }
    this._beat(false);
  }

  /** Number of unique tracked objects so far in this session (0 when tracking is off). */
  setUnique(n) { if (this.cur) this.cur.unique = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; }

  _beat(force) {
    const c = this.cur;
    if (!c) return;
    const t = this.now();
    if (!force && t - this._lastBeat < BEAT_MS) return;
    this._lastBeat = t;
    const map = this._read(ACTIVE_KEY);
    const out = {};
    if (map && typeof map === "object") for (const [k, a] of Object.entries(map)) if (a && t - a.beat <= STALE_MS) out[k] = a;   // drop dead sessions
    out[c.id] = { id: c.id, mode: c.mode, source: c.source, startedAt: c.startedAt, beat: t, fps: c.fpsMs > 0 ? (c.fpsN / c.fpsMs) * 1000 : null, detections: c.detections };
    this._write(ACTIVE_KEY, out);
  }

  /** Finish the current session and save it if it processed at least one frame. Safe to call at any time. */
  end() {
    const c = this.cur;
    if (!c) return null;
    clearInterval(this._timer); this._timer = 0;
    this.cur = null;
    const map = this._read(ACTIVE_KEY);
    if (map && typeof map === "object") { delete map[c.id]; if (Object.keys(map).length) this._write(ACTIVE_KEY, map); else this.storage.removeItem(ACTIVE_KEY); }
    let saved = null;
    if (c.frames > 0) {
      saved = sanitizeSession({ ...c, endedAt: this.now(), confSum: Math.round(c.confSum * 1e4) / 1e4 });
      if (saved) {
        // Re-read just before writing so a session another tab saved meanwhile is not overwritten.
        const all = this.sessions();
        all.push(saved);
        this._write(SESSIONS_KEY, all.slice(-MAX_SESSIONS));
      }
    }
    this._emit();
    return saved;
  }

  /** Delete every saved session (a session running right now is unaffected and is saved when it ends). */
  clear() {
    this.storage.removeItem(SESSIONS_KEY);
    this._emit();
  }
}
