#!/usr/bin/env node
/* Checks for the billing settings workflow (.github/workflows/billing-settings.yml): it writes only
   settings/billing.stripePrice and settings/billing.mode, only known values, checks a price with Stripe before
   it is used, never blocks turning billing off, warns that live is for every account, and never prints the key.
   No packages, no network. Run: node scripts/billingSettings.test.mjs */
import assert from 'assert';
import { MODES, parseInputs, priceToCheck, priceFacts, planChange, report, keyMode } from './lib/billingSettings.mjs';

const P = 'price_1UmNdMDTlw7lwiO7PUzM5XUY';
const KEY = ['sk', 'test', 'notArealKeySECRETvalue'].join('_');   /* built at run time so the secret scan sees no key shape */
const good = (o) => Object.assign({ id: P, found: true, active: true, recurring: true, interval: 'month', livemode: false, amount: 9900, currency: 'usd' }, o || {});
const plan = (current, raw, check, km) => planChange({ current, inp: parseInputs(raw), check: check === undefined ? null : check, keyMode: km || 'test' });
let n = 0; const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL: ' + name + ' - ' + e.message); process.exit(1); } };

t('the switch only knows off, count and live, the same as the server', () => {
  assert.deepEqual(MODES, ['off', 'count', 'live']);
});
t('refuses a run that asks for nothing', () => {
  const r = plan({}, { price: '', mode: 'keep' });
  assert.equal(r.ok, false); assert.match(r.reasons.join(' '), /nothing to change/);
});
t('refuses a mode it does not know', () => {
  assert.equal(parseInputs({ price: '', mode: 'on' }).reasons.length > 0, true);
  assert.equal(plan({}, { price: '', mode: 'LIVE ' }).ok, false);
});
t('refuses a price that is not a Stripe price id', () => {
  for (const bad of ['prod_123', 'price 123', 'price_', 'pk_test_abc', 'price_abc/../x']) {
    assert.equal(plan({}, { price: bad, mode: 'keep' }, good({ id: bad })).ok, false, bad);
  }
});
t('trims spaces around a pasted price id', () => {
  assert.equal(parseInputs({ price: '  ' + P + ' \n', mode: 'keep' }).price, P);
});
t('a new price is checked with Stripe: the id to check is the new one', () => {
  assert.equal(priceToCheck(parseInputs({ price: P, mode: 'keep' }), {}), P);
});
t('a new price that Stripe confirms writes only stripePrice', () => {
  const r = plan({ mode: 'off' }, { price: P, mode: 'keep' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { stripePrice: P });
});
t('refuses a price Stripe does not find, or one it could not check', () => {
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ found: false })).ok, false);
  assert.equal(plan({}, { price: P, mode: 'keep' }, null).ok, false);
  assert.equal(plan({}, { price: P, mode: 'keep' }, { id: P, error: 'stripe 401' }).ok, false);
});
t('refuses an archived price and a one-time price', () => {
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ active: false })).ok, false);
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ recurring: false, interval: null })).ok, false);
});
t('refuses a price from the other Stripe mode than the server key', () => {
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ livemode: true }), 'test').ok, false);
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ livemode: false }), 'live').ok, false);
  assert.equal(plan({}, { price: P, mode: 'keep' }, good({ livemode: true }), 'live').ok, true);
});
t('refuses a price when the server has no Stripe key', () => {
  assert.equal(plan({}, { price: P, mode: 'keep' }, good(), 'none').ok, false);
});
t('a price that is not monthly is a warning, not a refusal', () => {
  const r = plan({}, { price: P, mode: 'keep' }, good({ interval: 'year' }));
  assert.equal(r.ok, true); assert.match(r.warnings.join(' '), /year/);
});
t('live needs a price: refused with none set and none given', () => {
  const r = plan({ mode: 'off' }, { price: '', mode: 'live' });
  assert.equal(r.ok, false); assert.match(r.reasons.join(' '), /price/);
});
t('live with the price already set checks that price with Stripe', () => {
  assert.equal(priceToCheck(parseInputs({ price: '', mode: 'live' }), { stripePrice: P }), P);
  const r = plan({ mode: 'off', stripePrice: P }, { price: '', mode: 'live' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { mode: 'live' });
});
t('live warns, in plain words, that billing turns on for every account', () => {
  const r = plan({ mode: 'off', stripePrice: P }, { price: '', mode: 'live' }, good());
  assert.match(r.warnings.join(' '), /every account/);
  assert.match(r.warnings.join(' '), /test mode/);
});
t('turning billing off is never blocked: no price, no Stripe, no key needed', () => {
  assert.equal(priceToCheck(parseInputs({ price: '', mode: 'off' }), { stripePrice: P }), null);
  const r = plan({ mode: 'live', stripePrice: P }, { price: '', mode: 'off' }, null, 'none');
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { mode: 'off' });
});
t('count needs no Stripe check', () => {
  const r = plan({ mode: 'off' }, { price: '', mode: 'count' }, null, 'none');
  assert.equal(r.ok, true); assert.deepEqual(r.update, { mode: 'count' });
});
t('price and mode together write both fields and nothing else', () => {
  const r = plan({}, { price: P, mode: 'live' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { stripePrice: P, mode: 'live' });
});
t('asking for what is already there is a no-op', () => {
  const r = plan({ mode: 'off', stripePrice: P }, { price: P, mode: 'off' }, good());
  assert.equal(r.ok, true); assert.equal(r.noop, true); assert.deepEqual(r.update, {});
});
t('a missing mode reads as off, as the server reads it', () => {
  assert.equal(plan({}, { price: '', mode: 'off' }).noop, true);
});
t('keyMode names the mode only, never the key', () => {
  assert.equal(keyMode('sk_test_x1'), 'test'); assert.equal(keyMode('rk_live_x1'), 'live');
  assert.equal(keyMode(''), 'none'); assert.equal(keyMode('whsec_x'), 'none');
});
t('the report shows before and after and never the key', () => {
  const r = plan({ mode: 'off' }, { price: P, mode: 'live' }, good());
  const s = report(r, { apply: false, keyMode: keyMode(KEY) }).join('\n');
  assert.equal(s.indexOf(KEY), -1); assert.equal(s.indexOf('SECRET'), -1);
  assert.match(s, /DRY RUN/); assert.match(s, /mode: off -> live/); assert.match(s, /99.00 USD/);
});
t('priceFacts reads Stripe\'s price object', () => {
  const f = priceFacts({ id: P, object: 'price', active: true, livemode: false, unit_amount: 9900, currency: 'usd', recurring: { interval: 'month' } });
  assert.deepEqual(f, good());
  assert.equal(priceFacts(null).found, false);
});
console.log('billingSettings test: ' + n + ' checks passed');
