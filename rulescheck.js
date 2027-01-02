/* rulescheck.js — server-side security-rules test for Plumb (Phase 2).
 *
 * WHY: subfilter.js and sim.js prove the CLIENT hides what it should. This
 * suite proves the SERVER refuses what it must — the boundary that holds even
 * if someone bypasses the app entirely and drives the Firestore/Storage APIs
 * from a script with a stolen token.
 *
 * WHAT IT TESTS: the rules in ./firestore.rules and ./storage.rules — kept
 * logic-verbatim from the DEPLOYED rulesets (v7 Firestore, v2.148+ Storage).
 * Personas: owner builder, second team builder, invited sub, invited
 * homeowner, authed stranger, unauthenticated.
 *
 * TWO TIERS:
 *   INVARIANT — must hold or the product's isolation promise is broken.
 *   GAP       — current deployed behavior we assert AS-IS and flag for a
 *               product decision. If a rules change flips one, this suite
 *               fails loudly so the change is deliberate, never accidental.
 *
 * RUN from the repo root (the emulator handles startup and teardown):
 *   npm run rules        production ruleset (firestore.rules)
 *   npm run rules:next   staging ruleset (firestore-next.rules)
 * Firestore emulator on port 8088, as firebase.json says. Never 8080, never
 * the live project. Storage runs only when storage.rules is in the tree; until
 * then that section is skipped and the report says so out loud.
 * Must exit 0 (prints PASS). CI runs it on every rules change.
 */
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } =
  require('@firebase/rules-unit-testing');
const {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, collection,
  query, where, onSnapshot, writeBatch, serverTimestamp, arrayUnion, arrayRemove,
} = require('firebase/firestore');
const { ref, uploadBytes, getBytes, deleteObject, listAll } = require('firebase/storage');

/* Profiles: default = PRODUCTION ruleset (firestore.rules, the published hardened
   set); RULES_PROFILE=next = firestore-next.rules, where a rules change is staged
   before it is promoted. Today the two files are identical: the costs, telemetry
   and invite hardening that used to live only in next has been promoted, so the
   old "production still has this hole" gaps are invariants now in both profiles.
   The retired v7 ruleset and its GAP carve-outs are gone from the suite. */
const NEXT = process.env.RULES_PROFILE === 'next';
const HARD = true;
const FS_RULES = NEXT ? 'firestore-next.rules' : 'firestore.rules';
const ST_RULES = NEXT ? 'storage-next.rules' : 'storage.rules';
/* Storage is tested only when the profile's storage file exists AND storage.rules
   does: firebase.json names storage.rules, so without it the emulator never starts. */
const HAS_ST = fs.existsSync(ST_RULES) && fs.existsSync('storage.rules');
const { applyClaimToSite } = require('./functions/lib/claimStamp.js');
const { houseWriteMeta } = require('./scripts/lib/appHouseWrite.cjs');   /* issue 283: the house record as the app writes it */
const { punchWrites } = require('./scripts/lib/appPunchWrite.cjs');   /* #461: the punch list writes as the app and the packet page make them */
const { roleWrites } = require('./scripts/lib/appRoleWrites.cjs');   /* A2: every save a homeowner's or a crew's phone makes, as the app makes it */
const { openPacketPage } = require('./scripts/lib/packetPage.cjs');   /* #494: the packet page itself, on the emulator */
const { FieldValue } = require('firebase/compat/app').default.firestore;
const PROJECT = 'demo-plumb-rules';
const U = {
  builder:  'uid-builder-owner',
  builder2: 'uid-builder-second',
  sub:      'uid-sub-invited',
  sub2:     'uid-sub-second',    // 2.582.0: a second crew on the same house (crew time off is each crew's own)
  client:   'uid-client-invited',
  stranger: 'uid-authed-stranger',
  otherBuilder: 'uid-other-builder', // owns liveB (cross-site isolation)
  demoMember: 'uid-demo-member',     // stamped on a non-live house (P2-4)
};
/* The house exactly as the server stamps it when a crew joins having typed
   their own name at signup. The crew must still be matched by the roster name. */
const JOIN = applyClaimToSite({ members: { [U.builder]: 'builder' }, meta: {} },
  { code: 'CRWJ', role: 'sub', siteId: 'liveJoin', trade: 'plumb', name: 'Clearwater Plumbing' },
  U.sub, { name: 'Mike Chen', email: 'mike@example.com' });

/* PR 0: a selection as the app stores it ({data, updatedAt, updatedBy}),
   every one of the nine install-detail spec fields and seven custom slots
   filled, plus every money field a selection carries or will carry. */
const SEL_IDS = ['s9a', 's9b', 's9c', 's9d', 's9e', 's9f', 's9g', 's9h', 's9i', 's9j', 's9k', 's9l',
  's10a', 's10b', 's10c', 's10d', 's10e', 's10f', 's10g'];   /* F10: homeowner answers ride specAnswers */
/* F-2 R2: money keys live on selm, not sel. Default fixture has none so
   homeowner clientSelOk writes and builder sel writes without money pass.
   selRecMoney keeps a leftover-money shape for the residual crew-read GAP. */
function selRec(over) {
  return Object.assign({
    id: 9, room: 'Primary Bath', cat: 'Plumbing Fixtures', item: 'Brushed brass package',
    status: 'selected', approved: false, note: 'Rough-in confirmed on site',
    spec: {
      finish: 'Brushed brass', roughin: '8 in widespread', mount: 'Deck', mounting: 'Deck, 3-hole',
      height: '36 in vanity', supply: '1/2 in compression', drain: '1-1/4 in pop-up',
      location: 'Centered on sink', loc: 'Wall B', valve: 'Pressure-balance',
    },
    specCustom: [
      { label: 'Handle style', who: 'homeowner', required: true, value: 'Lever' },
      { label: 'Shower head', who: 'homeowner', required: true, value: 'Rain, 10 in' },
      { label: 'Tub filler', who: 'homeowner', required: false, value: 'Floor-mount' },
      { label: 'Blocking', who: 'builder', required: true, value: '2x10 at 48 in' },
      { label: 'Trim kit', who: 'builder', required: true, value: 'T14 series' },
      { label: 'Accessories', who: 'homeowner', required: false, value: 'Towel bar + hook' },
      { label: 'Supply stops', who: 'builder', required: false, value: 'Quarter-turn' },
    ],
  }, over || {});
}
const selDoc = (over) => ({ data: selRec(over), updatedAt: 1, updatedBy: 'dev-builder' });
function selRecMoney(over) {
  return selRec(Object.assign({ price: 850, allowance: 1200, cost: 640,
    costLineId: 'cl_plumb_fix', invoicedIn: 'inv_p2_1' }, over || {}));
}
const selDocMoney = (over) => ({ data: selRecMoney(over), updatedAt: 1, updatedBy: 'dev-builder' });
/* What clientSignoff() sends: the whole record, approved + signed changed, merged. */
const approveAs = (d, id, over) => setDoc(doc(d, `sites/liveA/sel/${id}`), {
  data: selRec(Object.assign({ approved: true, signed: { date: '2026-10-04', by: ['Ana Ruiz'] } }, over || {})),
  updatedAt: 2, updatedBy: 'dev-client',
}, { merge: true });

/* 2.532.0 Approvals on record: what the homeowner's phone sends on Approve is ONE batch: the sel write (the same three
   fields as before) plus sites/{id}/selok/{selId}-{tappedAt}. The default record matches liveSel's selm (850 / 1200). */
const SOK_T = 1791300000000;
const SOK_SIGNED = { date: '2026-10-04', by: ['Ana Ruiz'], name: 'Ana Ruiz' };
const sokData = (id, over) => Object.entries(Object.assign({ selId: id, approvedBy: 'Ana Ruiz', priceC: 85000, allowanceC: 120000,
  item: 'Brushed brass package', cat: 'Plumbing Fixtures', room: 'Primary Bath', spec: selRec().spec, specCustom: selRec().specCustom }, over || {})).reduce((o, [k, v]) => { if (v !== undefined) o[k] = v; return o; }, {});
const sokDoc = (uid, id, over, outer) => Object.assign({ data: sokData(id, over), updatedAt: SOK_T, updatedBy: 'dev-client' },
  { byUid: uid, at: serverTimestamp(), appV: '2.532.0', tappedAt: SOK_T }, outer || {});
const sokPath = (site, id, t) => `sites/${site}/selok/${id}-${t || SOK_T}`;
/* o: site, t (the sel approvedAt), pt (the tappedAt the record is stamped with), path, data, outer, sel (sel field changes), uid, noProof */
function approveBatch(d, id, o) {
  o = o || {}; const site = o.site || 'liveSel', t = o.t || SOK_T;
  const b = writeBatch(d);
  b.set(doc(d, `sites/${site}/sel/${id}`), { data: selRec(Object.assign({ approved: true, approvedAt: t, signed: SOK_SIGNED }, o.sel || {})),
    updatedAt: 2, updatedBy: 'dev-client' }, { merge: true });
  if (!o.noProof) b.set(doc(d, o.path || sokPath(site, id, o.pt || t)), sokDoc(o.uid || U.client, id, o.data, Object.assign({ tappedAt: o.pt || t }, o.outer || {})));
  return b.commit();
}
const sokCreate = (d, id, over, outer, t, site) => setDoc(doc(d, sokPath(site || 'liveSel', id, t)), sokDoc(U.client, id, over, outer));
/* liveA: the approve-with-proof shape the older PR 0 tests use (only s9a has a selm there) */
const approveP = (d, id, over) => approveBatch(d, id, { site: 'liveA', sel: over, data: id === 's9a' ? {} : { priceC: 0, allowanceC: undefined } , t: SOK_T + 1 });

/* House-doc sign-off: a house with N trades signed by the builder, written
   the way the app pushes a house ({meta, id, mode, ...} merged). */
const SO_TRADES = ['excav','concrete','framing','roofing','siding','hvac','plumb','elec','insul','drywall','finish','floor','paint','landscape','cabinets','counter','windows','garage','gutters','lowvolt','fireplace','waterproof','septic','appliance','cleaning','demo','steel','stucco','general'];
const SO_MEMBERS = { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
function soMeta(nSigned) {
  const so = {}, at = {};
  SO_TRADES.slice(0, nSigned).forEach(t => { so[t] = { builder: { by: 'Dean Walsh', at: 1790000000000 } }; at[t] = '{"sels":[],"docs":[]}'; });
  if (!so.plumb) { so.plumb = { builder: { by: 'Dean Walsh', at: 1790000000000 } }; at.plumb = '{"sels":[],"docs":[]}'; }
  return { memberInfo: { [U.client]: { name: 'Ana Ruiz' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' } },
    packetSignoff: so, packetSpecAt: at, packetStale: {}, t: 1 };
}
const soHouse = (nSigned) => ({ mode: 'live', id: 'h', street: 'Sign-off House', members: SO_MEMBERS, memberUids: Object.keys(SO_MEMBERS), meta: soMeta(nSigned), updatedAt: 1 });
/* What setPacketSignoff(p, 'plumb', 'homeowner', true) sends from the homeowner's phone, plus any tamper. */
function signPlumb(d, site, nSigned, tamper) {
  const m = soMeta(nSigned);
  m.packetSignoff.plumb.homeowner = { by: 'Ana Ruiz', at: 1791130000000 };
  m.packetStale.plumb = false; m.t = 2;
  const extra = tamper ? tamper(m) : {};
  return setDoc(doc(d, `sites/${site}`), Object.assign({ meta: m, id: 'h', mode: 'live', updatedAt: 2, updatedBy: 'dev-client',
    updatedByUid: U.client, members: SO_MEMBERS, memberUids: Object.keys(SO_MEMBERS) }, extra), { merge: true });
}

/* F-2 R: an invoice (sites/{id}/inv/{invId}) and a selection's money
   (sites/{id}/selm/{selId}, doc id = the selection id), written the way the
   app writes a record ({data, updatedAt, updatedBy}). */
const INV_DOC = (over) => ({ data: Object.assign({ id: 'inv_r1', num: 3, status: 'sent', amount: 18500, total: 18500,
  lines: [{ label: 'Draw 3: framing', amount: 18500 }] }, over || {}), updatedAt: 1, updatedBy: 'dev-builder' });
const SELM_DOC = (over) => ({ data: Object.assign({ selId: 's9a', price: 850, allowance: 1200, unusedC: 56000,
  invoicedIn: 'inv_r1' }, over || {}), updatedAt: 1, updatedBy: 'dev-builder' });
/* Peter 12/25: the builder's half of a selection's money, sites/{id}/selmPriv/{selId}. The homeowner reads selm, so it is not there. */
const SELP_DOC = (over) => ({ data: Object.assign({ id: 's9a', cost: 640, costLineId: 'cl_plumb_fix' }, over || {}), updatedAt: 1, updatedBy: 'dev-builder' });

/* Rules A2: what 2.481.0 writes beside data on every money record (the sync's Sync._stamp). */
const A2V = '2.481.0';
const A2S = (uid) => ({ byUid: uid, at: serverTimestamp(), appV: A2V, tappedAt: 1791200000000 });

const results = [];
let testEnv;

function tally(tier, name, ok, err) {
  results.push({ tier, name, ok, err: err && String(err).split('\n')[0] });
  process.stdout.write(ok ? '.' : 'X');
}
async function expect(tier, name, promise, shouldPass) {
  try {
    if (shouldPass) { await assertSucceeds(promise); }
    else            { await assertFails(promise); }
    tally(tier, name, true);
  } catch (e) { tally(tier, name, false, e); }
}
const INV = (n, p, pass) => expect('INVARIANT', n, p, pass);
const GAP = (n, p, pass) => expect('GAP', n, p, pass);
/* Denied by the rule's own logic. A refusal that only comes from Firestore's
   1,000-expression limit is not proof (PR 0: the old selection rule refused
   every homeowner write that way, the good ones included). */
const INV_RULE = (n, p) => expect('INVARIANT', n, p.then(
  () => { throw new Error('write was allowed'); },
  (e) => { const m = String(e && e.message); if (/maximum of 1000 expressions/.test(m)) throw new Error('denied only by the 1,000-expression limit: ' + m.replace(/\s+/g, ' ').slice(0, 700)); }), true);
/* Same proof for house-doc updates. The emulator evaluates an update twice
   and reports both: one pass errors at signedIn() (it cannot read the
   sign-in) and then walks every branch without short-circuiting; on any
   denied house update that pass runs into the 1,000-expression limit (on main
   too). The other pass is the real one. Proof of a rule denial is the real
   pass ending in a plain false; a refusal with no such pass (limit or error
   only) fails, as INV_RULE does. */
const INV_LOGIC = (n, p) => expect('INVARIANT', n, p.then(
  () => { throw new Error('write was allowed'); },
  (e) => {
    const m = String(e && e.message);
    if (!/PERMISSION_DENIED|permission/i.test(m) && (e && e.code) !== 'permission-denied') throw new Error('not a permission denial: ' + m.slice(0, 160));
    if (!/(^|[:,]\s*)false for 'update'/.test(m)) throw new Error(/maximum of 1000 expressions/.test(m) ? 'denied only by the 1,000-expression limit' : 'no rule pass ended in false: ' + m.slice(0, 160));
  }), true);

/* 2.582.0: a refused house create, proven the same way (a pass ends in a plain false for 'create'). The emulator also
   runs the update line on the missing doc, and that pass can hit the limit; it is not the proof. */
const INV_LOGIC_CREATE = (n, p) => expect('INVARIANT', n, p.then(
  () => { throw new Error('write was allowed'); },
  (e) => {
    const m = String(e && e.message);
    if (!/PERMISSION_DENIED|permission/i.test(m) && (e && e.code) !== 'permission-denied') throw new Error('not a permission denial: ' + m.slice(0, 160));
    if (!/(^|[:,]\s*)false for 'create'/.test(m)) throw new Error('no rule pass ended in false: ' + m.slice(0, 160));
  }), true);

/* Rules A1 denials. The emulator evaluates a denied record write on several passes; one errors or hits the
   1,000-expression limit while walking every branch. Proof of a denial by the A1 rule itself is a pass that ends in a
   plain "false for '<method>' @ L<n>" on one of the A1 allow lines (found in the rules file), not the limit. */
const A1_LINES = (() => {
  const L = fs.readFileSync(FS_RULES, 'utf8').split('\n');
  const at = L.findIndex(x => x.includes('Rules A1: the five new collections'));
  const out = {};
  for (const m of ['read', 'create', 'update', 'delete']) { const i = L.findIndex((x, k) => k > at && x.trim().startsWith('allow ' + m + ':')); out[m] = i + 1; }
  return out;
})();
const A1_RE = new RegExp(`false for '(create|update|delete)' @ L(${A1_LINES.create}|${A1_LINES.update}|${A1_LINES.delete})\\b`);
const INV_A1 = (n, p) => expect('INVARIANT', n, p.then(
  () => { throw new Error('write was allowed'); },
  (e) => {
    const m = String(e && e.message);
    if (!/PERMISSION_DENIED|permission/i.test(m) && (e && e.code) !== 'permission-denied') throw new Error('not a permission denial: ' + m.slice(0, 160));
    if (!A1_RE.test(m)) throw new Error('no clean A1 rule pass ended in false: ' + m.slice(0, 200));
  }), true);
/* 2.582.0: crew time off has its own allow lines (crewoff). A denial is proven by a pass ending in a plain false on one
   of them (found in the rules file), not by the limit. */
const OFF_RE = (() => {
  const L = fs.readFileSync(FS_RULES, 'utf8').split('\n');
  const ln = (m) => L.findIndex(x => x.trim().startsWith(`allow ${m}: if recordColl == 'crewoff'`)) + 1;
  return new RegExp(`false for '(create|update|delete)' @ L(${ln('create')}|${ln('update')}|${ln('delete')})\\b`);
})();
const INV_OFF = (n, p) => expect('INVARIANT', n, p.then(
  () => { throw new Error('write was allowed'); },
  (e) => {
    const m = String(e && e.message);
    if (!/PERMISSION_DENIED|permission/i.test(m) && (e && e.code) !== 'permission-denied') throw new Error('not a permission denial: ' + m.slice(0, 160));
    if (!OFF_RE.test(m)) throw new Error('no crewoff rule pass ended in false: ' + m.slice(0, 200));
  }), true);
/* ---------- fixtures (written with rules disabled) ---------- */
async function seed() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // liveA: fully stamped live site, all four roles
    await setDoc(doc(db, 'sites/liveA'), {
      mode: 'live', street: 'Live A',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
      memberUids: [U.builder, U.builder2, U.sub, U.client],
    });
    for (const c of ['items', 'sel', 'logs', 'pmts', 'mail', 'costs'])
      await setDoc(doc(db, `sites/liveA/${c}/r1`), { seeded: true, note: c });
    // F-2 R: an invoice and a selection's money, in their own collections
    await setDoc(doc(db, 'sites/liveA/inv/inv_r1'), INV_DOC());
    await setDoc(doc(db, 'sites/liveA/selm/s9a'), SELM_DOC());
    // F-2 R: the second builder is on the roster without the money gate
    // (liveGate) and with moneyJob (liveGateJ); the owner has no roster entry.
    for (const [id, info] of [['liveGate', { name: 'Pat PM', rpRole: 'pm' }],
                              ['liveGateJ', { name: 'Pat PM', rpRole: 'pm', gates: { moneyJob: true } }]]) {
      await setDoc(doc(db, `sites/${id}`), { mode: 'live', street: id,
        members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.client]: 'client' },
        memberUids: [U.builder, U.builder2, U.client],
        meta: { memberInfo: { [U.builder2]: info } } });
      await setDoc(doc(db, `sites/${id}/costs/r1`), { seeded: true });
      await setDoc(doc(db, `sites/${id}/inv/inv_r1`), INV_DOC());
      await setDoc(doc(db, `sites/${id}/selm/s9a`), SELM_DOC());
    }
    // 2.532.0: a house for selection approval proof. The owner has no roster entry (so money is on); builder2 is a PM
    // without money; the homeowner has a stamped name. Every selection has the same selm (850 / 1200) except kz (no selm)
    // and kp (a price, no allowance). kold and kold2 are old approvals: only approved / approvedAt / signed, no selok.
    await setDoc(doc(db, 'sites/liveSel'), { mode: 'live', street: 'Live Sel',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
      memberUids: [U.builder, U.builder2, U.sub, U.client],
      meta: { memberInfo: { [U.client]: { name: 'Ana Ruiz' }, [U.builder2]: { name: 'Pat PM', rpRole: 'pm' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' } } } });
    for (const id of ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'kc', 'kd', 'kx']) {
      await setDoc(doc(db, `sites/liveSel/sel/${id}`), selDoc());
      await setDoc(doc(db, `sites/liveSel/selm/${id}`), SELM_DOC({ selId: id }));
    }
    await setDoc(doc(db, 'sites/liveSel/sel/kz'), selDoc());
    await setDoc(doc(db, 'sites/liveSel/sel/kp'), selDoc());
    await setDoc(doc(db, 'sites/liveSel/selm/kp'), { data: { selId: 'kp', price: 850 }, updatedAt: 1, updatedBy: 'dev-builder' });
    for (const id of ['kold', 'kold2']) {
      await setDoc(doc(db, `sites/liveSel/sel/${id}`), selDoc({ approved: true, approvedAt: 1700000000000, signed: SOK_SIGNED }));
      await setDoc(doc(db, `sites/liveSel/selm/${id}`), SELM_DOC({ selId: id }));
    }
    await setDoc(doc(db, 'sites/liveGateJ/selok/k1-1'), sokDoc(U.client, 'k1', {}, { tappedAt: 1 }));
    // #1: a house whose builder2 is on the roster as the owner (rpRole owner)
    await setDoc(doc(db, 'sites/liveRpOwner'), { mode: 'live', street: 'liveRpOwner',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, memberUids: [U.builder, U.builder2],
      meta: { memberInfo: { [U.builder]: { name: 'Pat PM', rpRole: 'pm' }, [U.builder2]: { name: 'Owner Two', rpRole: 'owner' } } } });
    // PR 0: realistic selections, written the way the app writes a record
    // F-2 R2: default sel has no money keys; sGap keeps leftover money for the residual GAP
    for (const id of SEL_IDS) await setDoc(doc(db, `sites/liveA/sel/${id}`), selDoc());
    await setDoc(doc(db, 'sites/liveA/sel/sGap'), selDocMoney());
    // F-1 clientInvOk fixtures: a draft invoice and a second sent one
    await setDoc(doc(db, 'sites/liveA/inv/inv_draft'), INV_DOC({ id: 'inv_draft', status: 'draft' }));
    await setDoc(doc(db, 'sites/liveA/inv/inv_sent2'), INV_DOC({ id: 'inv_sent2', status: 'sent' }));
    // House-doc sign-off houses: 6 and all 29 trades signed by the builder
    for (const [id, n] of [['so6', 6], ['so29', 29], ['so29d', 29]]) await setDoc(doc(db, `sites/${id}`), soHouse(n));
    // #3 (2.510.0): the owner removes a teammate (builder2, a PM) from a house
    await setDoc(doc(db, 'sites/liveRm'), { mode: 'live', street: 'Live Rm',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub' },
      memberUids: [U.builder, U.builder2, U.sub],
      meta: { members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub' }, memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' } } } });
    await setDoc(doc(db, 'sites/liveRm/items/r1'), { seeded: true });
    await setDoc(doc(db, 'sites/liveRm/sel/r1'), { seeded: true });
    // liveB: a different builder's live site — our personas are strangers here
    await setDoc(doc(db, 'sites/liveB'), {
      mode: 'live', street: 'Live B',
      members: { [U.otherBuilder]: 'builder' },
      memberUids: [U.otherBuilder],
    });
    await setDoc(doc(db, 'sites/liveB/pmts/r1'), { seeded: true });
    // legacy: live with memberUids ABSENT (real pre-stamp shape) — rules ERROR->deny
    await setDoc(doc(db, 'sites/legacy'), { mode: 'live', street: 'Legacy Absent' });
    await setDoc(doc(db, 'sites/legacy/items/r1'), { seeded: true });
    // legacyNull: live with memberUids/members EXPLICITLY null — the only shape
    // where v7's written carve-out actually fires (app never writes this shape)
    await setDoc(doc(db, 'sites/legacyNull'), { mode: 'live', street: 'Legacy Null', members: null, memberUids: null });
    await setDoc(doc(db, 'sites/legacyNull/items/r1'), { seeded: true });
    // demo1: shared demo sandbox
    await setDoc(doc(db, 'sites/demo1'), { mode: 'demo', street: 'Demo One' });
    await setDoc(doc(db, 'sites/demo1/items/r1'), { seeded: true });
    // demoStamped: a non-live house that even names the stranger as its builder (P2-4)
    await setDoc(doc(db, 'sites/demoStamped'), { mode: 'demo', street: 'Demo Stamped',
      members: { [U.demoMember]: 'builder' }, memberUids: [U.demoMember] });
    await setDoc(doc(db, 'sites/demoStamped/items/r1'), { seeded: true });
    // invites / orgs / users / telemetry
    await setDoc(doc(db, 'invites/SECRETCODE1'), { createdBy: U.builder, site: 'liveA', trade: 'plumb' });
    await setDoc(doc(db, `invites/SECRETCODE1/claims/${U.sub}`), { name: 'Mike', at: 1 });
    // Release D: open, used and revoked invites, each with a preview doc
    await setDoc(doc(db, 'invites/OPENCODE2'), { createdBy: U.builder, role: 'client', siteId: 'liveA' });
    await setDoc(doc(db, 'invitePreviews/OPENCODE2'), { builder: 'Calder Homes', street: '12 Elm St' });
    await setDoc(doc(db, 'invites/USEDCODE3'), { createdBy: U.builder, role: 'sub', siteId: 'liveA', claimed: true });
    await setDoc(doc(db, 'invitePreviews/USEDCODE3'), { builder: 'Calder Homes', street: '12 Elm St' });
    await setDoc(doc(db, 'invites/REVOKED4'), { createdBy: U.builder, role: 'sub', siteId: 'liveA', revoked: true });
    await setDoc(doc(db, 'invitePreviews/REVOKED4'), { builder: 'Calder Homes', street: '12 Elm St' });
    await setDoc(doc(db, 'invites/CLAIMCODE5'), { createdBy: U.builder, role: 'sub', siteId: 'liveA' });
    await setDoc(doc(db, 'invites/CLAIMCODE6'), { createdBy: U.builder, role: 'client', siteId: 'liveA' });
    await setDoc(doc(db, 'invites/PREVCODE7'), { createdBy: U.builder, role: 'client', siteId: 'liveA' });
    await setDoc(doc(db, 'orgs/org1'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' } });
    // 2.528.0: a company record with its owner, one from before owners (orgL), and houses that name their org
    await setDoc(doc(db, 'orgs/orgO'), { id: 'orgO', owner: U.builder, members: { [U.builder]: 'builder', [U.builder2]: 'builder' },
      prefs: { a: 1, devGrants: [{ h: 'hx', email: 'tester@x.com' }] }, teamInvites: [], updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'orgs/orgL'), { id: 'orgL', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 1 }, teamInvites: [] });
    await setDoc(doc(db, 'sites/liveOrgH'), { mode: 'live', street: 'Org house',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, memberUids: [U.builder, U.builder2],
      meta: { org: 'orgL', memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' } } } });
    await setDoc(doc(db, 'sites/liveOrgX'), { mode: 'live', street: 'Other org house',
      members: { [U.builder]: 'builder' }, memberUids: [U.builder], meta: { org: 'orgOther' } });
    /* Break-it 3 (S2): a record from before owners with ONE member (as 3 of the 5 live owner-less records are, Firestore
       read Dec 12 2026): its only member claims it, naming one of its houses. */
    await setDoc(doc(db, 'orgs/orgS'), { id: 'orgS', members: { [U.builder]: 'builder' }, prefs: { a: 1 }, teamInvites: [] });
    await setDoc(doc(db, 'sites/liveOrgS'), { mode: 'live', street: 'Solo org house',
      members: { [U.builder]: 'builder' }, memberUids: [U.builder], meta: { org: 'orgS' } });
    /* Audit 2, P0-1 (Dec 24 2026): houses whose company record was never made. liveNoOrg: the builder's, with a PM on it;
       liveSoloPm: someone who signed up as a Project
       Manager, alone on their own house with a homeowner. */
    await setDoc(doc(db, 'sites/liveNoOrg'), { mode: 'live', street: 'Late house',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, memberUids: [U.builder, U.builder2],
      meta: { org: 'orgLate', memberInfo: { [U.builder]: { name: 'Dean', rpRole: 'owner' }, [U.builder2]: { name: 'Pat PM', rpRole: 'pm' } } } });
    await setDoc(doc(db, 'sites/liveSoloPm'), { mode: 'live', street: 'Solo PM house',
      members: { [U.builder2]: 'builder', [U.client]: 'client' }, memberUids: [U.builder2, U.client], meta: { memberInfo: { [U.builder2]: { name: 'Pat', rpRole: 'pm' } } } });
    await setDoc(doc(db, 'users/' + U.builder), { name: 'Owner', email: 'o@x.com' });
    await setDoc(doc(db, 'telemetry/deviceOfBuilder'), { owner: U.builder, hb: 1 });
    await setDoc(doc(db, 'telemetry/deviceOfBuilder/events/e1'), { ev: 'open' });
    // liveCrew: crewOwnBk() matches booking.subName against the name stamped on the house
    await setDoc(doc(db, 'sites/liveCrew'), {
      mode: 'live', street: 'Live Crew',
      members: { [U.builder]: 'builder', [U.sub]: 'sub' },
      memberUids: [U.builder, U.sub],
      meta: { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' } } },
    });
    await setDoc(doc(db, 'sites/liveCrew/bk/b1'), { data: { subName: 'Clearwater Plumbing', trade: 'plumb' } });
    await setDoc(doc(db, 'sites/liveCrew/bk/b2'), { data: { subName: 'Brightpath Electric', trade: 'elec' } });
    // liveJoin: written by the real claim stamp, not by hand
    await setDoc(doc(db, 'sites/liveJoin'), { mode: 'live', street: 'Live Join',
      members: JOIN.members, memberUids: JOIN.memberUids, meta: JOIN.meta });
    await setDoc(doc(db, 'sites/liveJoin/bk/b1'), { data: { subName: 'Clearwater Plumbing', trade: 'plumb' } });
    // Batch 3 (#5 #6 #15 #18): liveD carries the old lists on the house doc (documents with
    // a team-only one, and invite codes), documents in docs/ by audience, invite codes in
    // invs/, a draft and a sent invoice, and notes by the homeowner, the crew and the builder.
    await setDoc(doc(db, 'sites/liveD'), { mode: 'live', street: 'Live D',
      members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
      memberUids: [U.builder, U.builder2, U.sub, U.client],
      meta: { memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } },
        docs: [{ n: 'Contract.pdf', aud: 'team', fileId: 'docOldTeam' }, { n: 'Plans.pdf', aud: 'all', fileId: 'docOldAll' }],
        invites: [{ code: 'HOMECODE9', role: 'client', status: 'open' }] } });
    for (const [id, aud] of [['docTeam', 'team'], ['docSubs', 'subs'], ['docHome', 'homeowner'], ['docAll', 'all'], ['docOldTeam', 'team'], ['docOldAll', 'all']])
      await setDoc(doc(db, `sites/liveD/docs/${id}`), { data: { n: id + '.pdf', aud, fileId: id }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveD/invs/HOMECODE9'), { data: { code: 'HOMECODE9', role: 'client', status: 'open' }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveD/inv/invDraft'), { data: { id: 'invDraft', status: 'draft', total: 100 }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveD/inv/invSent'), { data: { id: 'invSent', no: 'INV-1', status: 'sent', total: 100 }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveD/inv/invPaid'), { data: { id: 'invPaid', no: 'INV-2', status: 'paid', total: 100 }, updatedAt: 1, updatedBy: 'seed' });
    /* 2.575.0: notes from before byUid, each last saved by its writer's phone (every app since 2.488.0 writes updatedByUid) */
    for (const [id, by, who] of [['iHome', 'Ana Ruiz', U.client], ['iCrew', 'Clearwater Plumbing', U.sub], ['iBuilder', 'You', U.builder]])
      await setDoc(doc(db, `sites/liveD/items/${id}`), { data: { id, cap: 'note', by }, updatedAt: 1, updatedBy: 'seed', updatedByUid: who });
    // 2.527.0 (privacy): liveP, notes and daily logs tagged with who may read them (data.see),
    // a full booking (with the crew's packet link and a note) and the homeowner's copy of it (bkho)
    await setDoc(doc(db, 'sites/liveP'), { mode: 'live', street: 'Live P',
      members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
      memberUids: [U.builder, U.sub, U.client],
      meta: { hoCal: true, memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } } });   /* hoCal: crew days shared with the homeowner */
    const CW = 'crew:Clearwater Plumbing', BE = 'crew:Brightpath Electric';
    for (const [id, see, by] of [['pShared', ['ho']], ['pCrew', [CW]], ['pOther', [BE]], ['pTeam', []], ['pNone', null],
      ['pBoth', [CW, 'ho']], ['pCrewOwn', [CW], 'Clearwater Plumbing'], ['pCrewOwn2', [CW, 'ho'], 'Clearwater Plumbing'], ['pHomeOwn', ['ho'], 'Ana Ruiz']]) {
      const data = { id, cap: 'note ' + id, by: by || 'You' };
      if (see) data.see = see;
      if (by) data.byUid = by === 'Ana Ruiz' ? U.client : U.sub;   /* 2.575.0: a crew's or homeowner's note carries their uid */
      await setDoc(doc(db, `sites/liveP/items/${id}`), { data, updatedAt: 1, updatedBy: 'seed' });
    }
    for (const [id, see] of [['dShared', ['ho']], ['dCrew', [CW]], ['dTeam', []]])
      await setDoc(doc(db, `sites/liveP/logs/${id}`), { data: { date: id, text: 'log ' + id, by: 'You', see }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveP/bk/b1'), { data: { id: 'b1', subName: 'Clearwater Plumbing', trade: 'plumb', start: 1, end: 2, pkToken: 'pkSECRET', note: 'gate is 1234' }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(db, 'sites/liveP/bkho/b1'), { data: { id: 'b1', subName: 'Clearwater Plumbing', trade: 'plumb', start: 1, end: 2 }, updatedAt: 1, updatedBy: 'seed' });
    // #14: a packet a builder of liveD sent, and one whose creator is on no house
    await setDoc(doc(db, 'packets/pkD1'), { createdBy: U.builder, siteId: 'liveD', expires: Date.now() + 30 * 864e5, resp: null, q: [] });   /* S5: links are capped at 400 days */
  });
}

async function main() {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host: '127.0.0.1', port: 8088, rules: fs.readFileSync(FS_RULES, 'utf8') },
    ...(HAS_ST ? { storage: { host: '127.0.0.1', port: 9199, rules: fs.readFileSync(ST_RULES, 'utf8') } } : {}),
  });
  await testEnv.clearFirestore();
  await seed();

  const db = {};
  for (const k of Object.keys(U)) db[k] = testEnv.authenticatedContext(U[k]).firestore();
  db.unauth = testEnv.unauthenticatedContext().firestore();
  const st = {};
  if (HAS_ST) {
    for (const k of Object.keys(U)) st[k] = testEnv.authenticatedContext(U[k]).storage();
    st.unauth = testEnv.unauthenticatedContext().storage();
  }

  /* ══════════ SITES doc ══════════ */
  for (const [who, d] of [['builder', db.builder], ['builder2', db.builder2], ['sub', db.sub], ['client', db.client]])
    await INV(`sites: ${who} reads liveA`, getDoc(doc(d, 'sites/liveA')), true);
  await INV('sites: stranger DENIED read liveA', getDoc(doc(db.stranger, 'sites/liveA')), false);
  await INV('sites: unauth DENIED read liveA', getDoc(doc(db.unauth, 'sites/liveA')), false);
  await INV('sites: builder of liveA DENIED read liveB (cross-builder)', getDoc(doc(db.builder, 'sites/liveB')), false);
  await INV('sites: sub of liveA DENIED read liveB (cross-site)', getDoc(doc(db.sub, 'sites/liveB')), false);
  /* P2-4 (Release D) flipped these: a house that is not live is closed to every
     session. Before, any signed-in (even anonymous) session could read and write
     one. The example build keeps practice houses on the phone, so nothing breaks. */
  await INV('sites: P2-4 non-live house closed - signed-in DENIED read', getDoc(doc(db.stranger, 'sites/demo1')), false);
  await INV('sites: unauth DENIED read demo', getDoc(doc(db.unauth, 'sites/demo1')), false);
  await INV('sites: P2-4 even a member stamped on a non-live house DENIED read', getDoc(doc(db.demoMember, 'sites/demoStamped')), false);
  await INV('sites: P2-4 member stamped on a non-live house DENIED update', updateDoc(doc(db.demoMember, 'sites/demoStamped'), { street: 'x' }), false);
  /* List stays member-scoped: the memberships query every app version listens
     with cannot prove mode. Only someone already stamped on an old non-live doc
     gets it back, the app drops it, and no one can stamp themselves onto one now. */
  await GAP('P2-4: a person already stamped on an old non-live house still gets it from their own memberships query',
    getDocs(query(collection(db.demoMember, 'sites'), where('memberUids', 'array-contains', U.demoMember)))
      .then(r => { if (r.size !== 1) throw new Error('expected 1, saw ' + r.size); }), true);
  await INV('sites: P2-4 signed-in DENIED update of a non-live house', updateDoc(doc(db.stranger, 'sites/demo1'), { street: 'x' }), false);
  await INV('sites: P2-4 stranger DENIED taking over a non-live house by flipping it live',
    updateDoc(doc(db.stranger, 'sites/demo1'), { mode: 'live', members: { [U.stranger]: 'builder' }, memberUids: [U.stranger] }), false);
  await INV('sites: P2-4 create of a non-live house DENIED, even self-stamped',
    setDoc(doc(db.stranger, 'sites/newDemo1'), { mode: 'demo', members: { [U.stranger]: 'builder' }, memberUids: [U.stranger] }), false);
  await INV('sites: P2-4 create with no mode DENIED', setDoc(doc(db.stranger, 'sites/newDemo2'), { street: 'x' }), false);

  await INV('sites: builder updates liveA meta', updateDoc(doc(db.builder, 'sites/liveA'), { street: 'Live A upd' }), true);
  await INV('sites: second builder updates liveA meta', updateDoc(doc(db.builder2, 'sites/liveA'), { street: 'Live A upd2' }), true);
  await INV('sites: sub DENIED update liveA meta', updateDoc(doc(db.sub, 'sites/liveA'), { street: 'x' }), false);
  await INV('sites: client DENIED update liveA meta', updateDoc(doc(db.client, 'sites/liveA'), { street: 'x' }), false);
  await INV('sites: stranger DENIED update liveA meta', updateDoc(doc(db.stranger, 'sites/liveA'), { street: 'x' }), false);
  await INV('sites: sub DENIED self-promotion to builder', updateDoc(doc(db.sub, 'sites/liveA'), { [`members.${U.sub}`]: 'builder' }), false);
  await INV('sites: delete denied even to builder', deleteDoc(doc(db.builder, 'sites/liveA')), false);
  await INV('sites: P2-4 owner DENIED flipping a live house to non-live', updateDoc(doc(db.builder, 'sites/liveA'), { mode: 'demo' }), false);

  await INV('sites: create live stamping SELF as builder allowed',
    setDoc(doc(db.builder, 'sites/newLive1'), { mode: 'live', members: { [U.builder]: 'builder' }, memberUids: [U.builder] }), true);
  await INV('sites: create live WITHOUT self-stamp denied',
    setDoc(doc(db.stranger, 'sites/newLive2'), { mode: 'live', members: { [U.builder]: 'builder' }, memberUids: [U.builder] }), false);
  await INV('sites: create live with uid missing from memberUids denied',
    setDoc(doc(db.stranger, 'sites/newLive3'), { mode: 'live', members: { [U.stranger]: 'builder' }, memberUids: [U.builder] }), false);
  await INV('sites: unauth DENIED create', setDoc(doc(db.unauth, 'sites/newLive4'), { mode: 'demo' }), false);

  /* LEGACY, memberUids ABSENT (the shape old docs actually have): the v7 comment
     claims a migration carve-out, but missing-property access ERRORS -> DENY.
     Net effect: pre-stamp live docs are bricked — even the builder's own
     stampMemberUids() migration write is blocked. Safer than open, but the
     comment is wrong and the migration cannot run under these rules. */
  await GAP('LEGACY-ABSENT: stranger DENIED read (carve-out does NOT fire)', getDoc(doc(db.stranger, 'sites/legacy')), false);
  await GAP('LEGACY-ABSENT: even builder DENIED the stamping update (migration bricked)',
    updateDoc(doc(db.builder, 'sites/legacy'), { members: { [U.builder]: 'builder' }, memberUids: [U.builder] }), false);
  /* LEGACY, explicit nulls (shape the app never writes): carve-out DOES fire */
  await GAP(HARD ? 'LEGACY-NULL: carve-out removed — stranger denied' : 'LEGACY-NULL: stranger CAN read live site with explicit-null stamp fields',
    getDoc(doc(db.stranger, 'sites/legacyNull')), !HARD);
  await GAP(HARD ? 'LEGACY-NULL: carve-out removed — stranger update denied' : 'LEGACY-NULL: stranger CAN update it (incl. stamping themselves in)',
    updateDoc(doc(db.stranger, 'sites/legacyNull'), { note: 'poked' }), !HARD);

  /* ══════════ SITES subcollections ══════════ */
  await INV('records: builder reads liveA items', getDoc(doc(db.builder, 'sites/liveA/items/r1')), true);
  for (const [who, d] of [['sub', db.sub], ['client', db.client]]) {
    await INV(`records: ${who} reads liveA sel`, getDoc(doc(d, 'sites/liveA/sel/r1')), true);
    await INV(`records: 2.527.0 ${who} DENIED a note shared with no one (was allowed before)`, getDoc(doc(d, 'sites/liveA/items/r1')), false);
  }
  await INV('records: stranger DENIED read liveA items', getDoc(doc(db.stranger, 'sites/liveA/items/r1')), false);
  await INV('records: sub of liveA DENIED read liveB pmts (cross-site)', getDoc(doc(db.sub, 'sites/liveB/pmts/r1')), false);
  await INV('records: unauth DENIED read liveA items', getDoc(doc(db.unauth, 'sites/liveA/items/r1')), false);

  await INV('records: builder writes pmts', setDoc(doc(db.builder, 'sites/liveA/pmts/p2'), Object.assign({ amt: 1 }, A2S(U.builder))), true);
  await INV('records: builder writes mail status', setDoc(doc(db.builder, 'sites/liveA/mail/m2'), { status: 'filed' }), true);
  /* 2.575.0 (break-it run 3, S3/S4): a crew's new note or log carries its uid (data.byUid) and its stamped name. liveA
     stamps no name for the crew, so an unsigned write is refused; the signed ones are on liveD and liveP. */
  await INV('records: 2.575.0 sub DENIED an unsigned items record (was allowed before)', setDoc(doc(db.sub, 'sites/liveA/items/i2'), { crew: 'Plumbing' }), false);
  await INV('records: 2.575.0 sub DENIED an unsigned logs record (was allowed before)', setDoc(doc(db.sub, 'sites/liveA/logs/l2'), { note: 'day' }), false);
  await INV('records: sub DENIED write sel', setDoc(doc(db.sub, 'sites/liveA/sel/s2'), { item: 'x' }), false);
  await INV('records: sub DENIED write pmts', setDoc(doc(db.sub, 'sites/liveA/pmts/p3'), { amt: 9 }), false);
  await INV('records: sub DENIED write mail', setDoc(doc(db.sub, 'sites/liveA/mail/m3'), { status: 'x' }), false);
  await INV('records: PR 0 client DENIED creating a sel (homeowners never create selections)', setDoc(doc(db.client, 'sites/liveA/sel/s3'), { signed: true }), false);
  /* #15 (batch 3): a homeowner's note must carry their own name (liveA stamps no name for them) */
  await INV('records: #15 client DENIED an unsigned note (was allowed before batch 3)', setDoc(doc(db.client, 'sites/liveA/items/i3'), { issue: true }), false);
  await INV('records: client DENIED write logs', setDoc(doc(db.client, 'sites/liveA/logs/l3'), { note: 'x' }), false);
  await INV('records: client DENIED write pmts', setDoc(doc(db.client, 'sites/liveA/pmts/p4'), { amt: 0 }), false);
  await INV('records: stranger DENIED write items', setDoc(doc(db.stranger, 'sites/liveA/items/i4'), { x: 1 }), false);
  /* P2-4 flipped: records under a non-live house were open to any signed-in session. */
  await INV('records: P2-4 non-live house records DENIED write', setDoc(doc(db.stranger, 'sites/demo1/items/i5'), { x: 1 }), false);
  await INV('records: P2-4 non-live house records DENIED read', getDoc(doc(db.stranger, 'sites/demo1/items/r1')), false);
  await INV('records: P2-4 member stamped on a non-live house DENIED read', getDoc(doc(db.demoMember, 'sites/demoStamped/items/r1')), false);
  await INV('records: P2-4 member stamped on a non-live house DENIED write', setDoc(doc(db.demoMember, 'sites/demoStamped/items/i6'), { x: 1 }), false);

  /* pmts read: server allows ANY member (incl. sub) to read money records; price hiding is display-only */
  await GAP(HARD ? 'MONEY: sub pmts read now DENIED at API level' : 'MONEY: sub CAN read pmts records at API level (price hiding is client-side only)',
    getDoc(doc(db.sub, 'sites/liveA/pmts/r1')), !HARD);
  await GAP(HARD ? 'MAIL: sub/client mail read now DENIED (builder-only review tray)' : 'MAIL: sub CAN read quarantined inbound mail at API level',
    getDoc(doc(db.sub, 'sites/liveA/mail/r1')), !HARD);
  await INV('MONEY: client still reads pmts (their own invoices)', getDoc(doc(db.client, 'sites/liveA/pmts/r1')), true);
  await INV('MAIL: builder still reads mail tray', getDoc(doc(db.builder, 'sites/liveA/mail/r1')), true);
  /* legacy subcollections follow the same split */
  await GAP('LEGACY-ABSENT: stranger DENIED records under it (error->deny)',
    setDoc(doc(db.stranger, 'sites/legacy/items/iX'), { x: 1 }), false);
  await GAP(HARD ? 'LEGACY-NULL: records under it denied too' : 'LEGACY-NULL: stranger CAN read+write records under explicit-null site',
    setDoc(doc(db.stranger, 'sites/legacyNull/items/iX'), { x: 1 }), !HARD);

  /* ══════════ HOUSE: homeowner signs a trade's crew instructions ══════════ */
  await INV('signoff: homeowner signs one trade on a house with 6 builder-signed trades - ALLOWED', signPlumb(db.client, 'so6', 6), true);
  await INV('signoff: homeowner signs one trade on a house with all 29 builder-signed - ALLOWED', signPlumb(db.client, 'so29', 29), true);
  await INV_LOGIC('signoff: homeowner also changing another trade\'s builder sign-off - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.packetSignoff.elec.builder.at = 1; return {}; }));
  await INV_LOGIC('signoff: homeowner also clearing another trade\'s builder sign-off - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.packetSignoff.general = {}; return {}; }));
  await INV_LOGIC('signoff: homeowner signing the builder\'s half of the same trade - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.packetSignoff.plumb.builder = { by: 'Ana Ruiz', at: 1791130000000 }; return {}; }));
  await INV_LOGIC('signoff: homeowner signing a trade that is not on the list - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.packetSignoff.pool = { homeowner: { by: 'Ana Ruiz', at: 1 } }; return {}; }));
  await INV_LOGIC('signoff: homeowner also writing the crew roster (memberInfo) - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.memberInfo[U.client].rpRole = 'owner'; return {}; }));
  await INV_LOGIC('signoff: homeowner also writing crew work (packetWork) - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, m => { m.packetWork = { plumb: { fp: 'x', ack: { at: 1 } } }; return {}; }));
  await INV_LOGIC('signoff: homeowner also promoting themselves to builder - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, () => ({ members: Object.assign({}, SO_MEMBERS, { [U.client]: 'builder' }) })));
  await INV_LOGIC('signoff: homeowner also changing a top-level field - DENIED by the rule',
    signPlumb(db.client, 'so29d', 29, () => ({ street: 'Elsewhere' })));
  await INV('signoff: builder still signs (nothing changed for builders)',
    setDoc(doc(db.builder, 'sites/so6'), { meta: Object.assign(soMeta(6), { packetSignoff: Object.assign(soMeta(6).packetSignoff, { elec: { builder: { by: 'Dean Walsh', at: 1791130000002 } } }) }), updatedAt: 3 }, { merge: true }), true);

  /* ══════════ SELECTIONS: homeowner allowlist (PR 0, R-1 prep) ══════════ */
  await INV('sel: (a) homeowner approves a full selection - 9 spec fields + 7 custom slots filled - ALLOWED',
    approveP(db.client, 's9a'), true);
  await INV('sel: 2.532.0 (Choice 1A) homeowner approves with no selok proof in the batch - DENIED',
    approveAs(db.client, 's9l'), false);
  await INV('sel: homeowner takes the final OK back (approved false, signed cleared) - ALLOWED',
    approveAs(db.client, 's9a', { approved: false, signed: null }), true);
  /* F10: what clientSaveSpec sends from 2.623.0: the whole record merged, the builder's lines exactly as the server has
     them, the answers in specAnswers keyed by slot id. */
  await INV('sel: homeowner answers their own questions (spec finish + specAnswers, builder lines unchanged) - ALLOWED',
    setDoc(doc(db.client, 'sites/liveA/sel/s9b'), {
      data: selRec({ spec: Object.assign({}, selRec().spec, { finish: 'Matte black' }), specAnswers: { c0: 'Cross handle' } }),
      updatedAt: 2, updatedBy: 'dev-client' }, { merge: true }), true);
  for (const [k, v, id] of [['price', -50000, 's9c'], ['allowance', 99999, 's9d'], ['cost', 0, 's9e'],
                            ['costLineId', 'cl_other', 's9f'], ['invoicedIn', null, 's9g']])
    await INV_RULE(`sel: (b) homeowner changing ${k} while approving - DENIED by the rule`, approveP(db.client, id, { [k]: v }));
  await INV('sel: homeowner marking it installed - DENIED', approveP(db.client, 's9h', { status: 'installed' }), false);
  await INV('sel: homeowner changing an install detail (rough-in) - DENIED',
    approveP(db.client, 's9i', { spec: Object.assign({}, selRec().spec, { roughin: '4 in centerset' }) }), false);
  await INV('sel: homeowner adding or dropping a custom slot - DENIED',
    approveP(db.client, 's9j', { specCustom: selRec().specCustom.slice(0, 6) }), false);
  /* F10 (was the PR 0 GAP): the builder's spec lines (specCustom) are the builder's alone. A homeowner's answers ride
     their own map, specAnswers, so one affectedKeys check holds every line with no slot-by-slot walk. Denials go
     through INV_RULE: refused by the rule itself, never by the 1,000-expression limit. */
  const slotSet = (i, v) => selRec().specCustom.map((c, j) => j === i ? Object.assign({}, c, { value: v }) : c);
  const ans = (n) => { const o = {}; for (let i = 0; i < n; i++) o['cs_' + i] = 'Answer ' + i; return o; };
  const clientSel = (id, over) => setDoc(doc(db.client, `sites/liveA/sel/${id}`),
    { data: selRec(over), updatedAt: 2, updatedBy: 'dev-client' }, { merge: true });
  await INV('sel: F10 homeowner answers a homeowner line in specAnswers (builder lines unchanged) - ALLOWED',
    clientSel('s10a', { specAnswers: { cs_handle: 'Cross handle', c5: 'Robe hook only' } }), true);
  await INV('sel: F10 homeowner approves with 40 answers, every spec field and every builder line filled - ALLOWED',
    approveP(db.client, 's10b', { specAnswers: ans(40) }), true);
  await INV('sel: F10 homeowner clears an answer to an empty string - ALLOWED',
    clientSel('s10a', { specAnswers: { cs_handle: '', c5: 'Robe hook only' } }), true);
  await INV_RULE('sel: F10 homeowner rewriting a builder custom slot (same count) - DENIED by the rule',
    clientSel('s10c', { specCustom: slotSet(3, 'none') }));
  await INV_RULE('sel: F10 homeowner rewriting a builder custom slot while approving - DENIED by the rule',
    approveP(db.client, 's10d', { specCustom: slotSet(4, 'none') }));
  await INV_RULE('sel: F10 homeowner writing an answer into a homeowner line of specCustom (the old shape) - DENIED by the rule',
    clientSel('s10e', { specCustom: slotSet(0, 'Cross handle') }));
  await INV_RULE('sel: F10 homeowner writing an answers map over 40 entries - DENIED by the rule',
    clientSel('s10f', { specAnswers: ans(41) }));
  await INV_RULE('sel: F10 homeowner writing specAnswers as a list - DENIED by the rule',
    clientSel('s10g', { specAnswers: ['Cross handle'] }));
  await INV('sel: F10 builder still edits the spec lines (nothing changed for builders)',
    setDoc(doc(db.builder, 'sites/liveA/sel/s10c'), { data: selRec({ specCustom: slotSet(3, '2x12 at 48 in'), specAnswers: { c0: '' } }),
      updatedAt: 3, updatedBy: 'dev-builder' }, { merge: true }), true);
  await INV('sel: homeowner adding a top-level field beside the record - DENIED',
    setDoc(doc(db.client, 'sites/liveA/sel/s9k'), { price: -50000 }, { merge: true }), false);
  await INV('sel: (c) homeowner creating a priced selection (-$50,000) - DENIED',
    setDoc(doc(db.client, 'sites/liveA/sel/s9new'), { data: { id: 99, room: 'Kitchen', cat: 'Appliances', item: 'Credit', status: 'selected', price: -50000 }, updatedAt: 1, updatedBy: 'dev-client' }), false);
  /* F-2 R2: money on sel is refused for every role, including builder. */
  await INV('sel: builder writing price on sel - DENIED (R2; money lives on selm)',
    setDoc(doc(db.builder, 'sites/liveA/sel/s9k'), { data: selRec({ price: 900 }), updatedAt: 3, updatedBy: 'dev-builder' }, { merge: true }), false);
  await INV('sel: builder writing sel without money keys - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/sel/s9k'), { data: selRec({ item: 'Updated package' }), updatedAt: 3, updatedBy: 'dev-builder' }, { merge: true }), true);
  /* Residual GAP: a leftover pre-migration sel that still carries money is
     still readable by crew (sel read is sMember()). R2 blocks new money
     writes on sel; migration + absorb clear live houses. sGap is that leftover. */
  await GAP('RESIDUAL: crew can still read leftover money on an unmigrated sel',
    getDoc(doc(db.sub, 'sites/liveA/sel/sGap')).then(r => {
      const d = (r.data() || {}).data || {};
      if (d.price !== 850 || d.allowance !== 1200) throw new Error('money not visible: ' + JSON.stringify(d).slice(0, 80));
    }), true);

  /* ══════════ COSTS (job costing — builder-only) ══════════ */
  await INV('costs: builder reads', getDoc(doc(db.builder, 'sites/liveA/costs/r1')), true);

  /* ══════════ 2.532.0 · SELECTION APPROVAL PROOF: selok (Choice 1A) ══════════
     A homeowner's Approve is one batch: the sel write plus its selok record. The record is created only by the homeowner,
     is append-only (no update, no delete for anyone), carries the server time, and matches the house's own selm price to
     the cent. A bare OK with no record is refused; taking an OK back needs nothing. */
  await INV('selok: homeowner approves: the sel write and their own selok (own uid, server time, matching price, name, snapshot) in one batch - ALLOWED',
    approveBatch(db.client, 'k1'), true);
  await INV('selok: ... the record is there, with the integer cents and the stamped name',
    getDoc(doc(db.client, sokPath('liveSel', 'k1'))).then(r => { const d = (r.data() || {}).data || {};
      if (d.priceC !== 85000 || d.allowanceC !== 120000 || d.approvedBy !== 'Ana Ruiz' || d.item !== 'Brushed brass package') throw new Error('wrong record ' + JSON.stringify(d).slice(0, 100)); }), true);
  await INV('selok: a house with no selm records price 0 - ALLOWED', sokCreate(db.client, 'kz', { priceC: 0, allowanceC: undefined }), true);
  await INV('selok: a price with no allowance - ALLOWED', sokCreate(db.client, 'kp', { allowanceC: undefined }), true);
  await INV('selok: a credit-style price must still match selm (a different sign) - DENIED', sokCreate(db.client, 'k2', { priceC: -85000 }), false);
  /* what a homeowner cannot forge (standalone create, so the denial is the selok rule itself) */
  const SOKBAD = [
    ['a backdated time (not the server clock)', 'k2', {}, { at: 1791200000000 }],
    ['another person\'s byUid', 'k2', {}, { byUid: U.builder2 }],
    ['no appV', 'k2', {}, { appV: null }],
    ['an empty appV', 'k2', {}, { appV: '' }],
    ['a name that is not theirs', 'k2', { approvedBy: 'Dean Walsh' }, {}],
    ['no name', 'k2', { approvedBy: '' }, {}],
    ['a price one cent high', 'k2', { priceC: 85001 }, {}],
    ['a price one cent low', 'k2', { priceC: 84999 }, {}],
    ['dollars in place of cents', 'k2', { priceC: 850 }, {}],
    ['a fractional cent price', 'k2', { priceC: 85000.5 }, {}],
    ['a price of 0 when the selm says 850', 'k2', { priceC: 0 }, {}],
    ['an allowance one cent off', 'k2', { allowanceC: 120001 }, {}],
    ['no allowance when the selection has one', 'k2', { allowanceC: undefined }, {}],
    ['an allowance on a selection that has none', 'kp', { allowanceC: 120000 }, {}],
    ['a price on a selection with no selm', 'kz', { priceC: 85000, allowanceC: undefined }, {}],
    ['a wrong item name', 'k2', { item: 'Chrome package' }, {}],
    ['a wrong category', 'k2', { cat: 'Lighting' }, {}],
    ['a wrong room', 'k2', { room: 'Garage' }, {}],
    ['an extra field in data (a dollar price)', 'k2', { price: 850 }, {}],
    ['an extra field beside data', 'k2', {}, { note: 'x' }],
    ['a spec that is not a map', 'k2', { spec: 'x' }, {}],
    ['a selId that is not the id', 'k2', { selId: 'k3' }, {}],
  ];
  for (const [what, id, over, outer] of SOKBAD)
    await INV_A1(`selok: homeowner creating one with ${what} - DENIED`, sokCreate(db.client, id, over, outer));
  await INV('selok: homeowner creating one for a selection that does not exist - DENIED', sokCreate(db.client, 'knone', { priceC: 0, allowanceC: undefined }), false);
  await INV_A1('selok: homeowner creating one under the wrong id (tappedAt does not match the id) - DENIED',
    setDoc(doc(db.client, sokPath('liveSel', 'k2', SOK_T + 7)), sokDoc(U.client, 'k2')));
  await INV_A1('selok: homeowner creating one with a tappedAt that is not a number - DENIED', sokCreate(db.client, 'k2', {}, { tappedAt: 'now' }));
  /* only the homeowner creates */
  for (const [who, d, uid] of [['owner builder', db.builder, U.builder], ['second builder (no money)', db.builder2, U.builder2],
    ['crew', db.sub, U.sub], ['stranger', db.stranger, U.stranger]])
    await INV_A1(`selok: ${who} creating one - DENIED`, setDoc(doc(d, sokPath('liveSel', 'k2')), sokDoc(uid, 'k2')));
  await INV('selok: the signed-out visitor creating one - DENIED', setDoc(doc(db.unauth, sokPath('liveSel', 'k2')), sokDoc(U.client, 'k2')), false);
  /* append-only: nobody updates or deletes a record, the owner included */
  for (const [who, d] of [['owner builder', db.builder], ['second builder', db.builder2], ['homeowner', db.client], ['crew', db.sub], ['stranger', db.stranger]]) {
    await INV_A1(`selok: ${who} updating a record (the price) - DENIED`, updateDoc(doc(d, sokPath('liveSel', 'k1')), { 'data.priceC': 1, updatedAt: 9 }));
    await INV_A1(`selok: ${who} deleting a record - DENIED`, deleteDoc(doc(d, sokPath('liveSel', 'k1'))));
  }
  await INV_A1('selok: the owner overwriting a record with setDoc - DENIED', setDoc(doc(db.builder, sokPath('liveSel', 'k1')), sokDoc(U.builder, 'k1')));
  await INV_A1('selok: the homeowner re-creating the same id with another price - DENIED', sokCreate(db.client, 'k1', { priceC: 90000 }));
  /* who reads */
  await INV('selok: owner builder reads', getDoc(doc(db.builder, sokPath('liveSel', 'k1'))), true);
  await INV('selok: a builder with the moneyJob gate reads', getDoc(doc(db.builder2, 'sites/liveGateJ/selok/k1-1')), true);
  await INV('selok: the homeowner reads', getDoc(doc(db.client, sokPath('liveSel', 'k1'))), true);
  await INV('selok: the homeowner lists the house\'s records', getDocs(collection(db.client, 'sites/liveSel/selok')), true);
  await INV('selok: a builder without the money gate DENIED read', getDoc(doc(db.builder2, sokPath('liveSel', 'k1'))), false);
  await INV('selok: a builder without the money gate DENIED listing', getDocs(collection(db.builder2, 'sites/liveSel/selok')), false);
  await INV('selok: crew DENIED read', getDoc(doc(db.sub, sokPath('liveSel', 'k1'))), false);
  await INV('selok: crew DENIED listing', getDocs(collection(db.sub, 'sites/liveSel/selok')), false);
  await INV('selok: a stranger DENIED read', getDoc(doc(db.stranger, sokPath('liveSel', 'k1'))), false);
  await INV('selok: the signed-out visitor DENIED read', getDoc(doc(db.unauth, sokPath('liveSel', 'k1'))), false);
  await INV('selok: a builder on another house DENIED read', getDoc(doc(db.otherBuilder, sokPath('liveSel', 'k1'))), false);
  /* Choice 1A: a bare OK is refused; taking one back is not */
  await INV('selok 1A: homeowner approves on sel with NO selok - DENIED', approveBatch(db.client, 'k4', { noProof: true }), false);
  await INV('selok 1A: ... and nothing was written (still not approved)',
    getDoc(doc(db.client, 'sites/liveSel/sel/k4')).then(r => { if ((r.data().data || {}).approved) throw new Error('approved'); }), true);
  await INV('selok 1A: homeowner approves with a proof for a different selection - DENIED',
    approveBatch(db.client, 'k4', { path: sokPath('liveSel', 'k5'), data: { selId: 'k5' } }), false);
  await INV('selok 1A: homeowner approves with a proof whose tappedAt is not the sel approvedAt - DENIED',
    approveBatch(db.client, 'k4', { t: SOK_T, pt: SOK_T + 1 }), false);
  await INV('selok 1A: homeowner approves with a proof that was refused for its price (stale phone) - DENIED',
    approveBatch(db.client, 'k4', { data: { priceC: 70000 } }), false);
  await INV('selok 1A: homeowner approves with no approvedAt - DENIED',
    approveBatch(db.client, 'k4', { sel: { approvedAt: null }, noProof: true }), false);
  await INV('selok 1A: homeowner approves with a proof that is not stamped (a phone clock) - DENIED',
    approveBatch(db.client, 'k4', { outer: { at: 1791200000000 } }), false);
  await INV('selok 1A: homeowner approves a second selection in one batch with its own proof - ALLOWED', approveBatch(db.client, 'k5'), true);
  await INV('selok 1A: removing the OK needs no proof - ALLOWED',
    setDoc(doc(db.client, 'sites/liveSel/sel/k5'), { data: selRec({ approved: false, approvedAt: null, signed: null }), updatedAt: 3, updatedBy: 'dev-client' }, { merge: true }), true);
  await INV('selok 1A: ... the proof of the removed OK stays', getDoc(doc(db.client, sokPath('liveSel', 'k5'))).then(r => { if (!r.exists()) throw new Error('gone'); }), true);
  await INV('selok 1A: ... putting the same approval back with no new proof (replaying the old record) - DENIED',
    approveBatch(db.client, 'k5', { noProof: true }), false);
  await INV('selok 1A: ... a fresh approval with a fresh record (a new tap time) - ALLOWED', approveBatch(db.client, 'k5', { t: SOK_T + 60000 }), true);
  await INV('selok 1A: ... both records are there', getDocs(collection(db.client, 'sites/liveSel/selok')).then(q => {
    const ids = q.docs.map(x => x.id); if (!ids.includes('k5-' + SOK_T) || !ids.includes('k5-' + (SOK_T + 60000))) throw new Error(ids.join()); }), true);
  await INV('selok 1A: approved again with only the flag (approvedAt as it was) - DENIED',
    setDoc(doc(db.client, 'sites/liveSel/sel/k6'), { data: selRec({ approved: true, approvedAt: SOK_T, signed: SOK_SIGNED }), updatedAt: 3, updatedBy: 'dev-client' }, { merge: true }), false);
  await INV('selok 1A: answering their own questions on an approved selection needs no new proof - ALLOWED',
    setDoc(doc(db.client, 'sites/liveSel/sel/k5'), { data: selRec({ approved: true, approvedAt: SOK_T + 60000, signed: SOK_SIGNED, spec: Object.assign({}, selRec().spec, { finish: 'Matte black' }) }), updatedAt: 4, updatedBy: 'dev-client' }, { merge: true }), true);
  /* the builder keeps working exactly as before: price edit, OK reset, then a new approval at the new price */
  await INV('selok: builder edits the live selm price (850 to 900) - ALLOWED (unchanged)',
    setDoc(doc(db.builder, 'sites/liveSel/selm/k1'), Object.assign(SELM_DOC({ selId: 'k1', price: 900 }), A2S(U.builder)), { merge: true }), true);
  await INV('selok: builder resets the OK on the sel as the app does - ALLOWED (unchanged)',
    setDoc(doc(db.builder, 'sites/liveSel/sel/k1'), { data: selRec({ approved: false, signed: null, approvedAt: null }), updatedAt: 5, updatedBy: 'dev-builder' }, { merge: true }), true);
  await INV('selok: builder edits the live item name on the sel - ALLOWED (unchanged)',
    setDoc(doc(db.builder, 'sites/liveSel/sel/k3'), { data: selRec({ item: 'Updated package' }), updatedAt: 5, updatedBy: 'dev-builder' }, { merge: true }), true);
  await INV('selok: ... a phone that still shows the old price (850) is refused: stale price - DENIED',
    approveBatch(db.client, 'k1', { t: SOK_T + 120000 }), false);
  await INV('selok: ... a phone that still shows the old item name is refused - DENIED',
    approveBatch(db.client, 'k3', { t: SOK_T + 120000, sel: { item: 'Updated package' } }), false);
  await INV('selok: ... the new price (900) approves with a new record - ALLOWED',
    approveBatch(db.client, 'k1', { t: SOK_T + 120000, data: { priceC: 90000 } }), true);
  await INV('selok: ... the first record still holds the first agreed price',
    getDoc(doc(db.builder, sokPath('liveSel', 'k1'))).then(r => { if (r.data().data.priceC !== 85000) throw new Error('changed'); }), true);
  await INV('selok: ... and the new one holds the new price',
    getDoc(doc(db.builder, sokPath('liveSel', 'k1', SOK_T + 120000))).then(r => { if (r.data().data.priceC !== 90000) throw new Error('wrong'); }), true);
  /* old records: nothing is required to gain a field, nothing blocks */
  await INV('selok old: an old approval (only approved / approvedAt / signed) is read by the homeowner', getDoc(doc(db.client, 'sites/liveSel/sel/kold')), true);
  await INV('selok old: ... and by crew, as before', getDoc(doc(db.sub, 'sites/liveSel/sel/kold')), true);
  await INV('selok old: the builder branch still updates it as before (no proof needed)',
    setDoc(doc(db.builder, 'sites/liveSel/sel/kold'), { data: selRec({ approved: true, approvedAt: 1700000000000, signed: SOK_SIGNED, note: 'Builder note' }), updatedAt: 6, updatedBy: 'dev-builder' }, { merge: true }), true);
  await INV('selok old: the homeowner answers a question on it with no proof - ALLOWED',
    setDoc(doc(db.client, 'sites/liveSel/sel/kold'), { data: selRec({ approved: true, approvedAt: 1700000000000, signed: SOK_SIGNED, note: 'Builder note', spec: Object.assign({}, selRec().spec, { finish: 'Chrome' }) }), updatedAt: 7, updatedBy: 'dev-client' }, { merge: true }), true);
  await INV('selok old: the homeowner can still remove an old OK - ALLOWED',
    setDoc(doc(db.client, 'sites/liveSel/sel/kold2'), { data: selRec({ approved: false, approvedAt: null, signed: null }), updatedAt: 7, updatedBy: 'dev-client' }, { merge: true }), true);
  await INV('selok old: ... and approving it again needs the proof - bare DENIED', approveBatch(db.client, 'kold2', { noProof: true, t: SOK_T + 5 }), false);
  await INV('selok old: ... with the proof - ALLOWED', approveBatch(db.client, 'kold2', { t: SOK_T + 5 }), true);
  /* GAPs: said out loud so nobody is surprised */
  await GAP('2.532.0: the builder can still write sel.approved itself (that flag is not locked here)',
    setDoc(doc(db.builder, 'sites/liveSel/sel/k8'), { data: selRec({ approved: true, approvedAt: SOK_T, signed: SOK_SIGNED }), updatedAt: 8, updatedBy: 'dev-builder' }, { merge: true }), true);
  await GAP('2.532.0: the spec snapshot in a record is kept as written but is not cross-checked against the live spec',
    sokCreate(db.client, 'k9', { spec: { finish: 'Something the builder never offered' }, specCustom: [{ label: 'x', value: 'y' }] }), true);
  await INV('costs: builder writes', setDoc(doc(db.builder, 'sites/liveA/costs/c2'), Object.assign({ line: 'Framing', budget: 42000 }, A2S(U.builder))), true);
  await INV('costs: sub DENIED write', setDoc(doc(db.sub, 'sites/liveA/costs/c3'), { x: 1 }), false);
  await INV('costs: client DENIED write', setDoc(doc(db.client, 'sites/liveA/costs/c4'), { x: 1 }), false);
  await INV('costs: stranger DENIED everything', getDoc(doc(db.stranger, 'sites/liveA/costs/r1')), false);
  await INV('costs: sub DENIED read (margin privacy)', getDoc(doc(db.sub, 'sites/liveA/costs/r1')), false);
  await INV('costs: client DENIED read', getDoc(doc(db.client, 'sites/liveA/costs/r1')), false);

  /* Costs follow the money gate: a builder on the roster without it is
     refused, the same builder with moneyJob gets in. */
  await INV('costs: builder without the money gate DENIED read', getDoc(doc(db.builder2, 'sites/liveGate/costs/r1')), false);
  await INV('costs: builder without the money gate DENIED write', setDoc(doc(db.builder2, 'sites/liveGate/costs/c2'), { x: 1 }), false);
  await INV('costs: builder with moneyJob reads', getDoc(doc(db.builder2, 'sites/liveGateJ/costs/r1')), true);

  /* ══════════ F-2 R: INVOICES (inv) and SELECTION MONEY (selm) ══════════
     Additive: new collections only. The house doc and sel are untouched here
     (R2 refuses meta.invoices and money on sel, and adds the homeowner's
     invoice approve). Read: builder with moneyOk() or the homeowner. Write:
     builder with moneyOk() only. */
  for (const [c, id, mk] of [['inv', 'inv_r1', INV_DOC], ['selm', 's9a', SELM_DOC]]) {
    const at = (d, site, docId) => doc(d, `sites/${site}/${c}/${docId || id}`);
    // builder who passes moneyOk(): full create / read / update / delete
    await INV(`${c}: builder (owner) reads`, getDoc(at(db.builder, 'liveA')), true);
    await INV(`${c}: builder (owner) lists`, getDocs(collection(db.builder, `sites/liveA/${c}`)), true);
    await INV(`${c}: builder (owner) creates`, setDoc(at(db.builder, 'liveA', 'n1'), Object.assign(mk({ id: 'n1', status: 'draft' }), A2S(U.builder))), true);
    await INV(`${c}: builder (owner) updates`, updateDoc(at(db.builder, 'liveA', 'n1'), Object.assign({ 'data.amount': 1, updatedAt: 2 }, A2S(U.builder))), true);
    await INV(`${c}: builder (owner) deletes`, deleteDoc(at(db.builder, 'liveA', 'n1')), true);
    await INV(`${c}: builder with moneyJob reads`, getDoc(at(db.builder2, 'liveGateJ')), true);
    await INV(`${c}: builder with moneyJob creates`, setDoc(at(db.builder2, 'liveGateJ', 'n2'), Object.assign(mk({ status: 'draft' }), A2S(U.builder2))), true);
    await INV(`${c}: builder with moneyJob updates`, updateDoc(at(db.builder2, 'liveGateJ', 'n2'), Object.assign({ updatedAt: 3 }, A2S(U.builder2))), true);
    await INV(`${c}: builder with moneyJob deletes`, deleteDoc(at(db.builder2, 'liveGateJ', 'n2')), true);
    // builder on the roster without the money gate: refused, same as costs
    await INV(`${c}: builder without the money gate DENIED read`, getDoc(at(db.builder2, 'liveGate')), false);
    await INV(`${c}: builder without the money gate DENIED list`, getDocs(collection(db.builder2, `sites/liveGate/${c}`)), false);
    await INV(`${c}: builder without the money gate DENIED create`, setDoc(at(db.builder2, 'liveGate', 'n3'), mk()), false);
    await INV(`${c}: builder without the money gate DENIED update`, updateDoc(at(db.builder2, 'liveGate'), { updatedAt: 9 }), false);
    await INV(`${c}: builder without the money gate DENIED delete`, deleteDoc(at(db.builder2, 'liveGate')), false);
    // homeowner: reads; create/delete denied; incomplete update denied
    // (full clientInvOk suite is the R2 block below — only for inv)
    await INV(`${c}: homeowner reads`, getDoc(at(db.client, 'liveA')), true);
    /* #6 (batch 3): the homeowner's invoice listener names the statuses it may see */
    await INV(`${c}: homeowner lists`, getDocs(c === 'inv' ? query(collection(db.client, `sites/liveA/${c}`), where('data.status', 'in', ['sent', 'approved', 'paid', 'void'])) : collection(db.client, `sites/liveA/${c}`)), true);
    await INV(`${c}: homeowner DENIED create`, setDoc(at(db.client, 'liveA', 'n4'), mk()), false);
    await INV(`${c}: homeowner DENIED update (incomplete / not clientInvOk)`, updateDoc(at(db.client, 'liveA'), { 'data.status': 'approved', updatedAt: 9 }), false);
    await INV(`${c}: homeowner DENIED delete`, deleteDoc(at(db.client, 'liveA')), false);
    // crew: nothing
    await INV(`${c}: crew DENIED read`, getDoc(at(db.sub, 'liveA')), false);
    await INV(`${c}: crew DENIED list`, getDocs(collection(db.sub, `sites/liveA/${c}`)), false);
    await INV(`${c}: crew DENIED create`, setDoc(at(db.sub, 'liveA', 'n5'), mk()), false);
    await INV(`${c}: crew DENIED update`, updateDoc(at(db.sub, 'liveA'), { updatedAt: 9 }), false);
    await INV(`${c}: crew DENIED delete`, deleteDoc(at(db.sub, 'liveA')), false);
    // stranger, other builder, signed out
    await INV(`${c}: stranger DENIED read`, getDoc(at(db.stranger, 'liveA')), false);
    await INV(`${c}: stranger DENIED write`, setDoc(at(db.stranger, 'liveA', 'n6'), mk()), false);
    await INV(`${c}: other house's builder DENIED read`, getDoc(at(db.otherBuilder, 'liveA')), false);
    await INV(`${c}: other house's builder DENIED write`, setDoc(at(db.otherBuilder, 'liveA', 'n7'), mk()), false);
    await INV(`${c}: unauth DENIED read`, getDoc(at(db.unauth, 'liveA')), false);
  }
  /* ══════════ Peter 12/25: the builder's half of a selection's money (selmPriv) ══════════
     What an item costs against its allowance (cost, costC) and its budget line (costLineId) are the builder's. selm is read by
     the homeowner, so a selm write that carries any of them is refused, and selmPriv is read and written only by a builder
     with money, with those keys and no other. */
  {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      for (const site of ['liveA', 'liveGate', 'liveGateJ']) await setDoc(doc(ctx.firestore(), `sites/${site}/selmPriv/s9a`), SELP_DOC());
    });
    const at = (d, site, id) => doc(d, `sites/${site}/selmPriv/${id || 's9a'}`);
    const own = (uid, over) => Object.assign(SELP_DOC(over), A2S(uid));
    for (const [k, v] of [['cost', 640], ['cost', null], ['costC', 64000], ['costLineId', 'cl_x']]) {
      await INV_RULE(`selm split: builder creates selm with ${k} (${v}) - DENIED`,
        setDoc(doc(db.builder, `sites/liveA/selm/sp_${k}`), Object.assign(SELM_DOC({ [k]: v }), A2S(U.builder))));
      await INV_RULE(`selm split: builder updates selm with ${k} (${v}) - DENIED`,
        setDoc(doc(db.builder, 'sites/liveA/selm/s9a'), Object.assign(SELM_DOC({ [k]: v }), A2S(U.builder))));
    }
    await INV('selm split: builder replaces selm with what the homeowner is charged and shown - ALLOWED',
      setDoc(doc(db.builder, 'sites/liveA/selm/s9a'), Object.assign(SELM_DOC(), A2S(U.builder))), true);
    await INV('selm split: homeowner still reads selm', getDoc(doc(db.client, 'sites/liveA/selm/s9a')), true);
    await INV('selmPriv: builder (owner) reads and lists', Promise.all([getDoc(at(db.builder, 'liveA')), getDocs(collection(db.builder, 'sites/liveA/selmPriv'))]), true);
    await INV('selmPriv: builder (owner) creates', setDoc(at(db.builder, 'liveA', 'n1'), own(U.builder, { id: 'n1', costC: 64000 })), true);
    await INV('selmPriv: builder (owner) updates', setDoc(at(db.builder, 'liveA', 'n1'), own(U.builder, { id: 'n1', cost: 700 })), true);
    await INV('selmPriv: builder (owner) deletes', deleteDoc(at(db.builder, 'liveA', 'n1')), true);
    await INV('selmPriv: builder with moneyJob reads and writes', Promise.all([getDoc(at(db.builder2, 'liveGateJ')), setDoc(at(db.builder2, 'liveGateJ', 'n2'), own(U.builder2))]), true);
    await INV_RULE('selmPriv: a key that is not the builder half (price) - DENIED', setDoc(at(db.builder, 'liveA', 'n3'), own(U.builder, { price: 850 })));
    await INV_RULE('selmPriv: a write with no person or server time on it - DENIED', setDoc(at(db.builder, 'liveA', 'n4'), SELP_DOC()));
    for (const [who, d, uid, site] of [['homeowner', db.client, U.client, 'liveA'], ['crew', db.sub, U.sub, 'liveA'], ['builder without the money gate', db.builder2, U.builder2, 'liveGate'],
      ['stranger', db.stranger, U.stranger, 'liveA'], ['other house\'s builder', db.otherBuilder, U.otherBuilder, 'liveA']]) {
      await INV(`selmPriv: ${who} DENIED read`, getDoc(at(d, site)), false);
      await INV(`selmPriv: ${who} DENIED list`, getDocs(collection(d, `sites/${site}/selmPriv`)), false);
      await INV(`selmPriv: ${who} DENIED create`, setDoc(at(d, site, 'n5'), own(uid || 'x')), false);
      await INV(`selmPriv: ${who} DENIED update`, setDoc(at(d, site), own(uid || 'x', { cost: 1 })), false);
      await INV(`selmPriv: ${who} DENIED delete`, deleteDoc(at(d, site)), false);
    }
    await INV('selmPriv: signed out DENIED read', getDoc(at(db.unauth, 'liveA')), false);
  }
  /* ══════════ A kept version of an amount (app/plumb.js, KEPT_SUB) ══════════
     When two phones change one amount, the server's stays and the other is kept as "Your version". The list it is kept in is
     read from the app itself, so the app cannot start keeping amounts in a list these rules open to a builder without money.
     The same record in the notes list stays readable by every builder on the house, as a note always was. */
  {
    const APP = fs.readFileSync('app/plumb.js', 'utf8');
    const LIST = (/const KEPT_SUB='(\w+)'/.exec(APP) || [])[1] || 'items';
    const kept = (over) => ({ data: Object.assign({ id: 'kp_1', kind: 'kept', status: 'kept', of: 'draws', cap: 'Your version: Payment stage Framing \u00b7 $29,000.00', by: 'Dean Walsh', t: 1 }, over || {}), updatedAt: 1, updatedBy: 'dev-builder', updatedByUid: U.builder });
    const line = { id: 'kp_3', status: 'keptCost', of: 'costs', cap: 'Your version: Budget line \u00b7 Framing \u00b7 Budget $4,500.00' };
    const inv = { id: 'kp_2', status: 'keptInv', of: 'inv', cap: 'Your version: Draft invoice Cabinets \u00b7 $900.00' };
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      for (const site of ['liveA', 'liveGate', 'liveGateJ']) for (const o of [{}, inv, line]) await setDoc(doc(ctx.firestore(), `sites/${site}/${LIST}/${o.id || 'kp_1'}`), kept(o));
    });
    const at = (d, site, id) => doc(d, `sites/${site}/${LIST}/${id || 'kp_1'}`), all = (d, site) => collection(d, `sites/${site}/${LIST}`);
    await INV('kept amounts: the app names the list it keeps them in, and it is not the notes list', LIST === 'items' ? Promise.reject(new Error('the app keeps amounts in ' + LIST)) : Promise.resolve(), true);
    await INV('kept amounts: the app keeps budget lines, logged costs and contracts there too, with the status asked for below', /sub:'costs',key:r=>String\(r\.id\),two:'money'/.test(APP) && /of==='costs'\?'keptCost'/.test(APP) ? Promise.resolve() : Promise.reject(new Error('the app does not keep a budget line in Money')), true);
    await INV('kept amounts: the owner reads and lists them', Promise.all([getDoc(at(db.builder, 'liveA')), getDocs(all(db.builder, 'liveA'))]), true);
    await INV('kept amounts: the owner saves one, saves it again (a replay) and deletes it', (async () => { for (let i = 0; i < 2; i++) await setDoc(at(db.builder, 'liveA', 'kp_n'), kept({ id: 'kp_n' }), { merge: true }); await deleteDoc(at(db.builder, 'liveA', 'kp_n')); })(), true);
    await INV('kept amounts: a builder with Money reads and saves', Promise.all([getDoc(at(db.builder2, 'liveGateJ')), getDoc(at(db.builder2, 'liveGateJ', 'kp_3')), setDoc(at(db.builder2, 'liveGateJ', 'kp_m'), kept({ id: 'kp_m' })), setDoc(at(db.builder2, 'liveGateJ', 'kp_l'), kept(Object.assign({}, line, { id: 'kp_l' })))]), true);
    await INV('kept amounts: a builder with Money and without Invoices can ask for exactly the ones that are not an invoice\u2019s, as the app does',
      getDocs(query(all(db.builder2, 'liveGateJ'), where('data.status', 'in', ['review', 'filed', 'kept', 'keptCost']))).then((s) => { if (!s.size || s.docs.some((d) => d.data().data.of === 'inv')) throw new Error('got ' + s.docs.map((d) => d.id).join()); }), true);
    for (const [who, d, site] of [['a builder without Money', db.builder2, 'liveGate'], ['a crew', db.sub, 'liveA'], ['the homeowner', db.client, 'liveA'], ['a stranger', db.stranger, 'liveA'], ['another house\u2019s builder', db.otherBuilder, 'liveA'], ['nobody signed in', db.unauth, 'liveA']]) {
      for (const [id, what] of [['kp_1', 'a payment stage'], ['kp_2', 'an invoice'], ['kp_3', 'a budget line']]) await INV(`kept amounts: ${who} DENIED read (${what})`, getDoc(at(d, site, id)), false);
      await INV(`kept amounts: ${who} DENIED list`, getDocs(all(d, site)), false);
      await INV(`kept amounts: ${who} DENIED list of the kept ones only`, getDocs(query(all(d, site), where('data.status', '==', 'kept'))), false);
      await INV(`kept amounts: ${who} DENIED list of the kept budget lines, logged costs and contracts`, getDocs(query(all(d, site), where('data.status', '==', 'keptCost'))), false);
      await INV(`kept amounts: ${who} DENIED save`, setDoc(at(d, site, 'kp_x'), kept({ id: 'kp_x' })), false);
      await INV(`kept amounts: ${who} DENIED change`, setDoc(at(d, site), kept({ cap: 'x' })), false);
      await INV(`kept amounts: ${who} DENIED delete`, deleteDoc(at(d, site)), false);
    }
    /* an older one saved as a note: a Money builder's phone replaces the note, history and all (keptStub) */
    const note = (over) => ({ data: Object.assign({ id: 901, cap: 'needs 3 new outlets', area: 'Whole House', crew: '', issue: false, t: 1, day: 0, share: false, see: [], by: 'Dean Walsh' }, over || {}), updatedAt: 1, updatedBy: 'dev-builder', updatedByUid: U.builder });
    await testEnv.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'sites/liveGateJ/items/901'), note({ cap: 'Your version: Payment stage Framing \u00b7 $29,000.00', edits: [{ t: 1, snap: { cap: '$1.00' } }] })); await setDoc(doc(ctx.firestore(), 'sites/liveGate/items/902'), note({ id: 902 })); });
    await INV('kept amounts: a Money builder replaces an older one in the notes with a line that has no amount and no history', (async () => {
      await setDoc(doc(db.builder2, 'sites/liveGateJ/items/901'), note({ cap: 'Your version is in Money', moved: 'money', deletedAt: 2, deletedBy: '' }));
      const s = JSON.stringify((await getDoc(doc(db.builder2, 'sites/liveGateJ/items/901'))).data()); if (/\$/.test(s)) throw new Error('an amount is left: ' + s); })(), true);
    await INV('kept notes: a builder without Money still reads and lists ordinary notes', Promise.all([getDoc(doc(db.builder2, 'sites/liveGate/items/902')), getDocs(collection(db.builder2, 'sites/liveGate/items'))]), true);
  }
  /* ══════════ 2.529.0 SIMPLE DRAWS: payment stages (draws) ══════════
     One record per stage, {data, updatedAt, updatedBy} plus the money stamp (byUid, at, appV, tappedAt). Only a builder who
     passes moneyOk() reads or writes them; crews, the homeowner and strangers get nothing. Amount is whole cents, above zero.
     A billed stage cannot change its amount or title until it is freed (status back to open); billing and freeing are allowed. */
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adb = ctx.firestore();
    const stage = (over) => ({ data: Object.assign({ id: 'dr_open', order: 1, title: 'Slab poured', amountC: 4200000,
      note: '', status: 'open', invoiceId: null, billedAt: null }, over || {}), updatedAt: 1, updatedBy: 'dev-builder' });
    for (const site of ['liveA', 'liveGate', 'liveGateJ']) {
      await setDoc(doc(adb, `sites/${site}/draws/dr_open`), stage());
      await setDoc(doc(adb, `sites/${site}/draws/dr_billed`), stage({ id: 'dr_billed', order: 2, title: 'Framing', amountC: 1000000, status: 'billed', invoiceId: 'inv_x', billedAt: 1 }));
    }
  });
  const DR = (d, site, id) => doc(d, `sites/${site}/draws/${id}`);
  const DRDOC = (over) => ({ data: Object.assign({ id: 'dr_new', order: 3, title: 'Drywall', amountC: 250000, note: '',
    status: 'open', invoiceId: null, billedAt: null }, over || {}), updatedAt: 2, updatedBy: 'dev-builder' });
  // the builder who owns the house
  await INV('draws: builder (owner) reads', getDoc(DR(db.builder, 'liveA', 'dr_open')), true);
  await INV('draws: builder (owner) lists', getDocs(collection(db.builder, 'sites/liveA/draws')), true);
  await INV('draws: builder (owner) creates a stamped stage', setDoc(DR(db.builder, 'liveA', 'dr_new'), Object.assign(DRDOC(), A2S(U.builder))), true);
  await INV('draws: builder (owner) edits an open stage', updateDoc(DR(db.builder, 'liveA', 'dr_new'), Object.assign({ 'data.amountC': 260000, 'data.title': 'Drywall hung', updatedAt: 3 }, A2S(U.builder))), true);
  await INV('draws: builder (owner) bills an open stage (status, invoiceId, billedAt)', updateDoc(DR(db.builder, 'liveA', 'dr_open'), Object.assign({ 'data.status': 'billed', 'data.invoiceId': 'inv_y', 'data.billedAt': 5, updatedAt: 4 }, A2S(U.builder))), true);
  await INV('draws: builder (owner) deletes an open stage', deleteDoc(DR(db.builder, 'liveA', 'dr_new')), true);
  await INV('draws: builder with moneyJob reads and creates', Promise.all([getDoc(DR(db.builder2, 'liveGateJ', 'dr_open')),
    setDoc(DR(db.builder2, 'liveGateJ', 'dr_j'), Object.assign(DRDOC({ id: 'dr_j' }), A2S(U.builder2)))]), true);
  // a builder without money access
  await INV('draws: builder without money access DENIED read', getDoc(DR(db.builder2, 'liveGate', 'dr_open')), false);
  await INV('draws: builder without money access DENIED list', getDocs(collection(db.builder2, 'sites/liveGate/draws')), false);
  await INV('draws: builder without money access DENIED create', setDoc(DR(db.builder2, 'liveGate', 'dr_n'), Object.assign(DRDOC(), A2S(U.builder2))), false);
  await INV('draws: builder without money access DENIED update', updateDoc(DR(db.builder2, 'liveGate', 'dr_open'), Object.assign({ 'data.note': 'x', updatedAt: 9 }, A2S(U.builder2))), false);
  await INV('draws: builder without money access DENIED delete', deleteDoc(DR(db.builder2, 'liveGate', 'dr_open')), false);
  // homeowner, crew, stranger, other house's builder, signed out: nothing, read or write
  for (const [who, d] of [['homeowner', db.client], ['crew', db.sub], ['stranger', db.stranger], ["other house's builder", db.otherBuilder], ['signed-out', db.unauth]]) {
    const uid = d === db.client ? U.client : d === db.sub ? U.sub : d === db.stranger ? U.stranger : d === db.otherBuilder ? U.otherBuilder : 'nobody';
    await INV(`draws: ${who} DENIED read`, getDoc(DR(d, 'liveA', 'dr_billed')), false);
    await INV(`draws: ${who} DENIED list`, getDocs(collection(d, 'sites/liveA/draws')), false);
    await INV(`draws: ${who} DENIED create`, setDoc(DR(d, 'liveA', 'dr_x'), Object.assign(DRDOC(), A2S(uid))), false);
    await INV(`draws: ${who} DENIED update`, updateDoc(DR(d, 'liveA', 'dr_billed'), Object.assign({ 'data.note': 'x', updatedAt: 9 }, A2S(uid))), false);
    await INV(`draws: ${who} DENIED delete`, deleteDoc(DR(d, 'liveA', 'dr_billed')), false);
  }
  // the stamp (byUid, at, appV) is required
  await INV('draws: create without the stamp DENIED', setDoc(DR(db.builder, 'liveA', 'dr_s1'), DRDOC({ id: 'dr_s1' })), false);
  await INV('draws: create with another person\'s byUid DENIED', setDoc(DR(db.builder, 'liveA', 'dr_s2'), Object.assign(DRDOC({ id: 'dr_s2' }), A2S(U.builder2))), false);
  await INV('draws: create with a client clock (not the server time) DENIED', setDoc(DR(db.builder, 'liveA', 'dr_s3'), Object.assign(DRDOC({ id: 'dr_s3' }), A2S(U.builder), { at: 1791200000000 })), false);
  await INV('draws: create without appV DENIED', setDoc(DR(db.builder, 'liveA', 'dr_s4'), Object.assign(DRDOC({ id: 'dr_s4' }), A2S(U.builder), { appV: '' })), false);
  await INV('draws: update without the stamp DENIED', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), { 'data.note': 'x', updatedAt: 9 }), false);
  // whole cents only, above zero
  for (const [label, amountC] of [['negative', -100], ['zero', 0], ['a fraction of a cent', 10.5], ['a string', '100']])
    await INV(`draws: ${label} amount DENIED`, setDoc(DR(db.builder, 'liveA', 'dr_bad'), Object.assign(DRDOC({ id: 'dr_bad', amountC }), A2S(U.builder))), false);
  await INV('draws: one cent ALLOWED', setDoc(DR(db.builder, 'liveA', 'dr_pen'), Object.assign(DRDOC({ id: 'dr_pen', amountC: 1 }), A2S(U.builder))), true);
  await INV('draws: a stage with no name DENIED', setDoc(DR(db.builder, 'liveA', 'dr_bad'), Object.assign(DRDOC({ id: 'dr_bad', title: '' }), A2S(U.builder))), false);
  await INV('draws: a status other than open or billed DENIED', setDoc(DR(db.builder, 'liveA', 'dr_bad'), Object.assign(DRDOC({ id: 'dr_bad', status: 'paid' }), A2S(U.builder))), false);
  // a billed stage is locked
  await INV('draws: billed stage amount cannot change', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), Object.assign({ 'data.amountC': 1, updatedAt: 6 }, A2S(U.builder))), false);
  await INV('draws: billed stage title cannot change', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), Object.assign({ 'data.title': 'Renamed', updatedAt: 6 }, A2S(U.builder))), false);
  await INV('draws: billed stage cannot be deleted', deleteDoc(DR(db.builder, 'liveA', 'dr_billed')), false);
  await INV('draws: a billed stage can still be reordered or its note changed', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), Object.assign({ 'data.order': 1, 'data.note': 'Due Friday', updatedAt: 6 }, A2S(U.builder))), true);
  await INV('draws: freeing a billed stage (void) is allowed', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), Object.assign({ 'data.status': 'open', 'data.invoiceId': null, 'data.billedAt': null, updatedAt: 7 }, A2S(U.builder))), true);
  await INV('draws: once freed, the amount can change again', updateDoc(DR(db.builder, 'liveA', 'dr_billed'), Object.assign({ 'data.amountC': 900000, updatedAt: 8 }, A2S(U.builder))), true);
  await INV('draws: once freed, it can be deleted', deleteDoc(DR(db.builder, 'liveA', 'dr_billed')), true);

  /* #40 stays stripped: a homeowner still cannot write invoices onto the house
     doc (clientHouseOk has no invoices key). */
  await INV_LOGIC('F-2 R: homeowner writing meta.invoices on the house - DENIED by the rule (no #40 allow)',
    signPlumb(db.client, 'so29d', 29, m => { m.invoices = [{ id: 'inv_r1', status: 'approved', amount: 18500 }]; return {}; }));

  /* ══════════ F-2 R2: LOCK meta.invoices + sel money; F-1 clientInvOk ══════════ */
  const invBody = (over) => Object.assign({ id: 'inv_r1', num: 3, status: 'sent', amount: 18500,
    lines: [{ label: 'Draw 3: framing', amount: 18500 }] }, over || {});
  /* 2.481.0 stamps the homeowner's Approve (A2); stamp=null replays the 2.480.0 shape. */
  const invWrite = (d, id, data, at, stamp) => setDoc(doc(d, `sites/liveA/inv/${id}`), Object.assign({
    data, updatedAt: at || 2, updatedBy: 'dev-client' }, stamp === null ? {} : (stamp || A2S(d === db.client ? U.client : d === db.sub ? U.sub : 'uid-authed-stranger'))), { merge: true });
  const houseMeta = (d, invoices) => setDoc(doc(d, 'sites/liveA'), {
    meta: { invoices }, updatedAt: 9, updatedBy: 'dev-builder', updatedByUid: U.builder,
  }, { merge: true });

  // 1. Refuse non-empty meta.invoices; allow empty clear
  await INV_LOGIC('R2: owner writing non-empty meta.invoices - DENIED',
    houseMeta(db.builder, [{ id: 'inv_x', status: 'sent', amount: 100 }]));
  await INV_LOGIC('R2: builder writing non-empty meta.invoices - DENIED',
    houseMeta(db.builder2, [{ id: 'inv_y', status: 'draft', amount: 50 }]));
  await INV('R2: owner writing meta.invoices: [] - ALLOWED (leftover clear)',
    houseMeta(db.builder, []), true);

  // 2. Refuse money fields on sel for every role; selm still takes money
  for (const [k, v] of [['price', 0], ['allowance', 100], ['cost', 50], ['costLineId', 'cl_x'], ['invoicedIn', 'inv_z']]) {
    await INV(`R2: builder create sel with ${k} - DENIED`,
      setDoc(doc(db.builder, 'sites/liveA/sel/r2c_' + k), { data: selRec({ [k]: v }), updatedAt: 1, updatedBy: 'dev-builder' }), false);
    await INV(`R2: builder update sel with ${k} - DENIED`,
      setDoc(doc(db.builder, 'sites/liveA/sel/s9a'), { data: selRec({ [k]: v }), updatedAt: 4, updatedBy: 'dev-builder' }, { merge: true }), false);
  }
  await INV('R2: builder create sel without money keys - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/sel/r2ok'), { data: selRec({ id: 42, item: 'No money' }), updatedAt: 1, updatedBy: 'dev-builder' }), true);
  await INV('R2: builder writing selm with money - still ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/selm/s9a'), Object.assign(SELM_DOC({ price: 999 }), A2S(U.builder)), { merge: true }), true);

  // 3. clientInvOk suite
  await INV('R2 clientInvOk: 2.528.0 homeowner sent→approved without saying the amount - DENIED',
    invWrite(db.client, 'inv_r1', invBody({ status: 'approved', approvedAt: 1791130000000 })), false);
  await INV('R2 clientInvOk: 2.528.0 homeowner approving a different amount than the invoice total - DENIED',
    invWrite(db.client, 'inv_r1', invBody({ status: 'approved', approvedAt: 1791130000000, approvedTotal: 1850, approvedBy: '' })), false);
  await INV('R2 clientInvOk: 2.528.0 homeowner approving in someone else\'s name - DENIED',
    invWrite(db.client, 'inv_r1', invBody({ status: 'approved', approvedAt: 1791130000000, approvedTotal: 18500, approvedBy: 'Dean Walsh' })), false);
  await INV('R2 clientInvOk: homeowner sent→approved + approvedAt + the total they saw + their stamped name - ALLOWED',
    invWrite(db.client, 'inv_r1', invBody({ status: 'approved', approvedAt: 1791130000000, approvedTotal: 18500, approvedBy: '' })), true);
  await INV_RULE('R2 clientInvOk: homeowner changing amount while approving - DENIED',
    invWrite(db.client, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'approved', approvedAt: 1791130000001, amount: 1 })));
  await INV('R2 clientInvOk: draft→approved - DENIED',
    invWrite(db.client, 'inv_draft', invBody({ id: 'inv_draft', status: 'approved', approvedAt: 1791130000002 })), false);
  await INV('R2 clientInvOk: sent→paid - DENIED',
    invWrite(db.client, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'paid', approvedAt: 1791130000003 })), false);
  await INV('R2 clientInvOk: crew DENIED approve',
    invWrite(db.sub, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'approved', approvedAt: 1791130000004 })), false);
  await INV('R2 clientInvOk: stranger DENIED approve',
    invWrite(db.stranger, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'approved', approvedAt: 1791130000005 })), false);
  await INV('A2: builder voids a sent invoice with a reason (status and voidReason only)',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_sent2'), Object.assign({ data: { status: 'void', voidReason: 'Billed the wrong house', voidedAt: 3 }, updatedAt: 3, updatedBy: 'dev-builder' }, A2S(U.builder)), { merge: true }), true);

  /* ══════════ STEP 1 (2.469.0): the app's new money fields against the CURRENT rules ══════════
     Cents twins (amountC, totalC, priceC ...) sit inside data; the stamp (byUid, tappedAt, appV) sits
     beside data. A money builder may write both on every money collection. The homeowner's Approve is
     exactly the old write: the current clientInvOk refuses anything beside status and approvedAt, so the
     app does not stamp that one write until rules A2 allows it. */
  const STAMP = A2S(U.builder);   /* A2: the stamp now carries the server time and 2.481.0 */
  const twinDoc = (data) => Object.assign({ data, updatedAt: 5, updatedBy: 'dev-builder' }, STAMP);
  await INV('step 1: builder writes an invoice with totalC, line amountC, payment amountC and the stamp - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_c1'), twinDoc({ id: 'inv_c1', status: 'draft', total: 5.86, totalC: 586,
      items: [{ label: 'a', amount: 5.86, amountC: 586 }], payments: [{ id: 'pm_1', amount: 1, amountC: 100 }] })), true);
  await INV('step 1: builder writes selm with priceC, allowanceC and the stamp - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/selm/s9a'), twinDoc({ id: 's9a', price: 850, priceC: 85000, allowance: 1200, allowanceC: 120000 }), { merge: true }), true);
  await INV('step 1: builder writes a payment (pmts) with amountC and the stamp - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/pmts/pm_c1'), twinDoc({ id: 'pm_c1', label: 'Deposit', amount: 2000, amountC: 200000 })), true);
  await INV('step 1: builder writes a cost with amountC, budgetC and the stamp - ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/costs/c_c1'), twinDoc({ id: 'c_c1', rt: 'actual', amount: 12.5, amountC: 1250, adds: [{ amount: 3, amountC: 300 }] })), true);
  await INV('step 1: a builder without the money gate is still DENIED an invoice with the stamp',
    setDoc(doc(db.builder2, 'sites/liveGate/inv/inv_c2'), twinDoc({ id: 'inv_c2', status: 'draft', total: 1, totalC: 100 })), false);
  await INV('step 1: crew DENIED a payment with the stamp',
    setDoc(doc(db.sub, 'sites/liveA/pmts/pm_c3'), twinDoc({ id: 'pm_c3', amount: 1, amountC: 100 })), false);
  await GAP('step 1: a priceC twin on sel is not refused by the current rules (the app strips it; the sim proves sel carries none)',
    setDoc(doc(db.builder, 'sites/liveA/sel/r2ok'), { data: selRec({ id: 42, item: 'No money', priceC: 5 }), updatedAt: 6, updatedBy: 'dev-builder' }, { merge: true }), true);
  await INV('step 1: homeowner Approve carrying the stamp beside data is DENIED by the current rules (so the 2.469.0 app sends the plain approve)',
    setDoc(doc(db.client, 'sites/liveA/inv/inv_sent2'), Object.assign({ data: { status: 'approved', approvedAt: 1791130000200 }, updatedAt: 7, updatedBy: 'dev-client' },
      { byUid: U.client, tappedAt: 1791130000200, appV: '2.469.0' }), { merge: true }), false);

  /* ══════════ RULES A1: change orders and the paper trail (co, hist, consent, flags, numbers, settings) ══════════
     Additive. Every new collection is strict from day one: byUid == uid(), at == request.time (serverTimestamp()),
     rev bumps on content change, decidedRev == rev, never un-sent, never deleted once sent, paper signature needs a
     photo, consent before the homeowner decides, the server verified the total, claims are create-once. */
  const SRV = serverTimestamp;
  const APPV = '2.470.0';
  const stampNow = (uid, extra) => Object.assign({ byUid: uid, at: SRV(), appV: APPV, tappedAt: 1 }, extra || {});
  const coData = (o) => Object.assign({ id: 'co1', title: 'Add a window', amountC: 185000, kind: 'change', status: 'draft', t: 1 }, o || {});
  const sentOf = (o) => coData(Object.assign({ status: 'sent', no: 1, rev: 1, sentAt: 1790000000000, sentBy: U.builder, sentName: 'Dean Walsh', sentRole: 'builder' }, o || {}));
  const coDoc = (uid, data, extra) => Object.assign({ data, updatedAt: 9, updatedBy: 'dev-x' }, stampNow(uid, extra));
  const coRef = (d, id, site) => doc(d, `sites/${site || 'liveA'}/co/${id}`);
  const putCo = (d, id, data, uid, site, extra) => setDoc(coRef(d, id, site), coDoc(uid || U.builder, data, extra));
  const claimDoc = (uid, kind, no) => ({ kind, no, byUid: uid, at: SRV(), appV: APPV });
  /* Sign and send in one batch: the number claim and the change order land together. */
  const sendBatch = (d, id, data, no, uid, site) => { const b = writeBatch(d);
    b.set(doc(d, `sites/${site || 'liveA'}/numbers/co-${no}`), claimDoc(uid || U.builder, 'co', no));
    b.set(coRef(d, id, site), coDoc(uid || U.builder, data));
    return b.commit(); };
  const SEEDS = {
    d1: coData({ id: 'd1' }),
    d2: coData({ id: 'd2' }),
    s_edit: sentOf({ id: 's_edit', no: 11, rev: 1 }),
    s_edit2: sentOf({ id: 's_edit2', no: 12, rev: 1 }),
    s_back: sentOf({ id: 's_back', no: 13 }),
    s_wd: sentOf({ id: 's_wd', no: 14 }),
    s_wd2: sentOf({ id: 's_wd2', no: 15 }),
    s_paper: sentOf({ id: 's_paper', no: 16 }),
    s_paper2: sentOf({ id: 's_paper2', no: 17 }),
    s_paper3: sentOf({ id: 's_paper3', no: 18 }),
    s_paper4: sentOf({ id: 's_paper4', no: 19, rev: 3 }),
    s_noapp: sentOf({ id: 's_noapp', no: 20 }),
    s_del: sentOf({ id: 's_del', no: 21 }),
    a_ok: sentOf({ id: 'a_ok', no: 30, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_stale: sentOf({ id: 'a_stale', no: 31, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_unv: sentOf({ id: 'a_unv', no: 32, rev: 2, verifiedRev: 1, verifiedTotal: 185000 }),
    a_cent: sentOf({ id: 'a_cent', no: 33, rev: 2, verifiedRev: 2, verifiedTotal: 184999 }),
    a_who: sentOf({ id: 'a_who', no: 34, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_time: sentOf({ id: 'a_time', no: 35, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_amt: sentOf({ id: 'a_amt', no: 36, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_nocons: sentOf({ id: 'a_nocons', no: 37, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    a_dec: sentOf({ id: 'a_dec', no: 38, rev: 2 }),
    a_dec2: sentOf({ id: 'a_dec2', no: 39, rev: 2 }),
    a_draft: coData({ id: 'a_draft' }),
    ap1: sentOf({ id: 'ap1', no: 40, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    ap2: sentOf({ id: 'ap2', no: 41, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    dc1: sentOf({ id: 'dc1', no: 42, status: 'declined', decidedBy: U.client, decidedRev: 1 }),
    wd1: sentOf({ id: 'wd1', no: 43, status: 'withdrawn', withdrawnBy: U.builder }),
    sx: sentOf({ id: 'sx', no: 44 }),
    app_d: coData({ id: 'app_d', note: 'South wall', days: 2 }),
    app_d2: coData({ id: 'app_d2' }),
    app_s: sentOf({ id: 'app_s', no: 60, note: 'South wall', days: 2 }),
    app_s2: sentOf({ id: 'app_s2', no: 62 }),
    app_s3: sentOf({ id: 'app_s3', no: 63 }),
    app_a: sentOf({ id: 'app_a', no: 64, rev: 2, verifiedRev: 2, verifiedTotal: 185000 }),
    app_p1: sentOf({ id: 'app_p1', no: 69, rev: 2 }),
    app_p2: sentOf({ id: 'app_p2', no: 70, rev: 2 }),
    app_a2: sentOf({ id: 'app_a2', no: 65, rev: 2, verifiedRev: 1, verifiedTotal: 185000 }),
    app_dc: sentOf({ id: 'app_dc', no: 66, rev: 2 }),
    app_dc2: sentOf({ id: 'app_dc2', no: 67, rev: 2 }),
    app_y1: sentOf({ id: 'app_y1', no: 71 }),
    app_y2: sentOf({ id: 'app_y2', no: 72 }),
    cd_ok: sentOf({ id: 'cd_ok', no: 80, days: 3, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    cd_sent: sentOf({ id: 'cd_sent', no: 81, days: 2 }),
    cd_neg: sentOf({ id: 'cd_neg', no: 82, days: -3, kind: 'credit', amountC: -100, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    cd_neg2: sentOf({ id: 'cd_neg2', no: 83, days: -2, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    cd_zero: sentOf({ id: 'cd_zero', no: 84, days: 0, status: 'approved', approvedVia: 'paper', decidedBy: U.builder, decidedRev: 1 }),
    cd_negs: sentOf({ id: 'cd_negs', no: 85, days: -3 }),
  };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const sdb = ctx.firestore();
    for (const [id, data] of Object.entries(SEEDS))
      await setDoc(doc(sdb, `sites/liveA/co/${id}`), { data, updatedAt: 1, updatedBy: 'dev-b', byUid: U.builder, at: 1790000000000, appV: '2.470.0' });
    await setDoc(doc(sdb, 'sites/liveA/hist/h1'), { kind: 'sent', ref: 'co1', at: 1790000000000 });
    await setDoc(doc(sdb, 'sites/liveA/coDays/cd_old'), { no: 79, days: 1, byUid: U.builder, at: 1790000000000, appV: '2.501.0' });
    await setDoc(doc(sdb, 'sites/liveGateJ/co/dj1'), { data: sentOf({ id: 'dj1', no: 50 }), updatedAt: 1, updatedBy: 'dev-b', byUid: U.builder2, at: 1790000000000, appV: '2.470.0' });
  });
  const upd = (d, id, base, over, uid, extra) => { const m = Object.assign({}, base, over); Object.keys(m).forEach(k => { if (m[k] === undefined) delete m[k]; }); return putCo(d, id, m, uid || U.builder, undefined, extra); };

  /* create */
  await INV('A1 co: builder creates a draft change order', putCo(db.builder, 'n1', coData({ id: 'n1' })), true);
  await INV_A1('A1 co: a draft with a key outside the list (the builder cost) is DENIED', putCo(db.builder, 'n2', coData({ id: 'n2', cost: 900 })));
  await INV_A1('A1 co: a Change with a negative amount (or a Credit with a positive one) is DENIED', putCo(db.builder, 'n3', coData({ id: 'n3', amountC: -500 })));
  await INV_A1('A1 co: a draft that names someone else as byUid is DENIED', putCo(db.builder, 'n4', coData({ id: 'n4' }), U.builder2));
  await INV_A1('A1 co: a draft whose "at" is a phone time, not server time, is DENIED',
    setDoc(coRef(db.builder, 'n5'), { data: coData({ id: 'n5' }), updatedAt: 9, updatedBy: 'x', byUid: U.builder, at: 1790000000000, appV: APPV }));
  await INV_A1('A1 co: a draft with no appV is DENIED',
    setDoc(coRef(db.builder, 'n6'), { data: coData({ id: 'n6' }), updatedAt: 9, updatedBy: 'x', byUid: U.builder, at: SRV() }));
  await INV_A1('A1 co: a draft with a non-integer amount is DENIED', putCo(db.builder, 'n7', coData({ id: 'n7', amountC: 1850.5 })));
  await INV_A1('A1 co: crew DENIED creating a change order', putCo(db.sub, 'n8', coData({ id: 'n8' }), U.sub));
  await INV_A1('A1 co: homeowner DENIED creating a change order', putCo(db.client, 'n9', coData({ id: 'n9' }), U.client));
  await INV_A1('A1 co: a builder without the money gate DENIED', putCo(db.builder2, 'n10', coData({ id: 'n10' }), U.builder2, 'liveGate'));
  await INV('A1 co: a builder with moneyJob may create', putCo(db.builder2, 'n11', coData({ id: 'n11' }), U.builder2, 'liveGateJ'), true);
  await INV('A1 co: Sign and send (rev 1, number claimed in the same batch) ALLOWED',
    sendBatch(db.builder, 'n12', sentOf({ id: 'n12', no: 1, sentAt: SRV() }), 1), true);
  await INV_A1('A1 co: sending without claiming the number is DENIED',
    putCo(db.builder, 'n13', sentOf({ id: 'n13', no: 2, sentAt: SRV() })));
  await INV_A1('A1 co: sending at rev 2 is DENIED', sendBatch(db.builder, 'n14', sentOf({ id: 'n14', no: 3, rev: 2, sentAt: SRV() }), 3));
  await INV_A1('A1 co: sending with a sentAt that is not server time is DENIED', sendBatch(db.builder, 'n15', sentOf({ id: 'n15', no: 4 }), 4));
  await INV_A1('A1 co: the sent name must match membership (Pat PM on this house)',
    sendBatch(db.builder2, 'n16', sentOf({ id: 'n16', no: 5, sentAt: SRV(), sentBy: U.builder2, sentName: 'Somebody Else' }), 5, U.builder2, 'liveGateJ'));
  await INV('A1 co: ... and with the membership name it is ALLOWED',
    sendBatch(db.builder2, 'n17', sentOf({ id: 'n17', no: 5, sentAt: SRV(), sentBy: U.builder2, sentName: 'Pat PM' }), 5, U.builder2, 'liveGateJ'), true);
  await INV('A1 co: a draft becomes sent (rev 1, claim in the batch) ALLOWED',
    sendBatch(db.builder, 'd1', sentOf({ id: 'd1', no: 6, sentAt: SRV() }), 6), true);

  /* 2.471.0 builder app (4a): it writes with merge: set({data: only the changed keys, ...outer stamps}, { merge: true }) and
     clears an optional key with deleteField(). The rules read the merged result, so these must pass exactly as the app sends them. */
  const mrg = (d, id, part) => setDoc(coRef(d, id), Object.assign({ data: part, updatedAt: 9, updatedBy: 'devB' }, stampNow(U.builder)), { merge: true });
  await INV('A1 app 4a: a draft becomes sent by a merge in one batch, clearing its note and days, claim alongside: ALLOWED', (async () => {
    const b = writeBatch(db.builder);
    b.set(doc(db.builder, 'sites/liveA/numbers/co-61'), claimDoc(U.builder, 'co', 61));
    b.set(coRef(db.builder, 'app_d'), Object.assign({ data: { title: 'Add a window', amountC: 185000, kind: 'change', status: 'sent', no: 61, rev: 1, sentAt: SRV(), sentBy: U.builder, sentName: 'Dean Walsh', sentRole: 'builder', note: deleteField(), days: deleteField() }, updatedAt: 9, updatedBy: 'devB' }, stampNow(U.builder)), { merge: true });
    return b.commit(); })(), true);
  await INV('A1 app 4a: a sent change order edited by merge (amountC, rev + 1, note cleared): ALLOWED', mrg(db.builder, 'app_s', { amountC: 210000, rev: 2, note: deleteField() }), true);
  await INV_A1('A1 app 4a: the same merge without the rev bump is DENIED', mrg(db.builder, 'app_s2', { amountC: 210000 }));
  await INV('A1 app 4a: withdraw by merge (status, withdrawnAt server time, withdrawnBy): ALLOWED', mrg(db.builder, 'app_s3', { status: 'withdrawn', withdrawnAt: SRV(), withdrawnBy: U.builder }), true);
  await INV('A1 app 4a: a never-sent draft is deleted: ALLOWED', deleteDoc(coRef(db.builder, 'app_d2')), true);
  /* 2.475.0 builder app (4d-1): Record a paper signature, exactly the merge the app sends. */
  const APAPER = (o) => Object.assign({ status: 'approved', approvedVia: 'paper', paperPhotoId: 'copaper_app_p1_r2_abc123', decidedBy: U.builder, decidedAt: SRV(), decidedRev: 2, sentence: 'This adds $1,850.00 to your contract.' }, o || {});
  await INV_A1('A1 app 4d-1: paper signature on an old revision is DENIED', mrg(db.builder, 'app_p1', APAPER({ decidedRev: 1 })));
  await INV_A1('A1 app 4d-1: paper signature without the photo id is DENIED', mrg(db.builder, 'app_p2', (() => { const d = APAPER(); delete d.paperPhotoId; return d; })()));
  await INV_A1('A1 app 4d-1: paper signature carrying a homeowner name is DENIED (paper is the builder\'s record)', mrg(db.builder, 'app_p2', APAPER({ decidedName: 'Ana Ruiz' })));
  await INV('A1 app 4d-1: Record a paper signature by merge (photo id, builder, server time, current rev, sentence): ALLOWED', mrg(db.builder, 'app_p1', APAPER()), true);
  /* 2.476.0 builder app (4d-2): print and the Schedule-door days note are read-only; the only write behind them is the days field
     (More details), replayed here exactly as the app sends it: a whole number 0-365, and a sent one needs rev + 1. */
  await INV('A1 app 4d-2: a new draft with days added (whole number): ALLOWED', putCo(db.builder, 'app_y0', coData({ id: 'app_y0', days: 3 })), true);
  await INV_A1('A1 app 4d-2: days added over 365 is DENIED (the app refuses it first)', putCo(db.builder, 'app_y3', coData({ id: 'app_y3', days: 400 })));
  await INV_A1('A1 app 4d-2: days added as text is DENIED', putCo(db.builder, 'app_y4', coData({ id: 'app_y4', days: '3' })));
  await INV_A1('A1 app 4d-2: days added on a sent one without rev + 1 is DENIED', mrg(db.builder, 'app_y2', { days: 4 }));
  await INV('A1 app 4d-2: days added on a sent one by merge with rev 2: ALLOWED', mrg(db.builder, 'app_y1', { days: 4, rev: 2 }), true);
  /* 2.505.0 (Peter 11/17): a later change order may take days off, on a Change or a Credit: whole number -365..365 */
  await INV('A1 minus days: a Credit draft with -3 days: ALLOWED', putCo(db.builder, 'app_m1', coData({ id: 'app_m1', kind: 'credit', amountC: -100, days: -3 })), true);
  await INV('A1 minus days: a Change draft with -3 days: ALLOWED', putCo(db.builder, 'app_m2', coData({ id: 'app_m2', days: -3 })), true);
  await INV('A1 minus days: -365 days: ALLOWED', putCo(db.builder, 'app_m3', coData({ id: 'app_m3', days: -365 })), true);
  await INV_A1('A1 minus days: -366 days is DENIED', putCo(db.builder, 'app_m4', coData({ id: 'app_m4', days: -366 })));
  await INV_A1('A1 minus days: -3.5 days is DENIED', putCo(db.builder, 'app_m5', coData({ id: 'app_m5', days: -3.5 })));
  await INV_A1('A1 minus days: "-3" as text is DENIED', putCo(db.builder, 'app_m6', coData({ id: 'app_m6', days: '-3' })));
  await INV('A1 minus days: a sent one changed to -3 days by merge with rev 2: ALLOWED', mrg(db.builder, 'app_y1', { days: -3, rev: 3 }), true);
  /* 2.474.0 builder app (4c-2): budget line under More details. Only the id is stored; it is chosen before sending and kept after. */
  await INV('A1 app 4c-2: a new draft with a budget line id: ALLOWED', setDoc(coRef(db.builder, 'app_l1'), Object.assign({ data: { id: 'app_l1', status: 'draft', t: 1, title: 'Bigger window', amountC: 200000, kind: 'change', lineId: 'L2' }, updatedAt: 9, updatedBy: 'devB' }, stampNow(U.builder))), true);
  await INV('A1 app 4c-2: that draft sent by merge with its claim, line kept: ALLOWED', (async () => {
    const b = writeBatch(db.builder);
    b.set(doc(db.builder, 'sites/liveA/numbers/co-68'), claimDoc(U.builder, 'co', 68));
    b.set(coRef(db.builder, 'app_l1'), Object.assign({ data: { title: 'Bigger window', amountC: 200000, kind: 'change', lineId: 'L2', status: 'sent', no: 68, rev: 1, sentAt: SRV(), sentBy: U.builder, sentName: 'Dean Walsh', sentRole: 'builder' }, updatedAt: 9, updatedBy: 'devB' }, stampNow(U.builder)), { merge: true });
    return b.commit(); })(), true);
  await INV('A1 app 4c-2: an update to it (amount, rev 2) that leaves the line alone: ALLOWED', mrg(db.builder, 'app_l1', { amountC: 210000, rev: 2 }), true);
  await INV_A1('A1 app 4c-2: changing the line of a sent one without a new revision is DENIED (why the app locks it after send)', mrg(db.builder, 'app_l1', { lineId: 'L1' }));

  /* C-1: rev bumps on any content change of a sent change order */
  await INV_A1('A1 C-1: a builder changes a sent amount WITHOUT bumping rev: DENIED', upd(db.builder, 's_edit', SEEDS.s_edit, { amountC: 285000 }));
  await INV('A1 C-1: ... with rev + 1 and status still sent: ALLOWED', upd(db.builder, 's_edit', SEEDS.s_edit, { amountC: 285000, rev: 2 }), true);
  await INV_A1('A1 C-1: a revision that jumps rev by 2 is DENIED', upd(db.builder, 's_edit2', SEEDS.s_edit2, { amountC: 285000, rev: 3 }));
  await INV_A1('A1 C-1: a sent change order cannot change its number', upd(db.builder, 's_edit2', SEEDS.s_edit2, { no: 99 }));
  await INV_A1('A1 C-1: a builder cannot write verifiedRev (server only)', upd(db.builder, 's_edit2', SEEDS.s_edit2, { verifiedRev: 1, verifiedTotal: 185000 }));
  /* C-2: never un-sent, never deleted */
  await INV_A1('A1 C-2: sent back to draft is DENIED', upd(db.builder, 's_back', SEEDS.s_back, { status: 'draft' }));
  await INV('A1 C-2: Withdraw (status withdrawn, who and server time) ALLOWED',
    upd(db.builder, 's_wd', SEEDS.s_wd, { status: 'withdrawn', withdrawnBy: U.builder, withdrawnAt: SRV() }), true);
  await INV_A1('A1 C-2: a withdrawn change order cannot change again', upd(db.builder, 'wd1', SEEDS.wd1, { status: 'sent' }));
  await INV_A1('A1 C-2: the homeowner cannot withdraw', upd(db.client, 's_wd2', SEEDS.s_wd2, { status: 'withdrawn', withdrawnBy: U.client, withdrawnAt: SRV() }, U.client));
  for (const [nm, id] of [['sent', 's_del'], ['approved', 'ap1'], ['declined', 'dc1'], ['withdrawn', 'wd1']])
    await INV_RULE(`A1 C-2: delete of a ${nm} change order is DENIED`, deleteDoc(coRef(db.builder, id)));
  await INV('A1 C-2: delete of a never-sent draft is ALLOWED', deleteDoc(coRef(db.builder, 'd2')), true);

  /* 2.501.0: coDays, a days-only copy of approved change orders ({no, days}, never money) that crews can read */
  const cdRef = (d, id, site) => doc(d, `sites/${site || 'liveA'}/coDays/${id}`);
  const cdDoc = (uid, o) => Object.assign({ no: 80, days: 3 }, stampNow(uid || U.builder), o || {});
  await INV('coDays: crew reads the days-only record', getDoc(cdRef(db.sub, 'cd_old')), true);
  await INV('coDays: crew lists the days-only records', getDocs(collection(db.sub, 'sites/liveA/coDays')), true);
  await INV('coDays: homeowner reads it', getDoc(cdRef(db.client, 'cd_old')), true);
  await INV('coDays: a stranger DENIED read', getDoc(cdRef(db.stranger, 'cd_old')), false);
  await INV('coDays: crew still DENIED reading a change order (money)', getDoc(coRef(db.sub, 'cd_ok')), false);
  await INV('coDays: crew still DENIED listing change orders', getDocs(collection(db.sub, 'sites/liveA/co')), false);
  await INV('coDays: crew still DENIED reading money history', getDoc(doc(db.sub, 'sites/liveA/hist/h1')), false);
  await INV('coDays: builder writes the record for an approved change order (number + days match)', setDoc(cdRef(db.builder, 'cd_ok'), cdDoc()), true);
  await INV_RULE('coDays: a record carrying money (amountC) is DENIED', setDoc(cdRef(db.builder, 'cd_ok'), cdDoc(U.builder, { amountC: 185000 })));
  await INV_RULE('coDays: days that do not match the change order are DENIED', setDoc(cdRef(db.builder, 'cd_ok'), cdDoc(U.builder, { days: 9 })));
  await INV_RULE('coDays: a record for a change order still waiting on the homeowner is DENIED', setDoc(cdRef(db.builder, 'cd_sent'), cdDoc(U.builder, { no: 81, days: 2 })));
  await INV_RULE('coDays: a record with no change order behind it is DENIED', setDoc(cdRef(db.builder, 'nope'), cdDoc()));
  await INV_RULE('coDays: crew DENIED writing it', setDoc(cdRef(db.sub, 'cd_ok'), cdDoc(U.sub)));
  await INV_RULE('coDays: homeowner DENIED writing it', setDoc(cdRef(db.client, 'cd_ok'), cdDoc(U.client)));
  await INV_RULE('coDays: a phone time instead of server time is DENIED', setDoc(cdRef(db.builder, 'cd_ok'), cdDoc(U.builder, { at: 1790000000000 })));
  await INV_RULE('coDays: crew DENIED deleting it', deleteDoc(cdRef(db.sub, 'cd_old')));
  /* 2.505.0: minus days in the days-only record, still matched to the approved change order */
  await INV('coDays minus: builder writes -3 days for an approved change order with -3 days', setDoc(cdRef(db.builder, 'cd_neg'), cdDoc(U.builder, { no: 82, days: -3 })), true);
  await INV('coDays minus: crew reads the -3 days record', getDoc(cdRef(db.sub, 'cd_neg')), true);
  await INV_RULE('coDays minus: -3 days against a change order with -2 days is DENIED', setDoc(cdRef(db.builder, 'cd_neg2'), cdDoc(U.builder, { no: 83, days: -3 })));
  await INV_RULE('coDays minus: a 0 days record is DENIED even when the change order says 0', setDoc(cdRef(db.builder, 'cd_zero'), cdDoc(U.builder, { no: 84, days: 0 })));
  await INV_RULE('coDays minus: -3 days for a change order still waiting on the homeowner is DENIED', setDoc(cdRef(db.builder, 'cd_negs'), cdDoc(U.builder, { no: 85, days: -3 })));
  await INV_RULE('coDays minus: -366 days is DENIED', setDoc(cdRef(db.builder, 'cd_neg'), cdDoc(U.builder, { no: 82, days: -366 })));
  await INV_RULE('coDays minus: crew DENIED writing -3 days', setDoc(cdRef(db.sub, 'cd_neg'), cdDoc(U.sub, { no: 82, days: -3 })));
  await INV('coDays: builder removes a record that no longer matches', deleteDoc(cdRef(db.builder, 'cd_old')), true);
  await INV_A1('A1 C-2: the homeowner cannot delete a change order', deleteDoc(coRef(db.client, 'a_draft')));
  /* C-5: paper signature */
  const PAPER = { status: 'approved', approvedVia: 'paper', paperPhotoId: 'ph_1', decidedBy: U.builder, decidedAt: SRV(), decidedRev: 1 };
  await INV('A1 C-5: a builder records a paper signature (photo, decidedBy = uid, rev match) ALLOWED', upd(db.builder, 's_paper', SEEDS.s_paper, PAPER), true);
  await INV_A1('A1 C-5: paper signature without a photo is DENIED', upd(db.builder, 's_paper2', SEEDS.s_paper2, Object.assign({}, PAPER, { paperPhotoId: '' })));
  await INV_A1('A1 C-5: approvedVia other than paper is DENIED', upd(db.builder, 's_paper2', SEEDS.s_paper2, Object.assign({}, PAPER, { approvedVia: 'app' })));
  await INV_A1('A1 C-5: paper signature with someone else as decidedBy is DENIED', upd(db.builder, 's_paper3', SEEDS.s_paper3, Object.assign({}, PAPER, { decidedBy: U.builder2 })));
  await INV_A1('A1 C-5: paper signature at a stale rev is DENIED', upd(db.builder, 's_paper4', SEEDS.s_paper4, PAPER));
  await INV_A1('A1 C-5: a builder approving without paper is DENIED', upd(db.builder, 's_noapp', SEEDS.s_noapp, { status: 'approved', decidedBy: U.builder, decidedAt: SRV(), decidedRev: 1 }));
  await INV_A1('A1 C-5: a homeowner setting approvedVia paper is DENIED', upd(db.client, 's_paper3', SEEDS.s_paper3, PAPER, U.client));
  await INV('A1 co: an approved change order may only gain invoicedIn', upd(db.builder, 'ap1', SEEDS.ap1, { invoicedIn: 'inv_9' }), true);
  await INV_A1('A1 co: an approved change order cannot change its amount', upd(db.builder, 'ap2', SEEDS.ap2, { amountC: 1 }));

  /* C-3 + C-1 + M-8 + M-14 + M-17: the homeowner's decision */
  const DEC = (o) => Object.assign({ status: 'approved', decidedBy: U.client, decidedAt: SRV(), decidedRev: 2, decidedName: 'Ana Ruiz', decidedRole: 'client', sentence: 'This adds $1,850.00 to your contract.' }, o || {});
  await INV_A1('A1 M-8: approving with no consent record is DENIED', upd(db.client, 'a_nocons', SEEDS.a_nocons, DEC(), U.client));
  await INV('A1 M-8: the homeowner records consent for themselves (own doc id, server time)',
    setDoc(doc(db.client, `sites/liveA/consent/${U.client}`), { byUid: U.client, at: SRV(), agreed: true, textV: 'esign-v1', appV: APPV }), true);
  /* 2.472.0 homeowner app (4b): the decision is one merge write, exactly these keys; consent is {agreed, textV} + stamps. */
  const hmrg = (id, part) => setDoc(coRef(db.client, id), Object.assign({ data: Object.fromEntries(Object.entries(part).filter(([, v]) => v !== undefined)), updatedAt: 9, updatedBy: 'devH' }, stampNow(U.client)), { merge: true });
  const HDEC = (o) => Object.assign({ status: 'approved', decidedAt: SRV(), decidedBy: U.client, decidedRev: 2, decidedName: 'Ana Ruiz', decidedRole: 'client', sentence: 'This adds $1,850.00 to your contract.' }, o || {});
  await INV('A1 app 4b: the consent the app writes ({agreed, textV, byUid, at, appV, tappedAt}) is ALLOWED', setDoc(doc(db.client, 'sites/liveGateJ/consent/' + U.client), { agreed: true, textV: 'v0-placeholder-2026-10', byUid: U.client, at: SRV(), appV: APPV, tappedAt: 1 }), true);
  await INV('A1 app 4b: Approve and sign by merge (current rev, verified total, sentence, consent given): ALLOWED', hmrg('app_a', HDEC()), true);
  await INV_A1('A1 app 4b: the same approve on a revision the server has not verified is DENIED', hmrg('app_a2', HDEC()));
  await INV_A1('A1 app 4b: approving a stale revision (the builder updated it) is DENIED', hmrg('app_dc', HDEC({ decidedRev: 1 })));
  await INV('A1 app 4b: Decline by merge with a reason: ALLOWED', hmrg('app_dc', HDEC({ status: 'declined', sentence: undefined, declineNote: 'Too much' })), true);
  await INV('A1 app 4b: Decline by merge without a reason: ALLOWED', hmrg('app_dc2', (() => { const d = HDEC({ status: 'declined' }); delete d.sentence; return d; })()), true);
  await INV('A1 C-1: approve with the current decidedRev and a verified total ALLOWED', upd(db.client, 'a_ok', SEEDS.a_ok, DEC(), U.client), true);
  await INV_A1('A1 C-1: approve with a stale decidedRev is DENIED', upd(db.client, 'a_stale', SEEDS.a_stale, DEC({ decidedRev: 1 }), U.client));
  await INV_A1('A1 M-14: approve while verifiedRev != rev is DENIED', upd(db.client, 'a_unv', SEEDS.a_unv, DEC(), U.client));
  await INV_A1('A1 M-14: approve when the verified total is one cent off is DENIED', upd(db.client, 'a_cent', SEEDS.a_cent, DEC(), U.client));
  await INV_A1('A1 C-3: a homeowner writing someone else\'s uid as decidedBy is DENIED', upd(db.client, 'a_who', SEEDS.a_who, DEC({ decidedBy: U.builder }), U.client));
  await INV_A1('A1 C-3: a decidedAt that is not server time is DENIED', upd(db.client, 'a_time', SEEDS.a_time, DEC({ decidedAt: 1790000000000 }), U.client));
  await INV_A1('A1 C-3: the byUid beside data must be the homeowner', upd(db.client, 'a_who', SEEDS.a_who, DEC(), U.builder));
  await INV_A1('A1 C-1: a decision that also changes the amount is DENIED', upd(db.client, 'a_amt', SEEDS.a_amt, DEC({ amountC: 1 }), U.client));
  await INV_A1('A1 M-8: approve without the saved sentence is DENIED', upd(db.client, 'a_amt', SEEDS.a_amt, DEC({ sentence: undefined }), U.client));
  await INV('A1 C-1: decline (a note, current rev) ALLOWED even before the server check', upd(db.client, 'a_dec', SEEDS.a_dec, DEC({ status: 'declined', sentence: undefined, declineNote: 'Too much' }), U.client), true);
  await INV_A1('A1 co: a decline note over the size cap is DENIED', upd(db.client, 'a_dec2', SEEDS.a_dec2, DEC({ status: 'declined', sentence: undefined, declineNote: 'x'.repeat(501) }), U.client));
  await INV_A1('A1 co: the homeowner cannot touch a draft', upd(db.client, 'a_draft', SEEDS.a_draft, { title: 'Mine' }, U.client));
  await INV_A1('A1 co: crew DENIED any decision', upd(db.sub, 'sx', SEEDS.sx, DEC({ decidedBy: U.sub }), U.sub));
  await INV_A1('A1 co: stranger DENIED any decision', upd(db.stranger, 'sx', SEEDS.sx, DEC({ decidedBy: U.stranger }), U.stranger));

  /* C-5 list rule and who reads */
  const COQ = (d, withFilter) => withFilter
    ? query(collection(d, 'sites/liveA/co'), where('data.status', 'in', ['sent', 'approved', 'declined', 'withdrawn']))
    : collection(d, 'sites/liveA/co');
  await INV('A1 C-5: homeowner list WITH the status filter ALLOWED', getDocs(COQ(db.client, true)), true);
  await INV('A1 C-5: homeowner list WITHOUT the status filter DENIED', getDocs(COQ(db.client, false)), false);
  await INV('A1 co: homeowner reads a sent change order by id', getDoc(coRef(db.client, 'sx')), true);
  await INV('A1 co: homeowner DENIED a draft by id', getDoc(coRef(db.client, 'a_draft')), false);
  await INV('A1 co: builder reads every change order', getDocs(COQ(db.builder, false)), true);
  await INV('A1 co: crew DENIED get', getDoc(coRef(db.sub, 'sx')), false);
  await INV('A1 co: crew DENIED list (with the filter too)', getDocs(COQ(db.sub, true)), false);
  await INV('A1 co: a builder without the money gate DENIED get', getDoc(coRef(db.builder2, 'dj1', 'liveGate')), false);
  await INV('A1 co: stranger DENIED', getDoc(coRef(db.stranger, 'sx')), false);
  await INV('A1 co: unauth DENIED', getDoc(coRef(db.unauth, 'sx')), false);

  /* hist: the server writes it; nobody on a phone does */
  const H = (d, site) => doc(d, `sites/${site || 'liveA'}/hist/h1`);
  await INV('A1 hist: builder reads', getDoc(H(db.builder)), true);
  await INV('A1 hist: homeowner reads', getDoc(H(db.client)), true);
  await INV('A1 hist: crew DENIED read', getDoc(H(db.sub)), false);
  await INV('A1 hist: a builder without the money gate DENIED read', getDoc(doc(db.builder2, 'sites/liveGate/hist/h1')), false);
  /* 2.477.0 app (3c-2): the History screen and each change order list the whole hist collection, exactly as the app queries it. */
  const HL = (d, site) => getDocs(collection(d, `sites/${site || 'liveA'}/hist`));
  await INV('A1 app 3c-2: builder lists the house history', HL(db.builder), true);
  /* F11: the homeowner's phone lists history without draft_deleted lines (the filter the rules require of a homeowner) */
  await INV('A1 app 3c-2: homeowner lists the house history (F11: without draft_deleted lines, as the app asks)',
    getDocs(query(collection(db.client, 'sites/liveA/hist'), where('kind', 'not-in', ['draft_deleted']))), true);
  await INV('A1 app 3c-2: crew DENIED listing history', HL(db.sub), false);
  await INV('A1 app 3c-2: a builder without the money gate DENIED listing history', HL(db.builder2, 'liveGate'), false);
  /* 2.480.0 app (3c-5, M-11): Past houses. A deleted house the server archived keeps its tombstone (meta.deleted + meta.archivedAt)
     and its members; the homeowner's phone reads it once, exactly these four queries. Nothing is written. */
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const sdb = ctx.firestore();
    await setDoc(doc(sdb, 'sites/liveArch'), { mode: 'live', street: 'Arch St', members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' }, memberUids: [U.builder, U.sub, U.client],
      meta: { deleted: true, archivedAt: 1790000000000, retainUntil: 2010000000000, street: 'Arch St', members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' } } });
    await setDoc(doc(sdb, 'sites/liveArch/inv/ia1'), INV_DOC({ id: 'ia1', status: 'paid' }));
    await setDoc(doc(sdb, 'sites/liveArch/pmts/pa1'), { data: { id: 'pa1', label: 'Deposit', amount: 1000 }, updatedAt: 1, updatedBy: 'dev-b' });
    await setDoc(doc(sdb, 'sites/liveArch/co/ca1'), { data: sentOf({ id: 'ca1', no: 9, status: 'approved' }), updatedAt: 1, updatedBy: 'dev-b', byUid: U.builder, at: 1790000000000, appV: '2.470.0' });
    await setDoc(doc(sdb, 'sites/liveArch/hist/ha1'), { kind: 'approved', ref: 'ca1', refType: 'co', at: 1790000000000 });
  });
  const ARCH = (d, c) => getDocs(collection(d, `sites/liveArch/${c}`));
  await INV('A1 app 3c-5: homeowner lists invoices of an archived house (#6: with the status filter)', getDocs(query(collection(db.client, 'sites/liveArch/inv'), where('data.status', 'in', ['sent', 'approved', 'paid', 'void']))), true);
  await INV('A1 app 3c-5: #6 homeowner unfiltered invoice list of an archived house DENIED [gap today]', ARCH(db.client, 'inv'), false);
  await INV('A1 app 3c-5: homeowner lists payments of an archived house', ARCH(db.client, 'pmts'), true);
  await INV('A1 app 3c-5: homeowner lists history of an archived house (F11: without draft_deleted lines, as the app asks)', getDocs(query(collection(db.client, 'sites/liveArch/hist'), where('kind', 'not-in', ['draft_deleted']))), true);
  await INV('A1 app 3c-5: homeowner lists change orders of an archived house with the status filter', getDocs(query(collection(db.client, 'sites/liveArch/co'), where('data.status', 'in', ['sent', 'approved', 'declined', 'withdrawn']))), true);
  await INV('A1 app 3c-5: crew DENIED listing invoices of an archived house', ARCH(db.sub, 'inv'), false);
  await INV('A1 app 3c-5: crew DENIED listing history of an archived house', ARCH(db.sub, 'hist'), false);
  /* Break-it run 1 (privacy by role, 2026-12-06): what the rules let a crew or homeowner read today that the app never
     shows them. Each is a product decision for Peter (RESULTS-BREAKIT-RUN1-PRIVACY.md); a fix flips its line here, on purpose. */
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const sdb = ctx.firestore();
    await setDoc(doc(sdb, 'sites/liveBk1'), { mode: 'live', street: 'Break-it Ln',
      members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' }, memberUids: [U.builder, U.sub, U.client],
      meta: { contractC: 45000000, memberInfo: { [U.client]: { name: 'Ana Ruiz', email: 'ana@example.com' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb', email: 'crew@example.com' } } } });
    await setDoc(doc(sdb, 'sites/liveBk1/hist/hd1'), { kind: 'draft_deleted', ref: 'inv_d1', refType: 'inv', note: 'Kitchen overage', at: 1790000000000 });
    await setDoc(doc(sdb, 'sites/liveBk1/hist/hd2'), { kind: 'sent', ref: 'inv_s1', refType: 'inv', no: 'INV-1', amountC: 120000, at: 1790000000001 });
  });
  const bk1House = (d) => getDoc(doc(d, 'sites/liveBk1')).then((s) => {
    const m = (s.data() || {}).meta || {};
    if (m.contractC !== 45000000) throw new Error('contract total not on the house doc');
    if (!(m.memberInfo && m.memberInfo[U.client] && m.memberInfo[U.client].email)) throw new Error('homeowner email not on the house doc');
    return s;
  });
  /* Issue 283 (2.596.0, audits C3 and F3): a house record written by the new version carries no contract total and no
     member's email. The house is the app's own write (scripts/lib/appHouseWrite.cjs boots app/plumb.html and takes the
     house write a builder phone makes from a house holding the contract total, invoice alerts and both emails), so this
     fails on any app that still writes them there. The contract total rides the builders-only site-private record. */
  const BK1P = { id: 'liveBk1n', name: 'Break-it Ln', street: 'Break-it Ln', members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
    contractC: 45000000, billers: ['Dean Walsh'],
    memberInfo: { [U.client]: { name: 'Ana Ruiz', email: 'ana@example.com' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb', email: 'crew@example.com' } } };
  let bk1Meta = null, bk1Err = null;
  try { bk1Meta = await houseWriteMeta(BK1P, { role: 'builder', name: 'Dean Walsh', owner: true, auth: { uid: U.builder } }); } catch (e) { bk1Err = e; }
  if (bk1Meta) await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sites/liveBk1n'), { mode: 'live', street: 'Break-it Ln', members: BK1P.members, memberUids: Object.keys(BK1P.members), meta: bk1Meta });
  });
  const bk1NewHouse = (d) => (bk1Meta ? getDoc(doc(d, 'sites/liveBk1n')) : Promise.reject(bk1Err || new Error('no house write'))).then((s) => {
    const m = (s.data() || {}).meta || {};
    if (!m.memberInfo || !m.memberInfo[U.client]) throw new Error('not the house the app wrote (no memberInfo)');
    if ('contractC' in m) throw new Error('the app wrote the contract total on the house record: meta.contractC ' + m.contractC);
    const mail = Object.keys(m.memberInfo).filter((u) => m.memberInfo[u] && 'email' in m.memberInfo[u]);
    if (mail.length) throw new Error('the app wrote a member\'s email on the house record: ' + mail.join(', '));
    return s;
  });
  await INV('BREAK-IT 1 (issue 283): a crew reads a house record the new version wrote and finds no meta.contractC (the contract total) and no member\'s email', bk1NewHouse(db.sub), true);
  await INV('BREAK-IT 1 (issue 283): a homeowner reads a house record the new version wrote and finds no contract total and no crew\'s email', bk1NewHouse(db.client), true);
  /* an old house no builder phone on 2.596.0 has opened yet still carries both; the first builder phone that opens it moves
     the contract total to site-private (the sim proves it), and strip-member-emails.yml removes the old emails (Peter runs it) */
  await GAP('BREAK-IT 1: an old house record (not yet opened by a builder phone on 2.596.0, emails not yet stripped) still gives a crew meta.contractC and the homeowner\'s email', bk1House(db.sub), true);
  await GAP('BREAK-IT 1: the same old house record still gives a homeowner every crew\'s email', bk1House(db.client), true);
  /* F11 (launch security audit, 2026-12-16): a draft_deleted history line names a draft invoice the homeowner was never
     sent. Other builders with money still see it (drafts have no number, so the title is how they know which one went);
     the homeowner never does. Rules are not filters, so the homeowner's phone asks for history without those lines
     (HIST_HO_Q in app/plumb.html) and an unfiltered homeowner list is refused. */
  const histHo = (d, site) => getDocs(query(collection(d, `sites/${site}/hist`), where('kind', 'not-in', ['draft_deleted'])));
  await INV('F11: a homeowner reads a draft_deleted history line (the title of a draft invoice never sent to them) - DENIED', getDoc(doc(db.client, 'sites/liveBk1/hist/hd1')), false);
  await INV('F11: a homeowner still reads a sent invoice history line', getDoc(doc(db.client, 'sites/liveBk1/hist/hd2')), true);
  await INV('F11: a homeowner lists history the way the app asks (without draft_deleted lines) - ALLOWED, and sees only the sent line',
    histHo(db.client, 'liveBk1').then((r) => { const ids = r.docs.map((x) => x.id).join(','); if (ids !== 'hd2') throw new Error('saw ' + ids); }), true);
  await INV('F11: a homeowner listing every history line (no filter) - DENIED', getDocs(collection(db.client, 'sites/liveBk1/hist')), false);
  await INV('F11: a builder with money still reads the draft_deleted line', getDoc(doc(db.builder, 'sites/liveBk1/hist/hd1')), true);
  await INV('F11: a builder with money still lists every history line',
    getDocs(collection(db.builder, 'sites/liveBk1/hist')).then((r) => { if (r.size !== 2) throw new Error('saw ' + r.size); }), true);
  await INV('F11: a crew still reads no history line', getDoc(doc(db.sub, 'sites/liveBk1/hist/hd2')), false);
  await INV_A1('A1 hist: any client write is DENIED (builder)', setDoc(doc(db.builder, 'sites/liveA/hist/h9'), { kind: 'sent', at: SRV() }));
  await INV_A1('A1 hist: any client write is DENIED (homeowner)', setDoc(doc(db.client, 'sites/liveA/hist/h9'), { kind: 'approved', at: SRV() }));
  await INV_A1('A1 hist: a builder cannot edit a line', setDoc(H(db.builder), { kind: 'void', at: SRV() }));
  await INV_A1('A1 hist: a builder cannot delete a line', deleteDoc(H(db.builder)));

  /* consent: the homeowner's own, never edited */
  const CONS = (uid, o) => Object.assign({ byUid: uid, at: SRV(), agreed: true, textV: 'esign-v1', appV: APPV }, o || {});
  await INV_A1('A1 consent: the homeowner cannot write another person\'s consent doc', setDoc(doc(db.client, `sites/liveA/consent/${U.builder}`), CONS(U.client)));
  await INV_A1('A1 consent: the builder cannot consent for the homeowner', setDoc(doc(db.builder, `sites/liveA/consent/${U.client}x`), CONS(U.builder)));
  await INV_A1('A1 consent: a consent with a phone time is DENIED', setDoc(doc(db.client, 'sites/liveGateJ/consent/' + U.client), CONS(U.client, { at: 1790000000000 })));
  await INV_A1('A1 consent: agreed must be true', setDoc(doc(db.client, 'sites/liveGateJ/consent/' + U.client), CONS(U.client, { agreed: false })));
  await INV_A1('A1 consent: never edited', setDoc(doc(db.client, `sites/liveA/consent/${U.client}`), CONS(U.client, { textV: 'esign-v2' })));
  await INV_A1('A1 consent: never deleted', deleteDoc(doc(db.client, `sites/liveA/consent/${U.client}`)));
  await INV('A1 consent: the homeowner reads their own', getDoc(doc(db.client, `sites/liveA/consent/${U.client}`)), true);
  await INV('A1 consent: the builder reads it (proof)', getDoc(doc(db.builder, `sites/liveA/consent/${U.client}`)), true);
  await INV('A1 consent: crew DENIED', getDoc(doc(db.sub, `sites/liveA/consent/${U.client}`)), false);

  /* flags: either side creates; never edited or deleted; crews never */
  const FLAG = (uid, o) => Object.assign({ kind: 'flag', targetType: 'inv', targetId: 'inv_r1', note: 'The total looks wrong', byUid: uid, at: SRV(), appV: APPV }, o || {});
  await INV('A1 flags: the homeowner flags an invoice', setDoc(doc(db.client, 'sites/liveA/flags/f1'), FLAG(U.client)), true);
  await INV('A1 flags: the builder flags a payment', setDoc(doc(db.builder, 'sites/liveA/flags/f2'), FLAG(U.builder, { targetType: 'pmt', targetId: 'pm_1' })), true);
  await INV('A1 flags: resolving is a new entry with a note and the flag id', setDoc(doc(db.builder, 'sites/liveA/flags/f3'), FLAG(U.builder, { kind: 'resolve', ref: 'f1', note: 'Fixed' })), true);
  await INV_A1('A1 flags: a resolve with no ref is DENIED', setDoc(doc(db.builder, 'sites/liveA/flags/f4'), FLAG(U.builder, { kind: 'resolve' })));
  await INV_A1('A1 flags: crew DENIED', setDoc(doc(db.sub, 'sites/liveA/flags/f5'), FLAG(U.sub)));
  await INV_A1('A1 flags: a builder without the money gate DENIED', setDoc(doc(db.builder2, 'sites/liveGate/flags/f6'), FLAG(U.builder2)));
  await INV_A1('A1 flags: a flag in someone else\'s name is DENIED', setDoc(doc(db.client, 'sites/liveA/flags/f7'), FLAG(U.builder)));
  await INV_A1('A1 flags: an empty note is DENIED', setDoc(doc(db.client, 'sites/liveA/flags/f8'), FLAG(U.client, { note: '' })));
  await INV_A1('A1 flags: a key outside the list is DENIED', setDoc(doc(db.client, 'sites/liveA/flags/f9'), FLAG(U.client, { amountC: 5 })));
  await INV_A1('A1 flags: no one can edit a flag', setDoc(doc(db.client, 'sites/liveA/flags/f1'), FLAG(U.client, { note: 'changed' })));
  await INV_A1('A1 flags: no one can delete a flag', deleteDoc(doc(db.builder, 'sites/liveA/flags/f1')));
  await INV('A1 flags: the homeowner reads flags', getDoc(doc(db.client, 'sites/liveA/flags/f1')), true);
  await INV('A1 flags: crew DENIED read', getDoc(doc(db.sub, 'sites/liveA/flags/f1')), false);
  /* 2.479.0 app (3c-4, M-18): exactly the docs the app writes (CO.stamp adds tappedAt), and the list it listens to. */
  const appFlag = (uid, o) => Object.assign({ kind: 'flag', targetType: 'co', targetId: 'app_s', note: 'Wrong room', byUid: uid, at: SRV(), appV: APPV, tappedAt: 9 }, o || {});
  await INV('A1 app 3c-4: the homeowner raises Something\'s wrong on a change order', setDoc(doc(db.client, 'sites/liveA/flags/fl_app1'), appFlag(U.client)), true);
  await INV('A1 app 3c-4: the builder raises one on a payment', setDoc(doc(db.builder, 'sites/liveA/flags/fl_app2'), appFlag(U.builder, { targetType: 'pmt', targetId: 'pm_9' })), true);
  await INV('A1 app 3c-4: the builder marks it resolved (a new entry naming the flag)', setDoc(doc(db.builder, 'sites/liveA/flags/fl_app3'), appFlag(U.builder, { kind: 'resolve', ref: 'fl_app1', note: 'Moved to the den' })), true);
  await INV_A1('A1 app 3c-4: a 501-character note is DENIED (the app cuts at 500)', setDoc(doc(db.client, 'sites/liveA/flags/fl_app4'), appFlag(U.client, { note: 'x'.repeat(501) })));
  await INV_A1('A1 app 3c-4: resolving by editing the flag is DENIED', setDoc(doc(db.builder, 'sites/liveA/flags/fl_app1'), appFlag(U.builder, { kind: 'resolve', ref: 'fl_app1' })));
  await INV('A1 app 3c-4: builder lists flags', getDocs(collection(db.builder, 'sites/liveA/flags')), true);
  await INV('A1 app 3c-4: homeowner lists flags', getDocs(collection(db.client, 'sites/liveA/flags')), true);
  await INV('A1 app 3c-4: crew DENIED listing flags', getDocs(collection(db.sub, 'sites/liveA/flags')), false);

  /* number claims: create once, never update or delete */
  await INV('A1 numbers: a builder claims co-100', setDoc(doc(db.builder, 'sites/liveA/numbers/co-100'), claimDoc(U.builder, 'co', 100)), true);
  await INV_A1('A1 numbers: a second claim of the same number is DENIED', setDoc(doc(db.builder2, 'sites/liveA/numbers/co-100'), claimDoc(U.builder2, 'co', 100)));
  await INV('A1 numbers: invoices use the same mechanism (inv-14)', setDoc(doc(db.builder, 'sites/liveA/numbers/inv-14'), claimDoc(U.builder, 'inv', 14)), true);
  await INV_A1('A1 numbers: the document id must match the kind and number', setDoc(doc(db.builder, 'sites/liveA/numbers/co-101'), claimDoc(U.builder, 'co', 102)));
  await INV_A1('A1 numbers: a claim cannot be deleted', deleteDoc(doc(db.builder, 'sites/liveA/numbers/co-100')));
  await INV_A1('A1 numbers: homeowner DENIED claiming', setDoc(doc(db.client, 'sites/liveA/numbers/co-103'), claimDoc(U.client, 'co', 103)));
  await INV_A1('A1 numbers: crew DENIED claiming', setDoc(doc(db.sub, 'sites/liveA/numbers/co-104'), claimDoc(U.sub, 'co', 104)));
  await INV_A1('A1 numbers: a claim with a phone time is DENIED', setDoc(doc(db.builder, 'sites/liveA/numbers/co-105'), Object.assign(claimDoc(U.builder, 'co', 105), { at: 1790000000000 })));
  /* 2.478.0 app (3c-3, M-6): Send writes the invoice record (the sync's replace shape) and numbers/inv-N in ONE batch. */
  const appInv = (id, no) => Object.assign({ data: { id, no: 'INV-' + String(no).padStart(3, '0'), title: 'Selections invoice', due: '', items: [{ label: 'Tile', amount: 250 }], total: 250, status: 'sent', t: 1791000000000, sentBy: 'Dean Walsh', payments: [] }, updatedAt: 9, updatedBy: 'devB' }, { byUid: U.builder, tappedAt: 9, appV: A2V, at: SRV() });
  const invSendBatch = (d, id, no, uid) => { const b = writeBatch(d); b.set(doc(d, `sites/liveA/inv/${id}`), appInv(id, no)); b.set(doc(d, `sites/liveA/numbers/inv-${no}`), claimDoc(uid || U.builder, 'inv', no)); return b.commit(); };
  await INV('A1 app 3c-3: Send an invoice: the record and its inv-15 claim in one batch: ALLOWED', invSendBatch(db.builder, 'inv_app1', 15), true);
  await INV_A1('A1 app 3c-3: a second phone sending with the same number (inv-15) is DENIED, record and all', invSendBatch(db.builder, 'inv_app2', 15));
  await INV('A1 app 3c-3: ... the invoice from the refused batch was not written', getDoc(doc(db.builder, 'sites/liveA/inv/inv_app2')).then(s => { if (s.exists()) throw new Error('written'); }), true);
  await INV('A1 app 3c-3: the builder lists claims to find the next number', getDocs(collection(db.builder, 'sites/liveA/numbers')), true);
  await INV('A1 app 3c-3: crew DENIED listing claims', getDocs(collection(db.sub, 'sites/liveA/numbers')), false);

  /* ══════════ STEP 5: Rules A2 (files only, not published) ══════════
     Allowed: the 2.481.0 app's real writes, replayed. Denied: each hole A2 closes, and the 2.480.0 shapes
     (no server time), which is the version break A2 brings (every phone must be on 2.481.0 first). */
  const i15 = (over, stamp) => Object.assign({ data: Object.assign({ id: 'inv_app1', no: 'INV-015', title: 'Selections invoice', due: '',
    items: [{ label: 'Tile', amount: 250 }], total: 250, status: 'sent', t: 1791000000000, sentBy: 'Dean Walsh', payments: [] }, over || {}),
    updatedAt: 20, updatedBy: 'devB' }, stamp === null ? { byUid: U.builder, tappedAt: 20, appV: '2.480.0' } : A2S(U.builder));
  const i15w = (over, stamp, d) => setDoc(doc(d || db.builder, 'sites/liveA/inv/inv_app1'), i15(over, stamp));
  // allowed: the sync's whole-record replace for what a builder really does to a sent invoice
  await INV('A2 app: record a payment on a sent invoice (sync replace, payments grow, status paid): ALLOWED',
    i15w({ status: 'paid', paidAt: 21, payments: [{ id: 'pm_a', amount: 250, t: 21 }] }), true);
  await INV('A2 app: void that payment (reason kept, the list keeps it, back to sent): ALLOWED',
    i15w({ status: 'sent', payments: [{ id: 'pm_a', amount: 250, t: 21, voidedAt: 22, voidReason: 'Check bounced', voidedBy: 'Dean Walsh' }] }), true);
  await INV('A2 app: append a credit line to a sent invoice (adj, new total): ALLOWED',
    i15w({ status: 'sent', items: [{ label: 'Tile', amount: 250 }, { label: 'Credit: chipped tile', amount: -50, adj: true }], total: 200,
      payments: [{ id: 'pm_a', amount: 250, t: 21, voidedAt: 22, voidReason: 'Check bounced', voidedBy: 'Dean Walsh' }] }), true);
  const i15now = { items: [{ label: 'Tile', amount: 250 }, { label: 'Credit: chipped tile', amount: -50, adj: true }], total: 200,
    payments: [{ id: 'pm_a', amount: 250, t: 21, voidedAt: 22, voidReason: 'Check bounced', voidedBy: 'Dean Walsh' }] };
  await INV('A2 app: save a draft with no number claim: ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', status: 'draft', items: [], total: 0, payments: [] }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder))), true);
  await INV('A2 app: edit the draft freely: ALLOWED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', status: 'draft', title: 'Draw 2', items: [{ label: 'x', amount: 9 }], total: 9, payments: [] }, updatedAt: 2, updatedBy: 'devB' }, A2S(U.builder))), true);
  // gap 2 (#71): a stale sync writing an old draft over a sent invoice
  await INV('A2 gap 2: a stale draft written over a sent invoice is DENIED', i15w(Object.assign({}, i15now, { status: 'draft' })), false);
  // gap 1 (#71): an old or switch-off phone that numbers on its own (no claim in the batch)
  await INV('A2 gap 1: sending a draft without claiming its number is DENIED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', no: 'INV-016', status: 'sent', items: [{ label: 'x', amount: 9 }], total: 9, payments: [] }, updatedAt: 3, updatedBy: 'devB' }, A2S(U.builder))), false);
  await INV('A2 gap 1: sending with a number someone already claimed (inv-15) is DENIED',
    (() => { const b = writeBatch(db.builder); b.set(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', no: 'INV-015', status: 'sent', items: [], total: 0, payments: [] }, updatedAt: 3, updatedBy: 'devB' }, A2S(U.builder))); return b.commit(); })(), false);
  await INV('A2 gap 1: a sent invoice created outright without a claim is DENIED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d2'), Object.assign({ data: { id: 'inv_d2', no: 'INV-017', status: 'sent', items: [], total: 0, payments: [] }, updatedAt: 3, updatedBy: 'devB' }, A2S(U.builder))), false);
  await INV('A2 gap 1: a number that is not INV-<digits> is DENIED',
    (() => { const b = writeBatch(db.builder); b.set(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', no: 'X-18', status: 'sent', items: [], total: 0, payments: [] }, updatedAt: 3, updatedBy: 'devB' }, A2S(U.builder))); b.set(doc(db.builder, 'sites/liveA/numbers/inv-18'), claimDoc(U.builder, 'inv', 18)); return b.commit(); })(), false);
  await INV('A2 app: sending the draft with its inv-16 claim in the same batch: ALLOWED',
    (() => { const b = writeBatch(db.builder); b.set(doc(db.builder, 'sites/liveA/inv/inv_d1'), Object.assign({ data: { id: 'inv_d1', no: 'INV-016', status: 'sent', items: [{ label: 'x', amount: 9 }], total: 9, payments: [] }, updatedAt: 3, updatedBy: 'devB' }, A2S(U.builder))); b.set(doc(db.builder, 'sites/liveA/numbers/inv-16'), claimDoc(U.builder, 'inv', 16)); return b.commit(); })(), true);
  // M-3: a sent invoice is locked
  await INV('A2 M-3: changing a sent invoice\'s number is DENIED', i15w(Object.assign({}, i15now, { status: 'sent', no: 'INV-099' })), false);
  await INV('A2 M-3: changing a sent invoice\'s title is DENIED', i15w(Object.assign({}, i15now, { status: 'sent', title: 'Something else' })), false);
  await INV('A2 M-3: editing an original line of a sent invoice is DENIED',
    i15w(Object.assign({}, i15now, { status: 'sent', items: [{ label: 'Tile', amount: 999 }, i15now.items[1]] })), false);
  await INV('A2 M-3: removing a credit line is DENIED', i15w(Object.assign({}, i15now, { status: 'sent', items: [i15now.items[0]] })), false);
  await INV('A2 M-3: appending a line that is not marked adj is DENIED',
    i15w(Object.assign({}, i15now, { status: 'sent', items: i15now.items.concat([{ label: 'Sneaky', amount: 500 }]) })), false);
  await INV('A2 M-3: dropping a payment from a sent invoice is DENIED', i15w(Object.assign({}, i15now, { status: 'sent', payments: [] })), false);
  await INV('A2 M-3: voiding without a reason is DENIED', i15w(Object.assign({}, i15now, { status: 'void', voidedAt: 30 })), false);
  await INV('A2 M-3: deleting a sent invoice is DENIED', deleteDoc(doc(db.builder, 'sites/liveA/inv/inv_app1')), false);
  await INV('A2 app: void with a reason: ALLOWED', i15w(Object.assign({}, i15now, { status: 'void', voidedAt: 30, voidReason: 'Duplicate of INV-016' })), true);
  await INV('A2 M-3: a void invoice cannot come back to sent', i15w(Object.assign({}, i15now, { status: 'sent', voidedAt: 30, voidReason: 'Duplicate of INV-016' })), false);
  await INV('A2 app: deleting a never-sent draft: ALLOWED', (async () => {
    await setDoc(doc(db.builder, 'sites/liveA/inv/inv_d3'), Object.assign({ data: { id: 'inv_d3', status: 'draft', items: [], total: 0, payments: [] }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder)));
    await deleteDoc(doc(db.builder, 'sites/liveA/inv/inv_d3')); })(), true);
  // M-7: who and the server time
  await INV('A2 M-7: a 2.480.0 invoice write (no server time) is DENIED', i15w(Object.assign({}, i15now, { status: 'void', voidedAt: 30, voidReason: 'x' }), null), false);
  await INV('A2 M-7: an invoice write naming someone else as byUid is DENIED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d4'), Object.assign({ data: { id: 'inv_d4', status: 'draft' }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder2))), false);
  await INV('A2 M-7: an invoice write with a phone time in "at" is DENIED',
    setDoc(doc(db.builder, 'sites/liveA/inv/inv_d4'), Object.assign({ data: { id: 'inv_d4', status: 'draft' }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder), { at: 1791200000000 })), false);
  await INV('A2 M-7: a 2.480.0 cost write is DENIED', setDoc(doc(db.builder, 'sites/liveA/costs/c_old'), { data: { id: 'c_old', amount: 1 }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, tappedAt: 1, appV: '2.480.0' }), false);
  await INV('A2 M-7: a 2.480.0 selection-money write is DENIED', setDoc(doc(db.builder, 'sites/liveA/selm/s9a'), Object.assign(SELM_DOC({ price: 1 }), { byUid: U.builder, tappedAt: 1, appV: '2.480.0' }), { merge: true }), false);
  await INV('A2 M-7: a 2.480.0 payment write is DENIED', setDoc(doc(db.builder, 'sites/liveA/pmts/pm_old'), { data: { id: 'pm_old', amount: 1 }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, tappedAt: 1, appV: '2.480.0' }), false);
  await INV('A2 M-7: the 2.480.0 homeowner Approve (unstamped) is DENIED',
    invWrite(db.client, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'approved', approvedAt: 1791130000009 }), 2, null), false);
  /* ══════════ #4: a stale whole-record invoice write can't drop or change a payment, or undo the homeowner's OK ══════════
     Phone A and phone B both hold INV-041. A records a payment; B, still holding the old copy, writes its own. */
  await INV('#4 setup: send INV-041 (record + inv-41 claim in one batch): ALLOWED', invSendBatch(db.builder, 'inv_p4', 41), true);
  const p4 = (over) => Object.assign({ data: Object.assign({ id: 'inv_p4', no: 'INV-041', title: 'Selections invoice', due: '', items: [{ label: 'Tile', amount: 250 }],
    total: 250, status: 'sent', t: 1791000000000, sentBy: 'Dean Walsh', payments: [] }, over || {}), updatedAt: 40, updatedBy: 'devB' }, A2S(U.builder));
  const p4w = (over) => setDoc(doc(db.builder, 'sites/liveA/inv/inv_p4'), p4(over));
  const PA = { id: 'pm_A', amount: 100, date: '2026-11-17', note: '' };
  const PB = { id: 'pm_B', amount: 50, date: '2026-11-17', note: 'from phone B' };
  const PC = { id: 'pm_C', amount: 150, date: '2026-11-18', note: '' };
  await INV('#4 phone A records a payment (append): ALLOWED', p4w({ payments: [PA] }), true);
  await INV('#4 STALE PHONE: phone B writes its old copy with its own payment in place of A\'s (same count) - DENIED', p4w({ payments: [PB] }), false);
  await INV('#4 STALE PHONE: phone B writes its old copy with no payments - DENIED', p4w({ payments: [] }), false);
  await INV('#4 STALE PHONE: phone B writes the old copy back unchanged after A\'s payment - DENIED', p4w({ status: 'sent', payments: [] }), false);
  await INV('#4 phone B, merged with the server first, appends its payment after A\'s: ALLOWED', p4w({ payments: [PA, PB] }), true);
  await INV('#4 changing a recorded payment\'s amount - DENIED', p4w({ payments: [Object.assign({}, PA, { amount: 1 }), PB] }), false);
  await INV('#4 swapping the order of recorded payments - DENIED', p4w({ payments: [PB, PA] }), false);
  await INV('#4 inserting a payment before the recorded ones - DENIED', p4w({ payments: [PC, PA, PB] }), false);
  await INV('#4 voiding without a reason - DENIED', p4w({ payments: [Object.assign({}, PA, { voidedAt: 41 }), PB] }), false);
  await INV('#4 voiding and changing the amount in the same write - DENIED', p4w({ payments: [Object.assign({}, PA, { amount: 1, voidedAt: 41, voidReason: 'Bounced', voidedBy: 'Dean Walsh' }), PB] }), false);
  const PAv = Object.assign({}, PA, { voidedAt: 41, voidReason: 'Bounced', voidedBy: 'Dean Walsh' });
  await INV('#4 app: void a payment with a reason (the existing void fields): ALLOWED', p4w({ payments: [PAv, PB] }), true);
  await INV('#4 un-voiding a payment - DENIED', p4w({ payments: [PA, PB] }), false);
  await INV('#4 rewriting a void reason - DENIED', p4w({ payments: [Object.assign({}, PAv, { voidReason: 'Other' }), PB] }), false);
  await INV('#4 more than 20 payments on one invoice - DENIED',
    p4w({ payments: [PAv, PB].concat(Array.from({ length: 19 }, (_, i) => ({ id: 'pm_x' + i, amount: 1, date: '2026-11-18', note: '' }))) }), false);
  // the homeowner's OK
  await INV('#4 setup: the homeowner approves INV-041 (status, approvedAt and what was agreed to): ALLOWED',
    setDoc(doc(db.client, 'sites/liveA/inv/inv_p4'), Object.assign({ data: { status: 'approved', approvedAt: 1791300000000, approvedTotal: 250, approvedBy: '' }, updatedAt: 42, updatedBy: 'dev-client' }, A2S(U.client)), { merge: true }), true);
  const OK = { status: 'approved', approvedAt: 1791300000000, approvedTotal: 250, approvedBy: '' };
  await INV('#4 2.528.0: a builder write dropping what the homeowner agreed to - DENIED', p4w({ status: 'approved', approvedAt: 1791300000000, payments: [PAv, PB] }), false);
  await INV('#4 2.528.0: a builder write changing the approved amount - DENIED', p4w(Object.assign({}, OK, { approvedTotal: 999, payments: [PAv, PB] })), false);
  await INV('#4 STALE PHONE: phone B writes its old "sent" copy over the homeowner\'s OK - DENIED', p4w({ payments: [PAv, PB] }), false);
  await INV('#4 STALE PHONE: status kept approved but approvedAt dropped - DENIED', p4w({ status: 'approved', payments: [PAv, PB] }), false);
  await INV('#4 approvedAt changed - DENIED', p4w(Object.assign({}, OK, { approvedAt: 1, payments: [PAv, PB] })), false);
  await INV('#4 app: a payment on an approved invoice keeps the OK: ALLOWED', p4w(Object.assign({}, OK, { payments: [PAv, PB, PC] })), true);
  await INV('#4 app: paid in full keeps approvedAt (status paid): ALLOWED', p4w(Object.assign({}, OK, { status: 'paid', paidAt: 43, payments: [PAv, PB, PC, { id: 'pm_D', amount: 50, date: '2026-11-19', note: '' }] })), true);
  await INV('#4 a paid, approved invoice going back to sent - DENIED', p4w(Object.assign({}, OK, { status: 'sent', paidAt: null, payments: [PAv, PB, PC, { id: 'pm_D', amount: 50, date: '2026-11-19', note: '' }] })), false);
  await INV('#4 app: voiding a payment reopens a paid, approved invoice as approved: ALLOWED',
    p4w(Object.assign({}, OK, { paidAt: null, payments: [PAv, PB, PC, { id: 'pm_D', amount: 50, date: '2026-11-19', note: '', voidedAt: 44, voidReason: 'Wrong invoice', voidedBy: 'Dean Walsh' }] })), true);
  await INV('#4 app: voiding an approved invoice keeps approvedAt: ALLOWED',
    p4w(Object.assign({}, OK, { status: 'void', voidedAt: 45, voidReason: 'Re-issued', paidAt: null, payments: [PAv, PB, PC, { id: 'pm_D', amount: 50, date: '2026-11-19', note: '', voidedAt: 44, voidReason: 'Wrong invoice', voidedBy: 'Dean Walsh' }] })), true);
  // M-5: payments are add-only
  const pmA = (over) => Object.assign({ data: { id: 'pm_a5', label: 'Deposit', amount: 2000 }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder), over || {});
  await INV('A2 app: record a payment (pmts): ALLOWED', setDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5'), pmA()), true);
  await INV('A2 app: the sync re-pushing the same payment: ALLOWED', setDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5'), pmA({ updatedAt: 2 }), { merge: true }), true);
  await INV('A2 M-5: changing a payment\'s amount is DENIED', setDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5'), pmA({ data: { id: 'pm_a5', label: 'Deposit', amount: 20 } })), false);
  const pmV = (why, at) => setDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5'), pmA({ data: { id: 'pm_a5', label: 'Deposit', amount: 2000, voidedAt: at || 5, voidReason: why, voidedBy: 'Dean Walsh' }, updatedAt: at || 5 }), { merge: true });
  await INV('A2 M-5: voiding a payment without a reason is DENIED', pmV(''), false);
  await INV('A2 M-5: a key outside the record next to a payment is DENIED', setDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5'), pmA({ amount: 1 }), { merge: true }), false);
  await INV('A2 M-5: deleting a payment is DENIED', deleteDoc(doc(db.builder, 'sites/liveA/pmts/pm_a5')), false);
  await INV('A2 app: void a payment with a reason: ALLOWED', pmV('Entered twice'), true);
  await INV('A2 M-5: voiding it a second time is DENIED', pmV('Again', 6), false);
  await INV('A2 app: the sync re-pushing the voided payment (new stamp, same record): ALLOWED', pmV('Entered twice'), true);
  await INV('A2 M-5: crew DENIED reading payments', getDoc(doc(db.sub, 'sites/liveA/pmts/pm_a5')), false);
  await INV('A2 M-5: a builder without the money gate DENIED reading payments', getDoc(doc(db.builder2, 'sites/liveGate/pmts/p1')), false);
  await INV('A2 M-5: a builder without the money gate DENIED writing a payment', setDoc(doc(db.builder2, 'sites/liveGate/pmts/pm_g1'), Object.assign({ data: { id: 'pm_g1', amount: 5 }, updatedAt: 1, updatedBy: 'devB2' }, A2S(U.builder2))), false);
  await INV('A2 setup: a fresh sent invoice inv_app3 (claim inv-19)', invSendBatch(db.builder, 'inv_app3', 19), true);
  const appr = (stamp, n) => setDoc(doc(db.client, 'sites/liveA/inv/inv_app3'), Object.assign({ data: { status: 'approved', approvedAt: 1791130000020 + n, approvedTotal: 250, approvedBy: '' }, updatedAt: 30 + n, updatedBy: 'dev-client' }, stamp), { merge: true });
  await INV('A2 M-7: a homeowner Approve naming someone else as byUid is DENIED', appr(A2S(U.builder), 1), false);
  await INV('A2 M-7: a homeowner Approve with a phone time in "at" is DENIED', appr(Object.assign(A2S(U.client), { at: 1791130000012 }), 2), false);
  await INV('A2 app: the 2.481.0 homeowner Approve (stamped, merge): ALLOWED', appr(A2S(U.client), 4), true);
  await INV('A2 M-5: the homeowner reads payments', getDoc(doc(db.client, 'sites/liveA/pmts/pm_a5')), true);
  // M-15: a minimum app version
  await testEnv.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'settings/money'), { minAppV: 2482 }); });
  await INV('A2 M-15: with minAppV 2482, a 2.481.0 invoice write is DENIED', setDoc(doc(db.builder, 'sites/liveA/inv/inv_d5'), Object.assign({ data: { id: 'inv_d5', status: 'draft' }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder))), false);
  await INV('A2 M-15: ... and a 2.481.0 homeowner Approve is DENIED', invWrite(db.client, 'inv_sent2', invBody({ id: 'inv_sent2', status: 'approved', approvedAt: 1791130000010 })), false);
  await INV('A2 M-15: ... and a 2.481.0 flag (A1 collection) is DENIED', setDoc(doc(db.client, 'sites/liveA/flags/fl_v1'), appFlag(U.client, { appV: A2V })), false);
  await INV('A2 M-15: ... a 2.482.0 invoice write: ALLOWED', setDoc(doc(db.builder, 'sites/liveA/inv/inv_d5'), Object.assign({ data: { id: 'inv_d5', status: 'draft' }, updatedAt: 1, updatedBy: 'devB' }, A2S(U.builder), { appV: '2.482.0' })), true);
  await testEnv.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), 'settings/money')); });
  await INV('A1 numbers: the builder reads claims', getDoc(doc(db.builder, 'sites/liveA/numbers/co-100')), true);
  await INV('A1 numbers: homeowner DENIED read', getDoc(doc(db.client, 'sites/liveA/numbers/co-100')), false);

  /* the version settings document: signed-in read, nobody writes */
  await testEnv.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'settings/money'), { minAppV: 2470 }); });
  await INV('A1 settings: a signed-in person reads settings/money', getDoc(doc(db.client, 'settings/money')), true);
  await INV('A1 settings: unauth DENIED', getDoc(doc(db.unauth, 'settings/money')), false);
  await INV('A1 settings: no client write (builder)', setDoc(doc(db.builder, 'settings/money'), { minAppV: 1 }), false);
  await INV('A1 settings: no client write (homeowner)', setDoc(doc(db.client, 'settings/money'), { minAppV: 1 }), false);
  await INV('A1 settings: no listing', getDocs(collection(db.builder, 'settings')), false);
  /* additive proof: the old record rules for existing names are untouched */
  await INV('A1 additive: a builder still writes a plain items record', setDoc(doc(db.builder, 'sites/liveA/items/a1_plain'), { data: { id: 1 }, updatedAt: 1, updatedBy: 'd' }), true);
  await INV('A1 additive: the homeowner still reads pmts', getDoc(doc(db.client, 'sites/liveA/pmts/r1')), true);

  /* ══════════ BOOKINGS (a crew sees only its own) ══════════ */
  const bkQ = (d, site, name) => query(collection(d, `sites/${site}/bk`), where('data.subName', '==', name));
  const exactly = (n, p) => p.then(r => { if (r.size !== n) throw new Error('expected ' + n + ' booking(s), saw ' + r.size); return r; });
  await INV('bookings: crew reads own bookings, filtered to the stamped name',
    exactly(1, getDocs(bkQ(db.sub, 'liveCrew', 'Clearwater Plumbing'))), true);
  await INV('bookings: crew reads own booking by id', getDoc(doc(db.sub, 'sites/liveCrew/bk/b1')), true);
  await INV('bookings: crew DENIED another crew\'s booking by id', getDoc(doc(db.sub, 'sites/liveCrew/bk/b2')), false);
  await INV('bookings: crew DENIED a query for another crew', getDocs(bkQ(db.sub, 'liveCrew', 'Brightpath Electric')), false);
  await INV('bookings: crew DENIED an unfiltered bookings query', getDocs(collection(db.sub, 'sites/liveCrew/bk')), false);
  await INV('bookings: a filter that contradicts the stamped name is refused (why the crew phone filters on the stamp)',
    getDocs(bkQ(db.sub, 'liveCrew', 'Mike Chen')), false);
  await INV('bookings: builder reads every booking', exactly(2, getDocs(collection(db.builder, 'sites/liveCrew/bk'))), true);
  await INV('bookings: stranger DENIED', getDocs(bkQ(db.stranger, 'liveCrew', 'Clearwater Plumbing')), false);
  await INV('bookings: a crew who typed their own name at signup still sees their booking (claim stamp + rule, end to end)',
    exactly(1, getDocs(bkQ(db.sub, 'liveJoin', (JOIN.meta.memberInfo[U.sub] || {}).name || ''))), true);

  /* ══════════ INVITES ══════════ */
  await INV('invites: get by exact code allowed signed-in', getDoc(doc(db.stranger, 'invites/SECRETCODE1')), true);
  await INV('invites: unauth DENIED get', getDoc(doc(db.unauth, 'invites/SECRETCODE1')), false);
  await INV('invites: LIST denied (no enumeration/harvest)', getDocs(collection(db.stranger, 'invites')), false);
  await INV('invites: create with createdBy=self allowed (owner, crew code)',
    setDoc(doc(db.builder, 'invites/NEWCODE1'), { createdBy: U.builder, role: 'sub', siteId: 'liveA' }), true);
  await INV('invites: create claiming someone else denied',
    setDoc(doc(db.stranger, 'invites/NEWCODE2'), { createdBy: U.builder, role: 'sub', siteId: 'liveA' }), false);
  await INV('invites: another builder DENIED revoking a code they did not send',
    updateDoc(doc(db.builder2, 'invites/SECRETCODE1'), { revoked: true, revokedAt: 1 }), false);
  await INV('invites: stranger holding the code DENIED revoking it',
    updateDoc(doc(db.stranger, 'invites/SECRETCODE1'), { revoked: true, revokedAt: 2 }), false);
  await INV('invites: creator DENIED reassigning createdBy while revoking',
    updateDoc(doc(db.builder, 'invites/SECRETCODE1'), { revoked: true, revokedAt: 3, createdBy: U.builder2 }), false);
  await INV('invites: creator revokes own invite (revoked/revokedAt only)',
    updateDoc(doc(db.builder, 'invites/SECRETCODE1'), { revoked: true, revokedAt: 4 }), true);
  await INV('invites: update touching other fields denied',
    updateDoc(doc(db.builder, 'invites/SECRETCODE1'), { trade: 'elec' }), false);
  await INV('invites: delete denied', deleteDoc(doc(db.builder, 'invites/SECRETCODE1')), false);
  await INV('invites: create with claimed already set denied',
    setDoc(doc(db.builder, 'invites/NEWCODE3'), { createdBy: U.builder, role: 'sub', siteId: 'liveA', claimed: true }), false);
  /* Option B must never widen reads on invites/{code}: signed out still gets nothing. */
  await INV('invites: option B - unauth still DENIED get of an open invite', getDoc(doc(db.unauth, 'invites/OPENCODE2')), false);
  await INV('invites: option B - unauth still DENIED list', getDocs(collection(db.unauth, 'invites')), false);

  /* ══════════ #3 (2.510.0): removing a teammate deletes them on the server ══════════
     A merge never deletes a map key: before 2.510.0 the removed person stayed in members, so their record access stayed.
     2.510.0 sends deleteField() for members, meta.members and meta.memberInfo. Only the owner may. */
  const rmWrite = (d, by, gone, keep) => setDoc(doc(d, 'sites/liveRm'), {
    meta: { members: { [gone]: deleteField() }, memberInfo: { [gone]: deleteField() } },
    members: { [gone]: deleteField() }, memberUids: keep, mode: 'live', updatedAt: 9, updatedBy: 'dev-x', updatedByUid: by }, { merge: true });
  await INV('#3 a non-owner builder (PM) removing the crew from a house - DENIED', rmWrite(db.builder2, U.builder2, U.sub, [U.builder, U.builder2]), false);
  await INV('#3 the teammate reads the house records before removal', getDoc(doc(db.builder2, 'sites/liveRm/items/r1')), true);
  await INV('#3 the owner removes the teammate the 2.510.0 way (deleteField on members, meta.members, meta.memberInfo): ALLOWED',
    rmWrite(db.builder, U.builder, U.builder2, [U.builder, U.sub]), true);
  await INV('#3 ... the removed teammate can no longer read the house records', getDoc(doc(db.builder2, 'sites/liveRm/items/r1')), false);
  await INV('#3 ... nor the house', getDoc(doc(db.builder2, 'sites/liveRm')), false);
  await INV('#3 ... the crew still can', getDoc(doc(db.sub, 'sites/liveRm/sel/r1')), true);   /* 2.527.0: a selection; an untagged note is builder-only now */
  /* ══════════ #1 (pre-launch review): who may make a code ══════════
     Homeowner or crew: the house owner or a builder with the money gate there.
     Team: only the owner of the house the code names. A role or money gates ride
     along only from the owner. Written exactly as the app writes them. */
  const codeDoc = (code, role, siteId, by, extra) => Object.assign({ code, role, siteId, subId: '', name: '', trade: '', mode: 'live', createdBy: by, t: 1 }, extra || {});
  const TEAM_EXTRA = { setup: false, rpRole: 'pm', gates: { moneyJob: true, moneyCo: false } };
  await INV('#1 invites: owner makes a homeowner code (app createInvite shape)',
    setDoc(doc(db.builder, 'invites/OWNHO1'), codeDoc('OWNHO1', 'client', 'liveA', U.builder)), true);
  await INV('#1 invites: owner makes a crew code (app createInvite shape)',
    setDoc(doc(db.builder, 'invites/OWNCR1'), codeDoc('OWNCR1', 'sub', 'liveA', U.builder, { subId: 's1', name: 'Clearwater Plumbing', trade: 'plumb' })), true);
  await INV('#1 invites: owner makes a team code naming a house they own (app mintTeamInvite shape)',
    setDoc(doc(db.builder, 'invites/OWNTM1'), codeDoc('OWNTM1', 'team', 'liveA', U.builder, TEAM_EXTRA)), true);
  await INV('#1 invites: owner may hand out rpRole owner and gates',
    setDoc(doc(db.builder, 'invites/OWNTM2'), codeDoc('OWNTM2', 'team', 'liveA', U.builder, { rpRole: 'owner', gates: { moneyJob: true, moneyCo: true } })), true);
  await INV('#1 invites: a roster entry with rpRole owner counts as the owner',
    setDoc(doc(db.builder2, 'invites/RPOWN1'), codeDoc('RPOWN1', 'team', 'liveRpOwner', U.builder2, TEAM_EXTRA)), true);
  await INV('#1 invites: money builder (moneyJob) makes a homeowner code',
    setDoc(doc(db.builder2, 'invites/MBHO1'), codeDoc('MBHO1', 'client', 'liveGateJ', U.builder2)), true);
  await INV('#1 invites: money builder makes a crew code',
    setDoc(doc(db.builder2, 'invites/MBCR1'), codeDoc('MBCR1', 'sub', 'liveGateJ', U.builder2, { name: 'Brightpath Electric', trade: 'elec' })), true);
  await INV('#1 invites: money builder DENIED a team code',
    setDoc(doc(db.builder2, 'invites/MBTM1'), codeDoc('MBTM1', 'team', 'liveGateJ', U.builder2, TEAM_EXTRA)), false);
  await INV('#1 invites: money builder DENIED handing out rpRole',
    setDoc(doc(db.builder2, 'invites/MBRP1'), codeDoc('MBRP1', 'client', 'liveGateJ', U.builder2, { rpRole: 'owner' })), false);
  await INV('#1 invites: money builder DENIED handing out gates',
    setDoc(doc(db.builder2, 'invites/MBGT1'), codeDoc('MBGT1', 'sub', 'liveGateJ', U.builder2, { gates: { moneyJob: true } })), false);
  await INV('#1 invites: builder without money DENIED a homeowner code',
    setDoc(doc(db.builder2, 'invites/PMHO1'), codeDoc('PMHO1', 'client', 'liveGate', U.builder2)), false);
  await INV('#1 invites: builder without money DENIED a crew code',
    setDoc(doc(db.builder2, 'invites/PMCR1'), codeDoc('PMCR1', 'sub', 'liveGate', U.builder2)), false);
  await INV('#1 EXPLOIT: crew X DENIED a team code (owner role + money gates) on a house they work on',
    setDoc(doc(db.sub, 'invites/EVILTM1'), codeDoc('EVILTM1', 'team', 'liveA', U.sub, { rpRole: 'owner', gates: { moneyJob: true, moneyCo: true } })), false);
  await INV('#1 EXPLOIT: crew X DENIED a plain team code too',
    setDoc(doc(db.sub, 'invites/EVILTM2'), codeDoc('EVILTM2', 'team', 'liveA', U.sub, TEAM_EXTRA)), false);
  await INV('#1 EXPLOIT: crew X DENIED a team code with no house named (the pre-#1 app shape)',
    setDoc(doc(db.sub, 'invites/EVILTM3'), codeDoc('EVILTM3', 'team', '', U.sub, TEAM_EXTRA)), false);
  await INV('#1 EXPLOIT: crew X DENIED a homeowner code (would read the money)',
    setDoc(doc(db.sub, 'invites/EVILHO1'), codeDoc('EVILHO1', 'client', 'liveA', U.sub)), false);
  await INV('#1 EXPLOIT: crew X DENIED a crew code for a second account',
    setDoc(doc(db.sub, 'invites/EVILCR1'), codeDoc('EVILCR1', 'sub', 'liveA', U.sub)), false);
  /* The exploit end to end: even after X made a code, Y has nothing to claim. */
  await INV('#1 EXPLOIT: account Y cannot claim the code X was refused (it does not exist)',
    (() => { const b = writeBatch(db.stranger);
      b.update(doc(db.stranger, 'invites/EVILTM1'), { claimed: true, claimedAt: 1 });
      b.set(doc(db.stranger, `invites/EVILTM1/claims/${U.stranger}`), { name: 'Y', t: 1 });
      return b.commit(); })(), false);
  await INV('#1 invites: homeowner DENIED any code',
    setDoc(doc(db.client, 'invites/HOCR1'), codeDoc('HOCR1', 'sub', 'liveA', U.client)), false);
  await INV('#1 invites: stranger DENIED a code for a house they are not on',
    setDoc(doc(db.stranger, 'invites/STRHO1'), codeDoc('STRHO1', 'client', 'liveA', U.stranger)), false);
  await INV('#1 invites: owner of liveB DENIED a code naming liveA',
    setDoc(doc(db.otherBuilder, 'invites/XHO1'), codeDoc('XHO1', 'client', 'liveA', U.otherBuilder)), false);
  await INV('#1 invites: DENIED for a house that does not exist',
    setDoc(doc(db.builder, 'invites/NOHOUSE1'), codeDoc('NOHOUSE1', 'client', 'noSuchHouse', U.builder)), false);
  await INV('#1 invites: DENIED on a non-live house, even for its builder',
    setDoc(doc(db.demoMember, 'invites/DEMO1'), codeDoc('DEMO1', 'client', 'demoStamped', U.demoMember)), false);
  await INV('#1 invites: DENIED with no role or an unknown role',
    setDoc(doc(db.builder, 'invites/BADROLE1'), codeDoc('BADROLE1', 'builder', 'liveA', U.builder)), false);
  await INV('#1 invites: DENIED with no siteId',
    setDoc(doc(db.builder, 'invites/NOSITE1'), { code: 'NOSITE1', role: 'client', createdBy: U.builder }), false);

  /* ══════════ N-2: one code, one person ══════════ */
  const claimBatch = (d, code, who) => {
    const b = writeBatch(d);
    b.update(doc(d, `invites/${code}`), { claimed: true, claimedAt: 1 });
    b.set(doc(d, `invites/${code}/claims/${who}`), { name: who, t: 1 });
    return b.commit();
  };
  await INV('claims: N-2 a bare claim that does not mark the code used is DENIED',
    setDoc(doc(db.sub, `invites/CLAIMCODE5/claims/${U.sub}`), { at: 1 }), false);
  await INV('claims: N-2 claim + mark used in one batch allowed (first person)',
    claimBatch(db.sub, 'CLAIMCODE5', U.sub), true);
  await INV('claims: N-2 second person DENIED - the code is used',
    claimBatch(db.client, 'CLAIMCODE5', U.client), false);
  await INV('claims: N-2 second person DENIED a bare claim too',
    setDoc(doc(db.client, `invites/CLAIMCODE5/claims/${U.client}`), { at: 1 }), false);
  await INV('invites: N-2 joiner cannot mark the code unused again',
    updateDoc(doc(db.sub, 'invites/CLAIMCODE5'), { claimed: false }), false);
  await INV('invites: N-2 builder cannot mark the code unused again',
    updateDoc(doc(db.builder, 'invites/CLAIMCODE5'), { claimed: false }), false);
  await INV('invites: N-2 stranger DENIED marking a code used without claiming it',
    updateDoc(doc(db.stranger, 'invites/CLAIMCODE6'), { claimed: true, claimedAt: 1 }), false);
  await INV('invites: N-2 joiner DENIED touching other fields while claiming', (() => {
    const b = writeBatch(db.client);
    b.update(doc(db.client, 'invites/CLAIMCODE6'), { claimed: true, claimedAt: 1, role: 'team' });
    b.set(doc(db.client, `invites/CLAIMCODE6/claims/${U.client}`), { t: 1 });
    return b.commit();
  })(), false);
  await INV('claims: N-2 a revoked code cannot be claimed',
    claimBatch(db.client, 'SECRETCODE1', U.client), false);
  await INV('claims: N-2 an already-used code cannot be claimed', claimBatch(db.client, 'USEDCODE3', U.client), false);
  await INV('claims: create under someone else\'s uid denied',
    setDoc(doc(db.stranger, `invites/SECRETCODE1/claims/${U.sub}`), { at: 1 }), false);
  await INV('claims: update denied (immutable)',
    updateDoc(doc(db.sub, `invites/SECRETCODE1/claims/${U.sub}`), { at: 2 }), false);
  await INV('claims: delete denied (immutable)',
    deleteDoc(doc(db.sub, `invites/SECRETCODE1/claims/${U.sub}`)), false);
  await INV('claims: stranger DENIED creating a fresh claim under another uid',
    setDoc(doc(db.stranger, `invites/SECRETCODE1/claims/${U.client}`), { at: 1 }), false);
  await INV('claims: joiner reads own claim',
    getDoc(doc(db.sub, `invites/SECRETCODE1/claims/${U.sub}`)), true);
  await INV('claims: builder who sent the code reads the claim',
    getDoc(doc(db.builder, `invites/SECRETCODE1/claims/${U.sub}`)), true);
  await INV('claims: builder who sent the code lists claims',
    getDocs(collection(db.builder, 'invites/SECRETCODE1/claims')), true);
  await INV('claims: stranger DENIED read', getDoc(doc(db.stranger, `invites/SECRETCODE1/claims/${U.sub}`)), false);
  await INV('claims: another builder on the house DENIED read (did not send the code)',
    getDoc(doc(db.builder2, `invites/SECRETCODE1/claims/${U.sub}`)), false);
  await INV('claims: signed-out DENIED read', getDoc(doc(db.unauth, `invites/SECRETCODE1/claims/${U.sub}`)), false);
  await INV('claims: stranger DENIED list', getDocs(collection(db.stranger, 'invites/SECRETCODE1/claims')), false);
  await INV('claims: another builder DENIED list', getDocs(collection(db.builder2, 'invites/SECRETCODE1/claims')), false);

  /* ══════════ INVITE PREVIEWS (option B) ══════════ */
  await INV('previews: signed-out get by exact code allowed (join screen before sign-up)',
    getDoc(doc(db.unauth, 'invitePreviews/OPENCODE2')), true);
  await INV('previews: signed-in get by exact code allowed', getDoc(doc(db.stranger, 'invitePreviews/OPENCODE2')), true);
  await INV('previews: holds only the builder name and the street', (async () => {
    const snap = await getDoc(doc(db.unauth, 'invitePreviews/OPENCODE2'));
    const keys = Object.keys(snap.data() || {}).sort().join(',');
    if (keys !== 'builder,street') throw new Error('preview fields: ' + keys);
  })(), true);
  await INV('previews: signed-out LIST denied', getDocs(collection(db.unauth, 'invitePreviews')), false);
  await INV('previews: signed-in LIST denied', getDocs(collection(db.stranger, 'invitePreviews')), false);
  await INV('previews: builder LIST denied', getDocs(collection(db.builder, 'invitePreviews')), false);
  await INV('previews: used code - preview unreadable', getDoc(doc(db.unauth, 'invitePreviews/USEDCODE3')), false);
  await INV('previews: revoked code - preview unreadable', getDoc(doc(db.unauth, 'invitePreviews/REVOKED4')), false);
  await INV('previews: no invite behind the code - unreadable', getDoc(doc(db.unauth, 'invitePreviews/NOSUCHCODE')), false);
  await INV('previews: sender creates one with builder + street',
    setDoc(doc(db.builder, 'invitePreviews/PREVCODE7'), { builder: 'Calder Homes', street: '9 Oak Ave' }), true);
  await INV('previews: a third field is refused',
    setDoc(doc(db.builder, 'invitePreviews/CLAIMCODE6'), { builder: 'Calder Homes', street: '9 Oak Ave', siteId: 'liveA' }), false);
  await INV('previews: the creator uid is refused',
    setDoc(doc(db.builder, 'invitePreviews/CLAIMCODE6'), { builder: 'Calder Homes', street: '9 Oak Ave', createdBy: U.builder }), false);
  await INV('previews: a missing field is refused',
    setDoc(doc(db.builder, 'invitePreviews/CLAIMCODE6'), { builder: 'Calder Homes' }), false);
  await INV('previews: a non-text field is refused',
    setDoc(doc(db.builder, 'invitePreviews/CLAIMCODE6'), { builder: 'Calder Homes', street: { siteId: 'liveA' } }), false);
  await INV('previews: another builder DENIED creating one for an invite they did not send',
    setDoc(doc(db.builder2, 'invitePreviews/CLAIMCODE6'), { builder: 'Other', street: '1 Main' }), false);
  await INV('previews: stranger DENIED creating one', setDoc(doc(db.stranger, 'invitePreviews/CLAIMCODE6'), { builder: 'X', street: 'Y' }), false);
  await INV('previews: signed-out DENIED creating one', setDoc(doc(db.unauth, 'invitePreviews/CLAIMCODE6'), { builder: 'X', street: 'Y' }), false);
  await INV('previews: no preview without an invite behind it',
    setDoc(doc(db.builder, 'invitePreviews/NOSUCHCODE'), { builder: 'X', street: 'Y' }), false);
  await INV('previews: update denied (write once)',
    setDoc(doc(db.builder, 'invitePreviews/PREVCODE7'), { builder: 'Calder Homes', street: '10 Oak Ave' }), false);
  await INV('previews: stranger DENIED delete', deleteDoc(doc(db.stranger, 'invitePreviews/PREVCODE7')), false);
  await INV('previews: another builder DENIED delete', deleteDoc(doc(db.builder2, 'invitePreviews/PREVCODE7')), false);
  await INV('previews: sender deletes it (revoke)', deleteDoc(doc(db.builder, 'invitePreviews/PREVCODE7')), true);

  /* ══════════ ORGS ══════════ */
  await INV('orgs: member reads', getDoc(doc(db.builder, 'orgs/org1')), true);
  await INV('orgs: non-member DENIED read of existing', getDoc(doc(db.stranger, 'orgs/org1')), false);
  await INV('orgs: signed-in get of missing org allowed', getDoc(doc(db.stranger, 'orgs/orgDoesNotExist')), true);
  /* a new builder's own first house, before it names a company: only here, so other checks still find the stranger on no house */
  await testEnv.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'sites/liveNewB'), { mode: 'live', street: 'First house',
    members: { [U.stranger]: 'builder' }, memberUids: [U.stranger], meta: { memberInfo: { [U.stranger]: { name: 'New', rpRole: 'owner' } } } }));
  await INV('orgs: create stamping self builder and owner, naming their own house, allowed',
    setDoc(doc(db.stranger, 'orgs/orgNew'), { members: { [U.stranger]: 'builder' }, owner: U.stranger, ownerSite: 'liveNewB' }), true);
  /* Audit 2, P0-1: an invited PM's phone made the missing company record with the PM as owner, and the builder could never
     subscribe. The phone that makes it now names a house it owns, or is the only builder on. */
  await testEnv.withSecurityRulesDisabled(c => deleteDoc(doc(c.firestore(), 'sites/liveNewB')));
  await INV('AUDIT 2 (P0-1) orgs create: DENIED naming no house (every app before 2.708.2)',
    setDoc(doc(db.builder2, 'orgs/orgLate'), { id: 'orgLate', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, owner: U.builder2 }), false);
  await INV('AUDIT 2 (P0-1) orgs create: DENIED to a PM naming the builder\'s house',
    setDoc(doc(db.builder2, 'orgs/orgLate'), { id: 'orgLate', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, owner: U.builder2, ownerSite: 'liveNoOrg' }), false);
  await INV('AUDIT 2 (P0-1) orgs create: DENIED naming a house that is not there',
    setDoc(doc(db.builder, 'orgs/orgLate'), { id: 'orgLate', members: { [U.builder]: 'builder' }, owner: U.builder, ownerSite: 'noSuchHouse' }), false);
  await INV('AUDIT 2 (P0-1) orgs create: DENIED naming someone else\'s house',
    setDoc(doc(db.stranger, 'orgs/orgLate'), { id: 'orgLate', members: { [U.stranger]: 'builder' }, owner: U.stranger, ownerSite: 'liveNoOrg' }), false);
  await INV('AUDIT 2 (P0-1) orgs create: DENIED to the homeowner of the house',
    setDoc(doc(db.client, 'orgs/orgHo'), { id: 'orgHo', members: { [U.client]: 'builder' }, owner: U.client, ownerSite: 'liveSoloPm' }), false);
  await INV('AUDIT 2 (P0-1) orgs create: the builder makes it, naming their house, with the PM on it (the app\'s own write)',
    setDoc(doc(db.builder, 'orgs/orgLate'), { id: 'orgLate', prefs: {}, teamInvites: [], members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, owner: U.builder, updatedAt: 1, updatedBy: 'devB', ownerSite: 'liveNoOrg' }), true);
  await INV('AUDIT 2 (P0-1) orgs create: ... and saves it again later naming no house, as the owner',
    setDoc(doc(db.builder, 'orgs/orgLate'), { id: 'orgLate', prefs: { a: 1 }, teamInvites: [], members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, owner: U.builder, updatedAt: 2, updatedBy: 'devB' }), true);
  await INV('AUDIT 2 (P0-1) orgs create: the only builder on a house starts its company, whatever role they signed up with',
    setDoc(doc(db.builder2, 'orgs/orgSolo'), { id: 'orgSolo', members: { [U.builder2]: 'builder' }, owner: U.builder2, ownerSite: 'liveSoloPm' }), true);
  await INV('orgs: 2.528.0 create without naming self as owner DENIED',
    setDoc(doc(db.stranger, 'orgs/orgNew3'), { members: { [U.stranger]: 'builder' } }), false);
  await INV('orgs: 2.528.0 create naming someone else as owner DENIED',
    setDoc(doc(db.stranger, 'orgs/orgNew4'), { members: { [U.stranger]: 'builder' }, owner: U.builder }), false);
  await INV('orgs: create without self-as-builder denied',
    setDoc(doc(db.sub, 'orgs/orgNew2'), { members: { [U.builder]: 'builder' } }), false);
  await INV('orgs: 2.528.0 a builder on a record with no owner yet changes setup without marking it for review - DENIED',
    updateDoc(doc(db.builder, 'orgs/org1'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 1 } }), false);
  await INV('orgs: builder updates keeping self builder (setup marked for the owner\'s review)',
    updateDoc(doc(db.builder, 'orgs/org1'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 1, _prov: { approved: false } } }), true);
  await INV('orgs: update by non-member denied',
    updateDoc(doc(db.stranger, 'orgs/org1'), { prefs: { a: 2 } }), false);
  await INV('orgs: builder cannot drop own builder role in update',
    updateDoc(doc(db.builder2, 'orgs/org1'), { members: { [U.builder]: 'builder' } }), false);

  /* ══════════ 2.528.0: the company record has an owner ══════════ */
  await INV('orgs owner: the owner adds a member and changes setup', updateDoc(doc(db.builder, 'orgs/orgO'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder', [U.stranger]: 'builder' }, prefs: { a: 2, devGrants: [{ h: 'hx', email: 'tester@x.com' }] } }), true);
  await INV('orgs owner: the owner takes that member back off', updateDoc(doc(db.builder, 'orgs/orgO'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' } }), true);
  await INV('orgs owner: the owner DENIED handing the record to someone else', updateDoc(doc(db.builder, 'orgs/orgO'), { owner: U.builder2 }), false);
  await INV('orgs owner: the owner DENIED leaving the members', updateDoc(doc(db.builder, 'orgs/orgO'), { members: { [U.builder2]: 'builder' } }), false);
  await INV('orgs teammate: DENIED removing the owner from the members', updateDoc(doc(db.builder2, 'orgs/orgO'), { members: { [U.builder2]: 'builder' } }), false);
  await INV('orgs teammate: DENIED adding a member', updateDoc(doc(db.builder2, 'orgs/orgO'), { ['members.' + U.stranger]: 'builder' }), false);
  await INV('orgs teammate: DENIED making themselves the owner', updateDoc(doc(db.builder2, 'orgs/orgO'), { owner: U.builder2 }), false);
  await INV('orgs teammate: DENIED claiming it as if it had no owner', updateDoc(doc(db.builder2, 'orgs/orgO'), { owner: U.builder2, ownerSite: 'liveOrgH' }), false);
  await INV('orgs teammate: DENIED changing who may open the workbench', updateDoc(doc(db.builder2, 'orgs/orgO'), { prefs: { a: 2, devGrants: [{ h: 'hx', email: 'tester@x.com' }, { h: 'hy', email: 'me@x.com' }], _prov: { approved: false } } }), false);
  await INV('orgs teammate: DENIED a setup change marked as approved', updateDoc(doc(db.builder2, 'orgs/orgO'), { prefs: { a: 3, devGrants: [{ h: 'hx', email: 'tester@x.com' }], _prov: { approved: true } } }), false);
  await INV('orgs teammate: a setup change waiting for the owner\'s review', updateDoc(doc(db.builder2, 'orgs/orgO'), { prefs: { a: 3, devGrants: [{ h: 'hx', email: 'tester@x.com' }], _prov: { by: 'Pat PM', approved: false } }, updatedAt: 5, updatedBy: 'devB2' }), true);
  await INV('orgs teammate: the team invite list', updateDoc(doc(db.builder2, 'orgs/orgO'), { teamInvites: [{ code: 'T1', status: 'open' }], updatedAt: 6, updatedBy: 'devB2' }), true);
  await INV('orgs teammate: DENIED rewriting the whole record (set)', setDoc(doc(db.builder2, 'orgs/orgO'), { id: 'orgO', owner: U.builder, members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 3, devGrants: [{ h: 'hx', email: 'tester@x.com' }], _prov: { by: 'Pat PM', approved: false } }, teamInvites: [], extra: 1 }), false);
  await INV('orgs owner: the owner approves the setup', updateDoc(doc(db.builder, 'orgs/orgO'), { prefs: { a: 3, devGrants: [{ h: 'hx', email: 'tester@x.com' }], _prov: { by: 'Pat PM', approved: true, approvedBy: 'Dean' } } }), true);
  await INV('orgs: a stranger still DENIED', updateDoc(doc(db.stranger, 'orgs/orgO'), { teamInvites: [] }), false);
  // company Money (moneyCo) is the owner's alone; these are the app's own writes (Org.sendMoney and Org.push)
  await INV('orgs Money: DENIED to a teammate giving it to themselves', updateDoc(doc(db.builder2, 'orgs/orgO'), { ['moneyCo.' + U.builder2]: true }), false);
  await INV('orgs Money: the owner gives it to a teammate', updateDoc(doc(db.builder, 'orgs/orgO'), { ['moneyCo.' + U.builder2]: true }), true);
  await INV('orgs Money: the owner turns it off', updateDoc(doc(db.builder, 'orgs/orgO'), { ['moneyCo.' + U.builder2]: false }), true);
  await INV('orgs Money: DENIED to a teammate turning it back on', updateDoc(doc(db.builder2, 'orgs/orgO'), { ['moneyCo.' + U.builder2]: true }), false);
  await INV('orgs Money: DENIED to a teammate sending it along with a team invite change', updateDoc(doc(db.builder2, 'orgs/orgO'), { teamInvites: [], moneyCo: { [U.builder2]: true } }), false);
  await INV('orgs Money: DENIED to a teammate taking the field off', updateDoc(doc(db.builder2, 'orgs/orgO'), { moneyCo: deleteField() }), false);
  await INV('orgs Money: DENIED to someone outside the company', updateDoc(doc(db.stranger, 'orgs/orgO'), { ['moneyCo.' + U.stranger]: true }), false);
  await INV('orgs Money: a teammate still changes the team invite list with Money on the record', updateDoc(doc(db.builder2, 'orgs/orgO'), { teamInvites: [{ code: 'T1', status: 'open' }] }), true);
  const orgSave = { id: 'orgO', owner: U.builder, members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 3, devGrants: [{ h: 'hx', email: 'tester@x.com' }] }, teamInvites: [], updatedAt: 7, updatedBy: 'devB' };
  await INV('orgs Money: the owner saves the rest of the record (only its own fields)', setDoc(doc(db.builder, 'orgs/orgO'), orgSave, { mergeFields: Object.keys(orgSave) }), true);
  await INV('orgs Money: ... and what the owner picked is still there', getDoc(doc(db.builder, 'orgs/orgO')).then((d) => { if ((d.data().moneyCo || {})[U.builder2] !== false) throw new Error('moneyCo lost: ' + JSON.stringify(d.data())); }), true);
  // a record from before owners
  await INV('orgs claim: a teammate on a record with no owner may change the team invite list', updateDoc(doc(db.builder2, 'orgs/orgL'), { teamInvites: [{ code: 'T2', status: 'open' }] }), true);
  await INV('orgs claim: DENIED to a builder who is not the owner of the house it names', updateDoc(doc(db.builder2, 'orgs/orgL'), { owner: U.builder2, ownerSite: 'liveOrgH' }), false);
  await INV('orgs claim: DENIED naming a house of another company', updateDoc(doc(db.builder, 'orgs/orgL'), { owner: U.builder, ownerSite: 'liveOrgX' }), false);
  await INV('orgs claim: DENIED naming no house', updateDoc(doc(db.builder, 'orgs/orgL'), { owner: U.builder }), false);
  await INV('orgs claim: DENIED in someone else\'s name', updateDoc(doc(db.builder, 'orgs/orgL'), { owner: U.builder2, ownerSite: 'liveOrgH' }), false);
  /* Break-it 3 (S2): a record with a second member is claimed by nobody from a phone. "Owner of one of its houses" proves
     nothing there (any account creates a house naming any company, and the creator counts as its owner), so the real
     owner of a shared record from before owners is set once by hand, not claimed. */
  await INV('BREAK-IT 3 (S2) orgs claim: DENIED to the owner of one of its houses while another builder is on the record (only a sole member claims)', setDoc(doc(db.builder, 'orgs/orgL'), { id: 'orgL', owner: U.builder, ownerSite: 'liveOrgH', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 1 }, teamInvites: [{ code: 'T2', status: 'open' }] }), false);
  await INV('orgs claim: ... and the teammate still cannot drop anyone from the owner-less record', updateDoc(doc(db.builder2, 'orgs/orgL'), { members: { [U.builder2]: 'builder' } }), false);
  await INV('BREAK-IT 3 (S2) orgs claim: DENIED to the sole member naming no house', updateDoc(doc(db.builder, 'orgs/orgS'), { owner: U.builder }), false);
  await INV('BREAK-IT 3 (S2) orgs claim: the sole member of a record with no owner claims it, naming one of its houses', setDoc(doc(db.builder, 'orgs/orgS'), { id: 'orgS', owner: U.builder, ownerSite: 'liveOrgS', members: { [U.builder]: 'builder' }, prefs: { a: 1 }, teamInvites: [] }), true);
  await INV('orgs claim: ... and then, as the owner, adds a teammate', updateDoc(doc(db.builder, 'orgs/orgS'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' } }), true);
  await INV('orgs claim: ... who cannot drop the owner', updateDoc(doc(db.builder2, 'orgs/orgS'), { members: { [U.builder2]: 'builder' } }), false);

  /* ══════════ 2.528.0: a sent invoice keeps its total and due date ══════════ */
  await INV('A2 setup: a fresh sent invoice inv_t28 (claim inv-28)', invSendBatch(db.builder, 'inv_t28', 28), true);
  const t28 = (over) => setDoc(doc(db.builder, 'sites/liveA/inv/inv_t28'), Object.assign({ data: Object.assign({ id: 'inv_t28', no: 'INV-028', title: 'Selections invoice', due: '',
    items: [{ label: 'Tile', amount: 250 }], total: 250, status: 'sent', t: 1791000000000, sentBy: 'Dean Walsh', payments: [] }, over || {}), updatedAt: 50, updatedBy: 'devB' }, A2S(U.builder)));
  await INV('2.528.0 a sent invoice\'s total changed without a credit or charge - DENIED', t28({ total: 2500 }), false);
  await INV('2.528.0 a sent invoice\'s due date changed - DENIED', t28({ due: '2026-12-31' }), false);
  await INV('2.528.0 a cents twin that disagrees with the total - DENIED', t28({ totalC: 2500 }), false);
  await INV('2.528.0 the cents twin added to a sent invoice (agrees): ALLOWED', t28({ totalC: 25000 }), true);
  await INV('2.528.0 a charge appended with a total that does not add up - DENIED', t28({ totalC: 25000, items: [{ label: 'Tile', amount: 250 }, { label: 'Extra grout', amount: 40, adj: true }], total: 300 }), false);
  await INV('2.528.0 a charge appended with the new total: ALLOWED', t28({ totalC: 29000, items: [{ label: 'Tile', amount: 250 }, { label: 'Extra grout', amount: 40, adj: true }], total: 290 }), true);
  await INV('2.528.0 a builder marking a waiting invoice approved - DENIED', t28({ totalC: 29000, items: [{ label: 'Tile', amount: 250 }, { label: 'Extra grout', amount: 40, adj: true }], total: 290, status: 'approved', approvedAt: 1791300000001, approvedTotal: 290, approvedBy: '' }), false);
  await INV('2.528.0 a builder writing an approved amount on a waiting invoice - DENIED', t28({ totalC: 29000, items: [{ label: 'Tile', amount: 250 }, { label: 'Extra grout', amount: 40, adj: true }], total: 290, approvedTotal: 290 }), false);
  await INV('2.528.0 the homeowner approves the new total, in their own name: ALLOWED',
    setDoc(doc(db.client, 'sites/liveA/inv/inv_t28'), Object.assign({ data: { status: 'approved', approvedAt: 1791300000002, approvedTotal: 290, approvedBy: '' }, updatedAt: 51, updatedBy: 'dev-client' }, A2S(U.client)), { merge: true }), true);

  /* ══════════ USERS ══════════ */
  await INV('users: read own doc', getDoc(doc(db.builder, 'users/' + U.builder)), true);
  await INV('users: read someone else DENIED', getDoc(doc(db.stranger, 'users/' + U.builder)), false);
  await INV('users: write own with allowed shape',
    setDoc(doc(db.builder, 'users/' + U.builder), { name: 'O', email: 'o@x.com', fcm: 'tok', updatedAt: 1 }), true);
  await INV('users: write own with FOREIGN key denied',
    setDoc(doc(db.builder, 'users/' + U.builder), { name: 'O', isAdmin: true }), false);
  await INV('users: write someone else\'s doc denied',
    setDoc(doc(db.stranger, 'users/' + U.builder), { name: 'hacked' }), false);
  await INV('users: delete denied', deleteDoc(doc(db.builder, 'users/' + U.builder)), false);

  /* ══════════ TELEMETRY (header/body mismatch in deployed v7) ══════════ */
  // Telemetry, QuickBooks tokens and OAuth states are server-only: every client path denies.
  await INV('TELEMETRY: stranger read denied',
    getDoc(doc(db.stranger, 'telemetry/deviceOfBuilder')), false);
  await INV('TELEMETRY: stranger overwrite denied',
    setDoc(doc(db.stranger, 'telemetry/deviceOfBuilder'), { hb: 999, owner: 'spoofed' }), false);
  await INV('TELEMETRY: builder himself denied (server-only now)',
    setDoc(doc(db.builder, 'telemetry/deviceOfBuilder'), { hb: 2 }), false);
  await INV('TELEMETRY: event delete denied',
    deleteDoc(doc(db.stranger, 'telemetry/deviceOfBuilder/events/e1')), false);
  await INV('QB: tokens unreadable by their own user',
    getDoc(doc(db.builder, 'qb/' + U.builder)), false);
  /* MB9 (issue #373): a company's connection lives at qb/{orgId}; the same server-only rule closes it to every member */
  await INV('QB: a company connection is unreadable by a builder in that company',
    getDoc(doc(db.builder, 'qb/org1')), false);
  await INV('QB: a company connection cannot be written by a builder in that company',
    setDoc(doc(db.builder2, 'qb/org1'), { refreshToken: 'forged', realmId: 'R0' }), false);
  await INV('QB: oauth states unwritable',
    setDoc(doc(db.stranger, 'qbStates/forged'), { uid: U.stranger }), false);

  /* ══════════ REPORTS (item 4, Peter 12/12): a problem report reaches SitePlumb ══════════
     On the rules before this change there was no reports match, so every write was refused and a report only
     ever lived on the phone. Create only, own name, own id; read back by the sender only; no list, update or delete. */
  const rep = (who, over) => Object.assign({ uid: U[who], type: 'bug', desc: 'The Send button did nothing', name: 'Mike', role: 'builder', v: '2.594.0', ua: 'Mozilla/5.0 (iPhone)', t: 1797000000000 }, over || {});
  await INV('REPORTS: a signed-in builder sends a report in its own name', setDoc(doc(db.builder, `reports/${U.builder}_fbr1`), rep('builder')), true);
  await INV('REPORTS: a crew sends a report (an idea, no name)', setDoc(doc(db.sub, `reports/${U.sub}_fbr2`), rep('sub', { type: 'feature', name: '', role: 'subs' })), true);
  await INV('REPORTS: a homeowner sends a report with only the required fields', setDoc(doc(db.client, `reports/${U.client}_fbr3`), { uid: U.client, type: 'bug', desc: 'x', t: 1797000000001 }), true);
  await INV('REPORTS: the sender reads its own report back', getDoc(doc(db.builder, `reports/${U.builder}_fbr1`)), true);
  for (const [w, d] of [['second builder', db.builder2], ['crew', db.sub], ['homeowner', db.client], ['stranger', db.stranger], ['unauth', db.unauth]])
    await INV(`REPORTS: ${w} DENIED reading someone else's report`, getDoc(doc(d, `reports/${U.builder}_fbr1`)), false);
  await INV('REPORTS: the sender DENIED listing reports', getDocs(collection(db.builder, 'reports')), false);
  await INV('REPORTS: the sender DENIED listing even its own reports', getDocs(query(collection(db.builder, 'reports'), where('uid', '==', U.builder))), false);
  await INV('REPORTS: the sender DENIED changing its report', updateDoc(doc(db.builder, `reports/${U.builder}_fbr1`), { desc: 'changed' }), false);
  await INV('REPORTS: the sender DENIED overwriting its report with a second send', setDoc(doc(db.builder, `reports/${U.builder}_fbr1`), rep('builder', { desc: 'again' })), false);
  await INV('REPORTS: a stranger DENIED changing someone else\'s report', setDoc(doc(db.stranger, `reports/${U.builder}_fbr1`), rep('builder', { desc: 'spoofed' })), false);
  await INV('REPORTS: the sender DENIED deleting its report', deleteDoc(doc(db.builder, `reports/${U.builder}_fbr1`)), false);
  await INV('REPORTS: unauth DENIED sending a report', setDoc(doc(db.unauth, 'reports/anon_fbr4'), Object.assign(rep('builder'), { uid: 'anon' })), false);
  {
    const anonRep = testEnv.authenticatedContext('uid-rep-anon', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await INV('REPORTS: an anonymous sign-in DENIED sending a report', setDoc(doc(anonRep, 'reports/uid-rep-anon_fbr5'), Object.assign(rep('builder'), { uid: 'uid-rep-anon' })), false);
  }
  await INV('REPORTS: DENIED sending in someone else\'s name', setDoc(doc(db.stranger, `reports/${U.stranger}_fbr6`), rep('builder')), false);
  await INV('REPORTS: DENIED under an id that is not the sender\'s', setDoc(doc(db.stranger, `reports/${U.builder}_fbr7`), rep('stranger')), false);
  await INV('REPORTS: DENIED with an extra field', setDoc(doc(db.builder, `reports/${U.builder}_fbr8`), rep('builder', { admin: true })), false);
  await INV('REPORTS: DENIED with an unknown type', setDoc(doc(db.builder, `reports/${U.builder}_fbr9`), rep('builder', { type: 'spam' })), false);
  await INV('REPORTS: DENIED with an empty description', setDoc(doc(db.builder, `reports/${U.builder}_fbra`), rep('builder', { desc: '' })), false);
  await INV('REPORTS: DENIED with a description over 2,000 characters', setDoc(doc(db.builder, `reports/${U.builder}_fbrb`), rep('builder', { desc: 'x'.repeat(2001) })), false);
  await INV('REPORTS: DENIED with no time', setDoc(doc(db.builder, `reports/${U.builder}_fbrc`), { uid: U.builder, type: 'bug', desc: 'x' }), false);

  /* ══════════ BATCH 3: #5 #6 #14 #15 #18 (rules), #7 below with storage ══════════
     Each case marked [gap today] passed (wrongly) on the rules published before this PR. */
  const recD = (d, c, id) => getDoc(doc(d, `sites/liveD/${c}/${id}`));
  const rowD = (data) => ({ data, updatedAt: 2, updatedBy: 'dev' });
  /* #5: documents by audience, server-side */
  await INV('#5 docs: builder reads a team-only document', recD(db.builder, 'docs', 'docTeam'), true);
  await INV('#5 docs: second builder reads a team-only document', recD(db.builder2, 'docs', 'docTeam'), true);
  await INV('#5 docs: crew DENIED a team-only document [gap today]', recD(db.sub, 'docs', 'docTeam'), false);
  await INV('#5 docs: crew DENIED a homeowner-only document [gap today]', recD(db.sub, 'docs', 'docHome'), false);
  await INV('#5 docs: crew reads a crews document', recD(db.sub, 'docs', 'docSubs'), true);
  await INV('#5 docs: crew reads an everyone document', recD(db.sub, 'docs', 'docAll'), true);
  await INV('#5 docs: homeowner DENIED a team-only document [gap today]', recD(db.client, 'docs', 'docTeam'), false);
  await INV('#5 docs: homeowner DENIED a crews document [gap today]', recD(db.client, 'docs', 'docSubs'), false);
  await INV('#5 docs: homeowner reads a homeowner document', recD(db.client, 'docs', 'docHome'), true);
  await INV('#5 docs: stranger DENIED an everyone document', recD(db.stranger, 'docs', 'docAll'), false);
  const docsQ = (d, auds) => getDocs(query(collection(d, 'sites/liveD/docs'), where('data.aud', 'in', auds)));
  await INV('#5 docs: crew listener (aud in subs, all) allowed and returns only those', docsQ(db.sub, ['subs', 'all'])
    .then(r => { const ids = r.docs.map(x => x.id).sort().join(); if (ids !== 'docAll,docOldAll,docSubs') throw new Error(ids); }), true);
  await INV('#5 docs: homeowner listener (aud in homeowner, all) allowed', docsQ(db.client, ['homeowner', 'all'])
    .then(r => { const ids = r.docs.map(x => x.id).sort().join(); if (ids !== 'docAll,docHome,docOldAll') throw new Error(ids); }), true);
  await INV('#5 docs: crew unfiltered docs listener DENIED [gap today]', getDocs(collection(db.sub, 'sites/liveD/docs')), false);
  await INV('#5 docs: homeowner asking for team documents DENIED [gap today]', docsQ(db.client, ['team']), false);
  await INV('#5 docs: builder adds a document with an audience', setDoc(doc(db.builder, 'sites/liveD/docs/docNew'), rowD({ n: 'Permit.pdf', aud: 'subs', fileId: 'docNew' })), true);
  await INV('#5 docs: second builder changes a document\'s audience', setDoc(doc(db.builder2, 'sites/liveD/docs/docNew'), rowD({ n: 'Permit.pdf', aud: 'team', fileId: 'docNew' })), true);
  await INV('#5 docs: builder DENIED a document with no audience [gap today]', setDoc(doc(db.builder, 'sites/liveD/docs/docNoAud'), rowD({ n: 'x.pdf' })), false);
  await INV('#5 docs: builder DENIED an unknown audience [gap today]', setDoc(doc(db.builder, 'sites/liveD/docs/docBadAud'), rowD({ n: 'x.pdf', aud: 'public' })), false);
  await INV('#5 docs: crew DENIED writing a document (already refused before)', setDoc(doc(db.sub, 'sites/liveD/docs/docCrew'), rowD({ n: 'x.pdf', aud: 'all' })), false);
  await INV('#5 docs: homeowner DENIED widening a document to everyone (already refused before)', setDoc(doc(db.client, 'sites/liveD/docs/docTeam'), rowD({ n: 'docTeam.pdf', aud: 'all', fileId: 'docTeam' })), false);
  await INV('#5 docs: builder deletes a document record', deleteDoc(doc(db.builder, 'sites/liveD/docs/docNew')), true);
  await INV('#5 docs: crew DENIED deleting a document', deleteDoc(doc(db.sub, 'sites/liveD/docs/docAll')), false);
  /* #5: invite codes off the house doc */
  await INV('#5 invs: owner reads the invite codes', recD(db.builder, 'invs', 'HOMECODE9'), true);
  await INV('#5 invs: crew DENIED the invite codes [gap today]', recD(db.sub, 'invs', 'HOMECODE9'), false);
  await INV('#5 invs: homeowner DENIED the invite codes [gap today]', recD(db.client, 'invs', 'HOMECODE9'), false);
  await INV('#5 invs: builder without Money DENIED the invite codes [gap today]', recD(db.builder2, 'invs', 'HOMECODE9'), false);
  await INV('#5 invs: owner writes an invite code record', setDoc(doc(db.builder, 'sites/liveD/invs/CREWCODE8'), rowD({ code: 'CREWCODE8', role: 'sub', status: 'open' })), true);
  await INV('#5 invs: crew DENIED writing an invite code (already refused before)', setDoc(doc(db.sub, 'sites/liveD/invs/CREWCODE7'), rowD({ code: 'CREWCODE7', role: 'client' })), false);
  /* #5: the old lists on the house doc: unchanged is fine, clearing is fine, adding is not */
  await INV('#5 house: builder edit that leaves the old lists alone still saves', updateDoc(doc(db.builder2, 'sites/liveD'), { 'meta.street': 'Live D 2' }), true);
  await INV('#5 house: older phone adding a document to meta.docs DENIED [gap today]',
    updateDoc(doc(db.builder2, 'sites/liveD'), { 'meta.docs': [{ n: 'Contract.pdf', aud: 'team', fileId: 'docOldTeam' }, { n: 'Plans.pdf', aud: 'all', fileId: 'docOldAll' }, { n: 'New.pdf', aud: 'team' }] }), false);
  await INV('#5 house: owner adding an invite code to meta.invites DENIED [gap today]',
    updateDoc(doc(db.builder, 'sites/liveD'), { 'meta.invites': [{ code: 'HOMECODE9', role: 'client', status: 'open' }, { code: 'NEWCODE1', role: 'sub' }] }), false);
  await INV('#5 house: new house carrying documents in meta DENIED [gap today]',
    setDoc(doc(db.builder, 'sites/newLiveDocs'), { mode: 'live', members: { [U.builder]: 'builder' }, memberUids: [U.builder], meta: { docs: [{ n: 'x.pdf' }] } }), false);
  await INV('#5 house: new house with an empty documents list allowed',
    setDoc(doc(db.builder, 'sites/newLiveDocs2'), { mode: 'live', members: { [U.builder]: 'builder' }, memberUids: [U.builder], meta: { docs: [], invites: [] } }), true);
  await INV('#5 house: builder clears both old lists (the migration write)',
    setDoc(doc(db.builder2, 'sites/liveD'), { meta: { docs: deleteField(), invites: deleteField() }, updatedAt: 3 }, { merge: true }), true);
  await INV('#5 house: after the clear, putting a list back is DENIED [gap today]',
    updateDoc(doc(db.builder, 'sites/liveD'), { 'meta.docs': [{ n: 'x.pdf', aud: 'all' }] }), false);
  await INV('#5 house: after the clear, an empty list is fine', updateDoc(doc(db.builder, 'sites/liveD'), { 'meta.docs': [] }), true);
  /* #6: drafts are the builder's */
  await INV('#6 inv: homeowner DENIED a draft invoice [gap today]', recD(db.client, 'inv', 'invDraft'), false);
  await INV('#6 inv: homeowner reads a sent invoice', recD(db.client, 'inv', 'invSent'), true);
  await INV('#6 inv: homeowner reads a paid invoice', recD(db.client, 'inv', 'invPaid'), true);
  await INV('#6 inv: owner reads the draft', recD(db.builder, 'inv', 'invDraft'), true);
  const invQ = (d, sts) => getDocs(query(collection(d, 'sites/liveD/inv'), where('data.status', 'in', sts)));
  await INV('#6 inv: homeowner listener (status in sent, approved, paid, void) allowed, no draft', invQ(db.client, ['sent', 'approved', 'paid', 'void'])
    .then(r => { const ids = r.docs.map(x => x.id).sort().join(); if (ids !== 'invPaid,invSent') throw new Error(ids); }), true);
  await INV('#6 inv: homeowner unfiltered invoice listener DENIED [gap today]', getDocs(collection(db.client, 'sites/liveD/inv')), false);
  await INV('#6 inv: homeowner listener that asks for drafts DENIED [gap today]', invQ(db.client, ['draft', 'sent']), false);
  /* #15: a homeowner's own notes */
  await INV('#15 items: 2.575.0 homeowner DENIED a note as themselves with no byUid (a 2.574.0 phone, once these rules are published)', setDoc(doc(db.client, 'sites/liveD/items/iNew'), rowD({ id: 'iNew', cap: 'Scratch on door', by: 'Ana Ruiz' })), false);
  await INV('#15 items: 2.575.0 homeowner DENIED a note carrying someone else\'s byUid', setDoc(doc(db.client, 'sites/liveD/items/iNew'), rowD({ id: 'iNew', cap: 'Scratch on door', by: 'Ana Ruiz', byUid: U.builder })), false);
  await INV('#15 items: homeowner adds a note as themselves', setDoc(doc(db.client, 'sites/liveD/items/iNew'), rowD({ id: 'iNew', cap: 'Scratch on door', by: 'Ana Ruiz', byUid: U.client })), true);
  await INV('#15 items: homeowner edits their own note', setDoc(doc(db.client, 'sites/liveD/items/iHome'), rowD({ id: 'iHome', cap: 'edited', by: 'Ana Ruiz' })), true);
  await INV('#15 items: homeowner DENIED a note with no name [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iAnon'), rowD({ id: 'iAnon', cap: 'x' })), false);
  await INV('#15 items: homeowner DENIED a note signed as the crew [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iFake'), rowD({ id: 'iFake', cap: 'x', by: 'Clearwater Plumbing' })), false);
  await INV('#15 items: homeowner DENIED editing the crew\'s note [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iCrew'), rowD({ id: 'iCrew', cap: 'changed', by: 'Clearwater Plumbing' })), false);
  await INV('#15 items: homeowner DENIED editing the builder\'s note [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iBuilder'), rowD({ id: 'iBuilder', cap: 'changed', by: 'You' })), false);
  await INV('#15 items: homeowner DENIED taking over a note by renaming it [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iBuilder'), rowD({ id: 'iBuilder', cap: 'mine', by: 'Ana Ruiz' })), false);
  await INV('#15 items: homeowner DENIED handing their note to someone else [gap today]', setDoc(doc(db.client, 'sites/liveD/items/iHome'), rowD({ id: 'iHome', cap: 'x', by: 'You' })), false);
  await INV('#15 items: crew still edits their own note', setDoc(doc(db.sub, 'sites/liveD/items/iCrew'), rowD({ id: 'iCrew', cap: 'crew edit', by: 'Clearwater Plumbing' })), true);
  await INV('#15 items: builder still edits the homeowner\'s note', setDoc(doc(db.builder, 'sites/liveD/items/iHome'), rowD({ id: 'iHome', cap: 'builder edit', by: 'Ana Ruiz' })), true);
  /* F4 rules (launch audit 2026-12-16, PR #335 rules follow-up, Peter 12/20): a note is never deleted from a phone. The app
     (2.621.0) moves it to Recently deleted with a merge save that marks it (deletedAt, deletedBy, deletedByUid) and shares
     it with no one (see: []), photo kept. The server's nightly purge (Admin SDK, past the rules) removes it after 90 days.
     Before this, any builder on the house could hard-delete a homeowner's note and the server removed its photos at once.
     A crew or homeowner never marks or unmarks a note: that is the builder's Recently deleted. */
  {
    const F4 = (id, over) => Object.assign({ id, cap: 'Scratch on the stair rail', by: 'Ana Ruiz', byUid: U.client, see: ['ho'], photoId: 'ph' + id }, over);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      for (const id of ['f4Home', 'f4Home2', 'f4Own'])
        await setDoc(doc(sdb, `sites/liveD/items/${id}`), { data: F4(id), updatedAt: 1, updatedBy: 'seed', updatedByUid: U.client });
      await setDoc(doc(sdb, 'sites/liveD/items/f4Crew'), { data: F4('f4Crew', { by: 'Clearwater Plumbing', byUid: U.sub, see: ['crew:Clearwater Plumbing'] }), updatedAt: 1, updatedBy: 'seed', updatedByUid: U.sub });
    });
    const binMark = (who, whoUid) => ({ deletedAt: 1797000000000, deletedBy: who, deletedByUid: whoUid, see: [] });
    const save = (d, id, data, byUid) => setDoc(doc(d, `sites/liveD/items/${id}`), { data, updatedAt: 3, updatedBy: 'dev', updatedByUid: byUid }, { merge: true });
    const onServer = async (id) => { let r; await testEnv.withSecurityRulesDisabled(async (ctx) => { r = (await getDoc(doc(ctx.firestore(), `sites/liveD/items/${id}`))).data(); }); return r; };
    await INV_RULE('F4 a builder who is not the owner DENIED hard-deleting a homeowner note', deleteDoc(doc(db.builder2, 'sites/liveD/items/f4Home')));
    await INV_RULE('F4 the owner DENIED hard-deleting a homeowner note too', deleteDoc(doc(db.builder, 'sites/liveD/items/f4Home2')));
    await INV_RULE('F4 the owner DENIED hard-deleting a crew note', deleteDoc(doc(db.builder, 'sites/liveD/items/f4Crew')));
    await INV('F4 ... and the note and its photo are still there', onServer('f4Home').then(r => { if (!r || r.data.photoId !== 'phf4Home') throw new Error(JSON.stringify(r)); }), true);
    await INV('F4 the same builder moves it to Recently deleted (marked, shared with no one, photo kept)', save(db.builder2, 'f4Home', binMark('Pat PM', U.builder2), U.builder2), true);
    await INV('F4 ... on the server it is marked and keeps its photo', onServer('f4Home').then(r => {
      if (!r || r.data.deletedAt !== 1797000000000 || r.data.deletedByUid !== U.builder2 || r.data.photoId !== 'phf4Home' || r.data.see.length !== 0) throw new Error(JSON.stringify(r)); }), true);
    await INV('F4 ... and the homeowner can no longer read it', getDoc(doc(db.client, 'sites/liveD/items/f4Home')), false);
    await INV('F4 the soft delete as an update (data.deletedAt, deletedBy, deletedByUid, see) is allowed too', updateDoc(doc(db.builder2, 'sites/liveD/items/f4Home2'),
      { 'data.deletedAt': 1797000000000, 'data.deletedBy': 'Pat PM', 'data.deletedByUid': U.builder2, 'data.see': [], updatedAt: 3, updatedByUid: U.builder2 }), true);
    await INV('F4 a builder restores it (mark cleared to null, shared again)', save(db.builder, 'f4Home', { deletedAt: null, deletedBy: null, deletedByUid: null, see: ['ho'] }, U.builder), true);
    await INV('F4 ... and the homeowner reads it again', getDoc(doc(db.client, 'sites/liveD/items/f4Home')), true);
    await INV_RULE('F4 the homeowner DENIED hard-deleting their own note', deleteDoc(doc(db.client, 'sites/liveD/items/f4Own')));
    await INV_RULE('F4 the crew DENIED hard-deleting its own note', deleteDoc(doc(db.sub, 'sites/liveD/items/f4Crew')));
    /* Optional item 3 of the follow-up: the mark is the builder's. A merge edit of an existing note is INV_LOGIC's case
       (the emulator's first pass walks every branch to the limit; the proof is the real pass ending in false). */
    await INV_LOGIC('F4 the homeowner DENIED marking their own note deleted', save(db.client, 'f4Own', { deletedAt: 1797000000000, deletedBy: 'Ana Ruiz', deletedByUid: U.client }, U.client));
    await INV_LOGIC('F4 the crew DENIED marking its own note deleted', save(db.sub, 'f4Crew', { deletedAt: 1797000000000 }, U.sub));
    await INV_RULE('F4 the homeowner DENIED adding a note that is already marked deleted', setDoc(doc(db.client, 'sites/liveD/items/f4New'), rowD(F4('f4New', { deletedAt: 1797000000000 }))));
    await INV('F4 the homeowner still edits their own note', save(db.client, 'f4Own', { cap: 'Scratch on the stair rail, left side' }, U.client), true);
    await INV('F4 the crew still edits its own note', save(db.sub, 'f4Crew', { cap: 'Rail patched' }, U.sub), true);
    await INV('F4 the builder marks the crew note deleted', save(db.builder, 'f4Crew', binMark('You', U.builder), U.builder), true);
    await INV_LOGIC('F4 the crew DENIED taking the mark off its own note', save(db.sub, 'f4Crew', { deletedAt: null }, U.sub));
  }
  /* #18: only the owner deletes a house */
  await INV('#18 house: builder who is not the owner DENIED setting meta.deleted [gap today]', updateDoc(doc(db.builder2, 'sites/liveD'), { 'meta.deleted': 1791200000000 }), false);
  await INV('#18 house: crew DENIED setting meta.deleted', updateDoc(doc(db.sub, 'sites/liveD'), { 'meta.deleted': 1791200000000 }), false);
  await INV('#18 house: homeowner DENIED setting meta.deleted', updateDoc(doc(db.client, 'sites/liveD'), { 'meta.deleted': 1791200000000 }), false);
  await INV('#18 house: the non-owner builder still edits the house', updateDoc(doc(db.builder2, 'sites/liveD'), { 'meta.street': 'Live D 3' }), true);
  await INV('#18 house: owner (rpRole owner on the roster) deletes their house', updateDoc(doc(db.builder2, 'sites/liveRpOwner'), { 'meta.deleted': 1791200000000 }), true);
  await INV('#18 house: owner with no roster entry deletes their house', updateDoc(doc(db.builder, 'sites/liveD'), { 'meta.deleted': 1791200000000 }), true);
  await INV('#18 house: builder who is not the owner DENIED undeleting it [gap today]', updateDoc(doc(db.builder2, 'sites/liveD'), { 'meta.deleted': deleteField() }), false);
  await INV('#18 house: owner undeletes it', updateDoc(doc(db.builder, 'sites/liveD'), { 'meta.deleted': deleteField() }), true);
  /* #14: packets come from a builder of the house they name */
  const pk = (siteId, by) => Object.assign({ createdBy: by, expires: Date.now() + 30 * 864e5, resp: null, q: [] }, siteId === undefined ? {} : { siteId });
  await INV('#14 packets: builder of the house creates a packet', setDoc(doc(db.builder, 'packets/pkNew1'), pk('liveD', U.builder)), true);
  await INV('#14 packets: second builder of the house creates a packet', setDoc(doc(db.builder2, 'packets/pkNew2'), pk('liveD', U.builder2)), true);
  await INV('#14 packets: stranger DENIED a packet naming someone else\'s house [gap today]', setDoc(doc(db.stranger, 'packets/pkS1'), pk('liveD', U.stranger)), false);
  await INV('#14 packets: crew DENIED creating a packet for their house [gap today]', setDoc(doc(db.sub, 'packets/pkS2'), pk('liveD', U.sub)), false);
  await INV('#14 packets: homeowner DENIED creating a packet [gap today]', setDoc(doc(db.client, 'packets/pkS3'), pk('liveD', U.client)), false);
  await INV('#14 packets: DENIED with no house named [gap today]', setDoc(doc(db.builder, 'packets/pkS4'), pk(undefined, U.builder)), false);
  await INV('#14 packets: DENIED naming a house that is not live [gap today]', setDoc(doc(db.demoMember, 'packets/pkS5'), pk('demoStamped', U.demoMember)), false);
  const anonDb = testEnv.authenticatedContext(U.builder, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
  await INV('#14 packets: anonymous session DENIED even with the builder\'s uid [gap today]', setDoc(doc(anonDb, 'packets/pkS6'), pk('liveD', U.builder)), false);
  await INV('#14 packets: publisher DENIED moving a packet to another house [gap today]', updateDoc(doc(db.builder, 'packets/pkD1'), { siteId: 'liveB' }), false);
  await INV('#14 packets: publisher still updates their packet', updateDoc(doc(db.builder, 'packets/pkD1'), { note: 'Bring the long ladder' }), true);
  await INV('#14 packets: publisher still revokes their packet', updateDoc(doc(db.builder, 'packets/pkD1'), { revoked: true }), true);

  if (HAS_ST) {
  /* ══════════ STORAGE ══════════ */
  const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0]);
  const meta = { contentType: 'image/png' };
  // seed one live + one demo object with rules disabled so read tests have a target
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    await uploadBytes(ref(s, 'live/sites/liveA/photos/seed1'), png, meta);
    await uploadBytes(ref(s, 'demo/sites/demo1/photos/seed1'), png, meta);
    await uploadBytes(ref(s, 'live/sites/liveB/docs/seed1'), png, meta);
    await uploadBytes(ref(s, 'live/sites/liveA/costs/receipt1'), png, meta);
    await uploadBytes(ref(s, 'live/sites/demoStamped/photos/seed1'), png, meta);
  });

  await INV('storage: member uploads image to live site', uploadBytes(ref(st.builder, 'live/sites/liveA/photos/u1'), png, meta), true);
  await INV('storage: sub member uploads to own live site', uploadBytes(ref(st.sub, 'live/sites/liveA/photos/u2'), png, meta), true);
  await INV('storage: member uploads PDF', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/u3'), png, { contentType: 'application/pdf' }), true);
  await INV('storage: stranger DENIED upload to live site', uploadBytes(ref(st.stranger, 'live/sites/liveA/photos/u4'), png, meta), false);
  await INV('storage: member DENIED wrong content type', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/u5'), png, { contentType: 'text/plain' }), false);
  await INV('storage: member reads live file', getBytes(ref(st.client, 'live/sites/liveA/photos/seed1')), true);
  await INV('storage: stranger DENIED read live file', getBytes(ref(st.stranger, 'live/sites/liveA/photos/seed1')), false);
  await INV('storage: unauth DENIED read live file', getBytes(ref(st.unauth, 'live/sites/liveA/photos/seed1')), false);
  await INV('storage: liveA sub DENIED read liveB file (cross-site)', getBytes(ref(st.sub, 'live/sites/liveB/docs/seed1')), false);
  await INV('storage: signed-in DENIED demo read (closed)', getBytes(ref(st.stranger, 'demo/sites/demo1/photos/seed1')), false);
  await INV('storage: signed-in DENIED demo upload (closed)', uploadBytes(ref(st.stranger, 'demo/sites/demo1/photos/u6'), png, meta), false);
  await INV('storage: builder DENIED demo upload (closed)', uploadBytes(ref(st.builder, 'demo/sites/demo1/photos/u6b'), png, meta), false);
  await INV('storage: unauth DENIED demo read', getBytes(ref(st.unauth, 'demo/sites/demo1/photos/seed1')), false);
  await INV('storage: path outside demo|live denied', uploadBytes(ref(st.builder, 'sites/liveA/photos/u7'), png, meta), false);
  /* P2-4: files follow the house - a non-live house doc never opens its file path. */
  await INV('storage: P2-4 member stamped on a non-live house DENIED upload',
    uploadBytes(ref(st.demoMember, 'live/sites/demoStamped/photos/u8'), png, meta), false);
  await INV('storage: P2-4 member stamped on a non-live house DENIED read',
    getBytes(ref(st.demoMember, 'live/sites/demoStamped/photos/seed1')), false);
  await INV('storage: builder reads costs receipt', getBytes(ref(st.builder, 'live/sites/liveA/costs/receipt1')), true);
  await INV('storage: builder uploads costs receipt', uploadBytes(ref(st.builder, 'live/sites/liveA/costs/r2'), png, meta), true);
  await INV('storage: stranger DENIED costs receipt', getBytes(ref(st.stranger, 'live/sites/liveA/costs/receipt1')), false);
  /* Live since 2026-07-04: a costs receipt is builder-only. The old gaps
     expected a crew to be able to read one. That hole is not in the ruleset. */
  await INV('storage: sub DENIED costs receipt read', getBytes(ref(st.sub, 'live/sites/liveA/costs/receipt1')), false);
  await INV('storage: client DENIED costs receipt read', getBytes(ref(st.client, 'live/sites/liveA/costs/receipt1')), false);
  await INV('storage: sub DENIED costs receipt upload', uploadBytes(ref(st.sub, 'live/sites/liveA/costs/r3'), png, meta), false);
  /* #11 (2.513.0): Word and Excel documents, in document folders only */
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await INV('storage: #11 builder uploads a Word document (docx) [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/w1'), png, { contentType: DOCX }), true);
  await INV('storage: #11 builder uploads an Excel document (xlsx) [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/x1'), png, { contentType: XLSX }), true);
  await INV('storage: #11 builder uploads an old Word document (doc) [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/w2'), png, { contentType: 'application/msword' }), true);
  await INV('storage: #11 builder uploads an old Excel document (xls) [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/x2'), png, { contentType: 'application/vnd.ms-excel' }), true);
  await INV('storage: #11 a Word document in a docs-<audience> folder [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveA/docs-team/w3'), png, { contentType: DOCX }), true);
  await INV('storage: #11 Word DENIED in photos', uploadBytes(ref(st.builder, 'live/sites/liveA/photos/w4'), png, { contentType: DOCX }), false);
  await INV('storage: #11 Excel DENIED in costs', uploadBytes(ref(st.builder, 'live/sites/liveA/costs/x3'), png, { contentType: XLSX }), false);
  await INV('storage: #11 a macro workbook (xlsm) DENIED', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/x4'), png, { contentType: 'application/vnd.ms-excel.sheet.macroEnabled.12' }), false);
  await INV('storage: #11 octet-stream DENIED (the app names the type)', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/x5'), png, { contentType: 'application/octet-stream' }), false);
  await INV('storage: #11 stranger DENIED a Word upload', uploadBytes(ref(st.stranger, 'live/sites/liveA/docs/w5'), png, { contentType: DOCX }), false);
  await INV('storage: #11 >25MB Word document denied', uploadBytes(ref(st.builder, 'live/sites/liveA/docs/w6'), Buffer.alloc(26 * 1024 * 1024), { contentType: DOCX }), false);
  /* #5 + #7 (batch 3): per-audience folders, the record's audience, create-only or the uploader */
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    for (const [k, id] of [['docs-team', 'docTeam'], ['docs-subs', 'docSubs'], ['docs-homeowner', 'docHome'], ['docs-all', 'docAll'], ['docs', 'docOldTeam'], ['docs', 'docOldAll'], ['docs-all', 'docTeam']])
      await uploadBytes(ref(s, `live/sites/liveD/${k}/${id}`), png, { contentType: 'application/pdf' });
    await uploadBytes(ref(s, 'live/sites/liveD/photos/legacy1'), png, meta);
    await uploadBytes(ref(s, 'live/sites/liveD/photos/mine1'), png, { contentType: 'image/png', customMetadata: { uploader: U.sub } });
  });
  const rd = (who, k, id) => getBytes(ref(st[who], `live/sites/liveD/${k}/${id}`));
  await INV('#5 storage: builder reads a team-only file', rd('builder', 'docs-team', 'docTeam'), true);
  await INV('#5 storage: crew DENIED a team-only file [gap today]', rd('sub', 'docs-team', 'docTeam'), false);
  await INV('#5 storage: homeowner DENIED a team-only file [gap today]', rd('client', 'docs-team', 'docTeam'), false);
  await INV('#5 storage: crew reads a crews file', rd('sub', 'docs-subs', 'docSubs'), true);
  await INV('#5 storage: homeowner DENIED a crews file [gap today]', rd('client', 'docs-subs', 'docSubs'), false);
  await INV('#5 storage: homeowner reads a homeowner file', rd('client', 'docs-homeowner', 'docHome'), true);
  await INV('#5 storage: crew DENIED a homeowner file [gap today]', rd('sub', 'docs-homeowner', 'docHome'), false);
  await INV('#5 storage: crew reads an everyone file', rd('sub', 'docs-all', 'docAll'), true);
  await INV('#5 storage: homeowner reads an everyone file', rd('client', 'docs-all', 'docAll'), true);
  await INV('#5 storage: old copy in docs-all of a document now team-only DENIED to the homeowner [gap today]', rd('client', 'docs-all', 'docTeam'), false);
  await INV('#5 storage: old shared folder, team-only document, DENIED to the crew [gap today]', rd('sub', 'docs', 'docOldTeam'), false);
  await INV('#5 storage: old shared folder, team-only document, DENIED to the homeowner [gap today]', rd('client', 'docs', 'docOldTeam'), false);
  await INV('#5 storage: old shared folder, everyone document, still opens for the homeowner (no file moves)', rd('client', 'docs', 'docOldAll'), true);
  await INV('#5 storage: old shared folder, team-only document, still opens for the builder', rd('builder2', 'docs', 'docOldTeam'), true);
  const pdf = { contentType: 'application/pdf', customMetadata: { uploader: U.builder } };
  await INV('#5 storage: builder uploads to an audience folder', uploadBytes(ref(st.builder, 'live/sites/liveD/docs-subs/docUp1'), png, pdf), true);
  await INV('#5 storage: crew DENIED uploading a document [gap today]', uploadBytes(ref(st.sub, 'live/sites/liveD/docs/docUp2'), png, { contentType: 'application/pdf' }), false);
  await INV('#5 storage: homeowner DENIED uploading to an audience folder [gap today]', uploadBytes(ref(st.client, 'live/sites/liveD/docs-all/docUp3'), png, { contentType: 'application/pdf' }), false);
  await INV('#5 storage: unknown folder DENIED [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveD/other/x1'), png, meta), false);
  await INV('#7 storage: crew adds a new photo', uploadBytes(ref(st.sub, 'live/sites/liveD/photos/new1'), png, { contentType: 'image/png', customMetadata: { uploader: U.sub } }), true);
  await INV('#7 storage: homeowner DENIED overwriting someone else\'s photo [gap today]', uploadBytes(ref(st.client, 'live/sites/liveD/photos/mine1'), png, meta), false);
  await INV('#7 storage: builder DENIED overwriting an unstamped photo [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveD/photos/legacy1'), png, meta), false);
  await INV('#7 storage: the uploader re-sends their own photo', uploadBytes(ref(st.sub, 'live/sites/liveD/photos/mine1'), png, { contentType: 'image/png', customMetadata: { uploader: U.sub } }), true);
  await INV('#7 storage: DENIED stamping someone else as the uploader [gap today]', uploadBytes(ref(st.client, 'live/sites/liveD/photos/forge1'), png, { contentType: 'image/png', customMetadata: { uploader: U.builder } }), false);
  await INV('#7 storage: builder DENIED overwriting a document file [gap today]', uploadBytes(ref(st.builder2, 'live/sites/liveD/docs-subs/docUp1'), png, { contentType: 'application/pdf' }), false);
  await INV('#7 storage: uploader deletes their own old copy', deleteObject(ref(st.builder, 'live/sites/liveD/docs-subs/docUp1')), true);
  await INV('#7 storage: DENIED deleting someone else\'s photo', deleteObject(ref(st.builder, 'live/sites/liveD/photos/mine1')), false);
  await INV('#7 storage: DENIED deleting an unstamped file', deleteObject(ref(st.builder, 'live/sites/liveD/photos/legacy1')), false);
  /* #11 + #5/#7: a Word or Excel document follows the same audience, create-only and uploader rules as a PDF */
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sites/liveD/docs/wSubs'), { data: { n: 'wSubs.docx', aud: 'subs', fileId: 'wSubs' }, updatedAt: 1, updatedBy: 'seed' });
    await setDoc(doc(ctx.firestore(), 'sites/liveD/docs/xTeam'), { data: { n: 'xTeam.xlsx', aud: 'team', fileId: 'xTeam' }, updatedAt: 1, updatedBy: 'seed' });
  });
  const docxMe = { contentType: DOCX, customMetadata: { uploader: U.builder } }, xlsxMe = { contentType: XLSX, customMetadata: { uploader: U.builder } };
  await INV('#11 storage: builder uploads a Word document to a crews folder, stamped as the uploader [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveD/docs-subs/wSubs'), png, docxMe), true);
  await INV('#11 storage: builder uploads an Excel document to the team folder [gap today]', uploadBytes(ref(st.builder, 'live/sites/liveD/docs-team/xTeam'), png, xlsxMe), true);
  await INV('#11 storage: crew reads the crews Word document', rd('sub', 'docs-subs', 'wSubs'), true);
  await INV('#11 storage: homeowner DENIED the crews Word document', rd('client', 'docs-subs', 'wSubs'), false);
  await INV('#11 storage: crew DENIED the team-only Excel document', rd('sub', 'docs-team', 'xTeam'), false);
  await INV('#11 storage: crew DENIED uploading a Word document', uploadBytes(ref(st.sub, 'live/sites/liveD/docs-subs/wSub2'), png, { contentType: DOCX, customMetadata: { uploader: U.sub } }), false);
  await INV('#11 storage: homeowner DENIED uploading an Excel document', uploadBytes(ref(st.client, 'live/sites/liveD/docs-all/xHo'), png, { contentType: XLSX, customMetadata: { uploader: U.client } }), false);
  await INV('#11 storage: another builder DENIED replacing the Word document', uploadBytes(ref(st.builder2, 'live/sites/liveD/docs-subs/wSubs'), png, { contentType: DOCX, customMetadata: { uploader: U.builder2 } }), false);
  await INV('#11 storage: DENIED stamping someone else as the uploader of a Word document', uploadBytes(ref(st.builder2, 'live/sites/liveD/docs-team/wForge'), png, docxMe), false);
  await INV('#11 storage: the uploader replaces their own Word document', uploadBytes(ref(st.builder, 'live/sites/liveD/docs-subs/wSubs'), png, docxMe), true);
  await INV('#11 storage: Word DENIED in photos even with the uploader stamp', uploadBytes(ref(st.builder, 'live/sites/liveD/photos/wPh'), png, docxMe), false);
  await INV('#11 storage: >25MB Excel document DENIED in an audience folder', uploadBytes(ref(st.builder, 'live/sites/liveD/docs-team/xBig'), Buffer.alloc(26 * 1024 * 1024), xlsxMe), false);
  await INV('#11 storage: another builder DENIED deleting the Excel document', deleteObject(ref(st.builder2, 'live/sites/liveD/docs-team/xTeam')), false);
  await INV('#11 storage: the uploader deletes their own Excel document', deleteObject(ref(st.builder, 'live/sites/liveD/docs-team/xTeam')), true);
  const big = Buffer.alloc(26 * 1024 * 1024);
  await INV('storage: >25MB upload denied even for member', uploadBytes(ref(st.builder, 'live/sites/liveA/photos/big1'), big, meta), false);
  }

  /* ══════════ PROPAGATION round-trip (the app's exact live listener shape) ══════════ */
  // Member (sub persona) subscribes with array-contains OWN uid, then the
  // builder updates the site; the listener must receive the new value.
  const liveQ = (d, uid) => query(collection(d, 'sites'), where('memberUids', 'array-contains', uid));
  await INV('propagation: member listener receives builder update', (async () => {
    let unsub;
    try {
      const got = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('listener timeout — update never propagated')), 8000);
        unsub = onSnapshot(liveQ(db.sub, U.sub), snap => {
          snap.forEach(d2 => { if (d2.id === 'liveA' && d2.data().street === 'Round Trip') { clearTimeout(t); res(true); } });
        }, err => { clearTimeout(t); rej(err); });
      });
      await new Promise(r => setTimeout(r, 400));
      await updateDoc(doc(db.builder, 'sites/liveA'), { street: 'Round Trip' });
      await got;
    } finally { if (unsub) unsub(); }
  })(), true);
  // Same-shaped query by a stranger with his OWN uid: legal but must be EMPTY.
  await INV('propagation: stranger\'s own-uid query returns ZERO live sites', (async () => {
    const snap = await getDocs(liveQ(db.stranger, U.stranger));
    if (snap.size !== 0) throw new Error('leak: stranger query returned ' + snap.size + ' sites');
  })(), true);
  // Harvest attempt: stranger queries array-contains the BUILDER's uid — the
  // result set would contain docs he can't read, so the query itself is denied.
  await INV('propagation: stranger DENIED query on someone else\'s uid (harvest)',
    getDocs(liveQ(db.stranger, U.builder)), false);
  await INV('propagation: unauth DENIED the live listener query',
    getDocs(liveQ(db.unauth, U.builder)), false);
  // Unfiltered collection listen (what the old app did): must be denied now
  // that reads are member-scoped — confirms the app's scoped-listener redesign.
  await INV('propagation: unfiltered sites collection query denied',
    getDocs(collection(db.stranger, 'sites')), false);

  /* ══════════ 2.527.0 (privacy): notes, daily logs and the schedule, only what is shared ══════════
     A builder reads every note and log. A crew reads the ones tagged 'crew:' + its stamped name, a homeowner
     the ones tagged 'ho', and each asks for exactly that (array-contains). The homeowner never reads a booking
     (it carries the crew's packet link): they read bkho, a copy with who, trade, days and status only. */
  {
    const CW = 'crew:Clearwater Plumbing';
    const n = (want, p) => p.then(r => { if (r.size !== want) throw new Error('expected ' + want + ', saw ' + r.size); return r; });
    const seeQ = (d, c, tag) => query(collection(d, `sites/liveP/${c}`), where('data.see', 'array-contains', tag));
    await INV('2.527.0 builder reads every note on the house', n(9, getDocs(collection(db.builder, 'sites/liveP/items'))), true);
    await INV('2.527.0 builder reads every daily log', n(3, getDocs(collection(db.builder, 'sites/liveP/logs'))), true);
    await INV('2.527.0 crew reads the notes tagged for it (its own, its trade, pinned)', n(4, getDocs(seeQ(db.sub, 'items', CW))), true);
    await INV('2.527.0 crew reads a note tagged for it by id', getDoc(doc(db.sub, 'sites/liveP/items/pCrew')), true);
    for (const id of ['pShared', 'pOther', 'pTeam', 'pNone'])
      await INV(`2.527.0 crew DENIED note ${id} by id`, getDoc(doc(db.sub, `sites/liveP/items/${id}`)), false);
    await INV('2.527.0 crew DENIED an unfiltered notes query', getDocs(collection(db.sub, 'sites/liveP/items')), false);
    await INV('2.527.0 crew DENIED a query for another crew\'s tag', getDocs(seeQ(db.sub, 'items', 'crew:Brightpath Electric')), false);
    await INV('2.527.0 crew DENIED a query for the homeowner\'s tag', getDocs(seeQ(db.sub, 'items', 'ho')), false);
    await INV('2.527.0 crew reads the daily logs pinned to it', n(1, getDocs(seeQ(db.sub, 'logs', CW))), true);
    await INV('2.527.0 crew DENIED a log shared only with the homeowner', getDoc(doc(db.sub, 'sites/liveP/logs/dShared')), false);
    await INV('2.527.0 crew DENIED an unfiltered logs query', getDocs(collection(db.sub, 'sites/liveP/logs')), false);
    await INV('2.527.0 homeowner reads the notes shared with them (and their own)', n(4, getDocs(seeQ(db.client, 'items', 'ho'))), true);
    await INV('2.527.0 homeowner reads a shared note by id', getDoc(doc(db.client, 'sites/liveP/items/pShared')), true);
    for (const id of ['pCrew', 'pOther', 'pTeam', 'pNone'])
      await INV(`2.527.0 homeowner DENIED note ${id} by id`, getDoc(doc(db.client, `sites/liveP/items/${id}`)), false);
    await INV('2.527.0 homeowner DENIED an unfiltered notes query', getDocs(collection(db.client, 'sites/liveP/items')), false);
    await INV('2.527.0 homeowner DENIED a query for a crew tag', getDocs(seeQ(db.client, 'items', CW)), false);
    await INV('2.527.0 homeowner reads the daily logs shared with them', n(1, getDocs(seeQ(db.client, 'logs', 'ho'))), true);
    await INV('2.527.0 homeowner DENIED a log for the team only', getDoc(doc(db.client, 'sites/liveP/logs/dTeam')), false);
    await INV('2.527.0 stranger DENIED the homeowner query', getDocs(seeQ(db.stranger, 'items', 'ho')), false);
    /* bookings and the homeowner's copy */
    await INV('2.527.0 homeowner DENIED a booking by id (it carries the crew packet link)', getDoc(doc(db.client, 'sites/liveP/bk/b1')), false);
    await INV('2.527.0 homeowner DENIED the bookings query', getDocs(collection(db.client, 'sites/liveP/bk')), false);
    await INV('2.527.0 builder still reads bookings', n(1, getDocs(collection(db.builder, 'sites/liveP/bk'))), true);
    await INV('2.527.0 homeowner reads the schedule copy', n(1, getDocs(collection(db.client, 'sites/liveP/bkho'))), true);
    await INV('2.527.0 builder reads the schedule copy', getDoc(doc(db.builder, 'sites/liveP/bkho/b1')), true);
    await INV('2.527.0 crew DENIED the schedule copy', getDoc(doc(db.sub, 'sites/liveP/bkho/b1')), false);
    await INV('2.527.0 stranger DENIED the schedule copy', getDocs(collection(db.stranger, 'sites/liveP/bkho')), false);
    const hoRow = (data) => ({ data, updatedAt: 2, updatedBy: 'dev', updatedByUid: U.builder });
    await INV('2.527.0 builder writes a schedule copy (who, trade, days, status)', setDoc(doc(db.builder, 'sites/liveP/bkho/b2'), hoRow({ id: 'b2', subName: 'Brightpath Electric', trade: 'elec', start: 3, end: 4, status: 'confirmed' }), { merge: true }), true);
    await INV('2.527.0 builder DENIED a schedule copy carrying the packet link', setDoc(doc(db.builder, 'sites/liveP/bkho/b3'), hoRow({ id: 'b3', subName: 'X', pkToken: 'pkSECRET' })), false);
    await INV('2.527.0 builder DENIED a schedule copy with a note', setDoc(doc(db.builder, 'sites/liveP/bkho/b3'), hoRow({ id: 'b3', subName: 'X', note: 'gate 1234' })), false);
    await INV('2.527.0 builder DENIED an extra field beside the copy', setDoc(doc(db.builder, 'sites/liveP/bkho/b3'), Object.assign(hoRow({ id: 'b3' }), { extra: 1 })), false);
    await INV('2.527.0 homeowner DENIED writing the schedule copy', setDoc(doc(db.client, 'sites/liveP/bkho/b1'), hoRow({ id: 'b1', start: 9 }), { merge: true }), false);
    await INV('2.527.0 crew DENIED writing the schedule copy', setDoc(doc(db.sub, 'sites/liveP/bkho/b4'), hoRow({ id: 'b4' })), false);
    await INV('2.527.0 homeowner DENIED deleting the schedule copy', deleteDoc(doc(db.client, 'sites/liveP/bkho/b1')), false);
    await INV('2.527.0 builder deletes a schedule copy', deleteDoc(doc(db.builder, 'sites/liveP/bkho/b2')), true);
    /* tags: a crew or homeowner adds only its own, to its own record, and never takes one away */
    await INV('2.527.0 crew adds a note tagged for itself', setDoc(doc(db.sub, 'sites/liveP/items/pN1'), rowD({ id: 'pN1', cap: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] })), true);
    await INV('2.527.0 crew adds a daily log tagged for itself', setDoc(doc(db.sub, 'sites/liveP/logs/d20261130'), rowD({ date: '2026-11-30', text: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] })), true);
    await INV('2.527.0 crew DENIED a note it tags for the homeowner', setDoc(doc(db.sub, 'sites/liveP/items/pN2'), rowD({ id: 'pN2', cap: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW, 'ho'] })), false);
    await INV('2.527.0 crew DENIED a note it tags for another crew', setDoc(doc(db.sub, 'sites/liveP/items/pN3'), rowD({ id: 'pN3', cap: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: ['crew:Brightpath Electric'] })), false);
    await INV('2.527.0 crew edits its own note, tags kept', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), rowD({ id: 'pCrewOwn', cap: 'edited', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] })), true);
    await INV('2.527.0 crew DENIED adding the homeowner tag to its own note', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), rowD({ id: 'pCrewOwn', cap: 'edited', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW, 'ho'] })), false);
    await INV('2.527.0 crew DENIED taking a tag the builder set off its own note', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn2'), rowD({ id: 'pCrewOwn2', cap: 'edited', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] })), false);
    await INV('2.527.0 crew edits that note keeping the builder\'s tag', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn2'), rowD({ id: 'pCrewOwn2', cap: 'edited', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW, 'ho'] })), true);
    await INV('2.527.0 homeowner adds a note tagged for themselves', setDoc(doc(db.client, 'sites/liveP/items/pN4'), rowD({ id: 'pN4', cap: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] })), true);
    await INV('2.527.0 homeowner DENIED a note they tag for the crew', setDoc(doc(db.client, 'sites/liveP/items/pN5'), rowD({ id: 'pN5', cap: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho', CW] })), false);
    await INV('2.527.0 homeowner edits their own note, tags kept', setDoc(doc(db.client, 'sites/liveP/items/pHomeOwn'), rowD({ id: 'pHomeOwn', cap: 'edited', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] })), true);
    await INV('2.527.0 homeowner DENIED adding a crew tag to their own note', setDoc(doc(db.client, 'sites/liveP/items/pHomeOwn'), rowD({ id: 'pHomeOwn', cap: 'edited', by: 'Ana Ruiz', byUid: U.client, see: ['ho', CW] })), false);
    await INV('2.527.0 builder shares a note with the homeowner and a crew', setDoc(doc(db.builder, 'sites/liveP/items/pTeam'), rowD({ id: 'pTeam', cap: 'note pTeam', by: 'You', see: ['ho', CW] })), true);
    await INV('2.527.0 ... and the crew reads it now', getDoc(doc(db.sub, 'sites/liveP/items/pTeam')), true);
    await INV('2.527.0 builder takes the homeowner back off', setDoc(doc(db.builder, 'sites/liveP/items/pTeam'), rowD({ id: 'pTeam', cap: 'note pTeam', by: 'You', see: [CW] })), true);
    await INV('2.527.0 ... and the homeowner can no longer read it', getDoc(doc(db.client, 'sites/liveP/items/pTeam')), false);
    /* F1 (2.612.0, launch audit 2026-12-16): a crew's or a homeowner's note or daily log is drawn in the builder's app, so
       it is taken only in the shape the app writes it. Before, a note written straight to the server could carry script in
       its id, photo address or status, and a daily log in its date, and the script ran as the builder. */
    const crewF1 = (data) => rowD(Object.assign({ cap: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] }, data));
    const hoF1 = (data) => rowD(Object.assign({ cap: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] }, data));
    const STORE = 'https://firebasestorage.googleapis.com/v0/b/plumb-467a0.firebasestorage.app/o/live%2Fx?alt=media&token=t';
    await INV_RULE('F1 crew DENIED a note whose id carries script (data.id is not the record id)', setDoc(doc(db.sub, 'sites/liveP/items/pF1a'), crewF1({ id: '1);window.__x=1;//' })));
    await INV_RULE('F1 crew DENIED a note filed under another note\'s number', setDoc(doc(db.sub, 'sites/liveP/items/pF1b'), crewF1({ id: 'pF1c' })));
    await INV_RULE('F1 crew DENIED a note with no number', setDoc(doc(db.sub, 'sites/liveP/items/pF1n'), crewF1({})));
    await INV_RULE('F1 crew DENIED a note filed under a record id that carries script (a record id may hold almost any character)', setDoc(doc(db.sub, 'sites/liveP/items/1);window.__x=1;(1'), crewF1({ id: '1);window.__x=1;(1' })));
    await INV('F1 crew adds a note filed under its own number as text', setDoc(doc(db.sub, 'sites/liveP/items/pF1-text_9'), crewF1({ id: 'pF1-text_9' })), true);
    await INV('F1 crew adds a note filed under its own whole number (the app\'s shape)', setDoc(doc(db.sub, 'sites/liveP/items/9101'), crewF1({ id: 9101 })), true);
    await INV_RULE('F1 crew DENIED a note whose number does not match its record', setDoc(doc(db.sub, 'sites/liveP/items/9102'), crewF1({ id: 9103 })));
    await INV_RULE('F1 crew DENIED a note whose photo address carries script', setDoc(doc(db.sub, 'sites/liveP/items/pF1d'), crewF1({ id: 'pF1d', photoId: 'phF1d', photoUrl: 'x" onerror="window.__y=1' })));
    await INV_RULE('F1 crew DENIED a photo address outside the app\'s file storage that only names it', setDoc(doc(db.sub, 'sites/liveP/items/pF1e'), crewF1({ id: 'pF1e', photoUrl: 'https://evil.test/?firebasestorage.googleapis.com/' })));
    await INV_RULE('F1 crew DENIED a file address that is not the app\'s file storage', setDoc(doc(db.sub, 'sites/liveP/items/pF1f'), crewF1({ id: 'pF1f', fileUrl: 'javascript:window.__y=1' })));
    await INV('F1 crew adds a note whose photo address is the app\'s own file storage', setDoc(doc(db.sub, 'sites/liveP/items/pF1g'), crewF1({ id: 'pF1g', photoId: 'phF1g', photoUrl: STORE })), true);
    await INV_RULE('F1 crew DENIED an issue whose status is not open or done', setDoc(doc(db.sub, 'sites/liveP/items/pF1h'), crewF1({ id: 'pF1h', issue: true, status: 'open" onmouseover="window.__z=1' })));
    await INV('F1 crew adds an open issue', setDoc(doc(db.sub, 'sites/liveP/items/pF1i'), crewF1({ id: 'pF1i', issue: true, status: 'open' })), true);
    await INV_RULE('F1 crew DENIED changing its own note\'s number to script', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), crewF1({ id: '1);window.__x=1;//', cap: 'edited' })));
    /* A merge edit of an existing note is the case INV_LOGIC was made for: the emulator's first pass errors at signedIn()
       and walks every branch of the update line to the 1,000-expression limit, so the proof is the real pass ending in false. */
    await INV_LOGIC('F1 crew DENIED adding a script photo address to its own note', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), { data: { photoUrl: 'x" onerror="window.__y=1' } }, { merge: true }));
    await INV('F1 crew still edits its own note with a merge write', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), { data: { cap: 'edited again' }, updatedAt: 3, updatedBy: 'devS' }, { merge: true }), true);
    await INV_RULE('F1 homeowner DENIED a note whose id carries script', setDoc(doc(db.client, 'sites/liveP/items/pF1j'), hoF1({ id: '1);window.__x=1;//' })));
    await INV_RULE('F1 homeowner DENIED a note whose photo address carries script', setDoc(doc(db.client, 'sites/liveP/items/pF1k'), hoF1({ id: 'pF1k', photoUrl: 'x" onerror="window.__y=1' })));
    await INV_RULE('F1 homeowner DENIED changing their own note\'s number to script', setDoc(doc(db.client, 'sites/liveP/items/pHomeOwn'), hoF1({ id: '1);window.__x=1;//', cap: 'edited' })));
    await INV('F1 homeowner adds a note with the app\'s own photo address', setDoc(doc(db.client, 'sites/liveP/items/pF1l'), hoF1({ id: 'pF1l', photoId: 'phF1l', photoUrl: STORE })), true);
    await INV_RULE('F1 crew DENIED a daily log whose date carries script', setDoc(doc(db.sub, 'sites/liveP/logs/d20261201windowf1w1'), crewF1({ date: "2026-12-01');window.__w=1;//", text: 'x' })));
    await INV_RULE('F1 crew DENIED a daily log filed under another day', setDoc(doc(db.sub, 'sites/liveP/logs/d20261202'), crewF1({ date: '2026-12-01', text: 'x' })));
    await INV('F1 crew adds a daily log filed under its own date (the app\'s shape)', setDoc(doc(db.sub, 'sites/liveP/logs/d20261203'), crewF1({ date: '2026-12-03', text: 'x' })), true);
    await INV_RULE('F1 crew DENIED moving its own daily log to a script date', setDoc(doc(db.sub, 'sites/liveP/logs/d20261203'), crewF1({ date: "2026-12-03');window.__w=1;//", text: 'x' })));
    /* The words of a note or a daily log: area, cap and crew are text when they are there, up to a length no note the app
       writes comes near. The longest room list the app builds is one tag from each of its five groups, and a crew is a trade label. */
    {
      const TOP = { area: 500, cap: 50000, crew: 200 };
      const KINDS = { items: 'note', logs: 'daily log' };
      let n = 9200;
      const rowAt = (coll, i) => (coll === 'items' ? { key: 'w' + i, id: { id: 'w' + i } } : { key: 'd2027' + String(i).slice(-4), id: { date: '2027-' + String(i).slice(-4, -2) + '-' + String(i).slice(-2), text: 'x' } });
      const LONGEST = 'Damage \u00b7 Whole House \u00b7 Foyer / Entry \u00b7 Windows / Doors \u00b7 Trim / Millwork \u00b7 Driveway / Flatwork';
      for (const [who, dbx, mk, colls] of [['crew', db.sub, crewF1, ['items', 'logs']], ['homeowner', db.client, hoF1, ['items']]]) for (const coll of colls) {
        const put = (extra) => { const r = rowAt(coll, ++n); return setDoc(doc(dbx, 'sites/liveP/' + coll + '/' + r.key), mk(Object.assign({}, r.id, extra))); };
        for (const f of Object.keys(TOP)) {
          await INV_RULE(`note text: ${who} DENIED a ${KINDS[coll]} whose ${f} is a map`, put({ [f]: { a: 1 } }));
          await INV_RULE(`note text: ${who} DENIED a ${KINDS[coll]} whose ${f} is a number`, put({ [f]: 7 }));
          await INV_RULE(`note text: ${who} DENIED a ${KINDS[coll]} whose ${f} is a list`, put({ [f]: ['x'] }));
          await INV_RULE(`note text: ${who} DENIED a ${KINDS[coll]} whose ${f} is over ${TOP[f]} characters`, put({ [f]: 'x'.repeat(TOP[f] + 1) }));
          await INV(`note text: ${who} adds a ${KINDS[coll]} whose ${f} is ${TOP[f]} characters`, put({ [f]: 'x'.repeat(TOP[f]) }), true);
        }
        await INV(`note text: ${who} adds a ${KINDS[coll]} with the longest room list, a trade and a normal note`, put({ area: LONGEST, crew: 'Landscaping / Grading', cap: 'Dean\u2019s "north" wall: 2 < 3 studs' }), true);
        await INV(`note text: ${who} adds a ${KINDS[coll]} with those fields blank`, put({ area: '', crew: '', cap: '' }), true);
        await INV(`note text: ${who} adds a ${KINDS[coll]} with those fields null, as an old one can have`, put({ area: null, crew: null, cap: null }), true);
      }
      await INV_RULE('note text: crew DENIED changing the area of its own note to a map', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), crewF1({ id: 'pCrewOwn', area: { a: 1 } })));
      await INV_RULE('note text: homeowner DENIED changing the area of their own note to a number', setDoc(doc(db.client, 'sites/liveP/items/pHomeOwn'), hoF1({ id: 'pHomeOwn', area: 7 })));
      await INV('note text: crew still changes the area of its own note', setDoc(doc(db.sub, 'sites/liveP/items/pCrewOwn'), crewF1({ id: 'pCrewOwn', cap: 'edited', area: 'Kitchen' })), true);
      await INV('note text: homeowner still changes the area of their own note', setDoc(doc(db.client, 'sites/liveP/items/pHomeOwn'), hoF1({ id: 'pHomeOwn', cap: 'edited', area: 'Kitchen' })), true);
      await INV('note text: builder still adds a note', setDoc(doc(db.builder, 'sites/liveP/items/wB1'), rowD({ id: 'wB1', cap: 'Order the tile', area: 'Kitchen', crew: 'Flooring / Tile', by: 'You', see: [] })), true);
      await INV('note text: builder still edits a crew\'s note', setDoc(doc(db.builder, 'sites/liveP/items/pCrewOwn'), crewF1({ id: 'pCrewOwn', cap: 'edited by the builder', area: 'Kitchen', crew: 'Plumbing' })), true);
      await INV('note text: builder still adds a daily log', setDoc(doc(db.builder, 'sites/liveP/logs/d20270101'), rowD({ date: '2027-01-01', text: 'x', by: 'You', see: [] })), true);
    }
  }

  /* ══════════ Break-it run 3 (security rules and server code, 2026-12-07) ══════════
     RESULTS-BREAKIT-RUN3-SECURITY.md. One kind of hole, several places: the rules trust a fact that a phone (not the
     server) can write for someone else. The person on a house and their role (S1), the name a note is matched by (S3,
     S4), the house that proves who owns the company (S2), the creator of an old crew link (S5), the sentence a homeowner
     signed (S6). Each line below asserts what the rules allow TODAY. Each is a decision for Peter; a rules or server fix
     flips its line here on purpose (then move it to INV with the opposite expectation).
     2.575.0 (security-high): S1, S3 (the two rules lines) and S4 are fixed and are INV ... DENIED now. S1's uid-leak line,
     S3's name-stamp line, S5, S6, S7, S8 and the photos-listing lines stay pinned as they were.
     #282: the photos-listing lines are fixed (only builders list photos; team-only photos are kept in photos-team,
     builders only) and are INV ... DENIED now. One residual GAP stays: an old team-only photo still in photos.
     S2 PR: S2 is fixed (only the sole member of an owner-less company record claims it) and is INV ... DENIED now.
     S5 PR: S5 is fixed (an old crew link is taken over only by a builder of its house; a link lasts at most 400 days)
     and is INV ... DENIED now.
     S7 PR: S7 is fixed (receipts and paper signatures in Storage need Money, as Firestore costs do) and is INV ... DENIED now.
     S8 PR: S8 is fixed (a photo or receipt is jpeg, png, gif, webp, heic or heif; documents also PDF and Office) and is
     INV ... DENIED now.
     S6 PR: S6 is fixed (the signed sentence must be the one the server stamped, verifiedSentence) and is INV ... DENIED now;
     a residual GAP pins change orders stamped before the server stamped sentences. */
  {
    const B3T = 1791400000000;
    const A3 = (uid) => ({ byUid: uid, at: serverTimestamp(), appV: '2.574.0', tappedAt: B3T });
    const must = (cond, msg) => { if (!cond) throw new Error(msg); };
    /* S3: the homeowner's name as the server stamps it when they typed the builder's name at sign-up (claim.name). */
    const B3NAMED = applyClaimToSite({ members: { [U.builder]: 'builder' }, meta: {} },
      { code: 'BK3HO', role: 'client', siteId: 'liveBk3N', createdBy: U.builder }, U.client, { name: 'Dean Walsh', email: 'ana@example.com' });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      await setDoc(doc(sdb, 'sites/liveBk3N'), Object.assign({ mode: 'live', street: 'Name St' }, B3NAMED));
      /* item ids are sequential on the phone (p.nextId++): 7 is a guess anyone can make */
      /* as the builder's phone saves them (updatedByUid since 2.488.0; builders' notes carry no byUid) */
      await setDoc(doc(sdb, 'sites/liveBk3N/items/7'), { data: { id: 7, cap: 'Team only: cabinet margin is thin', by: 'Dean Walsh', see: [] }, updatedAt: 1, updatedBy: 'devB', updatedByUid: U.builder });
      await setDoc(doc(sdb, 'sites/liveBk3N/items/8'), { data: { id: 8, cap: 'Cabinets arrive Monday', by: 'Dean Walsh', see: ['ho'] }, updatedAt: 1, updatedBy: 'devB', updatedByUid: U.builder });
      await setDoc(doc(sdb, 'sites/liveBk3Own'), { mode: 'live', street: 'Own St', members: { [U.stranger]: 'builder' }, memberUids: [U.stranger] });
      await setDoc(doc(sdb, 'orgs/orgBk3'), { members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, prefs: { a: 1 } });   /* from before owners */
      await setDoc(doc(sdb, 'packets/bk3Legacy'), { expires: Date.now() + 864e5, siteId: 'liveA', sub: 'Old crew', site: 'Live A', signed: true });   /* no createdBy */
      await setDoc(doc(sdb, 'packets/bk3Link'), { expires: Date.now() + 864e5, siteId: 'liveA', sub: 'Clearwater Plumbing', createdBy: U.builder, resp: null });
      await setDoc(doc(sdb, 'sites/liveBk3M'), { mode: 'live', street: 'Money St', members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' }, memberUids: [U.builder, U.sub, U.client],
        meta: { memberInfo: { [U.client]: { name: 'Ana Ruiz' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' } } } });
      await setDoc(doc(sdb, 'sites/liveBk3M/consent/' + U.client), { byUid: U.client, at: 1, agreed: true, textV: 'v1' });
      await setDoc(doc(sdb, 'sites/liveBk3M/co/c1'), { data: { id: 'c1', title: 'Add a window', amountC: 500000, kind: 'change', status: 'sent', rev: 1, no: 1,
        sentBy: U.builder, sentAt: 1, sentName: 'Dean Walsh', sentRole: 'builder', verifiedRev: 1, verifiedTotal: 500000,
        verifiedSentence: 'This adds $5,000.00 to your contract.' }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, at: 1, appV: '2.470.0' });   /* S6: as the server stamps it */
      await setDoc(doc(sdb, 'sites/liveBk3M/co/c2'), { data: { id: 'c2', title: 'Move the door', amountC: 250000, kind: 'change', status: 'sent', rev: 1, no: 2,
        sentBy: U.builder, sentAt: 1, sentName: 'Dean Walsh', sentRole: 'builder', verifiedRev: 1, verifiedTotal: 250000,
        verifiedSentence: 'This adds $2,500.00 to your contract.' }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, at: 1, appV: '2.470.0' });
      await setDoc(doc(sdb, 'sites/liveBk3M/co/c3'), { data: { id: 'c3', title: 'Extra outlet', amountC: 30000, kind: 'change', status: 'sent', rev: 1, no: 3,
        sentBy: U.builder, sentAt: 1, sentName: 'Dean Walsh', sentRole: 'builder', verifiedRev: 1, verifiedTotal: 30000 }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, at: 1, appV: '2.470.0' });   /* stamped before S6 */
    });

    /* S1. Who is on a house, and as what, is written by any phone that owns (or creates) the house; nothing ties it to an
       invite the person redeemed. The app trusts it: a builder named as crew on any house is switched to the crew view
       (applyLiveRole, crew wins) and sees only that house; a homeowner named on a stranger's house reads its invoices. */
    await INV('BREAK-IT 3 (S1) 2.575.0: any account DENIED creating a house that names someone else as crew (no invite, no server claim)',
      setDoc(doc(db.stranger, 'sites/liveBk3Fake'), { mode: 'live', street: 'Fake', members: { [U.stranger]: 'builder', [U.builder]: 'sub' }, memberUids: [U.stranger, U.builder] })
        .then(() => getDocs(query(collection(db.builder, 'sites'), where('memberUids', 'array-contains', U.builder))))
        .then((s) => must(s.docs.some((d) => d.id === 'liveBk3Fake'), 'not in the memberships query')), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner of a house DENIED adding someone as homeowner by a plain update (they join by invite only)',
      updateDoc(doc(db.stranger, 'sites/liveBk3Own'), { ['members.' + U.client]: 'client', memberUids: arrayUnion(U.client) })
        .then(() => getDoc(doc(db.client, 'sites/liveBk3Own'))), false);
    {
      const b = writeBatch(db.stranger);
      b.set(doc(db.stranger, 'sites/liveBk3Own/numbers/inv-1'), { kind: 'inv', no: 1, byUid: U.stranger, at: serverTimestamp(), appV: '2.574.0' });
      b.set(doc(db.stranger, 'sites/liveBk3Own/inv/i1'), Object.assign({ data: { id: 'i1', no: 'INV-001', title: 'Deposit due', items: [{ label: 'Deposit', amount: 5000 }], total: 5000, status: 'sent', payments: [] }, updatedAt: 1, updatedBy: 'devX' }, A3(U.stranger)));
      await INV('BREAK-IT 3 (S1) 2.575.0: ... so a $5,000 invoice on that house DENIED to their invoice list',
        b.commit().then(() => getDocs(query(collection(db.client, 'sites/liveBk3Own/inv'), where('data.status', 'in', ['sent', 'approved', 'paid', 'void']))))
          .then((s) => must(s.size === 1, 'invoice not listed')), false);
    }
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED adding a uid to memberUids alone (no role)',
      updateDoc(doc(db.stranger, 'sites/liveBk3Own'), { memberUids: arrayUnion(U.otherBuilder) }).then(() => getDoc(doc(db.otherBuilder, 'sites/liveBk3Own'))), false);
    /* what the app does with members stays allowed: a teammate (builder) added (ensureTeam, Sync), anyone removed
       (removeTeamMember, removeHomeownerMember); a role is never changed in place */
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sites/liveBk3Mem'), { mode: 'live', street: 'Members St',
        members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' }, memberUids: [U.builder, U.sub, U.client],
        meta: { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } } });
    });
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner still adds a teammate (builder) with a merge write, as Sync and ensureTeam do',
      setDoc(doc(db.builder, 'sites/liveBk3Mem'), { members: { [U.builder2]: 'builder' }, memberUids: [U.builder, U.sub, U.client, U.builder2], updatedAt: 2 }, { merge: true }), true);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED turning a crew into a homeowner in place',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.sub]: 'client' }), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED turning a teammate into a crew in place',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.builder2]: 'sub' }), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED turning a homeowner into a builder in place',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.client]: 'builder' }), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED removing one person and adding a crew in the same write',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.builder2]: deleteField(), ['members.' + U.otherBuilder]: 'sub', memberUids: [U.builder, U.sub, U.client, U.otherBuilder] }), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner still removes the crew (members and memberUids)',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.sub]: deleteField(), memberUids: [U.builder, U.client, U.builder2] }), true);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner still removes the homeowner',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.client]: deleteField(), memberUids: [U.builder, U.builder2] }), true);
    await INV('BREAK-IT 3 (S1) 2.575.0: the owner DENIED adding the crew back by hand (a fresh invite does it)',
      updateDoc(doc(db.builder, 'sites/liveBk3Mem'), { ['members.' + U.sub]: 'sub', memberUids: [U.builder, U.builder2, U.sub] }), false);
    await INV('BREAK-IT 3 (S1) 2.575.0: a builder still creates a house naming only builders (themselves and a teammate)',
      setDoc(doc(db.builder, 'sites/liveBk3New'), { mode: 'live', street: 'New St', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, memberUids: [U.builder, U.builder2] }), true);
    await INV('BREAK-IT 3 (S1) 2.575.0: a builder DENIED creating a house with a uid in memberUids and no role',
      setDoc(doc(db.builder, 'sites/liveBk3New2'), { mode: 'live', street: 'New St', members: { [U.builder]: 'builder' }, memberUids: [U.builder, U.client] }), false);
    await GAP('BREAK-IT 3 (S1, how a uid leaks): anyone holding a crew link reads the builder\'s uid on it (createdBy), signed out',
      getDoc(doc(db.unauth, 'packets/bk3Link')).then((s) => must((s.data() || {}).createdBy === U.builder, 'no createdBy')), true);

    /* S2. An owner-less company record (from before 2.528.0) was claimed by "the owner of one of its houses". Any account can
       create a house naming any company, and the creator of a house is its owner, so a teammate proved nothing. Fixed
       (S2 PR): only the record's sole member claims it. */
    await INV('BREAK-IT 3 (S2) fixed: a teammate who creates a house naming the company is DENIED claiming the owner-less company record with it (and so cannot drop the real owner)',
      setDoc(doc(db.builder2, 'sites/liveBk3Self'), { mode: 'live', street: 'Self St', members: { [U.builder2]: 'builder' }, memberUids: [U.builder2], meta: { org: 'orgBk3' } })
        .then(() => updateDoc(doc(db.builder2, 'orgs/orgBk3'), { owner: U.builder2, ownerSite: 'liveBk3Self' }))
        .then(() => updateDoc(doc(db.builder2, 'orgs/orgBk3'), { members: { [U.builder2]: 'builder' } })), false);

    /* S3 + S4. Notes are matched to their writer by name (data.by == the stamped name), and the name is what the person
       typed: the server stamps claim.name for a homeowner (claimStamp: claim.name first for everyone but crews). */
    await GAP('BREAK-IT 3 (S3): the server stamps the name a homeowner typed at sign-up, even when it is their builder\'s name',
      Promise.resolve().then(() => must(B3NAMED.meta.memberInfo[U.client].name === 'Dean Walsh', 'name not stamped as typed')), true);
    await INV('BREAK-IT 3 (S3) baseline: that homeowner cannot read the builder\'s team-only note', getDoc(doc(db.client, 'sites/liveBk3N/items/7')), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... and is DENIED adding their own tag to it (the name matches; the note is not theirs by uid)',
      setDoc(doc(db.client, 'sites/liveBk3N/items/7'), { data: { id: 7, cap: 'Team only: cabinet margin is thin', by: 'Dean Walsh', see: ['ho'] }, updatedAt: 2, updatedBy: 'devH' }, { merge: true })
        .then(() => getDoc(doc(db.client, 'sites/liveBk3N/items/7'))), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... DENIED claiming it by writing their own byUid onto it',
      setDoc(doc(db.client, 'sites/liveBk3N/items/7'), { data: { id: 7, cap: 'Team only: cabinet margin is thin', by: 'Dean Walsh', byUid: U.client, see: ['ho'] }, updatedAt: 2, updatedBy: 'devH', updatedByUid: U.client }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... and DENIED rewriting the builder\'s words on a note the builder shared with them',
      setDoc(doc(db.client, 'sites/liveBk3N/items/8'), { data: { id: 8, cap: 'Builder: cabinets are free of charge', by: 'Dean Walsh', see: ['ho'] }, updatedAt: 2, updatedBy: 'devH' }, { merge: true }), false);
    await INV('BREAK-IT 3 (S4) 2.575.0: a crew DENIED adding a note signed with the builder\'s name, even with its own byUid',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3c'), { data: { id: 'b3c', cap: 'Approved the extra trip charge', by: 'Dean Walsh', byUid: U.sub, see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS' }), false);
    await INV('BREAK-IT 3 (S4) 2.575.0: a crew DENIED a note with no byUid (a 2.574.0 phone, once these rules are published)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { id: 'b3d', cap: 'Rough-in done', by: 'Clearwater Plumbing', see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS' }), false);
    await INV('BREAK-IT 3 (S4) 2.575.0: a crew DENIED a note carrying the builder\'s uid as byUid',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { id: 'b3d', cap: 'Rough-in done', by: 'Clearwater Plumbing', byUid: U.builder, see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS' }), false);
    await INV('BREAK-IT 3 (S4) 2.575.0: a crew adds a note signed with its own name and uid',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { id: 'b3d', cap: 'Rough-in done', by: 'Clearwater Plumbing', byUid: U.sub, see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS', updatedByUid: U.sub }), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... edits it with a merge write that leaves byUid as it is (the app\'s shape)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { cap: 'Rough-in done, inspected' }, updatedAt: 2, updatedBy: 'devS', updatedByUid: U.sub }, { merge: true }), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... DENIED handing it to someone else (byUid changed)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { byUid: U.builder } }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... DENIED renaming it (by changed)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { by: 'Dean Walsh' } }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: the homeowner DENIED editing the crew\'s note even if their name matched (byUid is the crew\'s)',
      setDoc(doc(db.client, 'sites/liveBk3M/items/b3d'), { data: { cap: 'changed' } }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: the builder still edits the crew\'s note, and its byUid stays (merge)',
      setDoc(doc(db.builder, 'sites/liveBk3M/items/b3d'), { data: { cap: 'Rough-in done (builder)', see: ['crew:Clearwater Plumbing', 'ho'] }, updatedAt: 3, updatedBy: 'devB', updatedByUid: U.builder }, { merge: true })
        .then(() => getDoc(doc(db.builder, 'sites/liveBk3M/items/b3d'))).then((s) => must(((s.data() || {}).data || {}).byUid === U.sub, 'byUid lost')), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: ... and the crew still edits it after the builder saved it last (byUid, not the last writer)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/b3d'), { data: { cap: 'Rough-in done, final' }, updatedAt: 4, updatedBy: 'devS', updatedByUid: U.sub }, { merge: true }), true);
    /* older notes (no byUid): the trade-off. Still the writer's while they saved it last; a builder's later save hands it
       to the builders only. Never claimable by stamping a byUid on it. */
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      await setDoc(doc(sdb, 'sites/liveBk3M/items/old1'), { data: { id: 'old1', cap: 'Old crew note', by: 'Clearwater Plumbing', see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS', updatedByUid: U.sub });
      await setDoc(doc(sdb, 'sites/liveBk3M/items/old2'), { data: { id: 'old2', cap: 'Old crew note the builder tagged', by: 'Clearwater Plumbing', see: ['crew:Clearwater Plumbing', 'ho'] }, updatedAt: 2, updatedBy: 'devB', updatedByUid: U.builder });
      await setDoc(doc(sdb, 'sites/liveBk3M/items/old3'), { data: { id: 'old3', cap: 'Note from before 2.488.0', by: 'Clearwater Plumbing', see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS' });
    });
    await INV('BREAK-IT 3 (S3) 2.575.0: a crew still edits its own older note (no byUid) that it saved last',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/old1'), { data: { cap: 'Old crew note, edited' }, updatedAt: 2, updatedBy: 'devS', updatedByUid: U.sub }, { merge: true }), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: a crew DENIED stamping its byUid onto an older note (no claiming by name)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/old1'), { data: { byUid: U.sub }, updatedByUid: U.sub }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0 trade-off: a crew DENIED editing its own older note that a builder saved last (builders only now)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/old2'), { data: { cap: 'edited' }, updatedAt: 3, updatedBy: 'devS', updatedByUid: U.sub }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0 trade-off: a crew DENIED editing an older note saved before 2.488.0 (no updatedByUid; builders only)',
      setDoc(doc(db.sub, 'sites/liveBk3M/items/old3'), { data: { cap: 'edited' }, updatedAt: 3, updatedBy: 'devS', updatedByUid: U.sub }, { merge: true }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: the builder still edits every older note',
      setDoc(doc(db.builder, 'sites/liveBk3M/items/old3'), { data: { cap: 'edited by the builder' }, updatedAt: 3, updatedBy: 'devB', updatedByUid: U.builder }, { merge: true }), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: a homeowner adds a note signed with their name and uid',
      setDoc(doc(db.client, 'sites/liveBk3M/items/h3a'), { data: { id: 'h3a', cap: 'Paint chip on the stair', by: 'Ana Ruiz', byUid: U.client, see: ['ho'], client: true }, updatedAt: 1, updatedBy: 'devH', updatedByUid: U.client }), true);
    await INV('BREAK-IT 3 (S3) 2.575.0: the homeowner DENIED a daily log (homeowners write notes only, as before)',
      setDoc(doc(db.client, 'sites/liveBk3M/logs/d2026'), { data: { date: '2026-12-07', text: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] }, updatedAt: 1, updatedBy: 'devH' }), false);
    await INV('BREAK-IT 3 (S3) 2.575.0: a crew adds a daily log signed with its own name and uid',
      setDoc(doc(db.sub, 'sites/liveBk3M/logs/d20261207'), { data: { date: '2026-12-07', text: 'Rough-in', by: 'Clearwater Plumbing', byUid: U.sub, see: ['crew:Clearwater Plumbing'] }, updatedAt: 1, updatedBy: 'devS', updatedByUid: U.sub }), true);

    /* S5. Crew links. */
    const anon3 = testEnv.authenticatedContext('uid-bk3-anon', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    const in30 = Date.now() + 30 * 864e5;
    await INV('BREAK-IT 3 (S5) fixed: an anonymous session holding an old crew link (no createdBy) DENIED making itself its publisher and moving its expiry to 2100',
      updateDoc(doc(anon3, 'packets/bk3Legacy'), { createdBy: 'uid-bk3-anon', expires: 4102444800000, site: 'Changed' }), false);
    await INV('BREAK-IT 3 (S5) fixed: ... DENIED even with an expiry inside the cap (an old link is claimed only by a builder of its house)',
      updateDoc(doc(anon3, 'packets/bk3Legacy'), { createdBy: 'uid-bk3-anon', expires: in30, site: 'Changed' }), false);
    await INV('BREAK-IT 3 (S5) fixed: the crew on that house DENIED claiming the old link (signed in, not anonymous)',
      updateDoc(doc(db.sub, 'packets/bk3Legacy'), { createdBy: U.sub, site: 'Changed' }), false);
    await INV('BREAK-IT 3 (S5) fixed: a signed-in builder of another house DENIED claiming the old link',
      updateDoc(doc(db.stranger, 'packets/bk3Legacy'), { createdBy: U.stranger, site: 'Changed' }), false);
    await INV('BREAK-IT 3 (S5): a builder of the house still takes over its old link, as the app\'s republish does (createdBy set to them)',
      updateDoc(doc(db.builder2, 'packets/bk3Legacy'), { createdBy: U.builder2, site: 'Live A', t: 2 }), true);
    await INV('BREAK-IT 3 (S5) fixed: a crew link DENIED being created to last until 2100 (expiry capped at 400 days)',
      setDoc(doc(db.builder, 'packets/bk3Long'), { expires: 4102444800000, siteId: 'liveA', createdBy: U.builder, resp: null }), false);
    await INV('BREAK-IT 3 (S5): a crew link is still created to last 30 days',
      setDoc(doc(db.builder, 'packets/bk3Long'), { expires: in30, siteId: 'liveA', createdBy: U.builder, resp: null }), true);
    await INV('BREAK-IT 3 (S5) fixed: the publisher DENIED moving their link\'s expiry to 2100',
      updateDoc(doc(db.builder, 'packets/bk3Link'), { expires: 4102444800000 }), false);
    await INV('BREAK-IT 3 (S5): the publisher still republishes with a fresh expiry inside the cap',
      updateDoc(doc(db.builder, 'packets/bk3Link'), { expires: in30, t: 2 }), true);
    await INV('BREAK-IT 3 (S5): the publisher still closes the link when the house is deleted (expires now, revoked)',
      updateDoc(doc(db.builder, 'packets/bk3Link'), { expires: Date.now() - 1, revoked: true, siteDeleted: true }), true);

    /* S6. What the homeowner saw above the button is theirs to write; only its length is checked. It goes into the
       history line and the emailed receipt as "What was agreed". */
    /* S6 fixed: the server stamps the sentence it computed (verifiedSentence, functions/lib/paperTrail.js checkCo) beside
       verifiedRev and verifiedTotal, and the signed sentence must be that one. */
    const hoOk = (id, sentence) => setDoc(doc(db.client, 'sites/liveBk3M/co/' + id), Object.assign({ data: { status: 'approved', decidedAt: serverTimestamp(), decidedBy: U.client, decidedRev: 1, decidedName: 'Ana Ruiz',
      decidedRole: 'client', sentence }, updatedAt: 2, updatedBy: 'devH' }, A3(U.client)), { merge: true });
    const paper = (id, extra) => setDoc(doc(db.builder, 'sites/liveBk3M/co/' + id), Object.assign({ data: Object.assign({ status: 'approved', approvedVia: 'paper', paperPhotoId: 'copaper_' + id,
      decidedBy: U.builder, decidedAt: serverTimestamp(), decidedRev: 1 }, extra || {}), updatedAt: 2, updatedBy: 'devB' }, A3(U.builder)), { merge: true });
    await INV('BREAK-IT 3 (S6) fixed: a homeowner DENIED approving a $5,000.00 change order with the sentence "This adds $1.00 to your contract."',
      hoOk('c1', 'This adds $1.00 to your contract.'), false);
    await INV('BREAK-IT 3 (S6) fixed: ... DENIED with any other words in place of the server\'s sentence',
      hoOk('c1', 'Approved.'), false);
    await INV('BREAK-IT 3 (S6): the homeowner approves it with the server\'s sentence ("This adds $5,000.00 to your contract.")',
      hoOk('c1', 'This adds $5,000.00 to your contract.'), true);
    await INV('BREAK-IT 3 (S6) fixed: a builder DENIED recording a paper signature with a sentence that is not the server\'s',
      paper('c2', { sentence: 'This adds $1.00 to your contract.' }), false);
    await INV('BREAK-IT 3 (S6) fixed: a builder DENIED rewriting the server\'s sentence on a sent change order',
      setDoc(doc(db.builder, 'sites/liveBk3M/co/c2'), Object.assign({ data: { verifiedSentence: 'This adds $1.00 to your contract.' }, updatedAt: 2, updatedBy: 'devB' }, A3(U.builder)), { merge: true }), false);
    await INV('BREAK-IT 3 (S6): a builder records the paper signature with the server\'s sentence',
      paper('c2', { sentence: 'This adds $2,500.00 to your contract.' }), true);
    await GAP('BREAK-IT 3 (S6, residual): a change order stamped before the server stamped sentences (no verifiedSentence) still takes any sentence until it is checked again (an edit or Re-check stamps it)',
      hoOk('c3', 'This adds $1.00 to your contract.'), true);

    if (HAS_ST) {
      const png3 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0]);
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const s = ctx.storage();
        await uploadBytes(ref(s, 'live/sites/liveBk3M/photos/phTeamOnly'), png3, { contentType: 'image/png' });
        /* #282: from this change a team-only Field Notes photo is kept in photos-team; a shared one stays in photos */
        await uploadBytes(ref(s, 'live/sites/liveBk3M/photos-team/phTeam282'), png3, { contentType: 'image/png', customMetadata: { uploader: U.builder } });
        await uploadBytes(ref(s, 'live/sites/liveBk3M/photos/phShared282'), png3, { contentType: 'image/png', customMetadata: { uploader: U.builder } });
        await uploadBytes(ref(s, 'live/sites/liveGate/costs/bk3rcpt'), png3, { contentType: 'image/png' });
        await uploadBytes(ref(s, 'live/sites/liveGateJ/costs/bk3rcptJ'), png3, { contentType: 'image/png' });
      });
      const names = (r) => r.items.map((i) => i.name);
      /* run 1 listed this as "to verify", and it was: Storage read covered list, so a crew or homeowner listed every file
         name in the photos folder, team-only Field Notes photos too, and opened each one. #282 (audits 12/16: Field Notes
         C2, security F2) closed it: only builders list photos, and a team-only photo is kept in photos-team, builders only. */
      await INV('#282 (run-1 L) fixed: a crew DENIED listing a house\'s photos folder',
        listAll(ref(st.sub, 'live/sites/liveBk3M/photos')), false);
      await INV('#282 (run-1 L) fixed: a homeowner DENIED listing the photos folder too',
        listAll(ref(st.client, 'live/sites/liveBk3M/photos')), false);
      await INV('#282 fixed: a crew DENIED opening a team-only photo (photos-team)',
        getBytes(ref(st.sub, 'live/sites/liveBk3M/photos-team/phTeam282')), false);
      await INV('#282 fixed: a homeowner DENIED opening a team-only photo (photos-team)',
        getBytes(ref(st.client, 'live/sites/liveBk3M/photos-team/phTeam282')), false);
      await INV('#282 fixed: a crew DENIED listing photos-team', listAll(ref(st.sub, 'live/sites/liveBk3M/photos-team')), false);
      await INV('#282 fixed: a homeowner DENIED listing photos-team', listAll(ref(st.client, 'live/sites/liveBk3M/photos-team')), false);
      await INV('#282 fixed: a crew DENIED putting a photo in photos-team (only builders keep team-only photos)',
        uploadBytes(ref(st.sub, 'live/sites/liveBk3M/photos-team/sub282'), png3, { contentType: 'image/png', customMetadata: { uploader: U.sub } }), false);
      await INV('#282 fixed: a homeowner DENIED putting a photo in photos-team',
        uploadBytes(ref(st.client, 'live/sites/liveBk3M/photos-team/ho282'), png3, { contentType: 'image/png', customMetadata: { uploader: U.client } }), false);
      await INV('#282: a stranger DENIED opening a team-only photo',
        getBytes(ref(st.stranger, 'live/sites/liveBk3M/photos-team/phTeam282')), false);
      await INV('#282: the builder still opens a team-only photo',
        getBytes(ref(st.builder, 'live/sites/liveBk3M/photos-team/phTeam282')), true);
      await INV('#282: the builder still lists the photos folder and photos-team',
        listAll(ref(st.builder, 'live/sites/liveBk3M/photos')).then((r) => must(names(r).includes('phShared282'), 'not listed'))
          .then(() => listAll(ref(st.builder, 'live/sites/liveBk3M/photos-team'))).then((r) => must(names(r).includes('phTeam282'), 'not listed')), true);
      await INV('#282: the builder keeps a new team-only photo in photos-team, stamped as theirs',
        uploadBytes(ref(st.builder, 'live/sites/liveBk3M/photos-team/bu282'), png3, { contentType: 'image/png', customMetadata: { uploader: U.builder } }), true);
      await INV('#282: ... and DENIED an SVG there (a photo is a type a phone takes)',
        uploadBytes(ref(st.builder, 'live/sites/liveBk3M/photos-team/bu282svg'), png3, { contentType: 'image/svg+xml', customMetadata: { uploader: U.builder } }), false);
      await INV('#282: the builder moves it out when the note is shared (deletes the photos-team copy they put there)',
        deleteObject(ref(st.builder, 'live/sites/liveBk3M/photos-team/bu282')), true);
      await INV('#282: a crew still opens a shared photo by its name',
        getBytes(ref(st.sub, 'live/sites/liveBk3M/photos/phShared282')), true);
      await INV('#282: the homeowner still opens a shared photo by its name',
        getBytes(ref(st.client, 'live/sites/liveBk3M/photos/phShared282')), true);
      await GAP('#282 (residual, until a later move): a team-only photo saved before this change stays in photos, and a crew who already has its exact name still opens it (no one can list the folder, and the name is only on the note, which a crew cannot read)',
        getBytes(ref(st.sub, 'live/sites/liveBk3M/photos/phTeamOnly')), true);
      await INV('BREAK-IT 3: a crew still DENIED listing the costs folder', listAll(ref(st.sub, 'live/sites/liveBk3M/costs')), false);
      /* S7 fixed: receipts and paper signatures follow Firestore costs (moneyOk): a builder with Money. */
      const png3m = { contentType: 'image/png', customMetadata: { uploader: U.builder2 } };
      await INV('BREAK-IT 3 (S7) fixed: a builder without Money DENIED listing receipts and paper signatures (costs folder)',
        listAll(ref(st.builder2, 'live/sites/liveGate/costs')), false);
      await INV('BREAK-IT 3 (S7) fixed: ... DENIED opening one',
        getBytes(ref(st.builder2, 'live/sites/liveGate/costs/bk3rcpt')), false);
      await INV('BREAK-IT 3 (S7) fixed: ... DENIED uploading one',
        uploadBytes(ref(st.builder2, 'live/sites/liveGate/costs/bk3up'), png3, png3m), false);
      await INV('BREAK-IT 3 (S7): a builder without Money still uploads a photo',
        uploadBytes(ref(st.builder2, 'live/sites/liveGate/photos/bk3ph'), png3, png3m), true);
      await INV('BREAK-IT 3 (S7): a builder without Money still uploads a team document',
        uploadBytes(ref(st.builder2, 'live/sites/liveGate/docs-team/bk3doc'), png3, png3m), true);
      await INV('BREAK-IT 3 (S7): the owner (no roster entry) still lists and opens receipts there',
        listAll(ref(st.builder, 'live/sites/liveGate/costs')).then((r) => must(names(r).includes('bk3rcpt'), 'not listed'))
          .then(() => getBytes(ref(st.builder, 'live/sites/liveGate/costs/bk3rcpt'))), true);
      await INV('BREAK-IT 3 (S7): a builder with the moneyJob gate lists and opens receipts',
        listAll(ref(st.builder2, 'live/sites/liveGateJ/costs')).then((r) => must(names(r).includes('bk3rcptJ'), 'not listed'))
          .then(() => getBytes(ref(st.builder2, 'live/sites/liveGateJ/costs/bk3rcptJ'))), true);
      await INV('BREAK-IT 3 (S7): ... and uploads one',
        uploadBytes(ref(st.builder2, 'live/sites/liveGateJ/costs/bk3upJ'), png3, png3m), true);
      /* S8 fixed: a photo or receipt is one of the types a phone takes (the app's own list: jpeg, png, gif, webp, heic, heif). */
      const svg3 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      await INV('BREAK-IT 3 (S8) fixed: an SVG (it can carry script) DENIED as a photo upload',
        uploadBytes(ref(st.client, 'live/sites/liveBk3M/photos/bk3svg'), svg3, { contentType: 'image/svg+xml', customMetadata: { uploader: U.client } }), false);
      await INV('BREAK-IT 3 (S8) fixed: ... DENIED as a receipt too',
        uploadBytes(ref(st.builder, 'live/sites/liveBk3M/costs/bk3svg'), svg3, { contentType: 'image/svg+xml', customMetadata: { uploader: U.builder } }), false);
      await INV('BREAK-IT 3 (S8) fixed: ... DENIED as a document',
        uploadBytes(ref(st.builder, 'live/sites/liveBk3M/docs-team/bk3svg'), svg3, { contentType: 'image/svg+xml', customMetadata: { uploader: U.builder } }), false);
      await INV('BREAK-IT 3 (S8) fixed: a made-up image type DENIED as a photo',
        uploadBytes(ref(st.client, 'live/sites/liveBk3M/photos/bk3odd'), png3, { contentType: 'image/svg+xml;x=png', customMetadata: { uploader: U.client } }), false);
      for (const t of ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'])
        await INV(`BREAK-IT 3 (S8): a ${t} photo still uploads`,
          uploadBytes(ref(st.client, 'live/sites/liveBk3M/photos/bk3' + t.split('/')[1]), png3, { contentType: t, customMetadata: { uploader: U.client } }), true);
      await INV('BREAK-IT 3 (S8): a PDF document still uploads',
        uploadBytes(ref(st.builder, 'live/sites/liveBk3M/docs-team/bk3pdf'), Buffer.from('%PDF-1.4'), { contentType: 'application/pdf', customMetadata: { uploader: U.builder } }), true);
    }
  }

  /* ══════════ 2.582.0: the house record carries no builders-only detail, and crew time off is each crew's own ══════════
     Peter 12/9, Priority 1, the rules PR (RESULTS-SITE-PRIVATE-RULES.md). 2.581.0 moved each crew's contact details and
     notes, crew time off (avail), the inbound email token (inboxToken), invoice alerts (billers) and the permit
     jurisdiction to the builders-only record docs/site-private, and stopped writing member emails. These lines prove the
     server refuses putting them back, for the owner, a teammate (builder, not the owner), a crew and the homeowner.
     Peter decided 12/9: the specs deadline (specsDue, specsDueBy) stays on the house record; crews write their own time
     off (crewoff), builders read it, homeowners and other crews never do. Every house denial is checked by rule logic
     (INV_LOGIC), never the 1,000-expression limit; record denials by the A1 allow lines (INV_A1). */
  {
    const PUBROW = (i, over) => Object.assign({ id: 's' + i, name: 'Crew ' + i, specialty: 'plumb', cleared: null }, over || {});
    const MI2 = { [U.builder]: { name: 'Dean Walsh', rpRole: 'owner' }, [U.builder2]: { name: 'Pat PM', rpRole: 'pm' },
      [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.sub2]: { name: 'Brightpath Electric', trade: 'elec' }, [U.client]: { name: 'Ana Ruiz' } };
    const MEM2 = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.sub2]: 'sub', [U.client]: 'client' };
    const house = (id, meta) => ({ mode: 'live', id, street: id, members: MEM2, memberUids: Object.keys(MEM2), meta, updatedAt: 1 });
    const LEG = { avail: [{ id: 'av1', subName: 'Clearwater Plumbing', start: 1, end: 2, note: 'Larch job ran late' }], inboxToken: 'tok123abc',
      billers: ['Pat PM'], jurisdiction: { city: 'Troy, MI', portalUrl: 'https://bsaonline.example' } };
    const LEGSUBS = [PUBROW(1, { phone: '(248) 555-0101', email: 'office@clearwater.example', notes: 'Slow to call back' }), PUBROW(2)];
    const MIOLD = Object.assign({}, MI2, { [U.client]: { name: 'Ana Ruiz', email: 'ana@example.com' } });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      /* a house as 2.581.0 leaves it (moved), and two houses still carrying the old copies (not moved yet) */
      await setDoc(doc(sdb, 'sites/livePriv'), house('livePriv', { phase: 'framing', subs: [PUBROW(1), PUBROW(2)], memberInfo: MI2, t: 1 }));
      for (const id of ['livePrivOld', 'livePrivOld2'])
        await setDoc(doc(sdb, 'sites/' + id), house(id, Object.assign({ phase: 'framing', subs: LEGSUBS, memberInfo: MIOLD, t: 1 }, LEG)));
      await setDoc(doc(sdb, 'sites/livePrivTop'), Object.assign(house('livePrivTop', { phase: 'framing', memberInfo: MI2, t: 1 }),
        { memberInfo: { [U.client]: { name: 'Ana Ruiz', email: 'ana@example.com' } } }));
    });
    const W = (d, id, meta, root) => setDoc(doc(d, 'sites/' + id), Object.assign({ meta: Object.assign({ t: 2 }, meta), updatedAt: 2, updatedBy: 'devX' }, root || {}), { merge: true });
    const who4 = [['owner', db.builder], ['teammate', db.builder2], ['crew', db.sub], ['homeowner', db.client]];
    /* each person's own value, so every write below is a real change even where an earlier one got through (old rules) */
    const mine = (k, w) => ({ avail: [Object.assign({}, LEG.avail[0], { note: 'by ' + w })], inboxToken: 'tok-' + w, billers: [w], jurisdiction: { city: w } })[k];

    /* (1) the four fields: never added or changed; an unchanged old value or a delete is fine */
    for (const [w, d] of who4) for (const k of ['avail', 'inboxToken', 'billers', 'jurisdiction'])
      await INV_LOGIC(`2.582.0 (1) ${w} DENIED adding meta.${k} to the house record (moved house)`, W(d, 'livePriv', { [k]: mine(k, w) }));
    for (const [w, d] of who4.slice(0, 2)) for (const k of ['avail', 'inboxToken', 'billers', 'jurisdiction'])
      await INV_LOGIC(`2.582.0 (1) ${w} DENIED changing the old meta.${k} still on a house record`, W(d, 'livePrivOld', { [k]: k === 'inboxToken' ? 'tokNEW' : (k === 'jurisdiction' ? { city: 'Novi, MI' } : [LEG[k][0], LEG[k][0]]) }));
    await INV_LOGIC('2.582.0 (1) owner DENIED an empty time-off list on a moved house (adding is adding)', W(db.builder, 'livePriv', { avail: [] }));
    await INV('2.582.0 (1) teammate still saves the house (phase) with the old four fields left exactly as they are', W(db.builder2, 'livePrivOld', { phase: 'roughin' }), true);
    await INV('2.582.0 (1) owner still saves a moved house (phase)', W(db.builder, 'livePriv', { phase: 'roughin' }), true);
    await INV('2.582.0 (1) owner deletes all four old fields (the 2.581.0 move write)', W(db.builder, 'livePrivOld',
      { avail: deleteField(), inboxToken: deleteField(), billers: deleteField(), jurisdiction: deleteField(), subs: [PUBROW(1), PUBROW(2)] }), true);
    await INV('2.582.0 (1) teammate deletes them too (the move from a teammate phone)', W(db.builder2, 'livePrivOld2',
      { avail: deleteField(), inboxToken: deleteField(), billers: deleteField(), jurisdiction: deleteField() }), true);
    await INV_LOGIC('2.582.0 (1) ... and once gone, the owner DENIED putting time off back', W(db.builder, 'livePrivOld', { avail: LEG.avail }));
    /* issue 283 (2.596.0): the house contract total (contractC) left the house record for site-private too, so the same
       rule holds it: never added or changed there by anyone (an older phone saving a contract total is refused), an old
       value left exactly as it is or deleted (the move a 2.596.0 builder phone makes) is fine */
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sites/livePrivC'), house('livePrivC', { phase: 'framing', subs: [PUBROW(1), PUBROW(2)], memberInfo: MI2, t: 1, contractC: 45000000 }));
    });
    for (const [i, [w, d]] of who4.entries())
      await INV_LOGIC(`issue 283: ${w} DENIED adding meta.contractC (the contract total) to the house record (moved house)`, W(d, 'livePriv', { contractC: 41000000 + i }));
    for (const [w, d] of who4.slice(0, 2))
      await INV_LOGIC(`issue 283: ${w} DENIED changing the old meta.contractC still on a house record`, W(d, 'livePrivC', { contractC: w === 'owner' ? 47000000 : 48000000 }));
    await INV('issue 283: teammate still saves an old house (phase) with its old contract total left exactly as it is', W(db.builder2, 'livePrivC', { phase: 'roughin' }), true);
    await INV('issue 283: owner deletes the old contract total from the house record (the 2.596.0 move write)', W(db.builder, 'livePrivC', { contractC: deleteField() }), true);
    await INV_LOGIC('issue 283: ... and once gone, the owner DENIED putting it back', W(db.builder, 'livePrivC', { contractC: 45000000 }));

    /* (2) the crew list on the house record: public rows only (the specs deadline is public) */
    for (const [w, d] of who4.slice(0, 2)) for (const k of ['phone', 'email', 'contact', 'address', 'website', 'license', 'notes', 'zNewKey'])
      await INV_LOGIC(`2.582.0 (2) ${w} DENIED a crew row carrying ${k}`, W(d, 'livePriv', { subs: [PUBROW(1), PUBROW(2, { [k]: 'x' })] }));
    for (const [w, d] of who4.slice(2))
      await INV_LOGIC(`2.582.0 (2) ${w} DENIED a crew row carrying phone (already held: not in its allowlist)`, W(d, 'livePriv', { subs: [PUBROW(1, { phone: '1' }), PUBROW(2)] }));
    await INV('2.582.0 (2) owner sets a specs deadline on a crew row (specsDue, specsDueBy stay public: Peter 12/9)',
      W(db.builder, 'livePriv', { subs: [PUBROW(1, { specsDue: 1791300000000, specsDueBy: 'Dean Walsh' }), PUBROW(2)] }), true);
    await INV('2.582.0 (2) teammate clears a crew (cleared) and keeps the specs deadline', W(db.builder2, 'livePriv',
      { subs: [PUBROW(1, { cleared: 1791300000000, specsDue: 1791300000000, specsDueBy: 'Dean Walsh' }), PUBROW(2)] }), true);
    const rows = (n) => Array.from({ length: n }, (_, i) => PUBROW(i));
    await INV('2.582.0 (2) owner saves 60 public crew rows', W(db.builder, 'livePriv', { subs: rows(60) }), true);
    await INV_LOGIC('2.582.0 (2) owner DENIED 61 crew rows (rules check 60)', W(db.builder, 'livePriv', { subs: rows(61) }));
    await INV_LOGIC('2.582.0 (2) owner DENIED a phone on the 60th row (the last one checked)', W(db.builder, 'livePriv', { subs: rows(59).concat([PUBROW(59, { phone: '1' })]) }));
    await INV_LOGIC('2.582.0 (2) teammate DENIED a phone on the 11th row (the second block of ten)', W(db.builder2, 'livePriv', { subs: rows(10).concat([PUBROW(10, { phone: '1' })]) }));
    await INV('2.582.0 (2) owner saves 2 public rows again', W(db.builder, 'livePriv', { subs: [PUBROW(1), PUBROW(2)] }), true);
    await INV('2.582.0 (2) an old crew list (private keys, not moved yet) left as it is: the teammate still saves the house',
      W(db.builder2, 'livePrivOld2', { phase: 'drywall' }).then(() => testEnv.withSecurityRulesDisabled(async (ctx) => {
        const s = await getDoc(doc(ctx.firestore(), 'sites/livePrivOld2'));
        if (!(s.data().meta.subs[0].phone)) throw new Error('fixture: old crew list gone'); })), true);

    /* (3) no new email in memberInfo (only the owner may change memberInfo at all) */
    await INV_LOGIC('2.582.0 (3) owner DENIED writing an email onto a crew in memberInfo',
      W(db.builder, 'livePriv', { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb', email: 'mike@example.com' } } }));
    await INV_LOGIC('2.582.0 (3) owner DENIED adding a teammate entry that carries an email',
      W(db.builder, 'livePriv', { memberInfo: { 'uid-new-pm': { name: 'New PM', rpRole: 'pm', email: 'pm@example.com' } } }));
    await INV_LOGIC('2.582.0 (3) owner DENIED changing an old email still on the house record',
      W(db.builder, 'livePrivOld', { memberInfo: { [U.client]: { email: 'other@example.com' } } }));
    await INV_LOGIC('2.582.0 (3) owner DENIED an email in the old top-level memberInfo',
      W(db.builder, 'livePriv', {}, { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', email: 'mike@example.com' } } }));
    await INV_LOGIC('2.582.0 (3) owner DENIED changing the old top-level email', W(db.builder, 'livePrivTop', {}, { memberInfo: { [U.client]: { email: 'x@example.com' } } }));
    for (const [w, d] of who4.slice(1))
      await INV_LOGIC(`2.582.0 (3) ${w} DENIED writing an email in memberInfo (already held: memberInfo is the owner's)`,
        W(d, 'livePriv', { memberInfo: { [U.client]: { name: 'Ana Ruiz', email: 'ana@example.com' } } }));
    await INV('2.582.0 (3) owner still stamps a member without an email (approveClaim shape)', W(db.builder, 'livePriv',
      { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, 'uid-new-pm': { name: 'New PM', rpRole: 'pm', gates: null } } }), true);
    await INV('2.582.0 (3) owner renames the homeowner, the old email left as it is (until the strip)',
      W(db.builder, 'livePrivOld', { memberInfo: { [U.client]: { name: 'Ana R. Ruiz' } } }), true);
    await INV('2.582.0 (3) owner removes an old email (what strip-member-emails does)',
      W(db.builder, 'livePrivOld', { memberInfo: { [U.client]: { email: deleteField() } } }), true);
    await INV('2.582.0 (3) owner removes the old top-level email', W(db.builder, 'livePrivTop', {}, { memberInfo: { [U.client]: { email: deleteField() } } }), true);

    /* capacity: the checks fit Firestore's 1,000-expression budget (measured in the emulator on this house shape, owner
       stamped rpRole owner): 60 crew rows for the owner or a teammate; memberInfo of 60 people with no email; one save
       changing both lists: 60 rows with 15 people, 50 with 25, 40 with 35, 30 with 45. Before strip-member-emails.yml
       has run it is lower: 14 people when 9 still carry an old email, 22 when one does. Pinned here with margin. */
    const PUBK = (i) => PUBROW(i, { specsDue: 1791300000000, specsDueBy: 'Dean Walsh' });
    const people = (n, mail) => { const o = {}; for (let i = 0; i < n; i++) o['uid-cap-' + i] = Object.assign({ name: 'Person ' + i, trade: 'plumb' }, i < mail ? { email: 'p' + i + '@example.com' } : {}); return o; };
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      await setDoc(doc(sdb, 'sites/livePrivCap'), house('livePrivCap', { phase: 'framing', subs: [PUBROW(1)], memberInfo: Object.assign(people(20, 0), MI2), t: 1 }));
      await setDoc(doc(sdb, 'sites/livePrivLeg'), house('livePrivLeg', { phase: 'framing', memberInfo: Object.assign(people(6, 6), MI2), t: 1 }));
    });
    await INV('2.582.0 capacity: the owner changes 40 crew rows and memberInfo (25 people) in one save', W(db.builder, 'livePrivCap',
      { subs: Array.from({ length: 40 }, (_, i) => PUBK(i)), memberInfo: { 'uid-cap-1': { name: 'Renamed 1', trade: 'plumb' } } }), true);
    await INV('2.582.0 capacity: a teammate saves 60 crew rows with the specs deadline (the most the rules take)', W(db.builder2, 'livePrivCap', { subs: Array.from({ length: 60 }, (_, i) => PUBK(i)) }), true);
    await INV('2.582.0 capacity: the owner changes memberInfo on a house of 60 people, no email', W(db.builder, 'livePrivCap',
      { memberInfo: Object.assign(people(55, 0), { 'uid-cap-0': { name: 'Renamed', trade: 'plumb' } }) }), true);
    await INV_LOGIC('2.582.0 capacity: ... and DENIED 61 people when memberInfo changes', W(db.builder, 'livePrivCap', { memberInfo: { 'uid-cap-60': { name: 'One more' } } }));
    await INV('2.582.0 capacity: before the strip, a house of 11 where 6 people still carry an old email: the owner renames one, all emails kept',
      W(db.builder, 'livePrivLeg', { memberInfo: { 'uid-cap-0': { name: 'Renamed' } } }), true);
    await INV_LOGIC('2.582.0 capacity: ... and that house DENIED a changed email on the 6th person', W(db.builder, 'livePrivLeg', { memberInfo: { 'uid-cap-5': { email: 'new@example.com' } } }));

    /* a new house: none of it from the start */
    const newH = (id, meta) => setDoc(doc(db.builder, 'sites/' + id), { mode: 'live', id, street: id, members: { [U.builder]: 'builder' }, memberUids: [U.builder],
      meta: Object.assign({ id, street: id, subs: [PUBROW(1, { specsDue: 1, specsDueBy: 'Dean Walsh' })] }, meta), updatedAt: 1 });
    await INV('2.582.0 a builder creates a house with public crew rows (specs deadline too)', newH('livePrivN1', {}), true);
    await INV_LOGIC_CREATE('2.582.0 a builder DENIED creating a house carrying crew time off', newH('livePrivN2', { avail: LEG.avail }));
    await INV_LOGIC_CREATE('2.582.0 a builder DENIED creating a house carrying the inbox token', newH('livePrivN3', { inboxToken: 'tok' }));
    await INV_LOGIC_CREATE('2.582.0 a builder DENIED creating a house whose crew row carries a phone', newH('livePrivN4', { subs: [PUBROW(1, { phone: '1' })] }));
    await INV_LOGIC_CREATE('2.582.0 a builder DENIED creating a house with an email in memberInfo', newH('livePrivN5', { memberInfo: { [U.builder]: { name: 'Dean', email: 'd@example.com' } } }));

    /* (4) crew time off: sites/{id}/crewoff/{id}, the crew's own */
    const T0 = Date.parse('2031-06-02T12:00:00');
    const off = (id, over) => ({ data: Object.assign({ id, subName: 'Clearwater Plumbing', trade: 'plumb', start: T0, end: T0 + 864e5, note: 'Larch job ran late', t: 1, byUid: U.sub }, over || {}),
      updatedAt: 1, updatedBy: 'dev_crew', updatedByUid: U.sub });
    const OFF = 'sites/livePriv/crewoff/';
    await INV('2.582.0 (4) crew writes its own time off (the app shape)', setDoc(doc(db.sub, OFF + 'av_c1'), off('av_c1')), true);
    await INV('2.582.0 (4) crew reads it back', getDoc(doc(db.sub, OFF + 'av_c1')), true);
    await INV('2.582.0 (4) crew listens to its own (data.byUid == its uid, the app listener)',
      getDocs(query(collection(db.sub, 'sites/livePriv/crewoff'), where('data.byUid', '==', U.sub))).then((r) => { if (r.size !== 1) throw new Error('saw ' + r.size); }), true);
    await INV('2.582.0 (4) owner reads it', getDoc(doc(db.builder, OFF + 'av_c1')), true);
    await INV('2.582.0 (4) teammate (builder without Money) reads every crew time off (the calendar listener)',
      getDocs(collection(db.builder2, 'sites/livePriv/crewoff')).then((r) => { if (r.size !== 1) throw new Error('saw ' + r.size); }), true);
    await INV('2.582.0 (4) homeowner DENIED reading it', getDoc(doc(db.client, OFF + 'av_c1')), false);
    await INV('2.582.0 (4) homeowner DENIED listing crew time off', getDocs(collection(db.client, 'sites/livePriv/crewoff')), false);
    await INV('2.582.0 (4) another crew on the house DENIED reading it', getDoc(doc(db.sub2, OFF + 'av_c1')), false);
    await INV('2.582.0 (4) another crew DENIED listing crew time off', getDocs(collection(db.sub2, 'sites/livePriv/crewoff')), false);
    await INV('2.582.0 (4) a stranger DENIED reading it', getDoc(doc(db.stranger, OFF + 'av_c1')), false);
    await INV_OFF('2.582.0 (4) another crew DENIED writing time off in the first crew\'s name and uid', setDoc(doc(db.sub2, OFF + 'av_x1'), off('av_x1')));
    await INV_OFF('2.582.0 (4) another crew DENIED its own uid with the first crew\'s name', setDoc(doc(db.sub2, OFF + 'av_x2'), off('av_x2', { byUid: U.sub2 })));
    await INV('2.582.0 (4) another crew writes its own (its stamped name and uid)', setDoc(doc(db.sub2, OFF + 'av_e1'),
      Object.assign(off('av_e1', { subName: 'Brightpath Electric', trade: 'elec', byUid: U.sub2 }), { updatedByUid: U.sub2 })), true);
    await INV_OFF('2.582.0 (4) another crew DENIED changing the first crew\'s entry', setDoc(doc(db.sub2, OFF + 'av_c1'), off('av_c1', { byUid: U.sub2, subName: 'Brightpath Electric' })));
    await INV_OFF('2.582.0 (4) another crew DENIED deleting it', deleteDoc(doc(db.sub2, OFF + 'av_c1')));
    await INV_OFF('2.582.0 (4) crew DENIED an entry carrying someone else\'s uid', setDoc(doc(db.sub, OFF + 'av_c2'), off('av_c2', { byUid: U.builder })));
    await INV_OFF('2.582.0 (4) crew DENIED an entry under another name', setDoc(doc(db.sub, OFF + 'av_c3'), off('av_c3', { subName: 'Dean Walsh' })));
    await INV_OFF('2.582.0 (4) crew DENIED an entry with another key (phone)', setDoc(doc(db.sub, OFF + 'av_c4'), off('av_c4', { phone: '(248) 555-0101' })));
    await INV_OFF('2.582.0 (4) crew DENIED an entry whose id is not the record\'s', setDoc(doc(db.sub, OFF + 'av_c5'), off('av_c9')));
    await INV_OFF('2.582.0 (4) crew DENIED handing its entry to another crew (byUid changed)', setDoc(doc(db.sub, OFF + 'av_c1'), off('av_c1', { byUid: U.sub2 })));
    await INV_OFF('2.582.0 (4) owner DENIED writing a crew\'s time off', setDoc(doc(db.builder, OFF + 'av_b1'), off('av_b1')));
    await INV_OFF('2.582.0 (4) owner DENIED changing a crew\'s time off', setDoc(doc(db.builder, OFF + 'av_c1'), off('av_c1', { note: 'changed' })));
    await INV_OFF('2.582.0 (4) teammate DENIED deleting a crew\'s time off', deleteDoc(doc(db.builder2, OFF + 'av_c1')));
    await INV_OFF('2.582.0 (4) homeowner DENIED writing crew time off', setDoc(doc(db.client, OFF + 'av_h1'), off('av_h1', { byUid: U.client, subName: 'Ana Ruiz' })));
    await INV('2.582.0 (4) crew moves its own dates', setDoc(doc(db.sub, OFF + 'av_c1'), off('av_c1', { start: T0 + 864e5, end: T0 + 2 * 864e5 })), true);
    await INV('2.582.0 (4) crew takes its own time off back (delete)', deleteDoc(doc(db.sub, OFF + 'av_c1')), true);
  }

  /* ══════════ Billing PR 1 (Dec 13 2026): billing rules, test-first ══════════
     Peter, Dec 13: homeowners can still approve and reply on a read-only house (the homeowner's writes the rules already
     allow: notes, selection, invoice and change order approvals and their proofs, e-sign consent, flags, the spec
     sign-off on the house, photos). Crews, builders and everything else stay locked.
     The server (not a phone) decides which houses are open. It writes bill = { org, open } on each house and keeps the
     company's billing state on billing/{orgId}; Stripe's private ids live on billingPrivate/{orgId} and the webhook's
     done-list on stripeEvents/{id}. A phone never sets, changes or removes bill. A house with bill.open false is
     read-only for the builders and crews on it: no house save, no record write, no new code, no upload (the homeowner
     keeps their own approvals and replies, above). Reads never stop, so a
     builder can still look and download. A house with no bill (every house today) stays exactly as it is. Denials are
     proven by rule logic (INV_LOGIC, INV_LOGIC_CREATE, INV_RULE, INV_A1, INV_OFF), never the 1,000-expression limit. */
  {
    const MIB = { [U.builder]: { name: 'Dean Walsh', rpRole: 'owner' }, [U.builder2]: { name: 'Pat PM', rpRole: 'pm' },
      [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } };
    const MEMB = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
    const CWB = 'crew:Clearwater Plumbing';
    const bhouse = (id, bill) => Object.assign({ mode: 'live', id, street: id, members: MEMB, memberUids: Object.keys(MEMB),
      meta: { phase: 'framing', org: 'orgBill', memberInfo: MIB, t: 1 }, updatedAt: 1 }, bill ? { bill } : {});
    const rowB = (data) => ({ data, updatedAt: 2, updatedBy: 'dev', updatedByUid: data.byUid || U.builder });
    const T0B = Date.parse('2031-06-02T12:00:00');
    const offB = (id) => ({ data: { id, subName: 'Clearwater Plumbing', trade: 'plumb', start: T0B, end: T0B + 864e5, note: 'off', t: 1, byUid: U.sub },
      updatedAt: 1, updatedBy: 'dev_crew', updatedByUid: U.sub });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      await setDoc(doc(sdb, 'orgs/orgBill'), { id: 'orgBill', owner: U.builder, members: { [U.builder]: 'builder', [U.builder2]: 'builder' } });
      await setDoc(doc(sdb, 'billing/orgBill'), { status: 'trialing', trialEnd: T0B, houses: { billOpen: true, billLocked: false } });
      await setDoc(doc(sdb, 'billingPrivate/orgBill'), { customer: 'cus_test', subscription: 'sub_test' });
      await setDoc(doc(sdb, 'stripeEvents/evt_test1'), { type: 'invoice.paid', at: 1 });
      await setDoc(doc(sdb, 'sites/billNone'), bhouse('billNone'));
      await setDoc(doc(sdb, 'sites/billOpen'), bhouse('billOpen', { org: 'orgBill', open: true }));
      await setDoc(doc(sdb, 'sites/billLocked'), bhouse('billLocked', { org: 'orgBill', open: false }));
      await setDoc(doc(sdb, 'sites/billNeedEmail'), bhouse('billNeedEmail', { org: 'orgBill', open: true, needEmail: true }));   /* Billing PR 2b */
      /* twin houses (open and read-only) with the homeowner's approval records, shaped as the older suites seed them */
      for (const [h, open] of [['billOpenM', true], ['billLockM', false]]) {
        await setDoc(doc(sdb, `sites/${h}`), bhouse(h, { org: 'orgBill', open }));
        await setDoc(doc(sdb, `sites/${h}/consent/${U.client}`), { byUid: U.client, at: 1, agreed: true, textV: 'v1' });
        await setDoc(doc(sdb, `sites/${h}/inv/inv_r1`), INV_DOC());
        await setDoc(doc(sdb, `sites/${h}/sel/k1`), selDoc());
        await setDoc(doc(sdb, `sites/${h}/selm/k1`), SELM_DOC({ selId: 'k1' }));
        await setDoc(doc(sdb, `sites/${h}/co/c1`), { data: { id: 'c1', title: 'Add a window', amountC: 500000, kind: 'change', status: 'sent', rev: 1, no: 1,
          sentBy: U.builder, sentAt: 1, sentName: 'Dean Walsh', sentRole: 'builder', verifiedRev: 1, verifiedTotal: 500000,
          verifiedSentence: 'This adds $5,000.00 to your contract.' }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, at: 1, appV: '2.470.0' });
      }
      await setDoc(doc(sdb, 'sites/billOpenSo'), Object.assign(soHouse(1), { bill: { org: 'orgBill', open: true } }));
      await setDoc(doc(sdb, 'sites/billLockSo'), Object.assign(soHouse(1), { bill: { org: 'orgBill', open: false } }));
      for (const h of ['billOpen', 'billLocked']) {
        await setDoc(doc(sdb, `sites/${h}/items/old1`), { data: { id: 'old1', cap: 'note', by: 'You', see: ['ho', CWB] }, updatedAt: 1, updatedBy: 'seed', updatedByUid: U.builder });
        await setDoc(doc(sdb, `sites/${h}/docs/d1`), { data: { id: 'd1', aud: 'team', name: 'Plans' }, updatedAt: 1, updatedBy: 'seed' });
        await setDoc(doc(sdb, `sites/${h}/crewoff/c1`), offB('c1'));
        /* read targets no write below touches, so a read line proves the read rule alone */
        await setDoc(doc(sdb, `sites/${h}/items/keep1`), { data: { id: 'keep1', cap: 'note', by: 'You', see: ['ho', CWB] }, updatedAt: 1, updatedBy: 'seed', updatedByUid: U.builder });
        await setDoc(doc(sdb, `sites/${h}/crewoff/keep1`), offB('keep1'));
      }
    });
    const SV = (d, id, root) => setDoc(doc(d, 'sites/' + id), Object.assign({ meta: { phase: 'drywall', t: 2 }, updatedAt: 2, updatedBy: 'devX' }, root || {}), { merge: true });
    const who4 = [['owner', db.builder], ['teammate', db.builder2], ['crew', db.sub], ['homeowner', db.client]];

    /* (1) a phone never sets, changes or removes bill */
    const newHouse = (id, extra) => setDoc(doc(db.builder, 'sites/' + id), Object.assign({ mode: 'live', id, street: id,
      members: { [U.builder]: 'builder' }, memberUids: [U.builder], meta: { org: 'orgBill', t: 1 }, updatedAt: 1, updatedBy: 'devB' }, extra || {}));
    await INV('billing (1) a builder still creates a house (no bill)', newHouse('billNew0'), true);
    await INV_LOGIC_CREATE('billing (1) a builder DENIED creating a house that says it is open', newHouse('billNew1', { bill: { org: 'orgBill', open: true } }));
    await INV_LOGIC_CREATE('billing (1) a builder DENIED creating a house carrying any bill', newHouse('billNew2', { bill: {} }));
    for (const [w, d] of who4) {
      await INV_LOGIC(`billing (1) ${w} DENIED adding bill to a house`, SV(d, 'billNone', { bill: { org: 'orgBill', open: true } }));
      await INV_LOGIC(`billing (1) ${w} DENIED opening a read-only house`, SV(d, 'billLocked', { bill: { org: 'orgBill', open: true } }));
    }
    for (const [w, d] of who4.slice(0, 2)) {
      await INV_LOGIC(`billing (1) ${w} DENIED removing bill from a house`, SV(d, 'billOpen', { bill: deleteField() }));
      await INV_LOGIC(`billing (1) ${w} DENIED moving a house to another company's bill`, SV(d, 'billOpen', { bill: { org: 'orgOther', open: true } }));
    }
    await INV('billing (1) owner still saves a house with no bill (every house today)', SV(db.builder, 'billNone'), true);
    await INV('billing (1) owner still saves an open house, bill left as it is', SV(db.builder, 'billOpen'), true);
    await INV('billing (1) teammate still saves an open house, bill left as it is', SV(db.builder2, 'billOpen'), true);

    /* (2) a read-only house: no house save, reads still work */
    await INV_LOGIC('billing (2) owner DENIED saving a read-only house', SV(db.builder, 'billLocked'));
    await INV_LOGIC('billing (2) teammate DENIED saving a read-only house', SV(db.builder2, 'billLocked'));
    for (const [w, d] of who4)
      await INV(`billing (2) ${w} still reads a read-only house`, getDoc(doc(d, 'sites/billLocked')), true);

    /* (3) records: writes refused on a read-only house, the same writes allowed on an open one and on one with no bill */
    for (const h of ['billOpen', 'billNone'])
      await INV(`billing (3) builder writes a note on ${h === 'billOpen' ? 'an open house' : 'a house with no bill'}`, setDoc(doc(db.builder, `sites/${h}/items/bn1`), rowB({ id: 'bn1', cap: 'x', by: 'You' })), true);
    await INV_RULE('billing (3) builder DENIED a new note on a read-only house', setDoc(doc(db.builder, 'sites/billLocked/items/bn1'), rowB({ id: 'bn1', cap: 'x', by: 'You' })));
    await INV_RULE('billing (3) builder DENIED editing a note on a read-only house', setDoc(doc(db.builder, 'sites/billLocked/items/old1'), rowB({ id: 'old1', cap: 'edited', by: 'You', see: ['ho', CWB] })));
    await INV_RULE('billing (3) builder DENIED deleting a note on a read-only house', deleteDoc(doc(db.builder, 'sites/billLocked/items/old1')));
    const crewLog = (id) => rowB({ date: id, text: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CWB] });
    await INV('billing (3) crew adds a daily log on an open house', setDoc(doc(db.sub, 'sites/billOpen/logs/d20261208'), crewLog('2026-12-08')), true);
    await INV_RULE('billing (3) crew DENIED a daily log on a read-only house', setDoc(doc(db.sub, 'sites/billLocked/logs/d20261208'), crewLog('2026-12-08')));
    const hoNote = (id) => rowB({ id, cap: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] });
    await INV('billing (3) homeowner adds a note on an open house', setDoc(doc(db.client, 'sites/billOpen/items/bh1'), hoNote('bh1')), true);
    await INV('billing (3) homeowner still adds a note (a reply) on a read-only house', setDoc(doc(db.client, 'sites/billLocked/items/bh1'), hoNote('bh1')), true);
    await INV('billing (3) homeowner still edits their own note on a read-only house', setDoc(doc(db.client, 'sites/billLocked/items/bh1'), hoNote('bh1')).then(() =>
      setDoc(doc(db.client, 'sites/billLocked/items/bh1'), Object.assign(hoNote('bh1'), { data: Object.assign(hoNote('bh1').data, { cap: 'edited' }) }))), true);
    /* homeowner approvals and replies: the same writes on an open house (proves the fixtures) and on a read-only one */
    for (const [h, so, where] of [['billOpenM', 'billOpenSo', 'an open house'], ['billLockM', 'billLockSo', 'a read-only house']]) {
      await INV(`billing (3) homeowner approves a selection (with its proof) on ${where}`, approveBatch(db.client, 'k1', { site: h }), true);
      await INV(`billing (3) homeowner approves an invoice on ${where}`, setDoc(doc(db.client, `sites/${h}/inv/inv_r1`), Object.assign({
        data: { status: 'approved', approvedAt: 1791130000000, approvedTotal: 18500, approvedBy: 'Ana Ruiz' }, updatedAt: 2, updatedBy: 'dev-client' }, A2S(U.client)), { merge: true }), true);
      await INV(`billing (3) homeowner approves a change order on ${where}`, setDoc(doc(db.client, `sites/${h}/co/c1`), Object.assign({
        data: { status: 'approved', decidedAt: serverTimestamp(), decidedBy: U.client, decidedRev: 1, decidedName: 'Ana Ruiz', decidedRole: 'client',
          sentence: 'This adds $5,000.00 to your contract.' }, updatedAt: 2, updatedBy: 'devH' },
        { byUid: U.client, at: serverTimestamp(), appV: '2.574.0', tappedAt: 1791400000000 }), { merge: true }), true);
      await INV(`billing (3) homeowner flags an invoice on ${where}`, setDoc(doc(db.client, `sites/${h}/flags/bf1`),
        { kind: 'flag', targetType: 'inv', targetId: 'inv_r1', note: 'The total looks wrong', byUid: U.client, at: serverTimestamp(), appV: '2.470.0' }), true);
      await INV(`billing (3) homeowner signs off a trade's specs on ${where}`, signPlumb(db.client, so, 1), true);
    }
    for (const [h, where] of [['billOpen', 'an open house'], ['billLocked', 'a read-only house']])
      await INV(`billing (3) homeowner gives e-sign consent on ${where}`, setDoc(doc(db.client, `sites/${h}/consent/${U.client}`),
        { byUid: U.client, at: serverTimestamp(), agreed: true, textV: 'esign-v1', appV: '2.470.0' }), true);
    /* the homeowner's exception is only their own writes: the house save they can't make on an open house stays refused */
    await INV_LOGIC('billing (3) homeowner still DENIED changing the street on a read-only house', SV(db.client, 'billLocked', { street: 'Elsewhere' }));
    for (const [w, d] of [['builder', db.builder], ['crew', db.sub], ['homeowner', db.client]])
      await INV(`billing (3) ${w} still reads a note on a read-only house`, getDoc(doc(d, 'sites/billLocked/items/keep1')), true);
    /* the A1 lines (documents) and crew time off have their own allow lines */
    const docRow = (id) => ({ data: { id, aud: 'team', name: 'Spec' }, updatedAt: 2, updatedBy: 'dev' });
    await INV('billing (3) builder adds a document on an open house', setDoc(doc(db.builder, 'sites/billOpen/docs/bd1'), docRow('bd1')), true);
    await INV_A1('billing (3) builder DENIED a document on a read-only house', setDoc(doc(db.builder, 'sites/billLocked/docs/bd1'), docRow('bd1')));
    await INV_A1('billing (3) builder DENIED deleting a document on a read-only house', deleteDoc(doc(db.builder, 'sites/billLocked/docs/d1')));
    await INV('billing (3) builder still reads a document on a read-only house', getDoc(doc(db.builder, 'sites/billLocked/docs/d1')), true);
    await INV('billing (3) crew blocks time off on an open house', setDoc(doc(db.sub, 'sites/billOpen/crewoff/bo1'), offB('bo1')), true);
    await INV_OFF('billing (3) crew DENIED blocking time off on a read-only house', setDoc(doc(db.sub, 'sites/billLocked/crewoff/bo1'), offB('bo1')));
    await INV_OFF('billing (3) crew DENIED taking time off back on a read-only house', deleteDoc(doc(db.sub, 'sites/billLocked/crewoff/c1')));
    await INV('billing (3) crew still reads its time off on a read-only house', getDoc(doc(db.sub, 'sites/billLocked/crewoff/keep1')), true);

    /* (4) no new invite codes for a read-only house */
    const bcode = (code, siteId) => ({ code, role: 'sub', siteId, subId: 's1', name: 'Clearwater Plumbing', trade: 'plumb', mode: 'live', createdBy: U.builder, t: 1 });
    await INV('billing (4) owner makes a crew code for an open house', setDoc(doc(db.builder, 'invites/BILLOK1'), bcode('BILLOK1', 'billOpen')), true);
    await INV('billing (4) owner DENIED a crew code for a read-only house', setDoc(doc(db.builder, 'invites/BILLNO1'), bcode('BILLNO1', 'billLocked')), false);
    /* Billing PR 2b (Dec 13): a free house that the server marked needEmail takes invite codes only from a confirmed email. */
    const vBuilder = testEnv.authenticatedContext(U.builder, { email: 'owner@example.com', email_verified: true }).firestore();
    const uvBuilder = testEnv.authenticatedContext(U.builder, { email: 'owner@example.com', email_verified: false }).firestore();
    await INV_RULE('billing (4b) owner with an unconfirmed email DENIED a crew code for a free house that needs one', setDoc(doc(uvBuilder, 'invites/BILLEM1'), bcode('BILLEM1', 'billNeedEmail')));
    await INV_RULE('billing (4b) owner with no email claim DENIED a crew code for a free house that needs one', setDoc(doc(db.builder, 'invites/BILLEM2'), bcode('BILLEM2', 'billNeedEmail')));
    await INV('billing (4b) owner with a confirmed email makes a crew code for a free house that needs one', setDoc(doc(vBuilder, 'invites/BILLEM3'), bcode('BILLEM3', 'billNeedEmail')), true);
    await INV('billing (4b) owner with an unconfirmed email still makes a crew code for an ordinary open house', setDoc(doc(uvBuilder, 'invites/BILLEM4'), bcode('BILLEM4', 'billOpen')), true);

    /* (5) billing/{orgId}: the company's builders read it; nobody writes it from a phone. The private and webhook
       collections are never read or written from a phone. */
    await INV('billing (5) owner reads the company billing state', getDoc(doc(db.builder, 'billing/orgBill')), true);
    await INV('billing (5) teammate reads the company billing state', getDoc(doc(db.builder2, 'billing/orgBill')), true);
    for (const [w, d] of [['crew', db.sub], ['homeowner', db.client], ['stranger', db.stranger], ['another builder', db.otherBuilder], ['unauth', db.unauth]])
      await INV(`billing (5) ${w} DENIED reading the company billing state`, getDoc(doc(d, 'billing/orgBill')), false);
    await INV('billing (5) owner DENIED changing the billing state', setDoc(doc(db.builder, 'billing/orgBill'), { status: 'active' }, { merge: true }), false);
    await INV('billing (5) owner DENIED creating billing state for a company', setDoc(doc(db.builder, 'billing/orgNewBill'), { status: 'active' }), false);
    await INV('billing (5) owner DENIED deleting the billing state', deleteDoc(doc(db.builder, 'billing/orgBill')), false);
    await INV('billing (5) owner DENIED listing billing states', getDocs(collection(db.builder, 'billing')), false);
    await INV('billing (5) owner DENIED reading the private Stripe ids', getDoc(doc(db.builder, 'billingPrivate/orgBill')), false);
    await INV('billing (5) owner DENIED writing the private Stripe ids', setDoc(doc(db.builder, 'billingPrivate/orgBill'), { customer: 'cus_x' }), false);
    await INV('billing (5) owner DENIED reading the webhook done-list', getDoc(doc(db.builder, 'stripeEvents/evt_test1')), false);
    await INV('billing (5) owner DENIED writing the webhook done-list', setDoc(doc(db.builder, 'stripeEvents/evt_fake'), { type: 'invoice.paid' }), false);

    /* (6) uploads refused on a read-only house; downloads still work */
    if (HAS_ST) {
      const pngB = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0]);
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await uploadBytes(ref(ctx.storage(), 'live/sites/billLocked/photos/seed1'), pngB, { contentType: 'image/png', customMetadata: { uploader: U.builder } });
        await uploadBytes(ref(ctx.storage(), 'live/sites/billLocked/photos/keep1'), pngB, { contentType: 'image/png', customMetadata: { uploader: U.builder } });
      });
      await INV('billing (6) builder uploads a photo to an open house', uploadBytes(ref(st.builder, 'live/sites/billOpen/photos/bu1'), pngB, { contentType: 'image/png' }), true);
      await INV('billing (6) builder uploads a photo to a house with no bill', uploadBytes(ref(st.builder, 'live/sites/billNone/photos/bu1'), pngB, { contentType: 'image/png' }), true);
      await INV('billing (6) builder DENIED uploading a photo to a read-only house', uploadBytes(ref(st.builder, 'live/sites/billLocked/photos/bu1'), pngB, { contentType: 'image/png' }), false);
      await INV('billing (6) homeowner still uploads a photo (with a reply) to a read-only house', uploadBytes(ref(st.client, 'live/sites/billLocked/photos/bu3'), pngB, { contentType: 'image/png' }), true);
      await INV('billing (6) crew DENIED uploading a photo to a read-only house', uploadBytes(ref(st.sub, 'live/sites/billLocked/photos/bu2'), pngB, { contentType: 'image/png' }), false);
      await INV('billing (6) builder DENIED deleting its own photo on a read-only house', deleteObject(ref(st.builder, 'live/sites/billLocked/photos/seed1')), false);
      for (const [w, s] of [['builder', st.builder], ['homeowner', st.client]])
        await INV(`billing (6) ${w} still downloads a photo from a read-only house`, getBytes(ref(s, 'live/sites/billLocked/photos/keep1')), true);
    }

    /* (7) MB6 (launch audit, money and billing, 2026-12-16; Peter's decision 12/19): on a read-only house a builder with
       money still closes out the books. They record a payment (on an invoice or on its own), void a payment, void an
       invoice, and free the selection and payment stage that a voided invoice had billed. Nothing else: no new invoice, no
       new charge or credit, no edit, and a teammate without money, a crew and a homeowner get nothing new. History stays
       add-only and in whole cents. Each step runs on twin houses: the open one proves the fixture, the read-only one is
       the change. */
    const B7 = (data) => Object.assign({ data, updatedAt: 7, updatedBy: 'devB' }, A2S(U.builder));
    const inv7 = (over) => Object.assign({ id: 'inv_s1', no: 'INV-007', title: 'Framing draw', due: '',
      items: [{ label: 'Framing draw', amount: 18500, amountC: 1850000 }], total: 18500, totalC: 1850000,
      status: 'sent', t: 1791000000000, sentBy: 'Dean Walsh', payments: [] }, over || {});
    const void7 = (over) => inv7(Object.assign({ id: 'inv_v1', no: 'INV-008', title: 'Selections', items: [{ label: 'Tile', amount: 850, amountC: 85000 }],
      total: 850, totalC: 85000 }, over || {}));
    const draft7 = (over) => Object.assign({ id: 'inv_d1', title: 'Next draw', items: [], total: 0, status: 'draft' }, over || {});
    const stage7 = (over) => Object.assign({ id: 'dr_b', order: 1, title: 'Framing', amountC: 85000, note: '', status: 'billed',
      invoiceId: 'inv_v1', billedAt: 1 }, over || {});
    const selm7 = (over) => Object.assign({ selId: 'k1', price: 850, allowance: 1200, unusedC: 56000, invoicedIn: 'inv_v1' }, over || {});
    const loose7 = (over) => Object.assign({ id: 'pm_l1', label: 'Deposit', amount: 2000, amountC: 200000, date: '2031-06-03' }, over || {});
    const P1 = { id: 'pm_1', amount: 5000, amountC: 500000, date: '2031-06-03', note: 'Check 1042' };
    const P2 = { id: 'pm_2', amount: 13500, amountC: 1350000, date: '2031-06-04', note: '' };
    const P2v = Object.assign({}, P2, { voidedAt: 8, voidReason: 'Check bounced', voidedBy: 'Dean Walsh' });
    const H7 = [['billOpenP', 'an open house'], ['billLockP', 'a read-only house']];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      for (const [h] of H7) {
        await setDoc(doc(sdb, `sites/${h}`), bhouse(h, { org: 'orgBill', open: h === 'billOpenP' }));
        const seed7 = (path, data) => setDoc(doc(sdb, `sites/${h}/${path}`), { data, updatedAt: 1, updatedBy: 'seed', byUid: U.builder, at: 1, appV: A2V });
        await seed7('inv/inv_s1', inv7());
        await seed7('inv/inv_v1', void7());
        await seed7('inv/inv_d1', draft7());
        await seed7('inv/inv_d2', draft7({ id: 'inv_d2' }));
        await seed7('selm/k1', selm7());
        await seed7('selm/k2', selm7({ selId: 'k2', invoicedIn: null }));
        await seed7('draws/dr_b', stage7());
        await seed7('draws/dr_o', stage7({ id: 'dr_o', order: 2, title: 'Drywall', amountC: 120000, status: 'open', invoiceId: null, billedAt: null }));
      }
    });
    const W7 = (d, h, path, data, merge) => setDoc(doc(d, `sites/${h}/${path}`), B7(data), merge ? { merge: true } : undefined);
    for (const [h, where] of H7) {
      /* allowed on both: the close-out */
      await INV(`MB6 (7) owner records a payment on a sent invoice on ${where}`, W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1] })), true);
      await INV(`MB6 (7) owner records the payment that pays it in full on ${where}`,
        W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1, P2], status: 'paid', paidAt: 7 })), true);
      await INV(`MB6 (7) owner voids a payment with a reason, and the invoice reopens, on ${where}`,
        W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1, P2v], status: 'sent', paidAt: null })), true);
      await INV(`MB6 (7) owner records a payment on its own (Record a payment) on ${where}`, W7(db.builder, h, 'pmts/pm_l1', loose7()), true);
      await INV(`MB6 (7) the sync sends the same payment again on ${where}`, W7(db.builder, h, 'pmts/pm_l1', loose7(), true), true);
      await INV(`MB6 (7) owner voids that payment with a reason on ${where}`,
        W7(db.builder, h, 'pmts/pm_l1', loose7({ voidedAt: 9, voidReason: 'Entered twice', voidedBy: 'Dean Walsh' }), true), true);
      await INV(`MB6 (7) owner voids a sent invoice with a reason on ${where}`,
        W7(db.builder, h, 'inv/inv_v1', void7({ status: 'void', voidedAt: 9, voidReason: 'Billed twice' })), true);
      await INV(`MB6 (7) owner frees the selection the voided invoice billed on ${where}`, W7(db.builder, h, 'selm/k1', selm7({ invoicedIn: null })), true);
      await INV(`MB6 (7) owner frees the payment stage the voided invoice billed on ${where}`,
        W7(db.builder, h, 'draws/dr_b', stage7({ status: 'open', invoiceId: null, billedAt: null, hist: [{ t: 9, by: 'Dean Walsh', what: 'Freed: INV-008 voided' }] })), true);
      /* never allowed, open or read-only: history stays add-only */
      await INV_RULE(`MB6 (7) changing a recorded payment's amount DENIED on ${where}`,
        W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [Object.assign({}, P1, { amount: 1, amountC: 100 }), P2v] })));
      await INV_RULE(`MB6 (7) dropping a recorded payment DENIED on ${where}`, W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1] })));
      await INV_RULE(`MB6 (7) voiding a payment with no reason DENIED on ${where}`,
        W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [Object.assign({}, P1, { voidedAt: 10 }), P2v] })));
      await INV_RULE(`MB6 (7) taking back the void on a payment DENIED on ${where}`, W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1, P2] })));
      await INV_RULE(`MB6 (7) taking back the void on an invoice DENIED on ${where}`, W7(db.builder, h, 'inv/inv_v1', void7()));
      await INV_RULE(`MB6 (7) changing a payment on its own DENIED on ${where}`,
        W7(db.builder, h, 'pmts/pm_l1', loose7({ amount: 20, amountC: 2000, voidedAt: 9, voidReason: 'Entered twice', voidedBy: 'Dean Walsh' })));
      await INV_RULE(`MB6 (7) deleting a payment DENIED on ${where}`, deleteDoc(doc(db.builder, `sites/${h}/pmts/pm_l1`)));
      for (const [w, d, uid] of [['teammate without money', db.builder2, U.builder2], ['crew', db.sub, U.sub], ['homeowner', db.client, U.client]]) {
        const stamp = Object.assign({ updatedAt: 7, updatedBy: 'devX' }, A2S(uid));
        await INV_RULE(`MB6 (7) ${w} DENIED recording a payment on ${where}`, setDoc(doc(d, `sites/${h}/pmts/pm_x`), Object.assign({ data: loose7({ id: 'pm_x' }) }, stamp)));
        await INV_RULE(`MB6 (7) ${w} DENIED recording a payment on an invoice on ${where}`,
          setDoc(doc(d, `sites/${h}/inv/inv_s1`), Object.assign({ data: inv7({ payments: [P1, P2v, { id: 'pm_x', amount: 1, amountC: 100, date: '2031-06-05', note: '' }] }) }, stamp)));
      }
      await INV_RULE(`MB6 (7) a payment with no person or server time on it DENIED on ${where}`,
        setDoc(doc(db.builder, `sites/${h}/pmts/pm_ns`), { data: loose7({ id: 'pm_ns' }), updatedAt: 7, updatedBy: 'devB' }));
    }
    /* the rest stays locked on a read-only house; each write is first shown allowed on the open twin */
    const lock7 = async (what, run) => {
      await INV(`MB6 (7) owner ${what} on an open house`, run('billOpenP'), true);
      await INV_RULE(`MB6 (7) owner DENIED: ${what} on a read-only house`, run('billLockP'));
    };
    await lock7('starts a new invoice', (h) => W7(db.builder, h, 'inv/inv_n1', draft7({ id: 'inv_n1' })));
    await lock7('edits a draft invoice', (h) => W7(db.builder, h, 'inv/inv_d1', draft7({ title: 'Renamed draw' })));
    await lock7('deletes a draft invoice', (h) => deleteDoc(doc(db.builder, `sites/${h}/inv/inv_d2`)));
    await lock7('adds a credit to a sent invoice', (h) => W7(db.builder, h, 'inv/inv_s1', inv7({ payments: [P1, P2v],
      items: [{ label: 'Framing draw', amount: 18500, amountC: 1850000 }, { label: 'Credit', amount: -500, amountC: -50000, adj: true }], total: 18000, totalC: 1800000 })));
    await lock7('changes another field (a note) on a voided invoice', (h) => W7(db.builder, h, 'inv/inv_v1',
      void7({ status: 'void', voidedAt: 9, voidReason: 'Billed twice', msg: 'Call me' })));
    await lock7('changes a selection price', (h) => W7(db.builder, h, 'selm/k2', selm7({ selId: 'k2', invoicedIn: null, price: 900 })));
    await lock7('puts a free selection on an invoice', (h) => W7(db.builder, h, 'selm/k1', selm7({ invoicedIn: 'inv_s1' })));
    await lock7('changes the amount of an open payment stage', (h) => W7(db.builder, h, 'draws/dr_o',
      stage7({ id: 'dr_o', order: 2, title: 'Drywall', amountC: 130000, status: 'open', invoiceId: null, billedAt: null })));
    await lock7('bills an open payment stage', (h) => W7(db.builder, h, 'draws/dr_o',
      stage7({ id: 'dr_o', order: 2, title: 'Drywall', amountC: 130000, status: 'billed', invoiceId: 'inv_s1', billedAt: 11 })));
    await lock7('adds a payment stage', (h) => W7(db.builder, h, 'draws/dr_n',
      stage7({ id: 'dr_n', order: 3, title: 'Trim', amountC: 50000, status: 'open', invoiceId: null, billedAt: null })));

    /* (8) MB6: heavy money saves fit Firestore's 1,000-expression limit. One write is checked against every allow line
       together, and the open-house invoice check was so close to that limit that on a billed house (bill on the house
       doc) voiding any payment after the first was refused by the limit, not by a rule: that is what failed #340 and
       #341. A sent invoice may hold 20 payments, so the heaviest saves at 20 are proven here, by a teammate whose money
       comes from a gate (moneyOk walks every gate for them) on twin houses. A refusal by the limit fails INV. */
    const MIB8 = Object.assign({}, MIB, { [U.builder2]: { name: 'Pat PM', rpRole: 'pm', gates: { moneyCo: true } } });
    const H8 = [['billOpenM', 'an open house'], ['billLockM', 'a read-only house']];
    const P8 = Array.from({ length: 20 }, (_, i) => ({ id: 'pm_h' + i, amount: 10, amountC: 1000, date: '2031-06-05', note: 'Check ' + (2000 + i) }));
    const void8 = (p) => Object.assign({}, p, { voidedAt: 9, voidReason: 'Check bounced', voidedBy: 'Pat PM' });
    const ok8 = { status: 'approved', approvedAt: 1791300000000, approvedTotal: 18500, approvedBy: 'Ana Ruiz' };
    const seed8 = (h, data) => testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `sites/${h}/inv/inv_h1`),
      { data, updatedAt: 1, updatedBy: 'seed', byUid: U.builder, at: 1, appV: A2V }));
    const W8 = (h, data) => setDoc(doc(db.builder2, `sites/${h}/inv/inv_h1`), Object.assign({ data, updatedAt: 7, updatedBy: 'devB2' }, A2S(U.builder2)));
    const inv8 = (over) => inv7(Object.assign({ id: 'inv_h1', no: 'INV-009' }, over));
    const credit8 = { items: [{ label: 'Framing draw', amount: 18500, amountC: 1850000 }, { label: 'Credit', amount: -500, amountC: -50000, adj: true }],
      total: 18000, totalC: 1800000 };
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      for (const [h] of H8) {
        const hd = bhouse(h, { org: 'orgBill', open: h === 'billOpenM' });
        hd.meta = Object.assign({}, hd.meta, { memberInfo: MIB8 });
        await setDoc(doc(ctx.firestore(), `sites/${h}`), hd);
      }
    });
    for (const [h, where] of H8) {
      await seed8(h, inv8({ payments: [P1, P2], status: 'paid', paidAt: 7 }));
      await INV(`MB6 (8) teammate with money voids the second of two payments, and the paid invoice reopens, on ${where}`,
        W8(h, inv8({ payments: [P1, P2v], status: 'sent', paidAt: null })), true);
      await seed8(h, inv8(Object.assign({}, ok8, { payments: P8.slice(0, 19) })));
      await INV(`MB6 (8) teammate with money records the 20th payment on an approved invoice on ${where}`,
        W8(h, inv8(Object.assign({}, ok8, { payments: P8 }))), true);
      await INV(`MB6 (8) teammate with money voids the 20th payment on ${where}`,
        W8(h, inv8(Object.assign({}, ok8, { payments: P8.slice(0, 19).concat([void8(P8[19])]) }))), true);
      await INV(`MB6 (8) teammate with money voids the 5th payment of 20 on ${where}`,
        W8(h, inv8(Object.assign({}, ok8, { payments: P8.slice(0, 4).concat([void8(P8[4])], P8.slice(5, 19), [void8(P8[19])]) }))), true);
      await INV_RULE(`MB6 (8) a 21st payment DENIED on ${where}`,
        W8(h, inv8(Object.assign({}, ok8, { payments: P8.slice(0, 4).concat([void8(P8[4])], P8.slice(5, 19), [void8(P8[19])],
          [{ id: 'pm_h20', amount: 10, amountC: 1000, date: '2031-06-06', note: '' }]) }))));
    }
    /* An offline phone can send a void and a credit in one save. On the open house it goes through (10 payments, the void
       in the slowest slot); on the read-only house the credit is still refused, by the rule. */
    const ten8 = P8.slice(0, 10);
    await seed8('billOpenM', inv8(Object.assign({}, ok8, { payments: ten8 })));
    await INV('MB6 (8) teammate with money voids the 10th payment and adds a credit in one save on an open house',
      W8('billOpenM', inv8(Object.assign({}, ok8, credit8, { payments: ten8.slice(0, 9).concat([void8(ten8[9])]) }))), true);
    await seed8('billLockM', inv8(Object.assign({}, ok8, { payments: ten8 })));
    await INV_RULE('MB6 (8) teammate with money DENIED: voids the 10th payment and adds a credit in one save on a read-only house',
      W8('billLockM', inv8(Object.assign({}, ok8, credit8, { payments: ten8.slice(0, 9).concat([void8(ten8[9])]) }))));
  }

  /* ══════════ #458 (punch list PR 2 of 3, Peter 12/22/2026) ══════════
     A trade marks an item finished; only the builder checks and closes it. A signed-in crew does it on the item, a crew
     with no login through its packet link (punchDone, append-only, with an optional proof photo in Storage). The
     homeowner's copy (itemho) carries none of the rework. Lines marked [gap today] behaved the wrong way before. */
  {
    const CW = 'crew:Clearwater Plumbing', BE = 'crew:Brightpath Electric', T0 = 1798000000000;
    const { hoItemRow } = require('./functions/lib/homeownerItems');
    const must = (ok, why) => { if (!ok) throw new Error(why); };
    const snapOf = (it) => ({ cap: it.cap, area: it.area, crew: it.crew, status: 'open', issue: true, share: !!it.share, photoId: it.photoId || null });
    const line = (by, what, n) => ({ t: T0 + n, by, changes: [what] });
    const punchItem = (id, over) => Object.assign({ id, cap: 'Caulk the tub ' + id, area: 'Primary Bath', crew: 'Plumbing', issue: true, status: 'open',
      fieldKind: 'punch', by: 'Dean Walsh', t: T0, share: true, doneWhen: 'No gaps at the tile', photoId: 'phA', photos: ['phA', 'phB', 'phC'],
      blocksFinal: true, see: [CW, 'ho'], edits: [line('Dean Walsh', 'Opened', 1)] }, over || {});
    const back = { state: 'back', at: T0 + 5, by: 'Dean Walsh', note: 'Caulk line is wavy', photos: [], left: [{ text: 'Wipe the tile', done: false }] };
    const ITEMS = {
      701: punchItem(701), 702: punchItem(702, { punch: back, edits: [line('Dean Walsh', 'Opened', 1), line('Dean Walsh', 'Sent back: Caulk line is wavy', 2)] }),
      703: punchItem(703, { see: [BE], crew: 'Electrical', share: false }), 704: punchItem(704, { status: 'done', verified: { at: T0 + 9, by: 'Dean Walsh' } }),
      705: punchItem(705, { issue: false }), 706: punchItem(706, { edits: Array.from({ length: 40 }, (_, i) => line('Dean Walsh', 'Change ' + i, i)) }),
      707: punchItem(707, { photos: null, photoId: null, edits: null }), 708: punchItem(708, { deletedAt: T0 + 9 }), 709: punchItem(709),
      710: punchItem(710, { photoUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media', fileUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/b?alt=media',
        punch: Object.assign({}, back, { photos: ['w1', 'w2', 'w3'] }), edits: Array.from({ length: 40 }, (_, i) => line('Dean Walsh', 'Change ' + i, i)) }),
      711: punchItem(711, { by: 'Clearwater Plumbing', byUid: U.sub }),
    };
    const PTOK = 'pk458a', in30 = Date.now() + 30 * 864e5;
    const ctxRow = (id, over) => Object.assign({ id: String(id), room: 'Primary Bath', text: 'Caulk the tub', doneWhen: 'No gaps at the tile', state: '', sentBackNote: '' }, over || {});
    const pkt = (over) => Object.assign({ createdBy: U.builder, siteId: 'livePunch', expires: in30, resp: null, q: [], sub: 'Clearwater Plumbing', site: '12 Elm',
      ctx: { phase: 'Finish', punch: [ctxRow(701), ctxRow(702, { state: 'back', sentBackNote: 'Caulk line is wavy' })] } }, over || {});
    const done = (itemId, over) => Object.assign({ itemId: String(itemId), t: T0 + 100, note: 'All caulked' }, over || {});
    const forty = Array.from({ length: 40 }, (_, i) => ctxRow(800 + i, { text: 'Touch up paint on wall ' + i, state: ['', 'ready', 'back', 'partial'][i % 4] }));
    const many = (n) => Array.from({ length: n }, (_, i) => done(800 + (i % 40), { t: T0 + i }));
    const MEM = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.sub2]: 'sub', [U.client]: 'client' };
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      for (const [h, extra] of [['livePunch', {}], ['punchLocked', { bill: { org: 'o1', open: false } }]]) {
        await setDoc(doc(sdb, `sites/${h}`), Object.assign({ mode: 'live', street: '12 Elm', members: MEM, memberUids: Object.keys(MEM),
          meta: { memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' },
            [U.sub2]: { name: 'Brightpath Electric', trade: 'elec' }, [U.client]: { name: 'Ana Ruiz' } } } }, extra));
        for (const [id, it] of Object.entries(ITEMS)) await setDoc(doc(sdb, `sites/${h}/items/${id}`), { data: it, updatedAt: 1, updatedBy: 'seed', updatedByUid: U.builder });
      }
      for (const id of [701, 702, 704]) await setDoc(doc(sdb, `sites/livePunch/itemho/${id}`), { data: hoItemRow(ITEMS[id]) });
      const P = { [PTOK]: pkt(), pk458none: pkt({ ctx: { phase: 'Finish' } }), pk458dead: pkt({ expires: Date.now() - 1000 }), pk458rev: pkt({ revoked: true }),
        pk458del: pkt({ siteDeleted: true }), pk458big: pkt({ ctx: { punch: forty }, punchDone: many(198) }), pk458lock: pkt({ siteId: 'punchLocked' }) };
      for (const [k, v] of Object.entries(P)) await setDoc(doc(sdb, `packets/${k}`), v);
    });

    /* (1) a signed-in crew says a builder's item is finished. The write is the punch map, one history line and the save stamp. */
    const finish = (uid, by, id, o) => { o = o || {}; const it = ITEMS[id];
      const data = Object.assign({ punch: Object.assign({ state: 'ready', at: T0 + 50, by, note: 'Recaulked it', photos: ['phDone1'] }, o.punch || {}) }, o.data || {});
      if (o.edits !== null) data.edits = o.edits || (it.edits || []).concat([Object.assign(line(by, 'Trade says finished', 50), { snap: snapOf(it) })]);
      return [`sites/${o.site || 'livePunch'}/items/${id}`, Object.assign({ data, updatedAt: 2, updatedBy: 'dev-crew', updatedByUid: uid }, o.outer || {})]; };
    const crewSays = (id, o) => { const [p, d] = finish(U.sub, 'Clearwater Plumbing', id, o); return setDoc(doc(db.sub, p), d, { merge: true }); };
    const hoNo = (id, o) => { const [p, d] = finish(U.client, 'Ana Ruiz', id, o); return setDoc(doc(db.client, p), d, { merge: true }); };
    const NO = (n, p) => INV_LOGIC('#458 (1) ' + n, p);
    await NO('crew DENIED closing the builder\'s item (status done)', crewSays(701, { data: { status: 'done' } }));
    await NO('crew DENIED stamping the builder\'s check (verified)', crewSays(701, { data: { verified: { at: T0, by: 'Dean Walsh' } } }));
    await NO('crew DENIED changing the item\'s words along with it', crewSays(701, { data: { cap: 'Something else' } }));
    await NO('crew DENIED turning Blocks final off along with it', crewSays(701, { data: { blocksFinal: false } }));
    await NO('crew DENIED any state but finished', crewSays(701, { punch: { state: 'partial' } }));
    await NO('crew DENIED clearing the state', crewSays(702, { punch: { state: '' } }));
    await NO('crew DENIED finishing under another name', crewSays(701, { punch: { by: 'Dean Walsh' } }));
    await NO('crew DENIED a note over 500 letters', crewSays(701, { punch: { note: 'x'.repeat(501) } }));
    await NO('crew DENIED a note that is not text', crewSays(701, { punch: { note: { a: 1 } } }));
    await NO('crew DENIED a fourth photo', crewSays(701, { punch: { photos: ['a', 'b', 'c', 'd'] } }));
    await NO('crew DENIED a photo id that carries script', crewSays(701, { punch: { photos: ['x" onerror="window.__y=1'] } }));
    await NO('crew DENIED an extra field in the submission', crewSays(701, { punch: { closed: true } }));
    await NO('crew DENIED checking off the builder\'s leftovers', crewSays(702, { punch: { left: [{ text: 'Wipe the tile', done: true }] } }));
    await NO('crew DENIED dropping the history (the send-back line)', crewSays(702, { edits: [line('Clearwater Plumbing', 'Trade says finished', 50)] }));
    await NO('crew DENIED rewriting a history line', crewSays(702, { edits: [ITEMS[702].edits[0], line('Dean Walsh', 'Looks great', 2), line('Clearwater Plumbing', 'Trade says finished', 50)] }));
    await NO('crew DENIED a history line in the builder\'s name', crewSays(701, { edits: ITEMS[701].edits.concat([line('Dean Walsh', 'Checked and closed', 50)]) }));
    await NO('crew DENIED a history line whose saved copy is not the item (Restore would bring it back)',
      crewSays(701, { edits: ITEMS[701].edits.concat([Object.assign(line('Clearwater Plumbing', 'Trade says finished', 50), { snap: Object.assign(snapOf(ITEMS[701]), { cap: 'Not the item' }) })]) }));
    await NO('crew DENIED two history lines at once', crewSays(701, { edits: ITEMS[701].edits.concat([line('Clearwater Plumbing', 'a', 50), line('Clearwater Plumbing', 'b', 51)]) }));
    await NO('crew DENIED a save stamped as someone else', crewSays(701, { outer: { updatedByUid: U.builder } }));
    await NO('crew DENIED an item for another trade', crewSays(703));
    await NO('crew DENIED an item the builder already closed', crewSays(704));
    await NO('crew DENIED a note that is not an open item', crewSays(705));
    await NO('crew DENIED an item in Recently deleted', crewSays(708));
    await NO('crew DENIED on a read-only house', crewSays(701, { site: 'punchLocked' }));
    await NO('homeowner DENIED saying an item is finished', hoNo(701));
    await INV('#458 (1) crew says a builder-created item is finished, note and photo [gap today]', crewSays(701), true);
    await INV('#458 (1) ... and it is still open, with nothing checked', getDoc(doc(db.builder, 'sites/livePunch/items/701')).then((s) => { const d = s.data().data;
      must(d.status === 'open' && !d.verified && d.punch.state === 'ready' && d.punch.note === 'Recaulked it' && d.cap === ITEMS[701].cap && d.edits.length === 2, JSON.stringify(d)); }), true);
    await INV('#458 (1) crew finishes an item that was sent back; the send-back stays in the history [gap today]', crewSays(702), true);
    await INV('#458 (1) crew finishes with no note, no photo and no history line [gap today]', crewSays(709, { punch: { note: '', photos: [] }, edits: null }), true);
    await INV('#458 (1) crew finishes an item with no history or photos yet, the app\'s full punch map [gap today]', crewSays(707, { punch: { left: [] } }), true);
    await INV('#458 (1) crew finishes an item whose history is full (the app keeps the last 40) [gap today]',
      crewSays(706, { edits: ITEMS[706].edits.slice(1).concat([line('Clearwater Plumbing', 'Trade says finished', 50)]) }), true);
    await INV('#458 (1) crew finishes the heaviest item: every photo and file field, a full history, 3 proof photos, a 500-letter note [gap today]',
      crewSays(710, { punch: { note: 'x'.repeat(500), photos: ['d1', 'd2', 'd3'], left: back.left },
        edits: ITEMS[710].edits.slice(1).concat([Object.assign(line('Clearwater Plumbing', 'Trade says finished', 50), { snap: snapOf(ITEMS[710]) })]) }), true);
    await INV('#458 (1) the builder checks and closes it', setDoc(doc(db.builder, 'sites/livePunch/items/701'),
      { data: { status: 'done', verified: { at: T0 + 60, by: 'Dean Walsh' }, punch: { state: '' } }, updatedAt: 3, updatedBy: 'dev-b', updatedByUid: U.builder }, { merge: true }), true);
    await NO('crew DENIED reopening what the builder closed', setDoc(doc(db.sub, 'sites/livePunch/items/701'), { data: { status: 'open' }, updatedByUid: U.sub }, { merge: true }));
    await NO('crew DENIED stamping the builder\'s check on its own note [gap today]', setDoc(doc(db.sub, 'sites/livePunch/items/711'), { data: { verified: { at: T0, by: 'Dean Walsh' } }, updatedByUid: U.sub }, { merge: true }));

    /* (2) photos[]: up to 3 photo ids on a crew's or homeowner's own note, and every phone that may read the item gets them */
    const own = (id, over) => ({ data: Object.assign({ id, cap: 'x', by: 'Clearwater Plumbing', byUid: U.sub, see: [CW] }, over), updatedAt: 1, updatedBy: 'dev-crew' });
    await INV('#458 (2) crew adds a note with 3 photos', setDoc(doc(db.sub, 'sites/livePunch/items/ph1'), own('ph1', { photoId: 'p1', photos: ['p1', 'p2', 'p3'] })), true);
    await INV_RULE('#458 (2) crew DENIED a note with 4 photos [gap today]', setDoc(doc(db.sub, 'sites/livePunch/items/ph2'), own('ph2', { photos: ['p1', 'p2', 'p3', 'p4'] })));
    await INV_RULE('#458 (2) crew DENIED a photo id that carries script [gap today]', setDoc(doc(db.sub, 'sites/livePunch/items/ph3'), own('ph3', { photos: ['p1', '1);window.__x=1;//'] })));
    await INV_RULE('#458 (2) crew DENIED photos that are not a list [gap today]', setDoc(doc(db.sub, 'sites/livePunch/items/ph4'), own('ph4', { photos: 'p1' })));
    await INV_RULE('#458 (2) crew DENIED a new note already checked by the builder [gap today]', setDoc(doc(db.sub, 'sites/livePunch/items/ph5'), own('ph5', { issue: true, status: 'done', verified: { at: 1, by: 'Dean Walsh' } })));
    await INV('#458 (2) the crew\'s phone gets all 3 photo ids of the builder\'s item', getDoc(doc(db.sub, 'sites/livePunch/items/702')).then((s) => must(s.data().data.photos.length === 3, 'photos')), true);

    /* (3) the packet link: ctx.punch is the builder's list, punchDone only ever grows, one entry at a time, by the link */
    const put = (d, v, tok) => updateDoc(doc(d, 'packets/' + (tok || PTOK)), v);
    const G = (n, p) => INV_RULE('#458 (3) guest DENIED ' + n, p);
    await G('an item that is not on this packet', put(db.unauth, { punchDone: [done(999)] }));
    await G('an item with no id', put(db.unauth, { punchDone: [{ t: T0, note: 'x' }] }));
    await G('an empty item id', put(db.unauth, { punchDone: [done('')] }));
    await G('a note over 500 letters', put(db.unauth, { punchDone: [done(701, { note: 'x'.repeat(501) })] }));
    await G('a note that is not text', put(db.unauth, { punchDone: [done(701, { note: 7 })] }));
    await G('a photo id that carries script', put(db.unauth, { punchDone: [done(701, { photoId: '"><script>' })] }));
    await G('a time that is not a number', put(db.unauth, { punchDone: [done(701, { t: 'now' })] }));
    await G('an extra field', put(db.unauth, { punchDone: [done(701, { status: 'done' })] }));
    await G('two entries in one save', put(db.unauth, { punchDone: [done(701), done(702)] }));
    await G('something that is not a list', put(db.unauth, { punchDone: { a: done(701) } }));
    await G('finishing on a packet with no punch list', put(db.unauth, { punchDone: [done(701)] }, 'pk458none'));
    await INV('#458 (3) guest DENIED on an expired link', put(db.unauth, { punchDone: [done(701)] }, 'pk458dead'), false);
    await INV('#458 (3) guest DENIED on a revoked link', put(db.unauth, { punchDone: [done(701)] }, 'pk458rev'), false);
    await INV('#458 (3) guest DENIED on a deleted house\'s link', put(db.unauth, { punchDone: [done(701)] }, 'pk458del'), false);
    await INV('#458 (3) guest says an item is finished, with a note and a photo [gap today]', put(db.unauth, { punchDone: arrayUnion(done(701, { photoId: 'proof1' })) }), true);
    await INV('#458 (3) the same tap sent twice changes nothing and is not refused', put(db.unauth, { punchDone: arrayUnion(done(701, { photoId: 'proof1' })) }), true);
    await INV('#458 (3) guest finishes a second item, no note and no photo [gap today]', put(db.unauth, { punchDone: arrayUnion({ itemId: '702', t: T0 + 200 }) }), true);
    const two = [done(701, { photoId: 'proof1' }), { itemId: '702', t: T0 + 200 }];
    await G('changing an earlier entry', put(db.unauth, { punchDone: [Object.assign({}, two[0], { note: 'edited' }), two[1]] }));
    await G('changing an earlier entry while adding one', put(db.unauth, { punchDone: [Object.assign({}, two[0], { note: 'edited' }), two[1], done(701, { t: T0 + 300 })] }));
    await G('deleting an entry', put(db.unauth, { punchDone: [two[0]] }));
    await G('deleting the list', put(db.unauth, { punchDone: deleteField() }));
    await G('reordering the list', put(db.unauth, { punchDone: [two[1], two[0]] }));
    await G('changing the punch list itself', put(db.unauth, { 'ctx.punch': [ctxRow(999)] }));
    await G('finishing and asking a question in one save (the builder would hear only one)', put(db.unauth, { punchDone: two.concat([done(701, { t: T0 + 300 })]), q: [{ text: 'x', t: 1 }] }));
    await INV('#458 (3) guest still answers the dates and asks a question on the same link', put(db.unauth, { resp: { status: 'confirmed', t: 1 } }).then(() => put(db.unauth, { q: [{ text: 'Gate?', t: 1 }] })), true);
    await INV('#458 (3) the 199th entry, for the last of 40 items [gap today]', put(db.unauth, { punchDone: arrayUnion(done(839, { t: T0 + 900, note: 'x'.repeat(500), photoId: 'a'.repeat(64) })) }, 'pk458big'), true);
    await INV('#458 (3) the 200th entry [gap today]', put(db.unauth, { punchDone: arrayUnion(done(839, { t: T0 + 901 })) }, 'pk458big'), true);
    await G('a 201st entry', put(db.unauth, { punchDone: arrayUnion(done(839, { t: T0 + 902 })) }, 'pk458big'));
    /* the builder's side of the same record */
    await INV('#458 (3) builder republishes the packet with the open items as they are now', put(db.builder, { ctx: { phase: 'Finish', punch: [ctxRow(702)] }, createdBy: U.builder, expires: in30 }), true);
    await INV_RULE('#458 (3) ... and the item no longer listed is refused', put(db.unauth, { punchDone: arrayUnion(done(701, { t: T0 + 400 })) }));
    await INV('#458 (3) builder republishes 40 items', put(db.builder, { ctx: { punch: forty }, createdBy: U.builder }), true);
    await INV('#458 (3) builder makes a packet with 40 items [create]', setDoc(doc(db.builder, 'packets/pk458new'), pkt({ ctx: { punch: forty } })), true);
    await INV('#458 (3) builder makes a packet with no ctx at all', setDoc(doc(db.builder, 'packets/pk458plain'), { createdBy: U.builder, siteId: 'livePunch', expires: in30, resp: null }), true);
    const B = (n, p) => INV_RULE('#458 (3) builder DENIED ' + n + ' [gap today]', p);
    await B('writing the trade\'s finished list', put(db.builder, { punchDone: [], createdBy: U.builder }));
    await INV_LOGIC_CREATE('#458 (3) builder DENIED making a packet that already says finished [gap today]', setDoc(doc(db.builder, 'packets/pk458fake'), pkt({ punchDone: [done(701)] })));
    await B('41 punch items on a packet', put(db.builder, { ctx: { punch: forty.concat([ctxRow(1)]) }, createdBy: U.builder }));
    await B('a punch item that carries more than the crew needs (its history)', put(db.builder, { ctx: { punch: [ctxRow(701, { edits: [] })] }, createdBy: U.builder }));
    await B('an extra field on the last of 40 punch items', put(db.builder, { ctx: { punch: forty.slice(0, 39).concat([ctxRow(1, { crewPay: 100 })]) }, createdBy: U.builder }));
    await B('a punch list that is not a list', put(db.builder, { ctx: { punch: { a: ctxRow(701) } }, createdBy: U.builder }));

    /* (4) the homeowner's copy: calm words only, written by the server alone */
    const lineHo = (d) => getDoc(doc(d, 'sites/livePunch/itemho/702'));
    const REWORK = /wavy|Sent back|Wipe the tile|back|partial|edits|blocksFinal|Dean/;
    await INV('#458 (4) homeowner reads their copy of a sent-back item: In progress, no send-back note, no rework, no age [gap today]', lineHo(db.client).then((s) => { const t = JSON.stringify(s.data());
      must(s.data().data.calm === 'In progress' && !REWORK.test(t) && !('t' in s.data().data) && !t.includes(String(T0).slice(0, 6)), t); }), true);
    await INV('#458 (4) homeowner lists their copies [gap today]', getDocs(collection(db.client, 'sites/livePunch/itemho')).then((r) => must(r.size === 3, 'saw ' + r.size)), true);
    await INV('#458 (4) builder reads the homeowner\'s copy', lineHo(db.builder), true);
    await INV('#458 (4) crew DENIED the homeowner\'s copy [gap today]', lineHo(db.sub), false);
    await INV('#458 (4) stranger DENIED the homeowner\'s copy', lineHo(db.stranger), false);
    for (const who of ['builder', 'sub', 'client']) {
      await INV(`#458 (4) ${who} DENIED writing the homeowner's copy (the server alone)`, setDoc(doc(db[who], 'sites/livePunch/itemho/702'), { data: { id: '702', cap: 'x' } }), false);
      await INV(`#458 (4) ${who} DENIED adding a homeowner copy`, setDoc(doc(db[who], 'sites/livePunch/itemho/799'), { data: { id: '799', cap: 'x' } }), false);
      await INV(`#458 (4) ${who} DENIED deleting the homeowner's copy`, deleteDoc(doc(db[who], 'sites/livePunch/itemho/704')), false);
    }
    const hoQ = (d) => getDocs(query(collection(d, 'sites/livePunch/items'), where('data.see', 'array-contains', 'ho')));
    await GAP('#458 (4): until settings/homeownerItems says copies: true (after punch list PR 3), a homeowner\'s phone still gets the whole shared item, send-back note included (the live app reads it there; rules cannot hide one field)',
      getDoc(doc(db.client, 'sites/livePunch/items/702')).then((s) => must(/wavy/.test(JSON.stringify(s.data())), 'no note')).then(() => hoQ(db.client)), true);
    const setSwitch = (v) => testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'settings/homeownerItems'), v));
    await setSwitch({ copies: true });
    await INV('#458 (4) switch on: homeowner DENIED the item with its send-back note [gap today]', getDoc(doc(db.client, 'sites/livePunch/items/702')), false);
    await INV('#458 (4) switch on: homeowner DENIED listing the items [gap today]', hoQ(db.client), false);
    await INV('#458 (4) switch on: homeowner still reads their copies', getDocs(collection(db.client, 'sites/livePunch/itemho')), true);
    await INV('#458 (4) switch on: homeowner still adds a note', setDoc(doc(db.client, 'sites/livePunch/items/ho1'),
      { data: { id: 'ho1', cap: 'x', by: 'Ana Ruiz', byUid: U.client, see: ['ho'] }, updatedAt: 1, updatedBy: 'dev-client' }), true);
    await INV('#458 (4) switch on: homeowner still reads shared daily logs', getDocs(query(collection(db.client, 'sites/liveP/logs'), where('data.see', 'array-contains', 'ho'))), true);
    await INV('#458 (4) switch on: crew still reads its items', getDocs(query(collection(db.sub, 'sites/livePunch/items'), where('data.see', 'array-contains', CW))), true);
    await INV('#458 (4) switch on: builder still reads every item', getDocs(collection(db.builder, 'sites/livePunch/items')), true);
    await INV('#458 (4) nobody turns the switch from a phone', setDoc(doc(db.builder, 'settings/homeownerItems'), { copies: false }), false);
    await setSwitch({ copies: false });
    await INV('#458 (4) switch off: homeowner reads the shared items as before', hoQ(db.client), true);

    /* (5) proof photos from a packet link: live/sites/{house}/punch-proof/{token}/{photo}. Create once, builders only. */
    if (HAS_ST) {
      const img = Buffer.from('89504e470d0a1a0a', 'hex'), jpg = { contentType: 'image/jpeg' };
      const path5 = (o) => `live/sites/${(o || {}).site || 'livePunch'}/punch-proof/${(o || {}).tok || PTOK}/${(o || {}).id || 'proof1'}`;
      const up = (s, o, bytes, meta) => uploadBytes(ref(s, path5(o)), bytes || img, meta || jpg);
      const S5 = (n, p, ok) => INV('#458 (5) ' + n, p, ok);
      await S5('guest adds a proof photo on their packet link [gap today]', up(st.unauth), true);
      await S5('a signed-in crew with the link adds one too [gap today]', up(st.sub, { id: 'proof2' }), true);
      await S5('guest DENIED replacing a proof photo', up(st.unauth), false);
      await S5('builder DENIED replacing a proof photo', up(st.builder), false);
      await S5('guest DENIED deleting a proof photo', deleteObject(ref(st.unauth, path5())), false);
      await S5('builder DENIED deleting a proof photo', deleteObject(ref(st.builder, path5())), false);
      await S5('guest DENIED a PDF', up(st.unauth, { id: 'n1' }, img, { contentType: 'application/pdf' }), false);
      await S5('guest DENIED a file that is not a photo', up(st.unauth, { id: 'n2' }, img, { contentType: 'text/html' }), false);
      await S5('guest DENIED an SVG (it can carry script)', up(st.unauth, { id: 'n3' }, img, { contentType: 'image/svg+xml' }), false);
      await S5('guest DENIED a type that only starts like a photo', up(st.unauth, { id: 'n4' }, img, { contentType: 'image/jpeg;x=text/html' }), false);
      await S5('guest DENIED a photo over 10 MB', up(st.unauth, { id: 'n5' }, Buffer.alloc(10 * 1024 * 1024 + 1)), false);
      await S5('guest DENIED an empty file', up(st.unauth, { id: 'n6' }, Buffer.alloc(0)), false);
      await S5('guest DENIED an odd file name', up(st.unauth, { id: 'n7 (1).jpg' }), false);
      await S5('guest DENIED a made-up token', up(st.unauth, { tok: 'pkNOPE' }), false);
      await S5('guest DENIED putting it under another house', up(st.unauth, { site: 'liveB' }), false);
      await S5('guest DENIED on an expired link', up(st.unauth, { tok: 'pk458dead' }), false);
      await S5('guest DENIED on a revoked link', up(st.unauth, { tok: 'pk458rev' }), false);
      await S5('guest DENIED on a deleted house\'s link', up(st.unauth, { tok: 'pk458del' }), false);
      await S5('guest DENIED on a packet with no punch list', up(st.unauth, { tok: 'pk458none' }), false);
      await S5('guest DENIED on a read-only house', up(st.unauth, { tok: 'pk458lock', site: 'punchLocked' }), false);
      await S5('builder of the house opens a proof photo [gap today]', getBytes(ref(st.builder, path5())), true);
      await S5('a second builder of the house opens it [gap today]', getBytes(ref(st.builder2, path5())), true);
      await S5('builder of the house lists a packet\'s proof photos [gap today]', listAll(ref(st.builder, `live/sites/livePunch/punch-proof/${PTOK}`)).then((r) => must(r.items.length === 2, 'saw ' + r.items.length)), true);
      for (const who of ['unauth', 'sub', 'client', 'stranger', 'otherBuilder']) {
        await S5(`${who} DENIED opening a proof photo`, getBytes(ref(st[who], path5())), false);
        await S5(`${who} DENIED listing proof photos`, listAll(ref(st[who], `live/sites/livePunch/punch-proof/${PTOK}`)), false);
      }
      /* an item's extra photos (photos[]) are ordinary shared photos: every member of the house opens each by name */
      await S5('builder uploads an item\'s second photo', uploadBytes(ref(st.builder, 'live/sites/livePunch/photos/phB'), img, { contentType: 'image/png', customMetadata: { uploader: U.builder } }), true);
      for (const who of ['builder', 'builder2', 'sub', 'client']) await S5(`${who} opens an item's second photo`, getBytes(ref(st[who], 'live/sites/livePunch/photos/phB')), true);
      await S5('stranger DENIED an item\'s second photo', getBytes(ref(st.stranger, 'live/sites/livePunch/photos/phB')), false);
    }
  }

  /* ══════════ #461 (punch list PR 3 of 3): the app's own writes against these rules ══════════
     Nothing here is typed by hand: scripts/lib/appPunchWrite.cjs boots app/plumb.html and app/p.html and returns what they
     write at their biggest (a 600-letter note, 3 photos, a full history, 45 open items on a link that stays open). A change to
     either side that the other would refuse fails here, not on a trade's phone. */
  {
    const CREW = 'Clearwater Plumbing', T1 = Date.now() - 864e5, PK = 'pk461';
    const members = { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
    const memberInfo = { [U.builder]: { name: 'Dean Walsh', rpRole: 'owner' }, [U.sub]: { name: CREW, trade: 'plumb', subId: 's1' }, [U.client]: { name: 'Ana Ruiz' } };
    const item = { id: 4611, cap: 'Caulk the tub', area: 'Primary Bath', crew: 'Plumbing', issue: true, status: 'open', fieldKind: 'punch', by: 'Dean Walsh', t: T1, day: 0, share: true, sw: 'dove',
      doneWhen: 'No gaps', photoId: 'phA', photos: ['phA', 'phB', 'phC'], photoAud: 'all', blocksFinal: true, see: ['crew:' + CREW, 'ho'],
      punch: { state: 'back', at: T1 + 5, by: 'Dean Walsh', note: 'Caulk line is wavy', photos: ['pp1'], left: [{ text: 'Wipe the tile', done: false }] },
      edits: Array.from({ length: 40 }, (_, i) => ({ t: T1 + i, by: 'Dean Walsh', changes: ['Change ' + i] })) };
    const house = { id: 'live461', name: '12 Elm', street: '12 Elm', members, memberInfo, subs: [{ id: 's1', name: CREW, specialty: 'plumb', cleared: null }], logs: [], selections: [], docs: [] };
    let W = {}, err = null;
    try { W = await punchWrites({ house, item, builder: { uid: U.builder, name: 'Dean Walsh' }, crew: { uid: U.sub, name: CREW }, token: PK }); } catch (e) { err = e; }
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'sites/live461'), { mode: 'live', street: '12 Elm', members, memberUids: Object.keys(members), meta: { memberInfo } });
      for (const id of [4611, 4612]) await setDoc(doc(ctx.firestore(), 'sites/live461/items/' + id), { data: Object.assign({}, item, { id }), updatedAt: 1, updatedBy: 'seed', updatedByUid: U.builder });
    });
    const send = (d, uid, id, rec) => (rec ? setDoc(doc(d, 'sites/live461/items/' + id), { data: Object.assign({}, rec, { id }), updatedAt: 2, updatedBy: 'dev', updatedByUid: uid }, { merge: true }) : Promise.reject(err || new Error('no write')));
    const pkGo = (f) => (err ? Promise.reject(err) : f());
    await INV('#461 a signed-in crew sends I finished this as its phone makes it, on an item that was sent back [gap today]', send(db.sub, U.sub, 4611, W.crew), true);
    await INV('#461 ... and the item is still open, ready for the check, with nothing else moved', getDoc(doc(db.builder, 'sites/live461/items/4611')).then((s) => { const d = s.data().data;
      if (!(d.status === 'open' && d.punch.state === 'ready' && d.punch.note.length === 500 && d.edits.length === 40 && d.cap === item.cap && !d.verified)) throw new Error(JSON.stringify(d).slice(0, 300)); }), true);
    await INV('#461 a builder makes the link as the app does: the trade\'s list, open for as long as the cap lets it [gap today]', pkGo(() => setDoc(doc(db.builder, 'packets/' + PK), W.create)), true);
    await INV('#461 a builder brings the same link up to date as the app does [gap today]', pkGo(() => updateDoc(doc(db.builder, 'packets/' + PK), W.update)), true);
    await INV('#461 a trade with no login adds the line the packet page makes, with a photo [gap today]', pkGo(() => updateDoc(doc(db.unauth, 'packets/' + PK), { punchDone: arrayUnion(W.line) })), true);
    await INV('#461 ... and the same try sent again changes nothing and is not refused', pkGo(() => updateDoc(doc(db.unauth, 'packets/' + PK), { punchDone: arrayUnion(W.line) })), true);
    await INV('#461 the builder\'s phone copies that line onto the item as the app does [gap today]', send(db.builder, U.builder, 4612, W.copy), true);
    if (HAS_ST) await INV('#461 the photo\'s name from the packet page is one Storage takes', pkGo(() => uploadBytes(ref(st.unauth, `live/sites/live461/punch-proof/${PK}/${W.line.photoId}`), Buffer.from('89504e470d0a1a0a', 'hex'), { contentType: 'image/jpeg' })), true);
  }

  /* ══════════ A2 (test sweep P4-158, P2-080): every save a homeowner's or a crew's phone makes, as the app makes it ══════════
     A homeowner could never answer a question on a selection: the app stamped the save with updatedByUid, which clientSelOk
     refuses, and the same save typed by hand above (F10) left that field out. Here nothing is typed: the real app is tapped as
     a homeowner, then as a crew (scripts/lib/appRoleWrites.cjs), on records the builder saved last, and each save is sent in
     order. The app and the rules can no longer drift apart on a save either of them makes. */
  {
    const fill = (x) => (x === 'SERVER_TS' ? serverTimestamp() : Array.isArray(x) ? x.map(fill) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fill(v)])) : x);
    const body = (x) => { const d = fill(x.data); for (const at of x.dels) { const k = at.split('.'), last = k.pop(); k.reduce((t, y) => (t[y] = t[y] || {}), d)[last] = deleteField(); } return d; };
    let R = { seed: [], steps: [] }, err = null;
    try { R = await roleWrites({ site: 'liveW', client: U.client, sub: U.sub, builder: U.builder }); } catch (e) { err = e; }
    await INV('A2 the app was tapped as a homeowner and as a crew, and each tap saved something', err ? Promise.reject(err) : Promise.resolve(), true);
    await testEnv.withSecurityRulesDisabled(async (ctx) => { for (const r of R.seed) await setDoc(doc(ctx.firestore(), r.path), r.data); });
    for (const s of R.steps) {
      const d = db[s.who], who = s.who === 'client' ? 'homeowner' : 'crew';
      const put = (x) => (x.del ? deleteDoc(doc(d, x.path)) : setDoc(doc(d, x.path), body(x), x.merge ? { merge: true } : {}));
      if (s.writes.some((x) => /\/selok\//.test(x.path))) {   /* an approval and its proof go together or not at all */
        const b = writeBatch(d); s.writes.forEach((x) => b.set(doc(d, x.path), body(x), x.merge ? { merge: true } : {}));
        await INV(`A2 ${who} ${s.name}: the app's own save - ALLOWED`, b.commit(), true);
        continue;
      }
      for (const x of s.writes) await INV(`A2 ${who} ${s.name}: the app's own save of ${x.path.split('/')[2] || 'the house'} - ALLOWED`, put(x), true);
    }
    await INV('A2 the builder reads the homeowner\'s answers, and the builder\'s own line is as it was', getDoc(doc(db.builder, 'sites/liveW/sel/41')).then((s) => { const x = s.data().data;
      if (!(x.spec.grout === 'Bone' && x.spec.pattern && x.specAnswers.cs_sealer1 && x.specAnswers.c1 && x.specCustom[2].value === 'Flexible, white')) throw new Error(JSON.stringify(x).slice(0, 300)); }), true);
  }

  /* ══════════ #494 (P1-2, audit 12/24/2026): a trade's next question never touches the builder's answers ══════════
     q holds the trade's questions with the builder's answer on each. The page used to send the whole list back from what it
     had on screen, so an answer that came in while the trade typed was wiped out. Now a link only adds one question on the end. */
  {
    const T2 = Date.now() - 864e5, asked = { text: 'Which valve?', t: T2 }, answered = Object.assign({ a: 'The Delta one', at: T2 + 5 }, asked);
    const pk4 = (q) => ({ createdBy: U.builder, siteId: 'live494', expires: Date.now() + 30 * 864e5, resp: null, q, sub: 'Clearwater Plumbing', builder: 'Dean Walsh', site: '12 Elm', tradeLabel: 'Plumbing',
      start: Date.now() + 2 * 864e5, end: Date.now() + 4 * 864e5, t: T2, signed: true, stale: false, specAt: 'sp1', docs: [], specs: [], ctx: {} });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      const members = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
      await setDoc(doc(sdb, 'sites/live494'), { mode: 'live', street: '12 Elm', members, memberUids: Object.keys(members), meta: {} });
      await setDoc(doc(sdb, 'packets/pk494'), pk4([answered, { text: 'Gate?', t: T2 + 9 }]));
      await setDoc(doc(sdb, 'packets/pk494none'), pk4([]));
      const noList = pk4([]); delete noList.q; await setDoc(doc(sdb, 'packets/pk494old'), noList);
      await setDoc(doc(sdb, 'packets/pk494full'), pk4(Array.from({ length: 9 }, (_, i) => ({ text: 'Q' + i, t: T2 + i }))));
      await setDoc(doc(sdb, 'packets/pk494page'), pk4([asked]));
    });
    const putQ = (d, q, tok) => updateDoc(doc(d, 'packets/' + (tok || 'pk494')), { q }), next = { text: 'Which side is the drain?', t: T2 + 20 };
    const two = [answered, { text: 'Gate?', t: T2 + 9 }], NOQ = (n, p) => INV_RULE('#494 guest DENIED ' + n, p);
    await NOQ('wiping out the answer to an earlier question with a stale list and a new question [gap today]', putQ(db.unauth, [asked, two[1], next]));
    await NOQ('changing an answer [gap today]', putQ(db.unauth, [Object.assign({}, answered, { a: 'Any one you like' }), two[1]]));
    await NOQ('changing an answer while asking another [gap today]', putQ(db.unauth, [Object.assign({}, answered, { a: 'Any one you like' }), two[1], next]));
    await NOQ('rewording an answered question [gap today]', putQ(db.unauth, [Object.assign({}, answered, { text: 'Can I skip the valve?' }), two[1]]));
    await NOQ('answering for the builder [gap today]', putQ(db.unauth, [answered, Object.assign({ a: '4417', at: T2 + 10 }, two[1])]));
    await NOQ('deleting an answered question [gap today]', putQ(db.unauth, [two[1]]));
    await NOQ('emptying the list [gap today]', putQ(db.unauth, []));
    await NOQ('deleting the list', putQ(db.unauth, deleteField()));
    await NOQ('reordering the list [gap today]', putQ(db.unauth, [two[1], two[0]]));
    await NOQ('a new question that comes with its own answer [gap today]', putQ(db.unauth, two.concat([Object.assign({ a: 'Yes, go ahead' }, next)])));
    await NOQ('two questions in one save (the builder would hear only one) [gap today]', putQ(db.unauth, two.concat([next, { text: 'And the vent?', t: T2 + 21 }])));
    await NOQ('an empty question [gap today]', putQ(db.unauth, two.concat([{ text: '', t: T2 }])));
    await NOQ('a question over 300 letters [gap today]', putQ(db.unauth, two.concat([{ text: 'x'.repeat(301), t: T2 }])));
    await NOQ('a question that is not text [gap today]', putQ(db.unauth, two.concat([{ text: 7, t: T2 }])));
    await NOQ('something that is not a list [gap today]', putQ(db.unauth, { a: next }));
    await INV('#494 a crew signed in to the app is held to the same on a link: DENIED changing an answer [gap today]', putQ(db.sub, [Object.assign({}, answered, { a: 'x' }), two[1]]), false);
    await INV('#494 a homeowner DENIED changing an answer on a link [gap today]', putQ(db.client, [Object.assign({}, answered, { a: 'x' }), two[1]]), false);
    await INV('#494 a stranger DENIED changing an answer on a link [gap today]', putQ(db.stranger, [Object.assign({}, answered, { a: 'x' }), two[1]]), false);
    await INV('#494 guest asks another question, added on the end', putQ(db.unauth, arrayUnion(next)), true);
    await INV('#494 ... the same question sent twice changes nothing and is not refused', putQ(db.unauth, arrayUnion(next)), true);
    await INV('#494 ... and the answers are all still there', getDoc(doc(db.builder, 'packets/pk494')).then((s) => { const q = s.data().q; if (!(q.length === 3 && q[0].a === 'The Delta one' && q[2].text === next.text)) throw new Error(JSON.stringify(q)); }), true);
    await INV('#494 a link page from before this change still asks (it sends the whole list, up to date)', putQ(db.unauth, two.concat([next, { text: 'Which day for the vent?', t: T2 + 30 }])), true);
    await INV('#494 guest asks the first question on an empty list', putQ(db.unauth, arrayUnion(next), 'pk494none'), true);
    await INV('#494 guest asks the first question on a packet with no list yet', putQ(db.unauth, arrayUnion(next), 'pk494old'), true);
    await INV('#494 the 10th question goes', putQ(db.unauth, arrayUnion(next), 'pk494full'), true);
    await NOQ('an 11th question', putQ(db.unauth, arrayUnion({ text: 'One more', t: T2 + 99 }), 'pk494full'));
    await INV('#494 the builder who sent the link answers a question', putQ(db.builder, [answered, Object.assign({ a: '4417', at: T2 + 40 }, two[1])]), true);
    await INV('#494 the other builder on the house answers one too', putQ(db.builder2, [answered, Object.assign({ a: 'Side gate', at: T2 + 41 }, two[1])]), true);

    /* the page itself: the trade is typing a second question when the builder answers the first */
    const readPage = () => getDoc(doc(db.builder, 'packets/pk494page')).then((s) => s.data());
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    let page = null, fail = null;
    try {
      page = await openPacketPage({ token: 'pk494page', db: testEnv.unauthenticatedContext().firestore(), FieldValue });
      page.gpToggleAsk(); page.document.getElementById('gpQText').value = 'Which side is the drain?';
      await putQ(db.builder, [answered], 'pk494page'); await nap(400);
      page.gpSendQuestion();
      for (let i = 0; i < 60 && (await readPage()).q.length < 2; i++) await nap(100);
      page.gpAck();
      for (let i = 0; i < 60 && !(await readPage()).work; i++) await nap(100);
      page.gpConfirm();
      for (let i = 0; i < 60 && !(await readPage()).resp; i++) await nap(100);
    } catch (e) { fail = e; }
    const onPacket = (why, ok) => INV('#494 the real page: ' + why, fail ? Promise.reject(fail) : readPage().then((g) => { if (!ok(g)) throw new Error(JSON.stringify({ q: g.q, work: g.work, resp: g.resp })); }), true);
    await onPacket('the second question arrives and the answer to the first is still there [gap today]', (g) => g.q.length === 2 && g.q[0].a === 'The Delta one' && g.q[1].text === 'Which side is the drain?' && !('a' in g.q[1]));
    await onPacket('its other answers are ones the rules take (the instructions and the dates)', (g) => !!(g.work && g.work.fp === 'sp1' && g.work.ack.at) && !!(g.resp && g.resp.status === 'confirmed'));
    if (page) page.close();
  }

  /* ══════════ The schedule answer on a link (resp): field types ══════════
     resp is { status, start, end, note, t }: whole-number dates and a note of at most 300 letters, as the packet page sends it. */
  {
    const T3 = Date.now(), D1 = T3 + 3 * 864e5, D2 = T3 + 5 * 864e5;
    const pkR = () => ({ createdBy: U.builder, siteId: 'liveResp', expires: T3 + 30 * 864e5, resp: null, q: [], sub: 'Clearwater Plumbing', builder: 'Dean Walsh', site: '12 Elm', tradeLabel: 'Plumbing',
      start: T3 + 2 * 864e5, end: T3 + 4 * 864e5, t: T3 - 864e5, signed: true, stale: false, specAt: 'sp1', docs: [], specs: [], ctx: {} });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore(), members = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub' };
      await setDoc(doc(sdb, 'sites/liveResp'), { mode: 'live', street: '12 Elm', members, memberUids: Object.keys(members), meta: {} });
      for (const k of ['pkResp', 'pkRespPage']) await setDoc(doc(sdb, 'packets/' + k), pkR());
    });
    const change = (over) => Object.assign({ status: 'change', start: D1, end: D2, note: 'Crew frees up Tuesday', t: T3 }, over || {});
    const putR = (d, resp) => updateDoc(doc(d, 'packets/pkResp'), { resp });
    const NOR = (n, resp) => INV_RULE('resp: DENIED ' + n, putR(db.unauth, resp));
    await NOR('an unknown field [gap today]', change({ extra: 1 }));
    await NOR('an unknown field on a confirm [gap today]', { status: 'confirmed', t: T3, by: 'Dean Walsh' });
    for (const k of ['start', 'end', 't']) {
      await NOR(k + ' as text [gap today]', change({ [k]: '2026-12-28' }));
      await NOR(k + ' with a fraction [gap today]', change({ [k]: D1 + 0.5 }));
      await NOR(k + ' as a map [gap today]', change({ [k]: { a: 1 } }));
      await NOR(k + ' as a list [gap today]', change({ [k]: [D1] }));
      await NOR(k + ' as null [gap today]', change({ [k]: null }));
    }
    await NOR('a note over 300 letters [gap today]', change({ note: 'x'.repeat(301) }));
    await NOR('a note that is not text [gap today]', change({ note: { a: 1 } }));
    await NOR('a status the app does not use', change({ status: 'done' }));
    await NOR('no status', { start: D1, end: D2, t: T3 });
    await NOR('an answer that is not a map', 'confirmed');
    await NOR('deleting the answer', deleteField());
    await INV('resp: a crew signed in to the app is held to the same: DENIED a date as text [gap today]', putR(db.sub, change({ start: 'Tuesday' })), false);
    await INV('resp: the crew confirms the dates', putR(db.unauth, { status: 'confirmed', t: T3 }), true);
    await INV('resp: the crew asks for other dates with a note', putR(db.unauth, change()), true);
    await INV('resp: the crew asks for other dates with an empty note', putR(db.unauth, change({ note: '', t: T3 + 1 })), true);
    await INV('resp: a note of 300 accented letters', putR(db.unauth, change({ note: 'é'.repeat(300), t: T3 + 2 })), true);
    await INV('resp: the other builder on the house confirms the new dates', putR(db.builder2, { status: 'confirmed', start: D1, end: D2, t: T3 + 3 }), true);

    /* the page itself asks for other dates */
    const readR = () => getDoc(doc(db.builder, 'packets/pkRespPage')).then((s) => s.data().resp);
    let page = null;
    const asks = (async () => {
      page = await openPacketPage({ token: 'pkRespPage', db: testEnv.unauthenticatedContext().firestore(), FieldValue });
      const el = (id) => page.document.getElementById(id);
      el('gpStart').value = '2027-01-11'; el('gpEnd').value = '2027-01-12'; el('gpNote').value = 'x'.repeat(400);
      page.gpSendChange();
      let r = null;
      for (let i = 0; i < 60 && !(r = await readR()); i++) await new Promise((ok) => setTimeout(ok, 100));
      if (!(r && r.status === 'change' && Number.isInteger(r.start) && r.end > r.start && r.note.length === 300)) throw new Error(JSON.stringify(r));
    })();
    await INV('resp: the real page asks for other dates and the rules take it', asks, true);
    if (page) page.close();
  }

  /* ══════════ Bookings: field types on a crew's answer (bk) and on the homeowner's copy (bkho) ══════════
     Only a changed field is checked: start and end are whole numbers, status is one the app uses, a note is text of at
     most 500 letters. Each write is the whole record, merged, as the app sends it. */
  {
    const D1 = Date.now() + 3 * 864e5, D2 = D1 + 2 * 864e5, LONG = 'x'.repeat(600);
    const base = { id: 'bNew', subName: 'Clearwater Plumbing', trade: 'plumb', start: D1, end: D2, note: 'Rough-in', status: 'pending', t: 1, by: 'Dean Walsh' };
    const less = (r, ...ks) => { const o = Object.assign({}, r); ks.forEach((k) => delete o[k]); return o; };
    /* older bookings: no dates or status, dates and a status in other shapes, and a long note from the builder */
    const recs = {
      bNew: base,
      bBare: less(base, 'start', 'end', 'status', 'note'),
      bOdd: Object.assign({}, base, { start: '2024-05-01', end: D2 + 0.5, status: 'requested' }),
      bNull: Object.assign({}, base, { start: null, end: null, note: null }),
      bLong: Object.assign({}, base, { note: LONG }),
    };
    const ho = (r) => less(r, 'note', 't', 'by');
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore(), members = { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
      await setDoc(doc(sdb, 'sites/liveBk'), { mode: 'live', street: '12 Elm', members, memberUids: Object.keys(members),
        meta: { memberInfo: { [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } } });
      for (const id of Object.keys(recs)) {
        recs[id] = Object.assign({}, recs[id], { id });
        await setDoc(doc(sdb, 'sites/liveBk/bk/' + id), { data: recs[id], updatedAt: 1, updatedBy: 'seed' });
        if (id !== 'bLong' && id !== 'bNull') await setDoc(doc(sdb, 'sites/liveBk/bkho/' + id), { data: ho(recs[id]), updatedAt: 1, updatedBy: 'seed' });
      }
    });
    const put = (d, u, sub, id, data) => setDoc(doc(d, `sites/liveBk/${sub}/${id}`), { data, updatedAt: 2, updatedBy: 'dev', updatedByUid: u }, { merge: true });
    const crew = (id, over) => put(db.sub, U.sub, 'bk', id, Object.assign({}, recs[id], over));
    const copy = (id, over) => put(db.builder, U.builder, 'bkho', id, Object.assign({}, ho(recs[id] || Object.assign({}, base, { id })), over));
    const NOT_DAY = [['text', '2026-12-28'], ['a fraction', D1 + 0.5], ['a map', { a: 1 }], ['a list', [D1]], ['null', null], ['true', true], ['removed', deleteField()]];
    const NOT_STATUS = [['one the app does not use', 'done'], ['the packet word for new dates', 'change'], ['empty', ''], ['a number', 1], ['a map', { a: 1 }], ['null', null], ['removed', deleteField()]];

    for (const k of ['start', 'end']) for (const [n, v] of NOT_DAY) {
      await INV_RULE(`bk types: crew DENIED ${k} as ${n} [gap today]`, crew('bNew', { status: 'modified', [k]: v }));
      await INV_RULE(`bkho types: builder DENIED ${k} as ${n} [gap today]`, copy('bNew', { [k]: v }));
    }
    for (const [n, v] of NOT_STATUS) {
      await INV_RULE(`bk types: crew DENIED a status that is ${n} [gap today]`, crew('bNew', { status: v }));
      await INV_RULE(`bkho types: builder DENIED a status that is ${n} [gap today]`, copy('bNew', { status: v }));
    }
    for (const [n, v] of [['501 letters', 'x'.repeat(501)], ['a map', { a: 1 }], ['a number', 5], ['null', null], ['removed', deleteField()]])
      await INV_RULE(`bk types: crew DENIED a note that is ${n} [gap today]`, crew('bNew', { status: 'modified', note: v }));
    await INV_RULE('bk types: crew DENIED swapping one odd date for another on an older booking [gap today]', crew('bOdd', { start: '2024-05-02' }));
    await INV_RULE('bkho types: builder DENIED a new copy with a date as text [gap today]', copy('bFresh', { start: '2026-12-28' }));
    await INV_RULE('bkho types: builder DENIED a new copy with a status the app does not use [gap today]', copy('bFresh', { status: 'done' }));

    await INV('bk types: crew confirms', crew('bNew', { status: 'confirmed' }), true);
    await INV('bk types: crew declines', crew('bNew', { status: 'declined' }), true);
    await INV('bk types: crew proposes new dates with a note', crew('bNew', { status: 'modified', start: D1 + 864e5, end: D2 + 864e5, note: 'Crew frees up Tuesday' }), true);
    await INV('bk types: crew proposes new dates and clears the note', crew('bNew', { status: 'modified', note: '' }), true);
    await INV('bk types: crew sends a note of 500 accented letters', crew('bNew', { status: 'modified', note: 'é'.repeat(500) }), true);
    await INV('bk types: crew moves its booking on the calendar (pending)', crew('bNew', { status: 'pending', start: D1 + 2 * 864e5, end: D2 + 2 * 864e5 }), true);
    for (const id of ['bBare', 'bOdd', 'bNull', 'bLong']) {
      await INV(`bk types: older booking ${id}: crew confirms`, crew(id, { status: 'confirmed' }), true);
      await INV(`bk types: older booking ${id}: crew declines`, crew(id, { status: 'declined' }), true);
      await INV(`bk types: older booking ${id}: crew proposes new dates`, crew(id, { status: 'modified', start: D1, end: D2 }), true);
    }
    for (const st of ['pending', 'confirmed', 'declined', 'modified'])
      await INV(`bkho types: builder sends the copy as ${st}`, copy('bNew', { status: st }), true);
    await INV('bkho types: builder sends the copy with new dates', copy('bNew', { start: D1 + 864e5, end: D2 + 864e5 }), true);
    await INV('bkho types: builder sends a new copy', copy('bFresh', {}), true);
    await INV('bkho types: builder sends a new copy with no dates or status', copy('bFresh2', { start: deleteField(), end: deleteField(), status: deleteField() }), true);
    for (const id of ['bBare', 'bOdd'])
      await INV(`bkho types: older copy ${id}: builder sends the crew's answer`, copy(id, { status: 'confirmed' }), true);
  }

  /* ══════════ The homeowner's schedule copy (bkho) follows the house setting (meta.hoCal) ══════════
     Only true shares it. false, never chosen, or anything else does not. The builder's side is the same either way: their
     phone reads, writes and deletes the copies, which is how old ones are cleared once the setting is off. */
  {
    const HOUSES = [['liveCalNone', {}, 'never chosen'], ['liveCalOff', { hoCal: false }, 'off'], ['liveCalText', { hoCal: 'true' }, 'text, not true'],
      ['liveCalOther', { hoSched: { show: true, why: '' } }, 'never chosen, with on track or behind shown'], ['liveCalOn', { hoCal: true }, 'on']];
    const copyOf = (id, over) => ({ data: Object.assign({ id, trade: 'plumb', start: 1, end: 2, status: 'confirmed' }, over || {}), updatedAt: 1, updatedBy: 'dev', updatedByUid: U.builder });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore(), members = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
      for (const [h, set] of HOUSES) {
        await setDoc(doc(sdb, 'sites/' + h), { mode: 'live', street: '16 Ash', members, memberUids: Object.keys(members),
          meta: Object.assign({ memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } }, set) });
        for (const id of ['b1', 'b2']) await setDoc(doc(sdb, `sites/${h}/bkho/${id}`), copyOf(id));
      }
    });
    const size = (want, p) => p.then((r) => { if (r.size !== want) throw new Error('expected ' + want + ', saw ' + r.size); });
    const one = (d, h, id) => getDoc(doc(d, `sites/${h}/bkho/${id || 'b1'}`));
    const all = (d, h) => getDocs(collection(d, `sites/${h}/bkho`));
    for (const [h, , where] of HOUSES) {
      const at = `homeowner schedule setting, ${where}: `;
      if (h === 'liveCalOn') {
        await INV(at + 'the homeowner reads one copy', one(db.client, h), true);
        await INV(at + 'the homeowner reads the list', size(2, all(db.client, h)), true);
      } else {
        await INV_RULE(at + 'the homeowner DENIED one copy', one(db.client, h));
        await INV_RULE(at + 'the homeowner DENIED the list', all(db.client, h));
      }
      await INV_RULE(at + 'the crew DENIED one copy', one(db.sub, h));
      await INV_RULE(at + 'the crew DENIED the list', all(db.sub, h));
      for (const [who, d, id] of [['the owner', db.builder, 'b1'], ['a teammate', db.builder2, 'b2']]) {
        const put = (k, over) => setDoc(doc(d, `sites/${h}/bkho/${k}`), copyOf(k, over), { merge: true });
        await INV(at + who + ' reads one copy', one(d, h, id), true);
        await INV(at + who + ' reads the list', size(2, all(d, h)), true);
        await INV(at + who + ' changes a copy', put(id, { start: 3, end: 4 }), true);
        await INV(at + who + ' changes a copy, crew name included (older app versions send it)', put(id, { subName: 'Clearwater Plumbing' }), true);
        await INV(at + who + ' adds a copy, crew name included', put(id + 'new', { subName: 'Clearwater Plumbing' }), true);
        await INV(at + who + ' deletes that copy', deleteDoc(doc(d, `sites/${h}/bkho/${id}new`)), true);
      }
    }
    /* the builder turns it on and off: the next read follows, and the homeowner cannot turn it on */
    const turn = (d, v) => updateDoc(doc(d, 'sites/liveCalNone'), { 'meta.hoCal': v });
    await INV('homeowner schedule setting: the homeowner DENIED turning it on', turn(db.client, true), false);
    await INV('homeowner schedule setting: the builder turns it on', turn(db.builder, true), true);
    await INV('homeowner schedule setting: ... and the homeowner reads the list', size(2, all(db.client, 'liveCalNone')), true);
    await INV('homeowner schedule setting: a teammate turns it off', turn(db.builder2, false), true);
    await INV_RULE('homeowner schedule setting: ... and the homeowner DENIED the list', all(db.client, 'liveCalNone'));
    for (const id of ['b1', 'b2'])
      await INV(`homeowner schedule setting: ... and the builder clears old copy ${id}`, deleteDoc(doc(db.builder, 'sites/liveCalNone/bkho/' + id)), true);
  }

  /* ══════════ Crew links follow who is on the house now (Peter, 12/25/2026) ══════════
     The maker of a link kept changing it after the owner took them off the house, and the owner could not close it. */
  {
    const day = 864e5, soon = () => Date.now() + 30 * day;
    const link = (by, over) => { const o = Object.assign({ createdBy: by, siteId: 'liveLk', expires: soon(), resp: null, q: [], sub: 'Clearwater Plumbing', site: '9 Ash', signed: true }, over || {});
      Object.keys(o).forEach((k) => { if (o[k] === undefined) delete o[k]; }); return o; };
    const row = (i) => ({ id: 'p' + i, room: 'Hall', text: 'Item ' + i, doneWhen: 'Painted', state: 'open', sentBackNote: '' });
    const rows = (from) => Array.from({ length: 40 }, (_, i) => row(from + i));
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      const members = { [U.builder]: 'builder', [U.builder2]: 'builder', [U.otherBuilder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
      const meta = { memberInfo: { [U.builder2]: { name: 'Pat PM', rpRole: 'pm' }, [U.otherBuilder]: { name: 'Lee', rpRole: 'superintendent' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } };
      await setDoc(doc(sdb, 'sites/liveLk'), { mode: 'live', street: '9 Ash', members, memberUids: Object.keys(members), meta });
      await setDoc(doc(sdb, 'sites/liveLkRp'), { mode: 'live', street: '11 Ash', members: { [U.builder]: 'builder', [U.builder2]: 'builder' }, memberUids: [U.builder, U.builder2],
        meta: { memberInfo: { [U.builder]: { rpRole: 'pm' }, [U.builder2]: { rpRole: 'owner' } } } });
      for (const [k, v] of Object.entries({
        lkGone: link(U.otherBuilder), lkGone2: link(U.otherBuilder), lkGone3: link(U.otherBuilder), lkPm: link(U.builder2), lkMine: link(U.builder),
        lkBig: link(U.builder2, { ctx: { punch: rows(0) } }), lkRp: link(U.builder, { siteId: 'liveLkRp' }),
        lkNoBy: link(undefined), lkOld: link(U.builder2, { siteId: undefined }), lkOldNull: link(U.builder2, { siteId: null }), lkOldBare: link(undefined, { siteId: undefined }),
        lkOver: link(U.builder2, { expires: Date.now() - day, revoked: true }), lkElse: link(U.stranger, { siteId: 'liveB' }),
      })) await setDoc(doc(sdb, 'packets/' + k), v);
    });
    const put = (d, k, v) => updateDoc(doc(d, 'packets/' + k), v);
    const shut = () => ({ expires: Date.now() - 1, revoked: true, siteDeleted: true });   /* what deleteSite sends */

    /* (1) the maker, while on the house and after */
    await INV('crew links: a builder on the house changes the link they made', put(db.otherBuilder, 'lkGone', { note: 'Bring the ladder', expires: soon() }), true);
    await INV('crew links: the owner takes that builder off the house', updateDoc(doc(db.builder, 'sites/liveLk'), {
      ['members.' + U.otherBuilder]: deleteField(), memberUids: arrayRemove(U.otherBuilder), ['meta.memberInfo.' + U.otherBuilder]: deleteField() }), true);
    await INV_LOGIC('crew links: the removed builder DENIED changing the link they made [gap today]', put(db.otherBuilder, 'lkGone', { note: 'Call me instead' }));
    await INV_LOGIC('crew links: ... DENIED making it last longer [gap today]', put(db.otherBuilder, 'lkGone', { expires: soon() }));
    await INV_LOGIC('crew links: ... DENIED taking the house off it', put(db.otherBuilder, 'lkGone', { siteId: deleteField() }));
    await INV_LOGIC('crew links: ... DENIED closing it as the owner does [gap today]', put(db.otherBuilder, 'lkGone', { revoked: true }));
    await INV('crew links: a builder still on the house brings a link with 40 punch items up to date', put(db.builder2, 'lkBig', Object.assign(link(U.builder2, { siteId: undefined, resp: undefined, q: undefined }), { ctx: { punch: rows(100) }, note: 'n', t: 2 })), true);
    await INV('crew links: the trade still answers on an open link', put(db.unauth, 'lkGone', { resp: { status: 'confirmed', t: 1 } }), true);

    /* (2) links from before a link named its house */
    await INV('crew links: an older link that names no house: its maker still changes it', put(db.builder2, 'lkOld', { note: 'Side door', expires: soon() }), true);
    await INV('crew links: ... and one whose house is null', put(db.builder2, 'lkOldNull', { note: 'Side door' }), true);
    await INV('crew links: ... and its maker still closes it', put(db.builder2, 'lkOld', { revoked: true }), true);
    await INV_LOGIC('crew links: ... another builder DENIED changing it', put(db.builder, 'lkOldNull', { note: 'x' }));
    await INV_LOGIC('crew links: ... the owner DENIED closing it (it names no house)', put(db.builder, 'lkOldNull', { revoked: true }));
    await INV_RULE('crew links: an older link with no maker and no house DENIED to everyone', put(db.builder, 'lkOldBare', { createdBy: U.builder }));

    /* (3) the owner closes any link on their house, and changes nothing else on it */
    await INV('crew links: the owner closes the removed builder\'s link [gap today]', put(db.builder, 'lkGone', { revoked: true }), true);
    await INV('crew links: the owner ends a teammate\'s link by its date alone [gap today]', put(db.builder, 'lkGone2', { expires: Date.now() - 1 }), true);
    await INV('crew links: the owner closes a teammate\'s link as deleting the house does [gap today]', put(db.builder, 'lkPm', shut()), true);
    await INV('crew links: the owner closes an older link with no maker [gap today]', put(db.builder, 'lkNoBy', { siteDeleted: true }), true);
    await INV('crew links: an owner by their role on the house closes a teammate\'s link [gap today]', put(db.builder2, 'lkRp', shut()), true);
    await INV_LOGIC('crew links: the owner DENIED any other change on a teammate\'s link', put(db.builder, 'lkBig', { revoked: true, note: 'x' }));
    await INV_LOGIC('crew links: the owner DENIED moving a teammate\'s link to another house', put(db.builder, 'lkBig', { siteId: 'liveLkRp' }));
    await INV_LOGIC('crew links: the owner DENIED taking over a teammate\'s link', put(db.builder, 'lkBig', { createdBy: U.builder, revoked: true }));
    await INV_LOGIC('crew links: the owner DENIED a link past 400 days', put(db.builder, 'lkBig', { expires: Date.now() + 500 * day }));
    await INV_LOGIC('crew links: the owner DENIED a revoked that is not yes or no', put(db.builder, 'lkBig', { revoked: 'yes' }));
    await INV_LOGIC('crew links: the owner DENIED opening a link that is over', put(db.builder, 'lkOver', { expires: soon(), revoked: false }));
    await INV_LOGIC('crew links: the owner DENIED closing a link on a house that is not theirs', put(db.builder, 'lkElse', { revoked: true }));
    for (const [who, d] of [['a builder who is not the owner', db.builder2], ['the crew', db.sub], ['the homeowner', db.client], ['a stranger', db.stranger], ['someone with no login', db.unauth]])
      await INV_LOGIC(`crew links: ${who} DENIED closing a link they did not make`, put(d, 'lkGone3', { revoked: true }));
    const anonOwner = testEnv.authenticatedContext(U.builder, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await INV_LOGIC('crew links: an anonymous session DENIED closing a link even with the owner\'s uid', put(anonOwner, 'lkGone3', { revoked: true }));
  }

  /* ══════════ Crew links on a read-only house ══════════
     No builder makes or changes a crew link while the house is read-only (bill.open false), as with every other record a
     builder writes. Closing one still works, whoever may close it today, and so does everything the trade does on the link. */
  {
    const day = 864e5, soon = () => Date.now() + 30 * day;
    const PM = U.builder2, OWN = U.builder;
    const Q1 = { text: 'Which valve?', t: 1791000000000 }, Q2 = { text: 'Which side is the drain?', t: 1791000000001 };
    const link = (h, by, over) => { const o = Object.assign({ createdBy: by, siteId: h, expires: soon(), resp: null, q: [Q1], sub: 'Clearwater Plumbing', site: '14 Ash', signed: true, stale: false, specAt: 'sp1' }, over || {});
      Object.keys(o).forEach((k) => { if (o[k] === undefined) delete o[k]; }); return o; };
    const rows = (from) => Array.from({ length: 40 }, (_, i) => ({ id: 'p' + (from + i), room: 'Hall', text: 'Item ' + i, doneWhen: 'Painted', state: 'open', sentBackNote: '' }));
    const HOUSES = [['liveLkNone', undefined, 'a house with no bill'], ['liveLkOpen', { org: 'orgBill', open: true }, 'an open house'], ['liveLkRo', { org: 'orgBill', open: false }, 'a read-only house']];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      const members = { [OWN]: 'builder', [PM]: 'builder', [U.sub]: 'sub', [U.client]: 'client' };
      const meta = { memberInfo: { [OWN]: { name: 'Dean Walsh', rpRole: 'owner' }, [PM]: { name: 'Pat PM', rpRole: 'pm' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' }, [U.client]: { name: 'Ana Ruiz' } } };
      for (const [h, bill] of HOUSES) {
        await setDoc(doc(sdb, 'sites/' + h), Object.assign({ mode: 'live', street: '14 Ash', members, memberUids: Object.keys(members), meta }, bill ? { bill } : {}));
        for (const [k, v] of Object.entries({
          pm: link(h, PM), own: link(h, OWN), big: link(h, PM, { ctx: { punch: rows(0) } }), noBy: link(h, undefined), guest: link(h, PM),
          shutPm: link(h, PM, { revoked: true }), shutPm2: link(h, PM, { siteDeleted: true }), del: link(h, PM),
          pmEnd1: link(h, PM), pmEnd2: link(h, PM), pmEnd3: link(h, PM), ownEnd: link(h, OWN),
          ownsEnd1: link(h, PM), ownsEnd2: link(h, PM), ownsEnd3: link(h, PM), ownsEnd4: link(h, undefined),
        })) await setDoc(doc(sdb, `packets/${h}_${k}`), v);
      }
    });
    const shut = () => ({ expires: Date.now() - 1, revoked: true, siteDeleted: true });   /* what deleteSite sends */
    for (const [h, , where] of HOUSES) {
      const ro = h === 'liveLkRo';
      const put = (d, k, v) => updateDoc(doc(d, `packets/${h}_${k}`), v);
      const make = (d, k, by) => setDoc(doc(d, `packets/${h}_${k}`), link(h, by, { q: [] }));
      /* the same write on all three houses: taken on the first two (which proves the write is a good one), refused on the read-only one */
      const change = (n, go) => ro ? INV_LOGIC(`crew links, ${where}: ${n} DENIED`, go()) : INV(`crew links, ${where}: ${n}`, go(), true);
      const create = (n, go) => ro ? INV_LOGIC_CREATE(`crew links, ${where}: ${n} DENIED`, go()) : INV(`crew links, ${where}: ${n}`, go(), true);
      const still = (n, go) => INV(`crew links, ${where}: ${n}`, go(), true);

      /* (1) a new link */
      await create('the owner makes a link', () => make(db.builder, 'newOwn', OWN));
      await create('a teammate makes a link', () => make(db.builder2, 'newPm', PM));

      /* (2) a change to one */
      await change('its maker changes the note', () => put(db.builder2, 'pm', { note: 'Bring the ladder' }));
      await change('the owner changes a link they made', () => put(db.builder, 'own', { note: 'Bring the ladder' }));
      await change('its maker brings 40 punch items up to date', () => put(db.builder2, 'big', { ctx: { punch: rows(100) }, note: 'n', t: 2 }));
      await change('its maker makes it last longer', () => put(db.builder2, 'pm', { expires: soon() + day }));
      await change('the owner makes a teammate\'s link last longer', () => put(db.builder, 'pm', { expires: soon() + 2 * day }));
      await change('its maker opens a closed link again', () => put(db.builder2, 'shutPm', { revoked: false }));
      await change('the owner opens a teammate\'s closed link again', () => put(db.builder, 'shutPm2', { siteDeleted: false }));
      await change('its maker closes it and changes the note in one save', () => put(db.builder2, 'pmEnd1', { revoked: true, note: 'x' }));
      await change('a builder takes over an older link with no maker', () => put(db.builder2, 'noBy', { createdBy: PM, note: 'x' }));
      await change('its maker answers a question on it', () => put(db.builder2, 'pm', { q: [Object.assign({ a: 'The Delta one', at: 1791000000002 }, Q1)] }));
      await change('another builder on the house answers a question on it', () => put(db.builder, 'pm', { q: [Object.assign({ a: 'The Moen one', at: 1791000000003 }, Q1)] }));

      /* (3) closing one: by its maker, by the owner, in each shape a close takes */
      await still('its maker closes it as deleting the house does', () => put(db.builder2, 'pmEnd2', shut()));
      await still('its maker closes it (revoked alone)', () => put(db.builder2, 'pmEnd3', { revoked: true }));
      await still('its maker ends it by its date alone', () => put(db.builder2, 'pm', { expires: Date.now() - 1 }));
      await still('the owner closes a link they made', () => put(db.builder, 'ownEnd', { revoked: true }));
      await still('the owner closes a teammate\'s link as deleting the house does', () => put(db.builder, 'ownsEnd1', shut()));
      await still('the owner closes a teammate\'s link (revoked alone)', () => put(db.builder, 'ownsEnd2', { revoked: true }));
      await still('the owner ends a teammate\'s link by its date alone', () => put(db.builder, 'ownsEnd3', { expires: Date.now() - 1 }));
      await still('the owner closes an older link with no maker', () => put(db.builder, 'ownsEnd4', { siteDeleted: true }));
      await still('its maker deletes it, which ends it too', () => deleteDoc(doc(db.builder2, `packets/${h}_del`)));

      /* (4) the trade, with no login, on a link that is still open */
      await still('the trade opens it', () => getDoc(doc(db.unauth, `packets/${h}_guest`)));
      await still('the trade answers the dates', () => put(db.unauth, 'guest', { resp: { status: 'confirmed', t: 1 } }));
      await still('the trade asks a question', () => put(db.unauth, 'guest', { q: arrayUnion(Q2) }));
      await still('the trade confirms the instructions', () => put(db.unauth, 'guest', { work: { fp: 'sp1', ack: { at: 1 } } }));
    }
  }

  /* ══════════ The homeowner's look-only link ══════════
     The link opens photos and crew days with no sign-in, so whoever holds it has no login here. Approving stays signed in: the
     same three writes the homeowner makes are refused to someone signed out, and to a session with no account. The link's own
     record (homeownerLinks/{siteId}) is the server's alone. */
  {
    const h = 'liveHoLink';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const sdb = ctx.firestore();
      await setDoc(doc(sdb, `sites/${h}`), { mode: 'live', id: h, street: h, members: { [U.builder]: 'builder', [U.sub]: 'sub', [U.client]: 'client' },
        memberUids: [U.builder, U.sub, U.client], meta: { hoCal: true, memberInfo: { [U.client]: { name: 'Ana Ruiz' }, [U.sub]: { name: 'Clearwater Plumbing', trade: 'plumb' } } }, updatedAt: 1 });
      await setDoc(doc(sdb, `sites/${h}/consent/${U.client}`), { byUid: U.client, at: 1, agreed: true, textV: 'v1' });
      await setDoc(doc(sdb, `sites/${h}/inv/inv_r1`), INV_DOC());
      await setDoc(doc(sdb, `sites/${h}/sel/k1`), selDoc());
      await setDoc(doc(sdb, `sites/${h}/selm/k1`), SELM_DOC({ selId: 'k1' }));
      await setDoc(doc(sdb, `sites/${h}/co/c1`), { data: { id: 'c1', title: 'Add a window', amountC: 500000, kind: 'change', status: 'sent', rev: 1, no: 1,
        sentBy: U.builder, sentAt: 1, sentName: 'Dean Walsh', sentRole: 'builder', verifiedRev: 1, verifiedTotal: 500000,
        verifiedSentence: 'This adds $5,000.00 to your contract.' }, updatedAt: 1, updatedBy: 'devB', byUid: U.builder, at: 1, appV: '2.470.0' });
      await setDoc(doc(sdb, `homeownerLinks/${h}`), { siteId: h, token: 'tkTEST', ref: 'rfTEST', key: 'kyTEST', builders: [U.builder], homeowners: [U.client], madeAt: 1, textedAt: 1 });
    });
    const APPROVALS = [
      ['a selection', (d) => approveBatch(d, 'k1', { site: h })],
      ['an invoice', (d) => setDoc(doc(d, `sites/${h}/inv/inv_r1`), Object.assign({
        data: { status: 'approved', approvedAt: 1791130000000, approvedTotal: 18500, approvedBy: 'Ana Ruiz' }, updatedAt: 2, updatedBy: 'dev-client' }, A2S(U.client)), { merge: true })],
      ['a change order', (d) => setDoc(doc(d, `sites/${h}/co/c1`), Object.assign({
        data: { status: 'approved', decidedAt: serverTimestamp(), decidedBy: U.client, decidedRev: 1, decidedName: 'Ana Ruiz', decidedRole: 'client',
          sentence: 'This adds $5,000.00 to your contract.' }, updatedAt: 2, updatedBy: 'devH' },
        { byUid: U.client, at: serverTimestamp(), appV: '2.574.0', tappedAt: 1791400000000 }), { merge: true })],
    ];
    const noAccount = testEnv.authenticatedContext('anon-viewer', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    for (const [what, go] of APPROVALS) {
      await INV(`homeowner link: signed-out viewers cannot approve (${what})`, go(db.unauth), false);
      await INV(`homeowner link: signed-out viewers cannot approve (${what}, a session with no account)`, go(noAccount), false);
    }
    await INV('homeowner link: signed-out viewers cannot approve (a selection with no proof beside it)', updateDoc(doc(db.unauth, `sites/${h}/sel/k1`), { 'data.approved': true, updatedAt: 2 }), false);
    /* the same writes, signed in as the homeowner, go through: so it is the missing sign-in that refused them */
    for (const [what, go] of APPROVALS) await INV(`homeowner link: the signed-in homeowner still approves (${what})`, go(db.client), true);
    const lk = (d) => doc(d, `homeownerLinks/${h}`);
    for (const [w, d] of [['the owner', db.builder], ['the crew', db.sub], ['the homeowner', db.client], ['a stranger', db.stranger], ['someone signed out', db.unauth]]) {
      await INV(`homeowner link: ${w} DENIED reading the link record`, getDoc(lk(d)), false);
      await INV(`homeowner link: ${w} DENIED looking for link records`, getDocs(collection(d, 'homeownerLinks')), false);
      await INV(`homeowner link: ${w} DENIED changing the link record`, updateDoc(lk(d), { textedAt: 2 }), false);
      await INV(`homeowner link: ${w} DENIED making a link record`, setDoc(doc(d, 'homeownerLinks/liveA'), { token: 'x' }), false);
    }
  }

  /* ---------- report ---------- */
  await testEnv.cleanup();
  const bad = results.filter(r => !r.ok);
  const inv = results.filter(r => r.tier === 'INVARIANT');
  const gaps = results.filter(r => r.tier === 'GAP');
  console.log(`\nrulescheck [${NEXT ? 'NEXT (staging)' : 'PRODUCTION'}]: ${inv.length} invariants + ${gaps.length} documented-gap assertions across 6 personas`);
  if (!HAS_ST) console.log('STORAGE: SKIPPED - ' + ST_RULES + ' is not in the tree, so nothing about uploads or file reads is proven here.');
  console.log('Documented gaps asserted as current deployed behavior:');
  gaps.forEach(g => console.log('  ~ ' + g.name));
  if (bad.length) {
    console.log('FAIL:');
    bad.forEach(b => console.log(`  x [${b.tier}] ${b.name}${b.err ? ' — ' + b.err : ''}`));
    process.exit(1);
  }
  console.log('PASS: every invariant holds; every documented gap behaves exactly as recorded.');
  process.exit(0);
}

main().catch(e => { console.error('\nHARNESS ERROR:', e); process.exit(1); });
