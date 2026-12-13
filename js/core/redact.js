/*
 * Privacy blur: pixelates regions of the canvas in place. Pixelation (not a CSS/canvas blur filter) because it
 * works in every browser and, at ~6 cells across a person, nothing recognisable survives.
 */
let tmp = null;

export function pixelate(g, x, y, w, h, cells = 6) {
  const cw = g.canvas.width, ch = g.canvas.height;
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
  w = Math.min(cw - x, Math.ceil(w)); h = Math.min(ch - y, Math.ceil(h));
  if (w < 2 || h < 2) return;
  const block = Math.max(6, Math.ceil(Math.max(w, h) / cells));
  const tw = Math.max(1, Math.ceil(w / block)), th = Math.max(1, Math.ceil(h / block));
  tmp = tmp || document.createElement("canvas");
  tmp.width = tw; tmp.height = th;
  const t = tmp.getContext("2d");
  t.drawImage(g.canvas, x, y, w, h, 0, 0, tw, th);            // shrink: averages each block
  const prev = g.imageSmoothingEnabled;
  g.imageSmoothingEnabled = false;                            // grow without smoothing: hard-edged blocks
  g.drawImage(tmp, 0, 0, tw, th, x, y, w, h);
  g.imageSmoothingEnabled = prev;
}

/** Pixelate each detection (source-frame pixels, scaled by k), padded so a moving object is still covered. */
export function redactDetections(g, dets, k, pad = 0.2) {
  for (const d of dets) {
    const w = d.x2 - d.x1, h = d.y2 - d.y1, px = w * pad, py = h * pad;
    pixelate(g, (d.x1 - px) * k, (d.y1 - py) * k, (w + 2 * px) * k, (h + 2 * py) * k);
  }
}

/** Cover the whole frame; used until the first detection result arrives so nothing is shown unprotected. */
export function redactAll(g) { pixelate(g, 0, 0, g.canvas.width, g.canvas.height, 24); }
