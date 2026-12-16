'use strict';
/* night 3: the QuickBooks callback (exports.qbCallback, a public browser GET from Intuit).
   Dec 6, 2026, 4:37 PM ET: a bot (user agent "Mozilla/5.0 (compatible)") opened the bare callback URL three times
   with no query string. Each answer was 400 "missing params" AND an ERROR "plumb function error" line, so the
   ERROR-log alert emailed Peter about requests nobody can fix.
   Rule this file holds:
   - A request the caller got wrong (no or broken params, Intuit "cancel", an unknown, used or expired sign-in
     link, a wrong method) answers 4xx with the plain "Connection failed / try again from SitePlumb" page, writes one
     WARNING line, and never writes an ERROR line.
   - A real failure (Firestore, the Intuit token exchange) answers 500 and writes the ERROR line the alert reads.
   - Every HTTP function in index.js, hit with junk and no sign-in, never writes an ERROR line on a 4xx answer.
   It loads the real functions/index.js with firebase-functions and firebase-admin stubbed: no network, no
   emulator, no installed packages. */
const assert = require('assert');
const Module = require('module');
const path = require('path');

/* ---------- a Firestore-shaped fake that throws like the real one on a bad document id ---------- */
const store = {};
const dbFaults = { get: false, set: false, del: false };
function badId(id) { return !id || id.includes('/') || id === '.' || id === '..' || /^__.*__$/.test(id) || Buffer.byteLength(id) > 1500; }
const db = {
  collection: (c) => ({
    doc: (id) => {
      if (badId(String(id))) throw new Error('Value for argument "documentPath" is not a valid resource path.');
      const p = c + '/' + id;
      return {
        get: async () => { if (dbFaults.get) throw new Error('14 UNAVAILABLE: firestore down'); return { exists: store[p] !== undefined, data: () => store[p] && JSON.parse(JSON.stringify(store[p])) }; },
        set: async (v) => { if (dbFaults.set) throw new Error('14 UNAVAILABLE: firestore down'); store[p] = v; },
        delete: async () => { if (dbFaults.del) throw new Error('14 UNAVAILABLE: firestore down'); delete store[p]; },
      };
    },
    where: () => ({ get: async () => ({ empty: true, docs: [], forEach() {} }), limit: () => ({ get: async () => ({ empty: true, docs: [], forEach() {} }) }) }),
  }),
};

/* ---------- load index.js with the Firebase packages stubbed ---------- */
const http = {};
const admin = {
  initializeApp() {},
  firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => 'ts', increment: (n) => n, delete: () => 'del', arrayUnion: (...a) => a } }),
  auth: () => ({ verifyIdToken: async () => { throw new Error('bad token'); } }),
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
  if (req.startsWith('firebase-admin/')) return { FieldValue: admin.firestore.FieldValue, Timestamp: {} };
  if (req.startsWith('firebase-functions')) return fnStub;
  return realLoad.call(this, req, ...rest);
};
['QB_ENV', 'QB_API_BASE', 'QB_REDIRECT_URI', 'INTUIT_PROD_CLIENT_ID', 'INTUIT_PROD_CLIENT_SECRET', 'STRIPE_WEBHOOK_SECRET'].forEach((k) => { delete process.env[k]; });
process.env.INTUIT_CLIENT_ID = 'test-client';
process.env.INTUIT_CLIENT_SECRET = 'test-not-a-secret';
const idx = require(path.join(__dirname, 'index.js'));
Module._load = realLoad;
Object.keys(idx).forEach((k) => { if (idx[k] && idx[k].__http) http[k] = idx[k]; });

/* ---------- a fake Intuit (token exchange + company name) ---------- */
let intuit = 'ok';
global.fetch = async (url) => {
  const u = String(url);
  if (/oauth2|tokens\/bearer/.test(u)) {
    if (intuit === 'down') return { ok: false, status: 503, text: async () => 'intuit is down <b>ACCESS-SECRET-BODY</b>', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ access_token: 'acc-test', refresh_token: 'ref-test', expires_in: 3600 }), text: async () => '' };
  }
  if (/companyinfo/.test(u)) return { ok: true, status: 200, json: async () => ({ CompanyInfo: { CompanyName: 'Tan Homes' } }), text: async () => '' };
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

/* ---------- one request: status, page, and every log line it wrote ---------- */
async function hit(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  const out = { status: 200, headers: {}, body: '', lines: [] };
  const res = {
    status(c) { out.status = c; return res; },
    set(k, v) { if (typeof k === 'object') Object.assign(out.headers, k); else out.headers[String(k).toLowerCase()] = v; return res; },
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; return res; },
    send(b) { out.body = String(b === undefined ? '' : b); return res; },
    json(o) { out.body = JSON.stringify(o); return res; },
    end(b) { out.body = String(b === undefined ? '' : b); return res; },
  };
  const req = { method, query, headers, body: body === undefined ? {} : body, rawBody: Buffer.from(''), get: (h) => headers[String(h).toLowerCase()], ip: '0.0.0.0' };
  const keep = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const grab = (sev) => (...a) => out.lines.push({ stream: sev, text: a.map(String).join(' ') });
  console.log = grab('log'); console.info = grab('info'); console.warn = grab('warn'); console.error = grab('error');
  try { await handler(req, res); } catch (e) { out.threw = e; } finally { Object.assign(console, keep); }
  return out;
}
/* Cloud Run reads severity from a JSON line; a plain line on stderr counts as ERROR. */
function parseOrNull(text) {
  try { return JSON.parse(text); } catch (e) { return null; } // unparsed: severityOf falls back to the stream
}
function severityOf(l) {
  const j = /^\{.*\}$/s.test(l.text.trim()) ? parseOrNull(l.text) : null;
  if (j && j.severity) return String(j.severity).toUpperCase();
  return l.stream === 'error' ? 'ERROR' : 'DEFAULT';
}
const errorLines = (o) => o.lines.filter((l) => ['ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'].includes(severityOf(l)) || /plumb function error/.test(l.text));

const fails = []; let pass = 0;
const t = (name, ok, detail) => { if (ok) pass++; else fails.push(name + (detail ? ' :: ' + detail : '')); };
const freshState = (ageMs) => { const s = require('crypto').randomBytes(20).toString('hex'); store['qbStates/' + s] = { uid: 'u-builder', ts: Date.now() - (ageMs || 0) }; return s; };
const show = (o) => o.status + ' ' + JSON.stringify(o.lines.map((l) => l.text)).slice(0, 300);

(async () => {
  const cb = http.qbCallback;
  t('index.js exports qbCallback as an HTTP function', typeof cb === 'function');

  /* 1. expected bad callbacks: 4xx, the friendly page, one WARNING line, no ERROR line, no request value echoed */
  const used = freshState();
  const okFirst = await hit(cb, { query: { code: 'c-1', state: used, realmId: '9130' } });
  t('a good callback connects (setup for the reused-link case)', okFirst.status === 200 && /QuickBooks connected/.test(okFirst.body), show(okFirst));
  const cancelState = freshState();
  const BAD = [
    ['the Dec 6 shape: bare GET, no query string', { query: {} }],
    ['missing realmId', { query: { code: 'c-2', state: freshState() } }],
    ['missing code', { query: { state: freshState(), realmId: '9130' } }],
    ['Intuit cancel redirect (?error=access_denied)', { query: { error: 'access_denied', state: cancelState } }],
    ['Intuit error with a strange code', { query: { error: '<script>x</script>', error_description: 'nope' } }],
    ['unknown state', { query: { code: 'c-3', state: 'a'.repeat(40), realmId: '9130' } }],
    ['expired state (11 minutes old)', { query: { code: 'c-4', state: freshState(11 * 60 * 1000), realmId: '9130' } }],
    ['reused state (a reload or a link prefetch)', { query: { code: 'c-1', state: used, realmId: '9130' } }],
    ['state that is not a document id (a/b)', { query: { code: 'c-5', state: 'a/b', realmId: '9130' } }],
    ['state that is too long', { query: { code: 'c-6', state: 'f'.repeat(3000), realmId: '9130' } }],
    ['repeated params (arrays)', { query: { code: ['x', 'y'], state: [freshState(), 'z'], realmId: '9130' } }],
    ['a POST from a scanner', { method: 'POST', query: {} }],
  ];
  for (const [name, r] of BAD) {
    const o = await hit(cb, r);
    t(name + ': answers 4xx', o.status >= 400 && o.status < 500, show(o));
    t(name + ': no ERROR line', errorLines(o).length === 0, show(o));
    t(name + ': writes one WARNING line for qbCallback', o.lines.length === 1 && severityOf(o.lines[0]) === 'WARNING' && /"fn":"qbCallback"/.test(o.lines[0].text), show(o));
    t(name + ': plain page says Connection failed and try again from SitePlumb', /Connection failed/.test(o.body) && /try again from SitePlumb/.test(o.body), o.body.slice(0, 200));
    /* MB1 (launch audit 12/16): a paying builder has no Workbench. The steps send them to Settings, then QuickBooks, and the page says SitePlumb, never the old name Plumb or Workbench. New words are placeholders for Agency. */
    t(name + ': the try-again steps say Settings, then QuickBooks, and never Workbench', /open Settings, then QuickBooks/.test(o.body) && !/Workbench/.test(o.body), o.body.slice(0, 300));
    t(name + ': the page says SitePlumb, not the old name Plumb', !/(?<!Site)Plumb/.test(o.body), o.body.slice(0, 300));
    t(name + ': does not throw', !o.threw, o.threw && o.threw.message);
    /* code, state and realmId are the sign-in secrets; Intuit's own error word (access_denied) may be logged */
    const q = r.query || {};
    const vals = [].concat(q.code || [], q.state || [], q.realmId || [], q.error_description || []).map(String).filter((v) => v.length >= 4);
    t(name + ': no request value in the page or the log', !vals.some((v) => o.body.includes(v) || o.lines.some((l) => l.text.includes(v))), show(o));
  }
  t('the bad callbacks changed nothing: the earlier connection is untouched', store['qb/u-builder'] && store['qb/u-builder'].accessToken === 'acc-test');

  /* 2. a real failure still alerts: 500 + one ERROR "plumb function error" line, and no internal detail on the page */
  const REAL = [
    ['Intuit token exchange fails', () => { intuit = 'down'; }],
    ['Firestore read fails', () => { dbFaults.get = true; }],
    ['Firestore write fails', () => { dbFaults.set = true; }],
  ];
  for (const [name, arm] of REAL) {
    const s = freshState(); arm();
    const o = await hit(cb, { query: { code: 'c-real', state: s, realmId: '9130' } });
    intuit = 'ok'; dbFaults.get = dbFaults.set = dbFaults.del = false;
    const errs = errorLines(o);
    t(name + ': answers 500 (so the 5xx alert counts it)', o.status === 500, show(o));
    t(name + ': writes the ERROR "plumb function error" line for qbCallback', errs.length === 1 && /plumb function error/.test(errs[0].text) && /"fn":"qbCallback"/.test(errs[0].text) && severityOf(errs[0]) === 'ERROR', show(o));
    t(name + ': plain page, no internal error text', /Connection failed/.test(o.body) && /try again from SitePlumb/.test(o.body) && !/ACCESS-SECRET-BODY|UNAVAILABLE|token exchange/.test(o.body), o.body.slice(0, 200));
  }

  /* 3. the happy path is quiet and complete */
  delete store['qb/u-builder'];
  const s = freshState();
  const ok = await hit(cb, { query: { code: 'c-ok', state: s, realmId: '9130' } });
  t('good callback: 200 and the connected page', ok.status === 200 && /QuickBooks connected/.test(ok.body), show(ok));
  t('good callback: tokens stored for the builder', store['qb/u-builder'] && store['qb/u-builder'].refreshToken === 'ref-test' && store['qb/u-builder'].realmId === '9130' && store['qb/u-builder'].company === 'Tan Homes');
  t('good callback: the sign-in link is used up', store['qbStates/' + s] === undefined);
  t('good callback: no ERROR line', errorLines(ok).length === 0, show(ok));

  /* 4. the lever: every HTTP function, hit with junk and no sign-in, writes no ERROR line on a 4xx answer */
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_not_real';
  const JUNK = [{ method: 'GET', query: {} }, { method: 'POST', body: {} }, { method: 'POST', body: { data: { siteId: 'x' } }, headers: { authorization: 'Bearer junk' } }, { method: 'GET', query: { error: 'x', state: '..' } }, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }];
  const names = Object.keys(http);
  t('the sweep finds the HTTP functions', names.length >= 15, names.join(','));
  for (const n of names) {
    for (const r of JUNK) {
      const o = await hit(http[n], r);
      if (o.status >= 400 && o.status < 500) t(n + ' ' + r.method + ' junk: a 4xx answer writes no ERROR line', errorLines(o).length === 0, show(o));
      t(n + ' ' + r.method + ' junk: does not throw', !o.threw, o.threw && o.threw.message);
    }
  }
  delete process.env.STRIPE_WEBHOOK_SECRET;

  if (fails.length) { console.error('qbCallback: ' + fails.length + ' FAILED\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('qbCallback: all ' + pass + ' checks passed (bad callbacks answer 4xx with a WARNING line, real failures answer 500 with the ERROR line, ' + names.length + ' HTTP functions swept)');
})().catch((e) => { console.error(e); process.exit(1); });
