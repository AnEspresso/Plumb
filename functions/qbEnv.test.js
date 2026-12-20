'use strict';
/* PM-44 (2.571.0): QuickBooks sandbox vs production is ONE setting, QB_ENV.
   - Exactly 'production' is live. Anything else (unset, 'Production', 'prod', 'live', a stray space) is sandbox.
   - QB_ENV picks the Intuit host AND the key pair (INTUIT_CLIENT_ID/SECRET = sandbox, INTUIT_PROD_CLIENT_ID/SECRET = production).
   - A connection made in the other mode is never used: status says not connected, export says not-connected.
   - Disconnect revokes the Intuit token, then deletes the stored tokens (deletes even if Intuit is down).
   - Nothing else in functions/ reads QB_ENV or names an Intuit API host.
   Plain node, fake db and a fake fetch. No network. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const KEYS = ['QB_ENV', 'QB_API_BASE', 'QB_REVOKE_URL', 'INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET', 'INTUIT_PROD_CLIENT_ID', 'INTUIT_PROD_CLIENT_SECRET'];
KEYS.forEach(k => { delete process.env[k]; });
const qbo = require('./lib/qbo');

let pass = 0; const fails = [];
const t = (name, ok, detail) => { if (ok) pass++; else fails.push(name + (detail ? ' :: ' + detail : '')); };
function env(o) { KEYS.forEach(k => { delete process.env[k]; }); Object.keys(o || {}).forEach(k => { process.env[k] = o[k]; }); }

function fakeDb(docs) {
  const store = Object.assign({}, docs);
  return { store, collection: (c) => ({ doc: (id) => {
    const p = c + '/' + id;
    return { get: async () => ({ exists: store[p] !== undefined, data: () => store[p] && JSON.parse(JSON.stringify(store[p])) }),
      set: async (v, o) => { store[p] = (o && o.merge && store[p]) ? Object.assign({}, store[p], v) : v; },
      delete: async () => { delete store[p]; } };
  } }) };
}

(async () => {
  /* 1. the one switch */
  env({});
  t('unset QB_ENV is sandbox', qbo.qbEnv() === 'sandbox');
  t('unset QB_ENV uses the sandbox Intuit host', qbo.API_BASE() === 'https://sandbox-quickbooks.api.intuit.com', qbo.API_BASE());
  env({ QB_ENV: 'production' });
  t("QB_ENV='production' is production", qbo.qbEnv() === 'production');
  t("QB_ENV='production' uses the production Intuit host", qbo.API_BASE() === 'https://quickbooks.api.intuit.com', qbo.API_BASE());
  ['Production', 'PRODUCTION', 'prod', 'live', ' production', 'production ', 'sandbox', '', 'true'].forEach(v => {
    env({ QB_ENV: v });
    t('QB_ENV=' + JSON.stringify(v) + ' stays sandbox (host and label agree)', qbo.qbEnv() === 'sandbox' && /sandbox-quickbooks/.test(qbo.API_BASE()), qbo.qbEnv() + ' ' + qbo.API_BASE());
  });
  env({ QB_ENV: 'production', QB_API_BASE: 'http://127.0.0.1:9' });
  t('QB_API_BASE (tests only) still overrides the host', qbo.API_BASE() === 'http://127.0.0.1:9');

  /* 2. the same switch picks the key pair */
  env({ INTUIT_CLIENT_ID: 'dev-id', INTUIT_CLIENT_SECRET: 'dev-secret', INTUIT_PROD_CLIENT_ID: 'prod-id', INTUIT_PROD_CLIENT_SECRET: 'prod-secret' });
  t('sandbox signs in with the development keys', new URL(qbo.authorizeUrl('https://cb', 's')).searchParams.get('client_id') === 'dev-id');
  t('sandbox keys are set', qbo.keysSet() === true);
  env({ QB_ENV: 'production', INTUIT_CLIENT_ID: 'dev-id', INTUIT_CLIENT_SECRET: 'dev-secret', INTUIT_PROD_CLIENT_ID: 'prod-id', INTUIT_PROD_CLIENT_SECRET: 'prod-secret' });
  t('production signs in with the production keys', new URL(qbo.authorizeUrl('https://cb', 's')).searchParams.get('client_id') === 'prod-id');
  env({ QB_ENV: 'production', INTUIT_CLIENT_ID: 'dev-id', INTUIT_CLIENT_SECRET: 'dev-secret' });
  t('production without production keys is NOT ready (never falls back to the development keys)', qbo.keysSet() === false);
  t('production without production keys never sends the development client id', !/dev-id/.test(qbo.authorizeUrl('https://cb', 's')));

  /* 3. a connection from the other mode is never used */
  env({ INTUIT_CLIENT_ID: 'dev-id', INTUIT_CLIENT_SECRET: 'dev-secret' });
  const fresh = { realmId: 'R1', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3 };
  let db = fakeDb({ 'qb/uS': Object.assign({ env: 'sandbox', company: 'Sandbox Co' }, fresh), 'qb/uLegacy': Object.assign({}, fresh), 'qb/uP': Object.assign({ env: 'production', company: 'Real Co' }, fresh) });
  t('sandbox server uses a sandbox connection', !!(await qbo.freshTokens(db, 'uS')));
  t('sandbox server uses a legacy connection with no env (they were all sandbox)', !!(await qbo.freshTokens(db, 'uLegacy')));
  t('sandbox server does not use a production connection', (await qbo.freshTokens(db, 'uP')) === null);
  t('status: sandbox connection on a sandbox server is connected', qbo.statusFor(db.store['qb/uS']).connected === true && qbo.statusFor(db.store['qb/uS']).env === 'sandbox');
  t('status: production connection on a sandbox server is not connected', qbo.statusFor(db.store['qb/uP']).connected === false && qbo.statusFor(db.store['qb/uP']).env === 'sandbox');
  t('status: no doc is not connected and still says the server mode', qbo.statusFor(undefined).connected === false && qbo.statusFor(undefined).env === 'sandbox');
  env({ QB_ENV: 'production', INTUIT_PROD_CLIENT_ID: 'prod-id', INTUIT_PROD_CLIENT_SECRET: 'prod-secret' });
  t('production server does not use the old sandbox connection', (await qbo.freshTokens(db, 'uS')) === null && (await qbo.freshTokens(db, 'uLegacy')) === null);
  t('production server uses a production connection', !!(await qbo.freshTokens(db, 'uP')));
  t('status: after the switch the old sandbox connection shows Connect again', qbo.statusFor(db.store['qb/uS']).connected === false && qbo.statusFor(db.store['qb/uS']).env === 'production');
  t('status: production connection on a production server is connected, with company', qbo.statusFor(db.store['qb/uP']).connected === true && qbo.statusFor(db.store['qb/uP']).company === 'Real Co');

  /* 4. disconnect revokes, then deletes (and still deletes if Intuit fails) */
  const realFetch = global.fetch; const calls = [];
  global.fetch = async (url, o) => { calls.push({ url: String(url), o }); return { ok: true, status: 200, text: async () => '' }; };
  env({ INTUIT_CLIENT_ID: 'dev-id', INTUIT_CLIENT_SECRET: 'dev-secret', QB_REVOKE_URL: 'http://revoke.test/revoke' });
  db = fakeDb({ 'qb/uS': Object.assign({ env: 'sandbox' }, fresh) });
  let r = await qbo.disconnect(db, 'uS');
  t('disconnect revokes the refresh token at Intuit', calls.length === 1 && calls[0].url === 'http://revoke.test/revoke' && JSON.parse(calls[0].o.body).token === 'r' && /^Basic /.test(calls[0].o.headers.Authorization), JSON.stringify(calls.map(c => c.url)));
  t('disconnect deletes the stored tokens', db.store['qb/uS'] === undefined && r.ok === true && r.revoked === true);
  calls.length = 0; global.fetch = async () => { throw new Error('intuit down'); };
  db = fakeDb({ 'qb/uS': Object.assign({ env: 'sandbox' }, fresh) });
  r = await qbo.disconnect(db, 'uS');
  t('disconnect still deletes when Intuit is down', db.store['qb/uS'] === undefined && r.ok === true && r.revoked === false);
  global.fetch = async (url, o) => { calls.push({ url: String(url), o }); return { ok: true, status: 200, text: async () => '' }; };
  env({ QB_ENV: 'production', INTUIT_PROD_CLIENT_ID: 'prod-id', INTUIT_PROD_CLIENT_SECRET: 'prod-secret', QB_REVOKE_URL: 'http://revoke.test/revoke' });
  db = fakeDb({ 'qb/uS': Object.assign({ env: 'sandbox' }, fresh) });
  r = await qbo.disconnect(db, 'uS');
  t('disconnect of an old sandbox connection on a production server deletes without sending it to the production keys', calls.length === 0 && db.store['qb/uS'] === undefined && r.ok === true);
  r = await qbo.disconnect(fakeDb({}), 'nobody');
  t('disconnect with nothing stored is ok', r.ok === true && calls.length === 0);
  global.fetch = realFetch;

  /* MB11 (Dec 19 2026): a backslash in a name is escaped before the quote, so 'A\\B Lumber' does not break the lookup */
  t('qEsc escapes a backslash, then a quote', qbo.qEsc("A\\B's") === "A\\\\B\\'s", JSON.stringify(qbo.qEsc && qbo.qEsc("A\\B's")));
  t('qEsc leaves a plain name alone', qbo.qEsc && qbo.qEsc('Smith Lumber') === 'Smith Lumber');
  t('qEsc reads empty as empty', qbo.qEsc && qbo.qEsc(null) === '');

  /* 5. source locks: one switch, one place */
  const FN = __dirname;
  const files = ['index.js'].concat(fs.readdirSync(path.join(FN, 'lib')).filter(f => f.endsWith('.js')).map(f => 'lib/' + f));
  const readers = files.filter(f => /process\.env\.QB_ENV/.test(fs.readFileSync(path.join(FN, f), 'utf8')));
  t('only lib/qbo.js reads QB_ENV', readers.length === 1 && readers[0] === 'lib/qbo.js', readers.join(','));
  const hosts = files.filter(f => /quickbooks\.api\.intuit\.com/.test(fs.readFileSync(path.join(FN, f), 'utf8')));
  t('only lib/qbo.js names an Intuit API host', hosts.length === 1 && hosts[0] === 'lib/qbo.js', hosts.join(','));
  const keyReaders = files.filter(f => /process\.env\.INTUIT_/.test(fs.readFileSync(path.join(FN, f), 'utf8')));
  t('only lib/qbo.js reads the Intuit keys', keyReaders.length === 1 && keyReaders[0] === 'lib/qbo.js', keyReaders.join(','));
  const IDX = fs.readFileSync(path.join(FN, 'index.js'), 'utf8');
  t('the callback stores the same env the host came from (qbo.qbEnv())', /env:\s*qbo\.qbEnv\(\)/.test(IDX));
  /* MB8: qbStatus goes through qbo.checkedStatus, which refreshes a stale token and then answers through statusFor.
     MB9: on the connection qbCompany.resolve picked (conn.key: the company, or this login before a company record exists) */
  t('qbStatus answers through qbo.checkedStatus, which answers through qbo.statusFor', /qbo\.checkedStatus\(db,\s*conn\.key\)/.test(IDX) && /async function checkedStatus[\s\S]*?return statusFor\(/.test(fs.readFileSync(path.join(FN, 'lib', 'qbo.js'), 'utf8')));
  t('qbDisconnect goes through qbo.disconnect (revoke, then delete)', /qbo\.disconnect\(db,\s*conn\.key\)/.test(IDX));
  t('qbConnect refuses clearly when this mode has no keys', /qbo\.keysSet\(\)/.test(IDX));
  const WF = path.join(FN, '..', '.github', 'workflows', 'deploy-functions.yml');
  if (fs.existsSync(WF)) {
    const w = fs.readFileSync(WF, 'utf8');
    t("deploy writes QB_ENV from one secret, sandbox when unset", /QB_ENV=\$\{\{ secrets\.QB_ENV \|\| 'sandbox' \}\}/.test(w));
    t('deploy writes both key pairs, so flipping QB_ENV is the only change', ['INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET', 'INTUIT_PROD_CLIENT_ID', 'INTUIT_PROD_CLIENT_SECRET'].every(k => new RegExp('\\n\\s*' + k + '=\\$\\{\\{ secrets\\.' + k + ' \\}\\}').test(w)));
    t('deploy never hardcodes QB_ENV=production', !/QB_ENV=production/.test(w));
  }

  console.log('qbEnv: ' + pass + ' passed, ' + fails.length + ' failed');
  fails.forEach(f => console.log('  FAIL ' + f));
  assert.strictEqual(fails.length, 0);
})().catch(e => { console.error(e); process.exit(1); });
