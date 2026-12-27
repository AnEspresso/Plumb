'use strict';
/* Billing PR 2: which houses are open. Plain node with an in-memory Firestore (no firebase-admin, no network).
   The model (Peter, Dec 13 2026): the first house a company ever starts is free for good; starting a second house
   ever needs a plan; the count never goes down (finished, deleted and archived houses count). Free houses are also
   counted per login, so a new company record on the same login gets no second free house. On lapse every house but
   the first is read-only. Dormant: settings/billing { mode } is 'off' (or missing) until Peter turns it on; 'count'
   records counts and the free house but stamps nothing; 'live' also stamps bill = { org, open } on the house. */
const assert = require('assert');
const B = require('./lib/billing');
const memQuery = require('./memQuery');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined), ref: ref(p) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  const db = { docs, log,
    doc: (p) => ref(p),
    collection: memQuery(docs, snap, ref),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: async (r) => { assert.strictEqual(writes.length, 0, 'a transaction reads before it writes'); return r.where ? r.get() : snap(r.path); },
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

  /* ---------- the company record lands after its first houses ----------
     The app makes orgs/{id} just after the first house, so an early house is counted to the owner's login. Once the record
     exists its owner's early houses count toward the company, so either order ends the same. Every check runs; the
     failures are listed together. */
  {
    const bad = [];
    const t = async (name, fn) => { try { await fn(); } catch (e) { bad.push(name + ': ' + e.message); } };
    const made = async (db, id, opt) => (B.onCompanyCreated ? B.onCompanyCreated(db, id, Object.assign({ now: NOW }, opt || {})) : null);
    const LIVE = { 'settings/billing': { mode: 'live' } };
    const start = async (db, id, uid, meta, extra) => { db.docs.set('sites/' + id, house({ [uid]: 'builder' }, meta, extra)); return run(db, id, { authId: uid }); };
    const company = async (db, id, members) => { db.docs.set('orgs/' + id, ORG(members)); return made(db, id); };
    const pay = async (db, id) => { const b = Object.assign({}, db.docs.get('billing/' + id), { state: 'subscribed' }); db.docs.set('billing/' + id, b);
      return B.restampHouses(db, id, b, { now: NOW }); };
    const bills = (db) => ['h1', 'h2', 'h3'].map((h) => (db.docs.get('sites/' + h) || {}).bill);
    const TEAM = { uA: 'builder', uT: 'builder' };

    await t('either order gives the same records', async () => {
      const a = mem(LIVE), z = mem(LIVE);
      await company(a, 'o1', TEAM); await start(a, 'h1', 'uA', { org: 'o1' });
      await start(z, 'h1', 'uA', { org: 'o1' }); await company(z, 'o1', TEAM);
      for (const p of ['billing/o1', 'billingUsers/uA', 'billingHouses/h1', 'sites/h1'])
        assert.deepStrictEqual(z.docs.get(p), a.docs.get(p), p);
      const r = await start(z, 'h2', 'uT', { org: 'o1' });
      assert.deepStrictEqual([r.free, r.open], [false, false], 'a teammate starting house two needs a plan');
      assert.strictEqual(z.docs.get('billing/o1').housesStarted, 2);
      assert.strictEqual(z.docs.get('billing/o1').firstHouse, 'h1', 'the first house stays the free one');
    });
    await t('a teammate starts house two before the company trigger has run', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' });
      db.docs.set('orgs/o1', ORG(TEAM));
      const next = await B.nextHouse(db, 'uT', 'o1', { now: NOW });
      assert.deepStrictEqual([next.free, next.open], [false, false], 'the app is told so before the house is made');
      const r = await start(db, 'h2', 'uT', { org: 'o1' });
      assert.deepStrictEqual([r.free, r.open], [false, false]);
      await made(db, 'o1');
      assert.strictEqual(db.docs.get('billing/o1').housesStarted, 2, 'the late trigger counts nothing twice');
      assert.strictEqual(db.docs.get('billing/o1').firstHouse, 'h1');
      assert.deepStrictEqual(bills(db).slice(0, 2), [{ org: 'o1', open: true }, { org: 'o1', open: false }]);
    });
    await t('two houses, then the company, then a plan', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await start(db, 'h2', 'uA', { org: 'o1' });
      assert.strictEqual(db.docs.get('sites/h2').bill.open, false, 'the second is closed');
      await company(db, 'o1', { uA: 'builder' });
      assert.deepStrictEqual(bills(db).slice(0, 2), [{ org: 'o1', open: true }, { org: 'o1', open: false }], 'both name the company; nothing opens before the plan');
      const r = await pay(db, 'o1');
      assert.strictEqual(r.checked, 2);
      assert.deepStrictEqual(bills(db).slice(0, 2), [{ org: 'o1', open: true }, { org: 'o1', open: true }], 'paying opens every house');
    });
    await t('the plan is paid before the company trigger has run', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await start(db, 'h2', 'uA', { org: 'o1' });
      db.docs.set('orgs/o1', ORG({ uA: 'builder' }));
      await pay(db, 'o1');
      assert.strictEqual(db.docs.get('sites/h2').bill.open, true, 'the payment path takes the early houses in itself');
      await made(db, 'o1');
      assert.deepStrictEqual([db.docs.get('billing/o1').state, db.docs.get('billing/o1').housesStarted], ['subscribed', 2]);
      const late = mem(Object.assign({ 'billing/o1': { state: 'subscribed' } }, LIVE));
      await start(late, 'h1', 'uA', { org: 'o1' }); await start(late, 'h2', 'uA', { org: 'o1' });
      await company(late, 'o1', { uA: 'builder' });
      assert.strictEqual(late.docs.get('sites/h2').bill.open, true, 'a company already on a plan opens its houses as they come over');
    });
    await t('running it twice changes nothing', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await start(db, 'h2', 'uA', { org: 'o1' });
      await company(db, 'o1', { uA: 'builder' });
      assert.strictEqual((db.docs.get('billing/o1') || {}).housesStarted, 2);
      const before = JSON.stringify([...db.docs]), n = db.log.length;
      await made(db, 'o1', { now: NOW + 5 });
      assert.strictEqual(JSON.stringify([...db.docs]), before);
      assert.strictEqual(db.log.length, n, 'and writes nothing');
      assert.strictEqual((await run(db, 'h1', { authId: 'uA' })).skipped, 'counted', 'the house trigger again: still counted once');
      assert.strictEqual(db.docs.get('billing/o1').housesStarted, 2);
    });
    await t('only the owner, only this company', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await start(db, 'hs', 'uS', { org: 'o1' }); await start(db, 'ho', 'uA', { org: 'oOther' });
      await company(db, 'o1', { uA: 'builder', uS: 'builder' });
      assert.strictEqual(db.docs.get('billing/o1').housesStarted, 1);
      assert.strictEqual(db.docs.get('billingHouses/hs').org, null, 'another login keeps its own house');
      assert.strictEqual(db.docs.get('billingHouses/ho').org, null, 'a house that names another company stays');
    });
    await t('the owner comes from the record, not its id', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uB', { org: 'uA' });
      db.docs.set('orgs/uA', { owner: 'uB', members: { uA: 'builder', uB: 'builder' } }); await made(db, 'uA');
      assert.strictEqual(db.docs.get('billingHouses/h1').org, 'uA');
      const none = mem(LIVE);
      await start(none, 'h1', 'uA', { org: 'uA' });
      none.docs.set('orgs/uA', { members: { uA: 'builder' } }); await made(none, 'uA');
      assert.strictEqual(none.docs.get('billingHouses/h1').org, null, 'no owner saved: nothing is guessed');
    });
    await t('a second company on the same login gets no second free house', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await company(db, 'o1', { uA: 'builder' });
      await start(db, 'h2', 'uA', { org: 'o2' }); await company(db, 'o2', { uA: 'builder' });
      assert.deepStrictEqual([db.docs.get('billing/o2').firstHouse, db.docs.get('billing/o2').housesStarted], [null, 1]);
      assert.deepStrictEqual(db.docs.get('sites/h2').bill, { org: 'o2', open: false });
      assert.strictEqual(db.docs.get('billing/o1').housesStarted, 1);
    });
    await t('houses that name no company', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA'); await company(db, 'o1', TEAM);
      assert.deepStrictEqual(db.docs.get('sites/h1').bill, { org: 'o1', open: true }, 'started before the record: comes over with it');
      const r = await start(db, 'h2', 'uA');
      assert.deepStrictEqual(r.target, { kind: 'org', id: 'o1' }, 'started after it: counts to the one company this login owns');
      await pay(db, 'o1');
      const next = await B.nextHouse(db, 'uA', null, { now: NOW });
      assert.strictEqual(next.open, true, 'a paying owner is told the next house is open');
      assert.strictEqual((await start(db, 'h3', 'uA')).open, true, 'and it is');
      const m = mem(LIVE);
      m.docs.set('orgs/o1', ORG({ uA: 'builder' })); m.docs.set('sites/h1', house({ uA: 'builder' }, { org: 'o1' }));
      await B.onHouseCreated(m, 'h1', house({ uA: 'builder' }), { now: NOW, authId: 'uA' });
      assert.strictEqual(m.docs.get('billingHouses/h1').org, 'o1', 'named in a save that landed before the count ran');
    });
    await t('a deleted early house still counts', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' }); await start(db, 'ho', 'uA', { org: 'oOther' });
      db.docs.delete('sites/h1'); db.docs.delete('sites/ho');
      await company(db, 'o1', TEAM);
      assert.deepStrictEqual([db.docs.get('billing/o1').housesStarted, db.docs.get('billing/o1').firstHouse], [1, 'h1']);
      assert.strictEqual((await start(db, 'h2', 'uT', { org: 'o1' })).free, false);
    });
    await t('a house kept read-only after an account closed is never opened', async () => {
      const db = mem(LIVE);
      await start(db, 'h1', 'uA', { org: 'o1' });
      const kept = { org: null, open: false, retired: true, purgeAt: NOW + 5 };
      db.docs.get('sites/h1').bill = kept;
      db.docs.set('billing/o1', { state: 'subscribed' }); await company(db, 'o1', { uA: 'builder' });
      assert.strictEqual(db.docs.get('billing/o1').housesStarted, 1);
      assert.deepStrictEqual(db.docs.get('sites/h1').bill, kept);
    });
    await t('the rest of the bill stays, and the owner\'s own phone is no look-alike', async () => {
      const db = mem({ 'settings/billing': { mode: 'live', emailBeforeInvite: true } }), phone = { updatedBy: 'dev1' };
      await start(db, 'h1', 'uA', { org: 'o1' }, phone); await start(db, 'h2', 'uA', { org: 'o1' }, phone);
      db.docs.set('orgs/o1', ORG({ uA: 'builder' }));
      await start(db, 'h3', 'uA', { org: 'o1' }, phone); await made(db, 'o1');
      assert.deepStrictEqual(bills(db), [{ org: 'o1', open: true, needEmail: true }, { org: 'o1', open: false }, { org: 'o1', open: false }]);
      assert.strictEqual([...db.docs.keys()].filter((k) => k.startsWith('billingFlags/')).length, 0);
    });
    await t('count mode moves the count and stamps nothing; off does nothing', async () => {
      const db = mem({ 'settings/billing': { mode: 'count' } });
      await start(db, 'h1', 'uA', { org: 'o1' });
      db.docs.set('settings/billing', { mode: 'off' }); const n = db.log.length;
      await company(db, 'o1', { uA: 'builder' });
      assert.strictEqual(db.log.length, n, 'off writes nothing');
      db.docs.set('settings/billing', { mode: 'count' });
      await made(db, 'o1');
      assert.deepStrictEqual([db.docs.get('billing/o1').housesStarted, db.docs.get('billingHouses/h1').org], [1, 'o1']);
      assert.strictEqual('bill' in db.docs.get('sites/h1'), false);
      db.docs.set('settings/billing', { mode: 'live' });
      await start(db, 'h2', 'uA', { org: 'o1' }); await made(db, 'o1');
      assert.strictEqual('bill' in db.docs.get('sites/h1'), false, 'a house counted before billing went live stays unstamped');
    });
    await t('the company trigger is wired', async () => {
      const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
      const blk = (src.split('exports.billingCompanyStarted')[1] || '').split('exports.')[0];
      assert.ok(/onDocumentCreated\(\{ document: 'orgs\/\{orgId\}', retry: true \}/.test(blk), 'fires once per new company, retried');
      assert.ok(/billing\.onCompanyCreated\(db, orgId/.test(blk) && /logError\('billingCompanyStarted'/.test(blk) && /throw e/.test(blk), 'moves the houses, logs, and fails so it is retried');
    });
    assert.strictEqual(bad.length, 0, 'the company record after its first houses:\n  x ' + bad.join('\n  x '));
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
