/** Pure helpers for choosing the inference backend (kept free of DOM/worker code so Node tests can import them). */

export const BACKEND_CHOICES = Object.freeze(["auto", "webgpu", "wasm"]);

export const BACKEND_LABEL = Object.freeze({
  webgpu: "WebGPU",
  wasm: "WebAssembly (SIMD)",
});

/** Normalises a stored setting or ?backend= value; anything unknown means "auto". */
export function normalizeBackend(v) {
  return BACKEND_CHOICES.includes(v) ? v : "auto";
}

/**
 * Order in which backends are tried. WebAssembly is always last, so a failing GPU never leaves the app without a model.
 *   auto   -> WebGPU first when the browser exposes it, then WebAssembly
 *   webgpu -> same order (WebGPU is attempted even if navigator.gpu looks missing, so the user sees the real error)
 *   wasm   -> WebAssembly only
 */
export function planBackends(pref, hasWebGPU) {
  const p = normalizeBackend(pref);
  if (p === "wasm") return ["wasm"];
  if (p === "auto" && !hasWebGPU) return ["wasm"];
  return ["webgpu", "wasm"];
}

/** Speed-up of `fast` over `slow` as a number like 3.4 (x), or null when either is missing or not positive. */
export function speedup(slowMs, fastMs) {
  return Number.isFinite(slowMs) && Number.isFinite(fastMs) && slowMs > 0 && fastMs > 0 ? slowMs / fastMs : null;
}
