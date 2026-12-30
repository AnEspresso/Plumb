/* F9 (launch security audit, Dec 16): close every crew link of a deleted house, whoever made it.
   The app closes the links it knows of as a fast path; offline, or for a link it never heard of, nothing closed it, so it
   stayed open (up to 400 days). Peter, 12/25/2026: the links a person made for a house also close when they are taken off
   it. These run with the Admin SDK, which the rules do not limit.
   A closed link gets the same fields the one-time retire-deleted-packets script writes, and nothing else: the crew page
   (app/p.html) and the rules (packetLive) already treat revoked or siteDeleted as gone. Idempotent, so safe to retry.
   The homeowner's look-only link (homeownerLink.js) closes on the same events, through the same functions.
   Never logs a token. */
'use strict';
const homeownerLink = () => require('./homeownerLink');   // lazy: homeownerLink requires this file

const WHY = 'deleted-house';
/* #519: the house is kept read-only for 90 days, but its builder closed their account, so nobody could cancel its links */
const WHY_LEFT = 'builder-left';
const WHY_REMOVED = 'member-removed';

function isTombstone(site) {
  return !!(site && (site.deleted || (site.meta && site.meta.deleted)));
}

/* gone: no house document, or a tombstoned one */
function houseGone(site) {
  return !site || isTombstone(site);
}

/* true only on the write that deletes the house: the tombstone appears, or a live house document is removed */
function houseJustDeleted(before, after) {
  if (!before || isTombstone(before)) return false;
  return houseGone(after);
}

function alreadyClosed(p, now) {
  return p.revoked === true && p.siteDeleted === true && typeof p.expires === 'number' && p.expires < now;
}

function closeFields(now, why) {
  return { revoked: true, siteDeleted: true, expires: now - 1, retiredAt: now, retiredWhy: why || WHY };
}

async function closeHouseLinks(db, siteId, now, why) {
  const ho = await homeownerLink().close(db, siteId, now, why || WHY);
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  const out = { closed: ho ? 1 : 0, already: 0 };
  for (const d of snap.docs) {
    const p = d.data() || {};
    if (alreadyClosed(p, now)) { out.already++; continue; }
    await d.ref.update(closeFields(now, why));
    out.closed++;
  }
  return out;
}

/* #519: the house is being erased for good, so its (already closed) links go too: they carry the address, the notes and
   any gate code a builder put in them */
async function eraseHouseLinks(db, siteId) {
  await homeownerLink().erase(db, siteId);
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  for (const d of snap.docs) await d.ref.delete();
  return snap.docs.length;
}

/* sites/{siteId} written: null unless this write deleted the house, or put a finished house back on the book after its
   homeowner link had ended with it (that link stays ended) */
async function onHouseWrite(db, siteId, before, after, now) {
  if (houseJustDeleted(before, after)) return closeHouseLinks(db, siteId, now);
  if (houseGone(after) || !homeownerLink().backOnBook(before, after, now)) return null;
  return (await homeownerLink().close(db, siteId, now, 'finished')) ? { closed: 1, already: 0 } : null;
}

/* The people this write took off the house. members decides, as it does in the rules: a phone that is behind can save a
   memberUids without a new teammate while members still has them, and that person is still on the house. */
function membersRemoved(before, after) {
  const b = before || {}, a = after || {};
  const on = (site, u) => (site.members || {})[u] != null;
  const left = Object.keys(b.members || {}).filter((u) => on(b, u))
    .concat((b.memberUids || []).filter((u) => !(a.memberUids || []).includes(u)));
  return [...new Set(left)].filter((u) => !on(a, u));
}

/* sites/{siteId} updated: null unless this write took someone off a house that is still there. The house is not deleted, so
   siteDeleted stays off. The house is read again because a retried event can run after the person is back on it.
   at: when the write was made (a homeowner link made after it is not closed by it). */
async function onMembersRemoved(db, siteId, before, after, now, at) {
  if (!before || houseGone(after)) return null;
  const gone = membersRemoved(before, after);
  if (!gone.length) return null;
  const site = await db.collection('sites').doc(String(siteId)).get();
  const cur = site.exists ? site.data() : null;
  if (houseGone(cur)) return null;   /* deleted since: onHouseWrite closes every link */
  const still = gone.filter((u) => (cur.members || {})[u] == null);
  if (!still.length) return null;
  const ho = await homeownerLink().onMembersRemoved(db, siteId, still, before, now, at || now);
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  const out = { closed: ho ? 1 : 0, already: 0 };
  for (const d of snap.docs) {
    const p = d.data() || {};
    if (!still.includes(p.createdBy)) continue;
    if (p.revoked === true && typeof p.expires === 'number' && p.expires < now) { out.already++; continue; }
    await d.ref.update({ revoked: true, expires: now - 1, retiredAt: now, retiredWhy: WHY_REMOVED });
    out.closed++;
  }
  return out;
}

/* packets/{token} created: a link made for a house that is already gone (a teammate's phone that was offline) */
async function onPacketCreated(db, ref, packet, now) {
  const sid = packet && packet.siteId;
  if (typeof sid !== 'string' || !sid) return null;
  const site = await db.collection('sites').doc(sid).get();
  if (!houseGone(site.exists ? site.data() : null)) return null;
  if (alreadyClosed(packet, now)) return 'already';
  await ref.update(closeFields(now));
  return 'closed';
}

module.exports = { WHY_LEFT, WHY_REMOVED, isTombstone, houseGone, houseJustDeleted, closeHouseLinks, eraseHouseLinks, onHouseWrite, membersRemoved, onMembersRemoved, onPacketCreated };
