# YOLO Vision

Real-time object detection that runs **entirely in your browser**. YOLOv8n is executed with
ONNX Runtime Web inside a Web Worker, so the page stays responsive and no camera frame, image
or video ever leaves your device.

> **Status: Phase 3 of 7.** This release adds image detection (JPG, JPEG, PNG, WEBP with drag-and-drop,
> original vs. detected comparison, and annotated image/JSON download) and enhances webcam and video
> detection with camera selection, fullscreen preview, screenshot capture, video timeline scrubbing,
> frame-by-frame stepping/processing, live session statistics, WebM video export (where supported),
> and CSV/JSON results export. Tracking, full analytics, history, reports and model switching are
> planned next and are not in the app yet — the navigation only lists pages that work.

## Run it

```
python serve.py          # http://localhost:8000
```

Any static server works (`python -m http.server 8000`), but `serve.py` also sends the headers
needed for experimental multi-threading. Webcam access requires `http://localhost` or HTTPS.
Open the site, wait for the status pill to show the model is ready, then press **Start**.

The model is already included at `models/yolov8n.onnx`. To rebuild it from `yolov8n.pt`:

```
pip install -r requirements.txt
python export_model.py
```

## What works now

| Area | Details |
|---|---|
| Dashboard | Totals from your own sessions: sessions, live sessions, detections, average confidence, processing speed, most detected objects, detections per day (14 days), object distribution, recent activity. Nothing is hard-coded: an empty history shows empty states |
| Interface | Dark and light themes (quick toggle in the top bar), collapsible icon-only sidebar (automatic on tablets), bottom navigation on phones, keyboard focus styles, reduced-motion support |
| Workspace | Webcam, video-file, and image detection; start/stop, pause/resume, fullscreen preview, screenshot capture, camera selection, live FPS, per-frame object count and latency |
| Image detection | Upload JPG, JPEG, PNG, or WEBP via browse, drag-and-drop, or paste; side-by-side and interactive split comparison; detected objects breakdown; download annotated PNG and JSON results |
| Video analysis | Drag-and-drop video upload, timeline scrubber, frame-by-frame step & every-frame processing mode, live session stats, annotated WebM export (when `MediaRecorder` + `canvas.captureStream` are supported), and CSV/JSON results download |
| Multi-class | Detect any combination of the model's classes; search, select all / deselect all (act on the classes currently listed), live per-class counters |
| Model page | Reads the real file: input/output shapes, class count, ONNX opset, version, license, file size, and measured inference speed |
| Model validation | The file is checked **before** loading (input `[1,3,H,W]` float32, output `[1,4+classes,anchors]`, metadata). Segmentation, pose, end-to-end/NMS-embedded, FP16 and YOLOv5-layout models are rejected with a reason |
| Settings | Confidence, overlap merging (IoU), detection interval, preferred camera, box and label visibility, dark/light/system theme — all saved in this browser |
| Dashboard data | Each finished session saves a small summary in this browser (see “What the dashboard stores”). Can be switched off and cleared in Settings |
| Privacy | No network requests leave this site: runtime, model, charts library and font are self-hosted |

## Project layout

```
index.html               app shell (sidebar, router outlet)
css/app.css              design tokens (dark + light) and components
js/app.js                entry: store, theme, model loading, routing
js/core/                 store, router, dom helpers, canvas rendering, class colours,
                         cameras, media-export, activity.js (session recorder),
                         activity-stats.js (pure dashboard maths), charts.js
js/inference/
  engine.js              UI-thread handle for the worker (preprocessing, buffer reuse)
  worker.js              owns the ONNX Runtime session; runs inference + decoding
  yolo-core.js           pure letterbox / decode / class-aware NMS (shared by worker and tests)
  onnx-meta.js           reads shapes + Ultralytics metadata from the .onnx bytes
  model-validator.js     accepts or rejects a model with reasons
js/modules/              dashboard, workspace, image-mode, models, settings pages
vendor/                  self-hosted ONNX Runtime Web 1.17.3 (SIMD WASM), Chart.js 4.4.7 (MIT) and Hanken Grotesk font
models/yolov8n.onnx      YOLOv8n, COCO-80, 640x640
tests/                   unit, end-to-end model, and UI tests
legacy-v1.html           the original single-file page, kept unchanged
Yolo_project.py          the original Streamlit app, kept unchanged
```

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
npm install
npm test
```

* `core.test.mjs` — letterbox, NMS, decoding, ONNX metadata parser, model validator (incl. rejection cases).
* `model-e2e.test.mjs` — runs the real `yolov8n.onnx` on a photo and checks the results (4 people, 1 bus) and top scores against an independent OpenCV + onnxruntime reference.
* `activity.test.mjs` — dashboard maths and the session recorder: totals, weighted averages, daily buckets, corrupt-storage handling, multi-tab heartbeats, expiry of crashed sessions, and a regression test for timestamp handling.
* `ui.test.mjs` — drives the real pages in jsdom with a fake camera/engine/Chart.js: navigation, class selection, start/pause/resume/stop, recording into the dashboard, chart data, empty and fallback states, error messages, settings.

The tests do **not** cover pixel-level rendering, real webcam hardware or on-device speed. The Phase 2
interface was additionally checked by hand in headless Chromium (desktop, tablet and phone widths, dark and
light themes, a real model run on a test video, two tabs) with no console errors.

## Notes and limits

* Inference runs single-threaded WebAssembly (SIMD) by default, which works everywhere. Opening the site via `python serve.py` with `?threads=4` on the address requests multi-threading; this is experimental.
* Browsers without WebAssembly SIMD (very old versions) are not supported by the bundled runtime files.
* The model is licensed AGPL-3.0 (Ultralytics). Check the license terms before deploying commercially.
* Deploy on any static host (GitHub Pages, Netlify, Vercel); no build step. The `vendor/` folder is about 21 MB.
