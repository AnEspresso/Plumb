/* lib/stripe.js — Billing PR 4: a small client for Stripe's REST API (https://api.stripe.com/v1/), with Node's own
   fetch, so no new package. The secret key comes from the deploy's .env (STRIPE_SECRET_KEY, a repo secret, main only).
   With no key it is "not ready": callers answer stripe-not-set and nothing is sent. The key never goes into an error. */
'use strict';
const API = 'https://api.stripe.com/v1/';

/* Stripe's form encoding: nested objects and arrays as a[b][0][c]=v; null and undefined are left out. */
function form(obj) {
  const out = [];
  const walk = (prefix, v) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(prefix + '[' + i + ']', x)); return; }
    if (typeof v === 'object') { Object.keys(v).forEach((k) => walk(prefix ? prefix + '[' + k + ']' : k, v[k])); return; }
    out.push(encodeURIComponent(prefix) + '=' + encodeURIComponent(String(v)));
  };
  walk('', obj || {});
  return out.join('&');
}

function makeStripe(o) {
  const opt = o || {};
  const key = String(opt.key !== undefined ? opt.key : (process.env.STRIPE_SECRET_KEY || '')).trim();
  const doFetch = opt.fetch || ((u, i) => fetch(u, i));
  const ready = /^(sk|rk)_(test|live)_/.test(key);
  const mode = /_live_/.test(key) ? 'live' : 'test';
  async function call(method, path, params, idem) {
    if (!ready) throw new Error('stripe-not-set: the Stripe key is not set on the server');
    const q = form(params);
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20' };
    if (idem) headers['Idempotency-Key'] = String(idem);
    const url = API + path + (method === 'GET' && q ? '?' + q : '');
    const init = { method, headers };
    if (method !== 'GET' && q) init.body = q;
    const r = await doFetch(url, init);
    let j = null;
    try { j = await r.json(); } catch (_) { j = null; }
    if (!r.ok) {
      const er = (j && j.error) || {};
      const e = new Error('stripe ' + r.status + ' on ' + method + ' ' + path.split('?')[0] + ': ' + String(er.message || 'no message').slice(0, 200));
      e.status = r.status; e.stripeCode = er.code || null;
      throw e;
    }
    return j || {};
  }
  return { ready, mode,
    post: (p, params, idem) => call('POST', p, params, idem),
    get: (p, params) => call('GET', p, params),
    del: (p, params) => call('DELETE', p, params) };
}

module.exports = { form, makeStripe };
