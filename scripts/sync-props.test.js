'use strict';
/* scripts/sync-props.test.js: property tests for the offline outbox and the keep-both merge (audit section 2.4, target 1).

   Offline sync is where the same kind of bug kept coming back (2.530, 2.560, 2.576, 2.578, 2.580), one fix at a time.
   This test does not replay one story. fast-check makes up 1,000 random sequences of what a bad signal does to two
   builder phones (Dean and Pat) on two houses, plays each one through the REAL app (app/plumb.html in jsdom) on the fake
   Firestore with a network (scripts/netfake.cjs), and checks four promises after every sequence:

     (a) no edit is lost: every edit nobody knowingly replaced is on the server at the end, as the record itself or as a
         keep-both copy, and a merged day log names the person who wrote the merged part;
     (b) replaying a write gives the same result: the same sequence with lost acks and writes delivered twice ends with
         the same server records as the sequence without them;
     (c) every house with unsent work is pushed on reconnect: after a phone gets its signal back, the server holds what
         the phone holds, for every house;
     (d) a cleared field clears on every phone: when the last word on a stage window is a clear, the server and every
         phone have no window (and, generally, every phone ends up agreeing with the server).

   The commands: edit a note, add a note, write the day's log (replace or add to it), set or clear the framing window,
   lose signal (or a bad signal: the phone shows bars but nothing gets through), get signal back (a normal or a slow tower,
   where queued writes land before the pull), lose the next ack, deliver the next write twice. Only one phone is open at a
   time (netfake.cjs runs one page): switching phones closes the app on one and opens it on the other, the way the sim's
   phones work. A closed phone keeps its local copy, its sync base and the writes its Firestore SDK had queued.

   When a property fails, fast-check shrinks the sequence to a short one and prints it with the seed to replay it:
     PROPS_RUNS=200 PROPS_SEED=123 node scripts/sync-props.test.js
   APP_HTML=/path/to/plumb.html runs the same checks on another copy of the app (an old version, or a planted bug).
   Nothing in the app is changed or stubbed beyond what the sim's own netfake sections stub (init, heartbeat, toast). */
process.env.TZ = 'UTC';
const fc = require('fast-check');
const { boot, run } = require('./lib/appclock.cjs');
const NETFAKE = require('./netfake.cjs');

const RUNS = Number(process.env.PROPS_RUNS || 1000);
const SEED = process.env.PROPS_SEED ? Number(process.env.PROPS_SEED) : undefined;
const HTML = process.env.APP_HTML || undefined;
const DAY = '2031-03-04', LOGKEY = 'd20310304', STAGE = 'framing', HOUSES = ['p1', 'p2'];
const PHONES = {
  A: { uid: 'uB', name: 'Dean', sess: { role: 'builder', name: 'Dean', owner: true, auth: { uid: 'uB' } } },
  B: { uid: 'uB2', name: 'Pat', sess: { role: 'builder', name: 'Pat', auth: { uid: 'uB2' } } },
};
const NAMES = Object.values(PHONES).map(p => p.name);
const SETTLE = 2500, RECONNECT = 30000;   /* virtual ms: a push is 650 ms after a save; the stuck guard retries every 8 s, 3 times */

/* ---------- the page: one jsdom window, reused for every sequence ---------- */
let w = null;
const $ = c => w.$eval(c);
const J = c => JSON.parse($('JSON.stringify(' + c + ')'));
async function page() {
  w = boot({ html: HTML });
  await run(w, 1500);
  w.localStorage.setItem('plumb.mode', 'real');
  $(NETFAKE);
  /* as the sim's netfake sections: navigator.onLine follows the fake network, or F.os (a bad signal shows bars) */
  Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => (w.__F.os !== undefined ? !!w.__F.os : !!w.__F.net) });
  $("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};window.__toasts=[];toast=function(m){__toasts.push(String(m));};appMode=function(){return 'real';};true");
  /* A closed app's promises never come back (its JavaScript is gone), but the writes its Firestore SDK queued stay queued
     and go out when the signal returns (enablePersistence). netfake keeps one page, so every write's promise is tied to the
     phone that was open when it started: once that phone is closed, the promise never settles. */
  $(`(function(){var F=__F;F.gen=0;
    var guard=function(p){var g=F.gen;return p.then(function(v){return g===F.gen?v:new Promise(function(){});},function(e){return g===F.gen?Promise.reject(e):new Promise(function(){});});};
    var wrapColl=function(c){var o=Object.assign({},c);o.doc=function(id){return wrapRef(c.doc(id));};return o;};
    var wrapRef=function(r){var o=Object.assign({},r);o.set=function(d,x){return guard(r.set(d,x));};o.update=function(d){return guard(r.update(d));};
      o.delete=function(){return guard(r.delete());};o.get=function(){return guard(r.get());};o.collection=function(s){return wrapColl(r.collection(s));};return o;};
    var oc=F.db.collection;F.db.collection=function(n){return wrapColl(oc.call(F.db,n));};
    window.__P=function(sid){return (state.projects||[]).find(function(x){return String(x.id)===sid;});};
    /* what this phone holds, and what the server holds, in the same shape */
    window.__view=function(){var out={};${JSON.stringify(HOUSES)}.forEach(function(sid){var p=__P(sid);if(!p){out[sid]=null;return;}
      out[sid]={notes:(p.items||[]).filter(Boolean).map(function(i){return {id:String(i.id),cap:String(i.cap||''),by:i.by||''};}),
        log:((p.logs||[]).find(function(l){return l&&l.date==='${DAY}';})||{}).text||null,win:(p.schedule||{}).${STAGE}||null};});return out;};
    window.__srv=function(){var out={};${JSON.stringify(HOUSES)}.forEach(function(sid){var s=F.srv[sid];if(!s||!s.doc){out[sid]=null;return;}
      var it=s.colls.items||{},lg=(s.colls.logs||{})['${LOGKEY}'];
      out[sid]={notes:Object.keys(it).filter(function(k){return it[k]&&it[k].data;}).map(function(k){var d=it[k].data;return {id:String(k),cap:String(d.cap||''),by:d.by||''};}),
        log:(lg&&lg.data&&lg.data.text)||null,win:((s.doc.meta||{}).schedule||{}).${STAGE}||null};});return out;};
    window.__keepCap=function(sid,v){var p=__P(sid);return schedKeepCap(p,'${STAGE}',v);};
    return true;})()`);
}

/* ---------- one sequence ---------- */
const WIN0 = { start: Date.parse('2031-06-02T08:00:00Z'), end: Date.parse('2031-06-06T17:00:00Z') };
function seedServer() {
  $(`(function(){var F=__F;F.srv={};F.phones={};F.cur=null;F.rules='new';F.net=true;F.os=undefined;F.held=[];F.lostAck=0;F.dup=0;F.refuse=null;F.waitNet=[];
    var mem={uB:'builder',uB2:'builder'};
    ${JSON.stringify(HOUSES)}.forEach(function(sid,hi){
      var meta={id:sid,name:(hi+7)+' Prop Ln',street:(hi+7)+' Prop Ln',nextId:10,t:1,phase:'framing',subs:[],stageDone:{},members:mem,memberInfo:{uB2:{name:'Pat'}}};
      if(hi===0)meta.schedule={${STAGE}:${JSON.stringify(WIN0)}};
      F.site(sid).doc={mode:'live',id:sid,meta:meta,members:mem,memberUids:Object.keys(mem),updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'};
      var it=F.site(sid).colls.items={};[1,2,3].forEach(function(i){it[i]={data:{id:i,cap:'seed note '+i,area:'Whole House',crew:'',issue:false,t:i,day:0,by:'Dean',share:false,see:[]},updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'};});
      F.site(sid).colls.logs={};
      if(hi===0)F.site(sid).colls.logs['${LOGKEY}']={data:{date:'${DAY}',t:1,text:'[seed]',share:false,see:[]},updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'};});
    return true;})()`);
}
/* a new app instance on this phone: the page's own timers and flags start over (they belong to the closed app) */
const RESET_PAGE = 'clearTimeout(syncTimer);clearTimeout(_stuckTimer);_syncBusy=false;_syncAgain=false;_stuckN=0;_pillUnsent=false;__toasts.length=0;';

function Run(cmds, label) {
  const R = { cur: null, ph: { A: { net: 'on', held: [] }, B: { net: 'on', held: [] } }, edits: [], tok: 0, label, problems: [] };
  return R;
}
async function closeCur(R) {
  if (!R.cur) return;
  $('(function(){window.__parkHeld=__F.held;__F.held=[];__F.park();__F.gen++;return true;})()');
  R.ph[R.cur].held = w.__parkHeld; w.__parkHeld = null;
  R.cur = null;
}
async function use(R, k) {
  if (R.cur === k) return;
  await closeCur(R);
  const ph = R.ph[k], P = PHONES[k];
  w.__openHeld = ph.held; ph.held = [];
  $(`(function(){${RESET_PAGE}var F=__F;F.gen++;F.net=${ph.net === 'on'};F.os=${ph.net === 'flaky' ? 'true' : 'undefined'};F.held=window.__openHeld;window.__openHeld=null;
    F.phone(${JSON.stringify(k)},${JSON.stringify(P.uid)},${JSON.stringify(P.sess)});state.activeId='p1';
    Promise.resolve(Sync.pushAll()).catch(function(){});return true;})()`);   /* the app's own open path: subscribe, then pushAll */
  R.cur = k;
  await run(w, SETTLE);
}
const localCap = (sid, n) => J(`(function(){var p=__P('${sid}');var i=p&&(p.items||[]).find(function(x){return x&&x.id===${n};});return i?String(i.cap||''):null;})()`);
const localLog = sid => J(`(function(){var p=__P('${sid}');var l=p&&(p.logs||[]).find(function(x){return x&&x.date==='${DAY}';});return l?String(l.text||''):'';})()`);
const localWin = sid => J(`(function(){var p=__P('${sid}');return (p&&(p.schedule||{}).${STAGE})||null;})()`);
const sameView = (a, b) => JSON.stringify(normView(a)) === JSON.stringify(normView(b));
function normView(v) {
  const o = {};
  for (const sid of HOUSES) {
    const h = v && v[sid];
    o[sid] = h ? { notes: h.notes.map(n => n.id + '=' + n.cap).sort(), log: h.log || null, win: h.win ? [h.win.start, h.win.end] : null } : null;
  }
  return o;
}

async function step(R, c) {
  const P = c.ph && PHONES[c.ph];
  if (c.t === 'note') {
    await use(R, c.ph);
    const prev = localCap(c.sid, c.n);
    if (prev === null) { R.problems.push('harness: note ' + c.n + ' missing on ' + P.name + ' before an edit'); return; }
    const text = '[n' + (++R.tok) + ']';
    $(`state.activeId='${c.sid}';Data.updateItem('${c.sid}',${c.n},{cap:${JSON.stringify(text)}});true`);
    R.edits.push({ kind: 'note', ph: c.ph, sid: c.sid, n: c.n, text, prev });
    await run(w, c.fast ? 100 : SETTLE);
  } else if (c.t === 'add') {
    await use(R, c.ph);
    const text = '[a' + (++R.tok) + ']';
    $(`(function(){state.activeId='${c.sid}';resetSheet();openSheet(false);_fieldNote=false;document.getElementById('caption').value=${JSON.stringify(text)};save();return true;})()`);
    await run(w, SETTLE);
    const made = J(`(__P('${c.sid}').items||[]).filter(function(i){return i&&i.cap===${JSON.stringify(text)};}).length`);
    if (made !== 1) R.problems.push('harness: New entry ' + text + ' was not saved on ' + P.name + ' (' + made + ')');
    R.edits.push({ kind: 'add', ph: c.ph, sid: c.sid, text });
  } else if (c.t === 'log') {
    await use(R, c.ph);
    const prev = localLog(c.sid);
    const tk = '[L' + (++R.tok) + ']';
    const text = c.append && prev ? prev + ' ' + tk : tk;
    $(`state.activeId='${c.sid}';Data.saveLog('${DAY}',${JSON.stringify(text)});true`);
    R.edits.push({ kind: 'log', ph: c.ph, sid: c.sid, text, prev, tk });
    await run(w, c.fast ? 100 : SETTLE);
  } else if (c.t === 'win') {
    await use(R, c.ph);
    const prev = localWin(c.sid);
    if (c.day == null) {
      if (!prev) return;   /* nothing to clear: the prompt offers no clear */
      $(`(function(){state.activeId='${c.sid}';setStageWindow('${c.sid}','${STAGE}');document.getElementById('promptInput').value='';confirmPrompt();return true;})()`);
    } else {
      const d = '2031-06-' + String(c.day).padStart(2, '0');
      $(`(function(){state.activeId='${c.sid}';setStageWindow('${c.sid}','${STAGE}');document.getElementById('promptInput').value='${d}';confirmPrompt();document.getElementById('promptInput').value='';confirmPrompt();return true;})()`);
    }
    const val = localWin(c.sid);
    R.edits.push({ kind: 'win', ph: c.ph, sid: c.sid, val, prev });
    await run(w, SETTLE);
  } else if (c.t === 'off') {
    await use(R, c.ph);
    $(`__F.offline();${c.flaky ? '__F.os=true;' : ''}true`);
    R.ph[c.ph].net = c.flaky ? 'flaky' : 'off';
    await run(w, 200);
  } else if (c.t === 'on') {
    await use(R, c.ph);
    $(`__F.online(${c.slow ? '{writesFirst:true}' : ''});window.dispatchEvent(new Event('online'));true`);
    R.ph[c.ph].net = 'on';
    await run(w, RECONNECT);
    /* (c) the house this phone holds is the house on the server: everything unsent went up, everything new came down */
    const mine = J('__view()'), srv = J('__srv()');
    if (!sameView(mine, srv)) R.problems.push('(c) after ' + P.name + ' got signal back, the phone and the server differ: phone ' + JSON.stringify(normView(mine)) + ' server ' + JSON.stringify(normView(srv)));
  } else if (c.t === 'lostAck') {
    $('__F.lostAck=1;true');
  } else if (c.t === 'dup') {
    $('__F.dup=1;true');
  }
}

/* every phone gets signal and opens twice, so everything that can go up has, and every phone has pulled the result */
async function quiesce(R) {
  $('__F.lostAck=0;__F.dup=0;true');
  for (const k of ['A', 'B', 'A', 'B']) {
    await use(R, k);
    if (R.ph[k].net !== 'on') { $(`__F.online();window.dispatchEvent(new Event('online'));true`); R.ph[k].net = 'on'; }
    await run(w, RECONNECT);
  }
  const views = {};
  for (const k of ['A', 'B']) { await use(R, k); await run(w, SETTLE); views[k] = J('__view()'); }
  await closeCur(R);
  return { srv: J('__srv()'), views };
}

async function play(cmds, label) {
  const R = Run(cmds, label);
  await closeCur(R);
  $(RESET_PAGE + 'true');
  seedServer();
  for (const c of cmds) await step(R, c);
  const end = await quiesce(R);
  R.end = end;
  R.thrown = w.__thrown.splice(0).concat(w.__clk.errs.splice(0));
  return R;
}

/* ---------- the invariants ---------- */
const NOTE_COPY = 'Your version: ';
function checkLost(R) {
  const out = [], srv = R.end.srv;
  /* notes: an edit is knowingly replaced when a later edit of the same note was made on a phone that held its text */
  const notes = R.edits.filter(e => e.kind === 'note');
  for (const e of notes) {
    const replaced = notes.some(f => f !== e && f.sid === e.sid && f.n === e.n && f.prev === e.text);
    if (replaced) continue;
    const h = srv[e.sid];
    const asIs = h.notes.filter(x => x.id === String(e.n) && x.cap === e.text);
    const copies = h.notes.filter(x => x.cap === NOTE_COPY + e.text);
    if (!asIs.length && !copies.length) out.push('(a) ' + PHONES[e.ph].name + "'s edit " + e.text + ' of note ' + e.n + ' on ' + e.sid + ' is gone from the server: ' + JSON.stringify(h.notes.filter(x => x.id === String(e.n) || x.cap.startsWith(NOTE_COPY))));
    if (asIs.length + copies.length > 1) out.push('(a) ' + e.text + ' (note ' + e.n + ', ' + e.sid + ') is on the server ' + (asIs.length + copies.length) + ' times');
    for (const cp of copies) if (cp.by !== PHONES[e.ph].name) out.push('(a) the keep-both copy of ' + PHONES[e.ph].name + "'s edit " + e.text + ' (note ' + e.n + ', ' + e.sid + ') is signed "' + cp.by + '", not by its writer');
  }
  /* a new note is on the server exactly once (kept under a new number if another phone used the same one) */
  for (const e of R.edits.filter(x => x.kind === 'add')) {
    const n = srv[e.sid].notes.filter(x => x.cap === e.text || x.cap === NOTE_COPY + e.text).length;
    if (n !== 1) out.push('(a) the new note ' + e.text + ' by ' + PHONES[e.ph].name + ' on ' + e.sid + ' is on the server ' + n + ' times');
  }
  /* day logs: every piece of text stays unless a phone that held it replaced the log; a merged part names its writer */
  for (const sid of HOUSES) {
    const logs = R.edits.filter(e => e.kind === 'log' && e.sid === sid);
    const text = srv[sid].log || '';
    for (const e of logs) {
      const removed = logs.some(f => f !== e && f.prev.includes(e.tk) && !f.text.includes(e.tk));
      if (!removed && !text.includes(e.tk)) out.push('(a) ' + PHONES[e.ph].name + "'s day log text " + e.tk + ' on ' + sid + ' is gone from the server: ' + JSON.stringify(text));
    }
    const parts = text.split(/\n\n(?=[^\n:]+: )/).slice(1);
    for (const part of parts) {
      const who = part.slice(0, part.indexOf(': '));
      const wrote = logs.filter(e => part.includes(e.tk)).map(e => PHONES[e.ph].name);
      if (!NAMES.includes(who) || (wrote.length && !wrote.includes(who))) out.push('(a) a merged day log part on ' + sid + ' is signed "' + who + '" but was written by ' + JSON.stringify([...new Set(wrote)]) + ': ' + JSON.stringify(text));
    }
  }
  /* stage window: the last word on it (each phone's change nobody knowingly replaced) is the window, or a keep-both note */
  for (const sid of HOUSES) {
    const wins = R.edits.filter(e => e.kind === 'win' && e.sid === sid);
    const sw = srv[sid].win;
    for (const e of wins) {
      const replaced = wins.some(f => f !== e && JSON.stringify(f.prev) === JSON.stringify(e.val) && JSON.stringify(f.val) !== JSON.stringify(e.val));
      if (replaced) continue;
      if (JSON.stringify(sw) === JSON.stringify(e.val)) continue;
      const kept = srv[sid].notes.some(x => x.cap.startsWith(NOTE_COPY) && x.cap.includes(R.keepCap(sid, e.val)));
      if (!kept) out.push('(a) ' + PHONES[e.ph].name + "'s framing window " + (e.val ? 'change' : 'clear') + ' on ' + sid + ' is neither on the server nor kept as a note: server ' + JSON.stringify(sw) + ' wanted ' + JSON.stringify(e.val));
    }
  }
  return out;
}
function checkCleared(R) {
  const out = [];
  for (const sid of HOUSES) {
    const wins = R.edits.filter(e => e.kind === 'win' && e.sid === sid);
    const last = wins.filter(e => !wins.some(f => f !== e && JSON.stringify(f.prev) === JSON.stringify(e.val) && JSON.stringify(f.val) !== JSON.stringify(e.val)));
    if (last.length && last.every(e => e.val === null)) {
      if (R.end.srv[sid].win) out.push('(d) the framing window on ' + sid + ' was cleared, but the server still has it: ' + JSON.stringify(R.end.srv[sid].win));
      for (const k of Object.keys(R.end.views)) if ((R.end.views[k][sid] || {}).win) out.push('(d) the framing window on ' + sid + ' was cleared, but ' + PHONES[k].name + "'s phone still has it");
    }
  }
  for (const k of Object.keys(R.end.views)) if (!sameView(R.end.views[k], R.end.srv)) out.push('(d) after every phone synced, ' + PHONES[k].name + "'s phone and the server differ: phone " + JSON.stringify(normView(R.end.views[k])) + ' server ' + JSON.stringify(normView(R.end.srv)));
  return out;
}
/* (b): what the server ends with, without timestamps or note numbers */
function serverShape(srv) {
  const o = {};
  for (const sid of HOUSES) o[sid] = { notes: srv[sid].notes.map(n => n.cap + ' by ' + n.by).sort(), log: srv[sid].log, win: srv[sid].win };
  return o;
}

/* ---------- the generator ---------- */
const phone = fc.constantFrom('A', 'B'), house = fc.constantFrom(...HOUSES);
const core = fc.oneof(
  { weight: 5, arbitrary: fc.record({ t: fc.constant('note'), ph: phone, sid: house, n: fc.integer({ min: 1, max: 3 }), fast: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('add'), ph: phone, sid: house }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('log'), ph: phone, sid: house, append: fc.boolean(), fast: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('win'), ph: phone, sid: house, day: fc.option(fc.integer({ min: 1, max: 20 }), { nil: null, freq: 3 }) }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('off'), ph: phone, flaky: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant('on'), ph: phone, slow: fc.boolean() }) },
);
const fault = fc.record({ at: fc.nat(), t: fc.constantFrom('lostAck', 'dup') });
const scenario = fc.record({ cmds: fc.array(core, { minLength: 1, maxLength: 12 }), faults: fc.array(fault, { maxLength: 4 }) });
const withFaults = s => { const out = s.cmds.slice(); [...s.faults].sort((a, b) => b.at - a.at).forEach(f => out.splice(f.at % (out.length + 1), 0, { t: f.t })); return out; };
const say = c => c.t + (c.ph ? ' ' + PHONES[c.ph].name : '') + (c.sid ? ' ' + c.sid : '') + (c.n ? ' note ' + c.n : '') + (c.t === 'log' ? (c.append ? ' add' : ' replace') : '') +
  (c.t === 'win' ? (c.day == null ? ' clear' : ' Jun ' + c.day) : '') + (c.flaky ? ' (bad signal)' : '') + (c.slow ? ' (slow tower)' : '') + (c.fast ? ' (closed at once)' : '');

/* ---------- main ---------- */
(async () => {
  const t0 = Date.now();
  await page();
  const keepCapFor = (sid, v) => J(`__keepCap('${sid}',${JSON.stringify(v === null ? undefined : v) || 'undefined'})`);
  let n = 0, conflicts = 0, keepNotes = 0;
  const checkScenario = async s => {
    const seqF = withFaults(s);
    const A = await play(seqF, 'with faults');
    A.keepCap = (sid, v) => (v === null ? 'Framing & Dry-In · Window cleared' : keepCapForCached(sid, v));
    const B = await play(s.cmds, 'without faults');
    B.keepCap = A.keepCap;
    const bad = [];
    for (const R of [A, B]) {
      bad.push(...R.problems.map(p => '[' + R.label + '] ' + p));
      bad.push(...checkLost(R).map(p => '[' + R.label + '] ' + p));
      bad.push(...checkCleared(R).map(p => '[' + R.label + '] ' + p));
      if (R.thrown.length) bad.push('[' + R.label + '] the page threw: ' + R.thrown.slice(0, 2).join(' | ').slice(0, 400));
    }
    const sa = serverShape(A.end.srv), sb = serverShape(B.end.srv);
    if (JSON.stringify(sa) !== JSON.stringify(sb)) bad.push('(b) the same sequence with lost acks and doubled writes ends differently: with ' + JSON.stringify(sa) + ' without ' + JSON.stringify(sb));
    n++; if (A.end.srv.p1.notes.some(x => x.cap.startsWith(NOTE_COPY)) || A.end.srv.p2.notes.some(x => x.cap.startsWith(NOTE_COPY))) keepNotes++;
    if (/\n\n/.test(A.end.srv.p1.log || '') || /\n\n/.test(A.end.srv.p2.log || '')) conflicts++;
    if (bad.length) throw new Error(bad.join('\n'));
  };
  const prop = fc.asyncProperty(scenario, checkScenario);
  /* the window keep-note text comes from the app's own wording (schedKeepCap); a closed page has no house, so ask with a
     house object built from the seed (the stage name is all it reads) */
  const capCache = new Map();
  function keepCapForCached(sid, v) {
    const k = JSON.stringify(v);
    if (!capCache.has(k)) capCache.set(k, J(`schedKeepCap({id:'x',schedule:{}},'${STAGE}',${k})`));
    return capCache.get(k);
  }
  void keepCapFor;
  if (process.env.PROPS_REPLAY) {   /* one sequence, by hand: PROPS_REPLAY='{"cmds":[...],"faults":[]}' */
    const s = JSON.parse(process.env.PROPS_REPLAY);
    console.log('replay:\n  ' + withFaults(s).map(say).join('\n  '));
    try { await checkScenario(s); console.log('replay: kept all four promises'); process.exit(0); } catch (e) { console.log(String(e && e.message || e)); process.exit(1); }
  }
  const r = await fc.check(prop, { numRuns: RUNS, seed: SEED });
  const secs = Math.round((Date.now() - t0) / 1000);
  if (r.failed) {
    const s = r.counterexample && r.counterexample[0];
    console.log('sync-props: a promise was broken after ' + r.numRuns + ' sequences (seed ' + r.seed + ', path "' + r.counterexamplePath + '", shrunk ' + r.numShrinks + ' times).');
    if (s) console.log('\nShortest sequence found (with faults):\n  ' + withFaults(s).map(say).join('\n  ') + '\n\nReplay it: PROPS_REPLAY=\'' + JSON.stringify(s) + '\' node scripts/sync-props.test.js');
    console.log('\nWhat broke:\n' + String((r.errorInstance && r.errorInstance.message) || r.error || '').slice(0, 4000));
    console.log('\nsync-props: FAIL after ' + secs + ' s');
    process.exit(1);
  }
  console.log('sync-props: ' + n + ' random sequences (each played with and without lost acks and doubled writes) kept all four promises (a) no edit lost, (b) replay gives the same result, (c) every house with unsent work pushed on reconnect, (d) a cleared field clears on every phone. ' + keepNotes + ' ended with a keep-both note copy, ' + conflicts + ' with a merged day log. ' + secs + ' s.');
  process.exit(0);
})().catch(e => { console.error('sync-props: harness error', e); process.exit(2); });
