import { el } from "../core/dom.js";
import { DEFAULTS } from "../core/store.js";
import { applyTheme } from "../core/theme.js";
import { listCameras } from "../core/cameras.js";

export const settings = {
  id: "settings",
  title: "Settings",
  icon: "sliders",

  mount(root, { store, activity, toast, engine }) {
    const s0 = store.get();
    const host = el("div", { class: "stack" });
    root.append(host);

    const slider = (id, label, hint, min, max, step, key, fmt) => {
      const value = el("span", { class: "value" }, fmt(s0[key]));
      const input = el("input", { type: "range", id, min, max, step, value: s0[key] });
      input.addEventListener("input", () => store.set({ [key]: Number(input.value) }));
      return { node: el("div", { class: "field" }, el("div", { class: "row" }, el("label", { for: id }, label), value), input, el("p", { class: "hint" }, hint)), input, value, key, fmt };
    };
    const toggle = (id, title, desc, key) => {
      const input = el("input", { type: "checkbox", id, checked: s0[key] });
      input.addEventListener("change", () => store.set({ [key]: input.checked }));
      return { node: el("label", { class: "check", for: id }, input, el("span", {}, el("span", { class: "t" }, title), el("br"), el("span", { class: "d" }, desc))), input, key };
    };

    const conf = slider("set-conf", "Confidence threshold", "Detections scoring below this are hidden.", 0.05, 0.95, 0.01, "confidence", (v) => v.toFixed(2));
    const iou = slider("set-iou", "Overlap merging (IoU)", "Two boxes of the same class overlapping more than this are merged into one. Lower merges more aggressively.", 0.1, 0.9, 0.05, "iou", (v) => v.toFixed(2));
    const boxes = toggle("set-boxes", "Show bounding boxes", "Draw a box around each detected object.", "showBoxes");
    const record = toggle("set-record", "Save session summaries on this device", "Keeps each session’s counts, class names, timings and, for video, the file’s name, so the dashboard can show your history. Frames, images and video are never saved.", "recordActivity");
    const labels = toggle("set-labels", "Show labels", "Show the class name and confidence on each detection.", "showLabels");

    const interval = el("select", { id: "set-interval" },
      ...[[0, "As fast as possible"], [100, "Every 100 ms"], [200, "Every 200 ms"], [500, "Every 500 ms"], [1000, "Every second"]]
        .map(([v, t]) => el("option", { value: v, selected: v === s0.intervalMs }, t)));
    interval.addEventListener("change", () => store.set({ intervalMs: Number(interval.value) }));

    const theme = el("select", { id: "set-theme" },
      ...[["dark", "Dark"], ["light", "Light"], ["system", "Match my device"]].map(([v, t]) => el("option", { value: v, selected: v === s0.theme }, t)));
    theme.addEventListener("change", () => { store.set({ theme: theme.value }); applyTheme(theme.value); });

    const backendSel = el("select", { id: "set-backend" },
      ...[["auto", "Automatic (WebGPU if available)"], ["webgpu", "WebGPU (fall back to WebAssembly)"], ["wasm", "WebAssembly only"]]
        .map(([v, t]) => el("option", { value: v, selected: v === s0.backend }, t)));
    backendSel.addEventListener("change", async () => {
      store.set({ backend: backendSel.value });
      if (!engine || !engine.model) return;
      toast("Reloading the model with the new backend…");
      try { await engine.reload(); toast(`Now running on ${engine.model.runtime.backend}.`); }
      catch { toast(engine.status.message || "The model could not be reloaded.", "error", 8000); }
    });

    const camera = el("select", { id: "set-camera" }, el("option", { value: "" }, "Default camera"));
    camera.addEventListener("change", () => store.set({ cameraId: camera.value }));

    async function populateCameras() {
      const cams = await listCameras();
      const cur = store.get().cameraId;
      const opts = [el("option", { value: "", selected: !cur }, "Default camera")];
      for (const c of cams) {
        opts.push(el("option", { value: c.deviceId, selected: c.deviceId && c.deviceId === cur }, c.label));
      }
      if (cur && !cams.some((c) => c.deviceId === cur)) {
        opts.push(el("option", { value: cur, selected: true }, "Saved camera (disconnected)"));
      }
      camera.replaceChildren(...opts);
    }
    populateCameras();

    let armed = 0;
    const clear = el("button", { type: "button", class: "btn", id: "clear-data" }, "Clear dashboard data");
    clear.addEventListener("click", () => {
      if (!armed) {
        clear.textContent = "Click again to delete";
        clear.classList.add("danger");
        armed = setTimeout(disarm, 4000);
        return;
      }
      disarm();
      activity.clear();
      toast("Dashboard data cleared.");
    });
    function disarm() { clearTimeout(armed); armed = 0; clear.textContent = "Clear dashboard data"; clear.classList.remove("danger"); }

    const reset = el("button", { type: "button", class: "btn", onclick: () => { store.reset(); applyTheme(DEFAULTS.theme); sync(); } }, "Reset to defaults");

    host.append(
      el("section", { class: "card" },
        el("h2", {}, "Detection"),
        el("div", { class: "form", style: "margin-top:14px" },
          el("div", { class: "form-row" }, conf.node, iou.node),
          el("div", { class: "form-row" },
            el("div", { class: "field" }, el("label", { for: "set-interval" }, "Detection interval"), interval,
              el("p", { class: "hint" }, "Run the model less often to save battery and CPU. The video stays smooth either way.")),
            el("div", { class: "field" }, el("label", { for: "set-camera" }, "Preferred camera"), camera,
              el("p", { class: "hint" }, "Named cameras appear once camera permission has been granted in the Workspace."))))),
      el("section", { class: "card" },
        el("h2", {}, "Display"),
        el("div", { class: "form", style: "margin-top:14px" },
          el("div", { class: "form-row" }, boxes.node, labels.node),
          el("div", { class: "form-row" }, el("div", { class: "field" }, el("label", { for: "set-theme" }, "Theme"), theme)))),
      el("section", { class: "card" },
        el("h2", {}, "Dashboard data"),
        el("div", { class: "form", style: "margin-top:14px" },
          el("div", { class: "form-row" }, record.node),
          el("div", { class: "row-split" },
            el("p", { class: "hint grow", style: "color:var(--muted)" }, "Saved sessions stay in this browser only. Deleting them resets every dashboard total and chart."),
            clear))),
      el("section", { class: "card" },
        el("h2", {}, "Privacy"),
        el("p", { style: "margin-top:8px;color:var(--muted)" },
          "Detection runs entirely in this browser. Camera frames, images and videos are never uploaded, and the model, runtime and fonts are all served from this site. These settings are stored only in this browser."),
        el("div", { class: "actions", style: "margin-top:14px" }, reset))
    );

    function sync() {
      const s = store.get();
      for (const c of [conf, iou]) { c.input.value = s[c.key]; c.value.textContent = c.fmt(s[c.key]); }
      boxes.input.checked = s.showBoxes;
      labels.input.checked = s.showLabels;
      record.input.checked = s.recordActivity;
      interval.value = String(s.intervalMs);
      theme.value = s.theme;
      camera.value = s.cameraId;
      backendSel.value = s.backend;
    }
    const unsub = store.subscribe(sync);
    return () => { disarm(); unsub(); };
  },
};
