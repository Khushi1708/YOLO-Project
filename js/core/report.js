/*
 * Builds a self-contained HTML report for one session. Pure: data in, string out, nothing is fetched.
 * Every piece of text is escaped; thumbnails are only accepted if they are JPEG data URIs.
 */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

export function fmtTime(s) {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}
const secs = (s) => (s == null ? "–" : `${s < 10 ? s.toFixed(1) : Math.round(s)} s`);

function chart(series, duration, peak) {
  const W = 720, H = 170, padL = 34, padB = 22, padT = 8, iw = W - padL - 8, ih = H - padB - padT;
  if (!series.length) return `<p class="muted">Not enough data for a chart.</p>`;
  const maxN = Math.max(1, ...series.map((p) => p[1]));
  const dur = Math.max(duration, series[series.length - 1][0], 1);
  const X = (t) => padL + (t / dur) * iw, Y = (n) => padT + ih - (n / maxN) * ih;
  const pts = series.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`);
  const area = `M${X(series[0][0]).toFixed(1)},${Y(0)} L${pts.join(" L")} L${X(series[series.length - 1][0]).toFixed(1)},${Y(0)} Z`;
  const peakDot = peak && peak.count > 0 ? `<circle cx="${X(peak.t).toFixed(1)}" cy="${Y(peak.count).toFixed(1)}" r="4.5" fill="#B45309"/>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Objects in view over time. Peak ${esc(peak ? peak.count : 0)}.">
    <line x1="${padL}" y1="${Y(0)}" x2="${W - 8}" y2="${Y(0)}" stroke="#CBD5E1"/>
    <line x1="${padL}" y1="${Y(maxN)}" x2="${W - 8}" y2="${Y(maxN)}" stroke="#E2E8F0" stroke-dasharray="3 4"/>
    <path d="${area}" fill="#4F46E5" fill-opacity=".14"/><polyline points="${pts.join(" ")}" fill="none" stroke="#4F46E5" stroke-width="2" stroke-linejoin="round"/>
    ${peakDot}
    <text x="${padL - 6}" y="${Y(maxN) + 4}" text-anchor="end" font-size="11" fill="#475569">${maxN}</text>
    <text x="${padL - 6}" y="${Y(0) + 4}" text-anchor="end" font-size="11" fill="#475569">0</text>
    <text x="${padL}" y="${H - 5}" font-size="11" fill="#475569">0:00</text>
    <text x="${W - 8}" y="${H - 5}" text-anchor="end" font-size="11" fill="#475569">${fmtTime(dur)}</text></svg>`;
}

const table = (head, rows) => rows.length
  ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
  : "";

/**
 * @param {object} d  { title, source, mode, startedAt, durationSec, frames, detections, avgConfidence, model, confidence,
 *   blurred, tracking: {uniqueObjects, uniqueByClass, lines, zones}|null, series: [t, n][], peak: {count, t},
 *   alerts: {t, message}[], thumbs: {label, src}[] }
 */
export function buildReportHtml(d) {
  const tr = d.tracking;
  const kpis = [
    ["Duration", fmtTime(d.durationSec)],
    ["Frames analysed", (d.frames || 0).toLocaleString("en-US")],
    ["Most objects at once", d.peak && d.peak.count ? `${d.peak.count} at ${fmtTime(d.peak.t)}` : "–"],
    ...(tr ? [["Unique objects", String(tr.uniqueObjects)]] : []),
    ["Alerts", String((d.alerts || []).length)],
  ];
  const thumbs = (d.thumbs || []).filter((t) => t && JPEG.test(t.src || ""));
  const uniq = tr ? Object.entries(tr.uniqueByClass || {}).sort((a, b) => b[1] - a[1]) : [];
  const date = Number.isFinite(d.startedAt) ? new Date(d.startedAt).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" }) : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(d.title || "Session report")}</title>
<style>
:root{color-scheme:light;--ink:#0F172A;--muted:#475569;--line:#E2E8F0;--accent:#4F46E5}
*{box-sizing:border-box}body{margin:0;background:#F8FAFC;color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 24px 56px}
h1{font-size:1.7rem;margin:0 0 4px}h2{font-size:1.05rem;margin:34px 0 10px}
.muted{color:var(--muted)}.badge{display:inline-block;margin-top:10px;padding:3px 11px;border-radius:999px;background:#ECFDF5;color:#047857;font-size:.85rem;font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:22px}
.kpi{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 14px}.kpi span{display:block;color:var(--muted);font-size:.82rem}.kpi strong{font-size:1.25rem;font-variant-numeric:tabular-nums}
.box{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;overflow-x:auto}svg{width:100%;height:auto;display:block}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;font-size:.93rem}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600;font-size:.84rem}tr:last-child td{border-bottom:0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}figure{margin:0;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}
figure img{width:100%;display:block}figcaption{padding:8px 12px;font-size:.86rem;color:var(--muted)}
footer{margin-top:40px;font-size:.84rem;color:var(--muted)}
@media print{body{background:#fff}main{padding:0}.box,table,figure,.kpi{break-inside:avoid}}
</style></head><body><main>
<h1>${esc(d.title || "Session report")}</h1>
<p class="muted">${esc(d.source || "")}${d.mode ? " · " + esc(d.mode) : ""}${date ? " · " + esc(date) : ""}</p>
${d.blurred ? `<span class="badge">People blurred in the images below</span>` : ""}
<div class="kpis">${kpis.map(([k, v]) => `<div class="kpi"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join("")}</div>

<h2>Objects in view over time</h2><div class="box">${chart(d.series || [], d.durationSec || 0, d.peak)}</div>

${tr && uniq.length ? `<h2>Unique objects</h2>${table(["Class", "Counted once each"], uniq.map(([c, n]) => [c, n]))}` : ""}
${tr && tr.lines.length ? `<h2>Counting lines</h2>${table(["Line", "In", "Out"], tr.lines.map((l) => [l.name, l.in, l.out]))}` : ""}
${tr && tr.zones.length ? `<h2>Zones</h2>${table(["Zone", "Inside at the end", "Visitors", "Average dwell", "Longest dwell"], tr.zones.map((z) => [z.name, z.insideNow, z.visited, secs(z.avgDwellSec), secs(z.maxDwellSec)]))}` : ""}
${(d.alerts || []).length ? `<h2>Alerts</h2>${table(["Time", "What happened"], d.alerts.map((a) => [fmtTime(a.t), a.message]))}` : ""}
${thumbs.length ? `<h2>Snapshots</h2><div class="grid">${thumbs.map((t) => `<figure><img src="${t.src}" alt="${esc(t.label)}"><figcaption>${esc(t.label)}</figcaption></figure>`).join("")}</div>` : ""}

<footer>Created on this device by YOLO Vision${d.model ? " using " + esc(d.model) : ""}${Number.isFinite(d.confidence) ? ", confidence threshold " + esc(d.confidence.toFixed(2)) : ""}. No video or image left the browser. To save as PDF, use your browser’s Print command.</footer>
</main></body></html>`;
}
