/* F9 (launch security audit, Dec 16): close every crew link of a deleted house, whoever made it.
   The app closes the links its own user made as a fast path, but the rules let only a link's maker change it, so a
   link a teammate made stayed open (up to 400 days). These run with the Admin SDK, which the rules do not limit.
   A closed link gets the same fields the one-time retire-deleted-packets script writes, and nothing else: the crew page
   (app/p.html) and the rules (packetLive) already treat revoked or siteDeleted as gone. Idempotent, so safe to retry.
   Never logs a token. */
'use strict';

const WHY = 'deleted-house';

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

function closeFields(now) {
  return { revoked: true, siteDeleted: true, expires: now - 1, retiredAt: now, retiredWhy: WHY };
}

async function closeHouseLinks(db, siteId, now) {
  const snap = await db.collection('packets').where('siteId', '==', String(siteId)).get();
  const out = { closed: 0, already: 0 };
  for (const d of snap.docs) {
    const p = d.data() || {};
    if (alreadyClosed(p, now)) { out.already++; continue; }
    await d.ref.update(closeFields(now));
    out.closed++;
  }
  return out;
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

module.exports = { isTombstone, houseGone, houseJustDeleted, closeHouseLinks, onHouseWrite, onPacketCreated };
