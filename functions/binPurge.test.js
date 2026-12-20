'use strict';
/* F4 (launch security audit, Dec 16; Peter 12/19: a 90-day Recently deleted bin). Before, any builder teammate could
   delete a homeowner's or crew's note for good, and onRecordDeleted took its photos out of Storage within seconds.
   Now the app only marks a note deleted (data.deletedAt, deletedBy, deletedByUid) and keeps it and its photo, so a
   builder can restore it. This nightly purge is the one thing that removes a note for good: only notes deleted 90 or
   more days ago, their photo files first, then the note. Plain node, in-memory Firestore and Storage. */
const assert = require('assert');
const P = require('./lib/binPurge');
const { planDelete } = require('./lib/fileCleanup');

const DAY = 86400000;
const NOW = 1797000000000;

function mem(seed) {
  const docs = new Map(Object.entries(seed || {}));
  const queries = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), ref: ref(p), data: () => JSON.parse(JSON.stringify(docs.get(p))) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), delete: async () => { docs.delete(p); },
    collection: (c) => coll(p + '/' + c) });
  const get = (v, f) => f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), v);
  const coll = (c) => ({
    doc: (id) => ref(c + '/' + id),
    listDocuments: async () => { const ids = new Set(); for (const p of docs.keys()) if (p.startsWith(c + '/')) ids.add(p.slice(c.length + 1).split('/')[0]); return [...ids].map((id) => ref(c + '/' + id)); },
    where: (f, op, v) => {
      queries.push([c, f, op, v]);
      assert.strictEqual(op, '<=', 'one range on one field of one house: the automatic index covers it');
      return { get: async () => {
        const out = [];
        for (const [p, d] of docs) if (p.startsWith(c + '/') && p.split('/').length === c.split('/').length + 1) { const x = get(d, f); if (typeof x === 'number' && x <= v) out.push(snap(p)); }
        return { docs: out, size: out.length, empty: !out.length };
      } };
    } });
  return { docs, queries, collection: (c) => coll(c) };
}
function bucket(fail) {
  const files = new Set();
  const b = { files, deletes: [], file: (p) => ({ delete: async () => { b.deletes.push(p); if (fail && fail[p]) throw fail[p]; if (!files.has(p)) throw Object.assign(new Error('No such object: ' + p), { code: 404 }); files.delete(p); } }) };
  return b;
}
const note = (id, extra) => ({ data: Object.assign({ id, cap: 'Water in the basement', by: 'Dana Homeowner', byUid: 'uH', photoId: 'ph' + id, see: [] }, extra || {}), updatedAt: 1, updatedBy: 'dev1' });

(async () => {
  assert.strictEqual(P.BIN_DAYS, 90, 'Peter 12/19: 90 days');
  assert.strictEqual(P.binExpired({ deletedAt: NOW - 90 * DAY }, NOW), true, 'exactly 90 days: purged');
  assert.strictEqual(P.binExpired({ deletedAt: NOW - 90 * DAY + 1 }, NOW), false, 'one moment under 90 days: kept');
  assert.strictEqual(P.binExpired({ deletedAt: NOW - 400 * DAY }, NOW), true);
  assert.strictEqual(P.binExpired({}, NOW), false, 'a note that was never deleted is never purged');
  assert.strictEqual(P.binExpired({ deletedAt: null }, NOW), false, 'a restored note (the app clears the mark to null) is never purged');
  assert.strictEqual(P.binExpired({ deletedAt: 'yesterday' }, NOW), false, 'only a time in milliseconds counts');
  assert.strictEqual(P.binExpired(null, NOW), false);

  /* The acceptance story: a homeowner note deleted 91 days ago goes, its photo with it; one deleted 10 days ago stays
     with its photo (it can still be restored); a live note is never touched, even on a house with old deleted notes. */
  {
    const db = mem({
      'sites/s1': { mode: 'live' },
      'sites/s1/items/101': note(101, { deletedAt: NOW - 91 * DAY, deletedBy: 'Pat', deletedByUid: 'uP' }),
      'sites/s1/items/102': note(102, { deletedAt: NOW - 10 * DAY, deletedBy: 'Pat', deletedByUid: 'uP' }),
      'sites/s1/items/103': note(103),
      'sites/s1/items/104': note(104, { deletedAt: null, deletedBy: null, deletedByUid: null }),
      'sites/s1/costs/9': { data: { id: 9, deletedAt: NOW - 200 * DAY, photoId: 'phC' } },
      'sites/s2': { mode: 'live' },
      'sites/s2/items/7': note(7, { deletedAt: NOW - 120 * DAY, photoAud: 'team', edits: [{ snap: { photoId: 'phOld7' } }] }),
    });
    const b = bucket();
    ['live/sites/s1/photos/ph101', 'live/sites/s1/photos/ph102', 'live/sites/s1/photos/ph103', 'live/sites/s1/photos/phC',
      'live/sites/s2/photos-team/ph7', 'live/sites/s2/photos/phOld7'].forEach((f) => b.files.add(f));
    const r = await P.purgeBin(db, b, NOW, () => { throw new Error('nothing should fail'); });
    assert.ok(!db.docs.has('sites/s1/items/101'), 'deleted 91 days ago: the note is gone');
    assert.ok(!b.files.has('live/sites/s1/photos/ph101'), 'and its photo is gone');
    assert.ok(db.docs.has('sites/s1/items/102'), 'deleted 10 days ago: the note stays for restore');
    assert.ok(b.files.has('live/sites/s1/photos/ph102'), 'and its photo stays');
    assert.ok(db.docs.has('sites/s1/items/103') && b.files.has('live/sites/s1/photos/ph103'), 'a live note and its photo are never touched');
    assert.ok(db.docs.has('sites/s1/items/104'), 'a restored note is never touched');
    assert.ok(db.docs.has('sites/s1/costs/9') && b.files.has('live/sites/s1/photos/phC'), 'only notes (items) are purged');
    assert.ok(!db.docs.has('sites/s2/items/7') && !b.files.has('live/sites/s2/photos-team/ph7') && !b.files.has('live/sites/s2/photos/phOld7'),
      'every house is swept; a team-only photo and an older photo from the note history go too');
    assert.ok(db.docs.has('sites/s1') && db.docs.has('sites/s2'), 'the houses themselves stay');
    assert.deepStrictEqual([r.houses, r.purged, r.kept], [2, 2, 0]);
    assert.ok(db.queries.every((q) => /^sites\/[^/]+\/items$/.test(q[0]) && q[1] === 'data.deletedAt'), 'asks each house only for notes deleted before the cutoff');
    assert.ok(db.queries.every((q) => q[3] === NOW - 90 * DAY), 'the cutoff is 90 days before now');

    /* a second night does nothing more */
    const r2 = await P.purgeBin(db, b, NOW + DAY, () => {});
    assert.deepStrictEqual([r2.purged, r2.kept], [0, 0]);
    assert.ok(db.docs.has('sites/s1/items/102'), 'still kept: 11 days');
    /* day 90 of the second note */
    await P.purgeBin(db, b, NOW + 80 * DAY, () => {});
    assert.ok(!db.docs.has('sites/s1/items/102') && !b.files.has('live/sites/s1/photos/ph102'), 'on its 90th day the second note and photo go');
  }

  /* A photo that cannot be removed keeps its note, so the next night tries again (never a note gone with its photo left) */
  {
    const db = mem({ 'sites/s1/items/5': note(5, { deletedAt: NOW - 95 * DAY }) });
    const b = bucket({ 'live/sites/s1/photos/ph5': Object.assign(new Error('storage unavailable'), { code: 503 }) });
    b.files.add('live/sites/s1/photos/ph5');
    const logs = [];
    const r = await P.purgeBin(db, b, NOW, (e) => logs.push(e));
    assert.ok(db.docs.has('sites/s1/items/5'), 'the note stays while its photo could not be removed');
    assert.deepStrictEqual([r.purged, r.kept], [0, 1]);
    assert.ok(logs.length >= 1, 'the failure is logged');
  }

  /* A photo already gone counts as done: the note still goes */
  {
    const db = mem({ 'sites/s1/items/6': note(6, { deletedAt: NOW - 95 * DAY }) });
    const r = await P.purgeBin(db, bucket(), NOW, () => { throw new Error('a missing file is not an error'); });
    assert.ok(!db.docs.has('sites/s1/items/6'));
    assert.strictEqual(r.purged, 1);
  }

  /* One house that fails does not stop the others; the run then fails so it is retried */
  {
    const db = mem({ 'sites/bad/items/1': note(1, { deletedAt: NOW - 95 * DAY }), 'sites/ok/items/2': note(2, { deletedAt: NOW - 95 * DAY }) });
    const orig = db.collection;
    db.collection = (c) => { const x = orig(c); const d = x.doc; x.doc = (id) => { const r = d(id); if (id === 'bad') r.collection = () => ({ where: () => ({ get: async () => { throw new Error('boom'); } }) }); return r; }; return x; };
    await assert.rejects(P.purgeBin(db, bucket(), NOW, () => {}), (e) => /1 of 2 houses failed/.test(e.message) && e.siteIds.join() === 'bad');
    assert.ok(!db.docs.has('sites/ok/items/2'), 'the good house was still swept');
  }

  /* onRecordDeleted: the purge already removed the files, so the delete event it causes does nothing more. A note that
     was not deleted through the bin (an older app's hard delete) still takes its photos, as before. */
  {
    const params = { siteId: 's1', coll: 'items', docId: '101' };
    const purged = planDelete(params, note(101, { deletedAt: NOW - 91 * DAY }), NOW);
    assert.strictEqual(purged.earlyReturn, 'bin-purged', 'the purge took the files first');
    assert.deepStrictEqual(purged.paths, []);
    const old = planDelete(params, note(101), NOW);
    assert.strictEqual(old.earlyReturn, null, 'a hard delete still clears its photos');
    const young = planDelete(params, note(101, { deletedAt: NOW - 5 * DAY }), NOW);
    assert.strictEqual(young.earlyReturn, null, 'a deleted note removed before 90 days (an older app) still clears its photos');
  }

  /* index.js: exported, scheduled once a day, swept with this library, logged, and fails so the scheduler retries */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const i = src.indexOf('exports.purgeRecentlyDeleted');
    assert.ok(i > 0, 'purgeRecentlyDeleted is exported');
    const blk = src.slice(i, src.indexOf('\n});', i));
    assert.ok(/onSchedule\(\{ schedule: 'every day [0-9:]+', timeZone: 'America\/Detroit', retryCount: 3 \}/.test(blk), 'once a day, retried');
    assert.ok(/binPurge\.purgeBin\(db, /.test(blk) && /logError\('purgeRecentlyDeleted'/.test(blk) && /throw e/.test(blk), 'sweeps, logs, and fails so it is retried');
    const j = src.indexOf('exports.onRecordDeleted');
    const od = src.slice(j, src.indexOf('\n});', j));
    assert.ok(/const now = Date\.now\(\);/.test(od) && /planDelete\(event\.params, doc, now\)\.earlyReturn === 'bin-purged'\) return;/.test(od)
      && od.indexOf("'bin-purged'") < od.indexOf('deleteRecordFiles('), 'onRecordDeleted knows the time and returns before any file delete for a purged note');
  }

  console.log('binPurge: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
