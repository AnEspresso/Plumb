#!/usr/bin/env node
/* A new version reaches an installed phone soon after it is live, even when one download or one check goes wrong.
 *
 * Why: 2.768.0 took about 45 minutes to reach an installed iPhone. In real WebKit (app/qa-update.js) each of these held a new version
 * back until the app was closed, and most of them blocked every later check as well:
 *   1. a download that never answers while the new worker installs: a font or a sign-in script from another site, or one app file;
 *   2. the push library, which the worker fetched from another site at every check (WebKit asks again even when it has a copy);
 *   3. a check or an install that failed (no signal yet when the phone wakes) was not tried again before the next return or the hour;
 *   4. when the first register failed, the second try never listened, never looked again and never moved to a new version;
 *   5. an app that was opened with no worker yet (a new install, or after "Update now") never reloaded for any later version;
 *   6. a request to another site that never answers (the weather) was held open by the worker with no limit, and a new worker cannot
 *      take over until the old one has finished everything it was given.
 * This runs the real app/sw.js and the real worker block of app/plumb.js on a pretend network and clock. No packages, no browser. */
'use strict';
const fs = require('fs');
const path = require('path');
const { worker, page } = require('../lib/fakeWorker.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const APP = path.join(__dirname, '..', '..', 'app');
const js = fs.readFileSync(path.join(APP, 'plumb.js'), 'utf8');
const silent = () => new Promise(() => {});
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const OTHER = /gstatic|googleapis/;
const MIN = 60000;

/* a clock moved by hand, with the promises between timers settled */
function clock() {
  let now = 0, seq = 0; const q = new Map();
  return { setTimeout: (fn, ms) => { q.set(++seq, { at: now + (ms || 0), fn }); return seq; }, clearTimeout: (id) => q.delete(id),
    setInterval: (fn, ms) => { const id = ++seq; q.set(id, { at: now + ms, fn, every: ms }); return id; },
    run: async (ms) => { const end = now + ms; for (;;) { await settle(); let k = null; for (const [id, e] of q) if (e.at <= end && (k === null || e.at < q.get(k).at)) k = id;
      if (k === null) break; const e = q.get(k); now = e.at; if (e.every) e.at += e.every; else q.delete(k); e.fn(); } now = end; await settle(); } };
}
/* did the install finish, and when (in ms of the pretend clock)? */
async function install(net, opts) {
  const c = clock(); const w = worker(opts && opts.saved, net, Object.assign({ clock: c, active: true }, opts)); const r = { w, done: null };
  let at = 0; w.install().then(() => { r.done = at; r.ok = true; }, () => { r.done = at; r.ok = false; });
  for (at = 0; at <= 3 * MIN && r.done === null; at += 1000) await c.run(1000);
  return r;
}

/* the worker block of the app, as written, with a pretend browser */
const block = (/\/\* @block worker \*\/\nif\('serviceWorker' in navigator\)\{[\s\S]*?\n\}\n/.exec(js) || [''])[0];
function phone(o) {
  const c = clock(); const on = {}; const doc = { hidden: false, documentElement: {}, getElementById: () => null, addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); } };
  const s = { looks: 0, reloads: 0, registers: 0, asked: [], fail: 0, regFail: 0, c, busy: false };
  const reg = { active: { state: 'activated' }, installing: null, waiting: null, on: {}, addEventListener: (k, f) => { (reg.on[k] = reg.on[k] || []).push(f); },
    update: async () => { s.looks++; if (s.fail > 0) { s.fail--; throw new TypeError('no signal'); } return reg; } };
  const sw = { controller: o && o.first ? null : {}, addEventListener: (k, f) => { (on['sw:' + k] = on['sw:' + k] || []).push(f); },
    register: async () => { s.registers++; if (s.regFail > 0) { s.regFail--; throw new TypeError('no signal'); } return reg; } };
  const win = { addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); } };
  const fire = (k) => (on[k] || []).forEach((f) => f({}));
  /* a new worker is found: it installs, or its install fails */
  s.found = (ok) => { const w = { state: 'installing', l: [], addEventListener: (k, f) => { w.l.push(f); } }; reg.installing = w; (reg.on.updatefound || []).forEach((f) => f());
    w.state = ok ? 'installed' : 'redundant'; reg.installing = null; w.l.forEach((f) => f()); if (ok) { sw.controller = w; fire('sw:controllerchange'); } };
  s.claim = () => { sw.controller = {}; fire('sw:controllerchange'); };
  s.back = () => { doc.hidden = false; fire('visibilitychange'); }; s.online = () => fire('online');
  const whenFree = (fn) => { if (s.busy) { c.setTimeout(() => whenFree(fn), 2000); return; } fn(); };
  new Function('navigator', 'document', 'window', 'setTimeout', 'clearTimeout', 'setInterval', 'whenFree', 'placeReload', 'MutationObserver', block)(
    { serviceWorker: sw }, doc, win, c.setTimeout, c.clearTimeout, c.setInterval, whenFree, () => { s.reloads++; }, class { observe() {} });
  s.open = async () => { fire('load'); await c.run(0); };
  return s;
}

(async () => {
  t('the worker block of the app was found', block.length > 500);
  const good = (u, res) => res('body of ' + u);

  /* ---- 1. a download that never answers ---- */
  let r = await install(good);
  t('nothing wrong: the new version installs at once', r.ok === true && r.done === 0, r.done);
  r = await install((u, res) => (/fonts\.googleapis/.test(u) ? silent() : good(u, res)));
  t('the font never answers: the new version does not wait for it', r.ok === true && r.done === 0, r.done);
  r = await install((u, res) => (/gstatic/.test(u) ? silent() : good(u, res)));
  t('the sign-in scripts never answer: the new version does not wait for them', r.ok === true && r.done === 0, r.done);
  let n = 0;
  r = await install((u, res) => (/p-es\.js/.test(u) && n++ < 1 ? silent() : good(u, res)));
  t('one app file never answers: it is asked for again, and the new version is in within a minute', r.ok === true && r.done <= MIN, r.done);
  r = await install((u, res) => (/p-es\.js/.test(u) ? silent() : good(u, res)));
  t('one app file never answers at all: the install gives up (so a later check can start again) and saves nothing', r.ok === false && ![...r.w.store.keys()].some((k) => /p\.html/.test(k)), r.done + ' ' + [...r.w.store.keys()].length);
  n = 0;
  r = await install((u, res) => (/p-es\.js/.test(u) && n++ < 1 ? res('Not found', 404) : good(u, res)));
  t('a 404 while a release goes out is asked for again, never saved', r.ok === true && r.w.store.get(page('p-es.js')) === 'body of ' + page('p-es.js'), r.w.store.get(page('p-es.js')));
  r = await install((u, res) => (/plumb\.js/.test(u) ? res('body', 200, { pieces: 20, every: 5000 }) : good(u, res)));
  t('a slow download that keeps coming is never given up on (20 pieces, 5 seconds apart)', r.ok === true, r.done);
  t('and it did not start over', r.w.asked.filter((u) => /plumb\.js/.test(u)).length === 1, r.w.asked.filter((u) => /plumb\.js/.test(u)).length);

  /* the copies for opening with no signal are still kept (C5) */
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.5/firebase-storage-compat.js';
  r = await install((u, res) => (OTHER.test(u) ? silent() : good(u, res)), { saved: { [SDK]: 'kept by the last version' } });
  t('the last version\'s copy of a sign-in script comes along, so opening with no signal still works', r.w.own(SDK) === 'kept by the last version', r.w.own(SDK));
  r = await install((u, res) => (OTHER.test(u) ? new Promise((ok) => setImmediate(() => ok(res('fresh')))) : good(u, res)), { active: false });
  t('the first install on a phone has no older version to hold back: it still waits to save them', r.ok === true && r.w.own(SDK) === 'fresh', r.w.own(SDK));

  /* ---- 2. the worker needs nothing from another site to start ---- */
  t('the worker starts without fetching a file from another site (WebKit asks for those again at every check)', worker({}, good).imported.length === 0, worker({}, good).imported.join());

  /* ---- 6. a request to another site that never answers ---- */
  const WX = 'https://geocoding-api.open-meteo.com/v1/search?name=Ferndale';
  const asks = async (net, saved) => {
    const c = clock(), w = worker(saved || {}, net, { clock: c, active: true }); const a = { w, done: null };
    let at = 0; w.get(WX, 'cors').then((got) => { a.done = at; a.got = got; });
    for (; at <= 3 * MIN && a.done === null; at += 1000) await c.run(1000);
    return a;
  };
  let a = await asks(silent);
  t('the weather never answers: the worker lets go of it, so a new version can take over', a.done !== null && a.done <= 15000, a.done);
  t('and the page is given a failed answer, not a broken one (WebKit reports an empty one as a page error)', !!a.got && a.got.status === 504 && !a.got.ok, JSON.stringify(a.got));
  a = await asks((u, res) => res('sunny'));
  t('a weather answer that comes is passed on at once', a.done === 0 && a.got.body === 'sunny', JSON.stringify([a.done, a.got]));
  a = await asks(silent, { [WX]: 'the last one' });
  t('with a saved copy and no signal the saved one still comes at once', a.done === 0 && a.got.body === 'the last one', JSON.stringify([a.done, a.got]));

  /* ---- 3. a check or an install that failed is tried again soon ---- */
  let p = phone(); await p.open();
  t('the app looks for a new version when it opens', p.looks === 1, p.looks);
  p.fail = 1; p.back(); await p.c.run(MIN);
  t('no signal when the phone wakes: it looks again within a minute, not an hour later', p.looks === 3, p.looks);
  p.fail = 999; const at = p.looks; p.back(); await p.c.run(60 * MIN);
  t('with no signal for an hour it keeps trying, but not constantly', p.looks - at >= 10 && p.looks - at <= 25, p.looks - at);
  p = phone(); await p.open(); p.fail = 1; p.back(); await p.c.run(0); p.online();  await p.c.run(0);
  t('it looks as soon as the signal is back', p.looks === 3, p.looks);
  p = phone(); await p.open(); await p.c.run(0); p.online(); await p.c.run(0);
  t('a signal that comes and goes with nothing missed asks for nothing', p.looks === 1, p.looks);
  p = phone(); await p.open(); p.found(false); await p.c.run(MIN);
  t('an install that failed is tried again within a minute', p.looks >= 2, p.looks);
  p = phone(); await p.open(); p.found(true); await p.c.run(0); const l = p.looks; await p.c.run(5 * MIN);
  t('an install that worked is not', p.reloads === 1 && p.looks === l, JSON.stringify([p.reloads, p.looks - l]));

  /* ---- 4. the first register failed ---- */
  p = phone(); p.regFail = 1; await p.open(); await p.c.run(10000);
  t('the first register failed: the second one looks for a new version too', p.registers === 2 && p.looks >= 1, JSON.stringify([p.registers, p.looks]));
  const before = p.looks; p.back(); await p.c.run(0);
  t('and looks on every return', p.looks === before + 1, p.looks - before);
  p.found(false); await p.c.run(MIN);
  t('and listens to what it finds', p.looks > before + 1, p.looks - before);
  p = phone(); p.regFail = 4; await p.open(); await p.c.run(5 * MIN);
  t('several failed registers in a row: it keeps trying', p.registers === 5 && p.looks >= 1, JSON.stringify([p.registers, p.looks]));

  /* ---- 5. opened with no worker yet ---- */
  p = phone({ first: true }); await p.open(); p.claim();
  t('a new install: the first worker taking over does not reload the page', p.reloads === 0, p.reloads);
  p.found(true); await p.c.run(0);
  t('and the next version does, with the app never closed', p.reloads === 1, p.reloads);
  p = phone({ first: true }); await p.open(); p.claim(); p.busy = true; p.found(true); await p.c.run(5 * MIN);
  const held = p.reloads; p.busy = false; await p.c.run(2000);
  t('and it still waits while somebody is in the middle of something, then reloads once', held === 0 && p.reloads === 1, JSON.stringify([held, p.reloads]));

  console.log(fails ? '\n' + fails + ' app update check(s) failed' : '\nall app update checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL the app update checks threw: ' + (e && e.stack)); process.exit(1); });
