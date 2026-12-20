/* lib/binPurge.js — F4 (launch security audit, Dec 16; Peter 12/19): the 90-day Recently deleted bin.
   The app never deletes a note (sites/{siteId}/items/{id}) any more. A builder's Delete marks it: data.deletedAt (ms),
   data.deletedBy, data.deletedByUid, and data.see [] so crews and the homeowner no longer receive it. The note and its
   photo stay, so a builder can restore it from Recently deleted. This nightly purge is the one place a note is removed
   for good: only notes deleted BIN_DAYS or more ago, their photo files first (fileCleanup.deleteRecordFiles: the photo,
   both folders when the note says where it is, and older photos named in its history), then the note. A file that
   could not be removed keeps its note, so the next night tries again: never a note gone with its photo left behind.
   Each house is asked only for its own notes deleted before the cutoff (one range on one field: the automatic index). */
'use strict';

const { deleteRecordFiles } = require('./fileCleanup');

const BIN_DAYS = 90;
const BIN_MS = BIN_DAYS * 86400000;

function binExpired(rec, now) {
  const t = rec && rec.deletedAt;
  return typeof t === 'number' && t > 0 && now - t >= BIN_MS;
}

async function purgeSite(db, bucket, siteId, now, log) {
  const r = { purged: 0, kept: 0 };
  const snap = await db.collection('sites').doc(siteId).collection('items').where('data.deletedAt', '<=', now - BIN_MS).get();
  for (const d of snap.docs) {
    const rec = ((d.data() || {}).data) || null;
    if (!binExpired(rec, now)) continue;
    const files = await deleteRecordFiles(bucket, siteId, { data: rec }, log);
    if (files.failed.length) { r.kept++; continue; }
    await d.ref.delete();
    r.purged++;
  }
  return r;
}

/* One failed house, to the caller's log (console.error when none). A log that itself throws must not stop the sweep
   of the other houses, and its error is not dropped either: both go to console.error (Cloud Logging, ERROR). */
function reportHouse(log, entry) {
  if (!log) { console.error(entry); return; }
  try { log(entry); } catch (logErr) {
    console.error(Object.assign({}, entry, { logError: String((logErr && logErr.message) || logErr).slice(0, 300) }));
  }
}

/* Every house, one at a time. A house that fails is logged and skipped; the run then throws so the scheduler retries
   (a rerun purges only what is still there, so it is safe to repeat). */
async function purgeBin(db, bucket, now, log) {
  const out = { houses: 0, purged: 0, kept: 0 };
  const failed = [];
  const refs = await db.collection('sites').listDocuments();
  for (const ref of refs) {
    out.houses++;
    try {
      const r = await purgeSite(db, bucket, ref.id, now, log);
      out.purged += r.purged; out.kept += r.kept;
    } catch (e) {
      failed.push(ref.id);
      reportHouse(log, { siteId: String(ref.id), error: String((e && e.message) || e).slice(0, 300) });
    }
  }
  if (failed.length) {
    const e = new Error('purgeRecentlyDeleted: ' + failed.length + ' of ' + out.houses + ' houses failed');
    e.siteIds = failed;
    throw e;
  }
  return out;
}

module.exports = { BIN_DAYS, BIN_MS, binExpired, purgeBin, purgeSite };
