import { el } from "../core/dom.js";

const KEY = "yolovision.privacy.v1";

/**
 * "Blur people" switch. The blur is drawn onto the same canvas that screenshots and recorded video are taken from,
 * so exports are redacted too. Detection itself still runs on the original, unblurred frames, on this device.
 */
export function createPrivacyPanel({ aside, redraw }) {
  let cfg = { on: false, scope: "people" };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === "object") cfg = { on: raw.on === true, scope: raw.scope === "all" ? "all" : "people" };
  } catch { /* blocked or corrupt */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ } };

  const card = el("section", { class: "card", "aria-labelledby": "prv-title" });
  card.innerHTML = `
    <h2 id="prv-title">Privacy</h2>
    <label class="trk-switch"><input type="checkbox" id="prv-on"><span>Blur people</span></label>
    <p class="hint">Pixelates them in the preview, screenshots and exported video. Detection still runs on this device only.</p>
    <div class="field" id="prv-scope-wrap" style="margin-top:10px">
      <label for="prv-scope">What to blur</label>
      <select id="prv-scope"><option value="people">People only</option><option value="all">Every detected object</option></select>
      <p class="hint">Blur uses a lower confidence than the display threshold, so borderline people are covered too. For video files, “Every frame” is switched on so boxes match each frame.</p>
    </div>`;
  aside.append(card);
  const on = card.querySelector("#prv-on"), scope = card.querySelector("#prv-scope"), wrap = card.querySelector("#prv-scope-wrap");
  const sync = () => { on.checked = cfg.on; scope.value = cfg.scope; wrap.hidden = !cfg.on; };
  on.addEventListener("change", () => { cfg.on = on.checked; save(); sync(); redraw(); });
  scope.addEventListener("change", () => { cfg.scope = scope.value === "all" ? "all" : "people"; save(); redraw(); });
  sync();

  return {
    enabled: () => cfg.on,
    /** Should detections of this class be blurred? (class 0 is “person” in COCO models) */
    covers: (cls) => cfg.on && (cfg.scope === "all" || cls === 0),
    needsPeople: () => cfg.on && cfg.scope === "people",
    setVisible(v) { card.hidden = !v; },
    destroy() { card.remove(); },
  };
}
