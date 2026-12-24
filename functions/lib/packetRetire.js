/* F9 (launch security audit, Dec 16): close every crew link of a deleted house, whoever made it.
   The app closes the links its own user made as a fast path, but the rules let only a link's maker change it, so a
   link a teammate made stayed open (up to 400 days). These run with the Admin SDK, which the rules do not limit.
   A closed link gets the same fields the one-time retire-deleted-packets script writes, and nothing else: the crew page
   (app/p.html) and the rules (packetLive) already treat revoked or siteDeleted as gone. Idempotent, so safe to retry.
   Never logs a token. */
'use strict';

const WHY = 'deleted-house';
/* #519: the house is kept read-only for 90 days, but its builder closed their account, so nobody could cancel its links */
const WHY_LEFT = 'builder-left';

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
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  const out = { closed: 0, already: 0 };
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
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  for (const d of snap.docs) await d.ref.delete();
  return snap.docs.length;
}

/* sites/{siteId} written: null unless this write deleted the house */
async function onHouseWrite(db, siteId, before, after, now) {
  if (!houseJustDeleted(before, after)) return null;
  return closeHouseLinks(db, siteId, now);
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

module.exports = { WHY_LEFT, isTombstone, houseGone, houseJustDeleted, closeHouseLinks, eraseHouseLinks, onHouseWrite, onPacketCreated };
