import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { Tracker, Counter, hungarian, crossing, pointInPolygon } = createRequire(import.meta.url)("../js/inference/track-core.js");

const box = (cx, cy, w = 40, h = 80, cls = 0) => ({ x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2, cls, score: 0.9 });

test("hungarian finds the minimum-cost assignment, also when not square", () => {
  assert.deepEqual(hungarian([[4, 1, 3], [2, 0, 5], [3, 2, 2]]), [1, 0, 2]);
  assert.deepEqual(hungarian([[1, 9], [9, 1], [5, 5]]).slice(0, 2), [0, 1]);
  assert.deepEqual(hungarian([[1, 9, 9], [9, 1, 9]]), [0, 1]);
  assert.deepEqual(hungarian([]), []);
});

test("a moving object keeps one ID and is counted once", () => {
  const tr = new Tracker();
  let ids = new Set();
  for (let f = 0; f < 40; f++) tr.update([box(100 + f * 6, 200)]).forEach((d) => ids.add(d.id));
  assert.deepEqual([...ids], [1]);
  assert.equal(tr.uniqueTotal, 1);
});

test("a one-frame false positive never gets an ID", () => {
  const tr = new Tracker();
  assert.equal(tr.update([box(50, 50)]).length, 0);
  tr.update([]);
  tr.update([]);
  assert.equal(tr.uniqueTotal, 0);
});

test("ID survives a short occlusion but not a long one", () => {
  const tr = new Tracker({ maxLost: 5 });
  let id;
  for (let f = 0; f < 5; f++) id = tr.update([box(100 + f * 5, 100)]).at(-1)?.id ?? id;
  for (let f = 0; f < 4; f++) tr.update([]);
  assert.equal(tr.update([box(100 + 9 * 5, 100)])[0].id, id);
  for (let f = 0; f < 8; f++) tr.update([]);
  tr.update([box(300, 100)]);
  const later = tr.update([box(300, 100)]);
  assert.notEqual(later[0].id, id);
  assert.equal(tr.uniqueTotal, 2);
});

test("two nearby objects keep separate IDs and different classes never merge", () => {
  const tr = new Tracker();
  let out;
  for (let f = 0; f < 10; f++) out = tr.update([box(100 + f * 4, 100), box(300 - f * 4, 100), box(100 + f * 4, 100, 40, 80, 2)]);
  assert.equal(new Set(out.map((d) => d.id)).size, 3);
  assert.equal(tr.unique[0], 2);
  assert.equal(tr.unique[2], 1);
});

test("crossing reports direction and ignores misses", () => {
  const a = { x: 0, y: 0.5 }, b = { x: 1, y: 0.5 };
  assert.equal(crossing(a, b, { x: 0.5, y: 0.4 }, { x: 0.5, y: 0.6 }), 1);
  assert.equal(crossing(a, b, { x: 0.5, y: 0.6 }, { x: 0.5, y: 0.4 }), -1);
  assert.equal(crossing(a, b, { x: 0.5, y: 0.4 }, { x: 0.5, y: 0.45 }), 0);
  assert.equal(crossing({ x: 0, y: 0.5 }, { x: 0.3, y: 0.5 }, { x: 0.8, y: 0.4 }, { x: 0.8, y: 0.6 }), 0);
});

test("pointInPolygon", () => {
  const sq = [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.8, y: 0.8 }, { x: 0.2, y: 0.8 }];
  assert.ok(pointInPolygon({ x: 0.5, y: 0.5 }, sq));
  assert.ok(!pointInPolygon({ x: 0.9, y: 0.5 }, sq));
});

test("end to end: a person walking down through a line is counted once as 'in'", () => {
  const W = 640, H = 480, tr = new Tracker(), c = new Counter();
  const lines = [{ id: 1, a: { x: 0, y: 0.5 }, b: { x: 1, y: 0.5 } }];
  for (let f = 0; f < 30; f++) c.update(tr.update([box(320, 100 + f * 10)]), f / 10, W, H, lines, []);
  const s = c.summary(lines, []);
  assert.equal(s.lines[0].in, 1);
  assert.equal(s.lines[0].out, 0);
  assert.equal(c.events.filter((e) => e.type === "in").length, 1);
});

test("zones: occupancy, unique visitors and dwell time", () => {
  const W = 640, H = 480, tr = new Tracker(), c = new Counter({ grace: 1 });
  const zones = [{ id: 1, pts: [{ x: 0.4, y: 0.4 }, { x: 0.9, y: 0.4 }, { x: 0.9, y: 0.95 }, { x: 0.4, y: 0.95 }] }];
  // stands still inside the zone for 3 s (30 frames at 10 fps), then disappears
  for (let f = 0; f < 30; f++) c.update(tr.update([box(400, 300)]), f / 10, W, H, zones.length ? [] : [], zones);
  let s = c.summary([], zones);
  assert.equal(s.zones[0].now, 1);
  assert.equal(s.zones[0].seen, 1);
  for (let f = 30; f < 60; f++) c.update(tr.update([]), f / 10, W, H, [], zones);
  s = c.summary([], zones);
  assert.equal(s.zones[0].now, 0);
  assert.equal(s.zones[0].seen, 1);
  assert.ok(s.zones[0].avgDwell > 2.5 && s.zones[0].avgDwell < 3.5, `dwell ${s.zones[0].avgDwell}`);
});
