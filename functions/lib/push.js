'use strict';
const { randomUUID } = require('crypto');
const { centsOf, fmtCents } = require('./paperTrail');

function builderUids(site) {
  const out = [];
  const m = (site && site.members) || {};
  Object.keys(m).forEach(uid => {
    const role = typeof m[uid] === 'string' ? m[uid] : String((m[uid] && m[uid].role) || '');
    if (role.toLowerCase() === 'builder') out.push(uid);
  });
  return out;
}

/* #14 (batch 3): a packet's reply reaches the house's builders only when the
   packet came from someone on that house (a builder or any member). A packet
   written by anyone else naming a house is never pushed. */
function packetCreatorOk(site, packet) {
  const by = String((packet && packet.createdBy) || '');
  if (!by || !site) return false;
  const m = site.members || {};
  if (Object.prototype.hasOwnProperty.call(m, by) && m[by]) return true;
  return Array.isArray(site.memberUids) && site.memberUids.includes(by);
}

function packetNotice(before, after) {
  if (!after) return null;
  const prevQ = ((before && before.q) || []).length;
  const nextQ = (after.q || []).length;
  const pr = (before && before.resp) || null;
  const nr = after.resp || null;
  const who = String(after.sub || 'A sub');
  const site = String(after.site || 'a job').split(' · ')[0];
  /* #458 (punch list PR 2): the trade marked a punch item finished from its link. The rules add one entry per save and
     nothing else with it, so the last entry is the new one. The key names the item, so a tap can open it. */
  const prevD = ((before && before.punchDone) || []).length;
  const dones = after.punchDone || [];
  if (dones.length > prevD) {
    const d = dones[dones.length - 1] || {};
    const rows = (after.ctx && Array.isArray(after.ctx.punch)) ? after.ctx.punch : [];
    const row = rows.find((x) => x && String(x.id) === String(d.itemId)) || {};
    const what = [row.room, row.text].filter(Boolean).map(String).join(', ') || 'A punch item';
    return {
      key: 'pkdone:' + String(d.itemId || '') + ':' + String(d.t || Date.now()),
      title: 'Trade says finished — ' + site,
      body: (who + ': ' + what + (d.note ? '. ' + String(d.note) : '')).slice(0, 180),
    };
  }
  if (nextQ > prevQ) {
    const last = after.q[after.q.length - 1] || {};
    return {
      key: 'pkq:' + String(after.bookingId || '') + ':' + String(last.t || Date.now()),
      title: who + ' asked — ' + site,
      body: String(last.text || 'Opened a question').slice(0, 180),
    };
  }
  const ps = pr && pr.status;
  const ns = nr && nr.status;
  if (ns && ns !== ps) {
    if (ns === 'confirmed') {
      return { key: 'pkok:' + String(after.bookingId || '') + ':' + String(nr.t || Date.now()), title: who + ' confirmed — ' + site, body: 'Dates work' };
    }
    if (ns === 'change') {
      return { key: 'pkchg:' + String(after.bookingId || '') + ':' + String(nr.t || Date.now()), title: who + ' suggested new dates — ' + site, body: String(nr.note || 'See the booking').slice(0, 180) };
    }
  }
  return null;
}

async function tokensFor(db, uids) {
  const toks = [];
  for (const uid of uids) {
    try {
      const snap = await db.collection('users').doc(uid).get();
      const fcm = (snap.exists && snap.data() && snap.data().fcm) || {};
      Object.keys(fcm).forEach(t => { if (t && t.length > 20) toks.push(t); });
    } catch (e) {}
  }
  return [...new Set(toks)];
}

function pushMessage(tokens, notice) {
  const title = String((notice && notice.title) || 'SitePlumb');
  const body = String((notice && notice.body) || '');
  const key = String((notice && notice.key) || '');
  /* C9 (launch audit 2026-12-16): the house rides along, so a tap opens that house and the item the key names (the app's
     noticeRoute). No house: empty, and the app then opens an item only if exactly one house holds it. */
  const site = String((notice && notice.site) || '');
  const link = 'https://siteplumb.com/app/?nk=' + encodeURIComponent(key) + (site ? '&ns=' + encodeURIComponent(site) : '');
  return {
    tokens,
    data: { title: title, body: body, key: key, site: site },
    webpush: {
      headers: { Urgency: 'high', TTL: '86400' },
      notification: {
        title: title,
        body: body,
        icon: 'https://siteplumb.com/icon-192.png',
        badge: 'https://siteplumb.com/icon-192.png',
        tag: key || 'plumb',
        renotify: true,
      },
      fcmOptions: { link: key ? link : 'https://siteplumb.com/app/' },
    },
  };
}

/* who = {db, uids}: whose phones these are. A phone whose alerts ended (the app was deleted, or iOS ended them) leaves a dead token
   behind, and only Google's answer to a push says so. It comes off the account it is on. Any other failure (a busy service, a bad
   key) leaves the token alone. */
const DEAD = 'messaging/registration-token-not-registered';
async function sendPush(admin, tokens, notice, who) {
  if (!tokens.length || !notice) return { sent: 0, failed: 0 };
  const r = await admin.messaging().sendEachForMulticast(pushMessage(tokens, notice));
  const dead = tokens.filter((t, i) => { const e = ((r.responses || [])[i] || {}).error; return !!e && e.code === DEAD; });
  if (dead.length && who) await dropTokens(admin, who.db, who.uids, dead);
  return { sent: r.successCount || 0, failed: r.failureCount || 0 };
}
/* Never holds up or fails the push: a token that stays is tried again with the next one. */
async function dropTokens(admin, db, uids, dead) {
  const { FieldPath, FieldValue } = admin.firestore;
  for (const uid of new Set(uids)) {
    try {
      const ref = db.collection('users').doc(uid), snap = await ref.get();
      const fcm = (snap.exists && snap.data() && snap.data().fcm) || {};
      const mine = dead.filter((t) => Object.prototype.hasOwnProperty.call(fcm, t)).flatMap((t) => [new FieldPath('fcm', t), FieldValue.delete()]);
      if (mine.length) await ref.update(...mine);
    } catch (e) { console.warn(JSON.stringify({ severity: 'WARNING', message: 'a dead push token was not removed', error: String((e && e.message) || e) })); }
  }
}

/* Send a test (index.js notifyTest), to the phone that asked. wait: the app asked for time to lock the phone first, so the alert is
   seen where it matters. An app from before that sends no wait and gets its alert at once. */
const TEST_WAIT_MS = 8000;
async function testPush(db, admin, uid, b, wait) {
  const token = String((b && b.token) || '');
  if (token.length <= 20) return { ok: true, sent: 0, failed: 0, reason: 'no-token' };
  try {
    await db.collection('users').doc(uid).set({ fcm: { [token]: Date.now() }, t: Date.now() }, { merge: true });
  } catch (e) { console.warn(JSON.stringify({ severity: 'WARNING', message: 'notifyTest: the phone was not saved', error: String((e && e.message) || e) })); }
  if (b.wait === true) await (wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(TEST_WAIT_MS);
  const notice = { key: 'plumb-test', title: 'SitePlumb test', body: 'Lock-screen push is on for this phone.' };
  const r = await sendPush(admin, [token], notice, { db, uids: [uid] });
  return { ok: true, sent: r.sent, failed: r.failed };
}

/* A sub replies on a packet (a question, a yes, new dates, or #458 an item marked finished): the house's builders get a
   push. Called by index.js onPacketReply with the real Firestore and admin, and by punchPush.test.js with fakes, so the
   test runs this exact code without the firebase-functions package. */
async function packetReply(db, admin, event) {
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;
  const notice = packetNotice(before, after);
  if (!notice) return;
  const siteId = after && after.siteId;
  if (!siteId) return;
  const siteSnap = await db.collection('sites').doc(String(siteId)).get();
  if (!siteSnap.exists) return;
  /* #14 (batch 3): only a packet made by someone on that house pushes to its builders */
  if (!packetCreatorOk(siteSnap.data() || {}, after)) {
    try { console.warn(JSON.stringify({ severity: 'WARNING', message: 'onPacketReply: creator not on the house, no push', token: String((event.params && event.params.token) || '').slice(0, 8) })); } catch (_) {}
    return;
  }
  const uids = builderUids(siteSnap.data() || {});
  if (!uids.length) return;
  /* C9: the house the notice is about, so a tap opens it (the same as index.js deliver) */
  const tokens = await tokensFor(db, uids);
  return sendPush(admin, tokens, Object.assign({}, notice, { site: String(siteId) }), { db, uids });
}

/* 2.483.0: people on a house by role (members map: uid -> role or {role}) */
function roleUids(site, want) {
  const out = []; const m = (site && site.members) || {};
  Object.keys(m).forEach(uid => { const role = typeof m[uid] === 'string' ? m[uid] : String((m[uid] && m[uid].role) || ''); if (role.toLowerCase() === want) out.push(uid); });
  return out;
}
/* builders who pass the rules' moneyOk(): no memberInfo entry (the owner), owner, or a money gate */
function moneyBuilderUids(site) {
  const info = (site && site.meta && site.meta.memberInfo) || {};
  return roleUids(site, 'builder').filter(uid => {
    const m = info[uid]; if (!m) return true;
    const g = m.gates || {};
    return m.rpRole === 'owner' || m.owner === true || g.moneyJob === true || g.moneyJob === 1 || g.moneyCo === true || g.moneyCo === 1;
  });
}
/* who gets a notice: 'client' = homeowners, 'builder' = money builders only (M-5: crew and non-money builders never hear money) */
function audUids(site, aud) { return aud === 'client' ? roleUids(site, 'client') : moneyBuilderUids(site); }
/* #513: the paper trail's own cents and format, so a push says the same amount as the invoice. This used to drop the minus, so a
   credit invoice of -$200.00 with a $50.00 charge read "now $150.00", as if the homeowner owed it. */
const cents = (rec, key) => centsOf(rec || {}, key) || 0;
const money = (rec, key) => fmtCents(Math.abs(cents(rec, key)));
const totalText = (inv) => money(inv, 'total') + (cents(inv, 'total') < 0 ? ' credit' : '');
const cut = (t, n) => String(t || '').slice(0, n || 140);
function streetOf(site, id) { return String((site && (site.street || (site.meta && site.meta.street) || site.name)) || id || 'your house').split(' · ')[0]; }

/* 2.483.0: the same notices the app shows in its bell (same keys, so a phone that is open shows one, not two).
   Website N1 (#636): a newly sent invoice too.
   coll is 'inv' or 'pmts'; b/a are the {data} records before/after. Returns [{aud:'client'|'builder', key, title, body}]. */
function moneyNotices(coll, before, after, street) {
  const o = before && before.data, i = after && after.data, out = [];
  if (!i) return out;
  if (coll === 'inv') {
    /* N1: an invoice is sent when it is first 'sent' (made that way, or a draft sent). The rules take either one only with a
       fresh invoice number (invClaimOk), so an old invoice written again never reads as a new one. */
    if (i.status === 'sent' && (!o || (o.status || 'draft') === 'draft')) return [{ aud: 'client', key: 'inv:' + i.id + ':sent', title: 'Invoice from your builder', body: cut([i.no, i.title].filter(Boolean).join(' · ')) + ' — needs your OK' }];
    if (!o) return out;
    if (o.status !== 'void' && i.status === 'void' && o.status !== 'draft') out.push({ aud: 'client', key: 'inv:' + i.id + ':void', title: 'Invoice canceled — ' + street, body: i.no + (i.voidReason ? ' · ' + cut(i.voidReason) : '') + ' · you don\u2019t owe this one' });
    else if (o.status !== i.status && i.status === 'approved') out.push({ aud: 'builder', key: 'inv:' + i.id + ':ok', title: 'Invoice approved — ' + street, body: i.no + ' approved by the homeowner' });
    else if (i.status !== 'void' && i.status !== 'draft' && (i.items || []).length > (o.items || []).length) {
      const it = i.items[i.items.length - 1];
      if (it && it.adj) out.push({ aud: 'client', key: 'inv:' + i.id + ':adj:' + i.items.length, title: ((Number(it.amount) || 0) < 0 ? 'Credit added to your invoice — ' : 'Charge added to your invoice — ') + street, body: i.no + ' · ' + (it.label || '') + ' ' + money(it, 'amount') + ' · now ' + totalText(i) });
    }
    if (i.status !== 'draft') {
      const op = {}; (o.payments || []).forEach(x => { if (x && x.id) op[x.id] = x; });
      (i.payments || []).forEach(x => { if (x && x.voidedAt && x.id && op[x.id] && !op[x.id].voidedAt) out.push({ aud: 'client', key: 'pmv:' + x.id, title: 'Payment no longer counted — ' + street, body: money(x, 'amount') + ' on ' + i.no + (x.voidReason ? ' · ' + cut(x.voidReason) : '') }); });
    }
  }
  if (coll === 'pmts' && o && i.voidedAt && !o.voidedAt) out.push({ aud: 'client', key: 'pmv:' + i.id, title: 'Payment no longer counted — ' + street, body: money(i, 'amount') + (i.label ? ' · ' + i.label : '') + (i.voidReason ? ' · ' + cut(i.voidReason) : '') });
  return out;
}

/* The money push trigger (index.js moneyPushInv and moneyPushPmts). A delete says nothing; a create is news only for an
   invoice (N1). 10/22 decision: these go out whether or not the paper-trail switch is on. */
async function moneyWrite(db, admin, coll, event) {
  const b = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const a = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (!a || (!b && coll !== 'inv')) return { skipped: 'create or delete' };
  const siteId = String(event.params.siteId);
  const site = (await db.collection('sites').doc(siteId).get()).data() || {};
  const list = moneyNotices(coll, b, a, streetOf(site, siteId));
  let sent = 0;
  for (const n of list) {
    const uids = moneyRecipients(site, n.aud);
    if (!uids.length) continue;
    await sendPush(admin, await tokensFor(db, uids), Object.assign({}, n, { site: siteId }), { db, uids });
    sent++;
  }
  return { sent };
}

/* Website N1 (#636): a selection that needs the homeowner. The statuses where the app offers them Approve: 'pending' is
   still being prepared (Approve is refused) and 'installed' is done. */
const SEL_ASK = ['selected', 'ordered', 'delivered'];
const selNeedsOk = (s) => !!s && SEL_ASK.includes(s.status) && s.approved !== true;
/* The required homeowner lines still blank, read as the app reads them (specSlotValue): {slot, label}. Only the lines the
   builder wrote on this selection: the built-in questions depend on settings the server does not hold. */
function selBlanks(s) {
  if (!s || s.status === 'installed' || !Array.isArray(s.specCustom)) return [];
  const answers = s.specAnswers || {};
  const out = [];
  s.specCustom.forEach((c, i) => {
    if (!c || c.who !== 'homeowner' || !c.required) return;
    const slot = typeof c.id === 'string' && /^cs_[a-z0-9]{4,24}$/.test(c.id) ? c.id : 'c' + i;
    if (!String(answers[slot] || '').trim() && !String(c.value || '').trim()) out.push({ slot, label: String(c.label || '').trim() });
  });
  return out;
}
/* What one write newly asks of the homeowner, or null: {ok:'new'|'again', asks:{slot: label}}. byBuilder matters only when an
   OK comes off: the builder sent it back, or the homeowner took it back themselves (no push). Every other ask is something
   only a builder can write. */
function selNews(before, after, byBuilder) {
  const o = before && before.data, s = after && after.data;
  if (!s) return null;
  const had = selBlanks(o).map((x) => x.label);
  const asks = selBlanks(s).filter((x) => !had.includes(x.label));
  const again = !!o && o.approved === true;
  const ok = selNeedsOk(s) && !selNeedsOk(o) && (!again || byBuilder);
  if (!ok && !asks.length) return null;
  const news = {};
  if (ok) news.ok = again ? 'again' : 'new';
  if (asks.length) news.asks = Object.fromEntries(asks.map((x) => [x.slot, x.label]));
  return news;
}
/* The waiting selections that still need the homeowner, read as the house holds them now: one that was taken back, answered,
   OKed or deleted during the quiet time is left out. In the order they were numbered. */
async function selDue(db, siteId, items) {
  const due = [];
  for (const id of Object.keys(items).sort((x, y) => x.localeCompare(y, 'en', { numeric: true }))) {
    const snap = await db.collection('sites').doc(siteId).collection('sel').doc(id).get();
    const s = snap.exists && snap.data() && snap.data().data;
    if (!s) continue;
    const news = items[id] || {};
    const wanted = Object.values(news.asks || {});
    const asks = selBlanks(s).map((x) => x.label).filter((label) => wanted.includes(label));
    const ok = selNeedsOk(s) ? news.ok : undefined;
    if (ok || asks.length) due.push({ id, item: cut(s.item || 'A selection', 80), ok, asks });
  }
  return due;
}
/* One notice for everything due on one house. One selection reads by itself. More are counted and the first three named. No
   money in the words: a selection record holds none. */
function selNotice(due, siteId, street) {
  if (!due.length) return null;
  if (due.length === 1) {
    const d = due[0], key = 'sel:' + siteId + ':' + d.id;
    if (d.asks.length) return { key: key + ':ask', title: 'A selection needs your answer — ' + street, body: cut(d.item + ' · ' + d.asks.join(', ')) };
    return { key: key + ':ok', title: (d.ok === 'again' ? 'Needs your OK again — ' : 'A selection needs your OK — ') + street, body: d.item };
  }
  const answers = due.filter((d) => d.asks.length).length;
  const need = answers === due.length ? 'your answer' : answers ? 'you' : 'your OK';
  const names = due.slice(0, 3).map((d) => cut(d.item, 35)).join(', ');
  return { key: 'sel:' + siteId + ':group', title: due.length + ' selections need ' + need + ' — ' + street, body: names + (due.length > 3 ? ' and ' + (due.length - 3) + ' more' : '') };
}
/* The quiet time that ends a run of selections on one house (Peter 12/28/2026: many in a row are one alert, not one each).
   index.js gives selectionPush a longer timeout than this. */
const SEL_QUIET_MS = 90 * 1000;
/* The selection push trigger (index.js selectionPush). event.authId is the signed-in account that wrote it.
   Each write puts its selection on the house's waiting list, selPushBatches/{siteId} (no rule matches it, so no phone can read
   or write it), then waits. Only the last write of the run sends, and clears the list. The list is a merge write, so many at
   once do not fight over a transaction. opts.wait is for the test. */
async function selectionWrite(db, admin, event, opts) {
  const wait = (opts && opts.wait) || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const siteId = String(event.params.siteId), selId = String(event.params.docId);
  if (!selNews(before, after, true)) return { sent: 0 };   /* nothing to say: read nothing */
  const siteRef = db.collection('sites').doc(siteId);
  const site = (await siteRef.get()).data() || {};
  const news = selNews(before, after, builderUids(site).includes(event.authId));
  if (!news || !roleUids(site, 'client').length) return { sent: 0 };
  const list = db.collection('selPushBatches').doc(siteId);
  const stamp = randomUUID();
  await list.set({ last: stamp, items: { [selId]: news } }, { merge: true });
  await wait(SEL_QUIET_MS);
  const mine = (snap) => snap.exists && snap.data().last === stamp;
  if (!mine(await list.get())) return { sent: 0 };   /* a later write sends it */
  const items = await db.runTransaction(async (tx) => {
    const snap = await tx.get(list);
    if (!mine(snap)) return null;
    tx.delete(list);
    return snap.data().items || {};
  });
  if (!items) return { sent: 0 };
  /* the house is read again: someone taken off it during the wait hears nothing */
  const current = (await siteRef.get()).data() || {};
  const uids = roleUids(current, 'client');
  const notice = uids.length ? selNotice(await selDue(db, siteId, items), siteId, streetOf(current, siteId)) : null;
  if (!notice) return { sent: 0 };
  await sendPush(admin, await tokensFor(db, uids), Object.assign({}, notice, { site: siteId }), { db, uids });
  return { sent: 1 };
}

/* 2.483.0: a new flag reaches everyone with money on the house except the person who raised it. */
function flagNotice(f, flagId, street) {
  if (!f || f.kind !== 'flag') return null;
  const what = { inv: 'an invoice', co: 'a change order', sel: 'a selection price', pmt: 'a payment' }[f.targetType] || 'a record';
  /* Agency final (10/22): a selection price reads 'Selection price: <note>' */
  const lead = f.targetType === 'sel' ? 'Selection price' : 'On ' + what;
  return { key: 'flag:' + flagId, title: 'Something\u2019s wrong — ' + street, body: lead + ': ' + cut(f.note, 160) };
}

/* Item 4 (Peter 12/12): an in-app problem report reaches SitePlumb. The push to the SitePlumb owners (OWNER_UIDS) says what
   kind it is and who sent it (by role, never a name or an email), with the start of the words. */
function reportNotice(r, reportId) {
  if (!r || !reportId || typeof r.desc !== 'string' || !r.desc.trim()) return null;
  const role = { builder: 'a builder', subs: 'a crew', sub: 'a crew', client: 'a homeowner' }[String(r.role || '')] || 'someone';
  return { key: 'report:' + reportId, title: (r.type === 'feature' ? 'New idea from ' : 'New problem report from ') + role, body: cut(r.desc.trim(), 160) };
}

/* Decision 10/22 (relayed by PM as Peter's decision): homeowner pushes go out regardless of the paper-trail switch;
   builder pushes (G5, and builders on a flag) still wait for it. on = the switch. */
/* 10/22 (later): G5 'Invoice approved' to money builders also goes regardless; flag pushes to builders still wait (flagRecipients). */
function moneyRecipients(site, aud, on) { return aud === 'client' ? roleUids(site, 'client') : moneyBuilderUids(site); }
function flagRecipients(site, byUid, on) {
  return (on ? moneyBuilderUids(site) : []).concat(roleUids(site, 'client')).filter(u => u !== byUid);
}

module.exports = { SEL_QUIET_MS, moneyWrite, selectionWrite, packetReply, reportNotice, moneyRecipients, flagRecipients, builderUids, packetCreatorOk, packetNotice, tokensFor, sendPush, testPush, TEST_WAIT_MS, pushMessage, roleUids, moneyBuilderUids, audUids, moneyNotices, flagNotice, streetOf };
