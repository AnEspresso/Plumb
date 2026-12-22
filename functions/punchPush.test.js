'use strict';
/* #458 (punch list PR 2): a trade marks an item finished from its packet link and the house's builders get "Trade says
   finished". The words (packetNotice), and the real onPacketReply end to end with a fake Firestore and a fake sender. */
const assert = require('assert');
const Module = require('module');
const { packetNotice } = require('./lib/push');

const row = (id, text, room) => ({ id, room: room || 'Primary Bath', text, doneWhen: '', state: '', sentBackNote: '' });
const base = { createdBy: 'uB', siteId: 's1', sub: 'Clearwater Plumbing', site: '12 Elm · Ferndale', bookingId: 'bk1', q: [], resp: null,
  ctx: { punch: [row('701', 'Caulk the tub'), row('702', 'Reset the toilet', 'Powder')] } };
const pk = (o) => Object.assign({}, base, o);
const d1 = { itemId: '701', t: 11, note: 'All caulked', photoId: 'proof1' }, d2 = { itemId: '702', t: 12 };

/* the words */
const n1 = packetNotice(pk(), pk({ punchDone: [d1] }));
assert.deepStrictEqual(n1, { key: 'pkdone:701:11', title: 'Trade says finished — 12 Elm', body: 'Clearwater Plumbing: Primary Bath, Caulk the tub. All caulked' });
const n2 = packetNotice(pk({ punchDone: [d1] }), pk({ punchDone: [d1, d2] }));
assert.strictEqual(n2.key, 'pkdone:702:12', 'the new entry, not the first one');
assert.strictEqual(n2.body, 'Clearwater Plumbing: Powder, Reset the toilet', 'no note: the item only');
assert.strictEqual(packetNotice(pk({ punchDone: [d1] }), pk({ punchDone: [d1] })), null, 'the builder republishing the packet says nothing new');
assert.strictEqual(packetNotice(pk({ punchDone: [d1] }), pk({ punchDone: [d1], ctx: { punch: [] } })), null, 'the item leaving the list says nothing');
assert.strictEqual(packetNotice(pk(), pk({ ctx: {}, punchDone: [d1] })).body, 'Clearwater Plumbing: A punch item. All caulked', 'an item no longer listed still reads well');
assert.ok(packetNotice(pk(), pk({ punchDone: [Object.assign({}, d1, { note: 'x'.repeat(500) })] })).body.length <= 180, 'a long note is cut for the lock screen');
/* the notices from before are unchanged on a link that also has finished items */
assert.ok(/asked/.test(packetNotice(pk({ punchDone: [d1] }), pk({ punchDone: [d1], q: [{ text: 'Gate?', t: 1 }] })).title));
assert.ok(/confirmed/.test(packetNotice(pk({ punchDone: [d1] }), pk({ punchDone: [d1], resp: { status: 'confirmed', t: 2 } })).title));

/* end to end: the exported onPacketReply */
const sent = [];
const docs = {
  'sites/s1': { street: '12 Elm', members: { uB: 'builder', uB2: 'builder', uC: 'sub', uH: 'client' }, memberUids: ['uB', 'uB2', 'uC', 'uH'] },
};
['uB', 'uB2', 'uC', 'uH'].forEach((u) => { docs['users/' + u] = { fcm: { ['token-of-' + u + '-long-enough']: 1 } }; });
const ref = (p) => ({ get: async () => ({ exists: p in docs, data: () => docs[p] }) });
const firestore = () => ({ collection: (c) => ({ doc: (id) => ref(c + '/' + id) }) });
firestore.FieldValue = {};
const fakeAdmin = { initializeApp() {}, firestore, messaging: () => ({ sendEachForMulticast: async (m) => { sent.push(m); return { successCount: m.tokens.length, failureCount: 0 }; } }) };
const load = Module._load;
Module._load = function (name) { return name === 'firebase-admin' ? fakeAdmin : load.apply(this, arguments); };
const fns = require('./index.js');
Module._load = load;
const snap = (d) => ({ exists: !!d, data: () => d });
const reply = (b, a) => fns.onPacketReply.run({ params: { token: 'pk1' }, data: { before: snap(b), after: snap(a) } });

(async () => {
  await reply(pk(), pk({ punchDone: [d1] }));
  assert.strictEqual(sent.length, 1, 'one push');
  assert.deepStrictEqual(sent[0].tokens.slice().sort(), ['token-of-uB-long-enough', 'token-of-uB2-long-enough'], 'the builders only, never the crew or the homeowner');
  assert.strictEqual(sent[0].data.title, 'Trade says finished — 12 Elm');
  assert.strictEqual(sent[0].data.key, 'pkdone:701:11');
  assert.strictEqual(sent[0].data.site, 's1', 'the house rides along, so a tap opens it');
  await reply(pk({ punchDone: [d1] }), pk({ punchDone: [d1] }));
  assert.strictEqual(sent.length, 1, 'no new entry, no push');
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  await reply(pk({ createdBy: 'uStranger' }), pk({ createdBy: 'uStranger', punchDone: [d1] }));
  console.warn = warn;
  assert.ok(sent.length === 1 && warned === 1, 'a packet made by someone who is not on the house pushes nobody');
  console.log('punchPush.test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
