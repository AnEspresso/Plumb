'use strict';
/* Billing PR 3 (Peter, Dec 13 2026: "Start PR 3"): before a builder starts a house, the app asks the server whether
   that house would be open. Agency's second-house sheet promises "Not now: the sheet closes and the house is not
   added", so the app has to know before it creates the house, and only the server can tell: the free house is
   counted per company, per login, per email and per phone (PR 2 and 2b), and the phone can't read those records.
   nextHouse reads the same records onHouseCreated reads and writes nothing. Its answer must match what
   onHouseCreated then does with the same house. Plain node, in-memory Firestore. */
const assert = require('assert');
const B = require('./lib/billing');
const memQuery = require('./memQuery');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  return { docs, log, doc: (p) => ref(p), collection: memQuery(docs, snap, ref),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = { get: async (r) => (r.where ? r.get() : snap(r.path)),
        set: (r, v, o) => { writes.push(['set', r.path, v, o]); return tx; },
        update: (r, v) => { writes.push(['update', r.path, v]); return tx; },
        create: (r, v) => { writes.push(['create', r.path, v]); return tx; } };
      const out = await fn(tx);
      for (const [k, p, v, o] of writes) {
        if (k === 'create' && docs.has(p)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
        const merge = k === 'update' || (o && o.merge);
        docs.set(p, merge ? Object.assign({}, docs.get(p) || {}, JSON.parse(JSON.stringify(v))) : JSON.parse(JSON.stringify(v)));
        log.push([k, p]);
      }
      return out;
    } };
}
const house = (members, meta) => ({ mode: 'live', members, memberUids: Object.keys(members), meta: Object.assign({ t: 1 }, meta || {}) });
const ORG = (members) => ({ owner: Object.keys(members)[0], members });
const NOW = Date.parse('2027-03-01T12:00:00Z');
const LIVE = { 'settings/billing': { mode: 'live' } };
const who = (m) => async (uid) => m[uid] || null;

/* What the app is told, then what the server really does with that house: they must agree. */
async function predictThenStart(db, uid, orgId, siteId, idents) {
  const before = db.log.length;
  const p = await B.nextHouse(db, uid, orgId, { now: NOW, identityOf: who(idents || {}) });
  assert.strictEqual(db.log.length, before, 'nextHouse writes nothing');
  db.docs.set('sites/' + siteId, house({ [uid]: 'builder' }, orgId ? { org: orgId } : {}));
  const r = await B.onHouseCreated(db, siteId, db.docs.get('sites/' + siteId), { authId: uid, now: NOW, identityOf: who(idents || {}) });
  assert.strictEqual(p.open, r.open, siteId + ': the app was told open=' + p.open + ' but the server stamped ' + r.open);
  assert.strictEqual(p.free, r.free, siteId + ': free matches');
  return p;
}

(async () => {
  assert.strictEqual(typeof B.nextHouse, 'function', 'billing.js exports nextHouse');

  /* ---------- off and count: nothing is ever closed ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uA: 'builder' }), 'billing/o1': { state: 'free', housesStarted: 3, firstHouse: 'h1' } });
    const r = await B.nextHouse(db, 'uA', 'o1', { now: NOW });
    assert.deepStrictEqual([r.mode, r.open], ['off', true], 'no settings = off = always open');
    db.docs.set('settings/billing', { mode: 'count' });
    const c = await B.nextHouse(db, 'uA', 'o1', { now: NOW });
    assert.deepStrictEqual([c.mode, c.open], ['count', true], 'count mode never closes a house');
    assert.strictEqual(db.log.length, 0);
  }

  /* ---------- live: the first house is free, the second needs a plan ---------- */
  {
    const db = mem(Object.assign({ 'orgs/o1': ORG({ uA: 'builder', uB: 'builder' }) }, LIVE));
    const a = await predictThenStart(db, 'uA', 'o1', 'h1');
    assert.deepStrictEqual([a.mode, a.open, a.free, a.state], ['live', true, true, 'free'], 'a brand-new company: the first house is free');
    const b = await predictThenStart(db, 'uA', 'o1', 'h2');
    assert.deepStrictEqual([b.open, b.free, b.state], [false, false, 'free'], 'second house on the free plan: needs a plan');
    const t = await predictThenStart(db, 'uB', 'o1', 'h3');
    assert.strictEqual(t.open, false, 'a teammate starting a house is told the same');
  }

  /* ---------- a plan opens every house; comp and notice periods too ---------- */
  for (const [state, extra, open] of [
    ['subscribed', {}, true], ['founding', {}, true], ['pastDue', {}, true],
    ['comp', {}, true], ['comp', { compUntil: NOW + 864e5 }, true], ['comp', { compUntil: NOW - 1 }, false],
    ['startedWhileFree', {}, true], ['startedWhileFree', { noticeEnds: NOW - 1 }, false], ['ended', {}, false]]) {
    const db = mem(Object.assign({ 'orgs/o1': ORG({ uA: 'builder' }),
      'billing/o1': Object.assign({ state, housesStarted: 1, firstHouse: 'h0' }, extra),
      'billingUsers/uA': { state: 'free', housesStarted: 1, firstHouse: 'h0' } }, LIVE));
    const r = await predictThenStart(db, 'uA', 'o1', 'h9');
    assert.strictEqual(r.open, open, state + ' ' + JSON.stringify(extra) + ' -> open ' + open);
    assert.strictEqual(r.state, state, 'the company state is passed back for the sheet');
  }

  /* ---------- the extra-account blocks count too ---------- */
  {
    /* a new company record on a login that already used its free house */
    const db = mem(Object.assign({ 'orgs/o2': ORG({ uA: 'builder' }), 'billingUsers/uA': { state: 'free', housesStarted: 1, firstHouse: 'hX' } }, LIVE));
    const r = await predictThenStart(db, 'uA', 'o2', 'h1');
    assert.deepStrictEqual([r.open, r.free], [false, false], 'login-used: the new company gets no free house');
  }
  {
    /* a second login on an email that already used a free house (Gmail dots folded) */
    const db = mem(Object.assign({ 'orgs/o1': ORG({ uA: 'builder' }), 'orgs/o2': ORG({ uB: 'builder' }) }, LIVE));
    const ids = { uA: { email: 'pat.smith@gmail.com', emailVerified: true }, uB: { email: 'patsmith+2@gmail.com', emailVerified: true } };
    await predictThenStart(db, 'uA', 'o1', 'h1', ids);
    const r = await predictThenStart(db, 'uB', 'o2', 'h2', ids);
    assert.strictEqual(r.open, false, 'email-used');
  }
  {
    /* the same confirmed phone */
    const db = mem(Object.assign({ 'orgs/o1': ORG({ uA: 'builder' }), 'orgs/o2': ORG({ uB: 'builder' }) }, LIVE));
    const ids = { uA: { phone: '+12485550100' }, uB: { phone: '+12485550100' } };
    await predictThenStart(db, 'uA', 'o1', 'h1', ids);
    assert.strictEqual((await predictThenStart(db, 'uB', 'o2', 'h2', ids)).open, false, 'phone-used');
  }
  {
    /* requirePhone on and no phone: no free house */
    const db = mem({ 'settings/billing': { mode: 'live', requirePhone: true }, 'orgs/o1': ORG({ uA: 'builder' }) });
    const r = await predictThenStart(db, 'uA', 'o1', 'h1', { uA: { email: 'a@b.co' } });
    assert.deepStrictEqual([r.open, r.free], [false, false], 'needs-phone');
  }
  {
    /* a company record the caller isn't a builder in counts toward the login, as onHouseCreated does */
    const db = mem(Object.assign({ 'orgs/oX': ORG({ uZ: 'builder' }), 'billing/oX': { state: 'subscribed', housesStarted: 5, firstHouse: 'z1' } }, LIVE));
    const r = await predictThenStart(db, 'uA', 'oX', 'h1');
    assert.deepStrictEqual([r.open, r.free, r.state], [true, true, 'free'], 'another company’s plan never opens a stranger’s house');
    const r2 = await predictThenStart(db, 'uA', 'oX', 'h2');
    assert.strictEqual(r2.open, false, 'and their second house needs their own plan');
  }
  {
    /* no company record at all: counted per login */
    const db = mem(Object.assign({}, LIVE));
    assert.strictEqual((await predictThenStart(db, 'uA', null, 'h1')).open, true);
    assert.strictEqual((await predictThenStart(db, 'uA', null, 'h2')).open, false);
  }
  {
    /* an identity lookup that fails guesses nothing (same as onHouseCreated) */
    const db = mem(Object.assign({ 'orgs/o1': ORG({ uA: 'builder' }) }, LIVE));
    const r = await B.nextHouse(db, 'uA', 'o1', { now: NOW, identityOf: async () => { throw new Error('down'); } });
    assert.strictEqual(r.open, true);
  }
  {
    /* no signed-in account: nothing to answer */
    const db = mem(Object.assign({}, LIVE));
    const r = await B.nextHouse(db, '', 'o1', { now: NOW });
    assert.strictEqual(r.error, 'no-user');
  }

  console.log('billingNext.test.js: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
