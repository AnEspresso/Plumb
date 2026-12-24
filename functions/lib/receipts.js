// @ts-check
'use strict';
/* Step 3b-1 (M-10 receipts, M-12 archive): when the server writes a money-history line, it
     1. writes a snapshot (JSON + PDF) to the locked archive bucket (create-only, never overwrites),
     2. emails each party one plain paragraph with that same PDF and its SHA-256 fingerprint,
     3. stamps the fingerprint on the history line.
   DORMANT: runs only when settings/paperTrail has enabled === true AND receipts === true.
   Plain node, everything outside (db, bucket, email provider, auth) is injected so it is tested without a network. */
const crypto = require('crypto');
const { fmtCents } = require('./paperTrail');
/* Types (money tests run, 12/10/2026): comments only, read by money-checks/types.cjs (tsc --noEmit, strict). */
/** A money-history line as stored (sites/{id}/hist, read back from Firestore): the paper trail's line (paperTrail.js HistLine)
 *  plus who (byName), the server time (at) and the receipt marks. Read back, so its numbers are checked where they are used.
 * @typedef {{ kind: string, ref?: string, refType: string, by?: string|null, byName?: string, amountC?: any, no?: any, rev?: any, via?: string,
 *   sentence?: string, signedName?: string, note?: string, payRef?: string, at?: any, seq?: number, src?: string, fp?: string, [k: string]: any }} Line */
/** What the receipt writer is given (everything outside is injected, so tests run without a network).
 * @typedef {{ db: any, bucket: any, bucketName?: string, from?: string, ts?: () => any, attempt?: (siteId: string, lineId: string) => Promise<number>,
 *   claim: (siteId: string, lineId: string, uid: string) => Promise<boolean>, release: (siteId: string, lineId: string, uid: string) => Promise<void>,
 *   emailOf: (uid: string) => Promise<string|null|undefined>, sendEmail: (m: Email) => Promise<any>,
 *   notify?: (siteId: string, line: Line) => Promise<any>, photo?: (siteId: string, id: string) => Promise<{ buf: Buffer, ext?: string }|null> }} Deps */
/** @typedef {{ from?: string, to: string, subject: string, text: string, attachments: { filename: string, content: string }[] }} Email */
/** @typedef {{ site: string, house: string, lineId: string, at: string, line: Line, record: any }} Snapshot */

/** @type {(buf: Buffer|string) => string} */
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* ---- a small deterministic PDF (one page, Helvetica, no dates, no random ids): same record, same bytes ---- */
/** @param {unknown} s @returns {string} */
function pdfText(s) {
  return String(s == null ? '' : s)
    .replace(/[\u2212\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
/** @param {string} line @param {number} n @returns {string[]} */
function wrap(line, n) {
  /** @type {string[]} */ const out = []; let cur = '';
  String(line).split(/\s+/).forEach(w => { if ((cur + ' ' + w).trim().length > n) { if (cur) out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
  if (cur) out.push(cur); return out.length ? out : [''];
}
/** @param {string} title @param {string[]} lines @returns {Buffer} */
function buildPdf(title, lines) {
  const rows = []; rows.push({ t: title, s: 16 }); rows.push({ t: '', s: 11 });
  lines.forEach(l => wrap(l, 88).forEach(x => rows.push({ t: x, s: 11 })));
  const body = rows.slice(0, 52);
  let y = 750; let stream = 'BT\n';
  body.forEach(r => { stream += '/F1 ' + r.s + ' Tf 1 0 0 1 54 ' + y + ' Tm (' + pdfText(r.t) + ') Tj\n'; y -= r.s + 4; });
  stream += 'ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + '\nendstream'];
  let out = '%PDF-1.4\n';
  /** @type {number[]} */
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

/* ---- what was agreed, in words ---- */
/** @type {Record<string, string>} */
const KIND_WORDS = { sent: 'sent', changed: 'updated', approved: 'approved', declined: 'declined', withdrawn: 'withdrawn',
  paid: 'marked paid', voided: 'voided', payment: 'recorded a payment on', payment_voided: 'voided a payment on' };
const RECEIPT_KINDS = Object.keys(KIND_WORDS);
/** @type {Record<string, string>} */
const THING = { co: 'change order', inv: 'invoice', pmt: 'payment' };
/** @param {number} ms */
function utc(ms) { return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'; }
/** @param {Line} line @returns {string} */
function whatOf(line) {
  const noun = THING[line.refType] || 'item';
  return noun + (line.no ? ' ' + line.no : '');
}
/* K3 (12/12/2026): a payment receipt says which invoice the payment was on, in Agency's final words. It is a word-order
   change, not a verb swap: the amount comes before "payment" and the house follows "at", so the old order with the number
   added ("recorded a payment on invoice INV-1042 for $5,000.00 on 7 Ledger Ln.") is never written.
     payment on an invoice:       {name} recorded a {amount} payment on invoice {no} at {street}.
                                  SitePlumb receipt: {amount} payment on invoice {no}, {street}
     payment void on an invoice:  {name} voided a {amount} payment on invoice {no} at {street}.
                                  SitePlumb receipt: {amount} payment voided on invoice {no}, {street}
     payment not on an invoice:   {name} recorded a {amount} payment at {street}.
                                  SitePlumb receipt: {amount} payment, {street}
     void not on an invoice:      {name} voided a {amount} payment at {street}.          (Agency approved 12/12/2026)
                                  SitePlumb receipt: {amount} payment voided, {street}
   An invoice line with no number (no sent invoice lacks one) uses the not-on-an-invoice forms rather than "on invoice " with a blank. */
/** @param {Line} line @param {string} house @param {string|undefined} who @returns {{ text: string, subject: string }|null} null for any kind but a payment or its void */
function paymentWords(line, house, who) {
  if (line.kind !== 'payment' && line.kind !== 'payment_voided') return null;
  const nm = who || 'Someone';
  const amt = Number.isInteger(line.amountC) ? fmtCents(line.amountC) + ' ' : '';
  const no = line.refType === 'inv' && line.no != null && String(line.no).trim() !== '' ? String(line.no) : '';
  if (no && line.kind === 'payment') return { text: nm + ' recorded a ' + amt + 'payment on invoice ' + no + ' at ' + house + '.', subject: 'SitePlumb receipt: ' + amt + 'payment on invoice ' + no + ', ' + house };
  if (no) return { text: nm + ' voided a ' + amt + 'payment on invoice ' + no + ' at ' + house + '.', subject: 'SitePlumb receipt: ' + amt + 'payment voided on invoice ' + no + ', ' + house };
  if (line.kind === 'payment') return { text: nm + ' recorded a ' + amt + 'payment at ' + house + '.', subject: 'SitePlumb receipt: ' + amt + 'payment, ' + house };
  return { text: nm + ' voided a ' + amt + 'payment at ' + house + '.', subject: 'SitePlumb receipt: ' + amt + 'payment voided, ' + house };
}
/* #513: a credit is named as one. "sent change order 2 for −$500.00" read like a charge with a typo. */
/** @param {number} c whole cents @returns {string} */
function amtText(c) { return c < 0 ? fmtCents(-c) + ' credit' : fmtCents(c); }
/** The receipt's first sentence. @param {Line} line @param {string} house @param {string|undefined} who @returns {string} */
function describe(line, house, who) {
  const pw = paymentWords(line, house, who);
  if (pw) return pw.text;
  const amt = Number.isInteger(line.amountC) ? ' for ' + (line.amountC < 0 ? 'a ' : '') + amtText(line.amountC) : '';
  const nm = who || 'Someone';
  const via = line.via === 'paper' ? ' (signed on paper)' : '';
  return nm + ' ' + (KIND_WORDS[line.kind] || line.kind) + ' ' + whatOf(line) + amt + ' on ' + house + via + '.';
}
/** The receipt email's subject. @param {Line} line @param {string} house @returns {string} */
function subjectOf(line, house) {
  const pw = paymentWords(line, house, line.byName);
  if (pw) return pw.subject;
  return 'SitePlumb receipt: ' + (KIND_WORDS[line.kind] || line.kind) + ' ' + whatOf(line) + (Number.isInteger(line.amountC) ? ' ' + amtText(line.amountC) : '');
}
/* The snapshot is exactly the line, the record it points to, and the sentence shown: nothing else. */
/** @param {string} siteId @param {string} house @param {string} lineId @param {Line} line @param {number} atMs @param {any} record @returns {Snapshot} */
function snapshotOf(siteId, house, lineId, line, atMs, record) {
  /** @type {any} the line's fields, copied one by one */
  const pick = {}; ['kind', 'ref', 'refType', 'rev', 'amountC', 'no', 'via', 'sentence', 'signedName', 'by', 'byName', 'note', 'payRef'].forEach(k => { if (line[k] !== undefined) pick[k] = line[k]; });
  return { site: siteId, house, lineId, at: utc(atMs), line: pick, record: record === undefined ? null : record };
}
/** @param {any} v @returns {any} */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    /** @type {{[k: string]: any}} */
    const o = {}; Object.keys(v).sort().forEach(k => { o[k] = canon(v[k]); }); return o; }
  return v;
}
/** @type {(v: any) => string} */
const canonJson = (v) => JSON.stringify(canon(v), null, 2);
/** @param {Snapshot} snap @returns {Buffer} */
function pdfFor(snap) {
  const l = snap.line;
  const rows = [
    describe(l, snap.house, l.byName),
    '',
    'House: ' + snap.house,
    'Event: ' + (KIND_WORDS[l.kind] || l.kind) + ' ' + whatOf(l),
    'Server time: ' + snap.at,
    l.rev != null ? 'Revision: ' + l.rev : null,
    Number.isInteger(l.amountC) ? 'Amount: ' + amtText(l.amountC) : null,
    l.sentence ? 'What was shown above the button: ' + l.sentence : null,
    l.signedName ? 'Signed by: ' + l.signedName : (l.byName ? 'By: ' + l.byName : null),
    l.note ? 'Note: ' + l.note : null,
    '',
    'Record id: ' + snap.lineId,
    'This file is the archived copy. Its SHA-256 fingerprint is in your email and in the money history.'].filter(x => x !== null);
  return buildPdf('SitePlumb receipt', rows);
}

/* ---- who gets a receipt: the homeowner(s) and the builders who can see money (mirrors the rules' moneyOk) ---- */
/** Who gets a receipt (uids). @param {any} site the house document @param {string|null|undefined} actorUid @returns {string[]} */
function partiesOf(site, actorUid) {
  const members = (site && site.members) || {}; const info = ((site && site.meta) || {}).memberInfo || {};
  /** @type {string[]} */
  const out = [];
  Object.keys(members).forEach(u => {
    const r = String(typeof members[u] === 'string' ? members[u] : (members[u] && members[u].role) || '').toLowerCase();
    const mi = info[u];
    if (r === 'client') out.push(u);
    else if (r === 'builder') {
      const g = (mi && mi.gates) || {};
      const money = !mi || mi.rpRole === 'owner' || mi.owner === true || g.moneyJob === true || g.moneyJob === 1 || g.moneyCo === true || g.moneyCo === 1;
      if (money || u === actorUid) out.push(u);
    }
  });
  return out;
}

/** @param {Line} line @param {string} house @param {string|undefined} who @param {string} fp @returns {string} */
function emailBody(line, house, who, fp) {
  return describe(line, house, who) + '\n\n' + (line.sentence ? 'What was agreed: ' + line.sentence + '\n\n' : '') +
    'The attached PDF is the copy that was archived. Its fingerprint (SHA-256) is:\n' + fp +
    '\n\nKeep this email. The same fingerprint appears in the money history in SitePlumb, so you can show your copy matches.\n\nSitePlumb';
}

/* Same switch idea as the history writer, with a second key for receipts. */
const _c = { at: 0, v: { on: false, receipts: false } };
/** @param {any} db @param {number} [now] @returns {Promise<{ on: boolean, receipts: boolean }>} */
async function flags(db, now) {
  const t = now == null ? Date.now() : now;
  if (t - _c.at < 30000) return _c.v;
  let v = { on: false, receipts: false };
  try { const s = await db.collection('settings').doc('paperTrail').get(); const d = s.exists ? s.data() : null; v = { on: !!(d && d.enabled === true), receipts: !!(d && d.receipts === true) }; } catch (e) { /* off */ }
  _c.at = t; _c.v = v; return v;
}
function _reset() { _c.at = 0; _c.v = { on: false, receipts: false }; }

const PHOTO_MAX = 8 * 1024 * 1024;   /* Resend allows 40 MB per email; keep the photo well under it */
/* #9 (2.513.0): a receipt line is tried a bounded number of times, and its outcome is written on the line:
   rcStatus 'sent' | 'held' | 'superseded' | 'failed', rcTries (counted by deps.attempt), rcError, rcFail.<uid> for a refused address. */
const MAX_TRIES = 8;
/* A provider answer that a retry cannot fix: 4xx except timeout and rate limit (a refused or invalid address, a bad request). */
/** @param {any} e @returns {boolean} */
function permanent(e) {
  if (e && e.permanent === true) return true;
  const st = e && Number(e.status);
  return Number.isInteger(st) && st >= 400 && st < 500 && st !== 408 && st !== 429;
}
/** @param {Deps} deps @param {string} siteId @param {string} lineId @param {{[k: string]: any}} fields */
async function mark(deps, siteId, lineId, fields) {
  try { await deps.db.collection('sites').doc(siteId).collection('hist').doc(lineId).update(fields); } catch (e) { /* the mark is best effort; the outcome is returned too */ }
}
/* deps: { db, bucket, bucketName, sendEmail, emailOf, ts, notify, from, attempt } */
/** @param {Deps} deps @param {{ params: { siteId: string, lineId: string }, data?: any, time?: string }} event */
async function handle(deps, event) {
  const f = await flags(deps.db);
  if (!(f.on && f.receipts)) return { skipped: 'off' };
  const siteId = event.params.siteId, lineId = event.params.lineId;
  const snapDoc = event.data;
  const line = snapDoc && snapDoc.data ? snapDoc.data() : null;
  if (!line) return { skipped: 'empty' };
  if (line.kind === 'needs_check') {
    try { if (deps.notify) await deps.notify(siteId, line); } catch (e) { /* a push that fails must not block */ }
    return { skipped: 'needs_check' };
  }
  if (!RECEIPT_KINDS.includes(line.kind)) return { skipped: 'no receipt for ' + line.kind };
  if (line.fp) return { skipped: 'already archived' };
  /* every run counts; past the cap the line is marked failed and the trigger stops retrying */
  const tries = deps.attempt ? await deps.attempt(siteId, lineId) : 1;
  if (tries > MAX_TRIES) {
    await mark(deps, siteId, lineId, { rcStatus: 'failed', rcError: 'gave up after ' + MAX_TRIES + ' tries' });
    return { failed: 'too many tries', tries };
  }
  const last = tries >= MAX_TRIES;
  try {
    return await run(deps, siteId, lineId, line, event);
  } catch (e) {
    if (!last) throw e;   // the trigger retries (retry: true)
    await mark(deps, siteId, lineId, { rcStatus: 'failed', rcError: String((e && e.message) || e).slice(0, 200) });
    return { failed: String((e && e.message) || e).slice(0, 200), tries };
  }
}
/** @param {Deps} deps @param {string} siteId @param {string} lineId @param {Line} line @param {{ time?: string }} event */
async function run(deps, siteId, lineId, line, event) {
  const siteSnap = await deps.db.collection('sites').doc(siteId).get();
  const site = (siteSnap && siteSnap.data && siteSnap.data()) || {};
  const house = String((site.street || (site.meta && site.meta.street) || site.name || siteId));
  /* M-14: a change order's sent/updated receipt waits for the server's own check. A bad total never gets a receipt.
     #9: the check is read against the change order as it is now. A line for a revision that has since been replaced
     is marked superseded (the newer revision has its own line and receipt) instead of waiting forever. */
  let record = null;
  if (line.refType === 'co') {
    const cs = await deps.db.collection('sites').doc(siteId).collection('co').doc(String(line.ref)).get();
    record = cs && cs.exists ? cs.data() : null;
    if ((line.kind === 'sent' || line.kind === 'changed')) {
      const d = record && record.data;
      if (!d) { await mark(deps, siteId, lineId, { rcStatus: 'failed', rcError: 'change order not found' }); return { failed: 'change order not found' }; }
      if (Number.isInteger(d.rev) && Number.isInteger(line.rev) && d.rev > line.rev) {
        await mark(deps, siteId, lineId, { rcStatus: 'superseded', rcError: 'revision ' + line.rev + ' was replaced by ' + d.rev });
        return { skipped: 'superseded' };
      }
      if (d.verifiedRev !== line.rev || d.verifiedTotal !== line.amountC) {
        const held = await deps.db.collection('sites').doc(siteId).collection('hist').doc(lineId.replace(/_\d+$/, '') + '_check').get();
        if (held && held.exists) { await mark(deps, siteId, lineId, { rcStatus: 'held' }); return { skipped: 'held: needs a check' }; }
        /** @type {Error & { retry?: boolean }} */ const err = new Error('change order not verified yet'); err.retry = true; throw err;   // retry:true re-runs it in a moment
      }
    }
  } else if (line.refType === 'inv' || line.refType === 'pmt') {
    const coll = line.refType === 'inv' ? 'inv' : 'pmts';
    const rs = await deps.db.collection('sites').doc(siteId).collection(coll).doc(String(line.ref)).get();
    record = rs && rs.exists ? rs.data() : null;
  }
  const atMs = line.at && line.at.toMillis ? line.at.toMillis() : (typeof line.at === 'number' ? line.at : (event.time ? Date.parse(event.time) : 0));
  const snap = snapshotOf(siteId, house, lineId, line, atMs, record && record.data !== undefined ? record.data : record);
  const pdf = pdfFor(snap); const fp = sha256(pdf);
  const json = Buffer.from(canonJson(snap), 'utf8');
  /* 1. archive first: a receipt must never describe a copy that is not archived */
  const base = 'archive/' + siteId + '/' + lineId;
  for (const [ext, buf, type] of [['json', json, 'application/json'], ['pdf', pdf, 'application/pdf']]) {
    try { await deps.bucket.file(base + '.' + ext).save(buf, { contentType: type, resumable: false, metadata: { metadata: { sha256: sha256(buf) } }, preconditionOpts: { ifGenerationMatch: 0 } }); }
    catch (e) { if (!(e && (e.code === 412 || /precondition/i.test(String(e.message))))) throw e; }   // 412: already archived (a retry), same bytes
  }
  /* 2. stamp the fingerprint on the line (server-only collection) */
  await deps.db.collection('sites').doc(siteId).collection('hist').doc(lineId).update({ fp, archived: (deps.bucketName || '') + '/' + base + '.pdf' });
  /* 3. one email per party, once: the claim is a transaction on the line itself */
  /* 2.483.0: a paper signature's photo rides along with the receipt. Best effort: a missing or too-big photo never blocks the receipt. */
  const atts = [{ filename: 'receipt-' + lineId + '.pdf', content: pdf.toString('base64') }];
  const photoId = line.kind === 'approved' && line.via === 'paper' && record && record.data && record.data.paperPhotoId;
  if (photoId && deps.photo) {
    try { const ph = await deps.photo(siteId, String(photoId)); if (ph && ph.buf && ph.buf.length && ph.buf.length <= PHOTO_MAX) atts.push({ filename: 'paper-signature-' + lineId + (ph.ext || '.jpg'), content: ph.buf.toString('base64') }); } catch (e) { /* receipt goes without it */ }
  }
  const parties = partiesOf(site, line.by);
  const sent = [], refused = [];
  for (const uid of parties) {
    const claimed = await deps.claim(siteId, lineId, uid);
    if (!claimed) continue;
    const to = await deps.emailOf(uid);
    if (!to) { await deps.release(siteId, lineId, uid); continue; }
    try {
      await deps.sendEmail({ from: deps.from, to, subject: subjectOf(line, house),
        text: emailBody(line, house, line.byName, fp), attachments: atts });
      sent.push(uid);
    } catch (e) {
      /* #9: a refused address will be refused again. Keep the claim (no retry for this party), note it, go on to the next party. */
      if (permanent(e)) { refused.push(uid); await mark(deps, siteId, lineId, { ['rcFail.' + uid]: { status: Number(e.status) || null, error: String(e.message || e).slice(0, 120) } }); continue; }
      await deps.release(siteId, lineId, uid); throw e;
    }
  }
  await mark(deps, siteId, lineId, refused.length ? { rcStatus: 'failed', rcError: refused.length + ' address(es) refused' } : { rcStatus: 'sent' });
  return { fp, sent, refused };
}

/* the real provider: Resend (one HTTPS call, API key in the Functions environment) */
/** @param {string} apiKey @param {typeof fetch} [fetchFn] @returns {(m: Email) => Promise<any>} */
function resendSender(apiKey, fetchFn) {
  return async function sendEmail(/** @type {Email} */ m) {
    const r = await (fetchFn || fetch)('https://api.resend.com/emails', { method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: m.from, to: [m.to], subject: m.subject, text: m.text, attachments: m.attachments }) });
    if (!r.ok) {
      /** @type {Error & { status?: number }} */
      const e = new Error('email provider refused: ' + r.status); e.status = r.status; throw e; }
    return r.json ? r.json() : {};
  };
}

module.exports = { MAX_TRIES, permanent, PHOTO_MAX, sha256, buildPdf, pdfFor, snapshotOf, canonJson, describe, subjectOf, partiesOf, emailBody, flags, handle, resendSender, _reset, RECEIPT_KINDS };
