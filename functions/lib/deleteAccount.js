/* lib/deleteAccount.js — the whole account-erasure lifecycle, server-side.
   One entry point, two phases:
     preview (confirm=false): reports what deletion will touch — houses where the
       user is the only builder (F5: kept read-only 90 days, then erased), memberships everywhere else
       (stripped, the house stays), QuickBooks.
     execute (confirm=true): does it, in crash-safe order. The Auth user is
       deleted LAST so a run that dies partway can simply be retried while the
       person is still signed in; every step is a re-runnable query, not a
       one-shot. Admin SDK bypasses security rules by design — this is the only
       path that can honor `allow delete: if false` docs. */
'use strict';
const { FieldValue } = require('firebase-admin/firestore');
const { logWarning } = require('./logError');
const qbo = require('./qbo');
const { eraseHouseLinks } = require('./packetRetire');

/* Live members map shape is members[uid]='builder'|'sub'|'client' (strings);
   an older object shape {role:...} is tolerated — same posture as requireBuilder. */
function roleOf(members, uid) {
  const m = (members || {})[uid];
  if (m == null) return null;
  return String(typeof m === 'string' ? m : (m.role || '')).toLowerCase();
}
function isBuilderRole(r) { return r === 'builder'; }  // strict: ambiguity strips membership, never cascades
/* #2 (pre-launch review): a house is erased with an account only when that
   person is its one and only builder. A teammate leaving, or an owner leaving a
   house other builders still run, just steps off it; the house, its records
   and everyone else stay. */
function soleBuilder(members, uid) {
  if (!isBuilderRole(roleOf(members, uid))) return false;
  return !Object.keys(members || {}).some(u => u !== uid && isBuilderRole(roleOf(members, u)));
}
/* Every place a membership lives: the top-level copies the rules read, and the
   meta copies the claim stamp and the app write (#16: meta.memberInfo holds the
   name and email; meta.members would put the role back on the next push). */
function stripPatch(uid) {
  return {
    memberUids: FieldValue.arrayRemove(uid),
    ['members.' + uid]: FieldValue.delete(),
    ['memberInfo.' + uid]: FieldValue.delete(),
    ['meta.members.' + uid]: FieldValue.delete(),
    ['meta.memberInfo.' + uid]: FieldValue.delete(),
  };
}

/* A cleanup step that fails must not stop the erasure (later steps and the Auth
   delete still run, as before), but it must not vanish either (P2-5). Each one
   is written to the function's own log at ERROR severity (console -> Cloud
   Logging, which Cloud Functions already collects; no new service), and the
   step names come back as cleanupFailed. Tests pass their own `log`. */
function defaultLog(entry) {
  console.error(JSON.stringify(Object.assign({ severity: 'ERROR', message: 'deleteAccount: cleanup step failed' }, entry)));
}
function stepFailed(log, failed, uid, step, e) {
  failed.push(step);
  try { log({ step, uid, error: String((e && e.message) || e).slice(0, 300) }); } catch (_) {}
}

async function deleteCollectionDocs(db, collRef, pageSize) {
  for (;;) {
    const snap = await collRef.limit(pageSize || 300).get();
    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < (pageSize || 300)) return;
  }
}

/* Destroy one site the user builds: tombstone first (other live devices drop
   it through the existing deleted-flag pathway), then every subcollection
   (enumerated, not hardcoded — survives new record types), Storage files under
   the site's prefix, its closed crew links (#519), then the doc itself. */
async function cascadeSite(db, bucket, doc, onFail) {
  const fail = onFail || (() => {});
  const data = doc.data() || {};
  /* cloud site docs carry the project under `meta`; receivers drop a site when
     meta.deleted appears — the same tombstone pathway deleteSite uses */
  try { await doc.ref.set({ meta: { deleted: Date.now() }, updatedAt: Date.now(), updatedBy: 'server' }, { merge: true }); } catch (e) { fail('site tombstone', e); }
  const colls = await doc.ref.listCollections();
  for (const c of colls) await deleteCollectionDocs(db, c);
  if (bucket) {
    try { await bucket.deleteFiles({ prefix: (data.mode || 'live') + '/sites/' + doc.id + '/' }); }
    catch (e) { fail('storage files', e); /* best-effort: files without a live site doc are unreachable via rules */ }
  }
  await eraseHouseLinks(db, doc.id);   /* a failure leaves the house doc, so the next run finishes it */
  await doc.ref.delete();
}

/* MB9: a company's QuickBooks connection (qb/{orgId}) belongs to the company, not to whoever connected it. When one
   builder deletes their account and another builder stays in the company, the connection stays and keeps working; only
   their name comes off it (Settings then says "Connected for your company"). When they were the company's last builder,
   the connection is deleted with them. The companies looked at: those their houses name, and any whose connection they
   made. Answers [{orgId, live, drop, mine, member}]; a lookup that fails is left alone (never deleted on a guess). */
async function companyQb(db, uid, siteDocs) {
  const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;
  const ids = new Set();
  for (const d of siteDocs || []) { const o = String((((d.data() || {}).meta) || {}).org || ''); if (ORG_ID.test(o)) ids.add(o); }
  try {
    const mine = await db.collection('qb').where('connectedByUid', '==', uid).get();
    for (const d of mine.docs || []) if (ORG_ID.test(String(d.id))) ids.add(String(d.id));
  } catch (e) { logWarning('deleteAccount', 'company-quickbooks-lookup', { step: 'connectedBy' }); }   /* the companies their houses name are still checked */
  ids.delete(uid);
  const out = [];
  for (const orgId of ids) {
    try {
      const [q, o] = await Promise.all([db.collection('qb').doc(orgId).get(), db.collection('orgs').doc(orgId).get()]);
      const org = o.exists ? (o.data() || {}) : {};
      const members = org.members || {};
      const member = members[uid] === 'builder';
      if (!q.exists) { if (member) out.push({ orgId, live: false, drop: false, mine: false, member }); continue; }
      const t = q.data() || {};
      if (!member && t.connectedByUid !== uid) continue;   // not their company: never touched
      const others = Object.keys(members).some(u => u !== uid && members[u] === 'builder');
      out.push({ orgId, live: !!t.refreshToken, drop: !others, mine: t.connectedByUid === uid, member });
    } catch (e) { logWarning('deleteAccount', 'company-quickbooks-lookup', { step: 'company' }); }   /* left as it is */
  }
  return out;
}

/* #519: end a QuickBooks connection the way Disconnect does: revoked at Intuit (best effort), then deleted either way.
   Revoking ends every SitePlumb connection to that QuickBooks company, so when one that is not going (key not in `going`)
   uses the same company, or that cannot be checked, the tokens are only deleted. */
async function endQb(db, key, going) {
  const ref = db.collection('qb').doc(key);
  const s = await ref.get();
  if (!s.exists) return;
  const t = s.data() || {};
  let shared = true;
  try {
    const same = await db.collection('qb').where('realmId', '==', String(t.realmId || '')).get();
    shared = same.docs.some(d => !going.includes(d.id) && !!(d.data() || {}).refreshToken);
  } catch (e) { logWarning('deleteAccount', 'quickbooks-shared-lookup'); }
  if (shared) { await ref.delete(); return; }
  const r = await qbo.disconnect(db, key);
  if (t.refreshToken && !r.revoked) logWarning('deleteAccount', 'quickbooks-not-revoked');
}

async function deleteAccount(db, authAdmin, bucket, uid, confirm, email, log, hooks) {
  const retire = require('./houseRetire');
  const now = (hooks && hooks.now) || Date.now();
  const snap = await db.collection('sites').where('memberUids', 'array-contains', uid).get();
  const owned = [], memberOf = [];
  for (const d of snap.docs) {
    (soleBuilder((d.data() || {}).members, uid) ? owned : memberOf).push(d);
  }
  const qbSnap = await db.collection('qb').doc(uid).get();
  const qbCo = await companyQb(db, uid, snap.docs);
  const preview = {
    ownedSites: owned.map(d => { const x = d.data() || {}; const m = x.meta || {};
      return m.street || m.name || x.street || x.name || d.id; }),
    ownedIds: owned.map(d => d.id),
    keepDays: retire.RETIRE_DAYS,   /* F5: houses stay read-only this long, then are erased */
    memberSites: memberOf.length,
    qb: !!(qbSnap.exists && (qbSnap.data() || {}).refreshToken) || qbCo.some(c => c.drop && c.live),
  };
  /* Billing PR 4: a company owner with a plan sees Agency's line on the sheet. A lookup failure never blocks the preview. */
  if (hooks && hooks.plans) {
    try { preview.plan = !!(await hooks.plans.preview(uid)); } catch (_) { preview.plan = false; }
  }
  if (!confirm) return { ok: true, preview };
  const failed = [], lg = log || defaultLog; let archivedCount = 0, retiredCount = 0;
  const fail = step => e => stepFailed(lg, failed, uid, step, e);

  /* 0 · Billing PR 4: end the company's plan first ("Your plan ends now. We don't refund the current month.").
        A plan that couldn't be ended is logged at ERROR and returned in cleanupFailed, so it can be ended by hand
        in Stripe the same day; the account is still deleted, as the person asked. */
  if (hooks && hooks.plans) {
    try { await hooks.plans.cancel(uid); } catch (e) { fail('billing plan')(e); }
  }

  /* 1 · sites they build alone.
        F5 (Peter, 12/19/2026): a live house is never erased the same day. It stays read-only for the homeowner and
        crews for 90 days (lib/houseRetire.js), and the daily check erases it after that. An error here aborts the run
        before anything is destroyed (the Auth user is still there, so it can simply be retried).
        A house the builder had already deleted (tombstoned) is erased as before.
        M-11 (dormant): a hook may archive a deleted house that has sent money instead of erasing it. */
  for (const d of owned) {
    if (!((d.data() || {}).meta || {}).deleted) { await retire.retireSite(db, d, uid, { email }, now); retiredCount++; continue; }
    if (hooks && hooks.archive && await hooks.archive(d, uid)) { archivedCount++; continue; }
    await cascadeSite(db, bucket, d, (step, e) => stepFailed(lg, failed, uid, step + ' (' + d.id + ')', e));
  }

  /* 2 · sites they merely belong to: strip the identity, leave the project */
  for (const d of memberOf) {
    await d.ref.update(stripPatch(uid));
  }

  /* 2b · #519: the crew list and team invites of a company this was the last builder of (read before step 3 takes them off
          it). The record stays (without them): the rules let anyone create a missing company id, and that would open the
          old company's Stripe page to them. */
  try {
    for (const d of (await db.collection('orgs').where('members.' + uid, '==', 'builder').get()).docs) {
      const m = (d.data() || {}).members || {};
      if (!Object.keys(m).some(u => u !== uid && m[u] === 'builder')) await d.ref.update({ prefs: FieldValue.delete(), teamInvites: FieldValue.delete() });
    }
  } catch (e) { fail('company crew list')(e); }

  /* 3 · QuickBooks: this login's own connection (from before MB9), and MB9 company connections (see companyQb).
        #519: revoked at Intuit too (endQb), not only forgotten here */
  const qbGoing = [uid].concat(qbCo.filter(c => c.drop).map(c => c.orgId));
  try { await endQb(db, uid, qbGoing); } catch (e) { fail('quickbooks tokens')(e); }
  for (const c of qbCo) {
    try {
      if (c.drop) await endQb(db, c.orgId, qbGoing);
      else if (c.mine) await db.collection('qb').doc(c.orgId).update({ connectedByUid: FieldValue.delete(), connectedByName: FieldValue.delete() });
    } catch (e) { fail('company quickbooks (' + c.orgId + ')')(e); }
    /* they leave the company record too, with their Money there, so the next person who leaves is counted right */
    if (c.member) { try { await db.collection('orgs').doc(c.orgId).update({ ['members.' + uid]: FieldValue.delete(), ['moneyCo.' + uid]: FieldValue.delete() }); } catch (e) { fail('company member (' + c.orgId + ')')(e); } }
  }

  /* 4 · diagnostics stamped with this uid (device docs + their event trails) */
  try {
    const tel = await db.collection('telemetry').where('uid', '==', uid).get();
    for (const d of tel.docs) {
      await deleteCollectionDocs(db, d.ref.collection('events'));
      await d.ref.delete();
    }
  } catch (e) { fail('diagnostics')(e); }

  /* 4b · item 4: problem reports they sent from the app (reports/{uid}_{id}, their words and their uid) */
  try {
    const reps = await db.collection('reports').where('uid', '==', uid).get();
    for (const d of reps.docs) await d.ref.delete();
  } catch (e) { fail('problem reports')(e); }

  /* 5 · invite claims carrying their email (best-effort — needs a
        collection-group index; silently skipped where absent) */
  if (email) {
    try {
      const cg = await db.collectionGroup('claims').where('email', '==', email).get();
      for (const d of cg.docs) await d.ref.delete();
    } catch (e) { fail('invite claims')(e); }
  }

  /* 5b · join-screen previews of invites they sent (they carry the builder's name) */
  try {
    const sent = await db.collection('invites').where('createdBy', '==', uid).get();
    for (const d of sent.docs) await db.collection('invitePreviews').doc(d.id).delete();
  } catch (e) { fail('invite previews')(e); }

  /* 6 · profile doc (name, email, push tokens live here) */
  try { await db.collection('users').doc(uid).delete(); } catch (e) { fail('profile')(e); }

  /* 7 · the Auth user itself — last, so any earlier failure is retryable */
  await authAdmin.deleteUser(uid);

  const out = { ok: true, deleted: { sites: owned.length - archivedCount - retiredCount, memberships: memberOf.length } };
  if (archivedCount) out.archived = archivedCount;
  if (retiredCount) out.retired = retiredCount;
  if (failed.length) out.cleanupFailed = failed;
  return out;
}

module.exports = { deleteAccount, cascadeSite, roleOf, isBuilderRole, soleBuilder, stripPatch, companyQb };
