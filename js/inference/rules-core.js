/*
 * rules-core.js — alert rules on top of the counter's output. No DOM.
 *
 *   zone rule  "at least N inside for S seconds"; fires once, re-arms when the zone drops below N
 *   line rule  "at least N crossings (in / out / either) within S seconds"; then waits S seconds before firing again
 *
 * UMD so the browser (via rules.js) and the Node tests load the same file.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RulesCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DIR_WORD = { in: "In crossings", out: "Out crossings", any: "crossings" };

  function describe(rule, name) {
    return rule.type === "zone"
      ? `${name}: ${rule.count}+ inside for ${rule.seconds} s`
      : `${name}: ${rule.count}+ ${DIR_WORD[rule.dir] || "crossings"} within ${rule.seconds} s`;
  }
  function message(rule, name, value) {
    return rule.type === "zone"
      ? `${name}: ${value} inside (limit ${rule.count}) for ${rule.seconds} s`
      : `${name}: ${value} ${DIR_WORD[rule.dir] || "crossings"} within ${rule.seconds} s`;
  }

  class RuleEngine {
    constructor() { this.s = new Map(); this.lastT = -Infinity; }
    reset() { this.s.clear(); this.lastT = -Infinity; }

    /**
     * @param {{id:number,type:"zone"|"line",target:number,count:number,seconds:number,dir?:string}[]} rules
     * @param {{t:number, zones:{id:number,now:number}[], events:{t:number,type:string,line?:number}[]}} ctx
     * @returns {{rule:object, value:number}[]} rules that fired on this call
     */
    evaluate(rules, ctx) {
      const { t, zones = [], events = [] } = ctx;
      if (t < this.lastT - 0.5) this.s.clear();            // the video was scrubbed backwards
      this.lastT = t;
      const ids = new Set(rules.map((r) => r.id));
      for (const k of [...this.s.keys()]) if (!ids.has(k)) this.s.delete(k);
      const fired = [];
      for (const r of rules) {
        let st = this.s.get(r.id);
        if (!st) this.s.set(r.id, (st = { since: null, armed: true, last: -Infinity }));
        if (r.type === "zone") {
          const z = zones.find((q) => q.id === r.target);
          if (!z) continue;
          if (z.now >= r.count) {
            if (st.since === null) st.since = t;
            if (st.armed && t - st.since >= r.seconds) { st.armed = false; fired.push({ rule: r, value: z.now }); }
          } else { st.since = null; st.armed = true; }
        } else if (r.type === "line") {
          if (t - st.last < r.seconds) continue;
          let n = 0;
          for (let i = events.length - 1; i >= 0; i--) {
            const e = events[i];
            if (e.t < t - r.seconds) break;
            if (e.line === r.target && (e.type === "in" || e.type === "out") && (r.dir === "any" || r.dir === e.type)) n++;
          }
          if (n >= r.count) { st.last = t; fired.push({ rule: r, value: n }); }
        }
      }
      return fired;
    }
  }

  return { RuleEngine, describe, message };
});
