'use strict';
/* app/moneyflows.js: money behavior checks (Peter 12/9/2026: every transaction 100% right, with a paper trail).

   Plays every flow that touches a transaction on the REAL app (jsdom), as the builder and the homeowner, on a fake
   Firestore with a network (scripts/netfake.cjs). Every write that reaches that fake server is then run through the REAL
   server trigger (functions/lib/paperTrail.js handle, which also stamps change orders) and the REAL receipt writer
   (functions/lib/receipts.js handle, archive and email faked), the same way the deployed functions run on Firestore.
   QuickBooks export runs the REAL functions/lib/exportCosts.js against the same server with a fake QuickBooks.

   It asserts only what a person or the paper trail sees: the screens (invoice page, Payments, Money, the house record,
   the History list, the homeowner's page), the CSV files, the record on the server, the history lines, and the receipt
   emails. Never an internal variable.

   Flows: create (invoice, payment, change order, cost), edit (credit, charge, payment void, invoice void, draft delete,
   cost edit, change-order revision), a budget from a spreadsheet (#515), sign-off (homeowner approves an invoice and a change order), a cleared field
   stays cleared after sync (contract total, a budget line's projected cost), export (cost CSV, cost report CSV, money
   CSV, house record, QuickBooks), and the paper-trail entries for each.
   Edges (#508): credits and credit invoices, allowances over and under, part payments with a void, credit or charge, overpaid
   and $0.00 invoices, draws, lines paid past their contract or budget, contracts that move, costs on no line, QuickBooks
   totals and costs changed after they were sent (#513), printed, shared and downloaded copies (#513), an upgrade whose price moves after it was invoiced (#511), and 120 made-up houses whose every screen, phone and computer, must add up to the cent.

   Known money bugs are KNOWN checks: the check states the right behavior, it is expected to fail today, and it does not
   fail the run. When the bug is fixed the KNOWN check passes, which DOES fail the run ("fixed: make it a normal
   check"), so a fix is always noticed and the check is promoted on purpose.

   Runs three ways:
   - from sim.js (section 'money flows (behavior)'), so the deploy ritual runs it;
   - alone: `node app/moneyflows.js` (exit 1 on any failure), used by .github/workflows/money.yml;
   - once per planted bug by Stryker (money-checks/stryker.ledger.mjs), which mutates the ledger code in plumb.js.
   MONEY_APP=<file> picks the page (default app/plumb.html; sim.js passes plumb.html too). */
const path = require('path');
const { pageSource } = require('./appfile.js');

const ROOT = path.join(__dirname, '..');
const pt = require(path.join(ROOT, 'functions', 'lib', 'paperTrail.js'));
const rc = require(path.join(ROOT, 'functions', 'lib', 'receipts.js'));
const xc = require(path.join(ROOT, 'functions', 'lib', 'exportCosts.js'));
const NETFAKE = require(path.join(ROOT, 'scripts', 'netfake.cjs'));

const SID = 'hM', HOUSE = '7 Ledger Ln';
const T0 = Date.UTC(2026, 11, 9, 15, 0, 0);   /* the fake server clock: one second per history line */

function boot(file) {
  const { JSDOM } = require('jsdom');
  const src = pageSource(file).replace('</body>', '<script>window.$eval=c=>eval(c);</script></body>');
  return new Promise(res => {
    const dom = new JSDOM(src, { runScripts: 'dangerously', url: 'https://sim.test/', pretendToBeVisual: true,
      beforeParse(w) {
        w.indexedDB = { open: () => ({}) };
        w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
        w.navigator.serviceWorker = { register: () => Promise.resolve({}), getRegistration: () => Promise.resolve(null), addEventListener() {} };
        w.scrollTo = () => {};
        /* Stryker (mutation/stryker.ledger.json) turns one planted bug on through this; unset, nothing changes */
        if (process.env.__STRYKER_ACTIVE_MUTANT__) w.__stryker__ = { activeMutant: process.env.__STRYKER_ACTIVE_MUTANT__ };
      } });
    setTimeout(() => res(dom.window), 700);
  });
}

/* ---- the server side: Firestore Admin over the fake's store, as the deployed functions see it ---- */
function adminDb(w, settings) {
  const F = () => w.__F;
  const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const store = { qbExports: {} };
  const read = parts => {
    if (parts[0] === 'settings') return clone((settings || {})[parts[1]]);
    if (parts[0] === 'qbExports') return clone(store.qbExports[parts[1]]);
    if (parts[0] === 'sites' && parts.length === 2) return clone(F().site(parts[1]).doc);
    if (parts[0] === 'sites' && parts.length === 4) return clone((F().site(parts[1]).colls[parts[2]] || {})[parts[3]]);
    return undefined;
  };
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const merge = (t, d) => { Object.keys(d).forEach(k => { if (isObj(d[k]) && isObj(t[k])) merge(t[k], d[k]); else t[k] = clone(d[k]); }); return t; };
  const put = (parts, v) => {
    if (parts[0] === 'qbExports') { store.qbExports[parts[1]] = clone(v); return; }
    if (parts[0] === 'sites' && parts.length === 4) { F().put(parts[1], parts[2], parts[3], clone(v)); return; }
    throw new Error('adminDb: no write path for ' + parts.join('/'));
  };
  const write = (parts, v, o) => { const cur = read(parts); put(parts, (o && o.merge && cur) ? merge(cur, v) : v); };
  const update = (parts, v) => {
    const cur = read(parts); if (cur == null) { const e = new Error('NOT_FOUND ' + parts.join('/')); e.code = 5; throw e; }
    Object.keys(v).forEach(k => { const ks = k.split('.'); let o = cur; ks.slice(0, -1).forEach(x => { o = o[x] = isObj(o[x]) ? o[x] : {}; }); o[ks[ks.length - 1]] = clone(v[k]); });
    put(parts, cur);
  };
  const ref = p => { const parts = p.split('/'); return { path: p, id: parts[parts.length - 1],
    get: async () => { const v = read(parts); return { id: parts[parts.length - 1], exists: v != null, data: () => clone(v) }; },
    set: async (v, o) => write(parts, v, o), update: async v => update(parts, v),
    collection: c => ({ doc: id => ref(p + '/' + c + '/' + id),
      get: async () => { const coll = F().site(parts[1]).colls[c] || {}; const docs = Object.keys(coll).map(id => ({ id, data: () => clone(coll[id]) })); return { docs, forEach: f => docs.forEach(f) }; } }) }; };
  return { store, collection: c => ({ doc: id => ref(c + '/' + id) }),
    runTransaction: async fn => { const ops = []; const out = await fn({ get: r => r.get(), set: (r, v, o) => { ops.push(() => r.set(v, o)); }, update: (r, v) => { ops.push(() => r.update(v)); }, delete: r => { ops.push(() => r.delete()); } }); for (const op of ops) await op(); return out; },
    batch: () => { const ops = []; return { set: (r, v, o) => ops.push(() => r.set(v, o)), commit: async () => { for (const op of ops) await op(); } }; } };
}

async function run(opts) {
  opts = opts || {};
  const file = opts.file || process.env.MONEY_APP || path.join(__dirname, 'plumb.html');
  const out = { pass: [], fail: [], known: [], fixed: [] };
  const BAIL = !opts.t && process.env.MONEY_BAIL === '1';
  const say = opts.log || (() => {});
  let step = '';
  const ck = (name, cond, detail) => {
    const label = step + ' · ' + name;
    if (process.env.MONEY_DEBUG) console.log('  ' + new Date().toISOString().slice(14, 23) + ' ' + label.slice(0, 90));
    if (cond) out.pass.push(label); else out.fail.push(label + (detail !== undefined ? '  [' + String(detail).slice(0, 300) + ']' : ''));
    if (opts.t) opts.t(label, !!cond, detail);
    /* MONEY_BAIL=1 (Stryker): one failed check already catches the planted bug, so stop there */
    if (!cond && BAIL) { const e = new Error('bail'); e.bail = true; throw e; }
  };
  /* a known money bug: cond is the RIGHT behavior. Failing today is expected; passing means it was fixed. */
  const known = (name, cond, detail, note) => {
    const label = step + ' · KNOWN BUG: ' + name;
    if (cond) { out.fixed.push(label + '  (passes now: fixed? make it a normal check)'); if (opts.t) opts.t(label + ' (passes now: fixed? make it a normal check)', false, note); }
    else { out.known.push(label + '  [' + note + '] ' + String(detail || '').slice(0, 200)); if (opts.t) opts.t(label + ' (still open, expected) - ' + note, true); }
  };

  const w = await boot(file);
  const $ = c => w.$eval(c);
  const J = c => JSON.parse($('JSON.stringify(' + c + ')'));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const text = html => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;| /g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;|’/g, "'").replace(/\s+/g, ' ').trim();
  const money = c => pt.fmtCents(c).replace('−', '−');   /* the server's formatter, "$1,849.50"; the app's fmtMoney must agree */

  w.localStorage.setItem('plumb.mode', 'real');
  $(NETFAKE);
  Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => !!w.__F.net });
  /* firestore.rules invTotalOk, its cents-twin half: an invoice whose totalC disagrees with its total is refused
     (rulescheck.js: "2.528.0 a cents twin that disagrees with the total - DENIED"). netfake does not model it. */
  /* every write the fake server refuses, across phones (F.phone starts a new refusals list per phone) */
  $("(function(){var all=__F.allRefusals=[];var cur;var wrap=function(a){var p=a.push;a.push=function(){for(var i=0;i<arguments.length;i++)all.push(arguments[i]);return p.apply(a,arguments);};return a;};cur=wrap(__F.refusals||[]);Object.defineProperty(__F,'refusals',{configurable:true,get:function(){return cur;},set:function(v){cur=wrap(v||[]);}});return true;})()");
  $("__F.refuse=function(path,d){if(!/\\/inv\\//.test(path))return null;var x=d&&d.data;if(!x||x.totalC==null)return null;return Math.abs(x.totalC-Number(x.total||0)*100)<0.5?null:'permission-denied';};true");
  /* the server clock for client stamps (CO.ts, Sync._stamp): a number, as a read-back Timestamp is a number of ms here */
  $("firebase.firestore.FieldValue.serverTimestamp=function(){return Date.now();};true");
  $("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};window.__toasts=[];toast=function(m){__toasts.push(String(m));};appMode=function(){return 'real';};true");
  /* quiet = nothing moved for QUIET polls of TICK ms (writes, pushes, held writes, the sync timer's busy flag) */
  const TICK = Number(process.env.MONEY_TICK || 15), QUIET = Number(process.env.MONEY_QUIET || 6);
  const SETTLE_MAX = Number(process.env.MONEY_SETTLE_MAX || 2000);   /* polls before giving up on quiet (mutation mode: fewer) */
  const settle = async () => { let last = '', same = 0; for (let i = 0; i < SETTLE_MAX && same < QUIET; i++) { await sleep(TICK); const n = $("__F.writes.length+':'+Object.keys(Sync._pushing).length+':'+Object.keys(Sync._pushAgain).length+':'+Object.keys(Sync._held).length+':'+__F.held.length+':'+_syncBusy+':'+state.projects.length"); if (n === last) same++; else { same = 0; last = n; } }
    /* MONEY_BAIL: a normal run is always quiet well within the limit; an app that keeps writing is a caught bug */
    if (process.env.MONEY_DEBUG && same < QUIET) console.log('  settle gave up: ' + last);
    if (BAIL && same < QUIET) ck('the app goes quiet after each step (no endless writes)', false, 'still busy after ' + SETTLE_MAX + ' polls');
  };
  const toasts = () => { const t = J('__toasts'); $('__toasts.length=0;true'); return t; };

  const mem = { uB: 'builder', uB2: 'builder', uH: 'client' };
  const DEAN = { role: 'builder', name: 'Dean Walsh', auth: { uid: 'uB' } };
  const PAT = { role: 'builder', name: 'Pat Lee', auth: { uid: 'uB2' } };
  const ANA = { role: 'client', site: SID, name: 'Ana Ruiz', auth: { uid: 'uH' } };
  $(`(function(){var F=__F;F.srv={};F.phones={};F.cur=null;F.rules='new';F.net=true;F.held=[];F.lostAck=0;F.dup=0;
    var mem=${JSON.stringify(mem)};
    F.site('${SID}').doc={mode:'live',id:'${SID}',meta:{id:'${SID}',name:'${HOUSE}',street:'${HOUSE}',nextId:10,t:1,phase:'framing',subs:[],stageDone:{},members:mem,
      memberInfo:{uB:{name:'Dean Walsh',rpRole:'owner'},uB2:{name:'Pat Lee',rpRole:'pm',gates:{moneyJob:true,moneyCo:true}},uH:{name:'Ana Ruiz'}}},
      members:mem,memberUids:Object.keys(mem),updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'};
    return true;})()`);
  const phone = async (k, uid, s) => {
    /* a phone is its own app: no change-order or history listener carries over from the phone used before */
    $("[HIST,CO,COH].forEach(function(M){M._unsub={};M._rows={};M._err={};});COH._cons={};COH._open=null;COH._busy={};CO._edit=null;CO._view=null;HIST._open=null;true");
    $(`__F.phone(${JSON.stringify(k)},${JSON.stringify(uid)},${JSON.stringify(s)});__toasts.length=0;true`); await settle();
    /* the paper-trail switch is on for this house's server (settings/paperTrail.enabled), as in production since 2.483.0 */
    $(`state.activeId='${SID}';PaperTrail.on=true;PaperTrail.minV=0;PaperTrail._at=Date.now();true`); await settle();
  };
  const P = `state.projects.find(function(x){return String(x.id)==='${SID}';})`;
  const srv = (coll, id) => J(`((__F.site('${SID}').colls['${coll}']||{})['${id}']||null)`);
  const srvColl = coll => J(`(__F.site('${SID}').colls['${coll}']||{})`);
  const srvDoc = () => J(`__F.site('${SID}').doc`);
  /* issue 283 (2.596.0): the contract total lives in the builders-only site-private record, never on the house record */
  const srvPriv = () => J(`((((__F.site('${SID}').colls||{}).docs||{})['site-private'])||{data:{}}).data`) || {};
  const findInv = no => J(`(${P}.invoices||[]).find(function(v){return v.no==='${no}';})||null`);
  const tapsFree = () => $("Object.keys(_moneyTapAt).forEach(function(k){delete _moneyTapAt[k];});true");
  const answerPrompt = (fn, why) => $(`(function(){var o=window.openPrompt;window.openPrompt=function(x){window.openPrompt=o;x.onOk(${JSON.stringify(why)});};try{${fn};}finally{window.openPrompt=o;}return true;})()`);
  const answerConfirm = fn => $(`(function(){${fn};var sc=document.getElementById('confirmScrim');if(sc&&sc.classList.contains('show')&&typeof _ocAction==='function'){var f=_ocAction;_ocAction=null;_ocCancel=null;sc.classList.remove('show');f();}
    var cd=document.getElementById('confirmDelScrim');if(cd&&cd.classList.contains('show')&&typeof _cdAction==='function'){var g=_cdAction;_cdAction=null;cd.classList.remove('show');g();}return true;})()`);
  const infoText = () => text($("document.getElementById('infoBody').innerHTML"));

  /* ---- the server: after each step, every changed inv / co / pmts record fires the trigger once, like onDocumentWritten ---- */
  const SETTINGS = { paperTrail: { enabled: true, receipts: true } };
  const db = adminDb(w, SETTINGS);
  let clock = T0, evN = 0;
  const ts = () => (clock += 1000);
  const seen = { inv: {}, co: {}, pmts: {} };
  const emails = [], archived = {};
  const claims = {};
  const rcDeps = { db, bucketName: 'money-archive', from: 'SitePlumb <receipts@siteplumb.test>', ts,
    bucket: { file: n => ({ save: async buf => { if (archived[n]) { const e = new Error('precondition'); e.code = 412; throw e; } archived[n] = Buffer.from(buf); } }) },
    emailOf: async uid => ({ uB: 'dean@builder.test', uB2: 'pat@builder.test', uH: 'ana@home.test' })[uid] || null,
    sendEmail: async m => { emails.push(m); },
    claim: async (s, l, u) => { const k = s + '/' + l + '/' + u; if (claims[k]) return false; claims[k] = 1; return true; },
    release: async (s, l, u) => { delete claims[s + '/' + l + '/' + u]; },
    attempt: async () => 1 };
  const histRows = () => { const h = srvColl('hist'); return Object.keys(h).map(id => Object.assign({ id }, h[id])).sort((a, b) => (a.at - b.at) || ((a.seq || 0) - (b.seq || 0))); };
  const server = async () => {
    for (let pass = 0; pass < 3; pass++) {   /* a stamp the trigger writes (change-order check) is itself a write: run until quiet */
      let fired = 0;
      for (const coll of ['inv', 'co', 'pmts']) {
        const cur = srvColl(coll);
        for (const id of Array.from(new Set(Object.keys(seen[coll]).concat(Object.keys(cur))))) {
          const b = seen[coll][id] || null, a = cur[id] || null;
          if (JSON.stringify(b) === JSON.stringify(a)) continue;
          const before = new Set(Object.keys(srvColl('hist')));
          const ev = { id: 'ev' + (++evN), time: new Date(clock).toISOString(), params: { siteId: SID, docId: id },
            data: { before: { exists: !!b, data: () => b }, after: { exists: !!a, data: () => a } } };
          pt._resetCache(); await pt.handle(db, ts, coll, ev);
          seen[coll][id] = a; fired++;
          /* each new history line: the receipt trigger (onDocumentCreated on hist) */
          for (const lid of Object.keys(srvColl('hist')).filter(k => !before.has(k))) {
            const line = srv('hist', lid);
            rc._reset(); await rc.handle(rcDeps, { params: { siteId: SID, lineId: lid }, data: { data: () => line }, time: new Date(clock).toISOString() });
          }
        }
      }
      await settle();
      if (!fired) break;
    }
  };
  const linesSince = n => histRows().slice(n);
  const kinds = L => L.map(l => l.kind + (Number.isInteger(l.amountC) ? ':' + l.amountC : ''));
  const mailTo = (who, n) => emails.slice(n).filter(m => m.to === who);
  const histScreen = async () => { $(`HIST.attach(${P});true`); await sleep(30); await settle(); return text($(`HIST.screenHTML('${SID}')`)); };
  /* what the server reads as the amount (pt.centsOf), but only when the record's cents twin, if it has one, agrees */
  const C = (rec, k) => { if (!rec) return NaN; const d = pt.dollarsToCents(rec[k]); return (rec[k + 'C'] == null || rec[k + 'C'] === d) ? d : NaN; };
  /* the phone saves a moment after a tap (the sync timer); wait for it, push what is left, then run the server's triggers */
  /* the sync timer waits 400 ms after a save; push now instead (the same push the timer makes), then let the timer find nothing */
  const flush = async () => { await settle(); try { await w.$eval(`Sync._pushOne(${P})`); } catch (e) { /* a refusal shows in the checks */ } await settle(); };
  const toServer = async () => { await flush(); await server(); };
  /* Every amount on the server, wherever a record carries both an amount and its cents twin (total/totalC, amount/amountC,
     price/priceC, budget/budgetC, expect/expectC ...), and the amount is not blank: the two are the same number of cents.
     K2's lesson: a blank amount ("" or null) beside a twin is a mismatch too, on any record, since anything that reads the
     twin reads money that was cleared. A record that keeps money in cents only (a change order's amountC, no amount key)
     is not a pair and is not checked here. */
  const twinMismatches = () => {
    const bad = []; let pairs = 0;
    const walk = (o, at) => {
      if (Array.isArray(o)) { o.forEach((x, i) => walk(x, at + '[' + i + ']')); return; }
      if (!o || typeof o !== 'object') return;
      Object.keys(o).forEach(k => {
        const v = o[k], t = o[k + 'C'];
        if (t !== undefined && t !== null && v !== undefined && typeof v !== 'object') { pairs++; if (v === '' || toCents(v) !== t) bad.push(at + '.' + k + ' ' + JSON.stringify(v) + ' / ' + k + 'C ' + JSON.stringify(t)); }
        else if (t !== undefined && t !== null && v === null) { pairs++; bad.push(at + '.' + k + ' null / ' + k + 'C ' + JSON.stringify(t)); }
        walk(v, at + '.' + k);
      });
    };
    const site = J(`__F.site('${SID}')`);
    walk(site.doc, 'house');
    Object.keys(site.colls || {}).forEach(c => Object.keys(site.colls[c] || {}).forEach(id => walk(site.colls[c][id], c + '/' + id)));
    return { bad, pairs };
  };
  const guard = async (name, fn) => { step = name; if (process.env.MONEY_DEBUG) console.log('step: ' + name + ' ' + new Date().toISOString().slice(11, 19));
    const r0 = J('__F.allRefusals.length');
    try { await fn(); } catch (e) { if (e && e.bail) throw e; ck('ran without an error', false, (e && e.stack) || e); }
    /* K1's lesson, after every step: money that looks saved on the phone reached the server (the server refused no write),
       and every amount there agrees with its cents twin. K1 broke both (a credit's total moved, its twin did not, and the
       rules refused the write); 2.495.0 and 2.560.0 were the same family. A refusal a future step means to provoke is
       checked in that step, and this check gets a named exception there, never a blanket one. */
    const refused = J('__F.allRefusals').slice(r0), tw = twinMismatches();
    ck('after this step the server refused no write (nothing is left on the phone only)', refused.length === 0, JSON.stringify(refused));
    ck('after this step every amount on the server agrees with its cents twin (' + (tw.pairs ? 'all ' : '') + tw.pairs + ' pairs)', tw.bad.length === 0, JSON.stringify(tw.bad));
  };

  try {
  /* ======================================================================================================== */
  await guard('setup', async () => {
    await phone('dean', 'uB', DEAN);
    ck('the builder phone has the house, live, with money and the paper trail on',
      $(`!!${P}&&InvNo.allowed(${P})&&HIST.allowed(${P})&&CO.allowed()`) === true,
      J(`{p:!!${P},inv:InvNo.allowed(${P}||null),hist:HIST.allowed(${P}||null),co:CO.allowed()}`));
  });

  /* ── 0 · typing an amount: what the app understood, shown under the box before Save (first: needs no story) ── */
  await guard('typing amounts', async () => {
    const hint = v => $(`(function(){openPayments();var e=document.getElementById('payAmount');e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));var h=document.querySelector('.mf-hint[data-for="payAmount"]');var t=h?h.textContent:'(no hint)';closePayments();return t;})()`);
    const TABLE = [['1,234.56', '$1,234.56'], ['$ 1,234.56', '$1,234.56'], ['.5', '$0.50'], ['007', '$7.00'], ['0.01', '$0.01'], ['20', '$20.00'], ['999999999.99', '$999,999,999.99'],
      ['1000000000', 'That is too large'], ['1.999', 'Two decimals at most'], ['-5', 'No minus sign. Pick credit instead.'], ['5-6', 'Enter one amount'], ['5k', 'Numbers only'],
      ['12,34', 'Numbers only, like 2,000.50'], ['2.', 'Numbers only, like 2,000.50'], ['1,000,000.5', '$1,000,000.50'], ['', ''],
      [' 12.50 ', '$12.50'], ['$12', '$12.00'], ['.55', '$0.55'], ['1.555', 'Two decimals at most'], ['5$', 'Numbers only, like 2,000.50'], ['1.2.55', 'Numbers only, like 2,000.50'],
      ['.5,5', 'Numbers only, like 2,000.50'], ['- 5', 'No minus sign. Pick credit instead.'], ['-$ 5', 'No minus sign. Pick credit instead.'], ['-55', 'No minus sign. Pick credit instead.'], ['-5 6', 'Enter one amount']];
    const bad = TABLE.map(([v, want]) => [v, want, hint(v)]).filter(([, want, got]) => got !== want);
    ck('the line under the box reads back each typed amount, or says why it is refused (27 inputs)', bad.length === 0, JSON.stringify(bad));
    /* the box for an amount already saved: no symbol, no grouping, only the decimals it needs; never float noise */
    const box = a => $(`(function(){var p=${P};var id='tmp_box';p.costs.push({id:id,rt:'actual',kind:'spent',amount:${a},payee:'x',t:1});openCostActual(id);var v=document.getElementById('caAmount').value;closeCostActual();p.costs.pop();return v;})()`);
    const boxes = [[1200, '1200'], [0.5, '0.5'], [1254.92, '1254.92'], [1254.9199999999998, '1254.92'], [0.1 + 0.2, '0.3'], [1000000.05, '1000000.05'], [1200.1, '1200.1'], [0.07, '0.07']].map(([a, want]) => [a, want, box(a)]).filter(x => x[1] !== x[2]);
    ck('editing a saved amount opens the box with it as typed (1254.9199999999998 opens as 1254.92)', boxes.length === 0, JSON.stringify(boxes));
    /* a payment of $0.00 is refused, with the reason, and nothing is recorded */
    const n0 = J(`(${P}.payments||[]).length`);
    $(`openPayments();document.getElementById('payLabel').value='Nothing';document.getElementById('payAmount').value='0';addPayment();closePayments();true`);
    ck('a $0.00 payment is refused: "Enter more than $0.00", nothing recorded', toasts().indexOf('Enter more than $0.00') >= 0 && J(`(${P}.payments||[]).length`) === n0);
  });

  /* ── 1 · CREATE: an invoice is sent; the server's record, the number claim, the history line, the receipt ── */
  let INV1 = null;
  await guard('create · invoice sent', async () => {
    const h0 = histRows().length, m0 = emails.length;
    $(`invCompose();document.getElementById('invTitle2').value='Kitchen upgrades';document.getElementById('invExLabel').value='Quartz counters';document.getElementById('invExAmount').value='18,495.05';invSave(false);true`);
    await toServer();
    INV1 = findInv('INV-001');
    ck('the builder sees "INV-001 sent — $18,495.05"', toasts().indexOf('INV-001 sent — $18,495.05') >= 0);
    const s = INV1 && srv('inv', INV1.id);
    ck('the server holds INV-001 as sent, total 1849505 cents, its one line 1849505 cents',
      !!s && s.data.status === 'sent' && s.data.no === 'INV-001' && s.data.totalC === 1849505 && s.data.items.length === 1 && s.data.items[0].amountC === 1849505, JSON.stringify(s));
    ck('the server\'s own check of the invoice (sum of its lines in whole cents) agrees with the app', !!s && pt.verifyInvoice(s.data).ok === true, JSON.stringify(s && pt.verifyInvoice(s.data)));
    ck('the number INV-001 is claimed once on the server', !!srv('numbers', 'inv-1'), JSON.stringify(Object.keys(srvColl('numbers'))));
    const L = linesSince(h0);
    ck('paper trail: one line, Sent, 1849505 cents, INV-001, by Dean Walsh', JSON.stringify(kinds(L)) === '["sent:1849505"]' && L[0].no === 'INV-001' && L[0].byName === 'Dean Walsh' && L[0].by === 'uB', JSON.stringify(L));
    const ana = mailTo('ana@home.test', m0);
    ck('receipt: the homeowner gets "Dean Walsh sent invoice INV-001 for $18,495.05 on 7 Ledger Ln."', ana.length === 1 && ana[0].text.indexOf('Dean Walsh sent invoice INV-001 for $18,495.05 on 7 Ledger Ln.') === 0 && ana[0].subject === 'SitePlumb receipt: sent invoice INV-001 $18,495.05', JSON.stringify(ana.map(m => m.subject + ' | ' + m.text.slice(0, 90))));
    const fp = L[0] && srv('hist', L[0].id).fp;
    ck('receipt: its PDF is archived and its fingerprint is on the history line and in the email', !!fp && archived['archive/' + SID + '/' + L[0].id + '.pdf'] && rc.sha256(archived['archive/' + SID + '/' + L[0].id + '.pdf']) === fp && ana[0].text.indexOf(fp) >= 0, fp);
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');true`);
    const d = infoText();
    ck('the invoice page shows INV-001, Quartz counters $18,495.05 and the total', /INV-001/.test(d) && d.indexOf('Quartz counters') >= 0 && d.indexOf('$18,495.05') >= 0, d.slice(0, 300));
    const hs = await histScreen();
    ck('the History list shows "INV-001 · Sent · $18,495.05" by Dean Walsh', /INV-001 · Sent · \$18,495\.05 Dean Walsh/.test(hs), hs.slice(0, 200));
    $('closeInfo();true');
  });

  /* ── 2 · SIGN-OFF: the homeowner approves the invoice ── */
  await guard('sign-off · homeowner approves the invoice', async () => {
    const h0 = histRows().length, m0 = emails.length;
    await phone('ana', 'uH', ANA);
    const before = text($(`(function(){clientTab='home';renderClient();return document.getElementById('clBody').innerHTML;})()`));
    ck('the homeowner\'s page shows INV-001 for $18,495.05 waiting on them', before.indexOf('INV-001') >= 0 && before.indexOf('$18,495.05') >= 0, before.slice(0, 400));
    answerConfirm(`openInvoiceDetail('${SID}','${INV1.id}','client');var b=document.querySelector('#infoBody .inv-ok');if(b)b.click()`);
    await toServer();
    const s = srv('inv', INV1.id);
    ck('the server holds INV-001 approved, with the total the homeowner saw (18495.05) and their name', s.data.status === 'approved' && s.data.approvedTotal === 18495.05 && s.data.approvedBy === 'Ana Ruiz' && s.byUid === 'uH', JSON.stringify(s));
    const L = linesSince(h0);
    ck('paper trail: one line, Approved, 1849505 cents, by Ana Ruiz', JSON.stringify(kinds(L)) === '["approved:1849505"]' && L[0].by === 'uH' && L[0].byName === 'Ana Ruiz', JSON.stringify(L));
    const dean = mailTo('dean@builder.test', m0), ana = mailTo('ana@home.test', m0);
    ck('receipt: both the builder and the homeowner get "Ana Ruiz approved invoice INV-001 for $18,495.05 on 7 Ledger Ln."',
      dean.length === 1 && ana.length === 1 && [dean[0], ana[0]].every(m => m.text.indexOf('Ana Ruiz approved invoice INV-001 for $18,495.05 on 7 Ledger Ln.') === 0), JSON.stringify(emails.slice(m0).map(m => m.to + ': ' + m.text.slice(0, 80))));
    const hs = await histScreen();
    ck('the homeowner\'s History shows "INV-001 · Approved · $18,495.05" by Ana Ruiz', /INV-001 · Approved · \$18,495\.05 Ana Ruiz/.test(hs), hs.slice(0, 300));
    try { $('closeInfo();true'); } catch (e) { /* closed */ }
  });

  /* ── 3 · payments on the invoice: part, void, paid in full; and the second "Approved" line (R3) ── */
  await guard('edit · payments on the invoice', async () => {
    await phone('dean', 'uB', DEAN);
    const h0 = histRows().length, m0 = emails.length;
    tapsFree();
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invPayAmt').value='5,000';document.getElementById('invPayNote').value='check 1001';invAddPayment('${SID}','${INV1.id}');true`);
    await toServer();
    ck('part payment: the builder sees "Payment recorded — $13,495.05 left"', toasts().indexOf('Payment recorded — $13,495.05 left') >= 0);
    let s = srv('inv', INV1.id);
    const pm1 = s.data.payments[0] || {};
    ck('part payment: on the server, $5,000.00 (500000 cents), "check 1001", status still approved', s.data.payments.length === 1 && C(pm1, 'amount') === 500000 && pm1.note === 'check 1001' && s.data.status === 'approved', JSON.stringify(s.data.payments));
    let L = linesSince(h0);
    ck('paper trail: Payment recorded 500000 on INV-001', JSON.stringify(kinds(L)) === '["payment:500000"]' && L[0].payRef === String(pm1.id), JSON.stringify(L));
    const payMail = mailTo('ana@home.test', m0);
    /* K3 (fixed, was a KNOWN check): the receipt names the invoice, in Agency's final words, sentence and subject */
    ck('receipt: the homeowner is emailed "Dean Walsh recorded a $5,000.00 payment on invoice INV-001 at 7 Ledger Ln.", subject "SitePlumb receipt: $5,000.00 payment on invoice INV-001, 7 Ledger Ln"',
      payMail.length === 1 && payMail[0].text.indexOf('Dean Walsh recorded a $5,000.00 payment on invoice INV-001 at 7 Ledger Ln.') === 0 && payMail[0].subject === 'SitePlumb receipt: $5,000.00 payment on invoice INV-001, 7 Ledger Ln',
      JSON.stringify(payMail.map(m => m.subject + ' | ' + m.text.slice(0, 90))));
    /* void it */
    const h1 = histRows().length;
    const mv = emails.length;
    answerPrompt(`invVoidPayment('${SID}','${INV1.id}','id:${pm1.id}')`, 'Check bounced');
    await toServer();
    const voidMail = mailTo('ana@home.test', mv);
    ck('receipt (K3): the void reads "Dean Walsh voided a $5,000.00 payment on invoice INV-001 at 7 Ledger Ln.", subject "SitePlumb receipt: $5,000.00 payment voided on invoice INV-001, 7 Ledger Ln"',
      voidMail.length === 1 && voidMail[0].text.indexOf('Dean Walsh voided a $5,000.00 payment on invoice INV-001 at 7 Ledger Ln.') === 0 && voidMail[0].subject === 'SitePlumb receipt: $5,000.00 payment voided on invoice INV-001, 7 Ledger Ln',
      JSON.stringify(voidMail.map(m => m.subject + ' | ' + m.text.slice(0, 90))));
    s = srv('inv', INV1.id);
    ck('void payment: it stays on the server record, crossed out, with the reason; its amount unchanged',
      s.data.payments.length === 1 && s.data.payments[0].voidReason === 'Check bounced' && !!s.data.payments[0].voidedAt && C(s.data.payments[0], 'amount') === 500000, JSON.stringify(s.data.payments));
    L = linesSince(h1);
    ck('paper trail: Payment voided 500000, "Check bounced"', JSON.stringify(kinds(L)) === '["payment_voided:500000"]' && L[0].note === 'Check bounced', JSON.stringify(L));
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');true`);
    ck('the invoice page still shows $18,495.05 due', infoText().indexOf('$18,495.05') >= 0 && !/Paid in full/.test(toasts().join()), infoText().slice(0, 300));
    /* paid in full */
    const h2 = histRows().length, m2 = emails.length;
    tapsFree();
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');invAddPayment('${SID}','${INV1.id}',true);true`);
    await toServer();
    ck('paid in full: the builder sees "INV-001 paid in full"', toasts().indexOf('INV-001 paid in full') >= 0);
    s = srv('inv', INV1.id);
    const pm2 = s.data.payments[1] || {};
    ck('paid in full: the server holds a second payment of exactly the balance, 1849505 cents, and status paid', C(pm2, 'amount') === 1849505 && s.data.status === 'paid', JSON.stringify(s.data));
    L = linesSince(h2);
    ck('paper trail: Paid 1849505, then Payment recorded 1849505', JSON.stringify(kinds(L)) === '["paid:1849505","payment:1849505"]', JSON.stringify(L));
    ck('receipts: the homeowner gets "Dean Walsh marked paid invoice INV-001 for $18,495.05" and the payment', mailTo('ana@home.test', m2).length === 2 && mailTo('ana@home.test', m2).some(m => m.text.indexOf('Dean Walsh marked paid invoice INV-001 for $18,495.05 on 7 Ledger Ln.') === 0), JSON.stringify(emails.slice(m2).map(m => m.text.slice(0, 80))));
    /* R3: void the full payment; the invoice goes back to approved */
    const h3 = histRows().length;
    answerPrompt(`invVoidPayment('${SID}','${INV1.id}','id:${pm2.id}')`, 'Wrong account');
    await toServer();
    s = srv('inv', INV1.id);
    ck('voiding the full payment reopens INV-001: approved again, $18,495.05 due', s.data.status === 'approved' && s.data.payments[1].voidReason === 'Wrong account', JSON.stringify(s.data));
    L = linesSince(h3);
    ck('paper trail: the void is one Payment voided line of 1849505', L.filter(l => l.kind === 'payment_voided').length === 1 && L.find(l => l.kind === 'payment_voided').amountC === 1849505, JSON.stringify(L));
    const approvals = histRows().filter(l => l.kind === 'approved' && l.refType === 'inv' && l.ref === INV1.id);
    /* R3 (fixed): the void puts INV-001 back to approved, which is not a new approval; before, the server wrote a second
       Approved line by the builder and emailed "Dean Walsh approved invoice INV-001" (RESULTS-BREAKIT-RUN2-MONEY.md) */
    ck('INV-001 has exactly one Approved line on its paper trail, the homeowner\'s (a payment void writes no second one by the builder)',
      approvals.length === 1 && approvals[0].by === 'uH', JSON.stringify(approvals.map(a => a.by + '/' + a.byName)));
    ck('R3: the void emails nobody "Dean Walsh approved invoice INV-001"', !emails.some(m => /Dean Walsh approved invoice/.test(m.text)), JSON.stringify(emails.filter(m => /approved invoice/.test(m.text)).map(m => m.to + ': ' + m.text.slice(0, 60))));
    $('closeInfo();true');
  });

  /* ── 4 · EDIT: a credit and a charge on the sent (approved) invoice ── */
  await guard('edit · credit and charge', async () => {
    const h0 = histRows().length, m0 = emails.length;
    /* a builder phone as it comes: whole-cents conversion off (Workbench > Money conversion, plumb.moneyConvReal) */
    ck('this builder phone has whole-cents conversion off (the default)', $('_moneyConvRealOn()') === false);
    /* K1 (fixed): a credit or charge on a sent invoice moves the cents twin with the total, so the rules' invTotalOk takes the
       write with conversion off too. Before, totalC kept the 1849505 Send stamped, the write was refused twice, and the credit
       stayed on this phone only (RESULTS-MONEY-TESTS.md, K1). */
    const refusedSince = n => J('__F.refusals').slice(n);
    const phoneInv = () => J(`(function(){var v=${P}.invoices.find(function(x){return x.no==='INV-001';});return {total:v.total,totalC:v.totalC};})()`);
    let r0 = J('__F.refusals.length');
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invAdjLabel').value='Counter edge credit';document.getElementById('invAdjAmt').value='250.10';invAddAdjustment('${SID}','${INV1.id}',-1);true`);
    await toServer();
    let s = srv('inv', INV1.id);
    ck('conversion off: the credit reaches the server; INV-001 is $18,244.95 and its cents twin agrees (1824495), no write refused',
      s.data.items.length === 2 && C(s.data, 'total') === 1824495 && s.data.totalC === 1824495 && C(s.data.items[1], 'amount') === -25010 && C(s.data.items[0], 'amount') === 1849505 && pt.verifyInvoice(s.data).ok && refusedSince(r0).length === 0,
      JSON.stringify({ refused: refusedSince(r0), items: s.data.items.length, total: s.data.total, totalC: s.data.totalC, phone: phoneInv() }));
    r0 = J('__F.refusals.length');
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invAdjLabel').value='Extra outlet';document.getElementById('invAdjAmt').value='80';invAddAdjustment('${SID}','${INV1.id}',1);true`);
    await toServer();
    s = srv('inv', INV1.id);
    ck('conversion off: the charge reaches the server; INV-001 is $18,324.95, the sum of its three lines, twin 1832495, still approved, no write refused',
      s.data.items.length === 3 && C(s.data, 'total') === 1832495 && s.data.totalC === 1832495 && C(s.data.items[2], 'amount') === 8000 && pt.verifyInvoice(s.data).ok && s.data.status === 'approved' && s.data.approvedTotal === 18495.05 && refusedSince(r0).length === 0,
      JSON.stringify({ refused: refusedSince(r0), items: s.data.items, total: s.data.total, totalC: s.data.totalC, phone: phoneInv() }));
    /* the same phone then turns conversion on (Workbench > Money conversion): the stamp finds nothing left to put right */
    r0 = J('__F.refusals.length');
    const before = JSON.stringify(srv('inv', INV1.id).data);
    $("localStorage.setItem('plumb.moneyConvReal','1');persist();true");
    await toServer();
    ck('conversion on afterwards: INV-001 on the server is unchanged and no write is refused', JSON.stringify(srv('inv', INV1.id).data) === before && refusedSince(r0).length === 0, JSON.stringify(refusedSince(r0)));
    const L = linesSince(h0);
    ck('paper trail: Credit added -25010 (new total 1824495, "Counter edge credit"), then Charge added 8000 (new total 1832495)',
      JSON.stringify(kinds(L)) === '["credit_added:-25010","charge_added:8000"]' && L[0].totalC === 1824495 && L[0].note === 'Counter edge credit' && L[1].totalC === 1832495, JSON.stringify(L));
    ck('a credit or charge sends no receipt email (receipts cover sent, approved, paid, voided and payments)', emails.length === m0, JSON.stringify(emails.slice(m0).map(m => m.subject)));
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');true`);
    const d = infoText();
    ck('the invoice page shows both lines, the credit as −$250.10, and the new total $18,324.95', d.indexOf('Counter edge credit') >= 0 && d.indexOf('\u2212$250.10') >= 0 && d.indexOf('Extra outlet') >= 0 && d.indexOf('$18,324.95') >= 0, d.slice(0, 400));
    const hs = await histScreen();
    ck('the History list shows "Credit added · $250.10" and "Charge added · $80.00"', /INV-001 · Credit added · \$250\.10/.test(hs) && /INV-001 · Charge added · \$80\.00/.test(hs), hs.slice(0, 300));
    /* a live payment that stays: what is received from here on is not zero */
    tapsFree();
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invPayAmt').value='6,000.07';document.getElementById('invPayNote').value='check 1002';invAddPayment('${SID}','${INV1.id}');true`);
    await toServer();
    ck('a part payment after the credit and charge: "Payment recorded — $12,324.88 left"', toasts().indexOf('Payment recorded — $12,324.88 left') >= 0);
    s = srv('inv', INV1.id);
    ck('the server holds it, 600007 cents, and the invoice is still $18,324.95', C(s.data.payments[2], 'amount') === 600007 && C(s.data, 'total') === 1832495, JSON.stringify(s.data.payments));
    $('closeInfo();true');
  });

  /* ── 5 · CREATE / EDIT: payments outside invoices (Payments sheet), one voided ── */
  await guard('create · loose payments and a void', async () => {
    const h0 = histRows().length, m0 = emails.length;
    const received = () => (text($(`paymentsListHTML(${P})`)).match(/Total received (\S+)/) || [])[1];
    ck('before: Total received is INV-001\'s live payment, $6,000.07', received() === '$6,000.07', received());
    $(`openPayments();document.getElementById('payLabel').value='Deposit';document.getElementById('payAmount').value='2,500.01';addPayment();closePayments();true`);
    await toServer();
    const pm = Object.values(srvColl('pmts')).map(x => x.data).find(x => x.label === 'Deposit');
    ck('the server holds the payment under pmts, $2,500.01 (250001 cents)', !!pm && C(pm, 'amount') === 250001, JSON.stringify(srvColl('pmts')));
    let L = linesSince(h0);
    ck('paper trail: one Payment recorded line of 250001, a payment outside invoices', JSON.stringify(kinds(L)) === '["payment:250001"]' && L[0].refType === 'pmt', JSON.stringify(L));
    const ana = mailTo('ana@home.test', m0);
    /* K3: a payment not on an invoice, in Agency's final words (was "... recorded a payment on payment for $2,500.01 on 7 Ledger Ln.") */
    ck('receipt: the homeowner is emailed "Dean Walsh recorded a $2,500.01 payment at 7 Ledger Ln.", subject "SitePlumb receipt: $2,500.01 payment, 7 Ledger Ln"',
      ana.length === 1 && ana[0].text.indexOf('Dean Walsh recorded a $2,500.01 payment at 7 Ledger Ln.') === 0 && ana[0].subject === 'SitePlumb receipt: $2,500.01 payment, 7 Ledger Ln',
      JSON.stringify(ana.map(m => m.subject + ' | ' + m.text.slice(0, 100))));
    const list = text($(`paymentsListHTML(${P})`));
    ck('the Payments list shows Deposit $2,500.01, and Total received $8,500.08', list.indexOf('Deposit') >= 0 && list.indexOf('$2,500.01') >= 0 && received() === '$8,500.08', list.slice(0, 300));
    const h1 = histRows().length;
    const mlv = emails.length;
    answerPrompt(`voidPayment('${pm && pm.id}')`, 'Entered twice');
    await toServer();
    const anaVoid = mailTo('ana@home.test', mlv);
    ck('receipt: the void reads "Dean Walsh voided a $2,500.01 payment at 7 Ledger Ln.", subject "SitePlumb receipt: $2,500.01 payment voided, 7 Ledger Ln"',
      anaVoid.length === 1 && anaVoid[0].text.indexOf('Dean Walsh voided a $2,500.01 payment at 7 Ledger Ln.') === 0 && anaVoid[0].subject === 'SitePlumb receipt: $2,500.01 payment voided, 7 Ledger Ln',
      JSON.stringify(anaVoid.map(m => m.subject + ' | ' + m.text.slice(0, 100))));
    const pv = (srv('pmts', String(pm.id)) || {}).data || {};
    ck('void: the payment stays on the server, crossed out, "Entered twice", amount unchanged', !!pv.voidedAt && pv.voidReason === 'Entered twice' && C(pv, 'amount') === 250001, JSON.stringify(pv));
    L = linesSince(h1);
    ck('paper trail: Payment voided 250001, "Entered twice"', JSON.stringify(kinds(L)) === '["payment_voided:250001"]' && L[0].note === 'Entered twice', JSON.stringify(L));
    ck('Total received is back to $6,000.07', received() === '$6,000.07', received());
    const h2 = histRows().length;
    $(`openPayments();document.getElementById('payLabel').value='Allowance top-up';document.getElementById('payAmount').value='999.99';addPayment();closePayments();true`);
    await toServer();
    ck('a second payment: on the server (99999 cents), one Payment recorded line, Total received $7,000.06',
      Object.values(srvColl('pmts')).some(x => x.data.label === 'Allowance top-up' && C(x.data, 'amount') === 99999) && JSON.stringify(kinds(linesSince(h2))) === '["payment:99999"]' && received() === '$7,000.06', JSON.stringify({ L: kinds(linesSince(h2)), r: received() }));
  });

  /* ── 6 · a draft that is deleted, and an invoice that is voided ── */
  await guard('edit · draft deleted, invoice voided', async () => {
    const h0 = histRows().length;
    $(`invCompose();document.getElementById('invTitle2').value='Windows';document.getElementById('invExLabel').value='Window upgrade';document.getElementById('invExAmount').value='1,200';invSave(true);true`);
    await toServer();
    const draft = J(`(${P}.invoices||[]).find(function(v){return v.title==='Windows';})||null`);
    ck('a draft goes to the server as a draft, with no number and no history line', !!draft && (srv('inv', draft.id) || {}).data && srv('inv', draft.id).data.status === 'draft' && !srv('inv', draft.id).data.no && histRows().length === h0, JSON.stringify(draft));
    answerConfirm(`invDeleteDraft('${draft.id}')`);
    await toServer();
    ck('deleting the draft takes it off the server', srv('inv', draft.id) === null);
    const L = linesSince(h0);
    ck('paper trail: one "Draft deleted" line naming it (Windows), so another builder sees it went', JSON.stringify(L.map(l => l.kind)) === '["draft_deleted"]' && L[0].note === 'Windows', JSON.stringify(L));
    const h1 = histRows().length, m1 = emails.length;
    $(`invCompose();document.getElementById('invTitle2').value='Deck';document.getElementById('invExLabel').value='Deck stain';document.getElementById('invExAmount').value='640.40';invSave(false);true`);
    await toServer();
    const inv2 = findInv('INV-002');
    ck('the next invoice sent is INV-002 (the deleted draft took no number)', !!inv2 && srv('inv', inv2.id).data.totalC === 64040, JSON.stringify(inv2));
    answerPrompt(`invVoid('${SID}','${inv2.id}')`, 'Billed in error');
    await toServer();
    const s = srv('inv', inv2.id);
    ck('void: the server keeps INV-002, marked void with the reason, its total unchanged', s.data.status === 'void' && s.data.voidReason === 'Billed in error' && s.data.totalC === 64040, JSON.stringify(s.data));
    const L2 = linesSince(h1);
    ck('paper trail: INV-002 Sent 64040, then Voided 64040 "Billed in error"', JSON.stringify(kinds(L2)) === '["sent:64040","voided:64040"]' && L2[1].note === 'Billed in error', JSON.stringify(L2));
    ck('receipt: the homeowner is told "Dean Walsh voided invoice INV-002 for $640.40"', mailTo('ana@home.test', m1).some(m => m.text.indexOf('Dean Walsh voided invoice INV-002 for $640.40 on 7 Ledger Ln.') === 0), JSON.stringify(emails.slice(m1).map(m => m.text.slice(0, 80))));
  });

  /* ── 7 · a change order: sent, checked by the server, revised, approved by the homeowner ── */
  let COID = null;
  await guard('change order · send, revise, sign-off', async () => {
    const h0 = histRows().length, m0 = emails.length;
    $(`CO.open();CO.newForm();true`);
    $(`document.getElementById('coTitle').value='Move the island';document.getElementById('coAmt').value='3,100';true`);
    await w.$eval('CO.save(true)'); await toServer();
    const co = Object.keys(srvColl('co')).map(id => Object.assign({ id }, srvColl('co')[id].data))[0] || null;
    COID = co && co.id;
    ck('the server holds CO-001, sent, revision 1, 310000 cents, and the server\'s check stamped it', !!co && co.status === 'sent' && co.no === 1 && co.rev === 1 && co.amountC === 310000 && co.verifiedRev === 1 && co.verifiedTotal === 310000, JSON.stringify(co));
    ck('the number CO-001 is claimed once on the server', !!srv('numbers', 'co-1'));
    /* a revision before the homeowner decides */
    $(`CO.openEdit('${COID}');document.getElementById('coAmt').value='3,250';true`);
    await w.$eval('CO.save(true)'); await toServer();
    const co2 = srv('co', COID).data;
    ck('revision: the server holds revision 2 at 325000 cents, checked again at revision 2', co2.rev === 2 && co2.amountC === 325000 && co2.verifiedRev === 2 && co2.verifiedTotal === 325000, JSON.stringify(co2));
    let L = linesSince(h0);
    ck('paper trail: CO-001 Sent 310000 (revision 1), then Updated 325000 (revision 2)', JSON.stringify(kinds(L)) === '["sent:310000","changed:325000"]' && L[0].rev === 1 && L[1].rev === 2, JSON.stringify(L));
    ck('receipts: the homeowner is emailed both, the update as "updated change order 1 for $3,250.00"', mailTo('ana@home.test', m0).length === 2 && mailTo('ana@home.test', m0)[1].text.indexOf('Dean Walsh updated change order 1 for $3,250.00 on 7 Ledger Ln.') === 0, JSON.stringify(emails.slice(m0).map(m => m.text.slice(0, 80))));
    /* the homeowner signs */
    await phone('ana', 'uH', ANA);
    const h1 = histRows().length, m1 = emails.length;
    $(`COH.attach(${P});true`); await settle();
    $(`COH.openDetail('${COID}');true`);
    const shown = text($("document.getElementById('infoBody').innerHTML"));
    ck('the homeowner sees "This adds $3,250.00 to your contract." above the button', shown.indexOf('This adds $3,250.00 to your contract.') >= 0, shown.slice(0, 300));
    for (let i = 0; i < 4 && srv('co', COID).data.status === 'sent'; i++) {   /* consent once, then the OK */
      const onConsent = $("!!document.querySelector('#cohRoot')&&/Sign electronically/.test(document.getElementById('infoTitle').textContent)");
      if (onConsent) await w.$eval(`COH.agree('${COID}')`); else await w.$eval(`COH.approve('${COID}')`);
      await settle();
    }
    await server();
    const co3 = srv('co', COID).data;
    ck('the server holds CO-001 approved at revision 2, by Ana Ruiz, with the sentence she saw', co3.status === 'approved' && co3.decidedRev === 2 && co3.decidedBy === 'uH' && co3.decidedName === 'Ana Ruiz' && co3.sentence === 'This adds $3,250.00 to your contract.', JSON.stringify(co3));
    L = linesSince(h1);
    ck('paper trail: Approved 325000, revision 2, signed by Ana Ruiz in the app, with the sentence', JSON.stringify(kinds(L)) === '["approved:325000"]' && L[0].rev === 2 && L[0].signedName === 'Ana Ruiz' && L[0].via === 'app' && L[0].sentence === 'This adds $3,250.00 to your contract.', JSON.stringify(L));
    const dean = mailTo('dean@builder.test', m1);
    ck('receipt: the builder is emailed "Ana Ruiz approved change order 1 for $3,250.00" and "What was agreed: This adds $3,250.00 to your contract."', dean.length === 1 && dean[0].text.indexOf('Ana Ruiz approved change order 1 for $3,250.00 on 7 Ledger Ln.') === 0 && dean[0].text.indexOf('What was agreed: This adds $3,250.00 to your contract.') > 0, JSON.stringify(dean.map(m => m.text.slice(0, 200))));
    try { $('closeInfo();true'); } catch (e) { /* closed */ }
    await phone('dean', 'uB', DEAN);
    $(`CO.attach(${P});true`); await settle();
    const bs = J(`(function(){var b=billingSummary(${P});return {co:b.co,coN:b.coN,coWaiting:b.coWaiting};})()`);
    ck('the builder\'s Money counts the approved change order once, +$3,250.00', bs.co === 3250 && bs.coN === 1 && bs.coWaiting === 0, JSON.stringify(bs));
  });

  /* ── 8 · costs: a budget line, a contract, a payment toward it, an edit ── */
  let LINE = null, CON = null, PAY = null;
  await guard('create · costs', async () => {
    const h0 = histRows().length;
    $(`openCostLine();document.getElementById('clLabel').value='Framing';document.getElementById('clBudget').value='40,000.10';document.getElementById('clExpect').value='';saveCostLine();true`);
    await flush();
    LINE = J(`(${P}.costs||[]).find(function(r){return r.rt==='line'&&r.label==='Framing';})||null`);
    $(`openCostActual(null,'${LINE && LINE.id}');setCaKind('committed');document.getElementById('caPayeeSel').value='__other';document.getElementById('caPayee').value='Timberline Framing';document.getElementById('caAmount').value='32,000.20';saveCostActual();true`);
    await flush();
    CON = J(`(${P}.costs||[]).find(function(r){return r.rt==='actual'&&r.kind!=='spent';})||null`);
    $(`openCostActual(null,'${LINE && LINE.id}');setCaKind('spent');document.getElementById('caPayeeSel').value='__other';document.getElementById('caPayee').value='Timberline Framing';document.getElementById('caAmount').value='12,000.30';saveCostActual();true`);
    await toServer();
    PAY = J(`(${P}.costs||[]).find(function(r){return r.rt==='actual'&&r.kind==='spent';})||null`);
    const c = srvColl('costs');
    ck('the server holds the line (4000010 cents), the contract (3200020) and the payment (1200030)',
      !!LINE && !!CON && !!PAY && (c[LINE.id] || {}).data && c[LINE.id].data.budgetC === 4000010 && c[CON.id].data.amountC === 3200020 && c[PAY.id].data.amountC === 1200030, JSON.stringify(c));
    ck('job costs write no money-history line (the history is the homeowner\'s money)', histRows().length === h0);
    const r = J(`(function(){var x=costLineRollup(${P},'${LINE && LINE.id}');return {committed:x.committed,spent:x.spent,remaining:x.remaining};})()`);
    ck('the Framing line reads committed $32,000.20, paid $12,000.30, $8,000.90 left', toCents(r.committed) === 3200020 && toCents(r.spent) === 1200030 && toCents(r.remaining) === 799990, JSON.stringify(r));
    /* edit the contract: the server's amount follows; nothing else on it changes */
    $(`openCostActual('${CON && CON.id}');document.getElementById('caAmount').value='33,000';saveCostActual();true`);
    await flush();
    const e = (srv('costs', CON.id) || {}).data || {};
    ck('edit: the contract is 3300000 cents on the server, same payee and line', e.amountC === 3300000 && e.payee === 'Timberline Framing' && e.lineId === LINE.id, JSON.stringify(e));
    const r2 = J(`(function(){var x=costLineRollup(${P},'${LINE && LINE.id}');return {remaining:x.remaining};})()`);
    ck('edit: the Framing line now has $7,000.10 left', toCents(r2.remaining) === 700010, JSON.stringify(r2));
  });

  /* ── 9 · a cleared field stays cleared after sync ── */
  await guard('cleared stays cleared · contract total', async () => {
    $(`openDraws();document.getElementById('dwContract').value='450,000';drawContractSave();true`);
    await flush();
    ck('set: the server\'s builders-only record holds the contract total, 45000000 cents, and the house record does not (issue 283)', srvPriv().contractC === 45000000 && !('contractC' in (srvDoc().meta || {})), JSON.stringify([srvPriv().contractC, (srvDoc().meta || {}).contractC]));
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone shows the $450,000.00 contract', $(`drawContractC(${P})`) === 45000000);
    await phone('dean', 'uB', DEAN);
    $(`openDraws();document.getElementById('dwContract').value='';drawContractSave();true`);
    await flush();
    ck('clear: the builder sees "Contract total cleared"', toasts().indexOf('Contract total cleared') >= 0);
    ck('clear: the server no longer has a contract total (builders-only record and house record)', !('contractC' in srvPriv()) && !('contractC' in (srvDoc().meta || {})), JSON.stringify([srvPriv().contractC, (srvDoc().meta || {}).contractC]));
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone (it had $450,000.00) now has no contract total', $(`drawContractC(${P})`) === 0 && !$(`'contractC' in ${P}`));
    /* that phone saves something else on the house: its old copy must not bring the total back */
    $(`${P}.phase='drywall';persist();true`); await flush();
    try { await w.$eval(`Sync._pushOne(${P})`); } catch (e) { /* a push error shows in the checks below */ }
    await settle();
    ck('the other builder saves the house: still no contract total on the server, and its edit landed', !('contractC' in (srvDoc().meta || {})) && !('contractC' in srvPriv()) && srvDoc().meta.phase === 'drywall', JSON.stringify(srvDoc().meta));
    await phone('dean', 'uB', DEAN);
    ck('the first phone, opened again, still has no contract total', $(`drawContractC(${P})`) === 0);
  });
  await guard('cleared stays cleared · projected cost on a budget line', async () => {
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='41,500';saveCostLine();true`);
    await flush();
    ck('set: the server\'s Framing line projects $41,500.00 (4150000 cents)', srv('costs', LINE.id).data.expectC === 4150000, JSON.stringify(srv('costs', LINE.id).data));
    await phone('pat', 'uB2', PAT);
    ck('the other builder sees projected $41,500.00', toCents(J(`costLineRollup(${P},'${LINE.id}').projected`)) === 4150000);
    await phone('dean', 'uB', DEAN);
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='';saveCostLine();true`);
    await flush();
    const d = srv('costs', LINE.id).data;
    ck('clear: the server\'s line has no projected cost in dollars (blank), its budget untouched', (d.expect === '' || d.expect == null) && C(d, 'budget') === 4000010, JSON.stringify(d));
    /* K2 (fixed): a cost record is written with merge, and a merge never deletes a key, so when the stamp dropped expectC on
       the phone the server kept expectC 4150000 beside expect "" (RESULTS-MONEY-TESTS.md, K2). The cost write now deletes the
       twin of a blank amount, the same way a docs record deletes a cleared line. */
    ck('clear: the projected cost\'s cents twin leaves the server too (no expectC once expect is blank)', !('expectC' in d), JSON.stringify({ expect: d.expect, expectC: d.expectC }));
    /* K2 with whole-cents conversion off (the default on a real house): the twin another phone stamped moves with the amount,
       and leaves with a cleared one, on the phone and on the server. Before, the edit kept the old twin (no stamp runs), the
       merge kept it on the server, and anything that reads the twin read the old projection. */
    const conv0 = $('_moneyConvRealOn()');
    const lineOnPhone = () => J(`(function(){var r=(${P}.costs||[]).find(function(x){return x.id==='${LINE.id}';});return {expect:r.expect,expectC:r.expectC,has:'expectC' in r};})()`);
    $("localStorage.setItem('plumb.moneyConvReal','1');true");
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='41,500';saveCostLine();true`);
    await flush();
    ck('conversion on: the projected cost is back, $41,500.00 with its twin 4150000 on the server', srv('costs', LINE.id).data.expectC === 4150000, JSON.stringify(srv('costs', LINE.id).data));
    $("localStorage.removeItem('plumb.moneyConvReal');true");
    ck('this builder phone now has whole-cents conversion off', $('_moneyConvRealOn()') === false);
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='42,000';saveCostLine();true`);
    await flush();
    let dk = srv('costs', LINE.id).data;
    ck('conversion off: a new projected cost moves its cents twin with it, $42,000.00 and 4200000, on the phone and the server',
      C(dk, 'expect') === 4200000 && dk.expectC === 4200000 && lineOnPhone().expectC === 4200000, JSON.stringify({ server: dk, phone: lineOnPhone() }));
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='';saveCostLine();true`);
    await flush();
    dk = srv('costs', LINE.id).data;
    ck('conversion off: clear: no projected cost and no cents twin, on the phone and the server, its budget untouched',
      (dk.expect === '' || dk.expect == null) && !('expectC' in dk) && lineOnPhone().has === false && C(dk, 'budget') === 4000010, JSON.stringify({ server: dk, phone: lineOnPhone() }));
    if (conv0) $("localStorage.setItem('plumb.moneyConvReal','1');true"); else $("localStorage.removeItem('plumb.moneyConvReal');true");
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone is back to projecting the budget, $40,000.10', toCents(J(`costLineRollup(${P},'${LINE.id}').projected`)) === 4000010, JSON.stringify(J(`costLineRollup(${P},'${LINE.id}')`)));
    const w0 = J('__F.writes.length'); await sleep(2500); await settle();
    const again = J(`__F.writes.filter(function(x){return /\\/costs\\//.test(x.path);}).length`);
    ck('the other builder\'s phone settles: it does not keep re-sending the cleared line (no write loop)', again <= 1, JSON.stringify({ writes: J('__F.writes.length') - w0, costWrites: again }));
    await phone('dean', 'uB', DEAN);
  });

  /* ── 9b · amounts an older phone saved, with float noise ── */
  await guard('older phone amounts', async () => {
    /* amounts an older phone saved in dollars, with float noise, read the same on every screen, half a cent up */
    $(`__F.put('${SID}','pmts','old1',{data:{id:'old1',label:'Old phone A',amount:0.285,date:'2026-11-01'},updatedAt:1,updatedBy:'dev_old',updatedByUid:'uB'});__F.put('${SID}','pmts','old2',{data:{id:'old2',label:'Old phone B',amount:1.005,date:'2026-11-02'},updatedAt:1,updatedBy:'dev_old',updatedByUid:'uB'});true`);
    await settle();
    const list = text($(`paymentsListHTML(${P})`));
    ck('payments an older phone saved as 0.285 and 1.005 show as $0.29 and $1.01', list.indexOf('$0.29') >= 0 && list.indexOf('$1.01') >= 0, list.slice(0, 400));
    const mc = J(`houseMoneyCsv(${P})`);
    ck('and the money CSV writes them as 0.29 and 1.01', /,0\.29,/.test(mc) && /,1\.01,/.test(mc), mc);
    ck('Total received counts them in whole cents: $7,001.36', (list.match(/Total received (\S+)/) || [])[1] === '$7,001.36', list.slice(0, 300));
    /* take them off again so the export checks below read the story's own money */
    const gone = J(`(function(){var c=__F.site('${SID}').colls.pmts;delete c.old1;delete c.old2;var p=${P};p.payments=p.payments.filter(function(x){return x.id!=='old1'&&x.id!=='old2';});return true;})()`);
    ck('(cleanup) the older-phone payments are taken off again', gone === true);
  });

  /* ── 10 · EXPORT: CSVs and the house record agree with the screens and the server, to the cent ── */
  await guard('export · CSV files and the house record', async () => {
    const csv = J(`costsCsv(${P})`);
    ck('cost CSV (for the accountant): the contract 33000.00 and the payment 12000.30, two decimals, no float noise',
      /,33000\.00(,|$)/m.test(csv) && /,12000\.30(,|$)/m.test(csv) && !/\d\.\d{3,}/.test(csv), csv.slice(0, 400));
    const jc = J(`jobCostCsv(${P})`);
    ck('cost report CSV: Framing budget 40000.10, contracted 33000.00, paid 12000.30', /Framing/.test(jc) && jc.indexOf('40000.10') >= 0 && jc.indexOf('33000.00') >= 0 && jc.indexOf('12000.30') >= 0 && !/\d\.\d{3,}/.test(jc), jc.slice(0, 400));
    const mc = J(`houseMoneyCsv(${P})`);
    if (process.env.MONEY_DEBUG) console.log(mc);
    ck('money CSV: INV-001 at 18324.95, paid 6000.07, balance 12324.88; INV-002 void, so nothing is due on it (#508: it said 640.40); the live payments 6000.07 (check 1002) and 999.99 each on their own row',
      /^[^,\n]*,Invoice,INV-001,Kitchen upgrades,18324\.95,6000\.07,12324\.88,/m.test(mc) && /^[^,\n]*,Invoice,INV-002,Deck,640\.40,0\.00,0\.00,Void/m.test(mc) && /,Payment,INV-001,[^\n]*,6000\.07,[^\n]*check 1002/.test(mc) && /,Payment,,Allowance top-up,999\.99,/.test(mc) && !/\d\.\d{3,}/.test(mc), mc);
    ck('money CSV: voided payments are not rows (today they are only on the paper trail and the invoice page)', !/,5000\.00,|,18495\.05,,|,2500\.01,/.test(mc), mc);
    /* one number, every surface: Paid on Money, Payments, the house record, the homeowner's page, and the paper trail */
    const paidC = J(`toC(billingSummary(${P}).paid)`);
    const list = (text($(`paymentsListHTML(${P})`)).match(/Total received (\S+)/) || [])[1];
    const hx = (J(`(houseExportParts(${P},'builder').sections.find(function(s){return s.key==='invoices';}).rows.find(function(x){return x.a==='Paid';})||{}).b`));
    let trail = 0; histRows().forEach(l => { if (l.kind === 'payment') trail += l.amountC; if (l.kind === 'payment_voided') trail -= l.amountC; });
    let srvPaid = 0; Object.values(srvColl('inv')).forEach(x => (x.data.payments || []).forEach(p => { if (!p.voidedAt) srvPaid += p.amountC; })); Object.values(srvColl('pmts')).forEach(x => { if (!x.data.voidedAt) srvPaid += x.data.amountC; });
    ck('Paid agrees everywhere: Money, Payments list, house record, server records and the paper trail (payments minus voids)',
      paidC === srvPaid && paidC === trail && list === money(paidC) && hx === money(paidC), JSON.stringify({ paidC, srvPaid, trail, list, hx }));
    /* every money total on the house record is the app's own figure */
    const bs = J(`billingSummary(${P})`);
    ck('the house record\'s money rows carry no float noise', !/\d\.\d{3,}/.test(JSON.stringify(J(`houseExportParts(${P},'builder')`))));
    ck('Balance due is INV-001\'s $12,324.88 (INV-002 is void, voided payments do not count)', toCents(bs.balanceDue) === 1232488, JSON.stringify(bs));
  });

  await guard('export · QuickBooks', async () => {
    const purchases = []; const seenReq = {};
    const qbo = { freshTokens: async () => ({ realmId: 'R1', accessToken: 'T' }), ensureAccount: async (t, n) => 'acct:' + n, ensureCustomer: async () => 'cust1', ensureVendor: async (t, n) => 'v:' + n,
      createPurchase: async (t, p) => { if (p.requestId && seenReq[p.requestId]) return seenReq[p.requestId]; const id = 'P' + (purchases.length + 1); purchases.push(p); if (p.requestId) seenReq[p.requestId] = id; return id; } };
    const h0 = histRows().length;
    const r1 = await xc.exportCosts(db, 'uB', SID, { qbo, now: () => T0 });
    await settle();
    ck('the export sends one purchase: the payment, $12,000.30 to Timberline Framing, in whole cents (a signed contract is not an expense)', purchases.length === 1 && purchases[0].amountC === 1200030 && r1.created === 1, JSON.stringify({ r1, purchases }));
    const pay = srv('costs', PAY.id).data;
    ck('the server marks the payment as in QuickBooks, its amount untouched', !!pay.qbId && pay.amountC === 1200030 && !srv('costs', CON.id).data.qbId, JSON.stringify(pay));
    ck('the builder\'s phone shows "Already in QuickBooks" on it', $(`(function(){openCostActual('${PAY.id}');var t=document.getElementById('caQbFlag').textContent;closeCostActual();return t;})()`).indexOf('Already in QuickBooks') >= 0);
    const r2 = await xc.exportCosts(db, 'uB', SID, { qbo, now: () => T0 + 1 });
    ck('a second export sends nothing (once per cost)', purchases.length === 1 && r2.created === 0, JSON.stringify(r2));
    ck('the export writes no money-history line', histRows().length === h0);
  });

  /* ── 11 · the whole paper trail: append-only, one line per event, in the order it happened ── */
  await guard('paper trail · the whole story', async () => {
    const all = histRows();
    const ids = new Set(all.map(l => l.id));
    ck('every line has a server time, a kind, a record and the event it came from; no two lines share an id', all.every(l => Number.isFinite(l.at) && l.kind && l.ref != null && l.src) && ids.size === all.length, JSON.stringify(all.filter(l => !(Number.isFinite(l.at) && l.kind && l.src))));
    const story = all.filter(l => l.refType === 'inv' && l.ref === INV1.id).map(l => l.kind);
    ck('INV-001\'s story, in order: Sent, Approved, Payment, Payment voided, Paid, Payment, Payment voided, Credit added, Charge added, Payment',
      JSON.stringify(story) === JSON.stringify(['sent', 'approved', 'payment', 'payment_voided', 'paid', 'payment', 'payment_voided', 'credit_added', 'charge_added', 'payment']), JSON.stringify(story));
    const sentReceipts = all.filter(l => rc.RECEIPT_KINDS.includes(l.kind));
    ck('every line that takes a receipt has one: archived, fingerprinted and marked sent', sentReceipts.every(l => l.fp && l.rcStatus === 'sent' && archived['archive/' + SID + '/' + l.id + '.pdf']), JSON.stringify(sentReceipts.filter(l => !(l.fp && l.rcStatus === 'sent')).map(l => l.kind + ' ' + l.id)));
    ck('no receipt went to anyone but the homeowner and the two builders with money', emails.every(m => ['ana@home.test', 'dean@builder.test', 'pat@builder.test'].includes(m.to)), JSON.stringify(Array.from(new Set(emails.map(m => m.to)))));
  });

  } catch (e) { if (!(e && e.bail)) throw e; }
  /* ── 12 · two phones on a bad signal: payments and voids made while this phone had no signal all land, once ── */
  await guard('two phones, no signal', async () => {
    const chip = id => text($(`(function(){var v=${P}.invoices.find(function(x){return x.id==='${'${id}'}';});return invStatusChip(invState(v));})()`.replace("'${id}'", "'" + id + "'")));
    /* another phone's write lands on the server now (it has signal), and the server's trigger runs for it, as in production */
    const other = async (id, fn, who) => { who = who || 'uB2';
      $(`(function(){var d=JSON.parse(JSON.stringify(__F.site('${SID}').colls.inv['${'${ID}'}']));(${fn})(d.data);d.updatedBy='dev_'+'${'${WHO}'}';d.updatedByUid='${'${WHO}'}';d.byUid='${'${WHO}'}';__F.put('${SID}','inv','${'${ID}'}',d);return true;})()`.split("'${ID}'").join("'" + id + "'").split("${WHO}").join(who));
      await server(); };
    /* a new invoice, due yesterday: it reads Past due on the list */
    $(`invCompose();document.getElementById('invTitle2').value='Fixtures';document.getElementById('invExLabel').value='Light fixtures';document.getElementById('invExAmount').value='900';invSave(false);true`);
    await toServer();
    const inv3 = findInv('INV-003');
    ck('INV-003 is sent, $900.00, and reads Sent', !!inv3 && srv('inv', inv3.id).data.totalC === 90000 && chip(inv3.id) === 'Sent', chip(inv3.id));
    /* A · no signal here; another phone records $200.00 meanwhile; this phone records $300.00 */
    const h0 = histRows().length;
    $('__F.offline();true');
    tapsFree();
    $(`openInvoiceDetail('${SID}','${inv3.id}','builder');document.getElementById('invPayAmt').value='300';document.getElementById('invPayNote').value='cash';invAddPayment('${SID}','${inv3.id}');true`);
    await other(inv3.id, "function(d){d.payments.push({id:'pmPat1',amount:200,amountC:20000,date:'2026-12-09',note:'from the office'});}");
    ck('no signal: this phone shows its $300.00 payment, Partial, $600.00 left', chip(inv3.id) === 'Partial' && toasts().indexOf('Payment recorded — $600.00 left') >= 0, chip(inv3.id));
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer();
    let s = srv('inv', inv3.id).data;
    ck('signal back: the server holds both payments once each, the other phone\'s first, $400.00 left',
      JSON.stringify(s.payments.map(x => C(x, 'amount'))) === '[20000,30000]' && s.status === 'sent' && s.totalC === 90000, JSON.stringify(s.payments));
    ck('this phone agrees: both payments, $400.00 due', JSON.stringify(J(`${P}.invoices.find(function(x){return x.id==='${inv3.id}';}).payments.map(function(x){return x.amount;})`)) === '[200,300]' && J(`invBalance(${P}.invoices.find(function(x){return x.id==='${inv3.id}';}))`) === 400);
    let L = linesSince(h0);
    ck('paper trail: one Payment line each, $200.00 by Pat Lee and $300.00 by Dean Walsh', JSON.stringify(L.filter(l => l.kind === 'payment').map(l => l.amountC + ':' + l.byName).sort()) === '["20000:Pat Lee","30000:Dean Walsh"]', JSON.stringify(L));
    /* B · no signal here; this phone voids the other phone's $200.00; meanwhile the other phone records $50.00 */
    const h1 = histRows().length;
    $('__F.offline();true');
    answerPrompt(`invVoidPayment('${SID}','${inv3.id}','id:pmPat1')`, 'Counted twice');
    await other(inv3.id, "function(d){d.payments.push({id:'pmPat2',amount:50,amountC:5000,date:'2026-12-10',note:'card'});}");
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer();
    s = srv('inv', inv3.id).data;
    ck('signal back: the $200.00 is void on the server with this phone\'s reason, and the other phone\'s $50.00 is kept',
      s.payments.length === 3 && s.payments[0].voidReason === 'Counted twice' && !s.payments[1].voidedAt && C(s.payments[2], 'amount') === 5000 && !s.payments[2].voidedAt, JSON.stringify(s.payments));
    ck('INV-003 has $550.00 left on the server and this phone, Partial', J(`invBalance(${P}.invoices.find(function(x){return x.id==='${inv3.id}';}))`) === 550 && chip(inv3.id) === 'Partial');
    L = linesSince(h1);
    ck('paper trail: Payment voided 20000 "Counted twice" and Payment 5000, once each', JSON.stringify(kinds(L).sort()) === '["payment:5000","payment_voided:20000"]', JSON.stringify(L));
    /* C · no signal here; this phone records $550.00 (paid in full); meanwhile the homeowner approves it on their phone */
    const h2 = histRows().length;
    $('__F.offline();true');
    tapsFree();
    $(`openInvoiceDetail('${SID}','${inv3.id}','builder');invAddPayment('${SID}','${inv3.id}',true);true`);
    await other(inv3.id, "function(d){d.status='approved';d.approvedAt=1796900000000;d.approvedTotal=900;d.approvedBy='Ana Ruiz';}", 'uH');
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer();
    s = srv('inv', inv3.id).data;
    ck('signal back: the homeowner\'s OK is kept (approved at $900.00 by Ana Ruiz), the $550.00 lands, and INV-003 is paid',
      s.status === 'paid' && s.approvedAt === 1796900000000 && s.approvedTotal === 900 && s.approvedBy === 'Ana Ruiz' && s.payments.length === 4 && C(s.payments[3], 'amount') === 55000, JSON.stringify(s));
    ck('INV-003 reads Paid on this phone', chip(inv3.id) === 'Paid', chip(inv3.id));
    L = linesSince(h2);
    ck('paper trail: the homeowner\'s Approved (Ana Ruiz), then Paid 90000 and Payment 55000, once each', ['approved:90000', 'paid:90000', 'payment:55000'].every(k => kinds(L).filter(x => x === k).length === 1) && L.find(l => l.kind === 'approved').byName === 'Ana Ruiz', JSON.stringify(kinds(L)));
    /* E · each phone pays part; together they pay it off: the merged invoice is paid on the server and on this phone */
    $(`invCompose();document.getElementById('invTitle2').value='Paint';document.getElementById('invExLabel').value='Accent wall';document.getElementById('invExAmount').value='400';invSave(false);true`);
    await toServer();
    const inv5 = findInv('INV-004');
    const h4 = histRows().length;
    $('__F.offline();true');
    tapsFree();
    $(`openInvoiceDetail('${SID}','${inv5.id}','builder');document.getElementById('invPayAmt').value='250';invAddPayment('${SID}','${inv5.id}');true`);
    await other(inv5.id, "function(d){d.payments.push({id:'pmPat3',amount:150,amountC:15000,date:'2026-12-10',note:'transfer'});}");
    ck('no signal: this phone has only its own $250.00, Partial', chip(inv5.id) === 'Partial', chip(inv5.id));
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer();
    s = srv('inv', inv5.id).data;
    ck('signal back: $150.00 + $250.00 pay the $400.00 off: paid on the server, Paid on this phone', s.status === 'paid' && JSON.stringify(s.payments.map(x => C(x, 'amount'))) === '[15000,25000]' && chip(inv5.id) === 'Paid', JSON.stringify({ st: s.status, chip: chip(inv5.id) }));
    L = linesSince(h4);
    ck('paper trail: two Payment lines and one Paid line of 40000', kinds(L).filter(k => k.indexOf('payment:') === 0).length === 2 && kinds(L).filter(k => k === 'paid:40000').length === 1, JSON.stringify(kinds(L)));
    /* F · another phone adds a credit while this phone, with no signal, records a payment: both stand */
    $(`invCompose();document.getElementById('invTitle2').value='Trim';document.getElementById('invExLabel').value='Crown trim';document.getElementById('invExAmount').value='1,000';invSave(false);true`);
    await toServer();
    const inv6 = findInv('INV-005');
    $('__F.offline();true');
    tapsFree();
    $(`openInvoiceDetail('${SID}','${inv6.id}','builder');document.getElementById('invPayAmt').value='300';invAddPayment('${SID}','${inv6.id}');true`);
    await other(inv6.id, "function(d){d.items.push({label:'Short a piece',amount:-100,amountC:-10000,adj:true});d.total=900;d.totalC=90000;}");
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer();
    s = srv('inv', inv6.id).data;
    ck('signal back: the other phone\'s credit is kept ($900.00, twin agrees) and this phone\'s $300.00 lands: $600.00 left',
      s.items.length === 2 && C(s, 'total') === 90000 && s.payments.length === 1 && C(s.payments[0], 'amount') === 30000 && J(`invBalance(${P}.invoices.find(function(x){return x.id==='${inv6.id}';}))`) === 600, JSON.stringify({ items: s.items, total: s.total, totalC: s.totalC, p: s.payments }));
    /* D · no signal here; this phone records $120.00 on a new invoice while the other phone voids it: the money is kept outside invoices */
    $(`invCompose();document.getElementById('invTitle2').value='Hardware';document.getElementById('invDue').value='2026-01-02';document.getElementById('invExLabel').value='Door hardware';document.getElementById('invExAmount').value='480';invSave(false);true`);
    await toServer();
    const inv4 = findInv('INV-006');
    ck('INV-006 was due Jan 2, 2026 and reads Past due', !!inv4 && chip(inv4.id) === 'Past due', inv4 && chip(inv4.id));
    const h3 = histRows().length, paid0 = J(`toC(billingSummary(${P}).paid)`);
    $('__F.offline();true');
    tapsFree();
    $(`openInvoiceDetail('${SID}','${inv4.id}','builder');document.getElementById('invPayAmt').value='120';document.getElementById('invPayNote').value='check 2210';invAddPayment('${SID}','${inv4.id}');true`);
    await other(inv4.id, "function(d){d.status='void';d.voidedAt=1796900000001;d.voidReason='Wrong house';}");
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await sleep(300); await toServer(); await toServer();
    s = srv('inv', inv4.id).data;
    const loose = Object.values(srvColl('pmts')).map(x => x.data).filter(x => /INV-006/.test(x.label || ''));
    ck('signal back: INV-006 stays void with no payment on it, and the $120.00 is kept once as a payment outside invoices, "check 2210 · INV-006"',
      s.status === 'void' && (s.payments || []).length === 0 && loose.length === 1 && C(loose[0], 'amount') === 12000 && loose[0].label === 'check 2210 · INV-006', JSON.stringify({ s: s.payments, loose }));
    ck('Paid went up by exactly $120.00', J(`toC(billingSummary(${P}).paid)`) - paid0 === 12000, J(`toC(billingSummary(${P}).paid)`) - paid0);
    L = linesSince(h3);
    ck('paper trail: Voided (by Pat Lee) and one Payment line of 12000, outside invoices', kinds(L).filter(k => k === 'payment:12000').length === 1 && L.find(l => l.kind === 'payment').refType === 'pmt' && L.some(l => l.kind === 'voided' && l.byName === 'Pat Lee'), JSON.stringify(L));
  });

  /* ── 12b · CREATE: the budget from a spreadsheet (#515), on this house with its payments, contracts and invoices in place ── */
  await guard('import · budget lines from a spreadsheet', async () => {
    const file = async txt => { $("openCsvImport('budget');true"); await w.$eval(`csvPicked({files:[new File([${JSON.stringify(txt)}],'budget.csv')],value:''})`); return text($("document.getElementById('csvBody').innerHTML")); };
    const goText = () => $("document.getElementById('csvGo').textContent"), go = () => $("document.getElementById('csvGo').onclick();true");
    const money0 = () => JSON.stringify([srvColl('costs'), srvColl('inv'), srvColl('pmts')]);
    const all0 = srvColl('costs'), before = money0(), h0 = histRows().length;
    const paid = Object.values(all0).map(x => x.data).find(x => x.rt === 'line' && Object.values(all0).some(a => a.data.kind === 'spent' && a.data.lineId === x.id));
    ck('the house already has a budget line with a payment on it', !!paid, JSON.stringify(Object.keys(all0)));
    /* a file with one bad row saves nothing at all */
    let seen = await file('Line Name,Budget,Contracted\nGood line,"$1,000.00",\nCredit line,-250,\n');
    ck('a row below zero is named on the screen, with what to do', /1 row needs a fix\. Nothing is saved until every row is right/.test(seen) && /Budget is below zero: -250/.test(seen), seen);
    ck('the button only offers another file, and the save itself refuses too', goText() === 'Choose file' && $("csvSave();true") && $("!!_csv") === true, goText());
    await toServer();
    ck('nothing of that file reached the phone or the server', money0() === before && J(`costLines(${P}).filter(function(l){return l.label==='Good line';}).length`) === 0);
    /* the real file: two new lines (one signed), the paid line with other numbers, and a total row */
    const cents = J(`toC(costSummary(${P}).budget)`), con0 = J(`toC(costSummary(${P}).committed)`), spent0 = J(`toC(costSummary(${P}).spent)`);
    seen = await file('Cost Code,Line Name,Budget,Contracted\nInsulation,Batts and foam,"$18,250.10","$17,900.05"\n,' + '"' + paid.label + '"' + ',1,1\n,Closet shelving,"4,300.20",\nTotal,,"$22,551.30",\n');
    ck('the check shows the file\'s own totals and the house budget before and after', /3 Lines in the file \$22,551\.30 Budget \$17,901\.05 Contracted/.test(seen) && seen.includes('goes from ' + money(cents) + ' to ' + money(cents + 2255030)), seen);
    ck('each row says what happens to it: 2 to add, 1 already here, 1 left out', /2 to add · 1 already here · 1 left out/.test(seen) && /Already here with payments logged/.test(seen) && /A total row/.test(seen) && goText() === 'Save 2 lines', seen);
    ck('nothing is saved while the builder is only looking', money0() === before);
    go(); ck('it says what it saved, and a second tap has nothing to save', toasts().includes('2 budget lines saved') && $("csvSave();document.getElementById('csvScrim').classList.contains('show')") === false);
    await toServer();
    const now = srvColl('costs'), fresh = Object.keys(now).filter(id => !all0[id]).map(id => now[id].data);
    const batts = fresh.find(x => x.label === 'Batts and foam'), con = fresh.find(x => x.kind === 'committed'), shelf = fresh.find(x => x.label === 'Closet shelving');
    ck('the server holds two new lines in whole cents and one contract, on its own line', fresh.length === 3 && !!batts && !!con && !!shelf && C(batts, 'budget') === 1825010 && batts.trade === 'insul' && C(shelf, 'budget') === 430020 && C(con, 'amount') === 1790005 && con.lineId === batts.id, JSON.stringify(fresh));
    ck('every cost, payment and invoice that was there is exactly as it was', Object.keys(all0).every(id => JSON.stringify(now[id]) === JSON.stringify(all0[id])) && JSON.stringify([srvColl('inv'), srvColl('pmts')]) === JSON.stringify(JSON.parse(before).slice(1)));
    ck('budget and contracted go up by the file, paid does not move', J(`toC(costSummary(${P}).budget)`) - cents === 2255030 && J(`toC(costSummary(${P}).committed)`) - con0 === 1790005 && J(`toC(costSummary(${P}).spent)`) === spent0);
    ck('the homeowner\'s money history gets no line from it', histRows().length === h0);
    /* the file changes and comes in again: only the unpaid line moves, and the old budget is kept */
    seen = await file('Category,Line Name,Budget,Contracted\nInsulation,Batts and foam,19000,20000\n,Closet shelving,4300.20,4100\n');
    ck('a changed budget and a first contract are shown; a contract already there stays', /Budget goes from \$18,250\.10 to \$19,000\.00/.test(seen) && /Contracted stays at \$17,900\.05/.test(seen) && /Adds a contract for \$4,100\.00/.test(seen) && goText() === 'Save 2 lines', seen);
    /* another phone changes the budget while this one is looking at the check: what is saved is always what was read */
    $(`Data.updateCost('${shelf.id}',{budget:4000});true`); go();
    ck('a budget that changed underneath is shown again before anything saves', toasts().includes('This list changed while you were looking. Check it again.') && text($("document.getElementById('csvBody').innerHTML")).includes('Budget goes from $4,000.00 to $4,300.20'));
    go(); await toServer();
    const b2 = srv('costs', batts.id).data, s2 = srv('costs', shelf.id).data;
    ck('the server has the new budgets, each old amount kept in the line\'s history', C(b2, 'budget') === 1900000 && b2.revs.length === 1 && C(b2.revs[0], 'from') === 1825010 && b2.revs[0].note === 'From your spreadsheet' && C(s2, 'budget') === 430020 && s2.revs.length === 1, JSON.stringify([b2, s2]));
    ck('one contract each, never a second', JSON.stringify(Object.values(srvColl('costs')).map(x => x.data).filter(x => x.kind === 'committed' && [batts.id, shelf.id].includes(x.lineId)).map(x => C(x, 'amount')).sort()) === '[1790005,410000]');
    /* who may: a builder without Money, a crew and the homeowner never see the sheet */
    const opens = ses => $(`(function(){var s=state.session;state.session=${JSON.stringify(ses)};try{openCsvImport('budget');return document.getElementById('csvScrim').classList.contains('show');}finally{state.session=s;}})()`);
    ck('a builder with Money off, a crew and the homeowner cannot open it', ![{ role: 'builder', name: 'Lee', auth: { uid: 'uX' }, rpRole: 'superintendent', gates: { moneyJob: 0, moneyCo: 0 } }, { role: 'subs', name: 'Crew' }, ANA].some(opens));
    toasts();
  });

  /* ── 13 to 21 · #508, the edges: every screen's rows add up to the cent, on the phone and on a computer ──
     Each house here is a practice house (it never syncs), so the story above is untouched. What is expected is worked out in
     this file in whole cents, by hand or from the made-up records, never by asking the app's own totals. */
  await edgeChecks({ w, $, J, ck, guard, text, answerPrompt, tapsFree, toasts, db, srvColl, settle, SID });

  try { w.close(); } catch (e) { /* closed */ }
  return out;
}

async function edgeChecks(x) {
  const { w, $, J, ck, guard, text, answerPrompt, tapsFree, toasts } = x;
  const E = "state.projects.find(function(p){return p.id==='edge';})";
  const house = o => $(`(function(){state.projects=state.projects.filter(function(p){return p.id!=='edge';});var p=Object.assign({id:'edge',sample:true,name:'1 Edge Ct',street:'1 Edge Ct',nextId:1,phase:'framing',
    subs:[],items:[],logs:[],docs:[],bookings:[],stageDone:{},members:{},memberInfo:{},selections:[],invoices:[],payments:[],costs:[],draws:[]},${JSON.stringify(o || {})});state.projects.push(p);state.activeId='edge';return true;})()`);
  /* a printed amount in cents: "$1,234.50", "−$0.10", "+$5.00"; NaN when there is no amount */
  const m = s => { const r = /([\u2212+-]?)\$([\d,]+)\.(\d\d)/.exec(String(s)); return r ? (r[1] === '\u2212' || r[1] === '-' ? -1 : 1) * (Number(r[2].replace(/,/g, '')) * 100 + Number(r[3])) : NaN; };
  /* what a card or sheet shows: { label: cents }, from its label and amount pairs, plus the text of the whole thing */
  const shown = expr => { const L = J(`(function(){var d=document.createElement('div');d.innerHTML=${expr};return [].map.call(d.querySelectorAll('.lr,.ld-sub,.ld-tot,.sro,.bgt-cardgrid>div'),function(r){var s=r.querySelector('span:not(.v)'),b=r.querySelector('b,.v');return [s?s.textContent.trim():'',b?b.textContent.trim():''];});})()`);
    const o = {}; L.forEach(([k, v]) => { if (k && !(k in o)) o[k] = m(v); }); return o; };
  const LEDGER = `clientCostsHTML(${E}).ledger`;
  /* #709: the builder reads these totals on the Invoices sheet's Ledger tab (Selections lost its own summary card) */
  const TAB = `(function(){invMode='ledger';renderInvoices();return document.getElementById('invBody').innerHTML;})()`;
  const DETAIL = `ledgerDetailHTML(${E})`;
  const LIST = `(function(){invMode='list';renderInvoices();return document.getElementById('invBody').innerHTML;})()`;
  const RECORD = `(function(){return houseExportParts(${E},'builder').sections.find(function(s){return s.key==='invoices';}).rows.map(function(r){return '<div class="lr"><span>'+r.a+'</span><b>'+r.b+'</b></div>';}).join('');})()`;
  const n = v => (Number.isFinite(v) ? v : 0);
  /* the rows of the homeowner's page and the Selections card, added the way a person would add them */
  const addsUp = r => {
    const paid = 'Paid on invoices' in r ? r['Paid on invoices'] : n(r.Paid), short = 'Balance due' in r;
    const bal = short ? r['Balance due'] : r['Balance due on invoices'];
    const end = short ? bal : 'Your credit' in r ? -r['Your credit'] : 'Homeowner\u2019s credit' in r ? -r['Homeowner\u2019s credit'] : 'Still to pay' in r ? r['Still to pay'] : r['Still owed'];
    return bal === Math.max(0, r.Invoiced + paid) && end === r.Invoiced + paid + n(r['Not yet invoiced']) + n(r['Paid outside invoices'])
      && r.Invoiced + n(r['Not yet invoiced']) === r['Upgrades minus credits'] + n(r['Change orders']) + n(r['Payment stages']);
  };
  const csvCol = (csv, name) => { const L = csv.split('\r\n').map(l => { const c = []; l.replace(/("(?:[^"]|"")*"|[^,]*)(,|$)/g, (a, v, e) => { c.push(v.replace(/^"|"$/g, '')); return a && e ? '' : ''; }); return c; }); const k = L[0].indexOf(name); return L.slice(1).map(r => ({ name: r[0], kind: r[1], c: r[k] === '' || r[k] == null ? 0 : toCents(r[k]) })); };
  const sum = a => a.reduce((s, v) => s + v, 0);

  await guard('edge · one invoice holding an upgrade, a stage and change orders', async () => {
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1000.10, invoicedIn: 'i1' }, { id: 2, item: 'Lights', cat: 'Lighting', status: 'selected', approved: true, price: -250.05 }],
      invoices: [
        { id: 'i1', no: 'INV-001', title: 'Slab', status: 'sent', t: 1, total: 45599.85, items: [{ label: 'Range', amount: 1000.10, selId: 1 }, { label: 'Slab poured', amount: 42000, drawId: 'd1' }, { label: 'CO-001', amount: 3000, coId: 'c1' }, { label: 'CO-002 credit', amount: -2400.25 + 2000, coId: 'c2' }], payments: [{ id: 'a', amount: 20000 }, { id: 'b', amount: 500, voidedAt: 5, voidReason: 'Bounced' }] },
        { id: 'i2', no: '', title: 'Later', status: 'draft', t: 2, total: 500, items: [{ label: 'Extra outlet', amount: 500 }], payments: [] },
        { id: 'i3', no: 'INV-002', title: 'Mistake', status: 'void', t: 3, total: 700, items: [{ label: 'Wrong house', amount: 700 }], payments: [] }],
      payments: [{ id: 'l', label: 'Deposit', amount: 150 }] });
    const want = { 'Upgrades & overages': 100010, 'Upgrades minus credits': 75005, 'Change orders': 259975, 'Payment stages': 4200000, Invoiced: 4559985, 'Paid on invoices': -2000000, 'Balance due on invoices': 2559985, 'Not yet invoiced': -25005, 'Paid outside invoices': -15000 };
    const has = (r, extra) => Object.entries(Object.assign({}, want, extra)).every(([k, v]) => r[k] === v);
    const ho = shown(LEDGER), tab = shown(TAB), det = shown(DETAIL);
    ck('homeowner page: a payment stage and a change order are their own lines, never upgrades; every row is exact and Still to pay is $25,199.80', has(ho, { 'Still to pay': 2519980 }) && addsUp(ho), JSON.stringify(ho));
    ck('the builder\'s Invoices ledger tab shows the same totals, Still owed $25,199.80', tab['Still owed'] === 2519980 && tab.Invoiced === 4559985 && JSON.stringify(tab) === JSON.stringify(det), JSON.stringify(tab));
    ck('the itemized ledger: totals match', det['Total upgrades & overages'] === 100010 && det['Total credits'] === -25005 && det['Upgrades minus credits'] === 75005 && det['Change orders'] === 259975 && det['Payment stages'] === 4200000 && det.Invoiced === 4559985 && det['Total received'] === -2015000 && det['Still owed'] === 2519980, JSON.stringify(det));
    const items = J(`(function(){var d=document.createElement('div');d.innerHTML=${DETAIL};var o={},k='';[].forEach.call(d.children,function(r){if(r.className.indexOf('ld-sec')>=0){k=r.textContent;o[k]=[];}else if(r.className.indexOf('ld-li')>=0&&r.className.indexOf('ld-void')<0)o[k].push(r.querySelector('b').textContent);});return o;})()`);
    ck('the itemized ledger: the rows in each section add up to its total (no draft, change order or stage among the upgrades)', sum(items['Upgrades & overages'].map(m)) === 100010 && sum(items.Credits.map(m)) === -25005 && sum(items['Payments received'].map(m)) === -2015000, JSON.stringify(items));
    const list = shown(LIST);
    ck('Invoices list: Balance due on invoices is Invoiced less Paid on invoices, and the deposit is on its own row', list.Invoiced === 4559985 && list['Paid on invoices'] === 2000000 && list['Paid outside invoices'] === 15000 && list['Balance due on invoices'] === 2559985 && !('Paid' in list), JSON.stringify(list));
    const rec = shown(RECORD);
    ck('house record: the same rows, and Paid is the two kinds of payment together', rec.Invoiced === 4559985 && rec['Paid on invoices'] === 2000000 && rec['Paid outside invoices'] === 15000 && rec.Paid === 2015000 && rec['Balance due on invoices'] === 2559985, JSON.stringify(rec));
    const line = $(`houseMoneyLine(${E})`).replace(/\u00a0/g, ' ');
    ck('house page: Paid $20,150.00 of $45,349.80 · owed $25,199.80 (paid and owed add up to the whole)', line === 'Paid $20,150.00 of $45,349.80 · owed $25,199.80', line);
    const bc = $(`billingCardHTML(${E})`), card = shown(`billingCardHTML(${E})`);
    ck('Money card: Still owed is Invoiced less Paid, with the credit not yet invoiced named on the card; the bar is 44%', card['Still owed'] === 2519980 && card.Invoiced === 4559985 && card.Paid === 2015000 && /\$250\.05 credit not yet invoiced/.test(bc) && /width:44%/.test(bc), text(bc));
    const csv = csvCol(J(`houseMoneyCsv(${E})`), 'Balance');
    ck('money spreadsheet: the Balance column adds up to Balance due on invoices (nothing due on a draft or a void invoice)', sum(csv.map(r => r.c)) === 2559985, JSON.stringify(csv));
  });

  await guard('edge · credits, a $0.00 invoice and an overpaid invoice', async () => {
    const one = (o, more) => house(Object.assign({ invoices: [Object.assign({ id: 'i1', no: 'INV-001', title: 'Credit', status: 'sent', t: 1, due: '2026-01-02', payments: [] }, o)] }, more));
    one({ total: -200.25, items: [{ label: 'Credit', amount: -200.25 }] });
    let r = shown(LEDGER);
    ck('a credit invoice reads Invoiced \u2212$200.25 and Your credit $200.25 (it said Invoiced $200.25, Balance due $0.00)', r.Invoiced === -20025 && r['Your credit'] === 20025 && r['Balance due on invoices'] === 0 && addsUp(r), JSON.stringify(r));
    ck('and the itemized ledger agrees', shown(DETAIL).Invoiced === -20025 && shown(DETAIL)['Homeowner\u2019s credit'] === 20025, JSON.stringify(shown(DETAIL)));
    ck('an old due date never makes a credit Past due', $(`invState(${E}.invoices[0])`) === 'sent' && !/past due/i.test(text($(LIST))), $(`invState(${E}.invoices[0])`));
    one({ total: 0, items: [{ label: 'Work', amount: 300 }, { label: 'Credit', amount: -300, adj: true }] });
    ck('nor an invoice a credit brought to $0.00', $(`invState(${E}.invoices[0])`) === 'sent', $(`invState(${E}.invoices[0])`));
    one({ total: 500.10, items: [{ label: 'Work', amount: 500.10 }], payments: [{ id: 'a', amount: 500.10 }, { id: 'b', amount: 100 }] });
    r = shown(LEDGER);
    ck('two phones overpaid it by $100.00: Your credit $100.00 under a $0.00 balance', r['Paid on invoices'] === undefined && r.Paid === -60010 && r['Your credit'] === 10000 && addsUp(r), JSON.stringify(r));
    const det = shown(`invDetailHTML(${E},${E}.invoices[0],'builder')`), txt = $(`invText(${E},${E}.invoices[0])`);
    ck('the invoice says so too, on the page and in the shared text', det.Total === 50010 && det.Paid === -60010 && det['Balance due'] === 0 && det['Homeowner\u2019s credit'] === 10000 && /Balance due: \$0\.00\nYour credit: \$100\.00/.test(txt), JSON.stringify(det) + txt);
    one({ total: 1000, items: [{ label: 'Work', amount: 1000 }], payments: [{ id: 'a', amount: 600.40 }] });
    ck('a part-paid invoice past due says what is left in every list: $1,000.00 · $399.60 left', [LIST, `moneyBillHTML(${E})`].every(h => /\$1,000\.00 · \$399\.60 left/.test(text($(h)))), text($(`moneyBillHTML(${E})`)));
  });

  await guard('edge · change orders approved but not invoiced', async () => {
    house({ invoices: [{ id: 'i1', no: 'INV-001', title: 'CO', status: 'sent', t: 1, total: 1850, items: [{ label: 'CO-001', amount: 1850, coId: 'c1' }], payments: [] }] });
    const co = rows => J(`(function(){var a=CO.allowed,at=CO.attach,l=CO.list;CO.allowed=function(){return true;};CO.attach=function(){};CO.list=function(){return ${JSON.stringify(rows)};};try{var d=document.createElement('div');d.innerHTML=coLedgerHTML(billingSummary(${E}),function(v){return fmtMoney(Math.abs(v));});return d.textContent;}finally{CO.allowed=a;CO.attach=at;CO.list=l;}})()`);
    const A = { id: 'c1', status: 'approved', amountC: 185000 };
    ck('all invoiced: Change orders +$1,850.00 and nothing more', co([A]) === 'Change orders+$1,850.00', co([A]));
    ck('one more approved: the card says $2,000.01 of it is not yet invoiced', co([A, { id: 'c2', status: 'approved', amountC: 200001 }]) === 'Change orders+$3,850.01$2,000.01 not yet invoiced', co([A, { id: 'c2', status: 'approved', amountC: 200001 }]));
    ck('a credit change order: Change orders +$1,449.90, $400.10 credit not yet invoiced', co([A, { id: 'c3', status: 'approved', amountC: -40010 }]) === 'Change orders+$1,449.90$400.10 credit not yet invoiced', co([A, { id: 'c3', status: 'approved', amountC: -40010 }]));
    ck('a phone that has not loaded the change orders still shows the invoiced one', co([]) === 'Change orders+$1,850.00' && addsUp(shown(LEDGER)), co([]));
  });

  await guard('edge · part payments, then a void, a credit and a charge', async () => {
    house({ invoices: [{ id: 'i1', no: 'INV-001', title: 'Tile', status: 'sent', t: 1, total: 100.30, totalC: 10030, items: [{ label: 'Tile', amount: 100.30, amountC: 10030 }], payments: [] }] });
    const I = `${E}.invoices[0]`, left = () => toCents($(`invBalance(${I})`));
    const pay = (a, full) => { tapsFree(); $(`openInvoiceDetail('edge','i1','builder');document.getElementById('invPayAmt').value='${a}';invAddPayment('edge','i1',${!!full});true`); };
    pay('100.20');
    ck('$100.20 of $100.30 paid: $0.10 left, exactly', $(`invBalance(${I})`) === 0.1, $(`invBalance(${I})`));
    pay('', true);
    ck('Paid in full saves a payment of exactly 0.1, never 0.09999999999999432', $(`${I}.payments[1].amount`) === 0.1 && $(`${I}.status`) === 'paid', $(`${I}.payments[1].amount`));
    answerPrompt(`invVoidPayment('edge','i1',0)`, 'Bounced');
    ck('the first payment voided: $100.20 is due again and the invoice is open', left() === 10020 && $(`invState(${I})`) === 'partial', left());
    toasts(); $(`document.getElementById('invAdjLabel').value='Damaged';document.getElementById('invAdjAmt').value='100.21';invAddAdjustment('edge','i1',-1);true`);
    ck('a credit a cent over what is due is refused', left() === 10020 && /A credit can be at most \$100\.20/.test(toasts().join()), left());
    $(`document.getElementById('invAdjAmt').value='50.05';invAddAdjustment('edge','i1',-1);document.getElementById('invAdjAmt').value='0.07';invAddAdjustment('edge','i1',1);true`);
    ck('credit $50.05 and charge $0.07: total $50.32, $50.22 left', toCents($(`${I}.total`)) === 5032 && $(`${I}.totalC`) === 5032 && left() === 5022, J(I));
    const r = shown(LEDGER);
    ck('the homeowner page follows: Invoiced $50.32, Paid $0.10, Balance due $50.22', r.Invoiced === 5032 && r.Paid === -10 && r['Balance due'] === 5022 && addsUp(r), JSON.stringify(r));
    toasts(); $(`invVoid('edge','i1');true`);
    ck('an invoice with a live payment cannot be voided', $(`${I}.status`) !== 'void' && /Void its payments first/.test(toasts().join()));
    answerPrompt(`invVoidPayment('edge','i1','id:'+${I}.payments[1].id)`, 'Wrong amount'); answerPrompt(`invVoid('edge','i1')`, 'Start over');
    const z = shown(LEDGER);
    ck('payments voided, then the invoice: nothing invoiced, paid or due anywhere', $(`${I}.status`) === 'void' && z.Invoiced === 0 && z['Balance due'] === 0 && $(`sitePaidTotal(${E})`) === 0 && sum(csvCol(J(`houseMoneyCsv(${E})`), 'Balance').map(c => c.c)) === 0, JSON.stringify(z));
    $(`${I}.status='sent';${I}.payments.push({id:'z1',amount:0.1},{id:'z2',amount:0.2},{id:'z3',amount:'1254.9199999999998'});${E}.payments.push({id:'z4',amount:1.005},{id:'z5',amount:0.285});true`);
    ck('older phones\' amounts (0.1 + 0.2, 1254.9199999999998, 1.005, 0.285) add up to $1,256.52 with no float noise', $(`sitePaidTotal(${E})`) === 1256.52 && $(`billingSummary(${E}).paid`) === 1256.52 && $(`clientLedger(${E}).paid`) === 1256.52, $(`sitePaidTotal(${E})`));
  });

  await guard('edge · draw schedule', async () => {
    house({ contractC: 45000050, draws: [{ id: 'd1', order: 1, title: 'Slab poured', amountC: 4200010, status: 'open' }, { id: 'd2', order: 2, title: 'Framing up', amountC: 9000005, status: 'open' }] });
    ck('the schedule line: two stages, $132,000.15, and $318,000.35 of the $450,000.50 contract not yet in one', $(`drawCompareLine(${E})`) === 'Contract $450,000.50 \u00b7 $318,000.35 not yet in a stage' && $(`drawSummaryLine(${E})`) === '2 stages \u00b7 $132,000.15', $(`drawCompareLine(${E})`));
    $("drawBill('d1');document.getElementById('invExLabel').value='Extra gravel';document.getElementById('invExAmount').value='310.25';invSave(true);true");
    const D = `${E}.invoices[0]`;
    ck('the draft holds the stage and the custom line, $42,310.35', toCents($(`${D}.total`)) === 4231035 && J(`${D}.items`).length === 2, J(D));
    $(`invCompose(${D}.id);true`);
    ck('opened again, the draft still totals $42,310.35 (the stage was also read as the custom line, which doubled it and lost the gravel)', m(text($("document.getElementById('invTotalLive').textContent"))) === 4231035 && $("document.getElementById('invExLabel').value") === 'Extra gravel', $("document.getElementById('invTotalLive').textContent") + ' ' + $("document.getElementById('invExLabel').value"));
    $('invSave(true);true');
    ck('saved again: one stage line, one custom line, the same total', toCents($(`${D}.total`)) === 4231035 && JSON.stringify(J(`${D}.items.map(function(i){return toC(i.amount);})`)) === '[4200010,31025]', J(D));
    $(`${D}.status='sent';${D}.no='INV-001';${D}.payments=[{id:'a',amount:42000.10}];true`);
    const r = shown(LEDGER);
    ck('sent and part paid: the homeowner sees Payment stages $42,000.10, the gravel as the only charge, Balance due $310.25', r['Payment stages'] === 4200010 && r['Upgrades & overages'] === 31025 && r['Balance due'] === 31025 && addsUp(r), JSON.stringify(r));
    ck('the stage reads Billed until the invoice is paid, then Paid', $(`drawStatusText(${E},${E}.draws[0])`) === 'Billed \u00b7 INV-001' && $(`(function(){${D}.payments.push({id:'b',amount:310.25});return drawStatusText(${E},${E}.draws[0]);})()`) === 'Paid \u00b7 INV-001');
    $(`${E}.contractC=13200014;true`);
    ck('stages a cent over the contract say so', $(`drawCompareLine(${E})`) === 'Contract $132,000.14 \u00b7 $0.01 more than the contract', $(`drawCompareLine(${E})`));
  });

  await guard('edge · allowances over, under and right on', async () => {
    const al = (allow, cost, credit) => J(`allowanceMath(${allow},${cost},${credit})`);
    ck('$1,000.10 against $999.99 is $0.11 over, exactly', al(999.99, 1000.10, true).amount === 0.11 && al(999.99, 1000.10, true).over === 0.11, JSON.stringify(al(999.99, 1000.10, true)));
    ck('under: $0.11 back, or nothing when the house does not credit; right on: nothing', al(1000.10, 999.99, true).amount === -0.11 && al(1000.10, 999.99, false).amount === 0 && al(1000.10, 999.99, false).under === 0.11 && al(500, 500, true).amount === 0);
    house({ selections: [{ id: 1, item: 'Tile', cat: 'Tile', status: 'selected', approved: false, allowance: 999.99, cost: 1000.10, price: 0.11, costLineId: 'L' }, { id: 2, item: 'Sinks', cat: 'Plumbing Fixtures', status: 'selected', approved: false, allowance: 800.05, cost: 700.02, price: -100.03, costLineId: 'L' }],
      costs: [{ rt: 'line', id: 'L', label: 'Finishes', budget: 1800.04 }] });
    let r = shown(LEDGER);
    ck('an overage waits for the homeowner and is in no total; the unused allowance is a credit at once', r['Upgrades & overages'] === 0 && r.Credits === -10003 && r['Your credit'] === 10003 && $(`billingSummary(${E}).waiting`) === 0.11 && addsUp(r), JSON.stringify(r));
    $(`${E}.selections[0].approved=true;true`); r = shown(LEDGER);
    ck('approved: it counts, $0.11, and both are not yet invoiced', r['Upgrades & overages'] === 11 && r['Upgrades minus credits'] === -9992 && r['Not yet invoiced'] === -9992 && addsUp(r), JSON.stringify(r));
    ck('the budget line: Allowances: $1,700.12 of $1,800.04 used', /Allowances: \$1,700\.12 of \$1,800\.04 used/.test(text($(`moneyLineRowHTML(costLines(${E})[0],costLineRollup(${E},'L'))`))));
    $(`${E}.selections[0].invoicedIn='i1';${E}.invoices=[{id:'i1',no:'INV-001',title:'Tile',status:'sent',t:1,total:0.11,items:[{label:'Tile',amount:0.11,selId:1}],payments:[]}];Object.assign(${E}.selections[0],{cost:900,price:-99.99});true`);
    r = shown(LEDGER);
    ck('invoiced at $0.11, then a cheaper pick at $900.00: only the $100.10 difference is left to credit', toCents($(`selUnbilledAmt(${E},${E}.selections[0])`)) === -10010 && $(`selUnbilledAmt(${E},${E}.selections[0])`) === -100.1 && r.Invoiced === 11 && r['Not yet invoiced'] === -20013 && addsUp(r), JSON.stringify(r));
  });

  /* #511: a plain upgrade whose price moves after it was invoiced. Every step is the builder's own: change the price on the
     selection, tick it on a new invoice, send, void, reopen a draft. pickRows is what the invoice sheet offers as ready to bill:
     [name, cents]. waitRows is what it marks Not approved yet (#705), which Send asks about first. */
  const reprice = (id, v) => { $(`openEditSel(${id});setSelMode(false);setSelPriceKind(${Number(v) < 0});document.getElementById('selPrice').value='${v === '' ? '' : Math.abs(v)}';saveSel();true`); };
  const offered = (id, waits) => { $(`invCompose(${id ? `'${id}'` : ''});true`); return J("[].map.call(document.querySelectorAll('#invBody .subrow[onclick^=\"invTogglePick\"]'),function(r){return [r.querySelector('.n').textContent.slice(2),r.querySelector(':scope > b').textContent,/^Not approved yet/.test(r.querySelector('.d').textContent)];})").filter(x => x[2] === waits).map(([k, v]) => [k, m(v)]); };
  const pickRows = id => offered(id, false), waitRows = id => offered(id, true);
  const bill = draft => { $(`invCompose();composeSelections(${E}).forEach(function(s){invTogglePick(s.id);});invSave(${!!draft});true`); return J(`${E}.invoices[${E}.invoices.length-1]`); };
  const inv = i => J(`${E}.invoices[${i}]`);
  const linesC = v => v.items.map(i => toCents(i.amount));
  /* the homeowner taps Approve on their own phone */
  const hoOk = id => $(`(async function(){var was=state.session;state.session={role:'client',site:'edge'};try{await _clientSignoffGo(${id});}finally{state.session=was;}return true;})()`);

  /* #635 (Peter 12/27): the homeowner is never expected to pay for what they have not approved. The figures are the example
     build's: $4,800.00 invoiced, $3,000.00 paid, $1,525.00 approved and a $700.00 credit not invoiced, a $2,200.00 pick not approved. */
  await guard('edge · #635 an upgrade the homeowner has not approved is not owed', async () => {
    const sel = (id, item, price, approved) => ({ id, item, cat: 'Appliances', status: 'selected', approved, price });
    house({ selections: [sel(1, 'Windows', 1525, true), sel(2, 'Counters', 4800, true), sel(9, 'Carpet credit', -700, true), sel(10, 'Fireplace', 2200, false)],
      invoices: [{ id: 'i1', no: 'INV-001', title: 'Counters', status: 'sent', t: 1, total: 4800, items: [{ label: 'Counters', amount: 4800, selId: 2 }], payments: [{ id: 'a', amount: 3000 }] }] });
    let r = shown(LEDGER), det = shown(DETAIL);
    ck('homeowner page: Not yet invoiced $825.00 and Still to pay $2,625.00, the pick they have not approved is in neither', r['Not yet invoiced'] === 82500 && r['Still to pay'] === 262500 && r['Upgrades & overages'] === 632500 && addsUp(r), JSON.stringify(r));
    ck('the builder sees the same figures, with the $2,200.00 named as waiting on the homeowner', shown(TAB)['Still owed'] === 262500 && det['Still owed'] === 262500 && det['Waiting on the homeowner'] === 220000, JSON.stringify([shown(TAB), det]));
    ck('it is not ready to bill before the OK, and the invoice sheet says why', JSON.stringify(pickRows()) === '[["Windows",152500],["Carpet credit",-70000]]' && /\$2,200\.00 waiting on the homeowner/.test(text($("document.getElementById('invBody').innerHTML"))), JSON.stringify(pickRows()));
    ck('it is marked Not approved yet at its price (#705)', JSON.stringify(waitRows()) === '[["Fireplace",220000]]', JSON.stringify(waitRows()));
    $("invCompose();invTogglePick(10);invSave(false);true");
    ck('ticked and sent, it does not go out: the builder is asked, and Cancel leaves the invoices as they were (#705)', $("document.getElementById('confirmScrim').classList.contains('show')") === true && ($('ocCancel();true'), J(`${E}.invoices`).length === 1), JSON.stringify(J(`${E}.invoices`)));
    $(`${E}.invoices.push({id:'i2',no:'',title:'Old draft',status:'draft',t:2,total:2200,items:[{label:'Fireplace',amount:2200,selId:10}],payments:[]});${E}.selections[3].invoicedIn='i2';true`);
    r = shown(LEDGER);
    ck('a draft already holding it does not count it either: the homeowner never got that bill', r['Not yet invoiced'] === 82500 && r['Still to pay'] === 262500 && addsUp(r), JSON.stringify(r));
    $(`${E}.invoices.pop();${E}.selections[3].invoicedIn=null;true`);
    await hoOk(10);
    r = shown(LEDGER);
    ck('once the homeowner approves it counts: $3,025.00 not yet invoiced, $4,825.00 still to pay', $(`${E}.selections[3].approved`) === true && r['Not yet invoiced'] === 302500 && r['Still to pay'] === 482500 && addsUp(r), JSON.stringify(r));
    ck('and it can be invoiced', JSON.stringify(pickRows()) === '[["Windows",152500],["Carpet credit",-70000],["Fireplace",220000]]' && waitRows().length === 0, JSON.stringify(pickRows()));
  });

  await guard('edge · #511 an upgrade priced up after it was invoiced', async () => {
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1850.10 }, { id: 2, item: 'Lights', cat: 'Lighting', status: 'selected', approved: true, price: 400 }] });
    bill(); $(`${E}.invoices[0].payments.push({id:'p1',amount:2250.10,amountC:225010,date:'2026-12-01'});true`);
    const first = JSON.stringify(inv(0));
    ck('both upgrades are on the first invoice, paid in full, and nothing is left to pick', inv(0).status === 'sent' && JSON.stringify(linesC(inv(0))) === '[185010,40000]' && pickRows().length === 0, first);
    reprice(1, 2100.47);
    let r = shown(LEDGER);
    ck('the price goes up $250.37: nothing more is owed or ready to bill until the homeowner approves (#635)', !('Not yet invoiced' in r) && r['Balance due'] === 0 && pickRows().length === 0 && toCents($(`billingSummary(${E}).waiting`)) === 25037 && addsUp(r), JSON.stringify(r));
    ck('only the $250.37 difference is marked Not approved yet, never the $1,850.10 already billed (#705)', JSON.stringify(waitRows()) === '[["Range",25037]]', JSON.stringify(waitRows()));
    await hoOk(1); r = shown(LEDGER);
    ck('approved: that is Not yet invoiced', r['Not yet invoiced'] === 25037 && r.Invoiced === 225010 && addsUp(r), JSON.stringify(r));
    ck('the next invoice offers the $250.37 difference, on that upgrade only', JSON.stringify(pickRows()) === '[["Range",25037]]', JSON.stringify(pickRows()));
    const two = bill();
    ck('the new invoice bills exactly $250.37 on one line, in dollars and in whole cents', two.status === 'sent' && two.no !== inv(0).no && toCents(two.total) === 25037 && two.items.length === 1 && two.items[0].amount === 250.37 && two.items[0].amountC === 25037 && two.items[0].selId === 1, JSON.stringify(two));
    ck('the first invoice is exactly as it was sent', JSON.stringify(inv(0)) === first, JSON.stringify(inv(0)));
    r = shown(LEDGER);
    ck('the homeowner owes only the difference: Invoiced $2,500.47, Paid $2,250.10, Balance due $250.37', r.Invoiced === 250047 && r.Paid === -225010 && r['Balance due'] === 25037 && addsUp(r) && shown(TAB)['Still owed'] === 25037, JSON.stringify(r));
    ck('nothing is left to pick, so nothing is billed twice', pickRows().length === 0, JSON.stringify(pickRows()));
    answerPrompt(`invVoid('edge',${E}.invoices[1].id)`, 'Wrong date');
    r = shown(LEDGER);
    ck('the second invoice voided: only the difference is offered again, never the whole $2,100.47', JSON.stringify(pickRows()) === '[["Range",25037]]' && r['Not yet invoiced'] === 25037 && r.Invoiced === 225010 && addsUp(r), JSON.stringify([pickRows(), r]));
    bill(); $(`${E}.invoices[0].payments=[];true`);
    answerPrompt(`invVoid('edge',${E}.invoices[0].id)`, 'Start over');
    r = shown(LEDGER);
    ck('the first invoice voided instead: its $1,850.10 comes back and the $250.37 stays billed', JSON.stringify(pickRows()) === '[["Range",185010],["Lights",40000]]' && r.Invoiced === 25037 && r['Not yet invoiced'] === 225010 && addsUp(r), JSON.stringify([pickRows(), r]));
  });

  await guard('edge · #511 the difference on a draft', async () => {
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1000 }] });
    bill(); reprice(1, 1200.05); await hoOk(1);
    const d = bill(true);
    ck('the draft holds $200.05 and a second new invoice does not offer it again', d.status === 'draft' && toCents(d.total) === 20005 && pickRows().length === 0, JSON.stringify([d, pickRows()]));
    ck('opened again, the draft still shows $200.05, not the whole price', JSON.stringify(pickRows(d.id)) === '[["Range",20005]]' && m($("document.getElementById('invTotalLive').textContent")) === 20005, JSON.stringify(pickRows(d.id)));
    reprice(1, 1300.06); await hoOk(1);
    ck('the price moves again before it is sent: the draft follows it to $300.06', JSON.stringify(pickRows(d.id)) === '[["Range",30006]]', JSON.stringify(pickRows(d.id)));
    $('invSave(true);true');
    $(`(function(){var o=confirmDelete;confirmDelete=function(x){x.onConfirm();};try{invDeleteDraft('${d.id}');}finally{confirmDelete=o;}})();true`);
    ck('the draft deleted: only the difference comes back, the sent $1,000.00 stays billed', J(`${E}.invoices`).length === 1 && JSON.stringify(pickRows()) === '[["Range",30006]]', JSON.stringify(pickRows()));
  });

  await guard('edge · #511 an upgrade priced down after it was invoiced', async () => {
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1850.10 }] });
    bill(); const first = JSON.stringify(inv(0)); reprice(1, 1700);
    ck('$150.10 less: the next invoice offers a $150.10 credit', JSON.stringify(pickRows()) === '[["Range",-15010]]', JSON.stringify(pickRows()));
    const two = bill(); let r = shown(LEDGER);
    ck('the credit is its own line on its own invoice, the first one is untouched, and Invoiced is $1,700.00', toCents(two.total) === -15010 && linesC(two).join() === '-15010' && JSON.stringify(inv(0)) === first && r.Invoiced === 170000 && !('Not yet invoiced' in r) && addsUp(r) && pickRows().length === 0, JSON.stringify([two, r]));
    reprice(1, '');
    ck('the price cleared: what is left on its invoices, $1,700.00, is the credit', JSON.stringify(pickRows()) === '[["Range",-170000]]', JSON.stringify(pickRows()));
    bill(); r = shown(LEDGER);
    ck('and once that is invoiced the upgrade is billed at $0.00', r.Invoiced === 0 && !('Not yet invoiced' in r) && addsUp(r) && pickRows().length === 0, JSON.stringify(r));
    house({ selections: [{ id: 1, item: 'Plain sinks', cat: 'Plumbing Fixtures', status: 'selected', approved: true, price: -100.05 }] });
    bill(); reprice(1, 49.96); await hoOk(1);
    ck('a credit that became a charge bills the whole move, $150.01', JSON.stringify(pickRows()) === '[["Plain sinks",15001]]', JSON.stringify(pickRows()));
  });

  await guard('edge · #511 what is billed is read from the invoices', async () => {
    const sel = o => ({ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1200, ...o });
    const v = (id, amount, status) => ({ id, no: 'INV-' + id, title: 'Range', status: status || 'sent', t: 1, total: amount, items: [{ label: 'Range', amount, selId: 1 }], payments: [] });
    house({ selections: [sel({ invoicedIn: null })], invoices: [v('i1', 1000), v('i2', 200, 'void')] });
    ck('an older phone voided the second invoice and cleared the mark: $200.00 is offered, not $1,200.00 again', JSON.stringify(pickRows()) === '[["Range",20000]]', JSON.stringify(pickRows()));
    house({ selections: [sel({ price: 1000, invoicedIn: 'i2' })], invoices: [v('i1', 1000), v('i2', 1000)] });
    ck('two phones each billed the $1,000.00: the extra is offered as a credit', JSON.stringify(pickRows()) === '[["Range",-100000]]', JSON.stringify(pickRows()));
    answerPrompt(`invVoid('edge','i2')`, 'Billed twice');
    ck('or one of the two is voided, and the upgrade is still billed once', pickRows().length === 0 && shown(LEDGER).Invoiced === 100000 && addsUp(shown(LEDGER)), JSON.stringify(pickRows()));
    house({ selections: [sel({ invoicedIn: 'old' })], invoices: [{ id: 'old', no: 'INV-1', title: 'Old', status: 'sent', t: 1, total: 1000, items: [{ label: 'Range', amount: 1000 }], payments: [] }] });
    ck('an old invoice whose line does not name the upgrade counts as all of it: nothing is offered twice', pickRows().length === 0, JSON.stringify(pickRows()));
    house({ selections: [sel({ price: 120, allowance: 450, cost: 570, invoicedIn: 'i1' })], invoices: [v('i1', 120)] });
    reprice(1, 500.25);
    ck('an approved allowance changed to a dearer upgrade waits for the homeowner, and bills nothing until then', pickRows().length === 0 && J(`${E}.selections[0].approved`) === false, JSON.stringify(pickRows()));
    await hoOk(1);
    ck('an invoiced allowance changed to a plain upgrade bills only what its invoice does not hold, $380.25', JSON.stringify(pickRows()) === '[["Range",38025]]', JSON.stringify(pickRows()));
  });

  await guard('edge · #511 300 random price changes, invoices, drafts and voids', async () => {
    let seed = 511; const rnd = k => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % k; };
    const bad = [];
    const S = `${E}.selections[0]`;
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 100.10 }] });
    for (let i = 0; i < 300 && bad.length < 3; i++) {
      const was = J(`${E}.invoices`), op = rnd(5);
      const some = was.filter(v => v.status === (op === 4 ? 'draft' : 'sent')), one = some.length ? some[rnd(some.length)] : null;
      if (op === 0) { reprice(1, (rnd(400000) - 100000) / 100); if (!J(`${S}.approved`)) await hoOk(1); }
      else if (op === 1 || op === 2) { if (pickRows().length) bill(op === 2); }
      else if (op === 3 && one) answerPrompt(`invVoid('edge','${one.id}')`, 'Mistake');
      else if (op === 4 && one && pickRows(one.id).length) $(`invSave(${rnd(2) === 0});true`);
      const now = J(`${E}.invoices`), price = toCents($(`${S}.price`));
      const held = sum(now.filter(v => v.status !== 'void').map(v => toCents(v.total))), offer = sum(pickRows().map(x => x[1]));
      if (held + offer !== price) bad.push('step ' + i + ' op ' + op + ': on invoices ' + held + ' + offered ' + offer + ' is not the price ' + price);
      const sent = v => v.status === 'sent' && JSON.stringify(v.items) !== JSON.stringify((now.find(n => n.id === v.id) || {}).items);
      if (was.some(sent)) bad.push('step ' + i + ' op ' + op + ': a sent invoice was rewritten');
      if (!addsUp(shown(LEDGER))) bad.push('step ' + i + ' op ' + op + ': the homeowner page does not add up');
    }
    ck('after every step, what the invoices hold plus what is offered is the price, no sent line changes, and the page adds up', bad.length === 0 && J(`${E}.invoices`).length > 30, bad.join(' | ') || J(`${E}.invoices`).length);
  });

  /* what the Money sheet shows at a width: phone rows (used, budget, left) or the computer's table cells */
  const at = width => { Object.defineProperty(w, 'innerWidth', { configurable: true, value: width }); $("document.getElementById('budgetScrim').classList.add('show');renderBudget();true"); return $("document.getElementById('budgetBody').innerHTML"); };
  const phoneRows = () => { at(390); return J("[].map.call(document.querySelectorAll('#budgetBody .mn-line'),function(r){var a=r.querySelector('.row-aside');return [r.querySelector('.row-title').textContent,r.querySelector('.row-sub').textContent,a?a.textContent:''];})").map(([name, sub, aside]) => { const k = sub.match(/\$[\d,.]+/g).map(m); return { name, used: k[0], budget: k[1], left: aside ? (/over/.test(aside) ? -m(aside) : m(aside)) : 0 }; }); };
  const tableRows = () => { at(1300); return J("[].map.call(document.querySelectorAll('#budgetBody tr[data-line]'),function(r){var c=r.querySelectorAll('td.n');return [r.querySelector('textarea').value,c[0].querySelector('input').value,c[1].textContent,c[2].textContent,c[3].textContent];})").map(c => ({ name: c[0], budget: m(c[1]), contracted: m(c[2]), paid: m(c[3]), left: /over/.test(c[4]) ? -m(c[4]) : m(c[4]) })); };
  const report = () => J("(function(){renderJobCost();return [].map.call(document.querySelectorAll('#jcBody .jc-row'),function(r){return [r.querySelector('b').textContent].concat([].map.call(r.querySelectorAll('.jc-nums>div'),function(d){return d.textContent;}));});})()").map(c => ({ name: c[0], budget: n(m(c[1])), contracted: m(c[2]), paid: m(c[3]), projected: m(c[4]), vs: /over/.test(c[5]) ? m(c[5]) : /under/.test(c[5]) ? -m(c[5]) : 0 }));
  /* the report's rows add up to Whole build, on the screen and in the file, and each row's vs budget is its own arithmetic */
  const reportAdds = () => { const R = report(), T = R[R.length - 1], B = R.slice(0, -1); const csv = J(`jobCostCsv(${E})`);
    const cols = [['budget', 'Current budget'], ['contracted', 'Contracted'], ['paid', 'Paid'], ['projected', 'Projected final'], ['vs', 'Vs budget']];
    return T.name === 'Whole build' && R.every(r => r.vs === r.projected - r.budget && r.projected >= r.contracted && r.projected >= r.paid) && cols.every(([k, c]) => { const L = csvCol(csv, c), tot = L.pop(); return sum(B.map(r => r[k])) === T[k] && tot.c === T[k] && sum(L.map(r => r.c)) === T[k]; }); };

  await guard('edge · over-budget lines, contracts that move, costs on no line', async () => {
    const costs = [
      { rt: 'line', id: 'A', label: 'Concrete', budget: 10000.10 }, { rt: 'line', id: 'B', label: 'Framing', budget: 20000 }, { rt: 'line', id: 'D', label: 'Roof', budget: 5000, expect: 4000 },
      { rt: 'actual', id: 'c1', lineId: 'A', kind: 'committed', amount: 8000.05, payee: 'Bedrock' }, { rt: 'actual', id: 'p1', lineId: 'A', kind: 'spent', toward: 'c1', amount: 9000.07, payee: 'Bedrock' },
      { rt: 'actual', id: 'c2', lineId: 'B', kind: 'committed', amount: 15000, adds: [{ amount: 1000.33 }], payee: 'Timber' }, { rt: 'actual', id: 'p2', lineId: 'A', kind: 'spent', toward: 'c2', amount: 4000.40, payee: 'Timber' },
      { rt: 'actual', id: 'p3', lineId: 'D', kind: 'spent', amount: 6000.01, payee: 'Summit' },
      { rt: 'actual', id: 'c3', lineId: '', kind: 'committed', amount: 1000, adds: [{ amount: 500.50 }], payee: 'Loose' }];
    house({ costs });
    const want = [['Concrete', 1000010, 800005, 900007, 100003], ['Framing', 2000000, 1600033, 400040, 399967], ['Roof', 500000, 0, 600001, -100001]];
    const T = tableRows().sort((a, b) => a.name < b.name ? -1 : 1), Ph = phoneRows().sort((a, b) => a.name < b.name ? -1 : 1);
    ck('computer: Budget, Contracted, Paid and Remaining are exact on a line paid past its contract, a line whose contract moved to it, and a line paid past its budget', JSON.stringify(T.map(r => [r.name, r.budget, r.contracted, r.paid, r.left])) === JSON.stringify(want), JSON.stringify(T));
    ck('phone: the same lines, and {used} of {budget} less what is left is the same arithmetic', Ph.length === 3 && Ph.every((r, i) => r.left === T[i].left && r.budget === T[i].budget && r.budget - r.used === r.left), JSON.stringify(Ph));
    ck('a payment toward a contract that moved is counted once, on the contract\'s line: the house has $2,499.19 left', toCents($(`costSummary(${E}).remaining`)) === 249919, $(`costSummary(${E}).remaining`));
    ck('cost report, on the screen and as a file: every column adds up to Whole build, the costs on no line included', reportAdds(), J(`jobCostCsv(${E})`));
    const un = report().find(r => r.name === 'Not assigned to a line');
    ck('a contract on no line counts its signed changes: $1,500.50 contracted and projected', un && un.contracted === 150050 && un.projected === 150050 && /contract \$1,500\.50/.test(text(at(390))) && /contract \$1,500\.50/.test(text(at(1300))), JSON.stringify(un));
    ck('a projection the builder set at $4,000.00 does not hide $6,000.01 already paid', report().find(r => r.name === 'Roof').projected === 600001);
    const all = csvCol(J(`costsCsv(${E})`), 'Budget line'), csv = J(`costsCsv(${E})`);
    ck('the accountant\'s file puts that payment on the contract\'s budget line', all.length === 6 && /Timber,Payment,4000\.40,Framing/.test(csv), csv);
    $("openCostActual('p2');true");
    ck('opened, that payment shows the contract\'s line and stays tied to it', $("document.getElementById('caLine').value") === 'B' && $("document.getElementById('caToward').value") === 'c2', $("document.getElementById('caLine').value"));
    $('closeCostActual();Data.removeCost("A");true');
    ck('deleting the old line does not take the payment with it', J(`${E}.costs.map(function(c){return c.id;})`).join() === 'B,D,c2,p2,p3,c3', J(`${E}.costs.map(function(c){return c.id;})`).join());
    const hero = text($(`moneyTotHTML(${E})`)), line = $(`houseBudgetLine(costSummary(${E}))`).replace(/\u00a0/g, ' ');
    house({ costs: [{ rt: 'line', id: 'A', label: 'Roof', budget: 9000, expect: 8000 }, { rt: 'actual', id: 'c', lineId: 'A', kind: 'committed', amount: 10000 }] });
    const h2 = text($(`moneyTotHTML(${E})`)), l2 = $(`houseBudgetLine(costSummary(${E}))`).replace(/\u00a0/g, ' ');
    ck('Money and the house page agree on the direction: $1,000.00 over (Money said under budget)', /^\$1,000\.00 Over budget, projected/.test(h2) && l2 === '$1,000.00 over budget', JSON.stringify([h2, l2, hero, line]));
  });

  await guard('edge · a budget changed in the computer\'s table', async () => {
    house({ costs: [{ rt: 'line', id: 'A', label: 'Roof', budget: 9000.10 }, { rt: 'line', id: 'B', label: 'New' }] });
    const cell = (id, v) => { at(1300); $(`(function(){var i=document.querySelector('#budgetBody tr[data-line="${id}"] input.num');i.value='${v}';bgtCellSave('${id}','budget',i);})();true`); };
    cell('A', '12,000.25'); cell('B', '500');
    const L = J(`jobCostCsv(${E})`).split('\r\n');
    ck('the cost report keeps Original budget 9000.10 beside Current budget 12000.25, with the change listed', /^Roof,,,9000\.10,12000\.25,"?\d{4}-\d\d-\d\d \$9,000\.10 to \$12,000\.25/.test(L[1]), L[1]);
    ck('the first budget a line gets is its original, not a change', /^New,,,500\.00,500\.00,,/.test(L[2]), L[2]);
    cell('A', '12,000.25');
    ck('the same amount again adds nothing to the history', J(`${E}.costs[0].revs`).length === 1);
  });

  await guard('edge · an amount with float noise opens as typed', async () => {
    const X = 1254.9199999999998;
    house({ costs: [{ rt: 'line', id: 'A', label: 'Roof', budget: X, expect: X }], selections: [{ id: 1, item: 'Tile', cat: 'Tile', status: 'selected', approved: false, allowance: X, cost: X, price: 0 }] });
    const v = J("(function(){openCostLine('A');openEditSel(1);var o={};['clBudget','clExpect','selAllow','selCost'].forEach(function(i){o[i]=document.getElementById(i).value;});closeCostLine();closeAddSel();return o;})()");
    ck('a budget, a projected cost, an allowance and an item price open as 1254.92, so Save takes them', Object.values(v).every(y => y === '1254.92'), JSON.stringify(v));
  });

  await guard('edge · QuickBooks gets what Money says was paid', async () => {
    const rec = (id, o) => $(`__F.put('${x.SID}','costs','${id}',{data:Object.assign({id:'${id}',rt:'actual',lineId:'',t:1796800000000,payee:'Edge Supply'},${JSON.stringify(o)}),updatedAt:1,updatedBy:'dev_old',updatedByUid:'uB'});true`);
    rec('q1', { kind: 'spent', amount: 0.1 }); rec('q2', { kind: 'spent', amount: 0.2 }); rec('q3', { kind: 'spent', amount: 1254.9199999999998 }); rec('q4', { kind: 'spent', amount: '1.005' }); rec('q5', { kind: 'spent', amount: 77.77, amountC: 7777, toward: 'q6' });
    rec('q6', { kind: 'committed', amount: 900, adds: [{ amount: 100 }] }); rec('q7', { kind: 'spent', amount: 0 });
    await x.settle();
    const sent = []; const qbo = { freshTokens: async () => ({ realmId: 'R1', accessToken: 'T' }), ensureAccount: async (t, a) => a, ensureCustomer: async () => 'c', ensureVendor: async (t, a) => a, createPurchase: async (t, p) => { sent.push(p.amountC); return 'E' + sent.length; } };
    const r = await xc.exportCosts(x.db, 'uB', x.SID, { qbo, now: () => T0 });
    await x.settle();
    ck('five payments go, in whole cents: 10, 20, 125492, 101 and 7777; the signed contract and the $0.00 payment do not', r.created === 5 && r.failures.length === 0 && JSON.stringify(sent.slice().sort((a, b) => a - b)) === '[10,20,101,7777,125492]', JSON.stringify({ r, sent }));
    const app = J(`(function(){var p=state.projects.find(function(q){return String(q.id)==='${x.SID}';});return {paid:costSummary(p).spent,rows:(p.costs||[]).filter(function(c){return c.kind==='spent'&&c.qbId;}).length};})()`);
    ck('with the $12,000.30 sent before, QuickBooks holds exactly what Money shows as Paid: $13,334.30', sum(sent) + 1200030 === toCents(app.paid) && app.paid === 13334.3 && app.rows === 6, JSON.stringify({ app, sent }));
  });

  /* ── #513: what leaves the screens. Printed, shared and downloaded copies, the Approve sheet, and costs QuickBooks already has. ── */
  const PRINT = id => { $(`invPrint('edge','${id}')`); const h = $("document.querySelector('#invPrintView .pv-doc').innerHTML"); $('closePrintPreview();true'); return h; };
  const printed = id => { const h = PRINT(id), o = {}; (h.match(/<tr[\s\S]*?<\/tr>/g) || []).forEach(r => { const c = r.match(/<td[\s\S]*?<\/td>/g).map(text); if (!(c[0] in o)) o[c[0]] = m(c[1]); }); return o; };
  const RECORD_HO = RECORD.replace("'builder'", "'client'");
  const recRows = who => J(`houseExportParts(${E},'${who}').sections.find(function(s){return s.key==='invoices';}).rows`);

  await guard('edge · #513 a printed, shared or downloaded copy says what the screen says', async () => {
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, price: 1000.10, invoicedIn: 'i1' }, { id: 2, item: 'Lights', cat: 'Lighting', status: 'selected', approved: true, price: -250.05 }],
      invoices: [{ id: 'i1', no: 'INV-001', title: 'Range', status: 'sent', t: 1, due: '2027-01-15', total: 1000.10, items: [{ label: 'Range', amount: 1000.10, selId: 1, note: 'Due when it is set' }], payments: [{ id: 'a', amount: 1100.10, date: '2026-12-01' }] },
        { id: 'i2', no: 'INV-002', title: 'Slab', status: 'sent', t: 2, total: 300, items: [{ label: 'Slab', amount: 300 }], payments: [] },
        { id: 'i3', no: 'INV-003', title: 'Refund', status: 'sent', t: 3, due: '2027-01-15', total: -20.30, items: [{ label: 'Refund', amount: -20.30 }], payments: [] },
        { id: 'i4', title: 'Later', status: 'draft', t: 4, total: 5, items: [{ label: 'Later', amount: 5 }], payments: [] }] });
    const live = shown(LEDGER), page = $(`invDetailHTML(${E},${E}.invoices[0],'client')`);
    ck('(the homeowner page: $70.35 credit)', live['Your credit'] === 7035 && addsUp(live), JSON.stringify(live));
    const rec = shown(RECORD_HO), recB = shown(RECORD);
    ck('the homeowner\'s house record goes down to the same credit as their page, with the credit not yet invoiced on its own row (it stopped at Balance due on invoices)', rec['Not yet invoiced'] === live['Not yet invoiced'] && rec['Your credit'] === 7035 && recB['Homeowner’s credit'] === 7035, JSON.stringify([rec, recB]));
    const row = a => (recRows('client').find(r => r.a.indexOf(a) === 0) || {}).sub || '';
    ck('an invoice paid over says so on its record row: Your credit $100.00', /Paid \$1,100\.10 · Balance \$0\.00 · Your credit \$100\.00/.test(row('INV-001')), row('INV-001'));
    const cr = recRows('client').find(r => r.a.indexOf('INV-003') === 0);
    ck('a credit invoice is a credit on its record row, with no due date', cr.b === '$20.30 credit' && !/Due/.test(cr.sub), JSON.stringify(cr));
    const csv = csvCol(J(`houseMoneyCsv(${E})`), 'Balance');
    ck('money spreadsheet: the Balance column adds up to Invoiced less Paid on invoices, $179.70, with a credit as a minus (it came to $300.00)', sum(csv.map(r => r.c)) === 17970 && live['Balance due on invoices'] === 17970, JSON.stringify(csv));
    const t1 = $(`invText(${E},${E}.invoices[0])`), t4 = $(`invText(${E},${E}.invoices[3])`);
    ck('the shared text gives the due date as the screen does, Jan 15, 2027', page.indexOf('due ' + $("invDueText('2027-01-15')")) >= 0 && t1.indexOf('Due: ' + $("invDueText('2027-01-15')")) >= 0 && t1.indexOf('2027-01-15') < 0, t1);
    ck('the shared text of a draft never starts with "undefined"', !/null|undefined/.test(t4) && /Later/.test(t4.split('\n')[0]), t4);
    const p1 = printed('i1');
    ck('the printed invoice: total, paid, balance and credit as on the page, and the line note too', p1.Total === 100010 && p1.Paid === -110010 && p1['Balance due'] === 0 && p1['Your credit'] === 10000 && /Due when it is set/.test(PRINT('i1')), JSON.stringify(p1));
    $("PAST._sites.edge={id:'edge',street:'1 Edge Ct',archivedAt:1};PAST._data.edge={inv:JSON.parse(JSON.stringify(" + E + ".invoices)),pmts:[],co:[],hist:[]};true");
    const past = $("PAST.text('edge')"); $("PAST.drawHouse('edge');true"); const pastPage = text($("document.getElementById('infoBody').innerHTML")); $('closeInfo();delete PAST._sites.edge;delete PAST._data.edge;true');
    ck('a closed house, on the page and in the download: each invoice says paid, balance and credit, in the words the homeowner knows', [past.replace(/ {2}/g, ' · '), pastPage].every(z => /\$1,000\.10 · Paid · Paid \$1,100\.10 · Balance \$0\.00 · Your credit \$100\.00/.test(z) && /\$300\.00 · Sent/.test(z) && /\$20\.30 credit · Sent/.test(z)), past + pastPage);
  });

  await guard('edge · #513 the homeowner sees a credit as a credit, and every part of an allowance, before Approve', async () => {
    house({ invoices: [{ id: 'i1', no: 'INV-001', title: 'Refund', status: 'sent', t: 1, due: '2027-01-15', total: -200.25, items: [{ label: 'Refund', amount: -200.25 }], payments: [] }] });
    const h = text($(`invDetailHTML(${E},${E}.invoices[0],'client')`));
    ck('a credit invoice: the button is Approve $200.25 credit and nothing is due (it read Approve −$200.25, due Jan 15)', /Approve \$200\.25 credit/.test(h) && /INV-001 for a \$200\.25 credit looks right/.test(h), h);
    const l = text($(`clientCostsHTML(${E}).invoices`));
    ck('and in their list of invoices', /\$200\.25 credit/.test(l) && !/due/.test(l), l);
    house({ allowanceCredit: true, selections: [
      { id: 1, item: 'Over', cat: 'Tile', status: 'selected', approved: false, allowance: 1000, cost: 1250.5, price: 250.5 }, { id: 2, item: 'Under', cat: 'Tile', status: 'selected', approved: false, allowance: 1000, cost: 900, price: -100 },
      { id: 3, item: 'Right on', cat: 'Tile', status: 'selected', approved: false, allowance: 1000, cost: 1000, price: 0 }, { id: 4, item: 'Not priced', cat: 'Tile', status: 'selected', approved: false, allowance: 1000, cost: null, price: 0 }] });
    const al = i => text($(`clientAllowanceLine(${E}.selections[${i}],${E})`)), hx = i => $(`_hxSelMoney(${E}.selections[${i}],${E})`);
    const want = ['Allowance $1,000.00 · price $1,250.50 · $250.50 over', 'Allowance $1,000.00 · price $900.00 · $100.00 credit', 'Allowance $1,000.00 · price $1,000.00 · nothing extra', 'Allowance $1,000.00 · no price yet'];
    ck('allowance, price and the difference, always all three; a missing price is said, never left out', want.every((x, i) => al(i).indexOf(x) === 0), JSON.stringify([0, 1, 2, 3].map(al)));
    ck('the house record says the same words', want.every((x, i) => hx(i) === x), JSON.stringify([0, 1, 2, 3].map(hx)));
    $(`${E}.allowanceCredit=false;Object.assign(${E}.selections[1],{price:0});true`);
    ck('a house that does not credit the unused part says so: $100.00 under, no credit', al(1) === 'Allowance $1,000.00 · price $900.00 · $100.00 under, no credit', al(1));
    const ask = id => J(`(function(){var o=openConfirm,cp=clientProj,b='';openConfirm=function(x){b=x.body;};clientProj=function(){return ${E};};try{clientSignoff(${id});}finally{openConfirm=o;clientProj=cp;}return b;})()`);
    ck('the Approve sheet for one with no price promises to ask again, and never says "this price"', /no price yet/.test(ask(4)) && /asked again/.test(ask(4)) && !/this price/.test(ask(4)) && /this price/.test(ask(1)), ask(4));
    $(`Object.assign(${E}.selections[0],{allowance:null,cost:null,price:-450});true`);
    ck('a plain credit reads $450.00 credit on the Approve sheet, with no minus', /\$450\.00 credit/.test(text(ask(1))) && !/−/.test(ask(1)), text(ask(1)));
  });

  await guard('edge · #513 an approved upgrade that went up after it was invoiced needs a new OK', async () => {
    const ok = () => J(`${E}.selections[0].approved`);
    house({ selections: [{ id: 1, item: 'Range', cat: 'Appliances', status: 'selected', approved: true, approvedAt: 5, signed: { name: 'Ana' }, price: 1000 }] });
    bill(); reprice(1, 900);
    ck('a lower price is a credit: the OK stays', ok() === true);
    reprice(1, 1000);
    ck('back to what was invoiced: the OK stays', ok() === true);
    toasts(); reprice(1, 1200.05);
    ck('higher: the homeowner approved $1,000.00, so the card goes back to Waiting (it stayed Approved at a price nobody approved)', ok() === false && toasts().some(x => /approved \$1,000\.00.*asked to approve \$1,200\.05/.test(x)), JSON.stringify(ok()));
    ck('and the extra $200.05 is in no total until they OK it (#635)', !('Not yet invoiced' in shown(LEDGER)) && toCents($(`billingSummary(${E}).waiting`)) === 20005 && addsUp(shown(LEDGER)), JSON.stringify(shown(LEDGER)));
  });

  await guard('edge · #513 a cost QuickBooks already has', async () => {
    const srvCost = id => J(`__F.site('${x.SID}').colls.costs['${id}'].data`);
    const S = `state.projects.find(function(q){return String(q.id)==='${x.SID}';})`, cost = id => J(`(${S}.costs||[]).find(function(c){return c.id==='${id}';})||null`);
    const rec = (id, o) => $(`__F.put('${x.SID}','costs','${id}',{data:Object.assign({id:'${id}',rt:'actual',kind:'spent',lineId:'',t:1796800000000,payee:'Edge Supply'},${JSON.stringify(o)}),updatedAt:1,updatedBy:'dev_old',updatedByUid:'uB'});true`);
    const sent = []; const qbo = { freshTokens: async () => ({ realmId: 'R1', accessToken: 'T' }), ensureAccount: async (t, a) => a, ensureCustomer: async () => 'c', ensureVendor: async (t, a) => a, createPurchase: async (t, p) => { sent.push(p.amountC); return { id: 'F' + sent.length, amountC: p.amountC }; } };
    const send = () => xc.exportCosts(x.db, 'uB', x.SID, { qbo, now: () => T0 });
    $(`state.activeId='${x.SID}';true`);
    const pushErrs = [], push = () => w.$eval(`Sync._pushOne(${S})`).catch(e => { pushErrs.push(String((e && e.message) || e)); });
    const badge = id => text($(`qbBadge(${S}.costs.find(function(c){return c.id==='${id}';}))`));
    const save = (id, v) => J(`(function(){var o=openConfirm,b='';openConfirm=function(c){b=c.body;c.onConfirm();};try{openCostActual('${id}');document.getElementById('caAmount').value='${v}';saveCostActual();}finally{openConfirm=o;}return b;})()`);
    /* weak signal: edited here while another phone sends it. The save here could not ask, so the mark has to come from what was sent */
    rec('w1', { amount: 100, amountC: 10000 }); await x.settle();
    $('__F.offline();true'); const b0 = save('w1', '120'); toasts();
    await send(); $("__F.online();window.dispatchEvent(new Event('online'));true"); await new Promise(r => setTimeout(r, 300)); await x.settle();
    await push(); await x.settle();
    ck('edited with no signal while it was being sent: QuickBooks has $100.00, the phone says $120.00, and the cost is marked QB edited (it showed QB✓)', b0 === '' && JSON.stringify(sent) === '[10000]' && cost('w1').amount === 120 && !!cost('w1').qbId && badge('w1') === 'QB edited', JSON.stringify([cost('w1'), sent, badge('w1')]));
    const told = toasts();
    ck('and the builder is told once signal is back: QuickBooks has $100.00, change it there too', told.some(z => /Edge Supply went to QuickBooks as \$100\.00 before your change to \$120\.00/.test(z)), JSON.stringify(told));
    /* another phone changed the same cost: the server's stays, and this phone says so instead of dropping its amount in silence */
    rec('w2', { amount: 50, amountC: 5000, qbId: 'old' }); await x.settle();
    $('__F.offline();true'); save('w2', '60'); rec('w2', { amount: 55, amountC: 5500, qbId: 'old' }); toasts();
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await new Promise(r => setTimeout(r, 300)); await x.settle(); const told2 = toasts();
    ck('two phones changed one cost: this phone says which amount stands', cost('w2').amount === 55 && told2.some(z => /Someone else changed Edge Supply too\. It is \$55\.00 now, not your \$60\.00/.test(z)), JSON.stringify([cost('w2'), told2]));
    /* and its version is kept in Money, once, with its amount. QuickBooks' mark stays on the amount the house shows */
    const keptOf = who => J(`(function(){var c=__F.site('${x.SID}').colls.mail||{};return Object.keys(c).map(function(k){return c[k].data;}).filter(function(d){return d&&d.kind==='kept'&&d.of==='costs'&&d.cap.indexOf('${who}')>=0;}).map(function(d){return d.cap;});})()`);
    await push(); await x.settle();
    ck('its $60.00 is kept once in Money, and the saved $55.00 keeps its QuickBooks mark', keptOf('Edge Supply').length === 1 && /^Your version: Payment · Edge Supply · \$60\.00 /.test(keptOf('Edge Supply')[0]) && cost('w2').qbId === 'old' && srvCost('w2').amount === 55 && srvCost('w2').qbId === 'old', JSON.stringify([keptOf('Edge Supply'), srvCost('w2')]));
    ck('an edit made here while the cost was being sent is saved, not kept beside itself', !keptOf('Edge Supply').some(c => /\$120\.00/.test(c)) && srvCost('w1').amount === 120 && srvCost('w1').qbC === 10000, JSON.stringify([keptOf('Edge Supply'), srvCost('w1')]));
    /* sent to QuickBooks and changed by another phone, both while this phone had no signal: what was sent stays with the saved cost */
    rec('w4', { amount: 80, amountC: 8000, payee: 'Ridge Tile' }); await x.settle();
    $('__F.offline();true'); save('w4', '85'); rec('w4', { amount: 90, amountC: 9000, payee: 'Ridge Tile', qbId: 'F4', qbC: 8000, qbPayee: 'Ridge Tile', qbT: 1796800000000, qbKind: 'spent' });
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await new Promise(r => setTimeout(r, 300)); await x.settle(); await push(); await x.settle();
    ck('sent and changed elsewhere while this phone had no signal: the saved $90.00 stays, marked QB edited against the $80.00 sent, and the $85.00 is kept once', cost('w4').amount === 90 && badge('w4') === 'QB edited' && srvCost('w4').qbC === 8000 && keptOf('Ridge Tile').length === 1 && /\$85\.00/.test(keptOf('Ridge Tile')[0]), JSON.stringify([cost('w4'), keptOf('Ridge Tile')]));
    /* a contract both phones changed: kept too, and a contract is never an expense */
    rec('w5', { kind: 'committed', amount: 700, amountC: 70000, payee: 'Oak Trim' }); await x.settle();
    $('__F.offline();true'); save('w5', '750'); rec('w5', { kind: 'committed', amount: 720, amountC: 72000, payee: 'Oak Trim' });
    $("__F.online();window.dispatchEvent(new Event('online'));true"); await new Promise(r => setTimeout(r, 300)); await x.settle(); await push(); await x.settle();
    const nSent = sent.length, more = await send(); await x.settle();
    ck('a contract both phones changed is kept the same way, and a kept version is never sent to QuickBooks: nothing more goes', cost('w5').amount === 720 && keptOf('Oak Trim').length === 1 && /^Your version: Contract · Oak Trim · \$750\.00 /.test(keptOf('Oak Trim')[0]) && more.created === 0 && sent.length === nSent, JSON.stringify([cost('w5'), keptOf('Oak Trim'), more, sent]));
    toasts();
    /* the edit reached the server first, so the mark comes back inside this phone's own save, which it used to skip as its own */
    rec('w3', { amount: 70, amountC: 7000 }); await x.settle(); toasts();
    $(`(function(){var d=JSON.parse(JSON.stringify(__F.site('${x.SID}').colls.costs.w3));Object.assign(d.data,{qbId:'F9',qbC:6500,qbPayee:'Edge Supply',qbT:1796800000000,qbKind:'spent'});d.updatedBy=Sync.deviceId;d.updatedByUid='uB';__F.put('${x.SID}','costs','w3',d);return true;})()`); await x.settle();
    ck('the mark is taken from this phone\'s own save too, and the builder is told', badge('w3') === 'QB edited' && toasts().some(z => /as \$65\.00 before your change to \$70\.00/.test(z)), JSON.stringify(cost('w3')));
    /* the server hands a record back with its keys in its own order; that is not a change by another phone */
    ck('the edit is kept whatever order the server gives the keys in, and never over another phone\'s change', J("(function(){var b={id:'k',rt:'actual',kind:'spent',amount:10,payee:'A',note:''},h=_syncHash(JSON.stringify(b)),l=Object.assign({},b,{amount:12}),s={};Object.keys(b).sort().forEach(function(k){s[k]=b[k];});var m=qbPullMerge(Object.assign({qbId:'1'},s),l,h),o=qbPullMerge(Object.assign({qbId:'1'},s,{amount:11}),l,h);return [m&&m.amount,m&&m.qbC,o];})()").join() === '12,1000,');
    const flag = id => text($(`(function(){openCostActual('${id}');var h=document.getElementById('caQbFlag').innerHTML;closeCostActual();return h;})()`));
    ck('opened, it says what QuickBooks has and offers a way to clear the mark', /Already in QuickBooks as \$100\.00 to Edge Supply/.test(flag('w1')) && /I fixed it in QuickBooks/.test(flag('w1')), flag('w1'));
    const again = await send();
    ck('sending again sends nothing', again.created === 0 && sent.length === 1, JSON.stringify(again));
    ck('put back to $100.00 it matches again, with no question asked', save('w1', '100') === '' && badge('w1') === 'QB✓', badge('w1'));
    const b1 = save('w1', '130.55');
    ck('changed after it was sent: the builder is told QuickBooks has $100.00 before it saves', /QuickBooks has this cost as \$100\.00/.test(b1) && badge('w1') === 'QB edited', b1);
    ck('the accountant\'s file says so too', /Edge Supply,Payment,130\.55,[^\n]*edited after export/.test(J(`costsCsv(${S})`)), J(`costsCsv(${S})`));
    $("openCostActual('w1');qbMarkFixed();closeCostActual();true");
    ck('the builder says it is fixed in QuickBooks: the mark comes off', badge('w1') === 'QB✓' && cost('w1').qbC === 13055, JSON.stringify(cost('w1')));
    /* a double tap on Save */
    const n0 = J(`${S}.costs.length`); tapsFree();
    $("openCostActual();setCaKind('spent');document.getElementById('caPayeeSel').value='__other';document.getElementById('caPayee').value='Double Tap Co';document.getElementById('caAmount').value='45.10';saveCostActual();saveCostActual();true");
    await x.settle(); await push(); await x.settle();
    sent.length = 0; await send(); await x.settle();
    ck('a double tap on Save logs one payment and QuickBooks gets one', J(`${S}.costs.length`) === n0 + 1 && JSON.stringify(sent) === '[4510]' && pushErrs.length === 0, JSON.stringify([sent, pushErrs]));
  });

  await guard('edge · no money column is hidden at any width', async () => {
    const css = J("[].map.call(document.querySelectorAll('style'),function(s){return s.textContent;}).join('\\n')").replace(/\/\*[\s\S]*?\*\//g, '');
    const hides = (css.match(/[^{}]+\{[^{}]*\}/g) || []).filter(r => /(display:\s*none|visibility:\s*hidden)/.test(r) && /\.(bgt-(table|cardgrid|row|act|chip|c-)|jc-|mn-line|row-aside|sel-ledger\b(?!-)|ld-(li|sub|tot)|lr\b|sro\b|pay-(row|total)|inv-pay|hero-[nls])/.test(r.split('{')[0]) && !/\.set-row|:empty/.test(r.split('{')[0]));
    ck('no style hides a budget, cost report, ledger, invoice or payment figure on a phone or a computer', hides.length === 0, hides.join(' '));
  });

  await guard('edge · 120 made-up houses add up on every screen', async () => {
    let seed = 508; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = a => a[int(0, a.length - 1)], many = (a, b, f) => Array.from({ length: int(a, b) }, (_, i) => f(i));
    const cents = () => pick([int(1, 99), int(100, 99999), int(100000, 9999999)]);
    /* dollars as a phone may hold them: a number, one with float noise, or text */
    const D = c => pick([c / 100, c / 100, c / 100 + (c < 0 ? -1 : 1) * 1e-9, String(c / 100)]);
    const bad = [];
    for (let h = 0; h < 120 && bad.length < 3; h++) {
      const b = { ups: 0, crs: 0, wait: 0, billed: 0, invPaid: 0, paid: 0, co: 0, draws: 0, due: 0 };
      const add = c => { if (c > 0) b.ups += c; else b.crs += c; };
      const invoices = many(0, 5, i => ({ id: 'i' + i, no: 'INV-' + i, title: 'T', t: i + 1, due: pick(['', '2026-01-02']), status: pick(['sent', 'sent', 'approved', 'draft', 'void']), items: [], c: 0, payments: [] }));
      const put = (v, c, o) => { v.items.push(Object.assign({ label: 'x', amount: D(c) }, o)); v.c += c; };
      const selections = many(0, 6, i => {
        const s = { id: i + 1, item: 'S' + i, cat: 'Tile', status: 'selected', approved: rnd() < 0.5 };
        let c = pick([1, 1, -1]) * cents();
        if (rnd() < 0.4) { const a = cents(), k = cents(); Object.assign(s, { allowance: a / 100, cost: k / 100 }); c = k - a; }
        s.price = c / 100;
        const v = rnd() < 0.5 && !(s.allowance != null && c > 0 && !s.approved) && invoices.length ? pick(invoices) : null;
        if (v && v.status !== 'void') { s.invoicedIn = v.id; put(v, c, { selId: s.id }); }
        const sent = s.invoicedIn && v.status !== 'draft';
        if (c > 0 && !s.approved && !sent) b.wait += c; else add(c);
        return s; });
      invoices.forEach(v => {
        const live = v.status !== 'void' && v.status !== 'draft';
        many(0, 3, () => { const c = pick([1, 1, 1, -1]) * cents(), k = pick(['', 'coId', 'drawId']), a = k === 'drawId' ? Math.abs(c) : c; put(v, a, k ? { [k]: 'k' + int(1, 99) } : {}); if (!live) return; if (k === 'coId') b.co += a; else if (k === 'drawId') b.draws += a; else add(a); });
        v.total = D(v.c);
        if (v.status !== 'draft') many(0, 3, i => { const c = cents(), dead = v.status === 'void' || rnd() < 0.25; v.payments.push(Object.assign({ id: v.id + 'p' + i, amount: D(c) }, dead ? { voidedAt: 1, voidReason: 'x' } : {})); if (!dead) { b.paid += c; b.invPaid += c; } });
        if (live) b.billed += v.c; delete v.c; });
      const payments = many(0, 3, i => { const c = cents(), dead = rnd() < 0.25; if (!dead) b.paid += c; return Object.assign({ id: 'l' + i, label: 'Deposit', amount: D(c) }, dead ? { voidedAt: 1 } : {}); });
      const lines = many(1, 5, i => ({ rt: 'line', id: 'L' + i, label: 'L' + i, budget: D(cents()), expect: rnd() < 0.3 ? cents() / 100 : '' }));
      const lid = () => pick(lines.map(l => l.id).concat('', 'gone'));
      let con = 0, spent = 0;
      const cons = many(0, 6, i => { const c = cents(), ad = many(0, 2, cents); con += c + sum(ad); return { rt: 'actual', id: 'C' + i, kind: 'committed', lineId: lid(), amount: D(c), adds: ad.map(a => ({ amount: D(a) })) }; });
      const pays = many(0, 8, i => { const c = cents(); spent += c; return { rt: 'actual', id: 'P' + i, kind: 'spent', lineId: lid(), toward: cons.length && rnd() < 0.6 ? pick(cons).id : '', amount: D(c) }; });
      house({ selections, invoices, payments, costs: lines.concat(cons, pays) });
      const say = (what, d) => bad.push('house ' + h + ' ' + what + ' ' + JSON.stringify(d).slice(0, 400));
      const net = b.ups + b.crs, owes = net + b.co + b.draws, out = owes - b.paid, loose = b.paid - b.invPaid;
      const ho = shown(LEDGER), tab = shown(TAB), det = shown(DETAIL), li = shown(LIST), rec = shown(RECORD), card = shown(`billingCardHTML(${E})`);
      [['homeowner page', ho]].forEach(([k, r]) => {
        if (!addsUp(r) || r['Upgrades & overages'] !== b.ups || n(r.Credits) !== b.crs || r.Invoiced !== b.billed || n(r['Payment stages']) !== b.draws || n(r['Change orders']) !== b.co) say(k, [r, b]); });
      const end = 'Homeowner\u2019s credit' in det ? -det['Homeowner\u2019s credit'] : det['Still owed'];
      if (JSON.stringify(tab) !== JSON.stringify(det)) say('Invoices ledger tab', [tab, det]);
      if (end !== out || det.Invoiced !== b.billed || det['Upgrades minus credits'] !== net || n(det['Waiting on the homeowner']) !== b.wait || n(det['Total received']) !== -b.paid) say('itemized ledger', [det, b]);
      if ('Invoiced' in li && (li['Balance due on invoices'] !== Math.max(0, li.Invoiced - (loose ? li['Paid on invoices'] : li.Paid)) || li.Invoiced !== b.billed || n(li['Paid outside invoices']) !== loose)) say('Invoices list', [li, b]);
      if (rec.Paid !== b.paid || rec.Invoiced !== b.billed || rec['Balance due on invoices'] !== Math.max(0, b.billed - b.invPaid)) say('house record', [rec, b]);
      const recHo = shown(RECORD_HO), recEnd = r => ('Your credit' in r ? -r['Your credit'] : 'Homeowner’s credit' in r ? -r['Homeowner’s credit'] : 'Still to pay' in r ? r['Still to pay'] : 'Still owed' in r ? r['Still owed'] : r['Balance due on invoices']);
      if (recEnd(rec) !== out || recEnd(recHo) !== out || recHo.Paid !== b.paid || recHo.Invoiced !== b.billed) say('house record, both copies, against the homeowner page', [recEnd(rec), recEnd(recHo), b]);
      const balCol = sum(csvCol(J(`houseMoneyCsv(${E})`), 'Balance').map(z => z.c));
      if (balCol !== b.billed - b.invPaid) say('money spreadsheet Balance column', [balCol, b]);
      invoices.filter(v => v.status !== 'void' && v.status !== 'draft').forEach((v, i) => {
        const T = toCents(v.total), pd = sum(v.payments.filter(z => !z.voidedAt).map(z => toCents(z.amount))), at = `${E}.invoices.find(function(z){return z.id==='${v.id}';})`;
        const pg = shown(`invDetailHTML(${E},${at},'client')`), pr = printed(v.id), tx = {}; $(`invText(${E},${at})`).split('\n').forEach(z => { const k = /^(Total|Paid|Balance due|Your credit): (.*)$/.exec(z); if (k) tx[k[1]] = m(k[2]); });
        const good = (r, sign) => r.Total === T && (pd ? r.Paid === sign * pd && r['Balance due'] === Math.max(0, T - pd) : !('Paid' in r)) && n(r['Your credit']) === Math.max(0, pd - Math.max(0, T));
        if (!good(pg, -1) || !good(pr, -1) || !good(tx, 1)) say('invoice ' + v.id + ' on the page, printed and shared', [pg, pr, tx, T, pd]); });
      if ('Invoiced' in card && (('Still owed' in card ? card['Still owed'] : -card['Homeowner\u2019s credit']) !== out || card.Paid !== b.paid)) say('Money card', [card, b]);
      const Ph = phoneRows(), Tb = tableRows(), by = {}; Tb.forEach(r => { by[r.name] = r; });
      if (Ph.length !== lines.length || !Ph.every(r => r.budget - r.used === r.left && by[r.name].left === r.left && r.used >= by[r.name].contracted && r.used >= by[r.name].paid && r.used <= by[r.name].contracted + by[r.name].paid)) say('budget lines, phone against computer', [Ph, Tb]);
      const R = report(), W = R[R.length - 1];
      if (!reportAdds() || W.contracted !== con || W.paid !== spent) say('cost report', [R, con, spent]);
      const nums = J(`[billingSummary(${E}),clientLedger(${E}),costSummary(${E})]`);
      const noisy = nums.flatMap(o => Object.entries(o)).filter(([, v]) => typeof v === 'number' && v !== toCents(v) / 100);
      if (noisy.length) say('float noise in a total', noisy);
    }
    ck('homeowner page, Selections card, itemized ledger, Invoices list, house record (both copies), money spreadsheet, printed and shared invoices, Money card, budget lines and cost report', bad.length === 0, bad.join(' | '));
  });

  $("state.projects=state.projects.filter(function(p){return p.id!=='edge';});document.getElementById('budgetScrim').classList.remove('show');true");
}
function toCents(n) { const d = Number(n); const c = Math.floor(Math.abs(d) * 100 + 0.5 + 1e-7); return d < 0 ? -c : c; }

module.exports = { run };

if (require.main === module) {
  const t0 = Date.now();
  run().then(r => {
    r.known.forEach(x => console.log('KNOWN (expected to fail, does not fail the run): ' + x));
    r.fixed.forEach(x => console.log('FIXED? ' + x));
    r.fail.forEach(x => console.log('FAIL ' + x));
    const ok = !r.fail.length && !r.fixed.length;
    console.log('moneyflows: ' + (ok ? 'PASS' : 'FAIL') + ', ' + r.pass.length + ' passed, ' + r.fail.length + ' failed, ' + r.known.length + ' known money bug(s), ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    process.exit(ok ? 0 : 1);
  }, e => { console.error('moneyflows: harness error', e); process.exit(2); });
}
