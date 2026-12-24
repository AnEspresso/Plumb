/* Plumb ↔ QuickBooks Online core.
   Every URL comes from env so tests can point at a mock server.
   Intuit refresh tokens ROTATE on every use — persist the new pair every time.
   PM-44 (2.571.0): QB_ENV is the ONE switch between Intuit's sandbox and production, and this file is the only reader
   (functions/qbEnv.test.js locks that). Exactly 'production' is live; anything else, unset included, is sandbox, so a
   typo can never send a real company's tokens to the sandbox host or the other way round. The same switch picks the key
   pair: INTUIT_CLIENT_ID/SECRET are the development (sandbox) keys, INTUIT_PROD_CLIENT_ID/SECRET the production keys.
   Going live is then: add the production pair once, set QB_ENV=production, redeploy. */
'use strict';
const crypto = require('crypto');
const { logWarning } = require('./logError');

const qbEnv = () => (process.env.QB_ENV === 'production' ? 'production' : 'sandbox');
const TOKEN_URL = () => process.env.QB_TOKEN_URL || 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL = () => process.env.QB_REVOKE_URL || 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const API_BASE  = () => process.env.QB_API_BASE  ||
  (qbEnv() === 'production'
    ? 'https://quickbooks.api.intuit.com'
    : 'https://sandbox-quickbooks.api.intuit.com');
const AUTH_URL  = () => process.env.QB_AUTH_URL || 'https://appcenter.intuit.com/connect/oauth2';
const MINOR = '75';

/* No fallback between pairs: production without production keys is "not ready", never the development keys. */
function clientId() { return (qbEnv() === 'production' ? process.env.INTUIT_PROD_CLIENT_ID : process.env.INTUIT_CLIENT_ID) || ''; }
function clientSecret() { return (qbEnv() === 'production' ? process.env.INTUIT_PROD_CLIENT_SECRET : process.env.INTUIT_CLIENT_SECRET) || ''; }
function keysSet() { return !!(clientId() && clientSecret()); }

function basicAuth() {
  return 'Basic ' + Buffer.from(clientId() + ':' + clientSecret()).toString('base64');
}

/* A stored connection belongs to the mode it was made in (docs from before 2.571.0 have no env; they were all sandbox).
   Tokens and realm from the other mode are never used: the app shows Connect QuickBooks again. */
const connEnv = (d) => ((d && d.env) === 'production' ? 'production' : 'sandbox');
function statusFor(d) {
  const env = qbEnv();
  if (!d || !d.refreshToken || connEnv(d) !== env) {
    /* MB8: an ended connection (Intuit refused its refresh token) keeps only a note, so Settings can say connect again */
    if (d && d.endedAt && !d.refreshToken && connEnv(d) === env) return { connected: false, env, ended: true, company: d.company || '' };
    return { connected: false, env };
  }
  /* MB9: a company connection says who connected it (Settings shows "Connected by {name}"); never their uid or email */
  return { connected: true, company: d.company || '', realmId: d.realmId, env, connectedAt: d.connectedAt, connectedByName: d.connectedByName || '' };
}
/* MB9: a stored connection that works in this server's mode (tokens, and the same sandbox or production) */
const isLive = (d) => !!(d && d.refreshToken && connEnv(d) === qbEnv());

function authorizeUrl(redirectUri, state) {
  const q = new URLSearchParams({
    client_id: clientId(),
    scope: 'com.intuit.quickbooks.accounting',
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });
  return AUTH_URL() + '?' + q.toString();
}

async function exchangeCode(code, redirectUri) {
  const r = await fetch(TOKEN_URL(), {
    method: 'POST',
    headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
  });
  if (!r.ok) throw new Error('token exchange failed: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json(); // {access_token, refresh_token, expires_in, x_refresh_token_expires_in}
}

/* MB8: Intuit answers 400 invalid_grant when the refresh token is over: 100 days without use, or the builder disconnected
   SitePlumb inside QuickBooks. That error carries ended:true; anything else (an outage, a 401 from our own keys) does not. */
async function refreshTokens(refreshToken) {
  const r = await fetch(TOKEN_URL(), {
    method: 'POST',
    headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  });
  if (!r.ok) {
    let code = '';
    try { code = String((JSON.parse(await r.text()) || {}).error || ''); } catch (e) { code = ''; }
    const err = new Error('token refresh failed: ' + r.status + (code ? ' ' + code.slice(0, 40) : ''));
    err.status = r.status; err.ended = r.status === 400 && code === 'invalid_grant';
    throw err;
  }
  return r.json();
}

/* Load tokens for uid, refreshing (and persisting the rotated pair) when near expiry.
   Intuit refresh tokens rotate, so only one call refreshes at a time (MB8): a transaction takes a short lease on qb/{uid};
   another call that finds the lease waits for the new pair instead of spending the same refresh token. Every write checks
   that the stored refresh token is still the one sent, so a builder who reconnects meanwhile is never overwritten or wiped.
   Returns the tokens, null when not connected, or {ended:true, company} when Intuit refused the refresh token: then the
   tokens are removed and only a note stays (statusFor reads it as ended). */
const REFRESH_TIMEOUT_MS = 10 * 1000;
const LEASE_MS = 20 * 1000;          // longer than one refresh can take
const WAIT_MS = 12 * 1000;           // a waiting call gives up waiting after this and refreshes itself
const needsRefresh = (t, now) => !t.accessToken || !t.expiresAt || now > t.expiresAt - 120 * 1000; // refresh 2 min early
async function freshTokens(db, uid, opts) {
  const nowFn = (opts && opts.now) || Date.now;
  const sleep = (opts && opts.sleep) || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const ref = db.collection('qb').doc(uid);
  /* not connected, ended, or a fresh access token: a plain read answers, and only a refresh takes a transaction */
  const notLive = (t) => (!t || !t.refreshToken || connEnv(t) !== qbEnv())
    ? { out: (t && t.endedAt && !t.refreshToken && connEnv(t) === qbEnv()) ? { ended: true, company: t.company || '' } : null } : null;
  const first = await ref.get();
  const f = first.exists ? (first.data() || {}) : null;
  const quick = notLive(f);
  if (quick) return quick.out;
  if (!needsRefresh(f, nowFn())) return f;
  const waitUntil = nowFn() + WAIT_MS;
  for (let round = 0; round < 60; round++) {
    const lease = 'L' + crypto.randomBytes(8).toString('hex');
    const step = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const t = snap.exists ? (snap.data() || {}) : null;
      const nl = notLive(t);
      if (nl) return nl;
      const now = nowFn();
      if (!needsRefresh(t, now)) return { out: t };
      if (t.refreshLease && now - Number(t.refreshLeaseAt || 0) < LEASE_MS && now < waitUntil) return { wait: true };
      tx.set(ref, { refreshLease: lease, refreshLeaseAt: now }, { merge: true });
      return { mine: t };
    });
    if (step.wait) { await sleep(300); continue; }
    if (!step.mine) return step.out;
    const sent = step.mine.refreshToken;
    let j;
    try { j = await refreshTokens(sent); }
    catch (e) {
      const gone = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const cur = snap.exists ? (snap.data() || {}) : null;
        if (!cur || cur.refreshToken !== sent) return 'changed';   // reconnected or disconnected meanwhile: read again
        if (e.ended) {
          tx.set(ref, { endedAt: nowFn(), env: connEnv(cur), company: cur.company || '' });   // no tokens kept
          return 'ended';
        }
        if (cur.refreshLease === lease) tx.set(ref, { refreshLease: '', refreshLeaseAt: 0 }, { merge: true });
        return 'kept';
      });
      if (gone === 'changed') continue;
      if (gone === 'ended') { logWarning('qbTokens', 'connection-ended'); return { ended: true, company: step.mine.company || '' }; }
      throw e;
    }
    const next = {
      accessToken: j.access_token,
      refreshToken: j.refresh_token,               // rotated — must persist
      expiresAt: nowFn() + (j.expires_in || 3600) * 1000,
      refreshedAt: nowFn(),
      refreshLease: '', refreshLeaseAt: 0,
    };
    const saved = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists ? (snap.data() || {}) : null;
      if (!cur || cur.refreshToken !== sent) return null;      // disconnected or reconnected meanwhile: never bring old tokens back
      tx.set(ref, next, { merge: true });
      return Object.assign({}, cur, next);
    });
    if (saved) return saved;
  }
  throw new Error('token refresh failed: busy');
}

/* MB8: the Settings status. A stale access token is refreshed here too, so an ended connection shows as ended when Settings
   opens, not first as a failed export (and a builder who opens SitePlumb keeps the 100-day refresh token alive). An outage
   or a slow Intuit only means the stored connection is shown as it is. */
async function checkedStatus(db, uid) {
  if (keysSet()) { try { await freshTokens(db, uid); } catch (e) { logWarning('qbStatus', 'refresh-unavailable', { status: Number(e && e.status) || 0 }); } }
  const snap = await db.collection('qb').doc(uid).get();
  return statusFor(snap.exists ? snap.data() : null);
}

async function qbFetch(t, method, path, body, requestId) {
  /* #13 (2.513.0): requestid makes a repeated create return the first result instead of a second record */
  const url = API_BASE() + '/v3/company/' + encodeURIComponent(t.realmId) + path +
    (path.includes('?') ? '&' : '?') + 'minorversion=' + MINOR + (requestId ? '&requestid=' + encodeURIComponent(requestId) : '');
  const r = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + t.accessToken, Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    const txt = (await r.text()).slice(0, 400);
    const err = new Error('QBO ' + r.status + ' on ' + path + ': ' + txt);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

/* MB11 (Dec 19 2026): escape a backslash first, then the quote, so a vendor name with a backslash cannot break the query */
function qEsc(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

async function query(t, q) {
  const j = await qbFetch(t, 'GET', '/query?query=' + encodeURIComponent(q));
  return j.QueryResponse || {};
}

/* find-or-create helpers — all idempotent by DisplayName / Name */
async function ensureVendor(t, name) {
  const qr = await query(t, "select Id from Vendor where DisplayName = '" + qEsc(name) + "'");
  if (qr.Vendor && qr.Vendor.length) return qr.Vendor[0].Id;
  const j = await qbFetch(t, 'POST', '/vendor', { DisplayName: name });
  return j.Vendor.Id;
}

async function ensureCustomer(t, name) {
  const qr = await query(t, "select Id from Customer where DisplayName = '" + qEsc(name) + "'");
  if (qr.Customer && qr.Customer.length) return qr.Customer[0].Id;
  const j = await qbFetch(t, 'POST', '/customer', { DisplayName: name });
  return j.Customer.Id;
}

async function ensureAccount(t, name, accountType) {
  const qr = await query(t, "select Id from Account where Name = '" + qEsc(name) + "'");
  if (qr.Account && qr.Account.length) return qr.Account[0].Id;
  const j = await qbFetch(t, 'POST', '/account', { Name: name, AccountType: accountType });
  return j.Account.Id;
}

/* One logged cost → one QBO Purchase (expense). */
/* MB10 (Dec 19 2026): takes whole cents only and sends dollars with two places, so a float like 1254.9199999999998
   can never reach the books again. */
async function createPurchase(t, { payAccountId, expenseAccountId, vendorId, customerId, amountC, dateISO, note, requestId }) {
  if (!Number.isInteger(amountC) || amountC <= 0) throw Object.assign(new Error('purchase amount must be whole cents above zero'), { status: 400 });
  const amount = Number((amountC / 100).toFixed(2));
  const j = await qbFetch(t, 'POST', '/purchase', {
    PaymentType: 'Cash',
    AccountRef: { value: payAccountId },
    EntityRef: { value: vendorId, type: 'Vendor' },
    TxnDate: dateISO,
    PrivateNote: (note || '').slice(0, 4000),
    Line: [{
      Amount: amount,
      DetailType: 'AccountBasedExpenseLineDetail',
      AccountBasedExpenseLineDetail: {
        AccountRef: { value: expenseAccountId },
        CustomerRef: { value: customerId },
        BillableStatus: 'NotBillable',
      },
    }],
  }, requestId);
  /* #513: what QuickBooks holds, read from its answer: a repeated requestid returns the first purchase, whatever this call asked */
  const P = j.Purchase, total = Number(P.TotalAmt);
  return { id: P.Id, amountC: P.TotalAmt != null && isFinite(total) ? Math.round(total * 100) : null,
    vendorId: (P.EntityRef && P.EntityRef.value) || null, dateISO: P.TxnDate || null };
}

async function companyName(t) {
  try {
    const j = await qbFetch(t, 'GET', '/companyinfo/' + encodeURIComponent(t.realmId));
    return (j.CompanyInfo && j.CompanyInfo.CompanyName) || '';
  } catch (e) { return ''; }
}

/* Disconnect: revoke at Intuit (best effort, 5 s), then delete the stored tokens either way. A connection from the
   other mode is only deleted: its token belongs to the other key pair. */
async function disconnect(db, uid) {
  const ref = db.collection('qb').doc(uid);
  const snap = await ref.get();
  const d = snap.exists ? (snap.data() || {}) : null;
  let revoked = false;
  if (d && d.refreshToken && connEnv(d) === qbEnv() && keysSet()) {
    try {
      const r = await fetch(REVOKE_URL(), {
        method: 'POST',
        headers: { Authorization: basicAuth(), 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ token: d.refreshToken }),
        signal: AbortSignal.timeout(5000),
      });
      revoked = !!(r && r.ok);
    } catch (e) { revoked = false; }
  }
  if (d) await ref.delete();
  return { ok: true, revoked };
}

module.exports = { authorizeUrl, exchangeCode, refreshTokens, freshTokens, qbFetch, query,
  ensureVendor, ensureCustomer, ensureAccount, createPurchase, companyName, API_BASE,
  qbEnv, keysSet, statusFor, isLive, checkedStatus, disconnect, qEsc };
