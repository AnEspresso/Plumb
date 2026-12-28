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
/* set with merge merges maps field by field, as Firestore does. A transaction runs straight through. */
const merge = (a, b) => { const out = Object.assign({}, a); Object.keys(b).forEach((k) => { const v = b[k]; out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(out[k], v) : v; }); return out; };
const coll = (c) => ({ doc: (id) => ref(c + '/' + id) });
const ref = (p) => ({
  get: async () => { reads++; const d = p in docs ? JSON.parse(JSON.stringify(docs[p])) : undefined; return { exists: d !== undefined, data: () => d }; },
  set: async (v, o) => { docs[p] = o && o.merge ? merge(docs[p], v) : v; },
  delete: async () => { delete docs[p]; },
  collection: (c) => coll(p + '/' + c),
});
const db = { collection: coll, runTransaction: async (fn) => fn({ get: (r) => r.get(), delete: (r) => r.delete() }) };
let sent = [];
const admin = { messaging: () => ({ sendEachForMulticast: async (m) => { sent.push(m); return { successCount: m.tokens.length, failureCount: 0 }; } }) };
const snap = (d) => ({ exists: !!d, data: () => (d ? { data: d } : undefined) });
const ev = (b, a, params, authId) => ({ params, authId, data: { before: snap(b), after: snap(a) } });
const HO = ['token-of-uH-long-enough'];

const inv = (o) => Object.assign({ id: 'i1', no: 'INV-007', title: 'Draw 2', status: 'sent', total: 250, items: [{ label: 'Tile', amount: 250 }], payments: [] }, o || {});
const money = async (b, a, coll, siteId) => { sent = []; await P.moneyWrite(db, admin, coll || 'inv', ev(b, a, { siteId: siteId || 's1', docId: 'i1' })); return sent; };

const sel = (o) => Object.assign({ id: 3, item: 'Quartz countertops', cat: 'Countertops', room: 'Kitchen', status: 'selected', approved: false, spec: {} }, o || {});
/* the selection as the house holds it now: the send reads it again when the quiet time ends */
const hold = (siteId, id, a) => { const p = 'sites/' + siteId + '/sel/' + id; if (a) docs[p] = { data: a }; else delete docs[p]; };
const now = () => Promise.resolve();
const pick = async (b, a, authId, siteId) => { sent = []; hold(siteId || 's1', '3', a); await P.selectionWrite(db, admin, ev(b, a, { siteId: siteId || 's1', docId: '3' }, authId), { wait: now }); return sent; };

/* one builder working down a list: each write starts while the earlier ones are still inside their quiet time */
const settle = () => new Promise((r) => setImmediate(r));
const session = () => {
  const gates = [], running = [];
  const write = async (id, b, a, siteId, authId) => {
    hold(siteId || 's1', id, a);
    running.push(P.selectionWrite(db, admin, ev(b, a, { siteId: siteId || 's1', docId: String(id) }, authId || 'uB'), { wait: () => new Promise((r) => gates.push(r)) }));
    await settle();
  };
  const next = async () => { if (gates.length) gates.shift()(); await settle(); };
  const end = async () => { while (gates.length) await next(); await Promise.all(running); };
  return { write, next, end };
};
const item = (n, o) => sel(Object.assign({ id: n, item: 'Item ' + n }, o || {}));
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

  /* ── selections: many in a row are one alert (Peter 12/28/2026) ── */
  sent = [];
  let g = session();
  for (let n = 1; n <= 20; n++) await g.write(n, null, item(n));
  const early = sent.length;
  for (let n = 1; n <= 19; n++) await g.next();
  const beforeLast = sent.length;
  await g.end();
  assert.strictEqual(sent.length, 1, '20 selections added in a row on one house are one alert, not 20');
  assert.deepStrictEqual([early, beforeLast], [0, 0], 'nothing goes until the builder has stopped adding');
  assert.deepStrictEqual(sent[0].tokens, HO, 'the homeowner only');
  assert.deepStrictEqual(sent[0].data, { title: '20 selections need your OK — 12 Elm', body: 'Item 1, Item 2, Item 3 and 17 more', key: 'sel:s1:group', site: 's1' });
  assert.ok(!('selPushBatches/s1' in docs), 'the waiting list is cleared once it is sent');

  /* a later one, after the quiet time, is its own clear alert */
  assert.deepStrictEqual((await pick(null, sel(), 'uB')).map((m) => [m.data.title, m.data.body, m.data.key]), [['A selection needs your OK — 12 Elm', 'Quartz countertops', 'sel:s1:3:ok']], 'one selection reads as before');

  /* two houses at once: one alert each, to that house's homeowner */
  docs['sites/s3'] = { street: '4 Birch', members: { uB: 'builder', uH3: 'client' } };
  docs['users/uH3'] = { fcm: { 'token-of-uH3-long-enough': 1 } };
  sent = [];
  g = session();
  for (let n = 1; n <= 3; n++) { await g.write(n, null, item(n)); await g.write(n, null, item(n), 's3'); }
  await g.write(4, null, item(4), 's3');
  await g.end();
  assert.deepStrictEqual(sent.map((m) => [m.data.site, m.data.title, m.tokens]).sort(), [
    ['s1', '3 selections need your OK — 12 Elm', HO],
    ['s3', '4 selections need your OK — 4 Birch', ['token-of-uH3-long-enough']],
  ], 'each house is grouped on its own');

  /* questions, and a mix of the two */
  sent = [];
  g = session();
  for (let n = 1; n <= 2; n++) await g.write(n, null, item(n, { status: 'pending', specCustom: [q()] }));
  await g.end();
  assert.deepStrictEqual(sent.map((m) => [m.data.title, m.data.body]), [['2 selections need your answer — 12 Elm', 'Item 1, Item 2']]);
  sent = [];
  g = session();
  await g.write(1, null, item(1));
  await g.write(2, null, item(2, { status: 'pending', specCustom: [q()] }));
  await g.end();
  assert.deepStrictEqual(sent.map((m) => m.data.title), ['2 selections need you — 12 Elm']);

  /* long names stay readable and the count of the rest is never cut off */
  sent = [];
  g = session();
  for (let n = 1; n <= 5; n++) await g.write(n, null, item(n, { item: 'Item ' + n + ' ' + 'x'.repeat(200) }));
  await g.end();
  assert.ok(sent[0].data.body.length <= 140 && sent[0].data.body.endsWith(' and 2 more'), 'body: ' + sent[0].data.body);

  /* one selection saved twice inside the quiet time counts once */
  sent = [];
  g = session();
  await g.write(1, null, item(1));
  await g.write(1, item(1), item(1, { status: 'pending' }));
  await g.write(1, item(1, { status: 'pending' }), item(1));
  await g.end();
  assert.deepStrictEqual(sent.map((m) => [m.data.title, m.data.body, m.data.key]), [['A selection needs your OK — 12 Elm', 'Item 1', 'sel:s1:1:ok']]);

  /* a question added after the OK was asked, on the same selection, inside the quiet time: one alert, for the answer */
  sent = [];
  g = session();
  await g.write(1, null, item(1));
  await g.write(1, item(1), item(1, { specCustom: [q()] }));
  await g.end();
  assert.deepStrictEqual(sent.map((m) => [m.data.body, m.data.key]), [['Item 1 · Edge profile', 'sel:s1:1:ask']]);

  /* what no longer needs the homeowner when the quiet time ends is left out */
  sent = [];
  g = session();
  for (let n = 1; n <= 4; n++) await g.write(n, null, item(n));
  hold('s1', 1, item(1, { status: 'pending' }));
  hold('s1', 2, item(2, { approved: true }));
  hold('s1', 3, null);
  await g.end();
  assert.deepStrictEqual(sent.map((m) => [m.data.title, m.data.body]), [['A selection needs your OK — 12 Elm', 'Item 4']], 'taken back, already OKed and deleted are not asked about');
  sent = [];
  g = session();
  await g.write(1, null, item(1));
  hold('s1', 1, null);
  await g.end();
  assert.strictEqual(sent.length, 0, 'nothing left to ask: no alert');

  /* a homeowner taken off the house during the quiet time hears nothing */
  sent = [];
  g = session();
  await g.write(1, null, item(1));
  const members = docs['sites/s1'].members;
  docs['sites/s1'].members = { uB: 'builder' };
  await g.end();
  docs['sites/s1'].members = members;
  assert.strictEqual(sent.length, 0, 'who gets it is read when it is sent');

  /* ── wired up ── */
  const IDX = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  ['inv', 'pmts'].forEach((c) => assert.ok(new RegExp("onDocumentWritten\\('sites/\\{siteId\\}/" + c + "/\\{docId\\}', \\(event\\) => push\\.moneyWrite\\(db, admin, '" + c + "', event\\)\\)").test(IDX), 'index.js runs moneyWrite for ' + c));
  const wired = /exports\.selectionPush = onDocumentWrittenWithAuthContext\(\{ document: 'sites\/\{siteId\}\/sel\/\{docId\}', timeoutSeconds: (\d+), concurrency: (\d+) \},\s*\(event\) => push\.selectionWrite\(db, admin, event\)\);/.exec(IDX);
  assert.ok(wired, 'index.js runs selectionWrite for selections, with who wrote it');
  assert.ok(Number(wired[1]) * 1000 >= P.SEL_QUIET_MS + 60000, 'the function outlives its quiet time, with a minute to send');
  assert.ok(Number(wired[2]) >= 20, 'many writes wait at once, so one instance takes many');
  console.log('homeownerPush.test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
