import { el, icon, formatBytes } from "../core/dom.js";
import { classColor } from "../core/classes.js";
import { renderImageDetections } from "../core/render.js";
import { canvasToBlob, detectionsToJson, downloadBlob, safeFileStem } from "../core/media-export.js";
import { describeMediaError } from "../core/cameras.js";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const ALLOWED_EXT = /\.(jpe?g|png|webp)$/i;

export function isSupportedImageFile(file) {
  if (!file) return false;
  if (file.type) return ALLOWED_TYPES.has(file.type.toLowerCase());
  return ALLOWED_EXT.test(file.name || "");
}

/**
 * Image detection controller mounted inside the Workspace when "Image" mode is active.
 * Supports JPG, JPEG, PNG, WEBP via file input, drag-and-drop, or clipboard paste.
 */
export function createImageMode({ container, engine, store, activity, toast, getNames, getSelection, onCounts, onMessage }) {
  const view = el("div", { class: "img-mode", hidden: true });
  view.innerHTML = `
    <div class="img-stage-wrap">
      <div class="img-stage" id="img-stage" data-compare="side" data-has-image="false">
        <div class="stage-top">
          <span class="chip" id="img-chip" data-state="idle">No image</span>
          <div class="stage-tools">
            <div class="seg small" role="radiogroup" aria-label="Comparison layout" id="img-cmp-group">
              <input type="radio" name="img-cmp" id="cmp-side" value="side" checked><label for="cmp-side"><svg class="ic" aria-hidden="true"><use href="#i-columns"/></svg>Side-by-side</label>
              <input type="radio" name="img-cmp" id="cmp-split" value="split"><label for="cmp-split"><svg class="ic" aria-hidden="true"><use href="#i-split"/></svg>Split</label>
            </div>
            <button type="button" class="btn small stage-btn" id="img-fs" title="Toggle fullscreen" aria-pressed="false" disabled>
              <svg class="ic" aria-hidden="true"><use href="#i-expand"/></svg>
            </button>
          </div>
        </div>

        <div class="img-dropzone" id="img-dropzone" tabindex="0" role="button" aria-label="Drop an image here or browse to upload JPG, JPEG, PNG, or WEBP">
          <svg class="ic drop-ic" aria-hidden="true"><use href="#i-upload"/></svg>
          <p class="drop-title">Drop an image here, paste, or browse</p>
          <p class="drop-sub">Supports JPG, JPEG, PNG, and WEBP. Detection runs locally in your browser.</p>
          <label class="btn primary">
            <input type="file" id="img-file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" hidden>
            <svg class="ic" aria-hidden="true"><use href="#i-image"/></svg>Choose image
          </label>
        </div>

        <div class="img-compare" id="img-compare" hidden>
          <figure class="img-pane img-pane-orig">
            <figcaption class="pane-tag">Original</figcaption>
            <img id="img-orig" alt="Original uploaded image">
          </figure>
          <figure class="img-pane img-pane-det">
            <figcaption class="pane-tag" id="img-det-tag">Detected</figcaption>
            <canvas id="img-det-canvas" role="img" aria-label="Detected image with bounding boxes"></canvas>
          </figure>
          <div class="split-handle" id="img-split-handle" hidden aria-hidden="true">
            <span class="split-knob">↔</span>
          </div>
          <input type="range" class="split-range" id="img-split-range" min="0" max="100" value="50" aria-label="Comparison split position" hidden>
        </div>

        <div class="img-drop-overlay" id="img-drop-overlay" hidden>
          <p>Drop image to detect</p>
        </div>

        <div class="hud" id="img-hud" hidden>
          <span id="img-hud-count">0 objects</span>
          <span id="img-hud-dim">–</span>
          <span id="img-hud-ms">– ms</span>
        </div>
      </div>

      <div class="transport img-actions">
        <label class="file-btn">
          <input type="file" id="img-file-bar" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp">
          <span>Browse</span><span class="name" id="img-file-name">Choose image</span>
        </label>
        <div class="transport-actions">
          <button type="button" class="btn" id="img-clear" disabled>Clear</button>
          <button type="button" class="btn" id="img-dl-json" disabled>
            <svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>Results (JSON)
          </button>
          <button type="button" class="btn primary" id="img-dl" disabled>
            <svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>Download image
          </button>
        </div>
      </div>
    </div>

    <section class="card img-results" id="img-results" hidden aria-labelledby="img-res-title">
      <div class="res-head">
        <div>
          <h2 id="img-res-title">Detected objects</h2>
          <p class="res-sub" id="img-res-sub"></p>
        </div>
        <span class="res-total" id="img-res-total">0 objects</span>
      </div>
      <ul class="det-list" id="img-det-list"></ul>
    </section>
  `;
  container.append(view);

  const $ = (s) => view.querySelector(s);
  const ui = {
    stage: $("#img-stage"),
    chip: $("#img-chip"),
    dropzone: $("#img-dropzone"),
    dropOverlay: $("#img-drop-overlay"),
    fileEmpty: $("#img-file"),
    fileBar: $("#img-file-bar"),
    fileName: $("#img-file-name"),
    compare: $("#img-compare"),
    orig: $("#img-orig"),
    detCanvas: $("#img-det-canvas"),
    detTag: $("#img-det-tag"),
    splitHandle: $("#img-split-handle"),
    splitRange: $("#img-split-range"),
    cmpRadios: view.querySelectorAll('input[name="img-cmp"]'),
    fsBtn: $("#img-fs"),
    hud: $("#img-hud"),
    hudCount: $("#img-hud-count"),
    hudDim: $("#img-hud-dim"),
    hudMs: $("#img-hud-ms"),
    clear: $("#img-clear"),
    dl: $("#img-dl"),
    dlJson: $("#img-dl-json"),
    results: $("#img-results"),
    resSub: $("#img-res-sub"),
    resTotal: $("#img-res-total"),
    detList: $("#img-det-list"),
  };

  const st = {
    active: false,
    img: null,
    url: null,
    fileName: "",
    fileSize: 0,
    dets: [],
    lastRunMs: 0,
    gen: 0,
    detecting: false,
    recordedForCurrent: false,
    splitPct: 50,
    rerunTimer: 0,
  };

  function setCompareLayout(mode) {
    ui.stage.dataset.compare = mode;
    const isSplit = mode === "split";
    ui.splitHandle.hidden = !isSplit || !st.img;
    ui.splitRange.hidden = !isSplit || !st.img;
    updateSplit(st.splitPct);
  }

  function updateSplit(pct) {
    st.splitPct = Math.max(0, Math.min(100, Number(pct) || 50));
    ui.compare.style.setProperty("--split", `${st.splitPct}%`);
    ui.splitRange.value = String(st.splitPct);
  }

  function releaseImage() {
    clearTimeout(st.rerunTimer);
    st.gen++;
    st.img = null;
    st.dets = [];
    st.fileName = "";
    st.fileSize = 0;
    st.lastRunMs = 0;
    st.recordedForCurrent = false;
    if (st.url) { URL.revokeObjectURL(st.url); st.url = null; }
    ui.orig.removeAttribute("src");
    const ctx = ui.detCanvas.getContext("2d");
    ctx.clearRect(0, 0, ui.detCanvas.width, ui.detCanvas.height);
    ui.stage.dataset.hasImage = "false";
    ui.dropzone.hidden = false;
    ui.compare.hidden = true;
    ui.hud.hidden = true;
    ui.results.hidden = true;
    ui.splitHandle.hidden = true;
    ui.splitRange.hidden = true;
    ui.clear.disabled = true;
    ui.dl.disabled = true;
    ui.dlJson.disabled = true;
    ui.fsBtn.disabled = true;
    ui.fileName.textContent = "Choose image";
    ui.fileEmpty.value = "";
    ui.fileBar.value = "";
    ui.chip.dataset.state = "idle";
    ui.chip.textContent = "No image";
    onCounts([]);
  }

  function renderResults(dets) {
    const names = getNames();
    const s = store.get();
    const sel = getSelection();
    const shown = dets.filter((d) => sel.has(d.cls));

    renderImageDetections(ui.detCanvas, st.img, shown, {
      names,
      showBoxes: s.showBoxes,
      showLabels: s.showLabels,
    });

    const n = shown.length;
    const label = `${n} ${n === 1 ? "object" : "objects"}`;
    ui.detTag.textContent = `Detected · ${label}`;
    ui.hudCount.textContent = label;
    ui.resTotal.textContent = label;
    ui.chip.dataset.state = "live";
    ui.chip.textContent = `Image · ${label}`;
    onCounts(shown);

    const avgConf = n ? shown.reduce((a, d) => a + d.score, 0) / n : null;
    const parts = [
      st.fileName,
      `${st.img.naturalWidth} × ${st.img.naturalHeight} px`,
      st.fileSize ? formatBytes(st.fileSize) : null,
      avgConf != null ? `Avg confidence ${(avgConf * 100).toFixed(1)}%` : null,
      st.lastRunMs ? `${Math.round(st.lastRunMs)} ms` : null,
    ].filter(Boolean);
    ui.resSub.textContent = parts.join("  ·  ");

    ui.results.hidden = false;
    if (!n) {
      ui.detList.replaceChildren(
        el("li", { class: "det-empty" },
          `No selected classes were detected above ${Math.round(s.confidence * 100)}% confidence. Try lowering the confidence threshold or selecting more classes.`)
      );
      return;
    }

    const sorted = [...shown].sort((a, b) => b.score - a.score);
    ui.detList.replaceChildren(...sorted.map((d) => {
      const clsName = names[d.cls] ?? `class ${d.cls}`;
      const color = classColor(d.cls);
      const pct = `${(d.score * 100).toFixed(1)}%`;
      const box = `[${Math.round(d.x1)}, ${Math.round(d.y1)}, ${Math.round(d.x2)}, ${Math.round(d.y2)}]`;
      return el("li", { class: "det-row" },
        el("span", { class: "sw", style: `background:${color}` }),
        el("span", { class: "det-name" }, clsName),
        el("span", { class: "det-box" }, box),
        el("span", { class: "det-score" }, pct)
      );
    }));
  }

  async function runDetection({ record = false } = {}) {
    if (!st.img) return;
    if (!engine.ready) {
      onMessage("The model is still loading. Detection will run once it’s ready.", false);
      return;
    }
    const s = store.get();
    const ids = [...getSelection()];
    if (!ids.length) {
      st.dets = [];
      renderResults([]);
      onMessage("Select at least one class to detect.", true);
      return;
    }

    const gen = st.gen;
    st.detecting = true;
    ui.chip.dataset.state = "paused";
    ui.chip.textContent = "Detecting…";

    try {
      let result = await engine.detect(st.img, { threshold: s.confidence, iou: s.iou, classIds: ids });
      if (!result && gen === st.gen) {
        // Another detection was in flight; wait briefly and retry once.
        await new Promise((r) => setTimeout(r, 60));
        if (gen !== st.gen) return;
        result = await engine.detect(st.img, { threshold: s.confidence, iou: s.iou, classIds: ids });
      }
      if (!result || gen !== st.gen) return;

      st.dets = result.dets;
      st.lastRunMs = result.prepMs + result.inferMs + result.decodeMs;
      ui.hudMs.textContent = `${Math.round(st.lastRunMs)} ms`;
      renderResults(st.dets);
      onMessage("Detected on this device.");

      if (record && !st.recordedForCurrent) {
        st.recordedForCurrent = true;
        const sel = getSelection();
        const shown = st.dets.filter((d) => sel.has(d.cls));
        if (activity.begin({ mode: "image", source: st.fileName })) {
          activity.record(shown, getNames(), st.lastRunMs);
          activity.end();
        }
      }
    } catch (err) {
      if (gen !== st.gen) return;
      console.error(err);
      ui.chip.dataset.state = "idle";
      ui.chip.textContent = "Error";
      onMessage(`Image detection failed: ${err.message}`, true);
    } finally {
      st.detecting = false;
    }
  }

  async function loadFile(file) {
    if (!file) return;
    if (!isSupportedImageFile(file)) {
      onMessage("Unsupported image format. Choose a JPG, JPEG, PNG, or WEBP file.", true);
      return;
    }
    onMessage("");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    try {
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("Couldn’t decode that image. Check that it’s a valid JPG, JPEG, PNG, or WEBP file."));
        img.src = url;
      });
    } catch (err) {
      URL.revokeObjectURL(url);
      onMessage(describeMediaError(err, "img"), true);
      return;
    }

    releaseImage();
    st.img = img;
    st.url = url;
    st.fileName = file.name || "pasted-image.png";
    st.fileSize = file.size || 0;
    st.gen++;

    ui.orig.src = url;
    ui.fileName.textContent = st.fileName;
    ui.stage.dataset.hasImage = "true";
    ui.dropzone.hidden = true;
    ui.compare.hidden = false;
    ui.hud.hidden = false;
    ui.hudDim.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    ui.hudMs.textContent = "– ms";
    ui.clear.disabled = false;
    ui.dl.disabled = false;
    ui.dlJson.disabled = false;
    ui.fsBtn.disabled = false;

    const cmpMode = view.querySelector('input[name="img-cmp"]:checked')?.value || "side";
    setCompareLayout(cmpMode);

    await runDetection({ record: true });
  }

  /* ---------- drag & drop + file inputs + paste ---------- */
  function handleFiles(files) {
    const file = files && files[0];
    if (file) loadFile(file);
  }

  ui.fileEmpty.addEventListener("change", () => handleFiles(ui.fileEmpty.files));
  ui.fileBar.addEventListener("change", () => handleFiles(ui.fileBar.files));
  ui.dropzone.addEventListener("click", (e) => {
    if (e.target.closest("label")) return;
    ui.fileEmpty.click();
  });
  ui.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ui.fileEmpty.click(); }
  });

  let dragDepth = 0;
  ui.stage.addEventListener("dragenter", (e) => {
    if (!st.active) return;
    e.preventDefault();
    dragDepth++;
    ui.stage.dataset.drag = "true";
    if (st.img) ui.dropOverlay.hidden = false;
  });
  ui.stage.addEventListener("dragover", (e) => {
    if (!st.active) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  ui.stage.addEventListener("dragleave", () => {
    if (!st.active) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      delete ui.stage.dataset.drag;
      ui.dropOverlay.hidden = true;
    }
  });
  ui.stage.addEventListener("drop", (e) => {
    if (!st.active) return;
    e.preventDefault();
    dragDepth = 0;
    delete ui.stage.dataset.drag;
    ui.dropOverlay.hidden = true;
    handleFiles(e.dataTransfer && e.dataTransfer.files);
  });

  function onPaste(e) {
    if (!st.active) return;
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length && files[0].type.startsWith("image/")) {
      e.preventDefault();
      loadFile(files[0]);
    }
  }
  document.addEventListener("paste", onPaste);

  /* ---------- comparison & fullscreen ---------- */
  ui.cmpRadios.forEach((r) => r.addEventListener("change", () => {
    if (r.checked) setCompareLayout(r.value);
  }));
  ui.splitRange.addEventListener("input", () => updateSplit(ui.splitRange.value));

  function syncFullscreenBtn() {
    const isFs = document.fullscreenElement === ui.stage || ui.stage.classList.contains("is-fullscreen");
    ui.fsBtn.setAttribute("aria-pressed", String(isFs));
    ui.fsBtn.replaceChildren(icon(isFs ? "compress" : "expand"));
  }
  ui.fsBtn.addEventListener("click", async () => {
    const isNativeFs = document.fullscreenElement === ui.stage;
    if (isNativeFs) {
      await document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (ui.stage.classList.contains("is-fullscreen")) {
      ui.stage.classList.remove("is-fullscreen");
      syncFullscreenBtn();
      return;
    }
    if (typeof ui.stage.requestFullscreen === "function") {
      try {
        await ui.stage.requestFullscreen();
        return;
      } catch { /* fall back to CSS fullscreen */ }
    }
    ui.stage.classList.add("is-fullscreen");
    syncFullscreenBtn();
  });
  document.addEventListener("fullscreenchange", syncFullscreenBtn);

  /* ---------- actions: clear & download ---------- */
  ui.clear.addEventListener("click", () => {
    releaseImage();
    onMessage("");
  });

  ui.dl.addEventListener("click", async () => {
    if (!st.img) return;
    try {
      const blob = await canvasToBlob(ui.detCanvas, "image/png");
      downloadBlob(blob, `detected-${safeFileStem(st.fileName, "image")}.png`);
      toast("Detected image downloaded.");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  ui.dlJson.addEventListener("click", () => {
    if (!st.img) return;
    const names = getNames();
    const sel = getSelection();
    const shown = st.dets.filter((d) => sel.has(d.cls));
    const json = detectionsToJson(
      {
        mode: "image",
        source: st.fileName,
        dimensions: { width: st.img.naturalWidth, height: st.img.naturalHeight },
        model: engine.model ? engine.model.name : null,
        confidenceThreshold: store.get().confidence,
        iouThreshold: store.get().iou,
      },
      [{ frame: 1, timeSec: 0, dets: shown }],
      names
    );
    downloadBlob(new Blob([json], { type: "application/json" }), `${safeFileStem(st.fileName, "image")}-detections.json`);
    toast("Detection results exported (JSON).");
  });

  return {
    setActive(active) {
      st.active = active;
      view.hidden = !active;
      if (active && st.img) onCounts(st.dets.filter((d) => getSelection().has(d.cls)));
    },
    onSettingsOrClassesChanged() {
      if (!st.active || !st.img) return;
      clearTimeout(st.rerunTimer);
      // Redraw immediately for box/label visibility changes, then schedule re-inference for threshold/class updates.
      renderResults(st.dets);
      st.rerunTimer = setTimeout(() => runDetection({ record: false }), 90);
    },
    onModelReady() {
      if (st.active && st.img && !st.recordedForCurrent) runDetection({ record: true });
    },
    hasImage: () => Boolean(st.img),
    destroy() {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("fullscreenchange", syncFullscreenBtn);
      releaseImage();
      view.remove();
    },
  };
}
