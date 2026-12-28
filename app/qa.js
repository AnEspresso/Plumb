/* qa.js — SitePlumb real-browser QA v2 (Puppeteer + bundled Chrome).
 *
 * Layers on top of sim.js (headless logic) with everything jsdom cannot see:
 * real CSS, stacking, layout, hit-targets, REAL FONTS, and pixel-level visual
 * regression against blessed baselines.
 *
 * - Fonts: Fraunces / Source Serif 4 / Hanken Grotesk load from the fontsource
 *   npm packages, so glyph-level review happens HERE, not on a phone.
 * - Clock: Date.now is frozen inside the page, so the demo seed renders the
 *   same dates every run and screenshots are byte-comparable.
 * - Baselines: shots diff against qa-baseline/*.png (pixelmatch). More than
 *   0.6% changed pixels fails the run. After INTENDED visual changes, re-bless
 *   with `node qa.js --bless`. First run auto-blesses with a notice.
 * - Site: the marketing page runs too - hero animation must finish, and a
 *   spoofed-standalone launch must redirect to /app/.
 * - Monkey: 12 seconds of random taps in the demo; any page error fails.
 *
 * - Two halves: QA_ONLY=main runs everything before the tap crawler (and the site pages), QA_ONLY=crawl runs the tap
 *   crawler and the random taps. CI runs them in two jobs side by side (qa.yml, job browser); with no QA_ONLY one
 *   machine runs both, as before. QA_COUNTS=file.json also writes how many checks each half ran, for the ritual gate.
 *
 * Out of scope forever (on-device QA): true iOS standalone behavior,
 * service-worker update cycles on a real device, live Firebase.
 * `node qa.js` must exit 0 as part of the deploy ritual.
 */
const puppeteer=require('puppeteer');
const http=require('http');
const fs=require('fs');
const path=require('path');
const {servedFile,contentType}=require('./appfile.js');
const {PNG}=require('pngjs');
const pixelmatch=require('pixelmatch').default||require('pixelmatch');
const {tourTargetCheck}=require('./qa-tourtargets.js');

const PORT=8123,SITE_PORT=8124;
const SHOTS=path.join(__dirname,'qa-shots');
const BASE=path.join(__dirname,'qa-baseline');
const BLESS=process.argv.includes('--bless');
const FROZEN_NOW=1785630000000;   /* fixed instant: every relative seed date derives from this */
const failures=[],passes=[];let blessed=0;
function t(name,cond,detail){
  if(cond)passes.push(name);
  else failures.push(name+(detail!==undefined?('  ['+String(detail).slice(0,160)+']'):''));
}

/* QA_ONLY=main or QA_ONLY=crawl runs one half (a CI job, or a quick local look); no QA_ONLY runs both, in order.
   The two halves open their own pages and share nothing, so each can run alone and the checks are the same.
   QA_COUNTS=file.json writes how many checks each half ran; scripts/engineGate.js (the ritual job) fails unless
   both halves ran once and the checks add up to the floor named in qa.yml. A new half needs a key here and a leg there. */
const KEYS=['main','crawl'];
const only=(process.env.QA_ONLY||'').split(',').filter(Boolean);
const want=k=>!only.length||only.indexOf(k)>=0;
const counts={};let counted=0;
function tally(key){const n=passes.length+failures.length;counts[key]=(counts[key]||0)+n-counted;counted=n;}

/* ── static servers: app dir (with /qa-fonts/) and site dir ── */
const FONTS={
  'fraunces-500.woff2':'node_modules/@fontsource/fraunces/files/fraunces-latin-500-normal.woff2',
  'ss4-400.woff2':'node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2',
  'ss4-500.woff2':'node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-500-normal.woff2',
  'ss4-600.woff2':'node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2',
  'ss4-400i.woff2':'node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff2',
  'ss4-700.woff2':'node_modules/@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2',
  'hg-400.woff2':'node_modules/@fontsource/hanken-grotesk/files/hanken-grotesk-latin-400-normal.woff2',
  'hg-500.woff2':'node_modules/@fontsource/hanken-grotesk/files/hanken-grotesk-latin-500-normal.woff2',
  'hg-600.woff2':'node_modules/@fontsource/hanken-grotesk/files/hanken-grotesk-latin-600-normal.woff2',
  'hg-700.woff2':'node_modules/@fontsource/hanken-grotesk/files/hanken-grotesk-latin-700-normal.woff2'
};
/* packages install at the repo root (npm ci); an app/node_modules from an older setup still works */
const FONT_ROOTS=[path.join(__dirname,'..'),__dirname];
const FONT_CSS=`
@font-face{font-family:'Fraunces';font-weight:500;font-style:normal;src:url('http://localhost:${PORT}/qa-fonts/fraunces-500.woff2') format('woff2');}
@font-face{font-family:'Source Serif 4';font-weight:400;font-style:normal;src:url('http://localhost:${PORT}/qa-fonts/ss4-400.woff2') format('woff2');}
@font-face{font-family:'Source Serif 4';font-weight:500;font-style:normal;src:url('http://localhost:${PORT}/qa-fonts/ss4-500.woff2') format('woff2');}
@font-face{font-family:'Source Serif 4';font-weight:600;font-style:normal;src:url('http://localhost:${PORT}/qa-fonts/ss4-600.woff2') format('woff2');}
@font-face{font-family:'Source Serif 4';font-weight:700;font-style:normal;src:url('http://localhost:${PORT}/qa-fonts/ss4-700.woff2') format('woff2');}
@font-face{font-family:'Source Serif 4';font-weight:400;font-style:italic;src:url('http://localhost:${PORT}/qa-fonts/ss4-400i.woff2') format('woff2');}
@font-face{font-family:'Hanken Grotesk';font-weight:400;src:url('http://localhost:${PORT}/qa-fonts/hg-400.woff2') format('woff2');}
@font-face{font-family:'Hanken Grotesk';font-weight:500;src:url('http://localhost:${PORT}/qa-fonts/hg-500.woff2') format('woff2');}
@font-face{font-family:'Hanken Grotesk';font-weight:600;src:url('http://localhost:${PORT}/qa-fonts/hg-600.woff2') format('woff2');}
@font-face{font-family:'Hanken Grotesk';font-weight:700;src:url('http://localhost:${PORT}/qa-fonts/hg-700.woff2') format('woff2');}
`;
function serve(root,port){
  return new Promise(res=>{
    const srv=http.createServer((req,resp)=>{
      const clean=decodeURIComponent(req.url.split('?')[0]);
      if(clean.startsWith('/qa-fonts/')){
        const key=clean.slice('/qa-fonts/'.length);
        const fp=FONTS[key]&&FONT_ROOTS.map(r=>path.join(r,FONTS[key])).find(f=>fs.existsSync(f));
        if(fp&&fs.existsSync(fp)){resp.writeHead(200,{'Content-Type':'font/woff2','Access-Control-Allow-Origin':'*'});resp.end(fs.readFileSync(fp));return;}
        resp.writeHead(404);resp.end();return;
      }
      /* the shared Refined Paper tokens sit one folder above app/ (p.html links ../tokens.css), as they do in the built site */
      if(clean==='/tokens.css'){resp.writeHead(200,{'Content-Type':'text/css'});resp.end(fs.readFileSync(path.join(__dirname,'..','tokens.css')));return;}
      if(clean.startsWith('/app')){resp.writeHead(200,{'Content-Type':'text/html'});resp.end('<!doctype html><title>app stub</title>app stub');return;}
      const f=servedFile(root,clean.replace(/^\//,''));
      resp.writeHead(200,{'Content-Type':contentType(f)});
      resp.end(fs.readFileSync(f));
    });
    srv.listen(port,()=>res(srv));
  });
}

/* M1 (Visual Wave 2): a builder never lands on the old four-tab house view (the Log / Needs you / Build / Files bar on a phone, the left sidebar on a desktop).
   Every builder way into a house is run in the page, and after each one the old bar must not be painted. A first run opens the old view on purpose, so a probe that sees nothing cannot pass. */
async function noLegacyHouseBar(pg){
  return await pg.evaluate(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    /* painted, not just present: the old bar sits in the page under the book and the house sheet, so ask what is on top at the middle of each tab */
    const barUp=()=>{const nv=document.querySelector('nav');if(!nv)return false;const c=getComputedStyle(nv);if(c.display==='none'||c.visibility==='hidden')return false;
      return [...nv.querySelectorAll('.tabs .tab')].some(e=>{const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;
        const x=r.left+r.width/2,y=r.top+r.height/2;if(x<0||y<0||x>innerWidth||y>innerHeight)return false;
        const top=document.elementFromPoint(x,y);return !!top&&nv.contains(top);});};
    const reset=()=>{try{exitHouseDesk();}catch(e){}try{closeHouse();}catch(e){}try{closeInfo();}catch(e){}
      document.querySelectorAll('.pmodal-scrim.show').forEach(x=>x.classList.remove('show'));
      try{demoRole('builder');}catch(e){}try{showOverview();}catch(e){}};
    const out={control:false,bad:[],ran:[],opened:[]};
    reset();openSiteFromOverview('p1');await wait(150);out.control=barUp();
    const houseUp=()=>{const hs=document.getElementById('houseScrim');return (hs&&hs.classList.contains('show'))||document.body.classList.contains('on-house-desk');};
    const openers=[
      ['Open items',()=>openItemsGo('p2')],
      ['Next site, Not cleared yet',()=>{closeNextSite&&closeNextSite();todayGo('p2','build');}],
      ['Idle houses',()=>idleSiteGo('p2')],
      ['a house notification',()=>{Notify._save([{key:'swC:p2:s:1',title:'Decision needed',body:'x',t:Date.now(),nav:{pid:'p2',view:'selections'}}]);notifGo(0);}],
      ['an invoice notification',()=>{Notify._save([{key:'inv:x:overdue',title:'Invoice',body:'x',t:Date.now(),nav:{pid:'p2',view:'invoices'}}]);notifGo(0);}],
      ['a push deep link',()=>noticeRoute({key:'inv:nope:void',site:'p2'})],
      ['a new house',()=>{const set=(id,v)=>{const e=document.getElementById(id);if(e)e.value=v;};openNewSite();set('nsName','M1 Walk House');set('nsStreet','1 Walk Lane');set('nsCity','Austin');saveNewSite();
        const b=document.querySelector('#infoScrim .b-go');if(b)b.click();}]
    ];
    for(const [name,run] of openers){
      reset();
      try{run();}catch(e){out.bad.push(name+' threw '+e);}
      await wait(250);
      out.ran.push(name);
      if(!houseUp())out.opened.push(name);
      if(barUp())out.bad.push(name);
    }
    reset();
    return out;});
}
async function prepPage(browser,{mobile=true,standalone=false,offline=false}={}){
  const page=await browser.newPage();
  if(offline){
    /* Local server only, so a fixture packet never reaches live Firebase.
       Before this, gpConfirm() wrote to the real packets/qa doc; the write
       was rejected, the page rolled back to unconfirmed, and the confirm,
       calendar and ask checks failed whenever the rejection came back fast
       (always on CI). The service worker is bypassed too, or it serves the
       Firebase SDK from its cache without the request being seen here. */
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const u=req.url();
      if(u.startsWith('http://localhost:')||u.startsWith('data:')||u.startsWith('blob:'))req.continue();
      else req.abort();
    });
  }
  if(mobile)await page.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  else await page.setViewport({width:1280,height:900});
  page.on('pageerror',e=>failures.push('pageerror: '+String(e).slice(0,160)));
  await page.evaluateOnNewDocument((now,fontCss,standalone)=>{
    Date.now=()=>now;                       /* frozen clock: deterministic seed dates */
    if(standalone){
      const om=window.matchMedia.bind(window);
      window.matchMedia=q=>q.indexOf('display-mode: standalone')>=0?{matches:true,addListener(){},addEventListener(){},removeEventListener(){}}:om(q);
    }
    document.addEventListener('DOMContentLoaded',()=>{const st=document.createElement('style');st.textContent=fontCss;document.head.appendChild(st);});
  },FROZEN_NOW,FONT_CSS,standalone);
  return page;
}

async function shot(page,name){
  const cur=path.join(SHOTS,name+'.png');
  try{await page.evaluate(()=>document.fonts.ready);}catch(e){}
  /* a toast left by an earlier check covers the foot of the next picture (2.640.0: it hid Done on the cost report): wait until it has faded */
  const clear=await page.waitForFunction(()=>{const x=document.getElementById('toast');return !x||(!x.classList.contains('show')&&Number(getComputedStyle(x).opacity)<.01);},{timeout:8000}).then(()=>true,()=>false);
  if(!clear)t('no toast is left over the picture: '+name,false,'a toast was still showing after 8 seconds');
  await page.screenshot({path:cur});
  const base=path.join(BASE,name+'.png');
  if(BLESS||!fs.existsSync(base)){fs.copyFileSync(cur,base);blessed++;return;}
  try{
    const a=PNG.sync.read(fs.readFileSync(base)),b=PNG.sync.read(fs.readFileSync(cur));
    if(a.width!==b.width||a.height!==b.height){t('pixel baseline: '+name,false,'size changed');return;}
    const diff=new PNG({width:a.width,height:a.height});
    const n=pixelmatch(a.data,b.data,diff.data,a.width,a.height,{threshold:.12});
    const pct=n/(a.width*a.height)*100;
    if(pct>0.6){fs.writeFileSync(path.join(SHOTS,name+'.DIFF.png'),PNG.sync.write(diff));}
    t('pixel baseline: '+name, pct<=0.6, pct.toFixed(2)+'% pixels changed - see qa-shots/'+name+'.DIFF.png or re-bless');
  }catch(e){t('pixel baseline: '+name,false,e.message);}
}
async function tappable(page,sel){
  return page.evaluate(s=>{
    const el=document.querySelector(s);
    if(!el)return {ok:false,why:'missing'};
    const r=el.getBoundingClientRect();
    if(r.width===0||r.height===0)return {ok:false,why:'zero-size'};
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(!hit)return {ok:false,why:'nothing at point'};
    if(el===hit||el.contains(hit)||hit.contains(el))return {ok:true};
    return {ok:false,why:'covered by '+(hit.id?('#'+hit.id):hit.className||hit.tagName)};
  },sel);
}

(async()=>{
  const unknown=only.filter(k=>KEYS.indexOf(k)<0);
  if(unknown.length)throw new Error('QA_ONLY names no half: '+unknown.join(', ')+' (the halves are '+KEYS.join(', ')+')');
  if(!fs.existsSync(SHOTS))fs.mkdirSync(SHOTS);
  if(!fs.existsSync(BASE))fs.mkdirSync(BASE);
  fs.readdirSync(SHOTS).filter(f=>f.endsWith('.DIFF.png')).forEach(f=>fs.unlinkSync(path.join(SHOTS,f)));
  const appSrv=await serve(__dirname,PORT);
  const siteRoot=path.resolve(__dirname,'../site');
  const siteSrv=fs.existsSync(siteRoot)?await serve(siteRoot,SITE_PORT):null;
  const browser=await puppeteer.launch({args:['--no-sandbox','--disable-dev-shm-usage']});

  /* The block below (not indented, to keep the change small) is the first half: everything before the tap crawler. */
  if(want('main')){
  /* ══ APP · PHONE ══ */
  const page=await prepPage(browser);
  await page.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));

  t('demo arrival shows the example-build banner', await page.evaluate(()=>document.body.classList.contains('on-excursion')&&getComputedStyle(document.getElementById('excBanner')).display!=='none'));
  t('public demo arrival does not show the tour offer', await page.evaluate(()=>!document.getElementById('demoIntroScrim').classList.contains('show')));
  t('tour offer appears when QA or owner is allowed', await page.evaluate(()=>{
    const orig=walkAllowed;
    walkAllowed=function(){return true;};
    try{sessionStorage.removeItem('plumbTourOffered');}catch(e){}
    maybeOfferTour();
    const shown=document.getElementById('demoIntroScrim').classList.contains('show');
    walkAllowed=orig;
    try{document.getElementById('demoIntroScrim').classList.remove('show');}catch(e){}
    try{sessionStorage.removeItem('plumbTourOffered');}catch(e){}
    return shown;
  }));
  t('no install gate over the demo', await page.evaluate(()=>{const vis=id=>{const e=document.getElementById(id);return e&&e.classList.contains('show');};return !vis('installGate')&&!vis('installScrim');}));
  t('serif faces really loaded', await page.evaluate(async()=>{
    const faces=["16px 'Source Serif 4'","16px 'Fraunces'"];
    try{
      if(document.fonts&&document.fonts.load){
        await Promise.all(faces.map(f=>document.fonts.load(f).catch(()=>{})));
      }
      if(document.fonts&&document.fonts.ready)await document.fonts.ready;
    }catch(e){}
    const check=()=>faces.every(f=>document.fonts.check(f));
    if(check())return true;
    for(let i=0;i<6;i++){
      await new Promise(r=>setTimeout(r,250));
      try{if(document.fonts&&document.fonts.load)await Promise.all(faces.map(f=>document.fonts.load(f).catch(()=>{})));}catch(e){}
      if(check())return true;
    }
    return check();
  }));
  await shot(page,'01-demo-arrival');
  await page.evaluate(()=>demoIntroExplore());

  await page.evaluate(()=>exitDemo());
  await new Promise(r=>setTimeout(r,250));
  for(const [sel,label] of [["#exitDemoScrim [onclick*='exitDemoToApp']",'Set up my own builds'],["#exitDemoScrim [onclick*='exitDemoToSite']",'Back to the website'],["#exitDemoScrim [onclick*='exitDemoStay']",'Keep exploring']]){
    const r=await tappable(page,sel);t('exit fork tappable: '+label,r.ok,r.why);
  }
  await shot(page,'02-exit-fork');
  await page.evaluate(()=>exitDemoStay());

  await page.evaluate(()=>legalOpenTerms());
  await new Promise(r=>setTimeout(r,300));
  const done=await tappable(page,"#legalDocScrim .ld-bar button");
  t('policy sheet Done tappable in the demo',done.ok,done.why);
  await page.evaluate(()=>closeLegalDoc());
  t('Done returns to the demo intact', await page.evaluate(()=>document.body.classList.contains('on-excursion')&&!document.getElementById('legalDocScrim').classList.contains('show')));

  /* house cards only, against the houses the example holds: the All houses header is not a house, and no quiet house is left out (#677) */
  const cards=await page.evaluate(()=>{try{demoRole('builder');}catch(e){}return [document.querySelectorAll('#ovCards .ov-card:not(.allh)').length,visibleProjects().length];});
  t('overview renders all ten site cards',cards[0]===10&&cards[1]===10,cards);
  const nyN=await page.evaluate(()=>document.querySelectorAll('#ovToday .ny-home-row').length);
  t('first screen shows at most three Needs-you rows',nyN<=3,nyN);
  await page.evaluate(()=>{const el=document.querySelector('#ovCapture .ov-field');if(el)el.scrollIntoView({block:'center'});});
  const fnTap=await tappable(page,'#ovCapture .ov-field');
  t('Field Notes card tappable',fnTap.ok,fnTap.why);
  const fnMeta=await page.evaluate(()=>{
    const el=document.querySelector('#ovCapture .ov-field');
    if(!el)return {ok:false,why:'missing'};
    const r=el.getBoundingClientRect();
    const cs=getComputedStyle(el);
    const name=(el.getAttribute('aria-label')||el.innerText||'').replace(/\s+/g,' ').trim();
    const txt=(el.innerText||'').replace(/\s+/g,' ').trim();
    return {
      ok:r.height>=48&&r.width>=300&&!!name&&txt.indexOf('Add a field note')>=0,
      why:'h='+Math.round(r.height)+' w='+Math.round(r.width)+' name='+JSON.stringify(name)+' txt='+JSON.stringify(txt)+' bg='+cs.backgroundColor
    };
  });
  t('Field Notes is a labelled full-width primary',fnMeta.ok,fnMeta.why);
  const fnMark=await page.evaluate(()=>{
    const svg=document.querySelector('#ovCapture .ov-field svg.cam');
    if(!svg)return {ok:false,why:'missing'};
    const r=svg.getBoundingClientRect();
    return {ok:r.width>=28&&r.height>=28,why:'w='+Math.round(r.width)+' h='+Math.round(r.height)};   /* 2.544.0: the 82x56 picture became a 30px line camera in a 64px bar */
  });
  t('Field Notes mark is large enough to read',fnMark.ok,fnMark.why);
  await shot(page,'04-overview');

  await page.evaluate(()=>{try{demoRole('builder');state.activeId='p2';nyOpenHouse('p2');houseGoDesk('docs');}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const docTap=await tappable(page,'#filesDocs .btn-primary');
  t('Documents primary tappable',docTap.ok,docTap.why);
  const docName=await page.evaluate(()=>{const el=document.querySelector('#filesDocs .btn-primary');return (el&&(el.innerText||el.getAttribute('aria-label')||'')).replace(/\s+/g,' ').trim();});
  t('Documents primary is named',!!docName&&docName.indexOf('Add document')>=0,docName);

  await page.evaluate(()=>{try{houseGoDesk('crews');}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const crewTap=await tappable(page,'#buildSubs .btn-primary');
  t('Crews primary tappable',crewTap.ok,crewTap.why);
  const crewName=await page.evaluate(()=>{const el=document.querySelector('#buildSubs .btn-primary');return (el&&(el.innerText||el.getAttribute('aria-label')||'')).replace(/\s+/g,' ').trim();});
  t('Crews primary is named',!!crewName&&crewName.indexOf('Add a crew')>=0,crewName);
  const crewPkt=await page.evaluate(()=>{
    const rows=[...document.querySelectorAll('#subList .row')];
    return {n:rows.length,pkt:rows.filter(r=>/crew link|\bPacket\b/i.test(r.innerText||'')).length,quiet:document.querySelectorAll('#subList .btn-quiet').length};
  });
  t('Crews rows have no Crew link button',crewPkt.n>=1&&crewPkt.pkt===0&&crewPkt.quiet===0,JSON.stringify(crewPkt));
  await page.evaluate(()=>{const row=document.querySelector('#subList .row');if(row)row.click();});
  await new Promise(r=>setTimeout(r,200));
  const person=await page.evaluate(()=>{
    const prim=[...document.querySelectorAll('#subDetailScrim .btn-primary')].map(el=>(el.innerText||'').replace(/\s+/g,' ').trim());
    const edit=document.getElementById('sdEditBtn');
    return {prim,edit:(edit&&(edit.className||''))||'',shown:document.getElementById('subDetailScrim').classList.contains('show')};
  });
  t('person sheet is on screen',person.shown,JSON.stringify(person));
  t('person sheet has one primary',person.prim.length===1,JSON.stringify(person.prim));
  t('person primary is Open crew link',person.prim[0]==='Open crew link',JSON.stringify(person.prim));
  t('person Edit is quiet',person.edit.indexOf('btn-primary')<0,person.edit);
  await page.evaluate(()=>{try{const id=_detailSubId;closeSubDetail();if(id)openEditSub(id);}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const edit=await page.evaluate(()=>{
    const prim=[...document.querySelectorAll('#subScrim .btn-primary')].map(el=>(el.innerText||'').replace(/\s+/g,' ').trim());
    const cancel=[...document.querySelectorAll('#subScrim button')].some(el=>(el.innerText||'').trim()==='Cancel');
    return {prim,cancel,shown:document.getElementById('subScrim').classList.contains('show')};
  });
  t('edit crew is on screen',edit.shown,JSON.stringify(edit));
  t('edit crew has one primary',edit.prim.length===1,JSON.stringify(edit.prim));
  t('edit crew primary is Save',edit.prim[0]==='Save',JSON.stringify(edit.prim));
  t('edit crew has Cancel next to Save (2.548.0 Agency copy)',edit.cancel,JSON.stringify(edit));
  await page.evaluate(()=>{try{closeAddSub();openIdle();}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const idle=await page.evaluate(()=>{
    const rows=document.querySelectorAll('#idleBody .row').length;
    const prim=document.querySelectorAll('#idleScrim .btn-primary').length;
    return {rows,prim};
  });
  t('idle list uses rows',idle.rows>=1,JSON.stringify(idle));
  t('idle sheet has no foot Done',idle.prim===0,JSON.stringify(idle));
  await page.evaluate(()=>{try{closeIdle();closeSubDetail();openPacket((P().subs.find(s=>s.specialty==='plumb')||P().subs[0]||{}).id);}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const pkt=await page.evaluate(()=>{
    const body=document.getElementById('infoBody');
    const n=body?body.querySelectorAll('.btn-primary').length: -1;
    const rows=body?body.querySelectorAll('.row').length:0;
    const more=!!(body&&/packetMore/.test(body.innerHTML));
    const pink=!!(body&&body.querySelector('.pkt-open'));
    return {n,rows,more,pink,open:document.getElementById('infoScrim').classList.contains('show')};
  });
  t('Packet overlay is open',pkt.open,JSON.stringify(pkt));
  t('Packet has at most one primary',pkt.n<=1,JSON.stringify(pkt));
  t('Packet uses rows',pkt.rows>=1,JSON.stringify(pkt));
  t('Packet More is on the overlay',pkt.more,JSON.stringify(pkt));
  t('Packet dropped the pink still-open box',!pkt.pink,JSON.stringify(pkt));
  await page.evaluate(()=>{try{closeInfo();closeSubDetail();}catch(e){}});
  await page.evaluate(()=>{try{nyOpenHouse('p8');const s=(P().subs.find(x=>/Timberline/i.test(x.name))||P().subs[0]);openPacket(s.id);}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const tl=await page.evaluate(()=>{
    const body=document.getElementById('infoBody');
    const primary=(body&&body.querySelector('.btn-primary')&&(body.querySelector('.btn-primary').innerText||body.querySelector('.btn-primary').textContent||'')).replace(/\s+/g,' ').trim();
    const titles=[...((body&&body.querySelectorAll('.row-title'))||[])].map(el=>(el.textContent||'').trim());
    return {primary,titles,open:document.getElementById('infoScrim').classList.contains('show')};
  });
  t('Timberline packet is open',tl.open,JSON.stringify(tl));
  t('Timberline primary texts the packet even before a booking',tl.primary.indexOf('Text this link')>=0,tl.primary);
  t('Timberline does not repeat not booked',tl.titles.every(t=>t.indexOf('not booked')<0&&t!=='No dates on the calendar'),JSON.stringify(tl.titles));
  await page.evaluate(()=>{try{closeInfo();const s=(P().subs.find(x=>/Fine Line/i.test(x.name))||P().subs[0]);openPacket(s.id);}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const fl=await page.evaluate(()=>{
    const body=document.getElementById('infoBody');
    const primary=(body&&body.querySelector('.btn-primary')&&(body.querySelector('.btn-primary').innerText||body.querySelector('.btn-primary').textContent||'')).replace(/\s+/g,' ').trim();
    return {primary,open:document.getElementById('infoScrim').classList.contains('show')};
  });
  t('Fine Line primary follows the calendar',fl.open&&fl.primary.indexOf('Text this link')>=0,fl.primary);
  await page.evaluate(()=>{try{closeInfo();closeSubDetail();}catch(e){}});

  await page.evaluate(()=>{
    try{closeInfo();closeSubDetail();closeBk();closeDay();}catch(e){}
    try{[...document.querySelectorAll('.sheet-scrim.show')].forEach(el=>el.classList.remove('show'));}catch(e){}
    try{calMonth=null;calSiteFilter='p8';openCal();}catch(e){}
  });
  await new Promise(r=>setTimeout(r,250));
  await page.evaluate(()=>{const el=document.querySelector('#calBody .btn-primary');if(el)el.scrollIntoView({block:'center'});});
  const calTap=await tappable(page,'#calBody .btn-primary');
  t('Calendar primary tappable',calTap.ok,calTap.why);
  const calName=await page.evaluate(()=>{const el=document.querySelector('#calBody .btn-primary');return (el&&(el.innerText||el.textContent||'')).replace(/\s+/g,' ').trim();});
  t('Calendar primary is Schedule a crew',!!calName&&calName.indexOf('Schedule a crew')>=0,calName);
  await page.evaluate(()=>{try{openBk(null,Date.now());const site=document.getElementById('bkSite');if(site){site.value='p8';bkFillSubs('p8');}
    /* the builder picks the crew (#680): the install packet row comes with it */
    const sub=document.getElementById('bkSub'),first=sub&&[...sub.options].find(o=>o.value);if(first){sub.value=first.value;bkSyncBtns();bkRenderPacket();}}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const bk=await page.evaluate(()=>{
    const scr=document.getElementById('bkScrim');
    const n=scr?scr.querySelectorAll('.btn-primary').length:-1;
    const title=(document.getElementById('bkTitle')&&document.getElementById('bkTitle').textContent)||'';
    const pink=!!(document.getElementById('bkPacket')&&document.getElementById('bkPacket').querySelector('.bk-pkt'));
    const row=!!(document.getElementById('bkPacket')&&document.getElementById('bkPacket').querySelector('.row'));
    return {open:scr&&scr.classList.contains('show'),n,title,pink,row};
  });
  t('Booking sheet is open',bk.open,JSON.stringify(bk));
  t('Booking has one primary',bk.n===1,JSON.stringify(bk));
  t('Booking title is Schedule a crew',bk.title==='Schedule a crew',bk.title);
  t('Booking dropped the pink packet card',!bk.pink&&bk.row,JSON.stringify(bk));
  await page.evaluate(()=>{try{closeBk();closeCal();}catch(e){}});
  await page.evaluate(()=>{try{calMonth=new Date(2026,7,1);calSiteFilter='p8';calCrewFilter='';openCal();}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  const houseCal=await page.evaluate(()=>{
    const txt=(document.getElementById('calBody')&&document.getElementById('calBody').innerText)||'';
    const banners=[...document.querySelectorAll('#calBody .pkt-banner')].map(el=>(el.innerText||'').replace(/\s+/g,' ').trim());
    return {txt,banners,who:(document.getElementById('calWho')&&document.getElementById('calWho').textContent)||''};
  });
  t('Beaumont calendar is this house',houseCal.who.indexOf('Beaumont')>=0,houseCal.who);
  t('Beaumont calendar does not flag other houses',['Calderwood','Whitaker','Clearwater','Juniper'].every(n=>houseCal.txt.indexOf(n)<0),JSON.stringify(houseCal.banners));
  t('Beaumont calendar drops company idle',houseCal.txt.indexOf('idle this month')<0,houseCal.txt.slice(0,180));
  await page.evaluate(()=>{try{calDay=new Date(2026,8,7).getTime();openDay(calDay);}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const day=await page.evaluate(()=>{
    const txt=(document.getElementById('dayBody')&&document.getElementById('dayBody').innerText)||'';
    const prim=[...document.querySelectorAll('#dayScrim .btn-primary')].map(el=>(el.innerText||'').replace(/\s+/g,' ').trim());
    return {txt,prim};
  });
  t('house day does not list company idle',['GEO Baby','Clearwater','Got a Roof'].every(n=>day.txt.indexOf(n)<0),day.txt.slice(0,240));
  t('day sheet has one primary',day.prim.length===1,JSON.stringify(day.prim));
  t('day primary is Schedule someone',day.prim[0]==='Schedule someone this day',JSON.stringify(day.prim));
  await page.evaluate(()=>{try{closeDay();closeCal();}catch(e){}});
  await page.evaluate(()=>{try{calMonth=new Date(2026,8,1);calSiteFilter='all';calCrewFilter='';openCal();}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const sep=await page.evaluate(()=>{
    const txt=(document.getElementById('calBody')&&document.getElementById('calBody').innerText)||'';
    return {txt,banners:[...document.querySelectorAll('#calBody .pkt-banner')].map(el=>(el.innerText||'').replace(/\s+/g,' ').trim())};
  });
  t('September does not flag August doubles',sep.txt.indexOf('Aug 15')<0&&sep.txt.indexOf('Aug 17')<0,JSON.stringify(sep.banners));
  await page.evaluate(()=>{try{closeCal();state.activeId='p1';calSiteFilter='all';openBk(null, Date.now()+24*864e5);}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const site=await page.evaluate(()=>({id:(document.getElementById('bkSite')&&document.getElementById('bkSite').value)||'',label:(document.getElementById('bkSiteBtnT')&&document.getElementById('bkSiteBtnT').textContent)||''}));
  t('schedule someone follows the house on that day',site.id==='p8'||site.label.indexOf('Beaumont')>=0,JSON.stringify(site));
  await page.evaluate(()=>{try{closeBk();}catch(e){}});

  await page.evaluate(()=>{try{exitHouseDesk();closeHouse();openSiteFromOverview('p2');go('files');filesSeg('photos');}catch(e){}});
  await new Promise(r=>setTimeout(r,250));
  await page.evaluate(()=>{const el=document.querySelector('#filesPhotos .btn-primary');if(el)el.scrollIntoView({block:'center'});});
  const phTap=await tappable(page,'#filesPhotos .btn-primary');
  t('Photos primary tappable',phTap.ok,phTap.why);
  const phName=await page.evaluate(()=>{const el=document.querySelector('#filesPhotos .btn-primary');return (el&&(el.innerText||el.getAttribute('aria-label')||'')).replace(/\s+/g,' ').trim();});
  t('Photos primary is named',!!phName,phName);

  await page.evaluate(()=>{try{openSettings();}catch(e){}});
  await new Promise(r=>setTimeout(r,200));
  const setDone=await tappable(page,'#settingsScrim .leave-bar .btn');
  t('Settings Done tappable',setDone.ok,setDone.why);
  const setDoneName=await page.evaluate(()=>{const el=document.querySelector('#settingsScrim .leave-bar .btn');return (el&&(el.innerText||el.getAttribute('aria-label')||'')).replace(/\s+/g,' ').trim();});
  t('Settings Done is named',!!setDoneName,setDoneName);
  await page.evaluate(()=>{
    try{closeSettings();}catch(e){}
    try{exitHouseDesk();}catch(e){}
    try{closeHouse();}catch(e){}
    try{showOverview();renderToday();}catch(e){}
    try{demoRole('builder');}catch(e){}
  });

  await page.evaluate(()=>{state.activeId='p9';demoRole('subs');});
  await new Promise(r=>setTimeout(r,200));
  t('sub chip on Orchard Row is Ridgeline', await page.evaluate(()=>state.session.name)==='Ridgeline Plumbing');
  await page.evaluate(()=>demoRole('client'));
  t('homeowner chip stays on Orchard Row', await page.evaluate(()=>state.session.site)==='p9');
  await shot(page,'05-homeowner-p9');
  await page.evaluate(()=>{demoRole('builder');state.activeId='p2';demoRole('subs');});
  t('sub chip on Calderwood is still Clearwater', await page.evaluate(()=>state.session.name)==='Clearwater Plumbing');
  await page.evaluate(()=>demoRole('builder'));

  /* Agency 10/5: the longest house budget lines fit the house strip on one line at 390 (no wrap,
     no ellipsis), and the half-width Money tile wraps only after Projected, never mid-phrase. */
  const fits=await page.evaluate(()=>{const keep=window.houseBudgetLine;const out=[];
    const PM=()=>{demoRole('builder');state.session=Object.assign({},state.session,{member:true,rpRole:'pm',gates:{moneyJob:true,moneyCo:false,selections:true,field:true,schedule:true,site:true,jobs:true}});};
    const lines=el=>{const tops={};[].forEach.call(el.childNodes,n=>{if(n.nodeType!==3||!/budget/.test(n.textContent))return;const r=document.createRange();r.selectNodeContents(n);[].forEach.call(r.getClientRects(),q=>{if(q.width>1)tops[Math.round(q.top)]=1;});});return Object.keys(tops).length;};
    try{['Projected $20,600.00\u00a0over\u00a0budget','$1,234,500.00\u00a0over\u00a0budget','Under\u00a0budget\u00a0\u00b7 $1,458,300.00\u00a0left'].forEach(str=>{
      window.houseBudgetLine=()=>str;PM();nyOpenHouse('p3');
      const meta=document.querySelector('#houseBody .pkt-strip .meta'),tile=document.querySelector('#houseBody [data-door=money] .m');
      const cs=meta?getComputedStyle(meta):{};
      out.push({str,strip:!!meta&&meta.textContent.indexOf(str)>=0,stripLines:meta?lines(meta):-1,stripFit:!!meta&&meta.scrollWidth<=meta.clientWidth+1&&cs.textOverflow!=='ellipsis',
        tile:!!tile&&tile.textContent===str,tileFit:!!tile&&tile.scrollWidth<=tile.clientWidth+1&&getComputedStyle(tile).textOverflow!=='ellipsis',tileLines:tile?lines(tile):-1});
      try{closeHouse();}catch(e){}});
    }finally{window.houseBudgetLine=keep;demoRole('builder');}
    return out;});
  t('house budget line: the longest lines sit on one line in the strip at 390, no ellipsis', fits.length===3&&fits.every(f=>f.strip&&f.stripLines===1&&f.stripFit), JSON.stringify(fits));
  t('house budget line: the Money tile holds them without overflow (Projected breaks only before the amount)', fits.every(f=>f.tile&&f.tileFit&&f.tileLines<=2), JSON.stringify(fits));

  await page.reload({waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));
  t('reload mid-demo resumes the demo', await page.evaluate(()=>document.body.classList.contains('on-excursion')&&appMode()==='demo'));
  t('resume does not re-ask the tour', await page.evaluate(()=>!document.getElementById('demoIntroScrim').classList.contains('show')));

  await page.evaluate(()=>{demoRole('builder');openSiteFromOverview('p8');});
  await new Promise(r=>setTimeout(r,300));
  await page.evaluate(()=>openBudget());
  await new Promise(r=>setTimeout(r,300));
  t('Beaumont Park budget shows the amber overrun', await page.evaluate(()=>{
    const b=document.getElementById('budgetBody');
    return !!(b&&b.querySelector('.hero-n.warn')&&b.innerHTML.includes('Over budget')&&b.innerHTML.includes('5,200.00 over'));
  }));
  t('Beaumont Money body has one primary', await page.evaluate(()=>document.querySelectorAll('#budgetBody .btn-primary').length===1));
  t('Beaumont Money has no leftover oak links', await page.evaluate(()=>{
    const txt=(document.getElementById('budgetBody')||{}).innerText||'';
    return txt.indexOf('Cost report')<0&&txt.indexOf('QuickBooks')<0&&txt.indexOf('accountant')<0&&txt.indexOf('$0 left')<0&&txt.indexOf('$0.00 left')<0;
  }));
  await page.evaluate(()=>moneyMore());
  await new Promise(r=>setTimeout(r,150));
  t('More still reaches Cost report', await page.evaluate(()=>{
    const txt=(document.getElementById('choiceBody')||{}).innerText||'';
    return txt.indexOf('Cost report')>=0&&txt.indexOf('Add a budget line')>=0&&txt.indexOf('Download costs for your accountant')>=0;
  }));
  /* S6: the Money More sheet asks one question, groups its rows, and the allowance credit is a real switch that keeps its state */
  t('Money More is titled What do you want to do? with Actions, Reports and This house', await page.evaluate(()=>{
    const heads=Array.from(document.querySelectorAll('#choiceBody .set-hd')).map(x=>x.textContent);
    return document.getElementById('choiceTitle').textContent==='What do you want to do?'&&heads.join('|')==='Actions|Reports|This house';
  }));
  t('Money More has a real switch for Credit unused allowances, at least 48px tall, with its subline', await page.evaluate(()=>{
    const r=document.querySelector('#choiceBody [role="switch"]');if(!r)return false;
    const b=r.getBoundingClientRect();
    return r.querySelector('.row-title').textContent==='Credit unused allowances'&&b.height>=48&&b.width>=48&&!/: (On|Off)/.test(document.getElementById('choiceBody').textContent)&&r.querySelector('.row-sub').textContent==='If an item comes in under allowance, the homeowner gets the difference as a credit. Applies to this house only.';
  }));
  const was6=await page.evaluate(()=>document.querySelector('#choiceBody [role="switch"]').getAttribute('aria-checked'));
  const tapSwitch6=async()=>{
    await page.click('#choiceBody [role="switch"]');
    await new Promise(r=>setTimeout(r,200));
    /* approved items on the house ask first (creditSwitch): answer the confirm like a builder would */
    if(await page.evaluate(()=>document.getElementById('confirmScrim').classList.contains('show'))){await page.click('#ocGo');await new Promise(r=>setTimeout(r,200));}
  };
  await tapSwitch6();
  t('Money More switch flips, stays open, and the house keeps the setting after the sheet is reopened', await page.evaluate((was)=>{
    const now=document.querySelector('#choiceBody [role="switch"]').getAttribute('aria-checked');
    if(now===was||!document.getElementById('choiceScrim').classList.contains('show'))return false;
    closeChoice();moneyMore();
    return document.querySelector('#choiceBody [role="switch"]').getAttribute('aria-checked')===now&&String(houseCreditsAllowances(P()))===now;
  },was6));
  await tapSwitch6();
  t('Money More switch goes back to where it started', await page.evaluate((was)=>document.querySelector('#choiceBody [role="switch"]').getAttribute('aria-checked')===was,was6));
  await page.evaluate(()=>closeChoice());
  await shot(page,'07-p8-budget');
  await page.evaluate(()=>closeBudget());
  await page.evaluate(()=>{demoRole('builder');openSiteFromOverview('p8');openBudget();openJobCost();});
  await new Promise(r=>setTimeout(r,300));
  await shot(page,'08-job-cost-report');
  /* M3: on a phone the figures read in pairs, budget and contracted, then paid and projected, and all of it fits */
  const jcRead=pg=>pg.evaluate(()=>{const n=document.querySelector('#jcBody .jc-nums');if(!n)return null;
    const tops=[...n.children].map(c=>Math.round(c.getBoundingClientRect().top));
    return {rows:[...new Set(tops)].map(y=>tops.filter(v=>v===y).length).join(','),fits:n.scrollWidth<=n.clientWidth};});
  const jcPhone=await jcRead(page);
  t('Cost report on a phone: two figures across, vs budget on its own row',!!jcPhone&&jcPhone.rows==='2,2,1'&&jcPhone.fits,JSON.stringify(jcPhone));
  await page.evaluate(()=>{closeJobCost();closeBudget();});

  /* glyph specimen: the letters that caused the font saga, in every live face */
  await page.evaluate(()=>{
    const d=document.createElement('div');d.id='qaSpecimen';
    d.style.cssText='position:fixed;inset:0;z-index:999;background:#F2EEE6;color:#1B1916;padding:40px 24px;display:block;';
    const row=(txt,fam,size,weight,italic)=>{const e=document.createElement('div');
      e.textContent=txt;e.style.fontFamily=fam;e.style.fontSize=size+'px';
      e.style.fontWeight=weight||400;if(italic)e.style.fontStyle='italic';
      e.style.marginTop='18px';d.appendChild(e);};
    row('SitePlumb',"'Fraunces',serif",34,500);
    row('Job cost report',"'Source Serif 4',serif",30,600);
    row('fine \u00b7 four \u00b7 faucet \u00b7 for a handful of',"'Source Serif 4',serif",26,600);
    row('Justify theify - italic J and f',"'Source Serif 4',serif",22,400,true);
    row('Hanken body - Jf 0123456789',"'Hanken Grotesk',sans-serif",18,500);
    document.body.appendChild(d);
  });
  await new Promise(r=>setTimeout(r,250));
  await shot(page,'09-glyph-specimen');
  await page.evaluate(()=>document.getElementById('qaSpecimen').remove());

  /* ══ C8: Android Back and the browser back swipe close the top sheet, never the app (launch audit 2026-12-16) ══ */
  {
    const bk=await prepPage(browser);
    await bk.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
    await new Promise(r=>setTimeout(r,1600));
    await bk.evaluate(()=>{if(typeof demoIntroExplore==='function')demoIntroExplore();});
    await bk.evaluate(()=>{openSheet();document.getElementById('caption').value='Half a note';});
    await new Promise(r=>setTimeout(r,300));
    try{await bk.goBack({timeout:4000});}catch(e){console.log('C8 goBack: '+e.message);}
    await new Promise(r=>setTimeout(r,400));
    const after=await bk.evaluate(()=>({href:location.href,app:typeof openSheet==='function',sheet:!!(document.getElementById('sheet')&&document.getElementById('sheet').classList.contains('show'))})).catch(e=>({href:'gone: '+e.message}));
    t('C8 Back with Field Notes open closes the sheet and stays in the app',after.app===true&&after.sheet===false&&/\/index\.html/.test(after.href),JSON.stringify(after));
    await bk.close();
  }

  /* ══ GUEST PACKET PAGE: arrives from a text, one tap to answer ══ */
  const guest=await prepPage(browser,{offline:true});
  await guest.evaluateOnNewDocument(()=>{
    window.__packetFixture={v:1,t:Date.now(),expires:Date.now()+10*864e5,
      site:'288 Calderwood Ln \u00b7 Ferndale',builder:'Demo Builder',sub:'Clearwater Plumbing',
      trade:'plumb',tradeLabel:'Plumbing',start:Date.now()+3*864e5,end:Date.now()+5*864e5,
      note:'Rough-in \u2014 gate code 4417',
      specs:[{item:'Brushed brass / matte black',cat:'Plumbing Fixtures',room:'Whole House',
        rows:[{k:'Finish',v:'Brushed brass / matte black'},{k:'Valve height',gap:'builder'}]}],
      docs:['Mechanical / HVAC Layout.pdf'],siteId:'p2',bookingId:'bk_p2a',resp:null,
      ctx:{ready:'House marked ready for you',readyOk:true,permit:'Plumbing Permit: Issued',insp:'rough plumb inspection: scheduled',
        history:[{d:'Jul 30',text:'Roof dried-in, windows and exterior doors installed'},{d:'Jul 28',text:'Framing topped out, trusses set and braced'}]}};
  });
  await guest.goto('http://localhost:'+PORT+'/index.html?packet=qa',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));
  t('guest page renders over everything', await guest.evaluate(()=>document.getElementById('guestScrim').classList.contains('show')));
  t('guest page shows no install chrome and no login', await guest.evaluate(()=>{const vis=id=>{const e=document.getElementById(id);return e&&e.classList.contains('show');};return !vis('installGate')&&!vis('installScrim');}));
  t('guest page shows readiness context and site history', await guest.evaluate(()=>{const h=document.getElementById('gpBody').innerHTML;return h.includes('House marked ready for you')&&h.includes('Before you arrive')&&h.includes('Framing topped out');}));
  for(const [sel,label] of [["#gpBody > .btn-primary",'These dates work'],["#gpBody > .btn-secondary",'Suggest different dates']]){
    const r=await tappable(guest,sel);t('guest button tappable: '+label,r.ok,r.why);
  }
  await shot(guest,'11-guest-packet');
  await guest.evaluate(()=>gpConfirm());
  await new Promise(r=>setTimeout(r,200));
  t('one tap confirms and offers the calendar', await guest.evaluate(()=>document.getElementById('gpBody').innerHTML.includes('Confirmed.')&&document.getElementById('gpBody').innerHTML.includes('Add to my calendar')));
  const cal=await tappable(guest,"#gpBody > .btn-primary");
  t('calendar button tappable after confirm', cal.ok, cal.why);
  await guest.evaluate(()=>gpAddToCal());
  await new Promise(r=>setTimeout(r,150));
  t('calendar chooser offers device and Google', await guest.evaluate(()=>{const h=document.getElementById('gpCalPick');return h&&h.classList.contains('show')&&h.innerHTML.includes('Google Calendar');}));
  await shot(guest,'12-guest-confirmed');
  await guest.evaluate(()=>gpToggleAsk());
  await guest.evaluate(()=>document.querySelector('#gpAsk .btn').scrollIntoView({block:'center'}));
  await new Promise(r=>setTimeout(r,250));
  const ask=await tappable(guest,"#gpAsk .btn");
  t('guest ask-question send button tappable', ask.ok, ask.why);
  await guest.evaluate(()=>{document.getElementById('gpQText').value='Gas or electric water heater?';gpSendQuestion();});
  await new Promise(r=>setTimeout(r,150));
  t('guest question renders in the thread', await guest.evaluate(()=>document.getElementById('gpBody').innerHTML.includes('Gas or electric water heater?')&&document.getElementById('gpBody').innerHTML.includes('will get back to you')));
  await shot(guest,'13-guest-question');

  /* ══ p.html itself: URL-first paint and fixture ══ */
  const pFix=await prepPage(browser,{offline:true});
  await pFix.evaluateOnNewDocument(()=>{
    window.__packetFixture={v:1,t:Date.now(),expires:Date.now()+10*864e5,
      site:'288 Calderwood Ln \u00b7 Ferndale',builder:'Demo Builder',sub:'Clearwater Plumbing',
      trade:'plumb',tradeLabel:'Plumbing',start:Date.now()+3*864e5,end:Date.now()+5*864e5,
      note:'Rough-in \u2014 gate code 4417',
      specs:[{item:'Brushed brass / matte black',cat:'Plumbing Fixtures',room:'Whole House',
        rows:[{k:'Finish',v:'Brushed brass / matte black'},{k:'Valve height',gap:'builder'}]}],
      docs:['Mechanical / HVAC Layout.pdf'],siteId:'p2',bookingId:'bk_p2a',resp:null,
      ctx:{ready:'House marked ready for you',readyOk:true,permit:'Plumbing Permit: Issued',insp:'rough plumb inspection: scheduled',
        history:[{d:'Jul 30',text:'Roof dried-in, windows and exterior doors installed'},{d:'Jul 28',text:'Framing topped out, trusses set and braced'}]}};
  });
  await pFix.goto('http://localhost:'+PORT+'/p.html?packet=qa',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,400));
  t('p.html fixture paints the hero', await pFix.evaluate(()=>{
    const n=document.querySelector('.hero-n');
    const l=document.querySelector('.hero-l');
    return !!(n&&n.textContent.trim()&&l&&l.textContent.indexOf('Calderwood')>=0);
  }));
  const pPrim=await tappable(pFix,'#body .btn-primary');
  t('p.html primary tappable', pPrim.ok, pPrim.why);
  t('p.html primary is These dates work', await pFix.evaluate(()=>{
    const el=document.querySelector('#body .btn-primary');
    return !!(el&&(el.textContent||'').indexOf('These dates work')>=0);
  }));
  await pFix.evaluate(()=>gpConfirm());
  await new Promise(r=>setTimeout(r,200));
  t('p.html confirm offers the calendar', await pFix.evaluate(()=>document.body.innerHTML.indexOf('Confirmed.')>=0&&document.body.innerHTML.indexOf('Add to my calendar')>=0));
  await pFix.evaluate(()=>gpAddToCal());
  await new Promise(r=>setTimeout(r,150));
  t('p.html calendar chooser offers device and Google', await pFix.evaluate(()=>{const h=document.getElementById('gpCalPick');return h&&h.classList.contains('show')&&h.innerHTML.indexOf('Google Calendar')>=0;}));
  await shot(pFix,'14-phtml-packet');

  /* ══ #461: the trade's punch list with no login (p.html), in a real browser: a real photo, real tap sizes ══ */
  const tapSizes=(pg,sel)=>pg.evaluate(q=>[...document.querySelectorAll(q)].filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {w:Math.round(r.width*10)/10,h:Math.round(r.height*10)/10,x:r.right<=innerWidth+0.5&&r.left>=-0.5,n:(e.textContent||e.getAttribute('aria-label')||e.id).trim().slice(0,30)};}),sel);
  const small=a2=>a2.filter(x=>x.w<48||x.h<48||!x.x);
  const pPl=await prepPage(browser,{offline:true});
  await pPl.evaluateOnNewDocument(()=>{
    const row=(id,room,text,o)=>Object.assign({id,room,text,doneWhen:'',state:'',sentBackNote:''},o||{});
    window.__packetFixture={v:1,t:Date.now()-1000,expires:Date.now()+300*864e5,site:'288 Calderwood Ln \u00b7 Ferndale',siteId:'p2',builder:'Dean Walsh',sub:'Clearwater Plumbing',
      trade:'plumb',tradeLabel:'Plumbing',start:Date.now()-40*864e5,end:Date.now()-38*864e5,specs:[],docs:[],q:[],resp:null,
      ctx:{access:{phone:'(248) 555-0100',contact:'Mike Torres'},punch:[row('2','Primary Bath','Caulk line at the tub',{state:'back',doneWhen:'Clean bead, no gaps',sentBackNote:'Still a gap at the back corner'}),
        row('1','Kitchen','Faucet handle is loose',{doneWhen:'Does not wobble'}),row('4','Laundry','Slow drain'),row('5','Garage','Hose bib drips'),row('6','Hall Bath','Set the trim ring'),row('3','Powder Room','Label the shutoff',{state:'ready'})]}};
    window.__up=[];window.__done=[];const ref={get:()=>new Promise(()=>{}),onSnapshot:()=>()=>{},update:d=>{window.__done.push(d.punchDone);return Promise.resolve();}};
    const fsf=()=>({collection:()=>({doc:()=>ref})});fsf.FieldValue={arrayUnion:x=>x};
    window.firebase={apps:[1],firestore:fsf,storage:()=>({ref:p=>({put:b=>createImageBitmap(b).then(i=>{window.__up.push([p,b.type,i.width,i.height]);})})})};
  });
  await pPl.goto('http://localhost:'+PORT+'/p.html?packet=qapunch',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,400));
  t('#461 link page: all six items, the send-back reason, and one already sent', await pPl.evaluate(()=>{const b=document.body.textContent;return document.querySelectorAll('[id^="pi_"]').length===6&&/Sent back\.\s*Still a gap at the back corner/.test(b)&&/Your builder checks it next/.test(b);}));
  const plT=await tappable(pPl,'#pi_2 button');t('#461 link page: I finished this is tappable',plT.ok,plT.why);
  let plS=small(await tapSizes(pPl,'[id^="pi_"] button,#gpText'));t('#461 link page: every button is at least 48px and inside a 390px screen',plS.length===0,JSON.stringify(plS));
  await shot(pPl,'14b-phtml-punch');
  await pPl.evaluate(()=>gpDoneOpen('1'));
  const plF=await pPl.$('#pf_1 input[type=file]');
  await plF.uploadFile(path.join(__dirname,'..','icon-512.png'));
  await pPl.waitForSelector('#pp_1 img',{timeout:5000}).catch(e=>console.log('  no preview of the photo: '+e.message));
  await pPl.type('#pn_1','Luis');await pPl.type('#pt_1','Tightened the set screw');
  plS=small(await tapSizes(pPl,'#pf_1 button,#pf_1 input:not([hidden]),#pf_1 textarea'));t('#461 link page: every field and button on the form is at least 48px',plS.length===0,JSON.stringify(plS));
  await pPl.evaluate(()=>document.getElementById('pi_1').scrollIntoView({block:'start'}));
  await shot(pPl,'14c-phtml-finished-form');
  await pPl.evaluate(()=>gpDone('1'));await new Promise(r=>setTimeout(r,500));
  const plR=await pPl.evaluate(()=>({up:window.__up,done:window.__done,txt:document.getElementById('pi_1').textContent}));
  t('#461 link page: a real photo goes up as a JPEG under the link, and the line names it',plR.up.length===1&&plR.up[0][1]==='image/jpeg'&&plR.up[0][2]===512&&plR.done.length===1&&plR.up[0][0]==='live/sites/p2/punch-proof/qapunch/'+plR.done[0].photoId&&plR.done[0].note==='Luis: Tightened the set screw'&&/Sent\./.test(plR.txt),JSON.stringify(plR));

  /* ══ #466: the EN / ES switch in a real browser. p-es.js really loads, Spanish runs longer than English, and nothing may be cut off or shrink under 48px, down to a 320px phone ══ */
  const esAt=async l=>{await pPl.evaluate(x=>document.querySelector('.lang [lang="'+x+'"]').click(),l);await pPl.waitForFunction(x=>document.querySelector('#pi_4 button').textContent===(x==='es'?'Ya termin\u00e9 esto':'I finished this'),{timeout:5000},l).catch(e=>t('#466 the page turns to '+l,false,e.message));};
  const esSide=()=>pPl.evaluate(()=>({over:document.documentElement.scrollWidth-innerWidth,cut:[...document.querySelectorAll('#body button,#body a.btn')].filter(b=>b.getClientRects().length&&b.scrollWidth>b.clientWidth+1).map(b=>b.textContent)}));
  await pPl.evaluate(()=>window.scrollTo(0,0));
  const esP=await tappable(pPl,'.lang [lang="es"]');t('#466 link page: ES is tappable',esP.ok,esP.why);
  for(const l of ['es','en'])for(const w of [390,320]){
    await pPl.setViewport({width:w,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
    await esAt(l);await pPl.evaluate(()=>{if(!document.getElementById('pf_4').classList.contains('show'))gpDoneOpen('4');});
    plS=small(await tapSizes(pPl,'.lang button,[id^="pi_"] button,[id^="pi_"] input:not([hidden]),[id^="pi_"] textarea,#gpText'));t('#466 link page in '+l+' at '+w+'px: every button and field is at least 48px and on the screen',plS.length===0,JSON.stringify(plS));
    const sd=await esSide();t('#466 link page in '+l+' at '+w+'px: no sideways scroll and no button text cut off',sd.over<=0&&!sd.cut.length,JSON.stringify(sd));
    await pPl.evaluate(()=>window.scrollTo(0,0));
    if(l==='es'&&w===390)await shot(pPl,'14h-phtml-spanish');
  }

  /* ══ #461: the crew's house view and the builder's trade groups, in the example ══ */
  const pCr=await prepPage(browser);
  await pCr.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));
  await pCr.evaluate(()=>{try{demoIntroExplore();}catch(e){}
    const p=state.projects.find(x=>x.id==='p2');const mk=(id,cap,area,o)=>Object.assign({id,cap,area,crew:'Plumbing',issue:true,status:'open',sw:'dove',t:Date.now()-2*864e5,day:0,share:false,fieldKind:'punch',by:'Demo Builder'},o||{});
    p.items=p.items.filter(i=>i.crew!=='Plumbing').concat([mk(9101,'Caulk line at the tub','Primary Bath',{doneWhen:'Clean bead, no gaps',punch:{state:'back',at:Date.now(),by:'Demo Builder',note:'Still a gap at the back corner',photos:[],left:[]}}),mk(9102,'Faucet handle is loose','Kitchen')]);
    demoRole('subs');state.session.name='Clearwater Plumbing';subSel='p2';subTab='todo';renderSubView();});
  await new Promise(r=>setTimeout(r,250));
  await pCr.evaluate(()=>document.getElementById('svOpen').scrollIntoView({block:'center'}));
  const crT=await tappable(pCr,'#svOpen .pl-acts button');t('#461 crew view: I finished this is tappable',crT.ok,crT.why);
  plS=small(await tapSizes(pCr,'#svOpen .pl-acts button'));t('#461 crew view: it is at least 48px',plS.length===0,JSON.stringify(plS));
  t('#461 crew view: Sent back and its reason are on the item, and nothing closes one',await pCr.evaluate(()=>{const h=document.getElementById('svOpen');return /Sent back\.\s*Still a gap/.test(h.textContent)&&!h.querySelector('[title="Mark done"]');}));
  const crL=await pCr.evaluate(()=>{const b=document.querySelector('#svOpen .item .body');return [b.querySelector('.cap').getBoundingClientRect().left,b.querySelector('.fld-hint').getBoundingClientRect().left];});t('#461 crew view: Done when lines up with the item title',Math.abs(crL[0]-crL[1])<0.5,JSON.stringify(crL));
  await shot(pCr,'14d-crew-open-items');
  await pCr.evaluate(()=>openFin('p2',9101));await new Promise(r=>setTimeout(r,400));
  plS=small(await tapSizes(pCr,'#finScrim button,#finScrim textarea'));t('#461 crew sheet: every button is at least 48px',plS.length===0,JSON.stringify(plS));
  const fnS=await tappable(pCr,'#finScrim .b-go');t('#461 crew sheet: Send to builder is tappable',fnS.ok,fnS.why);
  await shot(pCr,'14e-crew-finished-sheet');
  await pCr.evaluate(()=>{document.getElementById('finNote').value='Recaulked the corner';submitFin();});
  await new Promise(r=>setTimeout(r,250));
  t('#461 crew view: after Send it waits on the builder and is still open',await pCr.evaluate(()=>{const i=state.projects.find(x=>x.id==='p2').items.find(x=>x.id===9101);return i.status==='open'&&i.punch.state==='ready'&&/Your builder checks it next/.test(document.getElementById('svOpen').textContent);}));
  await pCr.evaluate(()=>{demoRole('builder');nyOpenItem('p2',9101);});await new Promise(r=>setTimeout(r,900));
  const shT=await tappable(pCr,'#issueList .pl-share button');t('#461 builder: Share this trade’s list is tappable',shT.ok||shT.why==='nothing at point',shT.why);
  plS=small(await tapSizes(pCr,'#issueList .pl-acts button'));t('#461 builder: the trade group and close-out buttons are at least 48px',plS.length===0,JSON.stringify(plS));
  await shot(pCr,'14f-builder-open-items');
  await pCr.evaluate(()=>openRecord(9101));await new Promise(r=>setTimeout(r,400));
  await pCr.evaluate(()=>document.getElementById('recPunch').scrollIntoView({block:'center'}));
  await shot(pCr,'14g-builder-item');
  await pPl.close();await pCr.close();

  const pFast=await prepPage(browser);
  await pFast.setRequestInterception(true);
  pFast.on('request',req=>{
    if(req.resourceType()==='document')req.continue();
    else req.abort();
  });
  await pFast.goto('http://localhost:'+PORT+'/p.html?packet=qa-fast&h=288%20Calderwood%20Ln&t=Excavation&s=1757376000000&e=1757980800000',{waitUntil:'domcontentloaded'});
  const urlPaint=await pFast.evaluate(()=>{
    const n=document.querySelector('.hero-n');
    const l=document.querySelector('.hero-l');
    return {dates:(n&&n.textContent||'').trim(),house:(l&&l.textContent||'').trim(),at:window.__gpPaintedAt||0,painted:!!window.__gpUrlPainted};
  });
  t('p.html paints the house from the URL with network blocked, and never the dates in the address', !!(urlPaint.painted&&urlPaint.dates==='Checking for the latest dates'&&urlPaint.house.indexOf('Calderwood')>=0), JSON.stringify(urlPaint));
  t('p.html first words on screen under 300ms', urlPaint.at>0&&urlPaint.at<=300, String(urlPaint.at));

  /* ══ P2-2: p.html with NO SIGNAL. The Firebase SDK never arrives, so after the
     wait the crew gets a LASTING line and a real Try again (not a 2.2s toast and a
     grey button). Try again re-runs the same load; when it works, the line goes.
     Real clock here (the frozen Date.now would never let the wait run out). ══ */
  const NO_SIGNAL_LINE="Your answer didn’t go through. Check your signal, then tap Try again.";
  const pNo=await browser.newPage();
  await pNo.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  pNo.on('pageerror',e=>failures.push('pageerror (p.html no signal): '+String(e).slice(0,160)));
  await pNo.setBypassServiceWorker(true);
  await pNo.setRequestInterception(true);
  pNo.on('request',req=>{if(req.url().startsWith('http://localhost:'+PORT+'/p.html'))req.continue();else req.abort();});
  await pNo.evaluateOnNewDocument(()=>{window.__gpWaitMs=700;});
  await pNo.goto('http://localhost:'+PORT+'/p.html?packet=qa-nosig&h=288%20Calderwood%20Ln&t=Plumbing&s=1757376000000&e=1757980800000',{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,1500));
  const nos=()=>pNo.evaluate(()=>{const l=document.getElementById('gpNoSigLine'),b=document.getElementById('gpRetry');
    const grey=[...document.querySelectorAll('#body .btn-primary[disabled]')].filter(x=>x.offsetParent!==null).length;
    return {line:l?l.textContent:'',btn:b?b.textContent:'',btnOn:!!(b&&!b.disabled&&b.offsetParent!==null),grey,toast:(document.getElementById('toast').className||'').indexOf('show')>=0};});
  let ns=await nos();
  t('p.html no signal: lasting line appears', ns.line===NO_SIGNAL_LINE, JSON.stringify(ns));
  t('p.html no signal: Try again button appears', ns.btn==='Try again'&&ns.btnOn, JSON.stringify(ns));
  t('p.html no signal: no grey These dates work left on screen', ns.grey===0, JSON.stringify(ns));
  const nsTap=await tappable(pNo,'#gpRetry');
  t('p.html no signal: Try again tappable', nsTap.ok, nsTap.why);
  await new Promise(r=>setTimeout(r,2600));
  ns=await nos();
  t('p.html no signal: line outlasts a toast (still there after 2.6s)', ns.line===NO_SIGNAL_LINE&&ns.btnOn, JSON.stringify(ns));
  await pNo.evaluate(()=>{const b=document.getElementById('gpRetry');if(b)b.click();});
  await new Promise(r=>setTimeout(r,100));
  ns=await nos();
  t('p.html no signal: line stays while Try again is retrying', ns.line===NO_SIGNAL_LINE&&!ns.btnOn, JSON.stringify(ns));
  await new Promise(r=>setTimeout(r,1400));
  ns=await nos();
  t('p.html no signal: a failed retry keeps the line and Try again', ns.line===NO_SIGNAL_LINE&&ns.btnOn, JSON.stringify(ns));
  /* signal comes back: a stand-in Firestore answers, Try again must load the packet */
  await pNo.evaluate(()=>{
    const fx={v:1,t:Date.now(),expires:Date.now()+10*864e5,site:'288 Calderwood Ln \u00b7 Ferndale',builder:'Demo Builder',sub:'Clearwater Plumbing',
      trade:'plumb',tradeLabel:'Plumbing',start:Date.now()+3*864e5,end:Date.now()+5*864e5,specs:[],docs:[],resp:null};
    window.__gpGets=0;
    const doc={get:()=>{window.__gpGets++;return Promise.resolve({exists:true,data:()=>fx});},onSnapshot:()=>()=>{},update:()=>Promise.resolve()};
    window.firebase={apps:[1],firestore:()=>({collection:()=>({doc:()=>doc})})};
    const b=document.getElementById('gpRetry');if(b)b.click();
  });
  await new Promise(r=>setTimeout(r,500));
  const back=await pNo.evaluate(()=>({gets:window.__gpGets,line:!!document.getElementById('gpNoSigLine'),retry:!!document.getElementById('gpRetry'),
    prim:[...document.querySelectorAll('#body .btn-primary')].map(b=>(b.textContent||'').trim()+(b.disabled?' (disabled)':''))}));
  t('p.html no signal: Try again retries the load', back.gets>=1, JSON.stringify(back));
  t('p.html no signal: line and Try again go once the retry works', !back.line&&!back.retry&&back.prim[0]==='These dates work', JSON.stringify(back));
  await pNo.close();

  /* ══ HEADER FITS (P1-3): nothing in the header runs past the screen edge,
     for every demo house as builder, and for crew and homeowner, at 320/375/390 ══ */
  for(const w of [320,375,390]){
    await page.setViewport({width:w,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
    const over=await page.evaluate(async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      const W=document.documentElement.clientWidth,bad=[];
      /* 2.568.0: text clipped inside an ancestor that itself fits the screen (overflow hidden + ellipsis, like the town and weather line) cannot run past the edge, so it is not counted. A long live weather label used to fail this on main. */
      const clippedIn=el=>{for(let a=el.parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(s.overflowX!=='visible'){const q=a.getBoundingClientRect();if(q.left>=-0.5&&q.right<=W+0.5)return true;}}return false;};
      const scan=tag=>{document.querySelectorAll('header *, .subview.show .sv-head *, .overview.show .ov-head *').forEach(el=>{
        if(el.closest('svg')&&el.tagName.toLowerCase()!=='svg')return;
        const r=el.getBoundingClientRect();if(!r.width||!r.height)return;
        if((r.right>W+0.5||r.left<-0.5)&&!clippedIn(el))bad.push(tag+' '+(el.id||String(el.className&&el.className.baseVal!==undefined?el.className.baseVal:el.className)||el.tagName)+' +'+Math.round(r.right-W));});};
      try{demoRole('builder');}catch(e){}
      for(const p of state.projects.map(x=>x.id)){try{demoRole('builder');openSiteFromOverview(p);}catch(e){}await wait(120);scan('builder '+p);}
      try{demoRole('builder');state.activeId='p2';demoRole('subs');}catch(e){}await wait(200);scan('crew list');
      try{subSel='p2';renderSubView();}catch(e){}await wait(150);scan('crew house');
      try{demoRole('client');}catch(e){}await wait(200);scan('homeowner');
      try{demoRole('builder');}catch(e){}
      return bad;
    });
    t('header fits at '+w+'px for every house and role', over.length===0, over.slice(0,4).join(', '));
  }
  await page.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const lg390=await noLegacyHouseBar(page);
  t('M1 phone 390px: the old four-tab bar is what the probe sees on the old view (so it can fail)',lg390.control===true,JSON.stringify(lg390.control));
  t('M1 phone 390px: a builder opening a house from Open items, Next site, Idle houses, a notification, a deep link or a new house never gets the four-tab bar',lg390.bad.length===0,lg390.bad.join(', '));
  t('M1 phone 390px: each of those opens the house sheet or a house page',lg390.opened.length===0&&lg390.ran.length===7,lg390.opened.join(', '));

  /* ══ ACCESSIBILITY (axe-core): no critical violations allowed ══ */
  await page.evaluate(()=>{try{demoRole('builder');showOverview();}catch(e){}});
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
  const axeOut=await page.evaluate(async()=>{const r=await axe.run(document,{resultTypes:['violations']});
    return r.violations.map(v=>({id:v.id,impact:v.impact,n:v.nodes.length}));});
  const critical=axeOut.filter(v=>v.impact==='critical');
  t('axe: zero critical accessibility violations', critical.length===0, JSON.stringify(critical));
  const serious=axeOut.filter(v=>v.impact==='serious');
  if(serious.length)console.log('  axe note (non-blocking serious): '+serious.map(v=>v.id+'x'+v.n).join(', '));

  /* ══ APP · DESKTOP ══ */
  const desk=await prepPage(browser,{mobile:false});
  await desk.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));
  await desk.evaluate(()=>{try{demoIntroExplore();}catch(e){}demoRole('builder');state.activeId='p2';openSiteFromOverview('p2');openBudget();});
  await new Promise(r=>setTimeout(r,300));
  t('desktop budget renders the wide table', await desk.evaluate(()=>isWideBudget()===true&&document.getElementById('budgetBody').innerHTML.includes('bgt-table')));
  await shot(desk,'10-desktop-budget');
  await desk.evaluate(()=>openJobCost());
  await new Promise(r=>setTimeout(r,300));
  const jcDesk=await jcRead(desk);
  t('Cost report on a desktop: still three figures across (the two-across layout is for phones only)',!!jcDesk&&jcDesk.rows==='3,2'&&jcDesk.fits,JSON.stringify(jcDesk));
  await desk.evaluate(()=>closeJobCost());
  await desk.setViewport({width:1440,height:900,deviceScaleFactor:1});
  const lg1440=await noLegacyHouseBar(desk);
  t('M1 desktop 1440px: the left sidebar is what the probe sees on the old view (so it can fail)',lg1440.control===true,JSON.stringify(lg1440.control));
  t('M1 desktop 1440px: a builder opening a house from Open items, Next site, Idle houses, a notification, a deep link or a new house never gets the left sidebar',lg1440.bad.length===0,lg1440.bad.join(', '));
  t('M1 desktop 1440px: each of those opens the house sheet or a house page',lg1440.opened.length===0&&lg1440.ran.length===7,lg1440.opened.join(', '));
  await desk.setViewport({width:1280,height:900});

  /* ══ P1-1 (#493): on a computer a homeowner or crew sees one column. Nothing outside it is the builder's page. A grid of
     points beside the column is hit-tested; only the page background and the Example bar may answer. The builder run first
     proves the probe can see the builder's page. ══ */
  for(const w of [900,1280]){
    await desk.setViewport({width:w,height:900});
    const probe=(role,view)=>desk.evaluate(async(role,view)=>{
      demoRole(role);await new Promise(r=>setTimeout(r,400));
      const col=view&&document.getElementById(view).getBoundingClientRect();
      const bad=[];let n=0;
      for(let x=4;x<innerWidth;x+=24)for(let y=4;y<innerHeight;y+=24){
        if(col&&x>=col.left&&x<col.right)continue;
        n++;const h=document.elementFromPoint(x,y);
        if(h&&h.closest('.device > header,.device > main,.device > nav'))bad.push((h.id||h.className||h.tagName)+' @'+x+','+y);
      }
      return {n,bad:bad.length,first:bad[0]||'',open:!!col&&col.width>0};
    },role,view);
    for(const [who,role,view] of [['homeowner','client','clientview'],['crew','subs','subview']]){
      await desk.evaluate(()=>{demoRole('builder');openSiteFromOverview('p1');});
      const r=await probe(role,view);
      t('P1-1 '+w+'px: beside the '+who+' column nothing of the builder page can be tapped',r.open&&r.n>0&&r.bad===0,JSON.stringify(r));
    }
  }
  await desk.evaluate(()=>{demoRole('builder');openSiteFromOverview('p1');});
  const seen=await desk.evaluate(()=>[[innerWidth/2,200],[innerWidth-200,300]].some(([x,y])=>{const h=document.elementFromPoint(x,y);return !!(h&&h.closest('.device > header,.device > main,.device > nav'));}));
  t('P1-1 the probe does see the builder house page for the builder (so it can fail)',seen);
  await desk.setViewport({width:1280,height:900});

  /* ══ TOUR TARGETS (Visual Wave 1, S7 part 1): every tour beat points at something that is really shown, in its role,
     on a phone and on a desktop. See qa-tourtargets.js. ══ */
  for(const [label,mobile] of [['phone',true],['desktop',false]]){
    const tp=await prepPage(browser,{mobile});
    await tp.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
    await new Promise(r=>setTimeout(r,1600));
    await tp.evaluate(()=>{try{demoIntroExplore();}catch(e){}});
    const tr=await tourTargetCheck(tp);
    tr.results.forEach(x=>t(x.name+' ('+label+')',x.ok,x.detail));
    await tp.close();
  }

  tally('main');
  }

  /* The second half: the tap crawler and the random taps. */
  if(want('crawl')){
  /* ══ TAP CRAWLER (P2-1): every visible tappable on the main screens and in
     opened sheets - including a sheet opened over another sheet - must own the
     point at its center (document.elementFromPoint is the button or inside it).
     Grown from tappable() above. Toasts are transient and ignored. ══ */
  const crawlPage=await prepPage(browser);
  await crawlPage.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1600));
  await crawlPage.evaluate(()=>{try{demoIntroExplore();}catch(e){}});
  const CRAWL=[
    /* [label, setup run in the page, root the user expects on top] */
    ['overview (builder)',"demoRole('builder');showOverview();",'#overview'],
    ['house sheet',"demoRole('builder');showOverview();nyOpenHouse('p2');",'#houseScrim'],
    ['house > switch house sheet (sheet over sheet)',"demoRole('builder');showOverview();nyOpenHouse('p2');openSwitcher();",'#switchScrim'],
    ['house > field note (sheet over sheet)',"demoRole('builder');showOverview();nyOpenHouse('p2');openFieldNote();",'#sheet'],
    ['house desk: crews',"demoRole('builder');showOverview();nyOpenHouse('p2');houseGoDesk('crews');",'body'],
    ['house desk: docs',"demoRole('builder');showOverview();nyOpenHouse('p2');houseGoDesk('docs');",'body'],
    ['person sheet',"demoRole('builder');showOverview();nyOpenHouse('p2');houseGoDesk('crews');openSubDetail(P().subs[0].id);",'#subDetailScrim'],
    ['packet sheet',"demoRole('builder');showOverview();state.activeId='p2';openPacket(P().subs[0].id);",'#infoScrim'],
    ['settings sheet',"demoRole('builder');showOverview();openSettings();",'#settingsScrim'],
    ['settings > idle crews',"demoRole('builder');showOverview();openSettings();openIdle();",'#idleScrim'],
    ['settings > privacy and legal (same layer, earlier in the page)',"demoRole('builder');showOverview();openSettings();openLegal();",'#legalScrim'],
    ['house > packet (sheet over a sheet-2)',"demoRole('builder');showOverview();nyOpenHouse('p2');openPacket(P().subs[0].id);",'#infoScrim'],
    ['money sheet',"demoRole('builder');showOverview();openSiteFromOverview('p8');openBudget();",'#budgetScrim'],
    ['money > More (sheet over sheet)',"demoRole('builder');showOverview();openSiteFromOverview('p8');openBudget();moneyMore();",'#choiceScrim'],
    ['calendar',"demoRole('builder');showOverview();calMonth=null;calSiteFilter='all';openCal();",'#calview'],
    ['calendar > day',"demoRole('builder');showOverview();calSiteFilter='all';openCal();openDay(Date.now());",'#dayScrim'],
    ['calendar > schedule a crew',"demoRole('builder');showOverview();calSiteFilter='all';openCal();openBk(null,Date.now());",'#bkScrim'],
    ['crew view',"demoRole('builder');state.activeId='p2';demoRole('subs');",'#subview'],
    ['homeowner view',"demoRole('builder');state.activeId='p9';demoRole('client');",'#clientview']
  ];
  const RESET="try{[...document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show,#sheet.show')].forEach(el=>el.classList.remove('show'));}catch(e){}"
    +"try{closeCal();}catch(e){}try{exitHouseDesk();}catch(e){}try{closeHouse();}catch(e){}try{demoRole('builder');showOverview();}catch(e){}window.scrollTo(0,0);";
  let crawled=0;const covered=[];
  for(const [label,setup,root] of CRAWL){
    await crawlPage.evaluate(RESET);
    await new Promise(r=>setTimeout(r,150));
    const err=await crawlPage.evaluate(code=>{try{(0,eval)(code);return '';}catch(e){return String(e&&e.message||e);}},setup);
    await new Promise(r=>setTimeout(r,350));
    /* let slide-ins finish first: slow CI runners caught #deskBack mid-transition */
    await crawlPage.evaluate(()=>Promise.race([Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))),new Promise(r=>setTimeout(r,1500))]));
    const out=await crawlPage.evaluate((rootSel)=>{
      document.querySelectorAll('.toast.show').forEach(el=>el.classList.remove('show'));
      const root=rootSel==='body'?document.body:document.querySelector(rootSel);
      if(!root)return {n:0,bad:['root '+rootSel+' missing']};
      const SHEETS='.sheet-scrim,.pmodal-scrim,#sheet';
      const name=el=>(el.id?('#'+el.id):'')+(typeof el.className==='string'&&el.className?('.'+el.className.trim().split(/\s+/).join('.')):'')||el.tagName.toLowerCase();
      const words=el=>((el.innerText||el.getAttribute('aria-label')||el.title||'').replace(/\s+/g,' ').trim()).slice(0,40);
      const W=innerWidth,H=innerHeight;
      const cands=[...root.querySelectorAll('button,a[href],[role="button"],[onclick]')].filter(el=>{
        if(el.disabled||el.closest('[aria-hidden="true"],[inert]'))return false;
        if(el.matches(SHEETS))return false;                       /* a scrim's own tap-to-close */
        if(rootSel==='body'&&el.parentElement&&el.parentElement.closest(SHEETS))return false;  /* screens: closed/other sheets */
        if(el.closest('.toast,#toast'))return false;
        const cs=getComputedStyle(el);
        if(cs.pointerEvents==='none'||cs.visibility==='hidden')return false;
        const r=el.getBoundingClientRect();return r.width>=2&&r.height>=2;
      });
      let n=0;const bad=[];
      /* the part of el a thumb can reach: its box clipped by every scrolling/clipping ancestor and the screen */
      const reach=el=>{const r=el.getBoundingClientRect();let L=Math.max(r.left,0),T=Math.max(r.top,0),R=Math.min(r.right,W),B=Math.min(r.bottom,H);
        for(let a=el.parentElement;a&&a!==document.documentElement;a=a.parentElement){const o=getComputedStyle(a);
          if(o.overflowX!=='visible'||o.overflowY!=='visible'){const q=a.getBoundingClientRect();L=Math.max(L,q.left);T=Math.max(T,q.top);R=Math.min(R,q.right);B=Math.min(B,q.bottom);}}
        return (R-L>=1&&B-T>=1)?{x:(L+R)/2,y:(T+B)/2}:null;};
      for(const el of cands){
        el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const pt=reach(el);
        if(!pt)continue;                                         /* clipped out by design (carousel, collapsed) */
        const x=pt.x,y=pt.y;
        const hit=document.elementFromPoint(x,y);
        if(hit&&hit.closest('.toast,#toast'))continue;          /* transient toast: ignore */
        n++;
        if(!hit||(hit!==el&&!el.contains(hit)))bad.push(name(el)+' "'+words(el)+'" covered by '+(hit?name(hit):'nothing'));
      }
      return {n,bad};
    },root);
    crawled+=out.n;
    t('tap crawler: '+label+' ('+out.n+' tappables)',!err&&out.n>0&&out.bad.length===0,err||out.bad.slice(0,3).join(' | '));
    out.bad.forEach(b=>covered.push(label+': '+b));
  }
  console.log('  tap crawler: '+crawled+' tappables across '+CRAWL.length+' screens/sheets, '+covered.length+' covered');
  if(covered.length)covered.slice(0,40).forEach(c=>console.log('    covered - '+c));
  await crawlPage.close();

  /* ══ MONKEY: 12s of random taps in the demo must not throw ══ */
  const monkey=await prepPage(browser);
  const errsBefore=failures.length;
  await monkey.goto('http://localhost:'+PORT+'/index.html?demo=1',{waitUntil:'load'});
  await new Promise(r=>setTimeout(r,1500));
  await monkey.evaluate(()=>{try{demoIntroExplore();}catch(e){}});
  let seed=42;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  const t0=Date.now();
  while(Date.now()-t0<12000){
    const x=20+rnd()*350,y=60+rnd()*760;
    try{await monkey.mouse.click(x,y);}catch(e){}
    if(rnd()<0.15){try{await monkey.evaluate(()=>{const b=document.querySelector('.exc-exit');});}catch(e){}}
    await new Promise(r=>setTimeout(r,60));
  }
  t('monkey sweep: 12s of random taps, no page errors', failures.length===errsBefore);
  tally('crawl');
  }

  /* ══ SITE ══ */
  if(siteSrv&&want('main')){
    const site=await prepPage(browser);
    await site.goto('http://localhost:'+SITE_PORT+'/index.html',{waitUntil:'load'});
    await new Promise(r=>setTimeout(r,5200));
    t('hero house finishes drawing on its own', await site.evaluate(()=>{
      const read=document.getElementById('stageRead');
      const lns=[...document.querySelectorAll('#house .ln')];
      return read&&read.textContent==='Finished'&&lns.every(p=>p.style.strokeDasharray==='none'||p.style.strokeDashoffset==='0'||p.style.strokeDashoffset===0);
    }));
    await shot(site,'20-site-hero-finished');
    const sa=await prepPage(browser,{standalone:true});
    await sa.goto('http://localhost:'+SITE_PORT+'/index.html',{waitUntil:'load'});
    await new Promise(r=>setTimeout(r,400));
    t('standalone launch of the site redirects to /app/', sa.url().indexOf('/app/')>=0, sa.url());
    tally('main');
  }

  await browser.close();appSrv.close();if(siteSrv)siteSrv.close();
  const v=fs.readFileSync(path.join(__dirname,'plumb.js'),'utf8').match(/PLUMB_VERSION='([\d.]+)/)[1];
  const total=passes.length+failures.length;
  if(process.env.QA_COUNTS)fs.writeFileSync(process.env.QA_COUNTS,JSON.stringify({keys:KEYS,counts,failures}));
  KEYS.filter(k=>k in counts).forEach(k=>console.log('qa half '+k+': '+counts[k]+' checks'));
  console.log('qa [plumb.html '+v+']: '+total+' checks, '+fs.readdirSync(SHOTS).filter(f=>!f.includes('DIFF')).length+' screenshots'+(blessed?(', '+blessed+' baseline(s) blessed'):''));
  if(failures.length){console.log('FAIL ('+failures.length+'):');failures.forEach(f=>console.log('  x '+f));process.exit(1);}
  console.log('PASS: layout, stacking, fonts, pixels and flows hold in real Chrome.');
  process.exit(0);
})().catch(e=>{console.log('FAIL: harness error - '+e.message+'\n'+e.stack.split('\n').slice(0,3).join('\n'));process.exit(1);});
