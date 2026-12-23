/* qa-iphone.js — the iPhone layout check: scroll, sheets and the two screen edges, on the main screens of all three roles.
 *
 * WHY (Peter, 12/9/2026): scroll, sheet and status-bar bugs were about half of the recent redos, and one scroll fix took three tries on
 * Peter's own phone. Each of those was a layout fact a real engine can answer. This check asks it on every push, before a phone does.
 *
 * WHAT IT RUNS ON: Playwright WebKit (the engine inside every iPhone) at 390x844 with phone settings (touch, mobile), as the INSTALLED app:
 *   - the notch: the page, plumb.css and plumb.js are served with env(safe-area-inset-top/bottom) replaced by 59px / 34px (an iPhone 15 Pro: Dynamic Island and home
 *     indicator). WebKit on Linux has no safe areas of its own, so the SERVED copy is rewritten; the file on disk is never touched.
 *   - installed: (display-mode: standalone) is rewritten to an always-true query. The app keeps --top-soft at 0px there (no dead band
 *     under the status bar), exactly as on Peter's phone.
 *   - the real layout: the Example bar (body.on-excursion) is removed after the demo opens, so each screen lays out as it does for a signed-in
 *     builder, crew member or homeowner. The Example bar pushes headers down and would hide every top-edge bug. Demo data, real layout.
 * It cannot reproduce iOS compositing (the soft fade itself, momentum, the keyboard, share sheets): those stay on-device QA. What it does prove
 * is each geometric rule the past fixes put in place, so reverting one of them fails here (RESULTS-IPHONE-LAYOUT-CHECK.md has the proof).
 *
 * RULES, for every screen, and for every sheet while open:
 *   bottom   scroll every scroller to its end: the last thing in it is on screen, above the home indicator, and nothing covers it (hit test)
 *   page     the page itself never scrolls behind the app (the screens own their scrolling)
 *   top      at rest, nothing a thumb can hit and no title starts above --top-edge (status bar + soft edge); at ANY scroll position nothing
 *            tappable can be hit inside the status bar (the opaque strip #topInset keeps the clock clear)
 *   home     nothing a thumb can hit sits in the home-indicator band
 * and for every sheet:
 *   opens     the sheet opens at all (a renamed opener is a failure, never a skip)
 *   panel     its panel stays below --top-edge and inside the screen
 *   edges     (M3) nothing paints past its sheet panel, and no card inside it cuts off the end of a figure or a control
 *   closes    a real touch tap on its Done / Cancel button closes it
 *   lock      (2.537.0, 2.538.0, 2.539.0) a swipe that starts on anything that cannot scroll (the dim area, the title, the foot) is cancelled, so
 *             the page behind never moves or latches; a swipe that starts inside something that scrolls is left to Safari (the bounce);
 *             every scroller keeps overscroll-behavior:contain. Same probe on the pages the guard also owns (crew, homeowner, calendar, house pages).
 *   position  the page spot behind a sheet is put back when it closes (2.537.0)
 * and for zoom (C7, 2.608.0):
 *   viewport  pinch zoom is on (no user-scalable=no, no maximum-scale under 5)
 *   2 taps    the page has touch-action manipulation, so a quick second tap on a button never zooms (pinch still does)
 *   16px      every text box (input, select, textarea) is 16px or more, on every screen and sheet above and anywhere in the page for each
 *             role: iPhone zooms the page into a smaller box when it is tapped, the reason zoom was once turned off for everyone
 *   pinch     a two-finger move is never cancelled by the scroll guard, on the guarded pages and every sheet
 * A later screen or sheet is added to SCREENS / SHEETS, never skipped.
 *
 * The lane is WebKit only (isMobile is not a Firefox option). Used by qa-smoke.js (the engines job):
 *   const page=await iphonePage(browser,PORT); const r=await iphoneLayoutCheck(page);   r.results = [{name, ok, detail}]
 * Alone, locally:  node qa-iphone.js   (needs `playwright` and its WebKit; serves this folder itself, or the folder in QA_IPHONE_DIR)  */
const fs=require('fs');
const path=require('path');
const {servedFile,contentType}=require('./appfile.js');

const VIEW={width:390,height:844};
const SAFE={top:59,bottom:34};   /* iPhone 15 Pro, portrait, installed app */
const SOFT_MIN=0;                /* extra clearance below the status bar: none, the area under it is sharp (Dec 22 shots) */

/* the page, its styles and its code as the installed app on a notched iPhone (served copies only). The insets live in plumb.css, so it is served
   through notch() too; if it holds none, every notch check below would pass on a phone with no notch, so stop instead.
   plumb.js asks (display-mode: standalone) itself, so it goes through notch() as well, with the same stop. */
function notch(html){
  return html
    .replace(/env\(\s*safe-area-inset-(top|bottom|left|right)\s*(?:,[^)]*)?\)/g,(m,s)=>s==='top'?SAFE.top+'px':s==='bottom'?SAFE.bottom+'px':'0px')
    .replace(/display-mode:\s*standalone/g,'min-width:0px');
}
async function iphonePage(browser,port,dir){
  const root=dir||__dirname;
  const {devices}=require('playwright');
  const ctx=await browser.newContext({...devices['iPhone 14'],viewport:VIEW,screen:VIEW,deviceScaleFactor:2});
  await ctx.route(u=>/^\/(index\.html)?$/.test(u.pathname),route=>
    route.fulfill({status:200,contentType:'text/html',body:notch(fs.readFileSync(servedFile(root,'index.html'),'utf8'))}));
  const styles=fs.readFileSync(path.join(root,'plumb.css'),'utf8');
  if(!/env\(\s*safe-area-inset-top/.test(styles))throw new Error('plumb.css has no safe-area-inset-top, so the notch cannot be put on this page');
  await ctx.route(u=>/^\/plumb\.css$/.test(u.pathname),route=>route.fulfill({status:200,contentType:'text/css',body:notch(styles)}));
  const code=fs.readFileSync(path.join(root,'plumb.js'),'utf8');
  if(!/display-mode:\s*standalone/.test(code))throw new Error('plumb.js never asks for display-mode: standalone, so this page would not run as the installed app');
  await ctx.route(u=>/^\/plumb\.js$/.test(u.pathname),route=>route.fulfill({status:200,contentType:'text/javascript',body:notch(code)}));
  const page=await ctx.newPage();
  await page.goto('http://localhost:'+port+'/index.html?demo=1',{waitUntil:'load'});
  await page.waitForTimeout(2000);
  await page.evaluate("demoIntroExplore();document.body.classList.remove('on-excursion');true");
  return page;
}

/* ───────── what is checked ───────── */
const AS_CREW="state.activeId='p2';demoRole('subs');";
const AS_HOME="state.activeId='p9';demoRole('client');";
const AS_BUILDER="demoRole('builder');showOverview();";
/* root: the element that owns the screen. lock: the shared scroll guard (SheetLock) claims this page, so its swipes are probed too. */
const SCREENS=[
  {name:'builder: the book',root:'#overview',setup:AS_BUILDER},
  {name:'builder: house, daily log',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('log');"},
  {name:'builder: house, selections',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('selections');"},
  {name:'builder: house, open items',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('items');"},
  {name:'builder: house, crews',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('crews');"},
  {name:'builder: house, progress',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('progress');"},
  {name:'builder: house, permits',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('permits');"},
  {name:'builder: house, documents',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('docs');"},
  {name:'builder: house, photos',root:'body',lock:true,setup:AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('photos');"},
  {name:'builder: calendar',root:'#calview',lock:true,setup:AS_BUILDER+"calMonth=null;calSiteFilter='all';openCal();"},
  {name:'crew: To-Do',root:'#subview',lock:true,setup:AS_CREW+"subGo('todo');"},
  {name:'crew: Selections',root:'#subview',lock:true,setup:AS_CREW+"subGo('selections');"},
  {name:'homeowner: Home',root:'#clientview',lock:true,setup:AS_HOME+"clientGo('home');"},
  {name:'homeowner: Updates',root:'#clientview',lock:true,setup:AS_HOME+"clientGo('progress');"},
  {name:'homeowner: Selections',root:'#clientview',lock:true,setup:AS_HOME+"clientGo('specs');"},
  {name:'homeowner: Docs',root:'#clientview',lock:true,setup:AS_HOME+"clientGo('docs');"}
];
/* [name, setup that opens it]. The sheet is whatever is on top afterwards. */
const SHEETS=[
  ['builder: house sheet',AS_BUILDER+"nyOpenHouse('p2');"],
  ['builder: house > switch house',AS_BUILDER+"nyOpenHouse('p2');openSwitcher();"],
  ['builder: house > field note',AS_BUILDER+"nyOpenHouse('p2');openFieldNote();"],
  ['builder: settings',AS_BUILDER+"openSettings();"],
  ['builder: settings > idle crews',AS_BUILDER+"openSettings();openIdle();"],
  ['builder: settings > privacy and legal',AS_BUILDER+"openSettings();openLegal();"],
  ['builder: company',AS_BUILDER+"openCompany();"],
  ['builder: money',AS_BUILDER+"openSiteFromOverview('p8');openBudget();"],
  ['builder: money > More',AS_BUILDER+"openSiteFromOverview('p8');openBudget();moneyMore();"],
  ['builder: money > job cost',AS_BUILDER+"openSiteFromOverview('p8');openBudget();openJobCost();"],
  ['builder: invoices',AS_BUILDER+"openSiteFromOverview('p2');openInvoices();"],
  ['builder: an invoice',AS_BUILDER+"Data.setActive('p2');openInvoiceDetail('p2','inv_p2_1','builder');"],
  ['builder: a selection',AS_BUILDER+"openSiteFromOverview('p1');openEditSel(3);"],
  ['builder: a person',AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('crews');openSubDetail(P().subs[0].id);"],
  ['builder: crew packet',AS_BUILDER+"state.activeId='p2';openPacket(P().subs[0].id);"],
  ['builder: calendar > day',AS_BUILDER+"calSiteFilter='all';openCal();openDay(Date.now());"],
  ['builder: calendar > schedule a crew',AS_BUILDER+"calSiteFilter='all';openCal();openBk(null,Date.now());"],
  ['builder: open items',AS_BUILDER+"openOpenItems();"],
  ['crew: settings',AS_CREW+"openSettings();"],
  ['crew: build brief',AS_CREW+"openBuildBrief('p2');"],
  ['crew: field note',AS_CREW+"subCapture('p2');"],
  ['homeowner: settings',AS_HOME+"openSettings();"],
  ['homeowner: build brief',AS_HOME+"openBuildBrief('p9');"],
  ['homeowner: raise a concern',AS_HOME+"openConcern();"],
  ['homeowner: share an idea',AS_HOME+"openIdea();"],
  ['homeowner: approve a selection',AS_HOME+"clientGo('specs');clientSignoff(10);"]
];

/* ───────── the page side ─────────
 * One self-contained function, evaluated once per page; it returns the measuring kit. Nothing here touches app state except reset()/run(). */
function lcKit(P){
  const W=innerWidth,H=innerHeight;
  const topEdge=P.safeTop+P.softMin,botEdge=H-P.safeBottom;
  const INTER='button,a[href],input:not([type=hidden]),select,textarea,[role="button"],[onclick],summary,[tabindex]:not([tabindex="-1"])';
  const SHEETS='.sheet-scrim,.pmodal-scrim,#sheet';
  const name=el=>(el.id?('#'+el.id):'')+(typeof el.className==='string'&&el.className?('.'+el.className.trim().split(/\s+/).slice(0,2).join('.')):'')||el.tagName.toLowerCase();
  const words=el=>((el.innerText||el.getAttribute('aria-label')||el.title||el.value||'').replace(/\s+/g,' ').trim()).slice(0,28);
  const label=el=>name(el)+(words(el)?(' "'+words(el)+'"'):'');
  const shown=el=>{for(let a=el;a&&a.nodeType===1;a=a.parentElement){const cs=getComputedStyle(a);if(cs.display==='none'||cs.visibility==='hidden'||+cs.opacity===0)return false;}return true;};
  /* the part of el on the screen: its box clipped by every scrolling or clipping ancestor */
  const vis=el=>{
    const r=el.getBoundingClientRect();let L=Math.max(r.left,0),T=Math.max(r.top,0),R=Math.min(r.right,W),B=Math.min(r.bottom,H);
    for(let a=el.parentElement;a&&a!==document.documentElement;a=a.parentElement){
      const o=getComputedStyle(a);
      if(o.overflowX!=='visible'||o.overflowY!=='visible'){const q=a.getBoundingClientRect();L=Math.max(L,q.left);T=Math.max(T,q.top);R=Math.min(R,q.right);B=Math.min(B,q.bottom);}}
    return (R-L>=1&&B-T>=1)?{l:L,t:T,r:R,b:B}:null;};
  const hitIs=(el,x,y)=>{const h=document.elementFromPoint(x,y);return !!h&&(h===el||el.contains(h));};
  const canScroll=el=>{const cs=getComputedStyle(el);return /(auto|scroll)/.test(cs.overflowY)&&el.scrollHeight>el.clientHeight+1;};
  const scrollers=root=>{const all=[...root.querySelectorAll('*')].filter(e=>canScroll(e)&&shown(e)&&vis(e));if(canScroll(root)&&shown(root))all.unshift(root);return all;};
  const setScroll=(els,where)=>els.forEach(e=>{const b=e.style.scrollBehavior;e.style.scrollBehavior='auto';e.scrollTop=where==='end'?e.scrollHeight:0;e.style.scrollBehavior=b;});
  /* what a thumb can hit: visible interactive controls, with the part of each that is on screen */
  const hittable=root=>{const out=[];
    for(const el of root.querySelectorAll(INTER)){
      if(el.disabled||el.matches('.sheet-scrim,.pmodal-scrim,.scrim,[data-lc-skip]'))continue;
      if(el.closest('.toast,#toast,#topInset,[aria-hidden="true"],[inert]'))continue;
      if(!shown(el)||getComputedStyle(el).pointerEvents==='none')continue;
      const v=vis(el);if(v)out.push({el,v});}
    return out;};
  const inBand=(v,t,b)=>v.t<b&&v.b>t;
  const pointIn=(v,t,b)=>{const T=Math.max(v.t,t),B=Math.min(v.b,b);return {x:(v.l+v.r)/2,y:(T+B)/2};};
  /* real content: something with its own words, or a picture or control */
  const isContent=e=>{
    if(!/^(IMG|SVG|CANVAS|INPUT|BUTTON|SELECT|TEXTAREA)$/i.test(e.tagName)&&![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))return false;
    if(e.closest('svg')&&e.tagName.toLowerCase()!=='svg')return false;
    if(!shown(e))return false;
    for(let a=e;a&&a!==document.body;a=a.parentElement){const p=getComputedStyle(a).position;if(p==='fixed'||p==='sticky')return false;}
    const r=e.getBoundingClientRect();return r.width>=2&&r.height>=2;};

  const API={};
  API.reset=function(){
    try{document.querySelectorAll('.toast.show,#toast.show').forEach(e=>e.classList.remove('show'));}catch(e){}
    try{[...document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show,#sheet.show,#scrim.show')].forEach(el=>el.classList.remove('show'));}catch(e){}
    try{closeCal();}catch(e){}try{exitHouseDesk();}catch(e){}try{closeHouse();}catch(e){}
    try{document.querySelectorAll('.subview.show').forEach(x=>x.classList.remove('show'));}catch(e){}
    try{demoRole('builder');showOverview();}catch(e){}
    document.body.classList.remove('on-excursion');window.scrollTo(0,0);return true;};
  API.run=function(code){try{(0,eval)(code);return '';}catch(e){return String(e&&e.message||e);}};
  API.topSheet=function(){
    document.querySelectorAll('[data-lc-top]').forEach(e=>e.removeAttribute('data-lc-top'));
    const all=[...document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show,#sheet.show')];if(!all.length)return null;
    const z=e=>{const s=getComputedStyle(e).zIndex;return /^-?\d+$/.test(s)?+s:0;};
    all.sort((a,b)=>z(a)-z(b));const s=all[all.length-1];s.setAttribute('data-lc-top','1');return s.id||s.className;};
  API.settled=function(){return Promise.race([Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))),new Promise(r=>setTimeout(r,1500))]).then(()=>true);};

  /* the notch is really in the page, or this whole check would be a no-op */
  API.notch=function(){
    const cs=getComputedStyle(document.documentElement);
    const strip=document.getElementById('topInset');
    const ss=strip?getComputedStyle(strip):null;const z=n=>{const v=getComputedStyle(document.documentElement).getPropertyValue('--z-'+n);return +v||0;};
    return {strip:strip?Math.round(strip.getBoundingClientRect().height):-1,soft:parseFloat(cs.getPropertyValue('--top-soft')),inner:[innerWidth,innerHeight],
      stripCss:ss?{position:ss.position,top:ss.top,left:ss.left,width:Math.round(strip.getBoundingClientRect().width),bg:ss.backgroundColor,zIndex:+ss.zIndex||0,taps:ss.pointerEvents}:null,
      z:{inset:z('inset'),nav:z('nav'),sheet:z('sheet')}};};

  /* screen rules: bottom, page, top, home. root is a selector. */
  API.scanScreen=function(rootSel){
    const root=document.querySelector(rootSel);const bad=[];
    if(!root)return {bad:[rootSel+' is missing'],scrollers:0,controls:0};
    const sc=scrollers(root);
    if(rootSel==='body'||rootSel==='#overview'||rootSel==='#calview'||rootSel==='#subview'||rootSel==='#clientview'){
      const d=document.scrollingElement;if(d.scrollHeight>d.clientHeight+1)bad.push('page: the page itself scrolls behind the app ('+d.scrollHeight+' > '+d.clientHeight+')');}
    const edges=state=>{
      for(const {el,v} of hittable(root)){
        if(inBand(v,botEdge,H)){const p=pointIn(v,botEdge,H);if(hitIs(el,p.x,p.y))bad.push('home ('+state+'): '+label(el)+' sits in the home-indicator band (y '+Math.round(v.b)+' > '+botEdge+')');}
        if(inBand(v,0,P.safeTop)){const p=pointIn(v,0,P.safeTop);if(hitIs(el,p.x,p.y))bad.push('top ('+state+'): '+label(el)+' can be tapped under the status bar');}
        else if(state==='at rest'&&inBand(v,P.safeTop,topEdge)){const p=pointIn(v,P.safeTop,topEdge);if(hitIs(el,p.x,p.y))bad.push('top (at rest): '+label(el)+' starts inside the status-bar soft edge (y '+Math.round(v.t)+' < '+topEdge+')');}}
      if(state==='at rest')for(const h of root.querySelectorAll('h1,h2,h3')){
        if(!shown(h)||!(h.innerText||'').trim())continue;const v=vis(h);
        if(v&&v.t<topEdge-0.5&&v.b>P.safeTop)bad.push('top (at rest): the title "'+words(h)+'" starts inside the status-bar soft edge (y '+Math.round(v.t)+' < '+topEdge+')');}};
    setScroll(sc,'start');edges('at rest');
    setScroll(sc,'end');
    for(const s of (sc.length?sc:[root])){
      let last=null,lb=-1e9;
      for(const e of s.querySelectorAll('*')){if(!isContent(e))continue;const b=e.getBoundingClientRect().bottom;if(b>lb){lb=b;last=e;}}
      if(sc.length&&!(s.scrollTop+s.clientHeight>=s.scrollHeight-2))bad.push('bottom: '+label(s)+' would not scroll to its end ('+Math.round(s.scrollTop)+'+'+s.clientHeight+' of '+s.scrollHeight+')');
      if(!last)continue;
      const r=last.getBoundingClientRect();
      if(r.bottom>botEdge+1){bad.push('bottom: the last thing in '+label(s)+' ('+label(last)+') ends at y '+Math.round(r.bottom)+', inside the home-indicator band (below '+botEdge+')');continue;}
      if(r.top<0||r.bottom>H)continue;
      const x=Math.min(Math.max((r.left+r.right)/2,1),W-1),y=Math.min(Math.max(r.bottom-2,r.top+1),H-1);
      const h=document.elementFromPoint(x,y);
      if(h&&h!==last&&!last.contains(h)&&!h.contains(last))bad.push('bottom: the last thing in '+label(s)+' ('+label(last)+') is covered by '+label(h));}
    edges('scrolled to the end');
    setScroll(sc,'start');
    return {bad,scrollers:sc.length,controls:hittable(root).length};};

  /* a touch swipe the way the shared scroll guard sees one; returns whether the page's default was cancelled */
  /* WebKit on Linux has no Touch constructor, so the events are plain cancelable events that carry the same touch list a phone would give
     (the app's own listeners read e.touches[0].clientY). The scroll guard answers the touchmove: cancelled or not. */
  const swipe=(target,x,y)=>{
    const mk=(type,yy)=>{const ev=new Event(type,{bubbles:true,cancelable:true});
      const t=[{identifier:7,target,clientX:x,clientY:yy,pageX:x,pageY:yy,screenX:x,screenY:yy}];
      Object.defineProperty(ev,'touches',{value:type==='touchend'?[]:t});Object.defineProperty(ev,'targetTouches',{value:type==='touchend'?[]:t});Object.defineProperty(ev,'changedTouches',{value:t});return ev;};
    target.dispatchEvent(mk('touchstart',y));const mv=mk('touchmove',y+24);target.dispatchEvent(mv);const prevented=mv.defaultPrevented;target.dispatchEvent(mk('touchend',y+24));return prevented;};
  /* lock rule: expected = cancelled unless the finger is on something that can scroll (inside the same sheet or page) */
  API.lockProbe=function(rootSel,isSheet){
    const root=document.querySelector(rootSel);const bad=[];let n=0;
    if(!root)return {bad:[rootSel+' is missing'],n:0};
    const scr=[...root.querySelectorAll('*')].filter(e=>canScroll(e)&&shown(e));if(canScroll(root))scr.unshift(root);
    const inScroller=el=>{for(let a=el;a&&a!==root.parentNode;a=a.parentElement){if(a.nodeType===1&&canScroll(a))return a;}return null;};
    const targets=[];
    if(isSheet)targets.push({el:root,why:'the dim area'});
    for(const h of root.querySelectorAll('h1,h2,h3,.sheet-head,.ov-head,.sv-head,.sv-title'))if(shown(h)&&vis(h))targets.push({el:h,why:'the title'});
    for(const {el} of hittable(root).slice(0,40)){if(el.type==='range'||el.matches('input,textarea,select'))continue;targets.push({el,why:'a control'});}
    for(const s of scr.slice(0,3)){const v=vis(s);if(v)targets.push({el:s,why:'inside the scroller'});}
    for(const {el,why} of targets){
      const v=vis(el);if(!v)continue;
      const x=(v.l+v.r)/2,y=(v.t+v.b)/2;
      let tgt=el;const hit=document.elementFromPoint(x,y);if(hit&&(el.contains(hit)))tgt=hit;if(!(el.contains(tgt)))continue;
      if(el===root&&isSheet){/* the dim area is the scrim itself, outside its panel */tgt=root;}
      const scrolls=!!inScroller(tgt)&&!(el===root&&isSheet);
      const cancelled=swipe(tgt,x,y);n++;
      if(scrolls&&cancelled)bad.push('lock: a swipe on '+why+' '+label(el)+' is inside a scroller but was cancelled (no bounce)');
      if(!scrolls&&!cancelled)bad.push('lock: a swipe on '+why+' '+label(el)+' is not inside a scroller but was not cancelled (the page behind can move)');}
    for(const s of scr){if(!s.matches(isSheet?'.sheet-body,.pmodal,.ss-sheet,.sheet,.sw-sheet,#sheet':'.sv-body'))continue;   /* the sheet's own scroll containers (2.538.0); a text box or note box inside one is not; and on the pages, the crew and homeowner body (2.539.0) */
      const o=getComputedStyle(s).overscrollBehaviorY;if(o!=='contain')bad.push('lock: '+label(s)+' scrolls but has overscroll-behavior '+o+', not contain (it would hand its scroll to the page)');}
    return {bad:bad.slice(0,6),n};};

  /* C7 (2.610.0): pinch zoom is on. iPhone zooms the whole page into any text box under 16px the moment it is tapped, which is why zoom
     was once turned off for everyone. So: the viewport lets people zoom, and no text box is ever under 16px.
     onlyShown: the boxes a thumb can reach on this screen or sheet now. Without it: every box in the page, open or not (a box in a closed
     sheet still has its size), except a box hidden on purpose (a native select behind a custom picker). */
  const FIELDS='input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=color]):not([type=image]),select,textarea,[contenteditable]:not([contenteditable="false"])';
  API.viewport=function(){const m=document.querySelector('meta[name="viewport"]');return m?m.getAttribute('content')||'':null;};
  /* with zoom on, a quick second tap (a + button, a stepper) would zoom the page. touch-action:manipulation on the page stops double-tap
     zoom and keeps pinch zoom and every swipe */
  API.touchAction=function(){return {html:getComputedStyle(document.documentElement).touchAction,body:getComputedStyle(document.body).touchAction};};
  API.smallFields=function(rootSel,onlyShown){
    const root=rootSel?document.querySelector(rootSel):document;
    if(!root)return {bad:[rootSel+' is missing'],n:0};
    const bad=[];let n=0;
    for(const el of root.querySelectorAll(FIELDS)){
      if(el.disabled)continue;
      const cs=getComputedStyle(el);
      if(onlyShown){if(!shown(el)||!vis(el))continue;}
      else if(cs.display==='none'||cs.visibility==='hidden'||+cs.opacity===0)continue;
      n++;
      const px=parseFloat(cs.fontSize);
      if(!(px>=16-0.01))bad.push(name(el)+(el.placeholder?' "'+el.placeholder.slice(0,24)+'"':el.name?' name='+el.name:'')+' is '+px+'px');}
    return {bad,n};};
  /* a two-finger move is a pinch: the scroll guard must never cancel it, on a sheet or on a guarded page */
  API.pinchProbe=function(rootSel){
    const root=document.querySelector(rootSel);if(!root)return {bad:[rootSel+' is missing'],n:0};
    const bad=[];let n=0;
    const spots=[];for(const h of root.querySelectorAll('h1,h2,h3,.sheet-head,.ov-head,.sv-head,.sv-title'))if(shown(h)&&vis(h))spots.push(h);
    if(!spots.length)spots.push(root);
    for(const el of spots.slice(0,3)){
      const v=vis(el)||{l:W/2,r:W/2,t:H/2,b:H/2};const x=(v.l+v.r)/2,y=(v.t+v.b)/2;
      const mk=(type,d)=>{const ev=new Event(type,{bubbles:true,cancelable:true});
        const t=type==='touchend'?[]:[{identifier:1,target:el,clientX:x-d,clientY:y,pageX:x-d,pageY:y,screenX:x-d,screenY:y},{identifier:2,target:el,clientX:x+d,clientY:y,pageX:x+d,pageY:y,screenX:x+d,screenY:y}];
        Object.defineProperty(ev,'touches',{value:t});Object.defineProperty(ev,'targetTouches',{value:t});Object.defineProperty(ev,'changedTouches',{value:t});return ev;};
      el.dispatchEvent(mk('touchstart',20));const mv=mk('touchmove',60);el.dispatchEvent(mv);el.dispatchEvent(mk('touchend',60));n++;
      if(mv.defaultPrevented)bad.push('a two-finger pinch on '+label(el)+' was cancelled');}
    return {bad,n};};

  /* M2 (2.6xx): text fits its control. A word wider than its chip, button or segment button paints past the border (Damage and Decision
     in a 60px chip). scrollWidth > clientWidth is the engine's own answer; 1px is rounding. */
  API.textFit=function(rootSel){
    const root=document.querySelector(rootSel);if(!root)return {bad:[rootSel+' is missing'],n:0};
    const bad=[];let n=0;
    for(const el of root.querySelectorAll('.chip,.btn,.seg button')){
      if(!shown(el)||!vis(el))continue;
      if(el.clientWidth<1)continue;
      n++;
      if(el.scrollWidth>el.clientWidth+1)bad.push(label(el)+' text is '+el.scrollWidth+'px in a '+el.clientWidth+'px control');}
    return {bad,n};};
  API.calHeader=function(){
    const bs=[...document.querySelectorAll('#calview .cal-nav .btns button')].filter(shown);
    if(!bs.length)return {err:'no calendar header buttons'};
    const sizes=bs.map(b=>{const r=b.getBoundingClientRect();return Math.round(r.width)+'x'+Math.round(r.height);});
    const small=bs.filter(b=>{const r=b.getBoundingClientRect();return r.width<47.5||r.height<47.5;}).map(b=>label(b));
    return {sizes,small};};
  /* S3: the one-time switch tip sits in the flow under the header, so it pushes the page down and covers nothing, and Got it is 48px */
  API.swTipSpot=function(){
    const t=document.getElementById('swTip'),hd=document.querySelector('header'),m=document.querySelector('main');
    if(!t||!hd||!m)return {err:'the tip, the header or the page is missing'};
    if(!shown(t))return {err:'the tip is not showing'};
    const r=t.getBoundingClientRect(),b=t.querySelector('button').getBoundingClientRect();
    return {top:Math.round(r.top),bottom:Math.round(r.bottom),header:Math.round(hd.getBoundingClientRect().bottom),page:Math.round(m.getBoundingClientRect().top),btn:[Math.round(b.width),Math.round(b.height)]};};
  /* S9: below 420px a row's status word sits under the row text, never beside it squeezing the title (the document list, the crew date packet and tappable asides keep their own layout) */
  API.rowStack=function(){
    const bad=[];let n=0;
    for(const row of document.querySelectorAll('.row')){
      if(!shown(row)||!row.offsetHeight)continue;
      const as=[...row.children].find(c=>c.classList.contains('row-aside'));
      const main=[...row.children].find(c=>c.classList.contains('row-main'));
      if(!as||!main||as.hasAttribute('onclick')||as.closest('#docList')||as.closest('#guestScrim')||!shown(as)||!as.getBoundingClientRect().height)continue;
      n++;
      const ar=as.getBoundingClientRect(),mr=main.getBoundingClientRect();
      if(ar.top<mr.bottom-1||mr.width<200)bad.push(label(as)+' "'+(as.textContent||'').trim().slice(0,24)+'" beside the title (title '+Math.round(mr.width)+'px wide)');}
    return {n,bad};};
  /* S13: on a desktop the crew and homeowner screens are one centred column, about 720px wide */
  API.shellColumn=function(sel){
    const el=document.querySelector(sel);
    if(!el)return {err:sel+' is missing'};
    const r=el.getBoundingClientRect();
    return {width:Math.round(r.width),left:Math.round(r.left),right:Math.round(innerWidth-r.right),shell:document.body.classList.contains('shell')};};
  API.isShown=function(sel){const el=document.querySelector(sel);return !!el&&shown(el)&&el.getBoundingClientRect().height>0;};
  API.textSize=function(v){if(v==='n')document.documentElement.removeAttribute('data-ts');else document.documentElement.setAttribute('data-ts',v);return true;};

  /* the open sheet's own geometry */
  API.sheetGeometry=function(sheetSel){
    const sc=document.querySelector(sheetSel);const bad=[];
    if(!sc)return {bad:[sheetSel+' is missing']};
    const kids=[...sc.children].filter(k=>shown(k)&&k.getBoundingClientRect().height>20);
    kids.sort((a,b)=>b.getBoundingClientRect().height-a.getBoundingClientRect().height);
    const panel=sc.id==='sheet'?sc:(kids[0]||sc);const r=panel.getBoundingClientRect();
    if(r.top<topEdge-1)bad.push('panel '+label(panel)+' starts at y '+Math.round(r.top)+', inside the status-bar soft edge (needs y >= '+topEdge+')');
    if(r.bottom>H+1)bad.push('panel '+label(panel)+' runs below the screen (y '+Math.round(r.bottom)+' > '+H+')');
    if(r.left<-1||r.right>W+1)bad.push('panel '+label(panel)+' is wider than the screen ('+Math.round(r.left)+' to '+Math.round(r.right)+')');
    return {bad,panel:label(panel)};};

  /* M3 (2.637.0): nothing paints past its sheet panel, and nothing is cut off by a card inside it. The third Cost report column ran past
     the white card, and the card clips, so the end of "$61,800.00" was gone. Every piece of real content in the open sheet must sit inside
     the panel's left and right edges and inside every box on the way up that clips. A box that scrolls sideways is the one way out
     (a finger can bring the rest into view), and so is a line that ends in an ellipsis on purpose. */
  API.paintsPast=function(sheetSel){
    const sc=document.querySelector(sheetSel);if(!sc)return {bad:[sheetSel+' is missing'],n:0};
    const kids=[...sc.children].filter(k=>shown(k)&&k.getBoundingClientRect().height>20);
    kids.sort((a,b)=>b.getBoundingClientRect().height-a.getBoundingClientRect().height);
    const panel=sc.id==='sheet'?sc:(kids[0]||sc);
    const bad=[];let n=0;
    for(const el of panel.querySelectorAll('*')){
      /* real content, as isContent, but a sheet is itself position:fixed, so that rule would skip every piece of it */
      const texts=[...el.childNodes].filter(c=>c.nodeType===3&&c.textContent.trim());
      if(!/^(IMG|SVG|CANVAS|INPUT|BUTTON|SELECT|TEXTAREA)$/i.test(el.tagName)&&!texts.length)continue;
      if(el.closest('svg')&&el.tagName.toLowerCase()!=='svg')continue;
      if(!shown(el))continue;
      const r=el.getBoundingClientRect();
      if(r.width<2||r.height<2)continue;
      n++;
      /* the words themselves can run past their own box, so measure them too */
      let left=r.left,right=r.right;
      for(const c of texts){const g=document.createRange();g.selectNodeContents(c);
        for(const q of g.getClientRects()){if(q.width<1)continue;left=Math.min(left,q.left);right=Math.max(right,q.right);}}
      for(let a=el;a;a=a.parentElement){
        const o=getComputedStyle(a),body=a.matches('.sheet-body,.info-body');
        if(a!==panel){
          if(o.overflowX==='visible')continue;
          if(o.textOverflow==='ellipsis'||/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))break;
          if(!body&&/^(auto|scroll)$/.test(o.overflowX)){
            /* it scrolls sideways: its content is reachable, so from here up only the scroller itself has to fit */
            const q=a.getBoundingClientRect();left=q.left;right=q.right;continue;}}
        const q=a.getBoundingClientRect(),past=Math.max(right-q.right,q.left-left);
        if(past>1){bad.push(label(el)+' reaches '+Math.round(past)+'px past '+(a===panel?'the panel edge':'the edge of '+label(a)+', which cuts it off'));break;}
        if(a===panel)break;}}
    return {bad,n,panel:label(panel)};};

  /* where to tap to close the open sheet: its Done / Cancel / Close, if a thumb can reach it */
  API.closeSpot=function(sheetSel){
    const sc=document.querySelector(sheetSel);if(!sc)return {err:'missing'};
    const btns=[...sc.querySelectorAll('button,[role="button"],a')].filter(b=>shown(b)&&vis(b)&&/^\s*(done|close|cancel|not now|back|ok|got it|no thanks|keep|never mind|leave|x|×)\b/i.test((b.innerText||b.getAttribute('aria-label')||'').trim()));
    btns.sort((a,b)=>(a.closest('.sheet-head,.leave-bar,.action-bar,.ss-foot,.ld-bar')?0:1)-(b.closest('.sheet-head,.leave-bar,.action-bar,.ss-foot,.ld-bar')?0:1));
    if(!btns.length)return {err:'no Done or Cancel button'};
    const b=btns[0];b.scrollIntoView({block:'nearest'});const v=vis(b);const x=(v.l+v.r)/2,y=(v.t+v.b)/2;
    if(!hitIs(b,x,y)){const h=document.elementFromPoint(x,y);return {err:label(b)+' is covered by '+(h?label(h):'nothing')};}
    return {x,y,label:label(b)};};
  API.isOpen=function(sheetSel){const s=document.querySelector(sheetSel);return !!s&&s.classList.contains('show');};

  /* 2.537.0: the page spot behind a sheet is put back on close. main is the page on the house pages and the book. */
  API.holdSpot=function(){
    const m=document.querySelector('main');if(!m||!canScroll(m))return {skip:true};
    setScroll([m],'start');const b=m.style.scrollBehavior;m.style.scrollBehavior='auto';m.scrollTop=Math.min(120,m.scrollHeight-m.clientHeight);m.style.scrollBehavior=b;
    window.__lcSpot=m.scrollTop;return {spot:m.scrollTop};};
  API.driftSpot=function(){const m=document.querySelector('main');const b=m.style.scrollBehavior;m.style.scrollBehavior='auto';m.scrollTop=0;m.style.scrollBehavior=b;return true;};
  API.spotNow=function(){const m=document.querySelector('main');return {now:m.scrollTop,was:window.__lcSpot};};
  return API;
}

/* ───────── the check ───────── */
async function iphoneLayoutCheck(page){
  const results=[];
  const ok=(name,cond,detail)=>results.push({name:'iPhone · '+name,ok:!!cond,detail:cond?'':(detail===undefined?'':String(detail))});
  const P={safeTop:SAFE.top,safeBottom:SAFE.bottom,softMin:SOFT_MIN};
  await page.evaluate("window.__lc=("+lcKit.toString()+")("+JSON.stringify(P)+");true");
  const K=(fn,...args)=>page.evaluate(([fn,args])=>window.__lc[fn](...args),[fn,args]);
  const settle=async()=>{await page.waitForTimeout(400);await K('settled');};
  const bring=async code=>{await K('reset');await page.waitForTimeout(150);const err=await K('run',code);await settle();return err;};
  const short=a=>a.slice(0,3).join(' | ')+(a.length>3?' (+'+(a.length-3)+' more)':'');

  const n=await K('notch');
  ok('the notch is in place (status strip '+SAFE.top+'px, no soft band, installed, 390x844)',n.strip===SAFE.top&&n.soft===0&&n.inner[0]===VIEW.width&&n.inner[1]===VIEW.height,JSON.stringify(n));

  /* 2.570.0: the opaque Refined Paper strip behind the status bar is really there, as tall as the inset, full width, above page content and below the sheets */
  const sc=n.stripCss||{};
  ok('the status-bar strip (#topInset) is fixed over the clock, full width, opaque paper, above the page and below every sheet',
    sc.position==='fixed'&&sc.top==='0px'&&sc.left==='0px'&&sc.width===VIEW.width&&sc.bg==='rgb(237, 232, 221)'&&sc.taps==='none'&&n.z.inset>0&&n.z.inset<n.z.nav&&n.z.nav<n.z.sheet,JSON.stringify(n.stripCss)+' '+JSON.stringify(n.z));

  /* C7 (2.610.0): people can pinch to zoom, and no text box is small enough for iPhone to zoom into it on a tap */
  const vp=await K('viewport');
  const vpMax=vp&&/maximum-scale\s*=\s*([\d.]+)/i.exec(vp);
  ok('pinch zoom is on: the viewport has no user-scalable=no and no maximum-scale under 5',vp!==null&&!/user-scalable\s*=\s*(no|0)\b/i.test(vp)&&!(vpMax&&+vpMax[1]<5),'viewport is "'+vp+'"');
  const ta=await K('touchAction');
  ok('a quick second tap never zooms the page: the page has touch-action manipulation (pinch zoom and swipes still work)',ta.html==='manipulation',JSON.stringify(ta));
  const zoom={shown:[],nShown:0,where:0,pinch:[],nPinch:0};
  const fields=async(sel,where)=>{const f=await K('smallFields',sel,true);zoom.nShown+=f.n;if(f.n)zoom.where++;f.bad.forEach(b=>zoom.shown.push(where+': '+b));};
  const pinch=async(sel,where)=>{const p=await K('pinchProbe',sel);zoom.nPinch+=p.n;p.bad.forEach(b=>zoom.pinch.push(where+': '+b));};
  const fitBad=[];let fitN=0;
  const fit=async(sel,where)=>{const f=await K('textFit',sel);fitN+=f.n;f.bad.forEach(b=>fitBad.push(where+': '+b));};
  for(const [role,setup] of [['builder',AS_BUILDER],['crew',AS_CREW+"subGo('todo');"],['homeowner',AS_HOME+"clientGo('home');"]]){
    const err=await bring(setup);
    if(err){ok('every text box in the page is 16px or more ('+role+')',false,err);continue;}
    const f=await K('smallFields',null,false);
    ok('every text box in the page is 16px or more, so a tap never zooms the page ('+role+', '+f.n+' boxes)',f.n>0&&f.bad.length===0,f.n>0?short(f.bad):'no text boxes found');
  }

  for(const S of SCREENS){
    const err=await bring(S.setup);
    if(err){ok(S.name+' opens',false,err);continue;}
    await fields(S.root,S.name);if(S.lock)await pinch(S.root,S.name);
    await fit(S.root,S.name);
    const r=await K('scanScreen',S.root);
    ok(S.name+': scrolls to the end, and the top and bottom edges are clear ('+r.scrollers+' scroller'+(r.scrollers===1?'':'s')+', '+r.controls+' controls)',r.controls>0&&r.bad.length===0,r.controls>0?short(r.bad):'no controls found on this screen');
    if(S.lock){const l=await K('lockProbe',S.root,false);ok(S.name+': a swipe off the scroller is cancelled, one inside it is left to Safari ('+l.n+' probed)',l.n>0&&l.bad.length===0,l.n>0?short(l.bad):'nothing probed');}
  }

  for(const [name,setup] of SHEETS){
    const err=await bring(setup);
    const id=err?null:await K('topSheet');
    if(err||!id){ok(name+' (sheet) opens',false,err||'no sheet is showing after the opener ran');continue;}
    const sel='[data-lc-top="1"]';
    await fields(sel,name);await pinch(sel,name);await fit(sel,name);
    const g=await K('sheetGeometry',sel);
    ok(name+' (sheet): the panel stays below the status-bar edge and on the screen',g.bad.length===0,short(g.bad));
    const pp=await K('paintsPast',sel);
    ok(name+' (sheet): nothing paints past its sheet panel ('+pp.n+' pieces)',pp.n>0&&pp.bad.length===0,pp.n>0?short(pp.bad):'no content found in the sheet');
    const r=await K('scanScreen',sel);
    ok(name+' (sheet): scrolls to the end, and the top and bottom edges are clear ('+r.scrollers+' scroller'+(r.scrollers===1?'':'s')+', '+r.controls+' controls)',r.controls>0&&r.bad.length===0,r.controls>0?short(r.bad):'no controls found in the sheet');
    const l=await K('lockProbe',sel,true);
    ok(name+' (sheet): a swipe off the scroller is cancelled, one inside it is left to Safari ('+l.n+' probed)',l.n>0&&l.bad.length===0,l.n>0?short(l.bad):'nothing probed');
    const c=await K('closeSpot',sel);
    if(c.err){ok(name+' (sheet): closes with a tap on Done',false,c.err);}
    else{
      await page.touchscreen.tap(c.x,c.y);await page.waitForTimeout(450);
      ok(name+' (sheet): closes with a tap on '+c.label,!(await K('isOpen',sel)),'still open after the tap');
    }
  }

  ok('every text box shown on the screens and sheets is 16px or more ('+zoom.nShown+' boxes on '+zoom.where+' screens and sheets)',zoom.nShown>0&&zoom.shown.length===0,zoom.nShown>0?short(zoom.shown):'no text boxes found');
  ok('a two-finger pinch is never cancelled on a guarded page or sheet ('+zoom.nPinch+' probed)',zoom.nPinch>0&&zoom.pinch.length===0,short(zoom.pinch));
  ok('text fits its control at 390px: no chip, button or segment button has text wider than itself ('+fitN+' controls)',fitN>0&&fitBad.length===0,fitN>0?short(fitBad):'no controls found');

  /* the same at Large text, on the screens and sheets where the kind chips, the calendar header and the segments live */
  const LARGE=[
    ['builder: field note',AS_BUILDER+"nyOpenHouse('p2');openFieldNote();",true],
    ['crew: field note',AS_CREW+"subCapture('p2');",true],
    ['crew: calendar',AS_CREW+"calMonth=null;openCal();",false],
    ['builder: calendar',AS_BUILDER+"calMonth=null;calSiteFilter='all';openCal();",false]
  ];
  const bigBad=[];let bigN=0;
  await K('textSize','l');
  for(const [name,setup,sheet] of LARGE){
    const err=await bring(setup);
    if(err){bigBad.push(name+': '+err);continue;}
    let sel='#calview';
    if(sheet){const id=await K('topSheet');if(!id){bigBad.push(name+': no sheet is showing');continue;}sel='[data-lc-top="1"]';}
    const f=await K('textFit',sel);bigN+=f.n;f.bad.forEach(b=>bigBad.push(name+': '+b));
  }
  await K('textSize','n');
  ok('text fits its control at Large text: no chip, button or segment button has text wider than itself ('+bigN+' controls)',bigN>0&&bigBad.length===0,bigN>0?short(bigBad):'no controls found');

  /* M4: the crew calendar header is 48px, like the builder calendar: both month arrows and Today */
  {
    const err=await bring(AS_CREW+"calMonth=null;openCal();");
    const m=err?{err}:await K('calHeader');
    ok('the crew calendar month arrows and Today are at least 48px wide and tall ('+(m.sizes?m.sizes.join(', '):'none')+')',!err&&m.sizes&&m.sizes.length===3&&m.small.length===0,err||m.err||('under 48px: '+(m.small||[]).join(', ')));
  }

  /* S3: the switch tip on a house page starts under the header and ends above the page, so the first Daily log card is pushed down, never covered */
  {
    const err=await bring(AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('log');document.getElementById('swTip').classList.add('show');");
    const m=err?{err}:await K('swTipSpot');
    /* #408: the tip shows by itself 700ms after the first house page and fades after 9s, so the screen probes above met it only when that
       timer happened to land on them. Probe it here on purpose: it is outside the header and the page, and a swipe on it is still cancelled. */
    const l=err?{bad:[err],n:0}:await K('lockProbe','#swTip',false);
    await K('run',"swTipHide();");
    ok('the switch tip sits under the header and above the page, covering nothing, with a 48px Got it ('+JSON.stringify(m)+')',!m.err&&m.top>=m.header-1&&m.bottom<=m.page+1&&m.btn[0]>=47.5&&m.btn[1]>=47.5,m.err||'');
    ok('a swipe on the switch tip and its Got it is cancelled, so the house page behind cannot move ('+l.n+' probed)',l.n>0&&l.bad.length===0,l.n>0?short(l.bad):'nothing probed');
  }

  /* S14: See your house is not on the homeowner Home (it is already there), and it is on the other tabs */
  {
    const a=await bring(AS_HOME+"clientGo('home');");const onHome=a?null:await K('isShown','#clHouseBar');
    const b=await bring(AS_HOME+"clientGo('progress');");const onUpdates=b?null:await K('isShown','#clHouseBar');
    ok('See your house is hidden on the homeowner Home and shown on Updates',!a&&!b&&onHome===false&&onUpdates===true,a||b||('Home '+onHome+', Updates '+onUpdates));
  }

  /* S9: below 420px a status word on the right of a row drops under the row text (Calendar day sheet, Next packet card, Money Homeowner rows) */
  for(const [name,setup] of [['builder: the book',AS_BUILDER],['builder: calendar day sheet',AS_BUILDER+"calSiteFilter='all';openCal();openDay(Date.now());"],['crew: To-Do',AS_CREW+"subGo('todo');"],['homeowner: Home',AS_HOME+"clientGo('home');"],['homeowner: Docs',AS_HOME+"clientGo('docs');"]]){
    const err=await bring(setup);
    if(err){ok('a row status word sits under the row text at 390px ('+name+')',false,err);continue;}
    const m=await K('rowStack');
    ok('a row status word sits under the row text at 390px, so the title keeps its width ('+name+', '+m.n+' rows)',m.bad.length===0,short(m.bad));
  }

  /* S13: at 1440px the crew and homeowner screens are one centred column, about 720px wide */
  for(const [name,setup,sel] of [['crew',AS_CREW+"subGo('todo');",'#subview'],['homeowner',AS_HOME+"clientGo('home');",'#clientview']]){
    let m;
    try{
      await page.setViewportSize({width:1440,height:900});
      const err=await bring(setup);
      m=err?{err}:await K('shellColumn',sel);
    }catch(e){m={err:String(e&&e.message||e)};}
    finally{await page.setViewportSize(VIEW);}
    ok('the '+name+' screen is one centred column about 720px wide at 1440px ('+(m.err?m.err:m.width+'px, '+m.left+' left, '+m.right+' right')+')',!m.err&&m.shell&&m.width>=680&&m.width<=722&&Math.abs(m.left-m.right)<=2,m.err||'');
  }

  /* the page spot behind a sheet comes back (2.537.0): the book and a house page */
  for(const [name,setup] of [['the book',AS_BUILDER],['a house page',AS_BUILDER+"nyOpenHouse('p2');houseGoDesk('log');"]]){
    const err=await bring(setup);if(err){ok(name+': page spot behind a sheet',false,err);continue;}
    const h=await K('holdSpot');
    if(h.skip){ok(name+': page spot behind a sheet (page too short to scroll, nothing to hold)',true);continue;}
    await K('run',"openSettings();");await settle();
    await K('driftSpot');
    await K('run',"closeSettings&&closeSettings();document.getElementById('settingsScrim').classList.remove('show');");await settle();
    const s=await K('spotNow');
    ok(name+': the page spot behind a sheet is put back when the sheet closes',s.now===s.was,'was '+s.was+', now '+s.now);
  }
  await K('reset');
  return {results};
}

module.exports={iphoneLayoutCheck,iphonePage,SCREENS,SHEETS,SAFE};

/* alone, locally: node qa-iphone.js */
if(require.main===module){
  const http=require('http');
  const PORT=8132;
  const DIR=process.env.QA_IPHONE_DIR||__dirname;   /* a copy of the app folder, to try a change without touching the real files */
  (async()=>{
    const {webkit}=require('playwright');
    const srv=await new Promise(res=>{const s=http.createServer((req,resp)=>{
      const f=servedFile(DIR,decodeURIComponent(req.url.split('?')[0]).replace(/^\//,''));
      resp.writeHead(200,{'Content-Type':contentType(f)});resp.end(fs.readFileSync(f));});s.listen(PORT,()=>res(s));});
    const browser=await webkit.launch();
    const page=await iphonePage(browser,PORT,DIR);
    const errs=[];page.on('pageerror',e=>errs.push(String(e).slice(0,160)));
    const {results}=await iphoneLayoutCheck(page);
    await browser.close();srv.close();
    const bad=results.filter(r=>!r.ok);
    results.forEach(r=>console.log((r.ok?'  ok ':'  x  ')+r.name+(r.ok?'':'   ['+r.detail+']')));
    errs.forEach(e=>console.log('  x  pageerror: '+e));
    console.log('qa-iphone: '+results.length+' checks, '+(bad.length+errs.length)+' failed');
    process.exit(bad.length||errs.length?1:0);
  })().catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
}
