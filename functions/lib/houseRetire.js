'use strict';
/* F5 (launch audit 12/16, Peter's decision 12/19/2026): when a builder deletes their account, each house they ran
   alone is no longer erased the same day. It stays READ-ONLY for 90 days for the homeowner and crews, then is erased.
     - retireSite: the builder steps off the house, the house gets bill = { org: null, open: false, retired: true,
       at, purgeAt }. The rules already lock every builder and crew write, every new code and every upload on a house
       whose bill says open false (Billing PR 1), and no phone can change bill. org is null, so a billing restamp
       (which only touches houses stamped for its own company) can never open it again.
       #519: the saved gate or lockbox code (docs/site-access) is removed and every texted crew link of the house is
       closed first. With the builder gone, nobody could change the code or cancel a link for the 90 days.
       A server-only record retired/{siteId} keeps the purge date and the builder's email (never on the house doc,
       which every member reads). No rule matches retired or retiredLinks, so phones can neither read nor write them.
     - sweepRetired (once a day): 30 and 7 days before the purge it emails the builder (PDF and JSON backup links)
       and each homeowner (their own copy in the app). Never crews. Each person, each milestone, once: a claim is
       written before the send and released only if that send fails. On the purge date it erases the house, its
       records and its files, then the purge record and every export link.
     - buildExport: the builder copy. A JSON backup (every record exactly as stored, so integer cents stay integer
       cents, plus the photo file paths, for a later re-import) and a plain PDF history of the house.
   Plain node: db, bucket and the email sender are injected, so it is tested without a network (houseRetire.test.js). */
const crypto = require('crypto');
const { centsOf } = require('./paperTrail');

const DAY_MS = 864e5;
const RETIRE_DAYS = 90;
const REMIND_DAYS = [30, 7];
const RETIRED = 'retired';
const LINKS = 'retiredLinks';
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function houseName(data, id) {
  const x = data || {}; const m = x.meta || {};
  return String(m.street || m.name || x.street || x.name || id || 'House');
}
function roleOf(members, uid) {
  const m = (members || {})[uid];
  if (m == null) return null;
  return String(typeof m === 'string' ? m : (m.role || '')).toLowerCase();
}

/* #519: the whole Getting in record goes (codes are often typed in its note, and its phone number is usually the builder's),
   and every texted link closes, whoever made it. Safe to run twice. */
async function shutDoors(db, siteRef, siteId, now) {
  const links = require('./packetRetire');
  await siteRef.collection('docs').doc('site-access').delete();
  await links.closeHouseLinks(db, siteId, now, links.WHY_LEFT);
}

/* ── account delete: keep the house, read-only, for 90 days ── */
async function retireSite(db, doc, uid, info, now) {
  const { stripPatch } = require('./deleteAccount');
  const data = doc.data() || {};
  const purgeAt = now + RETIRE_DAYS * DAY_MS;
  const me = (((data.meta || {}).memberInfo) || {})[uid] || {};
  await shutDoors(db, doc.ref, doc.id, now);   /* first: a failure stops the delete while the builder is still on the house, so the next try finds it */
  await db.collection(RETIRED).doc(doc.id).set({
    siteId: doc.id, street: houseName(data, doc.id).slice(0, 200), at: now, purgeAt, shutAt: now,
    builderUid: uid, builderEmail: String((info && info.email) || '').slice(0, 320), builderName: String(me.name || '').slice(0, 120),
  }, { merge: true });
  await doc.ref.update(Object.assign(stripPatch(uid), { bill: { org: null, open: false, retired: true, at: now, purgeAt } }));
  return { purgeAt };
}

/* ── the builder copy ── */
function plain(v) { return JSON.parse(JSON.stringify(v == null ? null : v, (k, x) => (x && typeof x.toMillis === 'function' ? x.toMillis() : x))); }
/* Old member records may still carry an email (F7). The backup leaves every email out. */
function noEmails(v) {
  if (Array.isArray(v)) return v.map(noEmails);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { if (k !== 'email') o[k] = noEmails(v[k]); }); return o; }
  return v;
}
async function buildExport(db, bucket, siteId, opts) {
  const o = opts || {}; const now = o.now == null ? Date.now() : o.now;
  const ref = db.collection('sites').doc(siteId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const site = noEmails(plain(snap.data() || {}));
  delete site.memberUids;
  const records = {};
  const colls = (await ref.listCollections()).map(c => c.path.split('/').pop()).sort();
  for (const c of colls) {
    const docs = (await ref.collection(c).get()).docs;
    records[c] = docs.map(d => ({ id: d.id, data: noEmails(plain(d.data() || {})) })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  let photos = [];
  try {
    if (bucket && bucket.getFiles) {
      const [files] = await bucket.getFiles({ prefix: (site.mode || 'live') + '/sites/' + siteId + '/' });
      photos = (files || []).map(f => f.name).sort();
    }
  } catch (e) { photos = []; }
  const body = { format: 'siteplumb-house-backup', version: 1, siteId, exportedAt: now,
    note: 'Every record is copied exactly as SitePlumb stored it. Fields ending in C are whole cents.',
    house: site, records, photos };
  const json = JSON.stringify(body, null, 2);
  return { siteId, name: houseName(site, siteId), json, pdf: buildPdf(houseName(site, siteId), historyLines(site, records, photos, now)) };
}

/* ── a plain PDF history, as many pages as it needs (Helvetica, no images) ── */
function fmtCents(c) {
  const n = Math.round(Number(c) || 0); const neg = n < 0; const a = Math.abs(n);
  const d = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-$' : '$') + d + '.' + String(a % 100).padStart(2, '0');
}
function dayOf(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const n = Number(v); if (!isFinite(n) || n <= 0) return '';
  return new Date(n).toISOString().slice(0, 10);
}
const TITLES = [['sel', 'Selections'], ['selm', 'Selection prices'], ['selok', 'Selection sign-offs'], ['co', 'Change orders'],
  ['inv', 'Invoices'], ['pmts', 'Payments'], ['draws', 'Payment stages'], ['costs', 'Costs'], ['items', 'Notes and photos'],
  ['logs', 'Daily logs'], ['bk', 'Bookings'], ['docs', 'Documents'], ['hist', 'Money history']];
const SKIP = ['bkho', 'itemho', 'claims', 'mail'];   /* copies and internals: in the JSON, not the reading copy */
/* #513: the amount on a row, read the way the app reads it: the cents twin when there is one, else the dollars. Whole-cents twins
   are off by default, so this PDF listed most invoices and payments with no amount at all, a voided payment looked like a
   live one, and a contract left out its signed changes. */
const live = (p) => !!p && !p.voidedAt;
const sum = (list, key) => (list || []).reduce((n, x) => n + (centsOf(x || {}, key) || 0), 0);
const signed = (c) => (c < 0 ? fmtCents(-c) + ' credit' : fmtCents(c));
function moneyText(coll, x) {
  if (coll === 'inv') {
    const total = centsOf(x, 'total'); if (!Number.isInteger(total)) return '';
    const paid = sum((x.payments || []).filter(live), 'amount'), over = paid - Math.max(0, total);
    if (x.status === 'void' || x.status === 'draft' || !paid) return signed(total);
    return [signed(total), 'paid ' + fmtCents(paid), 'balance ' + fmtCents(Math.max(0, total - paid)), over > 0 ? 'homeowner credit ' + fmtCents(over) : ''].filter(Boolean).join(', ');
  }
  if (coll === 'costs') {
    if (x.rt === 'line') return 'budget ' + fmtCents(centsOf(x, 'budget') || 0);
    const c = centsOf(x, 'amount') || 0;
    return x.kind === 'spent' ? 'paid ' + fmtCents(c) : 'contract ' + fmtCents(c + sum(x.adds, 'amount'));
  }
  if (coll === 'hist') return Number.isInteger(x.amountC) ? signed(x.amountC) : '';
  const k = ['amount', 'price', 'total'].find(n => Number.isInteger(x[n + 'C']) || (x[n] != null && x[n] !== '' && isFinite(Number(x[n]))));
  return k ? signed(centsOf(x, k)) : '';
}
function rowText(rec, coll) {
  const x = rec && rec.data && typeof rec.data === 'object' ? (rec.data.data && typeof rec.data.data === 'object' ? rec.data.data : rec.data) : {};
  const name = [x.title, x.item, x.cap, x.text, x.n, x.name, x.label, x.trade, x.kind].find(v => typeof v === 'string' && v.trim()) || '';
  const label = [x.no != null && x.no !== '' ? String(x.no) : '', name].filter(Boolean).join(' ') || rec.id;
  const money = moneyText(coll, x);
  const when = dayOf(x.date) || dayOf(x.t) || dayOf(x.at) || dayOf(x.decidedAt) || '';
  return [when, String(label), x.status ? String(x.status) : '', coll === 'costs' && x.payee ? String(x.payee) : '', money, x.voidedAt && x.status !== 'void' ? 'voided, not counted' : '', x.approvedBy ? 'by ' + x.approvedBy : ''].filter(Boolean).join(' - ');
}
function historyLines(site, records, photos, now) {
  const m = site.meta || {}; const L = [];
  L.push([m.city, 'Made ' + dayOf(now)].filter(Boolean).join(' - '));
  L.push('Builder copy. Everything on this house, with the money. Not for the homeowner.');
  /* the contract total lives in the builders-only site-private record since 2.581.0, no longer on the house */
  const priv = ((records.docs || []).find(r => r.id === 'site-private') || { data: {} }).data || {};
  const contract = [(priv.data || {}).contractC, m.contractC].find(Number.isInteger);
  if (contract != null) L.push('Contract: ' + fmtCents(contract));
  const order = TITLES.map(t => t[0]).concat(Object.keys(records).filter(c => !TITLES.some(t => t[0] === c) && SKIP.indexOf(c) < 0).sort());
  order.forEach(c => {
    const rows = records[c]; if (!rows || !rows.length) return;
    const t = (TITLES.find(x => x[0] === c) || [c, c])[1];
    L.push(''); L.push('## ' + t + ' (' + rows.length + ')');
    rows.forEach(r => L.push(rowText(r, c)));
  });
  L.push(''); L.push('## Photos and files (' + photos.length + ')');
  L.push('The files themselves are not in this PDF. Their names are in the backup file.');
  return L;
}
function pdfText(s) {
  return String(s == null ? '' : s)
    .replace(/[−–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
function wrap(line, n) {
  const out = []; let cur = '';
  String(line).split(/\s+/).forEach(w => { if ((cur + ' ' + w).trim().length > n) { if (cur) out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
  if (cur) out.push(cur); return out.length ? out : [''];
}
function buildPdf(title, lines) {
  const rows = [{ t: title, s: 16 }, { t: '', s: 11 }];
  lines.forEach(l => { const h = /^## /.test(l); wrap(h ? l.slice(3) : l, 88).forEach(x => rows.push({ t: x, s: h ? 13 : 10 })); });
  const pages = []; let cur = [], y = 750;
  rows.forEach(r => { if (y - (r.s + 4) < 54) { pages.push(cur); cur = []; y = 750; } cur.push({ t: r.t, s: r.s, y }); y -= r.s + 4; });
  if (cur.length || !pages.length) pages.push(cur);
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  pages.forEach(pg => {
    let stream = 'BT\n'; pg.forEach(r => { stream += '/F1 ' + r.s + ' Tf 1 0 0 1 54 ' + r.y + ' Tm (' + pdfText(r.t) + ') Tj\n'; }); stream += 'ET';
    objs.push('<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + '\nendstream');
    const content = objs.length;
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' + content + ' 0 R /Resources << /Font << /F1 3 0 R >> >> >>');
    kids.push(objs.length + ' 0 R');
  });
  objs[1] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + kids.length + ' >>';
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

/* The signed-in builder's own download (before they close the account): a builder on the house who may see its money,
   the same test as the rules' moneyOk (the owner, a builder with no roster entry, or one given Money). */
function mayExport(site, uid) {
  const x = site || {};
  if (roleOf(x.members, uid) !== 'builder') return false;
  const info = ((x.meta || {}).memberInfo) || {};
  if (!Object.prototype.hasOwnProperty.call(info, uid)) return true;
  const i = info[uid] || {}; const g = i.gates || {};
  return i.rpRole === 'owner' || i.owner === true || g.moneyJob === true || g.moneyJob === 1 || g.moneyCo === true || g.moneyCo === 1;
}

/* ── the builder's emailed link: a random key, kept only as its hash, dead after the purge ── */
async function makeLink(db, siteId, exp) {
  const t = crypto.randomBytes(24).toString('base64url');
  await db.collection(LINKS).doc(sha256(t)).set({ siteId, who: 'builder', exp });
  return t;
}
async function exportByToken(db, bucket, token, now) {
  const t = String(token || '');
  if (!/^[\w-]{20,100}$/.test(t)) return null;
  const s = await db.collection(LINKS).doc(sha256(t)).get();
  const l = s.exists ? (s.data() || {}) : null;
  if (!l || l.who !== 'builder' || !(Number(l.exp) > now)) return null;
  const rec = await db.collection(RETIRED).doc(String(l.siteId)).get();
  if (!rec.exists) return null;
  return buildExport(db, bucket, String(l.siteId), { now });
}

/* ── reminder words (Words approved by Agency 12/20; plain ASCII, no apostrophes) ── */
function dateWords(ms) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Detroit' });
}
const WORDS = {
  subject: (days, house) => 'SitePlumb: ' + house + ' will be erased in ' + days + ' days',
  builder: (days, house, day, pdf, json) => [
    'The SitePlumb account for ' + house + ' was closed. We kept the house read-only so nothing was lost.',
    'In ' + days + ' days, on ' + day + ', this house and all its photos will be erased for good.',
    'Download your copy before ' + day + ':',
    '1. House record (PDF): ' + pdf,
    '2. Backup file (JSON) for your records, or to bring the house back later: ' + json,
    'Both links work until ' + day + '. Questions? Email support@siteplumb.com.'].join('\n\n'),
  home: (days, house, day, app) => [
    'Your builder closed their SitePlumb account. We kept ' + house + ' read-only so you can still view your records and photos.',
    'In ' + days + ' days, on ' + day + ', this house and all its photos will be erased for good.',
    'To save your own copy before ' + day + ':',
    '1. Open SitePlumb: ' + app,
    '2. Sign in and open ' + house + '.',
    '3. Tap Download this house, then Print / Save as PDF.',
    'Questions? Email support@siteplumb.com.'].join('\n\n'),
};

/* A failure is never swallowed: it goes to the injected log, or to the function log (Cloud Logging, ERROR) when no log is
   set or the injected one throws. */
function errText(e) { return String((e && e.message) || e).slice(0, 300); }
function report(d, entry) {
  const line = Object.assign({ severity: 'ERROR', message: 'houseRetireSweep: house failed' }, entry);
  if (d && typeof d.log === 'function') {
    try { d.log(entry); return; } catch (le) { line.logError = errText(le); }
  }
  console.error(JSON.stringify(line));
}

async function claim(db, ref, key, now) {
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref); if (!s.exists) return false;
    if (((s.data() || {}).sent || {})[key]) return false;
    tx.update(ref, { ['sent.' + key]: now }); return true;
  });
}
async function release(db, ref, key) {
  const { FieldValue } = require('firebase-admin/firestore');
  await ref.update({ ['sent.' + key]: FieldValue.delete() });
}

async function remindOne(db, d, r, x, now) {
  const due = REMIND_DAYS.filter(m => now >= Number(x.purgeAt) - m * DAY_MS);
  if (!due.length) return 0;
  const m = Math.min.apply(null, due);
  const site = await db.collection('sites').doc(r.id).get();
  if (!site.exists || !((site.data() || {}).bill || {}).retired) return 0;
  const data = site.data() || {};
  const house = String(x.street || houseName(data, r.id));
  const days = Math.max(1, Math.ceil((Number(x.purgeAt) - now) / DAY_MS));
  const day = dateWords(Number(x.purgeAt));
  const to = [{ key: 'b', who: 'builder', email: x.builderEmail }];
  Object.keys(data.members || {}).filter(u => roleOf(data.members, u) === 'client').sort().forEach(u => to.push({ key: u, who: 'client', uid: u }));   /* crews: never */
  if (!d.sendEmail) throw new Error('houseRetire: reminders are due but no email sender is set');
  let n = 0; const errs = [];
  for (const p of to) {
    const key = 'd' + m + '_' + p.key;
    if (!(await claim(db, r.ref, key, now))) continue;
    try {
      const email = p.email || (p.uid && d.emailOf ? await d.emailOf(p.uid) : '');
      if (!email) continue;   /* nobody to write to: the claim stays, so it is not looked up every day */
      let text;
      if (p.who === 'builder') {
        const t = await makeLink(db, r.id, Number(x.purgeAt));
        const base = d.exportUrl + '?t=' + t;
        text = WORDS.builder(days, house, day, base + '&f=pdf', base + '&f=json');
      } else text = WORDS.home(days, house, day, d.appUrl || 'https://siteplumb.com/app/');
      await d.sendEmail({ from: d.from, to: email, subject: WORDS.subject(days, house), text, attachments: [] });
      n++;
    } catch (e) {
      errs.push(e);
      /* If the claim cannot be released, this person will not get this reminder on a later run. Say so in the log. */
      try { await release(db, r.ref, key); } catch (re) { report(d, { siteId: r.id, step: 'release reminder claim ' + key, error: errText(re) }); }
    }
  }
  if (errs.length) throw errs[0];
  return n;
}

async function purgeOne(db, d, r) {
  const { cascadeSite } = require('./deleteAccount');
  const s = await db.collection('sites').doc(r.id).get();
  /* Only a house still marked as kept after its builder left is erased. One opened again by hand is left alone. */
  const erase = s.exists && ((s.data() || {}).bill || {}).retired === true;
  if (erase) {
    if (d.archive) await d.archive(s);   /* the dormant money archive keeps its 7-year copy before anything goes */
    await cascadeSite(db, d.bucket, s, d.onFail);
  }
  const links = await db.collection(LINKS).where('siteId', '==', r.id).get();
  for (const l of links.docs) await l.ref.delete();
  await r.ref.delete();
  return erase;
}

/* #519: a house kept before shutDoors existed (its record has no shutAt) is closed up on the next daily check, once. */
async function shutOld(db, d, now) {
  const failed = [];
  for (const r of (await db.collection(RETIRED).get()).docs) {
    if ((r.data() || {}).shutAt) continue;
    try {
      const s = await db.collection('sites').doc(r.id).get();
      if (!s.exists || !((s.data() || {}).bill || {}).retired) continue;
      await shutDoors(db, s.ref, r.id, now);
      await r.ref.update({ shutAt: now });
    } catch (e) { failed.push(r.id); report(d, { siteId: r.id, step: 'close links and codes', error: errText(e) }); }
  }
  return failed;
}

/* Once a day. Every house is tried; a failure is reported at the end so the run is retried (claims stop repeats). */
async function sweepRetired(db, deps, now) {
  const d = deps || {};
  const snap = await db.collection(RETIRED).where('purgeAt', '<=', now + REMIND_DAYS[0] * DAY_MS).get();
  const out = { purged: [], reminded: [], failed: await shutOld(db, d, now) };
  for (const r of snap.docs) {
    const x = r.data() || {};
    try {
      if (now >= Number(x.purgeAt)) { if (await purgeOne(db, d, r)) out.purged.push(r.id); }
      else if (await remindOne(db, d, r, x, now)) out.reminded.push(r.id);
    } catch (e) {
      out.failed.push(r.id);
      report(d, { siteId: r.id, error: errText(e) });
    }
  }
  if (out.failed.length) { const e = new Error('houseRetireSweep: ' + out.failed.length + ' house(s) failed'); e.out = out; throw e; }
  return out;
}

module.exports = { DAY_MS, RETIRE_DAYS, REMIND_DAYS, WORDS, retireSite, buildExport, mayExport, buildPdf, makeLink, exportByToken, sweepRetired, fmtCents };
