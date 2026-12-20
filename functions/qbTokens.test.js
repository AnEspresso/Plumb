'use strict';
/* MB8 (launch audit 2026-12-16): an expired or revoked QuickBooks connection. Intuit answers a refresh with 400 invalid_grant
   when the refresh token is over (100 days without use, or the builder disconnected SitePlumb inside QuickBooks). Before this
   fix Settings kept saying Connected (statusFor only looked for a stored token) and the export failed with
   "token refresh failed: 400", with no way forward. Now the dead tokens are removed, Settings and the export say the
   connection ended, and two calls at once never both spend the same rotating refresh token.
   Plain node, a fake Firestore with serialized transactions and a fake Intuit token endpoint. */
const assert = require('assert');
process.env.QB_ENV = 'sandbox';
process.env.INTUIT_CLIENT_ID = 'cid'; process.env.INTUIT_CLIENT_SECRET = 'csec';
process.env.QB_TOKEN_URL = 'https://token.test/bearer';
const qbo = require('./lib/qbo');
const X = require('./lib/exportCosts');

function fakeDb(seed) {
  const store = JSON.parse(JSON.stringify(seed || {}));
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const write = (path, v, o) => { store[path] = (o && o.merge && store[path]) ? Object.assign(clone(store[path]), clone(v)) : clone(v); };
  const ref = (path) => ({ path,
    get: async () => ({ exists: store[path] !== undefined, data: () => clone(store[path]) }),
    set: async (v, o) => write(path, v, o),
    delete: async () => { delete store[path]; } });
  let chain = Promise.resolve();
  return { store, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    runTransaction: (fn) => {
      const run = chain.then(async () => {
        const ops = [];
        const out = await fn({ get: (r) => r.get(), set: (r, v, o) => ops.push(() => write(r.path, v, o)), delete: (r) => ops.push(() => { delete store[r.path]; }) });
        ops.forEach((f) => f()); return out;
      });
      chain = run.then(() => null, (e) => e); return run;   // the next transaction waits for this one, failed or not
    } };
}

/* Intuit's token endpoint: each live refresh token can be spent once, and spending it gives a new one */
function intuit(opts) {
  opts = opts || {};
  const live = new Set(opts.live || []); let n = 0; const calls = [];
  const fetch = async (url, init) => {
    const rt = new URLSearchParams(String(init.body)).get('refresh_token');
    calls.push(rt);
    await new Promise((r) => setTimeout(r, opts.delay || 5));
    if (opts.down) return { ok: false, status: 503, text: async () => 'busy' };
    if (!live.has(rt)) return { ok: false, status: 400, text: async () => JSON.stringify({ error: 'invalid_grant', error_description: 'Incorrect Token type or clientID' }) };
    live.delete(rt); n++; const next = 'RT' + n + 'x'; live.add(next);
    return { ok: true, status: 200, json: async () => ({ access_token: 'AT' + n, refresh_token: next, expires_in: 3600, x_refresh_token_expires_in: 8640000 }) };
  };
  return { fetch, calls, live };
}
const CONN = (o) => Object.assign({ realmId: 'R1', accessToken: 'AT0', refreshToken: 'RT0', expiresAt: 1, connectedAt: 1, env: 'sandbox', company: 'Hollis Homes LLC' }, o || {});
const SITE = { street: '12 Oak', members: { uB: 'builder' } };
async function withFetch(f, body) { const keep = global.fetch; global.fetch = f; try { return await body(); } finally { global.fetch = keep; } }

(async () => {
  /* 1. revoked or over 100 days: the export says the connection ended and the dead tokens are gone */
  let db = fakeDb({ 'qb/uB': CONN(), 'sites/s1': SITE });
  let I = intuit({ live: [] });
  const r1 = await withFetch(I.fetch, () => X.exportCosts(db, 'uB', 's1'));
  assert.deepStrictEqual(r1, { ok: false, reason: 'not-connected', ended: true }, 'MB8 an expired connection answers not-connected and ended, it does not throw: ' + JSON.stringify(r1));
  assert.ok(!db.store['qb/uB'].refreshToken && !db.store['qb/uB'].accessToken, 'MB8 the dead tokens are removed');
  const s1 = qbo.statusFor(db.store['qb/uB']);
  assert.strictEqual(s1.connected, false, 'MB8 Settings no longer says Connected');
  assert.strictEqual(s1.ended, true, 'MB8 Settings knows the connection ended (so it can say connect again)');
  assert.strictEqual(s1.company, 'Hollis Homes LLC', 'MB8 and which company it was');
  assert.strictEqual(I.calls.length, 1, 'one call to Intuit');

  /* 2. Settings finds it without an export: the status check refreshes a stale token */
  db = fakeDb({ 'qb/uB': CONN() }); I = intuit({ live: [] });
  const st = await withFetch(I.fetch, () => qbo.checkedStatus(db, 'uB'));
  assert.strictEqual(st.connected, false, 'MB8 opening Settings shows the connection ended: ' + JSON.stringify(st));
  assert.strictEqual(st.ended, true);

  /* 3. a live connection stays connected; the status check keeps the rotated pair */
  db = fakeDb({ 'qb/uB': CONN() }); I = intuit({ live: ['RT0'] });
  const st2 = await withFetch(I.fetch, () => qbo.checkedStatus(db, 'uB'));
  assert.strictEqual(st2.connected, true, 'a working connection still says Connected');
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'RT1x', 'the rotated refresh token is saved');
  assert.ok(!db.store['qb/uB'].refreshLease, 'the refresh lease is let go');
  /* a fresh access token means no call to Intuit at all */
  const before = I.calls.length;
  await withFetch(I.fetch, () => qbo.checkedStatus(db, 'uB'));
  assert.strictEqual(I.calls.length, before, 'no refresh while the access token is fresh');

  /* 4. Intuit down or slow is not an ended connection: nothing is removed, Settings keeps Connected, the export still reports an error */
  db = fakeDb({ 'qb/uB': CONN(), 'sites/s1': SITE }); I = intuit({ live: ['RT0'], down: true });
  const st3 = await withFetch(I.fetch, () => qbo.checkedStatus(db, 'uB'));
  assert.strictEqual(st3.connected, true, 'MB8 a QuickBooks outage does not disconnect anyone');
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'RT0', 'tokens kept through an outage');
  await assert.rejects(() => withFetch(I.fetch, () => X.exportCosts(db, 'uB', 's1')), /token refresh failed: 503/);
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'RT0', 'still kept');
  assert.ok(!db.store['qb/uB'].refreshLease, 'the lease is let go after a failed refresh');

  /* 5. two calls at once (Settings and an export, or two phones on one login) spend the refresh token once */
  db = fakeDb({ 'qb/uB': CONN(), 'sites/s1': SITE }); I = intuit({ live: ['RT0'], delay: 40 });
  const [a, b] = await withFetch(I.fetch, () => Promise.all([qbo.freshTokens(db, 'uB'), qbo.freshTokens(db, 'uB')]));
  assert.strictEqual(I.calls.length, 1, 'MB8 one refresh for two calls at once, got ' + I.calls.length + ' (' + I.calls.join(',') + ')');
  assert.ok(a && b && a.accessToken === 'AT1' && b.accessToken === 'AT1', 'both calls get the same fresh access token');
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'RT1x', 'the live refresh token is the one saved');
  assert.ok(I.live.has(db.store['qb/uB'].refreshToken), 'and Intuit still accepts it');

  /* 6. a builder who reconnects while an old refresh is failing keeps the new connection */
  db = fakeDb({ 'qb/uB': CONN() });
  const reconnect = async (url, init) => {
    db.store['qb/uB'] = CONN({ refreshToken: 'NEW', accessToken: 'ATN', expiresAt: Date.now() + 3600000, connectedAt: 2 });
    return { ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' };
  };
  const t6 = await withFetch(reconnect, () => qbo.freshTokens(db, 'uB'));
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'NEW', 'MB8 a new connection made meanwhile is never wiped');
  assert.strictEqual(t6 && t6.accessToken, 'ATN', 'and the call uses it');

  /* 7. a 401 is our key problem, not the builder's connection: nothing removed */
  db = fakeDb({ 'qb/uB': CONN() });
  const bad = async () => ({ ok: false, status: 401, text: async () => '{"error":"invalid_client"}' });
  await assert.rejects(() => withFetch(bad, () => qbo.freshTokens(db, 'uB')), /token refresh failed: 401/);
  assert.strictEqual(db.store['qb/uB'].refreshToken, 'RT0', 'a 401 keeps the stored connection');

  /* 8. connecting again replaces the ended note, and Disconnect still removes everything */
  db = fakeDb({ 'qb/uB': { endedAt: 5, env: 'sandbox', company: 'Hollis Homes LLC' } });
  assert.strictEqual(qbo.statusFor(db.store['qb/uB']).ended, true);
  assert.strictEqual(qbo.statusFor({ endedAt: 5, env: 'production', company: 'x' }).ended, undefined, 'an ended note from the other mode is not shown');
  assert.strictEqual(await qbo.freshTokens(db, 'uB').then((t) => !!(t && t.ended)), true, 'freshTokens on an ended note says ended');
  await qbo.disconnect(db, 'uB');
  assert.ok(!db.store['qb/uB'], 'Disconnect removes the ended note too');
  assert.strictEqual(qbo.statusFor(null).ended, undefined, 'never connected is not ended');

  console.log('qbTokens: all checks passed (MB8 ended connection, Settings check, outage kept, one refresh at a time, reconnect kept)');
})().catch((e) => { console.error(e); process.exit(1); });
