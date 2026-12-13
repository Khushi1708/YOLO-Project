/*
 * track-core.js — object tracking and counting, no DOM and no dependencies.
 *
 *   Tracker  SORT-style multi-object tracker: a constant-velocity Kalman filter per box,
 *            Hungarian assignment on IoU, a short "lost" buffer so IDs survive brief occlusions,
 *            and a confirmation step so one-frame false positives never get an ID.
 *   Counter  virtual lines (in/out crossings) and polygon zones (occupancy, dwell time).
 *            Shapes use normalised 0..1 coordinates so they survive any video resolution.
 *
 * UMD so the browser (via tracking.js) and the Node tests load the same file.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TrackCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BIG = 1e6;

  /* ---------- geometry ---------- */
  function iou(a, b) {
    const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
    const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    if (w <= 0 || h <= 0) return 0;
    const inter = w * h;
    return inter / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter);
  }

  /** Positive when p lies on the "in" side of the directed line a -> b. */
  const side = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

  /** Did the movement p1 -> p2 cross the segment a -> b? Returns 0, +1 (towards the "in" side) or -1. */
  function crossing(a, b, p1, p2) {
    const s1 = side(a, b, p1), s2 = side(a, b, p2);
    // half-open: landing exactly on the line counts once, on the way out, never twice
    const dir = s1 <= 0 && s2 > 0 ? 1 : s1 >= 0 && s2 < 0 ? -1 : 0;
    if (!dir) return 0;
    const t1 = side(p1, p2, a), t2 = side(p1, p2, b);
    return t1 * t2 > 0 ? 0 : dir;
  }

  function pointInPolygon(p, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  /* ---------- Hungarian assignment (minimum cost, rectangular) ---------- */
  /** @returns {number[]} for each row, the assigned column or -1 */
  function hungarian(cost) {
    const n = cost.length;
    if (!n) return [];
    const m = cost[0].length;
    if (!m) return new Array(n).fill(-1);
    if (n > m) {
      const t = Array.from({ length: m }, (_, j) => cost.map((r) => r[j]));
      const a = hungarian(t);
      const res = new Array(n).fill(-1);
      a.forEach((i, j) => { if (i >= 0) res[i] = j; });
      return res;
    }
    const INF = 1e18;
    const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
    const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(m + 1).fill(INF), used = new Array(m + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = INF, j1 = 0;
        for (let j = 1; j <= m; j++) {
          if (used[j]) continue;
          const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= m; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const res = new Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) res[p[j] - 1] = j - 1;
    return res;
  }

  /* ---------- Kalman filter, one axis: state [position, velocity] ---------- */
  class Kalman1D {
    constructor(x, q, r) { this.x = x; this.v = 0; this.q = q; this.r = r; this.p00 = r; this.p01 = 0; this.p11 = q * 4; }
    predict() {
      this.x += this.v;
      this.p00 += 2 * this.p01 + this.p11 + this.q;
      this.p01 += this.p11;
      this.p11 += this.q;
    }
    update(z) {
      const s = this.p00 + this.r, k0 = this.p00 / s, k1 = this.p01 / s, y = z - this.x;
      this.x += k0 * y;
      this.v += k1 * y;
      const p00 = this.p00, p01 = this.p01;
      this.p00 = p00 * (1 - k0);
      this.p01 = p01 * (1 - k0);
      this.p11 -= k1 * p01;
    }
  }

  class Track {
    constructor(d, trailLen) {
      const w = d.x2 - d.x1, h = d.y2 - d.y1, s = Math.max(w, h);
      const q = (0.04 * s) ** 2, r = (0.06 * s) ** 2;
      this.id = null;                 // assigned on confirmation
      this.cls = d.cls;
      this.hits = 0;
      this.lost = 0;
      this.trailLen = trailLen;
      this.trail = [];
      this.kf = [(d.x1 + d.x2) / 2, (d.y1 + d.y2) / 2, w, h].map((x) => new Kalman1D(x, q, r));
      this.correct(d);
    }
    predict() { this.kf.forEach((k) => k.predict()); }
    box() {
      const [cx, cy, w, h] = this.kf.map((k) => k.x);
      return { x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 };
    }
    correct(d) {
      const z = [(d.x1 + d.x2) / 2, (d.y1 + d.y2) / 2, d.x2 - d.x1, d.y2 - d.y1];
      if (this.hits > 0) this.kf.forEach((k, i) => k.update(z[i]));
      this.hits++;
      this.lost = 0;
      this.det = d;
      this.trail.push([(d.x1 + d.x2) / 2, d.y2]);        // bottom-centre: where a person or car touches the ground
      if (this.trail.length > this.trailLen) this.trail.shift();
    }
  }

  /* ---------- Tracker ---------- */
  class Tracker {
    /** @param {{minIou?:number, maxLost?:number, minHits?:number, trail?:number}} [opts] */
    constructor(opts = {}) {
      this.o = { minIou: 0.2, maxLost: 15, minHits: 2, trail: 40, ...opts };
      this.reset();
    }
    reset() { this.tracks = []; this.nextId = 1; this.unique = {}; this.uniqueTotal = 0; }
    /** Forget live tracks (e.g. after a seek) but keep IDs and totals. */
    dropAll() { this.tracks = []; }

    /**
     * @param {{x1:number,y1:number,x2:number,y2:number,cls:number,score:number}[]} dets
     * @returns {object[]} confirmed objects seen in this frame, each with a stable `id` and a `trail`
     */
    update(dets) {
      const T = this.tracks, o = this.o;
      T.forEach((t) => t.predict());
      const cost = T.map((t) => {
        const tb = t.box();
        return dets.map((d) => {
          if (d.cls !== t.cls) return BIG;
          const v = iou(tb, d);
          return v >= o.minIou ? 1 - v : BIG;
        });
      });
      const asg = hungarian(cost);
      const taken = new Set(), seen = [];
      T.forEach((t, i) => {
        const j = asg[i];
        if (j >= 0 && cost[i][j] < BIG) {
          t.correct(dets[j]);
          taken.add(j);
          if (t.id === null && t.hits >= o.minHits) this._confirm(t);
          seen.push(t);
        } else {
          t.lost++;
        }
      });
      dets.forEach((d, j) => {
        if (taken.has(j)) return;
        const t = new Track(d, o.trail);
        if (o.minHits <= 1) this._confirm(t);
        T.push(t);
        if (t.id !== null) seen.push(t);
      });
      this.tracks = T.filter((t) => (t.id === null ? t.lost === 0 : t.lost <= o.maxLost));
      return seen.map((t) => ({ ...t.det, id: t.id, trail: t.trail }));
    }
    _confirm(t) {
      t.id = this.nextId++;
      this.unique[t.cls] = (this.unique[t.cls] || 0) + 1;
      this.uniqueTotal++;
    }
  }

  /* ---------- Counter: lines and zones ---------- */
  const MAX_EVENTS = 5000;

  class Counter {
    constructor({ grace = 2 } = {}) { this.grace = grace; this.reset(); }
    reset() { this.prev = new Map(); this.lines = new Map(); this.zones = new Map(); this.events = []; this.recent = []; }
    /** Forget per-object positions (after a seek) without losing counts. */
    dropAll() {
      this.prev.clear();
      this.zones.forEach((z) => this._closeAll(z));
    }
    _closeAll(z) {
      z.inside.forEach((e) => { z.done.push(e.last - e.since); });
      z.inside.clear();
    }
    _event(e) { if (this.events.length < MAX_EVENTS) this.events.push(e); this.recent.push(e); }

    /**
     * @param {object[]} tracked  output of Tracker.update
     * @param {number} t          clock in seconds (video time or wall time)
     * @param {number} w @param {number} h  source frame size in pixels
     * @param {{id:number,a:{x:number,y:number},b:{x:number,y:number}}[]} lines  normalised
     * @param {{id:number,pts:{x:number,y:number}[]}[]} zones  normalised
     */
    update(tracked, t, w, h, lines, zones) {
      if (!w || !h) return;
      const alive = new Set();
      for (const d of tracked) {
        alive.add(d.id);
        const p = { x: ((d.x1 + d.x2) / 2) / w, y: d.y2 / h };
        const before = this.prev.get(d.id);
        for (const ln of lines) {
          const st = this._line(ln.id);
          if (!before) continue;
          const dir = crossing(ln.a, ln.b, before.p, p);
          if (!dir) continue;
          const key = dir > 0 ? "in" : "out";
          st[key]++;
          st.byClass[d.cls] = st.byClass[d.cls] || { in: 0, out: 0 };
          st.byClass[d.cls][key]++;
          this._event({ t, type: key, track: d.id, cls: d.cls, line: ln.id });
        }
        for (const z of zones) {
          const st = this._zone(z.id);
          const inside = pointInPolygon(p, z.pts);
          const e = st.inside.get(d.id);
          if (inside && !e) {
            st.inside.set(d.id, { since: t, last: t, cls: d.cls });
            if (!st.seen.has(d.id)) { st.seen.add(d.id); st.seenByClass[d.cls] = (st.seenByClass[d.cls] || 0) + 1; }
            this._event({ t, type: "enter", track: d.id, cls: d.cls, zone: z.id });
          } else if (inside && e) {
            e.last = t;
          } else if (!inside && e) {
            st.done.push(e.last - e.since);
            st.inside.delete(d.id);
            this._event({ t, type: "exit", track: d.id, cls: d.cls, zone: z.id });
          }
        }
        this.prev.set(d.id, { p, t });
      }
      // objects not seen for a while: close their zone visit and forget their position
      for (const st of this.zones.values()) {
        for (const [id, e] of st.inside) {
          if (!alive.has(id) && t - e.last > this.grace) {
            st.done.push(e.last - e.since);
            st.inside.delete(id);
            this._event({ t, type: "exit", track: id, cls: e.cls, zone: st.id });
          }
        }
      }
      for (const [id, v] of this.prev) if (!alive.has(id) && t - v.t > 5) this.prev.delete(id);
      while (this.recent.length && this.recent[0].t < t - 120) this.recent.shift();   // rolling window used by alert rules
    }
    _line(id) { let s = this.lines.get(id); if (!s) this.lines.set(id, (s = { id, in: 0, out: 0, byClass: {} })); return s; }
    _zone(id) { let s = this.zones.get(id); if (!s) this.zones.set(id, (s = { id, inside: new Map(), seen: new Set(), seenByClass: {}, done: [] })); return s; }

    /** Current numbers for the shapes that exist now. */
    summary(lines, zones) {
      return {
        lines: lines.map((ln) => { const s = this._line(ln.id); return { id: ln.id, in: s.in, out: s.out, byClass: s.byClass }; }),
        zones: zones.map((z) => {
          const s = this._zone(z.id);
          const all = [...s.done, ...[...s.inside.values()].map((e) => e.last - e.since)];
          return {
            id: z.id,
            now: s.inside.size,
            seen: s.seen.size,
            seenByClass: s.seenByClass,
            avgDwell: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null,
            maxDwell: all.length ? Math.max(...all) : null,
          };
        }),
      };
    }
  }

  return { iou, side, crossing, pointInPolygon, hungarian, Tracker, Counter };
});
