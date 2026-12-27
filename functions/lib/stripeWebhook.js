/* lib/stripeWebhook.js — Billing PR 5: Stripe's notices set the company's plan state in billing/{org}.
   verify: checks the Stripe-Signature header on the raw body (HMAC-SHA256 with STRIPE_WEBHOOK_SECRET, 5-minute window).
   handle: each notice once (stripeEvents/{id}); the plan is re-read from Stripe so late notices can't undo newer ones.
   Two notices at once (Dec 27): billingPrivate/{org}.planTurn counts the plan decisions. A notice notes it before it asks
   Stripe, and saves only if it has not moved; if it has, what the notice read may be old, so it asks Stripe again.
   Only state, paidThrough, cancelAt and endedAt are written to billing/{org}; Stripe ids stay in billingPrivate/{org}.
   MB2 (Dec 16): a second running plan for one company is ended, its first payment refunded, and a billingFlags record
   (server-only, like billingPrivate) tells Peter. It never becomes the stored plan.
   MB4 (Dec 16): an ended notice changes the company only for its stored plan.
   Dec 27: a refund or a dispute writes one billingFlags record. The plan never changes from here: what happens next is
   Peter's to decide. */
'use strict';
const crypto = require('crypto');
const TOLERANCE_S = 300;
const PLAN_TYPES = ['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed'];
const INVOICE_TYPES = ['invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed'];
const FLAG_TYPES = { 'charge.refunded': 'refund', 'charge.dispute.created': 'dispute-created', 'charge.dispute.closed': 'dispute-closed' };
const ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;

function verify(raw, header, secret, nowSec) {
  if (!raw || !header || !secret) return null;
  const body = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw));
  let t = null; const sigs = [];
  for (const part of String(header).split(',')) {
    const i = part.indexOf('='); if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1') sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t) || !sigs.length) return null;
  const now = nowSec != null ? nowSec : Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(t)) > TOLERANCE_S) return null;
  const want = crypto.createHmac('sha256', secret).update(t + '.').update(body).digest();
  const ok = sigs.some((s) => { if (!/^[0-9a-f]{64}$/.test(s)) return false; const got = Buffer.from(s, 'hex'); return crypto.timingSafeEqual(got, want); });
  if (!ok) return null;
  try { const e = JSON.parse(body.toString('utf8')); return e && typeof e === 'object' && e.id ? e : null; } catch (_) { return null; }
}

const data = async (db, p) => { const s = await db.doc(p).get(); return (s.exists && s.data()) || null; };
const ms = (sec) => (typeof sec === 'number' && sec > 0 ? sec * 1000 : null);

function stateOf(sub, bill) {
  const s = sub.status;
  if (s === 'active' || s === 'trialing') {
    const item = ((sub.items && sub.items.data) || [])[0] || {};
    const priceId = item.price && item.price.id;
    return bill && bill.foundingStripePrice && priceId === bill.foundingStripePrice ? 'founding' : 'subscribed';
  }
  if (s === 'past_due') return 'pastDue';
  if (s === 'canceled' || s === 'unpaid' || s === 'paused') return 'ended';
  return null;   /* incomplete, incomplete_expired: the first payment never went through */
}

/* MB2 (audit Dec 16): the plan a company keeps when Stripe has more than one running. The stored plan if it is still
   running, otherwise the oldest, so two notices handled in either order (or at once) pick the same plan. */
const PAYING = ['active', 'trialing', 'past_due'];
async function keptPlan(stripe, customerId, storedId) {
  const r = await stripe.get('subscriptions', { customer: customerId, status: 'all', limit: 100 });
  const live = ((r && r.data) || []).filter((s) => PAYING.indexOf(s.status) >= 0);
  const stored = live.find((s) => s.id === storedId);
  if (stored) return stored.id;
  live.sort((a, b) => ((a.created || 0) - (b.created || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return live.length ? live[0].id : null;
}

/* A second running plan for one company (two payment pages paid): end it now, give its first payment back in full,
   and flag it for Peter. The flag is written first, so Peter sees it even if Stripe fails; the refund comes before the
   cancel and has its own Idempotency-Key, so a notice Stripe sends again finishes the job and never refunds twice. */
async function endSecondPlan(db, stripe, sub, org, kept, now) {
  const flagRef = db.doc('billingFlags/' + org + '_plan_' + sub.id);
  await flagRef.set({ org, kind: 'second-plan', kept, ended: sub.id, at: now, status: 'open' }, { merge: true });
  let refund = null;
  const invId = typeof sub.latest_invoice === 'string' ? sub.latest_invoice : (sub.latest_invoice && sub.latest_invoice.id) || null;
  if (invId) {
    const inv = await stripe.get('invoices/' + invId);
    const pi = typeof inv.payment_intent === 'string' ? inv.payment_intent : (inv.payment_intent && inv.payment_intent.id) || null;
    if (inv.status === 'paid' && inv.amount_paid > 0 && pi) {
      const re = await stripe.post('refunds', { payment_intent: pi, reason: 'duplicate', metadata: { org, plan: sub.id, kept } }, 'siteplumb-refund-' + inv.id);
      refund = { id: re.id || null, amount: inv.amount_paid, currency: inv.currency || null, invoice: inv.id };
    } else if (inv.status === 'paid' && inv.amount_paid > 0) {
      refund = { byHand: true, amount: inv.amount_paid, currency: inv.currency || null, invoice: inv.id };   /* no payment to refund against: Peter refunds it */
    } else if (inv.status === 'open') {
      await stripe.post('invoices/' + inv.id + '/void', {});
      refund = { voided: true, amount: 0, currency: inv.currency || null, invoice: inv.id };
    }
  }
  await stripe.del('subscriptions/' + sub.id, { invoice_now: false, prorate: false });
  await flagRef.set({ refund, endedAt: now }, { merge: true });
  return { skipped: 'second-plan', org };
}

const turnOf = (priv) => (priv && priv.planTurn) || 0;

/* One decision about the company's plan, from what Stripe said after `priv` was read. Both records and the turn are saved
   in one transaction, or nothing is. null: another notice decided since `priv` was read, so this plan may be old. */
async function applySub(db, stripe, sub, org, priv, o) {
  const now = o.now || Date.now();
  const kept = stripe && stripe.ready && PAYING.indexOf(sub.status) >= 0 ? await keptPlan(stripe, sub.customer, priv.subscriptionId) : null;
  const billRef = db.doc('billing/' + org), privRef = db.doc('billingPrivate/' + org);
  const r = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(privRef)).data() || {};
    const bill = (await tx.get(billRef)).data() || {};
    if (turnOf(cur) !== turnOf(priv)) return null;
    if (!cur.customerId || cur.customerId !== sub.customer) return { skipped: 'customer-mismatch', org };
    const state = stateOf(sub, bill);
    if (!state) return { skipped: 'not-paid', org };
    const planTurn = turnOf(cur) + 1;
    /* only the company's own plan can end it. MB4 (Dec 16): with no plan stored, an ended plan never paid (a first payment
       Subscribe cleared after it sat for a day), so a free company or a free pilot is not turned into Plan ended.
       It still takes a turn, so a notice that read this plan before it ended can't store it as running. */
    if (state === 'ended' && cur.subscriptionId !== sub.id) { tx.set(privRef, { planTurn }, { merge: true }); return { skipped: 'not-current', org }; }
    /* never stored as the company's plan; the turn is taken before anything is ended or refunded, so no other notice can
       store this plan meanwhile and have the kept one ended too */
    if (kept && kept !== sub.id) { tx.set(privRef, { planTurn }, { merge: true }); return { second: true }; }
    const item = ((sub.items && sub.items.data) || [])[0] || {};
    const paidThrough = ms(sub.current_period_end) || ms(item.current_period_end);
    const cancelAt = ms(sub.cancel_at) || (sub.cancel_at_period_end ? paidThrough : null);
    const out = { state, paidThrough, cancelAt };
    if (state === 'ended') out.endedAt = now;
    tx.set(billRef, out, { merge: true });
    tx.set(privRef, { subscriptionId: sub.id, status: sub.status, priceId: (item.price && item.price.id) || null, syncedAt: now, planTurn }, { merge: true });
    return { handled: true, org, state };
  });
  return r && r.second ? endSecondPlan(db, stripe, sub, org, kept, now) : r;
}

/* the company a plan, a payment page or a bill names (a bill carries its plan's details) */
function orgOf(obj) {
  const plan = obj.subscription_details || (obj.parent && obj.parent.subscription_details) || {};
  const org = (obj.metadata && obj.metadata.org) || (plan.metadata && plan.metadata.org);
  return org && ORG_ID.test(String(org)) ? String(org) : null;
}

/* The turn is read before Stripe is asked, never after: that order is what makes a save prove its read is the newest.
   It is a count, not a time, so two servers whose clocks differ, or two reads in one millisecond, can't be put in the
   wrong order. A notice that names no company learns it from the plan, then reads both again in the right order.
   Each lost turn means another notice got through; after TRIES of them this throws, and Stripe sends the notice again. */
const TRIES = 6;
async function syncPlan(db, stripe, obj, read, o) {
  let org = orgOf(obj);
  for (let i = 0; i < TRIES; i++) {
    const priv = org ? (await data(db, 'billingPrivate/' + org)) || {} : null;
    const sub = await read();
    const named = orgOf(sub);
    if (!named) return { skipped: 'no-company' };
    if (named !== org) { org = named; continue; }
    const r = await applySub(db, stripe, sub, org, priv, o);
    if (r) return r;
  }
  throw new Error('plan-busy: the plan of company ' + org + ' kept changing');
}

async function readSub(stripe, id) {
  if (!stripe || !stripe.ready) throw new Error('stripe-not-set: the Stripe key is not set on the server');
  return stripe.get('subscriptions/' + id);
}

const idOf = (v) => (typeof v === 'string' ? v : (v && v.id) || null);   /* Stripe sends an id, or the whole object */

/* A refund or a dispute: billingFlags/stripe_{event id}, so a notice Stripe sends again never makes a second flag or
   reopens one Peter has handled. The flag is written first. A dispute does not carry its customer, so that is read from
   its charge; if it can't be read, or no single company has that customer, the flag stands with those left blank.
   status is Peter's (open until he handles it); stripeStatus is Stripe's. */
async function flagPayment(db, stripe, e, now) {
  const obj = (e.data && e.data.object) || {};
  const kind = FLAG_TYPES[e.type], refund = kind === 'refund';
  const charge = refund ? idOf(obj) : idOf(obj.charge);
  const ref = db.doc('billingFlags/stripe_' + e.id);
  if (!(await ref.get()).exists) {
    const flag = { org: null, kind, type: e.type, event: e.id, charge, dispute: refund ? null : idOf(obj), payment: idOf(obj.payment_intent),
      customer: idOf(obj.customer), amount: obj.amount || 0, currency: obj.currency || null, reason: obj.reason || null,
      stripeStatus: obj.status || null, eventAt: ms(e.created), at: now, status: 'open' };
    if (refund) {
      /* the charge carries the total given back so far; what it was before this notice gives this refund's own amount */
      const before = (e.data.previous_attributes && e.data.previous_attributes.amount_refunded) || 0;
      flag.refundedTotal = obj.amount_refunded || 0;
      flag.amount = flag.refundedTotal - before;
      flag.reason = (((obj.refunds && obj.refunds.data) || [])[0] || {}).reason || null;
    }
    await ref.set(flag);
  }
  const found = { customer: idOf(obj.customer), org: null };
  if (!found.customer && !refund && charge) {
    try {
      if (!stripe || !stripe.ready) throw new Error('stripe-not-set');
      found.customer = idOf((await stripe.get('charges/' + charge)).customer);
    } catch (err) { found.lookupError = String(err.message || err).slice(0, 200); }   /* kept on the flag: Peter finds it by the dispute id */
  }
  if (found.customer) {
    const orgs = (await db.collection('billingPrivate').where('customerId', '==', found.customer).get()).docs;
    if (orgs.length === 1) found.org = orgs[0].id;
  }
  await ref.set(found, { merge: true });
  return { skipped: kind, org: found.org };   /* skipped: the plan is not touched */
}

async function route(db, stripe, e, o) {
  const obj = (e.data && e.data.object) || {};
  if (e.type === 'checkout.session.completed') {
    if (obj.mode !== 'subscription') return { skipped: 'not-subscription' };
    if (!obj.subscription) return { skipped: 'no-subscription' };
    return syncPlan(db, stripe, obj, () => readSub(stripe, idOf(obj.subscription)), o);
  }
  if (PLAN_TYPES.indexOf(e.type) >= 0) {
    /* the latest plan from Stripe when the key is set; otherwise the plan the notice carries */
    return syncPlan(db, stripe, obj, async () => (stripe && stripe.ready ? readSub(stripe, obj.id) : obj), o);
  }
  if (INVOICE_TYPES.indexOf(e.type) >= 0) {
    const id = obj.subscription || (obj.parent && obj.parent.subscription_details && obj.parent.subscription_details.subscription);
    if (!id) return { skipped: 'no-subscription' };
    return syncPlan(db, stripe, obj, () => readSub(stripe, idOf(id)), o);
  }
  if (Object.prototype.hasOwnProperty.call(FLAG_TYPES, e.type)) return flagPayment(db, stripe, e, o.now || Date.now());
  return { skipped: 'ignored-type' };
}

async function handle(db, stripe, e, o) {
  const opt = o || {};
  if (!e || !e.id || !/^evt_[A-Za-z0-9_]+$/.test(String(e.id))) return { skipped: 'no-id' };
  if (await data(db, 'stripeEvents/' + e.id)) return { skipped: 'duplicate' };
  const r = await route(db, stripe, e, opt);   /* a throw leaves no record, so Stripe's retry is handled */
  await db.doc('stripeEvents/' + e.id).set({ type: String(e.type || ''), created: e.created || null, at: opt.now || Date.now(),
    result: r.handled ? r.state : r.skipped, org: r.org || null });
  return r;
}

module.exports = { TOLERANCE_S, verify, stateOf, handle };
