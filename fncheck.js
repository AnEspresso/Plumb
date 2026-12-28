/* Plumb server checks — runs under: firebase emulators:exec --only firestore "node fncheck.js"
   A local mock stands in for Intuit; the Firestore emulator holds real docs.
   Covers: token exchange + rotating refresh, vendor/customer/account dedupe,
   purchase payloads, export idempotency + write-back, membership gate, telemetry owner gate,
   a company's early houses (billing), who may read the company record after a house changes. */
'use strict';
/* 2.571.0: Cloud Functions run in UTC; pin it so this runs like the server on any laptop.
   MB10 (Dec 19 2026): toISODate no longer reads the server's day, it uses the builder's zone (default Michigan). */
process.env.TZ = 'UTC';
const http = require('http');
const assert = require('assert');
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = 'demo-plumb-rules';
process.env.INTUIT_CLIENT_ID = 'test-id';
process.env.INTUIT_CLIENT_SECRET = 'test-secret';

const admin = require('./functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: 'demo-plumb-rules' });
const db = admin.firestore();

let PASS = 0; const FAILS = [];
const t = (name, ok, detail) => { if (ok) PASS++; else FAILS.push(name + (detail ? ' — ' + detail : '')); };

/* ── mock Intuit ── */
const state = { tokens: 0, refreshes: 0, purchases: [], vendors: {}, customers: {}, accounts: {}, nextId: 100, expireAccess: false };
const server = http.createServer((req, res) => {
  let buf = ''; req.on('data', c => buf += c); req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/tokens') {
      const p = new URLSearchParams(buf);
      if (p.get('grant_type') === 'authorization_code') { state.tokens++; return send(200, { access_token: 'acc1', refresh_token: 'ref1', expires_in: 3600 }); }
      state.refreshes++;
      return send(200, { access_token: 'acc' + (state.refreshes + 1), refresh_token: 'ref' + (state.refreshes + 1), expires_in: 3600 });
    }
    if (url.pathname.includes('/query')) {
      const q = decodeURIComponent(url.searchParams.get('query') || '');
      const m = /select Id from (\w+) where (?:DisplayName|Name) = '(.*)'/.exec(q);
      const bag = { Vendor: state.vendors, Customer: state.customers, Account: state.accounts }[m[1]];
      const name = m[2].replace(/\\'/g, "'");
      return send(200, { QueryResponse: bag[name] ? { [m[1]]: [{ Id: bag[name] }] } : {} });
    }
    const auth = req.headers.authorization || '';
    if (url.pathname.includes('/vendor')) { const b = JSON.parse(buf); const id = String(state.nextId++); state.vendors[b.DisplayName] = id; return send(200, { Vendor: { Id: id } }); }
    if (url.pathname.includes('/customer')) { const b = JSON.parse(buf); const id = String(state.nextId++); state.customers[b.DisplayName] = id; return send(200, { Customer: { Id: id } }); }
    if (url.pathname.includes('/account')) { const b = JSON.parse(buf); const id = String(state.nextId++); state.accounts[b.Name] = id; return send(200, { Account: { Id: id } }); }
    if (url.pathname.includes('/purchase')) {
      if (state.expireAccess && auth === 'Bearer acc1') return send(401, { fault: 'expired' });
      const b = JSON.parse(buf); const id = 'P' + (state.nextId++); state.purchases.push({ id, body: b, auth }); return send(200, { Purchase: { Id: id } });
    }
    if (url.pathname.includes('/companyinfo')) return send(200, { CompanyInfo: { CompanyName: 'Mock Builders LLC' } });
    send(404, { err: req.url });
  });
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  process.env.QB_TOKEN_URL = base + '/tokens';
  process.env.QB_API_BASE = base;

  const qbo = require('./functions/lib/qbo');
  const { exportCosts, requireBuilder, toISODate } = require('./functions/lib/exportCosts');

  /* token exchange + storage */
  const j = await qbo.exchangeCode('thecode', 'https://cb');
  t('code exchange returns a token pair', j.access_token === 'acc1' && j.refresh_token === 'ref1');
  await db.collection('qb').doc('u1').set({ realmId: 'R9', accessToken: 'acc1', refreshToken: 'ref1', expiresAt: Date.now() + 3600e3, env: 'sandbox' });

  /* seed a site owned by u1, with two exportable actuals + one line + one already-exported */
  await db.collection('sites').doc('s1').set({ meta: { street: '288 Calderwood Ln', city: 'Ferndale' }, members: { u1: 'builder', uclient: 'client', usub: 'sub' }, memberUids: ['u1', 'uclient', 'usub'] }); // REAL shapes: street in meta map, members as strings
  const costs = db.collection('sites').doc('s1').collection('costs');
  await costs.doc('c1').set({ data: { id: 'c1', rt: 'line', label: 'Plumbing', budget: 24000 }, updatedAt: 1, updatedBy: 'devA' });
  await costs.doc('ca1').set({ data: { id: 'ca1', rt: 'actual', kind: 'spent', amount: 17500, payee: 'Hollis Excavating', note: 'mobilization, "phase 1"', t: Date.parse('2026-06-01T16:00:00Z') }, updatedAt: 1, updatedBy: 'devA' });
  await costs.doc('ca2').set({ data: { id: 'ca2', rt: 'actual', kind: 'committed', amount: 26500, payee: 'Clearwater Plumbing', t: Date.parse('2026-06-20') }, updatedAt: 1, updatedBy: 'devA' });
  await costs.doc('ca3').set({ data: { id: 'ca3', rt: 'actual', kind: 'spent', amount: 500, payee: 'Hollis Excavating', qbId: 'P1', t: Date.now() }, updatedAt: 1, updatedBy: 'devA' });

  /* gates */
  t('membership gate: client STRING denied (production shape)', requireBuilder({ members: { u2: 'client' } }, 'u2') === false);
  t('membership gate: sub STRING denied', requireBuilder({ members: { u3: 'sub' } }, 'u3') === false);
  t('membership gate: builder STRING allowed', requireBuilder({ members: { u1: 'builder' } }, 'u1') === true);
  t('membership gate: legacy object shape still judged by role', requireBuilder({ members: { u4: { role: 'client' } } }, 'u4') === false && requireBuilder({ members: { u5: { role: 'builder' } } }, 'u5') === true);
  t('membership gate: stranger denied', requireBuilder({ members: {} }, 'zz') === false);
  t('date formatting', toISODate(Date.parse('2026-06-01T12:00:00')) === '2026-06-01');
  /* MB10: the day in the builder's zone, not the server's UTC day (8 PM in Michigan on Dec 16 is 01:00 UTC on Dec 17) */
  t('MB10 a cost at 8 PM in Michigan keeps its day', toISODate(Date.parse('2026-12-17T01:00:00Z')) === '2026-12-16' && toISODate(Date.parse('2026-12-17T01:00:00Z'), 'America/Los_Angeles') === '2026-12-16' && toISODate(Date.parse('2026-12-17T01:00:00Z'), 'UTC') === '2026-12-17');
  await db.collection('qb').doc('u2').set({ realmId: 'R9', accessToken: 'accX', refreshToken: 'refX', expiresAt: Date.now() + 3600e3 });
  const r0 = await exportCosts(db, 'u2', 's1');
  t('non-member export refused even when connected', r0.ok === false && r0.reason === 'not-your-site', JSON.stringify(r0));
  await db.collection('qb').doc('uclient').set({ realmId: 'R9', accessToken: 'accC', refreshToken: 'refC', expiresAt: Date.now() + 3600e3 });
  const rc = await exportCosts(db, 'uclient', 's1');
  t('HOMEOWNER member with own QB refused — costs stay private to the builder', rc.ok === false && rc.reason === 'not-your-site', JSON.stringify(rc));
  /* MB9: the house is checked before the connection, so the unconnected sender is a builder on their own house */
  await db.collection('sites').doc('s0').set({ meta: { street: '3 Ash Ct' }, members: { 'u-noqb': 'builder' }, memberUids: ['u-noqb'] });
  const rn = await exportCosts(db, 'u-noqb', 's0');
  t('unconnected user refused', rn.ok === false && rn.reason === 'not-connected', JSON.stringify(rn));

  /* first export */
  const r1 = await exportCosts(db, 'u1', 's1');
  t('export creates the pending PAYMENT only, skips the exported one', r1.ok && r1.created === 1 && r1.skipped === 1 && r1.failures.length === 0, JSON.stringify(r1));
  t('signed contracts never become Purchases', !state.purchases.some(x => x.body.PrivateNote.includes('plumb:ca2')));
  const ca2 = (await costs.doc('ca2').get()).data();
  t('contract doc untouched by export (no qbId ever)', !ca2.data.qbId && ca2.updatedBy === 'devA', JSON.stringify(ca2.data));
  t('vendor created for the paid payee only', Object.keys(state.vendors).length === 1 && !!state.vendors['Hollis Excavating']);
  t('customer = the site street', !!state.customers['288 Calderwood Ln']);
  t('accounts created once (clearing + expense)', !!state.accounts['Plumb Clearing'] && !!state.accounts['Construction Costs (Plumb)']);
  const p = state.purchases.find(x => x.body.PrivateNote.includes('plumb:ca1'));
  t('purchase carries amount/date/vendor/customer', p && p.body.Line[0].Amount === 17500 && p.body.TxnDate === '2026-06-01' &&
    p.body.EntityRef.value === state.vendors['Hollis Excavating'] && p.body.Line[0].AccountBasedExpenseLineDetail.CustomerRef.value === state.customers['288 Calderwood Ln'], p && JSON.stringify(p.body).slice(0, 200));
  const ca1 = (await costs.doc('ca1').get()).data();
  t('write-back marks the cost with qbId via server identity', !!ca1.data.qbId && ca1.updatedBy === 'server' && ca1.data.amount === 17500 && ca1.data.payee === 'Hollis Excavating');

  /* idempotency */
  const r2 = await exportCosts(db, 'u1', 's1');
  t('second run creates nothing', r2.created === 0 && r2.skipped === 2, JSON.stringify(r2));
  t('mock saw exactly one purchase total', state.purchases.length === 1);

  /* rotating refresh: expire access, force a 401-free path via freshTokens expiry */
  await db.collection('qb').doc('u1').set({ expiresAt: Date.now() - 1000 }, { merge: true });
  await costs.doc('ca4').set({ data: { id: 'ca4', rt: 'actual', kind: 'spent', amount: 42, payee: 'Hollis Excavating', t: Date.now() }, updatedAt: 1, updatedBy: 'devA' });
  const r3 = await exportCosts(db, 'u1', 's1');
  const tok = (await db.collection('qb').doc('u1').get()).data();
  t('expired access refreshes and persists the ROTATED pair', r3.created === 1 && state.refreshes === 1 && tok.refreshToken === 'ref2' && tok.accessToken === 'acc2', JSON.stringify({ r3, refreshes: state.refreshes, ref: tok.refreshToken }));


  /* ── MB9 (issue #373): one QuickBooks connection per company, on real Firestore queries ── */
  {
    const { adoptLegacy, resolve } = require('./functions/lib/qbCompany');
    await db.collection('orgs').doc('O9').set({ id: 'O9', owner: 'mA', members: { mA: 'builder', mB: 'builder', mC: 'builder' }, moneyCo: { mB: true } });
    await db.collection('sites').doc('m1').set({ meta: { org: 'O9', street: '5 Cedar Ln', memberInfo: { mB: { name: 'Bea', rpRole: 'office', gates: { moneyCo: true } }, mC: { name: 'Cal', rpRole: 'superintendent', gates: {} } } },
      members: { mA: 'builder', mB: 'builder', mC: 'builder' }, memberUids: ['mA', 'mB', 'mC'] });
    await db.collection('sites').doc('m1').collection('costs').doc('k1').set({ data: { id: 'k1', rt: 'actual', kind: 'spent', amount: 900, payee: 'Cedar Supply', t: Date.parse('2026-06-02T16:00:00Z') }, updatedAt: 1, updatedBy: 'devA' });
    await db.collection('qb').doc('mA').set({ realmId: 'R-CO', accessToken: 'accM', refreshToken: 'refM', expiresAt: Date.now() + 3600e3, env: 'sandbox', company: 'Cedar Homes' });
    const cB = await resolve(db, 'mB', {});
    t('MB9 an older app (no company id): the company is found from the houses', cB.scope === 'company' && cB.key === 'O9', JSON.stringify(cB.error || cB.key));
    t('MB9 a builder in the company without Money is refused', (await resolve(db, 'mC', { orgId: 'O9' })).error === 'no-money-access');
    t('MB9 someone outside the company is refused', (await resolve(db, 'u1', { orgId: 'O9' })).error === 'not-your-company');
    const before = state.purchases.length;
    const rm = await exportCosts(db, 'mB', 'm1');
    t('MB9 the bookkeeper sends with the owner\'s connection, moved to the company', rm.ok && rm.created === 1 && (await db.collection('qb').doc('O9').get()).data().realmId === 'R-CO' && !(await db.collection('qb').doc('mA').get()).exists, JSON.stringify(rm));
    t('MB9 the purchase reached QuickBooks', state.purchases.length === before + 1);
    t('MB9 nothing moves twice', (await adoptLegacy(db, await resolve(db, 'mA', { orgId: 'O9' }), 'mA', 'Alex')) === '');
  }

  /* ── account deletion lifecycle (real cloud shapes: project under meta, string members) ── */
  const { deleteAccount } = require('./functions/lib/deleteAccount');
  await db.collection('sites').doc('sD').set({ meta: { street: '12 Maple Ct' }, mode: 'live', members: { dU: 'builder', h2: 'client' }, memberUids: ['dU', 'h2'], memberInfo: { dU: { name: 'Del' }, h2: { name: 'Hank' } } });
  await db.collection('sites').doc('sD').collection('items').doc('i1').set({ data: { id: 'i1' }, updatedAt: 1 });
  await db.collection('sites').doc('sD').collection('costs').doc('c9').set({ data: { id: 'c9' }, updatedAt: 1 });
  await db.collection('sites').doc('sE').set({ meta: { street: '44 Birch Rd' }, mode: 'live', members: { bZ: 'builder', dU: 'sub' }, memberUids: ['bZ', 'dU'], memberInfo: { bZ: {}, dU: { name: 'Del', trade: 'HVAC' } } });
  await db.collection('qb').doc('dU').set({ refreshToken: 'r', realmId: 'R1' });
  await db.collection('users').doc('dU').set({ name: 'Del', email: 'del@x.test' });
  /* #519: a gate code and a texted link on the house they run alone, and their company's crew list */
  await db.collection('sites').doc('sD').collection('docs').doc('site-access').set({ data: { id: 'site-access', aud: 'subs', gate: '4417' } });
  await db.collection('packets').doc('tokD').set({ siteId: 'sD', createdBy: 'dU', expires: Date.now() + 864e5 });
  await db.collection('packets').doc('tokE').set({ siteId: 'sE', createdBy: 'bZ', expires: Date.now() + 864e5 });
  await db.collection('orgs').doc('oD').set({ owner: 'dU', members: { dU: 'builder' }, prefs: { subRoster: [{ name: 'Ace' }] } });
  await db.collection('telemetry').doc('devD').set({ uid: 'dU', device: 'devD' });
  await db.collection('telemetry').doc('devD').collection('events').add({ name: 'e', uid: 'dU', t: 1 });
  await db.collection('invites').doc('PB-1').collection('claims').doc('dU').set({ email: 'del@x.test', name: 'Del' });
  await db.collection('invites').doc('PB-DEL2').set({ createdBy: 'dU', role: 'client', siteId: 'x' });
  await db.collection('invitePreviews').doc('PB-DEL2').set({ builder: 'Del Homes', street: '1 Gone St' });
  const authMock = { deleted: [], async deleteUser(u) { this.deleted.push(u); } };
  const bucketMock = { prefixes: [], async deleteFiles(o) { this.prefixes.push(o.prefix); } };

  const pv = await deleteAccount(db, authMock, bucketMock, 'dU', false, 'del@x.test');
  t('delete preview names the built site from meta', pv.ok && pv.preview.ownedSites.length === 1 && pv.preview.ownedSites[0] === '12 Maple Ct', JSON.stringify(pv));
  t('delete preview counts the sub membership + sees qb (string sub never cascades)', pv.preview.memberSites === 1 && pv.preview.qb === true);
  t('preview touches nothing', (await db.collection('sites').doc('sD').get()).exists && authMock.deleted.length === 0);

  /* F5 (Peter, 12/19/2026): a live house the builder ran alone is kept read-only for 90 days (the daily sweep erases it
     later, houseRetire.test.js). A house the builder had already deleted (tombstoned) is still erased the same day. */
  await db.collection('sites').doc('sG').set({ meta: { street: '7 Gone Way', deleted: 1 }, mode: 'live', members: { dU: 'builder' }, memberUids: ['dU'] });
  await db.collection('sites').doc('sG').collection('items').doc('g1').set({ data: { id: 'g1' }, updatedAt: 1 });
  await db.collection('sites').doc('sG').collection('costs').doc('g2').set({ data: { id: 'g2' }, updatedAt: 1 });
  const DAY_MS = 864e5;
  const ex = await deleteAccount(db, authMock, bucketMock, 'dU', true, 'del@x.test');
  t('execute reports the work (one house kept read-only, one deleted house erased)', ex.ok && ex.retired === 1 && ex.deleted.sites === 1 && ex.deleted.memberships === 1, JSON.stringify(ex));
  const sD = (await db.collection('sites').doc('sD').get()).data();
  t('sole-builder house kept that day with its subcollections', !!sD && !(await db.collection('sites').doc('sD').collection('items').get()).empty && !(await db.collection('sites').doc('sD').collection('costs').get()).empty && sD.meta.street === '12 Maple Ct', JSON.stringify(sD));
  const bill = (sD && sD.bill) || {};
  t('kept house is marked retired and read-only, purge in 90 days', bill.retired === true && bill.open === false && bill.org === null && Number.isInteger(bill.purgeAt) && bill.purgeAt - bill.at === 90 * DAY_MS, JSON.stringify(bill));
  t('builder steps off the kept house, the homeowner stays', !!sD && !(sD.memberUids || []).includes('dU') && (sD.members || {}).dU === undefined && (sD.memberInfo || {}).dU === undefined && sD.members.h2 === 'client' && (sD.memberUids || []).includes('h2'), JSON.stringify(sD));
  const rec = (await db.collection('retired').doc('sD').get()).data();
  t('server-only purge record keeps the date and the builder email', !!rec && rec.purgeAt === bill.purgeAt && rec.builderEmail === 'del@x.test' && rec.builderUid === 'dU', JSON.stringify(rec));
  t('deleted (tombstoned) house destroyed with its subcollections', !(await db.collection('sites').doc('sG').get()).exists && (await db.collection('sites').doc('sG').collection('items').get()).empty && (await db.collection('sites').doc('sG').collection('costs').get()).empty);
  t('storage prefix cleared for the destroyed house only, the kept house keeps its files', bucketMock.prefixes.length === 1 && bucketMock.prefixes[0] === 'live/sites/sG/', JSON.stringify(bucketMock.prefixes));
  const sE = (await db.collection('sites').doc('sE').get()).data();
  t('membership stripped, project intact', !(sE.memberUids || []).includes('dU') && sE.members.dU === undefined && sE.memberInfo.dU === undefined && sE.members.bZ === 'builder' && sE.meta.street === '44 Birch Rd', JSON.stringify(sE));
  const tD = (await db.collection('packets').doc('tokD').get()).data(), tE = (await db.collection('packets').doc('tokE').get()).data();
  t('#519 the kept house loses its gate code and its texted links the same day, another house keeps its link', !(await db.collection('sites').doc('sD').collection('docs').doc('site-access').get()).exists && tD.revoked === true && tD.expires < Date.now() && tE.revoked === undefined, JSON.stringify([tD, tE]));
  const oD = (await db.collection('orgs').doc('oD').get()).data();
  t('#519 the crew list goes with the last builder, the company record stays', !!oD && oD.owner === 'dU' && !('prefs' in oD), JSON.stringify(oD));
  t('qb tokens gone', !(await db.collection('qb').doc('dU').get()).exists);
  t('profile doc gone', !(await db.collection('users').doc('dU').get()).exists);
  t('uid-stamped telemetry gone (doc + events)', !(await db.collection('telemetry').doc('devD').get()).exists && (await db.collection('telemetry').doc('devD').collection('events').get()).empty);
  t('invite claim carrying their email gone', !(await db.collection('invites').doc('PB-1').collection('claims').doc('dU').get()).exists);
  t('join-screen preview of an invite they sent gone', !(await db.collection('invitePreviews').doc('PB-DEL2').get()).exists);
  t('auth user deleted, exactly once, last', authMock.deleted.length === 1 && authMock.deleted[0] === 'dU');

  /* P2-5: a cleanup step that fails is logged, and the erasure still completes (F5: on a house the builder had already
     deleted, the one kind account delete still erases the same day) */
  await db.collection('sites').doc('sF').set({ meta: { street: '9 Fail Ln', deleted: 1 }, mode: 'live', members: { fU: 'builder' }, memberUids: ['fU'] });
  await db.collection('users').doc('fU').set({ name: 'Fay' });
  const failBucket = { async deleteFiles() { throw new Error('storage unavailable'); } };
  const failAuth = { deleted: [], async deleteUser(u) { this.deleted.push(u); } };
  const logged = [];
  const fx = await deleteAccount(db, failAuth, failBucket, 'fU', true, '', e => logged.push(e));
  t('failed file cleanup is logged with its step and error', logged.length === 1 && logged[0].step === 'storage files (sF)' && logged[0].uid === 'fU' && /storage unavailable/.test(logged[0].error), JSON.stringify(logged));
  t('failed file cleanup is reported back', JSON.stringify(fx.cleanupFailed) === JSON.stringify(['storage files (sF)']), JSON.stringify(fx));
  t('deletion still completes past the failed step', fx.ok && !(await db.collection('sites').doc('sF').get()).exists && !(await db.collection('users').doc('fU').get()).exists && failAuth.deleted.length === 1 && failAuth.deleted[0] === 'fU');
  t('a clean run logs nothing and reports no failures', ex.cleanupFailed === undefined);

  /* Billing: a company's early houses count toward it once its record exists, on real Firestore transactions and queries.
     The house, the company record, both triggers and a plan land in every order, at once, and twice. */
  const billing = require('./functions/lib/billing');
  await db.doc('settings/billing').set({ mode: 'live' });
  const ends = new Set();
  for (let i = 0; i < 12; i++) {
    const org = 'bo' + i, own = 'bu' + i, h = n => 'bh' + i + '_' + n;
    const site = u => ({ mode: 'live', meta: { org }, members: { [u]: 'builder' }, memberUids: [u] });
    const start = async (n, u) => { await db.doc('sites/' + h(n)).set(site(u)); return billing.onHouseCreated(db, h(n), site(u), { authId: u }); };
    const company = async () => { await db.doc('orgs/' + org).set({ owner: own, members: { [own]: 'builder', ['bt' + i]: 'builder' } }); return billing.onCompanyCreated(db, org); };
    if (i % 3 === 0) { await start(1, own); await company(); } else if (i % 3 === 1) { await company(); await start(1, own); } else await Promise.all([start(1, own), company()]);
    await Promise.all([start(2, 'bt' + i), billing.onCompanyCreated(db, org), billing.onHouseCreated(db, h(1), site(own), { authId: own })]);
    const read = async p => (await db.doc(p).get()).data() || {};
    const b = await read('billing/' + org), before = [await read('sites/' + h(1)), await read('sites/' + h(2))].map(x => x.bill);
    await db.doc('billing/' + org).set({ state: 'subscribed' }, { merge: true });
    await billing.restampHouses(db, org, await read('billing/' + org));
    ends.add(JSON.stringify([b.housesStarted, b.firstHouse === h(1), before.map(x => x && [x.org === org, x.open]),
      (await read('sites/' + h(1))).bill.open, (await read('sites/' + h(2))).bill.open]));
  }
  t('billing: house one and the company record in any order end the same (2 counted, one free, a plan opens both)',
    ends.size === 1 && ends.has(JSON.stringify([2, true, [[true, true], [true, false]], true, true])), [...ends].join(' | '));

  /* The company record follows its houses with no phone involved. Each person reads and writes through the real rules (REST,
     the emulator's unsigned sign-in); the two company triggers get the before and after of every write, as they do live. */
  const orgMembers = require('./functions/lib/orgMembers');
  {
    const REST = 'http://' + process.env.FIRESTORE_EMULATOR_HOST + '/v1/projects/demo-plumb-rules/databases/(default)/documents/';
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const as = uid => ({ Authorization: 'Bearer ' + b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ sub: uid, user_id: uid, iat: 1, exp: 4102444800, aud: 'demo-plumb-rules', iss: 'https://securetoken.google.com/demo-plumb-rules', firebase: { sign_in_provider: 'password' } }) + '.', 'Content-Type': 'application/json' });
    const val = v => (typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } });
    const reads = async (uid, id) => (await fetch(REST + 'orgs/' + id, { headers: as(uid) })).status;
    const data = async p => { const s = await db.doc(p).get(); return s.exists ? s.data() : null; };
    const house = async (id, next) => { const b = await data('sites/' + id); if (next) await db.doc('sites/' + id).set(next); else await db.doc('sites/' + id).delete(); await orgMembers.onHouseWrite(db, b, next); return [b, next]; };
    /* the app's own save of the company record from the owner's phone (Org.push: only these fields) */
    const push = async (uid, id, fields) => { const b = await data('orgs/' + id);
      const r = await fetch(REST + 'orgs/' + id + '?' + Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&'), { method: 'PATCH', headers: as(uid), body: JSON.stringify(val(fields).mapValue) });
      await orgMembers.onRecordWrite(db, id, b, await data('orgs/' + id)); return r.status; };
    const H = (org, ...uids) => ({ mode: 'live', meta: Object.assign({ street: '9 Elm' }, org ? { org } : {}), members: Object.fromEntries(uids.map(u => [u, 'builder'])), memberUids: uids });
    await db.doc('orgs/co1').set({ id: 'co1', owner: 'coO', members: { coO: 'builder', coT: 'builder', coP: 'builder' }, prefs: { subRoster: [{ name: 'Ace' }] }, teamInvites: [{ code: 'T1', status: 'open' }], updatedAt: 1, updatedBy: 'devO' });
    await db.doc('sites/co1a').set(H('co1', 'coO', 'coT', 'coP')); await db.doc('sites/co1b').set(H('co1', 'coO', 'coT'));
    t('company record: the owner and both teammates read it, a stranger does not', JSON.stringify([await reads('coO', 'co1'), await reads('coT', 'co1'), await reads('coP', 'co1'), await reads('coX', 'co1')]) === '[200,200,200,403]');
    await house('co1a', H('co1', 'coO', 'coP'));
    t('company record: a teammate still on another house of the company reads it', await reads('coT', 'co1') === 200);
    const last = await house('co1b', H('co1', 'coO'));
    const now = [await reads('coT', 'co1'), await reads('coP', 'co1'), await reads('coO', 'co1')];
    t('company record: a teammate taken off their last house is refused, with no phone involved; the owner and the rest still read it', JSON.stringify(now) === '[403,200,200]', JSON.stringify(now));
    const settled = (await db.doc('orgs/co1').get()).updateTime;
    await Promise.all([1, 2, 3].map(() => orgMembers.onHouseWrite(db, last[0], last[1])));
    t('company record: the same change run again writes nothing', settled.isEqual((await db.doc('orgs/co1').get()).updateTime));
    const pushed = await push('coO', 'co1', { members: { coO: 'builder', coT: 'builder', coP: 'builder' }, owner: 'coO', updatedAt: 2, updatedBy: 'devO' });
    t('company record: the owner\'s phone saving an old list does not bring them back', pushed === 200 && await reads('coT', 'co1') === 403 && await reads('coP', 'co1') === 200, String(pushed));
    /* a house they make themselves, through the rules, naming the company and its owner */
    const own = H('co1', 'coT', 'coO');
    const made = await fetch(REST + 'sites?documentId=co1x', { method: 'POST', headers: as('coT'), body: JSON.stringify({ fields: { mode: val('live'), meta: val(own.meta), members: val(own.members), memberUids: { arrayValue: { values: own.memberUids.map(val) } } } }) });
    await orgMembers.onHouseWrite(db, null, own);
    t('company record: a house alone never puts anyone on it', made.status === 200 && await reads('coT', 'co1') === 403, String(made.status));
    await house('co1c', H('', 'coO', 'coP')); await house('co1c', H('', 'coO'));
    await house('co2a', H('co2', 'coO', 'coP')); await house('co2a', null);
    t('company record: a house with no company changes nothing, and no record is made for a missing one', await reads('coP', 'co1') === 200 && !(await db.doc('orgs/co2').get()).exists);

    /* one removal, one join and the record's own save at once: every run ends the same */
    const ends = new Set();
    for (let i = 0; i < 8; i++) {
      const id = 'cr' + i, h = 'crh' + i;
      await db.doc('orgs/' + id).set({ owner: 'coO', members: { coO: 'builder', coT: 'builder' } });
      const b = H(id, 'coO', 'coT'), a = H(id, 'coO', 'coN');
      await db.doc('sites/' + h).set(b);
      const rec = async fields => { const was = await data('orgs/' + id); await db.doc('orgs/' + id).update(fields); return orgMembers.onRecordWrite(db, id, was, await data('orgs/' + id)); };
      await Promise.all([db.doc('sites/' + h).set(a).then(() => orgMembers.onHouseWrite(db, b, a)), rec({ 'moneyCo.coN': false })]);
      await rec({ members: { coO: 'builder', coT: 'builder', coN: 'builder' } });
      ends.add(Object.keys((await data('orgs/' + id)).members).sort().join(' '));
    }
    t('company record: a removal, a join and an old list in one go end the same every time', ends.size === 1 && ends.has('coN coO'), [...ends].join(' | '));
  }

  /* Selections added in a row are one alert (Peter 12/28/2026), against real Firestore: 20 merge writes to one waiting list at
     once, then all 20 wake together and one of them claims it. The sender is a stand-in. */
  {
    const pushLib = require('./functions/lib/push');
    await db.doc('sites/selgrp').set({ street: '12 Elm', members: { sgB: 'builder', sgH: 'client' } });
    await db.doc('users/sgH').set({ fcm: { 'token-of-sgH-long-enough-to-count': 1 } });
    const sent = [];
    const sender = { messaging: () => ({ sendEachForMulticast: async (m) => { sent.push(m.data); return { successCount: 1, failureCount: 0 }; } }) };
    let waiting = 0, open;
    const gate = new Promise((r) => { open = r; });
    const wait = () => { if (++waiting === 20) open(); return gate; };
    const snap = (d) => ({ exists: !!d, data: () => d });
    await Promise.all(Array.from({ length: 20 }, async (_, n) => {
      const rec = { data: { id: n + 1, item: 'Item ' + (n + 1), status: 'selected', approved: false } };
      await db.doc('sites/selgrp/sel/' + (n + 1)).set(rec);
      return pushLib.selectionWrite(db, sender, { params: { siteId: 'selgrp', docId: String(n + 1) }, authId: 'sgB', data: { before: snap(null), after: snap(rec) } }, { wait });
    }));
    t('selection alerts: 20 added at once on one house are one alert', sent.length === 1 && sent[0].title === '20 selections need your OK — 12 Elm', JSON.stringify(sent.map((d) => d.title)));
    t('selection alerts: the waiting list is cleared once sent', !(await db.doc('selPushBatches/selgrp').get()).exists);
  }

  server.close();
  console.log('fncheck: ' + PASS + ' checks across oauth/dedupe/purchases/idempotency/gates/refresh/deletion/billing/company record/selection alerts');
  if (FAILS.length) { console.log('FAIL (' + FAILS.length + '):'); FAILS.forEach(f => console.log('  x ' + f)); process.exit(1); }
  console.log('PASS: server export lifecycle holds.');
  process.exit(0);
})().catch(e => { console.error('FAIL: harness error —', e.message); console.error(e.stack); process.exit(1); });
