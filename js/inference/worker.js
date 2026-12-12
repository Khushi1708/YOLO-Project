/* Inference worker: owns the ONNX Runtime session so the UI thread never blocks on a model run. */
"use strict";

importScripts("../../vendor/ort/ort.min.js", "yolo-core.js");

let session = null;
let spec = null;

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

async function init(m) {
  ort.env.wasm.wasmPaths = m.wasmBase;
  const isolated = self.crossOriginIsolated === true;
  ort.env.wasm.numThreads = isolated ? Math.max(1, m.threads || 1) : 1;
  ort.env.wasm.proxy = false;

  spec = m.spec;
  session = await ort.InferenceSession.create(new Uint8Array(m.buffer), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });

  // Warm-up run on a blank frame doubles as a runtime check of the output shape the validator promised.
  const zeros = new Float32Array(3 * spec.inW * spec.inH);
  const t0 = performance.now();
  const res = await session.run({ [spec.inputName]: new ort.Tensor("float32", zeros, spec.inputShape) });
  const warmupMs = performance.now() - t0;
  const out = res[spec.outputName];
  if (!out) throw new Error(`Model did not return an output named “${spec.outputName}”.`);
  const want = (4 + spec.nc) * spec.anchors;
  if (out.data.length !== want) throw new Error(`Model output has ${out.data.length} values, expected ${want}.`);

  post({ type: "ready", threads: ort.env.wasm.numThreads, isolated, warmupMs });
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

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") await init(m);
    else if (m.type === "detect") await detect(m);
  } catch (err) {
    post({ type: "error", id: m.id, stage: m.type, message: String((err && err.message) || err) });
  }
};
