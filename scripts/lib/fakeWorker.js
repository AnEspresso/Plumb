/* The real app/sw.js with a pretend network and a pretend cache, for appCss.test.js and appJs.test.js. No network, no browser.
 *   const w = worker(saved, net)   saved: {address: body} already in the cache; net(address, res): a response, a thrown error or a promise
 *   await w.install()              the list of addresses it saves at install
 *   await w.get(address)           what the page is given for that address ({body, status}; status 599 is a plain network failure)
 *   w.store                        what is in the cache now
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SW = path.join(__dirname, '..', '..', 'app', 'sw.js');

const ORIGIN = 'https://siteplumb.com';
const page = (u) => new URL(u, ORIGIN + '/app/').href;
function worker(saved, net) {
  const on = {}; const store = new Map(Object.entries(saved || {}).map(([k, v]) => [page(k), v])); const added = [];
  const res = (body, status) => ({ body, status: status || 200, ok: !status || status < 400, clone() { return this; } });
  const cache = { addAll: async (l) => { added.push(...l); }, add: async () => {}, put: async (q, r) => { store.set(q.url, r.body); } };
  const strip = (u) => u.split('?')[0];
  const ctx = { URL, console: { log() {}, warn() {}, error() {} }, Response: { error: () => res('network error', 599) }, importScripts() { throw new Error('no signal'); },
    setTimeout: (f) => setImmediate(f), location: { origin: ORIGIN },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true,
      match: async (q, o) => { const u = page(q.url || q); if (store.has(u)) return res(store.get(u)); if (o && o.ignoreSearch) for (const [k, v] of store) if (strip(k) === strip(u)) return res(v); return undefined; } },
    fetch: async (q) => net(q.url, res) };
  ctx.self = { location: ctx.location, addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} }, registration: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(SW, 'utf8'), ctx);
  return { store,
    install: async () => { let p; on.install({ waitUntil: (x) => { p = x; } }); await p; return added; },
    get: async (u) => { let p; on.fetch({ request: { url: page(u), method: 'GET', mode: 'no-cors' }, respondWith: (x) => { p = x; } }); const r = await p.catch((e) => res('network error: ' + e.message, 599)); await new Promise((d) => setImmediate(d)); return r; } };
}
const offline = () => { throw new Error('no signal'); };

module.exports = { worker, page, offline };
