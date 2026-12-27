'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { applyClaimToSite, crewSlotClash, claimWins, inviterOk, isOwnerOn, isMoneyBuilderOn, isHomeownerOn } = require('./lib/claimStamp');

/* the text of stampClaim: who may join is checked in the same transaction that writes it */
const stampSrc = () => fs.readFileSync(path.join(__dirname, 'lib', 'claimStamp.js'), 'utf8').split('async function stampClaim(')[1].split('\nmodule.exports')[0];

const client = applyClaimToSite(
  { members: { b1: 'builder' }, memberUids: ['b1'], meta: { invites: [{ code: 'AB', role: 'client', status: 'open' }] } },
  { code: 'AB', role: 'client', siteId: 'p1' },
  'ho1',
  { name: 'Pat', email: 'pat@example.com' }
);
assert.strictEqual(client.members.ho1, 'client');
assert.ok(client.memberUids.indexOf('ho1') >= 0);
assert.strictEqual(client.members.b1, 'builder');
assert.strictEqual(client.meta.invites[0].status, 'joined');
/* 2.581.0: the stamp writes no email on the house record, for the joiner or anyone already on it */
assert.ok(!('email' in client.meta.memberInfo.ho1), 'the claim stamp writes no email for the person joining');
{
  const withOld = applyClaimToSite(
    { members: { b1: 'builder', c1: 'sub' }, meta: { memberInfo: { c1: { name: 'Crew', trade: 'tile', email: 'crew@example.com' } }, invites: [{ code: 'AE', role: 'client', status: 'open' }] } },
    { code: 'AE', role: 'client', siteId: 'p1' }, 'ho2', { name: 'Ana', email: 'ana@example.com' });
  assert.ok(Object.keys(withOld.meta.memberInfo).every((u) => !('email' in (withOld.meta.memberInfo[u] || {}))), 'no email for anyone in the stamp');
  assert.strictEqual(withOld.meta.memberInfo.c1.name, 'Crew', 'everything else on an entry stays');
  assert.ok(!/email/.test(JSON.stringify(withOld)), 'no email anywhere in what the stamp writes');
}

const noDowngrade = applyClaimToSite(
  { members: { b1: 'builder' }, meta: {} },
  { code: 'AB', role: 'client', siteId: 'p1' },
  'b1',
  {}
);
assert.strictEqual(noDowngrade, null);

const noUpgrade = applyClaimToSite(
  { members: { ho1: 'client' }, meta: {} },
  { code: 'TM', role: 'team', siteId: '' },
  'ho1',
  {}
);
assert.strictEqual(noUpgrade, null);

const crew = applyClaimToSite(
  { members: {}, meta: { invites: [{ code: 'CD', role: 'sub', status: 'open' }] } },
  { code: 'CD', role: 'sub', siteId: 'p1', trade: 'tile', name: 'Lee' },
  'c1',
  { name: 'Lee' }
);
assert.strictEqual(crew.members.c1, 'sub');
assert.strictEqual(crew.meta.memberInfo.c1.trade, 'tile');

/* A crew is booked under the roster name the builder chose. The rule
   crewOwnBk() matches booking.subName against memberInfo[uid].name, so the
   stamped name must be the roster name, never what the crew typed at signup
   or their email. The old test passed invite.name === claim.name, which is
   exactly how this slipped through. */
const roster = { code: 'CR', role: 'sub', siteId: 'p1', trade: 'plumb', name: 'Clearwater Plumbing' };
const crewSite = () => ({ members: { b1: 'builder' }, meta: { invites: [{ code: 'CR', role: 'sub', status: 'open' }] } });
for (const typed of ['Mike Chen', 'Clearwater Plumbing LLC', 'mike@gmail.com', 'clearwater plumbing', '']) {
  const got = applyClaimToSite(crewSite(), roster, 'c9', { name: typed, email: 'mike@gmail.com' });
  assert.strictEqual(got.meta.memberInfo.c9.name, 'Clearwater Plumbing',
    'crew who typed ' + JSON.stringify(typed) + ' must be stamped with the roster name');
}
/* A re-stamp of a crew already on the house keeps the roster name too. */
const restamp = applyClaimToSite(
  { members: { b1: 'builder', c9: 'sub' }, meta: { memberInfo: { c9: { name: 'Mike Chen', trade: 'plumb' } } } },
  roster, 'c9', { name: 'Mike Chen' });
assert.strictEqual(restamp.meta.memberInfo.c9.name, 'Clearwater Plumbing', 're-stamp heals a crew stamped with a typed name');
/* An old crew invite that carried no name still falls back to what the crew sent. */
const noRosterName = applyClaimToSite(crewSite(), { code: 'CR', role: 'sub', siteId: 'p1', trade: 'plumb' }, 'c9', { name: 'Lee' });
assert.strictEqual(noRosterName.meta.memberInfo.c9.name, 'Lee', 'crew invite without a roster name keeps the claim name');
/* Homeowner and team are unchanged: they are not matched against bookings. */
const ho = applyClaimToSite({ members: { b1: 'builder' }, meta: {} }, { code: 'HO', role: 'client', siteId: 'p1' }, 'h1', { name: 'Pat Smith' });
assert.strictEqual(ho.meta.memberInfo.h1.name, 'Pat Smith', 'homeowner keeps their own name');
const tm = applyClaimToSite({ members: {}, meta: {} }, { code: 'TM', role: 'team', siteId: '', name: '' }, 't1', { name: 'Sam Lee' });
assert.strictEqual(tm.meta.memberInfo.t1.name, 'Sam Lee', 'teammate keeps their own name');

/* N-2: one code, one person. Pinned here and in rulescheck.js: if either side
   starts letting a second person in on the same code, this fails. */
assert.strictEqual(claimWins('a', [{ id: 'a', at: 5 }]), true, 'the only claim wins');
assert.strictEqual(claimWins('b', [{ id: 'a', at: 5 }, { id: 'b', at: 9 }]), false, 'a second person on a used code is ignored');
assert.strictEqual(claimWins('a', [{ id: 'b', at: 9 }, { id: 'a', at: 5 }]), true, 'the earliest claim wins whatever the list order');
assert.strictEqual(claimWins('b', [{ id: 'a', at: 5 }, { id: 'b', at: 5 }]), false, 'a tie goes to one person only');
assert.strictEqual(claimWins('a', [{ id: 'a', at: 5 }, { id: 'b', at: 5 }]), true, 'a tie goes to one person only (the other one)');
assert.strictEqual(claimWins('c', [{ id: 'a', at: 5 }]), false, 'a claim not on the code never wins');
assert.strictEqual(claimWins('', [{ id: '', at: 1 }]), false, 'no uid never wins');
const fnSrc = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
const onClaim = fnSrc.split("exports.onInviteClaim")[1].split('exports.')[0];
assert.ok(/claimWins\(uid, claims\)/.test(onClaim) && onClaim.indexOf('claimWins') < onClaim.indexOf('stampClaim('),
  'onInviteClaim checks one-code-one-person before it stamps a house');
assert.ok(/dropPreview\(code\)/.test(onClaim), 'a used code drops its join-screen preview');
assert.ok(/exports\.onInviteClosed = onDocumentUpdated\('invites\/\{code\}'/.test(fnSrc), 'a revoked code drops its preview on the server');

const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
const claims = rules.split('match /claims/{claimUid}')[1].split('match /orgs/')[0];
assert.ok(claims.indexOf('claimUid == uid()') >= 0, 'claimer can read their claim');
assert.ok(claims.indexOf('createdBy == uid()') >= 0, 'builder who sent it can read claims');
assert.ok(!/allow read:\s*if signedIn\(\);\s*allow create/.test(claims), 'claims are not world-readable');
assert.ok(/getAfter\(inviteDoc\(\)\)\.data\.get\('claimed', false\) == true/.test(claims)
  && /get\(inviteDoc\(\)\)\.data\.get\('claimed', false\) != true/.test(claims),
  'N-2: a claim needs the code unused before and marked used in the same write');

/* #1 (pre-launch review): who may hand out access, re-checked at claim time. */
const HOUSE = () => ({
  members: { own: 'builder', pm: 'builder', pmMoney: 'builder', crewX: 'sub', ho: 'client' },
  memberUids: ['own', 'pm', 'pmMoney', 'crewX', 'ho'],
  meta: { memberInfo: { pm: { name: 'Pat', rpRole: 'pm' }, pmMoney: { name: 'Mo', rpRole: 'pm', gates: { moneyJob: true } },
    crewX: { name: 'Crew X', trade: 'plumb' }, ho: { name: 'Ana' } } },
});
assert.strictEqual(isOwnerOn(HOUSE(), 'own'), true, 'a builder with no roster entry is the owner');
assert.strictEqual(isOwnerOn(HOUSE(), 'pm'), false, 'a PM is not the owner');
assert.strictEqual(isOwnerOn({ members: { o2: 'builder' }, meta: { memberInfo: { o2: { rpRole: 'owner' } } } }, 'o2'), true, 'rpRole owner is the owner');
assert.strictEqual(isOwnerOn(HOUSE(), 'crewX'), false, 'a crew is never the owner');
assert.strictEqual(isMoneyBuilderOn(HOUSE(), 'pmMoney'), true);
assert.strictEqual(isMoneyBuilderOn(HOUSE(), 'pm'), false);
/* Legitimate invites still work. */
assert.strictEqual(inviterOk(HOUSE(), { role: 'client', siteId: 'h', createdBy: 'own' }), true, 'owner invites a homeowner');
assert.strictEqual(inviterOk(HOUSE(), { role: 'sub', siteId: 'h', createdBy: 'pmMoney' }), true, 'money builder invites a crew');
assert.strictEqual(inviterOk(HOUSE(), { role: 'team', createdBy: 'own' }), true, 'owner invites a teammate');
const legit = applyClaimToSite(HOUSE(), { code: 'TM1', role: 'team', createdBy: 'own', rpRole: 'pm', gates: { moneyJob: true } }, 'newPm', { name: 'New PM' });
assert.strictEqual(legit.members.newPm, 'builder');
assert.deepStrictEqual(legit.meta.memberInfo.newPm.gates, { moneyJob: true }, 'an owner hands out gates');
assert.strictEqual(legit.meta.memberInfo.newPm.rpRole, 'pm');
/* The exploit: crew X makes a team code (owner role, money gates) and claims it with a second account Y. */
const forged = { code: 'EVIL', role: 'team', createdBy: 'crewX', rpRole: 'owner', gates: { moneyJob: true, moneyCo: true } };
assert.strictEqual(inviterOk(HOUSE(), forged), false, 'a crew-made team code grants nothing on a house the crew does not own');
const leaked = applyClaimToSite(HOUSE(), forged, 'acctY', {});
assert.ok(!leaked.meta.memberInfo.acctY.rpRole && !leaked.meta.memberInfo.acctY.gates, 'even if stamped, a non-owner code carries no role or gates');
assert.strictEqual(inviterOk(HOUSE(), { role: 'client', siteId: 'h', createdBy: 'crewX' }), false, 'a crew cannot make a homeowner code');
assert.strictEqual(inviterOk(HOUSE(), { role: 'sub', siteId: 'h', createdBy: 'ho' }), false, 'a homeowner cannot make a crew code');
assert.strictEqual(inviterOk(HOUSE(), { role: 'client', siteId: 'h', createdBy: 'stranger' }), false, 'a stranger cannot make a code for a house they are not on');
assert.strictEqual(inviterOk(HOUSE(), { role: 'client', siteId: 'h', createdBy: 'pm' }), false, 'a builder without money cannot make a homeowner code');
assert.strictEqual(inviterOk(HOUSE(), { role: 'team', createdBy: 'pmMoney' }), false, 'only the owner makes team codes');
assert.strictEqual(inviterOk(HOUSE(), { role: 'client', siteId: 'h' }), false, 'a code with no creator grants nothing');
assert.strictEqual(inviterOk(HOUSE(), { role: 'builder', createdBy: 'own' }), false, 'unknown roles grant nothing');
const mbGrant = applyClaimToSite(HOUSE(), { code: 'C2', role: 'client', siteId: 'h', createdBy: 'pmMoney', rpRole: 'owner', gates: { moneyJob: true } }, 'ho2', {});
assert.ok(!mbGrant.meta.memberInfo.ho2.rpRole && !mbGrant.meta.memberInfo.ho2.gates, 'a money builder cannot hand out a role or gates');
/* The server runs the check before it stamps, on every house it would touch. */
{
  const src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8').split('exports.onInviteClaim')[1].split('exports.')[0];
  assert.ok(/inviterOk\(/.test(src) && src.indexOf('inviterOk(') < src.indexOf('stampClaim('), 'onInviteClaim re-checks the creator before stamping');
  assert.ok(/for \(const doc of allowed\)/.test(src), 'only allowed houses are stamped');
}

/* 2.515.0: a homeowner on the house cannot be stamped as crew. */
const hoSite = { members: { own: 'builder', ho: 'client' }, meta: { memberInfo: { ho: { name: 'Pat' } } } };
assert.strictEqual(isHomeownerOn(hoSite, 'ho'), true, 'a client on the house is the homeowner');
assert.strictEqual(isHomeownerOn(hoSite, 'own'), false, 'the owner is not the homeowner');
assert.strictEqual(isHomeownerOn({ members: { ho: { role: 'client' } } }, 'ho'), true, 'legacy {role} object');
assert.strictEqual(isHomeownerOn({ meta: { members: { ho: 'client' } } }, 'ho'), true, 'members may live on meta');
assert.strictEqual(isHomeownerOn(hoSite, 'stranger'), false, 'a stranger is not the homeowner');
assert.strictEqual(applyClaimToSite(hoSite, { code: 'CR', role: 'sub', siteId: 'h', name: 'Crew M', trade: 'plumb' }, 'ho', { name: 'Pat' }), null, 'a homeowner is not stamped as crew');
assert.strictEqual(hoSite.members.ho, 'client', 'the house is left as homeowner');
const stillHo = applyClaimToSite(hoSite, { code: 'HO2', role: 'client', siteId: 'h' }, 'ho', { name: 'Pat' });
assert.strictEqual(stillHo && stillHo.members.ho, 'client', 'a homeowner code still works');
const newCrew = applyClaimToSite(hoSite, { code: 'CR', role: 'sub', siteId: 'h', name: 'Crew M' }, 'cNew', {});
assert.strictEqual(newCrew.members.cNew, 'sub', 'a new crew still joins');
{
  const src = stampSrc();
  assert.ok(/isHomeownerOn\(/.test(src) && src.indexOf('isHomeownerOn(') < src.indexOf('applyClaimToSite('),
    'the stamp refuses a homeowner before stamping as crew');
}
/* One login is one crew on a house (Beaumont, 2.509.0). Crew A is on the house
   under its own roster row; A redeems crew M's code. M's slot and name stay as
   they were, and A keeps its own name and trade. */
{
  const BEAU = () => ({
    members: { own: 'builder', cA: 'sub', ho: 'client' },
    meta: {
      memberInfo: { own: { rpRole: 'owner' }, cA: { name: 'Crew A', trade: 'appl', email: 'a@example.com' }, ho: { name: 'Home' } },
      subs: [{ id: 's1', name: 'Crew A' }, { id: 's2', name: 'Crew M' }],
      invites: [
        { code: 'PB-A', role: 'sub', subId: 's1', name: 'Crew A', trade: 'appl', status: 'joined', uid: 'cA' },
        { code: 'PB-M', role: 'sub', subId: 's2', name: 'Crew M', trade: 'appl', status: 'open' },
      ],
    },
  });
  const codeM = { code: 'PB-M', role: 'sub', siteId: 'h', subId: 's2', name: 'Crew M', trade: 'appl', createdBy: 'own' };
  const site = BEAU();
  const before = JSON.stringify(site);
  assert.strictEqual(crewSlotClash(site, 'cA', codeM), true, 'a crew on the house under another slot clashes');
  assert.strictEqual(applyClaimToSite(site, codeM, 'cA', { name: 'Crew A' }), null, 'another crew\'s code does not re-stamp a crew already on the house');
  assert.strictEqual(JSON.stringify(site), before, 'the house is left exactly as it was');
  /* The same crew's own slot still goes through (new phone, re-sent code). */
  const codeA2 = { code: 'PB-A2', role: 'sub', siteId: 'h', subId: 's1', name: 'Crew A', trade: 'appl', createdBy: 'own' };
  assert.strictEqual(crewSlotClash(BEAU(), 'cA', codeA2), false);
  const again = applyClaimToSite(BEAU(), codeA2, 'cA', {});
  assert.strictEqual(again.meta.memberInfo.cA.name, 'Crew A');
  assert.strictEqual(again.meta.memberInfo.cA.subId, 's1', 'a crew stamp records its roster slot');
  /* The real crew M (a new account) still joins M's slot. */
  const realM = applyClaimToSite(BEAU(), codeM, 'cM', { name: 'Mo' });
  assert.strictEqual(realM.members.cM, 'sub');
  assert.strictEqual(realM.meta.memberInfo.cM.name, 'Crew M');
  assert.strictEqual(realM.meta.memberInfo.cA.name, 'Crew A', 'the other crew is untouched');
  assert.strictEqual(realM.meta.invites[1].uid, 'cM');
  /* A stamped slot is the authority once there is one. */
  const stamped = BEAU(); stamped.meta.memberInfo.cA.subId = 's1'; stamped.meta.invites = [];
  assert.strictEqual(applyClaimToSite(stamped, codeM, 'cA', {}), null, 'stamped slot s1 refuses slot s2');
  /* Old codes with no subId fall back to the roster name on the invite list. */
  const old = BEAU(); old.meta.invites.forEach(function (i) { delete i.subId; });
  const oldM = Object.assign({}, codeM); delete oldM.subId;
  assert.strictEqual(applyClaimToSite(old, oldM, 'cA', {}), null, 'old codes: another roster name refuses');
  /* No slot on record: the roster-name heal still works (see the re-stamp test above). */
  const bare = { members: { cA: 'sub' }, meta: { memberInfo: { cA: { name: 'typed name' } } } };
  assert.strictEqual(crewSlotClash(bare, 'cA', codeM), false, 'a crew with no slot on record is not refused');
  /* Only crew codes on a crew are checked. */
  assert.strictEqual(crewSlotClash(BEAU(), 'ho', codeM), false);
  assert.strictEqual(crewSlotClash(BEAU(), 'cA', Object.assign({}, codeM, { role: 'client' })), false);
  /* The server skips (and logs) a clashing claim before it stamps. */
  const src = stampSrc();
  assert.ok(src.indexOf('crewSlotClash(') >= 0 && src.indexOf('crewSlotClash(') < src.indexOf('applyClaimToSite('), 'the stamp checks the crew slot before stamping');
}

/* The stamp as the server writes it (stampClaim), on a small stand-in for Firestore: a merge write, and a transaction that is
   run again when the house changed between its read and its write. */
function fakeDb(house, between) {
  const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const merge = (t, d) => { Object.keys(d).forEach((k) => { if (isMap(d[k]) && isMap(t[k])) merge(t[k], d[k]); else t[k] = copy(d[k]); }); return t; };
  const ref = { id: 'p1' };
  const db = { house: house && copy(house), v: 0, runs: 0, writes: [],
    edit(fn) { fn(db.house); db.v++; },
    async runTransaction(fn) {
      for (let i = 0; i < 5; i++) {
        db.runs++;
        const at = db.v; let put = null;
        const out = await fn({
          get: async (r) => { assert.strictEqual(r, ref); const d = db.house && copy(db.house); return { exists: !!d, data: () => d }; },
          set: (r, d, o) => { assert.strictEqual(r, ref); assert.deepStrictEqual(o, { merge: true }, 'the stamp is a merge'); put = d; },
        });
        if (between && i === 0) between(db);
        if (db.v !== at) continue;
        if (put) { db.writes.push(copy(put)); merge(db.house, put); db.v++; }
        return out;
      }
      throw new Error('too much contention');
    } };
  return { db, ref };
}
/* every path a write sets, as dotted text; a list is one value */
function paths(d, pre) {
  return Object.keys(d).reduce((out, k) => out.concat(d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) ? paths(d[k], (pre || '') + k + '.') : [(pre || '') + k]), []);
}
const LIVE = () => ({ mode: 'live', updatedAt: 5, updatedBy: 'dev_office', updatedByUid: 'own', members: { own: 'builder', pm: 'builder' }, memberUids: ['pm', 'own'],
  meta: { street: '7 Pilot Ln', stageDone: { framing: true }, members: { own: 'builder', pm: 'builder' }, memberInfo: { own: { name: 'Dean', rpRole: 'owner' }, pm: { name: 'Pat', rpRole: 'pm' } } } });
const stampTests = (async () => {
  const { stampClaim } = require('./lib/claimStamp');
  assert.strictEqual(typeof stampClaim, 'function', 'the server stamps a house through stampClaim');
  const CASES = [
    ['sub', { code: 'CR', role: 'sub', siteId: 'p1', subId: 's1', trade: 'plumb', name: 'Clearwater Plumbing', createdBy: 'own' }, 'c1', { name: 'Mike' }, { name: 'Clearwater Plumbing', trade: 'plumb', subId: 's1' }],
    ['client', { code: 'HO', role: 'client', siteId: 'p1', createdBy: 'own' }, 'h1', { name: 'Ana Ruiz' }, { name: 'Ana Ruiz', trade: '' }],
    ['builder', { code: 'TM', role: 'team', createdBy: 'own', rpRole: 'pm' }, 't1', { name: 'Kim' }, { name: 'Kim', trade: '', rpRole: 'pm' }],
  ];
  for (const [role, invite, uid, claim, info] of CASES) {
    const { db, ref } = fakeDb(LIVE());
    const out = await stampClaim(db, ref, invite, uid, claim);
    assert.deepStrictEqual(out, { stamped: true }, role);
    const w = db.writes[0];
    assert.strictEqual(db.writes.length, 1);
    assert.strictEqual(w.updatedBy, 'server', role + ': the save is marked as the server\'s, not the device that saved last');
    assert.strictEqual(w.updatedByUid, '', role + ': and as nobody\'s account');
    assert.ok(w.updatedAt > 5);
    const extra = paths(w).filter((p) => !(['updatedAt', 'updatedBy', 'updatedByUid', 'memberUids', 'members.' + uid, 'meta.members.' + uid].includes(p) || p.startsWith('meta.memberInfo.' + uid + '.')));
    assert.deepStrictEqual(extra, [], role + ': only this person\'s own entries are written');
    assert.strictEqual(db.house.members[uid], role);
    assert.strictEqual(db.house.meta.members[uid], role);
    assert.deepStrictEqual(db.house.memberUids, ['pm', 'own', uid], role + ': the list keeps its order and gains one person');
    assert.deepStrictEqual(db.house.meta.memberInfo[uid], info);
    assert.deepStrictEqual(db.house.meta.memberInfo.pm, { name: 'Pat', rpRole: 'pm' }, role + ': everyone else is as they were');
  }
  const [, crewCode, , crewClaim] = CASES[0];
  /* a house edit made between the stamp's read and its write stays, and so does a person who joined then */
  {
    const { db, ref } = fakeDb(LIVE(), (d) => d.edit((h) => { h.meta.stageDone.drywall = true; h.meta.street = '9 Pilot Ln'; delete h.meta.stageDone.framing;
      h.members.h9 = 'client'; h.meta.members.h9 = 'client'; h.meta.memberInfo.h9 = { name: 'Lee' }; h.memberUids.push('h9'); }));
    await stampClaim(db, ref, crewCode, 'c1', crewClaim);
    assert.strictEqual(db.runs, 2, 'the stamp reads the house again when it changed');
    assert.strictEqual(db.house.meta.street, '9 Pilot Ln', 'a house edit made between the read and the write stays');
    assert.deepStrictEqual(db.house.meta.stageDone, { drywall: true }, 'a cleared entry stays cleared');
    assert.deepStrictEqual(db.house.memberUids, ['pm', 'own', 'h9', 'c1'], 'two people who join at once are both on the list');
    assert.strictEqual(db.house.members.h9, 'client');
  }
  /* who may join is decided on the house as it is when it is written */
  {
    const { db, ref } = fakeDb(LIVE(), (d) => d.edit((h) => { delete h.members.own; delete h.meta.members.own; h.memberUids = ['pm']; }));
    assert.deepStrictEqual(await stampClaim(db, ref, crewCode, 'c1', crewClaim), { skip: 'creator' }, 'the person who made the code left the house meanwhile');
    assert.strictEqual(db.writes.length, 0);
  }
  {
    const { db, ref } = fakeDb(Object.assign(LIVE(), { members: { own: 'builder', c1: 'client' } }));
    assert.deepStrictEqual(await stampClaim(db, ref, crewCode, 'c1', crewClaim), { skip: 'homeowner' });
    assert.strictEqual(db.writes.length, 0);
  }
  {
    const h = LIVE(); h.members.c1 = 'sub'; h.meta.memberInfo.c1 = { name: 'Crew A', subId: 's9' };
    const { db, ref } = fakeDb(h);
    assert.deepStrictEqual(await stampClaim(db, ref, crewCode, 'c1', crewClaim), { skip: 'crewSlot' });
    assert.strictEqual(db.writes.length, 0);
  }
  {
    const { db, ref } = fakeDb(null);
    assert.deepStrictEqual(await stampClaim(db, ref, crewCode, 'c1', crewClaim), { skip: 'gone' });
  }
  /* an older house with no list inside meta gets the whole list there, never just the new person */
  {
    const h = LIVE(); delete h.meta.members; delete h.memberUids; const { db, ref } = fakeDb(h);
    await stampClaim(db, ref, crewCode, 'c1', crewClaim);
    assert.deepStrictEqual(db.house.meta.members, { own: 'builder', pm: 'builder', c1: 'sub' });
    assert.deepStrictEqual(db.house.memberUids.slice().sort(), ['c1', 'own', 'pm']);
  }
  /* onInviteClaim writes a house only this way */
  const src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8').split('exports.onInviteClaim')[1].split('exports.')[0];
  assert.ok(/await stampClaim\(db, doc\.ref, invite, uid, claim\)/.test(src) && !/doc\.ref\.(set|update)\(/.test(src), 'onInviteClaim stamps through stampClaim only');
})();

stampTests.then(() => console.log('claimStamp ok'), (e) => { console.error(e); process.exit(1); });
