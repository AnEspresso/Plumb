#!/usr/bin/env node
/**
 * Billing settings (.github/workflows/billing-settings.yml). Admin SDK. DRY RUN unless BILL_WRITE=write.
 * Writes only settings/billing.stripePrice, .price (shown in the app, from Stripe's amount), .retryWindow and .mode
 * (merge), after checking a price with Stripe.
 * Env: BILL_PRICE, BILL_RETRY (keep|1 week|...), BILL_MODE (keep|off|count|live), BILL_WRITE (dry run|write), STRIPE_SECRET_KEY.
 * The key is used for one read (GET /v1/prices/<id>) and is never printed.
 */
import { createRequire } from 'module';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as firestoreModule from 'firebase-admin/firestore';
import { installMoneyGuard } from './lib/moneyGuard.mjs';
import { parseInputs, priceToCheck, priceFacts, planChange, report, keyMode } from './lib/billingSettings.mjs';

const require = createRequire(import.meta.url);
const { makeStripe } = require('../functions/lib/stripe.js');

const apply = String(process.env.BILL_WRITE || '').trim() === 'write';
const km = keyMode(process.env.STRIPE_SECRET_KEY);
const inp = parseInputs({ price: process.env.BILL_PRICE, mode: process.env.BILL_MODE, retry: process.env.BILL_RETRY });

initializeApp({ credential: applicationDefault(), projectId: 'plumb-467a0' });
installMoneyGuard(firestoreModule);   // M-16: repair scripts never write money
const db = getFirestore();
const ref = db.doc('settings/billing');
const snap = await ref.get();
const current = snap.exists ? snap.data() : {};

const need = inp.reasons.length ? null : priceToCheck(inp, current);
let check = null;
if (need && km !== 'none') {
  try { check = priceFacts(await makeStripe({}).get('prices/' + encodeURIComponent(need))); }
  catch (e) { check = e.status === 404 ? { id: need, found: false } : { id: need, error: String(e.message || 'failed').slice(0, 200) }; }
}

const plan = planChange({ current, inp, check, keyMode: km });
report(plan, { apply, keyMode: km }).forEach((l) => console.log(l));
if (!plan.ok) process.exit(3);
if (plan.noop || !apply) process.exit(0);

await ref.set(plan.update, { merge: true });
const after = (await ref.get()).data() || {};
const bad = Object.keys(plan.update).filter((k) => after[k] !== plan.update[k]);
if (bad.length) { console.log('VERIFY FAILED: ' + bad.join(', ')); process.exit(4); }
console.log('done: wrote ' + Object.keys(plan.update).join(', ') + '; read back matches');
