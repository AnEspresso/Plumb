/* qa-smoke.js — SitePlumb cross-engine smoke (Playwright, runs in CI).
 *
 * qa.js covers Chromium in depth. This lane replays the CORE demo flows in
 * real WebKit (the engine inside every iPhone, iPad and Mac Safari) and in
 * Firefox, so engine-level differences surface in the Actions tab instead of
 * on a device. Engine, not platform: true iOS standalone behavior, keyboards
 * and share sheets remain on-device QA.
 *
 * Designed for GitHub Actions where Playwright browsers can download.
 * `node qa-smoke.js` must exit 0 (the workflow gates on it once promoted).
 */
const {webkit,firefox}=require('playwright');
const http=require('http');
const fs=require('fs');
const path=require('path');
const {spawnSync}=require('child_process');
const {servedFile,contentType}=require('./appfile.js');
const {stepLineCheck}=require('./qa-stepline.js');
const {tapSizeCheck}=require('./qa-tapsize.js');
const {copyPolishCheck}=require('./qa-copy.js');
const {iphoneLayoutCheck,iphonePage}=require('./qa-iphone.js');
const {offlineBootCheck}=require('./qa-offline.js');
const {updateCheck}=require('./qa-update.js');
const {walkCheck}=require('./qa-walk.js');
const {phoneFitCheck}=require('./qa-phonefit.js');
const {tourWalkCheck}=require('./qa-tourwalk.js');

const PORT=8131;
const failures=[],passes=[];
function t(engine,name,cond,detail){
  const label=engine+' \u00b7 '+name;
  if(cond)passes.push(label);
  else failures.push(label+(detail!==undefined?('  ['+String(detail).slice(0,160)+']'):''));
}
function serve(){
  return new Promise(res=>{
    const srv=http.createServer((req,resp)=>{
      const f=servedFile(__dirname,decodeURIComponent(req.url.split('?')[0]).replace(/^\//,''));
      resp.writeHead(200,{'Content-Type':contentType(f)});
      resp.end(fs.readFileSync(f));
    });
    srv.listen(PORT,()=>res(srv));
  });
}

/* #634: the example opens here with no live outside service behind it. On every open it asks for the weather, for reCAPTCHA and for a
   sign-in, about 25 calls to other sites. WebKit reports a call that a reload cuts off as a page error ("Fetch API cannot load ... due to
   access control checks"), so a slow answer from Google failed this lane on code that was fine. These calls are answered on this
   computer instead, at once. The pages, the fonts and the sign-in and sync scripts are still the real ones, every page error still
   fails, and the last check of each lane fails if a live service was reached. The offline worker is off, as in qa.js: once it takes over,
   it makes these calls itself, out of reach of page.route. No check here is about the worker; the real one runs in qa-offline.js. */
const REAL=/^(https?:\/\/localhost:\d+|https:\/\/www\.gstatic\.com\/firebasejs|https:\/\/fonts\.googleapis\.com|https:\/\/fonts\.gstatic\.com)\//;
const isLive=u=>/^https?:/.test(u)&&!REAL.test(u);
/* reCAPTCHA that never says it is ready: the app waits for it, the same as on a slow phone, and signs in to nothing */
const QUIET_RECAPTCHA='window.grecaptcha={ready:function(){},render:function(){return 0;},execute:function(){return new Promise(function(){});}};';
async function openExample(name,what,browserType,size){
  const browser=await browserType.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',...size});
  page.on('pageerror',e=>failures.push(name+' \u00b7 '+what+'pageerror: '+String(e).slice(0,160)));
  const reached=[];
  page.on('response',r=>{if(isLive(r.url())&&r.headers()['x-qa-answer']!=='1')reached.push(r.url().split('?')[0]);});
  await page.route(u=>isLive(u.href),route=>{
    const script=route.request().resourceType()==='script';
    return route.fulfill({status:200,contentType:script?'text/javascript':'application/json',headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','x-qa-answer':'1'},
      body:script?(/\/recaptcha\//.test(route.request().url())?QUIET_RECAPTCHA:''):'{}'});
  });
  await page.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await page.waitForTimeout(2000);
  return {page,done:async()=>{
    t(name,what+'the example reached no live outside service',reached.length===0,[...new Set(reached)].join(' '));
    await browser.close();
  }};
}

async function lane(name,browserType){
  const {page,done:close}=await openExample(name,'',browserType);
  const js=c=>page.evaluate(c);

  t(name,'demo arrival shows the banner', await js("document.body.classList.contains('on-excursion')&&getComputedStyle(document.getElementById('excBanner')).display!=='none'"));
  /* Since 2.387.0 the walk is QA/owner only (walkAllowed), so a public demo
     arrival must NOT offer it. Same pair of checks as qa.js. */
  t(name,'public demo arrival does not show the tour offer', await js("!document.getElementById('demoIntroScrim').classList.contains('show')"));
  t(name,'tour offer appears when QA or owner is allowed', await js(`(function(){
    const orig=walkAllowed;walkAllowed=function(){return true;};
    try{sessionStorage.removeItem('plumbTourOffered');}catch(e){}
    maybeOfferTour();
    const shown=document.getElementById('demoIntroScrim').classList.contains('show');
    walkAllowed=orig;
    try{sessionStorage.removeItem('plumbTourOffered');}catch(e){}
    return shown;})()`));
  await js("demoIntroExplore()");

  /* house cards only, against the houses the example holds, as in qa.js: the All houses header is not a house (#677) */
  const cards=await js("(function(){demoRole('hillan');return [document.querySelectorAll('#ovCards .ov-card:not(.allh)').length,visibleProjects().length].join();})()");
  t(name,'ten site cards render', cards==='10,10', cards);

  await js("legalOpenTerms()");
  await page.waitForTimeout(300);
  const done=await js(`(function(){const el=document.querySelector('#legalDocScrim .ld-bar button');if(!el)return 'missing';
    const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return (el===hit||el.contains(hit))?'ok':('covered by '+(hit?(hit.id||hit.className||hit.tagName):'nothing'));})()`);
  t(name,'policy sheet Done tappable in the demo', done==='ok', done);
  await js("closeLegalDoc()");
  t(name,'Done returns to the demo', await js("document.body.classList.contains('on-excursion')&&!document.getElementById('legalDocScrim').classList.contains('show')"));

  t(name,'role chips follow the active site', await js("(function(){state.activeId='p9';demoRole('subs');return state.session.name;})()")==='Ridgeline Plumbing');
  await js("demoRole('hillan')");

  await page.reload({waitUntil:'load'});
  await page.waitForTimeout(2000);
  t(name,'reload mid-demo resumes the demo', await js("document.body.classList.contains('on-excursion')&&appMode()==='demo'"));

  t(name,'Beaumont amber overrun renders', await js("(function(){demoRole('hillan');openSiteFromOverview('p8');openBudget();return document.getElementById('budgetBody').innerHTML.includes('5,200.00 over');})()"));

  await close();
}

/* 2.566.0: the Permits / Selections step line must paint BEHIND every circle (pixels + hit-test, as built and with
   every step on its own layer). The Safari engine is where Peter sees it; 2x pixels like a phone. See qa-stepline.js. */
async function stepLineLane(name,browserType){
  const {page,done}=await openExample(name,'step line ',browserType,{deviceScaleFactor:2});
  await page.evaluate("demoIntroExplore()");
  const r=await stepLineCheck(page);
  r.results.forEach(x=>t(name,x.name,x.ok,x.detail));
  await done();
}

/* 2.577.0: a small control still answers a thumb (the Example bar, selection status dots, Void payment). See qa-tapsize.js. */
async function tapSizeLane(name,browserType){
  const {page,done}=await openExample(name,'tap size ',browserType,{deviceScaleFactor:2});
  await page.evaluate("demoIntroExplore()");
  const r=await tapSizeCheck(page);
  r.results.forEach(x=>t(name,x.name,x.ok,x.detail));
  await done();
}

/* 2.579.0: the house header shows the whole street and the toast is as wide as it may be. See qa-copy.js. */
async function copyPolishLane(name,browserType){
  const {page,done}=await openExample(name,'copy polish ',browserType,{deviceScaleFactor:2});
  await page.evaluate("demoIntroExplore()");
  const r=await copyPolishCheck(page);
  r.results.forEach(x=>t(name,x.name,x.ok,x.detail));
  await done();
}

/* Full test, Jan 1 2027: the tour's own buttons and the button on a message take a real tap, on a phone and a computer. See qa-tourwalk.js. */
async function tourWalkLane(name,browserType){
  const {page,done}=await openExample(name,'tour walk ',browserType);
  await page.evaluate("demoIntroExplore()");
  const r=await tourWalkCheck(page);
  r.results.forEach(x=>t(name,x.name,x.ok,x.detail));
  await done();
}

/* The iPhone layout check: every main screen and sheet of builder, crew and homeowner, as the installed app on a notched 390x844 iPhone,
   in WebKit only (isMobile is not a Firefox option). Scroll, sheets, status bar and home indicator. See qa-iphone.js. */
async function iphoneLane(name,browserType){
  const browser=await browserType.launch();
  const page=await iphonePage(browser,PORT);
  page.on('pageerror',e=>failures.push(name+' \u00b7 iPhone layout pageerror: '+String(e).slice(0,160)));
  const r=await iphoneLayoutCheck(page);
  r.results.forEach(x=>t(name,x.name,x.ok,x.detail));
  /* sheets on the bottom edge, the split foot and the one Back rule, on a fresh page of the same phone. See qa-phonefit.js. */
  const fit=await iphonePage(browser,PORT);
  fit.on('pageerror',e=>failures.push(name+' \u00b7 phone fit pageerror: '+String(e).slice(0,160)));
  (await phoneFitCheck(fit)).results.forEach(x=>t(name,x.name,x.ok,x.detail));
  await browser.close();
}

/* C5 (#266): the first open with no signal, then the signal coming back, in WebKit (a real service worker and its cache).
   See qa-offline.js. Then a new version reaching an installed phone while a download or a check goes wrong: qa-update.js. */
async function offlineLane(name,browserType){
  const r=await offlineBootCheck(browserType,PORT);
  r.results.forEach(x=>t(name,'offline · '+x.name,x.ok,x.detail));
  const u=await updateCheck(browserType);
  u.results.forEach(x=>t(name,'update · '+x.name,x.ok,x.detail));
}

/* Wave 2 S12 + S16 + S17: the website phone button, the Delete account sheet and the sign-in screen. See qa-walk.js. */
async function walkLane(name,browserType){
  const r=await walkCheck(browserType);
  r.results.forEach(x=>t(name,'walk \u00b7 '+x.name,x.ok,x.detail));
}

/* Audit 2026-12-26, section 5, check 3 (#711): the sheet contract (scripts/sheet-contract.mjs) on every surface it lists, the booking
   sheet, the date picker, Date change and the invoice sheets among them: one black action, two footer buttons that do different things,
   pills on one line, no overflow. It runs in Chromium as its own process, with the playwright this run installed. The floor is the number
   of surfaces it lists today, so one that quietly drops off fails here. */
const SHEET_SURFACES=19;
async function sheetLane(){
  const r=spawnSync(process.execPath,[path.join(__dirname,'..','scripts','sheet-contract.mjs')],
    {encoding:'utf8',timeout:240000,env:{...process.env,PLAYWRIGHT_DIR:path.dirname(require.resolve('playwright'))}});
  const rows=String(r.stdout||'').split('\n').filter(l=>/^(PASS|FAIL)  /.test(l));
  rows.forEach(l=>t('CHROMIUM','sheet contract \u00b7 '+l.slice(6,166),l.startsWith('PASS')));
  t('CHROMIUM','sheet contract \u00b7 ran to the end over every surface ('+rows.length+' of '+SHEET_SURFACES+')',r.status===0&&rows.length>=SHEET_SURFACES,
    'status '+r.status+' '+String(r.error||r.stderr||'').slice(-140));
}

/* The lanes, in the order one machine runs them. CI runs them in jobs side by side (qa.yml, engine-lanes), each with its
   own QA_ONLY. scripts/engineGate.js then fails unless every key here ran in exactly one job, each ran at least one check
   and the checks add up to the floor. So a new lane needs a key here and in the qa.yml matrix (workflowGuard.test.js). */
const LANES=[
  ['webkit',()=>lane('WEBKIT',webkit)],
  ['firefox',()=>lane('FIREFOX',firefox)],
  ['webkit',()=>stepLineLane('WEBKIT',webkit)],
  ['firefox',()=>stepLineLane('FIREFOX',firefox)],
  ['webkit',()=>tapSizeLane('WEBKIT',webkit)],
  ['firefox',()=>tapSizeLane('FIREFOX',firefox)],
  ['webkit',()=>copyPolishLane('WEBKIT',webkit)],
  ['firefox',()=>copyPolishLane('FIREFOX',firefox)],
  ['webkit',()=>tourWalkLane('WEBKIT',webkit)],
  ['firefox',()=>tourWalkLane('FIREFOX',firefox)],
  ['iphone',()=>iphoneLane('WEBKIT',webkit)],
  ['offline',()=>offlineLane('WEBKIT',webkit)],
  ['walk',()=>walkLane('WEBKIT',webkit)],
  ['walk',()=>sheetLane()],
];
const KEYS=[...new Set(LANES.map(l=>l[0]))];

/* QA_ONLY=webkit,iphone,offline limits the lanes (a CI job, a box with no Firefox, or a quick local look).
   QA_COUNTS=file.json also writes how many checks each key ran, for the gate. */
const only=(process.env.QA_ONLY||'').split(',').filter(Boolean);
const want=k=>!only.length||only.indexOf(k)>=0;

(async()=>{
  const unknown=only.filter(k=>KEYS.indexOf(k)<0);
  if(unknown.length)throw new Error('QA_ONLY names no lane: '+unknown.join(', ')+' (the lanes are '+KEYS.join(', ')+')');
  const srv=await serve();
  const counts={},secs={};
  for(const [key,go] of LANES){
    if(!want(key))continue;
    const n=passes.length+failures.length,t0=Date.now();
    await go();
    counts[key]=(counts[key]||0)+passes.length+failures.length-n;
    secs[key]=(secs[key]||0)+(Date.now()-t0)/1000;
  }
  srv.close();
  if(process.env.QA_COUNTS)fs.writeFileSync(process.env.QA_COUNTS,JSON.stringify({keys:KEYS,counts,failures}));
  Object.keys(counts).forEach(k=>console.log('lane '+k+': '+counts[k]+' checks, '+secs[k].toFixed(1)+' s'));
  const v=fs.readFileSync(path.join(__dirname,'plumb.js'),'utf8').match(/PLUMB_VERSION='([\d.]+)/)[1];
  console.log('qa-smoke [plumb.html '+v+']: '+(passes.length+failures.length)+' checks across WebKit + Firefox (incl. the iPhone layout check)');
  if(failures.length){console.log('FAIL ('+failures.length+'):');failures.forEach(f=>console.log('  x '+f));process.exit(1);}
  console.log('PASS: core demo flows hold in the Safari engine and Firefox.');
  process.exit(0);
})().catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
