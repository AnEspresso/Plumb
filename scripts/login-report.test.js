#!/usr/bin/env node
/* Proves scripts/login-report.js prints counts only (no id, name, email, phone,
   address) and that the sealed report opens with the private key. No network. */
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { plain, build, companyChecks, summary, readKey, seal } = require('./login-report.js');

const UID_A = 'uidAlpha' + 'x'.repeat(20), UID_B = 'uidBravo' + 'y'.repeat(20), UID_C = 'uidCharlie' + 'z'.repeat(18);
const FORBIDDEN = [UID_A, UID_B, UID_C, 'Aunt Jo', 'jo.family@example.com', '+15555550100', '7 Cottage Ln', 'siteOne', 'orgOne', 'Cottage Co'];

const users = [
  { id: UID_A, data: plain({ name: { stringValue: 'Aunt Jo' }, email: { stringValue: 'jo.family@example.com' }, createdAt: { integerValue: '1720000000000' } }) },
  { id: UID_B, data: plain({ name: { stringValue: 'Builder Bee' } }) }
];
const sites = [{ id: 'siteOne', data: plain({
  mode: { stringValue: 'live' },
  members: { mapValue: { fields: { [UID_A]: { stringValue: 'homeowner' }, [UID_B]: { stringValue: 'builder' } } } },
  memberUids: { arrayValue: { values: [{ stringValue: UID_A }, { stringValue: UID_B }] } },
  meta: { mapValue: { fields: { name: { stringValue: '7 Cottage Ln' }, org: { stringValue: 'orgOne' },
    memberInfo: { mapValue: { fields: { [UID_B]: { mapValue: { fields: { rpRole: { stringValue: 'owner' } } } } } } } } } }
}) }];
const orgs = [{ id: 'orgOne', data: { name: 'Cottage Co', owner: UID_B, members: { [UID_B]: 'builder' } } }];
const auth = [{ localId: UID_C, phoneNumber: '+15555550100', createdAt: '1700000000000', lastLoginAt: '1710000000000' }];

const r = build(users, sites, orgs, auth);
assert.strictEqual(r.logins.length, 3);
const a = r.logins.find(function (x) { return x.uid === UID_A; });
assert.strictEqual(a.houses.length, 1); assert.strictEqual(a.houses[0].role, 'homeowner'); assert.strictEqual(a.houses[0].label, '7 Cottage Ln');
const b = r.logins.find(function (x) { return x.uid === UID_B; });
assert.strictEqual(b.houses[0].owner, true); assert.strictEqual(b.companies[0].owner, true);
const c = r.logins.find(function (x) { return x.uid === UID_C; });
assert.strictEqual(c.inAuth, true); assert.strictEqual(c.houses.length, 0); assert.strictEqual(c.lastSignIn, '2024-03-09');

/* companies whose owner looks wrong */
assert.deepStrictEqual(r.companyChecks, []);
const house = (id, org, members, info, deleted) => ({ id, data: { members, meta: { org, memberInfo: info, deleted } } });
const pm = { name: 'P', rpRole: 'pm' }, own = { rpRole: 'owner' };
const two = { [UID_B]: 'builder', [UID_C]: 'builder', [UID_A]: 'client' };
const cs = companyChecks([
  house('h1', 'bad', two, { [UID_B]: own, [UID_C]: pm }), house('h2', 'bad', two, { [UID_C]: pm }),   /* h2: a builder with no entry is its owner */
  house('h3', 'good', two, { [UID_B]: own, [UID_C]: pm }), house('h4', 'co', two, { [UID_B]: own, [UID_C]: own }),
  house('h5', 'gone', two, { [UID_B]: own, [UID_C]: pm }, true)
], [
  { id: 'bad', data: { owner: UID_C, members: two } }, { id: 'good', data: { owner: UID_B } }, { id: 'co', data: { owner: UID_C } },
  { id: 'old', data: { members: two } }, { id: 'stray', data: { owner: UID_C } }, { id: 'new', data: { owner: UID_B } }
]);
assert.deepStrictEqual(cs.map(function (c) { return c.company + ':' + c.why; }), ['bad:wrong-owner', 'old:no-owner', 'stray:stray']);
assert.deepStrictEqual(cs[0].shouldBe, [UID_B]); assert.deepStrictEqual(cs[0].houses, ['h1', 'h2']);
r.companyChecks = cs;
assert.ok(/with a teammate as the owner: 1, with no owner: 1, started by a teammate and unused: 1/.test(summary(r, 'ok')));

for (const st of ['ok', 'HTTP 403']) {
  const s = summary(r, st);
  FORBIDDEN.forEach(function (f) { assert.ok(s.indexOf(f) < 0, 'summary leaks ' + f); });
  assert.ok(/Logins found: 3/.test(s));
}

const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const pubB64 = Buffer.from(kp.publicKey.export({ type: 'spki', format: 'pem' })).toString('base64');
const sealed = seal(r, readKey(pubB64));
FORBIDDEN.forEach(function (f) { assert.ok(sealed.indexOf(f) < 0, 'sealed text leaks ' + f); });
const o = JSON.parse(sealed);
const k = crypto.privateDecrypt({ key: kp.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(o.k, 'base64'));
const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(o.iv, 'base64')); d.setAuthTag(Buffer.from(o.tag, 'base64'));
const back = JSON.parse(Buffer.concat([d.update(Buffer.from(o.ct, 'base64')), d.final()]).toString('utf8'));
assert.strictEqual(back.logins.length, 3);

assert.throws(function () { readKey(''); });
const small = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
assert.throws(function () { readKey(Buffer.from(small.publicKey.export({ type: 'spki', format: 'pem' })).toString('base64')); });

console.log('login-report: counts-only log and sealed report OK');
