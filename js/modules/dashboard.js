import { el, icon } from "../core/dom.js";
import { classColor, COCO_NAMES } from "../core/classes.js";
import {
  summarize, topClasses, dailyBuckets, timeAgo, formatDuration, formatCount, formatPercent, formatFps,
  sessionAvgConfidence, sessionFps, sessionDurationMs,
} from "../core/activity-stats.js";
import { chartsAvailable, chartTheme, prefersReducedMotion, activityChartConfig, distributionChartConfig } from "../core/charts.js";

let introPlayed = false;   // the frame-in animation plays once per page load, not on every visit

const KPIS = [
  { id: "sessions", tab: "Sessions", tone: "volume" },
  { id: "active", tab: "Active now", tone: "live" },
  { id: "detections", tab: "Detections", tone: "volume" },
  { id: "confidence", tab: "Avg confidence", tone: "quality" },
  { id: "speed", tab: "Processing speed", tone: "quality" },
];

export const dashboard = {
  id: "dashboard",
  title: "Dashboard",
  icon: "grid",

  mount(root, { engine, store, activity }) {
    const view = buildLayout();
    if (!introPlayed) { view.classList.add("intro"); introPlayed = true; }
    root.append(view);
    const $ = (sel) => view.querySelector(sel);

    const ui = {
      stripTitle: $("#strip-title"), stripSub: $("#strip-sub"), strip: $(".strip"),
      kpi: Object.fromEntries(KPIS.map((k) => [k.id, { val: $(`#kpi-${k.id}-val`), note: $(`#kpi-${k.id}-note`) }])),
      actEmpty: $("#act-empty"), actBox: $("#act-box"), actCanvas: $("#act-canvas"),
      distEmpty: $("#dist-empty"), distBox: $("#dist-box"), distCanvas: $("#dist-canvas"),
      chartNote: $("#chart-note"),
      top: $("#top-list"), topEmpty: $("#top-empty"),
      recent: $("#recent-list"), recentEmpty: $("#recent-empty"),
      notes: $("#dash-notes"),
    };

    const charts = { act: null, dist: null, actSig: "", distSig: "" };

    const colorFor = (name) => {
      const names = engine.model ? engine.model.spec.names : COCO_NAMES;
      const i = names.indexOf(name);
      if (i >= 0) return classColor(i);
      let h = 0;
      for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return classColor(h % 80);
    };

    /* ---------- header strip: model state + way into the workspace ---------- */
    function updateStrip(s = engine.status) {
      ui.strip.dataset.state = s.state;
      if (s.state === "ready" && engine.model) {
        const { name, spec } = engine.model;
        ui.stripTitle.textContent = `${name} is ready`;
        ui.stripSub.textContent = `${spec.nc} classes at ${spec.inW} × ${spec.inH}. Runs on this device; nothing is uploaded.`;
      } else if (s.state === "loading") {
        ui.stripTitle.textContent = `Loading model ${Math.round(s.progress * 100)}%`;
        ui.stripSub.textContent = s.message || "Preparing the detector";
      } else if (s.state === "error") {
        ui.stripTitle.textContent = "Model failed to load";
        ui.stripSub.textContent = s.message;
      } else {
        ui.stripTitle.textContent = "Starting the detector";
        ui.stripSub.textContent = "The model loads once, then runs offline in your browser.";
      }
    }

    /* ---------- numbers ---------- */
    function update() {
      const now = Date.now();
      const sessions = activity.sessions();
      const active = activity.active();
      const sum = summarize(sessions, active, now);
      const k = ui.kpi;

      k.sessions.val.textContent = formatCount(sum.sessions);
      k.sessions.note.textContent = sum.sessions ? `${formatCount(sum.sessionsLast7Days)} in the last 7 days` : "Run one in the workspace";

      k.active.val.textContent = String(sum.activeCount);
      const modeLabel = (m) => (m === "webcam" ? "Webcam" : m === "video" ? "Video" : "Image");
      k.active.note.textContent = sum.activeCount ? [...new Set(active.map((a) => modeLabel(a.mode)))].join(" and ") + " detecting" : "Nothing running";
      k.active.val.closest(".kpi").dataset.live = sum.activeCount ? "true" : "false";

      k.detections.val.textContent = formatCount(sum.detections);
      k.detections.note.textContent = sum.frames ? `Across ${formatCount(sum.frames)} frames` + (sum.uniqueObjects ? ` · ${formatCount(sum.uniqueObjects)} unique objects tracked` : "") : "No frames processed yet";

      k.confidence.val.textContent = formatPercent(sum.avgConfidence);
      k.confidence.note.textContent = sum.detections ? "Mean score of every detection" : "Appears after the first detection";

      const fps = sum.liveFps ?? sum.avgFps;
      k.speed.val.textContent = formatFps(fps);
      k.speed.note.textContent = sum.liveFps != null ? "Frames per second, live" : sum.avgFps != null ? "Frames per second, all sessions" : "Measured while detecting";

      renderCharts(sessions, sum, now);
      renderTop(sum);
      renderRecent(sessions, now);
      renderNotes();
    }

    function renderCharts(sessions, sum, now) {
      const hasSessions = sessions.length > 0;
      const hasObjects = sum.classes.length > 0;
      ui.actEmpty.hidden = hasSessions;
      ui.actBox.hidden = !hasSessions;
      ui.distEmpty.hidden = hasObjects;
      ui.distBox.hidden = !hasObjects;

      if (!chartsAvailable()) {
        ui.chartNote.hidden = false;
        ui.chartNote.textContent = "Charts couldn’t load, so the totals and lists on this page are shown without them.";
        ui.actBox.hidden = true; ui.distBox.hidden = true;
        return;
      }
      ui.chartNote.hidden = true;
      const theme = chartTheme(), motion = !prefersReducedMotion();

      if (hasSessions) {
        const buckets = dailyBuckets(sessions, 14, now);
        const sig = JSON.stringify(buckets.map((b) => [b.key, b.detections, b.sessions]));
        ui.actCanvas.setAttribute("aria-label", `Detections per day over the last 14 days. ${buckets.filter((b) => b.detections).map((b) => `${new Date(b.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${b.detections}`).join(", ") || "None in this period."}`);
        if (!charts.act) {
          charts.act = new globalThis.Chart(ui.actCanvas, activityChartConfig(buckets, theme, motion));
          charts.actSig = sig;
        } else if (sig !== charts.actSig) {
          const next = activityChartConfig(buckets, theme, false);
          charts.act.data.labels = next.data.labels;
          charts.act.data.datasets[0].data = next.data.datasets[0].data;
          charts.act.options.plugins.tooltip.callbacks = next.options.plugins.tooltip.callbacks;
          charts.act.update("none");
          charts.actSig = sig;
        }
      }

      if (hasObjects) {
        const items = topClasses(sum.classes, 6);
        const sig = JSON.stringify(items.map((i) => [i.name, i.count]));
        ui.distCanvas.setAttribute("aria-label", `Share of detections by object: ${items.map((i) => `${i.name} ${(i.share * 100).toFixed(0)}%`).join(", ")}.`);
        if (!charts.dist) {
          charts.dist = new globalThis.Chart(ui.distCanvas, distributionChartConfig(items, theme, colorFor, motion));
          charts.distSig = sig;
        } else if (sig !== charts.distSig) {
          charts.dist.destroy();
          charts.dist = new globalThis.Chart(ui.distCanvas, distributionChartConfig(items, theme, colorFor, false));
          charts.distSig = sig;
        }
      }
    }

    function destroyCharts() {
      for (const key of ["act", "dist"]) if (charts[key]) { charts[key].destroy(); charts[key] = null; }
      charts.actSig = charts.distSig = "";
    }

    function renderTop(sum) {
      const list = sum.classes.slice(0, 8);
      ui.topEmpty.hidden = list.length > 0;
      ui.top.hidden = list.length === 0;
      const max = list.length ? list[0].count : 1;
      ui.top.replaceChildren(...list.map((c) =>
        el("li", { class: "bar-row" },
          el("span", { class: "sw", style: `background:${colorFor(c.name)}` }),
          el("span", { class: "n" }, c.name),
          el("span", { class: "bar", "aria-hidden": "true" }, el("span", { style: `width:${Math.max(2, (c.count / max) * 100)}%;background:${colorFor(c.name)}` })),
          el("span", { class: "v" }, formatCount(c.count)),
          el("span", { class: "p" }, `${(c.share * 100).toFixed(c.share >= 0.1 ? 0 : 1)}%`))));
    }

    function renderRecent(sessions, now) {
      const list = sessions.slice(-8).reverse();
      ui.recentEmpty.hidden = list.length > 0;
      ui.recent.hidden = list.length === 0;
      ui.recent.replaceChildren(...list.map((s) => {
        const classes = Object.entries(s.classes).sort((a, b) => b[1] - a[1]);
        const what = s.detections === 0 ? "No objects found" : `${formatCount(s.detections)} ${s.detections === 1 ? "detection" : "detections"}: ${classes.slice(0, 3).map(([n]) => n).join(", ")}${classes.length > 3 ? ` +${classes.length - 3}` : ""}`;
        const conf = sessionAvgConfidence(s), fps = sessionFps(s);
        const meta = [formatDuration(sessionDurationMs(s)), fps != null && `${formatFps(fps)} FPS`, conf != null && `${formatPercent(conf)} confidence`].filter(Boolean).join("  ·  ");
        const modeInfo = s.mode === "webcam" ? ["camera", "Webcam"] : s.mode === "video" ? ["film", "Video file"] : ["image", "Image"];
        return el("li", { class: "recent-row" },
          el("span", { class: "mode", title: modeInfo[1] }, icon(modeInfo[0])),
          el("span", { class: "what" }, el("span", { class: "src" }, s.source || modeInfo[1]), el("span", { class: "sub" }, what), el("span", { class: "sub dim" }, meta)),
          el("time", { datetime: new Date(s.endedAt).toISOString() }, timeAgo(s.endedAt, now)));
      }));
    }

    function renderNotes() {
      const notes = [];
      if (!activity.persistent) notes.push("This browser is blocking local storage, so activity is kept only until you close the tab.");
      if (!store.get().recordActivity) notes.push(["Recording is switched off, so new sessions won’t appear here. Turn it on in ", el("a", { href: "#/settings" }, "Settings"), "."]);
      ui.notes.replaceChildren(...notes.map((n) => el("p", { class: "notice" }, n)));
    }

    /* ---------- lifecycle ---------- */
    const unsubActivity = activity.subscribe(update);
    const unsubEngine = engine.onStatus(updateStrip);
    const unsubStore = store.subscribe(renderNotes);
    const themeWatch = new MutationObserver(() => { destroyCharts(); update(); });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const tick = setInterval(update, 3000);   // keeps “time ago” fresh and lets stale live sessions expire
    update();

    return () => {
      clearInterval(tick);
      themeWatch.disconnect();
      unsubActivity(); unsubEngine(); unsubStore();
      destroyCharts();
    };
  },
};

function buildLayout() {
  const wrap = el("div", { class: "dash" });
  wrap.innerHTML = `
    <section class="strip" aria-label="Detector status">
      <div class="strip-text">
        <svg class="ic strip-ic" aria-hidden="true"><use href="#i-cube"/></svg>
        <div><p class="strip-title" id="strip-title">Starting the detector</p><p class="strip-sub" id="strip-sub"></p></div>
      </div>
      <a class="btn primary" href="#/workspace"><svg class="ic" aria-hidden="true"><use href="#i-viewfinder"/></svg>Open workspace</a>
    </section>

    <section class="kpis" aria-label="Summary">
      ${KPIS.map((k, i) => `
      <article class="kpi" data-tone="${k.tone}" style="--i:${i}">
        <h2 class="kpi-tab">${k.tab}</h2>
        <p class="kpi-val" id="kpi-${k.id}-val">0</p>
        <p class="kpi-note" id="kpi-${k.id}-note"></p>
      </article>`).join("")}
    </section>

    <p class="msg" id="chart-note" hidden></p>

    <div class="dash-grid">
      <section class="panel" aria-labelledby="act-title">
        <h2 id="act-title">Detections per day</h2>
        <p class="panel-sub">Last 14 days, counted when a session ends</p>
        <div class="chart-box" id="act-box" hidden><canvas id="act-canvas" role="img" aria-label="Detections per day"></canvas></div>
        <div class="empty" id="act-empty">
          <svg class="ic" aria-hidden="true"><use href="#i-viewfinder"/></svg>
          <p>No sessions yet. Start the webcam or a video in the workspace and each finished session appears here.</p>
        </div>
      </section>
      <section class="panel" aria-labelledby="dist-title">
        <h2 id="dist-title">Object distribution</h2>
        <p class="panel-sub">Share of all detections by class</p>
        <div class="chart-box dist" id="dist-box" hidden><canvas id="dist-canvas" role="img" aria-label="Object distribution"></canvas></div>
        <div class="empty" id="dist-empty"><p>No objects have been detected yet.</p></div>
      </section>
    </div>

    <div class="dash-grid two">
      <section class="panel" aria-labelledby="top-title">
        <h2 id="top-title">Most detected objects</h2>
        <p class="panel-sub">Total detections per class</p>
        <ol class="bars" id="top-list" hidden></ol>
        <div class="empty" id="top-empty"><p>Your most frequent objects show up after the first detection.</p></div>
      </section>
      <section class="panel" aria-labelledby="recent-title">
        <h2 id="recent-title">Recent activity</h2>
        <p class="panel-sub">Latest finished sessions</p>
        <ul class="recent" id="recent-list" hidden></ul>
        <div class="empty" id="recent-empty"><p>Finished sessions are listed here with their duration, speed and confidence.</p></div>
      </section>
    </div>

    <div id="dash-notes"></div>
    <p class="dash-foot">Detections are counted on every processed frame, so an object that stays in view is counted repeatedly; sessions run with tracking on also report unique objects. Figures are saved only in this browser and contain counts and timings, never frames or files.</p>`;
  return wrap;
}
