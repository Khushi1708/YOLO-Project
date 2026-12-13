import { normalizeBackend } from "../inference/backend.js";

const KEY = "yolovision.settings.v1";

export const DEFAULTS = Object.freeze({
  confidence: 0.65,     // minimum score for a detection to be shown
  iou: 0.45,            // overlap above which two same-class boxes are merged
  intervalMs: 0,        // minimum gap between detections; 0 = as fast as the model allows
  showBoxes: true,
  showLabels: true,
  theme: "dark",        // dark | light | system
  classes: [0],         // selected class indices (person)
  cameraId: "",         // preferred videoinput deviceId ("" = browser default)
  backend: "auto",      // inference backend: auto (WebGPU if usable, else WebAssembly) | webgpu | wasm
  recordActivity: true, // keep per-session summaries (counts only, never frames) for the dashboard
});

const clamp = (v, lo, hi, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

function sanitize(p) {
  const d = DEFAULTS;
  p = p && typeof p === "object" ? p : {};
  return {
    confidence: clamp(p.confidence, 0.05, 0.95, d.confidence),
    iou: clamp(p.iou, 0.1, 0.9, d.iou),
    intervalMs: [0, 100, 200, 500, 1000].includes(p.intervalMs) ? p.intervalMs : d.intervalMs,
    showBoxes: typeof p.showBoxes === "boolean" ? p.showBoxes : d.showBoxes,
    showLabels: typeof p.showLabels === "boolean" ? p.showLabels : d.showLabels,
    theme: ["dark", "light", "system"].includes(p.theme) ? p.theme : d.theme,
    cameraId: typeof p.cameraId === "string" ? p.cameraId.slice(0, 128) : d.cameraId,
    backend: normalizeBackend(p.backend),
    recordActivity: typeof p.recordActivity === "boolean" ? p.recordActivity : d.recordActivity,
    classes: Array.isArray(p.classes) ? [...new Set(p.classes.filter((i) => Number.isInteger(i) && i >= 0))].sort((a, b) => a - b) : [...d.classes],
  };
}

/** Small observable settings store, persisted in localStorage (silently in-memory if storage is blocked). */
export class Store {
  constructor() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* blocked or corrupt: use defaults */ }
    this._state = sanitize(saved);
    this._subs = new Set();
  }
  get() { return this._state; }
  set(patch) {
    this._state = sanitize({ ...this._state, ...patch });
    try { localStorage.setItem(KEY, JSON.stringify(this._state)); } catch { /* storage unavailable */ }
    this._subs.forEach((fn) => fn(this._state));
  }
  reset() { this.set(sanitize(DEFAULTS)); }
  subscribe(fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
}
