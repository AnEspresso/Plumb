'use strict';

/* Pure membership stamp. The invite is the authority.
   A client or crew claim never becomes a builder.
   A team claim never turns a homeowner or crew into a builder on that house. */

/* #1 (pre-launch review): the invite is the authority only when the person
   who made it may hand out that access. Same owner model as the rules'
   isOwner(): a builder on the house with no roster entry, or one marked owner.
   A money builder passes the rules' moneyOk() gates. Members may be strings
   ('builder') or a legacy {role} object. */
function roleOn(site, uid) {
  const m = ((site || {}).members || {})[String(uid || '')];
  if (m == null) return '';
  return String(typeof m === 'string' ? m : (m.role || '')).toLowerCase();
}
function infoOn(site, uid) {
  const mi = (((site || {}).meta || {}).memberInfo) || {};
  return Object.prototype.hasOwnProperty.call(mi, String(uid || '')) ? (mi[uid] || {}) : null;
}
function isOwnerOn(site, uid) {
  if (!uid || roleOn(site, uid) !== 'builder') return false;
  const info = infoOn(site, uid);
  return !info || info.rpRole === 'owner' || info.owner === true;
}
function isMoneyBuilderOn(site, uid) {
  if (!uid || roleOn(site, uid) !== 'builder') return false;
  if (isOwnerOn(site, uid)) return true;
  const g = (infoOn(site, uid) || {}).gates || {};
  return g.moneyJob === true || g.moneyJob === 1 || g.moneyCo === true || g.moneyCo === 1;
}
/* May the invite's creator still hand out this access on this house, right now?
   Homeowner or crew: the owner or a money builder of the house. Team: only the
   owner (a team claim reaches every house its creator owns, nothing more). */
function inviterOk(site, invite) {
  invite = invite || {};
  const by = String(invite.createdBy || '');
  if (!by) return false;
  if (invite.role === 'team') return isOwnerOn(site, by);
  if (invite.role === 'client' || invite.role === 'sub') return isMoneyBuilderOn(site, by);
  return false;
}

/* 2.515.0: a uid already the homeowner (client) on this house must not be
   stamped as crew. Members may be a role string or a legacy {role} object,
   and may live on the house or on meta. */
function isHomeownerOn(site, uid) {
  uid = String(uid || '');
  if (!uid) return false;
  const members = (site || {}).members || ((site || {}).meta || {}).members || {};
  const cur = members[uid];
  return String(typeof cur === 'string' ? cur : ((cur && cur.role) || '')).toLowerCase() === 'client';
}

/* One login is one crew on a house (Beaumont, 2.509.0): a crew already on the
   house who redeems another crew's code must not take over that crew's slot
   and name. A crew slot is the roster row (invite.subId); old stamps carry no
   subId, so the house's own invite list says which slot the uid joined, and an
   old code with no subId falls back to the roster name on the invite. A code
   for the same slot (a new phone, a re-sent code) still goes through, and so
   does a crew with no slot on record (the roster-name heal below). */
function crewSlotClash(site, uid, invite) {
  site = site || {};
  invite = invite || {};
  uid = String(uid || '');
  if (!uid || invite.role !== 'sub') return false;
  const meta = site.meta || {};
  const members = site.members || meta.members || {};
  const cur = members[uid];
  if (String(typeof cur === 'string' ? cur : ((cur && cur.role) || '')).toLowerCase() !== 'sub') return false;
  const want = String(invite.subId || '');
  const nm = String(invite.name || '');
  const same = (subId, name) => (want && subId) ? String(subId) === want : ((nm && name) ? String(name) === nm : null);
  const info = (meta.memberInfo || {})[uid] || {};
  if (info.subId && want) return String(info.subId) !== want;
  let clash = false;
  for (const i of (Array.isArray(meta.invites) ? meta.invites : [])) {
    if (!i || i.uid !== uid || i.code === invite.code) continue;
    const s = same(i.subId, i.name);
    if (s === true) return false;
    if (s === false) clash = true;
  }
  return clash;
}

function applyClaimToSite(site, invite, uid, claim) {
  site = site || {};
  invite = invite || {};
  claim = claim || {};
  uid = String(uid || '');
  if (!uid || invite.revoked) return null;
  const role = invite.role === 'client' ? 'client'
    : (invite.role === 'team' ? 'builder'
      : (invite.role === 'sub' ? 'sub' : ''));
  if (!role) return null;
  if (role !== 'builder' && !invite.siteId) return null;
  const meta = Object.assign({}, site.meta || {});
  const members = Object.assign({}, site.members || meta.members || {});
  const info = Object.assign({}, meta.memberInfo || {});
  const cur = members[uid];
  if (role === 'builder' && (cur === 'client' || cur === 'sub')) return null;
  if (cur === 'builder' && role !== 'builder') return null;
  if (role === 'sub' && isHomeownerOn(site, uid)) return null;
  if (role === 'sub' && crewSlotClash(site, uid, invite)) return null;
  members[uid] = role;
  const prev = info[uid] || {};
  /* A crew is booked under the roster name on the invite, and the rule
     crewOwnBk() matches booking.subName against this stamped name. Take the
     roster name first for a crew, or a crew who typed their own name (or an
     email) at signup sees an empty schedule. Homeowner and team keep what they
     typed: they are not matched against bookings. */
  const rosterFirst = role === 'sub';
  const name = rosterFirst
    ? (invite.name || claim.name || prev.name)
    : (claim.name || invite.name || prev.name);
  info[uid] = Object.assign({}, prev, {
    name: String(name || '').slice(0, 80),
    trade: String(invite.trade || prev.trade || ''),
  });
  /* 2.581.0 (Peter 12/9, Priority 1): no member's email on the house record. Every crew and homeowner reads the house
     record, and the app does not need it there: a member's own email comes from their sign-in (Firebase Auth). The stamp
     writes none, for this person or anyone else on the house. An email already on the server stays until the one-time
     strip (.github/workflows/strip-member-emails.yml): a merge never deletes a key. */
  Object.keys(info).forEach(function (u) {
    if (info[u] && typeof info[u] === 'object' && 'email' in info[u]) { info[u] = Object.assign({}, info[u]); delete info[u].email; }
  });
  if (role === 'sub' && invite.subId) info[uid].subId = String(invite.subId);
  /* An owner may hand out a role and money gates; nobody else may. */
  if (isOwnerOn(site, invite.createdBy)) {
    if (invite.rpRole) info[uid].rpRole = invite.rpRole;
    if (invite.gates) info[uid].gates = invite.gates;
  }
  const invites = Array.isArray(meta.invites) ? meta.invites.map(function (i) {
    if (!i || i.code !== invite.code) return i;
    return Object.assign({}, i, { status: 'joined', uid: uid });
  }) : meta.invites;
  meta.members = members;
  meta.memberInfo = info;
  if (invites) meta.invites = invites;
  return { members: members, memberUids: Object.keys(members), meta: meta };
}

/* N-2 (Release D): one code, one person. The rules let only the first person
   claim a code, and the server holds the same line on its own: of every claim
   on a code, only the earliest (server create time, then uid) may stamp a
   house. A claim that is not in the list, or loses, is ignored. */
function claimWins(uid, claims) {
  uid = String(uid || '');
  if (!uid) return false;
  const list = (claims || []).filter(function (c) { return c && c.id; }).slice();
  if (!list.some(function (c) { return String(c.id) === uid; })) return false;
  list.sort(function (a, b) {
    return ((Number(a.at) || 0) - (Number(b.at) || 0)) || String(a.id).localeCompare(String(b.id));
  });
  return String(list[0].id) === uid;
}

const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/* What the stamp writes, as a merge: this person's own entries, the list of people and who saved. Never the rest of the
   house, which may have changed since it was read. The save is marked as the server's (updatedBy 'server', no account):
   a phone skips a save marked as its own, so a stamp that kept the last saver's mark was not seen by that phone.
   A house with no map of people in one of the two places gets the whole map there. The list keeps its order. */
function claimWrite(site, uid, patch, now) {
  site = site || {};
  const meta = site.meta || {};
  const role = patch.members[uid];
  const mine = (cur) => (isMap(cur) ? { [uid]: role } : patch.members);
  const list = (Array.isArray(site.memberUids) ? site.memberUids : []).filter((u) => patch.memberUids.includes(u));
  return {
    updatedAt: now, updatedBy: 'server', updatedByUid: '',
    members: mine(site.members),
    memberUids: list.concat(patch.memberUids.filter((u) => !list.includes(u))),
    meta: { members: mine(meta.members), memberInfo: { [uid]: patch.meta.memberInfo[uid] } },
  };
}

/* Put one person on one house, in a transaction: the house is read, who may join is decided on that copy, and only then is
   it written. If the house changes in between, Firestore runs this again on the new copy.
   Answers { stamped: true }, or { skip } with why nothing was written. */
async function stampClaim(db, ref, invite, uid, claim) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { skip: 'gone' };
    const site = snap.data() || {};
    if (!inviterOk(site, invite)) return { skip: 'creator' };
    if (invite.role === 'sub' && isHomeownerOn(site, uid)) return { skip: 'homeowner' };
    if (crewSlotClash(site, uid, invite)) return { skip: 'crewSlot' };
    const patch = applyClaimToSite(site, invite, uid, claim);
    if (!patch) return { skip: 'role' };
    tx.set(ref, claimWrite(site, uid, patch, Date.now()), { merge: true });
    return { stamped: true };
  });
}

module.exports = { applyClaimToSite, stampClaim, crewSlotClash, claimWins, inviterOk, isOwnerOn, isMoneyBuilderOn, isHomeownerOn };
