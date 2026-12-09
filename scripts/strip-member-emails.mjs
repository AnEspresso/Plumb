#!/usr/bin/env node
/**
 * One-time: take every member's email off every house record (2.581.0, Peter 12/9, Priority 1).
 *
 * Why: every crew and homeowner on a house can read its house record (sites/{id} meta). Until 2.581.0 the invite claim
 * stamp (functions/lib/claimStamp.js) and the builder's phone wrote each member's email into meta.memberInfo.<uid>.email,
 * so everyone on the house could read everyone's email. The app does not need it: a member's own email comes from their
 * sign-in (Firebase Auth). 2.581.0 stops writing it. This removes the copies already there.
 *
 * It removes one field per member per house: meta.memberInfo.<uid>.email (and memberInfo.<uid>.email at the top of the
 * house document, where an older version put a copy). Nothing else: never members, never a name, role, trade, crew slot
 * or money gate, never a record under the house, never money (the money guard refuses it).
 *
 * Dry run unless STRIP_CONFIRM=1 (the workflow sets it only when Peter types WRITE). It prints house streets and counts
 * only: never an email and never a full uid. Safe to run again: a house with no email left is skipped. A builder phone
 * still on 2.580.0 or older can write an email back when a person joins; running this again removes it.
 *
 *   node scripts/strip-member-emails.mjs              dry run (needs GOOGLE_APPLICATION_CREDENTIALS, or FIRESTORE_EMULATOR_HOST)
 *   STRIP_CONFIRM=1 node scripts/strip-member-emails.mjs   writes
 *   node scripts/strip-member-emails.mjs --self-test  checks the plan on made-up houses (no database)
 */
import { pathToFileURL } from 'url';

/* ---- pure: what would change on one house ---- */
export function emailPathsOf(data) {
  data = data || {};
  const out = [];
  const scan = (mi, root) => {
    if (!mi || typeof mi !== 'object' || Array.isArray(mi)) return;
    for (const uid of Object.keys(mi).sort()) {
      const x = mi[uid];
      if (x && typeof x === 'object' && !Array.isArray(x) && Object.prototype.hasOwnProperty.call(x, 'email')) out.push(root.concat([uid, 'email']));
    }
  };
  scan((data.meta || {}).memberInfo, ['meta', 'memberInfo']);
  scan(data.memberInfo, ['memberInfo']);
  return out;
}
export function labelOf(id, data) {
  const meta = (data && data.meta) || {};
  return String(meta.street || meta.name || (data && (data.street || data.name)) || ('house ' + String(id).slice(0, 6)));
}
/* every house with at least one email, as [{id, label, paths}] (paths: field paths as arrays of segments) */
export function planStrip(houses) {
  const plan = [];
  for (const h of houses || []) {
    const paths = emailPathsOf(h.data);
    if (paths.length) plan.push({ id: h.id, label: labelOf(h.id, h.data), paths });
  }
  return plan;
}
/* what is printed for one path: the uid cut to 6 characters, never the email */
export function showPath(p) { return p.slice(0, -2).join('.') + '.' + String(p[p.length - 2]).slice(0, 6) + '….email'; }

function selfTest() {
  const assert = (c, m) => { if (!c) { console.error('self-test FAIL: ' + m); process.exit(1); } };
  const houses = [
    { id: 'h1', data: { meta: { street: '88 Clear Ct', memberInfo: { uB: { name: 'Dean', rpRole: 'owner' }, uS: { name: 'Clearwater', trade: 'plumb', subId: 's1', email: 'crew@example.com' }, uH: { name: 'Ana', email: 'ana@example.com' } } } } },
    { id: 'h2', data: { meta: { street: '9 Oak', memberInfo: { uB: { name: 'Dean' } } } } },
    { id: 'h3', data: { meta: { name: 'Lot 4', memberInfo: { uX: { email: '' } } }, memberInfo: { uX: { name: 'Old', email: 'old@example.com' } } } },
    { id: 'h4', data: { meta: {} } },
    { id: 'h5', data: null },
  ];
  const plan = planStrip(houses);
  assert(plan.length === 2, 'only houses with an email are planned');
  assert(JSON.stringify(plan[0].paths) === JSON.stringify([['meta', 'memberInfo', 'uH', 'email'], ['meta', 'memberInfo', 'uS', 'email']]), 'one path per member who has an email');
  assert(plan[0].label === '88 Clear Ct' && plan[1].label === 'Lot 4', 'labels are the street or name');
  assert(JSON.stringify(plan[1].paths) === JSON.stringify([['meta', 'memberInfo', 'uX', 'email'], ['memberInfo', 'uX', 'email']]), 'an empty email and the top-level copy are removed too');
  assert(plan.every((p) => p.paths.every((x) => x[x.length - 1] === 'email' && x.indexOf('members') < 0)), 'only email fields, never members');
  const shown = plan.map((p) => p.paths.map(showPath).join(' ')).join(' ');
  assert(!/@/.test(shown) && !/example/.test(shown), 'nothing printed carries an email');
  console.log('strip-member-emails self-test: ok');
}

async function main() {
  if (process.argv.includes('--self-test')) { selfTest(); return; }
  const { initializeApp, applicationDefault } = await import('firebase-admin/app');
  const firestoreModule = await import('firebase-admin/firestore');
  const { getFirestore, FieldPath, FieldValue } = firestoreModule;
  const { installMoneyGuard } = await import('./lib/moneyGuard.mjs');
  const emulator = !!process.env.FIRESTORE_EMULATOR_HOST;
  initializeApp(emulator ? { projectId: process.env.GCLOUD_PROJECT || 'demo-plumb-rules' }
                         : { credential: applicationDefault(), projectId: 'plumb-467a0' });
  installMoneyGuard(firestoreModule);   // M-16: repair scripts never write money
  const db = getFirestore();
  const confirm = process.env.STRIP_CONFIRM === '1';

  const snap = await db.collection('sites').get();
  const refs = {};
  const houses = snap.docs.map((d) => { refs[d.id] = d.ref; return { id: d.id, data: d.data() || {} }; });
  const plan = planStrip(houses);
  const n = plan.reduce((a, p) => a + p.paths.length, 0);

  console.log(confirm ? 'WRITING' : 'DRY RUN (type WRITE in the workflow to change live data)');
  console.log(`${houses.length} house${houses.length === 1 ? '' : 's'} read, ${plan.length} with member emails, ${n} email${n === 1 ? '' : 's'} to remove\n`);
  for (const p of plan) console.log(`  ${p.label} · ${p.paths.length} · ${p.paths.map(showPath).join(', ')}`);

  if (!confirm) return;
  let done = 0;
  for (const p of plan) {
    const args = [];
    for (const path of p.paths) args.push(new FieldPath(...path), FieldValue.delete());
    await refs[p.id].update(...args);
    done += p.paths.length;
  }
  /* read every house again: nothing may be left */
  const again = planStrip((await db.collection('sites').get()).docs.map((d) => ({ id: d.id, data: d.data() || {} })));
  console.log(`\nremoved ${done} email${done === 1 ? '' : 's'} from ${plan.length} house${plan.length === 1 ? '' : 's'}`);
  console.log(again.length ? `NOT CLEAN: ${again.length} house(s) still carry an email (a phone wrote one back meanwhile): run again` : 'verified: no house carries a member email');
  if (again.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('strip-member-emails: ' + String((e && e.message) || e)); process.exit(1); });
}
