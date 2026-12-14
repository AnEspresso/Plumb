#!/usr/bin/env node
/* Checks for the billing settings workflow (.github/workflows/billing-settings.yml): it writes only
   settings/billing.stripePrice, .price (the app's words, from Stripe), .retryWindow and .mode, only known values, checks a price with Stripe before
   it is used, never blocks turning billing off, warns that live is for every account, and never prints the key.
   No packages, no network. Run: node scripts/billingSettings.test.mjs */
import assert from 'assert';
import { MODES, RETRY_WINDOWS, parseInputs, priceToCheck, priceFacts, planChange, report, keyMode, shownPrice } from './lib/billingSettings.mjs';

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
t('a new price that Stripe confirms writes stripePrice and the price the app shows, nothing else', () => {
  const r = plan({ mode: 'off' }, { price: P, mode: 'keep' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { stripePrice: P, price: '$99' });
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
  const r = plan({ mode: 'off', stripePrice: P, price: '$99', retryWindow: '2 weeks' }, { price: '', mode: 'live' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { mode: 'live' });
});
t('live warns, in plain words, that billing turns on for every account', () => {
  const r = plan({ mode: 'off', stripePrice: P, retryWindow: '2 weeks' }, { price: '', mode: 'live' }, good());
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
t('price, retry window and mode together write those fields and nothing else', () => {
  const r = plan({}, { price: P, mode: 'live', retry: '2 weeks' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { stripePrice: P, price: '$99', retryWindow: '2 weeks', mode: 'live' });
});
t('asking for what is already there is a no-op', () => {
  const r = plan({ mode: 'off', stripePrice: P, price: '$99' }, { price: P, mode: 'off' }, good());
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
  const r = plan({ mode: 'off' }, { price: P, mode: 'live', retry: '2 weeks' }, good());
  const s = report(r, { apply: false, keyMode: keyMode(KEY) }).join('\n');
  assert.equal(s.indexOf(KEY), -1); assert.equal(s.indexOf('SECRET'), -1);
  assert.match(s, /DRY RUN/); assert.match(s, /mode: off -> live/); assert.match(s, /99.00 USD/);
});
t('priceFacts reads Stripe\'s price object', () => {
  const f = priceFacts({ id: P, object: 'price', active: true, livemode: false, unit_amount: 9900, currency: 'usd', recurring: { interval: 'month' } });
  assert.deepEqual(f, good());
  assert.equal(priceFacts(null).found, false);
});

/* Dec 14 test run (Peter): billing went live with only stripePrice set. The app's Subscribe and second-house
   screens need settings/billing.price ('$99') and the card-failing banner needs .retryWindow ('2 weeks'), so
   Subscribe did nothing. The workflow now writes the shown price from Stripe and refuses live without both. */
t('the shown price comes from Stripe\'s amount, in the app\'s form', () => {
  assert.equal(shownPrice(good()), '$99');
  assert.equal(shownPrice(good({ amount: 4950 })), '$49.50');
  assert.equal(shownPrice(good({ amount: 129900 })), '$1,299');
  assert.equal(shownPrice(good({ currency: 'cad' })), null);
  assert.equal(shownPrice(null), null);
});
t('live is refused while the app has no price to show', () => {
  const r = plan({ mode: 'off', stripePrice: P, retryWindow: '2 weeks' }, { price: '', mode: 'live' }, good({ currency: 'eur' }));
  assert.equal(r.ok, false); assert.match(r.reasons.join(' '), /US dollars/);
});
t('live fills in the missing shown price from the price it checks (the Dec 14 gap)', () => {
  const r = plan({ mode: 'off', stripePrice: P, retryWindow: '2 weeks' }, { price: '', mode: 'live' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { price: '$99', mode: 'live' });
});
t('live is refused without a retry window, so the card-failing banner can show', () => {
  const r = plan({ mode: 'off', stripePrice: P, price: '$99' }, { price: '', mode: 'live' }, good());
  assert.equal(r.ok, false); assert.match(r.reasons.join(' '), /retry window/);
});
t('the retry window is one of Stripe\'s retry lengths, or keep', () => {
  assert.deepEqual(RETRY_WINDOWS, ['1 week', '2 weeks', '3 weeks', '1 month', '2 months']);
  assert.equal(parseInputs({ price: '', mode: 'keep', retry: '2 weeks' }).retry, '2 weeks');
  assert.equal(parseInputs({ price: '', mode: 'keep', retry: 'keep' }).retry, null);
  assert.equal(parseInputs({ price: '', mode: 'keep', retry: '9 days' }).reasons.length > 0, true);
});
t('a retry window alone is a change: it needs no Stripe check unless the shown price is missing', () => {
  const r = plan({ mode: 'off', stripePrice: P, price: '$99' }, { price: '', mode: 'keep', retry: '2 weeks' }, null);
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { retryWindow: '2 weeks' });
});
t('a keep run fills in a missing shown price from the price already set', () => {
  assert.equal(priceToCheck(parseInputs({ price: '', mode: 'keep', retry: '2 weeks' }), { stripePrice: P }), P);
  const r = plan({ mode: 'off', stripePrice: P }, { price: '', mode: 'keep', retry: '2 weeks' }, good());
  assert.equal(r.ok, true, r.reasons.join('; '));
  assert.deepEqual(r.update, { price: '$99', retryWindow: '2 weeks' });
});
t('turning billing off still needs nothing, even with the shown price missing', () => {
  assert.equal(priceToCheck(parseInputs({ price: '', mode: 'off' }), { stripePrice: P }), null);
  const r = plan({ mode: 'live', stripePrice: P }, { price: '', mode: 'off' }, null, 'none');
  assert.equal(r.ok, true, r.reasons.join('; ')); assert.deepEqual(r.update, { mode: 'off' });
});
t('the report shows the shown price and the retry window', () => {
  const r = plan({ mode: 'off' }, { price: P, mode: 'live', retry: '2 weeks' }, good());
  const s = report(r, { apply: false, keyMode: 'test' }).join('\n');
  assert.match(s, /price shown in the app: \(none\) -> \$99/); assert.match(s, /retryWindow: \(none\) -> 2 weeks/);
});
console.log('billingSettings test: ' + n + ' checks passed');
