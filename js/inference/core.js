// ES-module face of yolo-core.js (a classic UMD script, because the inference worker loads it with importScripts).
import "./yolo-core.js";
export const { letterbox, expectedAnchors, iou, nms, decode } = globalThis.YoloCore;
