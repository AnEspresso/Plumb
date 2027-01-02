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
  const made = {};   /* when a document was made, for the few tests that say */
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), ref: ref(p), createTime: made[p] ? { toMillis: () => made[p] } : undefined,
    data: () => (docs.has(p) ? JSON.parse(JSON.stringify(docs.get(p))) : undefined) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p), collection: (c) => ({ doc: (id) => ref(p + '/' + c + '/' + id) }),
    update: async (v) => { if (!docs.has(p)) throw new Error('NOT_FOUND ' + p); log.push(['update', p, v]); docs.set(p, Object.assign({}, docs.get(p), JSON.parse(JSON.stringify(v)))); } });
  const db = { docs, log, made,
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

  /* Peter, 12/25/2026: a person taken off a house: the links they made for it close; nobody else's do, and no other house's */
  const without = (h, u) => { const x = JSON.parse(JSON.stringify(h)); delete x.members[u]; x.memberUids = x.memberUids.filter((v) => v !== u); return x; };
  const HOUSE_T = without(HOUSE, 'uT');
  {
    const only = (h, f) => { const x = JSON.parse(JSON.stringify(h)); f(x); return x; };
    assert.deepStrictEqual(R.membersRemoved(HOUSE, HOUSE_T), ['uT']);
    assert.deepStrictEqual(R.membersRemoved(HOUSE, HOUSE), [], 'an ordinary house save');
    assert.deepStrictEqual(R.membersRemoved(HOUSE_T, HOUSE), [], 'someone joining');
    assert.deepStrictEqual(R.membersRemoved(null, HOUSE), [], 'a new house');
    assert.deepStrictEqual(R.membersRemoved(HOUSE, only(HOUSE, (h) => { delete h.members.uT; })), ['uT'], 'gone from members, still in memberUids: the rules already refuse them');
    assert.deepStrictEqual(R.membersRemoved(only(HOUSE, (h) => { delete h.members.uT; }), HOUSE_T), ['uT'], 'an older record that had them only in memberUids');
    assert.deepStrictEqual(R.membersRemoved(HOUSE, only(HOUSE, (h) => { h.memberUids = ['uO', 'uH']; })), [], 'a phone that is behind saved memberUids without them; members still has them, so they are still on the house');
    assert.deepStrictEqual(R.membersRemoved(HOUSE, without(HOUSE_T, 'uH')).sort(), ['uH', 'uT'], 'two people in one save');
  }
  {
    const db = mem({
      'sites/s1': HOUSE_T,
      'packets/tGone': pk('s1', 'uT', { q: [{ text: 'Gate?', t: 1 }] }),
      'packets/tGone2': pk('s1', 'uT'),
      'packets/tShut': pk('s1', 'uT', { revoked: true, expires: NOW - 10 }),
      'packets/tHouseShut': pk('s1', 'uT', { revoked: true, siteDeleted: true, expires: NOW - 10 }),
      'packets/tOwner': pk('s1', 'uO'),
      'packets/tNoMaker': pk('s1', undefined),
      'packets/tElse': pk('s2', 'uT'),
    });
    const r = await R.onMembersRemoved(db, 's1', HOUSE, HOUSE_T, NOW);
    assert.deepStrictEqual(r, { closed: 2, already: 2 });
    for (const t of ['tGone', 'tGone2']) {
      const d = db.docs.get('packets/' + t);
      assert.ok(d.revoked === true && d.expires < NOW, t + ' is closed'); assert.strictEqual(d.retiredWhy, 'member-removed');
      assert.strictEqual(d.siteDeleted, undefined, 'the house is still there, so the link does not say it was deleted');
    }
    assert.deepStrictEqual(Object.keys(db.log[0][2]).sort(), ['expires', 'retiredAt', 'retiredWhy', 'revoked'], 'only the closing fields change');
    for (const t of ['tOwner', 'tNoMaker', 'tElse']) assert.strictEqual(db.docs.get('packets/' + t).revoked, undefined, t + ' stays open');
    assert.deepStrictEqual(await R.onMembersRemoved(db, 's1', HOUSE, HOUSE_T, NOW + 1000), { closed: 0, already: 4 }, 'retried: nothing more to do');
    /* the house is deleted later: every link still ends up marked as the house being gone */
    await R.onHouseWrite(db, 's1', HOUSE_T, Object.assign({}, HOUSE_T, { deleted: NOW }), NOW + 2000);
    assert.strictEqual(db.docs.get('packets/tGone').siteDeleted, true);
  }
  /* an everyday save, a join, and a house delete read nothing here (closeLinksOnHouseDelete does the delete) */
  for (const [b, a] of [[HOUSE, Object.assign({}, HOUSE, { updatedAt: NOW })], [HOUSE_T, HOUSE], [HOUSE, null], [HOUSE, Object.assign({}, HOUSE_T, { deleted: NOW })], [null, HOUSE]]) {
    const db = mem({ 'sites/s1': HOUSE, 'packets/t1': pk('s1', 'uT') });
    let reads = 0; const c = db.collection; db.collection = (n) => { reads++; return c(n); };
    assert.strictEqual(await R.onMembersRemoved(db, 's1', b, a, NOW), null); assert.strictEqual(reads, 0);
  }
  /* the event ran late (a retry) and the person is already back on the house: their links stay open */
  {
    const db = mem({ 'sites/s1': HOUSE, 'packets/t1': pk('s1', 'uT') });
    assert.strictEqual(await R.onMembersRemoved(db, 's1', HOUSE, HOUSE_T, NOW), null);
    assert.strictEqual(db.docs.get('packets/t1').revoked, undefined);
  }

  /* Jan 2 2027: a crew link closes with its booking: when the booking is removed, its link is turned off, or it goes to another crew */
  const bk = (o) => Object.assign({ id: 'bk1', subName: 'Ace Framing', trade: 'framing', start: 1, end: 2, status: 'pending', pkToken: 'tNow' }, o || {});
  const onBk = (o) => ({ bookingId: 'bk1', ...(o || {}) });
  const links = (extra) => Object.assign({
    'packets/tNow': pk('s1', 'uT', onBk({ resp: { status: 'confirmed' }, q: [{ text: 'Gate?', t: 1 }] })),
    'packets/tSentBefore': pk('s1', 'uO', onBk()),
    'packets/tOver': pk('s1', 'uO', onBk({ revoked: true, expires: NOW - 10 })),
    'packets/tOtherBooking': pk('s1', 'uT', onBk({ bookingId: 'bk2' })),
    'packets/tSameIdElsewhere': pk('s2', 'uT', onBk()),
  }, extra || {});
  const isOpen = (db, t) => db.docs.get('packets/' + t).revoked === undefined && db.docs.get('packets/' + t).expires === LATER;
  const over = (db, t) => { const d = db.docs.get('packets/' + t); return d.revoked === true && d.expires < NOW && d.retiredWhy === 'booking-ended'; };
  for (const [name, after, cur] of [['removed', null, null], ['its link turned off', bk({ pkToken: '' }), bk({ pkToken: '' })], ['another crew', bk({ subName: 'Volt' }), bk({ subName: 'Volt' })]]) {
    const db = mem(links(cur ? { 'sites/s1/bk/bk1': { data: cur } } : {}));
    const r = await R.onBookingWrite(db, 's1', 'bk1', bk(), after, NOW, NOW);
    assert.deepStrictEqual(r, { closed: 2, already: 1 }, name);
    assert.ok(over(db, 'tNow') && over(db, 'tSentBefore'), name + ': the link a teammate made and one sent earlier for the same booking both close');
    assert.ok(isOpen(db, 'tOtherBooking') && isOpen(db, 'tSameIdElsewhere'), name + ': no other booking or house is touched');
    const d = db.docs.get('packets/tNow');
    assert.ok(d.resp.status === 'confirmed' && d.q.length === 1, name + ': what the crew said stays on it'); assert.strictEqual(d.siteDeleted, undefined, 'the house is still there');
    assert.deepStrictEqual(Object.keys(db.log[0][2]).sort(), ['expires', 'retiredAt', 'retiredWhy', 'revoked'], name + ': only the closing fields change');
    assert.deepStrictEqual(await R.onBookingWrite(db, 's1', 'bk1', bk(), after, NOW + 1000, NOW), { closed: 0, already: 3 }, name + ': retried, nothing more to do');
  }
  /* everyday saves read nothing: a new booking, other dates, an answer, a first link, a link sent again */
  for (const [b, a] of [[null, bk()], [bk(), bk({ start: 5, end: 6 })], [bk(), bk({ status: 'confirmed', pkResp: { status: 'confirmed' } })], [bk({ pkToken: undefined }), bk()], [bk(), bk({ pkToken: 'tNew' })], [bk({ pkToken: '' }), bk({ pkToken: '', subName: 'Volt' })]]) {
    const db = mem(links()); let reads = 0; const c = db.collection; db.collection = (n) => { reads++; return c(n); };
    assert.strictEqual(await R.onBookingWrite(db, 's1', 'bk1', b, a, NOW, NOW), null); assert.strictEqual(reads, 0);
  }
  /* a link made just before its booking was removed, whose own save never landed, closes too */
  {
    const db = mem({ 'packets/tNow': pk('s1', 'uT', onBk()) });
    assert.deepStrictEqual(await R.onBookingWrite(db, 's1', 'bk1', bk({ pkToken: undefined }), null, NOW, NOW), { closed: 1, already: 0 });
  }
  /* the event comes late: the builder turned the link off and has since sent a new one, before or after the booking's save with it */
  {
    const db = mem(links({ 'sites/s1/bk/bk1': { data: bk({ pkToken: 'tNew' }) }, 'packets/tNew': pk('s1', 'uT', onBk()) }));
    await R.onBookingWrite(db, 's1', 'bk1', bk(), bk({ pkToken: '' }), NOW, NOW - 60000);
    assert.ok(over(db, 'tNow') && isOpen(db, 'tNew'), 'the new link stays open');
    const db2 = mem(links({ 'sites/s1/bk/bk1': { data: bk({ pkToken: '' }) }, 'packets/tNew': pk('s1', 'uT', onBk()) })); db2.made['packets/tNew'] = NOW - 30000; db2.made['packets/tNow'] = NOW - 90000;
    await R.onBookingWrite(db2, 's1', 'bk1', bk(), bk({ pkToken: '' }), NOW, NOW - 60000);
    assert.ok(over(db2, 'tNow') && isOpen(db2, 'tNew'), 'made after the link was turned off, so it stays open');
  }
  /* late again: another crew has the booking, with a link of its own */
  {
    const db = mem(links({ 'sites/s1/bk/bk1': { data: bk({ subName: 'Volt', pkToken: 'tVolt' }) }, 'packets/tVolt': pk('s1', 'uT', onBk({ sub: 'Volt' })) }));
    await R.onBookingWrite(db, 's1', 'bk1', bk(), bk({ subName: 'Volt' }), NOW, NOW);
    assert.ok(over(db, 'tNow') && isOpen(db, 'tVolt'));
  }

  /* the triggers are wired in index.js, retried, and log their failures */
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
    i = src.indexOf('exports.closeLinksOnMemberRemoved');
    assert.ok(i > 0, 'closeLinksOnMemberRemoved is exported');
    blk = src.slice(i, i + 700);
    assert.ok(/onDocumentUpdated\(\{ document: 'sites\/\{siteId\}', retry: true \}/.test(blk), 'runs on every house save, retried');
    assert.ok(/packetRetire\.onMembersRemoved\(db, /.test(blk) && /logError\('closeLinksOnMemberRemoved'/.test(blk) && /throw e/.test(blk), 'closes, logs, and fails so it is retried');
  }
  {
    const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
    const i = src.indexOf('exports.closeLinksOnBookingEnd'), blk = src.slice(i, i + 800);
    assert.ok(i > 0 && /onDocumentWritten\(\{ document: 'sites\/\{siteId\}\/bk\/\{bookingId\}', retry: true \}/.test(blk), 'runs on every booking write and delete, retried');
    assert.ok(/packetRetire\.onBookingWrite\(db, /.test(blk) && /logError\('closeLinksOnBookingEnd'/.test(blk) && /throw e/.test(blk), 'closes, logs, and fails so it is retried');
  }
  console.log('packetRetire test: ok');
})().catch((e) => { console.error('packetRetire test FAILED:', e && e.message); process.exit(1); });
