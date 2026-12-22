'use strict';
/* #458 (the Balance Rule): the homeowner's copy of a shared item never carries the send-back note, what is left, the
   history, who checked it, Blocks final or how long it has been open, and it always matches the item as it is now. */
const assert = require('assert');
const H = require('./lib/homeownerItems');

const T = 1798000000000;
const item = (o) => Object.assign({ id: 701, cap: 'Caulk the tub', area: 'Primary Bath', crew: 'Plumbing', issue: true, status: 'open', fieldKind: 'punch',
  by: 'Dean Walsh', t: T, day: 0, share: true, doneWhen: 'No gaps', photoId: 'a', photos: ['a', 'b', 'c'], photoAud: 'all', blocksFinal: true, see: ['crew:Clearwater Plumbing', 'ho'],
  punch: { state: 'back', at: T + 1, by: 'Dean Walsh', note: 'Caulk line is wavy', photos: ['z'], left: [{ text: 'Wipe the tile', done: false }] },
  edits: [{ t: T, by: 'Dean Walsh', changes: ['Sent back: Caulk line is wavy'] }] }, o || {});

/* exactly these fields: a new internal field on an item stays private until someone adds it to the list */
assert.deepStrictEqual(H.hoItemRow(item({ laterInternalField: 'private' })), { id: 701, cap: 'Caulk the tub', area: 'Primary Bath', crew: 'Plumbing', share: true,
  fieldKind: 'punch', photoId: 'a', photos: ['a', 'b', 'c'], doneWhen: 'No gaps', issue: true, status: 'open', calm: 'In progress' });
const st = (state, status) => H.hoItemRow(item({ status: status || 'open', punch: { state, note: 'x' } })).calm;
assert.deepStrictEqual([st(''), st('ready'), st('back'), st('partial'), st('back', 'done'), H.hoItemRow(item({ punch: null })).calm],
  ['Open', 'In progress', 'In progress', 'In progress', 'Done', 'Open'], 'the same three words as the app');
const closed = H.hoItemRow(item({ status: 'done', verified: { at: T + 9, by: 'Dean Walsh' } }));
assert.ok(closed.checkedAt === T + 9 && !JSON.stringify(closed).includes('Dean') && !('t' in closed), 'a closed item says when it was checked, not by whom or when it opened');
assert.strictEqual(H.hoItemRow(item({ issue: false })).t, T, 'an ordinary shared update keeps its date');
const mine = H.hoItemRow(item({ client: true, by: 'Ana Ruiz', byUid: 'uH', reply: 'On it', replyT: T + 2 }));
assert.ok(mine.by === 'Ana Ruiz' && mine.t === T && mine.reply === 'On it' && !JSON.stringify(mine).includes('wavy'), 'their own note keeps their name and date, and still no send-back note');
[item({ see: ['crew:Clearwater Plumbing'] }), item({ see: null }), item({ deletedAt: T }), null].forEach((r) => assert.strictEqual(H.hoItemRow(r), null, 'not shared, or deleted: no copy'));

/* the writer, on an in-memory Firestore */
function mem(seed) {
  const docs = new Map(Object.entries(seed)), log = [];
  const ref = (p) => ({ path: p, get: async () => snap(p), collection: (c) => ({ doc: (id) => ref(p + '/' + c + '/' + id) }) });
  const snap = (p) => ({ exists: docs.has(p), data: () => docs.get(p) });
  return { docs, log, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    runTransaction: async (fn) => fn({ get: async (r) => snap(r.path),
      set: (r, v) => { log.push('set ' + r.path); docs.set(r.path, v); }, delete: (r) => { log.push('delete ' + r.path); docs.delete(r.path); } }) };
}
const I = 'sites/s1/items/701', C = 'sites/s1/itemho/701', ON = { 'settings/homeownerItems': { write: true } };
const rec = (o) => ({ data: item(o), updatedAt: 1 });
(async () => {
  let db = mem({ [I]: rec() });
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', null, rec()), 'off');
  assert.strictEqual(db.log.length, 0, 'dormant with no switch: the rules that guard a copy may not be live yet');

  db = mem(Object.assign({ [I]: rec() }, ON));
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', null, rec()), 'copied');
  assert.deepStrictEqual(db.docs.get(C), { data: H.hoItemRow(item()) }, 'the copy and nothing beside it (no save time, no writer)');
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', null, rec()), 'same', 'a repeated event writes nothing');

  /* a late event: the item was sent back since, then taken back from the homeowner */
  db.docs.set(I, rec({ see: [] }));
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', rec(), rec()), 'removed', 'the item as it is now decides, not the event');
  assert.ok(!db.docs.has(C));
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', rec(), rec({ see: [] })), 'none');

  db.docs.set(I, rec()); await H.onItemWrite(db, 's1', '701', null, rec());
  db.docs.delete(I);
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', rec(), null), 'removed', 'a purged item takes its copy with it');

  const n = db.log.length;
  assert.strictEqual(await H.onItemWrite(db, 's1', '703', rec({ see: [] }), rec({ see: ['crew:X'] })), 'not-shared');
  assert.strictEqual(db.log.length, n, 'an item never shared with the homeowner costs nothing');
  db = mem({ [I]: rec(), 'settings/homeownerItems': { copies: true } });
  assert.strictEqual(await H.onItemWrite(db, 's1', '701', null, rec()), 'copied', 'closing the items to the homeowner never stops the copies');
  console.log('homeownerItems.test PASS');
})().catch((e) => { console.error(e); process.exit(1); });
