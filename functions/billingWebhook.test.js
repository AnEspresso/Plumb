'use strict';
/* Billing PR 5 (Peter, Dec 13 2026: "Start webhook PR"): Stripe's notices set the company's plan state.
   Stripe is faked here: no key, no network. The endpoint checks Stripe's signature with STRIPE_WEBHOOK_SECRET
   (a repo secret, main-only deploy); with no secret it answers 503 and changes nothing.
   Each notice is handled once (stripeEvents/{id}); the subscription is re-read from Stripe, so notices that
   arrive out of order still leave the latest state. */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const W = require('./lib/stripeWebhook');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p),
    set: async (v, o) => { docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, JSON.parse(JSON.stringify(v))) : JSON.parse(JSON.stringify(v))); log.push(['set', p]); } });
  /* a plain transaction (one caller at a time here), for the Subscribe call in the Item 18 checks */
  const runTransaction = async (fn) => fn({ get: async (r) => r.get(), set: (r, v, o) => { r.set(v, o); } });
  return { docs, log, doc: (p) => ref(p), runTransaction };
}
function fakeStripe(subs, opt) {
  const calls = [];
  const o = opt || {};
  const copy = (v) => JSON.parse(JSON.stringify(v));
  return { calls, ready: o.ready !== false, mode: 'test',
    get: async (p, params) => {
      calls.push(p);
      if (p === 'subscriptions') return { data: Object.values(subs).filter((s) => s.customer === (params || {}).customer).map(copy) };   /* the customer's plans */
      if (p.indexOf('invoices/') === 0) { const inv = (o.invoices || {})[p.slice(9)]; if (!inv) { const e = new Error('stripe 404'); e.status = 404; throw e; } return copy(inv); }
      const id = p.replace(/^subscriptions\//, ''); if (!subs[id]) { const e = new Error('stripe 404'); e.status = 404; throw e; } return copy(subs[id]);
    },
    /* only the second-plan safety net (MB2) posts or deletes, and only when a test lets it */
    post: async (p, params, idem) => { if (!o.money) throw new Error('no posts from the webhook'); calls.push('POST ' + p); (o.posted || []).push({ path: p, params, idem }); return { id: 're_1', amount: (params && params.amount) || 9900, status: 'succeeded' }; },
    del: async (p, params) => { if (!o.money) throw new Error('no deletes from the webhook'); calls.push('DELETE ' + p); const id = p.replace(/^subscriptions\//, ''); if (subs[id]) subs[id].status = 'canceled'; (o.deleted || []).push({ path: p, params }); return { id, status: 'canceled' }; } };
}
const NOW = Date.parse('2027-03-01T12:00:00Z'), S = 1000, D = 864e5;
const T = (ms) => Math.floor(ms / S);
const sub = (o) => Object.assign({ id: 'sub_1', object: 'subscription', customer: 'cus_1', status: 'active', metadata: { org: 'o1' },
  current_period_end: T(NOW + 30 * D), cancel_at: null, cancel_at_period_end: false,
  items: { data: [{ price: { id: 'price_std' }, current_period_end: T(NOW + 30 * D) }] } }, o || {});
const base = (extra) => Object.assign({ 'orgs/o1': { owner: 'uOwner' }, 'billing/o1': { state: 'free', housesStarted: 2, firstHouse: 'h1' },
  'billingPrivate/o1': { customerId: 'cus_1' } }, extra || {});
let n = 0;
const ev = (type, obj, o) => Object.assign({ id: 'evt_' + (++n), type, created: T(NOW), livemode: false, data: { object: obj } }, o || {});
const opt = { now: NOW };

(async () => {
  /* ---------- the signature ---------- */
  const secret = 'whsec_x';
  const raw = Buffer.from(JSON.stringify({ id: 'evt_sig', type: 'invoice.paid', data: { object: {} } }));
  const sign = (t, body, s) => crypto.createHmac('sha256', s || secret).update(t + '.' + body.toString('utf8')).digest('hex');
  const t0 = T(NOW);
  assert.strictEqual(W.verify(raw, 't=' + t0 + ',v1=' + sign(t0, raw), secret, t0).id, 'evt_sig', 'a good signature gives the notice');
  assert.strictEqual(W.verify(raw, 't=' + t0 + ',v1=deadbeef,v1=' + sign(t0, raw), secret, t0).id, 'evt_sig', 'any one matching v1 is enough (Stripe sends two while a secret rolls)');
  assert.strictEqual(W.verify(raw, 't=' + t0 + ',v1=' + sign(t0, raw, 'whsec_other'), secret, t0), null, 'a wrong secret is refused');
  assert.strictEqual(W.verify(Buffer.from(raw.toString().replace('invoice.paid', 'invoice.paix')), 't=' + t0 + ',v1=' + sign(t0, raw), secret, t0), null, 'a changed body is refused');
  assert.strictEqual(W.verify(raw, 't=' + (t0 - 301) + ',v1=' + sign(t0 - 301, raw), secret, t0), null, 'older than 5 minutes is refused (replay)');
  assert.strictEqual(W.verify(raw, 't=' + (t0 + 301) + ',v1=' + sign(t0 + 301, raw), secret, t0), null, 'from the future is refused');
  assert.strictEqual(W.verify(raw, '', secret, t0), null, 'no header is refused');
  assert.strictEqual(W.verify(raw, 't=' + t0 + ',v0=' + sign(t0, raw), secret, t0), null, 'only v1 counts');
  assert.strictEqual(W.verify(raw, 't=' + t0 + ',v1=' + sign(t0, raw), '', t0), null, 'no secret: nothing is trusted');
  assert.strictEqual(W.verify(undefined, 't=' + t0 + ',v1=' + sign(t0, raw), secret, t0), null, 'no body is refused');
  assert.strictEqual(W.verify(Buffer.from('not json'), 't=' + t0 + ',v1=' + sign(t0, Buffer.from('not json')), secret, t0), null, 'a signed body that isn\'t JSON is refused');

  /* ---------- paying: checkout finished, plan starts ---------- */
  {
    const db = mem(base()); const st = fakeStripe({ sub_1: sub() });
    const r = await W.handle(db, st, ev('checkout.session.completed', { object: 'checkout.session', mode: 'subscription', customer: 'cus_1', subscription: 'sub_1', client_reference_id: 'o1', metadata: { org: 'o1' } }), opt);
    assert.deepStrictEqual([r.org, r.state], ['o1', 'subscribed'], 'checkout done: the company is subscribed');
    const b = db.docs.get('billing/o1');
    assert.strictEqual(b.state, 'subscribed');
    assert.strictEqual(b.paidThrough, NOW + 30 * D - ((NOW + 30 * D) % S), 'paid through the end of the period, in ms');
    assert.strictEqual(b.cancelAt, null, 'not cancelled');
    assert.strictEqual(b.housesStarted, 2, 'the house count is left alone');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_1', 'the plan id is kept server-only');
    assert.ok(!b.subscriptionId && !b.customerId, 'never in the record the app reads');
    assert.strictEqual(st.calls[0], 'subscriptions/sub_1', 'the plan is read fresh from Stripe');
    assert.deepStrictEqual(st.calls.slice(1), ['subscriptions'], 'and the company\'s other plans are looked at once (no second running plan)');
    assert.ok(db.docs.get('stripeEvents/' + 'evt_' + n), 'the notice is recorded');
  }
  {
    const db = mem(base()); const st = fakeStripe({ sub_1: sub() });
    const e = ev('customer.subscription.created', sub());
    await W.handle(db, st, e, opt);
    db.docs.set('billing/o1', Object.assign(db.docs.get('billing/o1'), { state: 'pastDue' }));
    const again = await W.handle(db, st, e, opt);
    assert.strictEqual(again.skipped, 'duplicate', 'the same notice twice is handled once');
    assert.strictEqual(db.docs.get('billing/o1').state, 'pastDue', 'and changes nothing the second time');
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'free', foundingStripePrice: 'price_found', foundingPrice: '$79', foundingEnds: NOW + 300 * D } }));
    const s = sub({ items: { data: [{ price: { id: 'price_found' } }] } });
    await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(db.docs.get('billing/o1').state, 'founding', 'the founding price makes it a founding plan');
    assert.strictEqual(db.docs.get('billing/o1').foundingPrice, '$79', 'the shown founding price is left alone');
  }
  {
    const db = mem(base()); const s = sub({ current_period_end: undefined });
    await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(db.docs.get('billing/o1').paidThrough, (T(NOW + 30 * D)) * S, 'newer Stripe versions put the period end on the item');
  }

  /* ---------- the card fails, then works again ---------- */
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1' } }));
    const st = fakeStripe({ sub_1: sub({ status: 'past_due' }) });
    const r = await W.handle(db, st, ev('invoice.payment_failed', { object: 'invoice', customer: 'cus_1', subscription: 'sub_1' }), opt);
    assert.strictEqual(r.state, 'pastDue', 'a failed payment: payment failing (houses stay open while Stripe retries)');
    assert.strictEqual(db.docs.get('billing/o1').state, 'pastDue');
    st.calls.length = 0;
    const st2 = fakeStripe({ sub_1: sub() });
    await W.handle(db, st2, ev('invoice.paid', { object: 'invoice', customer: 'cus_1', parent: { subscription_details: { subscription: 'sub_1' } } }), opt);
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', 'paid again: back to subscribed (newer invoice shape)');
  }

  /* ---------- cancel at period end, then ended ---------- */
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1' } }));
    const s = sub({ cancel_at_period_end: true });
    await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.updated', s), opt);
    const b = db.docs.get('billing/o1');
    assert.strictEqual(b.state, 'subscribed', 'cancelled but still paid for: still open');
    assert.strictEqual(b.cancelAt, b.paidThrough, 'ends at the end of what was paid');
    const s2 = sub({ cancel_at: T(NOW + 9 * D), cancel_at_period_end: false });
    await W.handle(db, fakeStripe({ sub_1: s2 }), ev('customer.subscription.updated', s2), opt);
    assert.strictEqual(db.docs.get('billing/o1').cancelAt, T(NOW + 9 * D) * S, 'a set cancel date');
    const s3 = sub();
    await W.handle(db, fakeStripe({ sub_1: s3 }), ev('customer.subscription.updated', s3), opt);
    assert.strictEqual(db.docs.get('billing/o1').cancelAt, null, 'un-cancelled: the date goes away');
    const s4 = sub({ status: 'canceled' });
    const r = await W.handle(db, fakeStripe({ sub_1: s4 }), ev('customer.subscription.deleted', s4), opt);
    assert.strictEqual(r.state, 'ended', 'the plan ended');
    assert.strictEqual(db.docs.get('billing/o1').state, 'ended', 'all but the first house go read-only (houseOpen)');
    assert.strictEqual(db.docs.get('billing/o1').endedAt, NOW);
  }
  for (const [status, want] of [['unpaid', 'ended'], ['paused', 'ended'], ['trialing', 'subscribed']]) {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1' } }));
    const s = sub({ status });
    await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.updated', s), opt);
    assert.strictEqual(db.docs.get('billing/o1').state, want, status + ' -> ' + want);
  }
  for (const status of ['incomplete', 'incomplete_expired']) {
    const db = mem(base()); const s = sub({ status });
    const r = await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.updated', s), opt);
    assert.strictEqual(db.docs.get('billing/o1').state, 'free', status + ': first payment never went through, nothing changes');
    assert.strictEqual(r.skipped, 'not-paid');
  }

  /* ---------- out of order and stale ---------- */
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1' } }));
    const old = sub({ status: 'past_due' });
    await W.handle(db, fakeStripe({ sub_1: sub() }), ev('customer.subscription.updated', old), opt);
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', 'a late "past due" notice: Stripe now says active, so active wins');
  }
  {
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_2' } }));
    const s = sub({ id: 'sub_1', status: 'canceled' });
    const r = await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.deleted', s), opt);
    assert.strictEqual(r.skipped, 'not-current', 'an old plan ending doesn\'t end the current one');
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed');
  }
  /* MB4 (audit Dec 16): Subscribe ends a first payment left waiting for days. That plan was never the company's (it never
     paid, so it was never stored), and its "ended" notice must not turn a free company, or a free pilot, into Plan ended. */
  for (const start of ['free', 'comp']) {
    const db = mem(base({ 'billing/o1': { state: start, housesStarted: 1, firstHouse: 'h1' }, 'billingPrivate/o1': { customerId: 'cus_1' } }));
    const s = sub({ id: 'sub_old', status: 'canceled' });
    const r = await W.handle(db, fakeStripe({ sub_old: s }), ev('customer.subscription.deleted', s), opt);
    assert.strictEqual(r.skipped, 'not-current', start + ': a plan that was never stored ending changes nothing');
    assert.strictEqual(db.docs.get('billing/o1').state, start, start + ': the company is not marked Plan ended');
    assert.ok(!db.docs.get('billing/o1').endedAt);
  }

  /* ---------- Item 18 (Peter, Dec 19): Subscribe ends an old unpaid plan; its ended notice keeps the company as it is ---------- */
  {
    const P = require('./lib/billingPay');
    /* one Stripe for both sides: Subscribe (billingPay) ends the plan and makes the page, the webhook reads the plans */
    const both = (subs, deleted) => {
      const st = fakeStripe(subs, { money: true, deleted });
      const get = st.get, post = st.post;
      st.get = async (p, params) => (/^checkout\/sessions\//.test(p) ? { id: p.split('/').pop(), status: 'open' } : get(p, params));
      st.post = async (p, params, idem) => (p === 'checkout/sessions' ? { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' } : post(p, params, idem));
      return st;
    };
    const SUB = { 'settings/billing': { mode: 'live', stripePrice: 'price_std' }, 'orgs/o1': { owner: 'uOwner', company: 'Hilltop Homes' } };
    const subscribe = (db, st) => P.checkout(db, st, 'uOwner', 'o1', { now: NOW, appUrl: 'https://siteplumb.com/app/' });
    for (const start of ['ended', 'free', 'comp']) {
      /* the old unpaid plan was the company's stored plan (Peter may have made it a free pilot since) */
      const deleted = [];
      const subs = { sub_u: sub({ id: 'sub_u', status: 'unpaid', created: T(NOW - 90 * D) }) };
      const db = mem(base(Object.assign({}, SUB, { 'billing/o1': { state: start, endedAt: start === 'ended' ? NOW - 30 * D : null, housesStarted: 2, firstHouse: 'h1' },
        'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_u', status: 'unpaid' } })));
      const st = both(subs, deleted);
      assert.ok((await subscribe(db, st)).url, start + ': Subscribe makes a page');
      assert.deepStrictEqual(deleted.map((d) => d.path), ['subscriptions/sub_u'], start + ': the old unpaid plan is ended');
      const r = await W.handle(db, st, ev('customer.subscription.deleted', subs.sub_u), opt);
      assert.strictEqual(r.skipped, 'not-current', start + ': its ended notice is not the company\'s plan any more');
      assert.strictEqual(db.docs.get('billing/o1').state, start, start + ': the company is left as it was (a free pilot is not turned into Plan ended)');
      assert.strictEqual(db.docs.get('billing/o1').endedAt, start === 'ended' ? NOW - 30 * D : null, start + ': the end date is not moved');
      /* the builder pays the new page: the new plan is the company's, and nothing is ended or refunded */
      subs.sub_n = sub({ id: 'sub_n', created: T(NOW) });
      await W.handle(db, st, ev('checkout.session.completed', { object: 'checkout.session', mode: 'subscription', customer: 'cus_1', subscription: 'sub_n', metadata: { org: 'o1' } }), opt);
      assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', start + ': paid: subscribed');
      assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_n');
      assert.strictEqual(deleted.length, 1, start + ': the new plan is not taken for a second plan');
      assert.ok(![...db.docs.keys()].some((k) => k.indexOf('billingFlags/') === 0), start + ': no flag for Peter');
      /* Stripe sends the old plan's ended notice again, late: the new plan stays */
      await W.handle(db, st, ev('customer.subscription.updated', subs.sub_u), opt);
      assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', start + ': a late notice for the old plan never ends the new one');
      assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_n');
    }
  }

  /* ---------- MB2 (audit Dec 16): a second running plan for one company is ended and refunded ---------- */
  {
    const posted = [], deleted = [];
    const A = sub({ id: 'sub_A', created: T(NOW - 9 * D) });
    const B = sub({ id: 'sub_B', created: T(NOW), latest_invoice: 'in_B' });
    const subs = { sub_A: A, sub_B: B };
    const invoices = { in_B: { id: 'in_B', status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: 'pi_B', subscription: 'sub_B' } };
    const db = mem(base({ 'billing/o1': { state: 'subscribed', paidThrough: NOW + 21 * D }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_A' } }));
    const st = fakeStripe(subs, { money: true, invoices, posted, deleted });
    const r = await W.handle(db, st, ev('customer.subscription.created', B), opt);
    assert.deepStrictEqual(deleted.map((d) => d.path), ['subscriptions/sub_B'], 'the second plan is ended at once');
    assert.deepStrictEqual(deleted[0].params, { invoice_now: false, prorate: false }, 'with no last bill');
    const refunds = posted.filter((x) => x.path === 'refunds');
    assert.strictEqual(refunds.length, 1, 'its first payment is refunded');
    assert.strictEqual(refunds[0].params.payment_intent, 'pi_B', 'the second plan\'s payment, in full (no amount means all of it)');
    assert.ok(!refunds[0].params.amount, 'in full');
    assert.strictEqual(refunds[0].idem, 'siteplumb-refund-in_B', 'one refund per bill, even when Stripe sends the notice again');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_A', 'the stored plan stays the first one (it became sub_B before)');
    const b = db.docs.get('billing/o1');
    assert.strictEqual(b.state, 'subscribed', 'the company stays subscribed');
    assert.strictEqual(b.paidThrough, NOW + 21 * D, 'on the first plan\'s dates');
    const flags = [...db.docs.keys()].filter((k) => k.indexOf('billingFlags/') === 0).map((k) => db.docs.get(k));
    assert.strictEqual(flags.length, 1, 'Peter gets one flag');
    assert.deepStrictEqual([flags[0].org, flags[0].kind, flags[0].kept, flags[0].ended, flags[0].status], ['o1', 'second-plan', 'sub_A', 'sub_B', 'open']);
    assert.deepStrictEqual([flags[0].refund.amount, flags[0].refund.currency, flags[0].refund.invoice], [9900, 'usd', 'in_B'], 'with what was refunded');
    assert.strictEqual(r.skipped, 'second-plan', 'the notice is recorded as a second plan');
    /* Stripe's next notices for the ended plan change nothing */
    const r2 = await W.handle(db, st, ev('customer.subscription.deleted', subs.sub_B), opt);
    assert.strictEqual(r2.skipped, 'not-current', 'the ended second plan doesn\'t end the company');
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed');
    assert.strictEqual(posted.filter((x) => x.path === 'refunds').length, 1, 'and is not refunded twice');
    /* the first plan keeps working as before */
    await W.handle(db, st, ev('invoice.paid', { object: 'invoice', customer: 'cus_1', subscription: 'sub_A' }), opt);
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_A');
    assert.strictEqual(deleted.length, 1, 'the first plan is never ended');
  }
  {
    /* both pages paid before any notice arrived: whichever notice comes first, the older plan is kept */
    for (const first of ['sub_A', 'sub_B']) {
      const posted = [], deleted = [];
      const subs = { sub_A: sub({ id: 'sub_A', created: T(NOW - 60), latest_invoice: 'in_A' }), sub_B: sub({ id: 'sub_B', created: T(NOW), latest_invoice: 'in_B' }) };
      const invoices = { in_A: { id: 'in_A', status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: 'pi_A' }, in_B: { id: 'in_B', status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: 'pi_B' } };
      const db = mem(base()); const st = fakeStripe(subs, { money: true, invoices, posted, deleted });
      const other = first === 'sub_A' ? 'sub_B' : 'sub_A';
      await W.handle(db, st, ev('checkout.session.completed', { object: 'checkout.session', mode: 'subscription', customer: 'cus_1', subscription: first, metadata: { org: 'o1' } }), opt);
      await W.handle(db, st, ev('checkout.session.completed', { object: 'checkout.session', mode: 'subscription', customer: 'cus_1', subscription: other, metadata: { org: 'o1' } }), opt);
      assert.deepStrictEqual(deleted.map((d) => d.path), ['subscriptions/sub_B'], first + ' first: the newer plan is ended');
      assert.deepStrictEqual(posted.filter((x) => x.path === 'refunds').map((x) => x.params.payment_intent), ['pi_B'], first + ' first: and refunded');
      assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_A', first + ' first: the older plan is stored');
      assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed');
    }
  }
  {
    /* Stripe fails on the cancel: the notice is not recorded, Stripe sends it again, and the job finishes with one refund */
    const posted = [], deleted = [];
    const subs = { sub_A: sub({ id: 'sub_A', created: T(NOW - 9 * D) }), sub_B: sub({ id: 'sub_B', created: T(NOW), latest_invoice: 'in_B' }) };
    const invoices = { in_B: { id: 'in_B', status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: 'pi_B' } };
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_A' } }));
    const st = fakeStripe(subs, { money: true, invoices, posted, deleted }); const del = st.del; let down = true;
    st.del = (p, params) => { if (down) { down = false; return Promise.reject(new Error('stripe 500')); } return del(p, params); };
    const e = ev('customer.subscription.created', subs.sub_B);
    await assert.rejects(W.handle(db, st, e, opt), /stripe 500/, 'a Stripe failure throws, so Stripe sends the notice again');
    assert.strictEqual(db.docs.get('billingFlags/o1_plan_sub_B').status, 'open', 'Peter already has the flag');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_A');
    await W.handle(db, st, e, opt);
    assert.deepStrictEqual(deleted.map((d) => d.path), ['subscriptions/sub_B'], 'the second try ends the plan');
    const keys = posted.filter((x) => x.path === 'refunds').map((x) => x.idem);
    assert.deepStrictEqual(keys, ['siteplumb-refund-in_B', 'siteplumb-refund-in_B'], 'the refund is asked with the same key, so Stripe makes one');
    assert.strictEqual(db.docs.get('billingFlags/o1_plan_sub_B').refund.amount, 9900);
  }
  {
    /* a paid bill with no payment to refund against: ended, and the flag says Peter refunds it */
    const posted = [], deleted = [];
    const subs = { sub_A: sub({ id: 'sub_A', created: T(NOW - 9 * D) }), sub_B: sub({ id: 'sub_B', created: T(NOW), latest_invoice: 'in_B' }) };
    const invoices = { in_B: { id: 'in_B', status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: null } };
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_A' } }));
    await W.handle(db, fakeStripe(subs, { money: true, invoices, posted, deleted }), ev('customer.subscription.created', subs.sub_B), opt);
    assert.strictEqual(deleted.length, 1, 'still ended');
    assert.deepStrictEqual(db.docs.get('billingFlags/o1_plan_sub_B').refund, { byHand: true, amount: 9900, currency: 'usd', invoice: 'in_B' }, 'the flag says to refund it by hand');
  }
  {
    /* a plan that ended, then a new one: a real new plan, nothing is ended or refunded */
    const posted = [], deleted = [];
    const subs = { sub_A: sub({ id: 'sub_A', status: 'canceled', created: T(NOW - 90 * D) }), sub_B: sub({ id: 'sub_B', created: T(NOW) }) };
    const db = mem(base({ 'billing/o1': { state: 'ended' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_A' } }));
    await W.handle(db, fakeStripe(subs, { money: true, posted, deleted }), ev('customer.subscription.created', subs.sub_B), opt);
    assert.strictEqual(deleted.length + posted.length, 0, 'subscribing again after a plan ended is not a second plan');
    assert.strictEqual(db.docs.get('billingPrivate/o1').subscriptionId, 'sub_B');
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed');
  }
  {
    /* a second plan whose first bill is still unpaid: the bill is voided, not refunded */
    const posted = [], deleted = [];
    const subs = { sub_A: sub({ id: 'sub_A', created: T(NOW - 9 * D) }), sub_B: sub({ id: 'sub_B', status: 'past_due', created: T(NOW), latest_invoice: 'in_B' }) };
    const invoices = { in_B: { id: 'in_B', status: 'open', amount_paid: 0, amount_due: 9900, currency: 'usd', payment_intent: 'pi_B' } };
    const db = mem(base({ 'billing/o1': { state: 'subscribed' }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_A' } }));
    await W.handle(db, fakeStripe(subs, { money: true, invoices, posted, deleted }), ev('invoice.payment_failed', { object: 'invoice', customer: 'cus_1', subscription: 'sub_B' }), opt);
    assert.deepStrictEqual(deleted.map((d) => d.path), ['subscriptions/sub_B'], 'the second plan is ended');
    assert.deepStrictEqual(posted.map((x) => x.path), ['invoices/in_B/void'], 'its unpaid bill is voided so Stripe stops asking for it');
    assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', 'the company is not marked as payment failing');
  }

  /* ---------- notices that don't belong ---------- */
  {
    const db = mem(base({ 'billingPrivate/o1': { customerId: 'cus_other' } }));
    const s = sub();
    const r = await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(r.skipped, 'customer-mismatch', 'a plan naming a company that isn\'t its customer is refused');
    assert.strictEqual(db.docs.get('billing/o1').state, 'free');
  }
  {
    const db = mem(base()); const s = sub({ metadata: {} });
    const r = await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(r.skipped, 'no-company', 'a plan with no company is left alone');
  }
  {
    const db = mem(base()); const s = sub({ metadata: { org: 'o1/../x' } });
    const r = await W.handle(db, fakeStripe({ sub_1: s }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(r.skipped, 'no-company', 'a company id that isn\'t an id is refused');
  }
  {
    const db = mem(base());
    const r = await W.handle(db, fakeStripe({}), ev('customer.created', { object: 'customer', id: 'cus_1' }), opt);
    assert.strictEqual(r.skipped, 'ignored-type', 'other notices are ignored');
    const r2 = await W.handle(db, fakeStripe({}), ev('checkout.session.completed', { object: 'checkout.session', mode: 'payment', customer: 'cus_1' }), opt);
    assert.strictEqual(r2.skipped, 'not-subscription', 'a one-off payment isn\'t a plan');
    const r3 = await W.handle(db, fakeStripe({}), ev('invoice.paid', { object: 'invoice', customer: 'cus_1' }), opt);
    assert.strictEqual(r3.skipped, 'no-subscription', 'an invoice with no plan');
    assert.strictEqual(db.docs.get('billing/o1').state, 'free');
  }
  {
    const db = mem(base()); const s = sub();
    const r = await W.handle(db, fakeStripe({ sub_1: s }, { ready: false }), ev('customer.subscription.created', s), opt);
    assert.strictEqual(r.state, 'subscribed', 'with no API key, a plan notice still uses the plan it carries');
    await assert.rejects(W.handle(mem(base()), fakeStripe({}, { ready: false }), ev('invoice.paid', { object: 'invoice', customer: 'cus_1', subscription: 'sub_1' }), opt),
      /stripe-not-set/, 'an invoice notice with no key to read the plan fails, so Stripe sends it again');
  }
  {
    const db = mem(base());
    await assert.rejects(W.handle(db, fakeStripe({}), ev('invoice.paid', { object: 'invoice', customer: 'cus_1', subscription: 'sub_gone' }), opt), /404/, 'a Stripe failure throws (Stripe retries)');
    assert.strictEqual([...db.docs.keys()].filter((k) => k.indexOf('stripeEvents/') === 0).length, 0, 'and isn\'t recorded, so the retry is handled');
  }

  /* ---------- wiring ---------- */
  {
    const idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
    assert.ok(/exports\.billingStripeWebhook\s*=\s*onRequest/.test(idx), 'index.js serves billingStripeWebhook');
    assert.ok(/STRIPE_WEBHOOK_SECRET/.test(idx) && /rawBody/.test(idx), 'it checks the signature on the raw body');
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'deploy-functions.yml'), 'utf8');
    assert.ok(/^\s*STRIPE_WEBHOOK_SECRET=\$\{\{ secrets\.STRIPE_WEBHOOK_SECRET \}\}\s*$/m.test(wf), 'the deploy writes the webhook secret from a repo secret');
  }

  console.log('billingWebhook: all checks passed (signature, paying, failing, cancel, out of order, foreign notices, wiring)');
})().catch((e) => { console.error('billingWebhook: FAIL ' + (e && e.stack || e)); process.exit(1); });
