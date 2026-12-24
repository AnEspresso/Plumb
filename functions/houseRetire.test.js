'use strict';
/* F5 (launch audit, Peter's decision 12/19/2026): deleting a builder account no longer erases the house for the
   homeowner and crews. Each house the person ran alone stays read-only for 90 days, the builder gets a PDF and a
   JSON backup, the homeowner gets their own copy, reminder emails go 30 and 7 days before the end (once each,
   never to crews), and the house is erased after 90 days. Plain node with an in-memory Firestore. */
const assert = require('assert');
const FV = { arrayRemove: (u) => ({ __arrRemove: u }), delete: () => ({ __del: true }) };
const Module = require('module'); const _load = Module._load;   // CI installs no firebase-admin: stub the one import
Module._load = function (r, ...a) { return r === 'firebase-admin/firestore' ? { FieldValue: FV } : _load.call(this, r, ...a); };
const { deleteAccount } = require('./lib/deleteAccount');
const R = require('./lib/houseRetire');

const DAY = 864e5;
function applyUpdate(doc, patch) {
  const out = JSON.parse(JSON.stringify(doc || {}));
  for (const [k, v] of Object.entries(patch)) {
    const parts = k.split('.'); let o = out;
    for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
    const last = parts[parts.length - 1];
    if (v && v.__del) delete o[last];
    else if (v && v.__arrRemove !== undefined) o[last] = (o[last] || []).filter(x => x !== v.__arrRemove);
    else o[last] = v;
  }
  return out;
}
function mem(seed, me) {
  const docs = new Map(Object.entries(seed));
  const kids = (p) => [...docs.keys()].filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => docs.get(p), ref: ref(p) });
  const ref = (p) => ({ path: p, id: p.split('/').pop(),
    get: async () => snap(p),
    set: async (v) => { docs.set(p, Object.assign({}, docs.get(p) || {}, JSON.parse(JSON.stringify(v)))); },
    update: async (v) => { if (!docs.has(p)) throw new Error('NOT_FOUND ' + p); docs.set(p, applyUpdate(docs.get(p), v)); },
    delete: async () => { docs.delete(p); },
    listCollections: async () => [...new Set([...docs.keys()].filter(k => k.startsWith(p + '/')).map(k => k.slice(p.length + 1).split('/')[0]))].map(id => coll(p + '/' + id)),
    collection: (c) => coll(p + '/' + c) });
  const query = (p, preds) => ({
    where: (f, op, v) => query(p, preds.concat([[f, op, v]])),
    get: async () => {
      const q = (p === 'sites' && preds.some(x => x[0] === 'memberUids')) ? [...docs.keys()].filter(k => /^sites\/[^/]+$/.test(k)).filter(k => (docs.get(k).memberUids || []).includes(me))
        : kids(p).filter(k => preds.every(([f, op, v]) => { const x = (docs.get(k) || {})[f]; return op === '==' ? x === v : op === '<=' ? x <= v : op === 'array-contains' ? (x || []).includes(v) : false; }));
      return { docs: q.map(snap), empty: !q.length, size: q.length };
    } });
  const coll = (p) => Object.assign(query(p, []), { path: p, doc: (id) => ref(p + '/' + id),
    limit: (n) => ({ get: async () => { const k = kids(p).slice(0, n); return { docs: k.map(snap), empty: !k.length, size: k.length }; } }) });
  return { docs, collection: (c) => coll(c),
    batch: () => { const ops = []; return { delete: (r) => ops.push(r.path), commit: async () => { ops.forEach(p => docs.delete(p)); } }; },
    collectionGroup: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }),
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, v) => { docs.set(r.path, applyUpdate(docs.get(r.path), v)); } }) };
}
const auth = () => ({ deleted: [], async deleteUser(u) { this.deleted.push(u); } });
const bucketOf = () => ({ deleted: [], files: ['live/sites/h1/items/p1', 'live/sites/h1/costs/c1'],
  async deleteFiles(o) { this.deleted.push(o.prefix); }, async getFiles(o) { return [this.files.filter(f => f.startsWith(o.prefix)).map(name => ({ name }))]; } });

/* A house the builder runs alone, with a homeowner and a crew, and every kind of record the homeowner was promised. */
const HOUSE = () => ({ mode: 'live', members: { bob: 'builder', ana: 'client', cal: 'sub' }, memberUids: ['bob', 'ana', 'cal'],
  meta: { street: '12 Oak Lane', city: 'Ann Arbor', contractC: 51234567, members: { bob: 'builder', ana: 'client', cal: 'sub' },
    memberInfo: { bob: { name: 'Bob Builder' }, ana: { name: 'Ana Ruiz', email: 'ana@example.test' }, cal: { name: 'Cal Crew' } } } });
const seed = () => ({
  'sites/h1': HOUSE(),
  'sites/h1/items/n1': { data: { id: 'n1', cap: 'Footings poured', t: 1765000000000, share: true, photoId: 'p1' } },
  'sites/h1/items/n2': { data: { id: 'n2', cap: 'Crew paid for framing', t: 1765000001000 } },
  'sites/h1/sel/s1': { data: { id: 's1', item: 'Kitchen tile', status: 'approved' } },
  'sites/h1/selok/s1_1': { data: { id: 's1_1', priceC: 123456, approvedBy: 'Ana Ruiz' } },
  'sites/h1/co/c1': { data: { id: 'c1', no: 1, title: 'Add a window', status: 'approved', amountC: 98765 } },
  'sites/h1/inv/i1': { data: { id: 'i1', no: 'INV-1', status: 'sent', totalC: 1000001 } },
  'sites/h1/costs/k1': { data: { id: 'k1', label: 'Framing crew pay', amountC: 450000 } },
  'sites/h1/draws/d1': { data: { id: 'd1', title: 'Rough-in', amountC: 2000000 } },
  'sites/h1/logs/d20261201': { data: { date: '2026-12-01', text: 'Rain day' } },
  'sites/del': Object.assign(HOUSE(), { meta: { street: '3 Gone St', deleted: 1 } }),
  'sites/del/items/x': { data: {} },
});
const NOW = Date.UTC(2026, 11, 20, 15);

(async () => {
  /* ── 1. account delete: the house stays, read-only, with a purge date 90 days out ── */
  let db = mem(seed(), 'bob'); let a = auth(); let bucket = bucketOf();
  const pv = await deleteAccount(db, a, bucket, 'bob', false, 'bob@example.test', () => {}, { now: NOW });
  assert.deepStrictEqual(pv.preview.ownedSites, ['12 Oak Lane', '3 Gone St']);
  assert.deepStrictEqual(pv.preview.ownedIds, ['h1', 'del'], 'the sheet can offer a download for each house');
  assert.strictEqual(pv.preview.keepDays, 90, 'the sheet says how long houses stay');
  let r = await deleteAccount(db, a, bucket, 'bob', true, 'bob@example.test', () => {}, { now: NOW });
  assert.deepStrictEqual(a.deleted, ['bob'], 'the account itself is deleted');
  const h = db.docs.get('sites/h1');
  assert.ok(h, 'the house document stays');
  for (const k of ['items/n1', 'items/n2', 'sel/s1', 'selok/s1_1', 'co/c1', 'inv/i1', 'logs/d20261201']) assert.ok(db.docs.has('sites/h1/' + k), 'record kept: ' + k);
  assert.ok(!bucket.deleted.includes('live/sites/h1/'), 'its photos stay');
  assert.strictEqual(h.bill.open, false, 'read-only: the rules lock builder and crew writes on bill.open false today');
  assert.strictEqual(h.bill.retired, true, 'marked as a house kept after its builder left');
  assert.strictEqual(h.bill.org, null, 'no company, so a billing restamp can never open it again');
  assert.strictEqual(h.bill.purgeAt, NOW + 90 * DAY, 'purgeAt is 90 days out');
  assert.ok(!h.memberUids.includes('bob') && !('bob' in h.members) && !('bob' in h.meta.memberInfo), 'the builder steps off every member copy');
  assert.strictEqual(h.members.ana, 'client'); assert.strictEqual(h.members.cal, 'sub'); assert.ok(h.memberUids.includes('ana') && h.memberUids.includes('cal'), 'homeowner and crew keep reading it');
  const rec = db.docs.get('retired/h1');
  assert.ok(rec && rec.purgeAt === NOW + 90 * DAY && rec.builderEmail === 'bob@example.test' && rec.siteId === 'h1', 'a server-only purge record holds the date and where to email the builder');
  assert.ok(!JSON.stringify(h).includes('bob@example.test'), 'the builder email never rides the house doc everyone reads');
  assert.strictEqual(r.retired, 1); assert.strictEqual(r.deleted.sites, 1, 'a house the builder had already deleted is erased as before');
  assert.ok(!db.docs.has('sites/del') && !db.docs.has('sites/del/items/x'));

  /* ── 2. builder export: a PDF and a JSON backup ── */
  const ex = await R.buildExport(db, bucket, 'h1', { now: NOW + DAY });
  const json = JSON.parse(ex.json);
  assert.strictEqual(json.format, 'siteplumb-house-backup'); assert.strictEqual(json.version, 1); assert.strictEqual(json.siteId, 'h1');
  assert.strictEqual(json.house.meta.street, '12 Oak Lane');
  assert.ok(Number.isInteger(json.house.meta.contractC) && json.house.meta.contractC === 51234567, 'integer cents kept exactly');
  const byId = (c, id) => json.records[c].find(x => x.id === id).data.data;
  assert.strictEqual(byId('co', 'c1').amountC, 98765); assert.strictEqual(byId('inv', 'i1').totalC, 1000001); assert.strictEqual(byId('selok', 's1_1').priceC, 123456);
  assert.strictEqual(byId('sel', 's1').item, 'Kitchen tile', 'specs and selections kept');
  assert.strictEqual(byId('logs', 'd20261201').date, '2026-12-01', 'dates kept');
  assert.deepStrictEqual(json.photos.sort(), ['live/sites/h1/costs/c1', 'live/sites/h1/items/p1'], 'photo refs listed for a later re-import');
  assert.ok(!ex.json.includes('ana@example.test'), 'old member emails are left out');
  const pdf = ex.pdf.toString('latin1');
  assert.ok(/^%PDF-1\.4/.test(pdf) && /%%EOF\s*$/.test(pdf), 'a real PDF');
  for (const w of ['12 Oak Lane', 'Kitchen tile', 'Add a window', '\\$987.65', 'INV-1', '\\$10,000.01', 'Footings poured', 'Rain day']) assert.ok(new RegExp(w).test(pdf), 'builder PDF shows ' + w);
  /* #513: every amount is on the page, twins or not (whole-cents twins are off by default), and says what still counts */
  {
    const s2 = seed(); delete s2['sites/h1'].meta.contractC;
    Object.assign(s2, { 'sites/h1/docs/site-private': { data: { contractC: 45050050 } },
      'sites/h1/inv/i2': { data: { id: 'i2', no: 'INV-2', title: 'Tile', status: 'sent', total: 1000.1, payments: [{ id: 'a', amount: 1100.1 }, { id: 'b', amount: 5, voidedAt: 9 }] } },
      'sites/h1/inv/i3': { data: { id: 'i3', no: 'INV-3', title: 'Refund', status: 'sent', total: -20.3 } },
      'sites/h1/pmts/p1': { data: { id: 'p1', label: 'Deposit', amount: 250, voidedAt: 9 } }, 'sites/h1/pmts/p2': { data: { id: 'p2', label: 'Second deposit', amount: 75.5 } },
      'sites/h1/costs/k2': { data: { id: 'k2', rt: 'actual', kind: 'committed', payee: 'Oak Framing', amount: 100, adds: [{ amount: 50.25 }] } },
      'sites/h1/costs/k3': { data: { id: 'k3', rt: 'actual', kind: 'spent', payee: 'Oak Framing', amount: 40 } }, 'sites/h1/costs/k4': { data: { id: 'k4', rt: 'line', label: 'Framing', budget: 200 } } });
    const p2 = (await R.buildExport(mem(s2, 'bob'), bucketOf(), 'h1', { now: NOW })).pdf.toString('latin1');
    for (const w of ['Contract: $450,500.50', 'INV-2 Tile - sent - $1,000.10, paid $1,100.10, balance $0.00, homeowner credit $100.00', 'INV-3 Refund - sent - $20.30 credit', 'Deposit - $250.00 - voided, not counted', 'Second deposit - $75.50',
      'Oak Framing - contract $150.25', 'Oak Framing - paid $40.00', 'Framing - budget $200.00']) assert.ok(p2.includes(w), '#513 the closed-house PDF shows "' + w + '"\n' + (p2.match(/\((.*)\) Tj/g) || []).join('\n'));
  }
  assert.ok(/\/Count [2-9]/.test(R.buildPdf('T', Array.from({ length: 200 }, (_, i) => 'line ' + i)).toString('latin1')), 'a long history runs to more pages, nothing cut off');

  /* the signed-in builder's own backup from the app: a builder who may see the money, nobody else */
  { const o = HOUSE(); delete o.meta.memberInfo.bob; assert.strictEqual(R.mayExport(o, 'bob'), true, 'the owner (no roster entry)'); }
  { const o = HOUSE(); o.meta.memberInfo.bob.rpRole = 'owner'; assert.strictEqual(R.mayExport(o, 'bob'), true, 'the owner (marked owner)'); }
  assert.strictEqual(R.mayExport(HOUSE(), 'ana'), false, 'never the homeowner');
  assert.strictEqual(R.mayExport(HOUSE(), 'cal'), false, 'never a crew');
  const pm = (g) => { const x = HOUSE(); x.members.pm = 'builder'; x.meta.memberInfo.pm = Object.assign({ name: 'Pat', rpRole: 'pm' }, g); return x; };
  assert.strictEqual(R.mayExport(pm({}), 'pm'), false, 'a teammate without Money');
  assert.strictEqual(R.mayExport(pm({ gates: { moneyCo: true } }), 'pm'), true, 'a teammate given Money');

  /* ── 3. pre-purge reminders: 30 and 7 days, once each, builder and homeowner, never crews ── */
  const sent = [];
  const deps = { bucket, from: 'SitePlumb <houses@siteplumb.com>', exportUrl: 'https://fn.test/houseExport', appUrl: 'https://siteplumb.com/app/',
    sendEmail: async (m) => { sent.push(m); }, emailOf: async (uid) => ({ ana: 'ana@example.test', cal: 'cal@example.test' })[uid] || '' };
  let out = await R.sweepRetired(db, deps, NOW + 59 * DAY);
  assert.strictEqual(sent.length, 0, 'nothing before 30 days out');
  out = await R.sweepRetired(db, deps, NOW + 60 * DAY + 1000);
  assert.deepStrictEqual(sent.map(m => m.to).sort(), ['ana@example.test', 'bob@example.test'], '30 days out: the builder and the homeowner, no crew');
  const bMail = sent.find(m => m.to === 'bob@example.test'), hMail = sent.find(m => m.to === 'ana@example.test');
  assert.ok(/30 days/.test(bMail.subject + bMail.text) && /12 Oak Lane/.test(bMail.subject));
  const links = bMail.text.match(/https:\/\/fn\.test\/houseExport\?t=[\w-]+&f=(pdf|json)/g) || [];
  assert.strictEqual(links.length, 2, 'the builder email links the PDF and the JSON backup');
  assert.ok(!/houseExport/.test(hMail.text) && /siteplumb\.com\/app\//.test(hMail.text) && /Download this house/.test(hMail.text), 'the homeowner is sent to their own copy in the app, not the builder link');
  assert.ok(!/cal@/.test(JSON.stringify(sent)), 'no email to crews');
  /* Agency's approved words (Peter approved 2026-12-20), word for word, plain ASCII */
  const wsub = bMail.subject, dayB = (bMail.text.match(/, on (.+?), this house/) || [])[1];
  assert.strictEqual(wsub, 'SitePlumb: 12 Oak Lane will be erased in 30 days', 'approved subject');
  assert.ok(dayB, 'the builder email names the day');
  const bt = bMail.text.split('\n\n');
  assert.strictEqual(bt[0], 'The SitePlumb account for 12 Oak Lane was closed. We kept the house read-only so nothing was lost.');
  assert.strictEqual(bt[1], 'In 30 days, on ' + dayB + ', this house and all its photos will be erased for good.');
  assert.strictEqual(bt[2], 'Download your copy before ' + dayB + ':');
  assert.ok(/^1\. House record \(PDF\): https:/.test(bt[3]) && /^2\. Backup file \(JSON\) for your records, or to bring the house back later: https:/.test(bt[4]));
  assert.strictEqual(bt[5], 'Both links work until ' + dayB + '. Questions? Email support@siteplumb.com.');
  const ht = hMail.text.split('\n\n');
  assert.strictEqual(ht[0], 'Your builder closed their SitePlumb account. We kept 12 Oak Lane read-only so you can still view your records and photos.');
  assert.strictEqual(ht[1], 'In 30 days, on ' + dayB + ', this house and all its photos will be erased for good.');
  assert.strictEqual(ht[2], 'To save your own copy before ' + dayB + ':');
  assert.strictEqual(ht[3], '1. Open SitePlumb: https://siteplumb.com/app/');
  assert.strictEqual(ht[4], '2. Sign in and open 12 Oak Lane.');
  assert.strictEqual(ht[5], '3. Tap Download this house, then Print / Save as PDF.');
  assert.strictEqual(ht[6], 'Questions? Email support@siteplumb.com.');
  assert.ok(!/[^\x20-\x7e\n]|'/.test(wsub + bMail.text + hMail.text), 'plain ASCII, no apostrophes');
  await R.sweepRetired(db, deps, NOW + 61 * DAY);
  await R.sweepRetired(db, deps, NOW + 70 * DAY);
  assert.strictEqual(sent.length, 2, 'the 30-day reminder goes once, however often the check runs');
  await R.sweepRetired(db, deps, NOW + 83 * DAY + 1000);
  assert.strictEqual(sent.length, 4, '7 days out: one more each');
  assert.ok(sent.slice(2).every(m => /7 days/.test(m.subject + m.text)));
  await R.sweepRetired(db, deps, NOW + 85 * DAY); assert.strictEqual(sent.length, 4, 'the 7-day reminder goes once');
  /* a failed send is tried again next run, and the one that went is not sent twice */
  {
    const db2 = mem(seed(), 'bob'); await deleteAccount(db2, auth(), bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    const s2 = []; let fail = true;
    const d2 = Object.assign({}, deps, { sendEmail: async (m) => { if (fail && m.to === 'ana@example.test') throw new Error('provider down'); s2.push(m.to); } });
    await assert.rejects(R.sweepRetired(db2, d2, NOW + 60 * DAY + 1000), /failed/);
    fail = false; await R.sweepRetired(db2, d2, NOW + 61 * DAY);
    assert.deepStrictEqual(s2, ['bob@example.test', 'ana@example.test'], 'each person gets the reminder exactly once');
  }
  /* a claim that cannot be released (that reminder would never be retried) is logged, not swallowed */
  {
    const db5 = mem(seed(), 'bob'); await deleteAccount(db5, auth(), bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    const logged = [];
    const d5 = Object.assign({}, deps, { log: (e) => logged.push(e),
      sendEmail: async (m) => { if (m.to === 'ana@example.test') throw new Error('provider down'); } });
    /* releasing a claim is the only plain update on the purge record: make that write fail */
    const realColl = db5.collection;
    db5.collection = (c) => { const x = realColl(c); if (c !== 'retired') return x;
      return Object.assign({}, x, { where: (...a) => ({ get: async () => { const s = await x.where(...a).get();
        s.docs.forEach(d => { d.ref.update = async () => { throw new Error('write refused'); }; }); return s; } }) }); };
    await assert.rejects(R.sweepRetired(db5, d5, NOW + 60 * DAY + 1000), /failed/);
    const rel = logged.find(e => e.siteId === 'h1' && /release/.test(e.step || '') && /write refused/.test(e.error || ''));
    assert.ok(rel, 'a reminder claim that could not be released is logged with its house, step and error: ' + JSON.stringify(logged));
    assert.ok(logged.some(e => e.siteId === 'h1' && /provider down/.test(e.error || '')), 'the failed send is still logged too');
  }
  /* a logger that throws does not hide the failure: it falls back to the function log */
  {
    const db6 = mem(seed(), 'bob'); await deleteAccount(db6, auth(), bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    const d6 = Object.assign({}, deps, { log: () => { throw new Error('logger broke'); },
      sendEmail: async () => { throw new Error('provider down'); } });
    const errLines = []; const ce = console.error; console.error = (...a) => errLines.push(a.join(' '));
    try { await assert.rejects(R.sweepRetired(db6, d6, NOW + 60 * DAY + 1000), /failed/); } finally { console.error = ce; }
    assert.ok(errLines.some(l => /h1/.test(l) && /provider down/.test(l) && /logger broke/.test(l)), 'the failure reaches the function log when the logger throws: ' + JSON.stringify(errLines));
  }

  /* ── 4. the export link works for the builder until the purge, then never ── */
  const tok = new URL(links[0]).searchParams.get('t');
  const got = await R.exportByToken(db, bucket, tok, NOW + 61 * DAY);
  assert.ok(got && got.siteId === 'h1', 'the emailed link opens the export');
  assert.strictEqual(await R.exportByToken(db, bucket, tok + 'x', NOW + 61 * DAY), null, 'a wrong link opens nothing');
  assert.strictEqual(await R.exportByToken(db, bucket, '', NOW + 61 * DAY), null);

  /* ── 5. after 90 days the house and its files are erased cleanly ── */
  out = await R.sweepRetired(db, deps, NOW + 89 * DAY);
  assert.ok(db.docs.has('sites/h1'), 'not a day early');
  out = await R.sweepRetired(db, deps, NOW + 90 * DAY + 1000);
  assert.deepStrictEqual(out.purged, ['h1']);
  assert.ok(![...db.docs.keys()].some(k => k.startsWith('sites/h1')), 'the house and every record are gone');
  assert.ok(bucket.deleted.includes('live/sites/h1/'), 'its files are gone');
  assert.ok(!db.docs.has('retired/h1'), 'the purge record (and the builder email on it) is gone');
  assert.ok(![...db.docs.keys()].some(k => k.startsWith('retiredLinks/')), 'every export link is gone');
  assert.strictEqual(await R.exportByToken(db, bucket, tok, NOW + 91 * DAY), null, 'the link is dead after the purge');
  /* a house someone reopened (no longer marked) is never erased by an old purge record */
  {
    const db3 = mem(seed(), 'bob'); await deleteAccount(db3, auth(), bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    const s = db3.docs.get('sites/h1'); s.bill = { org: 'o9', open: true }; db3.docs.set('sites/h1', s);
    const o3 = await R.sweepRetired(db3, deps, NOW + 91 * DAY);
    assert.ok(db3.docs.has('sites/h1') && db3.docs.has('sites/h1/items/n1') && !o3.purged.length, 'a reopened house is kept');
  }
  /* the money archive hook (dormant paper trail) runs before the erase */
  {
    const db4 = mem(seed(), 'bob'); await deleteAccount(db4, auth(), bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    const seen = [];
    await R.sweepRetired(db4, Object.assign({}, deps, { archive: async (doc) => { seen.push(doc.id); assert.ok(db4.docs.has('sites/h1/inv/i1'), 'archived while the money is still there'); } }), NOW + 91 * DAY);
    assert.deepStrictEqual(seen, ['h1']);
  }

  /* ── 5b. #519: with the builder gone nobody could change the gate code or cancel a texted link for 90 days, so both
     go with the account, before the builder steps off, and the texted links are erased with the house ── */
  {
    const LINK = (siteId, o) => Object.assign({ siteId, createdBy: 'bob', site: '12 Oak Lane', expires: NOW + 60 * DAY, ctx: { access: { gate: '4417' } } }, o || {});
    const withLinks = () => Object.assign(seed(), {
      'sites/h1/docs/site-access': { data: { id: 'site-access', aud: 'subs', gate: '4417', gateInLinks: true, parking: 'Street', note: 'Lockbox 4417 on the side door' } },
      'sites/h1/docs/plans': { data: { id: 'plans', aud: 'all', n: 'Plans' } },
      'packets/t1': LINK('h1'), 'packets/t2': LINK('h1', { createdBy: 'old-teammate' }), 'packets/t3': LINK('other') });
    const db7 = mem(withLinks(), 'bob'), a7 = auth();
    await deleteAccount(db7, a7, bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
    assert.ok(!db7.docs.has('sites/h1/docs/site-access'), '#519 the gate or lockbox code is off the kept house the same day');
    assert.ok(db7.docs.has('sites/h1/docs/plans'), '#519 the other documents stay for the 90 days');
    for (const k of ['packets/t1', 'packets/t2']) {
      const p = db7.docs.get(k);
      assert.ok(p.revoked === true && p.siteDeleted === true && p.expires < NOW, '#519 every texted link of the kept house is closed, whoever made it: ' + k);
      assert.strictEqual(p.retiredWhy, 'builder-left', '#519 and says why');
    }
    assert.ok(!db7.docs.get('packets/t3').revoked, '#519 a link of another house is left alone');
    await R.sweepRetired(db7, deps, NOW + 90 * DAY + 1000);
    assert.ok(!db7.docs.has('packets/t1') && !db7.docs.has('packets/t2') && db7.docs.has('packets/t3'), '#519 after 90 days the closed links (address, notes, code) are erased with the house');
    /* a house kept before this release still has its code and links: the daily check closes them once, and leaves a reopened house alone */
    {
      const s9 = withLinks(); s9['sites/h1'].bill = { org: null, open: false, retired: true }; s9['retired/h1'] = { siteId: 'h1', purgeAt: NOW + 80 * DAY };
      const db9 = mem(s9, 'bob');
      await R.sweepRetired(db9, deps, NOW);
      assert.ok(!db9.docs.has('sites/h1/docs/site-access') && db9.docs.get('packets/t1').revoked === true, '#519 an already kept house loses its code and links on the next daily check');
      assert.strictEqual(db9.docs.get('retired/h1').shutAt, NOW, '#519 once');
      const s10 = withLinks(); s10['sites/h1'].bill = { org: 'o9', open: true }; s10['retired/h1'] = { siteId: 'h1', purgeAt: NOW + 80 * DAY };
      const db10 = mem(s10, 'bob'); await R.sweepRetired(db10, deps, NOW);
      assert.ok(db10.docs.has('sites/h1/docs/site-access') && !db10.docs.get('packets/t1').revoked, '#519 a reopened house keeps both');
    }
    /* a link or a code that could not be closed stops the delete while the person can still try again */
    for (const [what, coll] of [['links', 'packets'], ['code', 'sites/h1/docs']]) {
      const db8 = mem(withLinks(), 'bob'), a8 = auth(), real = db8.collection;
      const boom = async () => { throw new Error('write refused'); };
      if (coll === 'packets') db8.collection = (c) => (c === 'packets' ? { where: () => ({ get: boom }) } : real(c));
      else db8.collection = (c) => { const x = real(c); return c !== 'sites' ? x : Object.assign({}, x, { where: (...q) => ({ get: async () => { const s = await x.where(...q).get();
        s.docs.forEach((d) => { const rc = d.ref.collection; d.ref.collection = (n) => (n === 'docs' ? { doc: () => ({ delete: boom }) } : rc(n)); }); return s; } }) }); };
      await assert.rejects(deleteAccount(db8, a8, bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW }), /write refused/, '#519 the delete stops: ' + what);
      assert.ok(!db8.docs.has('retired/h1'), '#519 no erase date is set yet: ' + what);
      assert.deepStrictEqual(a8.deleted, [], '#519 the sign-in is still there to try again: ' + what);
      assert.strictEqual(db8.docs.get('sites/h1').members.bob, 'builder', '#519 and the builder is still on the house, so the next try finds it: ' + what);
      db8.collection = real;
      await deleteAccount(mem(Object.fromEntries(db8.docs), 'bob'), a8, bucketOf(), 'bob', true, 'bob@example.test', () => {}, { now: NOW });
      assert.deepStrictEqual(a8.deleted, ['bob'], '#519 the second try finishes: ' + what);
    }
  }

  /* ── 6. index.js wiring: the daily check and the export link are served ── */
  const idx = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  assert.ok(/exports\.houseRetireSweep\s*=\s*onSchedule\(/.test(idx), 'a scheduled server check runs every day');
  assert.ok(/exports\.houseExport\s*=\s*onRequest\(/.test(idx), 'the export link is served');

  console.log('houseRetire: all checks passed (account delete keeps houses read-only 90 days, PDF + JSON export, 30/7-day reminders once each and never to crews, purge after 90 days)');
})().catch(e => { console.error(e); process.exit(1); });
