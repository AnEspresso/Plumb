/* The people on the company record (orgs/{id}.members, uid to 'builder'): who may read the crew list and the open team codes.
   The company owner's phone writes that list from the houses it holds. The server settles it too, so someone taken off their
   last house is off the company record at once, whether or not the owner's phone is open.

   A write settles only the people it touched, from the record and the houses as they are now, in one transaction. So a late,
   repeated or out-of-order event ends the same, and settling twice writes nothing.
   - On the record: a builder on a live house of the company that the owner is on too (the houses the owner's phone holds). Once
     the owner has left the record (closed their account), every live house of the company counts.
   - A house alone never puts anyone on it, because anyone can make a house that names any company. The server adds a person only
     when the owner's own word is there: moneyCo[uid] true or false, which the rules let only the owner write (Org.setMoney in
     app/plumb.js). null there is the owner taking them off the team, and it holds whatever a house says.
   - The owner is never taken off or put back here. A record that is missing, or has no owner saved, is left alone.
   These run with the Admin SDK, which the rules do not limit. */
'use strict';
const { houseGone } = require('./packetRetire');

/* ids the app makes (org_xxxxxxxx); any other is never used as a document id (Firestore keeps __x__ for itself) */
const validId = (id) => /^[A-Za-z0-9_-]{1,64}$/.test(id) && !/^__.*__$/.test(id);

/* the company a house counts for, and its builders */
function crewOf(site) {
  const org = !houseGone(site) && site.mode === 'live' && site.meta ? String(site.meta.org || '') : '';
  if (!validId(org)) return { org: '', who: [] };
  const m = site.members || {};
  return { org, who: Object.keys(m).filter((u) => m[u] === 'builder') };
}

/* sets each person in who right on orgs/{orgId}. null when nothing had to change. */
async function settle(db, orgId, who) {
  return db.runTransaction(async (tx) => {
    const ref = db.collection('orgs').doc(orgId);
    const snap = await tx.get(ref);
    const org = (snap.exists && snap.data()) || {};
    if (!org.owner) return null;
    const members = Object.assign({}, org.members), money = org.moneyCo || {};
    const ask = who.filter((u) => u !== org.owner && (members[u] != null || typeof money[u] === 'boolean'));
    if (!ask.length) return null;
    const ownerIn = members[org.owner] === 'builder';
    const houses = await tx.get(db.collection('sites').where('meta.org', '==', orgId));
    const on = new Set();
    for (const d of houses.docs) {
      const h = crewOf(d.data());
      if (!ownerIn || h.who.includes(org.owner)) h.who.forEach((u) => on.add(u));
    }
    const out = { added: 0, removed: 0 };
    for (const u of ask) {
      const stays = on.has(u) && money[u] !== null;
      if (stays && members[u] == null) { members[u] = 'builder'; out.added++; }
      else if (!stays && members[u] != null) { delete members[u]; out.removed++; }
    }
    if (!out.added && !out.removed) return null;
    tx.update(ref, { members });   /* not updatedAt or updatedBy: those say which phone saved the setup last */
    return out;
  });
}

/* sites/{siteId} written: null, with nothing read, unless its builders, its company or its deletion changed. A house moved
   to another company settles both. Answers [{orgId, added, removed}]. */
async function onHouseWrite(db, before, after) {
  const b = crewOf(before), a = crewOf(after), out = [];
  for (const orgId of new Set([b.org, a.org].filter(Boolean))) {
    const was = b.org === orgId ? b.who : [], is = a.org === orgId ? a.who : [];
    const who = was.filter((u) => !is.includes(u)).concat(is.filter((u) => !was.includes(u)));
    const r = who.length ? await settle(db, orgId, who) : null;
    if (r) out.push(Object.assign({ orgId }, r));
  }
  return out.length ? out : null;
}

/* orgs/{orgId} written: the people this save put on the list (an owner's phone with an old copy of a house, or a record made
   after someone left) and those whose moneyCo changed. Nobody is asked about for being taken off the list: the owner's phone
   may do that before its houses are saved. */
async function onRecordWrite(db, orgId, before, after) {
  if (!after || !validId(String(orgId))) return null;
  const b = before || {}, bm = b.members || {}, am = after.members || {}, bc = b.moneyCo || {}, ac = after.moneyCo || {};
  const who = Object.keys(am).filter((u) => am[u] != null && bm[u] == null)
    .concat(Object.keys(Object.assign({}, bc, ac)).filter((u) => bc[u] !== ac[u]));
  return who.length ? settle(db, String(orgId), [...new Set(who)]) : null;
}

module.exports = { onHouseWrite, onRecordWrite };
