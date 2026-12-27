'use strict';
/* #13 (2.513.0): QuickBooks export takes a per-cost lock and checks the app's money gate. Plain node, fake db and fake QuickBooks. */
const assert = require('assert');
const X = require('./lib/exportCosts');

function world(site, costs) {
  const store = {};
  store['sites/s1'] = site;
  Object.keys(costs).forEach(id => { store['sites/s1/costs/' + id] = { data: costs[id] }; });
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const merge = (t, d) => { Object.keys(d).forEach(k => { if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && t[k] && typeof t[k] === 'object') merge(t[k], d[k]); else t[k] = clone(d[k]); }); return t; };
  const ref = (path) => ({ path,
    get: async () => ({ exists: store[path] !== undefined, data: () => clone(store[path]) }),
    set: async (v, o) => { store[path] = (o && o.merge && store[path]) ? merge(clone(store[path]), v) : clone(v); },
    delete: async () => { delete store[path]; },
    collection: (c) => ({ doc: (id) => ref(path + '/' + c + '/' + id), get: async () => { const pre = path + '/' + c + '/'; const docs = Object.keys(store).filter(k => k.startsWith(pre) && !k.slice(pre.length).includes('/')).map(k => ({ id: k.slice(pre.length), data: () => clone(store[k]) })); return { forEach: (f) => docs.forEach(f) }; } }) });
  /* transactions run one at a time, like Firestore's serialized commits on the same documents */
  let chain = Promise.resolve();
  const db = { store, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    runTransaction: (fn) => { const run = chain.then(async () => { const writes = []; const out = await fn({ get: (r) => r.get(), set: (r, v, o) => writes.push([r, v, o]), delete: (r) => writes.push([r, undefined]) }); for (const [r, v, o] of writes) { if (v === undefined) await r.delete(); else await r.set(v, o); } return out; }); chain = run.catch(() => {}); return run; } };
  return db;
}
function fakeQbo(opts) {
  opts = opts || {};
  const purchases = []; const seenIds = {};
  return { purchases, seenIds, qbo: {
    freshTokens: async () => ({ realmId: 'R1', accessToken: 'T' }),
    ensureAccount: async (t, n) => 'acct:' + n, ensureCustomer: async () => 'cust1', ensureVendor: async (t, n) => 'v:' + n,
    createPurchase: async (t, p) => {
      await new Promise(r => setTimeout(r, 5));
      if (opts.fail) { const e = new Error(opts.fail.msg); if (opts.fail.status) e.status = opts.fail.status; throw e; }
      if (p.requestId && seenIds[p.requestId]) return seenIds[p.requestId];   /* QuickBooks returns the first result for a repeated requestid */
      const id = 'P' + (purchases.length + 1); purchases.push(p); if (p.requestId) seenIds[p.requestId] = id; return id;
    } } };
}
const SITE = { street: '12 Oak', members: { uB: 'builder', uPM: 'builder', uS: 'builder', uC: 'client' },
  meta: { memberInfo: { uPM: { name: 'Pat', rpRole: 'pm', gates: { moneyJob: true, moneyCo: true } }, uS: { name: 'Sam', rpRole: 'super', gates: { moneyJob: true } } } } };
const COST = (id, o) => Object.assign({ id, rt: 'actual', kind: 'spent', amount: 120, payee: 'Lumber Co', t: 1792400000000 }, o || {});

(async () => {
  /* the money gate: the same as the app's QuickBooks line (moneyCo), never crew, homeowner or a builder without it */
  assert.ok(X.moneyGateOk(SITE, 'uB'), 'the creator (no memberInfo entry)');
  assert.ok(X.moneyGateOk(SITE, 'uPM'), 'a builder with Change orders & money');
  assert.ok(!X.moneyGateOk(SITE, 'uS'), 'a builder with job money only (the app hides QuickBooks from them too)');
  assert.ok(!X.moneyGateOk(SITE, 'uC'), 'the homeowner');
  let db = world(SITE, { c1: COST('c1') }); let q = fakeQbo();
  assert.deepStrictEqual(await X.exportCosts(db, 'uS', 's1', { qbo: q.qbo }), { ok: false, reason: 'no-money-access' });
  assert.deepStrictEqual(await X.exportCosts(db, 'uC', 's1', { qbo: q.qbo }), { ok: false, reason: 'not-your-site' });
  assert.strictEqual(q.purchases.length, 0, '#13 a refused export makes nothing');

  /* two taps at once (two phones, or a double tap): one purchase per cost */
  db = world(SITE, { c1: COST('c1'), c2: COST('c2', { amount: 80 }), c3: COST('c3', { kind: 'contract' }) }); q = fakeQbo();
  const [a, b] = await Promise.all([X.exportCosts(db, 'uB', 's1', { qbo: q.qbo }), X.exportCosts(db, 'uPM', 's1', { qbo: q.qbo })]);
  assert.strictEqual(q.purchases.length, 2, '#13 two concurrent exports: exactly one purchase per cost, got ' + q.purchases.length);
  assert.strictEqual(a.created + b.created, 2);
  assert.strictEqual(db.store['sites/s1/costs/c1'].data.qbId != null && db.store['sites/s1/costs/c2'].data.qbId != null, true);
  assert.strictEqual(db.store['qbExports/s1__c1'].state, 'done');
  /* a third tap later: nothing new */
  let r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
  assert.strictEqual(r.created, 0); assert.strictEqual(q.purchases.length, 2);

  /* the cost mark lost (an app overwrote data without qbId): the done lock still stops a duplicate and heals the mark */
  delete db.store['sites/s1/costs/c1'].data.qbId;
  r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
  assert.strictEqual(q.purchases.length, 2, '#13 a done lock means no second purchase'); assert.strictEqual(r.created, 0);
  assert.ok(db.store['sites/s1/costs/c1'].data.qbId, '#13 the mark is written back');

  /* a fresh pending claim from another tap: skipped as busy */
  db = world(SITE, { c1: COST('c1') }); q = fakeQbo();
  db.store['qbExports/s1__c1'] = { state: 'pending', by: 'uPM', at: 1000 };
  r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, now: () => 1000 + 60000 });
  assert.strictEqual(r.busy, 1); assert.strictEqual(q.purchases.length, 0, '#13 a cost another tap is sending is left alone');
  /* a stale claim (a crash mid-send) is taken over, and the requestid makes QuickBooks return the first purchase */
  const rid = X.requestIdFor('R1', 's1', 'c1'); q.seenIds[rid] = 'P-first';
  r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, now: () => 1000 + X.LOCK_MS + 1 });
  assert.strictEqual(r.created, 1); assert.strictEqual(q.purchases.length, 0, '#13 the retry did not make a second purchase');
  assert.strictEqual(db.store['sites/s1/costs/c1'].data.qbId, 'P-first');
  assert.ok(rid.length <= 50 && rid === X.requestIdFor('R1', 's1', 'c1') && rid !== X.requestIdFor('R1', 's1', 'c2'), 'requestid: stable per cost, QuickBooks length');

  /* a clear refusal (4xx) frees the cost; a timeout keeps the claim until it goes stale */
  db = world(SITE, { c1: COST('c1') }); q = fakeQbo({ fail: { msg: 'QBO 400 bad', status: 400 } });
  r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo }); assert.strictEqual(r.failures.length, 1); assert.ok(!db.store['qbExports/s1__c1'], '#13 a refused create frees the cost');
  q = fakeQbo({ fail: { msg: 'socket hang up' } });
  r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo }); assert.strictEqual(r.failures.length, 1); assert.strictEqual(db.store['qbExports/s1__c1'].state, 'pending', '#13 an unclear failure keeps the claim');
  q = fakeQbo(); r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
  assert.strictEqual(r.busy, 1); assert.strictEqual(q.purchases.length, 0, '#13 no second try until the claim goes stale');

  /* the requestid reaches QuickBooks */
  const qb = require('./lib/qbo'); let url = '';
  const realFetch = global.fetch; global.fetch = async (u) => { url = u; return { ok: true, json: async () => ({ Purchase: { Id: '9' } }) }; };
  try { await qb.createPurchase({ realmId: 'R1', accessToken: 'T' }, { payAccountId: 'a', expenseAccountId: 'b', vendorId: 'v', customerId: 'c', amountC: 100, dateISO: '2026-11-17', note: 'n', requestId: 'plumb-abc' }); }
  finally { global.fetch = realFetch; }
  assert.ok(/[?&]requestid=plumb-abc(&|$)/.test(url), '#13 createPurchase sends the requestid: ' + url);
  /* MB10 (Dec 19 2026): QuickBooks gets whole cents, and the cost's day as the builder sees it, not the server's UTC day.
     Audit probe P5 sent 1254.9199999999998, and a cost logged at 11:30 PM in Michigan landed on the next day. */
  {
    const DEC16_2330_DETROIT = Date.UTC(2026, 11, 17, 4, 30);   /* 11:30 PM EST on Dec 16 is 04:30 UTC on Dec 17 */
    const DEC16_2000_DETROIT = Date.UTC(2026, 11, 17, 1, 0);    /* 8 PM EST */
    db = world(SITE, {
      m1: COST('m1', { amount: 1254.9199999999998, t: DEC16_2330_DETROIT }),
      m2: COST('m2', { amount: 1.005, t: DEC16_2000_DETROIT, payee: 'Half Cent Supply' }),
      m3: COST('m3', { amount: 0.001, payee: 'Dust Co' }),
    }); q = fakeQbo();
    r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
    const byPayee = (n) => q.purchases.find(p => p.vendorId === 'v:' + n);
    const m1 = byPayee('Lumber Co'), m2 = byPayee('Half Cent Supply');
    assert.ok(m1 && Number.isInteger(m1.amountC), 'MB10 the purchase carries whole cents, saw ' + JSON.stringify(m1 && { amount: m1.amount, amountC: m1.amountC }));
    assert.strictEqual(m1.amountC, 125492, 'MB10 1254.9199999999998 goes as $1,254.92');
    assert.strictEqual(m2.amountC, 101, 'MB10 $1.005 rounds half up to $1.01, the same as the app');
    assert.ok(!byPayee('Dust Co'), 'MB10 an amount under a cent is not sent as a zero purchase');
    assert.strictEqual(m1.dateISO, '2026-12-16', 'MB10 a cost at 11:30 PM in Michigan stays on Dec 16, saw ' + m1.dateISO);
    assert.strictEqual(m2.dateISO, '2026-12-16', 'MB10 a cost at 8 PM in Michigan stays on Dec 16, saw ' + m2.dateISO);
    /* the phone's own zone wins when it sends one; a zone that is not real falls back to Michigan */
    db = world(SITE, { m4: COST('m4', { t: Date.UTC(2026, 11, 17, 6, 30) }) }); q = fakeQbo();   /* 10:30 PM Pacific on Dec 16 */
    await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, tz: 'America/Los_Angeles' });
    assert.strictEqual(q.purchases[0].dateISO, '2026-12-16', 'MB10 the phone zone is used, saw ' + q.purchases[0].dateISO);
    assert.strictEqual(X.toISODate(DEC16_2330_DETROIT, 'Mars/Base'), '2026-12-16', 'MB10 an unknown zone falls back to Michigan');
    assert.strictEqual(X.toISODate(DEC16_2330_DETROIT, 'UTC'), '2026-12-17', 'MB10 UTC is still a real zone');
    /* the QuickBooks call itself takes only whole cents and sends dollars with two places */
    let sent = null; const rf = global.fetch;
    global.fetch = async (u, o) => { sent = JSON.parse(o.body); return { ok: true, json: async () => ({ Purchase: { Id: '9' } }) }; };
    try {
      await qb.createPurchase({ realmId: 'R1', accessToken: 'T' }, { payAccountId: 'a', expenseAccountId: 'b', vendorId: 'v', customerId: 'c', amountC: 125492, dateISO: '2026-12-16', note: 'n', requestId: 'plumb-mb10' });
      assert.strictEqual(sent.Line[0].Amount, 1254.92, 'MB10 QuickBooks gets 1254.92, saw ' + (sent && sent.Line[0].Amount));
      let threw = false;
      try { await qb.createPurchase({ realmId: 'R1', accessToken: 'T' }, { payAccountId: 'a', expenseAccountId: 'b', vendorId: 'v', customerId: 'c', amountC: 1254.92, dateISO: '2026-12-16', note: 'n', requestId: 'plumb-mb10b' }); }
      catch (e) { threw = true; }
      assert.ok(threw, 'MB10 createPurchase refuses an amount that is not whole cents');
    } finally { global.fetch = rf; }
  }
  /* MB7 (Dec 19 2026): a big first export gets 5 minutes, not the default 60 seconds, and a run that still dies frees its
     costs soon after the function itself has stopped, not 15 minutes later. */
  {
    const IDX = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const m = IDX.match(/exports\.qbExportCosts = onRequest\(\{([^}]*)\}/);
    const secs = m && /timeoutSeconds:\s*(\d+)/.exec(m[1]) ? Number(/timeoutSeconds:\s*(\d+)/.exec(m[1])[1]) : 60;
    assert.ok(secs >= 300, 'MB7 qbExportCosts has timeoutSeconds of at least 300, saw ' + secs);
    assert.ok(X.LOCK_MS > secs * 1000, 'MB7 a claim outlives the longest run, so two runs never send one cost at once');
    assert.ok(X.LOCK_MS <= secs * 1000 + 2 * 60 * 1000, 'MB7 a claim from a stopped run frees within 2 minutes of the time limit, saw ' + X.LOCK_MS);
  }
  /* MB9 (issue #373, the audit's acceptance test): the owner connected before MB9 (qb/uB, per login); the second builder
     with Money in the same company sends; the costs go to the owner's QuickBooks company, through the company's qb/O1.
     A builder on the house who is not in the company record is refused, never sent to their own QuickBooks. */
  {
    const CO_SITE = JSON.parse(JSON.stringify(SITE)); CO_SITE.meta.org = 'O1';
    db = world(CO_SITE, { k1: COST('k1') });
    db.store['orgs/O1'] = { owner: 'uB', members: { uB: 'builder', uPM: 'builder', uS: 'builder' }, moneyCo: { uPM: true } };
    db.store['qb/uB'] = { realmId: 'R-OWNER', accessToken: 'A', refreshToken: 'RT', expiresAt: Date.now() + 3600e3, env: 'sandbox', company: 'Hollis Homes LLC' };
    const asked = []; q = fakeQbo(); q.qbo.freshTokens = async (d, key) => { asked.push(key); const t = d.store['qb/' + key]; return t ? { realmId: t.realmId, accessToken: t.accessToken } : null; };
    r = await X.exportCosts(db, 'uPM', 's1', { qbo: q.qbo });
    assert.strictEqual(r.ok && r.created, 1, 'MB9 the second Money builder sends: ' + JSON.stringify(r));
    assert.deepStrictEqual(asked, ['O1'], 'MB9 the company connection is used, not the sender\'s own, saw ' + JSON.stringify(asked));
    assert.strictEqual(db.store['qb/O1'].realmId, 'R-OWNER', 'MB9 it is the owner\'s QuickBooks company');
    assert.ok(!db.store['qb/uB'], 'MB9 the owner\'s old connection moved to the company (one rotating token, not two)');
    assert.strictEqual(db.store['qb/O1'].connectedByUid, 'uB');
    db = world(CO_SITE, { k1: COST('k1') }); db.store['orgs/O1'] = { owner: 'uB', members: { uB: 'builder' } }; q = fakeQbo();
    assert.deepStrictEqual(await X.exportCosts(db, 'uPM', 's1', { qbo: q.qbo }), { ok: false, reason: 'not-your-company' }, 'MB9 outside the company record: refused');
    assert.strictEqual(q.purchases.length, 0);
  }
  /* #513: a run can take minutes and a phone can edit meanwhile. What is sent is the cost as it is when it is claimed, and the
     cost keeps what QuickBooks was told (qbC, qbPayee, qbT), so the app can see when the two stop matching. */
  {
    const slow = (at) => { const f = fakeQbo(); const make = f.qbo.createPurchase; f.qbo.createPurchase = async (t, p) => { if (at[f.purchases.length]) at[f.purchases.length](); return make(t, p); }; return f; };
    /* the first send is under way when a phone edits c2, deletes c3 and turns c4 into a contract */
    db = world(SITE, { c1: COST('c1', { payee: 'One' }), c2: COST('c2', { payee: 'Two', amount: 100 }), c3: COST('c3', { payee: 'Three' }), c4: COST('c4', { payee: 'Four' }) });
    q = slow([() => { db.store['sites/s1/costs/c2'].data.amount = 140.55; delete db.store['sites/s1/costs/c3']; db.store['sites/s1/costs/c4'].data.kind = 'committed'; }]);
    r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
    assert.deepStrictEqual(q.purchases.map(p => p.vendorId + ' ' + p.amountC), ['v:One 12000', 'v:Two 14055'], '#513 the edited amount is sent, and the deleted cost and the contract are not: ' + JSON.stringify(q.purchases));
    assert.strictEqual(db.store['sites/s1/costs/c3'], undefined, '#513 a deleted cost never comes back as an empty record');
    assert.strictEqual(db.store['qbExports/s1__c3'], undefined, '#513 and holds no claim');
    const d2 = db.store['sites/s1/costs/c2'].data;
    assert.deepStrictEqual([d2.qbC, d2.qbPayee, d2.qbT, d2.qbKind], [14055, 'Two', 1792400000000, 'spent'], '#513 the cost keeps what QuickBooks was told: ' + JSON.stringify(d2));

    /* edited or deleted between the claim and the mark */
    db = world(SITE, { c1: COST('c1', { payee: 'One', amount: 100 }), c2: COST('c2', { payee: 'Two', amount: 80 }) });
    q = slow([() => { db.store['sites/s1/costs/c1'].data.amount = 125; }, () => { delete db.store['sites/s1/costs/c2']; }]);
    r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo });
    assert.deepStrictEqual([db.store['sites/s1/costs/c1'].data.amount, db.store['sites/s1/costs/c1'].data.qbC], [125, 10000], '#513 edited while it was on its way: the cost says $125.00 and that QuickBooks has $100.00');
    assert.strictEqual(db.store['sites/s1/costs/c2'], undefined, '#513 deleted while it was on its way: not brought back');
    assert.deepStrictEqual(r.gone, [{ payee: 'Two', amountC: 8000 }], '#513 and the builder is told QuickBooks has it: ' + JSON.stringify(r));

    /* the first try got no answer but went through; the cost is edited; the next try gets the first purchase back */
    db = world(SITE, { c1: COST('c1', { payee: 'One', amount: 100 }) });
    const qbFirst = {}; const answers = { fail: true };
    q = fakeQbo(); q.qbo.createPurchase = async (t, p) => {
      if (!qbFirst[p.requestId]) { qbFirst[p.requestId] = { id: 'P1', amountC: p.amountC, vendorId: p.vendorId, dateISO: p.dateISO }; if (answers.fail) throw new Error('socket hang up'); }
      return qbFirst[p.requestId]; };
    await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, now: () => 1000 });
    db.store['sites/s1/costs/c1'].data.amount = 175;
    r = await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, now: () => 1000 + X.LOCK_MS + 1 });
    let d1 = db.store['sites/s1/costs/c1'].data;
    assert.deepStrictEqual([r.created, d1.qbId, d1.amount, d1.qbC, d1.qbPayee], [1, 'P1', 175, 10000, 'One'], '#513 the retry made no second purchase, and the cost says QuickBooks has the first amount: ' + JSON.stringify(d1));
    /* a mark an app lost comes back with what was sent */
    ['qbId', 'qbC', 'qbPayee', 'qbT', 'qbKind'].forEach(k => delete d1[k]); d1.amount = 200;
    await X.exportCosts(db, 'uB', 's1', { qbo: q.qbo, now: () => 1e9 });
    d1 = db.store['sites/s1/costs/c1'].data;
    assert.deepStrictEqual([d1.qbId, d1.qbC], ['P1', 10000], '#513 a healed mark keeps what QuickBooks has');

    /* createPurchase reads QuickBooks' answer, not its own question */
    const f0 = global.fetch; global.fetch = async () => ({ ok: true, json: async () => ({ Purchase: { Id: '9', TotalAmt: 100.1, TxnDate: '2026-12-01', EntityRef: { value: 'v1' } } }) });
    try { assert.deepStrictEqual(await qb.createPurchase({ realmId: 'R1', accessToken: 'T' }, { payAccountId: 'a', expenseAccountId: 'b', vendorId: 'v', customerId: 'c', amountC: 17500, dateISO: '2026-12-16', note: 'n', requestId: 'p' }), { id: '9', amountC: 10010, vendorId: 'v1', dateISO: '2026-12-01' }); }
    finally { global.fetch = f0; }
  }
  console.log('exportCosts: all checks passed (#513 costs edited or deleted while they are sent, MB9 company connection, #13 money gate, one purchase per cost under concurrency, stale claim, requestid, MB7 time limit, MB10 cents and dates)');
})().catch(e => { console.error(e); process.exit(1); });
