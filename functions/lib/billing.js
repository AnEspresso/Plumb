'use strict';
/* Billing PR 2 (Peter, Dec 13 2026): the server keeps the house count and decides which houses are open.
   - The first house a company ever starts is free for good. Starting a second house ever needs a plan.
   - The count never goes down: a finished, archived or deleted house still counts (billingHouses/{siteId} stays).
   - Free houses are also counted per login (billingUsers/{uid}), so a second company record on the same login
     gets no second free house. A house naming a company its creator is not a builder in counts toward the login.
   - Dormant until Peter turns it on: settings/billing { mode } is 'off' (or missing): nothing happens;
     'count': counts and the free house are recorded, houses are left alone; 'live': also stamps bill = { org, open }.
   Pure logic on a Firestore-like db (doc(path), runTransaction), so it is tested in plain node (billing.test.js). */

const MODES = ['off', 'count', 'live'];
const ALWAYS_OPEN = ['subscribed', 'founding', 'pastDue'];   /* pastDue: payment failing, Stripe still retrying */

async function readMode(db) {
  const s = await db.doc('settings/billing').get();
  const m = s.exists ? (s.data() || {}).mode : null;
  return MODES.indexOf(m) >= 0 ? m : 'off';
}

function builders(site) {
  const m = (site && site.members) || {};
  return Object.keys(m).filter((u) => m[u] === 'builder');
}

/* Who started the house: the signed-in account that created it, else the saver stamped on it, else its only builder. */
function creatorOf(site, authId) {
  const b = builders(site);
  if (authId && b.indexOf(authId) >= 0) return authId;
  const saver = site && site.updatedByUid;
  if (saver && b.indexOf(saver) >= 0) return saver;
  return b.length === 1 ? b[0] : null;
}

/* Which record the house counts toward: the company it names, only if its creator is a builder in that company. */
function resolveOrg(site, creator, org) {
  const id = site && site.meta && site.meta.org;
  if (id && org && org.members && org.members[creator] === 'builder') return { kind: 'org', id: String(id) };
  return { kind: 'login', id: creator };
}

function houseOpen(b, siteId, now) {
  if (!b) return false;
  const first = !!b.firstHouse && b.firstHouse === siteId;
  const s = b.state;
  if (ALWAYS_OPEN.indexOf(s) >= 0) return true;
  if (s === 'comp') return b.compUntil == null || now < b.compUntil || first;
  if (s === 'startedWhileFree') return b.noticeEnds == null || now < b.noticeEnds || first;
  return first;   /* free, ended, or anything unknown: only the free first house */
}

async function onHouseCreated(db, siteId, site, opt) {
  const o = opt || {};
  const now = o.now || Date.now();
  const mode = o.mode || await readMode(db);
  if (mode === 'off') return { skipped: 'off' };
  if (!site || site.mode === 'demo') return { skipped: 'not-live' };
  const creator = creatorOf(site, o.authId || null);
  if (!creator) return { skipped: 'no-creator' };
  const orgId = site.meta && site.meta.org ? String(site.meta.org) : null;

  return db.runTransaction(async (tx) => {
    const markRef = db.doc('billingHouses/' + siteId);
    const userRef = db.doc('billingUsers/' + creator);
    const siteRef = db.doc('sites/' + siteId);
    const mark = await tx.get(markRef);
    if (mark.exists) return { skipped: 'counted' };
    const orgSnap = orgId ? await tx.get(db.doc('orgs/' + orgId)) : null;
    const target = resolveOrg(site, creator, orgSnap && orgSnap.exists ? orgSnap.data() : null);
    const userSnap = await tx.get(userRef);
    const live = await tx.get(siteRef);
    const user = userSnap.exists ? userSnap.data() : null;
    const u = { housesStarted: ((user && user.housesStarted) || 0) + 1 };
    if (!user) u.state = 'free';
    let open, free, billOrg = null;

    if (target.kind === 'org') {
      const bRef = db.doc('billing/' + target.id);
      const bSnap = await tx.get(bRef);
      const b = bSnap.exists ? bSnap.data() : null;
      free = !(b && b.housesStarted > 0) && !(user && user.firstHouse);
      const nb = { housesStarted: ((b && b.housesStarted) || 0) + 1, updatedAt: now };
      if (!b) { nb.state = 'free'; nb.firstHouse = free ? siteId : null; nb.createdAt = now; }
      else if (free) nb.firstHouse = siteId;
      tx.set(bRef, nb, { merge: true });
      open = houseOpen(Object.assign({}, b || {}, nb), siteId, now);
      billOrg = target.id;
    } else {
      free = !(user && user.firstHouse);
      open = houseOpen(Object.assign({ state: 'free' }, user || {}, u, free ? { firstHouse: siteId } : {}), siteId, now);
    }
    if (free) u.firstHouse = siteId;
    u.updatedAt = now;
    tx.set(userRef, u, { merge: true });
    tx.create(markRef, { org: billOrg, by: creator, at: now, free });
    if (mode === 'live' && live.exists) tx.update(siteRef, { bill: { org: billOrg, open } });
    return { free, open, target, mode };
  });
}

module.exports = { MODES, readMode, creatorOf, resolveOrg, houseOpen, onHouseCreated };
