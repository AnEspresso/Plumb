'use strict';
/* Dec 14 test run (Peter): a house's bill.open was stamped once, when the house was counted, and nothing changed it
   afterwards. So paying would not open a company's read-only houses, and a lapsed plan would not close them.
   restampHouses sets bill.open again on every house counted for the company whenever its billing record changes
   (subscribed, ended, first house), from the same houseOpen rule. Plain node, in-memory Firestore. */
const assert = require('assert');
const B = require('./lib/billing');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  const db = { docs, log,
    doc: (p) => ref(p),
    collection: (c) => ({
      where: (f, op, v) => ({ get: async () => {
        assert.strictEqual(op, '==');
        const out = [];
        for (const [p, d] of docs) if (p.startsWith(c + '/') && p.split('/').length === 2 && d[f] === v) out.push(snap(p));
        return { docs: out, size: out.length };
      } }) }),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = { get: async (r) => snap(r.path), update: (r, v) => { writes.push([r.path, v]); return tx; } };
      const out = await fn(tx);
      for (const [p, v] of writes) { docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); log.push(p); }
      return out;
    } };
  return db;
}
const NOW = Date.parse('2027-03-01T12:00:00Z');
const seed = () => ({
  'billingHouses/h1': { org: 'o1', free: true }, 'billingHouses/h2': { org: 'o1', free: false }, 'billingHouses/h3': { org: 'o1', free: false },
  'billingHouses/x1': { org: 'o2', free: false },
  'sites/h1': { bill: { org: 'o1', open: true, needEmail: true } },
  'sites/h2': { bill: { org: 'o1', open: false, flagUntil: 5 } },
  'sites/h3': { members: {} },                                  /* counted while 'count': never stamped, left alone */
  'sites/x1': { bill: { org: 'o2', open: false } },
});

(async () => {
  {
    const db = mem(seed());
    const r = await B.restampHouses(db, 'o1', { state: 'subscribed', firstHouse: 'h1' }, { now: NOW });
    assert.deepStrictEqual(r.changed, ['h2'], 'paying opens the read-only house');
    assert.deepStrictEqual(db.docs.get('sites/h2').bill, { org: 'o1', open: true, flagUntil: 5 }, 'only open changes');
    assert.strictEqual(db.docs.get('sites/h1').bill.needEmail, true, 'the free house keeps its other fields');
    assert.strictEqual(db.docs.get('sites/h3').bill, undefined, 'a house the server never stamped stays as it is');
    assert.strictEqual(db.docs.get('sites/x1').bill.open, false, 'another company is not touched');
  }
  {
    const db = mem(seed()); db.docs.get('sites/h2').bill.open = true;
    const r = await B.restampHouses(db, 'o1', { state: 'ended', firstHouse: 'h1' }, { now: NOW });
    assert.deepStrictEqual(r.changed, ['h2'], 'a lapsed plan closes every house but the first');
    assert.strictEqual(db.docs.get('sites/h1').bill.open, true, 'the free first house stays open');
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false);
  }
  {
    const db = mem(seed());
    const r = await B.restampHouses(db, 'o1', { state: 'free', firstHouse: 'h1' }, { now: NOW });
    assert.deepStrictEqual(r.changed, [], 'nothing changes: nothing is written');
    assert.strictEqual(db.log.length, 0);
  }
  {
    const db = mem(seed()); db.docs.delete('sites/h2');
    const r = await B.restampHouses(db, 'o1', { state: 'subscribed', firstHouse: 'h1' }, { now: NOW });
    assert.deepStrictEqual(r.changed, [], 'a deleted house is skipped');
  }
  {
    const db = mem(seed()); db.docs.get('sites/h2').bill.org = 'o9';
    const r = await B.restampHouses(db, 'o1', { state: 'subscribed', firstHouse: 'h1' }, { now: NOW });
    assert.deepStrictEqual(r.changed, [], 'a house stamped for another company is left alone');
  }
  assert.deepStrictEqual((await B.restampHouses(mem(seed()), 'o1', null, { now: NOW })).changed, [], 'no record: nothing');

  /* which changes to the billing record matter */
  assert.strictEqual(B.billChanged({ state: 'free', housesStarted: 1 }, { state: 'free', housesStarted: 2 }), false, 'a count alone does not');
  assert.strictEqual(B.billChanged({ state: 'free' }, { state: 'subscribed' }), true);
  assert.strictEqual(B.billChanged({ state: 'free', firstHouse: null }, { state: 'free', firstHouse: 'h1' }), true);
  assert.strictEqual(B.billChanged({ state: 'comp', compUntil: 1 }, { state: 'comp', compUntil: 2 }), true);
  assert.strictEqual(B.billChanged({ state: 'startedWhileFree', noticeEnds: 1 }, { state: 'startedWhileFree', noticeEnds: 2 }), true);
  assert.strictEqual(B.billChanged(null, { state: 'free' }), true);
  assert.strictEqual(B.billChanged({ state: 'free' }, null), false, 'a deleted record changes nothing');

  /* the trigger is wired, retried, and logs its failures */
  const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  const i = src.indexOf('exports.billingReopen');
  assert.ok(i > 0, 'billingReopen is exported');
  const blk = src.slice(i, i + 900);
  assert.ok(/onDocumentWritten\(\{ document: 'billing\/\{orgId\}', retry: true \}/.test(blk), 'runs on billing/{orgId}, retried');
  assert.ok(/billing\.billChanged\(/.test(blk) && /billing\.restampHouses\(db, /.test(blk) && /logError\('billingReopen'/.test(blk), 'checks, restamps, logs');
  console.log('billingReopen test: ok');
})().catch((e) => { console.error('billingReopen test FAILED:', e && e.message); process.exit(1); });
