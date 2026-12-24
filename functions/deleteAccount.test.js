'use strict';
/* #2 + #16 (pre-launch review): deleting an account erases a house only when that
   person is its only builder. Everyone else just steps off the house, from every
   copy of the member list. Plain node with an in-memory Firestore. */
const assert = require('assert');
const FV = { arrayRemove: (u) => ({ __arrRemove: u }), delete: () => ({ __del: true }) };
const Module = require('module'); const _load = Module._load;   // CI installs no firebase-admin: stub the one import
Module._load = function (r, ...a) { return r === 'firebase-admin/firestore' ? { FieldValue: FV } : _load.call(this, r, ...a); };
const { deleteAccount, soleBuilder } = require('./lib/deleteAccount');

/* update() applies dotted paths, deletes and arrayRemove the way Firestore does. */
function applyUpdate(doc, patch) {
  const out = JSON.parse(JSON.stringify(doc || {}));
  for (const [k, v] of Object.entries(patch)) {
    const parts = k.split('.'); let o = out;
    for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    const last = parts[parts.length - 1];
    if (v && v.__del) delete o[last];
    else if (v && v.__arrRemove !== undefined) o[last] = (o[last] || []).filter(x => x !== v.__arrRemove);
    else o[last] = v;
  }
  return out;
}
function mem(seed, me) {
  const docs = new Map(Object.entries(seed));
  const kids = (p) => [...docs.keys()].filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => docs.get(p), ref: ref(p) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(),
    get: async () => snap(p),
    set: async (v) => { docs.set(p, Object.assign({}, docs.get(p) || {}, v)); },
    update: async (v) => { docs.set(p, applyUpdate(docs.get(p), v)); },
    delete: async () => { docs.delete(p); },
    listCollections: async () => [...new Set([...docs.keys()].filter(k => k.startsWith(p + '/')).map(k => k.slice(p.length + 1).split('/')[0]))].map(id => coll(p + '/' + id)),
    collection: (c) => coll(p + '/' + c) });
  const coll = (p) => ({ path: p, doc: (id) => ref(p + '/' + id),
    get: async () => ({ docs: kids(p).map(snap), empty: !kids(p).length, size: kids(p).length }),
    limit: () => ({ get: async () => { const k = kids(p).slice(0, 1); return { docs: k.map(snap), empty: !k.length, size: k.length }; } }),
    where: (f, op, v) => ({ get: async () => { const q = p === 'sites' ? [...docs.keys()].filter(k => /^sites\/[^/]+$/.test(k)).filter(k => (docs.get(k).memberUids || []).includes(me))
      : kids(p).filter(k => op === '==' && f.split('.').reduce((o, x) => (o || {})[x], docs.get(k)) === v); return { docs: q.map(snap), empty: !q.length, size: q.length }; } }) });
  return { docs, collection: (c) => coll(c), batch: () => { const ops = []; return { delete: (r) => ops.push(r.path), commit: async () => { ops.forEach(p => docs.delete(p)); } }; }, collectionGroup: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }) };
}
const auth = () => ({ deleted: [], async deleteUser(u) { this.deleted.push(u); } });
const bucket = { deleted: [], async deleteFiles(o) { this.deleted.push(o.prefix); } };
/* A house run by an owner (no roster entry) and a teammate PM, with a homeowner and a crew. */
const TEAM_HOUSE = () => ({ mode: 'live', members: { own: 'builder', pm: 'builder', ho: 'client', crew: 'sub' }, memberUids: ['own', 'pm', 'ho', 'crew'],
  meta: { street: '12 Oak', members: { own: 'builder', pm: 'builder', ho: 'client', crew: 'sub' }, memberInfo: { pm: { name: 'Pat PM', email: 'pat@example.test', rpRole: 'pm' }, ho: { name: 'Ana' }, crew: { name: 'Crew' } } } });
const SOLO_HOUSE = () => ({ mode: 'live', members: { own: 'builder', ho: 'client' }, memberUids: ['own', 'ho'], meta: { street: '9 Elm', members: { own: 'builder', ho: 'client' }, memberInfo: { ho: { name: 'Ana' } } } });
const seed = () => ({ 'sites/team': TEAM_HOUSE(), 'sites/team/inv/i1': { data: { status: 'sent' } }, 'sites/team/items/n1': { data: {} },
  'sites/solo': SOLO_HOUSE(), 'sites/solo/inv/i2': { data: { status: 'draft' } } });

(async () => {
  assert.strictEqual(soleBuilder({ a: 'builder' }, 'a'), true);
  assert.strictEqual(soleBuilder({ a: 'builder', b: 'builder' }, 'a'), false, 'another builder: not sole');
  assert.strictEqual(soleBuilder({ a: 'builder', b: { role: 'builder' } }, 'a'), false, 'legacy {role} builder counts too');
  assert.strictEqual(soleBuilder({ a: 'builder', h: 'client', s: 'sub' }, 'a'), true, 'homeowner and crew do not keep a house');
  assert.strictEqual(soleBuilder({ a: 'sub' }, 'a'), false, 'a crew never erases a house');

  /* The exploit path: a teammate deletes their account. The owner's house stays, records and all. */
  let db = mem(seed(), 'pm'); let a = auth();
  const pv = await deleteAccount(db, a, bucket, 'pm', false, 'pat@example.test', () => {});
  assert.deepStrictEqual(pv.preview.ownedSites, [], 'preview: a teammate erases no house');
  assert.strictEqual(pv.preview.memberSites, 1);
  let r = await deleteAccount(db, a, bucket, 'pm', true, 'pat@example.test', () => {});
  assert.strictEqual(r.deleted.sites, 0); assert.strictEqual(r.deleted.memberships, 1);
  const t = db.docs.get('sites/team');
  assert.ok(t && db.docs.has('sites/team/inv/i1') && db.docs.has('sites/team/items/n1'), 'the house and its records are kept');
  assert.ok(!('pm' in t.members) && !t.memberUids.includes('pm'), 'the teammate is off the top-level member list');
  assert.ok(!('pm' in t.meta.members) && !('pm' in t.meta.memberInfo), '#16: off meta.members and meta.memberInfo too (name and email gone)');
  assert.strictEqual(t.members.own, 'builder'); assert.strictEqual(t.meta.memberInfo.ho.name, 'Ana', 'everyone else is untouched');
  assert.deepStrictEqual(a.deleted, ['pm'], 'the account itself is deleted');

  /* The owner leaving a house a teammate still runs: the house stays, the owner steps off. */
  db = mem(seed(), 'own'); a = auth();
  const pv2 = await deleteAccount(db, a, bucket, 'own', false, '', () => {});
  assert.deepStrictEqual(pv2.preview.ownedSites, ['9 Elm'], 'preview names only the house the owner runs alone');
  r = await deleteAccount(db, a, bucket, 'own', true, '', () => {});
  assert.ok(db.docs.has('sites/team') && db.docs.has('sites/team/inv/i1'), 'a house another builder runs is kept');
  assert.ok(!('own' in db.docs.get('sites/team').members), 'the owner is off it');
  /* F5 (Peter, 12/19/2026): the sole owner's house is no longer erased the same day. It stays read-only for the
     homeowner for 90 days, then the daily check erases it (houseRetire.test.js). */
  assert.ok(db.docs.has('sites/solo') && db.docs.has('sites/solo/inv/i2'), 'the sole-builder house is kept, records and all');
  assert.strictEqual(db.docs.get('sites/solo').bill.open, false, 'kept read-only');
  assert.ok(!('own' in db.docs.get('sites/solo').members) && db.docs.get('sites/solo').members.ho === 'client', 'the owner steps off, the homeowner stays');
  assert.ok(!bucket.deleted.includes('live/sites/solo/'), 'its files stay until the purge');
  assert.ok(!bucket.deleted.includes('live/sites/team/'), 'the kept house keeps its files');
  assert.strictEqual(r.deleted.sites, 0); assert.strictEqual(r.retired, 1); assert.strictEqual(r.deleted.memberships, 1);

  /* A homeowner or crew deleting their account never erases a house. */
  db = mem(seed(), 'ho'); r = await deleteAccount(db, auth(), bucket, 'ho', true, '', () => {});
  assert.ok(db.docs.has('sites/team') && db.docs.has('sites/solo')); assert.strictEqual(r.deleted.sites, 0);
  assert.ok(!('ho' in db.docs.get('sites/solo').meta.memberInfo), 'the homeowner name leaves meta.memberInfo');

  /* Item 4: the problem reports a person sent go with their account; someone else's stay. */
  db = mem(Object.assign(seed(), { 'reports/crew_fb1': { uid: 'crew', type: 'bug', desc: 'Send did nothing', t: 1 }, 'reports/crew_fb2': { uid: 'crew', type: 'feature', desc: 'Dark mode', t: 2 }, 'reports/ho_fb3': { uid: 'ho', type: 'bug', desc: 'x', t: 3 } }), 'crew');
  r = await deleteAccount(db, auth(), bucket, 'crew', true, '', () => {});
  assert.ok(!db.docs.has('reports/crew_fb1') && !db.docs.has('reports/crew_fb2'), 'the reports they sent are deleted with the account');
  assert.ok(db.docs.has('reports/ho_fb3'), 'another person\'s report is kept');

  /* #519: QuickBooks is told to end the connection (revoked at Intuit), not only forgotten here. A connection to the same
     QuickBooks company that somebody else still uses is never revoked: Intuit would end theirs too. */
  {
    process.env.QB_ENV = 'sandbox'; process.env.INTUIT_CLIENT_ID = 'cid'; process.env.INTUIT_CLIENT_SECRET = 'csec';
    const QB = (o) => Object.assign({ realmId: 'R1', refreshToken: 'RT-own', accessToken: 'AT', env: 'sandbox' }, o || {});
    const run = async (extra, uid, answer) => {
      const sent = [], keep = global.fetch, d = mem(Object.assign(seed(), extra), uid), who = auth();
      global.fetch = async (u, o) => { sent.push([String(u), JSON.parse(o.body).token]); if (answer) return answer(); return { ok: true, status: 200 }; };
      try { return { out: await deleteAccount(d, who, bucket, uid, true, '', () => {}), docs: d.docs, sent, who }; } finally { global.fetch = keep; }
    };
    let q = await run({ 'qb/own': QB() }, 'own');
    assert.deepStrictEqual(q.sent.map((x) => x[1]), ['RT-own'], '#519 this login\'s own connection is revoked at Intuit');
    assert.ok(/\/tokens\/revoke$/.test(q.sent[0][0]) && !q.docs.has('qb/own'), '#519 and its tokens are deleted');
    const org = (members) => ({ 'orgs/o1': { owner: 'own', members }, 'qb/o1': QB({ refreshToken: 'RT-co', connectedByUid: 'own', connectedByName: 'Olive' }) });
    q = await run(org({ own: 'builder' }), 'own');
    assert.deepStrictEqual(q.sent.map((x) => x[1]), ['RT-co'], '#519 the last builder leaves: the company connection is revoked');
    assert.ok(!q.docs.has('qb/o1'));
    q = await run(org({ own: 'builder', pm: 'builder' }), 'own');
    assert.deepStrictEqual(q.sent, [], '#519 another builder stays: the company connection keeps working');
    assert.ok(q.docs.get('qb/o1').refreshToken === 'RT-co' && !('connectedByName' in q.docs.get('qb/o1')));
    q = await run(Object.assign({ 'qb/own': QB() }, org({ own: 'builder', pm: 'builder' })), 'own');
    assert.deepStrictEqual(q.sent, [], '#519 an old login connection to the same QuickBooks company is deleted, not revoked');
    assert.ok(!q.docs.has('qb/own') && q.docs.has('qb/o1'));
    q = await run({ 'qb/own': QB() }, 'own', () => { throw new Error('Intuit is down'); });
    assert.ok(!q.docs.has('qb/own') && q.who.deleted[0] === 'own', '#519 Intuit down: the tokens still go and the account is still deleted');
  }

  /* #519: the company record holds the crew list (other people's names and phones). With no builder left in the company nobody
     can open or clear it, so the list and the team invites go. The record itself stays: a missing company id could be made
     again by anyone, and would open the old company's Stripe page. */
  {
    const ORG = (members) => ({ owner: 'own', members, prefs: { company: 'Oak Homes', subRoster: [{ name: 'Ace', phone: '2485550123' }] }, teamInvites: [{ name: 'Pat' }] });
    let d = mem(Object.assign(seed(), { 'orgs/o1': ORG({ own: 'builder' }) }), 'own');
    await deleteAccount(d, auth(), bucket, 'own', true, '', () => {});
    assert.deepStrictEqual(d.docs.get('orgs/o1').owner, 'own', '#519 the company record stays, so its id cannot be taken');
    assert.ok(!('prefs' in d.docs.get('orgs/o1')) && !('teamInvites' in d.docs.get('orgs/o1')), '#519 the crew list goes with the last builder');
    d = mem(Object.assign(seed(), { 'orgs/o1': ORG({ own: 'builder', pm: 'builder' }) }), 'own');
    await deleteAccount(d, auth(), bucket, 'own', true, '', () => {});
    assert.strictEqual(d.docs.get('orgs/o1').prefs.subRoster[0].name, 'Ace', '#519 another builder stays: the company keeps its crew list');
    d = mem(Object.assign(seed(), { 'orgs/o1': ORG({ pm: 'builder' }) }), 'pm');   /* the owner left before */
    await deleteAccount(d, auth(), bucket, 'pm', true, '', () => {});
    assert.ok(!('prefs' in d.docs.get('orgs/o1')), '#519 the last builder is a teammate: the crew list goes then');
  }

  console.log('deleteAccount: all checks passed (a teammate or a shared house is never erased, a sole owner\'s house is kept read-only for 90 days, every member copy is stripped, their problem reports go)');
})().catch(e => { console.error(e); process.exit(1); });
