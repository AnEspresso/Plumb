#!/usr/bin/env node
/* Login report (read only), for the "Login report (read only)" workflow.

   Why: before the January pilot Peter wants to find the old family logins and
   see which houses and companies each one can still open. This repo's Actions
   logs are public, so a plain read would put account ids, names and emails in
   a log anyone can open.

   How it stays private:
   - The log prints counts only: how many logins, how many houses, and how many
     logins open 0, 1, 2... houses. No id, name, email, phone or address.
   - The full list is encrypted with a public key passed in as PUBKEY (base64 of
     an RSA public key PEM). Only whoever holds the matching private key can
     read the artifact. With no usable key, nothing is written.
   - Error lines never echo a response body.

   It only reads: GET requests to the Firestore REST API (users, sites, orgs)
   and, if the read-only account is allowed, one GET to the Firebase Auth
   account list for sign-in dates. Nothing is written to Firestore or Auth.

   Needs TOKEN (read access token), PUBKEY, OUT (file path for the encrypted
   report). Exit 0 = report written, 1 = bad key, 2 = a Firestore read failed. */
'use strict';

const fs = require('fs');

const PROJECT = 'plumb-467a0';
const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/';
const AUTH_LIST = 'https://identitytoolkit.googleapis.com/v1/projects/' + PROJECT + '/accounts:batchGet?maxResults=1000';
const PAGE = 300;
const MAX_PAGES = 50;

/* Firestore REST value -> plain JS value. */
function val(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return ((v.arrayValue && v.arrayValue.values) || []).map(val);
  if ('mapValue' in v) return plain(v.mapValue && v.mapValue.fields);
  return null;
}
function plain(fields) {
  const o = {};
  Object.keys(fields || {}).forEach(function (k) { o[k] = val(fields[k]); });
  return o;
}
function idOf(name) { const s = String(name || ''); return s.slice(s.lastIndexOf('/') + 1); }
function str(x) { return typeof x === 'string' ? x : ''; }
function when(x) {
  if (typeof x === 'number' && x > 0) return new Date(x).toISOString().slice(0, 10);
  if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x)) return x.slice(0, 10);
  if (typeof x === 'string' && /^\d{12,14}$/.test(x)) return new Date(Number(x)).toISOString().slice(0, 10);
  return '';
}

/* A house's label: the first name-like text field on the doc or in its meta. */
const LABEL_KEYS = ['name', 'address', 'addr', 'street', 'title', 'label', 'lot'];
function houseLabel(d) {
  const m = (d.meta && typeof d.meta === 'object') ? d.meta : {};
  for (const src of [m, d, (d.data && typeof d.data === 'object') ? d.data : {}])
    for (const k of LABEL_KEYS) if (str(src[k]).trim()) return str(src[k]).trim();
  return '';
}

/* Companies whose owner looks wrong (second full simulation P0-1, 12/24/2026): before 2.708.2 an invited teammate's phone
   could make the company record with itself as the owner, and the builder could then never subscribe. The house says who its
   owner is, as in the rules' isOwner(): a builder with no entry there, or one marked owner.
     wrong-owner  the company has houses, and its owner is only a teammate on all of them (shouldBe: who owns those houses)
     no-owner     a record from before owners were recorded
     stray        no house names it, and its owner is a teammate on another company's house (started by mistake, never used) */
function companyChecks(sites, orgs) {
  const H = (sites || []).map(function (s) {
    const d = s.data || {}; const meta = (d.meta && typeof d.meta === 'object') ? d.meta : {};
    const m = (d.members && typeof d.members === 'object') ? d.members : {}; const info = (meta.memberInfo && typeof meta.memberInfo === 'object') ? meta.memberInfo : {};
    const builders = Object.keys(m).filter(function (u) { return m[u] === 'builder'; });
    return { id: s.id, company: str(meta.org), deleted: !!meta.deleted, builders: builders,
      owners: builders.filter(function (u) { const i = info[u]; return !i || i.rpRole === 'owner' || i.owner === true; }) };
  }).filter(function (h) { return !h.deleted; });
  const out = [];
  (orgs || []).forEach(function (o) {
    const owner = str((o.data || {}).owner); const mine = H.filter(function (h) { return h.company === o.id; });
    const should = Array.from(new Set([].concat.apply([], mine.map(function (h) { return h.owners; }))));
    let why = '';
    if (!owner) why = 'no-owner';
    else if (mine.length && should.length && should.indexOf(owner) < 0) why = 'wrong-owner';
    else if (!mine.length && H.some(function (h) { return h.builders.indexOf(owner) >= 0 && h.owners.indexOf(owner) < 0; })) why = 'stray';
    if (why) out.push({ company: o.id, why: why, owner: owner, shouldBe: should, houses: mine.map(function (h) { return h.id; }) });
  });
  return out;
}

/* Build the report from plain docs: [{id, data}] for users, sites and orgs, plus
   an optional Auth list [{localId, email, phoneNumber, displayName, createdAt, lastLoginAt, providerUserInfo}]. */
function build(users, sites, orgs, auth) {
  const L = {};
  function login(uid) {
    if (!L[uid]) L[uid] = { uid: uid, name: '', email: '', phone: '', provider: '', created: '', lastSignIn: '',
      profile: false, inAuth: false, houses: [], companies: [], namesSeenOnHouses: [] };
    return L[uid];
  }
  (users || []).forEach(function (u) {
    const x = login(u.id); const d = u.data || {};
    x.profile = true; x.name = str(d.name); x.email = str(d.email); x.provider = str(d.provider);
    x.created = when(d.createdAt);
  });
  (auth || []).forEach(function (a) {
    const x = login(str(a.localId)); x.inAuth = true;
    x.email = x.email || str(a.email); x.phone = str(a.phoneNumber); x.name = x.name || str(a.displayName);
    x.created = when(a.createdAt) || x.created; x.lastSignIn = when(a.lastLoginAt);
    if (!x.provider) x.provider = ((a.providerUserInfo || []).map(function (p) { return str(p.providerId); }).join(',')) || (x.phone ? 'phone' : '');
  });
  const houses = (sites || []).map(function (s) {
    const d = s.data || {}; const meta = (d.meta && typeof d.meta === 'object') ? d.meta : {};
    const members = (d.members && typeof d.members === 'object') ? d.members : {};
    const uids = Array.isArray(d.memberUids) ? d.memberUids.map(String) : [];
    const info = (meta.memberInfo && typeof meta.memberInfo === 'object') ? meta.memberInfo : {};
    const h = { id: s.id, label: houseLabel(d), mode: str(d.mode), deleted: !!meta.deleted, company: str(meta.org),
      people: 0 };
    const all = new Set(Object.keys(members).concat(uids));
    h.people = all.size;
    all.forEach(function (uid) {
      const x = login(uid);
      const mi = (info[uid] && typeof info[uid] === 'object') ? info[uid] : {};
      x.houses.push({ house: s.id, label: h.label, role: str(members[uid]) || '(listed, no role)',
        canOpen: uids.indexOf(uid) >= 0, mode: h.mode, deleted: h.deleted, owner: mi.rpRole === 'owner' || mi.owner === true });
      if (str(mi.name) && x.namesSeenOnHouses.indexOf(str(mi.name)) < 0) x.namesSeenOnHouses.push(str(mi.name));
    });
    return h;
  });
  (orgs || []).forEach(function (o) {
    const d = o.data || {}; const members = (d.members && typeof d.members === 'object') ? d.members : {};
    Object.keys(members).forEach(function (uid) {
      login(uid).companies.push({ company: o.id, name: str(d.name) || str((d.prefs || {}).name), role: str(members[uid]),
        owner: str(d.owner) === uid });
    });
  });
  const logins = Object.keys(L).map(function (k) { return L[k]; })
    .sort(function (a, b) { return (a.created || '9').localeCompare(b.created || '9') || a.uid.localeCompare(b.uid); });
  return { logins: logins, houses: houses, companies: (orgs || []).length, companyChecks: companyChecks(sites, orgs) };
}

/* Counts only. This is the only thing that reaches the public log. */
function summary(report, authStatus) {
  const r = report;
  const hist = {};
  const checks = function (why) { return r.companyChecks.filter(function (c) { return c.why === why; }).length; };
  r.logins.forEach(function (x) {
    const n = x.houses.filter(function (h) { return h.canOpen && !h.deleted; }).length;
    const k = n >= 5 ? '5+' : String(n); hist[k] = (hist[k] || 0) + 1;
  });
  const lines = [
    'Logins found: ' + r.logins.length,
    '  with a profile record: ' + r.logins.filter(function (x) { return x.profile; }).length,
    '  in the sign-in list: ' + (authStatus === 'ok' ? r.logins.filter(function (x) { return x.inAuth; }).length : 'not read (' + authStatus + ')'),
    'Houses: ' + r.houses.length + ' (deleted: ' + r.houses.filter(function (h) { return h.deleted; }).length + ')',
    'Companies: ' + r.companies,
    '  with a teammate as the owner: ' + checks('wrong-owner') + ', with no owner: ' + checks('no-owner') + ', started by a teammate and unused: ' + checks('stray'),
    'Logins by how many open houses they can reach:'
  ];
  ['0', '1', '2', '3', '4', '5+'].forEach(function (k) { if (hist[k]) lines.push('  ' + k + ': ' + hist[k]); });
  return lines.join('\n');
}

/* Encryption lives in scripts/lib/seal.js (no network there). */
const { readKey, seal } = require('./lib/seal.js');

async function get(url) {
  const r = await fetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + process.env.TOKEN, 'x-goog-user-project': PROJECT } });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
async function listAll(coll) {
  const out = []; let tok = ''; let pages = 0;
  do {
    const d = await get(BASE + coll + '?pageSize=' + PAGE + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''));
    ((d && d.documents) || []).forEach(function (doc) { out.push({ id: idOf(doc.name), data: plain(doc.fields) }); });
    tok = (d && d.nextPageToken) || ''; pages++;
  } while (tok && pages < MAX_PAGES);
  return out;
}

if (require.main === module) (async () => {
  let key;
  try { key = readKey(process.env.PUBKEY); } catch (e) { console.error('No usable public key. Nothing was read or written.'); process.exit(1); }
  if (!process.env.TOKEN || !process.env.OUT) { console.error('Missing TOKEN or OUT.'); process.exit(2); }
  let users, sites, orgs;
  try { users = await listAll('users'); sites = await listAll('sites'); orgs = await listAll('orgs'); }
  catch (e) { console.error('A Firestore read failed (' + (e.status || 'network') + ').'); process.exit(2); }
  let auth = []; let authStatus = 'ok';
  try { const a = await get(AUTH_LIST); auth = (a && a.users) || []; }
  catch (e) { authStatus = 'HTTP ' + (e.status || 'network'); }
  const report = build(users, sites, orgs, auth);
  report.read = new Date().toISOString(); report.authStatus = authStatus;
  fs.writeFileSync(process.env.OUT, seal(report, key));
  console.log(summary(report, authStatus));
  console.log('Encrypted report written. Only the private key holder can open it.');
})();

module.exports = { val, plain, build, companyChecks, summary, readKey, seal, houseLabel };
