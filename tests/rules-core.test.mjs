import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { RuleEngine, describe, message } = createRequire(import.meta.url)("../js/inference/rules-core.js");

const zoneRule = { id: 1, type: "zone", target: 7, count: 3, seconds: 5 };
const lineRule = { id: 2, type: "line", target: 9, count: 2, seconds: 10, dir: "in" };

test("zone rule fires once after the condition holds long enough, then re-arms", () => {
  const e = new RuleEngine(), fired = [];
  const step = (t, now) => fired.push(...e.evaluate([zoneRule], { t, zones: [{ id: 7, now }], events: [] }));
  step(0, 2); step(1, 3); step(3, 4); assert.equal(fired.length, 0);       // not long enough yet
  step(6, 3); assert.equal(fired.length, 1);                                // 5 s since t=1
  assert.equal(fired[0].value, 3);
  step(7, 5); step(20, 5); assert.equal(fired.length, 1);                   // does not repeat while it stays crowded
  step(21, 1); step(22, 3); step(28, 3); assert.equal(fired.length, 2);     // re-armed after dropping below
});

test("a brief spike never fires a zone rule", () => {
  const e = new RuleEngine();
  assert.equal(e.evaluate([zoneRule], { t: 0, zones: [{ id: 7, now: 5 }], events: [] }).length, 0);
  assert.equal(e.evaluate([zoneRule], { t: 2, zones: [{ id: 7, now: 0 }], events: [] }).length, 0);
  assert.equal(e.evaluate([zoneRule], { t: 6, zones: [{ id: 7, now: 5 }], events: [] }).length, 0);
});

test("line rule counts only the chosen direction and line inside the window, with a cooldown", () => {
  const e = new RuleEngine();
  const ev = [{ t: 1, type: "in", line: 9 }, { t: 2, type: "out", line: 9 }, { t: 3, type: "in", line: 8 }, { t: 4, type: "enter", zone: 7 }];
  assert.equal(e.evaluate([lineRule], { t: 5, zones: [], events: ev }).length, 0);       // only 1 matching "in"
  ev.push({ t: 6, type: "in", line: 9 });
  assert.equal(e.evaluate([lineRule], { t: 6, zones: [], events: ev }).length, 1);
  assert.equal(e.evaluate([lineRule], { t: 8, zones: [], events: ev }).length, 0);       // cooldown
  assert.equal(e.evaluate([lineRule], { t: 17, zones: [], events: ev }).length, 0);      // old events left the window
});

test("a deleted target is skipped and scrubbing backwards resets state", () => {
  const e = new RuleEngine();
  assert.equal(e.evaluate([zoneRule], { t: 0, zones: [], events: [] }).length, 0);
  e.evaluate([{ ...zoneRule, seconds: 0 }], { t: 50, zones: [{ id: 7, now: 9 }], events: [] });
  const again = e.evaluate([{ ...zoneRule, seconds: 0 }], { t: 1, zones: [{ id: 7, now: 9 }], events: [] });
  assert.equal(again.length, 1);
});

test("messages are readable", () => {
  assert.equal(describe(zoneRule, "Zone 1"), "Zone 1: 3+ inside for 5 s");
  assert.match(message(lineRule, "Line 2", 4), /Line 2: 4 In crossings within 10 s/);
});
