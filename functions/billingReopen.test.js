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
  const put = (p, v, merge) => { docs.set(p, Object.assign({}, merge ? docs.get(p) : {}, JSON.parse(JSON.stringify(v)))); log.push(p); };
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p),
    set: async (v, o) => put(p, v, !!(o && o.merge)),
    create: async (v) => { if (docs.has(p)) throw new Error('already exists: ' + p); put(p, v, false); } });
  const db = { docs, log,
    doc: (p) => ref(p),
    collection: (c) => {
      /* ==, and the range Firestore allows on one field (> and <=), chained */
      const OPS = { '==': (a, b) => a === b, '>': (a, b) => typeof a === 'number' && a > b, '<=': (a, b) => typeof a === 'number' && a <= b };
      const q = (conds) => ({
        where: (f, op, v) => { assert.ok(OPS[op], 'operator ' + op); return q(conds.concat([[f, op, v]])); },
        get: async () => {
          const fields = new Set(conds.filter((x) => x[1] !== '==').map((x) => x[0]));
          assert.ok(fields.size <= 1, 'a range on one field only (no index needed)');
          const out = [];
          for (const [p, d] of docs) if (p.startsWith(c + '/') && p.split('/').length === 2 && conds.every(([f, op, v]) => OPS[op](d[f], v))) out.push(snap(p));
          return { docs: out, size: out.length };
        } });
      return q([]);
    },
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

  /* MB3 (audit Dec 16): a plan with an end date never closed houses when the date passed, because bill.open only moved
     when billing/{org} was written. The daily job finds the companies whose compUntil or noticeEnds passed since its
     last run and restamps their houses; it lists for Peter the dates that just came within 30 days. */
  const DAY = 864e5;
  const live = () => ({ 'settings/billing': { mode: 'live' } });
  const pilot = (b) => mem(Object.assign(seed(), live(), { 'sites/h2': { bill: { org: 'o1', open: true } } }, { 'billing/o1': b }));
  assert.strictEqual(typeof B.sweepEndDates, 'function', 'billing.sweepEndDates exists (the daily job)');
  {
    const db = pilot({ state: 'comp', compUntil: NOW - DAY, firstHouse: 'h1', housesStarted: 3 });
    db.docs.set('billingJobs/endDates', { lastRun: NOW - 1.5 * DAY });
    const r = await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'a free plan past compUntil closes the second house');
    assert.strictEqual(db.docs.get('sites/h1').bill.open, true, 'the free first house stays open');
    assert.deepStrictEqual(r.closed, { o1: ['h2'] });
    assert.strictEqual(db.docs.get('billingJobs/endDates').lastRun, NOW, 'the run is remembered');
    const again = await B.sweepEndDates(db, { now: NOW + DAY });
    assert.deepStrictEqual(again.checked, [], 'the next day does not look at the same company again');
  }
  {
    const db = pilot({ state: 'startedWhileFree', noticeEnds: NOW - DAY, firstHouse: 'h1', housesStarted: 3 });
    db.docs.set('billingJobs/endDates', { lastRun: NOW - 1.5 * DAY });
    await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'started while free, past noticeEnds: the second house closes');
    assert.strictEqual(db.docs.get('sites/h1').bill.open, true);
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW - 20 * DAY, firstHouse: 'h1' });
    const r = await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'the first run ever catches a date that passed before the job existed');
    assert.deepStrictEqual(r.checked, ['o1']);
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW - 3 * DAY, firstHouse: 'h1' });
    db.docs.set('billingJobs/endDates', { lastRun: NOW - 5 * DAY });
    await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'missed days (a failed run) are caught up');
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW + 5 * DAY, firstHouse: 'h1' });
    const r = await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, true, 'a date still ahead closes nothing');
    assert.deepStrictEqual(r.closed, {});
  }
  {
    const db = pilot({ state: 'subscribed', compUntil: NOW - DAY, firstHouse: 'h1' });
    await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get('sites/h2').bill.open, true, 'a builder who subscribed keeps every house open');
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW - DAY, firstHouse: 'h1' });
    db.docs.set('settings/billing', { mode: 'count' });
    const r = await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(r.skipped, 'count', 'billing not live: the job does nothing');
    assert.strictEqual(db.docs.get('sites/h2').bill.open, true);
    assert.strictEqual(db.docs.has('billingJobs/endDates'), false, 'and does not move its last run');
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW - DAY, firstHouse: 'h1' });
    db.docs.set('billing/o2', { state: 'comp', compUntil: NOW - DAY });
    db.docs.set('billingJobs/endDates', { lastRun: NOW - 1.5 * DAY });
    const rt = db.runTransaction;
    db.runTransaction = async (fn) => {
      let hit = false;
      const out = await rt(async (tx) => fn({ get: async (r) => { if (r.path === 'sites/x1') hit = true; return tx.get(r); }, update: tx.update }));
      if (hit) throw new Error('deadline');
      return out;
    };
    let err = null;
    try { await B.sweepEndDates(db, { now: NOW }); } catch (e) { err = e; }
    assert.ok(err && /1 of 2 companies failed/.test(err.message), 'a failed company fails the run, so it is retried');
    assert.deepStrictEqual(err.orgIds, ['o2']);
    assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'the other company still closes');
    assert.strictEqual(db.docs.get('billingJobs/endDates').lastRun, NOW - 1.5 * DAY, 'the last run does not move, so the retry sees o2 again');
  }
  /* Peter's 30-day list: the promise "We email you 30 days before any change" is his to keep by hand for now */
  {
    const db = pilot({ state: 'comp', compUntil: NOW + 30 * DAY - 3600e3, firstHouse: 'h1' });
    db.docs.set('billing/o2', { state: 'startedWhileFree', noticeEnds: NOW + 29.5 * DAY });
    db.docs.set('billing/o3', { state: 'comp', compUntil: NOW + 31 * DAY });
    db.docs.set('billing/o4', { state: 'subscribed', compUntil: NOW + 29.5 * DAY });
    db.docs.set('billingJobs/endDates', { lastRun: NOW - DAY });
    const r = await B.sweepEndDates(db, { now: NOW });
    const flags = [...db.docs.keys()].filter((k) => k.indexOf('billingFlags/') === 0).sort();
    assert.deepStrictEqual(flags, ['billingFlags/o1_notice_compUntil_' + (NOW + 30 * DAY - 3600e3), 'billingFlags/o2_notice_noticeEnds_' + (NOW + 29.5 * DAY)],
      'dates that came within 30 days since the last run, only where the date still matters');
    assert.deepStrictEqual(db.docs.get(flags[0]), { org: 'o1', kind: 'notice-due', field: 'compUntil', endsAt: NOW + 30 * DAY - 3600e3,
      state: 'comp', at: NOW, status: 'open' });
    assert.strictEqual(r.notices.length, 2);
    assert.strictEqual(db.docs.get('sites/h2').bill.open, true, 'a notice closes nothing');
    db.docs.get(flags[0]).status = 'done';
    db.docs.set('billingJobs/endDates', { lastRun: NOW - DAY });
    await B.sweepEndDates(db, { now: NOW });
    assert.strictEqual(db.docs.get(flags[0]).status, 'done', 'a rerun never reopens a notice Peter has handled');
    db.docs.set('billingJobs/endDates', { lastRun: NOW });
    const next = await B.sweepEndDates(db, { now: NOW + DAY });
    assert.deepStrictEqual(next.notices.map((n) => n.org), ['o3'], 'the next day lists only the newly near date');
  }
  {
    const db = pilot({ state: 'comp', compUntil: NOW + 10 * DAY, firstHouse: 'h1' });
    const r = await B.sweepEndDates(db, { now: NOW });
    assert.deepStrictEqual(r.notices.map((n) => n.org), ['o1'], 'the first run lists every date already within 30 days');
  }

  /* the daily job is wired: once a day, Detroit time, retried, logs its failures */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const i = src.indexOf('exports.billingEndDates');
    assert.ok(i > 0, 'billingEndDates is exported');
    const blk = src.slice(i, i + 700);
    assert.ok(/onSchedule\(\{ schedule: 'every day 03:00', timeZone: 'America\/Detroit', retryCount: 3 \}/.test(blk), 'daily at 3 AM Detroit, retried');
    assert.ok(/billing\.sweepEndDates\(db/.test(blk) && /logError\('billingEndDates'/.test(blk) && /throw e/.test(blk), 'sweeps, logs, and fails so it is retried');
  }

  /* the trigger is wired, retried, and logs its failures */
  const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  const i = src.indexOf('exports.billingReopen');
  assert.ok(i > 0, 'billingReopen is exported');
  const blk = src.slice(i, i + 900);
  assert.ok(/onDocumentWritten\(\{ document: 'billing\/\{orgId\}', retry: true \}/.test(blk), 'runs on billing/{orgId}, retried');
  assert.ok(/billing\.billChanged\(/.test(blk) && /billing\.restampHouses\(db, /.test(blk) && /logError\('billingReopen'/.test(blk), 'checks, restamps, logs');
  console.log('billingReopen test: ok');
})().catch((e) => { console.error('billingReopen test FAILED:', e && e.message); process.exit(1); });
