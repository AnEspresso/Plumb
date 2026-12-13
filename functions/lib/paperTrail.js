// @ts-check
'use strict';
/* Step 3a (2.470.0): the money history writer and the server's own money check.
   DORMANT: every entry point exits at once unless settings/paperTrail has enabled == true
   (written only by the server/console; clients cannot write settings, Rules A1).
   Pure functions first (tested in plain node), then one handler that takes the db. */

/* Types (money tests run, 12/10/2026): comments only, read by money-checks/types.cjs (tsc --noEmit, strict). */
/** A record a client writes (inv, co or pmts), inside its envelope's data. Amounts are dollars (a number, or a string from
 *  an older phone) with an optional whole-cents twin under the same key plus "C" (amount and amountC, total and totalC).
 * @typedef {{ id?: string|number, no?: any, num?: string, status?: string, rev?: any, kind?: string, amount?: number|string, amountC?: any,
 *   total?: number|string, totalC?: any, items?: Item[], payments?: Payment[], sentence?: string, voidReason?: string, voidedAt?: any,
 *   approvedVia?: string, decidedRev?: any, decidedName?: string, decidedBy?: string, sentBy?: string, declineNote?: string,
 *   verifiedRev?: any, verifiedTotal?: any, verifiedSentence?: any, title?: string, [k: string]: any }} MoneyDoc */
/** @typedef {{ label?: string, amount?: number|string, amountC?: number, adj?: boolean, [k: string]: any }} Item */
/** @typedef {{ id?: string|number, amount?: number|string, amountC?: number, voidedAt?: any, voidReason?: string, [k: string]: any }} Payment */
/** The stored document: the record in data, who wrote it in byUid.
 * @typedef {{ data?: MoneyDoc, byUid?: string, [k: string]: any }} Envelope */
/** One line of the money history (sites/{id}/hist), before the server adds byName, at, seq and src. amountC is whole cents.
 * @typedef {{ kind: string, ref: string, refType: string, by: string|null, amountC?: number, no?: any, rev?: number, via?: string,
 *   sentence?: string, signedName?: string, note?: string, totalC?: number, payRef?: string, flagId?: string, flagRef?: string }} HistLine */
/** A Firestore trigger event (onDocumentWritten / onDocumentCreated) as the handlers read it.
 * @typedef {{ id: string, time?: string, params: { siteId: string, docId: string, [k: string]: string }, data?: any }} TriggerEvent */
/** The server clock (FieldValue.serverTimestamp in production, a fake in tests). @typedef {() => any} Clock */

/* ---- whole cents, written independently of the app (string arithmetic, half up, no float epsilon) ---- */
/** @param {unknown} v dollars, as a number or text @returns {number} whole cents, half up; NaN when it is not an amount */
function dollarsToCents(v) {
  if (typeof v === 'number' && !isFinite(v)) return NaN;
  let s = String(v == null ? '' : v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const neg = s[0] === '-'; if (neg) s = s.slice(1);
  const parts = s.split('.');
  const whole = parts[0], frac = (parts[1] || '') + '000';
  let c = parseInt(whole, 10) * 100 + parseInt(frac.slice(0, 2), 10);
  if (frac.charCodeAt(2) >= 53) c += 1;                 // third digit 5..9 rounds up (half up on the magnitude)
  return neg ? -c : c;
}
/* A record's cents: the integer twin when present and whole, else the dollars. */
/** @param {{[k: string]: any}|null|undefined} rec @param {string} key @returns {number} */
function centsOf(rec, key) {
  const t = rec && rec[key + 'C'];
  if (Number.isInteger(t)) return t;
  return dollarsToCents(rec && rec[key]);
}
/** @param {number} c whole cents @returns {string} */
function fmtCents(c) {
  const neg = c < 0; const a = Math.abs(c);
  const d = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '\u2212' : '') + '$' + d + '.' + String(a % 100).padStart(2, '0');
}
/* The sentence the homeowner will see above the button (M-8). */
/** @param {string} kind @param {number} cents @returns {string} */
function sentenceFor(kind, cents) {
  if (kind === 'co') return cents < 0 ? 'This credits ' + fmtCents(-cents) + '.' : 'This adds ' + fmtCents(cents) + ' to your contract.';
  return 'This invoice is ' + fmtCents(cents) + '.';
}

/* ---- M-14: recalculate on the server, from the line items, in whole cents ---- */
/** @param {MoneyDoc|null|undefined} inv @returns {number} */
function invoiceTotalCents(inv) {
  let sum = 0;
  for (const it of (inv && inv.items) || []) { const c = centsOf(it || {}, 'amount'); if (isNaN(c)) return NaN; sum += c; }
  return sum;
}
/** @param {MoneyDoc|null|undefined} inv @returns {{ ok: boolean, calc: number, stored: number, sentence: string }} */
function verifyInvoice(inv) {
  const calc = invoiceTotalCents(inv);
  const stored = centsOf(inv || {}, 'total');
  return { ok: !isNaN(calc) && !isNaN(stored) && calc === stored, calc, stored, sentence: sentenceFor('inv', calc) };
}
/* A change order's amount is a single signed integer; the server checks it is whole cents, signed to match its kind,
   and writes the sentence the homeowner will be asked to sign. */
/** @param {MoneyDoc|null|undefined} d @returns {{ ok: boolean, calc: any, stored: any, sentence: string }} */
function verifyCo(d) {
  /** @type {any} the client's amount, unchecked until the lines below */
  const c = d && d.amountC;
  const whole = Number.isInteger(c) && c !== 0;
  const kindOk = d && ((d.kind === 'change' && c > 0) || (d.kind === 'credit' && c < 0));
  const ok = !!(whole && kindOk && Number.isInteger(d.rev) && d.rev >= 1);
  return { ok, calc: c, stored: c, sentence: ok ? sentenceFor('co', c) : '' };
}

/* ---- history lines: what happened, from the before and after of one write ---- */
const SENT_STATES = ['sent', 'approved', 'declined', 'withdrawn'];
/** @param {string} coll @param {MoneyDoc} d @returns {number} */
function amountOf(coll, d) { return coll === 'co' ? (Number.isInteger(d.amountC) ? d.amountC : NaN) : centsOf(d, 'total'); }
/** @param {string} coll inv, co or pmts @param {Envelope|null|undefined} before @param {Envelope|null|undefined} after @returns {HistLine[]} */
function linesFor(coll, before, after) {
  /** @type {HistLine[]} */
  const out = [];
  /** @type {any} the record before the write (MoneyDoc), or null when there was none */
  const b = before && before.data ? before.data : null;
  const a = after && after.data ? after.data : null;
  if (!a) return out;                                    // a delete writes no line (the archive step, 3b, handles those)
  const outer = after || {};
  /** @type {(kind: string, extra?: Partial<HistLine>) => HistLine} */
  const base = (kind, extra) => Object.assign({ kind, ref: String(a.id != null ? a.id : ''), refType: coll, by: outer.byUid || a.decidedBy || a.sentBy || null }, extra || {});
  if (coll === 'co') {
    const bs = b ? b.status : null, as = a.status;
    const amt = amountOf('co', a);
    if (as === 'sent' && bs !== 'sent') out.push(base('sent', { rev: a.rev, amountC: amt, no: a.no }));
    else if (as === 'sent' && bs === 'sent' && b.rev !== a.rev) out.push(base('changed', { rev: a.rev, amountC: amt, no: a.no }));
    if (as === 'approved' && bs !== 'approved') out.push(base('approved', { rev: a.decidedRev, amountC: amt, no: a.no, via: a.approvedVia || 'app', sentence: a.sentence || '', signedName: a.decidedName || '' }));
    if (as === 'declined' && bs !== 'declined') out.push(base('declined', { rev: a.decidedRev, no: a.no, note: a.declineNote || '' }));
    if (as === 'withdrawn' && bs !== 'withdrawn') out.push(base('withdrawn', { rev: a.rev, no: a.no }));
    return out;
  }
  if (coll === 'inv') {
    const bs = b ? b.status : null, as = a.status;
    const tot = centsOf(a, 'total');
    if (as === 'sent' && bs !== 'sent' && !SENT_STATES.concat(['paid', 'overdue', 'partial', 'void']).includes(bs)) out.push(base('sent', { amountC: tot, no: a.no || a.num }));
    /* R3: only the first approval is a line. A payment void on a paid invoice puts it back to approved; approvedAt was
       set by that first OK and the rules (invApprovalKept) never change or clear it. */
    if (as === 'approved' && bs !== 'approved' && !(b && b.approvedAt != null)) out.push(base('approved', { amountC: tot, no: a.no || a.num, sentence: a.sentence || '' }));
    if (as === 'paid' && bs !== 'paid') out.push(base('paid', { amountC: tot, no: a.no || a.num }));
    if (as === 'void' && bs !== 'void') out.push(base('voided', { amountC: tot, no: a.no || a.num, note: a.voidReason || '' }));
    /* 2.482.0 (G1): a credit or charge appended to a sent invoice is its own line, with the new total */
    const bi = (b && b.items) || [], ai = a.items || [];
    if (b && bs && bs !== 'draft' && ai.length > bi.length) ai.slice(bi.length).forEach(it => {
      if (!it || !it.adj) return;
      const c = centsOf(it, 'amount');
      out.push(base(c < 0 ? 'credit_added' : 'charge_added', { amountC: c, no: a.no || a.num, note: String(it.label || '').slice(0, 200), totalC: tot }));
    });
    /* #4 (2.511.0): payments are matched by id, not position. A stale whole-record write could put a new payment
       where an old one was (same position, different id) and the history wrote nothing for it. An entry with no id
       (older records) falls back to its position. */
    /** @type {Payment[]} */
    const bp = (b && b.payments) || [], ap = a.payments || [];
    /** @type {(p: Payment|null|undefined, i: number) => string} */
    const payKey = (p, i) => (p && p.id != null ? 'id:' + String(p.id) : 'ix:' + i);
    /** @type {Record<string, Payment>} */
    const byKey = {};
    bp.forEach((p, i) => { byKey[payKey(p, i)] = p; });
    ap.forEach((p, i) => {
      const o = byKey[payKey(p, i)];
      /* K3 (12/12/2026): a payment line names its invoice (no), like every other invoice line, so its receipt can say which one */
      if (!o && !(p && p.voidedAt)) out.push(base('payment', { refType: 'inv', payRef: String(p && p.id != null ? p.id : i), amountC: centsOf(p || {}, 'amount'), no: a.no || a.num }));
      if (p && p.voidedAt && !(o && o.voidedAt)) out.push(base('payment_voided', { payRef: String(p.id != null ? p.id : i), amountC: centsOf(p, 'amount'), no: a.no || a.num, note: p.voidReason || '' }));
    });
    return out;
  }
  if (coll === 'pmts') {
    if (!b && !a.voidedAt) out.push(base('payment', { refType: 'pmt', ref: String(a.id != null ? a.id : ''), amountC: centsOf(a, 'amount') }));
    if (a.voidedAt && !(b && b.voidedAt)) out.push(base('payment_voided', { refType: 'pmt', ref: String(a.id != null ? a.id : ''), amountC: centsOf(a, 'amount'), note: a.voidReason || '' }));
    return out;
  }
  return out;
}

/* ---- M-18 (2.479.0): a flag or a resolve becomes one history line. Flags are raw docs (no data envelope), create-only. ---- */
/** @param {{[k: string]: any}|null|undefined} f a flag document (kind, targetType, targetId, note, byUid, ref) @param {string} flagId @returns {HistLine|null} */
function flagLine(f, flagId) {
  if (!f || (f.kind !== 'flag' && f.kind !== 'resolve')) return null;
  if (!['inv', 'co', 'sel', 'pmt'].includes(f.targetType) || !f.targetId) return null;
  /** @type {HistLine} */
  const ln = { kind: f.kind === 'flag' ? 'flagged' : 'flag_resolved', ref: String(f.targetId), refType: f.targetType, flagId: String(flagId), note: String(f.note || '').slice(0, 500), by: f.byUid || null };
  if (f.kind === 'resolve') ln.flagRef = String(f.ref || '');
  return ln;
}
/** @param {any} db Firestore (Admin) @param {Clock} ts @param {TriggerEvent} event */
async function handleFlag(db, ts, event) {
  if (!(await enabled(db))) return { skipped: 'off' };
  const before = event.data && event.data.before && event.data.before.exists;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (before || !after) return { skipped: 'not a create' };
  const ln = flagLine(after, event.params.docId);
  if (!ln) return { skipped: 'shape' };
  const siteId = event.params.siteId;
  const site = (await db.collection('sites').doc(siteId).get()).data() || {};
  const info = ((site.meta || {}).memberInfo) || {};
  const row = Object.assign({}, ln, { byName: ln.by && info[ln.by] && info[ln.by].name ? String(info[ln.by].name) : '', at: ts(), seq: 0, src: 'flags/' + event.params.docId });
  await db.collection('sites').doc(siteId).collection('hist').doc(String(event.id) + '_0').set(row);
  return { lines: 1 };
}

/** @param {string} coll @param {Envelope|null|undefined} before @param {string} docId @returns {HistLine|null} */
function draftDeletedLine(coll, before, docId) {
  const b = before && before.data;
  if (coll !== 'inv' || !b || (b.status || 'draft') !== 'draft') return null;
  return { kind: 'draft_deleted', ref: String(b.id != null ? b.id : docId), refType: 'inv', by: null, note: String(b.title || '').slice(0, 200) };
}

/* ---- the switch: off unless settings/paperTrail.enabled === true; cached 30 s ---- */
const _cache = { at: 0, on: false };
/** @param {any} db @param {number} [now] @returns {Promise<boolean>} */
async function enabled(db, now) {
  const t = now == null ? Date.now() : now;
  if (t - _cache.at < 30000) return _cache.on;
  let on = false;
  try { const s = await db.collection('settings').doc('paperTrail').get(); on = !!(s.exists && s.data() && s.data().enabled === true); } catch (e) { on = false; }
  _cache.at = t; _cache.on = on; return on;
}
function _resetCache() { _cache.at = 0; _cache.on = false; }

/* ---- the handler (db and a server timestamp factory are passed in so tests can fake them) ---- */
/* 2.483.0 (G4): invoice and payment history is written with the switch off too, so the record exists from day one.
   The app still shows it only with the switch on; receipts and the archive keep their own switches.
   #8 (2.513.0): the change-order check runs with the switch off too. The switch is a rollout switch for the history
   and receipts, not a kill switch for the check: the check only writes verifiedRev/verifiedTotal, which nothing reads
   unless the app's change orders are on (they sit behind the same switch in the app), and without it a sent change
   order can never be approved (Rules A1 clientCoOk needs the stamp). Change-order history lines still wait for the switch. */
const ALWAYS = ['inv', 'pmts'];
/** @param {any} db Firestore (Admin) @param {Clock} ts @param {string} coll @param {TriggerEvent} event */
async function handle(db, ts, coll, event) {
  const on = ALWAYS.includes(coll) || (await enabled(db));
  if (!on && coll !== 'co') return { skipped: 'off' };
  const siteId = event.params.siteId;
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (!after) {
    if (!on) return { skipped: 'off' };
    /* 2.483.0 (G6): a deleted never-sent draft leaves one line, so another builder on the house can see it went */
    const ln = draftDeletedLine(coll, before, event.params.docId);
    if (!ln) return { skipped: 'delete' };
    await db.collection('sites').doc(siteId).collection('hist').doc(String(event.id) + '_0').set(Object.assign(ln, { byName: '', at: ts(), seq: 0, src: coll + '/' + event.params.docId }));
    return { lines: 1, verified: null };
  }
  /** @type {{ lines: number, verified: boolean|null }} */
  const res = { lines: 0, verified: null };
  const lines = on ? linesFor(coll, before, after) : [];
  if (lines.length) {
    const site = (await db.collection('sites').doc(siteId).get()).data() || {};
    const info = ((site.meta || {}).memberInfo) || {};
    const batch = db.batch();
    lines.forEach((ln, i) => {
      const nm = ln.by && info[ln.by] && info[ln.by].name ? String(info[ln.by].name) : '';
      /** @type {{[k: string]: any}} */
      const row = Object.assign({}, ln, { byName: nm, at: ts(), seq: i, src: coll + '/' + event.params.docId });
      Object.keys(row).forEach(k => { if (row[k] === undefined) delete row[k]; });
      batch.set(db.collection('sites').doc(siteId).collection('hist').doc(String(event.id) + '_' + i), row);   // same event, same id: a retry cannot double a line
    });
    await batch.commit(); res.lines = lines.length;
  }
  if (coll === 'co' && after.data && after.data.status === 'sent') {
    const r = await checkCo(db, siteId, event.params.docId);
    res.verified = r.wrote ? r.ok : null;
    if (r.status === 'sent' && !r.ok && on) {
      await db.collection('sites').doc(siteId).collection('hist').doc(String(event.id) + '_check').set({ kind: 'needs_check', ref: String(r.id || ''), refType: 'co', rev: r.rev == null ? null : r.rev, at: ts(), src: 'co/' + event.params.docId, by: null, byName: '' });
    }
  }
  return res;
}

/* #8 (2.513.0): the check reads the change order as it is NOW, in a transaction, and stamps only that revision.
   Idempotent: a retried or late event for an older revision re-checks the current one and writes nothing when the
   stamp already matches, so it can never put an old revision's stamp over a newer one. */
/** @param {any} db @param {string} siteId @param {string} docId
 * @returns {Promise<{ status: string|null, id?: any, rev?: any, ok: boolean, wrote: boolean }>} */
async function checkCo(db, siteId, docId) {
  const ref = db.collection('sites').doc(siteId).collection('co').doc(String(docId));
  return db.runTransaction(async (/** @type {any} */ tx) => {
    const snap = await tx.get(ref);
    const d = snap && snap.exists ? ((snap.data() || {}).data || null) : null;
    if (!d) return { status: null, ok: false, wrote: false };
    const out = { status: d.status || null, id: d.id, rev: d.rev, ok: false, wrote: false };
    if (d.status !== 'sent') return out;
    const v = verifyCo(d); out.ok = v.ok;
    /* Break-it 3 (S6): the stamp carries the sentence the server computed; the rules take only that sentence as signed. */
    if (v.ok && (d.verifiedRev !== d.rev || d.verifiedTotal !== d.amountC || d.verifiedSentence !== v.sentence)) { tx.update(ref, { 'data.verifiedRev': d.rev, 'data.verifiedTotal': d.amountC, 'data.verifiedSentence': v.sentence }); out.wrote = true; }
    else if (!v.ok && (d.verifiedRev != null || d.verifiedTotal != null || d.verifiedSentence != null)) { tx.update(ref, { 'data.verifiedRev': null, 'data.verifiedTotal': null, 'data.verifiedSentence': null }); out.wrote = true; }
    return out;
  });
}

/* #8 (2.513.0): the builder's "re-check" for a change order that is stuck waiting on the check (sent before the
   trigger ran, or a trigger that gave up). Only a builder who passes the rules' moneyOk on that live house. */
/** @param {any} db @param {Clock} ts @param {string|null|undefined} uid @param {string} siteId @param {string} coId
 * @param {(site: any) => string[]} moneyUids the builders who may see money on this house (the rules' moneyOk) */
async function recheckCo(db, ts, uid, siteId, coId, moneyUids) {
  if (!uid || !siteId || !coId) return { ok: false, reason: 'bad-request' };
  const ss = await db.collection('sites').doc(String(siteId)).get();
  const site = ss && ss.exists ? ss.data() : null;
  if (!site || site.mode !== 'live' || (site.meta && site.meta.deleted)) return { ok: false, reason: 'no-site' };
  if (!moneyUids(site).includes(uid)) return { ok: false, reason: 'not-allowed' };
  const r = await checkCo(db, String(siteId), String(coId));
  if (r.status !== 'sent') return { ok: false, reason: r.status ? 'not-sent' : 'no-co', status: r.status };
  if (!r.ok && (await enabled(db))) {
    await db.collection('sites').doc(String(siteId)).collection('hist').doc('recheck_' + String(coId) + '_r' + String(r.rev)).set({ kind: 'needs_check', ref: String(r.id || coId), refType: 'co', rev: r.rev == null ? null : r.rev, at: ts(), src: 'co/' + coId, by: uid, byName: '' });
  }
  return { ok: true, verified: r.ok, rev: r.rev == null ? null : r.rev };
}

module.exports = { checkCo, recheckCo, draftDeletedLine, ALWAYS, flagLine, handleFlag, dollarsToCents, centsOf, fmtCents, sentenceFor, invoiceTotalCents, verifyInvoice, verifyCo, linesFor, enabled, handle, _resetCache };
