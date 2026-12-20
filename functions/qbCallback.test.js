'use strict';
/* night 3: the QuickBooks callback (exports.qbCallback, a public browser GET from Intuit).
   Dec 6, 2026, 4:37 PM ET: a bot (user agent "Mozilla/5.0 (compatible)") opened the bare callback URL three times
   with no query string. Each answer was 400 "missing params" AND an ERROR "plumb function error" line, so the
   ERROR-log alert emailed Peter about requests nobody can fix.
   Rule this file holds:
   - A request the caller got wrong (no or broken params, Intuit "cancel", an unknown, used or expired sign-in
     link, a wrong method) answers 4xx with the plain "QuickBooks did not connect / try again from SitePlumb" page, writes one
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
  /* one real builder sign-in for the #265 round trip; every other token is refused */
  auth: () => ({ verifyIdToken: async (tok) => { if (tok === 'good-builder-token') return { uid: 'u-roundtrip' }; if (tok === 'builder-token') return { uid: 'u-builder' }; throw new Error('bad token'); } }),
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
const exchanged = []; // the form fields of each token exchange, for the #265 round trip
global.fetch = async (url, opts) => {
  const u = String(url);
  if (/oauth2|tokens\/bearer/.test(u)) {
    if (opts && opts.body) exchanged.push(Object.fromEntries(new URLSearchParams(String(opts.body))));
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
/* F8 (12/19): a good callback saves nothing. It answers 303 to SitePlumb with a one-time finish key after #, and the app
   in that browser finishes with its own sign-in through qbFinish (functions/qbFinish.test.js holds the attack cases). */
const finishKeyOf = (o) => { const m = /#qbfinish=([0-9a-f]{40})$/.exec(String(o.headers.Location || o.headers.location || '')); return m ? m[1] : null; };
const finishAs = (tok, key) => hit(http.qbFinish, { method: 'POST', body: { data: { key } }, headers: { authorization: 'Bearer ' + tok, origin: 'https://siteplumb.com', 'content-type': 'application/json' } });
const resultOf = (o) => { try { return JSON.parse(o.body).result || null; } catch (e) { return null; } };

(async () => {
  const cb = http.qbCallback;
  t('index.js exports qbCallback as an HTTP function', typeof cb === 'function');

  /* 1. expected bad callbacks: 4xx, the friendly page, one WARNING line, no ERROR line, no request value echoed */
  const used = freshState();
  const okFirst = await hit(cb, { query: { code: 'c-1', state: used, realmId: '9130' } });
  t('a good callback hands off to SitePlumb with a finish key (setup for the reused-link case)', okFirst.status === 303 && !!finishKeyOf(okFirst), show(okFirst));
  const okFirstFin = await finishAs('builder-token', finishKeyOf(okFirst));
  t('the builder who tapped Connect finishes it (setup)', (resultOf(okFirstFin) || {}).ok === true, show(okFirstFin));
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
    t(name + ': plain page says QuickBooks did not connect and try again from SitePlumb', /QuickBooks did not connect/.test(o.body) && /try again from SitePlumb/.test(o.body), o.body.slice(0, 200));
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
  t('the bad callbacks parked no finish key', Object.keys(store).filter((k) => /^qbStates\/[0-9a-f]{64}$/.test(k)).length === 0, Object.keys(store).join(','));

  /* 2. a real failure still alerts: 500 + one ERROR "plumb function error" line, and no internal detail on the page */
  /* F8: the Intuit trade moved to qbFinish, so its failure case is in functions/qbFinish.test.js */
  const REAL = [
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
    t(name + ': plain page, no internal error text', /QuickBooks did not connect/.test(o.body) && /try again from SitePlumb/.test(o.body) && !/ACCESS-SECRET-BODY|UNAVAILABLE|token exchange/.test(o.body), o.body.slice(0, 200));
  }

  /* 3. the happy path is quiet and complete */
  delete store['qb/u-builder'];
  const s = freshState();
  const ok = await hit(cb, { query: { code: 'c-ok', state: s, realmId: '9130' } });
  t('good callback: 303 to SitePlumb with a finish key after #', ok.status === 303 && /^https:\/\/siteplumb\.com\/app\/#qbfinish=[0-9a-f]{40}$/.test(String(ok.headers.Location || '')), show(ok));
  t('good callback: saves nothing by itself (F8)', store['qb/u-builder'] === undefined);
  const okFin = await finishAs('builder-token', finishKeyOf(ok));
  t('good callback, then the same builder finishes: connected', (resultOf(okFin) || {}).ok === true && (resultOf(okFin) || {}).company === 'Tan Homes', show(okFin));
  t('good callback: tokens stored for the builder', store['qb/u-builder'] && store['qb/u-builder'].refreshToken === 'ref-test' && store['qb/u-builder'].realmId === '9130' && store['qb/u-builder'].company === 'Tan Homes');
  t('good callback: the sign-in link is used up', store['qbStates/' + s] === undefined);
  t('good callback: no ERROR line', errorLines(ok).length === 0, show(ok));

  /* 3b. #265 (12/17, after 2.599.0 put Connect in Settings for paying builders): the whole real round trip, end to end.
     Sections 1 to 3 plant a state by hand. This one starts where a builder starts: the app POSTs {data:{}} to qbConnect
     with the builder's sign-in (fnCall in app/plumb.html), opens the Intuit URL it gets back, and Intuit then sends the
     browser to the redirect_uri as a GET with ?code=...&state=...&realmId=... (Intuit's OAuth 2.0 redirect shape).
     The callback must take exactly what qbConnect handed Intuit and connect: a 200 page, never a 400. It also locks that
     the token exchange sends Intuit the same redirect_uri the sign-in used, because Intuit refuses a mismatch. */
  delete store['qb/u-builder'];
  const conn = await hit(http.qbConnect, { method: 'POST', body: { data: {} }, headers: { authorization: 'Bearer good-builder-token', origin: 'https://siteplumb.com', 'content-type': 'application/json' } });
  let authUrl = null;
  try { authUrl = new URL(JSON.parse(conn.body).result.url); } catch (e) { authUrl = null; } // checked just below
  t('round trip: qbConnect answers 200 with the Intuit sign-in URL', conn.status === 200 && authUrl && authUrl.host === 'appcenter.intuit.com', show(conn));
  if (authUrl) {
    const sp = authUrl.searchParams;
    t('round trip: the sign-in URL carries the client, scope, response_type, state and redirect_uri Intuit needs',
      sp.get('client_id') === 'test-client' && sp.get('scope') === 'com.intuit.quickbooks.accounting' && sp.get('response_type') === 'code' &&
      /^[0-9a-f]{40}$/.test(sp.get('state') || '') && /\/qbCallback$/.test(sp.get('redirect_uri') || ''), authUrl.search);
    /* Intuit's redirect, built as a real URL and parsed the way Cloud Functions (Express) fills req.query. The code and
       realmId are shaped like Intuit's: a long AB11 code with dots and dashes, and a 19-digit sandbox company id. */
    const back = new URL(sp.get('redirect_uri'));
    back.searchParams.set('code', 'AB11734567890aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789.-_x');
    back.searchParams.set('state', sp.get('state'));
    back.searchParams.set('realmId', '9341453172381234567');
    const query = Object.fromEntries(back.searchParams);
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    exchanged.length = 0;
    const rt = await hit(cb, { method: 'GET', query, headers: { 'user-agent': ua, referer: 'https://appcenter.intuit.com/' } });
    t('round trip: Intuit\'s redirect GET hands off to SitePlumb (303 with a finish key, not 400)', rt.status === 303 && !!finishKeyOf(rt), show(rt));
    const rtFin = await finishAs('good-builder-token', finishKeyOf(rt));
    t('round trip: the app finishes with the same sign-in and is connected', (resultOf(rtFin) || {}).ok === true, show(rtFin));
    t('round trip: no ERROR or WARNING line on a real connect', rt.lines.concat(rtFin.lines).every((l) => !['ERROR', 'WARNING'].includes(severityOf(l))) && errorLines(rt).length === 0, show(rt));
    t('round trip: the builder who tapped Connect is the one connected', store['qb/u-roundtrip'] && store['qb/u-roundtrip'].realmId === '9341453172381234567' && store['qb/u-roundtrip'].env === 'sandbox');
    t('round trip: the token exchange sends Intuit the same redirect_uri and the code it gave',
      exchanged.length === 1 && exchanged[0].redirect_uri === sp.get('redirect_uri') && exchanged[0].code === query.code && exchanged[0].grant_type === 'authorization_code', JSON.stringify(exchanged));
    /* the connected page names the product the builder bought: SitePlumb, never the old name Plumb */
    t('round trip: the hand-off page says SitePlumb, not the old name Plumb', /SitePlumb/.test(rt.body) && !/(?<!Site)Plumb/.test(rt.body), rt.body.slice(0, 400));
    /* the same link opened twice (a reload, or a mail app prefetch) is the friendly used-link page, not an error */
    const again = await hit(cb, { method: 'GET', query, headers: { 'user-agent': ua } });
    t('round trip: opening the same link again is a 4xx used-link page with no ERROR line', again.status === 400 && /already used/.test(again.body) && errorLines(again).length === 0, show(again));
  }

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
