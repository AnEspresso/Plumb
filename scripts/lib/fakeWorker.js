/* The real app/sw.js with a pretend network and a pretend cache, for appCss.test.js, appJs.test.js and appPage.test.js. No network,
 * no browser.
 *   const w = worker(saved, net, opts)   saved: {address: body} already in the cache; net(address, res, init): a response, a thrown error
 *                                        or a promise (one that never settles is a phone with bars and no data)
 *                                        opts.realTime: the worker's own time limits run on the real clock (default: at once)
 *   await w.install()              the list of addresses it saves at install
 *   w.installedFresh               the addresses install asked for past the phone's ordinary web cache (cache: 'reload')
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
  let updates = 0;
  const res = (body, status) => ({ body, status: status || 200, ok: !status || status < 400, clone() { return this; }, text: async () => String(body) });
  const raw = (q) => (typeof q === 'string' ? q : q.raw || q.url);
  const cache = { addAll: async (l) => { for (const q of l) { added.push(raw(q)); if (q && q.cache === 'reload') fresh.push(raw(q)); } }, add: async () => {},
    put: async (q, r) => { store.set(page(q.url || q), r.body); } };
  const strip = (u) => u.split('?')[0];
  class Request { constructor(u, o) { this.raw = u; this.url = page(u); this.cache = (o && o.cache) || 'default'; } }
  const ctx = { URL, Request, console: { log() {}, warn() {}, error() {} }, Response: { error: () => res('network error', 599) }, importScripts() { throw new Error('no signal'); },
    setTimeout: (opts && opts.realTime) ? setTimeout : (f) => setImmediate(f), location: { origin: ORIGIN },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true,
      match: async (q, o) => { const u = page(q.url || q); if (store.has(u)) return res(store.get(u)); if (o && o.ignoreSearch) for (const [k, v] of store) if (strip(k) === strip(u)) return res(v); return undefined; } },
    fetch: async (q, init) => net(q.url, res, init) };
  ctx.self = { location: ctx.location, addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} }, registration: { update: async () => { updates++; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SW, 'utf8'), ctx);
  return { store, installedFresh: fresh, updates: () => updates,
    install: async () => { let p; on.install({ waitUntil: (x) => { p = x; } }); await p; return added; },
    behind: async () => { const done = await Promise.allSettled(behind.splice(0)); await new Promise((d) => setImmediate(d)); return done; },
    get: async (u, mode) => { let p; on.fetch({ request: { url: page(u), method: 'GET', mode: mode || 'no-cors' }, respondWith: (x) => { p = x; }, waitUntil: (x) => { behind.push(Promise.resolve(x)); } }); const r = await p.catch((e) => res('network error: ' + e.message, 599)); await new Promise((d) => setImmediate(d)); return r; } };
}
const offline = () => { throw new Error('no signal'); };

module.exports = { worker, page, offline };
