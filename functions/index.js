/* Plumb server — Firebase Cloud Functions (2nd gen, Node 20).
   Protocol: POST JSON {data:{…}} with Authorization: Bearer <Firebase ID token>;
   responses are {result:{…}}. qbCallback alone is a browser GET from Intuit. */
'use strict';
const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');
const crypto = require('crypto');
const qbo = require('./lib/qbo');
const qbCompany = require('./lib/qbCompany');
const { exportCosts } = require('./lib/exportCosts');
const { deleteAccount } = require('./lib/deleteAccount');
const archiveSite = require('./lib/archiveSite');
const { logError, logWarning } = require('./lib/logError');

setGlobalOptions({ region: 'us-central1', maxInstances: 5 });
admin.initializeApp();
const db = admin.firestore();

const ALLOWED_ORIGINS = () => (process.env.APP_ORIGINS ||
  'https://siteplumb.com,https://www.siteplumb.com,https://anespresso.github.io').split(',');

function cors(req, res) {
  const o = req.headers.origin || '';
  if (ALLOWED_ORIGINS().includes(o)) res.set('Access-Control-Allow-Origin', o);
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).send(''); return true; }
  return false;
}

async function requireUser(req, res) {
  try {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!tok) throw new Error('no token');
    return await admin.auth().verifyIdToken(tok);
  } catch (e) { res.status(401).json({ error: 'auth-required' }); return null; }
}

function ownerUids() { return (process.env.OWNER_UIDS || '').split(',').filter(Boolean); }
function callbackUrl() {
  return process.env.QB_REDIRECT_URI ||
    ('https://us-central1-' + (process.env.GCLOUD_PROJECT || 'plumb-467a0') + '.cloudfunctions.net/qbCallback');
}
const body = req => (req.body && req.body.data) || {};

/* ── QuickBooks: begin OAuth ── */
exports.qbConnect = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  /* PM-44: say which keys are missing instead of sending Intuit an empty client id */
  if (!qbo.keysSet()) { res.status(503).json({ error: 'QuickBooks ' + qbo.qbEnv() + ' keys are not set on the server' }); return; }
  /* MB9: connecting is for the company (qb/{orgId}): only a builder in it with Money may start; the state carries which */
  try {
    const conn = await qbCompany.resolve(db, user.uid, { orgId: body(req).orgId });
    if (conn.error) { logWarning('qbConnect', conn.error); res.json({ result: { ok: false, reason: conn.error } }); return; }
    const state = crypto.randomBytes(20).toString('hex');
    await db.collection('qbStates').doc(state).set({ uid: user.uid, ts: Date.now(), org: conn.scope === 'company' ? conn.orgId : '' });
    res.json({ result: { url: qbo.authorizeUrl(callbackUrl(), state) } });
  } catch (e) { logError('qbConnect', e); res.status(500).json({ error: 'QuickBooks did not start' }); }
});

/* ── QuickBooks: OAuth redirect target (no Firebase auth). The state doc proves which login started; qbFinish proves the same login finishes (F8) ──
   night 3: the URL is public, so most bad hits are the caller's mistake, not ours: a bot opening the bare URL
   (Dec 6, 2026), Intuit sending ?error=access_denied when the builder taps Cancel, a reload or link prefetch of a
   used sign-in link, a link left past 10 minutes. Those answer 4xx with the plain page and one WARNING line.
   Only a real failure (Firestore, the Intuit token exchange) answers 500 and writes the ERROR line the alerts read.
   A reason is a fixed word from this code; no code, state or realmId is ever logged or shown. */
const QB_STATE = /^[0-9a-f]{40}$/; // qbConnect writes randomBytes(20) as hex; anything else never touches Firestore
const qbParam = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : '');
function qbPage(title, lines, steps) {
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
    '<body style="font-family:sans-serif;background:#15130F;color:#E7DCC6;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box"><div style="text-align:center;max-width:420px">' +
    '<h2>' + title + '</h2>' + lines.map((l) => '<p>' + l + '</p>').join('') +
    (steps ? '<ol style="text-align:left;display:inline-block;margin:0">' + steps.map((l) => '<li>' + l + '</li>').join('') + '</ol>' : '') + '</div>';
}
/* MB1: a paying builder has no Workbench, so the steps go to Settings, then QuickBooks. Words approved by Agency 12/20. */
const QB_TRY_AGAIN = ['Close this window.', 'In SitePlumb, open Settings, then QuickBooks.', 'Tap Connect QuickBooks.'];
const QB_WHY = {
  'method': 'This address only opens from the QuickBooks sign-in.',
  'missing-params': 'This link is not a complete QuickBooks sign-in.',
  'intuit-error': 'QuickBooks did not connect. The sign-in was cancelled or not allowed.',
  'bad-state': 'This sign-in link is not valid.',
  'unknown-state': 'This sign-in link was already used or is not valid. If you already saw QuickBooks connected, you are all set.',
  'expired-state': 'This sign-in link expired. Links last 10 minutes.',
};
function qbFail(res, reason) {
  res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    .send(qbPage('QuickBooks did not connect', [QB_WHY[reason] || 'Something went wrong on our side. QuickBooks was not connected.', 'To try again from SitePlumb:'], QB_TRY_AGAIN) + '</body>');
}
function qbBad(res, reason, ctx) { logWarning('qbCallback', reason, ctx); qbFail(res, reason); }

/* F8 / L5 (launch audit 2026-12-16): the callback above trusted the state document alone, so an Intuit sign-in link one
   login started could be finished in another person's browser and save that person's QuickBooks company to the first
   login. The callback no longer trades the code or saves anything. It parks the code under a fresh one-time finish key
   (stored only as its SHA-256, in qbStates, which the rules close to every phone) and sends the browser to SitePlumb
   with the key after # (a fragment never reaches a server and never rides in a Referer). The SitePlumb app in that
   browser then calls qbFinish with its own sign-in, and the code is traded only when that login is the one that tapped
   Connect. A browser signed in as anyone else, or not at all, cannot finish, and the login that started cannot finish
   without the key that only went to the browser that signed in to Intuit.
   Why not a cookie (the audit's first idea): qbConnect is a cross-site fetch from siteplumb.com to cloudfunctions.net,
   so a cookie it sets is a third-party cookie, which iPhone Safari blocks. Every iPhone builder would fail to connect. */
const QB_FINISH_MS = 5 * 60 * 1000; // Intuit's authorization code is short lived; past this the trade would fail anyway
const qbFinishId = (key) => crypto.createHash('sha256').update(key).digest('hex'); // 64 hex, never a 40-hex state id
function qbAppUrl() { return process.env.QB_APP_URL || 'https://siteplumb.com/app/'; }

exports.qbCallback = onRequest(async (req, res) => {
  if (req.method !== 'GET') return qbBad(res.status(405), 'method');
  const q = req.query || {};
  if (q.error !== undefined) {
    const intuitError = /^[a-z_]{1,40}$/.test(String(q.error)) ? String(q.error) : 'other';
    return qbBad(res.status(400), 'intuit-error', { intuitError });
  }
  const code = qbParam(q.code, 2048), state = qbParam(q.state, 100), realmId = qbParam(q.realmId, 64);
  if (!code || !state || !realmId) return qbBad(res.status(400), 'missing-params');
  if (!QB_STATE.test(state)) return qbBad(res.status(400), 'bad-state');
  try {
    const sRef = db.collection('qbStates').doc(state);
    const sSnap = await sRef.get();
    if (!sSnap.exists || sSnap.data().kind === 'finish') return qbBad(res.status(400), 'unknown-state');
    const { uid, ts } = sSnap.data();
    const org = String(sSnap.data().org || '');   // MB9: the company the builder tapped Connect for ('' = their own login)
    await sRef.delete(); // one use only, before anything can fail
    if (!(Date.now() - ts <= 10 * 60 * 1000)) return qbBad(res.status(400), 'expired-state');
    const key = crypto.randomBytes(20).toString('hex');
    await db.collection('qbStates').doc(qbFinishId(key)).set({ kind: 'finish', uid, code, realmId, ts: Date.now(), org });
    const to = qbAppUrl() + '#qbfinish=' + key;
    res.status(303).set({ Location: to, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).send(
      qbPage('Finishing in SitePlumb', ['<a href="' + to + '" style="color:#E7DCC6">Open SitePlumb to finish connecting QuickBooks</a>']) + '</body>');
  } catch (e) { logError('qbCallback', e); qbFail(res.status(500), 'server'); }
});

/* F8: the signed-in second half. Answers {ok:true, company, env} or {ok:false, reason} with reason one of bad-key,
   unknown (used, made up, or never existed), expired, other-login. Only the Intuit trade or Firestore failing is a 500. */
exports.qbFinish = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  const no = (reason) => { logWarning('qbFinish', reason); res.json({ result: { ok: false, reason } }); };
  const key = body(req).key;
  if (typeof key !== 'string' || !QB_STATE.test(key)) return no('bad-key');
  try {
    const fRef = db.collection('qbStates').doc(qbFinishId(key));
    const fSnap = await fRef.get();
    if (!fSnap.exists || fSnap.data().kind !== 'finish') return no('unknown');
    const f = fSnap.data();
    /* claim it: delete with exists:true fails for the second of two finishes that both read it, so one trade only */
    try { await fRef.delete({ exists: true }); } catch (e) { if (e && (e.code === 5 || /NOT_FOUND/.test(String(e.message)))) return no('unknown'); throw e; }
    if (!(Date.now() - f.ts <= QB_FINISH_MS)) return no('expired');
    if (f.uid !== user.uid) return no('other-login');
    /* MB9: asked again at the finish, so a builder who lost Money or left the company in the last minutes saves nothing */
    const conn = f.org ? await qbCompany.resolve(db, user.uid, { orgId: f.org }) : { key: user.uid, scope: 'login' };
    if (conn.error) return no(conn.error);
    const j = await qbo.exchangeCode(f.code, callbackUrl());
    const t = {
      realmId: f.realmId,
      accessToken: j.access_token,
      refreshToken: j.refresh_token,
      expiresAt: Date.now() + (j.expires_in || 3600) * 1000,
      connectedAt: Date.now(),
      env: qbo.qbEnv(),
    };
    t.company = await qbo.companyName(t);
    if (conn.scope === 'company') {
      t.connectedByUid = user.uid;
      t.connectedByName = qbCompany.nameFor(user.uid, user.name, conn.sites || await qbCompany.mySites(db, user.uid), conn.orgId);
    }
    await db.collection('qb').doc(conn.key).set(t);
    /* MB9: this login's old connection is replaced by the company's (deleted, not revoked: revoking can end the new one) */
    if (conn.scope === 'company') { try { await db.collection('qb').doc(user.uid).delete(); } catch (e) { logWarning('qbFinish', 'old-login-connection-kept'); } }
    res.json({ result: { ok: true, company: t.company || '', env: t.env, scope: conn.scope } });
  } catch (e) { logError('qbFinish', e); res.status(500).json({ error: 'QuickBooks did not connect' }); }
});

exports.qbStatus = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  /* PM-44: env is always the server's mode; a connection made in the other mode reads as not connected.
     MB8: checkedStatus refreshes a stale token first, so an expired or revoked connection reads as ended, not Connected.
     MB9: the company's connection (scope 'company', with connectedByName) for a builder in it with Money; anyone else is
     told why (refused), and nothing about the company's connection. */
  try {
    const conn = await qbCompany.resolve(db, user.uid, { orgId: body(req).orgId });
    if (conn.error) { res.json({ result: { connected: false, env: qbo.qbEnv(), refused: conn.error } }); return; }
    if (conn.scope === 'company') await qbCompany.adoptLegacy(db, conn, user.uid, user.name);
    res.json({ result: Object.assign(await qbo.checkedStatus(db, conn.key), { scope: conn.scope }) });
  } catch (e) { logError('qbStatus', e); res.status(500).json({ error: 'QuickBooks status is not available' }); }
});

exports.qbDisconnect = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  /* PM-44: revoke at Intuit, then delete the stored tokens (deleted even if Intuit is unreachable)
     MB9: for the whole company, by any builder in it with Money; an old connection of this login goes too, so it can
     never come back as the company's */
  try {
    const conn = await qbCompany.resolve(db, user.uid, { orgId: body(req).orgId });
    if (conn.error) { logWarning('qbDisconnect', conn.error); res.json({ result: { ok: false, reason: conn.error } }); return; }
    if (conn.scope === 'company') await qbCompany.adoptLegacy(db, conn, user.uid, user.name);
    const out = await qbo.disconnect(db, conn.key);
    if (conn.scope === 'company') { try { await db.collection('qb').doc(user.uid).delete(); } catch (e) { logWarning('qbDisconnect', 'old-login-connection-kept'); } }
    res.json({ result: Object.assign(out, { scope: conn.scope }) });
  } catch (e) { logError('qbDisconnect', e); res.status(500).json({ error: 'QuickBooks did not disconnect' }); }
});

/* MB7 (Dec 19 2026): one QuickBooks call per cost, so a big first export needs more than the default 60 seconds */
exports.qbExportCosts = onRequest({ timeoutSeconds: 300 }, async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  const siteId = String(body(req).siteId || '');
  if (!siteId) { res.status(400).json({ error: 'siteId required' }); return; }
  /* MB10: the phone's time zone, so each cost keeps the day the builder saw (exportCosts checks it, default Michigan) */
  const tz = String(body(req).tz || '').slice(0, 64);
  try { res.json({ result: await exportCosts(db, user.uid, siteId, { tz, name: user.name }) }); }
  catch (e) { logError('qbExportCosts', e, { siteId }); res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
});

/* ── Account deletion: preview without {confirm}, execute with it. The bucket
   name is explicit — this project uses a new-style firebasestorage.app bucket,
   which the Admin SDK's appspot.com default would miss. ── */
exports.deleteAccount = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  try {
    const bucket = admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app');
    const r = await deleteAccount(db, admin.auth(), bucket, user.uid, !!body(req).confirm, String(user.email || '').toLowerCase(), undefined, { archive: archiveSite.accountArchiver(db, admin.storage().bucket(process.env.ARCHIVE_BUCKET || 'plumb-467a0-money-archive'), admin.firestore.FieldValue), plans: billingPlansFor() });
    res.json({ result: r });
  } catch (e) { logError('deleteAccount', e); res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
});

/* ── Telemetry through the server: clients lose direct Firestore access ──
   #17 (batch 3): writes need a real account (never anonymous) and a rate limit;
   the owner reads are bounded (lib/telemetry.js). */
const telemetry = require('./lib/telemetry');
async function telemetryWriter(req, res) {
  if (cors(req, res)) return null;
  const user = await requireUser(req, res); if (!user) return null;
  const g = await telemetry.writeGate(db, user, Date.now());
  if (!g.ok) { res.status(g.status).json({ error: g.error }); return null; }
  return user;
}
exports.telemetryBeat = onRequest(async (req, res) => {
  const user = await telemetryWriter(req, res); if (!user) return;
  const b = body(req);
  const deviceId = String(b.deviceId || '').slice(0, 60);
  if (!deviceId) { res.status(400).json({ error: 'deviceId required' }); return; }
  await db.collection('telemetry').doc(deviceId).set({
    device: deviceId, uid: user.uid,
    mode: String(b.mode || '').slice(0, 12), role: String(b.role || '').slice(0, 12),
    name: String(b.name || '').slice(0, 60), v: String(b.v || '').slice(0, 20),
    ua: String(b.ua || '').slice(0, 200), t: Date.now(),
  }, { merge: true });
  /* C9 (#564): taps logged since the last ping ride this one (up to 20), so a tap no longer costs a call of its own.
     The reply says how many were kept, so an app that sent them to an older server can send them one by one. */
  const evs = (Array.isArray(b.events) ? b.events : []).slice(0, 20);
  const col = db.collection('telemetry').doc(deviceId).collection('events');
  for (const e of evs) {
    const x = e || {};
    await col.add({
      name: String(x.name || '').slice(0, 60), detail: String(x.detail || '').slice(0, 200),
      role: String(x.role || '').slice(0, 12), uid: user.uid, t: Date.now(),
    });
  }
  res.json({ result: { ok: true, events: evs.length } });
});

exports.telemetryEvent = onRequest(async (req, res) => {
  const user = await telemetryWriter(req, res); if (!user) return;
  const b = body(req);
  const deviceId = String(b.deviceId || '').slice(0, 60);
  if (!deviceId) { res.status(400).json({ error: 'deviceId required' }); return; }
  await db.collection('telemetry').doc(deviceId).collection('events').add({
    name: String(b.name || '').slice(0, 60), detail: String(b.detail || '').slice(0, 200),
    role: String(b.role || '').slice(0, 12), uid: user.uid, t: Date.now(),
  });
  res.json({ result: { ok: true } });
});

exports.telemetryUsage = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  if (!ownerUids().includes(user.uid)) { res.status(403).json({ error: 'owner-only' }); return; }
  res.json({ result: await telemetry.usage(db) });
});

exports.telemetryClear = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  if (!ownerUids().includes(user.uid)) { res.status(403).json({ error: 'owner-only' }); return; }
  res.json({ result: await telemetry.clear(db) });
});

/* ── Lock-screen push when a sub replies on a packet ── */
const { onDocumentWritten, onDocumentCreated, onDocumentUpdated, onDocumentDeleted } = require('firebase-functions/v2/firestore');
const push = require('./lib/push');
const { stampClaim, claimWins, inviterOk } = require('./lib/claimStamp');

/* The join-screen preview (builder name + street) lives only while the code
   is open. Best-effort: a missing doc is fine. */
async function dropPreview(code) {
  try { await db.collection('invitePreviews').doc(String(code)).delete(); } catch (e) {}
}

async function deliver(uids, notice, siteId) {
  const tokens = await push.tokensFor(db, uids);
  /* C9: the house the notice is about, so a tap opens it */
  return push.sendPush(admin, tokens, siteId ? Object.assign({}, notice, { site: String(siteId) }) : notice, { db, uids });
}

/* Why a claim was not stamped, for the log. */
const STAMP_SKIP = {
  creator: 'invite creator may not grant this access',
  homeowner: 'homeowner already on this house, not stamped as crew',
  crewSlot: 'crew already on this house under another crew slot, not stamped',
};

/* A claim writes the house. The builder's phone is no longer the publisher. */
exports.onInviteClaim = onDocumentCreated('invites/{code}/claims/{uid}', async (event) => {
  const code = event.params.code;
  const uid = event.params.uid;
  const claim = (event.data && event.data.data && event.data.data()) || {};
  const invSnap = await db.collection('invites').doc(code).get();
  if (!invSnap.exists) return;
  const invite = invSnap.data() || {};
  invite.code = code;
  if (invite.revoked) return;
  /* N-2: one code, one person. Only the first claim on a code stamps a house. */
  const claimSnap = await db.collection('invites').doc(code).collection('claims').get();
  const claims = claimSnap.docs.map((d) => ({ id: d.id, at: d.createTime ? d.createTime.toMillis() : 0 }));
  if (!claimWins(uid, claims)) return;
  if (invite.claimed !== true) {
    try { await invSnap.ref.update({ claimed: true, claimedAt: Date.now() }); } catch (e) {}
  }
  await dropPreview(code);
  let docs = [];
  if (invite.role === 'team') {
    const owner = String(invite.createdBy || '');
    if (!owner) return;
    const q = await db.collection('sites').where('memberUids', 'array-contains', owner).get();
    docs = q.docs;
  } else {
    const siteId = String(invite.siteId || '');
    if (!siteId) return;
    const one = await db.collection('sites').doc(siteId).get();
    if (!one.exists) return;
    docs = [one];
  }
  /* #1: re-check at claim time that whoever made the code may still hand out
     this access on each house (owner, or a money builder for homeowner/crew;
     owner only for team). A house that fails is skipped and logged. */
  const allowed = docs.filter((d) => inviterOk(d.data() || {}, invite));
  if (allowed.length < docs.length) {
    console.warn(JSON.stringify({ severity: 'WARNING', message: 'onInviteClaim: invite creator may not grant this access', code, role: String(invite.role || ''), refused: docs.length - allowed.length, allowed: allowed.length }));
  }
  for (const doc of allowed) {
    /* the checks run again on the house as it is when it is written (stampClaim) */
    const out = await stampClaim(db, doc.ref, invite, uid, claim);
    if (STAMP_SKIP[out.skip]) console.warn(JSON.stringify({ severity: 'WARNING', message: 'onInviteClaim: ' + STAMP_SKIP[out.skip], code, siteId: doc.id }));
  }
});

/* Revoked or used: the code is closed, so its join-screen preview goes. */
exports.onInviteClosed = onDocumentUpdated('invites/{code}', async (event) => {
  const before = (event.data && event.data.before && event.data.before.data()) || {};
  const after = (event.data && event.data.after && event.data.after.data()) || {};
  const closed = (d) => d.revoked === true || d.claimed === true;
  if (!closed(after) || closed(before)) return;
  await dropPreview(event.params.code);
});

/* The handler lives in lib/push.js (packetReply), so its test runs it without the firebase-functions package. */
exports.onPacketReply = onDocumentWritten('packets/{token}', (event) => push.packetReply(db, admin, event));

/* #458 (the Balance Rule): the homeowner's copy of each item shared with them, without the send-back note, the history or
   how long it has been open (lib/homeownerItems.js). Dormant until settings/homeownerItems turns it on. Retried: the item
   is read as it is now, so a late or repeated event leaves the same copy. */
const homeownerItems = require('./lib/homeownerItems');
exports.homeownerItemCopy = onDocumentWritten({ document: 'sites/{siteId}/items/{itemId}', retry: true }, async (event) => {
  const { siteId, itemId } = event.params;
  const b = event.data.before.exists ? event.data.before.data() : null;
  const a = event.data.after.exists ? event.data.after.data() : null;
  try { return void await homeownerItems.onItemWrite(db, siteId, itemId, b, a); }
  catch (e) { logError('homeownerItemCopy', e, { siteId }); throw e; }
});

exports.notifyTest = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  res.json({ result: await push.testPush(db, admin, user.uid, body(req)) });
});

/* P2-6 (Release I): a deleted field note or cost entry takes its photo files
   out of Storage, gone for good. F4 (2.616.0): the app no longer deletes a note; a builder's Delete puts it in Recently
   deleted for 90 days (purgeRecentlyDeleted below removes it and its files after that). This still clears the photos of
   a note an older app deleted outright, and of a cost entry. Fires on deletes only; other collections exit
   at once. A failed file delete is logged and never blocks the user. */
const { deleteRecordFiles, describeDeleteEvent, planDelete } = require('./lib/fileCleanup');
exports.onRecordDeleted = onDocumentDeleted('sites/{siteId}/{coll}/{docId}', async (event) => {
  const bucketName = process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app';
  /* Always-on, before any early return: where it fired, what the deleted doc held, which photo ids and
     storage paths it will try, or the exact reason it will do nothing (INFO in Cloud Logging). */
  const now = Date.now();
  try { console.log(JSON.stringify(describeDeleteEvent(event, bucketName, now))); } catch (_) {}
  const coll = event.params.coll;
  if (coll !== 'items' && coll !== 'costs') return;
  /* v2 onDocumentDeleted: event.data is the deleted document's snapshot, so data() is the old doc
     ({data:{...record},updatedAt,updatedBy}); the record, and its photoId, sit under .data. */
  const doc = (event.data && event.data.data && event.data.data()) || {};
  /* F4: the nightly purge of Recently deleted already removed this note's files before it removed the note */
  if (planDelete(event.params, doc, now).earlyReturn === 'bin-purged') return;
  const bucket = admin.storage().bucket(bucketName);
  const r = await deleteRecordFiles(bucket, event.params.siteId, doc);
  /* Outcome line: every attempted path ends up in exactly one of deleted / missing / failed. */
  try { console.log(JSON.stringify(Object.assign({ severity: (r.failed.length ? 'ERROR' : (r.missing.length ? 'WARNING' : 'INFO')), message: 'onRecordDeleted result', bucket: bucketName, siteId: event.params.siteId, docId: event.params.docId }, r))); } catch (_) {}
});

/* Step 3a (2.470.0): the money history writer and the server's own money check.
   DORMANT: each trigger reads settings/paperTrail and returns at once unless it says enabled: true
   (only the console or the server writes that document; no client can). */
const paperTrail = require('./lib/paperTrail');
const _ptTs = () => admin.firestore.FieldValue.serverTimestamp();
exports.paperTrailInv = onDocumentWritten('sites/{siteId}/inv/{docId}', (event) => paperTrail.handle(db, _ptTs, 'inv', event));
/* #8 (2.513.0): retry on. The change-order check runs with the switch off too, reads the change order as it is now
   in a transaction and writes only when the stamp differs, and history lines keep event-id document ids, so a retry is a no-op. */
exports.paperTrailCo = onDocumentWritten({ document: 'sites/{siteId}/co/{docId}', retry: true }, (event) => paperTrail.handle(db, _ptTs, 'co', event));
/* #8 (2.513.0): the builder's "Re-check" for a sent change order still waiting on the check. Money builders only. */
exports.coRecheck = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  try {
    const b = body(req);
    const r = await paperTrail.recheckCo(db, _ptTs, user.uid, String(b.siteId || '').slice(0, 128), String(b.coId || '').slice(0, 128), push.moneyBuilderUids);
    if (!r.ok && r.reason === 'not-allowed') { res.status(403).json({ error: 'not-allowed' }); return; }
    res.json({ result: r });
  } catch (e) { logError('coRecheck', e); res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
});
exports.paperTrailPmts = onDocumentWritten('sites/{siteId}/pmts/{docId}', (event) => paperTrail.handle(db, _ptTs, 'pmts', event));
/* 2.483.0: real pushes for the money notices (G1-G3, G5) and for a new flag. 10/22 decision: pushes to homeowners go out
   regardless of the paper-trail switch; G5 to money builders goes regardless too; flag pushes to builders still wait for it. The app's bell shows the same notices (same keys).
   The money and selection handlers live in lib/push.js (moneyWrite, selectionWrite), so their test runs them without the firebase-functions package. */
exports.moneyPushInv = onDocumentWritten('sites/{siteId}/inv/{docId}', (event) => push.moneyWrite(db, admin, 'inv', event));
exports.moneyPushPmts = onDocumentWritten('sites/{siteId}/pmts/{docId}', (event) => push.moneyWrite(db, admin, 'pmts', event));
/* Website N1 (#636): a selection that needs the homeowner's OK or answer. With auth context, so a homeowner who takes
   their own OK back is not pushed about it. Many in a row on one house are one alert: each write waits out a quiet time
   (push.SEL_QUIET_MS), so the timeout is longer than that and one instance holds many waiting writes. */
const { onDocumentWrittenWithAuthContext } = require('firebase-functions/v2/firestore');
exports.selectionPush = onDocumentWrittenWithAuthContext({ document: 'sites/{siteId}/sel/{docId}', timeoutSeconds: 180, concurrency: 80 },
  (event) => push.selectionWrite(db, admin, event));
exports.flagPush = onDocumentCreated('sites/{siteId}/flags/{docId}', async (event) => {
  const on = await paperTrail.enabled(db);   /* 10/22: homeowners always; builders with the switch on */
  const f = event.data && event.data.data ? event.data.data() : null;
  const site = (await db.collection('sites').doc(event.params.siteId).get()).data() || {};
  const n = push.flagNotice(f, event.params.docId, push.streetOf(site, event.params.siteId));
  if (!n) return;
  const uids = push.flagRecipients(site, f && f.byUid, on);
  if (uids.length) await deliver(uids, n, event.params.siteId);
});
/* Item 4 (Peter 12/12): an in-app problem report (reports/{id}, created by a phone under firestore.rules) is pushed to the
   SitePlumb owners (OWNER_UIDS, the same people telemetryUsage serves) on the lock-screen push path. No new secret. */
exports.onReportCreated = onDocumentCreated('reports/{reportId}', async (event) => {
  const r = event.data && event.data.data ? event.data.data() : null;
  const n = push.reportNotice(r, event.params.reportId);
  const uids = ownerUids();
  if (!n) return;
  if (!uids.length) { logWarning('onReportCreated', 'OWNER_UIDS is empty, so a report was saved but nobody was pushed'); return; }
  await deliver(uids, n);
});
/* M-18 (2.479.0): each flag / resolve becomes one money-history line. Same switch. */
exports.paperTrailFlags = onDocumentWritten('sites/{siteId}/flags/{docId}', (event) => paperTrail.handleFlag(db, _ptTs, event));

/* Step 3b-1 (M-10 receipts, M-12 archive): for each money-history line the server archives a snapshot,
   emails each party the PDF with its SHA-256 fingerprint, and stamps the fingerprint on the line.
   DORMANT: needs settings/paperTrail { enabled: true, receipts: true }. Provider: Resend (RESEND_API_KEY).
   retry:true re-runs a failed line; claims on the line make a re-run send each party one email only.
   #9 (2.513.0): runs are counted on the line (rcTries) and stop after receipts.MAX_TRIES with rcStatus 'failed'; a refused
   address is not retried; a change order's line is read against its current revision (an older one is 'superseded'). */
const receipts = require('./lib/receipts');
exports.paperTrailReceipt = onDocumentCreated({ document: 'sites/{siteId}/hist/{lineId}', retry: true }, async (event) => {
  const f = await receipts.flags(db);
  if (!(f.on && f.receipts)) return;
  const key = process.env.RESEND_API_KEY || '';
  if (!key) throw new Error('paperTrail receipts are on but RESEND_API_KEY is not set');
  const bucketName = process.env.ARCHIVE_BUCKET || 'plumb-467a0-money-archive';
  const histRef = (s, l) => db.collection('sites').doc(s).collection('hist').doc(l);
  const deps = {
    db, bucket: admin.storage().bucket(bucketName), bucketName,
    from: process.env.RECEIPT_FROM || 'SitePlumb <receipts@siteplumb.com>',
    sendEmail: receipts.resendSender(key),
    /* 2.483.0: the paper-signature photo (live/sites/<house>/costs/<photoId> in the app bucket), size-checked before download */
    photo: async (siteId, photoId) => {
      const file = admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app').file('live/sites/' + siteId + '/costs/' + photoId);
      const [md] = await file.getMetadata(); if (Number(md.size) > receipts.PHOTO_MAX) return null;
      const [buf] = await file.download();
      const ext = /png/.test(md.contentType || '') ? '.png' : /heic/.test(md.contentType || '') ? '.heic' : '.jpg';
      return { buf, ext };
    },
    emailOf: async (uid) => { try { return (await admin.auth().getUser(uid)).email || ''; } catch (e) { return ''; } },
    claim: (s, l, uid) => db.runTransaction(async (tx) => {
      const snap = await tx.get(histRef(s, l)); const rc = ((snap.data() || {}).rc) || {};
      if (rc[uid]) return false;
      tx.update(histRef(s, l), { ['rc.' + uid]: Date.now() }); return true;
    }),
    release: (s, l, uid) => histRef(s, l).update({ ['rc.' + uid]: admin.firestore.FieldValue.delete() }),
    /* #9 (2.513.0): every run of a line counts; receipts.handle stops past MAX_TRIES. A line that is gone counts as past the cap. */
    attempt: (s, l) => db.runTransaction(async (tx) => {
      const snap = await tx.get(histRef(s, l)); if (!snap.exists) return receipts.MAX_TRIES + 1;
      const n = (Number((snap.data() || {}).rcTries) || 0) + 1; tx.update(histRef(s, l), { rcTries: n }); return n;
    }),
    notify: async (siteId, line) => {
      const siteSnap = await db.collection('sites').doc(siteId).get();
      /* F12 (Dec 19 2026): a money notice, so the owner and builders with Money only */
      const uids = push.moneyBuilderUids(siteSnap.data() || {}); if (!uids.length) return;
      await deliver(uids, { key: 'pcheck:' + siteId + ':' + String(line.ref) + ':' + String(line.rev), title: 'A change order needs a check', body: 'The numbers did not add up, so it has not been sent to the homeowner.' }, siteId);
    },
  };
  return receipts.handle(deps, event);
});

/* Billing PR 2 (Dec 13 2026, dormant): count each new house once, toward its company (or its creator's login), and
   in 'live' mode stamp bill = { org, open } on it. settings/billing { mode: 'off' | 'count' | 'live' }; missing = off.
   event.authId is the signed-in account that created the house. Retried on failure; billingHouses/{id} keeps a retry
   from counting twice. */
const { onDocumentCreatedWithAuthContext } = require('firebase-functions/v2/firestore');
const billing = require('./lib/billing');
exports.billingHouseStarted = onDocumentCreatedWithAuthContext({ document: 'sites/{siteId}', retry: true }, async (event) => {
  const siteId = event.params.siteId;
  try {
    return await billing.onHouseCreated(db, siteId, event.data ? event.data.data() : null, { authId: event.authId || null, identityOf: billingIdentity });
  } catch (e) { logError('billingHouseStarted', e, { siteId }); throw e; }
});

/* The app makes the company record just after the first house, so the owner's houses started before it are counted to the
   owner's login. When orgs/{orgId} is made they move to the company: the count, bill.org and bill.open, in one
   transaction. Retried; a house already moved is not moved again. */
exports.billingCompanyStarted = onDocumentCreated({ document: 'orgs/{orgId}', retry: true }, async (event) => {
  const orgId = event.params.orgId;
  try { return await billing.onCompanyCreated(db, orgId, {}); }
  catch (e) { logError('billingCompanyStarted', e, { orgId }); throw e; }
});

/* PR 2b: the creator's sign-in email and phone, read on the server only. They are kept as one-way hashes, never as text. */
async function billingIdentity(uid) {
  const u = await admin.auth().getUser(uid);
  return { email: u.email || null, emailVerified: !!u.emailVerified, phone: u.phoneNumber || null };
}

/* PR 3 (dormant until settings/billing.mode is 'live'): the app asks before it starts a house whether that house would
   be open, so the second-house sheet shows first and "Not now" adds nothing. Reads only. */
exports.billingNextHouse = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  try {
    const org = String(body(req).orgId || '').slice(0, 128) || null;
    res.json({ result: await billing.nextHouse(db, user.uid, org, { identityOf: billingIdentity }) });
  } catch (e) { logError('billingNextHouse', e); res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
});

/* PR 4 (dormant until settings/billing.mode is 'live' and the STRIPE_SECRET_KEY secret is set): the company owner opens
   Stripe's payment page and card page. With no key both answer 503, and the app shows Agency's "didn't open" sheet. */
const billingPay = require('./lib/billingPay');
const { makeStripe } = require('./lib/stripe');
function billingPayHandler(name, fn) {
  return async (req, res) => {
    if (cors(req, res)) return;
    const user = await requireUser(req, res); if (!user) return;
    const org = String(body(req).orgId || '').slice(0, 128) || null;
    try {
      const r = await fn(db, makeStripe(), user.uid, org, { identityOf: billingIdentity });
      if (r && r.error === 'stripe-not-set') return res.status(503).json({ error: 'Stripe keys are not set on the server' });
      res.json({ result: r });
    } catch (e) { logError(name, e, { orgId: org }); res.status(500).json({ error: 'stripe request failed' }); }
  };
}
exports.billingCheckout = onRequest(billingPayHandler('billingCheckout', billingPay.checkout));
exports.billingPortal = onRequest(billingPayHandler('billingPortal', billingPay.portal));

/* PR 5 (dormant until the STRIPE_WEBHOOK_SECRET secret is set): Stripe's notices set the company's plan state.
   No sign-in: Stripe calls it. The signature on the raw body is the check; with no secret it answers 503 and changes
   nothing. A failure answers 500 and Stripe sends the notice again. */
const stripeWebhook = require('./lib/stripeWebhook');
exports.billingStripeWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) return res.status(503).json({ error: 'Stripe webhook secret is not set on the server' });
  const ev = stripeWebhook.verify(req.rawBody, req.get('stripe-signature'), secret);
  if (!ev) return res.status(400).json({ error: 'bad signature' });
  try {
    const r = await stripeWebhook.handle(db, makeStripe(), ev, {});
    res.json({ received: true, result: r.handled ? r.state : r.skipped });
  } catch (e) { logError('billingStripeWebhook', e, { type: String(ev.type || '') }); res.status(500).json({ error: 'not handled' }); }
});

/* Dec 14 (test run): a company's plan state reaches its houses. When billing/{orgId} changes (the webhook's
   subscribed or ended, the first house), each house counted for the company gets bill.open again, so paying opens
   the read-only houses and a lapse closes all but the first. Retried; a rerun sets the same values. */
exports.billingReopen = onDocumentWritten({ document: 'billing/{orgId}', retry: true }, async (event) => {
  const orgId = event.params.orgId;
  const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (!billing.billChanged(before, after)) return null;
  try { return await billing.restampHouses(db, orgId, after, {}); }
  catch (e) { logError('billingReopen', e, { orgId }); throw e; }
});

/* MB3 (Dec 16): a free plan or a notice that ends on a date closes the company's houses (all but the free first one)
   the night the date passes, and Peter gets a notice-due flag 30 days before. Retried: a failed company leaves the
   last run where it was, and a rerun sets the same values. */
const { onSchedule } = require('firebase-functions/v2/scheduler');
exports.billingEndDates = onSchedule({ schedule: 'every day 03:00', timeZone: 'America/Detroit', retryCount: 3 }, async () => {
  try { return void await billing.sweepEndDates(db, {}); }
  catch (e) { logError('billingEndDates', e.cause || e, { orgIds: (e.orgIds || []).join(',').slice(0, 500) }); throw e; }
});

/* F4 (launch security audit, Dec 16; Peter 12/19): the 90-day Recently deleted bin. A builder's Delete only marks a note
   deleted (the note and its photo stay, so it can be restored). Each night this removes notes deleted 90 or more days
   ago, their photo files first. Retried: a rerun removes only what is still there. */
const binPurge = require('./lib/binPurge');
exports.purgeRecentlyDeleted = onSchedule({ schedule: 'every day 03:30', timeZone: 'America/Detroit', retryCount: 3 }, async () => {
  const bucketName = process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app';
  try {
    const r = await binPurge.purgeBin(db, admin.storage().bucket(bucketName), Date.now());
    console.log(JSON.stringify(Object.assign({ severity: 'INFO', message: 'purgeRecentlyDeleted' }, r)));
  } catch (e) { logError('purgeRecentlyDeleted', e, { siteIds: (e.siteIds || []).join(',').slice(0, 500) }); throw e; }
});

/* F5 (launch audit; Peter, Dec 19 2026): a house kept read-only after its builder closed their account. Once a day the
   server emails the builder (PDF and JSON backup links) and each homeowner (their own copy in the app) 30 and 7 days
   before the end, never crews, each once; on the 90th day it erases the house, its records and its files. The dormant
   money archive keeps its copy first. Retried: claims stop a second email, and a purged house is simply gone. */
const houseRetire = require('./lib/houseRetire');
const FN_BASE = () => process.env.FUNCTIONS_BASE || ('https://us-central1-' + (process.env.GCLOUD_PROJECT || 'plumb-467a0') + '.cloudfunctions.net');
exports.houseRetireSweep = onSchedule({ schedule: 'every day 04:00', timeZone: 'America/Detroit', retryCount: 3, timeoutSeconds: 540 }, async () => {
  const key = process.env.RESEND_API_KEY || '';
  if (!key) logError('houseRetireSweep', new Error('RESEND_API_KEY is not set: reminder emails cannot go'));
  const archiveBucket = admin.storage().bucket(process.env.ARCHIVE_BUCKET || 'plumb-467a0-money-archive');
  const deps = {
    bucket: admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app'),
    archive: async (doc) => { if (await archiveSite.flagOn(db)) await archiveSite.archiveSite(db, archiveBucket, doc, { reason: 'purge' }); },
    from: process.env.RECEIPT_FROM || 'SitePlumb <receipts@siteplumb.com>',
    sendEmail: key ? receipts.resendSender(key) : null,
    emailOf: async (uid) => { try { return (await admin.auth().getUser(uid)).email || ''; } catch (e) { return ''; } },
    exportUrl: FN_BASE() + '/houseExport',
    appUrl: process.env.BILLING_APP_URL || 'https://siteplumb.com/app/',
    log: (entry) => console.error(JSON.stringify(Object.assign({ severity: 'ERROR', message: 'houseRetireSweep: house failed' }, entry))),
  };
  try {
    const r = await houseRetire.sweepRetired(db, deps, Date.now());
    console.log(JSON.stringify({ severity: 'INFO', message: 'houseRetireSweep', purged: r.purged.length, reminded: r.reminded.length }));
  } catch (e) { logError('houseRetireSweep', e, { failed: ((e.out || {}).failed || []).join(',').slice(0, 500) }); throw e; }
});
/* The builder's emailed link (GET ?t=<key>&f=pdf|json): no sign-in, because the account is gone. The key is random,
   kept only as a hash, and dead after the purge. A wrong or old key gets the same plain page. */
exports.houseExport = onRequest({ timeoutSeconds: 120 }, async (req, res) => {
  /* POST {siteId}, signed in: the builder's own JSON backup from the app, before they close the account */
  if (req.method === 'POST' || req.method === 'OPTIONS') {
    if (cors(req, res)) return;
    const user = await requireUser(req, res); if (!user) return;
    try {
      const siteId = String(body(req).siteId || '').slice(0, 128);
      const s = siteId ? await db.collection('sites').doc(siteId).get() : null;
      if (!s || !s.exists || !houseRetire.mayExport(s.data(), user.uid)) { res.status(403).json({ error: 'not-allowed' }); return; }
      const x = await houseRetire.buildExport(db, admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app'), siteId, {});
      res.json({ result: { ok: true, name: x.name, json: x.json } });
    } catch (e) { logError('houseExport', e); res.status(500).json({ error: 'export-failed' }); }
    return;
  }
  if (req.method !== 'GET') { res.status(405).send(''); return; }
  res.set('Cache-Control', 'no-store'); res.set('Referrer-Policy', 'no-referrer'); res.set('X-Content-Type-Options', 'nosniff');
  try {
    const bucket = admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app');
    const x = await houseRetire.exportByToken(db, bucket, String(req.query.t || ''), Date.now());
    if (!x) { res.status(404).set('Content-Type', 'text/plain; charset=utf-8').send('This download link is no longer available.'); return; }
    const base = String(x.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'house';
    if (String(req.query.f || 'pdf') === 'json') {
      res.set('Content-Disposition', 'attachment; filename="' + base + '-backup.json"').set('Content-Type', 'application/json; charset=utf-8').send(x.json);
    } else {
      res.set('Content-Disposition', 'attachment; filename="' + base + '-record.pdf"').set('Content-Type', 'application/pdf').send(x.pdf);
    }
  } catch (e) { logError('houseExport', e); res.status(500).set('Content-Type', 'text/plain; charset=utf-8').send('Something went wrong. Try again later.'); }
});

/* PR 4: deleteAccount's plan hook. The companies this person owns; their plans end before the account goes. */
function billingPlansFor() {
  const owned = async (uid) => (await db.collection('orgs').where('owner', '==', uid).get()).docs.map((d) => d.id);
  return {
    preview: async (uid) => billingPay.planOwned(db, await owned(uid)),
    cancel: async (uid) => billingPay.cancelPlans(db, makeStripe(), await owned(uid)),
  };
}

/* PR 2b (dormant with settings/billing.mode off): a homeowner joining a house is checked against other companies' free houses.
   No retry: a missed check only misses a review flag, and flag ids are fixed so a rerun adds nothing. */
exports.billingMembersChanged = onDocumentUpdated('sites/{siteId}', async (event) => {
  const siteId = event.params.siteId;
  try {
    return await billing.onMembersChanged(db, siteId, event.data.before.data() || null, event.data.after.data() || null, {});
  } catch (e) { logError('billingMembersChanged', e, { siteId }); }
});

/* Step 3b-2 (dormant, same flags): M-11 deleteSite is a client tombstone; the first tombstone of a house with sent money
   writes the archive snapshot and a 7-year retention mark. M-9 "opened": the homeowner's app calls this once per version. */
exports.paperTrailSiteTombstone = onDocumentUpdated('sites/{siteId}', async (event) => {
  const b = event.data.before.data() || null, a = event.data.after.data() || null;
  if (!(a && a.meta && a.meta.deleted) || (b && b.meta && b.meta.deleted)) return;
  return archiveSite.onSiteTombstone(db, admin.storage().bucket(process.env.ARCHIVE_BUCKET || 'plumb-467a0-money-archive'), b, a, event.params.siteId, event.data.after.ref);
});
/* F9 (launch audit, Dec 16): a deleted house closes every crew link it has, whoever made it. The app's own close is the
   fast path, but it misses a link made or deleted without a signal, so the server closes them all. Idempotent and retried;
   an everyday house save returns before any read. A link made later for a gone house closes as it lands. */
const packetRetire = require('./lib/packetRetire');
exports.closeLinksOnHouseDelete = onDocumentWritten({ document: 'sites/{siteId}', retry: true }, async (event) => {
  const siteId = event.params.siteId;
  const b = event.data.before.exists ? event.data.before.data() : null;
  const a = event.data.after.exists ? event.data.after.data() : null;
  try {
    const r = await packetRetire.onHouseWrite(db, siteId, b, a, Date.now());
    if (r) console.log(JSON.stringify({ severity: 'INFO', message: 'closeLinksOnHouseDelete', siteId, closed: r.closed, already: r.already }));
  } catch (e) { logError('closeLinksOnHouseDelete', e, { siteId }); throw e; }
});
/* Peter, 12/25/2026: someone taken off a house (by the owner, or by deleting their account) has the crew links they made for
   it closed. Idempotent and retried; a save that takes nobody off returns before any read. */
exports.closeLinksOnMemberRemoved = onDocumentUpdated({ document: 'sites/{siteId}', retry: true }, async (event) => {
  const siteId = event.params.siteId;
  try {
    const r = await packetRetire.onMembersRemoved(db, siteId, event.data.before.data() || null, event.data.after.data() || null, Date.now(), Date.parse(event.time) || 0);
    if (r) console.log(JSON.stringify({ severity: 'INFO', message: 'closeLinksOnMemberRemoved', siteId, closed: r.closed, already: r.already }));
  } catch (e) { logError('closeLinksOnMemberRemoved', e, { siteId }); throw e; }
});
/* Jan 2 2027: a booking that is removed, has its link turned off or goes to another crew has its crew links closed.
   Idempotent and retried; an everyday booking save returns before any read. */
exports.closeLinksOnBookingEnd = onDocumentWritten({ document: 'sites/{siteId}/bk/{bookingId}', retry: true }, async (event) => {
  const { siteId, bookingId } = event.params;
  const rec = (s) => (s.exists ? (s.data() || {}).data || {} : null);
  try {
    const r = await packetRetire.onBookingWrite(db, siteId, bookingId, rec(event.data.before), rec(event.data.after), Date.now(), Date.parse(event.time) || 0);
    if (r) console.log(JSON.stringify({ severity: 'INFO', message: 'closeLinksOnBookingEnd', siteId, closed: r.closed, already: r.already }));
  } catch (e) { logError('closeLinksOnBookingEnd', e, { siteId }); throw e; }
});
/* Someone taken off their last house comes off the company record (orgs/{orgId}.members) at once, with no phone involved. The
   second trigger settles what the owner's phone saves there, so an old copy of a house puts nobody back. Idempotent and
   retried; an everyday house or setup save returns before any read. */
const orgMembers = require('./lib/orgMembers');
exports.companyMembersOnHouse = onDocumentWritten({ document: 'sites/{siteId}', retry: true }, async (event) => {
  const siteId = event.params.siteId;
  const b = event.data.before.exists ? event.data.before.data() : null;
  const a = event.data.after.exists ? event.data.after.data() : null;
  try {
    const r = await orgMembers.onHouseWrite(db, b, a);
    if (r) console.log(JSON.stringify({ severity: 'INFO', message: 'companyMembersOnHouse', siteId, companies: r }));
  } catch (e) { logError('companyMembersOnHouse', e, { siteId }); throw e; }
});
exports.companyMembersOnRecord = onDocumentWritten({ document: 'orgs/{orgId}', retry: true }, async (event) => {
  const orgId = event.params.orgId;
  const b = event.data.before.exists ? event.data.before.data() : null;
  const a = event.data.after.exists ? event.data.after.data() : null;
  try {
    const r = await orgMembers.onRecordWrite(db, orgId, b, a);
    if (r) console.log(JSON.stringify({ severity: 'INFO', message: 'companyMembersOnRecord', orgId, added: r.added, removed: r.removed }));
  } catch (e) { logError('companyMembersOnRecord', e, { orgId }); throw e; }
});
exports.closeLinkOnDeletedHouse = onDocumentCreated({ document: 'packets/{token}', retry: true }, async (event) => {
  const p = (event.data && event.data.data()) || {};
  const siteId = String(p.siteId || '');
  try {
    const r = await packetRetire.onPacketCreated(db, event.data.ref, p, Date.now());
    if (r === 'closed') console.log(JSON.stringify({ severity: 'INFO', message: 'closeLinkOnDeletedHouse', siteId }));
  } catch (e) { logError('closeLinkOnDeletedHouse', e, { siteId }); throw e; }
});
/* The homeowner's look-only link (Peter, 12/29/2026; lib/homeownerLink.js): one per house, off until a builder who may invite
   the homeowner turns it on. Nothing in the app shows it yet.
   homeownerLinkSet: signed in. {siteId, action: 'text' | 'new' | 'off' | 'status'}. */
const homeownerLink = require('./lib/homeownerLink');
exports.homeownerLinkSet = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  res.set('Cache-Control', 'no-store');
  try { res.json({ result: await homeownerLink.setLink(db, user, body(req).siteId, body(req).action, Date.now()) }); }
  catch (e) { logError('homeownerLinkSet', e); res.status(500).json({ error: 'not saved' }); }
});
/* No sign-in: the link is the permission. It comes in the body, so no request log holds it. Every link that does not open gets
   the same answer, whatever the reason. */
exports.homeownerLinkOpen = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  res.set('Cache-Control', 'no-store');
  try {
    const page = await homeownerLink.open(db, body(req).t, Date.now(), FN_BASE() + '/homeownerLinkPhoto');
    res.json({ result: page ? Object.assign({ ok: true }, page) : { ok: false } });
  } catch (e) { logError('homeownerLinkOpen', e); res.status(500).json({ error: 'not opened' }); }
});
/* One photo from the page above. The address is signed, ends by itself and ends with the link. */
exports.homeownerLinkPhoto = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  try { await homeownerLink.servePhoto(db, admin.storage().bucket(process.env.PLUMB_BUCKET || 'plumb-467a0.firebasestorage.app'), req, res, Date.now()); }
  catch (e) { logError('homeownerLinkPhoto', e); if (res.headersSent) res.destroy(); else res.status(500).send(''); }
});
exports.moneyOpened = onRequest(async (req, res) => {
  if (cors(req, res)) return;
  const user = await requireUser(req, res); if (!user) return;
  try {
    const b = body(req);
    const r = await archiveSite.recordOpened(db, () => admin.firestore.FieldValue.serverTimestamp(), { uid: user.uid, siteId: String(b.siteId || ''), coll: String(b.coll || ''), docId: String(b.docId || '') });
    res.json({ result: r });
  } catch (e) { logError('moneyOpened', e); res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
});
