import { el } from "../core/dom.js";
import { formatBytes, formatMs } from "../core/dom.js";

export const models = {
  id: "models",
  title: "Models",
  icon: "cube",

  mount(root, { engine }) {
    const host = el("div", { class: "stack" });
    root.append(host);
    let timer = 0;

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
          ]), m.runtime.threads === 1 && el("p", { class: "hint", style: "color:var(--muted);margin-top:12px;font-size:.86rem" },
            "Running single-threaded, which works in every browser. Multi-threading is experimental: start the site with python serve.py and open it with ?threads=4 on the end of the address.")),

          card(`Classes (${spec.nc})`, el("div", { class: "chips" }, ...spec.names.map((n) => el("span", {}, n))))
        );
      }
      host.replaceChildren(...cards);
    }

    const unsub = engine.onStatus(render);
    timer = setInterval(() => { if (engine.ready) render(); }, 1500);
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
