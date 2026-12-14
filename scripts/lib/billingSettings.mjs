/* Billing settings workflow (Dec 14 2026, Peter): the pure checks. scripts/billing-settings.mjs reads, asks Stripe
   and writes. It only ever writes settings/billing.stripePrice and settings/billing.mode. A price is checked with
   Stripe before it is used; turning billing off is never blocked. Nothing here sees the Stripe key. */
export const MODES = ['off', 'count', 'live'];   /* the same list as functions/lib/billing.js */
const PRICE = /^price_[A-Za-z0-9_]+$/;          /* the same test billingPay.checkout uses */
const isPrice = (v) => typeof v === 'string' && PRICE.test(v) && v.length > 'price_'.length;

/* 'test', 'live' or 'none'; never the key itself. */
export function keyMode(key) {
  const k = String(key || '').trim();
  if (!/^(sk|rk)_(test|live)_/.test(k)) return 'none';
  return /_live_/.test(k) ? 'live' : 'test';
}

/* raw: { price, mode } as typed in the workflow form. price '' keeps it; mode 'keep' keeps it. */
export function parseInputs(raw) {
  const r = raw || {};
  const reasons = [];
  const p = String(r.price || '').trim();
  const m = String(r.mode || 'keep');
  let price = null, mode = null;
  if (p) { if (isPrice(p)) price = p; else reasons.push('the price is not a Stripe price id (price_...)'); }
  if (m !== 'keep') { if (MODES.includes(m)) mode = m; else reasons.push('mode must be keep, off, count or live'); }
  if (!p && m === 'keep') reasons.push('nothing to change: give a price, a mode, or both');
  return { price, mode, reasons };
}

/* The price Stripe must confirm before this run: a new price, or the price live would use. Off and count need none. */
export function priceToCheck(inp, current) {
  if (inp.price) return inp.price;
  if (inp.mode === 'live') { const c = (current || {}).stripePrice; return isPrice(c) ? c : null; }
  return null;
}

/* Stripe's price object -> the facts this check needs. */
export function priceFacts(p) {
  if (!p || p.object !== 'price') return { id: (p && p.id) || null, found: false };
  const rec = p.recurring || null;
  return { id: p.id, found: true, active: p.active === true, recurring: !!rec, interval: rec ? rec.interval || null : null,
    livemode: p.livemode === true, amount: typeof p.unit_amount === 'number' ? p.unit_amount : null, currency: p.currency || null };
}

/* current: settings/billing as it is (or {}); inp: parseInputs; check: priceFacts or { id, error } or null;
   keyMode: the server key's mode. */
export function planChange({ current, inp, check, keyMode: km }) {
  const cur = current || {};
  const reasons = inp.reasons.slice();
  const warnings = [];
  const before = { stripePrice: isPrice(cur.stripePrice) ? cur.stripePrice : null, mode: MODES.includes(cur.mode) ? cur.mode : 'off' };
  const after = { stripePrice: inp.price || before.stripePrice, mode: inp.mode || before.mode };
  const need = priceToCheck(inp, cur);
  if (inp.mode === 'live' && !after.stripePrice) reasons.push('live needs a Stripe price: none is set and none was given');
  if (need) {
    if (km !== 'test' && km !== 'live') reasons.push('the server has no Stripe key, so the price cannot be checked');
    else if (!check || check.id !== need) reasons.push('Stripe was not asked about this price');
    else if (check.error) reasons.push('Stripe could not check the price: ' + check.error);
    else if (!check.found) reasons.push('Stripe has no price with this id (ids are case-sensitive)');
    else {
      if (!check.active) reasons.push('the price is archived in Stripe');
      if (!check.recurring) reasons.push('the price is one-time, not a plan that renews');
      else if (check.interval !== 'month') warnings.push('the price renews every ' + check.interval + ', not every month');
      if (check.livemode !== (km === 'live')) reasons.push('the price is from Stripe ' + (check.livemode ? 'live' : 'test') + ' mode, but the server key is ' + km + ' mode');
    }
  }
  if (after.mode === 'live' && inp.mode === 'live') {
    warnings.push('live turns billing on for every account: each company\'s second new house then needs a plan. Houses that exist today stay open.');
    if (km === 'test') warnings.push('the server key is Stripe test mode: payments use test cards and no real money moves.');
  }
  const update = {};
  if (inp.price && inp.price !== before.stripePrice) update.stripePrice = inp.price;
  if (inp.mode && inp.mode !== before.mode) update.mode = inp.mode;
  const ok = reasons.length === 0;
  return { ok, reasons, warnings, before, after, update, noop: ok && Object.keys(update).length === 0, check: check || null };
}

const money = (c) => (c && c.found && typeof c.amount === 'number') ? (c.amount / 100).toFixed(2) + ' ' + String(c.currency || '').toUpperCase() : null;

/* Report lines for the run log. Values here are settings and Stripe's price facts; never a key. */
export function report(plan, o) {
  const opt = o || {};
  const out = [];
  out.push((opt.apply ? 'WRITE' : 'DRY RUN (pick write to change live data)') + ' · settings/billing · Stripe key: ' + (opt.keyMode || 'none') + ' mode');
  out.push('stripePrice: ' + (plan.before.stripePrice || '(none)') + ' -> ' + (plan.after.stripePrice || '(none)'));
  out.push('mode: ' + plan.before.mode + ' -> ' + plan.after.mode);
  const c = plan.check;
  if (c && c.found) out.push('Stripe price: found, ' + (c.active ? 'active' : 'archived') + ', ' + (c.recurring ? 'every ' + c.interval : 'one-time') + ', ' + (money(c) || 'no amount') + ', ' + (c.livemode ? 'live' : 'test') + ' mode');
  plan.warnings.forEach((w) => out.push('WARNING: ' + w));
  if (!plan.ok) { out.push('REFUSED:'); plan.reasons.forEach((r) => out.push('  - ' + r)); }
  else if (plan.noop) out.push('nothing to change: already set');
  else out.push('would write: ' + Object.keys(plan.update).join(', ') + ' (nothing else)');
  return out;
}
