'use strict';
/* Website N1 (#636, Peter 12/27/2026): the homeowner gets a push for a newly sent invoice and for a selection that needs their
   OK or their answer. Never for a draft, a selection still being prepared, a builder-only record, or their own tap. The real
   handlers (lib/push.js moneyWrite and selectionWrite) run end to end with a fake Firestore and a fake sender, because CI runs
   these tests without functions/node_modules, so index.js (firebase-functions) cannot be required here. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = require('./lib/push');

/* uH turned alerts on, uH2 never did (no token). uM is a builder with no money, uC a crew. */
const docs = {
  'sites/s1': { street: '12 Elm · Lot 4', members: { uB: 'builder', uM: 'builder', uC: 'sub', uH: 'client', uH2: 'client' }, meta: { memberInfo: { uM: { gates: {} } } } },
  'sites/s2': { street: '9 Oak', members: { uB: 'builder', uC: 'sub' } },
};
['uB', 'uM', 'uC', 'uH'].forEach((u) => { docs['users/' + u] = { fcm: { ['token-of-' + u + '-long-enough']: 1 } }; });
let reads = 0;
const ref = (p) => ({ get: async () => { reads++; return { exists: p in docs, data: () => docs[p] }; } });
const db = { collection: (c) => ({ doc: (id) => ref(c + '/' + id) }) };
let sent = [];
const admin = { messaging: () => ({ sendEachForMulticast: async (m) => { sent.push(m); return { successCount: m.tokens.length, failureCount: 0 }; } }) };
const snap = (d) => ({ exists: !!d, data: () => (d ? { data: d } : undefined) });
const ev = (b, a, params, authId) => ({ params, authId, data: { before: snap(b), after: snap(a) } });
const HO = ['token-of-uH-long-enough'];

const inv = (o) => Object.assign({ id: 'i1', no: 'INV-007', title: 'Draw 2', status: 'sent', total: 250, items: [{ label: 'Tile', amount: 250 }], payments: [] }, o || {});
const money = async (b, a, coll, siteId) => { sent = []; await P.moneyWrite(db, admin, coll || 'inv', ev(b, a, { siteId: siteId || 's1', docId: 'i1' })); return sent; };

const sel = (o) => Object.assign({ id: 3, item: 'Quartz countertops', cat: 'Countertops', room: 'Kitchen', status: 'selected', approved: false, spec: {} }, o || {});
const pick = async (b, a, authId, siteId) => { sent = []; await P.selectionWrite(db, admin, ev(b, a, { siteId: siteId || 's1', docId: '3' }, authId)); return sent; };
const q = (o) => Object.assign({ id: 'cs_edge0001', label: 'Edge profile', who: 'homeowner', required: true, value: '' }, o || {});

(async () => {
  /* ── invoices ── */
  let s = await money(null, inv());
  assert.strictEqual(s.length, 1, 'a new invoice made and sent in one tap pushes');
  assert.deepStrictEqual(s[0].tokens, HO, 'the homeowner who turned alerts on, never a builder, a crew or a homeowner with alerts off');
  assert.deepStrictEqual(s[0].data, { title: 'Invoice from your builder', body: 'INV-007 · Draw 2 — needs your OK', key: 'inv:i1:sent', site: 's1' }, 'the words and key the app bell uses');
  s = await money(inv({ status: 'draft', no: '' }), inv());
  assert.deepStrictEqual(s.map((m) => m.data.key), ['inv:i1:sent'], 'a draft that is sent pushes');
  assert.strictEqual((await money(null, inv({ status: 'draft', no: '' }))).length, 0, 'a new draft tells nobody');
  assert.strictEqual((await money(inv({ status: 'draft' }), inv({ status: 'draft', total: 300 }))).length, 0, 'an edited draft tells nobody');
  assert.strictEqual((await money(inv({ status: 'draft' }), null)).length, 0, 'a deleted draft tells nobody');
  assert.strictEqual((await money(inv(), inv({ due: '2027-01-15' }))).length, 0, 'a sent invoice saved again is not new');
  assert.strictEqual((await money(inv({ status: 'paid' }), inv())).length, 0, 'a paid invoice that goes back to sent is not a new invoice');
  assert.strictEqual((await money(null, inv(), 'inv', 's2')).length, 0, 'a house with no homeowner sends nothing');
  assert.strictEqual((await money(null, { id: 'p9', amount: 100 }, 'pmts')).length, 0, 'a new payment is not pushed');
  for (const coll of ['costs', 'draws', 'selmPriv', 'mail']) assert.strictEqual((await money(null, inv(), coll)).length, 0, 'builder-only record: ' + coll);
  s = await money(inv(), inv({ status: 'void' }));
  assert.deepStrictEqual(s.map((m) => [m.data.key, m.data.site]), [['inv:i1:void', 's1']], 'the earlier money pushes still go, with their house');

  /* ── selections: needs your OK ── */
  s = await pick(null, sel(), 'uB');
  assert.strictEqual(s.length, 1, 'a selection posted ready for the OK pushes');
  assert.deepStrictEqual(s[0].tokens, HO, 'the homeowner only');
  assert.deepStrictEqual(s[0].data, { title: 'A selection needs your OK — 12 Elm', body: 'Quartz countertops', key: 'sel:s1:3:ok', site: 's1' });
  assert.strictEqual((await pick(sel({ status: 'pending' }), sel(), 'uB')).length, 1, 'Pending selection moved to Selected pushes');
  assert.strictEqual((await pick(sel({ status: 'pending' }), sel())).length, 1, 'a homeowner cannot move a status, so this one does not need to know the writer');
  reads = 0;
  assert.strictEqual((await pick(null, sel({ status: 'pending' }), 'uB')).length, 0, 'still being prepared: nothing');
  assert.strictEqual((await pick(sel(), sel({ note: 'Slab 4' }), 'uB')).length, 0, 'already asking: a later edit is not a second push');
  assert.strictEqual((await pick(sel(), sel({ status: 'ordered' }), 'uB')).length, 0, 'ordering it is not a second ask');
  assert.strictEqual((await pick(sel(), sel({ approved: true }), 'uH')).length, 0, 'the homeowner OK pushes nobody');
  assert.strictEqual((await pick(sel({ status: 'delivered' }), sel({ status: 'installed' }), 'uB')).length, 0, 'installed asks nothing');
  assert.strictEqual((await pick(sel(), null, 'uB')).length, 0, 'a deleted selection says nothing');
  assert.strictEqual(reads, 0, 'a write with nothing to say reads nothing');
  assert.strictEqual((await pick(null, sel(), 'uB', 's2')).length, 0, 'a house with no homeowner sends nothing');

  /* ── selections: the builder sends an approved one back ── */
  s = await pick(sel({ approved: true }), sel(), 'uB');
  assert.deepStrictEqual(s.map((m) => [m.data.title, m.data.key]), [['Needs your OK again — 12 Elm', 'sel:s1:3:ok']]);
  assert.strictEqual((await pick(sel({ approved: true }), sel(), 'uH')).length, 0, 'the homeowner taking their own OK back is never pushed to them');
  assert.strictEqual((await pick(sel({ approved: true }), sel())).length, 0, 'writer unknown: it may be the homeowner, so nothing');

  /* ── selections: needs your answer ── */
  s = await pick(null, sel({ status: 'pending', specCustom: [q()] }), 'uB');
  assert.deepStrictEqual(s.map((m) => [m.data.title, m.data.body, m.data.key]), [['A selection needs your answer — 12 Elm', 'Quartz countertops · Edge profile', 'sel:s1:3:ask']]);
  assert.deepStrictEqual(s[0].tokens, HO);
  s = await pick(null, sel({ specCustom: [q()] }), 'uB');
  assert.deepStrictEqual(s.map((m) => m.data.key), ['sel:s1:3:ask'], 'one write, one push');
  s = await pick(sel({ specCustom: [q()] }), sel({ specCustom: [q(), q({ id: 'cs_sink0002', label: 'Sink cutout' })] }), 'uB');
  assert.deepStrictEqual(s.map((m) => m.data.body), ['Quartz countertops · Sink cutout'], 'only the new question');
  const p = (specCustom, o) => sel(Object.assign({ status: 'pending', specCustom }, o || {}));
  assert.strictEqual((await pick(p([]), p([q({ who: 'builder' })]), 'uB')).length, 0, 'a builder question asks the homeowner nothing');
  assert.strictEqual((await pick(p([]), p([q({ required: false })]), 'uB')).length, 0, 'an optional line is not a request');
  assert.strictEqual((await pick(p([]), p([q({ value: 'Eased' })]), 'uB')).length, 0, 'a line the builder filled in asks nothing');
  assert.strictEqual((await pick(p([q()]), p([q()], { specAnswers: { cs_edge0001: 'Eased' } }), 'uH')).length, 0, 'the homeowner answer pushes nobody');
  assert.strictEqual((await pick(p([q({ id: undefined })]), p([q()]), 'uB')).length, 0, 'an old line that only gains its id is the same question');
  assert.strictEqual((await pick(p([q({ id: undefined })], { specAnswers: { c0: 'Eased' } }), p([q({ id: undefined })], { specAnswers: { c0: 'Eased' }, note: 'x' }), 'uB')).length, 0, 'an answer on an old line (by its place) counts');
  assert.strictEqual((await pick(null, p([q()], { status: 'installed' }), 'uB')).length, 0, 'installed asks nothing');

  /* ── wired up ── */
  const IDX = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  ['inv', 'pmts'].forEach((c) => assert.ok(new RegExp("onDocumentWritten\\('sites/\\{siteId\\}/" + c + "/\\{docId\\}', \\(event\\) => push\\.moneyWrite\\(db, admin, '" + c + "', event\\)\\)").test(IDX), 'index.js runs moneyWrite for ' + c));
  assert.ok(/exports\.selectionPush = onDocumentWrittenWithAuthContext\('sites\/\{siteId\}\/sel\/\{docId\}', \(event\) => push\.selectionWrite\(db, admin, event\)\);/.test(IDX),
    'index.js runs selectionWrite for selections, with who wrote it');
  console.log('homeownerPush.test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
