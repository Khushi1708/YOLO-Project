import { el } from "../core/dom.js";
import { classColor } from "../core/classes.js";
import { Tracker, Counter } from "../inference/tracking.js";

const KEY = "yolovision.tracking.v1";
const MAX_SHAPES = 8;
const LINE_COLOR = "#FACC15";
const ZONE_COLOR = "#22D3EE";

const num = (v) => typeof v === "number" && Number.isFinite(v);
const pt = (p) => p && num(p.x) && num(p.y) ? { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) } : null;

function load() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY)); } catch { /* blocked or corrupt */ }
  const cfg = { enabled: false, lines: [], zones: [], nextId: 1 };
  if (!raw || typeof raw !== "object") return cfg;
  cfg.enabled = raw.enabled === true;
  for (const l of Array.isArray(raw.lines) ? raw.lines.slice(0, MAX_SHAPES) : []) {
    const a = pt(l && l.a), b = pt(l && l.b);
    if (a && b && num(l.id)) cfg.lines.push({ id: l.id, a, b });
  }
  for (const z of Array.isArray(raw.zones) ? raw.zones.slice(0, MAX_SHAPES) : []) {
    const pts = Array.isArray(z && z.pts) ? z.pts.map(pt).filter(Boolean) : [];
    if (pts.length >= 3 && pts.length <= 40 && num(z.id)) cfg.zones.push({ id: z.id, pts });
  }
  cfg.nextId = 1 + Math.max(0, ...cfg.lines.map((l) => l.id), ...cfg.zones.map((z) => z.id));
  return cfg;
}

const secs = (s) => (s == null ? "–" : `${s < 10 ? s.toFixed(1) : Math.round(s)} s`);

/**
 * Sidebar card + canvas overlay for tracking, counting lines and zones.
 * Shapes are stored in normalised (0..1) coordinates, so they stay put at any resolution.
 */
export function createTrackingPanel({ aside, canvas, isRunning, redraw, toast }) {
  const cfg = load();
  const tracker = new Tracker();
  const counter = new Counter();
  let tracked = [];
  let sum = { lines: [], zones: [] };
  let mode = null;          // null | "line" | "zone"
  let draft = null;         // shape being drawn
  let lastT = -Infinity, lastPaint = 0, trailing = 0;
  const subs = new Set();

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* storage unavailable */ } };

  /* ---------- sidebar card ---------- */
  const card = el("section", { class: "card track-card", "aria-labelledby": "trk-title" });
  card.innerHTML = `
    <h2 id="trk-title">Tracking &amp; counting</h2>
    <label class="trk-switch"><input type="checkbox" id="trk-on"><span>Track objects</span></label>
    <p class="hint">Gives each object a stable ID, so it is counted once instead of once per frame.</p>
    <div class="trk-body" id="trk-body">
      <div class="trk-tools">
        <button type="button" class="btn small" id="trk-line">Add line</button>
        <button type="button" class="btn small" id="trk-zone">Add zone</button>
        <button type="button" class="btn small primary" id="trk-done" hidden>Finish zone</button>
        <button type="button" class="btn small" id="trk-clear">Clear shapes</button>
      </div>
      <p class="hint" id="trk-hint" role="status" aria-live="polite"></p>
      <div class="trk-stats" id="trk-stats" aria-live="off"></div>
    </div>`;
  aside.append(card);
  const $ = (s) => card.querySelector(s);
  const ui = { on: $("#trk-on"), body: $("#trk-body"), line: $("#trk-line"), zone: $("#trk-zone"), done: $("#trk-done"), clear: $("#trk-clear"), hint: $("#trk-hint"), stats: $("#trk-stats") };

  const lineName = (id) => `Line ${cfg.lines.findIndex((l) => l.id === id) + 1}`;
  const zoneName = (id) => `Zone ${cfg.zones.findIndex((z) => z.id === id) + 1}`;

  function refreshSummary() { sum = counter.summary(cfg.lines, cfg.zones); }

  function renderStats(now = performance.now(), force = false) {
    if (!force && now - lastPaint < 250) {
      // repaint once more shortly after the last update, so the numbers never stay stale when a session stops
      if (!trailing) trailing = setTimeout(() => { trailing = 0; renderStats(performance.now(), true); }, 280);
      return;
    }
    lastPaint = now;
    refreshSummary();
    const rows = [];
    const row = (label, value) => el("div", { class: "trk-row" }, el("span", {}, label), el("strong", {}, value));
    const byCls = Object.entries(tracker.unique).map(([c, n]) => `${n} ${NAMES[c] ?? "class " + c}`).join(", ");
    rows.push(row("Unique objects", String(tracker.uniqueTotal)));
    if (byCls) rows.push(el("p", { class: "trk-sub" }, byCls));
    for (const l of sum.lines) rows.push(row(lineName(l.id), `In ${l.in} · Out ${l.out}`));
    for (const z of sum.zones) {
      rows.push(row(zoneName(z.id), `${z.now} inside · ${z.seen} visited`));
      if (z.avgDwell != null) rows.push(el("p", { class: "trk-sub" }, `Dwell: average ${secs(z.avgDwell)}, longest ${secs(z.maxDwell)}`));
    }
    ui.stats.replaceChildren(...rows);
  }
  let NAMES = [];

  function syncUi() {
    ui.on.checked = cfg.enabled;
    ui.body.hidden = !cfg.enabled;
    const can = isRunning();
    ui.line.disabled = ui.zone.disabled = !can || (cfg.lines.length >= MAX_SHAPES && mode === null);
    ui.line.setAttribute("aria-pressed", String(mode === "line"));
    ui.zone.setAttribute("aria-pressed", String(mode === "zone"));
    ui.done.hidden = mode !== "zone";
    ui.clear.disabled = !cfg.lines.length && !cfg.zones.length;
    ui.hint.textContent = mode === "line" ? "Drag across the video where objects should be counted."
      : mode === "zone" ? "Click to place corners. Double-click, Enter or “Finish zone” closes the shape. Esc cancels."
      : !can ? "Start the webcam or a video to draw lines and zones." : "";
    canvas.style.cursor = mode ? "crosshair" : "";
    canvas.style.touchAction = mode ? "none" : "";
    subs.forEach((fn) => fn());
  }

  function setMode(next) {
    mode = mode === next ? null : next;
    draft = null;
    syncUi();
    redraw();
  }

  /* ---------- pointer drawing ---------- */
  function toNorm(e) {
    const r = canvas.getBoundingClientRect();
    const s = Math.min(r.width / canvas.width, r.height / canvas.height);
    const dw = canvas.width * s, dh = canvas.height * s;
    return pt({ x: (e.clientX - r.left - (r.width - dw) / 2) / dw, y: (e.clientY - r.top - (r.height - dh) / 2) / dh });
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function commitZone() {
    if (!draft || draft.pts.length < 3) { toast("A zone needs at least three corners.", "error"); return; }
    cfg.zones.push({ id: cfg.nextId++, pts: draft.pts });
    finishDrawing();
  }
  function finishDrawing() { mode = null; draft = null; save(); syncUi(); renderStats(performance.now(), true); redraw(); }

  const onDown = (e) => {
    if (!mode || e.button > 0) return;
    const p = toNorm(e);
    if (mode === "line") {
      draft = { a: p, b: p };
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone: drawing still works */ }
    } else {
      draft = draft || { pts: [], hover: p };
      const last = draft.pts[draft.pts.length - 1];
      if (!last || dist(last, p) > 0.012) draft.pts.push(p);
    }
    redraw();
  };
  const onMove = (e) => {
    if (!mode || !draft) return;
    const p = toNorm(e);
    if (mode === "line") draft.b = p; else draft.hover = p;
    redraw();
  };
  const onUp = () => {
    if (mode !== "line" || !draft) return;
    if (dist(draft.a, draft.b) > 0.04) {
      cfg.lines.push({ id: cfg.nextId++, a: draft.a, b: draft.b });
      finishDrawing();
    } else { draft = null; redraw(); }
  };
  const onKey = (e) => {
    if (!mode) return;
    if (e.key === "Escape") { mode = null; draft = null; syncUi(); redraw(); }
    else if (e.key === "Enter" && mode === "zone") commitZone();
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("dblclick", () => { if (mode === "zone") commitZone(); });
  document.addEventListener("keydown", onKey);

  ui.on.addEventListener("change", () => {
    cfg.enabled = ui.on.checked;
    if (!cfg.enabled) { mode = null; draft = null; tracked = []; }
    save(); syncUi(); redraw();
  });
  ui.line.addEventListener("click", () => setMode("line"));
  ui.zone.addEventListener("click", () => setMode("zone"));
  ui.done.addEventListener("click", commitZone);
  ui.clear.addEventListener("click", () => {
    cfg.lines = []; cfg.zones = []; counter.reset(); mode = null; draft = null;
    save(); syncUi(); renderStats(performance.now(), true); redraw();
  });

  /* ---------- overlay drawing ---------- */
  function pill(g, text, x, y, color, fs) {
    const padX = Math.round(fs * 0.5), th = Math.round(fs * 1.6);
    const tw = Math.ceil(g.measureText(text).width) + padX * 2;
    const tx = Math.min(Math.max(2, x), Math.max(2, g.canvas.width - tw - 2));
    const ty = Math.min(Math.max(2, y), Math.max(2, g.canvas.height - th - 2));
    g.fillStyle = "rgba(5,8,15,.82)";
    g.fillRect(tx, ty, tw, th);
    g.fillStyle = color;
    g.fillRect(tx, ty, Math.max(3, fs * 0.18), th);
    g.fillStyle = "#F8FAFC";
    g.textBaseline = "middle";
    g.fillText(text, tx + padX + 2, ty + th / 2 + 1);
  }

  function polyPath(g, pts, W, H, close) {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x * W, p.y * H) : g.moveTo(p.x * W, p.y * H)));
    if (close) g.closePath();
  }

  function draw(g, k) {
    if (!cfg.enabled) return;
    const W = g.canvas.width, H = g.canvas.height;
    const lw = Math.max(2, W / 450), fs = Math.min(24, Math.max(12, Math.round(W / 70)));
    g.save();
    g.font = `620 ${fs}px "Hanken Grotesk", system-ui, sans-serif`;
    g.lineJoin = g.lineCap = "round";

    for (const z of sum.zones) {
      const def = cfg.zones.find((q) => q.id === z.id);
      if (!def) continue;
      polyPath(g, def.pts, W, H, true);
      g.fillStyle = z.now ? "rgba(34,211,238,.24)" : "rgba(34,211,238,.12)";
      g.fill();
      g.strokeStyle = ZONE_COLOR; g.lineWidth = lw; g.stroke();
      const top = def.pts.reduce((a, p) => (p.y < a.y ? p : a), def.pts[0]);
      pill(g, `${zoneName(z.id)} · ${z.now} inside`, top.x * W, top.y * H - fs * 1.7, ZONE_COLOR, fs);
    }

    for (const t of tracked) {                      // trails
      if (!t.trail || t.trail.length < 2) continue;
      g.strokeStyle = classColor(t.cls); g.lineWidth = lw;
      for (let i = 1; i < t.trail.length; i++) {
        g.globalAlpha = 0.15 + 0.7 * (i / t.trail.length);
        g.beginPath();
        g.moveTo(t.trail[i - 1][0] * k, t.trail[i - 1][1] * k);
        g.lineTo(t.trail[i][0] * k, t.trail[i][1] * k);
        g.stroke();
      }
      g.globalAlpha = 1;
    }

    for (const l of sum.lines) {
      const def = cfg.lines.find((q) => q.id === l.id);
      if (def) drawLine(g, def.a, def.b, W, H, lw, fs, `${lineName(l.id)}  In ${l.in} · Out ${l.out}`);
    }

    if (draft && mode === "line") drawLine(g, draft.a, draft.b, W, H, lw, fs, "");
    if (draft && mode === "zone") {
      const pts = draft.hover ? [...draft.pts, draft.hover] : draft.pts;
      polyPath(g, pts, W, H, false);
      g.strokeStyle = ZONE_COLOR; g.lineWidth = lw; g.setLineDash([lw * 3, lw * 2]); g.stroke(); g.setLineDash([]);
      g.fillStyle = ZONE_COLOR;
      for (const p of draft.pts) { g.beginPath(); g.arc(p.x * W, p.y * H, lw * 2, 0, 7); g.fill(); }
    }
    g.restore();
  }

  function drawLine(g, a, b, W, H, lw, fs, label) {
    const ax = a.x * W, ay = a.y * H, bx = b.x * W, by = b.y * H;
    g.strokeStyle = LINE_COLOR; g.lineWidth = lw * 1.5;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
    // arrow on the "in" side: the normal (-dy, dx) is the direction that counts as In
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, mx = (ax + bx) / 2, my = (ay + by) / 2, L = fs * 1.6;
    g.beginPath();
    g.moveTo(mx, my); g.lineTo(mx + nx * L, my + ny * L);
    g.moveTo(mx + nx * L, my + ny * L); g.lineTo(mx + nx * L * 0.65 + (dx / len) * L * 0.3, my + ny * L * 0.65 + (dy / len) * L * 0.3);
    g.moveTo(mx + nx * L, my + ny * L); g.lineTo(mx + nx * L * 0.65 - (dx / len) * L * 0.3, my + ny * L * 0.65 - (dy / len) * L * 0.3);
    g.stroke();
    if (label) pill(g, label, Math.min(ax, bx), Math.min(ay, by) - fs * 1.8, LINE_COLOR, fs);
  }

  /* ---------- API used by the workspace ---------- */
  return {
    enabled: () => cfg.enabled,
    setNames(n) { NAMES = n || []; },

    /** Feed one detection result. Returns the objects to draw, with stable `id`s when tracking is on. */
    update(dets, tSec, w, h) {
      if (!cfg.enabled) return dets;
      if (tSec < lastT - 0.5) { tracker.dropAll(); counter.dropAll(); }   // the video was scrubbed backwards
      lastT = tSec;
      tracked = tracker.update(dets);
      counter.update(tracked, tSec, w, h, cfg.lines, cfg.zones);
      refreshSummary();
      renderStats();
      return tracked;
    },
    draw,
    /** Lines and zones that exist now, for the alert rule editor. */
    shapes: () => ({ lines: cfg.lines.map((l) => ({ id: l.id, name: lineName(l.id) })), zones: cfg.zones.map((z) => ({ id: z.id, name: zoneName(z.id) })) }),
    /** What the alert rules look at: zone occupancy now and the last two minutes of crossing events. */
    alertContext: () => ({ zones: sum.zones, events: counter.recent }),
    onChange(fn) { subs.add(fn); return () => subs.delete(fn); },
    uniqueTotal: () => (cfg.enabled ? tracker.uniqueTotal : 0),

    /** Start a fresh session: IDs and counts restart, shapes are kept. */
    reset() {
      tracker.reset(); counter.reset(); tracked = []; lastT = -Infinity;
      renderStats(performance.now(), true);
    },
    /** Results for the JSON export, or null when tracking was off. */
    summary() {
      if (!cfg.enabled || !tracker.uniqueTotal && !counter.events.length) return null;
      refreshSummary();
      return {
        uniqueObjects: tracker.uniqueTotal,
        uniqueByClass: Object.fromEntries(Object.entries(tracker.unique).map(([c, n]) => [NAMES[c] ?? `class ${c}`, n])),
        lines: sum.lines.map((l) => ({ name: lineName(l.id), in: l.in, out: l.out })),
        zones: sum.zones.map((z) => ({ name: zoneName(z.id), insideNow: z.now, visited: z.seen, avgDwellSec: z.avgDwell, maxDwellSec: z.maxDwell })),
        events: counter.events.map((e) => ({ ...e, t: Number(e.t.toFixed(2)), cls: NAMES[e.cls] ?? e.cls })),
      };
    },

    setRunning() { if (!isRunning()) { mode = null; draft = null; } syncUi(); },
    setVisible(v) { card.hidden = !v; },
    destroy() {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      document.removeEventListener("keydown", onKey);
      clearTimeout(trailing);
      canvas.style.cursor = canvas.style.touchAction = "";
      card.remove();
    },
    _init() { syncUi(); renderStats(performance.now(), true); },
  };
}
