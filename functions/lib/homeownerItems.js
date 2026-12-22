/* lib/homeownerItems.js: #458 (Peter 12/22/2026, the Balance Rule). The homeowner's copy of a shared item.
   An item (sites/{siteId}/items/{id}) carries what the builder and the trade need: the send-back note, what is left, the
   history, when it was opened. Rules cannot hide one field of a record, so a homeowner who may read the item gets all of
   it. The server therefore keeps a copy, sites/{siteId}/itemho/{id}, with only the fields named here (a list of what
   goes in, never of what stays out, so a new internal field is private until someone adds it). Only builders and the
   homeowner read a copy and no phone writes one (firestore.rules). It exists while the item is shared with the
   homeowner (data.see has 'ho') and is not in Recently deleted.
   DORMANT until settings/homeownerItems says write: true (or copies: true, which is what makes the rules close the item
   itself to the homeowner). Functions deploy on merge but rules wait for Peter, and before these rules are live a crew
   could read a copy, so nothing is written until the switch says the rules are out. */
'use strict';
const { isDeepStrictEqual } = require('util');

const PLAIN = ['id', 'cap', 'area', 'crew', 'client', 'share', 'fieldKind', 'photoId', 'photos', 'photoUrl', 'fileUrl', 'sw', 'reply', 'doneWhen'];
const OWN = ['t', 'by', 'byUid', 'replyT'];   /* the homeowner's own note: they wrote it, so its date and name are theirs */
const WAITING = ['ready', 'back', 'partial'];

const sharedWithHomeowner = (rec) => !!rec && !rec.deletedAt && Array.isArray(rec.see) && rec.see.includes('ho');

/* The three words a homeowner sees, the same as hoItemStatus in the app: a sent-back item reads In progress. */
function calmStatus(rec) {
  if (rec.status === 'done') return 'Done';
  return WAITING.includes(rec.punch && rec.punch.state) ? 'In progress' : 'Open';
}

/* The copy, or null when the homeowner has none. An open item has no date in it: how long it has been open is the builder's. */
function hoItemRow(rec) {
  if (!sharedWithHomeowner(rec)) return null;
  const out = {};
  const take = (k) => { if (rec[k] !== undefined && rec[k] !== null) out[k] = rec[k]; };
  PLAIN.forEach(take);
  if (rec.client === true) OWN.forEach(take);
  if (rec.issue === true) {
    out.issue = true;
    out.status = rec.status === 'done' ? 'done' : 'open';
    out.calm = calmStatus(rec);
    if (out.status === 'done' && rec.verified && typeof rec.verified.at === 'number') out.checkedAt = rec.verified.at;
  } else take('t');
  return out;
}

async function copiesOn(db) {
  const s = await db.collection('settings').doc('homeownerItems').get();
  const d = (s.exists && s.data()) || {};
  return d.write === true || d.copies === true;
}

/* An item was written. The item is read again inside a transaction, so events that arrive late or twice still leave the
   copy matching the item as it is now. An item that was not shared before or after costs nothing. */
async function onItemWrite(db, siteId, itemId, before, after) {
  if (!sharedWithHomeowner((before || {}).data) && !sharedWithHomeowner((after || {}).data)) return 'not-shared';
  if (!(await copiesOn(db))) return 'off';
  const site = db.collection('sites').doc(String(siteId));
  const item = site.collection('items').doc(String(itemId));
  const copy = site.collection('itemho').doc(String(itemId));
  return db.runTransaction(async (tx) => {
    const now = await tx.get(item);
    const had = await tx.get(copy);
    const row = now.exists ? hoItemRow((now.data() || {}).data) : null;
    if (!row) { if (!had.exists) return 'none'; tx.delete(copy); return 'removed'; }
    if (had.exists && isDeepStrictEqual((had.data() || {}).data, row)) return 'same';
    tx.set(copy, { data: row });
    return 'copied';
  });
}

module.exports = { hoItemRow, calmStatus, sharedWithHomeowner, copiesOn, onItemWrite };
