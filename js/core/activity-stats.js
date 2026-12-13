/**
 * Pure helpers that turn recorded session summaries into dashboard numbers.
 * No DOM, no storage: everything here is unit-tested in tests/activity.test.mjs.
 *
 * A session summary is:
 *   { id, mode: "webcam" | "video", source, startedAt, endedAt, frames, detections,
 *     confSum, classes: { [className]: count }, peak, fpsN, fpsMs }
 *
 * `detections` counts every box in every processed frame. One person who stays in view
 * for 100 frames adds 100, so this is *not* a count of unique objects (that needs tracking).
 */

export const sessionAvgConfidence = (s) => (s.detections > 0 ? s.confSum / s.detections : null);
export const sessionFps = (s) => (s.fpsMs > 0 ? (s.fpsN / s.fpsMs) * 1000 : null);
export const sessionDurationMs = (s) => Math.max(0, s.endedAt - s.startedAt);

/** Totals across sessions plus the currently active ones (see Activity.active()). */
export function summarize(sessions, active = [], now = Date.now()) {
  let detections = 0, confSum = 0, frames = 0, fpsN = 0, fpsMs = 0, last7 = 0, unique = 0;
  const classes = new Map();
  const weekAgo = now - 7 * 864e5;
  for (const s of sessions) {
    detections += s.detections;
    unique += s.unique || 0;
    confSum += s.confSum;
    frames += s.frames;
    fpsN += s.fpsN;
    fpsMs += s.fpsMs;
    if (s.endedAt >= weekAgo) last7++;
    for (const [name, n] of Object.entries(s.classes)) classes.set(name, (classes.get(name) || 0) + n);
  }
  const live = active.map((a) => a.fps).filter((f) => Number.isFinite(f) && f > 0);
  return {
    sessions: sessions.length,
    sessionsLast7Days: last7,
    detections,
    uniqueObjects: unique,
    frames,
    avgConfidence: detections > 0 ? confSum / detections : null,
    avgFps: fpsMs > 0 ? (fpsN / fpsMs) * 1000 : null,
    liveFps: live.length ? live.reduce((a, b) => a + b, 0) / live.length : null,
    activeCount: active.length,
    classes: [...classes]
      .map(([name, count]) => ({ name, count, share: detections > 0 ? count / detections : 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/** Top `n` classes, with everything else folded into one "Other" entry (omitted when there is nothing left). */
export function topClasses(classes, n) {
  const top = classes.slice(0, n);
  const rest = classes.slice(n);
  if (rest.length) {
    const count = rest.reduce((a, c) => a + c.count, 0);
    const total = classes.reduce((a, c) => a + c.count, 0);
    top.push({ name: "Other", count, share: total ? count / total : 0, other: true });
  }
  return top;
}

const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** One bucket per local calendar day, oldest first, ending with today. Sessions are placed on the day they ended. */
export function dailyBuckets(sessions, days = 14, now = Date.now()) {
  const buckets = [];
  const index = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);            // noon: immune to DST shifts when stepping back whole days
    d.setDate(d.getDate() - i);
    const b = { key: dayKey(d.getTime()), ts: d.getTime(), sessions: 0, detections: 0 };
    index.set(b.key, b);
    buckets.push(b);
  }
  for (const s of sessions) {
    const b = index.get(dayKey(s.endedAt));
    if (b) { b.sessions++; b.detections += s.detections; }
  }
  return buckets;
}

export function timeAgo(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} ${d === 1 ? "day" : "days"} ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${pad(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}

export const formatCount = (n) => n.toLocaleString("en-US");
export const formatPercent = (v) => (v == null ? "–" : `${(v * 100).toFixed(v >= 0.995 ? 0 : 1)}%`);
export const formatFps = (v) => (v == null ? "–" : v.toFixed(1));
