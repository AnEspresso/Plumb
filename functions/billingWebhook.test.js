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
const memQuery = require('./memQuery');

/* runTransaction behaves like Firestore's (as in billingPay.test.js): what it read is checked at commit, and the whole
   function runs again when any of it was written meanwhile, so two notices at the same moment really race here. */
function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = []; const ver = new Map();
  const put = (p, v, o) => { const c = JSON.parse(JSON.stringify(v)); docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, c) : c); ver.set(p, (ver.get(p) || 0) + 1); log.push(['set', p]); };
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p), set: async (v, o) => put(p, v, o) });
  const runTransaction = async (fn) => {
    for (let i = 0; i < 5; i++) {
      const reads = new Map(), writes = [];
      const tx = { get: async (r) => { if (writes.length) throw new Error('a transaction reads before it writes'); reads.set(r.path, ver.get(r.path) || 0); const s = snap(r.path), d = s.data(); await null; return Object.assign(s, { data: () => d }); },
        set: (r, v, o) => { writes.push([r.path, v, o]); return tx; } };
      const out = await fn(tx);
      if ([...reads].every(([p, v]) => (ver.get(p) || 0) === v)) { for (const [p, v, o] of writes) put(p, v, o); return out; }
    }
    throw new Error('transaction contention');
  };
  return { docs, log, doc: (p) => ref(p), collection: memQuery(docs, snap, ref), runTransaction };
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
      if (p.indexOf('charges/') === 0) { const ch = (o.charges || {})[p.slice(8)]; if (!ch) { const e = new Error('stripe 404'); e.status = 404; throw e; } return copy(ch); }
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

  /* ---------- two notices at the same moment: an older read of Stripe never undoes a newer one ---------- */
  {
    const PLAN = { 'billing/o1': { state: 'subscribed', housesStarted: 2 }, 'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1', status: 'active' } };
    const planEv = (type, s) => ev('customer.subscription.' + type, s);
    const invoiceEv = (id) => ev('invoice.paid', { object: 'invoice', customer: 'cus_1', subscription: id });   /* names no company */
    const doneList = (db) => [...db.docs.keys()].filter((k) => k.indexOf('stripeEvents/') === 0).length;
    /* stop the next notice that asks Stripe for `path` just after Stripe has answered, so what it read is getting old */
    const hold = (st, path) => {
      const real = st.get, h = {}; let used = false, reached;
      const gate = new Promise((r) => { h.go = r; }), there = new Promise((r) => { reached = r; });
      st.get = async (...x) => { const v = await real(...x); if (!used && x[0] === path) { used = true; reached(); await gate; } return v; };
      h.stopped = (p) => Promise.race([there, p.then(() => { throw new Error('the notice never asked Stripe for ' + path); })]);
      return h;
    };
    const during = async (st, path, start, meanwhile) => { const h = hold(st, path), p = start(); await h.stopped(p); await meanwhile(); h.go(); return p; };

    /* the plan is canceled while the first notice holds an "active" answer. The second notice's clock is ahead, in the same
       millisecond, or behind (two servers never agree exactly): the plan stays ended every time. */
    for (const [clock, later] of [['later', 5], ['the same millisecond', 0], ['a clock behind', -5]]) {
      for (const [kind, first] of [['a plan notice', () => planEv('updated', sub())], ['an invoice', () => invoiceEv('sub_1')]]) {
        for (const path of ['subscriptions/sub_1', 'subscriptions']) {
          const why = kind + ', stopped at ' + path + ', ' + clock + ': ';
          const subs = { sub_1: sub() }, db = mem(base(PLAN)), st = fakeStripe(subs);
          const r = await during(st, path, () => W.handle(db, st, first(), { now: NOW }), async () => {
            subs.sub_1.status = 'canceled';
            assert.strictEqual((await W.handle(db, st, planEv('deleted', subs.sub_1), { now: NOW + later })).state, 'ended', why + 'the newer notice ends the plan');
          });
          assert.strictEqual(db.docs.get('billing/o1').state, 'ended', why + 'the plan stays ended');
          assert.strictEqual(db.docs.get('billingPrivate/o1').status, 'canceled', why + 'and the private record agrees');
          assert.strictEqual(r.state, 'ended', why + 'the first notice read Stripe again');
          assert.strictEqual(doneList(db), 2, why + 'both notices are done');
        }
      }
    }
    {
      /* paid and canceled before anything was stored: the ended notice changes nothing (MB4), and the older "active" read
         must not then start a plan that is already over, because no later notice would end it */
      const subs = { sub_1: sub() }, db = mem(base()), st = fakeStripe(subs);
      const r = await during(st, 'subscriptions/sub_1', () => W.handle(db, st, planEv('created', sub()), opt), async () => {
        subs.sub_1.status = 'canceled';
        assert.strictEqual((await W.handle(db, st, planEv('deleted', subs.sub_1), opt)).skipped, 'not-current');
      });
      assert.strictEqual(db.docs.get('billing/o1').state, 'free', 'a plan canceled before it was stored never opens the company');
      assert.ok(!db.docs.get('billingPrivate/o1').subscriptionId, 'and is not stored');
      assert.strictEqual(r.skipped, 'not-current');
    }
    {
      /* the other way round: an older "past due" never undoes a payment that went through */
      const subs = { sub_1: sub({ status: 'past_due' }) }, db = mem(base(PLAN)), st = fakeStripe(subs);
      await during(st, 'subscriptions/sub_1', () => W.handle(db, st, planEv('updated', sub()), opt), async () => {
        subs.sub_1.status = 'active';
        await W.handle(db, st, planEv('updated', subs.sub_1), opt);
      });
      assert.strictEqual(db.docs.get('billing/o1').state, 'subscribed', 'an older "past due" read never undoes the payment');
    }
    for (const [clock, step] of [['forward', 1000], ['stopped', 0], ['backward', -1000]]) {
      /* one after another, every real change lands, whatever the clock does */
      const subs = { sub_1: sub() }, db = mem(base()), st = fakeStripe(subs); let i = 0;
      const next = async (id, status, want) => {
        subs[id] = sub({ id, status, created: T(NOW) + i });
        await W.handle(db, st, planEv('updated', subs[id]), { now: NOW + step * i++ });
        assert.deepStrictEqual([db.docs.get('billing/o1').state, db.docs.get('billingPrivate/o1').subscriptionId], [want, id], 'clock ' + clock + ': ' + id + ' ' + status + ' -> ' + want);
      };
      await next('sub_1', 'active', 'subscribed');
      await next('sub_1', 'past_due', 'pastDue');
      await next('sub_1', 'active', 'subscribed');
      await next('sub_1', 'canceled', 'ended');
      await next('sub_2', 'active', 'subscribed');
    }
    {
      /* many orders: the plan changes five times, each change sends its notice, every Stripe answer and save takes a random
         number of steps. Once all are done the company matches Stripe. The seed is fixed, so a failure repeats. */
      let seed = 7; const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % k; };
      const slow = async () => { for (let k = rnd(12); k > 0; k--) await null; };
      const WANT = { active: 'subscribed', past_due: 'pastDue', unpaid: 'ended' };
      for (let round = 0; round < 400; round++) {
        const subs = { sub_1: sub() }, db = mem(base(PLAN)), st = fakeStripe(subs), get = st.get, runTx = db.runTransaction, seen = [];
        st.get = async (...a) => { await slow(); const v = await get(...a); await slow(); return v; };
        db.runTransaction = async (fn) => { await slow(); return runTx(fn); };
        const all = [];
        for (let k = 0; k < 5; k++) {
          subs.sub_1.status = Object.keys(WANT)[rnd(3)]; seen.push(subs.sub_1.status);
          all.push(W.handle(db, st, rnd(2) ? planEv('updated', sub()) : invoiceEv('sub_1'), opt));
          await slow();
        }
        await Promise.all(all);
        assert.deepStrictEqual([db.docs.get('billing/o1').state, db.docs.get('billingPrivate/o1').status], [WANT[subs.sub_1.status], subs.sub_1.status], 'round ' + round + ' (' + seen.join(', ') + '): the company ends on what Stripe says');
      }
    }
    {
      /* MB2 at the same moment: one notice for the newer plan saw it alone, the next saw both plans and is ending the newer
         one. The older plan's notice lands in between. Only the newer plan is ended and refunded, never both. */
      const posted = [], deleted = [];
      const subs = { sub_A: sub({ id: 'sub_A', status: 'incomplete', created: T(NOW - 60000), latest_invoice: 'in_A' }), sub_B: sub({ id: 'sub_B', created: T(NOW), latest_invoice: 'in_B' }) };
      const bill = (x) => ({ id: 'in_' + x, status: 'paid', amount_paid: 9900, currency: 'usd', payment_intent: 'pi_' + x });
      const db = mem(base()), st = fakeStripe(subs, { money: true, invoices: { in_A: bill('A'), in_B: bill('B') }, posted, deleted });
      const alone = hold(st, 'subscriptions'), one = W.handle(db, st, planEv('created', subs.sub_B), opt);
      await alone.stopped(one);
      subs.sub_A.status = 'active';
      const ending = hold(st, 'invoices/in_B'), two = W.handle(db, st, invoiceEv('sub_B'), opt);
      await ending.stopped(two);
      alone.go(); await one;
      await W.handle(db, st, planEv('updated', subs.sub_A), opt);
      ending.go(); await two;
      assert.deepStrictEqual([subs.sub_A.status, subs.sub_B.status], ['active', 'canceled'], 'the older plan keeps running');
      assert.deepStrictEqual([...new Set(posted.map((x) => x.idem))], ['siteplumb-refund-in_B'], 'only the newer plan is refunded');
      assert.deepStrictEqual([db.docs.get('billing/o1').state, db.docs.get('billingPrivate/o1').subscriptionId], ['subscribed', 'sub_A']);
    }
    {
      /* #638: the owner deletes their account while a notice holds an "active" answer. Deleting ends the plan at Stripe and
         saves "ended"; the notice must see that a decision was made and read Stripe again. Stripe's own ended notice has not
         come yet, so nothing else would put it right. */
      const { cancelPlans } = require('./lib/billingPay');
      const { housesStarted } = PLAN['billing/o1'];
      for (const [stored, seed, result] of [['the stored plan', PLAN, 'ended'], ['a plan not stored yet', {}, 'not-current']]) {
        for (const [kind, first] of [['a plan notice', () => planEv('updated', sub())], ['an invoice', () => invoiceEv('sub_1')]]) {
          for (const path of ['subscriptions/sub_1', 'subscriptions']) {
            const why = 'account deleted, ' + stored + ', ' + kind + ', stopped at ' + path + ': ';
            const subs = { sub_1: sub() }, db = mem(base(seed)), st = fakeStripe(subs, { money: true });
            const r = await during(st, path, () => W.handle(db, st, first(), opt), async () => {
              assert.deepStrictEqual(await cancelPlans(db, st, ['o1'], opt), { cancelled: ['sub_1'] }, why + 'the plan is ended at Stripe');
              assert.strictEqual(db.docs.get('billing/o1').state, 'ended', why + 'and saved as ended');
            });
            const b = db.docs.get('billing/o1'), priv = db.docs.get('billingPrivate/o1');
            assert.deepStrictEqual([b.state, b.endedAt, b.housesStarted], ['ended', NOW, housesStarted], why + 'the older answer never undoes it');
            assert.strictEqual(priv.endedOnDelete, NOW, why + 'the private record says why');
            assert.notStrictEqual(priv.status, 'active', why + 'and never says the plan is running');
            assert.strictEqual(r.state || r.skipped, result, why + 'the notice read Stripe again');
          }
        }
      }
      {
        /* the other order: the notice saves its older answer after Stripe ended the plan and before the delete is saved */
        const subs = { sub_1: sub() }, db = mem(base(PLAN)), st = fakeStripe(subs, { money: true }), del = st.del;
        const h = hold(st, 'subscriptions'), notice = W.handle(db, st, planEv('updated', sub()), opt);
        await h.stopped(notice);
        st.del = async (...a) => { const v = await del(...a); h.go(); assert.strictEqual((await notice).state, 'subscribed', 'the notice got in first'); return v; };
        await cancelPlans(db, st, ['o1'], opt);
        assert.strictEqual(db.docs.get('billing/o1').state, 'ended', 'the delete is the last word');
        assert.strictEqual(db.docs.get('billingPrivate/o1').planTurn, 2, 'and each of the two took its own turn');
      }
      {
        /* the plan state and the turn are saved together or not at all */
        const db = mem(base(PLAN)), before = JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]), runTx = db.runTransaction;
        db.runTransaction = (fn) => runTx(async (tx) => { await fn(tx); throw new Error('firestore down'); });
        await assert.rejects(cancelPlans(db, fakeStripe({ sub_1: sub() }, { money: true }), ['o1'], opt), /firestore down/, 'a failed save is reported to the delete');
        assert.strictEqual(JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]), before, 'and changes neither record');
      }
    }
    {
      /* the record never settles: nothing is written over it, the notice is not on the done-list, and Stripe sends it again */
      const db = mem(base(PLAN)), st = fakeStripe({ sub_1: sub({ status: 'past_due' }) }), get = st.get; let busy = true;
      st.get = async (...a) => { const v = await get(...a); if (busy) { const d = db.docs.get('billingPrivate/o1'); d.planTurn = (d.planTurn || 0) + 1; } return v; };
      const e = planEv('updated', sub());
      await assert.rejects(W.handle(db, st, e, opt), /plan-busy/, 'a record that keeps changing throws');
      assert.deepStrictEqual([db.docs.get('billing/o1').state, doneList(db)], ['subscribed', 0], 'and leaves the plan and the done-list alone');
      busy = false;
      await W.handle(db, st, e, opt);
      assert.deepStrictEqual([db.docs.get('billing/o1').state, doneList(db)], ['pastDue', 1], 'the retry is handled');
    }
    {
      /* the two records are saved together or not at all */
      const db = mem(base(PLAN)), before = JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]), runTx = db.runTransaction;
      db.runTransaction = (fn) => runTx(async (tx) => { await fn(tx); throw new Error('firestore down'); });
      await assert.rejects(W.handle(db, fakeStripe({ sub_1: sub({ status: 'past_due' }) }), planEv('updated', sub()), opt), /firestore down/);
      assert.strictEqual(JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]), before, 'a failed save changes neither record');
      assert.strictEqual(doneList(db), 0, 'and the notice is not on the done-list');
    }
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

  /* ---------- a refund or a dispute: one flag for Peter, and the plan is left alone ---------- */
  {
    const PAID = { 'billing/o1': { state: 'subscribed', paidThrough: NOW + 21 * D, cancelAt: null, housesStarted: 2, firstHouse: 'h1' },
      'billingPrivate/o1': { customerId: 'cus_1', subscriptionId: 'sub_1', status: 'active' }, 'billingPrivate/o2': { customerId: 'cus_2' } };
    const flagsOf = (db) => [...db.docs.keys()].filter((k) => k.indexOf('billingFlags/') === 0).map((k) => db.docs.get(k));
    const charge = (o) => Object.assign({ id: 'ch_1', object: 'charge', customer: 'cus_1', payment_intent: 'pi_1', amount: 9900, amount_refunded: 9900, currency: 'usd', status: 'succeeded', refunded: true }, o || {});
    /* as Stripe sends it: a dispute names its charge and never its customer */
    const dispute = (o) => Object.assign({ id: 'dp_1', object: 'dispute', charge: 'ch_1', payment_intent: 'pi_1', amount: 9900, currency: 'usd', reason: 'fraudulent', status: 'needs_response' }, o || {});
    const refundEv = (obj, before) => ev('charge.refunded', obj, { data: { object: obj, previous_attributes: { amount_refunded: before || 0 } } });
    const flag = (e, o) => Object.assign({ org: 'o1', type: e.type, event: e.id, charge: 'ch_1', dispute: null, payment: 'pi_1', customer: 'cus_1', amount: 9900,
      currency: 'usd', reason: null, stripeStatus: 'succeeded', eventAt: NOW, at: NOW, status: 'open' }, o);
    const cases = [
      [() => refundEv(charge()), { kind: 'refund', refundedTotal: 9900 }],
      [() => ev('charge.dispute.created', dispute()), { kind: 'dispute-created', dispute: 'dp_1', reason: 'fraudulent', stripeStatus: 'needs_response' }],
      [() => ev('charge.dispute.closed', dispute({ status: 'lost' })), { kind: 'dispute-closed', dispute: 'dp_1', reason: 'fraudulent', stripeStatus: 'lost' }],
    ];
    for (const [make, want] of cases) {
      const e = make(), db = mem(base(PAID)), st = fakeStripe({ sub_1: sub() }, { charges: { ch_1: charge() } });
      const plan = JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]);
      const r = await W.handle(db, st, e, opt);
      assert.deepStrictEqual(flagsOf(db), [flag(e, want)], e.type + ': one flag, with what Peter needs to find it');
      assert.deepStrictEqual([r.skipped, r.org], [want.kind, 'o1'], e.type + ': answered by name');
      assert.strictEqual(db.docs.get('stripeEvents/' + e.id).result, want.kind, e.type + ': and recorded by name');
      assert.strictEqual((await W.handle(db, st, e, opt)).skipped, 'duplicate', e.type + ': the same notice again is a duplicate');
      assert.strictEqual(flagsOf(db).length, 1, e.type + ': and makes no second flag');
      assert.strictEqual(JSON.stringify([db.docs.get('billing/o1'), db.docs.get('billingPrivate/o1')]), plan, e.type + ': the plan is not changed');
      assert.ok(!db.log.some(([, p]) => /^billing(Private)?\//.test(p)), e.type + ': the plan is not even written');

      /* the flag was saved but the done-list was not: Stripe sends it again, and a flag Peter has handled stays handled */
      const e2 = make(), db2 = mem(base(PAID)), doc = db2.doc; let down = true;
      db2.doc = (p) => (down && p.indexOf('stripeEvents/') === 0 ? Object.assign(doc(p), { set: async () => { down = false; throw new Error('firestore down'); } }) : doc(p));
      await assert.rejects(W.handle(db2, st, e2, opt), /firestore down/, e2.type + ': a failed save throws, so Stripe sends it again');
      assert.strictEqual(flagsOf(db2).length, 1, e2.type + ': Peter already has the flag');
      flagsOf(db2)[0].status = 'done';
      await W.handle(db2, st, e2, { now: NOW + 9e5 });
      assert.deepStrictEqual(flagsOf(db2), [flag(e2, Object.assign({}, want, { status: 'done' }))], e2.type + ': the retry makes no second flag and does not reopen it');

      /* a customer no company has: still flagged, with no company */
      const e3 = make(), db3 = mem(base(PAID)), other = { charges: { ch_1: charge({ customer: 'cus_gone' }) } };
      if (e3.data.object.customer) e3.data.object.customer = 'cus_gone';
      const r3 = await W.handle(db3, fakeStripe({}, other), e3, opt);
      assert.deepStrictEqual(flagsOf(db3), [flag(e3, Object.assign({}, want, { org: null, customer: 'cus_gone' }))], e3.type + ': an unknown customer is still flagged');
      assert.deepStrictEqual([r3.skipped, r3.org], [want.kind, null]);
    }
    {
      /* two refunds of part of one payment: a flag each, with that refund's own amount */
      const db = mem(base(PAID));
      await W.handle(db, fakeStripe({}), refundEv(charge({ amount_refunded: 2000, refunded: false }), 0), opt);
      await W.handle(db, fakeStripe({}), refundEv(charge({ amount_refunded: 5000, refunded: false }), 2000), opt);
      assert.deepStrictEqual(flagsOf(db).map((f) => [f.amount, f.refundedTotal]), [[2000, 2000], [3000, 5000]], 'each refund has its own amount and the total so far');
    }
    {
      /* no customer at all, and one customer on two companies: flagged, never guessed */
      const db = mem(base(PAID));
      await W.handle(db, fakeStripe({}), refundEv(charge({ customer: null })), opt);
      assert.deepStrictEqual(flagsOf(db).map((f) => [f.org, f.customer]), [[null, null]], 'a charge with no customer is still flagged');
      const db2 = mem(base(Object.assign({}, PAID, { 'billingPrivate/o2': { customerId: 'cus_1' } })));
      await W.handle(db2, fakeStripe({}), refundEv(charge()), opt);
      assert.deepStrictEqual(flagsOf(db2).map((f) => [f.org, f.customer]), [[null, 'cus_1']], 'two companies with one customer: the company is left blank');
    }
    for (const [why, st, lookup] of [['Stripe fails', fakeStripe({}), 'stripe 404'], ['there is no Stripe key', fakeStripe({}, { ready: false }), 'stripe-not-set']]) {
      /* a dispute's customer is read from its charge; when it can't be, the flag stands and Stripe is not asked to send it again */
      const db = mem(base(PAID)), e = ev('charge.dispute.created', dispute());
      const r = await W.handle(db, st, e, opt);
      assert.strictEqual(r.skipped, 'dispute-created', why + ': the notice is still handled');
      assert.deepStrictEqual(flagsOf(db).map((f) => [f.org, f.customer, f.dispute, f.charge, f.lookupError]), [[null, null, 'dp_1', 'ch_1', lookup]], why + ': the flag names the dispute and says the customer was not found');
      assert.ok(db.docs.get('stripeEvents/' + e.id), why + ': and it is on the done-list');
    }
    {
      /* the flag is saved before Stripe is asked, so a read that never comes back can't lose it */
      const db = mem(base(PAID)), st = fakeStripe({}); let had = -1;
      st.get = async () => { had = flagsOf(db).length; return charge(); };
      await W.handle(db, st, ev('charge.dispute.created', dispute()), opt);
      assert.strictEqual(had, 1, 'the flag is there before the charge is read');
    }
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
    for (const type of ['charge.succeeded', 'charge.dispute.updated']) {
      assert.strictEqual((await W.handle(db, fakeStripe({}), ev(type, { id: 'x_1', customer: 'cus_1' }), opt)).skipped, 'ignored-type', type + ' is ignored');
    }
    assert.ok(![...db.docs.keys()].some((k) => k.indexOf('billingFlags/') === 0), 'and makes no flag');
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

  console.log('billingWebhook: all checks passed (signature, paying, failing, cancel, out of order, at the same moment, refunds and disputes, foreign notices, wiring)');
})().catch((e) => { console.error('billingWebhook: FAIL ' + (e && e.stack || e)); process.exit(1); });
