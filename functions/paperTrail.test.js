'use strict';
/* Step 3a: the money history writer and the server's own calculation. Plain node, no emulator. */
const assert = require('assert');
const pt = require('./lib/paperTrail');

/* cents: half up, no float noise */
const T = [['1849.5', 184950], [10.125, 1013], [0.1 + 0.2, 30], [1254.9199999999998, 125492], ['-400', -40000], [5.555, 556], [0, 0], ['2,000', NaN], ['abc', NaN], [1e21, NaN]];
T.forEach(([v, want]) => { const g = pt.dollarsToCents(v); assert.ok(Object.is(g, want) || g === want, 'dollarsToCents(' + v + ') = ' + g + ' want ' + want); });
assert.strictEqual(pt.fmtCents(184950), '$1,849.50'); assert.strictEqual(pt.fmtCents(-40000), '\u2212$400.00'); assert.strictEqual(pt.fmtCents(5), '$0.05');
assert.strictEqual(pt.sentenceFor('co', 210000), 'This adds $2,100.00 to your contract.');
assert.strictEqual(pt.sentenceFor('co', -40000), 'This credits $400.00.');
assert.strictEqual(pt.sentenceFor('inv', 1250000), 'This invoice is $12,500.00.');

/* M-14: an invoice that is off by one cent does not verify; a matching one does */
assert.strictEqual(pt.verifyInvoice({ items: [{ amount: 0.1 }, { amount: 0.2 }], total: 0.3 }).ok, true);
assert.strictEqual(pt.verifyInvoice({ items: [{ amountC: 1000 }, { amountC: 550 }], totalC: 1550, total: 15.5 }).ok, true);
assert.strictEqual(pt.verifyInvoice({ items: [{ amountC: 1000 }, { amountC: 550 }], totalC: 1551 }).ok, false, 'one cent off');
assert.strictEqual(pt.verifyInvoice({ items: [{ amount: 'x' }], total: 1 }).ok, false);
/* property: 10,000 random invoices, the server's sum equals the sum of integer cents */
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < 10000; i++) {
  const n = 1 + Math.floor(rnd() * 8), items = []; let want = 0;
  for (let k = 0; k < n; k++) { const c = Math.round((rnd() - 0.3) * 500000); items.push({ amountC: c, amount: c / 100 }); want += c; }
  const v = pt.verifyInvoice({ items, totalC: want, total: want / 100 });
  assert.ok(v.ok && v.calc === want, 'random invoice ' + i);
}
assert.strictEqual(pt.verifyCo({ amountC: 185000, kind: 'change', rev: 1 }).ok, true);
assert.strictEqual(pt.verifyCo({ amountC: -40000, kind: 'credit', rev: 2 }).sentence, 'This credits $400.00.');
assert.strictEqual(pt.verifyCo({ amountC: -40000, kind: 'change', rev: 1 }).ok, false, 'sign must match the kind');
assert.strictEqual(pt.verifyCo({ amountC: 1850.5, kind: 'change', rev: 1 }).ok, false, 'not whole cents');
assert.strictEqual(pt.verifyCo({ amountC: 100, kind: 'change' }).ok, false, 'no rev');

/* history lines */
const co = (o, outer) => Object.assign({ data: Object.assign({ id: 'c1', status: 'sent', rev: 1, no: 3, kind: 'change', amountC: 185000, sentBy: 'uB' }, o || {}), byUid: 'uB' }, outer || {});
let l = pt.linesFor('co', null, co());
assert.deepStrictEqual(l.map(x => x.kind), ['sent']); assert.strictEqual(l[0].amountC, 185000);
l = pt.linesFor('co', co({ status: 'draft', rev: undefined }), co());
assert.deepStrictEqual(l.map(x => x.kind), ['sent'], 'draft to sent');
l = pt.linesFor('co', co(), co({ rev: 2, amountC: 210000 }));
assert.deepStrictEqual(l.map(x => x.kind), ['changed']); assert.strictEqual(l[0].rev, 2);
l = pt.linesFor('co', co({ rev: 2 }), co({ rev: 2, verifiedRev: 2, verifiedTotal: 185000 }));
assert.deepStrictEqual(l, [], 'the server verification write adds no line');
l = pt.linesFor('co', co(), co({ status: 'approved', decidedRev: 1, decidedBy: 'uH', decidedName: 'Ana Ruiz', sentence: 'This adds $1,850.00 to your contract.' }, { byUid: 'uH' }));
assert.deepStrictEqual(l.map(x => x.kind), ['approved']); assert.strictEqual(l[0].by, 'uH'); assert.strictEqual(l[0].sentence, 'This adds $1,850.00 to your contract.'); assert.strictEqual(l[0].signedName, 'Ana Ruiz'); assert.strictEqual(l[0].via, 'app');
l = pt.linesFor('co', co(), co({ status: 'approved', approvedVia: 'paper', decidedBy: 'uB' }));
assert.strictEqual(l[0].via, 'paper');
l = pt.linesFor('co', co(), co({ status: 'declined', declineNote: 'Too much' }));
assert.deepStrictEqual(l.map(x => x.kind), ['declined']); assert.strictEqual(l[0].note, 'Too much');
l = pt.linesFor('co', co(), co({ status: 'withdrawn' }));
assert.deepStrictEqual(l.map(x => x.kind), ['withdrawn']);
assert.deepStrictEqual(pt.linesFor('co', co(), null), [], 'a delete writes no line');
assert.deepStrictEqual(pt.linesFor('co', null, co({ status: 'draft', rev: undefined })), [], 'a draft is not a money event');

const inv = (o) => ({ data: Object.assign({ id: 'i1', no: 'INV-014', status: 'draft', totalC: 100000, total: 1000, payments: [] }, o || {}), byUid: 'uB' });
assert.deepStrictEqual(pt.linesFor('inv', inv(), inv({ status: 'sent' })).map(x => x.kind), ['sent']);
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'paid' }), inv({ status: 'sent' })), [], 'a paid invoice reopened by a void is not sent again');
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'sent' }), inv({ status: 'approved' })).map(x => x.kind), ['approved']);
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'approved' }), inv({ status: 'paid' })).map(x => x.kind), ['paid']);
/* R3: the homeowner approves, the builder records it paid, then voids that payment; the invoice goes back to approved,
   which is not a second approval (approvedAt is set once and the rules keep it) */
{
  const p1 = { id: 'p1', amountC: 100000, amount: 1000 };
  const steps = [inv({ status: 'sent' }), Object.assign(inv({ status: 'approved', approvedAt: 5 }), { byUid: 'uH' }), inv({ status: 'paid', approvedAt: 5, payments: [p1] }),
    inv({ status: 'approved', approvedAt: 5, payments: [Object.assign({}, p1, { voidedAt: 9, voidReason: 'bounced' })] })];
  const all = steps.slice(1).reduce((acc, s, i) => acc.concat(pt.linesFor('inv', steps[i], s)), []);
  assert.deepStrictEqual(all.filter(x => x.kind === 'approved').map(x => x.by), ['uH'], 'R3: approve, record paid, void the payment: exactly one Approved line, the homeowner\'s');
  assert.deepStrictEqual(pt.linesFor('inv', steps[2], steps[3]).map(x => x.kind), ['payment_voided'], 'R3: the void back to approved is one Payment voided line, no Approved line');
}
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'sent' }), inv({ status: 'void', voidReason: 'wrong job' })).map(x => x.kind), ['voided']);
l = pt.linesFor('inv', inv({ status: 'sent' }), inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000, amount: 250 }] }));
assert.deepStrictEqual(l.map(x => x.kind), ['payment']); assert.strictEqual(l[0].amountC, 25000);
l = pt.linesFor('inv', inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000 }] }), inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000, voidedAt: 5, voidReason: 'bounced' }] }));
assert.deepStrictEqual(l.map(x => x.kind), ['payment_voided']); assert.strictEqual(l[0].note, 'bounced');
/* #4 (2.511.0): payments are compared by id, not position */
l = pt.linesFor('inv', inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000 }] }), inv({ status: 'sent', payments: [{ id: 'p2', amountC: 5000 }] }));
assert.deepStrictEqual(l.map(x => x.kind + ':' + x.payRef), ['payment:p2'], 'a different payment in the same position is a new payment');
l = pt.linesFor('inv', inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000 }] }), inv({ status: 'sent', payments: [{ id: 'p2', amountC: 5000 }, { id: 'p1', amountC: 25000 }] }));
assert.deepStrictEqual(l.map(x => x.kind + ':' + x.payRef), ['payment:p2'], 'a payment that moved is not new; the new one is');
l = pt.linesFor('inv', inv({ status: 'sent', payments: [{ id: 'p1', amountC: 25000 }, { id: 'p2', amountC: 5000 }] }), inv({ status: 'sent', payments: [{ id: 'p2', amountC: 5000, voidedAt: 7, voidReason: 'typo' }, { id: 'p1', amountC: 25000 }] }));
assert.deepStrictEqual(l.map(x => x.kind + ':' + x.payRef), ['payment_voided:p2'], 'a void is matched to its payment by id');
l = pt.linesFor('inv', inv({ status: 'sent', payments: [{ amountC: 25000 }] }), inv({ status: 'sent', payments: [{ amountC: 25000 }, { amountC: 100 }] }));
assert.deepStrictEqual(l.map(x => x.kind + ':' + x.payRef), ['payment:1'], 'older entries with no id fall back to position');
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'sent' }), inv({ status: 'sent' })), [], 'no change, no line');
/* 2.482.0 G1: an appended credit or charge on a sent invoice is its own line */
const it0 = [{ label: 'Tile', amount: 250, amountC: 25000 }];
l = pt.linesFor('inv', inv({ status: 'sent', items: it0 }), inv({ status: 'sent', items: it0.concat([{ label: 'Chipped tile', amount: -50, amountC: -5000, adj: true }]), total: 200, totalC: 20000 }));
assert.deepStrictEqual(l.map(x => x.kind), ['credit_added']); assert.strictEqual(l[0].amountC, -5000); assert.strictEqual(l[0].note, 'Chipped tile');
l = pt.linesFor('inv', inv({ status: 'approved', items: it0 }), inv({ status: 'approved', items: it0.concat([{ label: 'Extra trim', amount: 80, amountC: 8000, adj: true }]) }));
assert.deepStrictEqual(l.map(x => x.kind), ['charge_added']);
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'draft', items: it0 }), inv({ status: 'draft', items: it0.concat([{ label: 'x', amount: 1, adj: true }]) })), [], 'a draft edit is not a line');
assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'sent', items: it0 }), inv({ status: 'sent', items: it0.concat([{ label: 'x', amount: 1 }]) })), [], 'only adj lines count');
const pm = (o) => ({ data: Object.assign({ id: 'p9', amountC: 200000, amount: 2000 }, o || {}), byUid: 'uB' });
assert.deepStrictEqual(pt.linesFor('pmts', null, pm()).map(x => x.kind), ['payment']);
assert.deepStrictEqual(pt.linesFor('pmts', pm(), pm({ voidedAt: 9, voidReason: 'typo' })).map(x => x.kind), ['payment_voided']);
assert.deepStrictEqual(pt.linesFor('pmts', pm(), pm({ note: 'edited' })), []);

/* the handler, with a fake db */
function fakeDb(flag, site) {
  const docs = {}; const writes = [];
  const ref = (path) => ({ path,
    get: async () => { if (path === 'settings/paperTrail') { if (flag === 'throw') throw new Error('x'); return { exists: flag !== undefined, data: () => flag }; } if (path === 'sites/s1') return { exists: !!site, data: () => site }; return { exists: docs[path] != null, data: () => docs[path] }; },
    set: async (v) => { writes.push(['set', path, v]); },
    update: async (v) => { writes.push(['update', path, v]); },
    collection: (c) => ({ doc: (id) => ref(path + '/' + c + '/' + id) }) });
  return { writes, docs, runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, v) => { writes.push(['update', r.path, v]); }, set: (r, v) => { writes.push(['set', r.path, v]); } }),
    collection: (c) => ({ doc: (id) => ref(c + '/' + id) }), batch: () => { const ops = []; return { set: (r, v) => ops.push(['set', r.path, v]), commit: async () => { ops.forEach(o => writes.push(o)); } }; } };
}
const ev = (b, a, id) => ({ id: id || 'ev1', params: { siteId: 's1', docId: 'c1' }, data: { before: { exists: !!b, data: () => b }, after: { exists: !!a, data: () => a } } });
const ts = () => 'SERVER_TS';
/* #8: the check reads the change order as stored now; the fake store holds the event's after unless a test says otherwise */
const H = (db, coll, e) => { const a = e.data.after.exists ? e.data.after.data() : null; if (coll === 'co' && !('sites/s1/co/c1' in db.docs)) db.docs['sites/s1/co/c1'] = a; return pt.handle(db, ts, coll, e); };
const SITE = { meta: { memberInfo: { uB: { name: 'Dean Walsh' } } } };
(async () => {
  pt._resetCache();
  let db = fakeDb(undefined, SITE);
  /* #8 (2.513.0): with the switch missing, off or unreadable, the change order is still checked and stamped; no history line */
  const onlyStamp = (d) => d.writes.length === 1 && d.writes[0][0] === 'update' && d.writes[0][1] === 'sites/s1/co/c1' && d.writes[0][2]['data.verifiedRev'] === 1 && d.writes[0][2]['data.verifiedTotal'] === 185000;
  let r = await H(db, 'co', ev(null, co()));
  assert.deepStrictEqual(r, { lines: 0, verified: true }); assert.ok(onlyStamp(db), '#8 flag missing: verified, no line ' + JSON.stringify(db.writes));
  pt._resetCache(); db = fakeDb({ enabled: false }, SITE);
  assert.deepStrictEqual(await H(db, 'co', ev(null, co())), { lines: 0, verified: true }); assert.ok(onlyStamp(db), '#8 flag false: verified, no line');
  pt._resetCache(); db = fakeDb('throw', SITE);
  assert.deepStrictEqual(await H(db, 'co', ev(null, co())), { lines: 0, verified: true }, '#8 a failed flag read still verifies'); assert.ok(onlyStamp(db));
  pt._resetCache(); db = fakeDb({ enabled: false }, SITE);
  await H(db, 'co', ev(null, co({ amountC: -5 }), 'evOff'));
  assert.ok(!db.writes.some(w => /hist/.test(w[1])), '#8 switch off: a bad amount is not verified and writes no history line');
  assert.ok(!db.writes.some(w => w[0] === 'update' && w[2]['data.verifiedRev'] != null), '#8 never verified');
  pt._resetCache(); db = fakeDb({ enabled: true }, SITE);
  r = await H(db, 'co', ev(null, co(), 'evA'));
  const setW = db.writes.filter(w => w[0] === 'set'), upW = db.writes.filter(w => w[0] === 'update');
  assert.strictEqual(setW.length, 1); assert.strictEqual(setW[0][1], 'sites/s1/hist/evA_0'); assert.strictEqual(setW[0][2].kind, 'sent'); assert.strictEqual(setW[0][2].byName, 'Dean Walsh'); assert.strictEqual(setW[0][2].at, 'SERVER_TS');
  assert.strictEqual(upW.length, 1); assert.deepStrictEqual(upW[0][2], { 'data.verifiedRev': 1, 'data.verifiedTotal': 185000, 'data.verifiedSentence': 'This adds $1,850.00 to your contract.' }, 'server writes the verification, and the sentence it computed (break-it 3, S6)');
  assert.strictEqual(upW[0][1], 'sites/s1/co/c1');
  /* the verification write re-fires the trigger: no line, no second update */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  r = await H(db, 'co', ev(co(), co({ verifiedRev: 1, verifiedTotal: 185000, verifiedSentence: 'This adds $1,850.00 to your contract.' }), 'evB'));
  assert.strictEqual(db.writes.length, 0, 'verification echo writes nothing');
  /* S6: a stamp from before the sentence was stamped is stamped again, once, with the sentence */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(co(), co({ verifiedRev: 1, verifiedTotal: 185000 }), 'evB2'));
  assert.deepStrictEqual(db.writes.filter(w => w[0] === 'update').map(w => w[2]), [{ 'data.verifiedRev': 1, 'data.verifiedTotal': 185000, 'data.verifiedSentence': 'This adds $1,850.00 to your contract.' }], 'S6: an older stamp gains the sentence');
  /* S6: a wrong sentence stamped by anyone is put right */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(co(), co({ verifiedRev: 1, verifiedTotal: 185000, verifiedSentence: 'This adds $1.00 to your contract.' }), 'evB3'));
  assert.deepStrictEqual(db.writes.filter(w => w[0] === 'update').map(w => w[2]), [{ 'data.verifiedRev': 1, 'data.verifiedTotal': 185000, 'data.verifiedSentence': 'This adds $1,850.00 to your contract.' }], 'S6: a wrong sentence is replaced');
  /* S6: a credit's sentence */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(null, co({ kind: 'credit', amountC: -40000 }), 'evB4'));
  assert.deepStrictEqual(db.writes.filter(w => w[0] === 'update').map(w => w[2]), [{ 'data.verifiedRev': 1, 'data.verifiedTotal': -40000, 'data.verifiedSentence': 'This credits $400.00.' }], 'S6: a credit stamps its own sentence');
  /* a bad amount is flagged, not verified */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(null, co({ amountC: -5 }), 'evC'));
  assert.ok(db.writes.some(w => w[1] === 'sites/s1/hist/evC_check' && w[2].kind === 'needs_check'));
  assert.ok(!db.writes.some(w => w[0] === 'update' && w[2]['data.verifiedRev'] === 1), 'never verified');
  /* an edit that invalidates a stale verification clears it */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(co({ verifiedRev: 1 }), co({ rev: 2, amountC: 5, kind: 'change', verifiedRev: 1, verifiedTotal: 185000 }), 'evD'));
  assert.ok(db.writes.some(w => w[0] === 'update' && w[2]['data.verifiedRev'] === 2 && w[2]['data.verifiedTotal'] === 5 && w[2]['data.verifiedSentence'] === 'This adds $0.05 to your contract.'), 'a revision is re-verified at its own rev, with its own sentence');
  /* S6: a stale stamp that no longer checks out loses its sentence too */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await H(db, 'co', ev(co(), co({ amountC: -5, verifiedRev: 1, verifiedTotal: 185000, verifiedSentence: 'This adds $1,850.00 to your contract.' }), 'evD2'));
  assert.deepStrictEqual(db.writes.filter(w => w[0] === 'update').map(w => w[2]), [{ 'data.verifiedRev': null, 'data.verifiedTotal': null, 'data.verifiedSentence': null }], 'S6: a cleared stamp clears the sentence');
  /* same event id twice: same document ids (a retry cannot double a line) */
  db = fakeDb({ enabled: true }, SITE); pt._resetCache();
  await pt.handle(db, ts, 'pmts', ev(null, pm(), 'evE')); await pt.handle(db, ts, 'pmts', ev(null, pm(), 'evE'));
  const ids = db.writes.filter(w => w[0] === 'set').map(w => w[1]);
  assert.deepStrictEqual(ids, ['sites/s1/hist/evE_0', 'sites/s1/hist/evE_0']);
  /* 2.483.0 G4: invoice and payment history is written with the switch off; change orders still wait for it */
  pt._resetCache(); db = fakeDb({ enabled: false }, SITE);
  r = await pt.handle(db, ts, 'inv', ev(inv(), inv({ status: 'sent' }), 'evF'));
  assert.strictEqual(r.lines, 1); assert.strictEqual(db.writes[0][1], 'sites/s1/hist/evF_0'); assert.strictEqual(db.writes[0][2].kind, 'sent');
  pt._resetCache(); db = fakeDb(undefined, SITE);
  r = await pt.handle(db, ts, 'pmts', ev(null, pm(), 'evG')); assert.strictEqual(r.lines, 1, 'no settings doc: payments still get their line');
  pt._resetCache(); db = fakeDb({ enabled: false }, SITE);
  r = await H(db, 'co', ev(null, co(), 'evOff2'));
  assert.ok(!db.writes.some(w => /hist/.test(w[1])), '#8 change-order history lines stay behind the switch'); assert.strictEqual(r.verified, true, '#8 the check does not');
  /* #8 idempotent: a late or retried event for rev 1 re-checks the change order as it is now (rev 2) and never puts rev 1's stamp back */
  pt._resetCache(); db = fakeDb({ enabled: true }, SITE);
  db.docs['sites/s1/co/c1'] = co({ rev: 2, amountC: 210000, verifiedRev: 2, verifiedTotal: 210000, verifiedSentence: 'This adds $2,100.00 to your contract.' });
  r = await H(db, 'co', ev(null, co(), 'evOld'));
  assert.ok(!db.writes.some(w => w[0] === 'update'), '#8 an old event writes no stamp over a newer verified revision');
  db = fakeDb({ enabled: true }, SITE); db.docs['sites/s1/co/c1'] = co({ rev: 2, amountC: 210000 });
  await H(db, 'co', ev(null, co(), 'evOld2'));
  assert.deepStrictEqual(db.writes.filter(w => w[0] === 'update').map(w => w[2]), [{ 'data.verifiedRev': 2, 'data.verifiedTotal': 210000, 'data.verifiedSentence': 'This adds $2,100.00 to your contract.' }], '#8 it stamps the current revision');
  db = fakeDb({ enabled: true }, SITE); db.docs['sites/s1/co/c1'] = co({ status: 'withdrawn' });
  await H(db, 'co', ev(null, co(), 'evOld3')); assert.ok(!db.writes.some(w => w[0] === 'update'), '#8 a change order that moved on is left alone');
  /* same event twice: the second run writes nothing new (the stamp already matches) */
  db = fakeDb(undefined, SITE); pt._resetCache();
  const e2 = ev(null, co(), 'evTwice'); await H(db, 'co', e2); db.docs['sites/s1/co/c1'] = co({ verifiedRev: 1, verifiedTotal: 185000, verifiedSentence: 'This adds $1,850.00 to your contract.' }); await H(db, 'co', e2);
  assert.strictEqual(db.writes.filter(w => w[0] === 'update').length, 1, '#8 a retry of the same event is a no-op');
  /* #8 the builder's re-check: money builders on a live house only */
  const LIVE = { mode: 'live', members: { uB: 'builder', uX: 'builder', uH: 'client' }, meta: { memberInfo: { uX: { name: 'Sam', rpRole: 'super', gates: {} } } } };
  const money = require('./lib/push').moneyBuilderUids;
  pt._resetCache(); db = fakeDb(undefined, LIVE); db.docs['sites/s1/co/c1'] = co();
  assert.deepStrictEqual(await pt.recheckCo(db, ts, 'uX', 's1', 'c1', money), { ok: false, reason: 'not-allowed' }, '#8 a builder without money cannot re-check');
  assert.deepStrictEqual(await pt.recheckCo(db, ts, 'uH', 's1', 'c1', money), { ok: false, reason: 'not-allowed' }, '#8 the homeowner cannot');
  assert.strictEqual(db.writes.length, 0);
  assert.deepStrictEqual(await pt.recheckCo(db, ts, 'uB', 's1', 'c1', money), { ok: true, verified: true, rev: 1 }, '#8 the owner re-checks');
  assert.deepStrictEqual(db.writes.map(w => w[2]), [{ 'data.verifiedRev': 1, 'data.verifiedTotal': 185000, 'data.verifiedSentence': 'This adds $1,850.00 to your contract.' }]);
  db.docs['sites/s1/co/c1'] = co({ verifiedRev: 1, verifiedTotal: 185000, verifiedSentence: 'This adds $1,850.00 to your contract.' });
  assert.deepStrictEqual(await pt.recheckCo(db, ts, 'uB', 's1', 'c1', money), { ok: true, verified: true, rev: 1 }); assert.strictEqual(db.writes.length, 1, '#8 re-check twice: one write');
  pt._resetCache(); db = fakeDb({ enabled: true }, LIVE); db.docs['sites/s1/co/c1'] = co({ amountC: -5 });
  r = await pt.recheckCo(db, ts, 'uB', 's1', 'c1', money);
  assert.deepStrictEqual(r, { ok: true, verified: false, rev: 1 }); assert.ok(db.writes.some(w => w[1] === 'sites/s1/hist/recheck_c1_r1' && w[2].kind === 'needs_check'), '#8 a bad amount still needs a check');
  db = fakeDb(undefined, LIVE); db.docs['sites/s1/co/c1'] = co({ status: 'approved' });
  assert.strictEqual((await pt.recheckCo(db, ts, 'uB', 's1', 'c1', money)).reason, 'not-sent');
  db = fakeDb(undefined, Object.assign({}, LIVE, { mode: 'demo' })); db.docs['sites/s1/co/c1'] = co();
  assert.strictEqual((await pt.recheckCo(db, ts, 'uB', 's1', 'c1', money)).reason, 'no-site', '#8 a house that is not live is refused');
  /* 2.483.0 G6: a deleted draft leaves a line; a deleted sent invoice (refused by A2 anyway) does not */
  pt._resetCache(); db = fakeDb({ enabled: false }, SITE);
  r = await pt.handle(db, ts, 'inv', ev(inv({ status: 'draft', title: 'Draw 3' }), null, 'evH'));
  assert.strictEqual(r.lines, 1); assert.deepStrictEqual([db.writes[0][1], db.writes[0][2].kind, db.writes[0][2].refType, db.writes[0][2].note, db.writes[0][2].at], ['sites/s1/hist/evH_0', 'draft_deleted', 'inv', 'Draw 3', 'SERVER_TS']);
  db = fakeDb({ enabled: false }, SITE);
  assert.deepStrictEqual(await pt.handle(db, ts, 'inv', ev(inv({ status: 'sent' }), null, 'evI')), { skipped: 'delete' }); assert.strictEqual(db.writes.length, 0);
  db = fakeDb({ enabled: false }, SITE);
  assert.deepStrictEqual(await pt.handle(db, ts, 'pmts', ev(pm(), null, 'evJ')), { skipped: 'delete' });
  /* #8 wiring (source): retry is on for the change-order trigger, and the re-check endpoint uses the money gate */
  const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  assert.ok(/exports\.paperTrailCo = onDocumentWritten\(\{ document: 'sites\/\{siteId\}\/co\/\{docId\}', retry: true \}/.test(src), '#8 paperTrailCo has retry: true');
  assert.ok(/exports\.coRecheck = onRequest[\s\S]{0,400}requireUser[\s\S]{0,400}recheckCo\([\s\S]{0,300}push\.moneyBuilderUids\)/.test(src), '#8 coRecheck: signed-in user, money gate');
  assert.ok(/attempt: \(s, l\) => db\.runTransaction/.test(src), '#9 the receipt trigger counts its runs');
  console.log('paperTrail: all checks passed (cents, sentences, M-14 verify, 10,000-invoice property, history lines, handler gate)');
})().catch(e => { console.error(e); process.exit(1); });

/* M-18: flags become one history line; a resolve names its flag; edits and odd shapes write nothing */
{
  const fl = pt.flagLine({ kind: 'flag', targetType: 'inv', targetId: 'inv_1', note: 'Tile price is wrong', byUid: 'uH' }, 'fl_a');
  assert.deepStrictEqual([fl.kind, fl.ref, fl.refType, fl.flagId, fl.note, fl.by], ['flagged', 'inv_1', 'inv', 'fl_a', 'Tile price is wrong', 'uH']);
  const rs = pt.flagLine({ kind: 'resolve', targetType: 'inv', targetId: 'inv_1', note: 'Fixed on INV-004', ref: 'fl_a', byUid: 'uB' }, 'fl_b');
  assert.deepStrictEqual([rs.kind, rs.flagRef], ['flag_resolved', 'fl_a']);
  assert.strictEqual(pt.flagLine({ kind: 'edit', targetType: 'inv', targetId: 'x' }, 'f'), null);
  assert.strictEqual(pt.flagLine({ kind: 'flag', targetType: 'budget', targetId: 'x' }, 'f'), null);
  (async () => {
    const writes = [];
    const fakeDb = { collection: (c) => ({ doc: (id) => ({ get: async () => (c === 'settings' ? { exists: true, data: () => ({ enabled: true }) } : { data: () => ({ meta: { memberInfo: { uH: { name: 'Ana Ruiz' } } } }) }), collection: (cc) => ({ doc: (d) => ({ set: async (row) => { writes.push([cc, d, row]); } }) }) }) }) };
    pt._resetCache();
    const ev = (before, after, id) => ({ id: 'ev' + id, params: { siteId: 's1', docId: 'fl_' + id }, data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } });
    const F = { kind: 'flag', targetType: 'co', targetId: 'c1', note: 'Wrong room', byUid: 'uH' };
    pt._resetCache(); let r = await pt.handleFlag(fakeDb, () => 'TS', ev(null, F, 1));
    assert.strictEqual(r.lines, 1); assert.strictEqual(writes.length, 1);
    assert.deepStrictEqual([writes[0][0], writes[0][1], writes[0][2].kind, writes[0][2].byName, writes[0][2].at, writes[0][2].src], ['hist', 'ev1_0', 'flagged', 'Ana Ruiz', 'TS', 'flags/fl_1']);
    pt._resetCache(); r = await pt.handleFlag(fakeDb, () => 'TS', ev(F, Object.assign({}, F, { note: 'x' }), 2));
    assert.strictEqual(writes.length, 1, 'an edit writes no line');
    pt._resetCache(); r = await pt.handleFlag(fakeDb, () => 'TS', ev(null, { kind: 'resolve', targetType: 'co', targetId: 'c1', note: 'Moved', ref: 'fl_1', byUid: 'uB' }, 3));
    assert.strictEqual(writes.length, 2); assert.strictEqual(writes[1][2].kind, 'flag_resolved'); assert.strictEqual(writes[1][2].flagRef, 'fl_1');
    pt._resetCache();
    const offDb = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) };
    r = await pt.handleFlag(offDb, () => 'TS', ev(null, F, 4));
    assert.strictEqual(r.skipped, 'off');
    pt._resetCache();
    console.log('paperTrail flags (M-18): ok');
  })().catch(e => { console.error(e); process.exit(1); });
}
