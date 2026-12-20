'use strict';
/* F9 (launch security audit, Dec 16; L6 in break-it run 3): crew links a teammate made stayed open after the house was
   deleted. The app closed only the links its own user made (rules let only a link's maker change it), so a teammate's
   link kept showing the address, the job and its notes for up to 400 days. The server now closes every crew link of a
   deleted house, whoever made it: when the house is tombstoned, when the house document is removed, and when a link is
   made for a house that is already gone. Plain node, in-memory Firestore. */
const assert = require('assert');
const R = require('./lib/packetRetire');

function mem(seed) {
  const docs = new Map(Object.entries(seed || {})); const log = [];
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), ref: ref(p),
    data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p),
    update: async (v) => { if (!docs.has(p)) throw new Error('NOT_FOUND ' + p); log.push(['update', p, v]); docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); } });
  const db = { docs, log,
    collection: (c) => ({
      doc: (id) => ref(c + '/' + id),
      where: (f, op, v) => {
        assert.strictEqual(op, '==', 'one equality on one field: the automatic index covers it');
        return { get: async () => {
          const out = [];
          for (const [p, d] of docs) if (p.startsWith(c + '/') && p.split('/').length === 2 && d[f] === v) out.push(snap(p));
          return { docs: out, size: out.length, empty: !out.length };
        } };
      } }) };
  return db;
}
const NOW = 1766170000000;
const LATER = NOW + 30 * 86400000;
const pk = (siteId, createdBy, extra) => Object.assign({ siteId, createdBy, site: '12 Oak', sub: 'Ace Framing', expires: LATER, signed: true }, extra || {});
const closed = (d) => d.revoked === true && d.siteDeleted === true && typeof d.expires === 'number' && d.expires < NOW;
const HOUSE = { mode: 'live', members: { uO: 'builder', uT: 'builder', uH: 'client' }, memberUids: ['uO', 'uT', 'uH'], meta: { street: '12 Oak' } };
const TOMB = Object.assign({}, HOUSE, { meta: { street: '12 Oak', deleted: NOW - 5 } });

(async () => {
  /* what counts as a house being deleted */
  assert.strictEqual(R.houseJustDeleted(HOUSE, TOMB), true, 'the owner sets the tombstone');
  assert.strictEqual(R.houseJustDeleted(HOUSE, Object.assign({}, HOUSE, { deleted: NOW })), true, 'an older root deleted stamp counts too');
  assert.strictEqual(R.houseJustDeleted(HOUSE, null), true, 'the house document is removed (account delete)');
  assert.strictEqual(R.houseJustDeleted(TOMB, TOMB), false, 'a later save of a deleted house is not a new delete');
  assert.strictEqual(R.houseJustDeleted(TOMB, null), false, 'removing an already deleted house was closed at the tombstone');
  assert.strictEqual(R.houseJustDeleted(HOUSE, HOUSE), false, 'an ordinary house save');
  assert.strictEqual(R.houseJustDeleted(null, HOUSE), false, 'a new house');
  assert.strictEqual(R.houseGone(null), true); assert.strictEqual(R.houseGone(TOMB), true); assert.strictEqual(R.houseGone(HOUSE), false);

  /* The audit's acceptance test: the owner deletes a house that has a link made by a second builder; the link reads revoked */
  {
    const db = mem({
      'sites/s1': TOMB,
      'packets/tOwner': pk('s1', 'uO'),
      'packets/tTeammate': pk('s1', 'uT'),
      'packets/tOld': pk('s1', 'uT', { revoked: true, siteDeleted: true, expires: NOW - 10 }),
      'packets/tOther': pk('s2', 'uT'),
    });
    const r = await R.onHouseWrite(db, 's1', HOUSE, TOMB, NOW);
    assert.ok(closed(db.docs.get('packets/tTeammate')), 'the teammate\u2019s link is closed');
    assert.ok(closed(db.docs.get('packets/tOwner')), 'the owner\u2019s own link is closed too (the app\u2019s fast path may have missed it offline)');
    assert.strictEqual(db.docs.get('packets/tTeammate').retiredWhy, 'deleted-house');
    assert.strictEqual(db.docs.get('packets/tOther').revoked, undefined, 'another house\u2019s link is untouched');
    assert.strictEqual(db.docs.get('packets/tOther').expires, LATER);
    assert.ok(!db.log.some((l) => l[1] === 'packets/tOld'), 'a link already closed is not written again');
    assert.deepStrictEqual(r, { closed: 2, already: 1 });
    const keys = Object.keys(db.log.find((l) => l[1] === 'packets/tTeammate')[2]).sort();
    assert.deepStrictEqual(keys, ['expires', 'retiredAt', 'retiredWhy', 'revoked', 'siteDeleted'], 'only the closing fields change: no reply, question or work is touched');
    /* retried after a partial run: nothing more to do */
    const again = await R.onHouseWrite(db, 's1', HOUSE, TOMB, NOW + 1000);
    assert.deepStrictEqual(again, { closed: 0, already: 3 });
  }

  /* an ordinary house save touches no link and reads nothing */
  {
    const db = mem({ 'sites/s1': HOUSE, 'packets/t1': pk('s1', 'uT') });
    let reads = 0; const c = db.collection; db.collection = (n) => { reads++; return c(n); };
    const r = await R.onHouseWrite(db, 's1', HOUSE, Object.assign({}, HOUSE, { updatedAt: NOW }), NOW);
    assert.strictEqual(r, null); assert.strictEqual(reads, 0, 'no packet query on an everyday save');
    assert.strictEqual(db.docs.get('packets/t1').revoked, undefined);
  }

  /* the owner deletes their account and the house document goes: its links close */
  {
    const db = mem({ 'packets/t1': pk('s1', 'uT'), 'packets/t2': pk('s1', 'uO') });
    const r = await R.onHouseWrite(db, 's1', HOUSE, null, NOW);
    assert.deepStrictEqual(r, { closed: 2, already: 0 });
    assert.ok(closed(db.docs.get('packets/t1')) && closed(db.docs.get('packets/t2')));
  }

  /* a teammate's phone, offline when the house was deleted, makes a link later: it closes as it lands */
  {
    const db = mem({ 'sites/s1': TOMB, 'packets/tLate': pk('s1', 'uT') });
    const r = await R.onPacketCreated(db, db.collection('packets').doc('tLate'), db.docs.get('packets/tLate'), NOW);
    assert.strictEqual(r, 'closed');
    assert.ok(closed(db.docs.get('packets/tLate')), 'a link made for a deleted house is closed');
  }
  {
    const db = mem({ 'packets/tGone': pk('s9', 'uT') });
    const r = await R.onPacketCreated(db, db.collection('packets').doc('tGone'), db.docs.get('packets/tGone'), NOW);
    assert.strictEqual(r, 'closed'); assert.ok(closed(db.docs.get('packets/tGone')), 'a link for a house that no longer exists is closed');
  }
  {
    const db = mem({ 'sites/s1': HOUSE, 'packets/tLive': pk('s1', 'uT') });
    const r = await R.onPacketCreated(db, db.collection('packets').doc('tLive'), db.docs.get('packets/tLive'), NOW);
    assert.strictEqual(r, null); assert.strictEqual(db.docs.get('packets/tLive').revoked, undefined, 'a link on a live house is left open');
    assert.strictEqual(db.log.length, 0);
  }
  {
    const db = mem({ 'packets/tNoSite': { createdBy: 'uT', expires: LATER } });
    const r = await R.onPacketCreated(db, db.collection('packets').doc('tNoSite'), db.docs.get('packets/tNoSite'), NOW);
    assert.strictEqual(r, null, 'a link naming no house is left to the rules (they refuse to make one)');
  }

  /* both triggers are wired in index.js, retried, and log their failures */
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    let i = src.indexOf('exports.closeLinksOnHouseDelete');
    assert.ok(i > 0, 'closeLinksOnHouseDelete is exported');
    let blk = src.slice(i, i + 700);
    assert.ok(/onDocumentWritten\(\{ document: 'sites\/\{siteId\}', retry: true \}/.test(blk), 'runs on every house write and delete, retried');
    assert.ok(/packetRetire\.onHouseWrite\(db, /.test(blk) && /logError\('closeLinksOnHouseDelete'/.test(blk) && /throw e/.test(blk), 'closes, logs, and fails so it is retried');
    i = src.indexOf('exports.closeLinkOnDeletedHouse');
    assert.ok(i > 0, 'closeLinkOnDeletedHouse is exported');
    blk = src.slice(i, i + 700);
    assert.ok(/onDocumentCreated\(\{ document: 'packets\/\{token\}', retry: true \}/.test(blk), 'runs when a link is made, retried');
    assert.ok(/packetRetire\.onPacketCreated\(db, /.test(blk) && /logError\('closeLinkOnDeletedHouse'/.test(blk) && /throw e/.test(blk), 'closes, logs, and fails so it is retried');
  }
  console.log('packetRetire test: ok');
})().catch((e) => { console.error('packetRetire test FAILED:', e && e.message); process.exit(1); });
