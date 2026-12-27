/* MB9 (launch audit 2026-12-16, Peter's brief in issue #373): one QuickBooks connection per company, not per login.
   Before this, tokens lived in qb/{uid}, so an owner and their bookkeeper (two builders with Money in one company) each had
   to connect, their costs could land in two QuickBooks companies, and when the one who connected left, exports stopped.
   Now a company's connection lives in qb/{orgId} (orgs/{orgId} is the company record: members and owner), with
   connectedByUid and connectedByName, and every builder in that company with Money uses it.

   Who may use a company's connection (status, connect, send costs, disconnect), decided here on the server:
   - a builder member of orgs/{orgId} (members[uid] === 'builder'; written by the company owner's phone and settled by
     lib/orgMembers.js), and
   - with Money for the company: the company owner, or a builder the owner gave it, saved on the company record as
     moneyCo: {uid: true}. The rules let only the owner write that field (the owner's phone does it: Org in app/plumb.js).
     House entries are for that house's own Money screens and are not read here. A company record with no owner saved has
     nobody who could have given Money, so everyone is refused.
   Anyone else is refused: not-your-company (outside it) or no-money-access (in it, without Money).

   A login with no company record yet (a new builder, before the app writes orgs/{orgId}) keeps its own qb/{uid}, as before.
   The first time a company connection is looked up, an old qb/{uid} connection of the caller, or else of the company
   owner, moves to qb/{orgId} in one transaction (never copied: Intuit refresh tokens rotate, so two copies would kill
   each other). */
'use strict';
const qbo = require('./qbo');

const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;   // the app makes org_xxxxxxxx; anything else is never used as a document id
const ex = () => require('./exportCosts');   // lazy: exportCosts requires this file

function isBuilderOn(site, uid) { return ex().requireBuilder(site || {}, uid); }
function entryOf(site, uid) { return (((site && site.meta) || {}).memberInfo || {})[uid] || null; }
const orgOfSite = (site) => String((((site && site.meta) || {}).org) || '');
const memberOfOrg = (org, uid) => !!(org && org.members && org.members[uid] === 'builder');

/* Money for the whole company, from the company record alone (see the header) */
function companyMoneyOk(org, uid) {
  if (!memberOfOrg(org, uid) || !org.owner) return false;
  return org.owner === uid || (org.moneyCo || {})[uid] === true;
}

async function mySites(db, uid) {
  const snap = await db.collection('sites').where('memberUids', 'array-contains', uid).get();
  const out = [];
  (snap.docs || []).forEach((d) => { const x = d.data ? d.data() : null; if (x && isBuilderOn(x, uid)) out.push(x); });
  return out;
}

/* The name shown as "Connected by {name}": the sign-in name, else the name on the caller's company house entry.
   An email is never shown (it is not a name, and it is personal). */
function cleanName(v) {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s && !s.includes('@') ? s.slice(0, 80) : '';
}
function nameFor(uid, tokenName, sites, orgId) {
  const n = cleanName(tokenName);
  if (n) return n;
  for (const s of sites || []) {
    if (orgId && orgOfSite(s) !== String(orgId)) continue;
    const m = cleanName((entryOf(s, uid) || {}).name);
    if (m) return m;
  }
  return '';
}

/* Which connection this login uses. opts: {orgId} (the app's company id) or {site} (the house being sent; its company
   decides). An older app sends neither: the company is found from the login's houses, the way the app finds it.
   Answers {key, scope:'company', orgId, org, sites} or {key: uid, scope:'login'} or {error}. */
async function resolve(db, uid, opts) {
  const o = opts || {};
  let sites = o.site ? [o.site] : null;
  let orgId = '';
  if (o.site) orgId = orgOfSite(o.site);
  else if (o.orgId !== undefined && o.orgId !== null && o.orgId !== '') {
    orgId = String(o.orgId);
    if (!ORG_ID.test(orgId)) return { error: 'not-your-company' };
  } else {
    const n = {}; const order = [];
    sites = await mySites(db, uid);
    sites.forEach((s) => { const id = orgOfSite(s); if (!id || !ORG_ID.test(id)) return; if (!n[id]) { n[id] = 0; order.push(id); } n[id]++; });
    order.sort((a, b) => (n[b] - n[a]) || (a < b ? -1 : a > b ? 1 : 0));
    for (const id of order) {
      const snap = await db.collection('orgs').doc(id).get();
      if (snap.exists && memberOfOrg(snap.data(), uid)) { orgId = id; break; }
    }
  }
  if (!orgId || !ORG_ID.test(orgId)) return { key: uid, scope: 'login' };
  const orgSnap = await db.collection('orgs').doc(orgId).get();
  if (!orgSnap.exists) return { key: uid, scope: 'login' };   // the company record is not made yet: this login's own, as before
  const org = orgSnap.data() || {};
  if (!memberOfOrg(org, uid)) return { error: 'not-your-company' };
  if (!companyMoneyOk(org, uid)) return { error: 'no-money-access' };
  return { key: orgId, scope: 'company', orgId, org, sites };
}

/* Move an old per-login connection to the company, once. The caller's own first (they are signed in now and have Money),
   else the company owner's (the usual "the owner connected, the bookkeeper sends" case). Nothing moves when the company
   already has a working connection. Answers the login id it moved from, or ''. */
async function adoptLegacy(db, c, uid, tokenName) {
  if (!c || c.scope !== 'company') return '';
  const from = [uid];
  if (c.org && c.org.owner && c.org.owner !== uid && memberOfOrg(c.org, c.org.owner)) from.push(c.org.owner);
  const cRef = db.collection('qb').doc(c.key);
  const refs = from.map((u) => db.collection('qb').doc(u));
  const myName = nameFor(uid, tokenName, c.sites || (cleanName(tokenName) ? [] : await mySites(db, uid)), c.orgId);
  return db.runTransaction(async (tx) => {
    const cur = await tx.get(cRef);
    const olds = [];
    for (const r of refs) olds.push(await tx.get(r));   // every read before any write
    if (cur.exists && qbo.isLive(cur.data())) return '';
    for (let i = 0; i < from.length; i++) {
      const d = olds[i].exists ? (olds[i].data() || {}) : null;
      if (!qbo.isLive(d)) continue;
      const moved = Object.assign({}, d, {
        connectedByUid: from[i],
        connectedByName: from[i] === uid ? myName : cleanName(d.connectedByName),
        movedFromLogin: true, refreshLease: '', refreshLeaseAt: 0,
      });
      tx.set(cRef, moved);
      tx.delete(refs[i]);
      return from[i];
    }
    return '';
  });
}

module.exports = { resolve, adoptLegacy, companyMoneyOk, nameFor, cleanName, mySites, ORG_ID };
