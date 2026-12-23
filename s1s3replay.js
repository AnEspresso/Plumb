/* s1s3replay.js — 2.575.0 (break-it run 3, S1 and S3) app proof against the Firestore emulator.
 *
 * Boots a REAL app build (app/plumb.html, or an older one with APP_INDEX) in jsdom and runs its own code against the
 * emulator with a rules file (RULES_FILE). The harness (adapt/phone) is f1replay.js's, with batch() added.
 * Run it three ways (RESULTS-2.575.0-SECURITY-HIGH.md):
 *   old rules (main's firestore.rules, what is live) + this app     -> every write accepted
 *   new rules (this branch)                    + this app           -> every write accepted
 *   new rules                                  + the 2.574.0 app    -> a crew's and a homeowner's NEW note refused
 *                                                                     (no byUid) until the phone updates; the rest accepted
 * What it drives, on one house with a builder (owner), a teammate, a crew and a homeowner the server stamped:
 *   builder: open and sync (ensureMembership, ensureTeam, Sync), a teammate added (ensureTeam), the crew removed
 *            (removeSub) and a teammate added in the same push, the homeowner removed (removeHomeownerMember), the
 *            teammate removed (removeTeamMember), a crew invite claimed (approveClaim) before and after the server stamp;
 *   invite claim: the joiner's own batch (redeemInvite's: claimed flip + claim doc), then the server stamp (Admin);
 *   crew: a New entry note, an edit of it, a daily log, an edit of its own older note (no byUid);
 *   homeowner: a concern, an edit of it, an edit of their own older note;
 *   builder: reads every note back (byUid kept) with nothing refused.
 *
 * RUN (repo root; JDK as in EMULATOR.md):
 *   RULES_FILE=<rules> RULES_LABEL=old|new [APP_INDEX=<index.html>] npx firebase emulators:exec --only firestore \
 *     --project demo-plumb-rules 'node s1s3replay.js'
 * Exit 0 = every expectation for that combination held. Evidence: $S1S3_PROOF_DIR (default ./s1s3-proof).
 */
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const firebase = require('firebase/compat/app');
require('firebase/compat/firestore');
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch (e) { ({ JSDOM } = require(path.join(__dirname, 'app/node_modules/jsdom'))); }
const { applyClaimToSite } = require('./functions/lib/claimStamp.js');

const RULES = process.env.RULES_FILE || 'firestore.rules';
const NEWRULES = (process.env.RULES_LABEL || 'new') === 'new';
const APP = process.env.APP_INDEX || path.join(__dirname, 'app/plumb.html');
const SRC = require('./app/appfile.js').pageSource(APP).replace('</body>', '<script>window.$eval=c=>eval(c);</script></body>');
const APPV = String((SRC.match(/PLUMB_VERSION='([^' ]*)/) || [])[1] || '?');
const OLDAPP = !/function ownRecStamp\(/.test(SRC);   /* an app from before 2.575.0 */
const NUM4 = /function noteNewId\(/.test(SRC);         /* 2.576.0: one note numberer; a crew or homeowner phone never writes the house record for a note */
const OUT = process.env.S1S3_PROOF_DIR || path.join(__dirname, 's1s3-proof');
fs.mkdirSync(OUT, { recursive: true });
const LOG = [];
const log = (...a) => { const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); LOG.push(s); console.log(s); };
const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 500) : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

const U = { builder: 'uid-dean-owner', mate: 'uid-pat-teammate', mate2: 'uid-sam-teammate', mate3: 'uid-lee-teammate', crew: 'uid-clearwater-crew', crew2: 'uid-brightpath-crew', home: 'uid-ana-homeowner' };
const SITE = 'h_s1s3_linden';
const SITE2 = 'h_s1s3_maple';
const CW = 'crew:Clearwater Plumbing';
const T0 = 1791200000000;

function stamped() {
  let site = { members: { [U.builder]: 'builder' }, meta: {} };
  const claim = (inv, uid, c) => { const r = applyClaimToSite(site, inv, uid, c); site = { members: r.members, meta: r.meta, memberUids: r.memberUids }; };
  claim({ code: 'TEAM1', role: 'team', siteId: SITE, createdBy: U.builder }, U.mate, { name: 'Pat Teammate', email: 'pat@example.com' });
  claim({ code: 'CRW1', role: 'sub', siteId: SITE, trade: 'plumb', name: 'Clearwater Plumbing', subId: 's1', createdBy: U.builder }, U.crew, { name: 'Mike Chen', email: 'mike@example.com' });
  claim({ code: 'HOM1', role: 'client', siteId: SITE, createdBy: U.builder }, U.home, { name: 'Ana Ruiz', email: 'ana@example.com' });
  return site;
}
const ST = stamped();
const meta1 = () => ({ id: SITE, name: '5120 Linden Ridge Ct', street: '5120 Linden Ridge Ct', t: T0, phase: 'finish', nextId: 10,
  subs: [{ id: 's1', name: 'Clearwater Plumbing', specialty: 'plumb' }, { id: 's2', name: 'Brightpath Electric', specialty: 'elec' }],
  stageDone: {}, packetSignoff: {}, packetSpecAt: {}, packetStale: {}, members: ST.members, memberInfo: ST.meta.memberInfo, docs: [], invoices: [] });
async function seed(env) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const S = db.collection('sites').doc(SITE);
    await S.set({ meta: meta1(), id: SITE, mode: 'live', updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, members: ST.members, memberUids: ST.memberUids });
    /* notes as the phones saved them before 2.575.0 (no byUid; updatedByUid since 2.488.0) */
    const note = (id, by, see, who, extra) => S.collection('items').doc(String(id)).set({ data: Object.assign({ id, cap: 'note ' + id, area: 'Whole House', crew: '', issue: false, t: T0 + id, day: 0, by, see }, extra || {}), updatedAt: T0, updatedBy: 'dev-old', updatedByUid: who });
    await note(1, 'Dean Walsh', ['ho', CW], U.builder, { share: true });
    await note(2, 'Clearwater Plumbing', [CW], U.crew);
    await note(3, 'Ana Ruiz', ['ho'], U.home, { client: true });
    for (const [code, role, uid, name, subId] of [['HOM1', 'client', U.home, 'Ana Ruiz'], ['CRW1', 'sub', U.crew, 'Clearwater Plumbing', 's1'], ['CRW2', 'sub', null, 'Brightpath Electric', 's2']]) {
      const inv = { code, role, siteId: SITE, name: role === 'sub' ? name : '', trade: role === 'sub' ? (subId === 's1' ? 'plumb' : 'elec') : '', subId: subId || '', t: T0, status: uid ? 'joined' : 'open' };
      if (uid) inv.uid = uid;
      await S.collection('invs').doc(code).set({ data: inv, updatedAt: T0, updatedBy: 'dev-seed' });
      await db.collection('invites').doc(code).set({ code, role, siteId: SITE, subId: subId || '', name: inv.name, trade: inv.trade, mode: 'live', createdBy: U.builder, t: T0, claimed: !!uid });
    }
    /* a second house where another teammate (mate2) already works: ensureTeam adds them to the first house */
    await db.collection('sites').doc(SITE2).set({ meta: { id: SITE2, name: '88 Maple', street: '88 Maple', t: T0, members: { [U.builder]: 'builder', [U.mate2]: 'builder' }, memberInfo: { [U.mate2]: { name: 'Sam Teammate' } } },
      id: SITE2, mode: 'live', updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, members: { [U.builder]: 'builder', [U.mate2]: 'builder' }, memberUids: [U.builder, U.mate2] });
  });
}
async function server(env, sub, id) {
  let out = null;
  await env.withSecurityRulesDisabled(async ctx => { const r = ctx.firestore().collection('sites').doc(sub ? SITE + '/' + sub + '/' + id : (id || SITE)); const d = await r.get(); out = d.exists ? d.data() : null; });
  return out;
}

/* ---- an emulator account handed to the app's Sync (records every write); f1replay.js's, plus batch() ---- */
function adapt(db, who, W) {
  const toNode = v => {
    if (v == null || typeof v !== 'object') return v;
    if (v instanceof firebase.firestore.FieldValue) return v;
    if (v && v.constructor && /FieldValue/.test(v.constructor.name)) return v;
    if (Array.isArray(v)) return Array.prototype.map.call(v, toNode);
    const o = {}; Object.keys(v).forEach(k => { o[k] = toNode(v[k]); }); return o;
  };
  const show = v => JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x === 'object' && x.constructor && /FieldValue/.test(x.constructor.name)) ? '<deleteField>' : x));
  const rec = (op, p, data, opts, prom) => {
    const e = { who, op, path: p, data: data === undefined ? undefined : show(data), merge: !!(opts && opts.merge), ok: null };
    W.push(e); W.inflight = (W.inflight || 0) + 1; W.last = Date.now();
    return prom.then(r => { e.ok = true; W.inflight--; W.last = Date.now(); return r; },
      err => { e.ok = false; e.err = String(err && (err.code || err.message)).slice(0, 120); W.inflight--; W.last = Date.now(); throw err; });
  };
  const wDoc = (ref, p) => ({ id: ref.id, _ref: ref, _p: p,
    set: (d, o) => rec('set', p, d, o, o ? ref.set(toNode(d), o) : ref.set(toNode(d))),
    update: d => rec('update', p, d, null, ref.update(toNode(d))),
    delete: () => rec('delete', p, undefined, null, ref.delete()),
    get: () => ref.get(),
    onSnapshot: (...a) => ref.onSnapshot(...a),
    collection: n => wColl(ref.collection(n), p + '/' + n) });
  const snapErr = (p, a) => { const i = a.length - 1; if (typeof a[i] === 'function' && typeof a[i - 1] === 'function') { const f = a[i]; a = a.slice(); a[i] = e => { (W.denied || (W.denied = [])).push(p + ' ' + String(e && e.code)); return f(e); }; } return a; };
  const wQuery = (q, p) => ({ where: (...a) => wQuery(q.where(...a), p), onSnapshot: (...a) => q.onSnapshot(...snapErr(p, a)), get: () => q.get() });
  const wColl = (c, p) => Object.assign(wQuery(c, p), { doc: id => wDoc(c.doc(String(id)), p + '/' + id) });
  const batch = () => { const b = db.batch(); const ops = [];
    const o = { set: (r, d, opt) => { opt ? b.set(r._ref, toNode(d), opt) : b.set(r._ref, toNode(d)); ops.push('set ' + r._p); return o; },
      update: (r, d) => { b.update(r._ref, toNode(d)); ops.push('update ' + r._p); return o; },
      delete: r => { b.delete(r._ref); ops.push('delete ' + r._p); return o; },
      commit: () => rec('batch', ops.join(' + '), undefined, null, b.commit()) };
    return o; };
  return { collection: n => wColl(db.collection(n), n), batch };
}

async function phone(env, opt) {
  const W = []; W.inflight = 0; W.last = Date.now();
  const dom = new JSDOM(SRC, { runScripts: 'dangerously', url: 'https://sim.test/', pretendToBeVisual: true,
    beforeParse(w) {
      w.indexedDB = { open: () => ({}) };
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.navigator.serviceWorker = { register: () => Promise.resolve({}), getRegistration: () => Promise.resolve(null), addEventListener() {} };
      w.scrollTo = () => {}; w.__thrown = [];
      w.addEventListener('error', e => { w.__thrown.push(String(e.message || e.error)); });
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.localStorage.setItem('plumb.mode', 'real');
    } });
  await sleep(900);
  const w = dom.window; const $ = c => w.$eval(c);
  const db = env.authenticatedContext(opt.uid).firestore();
  w.__db = adapt(db, opt.who, W);
  w.firebase = { apps: [1], firestore: Object.assign(() => w.__db, { FieldValue: firebase.firestore.FieldValue }),
    auth: () => ({ currentUser: { uid: opt.uid, isAnonymous: false }, onAuthStateChanged() { return () => {}; } }) };
  $("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};true");
  /* the confirm sheet answers yes; toasts are kept */
  $("window.__toasts=[];var __t0=toast;toast=function(m){__toasts.push(String(m));try{return __t0(m);}catch(e){}};confirmDelete=function(o){if(o&&o.onConfirm)return o.onConfirm();};true");
  $(`localStorage.removeItem('plumb.errors');state.session=${JSON.stringify(opt.session)};state.projects=[];state.activeId=null;
     Object.assign(Sync,{db:window.__db,on:true,mode:'live',uid:${JSON.stringify(opt.uid)},authKind:'account',deviceId:${JSON.stringify(opt.deviceId)},_held:{},_gateDelays:[0,300,900],_permToasted:false,_selNoteMs:50});
     Sync._loadBase();true`);
  $("Sync.subscribe();true");
  const ph = { w, $, W, close: () => { try { $("Sync.disconnect();true"); } catch (e) {} try { w.close(); } catch (e) {} } };
  await quiet(ph, opt.sites || [SITE]);
  if (opt.session.role === 'builder') { $(`state.activeId=${JSON.stringify(SITE)};true`); }
  return ph;
}
/* settle: the houses pulled, no write in flight, quiet for 2 s */
async function quiet(ph, sites) {
  const t0 = Date.now();
  for (;;) {
    await sleep(250);
    const pulled = ph.$(`(function(){if(!Sync._sitesPulled)return false;return ${JSON.stringify(sites || [SITE])}.every(function(id){var p=state.projects.find(function(x){return String(x.id)===id;});if(!p)return false;var g=Sync._pulled[id]||{};return syncCollsFor(siteRoleFor(p)).every(function(c){return g[c.sub];});});})()`);
    if (pulled && ph.W.inflight === 0 && Date.now() - ph.W.last > 2000 && Date.now() - t0 > 2500) return true;
    if (Date.now() - t0 > 45000) { log('settle timeout'); return false; }
  }
}
/* run an action on the phone, push every house, wait until quiet; returns the writes it made */
async function act(ph, code, sites) {
  const n0 = ph.W.length;
  ph.$(code + ';true');
  await sleep(300);
  try { await ph.w.$eval('Sync.pushAll()'); } catch (e) {}
  await quiet(ph, sites);
  return ph.W.slice(n0);
}
const refused = ws => ws.filter(e => e.ok === false);
/* a crew's or homeowner's phone also tries the house doc when a note moves p.nextId; the rules refuse that write for them
   (crewHouseOk/clientHouseOk), the same on main with the live rules. It is reported, not part of this change: these
   checks look at the note and log writes. */
const recs = ws => ws.filter(e => e.path !== 'sites/' + SITE);
const desc = ws => ws.map(e => (e.ok ? 'ok ' : 'REFUSED ') + e.op + ' ' + e.path);
const P_ = "state.projects.find(function(x){return String(x.id)==='" + SITE + "';})";

const HO = { role: 'client', site: SITE, name: 'Ana Ruiz', mode: 'real', auth: { uid: U.home } };
const CR = { role: 'subs', name: 'Clearwater Plumbing', mode: 'real', auth: { uid: U.crew }, member: { role: 'sub', siteId: SITE, name: 'Clearwater Plumbing', trade: 'plumb', subId: 's1' } };
const BU = { role: 'builder', name: 'Dean Walsh', owner: true, mode: 'real', auth: { uid: U.builder } };

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-plumb-rules',
    firestore: { host: '127.0.0.1', port: 8088, rules: fs.readFileSync(path.resolve(RULES), 'utf8') } });
  const sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.resolve(RULES))).digest('hex').slice(0, 16);
  log('rules: ' + RULES + ' (' + (NEWRULES ? 'new, 2.575.0' : 'old, as live') + ', sha256 ' + sha + ')');
  log('app: ' + APPV + (OLDAPP ? ' (before byUid)' : ''));
  const denyNew = OLDAPP && NEWRULES;   /* the one combination where a crew's or homeowner's new note is refused */
  await seed(env);

  /* ================= crew ================= */
  const cr = await phone(env, { who: 'crew', uid: U.crew, deviceId: 'dev-crew', session: CR });
  check('crew opens: nothing refused', refused(cr.W).length === 0, desc(cr.W));
  log('NOTE crew toasts on open: ' + cr.$("JSON.stringify(__toasts.splice(0))"));
  let w = await act(cr, `state.activeId='${SITE}';resetSheet();openSheet(false);_fieldNote=false;document.getElementById('caption').value='Rough-in done, pressure test at 2';save()`);
  const cNew = w.find(e => /\/items\//.test(e.path) && e.op === 'set');
  const cId = cNew ? cNew.path.split('/').pop() : null;
  const cSrv = cId ? await server(env, 'items', cId) : null;
  if (NUM4) check('crew New entry: no house-doc write at all (2.576.0: the note numbers from the crew range, nextId is the builders\')', !w.some(e => e.path === 'sites/' + SITE), desc(w));
  else check('crew New entry: the house-doc write (nextId) is refused for a crew, as on main with the live rules (fixed in 2.576.0)', w.some(e => e.path === 'sites/' + SITE && e.ok === false), desc(w));
  if (denyNew) {
    const still = JSON.parse(cr.$(`JSON.stringify((${P_}.items||[]).filter(function(i){return String(i.id)==='${cId}';}).map(function(i){return i.cap;}))`));
    const pill = cr.$("(function(){var e=document.querySelector('.syncpill');return e?e.textContent:String(syncStatus);})()");
    const ts = JSON.parse(cr.$("JSON.stringify(__toasts)"));
    check('crew New entry on 2.574.0: REFUSED by the new rules (no byUid); not on the server', !!cNew && cNew.ok === false && !cSrv, desc(w));
    check('crew New entry on 2.574.0: the phone says "Not saved. You don\'t have access to change this." and the note is gone from the phone', ts.indexOf("Not saved. You don't have access to change this.") >= 0 && still.length === 0, { still, pill, ts });
  } else {
    check('crew New entry: accepted', !!cNew && cNew.ok === true && refused(recs(w)).length === 0, desc(w));
    check('crew New entry: on the server with the crew\'s name' + (OLDAPP ? '' : ' and byUid'), !!cSrv && cSrv.data.by === 'Clearwater Plumbing' && (OLDAPP || cSrv.data.byUid === U.crew), cSrv && cSrv.data);
    w = await act(cr, `Data.updateItem('${SITE}',${Number(cId)},{cap:'Rough-in done, passed at 2:40'})`);
    check('crew edits that note: accepted', recs(w).length > 0 && refused(recs(w)).length === 0, desc(w));
    const e2 = await server(env, 'items', cId);
    check('crew edits that note: the server has the edit' + (OLDAPP ? '' : ' and byUid kept'), !!e2 && e2.data.cap === 'Rough-in done, passed at 2:40' && (OLDAPP || e2.data.byUid === U.crew), e2 && e2.data);
  }
  w = await act(cr, `Data.updateItem('${SITE}',2,{cap:'note 2, edited by its crew'})`);
  check('crew edits its own older note (no byUid, it saved it last): accepted', recs(w).some(e => /\/items\/2$/.test(e.path)) && refused(recs(w)).length === 0, desc(w));
  const o2 = await server(env, 'items', '2');
  check('crew older note: edited on the server, still no byUid (never claimed)', !!o2 && o2.data.cap === 'note 2, edited by its crew' && !('byUid' in o2.data), o2 && o2.data);
  w = await act(cr, `state.activeId='${SITE}';resetSheet();openSheet(true,'2031-02-03');document.getElementById('caption').value='Clearwater on site, top-out';save()`);
  const cLog = w.find(e => /\/logs\//.test(e.path));
  const lSrv = await server(env, 'logs', 'd20310203');
  if (denyNew) check('crew daily log on 2.574.0: REFUSED by the new rules (unsigned, no byUid)', !!cLog && cLog.ok === false && !lSrv, desc(w));
  else if (OLDAPP) check('crew daily log on 2.574.0 + old rules: accepted unsigned (as before)', !cLog || cLog.ok === true, desc(w));
  else {
    check('crew daily log: accepted', !!cLog && cLog.ok === true && refused(recs(w)).length === 0, desc(w));
    check('crew daily log: signed with the crew\'s name and byUid', !!lSrv && lSrv.data.by === 'Clearwater Plumbing' && lSrv.data.byUid === U.crew, lSrv && lSrv.data);
  }
  cr.close();
  /* note ids are p.nextId++ on each phone, and only a builder's phone can move nextId on the house doc (above), so the
     homeowner's next id would be the crew's note id, which the homeowner cannot read: refused as an edit of the crew's
     note, the same on main with the live rules (reported, not changed here). A builder's sync moves it on; do that. */
  await env.withSecurityRulesDisabled(async ctx => { await ctx.firestore().collection('sites').doc(SITE).set({ meta: { nextId: 20 } }, { merge: true }); });

  /* ================= homeowner ================= */
  const ho = await phone(env, { who: 'homeowner', uid: U.home, deviceId: 'dev-ho', session: HO });
  check('homeowner opens: nothing refused', refused(ho.W).length === 0, desc(ho.W));
  w = await act(ho, `state.activeId='${SITE}';openConcern();document.getElementById('cNote').value='Scratch on the front door';concernPhotoId=null;submitConcern()`);
  const hNew = w.find(e => /\/items\//.test(e.path) && e.op === 'set');
  const hId = hNew ? hNew.path.split('/').pop() : null;
  const hSrv = hId ? await server(env, 'items', hId) : null;
  if (denyNew) {
    const hStill = JSON.parse(ho.$(`JSON.stringify((${P_}.items||[]).filter(function(i){return String(i.id)==='${hId}';}).map(function(i){return i.cap;}))`));
    const hts = JSON.parse(ho.$("JSON.stringify(__toasts)"));
    check('homeowner concern on 2.574.0: REFUSED by the new rules (no byUid); not on the server', !!hNew && hNew.ok === false && !hSrv, desc(w));
    check('homeowner concern on 2.574.0: "Not saved. You don\'t have access to change this." and the concern is gone from the phone', hts.indexOf("Not saved. You don't have access to change this.") >= 0 && hStill.length === 0, { hStill, hts });
  } else {
    check('homeowner concern: accepted', !!hNew && hNew.ok === true && refused(recs(w)).length === 0, desc(w));
    check('homeowner concern: on the server with their name' + (OLDAPP ? '' : ' and byUid'), !!hSrv && hSrv.data.by === 'Ana Ruiz' && (OLDAPP || hSrv.data.byUid === U.home), hSrv && hSrv.data);
    w = await act(ho, `Data.updateItem('${SITE}',${Number(hId)},{cap:'Scratch on the front door, lower panel'})`);
    check('homeowner edits that concern: accepted', recs(w).length > 0 && refused(recs(w)).length === 0, desc(w));
  }
  w = await act(ho, `Data.updateItem('${SITE}',3,{cap:'note 3, edited by the homeowner'})`);
  check('homeowner edits their own older note: accepted', recs(w).some(e => /\/items\/3$/.test(e.path)) && refused(recs(w)).length === 0, desc(w));
  ho.close();

  /* ================= builder ================= */
  const bu = await phone(env, { who: 'builder', uid: U.builder, deviceId: 'dev-bu', session: BU, sites: [SITE, SITE2] });
  check('builder opens (ensureMembership, ensureTeam, Sync): nothing refused', refused(bu.W).length === 0, desc(bu.W));
  const notes = JSON.parse(bu.$(`JSON.stringify(${P_}.items.map(function(i){return {id:i.id,by:i.by,byUid:i.byUid||null};}))`));
  check('builder reads the crew\'s and homeowner\'s notes' + (denyNew ? ' (older ones; the new ones never reached the server)' : ''), notes.some(n => n.by === 'Clearwater Plumbing') && notes.some(n => n.by === 'Ana Ruiz')
    && (denyNew || OLDAPP || (notes.some(n => n.by === 'Clearwater Plumbing' && n.byUid === U.crew) && notes.some(n => n.by === 'Ana Ruiz' && n.byUid === U.home))), notes);
  w = await act(bu, `ensureTeam(${P_})`, [SITE, SITE2]);
  let s1 = await server(env);
  check('builder: ensureTeam adds the teammate from the other house: accepted', refused(w).length === 0 && s1.members[U.mate2] === 'builder' && s1.memberUids.includes(U.mate2), desc(w));
  w = await act(bu, `state.activeId='${SITE}';removeHomeownerMember()`);
  s1 = await server(env);
  check('builder: removeHomeownerMember: accepted, the homeowner is off the house', refused(w).length === 0 && !s1.members[U.home] && !s1.memberUids.includes(U.home), desc(w));
  const n0 = bu.W.length;
  bu.$(`window.__rt=removeTeamMember('${U.mate}');true`);
  await sleep(500); await quiet(bu, [SITE, SITE2]);
  w = bu.W.slice(n0); s1 = await server(env);
  check('builder: removeTeamMember: accepted, the teammate is off the house', refused(w).length === 0 && !s1.members[U.mate] && !s1.memberUids.includes(U.mate), desc(w));

  /* ================= invite claim (a new crew, Brightpath, code CRW2) ================= */
  const joiner = env.authenticatedContext(U.crew2).firestore();
  let claimOk = true;
  try { const b = joiner.batch(); const iref = joiner.collection('invites').doc('CRW2');
    b.update(iref, { claimed: true, claimedAt: Date.now() }); b.set(iref.collection('claims').doc(U.crew2), { name: 'Raj Patel', email: 'raj@example.com', rpRole: '', t: Date.now() }); await b.commit(); }
  catch (e) { claimOk = false; log('claim error ' + (e && e.code)); }
  check('invite claim: the joiner\'s own batch (claimed flip + claim doc, as redeemInvite sends it): accepted', claimOk);
  /* the builder's phone sees the claim before the server stamp (approveClaim) */
  const n1 = bu.W.length;
  bu.$(`approveClaim('CRW2','${U.crew2}',{name:'Raj Patel',email:'raj@example.com'});true`);
  await sleep(400); await quiet(bu, [SITE, SITE2]);
  w = bu.W.slice(n1); s1 = await server(env);
  if (OLDAPP && NEWRULES) check('builder approveClaim before the server stamp on 2.574.0: its house write is REFUSED by the new rules (no phone adds a crew)', refused(w).some(e => e.path === 'sites/' + SITE) && !s1.members[U.crew2], desc(w));
  else if (OLDAPP) check('builder approveClaim before the server stamp on 2.574.0 + old rules: the phone adds the crew itself (S1, as live today)', refused(w).length === 0 && s1.members[U.crew2] === 'sub', desc(w));
  else check('builder approveClaim before the server stamp: nothing refused, and the phone does not add the crew (the server does)', refused(w).length === 0 && !s1.members[U.crew2], desc(w));
  /* the server stamp (onInviteClaim, Admin SDK: rules do not apply) */
  await env.withSecurityRulesDisabled(async ctx => {
    const ref = ctx.firestore().collection('sites').doc(SITE); const d = (await ref.get()).data();
    const r = applyClaimToSite(d, { code: 'CRW2', role: 'sub', siteId: SITE, trade: 'elec', name: 'Brightpath Electric', subId: 's2', createdBy: U.builder }, U.crew2, { name: 'Raj Patel', email: 'raj@example.com' });
    if (r) await ref.set({ members: r.members, memberUids: r.memberUids, meta: { members: r.meta.members, memberInfo: r.meta.memberInfo } }, { merge: true });
  });
  const n2 = bu.W.length;
  await sleep(500); await quiet(bu, [SITE, SITE2]);
  try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {}
  await quiet(bu, [SITE, SITE2]);
  w = bu.W.slice(n2); s1 = await server(env);
  check('after the server stamp: the new crew is on the house as crew, under the roster name', s1.members[U.crew2] === 'sub' && s1.memberUids.includes(U.crew2) && ((s1.meta.memberInfo || {})[U.crew2] || {}).name === 'Brightpath Electric', s1.members);
  check('after the server stamp: the builder phone writes nothing refused' + (OLDAPP && NEWRULES ? ' (its earlier refused write clears once the stamp arrives)' : ''), refused(w).length === 0, desc(w));
  let stuck = bu.$('Sync.refusedCount()');
  if (OLDAPP && NEWRULES) {
    check('builder on 2.574.0: its refused approve leaves the house "Not saved" after the stamp', stuck > 0, stuck);
    w = await act(bu, `(function(){var p=${P_};p.phase='trim';p.t=Date.now();Data.commit();})()`, [SITE, SITE2]);
    stuck = bu.$('Sync.refusedCount()');
    check('builder on 2.574.0: ... until the next change to that house goes up (accepted, and it clears)', refused(w).length === 0 && stuck === 0, desc(w).concat([stuck]));
  } else check('builder: no save left "Not saved"', stuck === 0, [stuck].concat(JSON.parse(bu.$("JSON.stringify(Sync._refused)"))));
  /* the crew removed and a new teammate added in the same push (the teammate joined another house meanwhile) */
  await env.withSecurityRulesDisabled(async ctx => { await ctx.firestore().collection('sites').doc(SITE2).set({ members: { [U.mate3]: 'builder' }, memberUids: [U.builder, U.mate2, U.mate3], meta: { members: { [U.mate3]: 'builder' }, memberInfo: { [U.mate3]: { name: 'Lee Teammate' } } } }, { merge: true }); });
  await quiet(bu, [SITE, SITE2]);
  w = await act(bu, `(function(){var p=${P_};var s=(p.subs||[]).find(function(x){return x.name==='Clearwater Plumbing';});var hold=Sync.pushAll;Sync.pushAll=function(){};removeSub(s.id);Sync.pushAll=hold;ensureTeam(p);})()`, [SITE, SITE2]);
  s1 = await server(env);
  const house = w.filter(e => e.path === 'sites/' + SITE);
  if (OLDAPP && NEWRULES) check('builder on 2.574.0: the crew removed and a teammate added in one push is ONE house write, REFUSED by the new rules (Not saved until the phone updates)', house.length === 1 && house[0].ok === false && !!s1.members[U.crew] && bu.$('Sync.refusedCount()') > 0, desc(w));
  else check('builder: the crew removed and a teammate added in one push: accepted' + (OLDAPP ? '' : ', as two house writes (the leaving first)'), refused(w).length === 0 && !s1.members[U.crew] && !s1.memberUids.includes(U.crew) && s1.members[U.mate3] === 'builder'
    && (OLDAPP || (house.length === 2 && JSON.stringify(Object.keys(house[0].data.members)) === JSON.stringify([U.crew]))), desc(w));
  bu.close();

  /* ================= report ================= */
  fs.writeFileSync(path.join(OUT, 'log.txt'), LOG.join('\n') + '\n');
  const bad = results.filter(r => !r.ok);
  log(`s1s3replay [rules ${NEWRULES ? 'new' : 'old'}, app ${APPV}]: ${results.length - bad.length}/${results.length} checks passed`);
  await env.cleanup();
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('harness error', e); process.exit(1); });
