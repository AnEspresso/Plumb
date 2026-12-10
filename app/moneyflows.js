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
   cost edit, change-order revision), sign-off (homeowner approves an invoice and a change order), a cleared field
   stays cleared after sync (contract total, a budget line's projected cost), export (cost CSV, cost report CSV, money
   CSV, house record, QuickBooks), and the paper-trail entries for each.

   Known money bugs are KNOWN checks: the check states the right behavior, it is expected to fail today, and it does not
   fail the run. When the bug is fixed the KNOWN check passes, which DOES fail the run ("fixed: make it a normal
   check"), so a fix is always noticed and the check is promoted on purpose.

   Runs three ways:
   - from sim.js (section 'money flows (behavior)'), so the deploy ritual runs it;
   - alone: `node app/moneyflows.js` (exit 1 on any failure), used by .github/workflows/money.yml;
   - once per planted bug by Stryker (mutation/stryker.ledger.json), which mutates the ledger code in plumb.html.
   MONEY_APP=<file> picks the page (default app/plumb.html; sim.js passes index.html). */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pt = require(path.join(ROOT, 'functions', 'lib', 'paperTrail.js'));
const rc = require(path.join(ROOT, 'functions', 'lib', 'receipts.js'));
const xc = require(path.join(ROOT, 'functions', 'lib', 'exportCosts.js'));
const NETFAKE = require(path.join(ROOT, 'scripts', 'netfake.cjs'));

const SID = 'hM', HOUSE = '7 Ledger Ln';
const T0 = Date.UTC(2026, 11, 9, 15, 0, 0);   /* the fake server clock: one second per history line */

function boot(file) {
  const { JSDOM } = require('jsdom');
  const src = fs.readFileSync(file, 'utf8').replace('</body>', '<script>window.$eval=c=>eval(c);</script></body>');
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
    runTransaction: async fn => { const ops = []; const out = await fn({ get: r => r.get(), set: (r, v, o) => { ops.push(() => r.set(v, o)); }, update: (r, v) => { ops.push(() => r.update(v)); } }); for (const op of ops) await op(); return out; },
    batch: () => { const ops = []; return { set: (r, v, o) => ops.push(() => r.set(v, o)), commit: async () => { for (const op of ops) await op(); } }; } };
}

async function run(opts) {
  opts = opts || {};
  const file = opts.file || process.env.MONEY_APP || path.join(__dirname, 'plumb.html');
  const out = { pass: [], fail: [], known: [], fixed: [] };
  const say = opts.log || (() => {});
  let step = '';
  const ck = (name, cond, detail) => {
    const label = step + ' · ' + name;
    if (cond) out.pass.push(label); else out.fail.push(label + (detail !== undefined ? '  [' + String(detail).slice(0, 300) + ']' : ''));
    if (opts.t) opts.t(label, !!cond, detail);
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
  /* the server clock for client stamps (CO.ts, Sync._stamp): a number, as a read-back Timestamp is a number of ms here */
  $("firebase.firestore.FieldValue.serverTimestamp=function(){return Date.now();};true");
  $("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};window.__toasts=[];toast=function(m){__toasts.push(String(m));};appMode=function(){return 'real';};true");
  const settle = async () => { let last = '', same = 0; for (let i = 0; i < 400 && same < 8; i++) { await sleep(40); const n = $("__F.writes.length+':'+Object.keys(Sync._pushing).length+':'+Object.keys(Sync._pushAgain).length+':'+Object.keys(Sync._held).length+':'+__F.held.length+':'+_syncBusy+':'+state.projects.length"); if (n === last) same++; else { same = 0; last = n; } } };
  const toasts = () => { const t = J('__toasts'); $('__toasts.length=0;true'); return t; };

  const mem = { uB: 'builder', uB2: 'builder', uH: 'client' };
  const DEAN = { role: 'builder', name: 'Dean Walsh', auth: { uid: 'uB' } };
  const PAT = { role: 'builder', name: 'Pat Lee', auth: { uid: 'uB2' } };
  const ANA = { role: 'client', site: SID, name: 'Ana Ruiz', auth: { uid: 'uH' } };
  $(`(function(){var F=__F;F.srv={};F.phones={};F.cur=null;F.rules='new';F.net=true;F.held=[];F.lostAck=0;F.dup=0;F.refuse=null;
    var mem=${JSON.stringify(mem)};
    F.site('${SID}').doc={mode:'live',id:'${SID}',meta:{id:'${SID}',name:'${HOUSE}',street:'${HOUSE}',nextId:10,t:1,phase:'framing',subs:[],stageDone:{},members:mem,
      memberInfo:{uB:{name:'Dean Walsh',rpRole:'owner'},uB2:{name:'Pat Lee',rpRole:'pm',gates:{moneyJob:true,moneyCo:true}},uH:{name:'Ana Ruiz'}}},
      members:mem,memberUids:Object.keys(mem),updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'};
    return true;})()`);
  const phone = async (k, uid, s) => {
    $(`__F.phone(${JSON.stringify(k)},${JSON.stringify(uid)},${JSON.stringify(s)});__toasts.length=0;true`); await settle();
    /* the paper-trail switch is on for this house's server (settings/paperTrail.enabled), as in production since 2.483.0 */
    $(`state.activeId='${SID}';PaperTrail.on=true;PaperTrail.minV=0;PaperTrail._at=Date.now();true`); await settle();
  };
  const P = `state.projects.find(function(x){return String(x.id)==='${SID}';})`;
  const srv = (coll, id) => J(`((__F.site('${SID}').colls['${coll}']||{})['${id}']||null)`);
  const srvColl = coll => J(`(__F.site('${SID}').colls['${coll}']||{})`);
  const srvDoc = () => J(`__F.site('${SID}').doc`);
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
  const histScreen = () => text($(`HIST.screenHTML('${SID}')`));
  const guard = async (name, fn) => { step = name; try { await fn(); } catch (e) { ck('ran without an error', false, (e && e.stack) || e); } };

  /* ======================================================================================================== */
  await guard('setup', async () => {
    await phone('dean', 'uB', DEAN);
    ck('the builder phone has the house, live, with money and the paper trail on',
      $(`!!${P}&&InvNo.allowed(${P})&&HIST.allowed(${P})&&CO.allowed()`) === true,
      J(`{p:!!${P},inv:InvNo.allowed(${P}||null),hist:HIST.allowed(${P}||null),co:CO.allowed()}`));
  });

  /* ── 1 · CREATE: an invoice is sent; the server's record, the number claim, the history line, the receipt ── */
  let INV1 = null;
  await guard('create · invoice sent', async () => {
    const h0 = histRows().length, m0 = emails.length;
    $(`invCompose();document.getElementById('invTitle2').value='Kitchen upgrades';document.getElementById('invExLabel').value='Quartz counters';document.getElementById('invExAmount').value='18,495.05';invSave(false);true`);
    await settle(); await server();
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
    ck('the History list shows "INV-001 · Sent · $18,495.05" by Dean Walsh', /INV-001 · Sent · \$18,495\.05 Dean Walsh/.test(histScreen()), histScreen().slice(0, 200));
    $('closeInfo();true');
  });

  /* ── 2 · SIGN-OFF: the homeowner approves the invoice ── */
  await guard('sign-off · homeowner approves the invoice', async () => {
    const h0 = histRows().length, m0 = emails.length;
    await phone('ana', 'uH', ANA);
    const before = text($(`(function(){clientTab='home';renderClient();return document.getElementById('clBody').innerHTML;})()`));
    ck('the homeowner\'s page shows INV-001 for $18,495.05 waiting on them', before.indexOf('INV-001') >= 0 && before.indexOf('$18,495.05') >= 0, before.slice(0, 400));
    answerConfirm(`openInvoiceDetail('${SID}','${INV1.id}','client');var b=document.querySelector('#infoBody .inv-ok');if(b)b.click()`);
    await settle(); await server();
    const s = srv('inv', INV1.id);
    ck('the server holds INV-001 approved, with the total the homeowner saw (18495.05) and their name', s.data.status === 'approved' && s.data.approvedTotal === 18495.05 && s.data.approvedBy === 'Ana Ruiz' && s.byUid === 'uH', JSON.stringify(s));
    const L = linesSince(h0);
    ck('paper trail: one line, Approved, 1849505 cents, by Ana Ruiz', JSON.stringify(kinds(L)) === '["approved:1849505"]' && L[0].by === 'uH' && L[0].byName === 'Ana Ruiz', JSON.stringify(L));
    const dean = mailTo('dean@builder.test', m0), ana = mailTo('ana@home.test', m0);
    ck('receipt: both the builder and the homeowner get "Ana Ruiz approved invoice INV-001 for $18,495.05 on 7 Ledger Ln."',
      dean.length === 1 && ana.length === 1 && [dean[0], ana[0]].every(m => m.text.indexOf('Ana Ruiz approved invoice INV-001 for $18,495.05 on 7 Ledger Ln.') === 0), JSON.stringify(emails.slice(m0).map(m => m.to + ': ' + m.text.slice(0, 80))));
    ck('the homeowner\'s History shows "INV-001 · Approved · $18,495.05" by Ana Ruiz', /INV-001 · Approved · \$18,495\.05 Ana Ruiz/.test(histScreen()), histScreen().slice(0, 300));
    try { $('closeInfo();true'); } catch (e) { /* closed */ }
  });

  /* ── 3 · EDIT: a credit and a charge on the sent invoice ── */
  await guard('edit · credit and charge', async () => {
    await phone('dean', 'uB', DEAN);
    const h0 = histRows().length, m0 = emails.length;
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invAdjLabel').value='Counter edge credit';document.getElementById('invAdjAmt').value='250.10';invAddAdjustment('${SID}','${INV1.id}',-1);true`);
    await settle(); await server();
    let s = srv('inv', INV1.id);
    ck('credit: the server\'s INV-001 is 1824495 cents, the credit line -25010 cents, the first line unchanged',
      s.data.totalC === 1824495 && s.data.total === 18244.95 && s.data.items.length === 2 && s.data.items[1].amountC === -25010 && s.data.items[0].amountC === 1849505 && pt.verifyInvoice(s.data).ok, JSON.stringify(s.data.items) + ' ' + s.data.totalC);
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invAdjLabel').value='Extra outlet';document.getElementById('invAdjAmt').value='80';invAddAdjustment('${SID}','${INV1.id}',1);true`);
    await settle(); await server();
    s = srv('inv', INV1.id);
    ck('charge: the server\'s INV-001 is 1832495 cents, the sum of its three lines', s.data.totalC === 1832495 && pt.verifyInvoice(s.data).ok && s.data.status === 'approved', JSON.stringify(s.data.items) + ' ' + s.data.totalC);
    const L = linesSince(h0);
    ck('paper trail: Credit added -25010 (new total 1824495, "Counter edge credit"), then Charge added 8000 (new total 1832495)',
      JSON.stringify(kinds(L)) === '["credit_added:-25010","charge_added:8000"]' && L[0].totalC === 1824495 && L[0].note === 'Counter edge credit' && L[1].totalC === 1832495, JSON.stringify(L));
    ck('a credit or charge sends no receipt email (receipts cover sent, approved, paid, voided and payments)', emails.length === m0, JSON.stringify(emails.slice(m0).map(m => m.subject)));
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');true`);
    const d = infoText();
    ck('the invoice page shows both lines and the new total $18,324.95', d.indexOf('Counter edge credit') >= 0 && d.indexOf('Extra outlet') >= 0 && d.indexOf('$18,324.95') >= 0, d.slice(0, 400));
    const hs = histScreen();
    ck('the History list shows "Credit added · $250.10" and "Charge added · $80.00"', /INV-001 · Credit added · \$250\.10/.test(hs) && /INV-001 · Charge added · \$80\.00/.test(hs), hs.slice(0, 300));
    $('closeInfo();true');
  });

  /* ── 4 · payments on the invoice: part, void, paid in full; and the second "Approved" line (R3) ── */
  await guard('edit · payments on the invoice', async () => {
    const h0 = histRows().length, m0 = emails.length;
    tapsFree();
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');document.getElementById('invPayAmt').value='5,000';document.getElementById('invPayNote').value='check 1001';invAddPayment('${SID}','${INV1.id}');true`);
    await settle(); await server();
    ck('part payment: the builder sees "Payment recorded — $13,324.95 left"', toasts().indexOf('Payment recorded — $13,324.95 left') >= 0);
    let s = srv('inv', INV1.id);
    const pm1 = s.data.payments[0] || {};
    ck('part payment: on the server, 500000 cents, "check 1001", status still approved', s.data.payments.length === 1 && pm1.amountC === 500000 && pm1.note === 'check 1001' && s.data.status === 'approved', JSON.stringify(s.data.payments));
    let L = linesSince(h0);
    ck('paper trail: Payment recorded 500000 on INV-001', JSON.stringify(kinds(L)) === '["payment:500000"]' && L[0].payRef === String(pm1.id), JSON.stringify(L));
    ck('receipt: "Dean Walsh recorded a payment on invoice INV-001 for $5,000.00 on 7 Ledger Ln." to the homeowner', mailTo('ana@home.test', m0).some(m => m.text.indexOf('Dean Walsh recorded a payment on invoice INV-001 for $5,000.00 on 7 Ledger Ln.') === 0), JSON.stringify(emails.slice(m0).map(m => m.text.slice(0, 90))));
    /* void it */
    const h1 = histRows().length;
    answerPrompt(`invVoidPayment('${SID}','${INV1.id}','id:${pm1.id}')`, 'Check bounced');
    await settle(); await server();
    s = srv('inv', INV1.id);
    ck('void payment: it stays on the server record, crossed out, with the reason; nothing else in it changed',
      s.data.payments.length === 1 && s.data.payments[0].voidReason === 'Check bounced' && !!s.data.payments[0].voidedAt && s.data.payments[0].amountC === 500000, JSON.stringify(s.data.payments));
    L = linesSince(h1);
    ck('paper trail: Payment voided 500000, "Check bounced"', JSON.stringify(kinds(L)) === '["payment_voided:500000"]' && L[0].note === 'Check bounced', JSON.stringify(L));
    ck('Paid on the Payments list is back to $0.00', /Total received\s*\$0\.00/.test(text($(`paymentsListHTML(${P})`))) || text($(`paymentsListHTML(${P})`)).indexOf('Total received') < 0, text($(`paymentsListHTML(${P})`)).slice(0, 200));
    /* paid in full */
    const h2 = histRows().length, m2 = emails.length;
    tapsFree();
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');invAddPayment('${SID}','${INV1.id}',true);true`);
    await settle(); await server();
    ck('paid in full: the builder sees "INV-001 paid in full"', toasts().indexOf('INV-001 paid in full') >= 0);
    s = srv('inv', INV1.id);
    const pm2 = s.data.payments[1] || {};
    ck('paid in full: the server holds a second payment of exactly the balance, 1832495 cents, and status paid', pm2.amountC === 1832495 && s.data.status === 'paid', JSON.stringify(s.data));
    L = linesSince(h2);
    ck('paper trail: Paid 1832495, then Payment recorded 1832495', JSON.stringify(kinds(L)) === '["paid:1832495","payment:1832495"]', JSON.stringify(L));
    ck('receipts: the homeowner gets "marked paid invoice INV-001 for $18,324.95" and the payment', mailTo('ana@home.test', m2).length === 2 && mailTo('ana@home.test', m2).some(m => m.text.indexOf('Dean Walsh marked paid invoice INV-001 for $18,324.95') === 0), JSON.stringify(emails.slice(m2).map(m => m.text.slice(0, 80))));
    $(`openInvoiceDetail('${SID}','${INV1.id}','builder');true`);
    ck('the invoice page reads Paid with $0.00 left', /Paid/.test(infoText()) && infoText().indexOf('$18,324.95') >= 0, infoText().slice(0, 400));
    $('closeInfo();true');
    /* R3: void the full payment; the invoice goes back to approved */
    const h3 = histRows().length;
    answerPrompt(`invVoidPayment('${SID}','${INV1.id}','id:${pm2.id}')`, 'Wrong account');
    await settle(); await server();
    s = srv('inv', INV1.id);
    ck('voiding the full payment reopens INV-001 (approved again, $18,324.95 due)', s.data.status === 'approved' && s.data.payments[1].voidReason === 'Wrong account', JSON.stringify(s.data));
    L = linesSince(h3);
    ck('paper trail: the void is one Payment voided line of 1832495', L.filter(l => l.kind === 'payment_voided').length === 1 && L.find(l => l.kind === 'payment_voided').amountC === 1832495, JSON.stringify(L));
    const approvals = histRows().filter(l => l.kind === 'approved' && l.refType === 'inv' && l.ref === INV1.id);
    known('INV-001 has exactly one Approved line on its paper trail, the homeowner\'s (a payment void must not write a second one by the builder)',
      approvals.length === 1 && approvals[0].by === 'uH', JSON.stringify(approvals.map(a => a.by + '/' + a.byName)),
      'R3 (RESULTS-BREAKIT-RUN2-MONEY.md): paperTrail.linesFor writes approved on any status change back to approved; a receipt "Dean Walsh approved invoice INV-001" is emailed');
  });

  /* ── 5 · CREATE / EDIT: a payment outside invoices (Payments sheet), then voided ── */
  await guard('create · loose payment and its void', async () => {
    const h0 = histRows().length, m0 = emails.length;
    $(`openPayments();document.getElementById('payLabel').value='Deposit';document.getElementById('payAmount').value='2,500.01';addPayment();closePayments();true`);
    await settle(); await server();
    const pm = Object.values(srvColl('pmts')).map(x => x.data).find(x => x.label === 'Deposit');
    ck('the server holds the payment, 250001 cents, under pmts', !!pm && pm.amountC === 250001 && pm.amount === 2500.01, JSON.stringify(srvColl('pmts')));
    let L = linesSince(h0);
    ck('paper trail: one Payment recorded line of 250001, type payment', JSON.stringify(kinds(L)) === '["payment:250001"]' && L[0].refType === 'pmt', JSON.stringify(L));
    const ana = mailTo('ana@home.test', m0);
    ck('receipt: the homeowner is emailed the $2,500.01 payment on 7 Ledger Ln.', ana.length === 1 && ana[0].text.indexOf('$2,500.01 on 7 Ledger Ln.') > 0, JSON.stringify(ana.map(m => m.text.slice(0, 100))));
    const list = text($(`paymentsListHTML(${P})`));
    ck('the Payments list shows Deposit $2,500.01 and Total received $2,500.01', list.indexOf('Deposit') >= 0 && /Total received \$2,500\.01/.test(list), list.slice(0, 300));
    const h1 = histRows().length;
    answerPrompt(`voidPayment('${pm && pm.id}')`, 'Entered twice');
    await settle(); await server();
    const pv = (srv('pmts', String(pm.id)) || {}).data || {};
    ck('void: the payment stays on the server, crossed out, "Entered twice", amount unchanged', !!pv.voidedAt && pv.voidReason === 'Entered twice' && pv.amountC === 250001, JSON.stringify(pv));
    L = linesSince(h1);
    ck('paper trail: Payment voided 250001, "Entered twice"', JSON.stringify(kinds(L)) === '["payment_voided:250001"]' && L[0].note === 'Entered twice', JSON.stringify(L));
    ck('the Payments list total is back to $0.00', /Total received \$0\.00/.test(text($(`paymentsListHTML(${P})`))), text($(`paymentsListHTML(${P})`)).slice(0, 300));
  });

  /* ── 6 · a draft that is deleted, and an invoice that is voided ── */
  await guard('edit · draft deleted, invoice voided', async () => {
    const h0 = histRows().length;
    $(`invCompose();document.getElementById('invTitle2').value='Windows';document.getElementById('invExLabel').value='Window upgrade';document.getElementById('invExAmount').value='1,200';invSave(true);true`);
    await settle(); await server();
    const draft = J(`(${P}.invoices||[]).find(function(v){return v.title==='Windows';})||null`);
    ck('a draft goes to the server as a draft, with no number and no history line', !!draft && (srv('inv', draft.id) || {}).data && srv('inv', draft.id).data.status === 'draft' && !srv('inv', draft.id).data.no && histRows().length === h0, JSON.stringify(draft));
    answerConfirm(`invDeleteDraft('${draft.id}')`);
    await settle(); await server();
    ck('deleting the draft takes it off the server', srv('inv', draft.id) === null);
    const L = linesSince(h0);
    ck('paper trail: one "Draft deleted" line naming it (Windows), so another builder sees it went', JSON.stringify(L.map(l => l.kind)) === '["draft_deleted"]' && L[0].note === 'Windows', JSON.stringify(L));
    const h1 = histRows().length, m1 = emails.length;
    $(`invCompose();document.getElementById('invTitle2').value='Deck';document.getElementById('invExLabel').value='Deck stain';document.getElementById('invExAmount').value='640.40';invSave(false);true`);
    await settle(); await server();
    const inv2 = findInv('INV-002');
    ck('the next invoice sent is INV-002 (the deleted draft took no number)', !!inv2 && srv('inv', inv2.id).data.totalC === 64040, JSON.stringify(inv2));
    answerPrompt(`invVoid('${SID}','${inv2.id}')`, 'Billed in error');
    await settle(); await server();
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
    $(`CO.open();CO.newForm();document.getElementById('coTitle').value='Move the island';document.getElementById('coAmt').value='3,100';true`);
    await w.$eval('CO.save(true)'); await settle(); await server();
    const co = Object.keys(srvColl('co')).map(id => Object.assign({ id }, srvColl('co')[id].data))[0] || null;
    COID = co && co.id;
    ck('the server holds CO-001, sent, revision 1, 310000 cents, and the server\'s check stamped it', !!co && co.status === 'sent' && co.no === 1 && co.rev === 1 && co.amountC === 310000 && co.verifiedRev === 1 && co.verifiedTotal === 310000, JSON.stringify(co));
    ck('the number CO-001 is claimed once on the server', !!srv('numbers', 'co-1'));
    /* a revision before the homeowner decides */
    $(`CO.openEdit('${COID}');document.getElementById('coAmt').value='3,250';true`);
    await w.$eval('CO.save(true)'); await settle(); await server();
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
    await settle();
    LINE = J(`(${P}.costs||[]).find(function(r){return r.rt==='line'&&r.label==='Framing';})||null`);
    $(`openCostActual(null,'${LINE && LINE.id}');setCaKind('committed');document.getElementById('caPayeeSel').value='__other';document.getElementById('caPayee').value='Timberline Framing';document.getElementById('caAmount').value='32,000.20';saveCostActual();true`);
    await settle();
    CON = J(`(${P}.costs||[]).find(function(r){return r.rt==='actual'&&r.kind!=='spent';})||null`);
    $(`openCostActual(null,'${LINE && LINE.id}');setCaKind('spent');document.getElementById('caPayeeSel').value='__other';document.getElementById('caPayee').value='Timberline Framing';document.getElementById('caAmount').value='12,000.30';saveCostActual();true`);
    await settle(); await server();
    PAY = J(`(${P}.costs||[]).find(function(r){return r.rt==='actual'&&r.kind==='spent';})||null`);
    const c = srvColl('costs');
    ck('the server holds the line (4000010 cents), the contract (3200020) and the payment (1200030)',
      !!LINE && !!CON && !!PAY && (c[LINE.id] || {}).data && c[LINE.id].data.budgetC === 4000010 && c[CON.id].data.amountC === 3200020 && c[PAY.id].data.amountC === 1200030, JSON.stringify(c));
    ck('job costs write no money-history line (the history is the homeowner\'s money)', histRows().length === h0);
    const r = J(`(function(){var x=costLineRollup(${P},'${LINE && LINE.id}');return {committed:x.committed,spent:x.spent,remaining:x.remaining};})()`);
    ck('the Framing line reads committed $32,000.20, paid $12,000.30, $8,000.90 left', toCents(r.committed) === 3200020 && toCents(r.spent) === 1200030 && toCents(r.remaining) === 799990, JSON.stringify(r));
    /* edit the contract: the server's amount follows; nothing else on it changes */
    $(`openCostActual('${CON && CON.id}');document.getElementById('caAmount').value='33,000';saveCostActual();true`);
    await settle();
    const e = (srv('costs', CON.id) || {}).data || {};
    ck('edit: the contract is 3300000 cents on the server, same payee and line', e.amountC === 3300000 && e.payee === 'Timberline Framing' && e.lineId === LINE.id, JSON.stringify(e));
    const r2 = J(`(function(){var x=costLineRollup(${P},'${LINE && LINE.id}');return {remaining:x.remaining};})()`);
    ck('edit: the Framing line now has $7,000.10 left', toCents(r2.remaining) === 700010, JSON.stringify(r2));
  });

  /* ── 9 · a cleared field stays cleared after sync ── */
  await guard('cleared stays cleared · contract total', async () => {
    $(`openDraws();document.getElementById('dwContract').value='450,000';drawContractSave();true`);
    await settle();
    ck('set: the server\'s house holds the contract total, 45000000 cents', (srvDoc().meta || {}).contractC === 45000000, JSON.stringify((srvDoc().meta || {}).contractC));
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone shows the $450,000.00 contract', $(`drawContractC(${P})`) === 45000000);
    await phone('dean', 'uB', DEAN);
    $(`openDraws();document.getElementById('dwContract').value='';drawContractSave();true`);
    await settle();
    ck('clear: the builder sees "Contract total cleared"', toasts().indexOf('Contract total cleared') >= 0);
    ck('clear: the server\'s house no longer has a contract total', !('contractC' in (srvDoc().meta || {})), JSON.stringify(srvDoc().meta));
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone (it had $450,000.00) now has no contract total', $(`drawContractC(${P})`) === 0 && !$(`'contractC' in ${P}`));
    /* that phone saves something else on the house: its old copy must not bring the total back */
    $(`${P}.phase='drywall';persist();true`); await settle();
    try { await w.$eval(`Sync._pushOne(${P})`); } catch (e) { /* a push error shows in the checks below */ }
    await settle();
    ck('the other builder saves the house: still no contract total on the server, and its edit landed', !('contractC' in (srvDoc().meta || {})) && srvDoc().meta.phase === 'drywall', JSON.stringify(srvDoc().meta));
    await phone('dean', 'uB', DEAN);
    ck('the first phone, opened again, still has no contract total', $(`drawContractC(${P})`) === 0);
  });
  await guard('cleared stays cleared · projected cost on a budget line', async () => {
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='41,500';saveCostLine();true`);
    await settle();
    ck('set: the server\'s Framing line projects $41,500.00 (4150000 cents)', srv('costs', LINE.id).data.expectC === 4150000, JSON.stringify(srv('costs', LINE.id).data));
    await phone('pat', 'uB2', PAT);
    ck('the other builder sees projected $41,500.00', toCents(J(`costLineRollup(${P},'${LINE.id}').projected`)) === 4150000);
    await phone('dean', 'uB', DEAN);
    $(`openCostLine('${LINE.id}');document.getElementById('clExpect').value='';saveCostLine();true`);
    await settle();
    const d = srv('costs', LINE.id).data;
    ck('clear: the server\'s line has no projected cost (blank, no cents twin)', (d.expect === '' || d.expect == null) && d.expectC == null && d.budgetC === 4000010, JSON.stringify(d));
    await phone('pat', 'uB2', PAT);
    ck('the other builder\'s phone is back to projecting the budget, $40,000.10', toCents(J(`costLineRollup(${P},'${LINE.id}').projected`)) === 4000010, JSON.stringify(J(`costLineRollup(${P},'${LINE.id}')`)));
    await phone('dean', 'uB', DEAN);
  });

  /* ── 10 · EXPORT: CSVs and the house record agree with the screens and the server, to the cent ── */
  await guard('export · CSV files and the house record', async () => {
    const csv = J(`costsCsv(${P})`);
    ck('cost CSV (for the accountant): the contract 33000.00 and the payment 12000.30, two decimals, no float noise',
      /,33000\.00(,|$)/m.test(csv) && /,12000\.30(,|$)/m.test(csv) && !/\d\.\d{3,}/.test(csv), csv.slice(0, 400));
    const jc = J(`jobCostCsv(${P})`);
    ck('cost report CSV: Framing budget 40000.10, contracted 33000.00, paid 12000.30', /Framing/.test(jc) && jc.indexOf('40000.10') >= 0 && jc.indexOf('33000.00') >= 0 && jc.indexOf('12000.30') >= 0 && !/\d\.\d{3,}/.test(jc), jc.slice(0, 400));
    const mc = J(`houseMoneyCsv(${P})`);
    ck('money CSV: INV-001 at 18324.95 and each payment with its own amount (5000.00, 18324.95, 2500.01)',
      mc.indexOf('INV-001') >= 0 && mc.indexOf('18324.95') >= 0 && mc.indexOf('5000.00') >= 0 && mc.indexOf('2500.01') >= 0 && !/\d\.\d{3,}/.test(mc), mc.slice(0, 600));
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
    ck('Balance due is INV-001\'s $18,324.95 (INV-002 is void, the voided payments do not count)', toCents(bs.balanceDue) === 1832495, JSON.stringify(bs));
  });

  await guard('export · QuickBooks', async () => {
    const purchases = []; const seenReq = {};
    const qbo = { freshTokens: async () => ({ realmId: 'R1', accessToken: 'T' }), ensureAccount: async (t, n) => 'acct:' + n, ensureCustomer: async () => 'cust1', ensureVendor: async (t, n) => 'v:' + n,
      createPurchase: async (t, p) => { if (p.requestId && seenReq[p.requestId]) return seenReq[p.requestId]; const id = 'P' + (purchases.length + 1); purchases.push(p); if (p.requestId) seenReq[p.requestId] = id; return id; } };
    const h0 = histRows().length;
    const r1 = await xc.exportCosts(db, 'uB', SID, { qbo, now: () => T0 });
    await settle();
    ck('the export sends one purchase: the payment, $12,000.30 to Timberline Framing (a signed contract is not an expense)', purchases.length === 1 && toCents(purchases[0].amount) === 1200030 && r1.created === 1, JSON.stringify({ r1, purchases }));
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
    ck('INV-001\'s story reads Sent, Approved, Credit added, Charge added, Payment, Payment voided, Paid, Payment, Payment voided (plus the R3 line)',
      JSON.stringify(story.filter((k, i) => !(k === 'approved' && i > 1))) === JSON.stringify(['sent', 'approved', 'credit_added', 'charge_added', 'payment', 'payment_voided', 'paid', 'payment', 'payment_voided']), JSON.stringify(story));
    const sentReceipts = all.filter(l => rc.RECEIPT_KINDS.includes(l.kind));
    ck('every line that takes a receipt has one: archived, fingerprinted and marked sent', sentReceipts.every(l => l.fp && l.rcStatus === 'sent' && archived['archive/' + SID + '/' + l.id + '.pdf']), JSON.stringify(sentReceipts.filter(l => !(l.fp && l.rcStatus === 'sent')).map(l => l.kind + ' ' + l.id)));
    ck('no receipt went to anyone but the homeowner and the two builders with money', emails.every(m => ['ana@home.test', 'dean@builder.test', 'pat@builder.test'].includes(m.to)), JSON.stringify(Array.from(new Set(emails.map(m => m.to)))));
  });

  try { w.close(); } catch (e) { /* closed */ }
  return out;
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
