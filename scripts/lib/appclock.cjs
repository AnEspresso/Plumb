'use strict';
/* scripts/lib/appclock.cjs: boot the real app (app/plumb.html) in jsdom on a virtual clock.

   The property tests (scripts/sync-props.test.js) play thousands of short sequences against the real sync code. On real
   timers each step waits for the app's own delays (650 ms before a push, 750 ms for a save, 8 s for the stuck guard), so
   1,000 sequences would take hours. Here the page's setTimeout, setInterval, requestAnimationFrame and Date are replaced,
   before any page script runs, by a clock the test moves forward: run(w, ms) fires every timer due in the next ms (in
   order, with the promises between them settled), then stops. Nothing in the app changes; only time is simulated.

   boot({html}) -> window; run(window, ms) -> number of timers fired. The page file can be swapped (APP_HTML) so the same
   tests run on an old app or a planted bug. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const PAGE = path.join(__dirname, '..', '..', 'app', 'plumb.html');
const tick = () => new Promise(r => setImmediate(r));

function boot(opts) {
  opts = opts || {};
  const src = fs.readFileSync(opts.html || PAGE, 'utf8').replace('</body>', '<script>window.$eval=c=>eval(c);</script></body>');
  const clk = { now: opts.start || Date.parse('2031-03-02T08:00:00Z'), seq: 0, q: new Map(), errs: [] };
  const dom = new JSDOM(src, { runScripts: 'dangerously', url: 'https://sim.test/', pretendToBeVisual: true,
    beforeParse(w) {
      w.indexedDB = { open: () => ({}) };
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.navigator.serviceWorker = { register: () => Promise.resolve({}), getRegistration: () => Promise.resolve(null), addEventListener() {} };
      w.scrollTo = () => {};
      w.__thrown = [];
      w.addEventListener('error', e => { w.__thrown.push(String(e.message || e.error)); });
      w.setTimeout = (fn, ms, ...a) => { const id = ++clk.seq; clk.q.set(id, { at: clk.now + Math.max(0, +ms || 0), fn, a, id }); return id; };
      w.clearTimeout = id => { clk.q.delete(id); };
      w.setInterval = (fn, ms, ...a) => { const id = ++clk.seq; const every = Math.max(10, +ms || 0); clk.q.set(id, { at: clk.now + every, fn, a, every, id }); return id; };
      w.clearInterval = w.clearTimeout;
      w.requestAnimationFrame = fn => w.setTimeout(() => fn(clk.now), 16);
      w.cancelAnimationFrame = w.clearTimeout;
      const RD = w.Date;
      function VD(...a) { if (!new.target) return new RD(clk.now).toString(); return a.length ? new RD(...a) : new RD(clk.now); }
      VD.prototype = RD.prototype; VD.now = () => clk.now; VD.parse = RD.parse; VD.UTC = RD.UTC;
      w.Date = VD;
    } });
  const w = dom.window;
  w.__clk = clk;
  return w;
}

/* move the page's clock forward by ms, firing each due timer in order; promises settle between timers */
async function run(w, ms) {
  const clk = w.__clk; const end = clk.now + ms; let n = 0;
  for (;;) {
    await tick();
    let best = null;
    for (const e of clk.q.values()) if (e.at <= end && (!best || e.at < best.at || (e.at === best.at && e.id < best.id))) best = e;
    if (!best) break;
    if (++n > 50000) throw new Error('appclock: more than 50,000 timers in one run (a timer loop in the page?)');
    clk.q.delete(best.id);
    if (best.at > clk.now) clk.now = best.at;
    if (best.every) { best.at = clk.now + best.every; clk.q.set(best.id, best); }
    try { best.fn(...best.a); } catch (e) { clk.errs.push(String((e && e.stack) || e)); }
  }
  clk.now = Math.max(clk.now, end);
  await tick();
  return n;
}

module.exports = { boot, run, tick, PAGE };
