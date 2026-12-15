/* scripts/lib/customerCheck.cjs: the shared core of the nightly customer check and the post-release ledger canary.
 * No AI and no model calls: plain code. Built and tested only; nothing schedules it and nothing runs it live.
 *
 * What one run does, acting like a customer on a DEDICATED TEST project:
 *   1. signs in with the QA account,
 *   2. makes one Stripe test-mode payment of a few cents,
 *   3. records the same payment in the app on the test house,
 *   4. reads the invoice and the paper trail (the hist lines) back,
 *   5. checks that Stripe, the invoice and the paper trail all agree, to the cent.
 * Any difference prints a loud MISMATCH line and exits 1. A match prints PASS and exits 0.
 *
 * Hard safety rules, in code:
 *   - The production project plumb-467a0 is always refused. The target must be a project whose id has the whole word
 *     test or qa in it (siteplumb-test), and an app address on the live site is refused.
 *   - Stripe keys must start with sk_test_. Anything else is refused before any call.
 *   - The default is a dry run. A real run needs SITEPLUMB_CHECK_RUN=yes.
 *   - The ledger is append-only, so a test row can never be removed. That is why the target must be a test project.
 *   - Every line of output goes through a redactor, so the QA password and any key never print.
 * The Firebase and Stripe calls are adapters, so the tests run with mocks and no network. */
'use strict';
const path = require('path');

const PROD_PROJECTS = ['plumb-467a0'];
const MAX_TEST_CENTS = 10000;   // the fake payment is a few cents; never more than $100
const HIDDEN = '[hidden]';

const clean = (v) => (typeof v === 'string' ? v : '');

/* ---------- the target guard ---------- */
function checkTarget(env) {
  const e = env || {};
  const reasons = [];
  const project = clean(e.SITEPLUMB_TEST_PROJECT).trim().toLowerCase();
  if (!project) reasons.push('SITEPLUMB_TEST_PROJECT is not set. Name the dedicated test Firebase project.');
  else if (PROD_PROJECTS.includes(project)) reasons.push('that is the production project, which holds real customers. This check never runs there.');
  else if (!/^[a-z0-9][a-z0-9-]*$/.test(project) || !/(^|-)(test|qa)(-|$)/.test(project)) reasons.push('the project id must be a dedicated test project with the whole word test or qa in it (for example siteplumb-test).');
  const url = clean(e.SITEPLUMB_TEST_APP_URL).trim().toLowerCase();
  if (url) {
    let host = '';
    try { host = new URL(url).hostname; } catch (_) { reasons.push('SITEPLUMB_TEST_APP_URL is not a web address.'); }
    if (host === 'siteplumb.com' || host.endsWith('.siteplumb.com') || PROD_PROJECTS.some((p) => url.includes(p))) reasons.push('the app address points at the live site. Use the test site address.');
  }
  if (!clean(e.SITEPLUMB_TEST_API_KEY).trim()) reasons.push('SITEPLUMB_TEST_API_KEY is not set (the test project web API key).');
  if (!clean(e.SITEPLUMB_TEST_SITE_ID).trim()) reasons.push('SITEPLUMB_TEST_SITE_ID is not set (the test house).');
  if (!clean(e.SITEPLUMB_TEST_INVOICE_ID).trim()) reasons.push('SITEPLUMB_TEST_INVOICE_ID is not set (the test invoice).');
  if (!clean(e.SITEPLUMB_QA_EMAIL).trim()) reasons.push('SITEPLUMB_QA_EMAIL is not set.');
  if (!clean(e.SITEPLUMB_QA_PASSWORD)) reasons.push('SITEPLUMB_QA_PASSWORD is not set.');
  return { ok: reasons.length === 0, project, reasons, mode: e.SITEPLUMB_CHECK_RUN === 'yes' ? 'run' : 'dry-run' };
}

/* ---------- the Stripe key guard (the reason never repeats the key) ---------- */
function checkStripeKey(key) {
  if (typeof key !== 'string' || !key) return { ok: false, reason: 'STRIPE_TEST_SECRET_KEY is not set.' };
  if (!/^sk_test_[A-Za-z0-9]{4,}$/.test(key)) return { ok: false, reason: 'the Stripe key does not start with sk_test_. Only a Stripe test-mode secret key is allowed.' };
  return { ok: true };
}

/* ---------- redaction ---------- */
function makeRedactor(secrets) {
  const list = (secrets || []).filter((s) => typeof s === 'string' && s.length >= 4);
  return function redact(text) {
    let s = String(text);
    list.forEach((x) => { s = s.split(x).join(HIDDEN); });
    return s
      .replace(/\b(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9_]+/g, HIDDEN)
      .replace(/AIza[0-9A-Za-z_-]{8,}/g, HIDDEN)
      .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, HIDDEN)
      .replace(/Bearer\s+\S+/gi, 'Bearer ' + HIDDEN);
  };
}

/* ---------- the run ---------- */
async function runCheck(o) {
  const { adapters, config, log } = o;
  const cfg = config || {};
  const secrets = [cfg.password, cfg.stripeKey, cfg.apiKey];
  const say = (s) => log(makeRedactor(secrets)(s));
  const refuse = (why) => { say('REFUSED: ' + why); return { ok: false, exitCode: 2, refused: true, mismatches: [] }; };

  /* guards first: nothing is called until all pass */
  const project = clean(cfg.project).trim().toLowerCase();
  if (!project || PROD_PROJECTS.includes(project) || !/(^|-)(test|qa)(-|$)/.test(project)) return refuse('the project is not a dedicated test project.');
  const sk = checkStripeKey(cfg.stripeKey);
  if (!sk.ok) return refuse(sk.reason);
  if (!Number.isInteger(cfg.amountC) || cfg.amountC < 1 || cfg.amountC > MAX_TEST_CENTS) return refuse('the fake payment must be whole cents, from 1 up to ' + MAX_TEST_CENTS + '.');
  if (!cfg.payRef) return refuse('no payment reference was given.');

  const mismatches = [];
  const miss = (what, text) => { const l = 'MISMATCH ' + what + ': ' + text; mismatches.push(l); say(l); };
  let step = 'start';
  try {
    step = 'sign in';
    const auth = await adapters.signIn(cfg.email, cfg.password);
    if (auth && auth.idToken) secrets.push(auth.idToken);

    step = 'Stripe test payment';
    const pay = await adapters.stripePay(cfg.amountC, cfg.stripeKey);
    if (pay.livemode !== false) miss('Stripe', 'the payment is in live mode. Test mode only. Stopped before the app was touched.');
    if (pay.status !== 'succeeded') miss('Stripe', 'the test payment did not succeed (status ' + pay.status + '). Stopped before the app was touched.');
    if (pay.amountReceived !== cfg.amountC) miss('Stripe', 'Stripe received ' + pay.amountReceived + ' cents but ' + cfg.amountC + ' was sent.');
    if (mismatches.length) return finish();   // never write to the append-only ledger on a bad Stripe result

    step = 'record the payment in the app';
    const rec = await adapters.recordPayment(auth, cfg, { payRef: cfg.payRef, amountC: cfg.amountC, stripeId: pay.id });
    if (!rec || rec.amountC !== cfg.amountC || rec.payRef !== cfg.payRef) miss('recorded', 'the app recorded ' + (rec ? rec.amountC : 'nothing') + ' cents for ' + cfg.payRef + ' but ' + cfg.amountC + ' was asked.');

    step = 'read the invoice';
    const inv = await adapters.readInvoice(auth, cfg);
    const mine = ((inv && inv.payments) || []).filter((p) => p && String(p.id) === cfg.payRef);
    if (mine.length !== 1) miss('invoice', 'expected one payment ' + cfg.payRef + ' on the invoice, found ' + mine.length + '.');
    else if (mine[0].amountC !== cfg.amountC) miss('invoice', 'the invoice holds ' + mine[0].amountC + ' cents for ' + cfg.payRef + ' but ' + cfg.amountC + ' was paid.');

    step = 'read the paper trail';
    const hist = await adapters.readHist(auth, cfg);
    const lines = (hist || []).filter((h) => h && h.kind === 'payment' && String(h.payRef) === cfg.payRef);
    if (lines.length !== 1) miss('history', 'expected one payment line for ' + cfg.payRef + ' in the paper trail, found ' + lines.length + '.');
    else if (!Number.isInteger(lines[0].amountC)) miss('history', 'the paper trail amount for ' + cfg.payRef + ' is not whole cents.');
    else if (lines[0].amountC !== cfg.amountC) miss('history', 'the paper trail holds ' + lines[0].amountC + ' cents for ' + cfg.payRef + ' but ' + cfg.amountC + ' was paid.');
  } catch (e) {
    say('FAILED at step "' + step + '": ' + String((e && e.message) || e).slice(0, 300));
    return { ok: false, exitCode: 1, mismatches };
  }
  return finish();

  function finish() {
    if (mismatches.length) {
      say('MISMATCH: ' + mismatches.length + ' difference(s) between Stripe, the invoice and the paper trail. Look at this now.');
      return { ok: false, exitCode: 1, mismatches };
    }
    say('PASS: Stripe, the invoice and the paper trail all show ' + cfg.amountC + ' cents for ' + cfg.payRef + ' on ' + project + '.');
    return { ok: true, exitCode: 0, mismatches };
  }
}

/* ---------- the entry: refuse, dry run, or run ---------- */
async function main(o) {
  const env = o.env || {};
  const log0 = o.log || ((s) => console.log(s));
  const secrets = [env.SITEPLUMB_QA_PASSWORD, env.STRIPE_TEST_SECRET_KEY, env.SITEPLUMB_TEST_API_KEY];
  const log = (s) => log0(makeRedactor(secrets)(s));
  const profile = env.SITEPLUMB_CHECK_PROFILE === 'canary' ? 'canary' : 'nightly';

  const target = checkTarget(env);
  const sk = checkStripeKey(env.STRIPE_TEST_SECRET_KEY);
  const reasons = target.reasons.concat(sk.ok ? [] : [sk.reason]);
  if (reasons.length) {
    log('REFUSED: this check will not run.');
    reasons.forEach((r) => log('  - ' + r));
    return 2;
  }
  const adapters = o.adapters || makeRealAdapters({ apiKey: env.SITEPLUMB_TEST_API_KEY });
  const amountC = Number.parseInt(env.SITEPLUMB_CHECK_AMOUNT_CENTS || '123', 10);
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const payRef = 'check-' + profile + '-' + stamp + '-' + Math.random().toString(36).slice(2, 6);

  if (target.mode !== 'run') {
    log('DRY RUN (' + profile + '): nothing was sent. Set SITEPLUMB_CHECK_RUN=yes to run it for real.');
    log('A real run would sign in as the QA account, make one Stripe test-mode payment of ' + amountC + ' cents,');
    log('record it on the test house in project ' + target.project + ', then compare Stripe, the invoice and the paper trail.');
    return 0;
  }
  if (adapters.notWired) {
    log('REFUSED: the app write step is not wired yet (' + adapters.notWired + '). Nothing was sent.');
    return 2;
  }
  log('RUN (' + profile + '): project ' + target.project + ', payment ' + payRef + '.');
  try {
    const r = await runCheck({
      adapters, log,
      config: { project: target.project, siteId: env.SITEPLUMB_TEST_SITE_ID.trim(), invoiceId: env.SITEPLUMB_TEST_INVOICE_ID.trim(), amountC, payRef,
        email: env.SITEPLUMB_QA_EMAIL.trim(), password: env.SITEPLUMB_QA_PASSWORD, stripeKey: env.STRIPE_TEST_SECRET_KEY, apiKey: env.SITEPLUMB_TEST_API_KEY }
    });
    return r.exitCode;
  } catch (e) {
    log('FAILED: ' + String((e && e.message) || e).slice(0, 300));
    return 1;
  }
}

/* ---------- the real adapters (plain web calls; the tests pass a fake fetch) ---------- */
/* Firestore sends each value in a typed wrapper. This turns it into a plain value. */
function decode(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(decode);
  if ('mapValue' in v) return decodeFields((v.mapValue && v.mapValue.fields) || {});
  return null;
}
function decodeFields(f) { const o = {}; Object.keys(f || {}).forEach((k) => { o[k] = decode(f[k]); }); return o; }

function makeRealAdapters(o) {
  const opt = o || {};
  const doFetch = opt.fetch || ((u, i) => fetch(u, i));
  const apiKey = opt.apiKey;
  const docs = (cfg) => 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(cfg.project) + '/databases/(default)/documents/sites/' + encodeURIComponent(cfg.siteId);
  /* An error never carries the answer body, only the step and the status, so no secret can ride along. */
  async function getJson(url, auth, what) {
    const r = await doFetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + auth.idToken } });
    if (!r.ok) throw new Error(what + ' failed (HTTP ' + r.status + ')');
    return r.json();
  }
  return {
    notWired: 'recording a payment in the app on the test house still has to be written once the test project exists and Peter has approved the money path',
    async signIn(email, password) {
      const r = await doFetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(apiKey || ''), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
      });
      if (!r.ok) throw new Error('sign-in failed (HTTP ' + r.status + ')');
      const j = await r.json();
      if (!j || !j.idToken || !j.localId) throw new Error('sign-in answer had no token');
      return { uid: j.localId, idToken: j.idToken };
    },
    async stripePay(cents, key) {
      const sk = checkStripeKey(key);
      if (!sk.ok) throw new Error('refused: ' + sk.reason);
      const { makeStripe } = require(path.join(__dirname, '..', '..', 'functions', 'lib', 'stripe.js'));
      const j = await makeStripe({ key, fetch: doFetch }).post('payment_intents', {
        amount: cents, currency: 'usd', payment_method: 'pm_card_visa', confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        description: 'SitePlumb customer check (Stripe test mode)'
      });
      return { id: j.id, status: j.status, amountReceived: j.amount_received, livemode: j.livemode };
    },
    async recordPayment() { throw new Error('not wired: recording a payment in the app is not written yet'); },
    async readInvoice(auth, cfg) {
      const j = await getJson(docs(cfg) + '/inv/' + encodeURIComponent(cfg.invoiceId), auth, 'reading the invoice');
      const f = decodeFields((j && j.fields) || {});
      const rec = f.data && typeof f.data === 'object' ? f.data : f;
      return { payments: Array.isArray(rec.payments) ? rec.payments : [], totalC: rec.totalC };
    },
    async readHist(auth, cfg) {
      let out = [], token = '';
      for (let i = 0; i < 20; i++) {
        const j = await getJson(docs(cfg) + '/hist?pageSize=300' + (token ? '&pageToken=' + encodeURIComponent(token) : ''), auth, 'reading the paper trail');
        out = out.concat(((j && j.documents) || []).map((d) => decodeFields(d.fields)));
        token = j && j.nextPageToken;
        if (!token) break;
      }
      return out;
    }
  };
}

module.exports = { PROD_PROJECTS, MAX_TEST_CENTS, checkTarget, checkStripeKey, makeRedactor, runCheck, main, makeRealAdapters, decodeFields };
