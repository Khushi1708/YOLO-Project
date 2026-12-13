import test from "node:test";
import assert from "node:assert/strict";
import { planBackends, normalizeBackend, speedup, BACKEND_LABEL } from "../js/inference/backend.js";

test("auto tries WebGPU first only when the browser exposes it, and always ends with WebAssembly", () => {
  assert.deepEqual(planBackends("auto", true), ["webgpu", "wasm"]);
  assert.deepEqual(planBackends("auto", false), ["wasm"]);
});

test("explicit choices are honoured; WebGPU always keeps WebAssembly as a safety net", () => {
  assert.deepEqual(planBackends("wasm", true), ["wasm"]);
  assert.deepEqual(planBackends("wasm", false), ["wasm"]);
  assert.deepEqual(planBackends("webgpu", true), ["webgpu", "wasm"]);
  assert.deepEqual(planBackends("webgpu", false), ["webgpu", "wasm"]);
});

test("unknown or corrupt values mean auto", () => {
  for (const v of [undefined, null, "", "cuda", 3, {}]) assert.equal(normalizeBackend(v), "auto");
  assert.deepEqual(planBackends("cuda", true), ["webgpu", "wasm"]);
  for (const v of ["auto", "webgpu", "wasm"]) assert.equal(normalizeBackend(v), v);
});

test("every planned backend has a display label", () => {
  for (const p of ["auto", "webgpu", "wasm"]) for (const gpu of [true, false]) for (const b of planBackends(p, gpu)) assert.ok(BACKEND_LABEL[b]);
});

test("speedup is slow/fast and null for missing or non-positive timings", () => {
  assert.equal(speedup(60, 20), 3);
  assert.equal(speedup(10, 20), 0.5);
  for (const [a, b] of [[0, 5], [5, 0], [NaN, 5], [5, undefined], [-1, 5]]) assert.equal(speedup(a, b), null);
});
