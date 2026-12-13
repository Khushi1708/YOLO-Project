/*
 * Inference worker: owns the ONNX Runtime session so the UI thread never blocks on a model run.
 *
 * Each worker serves exactly one backend, chosen in the "init" message:
 *   "webgpu" -> vendor/ort/ort.webgpu.min.js, execution provider "webgpu" (GPU)
 *   "wasm"   -> vendor/ort/ort.min.js,        execution provider "wasm"   (CPU, SIMD)
 * Two different ORT bundles both define the global `ort`, so a failed WebGPU worker is thrown away by the
 * engine and a fresh worker is started for WebAssembly, rather than loading both bundles into one scope.
 */
"use strict";

importScripts("yolo-core.js");

// ONNX Runtime Web 1.17.3 (WebGPU build) calls adapter.requestAdapterInfo(), which current Chrome/Edge removed in favour
// of the synchronous adapter.info property. Provide the old method so the bundled runtime keeps working.
if (self.GPUAdapter && !self.GPUAdapter.prototype.requestAdapterInfo) {
  self.GPUAdapter.prototype.requestAdapterInfo = function () { return Promise.resolve(this.info); };
}

let session = null;
let spec = null;
let backend = "wasm";

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

async function init(m) {
  backend = m.backend === "webgpu" ? "webgpu" : "wasm";
  importScripts(backend === "webgpu" ? "../../vendor/ort/ort.webgpu.min.js" : "../../vendor/ort/ort.min.js");

  ort.env.wasm.wasmPaths = m.wasmBase;
  const isolated = self.crossOriginIsolated === true;
  // The WebGPU build only ships a single-threaded WASM helper; the GPU does the heavy lifting anyway.
  ort.env.wasm.numThreads = backend === "wasm" && isolated ? Math.max(1, m.threads || 1) : 1;
  ort.env.wasm.proxy = false;

  if (backend === "webgpu") {
    if (!self.navigator || !self.navigator.gpu) throw new Error("WebGPU is not available in this browser.");
    const adapter = await self.navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("No WebGPU adapter was found (no compatible GPU or driver).");
  }

  spec = m.spec;
  session = await ort.InferenceSession.create(new Uint8Array(m.buffer), {
    executionProviders: [backend],
    graphOptimizationLevel: "all",
  });

  // Warm-up run on a blank frame doubles as a runtime check of the output shape the validator promised.
  // On WebGPU the first run also compiles the shaders, so it is reported separately from steady-state speed.
  const zeros = new Float32Array(3 * spec.inW * spec.inH);
  const t0 = performance.now();
  const res = await session.run({ [spec.inputName]: new ort.Tensor("float32", zeros, spec.inputShape) });
  const warmupMs = performance.now() - t0;
  const out = res[spec.outputName];
  if (!out) throw new Error(`Model did not return an output named “${spec.outputName}”.`);
  const want = (4 + spec.nc) * spec.anchors;
  if (out.data.length !== want) throw new Error(`Model output has ${out.data.length} values, expected ${want}.`);
  if (backend === "webgpu") {
    // Some GPU drivers produce garbage instead of failing. A blank frame must give finite scores in [0, 1].
    const d = out.data, step = Math.max(1, Math.floor(d.length / 4000));
    for (let i = 0; i < d.length; i += step) {
      if (!Number.isFinite(d[i])) throw new Error("The GPU returned invalid numbers (NaN), so WebGPU was not used.");
    }
  }

  post({ type: "ready", id: m.id, backend, threads: ort.env.wasm.numThreads, isolated, warmupMs });
}

async function detect(m) {
  const t0 = performance.now();
  const res = await session.run({ [spec.inputName]: new ort.Tensor("float32", new Float32Array(m.buffer), spec.inputShape) });
  const t1 = performance.now();
  const dets = YoloCore.decode(res[spec.outputName].data, spec.nc, spec.anchors, m.lb, {
    threshold: m.threshold, iou: m.iou, classIds: m.classIds, maxDet: 300,
  });
  const t2 = performance.now();
  // Hand the input buffer back so the UI thread can reuse it instead of allocating ~5 MB per frame.
  post({ type: "result", id: m.id, dets, inferMs: t1 - t0, decodeMs: t2 - t1, buffer: m.buffer }, [m.buffer]);
}

/** Times `runs` inferences on a fixed synthetic frame (speed does not depend on pixel values). */
async function bench(m) {
  const n = 3 * spec.inW * spec.inH;
  const input = new Float32Array(n);
  for (let i = 0; i < n; i++) input[i] = ((i * 2654435761) >>> 0) / 4294967296; // deterministic noise in [0, 1)
  const feeds = () => ({ [spec.inputName]: new ort.Tensor("float32", input, spec.inputShape) });
  for (let i = 0; i < (m.warmup || 3); i++) await session.run(feeds());
  const times = [];
  for (let i = 0; i < m.runs; i++) {
    const t = performance.now();
    const r = await session.run(feeds());
    void r[spec.outputName].data; // make sure the result has actually reached the CPU before stopping the clock
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((s, v) => s + v, 0) / times.length;
  post({
    type: "bench", id: m.id, backend, runs: times.length,
    meanMs: mean, medianMs: times[Math.floor(times.length / 2)], p95Ms: times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)],
    minMs: times[0], maxMs: times[times.length - 1],
  });
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") await init(m);
    else if (m.type === "detect") await detect(m);
    else if (m.type === "bench") await bench(m);
  } catch (err) {
    post({ type: "error", id: m.id, stage: m.type, message: String((err && err.message) || err) });
  }
};
