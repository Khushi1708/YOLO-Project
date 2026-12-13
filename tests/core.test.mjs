import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";

const require = createRequire(import.meta.url);
const YoloCore = require("../js/inference/yolo-core.js");
globalThis.YoloCore = YoloCore; // the ES-module face (core.js) reads it from the global, as the browser does
const { parseOnnx, parseNames, parseIntList } = await import("../js/inference/onnx-meta.js");
const { validateYoloDetect } = await import("../js/inference/model-validator.js");
const { letterbox, expectedAnchors, iou, nms, decode } = YoloCore;

test("letterbox fits a 16:9 frame inside 640x640 with equal padding top and bottom", () => {
  const lb = letterbox(1280, 720, 640, 640);
  assert.equal(lb.scale, 0.5);
  assert.equal(lb.nw, 640);
  assert.equal(lb.nh, 360);
  assert.equal(lb.padX, 0);
  assert.equal(lb.padY, 140);
});

test("a YOLOv8 head on 640x640 has 8400 anchors", () => {
  assert.equal(expectedAnchors(640, 640), 8400);
  assert.equal(expectedAnchors(320, 320), 2100);
});

test("iou: identical, disjoint and half-overlapping boxes", () => {
  const a = { x1: 0, y1: 0, x2: 10, y2: 10 };
  assert.equal(iou(a, a), 1);
  assert.equal(iou(a, { x1: 20, y1: 20, x2: 30, y2: 30 }), 0);
  assert.ok(Math.abs(iou(a, { x1: 5, y1: 0, x2: 15, y2: 10 }) - 50 / 150) < 1e-9);
});

test("nms is class-aware: same-class duplicates merge, different classes survive", () => {
  const box = (cls, score) => ({ x1: 0, y1: 0, x2: 10, y2: 10, cls, score });
  const kept = nms([box(0, 0.9), box(0, 0.8), box(1, 0.7)], 0.45, 300);
  assert.deepEqual(kept.map((b) => [b.cls, b.score]), [[0, 0.9], [1, 0.7]]);
  assert.equal(nms([box(0, 0.9), box(1, 0.8), box(2, 0.7)], 0.45, 2).length, 2); // maxDet
});

test("decode maps a letterboxed prediction back to source pixels and respects the class filter", () => {
  const nc = 3, n = 4, lb = letterbox(1280, 720, 640, 640);
  const out = new Float32Array((4 + nc) * n);
  const set = (i, cx, cy, w, h, scores) => {
    out[i] = cx; out[n + i] = cy; out[2 * n + i] = w; out[3 * n + i] = h;
    scores.forEach((s, c) => { out[(4 + c) * n + i] = s; });
  };
  set(0, 320, 320, 100, 100, [0.9, 0, 0]);     // class 0, centre of the frame
  set(1, 100, 200, 50, 50, [0, 0.8, 0.1]);     // class 1
  set(2, 400, 400, 40, 40, [0.3, 0, 0]);       // below threshold
  const all = decode(out, nc, n, lb, { threshold: 0.5, iou: 0.45, classIds: [0, 1, 2] });
  assert.equal(all.length, 2);
  const person = all.find((d) => d.cls === 0);
  // centre (320,320) in input = (640, 360) in a 1280x720 frame; the box is 100 input px = 200 source px wide
  assert.deepEqual([person.x1, person.y1, person.x2, person.y2], [540, 260, 740, 460]);
  const only1 = decode(out, nc, n, lb, { threshold: 0.5, iou: 0.45, classIds: [1] });
  assert.deepEqual(only1.map((d) => d.cls), [1]);
});

test("decode clamps boxes to the frame and drops degenerate ones", () => {
  const nc = 1, n = 2, lb = letterbox(640, 640, 640, 640);
  const out = new Float32Array(5 * n);
  out.set([10, 700, /*cy*/ 10, 700, /*w*/ 60, 20, /*h*/ 60, 20, /*score*/ 0.9, 0.9]);
  const dets = decode(out, nc, n, lb, { threshold: 0.5, iou: 0.45, classIds: [0] });
  assert.equal(dets.length, 1);             // the second box lies fully outside the frame
  assert.equal(dets[0].x1, 0);
  assert.equal(dets[0].y1, 0);
});

test("ONNX metadata helpers", () => {
  assert.deepEqual(parseIntList("[640, 480]"), [640, 480]);
  assert.deepEqual(parseNames("{0: 'person', 1: 'bicycle'}"), ["person", "bicycle"]);
});

const modelPath = new URL("../models/yolov8n.onnx", import.meta.url);
test("the bundled yolov8n.onnx parses and passes validation", { skip: !existsSync(modelPath) }, () => {
  const info = parseOnnx(readFileSync(modelPath));
  assert.equal(info.inputs.length, 1);
  assert.deepEqual(info.inputs[0].shape, [1, 3, 640, 640]);
  assert.deepEqual(info.outputs[0].shape, [1, 84, 8400]);
  const check = validateYoloDetect(info);
  assert.equal(check.ok, true, check.errors.join(" "));
  assert.equal(check.spec.nc, 80);
  assert.equal(check.spec.anchors, 8400);
  assert.equal(check.spec.names[0], "person");
});

test("a non-ONNX file is rejected", () => {
  assert.throws(() => parseOnnx(new Uint8Array([1, 2, 3, 4, 5, 6])), /ONNX|graph|model/i);
});

const base = () => ({
  metadata: {}, names: null, imgsz: null,
  inputs: [{ name: "images", elemType: 1, shape: [1, 3, 640, 640] }],
  outputs: [{ name: "output0", elemType: 1, shape: [1, 84, 8400] }],
});

test("validator rejects segmentation, FP16, YOLOv5 layout, end-to-end and wrong anchor counts", () => {
  const seg = base(); seg.metadata.task = "segment";
  const half = base(); half.inputs[0].elemType = 10;
  const v5 = base(); v5.outputs[0].shape = [1, 25200, 85];
  const e2e = base(); e2e.metadata.end2end = "True";
  const odd = base(); odd.outputs[0].shape = [1, 84, 8000];
  const twoOut = base(); twoOut.outputs.push({ name: "output1", elemType: 1, shape: [1, 32, 160, 160] });
  for (const [name, info] of Object.entries({ seg, half, v5, e2e, odd, twoOut })) {
    const r = validateYoloDetect(info);
    assert.equal(r.ok, false, `${name} should be rejected`);
    assert.ok(r.errors.length > 0 && r.spec === null);
  }
});

test("validator accepts a custom class count and names it generically when metadata is missing", () => {
  const info = base(); info.outputs[0].shape = [1, 9, 8400];
  const r = validateYoloDetect(info);
  assert.equal(r.ok, true);
  assert.equal(r.spec.nc, 5);
  assert.equal(r.spec.names[0], "class 0");
  assert.ok(r.warnings.length > 0);
});
