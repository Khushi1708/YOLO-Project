import { parseOnnx } from "./onnx-meta.js";
import { validateYoloDetect } from "./model-validator.js";
import { letterbox } from "./core.js";
import { planBackends, normalizeBackend, BACKEND_LABEL } from "./backend.js";

export class ModelError extends Error {}

/**
 * UI-thread handle for the inference worker.
 * Status: idle -> loading -> ready | error.  One detection may be in flight at a time.
 */
export class Engine {
  constructor() {
    this.status = { state: "idle", progress: 0, message: "" };
    this.model = null;           // set when ready: { name, sizeBytes, info, spec, runtime, loadMs }
    this.stats = { frames: 0, inferMs: 0, decodeMs: 0, prepMs: 0 }; // exponential moving averages
    this._listeners = new Set();
    this._worker = null;
    this._pending = null;
    this._nextId = 1;
    this._buf = null;            // recycled input buffer
    this._canvas = null;
    this._ctx = null;
    this._source = null;         // what was last loaded, so reload() can switch backend without asking again
    this._modelBuf = null;       // pristine copy of the model bytes (the worker gets its own copy), used by benchmark()
    this.backendPref = () => "auto"; // set by the app: returns "auto" | "webgpu" | "wasm"
  }

  get ready() { return this.status.state === "ready"; }
  get busy() { return this._pending !== null; }

  onStatus(fn) { this._listeners.add(fn); fn(this.status); return () => this._listeners.delete(fn); }
  _set(status) { this.status = status; this._listeners.forEach((fn) => fn(status)); }

  /** @param {string|File} source  URL of an .onnx file, or a File chosen by the user. */
  async load(source) {
    this.unload();
    this._source = source;
    const t0 = performance.now();
    const name = typeof source === "string" ? source.split("/").pop() : source.name;
    try {
      this._set({ state: "loading", progress: 0, message: "Downloading model" });
      const buffer = typeof source === "string" ? await this._fetch(source) : await source.arrayBuffer();
      const sizeBytes = buffer.byteLength;

      this._set({ state: "loading", progress: 0.9, message: "Checking model format" });
      let info;
      try { info = parseOnnx(buffer); } catch (e) { throw new ModelError(e.message); }
      const check = validateYoloDetect(info);
      if (!check.ok) throw new ModelError(check.errors.join(" "));

      this._set({ state: "loading", progress: 0.95, message: "Starting inference engine" });
      this._modelBuf = buffer;
      const runtime = await this._startBestWorker(buffer, check.spec);

      this._canvas = document.createElement("canvas");
      this._canvas.width = check.spec.inW; this._canvas.height = check.spec.inH;
      this._ctx = this._canvas.getContext("2d", { willReadFrequently: true });
      this._buf = new Float32Array(3 * check.spec.inW * check.spec.inH).buffer;
      this.stats = { frames: 0, inferMs: 0, decodeMs: 0, prepMs: 0 };

      this.model = { name, sizeBytes, info, spec: check.spec, warnings: check.warnings, runtime, loadMs: performance.now() - t0 };
      this._set({ state: "ready", progress: 1, message: "" });
    } catch (err) {
      this.unload();
      this.model = null;
      this._set({ state: "error", progress: 0, message: friendly(err, name) });
      throw err;
    }
  }

  unload() {
    if (this._worker) { this._worker.terminate(); this._worker = null; }
    if (this._pending) { this._pending.reject(new Error("Model unloaded")); this._pending = null; }
    this.model = null;
  }

  async _fetch(url) {
    const res = await fetch(url);
    if (!res.ok) throw new ModelError(`HTTP ${res.status} while fetching ${url}`);
    const total = Number(res.headers.get("content-length")) || 0;
    if (!res.body || !total) return res.arrayBuffer();
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      this._set({ state: "loading", progress: Math.min(0.9, (got / total) * 0.9), message: "Downloading model" });
    }
    const out = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out.buffer;
  }

  /** Re-loads the last model, e.g. after the backend preference changed. */
  reload() {
    if (!this._source) return Promise.reject(new Error("No model has been loaded yet."));
    return this.load(this._source);
  }

  /** The backend preference in effect: ?backend=wasm|webgpu in the address wins over the saved setting. */
  _pref() {
    const q = new URLSearchParams(location.search).get("backend");
    return normalizeBackend(q || this.backendPref());
  }

  /** Tries the backends in order (WebGPU, then WebAssembly) and keeps the first one that loads and passes its warm-up check. */
  async _startBestWorker(buffer, spec) {
    const hasWebGPU = typeof navigator !== "undefined" && !!navigator.gpu;
    const order = planBackends(this._pref(), hasWebGPU);
    let fallbackReason = "";
    for (let i = 0; i < order.length; i++) {
      const last = i === order.length - 1;
      try {
        this._set({ state: "loading", progress: 0.95, message: `Starting inference engine (${BACKEND_LABEL[order[i]]})` });
        const runtime = await this._startWorker(last ? buffer : buffer.slice(0), spec, order[i]);
        runtime.fallbackReason = fallbackReason;
        return runtime;
      } catch (err) {
        if (last) throw err;
        fallbackReason = `WebGPU could not be used (${String((err && err.message) || err)}). Using WebAssembly instead.`;
        console.warn(fallbackReason);
      }
    }
    throw new Error("No inference backend is available.");
  }

  _startWorker(buffer, spec, backend) {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL("./worker.js", import.meta.url));
      const fail = (err) => { w.terminate(); if (this._worker === w) this._worker = null; reject(err); };
      this._worker = w;
      w.onerror = (e) => fail(new Error(e.message || "The inference worker failed to start."));
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === "ready") {
          w.onmessage = (ev) => this._onMessage(ev.data);
          w.onerror = (ev) => this._fail(new Error(ev.message || "Inference worker crashed."));
          resolve({ backend: BACKEND_LABEL[m.backend], backendId: m.backend, threads: m.threads, isolated: m.isolated, warmupMs: m.warmupMs });
        } else if (m.type === "error") fail(new Error(m.message));
      };
      w.postMessage(
        { type: "init", backend, buffer, spec, threads: requestedThreads(), wasmBase: new URL("../../vendor/ort/", import.meta.url).href },
        [buffer]
      );
    });
  }

  /**
   * Times the loaded model on one backend in a short-lived worker, so the live session is not disturbed.
   * Resolves to { ok: true, backend, runs, meanMs, medianMs, p95Ms, minMs, maxMs, warmupMs } or { ok: false, backend, error }.
   */
  benchmark(backend, runs = 30) {
    if (!this.model || !this._modelBuf) return Promise.resolve({ ok: false, backend, error: "Model is not loaded." });
    const spec = this.model.spec;
    return new Promise((resolve) => {
      const w = new Worker(new URL("./worker.js", import.meta.url));
      let warmupMs = 0;
      let finished = false;
      const timer = setTimeout(() => done({ ok: false, error: "Timed out after 3 minutes." }), 180000);
      const done = (r) => { if (finished) return; finished = true; clearTimeout(timer); w.terminate(); resolve({ backend, ...r }); };
      w.onerror = (e) => done({ ok: false, error: e.message || "The benchmark worker failed to start." });
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === "ready") { warmupMs = m.warmupMs; w.postMessage({ type: "bench", id: 1, runs, warmup: 3 }); }
        else if (m.type === "bench") done({ ok: true, runs: m.runs, meanMs: m.meanMs, medianMs: m.medianMs, p95Ms: m.p95Ms, minMs: m.minMs, maxMs: m.maxMs, warmupMs });
        else if (m.type === "error") done({ ok: false, error: m.message });
      };
      w.postMessage(
        { type: "init", backend, buffer: this._modelBuf.slice(0), spec, threads: requestedThreads(), wasmBase: new URL("../../vendor/ort/", import.meta.url).href },
      );
    });
  }

  _onMessage(m) {
    const p = this._pending;
    if (!p || m.id !== p.id) return;
    this._pending = null;
    if (m.type === "error") { p.reject(new Error(m.message)); return; }
    this._buf = m.buffer;
    const s = this.stats, a = s.frames === 0 ? 1 : 0.1;
    s.inferMs += (m.inferMs - s.inferMs) * a;
    s.decodeMs += (m.decodeMs - s.decodeMs) * a;
    s.prepMs += (p.prepMs - s.prepMs) * a;
    s.frames++;
    p.resolve({ dets: m.dets, inferMs: m.inferMs, decodeMs: m.decodeMs, prepMs: p.prepMs });
  }

  _fail(err) {
    if (this._pending) { this._pending.reject(err); this._pending = null; }
    this._set({ state: "error", progress: 0, message: "The inference worker stopped unexpectedly. Reload the page to restart it." });
  }

  /**
   * Run detection on a frame source (video, canvas, image or ImageBitmap).
   * Resolves to { dets, inferMs, decodeMs, prepMs }, with boxes in source-pixel coordinates,
   * or null if a previous detection is still running.
   */
  detect(source, { threshold, iou, classIds }) {
    if (!this.ready) return Promise.reject(new Error("Model is not loaded."));
    if (this._pending) return Promise.resolve(null);

    const { inW, inH } = this.model.spec;
    const sw = source.videoWidth || source.naturalWidth || source.width;
    const sh = source.videoHeight || source.naturalHeight || source.height;
    if (!sw || !sh) return Promise.reject(new Error("The frame has no size yet."));

    const t0 = performance.now();
    const lb = letterbox(sw, sh, inW, inH);
    const ctx = this._ctx;
    ctx.fillStyle = "#727272";
    ctx.fillRect(0, 0, inW, inH);
    ctx.drawImage(source, lb.padX, lb.padY, lb.nw, lb.nh);
    const px = ctx.getImageData(0, 0, inW, inH).data;
    const plane = inW * inH;
    if (!this._buf) this._buf = new Float32Array(3 * inW * inH).buffer; // lost to a failed run: reallocate
    const f = new Float32Array(this._buf);
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      f[i] = px[j] / 255;
      f[plane + i] = px[j + 1] / 255;
      f[2 * plane + i] = px[j + 2] / 255;
    }
    const prepMs = performance.now() - t0;

    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending = { id, resolve, reject, prepMs };
      const buffer = this._buf;
      this._buf = null;
      this._worker.postMessage(
        { type: "detect", id, buffer, lb, threshold, iou, classIds: Int32Array.from(classIds) },
        [buffer]
      );
    });
  }
}

/** Single-threaded by default (works everywhere). "?threads=4" asks for more; the worker honours it only when the page is cross-origin isolated. */
function requestedThreads() {
  const n = Number(new URLSearchParams(location.search).get("threads"));
  return Number.isInteger(n) && n >= 1 ? Math.min(n, 8) : 1;
}

function friendly(err, name) {
  const msg = String((err && err.message) || err);
  if (/HTTP 404/.test(msg)) return `Couldn’t find ${name}. Run “python export_model.py” once to create models/yolov8n.onnx, then reload.`;
  if (err instanceof ModelError) return `${name} can’t be used: ${msg}`;
  return `Couldn’t load ${name}: ${msg}`;
}
