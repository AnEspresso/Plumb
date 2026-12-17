#!/usr/bin/env node
/* Tests for the nightly customer check and the shared ledger canary core
 * (scripts/lib/customerCheck.cjs, scripts/customer-check.mjs). Pure Node: no network, no secrets, no Firebase, no Stripe.
 * Every call to Firebase and Stripe is a mock. Run: node scripts/harness-tests/customerCheck.test.js
 *
 * What it proves (the safety rules from the brief):
 *  1. The check refuses the production project plumb-467a0 and any target that is not clearly a dedicated test target.
 *  2. The check refuses any Stripe key that does not start with sk_test_.
 *  3. The QA password and every key never appear in any output, even inside an error.
 *  4. A planted paper-trail mismatch exits non-zero with a loud MISMATCH line; a matching run exits 0.
 *  5. The default is a dry run that sends nothing; nothing in .github/workflows schedules or runs the script.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const cc = require('../lib/customerCheck.cjs');

/* Fake secrets, built from pieces so the repo never holds one whole (gitleaks) and this test is not a secret itself. */
const PW = 'pw-' + 'Zq7' + '-fake-qa-password';
const SK = 'sk_' + 'test_' + 'FAKEFAKEFAKE1234';
const GOODENV = {
  SITEPLUMB_TEST_PROJECT: 'siteplumb-test',
  SITEPLUMB_TEST_API_KEY: 'AIza' + 'FAKEKEYFAKEKEY',
  SITEPLUMB_TEST_SITE_ID: 'site-test-1',
  SITEPLUMB_TEST_INVOICE_ID: 'inv-test-1',
  SITEPLUMB_QA_EMAIL: 'qa-builder@example.test',
  SITEPLUMB_QA_PASSWORD: PW,
  STRIPE_TEST_SECRET_KEY: SK
};
const env = (over) => Object.assign({}, GOODENV, over || {});

/* ---------- 1. the target guard ---------- */
t('a dedicated test project is accepted', cc.checkTarget(env()).ok === true, JSON.stringify(cc.checkTarget(env())));
t('no project set: refused', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: '' })).ok === false);
t('production project plumb-467a0 is refused', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: 'plumb-467a0' })).ok === false);
t('production project in capitals and spaces is refused', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: '  PLUMB-467A0 ' })).ok === false);
t('a project that does not look like a test project is refused', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: 'plumb-live-2' })).ok === false);
t('a project that only contains the word test inside another word is refused', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: 'plumb-latest-9' })).ok === false);
t('qa as a whole word is accepted', cc.checkTarget(env({ SITEPLUMB_TEST_PROJECT: 'siteplumb-qa' })).ok === true);
t('an app address on the live site is refused', cc.checkTarget(env({ SITEPLUMB_TEST_APP_URL: 'https://siteplumb.com/app' })).ok === false);
t('an app address that names the production project is refused', cc.checkTarget(env({ SITEPLUMB_TEST_APP_URL: 'https://plumb-467a0.web.app' })).ok === false);
t('a test app address is accepted', cc.checkTarget(env({ SITEPLUMB_TEST_APP_URL: 'https://siteplumb-test.web.app' })).ok === true);
t('a missing API key is refused', cc.checkTarget(env({ SITEPLUMB_TEST_API_KEY: '' })).ok === false);
t('a missing QA password is refused', cc.checkTarget(env({ SITEPLUMB_QA_PASSWORD: '' })).ok === false);
t('a missing test site id is refused', cc.checkTarget(env({ SITEPLUMB_TEST_SITE_ID: '' })).ok === false);
t('the mode is a dry run unless the run switch is exactly yes', cc.checkTarget(env()).mode === 'dry-run' && cc.checkTarget(env({ SITEPLUMB_CHECK_RUN: 'true' })).mode === 'dry-run' && cc.checkTarget(env({ SITEPLUMB_CHECK_RUN: 'yes' })).mode === 'run');

/* ---------- 2. the Stripe key guard ---------- */
t('an sk_test_ key is accepted', cc.checkStripeKey(SK).ok === true);
t('an sk_live_ key is refused', cc.checkStripeKey('sk_' + 'live_' + 'FAKEFAKE').ok === false);
t('a restricted key is refused', cc.checkStripeKey('rk_' + 'test_' + 'FAKEFAKE').ok === false);
t('an empty key is refused', cc.checkStripeKey('').ok === false && cc.checkStripeKey(undefined).ok === false);
t('a key with a leading space is refused (no quiet trimming)', cc.checkStripeKey(' ' + SK).ok === false);
t('the bare prefix alone is refused', cc.checkStripeKey('sk_' + 'test_').ok === false);
const rf = cc.checkStripeKey('sk_' + 'live_' + 'LEAKCHECK9999');
t('the refusal reason never repeats the key', !JSON.stringify(rf).includes('LEAKCHECK9999'));

/* ---------- 3. redaction ---------- */
const red = cc.makeRedactor([PW, SK, 'AIza' + 'FAKEKEYFAKEKEY']);
t('redactor hides the password', !red('login failed for ' + PW + ' now').includes(PW));
t('redactor hides the Stripe key', !red('Bearer ' + SK).includes(SK));
t('redactor hides a key it was not told about, by its shape', !red('oops sk_' + 'live_' + 'ABCDEF123456').includes('ABCDEF123456') && !red('x AIza' + 'SyOTHERKEY0000000000000000000000000 y').includes('OTHERKEY0000'));
t('redactor hides a bearer token and an id token', !red('Authorization: Bearer abc.def.ghi').includes('abc.def.ghi'));
t('redactor leaves plain words alone', red('payment of 1250 cents') === 'payment of 1250 cents');
t('redactor with a short secret does not blank the whole line', red('hello') === 'hello' && cc.makeRedactor(['', 'a'])('banana') === 'banana');

/* ---------- 4. the run, with mocks ---------- */
function mocks(over) {
  const calls = [];
  const a = {
    calls,
    async signIn(email, password) { calls.push('signIn'); return { uid: 'uid-qa', idToken: 'tok-1' }; },
    async stripePay(cents, key) { calls.push('stripePay'); return { id: 'pi_test_1', status: 'succeeded', amountReceived: cents, livemode: false }; },
    async recordPayment(auth, cfg, p) { calls.push('recordPayment'); return { payRef: p.payRef, amountC: p.amountC }; },
    async readInvoice(auth, cfg) { calls.push('readInvoice'); return { payments: [{ id: cfg.payRef, amountC: cfg.amountC }], totalC: 5000 }; },
    async readHist(auth, cfg) { calls.push('readHist'); return [{ kind: 'payment', refType: 'inv', payRef: cfg.payRef, amountC: cfg.amountC, no: 'T-1' }]; }
  };
  return Object.assign(a, over || {});
}
const CFG = { project: 'siteplumb-test', siteId: 'site-test-1', invoiceId: 'inv-test-1', amountC: 123, payRef: 'canary-1', email: 'qa-builder@example.test', password: PW, stripeKey: SK };

(async () => {
  let lines = [];
  const log = (s) => lines.push(String(s));
  let r = await cc.runCheck({ adapters: mocks(), config: CFG, log });
  t('a matching run is ok and exits 0', r.ok === true && r.exitCode === 0, JSON.stringify(r));
  t('a matching run prints no MISMATCH line', !lines.some((l) => /MISMATCH/.test(l)));
  t('a matching run prints a plain PASS line', lines.some((l) => /^PASS\b/.test(l)));

  const plant = async (label, over, expectText) => {
    lines = [];
    const res = await cc.runCheck({ adapters: mocks(over), config: CFG, log });
    t(label + ': exit is non-zero', res.ok === false && res.exitCode !== 0, JSON.stringify(res));
    t(label + ': a loud MISMATCH line', lines.some((l) => /^MISMATCH\b/.test(l) && (!expectText || l.includes(expectText))), lines.join(' | '));
    t(label + ': no PASS line', !lines.some((l) => /^PASS\b/.test(l)));
  };
  await plant('history amount one cent off', { async readHist() { return [{ kind: 'payment', payRef: 'canary-1', amountC: 124, no: 'T-1' }]; } }, 'history');
  await plant('history line missing', { async readHist() { return []; } }, 'history');
  await plant('history line twice', { async readHist() { const l = { kind: 'payment', payRef: 'canary-1', amountC: 123 }; return [l, l]; } }, 'history');
  await plant('history line of the wrong kind', { async readHist() { return [{ kind: 'payment_voided', payRef: 'canary-1', amountC: 123 }]; } }, 'history');
  await plant('invoice payment amount differs', { async readInvoice() { return { payments: [{ id: 'canary-1', amountC: 100 }] }; } }, 'invoice');
  await plant('invoice payment missing', { async readInvoice() { return { payments: [] }; } }, 'invoice');
  await plant('Stripe amount differs', { async stripePay(c) { return { id: 'pi_test_1', status: 'succeeded', amountReceived: c + 1, livemode: false }; } }, 'Stripe');
  await plant('Stripe payment did not succeed', { async stripePay(c) { return { id: 'pi_test_1', status: 'requires_action', amountReceived: 0, livemode: false }; } }, 'Stripe');
  await plant('Stripe says live mode', { async stripePay(c) { return { id: 'pi_1', status: 'succeeded', amountReceived: c, livemode: true }; } }, 'live');
  await plant('app recorded a different amount than asked', { async recordPayment(a, c, p) { return { payRef: p.payRef, amountC: p.amountC + 1 }; } }, 'recorded');
  await plant('non-whole-cent amount from the app', { async readHist() { return [{ kind: 'payment', payRef: 'canary-1', amountC: 1.23 }]; } }, 'history');

  /* a bad Stripe result must stop the run before the append-only ledger is written */
  for (const [label, over] of [
    ['live mode', { async stripePay(c) { return { id: 'pi_1', status: 'succeeded', amountReceived: c, livemode: true }; } }],
    ['not succeeded', { async stripePay(c) { return { id: 'pi_1', status: 'requires_action', amountReceived: 0, livemode: false }; } }],
    ['wrong amount', { async stripePay(c) { return { id: 'pi_1', status: 'succeeded', amountReceived: c + 1, livemode: false }; } }]
  ]) {
    const ms = mocks(over); await cc.runCheck({ adapters: ms, config: CFG, log: () => {} });
    t('Stripe ' + label + ': the app is never written to', !ms.calls.includes('recordPayment'), ms.calls.join());
  }

  lines = [];
  r = await cc.runCheck({ adapters: mocks({ async signIn() { throw new Error('auth/wrong-password for ' + PW + ' with ' + SK); } }), config: CFG, log });
  t('a failed sign-in is a non-zero exit', r.ok === false && r.exitCode !== 0);
  t('a failed sign-in prints a loud FAILED line, not a quiet pass', lines.some((l) => /^(FAILED|MISMATCH)\b/.test(l)) && !lines.some((l) => /^PASS\b/.test(l)));
  t('a failed sign-in never prints the password or key', !lines.join('\n').includes(PW) && !lines.join('\n').includes(SK), lines.join(' | '));

  const m = mocks();
  await cc.runCheck({ adapters: m, config: Object.assign({}, CFG, { project: 'plumb-467a0' }), log: () => {} }).then(
    (x) => t('runCheck itself refuses the production project, calling nothing', x.ok === false && m.calls.length === 0, JSON.stringify(m.calls)),
    () => t('runCheck itself refuses the production project, calling nothing', m.calls.length === 0)
  );
  const m2 = mocks();
  const x2 = await cc.runCheck({ adapters: m2, config: Object.assign({}, CFG, { stripeKey: 'sk_' + 'live_' + 'FAKE' }), log: () => {} });
  t('runCheck itself refuses a live Stripe key, before any call', x2.ok === false && m2.calls.length === 0, JSON.stringify(m2.calls));
  const m3 = mocks();
  const x3 = await cc.runCheck({ adapters: m3, config: Object.assign({}, CFG, { amountC: 12.5 }), log: () => {} });
  t('runCheck refuses an amount that is not whole cents', x3.ok === false && m3.calls.length === 0);
  const x4 = await cc.runCheck({ adapters: mocks(), config: Object.assign({}, CFG, { amountC: 5000000 }), log: () => {} });
  t('runCheck refuses a fake payment above the small test ceiling', x4.ok === false);

  /* the order of events: sign in, then Stripe, then the app records, then it reads both places */
  const m5 = mocks(); await cc.runCheck({ adapters: m5, config: CFG, log: () => {} });
  t('calls run in order: sign in, Stripe, record, read invoice, read history', m5.calls.join() === 'signIn,stripePay,recordPayment,readInvoice,readHist', m5.calls.join());

  /* ---------- the main entry: dry run by default ---------- */
  const out = []; const m6 = mocks();
  let code = await cc.main({ env: env(), adapters: m6, log: (s) => out.push(s) });
  t('main with a good test target but no run switch is a dry run: exit 0, nothing called', code === 0 && m6.calls.length === 0 && out.some((l) => /dry run/i.test(l)), m6.calls.join());
  t('the dry run says what a real run would do', out.some((l) => /would/i.test(l)));
  const out7 = []; const m7 = mocks();
  code = await cc.main({ env: env({ SITEPLUMB_CHECK_RUN: 'yes' }), adapters: m7, log: (s) => out7.push(s) });
  t('main with the run switch runs the check and exits 0 on a match', code === 0 && m7.calls.length === 5, m7.calls.join());
  const out8 = []; const m8 = mocks();
  code = await cc.main({ env: env({ SITEPLUMB_CHECK_RUN: 'yes', SITEPLUMB_TEST_PROJECT: 'plumb-467a0' }), adapters: m8, log: (s) => out8.push(s) });
  t('main refuses the production project even with the run switch: exit 2, nothing called', code === 2 && m8.calls.length === 0 && out8.some((l) => /^REFUSED\b/.test(l)));
  const out9 = []; const m9 = mocks();
  code = await cc.main({ env: env({ SITEPLUMB_CHECK_RUN: 'yes', STRIPE_TEST_SECRET_KEY: 'sk_' + 'live_' + 'FAKE' }), adapters: m9, log: (s) => out9.push(s) });
  t('main refuses a live Stripe key even with the run switch: exit 2, nothing called', code === 2 && m9.calls.length === 0 && out9.some((l) => /^REFUSED\b/.test(l)));
  const all = out.concat(out7, out8, out9).join('\n');
  t('main output never holds the password, the Stripe key or the API key', !all.includes(PW) && !all.includes(SK) && !all.includes('FAKEKEYFAKEKEY') && !all.includes('sk_' + 'live_' + 'FAKE'));
  const outA = []; const mA = mocks({ async readHist() { return []; } });
  code = await cc.main({ env: env({ SITEPLUMB_CHECK_RUN: 'yes' }), adapters: mA, log: (s) => outA.push(s) });
  t('main exits 1 on a planted mismatch and prints MISMATCH', code === 1 && outA.some((l) => /^MISMATCH\b/.test(l)));
  const outB = []; const mB = mocks({ async signIn() { throw new Error('boom ' + PW); } });
  code = await cc.main({ env: env({ SITEPLUMB_CHECK_RUN: 'yes' }), adapters: mB, log: (s) => outB.push(s) });
  t('main exits non-zero on a crash and never prints the password', code !== 0 && !outB.join('\n').includes(PW));

  /* ---------- the post-release ledger canary profile (brief 12/9, batch 12/16c) ---------- */
  /* The canary is the same core with SITEPLUMB_CHECK_PROFILE=canary. These prove, with mocks only, that the canary
   * passes on a matching paper trail and fails loudly on a mismatched one, and that it says it is the canary. */
  const CANARY = { SITEPLUMB_CHECK_RUN: 'yes', SITEPLUMB_CHECK_PROFILE: 'canary' };
  const outC = []; const mC = mocks();
  code = await cc.main({ env: env(CANARY), adapters: mC, log: (s) => outC.push(s) });
  t('canary on a matching paper trail: exit 0 and a PASS line', code === 0 && outC.some((l) => /^PASS\b/.test(l)) && !outC.some((l) => /MISMATCH/.test(l)), outC.join(' | '));
  t('canary names itself in the run line', outC.some((l) => /^RUN \(canary\)/.test(l)), outC.join(' | '));
  let canaryRef = '';
  const mR = mocks({ async recordPayment(a, c, p) { canaryRef = p.payRef; return { payRef: p.payRef, amountC: p.amountC }; } });
  await cc.main({ env: env(CANARY), adapters: mR, log: () => {} });
  t('the canary payment reference says canary, so its test row is easy to find', /^check-canary-/.test(canaryRef), canaryRef);
  for (const [label, over] of [
    ['paper trail one cent off', { async readHist(a, c) { return [{ kind: 'payment', payRef: c.payRef, amountC: c.amountC + 1 }]; } }],
    ['paper trail line missing', { async readHist() { return []; } }],
    ['paper trail line written twice', { async readHist(a, c) { const l = { kind: 'payment', payRef: c.payRef, amountC: c.amountC }; return [l, l]; } }]
  ]) {
    const o = []; const mm = mocks(over);
    const cx = await cc.main({ env: env(CANARY), adapters: mm, log: (s) => o.push(s) });
    t('canary on a ' + label + ': exit 1, a loud MISMATCH line, no PASS', cx === 1 && o.some((l) => /^MISMATCH\b/.test(l)) && !o.some((l) => /^PASS\b/.test(l)), cx + ' ' + o.join(' | '));
  }
  const mP = mocks();
  code = await cc.main({ env: env(Object.assign({}, CANARY, { SITEPLUMB_TEST_PROJECT: 'plumb-467a0' })), adapters: mP, log: () => {} });
  t('canary refuses the production project: exit 2, nothing called', code === 2 && mP.calls.length === 0, mP.calls.join());
  const oN = [];
  code = await cc.main({ env: env(CANARY), log: (s) => oN.push(s) });
  t('canary with the real adapters refuses while the app write is not wired: exit 2, nothing sent', code === 2 && oN.some((l) => /^REFUSED\b/.test(l) && /not wired/.test(l)), code + ' ' + oN.join(' | '));

  /* ---------- the real adapters, against a fake fetch ---------- */
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url: String(url), init: init || {} });
    const u = String(url);
    if (u.includes('/sites/missing/')) return { ok: false, status: 404, json: async () => ({ error: { message: 'no ' + PW } }) };
    if (u.includes('accounts:signInWithPassword')) return { ok: true, status: 200, json: async () => ({ localId: 'uid-qa', idToken: 'tok-real' }) };
    if (u.includes('/hist')) return { ok: true, status: 200, json: async () => ({ documents: [{ name: 'x/hist/e1_0', fields: { kind: { stringValue: 'payment' }, payRef: { stringValue: 'canary-1' }, amountC: { integerValue: '123' }, no: { stringValue: 'T-1' } } }] }) };
    if (u.includes('/inv/')) return { ok: true, status: 200, json: async () => ({ fields: { data: { mapValue: { fields: { payments: { arrayValue: { values: [{ mapValue: { fields: { id: { stringValue: 'canary-1' }, amountC: { integerValue: '123' } } } }] } } } } } } }) };
    if (u.includes('api.stripe.com')) return { ok: true, status: 200, json: async () => ({ id: 'pi_test_9', status: 'succeeded', amount_received: 123, livemode: false }) };
    return { ok: false, status: 404, json: async () => ({ error: { message: 'no ' + PW } }) };
  };
  const real = cc.makeRealAdapters({ fetch: fakeFetch, apiKey: 'AIza' + 'FAKEKEYFAKEKEY' });
  const au = await real.signIn('qa-builder@example.test', PW);
  t('real signIn returns the uid and token from the sign-in answer', au.uid === 'uid-qa' && au.idToken === 'tok-real');
  const si = seen.find((s) => s.url.includes('signInWithPassword'));
  t('real signIn talks to the Google sign-in address with the project key', si && si.url.startsWith('https://identitytoolkit.googleapis.com/') && si.url.includes('key='));
  const hist = await real.readHist(au, CFG);
  t('real readHist decodes Firestore fields into plain values, cents as numbers', hist.length === 1 && hist[0].amountC === 123 && hist[0].payRef === 'canary-1' && hist[0].kind === 'payment', JSON.stringify(hist));
  const hu = seen.find((s) => s.url.includes('/hist')).url;
  t('real readHist reads only the dedicated test project and test site', hu.includes('/projects/siteplumb-test/') && hu.includes('/sites/site-test-1/hist'), hu);
  const inv = await real.readInvoice(au, CFG);
  t('real readInvoice decodes the payments list', inv.payments.length === 1 && inv.payments[0].amountC === 123, JSON.stringify(inv));
  const sp = await real.stripePay(123, SK);
  t('real stripePay returns the facts the check needs', sp.status === 'succeeded' && sp.amountReceived === 123 && sp.livemode === false);
  const sc = seen.find((s) => s.url.includes('api.stripe.com'));
  t('real stripePay uses the test key only in the Authorization header, never in the address', sc && /^Bearer /.test(sc.init.headers.Authorization) && !sc.url.includes(SK));
  t('real stripePay refuses a live key itself, sending nothing', await real.stripePay(123, 'sk_' + 'live_' + 'FAKE').then(() => false, () => true));
  let errText = '';
  await real.readHist({ uid: 'u', idToken: 'tok' }, Object.assign({}, CFG, { siteId: 'missing' })).catch((e) => { errText = String(e.message); });
  t('a failed real read raises an error that does not hold the password', errText !== '' && !errText.includes(PW), errText);
  const wr = await real.recordPayment(au, CFG, { payRef: 'canary-1', amountC: 123 }).then(() => 'wrote', (e) => String(e.message));
  t('the app write step is not wired yet and says so plainly (no guessed money write)', /not wired/i.test(wr), wr);

  /* ---------- the command line, as a real process, with no network and no secrets ---------- */
  const cli = path.join(ROOT, 'scripts', 'customer-check.mjs');
  const run = (e) => cp.spawnSync(process.execPath, [cli], { env: Object.assign({ PATH: process.env.PATH }, e), encoding: 'utf8', timeout: 20000 });
  let p = run({});
  t('the command line with nothing set refuses: exit 2 and a REFUSED line', p.status === 2 && /REFUSED/.test(p.stdout + p.stderr), p.status + ' ' + p.stdout + p.stderr);
  p = run(Object.assign({}, GOODENV, { SITEPLUMB_TEST_PROJECT: 'plumb-467a0', SITEPLUMB_CHECK_RUN: 'yes' }));
  t('the command line refuses the production project: exit 2', p.status === 2 && /REFUSED/.test(p.stdout), p.status + ' ' + p.stdout);
  p = run(Object.assign({}, GOODENV, { STRIPE_TEST_SECRET_KEY: 'sk_' + 'live_' + 'FAKEFAKE', SITEPLUMB_CHECK_RUN: 'yes' }));
  t('the command line refuses a live Stripe key: exit 2', p.status === 2 && /REFUSED/.test(p.stdout), p.status + ' ' + p.stdout);
  p = run(GOODENV);
  t('the command line with a good test target and no run switch is a dry run: exit 0', p.status === 0 && /dry run/i.test(p.stdout), p.status + ' ' + p.stdout + p.stderr);
  const cliAll = [run({}), run(GOODENV), run(Object.assign({}, GOODENV, { SITEPLUMB_TEST_PROJECT: 'plumb-467a0' })), run(Object.assign({}, GOODENV, { STRIPE_TEST_SECRET_KEY: 'sk_' + 'live_' + 'FAKEFAKE' }))].map((x) => x.stdout + x.stderr).join('\n');
  t('the command line output never holds the password, the Stripe key or the API key', !cliAll.includes(PW) && !cliAll.includes(SK) && !cliAll.includes('FAKEKEYFAKEKEY') && !cliAll.includes('FAKEFAKE'));

  /* ---------- nothing schedules it, no AI in it ---------- */
  const wfDir = path.join(ROOT, '.github', 'workflows');
  const hit = fs.readdirSync(wfDir).filter((f) => /customer-check|customerCheck|ledgerCanary/i.test(fs.readFileSync(path.join(wfDir, f), 'utf8')));
  t('no workflow file runs or schedules the customer check yet', hit.length === 0, hit.join(', '));
  const src = ['scripts/customer-check.mjs', 'scripts/lib/customerCheck.cjs'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  t('no AI or model calls in the check', !/anthropic|openai|claude|gpt-|llm/i.test(src.replace(/no AI[^\n]*/gi, '')));
  t('the production project id appears only as a refusal, never as a target', (src.match(/plumb-467a0/g) || []).length >= 1 && !/projectId:\s*['"]plumb-467a0/.test(src));
  t('no key or password is written to a file by the script', !/writeFile|appendFile|createWriteStream/.test(src));

  console.log(fails ? '\n' + fails + ' check(s) FAILED' : '\nall customer check tests passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
