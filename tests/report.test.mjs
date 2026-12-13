import test from "node:test";
import assert from "node:assert/strict";
import { buildReportHtml, fmtTime } from "../js/core/report.js";

const base = {
  title: "Session report", source: "lobby.mp4", mode: "video", startedAt: Date.UTC(2026, 11, 13, 10, 0), durationSec: 125, frames: 3750, model: "yolov8n", confidence: 0.65, blurred: true,
  tracking: { uniqueObjects: 14, uniqueByClass: { person: 12, car: 2 }, lines: [{ name: "Line 1", in: 9, out: 4 }], zones: [{ name: "Zone 1", insideNow: 1, visited: 8, avgDwellSec: 4.2, maxDwellSec: 31 }] },
  series: [[0, 0], [30, 3], [60, 5], [90, 2], [120, 1]], peak: { count: 5, t: 60 },
  alerts: [{ t: 61, message: "Zone 1: 5 inside (limit 4) for 5 s" }],
  thumbs: [{ label: "Busiest moment", src: "data:image/jpeg;base64,/9j/4AAQ" }],
};

test("report contains the key numbers and sections", () => {
  const h = buildReportHtml(base);
  for (const s of ["lobby.mp4", "2:05", "3,750", "5 at 1:00", "Unique objects", "Line 1", "Zone 1", "People blurred", "Busiest moment", "<svg"]) assert.ok(h.includes(s), s);
});

test("all text is escaped and non-JPEG thumbnails are dropped", () => {
  const h = buildReportHtml({ ...base, source: '<img src=x onerror=alert(1)>', alerts: [{ t: 1, message: "</td><script>x()</script>" }],
    thumbs: [{ label: "bad", src: "javascript:alert(1)" }, { label: "svg", src: "data:image/svg+xml;base64,AAAA" }] });
  assert.ok(!h.includes("<script>x()"));
  assert.ok(!h.includes("<img src=x"));
  assert.ok(!h.includes("javascript:"));
  assert.ok(!h.includes("image/svg"));
});

test("works with tracking off and no data", () => {
  const h = buildReportHtml({ title: "t", durationSec: 0, frames: 0, series: [], alerts: [], thumbs: [], tracking: null });
  assert.ok(h.includes("Not enough data"));
  assert.ok(!h.includes("Counting lines"));
  assert.equal(fmtTime(-1), "0:00");
});
