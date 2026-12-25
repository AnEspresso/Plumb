'use strict';
/* Billing PR 4 (Peter, Dec 13 2026: "Start PR 4"): the Stripe payment page (Checkout), the card page (Customer
   Portal) and ending the plan when the company owner deletes their account. Stripe is faked here: no key, no network.
   The server talks to Stripe's REST API with fetch (no new package). Its secret key comes from the deploy's .env
   (STRIPE_SECRET_KEY); with no key the endpoints answer stripe-not-set and nothing else happens.
   Agency's delete-account line (item 11): "Your plan ends now. We don't refund the current month." */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module'); const _load = Module._load;   // CI installs no firebase-admin: stub the one import
const FV = { arrayRemove: (...a) => ({ arrayRemove: a }), delete: () => ({ del: true }) };
Module._load = function (r, ...a) { return r === 'firebase-admin/firestore' ? { FieldValue: FV } : _load.call(this, r, ...a); };
const S = require('./lib/stripe');
const P = require('./lib/billingPay');
const { deleteAccount } = require('./lib/deleteAccount');

/* A Firestore-like db. runTransaction behaves like Firestore's: reads are checked at commit and the whole function
   runs again when a doc it read was written meanwhile, so two calls at the same moment really race here. A merge goes
   into nested maps, as Firestore's does: a field left out of a map stays. */
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const deep = (a, b) => { const out = Object.assign({}, a); for (const k of Object.keys(b)) out[k] = isMap(b[k]) && isMap(out[k]) ? deep(out[k], b[k]) : b[k]; return out; };
function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = []; const ver = new Map();
  const put = (p, v, o) => { docs.set(p, o && o.merge ? deep(docs.get(p) || {}, JSON.parse(JSON.stringify(v))) : JSON.parse(JSON.stringify(v))); ver.set(p, (ver.get(p) || 0) + 1); log.push(['set', p]); };
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p), set: async (v, o) => put(p, v, o) });
  const runTransaction = async (fn) => {
    for (let i = 0; i < 5; i++) {
      const reads = new Map(), writes = [];
      const tx = { get: async (r) => { reads.set(r.path, ver.get(r.path) || 0); await null; return snap(r.path); },
        set: (r, v, o) => { writes.push([r.path, v, o]); return tx; } };
      const out = await fn(tx);
      if ([...reads].every(([p, v]) => (ver.get(p) || 0) === v)) { for (const [p, v, o] of writes) put(p, v, o); return out; }
    }
    throw new Error('transaction contention');
  };
  return { docs, log, doc: (p) => ref(p), runTransaction };
}
/* a Stripe that keeps its payment pages: an Idempotency-Key replays the first answer, as Stripe does */
function pagesStripe(o) {
  const calls = [], pages = {}, byKey = new Map(); let k = 0;
  const call = async (method, p, params, idem) => {
    calls.push({ method, path: p, params: params || {}, idem: idem || null });
    await null;
    if (method === 'GET' && p === 'subscriptions') return { data: ((o && o.subs) || []).map((x) => Object.assign({}, x)) };
    const sm = /^subscriptions\/([A-Za-z0-9_]+)$/.exec(p);
    if (sm) {   /* Item 18: Stripe's own plans, so ending one twice is answered as Stripe does (already canceled) */
      const sub = ((o && o.subs) || []).find((x) => x.id === sm[1]);
      if (!sub) { const e = new Error('stripe 404'); e.status = 404; throw e; }
      if (method === 'GET') return Object.assign({}, sub);
      if (method === 'DELETE') {
        if (sub.status === 'canceled') { const e = new Error('stripe 400 on DELETE subscriptions: already canceled'); e.status = 400; throw e; }
        sub.status = 'canceled'; return Object.assign({}, sub);
      }
    }
    if (method === 'POST' && p === 'customers') return { id: 'cus_1' };
    if (method === 'POST' && p === 'checkout/sessions') {
      if (idem && byKey.has(idem)) return byKey.get(idem);
      const id = 'cs_' + (++k);
      const cs = { id, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', expires_at: params.expires_at };
      pages[id] = cs; if (idem) byKey.set(idem, cs);
      return cs;
    }
    const m = /^checkout\/sessions\/([A-Za-z0-9_]+)$/.exec(p);
    if (method === 'GET' && m) { if (!pages[m[1]]) { const e = new Error('stripe 404'); e.status = 404; throw e; } return pages[m[1]]; }
    throw new Error('unexpected ' + method + ' ' + p);
  };
  return { calls, pages, ready: true, mode: 'test',
    post: (p, params, idem) => call('POST', p, params, idem), get: (p, params) => call('GET', p, params), del: (p, params) => call('DELETE', p, params) };
}
const made = (st) => st.calls.filter((c) => c.method === 'POST' && c.path === 'checkout/sessions');
/* a fake Stripe: records each call, answers by path */
function fakeStripe(answers, opt) {
  const calls = [];
  const o = opt || {};
  const reply = async (method, p, params, idem) => {
    calls.push({ method, path: p, params: params || {}, idem: idem || null });
    const a = answers[method + ' ' + p] !== undefined ? answers[method + ' ' + p] : answers[method + ' ' + p.split('?')[0]];
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(params, calls.length) : (a || {});
  };
  return { calls, ready: o.ready !== false, mode: 'test',
    post: (p, params, idem) => reply('POST', p, params, idem), get: (p, params) => reply('GET', p, params), del: (p, params) => reply('DELETE', p, params) };
}
const NOW = Date.parse('2027-03-01T12:00:00Z'), D = 864e5;
const APP = 'https://siteplumb.com/app/';
const ORG = { owner: 'uOwner', members: { uOwner: 'builder', uMate: 'builder' }, company: 'Hilltop Homes' };
const base = (extra) => Object.assign({ 'settings/billing': { mode: 'live', stripePrice: 'price_std' }, 'orgs/o1': ORG,
  'billing/o1': { state: 'free', housesStarted: 1, firstHouse: 'h1' } }, extra || {});
const OK = { 'POST customers': { id: 'cus_1' }, 'GET subscriptions': { data: [] },
  'POST checkout/sessions': { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' },
  'POST billing_portal/sessions': { id: 'bps_1', url: 'https://billing.stripe.com/p/session/bps_1' } };
const opt = (o) => Object.assign({ now: NOW, appUrl: APP, identityOf: async () => ({ email: 'owner@example.com' }) }, o || {});

(async () => {
  /* ---------- the Stripe client: form encoding, headers, errors ---------- */
  assert.strictEqual(typeof S.makeStripe, 'function', 'lib/stripe.js exports makeStripe');
  assert.strictEqual(S.form({ a: 1, b: { c: 'x y', d: [{ e: 'f' }] }, n: null, u: undefined, t: true }),
    'a=1&b%5Bc%5D=x%20y&b%5Bd%5D%5B0%5D%5Be%5D=f&t=true', 'nested params are bracket-encoded; null and undefined are left out');
  {
    const seen = [];
    const fetch = async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, json: async () => ({ id: 'x' }) }; };
    const st = S.makeStripe({ key: 'sk_test_x', fetch });
    assert.strictEqual(st.ready, true, 'a test key is ready');
    assert.strictEqual(st.mode, 'test', 'and says test mode');
    await st.post('customers', { metadata: { org: 'o1' } }, 'idem-1');
    assert.strictEqual(seen[0].url, 'https://api.stripe.com/v1/customers');
    assert.strictEqual(seen[0].init.method, 'POST');
    assert.strictEqual(seen[0].init.headers.Authorization, 'Bearer sk_test_x');
    assert.strictEqual(seen[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.strictEqual(seen[0].init.headers['Idempotency-Key'], 'idem-1');
    assert.strictEqual(seen[0].init.body, 'metadata%5Borg%5D=o1');
    await st.get('subscriptions', { customer: 'cus_1', status: 'all' });
    assert.strictEqual(seen[1].url, 'https://api.stripe.com/v1/subscriptions?customer=cus_1&status=all', 'GET puts params on the address');
    assert.strictEqual(seen[1].init.body, undefined);
    await st.del('subscriptions/sub_1', { prorate: false });
    assert.strictEqual(seen[2].init.method, 'DELETE');
    assert.strictEqual(S.makeStripe({ key: 'sk_live_x', fetch }).mode, 'live');
    assert.strictEqual(S.makeStripe({ key: '', fetch }).ready, false, 'no key: not ready');
    assert.strictEqual(S.makeStripe({ key: 'pk_test_x', fetch }).ready, false, 'a publishable key is never used as the secret key');
    const bad = S.makeStripe({ key: 'sk_test_x', fetch: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: 'Your card was declined.', code: 'card_declined' } }) }) });
    await assert.rejects(bad.post('customers', {}), (e) => /402/.test(e.message) && e.stripeCode === 'card_declined' && !/sk_test/.test(e.message), 'a Stripe error throws with its status, never the key');
    const notReady = S.makeStripe({ key: '', fetch });
    await assert.rejects(notReady.post('customers', {}), /not set/, 'no key: no call');
    assert.strictEqual(seen.length, 3, 'no key: nothing was sent');
  }

  /* ---------- Checkout: who may, and when ---------- */
  {
    const db = mem(base()); const st = fakeStripe(OK, { ready: false });
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'stripe-not-set' }, 'no Stripe key: says so');
    assert.strictEqual(st.calls.length, 0);
  }
  for (const m of [null, 'off', 'count']) {
    const db = mem(base({ 'settings/billing': m ? { mode: m, stripePrice: 'price_std' } : { stripePrice: 'price_std' } })); const st = fakeStripe(OK);
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'billing-off' }, 'mode ' + m + ': no checkout');
    assert.strictEqual(st.calls.length, 0);
  }
  {
    const db = mem(base()); const st = fakeStripe(OK);
    assert.deepStrictEqual(await P.checkout(db, st, 'uMate', 'o1', opt()), { error: 'not-owner' }, 'a teammate can\'t subscribe the company');
    assert.deepStrictEqual(await P.checkout(db, st, 'uStranger', 'o1', opt()), { error: 'not-owner' }, 'nor can a stranger');
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', '', opt()), { error: 'no-company' }, 'a plan is for a company');
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'nope', opt()), { error: 'not-owner' }, 'a company that doesn\'t exist');
    assert.deepStrictEqual(await P.checkout(db, st, '', 'o1', opt()), { error: 'no-user' });
    assert.strictEqual(st.calls.length, 0, 'none of these reach Stripe');
  }
  {
    const db = mem(base({ 'settings/billing': { mode: 'live' } })); const st = fakeStripe(OK);
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'no-price' }, 'no Stripe price set: no checkout');
    db.docs.set('settings/billing', { mode: 'live', stripePrice: '$99' });
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'no-price' }, 'the shown price is not a Stripe price id');
    assert.strictEqual(st.calls.length, 0);
  }
  for (const s of ['subscribed', 'founding', 'pastDue']) {
    const db = mem(base({ 'billing/o1': { state: s } })); const st = fakeStripe(OK);
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, s + ': no second plan');
    assert.strictEqual(st.calls.length, 0);
  }

  /* ---------- Checkout: the first time, then again ---------- */
  {
    const db = mem(base()); const st = fakeStripe(OK);
    const r = await P.checkout(db, st, 'uOwner', 'o1', opt());
    assert.deepStrictEqual(r, { url: 'https://checkout.stripe.com/c/pay/cs_1' }, 'returns the payment page address');
    const cust = st.calls.find((c) => c.path === 'customers');
    assert.ok(cust, 'a Stripe customer is made for the company');
    assert.strictEqual(cust.idem, 'siteplumb-customer-o1', 'one customer per company, even on a retry');
    assert.strictEqual(cust.params.metadata.org, 'o1');
    assert.strictEqual(cust.params.email, 'owner@example.com', 'receipts go to the owner\'s sign-in email');
    assert.strictEqual(cust.params.name, 'Hilltop Homes');
    assert.strictEqual(db.docs.get('billingPrivate/o1').customerId, 'cus_1', 'kept server-only');
    assert.ok(!db.docs.get('billing/o1').customerId, 'never in the record the app reads');
    const cs = st.calls.find((c) => c.path === 'checkout/sessions').params;
    assert.strictEqual(cs.mode, 'subscription');
    assert.strictEqual(cs.customer, 'cus_1');
    assert.strictEqual(cs.client_reference_id, 'o1');
    assert.deepStrictEqual(cs.line_items, [{ price: 'price_std', quantity: 1 }]);
    assert.strictEqual(cs.success_url, APP + '?bill=done', 'back to the app, which checks the payment');
    assert.strictEqual(cs.cancel_url, APP + '?bill=cancel', 'back to the app: no charge was made');
    assert.strictEqual(cs.subscription_data.metadata.org, 'o1', 'the subscription names the company (for the webhook)');
    assert.strictEqual(cs.metadata.org, 'o1');
    assert.ok(!cs.automatic_tax, 'no tax unless Stripe Tax is on');
    assert.ok(!cs.allow_promotion_codes, 'no promo box');
    assert.ok(st.calls.findIndex((c) => c.path === 'subscriptions') < st.calls.findIndex((c) => c.path === 'checkout/sessions'), 'Stripe is asked for a live plan first');
    st.calls.length = 0;
    await P.checkout(db, st, 'uOwner', 'o1', opt());
    assert.ok(!st.calls.some((c) => c.path === 'customers'), 'the second time reuses the customer');
  }
  {
    const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_1', status: 'active' }] } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, 'Stripe already has a live plan (the webhook hasn\'t caught up): no second one');
    assert.ok(!st.calls.some((c) => c.path === 'checkout/sessions'));
    const st2 = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_1', status: 'canceled' }, { id: 'sub_2', status: 'incomplete_expired' }] } }));
    assert.ok((await P.checkout(db, st2, 'uOwner', 'o1', opt())).url, 'an old, ended plan doesn\'t block a new one');
  }
  /* ---------- MB4 (audit Dec 16): a plan that is stuck, not running, never blocks Subscribe forever ---------- */
  {
    /* the audit's acceptance test: plan ended, Stripe still lists a first payment left waiting on a bank check two days ago */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const old = { id: 'sub_old', status: 'incomplete', created: Math.floor((NOW - 2 * D) / 1000) };
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [old] }, 'DELETE subscriptions/sub_old': { id: 'sub_old', status: 'canceled' } }));
    const r = await P.checkout(db, st, 'uOwner', 'o1', opt());
    assert.deepStrictEqual(r, { url: 'https://checkout.stripe.com/c/pay/cs_1' }, 'a first payment left two days ago does not block a new plan (it said already-subscribed)');
    const dels = st.calls.filter((c) => c.method === 'DELETE');
    assert.deepStrictEqual(dels.map((c) => c.path), ['subscriptions/sub_old'], 'the stuck plan is ended first, so it can never be paid later next to the new one');
    assert.deepStrictEqual(dels[0].params, { invoice_now: false, prorate: false }, 'with no last bill');
    assert.ok(st.calls.findIndex((c) => c.method === 'DELETE') < st.calls.findIndex((c) => c.path === 'checkout/sessions'), 'before the payment page is made');
  }
  {
    /* a first payment still waiting on the bank today may yet go through: no second page next to it (MB2 stays) */
    const db = mem(base({ 'billing/o1': { state: 'free' }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_new', status: 'incomplete', created: Math.floor((NOW - 2 * 3600e3) / 1000) }] } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, 'a payment from two hours ago may still clear');
    assert.ok(!st.calls.some((c) => c.method === 'DELETE' || c.path === 'checkout/sessions'), 'nothing is ended and no page is made');
    const st2 = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_x', status: 'incomplete' }] } }));
    assert.deepStrictEqual(await P.checkout(db, st2, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, 'with no start time it is treated as new, never ended on a guess');
  }
  /* ---------- Item 18 (Peter, Dec 19): Subscribe ends an old unpaid plan first, so the card page shows one plan ---------- */
  {
    /* audit probe P2: ended, and an old plan Stripe left unpaid after the last retry. It was the company's plan. */
    const db = mem(base({ 'billing/o1': { state: 'ended', endedAt: NOW - 30 * D }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u', status: 'unpaid' } }));
    let storedAtEnd = 'not ended';
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid', created: Math.floor((NOW - 90 * D) / 1000) }] },
      'DELETE subscriptions/sub_u': () => { storedAtEnd = db.docs.get('billingPrivate/o1').subscriptionId; return { id: 'sub_u', status: 'canceled' }; } }));
    const r = await P.checkout(db, st, 'uOwner', 'o1', opt());
    assert.deepStrictEqual(r, { url: 'https://checkout.stripe.com/c/pay/cs_1' }, 'an unpaid plan is an ended plan (the webhook says ended): it does not block a new one');
    const dels = st.calls.filter((c) => c.method === 'DELETE');
    assert.deepStrictEqual(dels.map((c) => c.path), ['subscriptions/sub_u'], 'the old unpaid plan is ended (it was left in Stripe next to the new one)');
    assert.deepStrictEqual(dels[0].params, { invoice_now: false, prorate: false }, 'with no last bill');
    assert.ok(st.calls.findIndex((c) => c.method === 'DELETE') < st.calls.findIndex((c) => c.path === 'checkout/sessions'), 'before the payment page is made');
    assert.strictEqual(storedAtEnd, null, 'it stops being the company\'s stored plan first, so its ended notice changes nothing (MB4)');
    assert.strictEqual(db.docs.get('billing/o1').state, 'ended', 'the record the app reads is left to the webhook');
    assert.strictEqual(db.docs.get('billing/o1').endedAt, NOW - 30 * D);
  }
  {
    /* a free company with an old unpaid plan that was never stored: ended, and nothing else is written */
    const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_other' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }] }, 'DELETE subscriptions/sub_u': { id: 'sub_u', status: 'canceled' } }));
    assert.ok((await P.checkout(db, st, 'uOwner', 'o1', opt())).url, 'free: a new page');
    assert.deepStrictEqual(st.calls.filter((c) => c.method === 'DELETE').map((c) => c.path), ['subscriptions/sub_u'], 'free: the unpaid plan is ended');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_other', 'a stored plan that is some other plan is left alone');
  }
  for (const err of [Object.assign(new Error('stripe 404 on DELETE subscriptions: No such subscription'), { status: 404, stripeCode: 'resource_missing' }),
    Object.assign(new Error('stripe 400 on DELETE subscriptions: already canceled'), { status: 400 }), new Error('stripe timeout')]) {
    /* Stripe says no to the end because it already ended (another tap, a timeout that did go through): Subscribe goes on */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }] }, 'DELETE subscriptions/sub_u': err,
      'GET subscriptions/sub_u': { id: 'sub_u', status: 'canceled' } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { url: 'https://checkout.stripe.com/c/pay/cs_1' }, err.message + ': already ended is done, not a failure');
    assert.ok(st.calls.some((c) => c.method === 'GET' && c.path === 'subscriptions/sub_u'), err.message + ': Stripe is asked how the plan stands');
  }
  {
    /* the plan is gone from Stripe altogether: nothing left to bill */
    const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const gone = Object.assign(new Error('stripe 404'), { status: 404 });
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }] }, 'DELETE subscriptions/sub_u': gone, 'GET subscriptions/sub_u': gone }));
    assert.ok((await P.checkout(db, st, 'uOwner', 'o1', opt())).url, 'a plan Stripe no longer knows is not a dead end');
  }
  {
    /* Stripe would not end it and it is still unpaid: no new page next to it, and the failure reaches the endpoint */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }] }, 'DELETE subscriptions/sub_u': new Error('stripe 500'),
      'GET subscriptions/sub_u': { id: 'sub_u', status: 'unpaid' } }));
    await assert.rejects(P.checkout(db, st, 'uOwner', 'o1', opt()), /stripe 500/, 'a plan Stripe would not end is a failure, not a second plan');
    assert.ok(!st.calls.some((c) => c.path === 'checkout/sessions'), 'no payment page is made');
    const st2 = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }] }, 'DELETE subscriptions/sub_u': new Error('stripe 500'),
      'GET subscriptions/sub_u': new Error('stripe 503') }));
    await assert.rejects(P.checkout(db, st2, 'uOwner', 'o1', opt()), /stripe 500/, 'and when Stripe cannot say, it is not taken as ended');
    assert.ok(!st2.calls.some((c) => c.path === 'checkout/sessions'));
  }
  {
    /* Try again, and two Subscribe taps at once: the old plan is ended once and one page is made */
    const subs = [{ id: 'sub_u', status: 'unpaid', created: Math.floor((NOW - 90 * D) / 1000) }];
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u' } })); const st = pagesStripe({ subs });
    const [a, b] = await Promise.all([P.checkout(db, st, 'uOwner', 'o1', opt()), P.checkout(db, st, 'uOwner', 'o1', opt())]);
    assert.ok(a.url && a.url === b.url, 'two taps at once: one page (' + a.url + ', ' + b.url + ')');
    assert.strictEqual(subs[0].status, 'canceled', 'the old plan is ended');
    assert.strictEqual(Object.keys(st.pages).length, 1, 'Stripe made one payment page');
    st.calls.length = 0;
    const c = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 60e3 }));
    assert.strictEqual(c.url, a.url, 'Subscribe again: the same page');
    assert.ok(!st.calls.some((x) => x.method === 'DELETE'), 'and the ended plan is not ended again');
  }
  for (const s of ['active', 'trialing', 'past_due']) {
    /* MB2 stays: a running plan blocks, and the unpaid plan next to it is not touched either */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }, { id: 'sub_1', status: s }] } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, s + ' next to an unpaid plan: still blocks');
    assert.ok(!st.calls.some((c) => c.method === 'DELETE' || c.path === 'checkout/sessions'), s + ': nothing is ended and no page is made');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_u', s + ': the stored plan is left alone');
  }
  {
    /* a first payment from two hours ago may still clear: Subscribe says no, and so ends nothing */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9', subscriptionId: 'sub_u' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }, { id: 'sub_new', status: 'incomplete', created: Math.floor((NOW - 2 * 3600e3) / 1000) }] } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' });
    assert.ok(!st.calls.some((c) => c.method === 'DELETE'), 'an unpaid plan is ended only when a new page is made');
  }
  for (const s of ['active', 'trialing', 'past_due']) {
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': { data: [{ id: 'sub_1', status: s, created: Math.floor((NOW - 40 * D) / 1000) }] } }));
    assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt()), { error: 'already-subscribed' }, s + ': a running plan still blocks a second one, however old');
    assert.ok(!st.calls.some((c) => c.method === 'DELETE'), s + ': and is never ended here');
  }
  {
    /* deleting the account still ends every plan Stripe could bill, stuck ones too */
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const st = fakeStripe({ 'GET subscriptions': { data: [{ id: 'sub_u', status: 'unpaid' }, { id: 'sub_i', status: 'incomplete' }, { id: 'sub_c', status: 'canceled' }] } });
    assert.deepStrictEqual((await P.cancelPlans(db, st, ['o1'], opt())).cancelled, ['sub_u', 'sub_i'], 'unpaid and incomplete plans are ended on delete as before');
  }

  /* ---------- MB2 (audit Dec 16): two Subscribe taps never make two payment pages ---------- */
  {
    /* phone first, laptop later: the second Subscribe gets the same page while Stripe still has it open */
    const db = mem(base()); const st = pagesStripe();
    const a = await P.checkout(db, st, 'uOwner', 'o1', opt());
    const b = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 10 * 60e3 }));
    assert.deepStrictEqual(b, a, 'the second Subscribe returns the same payment page');
    assert.strictEqual(made(st).length, 1, 'one payment page is made, not two (audit P1 made cs_1 and cs_2)');
    const held = db.docs.get('billingPrivate/o1').checkout;
    assert.strictEqual(held.id, 'cs_1', 'the open page is kept server-only');
    assert.strictEqual(held.url, a.url);
    assert.strictEqual(held.expiresAt, NOW + P.CHECKOUT_LIFE_MS, 'with the time Stripe closes it');
    assert.ok(!db.docs.get('billing/o1').checkout, 'never in the record the app reads');
    assert.ok(st.calls.some((c) => c.method === 'GET' && c.path === 'checkout/sessions/cs_1'), 'Stripe is asked whether the page is still open');
    const cs = made(st)[0];
    assert.strictEqual(cs.params.expires_at, Math.floor((NOW + P.CHECKOUT_LIFE_MS) / 1000), 'a page left open closes in 35 minutes, not 24 hours');
    assert.ok(P.CHECKOUT_LIFE_MS >= 31 * 60e3 && P.CHECKOUT_LIFE_MS <= 60 * 60e3, 'Stripe takes 30 minutes at the least');
    assert.strictEqual(cs.idem, 'siteplumb-checkout-o1-1', 'the page has its own retry key');
  }
  {
    /* two screens at the same moment */
    const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_9' } })); const st = pagesStripe();
    const [a, b] = await Promise.all([P.checkout(db, st, 'uOwner', 'o1', opt()), P.checkout(db, st, 'uOwner', 'o1', opt())]);
    assert.ok(a.url && a.url === b.url, 'two Subscribe taps at once get one page: ' + a.url + ' and ' + b.url);
    assert.strictEqual(Object.keys(st.pages).length, 1, 'Stripe made one payment page');
    assert.ok(made(st).every((c) => c.idem === 'siteplumb-checkout-o1-1' && c.params.expires_at === made(st)[0].params.expires_at),
      'a call that joins sends the same key and the same request, so Stripe answers with the same page');
  }
  {
    /* the page closed (expired, or paid and the plan ended later): a new one */
    const db = mem(base()); const st = pagesStripe();
    await P.checkout(db, st, 'uOwner', 'o1', opt());
    st.pages.cs_1.status = 'expired';
    const b = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 5 * 60e3 }));
    assert.strictEqual(b.url, 'https://checkout.stripe.com/c/pay/cs_2', 'a page Stripe closed is not reused');
    assert.strictEqual(made(st)[1].idem, 'siteplumb-checkout-o1-2', 'and the new page gets a new key');
    assert.strictEqual(db.docs.get('billingPrivate/o1').checkout.id, 'cs_2');
    st.calls.length = 0;
    const c = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 5 * 60e3 + P.CHECKOUT_LIFE_MS }));
    assert.strictEqual(c.url, 'https://checkout.stripe.com/c/pay/cs_3', 'past its closing time: a new page');
    assert.ok(!st.calls.some((x) => x.path === 'checkout/sessions/cs_2'), 'without asking Stripe about the old one');
    delete st.pages.cs_3;
    const d = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 6 * 60e3 + P.CHECKOUT_LIFE_MS }));
    assert.strictEqual(d.url, 'https://checkout.stripe.com/c/pay/cs_4', 'a page Stripe no longer knows (the key changed from test to live) is closed, not a dead end');
  }
  {
    /* a page that could not be made: Try again uses the same key, so a page Stripe did make is not made twice */
    const db = mem(base()); const st = pagesStripe(); const post = st.post; let fail = true;
    st.post = (p, params, idem) => { if (p === 'checkout/sessions' && fail) { fail = false; return post(p, params, idem).then(() => { throw new Error('stripe timeout'); }); } return post(p, params, idem); };
    await assert.rejects(P.checkout(db, st, 'uOwner', 'o1', opt()), /stripe timeout/);
    const r = await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 20e3 }));
    assert.strictEqual(r.url, 'https://checkout.stripe.com/c/pay/cs_1', 'the page Stripe made before the timeout comes back');
    assert.strictEqual(Object.keys(st.pages).length, 1);
  }
  {
    const db = mem(base({ 'settings/billing': { mode: 'live', stripePrice: 'price_std', taxLine: true } })); const st = fakeStripe(OK);
    await P.checkout(db, st, 'uOwner', 'o1', opt());
    const cs = st.calls.find((c) => c.path === 'checkout/sessions').params;
    assert.deepStrictEqual(cs.automatic_tax, { enabled: true }, 'with Stripe Tax on, Stripe adds the tax');
    assert.strictEqual(cs.customer_update.address, 'auto', 'and keeps the address it needs for it');
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'free', foundingStripePrice: 'price_found', foundingEnds: NOW + 400 * D } })); const st = fakeStripe(OK);
    await P.checkout(db, st, 'uOwner', 'o1', opt());
    assert.strictEqual(st.calls.find((c) => c.path === 'checkout/sessions').params.line_items[0].price, 'price_found', 'a founding offer uses its own price');
    const db2 = mem(base({ 'billing/o1': { state: 'ended', foundingStripePrice: 'price_found', foundingEnds: NOW - D } })); const st2 = fakeStripe(OK);
    await P.checkout(db2, st2, 'uOwner', 'o1', opt());
    assert.strictEqual(st2.calls.find((c) => c.path === 'checkout/sessions').params.line_items[0].price, 'price_std', 'a founding offer that has ended doesn\'t');
  }
  {
    const db = mem(base()); const st = fakeStripe(Object.assign({}, OK, { 'POST checkout/sessions': new Error('stripe 500') }));
    await assert.rejects(P.checkout(db, st, 'uOwner', 'o1', opt()), /stripe 500/, 'a Stripe failure reaches the endpoint (which logs it; the app shows Agency\'s sheet)');
  }

  /* ---------- the card page ---------- */
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_9' } })); const st = fakeStripe(OK);
    assert.deepStrictEqual(await P.portal(db, st, 'uMate', 'o1', opt()), { error: 'not-owner' }, 'owner only');
    assert.deepStrictEqual(await P.portal(db, fakeStripe(OK, { ready: false }), 'uOwner', 'o1', opt()), { error: 'stripe-not-set' });
    const r = await P.portal(db, st, 'uOwner', 'o1', opt());
    assert.deepStrictEqual(r, { url: 'https://billing.stripe.com/p/session/bps_1' }, 'returns the card page address');
    const ps = st.calls.find((c) => c.path === 'billing_portal/sessions').params;
    assert.deepStrictEqual(ps, { customer: 'cus_9', return_url: APP }, 'the card page comes back to the app');
    const db2 = mem(base()); const st2 = fakeStripe(OK);
    assert.deepStrictEqual(await P.portal(db2, st2, 'uOwner', 'o1', opt()), { error: 'no-customer' }, 'no customer yet: nothing to show');
    assert.strictEqual(st2.calls.length, 0);
  }

  /* ---------- #526 (Peter, Dec 24): the stored customer was made with Stripe's test key and the live key does not know it ---------- */
  {
    /* Stripe's own words, through the real client: a missing customer named in a request is a 400, or a 404 when it is in
       the address. The code resource_missing alone is not enough: a missing price has it too. */
    const gone = (id, status) => Object.assign(new Error('stripe ' + (status || 400) + ' on GET subscriptions: No such customer: \'' + id
      + '\'; a similar object exists in test mode, but a live mode key was used to make this request.'), { status: status || 400, stripeCode: 'resource_missing' });
    /* a live Stripe that only knows the customers it made; a page, a plan list or a card page for any other is refused */
    const liveStripe = (o) => {
      const st = pagesStripe(o); const call = { post: st.post, get: st.get }; const known = new Map(), byKey = new Map();
      const check = (id) => { if (id !== undefined && !known.has(id)) throw gone(id, o && o.status); };
      st.known = known; st.mode = 'live';
      st.get = async (p, params) => { if (p === 'subscriptions') { st.calls.push({ method: 'GET', path: p, params }); await null; check(params.customer); return { data: [] }; } return call.get(p, params); };
      st.post = async (p, params, idem) => {
        if (p === 'checkout/sessions') { check(params.customer); return call.post(p, params, idem); }
        st.calls.push({ method: 'POST', path: p, params, idem: idem || null }); await null;
        if (p === 'customers') { if (!byKey.has(idem)) { const id = 'cus_live' + (known.size + 1); byKey.set(idem, id); known.set(id, params); } return { id: byKey.get(idem) }; }
        if (p === 'billing_portal/sessions') { check(params.customer); return { url: 'https://billing.stripe.com/p/session/' + params.customer }; }
        throw new Error('unexpected POST ' + p);
      };
      return st;
    };
    const TEST = { customerId: 'cus_test', customerAt: NOW - 9 * D, subscriptionId: 'sub_test', status: 'canceled',
      checkout: { gen: 4, claimedAt: NOW - 60e3, expiresAt: NOW + 30 * 60e3, id: 'cs_test', url: 'https://checkout.stripe.com/c/pay/cs_test' } };
    const custs = (st) => st.calls.filter((c) => c.method === 'POST' && c.path === 'customers');
    const seed = () => mem(base({ 'billingPrivate/o1': TEST }));

    for (const status of [400, 404]) {
      const db = seed(); const st = liveStripe({ status });
      const r = await P.checkout(db, st, 'uOwner', 'o1', opt());
      assert.deepStrictEqual(r, { url: 'https://checkout.stripe.com/c/pay/cs_1' }, status + ': Subscribe opens the payment page (it said "didn\'t open" every time)');
      assert.strictEqual(custs(st).length, 1, 'one new customer');
      const cust = custs(st)[0];
      assert.ok(cust.idem && cust.idem !== 'siteplumb-customer-o1', 'with a new retry key: the first one would replay the old customer');
      assert.deepStrictEqual(cust.params, { email: 'owner@example.com', name: 'Hilltop Homes', metadata: { org: 'o1', uid: 'uOwner' } }, 'made like the first one');
      const priv = db.docs.get('billingPrivate/o1');
      assert.strictEqual(priv.customerId, 'cus_live1', 'the new customer is stored, so the webhook matches it');
      assert.strictEqual(priv.customerAt, NOW);
      assert.strictEqual(priv.subscriptionId, null, 'the old plan is no longer the company\'s');
      assert.strictEqual(priv.status, null);
      assert.strictEqual(priv.replacedCustomer, 'cus_test', 'the old id is kept for a look back');
      assert.strictEqual(priv.checkout.id, 'cs_1', 'the old payment page is replaced');
      assert.strictEqual(made(st)[0].params.customer, 'cus_live1');
      assert.strictEqual(made(st)[0].idem, 'siteplumb-checkout-o1-5', 'page keys keep counting up, so an old page is never replayed');
      assert.ok(!st.calls.some((c) => c.path === 'checkout/sessions/cs_test'), 'the old page is not asked about');
      st.calls.length = 0;
      assert.deepStrictEqual(await P.checkout(db, st, 'uOwner', 'o1', opt({ now: NOW + 60e3 })), r, 'Subscribe again: the same page');
      assert.strictEqual(custs(st).length, 0, 'and no third customer');
    }
    for (const status of [400, 404]) {
      const db = seed(); const st = liveStripe({ status });
      assert.deepStrictEqual(await P.portal(db, st, 'uOwner', 'o1', opt()), { url: 'https://billing.stripe.com/p/session/cus_live1' }, status + ': the card page opens');
      assert.strictEqual(custs(st).length, 1);
      assert.ok(custs(st)[0].idem && custs(st)[0].idem !== 'siteplumb-customer-o1', 'with a new retry key');
      const priv = db.docs.get('billingPrivate/o1');
      assert.strictEqual(priv.customerId, 'cus_live1');
      assert.strictEqual(priv.subscriptionId, null);
      assert.deepStrictEqual(priv.checkout, { gen: 4, claimedAt: null, expiresAt: null, id: null, url: null }, 'the old payment page is cleared; only the count stays');
      assert.strictEqual((await P.checkout(db, st, 'uOwner', 'o1', opt())).url, 'https://checkout.stripe.com/c/pay/cs_1', 'Subscribe after it makes a new page');
      assert.strictEqual(custs(st).length, 1, 'with the same new customer');
      assert.strictEqual(made(st)[0].idem, 'siteplumb-checkout-o1-5');
    }
    {
      /* no plan and no page stored yet: nothing is made up for them */
      const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_test' } })); const st = liveStripe();
      assert.ok((await P.portal(db, st, 'uOwner', 'o1', opt())).url);
      assert.ok(!db.docs.get('billingPrivate/o1').checkout, 'no page: none recorded');
    }
    {
      /* two screens at once: one new customer, and the second never clears the page the first just made */
      const db = seed(); const st = liveStripe();
      const [a, b, c] = await Promise.all([P.checkout(db, st, 'uOwner', 'o1', opt()), P.checkout(db, st, 'uOwner', 'o1', opt()), P.portal(db, st, 'uOwner', 'o1', opt())]);
      assert.ok(a.url && a.url === b.url, 'one payment page: ' + a.url + ' and ' + b.url);
      assert.ok(c.url, 'and the card page');
      assert.strictEqual(st.known.size, 1, 'Stripe made one customer');
      assert.strictEqual(Object.keys(st.pages).length, 1, 'and one payment page');
      assert.strictEqual(db.docs.get('billingPrivate/o1').checkout.url, a.url, 'which stays stored');
    }
    {
      /* a slow call finds the customer already replaced: it uses that one and leaves the new plan and page alone */
      const db = seed(); const st = liveStripe(); const get = st.get; let first = true;
      const now = { customerId: 'cus_live9', subscriptionId: 'sub_live', status: 'active' };
      st.known.set('cus_live9', {});
      st.get = async (p, params) => { if (p === 'subscriptions' && first) { first = false; db.docs.set('billingPrivate/o1', now); throw gone(params.customer); } return get(p, params); };
      assert.ok((await P.checkout(db, st, 'uOwner', 'o1', opt())).url);
      assert.strictEqual(db.docs.get('billingPrivate/o1').customerId, 'cus_live9');
      assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_live');
      assert.strictEqual(custs(st).length, 0, 'no stray customer is made');
    }
    {
      /* the plan list answers but the payment page is refused (a customer deleted in Stripe): the same recovery */
      const db = seed(); const st = liveStripe(); const get = st.get;
      st.get = async (p, params) => (p === 'subscriptions' && params.customer === 'cus_test' ? { data: [] } : get(p, params));
      assert.ok((await P.checkout(db, st, 'uOwner', 'o1', opt())).url, 'a deleted customer is not a dead end either');
      assert.strictEqual(db.docs.get('billingPrivate/o1').customerId, 'cus_live1');
    }
    /* every other failure is as loud as before, and changes nothing */
    const loud = [
      ['network', new Error('fetch failed'), /fetch failed/],
      ['auth', Object.assign(new Error('stripe 401 on GET subscriptions: Invalid API Key provided'), { status: 401 }), /401/],
      ['server', Object.assign(new Error('stripe 500 on GET subscriptions: No such customer'), { status: 500, stripeCode: null }), /500/],
      ['price', Object.assign(new Error('stripe 400 on POST checkout/sessions: No such price: \'price_std\''), { status: 400, stripeCode: 'resource_missing' }), /No such price/],
      ['bare 404', Object.assign(new Error('stripe 404 on GET subscriptions: no message'), { status: 404, stripeCode: null }), /404/],
      /* the server went back to the test key by mistake: a paying builder's live customer must never be replaced */
      ['live customer, test key', Object.assign(new Error('stripe 400 on GET subscriptions: No such customer: \'cus_test\'; a similar object exists in live mode, but a test mode key was used to make this request.'),
        { status: 400, stripeCode: 'resource_missing' }), /exists in live mode/],
    ];
    for (const [name, err, want] of loud) {
      const paths = name === 'price' ? ['POST checkout/sessions'] : ['GET subscriptions'];
      for (const at of paths) {
        const db = seed(); if (name === 'price') db.docs.set('billingPrivate/o1', { customerId: 'cus_test', subscriptionId: 'sub_test' });
        const st = fakeStripe(Object.assign({}, OK, { [at]: err }));
        await assert.rejects(P.checkout(db, st, 'uOwner', 'o1', opt()), want, name + ': Subscribe still fails out loud');
        assert.strictEqual(custs(st).length, 0, name + ': no new customer');
        assert.strictEqual(db.docs.get('billingPrivate/o1').customerId, 'cus_test', name + ': the stored customer stays');
        assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_test');
      }
      const db = seed(); const st = fakeStripe(Object.assign({}, OK, { 'POST billing_portal/sessions': err }));
      await assert.rejects(P.portal(db, st, 'uOwner', 'o1', opt()), want, name + ': the card page still fails out loud');
      assert.strictEqual(custs(st).length, 0);
      assert.deepStrictEqual(db.docs.get('billingPrivate/o1'), TEST, name + ': nothing is changed');
    }
    {
      /* a new customer Stripe also says is missing is a real failure, never a loop */
      const db = seed(); const st = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': gone('cus_1') }));
      await assert.rejects(P.checkout(db, st, 'uOwner', 'o1', opt()), /No such customer/);
      assert.strictEqual(custs(st).length, 1, 'tried once');
      /* and when the new customer can't be made, the old record is left for the next try */
      const db2 = seed(); const st2 = fakeStripe(Object.assign({}, OK, { 'GET subscriptions': gone('cus_test'), 'POST customers': new Error('stripe 503') }));
      await assert.rejects(P.checkout(db2, st2, 'uOwner', 'o1', opt()), /503/);
      assert.deepStrictEqual(db2.docs.get('billingPrivate/o1'), TEST);
    }
    {
      /* the real client carries Stripe's code and words through to the recovery */
      const sent = [];
      const reply = (status, j) => ({ ok: status < 300, status, json: async () => j });
      const st = S.makeStripe({ key: 'sk_live_x', fetch: async (url, init) => {
        sent.push([url, init]); const u = decodeURIComponent(url + ' ' + (init.body || ''));
        if (/cus_test/.test(u)) return reply(400, { error: { type: 'invalid_request_error', code: 'resource_missing', param: 'customer', message: 'No such customer: \'cus_test\'; a similar object exists in test mode, but a live mode key was used to make this request.' } });
        if (/v1\/customers/.test(u)) return reply(200, { id: 'cus_live1' });
        return reply(200, { url: 'https://billing.stripe.com/p/session/x' });
      } });
      const db = seed();
      assert.deepStrictEqual(await P.portal(db, st, 'uOwner', 'o1', opt()), { url: 'https://billing.stripe.com/p/session/x' });
      assert.strictEqual(sent.length, 3, 'refused, a new customer, then the card page');
    }
  }

  /* ---------- deleting the owner's account ends the plan ---------- */
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed', paidThrough: NOW + 9 * D }, 'billing/o2': { state: 'free' }, 'billing/o3': { state: 'pastDue' }, 'billing/o4': { state: 'ended' } }));
    assert.strictEqual(await P.planOwned(db, ['o1']), true, 'subscribed: the delete sheet says the plan ends');
    assert.strictEqual(await P.planOwned(db, ['o3']), true, 'payment failing still has a plan');
    assert.strictEqual(await P.planOwned(db, ['o2', 'o4']), false, 'free or ended: no line');
    assert.strictEqual(await P.planOwned(db, []), false);
    db.docs.set('billing/o5', { state: 'founding', cancelAt: NOW + 5 * D });
    assert.strictEqual(await P.planOwned(db, ['o5']), true, 'cancelled but still running: the plan ends now');
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed', cancelAt: null }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    const st = fakeStripe({ 'GET subscriptions': { data: [{ id: 'sub_a', status: 'active' }, { id: 'sub_b', status: 'canceled' }, { id: 'sub_c', status: 'past_due' }] } });
    const r = await P.cancelPlans(db, st, ['o1'], opt());
    assert.deepStrictEqual(r.cancelled, ['sub_a', 'sub_c'], 'every running plan is ended, not the old ones');
    const dels = st.calls.filter((c) => c.method === 'DELETE');
    assert.deepStrictEqual(dels.map((c) => c.path), ['subscriptions/sub_a', 'subscriptions/sub_c']);
    assert.deepStrictEqual(dels[0].params, { invoice_now: false, prorate: false }, 'ended now, with no refund and no last bill (Agency item 11)');
    assert.strictEqual(db.docs.get('billing/o1').state, 'ended', 'the company record says ended');
    assert.strictEqual(db.docs.get('billing/o1').endedAt, NOW);
    assert.strictEqual(db.docs.get('billingPrivate/o1').endedOnDelete, NOW);
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'free' } })); const st = fakeStripe(OK, { ready: false });
    assert.deepStrictEqual(await P.cancelPlans(db, st, ['o1'], opt()), { cancelled: [] }, 'no customer: nothing to end, even with no key');
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_9' } }));
    await assert.rejects(P.cancelPlans(db, fakeStripe(OK, { ready: false }), ['o1'], opt()), /stripe-not-set/, 'a plan with no key to end it is a failure, not a silent skip');
    const st = fakeStripe({ 'GET subscriptions': { data: [{ id: 'sub_a', status: 'active' }, { id: 'sub_c', status: 'active' }] },
      'DELETE subscriptions/sub_a': new Error('stripe 500') });
    await assert.rejects(P.cancelPlans(db, st, ['o1'], opt()), /sub_a/, 'a plan Stripe wouldn\'t end is reported');
    assert.ok(st.calls.some((c) => c.path === 'subscriptions/sub_c'), 'the others are still ended');
  }

  /* ---------- deleteAccount uses it: the sheet's line, and the plan ends before the account goes ---------- */
  {
    const order = [];
    const q = (docs) => ({ get: async () => ({ docs: docs || [] }) });
    const fdb = { collection: (n) => ({ where: () => q([]), doc: () => ({ get: async () => ({ exists: false }), delete: async () => {} }) }),
      collectionGroup: () => ({ where: () => q([]) }) };
    const auth = { deleteUser: async () => { order.push('auth'); } };
    const plans = { preview: async (uid) => uid === 'uOwner', cancel: async () => { order.push('plan'); } };
    const pv = await deleteAccount(fdb, auth, {}, 'uOwner', false, '', () => {}, { plans });
    assert.strictEqual(pv.preview.plan, true, 'the preview says the owner has a plan');
    const pv2 = await deleteAccount(fdb, auth, {}, 'uOther', false, '', () => {}, { plans });
    assert.strictEqual(pv2.preview.plan, false);
    const pv3 = await deleteAccount(fdb, auth, {}, 'uOwner', false, '', () => {}, {});
    assert.ok(!pv3.preview.plan, 'no hook, no line (as before)');
    await deleteAccount(fdb, auth, {}, 'uOwner', true, '', () => {}, { plans });
    assert.deepStrictEqual(order, ['plan', 'auth'], 'the plan ends before the account is deleted');
    const logged = [];
    const r = await deleteAccount(fdb, auth, {}, 'uOwner', true, '', (e) => logged.push(e), { plans: { preview: async () => true, cancel: async () => { throw new Error('stripe-not-set'); } } });
    assert.ok(r.ok && (r.cleanupFailed || []).indexOf('billing plan') >= 0, 'a plan that couldn\'t be ended is reported, and the account is still deleted');
    assert.ok(logged.some((e) => e.step === 'billing plan'), 'and logged as an error, so it can be ended by hand in Stripe');
    const pv4 = await deleteAccount(fdb, auth, {}, 'uOwner', false, '', () => {}, { plans: { preview: async () => { throw new Error('x'); } } });
    assert.strictEqual(pv4.preview.plan, false, 'a lookup failure never blocks the preview');
  }

  /* ---------- wiring ---------- */
  {
    const idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
    assert.ok(/exports\.billingCheckout\s*=\s*onRequest/.test(idx), 'index.js serves billingCheckout');
    assert.ok(/exports\.billingPortal\s*=\s*onRequest/.test(idx), 'index.js serves billingPortal');
    assert.ok(/plans:\s*billingPlansFor\(/.test(idx), 'deleteAccount gets the plan hook');
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'deploy-functions.yml'), 'utf8');
    assert.ok(/^\s*STRIPE_SECRET_KEY=\$\{\{ secrets\.STRIPE_SECRET_KEY \}\}\s*$/m.test(wf), 'the deploy writes the Stripe key from a repo secret');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), ['firebase-admin', 'firebase-functions'], 'no new package: Stripe is reached with fetch');
  }

  console.log('billingPay: all checks passed (Stripe client, checkout, card page, plan ends on account delete, wiring)');
})().catch((e) => { console.error('billingPay: FAIL ' + (e && e.stack || e)); process.exit(1); });
