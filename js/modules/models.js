import { el } from "../core/dom.js";
import { formatBytes, formatMs } from "../core/dom.js";
import { speedup } from "../inference/backend.js";

export const models = {
  id: "models",
  title: "Models",
  icon: "cube",

  mount(root, { engine }) {
    const host = el("div", { class: "stack" });
    root.append(host);
    let timer = 0;
    let bench = { state: "idle", rows: {}, note: "" }; // state: idle | running | done

    function render() {
      const s = engine.status;
      const m = engine.model;
      const cards = [];

      if (s.state === "loading") {
        cards.push(card("Loading model", el("p", {}, `${s.message}… ${Math.round(s.progress * 100)}%`)));
      } else if (s.state === "error") {
        cards.push(card("Model unavailable", el("div", { class: "notice err", role: "alert" }, s.message)));
      } else if (!m) {
        cards.push(card("No model loaded", el("p", {}, "The detection model hasn’t started loading yet.")));
      } else {
        const { info, spec } = m;
        const meta = info.metadata;
        const opset = info.opsets.find((o) => !o.domain || o.domain === "ai.onnx");
        const t = engine.stats;

        cards.push(
          card(null,
            el("div", { class: "status-line" },
              el("span", { class: "big-name" }, m.name),
              el("span", { class: "badge", "data-state": "ready" }, "Loaded and verified")),
            el("p", { style: "color:var(--muted);margin-top:6px" }, meta.description || "ONNX detection model"),
            ...m.warnings.map((w) => el("div", { class: "notice", style: "margin-top:12px" }, w))),

          card("Specification", dl([
            ["Version", [meta.version && `Ultralytics ${meta.version}`, meta.task && `task: ${meta.task}`].filter(Boolean).join(", ") || "Not recorded in the file"],
            ["Input", `${spec.inputName}: float32 [${spec.inputShape.join(", ")}]`],
            ["Input image size", `${spec.inW} × ${spec.inH} px (frames are resized with padding to keep their shape)`],
            ["Output", `${spec.outputName}: float32 [${spec.outputShape.join(", ")}] = 4 box values + ${spec.nc} class scores for ${spec.anchors} candidate boxes`],
            ["Classes", String(spec.nc)],
            ["ONNX format", `IR ${info.irVersion}${opset ? `, opset ${opset.version}` : ""}${info.producer ? `, exported by ${info.producer} ${info.producerVersion}` : ""}`],
            ["File size", formatBytes(m.sizeBytes)],
            ["License", meta.license || "Not recorded in the file"],
          ])),

          card("Runtime and measured speed", dl([
            ["Backend", `${m.runtime.backend}, ${m.runtime.threads} ${m.runtime.threads === 1 ? "thread" : "threads"}`],
            ["Model load time", formatMs(m.loadMs)],
            ["First inference (warm-up)", formatMs(m.runtime.warmupMs)],
            ["Average inference", t.frames ? formatMs(t.inferMs) : "Run a detection to measure"],
            ["Average post-processing", t.frames ? formatMs(t.decodeMs + t.prepMs) : "Run a detection to measure"],
            ["Frames processed", String(t.frames)],
          ]),
            m.runtime.fallbackReason && el("div", { class: "notice", style: "margin-top:12px" }, m.runtime.fallbackReason),
            m.runtime.backendId === "wasm" && m.runtime.threads === 1 && el("p", { class: "hint", style: "color:var(--muted);margin-top:12px;font-size:.86rem" },
              "Running single-threaded, which works in every browser. Multi-threading is experimental: start the site with python serve.py and open it with ?threads=4 on the end of the address.")),

          benchCard(),

          card(`Classes (${spec.nc})`, el("div", { class: "chips" }, ...spec.names.map((n) => el("span", {}, n))))
        );
      }
      host.replaceChildren(...cards);
    }

    function benchCard() {
      const gpu = !!navigator.gpu;
      const run = el("button", { type: "button", class: "btn", id: "run-bench", disabled: bench.state === "running" },
        bench.state === "running" ? "Measuring…" : bench.state === "done" ? "Run again" : "Run speed test");
      run.addEventListener("click", runBench);
      const kids = [
        el("p", { style: "color:var(--muted);margin:6px 0 12px" },
          "Times the loaded model on a fixed test frame (30 runs after 3 warm-up runs) with each backend, one after the other. Takes a few seconds. Results depend on your device."),
        run,
      ];
      const ids = ["wasm", "webgpu"];
      if (Object.keys(bench.rows).length) {
        const row = (id, label) => {
          const r = bench.rows[id];
          if (!r) return null;
          return el("tr", {}, el("td", {}, label),
            ...(r.ok
              ? [el("td", {}, formatMs(r.medianMs)), el("td", {}, formatMs(r.p95Ms)), el("td", {}, `${(1000 / r.medianMs).toFixed(1)}`), el("td", {}, formatMs(r.warmupMs))]
              : [el("td", { colspan: 4, style: "color:var(--muted)" }, r.error)]));
        };
        kids.push(el("div", { style: "overflow-x:auto;margin-top:14px" }, el("table", { class: "bench-table", style: "width:100%;border-collapse:collapse;text-align:left" },
          el("thead", {}, el("tr", {}, ...["Backend", "Median", "95th percentile", "Frames/s", "First run"].map((h) => el("th", { style: "padding:6px 10px 6px 0;font-weight:600" }, h)))),
          el("tbody", {}, row("wasm", "WebAssembly (SIMD)"), row("webgpu", "WebGPU")))));
        const x = bench.rows.wasm && bench.rows.webgpu && bench.rows.wasm.ok && bench.rows.webgpu.ok ? speedup(bench.rows.wasm.medianMs, bench.rows.webgpu.medianMs) : null;
        if (x) kids.push(el("p", { id: "bench-speedup", style: "margin-top:12px" }, x >= 1 ? `WebGPU is ${x.toFixed(1)}× faster than WebAssembly on this device.` : `WebAssembly is ${(1 / x).toFixed(1)}× faster than WebGPU on this device.`));
      }
      if (!gpu) kids.push(el("p", { class: "hint", style: "color:var(--muted);margin-top:12px;font-size:.86rem" }, "This browser does not expose WebGPU, so only WebAssembly can be measured."));
      if (bench.note) kids.push(el("p", { class: "hint", style: "color:var(--muted);margin-top:8px;font-size:.86rem" }, bench.note));
      return card("Speed test: WebGPU vs WebAssembly", ...kids);
    }

    async function runBench() {
      if (bench.state === "running" || !engine.ready) return;
      bench = { state: "running", rows: {}, note: "" };
      render();
      bench.rows.wasm = await engine.benchmark("wasm");
      render();
      if (navigator.gpu) bench.rows.webgpu = await engine.benchmark("webgpu");
      else bench.rows.webgpu = { ok: false, error: "WebGPU is not available in this browser." };
      bench.state = "done";
      bench.note = `Measured ${new Date().toLocaleTimeString()} on this device.`;
      render();
    }

    const unsub = engine.onStatus(render);
    timer = setInterval(() => { if (engine.ready && bench.state !== "running") render(); }, 1500);
    return () => { unsub(); clearInterval(timer); };
  },
};

function card(title, ...body) {
  return el("section", { class: "card" }, title && el("h2", {}, title), ...body);
}

function dl(pairs) {
  const d = el("dl", { class: "dl" });
  for (const [k, v] of pairs) d.append(el("dt", {}, k), el("dd", {}, v));
  return d;
}
