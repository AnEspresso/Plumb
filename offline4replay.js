/* offline4replay.js — 2.576.0 (break-it run 4: offline and a bad signal) app proof against the Firestore emulator.
 *
 * Boots a REAL app build (app/plumb.html, or an older one with APP_INDEX) in jsdom and runs its own Sync against the
 * emulator with a rules file (RULES_FILE): main's firestore.rules (2.575.0, merged, not yet published = 'new') and the
 * rules live today (firestore.rules at 2.574.0 = 'old'). The harness is s1s3replay.js's, plus airplane mode (the phone's
 * navigator.onLine and the real SDK's network, disableNetwork / enableNetwork, go off and on together) and a real
 * runTransaction, so the invoice merge (Sync._invMergeWrite) reads and writes the way it does on a phone.
 * What it drives, on one house with a builder (owner), a second builder, a crew and a homeowner the server stamped:
 *   crew: a New entry (no house write at all), an edit of its own older note;
 *   builder: the next note after the crew's (its own number, on the server);
 *   homeowner: an idea right after the crew's note with no builder between (issue 2), an edit of their own older note;
 *   phones already in the field: a builder phone holding its note under a crew note's number, a homeowner's unsent note
 *     numbered like a crew note they cannot see (refused once, then up under their own number);
 *   money: with no signal a builder records a $300 payment and opens Void on it; another builder records $700 meanwhile;
 *     signal back: the pull merges (not replaces), the void lands on the $300 by id, every write accepted; a payment with
 *     no id voided through the merge (no copy added).
 * RUN (repo root; JDK and modules as in EMULATOR.md):
 *   RULES_FILE=<rules> RULES_LABEL=old|new [APP_INDEX=<index.html>] npx firebase emulators:exec --only firestore \
 *     --project demo-plumb-rules 'node offline4replay.js'
 * Exit 0 = every expectation for that combination held (with an app from before 2.576.0, the expectations are the bugs).
 * Evidence: $OFF4_PROOF_DIR (default ./offline4-proof).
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
const OLDAPP = !/function noteNewId\(/.test(SRC);   /* an app from before 2.576.0 */
const OLD578 = !/function invKeepLoose\(/.test(SRC);   /* an app from before 2.578.0: the 2.578.0 section expects its bugs */
const OUT = process.env.OFF4_PROOF_DIR || path.join(__dirname, 'offline4-proof');
fs.mkdirSync(OUT, { recursive: true });
const LOG = [];
const log = (...a) => { const s = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); LOG.push(s); console.log(s); };
const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 600) : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const OWNMIN = 1e15;
const U = { builder: 'uid-dean-owner', mate: 'uid-pat-teammate', crew: 'uid-clearwater-crew', home: 'uid-ana-homeowner' };
const SITE = 'h_off4_linden';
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
async function seed(env) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const S = db.collection('sites').doc(SITE);
    const info = JSON.parse(JSON.stringify(ST.meta.memberInfo)); info[U.mate] = Object.assign({}, info[U.mate] || {}, { gates: { moneyCo: true, moneyJob: true } });
    await S.set({ meta: { id: SITE, name: '5120 Linden Ridge Ct', street: '5120 Linden Ridge Ct', t: T0, phase: 'finish', nextId: 10,
      subs: [{ id: 's1', name: 'Clearwater Plumbing', specialty: 'plumb' }], stageDone: {}, members: ST.members, memberInfo: info, docs: [], invoices: [] },
      id: SITE, mode: 'live', updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, members: ST.members, memberUids: ST.memberUids });
    const note = (id, by, see, who, extra) => S.collection('items').doc(String(id)).set({ data: Object.assign({ id, cap: 'note ' + id, area: 'Whole House', crew: '', issue: false, t: T0 + id, day: 0, by, see }, extra || {}), updatedAt: T0, updatedBy: 'dev-old', updatedByUid: who });
    await note(1, 'Dean Walsh', ['ho', CW], U.builder, { share: true });
    await note(4, 'Clearwater Plumbing', [CW], U.crew);
    await note(5, 'Ana Ruiz', ['ho'], U.home, { client: true });
    await note(6, 'Dean Walsh', [], U.builder);
    await note(20, 'Clearwater Plumbing', [CW], U.crew, { byUid: U.crew, cap: 'crew note numbered 20' });
    await note(21, 'Clearwater Plumbing', [CW], U.crew, { byUid: U.crew, cap: 'crew note numbered 21' });
    const inv = (id, pays) => S.collection('inv').doc(id).set({ data: { id, no: id === 'vI' ? 'INV-004' : 'INV-005', title: 'Upgrades', status: 'sent', items: [{ label: 'Upgrade', amount: 2000, amountC: 200000 }], total: 2000, totalC: 200000, payments: pays, t: T0 },
      updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, byUid: U.builder, at: firebase.firestore.Timestamp.fromMillis(T0), appV: '2.574.0' });
    await inv('vI', [{ id: 'pmA', amount: 500, amountC: 50000, date: '2026-11-02', note: 'deposit' }]);
    await inv('vL', [{ amount: 400, date: '2026-10-01', note: 'check 1001' }, { amount: 400, date: '2026-10-01', note: 'check 1001' }]);
    /* 2.578.0: an invoice with no payments yet (the void race), and a booking (B1) */
    await S.collection('inv').doc('vR').set({ data: { id: 'vR', no: 'INV-006', title: 'Allowance overage', status: 'sent', items: [{ label: 'Tile overage', amount: 900, amountC: 90000 }], total: 900, totalC: 90000, payments: [], t: T0 },
      updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder, byUid: U.builder, at: firebase.firestore.Timestamp.fromMillis(T0), appV: '2.574.0' });
    await S.collection('bk').doc('b1').set({ data: { id: 'b1', subName: 'Clearwater Plumbing', trade: 'plumb', start: '2031-05-01', end: '2031-05-02', status: 'requested' }, updatedAt: T0, updatedBy: 'dev-seed', updatedByUid: U.builder });
  });
}
async function server(env, sub, id) {
  let out = null;
  await env.withSecurityRulesDisabled(async ctx => { const r = ctx.firestore().collection('sites').doc(sub ? SITE + '/' + sub + '/' + id : SITE); const d = await r.get(); out = d.exists ? d.data() : null; });
  return out;
}
async function serverAll(env, sub) {
  const out = {};
  await env.withSecurityRulesDisabled(async ctx => { const s = await ctx.firestore().collection('sites').doc(SITE).collection(sub).get(); s.docs.forEach(d => { out[d.id] = d.data(); }); });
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
      set: (r, d, o) => { e.path = r._p; e.data = show(d); if (o) tx.set(r._ref, toNode(d), o); else tx.set(r._ref, toNode(d)); },
      delete: r => { e.path = r._p; e.data = null; tx.delete(r._ref); } }))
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
const refused = ws => ws.filter(e => e.ok === false);

const recs = ws => ws.filter(e => e.path !== 'sites/' + SITE);
const houseW = ws => ws.filter(e => e.path === 'sites/' + SITE);
const desc = ws => ws.map(e => (e.ok ? 'ok ' : 'REFUSED ') + e.op + ' ' + e.path);
const P_ = "state.projects.find(function(x){return String(x.id)==='" + SITE + "';})";
const byCap = (all, cap) => Object.keys(all).filter(k => all[k].data && all[k].data.cap === cap);
const HO = { role: 'client', site: SITE, name: 'Ana Ruiz', mode: 'real', auth: { uid: U.home } };
const CR = { role: 'subs', name: 'Clearwater Plumbing', mode: 'real', auth: { uid: U.crew }, member: { role: 'sub', siteId: SITE, name: 'Clearwater Plumbing', trade: 'plumb', subId: 's1' } };
const BU = { role: 'builder', name: 'Dean Walsh', owner: true, mode: 'real', auth: { uid: U.builder } };
const MATE = { role: 'builder', name: 'Pat Teammate', mode: 'real', auth: { uid: U.mate }, gates: { moneyCo: true, moneyJob: true } };
const ENTRY = cap => `state.activeId='${SITE}';resetSheet();openSheet(false);_fieldNote=false;document.getElementById('caption').value=${JSON.stringify(cap)};save()`;

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-plumb-rules',
    firestore: { host: '127.0.0.1', port: 8088, rules: fs.readFileSync(path.resolve(RULES), 'utf8') } });
  const sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.resolve(RULES))).digest('hex').slice(0, 16);
  log('rules: ' + RULES + ' (' + (NEWRULES ? 'new: main, 2.575.0, not yet published' : 'old: live today, 2.574.0') + ', sha256 ' + sha + ')');
  log('app: ' + APPV + (OLDAPP ? ' (before 2.576.0: the expectations below are the bugs)' : ''));
  await seed(env);

  /* ================= notes: crew, then homeowner with no builder between (issue 2), then builder ================= */
  const cr = await phone(env, { who: 'crew', uid: U.crew, deviceId: 'dev-crew', session: CR });
  let w = await act(cr, ENTRY('Rough-in done, pressure test at 2'));
  const cNew = w.find(e => /\/items\//.test(e.path) && e.op === 'set');
  const cId = cNew ? cNew.path.split('/').pop() : null;
  if (OLDAPP) check('BUG on 2.575.0 (issue 1): the crew phone tries the house record after a note and is refused (Not saved)', houseW(w).some(e => e.ok === false), desc(w));
  else {
    check('crew New entry: accepted, numbered in the crew range, and NO house write at all (issue 1)', !!cNew && cNew.ok && Number(cId) >= OWNMIN && houseW(w).length === 0 && cr.$('Sync.refusedCount()') === 0, desc(w));
    check('crew: the pill is not "Not saved"', !/Not saved/.test(cr.$("(function(){var e=document.querySelector('.syncpill');return e?e.textContent:'';})()")));
  }
  w = await act(cr, `Data.updateItem('${SITE}',4,{cap:'note 4, edited by its crew'})`);
  check('crew edits its own older note (no byUid): accepted', recs(w).some(e => /\/items\/4$/.test(e.path) && e.ok) && recs(w).every(e => e.ok), desc(w));
  cr.close();
  const ho = await phone(env, { who: 'homeowner', uid: U.home, deviceId: 'dev-ho', session: HO });
  w = await act(ho, `state.activeId='${SITE}';openIdea();document.getElementById('iNote').value='Cedar on the porch ceiling';ideaPhotoId=null;submitIdea()`);
  const hNew = w.find(e => /\/items\//.test(e.path) && e.op === 'set');
  if (OLDAPP) check('BUG on 2.575.0 (issue 2): the homeowner\'s idea takes the crew note\'s number (' + cId + ') and is refused as an edit of it', !!hNew && hNew.ok === false && hNew.path.split('/').pop() === cId, desc(w));
  else check('homeowner idea right after the crew note (no builder between): accepted under its own number, nothing refused (issue 2)', !!hNew && hNew.ok && Number(hNew.path.split('/').pop()) >= OWNMIN && hNew.path.split('/').pop() !== cId && w.every(e => e.ok) && houseW(w).length === 0, desc(w));
  w = await act(ho, `Data.updateItem('${SITE}',5,{cap:'note 5, edited by the homeowner'})`);
  check('homeowner edits their own older note: accepted', recs(w).some(e => /\/items\/5$/.test(e.path) && e.ok) && recs(w).every(e => e.ok), desc(w));
  if (!OLDAPP) {
    /* a homeowner phone from before 2.576.0 holding a note numbered 21, which is a crew note the homeowner cannot see */
    w = await act(ho, `(function(){var p=${P_};p.items.unshift({id:21,cap:'homeowner note stuck under 21',area:'Whole House',crew:'',issue:true,status:'open',sw:'clay',t:Date.now(),day:0,client:true,by:'Ana Ruiz',byUid:'${U.home}'});persistLocalOnly();})()`);
    await sleep(800); await quiet(ho);
    const all = await serverAll(env, 'items'); const k = byCap(all, 'homeowner note stuck under 21');
    check('field repair: the homeowner\'s note numbered like an unseen crew note is refused once, then accepted under their own number; the crew\'s note 21 untouched; nothing left Not saved',
      k.length === 1 && Number(k[0]) >= OWNMIN && all['21'].data.cap === 'crew note numbered 21' && ho.$('Sync.refusedCount()') === 0 && w.filter(e => e.ok === false).length <= 1, desc(w).concat([k]));
  }
  ho.close();
  const bu = await phone(env, { who: 'builder', uid: U.builder, deviceId: 'dev-bu', session: BU });
  w = await act(bu, ENTRY('Framing inspection booked'));
  let all = await serverAll(env, 'items');
  const bk = byCap(all, 'Framing inspection booked');
  if (OLDAPP) check('BUG on 2.575.0 (N1): the builder\'s next note takes the crew\'s number and never reaches the server', bk.length === 0, desc(w));
  else check('builder\'s next note: its own number (builder range), accepted, on the server; the crew\'s note untouched', bk.length === 1 && Number(bk[0]) < OWNMIN && w.every(e => e.ok) && all[cId] && all[cId].data.cap === 'Rough-in done, pressure test at 2', desc(w).concat(bk));
  if (!OLDAPP) {
    w = await act(bu, `(function(){var p=${P_};p.items.unshift({id:20,cap:'builder note stuck under 20',area:'Whole House',crew:'',issue:false,sw:'dove',t:Date.now(),day:0,share:false,by:'Dean Walsh'});persistLocalOnly();})()`);
    all = await serverAll(env, 'items'); const k = byCap(all, 'builder note stuck under 20');
    check('field repair: a builder phone holding its note under a crew note\'s number sends it under a new number; accepted; the crew\'s note 20 untouched', k.length === 1 && Number(k[0]) > 21 && Number(k[0]) < OWNMIN && all['20'].data.cap === 'crew note numbered 20' && w.every(e => e.ok), desc(w).concat(k));
  }

  /* ================= money with no signal ================= */
  const mate = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mate', session: MATE });
  await bu.off();
  bu.$(`(function(){Object.keys(_moneyTapAt).forEach(function(k){delete _moneyTapAt[k];});openInvoiceDetail('${SITE}','vI','builder');document.getElementById('invPayAmt').value='300';invAddPayment('${SITE}','vI');invAddPayment('${SITE}','vI');})();true`);
  await sleep(600);
  const loc0 = JSON.parse(bu.$(`JSON.stringify((${P_}.invoices.find(function(v){return v.id==='vI';})||{}).payments||[])`));
  check('no signal: a double tap on Add payment records one $300 payment on the phone', loc0.length === 2 && loc0[1].amount === 300, loc0);
  /* the teammate records $700 on the same invoice meanwhile (signal) */
  w = await act(mate, `(function(){Object.keys(_moneyTapAt).forEach(function(k){delete _moneyTapAt[k];});openInvoiceDetail('${SITE}','vI','builder');document.getElementById('invPayAmt').value='700';invAddPayment('${SITE}','vI');})()`);
  check('teammate\'s $700 payment: accepted', w.some(e => /\/inv\/vI$/.test(e.path) && e.ok) && w.every(e => e.ok), desc(w));
  mate.close();
  /* the builder opens Void on its own $300 with no signal */
  const opened = bu.$(`(function(){openInvoiceDetail('${SITE}','vI','builder');var b=[].filter.call(document.querySelectorAll('button'),function(x){return /invVoidPayment/.test(x.getAttribute('onclick')||'')&&x.parentNode&&x.parentNode.textContent.indexOf('$300.00')>=0;})[0];if(!b)return false;b.click();return document.getElementById('promptScrim').classList.contains('show');})()`);
  const n0 = bu.W.length;
  await bu.on(); await sleep(1500); await quiet(bu);
  const mid = JSON.parse(bu.$(`JSON.stringify(((${P_}.invoices.find(function(v){return v.id==='vI';})||{}).payments||[]).map(function(x){return x.amount;}))`));
  const srvMid = ((await server(env, 'inv', 'vI')) || { data: {} }).data.payments || [];
  if (OLDAPP) check('BUG on 2.575.0: signal back, the pull replaced the invoice and the $300 recorded with no signal is gone (phone and server)', mid.indexOf(300) < 0 && !srvMid.some(x => x.amount === 300), { mid, srv: srvMid.map(x => x.amount) });
  else check('signal back: the pull merges (500, 700, then this phone\'s 300) and the merged invoice is accepted by the rules', JSON.stringify(mid) === '[500,700,300]' && JSON.stringify(srvMid.map(x => x.amount)) === '[500,700,300]' && bu.W.slice(n0).every(e => e.ok), { mid, srv: srvMid.map(x => x.amount), w: desc(bu.W.slice(n0)) });
  if (opened && !OLDAPP) {
    const n1 = bu.W.length;
    bu.$("document.getElementById('promptInput').value='Wrong amount';confirmPrompt();true");
    await sleep(600); try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bu);
    const sp = (await server(env, 'inv', 'vI')).data.payments;
    check('A: the void lands on the $300 the box showed (by id), accepted by the rules; $500 and $700 untouched', sp.length === 3 && sp.filter(x => x.voidedAt).length === 1 && sp.find(x => x.amount === 300).voidReason === 'Wrong amount' && bu.W.slice(n1).every(e => e.ok), { sp, w: desc(bu.W.slice(n1)) });
  } else if (!OLDAPP) check('void prompt opened on the $300', false, opened);
  /* an older payment with no id */
  bu.$("try{closePrompt();}catch(e){}true");
  const opened2 = bu.$(`(function(){openInvoiceDetail('${SITE}','vL','builder');var b=[].filter.call(document.querySelectorAll('button'),function(x){return /invVoidPayment/.test(x.getAttribute('onclick')||'')&&x.parentNode&&x.parentNode.textContent.indexOf('$400.00')>=0;})[0];if(!b)return false;b.click();return true;})()`);
  const n2 = bu.W.length;
  bu.$("document.getElementById('promptInput').value='Entered twice';confirmPrompt();true");
  await sleep(600); try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bu);
  const sl = (await server(env, 'inv', 'vL')).data.payments;
  if (OLDAPP) check('BUG on 2.575.0: voiding a payment with no id adds a voided copy (3 payments) and the $400 still counts', opened2 && sl.length === 3, { sl, w: desc(bu.W.slice(n2)) });
  else check('A: a payment with no id voids through the merge: still 2 payments, 1 voided, no id stamped, accepted', opened2 && sl.length === 2 && sl.filter(x => x.voidedAt).length === 1 && sl.every(x => x.id == null) && bu.W.slice(n2).every(e => e.ok), { sl, w: desc(bu.W.slice(n2)) });
  check('builder: nothing left "Not saved"', bu.$('Sync.refusedCount()') === 0, JSON.parse(bu.$('JSON.stringify(Sync._refused)')));

  /* ================= 2.578.0 (break-it fixes A): the same real SDK and rules ================= */
  if (!OLDAPP) {
    /* R1: this phone records $250 with no signal; the teammate (who saw no payment) voids the invoice meanwhile */
    await bu.off();
    bu.$(`(function(){try{closePrompt();closeInfo();}catch(e){}Object.keys(_moneyTapAt).forEach(function(k){delete _moneyTapAt[k];});openInvoiceDetail('${SITE}','vR','builder');document.getElementById('invPayAmt').value='250';document.getElementById('invPayNote').value='check 3300';invAddPayment('${SITE}','vR');})();true`);
    await sleep(600);
    const m2 = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mate2', session: MATE });
    w = await act(m2, `(function(){invVoid('${SITE}','vR');document.getElementById('promptInput').value='Billed to the wrong house';confirmPrompt();})()`);
    check('2.578.0 R1: the teammate\'s Void (no payment seen) is accepted', w.some(e => /\/inv\/vR$/.test(e.path) && e.ok) && w.every(e => e.ok) && (await server(env, 'inv', 'vR')).data.status === 'void', desc(w));
    m2.close();
    const r0 = bu.W.length;
    await bu.on(); await sleep(1500); await quiet(bu); try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bu);
    const vR = (await server(env, 'inv', 'vR')).data, pm = await serverAll(env, 'pmts');
    const loose = Object.keys(pm).map(k => pm[k].data).filter(x => x && x.amount === 250);
    const rw = bu.W.slice(r0);
    if (OLD578) check('BUG on 2.577.0 (R1, two phones): signal back, the $250 lands on the void invoice (accepted by the rules), and it stops counting as received', vR.status === 'void' && (vR.payments || []).some(x => x.amount === 250) && loose.length === 0 && JSON.parse(bu.$(`JSON.stringify(billingSummary(${P_}).paid)`)) < 250 + 3000, { vR: vR.payments, pm, w: desc(rw) });
    else check('2.578.0 R1: signal back, the void stands, the $250 stays off the void invoice and goes up once as a loose payment "check 3300 · INV-006"; every write accepted (pmts create, inv merge)',
      vR.status === 'void' && (vR.payments || []).length === 0 && loose.length === 1 && loose[0].label === 'check 3300 \u00b7 INV-006' && rw.length > 0 && rw.every(e => e.ok) && rw.some(e => /\/pmts\//.test(e.path) && e.ok) && bu.$('Sync.refusedCount()') === 0, { vR: vR.payments, pm, w: desc(rw) });
    /* B1: this phone moves a booking's dates with no signal; the teammate confirms the same booking meanwhile */
    await bu.off();
    bu.$(`(function(){var b=${P_}.bookings.find(function(x){return x.id==='b1';});b.start='2031-05-08';b.end='2031-05-09';persist();})();true`);
    await sleep(600);
    const m3 = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mate3', session: MATE });
    w = await act(m3, `(function(){var b=${P_}.bookings.find(function(x){return x.id==='b1';});b.status='confirmed';persist();})()`);
    check('2.578.0 B1: the teammate\'s change to the booking is accepted', w.some(e => /\/bk\/b1$/.test(e.path) && e.ok) && w.every(e => e.ok), desc(w));
    m3.close();
    const b0 = bu.W.length; bu.$('__toasts.length=0;true');
    await bu.on(); await sleep(1500); await quiet(bu); try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bu);
    const bS = (await server(env, 'bk', 'b1')).data; all = await serverAll(env, 'items');
    const bN = Object.keys(all).filter(k => /^Your version: Clearwater Plumbing May 8, 2031 to May 9, 2031/.test(all[k].data.cap || ''));
    const bw = bu.W.slice(b0), bt = JSON.parse(bu.$('JSON.stringify(__toasts)'));
    if (OLD578) check('BUG on 2.577.0 (B1): the phone\'s new booking dates are dropped without a word (server copy wins, no note)', bS.start === '2031-05-01' && bS.status === 'confirmed' && bN.length === 0 && !bt.some(x => /booking/.test(x)), { bS, bt, w: desc(bw) });
    else check('2.578.0 B1: the server\'s booking stays (confirmed, May 1), the phone\'s dates are a builders-only Field Note on the server (accepted), with the toast',
      bS.start === '2031-05-01' && bS.status === 'confirmed' && bN.length === 1 && JSON.stringify(all[bN[0]].data.see) === '[]' && bw.every(e => e.ok) && bt.indexOf('Someone else changed this booking too. Your dates are saved in Field Notes.') >= 0, { bS, bN, bt, w: desc(bw) });
    /* note numbers: two builder phones each make a NEW note numbered 500 (this one with no signal) */
    await bu.off();
    bu.$(`(function(){${P_}.nextId=500;})();` + ENTRY('Window delivery is Tuesday') + ';true');
    await sleep(800);
    const m4 = await phone(env, { who: 'teammate', uid: U.mate, deviceId: 'dev-mate4', session: MATE });
    w = await act(m4, `(function(){${P_}.nextId=500;})();` + ENTRY('Dumpster swap Friday'));
    check('2.578.0 notes: the teammate\'s new note 500 is accepted', w.some(e => /\/items\/500$/.test(e.path) && e.ok) && w.every(e => e.ok), desc(w));
    m4.close();
    const nn0 = bu.W.length; bu.$('__toasts.length=0;true');
    await bu.on(); await sleep(1500); await quiet(bu); try { await bu.w.$eval('Sync.pushAll()'); } catch (e) {} await quiet(bu);
    all = await serverAll(env, 'items'); const nt = JSON.parse(bu.$('JSON.stringify(__toasts)'));
    const mine = Object.keys(all).filter(k => all[k].data.cap === 'Window delivery is Tuesday'), pre = Object.keys(all).filter(k => /^Your version: Window delivery is Tuesday/.test(all[k].data.cap || ''));
    if (OLD578) check('BUG on 2.577.0 (notes): this phone\'s different note goes up as "Your version: …" with "Someone else changed this note too."', pre.length === 1 && nt.some(x => /Someone else changed this note too/.test(x)), { mine, pre, nt });
    else check('2.578.0 notes: both notes on the server, this phone\'s as an ordinary note under a new builder number, no "Your version", no toast; accepted',
      all['500'] && all['500'].data.cap === 'Dumpster swap Friday' && mine.length === 1 && mine[0] !== '500' && Number(mine[0]) < OWNMIN && pre.length === 0 && !nt.some(x => /changed this note too/.test(x)) && bu.W.slice(nn0).every(e => e.ok), { mine, pre, nt, w: desc(bu.W.slice(nn0)) });
    check('builder: nothing left "Not saved" after the 2.578.0 cases', bu.$('Sync.refusedCount()') === 0, JSON.parse(bu.$('JSON.stringify(Sync._refused)')));
  }
  bu.close();

  fs.writeFileSync(path.join(OUT, 'log.txt'), LOG.join('\n') + '\n');
  const bad = results.filter(r => !r.ok);
  log(`offline4replay [rules ${NEWRULES ? 'new' : 'old'}, app ${APPV}]: ${results.length - bad.length}/${results.length} checks passed`);
  await env.cleanup();
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('harness error', e); process.exit(1); });
