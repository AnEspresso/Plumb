'use strict';
/* Money tests run (Peter 12/9/2026): the paper trail as the people on a house see it. Plain node, no emulator, no deploy.
   Each story writes records the way the app does (one write = one trigger event, before and after), runs the REAL
   history writer (paperTrail.handle) and the REAL receipt writer (receipts.handle) on an in-memory Firestore, and asserts
   what ends up on the history list and in each person's email: the lines, their amounts in whole cents, who, and the words.
   The app-side flows (the same functions driven by the real app) are app/moneyflows.js.

   Known money bugs are KNOWN checks: the right behavior, expected to fail today, printed, and not failing the file.
   One that starts passing fails the file ("fixed? make it a normal check"), so a fix is noticed and promoted on purpose. */
const assert = require('assert');
const pt = require('./lib/paperTrail');
const rc = require('./lib/receipts');

const known = [], fixed = [];
function KNOWN(name, cond, note) { if (cond) fixed.push(name); else known.push(name + ' [' + note + ']'); }

/* ---- an in-memory Firestore: get, set (merge), update (dotted paths), collection, doc, batch, runTransaction ---- */
function memDb(seed) {
  const store = Object.assign({}, seed || {});
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  /* like Firestore: "Cannot use undefined as a Firestore value" (the deployed functions do not set ignoreUndefinedProperties) */
  const noUndefined = (v, at) => { if (v === undefined) throw new Error('undefined value at ' + at); if (v && typeof v === 'object') Object.keys(v).forEach(k => noUndefined(v[k], at + '.' + k)); };
  const merge = (t, d) => { Object.keys(d).forEach(k => { if (isObj(d[k]) && isObj(t[k])) merge(t[k], d[k]); else t[k] = clone(d[k]); }); return t; };
  const ref = (path) => ({ path, id: path.split('/').pop(),
    get: async () => ({ id: path.split('/').pop(), exists: store[path] != null, data: () => clone(store[path]) }),
    set: async (v, o) => { noUndefined(v, path); store[path] = (o && o.merge && store[path]) ? merge(clone(store[path]), v) : clone(v); },
    update: async (v) => { if (store[path] == null) throw new Error('NOT_FOUND ' + path); const cur = clone(store[path]);
      Object.keys(v).forEach(k => { const ks = k.split('.'); let o = cur; ks.slice(0, -1).forEach(x => { o = o[x] = isObj(o[x]) ? o[x] : {}; }); o[ks[ks.length - 1]] = clone(v[k]); }); store[path] = cur; },
    collection: (c) => ({ doc: (id) => ref(path + '/' + c + '/' + id) }) });
  return { store, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    batch: () => { const ops = []; return { set: (r, v, o) => ops.push(() => r.set(v, o)), commit: async () => { for (const f of ops) await f(); } }; },
    runTransaction: async (fn) => { const ops = []; const out = await fn({ get: (r) => r.get(), set: (r, v, o) => ops.push(() => r.set(v, o)), update: (r, v) => ops.push(() => r.update(v)) }); for (const f of ops) await f(); return out; } };
}

/* ---- one house, its people, and the two triggers ---- */
function house(opts) {
  opts = opts || {};
  const SITE = { street: '12 Oak St', members: { uB: 'builder', uP: 'builder', uS: 'builder', uH: 'client', uC: 'sub' },
    meta: { memberInfo: { uB: { name: 'Dean Walsh', rpRole: 'owner' }, uP: { name: 'Pat Lee', rpRole: 'pm', gates: { moneyCo: true } },
      uS: { name: 'Sam Ortiz', rpRole: 'super', gates: {} }, uH: { name: 'Ana Ruiz' }, uC: { name: 'Clearwater Plumbing' } } } };
  const db = memDb({ 'settings/paperTrail': { enabled: opts.off ? false : true, receipts: !opts.off }, 'sites/s1': SITE });
  let clock = 1796900000000, ev = 0;
  const ts = () => (clock += 1000);
  const emails = [], notified = [], archived = {}, claims = {};
  const deps = { db, ts, bucketName: 'arch', from: 'SitePlumb <r@x.test>',
    bucket: { file: (n) => ({ save: async (buf) => { if (archived[n]) { const e = new Error('precondition'); e.code = 412; throw e; } archived[n] = Buffer.from(buf); } }) },
    emailOf: async (u) => ({ uB: 'dean@b.test', uP: 'pat@b.test', uS: 'sam@b.test', uH: 'ana@h.test', uC: 'crew@c.test' })[u],
    sendEmail: async (m) => { emails.push(m); }, notify: async (s, l) => { notified.push(l.kind); },
    claim: async (s, l, u) => { const k = l + '/' + u; if (claims[k]) return false; claims[k] = 1; return true; },
    release: async (s, l, u) => { delete claims[l + '/' + u]; }, attempt: async () => 1 };
  const docs = { inv: {}, co: {}, pmts: {} };
  const hist = () => Object.keys(db.store).filter(k => k.startsWith('sites/s1/hist/')).map(k => Object.assign({ id: k.slice(14) }, db.store[k]))
    .sort((a, b) => (a.at - b.at) || ((a.seq || 0) - (b.seq || 0)));
  /* one write by one person: the record as the app writes it (data + who), then the history trigger, then a receipt per new line */
  async function write(coll, id, data, byUid, evId) {
    const path = 'sites/s1/' + coll + '/' + id;
    const before = db.store[path] ? JSON.parse(JSON.stringify(db.store[path])) : null;
    const after = data == null ? null : { data: JSON.parse(JSON.stringify(data)), byUid, updatedAt: clock };
    if (after) db.store[path] = after; else delete db.store[path];
    const had = new Set(hist().map(l => l.id));
    pt._resetCache(); rc._reset();
    const event = { id: evId || ('e' + (++ev)), time: new Date(clock).toISOString(), params: { siteId: 's1', docId: id },
      data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } };
    const res = await pt.handle(db, ts, coll, event);
    for (const l of hist().filter(x => !had.has(x.id))) {
      rc._reset(); await rc.handle(deps, { params: { siteId: 's1', lineId: l.id }, data: { data: () => db.store['sites/s1/hist/' + l.id] }, time: event.time });
    }
    return res;
  }
  const rec = (coll, id) => (db.store['sites/s1/' + coll + '/' + id] || {}).data;
  return { db, deps, write, hist, emails, notified, archived, rec, docs, ts };
}
const kinds = (L) => L.map(l => l.kind + (Number.isInteger(l.amountC) ? ':' + l.amountC : ''));
const to = (H, who) => H.emails.filter(m => m.to === who).map(m => m.text.split('\n')[0]);

(async () => {
  /* ── 1 · a change order: sent, updated, then signed on paper ── */
  {
    const H = house();
    const co = { id: 'c1', status: 'sent', no: 2, rev: 1, kind: 'change', amountC: 185050, title: 'Add a window', sentBy: 'uB' };
    await H.write('co', 'c1', co, 'uB');
    let r = H.rec('co', 'c1');
    assert.strictEqual(r.verifiedRev, 1, 'the server checks a sent change order and stamps its revision');
    assert.strictEqual(r.verifiedTotal, 185050);
    await H.write('co', 'c1', Object.assign({}, r, { rev: 2, amountC: 210000 }), 'uB');
    r = H.rec('co', 'c1');
    assert.deepStrictEqual([r.verifiedRev, r.verifiedTotal], [2, 210000], 'a revision is checked at its own revision and amount');
    await H.write('co', 'c1', Object.assign({}, r, { status: 'approved', approvedVia: 'paper', decidedBy: 'uB', decidedRev: 2, decidedName: 'Ana Ruiz', sentence: 'This adds $2,100.00 to your contract.' }), 'uB');
    const L = H.hist();
    assert.deepStrictEqual(kinds(L), ['sent:185050', 'changed:210000', 'approved:210000'], 'history: ' + JSON.stringify(kinds(L)));
    assert.deepStrictEqual(L.map(l => l.rev), [1, 2, 2]);
    assert.strictEqual(L[2].via, 'paper'); assert.strictEqual(L[2].signedName, 'Ana Ruiz'); assert.strictEqual(L[2].byName, 'Dean Walsh');
    /* receipts: the first sent was replaced by the update before it was mailed in this story? no: each line mails as it lands */
    const ana = to(H, 'ana@h.test');
    assert.deepStrictEqual(ana, ['Dean Walsh sent change order 2 for $1,850.50 on 12 Oak St.', 'Dean Walsh updated change order 2 for $2,100.00 on 12 Oak St.',
      'Dean Walsh approved change order 2 for $2,100.00 on 12 Oak St (signed on paper).'], JSON.stringify(ana));
    assert.ok(H.emails.filter(m => m.to === 'ana@h.test').pop().text.indexOf('What was agreed: This adds $2,100.00 to your contract.') > 0, 'the paper OK says what was agreed');
    assert.deepStrictEqual(Array.from(new Set(H.emails.map(m => m.to))).sort(), ['ana@h.test', 'dean@b.test', 'pat@b.test'], 'receipts go to the homeowner and the builders with money (not Sam, not the crew)');
    assert.ok(L.every(l => l.fp && l.rcStatus === 'sent' && H.archived['archive/s1/' + l.id + '.pdf']), 'every receipt line is archived and fingerprinted');
    assert.ok(L.every(l => rc.sha256(H.archived['archive/s1/' + l.id + '.pdf']) === l.fp), 'the fingerprint on each line is the archived PDF\'s');
  }
  /* ── 2 · a receipt for a revision that was replaced before it went out is marked superseded, never sent ── */
  {
    const H = house();
    await H.write('co', 'c1', { id: 'c1', status: 'sent', no: 1, rev: 1, kind: 'change', amountC: 5000 }, 'uB');
    const first = H.hist()[0];
    /* replay the first line's receipt after revision 2 landed (a late retry) */
    const r = H.rec('co', 'c1'); H.db.store['sites/s1/co/c1'].data = Object.assign({}, r, { rev: 2, amountC: 7000, verifiedRev: 2, verifiedTotal: 7000 });
    const n = H.emails.length;
    rc._reset(); const out = await rc.handle(Object.assign({}, H.deps, { claim: async () => true }), { params: { siteId: 's1', lineId: first.id + 'x' }, data: { data: () => Object.assign({}, first, { fp: undefined }) } });
    assert.deepStrictEqual(out, { skipped: 'superseded' }); assert.strictEqual(H.emails.length, n, 'a replaced revision is never mailed');
  }
  /* ── 3 · declined and withdrawn ── */
  {
    const H = house();
    await H.write('co', 'c1', { id: 'c1', status: 'sent', no: 3, rev: 1, kind: 'credit', amountC: -40000 }, 'uB');
    await H.write('co', 'c1', Object.assign({}, H.rec('co', 'c1'), { status: 'declined', decidedRev: 1, decidedBy: 'uH', declineNote: 'Not this one' }), 'uH');
    await H.write('co', 'c2', { id: 'c2', status: 'sent', no: 4, rev: 1, kind: 'change', amountC: 99 }, 'uB');
    await H.write('co', 'c2', Object.assign({}, H.rec('co', 'c2'), { status: 'withdrawn' }), 'uB');
    const L = H.hist();
    assert.deepStrictEqual(kinds(L), ['sent:-40000', 'declined', 'sent:99', 'withdrawn'], JSON.stringify(kinds(L)));
    assert.strictEqual(L[1].note, 'Not this one'); assert.strictEqual(L[1].by, 'uH'); assert.strictEqual(L[1].byName, 'Ana Ruiz');
    assert.deepStrictEqual(to(H, 'dean@b.test'), ['Dean Walsh sent change order 3 for a $400.00 credit on 12 Oak St.', 'Ana Ruiz declined change order 3 on 12 Oak St.', 'Dean Walsh sent change order 4 for $0.99 on 12 Oak St.', 'Dean Walsh withdrawn change order 4 on 12 Oak St.']);
  }
  /* ── 4 · a change order whose amount does not match its kind: never checked, a "needs a check" line, no receipt ── */
  {
    const H = house();
    await H.write('co', 'c1', { id: 'c1', status: 'sent', no: 5, rev: 1, kind: 'credit', amountC: 25000 }, 'uB');
    const r = H.rec('co', 'c1');
    assert.ok(r.verifiedRev == null && r.verifiedTotal == null, 'a credit with a positive amount is never stamped');
    assert.deepStrictEqual(H.hist().map(l => l.kind), ['sent', 'needs_check']);
    assert.strictEqual(H.hist().find(l => l.kind === 'sent').rcStatus, 'held', 'its receipt is held, not sent');
    assert.deepStrictEqual(H.notified, ['needs_check'], 'the builder is told');
    assert.strictEqual(H.emails.length, 0, 'nobody is emailed an amount the server did not check');
    /* the builder fixes it: revision 2 is checked and mailed */
    await H.write('co', 'c1', Object.assign({}, r, { rev: 2, kind: 'change' }), 'uB');
    assert.deepStrictEqual([H.rec('co', 'c1').verifiedRev, H.rec('co', 'c1').verifiedTotal], [2, 25000]);
    assert.deepStrictEqual(to(H, 'ana@h.test'), ['Dean Walsh updated change order 5 for $250.00 on 12 Oak St.']);
  }
  /* ── 5 · an invoice from an older phone (dollars only, float noise) reads in whole cents everywhere ── */
  {
    const H = house();
    const inv = { id: 'i1', no: 'INV-007', status: 'sent', items: [{ label: 'Trim', amount: 0.1 }, { label: 'Paint', amount: 0.2 }], total: 0.1 + 0.2, payments: [] };
    assert.strictEqual(pt.verifyInvoice(inv).ok, true, 'the server\'s own sum agrees with a float total');
    await H.write('inv', 'i1', inv, 'uB');
    await H.write('inv', 'i1', Object.assign({}, inv, { status: 'paid', payments: [{ id: 'p1', amount: 0.30000000000000004 }] }), 'uB');
    const L = H.hist();
    assert.deepStrictEqual(kinds(L), ['sent:30', 'paid:30', 'payment:30'], JSON.stringify(kinds(L)));
    assert.deepStrictEqual(to(H, 'ana@h.test').slice(0, 2), ['Dean Walsh sent invoice INV-007 for $0.30 on 12 Oak St.', 'Dean Walsh marked paid invoice INV-007 for $0.30 on 12 Oak St.']);
    /* a record with the old "num" field and no "no" */
    const H2 = house();
    await H2.write('inv', 'i2', { id: 'i2', num: 'INV-003', status: 'sent', totalC: 12345, total: 123.45, items: [{ amountC: 12345, amount: 123.45 }] }, 'uB');
    assert.strictEqual(H2.hist()[0].no, 'INV-003');
  }
  /* ── 6 · the same write delivered twice (a retried trigger): one line, one email per person ── */
  {
    const H = house();
    const inv = { id: 'i1', no: 'INV-001', status: 'sent', totalC: 100000, total: 1000, items: [{ amountC: 100000, amount: 1000 }], payments: [] };
    await H.write('inv', 'i1', inv, 'uB', 'evSame');
    const L1 = H.hist().length, M1 = H.emails.length;
    /* the trigger runs again for the same event: same line id, and the receipt is already archived */
    H.db.store['sites/s1/inv/i1'] = null;
    await H.write('inv', 'i1', inv, 'uB', 'evSame');
    assert.strictEqual(H.hist().length, L1, 'a retry writes the same line, not a second one');
    assert.strictEqual(H.emails.length, M1, 'a retry emails nobody twice');
  }
  /* ── 7 · flags: the homeowner says something is wrong, the builder resolves it ── */
  {
    const H = house();
    const fl = async (id, f) => { pt._resetCache(); return pt.handleFlag(H.db, H.ts, { id: 'f' + id, params: { siteId: 's1', docId: id }, data: { before: { exists: false }, after: { exists: true, data: () => f } } }); };
    await fl('fl1', { kind: 'flag', targetType: 'inv', targetId: 'i1', note: 'Charged twice for tile', byUid: 'uH' });
    await fl('fl2', { kind: 'resolve', targetType: 'inv', targetId: 'i1', ref: 'fl1', note: 'Credit added', byUid: 'uB' });
    await fl('fl3', { kind: 'flag', targetType: 'house', targetId: 'x', byUid: 'uH' });
    const L = H.hist();
    assert.deepStrictEqual(L.map(l => [l.kind, l.byName, l.note, l.flagRef || '']), [['flagged', 'Ana Ruiz', 'Charged twice for tile', ''], ['flag_resolved', 'Dean Walsh', 'Credit added', 'fl1']]);
  }
  /* ── 8 · with the switch off: invoices and payments (deleted drafts too) still get their lines; change orders and receipts wait ── */
  {
    const H = house({ off: true });
    await H.write('inv', 'i1', { id: 'i1', no: 'INV-001', status: 'sent', totalC: 500, total: 5, items: [{ amountC: 500, amount: 5 }] }, 'uB');
    await H.write('pmts', 'p1', { id: 'p1', amount: 12.5, amountC: 1250 }, 'uB');
    await H.write('inv', 'd1', { id: 'd1', status: 'draft', title: 'Old draft' }, 'uB');
    await H.write('inv', 'd1', null, 'uB');
    await H.write('co', 'c1', { id: 'c1', status: 'sent', no: 1, rev: 1, kind: 'change', amountC: 100 }, 'uB');
    assert.deepStrictEqual(kinds(H.hist()), ['sent:500', 'payment:1250', 'draft_deleted'], JSON.stringify(kinds(H.hist())));
    assert.strictEqual(H.rec('co', 'c1').verifiedRev, 1, 'the change-order check runs with the switch off');
    assert.strictEqual(H.emails.length, 0, 'no receipts with the switch off');
    const H2 = house();
    await H2.write('inv', 'd1', { id: 'd1', status: 'draft', title: 'Old draft' }, 'uB');
    await H2.write('inv', 'd1', null, 'uB');
    assert.deepStrictEqual(H2.hist().map(l => [l.kind, l.note]), [['draft_deleted', 'Old draft']], 'switch on: a deleted draft leaves one line');
    await H2.write('inv', 'i9', { id: 'i9', no: 'INV-009', status: 'sent', total: 1, totalC: 100, items: [{ amountC: 100, amount: 1 }] }, 'uB');
    await H2.write('inv', 'i9', null, 'uB');
    assert.strictEqual(H2.hist().filter(l => l.kind === 'draft_deleted').length, 1, 'a sent invoice that disappears is not a deleted draft');
  }
  /* ── 9 · the history adds up to the record: 400 seeded invoice stories ── */
  {
    let seed = 20261209; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let story = 0; story < 400; story++) {
      let inv = { id: 'i', no: 'INV-001', status: 'sent', items: [{ label: 'a', amountC: 1 + Math.floor(rnd() * 900000) }], payments: [] };
      inv.items[0].amount = inv.items[0].amountC / 100;
      const sum = (v) => v.items.reduce((a, it) => a + it.amountC, 0);
      inv.totalC = sum(inv); inv.total = inv.totalC / 100;
      let all = pt.linesFor('inv', { data: { status: 'draft' }, byUid: 'uB' }, { data: inv, byUid: 'uB' });
      let pid = 0;
      for (let step = 0; step < 12; step++) {
        const next = JSON.parse(JSON.stringify(inv)); const k = Math.floor(rnd() * 4);
        if (k === 0) { const c = 1 + Math.floor(rnd() * 50000); next.payments.push({ id: 'p' + (++pid), amountC: c, amount: c / 100 }); }
        else if (k === 1) { const live = next.payments.filter(p => !p.voidedAt); if (live.length) { const p = live[Math.floor(rnd() * live.length)]; p.voidedAt = 1; p.voidReason = 'r'; } }
        else if (k === 2) { const c = (rnd() < 0.5 ? -1 : 1) * (1 + Math.floor(rnd() * 20000)); next.items.push({ label: 'adj', amountC: c, amount: c / 100, adj: true }); next.totalC = sum(next); next.total = next.totalC / 100; }
        else { if (rnd() < 0.3 && next.status !== 'approved') next.status = 'approved'; }
        const paid = next.payments.filter(p => !p.voidedAt).reduce((a, p) => a + p.amountC, 0);
        if (next.status !== 'approved' || paid >= next.totalC) next.status = paid >= next.totalC && next.totalC > 0 ? 'paid' : (next.status === 'paid' ? (inv.status === 'approved' || next.approvedAt ? 'approved' : 'sent') : next.status);
        if (next.status === 'approved') next.approvedAt = next.approvedAt || 1;
        all = all.concat(pt.linesFor('inv', { data: inv, byUid: 'uB' }, { data: next, byUid: 'uB' }));
        inv = next;
      }
      const live = inv.payments.filter(p => !p.voidedAt).reduce((a, p) => a + p.amountC, 0);
      const trail = all.reduce((a, l) => a + (l.kind === 'payment' ? l.amountC : l.kind === 'payment_voided' ? -l.amountC : 0), 0);
      assert.strictEqual(trail, live, 'story ' + story + ': payments on the history minus voids = the live payments on the record');
      const adj = all.filter(l => l.kind === 'credit_added' || l.kind === 'charge_added');
      assert.strictEqual(adj.reduce((a, l) => a + l.amountC, 0), inv.totalC - inv.items[0].amountC, 'story ' + story + ': credits and charges on the history = the change in the total');
      if (adj.length) assert.strictEqual(adj[adj.length - 1].totalC, inv.totalC, 'story ' + story + ': the last credit or charge line carries the total as it ended');
      assert.ok(all.every(l => l.amountC == null || Number.isInteger(l.amountC)), 'every amount on the history is whole cents');
      assert.strictEqual(all.filter(l => l.kind === 'payment').length, inv.payments.length, 'story ' + story + ': one Payment line per payment, ever');
      assert.strictEqual(all.filter(l => l.kind === 'payment_voided').length, inv.payments.filter(p => p.voidedAt).length, 'story ' + story + ': one void line per voided payment');
    }
  }
  /* ── 12 · a write that changes nothing about where a record stands writes no line (no doubled history) ── */
  {
    const inv = (o) => ({ data: Object.assign({ id: 'i1', no: 'INV-004', status: 'sent', totalC: 5000, total: 50, items: [{ amountC: 5000, amount: 50 }], payments: [] }, o || {}), byUid: 'uB' });
    const co = (o) => ({ data: Object.assign({ id: 'c1', no: 6, status: 'sent', rev: 1, kind: 'change', amountC: 700 }, o || {}), byUid: 'uB' });
    const same = [
      ['inv', inv(), inv({ t: 2 })], ['inv', inv({ status: 'approved', approvedAt: 1 }), inv({ status: 'approved', approvedAt: 1, t: 2 })],
      ['inv', inv({ status: 'paid' }), inv({ status: 'paid', paidAt: 9 })], ['inv', inv({ status: 'void', voidReason: 'x' }), inv({ status: 'void', voidReason: 'x', t: 3 })],
      ['inv', inv({ status: 'overdue' }), inv({ status: 'sent' })], ['inv', inv({ status: 'partial' }), inv({ status: 'sent' })], ['inv', inv({ status: 'void' }), inv({ status: 'sent' })],
      ['co', co(), co({ verifiedRev: 1, verifiedTotal: 700 })], ['co', co({ status: 'approved', decidedRev: 1 }), co({ status: 'approved', decidedRev: 1, t: 2 })],
      ['co', co({ status: 'declined' }), co({ status: 'declined', t: 2 })], ['co', co({ status: 'withdrawn' }), co({ status: 'withdrawn', t: 2 })],
      ['pmts', { data: { id: 'p1', amountC: 100, voidedAt: 3, voidReason: 'x' } }, { data: { id: 'p1', amountC: 100, voidedAt: 3, voidReason: 'x', t: 4 } }],
      ['inv', inv({ items: [{ amountC: 5000, amount: 50 }] }), inv({ items: [{ amountC: 5000, amount: 50 }, { amountC: 1, amount: 0.01 }] })],
    ];
    same.forEach(([c, b, a], i) => assert.deepStrictEqual(pt.linesFor(c, b, a), [], 'no line for an unchanged state, case ' + i + ': ' + JSON.stringify(pt.linesFor(c, b, a))));
    /* an invoice that comes back to sent from partial is not sent twice, but one that is sent from draft or nothing is */
    assert.deepStrictEqual(pt.linesFor('inv', null, inv()).map(l => l.kind), ['sent']);
    assert.deepStrictEqual(pt.linesFor('inv', inv({ status: 'draft' }), inv()).map(l => l.kind), ['sent']);
  }
  /* ── 13 · every line says exactly what happened: kind, record, who, amount, number, note ── */
  {
    const I = (o, by) => ({ data: Object.assign({ id: 'i7', no: 'INV-012', status: 'sent', totalC: 123456, total: 1234.56, items: [{ amountC: 123456, amount: 1234.56 }], payments: [] }, o || {}), byUid: by || 'uB' });
    assert.deepStrictEqual(pt.linesFor('inv', I({ status: 'draft' }), I()), [{ kind: 'sent', ref: 'i7', refType: 'inv', by: 'uB', amountC: 123456, no: 'INV-012' }]);
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ status: 'approved', sentence: 'This invoice is $1,234.56.' }, 'uH')), [{ kind: 'approved', ref: 'i7', refType: 'inv', by: 'uH', amountC: 123456, no: 'INV-012', sentence: 'This invoice is $1,234.56.' }]);
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ status: 'approved' }, 'uH'))[0].sentence, '');
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ status: 'paid' })), [{ kind: 'paid', ref: 'i7', refType: 'inv', by: 'uB', amountC: 123456, no: 'INV-012' }]);
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ status: 'void', voidReason: 'Wrong house' })), [{ kind: 'voided', ref: 'i7', refType: 'inv', by: 'uB', amountC: 123456, no: 'INV-012', note: 'Wrong house' }]);
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ status: 'void' }))[0].note, '');
    /* an older record numbered in "num" */
    const N = (o) => { const r = I(o); delete r.data.no; r.data.num = 'INV-002'; return r; };
    assert.deepStrictEqual(['approved', 'paid', 'void'].map(st => pt.linesFor('inv', N(), N({ status: st }))[0].no), ['INV-002', 'INV-002', 'INV-002']);
    assert.strictEqual(pt.linesFor('inv', N(), N({ items: N().data.items.concat([{ amountC: -100, amount: -1, adj: true, label: 'x'.repeat(250) }]) }))[0].no, 'INV-002');
    const adj = pt.linesFor('inv', I(), I({ items: I().data.items.concat([{ amountC: -100, amount: -1, adj: true, label: 'x'.repeat(250) }]), totalC: 123356, total: 1233.56 }));
    assert.deepStrictEqual(adj, [{ kind: 'credit_added', ref: 'i7', refType: 'inv', by: 'uB', amountC: -100, no: 'INV-012', note: 'x'.repeat(200), totalC: 123356 }], 'a credit line: its amount, the new total, and the label cut at 200');
    /* a credit or charge on a draft is not a line, and neither is one on a record with no before */
    assert.deepStrictEqual(pt.linesFor('inv', I({ status: 'draft', items: [] }), I({ status: 'draft' })), []);
    assert.deepStrictEqual(pt.linesFor('inv', null, I({ items: I().data.items.concat([{ amountC: 5, amount: 0.05, adj: true }]) })).map(l => l.kind), ['sent']);
    /* payments on an invoice: the line names the payment; a payment recorded already void is only a void line */
    /* K3: a payment line on an invoice carries the invoice number, like every other invoice line */
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ payments: [{ id: 'pA', amountC: 2500, amount: 25 }] })), [{ kind: 'payment', ref: 'i7', refType: 'inv', by: 'uB', payRef: 'pA', amountC: 2500, no: 'INV-012' }]);
    assert.deepStrictEqual(pt.linesFor('inv', I({ payments: [{ id: 'pA', amountC: 2500 }] }), I({ payments: [{ id: 'pA', amountC: 2500, voidedAt: 4, voidReason: 'Returned' }] })), [{ kind: 'payment_voided', ref: 'i7', refType: 'inv', by: 'uB', payRef: 'pA', amountC: 2500, no: 'INV-012', note: 'Returned' }]);
    assert.deepStrictEqual([pt.linesFor('inv', N(), N({ payments: [{ id: 'pA', amountC: 2500 }] }))[0].no, pt.linesFor('inv', N({ payments: [{ id: 'pA', amountC: 2500 }] }), N({ payments: [{ id: 'pA', amountC: 2500, voidedAt: 4 }] }))[0].no], ['INV-002', 'INV-002'], 'K3: an older record numbered in "num" too');
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ payments: [{ id: 'pB', amountC: 99, voidedAt: 4 }] })).map(l => l.kind + ':' + l.payRef + ':' + l.note), ['payment_voided:pB:'], 'a payment that arrives already void: one void line, never a payment line');
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ payments: [{ amountC: 77 }] })).map(l => l.payRef), ['0'], 'an older payment with no id is named by its place');
    assert.deepStrictEqual(pt.linesFor('inv', I({ payments: [{ amountC: 77 }] }), I({ payments: [{ amountC: 77, voidedAt: 1, voidReason: 'r' }] })).map(l => l.kind + ':' + l.payRef), ['payment_voided:0']);
    /* payments outside invoices */
    const M = (o) => ({ data: Object.assign({ id: 'm3', amountC: 4200, amount: 42 }, o || {}), byUid: 'uP' });
    assert.deepStrictEqual(pt.linesFor('pmts', null, M()), [{ kind: 'payment', ref: 'm3', refType: 'pmt', by: 'uP', amountC: 4200 }]);
    assert.deepStrictEqual(pt.linesFor('pmts', M(), M({ voidedAt: 5, voidReason: 'Typo' })), [{ kind: 'payment_voided', ref: 'm3', refType: 'pmt', by: 'uP', amountC: 4200, note: 'Typo' }]);
    assert.deepStrictEqual(pt.linesFor('pmts', M(), M({ voidedAt: 5 }))[0].note, '');
    assert.deepStrictEqual(pt.linesFor('pmts', null, M({ voidedAt: 5, voidReason: 'x' })).map(l => l.kind), ['payment_voided'], 'recorded already void: one void line');
    const noId = { data: { amountC: 10, amount: 0.1 }, byUid: 'uB' };
    assert.deepStrictEqual(pt.linesFor('pmts', null, noId)[0].ref, '');
    assert.deepStrictEqual(pt.linesFor('pmts', noId, { data: { amountC: 10, voidedAt: 1 }, byUid: 'uB' })[0].ref, '');
    assert.deepStrictEqual(pt.linesFor('flags', null, M()), [], 'another collection writes no money line');
    /* change orders: each line carries its revision, number and words */
    const C = (o, by) => ({ data: Object.assign({ id: 'c4', no: 9, status: 'sent', rev: 1, kind: 'change', amountC: 31000 }, o || {}), byUid: by || 'uB' });
    assert.deepStrictEqual(pt.linesFor('co', C({ status: 'draft' }), C()), [{ kind: 'sent', ref: 'c4', refType: 'co', by: 'uB', rev: 1, amountC: 31000, no: 9 }]);
    assert.deepStrictEqual(pt.linesFor('co', C(), C({ rev: 2, amountC: 32000 })), [{ kind: 'changed', ref: 'c4', refType: 'co', by: 'uB', rev: 2, amountC: 32000, no: 9 }]);
    assert.deepStrictEqual(pt.linesFor('co', C({ rev: 2 }), C({ status: 'approved', rev: 2, decidedRev: 2 }, 'uH')), [{ kind: 'approved', ref: 'c4', refType: 'co', by: 'uH', rev: 2, amountC: 31000, no: 9, via: 'app', sentence: '', signedName: '' }]);
    assert.deepStrictEqual(pt.linesFor('co', C(), C({ status: 'declined', decidedRev: 1 }, 'uH')), [{ kind: 'declined', ref: 'c4', refType: 'co', by: 'uH', rev: 1, no: 9, note: '' }]);
    assert.deepStrictEqual(pt.linesFor('co', C(), C({ status: 'withdrawn' })), [{ kind: 'withdrawn', ref: 'c4', refType: 'co', by: 'uB', rev: 1, no: 9 }]);
    assert.deepStrictEqual(pt.linesFor('co', C({ status: 'approved' }), C({ status: 'sent', rev: 2 })).map(l => l.kind), ['sent'], 'a change order sent again after an approval is a new send');
    assert.ok(Number.isNaN(pt.linesFor('co', null, C({ amountC: 310.5 }))[0].amountC), 'a change-order amount that is not whole cents is never read as a number');
    /* who: the writer's account first, then who decided, then who sent */
    assert.strictEqual(pt.linesFor('co', C(), { data: Object.assign({}, C().data, { status: 'approved', decidedBy: 'uH' }) })[0].by, 'uH');
    assert.strictEqual(pt.linesFor('co', null, { data: Object.assign({}, C().data, { sentBy: 'uP' }) })[0].by, 'uP');
    assert.strictEqual(pt.linesFor('co', null, { data: Object.assign({}, C().data) })[0].by, null);
    assert.strictEqual(pt.linesFor('co', null, { data: Object.assign({}, C().data, { id: undefined }) })[0].ref, '');
    /* the cents readers */
    [['-4.50', -450], [' 12.5 ', 1250], ['007.10', 710], [-0.005, -1], [Infinity, NaN], [null, NaN], [undefined, NaN], ['', NaN], ['1.2.3', NaN], ['1e5', NaN]].forEach(([v, want]) => {
      const g = pt.dollarsToCents(v); assert.ok(Object.is(g, want), 'dollarsToCents(' + JSON.stringify(v) + ') = ' + g + ', want ' + want); });
    assert.strictEqual(pt.centsOf({ amountC: 5, amount: 9 }, 'amount'), 5, 'the whole-cents twin is read first');
    assert.strictEqual(pt.centsOf({ amountC: 5.5, amount: 9 }, 'amount'), 900, 'a twin that is not whole is ignored');
    assert.ok(Number.isNaN(pt.centsOf(null, 'amount')));
    assert.deepStrictEqual([0, 7, 123456789, -100].map(pt.fmtCents), ['$0.00', '$0.07', '$1,234,567.89', '−$1.00']);
    assert.strictEqual(pt.verifyCo({ amountC: 100, kind: 'change', rev: 0 }).ok, false, 'revision 0 is not a sent change order');
    assert.strictEqual(pt.verifyCo({ amountC: 100, kind: 'change', rev: 1 }).sentence, 'This adds $1.00 to your contract.');
    assert.strictEqual(pt.verifyCo({ amountC: -100, kind: 'change', rev: 1 }).sentence, '', 'no sentence for an amount that does not check');
    assert.strictEqual(pt.verifyCo(null).ok, false);
    assert.strictEqual(pt.verifyInvoice({ items: [{ amountC: 100 }], total: 1 }).sentence, 'This invoice is $1.00.');
    assert.strictEqual(pt.verifyInvoice({ items: [{ amountC: 100 }] }).ok, false, 'an invoice with no total does not check');
    assert.strictEqual(pt.invoiceTotalCents({}), 0); assert.strictEqual(pt.invoiceTotalCents({ items: [null, { amount: 2 }] }), NaN, 'a missing line does not count as $0');
  }
  /* ── 13b · edges the history must get right ── */
  {
    const C = (o) => ({ data: Object.assign({ id: 'c4', no: 9, status: 'sent', rev: 1, kind: 'change', amountC: 31000 }, o || {}), byUid: 'uH' });
    assert.deepStrictEqual(pt.linesFor('co', C(), C({ status: 'approved', rev: 2, decidedRev: 2 })).map(l => l.kind), ['approved'], 'approving a newer revision is one Approved line, not also Updated');
    const I = (o) => ({ data: Object.assign({ id: 'i1', no: 'INV-001', status: 'sent', totalC: 100, total: 1 }, o || {}), byUid: 'uB' });
    assert.deepStrictEqual(pt.linesFor('inv', I({ status: 'approved', approvedAt: 1 }), I({ status: 'sent' })), [], 'a stale write back to sent is not a new send');
    assert.deepStrictEqual(pt.linesFor('inv', I(), I({ items: [{ amountC: -50, amount: -0.5, adj: true, label: 'c' }] })).map(l => l.kind + ':' + l.amountC), ['credit_added:-50'], 'a credit on a record that had no line list yet');
    assert.deepStrictEqual(pt.linesFor('inv', I({ payments: [{ amountC: 5 }] }), I({ payments: [{ amountC: 5 }, { id: '0', amountC: 6 }] })).map(l => l.kind + ':' + l.payRef), ['payment:0'], 'a payment with id "0" is not the older payment in place 0');
    assert.deepStrictEqual(pt.linesFor('inv', I({ payments: [{ id: '1', amountC: 5 }] }), I({ payments: [{ id: '1', amountC: 5 }, { amountC: 6 }] })).map(l => l.kind + ':' + l.payRef), ['payment:1'], 'and an older payment with no id in place 1 is not the payment with id "1"');
    /* the server's check: an amount changed at the same revision is checked again; a stamp that still holds is not rewritten */
    const H = house();
    await H.write('co', 'c1', { id: 'c1', status: 'sent', no: 1, rev: 1, kind: 'change', amountC: 700 }, 'uB');
    await H.write('co', 'c1', Object.assign({}, H.rec('co', 'c1'), { amountC: 800 }), 'uB');
    assert.deepStrictEqual([H.rec('co', 'c1').verifiedRev, H.rec('co', 'c1').verifiedTotal], [1, 800], 'the stamp follows the amount at the same revision');
    assert.deepStrictEqual(await pt.checkCo(H.db, 's1', 'c1'), { status: 'sent', id: 'c1', rev: 1, ok: true, wrote: false }, 'a stamp that still holds is not written again');
    H.db.store['sites/s1/co/c1'].data = Object.assign({}, H.rec('co', 'c1'), { amountC: -5, verifiedRev: null, verifiedTotal: 800 });
    assert.deepStrictEqual(await pt.checkCo(H.db, 's1', 'c1'), { status: 'sent', id: 'c1', rev: 1, ok: false, wrote: true }, 'half a stamp on an amount that does not check is cleared');
    assert.ok(H.rec('co', 'c1').verifiedTotal === null && H.rec('co', 'c1').verifiedRev === null);
    assert.deepStrictEqual(await pt.checkCo(H.db, 's1', 'c1'), { status: 'sent', id: 'c1', rev: 1, ok: false, wrote: false }, 'and nothing is written once it is clear');
    assert.deepStrictEqual(await pt.checkCo(H.db, 's1', 'gone'), { status: null, ok: false, wrote: false });
    /* the "needs a check" line, exactly */
    const H2 = house();
    await H2.write('co', 'c2', { id: 'c2', status: 'sent', no: 2, rev: 1, kind: 'credit', amountC: 10 }, 'uB', 'evN');
    const nc = H2.db.store['sites/s1/hist/evN_check'];
    assert.deepStrictEqual(nc && { kind: nc.kind, ref: nc.ref, refType: nc.refType, rev: nc.rev, src: nc.src, by: nc.by, byName: nc.byName }, { kind: 'needs_check', ref: 'c2', refType: 'co', rev: 1, src: 'co/c2', by: null, byName: '' });
    /* a line by someone not on the roster has no name; every line names its source record */
    const H3 = house();
    await H3.write('pmts', 'p5', { id: 'p5', amountC: 300, amount: 3 }, 'uGone', 'evP');
    const pl = H3.db.store['sites/s1/hist/evP_0'];
    assert.deepStrictEqual([pl.byName, pl.by, pl.src, pl.seq], ['', 'uGone', 'pmts/p5', 0]);
    assert.deepStrictEqual(await pt.handle(H3.db, H3.ts, 'inv', { id: 'evQ', params: { siteId: 's1', docId: 'i0' }, data: { before: { exists: false }, after: { exists: true, data: () => ({ data: { id: 'i0', status: 'draft' } }) } } }), { lines: 0, verified: null }, 'a new draft writes no line');
  }
  /* ── 14 · the builder's re-check of a change order stuck waiting on the server's check ── */
  {
    const H = house();
    const live = Object.assign({}, H.db.store['sites/s1'], { mode: 'live' }); H.db.store['sites/s1'] = live;
    const money = (site) => ['uB', 'uP'];
    H.db.store['sites/s1/co/c1'] = { data: { id: 'c1', status: 'sent', no: 1, rev: 3, kind: 'change', amountC: 9900 } };
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uS', 's1', 'c1', money), { ok: false, reason: 'not-allowed' }, 'a builder without money cannot re-check');
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uB', 's1', 'nope', money), { ok: false, reason: 'no-co', status: null });
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, null, 's1', 'c1', money), { ok: false, reason: 'bad-request' });
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uB', 's1', 'c1', money), { ok: true, verified: true, rev: 3 });
    assert.deepStrictEqual([H.rec('co', 'c1').verifiedRev, H.rec('co', 'c1').verifiedTotal], [3, 9900], 'the re-check stamps the revision it read');
    H.db.store['sites/s1/co/c1'].data = Object.assign({}, H.rec('co', 'c1'), { rev: 4, kind: 'credit' });   /* a credit with a positive amount */
    pt._resetCache();
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uP', 's1', 'c1', money), { ok: true, verified: false, rev: 4 });
    assert.ok(H.rec('co', 'c1').verifiedRev == null && H.rec('co', 'c1').verifiedTotal == null, 'an amount that does not check clears the old stamp');
    const nc = H.db.store['sites/s1/hist/recheck_c1_r4'];
    assert.deepStrictEqual(nc && [nc.kind, nc.ref, nc.refType, nc.rev, nc.by, nc.src], ['needs_check', 'c1', 'co', 4, 'uP', 'co/c1'], 'and leaves one "needs a check" line, by the builder who asked');
    H.db.store['sites/s1/co/c1'].data.status = 'approved';
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uB', 's1', 'c1', money), { ok: false, reason: 'not-sent', status: 'approved' });
    H.db.store['sites/s1'] = Object.assign({}, live, { mode: 'demo' });
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uB', 's1', 'c1', money), { ok: false, reason: 'no-site' }, 'only on a live house');
    H.db.store['sites/s1'] = Object.assign({}, live, { meta: Object.assign({}, live.meta, { deleted: true }) });
    assert.deepStrictEqual(await pt.recheckCo(H.db, H.ts, 'uB', 's1', 'c1', money), { ok: false, reason: 'no-site' }, 'not on a deleted house');
  }
  /* ── 15 · flag lines and deleted drafts: only the shapes that are money events ── */
  {
    assert.deepStrictEqual(pt.flagLine({ kind: 'flag', targetType: 'co', targetId: 'c1', note: 'n'.repeat(600), byUid: 'uH' }, 'f9'),
      { kind: 'flagged', ref: 'c1', refType: 'co', flagId: 'f9', note: 'n'.repeat(500), by: 'uH' });
    assert.deepStrictEqual(pt.flagLine({ kind: 'resolve', targetType: 'pmt', targetId: 'p1', ref: 'f9' }, 'f10'), { kind: 'flag_resolved', ref: 'p1', refType: 'pmt', flagId: 'f10', note: '', by: null, flagRef: 'f9' });
    assert.strictEqual(pt.flagLine({ kind: 'resolve', targetType: 'sel', targetId: 's1' }, 'f11').flagRef, '');
    [{ kind: 'note', targetType: 'inv', targetId: 'i' }, { kind: 'flag', targetType: 'house', targetId: 'i' }, { kind: 'flag', targetType: 'inv' }, null].forEach((f, i) => assert.strictEqual(pt.flagLine(f, 'x'), null, 'not a money flag ' + i));
    const H = house();
    const fl = (before, after) => { pt._resetCache(); return pt.handleFlag(H.db, H.ts, { id: 'fx', params: { siteId: 's1', docId: 'f1' }, data: { before: { exists: !!before }, after: { exists: !!after, data: () => after } } }); };
    assert.deepStrictEqual(await fl(true, { kind: 'flag', targetType: 'inv', targetId: 'i1' }), { skipped: 'not a create' }, 'an edited flag writes nothing');
    assert.deepStrictEqual(await fl(false, { kind: 'flag', targetType: 'zzz', targetId: 'i1' }), { skipped: 'shape' });
    assert.deepStrictEqual(await fl(false, { kind: 'flag', targetType: 'inv', targetId: 'i1', byUid: 'uZ' }), { lines: 1 });
    assert.deepStrictEqual([H.db.store['sites/s1/hist/fx_0'].byName, H.db.store['sites/s1/hist/fx_0'].src, H.db.store['sites/s1/hist/fx_0'].seq], ['', 'flags/f1', 0], 'a flag by someone not on the roster has no name');
    const H2 = house({ off: true });
    pt._resetCache(); assert.deepStrictEqual(await pt.handleFlag(H2.db, H2.ts, { id: 'fy', params: { siteId: 's1', docId: 'f2' }, data: { before: { exists: false }, after: { exists: true, data: () => ({ kind: 'flag', targetType: 'inv', targetId: 'i1' }) } } }), { skipped: 'off' });
    assert.deepStrictEqual(pt.draftDeletedLine('inv', { data: { id: 'd1', title: 't'.repeat(300) } }, 'd1'), { kind: 'draft_deleted', ref: 'd1', refType: 'inv', by: null, note: 't'.repeat(200) }, 'a record with no status is a draft');
    assert.strictEqual(pt.draftDeletedLine('inv', { data: { title: 'x' } }, 'doc7').ref, 'doc7');
    assert.strictEqual(pt.draftDeletedLine('inv', { data: { id: 'd1', status: 'sent' } }, 'd1'), null);
    assert.strictEqual(pt.draftDeletedLine('co', { data: { id: 'd1', status: 'draft' } }, 'd1'), null);
    assert.strictEqual(pt.draftDeletedLine('inv', null, 'd1'), null);
    assert.strictEqual(pt.draftDeletedLine('inv', { data: { id: 'd1', status: 'draft' } }, 'd1').note, '');
  }
  /* ── 16 · the switch is read from the server, once per 30 s ── */
  {
    let reads = 0; const db = { collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: true, data: () => ({ enabled: true }) }; } }) }) };
    pt._resetCache();
    assert.strictEqual(await pt.enabled(db, 1000000), true); assert.strictEqual(await pt.enabled(db, 1029999), true); assert.strictEqual(reads, 1, 'cached for 30 s');
    assert.strictEqual(await pt.enabled(db, 1030000), true); assert.strictEqual(reads, 2, 'read again after 30 s');
    const off = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ enabled: 'yes' }) }) }) }) };
    pt._resetCache(); assert.strictEqual(await pt.enabled(off, 5), false, 'only enabled === true is on');
    const none = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => null }) }) }) };
    pt._resetCache(); assert.strictEqual(await pt.enabled(none, 5), false);
    pt._resetCache();
  }
  /* ── 10 · known money bugs in the paper trail ── */
  {
    const H = house();
    const base = { id: 'i1', no: 'INV-001', status: 'sent', totalC: 100000, total: 1000, items: [{ amountC: 100000, amount: 1000 }], payments: [] };
    await H.write('inv', 'i1', base, 'uB');
    await H.write('inv', 'i1', Object.assign({}, base, { status: 'approved', approvedAt: 5 }), 'uH');
    await H.write('inv', 'i1', Object.assign({}, base, { status: 'paid', approvedAt: 5, payments: [{ id: 'p1', amountC: 100000, amount: 1000 }] }), 'uB');
    await H.write('inv', 'i1', Object.assign({}, base, { status: 'approved', approvedAt: 5, payments: [{ id: 'p1', amountC: 100000, amount: 1000, voidedAt: 9, voidReason: 'bounced' }] }), 'uB');
    const ok = H.hist().filter(l => l.kind === 'approved');
    assert.deepStrictEqual(ok.map(l => l.by + '/' + l.byName), ['uH/Ana Ruiz'], 'R3: an invoice the homeowner approved has one Approved line, theirs, after a payment on it is voided');
    assert.deepStrictEqual(H.emails.filter(m => /approved invoice INV-001/.test(m.text)).map(m => m.to + ': ' + m.text.split(' approved')[0]).sort(), ['ana@h.test: Ana Ruiz', 'dean@b.test: Ana Ruiz', 'pat@b.test: Ana Ruiz'],
      'R3: the approval receipt goes out once, naming the homeowner; the void sends no "Dean Walsh approved invoice INV-001"');
    /* K3 (fixed): was a KNOWN check ("recorded a payment on invoice for $1,000.00", no number in the subject) */
    const payMail = H.emails.filter(m => m.to === 'ana@h.test' && /a \$1,000\.00 payment/.test(m.text));
    assert.deepStrictEqual(payMail.map(m => m.text.split('\n')[0]), ['Dean Walsh recorded a $1,000.00 payment on invoice INV-001 at 12 Oak St.', 'Dean Walsh voided a $1,000.00 payment on invoice INV-001 at 12 Oak St.'],
      'K3: a payment receipt and its void name the invoice: ' + JSON.stringify(payMail.map(m => m.text.split('\n')[0])));
  }
  /* ── 17 · K3: a payment receipt says which invoice it was on, in Agency's final words (sentence, subject, PDF) ── */
  {
    const H = house();
    const inv = { id: 'i1', no: 'INV-1042', status: 'sent', totalC: 750000, total: 7500, items: [{ amountC: 750000, amount: 7500 }], payments: [] };
    await H.write('inv', 'i1', inv, 'uB');
    /* every receipt for one line, to every party: [subject, first line]; one shape, or the test says what differed */
    const mails = (m0) => Array.from(new Set(H.emails.slice(m0).map(m => JSON.stringify([m.subject, m.text.split('\n')[0]])))).map(x => JSON.parse(x));
    const sentMail = mails(0);
    assert.deepStrictEqual(sentMail, [['SitePlumb receipt: sent invoice INV-1042 $7,500.00', 'Dean Walsh sent invoice INV-1042 for $7,500.00 on 12 Oak St.']], 'the other receipts keep their words: ' + JSON.stringify(sentMail));
    /* 1 · a payment on an invoice */
    let m0 = H.emails.length;
    await H.write('inv', 'i1', Object.assign({}, inv, { payments: [{ id: 'p1', amountC: 500000, amount: 5000 }] }), 'uB');
    const pay = mails(m0);
    assert.deepStrictEqual(pay, [['SitePlumb receipt: $5,000.00 payment on invoice INV-1042, 12 Oak St', 'Dean Walsh recorded a $5,000.00 payment on invoice INV-1042 at 12 Oak St.']], 'K3 payment: ' + JSON.stringify(pay));
    assert.strictEqual(H.emails.slice(m0).length, 3, 'one payment receipt each to the homeowner and the two money builders');
    const payLine = H.hist().filter(l => l.kind === 'payment')[0];
    assert.deepStrictEqual([payLine.no, payLine.refType, payLine.payRef, payLine.amountC], ['INV-1042', 'inv', 'p1', 500000], 'K3: the history line carries the invoice number');
    assert.ok(H.archived['archive/s1/' + payLine.id + '.pdf'].toString('latin1').indexOf('Dean Walsh recorded a $5,000.00 payment on invoice INV-1042 at 12 Oak St.') > 0, 'K3: the archived PDF says it too');
    /* 2 · that payment voided */
    m0 = H.emails.length;
    await H.write('inv', 'i1', Object.assign({}, inv, { payments: [{ id: 'p1', amountC: 500000, amount: 5000, voidedAt: 7, voidReason: 'Check bounced' }] }), 'uB');
    const vd = mails(m0);
    assert.deepStrictEqual(vd, [['SitePlumb receipt: $5,000.00 payment voided on invoice INV-1042, 12 Oak St', 'Dean Walsh voided a $5,000.00 payment on invoice INV-1042 at 12 Oak St.']], 'K3 payment void: ' + JSON.stringify(vd));
    assert.strictEqual(H.hist().filter(l => l.kind === 'payment_voided')[0].no, 'INV-1042', 'K3: the void line carries the invoice number');
    /* 3 · a payment not tied to an invoice */
    m0 = H.emails.length;
    await H.write('pmts', 'm1', { id: 'm1', amountC: 125000, amount: 1250 }, 'uP');
    const solo = mails(m0);
    assert.deepStrictEqual(solo, [['SitePlumb receipt: $1,250.00 payment, 12 Oak St', 'Pat Lee recorded a $1,250.00 payment at 12 Oak St.']], 'K3 payment not on an invoice: ' + JSON.stringify(solo));
    assert.ok(H.hist().filter(l => l.kind === 'payment' && l.refType === 'pmt').every(l => l.no === undefined), 'a payment outside an invoice has no invoice number');
    /* 4 · that payment voided (Agency approved this form 12/12/2026) */
    m0 = H.emails.length;
    await H.write('pmts', 'm1', { id: 'm1', amountC: 125000, amount: 1250, voidedAt: 9, voidReason: 'Entered twice' }, 'uP');
    const soloVoid = mails(m0);
    assert.deepStrictEqual(soloVoid, [['SitePlumb receipt: $1,250.00 payment voided, 12 Oak St', 'Pat Lee voided a $1,250.00 payment at 12 Oak St.']], 'payment void not on an invoice: ' + JSON.stringify(soloVoid));
    /* the edges, by the receipt writer directly */
    const P = (o) => Object.assign({ kind: 'payment', refType: 'inv', no: 'INV-1042', amountC: 500000 }, o);
    assert.deepStrictEqual([rc.describe(P({ no: undefined }), '7 Ledger Ln', 'Dean Walsh'), rc.subjectOf(P({ no: '' }), '7 Ledger Ln')],
      ['Dean Walsh recorded a $5,000.00 payment at 7 Ledger Ln.', 'SitePlumb receipt: $5,000.00 payment, 7 Ledger Ln'], 'an invoice payment with no number never reads "on invoice " with a blank');
    assert.deepStrictEqual([rc.describe(P({ amountC: 'x' }), '7 Ledger Ln', undefined), rc.subjectOf(P({ amountC: null }), '7 Ledger Ln')],
      ['Someone recorded a payment on invoice INV-1042 at 7 Ledger Ln.', 'SitePlumb receipt: payment on invoice INV-1042, 7 Ledger Ln'], 'an amount that is not whole cents is left out, not printed as NaN');
    /* Agency approved (12/12/2026) the fourth form: a void of a payment not on an invoice */
    assert.deepStrictEqual([rc.describe(P({ kind: 'payment_voided', refType: 'pmt', no: undefined, amountC: 4200 }), '12 Oak St', 'Pat Lee'), rc.subjectOf(P({ kind: 'payment_voided', refType: 'pmt', no: undefined, amountC: 4200 }), '12 Oak St')],
      ['Pat Lee voided a $42.00 payment at 12 Oak St.', 'SitePlumb receipt: $42.00 payment voided, 12 Oak St'], 'a void of a payment outside invoices, in Agency\'s words');
    assert.deepStrictEqual([rc.describe(P({ kind: 'payment_voided', no: '' }), '7 Ledger Ln', 'Dean Walsh'), rc.subjectOf(P({ kind: 'payment_voided', no: undefined }), '7 Ledger Ln')],
      ['Dean Walsh voided a $5,000.00 payment at 7 Ledger Ln.', 'SitePlumb receipt: $5,000.00 payment voided, 7 Ledger Ln'], 'an invoice payment void with no number never reads "on invoice " with a blank');
    /* never the old word order, with or without the number */
    assert.ok(H.emails.every(m => !/recorded a payment on|voided a payment on|payment on invoice for|on invoice\s*(for|at|,|$)/.test(m.subject + ' ' + m.text)), 'K3: no receipt reads "recorded a payment on invoice ..." or names an invoice with no number');
  }
  /* ── 11 · the receipt PDF is the record: same line, same bytes, same fingerprint ── */
  {
    const snap = rc.snapshotOf('s1', '12 Oak St', 'e1_0', { kind: 'payment', ref: 'i1', refType: 'inv', amountC: 123456, by: 'uB', byName: 'Dean Walsh' }, 1796900000000, { status: 'sent' });
    assert.strictEqual(rc.sha256(rc.pdfFor(snap)), rc.sha256(rc.pdfFor(JSON.parse(JSON.stringify(snap)))), 'deterministic');
    assert.ok(rc.pdfFor(snap).toString('latin1').indexOf('Amount: $1,234.56') > 0, 'the PDF states the amount in dollars and cents');
    assert.ok(rc.pdfFor(snap).toString('latin1').indexOf('Server time: 2026-12-10 10:53:20 UTC') > 0, 'and the server time');
  }

  known.forEach(k => console.log('moneyTrail: KNOWN (expected to fail, does not fail this file): ' + k));
  if (fixed.length) { fixed.forEach(k => console.log('moneyTrail: FIXED? ' + k + ' passes now: make it a normal check')); process.exit(1); }
  console.log('moneyTrail: paper-trail stories OK (' + known.length + ' known money bugs)');
})().catch((e) => { console.error(e); process.exit(1); });
