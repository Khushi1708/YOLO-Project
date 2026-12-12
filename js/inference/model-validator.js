import { expectedAnchors } from "./core.js";
import { COCO_NAMES } from "../core/classes.js";

const FLOAT32 = 1;
const isStatic = (d) => typeof d === "number" && d > 0;

/**
 * Checks parsed ONNX info (see onnx-meta.js) against the one layout the decoder supports:
 *   input  images : float32 [1, 3, H, W]
 *   output output0: float32 [1, 4 + nc, anchors]   (Ultralytics YOLOv8 / YOLO11 "detect", NMS not embedded)
 * Anything else is rejected with a reason instead of being loaded and producing garbage.
 *
 * @returns {{ok:boolean, errors:string[], warnings:string[], spec:object|null}}
 */
export function validateYoloDetect(info) {
  const errors = [], warnings = [];
  const fail = (msg) => { errors.push(msg); };

  const task = info.metadata.task;
  if (task && task !== "detect") fail(`This is a "${task}" model. Only object-detection ("detect") models are supported.`);
  if (/^true$/i.test(info.metadata.end2end || "")) fail("This model has NMS built into its output (end2end). Export it with nms=False.");

  if (info.inputs.length !== 1) fail(`Expected 1 model input, found ${info.inputs.length}.`);
  if (info.outputs.length !== 1) {
    fail(info.outputs.length > 1
      ? `Found ${info.outputs.length} outputs. Models with extra outputs (such as segmentation masks) are not supported.`
      : "The model has no outputs.");
  }
  if (errors.length) return { ok: false, errors, warnings, spec: null };

  const inp = info.inputs[0], out = info.outputs[0];

  if (inp.elemType !== FLOAT32) fail("The model input is not float32 (a quantised or half-precision model).");
  if (!inp.shape || inp.shape.length !== 4) fail(`Input must be 4-dimensional [1, 3, H, W]; found ${fmt(inp.shape)}.`);
  if (errors.length) return { ok: false, errors, warnings, spec: null };

  if (inp.shape[1] !== 3) fail(`Input must have 3 colour channels; found ${fmt(inp.shape)}.`);
  let inH = inp.shape[2], inW = inp.shape[3];
  if (!isStatic(inH) || !isStatic(inW)) {
    if (info.imgsz && info.imgsz.length >= 1) {
      inH = info.imgsz[0]; inW = info.imgsz[info.imgsz.length > 1 ? 1 : 0];
      warnings.push(`Input size is dynamic; using the ${inW}x${inH} size recorded in the model metadata.`);
    } else fail("Input size is dynamic and the model does not record an image size. Re-export it with a fixed imgsz.");
  }

  if (out.elemType !== FLOAT32) fail("The model output is not float32.");
  if (!out.shape || out.shape.length !== 3) {
    fail(`Output must be 3-dimensional [1, 4+classes, anchors]; found ${fmt(out.shape)}.`);
  }
  if (errors.length) return { ok: false, errors, warnings, spec: null };

  const rows = out.shape[1], anchors = out.shape[2];
  if (!isStatic(rows) || !isStatic(anchors)) {
    fail(`Output size must be fixed; found ${fmt(out.shape)}.`);
  } else if (rows > anchors) {
    fail(`Output ${fmt(out.shape)} is not in the [1, 4+classes, anchors] layout (YOLOv5-style or end-to-end exports are not supported).`);
  } else if (rows < 5) {
    fail(`Output ${fmt(out.shape)} has no class scores.`);
  }
  if (errors.length) return { ok: false, errors, warnings, spec: null };

  const nc = rows - 4;
  const expected = expectedAnchors(inW, inH);
  if (anchors !== expected) {
    fail(`Output has ${anchors} predictions but a ${inW}x${inH} input should give ${expected}. This is not a standard stride 8/16/32 YOLO head.`);
  }

  let names = info.names;
  if (names && names.length !== nc) {
    fail(`Metadata lists ${names.length} class names but the output has ${nc} classes.`);
  } else if (!names) {
    if (nc === COCO_NAMES.length) {
      names = COCO_NAMES.slice();
      warnings.push("No class names in the model metadata; assuming the 80 COCO classes.");
    } else {
      names = Array.from({ length: nc }, (_, i) => `class ${i}`);
      warnings.push("No class names in the model metadata; classes are shown as “class 0”, “class 1”, …");
    }
  }
  if (errors.length) return { ok: false, errors, warnings, spec: null };

  return {
    ok: true, errors, warnings,
    spec: { inputName: inp.name, outputName: out.name, inW, inH, nc, anchors, names, outputShape: out.shape.slice(), inputShape: [1, 3, inH, inW] },
  };
}

function fmt(shape) { return shape ? "[" + shape.join(", ") + "]" : "unknown"; }
