'use strict';
/* The company record's people (orgs/{id}.members) used to change only when the company owner's phone wrote them, so a
   teammate taken off their last house could read the record until that phone was open and online. The server now settles
   them when a house's builders, its company or its deletion changes, and when the record itself changes.
   Plain node, in-memory Firestore. The same on the real emulator, reading as each person: fncheck.js. */
const assert = require('assert');
const M = require('./lib/orgMembers');
const memQuery = require('./memQuery');

const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
function mem(seed) {
  const docs = new Map(Object.entries(copy(seed || {}))); const log = []; const reads = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => copy(docs.get(p)), ref: ref(p) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  return { docs, log, reads, collection: memQuery(docs, snap, ref),
    runTransaction: async (fn) => {
      const writes = [];
      const out = await fn({
        get: async (r) => { assert.strictEqual(writes.length, 0, 'a transaction reads before it writes'); reads.push(r.path || 'query'); return r.where ? r.get() : snap(r.path); },
        update: (r, v) => { writes.push([r.path, v]); } });
      for (const [p, v] of writes) { assert.ok(docs.has(p)); docs.set(p, Object.assign({}, docs.get(p), copy(v))); log.push([p, v]); }
      return out;
    } };
}
const house = (members, org, extra) => Object.assign({ mode: 'live', members, memberUids: Object.keys(members), meta: org ? { org } : {} }, extra || {});
const B = 'builder';
const ORG = (more, extra) => Object.assign({ owner: 'uO', members: Object.assign({ uO: B }, more), prefs: { subRoster: [{ name: 'Ace' }] }, teamInvites: [{ code: 'T1', status: 'open' }], updatedAt: 5, updatedBy: 'devO' }, extra || {});
const people = (db, id) => Object.keys(db.docs.get('orgs/' + (id || 'c1')).members).sort().join(' ');
/* a house save, then what the trigger does with it */
async function save(db, id, next) {
  const before = copy(db.docs.get('sites/' + id)) || null;
  if (next) db.docs.set('sites/' + id, copy(next)); else db.docs.delete('sites/' + id);
  return M.onHouseWrite(db, before, copy(next) || null);
}
/* a save of the company record, then what the trigger does with it */
async function record(db, patch, id) {
  const p = 'orgs/' + (id || 'c1'), before = copy(db.docs.get(p)) || null, after = Object.assign({}, before, copy(patch));
  db.docs.set(p, after);
  return M.onRecordWrite(db, id || 'c1', before, copy(after));
}

(async () => {
  /* the last house: off the company record, and nothing else on it changes */
  {
    const db = mem({ 'orgs/c1': ORG({ uT: B, uP: B }), 'sites/s1': house({ uO: B, uT: B, uP: B }, 'c1'), 'sites/s2': house({ uO: B, uT: B }, 'c1') });
    await save(db, 's1', house({ uO: B, uP: B }, 'c1'));
    assert.strictEqual(people(db), 'uO uP uT', 'still on another house of the company: stays');
    assert.strictEqual(db.log.length, 0, 'nothing written when nothing changes');
    const was = copy(db.docs.get('sites/s2'));
    await save(db, 's2', house({ uO: B }, 'c1'));
    assert.strictEqual(people(db), 'uO uP', 'off the last house: off the company record');
    assert.deepStrictEqual(db.log.map((l) => [l[0], Object.keys(l[1])]), [['orgs/c1', ['members']]], 'only the people change: the phone still knows its own save');
    await M.onHouseWrite(db, was, db.docs.get('sites/s2'));
    assert.strictEqual(db.log.length, 1, 'run again (a retry): nothing more to write');
    /* a late event of the house they left, after the owner has put them back */
    db.docs.set('sites/s2', house({ uO: B, uT: B }, 'c1')); db.docs.get('orgs/c1').members.uT = B;
    await M.onHouseWrite(db, was, house({ uO: B }, 'c1'));
    assert.strictEqual(people(db), 'uO uP uT', 'the houses as they are now decide, not the event');
  }

  /* every way a house stops counting */
  for (const [what, next] of [['marked deleted', house({ uO: B, uT: B }, 'c1', { meta: { org: 'c1', deleted: 9 } })], ['marked deleted at the top', house({ uO: B, uT: B }, 'c1', { deleted: 9 })],
    ['gone', null], ['naming no company', house({ uO: B, uT: B })], ['the teammate now crew', house({ uO: B, uT: 'sub' }, 'c1')]]) {
    const db = mem({ 'orgs/c1': ORG({ uT: B }), 'sites/s1': house({ uO: B, uT: B }, 'c1') });
    await save(db, 's1', next);
    assert.strictEqual(people(db), 'uO', 'house ' + what + ': the teammate comes off, the owner stays');
  }

  /* a house moved to another company settles both */
  {
    const db = mem({ 'orgs/c1': ORG({ uT: B }), 'orgs/c2': ORG({}, { moneyCo: { uT: false } }), 'sites/s1': house({ uO: B, uT: B }, 'c1') });
    await save(db, 's1', house({ uO: B, uT: B }, 'c2'));
    assert.strictEqual(people(db, 'c1'), 'uO'); assert.strictEqual(people(db, 'c2'), 'uO uT');
  }

  /* houses that do not hold anyone's place: one the owner is not on, one that is not live, another company's */
  {
    const db = mem({ 'orgs/c1': ORG({ uT: B }), 'sites/s1': house({ uO: B, uT: B }, 'c1'), 'sites/own': house({ uT: B }, 'c1'),
      'sites/demo': house({ uO: B, uT: B }, 'c1', { mode: 'demo' }), 'sites/other': house({ uO: B, uT: B }, 'c2'), 'sites/none': house({ uO: B, uT: B }) });
    await save(db, 's1', house({ uO: B }, 'c1'));
    assert.strictEqual(people(db), 'uO');
  }

  /* a house alone never puts anyone on the company record: anybody can make one that names the company and its owner */
  for (const moneyCo of [undefined, {}, { uX: null }]) {
    const db = mem({ 'orgs/c1': ORG({}, moneyCo ? { moneyCo } : {}) });
    await save(db, 'x1', house({ uX: B, uO: B }, 'c1'));
    assert.strictEqual(people(db), 'uO'); assert.strictEqual(db.log.length, 0);
    assert.ok(!db.reads.includes('query'), 'and the houses are not even read');
  }

  /* the owner's phone, with an old copy of a house, saves the old list again */
  {
    const old = { uO: B, uT: B };
    for (const moneyCo of [undefined, { uT: null }]) {
      const db = mem({ 'orgs/c1': ORG({}, moneyCo ? { moneyCo } : {}), 'sites/s1': house({ uO: B }, 'c1') });
      await record(db, { members: old, updatedAt: 9 });
      assert.strictEqual(people(db), 'uO', 'an old list does not bring a removed teammate back');
      const after = copy(db.docs.get('orgs/c1'));
      await M.onRecordWrite(db, 'c1', Object.assign({}, after, { members: old }), after);
      assert.strictEqual(db.log.length, 1, 'the server\u2019s own write settles and stops');
    }
    /* taken off the team by the owner (null), whatever houses still show */
    const db = mem({ 'orgs/c1': ORG({ uT: B }, { moneyCo: { uT: true } }), 'sites/s1': house(old, 'c1') });
    await record(db, { moneyCo: { uT: null } });
    assert.strictEqual(people(db), 'uO');
  }

  /* a teammate joins: the record, the house and the owner's Money pick land in any order, and all end the same */
  {
    const steps = { list: (db) => record(db, { members: { uO: B, uT: B } }), money: (db) => record(db, { moneyCo: { uT: false } }), house: (db) => save(db, 's1', house({ uO: B, uT: B }, 'c1')) };
    for (const order of ['list money house', 'list house money', 'money list house', 'money house list', 'house list money', 'house money list', 'house money', 'money house']) {
      for (const back of [undefined, { uT: null }]) {
        const db = mem({ 'orgs/c1': ORG({}, back ? { moneyCo: back } : {}), 'sites/s1': house({ uO: B }, 'c1') });
        for (const s of order.split(' ')) await steps[s](db);
        assert.strictEqual(people(db), 'uO uT', order + (back ? ' (back on the team)' : ''));
      }
    }
  }

  /* the company record made after its houses */
  {
    const db = mem({ 'sites/s1': house({ uO: B, uT: B }, 'c1') });
    assert.strictEqual(await save(db, 's1', house({ uO: B }, 'c1')), null, 'no record yet: nothing to change');
    assert.ok(!db.docs.has('orgs/c1'), 'and none is made');
    await record(db, ORG({ uT: B }));
    assert.strictEqual(people(db), 'uO', 'a teammate removed before the record was made is not left on it');
    assert.strictEqual(await M.onRecordWrite(db, 'c1', ORG(), null), null, 'a record that is gone');
  }

  /* the owner closing their account comes off house by house: the rest of the team keeps the record */
  {
    const db = mem({ 'orgs/c1': ORG({ uT: B, uP: B }), 'sites/s1': house({ uO: B, uT: B }, 'c1'), 'sites/s2': house({ uO: B, uP: B, uT: B }, 'c1') });
    await save(db, 's1', house({ uT: B }, 'c1')); await save(db, 's2', house({ uP: B, uT: B }, 'c1'));
    assert.strictEqual(people(db), 'uO uP uT');
    await record(db, { members: { uT: B, uP: B } });
    assert.strictEqual(people(db), 'uP uT', 'the owner is not put back');
    await save(db, 's2', house({ uT: B }, 'c1'));
    assert.strictEqual(people(db), 'uT', 'with no owner on it, every house of the company counts');
    await save(db, 's2', house({}, 'c1'));
    assert.strictEqual(people(db), 'uT', 'still on s1');
  }

  /* nothing is read for an everyday save, a homeowner or crew change, a house with no company, or an id no company has */
  {
    const H = house({ uO: B, uT: B, uC: 'sub' }, 'c1');
    for (const [b, a] of [[H, Object.assign({}, H, { updatedAt: 9 })], [H, house({ uO: B, uT: B, uH: 'client' }, 'c1')], [house({ uO: B, uT: B }), house({ uO: B })],
      [house({ uO: B, uT: B }, 'a/b'), house({ uO: B }, 'a/b')], [house({ uO: B, uT: B }, '__x__'), house({ uO: B }, '__x__')], [house({ uO: B }, { c: 1 }), null], [null, null]]) {
      const db = mem({ 'orgs/c1': ORG({ uT: B }) });
      assert.strictEqual(await M.onHouseWrite(db, b, a), null); assert.strictEqual(db.reads.length, 0);
    }
    const db = mem({ 'orgs/c1': ORG({ uT: B }) });
    assert.strictEqual(await record(db, { prefs: { a: 1 }, teamInvites: [] }), null, 'a setup save'); assert.strictEqual(db.reads.length, 0);
  }

  /* a record with no owner saved is left alone, as the rules leave it */
  {
    const db = mem({ 'orgs/c1': { members: { uA: B, uT: B } }, 'sites/s1': house({ uA: B, uT: B }, 'c1') });
    await save(db, 's1', house({ uA: B }, 'c1'));
    assert.strictEqual(people(db), 'uA uT');
  }

  /* the triggers are wired in index.js, retried, and log their failures */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    for (const [name, doc, call] of [['companyMembersOnHouse', 'sites/{siteId}', 'orgMembers.onHouseWrite(db, '], ['companyMembersOnRecord', 'orgs/{orgId}', 'orgMembers.onRecordWrite(db, ']]) {
      const i = src.indexOf('exports.' + name + ' = ');
      assert.ok(i > 0, name + ' is exported');
      const blk = src.slice(i, src.indexOf('\n});', i));
      assert.ok(blk.includes("onDocumentWritten({ document: '" + doc + "', retry: true }"), name + ' runs on every create, save and delete, retried');
      assert.ok(blk.includes(call) && blk.includes("logError('" + name + "'") && /throw e;/.test(blk), name + ' settles, logs, and fails so it is retried');
    }
  }
  console.log('orgMembers test: ok');
})().catch((e) => { console.error('orgMembers test FAILED:', e && e.stack); process.exit(1); });
