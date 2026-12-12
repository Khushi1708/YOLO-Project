/*
 * yolo-core.js — pure decoding helpers for Ultralytics-style YOLO detect heads.
 *
 * Expected model output layout: [1, 4 + nc, anchors], channel-major:
 *   rows 0..3  -> cx, cy, w, h (in letterboxed input pixels)
 *   rows 4..   -> one score per class (already sigmoid-activated)
 *
 * UMD so the same file runs in the inference worker (importScripts) and in Node tests.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.YoloCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /** Scale + padding that fit a (srcW x srcH) frame inside an (inW x inH) model input. */
  function letterbox(srcW, srcH, inW, inH) {
    const scale = Math.min(inW / srcW, inH / srcH);
    const nw = Math.round(srcW * scale);
    const nh = Math.round(srcH * scale);
    return { srcW, srcH, inW, inH, scale, nw, nh, padX: (inW - nw) / 2, padY: (inH - nh) / 2 };
  }

  /** Number of predictions a stride-8/16/32 YOLO head produces for an input size. */
  function expectedAnchors(inW, inH, strides) {
    return (strides || [8, 16, 32]).reduce((sum, s) => sum + Math.ceil(inW / s) * Math.ceil(inH / s), 0);
  }

  function iou(a, b) {
    const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
    const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    if (w <= 0 || h <= 0) return 0;
    const inter = w * h;
    return inter / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter);
  }

  /** Class-aware greedy NMS. `boxes` must already be sorted by score, descending. */
  function nms(boxes, iouThreshold, maxDet) {
    const keep = [];
    for (const b of boxes) {
      let suppressed = false;
      for (let i = 0; i < keep.length; i++) {
        if (keep[i].cls === b.cls && iou(keep[i], b) >= iouThreshold) { suppressed = true; break; }
      }
      if (!suppressed) {
        keep.push(b);
        if (keep.length >= maxDet) break;
      }
    }
    return keep;
  }

  /**
   * Turn raw model output into detections in source-frame pixels.
   * Only classes listed in opts.classIds are considered, so an object whose best
   * overall class is not selected can still be reported as a selected class.
   *
   * @param {Float32Array} out   raw output, length (4 + nc) * n
   * @param {number} nc          number of classes
   * @param {number} n           number of anchors
   * @param {object} lb          result of letterbox()
   * @param {{threshold:number, iou:number, classIds:ArrayLike<number>, maxDet?:number, maxCandidates?:number}} opts
   */
  function decode(out, nc, n, lb, opts) {
    const ids = opts.classIds;
    const thr = opts.threshold;
    const maxDet = opts.maxDet || 300;
    const maxCand = opts.maxCandidates || 1000;
    const cand = [];

    for (let i = 0; i < n; i++) {
      let best = -1, bestScore = thr;
      for (let k = 0; k < ids.length; k++) {
        const c = ids[k];
        const s = out[(4 + c) * n + i];
        if (s > bestScore) { bestScore = s; best = c; }
      }
      if (best < 0) continue;

      const cx = out[i], cy = out[n + i], w = out[2 * n + i], h = out[3 * n + i];
      const x1 = Math.max(0, (cx - w / 2 - lb.padX) / lb.scale);
      const y1 = Math.max(0, (cy - h / 2 - lb.padY) / lb.scale);
      const x2 = Math.min(lb.srcW, (cx + w / 2 - lb.padX) / lb.scale);
      const y2 = Math.min(lb.srcH, (cy + h / 2 - lb.padY) / lb.scale);
      if (x2 <= x1 || y2 <= y1) continue;
      cand.push({ x1, y1, x2, y2, score: bestScore, cls: best });
    }

    cand.sort((a, b) => b.score - a.score);
    if (cand.length > maxCand) cand.length = maxCand;
    return nms(cand, opts.iou, maxDet);
  }

  return { letterbox, expectedAnchors, iou, nms, decode };
});
