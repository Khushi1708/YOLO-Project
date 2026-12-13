import test from "node:test";
import assert from "node:assert/strict";
import { summarize, topClasses, dailyBuckets, dayKey, timeAgo, formatDuration, formatPercent, formatFps, sessionAvgConfidence, sessionFps, sessionDurationMs } from "../js/core/activity-stats.js";

const s = (o = {}) => ({ id: "x", mode: "webcam", source: "Webcam", startedAt: 0, endedAt: 60000, frames: 100, detections: 50, confSum: 40, classes: { person: 30, car: 20 }, peak: 3, fpsN: 100, fpsMs: 10000, ...o });

test("per-session numbers", () => {
  assert.equal(sessionAvgConfidence(s()), 0.8);
  assert.equal(sessionAvgConfidence(s({ detections: 0 })), null);
  assert.equal(sessionFps(s()), 10);
  assert.equal(sessionFps(s({ fpsMs: 0 })), null);
  assert.equal(sessionDurationMs(s({ startedAt: 100, endedAt: 50 })), 0);
});

test("summarize weights averages by detections and time, not by session count", () => {
  const now = 10 * 864e5;
  const a = s({ endedAt: now - 1000, detections: 100, confSum: 90, fpsN: 100, fpsMs: 10000 });
  const b = s({ endedAt: now - 20 * 864e5, detections: 300, confSum: 150, fpsN: 300, fpsMs: 10000, classes: { person: 300 } });
  const r = summarize([a, b], [{ fps: 8 }, { fps: 12 }, { fps: NaN }], now);
  assert.equal(r.sessions, 2);
  assert.equal(r.sessionsLast7Days, 1);
  assert.equal(r.detections, 400);
  assert.equal(r.avgConfidence, 240 / 400);
  assert.equal(r.avgFps, (400 / 20000) * 1000);
  assert.equal(r.liveFps, 10);
  assert.equal(r.activeCount, 3);
  assert.equal(r.classes[0].name, "person");
});

test("empty history gives empty values, never invented ones", () => {
  const r = summarize([], []);
  assert.equal(r.sessions, 0);
  assert.equal(r.avgConfidence, null);
  assert.equal(r.avgFps, null);
  assert.equal(r.liveFps, null);
  assert.deepEqual(r.classes, []);
});

test("topClasses folds the rest into Other", () => {
  const cls = [{ name: "a", count: 5 }, { name: "b", count: 3 }, { name: "c", count: 1 }, { name: "d", count: 1 }];
  const t = topClasses(cls, 2);
  assert.deepEqual(t.map((c) => c.name), ["a", "b", "Other"]);
  assert.equal(t[2].count, 2);
  assert.equal(topClasses(cls.slice(0, 2), 5).length, 2);
});

test("dailyBuckets: one bucket per day, oldest first, sessions placed on the day they ended", () => {
  const now = new Date(2026, 5, 15, 10, 0, 0).getTime();
  const b = dailyBuckets([s({ endedAt: now, detections: 7 }), s({ endedAt: now - 864e5, detections: 3 }), s({ endedAt: now - 99 * 864e5 })], 14, now);
  assert.equal(b.length, 14);
  assert.equal(b[13].key, dayKey(now));
  assert.equal(b[13].detections, 7);
  assert.equal(b[12].detections, 3);
  assert.equal(b.reduce((a, x) => a + x.sessions, 0), 2); // the 99-day-old session is outside the window
});

test("formatters", () => {
  assert.equal(timeAgo(1000, 1000 + 10000), "just now");
  assert.equal(timeAgo(0, 5 * 60 * 1000), "5 min ago");
  assert.equal(timeAgo(0, 3 * 3600 * 1000), "3 h ago");
  assert.equal(timeAgo(0, 2 * 864e5), "2 days ago");
  assert.equal(formatDuration(45000), "45 s");
  assert.equal(formatDuration(125000), "2 min 05 s");
  assert.equal(formatDuration(3 * 3600000 + 5 * 60000), "3 h 05 min");
  assert.equal(formatPercent(null), "–");
  assert.equal(formatPercent(0.8123), "81.2%");
  assert.equal(formatFps(null), "–");
  assert.equal(formatFps(12.34), "12.3");
});
