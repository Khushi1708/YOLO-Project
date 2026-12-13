import { classColor } from "./classes.js";

/**
 * Draw detections on a 2D canvas context.
 * Boxes arrive in source-frame pixels; `scale` maps them onto the canvas.
 */
export function drawDetections(ctx, dets, { names, scale = 1, showBoxes = true, showLabels = true }) {
  const W = ctx.canvas.width;
  const lw = Math.max(2, W / 450);
  const fs = Math.min(24, Math.max(12, Math.round(W / 70)));
  ctx.lineWidth = lw;
  ctx.lineJoin = "round";
  ctx.font = `620 ${fs}px "Hanken Grotesk", system-ui, sans-serif`;
  ctx.textBaseline = "middle";

  for (const d of dets) {
    const color = classColor(d.cls);
    const x = d.x1 * scale, y = d.y1 * scale, w = (d.x2 - d.x1) * scale, h = (d.y2 - d.y1) * scale;
    if (showBoxes) {
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, w, h);
    }
    if (showLabels) {
      const text = `${d.id != null ? "#" + d.id + " " : ""}${names[d.cls] ?? "class " + d.cls} ${Math.round(d.score * 100)}%`;
      const padX = Math.round(fs * 0.45), th = Math.round(fs * 1.55);
      const tw = Math.ceil(ctx.measureText(text).width) + padX * 2;
      const ty = y - th >= 0 ? y - th : y;          // above the box, or inside it when it touches the top edge
      const tx = Math.min(Math.max(0, x), Math.max(0, W - tw));
      ctx.fillStyle = color;
      ctx.fillRect(tx, ty, tw, th);
      ctx.fillStyle = "#0B1020";
      ctx.fillText(text, tx + padX, ty + th / 2 + 1);
    }
  }
}

/** Draw a source image and its detections onto a canvas sized up to `maxDim` on the longest side. */
export function renderImageDetections(canvas, source, dets, { names, showBoxes = true, showLabels = true, maxDim = 2048 } = {}) {
  const sw = source.naturalWidth || source.videoWidth || source.width;
  const sh = source.naturalHeight || source.videoHeight || source.height;
  if (!sw || !sh) return 1;
  const k = Math.min(1, maxDim / Math.max(sw, sh));
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  drawDetections(ctx, dets, { names, scale: k, showBoxes, showLabels });
  return k;
}
