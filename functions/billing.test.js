'use strict';
/* Billing PR 2: which houses are open. Plain node with an in-memory Firestore (no firebase-admin, no network).
   The model (Peter, Dec 13 2026): the first house a company ever starts is free for good; starting a second house
   ever needs a plan; the count never goes down (finished, deleted and archived houses count). Free houses are also
   counted per login, so a new company record on the same login gets no second free house. On lapse every house but
   the first is read-only. Dormant: settings/billing { mode } is 'off' (or missing) until Peter turns it on; 'count'
   records counts and the free house but stamps nothing; 'live' also stamps bill = { org, open } on the house. */
const assert = require('assert');
const B = require('./lib/billing');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined), ref: ref(p) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  const db = { docs, log,
    doc: (p) => ref(p),
    collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: async (r) => snap(r.path),
        set: (r, v, o) => { writes.push(['set', r.path, v, o]); return tx; },
        update: (r, v) => { writes.push(['update', r.path, v]); return tx; },
        create: (r, v) => { writes.push(['create', r.path, v]); return tx; } };
      const out = await fn(tx);
      for (const [k, p, v, o] of writes) {
        if (k === 'create' && docs.has(p)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
        if (k === 'update' && !docs.has(p)) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
        const merge = k === 'update' || (o && o.merge);
        docs.set(p, merge ? Object.assign({}, docs.get(p) || {}, JSON.parse(JSON.stringify(v))) : JSON.parse(JSON.stringify(v)));
        log.push([k, p]);
      }
      return out;
    } };
  return db;
}
const house = (members, meta, extra) => Object.assign({ mode: 'live', members, memberUids: Object.keys(members), meta: Object.assign({ t: 1 }, meta || {}) }, extra || {});
const ORG = (members) => ({ owner: Object.keys(members)[0], members });
const NOW = Date.parse('2027-03-01T12:00:00Z');
const run = (db, id, opt) => B.onHouseCreated(db, id, db.docs.get('sites/' + id), Object.assign({ now: NOW }, opt || {}));

(async () => {
  /* ---------- mode: dormant until Peter turns it on ---------- */
  assert.strictEqual(await B.readMode(mem({})), 'off', 'no settings doc = off');
  assert.strictEqual(await B.readMode(mem({ 'settings/billing': { mode: 'count' } })), 'count');
  assert.strictEqual(await B.readMode(mem({ 'settings/billing': { mode: 'live' } })), 'live');
  assert.strictEqual(await B.readMode(mem({ 'settings/billing': { mode: 'LIVE!' } })), 'off', 'anything else = off');
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder' }), 'sites/h1': house({ uA: 'builder' }, { org: 'o1' }) });
    const r = await run(db, 'h1', { authId: 'uA', mode: 'off' });
    assert.strictEqual(r.skipped, 'off');
    assert.strictEqual(db.log.length, 0, 'off writes nothing');
  }

  /* ---------- who created it ---------- */
  assert.strictEqual(B.creatorOf(house({ uA: 'builder', uB: 'builder' }), 'uB'), 'uB', 'the signed-in creator');
  assert.strictEqual(B.creatorOf(house({ uA: 'builder' }), 'uX'), 'uA', 'an id that is not a builder on it is ignored');
  assert.strictEqual(B.creatorOf(house({ uA: 'builder', uB: 'builder' }, {}, { updatedByUid: 'uB' }), null), 'uB', 'the stamped saver');
  assert.strictEqual(B.creatorOf(house({ uA: 'builder' }), null), 'uA', 'the only builder');
  assert.strictEqual(B.creatorOf(house({ uA: 'builder', uB: 'builder' }), null), null, 'two builders and nothing else: unknown');

  /* ---------- which company a house counts toward ---------- */
  assert.deepStrictEqual(B.resolveOrg(house({ uA: 'builder' }, { org: 'o1' }), 'uA', ORG({ uA: 'builder' })), { kind: 'org', id: 'o1' });
  assert.deepStrictEqual(B.resolveOrg(house({ uA: 'builder' }, { org: 'o1' }), 'uA', ORG({ uZ: 'builder' })), { kind: 'login', id: 'uA' },
    'naming a company the creator is not a builder in counts toward the creator\'s login');
  assert.deepStrictEqual(B.resolveOrg(house({ uA: 'builder' }, { org: 'o1' }), 'uA', null), { kind: 'login', id: 'uA' }, 'a company record that does not exist');
  assert.deepStrictEqual(B.resolveOrg(house({ uA: 'builder' }), 'uA', null), { kind: 'login', id: 'uA' }, 'no company named');

  /* ---------- first house free, second house needs a plan ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder', uT: 'builder' }), 'sites/h1': house({ uA: 'builder' }, { org: 'o1' }),
      'sites/h2': house({ uA: 'builder' }, { org: 'o1' }), 'sites/h3': house({ uT: 'builder', uA: 'builder' }, { org: 'o1' }) });
    const r1 = await run(db, 'h1', { authId: 'uA', mode: 'live' });
    assert.deepStrictEqual([r1.free, r1.open], [true, true], 'first house: free and open');
    const b = db.docs.get('billing/o1');
    assert.strictEqual(b.firstHouse, 'h1'); assert.strictEqual(b.housesStarted, 1); assert.strictEqual(b.state, 'free');
    assert.deepStrictEqual(db.docs.get('sites/h1').bill, { org: 'o1', open: true }, 'live mode stamps the house');
    assert.strictEqual(db.docs.get('billingUsers/uA').firstHouse, 'h1', 'the login\'s free house is recorded too');
    const r2 = await run(db, 'h2', { authId: 'uA', mode: 'live' });
    assert.deepStrictEqual([r2.free, r2.open], [false, false], 'second house: needs a plan');
    assert.deepStrictEqual(db.docs.get('sites/h2').bill, { org: 'o1', open: false });
    assert.strictEqual(db.docs.get('billing/o1').housesStarted, 2);
    const r3 = await run(db, 'h3', { authId: 'uT', mode: 'live' });
    assert.deepStrictEqual([r3.free, r3.open], [false, false], 'a teammate\'s house in the same company is the company\'s second (third) house');
    assert.strictEqual(db.docs.get('billing/o1').firstHouse, 'h1', 'the free house never moves');
    assert.strictEqual(db.docs.get('billingUsers/uT').firstHouse, undefined, 'the teammate has used no free house of their own');
    /* the same house again (a retried trigger) counts once */
    const again = await run(db, 'h2', { authId: 'uA', mode: 'live' });
    assert.strictEqual(again.skipped, 'counted');
    assert.strictEqual(db.docs.get('billing/o1').housesStarted, 3, 'a retry never counts twice');
  }

  /* ---------- the count never goes down ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder' }), 'sites/h1': house({ uA: 'builder' }, { org: 'o1' }), 'sites/h2': house({ uA: 'builder' }, { org: 'o1' }) });
    await run(db, 'h1', { authId: 'uA', mode: 'live' });
    db.docs.delete('sites/h1');   /* the first house deleted outright (deleteAccount's cascade, or by hand) */
    const r2 = await run(db, 'h2', { authId: 'uA', mode: 'live' });
    assert.deepStrictEqual([r2.free, r2.open], [false, false], 'deleting the free house does not free up another');
    assert.strictEqual(db.docs.get('billing/o1').firstHouse, 'h1');
  }

  /* ---------- a new company record on the same login gets no second free house ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder' }), 'orgs/o2': ORG({ uA: 'builder' }),
      'sites/h1': house({ uA: 'builder' }, { org: 'o1' }), 'sites/h2': house({ uA: 'builder' }, { org: 'o2' }), 'sites/h3': house({ uA: 'builder' }) });
    await run(db, 'h1', { authId: 'uA', mode: 'live' });
    const r2 = await run(db, 'h2', { authId: 'uA', mode: 'live' });
    assert.deepStrictEqual([r2.free, r2.open], [false, false], 'second company, same login: no free house');
    assert.strictEqual(db.docs.get('billing/o2').firstHouse, null, 'company o2 has no free house (its creator used theirs)');
    const r3 = await run(db, 'h3', { authId: 'uA', mode: 'live' });
    assert.deepStrictEqual([r3.free, r3.open], [false, false], 'no company at all, same login: no free house');
    assert.strictEqual(db.docs.get('billingUsers/uA').housesStarted, 3);
  }

  /* ---------- a house naming a company its creator is not in ---------- */
  {
    const db = mem({ 'orgs/oV': ORG({ uV: 'builder' }), 'sites/hx': house({ uX: 'builder' }, { org: 'oV' }) });
    const r = await run(db, 'hx', { authId: 'uX', mode: 'live' });
    assert.strictEqual(db.docs.has('billing/oV'), false, 'the named company is untouched');
    assert.deepStrictEqual(r.target, { kind: 'login', id: 'uX' });
    assert.deepStrictEqual([r.free, r.open], [true, true], 'it is the creator\'s own first house');
    assert.deepStrictEqual(db.docs.get('sites/hx').bill, { org: null, open: true });
  }

  /* ---------- count mode: counts, stamps nothing ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder' }), 'sites/h1': house({ uA: 'builder' }, { org: 'o1' }), 'sites/h2': house({ uA: 'builder' }, { org: 'o1' }) });
    await run(db, 'h1', { authId: 'uA', mode: 'count' });
    const r2 = await run(db, 'h2', { authId: 'uA', mode: 'count' });
    assert.strictEqual(r2.free, false);
    assert.strictEqual('bill' in db.docs.get('sites/h1'), false, 'count mode leaves the house alone');
    assert.strictEqual('bill' in db.docs.get('sites/h2'), false, 'count mode leaves the house alone');
    assert.strictEqual(db.docs.get('billing/o1').housesStarted, 2);
    assert.strictEqual(db.docs.get('billingHouses/h2').at, NOW, 'when each house started (time from house one to house two)');
  }

  /* ---------- a house with no known creator ---------- */
  {
    const db = mem({ 'sites/hq': house({ uA: 'builder', uB: 'builder' }) });
    const r = await run(db, 'hq', { authId: null, mode: 'live' });
    assert.strictEqual(r.skipped, 'no-creator');
    assert.strictEqual('bill' in db.docs.get('sites/hq'), false, 'left open (no bill) rather than guessed');
  }

  /* ---------- which houses are open, by company state ---------- */
  const st = (o) => Object.assign({ firstHouse: 'h1' }, o);
  const open = (b, id) => B.houseOpen(b, id, NOW);
  assert.strictEqual(open(null, 'h9'), false, 'no record yet: only a free first house would be open, and h9 is not one');
  assert.strictEqual(open(st({ state: 'free' }), 'h1'), true);
  assert.strictEqual(open(st({ state: 'free' }), 'h2'), false);
  assert.strictEqual(open(st({ state: 'ended' }), 'h1'), true, 'the first house stays free after a lapse');
  assert.strictEqual(open(st({ state: 'ended' }), 'h2'), false);
  for (const s of ['subscribed', 'founding', 'pastDue'])
    assert.strictEqual(open(st({ state: s }), 'h2'), true, s + ' opens every house');
  assert.strictEqual(open(st({ state: 'comp', compUntil: NOW + 1 }), 'h2'), true, 'comp until its date');
  assert.strictEqual(open(st({ state: 'comp' }), 'h2'), true, 'comp with no end date (Peter\'s own and test companies, if he chooses)');
  assert.strictEqual(open(st({ state: 'comp', compUntil: NOW - 1 }), 'h2'), false, 'comp after its date');
  assert.strictEqual(open(st({ state: 'comp', compUntil: NOW - 1 }), 'h1'), true, 'the first house after comp ends');
  assert.strictEqual(open(st({ state: 'startedWhileFree' }), 'h2'), true, 'started while free, no notice yet: untouched');
  assert.strictEqual(open(st({ state: 'startedWhileFree', noticeEnds: NOW + 1 }), 'h2'), true, 'during the 30-day notice');
  assert.strictEqual(open(st({ state: 'startedWhileFree', noticeEnds: NOW - 1 }), 'h2'), false, 'after the notice, without a plan');
  assert.strictEqual(open(st({ state: 'startedWhileFree', noticeEnds: NOW - 1 }), 'h1'), true, 'their earliest house stays free');
  assert.strictEqual(open(st({ state: 'free', firstHouse: null }), 'h1'), false, 'a company with no free house (its creator used theirs)');
  assert.strictEqual(open(st({ state: 'something-new' }), 'h2'), false, 'an unknown state opens only the first house');

  /* ---------- the trigger is wired ---------- */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const blk = src.split('exports.billingHouseStarted')[1].split('exports.')[0];
    assert.ok(/onDocumentCreatedWithAuthContext\(\{ document: 'sites\/\{siteId\}', retry: true \}/.test(blk), 'fires once per new house, retried');
    assert.ok(/billing\.onHouseCreated\(db, siteId, [\s\S]*?authId: event\.authId/.test(blk), 'passes the signed-in creator');
  }

  /* ---------- every firestore trigger index.js imports exists in the installed firebase-functions ----------
     (Dec 13: onDocumentCreatedWithAuthData does not exist; the deploy stopped at "is not a function".) Runs wherever
     functions/node_modules is installed, as in the deploy job's npm test. */
  {
    const fs = require('fs'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
    const names = [];
    for (const m of src.matchAll(/const \{([^}]*)\} = require\('firebase-functions\/v2\/firestore'\)/g))
      for (const n of m[1].split(',')) if (n.trim()) names.push(n.trim());
    assert.ok(names.indexOf('onDocumentCreatedWithAuthContext') >= 0, 'billing uses the trigger that carries the signed-in creator');
    const dts = path.join(process.env.FF_PKG || path.join(__dirname, 'node_modules', 'firebase-functions'), 'lib', 'v2', 'providers', 'firestore.d.ts');
    if (fs.existsSync(dts)) {
      const d = fs.readFileSync(dts, 'utf8');
      for (const n of names) assert.ok(d.indexOf('export declare function ' + n + '<') >= 0 || d.indexOf('export declare function ' + n + '(') >= 0, n + ' exists in firebase-functions');
    } else console.log('billing.test.js: firebase-functions not installed here; trigger names checked in the deploy job');
  }

  console.log('billing.test.js: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
