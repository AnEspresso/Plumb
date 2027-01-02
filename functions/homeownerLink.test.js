'use strict';
/* The homeowner's look-only link, server part (lib/homeownerLink.js). One link per house, off until a builder who may invite
   the homeowner turns it on. It shows the builder, the street, the photos shared with the homeowner and, when the house
   shares crew days, the confirmed days by trade. It approves nothing and joins nobody.
   Plain node, in-memory Firestore and bucket. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Writable, Readable } = require('stream');
const L = require('./lib/homeownerLink');
const R = require('./lib/packetRetire');

const DAY = 864e5;
const NOW = Date.UTC(2027, 0, 5, 17);              // Jan 5 2027, noon in Michigan
const mich = (y, m, d) => Date.UTC(y, m - 1, d, 5); // midnight in Michigan in winter: how the app saves a booking's day
const copy = (v) => JSON.parse(JSON.stringify(v));
const at = (d, f) => f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);

function mem(seed) {
  const docs = new Map(Object.entries(copy(seed || {}))); const log = []; let reads = 0;
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), ref: ref(p), data: () => (docs.has(p) ? copy(docs.get(p)) : undefined) });
  const write = (op, p, v) => {
    if (op === 'update' && !docs.has(p)) throw new Error('NOT_FOUND ' + p);
    log.push([op, p]);
    if (op === 'delete') docs.delete(p); else docs.set(p, op === 'update' ? Object.assign({}, docs.get(p), copy(v)) : copy(v));
  };
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => { reads++; return snap(p); },
    set: async (v) => write('set', p, v), update: async (v) => write('update', p, v), delete: async () => write('delete', p),
    collection: (c) => coll(p + '/' + c) });
  const coll = (c) => ({ doc: (id) => ref(c + '/' + id),
    where: (f, op, v) => ({ get: async () => {
      reads++;
      assert.ok(['==', 'array-contains'].includes(op), 'one condition on one field: the automatic index covers it');
      const hit = (d) => (op === '==' ? at(d, f) === v : Array.isArray(at(d, f)) && at(d, f).includes(v));
      const out = [...docs].filter(([p, d]) => p.startsWith(c + '/') && !p.slice(c.length + 1).includes('/') && hit(d)).map(([p]) => snap(p));
      return { docs: out, size: out.length, empty: !out.length };
    } }) });
  return { docs, log, reads: () => reads, collection: coll,
    runTransaction: async (fn) => { const w = [];
      const r = await fn({ get: (x) => x.get(), set: (x, v) => w.push(['set', x.path, v]), update: (x, v) => w.push(['update', x.path, v]) });
      w.forEach((x) => write(...x)); return r; } };
}

/* Everything a real house holds that the link must never show carries the word SECRET. */
const NAMES = { uO: { name: 'Dean Walsh', rpRole: 'owner', email: 'SECRET@x.test' }, uM: { name: 'Mo Money', gates: { moneyJob: true } }, uP: { name: 'Pat PM', rpRole: 'pm' },
  uH: { name: 'SECRET Ana Ruiz' }, uC: { name: 'SECRET Ace Framing', trade: 'framing', phone: 'SECRET 555-0100' } };
const PEOPLE = { uO: 'builder', uM: 'builder', uP: 'builder', uH: 'client', uC: 'sub' };
const house = (meta, over) => Object.assign({ mode: 'live', members: copy(PEOPLE), memberUids: Object.keys(PEOPLE),
  meta: Object.assign({ street: '12 Oak Lane', name: 'SECRET house name', city: 'SECRET city', org: 'org_a', hoCal: true, contractC: 51234567, notes: 'SECRET house note',
    gate: 'SECRET 4321', hoSched: { show: true, why: 'SECRET running behind' }, subs: [{ name: 'SECRET Ace Framing', phone: 'SECRET 555-0100' }],
    memberInfo: copy(NAMES), invites: [{ code: 'SECRETCODE' }] }, meta || {}) }, over || {});
const item = (id, over) => ({ data: Object.assign({ id, cap: 'SECRET words ' + id, area: 'SECRET room', crew: 'SECRET crew', by: 'SECRET Dean', t: Date.UTC(2026, 11, 20, 18), share: true, see: ['ho'], photoAud: 'all', photoId: 'ph_' + id }, over || {}) });
const bk = (id, over) => ({ data: Object.assign({ id, subName: 'SECRET Ace Framing', trade: 'framing', start: mich(2027, 1, 12), end: mich(2027, 1, 16), status: 'confirmed', note: 'SECRET gate 4321', pkToken: 'SECRETTOKEN' }, over || {}) });
const rec = (id) => ({ data: { id, title: 'SECRET ' + id, status: 'sent', amountC: 98765, priceC: 98765, totalC: 98765 } });
function seed(meta, over) {
  const s = { 'sites/h1': house(meta, over), 'sites/h2': house({ street: 'SECRET other street' }),
    'orgs/org_a': { owner: 'uO', members: { uO: 'builder', uM: 'builder' }, prefs: { company: 'Calder Homes', note: 'SECRET' } } };
  for (const c of ['inv', 'co', 'sel', 'selm', 'selmPriv', 'selok', 'pmts', 'costs', 'draws', 'logs', 'docs', 'flags', 'hist', 'mail', 'crewoff', 'invs']) s['sites/h1/' + c + '/r1'] = rec(c);
  s['sites/h1/docs/site-access'] = { data: { gate: 'SECRET 4321' } };
  Object.assign(s, {
    'sites/h1/items/a': item('a'),
    'sites/h1/items/b': item('b', { t: Date.UTC(2026, 11, 28, 18), photos: ['ph_b2', 'ph_b'] }),
    'sites/h1/items/noPhoto': item('noPhoto', { photoId: null }),
    'sites/h1/items/team': item('team', { share: false, see: [], photoAud: 'team', photoId: 'SECRET_team' }),
    'sites/h1/items/crewOnly': item('crewOnly', { share: false, see: ['crew:SECRET Ace Framing'], photoId: 'SECRET_crew' }),
    'sites/h1/items/unshared': item('unshared', { share: false, photoId: 'SECRET_unshared' }),
    'sites/h1/items/untagged': item('untagged', { see: null, photoId: 'SECRET_untagged' }),
    'sites/h1/items/moving': item('moving', { photoAud: 'team', photoId: 'SECRET_moving' }),
    'sites/h1/items/binned': item('binned', { deletedAt: 5, photoId: 'SECRET_binned' }),
    'sites/h1/items/punch': item('punch', { issue: true, status: 'open', punch: { state: 'back', note: 'SECRET', photos: ['SECRET_done'] }, photoId: 'SECRET_punch' }),
    'sites/h1/items/finished': item('finished', { photoId: 'ph_finished', punch: { state: 'ready', photos: ['SECRET_done'] } }),
    'sites/h1/items/theirs': item('theirs', { client: true, photoId: 'SECRET_theirs' }),
    'sites/h1/items/bad': item('bad', { photoId: '../SECRET' }),
    'sites/h2/items/x': item('x', { photoId: 'SECRET_h2' }),
    'sites/h1/bk/k1': bk('k1'),
    'sites/h1/bk/k2': bk('k2', { trade: '', start: mich(2027, 1, 8), end: mich(2027, 1, 8) }),
    'sites/h1/bk/k3': bk('k3', { trade: 'SECRET Bob 555-0100', start: mich(2027, 2, 1), end: null }),
    'sites/h1/bk/wait': bk('wait', { status: 'pending', trade: 'roofing' }),
    'sites/h1/bk/no': bk('no', { status: 'declined', trade: 'roofing' }),
    'sites/h1/bk/change': bk('change', { status: 'modified', trade: 'roofing' }),
    'sites/h1/bk/blank': bk('blank', { status: '', trade: 'roofing' }),
    'sites/h1/bk/nodays': bk('nodays', { trade: 'roofing', start: 'SECRET', end: null }),
    'sites/h2/bk/z': bk('z', { trade: 'roofing' }),
  });
  return s;
}
const BASE = 'https://fn.test/homeownerLinkPhoto';
const user = (uid, over) => Object.assign({ uid, email_verified: true, firebase: { sign_in_provider: 'password' } }, over || {});
const set = (db, uid, action, now, site) => L.setLink(db, user(uid), site || 'h1', action, now || NOW);
const open = (db, token, now) => L.open(db, token, now || NOW, BASE);
const q = (url) => Object.fromEntries(new URL(url).searchParams);
const bucket = (type) => ({ asked: [], file(name) { this.asked.push(name); return { name,
  getMetadata: async () => { if (/missing/.test(name)) { const e = new Error('No such object'); e.code = 404; throw e; } return [{ contentType: type || 'image/jpeg', size: '5' }]; },
  createReadStream: () => Readable.from([Buffer.from('photo')]) }; } });
const photo = (db, url, now) => L.photo(db, bucket(), q(url), now || NOW);
async function on(meta, over) { const db = mem(seed(meta, over)); const r = await set(db, 'uO', 'text'); assert.strictEqual(r.on, true); return { db, token: r.token }; }
const flip = (s, i) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);

const checks = [];
const t = (name, fn) => checks.push([name, fn]);

/* ── what it shows ── */
t('a full house gives out only the builder, the street, the shared photos and the confirmed days', async () => {
  const { db, token } = await on();
  const writes = db.log.length;
  const page = await open(db, token);
  assert.deepStrictEqual(Object.keys(page).sort(), ['builder', 'crewDays', 'photos', 'street']);
  assert.strictEqual(page.builder, 'Calder Homes'); assert.strictEqual(page.street, '12 Oak Lane');
  assert.deepStrictEqual(page.crewDays, [
    { trade: 'Crew', start: '2027-01-08', end: '2027-01-08' },
    { trade: 'Framing', start: '2027-01-12', end: '2027-01-16' },
    { trade: 'Crew', start: '2027-02-01', end: '2027-02-01' }], 'a booking with no trade, or one the app does not know, says Crew');
  page.photos.forEach((p) => assert.deepStrictEqual(Object.keys(p).sort(), ['day', 'url']));
  assert.deepStrictEqual(page.photos.map((p) => [p.day, q(p.url).p]), [['2026-12-28', 'ph_b'], ['2026-12-28', 'ph_b2'], ['2026-12-20', 'ph_a']], 'newest first, and nothing from a punch item');
  const text = JSON.stringify(page);
  assert.ok(!/SECRET/i.test(text), text); assert.ok(!/\d{5,}67|98765/.test(text), 'no amounts'); assert.ok(!text.includes(token), 'a photo address does not carry the link');
  /* a photo address holds two random words (h and s), and about 1 run in 25 one of them spelled h1 by chance */
  assert.ok(!text.replace(/([?&][hs]=)[\w-]{16,}/g, '$1').includes('h1'), 'nor the house id');
  assert.strictEqual(db.log.length, writes, 'opening the link writes nothing');
});
t('crew days only when the house says so', async () => {
  for (const v of [false, undefined, null, 'true', 1]) {
    const { db, token } = await on({ hoCal: v });
    const page = await open(db, token);
    assert.deepStrictEqual(page.crewDays, [], 'hoCal ' + v); assert.strictEqual(page.photos.length, 3, 'photos stay');
  }
  const { db, token } = await on({ hoCal: true });
  assert.strictEqual((await open(db, token)).crewDays.length, 3);
  db.docs.get('sites/h1').meta.hoCal = false;
  assert.deepStrictEqual((await open(db, token)).crewDays, [], 'turned off later: gone on the next open');
});
t('the trade words are the app’s own', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app', 'plumb.js'), 'utf8');
  const block = /const SPECIALTIES=\[([\s\S]*?)\n\];/.exec(app)[1];
  const words = Object.fromEntries([...block.matchAll(/\{id:'(\w+)',label:'([^']+)'/g)].map((m) => [m[1], m[2]]));
  assert.ok(Object.keys(words).length > 25); assert.deepStrictEqual(L.TRADES, words);
});
t('the company name shows only when the builder who made the link is in that company', async () => {
  const s = seed(); s['orgs/org_a'].members = { stranger: 'builder' };
  const db = mem(s); const { token } = await set(db, 'uO', 'text');
  assert.strictEqual((await open(db, token)).builder, 'Dean Walsh', 'else their own name');
  db.docs.get('sites/h1').meta.memberInfo.uO.name = 'dean@x.test';
  assert.strictEqual((await open(db, token)).builder, '', 'never an email');
  db.docs.get('sites/h1').meta.street = ''; assert.strictEqual((await open(db, token)).street, '', 'blank, not a guess');
});

/* ── who turns it on ── */
t('off until a builder who may invite the homeowner turns it on', async () => {
  const db = mem(seed());
  assert.deepStrictEqual(await set(db, 'uO', 'status'), { ok: true, on: false });
  assert.strictEqual(db.log.length, 0, 'asking changes nothing');
  for (const u of ['uP', 'uH', 'uC', 'stranger', '']) for (const a of ['text', 'new', 'off', 'status']) assert.deepStrictEqual(await set(db, u, a), { ok: false, reason: 'not-allowed' }, u + ' ' + a);
  assert.deepStrictEqual(await L.setLink(db, user('uO', { firebase: { sign_in_provider: 'anonymous' } }), 'h1', 'text', NOW), { ok: false, reason: 'not-allowed' });
  assert.deepStrictEqual(await L.setLink(db, null, 'h1', 'text', NOW), { ok: false, reason: 'not-allowed' });
  for (const id of ['gone', '', 'a/b', '__x__', null, {}]) assert.deepStrictEqual(await L.setLink(db, user('uO'), id, 'text', NOW), { ok: false, reason: 'not-allowed' }, String(id));
  assert.deepStrictEqual(await set(db, 'uO', 'join'), { ok: false, reason: 'bad-action' });
  assert.strictEqual(db.log.length, 0);
  const r = await set(db, 'uM', 'text');
  assert.ok(r.ok && r.on && /^[\w-]{32}$/.test(r.token), 'a builder with Money can'); assert.strictEqual(r.textedAt, NOW); assert.strictEqual(r.endsAt, Date.UTC(2028, 0, 5, 17));
  assert.deepStrictEqual([...new Set(db.log.map((x) => x[1]))], ['homeownerLinks/h1'], 'and only the link record is written');
});
t('one link for a house: texting it again keeps it, a new one ends the old one', async () => {
  const { db, token } = await on();
  const again = await set(db, 'uM', 'text', NOW + DAY);
  assert.strictEqual(again.token, token); assert.strictEqual(again.textedAt, NOW + DAY);
  assert.strictEqual((await set(db, 'uO', 'status', NOW + 2 * DAY)).token, token);
  const url = (await open(db, token)).photos[0].url;
  const fresh = await set(db, 'uO', 'new', NOW + DAY);
  assert.notStrictEqual(fresh.token, token);
  assert.strictEqual(await open(db, token), null, 'the old link'); assert.strictEqual(await photo(db, url), null, 'and its photos');
  assert.ok(await open(db, fresh.token));
  assert.strictEqual([...db.docs.keys()].filter((k) => k.startsWith('homeownerLinks/')).length, 1);
});
t('a read-only house and an unconfirmed email: no new link, but off always works', async () => {
  const { db, token } = await on();
  db.docs.get('sites/h1').bill = { open: false };
  assert.deepStrictEqual(await set(db, 'uO', 'text'), { ok: false, reason: 'read-only' }); assert.deepStrictEqual(await set(db, 'uO', 'new'), { ok: false, reason: 'read-only' });
  assert.ok(await open(db, token), 'a link already sent keeps opening');
  db.docs.get('sites/h1').bill = { needEmail: true };
  assert.deepStrictEqual(await L.setLink(db, user('uO', { email_verified: false }), 'h1', 'text', NOW), { ok: false, reason: 'confirm-email' });
  db.docs.get('sites/h1').bill = { open: false };
  assert.deepStrictEqual(await set(db, 'uO', 'off'), { ok: true, on: false }); assert.strictEqual(await open(db, token), null);
});

/* ── a wrong link ── */
t('a guessed, random or changed link gives nothing', async () => {
  const { db, token } = await on();
  for (let i = 0; i < token.length; i++) assert.strictEqual(await open(db, flip(token, i)), null, 'letter ' + i);
  for (const x of ['', 'h1', token.slice(1), token + 'A', token + ' ', 'A'.repeat(32), 'SECRETCODE', null, undefined, 7, {}, [token], { token }]) assert.strictEqual(await open(db, x), null, String(x));
  assert.ok(await open(db, token), 'the real one still opens');
  await set(db, 'uO', 'off');
  assert.strictEqual(await open(db, ''), null, 'a link that is off has no word that opens it');
  assert.strictEqual(await L.photo(db, bucket(), { h: '', i: 'a', p: 'ph_a', e: String(NOW + 1), s: '' }, NOW), null);
});
t('a link opens its own house only', async () => {
  const db = mem(seed()); const a = await set(db, 'uO', 'text'); const b = await set(db, 'uO', 'text', NOW, 'h2');
  assert.notStrictEqual(a.token, b.token);
  const x = q((await open(db, b.token)).photos[0].url), y = q((await open(db, a.token)).photos[0].url);
  assert.strictEqual(await L.photo(db, bucket(), Object.assign({}, y, { i: x.i, p: x.p }), NOW), null, 'a photo of the other house');
  assert.strictEqual(await L.photo(db, bucket(), Object.assign({}, y, { h: x.h }), NOW), null);
});

/* ── photos ── */
t('a photo address opens the photo, and ends by itself', async () => {
  const { db, token } = await on(); const url = (await open(db, token)).photos[0].url;
  assert.ok(url.startsWith(BASE + '?')); assert.ok(!/firebasestorage|storage\.googleapis|token=/.test(url), 'never a Storage address');
  const b = bucket(); const got = await L.photo(db, b, q(url), NOW);
  assert.strictEqual(got.type, 'image/jpeg'); assert.deepStrictEqual(b.asked, ['live/sites/h1/photos/ph_b'], 'from the shared folder only');
  assert.ok(await photo(db, url, NOW + L.PHOTO_MS - 1)); assert.strictEqual(await photo(db, url, NOW + L.PHOTO_MS), null, 'over'); assert.ok(L.PHOTO_MS <= 3600000, 'an hour at most');
});
t('a changed photo address gives nothing', async () => {
  const { db, token } = await on(); const good = q((await open(db, token)).photos[2].url);
  assert.ok(await L.photo(db, bucket(), good, NOW));
  for (const c of [{ e: String(Number(good.e) + 1) }, { e: String(NOW + 9 * DAY) }, { e: 'x' }, { p: 'ph_b' }, { i: 'b', p: 'ph_b' }, { i: 'team', p: 'SECRET_team' }, { p: '../../h2/photos/x' },
    { s: flip(good.s, 3) }, { s: '' }, { s: undefined }, { s: [good.s] }, { h: flip(good.h, 0) }, { h: {} }, { i: undefined }]) assert.strictEqual(await L.photo(db, bucket(), Object.assign({}, good, c), NOW), null, JSON.stringify(c));
  assert.strictEqual(await L.photo(db, bucket(), undefined, NOW), null);
});
t('a photo no longer shared stops at once, and a file that is missing or not a photo is not sent', async () => {
  const { db, token } = await on(); const url = (await open(db, token)).photos[2].url;
  const row = db.docs.get('sites/h1/items/a').data;
  for (const [k, v] of [['share', false], ['see', []], ['deletedAt', 1], ['photoAud', 'team'], ['photoId', 'other'], ['issue', true]]) {
    const was = row[k]; row[k] = v; assert.strictEqual(await photo(db, url), null, k); row[k] = was;
  }
  assert.ok(await photo(db, url));
  for (const type of ['application/pdf', 'image/svg+xml', 'text/html', '']) assert.strictEqual(await L.photo(db, Object.assign(bucket(), { file: () => ({ getMetadata: async () => [{ contentType: type }] }) }), q(url), NOW), null, type);
  row.photoId = 'missing'; assert.strictEqual(await photo(db, (await open(db, token)).photos[2].url), null);
  await assert.rejects(L.photo(db, { file: () => ({ getMetadata: async () => { throw new Error('storage is down'); } }) }, q((await open(db, token)).photos[2].url), NOW), /storage is down/, 'a real failure is not called a missing photo');
});
function fakeRes() {
  const r = new Writable({ write(c, e, cb) { r.body += c; cb(); } });
  return Object.assign(r, { body: '', code: 200, head: {}, headersSent: false, set(k, v) { r.head[k] = v; return r; }, status(c) { r.code = c; return r; }, send(b) { r.end(b || undefined); return r; } });
}
t('the photo is sent with headers that keep it off shared caches', async () => {
  const { db, token } = await on(); const query = q((await open(db, token)).photos[0].url);
  let res = fakeRes(); await L.servePhoto(db, bucket(), { method: 'GET', query }, res, NOW);
  assert.strictEqual(res.code, 200); assert.strictEqual(res.body, 'photo'); assert.strictEqual(res.head['Content-Type'], 'image/jpeg');
  assert.strictEqual(res.head['Cache-Control'], 'private, no-store'); assert.strictEqual(res.head['X-Content-Type-Options'], 'nosniff'); assert.strictEqual(res.head['Referrer-Policy'], 'no-referrer');
  await set(db, 'uO', 'off');
  res = fakeRes(); await L.servePhoto(db, bucket(), { method: 'GET', query }, res, NOW); assert.strictEqual(res.code, 404); assert.strictEqual(res.body, '');
  res = fakeRes(); await L.servePhoto(db, bucket(), { method: 'POST', query }, res, NOW); assert.strictEqual(res.code, 405);
});

/* ── when it stops: each one is checked on the open itself, with no server job run first ── */
const without = (h, u) => { const x = copy(h); delete x.members[u]; x.memberUids = x.memberUids.filter((v) => v !== u); return x; };
const STOPS = {
  'turned off': async (db) => { assert.deepStrictEqual(await set(db, 'uM', 'off'), { ok: true, on: false }); },
  'homeowner removed': (db) => { db.docs.set('sites/h1', without(db.docs.get('sites/h1'), 'uH')); },
  'house deleted (marked)': (db) => { db.docs.get('sites/h1').meta.deleted = NOW; },
  'house deleted (older mark)': (db) => { db.docs.get('sites/h1').deleted = NOW; },
  'house record gone': (db) => { db.docs.delete('sites/h1'); },
  'house not live': (db) => { db.docs.get('sites/h1').mode = 'demo'; },
  'the builder who sent it leaves': (db) => { db.docs.set('sites/h1', without(db.docs.get('sites/h1'), 'uO')); },
  'the builder who sent it is no longer a builder': (db) => { db.docs.get('sites/h1').members.uO = 'sub'; },
  '30 days after the house is finished': (db) => { db.docs.get('sites/h1').meta.doneAt = NOW - 30 * DAY; },
};
Object.entries(STOPS).forEach(([name, stop]) => t('stops: ' + name, async () => {
  const { db, token } = await on(); const url = (await open(db, token)).photos[0].url;
  assert.ok(await photo(db, url));
  await stop(db);
  assert.strictEqual(await open(db, token), null, 'the link'); assert.strictEqual(await photo(db, url), null, 'and a copied photo address');
  const st = await set(db, 'uM', 'status'); assert.ok(!st.on && !st.token, 'and the builder is told it is off');
}));
t('stops: 12 months after it was last texted', async () => {
  const { db, token } = await on(); const year = Date.UTC(2028, 0, 5, 17);
  assert.ok(await open(db, token, year - 1)); const url = (await open(db, token, year - 1)).photos[0].url;
  assert.strictEqual(await open(db, token, year), null); assert.strictEqual(await photo(db, url, year), null);
  assert.strictEqual((await set(db, 'uO', 'text', year - DAY)).token, token, 'texted again in time: 12 more months'); assert.ok(await open(db, token, year + DAY));
  db.docs.get('homeownerLinks/h1').textedAt = null; assert.strictEqual(await open(db, token), null, 'no saved date: off');
});
t('30 days after finished, not before, and a link is not made for a house past it', async () => {
  const { db, token } = await on({ doneAt: NOW - 30 * DAY + 1 });
  assert.ok(await open(db, token)); assert.strictEqual((await set(db, 'uO', 'status')).endsAt, NOW + 1); assert.strictEqual(await open(db, token, NOW + 1), null);
  assert.deepStrictEqual(await set(db, 'uO', 'text', NOW + 1), { ok: false, reason: 'finished' });
  const back = await on({ doneAt: null }); assert.ok(await open(back.db, back.token), 'put back on the book: null is not finished');
});
t('any builder who sent it leaving ends it, and one who did not send it does not', async () => {
  const { db, token } = await on(); const h = copy(db.docs.get('sites/h1'));
  db.docs.set('sites/h1', without(h, 'uM')); assert.ok(await open(db, token), 'Mo never sent it');
  db.docs.set('sites/h1', h); await set(db, 'uM', 'text', NOW + 1);
  db.docs.set('sites/h1', without(h, 'uM')); assert.strictEqual(await open(db, token), null, 'now Mo did');
});
t('a link that is over never opens again, and the next text makes a new one', async () => {
  for (const [name, stop] of Object.entries(STOPS)) {
    if (/gone|deleted|live|finished/.test(name)) continue;
    const { db, token } = await on(); const h = copy(db.docs.get('sites/h1')); await stop(db);
    const r = await set(db, 'uM', 'text', NOW + 1); assert.ok(r.on && r.token !== token, name);
    db.docs.set('sites/h1', h); assert.strictEqual(await open(db, token), null, name + ': the old one stays off'); assert.ok(await open(db, r.token));
  }
});

/* ── the house triggers (lib/packetRetire.js) also close it for good ── */
const link = (db) => db.docs.get('homeownerLinks/h1');
const isShut = (db, why) => { const x = link(db); assert.deepStrictEqual([x.token, x.ref, x.key], ['', '', ''], 'nothing left that opens it'); assert.strictEqual(x.offWhy, why); };
t('house deleted: closed, whoever deleted it, and again changes nothing', async () => {
  const { db } = await on(); const h = copy(db.docs.get('sites/h1')), dead = Object.assign({}, h, { deleted: NOW });
  assert.deepStrictEqual(await R.onHouseWrite(db, 'h1', h, dead, NOW), { closed: 1, already: 0 }); isShut(db, 'deleted-house');
  const n = db.log.length; await R.onHouseWrite(db, 'h1', h, dead, NOW + 1); assert.strictEqual(db.log.length, n);
});
t('the homeowner is taken off and invited back: the old link stays closed', async () => {
  const { db, token } = await on(); const h = copy(db.docs.get('sites/h1')), less = without(h, 'uH');
  db.docs.set('sites/h1', less);
  assert.deepStrictEqual(await R.onMembersRemoved(db, 'h1', h, less, NOW + 5, NOW + 5), { closed: 1, already: 0 }); isShut(db, 'homeowner-removed');
  db.docs.set('sites/h1', h); assert.strictEqual(await open(db, token), null);
});
t('a homeowner who joined after the text and is taken off closes it too', async () => {
  const s = seed(); s['sites/h1'] = without(s['sites/h1'], 'uH'); const db = mem(s); const { token } = await set(db, 'uO', 'text');
  assert.ok(await open(db, token), 'it opens before anyone joins');
  const joined = house(), gone = copy(db.docs.get('sites/h1'));
  assert.deepStrictEqual(await R.onMembersRemoved(db, 'h1', joined, gone, NOW + 5, NOW + 5), { closed: 1, already: 0 }); isShut(db, 'homeowner-removed');
});
t('a late event does not close a link made after the homeowner left', async () => {
  const h = house(), less = without(h, 'uH'), s = seed(); s['sites/h1'] = less; const db = mem(s);
  const { token } = await set(db, 'uO', 'text', NOW + 10);
  await R.onMembersRemoved(db, 'h1', h, less, NOW + 99, NOW); assert.ok(await open(db, token, NOW + 99));
});
t('the builder who sent it is taken off: closed. A crew or another builder: not', async () => {
  for (const [u, shut] of [['uO', true], ['uM', false], ['uC', false]]) {
    const { db } = await on(); const h = copy(db.docs.get('sites/h1')), less = without(h, u); db.docs.set('sites/h1', less);
    await R.onMembersRemoved(db, 'h1', h, less, NOW + 5, NOW + 5);
    if (shut) isShut(db, 'member-removed'); else assert.ok(link(db).token, u);
  }
});
t('a house put back on the book after the 30 days does not open the old link again', async () => {
  const { db, token } = await on(); const h = copy(db.docs.get('sites/h1')); h.meta.doneAt = NOW - 31 * DAY; const back = copy(h); back.meta.doneAt = null;
  db.docs.set('sites/h1', back); await R.onHouseWrite(db, 'h1', h, back, NOW); isShut(db, 'finished'); assert.strictEqual(await open(db, token), null);
  const b = await on(); const early = copy(h); early.meta.doneAt = NOW - DAY;
  assert.strictEqual(await R.onHouseWrite(b.db, 'h1', early, back, NOW), null); assert.ok(await open(b.db, b.token), 'put back within the 30 days: it goes on');
});
t('an account closed: the link closes first, and an erased house leaves no link record', async () => {
  const { db } = await on(); await R.closeHouseLinks(db, 'h1', NOW, R.WHY_LEFT); isShut(db, 'builder-left');
  await R.eraseHouseLinks(db, 'h1'); assert.ok(!db.docs.has('homeownerLinks/h1'));
});
t('an everyday house save reads and writes nothing', async () => {
  const { db } = await on(); const h = copy(db.docs.get('sites/h1')), n = db.reads(), w = db.log.length;
  assert.strictEqual(await R.onHouseWrite(db, 'h1', h, Object.assign({}, h, { updatedAt: 2 }), NOW), null);
  assert.strictEqual(await R.onMembersRemoved(db, 'h1', h, Object.assign({}, h, { updatedAt: 2 }), NOW, NOW), null);
  assert.deepStrictEqual([db.reads(), db.log.length], [n, w]);
});

/* ── ended because a builder left: the builders still on the house are told, so one of them can text a new link ── */
const LEFT = { ok: true, on: false, why: 'builder-left' }, OFF = { ok: true, on: false };
/* takes people off the house the way a save does, then runs the trigger the way the server does */
async function takeOff(db, who, now) {
  const before = copy(db.docs.get('sites/h1')), after = who.reduce(without, before);
  db.docs.set('sites/h1', after); await R.onMembersRemoved(db, 'h1', before, after, now || NOW + 5, now || NOW + 5);
}
t('ended because a builder left: status says so, before the trigger has run and after', async () => {
  const { db, token } = await on(); const h = copy(db.docs.get('sites/h1')), less = without(h, 'uO');
  db.docs.set('sites/h1', less);
  assert.deepStrictEqual(await set(db, 'uM', 'status'), LEFT, 'before');
  await R.onMembersRemoved(db, 'h1', h, less, NOW + 5, NOW + 5);
  assert.deepStrictEqual(await set(db, 'uM', 'status'), LEFT, 'after'); assert.strictEqual(await open(db, token), null);
  for (const u of ['uP', 'uH', 'uC', 'uO', 'stranger']) assert.deepStrictEqual(await set(db, u, 'status'), { ok: false, reason: 'not-allowed' }, u + ' cannot text the link, so is not told');
});
t('ended for any other reason: status does not say a builder left', async () => {
  assert.deepStrictEqual(await set(mem(seed()), 'uM', 'status'), OFF, 'never turned on');
  for (const [name, stop] of Object.entries(STOPS)) {
    if (/^the builder/.test(name)) continue;
    const { db } = await on(); await stop(db);
    assert.ok(!('why' in await set(db, 'uM', 'status')), name);
  }
  const { db } = await on(); assert.deepStrictEqual(await set(db, 'uM', 'status', Date.UTC(2028, 0, 5, 17)), OFF, '12 months');
  await takeOff(db, ['uH']); assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF, 'the homeowner taken off, after the trigger');
});
t('a builder left, and something else would have ended the link too: status does not ask for a new one', async () => {
  const gone = async () => { const x = await on(); await takeOff(x.db, ['uO']); assert.deepStrictEqual(await set(x.db, 'uM', 'status'), LEFT); return x.db; };
  let db = await gone(); await takeOff(db, ['uH']); assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF, 'the homeowner taken off later');
  db = (await on()).db; await takeOff(db, ['uO', 'uH']); assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF, 'both in one save');
  db = await gone(); db.docs.get('sites/h1').meta.doneAt = NOW - 30 * DAY; assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF, 'finished over 30 days');
  db = await gone(); assert.deepStrictEqual(await set(db, 'uM', 'status', Date.UTC(2028, 0, 5, 17)), OFF, '12 months');
  db = await gone(); db.docs.get('sites/h1').meta.deleted = NOW; assert.ok(!('why' in await set(db, 'uM', 'status')), 'house deleted');
  db = await gone(); assert.deepStrictEqual(await set(db, 'uM', 'off'), OFF); assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF, 'a builder still on the house turned it off');
});
t('a homeowner who joined after the text and is taken off after the builder left: nobody is asked for a new link', async () => {
  const s = seed(); s['sites/h1'] = without(s['sites/h1'], 'uH'); const db = mem(s); await set(db, 'uO', 'text');
  await takeOff(db, ['uO']); assert.deepStrictEqual(await set(db, 'uM', 'status'), LEFT, 'nobody has joined yet: a new link still helps');
  const h = db.docs.get('sites/h1'); h.members.uH = 'client'; h.memberUids.push('uH');
  assert.deepStrictEqual(await set(db, 'uM', 'status'), LEFT); await takeOff(db, ['uH'], NOW + 9);
  assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF);
});
t('a read-only house cannot text a link, so status does not ask for one', async () => {
  const { db } = await on(); await takeOff(db, ['uO']); db.docs.get('sites/h1').bill = { open: false };
  assert.deepStrictEqual(await set(db, 'uM', 'status'), OFF);
  db.docs.get('sites/h1').bill = { needEmail: true }; assert.deepStrictEqual(await set(db, 'uM', 'status'), LEFT, 'an email to confirm is a step on the way, not a no');
});
t('after a builder left, the next text makes a new link, the old one stays ended, and nobody is asked again', async () => {
  const { db, token } = await on(); const h = copy(db.docs.get('sites/h1')); await takeOff(db, ['uO']);
  const r = await set(db, 'uM', 'text', NOW + 10); assert.ok(r.on && r.token !== token); assert.ok(!('why' in r));
  assert.ok(await open(db, r.token, NOW + 10)); assert.strictEqual(await open(db, token, NOW + 10), null);
  db.docs.set('sites/h1', h); assert.strictEqual(await open(db, token, NOW + 10), null, 'the builder back on the house does not bring it back');
  assert.strictEqual((await set(db, 'uM', 'status', NOW + 10)).token, r.token);
  await set(db, 'uM', 'off', NOW + 11); assert.deepStrictEqual(await set(db, 'uM', 'status', NOW + 11), OFF);
});

/* ── the wiring in index.js ── */
t('the three addresses and the house triggers are wired', () => {
  const src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  const blk = (name) => { const i = src.indexOf('exports.' + name + ' ='); assert.ok(i > 0, name + ' is exported'); const j = src.indexOf('\nexports.', i); return src.slice(i, j < 0 ? undefined : j); };
  const setB = blk('homeownerLinkSet');
  assert.ok(/requireUser\(req, res\); if \(!user\) return;/.test(setB) && /homeownerLink\.setLink\(db, user, /.test(setB), 'changing the link needs a sign-in');
  const openB = blk('homeownerLinkOpen');
  assert.ok(/req\.method !== 'POST'/.test(openB) && /homeownerLink\.open\(db, body\(req\)\.t, /.test(openB) && /no-store/.test(openB), 'the link travels in the body, never in an address the server logs');
  assert.ok(/\{ result: page \? Object\.assign\(\{ ok: true \}, page\) : \{ ok: false \} \}/.test(openB), 'a link that is over never says why');
  assert.ok(/homeownerLink\.servePhoto\(db, /.test(blk('homeownerLinkPhoto')));
  for (const n of ['homeownerLinkSet', 'homeownerLinkOpen', 'homeownerLinkPhoto']) assert.ok(new RegExp("logError\\('" + n + "', e\\)").test(blk(n)), n + ' logs a failure, with no link in the log');
  assert.ok(/onMembersRemoved\(db, siteId, [^\n]*Date\.parse\(event\.time\)/.test(blk('closeLinksOnMemberRemoved')), 'the trigger says when the person was taken off');
});

(async () => {
  let bad = 0;
  for (const [name, fn] of checks) { try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.error('FAIL ' + name + '\n     ' + String((e && e.message) || e).split('\n').slice(0, 12).join('\n     ')); } }
  if (bad) { console.error('homeownerLink test FAILED: ' + bad + ' of ' + checks.length); process.exit(1); }
  console.log('homeownerLink test: ok (' + checks.length + ')');
})();
