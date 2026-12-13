# YOLO Vision

Real-time object detection that runs **entirely in your browser**. YOLOv8n is executed with
ONNX Runtime Web inside a Web Worker, so the page stays responsive and no camera frame, image
or video ever leaves your device.

> **Status: Phase C (polish) on top of tracking, counting, privacy and alerts.** Inference now runs on your GPU
> through **WebGPU** when the browser supports it and falls back to **WebAssembly** automatically. The **Models** page has a
> built-in speed test that measures both on your own device. See “Performance” and “Architecture” below.
>
> Earlier phases: image, webcam and video detection; per-object tracking IDs, line counting and zone occupancy; privacy
> blur; alert rules; one-click HTML session report; dashboard and model page.

![Architecture](docs/architecture.svg)

## Run it

```
python serve.py          # http://localhost:8000
```

Any static server works (`python -m http.server 8000`), but `serve.py` also sends the headers
needed for experimental multi-threading (and the right type for `.wasm` files). Webcam access requires
`http://localhost` or HTTPS. WebGPU also needs a secure context, which `localhost` counts as.
Open the site, wait for the status pill to show the model is ready, then press **Start**.

The model is already included at `models/yolov8n.onnx`. To rebuild it from `yolov8n.pt`:

```
pip install -r requirements.txt
python export_model.py
```

## Performance: WebGPU vs WebAssembly

On start-up the app tries the backends in order and keeps the first that loads and passes a check:

1. **WebGPU** (`vendor/ort/ort.webgpu.min.js`), if `navigator.gpu` exists and an adapter is found. A warm-up run must
   return the right output size and finite numbers; some drivers fail or return garbage, and then…
2. **WebAssembly SIMD** (`vendor/ort/ort.min.js`), which works in every modern browser.

The Models page shows which one is running and why (for example “WebGPU could not be used (…)”). Override it in
Settings → Inference backend, or with `?backend=wasm` / `?backend=webgpu` on the address.

**Measure it on your own machine:** Models → *Run speed test*. It times 30 inferences per backend on a fixed test frame
(after 3 warm-up runs) in a separate worker and prints median, 95th percentile, frames per second and the
WebGPU speed-up. The first WebGPU run is slower because shaders are compiled; it is shown separately.

| Backend | Median per frame | Frames/s | Where measured |
|---|---|---|---|
| WebAssembly (SIMD), 1 thread | **387 ms** (95th pct 448 ms) | 2.6 | 1 vCPU Intel Xeon @ 2.3 GHz, Node 22, same ONNX Runtime 1.17.3 WASM files, YOLOv8n 640×640 |
| WebGPU | *fill in from your own speed test* | | |

The WebAssembly row is a measurement from a slow single-core server, not a typical laptop, and it was taken in Node
rather than in a browser tab, so treat it as a floor. **The WebGPU number has not been measured yet** (no GPU was
available when this was written). Run the speed test in Chrome or Edge on your machine and put both numbers here, with
your CPU/GPU model, before quoting a speed-up anywhere.

## What works now

| Area | Details |
|---|---|
| Dashboard | Totals from your own sessions: sessions, live sessions, detections, average confidence, processing speed, most detected objects, detections per day (14 days), object distribution, recent activity. Nothing is hard-coded: an empty history shows empty states |
| Interface | Dark and light themes (quick toggle in the top bar), collapsible icon-only sidebar (automatic on tablets), bottom navigation on phones, keyboard focus styles, reduced-motion support |
| Workspace | Webcam, video-file, and image detection; start/stop, pause/resume, fullscreen preview, screenshot capture, camera selection, live FPS, per-frame object count and latency |
| Image detection | Upload JPG, JPEG, PNG, or WEBP via browse, drag-and-drop, or paste; side-by-side and interactive split comparison; detected objects breakdown; download annotated PNG and JSON results |
| Video analysis | Drag-and-drop video upload, timeline scrubber, frame-by-frame step & every-frame processing mode, live session stats, annotated WebM export (when `MediaRecorder` + `canvas.captureStream` are supported), and CSV/JSON results download |
| Tracking & counting | Optional per-object IDs and trails, unique-object counts, virtual lines with In/Out counts, polygon zones with occupancy, visitors and dwell time. Counts are also in the CSV/JSON export (`track_id`, `tracking` summary with an event log) and in the dashboard |
| Privacy blur | Optional pixelation of people (or every detected object) in the preview, screenshots and exported video |
| Alerts | Rules on zones (“3+ inside for 5 s”) and lines (“5+ In crossings within 60 s”) with a sound, a screen flash and a log |
| Session report | One-click self-contained HTML report: timeline chart, unique counts, lines, zones, alerts, snapshots. Print it to get a PDF |
| Multi-class | Detect any combination of the model's classes; search, select all / deselect all (act on the classes currently listed), live per-class counters |
| Model page | Reads the real file: input/output shapes, class count, ONNX opset, version, license, file size, the active backend, measured inference speed, and a WebGPU vs WebAssembly speed test |
| Inference backend | WebGPU first with automatic WebAssembly fallback; choose in Settings or with `?backend=` |
| Model validation | The file is checked **before** loading (input `[1,3,H,W]` float32, output `[1,4+classes,anchors]`, metadata). Segmentation, pose, end-to-end/NMS-embedded, FP16 and YOLOv5-layout models are rejected with a reason |
| Settings | Confidence, overlap merging (IoU), detection interval, preferred camera, box and label visibility, dark/light/system theme — all saved in this browser |
| Dashboard data | Each finished session saves a small summary in this browser (see “What the dashboard stores”). Can be switched off and cleared in Settings |
| Privacy | No network requests leave this site: runtime, model, charts library and font are self-hosted |

## Project layout

```
index.html               app shell (sidebar, router outlet)
css/app.css              design tokens (dark + light) and components
js/app.js                entry: store, theme, model loading, routing
js/core/                 redact.js (pixelation), report.js (HTML report builder), store, router, dom helpers, canvas rendering, class colours,
                         cameras, media-export, activity.js (session recorder),
                         activity-stats.js (pure dashboard maths), charts.js
js/inference/
  engine.js              UI-thread handle for the worker (preprocessing, buffer reuse, backend fallback, benchmark)
  backend.js             pure backend-choice logic (auto / webgpu / wasm), shared by the app and tests
  worker.js              owns the ONNX Runtime session for one backend; runs inference + decoding
  yolo-core.js           pure letterbox / decode / class-aware NMS (shared by worker and tests)
  onnx-meta.js           reads shapes + Ultralytics metadata from the .onnx bytes
  model-validator.js     accepts or rejects a model with reasons
  track-core.js          pure tracker (Kalman + Hungarian) and line/zone counter, shared by the app and tests
  tracking.js            ES-module face of track-core.js
  rules-core.js          pure alert-rule engine (zone and line rules), shared by the app and tests
  rules.js               ES-module face of rules-core.js
js/modules/              dashboard, workspace, image-mode, models, settings pages,
                         tracking-panel.js (sidebar card, line/zone drawing, overlay),
                         privacy-panel.js, alerts-panel.js (sidebar cards)
vendor/                  self-hosted ONNX Runtime Web 1.17.3 (WASM + WebGPU builds), Chart.js 4.4.7 (MIT), Hanken Grotesk font
models/yolov8n.onnx      YOLOv8n, COCO-80, 640x640
serve.py                 local static server with the isolation headers and .wasm MIME type
export_model.py          rebuilds models/yolov8n.onnx from yolov8n.pt
tests/                   Node unit tests (npm test)
scripts/record-demo.mjs  optional: records a demo video of the app (needs Playwright, not part of the site)
docs/architecture.svg    architecture diagram
archive/legacy/          the original single-file page and Streamlit app, kept unchanged for history
NOTICE.md                licenses of the model and bundled files
```

## Tracking & counting

Switch on **Track objects** in the Workspace sidebar, start the webcam or a video, then use **Add line** (drag across
the picture) or **Add zone** (click the corners, double-click or Enter to close). Shapes are stored as fractions of the
frame, so they stay put at any resolution, and are remembered in this browser.

* **Tracker** – SORT-style: a constant-velocity Kalman filter per box, Hungarian assignment on IoU (same class only),
  15 missed detections before an ID is retired, and 2 hits before an object gets an ID, so one-frame false positives are ignored.
* **Lines** – the object’s bottom-centre point is tested against the line every frame. The arrow on the line points in
  the **In** direction; the opposite direction counts as **Out**.
* **Zones** – inside now, unique visitors, and average / longest dwell time (a 2 s grace period bridges brief occlusions).
* **Limits** – IDs can switch when objects cross closely or stay hidden for longer than the lost buffer; a track never
  changes class, so a flickering class label starts a new ID. Detection interval and confidence affect tracking quality.
  Tracking is not applied to still images.

## Privacy blur, alerts and reports

**Privacy blur.** Switch on *Blur people* and they are pixelated on the canvas that the preview, screenshots and
exported video are all taken from, so exports are redacted too. Detection still sees the original frame, on this device.
It uses a lower confidence than the display threshold, pads each box by 20%, and blurs the whole frame until the first
detection arrives. For video files it turns on “Every frame” so boxes match each frame. **It is a best-effort
redaction, not a guarantee:** a person the model misses is not blurred, and in webcam mode a fast mover can briefly
outrun the box. It does not apply to still images.

**Alerts** (needs tracking and at least one line or zone). *Zone is crowded*: at least N inside for S seconds; fires once and
re-arms when the count drops. *Line crossed repeatedly*: at least N crossings (In, Out or either) within S seconds, then waits S
seconds. Each alert plays a short tone (switchable), flashes the preview, goes into the log, and saves a snapshot for the report.
Browsers only allow sound after you have interacted with the page, which pressing Start does.

**Report.** After a session, *Report* downloads one HTML file with no external requests: duration, frames, the busiest moment,
objects in view over time, unique objects, line and zone numbers, the alert log and up to seven snapshots (blurred if blur was on).
Open it and use Print to save a PDF.

## What the dashboard stores

Only in this browser (localStorage), never sent anywhere. For each finished session: mode (webcam,
video, or image), the source name (“Webcam”, or the file’s name), start and end time, number of frames,
detections per class, summed confidence, and timing used for FPS. The last 200 sessions are kept.
Frames, images and video are **never** stored. Turn recording off, or delete everything, under
Settings → Dashboard data.

How to read the numbers:

* **Detections** are counted on every processed frame, so a person who stays in view for 100 frames
  adds 100. Unique object counts need tracking (a later phase).
* **Active now** counts live sessions in any open tab of this site (each running session sends a heartbeat
  every 2 s; a heartbeat older than 6 s is ignored). Detection stops when you leave the Workspace page,
  so open the dashboard in a second tab to watch a running session.
* **Processing speed** is the live rate while something is running, otherwise the average across saved sessions.

## Tests

```
npm test
```

No installation step: the tests use only Node (v20 or newer).

* `backend.test.mjs` — backend choice (auto / WebGPU / WebAssembly), the always-present WebAssembly fallback, and speed-up maths.
* `core.test.mjs` — letterbox, IoU, class-aware NMS, decoding back to source pixels, the ONNX metadata parser on the real `models/yolov8n.onnx`, and the model validator (accepts YOLOv8 detect; rejects segmentation, FP16, YOLOv5 layout, end-to-end and wrong anchor counts).
* `activity.test.mjs` — dashboard maths: weighted averages, daily buckets, “Other” folding, empty history, formatters.
* `track-core.test.mjs` — Hungarian assignment, ID stability, occlusion handling, false-positive filtering, line crossing direction, zone occupancy and dwell time.
* `rules-core.test.mjs` — zone and line rules: timing, re-arming, direction, cooldown, deleted targets, scrubbing.
* `report.test.mjs` — report content, HTML escaping, rejection of non-JPEG thumbnails, empty data.

**Not covered by automated tests:** the pages themselves (UI), real webcam hardware, pixel-level rendering, running the model
end to end in a browser, and the WebGPU path (it needs a real GPU and browser). Check those by hand: open the app, confirm
the model pill says `ready · WebGPU` or `ready · WASM`, run Models → *Run speed test*, then try a video and an image.

## Notes and limits

* WebGPU needs a recent Chrome or Edge (desktop; Android in recent versions), or a browser where WebGPU has shipped. Elsewhere the app uses WebAssembly. On WebGPU, pre- and post-processing (resize, NMS) still run on the CPU, so the end-to-end speed-up is smaller than the model-only number.
* WebAssembly mode is single-threaded by default, which works everywhere. Opening the site via `python serve.py` with `?threads=4` on the address requests multi-threading; this is experimental and applies to WebAssembly only.
* Browsers without WebAssembly SIMD (very old versions) are not supported by the bundled runtime files.
* Deploy on any static host (GitHub Pages, Netlify, Vercel); no build step. The `vendor/` folder is about 40 MB (both runtimes), the model 13 MB. See `DEPLOY.md`. GitHub Pages cannot send the COOP/COEP headers, so `?threads=` has no effect there; everything else works.

## License

The YOLOv8n model is **AGPL-3.0** (Ultralytics), and this site ships it to every visitor, so read `NOTICE.md` before you
publish or use this commercially. No license has been chosen yet for the project's own code; add a `LICENSE` file
(AGPL-3.0 is the straightforward choice while the model is bundled).
