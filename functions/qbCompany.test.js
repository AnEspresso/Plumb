'use strict';
/* MB9 (launch audit 2026-12-16, issue #373): one QuickBooks connection per company, not per login.
   Before: tokens lived in qb/{uid}. The owner connected; their bookkeeper (a builder with Money in the same company) was
   told to connect first, and if they did, the books could split across two QuickBooks companies.
   Rule this file holds, through the real functions/index.js (firebase stubbed, a fake Firestore, a fake Intuit):
   - Builder A (owner of company O1) connects: the tokens go to qb/O1 with connectedByUid and connectedByName.
   - Builder B (O1, with Money) sees connected + connectedByName and sends costs with qb/O1.
   - Builder C (O1, no Money) and Builder D (company O2) are refused status, connect, send and disconnect for O1, and
     learn nothing about O1's connection.
   - Money for the company is read only from the company record (moneyCo, written by the company owner). What a house
     says about someone never counts, and a company record with no owner saved is refused.
   - Disconnect ends it for the whole company. Deleting one teammate's account keeps the company's connection while
     another builder stays; the last builder's delete removes it.
   - An old qb/{uid} connection moves to the company once (never copied), and a login with no company record keeps
     its own qb/{uid} as before. */
const Module = require('module');
const path = require('path');
const crypto = require('crypto');

/* ---------- a Firestore-shaped fake: deep merge, dotted update with delete, where, serialized transactions ---------- */
const store = {};
const DEL = { __del: true };
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const merge = (t, d) => { Object.keys(d).forEach((k) => { if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && t[k] && typeof t[k] === 'object') merge(t[k], d[k]); else t[k] = clone(d[k]); }); return t; };
function applyUpdate(doc, patch) {
  const out = clone(doc || {});
  for (const [k, v] of Object.entries(patch)) {
    const parts = k.split('.'); let o = out;
    for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    const last = parts[parts.length - 1];
    if (v && v.__del) delete o[last];
    else if (v && v.__arrRemove !== undefined) o[last] = (o[last] || []).filter((x) => x !== v.__arrRemove);
    else o[last] = clone(v);
  }
  return out;
}
const kids = (p) => Object.keys(store).filter((k) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
const snap = (p) => ({ id: p.split('/').pop(), exists: store[p] !== undefined, data: () => clone(store[p]), ref: ref(p) });
const many = (keys) => { const docs = keys.map(snap); return { docs, empty: !docs.length, size: docs.length, forEach: (f) => docs.forEach(f) }; };
function ref(p) {
  return { id: p.split('/').pop(), path: p,
    get: async () => snap(p),
    set: async (v, o) => { store[p] = (o && o.merge && store[p]) ? merge(clone(store[p]), v) : clone(v); },
    update: async (v) => { if (store[p] === undefined) throw Object.assign(new Error('5 NOT_FOUND'), { code: 5 }); store[p] = applyUpdate(store[p], v); },
    delete: async (pre) => { if (pre && pre.exists && store[p] === undefined) throw Object.assign(new Error('5 NOT_FOUND: no entity to delete'), { code: 5 }); delete store[p]; },
    collection: (c) => coll(p + '/' + c) };
}
function coll(p) {
  return { doc: (id) => ref(p + '/' + id),
    get: async () => many(kids(p)),
    limit: () => ({ get: async () => many(kids(p).slice(0, 1)) }),
    where: (f, op, v) => ({ get: async () => many(kids(p).filter((k) => { const x = (store[k] || {})[f]; return op === 'array-contains' ? Array.isArray(x) && x.includes(v) : x === v; })) }) };
}
let chain = Promise.resolve();
const db = {
  collection: (c) => coll(c),
  batch: () => { const ops = []; return { delete: (r) => ops.push(r), commit: async () => { for (const r of ops) await r.delete(); } }; },
  collectionGroup: () => ({ where: () => ({ get: async () => many([]) }) }),
  runTransaction: (fn) => {
    const run = chain.then(async () => {
      const ops = [];
      const out = await fn({ get: (r) => r.get(), set: (r, v, o) => ops.push(() => r.set(v, o)), update: (r, v) => ops.push(() => r.update(v)), delete: (r) => ops.push(() => r.delete()) });
      for (const f of ops) await f();
      return out;
    });
    chain = run.then(() => null, () => null); return run;
  },
};

/* ---------- load the real index.js with firebase stubbed ---------- */
const http = {};
const TOKENS = { 'tok-A': { uid: 'uA', name: 'Alex Raye' }, 'tok-B': { uid: 'uB' }, 'tok-C': { uid: 'uC', name: 'Cal Stone' }, 'tok-D': { uid: 'uD', name: 'Dana Ortiz' }, 'tok-S': { uid: 'uS', name: 'Sol Builder' } };
const FieldValue = { serverTimestamp: () => 'ts', increment: (n) => n, delete: () => DEL, arrayUnion: (...a) => a, arrayRemove: (u) => ({ __arrRemove: u }) };
const admin = {
  initializeApp() {},
  firestore: Object.assign(() => db, { FieldValue }),
  auth: () => ({ verifyIdToken: async (tok) => { if (TOKENS[tok]) return Object.assign({}, TOKENS[tok]); throw new Error('bad token'); } }),
  storage: () => ({ bucket: () => ({}) }),
  messaging: () => ({}),
};
const fnStub = new Proxy({}, { get: (_, k) => {
  if (k === 'onRequest') return (a, b) => { const h = typeof a === 'function' ? a : b; h.__http = true; return h; };
  if (k === 'setGlobalOptions') return () => {};
  return () => ({});
} });
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'firebase-admin') return admin;
  if (req.startsWith('firebase-admin/')) return { FieldValue, Timestamp: {} };
  if (req.startsWith('firebase-functions')) return fnStub;
  return realLoad.call(this, req, ...rest);
};
['QB_ENV', 'QB_REDIRECT_URI', 'QB_APP_URL', 'INTUIT_PROD_CLIENT_ID', 'INTUIT_PROD_CLIENT_SECRET'].forEach((k) => { delete process.env[k]; });
process.env.INTUIT_CLIENT_ID = 'test-client';
process.env.INTUIT_CLIENT_SECRET = 'test-not-a-secret';
process.env.QB_API_BASE = 'https://qb.test';
const idx = require(path.join(__dirname, 'index.js'));
const { deleteAccount } = require('./lib/deleteAccount');   // loaded above with the stubbed FieldValue
const qbCompany = require('./lib/qbCompany');
Module._load = realLoad;
Object.keys(idx).forEach((k) => { if (idx[k] && idx[k].__http) http[k] = idx[k]; });

/* ---------- a fake Intuit: token trade, company name, and the accounting calls (by realm) ---------- */
const sentTo = []; let nextId = 1;
global.fetch = async (url, opts) => {
  const u = String(url);
  if (/tokens\/bearer/.test(u)) return { ok: true, status: 200, json: async () => ({ access_token: 'acc-' + nextId, refresh_token: 'ref-' + (nextId++), expires_in: 3600 }), text: async () => '' };
  if (/revoke/.test(u)) return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  const m = /\/v3\/company\/([^/]+)\/(\w+)/.exec(u);
  if (!m) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  const realm = decodeURIComponent(m[1]), what = m[2];
  if (what === 'companyinfo') return { ok: true, status: 200, json: async () => ({ CompanyInfo: { CompanyName: 'Raye Homes' } }), text: async () => '' };
  if (what === 'query') return { ok: true, status: 200, json: async () => ({ QueryResponse: {} }), text: async () => '' };
  const id = String(nextId++);
  if (what === 'purchase') sentTo.push({ realm, token: (opts.headers || {}).Authorization, body: JSON.parse(opts.body) });
  const key = what.charAt(0).toUpperCase() + what.slice(1);
  return { ok: true, status: 200, json: async () => ({ [key]: { Id: id } }), text: async () => '' };
};

const REAL_CONSOLE = { log: console.log, warn: console.warn, error: console.error, info: console.info };
async function hit(handler, { method = 'POST', query = {}, headers = {}, body } = {}) {
  const out = { status: 200, headers: {}, body: '', lines: [] };
  const res = {
    status(c) { out.status = c; return res; },
    set(k, v) { if (typeof k === 'object') Object.keys(k).forEach((h) => { out.headers[h.toLowerCase()] = k[h]; }); else out.headers[String(k).toLowerCase()] = v; return res; },
    send(b) { out.body = String(b === undefined ? '' : b); return res; },
    json(o) { out.body = JSON.stringify(o); return res; },
  };
  const req = { method, query, headers, body: body === undefined ? {} : body };
  const grab = (sev) => (...a) => { out.lines.push({ stream: sev, text: a.map(String).join(' ') }); };
  console.log = grab('log'); console.info = grab('info'); console.warn = grab('warn'); console.error = grab('error');
  try { await handler(req, res); } catch (e) { out.threw = e; } finally { Object.assign(console, REAL_CONSOLE); }
  return out;
}
const resultOf = (o) => { try { return JSON.parse(o.body).result || null; } catch (e) { return null; } };
const as = (tok) => ({ authorization: 'Bearer ' + tok, origin: 'https://siteplumb.com', 'content-type': 'application/json' });
const call = async (fn, tok, data) => { const o = await hit(http[fn], { body: { data: data || {} }, headers: as(tok) }); return Object.assign({ http: o.status, threw: o.threw && String(o.threw) }, resultOf(o) || {}); };
async function connect(tok, data) {
  const c = await call('qbConnect', tok, data);
  if (!c.url) return { refused: c };
  const state = new URL(c.url).searchParams.get('state');
  const back = await hit(http.qbCallback, { method: 'GET', query: { code: 'AB11-' + crypto.randomBytes(4).toString('hex'), state, realmId: '9341453172381234567' } });
  const key = (/#qbfinish=([0-9a-f]{40})$/.exec(String(back.headers.location || '')) || [])[1];
  return { key, finish: (t) => call('qbFinish', t || tok, { key }) };
}

const fails = []; let pass = 0;
const t = (name, ok, detail) => { if (ok) pass++; else fails.push(name + (detail ? ' :: ' + JSON.stringify(detail).slice(0, 300) : '')); };
const LIVE = (o) => Object.assign({ realmId: 'R-OLD', accessToken: 'acc-old', refreshToken: 'ref-old', expiresAt: Date.now() + 3600e3, connectedAt: 1, env: 'sandbox', company: 'Raye Homes' }, o || {});
const COST = (id, o) => ({ data: Object.assign({ id, rt: 'actual', kind: 'spent', amount: 120, payee: 'Lumber Co', t: 1792400000000 }, o || {}) });
function seed() {
  Object.keys(store).forEach((k) => delete store[k]);
  /* company O1: A owns it, B keeps the books (A gave them Money), C runs the site (no Money). Company O2: D. */
  store['orgs/O1'] = { id: 'O1', owner: 'uA', members: { uA: 'builder', uB: 'builder', uC: 'builder' }, moneyCo: { uB: true, uC: false } };
  store['orgs/O2'] = { id: 'O2', owner: 'uD', members: { uD: 'builder' } };
  store['sites/h1'] = { mode: 'live', members: { uA: 'builder', uB: 'builder', uC: 'builder', uH: 'client' }, memberUids: ['uA', 'uB', 'uC', 'uH'],
    meta: { org: 'O1', street: '12 Oak', memberInfo: { uB: { name: 'Bea Lund', rpRole: 'office', gates: { moneyJob: true, moneyCo: true } }, uC: { name: 'Cal Stone', rpRole: 'superintendent', gates: { moneyJob: false, moneyCo: false } }, uH: { name: 'Ana' } } } };
  store['sites/h1/costs/c1'] = COST('c1');
  store['sites/h2'] = { mode: 'live', members: { uD: 'builder' }, memberUids: ['uD'], meta: { org: 'O2', street: '9 Elm' } };
}
const companyKeys = () => Object.keys(store).filter((k) => k.startsWith('qb/'));

(async () => {
  /* ===== 1. A connects for the company ===== */
  seed();
  let s = await call('qbStatus', 'tok-A', { orgId: 'O1' });
  t('A before: not connected, and told the connection is company-wide', s.connected === false && s.scope === 'company', s);
  let c = await connect('tok-A', { orgId: 'O1' });
  let f = await c.finish();
  t('A finishes connecting', f.ok === true && f.company === 'Raye Homes' && f.scope === 'company', f);
  t('the tokens are stored on the company, qb/O1, and nowhere else', store['qb/O1'] && store['qb/O1'].refreshToken && companyKeys().join() === 'qb/O1', companyKeys());
  t('qb/O1 records who connected it', store['qb/O1'].connectedByUid === 'uA' && store['qb/O1'].connectedByName === 'Alex Raye', store['qb/O1']);

  /* ===== 2. B (same company, Money) sees it and sends with it ===== */
  s = await call('qbStatus', 'tok-B', { orgId: 'O1' });
  t('B sees connected with who connected it', s.connected === true && s.connectedByName === 'Alex Raye' && s.company === 'Raye Homes' && s.scope === 'company', s);
  t('the status never carries a uid or email of who connected', !('connectedByUid' in s) && !JSON.stringify(s).includes('uA'), s);
  const realm = store['qb/O1'].realmId; sentTo.length = 0;
  let x = await call('qbExportCosts', 'tok-B', { siteId: 'h1' });
  t('B sends the house costs', x.ok === true && x.created === 1, x);
  t('the cost went to the company QuickBooks, with the company tokens', sentTo.length === 1 && sentTo[0].realm === realm && sentTo[0].token === 'Bearer ' + store['qb/O1'].accessToken, sentTo);
  t('the cost is marked sent', !!store['sites/h1/costs/c1'].data.qbId);
  /* an older app sends no company id: the company is found from B's houses */
  s = await call('qbStatus', 'tok-B', {});
  t('older app (no orgId): B still sees the company connection', s.connected === true && s.scope === 'company' && s.connectedByName === 'Alex Raye', s);

  /* ===== 3. C (same company, no Money) is refused everything ===== */
  store['sites/h1/costs/c2'] = COST('c2', { amount: 55 }); sentTo.length = 0;
  s = await call('qbStatus', 'tok-C', { orgId: 'O1' });
  t('C status: refused no-money-access, and nothing about the connection', s.connected === false && s.refused === 'no-money-access' && !s.company && !s.connectedByName && !s.realmId, s);
  x = await call('qbExportCosts', 'tok-C', { siteId: 'h1' });
  t('C send: refused no-money-access, nothing sent', x.ok === false && x.reason === 'no-money-access' && sentTo.length === 0, x);
  let d = await call('qbDisconnect', 'tok-C', { orgId: 'O1' });
  t('C disconnect: refused, the company stays connected', d.ok === false && d.reason === 'no-money-access' && store['qb/O1'] && store['qb/O1'].refreshToken, d);
  c = await connect('tok-C', { orgId: 'O1' });
  t('C connect: refused before any Intuit link', c.refused && c.refused.ok === false && c.refused.reason === 'no-money-access', c);
  /* C with Money on the house only through the job-money gate is still no */
  store['sites/h1'].meta.memberInfo.uC.gates.moneyJob = true;
  t('C with job money only is still refused', (await call('qbStatus', 'tok-C', { orgId: 'O1' })).refused === 'no-money-access');
  /* C makes a house of their own that names O1 (any account can): no entry there, but O1 has an owner, so still no */
  store['sites/hC'] = { mode: 'live', members: { uC: 'builder' }, memberUids: ['uC'], meta: { org: 'O1', street: '1 Side St' } };
  store['sites/hC/costs/k1'] = COST('k1');
  t('C cannot get company Money by making a house that names the company', (await call('qbStatus', 'tok-C', { orgId: 'O1' })).refused === 'no-money-access');
  x = await call('qbExportCosts', 'tok-C', { siteId: 'hC' });
  t('and cannot send that house to the company QuickBooks', x.ok === false && x.reason === 'no-money-access' && sentTo.length === 0, x);
  delete store['sites/hC']; delete store['sites/hC/costs/k1'];

  /* ===== 3b. what a house says about someone gives no company Money, even with the company owner on that house ===== */
  for (const [label, entry] of [['owner role', { rpRole: 'owner' }], ['owner mark', { owner: true }], ['Money on', { rpRole: 'office', gates: { moneyJob: true, moneyCo: true } }], ['Money on, saved as 1', { gates: { moneyCo: 1 } }]]) {
    for (const [saved, given] of [['nothing saved for C', undefined], ['Money off saved for C', false]]) {
      const at = 'house entry (' + label + '), ' + saved + ': ';
      seed(); store['qb/O1'] = LIVE({ connectedByUid: 'uA', connectedByName: 'Alex Raye' }); sentTo.length = 0;
      if (given === undefined) delete store['orgs/O1'].moneyCo.uC; else store['orgs/O1'].moneyCo.uC = given;
      store['sites/hC'] = { mode: 'live', members: { uC: 'builder', uA: 'builder' }, memberUids: ['uC', 'uA'],
        meta: { org: 'O1', street: '1 Side St', memberInfo: { uC: Object.assign({ name: 'Cal Stone' }, entry), uA: { name: 'Alex Raye', rpRole: 'owner' } } } };
      store['sites/hC/costs/k1'] = COST('k1');
      s = await call('qbStatus', 'tok-C', { orgId: 'O1' });
      t(at + 'status is refused no-money-access and says nothing about the connection', s.connected === false && s.refused === 'no-money-access' && !s.company && !s.connectedByName, s);
      t(at + 'the same for an older app that sends no company id', (await call('qbStatus', 'tok-C', {})).refused === 'no-money-access');
      c = await connect('tok-C', { orgId: 'O1' });
      t(at + 'connect is refused before any Intuit link', c.refused && c.refused.reason === 'no-money-access', c);
      x = await call('qbExportCosts', 'tok-C', { siteId: 'hC' });
      t(at + 'send is refused and nothing is sent', x.ok === false && x.reason === 'no-money-access' && sentTo.length === 0 && !store['sites/hC/costs/k1'].data.qbId, x);
      d = await call('qbDisconnect', 'tok-C', { orgId: 'O1' });
      t(at + 'disconnect is refused and the company stays connected', d.ok === false && d.reason === 'no-money-access' && !!store['qb/O1'] && store['qb/O1'].refreshToken === 'ref-old', d);
      /* a finish already waiting for C (they had Money when they tapped Connect) is asked again */
      const key = crypto.randomBytes(20).toString('hex'), id = crypto.createHash('sha256').update(key).digest('hex');
      store['qbStates/' + id] = { kind: 'finish', uid: 'uC', code: 'AB11-x', realmId: 'R-OTHER', ts: Date.now(), org: 'O1' };
      f = await call('qbFinish', 'tok-C', { key });
      t(at + 'a finish is refused and the company connection is unchanged', f.ok === false && f.reason === 'no-money-access' && !!store['qb/O1'] && store['qb/O1'].realmId === 'R-OLD', f);
    }
  }
  /* the other way round: Money on the company record is enough, whatever B's house entry says */
  seed(); store['qb/O1'] = LIVE({ connectedByUid: 'uA', connectedByName: 'Alex Raye' }); delete store['sites/h1'].meta.memberInfo.uB.gates;
  t('B, given Money on the company record, sees the connection whatever the house entry says', (await call('qbStatus', 'tok-B', { orgId: 'O1' })).connected === true);
  /* only a plain true counts */
  for (const v of [false, null, 1, 'true', { on: true }]) {
    store['orgs/O1'].moneyCo.uB = v;
    t('company record Money saved as ' + JSON.stringify(v) + ' is not Money', (await call('qbStatus', 'tok-B', { orgId: 'O1' })).refused === 'no-money-access');
  }
  /* Money left on the record of someone no longer in the company */
  seed(); delete store['orgs/O1'].members.uB;
  t('Money without being in the company is refused not-your-company', (await call('qbStatus', 'tok-B', { orgId: 'O1' })).refused === 'not-your-company');
  seed(); store['qb/O1'] = LIVE({ connectedByUid: 'uA', connectedByName: 'Alex Raye' }); sentTo.length = 0;

  /* ===== 4. D (another company) is refused everything for O1 ===== */
  s = await call('qbStatus', 'tok-D', { orgId: 'O1' });
  t('D status for O1: refused not-your-company, nothing about it', s.connected === false && s.refused === 'not-your-company' && !s.company && !s.connectedByName, s);
  d = await call('qbDisconnect', 'tok-D', { orgId: 'O1' });
  t('D disconnect for O1: refused, O1 stays connected', d.ok === false && d.reason === 'not-your-company' && store['qb/O1'] && store['qb/O1'].refreshToken, d);
  c = await connect('tok-D', { orgId: 'O1' });
  t('D connect for O1: refused', c.refused && c.refused.reason === 'not-your-company', c);
  x = await call('qbExportCosts', 'tok-D', { siteId: 'h1' });
  t('D send for an O1 house D is not on: refused', x.ok === false && x.reason === 'not-your-site' && sentTo.length === 0, x);
  /* D added to the O1 house as a builder with Money, but not in the O1 company record: still not O1's QuickBooks */
  store['sites/h1'].members.uD = 'builder'; store['sites/h1'].memberUids.push('uD'); store['sites/h1'].meta.memberInfo.uD = { name: 'Dana', rpRole: 'office', gates: { moneyCo: true } };
  x = await call('qbExportCosts', 'tok-D', { siteId: 'h1' });
  t('D on the house but outside the company: refused not-your-company', x.ok === false && x.reason === 'not-your-company' && sentTo.length === 0, x);
  t('D own company: D sees O2, not connected', (await call('qbStatus', 'tok-D', {})).connected === false);
  t('a made-up company id is refused, never used as a document path', (await call('qbStatus', 'tok-B', { orgId: '../qb/O1' })).refused === 'not-your-company');

  /* ===== 5. Disconnect ends it for the whole company ===== */
  d = await call('qbDisconnect', 'tok-B', { orgId: 'O1' });
  t('B disconnects for the company', d.ok === true && d.scope === 'company' && !store['qb/O1'], d);
  s = await call('qbStatus', 'tok-A', { orgId: 'O1' });
  t('A sees it disconnected too', s.connected === false && s.scope === 'company', s);
  x = await call('qbExportCosts', 'tok-A', { siteId: 'h1' });
  t('and nobody can send until it is connected again', x.ok === false && x.reason === 'not-connected', x);

  /* ===== 6. The finish asks again: a builder who loses Money before finishing saves nothing ===== */
  seed();
  c = await connect('tok-B', { orgId: 'O1' });
  store['orgs/O1'].moneyCo.uB = false;   /* the owner turned it off */
  f = await c.finish();
  t('B lost Money between Connect and finish: refused, nothing saved', f.ok === false && f.reason === 'no-money-access' && companyKeys().length === 0, f);
  store['orgs/O1'].moneyCo.uB = true;
  c = await connect('tok-B', { orgId: 'O1' });
  f = await c.finish();
  t('B connects: name from B house entry when the sign-in has none', f.ok === true && store['qb/O1'].connectedByUid === 'uB' && store['qb/O1'].connectedByName === 'Bea Lund', store['qb/O1']);
  t('A sees "connected by" B', (await call('qbStatus', 'tok-A', { orgId: 'O1' })).connectedByName === 'Bea Lund');

  /* ===== 7. Old per-login connections (from before MB9) ===== */
  /* the owner connected before MB9; the bookkeeper opens Settings: the owner's connection becomes the company's */
  seed(); store['qb/uA'] = LIVE();
  s = await call('qbStatus', 'tok-B', { orgId: 'O1' });
  t('legacy: the owner\'s old connection now serves B', s.connected === true && s.scope === 'company' && s.company === 'Raye Homes', s);
  t('legacy: it moved (not copied) to qb/O1, so one rotating token', store['qb/O1'] && store['qb/O1'].refreshToken === 'ref-old' && !store['qb/uA'], companyKeys());
  t('legacy: moved from the owner, no name stored (the app says Connected for your company)', store['qb/O1'].connectedByUid === 'uA' && store['qb/O1'].connectedByName === '' && s.connectedByName === '', store['qb/O1']);
  sentTo.length = 0; x = await call('qbExportCosts', 'tok-B', { siteId: 'h1' });
  t('legacy: B sends to the owner\'s QuickBooks company', x.ok === true && x.created === 1 && sentTo[0].realm === 'R-OLD', { x, sentTo });
  /* the caller's own old connection, sent from an export (no Settings visit first) */
  seed(); store['qb/uB'] = LIVE({ realmId: 'R-B' });
  sentTo.length = 0; x = await call('qbExportCosts', 'tok-B', { siteId: 'h1' });
  t('legacy: B\'s own old connection moves on the first send and is used', x.ok === true && sentTo[0].realm === 'R-B' && store['qb/O1'].connectedByUid === 'uB' && store['qb/O1'].connectedByName === 'Bea Lund' && !store['qb/uB'], { x, keys: companyKeys() });
  /* the company already has one: an old one is left alone, never put over it */
  seed(); store['qb/O1'] = LIVE({ realmId: 'R-CO', connectedByUid: 'uB', connectedByName: 'Bea Lund' }); store['qb/uA'] = LIVE({ realmId: 'R-A' });
  s = await call('qbStatus', 'tok-A', { orgId: 'O1' });
  t('legacy: a working company connection is never replaced by an old one', s.connected === true && store['qb/O1'].realmId === 'R-CO' && s.connectedByName === 'Bea Lund', store['qb/O1']);
  d = await call('qbDisconnect', 'tok-A', { orgId: 'O1' });
  t('legacy: disconnect for the company also clears that login\'s old one, so it cannot come back', d.ok === true && !store['qb/O1'] && !store['qb/uA'], companyKeys());
  t('legacy: and nothing moves back in after', (await call('qbStatus', 'tok-B', { orgId: 'O1' })).connected === false && companyKeys().length === 0, companyKeys());
  /* an ended old connection (no tokens) is not moved */
  seed(); store['qb/uA'] = { endedAt: 5, env: 'sandbox', company: 'Raye Homes' };
  s = await call('qbStatus', 'tok-B', { orgId: 'O1' });
  t('legacy: an ended old connection is not moved', s.connected === false && !store['qb/O1'] && store['qb/uA'], companyKeys());
  /* a connection from the other mode (production on a sandbox server) is not moved */
  seed(); store['qb/uA'] = LIVE({ env: 'production' });
  await call('qbStatus', 'tok-B', { orgId: 'O1' });
  t('legacy: an old connection from the other mode is not moved', !store['qb/O1'] && !!store['qb/uA'], companyKeys());
  /* a solo builder with no company record yet keeps the login's own connection, as before */
  seed(); store['sites/hs'] = { mode: 'live', members: { uS: 'builder' }, memberUids: ['uS'], meta: { org: 'org_new1', street: '4 Pine' } };
  store['sites/hs/costs/p1'] = COST('p1');
  c = await connect('tok-S', { orgId: 'org_new1' });
  f = await c.finish();
  t('no company record: connect saves the login\'s own qb/{uid}, as before', f.ok === true && f.scope === 'login' && store['qb/uS'] && !store['qb/org_new1'], companyKeys());
  s = await call('qbStatus', 'tok-S', { orgId: 'org_new1' });
  t('no company record: status reads it, scope login', s.connected === true && s.scope === 'login', s);
  sentTo.length = 0; x = await call('qbExportCosts', 'tok-S', { siteId: 'hs' });
  t('no company record: send uses it', x.ok === true && x.created === 1, x);
  /* the company record appears later (the app writes orgs/{id}): the solo builder's connection becomes the company's */
  store['orgs/org_new1'] = { id: 'org_new1', owner: 'uS', members: { uS: 'builder' } };
  s = await call('qbStatus', 'tok-S', { orgId: 'org_new1' });
  t('company record made later: the connection moves to it', s.connected === true && s.scope === 'company' && store['qb/org_new1'] && !store['qb/uS'] && store['qb/org_new1'].connectedByName === 'Sol Builder', companyKeys());
  /* a company record with no owner saved: nobody can have been given Money on it, so nobody uses its QuickBooks */
  seed(); delete store['orgs/O1'].owner; store['qb/O1'] = LIVE({ connectedByUid: 'uA', connectedByName: 'Alex Raye' });
  store['sites/h1'].meta.memberInfo.uC = { name: 'Cal Stone', rpRole: 'owner', gates: { moneyCo: true } }; sentTo.length = 0;
  for (const [who, tok] of [['the house maker (no entry)', 'tok-A'], ['a teammate with Money', 'tok-B'], ['a teammate the house calls owner', 'tok-C']]) {
    s = await call('qbStatus', tok, { orgId: 'O1' });
    t('company record without an owner: status is refused to ' + who, s.connected === false && s.refused === 'no-money-access' && !s.company, s);
    x = await call('qbExportCosts', tok, { siteId: 'h1' });
    t('company record without an owner: send is refused to ' + who, x.ok === false && x.reason === 'no-money-access' && sentTo.length === 0, x);
    d = await call('qbDisconnect', tok, { orgId: 'O1' });
    t('company record without an owner: disconnect is refused to ' + who, d.ok === false && d.reason === 'no-money-access' && !!store['qb/O1'], d);
  }
  store['orgs/O1'].owner = '';
  t('company record with an empty owner is refused the same way', (await call('qbStatus', 'tok-A', { orgId: 'O1' })).refused === 'no-money-access');

  /* ===== 8. Deleting an account ===== */
  const auth = () => ({ deleted: [], async deleteUser(u) { this.deleted.push(u); } });
  /* A (who connected) deletes their account while B and C stay: the company keeps QuickBooks; A's name comes off */
  seed(); store['qb/O1'] = LIVE({ connectedByUid: 'uA', connectedByName: 'Alex Raye' });
  let pv = await deleteAccount(db, auth(), null, 'uA', false, '', () => {});
  t('delete preview: a teammate leaving does not say QuickBooks goes', pv.ok && pv.preview.qb === false, pv.preview);
  await deleteAccount(db, auth(), null, 'uA', true, '', () => {});
  t('delete: the company keeps its working connection', store['qb/O1'] && store['qb/O1'].refreshToken === 'ref-old', store['qb/O1']);
  t('delete: the leaver\'s name and uid come off it', !('connectedByUid' in store['qb/O1']) && !('connectedByName' in store['qb/O1']), store['qb/O1']);
  await deleteAccount(db, auth(), null, 'uC', true, '', () => {});
  t('delete: what the company record said about their Money goes too', !('uC' in store['orgs/O1'].moneyCo) && store['orgs/O1'].moneyCo.uB === true, store['orgs/O1']);
  t('delete: they leave the company record', !('uA' in store['orgs/O1'].members) && store['orgs/O1'].members.uB === 'builder', store['orgs/O1']);
  s = await call('qbStatus', 'tok-B', { orgId: 'O1' });
  t('delete: B still sees it connected, with no name (the app says Connected for your company)', s.connected === true && s.connectedByName === '', s);
  /* someone in another company deleting their account never touches O1 */
  await deleteAccount(db, auth(), null, 'uD', true, '', () => {});
  t('delete: another company\'s builder never touches O1', store['qb/O1'] && store['qb/O1'].refreshToken === 'ref-old');
  /* the last builder of a company deletes their account: the connection goes with them */
  seed(); store['orgs/O3'] = { id: 'O3', owner: 'uE', members: { uE: 'builder' } }; store['qb/O3'] = LIVE({ connectedByUid: 'uE', connectedByName: 'Eve' });
  pv = await deleteAccount(db, auth(), null, 'uE', false, '', () => {});
  t('delete preview: the last builder is told QuickBooks goes', pv.preview.qb === true, pv.preview);
  await deleteAccount(db, auth(), null, 'uE', true, '', () => {});
  t('delete: the last builder\'s company connection is removed', !store['qb/O3'], companyKeys());
  /* their own old per-login connection still goes, as before */
  seed(); store['qb/uB'] = LIVE();
  await deleteAccount(db, auth(), null, 'uB', true, '', () => {});
  t('delete: an old per-login connection still goes', !store['qb/uB']);

  /* ===== 9. small pieces ===== */
  t('a name is never an email', qbCompany.cleanName('alex@raye.test') === '' && qbCompany.cleanName('  Alex   Raye ') === 'Alex Raye');

  if (fails.length) { console.error('qbCompany: ' + fails.length + ' FAILED\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('qbCompany: all ' + pass + ' checks passed (MB9 one QuickBooks connection per company, Money only, old connections moved once)');
})().catch((e) => { console.error(e); process.exit(1); });
