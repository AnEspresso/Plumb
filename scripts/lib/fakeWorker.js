/* The real app/sw.js with a pretend network and a pretend cache, for appCss.test.js, appJs.test.js, appPage.test.js and appUpdate.test.js.
 * No network, no browser.
 *   const w = worker(saved, net, opts)   saved: {address: body} already in the cache; net(address, res, init): a response, a thrown error
 *                                        or a promise (one that never settles is a phone with bars and no data)
 *                                        res(body, status, {pieces, every}): a body that arrives in pieces, one every so many ms
 *                                        opts.realTime: the worker's own time limits run on the real clock (default: at once)
 *                                        opts.clock: they run on this clock ({setTimeout, clearTimeout})
 *                                        opts.active: an older version is already running on the phone (default: a first install)
 *   await w.install()              the list of app files it saves at install (it asks net for them)
 *   w.installedFresh               the addresses install asked for past the phone's ordinary web cache (cache: 'reload')
 *   w.asked                        every address it asked the network for
 *   w.own(address)                 what this version itself saved under that address (not what was there before)
 *   w.imported                     files the worker needs from elsewhere before it can start (importScripts)
 *   await w.get(address, mode)     what the page is given for that address ({body, status}; status 599 is a plain network failure);
 *                                  mode is the request mode, 'navigate' for opening the app
 *   await w.behind()               waits for what the worker still does after it has answered (its waitUntil work)
 *   w.updates()                    how many times the worker asked its registration to look for a new release
 *   w.store                        what is in the cache now
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SW = path.join(__dirname, '..', '..', 'app', 'sw.js');

const ORIGIN = 'https://siteplumb.com';
const page = (u) => new URL(u, ORIGIN + '/app/').href;
function worker(saved, net, opts) {
  const on = {}; const store = new Map(Object.entries(saved || {}).map(([k, v]) => [page(k), v])); const added = []; const fresh = []; const behind = [];
  const own = new Map(); const asked = []; const imported = [];
  let updates = 0;
  const later = (opts && opts.clock) ? opts.clock.setTimeout : (opts && opts.realTime) ? setTimeout : (f) => setImmediate(f);
  const cancel = (opts && opts.clock) ? opts.clock.clearTimeout : (opts && opts.realTime) ? clearTimeout : (id) => clearImmediate(id);
  const res = (body, status, slow) => ({ body, status: status || 200, ok: !status || status < 400, text: async () => String(body),
    clone() {
      /* a real copy has a body that is read in pieces; everything else here reads .body as the text */
      let left = (slow && slow.pieces) || 1;
      const read = () => (left-- > 0 ? (slow ? new Promise((r) => later(() => r({ done: false, value: 1 }), slow.every)) : Promise.resolve({ done: false, value: 1 })) : Promise.resolve({ done: true }));
      const copy = Object.assign({}, this); if (typeof body === 'string') copy.body = Object.assign(new String(body), { getReader: () => ({ read }) }); return copy;
    } });
  const raw = (q) => (typeof q === 'string' ? q : q.raw || q.url);
  const keep = (u, r) => { const b = r.body instanceof String ? String(r.body) : r.body; store.set(u, b); own.set(u, b); };
  const save = (q) => { if (page(q.url || q).startsWith(ORIGIN)) added.push(raw(q)); if (q && q.cache === 'reload') fresh.push(raw(q)); };
  const cache = { addAll: async (l) => { const got = await Promise.all(l.map((q) => ctx.fetch(q))); got.forEach((r, i) => { if (!r.ok) throw new TypeError('bad answer'); save(l[i]); keep(page(l[i].url || l[i]), r); }); },
    add: async (q) => { const r = await ctx.fetch(typeof q === 'string' ? { url: page(q) } : q); if (!r.ok) throw new TypeError('bad answer'); keep(page(q.url || q), r); },
    put: async (q, r) => { if (installing) save(q); keep(page(q.url || q), r); } };
  let installing = false;
  const strip = (u) => u.split('?')[0];
  class Request { constructor(u, o) { this.raw = u; this.url = page(u); this.cache = (o && o.cache) || 'default'; } }
  const ctx = { URL, Request, AbortController, Promise, console: { log() {}, warn() {}, error() {} }, Response: Object.assign(function (body, o) { return res(body, o && o.status); }, { error: () => res('network error', 599) }), importScripts(...l) { imported.push(...l); throw new Error('no signal'); },
    setTimeout: later, clearTimeout: cancel, location: { origin: ORIGIN },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true,
      match: async (q, o) => { const u = page(q.url || q); if (store.has(u)) return res(store.get(u)); if (o && o.ignoreSearch) for (const [k, v] of store) if (strip(k) === strip(u)) return res(v); return undefined; } },
    fetch: async (q, init) => { const u = typeof q === 'string' ? page(q) : q.url; asked.push(u); return net(u, res, init); } };
  ctx.self = { location: ctx.location, addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} },
    registration: { active: opts && opts.active ? {} : null, update: async () => { updates++; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SW, 'utf8'), ctx);
  return { store, installedFresh: fresh, updates: () => updates, asked, imported, own: (u) => own.get(page(u)),
    install: async () => { let p; installing = true; on.install({ waitUntil: (x) => { p = x; } }); try { await p; } finally { installing = false; } return added; },
    behind: async () => { const done = await Promise.allSettled(behind.splice(0)); await new Promise((d) => setImmediate(d)); return done; },
    get: async (u, mode) => { let p; on.fetch({ request: { url: page(u), method: 'GET', mode: mode || 'no-cors' }, respondWith: (x) => { p = x; }, waitUntil: (x) => { behind.push(Promise.resolve(x)); } }); const r = await p.catch((e) => res('network error: ' + e.message, 599)); await new Promise((d) => setImmediate(d)); return r; } };
}
const offline = () => { throw new Error('no signal'); };

module.exports = { worker, page, offline };
