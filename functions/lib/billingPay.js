/* lib/billingPay.js — Billing PR 4 (dormant until settings/billing.mode is 'live' and the Stripe key is set):
     checkout: the company owner opens Stripe's payment page for the plan;
     portal:   the owner opens Stripe's card page (change card, see receipts, cancel);
     planOwned / cancelPlans: deleting the owner's account ends the plan now, with no refund (Agency item 11).
   MB2 (Dec 16): checkout keeps the open payment page in billingPrivate/{org}.checkout and hands it out again.
   MB4 (Dec 16): only a paying plan blocks Subscribe; a first payment left waiting more than a day is ended first.
   Item 18 (Peter, Dec 19): an old plan Stripe left unpaid is ended too, so the card page shows one plan.
   Stripe ids live only in billingPrivate/{org}, which no phone can read. The company's plan state (billing/{org}) is
   set by the Stripe webhook (a later PR); here only "ended on delete" is written. */
'use strict';
const ALWAYS_OPEN = ['subscribed', 'founding', 'pastDue'];
const RUNNING = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'];   /* every plan Stripe could still bill (ended on delete) */
/* MB4 (audit Dec 16): the plans that block a new one. The same list the webhook keeps a plan by (stripeWebhook.js PAYING).
   unpaid is a plan Stripe gave up on (the webhook calls it ended), so it no longer says already-subscribed forever. */
const PAYING = ['active', 'trialing', 'past_due'];
/* a first payment waiting on a bank check (incomplete) may still clear for a day (Stripe gives it 23 hours); after that it
   is stuck, and Subscribe ends it before making a new page, so it can never be paid later next to the new plan */
const STUCK_MS = 864e5;
const DEFAULT_APP = 'https://siteplumb.com/app/';
/* MB2 (audit Dec 16): a payment page left open closes after 35 minutes (Stripe's least is 30; 5 more for clock
   slack and for a call that joins a page being made), so a page the builder walked away from never blocks for a day. */
const CHECKOUT_LIFE_MS = 35 * 60e3;
const JOIN_MS = 2 * 60e3;   /* a page another call started making this recently is joined, not made again */

const data = async (db, p) => { const s = await db.doc(p).get(); return (s.exists && s.data()) || null; };
const appUrlOf = (o) => String((o && o.appUrl) || process.env.BILLING_APP_URL || DEFAULT_APP);
const isPrice = (v) => typeof v === 'string' && /^price_[A-Za-z0-9_]+$/.test(v);

async function ownerCheck(db, uid, orgId) {
  if (!uid) return { error: 'no-user' };
  if (!orgId) return { error: 'no-company' };
  const org = await data(db, 'orgs/' + orgId);
  if (!org || org.owner !== uid) return { error: 'not-owner' };
  return { org };
}

async function liveSubs(stripe, customerId) {
  const r = await stripe.get('subscriptions', { customer: customerId, status: 'all', limit: 100 });
  return ((r && r.data) || []).filter((s) => RUNNING.indexOf(s.status) >= 0);
}

const ENDED = ['canceled', 'incomplete_expired'];   /* Stripe's plans that can never bill again */

/* Item 18: end an old plan before a new page is made. It first stops being the company's stored plan, so the webhook
   takes its ended notice as not-current and never turns a free, comp or newly paid company into Plan ended (MB4).
   Safe to run twice: when Stripe refuses the end (another tap ended it, or a timeout that did go through), the plan is
   read again and one that already ended, or that Stripe no longer has, counts as done. */
async function endOldPlan(db, stripe, orgId, s) {
  const ref = db.doc('billingPrivate/' + orgId);
  await db.runTransaction(async (tx) => {
    if ((((await tx.get(ref)).data()) || {}).subscriptionId === s.id) tx.set(ref, { subscriptionId: null, status: null, replacedPlan: s.id }, { merge: true });
  });
  try { await stripe.del('subscriptions/' + s.id, { invoice_now: false, prorate: false }); }
  catch (e) {
    let cur = null;
    try { cur = await stripe.get('subscriptions/' + s.id); }
    catch (e2) { if (e2 && e2.status === 404) return; throw e; }
    if (!cur || ENDED.indexOf(cur.status) < 0) throw e;
  }
}

/* MB4: true when the company has a plan a new one would sit next to: a paying plan, or a first payment that may still
   clear (one with no start time is treated as new, never ended on a guess). Otherwise a first payment stuck for a day
   and (Item 18) an old unpaid plan are ended here, and only then, when a new page will be made. */
async function blocksNewPlan(db, stripe, orgId, customerId, now) {
  const subs = await liveSubs(stripe, customerId);
  const stuck = (s) => s.status === 'incomplete' && typeof s.created === 'number' && now - s.created * 1000 >= STUCK_MS;
  if (subs.some((s) => PAYING.indexOf(s.status) >= 0 || (s.status === 'incomplete' && !stuck(s)))) return true;
  for (const s of subs) {
    if (s.status === 'unpaid' || stuck(s)) await endOldPlan(db, stripe, orgId, s);
  }
  return false;
}

async function checkout(db, stripe, uid, orgId, o) {
  const opt = o || {}; const now = opt.now || Date.now();
  if (!uid) return { error: 'no-user' };
  if (!stripe || !stripe.ready) return { error: 'stripe-not-set' };
  const st = (await data(db, 'settings/billing')) || {};
  if (st.mode !== 'live') return { error: 'billing-off' };
  const own = await ownerCheck(db, uid, orgId); if (own.error) return own;
  const bill = (await data(db, 'billing/' + orgId)) || {};
  if (ALWAYS_OPEN.indexOf(bill.state) >= 0) return { error: 'already-subscribed' };
  const founding = isPrice(bill.foundingStripePrice) && typeof bill.foundingEnds === 'number' && bill.foundingEnds > now;
  const price = founding ? bill.foundingStripePrice : st.stripePrice;
  if (!isPrice(price)) return { error: 'no-price' };

  const priv = (await data(db, 'billingPrivate/' + orgId)) || {};
  let customerId = priv.customerId || null;
  if (customerId) {
    if (await blocksNewPlan(db, stripe, orgId, customerId, now)) return { error: 'already-subscribed' };
  } else {
    let email = null;
    try { email = opt.identityOf ? ((await opt.identityOf(uid)) || {}).email || null : null; } catch (_) { email = null; }
    const c = await stripe.post('customers', { email: email || undefined, name: own.org.company || own.org.name || undefined,
      metadata: { org: orgId, uid } }, 'siteplumb-customer-' + orgId);
    customerId = c.id;
    await db.doc('billingPrivate/' + orgId).set({ customerId, customerAt: now }, { merge: true });
    if (await blocksNewPlan(db, stripe, orgId, customerId, now)) return { error: 'already-subscribed' };
  }

  /* MB2: one payment page per company at a time. Two Subscribe taps (two screens, or a retry) get the same page while
     Stripe still has it open, so a builder can never pay two pages and start two plans. */
  const held = priv.checkout;
  if (held && held.id && held.url && typeof held.expiresAt === 'number' && held.expiresAt > now) {
    let cur = null;
    try { cur = await stripe.get('checkout/sessions/' + held.id); }
    catch (e) { if (e && e.status !== 404) throw e; }   /* a page Stripe no longer knows (test key changed to live) is closed */
    if (cur && cur.status === 'open') return { url: held.url };
  }
  /* Claim the next page in a transaction. A call that sees a page another call made meanwhile returns it; a call that
     sees a page being made joins it with the same Idempotency-Key and the same request, and Stripe answers both with
     one page. The webhook's second-plan check is the net under all of this. */
  const ref = db.doc('billingPrivate/' + orgId);
  const claim = await db.runTransaction(async (tx) => {
    const c = ((await tx.get(ref)).data() || {}).checkout || {};
    const fresh = typeof c.expiresAt === 'number' && c.expiresAt > now;
    if (c.id && c.url && fresh && !(held && held.id === c.id)) return { url: c.url };
    if (!c.id && fresh && typeof c.gen === 'number' && typeof c.claimedAt === 'number' && now - c.claimedAt < JOIN_MS) return c;
    const next = { gen: (typeof c.gen === 'number' ? c.gen : 0) + 1, claimedAt: now, expiresAt: now + CHECKOUT_LIFE_MS, id: null, url: null };
    tx.set(ref, { checkout: next }, { merge: true });
    return next;
  });
  if (claim.url) return { url: claim.url };

  const app = appUrlOf(opt);
  const params = { mode: 'subscription', customer: customerId, client_reference_id: orgId,
    line_items: [{ price, quantity: 1 }],
    success_url: app + '?bill=done', cancel_url: app + '?bill=cancel',
    expires_at: Math.floor(claim.expiresAt / 1000),
    metadata: { org: orgId }, subscription_data: { metadata: { org: orgId } } };
  if (st.taxLine === true) { params.automatic_tax = { enabled: true }; params.customer_update = { address: 'auto' }; }
  const cs = await stripe.post('checkout/sessions', params, 'siteplumb-checkout-' + orgId + '-' + claim.gen);
  await ref.set({ checkout: { gen: claim.gen, claimedAt: claim.claimedAt, expiresAt: claim.expiresAt, id: cs.id || null, url: cs.url || null } }, { merge: true });
  return { url: cs.url };
}

async function portal(db, stripe, uid, orgId, o) {
  if (!uid) return { error: 'no-user' };
  if (!stripe || !stripe.ready) return { error: 'stripe-not-set' };
  const own = await ownerCheck(db, uid, orgId); if (own.error) return own;
  const priv = (await data(db, 'billingPrivate/' + orgId)) || {};
  if (!priv.customerId) return { error: 'no-customer' };
  const ps = await stripe.post('billing_portal/sessions', { customer: priv.customerId, return_url: appUrlOf(o) });
  return { url: ps.url };
}

/* the delete sheet's line: any company this owner runs still has a plan */
async function planOwned(db, orgIds) {
  for (const id of orgIds || []) {
    const b = await data(db, 'billing/' + id);
    if (b && ALWAYS_OPEN.indexOf(b.state) >= 0) return true;
  }
  return false;
}

/* End every running plan of these companies now: no refund, no last bill. Throws (after trying them all) when a plan
   could not be ended, so deleteAccount reports it. */
async function cancelPlans(db, stripe, orgIds, o) {
  const now = (o && o.now) || Date.now();
  const cancelled = [], failed = [];
  for (const orgId of orgIds || []) {
    const priv = (await data(db, 'billingPrivate/' + orgId)) || {};
    if (!priv.customerId) continue;
    if (!stripe || !stripe.ready) { failed.push(orgId + ': stripe-not-set'); continue; }
    let subs = [];
    try { subs = await liveSubs(stripe, priv.customerId); } catch (e) { failed.push(orgId + ': ' + String(e.message || e).slice(0, 120)); continue; }
    let ok = true;
    for (const s of subs) {
      try { await stripe.del('subscriptions/' + s.id, { invoice_now: false, prorate: false }); cancelled.push(s.id); }
      catch (e) { ok = false; failed.push(s.id + ': ' + String(e.message || e).slice(0, 120)); }
    }
    if (ok) {
      await db.doc('billing/' + orgId).set({ state: 'ended', endedAt: now }, { merge: true });
      await db.doc('billingPrivate/' + orgId).set({ endedOnDelete: now }, { merge: true });
    }
  }
  if (failed.length) { const e = new Error('plans not ended: ' + failed.join('; ')); e.cancelled = cancelled; throw e; }
  return { cancelled };
}

module.exports = { ALWAYS_OPEN, RUNNING, PAYING, STUCK_MS, CHECKOUT_LIFE_MS, checkout, portal, planOwned, cancelPlans };
