/* lib/homeownerLink.js: the homeowner's look-only link (Peter, 12/29/2026). One link per house, off until a builder who may
   invite the homeowner turns it on. Whoever holds it sees, with no sign-in: the builder's name, the street, the photos the
   builder shared with the homeowner (with the day), and the confirmed crew days by trade while the house shares crew days
   (meta.hoCal). It joins nobody and approves nothing: approving stays in the app, signed in.
     - What goes out is a list of what goes in (open), never of what stays out, so a new field is private until added here.
     - homeownerLinks/{siteId} is the one record: { siteId, token, ref, key, builders, homeowners, madeAt, textedAt }, or once
       closed { token: '', ref: '', key: '', offAt, offWhy }. No rule matches it, so no phone reads or writes it.
     - Every open, and every photo, checks the link against the house as it is now (whyOver). The house triggers
       (packetRetire.js) also close it for good, so nothing that happens to the house later opens it again.
     - A photo comes through this server: a normal Storage address keeps working after a link ends. Its address carries no
       link, only a signature made with the record's key; it ends after PHOTO_MS, or with the link.
   Never logs a token. db, bucket and now are passed in, so it is tested without a network (homeownerLink.test.js). */
'use strict';
const crypto = require('crypto');
const { inviterOk } = require('./claimStamp');
const { sharedWithHomeowner } = require('./homeownerItems');
const { toISODate } = require('./exportCosts');
const packetRetire = require('./packetRetire');

const COLL = 'homeownerLinks';
const DAY_MS = 864e5;
const FINISHED_DAYS = 30;
const PHOTO_MS = 15 * 60 * 1000;
const TOKEN = /^[\w-]{32}$/, REF = /^[\w-]{16}$/, SIG = /^[\w-]{43}$/;
const ITEM_ID = /^[\w-]{1,64}$/, PHOTO_ID = /^[\w-]{1,100}$/;
const IMAGE = /^image\/(jpeg|png|gif|webp|heic|heif)$/;
/* The app's own trade words (SPECIALTIES in app/plumb.js; the test keeps the two the same). A booking's trade is a word saved
   by a phone, so anything not on this list goes out as Crew. */
const TRADES = {
  excav: 'Excavation', concrete: 'Concrete / Masonry', framing: 'Framing', roofing: 'Roofing', siding: 'Siding / Exterior', hvac: 'HVAC / Mechanical',
  plumb: 'Plumbing', elec: 'Electrical', insul: 'Insulation', drywall: 'Drywall', finish: 'Finish Carpentry', floor: 'Flooring / Tile', paint: 'Paint',
  landscape: 'Landscaping / Grading', cabinets: 'Cabinets', counter: 'Countertops', windows: 'Windows / Doors', garage: 'Garage Doors',
  gutters: 'Gutters / Soffit', lowvolt: 'Low-Voltage / AV', fireplace: 'Fireplace', waterproof: 'Waterproofing', septic: 'Septic / Well',
  appliance: 'Appliances', cleaning: 'Cleaning', demo: 'Demolition', steel: 'Steel / Structural', stucco: 'Stucco / Plaster', general: 'General',
};

const link = (db, siteId) => db.collection(COLL).doc(String(siteId));
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');
const siteIdOk = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id) && !/^__.*__$/.test(id);
const roleOn = (site, uid) => { const m = ((site || {}).members || {})[uid]; return String((m && typeof m === 'object' ? m.role : m) || '').toLowerCase(); };
const homeownersOn = (site) => Object.keys((site || {}).members || {}).filter((u) => roleOn(site, u) === 'client');
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* ── when a link is over ── */
function finishedEnd(site) {
  const t = Number(((site || {}).meta || {}).doneAt) || 0;
  return t > 0 ? t + FINISHED_DAYS * DAY_MS : Infinity;
}
function textedEnd(l) {
  const d = new Date(Number(l.textedAt) || 0);
  return d.setUTCFullYear(d.getUTCFullYear() + 1);   /* 12 months, and long past when no date was saved */
}
const endsAt = (l, site) => Math.min(textedEnd(l), finishedEnd(site));
/* what ends a link no matter who is still on the house, or '' */
function endedAnyway(l, site, now) {
  if (packetRetire.houseGone(site) || site.mode !== 'live') return 'house';
  if ((l.homeowners || []).some((u) => roleOn(site, u) !== 'client')) return 'homeowner-removed';
  if (now >= finishedEnd(site)) return 'finished';
  if (now >= textedEnd(l)) return 'old';
  return '';
}
/* '' while the link is good, else why it is over. 'builder-left' only when nothing else has ended it. */
function whyOver(l, site, now) {
  if (!l || !TOKEN.test(l.token)) return 'off';
  const why = endedAnyway(l, site, now);
  if (why) return why;
  return !(l.builders || []).length || l.builders.some((u) => roleOn(site, u) !== 'builder') ? 'builder-left' : '';
}
/* closed for good by the house triggers because a builder who sent it left */
const closedByLeaving = (l) => !l.token && [packetRetire.WHY_REMOVED, packetRetire.WHY_LEFT].includes(l.offWhy);
/* The link ended because a builder left, and for no other reason since. Read the same before and after the trigger has closed it. */
function endedByLeaving(l, site, now) {
  if (!l) return false;
  return closedByLeaving(l) ? !endedAnyway(l, site, now) : whyOver(l, site, now) === 'builder-left';
}

/* ── the builder's side ──
   action: 'text' turns the link on, or keeps the one that is on, and counts as texted now. 'new' ends the one that is on and makes
   another. 'off' ends it. 'status' only answers. Whoever may invite the homeowner may do all four (inviterOk), and what stops
   an invite stops 'text' and 'new': a read-only house, or a free house whose builder has not confirmed their email.
   Answers { ok, on, token, textedAt, endsAt } or { ok: false, reason }. One transaction, so two taps make one link.
   A link that is off answers { ok, on: false }. 'status' adds why: 'builder-left' when that ended it and this house can text a new
   one: the app then asks the builders still on the house for it (Needs you). No other reason is ever sent. */
async function setLink(db, user, siteId, action, now) {
  const uid = String((user && user.uid) || '');
  const no = (reason) => ({ ok: false, reason });
  if (!['text', 'new', 'off', 'status'].includes(action)) return no('bad-action');
  if (!uid || ((user.firebase || {}).sign_in_provider) === 'anonymous' || !siteIdOk(siteId)) return no('not-allowed');
  return db.runTransaction(async (tx) => {
    const s = await tx.get(db.collection('sites').doc(siteId)), was = await tx.get(link(db, siteId));
    const site = s.exists ? s.data() : null, old = was.exists ? was.data() : null;
    if (!site || !inviterOk(site, { role: 'client', createdBy: uid })) return no('not-allowed');
    const on = !whyOver(old, site, now);
    const say = (l) => ({ ok: true, on: true, token: l.token, textedAt: l.textedAt, endsAt: endsAt(l, site) });
    const bill = site.bill || {}, off = { ok: true, on: false };
    if (action === 'status') return on ? say(old) : bill.open !== false && endedByLeaving(old, site, now) ? Object.assign(off, { why: 'builder-left' }) : off;
    if (action === 'off') {
      if (old && (old.token || closedByLeaving(old))) tx.update(link(db, siteId), closed(now, 'turned-off'));
      return off;
    }
    if (bill.open === false) return no('read-only');
    if (bill.needEmail === true && user.email_verified !== true) return no('confirm-email');
    const l = on && action === 'text'
      ? Object.assign({}, old, { builders: [...new Set(old.builders.concat(uid))] })
      : { siteId, token: random(24), ref: random(12), key: random(32), builders: [uid], madeAt: now };
    Object.assign(l, { textedAt: now, homeowners: homeownersOn(site) });
    const over = whyOver(l, site, now);
    if (over) return no(over);
    tx.set(link(db, siteId), l);
    return say(l);
  });
}

/* ── closing it for good ── */
function closed(now, why) { return { token: '', ref: '', key: '', offAt: now, offWhy: why }; }
/* only: closes a link this says yes to. A house with no link costs one read. Answers true when it closed one. Safe to repeat. */
async function close(db, siteId, now, why, only) {
  const ref = link(db, siteId);
  if (!(await ref.get()).exists) return false;
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref), l = s.exists ? s.data() : null;
    if (!l || !l.token || (only && !only(l))) return false;
    tx.update(ref, closed(now, why));
    return true;
  });
}
const erase = (db, siteId) => link(db, siteId).delete();

/* gone: the people taken off the house, whose roles were in before. at: when. A link made after a homeowner left is not theirs. */
async function onMembersRemoved(db, siteId, gone, before, now, at) {
  const homeowner = gone.some((u) => !['builder', 'sub'].includes(roleOn(before, u)));
  const byBuilder = await close(db, siteId, now, packetRetire.WHY_REMOVED, (l) => (l.builders || []).some((u) => gone.includes(u)));
  if (!homeowner) return byBuilder;
  if (!byBuilder && await close(db, siteId, now, 'homeowner-removed', (l) => !(l.madeAt > at))) return true;
  await homeownerGoneToo(db, siteId, at);
  return byBuilder;
}
/* The link had already ended because a builder left, and now the homeowner is off the house too: nobody is asked to text a new one. */
async function homeownerGoneToo(db, siteId, at) {
  await db.runTransaction(async (tx) => {
    const ref = link(db, siteId), s = await tx.get(ref), l = s.exists ? s.data() : null;
    if (l && closedByLeaving(l) && !(l.madeAt > at)) tx.update(ref, { offWhy: 'homeowner-removed' });
  });
}
/* this write puts a house back on the book after its link had already ended with it */
const backOnBook = (before, after, now) => now >= finishedEnd(before) && now < finishedEnd(after);

/* ── what the link shows ── */
async function find(db, field, value) {
  const hit = (await db.collection(COLL).where(field, '==', value).get()).docs[0];
  return hit ? hit.data() : null;
}
/* the link's house, or null when the link is over */
async function houseOf(db, l, now) {
  if (!l || !siteIdOk(l.siteId)) return null;
  const s = await db.collection('sites').doc(l.siteId).get();
  const site = s.exists ? s.data() : null;
  return whyOver(l, site, now) ? null : site;
}

/* The photos of one note the homeowner may see: shared by the builder, already in the shared folder, and not a punch item, a
   note the homeowner wrote, or one in Recently deleted. The photos a trade adds to a punch item are never here. */
function photosOf(rec) {
  if (!sharedWithHomeowner(rec) || rec.share !== true || rec.issue === true || rec.punch || rec.client === true || rec.photoAud === 'team') return [];
  return [...new Set([rec.photoId].concat(Array.isArray(rec.photos) ? rec.photos : []))].filter((id) => typeof id === 'string' && PHOTO_ID.test(id));
}

const sign = (l, itemId, photoId, exp) => crypto.createHmac('sha256', l.key).update([itemId, photoId, exp].join('\n')).digest('base64url');
function photoUrl(l, itemId, photoId, exp, base) {
  return base + '?' + new URLSearchParams({ h: l.ref, i: itemId, p: photoId, e: String(exp), s: sign(l, itemId, photoId, exp) });
}

/* A booking keeps the start of a day on the builder's phone; that moment falls on the same day in Michigan anywhere in the US. */
const isDay = (v) => typeof v === 'number' && v >= Date.UTC(2000, 0, 1) && v < Date.UTC(2100, 0, 1);
const dayOf = (v) => (isDay(v) ? toISODate(v) : (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''));
function crewDay(rec) {
  const b = rec || {}, start = dayOf(b.start) || dayOf(b.end), end = dayOf(b.end) || start;
  if (!start) return null;   /* no good day: left out, not guessed */
  return { trade: Object.prototype.hasOwnProperty.call(TRADES, b.trade) ? TRADES[b.trade] : 'Crew', start: start < end ? start : end, end: start < end ? end : start };
}

/* The company's name, when the builder who made the link is in that company (any house can name any company), else their own. */
async function builderName(db, l, site) {
  const meta = site.meta || {}, by = l.builders[0], orgId = String(meta.org || '');
  if (siteIdOk(orgId)) {
    const o = await db.collection('orgs').doc(orgId).get(), org = o.exists ? o.data() : {};
    const name = (org.members || {})[by] === 'builder' ? text((org.prefs || {}).company, 80) : '';
    if (name) return name;
  }
  const own = text(((meta.memberInfo || {})[by] || {}).name, 80);
  return own.includes('@') ? '' : own;
}

/* { builder, street, photos: [{ day, url }], crewDays: [{ trade, start, end }] }, or null for any link that does not open. */
async function open(db, token, now, photoBase) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  const l = await find(db, 'token', token), site = await houseOf(db, l, now);
  if (!site) return null;
  const house = db.collection('sites').doc(l.siteId), meta = site.meta || {};
  const [builder, items, days] = await Promise.all([
    builderName(db, l, site),
    house.collection('items').where('data.see', 'array-contains', 'ho').get(),
    meta.hoCal === true ? house.collection('bk').where('data.status', '==', 'confirmed').get() : { docs: [] },
  ]);
  const exp = now + PHOTO_MS;
  const notes = items.docs.filter((d) => ITEM_ID.test(d.id)).map((d) => ({ id: d.id, rec: (d.data() || {}).data || {} })).sort((a, b) => (Number(b.rec.t) || 0) - (Number(a.rec.t) || 0));
  return {
    builder, street: text(meta.street, 120),
    photos: notes.flatMap(({ id, rec }) => photosOf(rec).map((p) => ({ day: dayOf(rec.t), url: photoUrl(l, id, p, exp, photoBase) }))),
    crewDays: days.docs.map((d) => crewDay((d.data() || {}).data)).filter(Boolean)
      .sort((a, b) => (a.start + a.end + a.trade < b.start + b.end + b.trade ? -1 : 1)),
  };
}

/* One photo: { file, type }, or null for an address that is changed, over, from a link that ended, or for a photo no longer shared. */
async function photo(db, bucket, query, now) {
  const { h, i, p, e, s } = query || {}, exp = Number(e);
  const good = [[h, REF], [i, ITEM_ID], [p, PHOTO_ID], [e, /^\d{1,15}$/], [s, SIG]].every(([v, re]) => typeof v === 'string' && re.test(v));
  if (!good || now >= exp) return null;
  const l = await find(db, 'ref', h);
  if (!l || !crypto.timingSafeEqual(Buffer.from(sign(l, i, p, exp)), Buffer.from(s))) return null;
  if (!(await houseOf(db, l, now))) return null;
  const note = await db.collection('sites').doc(l.siteId).collection('items').doc(i).get();
  if (!note.exists || !photosOf((note.data() || {}).data).includes(p)) return null;
  const file = bucket.file('live/sites/' + l.siteId + '/photos/' + p);
  let md;
  try { [md] = await file.getMetadata(); } catch (err) { if (Number(err && err.code) === 404) return null; throw err; }
  const type = String((md || {}).contentType || '');
  return IMAGE.test(type) ? { file, type } : null;   /* an older upload may be a PDF: never sent as a page */
}

async function servePhoto(db, bucket, req, res, now) {
  if (req.method !== 'GET') { res.status(405).send(''); return; }
  res.set('Cache-Control', 'private, no-store'); res.set('Referrer-Policy', 'no-referrer'); res.set('X-Content-Type-Options', 'nosniff');
  const got = await photo(db, bucket, req.query, now);
  if (!got) { res.status(404).send(''); return; }
  res.set('Content-Type', got.type);
  /* sent as it is read, so a big photo is never held in memory */
  await require('stream/promises').pipeline(got.file.createReadStream(), res);
}

module.exports = { TRADES, PHOTO_MS, FINISHED_DAYS, setLink, open, photo, servePhoto, close, erase, onMembersRemoved, backOnBook };
