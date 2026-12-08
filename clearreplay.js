/* clearreplay.js — 2.580.0 (a cleared house field) app proof against the Firestore emulator.
 *
 * Boots a REAL app build (app/index.html, or an older one with APP_INDEX) in jsdom and runs its own Sync against the
 * emulator with a rules file (RULES_FILE): main's firestore.rules (2.575.0, merged, not yet published = 'new') or the
 * rules live today (firestore.rules at f6785dd, 2.574.0 = 'old'). Harness: offline4replay.js's (real SDK, airplane mode).
 * What it drives on one house (owner builder, a teammate builder with Money, a crew and a homeowner the server stamped):
 *   - the owner clears the contract total, the old billing owner, a stage window, the custom stage order, and takes back
 *     their packet sign-off; each house write must CARRY the field delete (deleteField in the payload), be accepted, and
 *     the server doc must lack the field afterwards; the teammate's phone, open the whole time, must drop each one;
 *   - the same clear made in airplane mode goes up once when the signal returns;
 *   - a homeowner takes back their sign-off, and answers specs on a signed packet: accepted, only their part goes;
 *   - a crew phone with fields gone locally sends no delete.
 * RUN (repo root; JDK and modules as in EMULATOR.md):
 *   RULES_FILE=<rules> RULES_LABEL=old|new [APP_INDEX=<index.html>] firebase emulators:exec --only firestore \
 *     --project demo-plumb-rules 'node clearreplay.js'
 * Exit 0 = every expectation for that combination held (with an app from before 2.580.0, the expectations are the bugs).
 * Evidence: $CLEAR_PROOF_DIR (default ./clear-proof).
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
const APP = process.env.APP_INDEX || path.join(__dirname, 'app/index.html');
const SRC = fs.readFileSync(APP, 'utf8').replace('</body>', '<script>window.$eval=c=>eval(c);</script></body>');
const APPV = String((SRC.match(/PLUMB_VERSION='([^' ]*)/) || [])[1] || '?');
const OLDAPP = !/function houseGonePaths\(/.test(SRC);   /* an app from before 2.580.0: the expectations are its bugs */
const OUT = process.env.CLEAR_PROOF_DIR || path.join(__dirname, 'clear-proof');
fs.mkdirSync(OUT, { recursive: true });
const LOG = [];
const log = (...a) => { const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); LOG.push(s); console.log(s); };
const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 700) : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const U = { builder: 'uid-dean-owner', mate: 'uid-pat-teammate', crew: 'uid-clearwater-crew', home: 'uid-ana-homeowner' };
const SITE = 'h_clear_birch';
const T0 = 1791200000000, DAY = 864e5, TS = Date.parse('2031-06-02T08:00:00');
function stamped() {
  let site = { members: { [U.builder]: 'builder' }, meta: {} };
  const claim = (inv, uid, c) => { const r = applyClaimToSite(site, inv, uid, c); site = { members: r.members, meta: r.meta, memberUids: r.memberUids }; };
  claim({ code: 'TEAM1', role: 'team', siteId: SITE, createdBy: U.builder }, U.mate, { name: 'Pat Teammate', email: 'pat@example.com' });
  claim({ code: 'CRW1', role: 'sub', siteId: SITE, trade: 'plumb', name: 'Clearwater Plumbing', subId: 's1', createdBy: U.builder }, U.crew, { name: 'Mike Chen', email: 'mike@example.com' });
  claim({ code: 'HOM1', role: 'client', siteId: SITE, createdBy: U.builder }, U.home, { name: 'Ana Ruiz', email: 'ana@example.com' });
  return site;
}
const ST = stamped();
async function seed(env) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const S = db.collection('sites').doc(SITE);
    const info = JSON.parse(JSON.stringify(ST.meta.memberInfo)); info[U.mate] = Object.assign({}, info[U.mate] || {}, { gates: { moneyCo: true, moneyJob: true } });
    await S.set({ meta: { id: SITE, name: '310 Birch Hollow Rd', street: '310 Birch Hollow Rd', t: T0, phase: 'framing', nextId: 10,
      subs: [{ id: 's1', name: 'Clearwater Plumbing', specialty: 'plumb' }], stageDone: { site: true, foundation: true }, docs: [], invoices: [],
      contractC: 45000000, billingOwner: 'Pat Teammate',
      schedule: { framing: { start: TS, end: TS + 4 * DAY }, roughin: { start: TS + 7 * DAY, end: TS + 11 * DAY } }, stageOrder: ['site', 'foundation', 'roughin', 'framing'],
      packetSignoff: { plumb: { builder: { by: 'Dean Walsh', at: T0 + 5 }, homeowner: { by: 'Ana Ruiz', at: T0 + 6 } } }, packetSpecAt: { plumb: '{"sels":[],"docs":[]}' },
      packetWork: { plumb: { fp: '{"sels":[],"docs":[]}', ack: { at: T0 + 7 } } }, packetPrevSpec: { plumb: '{"sels":[],"docs":[]}' },
      members: ST.members, memberInfo: info },
      id: SITE, mode: 'live', updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, members: ST.members, memberUids: ST.memberUids });
  });
}
async function server(env) {
  let out = null;
  await env.withSecurityRulesDisabled(async ctx => { const d = await ctx.firestore().collection('sites').doc(SITE).get(); out = d.exists ? d.data() : null; });
  return out;
}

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
  /* the invoice merge's read-then-write (Sync._invMergeWrite) runs as a real transaction; recorded as one write */
  const runTransaction = fn => { const e = { who, op: 'tx', path: '', ok: null }; W.push(e); W.inflight++; W.last = Date.now();
    return db.runTransaction(tx => fn({ get: r => tx.get(r._ref),
      set: (r, d, o) => { e.path = r._p; e.data = show(d); if (o) tx.set(r._ref, toNode(d), o); else tx.set(r._ref, toNode(d)); } }))
      .then(v => { e.ok = true; W.inflight--; W.last = Date.now(); return v; },
        err => { e.ok = false; e.err = String(err && (err.code || err.message)).slice(0, 120); W.inflight--; W.last = Date.now(); throw err; }); };
  return { collection: n => wColl(db.collection(n), n), batch, runTransaction };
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
      w.__net = true; Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => !!w.__net });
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
  const ph = { w, $, W, db, close: () => { try { $("Sync.disconnect();true"); } catch (e) {} try { w.close(); } catch (e) {} },
    /* airplane mode: the phone's onLine and the SDK's network both off; back on fires the app's 'online' handler */
    off: async () => { w.__net = false; await db.disableNetwork(); },
    on: async () => { await db.enableNetwork(); w.__net = true; w.dispatchEvent(new w.Event('online')); } };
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
const houseW = ws => ws.filter(e => e.path === 'sites/' + SITE);
const desc = ws => ws.map(e => (e.ok ? 'ok ' : 'REFUSED ') + e.op + ' ' + e.path + (e.err ? ' ' + e.err : ''));
const P_ = "state.projects.find(function(x){return String(x.id)==='" + SITE + "';})";
/* the field deletes a house write carried (the payload itself), as dotted paths under meta */
const delsOf = ws => { const out = []; const walk = (o, pre) => { Object.keys(o || {}).forEach(k => { if (o[k] === '<deleteField>') out.push(pre + k); else if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) walk(o[k], pre + k + '.'); }); };
  houseW(ws).filter(e => e.ok && e.data).forEach(e => walk(e.data.meta || {}, 'meta.')); return out; };
const HO = { role: 'client', site: SITE, name: 'Ana Ruiz', mode: 'real', auth: { uid: U.home } };
const CR = { role: 'subs', name: 'Clearwater Plumbing', mode: 'real', auth: { uid: U.crew }, member: { role: 'sub', siteId: SITE, name: 'Clearwater Plumbing', trade: 'plumb', subId: 's1' } };
const BU = { role: 'builder', name: 'Dean Walsh', owner: true, mode: 'real', auth: { uid: U.builder } };
const MATE = { role: 'builder', name: 'Pat Teammate', mode: 'real', auth: { uid: U.mate }, gates: { moneyCo: true, moneyJob: true } };
const J = (ph, c) => JSON.parse(ph.$("JSON.stringify((function(){try{return " + c + ";}catch(e){return {err:String(e&&e.message)};}})())"));
const CLEAR_CONTRACT = "openDraws();document.getElementById('dwContract').value='';drawContractSave()";

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-plumb-rules',
    firestore: { host: '127.0.0.1', port: 8088, rules: fs.readFileSync(path.resolve(RULES), 'utf8') } });
  const sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.resolve(RULES))).digest('hex').slice(0, 16);
  log('rules: ' + RULES + ' (' + (NEWRULES ? 'new: main, 2.575.0, not yet published' : 'old: live today, 2.574.0') + ', sha256 ' + sha + ')');
  log('app: ' + APPV + (OLDAPP ? ' (before 2.580.0: the expectations below are the bugs)' : ''));
  const B = OLDAPP ? 'BUG on ' + APPV + ': ' : '';

  /* ================= the owner clears five house fields; the teammate's phone is open the whole time ================= */
  await seed(env);
  const mate = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mate', session: MATE });
  const had = J(mate, `(function(){var p=${P_};return [p.contractC,p.billingOwner,!!p.schedule.framing,!!p.stageOrder];})()`);
  check('teammate phone holds the contract total, billing owner, Framing window and stage order before anything is cleared', JSON.stringify(had) === '[45000000,"Pat Teammate",true,true]', had);
  const bu = await phone(env, { who: 'owner', uid: U.builder, deviceId: 'dev-owner', session: BU });
  const steps = [
    ['contract total (Draw schedule > House contract, emptied > Save contract total)', CLEAR_CONTRACT, 'meta.contractC', s => !('contractC' in s.meta)],
    ['billing owner (Who gets invoice alerts? > Reset to whole team)', 'clearBillers()', 'meta.billingOwner', s => !('billingOwner' in s.meta) && Array.isArray(s.meta.billers) && s.meta.billers.length === 0],
    ['Framing stage window (Planned start left empty > Next)', `setStageWindow('${SITE}','framing');document.getElementById('promptInput').value='';confirmPrompt()`, 'meta.schedule.framing', s => !s.meta.schedule.framing && s.meta.schedule.roughin && s.meta.schedule.roughin.start === TS + 7 * DAY],
    ['stage order (Standard order restored)', 'resetStageOrder()', 'meta.stageOrder', s => !('stageOrder' in s.meta)],
    ['builder sign-off on the plumbing packet (taken back; the crew acknowledgment goes with it)', `setPacketSignoff(${P_},'plumb','builder',false)`, 'meta.packetSignoff.plumb.builder', s => !s.meta.packetSignoff.plumb.builder && !!s.meta.packetSignoff.plumb.homeowner && !(s.meta.packetWork || {}).plumb]];
  for (const [label, code, field, gone] of steps) {
    const w = await act(bu, `state.activeId='${SITE}';` + code);
    const s = await server(env); const dels = delsOf(w);
    if (OLDAPP) check(B + label + ': the house write carries no delete and the server KEEPS the old value', !dels.includes(field) && !gone(s), { dels, w: desc(w) });
    else check(label + ': the house write carries deleteField at ' + field + ', is accepted, and the server doc no longer has it', dels.includes(field) && houseW(w).length > 0 && houseW(w).every(e => e.ok) && gone(s), { dels, w: desc(w) });
  }
  check('owner: nothing refused, nothing "Not saved"', bu.$('Sync.refusedCount()') === 0 && bu.W.every(e => e.ok !== false), desc(bu.W.filter(e => e.ok === false)));
  await quiet(mate);
  const mp = J(mate, `(function(){var p=${P_};return {c:'contractC' in p,bo:'billingOwner' in p,fr:!!(p.schedule||{}).framing,ri:!!(p.schedule||{}).roughin,so:'stageOrder' in p,sb:!!((p.packetSignoff||{}).plumb||{}).builder};})()`);
  if (OLDAPP) check(B + 'the teammate\'s phone still shows the contract total, billing owner, Framing window, stage order and builder sign-off', mp.c && mp.bo && mp.fr && mp.so && mp.sb, mp);
  else check('teammate phone (open the whole time): the contract total, billing owner, Framing window, stage order and builder sign-off are gone there too; Rough-Ins stays', !mp.c && !mp.bo && !mp.fr && mp.ri && !mp.so && !mp.sb, mp);
  const mw = await act(mate, 'true'); const s2 = await server(env);
  if (!OLDAPP) check('teammate phone\'s next save brings none of it back', !('contractC' in s2.meta) && !('billingOwner' in s2.meta) && !s2.meta.schedule.framing && !('stageOrder' in s2.meta) && mw.every(e => e.ok), desc(mw));
  bu.close();
  /* the pull alone: a phone opened fresh afterwards (and the teammate reopening with its saved houses) */
  const mate2 = await phone(env, { who: 'teammate2', uid: U.mate, deviceId: 'dev-mate2', session: MATE });
  const m2 = J(mate2, `(function(){var p=${P_};return ['contractC' in p,!!(p.schedule||{}).framing];})()`);
  check((OLDAPP ? B + 'a fresh phone shows the old contract total and Framing window' : 'a phone opened afterwards has no contract total and no Framing window'), OLDAPP ? (m2[0] && m2[1]) : (!m2[0] && !m2[1]), m2);
  mate2.close(); mate.close();

  /* ================= airplane mode: the clear waits and goes once ================= */
  await seed(env);
  const mo = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mateO', session: MATE });
  const bo = await phone(env, { who: 'owner', uid: U.builder, deviceId: 'dev-ownerO', session: BU });
  await bo.off();
  const n0 = bo.W.length;
  bo.$(`state.activeId='${SITE}';` + CLEAR_CONTRACT + ';true'); await sleep(1500);
  const sOff = await server(env);
  const queued = J(bo, `Sync.unsentHouses().indexOf('${SITE}')>=0`);
  await bo.on(); await sleep(1500); await quiet(bo); try { await bo.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bo);
  const wo = bo.W.slice(n0); const sOn = await server(env);
  const sends = houseW(wo).filter(e => e.ok && delsOf([e]).includes('meta.contractC'));
  check('airplane mode: the clear waits on the phone (server still 45000000' + (OLDAPP ? '' : ', the house is in the outbox') + ')', sOff.meta.contractC === 45000000 && (OLDAPP || queued === true), { srv: sOff.meta.contractC, queued });
  if (OLDAPP) check(B + 'signal back: no delete is sent; the server keeps the contract total', sends.length === 0 && sOn.meta.contractC === 45000000, desc(wo));
  else check('signal back: the delete goes up ONCE, accepted, and the server has no contract total', sends.length === 1 && !('contractC' in sOn.meta) && wo.every(e => e.ok !== false), desc(wo));
  await quiet(mo);
  const mo1 = J(mo, `'contractC' in ${P_}`);
  check(OLDAPP ? B + 'the teammate still shows it' : 'the teammate\'s phone drops it', OLDAPP ? mo1 === true : mo1 === false, mo1);
  bo.close(); mo.close();

  /* ================= homeowner: takes back their sign-off; answers specs on a signed packet ================= */
  await seed(env);
  let ho = await phone(env, { who: 'homeowner', uid: U.home, deviceId: 'dev-ho', session: HO });
  let w = await act(ho, `state.activeId='${SITE}';setPacketSignoff(${P_},'plumb','homeowner',false)`);
  let s = await server(env);
  if (OLDAPP) check(B + 'homeowner takes back their sign-off: the house save is REFUSED (the phone also cleared the crew\'s acknowledgment, packetWork: {} replaces it) and the server still shows them signed', houseW(w).some(e => e.ok === false) && !!s.meta.packetSignoff.plumb.homeowner, desc(w));
  else check('homeowner takes back their sign-off: accepted; the write deletes only packetSignoff.plumb.homeowner; the builder\'s sign-off and the crew acknowledgment stay',
    houseW(w).length > 0 && houseW(w).every(e => e.ok) && JSON.stringify(delsOf(w)) === '["meta.packetSignoff.plumb.homeowner"]' && !s.meta.packetSignoff.plumb.homeowner && !!s.meta.packetSignoff.plumb.builder && !!s.meta.packetWork.plumb, { dels: delsOf(w), w: desc(w) });
  ho.close();
  await seed(env);
  ho = await phone(env, { who: 'homeowner', uid: U.home, deviceId: 'dev-ho2', session: HO });
  w = await act(ho, `state.activeId='${SITE}';(function(){var p=${P_};p.packetSpecAt.plumb=JSON.stringify({sels:[{id:'sel-faucet',req:[{k:'Finish',v:''}]}],docs:[]});invalidatePacketSignaturesForTrade(p,'plumb');persist();})()`);
  s = await server(env);
  if (OLDAPP) check(B + 'homeowner answers specs on a signed packet: the house save is REFUSED (the phone wiped the builder\'s sign-off) and the packet still reads signed by both', houseW(w).some(e => e.ok === false) && !!s.meta.packetSignoff.plumb.builder && !!s.meta.packetSignoff.plumb.homeowner, desc(w));
  else check('homeowner answers specs on a signed packet: accepted; their sign-off goes, the builder\'s stays, the packet is marked changed (packetStale)',
    houseW(w).length > 0 && houseW(w).every(e => e.ok) && !s.meta.packetSignoff.plumb.homeowner && !!s.meta.packetSignoff.plumb.builder && (s.meta.packetStale || {}).plumb === true && !!s.meta.packetWork.plumb, { w: desc(w), so: s.meta.packetSignoff, st: s.meta.packetStale });
  ho.close();

  /* ================= crew: fields gone locally never go up as deletes ================= */
  await seed(env);
  const cr = await phone(env, { who: 'crew', uid: U.crew, deviceId: 'dev-crew', session: CR });
  w = await act(cr, `(function(){var p=${P_};delete p.contractC;delete p.stageOrder;delete p.schedule.framing;persist();})()`);
  s = await server(env);
  check('crew phone: fields gone on the phone are never sent as deletes; nothing refused; the server keeps them', delsOf(w).length === 0 && w.every(e => e.ok !== false) && s.meta.contractC === 45000000 && !!s.meta.stageOrder, { dels: delsOf(w), w: desc(w) });
  cr.close();

  fs.writeFileSync(path.join(OUT, 'log.txt'), LOG.join('\n') + '\n');
  const bad = results.filter(r => !r.ok);
  log(`clearreplay [rules ${NEWRULES ? 'new' : 'old'}, app ${APPV}]: ${results.length - bad.length}/${results.length} checks passed`);
  await env.cleanup();
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('harness error', e); process.exit(1); });
