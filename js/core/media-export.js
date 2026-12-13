/**
 * Browser-side export helpers for annotated images, recorded video, and detection results.
 * Nothing is uploaded: all blobs and downloads are constructed locally in memory.
 */

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

export function canvasToBlob(canvas, type = "image/png", quality = 0.94) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      reject(new Error("Canvas export is not supported in this browser."));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode canvas image."));
    }, type, quality);
  });
}

export function safeFileStem(name, fallback = "capture") {
  const stem = String(name || fallback).replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return stem || fallback;
}

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Convert recorded frames into RFC-4180 CSV (one row per detection).
 * @param {{ frame: number, timeSec: number, dets: { cls: number, score: number, x1: number, y1: number, x2: number, y2: number }[] }[]} frames
 * @param {string[]} names
 */
export function detectionsToCsv(frames, names) {
  const lines = ["frame,time_sec,class,confidence,x1,y1,x2,y2,track_id"];
  for (const f of frames) {
    for (const d of f.dets) {
      const label = (names && names[d.cls]) ?? `class ${d.cls}`;
      lines.push([
        f.frame,
        Number(f.timeSec || 0).toFixed(3),
        csvCell(label),
        Number(d.score).toFixed(4),
        Math.round(d.x1),
        Math.round(d.y1),
        Math.round(d.x2),
        Math.round(d.y2),
        d.id != null ? d.id : "",
      ].join(","));
    }
  }
  return lines.join("\r\n");
}

export function detectionsToJson(meta, frames, names) {
  const counts = {};
  let totalDetections = 0;
  let confSum = 0;
  for (const f of frames) {
    for (const d of f.dets) {
      const label = (names && names[d.cls]) ?? `class ${d.cls}`;
      counts[label] = (counts[label] || 0) + 1;
      totalDetections++;
      confSum += d.score;
    }
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    ...meta,
    summary: {
      framesProcessed: frames.length,
      totalDetections,
      avgConfidence: totalDetections ? Number((confSum / totalDetections).toFixed(4)) : null,
      countsByClass: counts,
    },
    frames: frames.map((f) => ({
      frame: f.frame,
      timeSec: Number(Number(f.timeSec || 0).toFixed(3)),
      detections: f.dets.map((d) => ({
        ...(d.id != null ? { trackId: d.id } : {}),
        class: (names && names[d.cls]) ?? `class ${d.cls}`,
        classId: d.cls,
        confidence: Number(Number(d.score).toFixed(4)),
        bbox: { x1: Math.round(d.x1), y1: Math.round(d.y1), x2: Math.round(d.x2), y2: Math.round(d.y2) },
      })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

const VIDEO_MIME_CANDIDATES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

export function supportedVideoMimeType() {
  if (typeof globalThis.MediaRecorder !== "function") return null;
  if (typeof globalThis.MediaRecorder.isTypeSupported !== "function") return "video/webm";
  for (const mime of VIDEO_MIME_CANDIDATES) {
    try { if (globalThis.MediaRecorder.isTypeSupported(mime)) return mime; } catch { /* ignore */ }
  }
  return null;
}

export function canRecordCanvas(canvas) {
  return Boolean(canvas && typeof canvas.captureStream === "function" && supportedVideoMimeType());
}
