'use strict';
/* Billing PR 2b (Peter, Dec 13 2026: "Extra-account blocks"): the server side of the four blocks he chose.
   A (with PR 2): free houses counted per login. B: confirmed email, with Gmail dots and +tags as one address.
   C: one free house per confirmed phone number. D: look-alike flags (same phone/browser, same street at another
   company, the same homeowner on another company's free house) for Peter's review: a flag never locks anything.
   Only one-way hashes of an email, phone, device or street are kept (billingKeys, server only).
   settings/billing: requirePhone (no free house without a confirmed phone) and emailBeforeInvite (a free house's
   invites wait for a confirmed email) are off unless Peter turns them on, because the app's own words for both
   come from Agency first. Plain node, in-memory Firestore. */
const assert = require('assert');
const B = require('./lib/billing');
const memQuery = require('./memQuery');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p) });
  return { docs, log, doc: (p) => ref(p), collection: memQuery(docs, snap, ref),
    runTransaction: async (fn) => {
      const writes = []; let wrote = false;
      const tx = {
        get: async (r) => { if (wrote) throw new Error('read after write in a transaction: ' + r.path); return r.where ? r.get() : snap(r.path); },
        set: (r, v, o) => { wrote = true; writes.push(['set', r.path, v, o]); return tx; },
        update: (r, v) => { wrote = true; writes.push(['update', r.path, v]); return tx; },
        create: (r, v) => { wrote = true; writes.push(['create', r.path, v]); return tx; } };
      const out = await fn(tx);
      for (const [k, p, v, o] of writes) {
        if (k === 'create' && docs.has(p)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
        if (k === 'update' && !docs.has(p)) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
        const merge = k === 'update' || (o && o.merge);
        docs.set(p, merge ? Object.assign({}, docs.get(p) || {}, JSON.parse(JSON.stringify(v))) : JSON.parse(JSON.stringify(v)));
        log.push([k, p]);
      }
      return out;
    } };
}
const house = (members, meta, extra) => Object.assign({ mode: 'live', members, memberUids: Object.keys(members), meta: Object.assign({ t: 1 }, meta || {}) }, extra || {});
const ORG = (members) => ({ owner: Object.keys(members)[0], members });
const NOW = Date.parse('2027-03-01T12:00:00Z');
const DAY = 864e5;
const ids = {
  uA: { email: 'pat.builder@gmail.com', emailVerified: true, phone: '+12485550101' },
  uB: { email: 'patbuilder+two@gmail.com', emailVerified: true, phone: '+12485550199' },   /* the same Gmail */
  uC: { email: 'casey@example.com', emailVerified: false, phone: '+12485550101' },        /* uA's phone */
  uD: { email: 'dana@example.com', emailVerified: true, phone: null },
  uE: { email: 'erin@example.com', emailVerified: true, phone: '+13135550123' },
  uF: { email: 'frank@example.com', emailVerified: true, phone: '+13135550188' } };
const identityOf = async (uid) => ids[uid] || null;
const run = (db, id, authId, settings) => B.onHouseCreated(db, id, db.docs.get('sites/' + id),
  { now: NOW, authId, identityOf, settings: Object.assign({ mode: 'live' }, settings || {}) });
const flags = (db) => [...db.docs.keys()].filter((p) => p.startsWith('billingFlags/')).map((p) => db.docs.get(p));
const keysKept = (db) => [...db.docs.keys()].filter((p) => p.startsWith('billingKeys/'));

(async () => {
  /* ---------- one address however Gmail spells it ---------- */
  assert.strictEqual(B.normEmail(' Pat.Builder@Gmail.com '), 'patbuilder@gmail.com');
  assert.strictEqual(B.normEmail('patbuilder+houses@googlemail.com'), 'patbuilder@gmail.com');
  assert.strictEqual(B.normEmail('pat.builder+x@example.com'), 'pat.builder@example.com', 'dots count outside Gmail; +tags never do');
  assert.strictEqual(B.normEmail('not-an-email'), null);
  assert.strictEqual(B.normEmail(null), null);
  /* ---------- one street however it is typed ---------- */
  assert.strictEqual(B.normStreet('1466 Halstead Park Drive.'), B.normStreet('1466  halstead park dr'));
  assert.strictEqual(B.normStreet('92 Maple Court'), B.normStreet('92 MAPLE CT'));
  assert.strictEqual(B.normStreet('500 North Main Street'), B.normStreet('500 N Main St'));
  assert.notStrictEqual(B.normStreet('92 Maple Ct'), B.normStreet('94 Maple Ct'), 'the house number counts');
  assert.strictEqual(B.normStreet('Lake house'), null, 'no house number: too vague to match');
  assert.strictEqual(B.normStreet(''), null);
  /* ---------- only hashes are kept ---------- */
  assert.match(B.keyOf('email', 'patbuilder@gmail.com'), /^[0-9a-f]{64}$/);
  assert.notStrictEqual(B.keyOf('email', 'x'), B.keyOf('phone', 'x'), 'each kind hashes apart');

  /* ---------- B: a second login on the same Gmail gets no free house ---------- */
  {
    const db = mem({ 'sites/h1': house({ uA: 'builder' }), 'sites/h2': house({ uB: 'builder' }) });
    const r1 = await run(db, 'h1', 'uA');
    assert.strictEqual(r1.free, true);
    const r2 = await run(db, 'h2', 'uB');
    assert.deepStrictEqual([r2.free, r2.open], [false, false]);
    assert.ok(r2.reasons.indexOf('email-used') >= 0, 'says why: ' + r2.reasons);
    assert.ok(db.docs.get('billingHouses/h2').reasons.indexOf('email-used') >= 0, 'the reason is kept for Peter');
    const raw = JSON.stringify([...db.docs.entries()]);
    assert.ok(raw.indexOf('gmail') < 0 && raw.indexOf('2485550') < 0, 'no email or phone number stored readable');
  }
  /* ---------- C: one free house per confirmed phone number ---------- */
  {
    const db = mem({ 'sites/h1': house({ uA: 'builder' }), 'sites/h2': house({ uC: 'builder' }) });
    await run(db, 'h1', 'uA');
    const r2 = await run(db, 'h2', 'uC');
    assert.deepStrictEqual([r2.free, r2.open], [false, false], 'a new email on the same phone');
    assert.ok(r2.reasons.indexOf('phone-used') >= 0);
  }
  {
    const db = mem({ 'sites/h1': house({ uD: 'builder' }) });
    const off = await run(db, 'h1', 'uD');
    assert.strictEqual(off.free, true, 'requirePhone off (today): no phone still gets the free house');
    const db2 = mem({ 'sites/h1': house({ uD: 'builder' }) });
    const on = await run(db2, 'h1', 'uD', { requirePhone: true });
    assert.deepStrictEqual([on.free, on.open], [false, false], 'requirePhone on: no free house without a confirmed phone');
    assert.ok(on.reasons.indexOf('needs-phone') >= 0);
    const db3 = mem({ 'sites/h1': house({ uE: 'builder' }) });
    assert.strictEqual((await run(db3, 'h1', 'uE', { requirePhone: true })).free, true, 'with a phone it is free');
  }
  {
    /* identity lookup failed: the login and company checks still hold; nothing is guessed */
    const db = mem({ 'sites/h1': house({ uZ: 'builder' }) });
    const r = await B.onHouseCreated(db, 'h1', db.docs.get('sites/h1'), { now: NOW, authId: 'uZ', identityOf: async () => { throw new Error('auth down'); }, settings: { mode: 'live' } });
    assert.strictEqual(r.free, true);
    assert.strictEqual(keysKept(db).length, 0);
  }

  /* ---------- B gate: a free house waits for a confirmed email before its invites (when Peter turns it on) ---------- */
  {
    const db = mem({ 'sites/h1': house({ uA: 'builder' }) });
    await run(db, 'h1', 'uA');
    assert.deepStrictEqual(db.docs.get('sites/h1').bill, { org: null, open: true }, 'setting off: the house is stamped as before');
    const db2 = mem({ 'sites/h1': house({ uE: 'builder' }), 'sites/h2': house({ uE: 'builder' }) });
    await run(db2, 'h1', 'uE', { emailBeforeInvite: true });
    assert.deepStrictEqual(db2.docs.get('sites/h1').bill, { org: null, open: true, needEmail: true }, 'the free house needs a confirmed email to invite');
    await run(db2, 'h2', 'uE', { emailBeforeInvite: true });
    assert.deepStrictEqual(db2.docs.get('sites/h2').bill, { org: null, open: false }, 'a paid house is not held for email');
  }

  /* ---------- D: look-alike flags, never locks ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uE: 'builder' }), 'orgs/o2': ORG({ uF: 'builder' }),
      'sites/h1': house({ uE: 'builder' }, { org: 'o1', street: '92 Maple Court' }, { updatedBy: 'dev_phone1' }),
      'sites/h2': house({ uF: 'builder' }, { org: 'o2', street: '92 maple ct' }, { updatedBy: 'dev_phone1' }),
      'sites/h3': house({ uE: 'builder' }, { org: 'o1', street: '92 Maple Ct' }, { updatedBy: 'dev_phone1' }) });
    await run(db, 'h1', 'uE');
    const r2 = await run(db, 'h2', 'uF');
    assert.deepStrictEqual([r2.free, r2.open], [true, true], 'a flag changes nothing on the house');
    const f = flags(db).filter((x) => x.siteId === 'h2').map((x) => x.kind).sort();
    assert.deepStrictEqual(f, ['device', 'street'], 'same browser and same street at another company');
    const one = flags(db).find((x) => x.kind === 'street');
    assert.strictEqual(one.matchTarget, 'org:o1'); assert.strictEqual(one.matchSite, 'h1');
    assert.strictEqual(one.status, 'open'); assert.strictEqual(one.graceEnds, NOW + 14 * DAY, '14 days before anything could lock');
    assert.ok(JSON.stringify(flags(db)).toLowerCase().indexOf('maple') < 0, 'a flag holds no street');
    await run(db, 'h3', 'uE');
    assert.strictEqual(flags(db).filter((x) => x.siteId === 'h3').length, 0, 'the same company re-using its own street or browser is no flag');
    const n = flags(db).length;
    await run(db, 'h2', 'uF');
    assert.strictEqual(flags(db).length, n, 'a retried trigger adds no flag');
  }
  {
    /* Agency's 14-day note (Dec 13) shows on the flagged house from bill.flagUntil: the date alone, never what matched or whose */
    const db = mem({ 'orgs/o1': ORG({ uE: 'builder' }), 'orgs/o2': ORG({ uF: 'builder' }),
      'sites/h1': house({ uE: 'builder' }, { org: 'o1', street: '92 Maple Court' }, { updatedBy: 'dev_phone1' }),
      'sites/h2': house({ uF: 'builder' }, { org: 'o2', street: '92 maple ct' }, { updatedBy: 'dev_phone1' }) });
    await run(db, 'h1', 'uE'); await run(db, 'h2', 'uF');
    assert.strictEqual(db.docs.get('sites/h1').bill.flagUntil, undefined, 'an unflagged house has no note');
    const bill = db.docs.get('sites/h2').bill;
    assert.strictEqual(bill.flagUntil, NOW + 14 * DAY, 'the flagged house carries the end of its 14 days');
    assert.deepStrictEqual(Object.keys(bill).sort(), ['flagUntil', 'open', 'org'], 'and nothing about the match');
    const c = mem({ 'orgs/o1': ORG({ uE: 'builder' }), 'orgs/o2': ORG({ uF: 'builder' }),
      'sites/h1': house({ uE: 'builder' }, { org: 'o1', street: '92 Maple Court' }),
      'sites/h2': house({ uF: 'builder' }, { org: 'o2', street: '92 maple ct' }) });
    await run(c, 'h1', 'uE', { mode: 'count' }); await run(c, 'h2', 'uF', { mode: 'count' });
    assert.strictEqual(c.docs.get('sites/h2').bill, undefined, 'count mode flags for Peter only; the builder sees nothing');
  }
  {
    /* count mode keeps keys and flags too (for the time-to-house-two numbers and Peter's review), off keeps nothing */
    const db = mem({ 'sites/h1': house({ uE: 'builder' }, { street: '7 Elm St' }) });
    await run(db, 'h1', 'uE', { mode: 'count' });
    assert.ok(keysKept(db).length >= 3);
    const db2 = mem({ 'sites/h1': house({ uE: 'builder' }, { street: '7 Elm St' }) });
    await B.onHouseCreated(db2, 'h1', db2.docs.get('sites/h1'), { now: NOW, authId: 'uE', identityOf, settings: { mode: 'off' } });
    assert.strictEqual(db2.log.length, 0);
  }

  /* ---------- D: the same homeowner on another company's free house ---------- */
  {
    const db = mem({ 'orgs/o1': ORG({ uE: 'builder' }), 'orgs/o2': ORG({ uF: 'builder' }),
      'sites/h1': house({ uE: 'builder' }, { org: 'o1' }), 'sites/h2': house({ uF: 'builder' }, { org: 'o2' }),
      'sites/h3': house({ uE: 'builder' }, { org: 'o1' }) });
    await run(db, 'h1', 'uE'); await run(db, 'h2', 'uF'); await run(db, 'h3', 'uE');
    const join = (id, uid) => { const b = db.docs.get('sites/' + id); const a = JSON.parse(JSON.stringify(b)); a.members[uid] = 'client'; db.docs.set('sites/' + id, a);
      return B.onMembersChanged(db, id, b, a, { now: NOW, settings: { mode: 'live' } }); };
    const nothing = await B.onMembersChanged(db, 'h1', db.docs.get('sites/h1'), db.docs.get('sites/h1'), { now: NOW, settings: { mode: 'live' } });
    assert.strictEqual(nothing.skipped, 'no-new-homeowner', 'an ordinary save reads nothing');
    await join('h1', 'uHo');
    assert.strictEqual(flags(db).length, 0, 'first sighting');
    await join('h3', 'uHo');
    assert.strictEqual(flags(db).length, 0, 'the same company again (a second house with the same builder) is no flag');
    await join('h2', 'uHo');
    const f = flags(db);
    assert.strictEqual(f.length, 1); assert.strictEqual(f[0].kind, 'homeowner'); assert.strictEqual(f[0].siteId, 'h2'); assert.strictEqual(f[0].matchTarget, 'org:o1');
    assert.ok(JSON.stringify(f).indexOf('uHo') < 0, 'the flag names no homeowner');
    assert.strictEqual(db.docs.get('sites/h2').bill.flagUntil, NOW + 14 * DAY, 'the homeowner flag shows the same 14-day note');
    assert.strictEqual(db.docs.get('sites/h2').bill.org, 'o2', 'and keeps the rest of the bill');
    assert.strictEqual(db.docs.get('sites/h3').bill.flagUntil, undefined);
    const later = B.onMembersChanged(db, 'h2', db.docs.get('sites/h2'), (() => { const a = JSON.parse(JSON.stringify(db.docs.get('sites/h2'))); a.members.uHo2 = 'client'; return a; })(),
      { now: NOW + 3 * DAY, settings: { mode: 'live' } });
    await later;
    assert.strictEqual(db.docs.get('sites/h2').bill.flagUntil, NOW + 14 * DAY, 'a second flag never moves the 14 days');
    const cm = mem({ 'orgs/o1': ORG({ uE: 'builder' }), 'orgs/o2': ORG({ uF: 'builder' }),
      'sites/h1': house({ uE: 'builder' }, { org: 'o1' }), 'sites/h2': house({ uF: 'builder' }, { org: 'o2' }) });
    await run(cm, 'h1', 'uE', { mode: 'count' }); await run(cm, 'h2', 'uF', { mode: 'count' });
    for (const id of ['h1', 'h2']) { const b = cm.docs.get('sites/' + id); const a = JSON.parse(JSON.stringify(b)); a.members.uHo = 'client'; cm.docs.set('sites/' + id, a);
      await B.onMembersChanged(cm, id, b, a, { now: NOW, settings: { mode: 'count' } }); }
    assert.strictEqual(flags(cm).length, 1, 'count mode still flags for Peter');
    assert.strictEqual(cm.docs.get('sites/h2').bill, undefined, 'but shows the builder nothing');
    const off = await B.onMembersChanged(db, 'h2', db.docs.get('sites/h1'), db.docs.get('sites/h2'), { now: NOW, settings: { mode: 'off' } });
    assert.strictEqual(off.skipped, 'off');
  }

  /* ---------- wiring ---------- */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const hs = src.split('exports.billingHouseStarted')[1].split('exports.')[0];
    assert.ok(/identityOf/.test(hs) && /admin\.auth\(\)\.getUser/.test(src), 'the house trigger looks up the creator\'s email and phone');
    const mc = src.split('exports.billingMembersChanged')[1];
    assert.ok(mc && /onDocumentUpdated\('sites\/\{siteId\}'/.test(mc.split('exports.')[0]), 'a homeowner joining is checked');
  }

  console.log('billingAccounts.test.js: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
