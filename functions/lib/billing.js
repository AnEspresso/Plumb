'use strict';
/* Billing PR 2 (Peter, Dec 13 2026): the server keeps the house count and decides which houses are open.
   - The first house a company ever starts is free for good. Starting a second house ever needs a plan.
   - The count never goes down: a finished, archived or deleted house still counts (billingHouses/{siteId} stays).
   - Free houses are also counted per login (billingUsers/{uid}), so a second company record on the same login
     gets no second free house. A house naming a company its creator is not a builder in counts toward the login.
   - The app makes the company record just after the first house, so the owner's early houses are counted to their login
     until the record exists; then they count toward the company (earlyHouses). Either order ends the same.
   - Dormant until Peter turns it on: settings/billing { mode } is 'off' (or missing): nothing happens;
     'count': counts and the free house are recorded, houses are left alone; 'live': also stamps bill = { org, open }.
   PR 2b (Dec 13): one free house per email address (Gmail dots and +tags folded) and per confirmed phone number, kept
   only as one-way hashes in billingKeys/{hash} (server only). Look-alike matches (the same browser or the same street
   at another company, the same homeowner on another company's free house) become billingFlags for Peter's review and
   never lock anything. settings/billing.requirePhone and .emailBeforeInvite stay off until the app has Agency's words.
   Pure logic on a Firestore-like db (doc(path), runTransaction), so it is tested in plain node (billing.test.js). */

const crypto = require('crypto');
const MODES = ['off', 'count', 'live'];
const GRACE_MS = 14 * 864e5;   /* a flagged house is never locked before 14 days, and only on Peter's word */
const ALWAYS_OPEN = ['subscribed', 'founding', 'pastDue'];   /* pastDue: payment failing, Stripe still retrying */

async function readSettings(db) {
  const s = await db.doc('settings/billing').get();
  const d = (s.exists && s.data()) || {};
  return { mode: MODES.indexOf(d.mode) >= 0 ? d.mode : 'off', requirePhone: d.requirePhone === true, emailBeforeInvite: d.emailBeforeInvite === true };
}
async function readMode(db) { return (await readSettings(db)).mode; }

function normEmail(e) {
  const m = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(String(e || '').trim().toLowerCase());
  if (!m) return null;
  let local = m[1].split('+')[0], domain = m[2];
  if (domain === 'gmail.com' || domain === 'googlemail.com') { local = local.replace(/\./g, ''); domain = 'gmail.com'; }
  return local ? local + '@' + domain : null;
}
const WORDS = { street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', court: 'ct', lane: 'ln', road: 'rd', boulevard: 'blvd',
  circle: 'cir', place: 'pl', parkway: 'pkwy', terrace: 'ter', trail: 'trl', highway: 'hwy', way: 'wy',
  north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
function normStreet(s) {
  const w = String(s || '').toLowerCase().replace(/[.,#']/g, ' ').split(/\s+/).filter(Boolean).map((x) => WORDS[x] || x);
  if (!w.length || !/^\d+[a-z]?$/.test(w[0]) || w.length < 2) return null;   /* a house number and a street, or nothing */
  return w.join(' ');
}
function keyOf(kind, value) { return crypto.createHash('sha256').update('siteplumb-billing:' + kind + ':' + value).digest('hex'); }
const tname = (t) => t.kind + ':' + t.id;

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

/* A house that names no company (the phone did not know it yet) counts toward the one company its creator owns, if there
   is exactly one. `read` is tx.get in a transaction, or a plain get. */
async function companyOf(read, db, creator, named) {
  let snap = null;
  if (named) snap = await read(db.doc('orgs/' + named));
  else {
    const own = await read(db.collection('orgs').where('owner', '==', creator));
    if (own.docs.length === 1) snap = own.docs[0];
  }
  const org = snap && snap.exists ? snap.data() : null;
  return { org, target: resolveOrg({ meta: { org: org ? snap.id : null } }, creator, org) };
}

/* The company owner's houses still counted to their login: started before orgs/{id} existed, naming this company or none.
   Only the owner saved on the record, so nobody's house moves because someone else named a company. A house already moved
   has its company on its mark and is not found again, so this is safe to run any number of times. Reads only. */
async function earlyHouses(read, db, orgId, org) {
  const none = { houses: [], keys: [] };
  const owner = org && org.owner;
  if (!owner || !org.members || org.members[owner] !== 'builder') return none;
  const marks = await read(db.collection('billingHouses').where('by', '==', owner).where('org', '==', null));
  const houses = [];
  for (const d of marks.docs) {
    const m = d.data(), s = await read(db.doc('sites/' + d.id));
    const site = s.exists ? s.data() : {};
    const named = (site.meta && site.meta.org) || m.named || null;   /* a deleted house still counts: its mark says what it named */
    if (named && String(named) !== orgId) continue;
    houses.push({ id: d.id, at: m.at || 0, free: m.free === true, bill: site.bill });
  }
  if (!houses.length) return none;
  houses.sort((x, y) => x.at - y.at);
  const ids = houses.map((h) => h.id);
  const seen = await read(db.collection('billingKeys').where('target', '==', tname({ kind: 'login', id: owner })));
  const keys = seen.docs.filter((k) => ids.indexOf(k.data().siteId) >= 0 || ids.indexOf(k.data().firstHouse) >= 0).map((k) => k.id);
  return { houses, keys };
}

/* The company's billing record with its early houses counted in. The login's own record stays as it is: a login counts
   every house it starts, whichever company the house is for. */
function withEarly(b, houses, now) {
  if (!houses.length) return b;
  const free = houses.find((h) => h.free);
  return Object.assign(b ? {} : { state: 'free', createdAt: now }, b, { housesStarted: ((b && b.housesStarted) || 0) + houses.length,
    firstHouse: (b && b.firstHouse) || (free ? free.id : null), updatedAt: now });
}

/* Writes the move in the caller's transaction. b is the record from withEarly. */
function moveEarly(tx, db, orgId, b, early, mode, now) {
  if (!early.houses.length) return;
  const target = tname({ kind: 'org', id: orgId });
  tx.set(db.doc('billing/' + orgId), b, { merge: true });
  for (const h of early.houses) {
    tx.update(db.doc('billingHouses/' + h.id), { org: orgId, target });
    /* as in restampHouses, a house never stamped stays so; one kept read-only after its builder closed the account too */
    if (mode === 'live' && h.bill && typeof h.bill === 'object' && !h.bill.org && !h.bill.retired)
      tx.update(db.doc('sites/' + h.id), { bill: Object.assign({}, h.bill, { org: orgId, open: houseOpen(b, h.id, now) }) });
  }
  for (const k of early.keys) tx.update(db.doc('billingKeys/' + k), { target });
}

/* orgs/{orgId} was made: its owner's early houses move from the login to the company, all in one transaction. A house or
   a payment that gets here first does the same move, so nothing waits on this trigger. */
async function onCompanyCreated(db, orgId, opt) {
  const o = opt || {};
  const now = o.now || Date.now();
  const id = String(orgId);
  const { mode } = o.settings || await readSettings(db);
  if ((mode || 'off') === 'off') return { skipped: 'off' };
  return db.runTransaction(async (tx) => {
    const read = (r) => tx.get(r);
    const org = await read(db.doc('orgs/' + id));
    const early = await earlyHouses(read, db, id, org.exists ? org.data() : null);
    if (!early.houses.length) return { moved: [] };
    const cur = await read(db.doc('billing/' + id));
    const bill = withEarly(cur.exists ? cur.data() : null, early.houses, now);
    moveEarly(tx, db, id, bill, early, mode, now);
    return { moved: early.houses.map((h) => h.id), bill };
  });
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

async function identity(o, uid) {
  if (!o.identityOf) return null;
  try { return (await o.identityOf(uid)) || null; } catch (e) { return null; }   /* nothing is guessed if the lookup fails */
}

async function onHouseCreated(db, siteId, site, opt) {
  const o = opt || {};
  const now = o.now || Date.now();
  const st = o.settings || await readSettings(db);
  const mode = o.mode || st.mode || 'off';
  if (mode === 'off') return { skipped: 'off' };
  if (!site || site.mode === 'demo') return { skipped: 'not-live' };
  const creator = creatorOf(site, o.authId || null);
  if (!creator) return { skipped: 'no-creator' };
  const who = await identity(o, creator);
  const email = who && normEmail(who.email);
  const phone = who && who.phone ? String(who.phone).replace(/[^\d+]/g, '') : null;
  const device = typeof site.updatedBy === 'string' && site.updatedBy ? site.updatedBy : null;
  const street = normStreet((site.meta && site.meta.street) || site.street);
  const keyRefs = {};
  if (email) keyRefs.email = db.doc('billingKeys/' + keyOf('email', email));
  if (phone) keyRefs.phone = db.doc('billingKeys/' + keyOf('phone', phone));
  if (device) keyRefs.device = db.doc('billingKeys/' + keyOf('device', device));
  if (street) keyRefs.street = db.doc('billingKeys/' + keyOf('street', street));

  return db.runTransaction(async (tx) => {
    const markRef = db.doc('billingHouses/' + siteId);
    const userRef = db.doc('billingUsers/' + creator);
    const siteRef = db.doc('sites/' + siteId);
    /* every read first (Firestore transactions read before they write) */
    const mark = await tx.get(markRef);
    if (mark.exists) return { skipped: 'counted' };
    const read = (r) => tx.get(r);
    const live = await tx.get(siteRef);
    const liveMeta = (live.exists && live.data().meta) || {};   /* the company may be named in a save that landed since */
    const named = String(liveMeta.org || (site.meta && site.meta.org) || '') || null;
    const { org, target } = await companyOf(read, db, creator, named);
    const userSnap = await tx.get(userRef);
    const early = target.kind === 'org' ? await earlyHouses(read, db, target.id, org) : { houses: [], keys: [] };
    const bRef = target.kind === 'org' ? db.doc('billing/' + target.id) : null;
    const bSnap = bRef ? await tx.get(bRef) : null;
    const keys = {};
    for (const k of Object.keys(keyRefs)) { const ks = await tx.get(keyRefs[k]); keys[k] = ks.exists ? ks.data() : null; }
    for (const k of Object.keys(keys)) if (early.keys.indexOf(keyRefs[k].id) >= 0) keys[k].target = tname(target);

    const user = userSnap.exists ? userSnap.data() : null;
    const b = withEarly(bSnap && bSnap.exists ? bSnap.data() : null, early.houses, now);
    if (bRef) moveEarly(tx, db, target.id, b, early, mode, now);
    const reasons = [];
    if (target.kind === 'org' && b && b.housesStarted > 0) reasons.push('company-used');
    if (user && user.firstHouse) reasons.push('login-used');
    if (keys.email && keys.email.firstHouse) reasons.push('email-used');
    if (keys.phone && keys.phone.firstHouse) reasons.push('phone-used');
    if (st.requirePhone && !phone) reasons.push('needs-phone');
    const free = reasons.length === 0;
    const me = tname(target);

    const u = { housesStarted: ((user && user.housesStarted) || 0) + 1, updatedAt: now };
    if (!user) u.state = 'free';
    if (free) u.firstHouse = siteId;
    let open, billOrg = null;
    if (bRef) {
      const nb = { housesStarted: ((b && b.housesStarted) || 0) + 1, updatedAt: now };
      if (!b) { nb.state = 'free'; nb.firstHouse = free ? siteId : null; nb.createdAt = now; }
      else if (free) nb.firstHouse = siteId;
      tx.set(bRef, nb, { merge: true });
      open = houseOpen(Object.assign({}, b || {}, nb), siteId, now);
      billOrg = target.id;
    } else {
      open = houseOpen(Object.assign({ state: 'free' }, user || {}, u), siteId, now);
    }
    tx.set(userRef, u, { merge: true });

    /* B and C: the address and phone that used a free house; D: the browser and street a company is on */
    for (const k of ['email', 'phone']) {
      if (!keyRefs[k]) continue;
      if (!keys[k]) tx.set(keyRefs[k], { kind: k, target: me, firstHouse: free ? siteId : null, at: now });
      else if (free && !keys[k].firstHouse) tx.set(keyRefs[k], { firstHouse: siteId }, { merge: true });
    }
    const flagged = [];
    for (const k of ['device', 'street']) {
      if (!keyRefs[k]) continue;
      if (!keys[k]) { tx.set(keyRefs[k], { kind: k, target: me, siteId, at: now }); continue; }
      if (keys[k].target !== me) {
        flagged.push(k);
        tx.set(db.doc('billingFlags/' + siteId + '_' + k), { siteId, target: me, kind: k, matchTarget: keys[k].target,
          matchSite: keys[k].siteId || null, at: now, graceEnds: now + GRACE_MS, status: 'open' });
      }
    }
    tx.create(markRef, { org: billOrg, target: me, by: creator, named, at: now, free, reasons, flags: flagged });
    if (mode === 'live' && live.exists) {
      const bill = { org: billOrg, open };
      if (free && st.emailBeforeInvite) bill.needEmail = true;   /* the rules then want a confirmed email for its invites */
      if (flagged.length) bill.flagUntil = now + GRACE_MS;      /* the builder's 14-day note: the date only, never what matched */
      tx.update(siteRef, { bill });
    }
    return { free, open, target, mode, reasons, flags: flagged };
  });
}

/* PR 3 (Dec 13): before the app starts a house it asks whether that house would be open, so the second-house sheet's
   "Not now" can leave the house unadded. The same reads and the same reasons as onHouseCreated, with no house yet
   (so no street or browser flags, which never close a house anyway). Writes nothing. */
async function nextHouse(db, uid, orgId, opt) {
  const o = opt || {};
  if (!uid) return { error: 'no-user' };
  const now = o.now || Date.now();
  const st = o.settings || await readSettings(db);
  if (st.mode !== 'live') return { mode: st.mode, open: true, free: null, state: null };
  const read = (r) => r.get();
  const { org, target } = await companyOf(read, db, uid, orgId ? String(orgId) : null);
  const userSnap = await db.doc('billingUsers/' + uid).get();
  const user = userSnap.exists ? userSnap.data() : null;
  const bSnap = target.kind === 'org' ? await db.doc('billing/' + target.id).get() : null;
  const early = target.kind === 'org' ? await earlyHouses(read, db, target.id, org) : { houses: [] };
  const b = withEarly(bSnap && bSnap.exists ? bSnap.data() : null, early.houses, now);
  const who = await identity(o, uid);
  const email = who && normEmail(who.email);
  const phone = who && who.phone ? String(who.phone).replace(/[^\d+]/g, '') : null;
  const ek = email ? await db.doc('billingKeys/' + keyOf('email', email)).get() : null;
  const pk = phone ? await db.doc('billingKeys/' + keyOf('phone', phone)).get() : null;
  const used = (k) => !!(k && k.exists && (k.data() || {}).firstHouse);
  const free = !((target.kind === 'org' && b && b.housesStarted > 0) || (user && user.firstHouse) || used(ek) || used(pk)
    || (st.requirePhone && !phone));
  const NEW = '\u0000next';   /* an id no house has, so only "free" or the plan can open it */
  const rec = target.kind === 'org' ? Object.assign({ state: 'free' }, b || {}) : Object.assign({ state: 'free' }, user || {});
  if (free) rec.firstHouse = NEW;
  return { mode: 'live', open: houseOpen(rec, NEW, now), free, state: rec.state };
}

/* D: a homeowner joining a house. The same homeowner on another company's free house is flagged for Peter. */
async function onMembersChanged(db, siteId, before, after, opt) {
  const o = opt || {};
  if (o.settings && (o.settings.mode || 'off') === 'off') return { skipped: 'off' };
  const bm = (before && before.members) || {}, am = (after && after.members) || {};
  const joined = Object.keys(am).filter((u) => am[u] === 'client' && bm[u] !== 'client');
  if (!joined.length) return { skipped: 'no-new-homeowner' };   /* an ordinary save reads nothing */
  const st = o.settings || await readSettings(db);
  if ((st.mode || 'off') === 'off') return { skipped: 'off' };
  const now = o.now || Date.now();
  return db.runTransaction(async (tx) => {
    const mark = await tx.get(db.doc('billingHouses/' + siteId));
    if (!mark.exists) return { skipped: 'uncounted' };
    const m = mark.data();
    const me = m.target || (m.org ? 'org:' + m.org : 'login:' + m.by);
    const refs = joined.map((u) => db.doc('billingKeys/' + keyOf('client', u)));
    const seen = [];
    for (const r of refs) { const ks = await tx.get(r); seen.push(ks.exists ? ks.data() : null); }
    const live = (st.mode === 'live') ? await tx.get(db.doc('sites/' + siteId)) : null;
    const flagged = [];
    refs.forEach((r, i) => {
      const k = seen[i];
      if (!k) { tx.set(r, { kind: 'client', target: me, siteId, free: !!m.free, at: now }); return; }
      if (k.target !== me && (k.free || m.free)) {
        flagged.push(r.id.slice(0, 12));
        tx.set(db.doc('billingFlags/' + siteId + '_homeowner_' + r.id.slice(0, 12)), { siteId, target: me, kind: 'homeowner',
          matchTarget: k.target, matchSite: k.siteId || null, at: now, graceEnds: now + GRACE_MS, status: 'open' });
      }
    });
    const cur = live && live.exists ? (live.data().bill || {}) : null;
    if (flagged.length && cur && !(cur.flagUntil > now)) {
      tx.update(db.doc('sites/' + siteId), { bill: Object.assign({}, cur, { flagUntil: now + GRACE_MS }) });   /* a second flag never moves the 14 days */
    }
    return { flagged };
  });
}

/* Dec 14 (test run): bill.open was stamped once, when a house was counted, so a company's plan state never reached
   its houses. When billing/{orgId} changes in a way that can move houseOpen (state, first house, comp or notice
   dates), every house counted for the company gets bill.open again from the same rule. Only houses the server
   stamped for this company, and only bill.open; a house counted in 'count' mode has no bill and stays as it is.
   The owner's early houses are taken in first, so a plan opens them even if the company trigger has not run yet. */
const BILL_FIELDS = ['state', 'firstHouse', 'compUntil', 'noticeEnds'];
function billChanged(before, after) {
  if (!after) return false;
  if (!before) return true;
  return BILL_FIELDS.some((k) => JSON.stringify(before[k] == null ? null : before[k]) !== JSON.stringify(after[k] == null ? null : after[k]));
}
async function restampHouses(db, orgId, b, opt) {
  const o = opt || {};
  const now = o.now || Date.now();
  if (!orgId || !b) return { changed: [], checked: 0 };
  const org = String(orgId);
  const early = await onCompanyCreated(db, org, { now, settings: o.settings });
  const rec = early.bill || b;
  const q = await db.collection('billingHouses').where('org', '==', org).get();
  const changed = [];
  for (const d of q.docs) {
    const siteId = d.id;
    const want = houseOpen(rec, siteId, now);
    const ref = db.doc('sites/' + siteId);
    const did = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) return false;
      const bill = (s.data() || {}).bill;
      if (!bill || typeof bill !== 'object' || bill.org !== org) return false;
      if ((bill.open !== false) === want) return false;
      tx.update(ref, { bill: Object.assign({}, bill, { open: want }) });
      return true;
    });
    if (did) changed.push(siteId);
  }
  return { changed, checked: q.docs.length };
}

/* MB3 (audit Dec 16, Peter's yes Dec 16): a free plan (comp, compUntil) or a "started while free" notice (noticeEnds)
   ends on a date, but houses only got a new bill.open when billing/{org} was written, so nothing closed them when the
   date passed. Once a day the server finds every company whose end date fell since its last run (the first run ever
   looks back to the start, a failed day is caught up the next) and restamps its houses from the same houseOpen rule.
   It also lists for Peter (billingFlags, kind notice-due) each date that has just come within 30 days, so he can keep
   the "We email you 30 days before any change" promise by hand. No builder is emailed from here.
   The last run lives in billingJobs/endDates (no rule: server only). It moves only after every company is done, so a
   failure is retried with the same window; restamping and notices are safe to run twice. */
const DAY_MS = 864e5;
const NOTICE_MS = 30 * DAY_MS;
const END_DATES = { compUntil: 'comp', noticeEnds: 'startedWhileFree' };   /* the date, and the state it ends */

async function between(db, field, from, to) {
  return (await db.collection('billing').where(field, '>', from).where(field, '<=', to).get()).docs;
}

async function sweepEndDates(db, opt) {
  const o = opt || {};
  const now = o.now || Date.now();
  const st = o.settings || await readSettings(db);
  if (st.mode !== 'live') return { skipped: st.mode };
  const jobRef = db.doc('billingJobs/endDates');
  const job = await jobRef.get();
  const last = job.exists ? Number((job.data() || {}).lastRun) : 0;
  const since = last > 0 && last < now ? last : 0;

  const ended = new Map();
  for (const f of Object.keys(END_DATES)) for (const d of await between(db, f, since, now)) ended.set(d.id, d.data());
  const closed = {}, failed = [];
  for (const [orgId, b] of ended) {
    try {
      const r = await restampHouses(db, orgId, b, { now });
      if (r.changed.length) closed[orgId] = r.changed;
    } catch (e) { failed.push({ orgId, error: e }); }   /* the other companies still close; the run is retried */
  }

  const notices = [];
  const from = Math.max(since + NOTICE_MS, now), to = now + NOTICE_MS;
  for (const f of Object.keys(END_DATES)) {
    for (const d of await between(db, f, from, to)) {
      const b = d.data() || {};
      if (b.state !== END_DATES[f]) continue;   /* a builder who subscribed is not losing anything on this date */
      const ref = db.doc('billingFlags/' + d.id + '_notice_' + f + '_' + b[f]);
      notices.push({ org: d.id, field: f, endsAt: b[f] });
      if ((await ref.get()).exists) continue;   /* never reopen a notice Peter has handled */
      await ref.set({ org: d.id, kind: 'notice-due', field: f, endsAt: b[f], state: b.state, at: now, status: 'open' });
    }
  }

  if (failed.length) {
    const e = new Error('billingEndDates: ' + failed.length + ' of ' + ended.size + ' companies failed');
    e.orgIds = failed.map((x) => x.orgId);
    e.cause = failed[0].error;
    throw e;
  }
  await jobRef.set({ lastRun: now, checked: ended.size, closed: Object.keys(closed).length, notices: notices.length }, { merge: true });
  return { checked: [...ended.keys()], closed, notices };
}

module.exports = { MODES, GRACE_MS, readSettings, readMode, normEmail, normStreet, keyOf, creatorOf, resolveOrg, houseOpen, nextHouse, onHouseCreated, onCompanyCreated, onMembersChanged, billChanged, restampHouses, sweepEndDates };
