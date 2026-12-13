import { el, icon } from "../core/dom.js";
import { classColor } from "../core/classes.js";
import { drawDetections } from "../core/render.js";
import { listCameras, openCameraStream, describeMediaError } from "../core/cameras.js";
import {
  canRecordCanvas, canvasToBlob, detectionsToCsv, detectionsToJson,
  downloadBlob, safeFileStem, supportedVideoMimeType,
} from "../core/media-export.js";
import { formatCount, formatFps, formatPercent } from "../core/activity-stats.js";
import { createImageMode } from "./image-mode.js";
import { createTrackingPanel } from "./tracking-panel.js";
import { createAlertsPanel } from "./alerts-panel.js";
import { createPrivacyPanel } from "./privacy-panel.js";
import { redactAll, redactDetections } from "../core/redact.js";
import { buildReportHtml } from "../core/report.js";

const MAX_CANVAS = 1280; // longest canvas side; boxes are still computed on the full-size frame
const MAX_FRAME_LOG = 10000;
const STEP_SEC = 1 / 30;

function formatVideoTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function initialModeFromHash() {
  const q = location.hash.split("?")[1] || "";
  const m = new URLSearchParams(q).get("mode");
  if (m === "image" || m === "img") return "img";
  if (m === "video" || m === "file") return "file";
  return "cam";
}

export const workspace = {
  id: "workspace",
  title: "Workspace",
  icon: "viewfinder",

  mount(root, { engine, store, activity, toast }) {
    root.append(buildLayout());
    const $ = (sel) => root.querySelector(sel);

    const canvas = $("#view-canvas");
    const g = canvas.getContext("2d");
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");

    const ui = {
      liveStageWrap: $("#live-stage-wrap"),
      stage: $("#live-stage"),
      empty: $("#stage-empty"),
      chip: $("#stage-chip"),
      hud: $("#hud"),
      fps: $("#hud-fps"),
      count: $("#hud-count"),
      ms: $("#hud-ms"),
      snapBtn: $("#snap-btn"),
      recBtn: $("#rec-btn"),
      recLabel: $("#rec-label"),
      fsBtn: $("#fs-btn"),
      go: $("#go"),
      pause: $("#pause"),
      file: $("#file"),
      fileName: $("#file-name"),
      fileWrap: $("#file-wrap"),
      camWrap: $("#cam-wrap"),
      camSelect: $("#cam-select"),
      msg: $("#msg"),
      conf: $("#conf"),
      confVal: $("#conf-val"),
      search: $("#cls-search"),
      list: $("#cls-list"),
      selCount: $("#cls-count"),
      all: $("#cls-all"),
      none: $("#cls-none"),
      radios: root.querySelectorAll('input[name="source"]'),
      vidBar: $("#vid-bar"),
      vidSeek: $("#vid-seek"),
      vidTime: $("#vid-time"),
      vidStep: $("#vid-step"),
      vidExact: $("#vid-exact"),
      vidDropOverlay: $("#vid-drop-overlay"),
      sessionStats: $("#session-stats"),
      statFrames: $("#stat-frames"),
      statDets: $("#stat-dets"),
      statPeak: $("#stat-peak"),
      statConf: $("#stat-conf"),
      statFps: $("#stat-fps"),
      dlJson: $("#res-dl-json"),
      dlCsv: $("#res-dl-csv"),
      dlReport: $("#res-dl-report"),
    };

    const st = {
      source: "cam",
      running: false,
      paused: false,
      stream: null,
      fileUrl: null,
      droppedFile: null,
      sourceName: "Webcam",
      dets: [],
      tracked: [],
      redact: [],
      gotResult: false,
      series: [], lastSample: -1, t0: 0, startedAtMs: 0, sessionDur: 0,
      peakCount: 0, peakT: 0, peakThumb: null, thumbs: [], blurUsed: false,
      raf: 0,
      gen: 0,
      lastStart: 0,
      lastResultAt: 0,
      fpsEma: 0,
      k: 1,
      seeking: false,
      exactBusy: false,
      recorder: null,
      recChunks: [],
      recMime: "",
      recSourceName: "",
      frameLog: [],
      runStats: { frames: 0, dets: 0, peak: 0, confSum: 0, fpsN: 0, fpsMs: 0 },
    };

    const rows = new Map(); // class index -> { row, input, count, n }
    let names = [];

    const say = (text, isErr = false) => {
      ui.msg.textContent = text;
      ui.msg.className = "msg" + (isErr ? " err" : "");
    };
    const selection = () => new Set(store.get().classes.filter((i) => i < names.length));
    const enabledIds = () => [...selection()];

    /* ---------- class list ---------- */
    function buildClassList() {
      names = engine.model ? engine.model.spec.names : [];
      tracking.setNames(names);
      rows.clear();
      if (!names.length) {
        ui.list.replaceChildren(el("p", { class: "cls-empty" }, "Classes appear once the model has loaded."));
        ui.search.disabled = ui.all.disabled = ui.none.disabled = true;
        ui.selCount.textContent = "";
        return;
      }
      ui.search.disabled = ui.all.disabled = ui.none.disabled = false;
      const frag = document.createDocumentFragment();
      names.forEach((name, i) => {
        const input = el("input", { type: "checkbox", "aria-label": name });
        const count = el("span", { class: "c zero", "aria-hidden": "true" }, "0");
        const row = el(
          "label",
          { class: "cls" },
          input,
          el("span", { class: "sw", style: `background:${classColor(i)}` }),
          el("span", { class: "n" }, name),
          count
        );
        input.addEventListener("change", () => {
          const s = selection();
          input.checked ? s.add(i) : s.delete(i);
          store.set({ classes: [...s] });
        });
        rows.set(i, { row, input, count, n: 0 });
        frag.append(row);
      });
      ui.list.replaceChildren(frag, el("p", { class: "cls-empty", id: "cls-none-found", hidden: true }, "No classes match your search."));
      syncChecks();
    }

    function syncChecks() {
      const sel = selection();
      for (const [i, r] of rows) r.input.checked = sel.has(i);
      ui.selCount.textContent = names.length ? `${sel.size} of ${names.length} selected` : "";
    }

    function applyFilter() {
      const q = ui.search.value.trim().toLowerCase();
      let shown = 0;
      for (const [i, r] of rows) {
        const hit = !q || names[i].toLowerCase().includes(q);
        r.row.hidden = !hit;
        if (hit) shown++;
      }
      const none = ui.list.querySelector("#cls-none-found");
      if (none) none.hidden = shown !== 0;
    }

    function setVisible(checked) {
      const s = selection();
      for (const [i, r] of rows) if (!r.row.hidden) checked ? s.add(i) : s.delete(i);
      store.set({ classes: [...s] });
    }

    function showCounts(dets) {
      const counts = new Map();
      for (const d of dets) counts.set(d.cls, (counts.get(d.cls) || 0) + 1);
      for (const [i, r] of rows) {
        const n = counts.get(i) || 0;
        if (n !== r.n) {
          r.n = n;
          r.count.textContent = n;
          r.count.classList.toggle("zero", n === 0);
        }
      }
      ui.count.textContent = `${dets.length} ${dets.length === 1 ? "object" : "objects"}`;
    }

    /* ---------- camera list ---------- */
    async function refreshCameras() {
      const cams = await listCameras();
      const curId = store.get().cameraId;
      ui.camSelect.replaceChildren(
        el("option", { value: "", selected: !curId }, "Default camera"),
        ...cams.map((c) => el("option", { value: c.deviceId, selected: c.deviceId && c.deviceId === curId }, c.label))
      );
      ui.camWrap.hidden = st.source !== "cam" || cams.length === 0;
    }

    /* ---------- session stats & results export ---------- */
    function resetRunStats() {
      st.frameLog = [];
      st.runStats = { frames: 0, dets: 0, peak: 0, confSum: 0, fpsN: 0, fpsMs: 0 };
      ui.sessionStats.hidden = true;
      ui.dlJson.disabled = true;
      ui.dlCsv.disabled = true;
      ui.dlReport.disabled = true;
      st.series = []; st.lastSample = -1; st.sessionDur = 0; st.startedAtMs = Date.now(); st.t0 = performance.now() / 1000;
      st.peakCount = 0; st.peakT = 0; st.peakThumb = null; st.thumbs = []; st.blurUsed = false;
    }

    function updateRunStats(shown, dtMs) {
      const rs = st.runStats;
      rs.frames++;
      rs.dets += shown.length;
      if (shown.length > rs.peak) rs.peak = shown.length;
      for (const d of shown) rs.confSum += d.score;
      if (dtMs > 0 && dtMs < 5000) { rs.fpsN++; rs.fpsMs += dtMs; }

      if (st.frameLog.length < MAX_FRAME_LOG) {
        st.frameLog.push({
          frame: rs.frames,
          timeSec: st.source === "file" && Number.isFinite(video.currentTime) ? video.currentTime : (rs.fpsMs / 1000),
          dets: shown.map((d) => ({ id: d.id, cls: d.cls, score: d.score, x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 })),
        });
      }

      ui.sessionStats.hidden = false;
      ui.statFrames.textContent = formatCount(rs.frames);
      ui.statDets.textContent = formatCount(rs.dets);
      ui.statPeak.textContent = formatCount(rs.peak);
      ui.statConf.textContent = rs.dets ? formatPercent(rs.confSum / rs.dets) : "–";
      const fps = rs.fpsMs > 0 ? (rs.fpsN / rs.fpsMs) * 1000 : null;
      ui.statFps.textContent = fps != null ? `${formatFps(fps)} FPS` : "–";
      ui.dlJson.disabled = st.frameLog.length === 0;
      ui.dlCsv.disabled = st.frameLog.length === 0;
      ui.dlReport.disabled = st.frameLog.length === 0;
    }

    /* ---------- video recording / export ---------- */
    const recordSupported = canRecordCanvas(canvas);

    function syncRecordBtn() {
      const rec = Boolean(st.recorder && st.recorder.state === "recording");
      ui.recBtn.classList.toggle("danger", rec);
      ui.recBtn.setAttribute("aria-pressed", String(rec));
      ui.recLabel.textContent = rec ? "Stop export" : st.source === "file" ? "Export video" : "Record";
      if (!recordSupported) {
        ui.recBtn.disabled = true;
        ui.recBtn.title = "Video export requires MediaRecorder and canvas.captureStream(), which this browser doesn’t support.";
      } else {
        const hasVideo = Boolean(chosenVideoFile());
        ui.recBtn.disabled = !st.running && (st.source !== "file" || !hasVideo || !engine.ready);
        ui.recBtn.title = rec ? "Stop recording and download WebM video" : "Record annotated video output (WebM)";
      }
    }

    function startRecording() {
      if (!recordSupported || (st.recorder && st.recorder.state === "recording")) return;
      const mime = supportedVideoMimeType();
      if (!mime) {
        toast("Video export isn’t supported in this browser.", "error");
        return;
      }
      try {
        const stream = canvas.captureStream(30);
        const rec = new MediaRecorder(stream, { mimeType: mime });
        st.recChunks = [];
        st.recMime = mime;
        st.recSourceName = st.sourceName || st.source;
        rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) st.recChunks.push(e.data); };
        rec.onstop = () => {
          const chunks = st.recChunks;
          st.recChunks = [];
          st.recorder = null;
          syncRecordBtn();
          if (chunks.length) {
            const ext = st.recMime.includes("mp4") ? "mp4" : "webm";
            const blob = new Blob(chunks, { type: st.recMime || "video/webm" });
            downloadBlob(blob, `annotated-${safeFileStem(st.recSourceName, "video")}.${ext}`);
            toast("Processed video exported.");
          }
        };
        rec.start(250);
        st.recorder = rec;
        syncRecordBtn();
      } catch (err) {
        console.error(err);
        toast(`Couldn’t start video export: ${err.message}`, "error");
      }
    }

    function stopRecording() {
      if (st.recorder && st.recorder.state !== "inactive") {
        try { st.recorder.stop(); } catch { /* ignore */ }
      }
    }

    /* ---------- image mode ---------- */
    const imageMode = createImageMode({
      container: root.querySelector(".stage-card"),
      engine,
      store,
      activity,
      toast,
      getNames: () => names,
      getSelection: selection,
      onCounts: showCounts,
      onMessage: say,
    });

    /* ---------- tracking & counting ---------- */
    const tracking = createTrackingPanel({
      aside: root.querySelector(".side"),
      canvas,
      isRunning: () => st.running,
      redraw: () => { if (st.running && st.paused) renderCurrentFrame(); },
      toast,
    });
    const alerts = createAlertsPanel({
      aside: root.querySelector(".side"),
      tracking,
      flash: () => { ui.stage.classList.add("alert-flash"); setTimeout(() => ui.stage.classList.remove("alert-flash"), 900); },
    });
    const privacy = createPrivacyPanel({
      aside: root.querySelector(".side"),
      redraw: () => { if (st.running && st.paused) renderCurrentFrame(); },
    });
    // blur also needs the person class detected, even when the person checkbox is off, and a lower threshold so borderline people are covered
    const detectIds = () => {
      const ids = enabledIds();
      return privacy.needsPeople() && names[0] === "person" && !ids.includes(0) ? [...ids, 0] : ids;
    };
    const detectThreshold = (s) => (privacy.enabled() ? Math.min(s.confidence, 0.3) : s.confidence);
    // seconds into the session: video time for files, elapsed wall-clock time for the webcam
    const sessionTime = () => (st.source === "file" ? (Number.isFinite(video.currentTime) ? video.currentTime : 0) : performance.now() / 1000 - st.t0);
    function capture(label) {
      try {
        const w = 360, c = document.createElement("canvas");
        c.width = w; c.height = Math.max(1, Math.round((canvas.height * w) / canvas.width));
        c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
        return { label, src: c.toDataURL("image/jpeg", 0.72) };
      } catch { return null; }
    }
    // video time when scrubbing a file, wall-clock for the webcam: dwell times are in real seconds either way
    const clock = () => (st.source === "file" && Number.isFinite(video.currentTime) ? video.currentTime : performance.now() / 1000);

    /* ---------- run state ---------- */
    function setRunning(running) {
      st.running = running;
      tracking.setRunning();
      ui.go.replaceChildren(icon(running ? "stop" : "play", "fill"), running ? "Stop" : "Start");
      ui.go.classList.toggle("danger", running);
      ui.go.classList.toggle("primary", !running);
      ui.pause.disabled = !running;
      ui.pause.replaceChildren(icon(st.paused ? "play" : "pause", st.paused ? "fill" : ""), st.paused ? "Resume" : "Pause");
      ui.snapBtn.disabled = !running;
      ui.radios.forEach((r) => (r.disabled = running));
      ui.file.disabled = running;
      ui.hud.hidden = !running;
      ui.empty.hidden = running;
      ui.vidBar.hidden = !(running && st.source === "file");
      ui.vidStep.disabled = !(running && st.source === "file" && st.paused);
      ui.chip.dataset.state = !running ? "idle" : st.paused ? "paused" : "live";
      ui.chip.textContent = !running ? "Idle" : `${st.source === "cam" ? "Webcam" : "Video"} · ${st.paused ? "Paused" : "Live"}`;
      if (!running) g.clearRect(0, 0, canvas.width, canvas.height);
      syncRecordBtn();
    }

    function releaseSource() {
      cancelAnimationFrame(st.raf);
      st.raf = 0;
      video.pause();
      if (st.stream) {
        st.stream.getTracks().forEach((t) => t.stop());
        st.stream = null;
      }
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
      if (st.fileUrl) {
        URL.revokeObjectURL(st.fileUrl);
        st.fileUrl = null;
      }
    }

    function finish(message, isErr = false) {
      stopRecording();
      activity.setUnique?.(tracking.uniqueTotal());
      activity.end();
      st.gen++;
      st.paused = false;
      st.exactBusy = false;
      st.dets = [];
      releaseSource();
      setRunning(false);
      showCounts([]);
      ui.go.disabled = !engine.ready;
      if (message !== undefined) say(message, isErr);
    }

    function chosenVideoFile() {
      return ui.file.files[0] || st.droppedFile;
    }

    async function start({ recordOnStart = false } = {}) {
      if (!engine.ready) { say("The model is still loading. Try again in a moment.", true); return; }
      if (!enabledIds().length) { say("Select at least one class to detect.", true); return; }
      const source = root.querySelector('input[name="source"]:checked').value;
      if (source === "img") return;
      let file = null;
      if (source === "file") {
        file = chosenVideoFile();
        if (!file) { say("Choose a video file first.", true); return; }
      }
      say("");
      if (source === "file" && privacy.enabled()) ui.vidExact.checked = true;   // boxes must match each frame, or blur lags behind movement
      ui.go.disabled = true;
      try {
        if (source === "cam") {
          const preferredId = store.get().cameraId;
          const res = await openCameraStream(preferredId);
          st.stream = res.stream;
          if (res.fellBack && preferredId) {
            store.set({ cameraId: "" });
            toast("Preferred camera unavailable; switched to default camera.");
          }
          video.srcObject = st.stream;
          refreshCameras();
        } else {
          st.fileUrl = URL.createObjectURL(file);
          video.src = st.fileUrl;
        }
        await video.play();
        if (!video.videoWidth) {
          await new Promise((res, rej) => {
            video.onloadedmetadata = res;
            video.onerror = () => rej(new Error("unplayable"));
          });
        }
      } catch (err) {
        console.error(err);
        releaseSource();
        ui.go.disabled = !engine.ready;
        say(describeMediaError(err, source), true);
        return;
      }

      const vw = video.videoWidth, vh = video.videoHeight;
      st.k = Math.min(1, MAX_CANVAS / Math.max(vw, vh));
      canvas.width = Math.round(vw * st.k);
      canvas.height = Math.round(vh * st.k);
      video.onerror = () => finish("Playback failed. The video may be corrupt or use an unsupported codec.", true);

      st.gen++;
      st.dets = [];
      st.tracked = [];
      st.redact = [];
      st.gotResult = false;
      tracking.reset();
      alerts.reset();
      st.lastStart = 0;
      st.lastResultAt = 0;
      st.fpsEma = 0;
      st.paused = false;
      st.exactBusy = false;
      st.source = source;
      st.sourceName = source === "cam" ? "Webcam" : file.name;
      resetRunStats();

      ui.fps.textContent = "– FPS";
      ui.ms.textContent = "– ms";
      syncVideoTimeline();

      activity.begin({ mode: source === "cam" ? "webcam" : "video", source: st.sourceName });
      setRunning(true);
      ui.go.disabled = false;
      say("Detecting on this device.");

      if (recordOnStart) startRecording();

      if (source === "file" && ui.vidExact.checked) {
        video.pause();
        runSequentialStep(st.gen);
      } else {
        st.raf = requestAnimationFrame(tick);
      }
    }

    function togglePause() {
      if (!st.running) return;
      st.paused = !st.paused;
      st.lastResultAt = 0; // the gap while paused is not processing time
      if (st.paused) {
        cancelAnimationFrame(st.raf);
        st.raf = 0;
        video.pause();
        say("Paused.");
      } else if (st.source === "file" && ui.vidExact.checked) {
        say("Processing frame by frame on this device.");
        setRunning(true);
        runSequentialStep(st.gen);
        return;
      } else {
        video.play().catch(() => { });
        say("Detecting on this device.");
        st.raf = requestAnimationFrame(tick);
      }
      setRunning(true);
    }

    /* ---------- frame rendering & detection ---------- */
    function renderCurrentFrame() {
      if (video.readyState < 2) return;
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (privacy.enabled()) {
        if (!st.gotResult) redactAll(g);                      // nothing is detected yet: show nothing recognisable
        else redactDetections(g, st.redact.filter((d) => privacy.covers(d.cls)), st.k);
      }
      const s = store.get(), sel = selection();
      const base = tracking.enabled() ? st.tracked : st.dets;
      drawDetections(g, base.filter((d) => sel.has(d.cls)), {
        names, scale: st.k, showBoxes: s.showBoxes, showLabels: s.showLabels,
      });
      tracking.draw(g, st.k);
    }

    function applyDetectionResult(r, gen) {
      if (!r || gen !== st.gen || !st.running) return;
      st.dets = r.dets;
      const t = performance.now();
      const dt = st.lastResultAt ? t - st.lastResultAt : null;
      if (st.lastResultAt) {
        const inst = 1000 / Math.max(1, t - st.lastResultAt);
        st.fpsEma = st.fpsEma ? st.fpsEma * 0.8 + inst * 0.2 : inst;
        ui.fps.textContent = st.fpsEma.toFixed(1) + " FPS";
      }
      st.lastResultAt = t;
      ui.ms.textContent = Math.round(r.prepMs + r.inferMs + r.decodeMs) + " ms";
      const sel = selection();
      const cs = store.get();
      st.gotResult = true;
      st.redact = r.dets.filter((d) => privacy.covers(d.cls));
      if (privacy.enabled()) st.blurUsed = true;
      const picked = r.dets.filter((d) => sel.has(d.cls) && d.score >= cs.confidence);
      const shown = tracking.update(picked, clock(), video.videoWidth, video.videoHeight);
      st.tracked = shown;
      const sT = sessionTime();
      st.sessionDur = sT;
      if (sT < st.lastSample - 0.5) st.lastSample = sT;
      if (st.lastSample < 0 || sT - st.lastSample >= 1) { if (st.series.length < 3600) st.series.push([sT, shown.length]); st.lastSample = sT; }
      const fired = alerts.update(clock(), sT);
      showCounts(shown);
      activity.record(shown, names, dt);
      updateRunStats(shown, dt);
      renderCurrentFrame();
      for (const a of fired) if (st.thumbs.length < 6) { const t = capture(a.message); if (t) st.thumbs.push(t); }
      if (shown.length > st.peakCount) {
        st.peakCount = shown.length; st.peakT = sT;
        st.peakThumb = capture(`Busiest moment: ${shown.length} ${shown.length === 1 ? "object" : "objects"} at ${Math.floor(sT / 60)}:${String(Math.floor(sT % 60)).padStart(2, "0")}`);
      }
    }

    function tick(now) {
      st.raf = 0;
      if (!st.running || st.paused) return;
      if (st.source === "file" && ui.vidExact.checked) return;
      if (video.readyState >= 2) {
        renderCurrentFrame();
        syncVideoTimeline();
        maybeDetect(now);
      }
      if (video.ended) {
        finish("Video finished.");
        return;
      }
      st.raf = requestAnimationFrame(tick);
    }

    function maybeDetect(now) {
      if (engine.busy) return;
      const s = store.get();
      if (now - st.lastStart < s.intervalMs) return;
      const ids = enabledIds();
      if (!ids.length) return;
      st.lastStart = now;
      const gen = st.gen;
      engine.detect(video, { threshold: detectThreshold(s), iou: s.iou, classIds: detectIds() })
        .then((r) => applyDetectionResult(r, gen))
        .catch((err) => {
          if (gen !== st.gen) return;
          console.error(err);
          finish(`Detection stopped: ${err.message}`, true);
        });
    }

    /* ---------- video timeline & frame-by-frame processing ---------- */
    function syncVideoTimeline() {
      if (st.source !== "file") return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      if (!st.seeking) {
        ui.vidSeek.max = String(dur || 1);
        ui.vidSeek.value = String(Math.min(cur, dur || 1));
      }
      ui.vidTime.textContent = `${formatVideoTime(cur)} / ${formatVideoTime(dur)}`;
    }

    function seekVideoTo(targetSec) {
      return new Promise((resolve) => {
        const clamped = Math.max(0, Math.min(Number.isFinite(video.duration) ? video.duration : targetSec, targetSec));
        let done = false;
        const finishSeek = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          video.removeEventListener("seeked", finishSeek);
          resolve();
        };
        const timer = setTimeout(finishSeek, 350);
        video.addEventListener("seeked", finishSeek, { once: true });
        video.currentTime = clamped;
      });
    }

    async function detectSingleFrame() {
      const gen = st.gen;
      while (engine.busy) {
        if (!st.running || gen !== st.gen) return;
        await new Promise((r) => setTimeout(r, 20));
      }
      if (!st.running || gen !== st.gen) return;
      const s = store.get();
      const ids = enabledIds();
      if (!ids.length) return;
      try {
        const r = await engine.detect(video, { threshold: detectThreshold(s), iou: s.iou, classIds: detectIds() });
        applyDetectionResult(r, gen);
      } catch (err) {
        if (gen === st.gen) finish(`Detection stopped: ${err.message}`, true);
      }
    }

    async function runSequentialStep(gen) {
      if (!st.running || st.paused || gen !== st.gen || st.source !== "file" || !ui.vidExact.checked) return;
      if (st.exactBusy) return;
      st.exactBusy = true;
      try {
        await detectSingleFrame();
        if (!st.running || st.paused || gen !== st.gen || !ui.vidExact.checked) return;
        syncVideoTimeline();
        const dur = video.duration;
        if (video.ended || (Number.isFinite(dur) && dur > 0 && video.currentTime + STEP_SEC >= dur)) {
          finish("Video finished.");
          return;
        }
        await seekVideoTo(video.currentTime + STEP_SEC);
      } finally {
        st.exactBusy = false;
      }
      if (st.running && !st.paused && gen === st.gen && ui.vidExact.checked) {
        requestAnimationFrame(() => runSequentialStep(gen));
      }
    }

    /* ---------- source switching ---------- */
    function applySourceUI(mode) {
      st.source = mode;
      const isImg = mode === "img";
      tracking.setVisible(!isImg);
      alerts.setVisible(!isImg);
      privacy.setVisible(!isImg);
      ui.liveStageWrap.hidden = isImg;
      imageMode.setActive(isImg);
      if (isImg) {
        ui.sessionStats.hidden = true;
        ui.fileWrap.hidden = true;
        ui.camWrap.hidden = true;
        say("");
        return;
      }
      ui.fileWrap.hidden = mode !== "file";
      ui.sessionStats.hidden = st.frameLog.length === 0;
      refreshCameras();
      ui.empty.querySelector("p").textContent = mode === "cam"
        ? "Start the webcam to detect objects live."
        : "Drop a video file here or click Browse, then press Start.";
      syncRecordBtn();
    }

    /* ---------- wiring ---------- */
    ui.go.addEventListener("click", () => (st.running ? finish("Stopped.") : start()));
    ui.pause.addEventListener("click", togglePause);

    ui.radios.forEach((r) => r.addEventListener("change", () => {
      if (r.checked) applySourceUI(r.value);
    }));

    ui.file.addEventListener("change", () => {
      st.droppedFile = null;
      const f = ui.file.files[0];
      ui.fileName.textContent = f ? f.name : "Choose video";
      say("");
      syncRecordBtn();
    });

    ui.camSelect.addEventListener("change", () => {
      store.set({ cameraId: ui.camSelect.value });
      if (st.running && st.source === "cam") {
        finish();
        start();
      }
    });

    ui.snapBtn.addEventListener("click", async () => {
      if (!st.running) return;
      try {
        renderCurrentFrame();
        const blob = await canvasToBlob(canvas, "image/png");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        downloadBlob(blob, `yolo-vision-${safeFileStem(st.sourceName, st.source)}-${stamp}.png`);
        ui.stage.classList.add("flash");
        setTimeout(() => ui.stage.classList.remove("flash"), 220);
        toast("Screenshot saved.");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    ui.recBtn.addEventListener("click", () => {
      if (!recordSupported) return;
      if (st.recorder && st.recorder.state === "recording") {
        stopRecording();
      } else if (st.running) {
        startRecording();
      } else if (st.source === "file") {
        start({ recordOnStart: true });
      }
    });

    function syncFullscreenBtn() {
      const isFs = document.fullscreenElement === ui.stage || ui.stage.classList.contains("is-fullscreen");
      ui.fsBtn.setAttribute("aria-pressed", String(isFs));
      ui.fsBtn.replaceChildren(icon(isFs ? "compress" : "expand"));
    }
    ui.fsBtn.addEventListener("click", async () => {
      if (document.fullscreenElement === ui.stage) {
        await document.exitFullscreen?.().catch(() => { });
        return;
      }
      if (ui.stage.classList.contains("is-fullscreen")) {
        ui.stage.classList.remove("is-fullscreen");
        syncFullscreenBtn();
        return;
      }
      if (typeof ui.stage.requestFullscreen === "function") {
        try { await ui.stage.requestFullscreen(); return; } catch { /* fallback below */ }
      }
      ui.stage.classList.add("is-fullscreen");
      syncFullscreenBtn();
    });
    document.addEventListener("fullscreenchange", syncFullscreenBtn);

    /* ---------- video timeline & drop ---------- */
    ui.vidSeek.addEventListener("input", () => {
      st.seeking = true;
      ui.vidTime.textContent = `${formatVideoTime(Number(ui.vidSeek.value))} / ${formatVideoTime(video.duration)}`;
    });
    ui.vidSeek.addEventListener("change", async () => {
      if (!st.running || st.source !== "file") { st.seeking = false; return; }
      await seekVideoTo(Number(ui.vidSeek.value));
      st.seeking = false;
      syncVideoTimeline();
      renderCurrentFrame();
      if (st.paused) await detectSingleFrame();
    });
    ui.vidStep.addEventListener("click", async () => {
      if (!st.running || !st.paused || st.source !== "file") return;
      const next = (Number.isFinite(video.currentTime) ? video.currentTime : 0) + STEP_SEC;
      await seekVideoTo(next);
      syncVideoTimeline();
      renderCurrentFrame();
      await detectSingleFrame();
      if (video.ended) finish("Video finished.");
    });
    ui.vidExact.addEventListener("change", () => {
      if (!st.running || st.source !== "file" || st.paused) return;
      if (ui.vidExact.checked) {
        cancelAnimationFrame(st.raf);
        st.raf = 0;
        video.pause();
        say("Processing frame by frame on this device.");
        runSequentialStep(st.gen);
      } else {
        video.play().catch(() => { });
        say("Detecting on this device.");
        st.raf = requestAnimationFrame(tick);
      }
    });

    let vidDragDepth = 0;
    ui.stage.addEventListener("dragenter", (e) => {
      if (st.source !== "file" || st.running) return;
      e.preventDefault();
      vidDragDepth++;
      ui.stage.dataset.drag = "true";
      ui.vidDropOverlay.hidden = false;
    });
    ui.stage.addEventListener("dragover", (e) => {
      if (st.source !== "file" || st.running) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    });
    ui.stage.addEventListener("dragleave", () => {
      if (st.source !== "file" || st.running) return;
      vidDragDepth = Math.max(0, vidDragDepth - 1);
      if (vidDragDepth === 0) {
        delete ui.stage.dataset.drag;
        ui.vidDropOverlay.hidden = true;
      }
    });
    ui.stage.addEventListener("drop", (e) => {
      if (st.source !== "file" || st.running) return;
      e.preventDefault();
      vidDragDepth = 0;
      delete ui.stage.dataset.drag;
      ui.vidDropOverlay.hidden = true;
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      if (!f.type.startsWith("video/") && !/\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(f.name || "")) {
        say("Please drop a video file (MP4, WebM, MOV, MKV, or AVI).", true);
        return;
      }
      st.droppedFile = f;
      ui.fileName.textContent = f.name;
      say(`Ready to process ${f.name}. Press Start.`);
      syncRecordBtn();
    });

    ui.dlJson.addEventListener("click", () => {
      if (!st.frameLog.length) return;
      const json = detectionsToJson(
        {
          mode: st.source === "cam" ? "webcam" : "video",
          source: st.sourceName,
          model: engine.model ? engine.model.name : null,
          confidenceThreshold: store.get().confidence,
          iouThreshold: store.get().iou,
          tracking: tracking.summary(),
          ...(alerts.entries().length ? { alerts: alerts.entries() } : {}),
        },
        st.frameLog,
        names
      );
      downloadBlob(new Blob([json], { type: "application/json" }), `${safeFileStem(st.sourceName, "detections")}-results.json`);
      toast("Detection results exported (JSON).");
    });

    ui.dlReport.addEventListener("click", () => {
      if (!st.frameLog.length) return;
      const html = buildReportHtml({
        title: "Session report",
        source: st.sourceName,
        mode: st.source === "cam" ? "Webcam" : "Video file",
        startedAt: st.startedAtMs,
        durationSec: st.sessionDur,
        frames: st.runStats.frames,
        model: engine.model ? engine.model.name : "",
        confidence: store.get().confidence,
        blurred: st.blurUsed,
        tracking: tracking.summary(),
        series: st.series,
        peak: { count: st.peakCount, t: st.peakT },
        alerts: alerts.entries(),
        thumbs: [...(st.peakThumb ? [st.peakThumb] : []), ...st.thumbs],
      });
      downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${safeFileStem(st.sourceName, "session")}-report.html`);
      toast("Report saved. Open it in your browser; use Print to save it as a PDF.");
    });

    ui.dlCsv.addEventListener("click", () => {
      if (!st.frameLog.length) return;
      const csv = detectionsToCsv(st.frameLog, names);
      downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${safeFileStem(st.sourceName, "detections")}-results.csv`);
      toast("Detection results exported (CSV).");
    });

    /* ---------- sidebar & store subscriptions ---------- */
    ui.search.addEventListener("input", applyFilter);
    ui.all.addEventListener("click", () => setVisible(true));
    ui.none.addEventListener("click", () => setVisible(false));
    ui.conf.addEventListener("input", () => store.set({ confidence: Number(ui.conf.value) }));

    const syncConf = (s) => {
      ui.conf.value = s.confidence;
      ui.confVal.textContent = s.confidence.toFixed(2);
    };
    const unsubStore = store.subscribe((s) => {
      syncConf(s);
      syncChecks();
      if (st.source === "img") imageMode.onSettingsOrClassesChanged();
      else if (st.running && st.paused) renderCurrentFrame();
    });
    syncConf(store.get());

    const unsubEngine = engine.onStatus((s) => {
      ui.go.disabled = s.state !== "ready" && !st.running;
      if (s.state === "ready") {
        if (!rows.size) buildClassList();
        if (!st.running && st.source !== "img") say("");
        imageMode.onModelReady();
        syncRecordBtn();
      } else if (s.state === "loading") {
        buildClassList();
        if (!st.running) say("Loading the model. Start unlocks when it’s ready.");
      } else if (s.state === "error") {
        buildClassList();
        say(s.message, true);
      }
    });
    if (engine.ready) buildClassList();

    const onDeviceChange = () => refreshCameras();
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === "function") {
      navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    }

    tracking.setNames(engine.model ? engine.model.spec.names : []);
    tracking._init();
    const initMode = initialModeFromHash();
    const initRadio = root.querySelector(`input[name="source"][value="${initMode}"]`);
    if (initRadio) initRadio.checked = true;
    applySourceUI(initMode);
    setRunning(false);

    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreenBtn);
      if (navigator.mediaDevices && typeof navigator.mediaDevices.removeEventListener === "function") {
        navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
      }
      unsubStore();
      unsubEngine();
      imageMode.destroy();
      finish();
      tracking.destroy();
      alerts.destroy();
      privacy.destroy();
    };
  },
};

function buildLayout() {
  const wrap = el("div", { class: "ws" });
  wrap.innerHTML = `
    <section class="stage-card" aria-label="Detection preview">
      <div class="ws-mode-bar">
        <div class="seg" role="radiogroup" aria-label="Input source">
          <input type="radio" name="source" id="src-cam" value="cam" checked><label for="src-cam"><svg class="ic" aria-hidden="true"><use href="#i-camera"/></svg>Webcam</label>
          <input type="radio" name="source" id="src-file" value="file"><label for="src-file"><svg class="ic" aria-hidden="true"><use href="#i-film"/></svg>Video file</label>
          <input type="radio" name="source" id="src-img" value="img"><label for="src-img"><svg class="ic" aria-hidden="true"><use href="#i-image"/></svg>Image</label>
        </div>
        <div class="cam-wrap" id="cam-wrap" hidden>
          <select id="cam-select" aria-label="Select camera"></select>
        </div>
      </div>

      <div id="live-stage-wrap" class="live-stage-wrap">
        <div class="stage" id="live-stage">
          <canvas id="view-canvas" width="1280" height="720" role="img" aria-label="Live detection preview"></canvas>
          <div class="stage-top">
            <span class="chip" id="stage-chip" data-state="idle">Idle</span>
            <div class="stage-tools">
              <button type="button" class="btn small stage-btn" id="snap-btn" title="Capture screenshot (PNG)" disabled>
                <svg class="ic" aria-hidden="true"><use href="#i-camera"/></svg><span>Screenshot</span>
              </button>
              <button type="button" class="btn small stage-btn" id="rec-btn" title="Record annotated video (WebM)" aria-pressed="false" disabled>
                <svg class="ic" aria-hidden="true"><use href="#i-record"/></svg><span id="rec-label">Record</span>
              </button>
              <button type="button" class="btn small stage-btn" id="fs-btn" title="Toggle fullscreen" aria-pressed="false">
                <svg class="ic" aria-hidden="true"><use href="#i-expand"/></svg>
              </button>
            </div>
          </div>
          <div class="stage-empty" id="stage-empty">
            <svg class="ic" aria-hidden="true"><use href="#i-viewfinder"/></svg>
            <p>Start the webcam to detect objects live.</p>
          </div>
          <div class="img-drop-overlay" id="vid-drop-overlay" hidden>
            <p>Drop video file to load</p>
          </div>
          <div class="hud" id="hud" hidden>
            <span id="hud-fps">– FPS</span><span id="hud-count">0 objects</span><span id="hud-ms">– ms</span>
          </div>
        </div>

        <div class="vid-bar" id="vid-bar" hidden>
          <button type="button" class="btn small" id="vid-step" title="Advance one frame while paused" disabled>
            <svg class="ic" aria-hidden="true"><use href="#i-step"/></svg>Step
          </button>
          <input type="range" id="vid-seek" min="0" max="1" step="0.05" value="0" aria-label="Video timeline">
          <span class="vid-time" id="vid-time">0:00 / 0:00</span>
          <label class="vid-exact" title="Wait for inference on every frame instead of skipping frames during real-time playback">
            <input type="checkbox" id="vid-exact"><span>Every frame</span>
          </label>
        </div>

        <div class="transport">
          <label class="file-btn" id="file-wrap" hidden>
            <input type="file" id="file" accept="video/*,.mp4,.mov,.webm,.m4v,.avi,.mkv">
            <span>Browse</span><span class="name" id="file-name">Choose video</span>
          </label>
          <div class="transport-actions">
            <button type="button" class="btn" id="pause" disabled></button>
            <button type="button" class="btn primary" id="go" disabled></button>
          </div>
        </div>
      </div>

      <p class="msg" id="msg" role="status" aria-live="polite"></p>

      <section class="card session-stats" id="session-stats" hidden aria-label="Session detection statistics">
        <div class="stats-grid">
          <div class="stat-item"><span class="stat-lbl">Frames</span><strong id="stat-frames">0</strong></div>
          <div class="stat-item"><span class="stat-lbl">Detections</span><strong id="stat-dets">0</strong></div>
          <div class="stat-item"><span class="stat-lbl">Peak / frame</span><strong id="stat-peak">0</strong></div>
          <div class="stat-item"><span class="stat-lbl">Avg conf</span><strong id="stat-conf">–</strong></div>
          <div class="stat-item"><span class="stat-lbl">Avg speed</span><strong id="stat-fps">–</strong></div>
        </div>
        <div class="stats-actions">
          <button type="button" class="btn small" id="res-dl-report" disabled><svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>Report</button>
          <button type="button" class="btn small" id="res-dl-csv" disabled><svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>CSV</button>
          <button type="button" class="btn small" id="res-dl-json" disabled><svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>JSON</button>
        </div>
      </section>
    </section>

    <aside class="side">
      <section class="card" aria-labelledby="cls-title">
        <h2 id="cls-title">Objects to detect</h2>
        <div class="search-wrap" style="margin-top:12px">
          <svg class="ic" aria-hidden="true"><use href="#i-search"/></svg>
          <input type="search" id="cls-search" placeholder="Search classes" aria-label="Search classes" autocomplete="off" disabled>
        </div>
        <div class="cls-tools">
          <button type="button" class="btn small" id="cls-all" disabled title="Select every class shown in the list">Select all</button>
          <button type="button" class="btn small" id="cls-none" disabled title="Clear every class shown in the list">Deselect all</button>
          <span class="count" id="cls-count" aria-live="polite"></span>
        </div>
        <div class="cls-list" id="cls-list" role="group" aria-label="Classes"></div>
      </section>
      <section class="card" aria-labelledby="det-title">
        <h2 id="det-title">Detection</h2>
        <div class="field" style="margin-top:12px">
          <div class="row"><label for="conf">Confidence threshold</label><span class="value" id="conf-val">0.65</span></div>
          <input type="range" id="conf" min="0.05" max="0.95" step="0.01">
          <p class="hint">Higher values show fewer, more certain detections.</p>
        </div>
      </section>
    </aside>`;
  return wrap;
}
