import { el } from "../core/dom.js";
import { RuleEngine, describe, message } from "../inference/rules.js";
import { fmtTime } from "../core/report.js";

const KEY = "yolovision.alerts.v1";
const MAX_RULES = 8;
const MAX_LOG = 100;

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

function loadRules() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY)); } catch { /* blocked or corrupt */ }
  const out = { rules: [], sound: true, nextId: 1 };
  if (!raw || typeof raw !== "object") return out;
  out.sound = raw.sound !== false;
  for (const r of Array.isArray(raw.rules) ? raw.rules.slice(0, MAX_RULES) : []) {
    if (!r || (r.type !== "zone" && r.type !== "line")) continue;
    const id = int(r.id, 1, 1e9), target = int(r.target, 1, 1e9), count = int(r.count, 1, 999), seconds = int(r.seconds, r.type === "line" ? 1 : 0, 3600);
    if (id === null || target === null || count === null || seconds === null) continue;
    out.rules.push({ id, type: r.type, target, count, seconds, dir: ["in", "out", "any"].includes(r.dir) ? r.dir : "any" });
  }
  out.nextId = 1 + Math.max(0, ...out.rules.map((r) => r.id));
  return out;
}

/** Alert rules on lines and zones, with a sound, a flash and a log. Needs tracking (it reads the counter). */
export function createAlertsPanel({ aside, tracking, flash }) {
  const cfg = loadRules();
  const engine = new RuleEngine();
  let log = [];
  let showing = true, formOpen = false, audio = null, lastBeat = 0;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ } };

  const card = el("section", { class: "card alerts-card", "aria-labelledby": "alr-title", hidden: true });
  card.innerHTML = `
    <h2 id="alr-title">Alerts</h2>
    <p class="hint" id="alr-intro">Get a sound and a log entry when a rule is met. Draw a line or zone first.</p>
    <ul class="alr-rules" id="alr-rules"></ul>
    <div class="alr-form" id="alr-form" hidden>
      <div class="field"><label for="alr-type">When</label>
        <select id="alr-type"><option value="zone">A zone is crowded</option><option value="line">A line is crossed repeatedly</option></select></div>
      <div class="field"><label for="alr-target">Where</label><select id="alr-target"></select></div>
      <div class="field" id="alr-dir-wrap" hidden><label for="alr-dir">Direction</label>
        <select id="alr-dir"><option value="any">Either direction</option><option value="in">In</option><option value="out">Out</option></select></div>
      <div class="alr-pair">
        <div class="field"><label for="alr-count" id="alr-count-lbl">At least this many inside</label><input type="number" id="alr-count" min="1" max="999" value="3"></div>
        <div class="field"><label for="alr-secs" id="alr-secs-lbl">For this long (s)</label><input type="number" id="alr-secs" min="0" max="3600" value="5"></div>
      </div>
      <p class="hint alr-error" id="alr-error" role="alert"></p>
      <div class="trk-tools"><button type="button" class="btn small primary" id="alr-save">Save alert</button><button type="button" class="btn small" id="alr-cancel">Cancel</button></div>
    </div>
    <div class="trk-tools"><button type="button" class="btn small" id="alr-add">Add alert</button>
      <label class="trk-switch alr-sound"><input type="checkbox" id="alr-sound"><span>Play sound</span></label></div>
    <h3 class="alr-h" id="alr-log-h" hidden>Alert log</h3>
    <ul class="alr-log" id="alr-log" aria-live="polite"></ul>`;
  aside.append(card);
  const $ = (s) => card.querySelector(s);
  const ui = { rules: $("#alr-rules"), form: $("#alr-form"), type: $("#alr-type"), target: $("#alr-target"), dirWrap: $("#alr-dir-wrap"), dir: $("#alr-dir"),
    count: $("#alr-count"), secs: $("#alr-secs"), countLbl: $("#alr-count-lbl"), secsLbl: $("#alr-secs-lbl"), err: $("#alr-error"), add: $("#alr-add"),
    sound: $("#alr-sound"), log: $("#alr-log"), logH: $("#alr-log-h"), intro: $("#alr-intro") };

  const nameOf = (r) => {
    const s = tracking.shapes();
    const hit = (r.type === "zone" ? s.zones : s.lines).find((q) => q.id === r.target);
    return hit ? hit.name : null;
  };

  function renderRules() {
    ui.rules.replaceChildren(...cfg.rules.map((r) => {
      const name = nameOf(r);
      return el("li", { class: "alr-rule" },
        el("span", {}, name ? describe(r, name) : "Shape deleted — this alert is paused"),
        el("button", { type: "button", class: "btn small", "aria-label": "Remove alert", onclick: () => { cfg.rules = cfg.rules.filter((q) => q.id !== r.id); save(); renderRules(); } }, "Remove"));
    }));
    const s = tracking.shapes();
    ui.add.disabled = cfg.rules.length >= MAX_RULES || (!s.zones.length && !s.lines.length);
  }

  function renderTargets() {
    const s = tracking.shapes();
    const list = ui.type.value === "zone" ? s.zones : s.lines;
    ui.target.replaceChildren(...(list.length ? list.map((q) => el("option", { value: String(q.id) }, q.name)) : [el("option", { value: "" }, ui.type.value === "zone" ? "Draw a zone first" : "Draw a line first")]));
    const isZone = ui.type.value === "zone";
    ui.dirWrap.hidden = isZone;
    ui.countLbl.textContent = isZone ? "At least this many inside" : "At least this many crossings";
    ui.secsLbl.textContent = isZone ? "For this long (s)" : "Within this time (s)";
    ui.secs.min = isZone ? "0" : "1";
  }

  function renderLog() {
    ui.logH.hidden = !log.length;
    ui.log.replaceChildren(...log.slice(-8).reverse().map((e) => el("li", {}, el("time", {}, fmtTime(e.t)), el("span", {}, e.message))));
  }

  function openForm(open) { formOpen = open; ui.form.hidden = !open; ui.err.textContent = ""; if (open) renderTargets(); }

  ui.type.addEventListener("change", renderTargets);
  ui.add.addEventListener("click", () => openForm(!formOpen));
  $("#alr-cancel").addEventListener("click", () => openForm(false));
  $("#alr-save").addEventListener("click", () => {
    const type = ui.type.value, target = Number(ui.target.value), count = Number(ui.count.value), seconds = Number(ui.secs.value);
    const lo = type === "line" ? 1 : 0;
    if (!Number.isInteger(target) || target < 1) { ui.err.textContent = `Draw a ${type} first.`; return; }
    if (!Number.isInteger(count) || count < 1 || count > 999) { ui.err.textContent = "Enter a count from 1 to 999."; return; }
    if (!Number.isInteger(seconds) || seconds < lo || seconds > 3600) { ui.err.textContent = `Enter a time from ${lo} to 3600 seconds.`; return; }
    cfg.rules.push({ id: cfg.nextId++, type, target, count, seconds, dir: type === "line" ? ui.dir.value : "any" });
    save(); openForm(false); renderRules();
  });
  ui.sound.addEventListener("change", () => { cfg.sound = ui.sound.checked; save(); });
  ui.sound.checked = cfg.sound;

  function beep() {
    const now = Date.now();
    if (!cfg.sound || now - lastBeat < 1000) return;
    lastBeat = now;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = audio || new AC();
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
      o.type = "sine"; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.4);
    } catch { /* audio blocked: the log and flash still work */ }
  }

  const syncVisible = () => { card.hidden = !(showing && tracking.enabled()); if (!card.hidden) { renderRules(); if (formOpen) renderTargets(); } };
  const unsub = tracking.onChange(syncVisible);
  renderRules(); renderLog(); syncVisible();

  return {
    /** @param {number} t clock for the rules (seconds); @param {number} sessionT time shown in the log */
    update(t, sessionT) {
      if (!tracking.enabled() || !cfg.rules.length) return [];
      const ctx = tracking.alertContext();
      const fired = engine.evaluate(cfg.rules, { t, ...ctx }).map(({ rule, value }) => ({ t: sessionT, message: message(rule, nameOf(rule) || "Shape", value) }));
      if (fired.length) {
        log.push(...fired);
        if (log.length > MAX_LOG) log = log.slice(-MAX_LOG);
        renderLog(); beep(); flash();
      }
      return fired;
    },
    reset() { engine.reset(); log = []; renderLog(); },
    entries: () => log.map((e) => ({ ...e })),
    setVisible(v) { showing = v; syncVisible(); },
    destroy() { unsub(); card.remove(); try { audio && audio.close(); } catch { /* ignore */ } },
  };
}
