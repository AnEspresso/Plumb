'use strict';
/* F8 / L5 (launch audit 2026-12-16, security F8; RESULTS-BREAKIT-RUN3 L5): a QuickBooks connect link started by one
   SitePlumb login could be finished in another person's browser, and that person's QuickBooks company was saved to the
   first login. The attack: a builder taps Connect QuickBooks, copies the Intuit sign-in link instead of opening it, and
   texts it to another builder ("can you reconnect QuickBooks for the job?"). The second builder signs in to Intuit and
   taps Connect. qbCallback trusted the state document alone, so the tokens went to the sender.
   Rule this file holds:
   - qbCallback never saves tokens and never trades the code with Intuit. It answers a redirect to SitePlumb carrying a
     fresh one-time finish key in the part of the address after # (never sent to any server or in a Referer).
   - qbFinish (signed in) trades the code only when the SitePlumb login that finishes is the login that tapped Connect.
     Any other login, no key, a wrong key, a used key or a key older than 5 minutes saves nothing and trades nothing.
   - The finish key is stored only as its SHA-256, is used once even when two finishes race, and never appears in a log.
   It loads the real functions/index.js with firebase-functions and firebase-admin stubbed: no network, no emulator. */
const Module = require('module');
const path = require('path');
const crypto = require('crypto');

/* ---------- a Firestore-shaped fake; delete({exists:true}) fails like the real one when the doc is gone ---------- */
const store = {};
const dbFaults = { set: false };
const db = {
  collection: (c) => ({
    doc: (id) => {
      const p = c + '/' + id;
      return {
        id,
        get: async () => ({ exists: store[p] !== undefined, data: () => store[p] && JSON.parse(JSON.stringify(store[p])) }),
        set: async (v) => { if (dbFaults.set) throw new Error('14 UNAVAILABLE: firestore down'); store[p] = v; },
        delete: async (pre) => {
          if (pre && pre.exists && store[p] === undefined) throw Object.assign(new Error('5 NOT_FOUND: no entity to delete'), { code: 5 });
          delete store[p];
        },
      };
    },
    where: () => ({ get: async () => ({ empty: true, docs: [], forEach() {} }), limit: () => ({ get: async () => ({ empty: true, docs: [], forEach() {} }) }) }),
  }),
};

const http = {};
const TOKENS = { 'tok-starter': 'u-starter', 'tok-other': 'u-other' };
const admin = {
  initializeApp() {},
  firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => 'ts', increment: (n) => n, delete: () => 'del', arrayUnion: (...a) => a } }),
  auth: () => ({ verifyIdToken: async (tok) => { if (TOKENS[tok]) return { uid: TOKENS[tok] }; throw new Error('bad token'); } }),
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
['QB_ENV', 'QB_API_BASE', 'QB_REDIRECT_URI', 'QB_APP_URL', 'INTUIT_PROD_CLIENT_ID', 'INTUIT_PROD_CLIENT_SECRET'].forEach((k) => { delete process.env[k]; });
process.env.INTUIT_CLIENT_ID = 'test-client';
process.env.INTUIT_CLIENT_SECRET = 'test-not-a-secret';
const idx = require(path.join(__dirname, 'index.js'));
Module._load = realLoad;
Object.keys(idx).forEach((k) => { if (idx[k] && idx[k].__http) http[k] = idx[k]; });

/* ---------- a fake Intuit ---------- */
let intuit = 'ok';
const exchanged = [];
global.fetch = async (url, opts) => {
  const u = String(url);
  if (/oauth2|tokens\/bearer/.test(u)) {
    if (opts && opts.body) exchanged.push(Object.fromEntries(new URLSearchParams(String(opts.body))));
    if (intuit === 'down') return { ok: false, status: 400, text: async () => '{"error":"invalid_grant"}', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ access_token: 'acc-test', refresh_token: 'ref-test', expires_in: 3600 }), text: async () => '' };
  }
  if (/companyinfo/.test(u)) return { ok: true, status: 200, json: async () => ({ CompanyInfo: { CompanyName: 'Raye Homes' } }), text: async () => '' };
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

const REAL_CONSOLE = { log: console.log, warn: console.warn, error: console.error, info: console.info };
let inFlight = 0; // two hits at once (the race case) must not restore each other's grabbed console
async function hit(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  const out = { status: 200, headers: {}, body: '', lines: [] };
  const res = {
    status(c) { out.status = c; return res; },
    set(k, v) { if (typeof k === 'object') Object.keys(k).forEach((h) => { out.headers[h.toLowerCase()] = k[h]; }); else out.headers[String(k).toLowerCase()] = v; return res; },
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; return res; },
    redirect(a, b) { if (typeof a === 'number') { out.status = a; out.headers.location = b; } else { out.status = 302; out.headers.location = a; } return res; },
    send(b) { out.body = String(b === undefined ? '' : b); return res; },
    json(o) { out.body = JSON.stringify(o); return res; },
    end(b) { out.body = String(b === undefined ? '' : b); return res; },
  };
  const req = { method, query, headers, body: body === undefined ? {} : body, rawBody: Buffer.from(''), get: (h) => headers[String(h).toLowerCase()], ip: '0.0.0.0' };
  /* a line is filed to whichever hit is running; in the race case both hits share the lines, which is fine for counts of 1 trade */
  const grab = (sev) => (...a) => { const l = { stream: sev, text: a.map(String).join(' ') }; out.lines.push(l); };
  inFlight++;
  console.log = grab('log'); console.info = grab('info'); console.warn = grab('warn'); console.error = grab('error');
  try { await handler(req, res); } catch (e) { out.threw = e; } finally { if (--inFlight === 0) Object.assign(console, REAL_CONSOLE); }
  return out;
}
function parseOrNull(text) { try { return JSON.parse(text); } catch (e) { return null; } } // unparsed: severityOf falls back to the stream
function severityOf(l) {
  const j = /^\{.*\}$/s.test(l.text.trim()) ? parseOrNull(l.text) : null;
  if (j && j.severity) return String(j.severity).toUpperCase();
  return l.stream === 'error' ? 'ERROR' : 'DEFAULT';
}
const errorLines = (o) => o.lines.filter((l) => ['ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'].includes(severityOf(l)) || /plumb function error/.test(l.text));
const resultOf = (o) => { try { return JSON.parse(o.body).result || null; } catch (e) { return null; } };
const fails = []; let pass = 0;
const t = (name, ok, detail) => { if (ok) pass++; else fails.push(name + (detail ? ' :: ' + detail : '')); };
const show = (o) => o.status + ' ' + JSON.stringify(o.headers.location || '') + ' ' + o.body.slice(0, 160) + ' ' + JSON.stringify(o.lines.map((l) => l.text)).slice(0, 200);
const signedIn = (tok) => ({ authorization: 'Bearer ' + tok, origin: 'https://siteplumb.com', 'content-type': 'application/json' });

/* a builder taps Connect QuickBooks: the real qbConnect, the real Intuit URL, and Intuit's redirect back */
async function startConnect(tok) {
  const conn = await hit(http.qbConnect, { method: 'POST', body: { data: {} }, headers: signedIn(tok) });
  const sp = new URL(JSON.parse(conn.body).result.url).searchParams;
  return { state: sp.get('state'), redirect: sp.get('redirect_uri') };
}
const intuitBack = (state, code) => ({ method: 'GET', query: { code: code || 'AB11-code-' + crypto.randomBytes(6).toString('hex'), state, realmId: '9341453172381234567' }, headers: { 'user-agent': 'Mozilla/5.0 (iPhone)', referer: 'https://appcenter.intuit.com/' } });
const finishKeyOf = (o) => { const m = /#qbfinish=([0-9a-f]{40})$/.exec(String(o.headers.location || '')); return m ? m[1] : null; };
const qbDocs = () => Object.keys(store).filter((k) => k.startsWith('qb/'));
const finish = (tok, key) => hit(http.qbFinish || (async (q, r) => r.status(404).json({ error: 'no qbFinish' })), { method: 'POST', body: { data: { key } }, headers: signedIn(tok) });

(async () => {
  t('index.js exports qbFinish as an HTTP function', typeof http.qbFinish === 'function', Object.keys(http).join(','));

  /* 1. THE ATTACK (F8 step by step). The starter copies the Intuit link; another builder opens it and taps Connect. */
  exchanged.length = 0;
  const a = await startConnect('tok-starter');
  const back = await hit(http.qbCallback, intuitBack(a.state));
  t('attack: the callback saves no QuickBooks connection for anyone', qbDocs().length === 0, qbDocs().join(','));
  t('attack: the callback does not trade the code with Intuit', exchanged.length === 0, JSON.stringify(exchanged));
  t('attack: the callback sends the browser to SitePlumb with a finish key after #', back.status === 303 && /^https:\/\/siteplumb\.com\/app\/#qbfinish=[0-9a-f]{40}$/.test(String(back.headers.location || '')), show(back));
  t('attack: the callback answer is not cached and sends no Referer', /no-store/.test(back.headers['cache-control'] || '') && back.headers['referrer-policy'] === 'no-referrer', JSON.stringify(back.headers));
  t('attack: the callback writes no ERROR line', errorLines(back).length === 0, show(back));
  const key = finishKeyOf(back);
  t('attack: the sign-in link (state) is used up', store['qbStates/' + a.state] === undefined);
  t('attack: the finish key is stored only as its SHA-256, never as itself', !!key && Object.keys(store).every((k) => !k.includes(key) && !JSON.stringify(store[k]).includes(key))
    && store['qbStates/' + crypto.createHash('sha256').update(String(key)).digest('hex')] !== undefined, Object.keys(store).join(','));
  /* the other builder's browser is signed in to SitePlumb as the other builder, so the app finishes as them */
  const other = await finish('tok-other', key);
  const ro = resultOf(other);
  t('attack: another login finishing is refused with reason other-login', other.status === 200 && ro && ro.ok === false && ro.reason === 'other-login', show(other));
  t('attack: still no QuickBooks connection saved for anyone, and no code traded', qbDocs().length === 0 && exchanged.length === 0, qbDocs().join(',') + ' ' + exchanged.length);
  t('attack: the refusal writes one WARNING line and no ERROR line', errorLines(other).length === 0 && other.lines.some((l) => severityOf(l) === 'WARNING' && /other-login/.test(l.text)), show(other));
  t('attack: the refused finish key is used up', (resultOf(await finish('tok-starter', key)) || {}).reason === 'unknown');
  t('attack: and the starter cannot finish it afterward either', qbDocs().length === 0 && exchanged.length === 0);

  /* 2. The starter cannot finish someone else's Intuit sign-in without the key that only went to that browser */
  const a2 = await startConnect('tok-starter');
  await hit(http.qbCallback, intuitBack(a2.state));
  for (const [name, k] of [['no key', undefined], ['the state as the key', a2.state], ['a made-up key', 'f'.repeat(40)], ['a key that is not 40 hex', '../qb/u-other'], ['an array', ['x']]]) {
    const o = await finish('tok-starter', k);
    const r = resultOf(o);
    t('starter with ' + name + ': refused, nothing saved, nothing traded', o.status === 200 && r && r.ok === false && qbDocs().length === 0 && exchanged.length === 0, show(o));
    t('starter with ' + name + ': no ERROR line', errorLines(o).length === 0, show(o));
  }

  /* 3. The honest path: the builder who tapped Connect finishes in their own SitePlumb */
  const h = await startConnect('tok-starter');
  const codeH = 'AB11-honest-code-xyz';
  const hb = await hit(http.qbCallback, intuitBack(h.state, codeH));
  const hk = finishKeyOf(hb);
  const fin = await finish('tok-starter', hk);
  const rf = resultOf(fin);
  t('honest: the same login finishes and is connected', fin.status === 200 && rf && rf.ok === true && rf.company === 'Raye Homes', show(fin));
  t('honest: the connection is saved for the builder who tapped Connect', store['qb/u-starter'] && store['qb/u-starter'].refreshToken === 'ref-test' && store['qb/u-starter'].realmId === '9341453172381234567' && store['qb/u-starter'].company === 'Raye Homes' && store['qb/u-starter'].env === 'sandbox');
  t('honest: exactly one trade, with the code Intuit gave and the same redirect_uri the sign-in used', exchanged.length === 1 && exchanged[0].code === codeH && exchanged[0].redirect_uri === h.redirect && exchanged[0].grant_type === 'authorization_code', JSON.stringify(exchanged));
  t('honest: no ERROR or WARNING line', fin.lines.every((l) => !['ERROR', 'WARNING'].includes(severityOf(l))), show(fin));
  t('honest: the finish key is used up', (resultOf(await finish('tok-starter', hk)) || {}).reason === 'unknown' && exchanged.length === 1);
  const logged = [back, other, hb, fin].some((o) => o.lines.some((l) => [key, hk, codeH].some((s) => s && l.text.includes(s))));
  t('no finish key or Intuit code ever appears in a log line', !logged);

  /* 4. Two finishes at once (a double tap, two tabs): one trade only */
  delete store['qb/u-starter']; exchanged.length = 0;
  const d = await startConnect('tok-starter');
  const dk = finishKeyOf(await hit(http.qbCallback, intuitBack(d.state)));
  const both = await Promise.all([finish('tok-starter', dk), finish('tok-starter', dk)]);
  t('race: exactly one of two finishes connects and Intuit gets one trade', both.filter((o) => (resultOf(o) || {}).ok === true).length === 1 && exchanged.length === 1, both.map(show).join(' || '));

  /* 5. A finish key older than 5 minutes (Intuit's code is short lived) is refused before any trade */
  exchanged.length = 0; delete store['qb/u-starter'];
  const e = await startConnect('tok-starter');
  const ek = finishKeyOf(await hit(http.qbCallback, intuitBack(e.state)));
  const eid = 'qbStates/' + crypto.createHash('sha256').update(String(ek)).digest('hex');
  if (store[eid]) store[eid].ts -= 5 * 60 * 1000 + 1000;
  const eo = await finish('tok-starter', ek);
  t('expired: a finish key older than 5 minutes says expired, saves nothing and trades nothing', (resultOf(eo) || {}).reason === 'expired' && qbDocs().length === 0 && exchanged.length === 0 && errorLines(eo).length === 0, show(eo));

  /* 6. A real failure still alerts: the Intuit trade fails -> 500 and the ERROR line the alert reads */
  const f = await startConnect('tok-starter');
  const fk = finishKeyOf(await hit(http.qbCallback, intuitBack(f.state)));
  intuit = 'down';
  const fo = await finish('tok-starter', fk);
  intuit = 'ok';
  t('Intuit trade fails: 500 with one ERROR line for qbFinish and nothing saved', fo.status === 500 && errorLines(fo).length === 1 && /"fn":"qbFinish"/.test(errorLines(fo)[0].text) && qbDocs().length === 0, show(fo));

  /* 7. qbFinish is a signed-in call */
  const anon = await hit(http.qbFinish || (async (q, r) => r.status(404).send('')), { method: 'POST', body: { data: { key: 'a'.repeat(40) } }, headers: { origin: 'https://siteplumb.com' } });
  t('no sign-in: qbFinish answers 401', anon.status === 401, show(anon));

  /* 8. A finish key can never open a sign-in link document, and a state can never be used as a finish key */
  const g = await startConnect('tok-starter');
  const go = await finish('tok-starter', g.state);
  t('a fresh state used as a finish key is unknown and leaves the state in place', (resultOf(go) || {}).reason === 'unknown' && store['qbStates/' + g.state] !== undefined, show(go));

  if (fails.length) { console.error('qbFinish: ' + fails.length + ' FAILED\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('qbFinish: all ' + pass + ' checks passed (a QuickBooks connect finishes only for the login that started it)');
})().catch((e) => { console.error(e); process.exit(1); });
