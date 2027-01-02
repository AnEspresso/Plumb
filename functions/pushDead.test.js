'use strict';
/* A phone whose alerts ended leaves a dead token on its account, and every later push went to it too. sendPush now takes it off when Google
   says it is dead. Also Send a test (testPush): with wait it gives the person time to lock the phone first. The real handlers run, with
   a fake Firestore and a fake sender. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = require('./lib/push');
const A = 'phoneA_' + 'a'.repeat(30) + ':APA91b-x_y', B = 'phoneB_' + 'b'.repeat(30), C = 'phoneC_' + 'c'.repeat(30);

function world(docs, answer, opts) {
  const w = { docs, sent: [], updates: [], waited: [] };
  const ref = (p) => ({
    get: async () => { if ((opts || {}).noReadAfterSend && w.sent.length) throw new Error('unavailable'); return { exists: !!docs[p], data: () => docs[p] }; },
    set: async (v) => { docs[p] = Object.assign({}, docs[p], v, { fcm: Object.assign({}, (docs[p] || {}).fcm, v.fcm) }); },
    update: async (...a) => { if (!docs[p]) throw new Error('NOT_FOUND'); w.updates.push(p); for (let i = 0; i < a.length; i += 2) { assert.strictEqual(a[i + 1], 'DEL'); assert.strictEqual(a[i].seg[0], 'fcm'); delete docs[p].fcm[a[i].seg[1]]; } },
  });
  w.db = { collection: (c) => ({ doc: (d) => ref(c + '/' + d) }) };
  const firestore = () => w.db;
  firestore.FieldPath = class { constructor(...seg) { this.seg = seg; } };
  firestore.FieldValue = { delete: () => 'DEL' };
  w.admin = { firestore, messaging: () => ({ sendEachForMulticast: async (m) => {
    w.sent.push(m); const responses = m.tokens.map((t) => (answer[t] ? { success: false, error: { code: answer[t] } } : { success: true }));
    return { responses, successCount: responses.filter((r) => r.success).length, failureCount: responses.filter((r) => !r.success).length }; } }) };
  return w;
}
const GONE = 'messaging/registration-token-not-registered';
const users = () => ({ 'users/u1': { name: 'Dean', fcm: { [A]: 1, [B]: 2 } }, 'users/u2': { fcm: { [C]: 3 } },
  'sites/s1': { street: '12 Elm', members: { u1: 'builder', u2: 'builder' }, memberUids: ['u1', 'u2'] } });
const keys = (w, u) => Object.keys(w.docs['users/' + u].fcm);

(async () => {
  /* a crew reply, end to end */
  const before = { createdBy: 'u1', siteId: 's1', sub: 'Clearwater Plumbing', site: '12 Elm', bookingId: 'bk1', q: [], resp: null };
  const event = { params: { token: 'pk' }, data: { before: { exists: true, data: () => before }, after: { exists: true, data: () => Object.assign({}, before, { resp: { status: 'confirmed', t: 2 } }) } } };
  let w = world(users(), { [A]: GONE });
  let r = await P.packetReply(w.db, w.admin, event);
  assert.deepStrictEqual([r.sent, r.failed], [2, 1], 'the other phones still get it');
  assert.deepStrictEqual([keys(w, 'u1'), keys(w, 'u2')], [[B], [C]], 'the dead phone comes off its account, and only that one');
  assert.deepStrictEqual(w.updates, ['users/u1'], 'an account with no dead phone is not written');
  assert.strictEqual(w.docs['users/u1'].name, 'Dean');
  await P.packetReply(w.db, w.admin, event);
  assert.ok(!w.sent[1].tokens.includes(A), 'the next push does not go to it');

  /* an invoice approval takes the same way */
  w = world(users(), { [C]: GONE });
  const inv = (status) => ({ exists: true, data: () => ({ data: { id: 'i1', no: 'INV-1', status, total: 5 } }) });
  await P.moneyWrite(w.db, w.admin, 'inv', { params: { siteId: 's1' }, data: { before: inv('sent'), after: inv('approved') } });
  assert.deepStrictEqual([keys(w, 'u1'), keys(w, 'u2')], [[A, B], []]);

  /* any other failure leaves the phone alone */
  for (const code of ['messaging/server-unavailable', 'messaging/third-party-auth-error', 'messaging/invalid-argument', 'messaging/quota-exceeded']) {
    w = world(users(), { [A]: code });
    await P.packetReply(w.db, w.admin, event);
    assert.deepStrictEqual([keys(w, 'u1').length, w.updates.length], [2, 0], code + ' does not remove a phone');
  }
  /* removing it can fail: the push still counts as sent */
  w = world(users(), { [A]: GONE }, { noReadAfterSend: true });
  const warn = console.warn; let said = 0; console.warn = () => { said++; };
  r = await P.packetReply(w.db, w.admin, event); console.warn = warn;
  assert.deepStrictEqual([r.sent, r.failed, said], [2, 1, 2], 'a failed clean-up is logged and never fails the push');
  /* an account deleted meanwhile is not made again */
  w = world(users(), { [A]: GONE }); delete w.docs['users/u1'];
  await P.sendPush(w.admin, [A], { key: 'k', title: 't', body: 'b' }, { db: w.db, uids: ['u1'] });
  assert.ok(!w.docs['users/u1']);

  /* Send a test */
  const test = async (b, answer) => { w = world(users(), answer || {}); return P.testPush(w.db, w.admin, 'u2', b, async (ms) => { w.waited.push(ms, w.sent.length); }); };
  assert.deepStrictEqual(await test({ token: B, wait: true }), { ok: true, sent: 1, failed: 0 });
  assert.deepStrictEqual(w.waited, [P.TEST_WAIT_MS, 0], 'it waits first, then sends');
  assert.ok(P.TEST_WAIT_MS >= 6000 && P.TEST_WAIT_MS <= 10000, 'time to lock the phone, well inside the 60 seconds a request may take');
  assert.ok(keys(w, 'u2').includes(B), 'the phone that asked is on the account');
  assert.deepStrictEqual(w.sent[0].tokens, [B], 'only that phone gets it');
  await test({ token: B });
  assert.deepStrictEqual([w.waited.length, w.sent.length], [0, 1], 'an app from before that asks for no wait gets it at once');
  await test({ token: B, wait: 'yes' }); assert.strictEqual(w.waited.length, 0);
  assert.deepStrictEqual(await test({ token: B, wait: true }, { [B]: GONE }), { ok: true, sent: 0, failed: 1 }, 'the app is told it did not arrive');
  assert.deepStrictEqual(keys(w, 'u2'), [C], 'and the dead phone is off the account');
  for (const b of [null, {}, { token: 'short', wait: true }]) { assert.strictEqual((await test(b)).reason, 'no-token'); assert.deepStrictEqual([w.sent.length, w.waited.length], [0, 0]); }

  const IDX = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.ok(/exports\.notifyTest = onRequest\([\s\S]{0,160}requireUser\(req, res\); if \(!user\) return;\n {2}res\.json\(\{ result: await push\.testPush\(db, admin, user\.uid, body\(req\)\) \}\);/.test(IDX), 'notifyTest runs testPush for the signed-in account');
  assert.ok(!/sendPush\((?![^\n]*\{ db, uids \}\))/.test(IDX), 'every push from index.js says whose phones it goes to');
  console.log('pushDead: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
