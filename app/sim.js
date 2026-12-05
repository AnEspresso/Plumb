/* sim.js — SitePlumb full-app functional simulator (Phase 1).
 *
 * Boots the REAL deployed index.html headlessly (jsdom), then plays out real
 * user stories across all three roles, asserting after every step:
 *   (1) visibility — everyone who should see the change, sees it;
 *   (2) isolation  — nobody who shouldn't, does;
 *   (3) agreement  — every derived number matches on every surface.
 * Finishes with an action-order fuzz layer (random sequences of real user
 * actions across role switches; any uncaught exception = FAIL with replayable
 * seed). Part of the deploy ritual: `node sim.js` must exit 0.
 *
 * Companion to subfilter.js (which guards sub display isolation at the
 * predicate level); sim.js drives the full rendered app.
 */
const {JSDOM}=require('jsdom');
const fs=require('fs');
const path=require('path');

const SRC=fs.readFileSync(path.join(__dirname,'index.html'),'utf8')
  .replace('</body>','<script>window.$eval=c=>eval(c);</script></body>');

const failures=[],passes=[];let section='';
function S(name){section=name;}
function t(name,cond,detail){
  const label=section+' · '+name;
  if(cond)passes.push(label);
  else failures.push(label+(detail!==undefined?('  ['+String(detail).slice(0,140)+']'):''));
}

function boot(){
  return new Promise(res=>{
    const dom=new JSDOM(SRC,{runScripts:'dangerously',url:'https://sim.test/',pretendToBeVisual:true,
      beforeParse(w){
        w.indexedDB={open:()=>({})};
        w.matchMedia=q=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
        w.navigator.serviceWorker={register:()=>Promise.resolve({}),getRegistration:()=>Promise.resolve(null),addEventListener(){}};
        w.scrollTo=()=>{};
        w.__thrown=[];
        w.addEventListener('error',e=>{w.__thrown.push(String(e.message||e.error));});
      }});
    setTimeout(()=>res(dom.window),700);
  });
}

(async()=>{
const w=await boot();
const $=c=>w.$eval(c);
/* 2.524.0: a priced approval and taking an OK back now ask first. simSignoff taps the button and, when the
   confirm opens, taps its OK, so the money stories below still play end to end. The confirm itself is tested in its own section. */
w.$eval("window.simSignoff=function(id){var r=clientSignoff(id);var sc=document.getElementById('confirmScrim');if(sc&&sc.classList.contains('show')){var f=_ocAction;_ocAction=null;_ocCancel=null;sc.classList.remove('show');if(typeof f==='function')return f();}return r;};true");
/* Chip selections persist across sections - reset before asserting on them. */
w.$eval("window._simClearChips=function(){['#areaChips','#recAreaChips'].forEach(function(id){var b=document.querySelector(id);if(!b)return;[].forEach.call(b.querySelectorAll('.chip.on'),function(c){c.classList.remove('on');});if(typeof syncAreaExclusivity==='function')syncAreaExclusivity(b);});}");
const D=w.document;
const el=id=>D.getElementById(id);
const setVal=(id,v)=>{const e=el(id);if(!e)throw new Error('no element #'+id);e.value=v;};
const asBuilder=()=>{$("state.session={role:'builder',name:'You'}");};
const asSub=n=>{$("state.session={role:'subs',name:'"+n+"'}");$("subSel=null");};
const asClient=pid=>{$("state.session={role:'client',site:'"+pid+"'}");};
const clientHTML=(pid,tab)=>{asClient(pid);$("clientTab='"+(tab||'home')+"'");$('renderClient()');return el('clBody').innerHTML;};
const subSiteHTML=(name,pid)=>{asSub(name);$('renderSubView()');$("openSubSite('"+pid+"')");return el('svBody').innerHTML;};
const promptOK=v=>{setVal('promptInput',v);$('confirmPrompt()');};

/* ════ 1 · BOOT & SEED ════ */
S('boot');
t('version string is well formed',/^\d+\.\d+\.\d+ - \S/.test(String($('PLUMB_VERSION'))),String($('PLUMB_VERSION')).slice(0,24));
t('photo queue categorizer present', $("typeof impPhotoFiles")==='function'&&$("typeof _impNext")==='function'&&$("typeof _impAfterSave")==='function');
t('company lookup present', $("typeof webCompanyPick")==='function'&&$("typeof webCompanyChose")==='function');
t('shared photo intake present', $("typeof handlePhotoFile")==='function');
t('tour-audio engine present', $("typeof tourNarrate")==='function'&&$("typeof tourAudioStop")==='function');
// error buffer hygiene: age-out + cap
$("localStorage.setItem('plumb.errors',JSON.stringify([{t:Date.now()-20*86400000,k:'rules',m:'ancient',v:'2.152.0',mode:'real'}].concat(Array.from({length:30},(_,i)=>({t:Date.now()-i*1000,k:'x',m:'fresh'+i,v:'t',mode:'demo'})))))");
t('devErrors ages out 14d+ and caps at 20', (function(){const a=JSON.parse($("JSON.stringify(devErrors())"));return a.length===20&&a.every(x=>x.m!=='ancient');})());
$("trapError('test','newest','sim')");
t('trapError prunes on write too', (function(){const a=JSON.parse($("localStorage.getItem('plumb.errors')"));return a.length<=20&&a[0].m==='newest';})());
$("localStorage.removeItem('plumb.errors')");
t('desktop rail brand present in nav', $("document.querySelector('nav .rail-brand .wordmark').textContent").includes('SitePlumb'));
t('rail foot carries the live sync pill', $("document.querySelector('nav .rail-foot .syncpill').textContent").includes('device'));

/* ════ 1c · UI SYSTEM (2.363 token + inline migration) ════ */
S('ui-system');
t('ui-system style block is in the source', SRC.indexOf('<style id="ui-system">')>=0);
t('ui-system opens after the first style closes', SRC.indexOf('<style id="ui-system">')>SRC.indexOf('</style>'));
t('type tokens live in the system', SRC.indexOf('--t-xs:')>=0&&SRC.indexOf('--t-hero:')>=0&&SRC.indexOf('--t-md:')>=0);
t('space tokens live in the system', SRC.indexOf('--s-1:')>=0&&SRC.indexOf('--s-8:')>=0);
t('radius tokens live in the system', SRC.indexOf('--r-sm:')>=0&&SRC.indexOf('--r-lg:')>=0);
t('hero-host block rule is present', SRC.indexOf('.hero-host')>=0);
t('hide utility is not important', SRC.indexOf('.hide{display:none;}')>=0&&SRC.indexOf('.hide{display:none!important')<0);
t('old CSS has no font-size px', (function(){
  const a=SRC.indexOf('<style>'), b=SRC.indexOf('</style>');
  return a>=0&&b>a&&!/font-size:\s*[\d.]+px/.test(SRC.slice(a,b));
})());
t('old CSS has no font-size rem', (function(){
  const a=SRC.indexOf('<style>'), b=SRC.indexOf('</style>');
  return a>=0&&b>a&&!/font-size:\s*[\d.]+rem/.test(SRC.slice(a,b));
})());
t('CSS z-index is only named tokens', (function(){
  const blocks=[];
  let i=0;
  while(true){
    const a=SRC.indexOf('<style', i);
    if(a<0) break;
    const gt=SRC.indexOf('>', a);
    const b=SRC.indexOf('</style>', gt);
    if(b<0) break;
    blocks.push(SRC.slice(gt+1, b));
    i=b+1;
  }
  const css=blocks.join('\n');
  const vals=[...css.matchAll(/z-index:\s*([^;}]+)/g)].map(m=>m[1].trim().replace(/\s*!important/,'').trim());
  return vals.length>0 && vals.every(v=>/^var\(--z-(nav|sheet|sheet-2|toast|tour)\)$/.test(v));
})());
t('pmodal-scrim also has sheet-scrim', /class="[^"]*\bpmodal-scrim\b[^"]*\bsheet-scrim\b/.test(SRC));
t('sheet-head Done is on overlays', SRC.indexOf('class="sheet-head"')>=0 && SRC.split('class="sheet-head"').length>50);
t('five z tokens are declared', SRC.indexOf('--z-nav:100')>=0&&SRC.indexOf('--z-sheet:200')>=0&&SRC.indexOf('--z-sheet-2:210')>=0&&SRC.indexOf('--z-toast:300')>=0&&SRC.indexOf('--z-tour:400')>=0);

/* ════ 1b · ROLE-AWARE SYNC SCOPING (functions live in app; Sync stays inert here) ════ */
S('sync-scope');
t('builder gets all twelve colls (2.512.0: docs and invs; 2.529.0: draws)', $("syncCollsFor('builder').map(c=>c.sub).join()") === 'items,bk,sel,logs,pmts,mail,costs,draws,inv,selm,docs,invs');
t('sub skips pmts+mail+costs+inv+selm+invs, reads docs', $("syncCollsFor('sub').map(c=>c.sub).join()") === 'items,bk,sel,logs,docs');
t('client skips mail+costs+invs, keeps inv+selm+docs; 2.527.0: reads the schedule copy (bkho), never the bookings', $("syncCollsFor('client').map(c=>c.sub).join()") === 'items,bkho,sel,logs,pmts,inv,selm,docs');
t('unknown role defaults to all', $("syncCollsFor(null).map(c=>c.sub).join()") === 'items,bk,sel,logs,pmts,mail,costs,draws,inv,selm,docs,invs');
/* v2.211: bookings must merge per record, never ride the whole-site meta blob.
   The old behavior let a second device silently wipe bookings it had not seen. */
t('bookings are a synced record collection', $("SYNC_COLLS.some(c=>c.f==='bookings'&&c.sub==='bk')")===true);
/* v2.212: the packet reader must never call Firestore before App Check is
   activated - doing so got the read refused and killed every guest link. */
t('packet init activates App Check before returning a db', (function(){
  const src=$("String(_pkDb)");
  const iApp=src.indexOf('initializeApp'), iChk=src.indexOf('appCheck'), iDb=src.indexOf('firestore()');
  return iApp>=0&&iChk>iApp&&iDb>iChk;})());
t('a failed open offers a retry instead of a dead end', (function(){
  $("window.__pkWaitMs=40");
  $("renderGuestPacket('pk_definitely_missing')");
  return true;})());
t('meta no longer carries bookings', (function(){
  const m=JSON.parse($("JSON.stringify(metaOf(state.projects[1]))"));
  return !('bookings' in m);})());
t('a new booking becomes its own sync op', (function(){
  const ops=JSON.parse($(`(function(){
    const p=state.projects[1];
    const sh={meta:JSON.stringify(metaOf(p)),colls:{}};
    const before=diffSiteOps(sh,p).filter(o=>o.sub==='bk').length;
    addBooking(p,{subName:'Sim Crew',trade:'plumb',start:Date.now(),end:Date.now()+86400000,note:''});
    const after=diffSiteOps(sh,p).filter(o=>o.sub==='bk').length;
    p.bookings.pop();
    return JSON.stringify({before:before,after:after});})()`));
  return ops.after===ops.before+1;})());
t('stale meta from an old device cannot wipe bookings', (function(){
  return $(`(function(){
    const p=state.projects[1];
    const n=p.bookings.length;
    const meta={id:p.id,name:p.name,bookings:[]};
    Object.keys(meta).forEach(k=>{if(!SYNC_COLLS.some(c=>c.f===k))p[k]=meta[k];});
    return p.bookings.length;})()`)===$("state.projects[1].bookings.length");})());
t('siteRoleFor: session homeowner hat wins',
  $("state.session={role:'client',auth:{uid:'uX'}};siteRoleFor({members:{uX:'sub'}})") === 'client');
t('siteRoleFor: falls back to session subs->sub',
  $("state.session={role:'subs'};siteRoleFor({})") === 'sub');
t('siteRoleFor: falls back to session client->client',
  $("state.session={role:'client'};siteRoleFor(null)") === 'client');
t('siteRoleFor: builder session -> builder',
  $("state.session={role:'builder'};siteRoleFor({})") === 'builder');
$("state.session=null");

/* ════ 1b2 · IN-APP PASSWORD RESET SURFACE ════ */
S('pw-reset');
t('no-param boot is inert', (function(){ $("consumeAuthAction()"); return $("!document.getElementById('pwResetScrim').classList.contains('show')"); })());
$("_prShow('set','Setting a new password for x@y.z.')");
t('set state shows password row', $("document.getElementById('pwResetScrim').classList.contains('show')&&document.getElementById('prSetRow').style.display===''&&document.getElementById('prResendRow').style.display==='none'"));
t('title matches set state', $("document.getElementById('prTitle').textContent")==='Choose a new password');
$("_prShow('resend','expired')");
t('resend state flips rows', $("document.getElementById('prSetRow').style.display==='none'&&document.getElementById('prResendRow').style.display===''"));
$("document.getElementById('prPass').value='short';pwResetSave()");
t('short password rejected client-side', $("document.getElementById('prErr').textContent").includes('8 characters'));
$("pwResetClose()");
t('close hides scrim', $("!document.getElementById('pwResetScrim').classList.contains('show')"));

/* ════ 1c · CREATE-RACE GATE (subcollection listeners must wait for the site doc) ════ */
S('sync-gate');
// Harness: fake db whose site-doc get() is denied N times before the doc "lands";
// onSnapshot attaches are recorded, and an err-injector drives the belt path.
$("window.__g={gets:0,attached:[],errCbs:{}};"
 +"Sync.mode='live';Sync._listening={};Sync._collGen={};Sync._reArmed={};Sync._shadow={};Sync._notifReady={};Sync.unsub=[];"
 +"Sync._gateDelays=[0,15,30];Sync._reArmDelay=40;"
 +"window.__mkdb=denies=>({collection:()=>({doc:()=>({get:()=>{__g.gets++;return (__g.gets>denies)?Promise.resolve({exists:true}):Promise.reject({code:'permission-denied'});},"
 +"collection:sub=>({onSnapshot:(o,h,e)=>{if(typeof o==='function'){e=h;h=o;}__g.attached.push(sub);__g.errCbs[sub]=e;return ()=>{};}})})})});"
 +"state.session={role:'builder',auth:{uid:'uGate'}};true");
// (1) gate defers: denied twice, lands on third try
$("__g.gets=0;__g.attached=[];Sync.db=__mkdb(2);Sync._subSite('gateA');true");
t('no listeners attach synchronously', $("__g.attached.length")===0);
await new Promise(r=>setTimeout(r,250));
t('gate retried through the ladder', $("__g.gets")===3);
t('all twelve colls attach once doc lands', $("__g.attached.join()")==='items,bk,sel,logs,pmts,mail,costs,draws,inv,selm,docs,invs');
t('site marked listening after attach', $("!!Sync._listening['gateA']")===true);
// (2) doc never lands: give up quietly, _listening cleared so a later docChange re-gates
$("__g.gets=0;__g.attached=[];Sync.db=__mkdb(99);Sync._subSite('gateB');true");
await new Promise(r=>setTimeout(r,250));
t('gave up after 3 attempts', $("__g.gets")===3);
t('nothing attached on give-up', $("__g.attached.length")===0);
t('give-up clears _listening (re-gate possible)', $("!Sync._listening['gateB']")===true);
// (3) offline: unavailable attaches immediately on cache
$("__g.gets=0;__g.attached=[];Sync.db={collection:()=>({doc:()=>({get:()=>{__g.gets++;return Promise.reject({code:'unavailable'});},collection:sub=>({onSnapshot:(o,h,e)=>{if(typeof o==='function'){e=h;h=o;}__g.attached.push(sub);__g.errCbs[sub]=e;return ()=>{};}})})})};Sync._subSite('gateC');true");
await new Promise(r=>setTimeout(r,80));
t('offline attaches without retry ladder', $("__g.gets")===1&&$("__g.attached.length")===12);
// (4) demo mode: gate is a no-op passthrough
$("__g.gets=0;__g.attached=[];Sync.mode='demo';Sync.db=__mkdb(99);Sync._subSite('gateD');true");
await new Promise(r=>setTimeout(r,60));
t('demo attaches without any server get', $("__g.attached.length")===12&&$("__g.gets")===0);
$("Sync.mode='live';true");
// (5) belt: first-generation denial is forgiven silently and re-attaches once
$("localStorage.removeItem('plumb.errors');__g.gets=99;__g.attached=[];Sync.db=__mkdb(0);Sync._subSite('gateE');true");
await new Promise(r=>setTimeout(r,80));
t('gateE attached gen-1', $("__g.attached.length")===12);
$("__g.attached=[];__g.errCbs['items']({code:'permission-denied'});true");
t('gen-1 denial logs no rules alarm', $("devErrors().length")===0);
await new Promise(r=>setTimeout(r,200));
t('belt re-attached a second generation', $("__g.attached.length")===12);
t('re-arm consumed', $("Sync._reArmed['gateE']")===true);
// (6) second-generation denial raises the real alarm
$("__g.errCbs['items']({code:'permission-denied'});true");
t('gen-2 denial trips trapError', $("devErrors().length")>0&&$("devErrors()[0].m").includes('Cloud read blocked (site records)'));
// (7) role scoping preserved through the gate path
$("localStorage.removeItem('plumb.errors');Sync._permToasted=false;__g.attached=[];state.session={role:'client',auth:{uid:'uC'}};state.projects.push({id:'gateF',members:{uC:'client'},items:[],selections:[],logs:[],payments:[]});Sync.db=__mkdb(0);Sync._subSite('gateF');true");
await new Promise(r=>setTimeout(r,60));
t('client attaches only its eight colls (2.527.0: bkho, not bk)', $("__g.attached.join()")==='items,bkho,sel,logs,pmts,inv,selm,docs');
// teardown
$("state.projects=state.projects.filter(p=>p.id!=='gateF');state.session=null;Sync.mode=null;Sync.db=null;Sync._listening={};Sync._collGen={};Sync._reArmed={};Sync._gateDelays=null;Sync._reArmDelay=null;delete window.__g;delete window.__mkdb;true");

/* ════ 1d · STALE PHONE (a closed builder phone must not write its old copy over newer edits) ════ */
S('stale-phone');
// Phone A synced house stale1, then closed. Meanwhile phone B changed item i1,
// deleted item i2 and renamed the house. A also made offline edits: i4 changed,
// i3 added, phase changed. A reopens with its old copy.
$(`(function(){
  window.__s={writes:[],h:{}};
  state.session={role:'builder',name:'You',auth:{uid:'uA'}};
  Object.assign(Sync,{mode:'live',uid:'uA',authKind:'account',deviceId:'devA',on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{},_gateDelays:[0]});
  const W=(path,d)=>{__s.writes.push(path);return Promise.resolve();};
  const coll=sub=>({doc:id=>({set:d=>W(sub+'/'+id+' '+(d&&d.data&&d.data.v)),delete:()=>W('del '+sub+'/'+id)}),where:()=>coll(sub),
    onSnapshot:(o,h)=>{if(typeof o==='function')h=o;__s.h[sub]=h;return ()=>{};}});
  Sync.db={collection:()=>({where:()=>({onSnapshot:(o,h)=>{__s.h.sites=h;return ()=>{};}}),
    doc:id=>({set:d=>W('site/'+id+' '+(d.meta&&d.meta.name)+' '+(d.meta&&d.meta.phase)),get:()=>Promise.resolve({exists:true}),collection:sub=>coll(sub)})})};
  const empty={bookings:[],selections:[],logs:[],payments:[],mailReview:[],costs:[]};
  const last=Object.assign({id:'stale1',name:'Old name',phase:'frame',members:{uA:'builder'},items:[{id:'i1',v:'v1'},{id:'i2',v:'v1'},{id:'i4',v:'v1'}]},JSON.parse(JSON.stringify(empty)));
  const sh={meta:_syncHash(JSON.stringify(metaOf(last))),mk:{},mem:{uA:'builder'},colls:{items:{}}};
  const lm=metaOf(last);Object.keys(lm).forEach(k=>{sh.mk[k]=_syncHash(JSON.stringify(lm[k]));});
  last.items.forEach(r=>{sh.colls.items[r.id]=_syncHash(JSON.stringify(r));});
  localStorage.setItem(Sync._baseKey(),JSON.stringify({stale1:sh}));
  state.projects.push(Object.assign({id:'stale1',name:'Old name',phase:'drywall',members:{uA:'builder'},
    items:[{id:'i1',v:'v1'},{id:'i2',v:'v1'},{id:'i4',v:'v1b'},{id:'i3',v:'new'}]},JSON.parse(JSON.stringify(empty))));
  window.__serverMeta=Object.assign(metaOf(last),{name:'New name'});
  Sync._loadBase();Sync.subscribe();return true;})()`);
await $("Sync.pushAll()");
t('a reopened phone writes nothing before it has pulled', $("__s.writes.length")===0, $("__s.writes.join()"));
$(`__s.h.sites({metadata:{fromCache:false},docs:[{id:'stale1'}],docChanges:()=>[{type:'added',doc:{id:'stale1',data:()=>({mode:'live',members:{uA:'builder'},memberUids:['uA'],meta:__serverMeta,updatedBy:'devB'})}}]});true`);
await new Promise(r=>setTimeout(r,80));
t('still nothing written until the records are pulled', $("__s.writes.length")===0, $("__s.writes.join()"));
t('record listeners attached', $("!!__s.h.items"));
$(`(function(){
  const mk=(id,v)=>({id:id,data:()=>({data:{id:id,v:v},updatedBy:'devB'})});
  const items=[mk('i1','v2'),mk('i4','v1')];
  Object.keys(__s.h).forEach(k=>{if(k==='sites')return;
    const docs=k==='items'?items:[];
    __s.h[k]({metadata:{fromCache:false},docs:docs,docChanges:()=>docs.map(d=>({type:'added',doc:d}))});});
  return true;})()`);
await new Promise(r=>setTimeout(r,80));
const stale=JSON.parse($("JSON.stringify(state.projects.find(p=>p.id==='stale1'))"));
const wr=JSON.parse($("JSON.stringify(__s.writes)"));
const iv=id=>{const r=(stale.items||[]).find(x=>x.id===id);return r?r.v:null;};
t('the other phone\'s edit wins on this phone', iv('i1')==='v2', iv('i1'));
t('a record deleted on the other phone stays deleted', iv('i2')===null);
t('the other phone\'s rename wins', stale.name==='New name', stale.name);
t('the old copy of an edited record is never uploaded', !wr.some(x=>/^items\/i1 v1/.test(x)), wr.join());   /* 2.527.0: the new copy may go up once, with its see tags */
t('a deleted record is never uploaded again', !wr.some(x=>/items\/i2/.test(x)), wr.join());
t('the old house name is never uploaded', !wr.some(x=>/Old name/.test(x)), wr.join());
t('this phone\'s offline edit still goes up', wr.indexOf('items/i4 v1b')>=0&&iv('i4')==='v1b', wr.join());
t('a record added offline still goes up', wr.indexOf('items/i3 new')>=0, wr.join());
/* #10 (2.513.0): the house write carries only what this phone changed (phase); the other phone's new name is not re-sent */
t('an offline field edit is kept and sent alone, under the new name', stale.phase==='drywall'&&stale.name==='New name'&&wr.indexOf('site/stale1 undefined drywall')>=0, wr.join());
t('what this phone synced is saved for the next open', (function(){$("clearTimeout(Sync._baseT);Sync._saveBase()");return true;})());
await new Promise(r=>setTimeout(r,450));
t('the saved sync record holds fingerprints, not copies', (function(){const b=$("localStorage.getItem(Sync._baseKey())")||'';return b.indexOf('stale1')>=0&&b.indexOf('v1b')<0&&b.indexOf('New name')<0;})());
$("state.projects=state.projects.filter(p=>p.id!=='stale1');localStorage.removeItem(Sync._baseKey());clearTimeout(Sync._baseT);state.session=null;Object.assign(Sync,{mode:null,db:null,on:false,uid:null,_listening:{},_collGen:{},_reArmed:{},_shadow:{},_held:{},_pulled:{},_onServer:{},_sitesPulled:false,_gateDelays:null,unsub:[]});delete window.__s;delete window.__serverMeta;true");
/* ── 2.488.0: own-write skip per account (team login on the QA owner's browser) ── */
{
const SAVE=$("window.__o={p:state.projects,s:state.session,su:state.storeUid,ac:state.activeId};true");
const setup=(uid,locals)=>$(`(function(){window.__q={att:[],h:{}};
  state.session={role:'builder',name:'T',rpRole:'pm',auth:{uid:'${uid}'}};state.projects=${JSON.stringify(locals)};state.storeUid='${uid}';
  Object.assign(Sync,{mode:'live',uid:'${uid}',authKind:'account',deviceId:'devS',on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},_shadow:{},unsub:[],_held:{},_gateDelays:[0]});
  const coll=sub=>({doc:id=>({set:()=>Promise.resolve(),delete:()=>Promise.resolve()}),where:()=>coll(sub),onSnapshot:(o,h)=>{__q.att.push(sub);return ()=>{};}});
  Sync.db={collection:()=>({where:()=>({onSnapshot:(o,h)=>{__q.h.sites=h;return ()=>{};}}),doc:id=>({set:()=>Promise.resolve(),get:()=>Promise.resolve({exists:true}),collection:sub=>coll(sub)})})};
  Sync.subscribe();return true;})()`);
const site=(id,o)=>Object.assign({mode:'live',members:{uO:'builder',uT:'builder'},memberUids:['uO','uT'],updatedBy:'devS',updatedByUid:'uO',
  meta:{id:id,street:'S '+id,members:{uO:'builder',uT:'builder'},memberInfo:{uO:{rpRole:'owner'},uT:{rpRole:'pm',name:'Alex'}}}},o||{});
const fire=docs=>$(`(function(){var D=${JSON.stringify(docs)};__q.h.sites({metadata:{fromCache:false},docs:D.map(function(d){return {id:d.meta.id};}),docChanges:function(){return D.map(function(d){return {type:'added',doc:{id:d.meta.id,data:function(){return d;}}};});}});return true;})()`);
const MC=['costs','selm','pmts','mail','inv'];
// (a) same device, different account: the owner's writes from this browser load for the team login
setup('uT',[{id:'c7',street:'7 Cottage',members:{uO:'builder'},items:[],bookings:[],selections:[],logs:[],payments:[],mailReview:[],costs:[]}]);
fire([site('h1'),site('h2'),site('c7')]);
await new Promise(r=>setTimeout(r,120));
const A=JSON.parse($("JSON.stringify({ids:state.projects.map(p=>p.id).sort(),c7:(state.projects.find(p=>p.id==='c7')||{}).memberInfo,att:__q.att})"));
t('2.488.0: same browser, another account: every house written by the other account loads (sites 3)',A.ids.join()==='c7,h1,h2',JSON.stringify(A.ids));
t('2.488.0: the stale local house takes the server copy (memberInfo for this member arrives)',!!(A.c7&&A.c7.uT),JSON.stringify(A.c7));
t('2.488.0: a pm team member with no gates attaches no money listeners on those houses',MC.every(c=>A.att.indexOf(c)<0)&&A.att.indexOf('items')>=0,JSON.stringify(A.att));
// (b) same device, same account: its own echo is still skipped
setup('uO',[{id:'h1',street:'Local edit',members:{uO:'builder',uT:'builder'},items:[],bookings:[],selections:[],logs:[],payments:[],mailReview:[],costs:[]}]);
fire([site('h1',{meta:{id:'h1',street:'Server',members:{uO:'builder'}}})]);
await new Promise(r=>setTimeout(r,60));
t('2.488.0: same browser, same account: its own echo is skipped (local edit kept)',$("state.projects.find(p=>p.id==='h1').street")==='Local edit');
// an older doc without updatedByUid is never skipped
setup('uO',[{id:'h1',street:'Local edit',members:{uO:'builder'},items:[],bookings:[],selections:[],logs:[],payments:[],mailReview:[],costs:[]}]);
fire([site('h1',{updatedByUid:undefined,meta:{id:'h1',street:'Server',members:{uO:'builder'}}})]);
await new Promise(r=>setTimeout(r,60));
t('2.488.0: a doc with no updatedByUid is applied, not skipped',$("state.projects.find(p=>p.id==='h1').street")==='Server');
t('2.488.0: _mine needs device AND account',$("Sync.deviceId='devS';state.session={role:'builder',auth:{uid:'uO'}};[Sync._mine({updatedBy:'devS',updatedByUid:'uO'}),Sync._mine({updatedBy:'devS',updatedByUid:'uT'}),Sync._mine({updatedBy:'devS'}),Sync._mine({updatedBy:'devX',updatedByUid:'uO'})].join()")==='true,false,false,false');
t('2.488.0: record writes stamp updatedByUid',(SRC.match(/updatedBy:this\.deviceId,updatedByUid:this\._me\(\)/g)||[]).length>=2);
// (c) missing entry on an unconfirmed local copy: no money until the server copy arrives
const M=JSON.parse($(`JSON.stringify((function(){state.session={role:'builder',name:'T',rpRole:'pm',auth:{uid:'uT'}};Sync.uid='uT';
  state.projects=[{id:'m1',members:{uT:'builder',uO:'builder'},memberUids:['uT','uO'],memberInfo:{uO:{rpRole:'owner'}}}];Sync._onServer={};
  var a={colls:syncCollsFor('builder').map(c=>c.sub),owner:isOrgOwner(),job:canGate('moneyJob')};
  Sync._onServer={m1:true};var b={owner:isOrgOwner()};return {a:a,b:b};})())`));
t('2.488.0: a non-owner whose local copy lacks their entry gets no money listeners and is not owner',MC.every(c=>M.a.colls.indexOf(c)<0)&&!M.a.owner&&!M.a.job,JSON.stringify(M.a));
t('2.488.0: once the server confirms the house, the rules\' no-entry = owner branch is unchanged',M.b.owner===true,JSON.stringify(M.b));
// (d) account change drops the previous account's local copy
const C=JSON.parse($(`JSON.stringify((function(){Sync.mode='live';state.session={role:'builder',auth:{uid:'uB'}};Sync.uid='uB';state.storeUid='uA';state.projects=[{id:'old'}];var dropped=Sync._storeOwnerCheck();var a={dropped:dropped,n:state.projects.length,su:state.storeUid};
  state.projects=[{id:'mine'}];var b={dropped:Sync._storeOwnerCheck(),n:state.projects.length};return {a:a,b:b};})())`));
t('2.488.0: a different signed-in account drops the old local houses',C.a.dropped&&C.a.n===0&&C.a.su==='uB',JSON.stringify(C.a));
t('2.488.0: the same account keeps its local houses',!C.b.dropped&&C.b.n===1,JSON.stringify(C.b));
$("state.projects=__o.p;state.session=__o.s;state.storeUid=__o.su;state.activeId=__o.ac;Object.assign(Sync,{mode:null,db:null,on:false,uid:null,deviceId:null,_listening:{},_collGen:{},_reArmed:{},_shadow:{},_held:{},_pulled:{},_onServer:{},_sitesPulled:false,_gateDelays:null,unsub:[]});delete window.__q;delete window.__o;true");
}
/* ── 2.489.0: check 4 — role from the server, house entry decides money, cache guard, invoice notices gated ── */
{
$("window.__o2={p:state.projects,s:state.session,sp:Sync._sitesPulled,os:Sync._onServer,uid:Sync.uid,db:Sync.db,ak:Sync.authKind,on:Sync.on,rl:Sync._reload,cu:localStorage.getItem('plumb.cacheUid')};true");
// fix 1
t('2.489.0: sign-in role comes from users/{uid}.rpRole, not the form',$("[signInRole({rpRole:'pm'},'owner'),signInRole({rpRole:'owner'},''),signInRole({},'pm'),signInRole({},''),signInRole(null,'')].join()")==='pm,owner,pm,,');
t('2.489.0: a sign-in never falls back to the form default role',SRC.indexOf("laProfile().rpRole)||rpRole)")<0&&SRC.indexOf("laProfile().email===email&&laProfile().rpRole)||'')}")>=0&&SRC.indexOf("prof.rpRole=signInRole(ud,prof.rpRole)")>=0);
// fix 2
const R=JSON.parse($(`JSON.stringify((function(){var MC=['costs','selm','pmts','mail','inv'];
  function run(sess,mi,pulled){state.session=sess;Sync.uid=sess.auth.uid;state.projects=[{id:'b8',members:{uT:'builder',uO:'builder'},memberUids:['uT','uO'],memberInfo:mi}];Sync._sitesPulled=pulled;Sync._onServer=pulled?{b8:true}:{};
    var c=syncCollsFor('builder').map(function(x){return x.sub;});return {owner:isOrgOwner(),co:canGate('moneyCo'),invHid:moneyHidden('inv'),money:MC.filter(function(m){return c.indexOf(m)>=0;}).length,biller:Notify._audMatch('biller',state.projects[0])};}
  var team={role:'builder',name:'Alex',rpRole:'owner',owner:true,auth:{uid:'uT'}};
  return {leak:run(team,{uO:{rpRole:'owner'},uT:{rpRole:'pm'}},true),
    early:run(team,{uO:{rpRole:'owner'},uT:{rpRole:'pm'}},false),
    own:run({role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uO'}},{uO:{rpRole:'owner'},uT:{rpRole:'pm'}},true),
    legacy:run({role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uO'}},{uT:{rpRole:'pm'}},true),
    pmTeam:run({role:'builder',name:'Alex',rpRole:'pm',auth:{uid:'uT'}},{uO:{rpRole:'owner'},uT:{rpRole:'pm'}},true)};})())`));
t('2.489.0: once houses are pulled, a stale owner flag loses to the house entry (no owner, no money listeners, invoices hidden)',!R.leak.owner&&!R.leak.co&&R.leak.invHid&&R.leak.money===0,JSON.stringify(R.leak));
t('2.489.0: the real owner (entry rpRole owner) still gets money and every money listener',R.own.owner&&R.own.co&&!R.own.invHid&&R.own.money===5&&R.own.biller,JSON.stringify(R.own));
t('2.489.0: a legacy owner with no entry on a pulled house keeps money (rules: no entry = owner)',R.legacy.owner&&R.legacy.money===5,JSON.stringify(R.legacy));
t('2.489.0: a pm team member with rpRole from the server gets no money',!R.pmTeam.owner&&R.pmTeam.money===0&&R.pmTeam.invHid,JSON.stringify(R.pmTeam));
// fix 4
t('2.489.0: invoice notices (past due, approved) skip a builder without Invoices',R.leak.biller===false&&R.pmTeam.biller===false&&R.own.biller===true,JSON.stringify([R.leak.biller,R.pmTeam.biller,R.own.biller]));
const SW=JSON.parse($(`JSON.stringify((function(){var pushed=[],op=Notify.push;Notify.push=function(k,ti){pushed.push(ti);};
  try{state.session={role:'builder',name:'Alex',rpRole:'pm',auth:{uid:'uT'}};Sync.uid='uT';Sync._sitesPulled=true;Sync._onServer={b9:true};
    state.projects=[{id:'b9',street:'509 Beaumont Park',members:{uT:'builder'},memberUids:['uT'],memberInfo:{uT:{rpRole:'pm'}},subs:[],selections:[],invoices:[{id:'iq',no:'INV-002',status:'sent',total:4550,due:'2020-01-01',payments:[{id:'p',amount:2000}]}]}];
    Notify.sweep();var a=pushed.slice();pushed.length=0;
    state.session={role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uT'}};state.projects[0].memberInfo={uT:{rpRole:'owner'}};Notify.sweep();
    return {team:a,owner:pushed.slice()};}finally{Notify.push=op;}})())`));
t('2.489.0: Notify.sweep gives the no-money team member no Invoice past due',!SW.team.some(x=>/Invoice past due/.test(x)),JSON.stringify(SW.team));
t('2.489.0: the owner still gets Invoice past due',SW.owner.some(x=>/Invoice past due/.test(x)),JSON.stringify(SW.owner));
// fix 3
const CG=JSON.parse($(`JSON.stringify((async function(){return 0;})()&&(function(){window.__cg={t:0,c:0,r:0};Sync._reload=function(){__cg.r++;};
  Sync.db={terminate:function(){__cg.t++;return Promise.resolve();},clearPersistence:function(){__cg.c++;return Promise.resolve();}};return true;})())`));
const run3=async(prev,uid)=>{$(`(function(){if(${JSON.stringify(prev)}===null)localStorage.removeItem('plumb.cacheUid');else localStorage.setItem('plumb.cacheUid',${JSON.stringify(prev)});__cg.t=0;__cg.c=0;__cg.r=0;Sync.uid='${uid}';Sync.authKind='account';Sync.db={terminate:function(){__cg.t++;return Promise.resolve();},clearPersistence:function(){__cg.c++;return Promise.resolve();}};return true;})()`);
  const r=await $("Sync._cacheGuard()");return JSON.parse($("JSON.stringify({ret:"+r+",t:__cg.t,c:__cg.c,r:__cg.r,cu:localStorage.getItem('plumb.cacheUid')})"));};
const c1=await run3('uA','uB'),c2=await run3('uB','uB'),c3=await run3(null,'uB');
t('2.489.0: a different account clears the offline cache (terminate + clearPersistence) and reloads once',c1.ret&&c1.t===1&&c1.c===1&&c1.r===1&&c1.cu==='uB',JSON.stringify(c1));
t('2.489.0: the same account keeps its cache (no reload)',!c2.ret&&c2.t===0&&c2.c===0&&c2.r===0,JSON.stringify(c2));
t('2.489.0: a cache from before 2.489.0 (owner unknown) is cleared once',c3.ret&&c3.c===1&&c3.cu==='uB',JSON.stringify(c3));
t('2.489.0: Sync init runs the cache guard before the device id and listeners',SRC.indexOf("if(await this._cacheGuard())return false;")>=0&&SRC.indexOf("if(await this._cacheGuard())return false;")<SRC.indexOf("this.deviceId=this._devId();\n      try{if(this.mode==='live')this._loadBase();}catch(e){}"));
$("(function(){var o=__o2;state.projects=o.p;state.session=o.s;Sync._sitesPulled=o.sp;Sync._onServer=o.os;Sync.uid=o.uid;Sync.db=o.db;Sync.authKind=o.ak;Sync.on=o.on;Sync._reload=o.rl;if(o.cu===null)localStorage.removeItem('plumb.cacheUid');else localStorage.setItem('plumb.cacheUid',o.cu);delete window.__o2;delete window.__cg;return true;})()");
}
/* ── 2.490.0: check 4 follow-ups ── */
{
$("window.__o3={s:state.session,p:state.projects,e:localStorage.getItem('plumb.errors'),srt:_ovSort,uid:Sync.uid};true");
// (1) error log per account
const E=JSON.parse($(`JSON.stringify((function(){localStorage.setItem('plumb.errors',JSON.stringify([{t:1,k:'old',m:'untagged',w:'',v:'2.489.0',mode:'real'}]));Sync.uid=null;
  state.session={role:'builder',auth:{uid:'uOwner123x'}};trapError('rules','owner line','Sync');
  state.session={role:'builder',auth:{uid:'uTeam456yz'}};trapError('rules','Cloud read blocked (site records)','Sync');
  var team=devErrors().map(function(x){return x.m;});
  state.session={role:'builder',auth:{uid:'uOwner123x'}};var owner=devErrors().map(function(x){return x.m;});
  state.session={role:'builder',auth:{uid:'uTeam456yz'}};devClearErrors();
  state.session={role:'builder',auth:{uid:'uOwner123x'}};var after=devErrors().map(function(x){return x.m;});
  var raw=JSON.parse(localStorage.getItem('plumb.errors')||'[]');
  return {team:team,owner:owner,after:after,tag:(raw.find(function(x){return x.m==='owner line';})||{}).u};})())`));
t('2.490.0: each error line names the account it happened under',E.tag==='uOwner12',JSON.stringify(E));
t('2.490.0: the owner does not see the team account\'s Cloud read blocked lines, but keeps their own',E.owner.indexOf('owner line')>=0&&E.owner.indexOf('Cloud read blocked (site records)')<0&&E.team.indexOf('Cloud read blocked (site records)')>=0&&E.team.indexOf('owner line')<0,JSON.stringify(E));
t('2.490.0: Clear on one account keeps the other account\'s lines',E.after.indexOf('owner line')>=0,JSON.stringify(E.after));
// (2) Needs you says what it hides
const O=JSON.parse($(`JSON.stringify((function(){state.session={role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uOwner123x'}};
  state.projects=[1,2,3,4,5].map(function(i){return {id:'nq'+i,street:i+' Quiet Ln',items:[],bookings:[],selections:[],logs:[],payments:[],subs:[],docs:[],permits:[],inspections:{},stageDone:{}};});
  _ovSort='attn';renderOvCards();var el=document.querySelector('#ovCards .ov-more');var a={txt:el?el.textContent:'',cards:document.querySelectorAll('#ovCards .ov-card:not(.allh)').length};
  if(el)el.click();var b={sort:_ovSort,cards:document.querySelectorAll('#ovCards .ov-card:not(.allh)').length,more:!!document.querySelector('#ovCards .ov-more')};return {a:a,b:b};})())`));
t('2.490.0: Needs you says how many houses it leaves out and why',/^\d+ more houses? (has|have) nothing waiting · Show all$/.test(O.a.txt)&&parseInt(O.a.txt,10)===5-O.a.cards,JSON.stringify(O.a));
t('2.490.0: Show all lists every house (A–Z) and the line goes away',O.b.sort==='az'&&O.b.cards===5&&!O.b.more,JSON.stringify(O.b));
t('2.490.0: one house hidden reads in the singular',$("ovHiddenLine(1)")==='1 more house has nothing waiting \u00b7 Show all');
/* 2.502.0: Find a street looks at every house, including all-clear ones the Needs you sort hid */
{
$("window.__oSt={s:state.session,p:state.projects,srt:_ovSort,q:(document.getElementById('ovSearch')||{}).value};true");
const ST=JSON.parse($(`JSON.stringify((function(){
  state.session={role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uOwner123x'}};
  var quiet={id:'qcot',street:'7 Cottage Ln',items:[],bookings:[],selections:[],logs:[],payments:[],subs:[],docs:[],permits:[],inspections:{},stageDone:{}};
  var wait={id:'qwait',street:'1 Busy St',items:[{id:1,issue:true,status:'open',t:1,cap:'Punch left'}],bookings:[],selections:[],logs:[],payments:[],subs:[],docs:[],permits:[],inspections:{},stageDone:{}};
  state.projects=[quiet,wait];
  var sb=document.getElementById('ovSearch');if(sb)sb.value='';
  _ovSort='attn';renderOvCards();
  var hid=[].map.call(document.querySelectorAll('#ovCards .ov-card:not(.allh) .st'),function(e){return e.textContent;});
  if(sb)sb.value='7 Cottage Ln';renderOvCards();
  var found=[].map.call(document.querySelectorAll('#ovCards .ov-card:not(.allh) .st'),function(e){return e.textContent;});
  var empty=!!document.querySelector('#ovCards .empty')&&((document.querySelector('#ovCards .empty')||{}).textContent||'').indexOf('No house matches')>=0;
  return {hid:hid,found:found,empty:empty,html:document.getElementById('ovCards').textContent};
})())`));
t('2.502.0: Needs you without a search hides an all-clear 7 Cottage Ln',ST.hid.indexOf('7 Cottage Ln')<0&&ST.hid.indexOf('1 Busy St')>=0,JSON.stringify(ST.hid));
t('2.502.0: typing 7 Cottage Ln in Find a street shows that all-clear house on Needs you',ST.found.indexOf('7 Cottage Ln')>=0&&!ST.empty,JSON.stringify({found:ST.found,empty:ST.empty,html:(ST.html||'').slice(0,200)}));
$("(function(){var o=__oSt;state.session=o.s;state.projects=o.p;_ovSort=o.srt;var sb=document.getElementById('ovSearch');if(sb)sb.value=o.q||'';delete window.__oSt;return true;})()");
}
// (3) sign-in after another account: no auth-change reload races the form
t('2.490.0: Sync ignores the auth change while the sign-in form is signing in',SRC.indexOf("if(this._initing||this._signingIn)return;")>=0);
t('2.490.0: the sign-in form sets the flag before signing in and always clears it',(function(){const a=SRC.indexOf("try{Sync._signingIn=true;}catch(e){}"),b=SRC.indexOf("firebase.auth().signInWithEmailAndPassword(email,pass)"),c=SRC.indexOf("finally{btn.disabled=false;btn.textContent=old;try{Sync._signingIn=false;}catch(e){}}");return a>0&&b>a&&c>b;})());
t('2.490.0: the profile is saved and entered before Sync re-inits (cache clear reload comes after)',(function(){const f=SRC.slice(SRC.indexOf('async function liveAuthSubmit'));return f.indexOf('laSaveProfile(prof);laSaveHat(prof);laEnter(prof);')>0;})());
$("(function(){var o=__o3;state.session=o.s;state.projects=o.p;_ovSort=o.srt;Sync.uid=o.uid;if(o.e===null)localStorage.removeItem('plumb.errors');else localStorage.setItem('plumb.errors',o.e);delete window.__o3;return true;})()");
}
/* ── 2.491.0: bug report copy on iPhone, +N more, each house once ── */
{
$("window.__o4={s:state.session,p:state.projects,e:localStorage.getItem('plumb.errors'),srt:_ovSort,ex:document.execCommand,cb:navigator.clipboard,all:window._errAll};true");
const DE=JSON.parse($(`JSON.stringify((function(){state.session={role:'builder',auth:{uid:'uP123456x'}};window._errAll=false;
  var a=[];for(var i=0;i<20;i++)a.push({u:'uP123456',t:Date.now()-i,k:'rules',m:'line '+i,w:'',v:'2.490.0',mode:'real'});localStorage.setItem('plumb.errors',JSON.stringify(a));
  renderDevErrors();var L=document.getElementById('errList');var btn=L.querySelector('button.err-more');var r={rows0:L.querySelectorAll('.subrow').length,btn:btn?btn.textContent:''};
  if(btn)btn.click();r.rows1=L.querySelectorAll('.subrow').length;r.btn1=!!L.querySelector('button.err-more');return r;})())`));
t('2.491.0: +12 more is a button',DE.rows0===8&&DE.btn==='+12 more in the report',JSON.stringify(DE));
t('2.491.0: tapping +12 more shows every line in place',DE.rows1===20&&!DE.btn1,JSON.stringify(DE));
const CP=JSON.parse($(`JSON.stringify((function(){var r={};
  document.execCommand=function(c){return c==='copy';};r.exec=copyOrShow('report text','errReportBox');r.t1=document.getElementById('toast').textContent;
  document.execCommand=function(){return false;};try{Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});}catch(e){}
  r.box=copyOrShow('report text','errReportBox');r.t2=document.getElementById('toast').textContent;var b=document.getElementById('errReportBox');r.val=b?b.value:'';r.ro=b?b.readOnly:false;
  return r;})())`));
t('2.491.0: Copy bug report copies synchronously inside the tap (execCommand) and says Copied',CP.exec==='exec'&&CP.t1==='Copied',JSON.stringify(CP));
t('2.491.0: when copying fails, the report shows in a selectable box and the toast says so',CP.box==='box'&&CP.val==='report text'&&CP.ro&&CP.t2==='Couldn\u2019t copy. Select the text below and copy it.',JSON.stringify(CP));
t('2.491.0: the bug report copy has no await or promise before the copy',(function(){const f=$("String(devCopyBugReport)");return f.indexOf('await')<0&&f.indexOf('copyOrShow(txt')>0;})());
const BK=JSON.parse($(`JSON.stringify((function(){state.session={role:'builder',name:'Peter',rpRole:'owner',owner:true,auth:{uid:'uP123456x'}};
  var mk=function(id,st,extra){return Object.assign({id:id,street:st,items:[],bookings:[],selections:[],logs:[],payments:[],subs:[],docs:[],permits:[],inspections:{},stageDone:{}},extra||{});};
  state.projects=[mk('qamsu7063s_9','884 Orchard Row'),mk('qamsu7063s_9','884 Orchard Row',{doneAt:1}),mk('qamsu7063s_3','741 Whitaker Ave'),mk('p3','741 Whitaker Ave'),mk('qamsu7063s_4','92 Maple Court')];
  _ovSort='az';renderOvCards();var t=[].map.call(document.querySelectorAll('#ovCards .ov-card:not(.allh) .st'),function(e){return e.textContent;});
  var h=document.getElementById('ovCards').innerHTML;var fin=h.indexOf('Finished');var orch=[];var i=-1;while((i=h.indexOf('884 Orchard Row',i+1))>=0)orch.push(i);
  return {titles:t,orch:orch,fin:fin};})())`));
t('2.491.0: one house id is drawn once, and a finished house only under Finished',BK.orch.length===1&&BK.fin>=0&&BK.orch[0]>BK.fin,JSON.stringify(BK));
t('2.491.0: two different houses on the same street are told apart by a short id',BK.titles.indexOf('741 Whitaker Ave \u00b7 #63s_3')>=0&&BK.titles.indexOf('741 Whitaker Ave \u00b7 #p3')>=0&&BK.titles.indexOf('92 Maple Court')>=0,JSON.stringify(BK.titles));
$("(function(){var o=__o4;state.session=o.s;state.projects=o.p;_ovSort=o.srt;document.execCommand=o.ex;try{Object.defineProperty(navigator,'clipboard',{value:o.cb,configurable:true});}catch(e){}window._errAll=o.all;if(o.e===null)localStorage.removeItem('plumb.errors');else localStorage.setItem('plumb.errors',o.e);var b=document.getElementById('errReportBox');if(b)b.remove();delete window.__o4;return true;})()");
}

t('SEED_VERSION 23',$('SEED_VERSION')===23);
t('10 seed sites',$('state.projects.length')===10);
/* 2.493.0: a signed-in account never keeps demo houses; the demo still seeds */
t('2.493.0: the app starts with an empty list in memory',/let state=emptyState\(\);/.test(SRC));
const SH=JSON.parse(await $(`(async function(){var ls={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);ls[k]=localStorage.getItem(k);}
  var keep=state,cd=window.confirmDelete,ic=window.idbClear,r={};
  try{
    localStorage.setItem('plumb.mode','real');localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uSIM493'}));
    var demo=sampleState();
    var st={projects:demo.projects.concat([{id:'qamsu7063s_3',street:'741 Whitaker Ave',items:[]}]),activeId:'p2',pkLog:[{pid:'p2',t:1},{pid:'qamsu7063s_3',t:2}],eventLog:[],feedback:[],session:null};
    localStorage.setItem(storeKey(),JSON.stringify(st));
    load();
    r.ids=state.projects.map(function(p){return p.id;}).join();r.act=state.activeId;r.pk=state.pkLog.map(function(x){return x.pid;}).join();
    r.ev=state.eventLog.some(function(e){return e.type==='sampleStripped';});
    r.saved=JSON.parse(localStorage.getItem(storeKey())).projects.map(function(p){return p.id;}).join();
    devReseed();r.reseed=state.projects.filter(function(p){return p.sample;}).length+'/'+state.projects.length;
        window.idbClear=async function(){};var _p;window.confirmDelete=function(o){_p=o.onConfirm();};devReset();await _p;
    r.reset=state.projects.length;
    localStorage.setItem('plumb.mode','demo');localStorage.removeItem('plumb.state.v1');load();
    r.demo=state.projects.filter(function(p){return p.sample;}).length;
  }catch(e){r.err=String(e&&e.message)+" @ "+String(e&&e.stack).split(String.fromCharCode(10)).slice(1,4).join(" | ");}
  finally{window.confirmDelete=cd;window.idbClear=ic;
    var ks=[];for(var j=0;j<localStorage.length;j++)ks.push(localStorage.key(j));ks.forEach(function(k){localStorage.removeItem(k);});
    Object.keys(ls).forEach(function(k){localStorage.setItem(k,ls[k]);});state=keep;}
  return JSON.stringify(r);})()`));
t('2.493.0: a signed-in load drops demo houses, their pkLog rows and an activeId on one',SH.ids==='qamsu7063s_3'&&SH.pk==='qamsu7063s_3'&&SH.act==='qamsu7063s_3',JSON.stringify(SH));
t('2.493.0: the strip is saved once and logged',SH.saved==='qamsu7063s_3'&&SH.ev===true,JSON.stringify(SH));
t('2.493.0: Reload demo content adds no demo houses when signed in',SH.reseed==='0/1',JSON.stringify(SH));
t('2.493.0: Erase all data when signed in leaves an empty list',SH.reset===0,JSON.stringify(SH));
t('2.493.0: the demo path still loads its 10 sample houses',SH.demo===10,JSON.stringify(SH));
t('no boot errors',w.__thrown.length===0,w.__thrown[0]);

/* ════ 2 · SCHEDULING LIFECYCLE (p1 Linden Ridge, Timberline Framing) ════ */
S('scheduling');
asBuilder();$("state.activeId='p1'");
const nBk0=$("(state.projects[0].bookings||[]).length");
// real data path (modal orchestration is UI-tested on device; state machine is what matters here)
const ts0=Date.now()+7*864e5, ts1=Date.now()+9*864e5;
const bkId=$("addBooking(state.projects[0],{subName:'Timberline Framing',trade:'framing',start:"+ts0+",end:"+ts1+",note:'Frame first floor',status:'pending'}).id");
t('booking added',$("(state.projects[0].bookings||[]).length")===nBk0+1);
// visibility: the booked sub sees it on their To-Do
let sv=subSiteHTML('Timberline Framing','p1');
t('booked sub sees own booking',sv.includes('Frame first floor'));
// isolation: a different sub on the same site does NOT
sv=subSiteHTML('Ironhill Excavating','p1');
t('other sub does not see the booking',!sv.includes('Frame first floor'));
// sub confirms through the real handler
asSub('Timberline Framing');
$("svBkConfirm('p1','"+bkId+"')");
t('status confirmed',$("state.projects[0].bookings.find(b=>b.id==='"+bkId+"').status")==='confirmed');
t('confirm did not throw',w.__thrown.length===0,w.__thrown[0]);
// v2.150.18 regression guard: status change re-rendered calendar with calMonth possibly null — must not crash
$('calMonth=null');
$("bkSetStatus&&true");
try{$("svBkDecline('p1','"+bkId+"')");}catch(e){t('decline path crashed',false,e.message);}
// decline opens themed confirm — accept it if present
if(el('confirmScrim')&&el('confirmScrim').classList.contains('show')){const b=D.querySelector('#confirmScrim .b-danger,#confirmScrim .b-go');if(b)b.click();}
const stAfter=$("state.projects[0].bookings.find(b=>b.id==='"+bkId+"').status");
t('decline flow reachable (confirmed→declined or confirm pending)',stAfter==='declined'||stAfter==='confirmed',stAfter);
$("updateBooking(state.projects[0],'"+bkId+"',{status:'confirmed'})"); // restore

/* stage window through the REAL themed prompt chain (v2.150.18) */
S('stage window');
asBuilder();$("state.activeId='p1'");
$("setStageWindow('p1','framing')");
t('start prompt opened',el('promptScrim').classList.contains('show'));
const d1=new Date(Date.now()+10*864e5).toISOString().slice(0,10);
promptOK(d1);
t('end prompt chained',el('promptScrim').classList.contains('show'));
promptOK(''); // accept default end
const win=$("stageWindow(state.projects[0],'framing')");
t('window saved via themed chain',!!(win&&win.start&&win.end&&win.end>win.start),JSON.stringify(win));
$("setStageWindow('p1','framing')");promptOK(''); // empty start = clear
t('empty start clears window',$("stageWindow(state.projects[0],'framing')")===null);

/* ════ 3 · SELECTIONS & SPECS LIFECYCLE (p1) ════ */
S('selections');
asBuilder();$("state.activeId='p1'");
const selN0=$("state.projects[0].selections.length");
setVal('selCat','Windows');setVal('selItem','Sim skylight — fixed');setVal('selNote','');setVal('selStatus','selected');setVal('selPrice','850');
try{setVal('selRoomSel','Whole House');}catch(e){}
$('saveSel()');
t('selection added via real saveSel',$("state.projects[0].selections.length")===selN0+1);
const simSelId=$("state.projects[0].selections.reduce((m,s)=>Math.max(m,s.id),0)");
// homeowner sees it, unsigned, and Decisions counter counts it
let cl=clientHTML('p1','home');
t('homeowner sees new decision',cl.includes('Sim skylight'));
const decShown=(cl.match(/class="cl-dec"/g)||[]).length;
const decCount=$("(()=>{const p=clientProj();const sels=p.selections||[];const d=sels.filter(s=>!s.approved||s.status==='pending');const q=sels.filter(s=>s.status!=='installed'&&specStatus(s).homeownerPending.length);return new Set([...d,...q].map(s=>s.id)).size;})()");
t('Decisions stat equals union invariant', decCount===1?cl.includes('One thing still needs you'):cl.includes(String(decCount)+' still need you'),'shown-rows='+decShown+' union='+decCount);
// pending items refuse sign-off; selected items sign
asClient('p1');
$("Data.updateSelection("+simSelId+",{status:'pending'})");
$("simSignoff("+simSelId+")");
t('pending blocks sign-off',$("state.projects[0].selections.find(s=>s.id==="+simSelId+").approved")===false);
$("Data.updateSelection("+simSelId+",{status:'selected'})");
$("simSignoff("+simSelId+")");
const signed=$("state.projects[0].selections.find(s=>s.id==="+simSelId+").signed");
t('sign-off recorded with buyer names',!!(signed&&signed.by&&signed.by.length),JSON.stringify(signed));
// ledger agreement: upcharge flows to every money surface identically
const led=$("JSON.stringify(billingSummary(state.projects[0]))");
const ledO=JSON.parse(led);
t('ledger identity: net = invoiced + unbilled',Math.abs(ledO.net-(ledO.billed+ledO.unbilled))<0.01,led);
t('agreement: clientLedger.out === billingSummary.out',Math.abs($("clientLedger(state.projects[0]).out")-ledO.out)<0.01);
cl=clientHTML('p1','home');
const outStr='$'+Math.abs(ledO.out).toLocaleString();
t('Home Outstanding equals ledger.out',cl.includes(outStr),outStr);
// install-question gate: installed items ask nothing of the homeowner
$("Data.updateSelection("+simSelId+",{status:'installed'})");
cl=clientHTML('p1','specs');
t('installed item asks no install questions',!(new RegExp('data-sid="'+simSelId+'"').test(cl)));
$("Data.updateSelection("+simSelId+",{status:'selected'})"); // restore for fuzz variety

/* ════ 4 · BILLING LIFECYCLE (p3 Whitaker INV-002) ════ */
S('billing');
const invId=$("(state.projects.find(p=>p.id==='p3').invoices||[]).find(v=>invNeedsOK(v)).id");
t('seed has an invoice needing OK',!!invId);
cl=clientHTML('p3','home');
t('surface 1: Home lists it',cl.includes('Needs your OK'));
cl=clientHTML('p3','specs');
t('surface 2: Selections flags needs-your-OK',cl.includes('needs your OK'));
asClient('p3');
$("invApprove('p3','"+invId+"')");
t('approved state set',$("state.projects.find(p=>p.id==='p3').invoices.find(v=>v.id==='"+invId+"').status")==='approved');
cl=clientHTML('p3','home');
t('after approval Home stops asking',!cl.includes('Needs your OK'));
cl=clientHTML('p3','specs');
t('after approval Selections stops asking',!cl.includes('needs your OK'));
// pay it off; Outstanding reaches $0 on Home
asBuilder();$("state.activeId='p3'");
$("invAddPayment('p3','"+invId+"',true)");
const led3=JSON.parse($("JSON.stringify(billingSummary(state.projects.find(p=>p.id==='p3')))"));
t('full payment zeroes balanceDue',led3.balanceDue===0,JSON.stringify(led3));
t('agreement: p3 clientLedger.out === billingSummary.out',Math.abs($("clientLedger(state.projects.find(p=>p.id==='p3')).out")-led3.out)<0.01);
cl=clientHTML('p3','home');
t('Home Outstanding shows $0',cl.includes('$0'));

/* ════ 5 · DOCUMENT AUDIENCES (v2.151.0, via the REAL modal) ════ */
S('docs');
asBuilder();$("state.activeId='p3'");
$("openAddDoc&&openAddDoc()");
// choose Other + name it, audience team
const dt=el('docType');if(dt){const o=D.createElement('option');o.value='__other';dt.appendChild(o);dt.value='__other';}
setVal('docName','Sim Internal Bid.pdf');setVal('docStatus','Internal');
try{setVal('docTrade','');}catch(e){}
setVal('docAud','team');
await (async()=>{$('saveDoc()');await new Promise(r=>setTimeout(r,80));})();
t('doc saved with aud=team',$("state.projects.find(p=>p.id==='p3').docs.find(d=>d.n==='Sim Internal Bid.pdf').aud")==='team');
cl=clientHTML('p3','docs');
t('homeowner cannot see team doc',!cl.includes('Sim Internal Bid'));
sv=subSiteHTML('Brightpath Electric','p3');
t('sub cannot see team doc',!sv.includes('Sim Internal Bid'));
asBuilder();$("state.activeId='p3'");
const di=$("state.projects.find(p=>p.id==='p3').docs.findIndex(d=>d.n==='Sim Internal Bid.pdf')");
$("setDocAud("+di+",'homeowner')"); // team→homeowner
t('audience set to homeowner',$("state.projects.find(p=>p.id==='p3').docs["+di+"].aud")==='homeowner');
cl=clientHTML('p3','docs');
t('homeowner sees it once granted',cl.includes('Sim Internal Bid'));
sv=subSiteHTML('Brightpath Electric','p3');
t('sub still cannot (homeowner-only)',!sv.includes('Sim Internal Bid'));

/* 2.524.0: a new document starts Team only; a packet document starts Team + crews; money papers warn before crews see them */
S('documents start private (2.524.0)');
asBuilder();$("state.activeId='p3'");
$("document.getElementById('docAud').value='all';openAddDoc()");
t('Add document opens on Team only, even after a wider pick last time',el('docAud').value==='team');
t('no warning shows for Team only',el('docAudWarn').classList.contains('hide')&&el('docAudWarnCrew').classList.contains('hide'));
$("document.getElementById('docType').value='Construction Contract';document.getElementById('docAud').value='subs';docAudHint()");
t('choosing Team + crews for the contract shows the crew money warning',!el('docAudWarnCrew').classList.contains('hide')&&el('docAudWarn').classList.contains('hide'));
$("document.getElementById('docAud').value='homeowner';docAudHint()");
t('Team + homeowner shows the homeowner warning (it never showed before)',!el('docAudWarn').classList.contains('hide')&&el('docAudWarnCrew').classList.contains('hide'));
$("document.getElementById('docType').value='Approved Building Plans';document.getElementById('docAud').value='subs';docAudHint()");
t('plans shared with crews do not warn',el('docAudWarnCrew').classList.contains('hide'));
$("closeAddDoc();addPacketDoc('plumbing')");
t('a document added from a trade packet starts Team + crews',el('docAud').value==='subs');
$("closeAddDoc()");
t('example build: contracts and lien waivers are Team + homeowner, not shared with crews',$("JSON.stringify(state.projects.reduce(function(a,p){(p.docs||[]).forEach(function(d){if(/Construction Contract|Lien Waiver/.test(d.n||''))a.push(d.aud);});return a;},[]))").indexOf('"all"')<0&&$("state.projects.some(function(p){return (p.docs||[]).some(function(d){return /Construction Contract/.test(d.n||'');});})"));
sv=subSiteHTML('Clearwater Plumbing','p2');
t('the plumbing crew no longer sees the contract or lien waivers',!sv.includes('Construction Contract')&&!sv.includes('Lien Waiver'));
cl=clientHTML('p2','docs');
t('the homeowner still sees the contract and lien waivers',cl.includes('Construction Contract')&&cl.includes('Lien Waiver'));
asBuilder();$("state.activeId='p3'");
$("(function(){var p=state.projects.find(function(p){return p.id==='p3';});p.docs.unshift({n:'Sim Crew Contract.pdf',aud:'subs',m:'x',k:'pdf'});renderDocs();})()");
t('a contract already shared with crews says so in the list',(el('docList')||D.body).innerHTML.indexOf('Crews can see this')>=0);
$("(function(){var p=state.projects.find(function(p){return p.id==='p3';});p.docs=p.docs.filter(function(d){return d.n!=='Sim Crew Contract.pdf';});})()");

/* 2.516.0: the crew's Documents tab shows All-trades docs (no trade) unless hidden from that trade, plus their own trade's */
S('crew documents tab (2.516.0)');
asBuilder();$("state.activeId='p3'");
const CD_TR=$("(function(){var p=state.projects.find(function(p){return p.id==='p3';});var s=p.subs.find(function(x){return x.name==='Brightpath Electric';});return s?s.specialty:'';})()");
$(`(function(){var p=state.projects.find(function(p){return p.id==='p3';});p.docs=p.docs||[];
  var other=(SPECIALTIES.find(function(s){return s.id!=='${CD_TR}';})||{}).id;
  [{n:'CD all-trades everyone.pdf',aud:'all',trade:''},{n:'CD all-trades crews.pdf',aud:'subs',trade:''},{n:'CD own trade.pdf',aud:'subs',trade:'${CD_TR}'},
   {n:'CD other trade.pdf',aud:'all',trade:other},{n:'CD hidden.pdf',aud:'subs',trade:''},{n:'CD team only.pdf',aud:'team',trade:''},{n:'CD homeowner only.pdf',aud:'homeowner',trade:''}]
   .forEach(function(d){p.docs.push({n:d.n,m:'Added',k:'pdf',trade:d.trade,aud:d.aud});});
  p.docHidden=p.docHidden||{};p.docHidden['${CD_TR}']=(p.docHidden['${CD_TR}']||[]).concat(['CD hidden.pdf']);return true;})()`);
const pktBefore=$(`JSON.stringify(state.projects.find(function(p){return p.id==='p3';}).docs.filter(function(d){return docAudSub(d)&&docInPacket(state.projects.find(function(p){return p.id==='p3';}),'${CD_TR}',d);}).map(function(d){return d.n;}))`);
subSiteHTML('Brightpath Electric','p3');$("subGo('docs')");
const cdv=el('svBody').innerHTML;
t('2.516.0 crew Documents: an All-trades Everyone doc shows',cdv.includes('CD all-trades everyone.pdf'));
t('2.516.0 crew Documents: an All-trades Team + crews doc shows',cdv.includes('CD all-trades crews.pdf'));
t('2.516.0 crew Documents: a doc tagged with their own trade shows',cdv.includes('CD own trade.pdf'));
t('2.516.0 crew Documents: a doc tagged with a different trade is hidden',!cdv.includes('CD other trade.pdf'));
t('2.516.0 crew Documents: a doc the builder hid from this trade is hidden',!cdv.includes('CD hidden.pdf'));
t('2.516.0 crew Documents: Team-only and homeowner-only docs are hidden',!cdv.includes('CD team only.pdf')&&!cdv.includes('CD homeowner only.pdf'));
asBuilder();
const pktAfter=$(`JSON.stringify(state.projects.find(function(p){return p.id==='p3';}).docs.filter(function(d){return docAudSub(d)&&docInPacket(state.projects.find(function(p){return p.id==='p3';}),'${CD_TR}',d);}).map(function(d){return d.n;}))`);
t('2.516.0 the install packet still leaves All-trades docs out (default-deny unchanged)',pktAfter===pktBefore&&pktAfter.indexOf('CD all-trades')<0&&pktAfter.indexOf('CD own trade.pdf')>=0,pktAfter);
cl=clientHTML('p3','docs');
t('2.516.0 homeowner list unchanged: Everyone and homeowner docs only',cl.includes('CD all-trades everyone.pdf')&&cl.includes('CD homeowner only.pdf')&&!cl.includes('CD all-trades crews.pdf')&&!cl.includes('CD team only.pdf')&&!cl.includes('CD own trade.pdf'));

/* 2.516.0 Option B: the audience chip opens a four-choice menu; widening to the homeowner or Everyone asks first */
S('audience menu (2.516.0)');
asBuilder();$("state.activeId='p3'");$('renderDocs()');
const amI=$("P().docs.findIndex(function(d){return d.n==='CD team only.pdf';})");
$(`(function(){window.__amMoves=[];window.__amMv=CloudFiles.move;CloudFiles.move=function(){window.__amMoves.push([].slice.call(arguments));};var d=P().docs[${amI}];d.fileId='doc_am1';d.fileAud='team';return true;})()`);
$("openDocAudMenu("+amI+")");
const amMenu=$("JSON.stringify({open:document.getElementById('choiceScrim').classList.contains('show'),rows:[].slice.call(document.querySelectorAll('#choiceBody [data-choice] .row-title')).map(function(x){return x.textContent;})})");
const amM=JSON.parse(amMenu);
t('2.516.0 the chip opens a menu of the four audiences, and nothing changes yet',amM.open&&amM.rows.join('|')==='Team only|Team + crews|Team + homeowner|Everyone'&&$("P().docs["+amI+"].aud")==='team',amMenu);
$("document.querySelectorAll('#choiceBody [data-choice]')[2].click()");
t('2.516.0 picking Team + homeowner asks first: confirm open, audience and file not moved',$("document.getElementById('confirmScrim').classList.contains('show')")===true&&$("P().docs["+amI+"].aud")==='team'&&$("window.__amMoves.length")===0);
$('ocCancel()');
t('2.516.0 Cancel leaves the audience and the file where they were',$("P().docs["+amI+"].aud")==='team'&&$("window.__amMoves.length")===0&&$("document.getElementById('confirmScrim').classList.contains('show')")===false);
$("pickDocAud("+amI+",'all')");
t('2.516.0 widening to Everyone asks first too',$("document.getElementById('confirmScrim').classList.contains('show')")===true&&$("P().docs["+amI+"].aud")==='team');
$('ocConfirm()');
t('2.516.0 confirming moves it: audience Everyone and the file follows to docs-all',$("P().docs["+amI+"].aud")==='all'&&$("JSON.stringify(window.__amMoves)")===JSON.stringify([[ 'p3','doc_am1','team','all']]),$("JSON.stringify(window.__amMoves)"));
$("P().docs["+amI+"].fileAud='all'");
$("pickDocAud("+amI+",'subs')");
t('2.516.0 narrowing (Everyone to Team + crews) does not ask and changes at once',$("document.getElementById('confirmScrim').classList.contains('show')")===false&&$("P().docs["+amI+"].aud")==='subs');
$("pickDocAud("+amI+",'team')");
t('2.516.0 Team + crews to Team only does not ask',$("document.getElementById('confirmScrim').classList.contains('show')")===false&&$("P().docs["+amI+"].aud")==='team');
$("pickDocAud("+amI+",'subs')");
t('2.516.0 Team only to Team + crews does not ask (homeowner still out)',$("document.getElementById('confirmScrim').classList.contains('show')")===false&&$("P().docs["+amI+"].aud")==='subs');
$("CloudFiles.move=window.__amMv;true");
/* 2.516.0: documents download by name */
t('2.516.0 a document upload names the file (Content-Disposition, inline so a PDF still opens)',$("docDisposition('TEST doc word.docx')")==='inline; filename="TEST doc word.docx"');
t('2.516.0 a non-ASCII name gets RFC 5987 filename*',$("docDisposition('Plän \\u2013 1.pdf')")==="inline; filename=\"Pl_n _ 1.pdf\"; filename*=UTF-8''Pl%C3%A4n%20%E2%80%93%201.pdf",$("docDisposition('Plän \\u2013 1.pdf')"));
t('2.516.0 the upload queue sets it for documents only',$("(function(){var p=state.projects.find(function(p){return p.id==='p3';});p.docs.push({n:'Up name.pdf',fileId:'doc_upn',aud:'subs'});var a=CloudFiles._disp({kind:'docs-subs',id:'doc_upn'}),b=CloudFiles._disp({kind:'photos',id:'doc_upn'});p.docs.pop();return a==='inline; filename=\"Up name.pdf\"'&&b==='';})()")===true);
t('2.516.0 Word and Excel files save with their name, PDFs still open',$("docSavesNotShows({n:'a.docx'})&&docSavesNotShows({n:'b',mime:'application/vnd.ms-excel'})&&!docSavesNotShows({n:'c.pdf',mime:'application/pdf'})")===true);
/* 2.519.0 (Peter's iPhone, 11/23): a document opens inside the tap. The file is fetched first (the builder sheet
   when it opens; a list tap, then a ready toast), and Open shares or saves Word/Excel, or opens a PDF, with nothing
   awaited before it. Never window.open for an Office file. (Replaces the 2.517.0/2.518.0 open checks.) */
{
  $(`(function(){window.__od={keep:{i:idbGetDoc,u:docFileUrl,s:saveBlobAs,o:window.open,f:window.fetch,c:URL.createObjectURL,r:URL.revokeObjectURL,t:toast,ta:toastAction,sa:isStandalonePWA},log:[],ta:null};
    var L=window.__od.log;window.__odBlob={};window.__odUrl={};window.__odFetch='ok';window.__odCan=true;window.__odStand=false;
    idbGetDoc=function(k){return Promise.resolve(window.__odBlob[k]);};
    docFileUrl=function(p,d){return Promise.resolve(window.__odUrl[d.fileId]||null);};
    saveBlobAs=function(b,n){L.push('save:'+n);};
    window.open=function(u){L.push('open:'+u);return {};};
    window.fetch=function(u){L.push('fetch:'+u);if(window.__odFetch==='cors')return Promise.reject(new TypeError('Failed to fetch'));
      if(window.__odFetch==='403')return Promise.resolve({ok:false,status:403});
      if(window.__odFetch==='hang')return new Promise(function(){});
      return Promise.resolve({ok:true,blob:function(){return Promise.resolve(new Blob(['x'],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));}});};
    URL.createObjectURL=function(){return 'blob:sim-guid';};URL.revokeObjectURL=function(){};
    toast=function(m){L.push('toast:'+m);};
    toastAction=function(m,label,fn){L.push('ready:'+m+'/'+label);window.__od.ta=fn;};
    isStandalonePWA=function(){return window.__odStand;};
    Object.defineProperty(navigator,'canShare',{configurable:true,value:function(d){return !!window.__odCan&&!!(d&&d.files&&d.files[0]);}});
    Object.defineProperty(navigator,'share',{configurable:true,value:function(d){L.push('share:'+d.files[0].name+'|'+d.files[0].type);window.__od.shareKeys=Object.keys(d||{}).sort().join(',');return Promise.resolve();}});
    state.session={role:'builder',name:'You'};
    var p=P();p.docs=p.docs||[];
    p.docs.push({n:'TEST2 doc crew.docx',fileId:'doc_odw',aud:'subs',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    p.docs.push({n:'TEST doc everyone.pdf',fileId:'doc_odp',aud:'all',mime:'application/pdf'});
    return true;})()`);
  const prime=setup=>$("window.__od.log.length=0;window.__od.ta=null;DocFetch._c={};DocFetch.WAIT=20000;window.__odBlob={};window.__odUrl={};window.__odFetch='ok';window.__odCan=true;window.__odStand=false;"+setup+";true");
  const settle=()=>new Promise(r=>setTimeout(r,40));
  const LOG=()=>$("window.__od.log.join('|')");
  const ix=n=>$("P().docs.findIndex(function(d){return d.n==='"+n+"';})");
  const W=ix('TEST2 doc crew.docx'),PD=ix('TEST doc everyone.pdf');
  const btn=()=>$("(function(){var b=document.getElementById('docOpenBtn');return b?{t:b.textContent,dis:!!b.disabled,busy:b.getAttribute('aria-busy')}:null;})()");
  const WT="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  /* builder sheet: fetch starts when it opens; Open shares the file under its own name */
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'}");
  $("openDoc("+W+")");const b0=btn();
  t('2.519.0 the builder sheet starts getting the file when it opens: Open waits (disabled, busy), nothing opens',!!b0&&b0.dis&&b0.busy==='true'&&b0.t===$("DOC_OPEN_WORDS.getting")&&LOG().indexOf('open:')<0,JSON.stringify(b0)+' '+LOG());
  await settle();const b1=btn();
  t('2.519.0 when the file is in hand, Open is ready',!!b1&&!b1.dis&&b1.t==='Open'&&LOG()==='fetch:https://store/doc_odw',JSON.stringify(b1)+' '+LOG());
  let r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local miss] Open on a Word file shares it inside the tap, under its own name and type (iPhone share sheet), no window.open',r==='share:TEST2 doc crew.docx|'+WT&&!$("document.getElementById('infoScrim').classList.contains('show')"),r);
  t('ENG-10 the file share carries only the file: no title, text or url (each made its own item in Save to Files, a 19-byte "text 3.txt")',$("window.__od.shareKeys")==='files',$("window.__od.shareKeys"));
  t('ENG-10 every file share in the app passes files only (document share and CSV export)',$("[docShare,_csvShare].every(function(f){var x=String(f);return /share\\(\\{files:\\[(f|file)\\]\\}\\)/.test(x)&&!/files:\\[(f|file)\\],(title|text|url)/.test(x);})"));
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'};window.__odCan=false");$("openDoc("+W+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local miss] where the phone can\'t share it (Android, computers), Open saves it by name inside the tap, no window.open',r==='save:TEST2 doc crew.docx',r);
  prime("window.__odBlob={doc_odw:new Blob(['x'],{type:'"+WT+"'})}");$("openDoc("+W+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local hit] a Word file on this phone goes to the same ready slot and shares without a fetch, no window.open',r==='share:TEST2 doc crew.docx|'+WT,r);
  prime("window.__odCan=false;window.__odBlob={doc_odw:new Blob(['x'],{type:'"+WT+"'})};window.__odUrl={doc_odw:'https://store/doc_odw'}");$("openDoc("+W+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local hit] where the phone can\'t share it, the local copy saves by name, no fetch, no window.open',r==='save:TEST2 doc crew.docx'&&LOG().indexOf('fetch:')<0,r);
  prime("window.__odBlob={doc_odw:new Blob(['x'],{type:'"+WT+"'})}");$("openDocFile(P().id,'doc_odw','');true");await settle();
  r=$("window.__od.log.join('|')");const lh=$("window.__od.log.length=0;window.__od.ta();window.__od.log.join('|')");
  t('2.519.0 [local hit] a list tap on the uploader\'s device offers the ready toast, and that tap shares by name, no fetch, no window.open',r==='toast:'+$("DOC_OPEN_WORDS.getting")+'|ready:TEST2 doc crew.docx is ready/Open'&&lh==='share:TEST2 doc crew.docx|'+WT,r+' '+lh);
  /* a fetch that fails (bucket CORS not set yet): the message, never window.open */
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'};window.__odFetch='cors'");$("openDoc("+W+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  await settle();const rf=LOG();
  t('2.519.0 [local miss, fetch fails] a Word file that can\'t be fetched shows the message, not window.open, and tries again',r==='toast:'+$("DOC_OPEN_WORDS.failed")&&rf.indexOf('fetch:https://store/doc_odw')>0&&rf.indexOf('open:')<0&&!btn().dis,r+' / '+rf);
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'};window.__odFetch='403'");$("openDocFile(P().id,'doc_odw','')");await settle();
  r=LOG();
  t('2.519.0 [local miss, fetch refused] a refused fetch from a list shows the message, not window.open',r.indexOf('toast:'+$("DOC_OPEN_WORDS.failed"))>0&&r.indexOf('open:')<0&&r.indexOf('ready:')<0,r);
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'};window.__odFetch='hang';DocFetch.WAIT=30");$("openDoc("+W+")");await new Promise(r=>setTimeout(r,120));
  const bh=btn();r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local miss, fetch never answers] Open does not hang on loading: it times out to the message, no window.open',!!bh&&!bh.dis&&bh.t==='Open'&&r.indexOf('toast:'+$("DOC_OPEN_WORDS.failed"))===0&&r.indexOf('open:')<0,JSON.stringify(bh)+' '+r);
  $("DocFetch.WAIT=20000;true");
  /* PDF: the link is in hand, so Open calls window.open synchronously inside the tap */
  prime("window.__odBlob={doc_odp:new Blob(['%PDF'],{type:'application/pdf'})};window.__odUrl={doc_odp:'https://store/doc_odp'}");$("openDoc("+PD+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local hit, online] Open on a PDF calls window.open with the storage link inside the tap (no await before it)',r==='open:https://store/doc_odp',r);
  t('2.519.0 docAct has no await (the open, share or save is the tap\'s own)',$("String(docAct).indexOf('await')<0&&String(docShare).indexOf('await')<0&&String(docSheetOpen).indexOf('await')<0&&String(openDocFile).indexOf('await')<0&&String(docAct).indexOf('async')<0")===true);
  prime("window.__odBlob={doc_odp:new Blob(['%PDF'],{type:'application/pdf'})};Object.defineProperty(navigator,'onLine',{configurable:true,get:function(){return false;}})");$("openDoc("+PD+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local hit, offline] in a browser tab, a PDF on this phone opens from the phone',r==='open:blob:sim-guid',r);
  prime("window.__odStand=true;window.__odBlob={doc_odp:new Blob(['%PDF'],{type:'application/pdf'})}");$("openDoc("+PD+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  $("delete navigator.onLine;true");
  t('2.519.0 [local hit, offline] in the home-screen app, a PDF on this phone goes to the share sheet (a blob tab can\'t load there)',r==='share:TEST doc everyone.pdf|application/pdf',r);
  prime("");$("openDoc("+PD+")");await settle();
  r=$("window.__od.log.length=0;document.getElementById('docOpenBtn').click();window.__od.log.join('|')");
  t('2.519.0 [local miss, not uploaded] builder sheet: a file on no device keeps the builder message',r==='toast:File not on this device',r);
  $("closeInfo();true");
  /* crew, homeowner, binder: the tap starts the fetch, a toast offers Open, and that second tap acts */
  prime("window.__odUrl={doc_odw:'https://store/doc_odw'}");
  r=$("window.__od.log.length=0;openDocFile(P().id,'doc_odw','');window.__od.log.join('|')");
  t('2.519.0 a list tap starts getting the file and says so; nothing opens yet',r==='toast:'+$("DOC_OPEN_WORDS.getting"),r);
  $("openDocFile(P().id,'doc_odw','');true");await settle();
  r=LOG();
  t('2.519.0 when it is ready a toast offers Open with the file name (once, however many taps)',r==='toast:'+$("DOC_OPEN_WORDS.getting")+'|fetch:https://store/doc_odw|ready:TEST2 doc crew.docx is ready/Open',r);
  r=$("window.__od.log.length=0;window.__od.ta();window.__od.log.join('|')");
  t('2.519.0 [local miss] the list\'s ready tap shares the Word file under its own name, no window.open',r==='share:TEST2 doc crew.docx|'+WT,r);
  r=$("window.__od.log.length=0;openDocFile(P().id,'doc_odw','');window.__od.log.join('|')");
  t('2.519.0 a file already in hand acts on the first list tap',r==='share:TEST2 doc crew.docx|'+WT,r);
  prime("window.__odUrl={doc_odp:'https://store/doc_odp'}");$("openDocFile(P().id,'doc_odp','');true");await settle();
  r=$("window.__od.log.length=0;window.__od.ta();window.__od.log.join('|')");
  t('2.519.0 [local miss] the list\'s ready tap opens a PDF from storage inside the tap',r==='open:https://store/doc_odp',r);
  prime("");$("openDocFile(P().id,'doc_odp','');true");await settle();
  r=LOG();
  t('2.519.0 [local miss, not uploaded] crew/homeowner/binder keep their not-uploaded-yet message',r.indexOf('toast:File not on this device yet')>0&&r.indexOf('open:')<0,r);
  t('2.519.0 the document open words are Agency\'s final wording (11/23), word for word, with no placeholder marker',
    SRC.indexOf("/* Agency 11/23, word for word. */\nconst DOC_OPEN_WORDS={\n  getting:'Getting the file\\u2026',\n  ready:function(name){return name+' is ready';},\n  open:'Open',\n  failed:'Couldn\\u2019t get this file. Check your connection and try again.'\n};")>=0
    &&$("DOC_OPEN_WORDS.getting")==='Getting the file\u2026'&&$("DOC_OPEN_WORDS.ready('TEST2 doc crew.docx')")==='TEST2 doc crew.docx is ready'&&$("DOC_OPEN_WORDS.open")==='Open'
    &&$("DOC_OPEN_WORDS.failed")==='Couldn\u2019t get this file. Check your connection and try again.'
    &&!/DOC_OPEN_WORDS=\{[^}]*placeholder/.test(SRC)&&SRC.indexOf("const DOC_OPEN_WORDS={   /* placeholder")<0);
  $(`(function(){var k=window.__od.keep;idbGetDoc=k.i;docFileUrl=k.u;saveBlobAs=k.s;window.open=k.o;window.fetch=k.f;if(k.c)URL.createObjectURL=k.c;else delete URL.createObjectURL;URL.revokeObjectURL=k.r||function(){};toast=k.t;toastAction=k.ta;isStandalonePWA=k.sa;   /* the blob tab's 60s revoke timer still fires later */
    delete navigator.share;delete navigator.canShare;DocFetch._c={};
    var p=P();p.docs=p.docs.filter(function(d){return d.fileId!=='doc_odw'&&d.fileId!=='doc_odp';});delete window.__od;return true;})()`);
}
/* 2.519.0: the service worker passes storage files, download links and Firebase token/data calls to the network */
{
  const vm=require('vm');const swSrc=fs.readFileSync(path.join(__dirname,'sw.js'),'utf8');
  const L={};const sw={location:{origin:'https://siteplumb.com'},addEventListener:(k,f)=>{L[k]=f;},skipWaiting(){},clients:{claim(){}},registration:{showNotification(){}}};
  const ctx={self:sw,URL,Response:function(){},caches:{match:()=>Promise.resolve(undefined),open:()=>Promise.resolve({put(){},addAll(){}}),keys:()=>Promise.resolve([])},
    fetch:()=>Promise.resolve({clone(){return this;}}),importScripts(){},setTimeout,console:{log(){},warn(){},error(){}},firebase:undefined,location:sw.location};
  ctx.self=Object.assign(sw,{});vm.createContext(ctx);
  try{vm.runInContext(swSrc,ctx);}catch(e){}
  const hit=u=>{let used=false;L.fetch({request:{method:'GET',url:u,mode:'cors'},respondWith(){used=true;}});return used;};
  const store=['https://firebasestorage.googleapis.com/v0/b/plumb-467a0.firebasestorage.app/o/live%2Fsites%2Fx%2Fdocs-subs%2Fdoc_a?alt=media&token=t',
    'https://firebasestorage.googleapis.com/v0/b/plumb-467a0.firebasestorage.app/o/live%2Fsites%2Fx%2Fdocs-subs%2Fdoc_a',
    'https://plumb-467a0.firebasestorage.app/x','https://securetoken.googleapis.com/v1/token?key=k','https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?x=1'];
  t('2.519.0 sw.js: storage files, download links and Firebase token/data calls are never cached (no respondWith)',!!L.fetch&&store.every(u=>!hit(u)),store.map(hit).join());
  t('2.519.0 sw.js: everything else is unchanged (fonts, the app shell, same-origin assets still go through the cache)',!!L.fetch&&hit('https://fonts.googleapis.com/css2?family=X')&&hit('https://siteplumb.com/app/index.html')&&hit('https://siteplumb.com/app/manifest.json')&&hit('https://siteplumb.com/app/p.html?token=abc'));
  t('2.519.0 sw.js: a new CACHE drops the old one (and the storage entries it held) on activate',/const CACHE = 'plumb-v\d+\.\d+\.\d+';/.test(swSrc)&&swSrc.indexOf("keys.filter(k => k !== CACHE).map(k => caches.delete(k))")>=0);
}
$(`(function(){var p=state.projects.find(function(p){return p.id==='p3';});p.docs=p.docs.filter(function(d){return !/^CD /.test(d.n);});p.docHidden['${CD_TR}']=(p.docHidden['${CD_TR}']||[]).filter(function(n){return n!=='CD hidden.pdf';});return true;})()`);

/* ════ 6 · NOTIFICATION AUDIENCE MATRIX (real _audMatch under every identity) ════ */
S('notify audience');
const AM=(aud,pid)=>$("Notify._audMatch('"+aud+"',state.projects.find(p=>p.id==='"+pid+"')||{})");
asBuilder();
t('builder aud → builder yes',AM('builder','p1')===true);
t('sub aud → builder no',AM('sub:Timberline Framing','p1')===false);
asSub('Timberline Framing');
t('sub aud → right sub yes',AM('sub:Timberline Framing','p1')===true);
t('sub aud → wrong sub no',(()=>{asSub('Ironhill Excavating');return AM('sub:Timberline Framing','p1')===false;})());
asSub('Timberline Framing');
t('trade aud → member of trade yes',AM('trade:framing','p1')===true);
t('trade aud → other trade no',AM('trade:elec','p1')===false);
t('builder aud → sub no',AM('builder','p1')===false);
asClient('p1');
t('client aud → right site yes',AM('client','p1')===true);
t('client aud → wrong site no',AM('client','p2')===false);
// display layer: a builder-audience notice never renders in a sub session (v2.150.18)
$("Notify.push('bk:simx:ok','Timberline confirmed — Sim','win',{pid:'p1',view:'build'},'builder')");
asSub('Ironhill Excavating');
t('builder-aud bk notice hidden from sub list',!$('noticeRecentHTML()').includes('Timberline confirmed'));
asBuilder();
t('same notice visible to builder',$('noticeRecentHTML()').includes('Timberline confirmed'));

/* ════ 7 · CROSS-SITE CLIENT ISOLATION ════ */
S('client isolation');
cl=clientHTML('p4','home');
t('Maple client sees own address',cl.includes('92 Maple Court'));
t('Maple client sees no Whitaker bleed',!cl.includes('Whitaker'));
cl=clientHTML('p4','docs');
t('Maple docs ≠ Whitaker docs',!cl.includes('Lien Waivers'));


/* ════ 8 · SITE-CREATION WIZARD (real modal + saveNewSite) ════ */
S('site wizard');
asBuilder();
const nProj0=$('state.projects.length');
$('openNewSite()');
t('wizard opens', el('newSiteScrim').classList.contains('show'));
setVal('nsName','');setVal('nsStreet','');setVal('nsCity','');
$('saveNewSite()');
t('empty save rejected', $('state.projects.length')===nProj0);
setVal('nsName','Sim Test Build');setVal('nsStreet','12 Harbor Ln');setVal('nsCity','Springfield');
$('saveNewSite()');
t('site created', $('state.projects.length')===nProj0+1, $('state.projects.length'));
const newPid=$('state.projects[state.projects.length-1].id');
t('fresh scaffolding (street, no permits/sel, nextId 100)',
  $("JSON.stringify((p=>[p.street,(p.permits||[]).length,(p.selections||[]).length,p.nextId])(state.projects.find(x=>x.id==='"+newPid+"')))")
  ===JSON.stringify(['12 Harbor Ln',0,0,100]));
t('wizard navigates to the new site', $('state.activeId')===newPid, $('state.activeId'));

/* ════ 9 · PERMITS LIFECYCLE (prompt-driven add + status walk on the wizard site) ════ */
S('permits');
$('addPermit()');
t('add-permit prompt opens', el('promptScrim').classList.contains('show'));
promptOK('Electrical Permit');
t('permit added as Not started',
  $("JSON.stringify((P().permits||[]).map(x=>[x.name,x.status]))")===JSON.stringify([['Electrical Permit','Not started']]));
for(const st of ['Applied','Approved','Issued','Closed']){
  $("setPermit(0,'"+st+"')");
  t('permit → '+st, $("P().permits[0].status")===st, $("P().permits[0].status"));
}

/* ════ 10 · INSPECTIONS LIFECYCLE (p2 roughin, INSP_NEXT chain, 3-cycle returns to start) ════ */
S('inspections');
asBuilder();$("state.activeId='p2'");
const INSPC={pending:'scheduled',scheduled:'passed',passed:'pending'};
const insp0=$("inspOf('roughin')");
let prevI=insp0;
for(let k=0;k<3;k++){
  $("cycleInspection('roughin')");
  const nowI=$("inspOf('roughin')");
  t('inspection step '+(k+1)+' follows INSP_NEXT', nowI===(INSPC[prevI]||'pending'), prevI+'→'+nowI);
  prevI=nowI;
}
t('3 cycles return inspection to seed state', $("inspOf('roughin')")===insp0);

/* ════ 11 · INVOICE CREATION (real compose picker: custom line, draft→edit→pick→send) ════ */
S('invoice creation');
asBuilder();$("state.activeId='p1'");
const nInv0=$("(P().invoices||[]).length");
$('invCompose()');
t('compose mode entered', $('invMode')==='compose');
setVal('invTitle2','Change order 7');setVal('invExLabel','Extra footing drain');setVal('invExAmount','450');
$('invSave(true)');
t('draft saved', $("(P().invoices||[]).length")===nInv0+1 && $("P().invoices[P().invoices.length-1].status")==='draft');
t('draft total is the custom line', Math.abs($("P().invoices[P().invoices.length-1].total")-450)<0.01);
const draftId=$("P().invoices[P().invoices.length-1].id");
$("invCompose('"+draftId+"')");
const pickable=JSON.parse($("JSON.stringify(composeSelections(P()).map(x=>x.id))"));
if(pickable.length)$('invTogglePick('+JSON.stringify(pickable[0])+')');
setVal('invTitle2','Change order 7');setVal('invExLabel','Extra footing drain');setVal('invExAmount','450');
$('invSave(false)');
const sentInv=JSON.parse($("JSON.stringify(P().invoices[P().invoices.length-1])"));
t('send assigns number + sent status', sentInv.status==='sent'&&!!sentInv.no, JSON.stringify([sentInv.no,sentInv.status]));
t('sent invoice needs homeowner OK', $("invNeedsOK(P().invoices[P().invoices.length-1])")===true);

/* 2.535.0: the Invoice total follows the custom line while it is typed, and the sheet owns the swipe */
$('invCompose()');
const liveTot=()=>$("document.getElementById('invTotalLive').textContent");
const typeIn=(id,v)=>{setVal(id,v);$("document.getElementById('"+id+"').dispatchEvent(new Event('input',{bubbles:true}))");};
t('2.535.0 live total: starts at $0.00 with nothing typed', liveTot()==='$0.00', liveTot());
typeIn('invExLabel','Live total line');
$("window.__exEl=document.getElementById('invExAmount');true");
t('2.535.0 live total: a label alone adds nothing yet', liveTot()==='$0.00', liveTot());
typeIn('invExAmount','1');
t('2.535.0 live total: $1 typed in the custom line shows $1.00 before any save', liveTot()==='$1.00', liveTot());
typeIn('invExAmount','12.5');
t('2.535.0 live total: it keeps following each keystroke', liveTot()==='$12.50', liveTot());
setVal('invExKind','credit');$("document.getElementById('invExKind').dispatchEvent(new Event('change',{bubbles:true}))");
t('2.535.0 live total: switching to Credit flips it', liveTot()==='-$12.50'||liveTot()==='−$12.50', liveTot());
setVal('invExKind','charge');$("document.getElementById('invExKind').dispatchEvent(new Event('change',{bubbles:true}))");
t('2.535.0 live total: typing does not redraw the sheet (the box and keyboard stay)', $("document.getElementById('invExAmount')===window.__exEl&&document.getElementById('invExAmount').value==='12.5'"));
typeIn('invExAmount','1');setVal('invTitle2','Live total check');
$('invSave(true)');
t('2.535.0 live total: Save as draft keeps $1.00 (what the sheet showed is what is saved)', Math.abs($("P().invoices[P().invoices.length-1].total")-1)<0.001&&$("P().invoices[P().invoices.length-1].items[0].amount")===1);
$("(function(){var v=P().invoices[P().invoices.length-1];P().invoices.pop();_invDraft=null;invMode='list';renderInvoices();})()");
/* 2.538.0: one shared scroll guard for every sheet (replaces the invoice-only InvLock of 2.535.0 / 2.537.0). Never cancel a swipe that starts inside something that scrolls (iOS bounces it, at the edge too); cancel a swipe that starts on something that cannot scroll (dim area, title, foot). */
{const H=fs.readFileSync(path.join(__dirname,'plumb.html'),'utf8');
 t('2.538.0 scroll: no invoice-only lock is left (InvLock and the #invScrim scroll rules are gone)', !/InvLock/.test(H)&&!/body:has\(#invScrim\.show\) main/.test(H)&&!/#invScrim,#invScrim \.sheet,#invScrim \.sheet-body\{overscroll-behavior/.test(H));
 t('2.538.0 scroll: one shared rule gives every sheet scroller and card overscroll-behavior:contain', /\.sheet-body,\.pmodal\{overscroll-behavior:contain;\}/.test(H));
 t('2.538.0 scroll: the sheet body is a scroller (so the swipe has somewhere to go)', /\.sheet-body\{[^}]*overflow-y:auto/.test(H)&&/id="invScrim"[\s\S]{0,400}class="sheet-body"/.test(H));
 t('2.538.0 scroll: a touchmove listener that can cancel (passive false) is added and removed with the sheets', /addEventListener\('touchmove',onMove,\{passive:false\}\)/.test(H)&&/removeEventListener\('touchmove',onMove,\{passive:false\}\)/.test(H));
 t('2.538.0 scroll: the saved page position is put back when the last sheet closes', /m\.scrollTop=top/.test(H));
 t('2.538.0 scroll: the guard never looks at scrollTop (no dead edge: a swipe inside a scroller is never cancelled)', !/scrollTop[^;\n]*clientHeight[^;\n]*scrollHeight/.test((H.match(/const SheetLock=[\s\S]*?try\{SheetLock\.init/)||[''])[0].replace(/m\.scrollTop[^\n]*/g,'')));
 t('2.538.0 scroll: the guard stays out of the tour', /document\.getElementById\('tourCatch'\)\)return;[^\n]*never over the tour/.test(H));
 t('2.538.0 scroll: resetModalScroll puts the real scroller (.sheet-body) back to the top too', /querySelectorAll\('\.pmodal,\.sheet,\.sheet-body,\.info-body'\)/.test(H));
 /* a stand-in for a real scroller: jsdom has no layout, so give the element a taller content box */
 $("window._mkScroll=function(el){el.style.overflowY='auto';Object.defineProperty(el,'scrollHeight',{configurable:true,get:()=>1000});Object.defineProperty(el,'clientHeight',{configurable:true,get:()=>300});};window._mv=function(el){var e=new Event('touchmove',{bubbles:true,cancelable:true});e.touches=[{clientX:10,clientY:50}];el.dispatchEvent(e);return e.defaultPrevented;};window._shut=function(){document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});SheetLock.sync();};true");
 const SHEETS_TESTED=['settingsScrim','peopleScrim','houseScrim','budgetScrim','invScrim','logPickScrim','bkScrim'];
 for(const id of SHEETS_TESTED){
  const r=$("(function(){var s=document.getElementById('"+id+"');if(!s)return null;window._shut();s.classList.add('show');SheetLock.sync();"
   +"var body=s.querySelector('.sheet-body')||s.querySelector('#houseBody')||s.querySelector('.pmodal');var head=s.querySelector('.sheet-head,h2,h3,h4');var foot=s.querySelector('.sheet-foot,.leave-bar,.action-bar');"
   +"window._mkScroll(body);var o={on:SheetLock.isOn(),scrim:window._mv(s),title:head?window._mv(head):'none',foot:foot?window._mv(foot):'none'};"
   +"body.scrollTop=0;o.top=window._mv(body);var k=body.querySelector('p,div,span,button,label,li')||body;o.inner=window._mv(k);"
   +"var ta=document.createElement('textarea');body.appendChild(ta);o.ta=window._mv(ta);var inp=document.createElement('input');body.appendChild(inp);o.inp=window._mv(inp);ta.remove();inp.remove();"
   +"body.style.overflowY='';delete body.scrollHeight;delete body.clientHeight;window._shut();o.off=SheetLock.isOn();o.afterClose=window._mv(s);return o;})()");
  t('2.538.0 scroll ('+id+'): lock turns on with the sheet', r&&r.on===true);
  t('2.538.0 scroll ('+id+'): a swipe starting on the dim area is cancelled', r&&r.scrim===true);
  t('2.538.0 scroll ('+id+'): a swipe starting on the title is cancelled (or the sheet has no title row)', r&&(r.title===true||r.title==='none'));
  t('2.538.0 scroll ('+id+'): a swipe starting on the foot is cancelled (or the sheet has no foot)', r&&(r.foot===true||r.foot==='none'));
  t('2.538.0 scroll ('+id+'): a swipe starting inside the scroller is not cancelled, so iOS bounces it (top, and inner content)', r&&r.top===false&&r.inner===false);
  t('2.538.0 scroll ('+id+'): a swipe starting in a text box or textarea is never cancelled', r&&r.ta===false&&r.inp===false);
  t('2.538.0 scroll ('+id+'): lock is off and swipes are left alone once the sheet closes', r&&r.off===false&&r.afterClose===false);
 }
 /* the bounce fix: at the very end of the sheet (scrollTop at max) a swipe inside the scroller is still not cancelled */
 {const r=$("(function(){window._shut();var s=document.getElementById('invScrim');s.classList.add('show');SheetLock.sync();var b=s.querySelector('.sheet-body');window._mkScroll(b);b.scrollTop=700;var at=window._mv(b);b.scrollTop=0;var t0=window._mv(b);var d=s.querySelector('.sheet-head');window._mv(d);var after=window._mv(b);b.style.overflowY='';delete b.scrollHeight;delete b.clientHeight;window._shut();return {at:at,t0:t0,after:after};})()");
  t('2.538.0 scroll (bounce): a swipe inside the sheet is not cancelled at the bottom, at the top, or right after a swipe on the title', r.at===false&&r.t0===false&&r.after===false);}
 /* a sheet with nothing to scroll: its swipe is cancelled, so the page cannot latch */
 {const r=$("(function(){window._shut();var s=document.getElementById('settingsScrim');s.classList.add('show');SheetLock.sync();var b=s.querySelector('.sheet-body');var o=window._mv(b);window._shut();return o;})()");
  t('2.538.0 scroll (short sheet): a swipe on a sheet with nothing to scroll is cancelled (no bounce, no page latch)', r===true);}
 /* a confirm stacked over a sheet */
 {const r=$("(function(){window._shut();var inv=document.getElementById('invScrim'),c=document.getElementById('confirmDelScrim');inv.classList.add('show');SheetLock.sync();c.classList.add('show');SheetLock.sync();var o={both:SheetLock.isOn(),confirmDim:window._mv(c)};c.classList.remove('show');SheetLock.sync();o.stillOn=SheetLock.isOn();o.invDim=window._mv(inv);window._shut();o.off=SheetLock.isOn();return o;})()");
  t('2.538.0 scroll (confirm over a sheet): the confirm dim area is cancelled, and the lock stays on until the last sheet closes', r.both===true&&r.confirmDim===true&&r.stillOn===true&&r.invDim===true&&r.off===false);}
 /* tour: the guard never cancels while the tour catch layer is up */
 {const r=$("(function(){window._shut();var s=document.getElementById('settingsScrim');s.classList.add('show');SheetLock.sync();var c=document.createElement('div');c.id='tourCatch';document.body.appendChild(c);var o=window._mv(s);c.remove();window._shut();return o;})()");
  t('2.538.0 scroll (tour): a swipe is left alone while the tour catch layer is up', r===false);}
 /* pinch: two fingers are never cancelled */
 {const r=$("(function(){window._shut();var s=document.getElementById('settingsScrim');s.classList.add('show');SheetLock.sync();var e=new Event('touchmove',{bubbles:true,cancelable:true});e.touches=[{clientX:1,clientY:1},{clientX:2,clientY:2}];s.dispatchEvent(e);var pinch=e.defaultPrevented;window._shut();return {pinch:pinch};})()");
  t('2.538.0 scroll (pinch): a two finger touch is not cancelled by the guard', r.pinch===false);}
 /* page position: saved when the first sheet opens, put back when the last closes (same page only) */
 {const r=$("(function(){window._shut();var m=document.querySelector('main');var v=0;Object.defineProperty(m,'scrollTop',{configurable:true,get:()=>v,set:x=>{v=x;}});v=150;var a=document.getElementById('settingsScrim'),b=document.getElementById('peopleScrim');a.classList.add('show');SheetLock.sync();b.classList.add('show');SheetLock.sync();v=40;b.classList.remove('show');SheetLock.sync();var mid=v;a.classList.remove('show');SheetLock.sync();var end=v;delete m.scrollTop;return {mid:mid,end:end};})()");
  t('2.538.0 scroll (position): the page spot is put back only when the last sheet closes', r.mid===40&&r.end===150);}
}
/* 2.539.0: the same guard for Field Notes / New entry, Calendar and Schedule, the house pages behind each house sheet tile, and swipes that start on a text box. */
{const H=fs.readFileSync(path.join(__dirname,'plumb.html'),'utf8');
 asBuilder();
 /* a touch story: start, one move, end. Returns whether the move was cancelled. */
 $("window._sw=function(el,x0,y0,x1,y1,later){var mk=function(t,x,y){var e=new Event(t,{bubbles:true,cancelable:true});e.touches=t==='touchend'?[]:[{clientX:x,clientY:y}];e.changedTouches=[{clientX:x,clientY:y}];return e};el.dispatchEvent(mk('touchstart',x0,y0));var dn=Date.now;if(later)Date.now=function(){return dn()+later;};var m=mk('touchmove',x1,y1);el.dispatchEvent(m);Date.now=dn;el.dispatchEvent(mk('touchend',x1,y1));return m.defaultPrevented;};window._unScroll=function(b){b.style.overflowY='';delete b.scrollHeight;delete b.clientHeight;};true");
 /* ── A. pages and nested lists (CSS) ── */
 t('2.539.0 scroll: the root overscroll rule is unchanged (no html rule: pull to refresh in a Safari tab is not touched)', !/\nhtml\{overscroll-behavior/.test(H));
 t('2.539.0 scroll: crew, homeowner and calendar pages, the guest packet and sign-in keep their swipe (contain)', /\.sv-body,#guestScrim,\.login\{overscroll-behavior:contain;\}/.test(H));
 t('2.539.0 scroll: lists inside sheets hand off to the sheet at their end (no contain on .idle-scroll or .jc-feed-box)', /\.idle-scroll\{[^}]*overflow-y:auto/.test(H)&&!/\.idle-scroll\{[^}]*overscroll-behavior/.test(H)&&/\.jc-feed-box\{[^}]*overflow-y:auto/.test(H)&&!/\.jc-feed-box\{[^}]*overscroll-behavior/.test(H));
 t('2.539.0 scroll: the Choose list is the only scroller in its sheet and keeps contain', /\.ss-list\{[^}]*overscroll-behavior:contain/.test(H));
 /* ── 1. Field Notes / New entry: fixed title and buttons, a scrolling middle, docked, no dismiss from a pull on the body ── */
 {const r=$("(function(){window._shut();try{closeSheet();}catch(e){}var o={};var sh=document.getElementById('sheet');"
   +"o.shape=!!document.querySelector('#sheet > .sheet-head #sheetTitle')&&!!document.querySelector('#sheet > #sheetBody.sheet-body #drop')&&!!document.querySelector('#sheet > #sheetBody #caption')&&!!document.querySelector('#sheet > .sheet-foot #saveBtn')&&!document.querySelector('#sheetBody .sheet-foot');"
   +"openFieldNote();SheetLock.sync();o.title=document.getElementById('sheetTitle').textContent;o.on=SheetLock.isOn();o.cancel=document.getElementById('sheetCancelBtn').textContent;"
   +"o.order=!!document.querySelector('#sheetBody > #fieldKindChips')&&!!document.querySelector('#sheetBody > #caption');"
   +"var b=document.getElementById('sheetBody'),hd=sh.querySelector('.sheet-head'),ft=sh.querySelector('.sheet-foot');"
   +"o.head=window._sw(hd,100,40,100,240);o.foot=window._sw(ft,100,600,100,300);"
   +"o.pullDown=window._sw(b,100,400,100,640);o.stillOpen=sh.classList.contains('show')&&document.getElementById('scrim').classList.contains('show');o.tf=sh.style.transform;"
   +"o.pullUp=window._sw(b,100,600,100,300);o.docked=sh.style.transform==='';"
   +"window._mkScroll(b);o.midScroll=window._sw(b,100,500,100,300);b.scrollTop=700;o.atBottom=window._sw(b,100,500,100,300);b.scrollTop=0;o.atTop=window._sw(b,100,300,100,500);window._sw(hd,100,40,100,240);o.afterHead=window._sw(b,100,500,100,300);window._unScroll(b);"
   +"o.gripClose=(function(){window._sw(sh.querySelector('.grip-hit'),100,2,100,200);return !sh.classList.contains('show');})();"
   +"try{closeSheet();}catch(e){}SheetLock.sync();o.off=SheetLock.isOn();return o;})()");
  t('2.539.0 Field Notes: the sheet is grip, fixed title, one scrolling body (sheetBody) and a fixed foot', r.shape===true,JSON.stringify(r));
  t('2.539.0 Field Notes: opens with its own title and the shared lock on', r.title==='Field Notes'&&r.on===true,JSON.stringify(r));
  t('2.539.0 Field Notes: the note-first order still works inside the body', r.order===true);
  t('2.539.0 Field Notes: a swipe on the title or the buttons is cancelled (the page behind cannot move)', r.head===true&&r.foot===true,JSON.stringify(r));
  t('2.539.0 Field Notes: a pull down on the body (nothing to scroll) does not dismiss or move the sheet', r.pullDown===true&&r.stillOpen===true&&r.tf==='',JSON.stringify(r));
  t('2.539.0 Field Notes: a pull up (nothing to scroll) is cancelled, so the sheet stays docked at the bottom', r.pullUp===true&&r.docked===true,JSON.stringify(r));
  t('2.539.0 Field Notes: when the body scrolls, a swipe in it is not cancelled (middle, bottom edge, top edge, after a title swipe), so iOS bounces it', r.midScroll===false&&r.atBottom===false&&r.atTop===false&&r.afterHead===false,JSON.stringify(r));
  t('2.539.0 Field Notes: the grip still closes it with a pull down, the same as every other sheet, and the lock goes off', r.gripClose===true&&r.off===false,JSON.stringify(r).slice(150));}
 t('2.539.0 Field Notes: swipe down to close is armed only from the grip or the top 28px (no scrollTop test, no arm on the body)', /capture sheet: swipe down to dismiss[\s\S]{0,700}var grip=sheet\.querySelector\('\.grip-hit'\)[\s\S]{0,300}<=28\)\{startY=curY=t\.clientY;armed=true;\}/.test(H)&&!/if\(sheet\.scrollTop>0\)\{dragging=false;return;\}/.test(H));
 /* ── 2. Calendar and Schedule: fixed head (and tabs), scrolling month, fixed foot ── */
 {const r=$("(function(){window._shut();var o={};_houseResume=null;calSiteFilter='all';openCal();SheetLock.sync();var cv=document.getElementById('calview');"
   +"o.title=document.getElementById('calHdrT').textContent;o.foot=document.getElementById('calDoneBtn').textContent.trim();var tb=document.getElementById('calTabs');o.tabs=tb.textContent;o.tabsInBody=!!document.querySelector('#calBody .cal-ctrl');"
   +"o.tabsFixed=tb.parentNode===cv&&tb.previousElementSibling&&tb.previousElementSibling.classList.contains('sv-head')&&tb.nextElementSibling&&tb.nextElementSibling.id==='calBody';"
   +"o.page=SheetLock.pageOn();o.on=SheetLock.isOn();var b=document.getElementById('calBody');"
   +"o.head=window._sw(cv.querySelector('.sv-head'),100,60,100,300);o.tabSw=window._sw(tb.querySelector('.chip')||tb,100,150,100,400);o.footSw=window._sw(document.getElementById('calFoot'),100,650,100,300);o.btnSw=window._sw(document.getElementById('calDoneBtn'),100,650,100,300);"
   +"o.short=window._sw(b,100,400,100,200);window._mkScroll(b);o.mid=window._sw(b,100,400,100,200);b.scrollTop=700;o.bottom=window._sw(b,100,400,100,200);b.scrollTop=0;o.top=window._sw(b,100,300,100,500);window._sw(document.getElementById('calFoot'),100,650,100,300);o.afterFoot=window._sw(b,100,400,100,200);window._unScroll(b);"
   +"var c=document.createElement('div');c.id='tourCatch';document.body.appendChild(c);o.tour=window._sw(cv.querySelector('.sv-head'),100,60,100,300);c.remove();"
   +"cv.classList.remove('show');SheetLock.sync();o.pageOff=SheetLock.pageOn();o.lockOff=SheetLock.isOn();"
   /* Schedule: the same view opened from a house tile */
   +"var pid=String(state.projects[0].id);_houseResume=pid;calSiteFilter=pid;openCal();SheetLock.sync();o.sTitle=document.getElementById('calHdrT').textContent;o.sFoot=document.getElementById('calDoneBtn').textContent.trim();o.sTabs=document.getElementById('calTabs').innerHTML;o.sPrimary=(document.querySelector('#calBody .btn-primary')||{}).textContent;"
   +"o.sHead=window._sw(cv.querySelector('.sv-head'),100,60,100,300);o.sFootSw=window._sw(document.getElementById('calFoot'),100,650,100,300);"
   +"cv.classList.remove('show');_houseResume=null;calSiteFilter='all';SheetLock.sync();return o;})()");
  t('2.539.0 Calendar: from Settings the title is Schedule (2.540.0), the way out says Done, and the tabs All houses / One house / Free crews', r.title==='Schedule'&&r.foot==='Done'&&/All houses/.test(r.tabs)&&/Free crews/.test(r.tabs),JSON.stringify(r).slice(0,300));
  t('2.539.0 Calendar: the tabs sit in the fixed head (between the title and the scrolling month), not in the month body', r.tabsFixed===true&&r.tabsInBody===false,JSON.stringify(r).slice(0,300));
  t('2.539.0 Calendar: the page guard and the page spot lock are on while it is open', r.page===true&&r.on===true);
  t('2.539.0 Calendar: a swipe on the title, the tabs, the bottom bar or Done is cancelled (the bar cannot lift, the page behind cannot move)', r.head===true&&r.tabSw===true&&r.footSw===true&&r.btnSw===true,JSON.stringify(r).slice(0,300));
  t('2.539.0 Calendar: a short month with nothing to scroll is cancelled; a month that scrolls is not (middle, bottom, top, after a bottom bar swipe)', r.short===true&&r.mid===false&&r.bottom===false&&r.top===false&&r.afterFoot===false,JSON.stringify(r).slice(0,300));
  t('2.539.0 Calendar: the guard stays out of the tour, and is off once the calendar closes', r.tour===false&&r.pageOff===false&&r.lockOff===false,JSON.stringify(r).slice(0,300));
  t('2.539.0 Schedule: the same view from a house says Schedule, the way out says Back (2.554.0, was House), the tab row is there (2.540.0), Schedule a crew is still there', r.sTitle==='Schedule'&&r.sFoot==='Back'&&/All houses/.test(r.sTabs)&&/Free crews/.test(r.sTabs)&&/Schedule a crew/.test(r.sPrimary||''),JSON.stringify(r).slice(0,300));
  t('2.539.0 Schedule: a swipe on the title or the bottom bar is cancelled', r.sHead===true&&r.sFootSw===true);}
 /* ── 3. every house sheet tile Peter circled: fixed header, scrolling middle, fixed House bar ── */
 const viewWas=$("(document.querySelector('main .view.active')||{}).id||''");
 {const r=JSON.parse($("(function(){window._shut();var out={};var pid=String(state.projects[0].id);var m=document.querySelector('main'),hd=document.querySelector('header'),bar=document.getElementById('deskBar');"
   +"var doors={cal:'Schedule',sel:'Selections',progress:'Progress',log:'Daily log',photos:'Photos',docs:'Documents',permits:'Permits',crews:'Crews on this house',items:'Open items'};"
   +"Object.keys(doors).forEach(function(d){var o={};try{nyOpenHouse(pid);var btn=document.querySelector('#houseScrim [data-door=\"'+d+'\"]');o.tile=btn?btn.querySelector('.k').textContent:null;if(!btn){out[d]=o;return;}btn.click();SheetLock.sync();"
   +"if(d==='cal'){var cv=document.getElementById('calview');o.open=cv.classList.contains('show');o.label=document.getElementById('calDoneBtn').textContent.trim();var B=document.getElementById('calBody');o.head=window._sw(cv.querySelector('.sv-head'),100,60,100,300);o.foot=window._sw(document.getElementById('calFoot'),100,650,100,300);window._mkScroll(B);o.mid=window._sw(B,100,400,100,200);B.scrollTop=700;o.edge=window._sw(B,100,400,100,200);window._unScroll(B);closeCal();}"
   +"else{o.open=document.body.classList.contains('on-house-desk');o.label=document.getElementById('deskBack').textContent.trim();o.fixed=!m.contains(hd)&&!m.contains(bar)&&!hd.contains(m);"
   +"o.head=window._sw(hd,100,60,100,300);o.foot=window._sw(bar,100,650,100,300);o.btn=window._sw(document.getElementById('deskBack'),100,650,100,300);o.short=window._sw(m.querySelector('.view.active')||m,100,400,100,200);"
   +"window._mkScroll(m);o.mid=window._sw(m.querySelector('.view.active')||m,100,400,100,200);m.scrollTop=700;o.edge=window._sw(m,100,400,100,200);m.scrollTop=0;o.top=window._sw(m,100,300,100,500);window._sw(bar,100,650,100,300);o.after=window._sw(m,100,400,100,200);window._unScroll(m);backToHouse();}"
   +"SheetLock.sync();o.back=document.getElementById('houseScrim').classList.contains('show');o.deskOff=!document.body.classList.contains('on-house-desk');}catch(e){o.err=String(e);}out[d]=o;});"
   +"document.getElementById('houseScrim').classList.remove('show');_houseResume=null;try{exitHouseDesk();}catch(e){}SheetLock.sync();out._pageOff=SheetLock.pageOn();out._shellHeader=window._sw(document.querySelector('header'),100,60,100,300);return JSON.stringify(out);})()"));
  const DOORS={cal:'Schedule',sel:'Selections',progress:'Progress',log:'Daily log',photos:'Photos',docs:'Documents',permits:'Permits',crews:'Crews on this house',items:'Open items'};
  const HOUSE_STREET0=$("houseStreetShort(state.projects[0])");
  for(const d of Object.keys(DOORS)){const o=r[d]||{};const nm=DOORS[d];
   t('2.539.0 house page ('+nm+'): the tile is on the house sheet and opens its page, the way out says '+(d==='cal'?'Back':'the street')+' (2.554.0, was House)', o.tile===nm&&o.open===true&&o.label===(d==='cal'?'Back':HOUSE_STREET0),JSON.stringify(o));
   t('2.539.0 house page ('+nm+'): a swipe on the header or the House bar is cancelled (header fixed, bar cannot lift, page behind cannot move)', o.head===true&&o.foot===true&&(d==='cal'||o.btn===true)&&(d==='cal'||o.fixed===true),JSON.stringify(o));
   t('2.539.0 house page ('+nm+'): a swipe in the middle is left to the page scroller, at the edge too (bounce)', o.mid===false&&o.edge===false&&(d==='cal'||(o.top===false&&o.after===false&&o.short===true)),JSON.stringify(o));
   t('2.539.0 house page ('+nm+'): House goes back to the house sheet and the house page mode ends', o.back===true&&o.deskOff===true,JSON.stringify(o));}
  t('2.539.0 house pages: the page guard is off after House, and the builder shell header is left alone again', r._pageOff===false&&r._shellHeader===false,JSON.stringify([r._pageOff,r._shellHeader]));}

 /* ── 2.540.0: House comes back to the exact spot on the house sheet; Schedule is one title and one tab row ── */
 {$("(function(){window._shut();_houseResume=null;try{exitHouseDesk();}catch(e){}window._h5={};var o=window._h5;var pid=String(state.projects[0].id);o.pid=pid;"
   +"nyOpenHouse(pid);var sb=document.querySelector('#houseScrim .sheet-body');var hb=document.getElementById('houseBody');o.same=scrollEl('house')===sb;o.notBody=scrollEl('house')!==hb;o.bodyInSheet=sb.contains(hb)&&hb.id==='houseBody';"
   +"sb.scrollTop=420;document.querySelector('#houseScrim [data-door=\"progress\"]').click();o.saved=_keepScrollY.house;o.door=_houseDoor;"
   +"sb.scrollTop=0;backToHouse();o.after=sb.scrollTop;o.open=document.getElementById('houseScrim').classList.contains('show');return true;})()");
  await new Promise(r=>setTimeout(r,120));
  const r=$("(function(){var o=window._h5;var sb=document.querySelector('#houseScrim .sheet-body');o.later=sb.scrollTop;return o;})()");
  t('2.540.0 House spot: the saved spot is read from the house sheet .sheet-body, not #houseBody (which no longer scrolls)', r.same===true&&r.notBody===true&&r.bodyInSheet===true&&/#houseScrim \.sheet-body/.test(String($("scrollEl")))&&!/getElementById\('houseBody'\)/.test(String($("scrollEl"))),JSON.stringify(r));
  t('2.540.0 House spot: leaving by Progress saves the non-zero spot and House puts it back (and it stays after the reset observer runs)', r.saved===420&&r.door==='progress'&&r.open===true&&r.after===420&&r.later===420,JSON.stringify(r));
  $("window._shut();_houseResume=null;try{exitHouseDesk();}catch(e){}");}
 {$("(function(){window._shut();var o=window._h5={};var pid=String(state.projects[0].id);nyOpenHouse(pid);var sb=document.querySelector('#houseScrim .sheet-body');"
   +"sb.scrollTop=333;document.querySelector('#houseScrim [data-door=\"cal\"]').click();o.saved=_keepScrollY.house;o.door=_houseDoor;sb.scrollTop=0;"
   +"o.title=document.getElementById('calHdrT').textContent;o.back=document.getElementById('calDoneBtn').textContent.trim();"
   +"document.getElementById('calDoneBtn').click();o.after=sb.scrollTop;o.open=document.getElementById('houseScrim').classList.contains('show');return true;})()");
  await new Promise(r=>setTimeout(r,120));
  const r=$("(function(){var o=window._h5;o.later=document.querySelector('#houseScrim .sheet-body').scrollTop;return o;})()");
  t('2.540.0 House spot: leaving by Schedule saves the non-zero spot and Back (the way out, 2.554.0) puts it back',r.saved===333&&r.door==='cal'&&r.back==='Back'&&r.open===true&&r.after===333&&r.later===333,JSON.stringify(r));
  $("window._shut();_houseResume=null;");}
 {const r=$("(function(){window._shut();var o={};var pid=String(state.projects[0].id);nyOpenHouse(pid);var sb=document.querySelector('#houseScrim .sheet-body');"
   /* a stand-in sheet like a real browser's: 1400 of content in a 300 window (at most 1100), and a scrollTop that clamps */
   +"var st=0;Object.defineProperty(sb,'scrollTop',{configurable:true,get:function(){return st;},set:function(v){st=Math.max(0,Math.min(1100,v));}});"
   +"Object.defineProperty(sb,'scrollHeight',{configurable:true,get:function(){return 1400;}});Object.defineProperty(sb,'clientHeight',{configurable:true,get:function(){return 300;}});"
   +"sb.getBoundingClientRect=function(){return {top:0,bottom:300,left:0,right:390,width:390,height:300};};"
   +"var tile=sb.querySelector('[data-door=\"permits\"]');tile.getBoundingClientRect=function(){return {top:800-st,bottom:860-st,left:0,right:150,width:150,height:60};};"
   /* the saved spot still fits (420 of at most 1100): put back exactly, the tile is not used */
   +"_keepScrollY.house=420;_houseDoor='permits';applyScroll('house');o.fits=st;"
   /* the sheet got shorter (saved 5000, at most 1100): the browser lands at the end, the tile you came from (800 to 860) is above the window, so it is brought into view */
   +"st=0;_keepScrollY.house=5000;_houseDoor='permits';applyScroll('house');o.short=st;o.tileTop=800-st;"
   /* no door known: nothing to bring into view, no error */
   +"st=0;_keepScrollY.house=5000;_houseDoor=null;applyScroll('house');o.noDoor=st;"
   +"delete sb.scrollTop;delete sb.scrollHeight;delete sb.clientHeight;delete sb.getBoundingClientRect;_houseDoor=null;_keepScrollY.house=0;window._shut();return o;})()");
  t('2.540.0 House spot: a saved spot that still fits is put back exactly (the tile is not used)', r.fits===420,JSON.stringify(r));
  t('2.540.0 House spot: when the saved spot is past the end (the sheet got shorter) the tile you came from is scrolled into view', r.short===800&&r.tileTop===0,JSON.stringify(r));
  t('2.540.0 House spot: with no tile known the saved spot is simply used (no error)', r.noDoor===1100,JSON.stringify(r).slice(150));}
 t('2.540.0 House spot: every tile that leaves the house sheet records its tile for the fallback (no new wording, no highlight)', /_houseDoor=\(view==='selections'\)\?'sel':\(view\|\|'log'\)/.test(SRC)&&/openFieldNote\(\);\},'field'\)/.test(SRC)&&/openCal\(\);\s*\},'cal'\)/.test(SRC)&&/openBudget\(\);\},'money'\)/.test(SRC)&&!/flash-door|door-flash/.test(SRC));
 {const r=$("(function(){window._shut();_houseResume=null;calCrewFilter='';var o={};var pid=String(state.projects[0].id);"
   /* from Settings */
   +"calSiteFilter='all';openCal();SheetLock.sync();var tb=document.getElementById('calTabs');o.sTitle=document.getElementById('calHdrT').textContent;o.sTabs=tb.textContent;o.sBack=document.getElementById('calDoneBtn').textContent.trim();o.sAllOn=!!tb.querySelector('.chip.on')&&/All houses/.test(tb.querySelector('.chip.on').textContent);o.sFixed=!document.querySelector('#calBody .cal-ctrl');"
   +"document.getElementById('calview').classList.remove('show');SheetLock.sync();"
   /* from a house tile */
   +"nyOpenHouse(pid);var tile=document.querySelector('#houseScrim [data-door=\"cal\"]');o.tileK=tile.querySelector('.k').textContent;o.tileM=tile.querySelector('.m').textContent;tile.click();SheetLock.sync();"
   +"tb=document.getElementById('calTabs');var chips=[].slice.call(tb.querySelectorAll('.chip'));o.hTitle=document.getElementById('calHdrT').textContent;o.hTabs=chips.map(function(c){return c.textContent;});o.hBack=document.getElementById('calDoneBtn').textContent.trim();"
   +"o.hOn=chips.filter(function(c){return c.classList.contains('on');}).map(function(c){return c.textContent;});o.hStreet=String((state.projects[0].street||state.projects[0].name||'')).replace(/^\\d+[A-Za-z]?\\s+/,'');o.hFixed=!document.querySelector('#calBody .cal-ctrl')&&tb.parentNode===document.getElementById('calview');"
   +"o.hSwipe=window._sw(tb.querySelector('.chip'),100,150,100,400);o.hFree=chips[2].getAttribute('onclick');"
   /* All houses from a house: still leaves by House, and House reopens the house sheet */
   +"calPick('all');o.aTitle=document.getElementById('calHdrT').textContent;o.aBack=document.getElementById('calDoneBtn').textContent.trim();o.aOn=[].slice.call(document.querySelectorAll('#calTabs .chip.on')).map(function(c){return c.textContent;});o.aWho=document.getElementById('calWho').textContent;"
   +"document.getElementById('calDoneBtn').click();o.aHouseOpen=document.getElementById('houseScrim').classList.contains('show');o.aCalClosed=!document.getElementById('calview').classList.contains('show');"
   +"window._shut();_houseResume=null;calSiteFilter='all';return o;})()");
  t('2.540.0 Schedule from Settings: the title is Schedule, the tab row All houses / One house / Free crews is in the fixed head, All houses is picked, the way out says Done', r.sTitle==='Schedule'&&/All houses/.test(r.sTabs)&&/Free crews/.test(r.sTabs)&&r.sBack==='Done'&&r.sAllOn===true&&r.sFixed===true,JSON.stringify(r));
  t('2.540.0 Schedule from a house tile: the same title Schedule and the same tab row, the house tab is already picked, the way out says Back (2.554.0)', r.hTitle==='Schedule'&&r.hTabs.length===3&&r.hTabs[0]==='All houses'&&r.hTabs[2]==='Free crews'&&r.hOn.length===1&&r.hOn[0]===r.hStreet&&r.hBack==='Back'&&r.hFixed===true,JSON.stringify(r));
  t('2.540.0 Schedule from a house: Free crews is one tap away (it opens Idle and Plan Ahead) and a swipe on the tabs is cancelled', /openIdle\(\)/.test(r.hFree||'')&&r.hSwipe===true,JSON.stringify(r));
  t('2.540.0 Schedule: All houses picked from a house keeps the title, the way out says Back (2.554.0), and Back reopens the house sheet', r.aTitle==='Schedule'&&r.aBack==='Back'&&r.aOn.length===1&&r.aOn[0]==='All houses'&&r.aHouseOpen===true&&r.aCalClosed===true,JSON.stringify(r));
  t('2.540.0 the house sheet tile is unchanged: Schedule / This house on the calendar', r.tileK==='Schedule'&&/^This house on the calendar/.test(r.tileM),JSON.stringify(r).slice(150));}
 {const r=$("(function(){window._shut();var o={};calSiteFilter='p2';openCompany();var row=[].slice.call(document.querySelectorAll('#companyScrim .set-row')).filter(function(x){return x.querySelector('.flex-1 > div').textContent==='Schedule';})[0];"
   +"o.found=!!row;o.sub=row?row.querySelector('.sr-d').textContent:'';o.old=/Trades Calendar|Crew schedule across every job/.test(document.getElementById('companyScrim').textContent);window._shut();return o;})()");
  t('2.540.0 Settings row: Schedule / Every house and crew on one calendar (Trades Calendar is gone)', r.found===true&&r.sub==='Every house and crew on one calendar'&&r.old===false,JSON.stringify(r).slice(150));}
 t('2.540.0 the crew page title is still My schedule, and a crew filter still shows the crew name', /calIsSub\(\)\?'My schedule'/.test(SRC)&&/calCrewFilter\?calCrewFilter:/.test(SRC));

 /* ── 2.541.0: Schedule house tab and subline (Agency 11/30) ── */
 {const r=$("(function(){window._shut();_houseResume=null;calCrewFilter='';var o={};var pr=state.projects[0];var pid=String(pr.id);var oldS=pr.street,oldN=pr.name;var st=function(){return [].slice.call(document.querySelectorAll('#calTabs .chip')).map(function(c){return c.textContent;});};var who=function(){return document.getElementById('calWho').textContent;};"
   +"pr.street='509 Beaumont Park';calSiteFilter=pid;openCal();SheetLock.sync();o.hTabs=st();o.hWho=who();o.hMid=document.querySelectorAll('#calTabs .chip')[1];o.hMidOn=o.hMid.classList.contains('on');"
   +"calPick('all');o.allWho=who();o.allTabs=st();"
   +"openIdle();o.freeWho=who();o.freeOn=[].slice.call(document.querySelectorAll('#calTabs .chip.on')).map(function(c){return c.textContent;});o.freeTabs=st();closeIdle();o.afterFree=who();"
   +"document.getElementById('calview').classList.remove('show');closeCal();SheetLock.sync();"
   +"calSiteFilter='all';openCal();SheetLock.sync();o.sTabs=st();var mid=document.querySelectorAll('#calTabs .chip')[1];o.sMidClick=mid.getAttribute('onclick');o.sWho=who();var shown=0;var oh=window.openHomes;window.openHomes=function(){shown++;};mid.click();window.openHomes=oh;o.sOpened=shown;"
   +"calPick(pid);o.pTabs=st();o.pWho=who();"
   +"pr.street='Beaumont Park With A Very Long Boulevard Name 509 Extension';renderCal();var lc=document.querySelectorAll('#calTabs .chip')[1];o.longTxt=lc.textContent;o.longTitle=lc.getAttribute('title');"
   +"pr.street=oldS;pr.name=oldN;document.getElementById('calview').classList.remove('show');SheetLock.sync();calSiteFilter='all';window._shut();return o;})()");
  t('2.541.0 Schedule house tab: from a house the middle tab is the street only (no house number) and the subline is the full address', r.hTabs[1]==='Beaumont Park'&&r.hWho==='509 Beaumont Park'&&r.hMidOn===true&&r.hTabs[0]==='All houses'&&r.hTabs[2]==='Free crews',JSON.stringify(r));
  t('2.541.0 Schedule house tab: from Settings with no house picked the middle tab says Pick a house, tapping it opens the house picker, and One house is gone', r.sTabs[1]==='Pick a house'&&/calHouseTab\(\)/.test(r.sMidClick)&&r.sOpened===1&&r.sTabs.indexOf('One house')<0&&r.sTabs[0]==='All houses'&&r.sTabs[2]==='Free crews'&&r.sWho==='All houses',JSON.stringify(r));
  t('2.541.0 Schedule house tab: after a pick the tab and the subline update', r.pTabs[1]==='Beaumont Park'&&r.pWho==='509 Beaumont Park',JSON.stringify(r));
  t('2.541.0 Schedule subline follows the tab: All houses stays All houses, Free crews says Free crews (tab picked while it is open), and it goes back when it closes', r.allWho==='All houses'&&r.freeWho==='Free crews'&&r.freeOn.length===1&&r.freeOn[0]==='Free crews'&&r.afterFree==='All houses'&&r.allTabs[0]==='All houses'&&r.freeTabs[2]==='Free crews',JSON.stringify(r));
  t('2.541.0 Schedule house tab: a long street keeps the full text in the title and the chip is cut by CSS ellipsis without breaking the row', r.longTitle==='Beaumont Park With A Very Long Boulevard Name 509 Extension'&&/overflow:hidden;text-overflow:ellipsis;white-space:nowrap/.test(SRC.replace(/\s+/g,''))||/\.cal-ctrl \.chip\{[^}]*text-overflow:ellipsis[^}]*white-space:nowrap/.test(SRC),JSON.stringify(r).slice(150));}
 t('2.541.0 the Schedule tab chip has no One house text; the tour line One house. What still needs you is left alone', !/'One house'\)\+'<\/button>'/.test(SRC)&&/Pick a house'\)\+'<\/button>'/.test(SRC)&&/One house\. What still needs you, then the doors\./.test(SRC)&&/calHouseTab\(\)/.test($("String(renderCal)"))&&/openHomes\(\)/.test($("String(calHouseTab)")));
 /* ── 2.542.0: the Schedule middle tab keeps the house ── */
 {const r=$("(function(){window._shut();_houseResume=null;calCrewFilter='';var o={};var pr=state.projects[0];var pid=String(pr.id);var oldS=pr.street;var st=function(){return [].slice.call(document.querySelectorAll('#calTabs .chip')).map(function(c){return c.textContent;});};var who=function(){return document.getElementById('calWho').textContent;};var mid=function(){return document.querySelectorAll('#calTabs .chip')[1];};var shut=function(){document.getElementById('calview').classList.remove('show');closeCal();SheetLock.sync();};"
   +"pr.street='509 Beaumont Park';calSiteFilter=pid;_houseResume=pid;openCal();o.h0=st()[1];o.hWho=who();"
   +"calPick('all');o.a1=st()[1];o.aWho=who();var shown=0;var oh=window.openHomes;window.openHomes=function(){shown++;};mid().click();window.openHomes=oh;o.back=who();o.backTab=st()[1];o.shown=shown;"
   +"calPick('all');openIdle();o.f1=st()[1];o.fWho=who();closeIdle();o.fAfter=st()[1];o.fAfterWho=who();"
   +"shut();_houseResume=null;closeHouse();"
   +"calSiteFilter='all';openCal();o.s0=st()[1];o.sWho=who();calPick(pid);o.p1=st()[1];o.p1Who=who();calPick('all');o.p2=st()[1];o.p2Who=who();calPick(pid);openIdle();o.q1=st()[1];o.qWho=who();closeIdle();calPick('all');o.q2=st()[1];"
   +"shut();calSiteFilter='all';openCal();o.again=st()[1];"
   +"pr.street=oldS;shut();calSiteFilter='all';window._shut();return o;})()");
  t('2.542.0 from a house: middle tab is the street, All houses keeps it, tapping it returns to that house with the full address, Free crews keeps it and closing returns', r.h0==='Beaumont Park'&&r.hWho==='509 Beaumont Park'&&r.a1==='Beaumont Park'&&r.aWho==='All houses'&&r.back==='509 Beaumont Park'&&r.backTab==='Beaumont Park'&&r.shown===0&&r.f1==='Beaumont Park'&&r.fWho==='Free crews'&&r.fAfter==='Beaumont Park'&&r.fAfterWho==='All houses',JSON.stringify(r));
  t('2.543.0 from Settings: starts Pick a house, a pick shows the street and full address, then All houses and Free crews turn the tab back to Pick a house', r.s0==='Pick a house'&&r.sWho==='All houses'&&r.p1==='Beaumont Park'&&r.p1Who==='509 Beaumont Park'&&r.p2==='Pick a house'&&r.p2Who==='All houses'&&r.q1==='Pick a house'&&r.qWho==='Free crews'&&r.q2==='Pick a house'&&r.again==='Pick a house',JSON.stringify(r));}
 t('2.542.0 the remembered house is separate from calSiteFilter, cleared on close, and the filter logic still reads calSiteFilter', /calTabHouse=null/.test($("String(closeCal)"))&&/calTabHouse/.test($("String(renderCal)"))&&/calSiteFilter==='all'\|\|calCrewFilter/.test(SRC));
 t('2.540.0 scroll guard: InvLock is still gone and SheetLock is still the one guard (covers the calendar page)', !/InvLock/.test(SRC)&&/const SheetLock=/.test(SRC)&&/calview/.test((SRC.match(/const SheetLock=[\s\S]*?try\{SheetLock\.init/)||[''])[0]));
 await new Promise(res=>setTimeout(res,300));   /* the Selections tile re-routes once more after 200 ms */
 $("(function(v){document.getElementById('houseScrim').classList.remove('show');_houseResume=null;try{exitHouseDesk();}catch(e){}var m={'view-log':'log','view-decisions':'decisions','view-build':'build','view-files':'files'};if(v&&m[v]&&!document.getElementById(v).classList.contains('active'))try{go(m[v]);}catch(e){}SheetLock.sync();})('"+viewWas+"')");
 /* ── 4. a swipe that starts on a text box in a sheet must not move the page behind; typing and selection still work ── */
 {const r=$("(function(){window._shut();var o={};var m=document.querySelector('main');var mv=0;Object.defineProperty(m,'scrollTop',{configurable:true,get:()=>mv,set:x=>{mv=x;}});mv=150;"
   +"openInvoices();invCompose();SheetLock.sync();var s=document.getElementById('invScrim'),b=s.querySelector('.sheet-body');var lab=document.getElementById('invExLabel'),amt=document.getElementById('invExAmount');o.ph=lab.getAttribute('placeholder');"
   +"document.activeElement&&document.activeElement.blur&&document.activeElement.blur();"
   +"o.amtCold=window._sw(amt,100,400,100,150);o.labCold=window._sw(lab,100,400,100,650);"
   +"amt.focus();o.focused=document.activeElement===amt;o.amtFocusVert=window._sw(amt,100,400,100,150);"
   +"o.amtFocusSide=window._sw(amt,100,400,260,410);o.amtHeld=window._sw(amt,100,400,100,150,600);"
   +"amt.value='12';try{amt.setSelectionRange(0,2);}catch(e){}o.amtHighlight=window._sw(amt,100,400,100,150);try{amt.setSelectionRange(2,2);}catch(e){}"
   +"lab.focus();lab.value='Test';lab.dispatchEvent(new Event('input',{bubbles:true}));o.labTyped=lab.value;"
   +"amt.focus();amt.value='1';amt.dispatchEvent(new Event('input',{bubbles:true}));o.typed=amt.value;o.total=(document.getElementById('invTotalLive')||{}).textContent;"
   +"window._mkScroll(b);lab.blur();o.inScroller=window._sw(lab,100,400,100,150);window._unScroll(b);"
   +"var rg=document.createElement('input');rg.type='range';b.appendChild(rg);o.range=window._sw(rg,100,400,300,400);rg.remove();"
   +"o.main=mv;document.activeElement&&document.activeElement.blur&&document.activeElement.blur();_invDraft=null;closeInvoices();SheetLock.sync();o.restored=mv;delete m.scrollTop;return o;})()");
  t('2.539.0 text box: the custom line is the real one (e.g. Change order #3) and Amount is there', r.ph==='e.g. Change order #3',JSON.stringify(r));
  t('2.539.0 text box: a swipe that starts on Amount or the custom line (not typing yet) is cancelled on a sheet with nothing to scroll', r.amtCold===true&&r.labCold===true,JSON.stringify(r));
  t('2.539.0 text box: a quick up-or-down swipe on a focused box is cancelled too (it is a scroll, not a selection)', r.focused===true&&r.amtFocusVert===true,JSON.stringify(r));
  t('2.539.0 text box: selection is left alone: a drag along the line, a press and hold, or a drag with text highlighted', r.amtFocusSide===false&&r.amtHeld===false&&r.amtHighlight===false,JSON.stringify(r));
  t('2.539.0 text box: the box still focuses and types (Amount 1 shows $1.00, the custom line holds Test)', r.typed==='1'&&r.total==='$1.00'&&r.labTyped==='Test',JSON.stringify(r));
  t('2.539.0 text box: when the sheet scrolls, a swipe from a text box goes to the sheet (not cancelled; contain keeps it off the page)', r.inScroller===false,JSON.stringify(r));
  t('2.539.0 text box: a slider is never cancelled', r.range===false);
  t('2.539.0 text box: the page behind (main) never moved, and is where it was after the sheet closes', r.main===150&&r.restored===150,JSON.stringify(r).slice(150));}
 t('2.539.0 text box: the guard no longer lets every input and textarea through', !/if\(el\.closest\('input,textarea'\)\)return;/.test((H.match(/const SheetLock=[\s\S]*?try\{SheetLock\.init/)||[''])[0]));
}
if(pickable.length)
  t('picked selection stamped invoicedIn',
    $("(P().selections.find(x=>String(x.id)===String("+JSON.stringify(pickable[0])+"))||{}).invoicedIn")===sentInv.id);
t('homeowner Home shows the new ask', clientHTML('p1','home').includes(sentInv.no));

/* ════ 12 · HOMEOWNER CONCERN + IDEA (real modals, isolation) ════ */
S('concern+idea');
asClient('p1');$("state.activeId='p1'");$('renderClient()');
const nIt0=$("state.projects[0].items.length");
$('openConcern()');setVal('cNote','');$('concernPhotoId=null');$('submitConcern()');
t('empty concern rejected', $("state.projects[0].items.length")===nIt0);
$('openConcern()');setVal('cNote','Water pooling by the garage slab');$('submitConcern()');
t('concern lands as flagged open issue',
  $("JSON.stringify((r=>r?[r.client,r.issue,r.status]:null)(state.projects[0].items.find(i=>i.cap==='Water pooling by the garage slab')))")
  ===JSON.stringify([true,true,'open']));
$('openIdea()');setVal('iNote','Cedar slat ceiling in the den');$('submitIdea()');
const ideaRec=JSON.parse($("JSON.stringify(state.projects[0].items.find(i=>/Cedar slat/.test(i.cap||''))||null)"));
t('idea lands as non-issue kind idea', !!ideaRec&&ideaRec.client===true&&ideaRec.issue===false&&ideaRec.kind==='idea', JSON.stringify(ideaRec).slice(0,120));
t('concern did not leak to p2', !$("JSON.stringify(state.projects[1].items)").includes('garage slab'));

/* ════ 13 · BOOKING VIA THE REAL openBk MODAL (with confirm-gate driving) ════ */
S('booking modal');
const confirmShown=()=>el('confirmScrim').classList.contains('show');
asBuilder();$('calMonth=null');$('renderCal()');
$('openBk()');
$("document.getElementById('bkSite').value='p1'");$("bkFillSubs('p1')");
const subOpts=JSON.parse($("JSON.stringify([...document.getElementById('bkSub').options].map(o=>o.value).filter(Boolean))"));
t('modal lists the p1 roster', subOpts.length>0, subOpts.length);
const bsub=subOpts[0];
$("document.getElementById('bkSub').value="+JSON.stringify(bsub));
setVal('bkStart',new Date(Date.now()+7*864e5).toISOString().slice(0,10));
setVal('bkEnd',new Date(Date.now()+9*864e5).toISOString().slice(0,10));
setVal('bkNote','sim booking via modal');
const nBkM=$("(state.projects[0].bookings||[]).length");
$('bkSave()');
let gates=0;while(confirmShown()&&gates<4){$('ocConfirm()');gates++;}
t('booking created through the modal (confirm gates driven: '+gates+')',
  $("(state.projects[0].bookings||[]).length")===nBkM+1);
const bkRec=JSON.parse($("JSON.stringify(state.projects[0].bookings[state.projects[0].bookings.length-1])"));
t('booking carries the modal fields', bkRec.subName===bsub&&bkRec.note==='sim booking via modal', JSON.stringify(bkRec).slice(0,140));
t('booked sub sees it', subSiteHTML(bsub,'p1').includes('sim booking via modal'));
const coSubs=JSON.parse($("JSON.stringify(state.projects[0].subs.filter(s=>s.name!=="+JSON.stringify(bsub)+").map(s=>s.name))"));
if(coSubs.length)t('co-sub cannot see it', !subSiteHTML(coSubs[0],'p1').includes('sim booking via modal'));

/* ════ 14 · NOTIFY.DIFFS SNAPSHOT MATRIX (pure per-mutation notice audiences) ════ */
S('notify diffs');
const dif=(prev,next)=>JSON.parse($("JSON.stringify(Notify.diffs("+JSON.stringify(prev)+","+JSON.stringify(next)+",'Site X'))"));
const nb={invoices:[],subs:[],docs:[],bookings:[],avail:[]};
const inv=(st,total)=>({...nb,invoices:[{id:'i1',status:st,no:'INV-9',title:'Tile upgrade',total:total||100}]});
let dd=dif(inv('draft'),inv('sent'));
t('invoice draft→sent → client, needs-OK', dd.length===1&&dd[0].aud==='client'&&/needs your OK/.test(dd[0].body), JSON.stringify(dd));
dd=dif(inv('sent'),inv('approved'));
t('invoice approved → biller', dd.length===1&&dd[0].aud==='biller', JSON.stringify(dd));
dd=dif(inv('sent'),inv('paid'));
t('invoice paid → client', dd.length===1&&dd[0].aud==='client'&&/paid/i.test(dd[0].title), JSON.stringify(dd));
dd=dif(inv('sent',100),inv('sent',150));
t('sent invoice total change → client update notice', dd.length===1&&dd[0].aud==='client'&&/updated/i.test(dd[0].title), JSON.stringify(dd));
dd=dif(inv('sent'),inv('sent'));
t('no change → no notices', dd.length===0, JSON.stringify(dd));
const bk1={id:'b1',subName:'Alpha Co',start:1000,end:2000,note:'',status:'pending'};
dd=dif(nb,{...nb,bookings:[bk1]});
t('new booking → that sub only', dd.length===1&&dd[0].aud==='sub:Alpha Co', JSON.stringify(dd));
dd=dif({...nb,bookings:[bk1]},{...nb,bookings:[{...bk1,status:'confirmed'}]});
t('confirm → builder', dd.length===1&&dd[0].aud==='builder'&&/confirmed/.test(dd[0].title), JSON.stringify(dd));
dd=dif({...nb,bookings:[bk1]},{...nb,bookings:[{...bk1,status:'declined'}]});
t('decline → builder rebook notice', dd.length===1&&dd[0].aud==='builder'&&/rebook/.test(dd[0].body), JSON.stringify(dd));
dd=dif({...nb,bookings:[bk1]},{...nb,bookings:[{...bk1,start:5000,end:6000,status:'modified'}]});
t('sub-modified dates → builder proposal notice', dd.length===1&&dd[0].aud==='builder'&&/proposed/.test(dd[0].title), JSON.stringify(dd));
dd=dif({...nb,bookings:[bk1]},{...nb,bookings:[{...bk1,start:5000,end:6000}]});
t('builder-moved dates → sub schedule-changed', dd.length===1&&dd[0].aud==='sub:Alpha Co'&&/changed/i.test(dd[0].title), JSON.stringify(dd));
dd=dif({...nb,bookings:[bk1]},nb);
t('removed booking → sub told', dd.length===1&&dd[0].aud==='sub:Alpha Co'&&/removed/i.test(dd[0].title), JSON.stringify(dd));
dd=dif({...nb,subs:[{id:'s1',name:'Alpha Co',cleared:null}]},{...nb,subs:[{id:'s1',name:'Alpha Co',cleared:123}]});
t('sub cleared → site-ready to that sub', dd.length===1&&dd[0].aud==='sub:Alpha Co'&&/ready/i.test(dd[0].title), JSON.stringify(dd));
dd=dif({...nb,subs:[{id:'s1',name:'Alpha Co'}]},{...nb,subs:[{id:'s1',name:'Alpha Co',specsDue:9999999999999}]});
t('specs deadline set → that sub', dd.length===1&&dd[0].aud==='sub:Alpha Co'&&/deadline/i.test(dd[0].title), JSON.stringify(dd));
dd=dif(nb,{...nb,docs:[{n:'Rough-in plan.pdf',trade:'plumb'}]});
t('trade-tagged doc → that trade', dd.length===1&&dd[0].aud==='trade:plumb', JSON.stringify(dd));
dd=dif(nb,{...nb,docs:[{n:'Internal notes.pdf',trade:''}]});
t('untagged doc → silent', dd.length===0, JSON.stringify(dd));
dd=dif(nb,{...nb,avail:[{id:'a1',subName:'Alpha Co',start:1,end:2}]});
t('sub time-off → builder heads-up', dd.length===1&&dd[0].aud==='builder'&&/blocked time off/.test(dd[0].title), JSON.stringify(dd));

/* ════ 14b · JOB COSTING FOUNDATION (Data path + rollup semantics) ════ */
S('job costing');
asBuilder();$("state.activeId='p4'");
t('Maple Court carries no seed costs', $("(P().costs||[]).length")===0);
$("Data.addCostLine({id:'cl1',label:'Framing labor',trade:'framing',stage:'framing',budget:42000})");
$("Data.addCostLine({id:'cl2',label:'Windows',trade:'windows',stage:'exterior',budget:28000})");
t('lines land', $("costLines(P()).length")===2);
$("Data.addCostActual({id:'ca1',lineId:'cl1',kind:'committed',amount:40000,payee:'Timberline Framing',t:Date.now()})");
$("Data.addCostActual({id:'ca2',lineId:'cl1',kind:'spent',amount:15000,payee:'Timberline Framing',t:Date.now()})");
let R=JSON.parse($("JSON.stringify(costLineRollup(P(),'cl1'))"));
t('partial-paid contract exposes the contract', R.committed===40000&&R.spent===15000&&R.exposure===40000&&R.remaining===2000&&!R.over, JSON.stringify(R));
$("Data.addCostActual({id:'ca3',lineId:'cl2',kind:'spent',amount:31000,payee:'GlassCo',t:Date.now()})");
R=JSON.parse($("JSON.stringify(costLineRollup(P(),'cl2'))"));
t('overrun flags', R.spent===31000&&R.exposure===31000&&R.remaining===-3000&&R.over===true, JSON.stringify(R));
$("Data.addCostActual({id:'ca4',lineId:'ghost',kind:'spent',amount:500,payee:'Misc',t:Date.now()})");
let CS=JSON.parse($("JSON.stringify(costSummary(P()))"));
t('site rollup honest incl. unassigned', CS.budget===70000&&CS.exposure===71500&&CS.remaining===-1500&&CS.over===true&&CS.unassigned===1&&CS.overLines===1, JSON.stringify(CS));
$("Data.updateCost('cl2',{budget:32000})");
CS=JSON.parse($("JSON.stringify(costSummary(P()))"));
t('budget edit flows through', CS.budget===74000&&CS.remaining===2500&&CS.over===false, JSON.stringify(CS));
$("Data.removeCost('cl1')");
t('removing a line cascades its actuals', $("costLines(P()).length")===1&&$("costActuals(P()).length")===2, $("JSON.stringify(P().costs)"));
t('costs stripped from meta (never rides the site doc)', !('costs' in JSON.parse($("JSON.stringify(metaOf(P()))"))));
$("state.projects.find(p=>p.id==='p4').costs=[]");

/* ════ 14c · BUDGET UI (seed math, modal, grouping toggle, isolation) ════ */
S('budget ui');
asBuilder();$("state.activeId='p2'");
$("Object.defineProperty(window,'innerWidth',{value:390,configurable:true})");
let BS=JSON.parse($("JSON.stringify(costSummary(P()))"));
t('Calderwood seed math (budget 656.3k, exposure 396.9k, 1 line over)',
  BS.budget===656300&&BS.committed===302500&&BS.spent===259600&&BS.exposure===396900&&BS.remaining===259400&&BS.over===false&&BS.lines===16&&BS.overLines===1&&BS.unassigned===0, JSON.stringify(BS));
$('renderBuild()');
t('Build tab card shows all four stats + open affordance',
  ['Money','Budget','Remaining','Contracted','Paid','View &amp; edit budget','1 line over'].every(s=>el('budgetCard').innerHTML.includes(s)));
$("buildSeg('permits')");
t('Progress hidden on Permits segment', el('buildSchedule').style.display==='none'&&el('overallBar').closest('#buildSchedule')!==null);
$("buildSeg('subs')");
t('budget card still visible on Subs segment', el('buildSchedule').style.display==='none'&&el('budgetCard').innerHTML.includes('Remaining'));
$("buildSeg('schedule')");
t('Progress returns on Schedule segment', el('buildSchedule').style.display!=='none');
$("setCostGroup('stage')");$('openBudget()');
t('budget modal opens', el('budgetScrim').classList.contains('show'));
let BH=el('budgetBody').innerHTML;
t('stage grouping shows stage headers', BH.includes('Rough-ins')||BH.includes('Rough')||BH.includes('Foundation'));
t('over line flagged in red chip', BH.includes('3,400.00 over'));
$("setCostGroup('trade')");BH=el('budgetBody').innerHTML;
t('trade toggle regroups', BH.includes('Plumbing')&&BH.includes('Electrical'));
t('toggle persisted', $("localStorage.getItem('plumbCostGroup')")==='trade');
$("setCostGroup('stage')");
// real add-line through the modal
$('openCostLine()');
setVal('clLabel','Roofing package');setVal('clBudget','34000');
$("document.getElementById('clTrade').value='roofing'");$("document.getElementById('clStage').value='cladding'");
$('saveCostLine()');
(function(){const labs=JSON.parse($("JSON.stringify([...document.getElementById('clTrade').options].slice(1).map(o=>o.text))"));
  t('trade menu sorted A-Z', JSON.stringify(labs)===JSON.stringify(labs.slice().sort((a,b)=>a.localeCompare(b))), labs.slice(0,4).join(','));})();
t('line added via modal', $("costLines(P()).length")===17&&$("JSON.stringify(costLines(P()).find(l=>l.label==='Roofing package'))").includes('34000'));
// real quick-add actual through the modal
const rid=$("costLines(P()).find(l=>l.label==='Roofing package').id");
$('openCostActual(null,'+JSON.stringify(rid)+')');
const payeeOpts=JSON.parse($("JSON.stringify([...document.getElementById('caPayeeSel').options].map(o=>o.value))"));
t('payee menu lists site subs + other + new', payeeOpts.includes('__other')&&payeeOpts.includes('__new')&&payeeOpts.length>=4, payeeOpts.join('|'));
(function(){const names=payeeOpts.filter(v=>v&&v!=='__other'&&v!=='__new');
  t('payee subs sorted A-Z', JSON.stringify(names)===JSON.stringify(names.slice().sort((a,b)=>a.localeCompare(b))), names.join(','));})();
setVal('caAmount','32500');$("setCaKind('spent')");
$("document.getElementById('caPayeeSel').value='__other'");$('caPayeeChange()');
setVal('caPayee','Summit Roofing');
$('saveCostActual()');
let RR=JSON.parse($("JSON.stringify(costLineRollup(P(),"+JSON.stringify(rid)+"))"));
t('actual logged via modal', RR.spent===32500&&RR.remaining===1500&&!RR.over, JSON.stringify(RR));
// picking a roster sub straight from the menu
$('openCostActual(null,'+JSON.stringify(rid)+')');
const firstSub=JSON.parse($("JSON.stringify([...document.getElementById('caPayeeSel').options].map(o=>o.value).filter(v=>v&&v!=='__other'&&v!=='__new'))"))[0];
setVal('caAmount','100');$("document.getElementById('caPayeeSel').value="+JSON.stringify(firstSub));
$('saveCostActual()');
t('roster payee saved from menu', $("costActuals(P()).slice(-1)[0].payee")===firstSub, firstSub);
$("Data.removeCost(costActuals(P()).slice(-1)[0].id)");
// + New sub tie-in through the real prompt
$('openCostActual(null,'+JSON.stringify(rid)+')');
const nSubs0=$("P().subs.length");
$("document.getElementById('caPayeeSel').value='__new'");$('caPayeeChange()');
promptOK('Summit Roofing Co');
t('new sub created and selected', $("P().subs.length")===nSubs0+1&&$("document.getElementById('caPayeeSel').value")==='Summit Roofing Co');
setVal('caAmount','75');$('saveCostActual()');
t('cost saved against the new sub', $("costActuals(P()).slice(-1)[0].payee")==='Summit Roofing Co');
$("Data.removeCost(costActuals(P()).slice(-1)[0].id)");
$("state.projects[1].subs=state.projects[1].subs.filter(s=>s.name!=='Summit Roofing Co')");
// empty guards
$('openCostLine()');setVal('clLabel','');$('saveCostLine()');
t('unnamed line rejected', $("costLines(P()).length")===17);
$('closeCostLine()');
$('openCostActual()');setVal('caAmount','0');$('saveCostActual()');
t('zero-amount cost rejected', $("costActuals(P()).length")===16);
$('closeCostActual()');
// cleanup the sim-added line via real delete path (confirm gate)
$('openCostLine('+JSON.stringify(rid)+')');$('deleteCostLine()');$('ocConfirm()');
t('modal delete cascades', $("costLines(P()).length")===16&&$("costActuals(P()).length")===15);
$('closeBudget()');
// isolation: budget markup never reaches homeowner or sub views
t('homeowner never sees budget markup', !clientHTML('p2','home').includes('bgt-')&&!clientHTML('p2','billing').includes('bgt-'));
const p2sub=JSON.parse($("JSON.stringify(state.projects[1].subs[0].name)"));
t('sub never sees budget markup', !subSiteHTML(p2sub,'p2').includes('bgt-'));

/* ════ 14d · DESKTOP BUDGET TABLE (≥900px: in-place edits, quick-add row) ════ */
S('budget table');
asBuilder();$("state.activeId='p2'");
$("Object.defineProperty(window,'innerWidth',{value:1200,configurable:true})");
t('isWideBudget flips at breakpoint', $('isWideBudget()')===true);
$('renderBudget()');
t('wide layout renders the table', el('budgetBody').innerHTML.includes('bgt-table')&&el('budgetBody').innerHTML.includes('Contracted'));
t('sixteen seed rows + quick-add row', $("document.querySelectorAll('#budgetBody tr[data-line]').length")===16&&$("document.querySelectorAll('#budgetBody tr.bgt-qa').length")===1);
t('over cell rendered in table', el('budgetBody').innerHTML.includes('3,400.00 over'));
t('explicit Edit buttons on table rows', $("document.querySelectorAll('#budgetBody .bgt-edit').length")===16);
// in-place budget edit patches computed cells without re-render
$("(function(){const tr=document.querySelector('tr[data-line]');const inp=tr.querySelector('input.num');inp.value='20000';inp.onchange({});})()");
t('cell save updates rollup in place', $("costLineRollup(P(),'b1').budget")===20000&&el('bgtL-b1').textContent.includes('3,200'), el('bgtL-b1').textContent);
t('totals strip refreshed in place', el('bgtTotals').innerHTML.includes('636,300'));
$("(function(){const tr=document.querySelector('tr[data-line]');const inp=tr.querySelector('input.num');inp.value='40000';inp.onchange({});})()");
t('edit back restores seed math', $("costSummary(P()).budget")===656300);
// quick-add row
setVal('bgtQaName','Gutters & downspouts');setVal('bgtQaBudget','5500');
$("document.getElementById('bgtQaTrade').value='gutters'");
$('bgtQuickAdd()');
t('quick-add creates the line', $("costLines(P()).length")===17&&el('budgetBody').innerHTML.includes('Gutters &amp; downspouts'));
// regroup-on-select re-renders (trade toggle honored in table too)
$("setCostGroup('trade')");
t('table honors trade grouping', el('budgetBody').innerHTML.includes('bgt-table')&&el('budgetBody').innerHTML.includes('Gutters'));
$("setCostGroup('stage')");
// cleanup + restore phone width
$("Data.removeCost(costLines(P()).find(l=>l.label==='Gutters & downspouts').id)");
t('cleanup', $("costLines(P()).length")===16);
$("Object.defineProperty(window,'innerWidth',{value:390,configurable:true})");
$('renderBudget()');
t('narrow width returns the phone list', el('budgetBody').innerHTML.includes('row-tap')&&el('budgetBody').innerHTML.includes('Log a cost'));
$('closeBudget()');

/* ════ 14e · PHASE D: ACCOUNTANT CSV + SELECTION MARGIN LINK ════ */
S('csv + margin');
asBuilder();$("state.activeId='p2'");
$("Object.defineProperty(window,'innerWidth',{value:390,configurable:true})");
let CSVT=$("costsCsv(P())");
let csvRows=CSVT.split('\r\n');
t('csv header row', csvRows[0]==='Date,Paid to,Type,Amount,Budget line,Trade,Stage,Toward contract,QuickBooks,Note', csvRows[0]);
t('csv one row per logged cost', csvRows.length===1+$("costActuals(P()).length"), csvRows.length);
t('csv carries payees + amounts + line context', CSVT.includes('Ironhill Excavating')&&CSVT.includes('21900')&&/,"?Contract"?,/.test(CSVT)&&CSVT.includes('Payment')&&CSVT.includes('Plumbing rough-in'));
$("Data.addCostActual({id:'caq',lineId:'b1',kind:'spent',amount:5,payee:'Acme, \"Quote\" Co',note:'line1\\nline2',t:Date.now()})");
CSVT=$("costsCsv(P())");
t('csv quotes commas, quotes and newlines', CSVT.includes('"Acme, ""Quote"" Co"')&&CSVT.includes('"line1\nline2"'));
$("Data.removeCost('caq')");
$('openBudget()');
$('moneyMore()');
t('export button rendered', el('choiceBody').innerHTML.includes('for your accountant'));
$('closeChoice()');
// margin link through the real line modal
const pricedSel=$("((P().selections||[]).find(s=>Number(s.price)>0)||{}).id");
$("openCostLine('b1')");
$("document.getElementById('clSel').value="+JSON.stringify(String(pricedSel)));
setVal('clLabel','Permits & site work');setVal('clBudget','40000');
$('saveCostLine()');
t('selection link persisted', String($("costLines(P()).find(l=>l.id==='b1').selId"))===String(pricedSel));
const MG=JSON.parse($("JSON.stringify(costLineMargin(P(),'b1'))"));
t('margin math = price minus exposure', !!MG&&MG.cost===16800&&MG.margin===MG.price-16800, JSON.stringify(MG));
$("openCostLine('b1')");
t('modal shows the margin readout', el('clMargin').innerHTML.includes('Homeowner pays'));
$('closeCostLine()');
$("Data.updateCost('b1',{selId:''})");
t('unlink clears margin', $("costLineMargin(P(),'b1')")===null);
$('closeBudget()');

/* ════ 14f · PHASE E: BUDGET TEMPLATES (clone lines, never history) ════ */
S('budget templates');
asBuilder();$("state.activeId='p4'");
t('Maple Court starts empty', $("costLines(P()).length")===0);
t('sources exclude self and empty sites', $("JSON.stringify(budgetSources().map(s=>s.id).sort())")===JSON.stringify(['p1','p10','p2','p3','p5','p6','p7','p8','p9']));
$('openBudget()');
$('moneyMore()');
t('empty budget offers the copy link', el('choiceBody').innerHTML.includes('Copy budget lines from another house'));
$('closeChoice()');
$('openBudgetCopy()');
t('picker lists donor sites with totals', el('bcBody').innerHTML.includes('Calderwood')&&el('bcBody').innerHTML.includes('656,300'));
$("cloneBudgetFrom('p2')");
t('sixteen lines cloned onto empty site (no confirm gate)', $("costLines(P()).length")===16);
t('amounts and tags travel', $("costSummary(P()).budget")===656300&&$("costLines(P()).filter(l=>l.stage==='roughin').length")===3);
t('history and links do NOT travel', $("costActuals(P()).length")===0&&$("costLines(P()).every(l=>!l.selId)")===true&&$("costSummary(P()).exposure")===0);
t('cloned ids are fresh', $("costLines(P()).every(l=>!/^b\\d+$/.test(l.id))")===true);
// cloning onto an existing budget must pass the confirm gate and append
$('openBudgetCopy()');$("cloneBudgetFrom('p3')");
t('confirm gate on non-empty budget', el('confirmScrim').classList.contains('show'));
$('ocConfirm()');
t('append alongside existing', $("costLines(P()).length")===36);
t('p2 donor untouched', $("costLines(state.projects.find(x=>x.id==='p2')).length")===16&&$("costActuals(state.projects.find(x=>x.id==='p2')).length")===15);
$('closeBudget()');
$("state.projects.find(p=>p.id==='p4').costs=[]");
t('cleanup', $("state.activeId==='p4'&&costLines(P()).length===0")===true);

/* ════ 14g · UX POLISH SWEEP (one vocabulary, doors where hands expect them) ════ */
S('ux polish');
asBuilder();$("state.activeId='p2'");$('renderBuild()');
t('Invoice card is the Budget twin', ['Still owed','Not approved yet','Invoiced','Paid','View invoices'].every(s=>el('billingCard').innerHTML.includes(s)));
t('Billing card math (out=net-paid on p2)', el('billingCard').innerHTML.includes($("fmtMoney(billingSummary(P()).out)")));
t('calendar door atop Schedule pane', el('buildSchedule').innerHTML.includes('Trades calendar for this house'));
$("calSiteFilter=String(state.activeId);openCal()");
t('door opens calendar scoped to this site', el('calview').classList.contains('show'));
$("document.getElementById('calview').classList.remove('show')");
t('Full site tab says Needs you', $("document.querySelector('nav .tab[data-v=\"decisions\"] span').textContent")==='Needs you');
t('To-Do segments speak one language', el('view-decisions').innerHTML.includes('Waiting on you')&&el('view-decisions').innerHTML.includes('House issues'));
t('Log camera is Field Notes', $("!!document.querySelector('#view-log .site-field')")===true);
t('Photos pane uses Field Notes', el('filesPhotos').innerHTML.includes('Field Notes')&&el('filesPhotos').innerHTML.includes('openFieldNote'));
$("go('decisions')");$("decSeg('waiting',document.querySelector('[data-d=waiting]'))");
t('issues header matches segment vocabulary', el('view-decisions').innerHTML.includes('Open house issues'));
// homeowner side
$("state.activeId='p2'");
const CH=clientHTML('p2','home');
t('homeowner sees still to pay on Costs, not a fake To pay door', CH.includes('Selections')&&CH.includes('still to pay')&&CH.includes('openClientMoney()')&&!CH.includes('>To pay<')&&!/<div class="k">To pay<\/div>/.test(CH)&&!CH.includes('Outstanding'));
t('homeowner Selections door is finishes', CH.includes('Your finishes')&&!/onclick="clientGo\('specs'\)"[\s\S]{0,120}still to pay/.test(CH));
t('homeowner Schedule opens House calendar', CH.includes('openClientCal()')&&CH.includes('Crews on this house'));
t('homeowner stats are tappable doors', CH.includes('hs-door')&&CH.includes('On this house')&&CH.includes('Selections'));
t('Share an idea sits beside Raise a concern', CH.includes('Raise a concern')&&CH.includes('Share an idea'));
// 2.349 · Ink 1-7
t('demo bar chip says Crew', (D.querySelector('.exc-roles button[data-r="subs"]')||{}).textContent==='Crew');
t('search placeholder is crews', $("document.getElementById('subSearch').placeholder")==='Search crews…');
t('client calendar is not gated on hoCal', $("String(calVisibleBookings).indexOf('hoCal')")<0);
t('crew packet is a House door', $("String(openSubPacket).indexOf(\"subTab='packet'\")")>=0);
t('McCarver shows results or nothing found', $("String(webCompanyPick).indexOf('Nothing found')")>=0&&$("String(webCompanyPick).indexOf('list.length===1')")<0);
t('money copy dropped spoken for', $("String(renderBudget).indexOf('spoken for')")<0);
t('packet copy names the crew', $("String(packetHTML).indexOf('go to the sub')")<0);
t('save-fail toast names the house list', $("String(persist).indexOf('house list is too big')")>=0);
// sub side
// sub side
t('sub docs drop the technical fine print', !subSiteHTML('Clearwater Plumbing','p2').includes('no file yet'));
asBuilder();$("state.activeId='p2'");

/* ════ 14h · MODALS OPEN AT THE TOP ════ */
S('modal scroll reset');
asBuilder();$("state.activeId='p2'");
t('reset helper zeroes scrim and inner scrollables', $("(function(){const s=document.getElementById('budgetScrim');s.scrollTop=40;const p=s.querySelector('.pmodal');p.scrollTop=80;resetModalScroll(s);return s.scrollTop===0&&p.scrollTop===0;})()")===true);
$("(function(){const s=document.getElementById('budgetScrim');s.querySelector('.pmodal').scrollTop=120;})()");
$('openBudget()');
await new Promise(r=>setTimeout(r,30));
t('observer resets scroll when a modal shows', $("document.querySelector('#budgetScrim .pmodal').scrollTop")===0);
$('closeBudget()');

/* ════ 14i · INSTALL GATE + INVITE STASH ════ */
S('install gate');
t('gate is inert off-phone (sim has no coarse pointer)', $('maybeInstallGate()')===false&&$("document.getElementById('installGate').classList.contains('show')")===false);
t('standalone + mobile detectors are guarded', $('isStandalonePWA()')===false&&$('isCoarseMobile()')===false);
t('UA parser consolidated: iOS 18 vs 26 vs non-iOS', $("iosMajor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)')")===18&&$("iosMajor('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1')")===26&&$("iosMajor('Mozilla/5.0 (Linux; Android 15)')")===0);
// install sheet speaks every platform (UA is shadowed per case, then restored)
const UA=(ua)=>$("Object.defineProperty(navigator,'userAgent',{value:"+JSON.stringify(ua)+",configurable:true});1");
const unUA=()=>$("Reflect.deleteProperty(Object.getPrototypeOf(navigator)===Navigator.prototype?navigator:navigator,'userAgent');1");
const sheet=()=>{$('openInstall()');const h=el('installBody').innerHTML;$("document.getElementById('installScrim').classList.remove('show')");return h;};
UA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15');
t('Mac Safari gets File > Add to Dock', sheet().includes('Add to Dock'));
UA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0');
t('desktop Firefox gets the honest answer + alternatives', /doesn\u2019t support installing|doesn’t support installing/.test(sheet()));
UA('Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36');
t('Samsung Internet gets its own steps', sheet().includes('Add page to'));
UA('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1');
(function(){const h=sheet();
t('Chrome on iPhone gets real install steps, no Safari detour', h.includes('Add to Home Screen')&&!h.includes('Copy link for Safari'));})();
unUA();
t('UA restored for later sections', $("/jsdom/.test(navigator.userAgent)")===true);
// invite stash survives the browser → app hop
$("localStorage.setItem('plumbPendingInvite','ZX99')");
$("(function(){const s=state.session;state.session=null;try{consumeInviteLink();}finally{state.session=s;}})()");
t('stashed invite fills the live sign-in (no URL param needed)', $("document.getElementById('laInvite').value")==='ZX99');
t('stash is kept until sign-in completes', $("localStorage.getItem('plumbPendingInvite')")==='ZX99');
$("localStorage.removeItem('plumbPendingInvite')");
$("document.getElementById('laInvite').value=''");
$("document.getElementById('laInviteRow').style.display='none'");
$("setMode('demo')");
// escape hatch
$("document.getElementById('installGate').classList.add('show')");
$('igBrowser()');
t('continue-in-browser hides the gate and remembers for the session', $("document.getElementById('installGate').classList.contains('show')")===false&&$("sessionStorage.getItem('plumbBrowserOK')")==='1');
$("sessionStorage.removeItem('plumbBrowserOK')");
asBuilder();$("state.activeId='p2'");

/* ════ 14j · SERVER PHASE CLIENT PLUMBING ════ */
S('server plumbing');
asBuilder();$("state.activeId='p2'");
t('fnCall + qb surface defined', $("typeof fnCall")==='function'&&$("typeof qbExportNow")==='function'&&$("typeof qbRefreshStatus")==='function');
t('fnCall refuses when signed out of Firebase', await $("fnCall('qbStatus',{}).then(()=>'ok',e=>e.message)")==='sign in first');
t('qb gated OFF in demo mode', $('qbEligible()')===false);
$('renderBudget()');
t('no QuickBooks button in a demo budget', !el('budgetBody').innerHTML.includes('Send new costs to QuickBooks'));
t('dev panel carries the QuickBooks line', $("!!document.getElementById('qbLine')")===true);
$('qbRenderLine()');
t('qb line explains the gate in demo', el('qbLine').innerHTML.includes('Sign in live'));
t('telemetry beat/event are no-throw when sync is off', await $("Promise.all([Sync.beat(),Sync.event('x','y')]).then(()=>true,()=>false)")===true);
/* 2.528.2: the sample Beaumont house (live walk 2.528.1) put a cost note in the homeowner-visible Selection note field. No sample selection note may read like a cost note. */
t('2.528.2 sample selections: no note reads like a cost note', $("(function(){var re=/job cost|overage|over estimate|over budget|margin|markup|our cost|\\bcost\\b|invoice|\\$\\s?\\d/i;var bad=[];state.projects.forEach(function(p){(p.selections||[]).forEach(function(s){if(s.note&&re.test(s.note))bad.push(p.id+':'+s.id);});});return bad.join(',');})()")==='');
t('2.528.2 sample Beaumont Tile note is homeowner safe', $("(function(){var p=state.projects.find(x=>x.id==='p8');var s=p.selections.find(x=>x.cat==='Tile');return /overage|job cost|homeowner notified/i.test(s.note||'');})()")===false);
/* 2.528.1: signed out (an anonymous sign-in), the usage ping is not sent at all: the server would answer 403 every minute */
t('2.528.1 telemetry: no ping from an anonymous sign-in, one from an account', await $(`(async function(){var calls=[];var hadFb=typeof window.firebase!=='undefined';if(!hadFb)window.firebase={};var sv={fn:fnCall,on:Sync.on,db:Sync.db,fa:window.firebase.auth};
  fnCall=function(n){calls.push(n);return Promise.resolve({});};Sync.on=true;Sync.db=Sync.db||{};
  try{window.firebase.auth=function(){return {currentUser:{isAnonymous:true,uid:'anon1'}};};await Sync.beat();await Sync.event('x','y');var anon=calls.length;
    window.firebase.auth=function(){return {currentUser:{isAnonymous:false,uid:'u1'}};};await Sync.beat();await Sync.event('x','y');
    return anon===0&&calls.join()==='telemetryBeat,telemetryEvent';}
  finally{fnCall=sv.fn;Sync.on=sv.on;Sync.db=sv.db;if(hadFb)window.firebase.auth=sv.fa;else delete window.firebase;}})()`)===true);
$('closeBudget()');

/* ════ 14k · ONBOARDING: splash, welcome fork, grand tour, excursions ════ */
S('onboarding');
// splash is one door: choosers exist in DOM but the era CSS hides them; explore link present
t('splash keeps live controls + explore link', $("!!document.querySelector('.login-explore')")===true&&$("!!document.getElementById('realControls')")===true);
t('guide orb present, guarded, choreographed', $("!!document.getElementById('tourOrb')")===true&&await $("orbTo('#nope').then(()=>true)")===true&&await $("orbTo(null,{tap:true}).then(()=>true)")===true&&$("TOUR.grand.every(s=>Array.isArray(s.acts)&&s.acts.length)")===true&&$("TOUR.grand.filter(s=>s.acts.some(a=>a.tap)).length")===14&&$("typeof orbTaps")==='function'&&$("typeof tourPing")==='function'&&$("TOUR.grand.filter(s=>s.after).length")===7&&$("TOUR.grand.filter(s=>s.task).length")===5&&$("typeof runTask")==='function'&&$("typeof holeOpen")==='function'&&$("typeof orbInvite")==='function'&&$("typeof tourDemoPhoto")==='function'&&$("typeof tourDemoDoc")==='function');
t('grand tour rides the spotlight engine', $("typeof startGrandTour")==='function'&&$("Array.isArray(TOUR.grand)")===true&&$("TOUR.grand.length")===16&&$("TOUR.grand.every(s=>s.title&&s.body)")===true&&$("TOUR.grand.slice(1).every(s=>s.sel)")===true&&$("typeof tourGoto")==='function');
// excursion from a live session: flip out, come home with session + activeId intact
asBuilder();
$("window.__simDemoState=JSON.stringify(state)");   /* 2.493.0: a signed-in load now drops demo houses, so the later sections get these back */
$("localStorage.setItem('plumb.mode','real')");
$("state.session={role:'builder',name:'Real Me',auth:{uid:'uTest'}};state.activeId=null;persist&&persist()");
$('enterDemo()');
t('excursion runs in demo with banner + builder session', $("appMode()")==='demo'&&$("document.body.classList.contains('on-excursion')")===true&&$("state.session.role")==='builder'&&$("(state.projects||[]).length")>0);
$('exitDemo()');$('exitDemoToApp()');
t('exit lands home: real mode, banner gone, suspend cleared', $("appMode()")==='real'&&$("document.body.classList.contains('on-excursion')")===false&&$("localStorage.getItem('plumbSuspend')")===null);
// first-run onboard: company, then first house — not the old welcome walk fork
$("localStorage.removeItem('plumb.startDone')");
$("state.session={role:'builder',name:'Real Me'};state.projects=[];");
$('openOnboard()');
t('welcome fork shows for a fresh live builder', $("document.getElementById('startScrim').classList.contains('show')")===true&&($("document.getElementById('obCompany')")!==null));
$("document.getElementById('obCompany').value='Hilltop Homes'");
$('onboardCompanyNext()');
t('welcome respects the once flag', $("document.getElementById('startScrim').classList.contains('show')")===false&&$("document.getElementById('newSiteScrim').classList.contains('show')")===true);
$('closeNewSite()');
// grand tour: every step navigates, spotlights a real element, and narrates
$('enterDemo()');$("startTour('grand')");
await new Promise(r=>setTimeout(r,1650));
const L_OV=()=>$("document.getElementById('overview').classList.contains('show')");
const L_ACT=v=>$("document.getElementById('view-"+v+"').classList.contains('active')");
const L_PANE=id=>$("document.getElementById('"+id+"').style.display")!=='none';
const landmarks=[
  ()=>L_OV()===true&&$("appMode()")==='demo',
  ()=>L_ACT('log')&&L_OV()===false,
  ()=>L_ACT('log'),
  ()=>L_ACT('decisions'),
  ()=>L_ACT('decisions'),
  ()=>L_ACT('build')&&L_PANE('buildSchedule'),
  ()=>$("document.getElementById('calview').classList.contains('show')")===true,
  ()=>L_PANE('buildPermits')&&$("document.getElementById('calview').classList.contains('show')")===false,
  ()=>$("document.getElementById('budgetScrim').classList.contains('show')")===true,
  ()=>$("document.getElementById('budgetScrim').classList.contains('show')")===false&&L_ACT('build'),
  ()=>L_ACT('files')&&L_PANE('filesPhotos'),
  ()=>L_PANE('filesDocs'),
  ()=>$("state.session.role")==='subs'&&$("document.getElementById('subview').classList.contains('show')")===true,
  ()=>$("state.session.role")==='client'&&$("document.getElementById('clientview').classList.contains('show')")===true&&L_OV()===false,
  ()=>$("state.session.role")==='client'&&$("document.getElementById('clientview').classList.contains('show')")===true,
  ()=>$("state.session.role")==='builder'&&L_OV()===true,
];


let tourOK=true, tourDetail='';
for(let i2=0;i2<16;i2++){
  if(i2>0){$('tourNext()');await new Promise(r=>setTimeout(r,1650));}
  if(!landmarks[i2]()){tourOK=false;tourDetail='landmark '+i2;break;}
  const lifted=$("_tourLift?1:0");
  const bub=$("(document.getElementById('tourBubble')||{innerHTML:''}).innerHTML");
  if(!bub.includes(String(i2+1)+' / 16')){tourOK=false;tourDetail='counter '+i2;break;}
  // LAW 4 enforcement: bubble never faded; docked exactly when the orb works the page
  if($("document.getElementById('tourBubble').style.opacity")==='0'){tourOK=false;tourDetail='LAW4 fade at '+i2;break;}
  const wantDock=$("!!(TOUR.grand["+i2+"].after||TOUR.grand["+i2+"].task||TOUR.grand["+i2+"].bubSide)");
  if($("document.getElementById('tourBubble').classList.contains('tour-bub-dock')")!==wantDock){tourOK=false;tourDetail='LAW4 dock at '+i2;break;}
  if(i2!==0&&i2!==10&&i2!==12&&i2!==13&&!lifted){tourOK=false;tourDetail='no spotlight at '+i2;break;}
}
t('all 16 steps navigate, spotlight and count correctly', tourOK, tourDetail);
// Peter's Back bug, encoded forever: walk 16 → 1 and every landmark must still hold
let backOK=true, backDetail='';
for(let b=14;b>=0;b--){
  $('tourPrev()');await new Promise(r=>setTimeout(r,1650));
  if(!landmarks[b]()){backOK=false;backDetail='back landmark '+b;break;}
  if($("document.getElementById('tourBubble').classList.contains('tour-bub-dock')")!==$("!!(TOUR.grand["+b+"].after||TOUR.grand["+b+"].task||TOUR.grand["+b+"].bubSide)")){backOK=false;backDetail='LAW4 dock back '+b;break;}
}
t('walking BACKWARD lands every slide correctly too', backOK, backDetail);
for(let f=1;f<16;f++){$('tourNext()');await new Promise(r=>setTimeout(r,350));}
await new Promise(r=>setTimeout(r,900));
t('LAW 5 hook armed per slide', $("typeof window._law5")==='function');
$("(function(){const b=document.getElementById('tourBubble');if(b)b.getBoundingClientRect=()=>({left:100,right:400,top:100,bottom:300,width:300,height:200});})()");
const l5ok=$("!!document.getElementById('tourBubble')");
const l5a=l5ok?$("window._law5({left:150,right:250,top:150,bottom:250})"):null;
const l5b=$("window._law5({left:150,right:250,top:150,bottom:250})");
const l5c=$("window._law5({left:900,right:990,top:900,bottom:990})");

t('LAW 5: covered press moves bubble once, waits thereafter, ignores clear presses', l5ok===true&&l5a===true&&l5b===true&&l5c===false&&$("(document.getElementById('tourBubble')||{classList:{contains:()=>false}}).classList.contains('tour-bub-dock')")===true&&$("(document.getElementById('tourBubble')||{dataset:{}}).dataset.side")===$("(innerWidth<700)?((200<innerHeight/2)?'bb':'tb'):((200>innerWidth/2)?'tl':'tr')"));
t('finale buttons: demo=black, first-site=gold', $("(document.getElementById('tourBubble')||{innerHTML:''}).innerHTML").includes('tour-gold')&&$("(document.getElementById('tourBubble')||{innerHTML:''}).innerHTML").includes('Explore demo'));
t('final step carries the first-site CTA', $("(document.getElementById('tourBubble')||{innerHTML:''}).innerHTML").includes('Set up my house'));
$('tourEnd()');$('exitDemo()');$('exitDemoToApp()');
t('post-tour exit is clean', $("appMode()")==='real'&&$("_tourLift?1:0")===0);
// banner role buttons: three chips, hop to each hat cleanly, active mark follows
$('enterDemo()');
t('banner offers Builder/Homeowner/Sub + exit', $("document.querySelectorAll('.exc-roles button').length")===3&&$("!!document.querySelector('.exc-exit')")===true);
$("demoRole('client')");
t('Homeowner chip: client view full, overview hidden, chip lit', $("state.session.role")==='client'&&$("document.getElementById('clientview').classList.contains('show')")===true&&$("document.getElementById('overview').classList.contains('show')")===false&&$("document.querySelector('.exc-roles button[data-r=client]').classList.contains('on')")===true);
$("demoRole('subs')");
t('Sub chip swaps cleanly', $("state.session.role")==='subs'&&$("document.getElementById('subview').classList.contains('show')")===true&&$("document.getElementById('clientview').classList.contains('show')")===false);
$("demoRole('builder')");
t('hat switcher says Crew, not Sub', $("document.querySelector('.exc-roles button[data-r=subs]').textContent")==='Crew'&&$("document.getElementById('role-subs').textContent.trim()")==='Crew');
$("(function(){const _am=appMode;appMode=function(){return 'real';};try{peopleMode='invite';renderPeople();}finally{appMode=_am;}})()");
t('invite choice says Crew, directory says Crews', (function(){const b=Array.from(D.querySelectorAll('#peopleScrim button')).map(x=>x.textContent.trim());return b.indexOf('Crew')>=0&&b.indexOf('Crews')>=0&&b.indexOf('Sub')<0&&b.indexOf('Subs')<0;})(), JSON.stringify(Array.from(D.querySelectorAll('#peopleScrim button')).map(x=>x.textContent.trim())));
t('Builder chip returns home', $("state.session.role")==='builder'&&$("document.getElementById('overview').classList.contains('show')")===true);
$('exitDemo()');$('exitDemoToApp()');
// voice layer: guarded everywhere, mute round-trips
t('speech guarded in jsdom (no speechSynthesis)', await $("Promise.resolve().then(()=>{tourSpeak('hello');return true;})")===true);
$('tourToggleMute()');
t('mute persists', $("localStorage.getItem('plumbTourMute')")==='1');
$('tourToggleMute()');
// crash recovery: suspend flag at boot forces the trip home (unit-level)
$("localStorage.setItem('plumbSuspend','1');localStorage.setItem('plumb.mode','demo')");
t('crash marker + demo mode is the recovery precondition', $("!!localStorage.getItem('plumbSuspend')&&appMode()==='demo'")===true);
$("localStorage.removeItem('plumbSuspend');localStorage.setItem('plumb.mode','demo')");
// settings + devpanel doors exist
t('gear rows offer tour + example build', $("!!document.getElementById('welcomeScrim')")===true&&el('devpanel').innerHTML.includes('Replay the tour'));
$("state=JSON.parse(window.__simDemoState);delete window.__simDemoState");asBuilder();$("state.activeId='p2'");$("localStorage.removeItem('plumbWelcomed')");

/* ════ 14k2 · GUEST SUB PACKET LINKS ════ */
S('guest packets');
asBuilder();
$("state.activeId='p2'");
// snapshot: composed from the booking, trade-filtered, and carries NO money
const snap=JSON.parse($("JSON.stringify(packetSnapshot(state.projects[1],(state.projects[1].bookings||[]).find(b=>b.trade==='plumb')))"));
t('snapshot carries site, dates, sub and trade', !!snap.site&&!!snap.start&&snap.sub==='Clearwater Plumbing'&&snap.trade==='plumb');
t('snapshot specs are trade-filtered only', (snap.specs||[]).every(x=>['Plumbing Fixtures'].includes(x.cat)));
t('snapshot carries no prices or budget data', JSON.stringify(snap).indexOf('price')<0&&JSON.stringify(snap).indexOf('budget')<0&&JSON.stringify(snap).indexOf('amount')<0);
t('snapshot expiry outlives the booking', snap.expires>snap.end&&snap.expires>Date.now()+6*86400000);
t('snapshot docs are sub-audience names only', Array.isArray(snap.docs)&&snap.docs.every(d=>typeof d==='string'));
// guest render from a fixture (exactly the offline/QA path)
$("window.__packetFixture="+JSON.stringify(snap));
$("renderGuestPacket('fixture-test')");
t('guest page renders with both decision buttons', el('gpBody').innerHTML.indexOf('These dates work')>=0&&el('gpBody').innerHTML.indexOf('Suggest different dates')>=0);
t('guest page shows the specs it was sent', el('gpBody').innerHTML.toLowerCase().indexOf('install specs')>=0);
t('guest overlay is showing', $("document.getElementById('guestScrim').classList.contains('show')")===true);
// one-tap confirm flips to the confirmed state with a calendar button
$("gpConfirm()");
t('confirm renders the confirmed state', el('gpBody').innerHTML.indexOf('Confirmed.')>=0&&el('gpBody').innerHTML.indexOf('Add to my calendar')>=0);
t('ics is well formed', (function(){const i=$("gpIcs(_gpSnap)");return i.indexOf('BEGIN:VCALENDAR')===0&&i.indexOf('DTSTART;VALUE=DATE:')>0&&i.indexOf('END:VEVENT')>0;})());
// change-request path records only resp
$("_gpSnap.resp=null;_gpRender()");
$("gpToggleChange()");
t('change form opens the range calendar', el('gpChgCal')&&el('gpChgCal').style.display!=='none'&&el('gpChgNote')&&el('gpChgNote').style.display==='none'&&el('gpCalMount'));
$("_gpCalCursor=new Date(2030,4,1);gpRenderCal()");
$("gpPickDay('2030-05-06')");
t('first tap is the start', el('gpStart').value==='2030-05-06'&&el('gpEnd').value==='');
$("gpPickDay('2030-05-08')");
t('second tap is the end', el('gpStart').value==='2030-05-06'&&el('gpEnd').value==='2030-05-08');
t('range paints the days between', el('gpCalMount').innerHTML.indexOf('mid')>=0);
$("gpCalDone()");
t('check reveals the note and the dates', el('gpChgNote')&&el('gpChgNote').style.display!=='none'&&el('gpChgCal').style.display==='none'&&el('gpNote')&&el('gpChosen')&&el('gpChosen').textContent.indexOf('May')>=0);
$("document.getElementById('gpNote').value='Crew frees up Tuesday'");
$("gpSendChange()");
t('change request records status, dates and note', (function(){const r=JSON.parse($("JSON.stringify(_gpSnap.resp)"));return r.status==='change'&&r.start>0&&r.note==='Crew frees up Tuesday';})());
// v2.207: self-assembled context + Q&A loop + scheduling arms the questions
t('snapshot assembles permit, inspection and readiness context', (function(){const c=snap.ctx||{};return typeof c.ready==='string'&&(c.insp||'').indexOf(': ')>0;})());
t('snapshot carries recent site history for context', (function(){const h=(snap.ctx||{}).history||[];return h.length>=1&&h.every(x=>typeof x.text==='string'&&x.text.length>0);})());
/* 2.527.0: the packet history holds only what this crew may read in the app: its trade's notes and what is pinned to it */
const hist27=JSON.parse($(`(function(){var p=state.projects[1];var tl=specLabel('plumb');var keep=p.packetPins?JSON.stringify(p.packetPins):null;
  var b=(p.bookings||[]).find(function(x){return x.trade==='plumb';});var lg=(p.logs||[]).find(function(l){return l&&l.text;});
  var tmp=[{id:'h27a',cap:'Shared with the homeowner only',area:'Kitchen',share:true,t:Date.now()},{id:'h27b',cap:'Homeowner asked about the tub',area:'Primary Bath',client:true,crew:tl,t:Date.now()}];
  p.items=(p.items||[]).concat(tmp);var ho=tmp[0],hn=tmp[1];
  var tx=function(sn){return ((sn.ctx||{}).history||[]).map(function(x){return x.text;});};
  p.packetPins=JSON.parse(keep||'{}');p.packetPins.plumb={items:[],logs:[]};var t0=tx(packetSnapshot(p,b));
  p.packetPins.plumb.logs=lg?[lg.date]:[];if(ho)p.packetPins.plumb.items=[ho.id];var t1=tx(packetSnapshot(p,b));
  if(keep)p.packetPins=JSON.parse(keep);else delete p.packetPins;p.items=p.items.filter(function(i){return tmp.indexOf(i)<0;});
  return JSON.stringify({t0:t0,t1:t1,lg:lg?String(lg.text).slice(0,180):null,ho:ho?String(ho.cap).slice(0,180):null,hn:hn?String(hn.cap).slice(0,180):null});})()`));
t('2.527.0 packet history: an unpinned daily-log line and a note shared only with the homeowner stay out', !!hist27.lg&&!!hist27.ho&&hist27.t0.indexOf(hist27.lg)<0&&hist27.t0.indexOf(hist27.ho)<0, JSON.stringify(hist27).slice(0,400));
t('2.527.0 packet history: pinning them to the packet brings them in', hist27.t1.indexOf(hist27.lg)>=0&&hist27.t1.indexOf(hist27.ho)>=0, JSON.stringify(hist27.t1).slice(0,400));
t('2.527.0 packet history: a homeowner note never rides along', !hist27.hn||(hist27.t0.indexOf(hist27.hn)<0&&hist27.t1.indexOf(hist27.hn)<0));
t('history is text only - no photo or file references escape', (function(){const j=JSON.stringify((snap.ctx||{}).history||[]);return j.indexOf('photoId')<0&&j.indexOf('fileUrl')<0&&j.indexOf('fileId')<0;})());
// v2.209: strict docs, colored readiness, approval, calendar, stamping, alerts
t('untagged docs never ride along - strict trade routing', (function(){
  return Array.isArray(snap.docs)&&snap.docs.every(function(n){return !/Contract|Lien|Broker|Window/i.test(n);});
})());
t('a trade-routed doc DOES travel', (function(){
  $("(function(){var p=state.projects[1];p.docs.push({aud:'all',n:'Rough-In Layout - PLUMB.pdf',trade:'plumb',k:'plan'});})()");
  const s2=JSON.parse($("JSON.stringify(packetSnapshot(state.projects[1],(state.projects[1].bookings||[]).find(b=>b.trade==='plumb')))"));
  $("(function(){var p=state.projects[1];p.docs=p.docs.filter(d=>d.n!=='Rough-In Layout - PLUMB.pdf');})()");
  return s2.docs.some(function(n){return String(n).indexOf('PLUMB')>=0;});})());
t('readiness carries a machine flag', typeof (snap.ctx||{}).readyOk==='boolean');
$("window.__packetFixture="+JSON.stringify(snap));
$("_gpPendingSend={pid:'p2',bid:'x'}");
$("renderGuestPacket('preview')");
t('approval bar renders on a sendable preview', el('gpBody').innerHTML.indexOf('Text this link')>=0&&el('gpBody').innerHTML.indexOf('exactly what')>=0&&el('gpBody').innerHTML.indexOf('action-bar')>=0);
t('sendable preview has one black button', (function(){
  const vis=[...el('gpBody').querySelectorAll('.btn-primary')].filter(b=>!b.closest('.gp-chg'));
  return vis.length===1&&vis[0].textContent.indexOf('Text this link')>=0&&!!el('gpBody').querySelector('.action-bar');
})());
$("_gpPendingSend=null");$("_gpRender()");
t('plain preview has no approval bar', el('gpBody').innerHTML.indexOf('Text this link')<0);
t('colored readiness renders', el('gpBody').innerHTML.indexOf('row-aside')>=0&&(el('gpBody').innerHTML.indexOf('warn')>=0||el('gpBody').innerHTML.indexOf('ok')>=0));
t('permit and inspection rows are labeled', el('gpBody').innerHTML.indexOf('Permit')>=0&&el('gpBody').innerHTML.indexOf('Inspection')>=0);
// calendar: confirm then chooser + google url + preference memory
$("_gpSnap.resp={status:'confirmed',t:Date.now()};_gpToken='fixture-x';_gpRender()");
t('confirmed state offers the calendar with a chooser', el('gpBody').innerHTML.indexOf('Add to my calendar')>=0&&el('gpBody').innerHTML.indexOf('Google Calendar')>=0);
t('google calendar url is well formed', (function(){const g=JSON.parse($("JSON.stringify(_gpSnap)"));const d=$("(function(){const d=ts=>{const x=new Date(ts);const p2=v=>String(v).padStart(2,'0');return x.getFullYear()+p2(x.getMonth()+1)+p2(x.getDate());};return d(_gpSnap.start);})()");return /^\d{8}$/.test(d);})());
$("_gpSetCalPref('google')");
t('calendar preference persists', $("_gpCalPref()")==='google');
$("_gpSetCalPref('')");
t('guest page carries a Preferences section', (function(){$("_gpSnap.resp=null;_gpRender()");return el('gpBody').innerHTML.indexOf('Preferences')>=0&&el('gpBody').innerHTML.indexOf('Default calendar')>=0;})());
$("closeGuestPreview()");
// stamping writes reply + question state onto the synced booking
t('packet stamping records reply and open questions on the booking', (function(){
  $("(function(){var p=state.projects[1];var b=p.bookings[0];_pkStamp(p,b,{resp:{status:'change',start:1900000000000,end:1900100000000,note:'wk later',t:5},q:[{text:'a'},{text:'b',a:'ans'}]});})()");
  const b=JSON.parse($("JSON.stringify(state.projects[1].bookings[0])"));
  return b.pkResp&&b.pkResp.status==='change'&&b.pkQOpen===1&&b.pkStamp>0;})());
t('NEEDS YOU surfaces the suggested dates and the question', (function(){
  $("renderToday()");
  const kinds=$("JSON.stringify(_nyIssues(visibleProjects()).map(function(i){return i.kind;}))");
  return kinds.indexOf('Date change')>=0&&kinds.indexOf('Question')>=0;})());
$("(function(){var b=state.projects[1].bookings[0];delete b.pkResp;delete b.pkQOpen;delete b.pkStamp;renderToday();})()");
// v2.210: the regressions Peter caught become permanent checks
t('openConfirm fires its onConfirm callback', (function(){
  $("window.__ocTest=0;openConfirm({title:'t',onConfirm:function(){window.__ocTest=1;}});ocConfirm()");
  return $("window.__ocTest")===1;})());
t('guest load without firebase fails soft after the wait, not instantly', (function(){
  $("window.__pkWaitMs=60");
  $("renderGuestPacket('pk_no_such')");
  const early=el('gpBody').innerHTML.indexOf('Opening your packet')>=0;
  return early;})());
t('excavation falls back to the grading or building permit', (function(){
  const c=JSON.parse($("JSON.stringify((packetSnapshot(state.projects[0],{trade:'excav',subName:'Ironhill Excavating',start:Date.now(),end:Date.now()+86400000,note:'',id:'x'})).ctx)"));
  return typeof c.permit==='string'&&(c.permit.indexOf('Grading')>=0||c.permit.indexOf('Building')>=0);})());
t('inspection lines carry readable labels and casing', (function(){
  const c=JSON.parse($("JSON.stringify((packetSnapshot(state.projects[0],{trade:'excav',subName:'Ironhill Excavating',start:Date.now(),end:Date.now()+86400000,note:'',id:'x'})).ctx)"));
  return typeof c.insp==='string'&&c.insp.indexOf('Site / pre-construction')===0&&/: [A-Z]/.test(c.insp);})());
t('inspection date on the packet is short', (function(){
  const c=JSON.parse($("JSON.stringify((packetSnapshot(state.projects[0],{trade:'excav',subName:'Ironhill Excavating',start:Date.now(),end:Date.now()+86400000,note:'',id:'x'})).ctx)"));
  return typeof c.insp==='string'&&!/\d{4}-\d{2}-\d{2}/.test(c.insp);
})());
t('answer sheet lifts for the keyboard', SRC.indexOf('function nyAskKb')>=0&&SRC.indexOf('visualViewport')>=0);
t('answer sheet stays after send', $("String(nyAskSend)").indexOf('nyAskClose()')<0&&$("String(nySendAnswer)").indexOf('nyOpenAsk')>=0);
t('install packet lists questions', $("String(packetHTML)").indexOf('Questions')>=0&&$("String(packetHTML)").indexOf('nyOpenAsk')>=0);
t('decisions reopen an answer', $("String(inbDraw)").indexOf('nyOpenAsk')>=0&&$("String(nySendAnswer)").indexOf('bid:b.id')>=0);
t('edit a house Done returns home', $("String(impDoneEdit)").indexOf('showOverview')>=0&&$("String(impDoneEdit)").indexOf('openSiteFromOverview')<0);
t('edit houses cards stack', $("String(renderEditSites)").indexOf('es-card')>=0&&$("String(renderEditSites)").indexOf('es-acts')>=0);
t('briefcase opens Decisions', $("String(renderCompany)").indexOf('openPkLog')>=0);
t('field notes sit on the home bar', SRC.indexOf('id="ovCapture"')>=0&&$("String(renderToday)").indexOf('ovCapture')>=0);
t('gear sits in the capture bar, left of the field-note button (2.526.0: it covered Your houses)', SRC.indexOf('body:has(.overview.show) #devDot{bottom:calc(var(--s-2) + 15px')>=0&&SRC.indexOf('body:has(#devDot.show) .ov-capture{padding-left:calc(var(--s-5) + 40px);}')>=0);
t('edit houses has three equal actions', SRC.indexOf('.es-acts{')>=0&&SRC.split('.es-acts{')[1].slice(0,80).indexOf('1fr 1fr 1fr')>=0);
t('edit houses says Off book', $("HOUSE_DONE_WORDS.offBook")==='Off book'&&$("String(renderEditSites)").indexOf('HOUSE_DONE_WORDS.offBook')>=0&&$("String(renderEditSites)").indexOf('Off the book')<0);
t('punch lines start with a capital', $("String(_nyIssues)").indexOf('upFirst(it.cap')>=0&&$("typeof upFirst")==='function');
t('filter chips wrap instead of clip', SRC.indexOf('.ov-inbtabs{')>=0&&SRC.split('.ov-inbtabs{')[1].slice(0,120).indexOf('flex-wrap:wrap')>=0&&SRC.split('.ov-inbtabs .ov-sortpill{')[1].slice(0,80).indexOf('nowrap')>=0);
t('edit sheet talks Progress not Build tab', $("String(renderImport)").indexOf('Progress on this house')>=0&&$("String(renderImport)").indexOf('Build tab')<0);
t('decisions sheet is titled Decisions', $("String(openInb)").indexOf("'Decisions'")>=0);
t('preview does not invent an empty documents section the crew will not see', (function(){
  $("window.__packetFixture=Object.assign(JSON.parse(JSON.stringify(_gpSnap||{}))||{},{docs:[],resp:null,q:[],specs:[],ctx:{},site:'X',builder:'B',sub:'S',tradeLabel:'T',start:Date.now(),end:Date.now(),expires:Date.now()+86400000})");
  $("renderGuestPacket('preview')");
  const html=el('gpBody').innerHTML;
  const ok=html.indexOf('None routed to this trade yet')<0&&html.indexOf('hero-n')>=0&&html.indexOf('These dates work')>=0;
  $("closeGuestPreview()");
  return ok;})());
t('preview packet body uses the same rows as p.html', (function(){
  $("window.__packetFixture="+JSON.stringify(snap));
  $("_gpPendingSend={pid:'p2',bid:'x'}");
  $("renderGuestPacket('preview')");
  const html=el('gpBody').innerHTML;
  const ok=html.indexOf('hero-n')>=0&&html.indexOf('House ready')>=0&&html.indexOf('row-aside')>=0&&html.toLowerCase().indexOf('install specs')>=0;
  $("_gpPendingSend=null");$("closeGuestPreview()");
  return ok;})());
t('packet link copy does not wrap', SRC.indexOf('code-box pkt-url')>=0);
t('review packet opens over Edit booking (2.554.0: Back comes back to the booking; it used to close the booking and the day)', $("String(bkOpenPacket)").indexOf('closeBk()')<0&&$("String(bkOpenPacket)").indexOf('openPacket')>=0&&$("String(bkOpenPacket)").indexOf('closeDay()')<0);
t('gear hides when a sheet is up', SRC.indexOf('body:has([id$="Scrim"].show) #devDot')>=0);
setTimeout(function(){},0);
$("window.__packetFixture="+JSON.stringify(snap));
$("renderGuestPacket('fixture-test')");
$("gpToggleAsk()");
$("document.getElementById('gpQText').value='Is the water heater gas or electric?'");
$("gpSendQuestion()");
t('guest question appends to the thread and renders', (function(){const q=JSON.parse($("JSON.stringify(_gpSnap.q)"));return q.length===1&&q[0].text.indexOf('water heater')>=0&&el('gpBody').innerHTML.indexOf('will get back to you')>=0;})());
t('builder thread offers Answer and Share for an open question', (function(){const h=$("_bkQHTML(state.projects[1],state.projects[1].bookings[0],_gpSnap)");return h.indexOf('Answer')>=0&&h.indexOf('Share with homeowner')>=0;})());
$("_gpSnap.q[0].a='Gas - 3/4 line is stubbed'");
t('an answered question renders the answer on both sides', $("_bkQHTML(state.projects[1],state.projects[1].bookings[0],_gpSnap)").indexOf('Gas - 3/4 line is stubbed')>=0&&(function(){$("_gpRender()");return el('gpBody').innerHTML.indexOf('Gas - 3/4 line is stubbed')>=0;})());
$("closeGuestPreview()");
// scheduling arms the questions: p2 elec has gaps in the seed
const armed=(function(){
  $("(function(){const p=state.projects[1];const sb=p.subs.find(x=>x.specialty==='elec');if(sb){sb.specsDue=null;}_bkArmSpecs(p,'elec',Date.now()+12*86400000);})()");
  return JSON.parse($("JSON.stringify(state.projects[1].subs.find(x=>x.specialty==='elec'))"));
})();
t('scheduling with gaps snaps the specs deadline before the crew', armed.specsDue>Date.now()&&armed.specsDue<Date.now()+9*86400000&&armed.specsDueBy==='Scheduling');
t('arming never loosens an earlier deadline', (function(){
  $("(function(){const p=state.projects[1];const sb=p.subs.find(x=>x.specialty==='elec');sb.specsDue=Date.now()+86400000;_bkArmSpecs(p,'elec',Date.now()+30*86400000);})()");
  const sb=JSON.parse($("JSON.stringify(state.projects[1].subs.find(x=>x.specialty==='elec'))"));
  return sb.specsDue<=Date.now()+86400000+1000;})());

$("closeGuestPreview()");
t('preview closes clean', $("document.getElementById('guestScrim').classList.contains('show')")===false&&$("typeof window.__packetFixture")==='undefined');
// booking editor row: send button present for an existing booking; demo mode says Preview
$("(function(){const p=state.projects[1];const b=p.bookings[0];bkRenderGuestRow(p,b);})()");
t('booking editor offers the packet link', el('bkSendLink').innerHTML.indexOf('packet link')>=0);
t('demo mode labels it a preview', el('bkSendLink').innerHTML.indexOf('Preview the packet link')>=0);
$("bkRenderGuestRow(null,null)");
t('guest row clears for new bookings', el('bkGuest').innerHTML===''&&el('bkSendLink').innerHTML==='');
// accept-change applies the sub dates to the booking
$("document.getElementById('bkStart').value='2026-08-14'");
$("document.getElementById('bkEnd').value='2026-08-20'");
$("(function(){const p=state.projects[1];const b=p.bookings[0];b.pkToken='pkTEST';bkAcceptChange(p.id,b.id,1900000000000,1900172800000);})()");
t('accepting a change rewrites the booking to the suggested dates', (function(){const b=JSON.parse($("JSON.stringify(state.projects[1].bookings[0])"));const ds=t=>{return Number($('dayStart('+t+')'));};return b.start===ds(1900000000000)&&b.end===ds(1900172800000)&&b.status==='confirmed'&&b.pkResp&&b.pkResp.status==='confirmed';})());
t('accepting a change writes the new dates into the open booking fields', (function(){
  const iso=ts=>{const d=new Date(Number($('dayStart('+ts+')')));const p2=v=>String(v).padStart(2,'0');return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate());};
  return el('bkStart').value===iso(1900000000000)&&el('bkEnd').value===iso(1900172800000);
})());
t('Confirm these dates is the accept control', $("String(_bkGuestStatusHTML)").indexOf('Confirm these dates')>=0);
$("openBk()");
t('schedule sheet uses the SitePlumb calendar, not the phone picker', el('bkStart').type==='hidden'&&el('bkRangeLabel')&&el('bkCalMount'));
$("bkCalToggle()");
t('tapping the dates opens the range calendar', el('bkCal')&&el('bkCal').style.display==='block');
$("bkPickDay('2026-08-17')");
$("bkPickDay('2026-08-20')");
$("bkCalDone()");
t('check writes the range onto the schedule sheet', el('bkStart').value==='2026-08-17'&&el('bkEnd').value==='2026-08-20'&&el('bkCal').style.display==='none'&&el('bkRangeLabel').textContent.indexOf('17')>=0);
$("closeBk()");
t('waiting packets refresh after 3s, not half an hour', (function(){
  const now=2000000000000;
  return $("_pkNeedsRefresh({pkToken:'x',pkStamp:"+(now-20000)+"},"+now+")")===true
    && $("_pkNeedsRefresh({pkToken:'x',pkStamp:"+(now-1000)+",pkResp:null},"+now+")")===false
    && $("_pkNeedsRefresh({pkToken:'x',pkStamp:"+(now-4000)+",pkResp:null},"+now+")")===true
    && $("_pkNeedsRefresh({pkToken:'x',pkStamp:"+(now-4000)+",pkResp:{status:'confirmed'}},"+now+")")===false
    && $("_pkNeedsRefresh({pkToken:'x',pkStamp:"+(now-20000)+",pkResp:{status:'confirmed'}},"+now+")")===true;
})());
t('Needs You listens to packet docs instead of waiting for a reopen', $("typeof _pkListenAll")==='function'&&$("String(_pkListenAll)").indexOf('onSnapshot')>=0);
t('coming back to the app wakes Needs You', $("typeof _pkWake")==='function'&&$("String(_pkWake)").indexOf('pkSweep')>=0);
t('a refused first read is not called expired', (function(){
  const src=$("String(renderGuestPacket)");
  return src.indexOf('needs a connection')>=0&&src.indexOf('tries')>=0&&src.indexOf('permission')<0;
})());
t('a one-day window formats as a single date', (function(){
  const same=$("fmtWin({start:1900000000000,end:1900000000000})");
  const span=$("fmtWin({start:1900000000000,end:1900172800000})");
  return same.indexOf('\u2013')<0&&span.indexOf('\u2013')>=0;
})());
t('removing a booking clears its Needs You card', (function(){
  $("(function(){var p=state.projects[1];var b={id:'bkDrop',subName:'Drop Crew',trade:'plumb',start:Date.now()+864e5,end:Date.now()+2*864e5,pkToken:'pkDROP',pkResp:{status:'change',start:Date.now()+3*864e5,end:Date.now()+4*864e5,t:1}};p.bookings.push(b);})()");
  const before=$("JSON.stringify(_nyIssues(visibleProjects()).map(function(i){return i.line;}))").indexOf('Drop Crew')>=0;
  $("(function(){var p=state.projects[1];deleteBooking(p,'bkDrop');})()");
  const after=$("JSON.stringify(_nyIssues(visibleProjects()).map(function(i){return i.line;}))").indexOf('Drop Crew')<0;
  return before&&after;
})());
t('leaving the calendar redraws Needs You', $("String(closeCal)").indexOf('renderToday')>=0);
t('Needs You names the kind of work', $("String(_nyIssues)").indexOf('Date change')>=0&&$("String(_nyIssues)").indexOf('Question')>=0);
t('Needs You covers the six new kinds', $("String(_nyIssues)").indexOf('The crew declined')>=0&&$("String(_nyIssues)").indexOf('Waiting on this crew')>=0&&$("String(_nyIssues)").indexOf('Site not ready')>=0&&$("String(_nyIssues)").indexOf('Homeowner wrote you')>=0&&$("String(_nyIssues)").indexOf('On deck, not booked')>=0&&$("String(_nyOnDeck)").indexOf('prevDone')>=0);
t('Show all and Recent decisions are separate actions', $("String(renderOvCards)").indexOf('openPkLog')>=0&&$("String(renderToday)").indexOf('openCal')>=0);
t('untagged site files stay out of a trade packet', $("docInPacket({docHidden:{},docShown:{}},'plumb',{n:'Construction Contract.pdf'})")===false);
t('a trade-tagged plan is in that packet', $("docInPacket({docHidden:{},docShown:{}},'plumb',{n:'Plumbing Rough-In Plan.pdf',trade:'plumb'})")===true);
t('the packet is a briefing with still-open first', $("String(packetHTML)").indexOf('pkt-strip')>=0&&$("String(packetHTML)").indexOf('For the truck')>=0&&$("String(pktAsk)").indexOf('No dates on the calendar')>=0);
t('answering a spec from the packet does not tear the packet down', $("String(pktFillSpec)").indexOf('closeInfo')<0&&$("String(pktFillSpec)").indexOf('openSpec')>=0);
t('Needs You opens a packet without leaving home', $("String(openPacketFor)").indexOf('openSiteFromOverview')<0);
t('Back returns through the sheet stack', $("String(backToOverview)").indexOf('navPop')>=0&&$("String(navPush)").indexOf('restore')>=0);
t('Gone quiet whispers on the house, not Needs You', $("String(_nyIssues)").indexOf('Gone quiet')<0&&$("String(_siteWhisper)").indexOf('quietLabel(p)')>=0&&$("String(nyCardBits)").indexOf('_siteWhisper')>=0);
/* 2.517.0: a house with nothing logged has no date to count from (Beaumont read "Quiet 20780 days") */
{
  const Q=JSON.parse($(`(function(){var r={},D=864e5,now=Date.now(),keepS=state.session,keepA=state.activeId;state.session={role:'builder',name:'You'};
    var src=state.projects.find(function(x){return x.id==='p2';});var p=JSON.parse(JSON.stringify(src));p.id='quiet_sim';p.sample=false;delete p.doneAt;
    p.logs=[];p.items=[];p.bookings=[];p.permits=[];var SS=stagesFor(p);p.stageDone={};p.stageDone[SS[0].id]=true;
    state.projects.push(p);state.activeId=p.id;
    r.idle=isIdleSite(p);r.none=quietLabel(p);var w=_siteWhisper(p);r.whisper=w&&w.text;var h=houseHTML(p);
    r.houseNone=h.indexOf('Nothing logged yet')>=0;r.houseNum=/Quiet \d+ day/.test(h);
    p.logs=[{t:now-12*D-3600e3,note:'x'}];r.twelve=quietLabel(p);w=_siteWhisper(p);r.w12=w&&w.text;r.h12=houseHTML(p).indexOf('Quiet 12 days')>=0;
    p.logs=[{t:now-1*D-3600e3,note:'x'}];r.one=quietLabel(p);
    p.logs=[{t:now-3600e3,note:'x'}];r.hour=quietLabel(p);
    state.projects=state.projects.filter(function(x){return x.id!=='quiet_sim';});state.session=keepS;state.activeId=keepA;
    return JSON.stringify(r);})()`));
  t('2.517.0 a started house with nothing logged is still quiet, and says Nothing logged yet (no day count)',Q.idle===true&&Q.none==='Nothing logged yet'&&Q.whisper==='Nothing logged yet'&&Q.houseNone&&!Q.houseNum,JSON.stringify(Q));
  t('2.517.0 a note from 12 days ago still reads Quiet 12 days (card and house)',Q.twelve==='Quiet 12 days'&&Q.w12==='Quiet 12 days'&&Q.h12,JSON.stringify(Q));
  t('2.517.0 one day reads Quiet 1 day (singular), and under a day rounds up to it',Q.one==='Quiet 1 day'&&Q.hour==='Quiet 1 day',JSON.stringify(Q));
  t('2.517.0 Nothing logged yet is Agency 11/23, word for word',SRC.indexOf("const QUIET_NONE='Nothing logged yet';   /* Agency 11/23, word for word. */")>=0);
}
/* 2.517.0: the header the crew/homeowner panels cover and the off-screen invite bar are out of page text */
t('2.517.0 the covered header is hidden while a role panel is shown',SRC.indexOf('body:has(#subview.show) header,body:has(#clientview.show) header{visibility:hidden;}')>=0);
t('2.517.0 the invite bar is hidden off-screen and visible when shown (still slides)',/\.invbar\{[^}]*visibility:hidden;[^}]*visibility 0s linear \.28s;/.test(SRC)&&/\.invbar\.show\{transform:translateY\(0\);visibility:visible;/.test(SRC));
t('Gone quiet keeps home under the sheet', (function(){
  asBuilder();
  $('enterDemo()');
  $('showOverview()');
  $('openNextSite("p4")');
  const stacked=$("!!(document.getElementById('nextScrim')&&document.getElementById('nextScrim').classList.contains('show')&&document.getElementById('overview')&&document.getElementById('overview').classList.contains('show'))");
  $('closeNextSite()');
  const home=$("!!(!document.getElementById('nextScrim').classList.contains('show')&&document.getElementById('overview').classList.contains('show'))");
  return stacked===true&&home===true;
})());
t('a house card opens the briefing, not the site', $("String(nyOpenHouse)").indexOf('houseScrim')>=0&&$("String(nyOpenHouse)").indexOf('openSiteFromOverview')<0&&$("String(houseHTML)").indexOf('_nyIssues')>=0);
t('Needs You is one card per house', (function(){
  asBuilder();
  $('enterDemo()');
  $('showOverview()');
  $("_ovSort='attn';renderOvCards()");
  const n=$("(function(){var hs=[].slice.call(document.querySelectorAll('#ovCards .ov-card .st')).map(function(el){return el.textContent;});return hs.filter(function(x){return x.indexOf('Calderwood')>=0;}).length;})()");
  return n===1;
})());
t('Attention uses Needs You language', $("String(renderOvCards)").indexOf('needs you')>=0&&$("String(renderOvCards)").indexOf("_ovSort==='attn'")>=0&&$("SORTLABELS.attn")==='Needs you');
t('empty company does not show All houses', $("String(renderOvCards)").indexOf('if(projs.length&&!q)')>=0&&$("String(renderOvCards)").indexOf('The book is empty')>=0);
t('empty book hides field notes', $("String(renderToday)").indexOf('if(!projs.length)')>=0);
t('empty book hides houses header', $("String(renderOverview)").indexOf("hd.style.display=projs.length")>=0);
t('Needs You opens an inbox', $("String(renderOvCards)").indexOf('All houses')>=0&&$("String(renderOvCards)").indexOf('openNyInbox')>=0&&$("String(inbTabLabel)").indexOf('Needs you')>=0);
t('All houses is a header not a clone', $("String(allNyPreview)").indexOf('slice(0,2)')<0&&$("String(renderOvCards)").indexOf('ov-allhot')>=0&&$("String(allNyPreview)").indexOf('hot')>=0);
t('desktop week pane exists', $("document.getElementById('ovWeek')")&&SRC.indexOf('renderOvWeek')>=0);
t('desktop split at 900, the one desktop threshold', SRC.indexOf('@media(min-width:900px){\n    body.ov-desk .ov-body,')>=0&&SRC.indexOf('min-width:1100px')<0&&$("String(ovDesk)").indexOf('(min-width:900px)')>=0&&$("String(ovDesk)").indexOf('>=900')>=0&&$("String(ovFieldTop)").indexOf('return ovDesk()')>=0);   /* 2.465.0: was 1100 */
t('field notes three taps', SRC.indexOf('function openFieldNote')>=0&&SRC.indexOf('FIELD_KINDS')>=0&&SRC.indexOf("saveBtn').textContent='Send'")>=0);
t('field label meanings tap i', SRC.indexOf('toggleFieldHint')>=0&&SRC.indexOf('fieldKindHint')>=0);
t('visual pass clay is not a label', SRC.indexOf('.tag.ho')>=0&&SRC.indexOf('.pkt-ho{')>=0&&SRC.indexOf('toggle.on{background:var(--ink)')>=0);
t('desk file-to after send', SRC.indexOf('function openFileTo')>=0&&SRC.indexOf('fileToScrim')>=0&&SRC.indexOf('saveFileTo')>=0);
t('sub hat is not overwritten', SRC.indexOf("have==='sub'")>=0&&SRC.indexOf('function applyLiveRole')>=0);
t('new walkthrough is five spots', SRC.indexOf("Glad you")>=0&&SRC.indexOf('teamLegacy:[')>=0&&SRC.indexOf('function startTeamTour')>=0&&SRC.indexOf('function tourPlayCues')>=0);
t('walk is QA-only', SRC.indexOf('function walkAllowed')>=0&&SRC.indexOf('if(!walkAllowed())return')>=0);
t('onboard is company then houses', SRC.indexOf('function openOnboard')>=0&&SRC.indexOf('function afterHouseAdded')>=0&&SRC.indexOf('Add another house')>=0);
t('McCarver lookup is HVAC not excav', $("guessTrade('McCarver Mechanical Heating & Cooling')")==='hvac');
t('after a sub hit Save is next', SRC.indexOf('function subAfterHit')>=0&&SRC.indexOf('function fillSubSpec')>=0&&SRC.indexOf('id="subHit"')>=0);
t('trade picker starts empty not excav', SRC.indexOf('function fillSubSpec')>=0&&SRC.indexOf('<option value="">Trade</option>')>=0);
t('People invite is three buttons', SRC.indexOf("peopleMode==='invite'")>=0&&SRC.indexOf('function inviteHomeownerFlow')>=0&&SRC.indexOf('Who is this code for?')>=0);
t('People is one sheet', SRC.indexOf('function peoplePills')>=0&&SRC.indexOf("peopleMode==='subs'")>=0&&SRC.split('function peoplePills')[1].split('function renderPeople')[0].indexOf('class="ppl-invite"')<0&&SRC.indexOf("openPeopleMode('subs')")>=0);
t('Invite is not a black slab', SRC.split('function peoplePills')[1].split('let _ctNavDir')[0].indexOf("peopleMode==='invite'?' on'")<0);
t('Invite types are outline', SRC.split("if(peopleMode==='invite'")[1].split('if(just&&just.code)')[0].indexOf('b1 b-go')<0);
t('Invite on that page is a heading', SRC.split("if(peopleMode==='invite'")[1].split('if(just&&just.code)')[0].indexOf('ppl-invite-h')>=0);
t('Homeowners pill stays on one row', SRC.indexOf('.ppl-nav .ppl-dirs.ov-sortpills')>=0&&SRC.split('.ppl-nav .ppl-dirs.ov-sortpills')[1].split('}')[0].indexOf('nowrap')>=0&&SRC.split('.ppl-nav .ppl-dirs .ov-sortpill')[1].split('}')[0].indexOf('nowrap')>=0);
t('Company opens People', SRC.indexOf("SET_GEAR_ROW('People'")>=0&&SRC.split('function renderCompany')[1].split('function renderSettings')[0].indexOf('openPeopleMode')>=0);
t('Settings has no Homeowners row', SRC.split('function renderSettings')[1].split('function openEditSites')[0].indexOf("SET_GEAR_ROW('Homeowners'")<0);
t('Send a test is dashed', SRC.indexOf("onclick=\"pushTest()\">Send a test")>=0&&SRC.split("onclick=\"pushTest()\">Send a test")[0].slice(-60).indexOf('add-sub-btn')>=0);
t('info sheet Done outlines when body has a black action', SRC.split('function showInfo')[1].split('function closeInfo')[0].indexOf('hasGo')>=0);
t('invoice compose hides Done', SRC.split('function renderInvoices')[1].slice(0,900).indexOf("foot.style.display='none'")>=0);
t('Field Notes chips start outline', SRC.split('function openFieldNote')[1].split('function openSheet')[0].indexOf("class=\"chip\"+")>=0||SRC.split('function openFieldNote')[1].split('function openSheet')[0].indexOf("class=\"chip\"")>=0);
t('Scan and Website are dashed', SRC.indexOf('.qf-btn')>=0&&SRC.split('.qf-btn{')[1].split('}')[0].indexOf('dashed')>=0);
t('desk home shows the month', SRC.indexOf('function ovDesk')>=0&&SRC.indexOf('body.classList.toggle(\'ov-desk\'')>=0&&SRC.indexOf('function renderOvWeek')>=0);
t('thumbs get tap-height pills', /\.ov-sortpill\{[^}]*min-height:var\(--tap\)/.test(SRC.replace(/\s+/g,' '))&&!/\.ov-sortpill\{[^}]*min-height:36px/.test(SRC.replace(/\s+/g,' '))&&!/\.ov-sortpill\{[^}]*min-height:44px/.test(SRC.replace(/\s+/g,' ')));
t('Workbench sits above sheets', SRC.indexOf('.tour-bubble,.devpanel{z-index:var(--z-tour)')>=0&&SRC.split('#devDot{')[1].slice(0,180).indexOf('z-index:var(--z-')>=0&&SRC.split('async function openDev')[1].slice(0,900).indexOf('devRunCensus')>=0);
t('four office roles exist', SRC.indexOf('const ROLE_MACROS=')>=0&&SRC.indexOf('superintendent:{')>=0&&SRC.indexOf('moneyCo:0')>=0);
t('PM does not get company money by default', /pm:\{[^}]*moneyCo:0/.test(SRC));
t('confirm warns when a role is not the template', SRC.indexOf('This is not the template')>=0&&SRC.indexOf('function teamInvCommit')>=0&&SRC.indexOf('function canGate')>=0);
t('user-facing copy says role not seat', SRC.indexOf('this seat')<0&&SRC.indexOf('Defaults for each role')>=0);
t('role rows are not link-blue', SRC.indexOf('button.subrow')>=0&&SRC.split('button.subrow{')[1].slice(0,80).indexOf('color:inherit')>=0);
t('Team pill stays on for roles', SRC.indexOf("peopleMode==='team'||peopleMode==='roles'")>=0);
t('role list uses a short line', SRC.indexOf('Everything except invoices')>=0&&SRC.indexOf('function roleSummary')>=0);
t('sheet contract exists', SRC.indexOf('function sheetContract')>=0&&SRC.indexOf('function sheetCensusText')>=0&&SRC.indexOf('devRunCensus')>=0);
t('sheet contract ignores picker pills', SRC.split('function sheetContract')[1].slice(0,1200).indexOf('ov-sortpill')>=0&&SRC.split('function sheetContract')[1].slice(0,1200).indexOf('actionBlacks')>=0);
t('second house sheet is short', SRC.indexOf('function afterHouseAdded')>=0&&SRC.split('function afterHouseAdded')[1].split('function openStart')[0].indexOf("if(first)")>=0&&SRC.indexOf('Open this house')>=0);
t('adding a house opens that house', SRC.split('function afterHouseAdded')[1].split('function openStart')[0].indexOf("openSiteFromOverview")>=0&&SRC.split('function afterHouseAdded')[1].split('function openStart')[0].indexOf('showOverview()')>=0);
t('homeowner waits for the share', SRC.indexOf('Waiting for your builder to share this house')>=0&&SRC.indexOf('Ask them to open SitePlumb')>=0);
t('a decision opens that decision', SRC.indexOf("clientGo(\\'specs\\'")>=0&&SRC.indexOf('id="clsel-')>=0);
t('build brief says Sent', SRC.indexOf("by.textContent='Sent.'")>=0&&SRC.indexOf('Not sent. Ask your builder')>=0);
t('needs you names who', SRC.indexOf('function nyWhoSince')>=0);
t('a joined invite publishes that house', SRC.split('function approveClaim')[1].split('function redeemInvite')[0].indexOf('Sync._pushOne(p)')>=0&&SRC.split('function queueSync')[1].slice(0,900).indexOf('Sync.pushAll()')<0);
/* 2.429 - an invited crew saw an empty schedule. The claim carried what the
   crew typed (or their email) and beat the roster name, so crewOwnBk() never
   matched booking.subName. Every writer now stamps a crew with the roster name,
   and the crew phone filters on exactly what the rule compares. */
t('a joining crew is stamped with the roster name, not what they typed', (function(){
  return $(`(function(){
    const keep={projects:state.projects,activeId:state.activeId};
    try{
      state.projects=[{id:951,name:'Crew stamp',street:'Crew stamp',items:[],logs:[],docs:[],subs:[{id:'s1',name:'Clearwater Plumbing',specialty:'plumb'}],
        stageDone:{},selections:[],payments:[],members:{},memberInfo:{},invites:[{code:'CRW1',role:'sub',status:'open',name:'Clearwater Plumbing',trade:'plumb'}]}];
      approveClaim('CRW1','crewU',{name:'Mike Chen',email:'mike@gmail.com'});
      const i=state.projects[0].memberInfo.crewU||{};
      return i.name==='Clearwater Plumbing'&&state.projects[0].members.crewU==='sub';
    }finally{state.projects=keep.projects;state.activeId=keep.activeId;}
  })()`);
})());
t('a joining homeowner keeps their own name', (function(){
  return $(`(function(){
    const keep={projects:state.projects,activeId:state.activeId};
    try{
      state.projects=[{id:952,name:'Ho stamp',street:'Ho stamp',items:[],logs:[],docs:[],subs:[],stageDone:{},selections:[],payments:[],
        members:{},memberInfo:{},invites:[{code:'HOM1',role:'client',status:'open',name:''}]}];
      approveClaim('HOM1','hoU',{name:'Pat Smith',email:'pat@x.com'});
      return (state.projects[0].memberInfo.hoU||{}).name==='Pat Smith';
    }finally{state.projects=keep.projects;state.activeId=keep.activeId;}
  })()`);
})());
t('crew bookings filter on the stamped name, not the session name', (function(){
  return $(`(function(){
    const keepS=state.session;
    try{
      state.session=Object.assign({},keepS||{},{role:'subs',name:'Mike Chen',auth:{uid:'crewU'}});
      const p={memberInfo:{crewU:{name:'Clearwater Plumbing'}}};
      if(typeof crewBkName!=='function')return false;
      const a=crewBkName(p);
      const b=crewBkName({memberInfo:{}});           /* nothing stamped yet: fall back to the session */
      return a==='Clearwater Plumbing'&&b==='Mike Chen';
    }finally{state.session=keepS;}
  })()`);
})());
t('the crew bookings listener uses crewBkName', SRC.split('_attachColls(sid){')[1].slice(0,900).indexOf('crewBkName(p0)')>=0&&SRC.split('_attachColls(sid){')[1].slice(0,900).indexOf("state.session&&state.session.name)||'';")<0);
t('saving one house does not upload the book', SRC.split('function queueSync')[1].slice(0,1200).indexOf('_syncDirty')>=0&&SRC.split('function queueSync')[1].slice(0,1200).indexOf('_pushOne')>=0);
t('homeowner hat survives sign out', SRC.indexOf('function laSaveHat')>=0&&SRC.indexOf("localStorage.getItem('plumb.hats')")>=0&&SRC.split('function liveSignOut')[1].slice(0,700).indexOf('plumb.hats')<0);
t('joined invites are stamped back onto the house', SRC.indexOf('function backfillJoinedInvites')>=0&&SRC.split('function backfillMemberships')[1].slice(0,500).indexOf('backfillJoinedInvites')>=0);
t('a homeowner write does not stamp them builder', SRC.split('async _pushOne')[1].slice(0,4200).indexOf("sessRole==='builder'&&!mem[myUid]")>=0);   /* 2.510.0: window widened for the per-save refusal guard */
t('homeowner listens stay homeowner', SRC.split('function siteRoleFor')[1].slice(0,400).indexOf("if(r==='client')return 'client'")>=0);
t('homeowner settings hide company', SRC.split('function renderSettings')[1].slice(0,500).indexOf("hat!=='client'")>=0);
t('selections keep the house', SRC.indexOf('let _clientHold=null')>=0&&SRC.indexOf('function clientRetryHouse')>=0);
t('hat is remembered on the account', SRC.indexOf('hatRole')>=0&&SRC.indexOf("collection('users').doc(cred.user.uid).get()")>=0);
t('A-Z is by street name not house number', SRC.indexOf('function streetAzKey')>=0&&SRC.split('function renderOvCards')[1].slice(0,2500).indexOf('streetAzKey(a).localeCompare')>=0);
t('homeowner House sits at the bottom', SRC.indexOf('id="clHouseBar"')>=0&&SRC.split('function renderClient')[1].slice(0,1800).indexOf("clHouseBar")>=0);
t('homeowner schedule is above the paper', SRC.indexOf('#calview{z-index:var(--z-sheet);}')>=0);
t('Notifications sheet can send a test', SRC.indexOf('function openNotifyCenter')>=0&&SRC.split('function openNotifyCenter')[1].split('const Org=')[0].indexOf('Send a test')>=0&&SRC.indexOf('function pushTest')>=0);
t('push test targets this phone', SRC.indexOf("fnCall('notifyTest',{token:tok})")>=0&&SRC.indexOf('listenForeground')>=0);
t('Notify object is closed', SRC.split('listenForeground(){')[1].split('function navFor')[0].indexOf('};')>=0);
t('push test refuses leftover tokens', SRC.indexOf("if(!tok){toast('No token yet")>=0);
t('push test is one cloud ding', SRC.split('async function pushTest')[1].split('async function qbConnect')[0].indexOf('showNotification')<0);
t('Needs You includes open field issues', SRC.indexOf('nyOpenItem')>=0&&SRC.indexOf('it.issue||it.status')>=0);
t('Field Notes does not auto-open the camera', SRC.indexOf('function openFieldNote')>=0&&SRC.indexOf("openFieldNote();")>=0&&SRC.split('function openFieldNote')[1].split('function openSheet')[0].indexOf('.click()')<0);
t('Field Notes drop waits', SRC.indexOf('function dropPickPhoto')>=0&&SRC.indexOf('function _fnArmDrop')>=0&&SRC.indexOf('_fnSheetOrder(true)')>=0);
t('P2-6: a deleted entry drops its photos on this phone, history included', $("(function(){const o=window.idbDel;const got=[];window.idbDel=k=>{got.push(k);return Promise.resolve();};const p=state.projects.find(x=>x.id==='p2');const id=987654;p.items.unshift({id,cap:'x',photoId:'phNow',edits:[{snap:{photoId:'phOld'}},{snap:{photoId:'phNow'}}]});Data.removeItem('p2',id);window.idbDel=o;return got.join(',')==='phNow,phOld'&&!p.items.some(i=>i.id===id);})()"));
t('P2-6: a deleted cost line drops its receipts; the confirm says so', $("(function(){const o=window.idbDel;const got=[];window.idbDel=k=>{got.push(k);return Promise.resolve();};const keep=state.activeId;state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');p.costs=p.costs||[];p.costs.push({id:'clZ',rt:'line',label:'Z'},{id:'caZ',rt:'actual',lineId:'clZ',kind:'spent',amount:5,photoId:'phRcpt'});Data.removeCost('clZ');state.activeId=keep;window.idbDel=o;return got.join(',')==='phRcpt'&&!p.costs.some(c=>c.id==='clZ'||c.id==='caZ');})()")&&SRC.indexOf("if(a&&a.photoId)body+=' Its photo is deleted too. You can\\u2019t get it back.';")>=0);
t('D-7: Text this link helper sits under both packet send rows', SRC.indexOf("PKT_TEXT_HELP='<div class=\"pkt-foot mt-1 mb-2\">Opens a text with the link. You press Send.</div>'")>=0&&(SRC.match(/More<\/button><\/div>'\+PKT_TEXT_HELP;/g)||[]).length===2&&SRC.indexOf("sendGuestPacket(\\''+p.id+'\\',\\''+bk.id+'\\')\">Text this link</button><button class=\"btn btn-secondary\" onclick=\"packetMore()\" aria-label=\"More packet actions\">More</button></div>'+PKT_TEXT_HELP")>=0);
t('D-7: helper shows on a real builder packet', $("(function(){const keep=state.session;state.session={role:'builder',name:'You'};const p=state.projects.find(x=>x.id==='p2');const sb=(p.subs||[]).find(s=>s.specialty==='plumb');const h=sb?packetHTML(p,'plumb',sb.id):'';state.session=keep;return h.indexOf('pktTextLink(')>=0&&h.indexOf('Opens a text with the link. You press Send.')>=0;})()"));
t('D-7: no-phone line is the new sentence', SRC.indexOf("No phone number for '+who+' yet. Tap Text this link and pick who gets it, or tap the link below to copy it.")>=0&&SRC.indexOf('No phone on file for')<0&&SRC.indexOf('Opens a text to <b>${who}</b> with the link. You press Send.')>=0);
t('D-7: with a phone, Text this link opens sms: directly, no share sheet, no copy toast', $("(function(){const oS=window._openSms,oT=window.toast,oC=window.copyTextNow;const had=Object.getOwnPropertyDescriptor(navigator,'share');let sms='',shared=0,toasts=0,copied=0;window._openSms=u=>{sms=u;};window.toast=()=>{toasts++;};window.copyTextNow=()=>{copied++;return Promise.resolve();};Object.defineProperty(navigator,'share',{configurable:true,value:()=>{shared++;return Promise.resolve();}});window._pkLastShare={msg:'Hi there',phone:'(248) 555-0134',who:'Clearwater'};pkDoShare();const a=sms==='sms:2485550134?&body=Hi%20there'&&shared===0&&toasts===0&&copied===0;sms='';window._pkLastShare={msg:'Hi',phone:'',who:'X'};pkDoShare();const b=sms===''&&shared===1;window._openSms=oS;window.toast=oT;window.copyTextNow=oC;if(had)Object.defineProperty(navigator,'share',had);else delete navigator.share;return a&&b;})()"));
t('packet share keeps the link', SRC.indexOf('function pkDoShare')>=0&&SRC.indexOf('Text this link')>=0);
t('new packet links point at the light page', SRC.indexOf('app/p.html?packet=')>=0);
t('packet link carries house and dates', $("String(_sharePacketLink)").indexOf('&h=')>=0&&$("String(_sharePacketLink)").indexOf('&s=')>=0);
t('old packet arrival still works', SRC.indexOf('_PACKET_ON_ARRIVAL')>=0);
t('guest packet page is under 50 KB', fs.statSync(path.join(__dirname,'p.html')).size<50000);
(function(){
  const PHTML=fs.readFileSync(path.join(__dirname,'p.html'),'utf8');
  t('guest packet has no eyebrow', !/class="[^"]*\beyebrow\b/.test(PHTML));
  t('guest packet has no lbl', !/class="[^"]*\blbl\b/.test(PHTML));
  t('guest packet uses rows', PHTML.indexOf('row-title')>=0&&PHTML.indexOf('class="sec"')>=0);
  t('guest packet uses the system', PHTML.indexOf('--tap')>=0&&PHTML.indexOf('btn-primary')>=0);
  t('guest packet does not repaint while asking', PHTML.indexOf('function busy()')>=0&&PHTML.indexOf('function apply(g)')>=0&&PHTML.indexOf('if(busy())return')>=0);
  t('guest packet calendar sits above the phone chrome', PHTML.indexOf('cal-acts')>=0&&PHTML.indexOf('padding-bottom:calc(var(--s-8)')>=0);
  t('guest packet pretty-prints inspection dates', PHTML.indexOf('function fmtIso')>=0);
  t('guest packet paints the hero from the URL', PHTML.indexOf('__gpUrlPainted')>=0&&PHTML.indexOf('__packetFixture')>=0);
  t('guest packet marks stale instructions unusable', PHTML.indexOf('The spec changed')>=0&&PHTML.indexOf('old confirm does not count')>=0&&PHTML.indexOf('updated warn')>=0);
  t('guest packet offers crew confirm', PHTML.indexOf('I have these instructions')>=0&&PHTML.indexOf('gpAck')>=0);
  const i=PHTML.indexOf('initializeApp'),a=PHTML.indexOf('appCheck'),f=PHTML.indexOf('firebase.firestore()');
  t('guest packet App Check after initializeApp', i>=0&&a>i&&f>a);
})();
t('Needs You smart tab caps the wall', SRC.indexOf("_inbTab==='smart'")>=0&&SRC.indexOf('Show all ')>=0&&SRC.indexOf('need you now')>=0);
t('Money sheet has invoiced and received', SRC.indexOf('Invoiced')>=0&&(SRC.indexOf('Still due')>=0||SRC.indexOf('Still to pay')>=0)&&SRC.indexOf('openPayments()')>=0);
t('clipboard writeText is promise-aware', !SRC.split('clipboard.writeText(').slice(1).some(chunk=>{
  const head=chunk.slice(0,120);
  return /toast\(/.test(head) && !/\.then\(/.test(head);
}));
t('Money lists invoices as rows', SRC.indexOf('function moneyBillHTML')>=0&&SRC.indexOf('moneyNewInvoice')>=0&&SRC.indexOf('Send an invoice')>=0&&SRC.indexOf('function openChoice')>=0);
t('calendar shout says double-booked', SRC.indexOf('Double-booked ')>=0&&SRC.indexOf('function bkRenderOverlap')>=0);
t('website lookup reads the site', SRC.indexOf('function parseSiteFacts')>=0&&SRC.indexOf('function guessTrade')>=0&&SRC.indexOf('function applySiteUrl')>=0);
t('walkthrough has spoken scripts', SRC.indexOf("f:'s1a'")>=0&&SRC.indexOf('function tourWarmVoice')>=0&&SRC.indexOf('function tourChunks')>=0);
t('walkthrough motion on demo', SRC.indexOf('function tourDemoHouse')>=0&&SRC.indexOf('data-door="field"')>=0&&SRC.indexOf('data-sort=')>=0);
t('baked walkthrough voice', SRC.indexOf('tour-audio/s2a')>=0||SRC.indexOf("f:'s2a'")>=0);
t('walk syncs phrases', SRC.indexOf('function tourPlayCues')>=0&&SRC.indexOf('function tourAvoidCover')>=0);
t('walkthrough studio and cues', SRC.indexOf('function openTourStudio')>=0&&SRC.indexOf('function loadTourCues')>=0);
t('walk hear tools', SRC.indexOf('function tourTrace')>=0&&SRC.indexOf('function tourPrefetch')>=0&&SRC.indexOf('_tourEl')>=0&&SRC.indexOf('play-ac')>=0);
t('walk see tools', SRC.indexOf('function tourSeeSnap')>=0&&SRC.indexOf('__tourSee')>=0);
t('the house list pills are Needs You, decisions, A-Z', $("SORTLABELS.recent")==='Recent decisions'&&$("String(renderOvSortRow)").indexOf('ov-allpill')<0);
t('coming up rest of week is Calendar', $("String(renderToday)").indexOf('openCal')>=0&&$("String(renderToday)").indexOf('comingUpItems')>=0&&$("String(renderToday)").indexOf('Calendar')>=0);
t('the day sheet sits over the calendar', SRC.indexOf('#dayScrim,#idleScrim,#invScrim,#payScrim{z-index:var(--z-sheet-2);}')>=0&&SRC.indexOf('#calview{z-index:var(--z-sheet);}')>=0&&SRC.indexOf('--z-sheet-2:210')>=0&&SRC.indexOf('--z-nav:100')>=0);
t('back to a list keeps your place', $("String(nyOpenHouse)").indexOf("saveScroll('home')")>=0&&$("String(houseLeave)").indexOf("saveScroll('house')")>=0&&$("String(showOverview)").indexOf('applyScroll')>=0&&$("String(closeHouse)").indexOf("applyScroll('home')")>=0);
t('A-Z keeps the portfolio card', $("String(renderOvCards)").indexOf('localeCompare')>=0&&$("String(renderOvCards)").indexOf('nyCardBits')>=0);
t('tapping a house card opens the briefing on home', (function(){
  asBuilder();
  $('enterDemo()');
  $('showOverview()');
  $('nyOpenHouse("p2")');
  const ok=$("!!(document.getElementById('houseScrim')&&document.getElementById('houseScrim').classList.contains('show')&&document.getElementById('overview')&&document.getElementById('overview').classList.contains('show'))");
  $('closeHouse()');
  const home=$("!!(!document.getElementById('houseScrim').classList.contains('show')&&document.getElementById('overview').classList.contains('show'))");
  return ok===true&&home===true;
})());
t('the house briefing lists every still-open fact', (function(){
  asBuilder();
  $('enterDemo()');
  $('nyOpenHouse("p2")');
  const n=Number($("_nyIssues([state.projects.find(function(x){return x.id==='p2';})]).filter(function(i){return !i.cross&&String(i.pid)==='p2';}).length"));
  const rows=Number($("document.querySelectorAll('#houseBody .pkt-or').length"));
  const html=$("document.getElementById('houseBody').innerHTML");
  const capped=n<=3?rows===n:(rows===3&&/Show all/.test(html));
  $('toggleHouseOpen()');
  const rows2=Number($("document.querySelectorAll('#houseBody .pkt-or').length"));
  const html2=$("document.getElementById('houseBody').innerHTML");
  $('closeHouse()');
  return n>=2&&capped&&rows2===n&&/Show less/.test(html2);
})());
t('a house from the list opens the briefing', $("String(renderOvCards)").indexOf('nyOpenHouse')>=0&&$("String(renderOvCards)").indexOf("onclick=\"openSiteFromOverview")<0);
t('home has a field door to log a photo', $("String(renderToday)").indexOf('openLogPick')>=0&&$("String(renderToday)").indexOf('Field Notes')>=0&&$("typeof openLogPick")==='function'&&$("String(openLogPick)").indexOf('logPickHouse')>=0);
t('the briefing keeps field schedule selections money and the desk', (function(){
  const s=$("String(houseHTML)");
  return s.indexOf('logFromHouse')>=0&&s.indexOf('houseGoCal')>=0&&s.indexOf('houseGoMoney')>=0&&s.indexOf('houseGoDesk')>=0&&s.indexOf('Progress')>=0&&s.indexOf('Daily log')>=0&&s.indexOf('Full site')<0&&s.indexOf('hs-doors')>=0;
})());
t('the house briefing does not repeat the street', $("String(houseHTML)").indexOf('This job')<0&&$("String(houseHTML)").indexOf('pkt-head')<0);
t('rooms on the house are doors not a second inbox', $("String(houseHTML)").indexOf('hs-doors')>=0&&$("String(houseHTML)").indexOf("Read and close old lines")<0&&$("String(houseHTML)").indexOf("This house</div>")<0);
t('money is one sentence', $("String(houseMoneyLine)").indexOf("'Paid\\u00a0'")>=0&&$("String(houseMoneyLine)").indexOf("' of\\u00a0'")>=0&&$("String(houseMoneyLine)").indexOf('billed')<0);
t('money line reads Paid {paid} of {net} · owed {out}', (function(){const r=$("(function(){const p=state.projects.find(x=>{const b=billingSummary(x);return b.net>0&&b.paid>0;});if(!p)return null;const b=billingSummary(p);return [houseMoneyLine(p),'Paid\\u00a0'+fmtMoney(b.paid)+' of\\u00a0'+fmtMoney(b.net)+'\\u00a0· owed\\u00a0'+fmtMoney(Math.max(0,b.net-b.paid))];})()");return !!r&&r[0]===r[1];})());
t('settings leads with company', $("String(renderSettings)").indexOf("<h2>Company</h2>")>=0&&$("String(renderSettings)").indexOf("openCompany()")>=0);
t('the homeowner home does not show a percent', $("String(renderClient)").indexOf('% complete')<0);
t('house doors stay two across', $("document.documentElement.innerHTML").indexOf('hs-doors{grid-template-columns:repeat(3')<0&&$("String(houseHTML)").indexOf('hs-door wide')>=0);
t('the first door grid is On this house', $("String(houseHTML)").indexOf('On this house')>=0&&$("String(houseHTML)").indexOf('The rest of this house')>=0);
t('demo Settings can replay the tour', $("String(renderSettings)").indexOf('Replay the tour')>=0&&$("String(startGrandTour)").indexOf("appMode()!=='demo'")>=0);
t('Replay plays the ten-slide book tour', $("String(startGrandTour)").indexOf("startTour('team')")>=0&&$("String(startGrandTour)").indexOf("startTour('grand')")<0&&$("TOUR.team.length")===10);
t('team tour waits for Next', $("String(tourStep)").indexOf('if(_tourSteps===TOUR.team)return')>=0);
t('tour HUD is lab-only', $("String(tourHudPaint)").indexOf('tourHud=1')>=0&&$("String(tourHudPaint)").indexOf("plumbTourHud")<0);
t('Company stays open through the voice', $("String(tourPlayCues)").indexOf("step.title==='Company')closeCompany")<0);
t('tour player stays in the DOM', $("String(tourEnsurePlayer)").indexOf('tourPlayer')>=0);
t('tour HUD off unless ?tourHud=1', $("String(tourHudPaint)").indexOf('tourHud=1')>=0);
t('tour records why it ended', $("String(tourEnd)").indexOf('plumbTourWhy')>=0 && $("String(tourWhy)").indexOf('plumbTourWhy')>=0);
t('camera tap frames the Field Notes sheet', $("String(tourOnFieldOpen)").indexOf('fieldSheet')>=0);
t('Replay starts the tour from Settings', $("String(replayTour)").indexOf('startTour')>=0);
t('Replay starts voice on the tap', $("String(replayTour)").indexOf('setTimeout')<0 && $("String(replayTour)").indexOf('tourUnlockAudio')>=0);
t('Glad you are here stages the book', $("String(tourSceneRect)").indexOf('ovSortRow')>=0);
t('tour camera opens Field Notes not the house picker', $("String(openLogPick)").indexOf('tourOpenFieldNote')>=0 && $("String(tourOpenFieldNote)").indexOf("classList.add('show')")>=0);
t('homeowner briefing uses house doors', $("String(renderClient)").indexOf('On this house')>=0 && $("String(renderClient)").indexOf('The rest of this house')>=0);
t('crew house is one 2x2 door grid, no Still open', (function(){$("window.__ksv=state.session;window.__kss=subSel;window.__kst=subTab");const h=subSiteHTML('Clearwater Plumbing','p2');$("state.session=window.__ksv;subSel=window.__kss;subTab=window.__kst");const g=h.split('hs-doors').length-1;const i=h.indexOf('hs-doors');const grid=h.slice(i,h.indexOf('</div></button></div>',i));return g===1&&(grid.match(/class="hs-door"/g)||[]).length===4&&h.indexOf('The rest of this house')<0&&h.indexOf('Still open')<0&&h.indexOf('pkt-strip')>=0;})());
t('crew briefing uses house doors', $("String(renderSubView)").indexOf('On this house')>=0 && $("String(renderSubView)").indexOf('Your packet')>=0);
t('add-a-crew save stays Save after a hit', $("String(subAfterHit)").indexOf("save.textContent='Save'")>=0);
t('book-a-day names the other house even when days do not overlap', $("String(bkRenderOverlap)").indexOf('Also on')>=0&&$("String(bkRenderOverlap)").indexOf('Not the same days')>=0);
t('homeowner Updates has a shared post on Calderwood', $("!!(state.projects.find(x=>x.id==='p2').items.some(it=>it.share)&&state.projects.find(x=>x.id==='p2').logs.some(l=>l.share))")===true);
t('packet Text this link is on the builder packet', $("String(packetHTML)").indexOf('Text this link')>=0&&$("String(sendGuestPacket)").indexOf('_gpPendingSend')>=0&&$("String(gpApproveSend)").indexOf('Texts send in Live mode')>=0);
t('Orchard Row is off the book in the example', $("!!state.projects.find(x=>x.id==='p9'&&x.doneAt)")===true);
t('Needs You walks live houses only', $("String(allNyPreview)").indexOf('liveProjects')>=0&&$("String(inbRaw)").indexOf('liveProjects')>=0);
t('Coming up walks live houses only', $("String(renderToday)").indexOf('liveProjects')>=0);
t('Find a street is on the book', $("document.getElementById('ovSearch').placeholder")==='Find a street'&&$("String(renderOvCards)").indexOf('Finished')>=0&&$("String(renderOvCards)").indexOf('No house matches')>=0);
t('Mark house finished is on the house (2.516.0 words, one place)', $("String(houseHTML)").indexOf('HOUSE_DONE_WORDS.button')>=0&&$("HOUSE_DONE_WORDS.button")==='Mark house finished'&&$("String(askHouseDone)").indexOf('HOUSE_DONE_WORDS.cancel')>=0&&$("HOUSE_DONE_WORDS.cancel")==='Keep it on the book');
t('finished houses skip photo boot', $("String(hydratePhotos)").indexOf('doneAt')>=0&&$("typeof hydrateHousePhotos")==='function');
t('quiet finished house can ask', $("String(maybeAskDoneHouse)").indexOf('HOUSE_DONE_WORDS.quietBody')>=0&&$("HOUSE_DONE_WORDS.quietBody").indexOf('Nothing new in two weeks')===0&&$("String(houseAskDone)").indexOf('houseLooksFinished')>=0);
{ /* 2.516.0 (Ink 11/17) items 1-4 */
  const ink=JSON.parse($(`(function(){var r={},keep=state.activeId,P0=P(),wasDone=P0.doneAt;
    var esc=function(){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));};
    var on=function(id){return document.getElementById(id).classList.contains('show');};
    /* 1: the banner follows the house this phone holds now */
    var nm=document.getElementById('siteName');var want=P0.street||P0.name;
    nm.textContent='STALE';showSubView();r.subBanner=nm.textContent===want;document.getElementById('subview').classList.remove('show');
    nm.textContent='STALE';rerenderCurrent();r.syncBanner=nm.textContent===want;
    r.signOutReloads=String(liveSignOut).indexOf("load()")>=0;r.enterHeads=String(laEnter).indexOf('updateHeader()')>=0;
    /* 2: on a desk page the document sheet says Got it and closes back to the page; the house stays shut */
    document.body.classList.add('on-house-desk');_houseResume=P0.id;
    showInfo('Scope.pdf','<p>x</p>');var b=document.querySelector('#infoFoot button');r.deskLabel=b?b.textContent:'';
    closeInfo();r.deskInfoShut=!on('infoScrim');r.deskHouseShut=!on('houseScrim');r.deskKeepsResume=_houseResume===P0.id;
    document.body.classList.remove('on-house-desk');
    showInfo('Scope.pdf','<p>x</p>');b=document.querySelector('#infoFoot button');r.houseLabel=b?b.textContent:'';
    _houseResume=null;closeInfo();try{closeHouse();}catch(e){}
    /* 3: Escape closes the top sheet; a confirm is a cancel; the tour keeps Escape */
    document.getElementById('fbScrim').classList.add('show');esc();r.escSheet=!on('fbScrim');
    delete P0.doneAt;document.getElementById('fbScrim').classList.add('show');askHouseDone(P0.id);r.confOpen=on('confirmScrim');
    r.confTitle=document.getElementById('ocTitle')?document.getElementById('ocTitle').textContent:'';
    esc();r.confCancel=!on('confirmScrim')&&!P0.doneAt&&on('fbScrim');esc();r.thenSheet=!on('fbScrim');
    var tc=document.createElement('div');tc.id='tourCatch';document.body.appendChild(tc);document.getElementById('fbScrim').classList.add('show');esc();
    r.tourKeeps=on('fbScrim');tc.remove();document.getElementById('fbScrim').classList.remove('show');
    /* 4: the toast */
    markHouseDone(P0.id,true);r.toast=(document.getElementById('toast')||{}).textContent||'';markHouseDone(P0.id,false);
    if(wasDone)P0.doneAt=wasDone;else delete P0.doneAt;state.activeId=keep;updateHeader();
    return JSON.stringify(r);})()`));
  t('2.516.0 #1: the crew banner names the house this phone holds (crew page, after a sync, sign-out, crew entry)',ink.subBanner&&ink.syncBanner&&ink.signOutReloads&&ink.enterHeads,JSON.stringify(ink));
  t('2.516.0 #2: on a desk page the document sheet closes back to the page, not into the house',ink.deskLabel!=='House'&&ink.deskInfoShut&&ink.deskHouseShut&&ink.deskKeepsResume&&ink.houseLabel==='Back',JSON.stringify(ink));   /* 2.554.0: in a house the way out says Back */
  t('2.516.0 #3: Escape closes the top sheet, a confirm first (as Cancel), and leaves the tour alone',ink.escSheet&&ink.confOpen&&ink.confCancel&&ink.thenSheet&&ink.tourKeeps,JSON.stringify(ink));
  t('2.516.0 #4: Agency words on the ask and the toast',ink.toast.indexOf(' is marked finished. Still in All houses.')>0,JSON.stringify(ink));
}
t('house card kind sits above the fact', $("String(nyCardBits)").indexOf('ov-k')>=0&&$("String(nyCardBits)").indexOf('ov-l')>=0&&$("String(nyCardBits)").indexOf('still need you')<0);
t('decision card kind sits above the fact', $("String(pkCardBits)").indexOf('ov-k')>=0&&$("String(pkCardBits)").indexOf('pkKind')>=0);
t('house doors and Coming up are 16px dark', $("document.documentElement.innerHTML.indexOf('.hs-door .k{font-size:var(--t-md)')>=0&&document.documentElement.innerHTML.indexOf('.td-soontx{flex:1;font-size:var(--t-md);color:var(--ink)')>=0&&document.documentElement.innerHTML.indexOf('.pkt-or .k{font-weight:650;font-size:var(--t-md)')>=0")===true);
t('empty search says No house matches before All clear', $("String(renderOvCards)").indexOf("q&&!list.length&&!finished.length")>=0&&$("String(renderOvCards)").indexOf('No house matches')<$("String(renderOvCards)").indexOf('All clear'));
t('card need you is 14px dark', $("document.documentElement.innerHTML.indexOf('.ov-hero .hl{font-size:var(--t-sm)')>=0&&document.documentElement.innerHTML.indexOf('.ov-hero .hl{font-size:var(--t-sm);font-weight:650;letter-spacing:.02em;color:var(--ink)')>=0")===true);
t('demo persist does not toast quota', $("String(persist)").indexOf("appMode()!=='real'")>=0&&$("String(persist)").indexOf('house list is too big')>=0);
t('tour closes Field Notes when leaving the slide', $("String(tourCloseFieldNote)").indexOf('closeLogPick')>=0 && $("String(tourStep)").indexOf('tourCloseFieldNote')>=0);
t('rest of house gold is that band only', $("String(tourSceneRect)").indexOf('nextElementSibling')>=0);
t('company gold is the whole modal', $("String(tourSceneRect)").indexOf("scr.querySelector('.pmodal')")>=0);
t('tour honors locked card side', $("String(tourAvoidCover)").indexOf('_tourBubSide')>=0);
t('label hole does not die on a zero rect', $("String(holeOpen)").indexOf('pointerEvents')>=0);
t('Field Notes wait for the builder tap', $("TOUR.team[1].play.filter(function(c){return c.f==='s2d'&&c.waitTap==='.ov-field';}).length")>=1);
t('McCarver URL guesses HVAC', $("guessTrade('https://www.mccarvermech.com/ Mccarver Mechanical')")==='hvac'&&$("guessTrade('mccarvermech')")==='hvac');
t('a desk room comes back to the house', $("String(backToHouse)").indexOf('nyOpenHouse')>=0&&$("String(houseGoDesk)").indexOf('_houseResume')>=0&&$("String(houseGoDesk)").indexOf('on-house-desk')>=0);
t('desk opens the site before it hides the house', $("String(houseGoDesk)").indexOf('openSiteFromOverview')<$("String(houseGoDesk)").indexOf("hs.classList.remove('show')"));
t('daily log on the house hides the extra camera', $("document.documentElement.innerHTML").indexOf('on-house-desk #view-log .site-field')>=0);
t('permits from a scrolled house stay on the desk', (function(){
  asBuilder();$('enterDemo()');$('showOverview()');$('nyOpenHouse("p2")');
  const body=el('houseBody');if(body)body.scrollTop=400;
  $('houseGoDesk("permits")');
  const desk=$("document.body.getAttribute('data-desk')")==='permits';
  const bookOff=!$("document.getElementById('overview').classList.contains('show')");
  const houseOff=!$("document.getElementById('houseScrim').classList.contains('show')");
  const pane=$("document.getElementById('view-build').classList.contains('active')");
  $('backToHouse()');$('closeHouse()');
  return desk&&bookOff&&houseOff&&pane;
})());
t('a packet from the house hides the briefing then comes back', (function(){
  asBuilder();
  $('enterDemo()');
  $('showOverview()');
  $('nyOpenHouse("p2")');
  $('houseLeave(function(){openPacketFor("p2","plumb")})');
  const hidden=$("!!(!document.getElementById('houseScrim').classList.contains('show')&&document.getElementById('infoScrim').classList.contains('show'))");
  $('closeInfo()');
  const back=$("!!(document.getElementById('houseScrim').classList.contains('show')&&!document.getElementById('infoScrim').classList.contains('show'))");
  $('closeHouse()');
  return hidden===true&&back===true;
})());
t('still-open on the house shows three then all', $("String(houseHTML)").indexOf('toggleHouseOpen')>=0&&$("String(houseHTML)").indexOf('houseGoFact')>=0&&$("String(houseHTML)").indexOf('Show all')>=0);
t('selections from the house opens finishes', $("String(houseGoDesk)").indexOf("decSeg('selections')")>=0&&$("String(houseHTML)").indexOf('data-door="sel"')>=0);
t('closing the house does not pop the page stack', $("String(closeHouse)").indexOf('navPop')<0);
t('Needs You does not open the calendar', $("String(_nyIssues)").indexOf('openCalOn')<0);
t('a blocked crew opens the booking', $("String(_nyIssues)").indexOf("is blocked")>=0&&$("String(_nyIssues)").indexOf('openBk')>=0&&$("String(_bkBriefHTML)").indexOf('This crew is blocked')>=0);
t('a homeowner note opens a reply', $("String(_nyIssues)").indexOf('nyOpenHomeowner')>=0&&$("typeof nyOpenHomeowner")==='function'&&$("String(nyHoSend)").indexOf('reply')>=0);
t('waiting shows ask this crew again', $("String(_bkBriefHTML)").indexOf('Ask this crew again')>=0&&$("String(bkRenderGuestRow)").indexOf('_bkBriefHTML')>=0);
t('the tapped reason leads the booking', $("String(_nyIssues)").indexOf("openBk('${p.id}|${b.id}','wait')")>=0&&$("String(openBk)").indexOf('_bkLead')>=0&&$("String(bkLeadOrder)").indexOf('appendChild')>=0);
t('booking alerts have a gap', $("!!document.getElementById('bkAlerts')")===true&&$("document.documentElement.innerHTML").indexOf('.bk-alerts{display:flex;flex-direction:column;gap:12px')>=0);
t('the packet link sits after the review', $("!!document.getElementById('bkSendLink')")===true&&$("String(bkRenderGuestRow)").indexOf('sendGuestPacket')<0&&$("String(bkRenderSendLink)").indexOf('sendGuestPacket')>=0);
t('a sent packet updates live', $("String(persist)").indexOf('pkPublishSoon')>=0&&$("String(pkPublishOne)").indexOf("update(")>=0&&$("String(pkPublishOne)").indexOf('resp')<0&&$("String(_gpListen)").indexOf('onSnapshot')>=0);
t('packet updates say what changed', $("typeof pkDiffWhat")==='function'&&$("String(_gpRender)").indexOf('gp-updated')>=0&&$("String(pkPublishOne)").indexOf('lastChange')>=0&&$("typeof pkOfferTellThem")==='function');
t('double-booked names the dates', $("typeof _dblWhere")==='function'&&$("String(_bkBriefHTML)").indexOf('_dblWhere')>=0&&$("String(_bkBriefHTML)").indexOf('See their calendar')>=0&&$("typeof openCalCrew")==='function'&&$("String(calVisibleBookings)").indexOf('calCrewFilter')>=0);
t('2.508.0: a refused org get does not create that org; a missing doc is readable', $("String(Org._adopt)").indexOf('A missing org is refused')<0&&$("String(Org._adopt)").indexOf('rules allow get when it does not exist')>=0&&$("String(Org.push)").indexOf('_canWrite')>=0&&$("String(Org._pickId)").indexOf('_houseOrgs')>=0);
t('QA logins can open the workbench', $("typeof devQa")==='function'&&$("String(devAllowed)").indexOf('devQa')>=0&&$("String(devQa)").indexOf('pmgottschalkqa')>=0);
t('a packet reply notifies the builder', $("String(_pkStamp)").indexOf('Notify.push')>=0&&$("String(_pkStamp)").indexOf('asked')>=0);
t('Open items is not a second inbox', $("String(renderOvSortRow)").indexOf('openOpenItems')<0);
t('the packet lists the other house facts', $("String(pktAsk)").indexOf('_nyIssues')>=0);
t('closing a spec does not pop the page stack', $("String(closeSpec)").indexOf('navPop')<0&&$("String(closeRecord)").indexOf('navPop')<0&&$("String(closeBk)").indexOf('navPop')<0);
t('a homeowner note opens on home', $("String(todayGoRecord)").indexOf('openSiteFromOverview')<0&&$("String(todayGoRecord)").indexOf('openRecord')>=0);
t('the packet log keeps the packet under a record', $("String(renderPacketLog)").indexOf('closePktLog();openRecord')<0);
t('a missing-spec notify opens the packet', $("String(openSpecBlock)").indexOf('openPacket')>=0&&$("String(openSpecBlock)").indexOf('showInfo')<0);
t('the day sheet stays under the booking', $("String(renderDay)").indexOf('closeDay();openBk')<0);
t('Needs You spec path stays on the packet', (function(){
  asBuilder();
  $('enterDemo()');
  const p=$("state.projects.find(function(x){return x.id==='p2';})");
  if(!p)return false;
  $('openPacketFor("p2","plumb")');
  const afterOpen=$("!!(document.getElementById('infoScrim')&&document.getElementById('infoScrim').classList.contains('show')&&document.getElementById('overview')&&document.getElementById('overview').classList.contains('show'))");
  const selId=$("(function(){var p=state.projects.find(function(x){return x.id==='p2';});var g=tradeSpecGaps(p,'plumb');return g[0]&&g[0].id;})()");
  if(!selId)return afterOpen===true;
  $('pktFillSpec('+selId+')');
  const stacked=$("!!(document.getElementById('specScrim').classList.contains('show')&&document.getElementById('infoScrim').classList.contains('show')&&document.getElementById('overview').classList.contains('show'))");
  $('closeSpec()');
  const restored=$("!!(!document.getElementById('specScrim').classList.contains('show')&&document.getElementById('infoScrim').classList.contains('show')&&document.getElementById('overview').classList.contains('show'))");
  $('closeInfo()');
  const home=$("!!(!document.getElementById('infoScrim').classList.contains('show')&&document.getElementById('overview').classList.contains('show'))");
  return afterOpen===true&&stacked===true&&restored===true&&home===true;
})());
t('a waiting packet is gated to two days', $("String(_nyWaiting)").indexOf('48*3600*1000')>=0);
t('site-not-ready is only today or tomorrow', $("String(_nySiteNotReady)").indexOf('864e5')>=0);
t('a date change opens the booking, not a one-tap confirm', $("String(_nyIssues)").indexOf("go:`openBk(")>=0&&$("String(renderToday)").indexOf('nyConfirm')<0);
t('a date change opens the booking, not a one-tap confirm', $("String(_nyIssues)").indexOf("go:`openBk(")>=0&&$("String(renderToday)").indexOf('nyConfirm')<0);
t('a question opens its own sheet', $("String(_nyIssues)").indexOf('nyOpenAsk')>=0&&$("typeof nyOpenAsk")==='function');
t('packet cards do not use the guest-page black button', $("String(renderToday)").indexOf('gp-btn go')<0);
t('the red mark is reserved for blockers', $("String(_nyIssues)").indexOf("lvl:'msg'")>=0);
t('confirming dates writes a decision receipt', $("String(bkAcceptChange)").indexOf('pkLogAdd')>=0&&$("typeof openPkLog")==='function');
t('the example build includes a packet date change', (function(){
  const b=JSON.parse($("JSON.stringify((state.projects.find(function(p){return p.id==='p2';})||{}).bookings||[])"));
  return b.some(function(x){return x.id==='bk_p2d'&&x.pkResp&&x.pkResp.status==='change'&&x.pkQOpen===1;});
})());
t('the example build includes declined, waiting, and a homeowner note', (function(){
  const p=JSON.parse($("JSON.stringify(state.projects.find(function(x){return x.id==='p2';})||{})"));
  const declined=(p.bookings||[]).some(function(b){return b.status==='declined';});
  const waiting=(p.bookings||[]).some(function(b){return b.pkSent&&!b.pkResp;});
  const ho=(p.items||[]).some(function(i){return i.client;});
  const blocked=(p.avail||[]).some(function(a){return a.subName==='Clearwater Plumbing';});
  return declined&&waiting&&ho&&blocked;
})());
t('house cards whisper a waiting sub', $("String(nyCardBits)").indexOf('_siteWhisper')>=0&&$("typeof _siteWhisper")==='function');
t('a date change whispers on the house card', (function(){
  $("(function(){var p=state.projects[1];p._whBk={id:'bkWhis',subName:'Whisper Crew',trade:'plumb',start:Date.now()+864e5,end:Date.now()+2*864e5,pkToken:'pkWH',pkResp:{status:'change',start:Date.now()+3*864e5,end:Date.now()+4*864e5,t:1},pkQOpen:0};p.bookings.push(p._whBk);_ovSort='az';renderOvCards();})()");
  const html=$("document.getElementById('ovCards').innerHTML");
  $("(function(){var p=state.projects[1];p.bookings=p.bookings.filter(function(b){return b.id!=='bkWhis';});delete p._whBk;_ovSort='attn';renderOvCards();})()");
  return html.indexOf('asked for')>=0;
})());
t('the packet page keeps listening after it opens', $("String(renderGuestPacket)").indexOf('_gpListen')>=0&&$("String(_gpListen)").indexOf('onSnapshot')>=0);
t('a painted packet is not wiped on a slow retry', $("String(renderGuestPacket)").indexOf('painted')>=0&&$("String(renderGuestPacket)").indexOf('20000')>=0);
t('answers are stamped onto the booking so Needs You can show them', $("String(_pkStamp)").indexOf('pkQs')>=0);
t('the live packet is refreshed with new docs and specs', $("typeof pkPublishOne")==='function'&&$("String(pkPublishOne)").indexOf('docs')>=0&&$("String(persist)").indexOf('pkPublishSoon')>=0&&$("String(pkPublishOne)").indexOf('.resp')<0);


/* ════ 14l · PRIVACY & LEGAL + ACCOUNT DELETION ════ */
S('legal');
asBuilder();
t('legal + delete-account plumbing present', $("typeof openLegal")==='function'&&$("typeof openDeleteAccount")==='function'&&$("typeof delAcctExecute")==='function'&&$("typeof _delWipeLocal")==='function');
t('policy urls point at the app folder', $("LEGAL_URL.privacy")==='https://siteplumb.com/app/privacy.html'&&$("LEGAL_URL.terms")==='https://siteplumb.com/app/terms.html');
t('forgot-password names the real sender', $("liveForgot.toString().indexOf('noreply@siteplumb.com')>=0")===true);
t('confirm and reset emails open the app', $("typeof authActionSettings")==='function'&&$("JSON.stringify(authActionSettings())").indexOf('handleCodeInApp')>=0&&$("JSON.stringify(authActionSettings())").indexOf('true')>=0);
t('the continue url is the app folder', $("String(authContinueUrl)").indexOf('/app/')>=0&&$("String(liveForgot)").indexOf('authActionSettings')>=0);
t('verify and resend use the same continue url', $("String(_evSend)").indexOf('authActionSettings')>=0&&$("String(pwResetResend)").indexOf('authActionSettings')>=0);
t('sign-in form carries the consent line', (el('laForm').innerHTML.indexOf('Terms of Service')>=0)&&(el('laForm').innerHTML.indexOf('privacy.html')>=0));
$('renderSettings()');
t('settings shows the Privacy & legal row (builder)', el('settingsBody').innerHTML.indexOf('Privacy &amp; legal')>=0);
asSub('Ray Delgado');$('renderSettings()');
t('settings shows the row for subs too', el('settingsBody').innerHTML.indexOf('Privacy &amp; legal')>=0);
const _zm='mailto:hello@siteplumb.com?subject=Zoom%20onboarding';
const _setLinks=()=>Array.from(D.querySelectorAll('#settingsBody a.row')).map(x=>[x.querySelector('.row-title').textContent,x.querySelector('.row-sub').textContent,x.getAttribute('href'),x.getAttribute('target')||'']);
{const _cv=el('clientview'),_cvOn=_cv.classList.contains('show');_cv.classList.remove('show');
const _site=['siteplumb.com','How SitePlumb works','https://siteplumb.com','_blank'],_hoSite=['siteplumb.com','How SitePlumb works for homeowners','https://siteplumb.com/homeowners.html','_blank'];
const _bldRows=[['Free Zoom setup','Your first house, set up with you on a call. Free while early.',_zm,''],['Email SitePlumb','hello@siteplumb.com','mailto:hello@siteplumb.com',''],_site];
const _linksAs=(who,want)=>{$('renderSettings()');const got=_setLinks();t('settings links for '+who, JSON.stringify(got)===JSON.stringify(want)&&el('settingsBody').innerHTML.lastIndexOf('row-sub">'+want[want.length-1][1])<el('settingsBody').innerHTML.indexOf('Privacy &amp; legal'), JSON.stringify(got));};
_linksAs('crew: site only',[_site]);
asBuilder();_linksAs('builder: Zoom setup, hello@, site above Privacy',_bldRows);
asClient('p3');_linksAs('homeowner: homeowners page only',[_hoSite]);
$("state.session={role:'builder',name:'You',member:{role:'client'}}");_linksAs('builder account wearing the homeowner hat',[_hoSite]);
$("state.session={role:'builder',name:'You',member:{role:'sub'}}");_linksAs('builder account wearing the crew hat',[_site]);
asSub('Ray Delgado');if(_cvOn)_cv.classList.add('show');}
t('sign-in offers the free Zoom setup under Just looking', (function(){const e=D.querySelector('.login-explore + a.login-explore');return !!(e&&e.previousElementSibling.textContent==='Just looking? Open the example build'&&e.textContent==='New to SitePlumb? Get a free Zoom setup.'&&e.getAttribute('href')===_zm);})());
t('demo bar ends with Like it? Free Zoom setup', (function(){const e=el('excBanner').lastElementChild;return !!(e&&e.tagName==='A'&&e.textContent==='Like it? Free Zoom setup'&&e.getAttribute('href')===_zm);})());
asBuilder();
// demo / no-live-account: hub offers policies but no server deletion
$('openLegal()');
t('legal hub renders both policy rows', el('legalBody').innerHTML.indexOf('Privacy Policy')>=0&&el('legalBody').innerHTML.indexOf('Terms of Service')>=0);
t('no delete row without a live account', el('legalBody').innerHTML.indexOf('Delete my account')<0);
$('closeLegal()');
// live account: delete row appears; preview renders; DELETE gate arms the button
$("state.session.auth={uid:'simU1'}");
$('openLegal()');
t('delete row appears with a live account', el('legalBody').innerHTML.indexOf('Delete my account')>=0);
$('closeLegal()');
$("window.__realFnCall=window.fnCall;window.fnCall=async(n,d)=>{window.__fnLog=(window.__fnLog||[]).concat([{n,d}]);return (d&&d.confirm)?{ok:true,deleted:{sites:1,memberships:1}}:{ok:true,preview:{ownedSites:['288 Calderwood Ln'],memberSites:2,qb:true}};}");
await $('openDeleteAccount()');
t('preview lists the owned site by name', el('delAcctBody').innerHTML.indexOf('288 Calderwood Ln')>=0);
t('preview counts stripped memberships + qb', el('delAcctBody').innerHTML.indexOf('2 other sites')>=0&&el('delAcctBody').innerHTML.indexOf('QuickBooks')>=0);
t('confirm button starts disabled', el('delAcctGo').disabled===true);
setVal('delAcctInput','delete');$('delAcctGate()');
t('lowercase does not arm it', el('delAcctGo').disabled===true);
setVal('delAcctInput','DELETE');$('delAcctGate()');
t('typed DELETE arms it', el('delAcctGo').disabled===false);
$("localStorage.setItem('plumb.state.real.v1','x');localStorage.setItem('plumb.liveAuth','y');localStorage.setItem('plumbPendingInvite','z')");
$("window.__snapSt=JSON.stringify(state)");
await $('delAcctExecute()');
t('execute sent {confirm:true} after the preview call', (function(){const L=JSON.parse($("JSON.stringify(window.__fnLog)"));return L.length===2&&!L[0].d.confirm&&L[1].d.confirm===true;})());
t('device wiped: real store, live profile, pending invite all gone', $("localStorage.getItem('plumb.state.real.v1')")===null&&$("localStorage.getItem('plumb.liveAuth')")===null&&$("localStorage.getItem('plumbPendingInvite')")===null);
t('goodbye copy shown', el('delAcctBody').innerHTML.indexOf('deleted')>=0);
t('memory signed out too', $('state.session')===null&&Number($('state.projects.length'))===0);
$("state=JSON.parse(window.__snapSt);delete window.__snapSt");$('persist()');
$('closeDelAcct()');$("state.session.auth=undefined");$("window.fnCall=window.__realFnCall");$("delete window.__fnLog");
// Regression (Peter, iPhone, 2026-07-16): stale plumb.mode='real' + stored firebase
// profile + DEMO session must NOT offer the device-only erase row.
$("localStorage.setItem('plumb.mode','real')");
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',email:'p@x.test',name:'P',uid:'uN8'}))");
$('openLegal()');
t('stale-mode demo session gets no erase row', el('legalBody').innerHTML.indexOf('device-only account')<0);
t('and shows the once-signed-in note instead', el('legalBody').innerHTML.indexOf('once you are signed in')>=0);
$('closeLegal()');
// a genuine device-only account in a live session DOES get the row
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'local',email:'d@x.test',name:'D'}))");
$("state.session={role:'builder',name:'D',mode:'real'}");
$('openLegal()');
t('local-provider account in a live session gets the erase row', el('legalBody').innerHTML.indexOf('Erase this device-only account')>=0);
$('closeLegal()');
$("localStorage.removeItem('plumb.mode')");$("localStorage.removeItem('plumb.liveAuth')");
asBuilder();

/* ════ 14m · PER-ACCOUNT WORKSPACES (shared-computer isolation) ════ */
S('per-account stores');
t('store plumbing present', $("typeof _realOwner")==='function'&&$("typeof _migrateRealStore")==='function'&&$("typeof _orphanSessionGuard")==='function');
$("localStorage.setItem('plumb.mode','real')");
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uA',email:'a@x.test'}))");
t('live store is keyed by the account', $('storeKey()')==='plumb.state.real.uA.v1');
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uB',email:'b@x.test'}))");
t('a second account gets its own key', $('storeKey()')==='plumb.state.real.uB.v1');
$("localStorage.removeItem('plumb.liveAuth')");
t('no account falls back to the device key', $('storeKey()')==='plumb.state.real.device.v1');
// migration: legacy shared store hands itself to the signed-in owner, once
$("localStorage.setItem('plumb.state.real.v1','legacy-payload')");
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uA'}))");
t('migration reports work done', $('_migrateRealStore()')===true);
t('legacy store migrated to its owner and retired', $("localStorage.getItem('plumb.state.real.uA.v1')")==='legacy-payload'&&$("localStorage.getItem('plumb.state.real.v1')")===null);
$("localStorage.setItem('plumb.state.real.v1','second-legacy')");
$('_migrateRealStore()');
t('migration never clobbers an existing store', $("localStorage.getItem('plumb.state.real.uA.v1')")==='legacy-payload'&&$("localStorage.getItem('plumb.state.real.v1')")===null);
t('migration is a no-op when nothing is left', $('_migrateRealStore()')===false);
// orphan guard: an account session with no saved profile signs out at boot
$("localStorage.removeItem('plumb.liveAuth')");
$("window.__snapS2=JSON.stringify(state.session)");
$("state.session={role:'builder',mode:'real',auth:{uid:'ghost'}}");
t('orphan account session cleared at boot', $('_orphanSessionGuard()')===true&&$('state.session')===null);
$("state.session=JSON.parse(window.__snapS2);delete window.__snapS2");
t('a healthy session is left alone', $('_orphanSessionGuard()')===false&&$('state.session')!==null);

/* ════ 14n · JOB COSTING: pooled exposure, contracts, revisions, projections, report ════ */
S('job costing math');
const JC=(costs,extra)=>"JSON.stringify(costLineRollup({costs:"+JSON.stringify(costs)+"},'L'))";
const r1=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:4000}])));
t('legacy shape preserved: unlinked payment soaks into contract capacity', r1.exposure===10000&&r1.committed===10000&&r1.spent===4000, JSON.stringify(r1));
const r2=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:11500}])));
t('unlinked overflow adds on top and flags', r2.exposure===11500&&r2.overflow===1500&&r2.paidOver===true, JSON.stringify(r2));
const r2b=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:17500}])));
t('direct spending with no contract is never amber', r2b.exposure===17500&&r2b.paidOver===false, JSON.stringify(r2b));
const r3=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:4000,toward:'C1'}])));
t('linked payment rides inside its contract', r3.exposure===10000&&r3.spent===4000&&r3.overpaid===0, JSON.stringify(r3));
const r4=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:11500,toward:'C1'}])));
t('linked overpay lifts exposure and goes amber', r4.exposure===11500&&r4.overpaid===1&&r4.paidOver===true, JSON.stringify(r4));
const r5=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000,adds:[{t:1,amount:3000,note:'CO 1'}]}])));
t('contract adds raise the signed total', r5.committed===13000&&r5.exposure===13000, JSON.stringify(r5));
const r6=JSON.parse($(JC([{rt:'line',id:'L',budget:20000,expect:28000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000}])));
t('Now expecting overrides the projection', r6.projected===28000&&r6.expect===28000, JSON.stringify(r6));
const r7=JSON.parse($(JC([{rt:'line',id:'L',budget:20000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:25000}])));
t('projection floors at exposure when no override', r7.projected===25000&&r7.over===true, JSON.stringify(r7));
const r8=JSON.parse($(JC([{rt:'line',id:'L',budget:30000},{rt:'actual',id:'C1',lineId:'L',kind:'committed',amount:10000},{rt:'actual',id:'C2',lineId:'L',kind:'committed',amount:5000},{rt:'actual',id:'P1',lineId:'L',kind:'spent',amount:4000}])));
t('two contracts pool capacity for unlinked payments', r8.exposure===15000&&r8.committed===15000, JSON.stringify(r8));
t('summary carries projected', typeof JSON.parse($("JSON.stringify(costSummary(state.projects[0]))")).projected==='number');
t('job cost csv has the report columns', $("jobCostCsv(state.projects[0])").indexOf('Original budget')>=0&&$("jobCostCsv(state.projects[0])").indexOf('Projected final')>=0);
t('accountant csv gained contract and QuickBooks columns', $("costsCsv(state.projects[0])").indexOf('Toward contract')>=0&&$("costsCsv(state.projects[0])").indexOf('QuickBooks')>=0);

S('job costing surfaces');
asBuilder();$("state.activeId='p1'");
$('renderBuild()');
t('money card shows Projected and Tracking', $("document.body.innerHTML.indexOf('Projected')")>=0&&$("document.body.innerHTML.indexOf('Tracking')")>=0);
$('openBudget()');
$('moneyMore()');
t('budget sheet offers the job cost report', $("document.getElementById('choiceBody').innerHTML.indexOf('Cost report')")>=0);
$('closeChoice()');
$('openJobCost()');
t('report opens with a whole-build total row', $("document.getElementById('jcScrim').classList.contains('show')")===true&&$("document.getElementById('jcBody').innerHTML.indexOf('Whole build')")>=0);
$('closeJobCost()');
$('openCostActual(null,"a4")');
$("setCaKind('spent')");
t('single contract on the line auto-selects as toward', $("document.getElementById('caTowardWrap').style.display")!=='none'&&$("document.getElementById('caToward').value")==='aa5');
t('payee answers itself from the contract', $("document.getElementById('caPayeeAuto').style.display")!=='none'&&$("document.getElementById('caPayeeWrap').style.display")==='none'&&$("document.getElementById('caPayeeAuto').innerHTML").indexOf('from the contract')>=0);
setVal('caAmount','2500');
$('saveCostActual()');
const conPayee=$("((state.projects[0].costs||[]).find(a=>a.id==='aa5')||{}).payee");
const paid=JSON.parse($("JSON.stringify((state.projects[0].costs||[]).filter(a=>a.rt==='actual'&&a.kind==='spent'&&a.toward==='aa5'&&a.lineId==='a4'))"));
t('payment saved with the contract payee, no typing', paid.length===1&&paid[0].payee===conPayee&&paid[0].t>0, JSON.stringify(paid));
$('openCostActual("'+paid[0].id+'")');
t('reopening keeps the quiet auto line', $("document.getElementById('caPayeeAuto').style.display")!=='none');
$('caPayeeShowManual()');
t('change link reveals the manual picker prefilled', $("document.getElementById('caPayeeWrap').style.display")!=='none'&&($("document.getElementById('caPayeeSel').value")===conPayee||$("document.getElementById('caPayee').value")===conPayee));
$('closeCostActual()');

S('payee memory, labels, one-tap deposit');
$("state.projects[0].costs.push({rt:'actual',id:'zzhist',lineId:'',kind:'spent',amount:5,payee:'One Off Vendor',t:Date.now()})");
$('openCostActual()');
t('picker remembers every payee the site has paid', $("document.getElementById('caPayeeSel').innerHTML").indexOf('One Off Vendor')>=0);
t('Contracted asks who the contract is with', $("document.getElementById('caPayeeLab').textContent")==='Contract with');
$("setCaKind('spent')");
t('Paid asks who you paid', $("document.getElementById('caPayeeLab').textContent")==='Paid to');
$("document.getElementById('caLine').value=''");$('caLineChanged()');
$("document.getElementById('caPayeeSel').value='__other'");$('caPayeeChange()');
setVal('caPayee','one off vendor');setVal('caAmount','7');
$('saveCostActual()');
const canon=JSON.parse($("JSON.stringify((state.projects[0].costs||[]).filter(a=>a.rt==='actual'&&a.amount===7))"));
t('typed lowercase reuses the stored spelling - one QuickBooks vendor', canon.length===1&&canon[0].payee==='One Off Vendor', JSON.stringify(canon));
$('openCostActual("aa5")');
t('contract editor offers one-tap payment', $("document.getElementById('caAddWrap').innerHTML").indexOf('Log a payment toward this contract')>=0);
$("caLogPaymentToward('aa5')");
t('one tap lands in a prefilled payment', $("_caKind")==='spent'&&$("document.getElementById('caToward').value")==='aa5'&&$("document.getElementById('caPayeeAuto').style.display")!=='none');
$('closeCostActual()');

const roll=JSON.parse($("JSON.stringify(costLineRollup(state.projects[0],'a4'))"));
t('line exposure unchanged by a linked partial payment', roll.exposure===71800&&roll.spent===2500, JSON.stringify(roll));
$('openCostLine("a4")');
setVal('clBudget','78000');
$('clBudgetChanged()');
t('changing a budget reveals the reason field', $("document.getElementById('clRevWrap').style.display")==='block');
setVal('clRevNote','Sim change order');
setVal('clExpect','82000');
$('saveCostLine()');
const line=JSON.parse($("JSON.stringify(costLines(state.projects[0]).find(l=>l.id==='a4'))"));
t('revision recorded with from, to and reason', line.revs&&line.revs.length===1&&line.revs[0].from===74000&&line.revs[0].to===78000&&line.revs[0].note==='Sim change order', JSON.stringify(line.revs));
t('expecting override stored', Number(line.expect)===82000, JSON.stringify(line.expect));
const roll2=JSON.parse($("JSON.stringify(costLineRollup(state.projects[0],'a4'))"));
t('projection follows the override', roll2.projected===82000, JSON.stringify(roll2));
$('openCostActual("aa5")');
t('contract editor offers add-to-contract with history', $("document.getElementById('caAddWrap').innerHTML.indexOf('Add to this contract')")>=0);
setVal('caAddAmt','3000');setVal('caAddNote','Sim CO');
$('caAddSave()');
const con=JSON.parse($("JSON.stringify((state.projects[0].costs||[]).find(a=>a.id==='aa5'))"));
t('add recorded on the contract', con.adds&&con.adds.length===1&&con.adds[0].amount===3000, JSON.stringify(con.adds));
const roll3=JSON.parse($("JSON.stringify(costLineRollup(state.projects[0],'a4'))"));
t('signed total includes the add', roll3.committed===74800, JSON.stringify(roll3));
$('closeCostActual()');
S('editing money never rewrites it');
$("state.projects[0].costs.push({rt:'actual',id:'zzun',lineId:'a4',kind:'spent',amount:333,payee:'Dynamite Sim',t:Date.now()})");
$("openCostActual('zzun')");
t('an unlinked payment opens unlinked - no auto-pick on edits', $("document.getElementById('caToward').value")==='');
t('its own payee shows, not the contract payee', $("document.getElementById('caPayeeAuto').style.display")==='none'&&$("document.getElementById('caPayeeSel').value")==='Dynamite Sim');
$('saveCostActual()');
const zzun=JSON.parse($("JSON.stringify((state.projects[0].costs||[]).find(a=>a.id==='zzun'))"));
t('innocent Save leaves the record exactly as it was', zzun.toward===''&&zzun.payee==='Dynamite Sim'&&zzun.amount===333, JSON.stringify(zzun));
$("openCostActual('zzun')");
t('payment offers Delete this payment', $("document.getElementById('caDelete').textContent")==='Delete this payment');
$('closeCostActual()');
$("openCostActual('aa5')");
t('contract offers Delete this contract and a contract note hint', $("document.getElementById('caDelete').textContent")==='Delete this contract'&&$("document.getElementById('caNote').placeholder").indexOf('Change order')>=0);
$('closeCostActual()');
$("openCostActual('zzhist')");
t('historical payee opens preselected in the picker', $("document.getElementById('caPayeeSel').value")==='One Off Vendor');
$('closeCostActual()');

S('billing compose modernized');
$('openBilling()');
$("invMode='compose';_invDraft={title:_invDefaultTitle(),due:'',picks:{},exLabel:'',exAmount:'',editId:null};renderInvoices()");
t('new invoices arrive pre-titled with the month', String($("_invDraft.title")).indexOf('Selections')===0);
t('due is a real date field', $("document.getElementById('invDue').type")==='date');
$('invDueOnReceipt()');
t('On receipt is one tap', $("_invDraft.due")==='On receipt');
$("document.getElementById('invDue').value='2026-08-15'");
$("_invDraft.due='2026-08-15'");$('_invSnapInputs()');
t('a picked date sticks', $("_invDraft.due")==='2026-08-15');
$("invMode='list';_invDraft=null;renderInvoices()");
$('closeInvoices()');
// profile swap: the workspace follows the ACCOUNT, never the browser (Peter, Mac, 2026-07-16 round 2)
$("window.__snapS3=JSON.stringify(state)");
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uA'}))");
$('load()');
$("state.projects=[{id:901,name:'A-only',street:'A-only',items:[],logs:[],docs:[],subs:[],stageDone:{},selections:[],payments:[],members:{},memberInfo:{}}];state.activeId=901");
$('persist()');
$("laSaveProfile({provider:'firebase',uid:'uB'})");
t('signing in as another account swaps to an empty workspace', Number($('state.projects.length'))===0);
$("state.projects=[{id:902,name:'B-only',street:'B-only',items:[],logs:[],docs:[],subs:[],stageDone:{},selections:[],payments:[],members:{},memberInfo:{}}];state.activeId=902");
$('persist()');
$("laSaveProfile({provider:'firebase',uid:'uA'})");
t('switching back restores the first accounts own workspace', Number($('state.projects.length'))===1&&$('state.projects[0].name')==='A-only');
t('the first accounts store never gained the seconds site', $("localStorage.getItem('plumb.state.real.uA.v1').indexOf('B-only')")===-1);
$("localStorage.removeItem('plumb.state.real.device.v1')");
$("laSaveProfile(null)");
t('signing out lands on the empty device workspace', Number($('state.projects.length'))===0);
$("state=JSON.parse(window.__snapS3);delete window.__snapS3");
// self-test: probe and verification target the same site
t('self-test verifies the site it probed', $("devSelfTest.toString().indexOf('String(tgt.id)')>=0")===true);
t('self-test photo check honors cloud copies', $("devSelfTest.toString().indexOf('no copy anywhere')>=0&&devSelfTest.toString().indexOf('photoUrl')>=0")===true);
// cleanup: no real-mode residue may leak into later sections or fuzz
$("['plumb.mode','plumb.liveAuth','plumb.state.real.uA.v1','plumb.state.real.uB.v1','plumb.state.real.device.v1'].forEach(k=>localStorage.removeItem(k))");
asBuilder();

/* ════ 14o · EMAIL VERIFICATION AT SIGNUP (soft gate, both return paths) ════ */
S('email verification');
t('verification plumbing present', $("typeof _evSend")==='function'&&$("typeof _evNeeded")==='function'&&$("typeof _evMark")==='function'
  &&$("typeof _evRecheck")==='function'&&$("typeof _evConsume")==='function'&&$("typeof evResend")==='function'&&$("typeof evOpenFromSettings")==='function');
t('the confirm modal exists in the shell', !!el('evScrim')&&!!el('evTitle')&&!!el('evBody')&&!!el('evResend')&&!!el('evErr'));

// who needs confirming
$("localStorage.removeItem('plumb.liveAuth')");
t('signed out needs nothing', $('_evNeeded()')===false);
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uEV',email:'ev@x.test'}))");
t('a fresh account needs confirming', $('_evNeeded()')===true);
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uEV',email:'ev@x.test',emailVerified:true}))");
t('a confirmed account is left alone', $('_evNeeded()')===false);
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'local',email:'dev@x.test'}))");
t('device-only accounts are never asked (no cloud email to confirm)', $('_evNeeded()')===false);

// the flag round-trips through the saved profile
$("localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uEV',email:'ev@x.test'}))");
$('_evMark(true)');
t('marking confirmed persists on the profile', $("JSON.parse(localStorage.getItem('plumb.liveAuth')).emailVerified")===true&&$('_evNeeded()')===false);
$('_evMark(true)');
t('marking again is a no-op', $("JSON.parse(localStorage.getItem('plumb.liveAuth')).emailVerified")===true);
$('_evMark(false)');
t('the flag can come back down', $('_evNeeded()')===true);

// the receipt names the address it actually sent to
$("_evAfterSignup('typo@x.test')");
t('signup receipt names the address', $("document.getElementById('evBody').innerHTML").indexOf('typo@x.test')>=0);
t('signup receipt explains WHY it matters (forgot password)', $("document.getElementById('evBody').innerHTML").toLowerCase().indexOf('forgot password')>=0);
t('receipt is showing', $("document.getElementById('evScrim').classList.contains('show')")===true);
$('evClose()');
t('Later closes it and blocks nothing', $("document.getElementById('evScrim').classList.contains('show')")===false);
$('evOpenFromSettings()');
t('the settings door names the unconfirmed address', $("document.getElementById('evBody').innerHTML").indexOf('ev@x.test')>=0
  &&$("document.getElementById('evTitle').textContent")==='Confirm your email');
$('evClose()');

// routing: a verifyEmail link is claimed by the action handler, resetPassword still is too
t('action handler routes verifyEmail', $("consumeAuthAction.toString().indexOf(\"mode==='verifyEmail'\")")>=0
  &&$("consumeAuthAction.toString().indexOf('resetPassword')")>=0);
t('a codeless visit is ignored', $("(function(){try{consumeAuthAction();return 'no-throw';}catch(e){return 'threw';}})()")==='no-throw');
t('the reload path exists for Google default handler', $("_evRecheck.toString().indexOf('reload')")>=0);
t('sending is throttled so the quota is not burned', $("_evSend.toString().indexOf('45000')")>=0);

// cleanup: this section must leave no auth residue for the fuzz below
$("['plumb.liveAuth','plumb.mode'].forEach(k=>localStorage.removeItem(k))");
asBuilder();

S('delete-contract wording');
$("state.activeId='p1'");
$("window.__evCosts=JSON.stringify(P().costs||[])");
$("P().costs=[{rt:'line',id:'Lw',label:'Windows',budget:9000},{rt:'actual',id:'Cw',lineId:'Lw',kind:'committed',amount:9000,payee:'Glassworks'},{rt:'actual',id:'Pw1',lineId:'Lw',kind:'spent',amount:1000,payee:'Glassworks',toward:'Cw'}]");
$("_caEditId='Cw'");$('deleteCostActual()');
t('one linked payment reads as singular', $("document.getElementById('ocBody').textContent").indexOf('1 linked payment stays logged and goes back to counting on its own.')>=0,
  $("document.getElementById('ocBody').textContent"));
$('ocCancel()');
$("P().costs.push({rt:'actual',id:'Pw2',lineId:'Lw',kind:'spent',amount:1500,payee:'Glassworks',toward:'Cw'})");
$("_caEditId='Cw'");$('deleteCostActual()');
t('two linked payments read as plural', $("document.getElementById('ocBody').textContent").indexOf('2 linked payments stay logged and go back to counting on their own.')>=0,
  $("document.getElementById('ocBody').textContent"));
$('ocCancel()');
$("P().costs=JSON.parse(window.__evCosts);delete window.__evCosts;_caEditId=null");
t('the wording fixtures cleaned up after themselves', $("(P().costs||[]).some(c=>c.id==='Cw')")===false);

/* ════ 14p · INVITE HANDOFF ACROSS THE BROWSER/PWA BOUNDARY ════ */
S('invite handoff');
t('handoff plumbing present', $("typeof invPendingCode")==='function'&&$("typeof _invClearHandoff")==='function'
  &&$("typeof maybeInviteBar")==='function'&&$("typeof invBarCopy")==='function'
  &&$("typeof invBarDismiss")==='function'&&$("typeof invBarHowTo")==='function');
t('the bar exists in the shell', !!el('invBar')&&!!el('invBarS')&&!!el('invBarCopy'));

// THE FIX: boot must not strip the invite. Add to Home Screen saves the URL that
// is showing, so an early strip is what broke the crossing.
t('boot no longer strips the invite from the address bar', $("consumeInviteLink.toString().indexOf('replaceState')")===-1);
t('the strip moved to redemption instead', $("_invClearHandoff.toString().indexOf('replaceState')")>=0);
t('redemption is what clears the handoff', $("liveAuthSubmit.toString().indexOf('_invClearHandoff')")>=0);
t('the stash is still read as a fallback', $("consumeInviteLink.toString().indexOf('plumbPendingInvite')")>=0);

// code resolution
$("localStorage.removeItem('plumbPendingInvite')");
t('no invite means no code', $('invPendingCode()')==='');
$("localStorage.setItem('plumbPendingInvite','pb-a1b2c3')");
t('a stashed code is found and normalised', $('invPendingCode()')==='PB-A1B2C3');
$('_invClearHandoff()');
t('clearing the handoff drops the stash', $("localStorage.getItem('plumbPendingInvite')")===null&&$('invPendingCode()')==='');

// the bar refuses to appear when it would be wrong or redundant
$("localStorage.setItem('plumbPendingInvite','PB-ZZZ999')");
$("sessionStorage.setItem('plumbInvBarOff','1')");
t('a dismissed bar stays dismissed for the session', $('maybeInviteBar()')===false);
$("sessionStorage.removeItem('plumbInvBarOff')");
$("window.__snapSes=JSON.stringify(state.session)");
$("state.session={role:'builder',mode:'real'}");
t('no handoff is offered to someone already inside', $('maybeInviteBar()')===false);
$("state.session=JSON.parse(window.__snapSes);delete window.__snapSes");
$("localStorage.removeItem('plumbPendingInvite')");
t('no code, no bar', $('maybeInviteBar()')===false);

// dismiss is a session-scoped mute, not a permanent one
$("sessionStorage.removeItem('plumbInvBarOff')");
$("document.getElementById('invBar').classList.add('show')");
$('invBarDismiss()');
t('dismiss hides the bar and mutes it for the session',
  $("document.getElementById('invBar').classList.contains('show')")===false
  &&$("sessionStorage.getItem('plumbInvBarOff')")==='1');

// honesty: the bar must never claim it can launch the PWA, because on iOS it cannot
t('the bar instructs rather than promising to open the app',
  $("document.getElementById('invBar').textContent").toLowerCase().indexOf('open in app')===-1);
t('boot stands the full-screen nudge down when the bar takes the screen',
  SRC.indexOf('if(!_invBarUp)maybeNudgeInstall()')>=0&&SRC.indexOf('_invBarUp=maybeInviteBar()')>=0);

/* ── 2.534.0 homeowner entry: fewer steps from the text link ── */
t('2.534.0 bar has a Join now button that stays on this page', !!el('invBarGo')&&$("typeof invBarGo")==='function'
  &&/Join now/.test($("document.getElementById('invBarGo').textContent")));
$("localStorage.setItem('plumbPendingInvite','PB-JOIN123')");
$("sessionStorage.removeItem('plumbInvBarOff')");
t('2.534.0 bar says the code is already filled in and home screen can wait',
  SRC.indexOf('Your code is already filled in. Tap Join now and make your account. Home screen can wait: later you only sign in.')>=0);
$("document.getElementById('invBar').classList.add('show')");
$('invBarGo()');
t('2.534.0 Join now closes the bar and mutes it', $("document.getElementById('invBar').classList.contains('show')")===false&&$("sessionStorage.getItem('plumbInvBarOff')")==='1');
$("sessionStorage.removeItem('plumbInvBarOff')");$("localStorage.removeItem('plumbPendingInvite')");
t('2.534.0 a whole pasted text yields just the code', $("invCodeIn('Hi! Your SitePlumb code is\\nPB-K7M2QX9\\nSee you soon')")==='PB-K7M2QX9');
t('2.534.0 a bare lowercase code is still tidied', $("invCodeIn(' pb-abcd1234 ')")==='PB-ABCD1234');
t('2.534.0 I have an invite code opens the box and pastes in one tap',
  $("typeof lainvOpen")==='function'&&SRC.indexOf('onclick="lainvOpen(this)">I have an invite code')>=0&&$("lainvOpen.toString().indexOf('lainvPaste()')")>=0);
$("localStorage.removeItem('plumb.profile')");
$("(function(){const r=document.getElementById('laInviteRow');r.style.display='none';document.getElementById('laInvite').value='';if(laMode!=='signup')liveAuthToggle();syncInviteSignupChrome();})()");
t('2.534.0 signup without an invite still asks for the password twice', $("document.getElementById('laPass2Row').style.display")==='');
$("document.getElementById('laInvite').value='PB-JOIN123';syncInviteSignupChrome()");
t('2.534.0 signup with an invite skips the confirm box', $("document.getElementById('laPass2Row').style.display")==='none');
t('2.534.0 submit does not demand a match when the box is hidden', $("liveAuthSubmit.toString().indexOf(\"!invCode&&pass!==\")")>=0);
$("document.getElementById('laInvite').value='';syncInviteSignupChrome();if(laMode==='signup')liveAuthToggle();");
t('2.534.0 homeowners page leads with the link, then home screen', (function(){const h=require('fs').readFileSync(__dirname+'/../homeowners.html','utf8');
  return h.indexOf('Tap the link in the text')>0&&h.indexOf('Tap the link in the text')<h.indexOf('Add it to the home screen, if you want')&&h.indexOf('Make an account and paste the code')<0;})());

t('homeowner invite link names the role', $("(function(){const p=P();p.invites=p.invites||[];p.invites.push({code:'PB-HOTEST1',role:'client',status:'open'});const u=plumbInviteLink('PB-HOTEST1');p.invites=p.invites.filter(i=>i.code!=='PB-HOTEST1');return u.indexOf('invite=PB-HOTEST1')>=0&&u.indexOf('r=client')>=0;})()")===true);
t('crew invite link names the role', $("(function(){const p=P();p.invites=p.invites||[];p.invites.push({code:'PB-CRTEST1',role:'sub',status:'open'});const u=plumbInviteLink('PB-CRTEST1');p.invites=p.invites.filter(i=>i.code!=='PB-CRTEST1');return u.indexOf('r=sub')>=0;})()")===true);
t('invite signup does not stamp a builder role from the picker', SRC.indexOf("const rpRole=invCode?'':")>=0);
t('company signup roles are the four builder hats', $("Object.keys(RP_ROLES).sort().join(',')")==='office,owner,pm,superintendent');
t('Your role picker has no homeowner or crew option', $("Array.from(document.getElementById('laRole').options).map(o=>o.value).join(',')")==='owner,pm,superintendent,office');
t('signup role hint points homeowners and crew at the text', $("document.getElementById('laJoinLine').textContent").toLowerCase().indexOf('text their builder sends')>=0);
t('live sign-out returns to the splash', SRC.indexOf('function showSplash()')>=0&&$("String(liveSignOut)").indexOf('showSplash()')>=0);
t('delete account returns to the splash', $("String(delAcctExecute)").indexOf('showSplash()')>=0);
t('sign-out persists before dropping the profile', $("String(liveSignOut)").indexOf('Data.setSession(null)')<$("String(liveSignOut)").indexOf("removeItem('plumb.liveAuth')"));
$("window.__snapLa={m:laMode,inv:document.getElementById('laInvite').value,role:document.getElementById('laRoleRow').style.display,hint:document.getElementById('laJoinHint').style.display}");
$("laMode='signup';document.getElementById('laInvite').value='';_invRoleHint='';syncInviteSignupChrome()");
t('signup without an invite still shows Your role', $("document.getElementById('laRoleRow').style.display")!=='none');
$("document.getElementById('laInvite').value='PB-HOTEST1';_invRoleHint='client';syncInviteSignupChrome()");
t('signup with an invite hides Your role', $("document.getElementById('laRoleRow').style.display")==='none');
t('homeowner invite says joining as the homeowner', $("document.getElementById('laJoinHint').textContent.toLowerCase()").indexOf('homeowner')>=0);
t('the join hint shows on invite signup', $("document.getElementById('laJoinHint').style.display")!=='none');
$("(function(){const s=window.__snapLa;laMode=s.m;document.getElementById('laInvite').value=s.inv;document.getElementById('laRoleRow').style.display=s.role;document.getElementById('laJoinHint').style.display=s.hint;_invRoleHint='';delete window.__snapLa;})()");

S('packet integrity');
t('unsigned selections cannot be marked Installed', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p1';const s=(P().selections||[]).find(x=>!x.approved);if(!s)return false;const was=s.status;setSelStatus(s.id,'installed');const blocked=s.status===was&&s.status!=='installed';if(!blocked)s.status=was;return blocked;})()")===true);
t('never-signed packet cannot be marked Installed', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const holdSO=JSON.stringify(p.packetSignoff||{});const holdW=JSON.stringify(p.packetWork||{});const holdSt=JSON.stringify(p.packetStale||{});p.packetSignoff={};p.packetWork={};p.packetStale={};const s=(p.selections||[]).find(x=>x.cat==='Windows'&&x.approved);if(!s)return false;const was=s.status;s.status='ordered';setSelStatus(s.id,'installed');const blocked=s.status!=='installed';s.status=was;p.packetSignoff=JSON.parse(holdSO);p.packetWork=holdW?JSON.parse(holdW):{};p.packetStale=holdSt?JSON.parse(holdSt):{};return blocked;})()")===true);
t('changing a required spec drops packet signatures', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const s=(p.selections||[]).find(x=>x.cat==='Windows');if(!s)return false;const holdSO=JSON.stringify((p.packetSignoff||{}).windows||{});const holdSpec=JSON.stringify(s.spec||{});const holdOp=(s.spec&&s.spec.operation)||'';s.spec=Object.assign({},s.spec||{},{operation:'Changed casement'});invalidatePacketSignaturesForCat(p,'Windows');const dropped=!packetSignedBoth(p,'windows')&&packetIsStale(p,'windows');s.spec=JSON.parse(holdSpec);p.packetSignoff=p.packetSignoff||{};p.packetSignoff.windows=JSON.parse(holdSO);p.packetStale=p.packetStale||{};p.packetStale.windows=false;p.packetSpecAt=p.packetSpecAt||{};delete p.packetSpecAt.windows;return dropped;})()")===true);
t('snapshot carries signed and stale', $("(function(){const p=state.projects.find(x=>x.id==='p2');const b=(p.bookings||[])[0]||{id:'sim',trade:'windows',subName:'x',start:Date.now(),end:Date.now()};const snap=packetSnapshot(p,Object.assign({trade:'windows'},b));return 'stale' in snap&&'signed' in snap&&'work' in snap;})()")===true);
t('in-app guest packet shows stale copy', SRC.indexOf('Specs on this page are current')>=0);
t('home features the next packet and keeps capture', SRC.indexOf('Next packet')>=0&&SRC.indexOf('function nextPacketDecision')>=0&&$("String(renderToday)").indexOf('ov-field')>=0&&$("String(renderToday)").indexOf('openLogPick')>=0);
t('packet shows changes since previous approval', SRC.indexOf('Changes since previous approval')>=0&&SRC.indexOf('function packetSpecDiffHTML')>=0);
t('moving a booking date does not drop packet signatures', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;p.packetSpecAt=p.packetSpecAt||{};p.packetSpecAt.windows=tradeSpecFingerprint(p,'windows');const b=(p.bookings||[]).find(x=>x.trade==='windows')||(p.bookings||[])[0];if(!b)return false;const hold=b.start;b.start=hold+864e5;invalidatePacketSignaturesForCat(p,'Windows');const ok=packetSignedBoth(p,'windows')&&!packetIsStale(p,'windows');b.start=hold;return ok;})()")===true);
t('packet spec diff names a required field change', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const s=(p.selections||[]).find(x=>x.cat==='Windows');if(!s)return false;const hold=JSON.stringify(s.spec||{});p.packetPrevSpec=p.packetPrevSpec||{};p.packetPrevSpec.windows=tradeSpecFingerprint(p,'windows');s.spec=Object.assign({},s.spec||{},{operation:'Changed casement'});const d=packetSpecDiff(p,'windows');s.spec=JSON.parse(hold);return d.some(function(c){return String(c.after).indexOf('Changed casement')>=0||String(c.field).toLowerCase().indexOf('operation')>=0;});})()")===true);
t('unsigned packets do not invent a change list', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');p.packetPrevSpec=p.packetPrevSpec||{};delete p.packetPrevSpec.windows;return packetSpecDiff(p,'windows').length===0&&packetSpecDiffHTML(p,'windows')==='';})()")===true);
t('fingerprint ignores prices and notes', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const a=tradeSpecFingerprint(p,'windows');p.selNotes='admin chatter';const s=(p.selections||[]).find(x=>x.cat==='Windows');const hold=s.price;s.price=99999;const b=tradeSpecFingerprint(p,'windows');s.price=hold;p.selNotes='';return a===b;})()")===true);
t('no workspace overlay in this build', SRC.indexOf('SitePlumbWorkspace')<0&&SRC.indexOf('workspace.css')<0&&SRC.indexOf('Keep the build moving')<0);
t('crew can confirm signed instructions', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;p.packetWork=p.packetWork||{};delete p.packetWork.windows;state.session={role:'subs',name:'Timberline Framing'};const ok=pktSetWork(p.id,'windows','ack');const acked=packetWorkAcked(p,'windows');delete p.packetWork.windows;state.session={role:'builder',name:'You'};return ok&&acked;})()")===true);
t('builder cannot confirm as the crew', $("(function(){const p=state.projects.find(x=>x.id==='p2');p.packetWork=p.packetWork||{};delete p.packetWork.windows;state.session={role:'builder',name:'You'};const blocked=!pktSetWork(p.id,'windows','ack')&&!packetWorkAcked(p,'windows');return blocked;})()")===true);
t('spec change drops crew confirm', $("(function(){state.session={role:'subs',name:'Timberline Framing'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;p.packetWork=p.packetWork||{};delete p.packetWork.windows;pktSetWork(p.id,'windows','ack');const s=(p.selections||[]).find(x=>x.cat==='Windows');const holdSO=JSON.stringify((p.packetSignoff||{}).windows||{});const holdSpec=JSON.stringify(s.spec||{});s.spec=Object.assign({},s.spec||{},{operation:'Changed casement'});invalidatePacketSignaturesForCat(p,'Windows');const dropped=!packetWorkAcked(p,'windows');s.spec=JSON.parse(holdSpec);p.packetSignoff=p.packetSignoff||{};p.packetSignoff.windows=JSON.parse(holdSO);p.packetStale=p.packetStale||{};p.packetStale.windows=false;p.packetSpecAt=p.packetSpecAt||{};p.packetSpecAt.windows=tradeSpecFingerprint(p,'windows');delete p.packetWork.windows;state.session={role:'builder',name:'You'};return dropped;})()")===true);
t('signed packet cannot be marked Installed until crew confirms', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');p.packetWork=p.packetWork||{};delete p.packetWork.windows;const s=(p.selections||[]).find(x=>x.cat==='Windows'&&x.approved);if(!s)return false;const was=s.status;s.status='ordered';setSelStatus(s.id,'installed');const blocked=s.status!=='installed';s.status=was;return blocked;})()")===true);
t('acked packet can be marked Installed', $("(function(){const p=state.projects.find(x=>x.id==='p2');state.session={role:'subs',name:'Timberline Framing'};pktSetWork(p.id,'windows','ack');state.session={role:'builder',name:'You'};state.activeId='p2';const s=(p.selections||[]).find(x=>x.cat==='Windows'&&x.approved);if(!s)return false;const was=s.status;s.status='ordered';setSelStatus(s.id,'installed');const ok=s.status==='installed';s.status=was;delete p.packetWork.windows;return ok;})()")===true);
t('verify waits for recorded work', $("(function(){const p=state.projects.find(x=>x.id==='p2');p.packetWork=p.packetWork||{};delete p.packetWork.windows;state.session={role:'subs',name:'Timberline Framing'};pktSetWork(p.id,'windows','ack');state.session={role:'builder',name:'You'};const blocked=!pktSetWork(p.id,'windows','verified');state.session={role:'subs',name:'Timberline Framing'};pktSetWork(p.id,'windows','installed',{note:'Casements set plumb'});state.session={role:'builder',name:'You'};const ok=pktSetWork(p.id,'windows','verified',{note:'Matches'});const w=packetWork(p,'windows');delete p.packetWork.windows;return blocked&&ok&&!!(w.verified&&w.verified.at);})()")===true);
t('guest packet offers crew confirm', SRC.indexOf('I have these instructions')>=0&&SRC.indexOf('function gpAck')>=0);
t('guest confirm stamps the published spec fingerprint', SRC.indexOf('fp:_gpSnap.specAt')>=0||SRC.indexOf('fp:_snap.specAt')>=0);
t('rules bind guest work to specAt', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf('function guestWorkOk')>=0&&R.indexOf('work.fp')>=0&&R.indexOf('resource.data.specAt')>=0;}catch(e){return false;}})());
t('stale guest work does not stamp onto the house', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const b=(p.bookings||[]).find(x=>x.trade==='windows')||{id:'sim',trade:'windows'};p.packetWork=p.packetWork||{};delete p.packetWork.windows;const fp=tradeSpecFingerprint(p,'windows');_pkStamp(p,b,{specAt:fp,signed:true,stale:false,work:{fp:'not-this-packet',ack:{at:Date.now(),by:'Crew'}}});const blocked=!packetWorkAcked(p,'windows');delete p.packetWork.windows;return blocked;})()")===true);
t('matching guest work stamps onto the house', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const b=(p.bookings||[]).find(x=>x.trade==='windows')||{id:'sim',trade:'windows'};p.packetWork=p.packetWork||{};delete p.packetWork.windows;p.packetStale=p.packetStale||{};p.packetStale.windows=false;const fp=tradeSpecFingerprint(p,'windows');_pkStamp(p,b,{specAt:fp,signed:true,stale:false,work:{fp:fp,ack:{at:Date.now(),by:'Crew'}}});const ok=packetWorkAcked(p,'windows');delete p.packetWork.windows;return ok;})()")===true);
t('missing fingerprint does not authorize work', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;p.packetWork=p.packetWork||{};p.packetWork.windows={ack:{at:1,by:'Crew'},installed:{at:2},verified:{at:3}};const empty=!packetWorkAcked(p,'windows')&&!packetWork(p,'windows').ack;delete p.packetWork.windows;return empty;})()")===true);
t('reack from stale work does not keep install', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const fp=tradeSpecFingerprint(p,'windows');p.packetWork=p.packetWork||{};p.packetWork.windows={fp:'old',ack:{at:1},installed:{at:2},verified:{at:3}};state.session={role:'subs',name:'Timberline Framing'};p.packetStale=p.packetStale||{};p.packetStale.windows=false;pktSetWork(p.id,'windows','ack');const w=packetWork(p,'windows');const clean=!!(w.ack&&w.ack.at)&&!w.installed&&!w.verified;delete p.packetWork.windows;state.session={role:'builder',name:'You'};return clean;})()")===true);
t('homeowner cannot stamp the builder signature', $("(function(){const p=state.projects.find(x=>x.id==='p2');const hold=JSON.stringify((p.packetSignoff||{}).windows||{});state.session={role:'client',site:'p2',name:'Jordan'};pktSignBuilder(p.id,'windows');const same=JSON.stringify((p.packetSignoff||{}).windows||{})===hold;state.session={role:'builder',name:'You'};return same;})()")===true);
t('homeowner cannot save another house brief', $("(function(){const a=state.projects.find(x=>x.id==='p2');const b=state.projects.find(x=>x.id==='p3');if(!a||!b)return false;const hold=JSON.stringify(b.buildBrief||null);state.session={role:'client',site:'p2',name:'Jordan'};openBuildBrief('p3');const opened=_briefPid;const saved=saveBuildBrief();b.buildBrief=hold?JSON.parse(hold):undefined;state.session={role:'builder',name:'You'};return opened!=='p3'&&!saved;})()")===true);
t('unassigned crew cannot ack another trade', $("(function(){const p=state.projects.find(x=>x.id==='p2');p.packetWork=p.packetWork||{};delete p.packetWork.plumb;state.session={role:'subs',name:'Not On This House'};const blocked=!pktSetWork(p.id,'plumb','ack');state.session={role:'builder',name:'You'};return blocked;})()")===true);
t('crew cannot save the builder spec editor', $("(function(){state.session={role:'subs',name:'Timberline Framing'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const s=(p.selections||[]).find(x=>x.cat==='Plumbing Fixtures')||(p.selections||[])[0];const hold=JSON.stringify(s.spec||{});_specId=s.id;saveSpec();const same=JSON.stringify(s.spec||{})===hold;state.session={role:'builder',name:'You'};return same;})()")===true);
t('partial re-sign keeps the install hold and the diff', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const s=(p.selections||[]).find(x=>x.cat==='Windows');if(!s)return false;const holdSO=JSON.stringify((p.packetSignoff||{}).windows||{});const holdSpec=JSON.stringify(s.spec||{});s.spec=Object.assign({},s.spec||{},{operation:'Polished Black'});invalidatePacketSignaturesForCat(p,'Windows');state.session={role:'client',site:'p2',name:'Jordan'};pktSignHomeowner(p.id,'windows');const html=packetHTML(p,'windows');const hold=html.indexOf('Do not install')>=0||html.indexOf('before anyone installs')>=0||html.indexOf('crew shouldn')>=0;const pending=!(packetSignoff(p,'windows').builder&&packetSignoff(p,'windows').builder.at);const diff=packetSpecDiff(p,'windows').length>0;s.spec=JSON.parse(holdSpec);p.packetSignoff=p.packetSignoff||{};p.packetSignoff.windows=JSON.parse(holdSO);p.packetStale=p.packetStale||{};p.packetStale.windows=false;if(p.packetPrevSpec)delete p.packetPrevSpec.windows;state.session={role:'builder',name:'You'};return hold&&pending&&diff;})()")===true);
t('guest reply notice fires before booking mutation', $("(function(){state.session={role:'builder',name:'You'};try{localStorage.removeItem(Notify._key());localStorage.removeItem(Notify._dkey());}catch(e){}const p=state.projects.find(x=>x.id==='p2');const b=(p.bookings||[]).find(x=>x.subName==='Timberline Framing')||p.bookings[0];const hold={pkResp:b.pkResp,pkQs:b.pkQs,pkQOpen:b.pkQOpen};b.pkResp=null;b.pkQs=[];b.pkQOpen=0;_pkStamp(p,b,{q:[{text:'Is the oak wrapped?',t:9}],resp:null});const n=Notify.list().some(function(x){return String(x.title||'').indexOf('asked')>=0||String(x.body||'').indexOf('oak')>=0;});b.pkResp=hold.pkResp;b.pkQs=hold.pkQs;b.pkQOpen=hold.pkQOpen;return n;})()")===true);
t('notices are namespaced by account', SRC.indexOf('plumb.notices.')>=0&&$("String(Notify._ns)").indexOf('_realOwner')>=0);
t('publisher patch carries the brief and specAt', $("String(pkPublishOne)").indexOf('brief:fresh.brief')>=0&&$("String(pkPublishOne)").indexOf('specAt:patch.specAt')>=0);
t('exit example closes the overview', $("String(exitDemoToApp)").indexOf("getElementById('overview')")>=0&&$("String(exitDemoToApp)").indexOf("classList.remove('show')")>=0);
t('rules require ack before guest install', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf('hasAll([\'ack\'])')>=0&&R.indexOf('packetPublisher')>=0&&R.indexOf('createdBy == uid()')>=0;}catch(e){return false;}})());
t('rules bind invite revoke to creator', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf("resource.data.createdBy == uid()")>=0&&R.indexOf('clientSelOk')>=0&&R.indexOf('moneyOk')>=0;}catch(e){return false;}})());
t('rules hold memberUids for non-owners', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf("request.resource.data.get('memberUids', []) == resource.data.get('memberUids', [])")>=0&&R.indexOf('rootMetaOnly')>=0;}catch(e){return false;}})());
t('rules hold loc and custom spec fields', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');/* PR 0 (#32): loc is one of the install-detail keys specTechHeld holds; homeowners no longer create selections at all. */const th=(R.match(/function specTechHeld[\s\S]*?\]\);/)||[''])[0];return th.indexOf("'loc'")>=0&&R.indexOf('function specCustomOk')>=0&&/* 2.512.0 rules (#15): a homeowner still creates items, now only their own notes */(R.indexOf("(sRole() == 'client' && recordColl == 'items' && crewItemOk())")>=0||R.indexOf("(sRole() == 'client' && recordColl == 'items' && crewItemOk() && seeKeptOk())")>=0)&&R.indexOf('clientSelCreateOk')<0;}catch(e){return false;}})());
t('rules apply money gate to cost writes', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf('moneyColl')>=0&&R.indexOf('(!moneyColl() || moneyOk())')>=0;}catch(e){return false;}})());
t('rules reject fp-only guest relabel', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf('function workFresh')>=0&&R.indexOf('function crewWorkOk')>=0&&R.indexOf('crewBkRespOk')>=0&&R.indexOf('crewItemOk')>=0;}catch(e){return false;}})());
t('rules retire revoked packets', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');return R.indexOf('function packetLive')>=0&&R.indexOf("get('revoked', false)")>=0&&R.indexOf("get('siteDeleted', false)")>=0;}catch(e){return false;}})());
t('rules keep homeowner and crew sync stamps', (function(){try{const R=require('fs').readFileSync(require('path').join(__dirname,'../firestore.rules'),'utf8');const i=R.indexOf('function rootMetaOnly');const slice=i>=0?R.slice(i,i+420):'';return slice.indexOf("'updatedAt'")>=0&&slice.indexOf("'updatedByUid'")>=0&&slice.indexOf("'data'")>=0;}catch(e){return false;}})());
t('crew cannot open the builder spec editor', $("(function(){state.session={role:'subs',name:'Timberline Framing'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const s=(p.selections||[]).find(x=>x.cat==='Windows')||p.selections[0];document.getElementById('specScrim').classList.remove('show');openSpec(s.id);const opened=document.getElementById('specScrim').classList.contains('show');state.session={role:'builder',name:'You'};return !opened;})()")===true);
t('second crew of the same trade can confirm', $("(function(){const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const hold=(p.subs||[]).slice();p.subs=(p.subs||[]).concat([{id:'ink-crew-2',name:'INK Test Windows 2421',specialty:'windows'}]);p.packetWork=p.packetWork||{};delete p.packetWork.windows;p.packetStale=p.packetStale||{};p.packetStale.windows=false;state.session={role:'subs',name:'INK Test Windows 2421'};const ok=pktSetWork(p.id,'windows','ack');const acked=packetWorkAcked(p,'windows');delete p.packetWork.windows;p.subs=hold;state.session={role:'builder',name:'You'};return ok&&acked;})()")===true);
t('packet Text this link keeps the selected crew', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const extra={id:'ink-crew-2',name:'INK Test Plumbing 2421',specialty:'plumb'};const hold=(p.subs||[]).slice();p.subs=(p.subs||[]).concat([extra]);openPacket(extra.id);const html=document.getElementById('infoBody').innerHTML;let keep=html.indexOf(\"pktTextLink('p2')\")>=0&&html.indexOf('INK Test Plumbing 2421')>=0&&String(_pktCtx.subId)==='ink-crew-2'&&String(packetMore).indexOf('pktGoBook(p.id,sb.name)')>=0;pktTextLink('p2');keep=keep&&document.getElementById('promptTitle').textContent.indexOf('INK Test Plumbing 2421')>=0;closePrompt();p.subs=hold;closeInfo();return keep;})()")===true);
t('unbooked Text this link books pending then previews', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const sb=(p.subs||[]).find(x=>x.name==='Summit Roofing');if(!sb)return 'no crew';const holdB=JSON.stringify(p.bookings||[]);openPacket(sb.id);pktTextLink('p2');document.getElementById('promptInput').value=dayKey(Date.now()+5*864e5);confirmPrompt();const nb=(p.bookings||[]).filter(b=>b.subName==='Summit Roofing'&&b.trade==='roofing'&&b.status==='pending'&&dayStart(b.start)===dayStart(Date.now()+5*864e5));const ok=nb.length===1&&_gpPendingSend&&_gpPendingSend.bid===nb[0].id;try{closeGuestPreview();}catch(e){}_gpPendingSend=null;p.bookings=JSON.parse(holdB);closeInfo();return ok;})()")===true);
t('deleting a house retires its guest packets', $("String(deleteSite)").indexOf('revoked:true')>=0&&$("String(deleteSite)").indexOf('siteDeleted:true')>=0);
t('guest page names a removed house', (function(){try{const P=require('fs').readFileSync(require('path').join(__dirname,'p.html'),'utf8');return P.indexOf('This house is no longer on the book')>=0&&P.indexOf('This link is no longer available')>=0;}catch(e){return false;}})());
t('standalone guest refresh signature includes specAt and brief', (function(){try{const P=require('fs').readFileSync(require('path').join(__dirname,'p.html'),'utf8');return P.indexOf('specAt:x.specAt')>=0&&P.indexOf('brief:x.brief')>=0&&P.indexOf('function guestWorkOf')>=0;}catch(e){return false;}})());
t('confirm sits above the sheet that asked', SRC.indexOf('#confirmDelScrim,#confirmScrim{z-index:var(--z-toast);}')>=0);
t('Needs You list restores after a question', SRC.indexOf('function inbHold')>=0&&$("String(nyAskClose)").indexOf('inbBackGo')>=0&&$("String(inbDraw)").indexOf('inbHold()')>=0);
t('booking from the list restores the list', $("String(closeBk)").indexOf('inbBackGo')>=0&&$("String(openBk)").indexOf('_bkBack')>=0);
t('policy Done from Legal returns to Legal', $("String(closeLegalDoc)").indexOf('_legalDocFromLegal')>=0&&$("String(openLegalDoc)").indexOf('_legalDocFromLegal')>=0);
t('closing a policy from the door does not open Legal', $("(function(){const ls=document.getElementById('legalScrim');ls.classList.remove('show');_legalDocFromLegal=false;closeLegalDoc();return !ls.classList.contains('show');})()")===true);
t('question from All Needs returns to the list', $("(function(){state.session={role:'builder',name:'You'};const p=state.projects.find(x=>x.id==='p2');const b=(p.bookings||[])[0];if(!p||!b)return false;b.pkQs=b.pkQs&&b.pkQs.length?b.pkQs:[{text:'Is the oak wrapped?'}];openNyInbox();inbHold();nyOpenAsk(p.id,b.id,0);const child=document.getElementById('nyAskScrim').classList.contains('show');const parentGone=!document.getElementById('pkLogScrim').classList.contains('show');nyAskClose();const back=document.getElementById('pkLogScrim').classList.contains('show');const childGone=!document.getElementById('nyAskScrim').classList.contains('show');closePkLog();return child&&parentGone&&back&&childGone;})()")===true);
t('Legal policy returns to Legal', $("(function(){openLegal();openLegalDoc(LEGAL_URL.privacy);const doc=document.getElementById('legalDocScrim').classList.contains('show');closeLegalDoc();const legal=document.getElementById('legalScrim').classList.contains('show');const docGone=!document.getElementById('legalDocScrim').classList.contains('show');closeLegal();return doc&&legal&&docGone;})()")===true);


t('build brief lives on the house', SRC.indexOf('function saveBuildBrief')>=0&&SRC.indexOf('id="briefScrim"')>=0&&SRC.indexOf('What matters most')>=0);
t('homeowner and builder can save the brief', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const hold=JSON.stringify(p.buildBrief||null);openBuildBrief('p2');document.getElementById('briefPriorities').value='Keep the oak and the quiet.';document.getElementById('briefLook').value='Black windows, oak floors.';document.getElementById('briefTradeoffs').value='Spend on the kitchen.';const ok=saveBuildBrief();const saved=p.buildBrief&&p.buildBrief.priorities==='Keep the oak and the quiet.';p.buildBrief=hold?JSON.parse(hold):undefined;return ok&&saved;})()")===true);
t('crew cannot save the brief', $("(function(){state.session={role:'subs',name:'Timberline Framing'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');const hold=JSON.stringify(p.buildBrief||null);openBuildBrief('p2');document.getElementById('briefPriorities').value='Crew rewrite';const blocked=!saveBuildBrief();const unchanged=JSON.stringify(p.buildBrief||null)===hold;p.buildBrief=hold?JSON.parse(hold):undefined;state.session={role:'builder',name:'You'};return blocked&&unchanged;})()")===true);
t('saving the brief does not drop packet signatures', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');if(!packetSignedBoth(p,'windows'))return false;const hold=JSON.stringify(p.buildBrief||null);openBuildBrief('p2');document.getElementById('briefPriorities').value='New priorities for this house.';const ok=saveBuildBrief();const kept=packetSignedBoth(p,'windows')&&!packetIsStale(p,'windows');p.buildBrief=hold?JSON.parse(hold):undefined;return ok&&kept;})()")===true);
t('packet snapshot carries the brief', $("(function(){const p=state.projects.find(x=>x.id==='p2');p.buildBrief={priorities:'Keep the oak.',look:'Black windows.',tradeoffs:'Spend on kitchen.',by:'You',at:Date.now()};const b=(p.bookings||[])[0]||{id:'sim',trade:'windows',subName:'x',start:Date.now(),end:Date.now()};const snap=packetSnapshot(p,Object.assign({trade:'windows'},b));return snap.brief&&snap.brief.priorities==='Keep the oak.';})()")===true);
t('house briefing shows the build brief', $("(function(){state.session={role:'builder',name:'You'};state.activeId='p2';const p=state.projects.find(x=>x.id==='p2');p.buildBrief={priorities:'Keep the oak at the drive.',look:'',tradeoffs:'',by:'You',at:Date.now()};return houseHTML(p).indexOf('Build brief')>=0&&houseHTML(p).indexOf('Keep the oak at the drive')>=0;})()")===true);
t('guest packet names this house from the brief', SRC.indexOf('This house')>=0&&SRC.indexOf('g.brief')>=0);
t('homeowner money is folded', SRC.indexOf('function toggleClientMoney')>=0&&SRC.indexOf('function openClientMoney')>=0&&SRC.indexOf('Upgrades &amp; payments')>=0);
t('homeowner specs fold money after selections', $("(function(){state.session={role:'client',site:'p2'};clientTab='specs';_clientMoneyOpen=false;renderClient();const h=document.getElementById('clBody').innerHTML;const sel=h.indexOf('Your selections');const money=h.indexOf('clMoney');const led=h.indexOf('sel-ledger');return sel>=0&&money>sel&&led<0;})()")===true);
t('opening costs shows the ledger', $("(function(){state.session={role:'client',site:'p2'};openClientMoney();const h=document.getElementById('clBody').innerHTML;_clientMoneyOpen=false;clientTab='home';return h.indexOf('sel-ledger')>=0&&h.indexOf('clMoney')>=0;})()")===true);






// cleanup: leave nothing for the fuzz below
$("['plumbPendingInvite','plumb.mode','plumb.liveAuth'].forEach(k=>localStorage.removeItem(k))");
$("sessionStorage.removeItem('plumbInvBarOff')");
$("document.getElementById('invBar').classList.remove('show')");
asBuilder();

/* ════ 14q · FULL-SCREEN MEDIA VIEWER + PHOTO PICKER ════ */
S('media viewer');
// THE PICKER BUG: capture="environment" is a hard instruction on iOS - camera
// only, library hidden. The button said "Take or choose" and could not choose.
t('no file input forces the camera any more', SRC.indexOf('capture="environment"')===-1);
t('the entry picker still accepts images', SRC.indexOf('id="file" accept="image/*"')>=0);

// THE Z-INDEX BUG: the viewer sat at 60, under every modal (119+), so a photo
// tapped inside Edit item appeared to do nothing until the modal was dismissed.
t('the viewer is fixed to the viewport, not a parent box', SRC.indexOf('.lightbox{position:fixed')>=0);
t('the viewer outranks the modal layer', (function(){
  const m=/\.lightbox\{[^}]*z-index:([^;}]+)/.exec(SRC);
  if(!m) return false;
  const raw=m[1].trim();
  const tokens={'var(--z-nav)':100,'var(--z-sheet)':200,'var(--z-sheet-2)':210,'var(--z-toast)':300,'var(--z-tour)':400};
  const n=tokens[raw]||Number(raw);
  return n>130;})());
t('the zoom stage swallows browser gestures', SRC.indexOf('touch-action:none')>=0);

t('viewer plumbing present', $("typeof openMediaView")==='function'&&$("typeof closeLightbox")==='function'
  &&$("typeof _lbZoomTo")==='function'&&$("typeof _lbClamp")==='function'&&$("typeof _lbReset")==='function');
t('the stage and both media elements exist', !!el('lbStage')&&!!el('lbImg')&&!!el('lbVid'));
t('every photo surface still routes through one door', $("openLightbox.toString().indexOf('openMediaView')")>=0);

// showing a photo
$("openMediaView('blob:fake/one','Footing rebar tied','Foundation - 2h ago')");
t('a photo opens full screen', $("document.getElementById('lightbox').classList.contains('show')")===true
  &&$("document.getElementById('lbImg').style.display")===''&&$("document.getElementById('lbVid').style.display")==='none');
t('caption and meta carry through', $("document.getElementById('lbCap').textContent")==='Footing rebar tied'
  &&$("document.getElementById('lbMeta').textContent")==='Foundation - 2h ago');
t('a photo is not treated as video', $('_lb.isVideo')===false);
t('it opens unzoomed', $('_lb.scale')===1&&$('_lb.x')===0&&$('_lb.y')===0);

// zoom behaviour
$('_lbZoomTo(2.5)');
t('spread zooms in', $('_lb.scale')===2.5&&$("document.getElementById('lightbox').classList.contains('zoomed')")===true);
$('_lbZoomTo(99)');
t('zoom is capped so it cannot be lost', $('_lb.scale')===6);
$('_lbZoomTo(0.2)');
t('pinching past fit snaps back to fit and recentres', $('_lb.scale')===1&&$('_lb.x')===0&&$('_lb.y')===0
  &&$("document.getElementById('lightbox').classList.contains('zoomed')")===false);
$('_lb.scale=3;_lb.x=99999;_lb.y=-99999;_lbClamp()');
t('panning cannot drag the photo off into space', Math.abs($('_lb.x'))<1e5&&Math.abs($('_lb.y'))<1e5);

// video path: recognised by extension so the viewer half is ready ahead of capture
$("openMediaView('https://x.test/clip.mov','Pour','Foundation')");
t('a video plays in the video element, not the img', $("document.getElementById('lbVid').style.display")===''
  &&$("document.getElementById('lbImg').style.display")==='none'&&$('_lb.isVideo')===true);
t('tap-to-close stands down for video so native controls keep the tap',
  $("_lbUp.toString().indexOf('_lb.isVideo')")>=0);

// text-only entries still work
$("openMediaView('','Poured at 6am, no photo','Foundation')");
t('a note with no photo still reads as a card', $("document.getElementById('lightbox').classList.contains('textonly')")===true
  &&$("document.getElementById('lbCap').textContent")==='Poured at 6am, no photo');

// closing
$('_lb.scale=4;_lb.x=50');
$('closeLightbox()');
t('closing hides it and forgets the zoom', $("document.getElementById('lightbox').classList.contains('show')")===false
  &&$('_lb.scale')===1&&$('_lb.x')===0);

// v2.183.1 landscape regression: a percentage max-height inside an auto-sized
// grid row is circular and gets dropped, so only width constrained and tall
// photos overflowed. object-fit removes the question.
t('media is sized by object-fit, not a percentage height', SRC.indexOf('object-fit:contain')>=0
  &&SRC.indexOf('.lb-stage img,.lb-stage video{max-height:100%')===-1);
// v2.183.2: centring a grid stops its auto track stretching, so the track sizes
// to the image and percentages go circular again. No track, no percentage.
t('the stage is not a centred grid', SRC.indexOf('.lb-stage{position:absolute;inset:0;overflow:hidden')>=0
  &&SRC.indexOf('.lb-stage{position:absolute;inset:0;display:grid')===-1);
t('the media is pinned to the stage box by insets',
  /\.lb-stage img,\.lb-stage video\{position:absolute;top:0;left:0;right:0;bottom:0;/.test(SRC));
t('the caption rides a scrim so it stays readable over a photo', SRC.indexOf('lb-scrim')>=0&&$("!!document.querySelector('.lb-scrim')")===true);
t('panning is bounded by the picture, not the full-bleed box', $("typeof _lbFit")==='function'
  &&$("_lbClamp.toString().indexOf('_lbFit()')")>=0);
t('rotating the phone cannot strand a zoomed photo', $("_lbBind.toString().indexOf('orientationchange')")>=0);
$("openMediaView('blob:fake/two','Landscape check','Site')");
$('_lbZoomTo(3)');
$('_lbClamp()');
t('clamping a zoomed photo with no natural size does not blow up',
  Number.isFinite($('_lb.x'))&&Number.isFinite($('_lb.y'))&&$('_lb.scale')===3);
$('closeLightbox()');

$("document.getElementById('lbImg').removeAttribute('src')");

/* ════ 14r · QA ROUND: PICKER REBUILD, PASSWORD CONFIRM, HANDOFF HONESTY ════ */
S('picker rebuild');
// The v2.183.0 fix stripped capture from the HTML but resetSheet() rebuilds the
// input in JS - and was putting it straight back. The library came back for
// exactly one open per page load.
t('nothing re-adds the camera-only flag at runtime', SRC.indexOf("setAttribute('capture'")===-1);
t('the rebuild helper no longer takes a capture flag',
  /function rebuildDrop\(dropId,phId,phInner,inputId,onchange\)/.test(SRC));
t('resetSheet rebuilds a library-capable input', $("resetSheet.toString().indexOf('onPhoto)')")>=0);
t('the entry input still accepts images', SRC.indexOf('id="file" accept="image/*"')>=0);

S('password confirm');
t('signup has a second password box', !!el('laPass2')&&!!el('laPass2Row'));
$("laMode='signup';liveAuthToggle()");          // land deterministically on signin
t('it is hidden on the sign-in form', $("document.getElementById('laPass2Row').style.display")==='none');
$("laMode='signin';liveAuthToggle()");
t('switching to signup reveals it', $("document.getElementById('laPass2Row').style.display")===''
  &&$("document.getElementById('laNameRow').style.display")==='');
$("laMode='signup';liveAuthToggle()");
t('switching back to signin hides it again', $("document.getElementById('laPass2Row').style.display")==='none');
// mismatch must be caught before any account is created
$("laMode='signup'");
$("document.getElementById('laEmail').value='new@x.test'");
$("document.getElementById('laName').value='Newbie'");
$("document.getElementById('laPass').value='correcthorse'");
$("document.getElementById('laPass2').value='corretchorse'");
$('liveAuthSubmit()');
t('a mistyped confirmation is refused', $("document.getElementById('laErr').textContent")==='Those passwords do not match.',
  $("document.getElementById('laErr').textContent"));
$("document.getElementById('laPass2').value='correcthorse'");
$("document.getElementById('laErr').textContent=''");
t('matching passwords clear that gate', $("(function(){liveAuthSubmit();return document.getElementById('laErr').textContent;})()")!=='Those passwords do not match.');
$("['laEmail','laName','laPass','laPass2'].forEach(id=>document.getElementById(id).value='')");
$("laMode='signup';liveAuthToggle()");

S('handoff honesty');
// Add to Home Screen launches at the manifest start_url, so the invite in the
// address bar does NOT cross on iOS. The clipboard is the only thing that does.
t('the install route copies the code on the way out', $("invBarHowTo.toString().indexOf('invBarCopy()')")>=0);
t('nothing promises the invite crosses by itself', SRC.indexOf('your invite comes with you')===-1);
t('confirming the email refreshes an open Settings sheet', $("_evMark.toString().indexOf('renderSettings')")>=0);
t('the signup receipt got shorter', $("_evAfterSignup.toString().length")<640, String($("_evAfterSignup.toString().length")));
asBuilder();

/* ════ 14s · ACTION-CODE LINKS ARRIVE UNOBSTRUCTED ════ */
S('action-code arrival');
// A reset/verify link is a one-shot credential. The install gate lives at 220
// and the reset modal at 119, so the gate covered the dialog outright and the
// tap that dismissed it revealed whatever was left.
t('the pending-code guard exists', $("typeof _authActionPending")==='function');
t('no code means nothing is suppressed', $('_authActionPending()')===false);
// v2.185.1: the guard must NOT re-read the address bar. The handler wipes the
// code out of it as its first act, and boot awaits the handler before the gate
// is reached - a guard that re-reads is asking about evidence already destroyed.
t('the answer is captured on arrival, not re-read later',
  SRC.indexOf('const _AUTH_ACTION_ON_ARRIVAL=')>=0
  &&$("_authActionPending.toString().indexOf('URLSearchParams')")===-1);
t('the handler still wipes the code so it cannot be replayed',
  $("_evConsume.toString().indexOf('replaceState')")>=0
  &&$("consumeAuthAction.toString().indexOf('replaceState')")>=0);
t('the install gate stands down for an action link', $("maybeInstallGate.toString().indexOf('_authActionPending()')")>=0);
t('the welcome card stands down too', $("maybeWelcome.toString().indexOf('_authActionPending()')")>=0);
t('so does the soft install nudge', $("maybeNudgeInstall.toString().indexOf('_authActionPending()')")>=0);
t('the gate really does outrank the modal it was covering', (function(){
  const tokens={'var(--z-nav)':100,'var(--z-sheet)':200,'var(--z-sheet-2)':210,'var(--z-toast)':300,'var(--z-tour)':400};
  function zOf(raw){const v=String(raw||'').trim().replace(/\s*!important/,'');return tokens[v]||Number(v);}
  const g=/\.install-gate\{[^}]*z-index:([^;}]+)/.exec(SRC);
  if(!g) return false;
  const style=/id="pwResetScrim"[^>]*style="[^"]*z-index:([^;"]+)/.exec(SRC);
  let z=style?zOf(style[1]):null;
  if(z==null){
    const cls=/class="([^"]*)"[^>]*id="pwResetScrim"/.exec(SRC)||/id="pwResetScrim"[^>]*class="([^"]*)"/.exec(SRC);
    if(!cls) return false;
    cls[1].split(/\s+/).forEach(function(c){
      const m=new RegExp('\\.'+c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{[^}]*z-index:([^;}]+)').exec(SRC);
      if(m){const n=zOf(m[1]); if(n) z=n;}
      const m2=new RegExp('\\.'+c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\.sheet-2\\{[^}]*z-index:([^;}]+)').exec(SRC)
        || new RegExp('\\.sheet-2,\\.'+c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{[^}]*z-index:([^;}]+)').exec(SRC)
        || new RegExp(c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\.sheet-2\\{[^}]*z-index:([^;}]+)').exec(SRC);
      if(m2){const n=zOf(m2[1]); if(n) z=n;}
    });
  }
  return z!=null&&zOf(g[1])>z;})());

// a cold landing can beat the SDK - wait for it rather than giving up
t('both handlers wait for the sign-in library', $("typeof _awaitFirebase")==='function'
  &&$("consumeAuthAction.toString().indexOf('_awaitFirebase')")>=0
  &&$("_evConsume.toString().indexOf('_awaitFirebase')")>=0);
t('boot waits for the handler before drawing anything else', SRC.indexOf('await consumeAuthAction()')>=0);

// confirmation must be visible, not a toast under a full-screen takeover
t('confirming shows a dialog, not just a toast', $("_evConsume.toString().indexOf('_evShow(')")>=0);
$("_evShow('Email confirmed','<b>a@b.test</b> is confirmed.',true)");
t('a success dialog hides Resend and offers Done',
  $("document.getElementById('evResend').style.display")==='none'
  &&$("document.getElementById('evLater').textContent")==='Done');
$("_evShow('Confirm your email','still pending')");
t('the pending dialog still offers Resend and Later',
  $("document.getElementById('evResend').style.display")===''
  &&$("document.getElementById('evLater').textContent")==='Later');
$('evClose()');

/* ════ 14t · AREAS CARRY A PLACE AND A SYSTEM ════ */
S('area tagging');
// "The framing in the stair hall" is two tags on one entry. One chip per GROUP
// is the design - not one chip full stop. Select by group, never by row index:
// the groups get reordered and a positional test quietly starts asserting
// something else.
$("state.activeId='p1'");
$("openSheet(false)");
$("_simClearChips()");
$("(function(){const q=g=>[...document.querySelectorAll('#areaChips .chip[data-grp=\"'+g+'\"]')];window.__R=q('rooms')[0];window.__R2=q('rooms')[1];window.__S=q('sys')[0];})()");
t('a place and a system can be lit together', (function(){
  $("pickChip(window.__R)");$("pickChip(window.__S)");
  return $("document.querySelectorAll('#areaChips .chip.on').length")===2;})());
$("pickChip(window.__R2)");
t('but a group still only keeps one of its own',
  $("document.querySelectorAll('#areaChips .chip.on').length")===2
  &&$("window.__R.classList.contains('on')")===false
  &&$("window.__R2.classList.contains('on')")===true);
$("_simClearChips()");$("closeSheet()");
$("delete window.__R;delete window.__R2;delete window.__S");

S('tags reach the filters');
t('one place knows how a tagged area comes apart', $("typeof areaTags")==='function');
t('a plain area is one tag', $("JSON.stringify(areaTags('Kitchen'))")==='["Kitchen"]');
t('a tagged area comes apart into both', $("JSON.stringify(areaTags('Stairs / Hall \u00b7 Framing'))")==='["Stairs / Hall","Framing"]');
t('blank areas produce nothing rather than an empty tag', $("areaTags('').length")===0&&$("areaTags(null).length")===0);
// THE BUG THIS FIXES: stages matched by exact string, so a tagged entry vanished
// from the very stage it belonged to.
t('stages match any tag an entry carries, not the whole string',
  $("stageRecords.toString().indexOf('areaTags')")>=0
  &&$("progOf.toString().indexOf('areaTags')")>=0);
$("P().items.unshift({id:99001,cap:'stair framing',area:'Stairs / Hall \u00b7 Framing',t:Date.now(),issue:false,share:false})");
t('a stair-hall framing entry shows up under Framing',
  $("stageRecords(STAGES.find(s=>s.id==='framing')).some(i=>i.id===99001)")===true);
t('and does not leak into an unrelated stage',
  $("stageRecords(STAGES.find(s=>s.id==='drywall')).some(i=>i.id===99001)")===false);

S('editing can say everything creating could');
$("openRecord(99001)");
t('the editor uses the same picker, not a single-value dropdown',
  !!el('recAreaChips')&&$("document.getElementById('recAreaChips').querySelectorAll('.chip').length")>0);
t('both tags come back lit',
  $("[...document.querySelectorAll('#recAreaChips .chip.on')].map(c=>c.dataset.area).sort().join('|')")==='Framing|Stairs / Hall',
  $("[...document.querySelectorAll('#recAreaChips .chip.on')].map(c=>c.dataset.area).join('|')"));
$("saveRecord()");
t('an innocent Save keeps both tags', $("(P().items.find(i=>i.id===99001)||{}).area")==='Stairs / Hall \u00b7 Framing',
  $("(P().items.find(i=>i.id===99001)||{}).area"));
$("P().items.find(i=>i.id===99001).area='Somewhere Unlisted'");
$("openRecord(99001)");
t('a tag we no longer offer is still shown lit, not dropped',
  $("[...document.querySelectorAll('#recAreaChips .chip.on')].map(c=>c.dataset.area).join('|')")==='Somewhere Unlisted');
$("saveRecord()");
t('and survives a Save untouched', $("(P().items.find(i=>i.id===99001)||{}).area")==='Somewhere Unlisted');
$("P().items=P().items.filter(i=>i.id!==99001)");
t('the fixture cleaned up after itself', $("(P().items||[]).some(i=>i.id===99001)")===false);

S('one install prompt');
t('the full-screen gate stands down for the slim bar',
  $("maybeInstallGate.toString().indexOf('_invBarShowing')")>=0);
t('the bar gets out of the way of the steps it opens',
  $("openInstall.toString().indexOf('invBar')")>=0);
t('the invite field offers a one-tap paste', $("typeof lainvPaste")==='function'&&SRC.indexOf('onclick="lainvPaste()"')>=0);
asBuilder();

/* ════ 14u · TAXONOMY SHAPE + WHOLE HOUSE EXCLUSIVITY ════ */
S('taxonomy shape');
t('General leads, then Area/Rooms', $("AREA_GROUPS[0].k")==='general'&&$("AREA_GROUPS[1].k")==='rooms'
  &&$("AREA_GROUPS[0].a[0]")==='Whole House');
t('the rooms label is tight enough not to wrap',
  $("AREA_GROUPS.find(g=>g.k==='rooms').g")==='Area/Rooms');
t('finishes are their own group', $("AREA_GROUPS.some(g=>g.k==='fin')")===true);
t('every group carries a key the exclusivity rule can read',
  $("AREA_GROUPS.every(g=>!!g.k)")===true);
// THE INVARIANT: a tag nobody counts is a tag that quietly loses work. Thirteen
// of them existed before this build, including Electrical and Plumbing.
t('every tag is counted by at least one stage',
  $("AREAS.filter(a=>!STAGES.some(s=>s.areas.includes(a))).join('|')")==='',
  $("AREAS.filter(a=>!STAGES.some(s=>s.areas.includes(a))).join('|')"));
t('no stage points at a tag that does not exist',
  $("STAGES.reduce((acc,s)=>acc.concat(s.areas.filter(a=>AREAS.indexOf(a)===-1)),[]).join('|')")==='');
t('rough-ins finally counts all three trades',
  $("['HVAC','Electrical','Plumbing'].every(a=>STAGES.find(s=>s.id==='roughin').areas.includes(a))")===true);
t('insulation and drywall count their own tag',
  $("STAGES.find(s=>s.id==='insulation').areas.includes('Insulation')")===true
  &&$("STAGES.find(s=>s.id==='drywall').areas.includes('Drywall')")===true);
// The guarantee is NOT "never rename" - it is "never orphan". A name a record
// might hold must still resolve to a real tag, whether directly or via an alias.
t('every name a record could be holding still resolves to a real tag',
  $("['Kitchen','Bath 3','Stairs / Hall','Site','Mechanical','Exterior / Siding','Exterior / Grading','Stairs / Railings','Living Room','Whole House'].every(a=>AREAS.indexOf(areaTags(a)[0])>=0)")===true,
  $("['Kitchen','Bath 3','Stairs / Hall','Site','Mechanical','Exterior / Siding','Exterior / Grading','Stairs / Railings','Living Room','Whole House'].filter(a=>AREAS.indexOf(areaTags(a)[0])===-1).join('|')"));



S('the lock does not haunt the next entry');
// disabled is a PROPERTY. Clearing the "on" class left rooms greyed with nothing
// selected to explain why - it followed you into the next sheet.
$("state.activeId='p1'");$("openSheet(false)");$("_simClearChips()");
$("(function(){const c=[...document.querySelectorAll('#areaChips .chip')];window.__W=c.find(x=>x.dataset.area==='Whole House');window.__R=c.find(x=>x.dataset.grp==='rooms');})()");
$("pickChip(window.__R)");
t('picking a room locks Whole House', $("window.__W.disabled")===true);
$("closeSheet()");$("resetSheet()");
t('resetting the sheet lifts the lock', $("window.__W.disabled")===false
  &&$("document.querySelectorAll('#areaChips .chip.on').length")===0);
$("openSheet(false)");
t('and the next entry opens with nothing greyed',
  $("[...document.querySelectorAll('#areaChips .chip')].every(c=>c.disabled===false)")===true);
$("closeSheet()");$("delete window.__W;delete window.__R");

S('a day is not a place');
$("openSheet(true)");
t('the daily log does not offer an area it would throw away',
  $("document.getElementById('areaChips').style.display")==='none');
$("closeSheet()");$("openSheet(false)");
t('a normal entry still gets the picker', $("document.getElementById('areaChips').style.display")==='');
$("closeSheet()");

S('daily log reads as a record');
$("P().logs=[{date:todayStr(),text:'This is Today'},{date:'2026-07-20',text:'Older day'}]");
$("renderDayLog()");
t('the first panel is Today and carries today\u2019s write-up',
  $("document.getElementById('logToday').textContent").indexOf('This is Today')>=0
  &&$("document.getElementById('logToday').textContent").indexOf('Older day')<0);
t('the earlier day is in Recent, not in Today',
  $("document.getElementById('logRecent').textContent").indexOf('Older day')>=0
  &&$("document.getElementById('logRecent').textContent").indexOf('This is Today')<0);
t('and it reads as Today', $("document.getElementById('logToday').querySelector('.dh').textContent")==='Today');
$("P().logs=[]");$("renderDayLog()");
t('with nothing logged the Today panel invites one',
  $("document.getElementById('logToday').querySelector('.dh').textContent")==='Who was here today'
  &&$("document.getElementById('logToday').querySelector('.dsub').textContent")==='Crews on site and what got done');
asBuilder();

S('2.552.0 daily log board (Direction B)');
{
  /* seed one house: a shared and a team-only day entry today, notes today and earlier, a note-only day, a write-up-only day, a booking */
  asBuilder();
  $("state.activeId='p2'");
  $("window.__lgSave=JSON.stringify({i:P().items,l:P().logs,b:P().bookings,s:state.showSamples})");
  $(`(function(){const p=P();const D=864e5,n=Date.now(),s0=dayStart(n),el=n-s0;state.showSamples=true;
    p.logs=[{date:todayStr(),text:'LG-TODAY-WRITEUP',share:true},{date:dateStrFrom(n-3*D),text:'LG-WRITEUP-ONLY-DAY'},{date:dateStrFrom(n-5*D),text:'LG-BOTH-DAY'}];
    p.items=[{id:91001,t:s0+Math.floor(el*2/3),cap:'LG-NOTE-TODAY-SHARED',area:'Exterior',share:true},{id:91002,t:s0+Math.floor(el/3),cap:'LG-NOTE-TODAY-TEAM',area:'HVAC'},
      {id:91003,t:n-5*D,cap:'LG-NOTE-ON-BOTH-DAY',area:'HVAC',share:true},{id:91004,t:n-7*D,cap:'LG-NOTE-ONLY-DAY',area:'Exterior'},{id:91005,t:n-9*D,cap:'LG-OLDEST-NOTE',area:'Exterior',share:true}];
    p.bookings=[{id:'lgb1',subName:'Clearwater Plumbing',trade:'plumbing',start:dayStart(n),end:dayStart(n)+D,status:'confirmed'}];
    renderDayLog();return true;})()`);
  const V=$("document.getElementById('view-log').innerHTML"), TD=$("document.getElementById('logToday').innerHTML"),
        RC=$("document.getElementById('logRecent').innerHTML"), TT=$("document.getElementById('logToday').textContent"),
        RT=$("document.getElementById('logRecent').textContent");
  t('Direction B: the log has no stage name or % bar, no decisions card and no next-on-site card',
    V.indexOf('siteSummary')<0&&V.indexOf('ss-stage')<0&&V.indexOf('ss-bar')<0&&V.indexOf('ss-card')<0&&V.indexOf('decisions open')<0&&V.indexOf('decision open')<0&&V.indexOf("go('decisions')")<0&&V.indexOf('all clear')<0);
  t('Direction B: the log has no add button of its own; the house-desk rule that hides the camera is still there',
    V.indexOf('openFieldNote')===V.lastIndexOf('openFieldNote')&&$("!!document.querySelector('#view-log .site-field')")===true&&$("document.documentElement.innerHTML").indexOf('on-house-desk #view-log .site-field')>=0);
  t('Direction B: Today is one white panel with the write-up (opens the day entry), its share mark, and today’s notes in time order',
    /class="lgb" id="logToday"/.test($("document.getElementById('view-log').innerHTML"))&&TD.indexOf("openSheet(true,'"+$("todayStr()")+"')")>=0&&TT.indexOf('LG-TODAY-WRITEUP')>=0&&TT.indexOf('Shared with homeowner')>=0
    &&TT.indexOf('LG-NOTE-TODAY-SHARED')>=0&&TT.indexOf('LG-NOTE-TODAY-TEAM')>=0&&TT.indexOf('LG-NOTE-TODAY-SHARED')<TT.indexOf('LG-NOTE-TODAY-TEAM')&&TT.indexOf('LG-TODAY-WRITEUP')<TT.indexOf('LG-NOTE-TODAY-SHARED'));
  t('Direction B: a shared note says Shared; nothing on the board says Team only; no thread, reply or @mention',
    /<span class="tag share">Shared<\/span>/.test(TD)&&TT.indexOf('Team only')<0&&RT.indexOf('Team only')<0&&V.indexOf('Reply')<0&&V.indexOf('@')<0);
  t('Direction B: the builder gets one slim next-on-site row after the notes, with the existing words and handler',
    /id="logNext" onclick="openNextSite\(\)"/.test(TD)&&TT.indexOf('Clearwater Plumbing · today')>=0&&TT.indexOf('next on site')>TT.indexOf('LG-NOTE-TODAY-TEAM')&&(TD.match(/id="logNext"/g)||[]).length===1);
  t('Direction B: Recent holds earlier days only, newest first; today is not in it',
    RT.indexOf('LG-TODAY-WRITEUP')<0&&RT.indexOf('LG-NOTE-TODAY')<0&&RT.indexOf('LG-WRITEUP-ONLY-DAY')>=0&&RT.indexOf('LG-WRITEUP-ONLY-DAY')<RT.indexOf('LG-BOTH-DAY')&&RT.indexOf('LG-BOTH-DAY')<RT.indexOf('LG-NOTE-ONLY-DAY')&&RT.indexOf('LG-NOTE-ONLY-DAY')<RT.indexOf('LG-OLDEST-NOTE'));
  t('Direction B: a Recent day shows its write-up, or its first note when there is none; a thumbnail only when the day has a note',
    RT.indexOf('LG-NOTE-ON-BOTH-DAY')<0&&RT.indexOf('LG-NOTE-ONLY-DAY')>=0&&$("(function(){const r=[...document.querySelectorAll('#logRecent .lgb-recent')];const f=k=>r.find(x=>x.textContent.indexOf(k)>=0);return !f('LG-WRITEUP-ONLY-DAY').querySelector('.thumb')&&!!f('LG-BOTH-DAY').querySelector('.thumb')&&!!f('LG-NOTE-ONLY-DAY').querySelector('.thumb')&&r.length===4;})()")===true);
  t('Direction B: tapping a Recent day opens that day’s entry, or the note when the day has only a note',
    RC.indexOf("openSheet(true,'"+$("dateStrFrom(Date.now()-3*864e5)")+"')")>=0&&RC.indexOf('openRecord(91004)')>=0&&RC.indexOf('openRecord(91005)')>=0);
  t('Direction B: the Today write-up opens the existing day entry and the next-on-site row opens the existing sheet',
    $("(function(){document.querySelector('#logToday .lgb-day').click();const a=document.getElementById('sheet').classList.contains('show')&&sheetIsLog===true;closeSheet();document.querySelector('#logNext').click();const b=document.getElementById('nextScrim').classList.contains('show');closeNextSite();return a&&b;})()")===true);
  t('Direction B: with no write-up today, Today still invites one in the existing words',
    $("(function(){P().logs=P().logs.filter(l=>l.date!==todayStr());renderDayLog();const x=document.querySelector('#logToday .lgb-day');return x.querySelector('.dh').textContent==='Who was here today'&&x.querySelector('.dsub').textContent==='Crews on site and what got done';})()")===true);
  /* homeowner: same board, shared items only, no next-on-site, no money */
  $("(function(){P().logs.unshift({date:todayStr(),text:'LG-TODAY-WRITEUP',share:true});P().logs.push({date:dateStrFrom(Date.now()-9*864e5),text:'LG-TEAM-ONLY-DAY'});return true;})()");
  const HP=clientHTML('p2','progress');
  t('Direction B: the homeowner Updates page is the same board with shared items only',
    HP.indexOf('class="lgb"')>=0&&HP.indexOf('LG-TODAY-WRITEUP')>=0&&HP.indexOf('LG-NOTE-TODAY-SHARED')>=0&&HP.indexOf('LG-NOTE-ON-BOTH-DAY')>=0&&HP.indexOf('id="logRecent"')>=0
    &&HP.indexOf('LG-NOTE-TODAY-TEAM')<0&&HP.indexOf('LG-NOTE-ONLY-DAY')<0&&HP.indexOf('LG-WRITEUP-ONLY-DAY')<0&&HP.indexOf('LG-TEAM-ONLY-DAY')<0);
  t('Direction B: the homeowner board has no next-on-site row, no money, no share marks or Team only',
    HP.indexOf('logNext')<0&&HP.indexOf('next on site')<0&&HP.indexOf('Clearwater')<0&&!/\$\d/.test(HP)&&HP.indexOf('Upgrades')<0&&HP.indexOf('Team only')<0&&HP.indexOf('Shared with homeowner')<0&&HP.indexOf('openNextSite')<0);
  const HH=clientHTML('p2','home'), hi=HH.indexOf('On this house'), hr=HH.indexOf('The rest of this house');
  t('Direction B: homeowner House page has Updates as the wide door on top of On this house, with its sub-line; Schedule and Selections stay; Documents and Upgrades stay in the rest',
    hi>=0&&hr>hi&&/hs-door wide" onclick="clientGo\('progress'\)"><div class="k">Updates<\/div><div class="m">Photos and notes your builder shares/.test(HH)&&HH.indexOf('Updates')>hi&&HH.indexOf('Updates')<HH.indexOf('Schedule')&&HH.indexOf('Updates')<hr
    &&HH.indexOf('>Schedule<')>hi&&HH.indexOf('>Schedule<')<hr&&HH.indexOf('>Selections<')>hi&&HH.indexOf('>Selections<')<hr&&HH.indexOf('>Documents<')>hr&&HH.indexOf('Upgrades &amp; payments')>hr&&HH.slice(hr).indexOf('>Updates<')<0);
  /* builder House page: Daily log wide on top, Field Notes directly under it, Daily log gone from the rest, the other doors stay */
  asBuilder();$("state.activeId='p2'");
  const BH=$("houseHTML(state.projects.find(x=>x.id==='p2'))"), b1=BH.indexOf('On this house'), b2=BH.indexOf('The rest of this house');
  const at=k=>BH.indexOf('data-door="'+k+'"');
  t('Direction B: builder House page has Daily log as a wide door on top of On this house, sub-line Who was here, Field Notes directly under it',
    b1>=0&&b2>b1&&/<button class="hs-door wide" data-door="log" onclick="houseGoDesk\('log'\)"><div class="k">Daily log<\/div><div class="m">Who was here<\/div>/.test(BH)&&at('log')>b1&&at('log')<at('field')&&at('field')<at('cal')&&at('field')<b2&&at('log')<b2);
  t('Direction B: Field Notes is still the one-tap composer door with its words',
    /data-door="field" onclick="logFromHouse\(\)"><div class="k">Field Notes<\/div><div class="m">A note, or a photo<\/div>/.test(BH));
  t('Direction B: Schedule, Selections and Money follow in On this house; Daily log is not in The rest of this house',
    at('cal')>at('field')&&at('sel')>at('cal')&&at('money')>at('sel')&&at('money')<b2&&BH.slice(b2).indexOf('data-door="log"')<0&&BH.slice(b2).indexOf('>Daily log<')<0);
  t('Direction B: Progress, Photos, Documents, Permits, Crews on this house and Open items stay in The rest of this house',
    ['progress','photos','docs','permits','crews','items'].every(k=>at(k)>b2)&&BH.indexOf('Crews on this house')>b2&&BH.indexOf('Open items')>b2);
  t('Direction B: the old Needs you page and the Selections pane are still there',
    $("!!document.getElementById('view-decisions')&&!!document.getElementById('decSelections')")===true);
  $("(function(){const o=JSON.parse(window.__lgSave);P().items=o.i;P().logs=o.l;P().bookings=o.b;state.showSamples=o.s;renderAll();return true;})()");
}

S('renamed tags keep old records whole');
// Records hold the old strings. They are translated on the way OUT, so an entry
// logged months ago still matches its stage and shows the current label.
t('every alias points at a tag that exists',
  $("Object.keys(AREA_ALIASES).every(k=>AREAS.indexOf(AREA_ALIASES[k])>=0)")===true);
t('no retired name is still offered as a chip',
  $("Object.keys(AREA_ALIASES).every(k=>AREAS.indexOf(k)===-1)")===true);
t('an old Mechanical entry reads as HVAC', $("areaText('Mechanical')")==='HVAC');
t('and still counts toward Rough-Ins',
  $("STAGES.find(s=>s.id==='roughin').areas.some(a=>areaTags('Mechanical').includes(a))")===true);
t('an old Exterior / Siding entry reads as Siding', $("areaText('Exterior / Siding')")==='Siding');
t('a tagged old entry translates every part it carries',
  $("areaText('Kitchen \u00b7 Mechanical')")==='Kitchen \u00b7 HVAC');
t('an unknown tag is left exactly as it was', $("areaText('Somewhere Unlisted')")==='Somewhere Unlisted');
t('the editor lights the renamed chip for an old record', (function(){
  $("state.activeId='p1'");
  $("P().items.unshift({id:99002,cap:'old tag',area:'Mechanical',t:Date.now(),issue:false,share:false})");
  $("openRecord(99002)");
  const on=$("[...document.querySelectorAll('#recAreaChips .chip.on')].map(c=>c.dataset.area).join('|')");
  $("closeRecord()");$("P().items=P().items.filter(i=>i.id!==99002)");
  return on==='HVAC';})());

S('whole house exclusivity');
$("state.activeId='p1'");
$("openSheet(false)");
$("_simClearChips()");
$("(function(){const c=[...document.querySelectorAll('#areaChips .chip')];window.__W=c.find(x=>x.dataset.area==='Whole House');window.__R=c.find(x=>x.dataset.grp==='rooms');window.__R2=c.filter(x=>x.dataset.grp==='rooms')[1];})()");
t('nothing is locked out to begin with', $("window.__W.disabled")===false&&$("window.__R.disabled")===false);
$("pickChip(window.__W)");
t('choosing Whole House greys the rooms out', $("window.__R.disabled")===true&&$("window.__R2.disabled")===true);
t('and greyed means unclickable, not hidden',
  $("getComputedStyle(window.__R).pointerEvents")==='none'||$("window.__R.disabled")===true);
$("pickChip(window.__W)");
t('unpicking it hands the rooms back', $("window.__R.disabled")===false);
$("pickChip(window.__R)");
t('choosing a room greys Whole House out', $("window.__W.disabled")===true);
t('other rooms stay available', $("window.__R2.disabled")===false);
$("pickChip(window.__R)");
t('unpicking the room hands Whole House back', $("window.__W.disabled")===false);
$("_simClearChips()");$("closeSheet()");
$("delete window.__W;delete window.__R;delete window.__R2");
asBuilder();

/* ════ 14u · MONEY HERO + CALMER HOME ════ */
S('money hero + home');
t('openChoice is a reusable sheet', $("typeof openChoice")==='function'&&$("typeof closeChoice")==='function'&&SRC.indexOf('id="choiceScrim"')>=0);
t('needs you and coming up are extracted once', $("typeof needsYouItems")==='function'&&$("typeof comingUpItems")==='function'&&SRC.split('function needsYouItems').length===2&&SRC.split('function comingUpItems').length===2);
t('renderToday calls both collectors', $("String(renderToday)").indexOf('needsYouItems')>=0&&$("String(renderToday)").indexOf('comingUpItems')>=0);
t('needsYouItems does not duplicate collectors (2.545.0: it reads nyBook, which is built from _nyIssues)', ($("String(needsYouItems)").indexOf('_nyIssues')>=0||($("String(needsYouItems)").indexOf('nyBook(')>=0&&$("String(nyBook)").indexOf('_nySplit(')>=0&&$("String(_nySplit)").indexOf('_nyIssues(')>=0))&&$("String(needsYouItems)").indexOf('_nyOnDeck')<0&&$("String(needsYouItems)").indexOf('_pkChangeOpen')<0);
t('Needs You skips closed field issues', $("String(_nyIssues)").indexOf("status==='done'")>=0&&$("String(_nyIssues)").indexOf("status==='closed'")>=0);
t('Money More opens the choice sheet', $("String(moneyMore)").indexOf('openChoice')>=0&&$("String(moneyMore)").indexOf('Add a budget line')>=0&&$("String(moneyMore)").indexOf('Send an invoice')>=0&&$("String(moneyMore)").indexOf('Record a payment')>=0&&$("String(moneyMore)").indexOf('Cost report')>=0&&$("String(moneyMore)").indexOf('Download costs for your accountant')>=0);
t('Money leftovers are not on the list', $("String(renderBudget)").indexOf('openJobCost')<0&&$("String(renderBudget)").indexOf('exportCosts')<0&&$("String(renderBudget)").indexOf('openBudgetCopy')<0);
t('even money lines have no leftover aside', $("String(moneyLineRowHTML)").indexOf("left>0.005")>=0);
t('Money primary is Log a cost', $("String(moneyActionsHTML)").indexOf('Log a cost')>=0&&$("String(moneyActionsHTML)").indexOf('btn-primary')>=0&&$("String(renderBudget)").indexOf('moneyActionsHTML')>=0);
t('Money lines are rows', $("String(renderBudget)").indexOf('moneyLineRowHTML')>=0&&$("String(moneyLineRowHTML)").indexOf('row-tap')>=0);
asBuilder();
$('enterDemo()');
$("Object.defineProperty(window,'innerWidth',{value:390,configurable:true})");
$("state.activeId='p8'");
$('openBudget()');
t('over house money hero is clay', !!el('budgetBody').querySelector('.hero-n.warn')&&el('budgetBody').innerHTML.indexOf('Over budget')>=0);
t('Money body has one primary', $("document.querySelectorAll('#budgetBody .btn-primary').length")===1);
t('Log a cost is the on-screen primary', /Log a cost/.test((el('budgetBody').querySelector('.btn-primary')||{textContent:''}).textContent));
$('closeBudget()');
$("state.activeId='p4'");
$('openBudget()');
t('a house with no budget says No budget yet (2.525.0; it said On budget)', !!el('budgetBody').querySelector('.hero-n.none')&&el('budgetBody').innerHTML.indexOf('No budget yet')>=0&&el('budgetBody').innerHTML.indexOf('On budget')<0);
t('empty-budget Money body still one primary', $("document.querySelectorAll('#budgetBody .btn-primary').length")===1);
$('closeBudget()');
$("state.activeId='p2'");
$('openBudget()');
t('Calderwood Money body still one primary', $("document.querySelectorAll('#budgetBody .btn-primary').length")===1);
$('moneyMore()');
t('More opens the choice sheet', el('choiceScrim').classList.contains('show')&&el('choiceBody').innerHTML.indexOf('Add a budget line')>=0&&el('choiceBody').innerHTML.indexOf('Send an invoice')>=0&&el('choiceBody').innerHTML.indexOf('Record a payment')>=0&&el('choiceBody').innerHTML.indexOf('Cost report')>=0);
$('closeChoice()');
$('closeBudget()');
$('showOverview()');
$('renderToday()');
t('overview today has one Field Notes primary', $("document.querySelectorAll('#ovToday .btn-primary').length")===0&&$("!!document.querySelector('#ovCapture .ov-field')")===true);
t('Needs you on first screen is at most three', $("document.querySelectorAll('#ovToday .ny-home-row').length")<=3);
t('Field Notes card is on home after Needs you', $("!!document.querySelector('#ovCapture .ov-field')")===true&&$("document.getElementById('ovToday').innerHTML").indexOf('Needs you')>=0);
t('Field Notes button has words', (function(){
  const txt=$("(function(){var el=document.querySelector('#ovCapture .ov-field');return el?String(el.textContent||''):'';})()");
  return txt.indexOf('Add a field note')>=0&&txt.indexOf('Photo, note, or a problem')>=0;
})());
t('Field Notes button is full width in source', SRC.indexOf('.ov-field{')>=0&&SRC.split('.ov-field{')[1].slice(0,280).indexOf('width:100%')>=0&&SRC.indexOf('min-height:var(--tap)')>=0);
t('Field Notes mark is 82 by 56', (function(){
  const i=SRC.indexOf('.ov-field svg.cam{');
  if(i<0)return false;
  const block=SRC.slice(i,i+140);
  return block.indexOf('width:82px')>=0&&block.indexOf('height:56px')>=0;
})());
t('Coming up rows still open a booking', $("String(comingUpRow)").indexOf('openBk')>=0&&$("String(renderToday)").indexOf('comingUpRow')>=0&&$("String(renderToday)").indexOf('ov-coming')>=0);   /* 2.465.0: the row is shared with the desktop column (comingUpRow) */
/* ════ 2.465.0 DESKTOP HOME: Add a field note in the header, Coming up under the month (both from 900px) ════
   The phone (here 390) keeps the sticky bar and Coming up in the list with its Calendar link. At 900+ the
   bar is gone and a compact one-line Add a field note sits in the header left of the briefcase (same
   openLogPick). On the desktop split the month drops its spare row and Coming up (all of the next 7 days,
   same rows, no Calendar link) sits under it; the right column keeps Next packet and Needs you. */
t('desktop home: the header button is in the markup, hidden, left of the briefcase', SRC.indexOf('<div class="hdr-actions"><button type="button" class="ov-fhdr" id="ovFieldHdr" hidden onclick="event.stopPropagation();openLogPick()"')>=0);
$('showOverview()');$('renderToday()');
t('desktop home: phone keeps the bar, header button hidden and not an .ov-field', $("(function(){var h=document.getElementById('ovFieldHdr');var c=document.getElementById('ovCapture');return h.hidden&&!h.classList.contains('ov-field')&&h.innerHTML===''&&!c.hidden&&!!c.querySelector('.ov-field');})()")===true);
t('desktop home: phone tour target is the bar', $("!!(document.querySelector('.ov-field')&&document.querySelector('.ov-field').closest('#ovCapture'))")===true);
t('desktop home: phone Coming up stays in the list with its Calendar link', (function(){const h=$("document.getElementById('ovToday').innerHTML");return h.indexOf('<h2>Coming up</h2><button type="button" class="sec-act" onclick="openCal()">Calendar</button>')>=0;})());
$("Object.defineProperty(window,'innerWidth',{value:1000,configurable:true})");
$("window.dispatchEvent(new Event('resize'))");
t('desktop home 1000: resize moves Add a field note into the header, one line', $("(function(){var h=document.getElementById('ovFieldHdr');var c=document.getElementById('ovCapture');var tx=(h.textContent||'').replace(/\\s+/g,' ').trim();return !h.hidden&&h.classList.contains('ov-field')&&tx==='Add a field note'&&c.hidden&&c.innerHTML==='';})()")===true);
t('desktop home: the header button is the tour target and opens the same picker', $("document.querySelector('.ov-field')===document.getElementById('ovFieldHdr')&&document.getElementById('ovFieldHdr').getAttribute('onclick').indexOf('openLogPick()')>=0")===true);
t('desktop home 1000: the month column shows, with Coming up under it and no Calendar link', $("(function(){var w=document.getElementById('ovWeek');var cu=document.getElementById('ovCu');var t=document.getElementById('ovToday').innerHTML;return !w.hidden&&document.body.classList.contains('ov-desk')&&!!cu&&cu.querySelector('h2').textContent==='Coming up'&&!cu.querySelector('.sec-act')&&t.indexOf('Coming up')<0&&t.indexOf('Needs you')>=0;})()")===true);
$("Object.defineProperty(window,'innerWidth',{value:899,configurable:true})");
$("window.dispatchEvent(new Event('resize'))");
t('desktop home edge 899: phone layout (bar, no month, Coming up in the list with Calendar)', $("(function(){var h=document.getElementById('ovFieldHdr');var t=document.getElementById('ovToday').innerHTML;return h.hidden&&!document.getElementById('ovCapture').hidden&&document.getElementById('ovWeek').hidden&&!document.body.classList.contains('ov-desk')&&t.indexOf('onclick=\"openCal()\">Calendar</button>')>=0;})()")===true);
$("Object.defineProperty(window,'innerWidth',{value:900,configurable:true})");
$("window.dispatchEvent(new Event('resize'))");
t('desktop home edge 900: header button and the month column together', $("(function(){var h=document.getElementById('ovFieldHdr');return !h.hidden&&document.getElementById('ovCapture').hidden&&!document.getElementById('ovWeek').hidden&&!!document.querySelector('#ovCu h2')&&document.getElementById('ovToday').innerHTML.indexOf('Coming up')<0;})()")===true);
$("Object.defineProperty(window,'innerWidth',{value:1200,configurable:true})");
$("window.dispatchEvent(new Event('resize'))");
t('desktop split: Coming up leaves the right column', $("document.getElementById('ovToday').innerHTML.indexOf('Coming up')<0&&document.getElementById('ovToday').innerHTML.indexOf('Needs you')>=0")===true);
t('desktop split: Coming up sits under the month with no Calendar link', $("(function(){var w=document.getElementById('ovWeek');var cu=document.getElementById('ovCu');return !w.hidden&&!!cu&&w.lastElementChild===cu&&cu.querySelector('h2').textContent==='Coming up'&&!cu.querySelector('.sec-act')&&w.innerHTML.indexOf('Open calendar')>=0;})()")===true);
t('desktop split: Coming up under the month lists all of the next 7 days in the same rows', $("(function(){var n=comingUpItems(liveProjects()).length;var rows=document.querySelectorAll('#ovCu .ov-coming .row.td-soon');return n>3&&rows.length===n&&rows[0].outerHTML===comingUpRow(comingUpItems(liveProjects())[0]).replace(/&amp;/g,'&amp;');})()")===true);
t('desktop split: the month has only the weeks it needs', $("(function(){var m=_ovMonth,y=m.getFullYear(),mo=m.getMonth();var sd=(new Date(y,mo,1).getDay()+6)%7;var need=Math.ceil((sd+new Date(y,mo+1,0).getDate())/7)*7;var n=document.querySelectorAll('#ovWeek .cal-day').length;return n===need;})()")===true);
t('desktop split: no spare next-month row in any month', $("(function(){var keep=_ovMonth,ok=true;for(var i=0;i<14;i++){_ovMonth=new Date(2026,i,1);renderOvWeek();var c=[].slice.call(document.querySelectorAll('#ovWeek .cal-day'));var last=c.slice(-7);if(last.every(function(d){return d.classList.contains('out');}))ok=false;if(c.length%7)ok=false;}_ovMonth=keep;renderOvWeek();return ok;})()")===true);
t('desktop split: day cells are shorter (42px) and +N rides on the date line', SRC.indexOf('.ov-week .cal-day{min-height:42px;')>=0&&SRC.indexOf('.ov-week .cal-more{position:absolute;top:var(--s-1);right:3px;}')>=0&&SRC.indexOf('.ov-week .cal-day .dn{padding-left:2px;}')>=0);
t('desktop split: empty Coming up says Nothing new starts in the next 7 days.', $("(function(){var keep=JSON.stringify(state.projects.map(function(p){return p.bookings||[];}));state.projects.forEach(function(p){p.bookings=[];});renderToday();renderOvWeek();var e=document.querySelector('#ovCu .ov-cu-empty');var ok=!!e&&e.textContent==='Nothing new starts in the next 7 days.'&&document.querySelector('#ovCu h2').textContent==='Coming up';var k=JSON.parse(keep);state.projects.forEach(function(p,i){p.bookings=k[i];});renderToday();renderOvWeek();return ok;})()")===true);
$("Object.defineProperty(window,'innerWidth',{value:390,configurable:true})");
$("window.dispatchEvent(new Event('resize'))");
t('desktop home: back at phone width the bar and the list Coming up return', $("(function(){var h=document.getElementById('ovFieldHdr');return h.hidden&&!document.getElementById('ovCapture').hidden&&document.getElementById('ovToday').innerHTML.indexOf('Coming up')>=0;})()")===true);
t('Your houses keeps the sort pills for the tour', $("!!document.getElementById('ovSortRow')")===true&&$("String(renderOvSortRow)").indexOf('data-sort')>=0);
t('Find a street lives with Your houses', SRC.indexOf('id="ovSearch"')>SRC.indexOf('id="ovBuildsHd"')&&$("document.getElementById('ovSearch').placeholder")==='Find a street');

/* ── 2.544.0 Owner home, Refined Paper (Direction A): markup and CSS present, same words, owner book only ── */
{
  const A=SRC.split('2.544.0 Owner home, Refined Paper (Direction A)')[1]||'';
  const AB=A.split('2.546.0 Look-and-feel PR 1')[0].split('</style>')[0].replace(/\s+/g,' ');
  const toks=n=>{const m=AB.match(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{([^}]*)\\}'));return m?m[1]:'';};
  t('2.544.0 home: Next packet, Needs you and Coming up are white panels in the list', $("(function(){var n=document.querySelectorAll('#ovToday .ov-panel');return n.length>=3&&!!document.querySelector('#ovToday .ov-panel .ny-next-row')&&!!document.querySelector('#ovToday .ov-panel .ny-home-row')&&!!document.querySelector('#ovToday .ov-panel.ov-coming .td-soon');})()")===true);
  t('2.544.0 home: Next packet title is the trade, the street sits on the next line with no middle dot, same words', $("(function(){var r=document.querySelector('#ovToday .ny-next-row');if(!r)return false;var t=r.querySelector('.row-title').textContent,s=r.querySelector('.ny-next-site').textContent;return t.indexOf('\\u00b7')<0&&s.length>0&&/Details needed|Approval needed|Needs sign-off|Homeowner decision|Verify this work|Crew to confirm/.test(r.textContent);})()")===true);
  t('2.544.0 home: every section title and action keeps its words', (function(){const h=$("document.getElementById('ovToday').innerHTML");return h.indexOf('<h2>Next packet</h2>')>=0&&h.indexOf('<h2>Needs you</h2>')>=0&&h.indexOf('<h2>Coming up</h2>')>=0&&/>All \d+<\/button>/.test(h)&&h.indexOf('>Calendar</button>')>=0&&$("document.getElementById('ovBuildsHd').textContent")==='Your houses'&&SRC.indexOf('onclick="openNewSite()">Add a house</button>')>=0;})());
  t('2.544.0 home: Find a street and Edit share one wrapper with the sort row, in that order', $("(function(){var w=document.querySelector('.ov-hbar');if(!w)return false;var s=w.querySelector('#ovSearch'),e=w.querySelector('.ov-editbtn'),r=w.querySelector('#ovSortRow');return !!s&&!!e&&!!r&&e.textContent.trim()==='Edit'&&s.placeholder==='Find a street'&&(s.compareDocumentPosition(r)&4)>0;})()")===true);
  t('2.544.0 home: the sort row is a full-width three-way control, selected = filled, same labels', /#ovSortRow \.ov-sortpills\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1\.5fr\) minmax\(0,\.8fr\)/.test(AB)&&/#ovSortRow \.ov-sortpill\.on\{background:var\(--ink\)/.test(AB)&&$("(function(){renderOvSortRow();return [].map.call(document.querySelectorAll('#ovSortRow .ov-sortpill'),function(b){return b.textContent;}).join('|');})()")==='Needs you|Recent decisions|A\u2013Z');
  t('2.544.0 home: Company and Settings are 70x56 tiles with 22px icons and 14px-token labels', /\.hdr-actions \.ov-logout\{height:56px;min-width:70px/.test(AB)&&/\.hdr-actions \.ov-logout svg\{display:block;width:22px;height:22px/.test(AB)&&$("(function(){return [].map.call(document.querySelectorAll('.ov-head .hb-word'),function(e){return e.textContent;}).join('|');})()")==='Company|Settings');
  t('2.544.0 home: tap targets are 48px or taller in the stylesheet (links, Answer/Call/OK, Edit, sort, header tiles)', /\.sec \.sec-act\{[^}]*height:48px;min-height:48px/.test(AB)&&/\.ny-acts \.call-btn\{height:48px;min-height:48px/.test(AB)&&/\.ov-editbtn\{[^}]*height:52px;min-height:48px/.test(AB)&&/#ovSortRow \.ov-sortpill\{height:48px;min-height:48px/.test(AB)&&/\.ov-capture \.ov-field\{[^}]*min-height:64px/.test(AB));
  t('2.544.0 home: smallest text is 14px and the tokens still step up with Settings > Text size', /#overview\{[^}]*--t-xs:14px;--t-sm:15px;--t-md:16px;--t-lg:18px;--t-xl:24px/.test(AB)&&/html\[data-ts="l"\] #overview\{--t-xs:15px/.test(AB)&&/html\[data-ts="xl"\] #overview\{--t-xs:16px/.test(AB)&&!/font-size:(?:1[0-3](?:\.5)?|[0-9])px/.test(AB));
  t('2.544.0 home: chevrons are an SVG icon (20px), not the text character', /#overview \.row-chev,#overview \.td-chev,#overview \.ov-dec::after,#overview #ovToday \.sec-act::after\{\s*content:"";display:block;flex:none;width:20px;height:20px;background:currentColor;\s*-webkit-mask:var\(--ov-chev\)/.test(AB)&&AB.indexOf("--ov-chev:url(\"data:image/svg+xml")>=0);
  t('2.544.0 home: house card count is a clay pill on the address line with a 5px clay rail', /#overview \.ov-card \.ov-hero\{display:flex;align-items:baseline[^}]*border-radius:999px;background:var\(--ov-tint\)/.test(AB)&&/#overview \.ov-card\.attn::before\{[^}]*width:5px;background:var\(--clay\)/.test(AB)&&$("(function(){_ovSort='attn';renderOvCards();var c=document.querySelector('#ovCards .ov-card.attn');return !!c&&!!c.querySelector('.ct .st')&&!!c.querySelector('.ct .ov-hero .hn')&&!!c.querySelector('.ct .ov-hero .hl')&&c.querySelector('.ct .st').parentNode.parentNode===c.querySelector('.ct .ov-hero').parentNode;})()")===true);
  t('2.544.0 home: Field Notes bar keeps both lines, uses one line-style camera and is a 64px bar', $("(function(){var el=document.querySelector('#ovCapture .ov-field');if(!el)return false;var x=el.textContent;var sv=el.querySelector('svg.cam');return x.indexOf('Add a field note')>=0&&x.indexOf('Photo, note, or a problem')>=0&&!!sv&&sv.getAttribute('viewBox')==='0 0 24 24'&&sv.getAttribute('stroke')==='currentColor'&&!sv.querySelector('text,defs,rect');})()")===true&&/\.ov-capture \.ov-field\{[^}]*min-height:64px/.test(AB)&&/\.ov-capture \.ov-field svg\.cam\{width:30px;height:30px/.test(AB));
  t('2.544.0 home: Answer, Call and OK the new dates keep their words and taps', $("String(nyActs)").indexOf('OK the new dates')>=0&&$("String(nyActs)").indexOf('>Answer</button>')>=0&&$("String(nyActs)").indexOf("'Call'")>=0&&$("String(nyActs)").indexOf('nyOkDates')>=0);
  t('2.544.0 home: Invite your people keeps its words and tap and is styled as a white panel', $("String(renderToday)").indexOf('Invite your people')>=0&&$("String(renderToday)").indexOf('openPeople()')>=0&&/#overview \.ov-people\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(AB));
  t('2.544.0 home: every new rule is scoped to #overview so crew, homeowner and sheets keep today\'s look', (function(){const raw=A.split('2.546.0 Look-and-feel PR 1')[0].split('</style>')[0].split('\n');let bad=[];raw.forEach(function(l){if(!l.trim()||/^\s/.test(l)||/^[}*\/]/.test(l))return;if(/^(#overview|html\[data-ts="(l|xl)"\] #overview|body:has\(\.overview\.show\) #devDot|@media)/.test(l))return;bad.push(l.slice(0,60));});return bad.length===0;})());
}

/* ── 2.546.0 Look-and-feel PR 1: owner scope (body.own) ── */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.546.0 owner scope: every new rule is scoped to body.own (or the data-ts steps of it), so crew, homeowner, guest and sign-in keep today\'s look', (function(){const raw=O.split('</style>')[0].split('\n');let bad=[];raw.forEach(function(l){if(!l.trim()||/^\s/.test(l)||/^[}*\/]/.test(l))return;if(/^(body\.own|html\[data-ts="(l|xl)"\] body\.own|@media)/.test(l))return;bad.push(l.slice(0,60));});return bad.length===0&&raw.length>5;})());
  t('2.546.0 owner scope: the tokens are the home tokens (paper, white panel, rule, ink, 14/15/16/18/24) and step up with Text size', /body\.own\{[^}]*--paper:#EDE8DD;--surface:#FFFFFF;[^}]*--line:#D3CAB8;[^}]*--ink-2:#4A443B;--ink-3:#5C554A;--oak-ink:#6B4F2B;[^}]*--t-xs:14px;--t-sm:15px;--t-md:16px;--t-lg:18px;--t-xl:24px/.test(OB)&&/html\[data-ts="l"\] body\.own\{--t-xs:15px/.test(OB)&&/html\[data-ts="xl"\] body\.own\{--t-xs:16px/.test(OB));
  t('2.546.0 owner scope: tokens are not on :root (the root keeps the old paper and 12px text for crew and homeowner)', /--paper:#F2EEE6;/.test(SRC.split('</style>')[0].split('body.own{')[0])&&!/:root\{[^}]*--t-xl:24px/.test(SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[0]));
  t('2.546.0 owner scope: body.own is set by the owner book and cleared by crew, homeowner and sign-out', /function setOwnScope\(on\)\{try\{document\.body\.classList\.toggle\('own',!!on\)/.test(SRC)&&/function showOverview\(\)\{setOwnScope\(true\)/.test(SRC)&&/function showSubView\(\)\{setOwnScope\(false\)/.test(SRC)&&/function showClientView\(\)\{setOwnScope\(false\)/.test(SRC)&&/function showSplash\(\)\{\s*setChrome\(true\);setOwnScope\(false\)/.test(SRC));
  t('2.546.0 owner scope: the shared buttons are 48px tall with 12px corners and a 1.5px border', /body\.own \.btn\{[^}]*min-height:48px[^}]*border-radius:12px/.test(OB)&&/body\.own \.call-btn\{[^}]*height:48px;min-height:48px[^}]*border-radius:12px;[^}]*border:1\.5px solid/.test(OB));
  t('2.546.0 owner scope: sheet titles are Source Serif 4 600 at the 24px token, one alignment', /body\.own \.sheet-head h4,body\.own \.sheet-head h3,body\.own \.sheet-head h2\{[^}]*font-family:var\(--f-serif\);font-weight:600;font-size:var\(--t-xl\);text-align:center/.test(OB)&&/body\.own #budgetScrim h4\{font-size:var\(--t-xl\)/.test(OB)&&/body\.own #calview \.title-screen\{[^}]*font-family:var\(--f-serif\);font-weight:600;font-size:var\(--t-xl\)/.test(OB));
}
/* 2.546.0 House sheet */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.546.0 house sheet: "still need you" and "Still open" are white panels with a 1px rule and 16px corners (clay is only the accent)', /body\.own #houseScrim \.pkt-strip\{[^}]*background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #houseScrim \.pkt-open\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #houseScrim \.pkt-strip\.warn::before\{[^}]*background:var\(--clay\)/.test(OB));
  t('2.546.0 house sheet: Answer, Call and OK the new dates are 48px with 12px corners (the shared call button), the title row is a 48px tap', /body\.own #houseScrim \.hs-title-btn\{min-height:48px/.test(OB)&&/body\.own \.ny-acts\{display:flex;flex-wrap:wrap;gap:10px/.test(OB)&&$("String(nyActs)").indexOf('OK the new dates')>=0);
  t('2.546.0 house sheet: the open count, Still open, Build brief and the Done button keep their words', SRC.indexOf("' still '+(n===1?'needs':'need')+' you'")>=0&&SRC.indexOf('<div class="h">Still open</div>')>=0&&SRC.indexOf('<div class="k">Build brief</div>')>=0&&/id="houseDoneBtn" onclick="closeHouse\(\)"><span>Done<\/span>/.test(SRC));
}
/* 2.546.0 Schedule and Calendar */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.546.0 schedule: the three house tabs are one joined track with 48px pills and a filled black selected pill', /body\.own #calTabs \.cal-ctrl\{display:flex;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);border:0;border-radius:12px/.test(OB)&&/body\.own #calTabs \.cal-ctrl \.chip,[^{]*\{[^}]*height:48px;min-height:48px[^}]*border:0;border-radius:10px;background:transparent/.test(OB)&&/body\.own #calTabs \.cal-ctrl \.chip\.on,[^{]*\{background:var\(--ink\);color:#fff/.test(OB)&&/<button class="chip'\+\(calSiteFilter==='all'&&!freeOn\?' on':''\)\+'" onclick="calPick\(\\'all\\'\)">All houses<\/button>/.test(SRC)&&SRC.indexOf(">Free crews</button>")>=0&&SRC.indexOf("'Pick a house'")>=0);
  t('2.546.0 schedule: the title is Schedule, serif 600 at the 24px token, centred; the way out keeps its words', /id="calHdrT">Schedule<\/div>/.test(SRC)&&/body\.own #calview \.sv-head\{justify-content:center;text-align:center/.test(OB)&&SRC.indexOf("'House'")>=0&&/id="calDoneBtn" onclick="closeCal\(\)"><span>Done<\/span>/.test(SRC));
  t('2.546.0 schedule: month arrows and Today are 48px taps with 12px corners and an SVG chevron, not the text arrows', /body\.own \.cal-nav button\{[^}]*width:48px;height:48px;min-height:48px;border-radius:12px;border:1\.5px solid var\(--ov-edge\)/.test(OB)&&/body\.own \.cal-nav button:not\(\.today\)::before\{content:"";[^}]*mask:var\(--ov-chev\)/.test(OB)&&/body\.own \.cal-nav button:first-child::before\{[^}]*var\(--own-chev-l\)/.test(OB)&&/class="today" onclick="calToday\(\)">Today<\/button>/.test(SRC));
  t('2.546.0 schedule: Needs attention rows sit in a white panel; weather alerts are a white panel with a clay accent; day cells are 48px wide on a phone', /own-panel[^`]*calConflictRow/.test(SRC.replace(/\n/g,' '))&&/body\.own \.own-panel\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #calview \.pkt-banner\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/@media \(max-width:899px\)\{ body\.own #calview \.sv-body,body\.own #calTabs\{padding-left:16px;padding-right:16px;\} body\.own \.cal-wrap\{padding-left:0;padding-right:0;\}/.test(OB)&&/body\.own \.cal-grid\{gap:2px;\}/.test(OB));
}
/* 2.546.0 Money */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.546.0 money: the title is the 24px serif token (not 27px) and the summary card is a white panel with a 16px radius', /body\.own #budgetScrim h4\{font-size:var\(--t-xl\);margin-bottom:0;\}/.test(OB)&&/body\.own #budgetScrim \.bgt-tot\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB));
  t('2.546.0 money: every stage / trade group of budget lines sits in a white panel under a 24px serif group title', /<div class="bgt-grp">\$\{esc\(g\.label\)\}<\/div><div class="own-panel">/.test(SRC)&&/body\.own #budgetScrim \.bgt-grp\{font-family:var\(--f-serif\);font-weight:600;font-size:var\(--t-xl\)/.test(OB));
  t('2.546.0 money: Stage / Trade is the joined 48px track with a filled black selected pill, same words', /body\.own \.set-ts \.seg,body\.own #costGroupSeg\{display:flex;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);border:0;border-radius:12px/.test(OB)&&/id="costGroupSeg"><button class="\$\{_costGroup==='stage'\?'on':''\}" onclick="setCostGroup\('stage'\)">Stage<\/button><button class="\$\{_costGroup==='trade'\?'on':''\}" onclick="setCostGroup\('trade'\)">Trade<\/button>/.test(SRC));
  t('2.546.0 money: Log a cost, More and Done keep their words and still call the same functions (no money logic touched)', /onclick="openCostActual\(\)">Log a cost<\/button>/.test(SRC)&&/onclick="moneyMore\(\)" aria-label="More money actions">More<\/button>/.test(SRC)&&/id="budgetDoneBtn" onclick="closeBudget\(\)"><span>Done<\/span>/.test(SRC));
}
/* 2.546.0 Settings */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  const RS=$("String(renderSettings)");
  t('2.546.0 settings: Company, This device and Account are 24px serif titles over white panels', /<h2>Company<\/h2><\/div><div class="own-panel">/.test(RS)&&/<h2>This device<\/h2><\/div><div class="own-panel">/.test(RS)&&/<h2>Account<\/h2><\/div><div class="own-panel">/.test(RS)&&/body\.own #settingsBody \.sec h2\{font-family:var\(--f-serif\);font-weight:600;font-size:var\(--t-xl\)/.test(OB));
  t('2.546.0 settings: Text size is the joined 48px track, Extra large keeps its words and gets the widest pill so it stays on one line', $("String(TEXT_SIZE_ROW)").indexOf("['xl','Extra large']")>=0&&$("String(TEXT_SIZE_ROW)").indexOf("['n','Normal']")>=0&&$("String(TEXT_SIZE_ROW)").indexOf("['l','Large']")>=0&&/body\.own \.set-ts \.seg button,[^{]*\{[^}]*flex:1 1 0;min-width:0;[^}]*height:48px;min-height:48px/.test(OB)&&/body\.own #settingsBody \.set-ts \.seg button:last-child\{flex-grow:1\.4;\}/.test(OB)&&/white-space:nowrap/.test(OB));
  t('2.546.0 settings: Done, Sign out and the row words are unchanged', /onclick="closeSettings\(\)"><span>Done<\/span>/.test(SRC)&&RS.indexOf('Sign out')>=0&&RS.indexOf('People, calendar, and invoices')>=0&&RS.indexOf("'Notifications'")>=0&&RS.indexOf("'Decisions'")>=0&&RS.indexOf('Replay the tour')>=0);
}
/* 2.546.0 Company */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  const RC=$("String(renderCompany)");
  t('2.546.0 company: the rows are one white panel with ruled 64px rows, 22px line icons and SVG chevrons, same words', /own-panel/.test(RC)&&/body\.own #companyBody \.own-panel \.set-row\{[^}]*min-height:64px/.test(OB)&&/body\.own #companyBody \.own-panel \.set-row svg\{width:22px;height:22px/.test(OB)&&['Schedule','Every house and crew on one calendar','People','Team, homeowners, and crews','Invoices','Bill homeowners & track payments','Add a house','New build, or bring an existing one in'].every(function(w){return RC.indexOf(w)>=0;}));
}
/* 2.546.0 Field Notes */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  const FN=$("String(openFieldNote)");
  t('2.546.0 field notes: the kind chips and the i button are 48px taps with 12px corners, a filled black selected chip', /body\.own #sheet \.fn-i\{width:48px;height:48px;min-width:48px;min-height:48px;[^}]*border-radius:12px/.test(OB)&&/body\.own #fieldKindChips \.chip\{height:48px;min-height:48px;[^}]*border-radius:12px/.test(OB)&&/body\.own #fieldKindChips \.chip\.on\{background:var\(--ink\)/.test(OB));
  t('2.546.0 field notes: inputs, the photo box and flag rows are white with firm rules; Cancel and Send keep their words', /body\.own #sheet \.photo-drop\{background:#fff;/.test(OB)&&/body\.own #sheet \.ti,body\.own #sheet \.sheet-select\{background:#fff;/.test(OB)&&FN.indexOf("'Field Notes'")>=0&&FN.indexOf("'Send'")>=0&&FN.indexOf("'Cancel'")>=0);
}
/* ── 2.548.0 Agency copy follow-up (word for word) ── */
{
  t('2.548.0 Add a crew: the button next to Save is Cancel (dismiss handler unchanged); the crew-detail Done stays', /dismissParent\(this\)">Cancel<\/button><button class="btn btn-primary" id="subSaveBtn" onclick="saveSub\(\)">Save<\/button>/.test(SRC)&&SRC.indexOf('dismissParent(this)">Done</button><button class="btn btn-primary" id="subSaveBtn"')<0);
  t('2.548.0 showInfo takes a footer label; Notifications says Done and I have an invite code says Cancel; default footers untouched', /function showInfo\(title,bodyHTML,own,footLabel\)/.test(SRC)&&/const label=footLabel\|\|\(\(fromH\|\|\(typeof houseNavCtx==='function'&&houseNavCtx\(\)\)\)\?'Back':\(hasGo\?'Done':'Got it'\)\);/.test(SRC)&&/A test dings this phone\.<\/p>',false,'Done'\);\}/.test(SRC)&&/onclick="joinCodeSubmit\(\)">Join<\/button>',false,'Cancel'\);/.test(SRC));
  t('2.548.0 setup wizard says People, not People & invites, and nothing else in those lines changed', SRC.indexOf('<b>People</b>')>=0&&SRC.indexOf("run it any time from People');")>=0&&SRC.indexOf('Change any of this later: People \\u2192 Run first-time setup again.')>=0&&SRC.indexOf('People &amp; invites')<0&&SRC.indexOf('from People & invites')<0&&SRC.indexOf('later: People & invites')<0);
  t('2.548.0 selection templates: Agency paragraph once under Build style, the Install spec sheets copy is gone', SRC.split('Pick a style and every sheet asks the right questions for it. Or tap Build your own to pick each question yourself, for any trade, and save it as a template with its own name.').length===2&&SRC.indexOf('The three presets shape every sheet automatically')<0&&SRC.indexOf('What SitePlumb asks per trade before install')<0&&SRC.indexOf('A custom template is active \u2014 edit it above to change its questions.')<0&&SRC.indexOf('<h2>Install spec sheets</h2>')>=0);
  t('2.548.0 Decisions chips read All / Dates / Answers / Decisions; the tab ids are unchanged', /return \['all','Date change','Answer','Decision'\];/.test(SRC)&&/'Answer':'Answers',\s*'Decision':'Decisions'/.test(SRC)&&/'Date change':'Dates'/.test(SRC));
  t('2.548.0 Add a house title is always Add a house', /if\(t\)t\.textContent='Add a house';/.test(SRC)&&SRC.indexOf("'Add house '+(n+1)")<0&&SRC.indexOf("?('Add house '+(n+1)):'Add the first house'")<0);
  t('2.548.0 People sheet: no Invite button from peoplePills; the other invite entry points remain', SRC.split('function peoplePills')[1].split('function renderPeople')[0].indexOf('>Invite</button>')<0&&SRC.indexOf('Invite a crew')>=0&&SRC.indexOf('Who is this code for?')>=0);
}

/* ── 2.547.0 Look-and-feel PR 2: the eight house pages, All houses / Edit houses / Add a house, the icon sweep ── */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.547.0 PR 2: every rule is still scoped to body.own (crew, homeowner, guest and sign-in are untouched)', (function(){const raw=O.split('</style>')[0].split('\n');let bad=[];raw.forEach(function(l){if(!l.trim()||/^\s/.test(l)||/^[}*\/]/.test(l))return;if(/^(body\.own|html\[data-ts="(l|xl)"\] body\.own|@media)/.test(l))return;bad.push(l.slice(0,60));});return bad.length===0&&/2\.547\.0 Look-and-feel PR 2/.test(O);})());
  t('2.547.0 photos: each day is a white panel with a 16px radius, the search is white with a 48px field', /body\.own #photoGroups \.day-group\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own \.searchbar\{background:#fff;border:1\.5px solid var\(--ov-edge\);border-radius:12px;min-height:48px/.test(OB)&&SRC.indexOf('placeholder="Search photos by area or note…"')>=0);
  t('2.547.0 documents: ruled white panels per trade, the filter is the joined 48px track, the audience tag is a 48px tap, words and handlers unchanged', /own-panel">'\+rs\.map\(docRow\)/.test(SRC)&&/body\.own #docFilters\{display:flex;flex-wrap:wrap;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);border-radius:12px/.test(OB)&&/body\.own #docFilters \.chip\{[^}]*height:48px;min-height:48px/.test(OB)&&/body\.own #docList \.own-panel \.row-aside\{[^}]*min-height:48px;min-width:48px/.test(OB)&&SRC.indexOf('openDocAudMenu(')>=0&&SRC.indexOf('Search documents…')>=0&&SRC.indexOf('Add document')>=0);
  t('2.547.0 crews: each trade is a white ruled panel under a 24px serif title; Call keeps its words and handler', /return head\+'<div class="own-panel">'\+rows\+'<\/div>'/.test(SRC)&&/callBtnHTML\(s\.phone,s\.name,'Call'\)/.test(SRC)&&SRC.indexOf('Add a crew')>=0&&/body\.own \.permit-search\{background:#fff;border:1\.5px solid var\(--ov-edge\);border-radius:12px;min-height:48px/.test(OB));
  t('2.547.0 items: Open / Closed is the joined 48px track, the check circle is a 48px tap, cards are white 16px panels, words unchanged', /body\.own \.seg\{display:flex;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);border:0;border-radius:12px/.test(OB)&&/body\.own \.seg button\{[^}]*height:48px;min-height:48px/.test(OB)&&/body\.own #issueList \.item > button\{[^}]*width:48px;height:48px/.test(OB)&&/body\.own \.item\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&SRC.indexOf('Mark done')>=0&&SRC.indexOf(">Closed</button>")>=0);
  t('2.547.0 items: the selected Open / Closed pill follows the filter', /#decItems \.seg button\[data-f\]'\)\.forEach\(b=>b\.classList\.toggle\('on',b\.getAttribute\('data-f'\)===issueFilter\)\)/.test(SRC));
  t('2.547.0 daily log (kept in 2.552.0): the log is white panels with firm rules, Who was here today is still the prompt', /body\.own \.lgb\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.shell \.lgb\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(SRC)&&SRC.indexOf('Who was here today')>=0);
  t('2.547.0 permits: names, the status select, remove and the timeline steps are 48px taps; the town card and each permit are white panels', /body\.own #buildPermits \.permit-row \.pn\{min-height:48px/.test(OB)&&/body\.own #buildPermits \.permit-row \.ss-trigger\{min-height:48px;height:48px/.test(OB)&&/body\.own #buildPermits \.permit-row \.rm\{[^}]*width:48px;height:48px/.test(OB)&&/body\.own \.tl\.permit-tl \.tstep\{min-height:48px/.test(OB)&&/body\.own #juris \.juris-card\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&SRC.indexOf('onclick="removePermit(${idx})"')>=0&&SRC.indexOf('Add permit')>=0);
  t('2.547.0 progress: Reorder stages, the trades calendar row, stage headers, inspection pills and the stage buttons are 48px taps with 12px corners', /body\.own \.reorder-toggle \.ro-link\{[^}]*min-height:48px;[^}]*border-radius:12px/.test(OB)&&/body\.own \.cal-door\{min-height:56px/.test(OB)&&/body\.own \.stage \.sh\{min-height:48px/.test(OB)&&/body\.own \.stage \.insp\{min-height:48px/.test(OB)&&/body\.own \.st-btn\{min-height:48px;border-radius:12px/.test(OB)&&SRC.indexOf('Reorder stages')>=0&&SRC.indexOf('Trades calendar for this house')>=0);
  t('2.547.0 selections: counters, instructions, the ledger and each selection are white panels; steps, spec chip, approval chip and remove are 48px taps', /body\.own \.sel-counts \.sc,body\.own \.sel-todo \.sc\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own \.sel-ledger\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #selList \.sel-row \.sel-rm\{[^}]*width:48px;height:48px/.test(OB)&&/body\.own \.spec-chip,body\.own \.approve-ro\{[^}]*min-height:48px/.test(OB)&&/body\.own #selList \.sel-row \.tl \.tstep\{min-height:56px/.test(OB)&&SRC.indexOf('Tap for itemized breakdown')>=0&&SRC.indexOf(' Spec ready')>=0&&SRC.indexOf(' Approved')>=0);
  t('2.547.0 all houses / edit houses / add a house: joined 48px filter track, white row cards, 48px 12px buttons, white 48px fields, same words', /body\.own #pkLogTabs\{display:flex;flex-wrap:wrap;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);border-radius:12px/.test(OB)&&/body\.own #pkLogBody \.pkt-or,body\.own #pkLogBody \.pkt-sel\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #esBody \.es-card\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #esBody \.es-acts \.btn\{height:48px;min-height:48px/.test(OB)&&/body\.own #newSiteScrim input\{background:#fff;border:1\.5px solid var\(--ov-edge\);border-radius:12px;min-height:48px/.test(OB)&&SRC.indexOf('<h4>Edit houses</h4>')>=0&&SRC.indexOf('Add a house</h4>')>=0&&SRC.indexOf("ttl.textContent=p?(p.street||p.name||'This house'):'All houses'")>=0);
  t('2.547.0 icon sweep: the line check, arrow and chevron icons exist (1.8 stroke, current colour) and replace the text glyphs on owner buttons and rows', /check:'<svg class="ic-ck"[^']*stroke="currentColor" stroke-width="1\.8"/.test(SRC)&&/arrow:'<svg class="ic-ar"[^']*stroke-width="1\.8"/.test(SRC)&&/chev:'<svg class="ic-cv"[^']*stroke-width="1\.8"/.test(SRC)&&SRC.indexOf('Suggest crews anyway ${ICON.arrow}')>=0&&SRC.indexOf('Open portal ${ICON.out}')>=0&&SRC.indexOf('How to forward emails ${ICON.arrow}')>=0&&SRC.indexOf("'Notify '+ICON.arrow")>=0&&SRC.indexOf('Notify →')<0&&SRC.indexOf('Suggest crews anyway \\u2192')<0);
  t('2.547.0 other owner sheets: the other segmented controls join the track, bare bar buttons take 12px corners, fields are 48px', /body\.own \.bgt-seg,body\.own \.seg3,body\.own \.seg-type\{display:flex;gap:3px;padding:3px;[^}]*background:var\(--ov-track\);[^}]*border-radius:12px/.test(OB)&&/body\.own \.action-bar \.b1,body\.own \.leave-bar \.b1\{min-height:48px;border-radius:12px/.test(OB)&&/body\.own \.sheet-scrim input:not\(\[type=checkbox\]\)[^{]*\{min-height:48px;\}/.test(OB));
  t('2.547.0 no new customer wording: Done and House keep their words on the house pages', /id="deskBack" onclick="backToHouse\(\)"><svg[^>]*>.*?<\/svg><span>House<\/span><\/button>/.test(SRC)&&/<button class="btn btn-secondary" onclick="closeEditSites\(\)"><span>Done<\/span>/.test(SRC)&&/<button class="btn btn-secondary" onclick="closePkLog\(\)"><span>Done<\/span>/.test(SRC));
}
/* ── 2.547.0 Style pass (Peter's 2.546.0 screenshots): visual only, no new words ── */
{
  const O=SRC.split('2.546.0 Look-and-feel PR 1: owner scope')[1]||'';
  const OB=O.split('</style>')[0].replace(/\s+/g,' ');
  t('2.547.0 style: house stage cards use line icons (no 📣 or 📅), the buttons are full width and never wrap to three lines, no leading middle dot', !/📣|📅/.test(SRC)&&/megaphone:'<svg class="ic-ln"/.test(SRC)&&/cal:'<svg class="ic-ln"/.test(SRC)&&/body\.own \.stage \.sub-actions \.st-btn\{flex:1 1 100%;display:flex;/.test(OB)&&/body\.own \.stage \.mseg:not\(:first-child\)::before\{content:none/.test(OB));
  t('2.547.0 style: Add document, Add a crew, Add permit and Add selection are all the black primary, full width, 48px, 12px corners', /class="add-sub-btn btn btn-primary" onclick="openAddDoc\(\)"/.test(SRC)&&/class="add-sub-btn btn btn-primary" onclick="openAddSub\(\)"/.test(SRC)&&/class="add-sub-btn mb-2 btn btn-primary" onclick="addPermit\(\)"/.test(SRC)&&/class="add-sub-btn btn btn-primary" onclick="openAddSel\(\)"/.test(SRC)&&/body\.own #filesDocs > \.add-sub-btn\.btn-primary[^{]*\{display:flex;[^}]*width:100%;min-height:48px;[^}]*border-radius:12px;/.test(OB));
  t('2.547.0 style: every search field is one style (plain white, 1.5px rule, 12px corners, 48px, no icon)', /body\.own \.searchbar,body\.own \.ss-search,body\.own \.sheet-scrim \.ov-search,body\.own \.permit-search\{background:#fff;border:1\.5px solid var\(--ov-edge\);border-radius:12px;min-height:48px;/.test(OB)&&/body\.own \.searchbar svg,body\.own \.ss-search svg\{display:none;\}/.test(OB));
  t('2.547.0 style: Documents visibility labels are one ink colour', /body\.own #docList \.own-panel \.row-aside,body\.own #docList \.own-panel \.row-aside\.warn\{color:var\(--ink-2\)/.test(OB));
  t('2.547.0 style: Permits has no panel inside the town panel, the inbox address wraps, Copy is the standard 48px button, the icons are line SVG', /body\.own #juris \.jc-inbox\{background:transparent;border:0;border-top:1px solid var\(--line\)/.test(OB)&&/body\.own #juris \.jc-irow code\{[^}]*white-space:normal;[^}]*overflow-wrap:anywhere/.test(OB)&&/Open portal \$\{ICON\.out\}/.test(SRC)&&/How to forward emails \$\{ICON\.arrow\}/.test(SRC));
  t('2.547.0 style: Add a crew has a gap under the Trade picker and Done and Save are the same width; the words are Cancel and Save', /body\.own #subScrim \.ss-trigger,body\.own #subScrim select\{margin:0 0 10px;\}/.test(OB)&&/body\.own #subScrim \.action-bar > \.btn\{flex:1 1 0;min-width:0;width:0;/.test(OB)&&/<div class="action-bar sheet-foot"><button class="btn btn-secondary" onclick="dismissParent\(this\)">Cancel<\/button><button class="btn btn-primary" id="subSaveBtn" onclick="saveSub\(\)">Save<\/button>/.test(SRC));
  t('2.547.0 style: the house header has a 1px #D3CAB8 edge so content never scrolls under it unseparated', /body\.own\.on-house-desk header\{background:var\(--paper\);border-bottom:1px solid var\(--line\);/.test(OB)&&/--line:#D3CAB8/.test(OB));
  t('2.547.0 style: Settings Replay the tour is a ruled row in the same white panel, and the version line shows the number only', /id="replayTourBtn" class="row row-tap" onclick="replayTour\(event\)"><div class="row-main"><div class="row-title">Replay the tour<\/div>/.test(SRC)&&/esc\(String\(PLUMB_VERSION\)\.split\(' '\)\[0\]\)/.test(SRC)&&!/'<div class="set-ver">SitePlumb '\+esc\(PLUMB_VERSION\)/.test(SRC));
  t('2.547.0 style: the Add a house flow dismisses (I’ll do this later, Cancel, Skip setup for now) are one 48px, 12px bar-button style with the same words', /class="btn btn-secondary flow-dismiss mt-2" onclick="startSkip\(\)">I\\u2019ll do this later<\/button>/.test(SRC)&&/class="btn btn-secondary flow-dismiss mt-2" onclick="closeStart\(\)">Cancel<\/button>/.test(SRC)&&/class="btn btn-secondary flow-dismiss mt-2" onclick="finishSetup\(true\)">Skip setup for now<\/button>/.test(SRC)&&/body\.own \.flow-dismiss\{display:flex;[^}]*width:100%;min-height:48px;[^}]*border-radius:12px/.test(OB));
  t('2.547.0 style: People is the joined black track, section titles are ink serif, Invite is a standard button, the portal-calendar rows are live white rows (not faded)', /body\.own #peopleScrim \.ppl-dirs \.ov-sortpill\.on\{background:var\(--ink\);color:#fff;\}/.test(OB)&&/body\.own #peopleScrim \.ppl-nav \.ppl-dirs\.ov-sortpills\{display:flex;flex-wrap:nowrap;[^}]*background:var\(--ov-track\)/.test(OB)&&/body\.own #peopleScrim \.sec h2\{font-family:var\(--f-serif\)/.test(OB)&&/body\.own \.day-row\.avr\{opacity:1;cursor:pointer;/.test(OB)&&/body\.own #peopleScrim \.ppl-invite\{[^}]*border:1\.5px solid var\(--ov-edge\)/.test(OB));
  t('2.547.0 style: Decisions filter (four pills) is one joined track on one row; All houses keeps its wrapped track', /body\.own #pkLogTabs \.ov-sortpill:first-child:nth-last-child\(-n\+4\)[^{]*\{flex:1 1 0;min-width:0;/.test(OB));
  t('2.547.0 style: the setup wizard “Someone else should answer these?” button is 48px minimum with room', /body\.own #setupScrim \.add-sub-btn\{min-height:48px;height:auto;padding:12px 16px;/.test(OB)&&/Someone else should answer these\? Invite &amp; hand o/.test(SRC));
  t('2.547.0 style: Find a house has the serif 24px title, a white ruled list and a Done bar; Privacy & legal rows are one white panel; words unchanged', /id="ssScrim"[\s\S]{0,1400}class="leave-bar ss-foot"><button type="button" class="btn btn-secondary" onclick="closeSearchSelect\(\)"><span>Done<\/span>/.test(SRC)&&/body\.own #ssScrim \.ss-sheet h4\{font-family:var\(--f-serif\);font-weight:600;font-size:var\(--t-xl\)/.test(OB)&&/el\.innerHTML='<div class="own-panel">'\+rows\+'<\/div>';/.test(SRC)&&/title:'Find a house'/.test(SRC));
  t('2.547.0 style: Selection templates Build style cards are white panels with a black outline on the chosen one', /body\.own #peopleScrim \.setup-card,body\.own #setupScrim \.setup-card\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(OB)&&/body\.own #peopleScrim \.setup-card\.on,body\.own #setupScrim \.setup-card\.on\{background:#fff;border:2px solid var\(--ink\)/.test(OB));
  t('2.547.0 style: Idle & Plan ahead no longer scrolls inside the sheet; rows are one white panel; Plan ahead cards are solid white panels', /body\.own \.idle-scroll\{max-height:none;overflow:visible;/.test(OB)&&/h\+=idle\.length\?'<div class="own-panel">'\+idle\.map/.test(SRC)&&/body\.own \.cal-sugg\{display:block;[^}]*border:1px solid var\(--line\);background:#fff;border-radius:16px/.test(OB));
  t('2.547.0 style: the Invoice alerts chevron is the standard 20px line chevron', /<div class="d">\$\{esc\(billersSummaryLine\(\)\)\}<\/div><\/div><span class="td-chev">›<\/span>/.test(SRC)&&/body\.own \.row-chev,body\.own \.td-chev,body\.own \.bgt-chev\{/.test(O));
  t('2.547.0 style: Report a problem uses line icons, not 🐛 or 💡, and the selected chip is the filled black pill', !/🐛|💡/.test(SRC.replace(/\(the 🐛 pattern[^)]*\)/,''))&&/bug:'<svg class="ic-ln"/.test(SRC)&&/bulb:'<svg class="ic-ln"/.test(SRC)&&/id="fbt-bug" class="on" onclick="setFbType\('bug'\)"><svg class="ic-ln"/.test(SRC)&&/body\.own \.bgt-seg button\.on,body\.own \.seg3 button\.on,body\.own \.seg-type button\.on\{background:var\(--ink\);color:#fff/.test(OB));
  t('2.547.0 style: Got it stays the default info footer (2.548.0 changed only the Agency items: Cancel, People, Add a house, Invite button)', /<span>Got it<\/span><\/button><\/div><\/div>/.test(SRC)&&/const label=footLabel\|\|\(\(fromH\|\|\(typeof houseNavCtx==='function'&&houseNavCtx\(\)\)\)\?'Back':\(hasGo\?'Done':'Got it'\)\)/.test(SRC));
  t('2.547.0 style: the floating gear and the Settings dev rows are untouched (no rule hangs off #devDot, the dev rows keep their words and gates)', !/#devDot/.test(O)&&/if\(walkAllowed\(\)\)\{\s*rows\+=SET_LIST_ROW\('Walkthrough studio','Play one beat\. Check the orb and the card\.'/.test(SRC)&&/rows\+=SET_LIST_ROW\('Classic walkthrough','The older house tour, saved'/.test(SRC)&&/if\(devAllowed\(\)\)rows\+=SET_LIST_ROW\('Workbench','Storage, sync & diagnostics'/.test(SRC));
}
/* 2.547.0 stretch: the crew and homeowner shells (body.shell, never body.own) */
{
  const SH=(SRC.split('<style id="shellScope">')[1]||'').split('</style>')[0];
  t('2.547.0 shell scope: every rule hangs off body.shell (so the owner book, guest packet and sign-in are untouched)', (function(){const raw=SH.split('\n');let bad=[];raw.forEach(function(l){if(!l.trim()||/^\s/.test(l)||/^[}*\/]/.test(l))return;if(/^(body\.shell|html\[data-ts="(l|xl)"\] body\.shell|@media)/.test(l))return;bad.push(l.slice(0,60));});return bad.length===0&&raw.length>20;})());
  t('2.547.0 shell scope: the shell tokens are the Refined Paper tokens and step up with Text size', /body\.shell\{[^}]*--paper:#EDE8DD;--surface:#FFFFFF;[^}]*--line:#D3CAB8;[^}]*--t-xs:14px;--t-sm:15px;--t-md:16px;--t-lg:18px;--t-xl:24px/.test(SH.replace(/\s+/g,' '))&&/html\[data-ts="xl"\] body\.shell\{--t-xs:16px/.test(SH));
  t('2.547.0 shell scope: body.shell is set by the crew and homeowner pages and cleared by the owner book and sign-out', /function setShellScope\(on\)\{try\{document\.body\.classList\.toggle\('shell',!!on\)/.test(SRC)&&/function showSubView\(\)\{setOwnScope\(false\);setShellScope\(true\)/.test(SRC)&&/function showClientView\(\)\{setOwnScope\(false\);setShellScope\(true\)/.test(SRC)&&/setChrome\(true\);setOwnScope\(false\);setShellScope\(false\)/.test(SRC)&&/if\(on\)document\.body\.classList\.remove\('shell'\)/.test(SRC));
  t('2.547.0 shell scope: shell buttons are 48px with 12px corners, the homeowner and crew panels are white with a 16px radius, taps are 48px', /body\.shell \.btn\{min-height:48px;border-radius:12px/.test(SH)&&/body\.shell #clBody \.pkt-strip,body\.shell #svBody \.pkt-strip\{[^}]*background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(SH)&&/body\.shell #clBody \.cl-submit,body\.shell #clBody \.cl-sign\{min-height:48px/.test(SH)&&/body\.shell \.sv-back\{[^}]*min-height:48px/.test(SH));
}
/* ── 2.549.0 Look-and-feel PR 3: sign-in, Welcome fork, Example intro, guest packet. Their own scope, never body.own or body.shell ── */
{
  const E=(SRC.match(/<style id="entryScope">([\s\S]*?)<\/style>/)||[])[1]||'';
  const PHT=fs.readFileSync(path.join(__dirname,'p.html'),'utf8');
  t('2.549.0 entry scope: sign-in, Welcome fork and Example intro live in their own style block (#login tokens), never body.own or body.shell', E.length>1000&&/#login\{[^}]*--paper:#EDE8DD[^}]*--oak-ink:#6B4F2B[^}]*--t-xl:24px/.test(E)&&!/body\.own|body\.shell/.test(E.replace(/\/\*[\s\S]*?\*\//g,'')));
  t('2.549.0 sign-in: the splash is paper (#EDE8DD), not the old night; the iOS bar colour follows', /#login\{[^}]*background:#EDE8DD/.test(E)&&/body\.chrome-dark\{background:#EDE8DD;\}/.test(E)&&/dark\?'#EDE8DD':'#F2EEE6'/.test(SRC));
  t('2.549.0 sign-in: the login element never takes the owner or shell scope class', /<div class="login" id="login">/.test(SRC)&&!/body\.(own|shell) #login/.test(SRC));
  t('2.549.0 sign-in: wordmark stays Fraunces, house drawing stays (recoloured to ink, strokes untouched)', /\.login \.wm \.n\{font-family:'Fraunces'/.test(SRC)&&/#login \.house\{stroke:#1B1916;\}/.test(E)&&/<svg class="house" viewBox="0 0 300 250"/.test(SRC));
  t('2.549.0 sign-in: fields, the black Sign in, the link buttons and the example door are 48px with 12px corners', /#login \.la-fld input[^{]*\{[^}]*min-height:48px[^}]*border-radius:12px/.test(E)&&/#login \.login-enter\{[^}]*min-height:48px[^}]*border-radius:12px[^}]*background:var\(--ink\)/.test(E)&&/#login \.la-link\{[^}]*min-height:48px/.test(E)&&/#login \.login-explore\{[^}]*min-height:48px[^}]*border-radius:12px/.test(E)&&/#login \.login-install\{[^}]*min-height:48px[^}]*border-radius:12px/.test(E));
  t('2.549.0 sign-in: Demo / Live and the role pills are the joined black-fill track at 48px', /#login \.mode-seg button\{[^}]*min-height:48px/.test(E)&&/#login \.mode-seg button\.on\{background:var\(--ink\)/.test(E)&&/#login \.role-seg button\{[^}]*min-height:48px/.test(E)&&/#login \.role-seg button\.on\{background:var\(--ink\)/.test(E));
  t('2.549.0 sign-in: the title is 24px serif 600 (Source Serif 4)', /#login \.login-controls \.lh\{[^}]*font-size:var\(--t-xl\)[^}]*font-weight:600/.test(E));
  t('2.549.0 sign-in: no word changed (example door, Zoom line, links, terms, skip, install)', ['Just looking? Open the example build','New to SitePlumb? Get a free Zoom setup.','Create account','Forgot password','I have an invite code','Continue without an account (this device only)','Add App to Home Screen','>Enter<','true to the build','Homeowners and crews join from the text their builder sends.'].every(x=>SRC.indexOf(x)>=0));
  t('2.549.0 sign-in: the auth handlers are untouched (ids and onclicks)', /onclick="doLogin\(\)"/.test(SRC)&&/onclick="liveAuthSubmit\(\)"/.test(SRC)&&/onclick="setMode\('real'\)"/.test(SRC)&&/onclick="setRole\('builder'\)"/.test(SRC)&&/onclick="enterDemoGuided\(true\)"/.test(SRC));
  t('2.549.0 Welcome fork: the teardown checkbox row is a 48px tap and the section title is 24px serif; the doors, buttons and setup cards keep their PR 2 look', /#startScrim \.imp-check\{[^}]*min-height:48px/.test(E)&&/#startScrim \.sec h2,#setupScrim \.sec h2\{[^}]*font-weight:600[^}]*font-size:var\(--t-xl\)/.test(E)&&/body\.own #startScrim \.start-door\{/.test(SRC)&&/body\.own #setupScrim \.setup-card/.test(SRC));
  t('2.549.0 Welcome fork: words unchanged (title, doors, later, setup People)', ['Welcome to SitePlumb','A house I am already building','A new build starting soon','I run several houses','I\\u2019ll do this later','Skip setup for now','<b>People</b>'].every(x=>SRC.indexOf(x)>=0)&&/function startPath\(kind\)\{\s*startDone\(\);closeStart\(\);/.test(SRC));
  t('2.549.0 Example intro and exit fork: 48px buttons stacked full width, words and handlers unchanged', /#demoIntroScrim \.btn-primary,#exitDemoScrim \.btn-primary\{[^}]*min-height:48px/.test(E)&&/#exitDemoScrim \.btn-quiet\{[^}]*min-height:48px/.test(E)&&['Welcome to the example build','Four live houses, real numbers, nothing you can break.','Show me around · 2 min','Recommended','I’ll explore on my own','Done looking around?','Set up my own builds','Back to the website','Keep exploring'].every(x=>SRC.indexOf(x)>=0)&&/onclick="demoIntroTour\(\)"/.test(SRC)&&/onclick="exitDemoToApp\(\)"/.test(SRC)&&/onclick="exitDemoStay\(\)"/.test(SRC));
  t('2.549.0 guest packet: Refined Paper tokens (paper #EDE8DD, white panels, #D3CAB8 rules, #6B4F2B links, 14/15/16/18/24)', /--paper:#EDE8DD; --surface:#FFFFFF/.test(PHT)&&/--line:#D3CAB8/.test(PHT)&&/--oak-ink:#6B4F2B/.test(PHT)&&/--t-xs:14px; --t-sm:15px; --t-md:16px; --t-lg:18px; --t-xl:24px/.test(PHT)&&/name="theme-color" content="#EDE8DD"/.test(PHT));
  t('2.549.0 guest packet: 48px buttons with 12px corners, rows in a white panel, 24px serif section titles, 48px footer links', /--r-btn:12px/.test(PHT)&&/\.btn\{[^}]*min-height:var\(--tap\)[^}]*border-radius:var\(--r-btn\)/.test(PHT)&&/\.panel\{background:#fff;border:1px solid var\(--line\);border-radius:var\(--r\)/.test(PHT)&&/\.sec h2\{font-size:var\(--t-xl\);\}/.test(PHT)&&/\.foot a\{[^}]*padding:14px 4px/.test(PHT)&&/function gpPanels\(root\)/.test(PHT)&&/body\.innerHTML=h;\s*gpPanels\(body\);/.test(PHT));
  t('2.549.0 guest packet: month arrows are line SVG (1.8 stroke), no text chevron glyphs', /\.cal-nav button svg\{[^}]*stroke-width:1\.8/.test(PHT)&&!/\\u2039|\\u203a|‹|›/.test(PHT)&&/aria-label="Previous month"><svg/.test(PHT)&&/aria-label="Next month"><svg/.test(PHT));
  t('2.549.0 guest packet: every word kept (hero, Getting in, This house, On site, Questions, offline, builders line)', ['These dates work','Suggest different dates','Getting in','This house','Install specs','Documents on file','On site','Questions','Ask a question','Preferences','Offline copy · saved on this phone','Builders: see how SitePlumb works','Terms','Remember my choice'].every(x=>PHT.indexOf(x)>=0)&&/function gpConfirm|window\.gpConfirm=function/.test(PHT)&&/function accessHTML\(g\)/.test(PHT));
}
/* ── 2.550.0 Install gate and guest preview: own scopes (gateScope, guestScope), never body.own or body.shell ── */
{
  const G=(SRC.match(/<style id="gateScope">([\s\S]*?)<\/style>/)||[])[1]||'';
  const P=(SRC.match(/<style id="guestScope">([\s\S]*?)<\/style>/)||[])[1]||'';
  const nc=x=>x.replace(/\/\*[\s\S]*?\*\//g,'');
  t('2.550.0 install gate: its own style block on Refined Paper tokens, never body.own, body.shell or #login', G.length>1000&&/#installGate\{[^}]*--paper:#EDE8DD[^}]*--oak-ink:#6B4F2B[^}]*--t-xl:24px/.test(G)&&!/body\.own|body\.shell|#login/.test(nc(G)));
  t('2.550.0 install gate: paper ground with ink type, not the night screen', /#installGate\{[^}]*background:#EDE8DD;color:var\(--ink\)/.test(G)&&/\.install-gate\{[^}]*background:var\(--night\)/.test(SRC.replace(G,'')));
  t('2.550.0 install gate: the wordmark stays Fraunces, recoloured to ink', /#installGate \.wm\{[^}]*font-family:var\(--f-mark[^}]*color:var\(--ink\)/.test(G)&&/<div class="wm jc-c"><span class="dot"><\/span>SitePlumb<\/div>/.test(SRC));
  t('2.550.0 install gate: steps are one white panel with 64px ruled rows; numbers are black discs', /#installGate \.ig-steps\{[^}]*background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(G)&&/#installGate \.ig-step\{[^}]*min-height:64px/.test(G)&&/#installGate \.ig-step>b:first-child\{[^}]*background:var\(--ink\)/.test(G));
  t('2.550.0 install gate: Install SitePlumb, Copy link for Safari and Continue in browser are 48px with 12px corners', /#installGate \.ig-install\{[^}]*min-height:48px[^}]*background:var\(--ink\)[^}]*border-radius:12px/.test(G)&&/#installGate \.ig-skip\{[^}]*min-height:48px[^}]*border-radius:12px[^}]*color:var\(--oak-ink\)/.test(G));
  t('2.550.0 install gate: every variant and word is kept, handlers and ids untouched', ['id="igIos"','id="igStepShare"','id="igStepDots"','id="igAndroidBtn"','id="igGeneric"','id="igInApp"','Install SitePlumb','Copy link for Safari','Continue in browser this time','Add to Home Screen','Tap the ','button in the toolbar','by the address bar, then','Open your browser menu and choose','This in-app browser can’t install apps.','Paste it into Safari (or Chrome) to install SitePlumb.','Can’t find Share? It may be behind the ⋯ button'].every(x=>SRC.indexOf(x)>=0)&&/onclick="igInstall\(\)"/.test(SRC)&&/onclick="openInSafari\(\)"/.test(SRC)&&/onclick="igBrowser\(\)"/.test(SRC));
  t('2.550.0 install gate: when it shows is unchanged (still phone, browser tab only, never in the demo or over a credential)', /if\(!isCoarseMobile\(\)\|\|isStandalonePWA\(\)\)return false;/.test(SRC)&&/if\(_DEMO_ON_ARRIVAL\|\|_DEMO_RESUME\|\|_PACKET_ON_ARRIVAL\)return false;/.test(SRC)&&/function igInstall\(\)\{try\{if\(deferredPrompt\)\{deferredPrompt\.prompt\(\);\}\}catch\(e\)\{\}\}/.test(SRC));
  t('2.550.0 guest preview: its own style block on the p.html tokens, never body.own, body.shell or #login', P.length>2000&&/#guestScrim\{[^}]*--paper:#EDE8DD[^}]*--surface:#FFFFFF[^}]*--line:#D3CAB8[^}]*--oak-ink:#6B4F2B[^}]*--t-xl:24px/.test(P)&&!/body\.own|body\.shell|#login/.test(nc(P)));
  t('2.550.0 guest preview: 24px serif titles, white panel per section, 64px ruled rows', /#guestScrim \.sec h2\{[^}]*font-size:var\(--t-xl\)[^}]*font-weight:600/.test(P)&&/#guestScrim \.panel\{background:#fff;border:1px solid var\(--line\);border-radius:16px/.test(P)&&/#guestScrim \.row\{[^}]*min-height:64px/.test(P)&&/#guestScrim \.hero-n\{[^}]*font-size:var\(--t-hero\)/.test(P)&&/--t-hero:24px/.test(P));
  t('2.550.0 guest preview: buttons are 48px with 12px corners, black primary, white outlined secondary', /#guestScrim \.btn\{[^}]*min-height:48px[^}]*border-radius:12px/.test(P)&&/#guestScrim \.btn-primary\{background:var\(--ink\)/.test(P)&&/#guestScrim \.btn-secondary\{background:#fff[^}]*border-color:var\(--ov-edge\)/.test(P));
  t('2.550.0 guest preview: the preview, updated and confirmed strips are white panels with a colour bar', /#guestScrim \.gp-preview,#guestScrim \.gp-updated,#guestScrim div\.ok\{[^}]*background:#fff[^}]*border-radius:16px/.test(P)&&/::before\{content:"";position:absolute;left:0;top:0;bottom:0;width:5px/.test(P)&&!/background:var\(--bark\)/.test(nc(P)));
  t('2.550.0 guest preview: month arrows are 48px line SVG (1.8 stroke), day cells and footer links are 48px taps', /#guestScrim \.gp-cal-nav button\{[^}]*width:48px[^}]*height:48px[^}]*border-radius:12px/.test(P)&&/#guestScrim \.gp-cal-nav button svg\{[^}]*stroke-width:1\.8/.test(P)&&/#guestScrim \.gp-d\{[^}]*min-height:48px/.test(P)&&/#guestScrim \.gp-foot a\{[^}]*padding:14px 4px/.test(P)&&/aria-label="Previous month">'\+ICON\.chevL/.test(SRC)&&!/‹|›/.test(SRC.slice(SRC.indexOf('function _rangeCalHTML'),SRC.indexOf('function _gpChgHTML'))));
  t('2.550.0 guest preview: rows are wrapped in panels after paint, presentation only; load, confirm and send are untouched', /body\.innerHTML=h;\s*_gpPanels\(body\);/.test(SRC)&&/function _gpPanels\(root\)\{/.test(SRC)&&/onclick="gpConfirm\(\)"/.test(SRC)&&/onclick="gpApproveSend\(\)"/.test(SRC)&&/onclick="closeGuestPreview\(\)"/.test(SRC)&&/db\.collection\('packets'\)\.doc\(String\(token\)\)\.get\(\)/.test(SRC));
  t('2.550.0 guest preview: every packet word kept (preview strips, sections, buttons, footer)', ['Preview \\u2014 this is the one-page packet your crew receives by text. Nothing was sent.','Review before it sends \\u2014 this is exactly what ','Getting in','This house','Install specs','Documents on file','On site','Questions','Ask a question','Preferences','Text this link','These dates work','Suggest different dates','Add to my calendar','Use these dates','Sent with SitePlumb','Builders: see how SitePlumb works'].every(x=>SRC.indexOf(x)>=0));
  asBuilder();
  $("window.__packetFixture={v:1,t:Date.now(),expires:Date.now()+9e8,site:'1 Polish Ln',builder:'B',sub:'S',tradeLabel:'Plumbing',start:Date.now(),end:Date.now()+864e5,signed:true,specs:[],docs:['a.pdf'],q:[],ctx:{access:{parking:'Driveway'},openItems:['x']}}");
  $("openGuestPreview(window.__packetFixture)");
  t('2.550.0 guest preview: in the app, every row sits in a white panel and the words are the same', (function(){const rs=[].slice.call(D.querySelectorAll('#gpBody .row'));return rs.length>0&&rs.every(r=>r.parentNode&&r.parentNode.className==='panel')&&/1 Polish Ln/.test(el('gpBody').textContent)&&/Driveway/.test(el('gpBody').textContent);})());
  $("closeGuestPreview()");
}
/* ── 2.551.0 Install packet and missed sheets: owner scope only, same words, same handlers ── */
{
  const nc=x=>x.replace(/\/\*[\s\S]*?\*\//g,'');
  const CSS=nc(SRC);
  const has=re=>re.test(CSS);
  t('2.551.0 packet: section titles are 24px serif ink on the owner book, hung off .pkt-body so other info sheets do not move', has(/body\.own #infoScrim \.pkt-body \.sec h2\{[^}]*font-family:var\(--f-serif\)[^}]*font-weight:600[^}]*font-size:var\(--t-xl\)/));
  t('2.551.0 packet: the header and every run of rows are white panels with 16px corners (own-panel)', /pkt-panel/.test(SRC)&&has(/body\.own \.own-panel\{background:#fff;border:1px solid var\(--line\);border-radius:16px/)&&has(/body\.own #infoScrim \.pkt-top\{[^}]*padding:/));
  t('2.551.0 packet: Add / In packet are 48px buttons with 12px corners', has(/body\.own #infoScrim \.pkt-panel \.row-aside\[onclick\]\{[^}]*min-height:48px[^}]*border-radius:12px/)&&has(/body\.own #infoScrim \.pkt-panel \.row-aside\[onclick\]\{[^}]*min-width:48px/));
  t('2.551.0 packet: More is 48px wide enough for a tap and shares the 12px corners', has(/body\.own #infoScrim \.pkt-body \.money-actions \.btn-secondary\{[^}]*min-width:96px/));
  t('2.551.0 packet: the row chevron is the SVG icon, not the text character', $("String(packetHTML)").indexOf('\\u203a')<0&&$("String(packetHTML)").indexOf('class=\\"row-chev\\" aria-hidden')<0&&/<span class="row-chev" aria-hidden="true"><\/span>/.test(SRC.split('function packetHTML')[1].split('function openPacket')[0]));
  t('2.551.0 packet: notes and banners are white panels with a colour bar; the Got it bar is the shared paper bar with a rule', has(/body\.own #infoScrim \.pkt-body \.pkt-banner\{[^}]*background:#fff;border:1px solid var\(--line\);border-radius:16px/)&&has(/body\.own \.leave-bar,body\.own \.action-bar\{background:var\(--paper\);border-top:1px solid var\(--line\)/)&&/<div class="leave-bar sheet-foot" id="infoFoot"><button class="btn btn-secondary" onclick="closeInfo\(\)"><span>Got it<\/span>/.test(SRC));
  t('2.551.0 packet: every word and handler is kept', ['Text this link','More packet actions','Opens a text with the link. You press Send.','an answer','For the truck','Available \\u2014 not in this packet','Untagged site files stay here until you add them. They do not go to the crew.','Sign-off','In packet','\'Add\'','toggleDocInPacket','packetMore()','pktTextLink(','sendGuestPacket(','pktFillSpec('].every(x=>$("String(packetHTML)").indexOf(x)>=0)&&SRC.indexOf('Install packet \\u2014 ')>=0);
  asBuilder();
  $("document.body.classList.add('own')");
  $("(function(){const p=state.projects.find(x=>x.id==='p2');const sb=(p.subs||[]).find(s=>s.specialty==='plumb');openPacket(sb.id);})()");
  t('2.551.0 packet: on the owner book every row sits in a white panel, the header is a panel, no text chevron anywhere', (function(){const b=el('infoBody');const rows=[].slice.call(b.querySelectorAll('.row'));return !!b.querySelector('.pkt-body')&&rows.length>0&&rows.every(r=>/own-panel/.test(r.parentNode.className))&&!!b.querySelector('.pkt-top .pk-site')&&!/[›‹]/.test(b.textContent);})());
  t('2.551.0 packet: Add and In packet are in the page with their handlers, Text this link and More are still the two buttons', (function(){const b=el('infoBody');const as=[].slice.call(b.querySelectorAll('.row-aside[onclick]'));return as.length>0&&as.every(a=>/toggleDocInPacket/.test(a.getAttribute('onclick')))&&/Text this link/.test(b.textContent)&&!!b.querySelector('button[aria-label="More packet actions"]');})());
  t('2.551.0 packet: the sheet still ends in one Got it button on the leave bar', (function(){const f=el('infoFoot');const bs=f.querySelectorAll('button');return /leave-bar/.test(f.className)&&bs.length===1&&/Got it|Done|House/.test(bs[0].textContent);})());
  $("closeInfo()");
  $("document.body.classList.remove('own')");
  $("(function(){const p=state.projects.find(x=>x.id==='p2');const sb=(p.subs||[]).find(s=>s.specialty==='plumb');openPacket(sb.id);})()");
  t('2.551.0 packet: outside the owner book (crew, homeowner) the packet markup is not wrapped or regrouped', !el('infoBody').querySelector('.pkt-body,.pkt-panel'));
  $("closeInfo()");
  $("document.body.classList.add('own')");
  t('2.551.0 sweep: the cost report and the upgrades ledger are white panels, ink and 14px minimum', has(/body\.own #ledgerBody,body\.own #jcBody\{background:#fff;border:1px solid var\(--line\);border-radius:16px/)&&has(/body\.own #jcBody \.jc-name b\{font-size:var\(--t-lg\)/)&&has(/body\.own #ledgerBody \.ld-sec\{font-family:var\(--f-serif\)/));
  t('2.551.0 sweep: cream boxes (invite code, forwarding address, inspection and sign-off cards, crew detail) are white panels', has(/body\.own #infoBody \.code-box,body\.own #infoBody \.bg-surface-2,body\.own \.ii-doc,body\.own \.so-sig,body\.own \.jc-inbox,body\.own #infoBody \.copy-chip\{background:#fff;border:1px solid var\(--line\)/)&&has(/body\.own \.sd-card\{background:#fff;border-radius:16px/)&&has(/body\.own \.sd-row\{padding:14px 16px;min-height:48px/));
  t('2.551.0 sweep: small taps reach 48px (day Text this link, crew phone link, daily-log pins, plan-next plus, Edit entry photo and more chips)', has(/body\.own #dayBody \.btn-quiet\{[^}]*min-height:48px/)&&has(/body\.own \.sd-v a\{[^}]*min-height:48px/)&&has(/body\.own #pktLogScrim \.pkt-pin\{width:48px;height:48px;border-radius:12px/)&&has(/body\.own #schedScrim \.subrow \.rm\{min-width:48px;min-height:48px/)&&has(/body\.own #recScrim \.chip\.more\{min-width:48px/)&&has(/body\.own \.rec-photo:not\(\.has-img\)\{(?=[^}]*min-height:48px)(?=[^}]*border-radius:12px)/));
  t('2.551.0 sweep: the template pager and Back to Categories use the line chevron, not ← text', /ICON\.chevL\+' '\+esc\(_prev\)/.test(SRC)&&/ICON\.chevL\+' Back to Categories<\/button>/.test(SRC)&&SRC.indexOf('>← Back to Categories')<0&&SRC.indexOf('>← \'+esc(_prev)')<0);
  t('2.551.0 sweep: the day sheet rows sit in one white panel on the owner book and are left alone elsewhere', /el\.innerHTML=ownRowPanels\(h\);\}/.test(SRC)&&/function ownRowPanels\(h\)\{[\s\S]*?classList\.contains\('own'\)\)return h;/.test(SRC));
  t('2.551.0 sweep: every new rule is scoped to body.own (crew, homeowner, guest and sign-in are untouched)', (function(){const seg=SRC.split('/* 2.551.0 Install packet')[1].split('/* Report a problem')[0].replace(/\/\*[\s\S]*?\*\//g,'');return seg.split('\n').filter(l=>/^[a-z.#]/.test(l)&&l.indexOf('{')>0).every(l=>/^body\.own /.test(l));})());
  t('2.551.0 sweep: no copy was rewritten (a spot check of words the sweep passed over)', ['Cost report','Upgrades & credits','Text this link','Back to Categories','Add a photo','Edit entry','Remove from this house','Open packet'].every(w=>SRC.indexOf(w)>=0||SRC.indexOf(w.replace('&','&amp;'))>=0));
  $("document.body.classList.remove('own')");
}
/* ── 2.545.0 Home needs-you counts: ONE list feeds the All houses hero, the Needs you panel and All N, and the per-house pills/rows ── */
{
  asBuilder();
  $("_ovSort='attn'");
  const N=JSON.parse($(`JSON.stringify((function(){
    var live=liveProjects();var by=_nyByHouse(live);var pills=live.map(function(p){return nyForHouse(p).length;});
    var sum=0;pills.forEach(function(x){sum+=x;});
    var pv=allNyPreview();var needs=needsYouItems(live);var book=nyBook(live);
    renderToday();renderOvCards();
    var bar=document.querySelector('#ovCards .ov-card.allh .nm').textContent;
    var allBtn=document.querySelector('#ovToday .sec-act');var allTxt=(allBtn&&/^All \\d+$/.test(allBtn.textContent))?allBtn.textContent:'';
    var cards=[].map.call(document.querySelectorAll('#ovCards .ov-card:not(.allh)'),function(c){
      var h=c.querySelector('.ov-hero .hn');var pill=h?parseInt(h.textContent,10)||0:0;
      var rows=c.querySelectorAll('.ov-decs .ov-dec:not(.more)').length;var mo=c.querySelector('.ov-decs .ov-dec.more');
      var m=mo?(/^(\\d+) more needs? you$/.exec(mo.textContent)||[0,-1])[1]:0;
      return {pill:pill,rows:rows,more:Number(m),moreTxt:mo?mo.textContent:'',st:c.querySelector('.st').textContent};});
    return {sum:sum,cross:by.cross.length,heroN:pv.n,heroLine:pv.line,bar:bar,needs:needs.length,book:book.length,allTxt:allTxt,cards:cards,
      urgentFree:book.filter(function(x){return (x.pri||0)<=1;}).length};
  })())`));
  t('2.545.0 counts: the hero count, the Needs you list, All N and the sum of the house pills plus the cross-house items are one number',N.heroN===N.needs&&N.needs===N.book&&N.book===N.sum+N.cross&&(N.allTxt===''||N.allTxt==='All '+N.needs),JSON.stringify([N.heroN,N.needs,N.book,N.sum,N.cross,N.allTxt]));
  t('2.545.0 counts: the hero line reads N need you now for the whole list (never Nothing urgent while Needs you has items)',N.bar===N.needs+(N.needs===1?' needs you now':' need you now')&&N.bar.indexOf('Nothing urgent')<0,N.bar);
  t('2.545.0 counts: every house card shows its pill number as rows, or two rows plus an overflow row that adds up',N.cards.length>0&&N.cards.every(function(c){return c.pill===c.rows+c.more;}),JSON.stringify(N.cards.filter(function(c){return c.pill!==c.rows+c.more;})));
  t('2.545.0 counts: a house with more than two items lists two rows and the overflow text',N.cards.some(function(c){return c.pill>2&&c.rows===2&&c.more===c.pill-2&&c.moreTxt===(c.pill-2===1?'1 more needs you':(c.pill-2)+' more need you');}),JSON.stringify(N.cards.map(function(c){return [c.pill,c.rows,c.more];})));
  t('2.545.0 counts: the overflow row opens the house with the same tap as the card',$("(function(){_ovSort='attn';renderOvCards();var m=document.querySelector('#ovCards .ov-dec.more');return !!m&&/nyOpenHouse\\(/.test(m.getAttribute('onclick')||'');})()")===true);
  t('2.545.0 counts: the On deck rows are no longer cut to three book-wide (the cause of All N and the pills disagreeing)',$("(function(){var live=liveProjects();var a=_nyIssues(live).filter(function(x){return x.kind==='On deck, not booked';}).length;var b=0;live.forEach(function(p){b+=_nyIssues([p]).filter(function(x){return x.kind==='On deck, not booked';}).length;});return a===b&&a===_nyOnDeck(live).length;})()")===true&&$("String(_nyIssues)").indexOf('.slice(0,3)')<0);
  t('2.545.0 counts: the hero, the Needs you panel, the inbox and the pills all read nyBook / nyForHouse (no urgent-only filter in the hero)',$("String(allNyPreview)").indexOf('nyBook(')>=0&&$("String(allNyPreview)").indexOf('<=1')<0&&$("String(needsYouItems)").indexOf('nyBook(')>=0&&$("String(inbRaw)").indexOf('nyBook(')>=0&&$("String(_nyByHouse)").indexOf('_nySplit(')>=0);
  /* a house that has only On deck rows (Peter's real-account pattern): the hero must not say Nothing urgent */
  const F=JSON.parse($(`JSON.stringify((function(){
    var keepL=liveProjects,keepB=bookingConflicts;
    try{
      bookingConflicts=function(){return [];};
      var live=keepL();var m=live.find(function(p){return /92 Maple/.test(p.street||'');});
      var cl=[0,1,2].map(function(i){var c=JSON.parse(JSON.stringify(m));c.id='fx'+i;c.street=(100+i)+' Fixture St';return c;});
      liveProjects=function(){return cl;};
      var pv=allNyPreview();var needs=needsYouItems(cl);var book=nyBook(cl);var kinds=book.map(function(x){return x.kind;});
      return {heroN:pv.n,heroLine:pv.line,hot:pv.hot,needs:needs.length,kinds:kinds,sum:cl.reduce(function(a,p){return a+nyForHouse(p).length;},0),
        smart:(function(){_inbMode='ny';_inbTab='smart';_inbPid=null;var r=inbFiltered().length;_inbTab='all';return r;})()};
    }finally{liveProjects=keepL;bookingConflicts=keepB;}
  })())`));
  t('2.545.0 counts: only On deck rows, not booked: the hero says N need you now and names the top row, not Nothing urgent',F.kinds.length>=3&&F.kinds.every(function(k){return k==='On deck, not booked';})&&F.heroLine===F.heroN+' need you now'&&F.heroN===F.needs&&F.needs===F.sum&&/^On deck, not booked \u00b7 /.test(F.hot),JSON.stringify(F));
  t('2.545.0 counts: the Needs you inbox smart tab is not empty when only On deck rows exist',F.smart>0,JSON.stringify(F.smart));
  t('2.545.0 counts: the overflow row uses Agency words, no plus sign',(function(s){return /1 more needs you/.test(s)&&/\)\+' more need you'/.test(s)&&s.indexOf('[+')<0;})($("String(nyCardBits)")));
}
t('calendar House back is bottom row', SRC.indexOf('id="calFoot"')>=0&&SRC.indexOf('id="calDoneBtn" onclick="closeCal()"')>=0&&SRC.split('id="calview"')[1].split('id="calBody"')[0].indexOf('id="calDoneBtn"')<0);
t('progress House sits on a paper bar', SRC.indexOf('id="deskBar"')>=0&&SRC.indexOf('id="deskBack"')>=0&&SRC.indexOf('body.on-house-desk #deskBar')>=0);
t('money Done is a bottom pill', SRC.split('id="budgetScrim"')[1].split('id="costLineScrim"')[0].indexOf('id="budgetDoneBtn"')>=0&&SRC.split('id="budgetScrim"')[1].split('id="costLineScrim"')[0].indexOf('leave-bar')>=0);
t('leave bar is the shared bottom exit', SRC.indexOf('.leave-bar{')>=0&&SRC.split('id="houseScrim"')[1].split('id="logPickScrim"')[0].indexOf('id="houseDoneBtn"')>=0&&SRC.split('id="houseScrim"')[1].split('id="logPickScrim"')[0].indexOf('btn-quiet')<0);
t('Field Notes pick uses the leave bar', SRC.split('id="logPickScrim"')[1].split('id="infoScrim"')[0].indexOf('leave-bar')>=0&&SRC.split('id="logPickScrim"')[1].split('id="infoScrim"')[0].indexOf('btn-quiet')<0);
t('Field Notes has one pull handle', SRC.indexOf('id="sheet"')>=0&&SRC.split('id="sheet"')[1].split('id="lightbox"')[0].indexOf('class="grip"')<0&&SRC.split('id="sheet"')[1].split('id="lightbox"')[0].indexOf('sheet-handle')>=0);
t('browse sheets have no header Done', SRC.split('<body')[1].split('<script')[0].indexOf('class="btn btn-quiet" onclick="dismissParent(this)">Done')<0);
t('settings uses the leave bar', SRC.split('id="settingsScrim"')[1].split('id="studioScrim"')[0].indexOf('leave-bar')>=0);
t('action sheets share the bar', SRC.indexOf('.action-bar{')>=0&&SRC.split('id="bkScrim"')[1].split('id="subview"')[0].indexOf('id="bkSave"')>=0&&SRC.split('id="bkScrim"')[1].split('id="subview"')[0].indexOf('action-bar')>=0);
t('timeline labels only the current step', SRC.indexOf('.tl .tstep .tlbl{display:none')>=0&&SRC.indexOf('.tl .tstep.cur .tlbl{display:block')>=0);
t('timeline rail sits behind the dots', SRC.indexOf('.tl .tstep .dot{')>=0&&SRC.split('.tl .tstep .dot{')[1].slice(0,280).indexOf('position:relative')>=0&&SRC.split('.tl .tstep::before{')[1].slice(0,160).indexOf('left:-50%')>=0&&SRC.split('.tl .tstep::before{')[1].slice(0,160).indexOf('width:100%')>=0);
t('finished rail keeps a current label', SRC.split('function selTimeline(s)')[1].slice(0,520).indexOf("completed?'done':'')+(i===cur?' cur':'')")>=0);
t('house desk titles match the house sheet', SRC.indexOf('body.on-house-desk .stage .sn')>=0&&SRC.indexOf('body.on-house-desk .permit-row .pn')>=0&&SRC.indexOf('body.on-house-desk .sel-row .it')>=0);

S('4A list screens');
asBuilder();
$("state.activeId='p2'");
$('renderAll()');
t('Documents has one primary', $("document.querySelectorAll('#filesDocs .btn-primary').length")===1);
t('Documents primary is Add document', ($("document.querySelector('#filesDocs .btn-primary')")&&$("document.querySelector('#filesDocs .btn-primary').textContent")||'').indexOf('Add document')>=0);
t('Documents list uses rows', $("document.querySelectorAll('#docList .row').length")>=1);
t('Crews has one primary', $("document.querySelectorAll('#buildSubs .btn-primary').length")===1);
t('Crews primary is Add a crew', ($("document.querySelector('#buildSubs .btn-primary')")&&$("document.querySelector('#buildSubs .btn-primary').textContent")||'').indexOf('Add a crew')>=0);
t('Crews list uses rows', $("document.querySelectorAll('#subList .row').length")>=1);
t('Photos has one primary', $("document.querySelectorAll('#filesPhotos .btn-primary').length")===1);
$('renderSettings()');
t('Settings body has no extra primary', $("document.querySelectorAll('#settingsBody .btn-primary').length")===0);
t('Settings Sign out is not delete', $("(function(){const b=Array.from(document.querySelectorAll('#settingsBody button')).find(x=>x.textContent==='Sign out');return !!(b&&b.classList.contains('btn-secondary')&&!b.classList.contains('btn-danger'));})()"));
t('Settings Delete account is danger', $("(function(){const b=Array.from(document.querySelectorAll('#settingsBody button')).find(x=>/Delete account/.test(x.textContent));return !b||b.classList.contains('btn-danger');})()"));
t('overview keeps the briefcase', SRC.indexOf('id="ovCompanyBtn"')>=0);
t('overview header has no Sign out', (function(){
  const head=SRC.split('id="overview"')[1].split('id="ovToday"')[0];
  return head.indexOf('liveSignOut')<0&&head.indexOf('Sign out')<0&&head.indexOf('logout()')<0;
})());
t('Settings has one liveSignOut', $("String(renderSettings)").split('liveSignOut').length===2);
t('overview status is meta', SRC.split('id="overview"')[1].split('id="ovToday"')[0].indexOf('class="meta" id="ovSync"')>=0);
$("window.__snapSplash={ses:JSON.stringify(state.session),ov:document.getElementById('overview').classList.contains('show'),login:document.getElementById('login').classList.contains('hide')}");
$("document.getElementById('login').classList.add('hide')");
$('showOverview()');
$('logout()');
t('demo sign-out returns to the splash', $("document.getElementById('login').classList.contains('hide')")===false&&$("document.getElementById('overview').classList.contains('show')")===false);
$("document.getElementById('login').classList.add('hide')");
$('showOverview()');
$("window.__liveOutDone=false;liveSignOut().then(function(){window.__liveOutDone=true;},function(){window.__liveOutDone=true;})");
await new Promise(function(res){
  const t0=Date.now();
  (function tick(){if(w.__liveOutDone||Date.now()-t0>2500)res();else setTimeout(tick,30);})();
});
t('live sign-out returns to the splash too', $("document.getElementById('login').classList.contains('hide')")===false&&$("document.getElementById('overview').classList.contains('show')")===false);
$("(function(){const s=window.__snapSplash;state.session=JSON.parse(s.ses);document.getElementById('overview').classList.toggle('show',!!s.ov);document.getElementById('login').classList.toggle('hide',!!s.login);delete window.__snapSplash;})()");
t('Crews list has no Packet button', $("String(renderSubs)").indexOf('openPacket')<0&&$("document.querySelectorAll('#subList .btn-quiet').length")===0);
t('Crew detail still opens the packet', $("String(openSubDetail)").indexOf("openPacket")>=0&&$("String(openSubDetail)").indexOf('Open packet')>=0);
t('Crew detail packet is the primary', $("String(openSubDetail)").indexOf('btn-primary')>=0&&$("String(openSubDetail)").indexOf('editSubFromDetail')>=0);
asBuilder();
$("state.activeId='p8'");
$('openSubDetail((P().subs.find(s=>s.name==="Timberline Framing")||P().subs[0]).id)');
t('person sheet has one primary', $("document.querySelectorAll('#subDetailScrim .btn-primary').length")===1);
t('person primary is Open packet', ((el('sdBody')&&el('sdBody').querySelector('.btn-primary')&&el('sdBody').querySelector('.btn-primary').textContent)||'').indexOf('Open packet')>=0);
t('person Edit is quiet', (el('sdEditBtn')&&el('sdEditBtn').className||'').indexOf('btn-primary')<0);
$('closeSubDetail()');
t('crew sheet Save is the primary', SRC.indexOf('id="subSaveBtn"')>=0&&SRC.indexOf('closeAddSub()">Cancel')<0);
asBuilder();
$("state.activeId='p8'");
$('openEditSub((P().subs.find(s=>s.name==="Fine Line Interiors")||P().subs[0]).id)');
t('edit crew has one primary', $("document.querySelectorAll('#subScrim .btn-primary').length")===1);
t('edit crew primary is Save', (el('subSaveBtn')&&el('subSaveBtn').textContent||'')==='Save');
$('closeAddSub()');
$('openIdle()');
t('idle list uses rows', $("document.querySelectorAll('#idleBody .row').length")>=1);
t('idle sheet has no foot Done', $("document.querySelectorAll('#idleScrim .btn-primary').length")===0);
$('closeIdle()');
t('Documents Add sits above search', (function(){
  const i=SRC.indexOf('id="filesDocs"');
  if(i<0)return false;
  const block=SRC.slice(i,i+900);
  return block.indexOf('openAddDoc')<block.indexOf('id="docSearch"');
})());
t('Documents clay only when audience is mixed', $("String(renderDocs)").indexOf('mixed&&docAudClient')>=0);
t('packet More is a choice sheet', $("String(packetMore)").indexOf('openChoice')>=0&&$("String(packetMore)").indexOf('Add a document for this trade')>=0&&$("String(packetMore)").indexOf('Pin a note or log day')>=0);
t('packet leftover buttons left the list', $("String(packetHTML)").indexOf('add-sub-btn')<0&&$("String(packetHTML)").indexOf('pkt-sign-btn')<0&&$("String(packetHTML)").indexOf('class="eyebrow"')<0);
t('packet lists are rows', $("String(packetHTML)").indexOf('row-tap')>=0);
t('unbooked packet primary is Text this link', $("String(packetHTML)").indexOf('pktTextLink')>=0&&$("String(packetHTML)").indexOf('Save a booking first')<0&&$("String(packetMore)").indexOf('Schedule on the calendar')>=0);
t('invite and sign-in errors never show the raw Firebase text', $("authPlain({code:'auth/network-request-failed',message:'A network AuthError'},'x')").indexOf('No connection')===0&&$("authPlain({code:'auth/internal-error',message:'raw'},'fallback')")==='fallback'&&$("String(redeemInvite)").indexOf('e.message))')<0&&$("String(redeemInvite)").indexOf('synced build')<0);
t('notifications off says how to turn them back on', $("notifBlockedHTML(false)").indexOf('check again')>0&&$("notifBlockedHTML(false)").indexOf('Allow')>0);
t('invite without a share sheet shows the text and where to paste it', $("String(shareInvite)").indexOf('inviteSendSheet')>0&&$("String(inviteSendSheet)").indexOf('sms:')>0&&$("String(inviteSendSheet)").indexOf('mailto:')>0);
t('locked packet sign-off lists what is still missing', $("String(packetHTML)").indexOf('are listed above.')>0&&$("String(packetHTML)").indexOf("isBuilder?'You':'Builder'")>0);
t('packet send uses the live window', $("String(packetHTML)").indexOf('const bk=isBuilder&&bkWin')>=0);
t('crew packet door keeps the tour id', SRC.indexOf('id="svPacket"')>=0);
asBuilder();
$("state.activeId='p2'");
$("openPacket((P().subs.find(function(s){return s.specialty==='plumb';})||P().subs[0]).id)");
t('builder packet is on screen', el('infoScrim').classList.contains('show'));
t('builder packet has at most one primary', $("document.querySelectorAll('#infoBody .btn-primary').length")<=1);
t('builder packet uses rows', $("document.querySelectorAll('#infoBody .row').length")>=1);
$('packetMore()');
t('packet More opens', el('choiceScrim').classList.contains('show')&&el('choiceBody').innerHTML.indexOf('Add a document for this trade')>=0);
$('closeChoice()');
$('closeInfo()');
asBuilder();
$("state.activeId='p8'");
$("openPacket((P().subs.find(function(s){return /Timberline/i.test(s.name);})||P().subs[0]).id)");
(function(){
  const body=el('infoBody');
  const primary=(body&&body.querySelector('.btn-primary')&&body.querySelector('.btn-primary').textContent)||'';
  const titles=[...((body&&body.querySelectorAll('.row-title'))||[])].map(function(n){return n.textContent||'';});
  const txt=(body&&body.textContent)||'';
  t('Timberline primary is Text this link', primary.indexOf('Text this link')>=0, primary);
  t('Timberline does not repeat not booked', titles.every(function(x){return x.indexOf('not booked')<0&&x!=='No dates on the calendar';}), titles.join(' | '));
  t('unbooked packet does not say empty truck over a spec', txt.indexOf('Nothing in the packet for the truck')<0||txt.indexOf('For the truck')<0);
})();
$('closeInfo()');
$("openPacket((P().subs.find(function(s){return /Fine Line/i.test(s.name);})||P().subs[0]).id)");
t('Fine Line primary is Text this link', ((el('infoBody')&&el('infoBody').querySelector('.btn-primary')&&el('infoBody').querySelector('.btn-primary').textContent)||'').indexOf('Text this link')>=0);
$('closeInfo()');
t('rewritten screens dropped eyebrow and lbl', (function(){
  const fns=['renderDocs','renderSubs','renderSettings','renderPhotos','renderDayLog'];
  return fns.every(function(n){
    const s=$("String("+n+")");
    return s.indexOf('class="eyebrow"')<0&&s.indexOf("class='eyebrow'")<0&&s.indexOf('class="lbl"')<0&&s.indexOf("class='lbl'")<0;
  });
})());
t('index has no eyebrow class', !/class="[^"]*\beyebrow\b/.test(SRC));
t('index has no lbl class', !/class="[^"]*\blbl\b/.test(SRC));
t('password reset sheet has a handle', SRC.split('id="pwResetScrim"')[1].split('id="')[0].indexOf('sheet-handle')>=0);
t('welcome sheet has a handle', SRC.split('id="welcomeScrim"')[1].split('id="')[0].indexOf('sheet-handle')>=0);
t('chips use tap height', /\.chip\{[^}]*min-height:var\(--tap\)/.test(SRC.replace(/\s+/g,' ')));
t('segs use tap height', /\.seg button\{[^}]*min-height:var\(--tap\)/.test(SRC.replace(/\s+/g,' ')));
t('pills use tap height once', (function(){
  const compact=SRC.replace(/\s+/g,' ');
  const base=/\.ov-sortpill\{[^}]*min-height:var\(--tap\)/.test(compact);
  const old=/\.ov-sortpill\{[^}]*min-height:36px/.test(compact)||/\.ov-sortpill\{[^}]*min-height:44px/.test(compact);
  return base&&!old;
})());
t('briefcase says Add a house', $("String(renderCompany)").indexOf('Add a house')>=0&&$("String(renderCompany)").indexOf('Add a job')<0);
t('start sheet says Add a house', $("String(renderStart)").indexOf("Add a house")>=0&&$("String(renderStart)").indexOf("Add a job")<0);
t('scrim census is pinned', (function(){
  const ids=[];
  SRC.replace(/id="([^"]*Scrim)"/g,function(_,id){if(ids.indexOf(id)<0)ids.push(id);});
  const leave=['legalDocScrim','guestScrim','siteMenuScrim'];
  return ids.length===67&&leave.every(function(id){return ids.indexOf(id)>=0;});
})());
t('chips center their label', SRC.indexOf('justify-content:center')>=0&&SRC.indexOf('#fieldKindChips .chip')>=0);
t('pickers say house not site', SRC.indexOf("title:'Which house?'")>=0&&SRC.indexOf("title:'Which site?'")<0);

S('calendar recut');
t('calendar More is a choice sheet', $("String(calMore)").indexOf('openChoice')>=0&&$("String(calMore)").indexOf('Add to calendar app')>=0&&$("String(calMore)").indexOf('Homeowner calendars')>=0);
t('calendar primary is Schedule a crew', $("String(renderCal)").indexOf('Schedule a crew')>=0&&$("String(renderCal)").indexOf('calMore()')>=0);
t('calendar keeps the month grid', $("String(renderCal)").indexOf('cal-grid')>=0);
t('calendar title is Schedule (2.540.0: the one title, Agency 11/30)', $("String(renderCal)").indexOf("'Calendar'")<0&&SRC.indexOf('id="calHdrT">Schedule')>=0&&SRC.indexOf('id="calHdrT">Calendar')<0&&$("String(renderCal)").indexOf('Trades Calendar')<0);
t('calendar chips say Pick a house (2.541.0, was One house) and Free crews', $("String(renderCal)").indexOf('Pick a house')>=0&&$("String(renderCal)").indexOf('One house')<0&&$("String(renderCal)").indexOf('Free crews')>=0&&$("String(renderCal)").indexOf('Idle / plan')<0&&$("String(renderCal)").indexOf('>Homes<')<0);
t('calendar chips are system chips', $("String(renderCal)").indexOf('class="chip')>=0&&$("String(renderCal)").indexOf('cal-chip')<0);
t('calendar twelve actions stay', ['calPick','openHomes','openIdle','openCalCrew','calMoveCancel','calMoveTo','openDay','calCrews','openBk','calMore','calNav','calToday'].every(function(n){return SRC.indexOf(n)>=0;}));
t('calendar tour still finds the grid', SRC.indexOf('#calview .pkt-banner, #calview .cal-grid')>=0&&SRC.indexOf('id="calDoneBtn"')>=0);
t('booking title is Schedule a crew', $("String(openBk)").indexOf('Schedule a crew')>=0);
t('booking packet is a row', $("String(bkRenderPacket)").indexOf('row-tap')>=0&&$("String(bkRenderPacket)").indexOf('bk-pkt')<0);
t('booking delete is danger', SRC.indexOf('id="bkDelete"')>=0&&SRC.indexOf('btn btn-danger btn-block mt-2 hide" id="bkDelete"')>=0);
t('day sheet uses rows (2.554.0: the builder card has one tap; Text this link moved into Edit booking)', $("String(renderDay)").indexOf('row-title')>=0&&$("String(renderDay)").indexOf('sendGuestPacket')<0&&$("String(bkRenderSendLink)").indexOf('sendGuestPacket')>=0);
/* ════ 2.554.0 House navigation (Peter 12/4): Back one level, the street button goes home, one tap per card, Remove this booking reachable ════ */
{
  const NAVSTEPS=[
   "window._nav={};var o=window._nav;window._shut&&window._shut();try{exitHouseDesk();}catch(e){}document.getElementById('calview').classList.remove('show');_houseResume=null;"
   +"state.session=Object.assign({},state.session||{},{role:'builder'});"
   +"var p=state.projects.find(function(x){return (x.bookings||[]).some(function(b){return (x.subs||[]).some(function(s){return s.name===b.subName;});});})||state.projects.find(function(x){return (x.bookings||[]).length;});"
   +"window._navP=p;window._navB=p.bookings.find(function(b){return (p.subs||[]).some(function(s){return s.name===b.subName;});})||p.bookings[0];o.street=houseStreetShort(p);window._sh=function(id){return document.getElementById(id).classList.contains('show');};"
   +"nyOpenHouse(String(p.id));document.querySelector('#houseScrim [data-door=\"cal\"]').click();",
   "var o=window._nav,p=window._navP,b=window._navB,shown=window._sh;"
   +"o.l1={cal:shown('calview'),house:shown('houseScrim'),back:document.getElementById('calDoneBtn').textContent.trim(),bar:((document.querySelector('#calFoot .hs-split > .hs-home')||{}).textContent||'').trim(),split:!!document.querySelector('#calFoot .hs-split > #calDoneBtn')};"
   +"openDay(dayStart(b.start));",
   "var o=window._nav,p=window._navP,b=window._navB,shown=window._sh;"
   +"var card=[].slice.call(document.querySelectorAll('#dayBody .row-tap')).filter(function(r){return /openBk\\(/.test(r.getAttribute('onclick')||'');})[0];"
   +"o.card={found:!!card,inner:card?card.querySelectorAll('[onclick],button,a').length:-1,text:card?card.textContent.replace(/\\s+/g,' ').trim().slice(0,80):''};"
   +"card.click();",
   "var o=window._nav,p=window._navP,b=window._navB,shown=window._sh;"
   +"o.l3={bk:shown('bkScrim'),day:shown('dayScrim'),cal:shown('calview'),house:shown('houseScrim'),title:document.getElementById('bkTitle').textContent,"
   +"back:(document.querySelector('#bkScrim .sheet-foot .btn-secondary span')||{}).textContent,bar:((document.querySelector('#bkScrim .sheet-foot .hs-split > .hs-home')||{}).textContent||'').trim(),"
   +"delHidden:document.getElementById('bkDelete').classList.contains('hide')||getComputedStyle(document.getElementById('bkDelete')).display==='none',"
   +"delInBody:!!document.getElementById('bkDelete').closest('#bkScrim .sheet-body'),bodyScroll:getComputedStyle(document.querySelector('#bkScrim .sheet-body')).overflowY};"
   +"document.querySelector('#bkScrim .sheet-foot .hs-split > .btn-secondary').click();"
   +"o.afterBack1={bk:shown('bkScrim'),day:shown('dayScrim'),cal:shown('calview'),house:shown('houseScrim'),resume:String(_houseResume),dayBack:(document.querySelector('#dayScrim .sheet-foot .btn-secondary span')||{}).textContent};"
   +"document.querySelector('#dayScrim .sheet-foot .hs-split > .btn-secondary').click();"
   +"o.afterBack2={day:shown('dayScrim'),cal:shown('calview'),house:shown('houseScrim')};"
   +"document.getElementById('calDoneBtn').click();"
   +"o.afterBack3={cal:shown('calview'),house:shown('houseScrim')};"
   +"document.querySelector('#houseScrim [data-door=\"cal\"]').click();openDay(dayStart(b.start));openBk(String(p.id)+'|'+b.id);",
   "var o=window._nav,p=window._navP,b=window._navB,shown=window._sh;"
   +"var hb=document.querySelector('#bkScrim .sheet-foot .hs-split > .hs-home');o.homeBtn=hb?hb.textContent.trim():'';if(hb)hb.click();"
   +"o.afterHome={bk:shown('bkScrim'),day:shown('dayScrim'),cal:shown('calview'),house:shown('houseScrim'),resume:_houseResume,pid:String(_housePid)===String(p.id)};"
   +"document.querySelector('#houseScrim [data-door=\"crews\"]').click();o.desk={on:onHouseDesk(),deskBack:document.getElementById('deskBack').textContent.trim()};"
   +"var sid=(p.subs||[])[0].id;window._navSid=sid;openSubDetail(sid);",
   "var o=window._nav,shown=window._sh;"
   +"var ob=[].slice.call(document.querySelectorAll('#subDetailScrim button')).filter(function(x){return /openPacket/.test(x.getAttribute('onclick')||'');})[0];if(ob)ob.click();",
   "var o=window._nav,shown=window._sh;"
   +"o.pk={info:shown('infoScrim'),sub:shown('subDetailScrim'),back:((document.querySelector('#infoFoot button')||{}).textContent||'').trim()};"
   +"closeInfo();o.pkBack={info:shown('infoScrim'),sub:shown('subDetailScrim'),desk:onHouseDesk(),house:shown('houseScrim')};"
   +"openPacket(window._navSid);",
   "var o=window._nav,p=window._navP,b=window._navB,shown=window._sh;"
   +"var hb2=document.querySelector('#infoScrim .sheet-foot .hs-split > .hs-home');o.homeBtn2=hb2?hb2.textContent.trim():'';if(hb2)hb2.click();"
   +"o.afterHome2={info:shown('infoScrim'),sub:shown('subDetailScrim'),desk:onHouseDesk(),house:shown('houseScrim')};"
   +"closeHouse();openDay(dayStart(b.start));",
   "var o=window._nav,p=window._navP;"
   +"o.outside={bar:!!document.querySelector('#dayScrim .hs-split'),back:(document.querySelector('#dayScrim .sheet-foot .btn-secondary span')||{}).textContent};closeDay();"
   +"var w=document.createElement('div');w.innerHTML=houseHTML(p);"
   +"o.house={rows:w.querySelectorAll('.pkt-or').length,nested:[].slice.call(w.querySelectorAll('.pkt-or,.pkt-ask')).filter(function(r){return r.querySelectorAll('[onclick],a,button').length>0;}).length};"
  ];
  let navErr='';
  for(const s of NAVSTEPS){const r=$("(function(){try{"+s+"return '';}catch(e){return String(e&&e.stack||e).slice(0,300);}})()");if(r&&!navErr)navErr=r;await new Promise(r=>setTimeout(r,5));}
  const NAV=JSON.parse($("JSON.stringify(window._nav)"));if(navErr)NAV.err=navErr;
  $("window._shut&&window._shut();try{exitHouseDesk();}catch(e){}document.getElementById('calview').classList.remove('show');_houseResume=null;true");
  const J=x=>JSON.stringify(x);
  t('2.554.0 nav: no error walking the house stack',!NAV.err,NAV.err);
  t('2.554.0 nav: Schedule from the house is one level up, its way out says Back and the street half of the split footer button sits beside it',NAV.l1.cal&&!NAV.l1.house&&NAV.l1.back==='Back'&&NAV.l1.split&&NAV.l1.bar===NAV.street,J(NAV.l1));
  t('2.554.0 card: the day sheet booking card has one tap (Edit booking) and nothing tappable inside it',NAV.card.found&&NAV.card.inner===0&&NAV.l3.bk&&/Edit booking|Date change|Waiting|declined|blocked|Double/.test(NAV.l3.title),J(NAV.card)+J(NAV.l3));
  t('2.554.0 nav: three deep (Schedule, day, Edit booking), Edit booking says Back and carries the split footer button',NAV.l3.bk&&NAV.l3.day&&NAV.l3.cal&&!NAV.l3.house&&NAV.l3.back==='Back'&&NAV.l3.bar===NAV.street,J(NAV.l3));
  t('2.554.0 nav: Back on Edit booking goes up exactly one (the day sheet), not to the house home',!NAV.afterBack1.bk&&NAV.afterBack1.day&&NAV.afterBack1.cal&&!NAV.afterBack1.house&&NAV.afterBack1.resume!=='null'&&NAV.afterBack1.dayBack==='Back',J(NAV.afterBack1));
  t('2.554.0 nav: Back on the day sheet goes to the Schedule, Back on the Schedule goes to the house home',!NAV.afterBack2.day&&NAV.afterBack2.cal&&!NAV.afterBack2.house&&!NAV.afterBack3.cal&&NAV.afterBack3.house,J(NAV.afterBack2)+J(NAV.afterBack3));
  t('2.554.0 home: the street half on Edit booking (three deep) closes every sheet and opens this house home',NAV.homeBtn===NAV.street&&!NAV.afterHome.bk&&!NAV.afterHome.day&&!NAV.afterHome.cal&&NAV.afterHome.house&&NAV.afterHome.resume===null&&NAV.afterHome.pid,J(NAV.afterHome));
  t('2.554.0 home: a house page shows the split footer button at the bottom (its way back is the house home)',NAV.desk.on&&NAV.desk.deskBack===NAV.street,J(NAV.desk));
  t('2.554.0 nav: Open packet stacks over the crew, Back returns to the crew (not the page, not the house)',NAV.pk.info&&NAV.pk.sub&&NAV.pk.back==='Back'&&!NAV.pkBack.info&&NAV.pkBack.sub&&NAV.pkBack.desk&&!NAV.pkBack.house,J(NAV.pk)+J(NAV.pkBack));
  t('2.554.0 home: the street half from the packet over the crew on a house page goes to the house home',NAV.homeBtn2===NAV.street&&!NAV.afterHome2.info&&!NAV.afterHome2.sub&&!NAV.afterHome2.desk&&NAV.afterHome2.house,J(NAV.afterHome2));
  t('2.554.0 nav: outside a house the day sheet has no split button and still says Done',NAV.outside.bar===false&&NAV.outside.back==='Done',J(NAV.outside));
  t('2.554.0 bug: Remove this booking shows when editing (the hide class is cleared), sits in the scrolling sheet body',NAV.l3.delHidden===false&&NAV.l3.delInBody&&/auto|scroll/.test(NAV.l3.bodyScroll),J(NAV.l3));
  t('2.554.0 bug: sheets are sized to the visible screen (dvh), so the body scrolls on iPhone Safari and with Extra large text',/@supports \(height:1dvh\)\{\s*\.pmodal\{max-height:88dvh;\}\s*\.sheet\{max-height:92dvh;\}\s*#houseScrim \.pmodal\{max-height:88dvh;\}/.test(SRC)&&SRC.indexOf('del.style.display=\'\';del.classList.remove(\'hide\')')>=0);
  t('2.554.0 card: house Still open and Homeowner cards hold no buttons or links (Answer, OK the new dates and Call sit under them)',NAV.house.nested===0,J(NAV.house));
  t('2.554.0 card: the day sheet invite line only reads; Share code and Invite are buttons in Edit booking',$("String(bkInviteLine)").indexOf('onclick')<0&&$("String(bkRenderInvite)").indexOf('shareInvite')>=0&&$("String(bkRenderInvite)").indexOf('Invite to SitePlumb')>=0&&SRC.indexOf('<div id="bkInvite"></div>')>=0);
  t('2.554.0 card: Crews, Documents, Open items and the Selections ledger keep the extra action outside the card',$("String(renderIssues)").indexOf('class=\"item-line\"')>=0&&$("String(renderIssues)").indexOf('stopPropagation')<0&&SRC.indexOf('<div class="sel-ledger-acts"><button class="lpay btn btn-quiet" onclick="openInvoices()">Invoices</button>')>=0&&SRC.indexOf('event.stopPropagation();openDocAudMenu(')<0&&SRC.indexOf('closeSubDetail();openPacket(')<0);
  /* ════ 2.555.0 Split back button (Peter 12/4): Back | house icon + street, no number unless two houses share the street ════ */
  {
   const SPL=JSON.parse($("(function(){var o={};var keep=state.projects;try{"
    +"var mk=function(id,st){return {id:id,street:st,name:st,items:[],bookings:[],selections:[],logs:[],payments:[],subs:[],docs:[],permits:[],inspections:{},stageDone:{}};};"
    +"var a=mk('sp1','509 Beaumont Park'),b=mk('sp2','5120 Linden Ridge Ct'),c=mk('sp3','88 Linden Ridge Ct'),d=mk('sp4','Lakeview');"
    +"state.projects=[a,b,c,d];"
    +"o.uniq=houseStreetShort(a);o.twinA=houseStreetShort(b);o.twinB=houseStreetShort(c);o.noNum=houseStreetShort(d);"
    +"state.projects=[a,b];o.alone=houseStreetShort(b);"
    +"state.projects=[a,b,c,d];state.session=Object.assign({},state.session||{},{role:'builder'});"
    +"window._shut&&window._shut();_houseResume='sp2';"
    +"var sc=document.getElementById('dayScrim');sc.classList.add('show');houseNavPaint(sc);"
    +"var sp=sc.querySelector('.sheet-foot .hs-split');o.split=!!sp;o.left=sp?sp.querySelector('.btn span').textContent.trim():'';o.right=sp?sp.querySelector('.hs-home').textContent.trim():'';o.icon=sp?!!sp.querySelector('.hs-home svg'):false;o.two=sp?sp.children.length:0;o.title=sp?sp.querySelector('.hs-home').title:'';"
    +"_houseResume='sp1';houseNavPaint(sc);o.rightA=sc.querySelector('.hs-split .hs-home').textContent.trim();"
    +"_houseResume=null;sc.classList.remove('show');houseNavPaint(sc);o.after=!!sc.querySelector('.hs-split');o.doneBack=(sc.querySelector('.sheet-foot .btn-secondary span')||{}).textContent;"
    +"}catch(e){o.err=String(e&&e.stack||e).slice(0,300);}state.projects=keep;_houseResume=null;return JSON.stringify(o);})()"));
   t('2.555.0 split: no error building the split footer button',!SPL.err,J(SPL));
   t('2.555.0 split: a unique street shows the street only, no house number (Beaumont Park, Lakeview)',SPL.uniq==='Beaumont Park'&&SPL.noNum==='Lakeview'&&SPL.alone==='Linden Ridge Ct',J(SPL));
   t('2.555.0 split: when two houses share a street the number is shown on both so they can be told apart',SPL.twinA==='5120 Linden Ridge Ct'&&SPL.twinB==='88 Linden Ridge Ct',J(SPL));
   t('2.555.0 split: one button of two halves, Back on the left, house icon and street on the right, full address in the title',SPL.split&&SPL.two===2&&SPL.left==='Back'&&SPL.right==='5120 Linden Ridge Ct'&&SPL.icon&&SPL.title==='5120 Linden Ridge Ct'&&SPL.rightA==='Beaumont Park',J(SPL));
   t('2.555.0 split: outside a house the split is gone and the footer is the single Done button again; the top street pill is gone',SPL.after===false&&SPL.doneBack==='Done'&&SRC.indexOf('hs-homebar')<0,J(SPL));
   const SB=SRC.replace(/\s+/g,' ');
   t('2.555.0 split: same height, radius and border as the wide footer button, one tone, thin divider, 44px tap',/\.hs-split\{[^}]*min-height:var\(--tap\)[^}]*border:1\.5px solid var\(--line\);border-radius:var\(--r\)/.test(SB)&&/\.hs-split > \.hs-home\{[^}]*border-left:1px solid var\(--line\)/.test(SB)&&/\.hs-split > \.btn\.hs-back,body \.hs-split > \.hs-home\{[^}]*background:transparent/.test(SB)&&/body\.own \.hs-split,body\.shell \.hs-split\{[^}]*border-radius:12px/.test(SB)&&/--tap:\s*4[4-9]px|--tap:\s*[5-9]\d+px/.test(SB),'css');
   t('2.555.0 split: long names cut with an ellipsis and never wrap (nowrap, ellipsis, min-width 0, halves cannot grow) at every text size',/\.hs-split span\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0/.test(SB)&&/\.hs-split > \.btn\.hs-back,body \.hs-split > \.hs-home\{flex:1 1 0;min-width:0/.test(SB),'css');
   t('2.555.0 split: the Field Notes composer keeps Cancel only (no split), a house page has the split at the bottom',SRC.indexOf("root.id!=='sheet'")>=0&&SRC.indexOf('id="deskBackL"')>=0&&SRC.indexOf('id="deskBar"><div class="hs-split">')>=0);
  }
}
$('closeBk()');
$("_houseResume=null");
$("calSiteFilter='p8'");
$("calCrewFilter=''");
$("calDay=new Date(2026,8,7).getTime()");
$('renderDay()');
t('house day does not list company idle', (function(){
  const txt=(el('dayBody')&&el('dayBody').textContent)||'';
  return txt.indexOf('GEO Baby')<0&&txt.indexOf('Clearwater')<0&&txt.indexOf('Got a Roof')<0;
})());
t('day sheet has one primary', $("document.querySelectorAll('#dayScrim .btn-primary').length")===1);
t('day primary is Schedule someone', ((el('dayBody')&&el('dayBody').textContent)||'').indexOf('Schedule someone this day')>=0);
asBuilder();
$('calMonth=null');
$('renderCal()');
t('calendar has one primary', $("document.querySelectorAll('#calBody .btn-primary').length")===1);
t('calendar primary is named', (($("document.querySelector('#calBody .btn-primary')")&&$("document.querySelector('#calBody .btn-primary').textContent")||'').indexOf('Schedule a crew')>=0));
asBuilder();
$("calSiteFilter='all'");
$("calCrewFilter=''");
$("calMonth=new Date(2026,7,1)");
$('renderCal()');
t('calendar conflicts are rows when they exist', (function(){
  const body=el('calBody');if(!body)return false;
  const n=$("bookingConflicts().filter(calConflictOnScreen).filter(calConflictInMonth).length");
  const secs=[...body.querySelectorAll('.sec')].filter(function(s){return (s.textContent||'').indexOf('Needs attention')>=0;});
  if(!n)return secs.length===0;
  if(secs.length!==1)return false;
  const slice=body.innerHTML.split('Needs attention')[1].split('cal-nav')[0]||'';
  return slice.indexOf('pkt-banner')<0&&slice.indexOf('row-title')>=0&&slice.indexOf('Conflict')>=0;
})());
t('calendar has one primary', $("document.querySelectorAll('#calBody .btn-primary').length")===1);
t('calendar primary is named', (($("document.querySelector('#calBody .btn-primary')")&&$("document.querySelector('#calBody .btn-primary').textContent")||'').indexOf('Schedule a crew')>=0));
$('openBk()');
t('booking sheet is on screen', el('bkScrim').classList.contains('show'));
t('booking sheet has one primary', $("document.querySelectorAll('#bkScrim .btn-primary').length")===1);
t('booking primary is Save', (el('bkSave')&&el('bkSave').textContent||'').indexOf('Save')>=0);
t('booking title on the sheet', (el('bkTitle')&&el('bkTitle').textContent||'')==='Schedule a crew');
$('closeBk()');
t('house conflicts stay on that house', $("typeof calConflictOnScreen")==='function'&&$("String(renderCal)").indexOf('calConflictOnScreen')>=0);
asBuilder();
$("calSiteFilter='p8'");
$("calCrewFilter=''");
$("calMonth=new Date(2026,7,1)");
$('renderCal()');
t('Beaumont August does not flag other houses', (function(){
  const txt=(el('calBody')&&el('calBody').textContent)||'';
  return txt.indexOf('Calderwood')<0&&txt.indexOf('Whitaker')<0&&txt.indexOf('Clearwater')<0&&txt.indexOf('Juniper')<0;
})());
asBuilder();
$("_houseResume=null");
$("calSiteFilter='all'");
$("calCrewFilter=''");
/* The example bookings sit relative to today, so the month with a double moves with the date (a fixed
   September 2026 stopped holding one on 10/7). Open the month that holds the first double. */
$("calMonth=(function(){var c=bookingConflicts().find(function(x){return x.kind==='double';});var d=new Date(c?c.day:Date.now());return new Date(d.getFullYear(),d.getMonth(),1);})()");
$('renderCal()');
t('all houses still flags doubles', /double-booked|needs attention|conflict/i.test((el('calBody')&&el('calBody').textContent)||''), ((el('calBody')&&el('calBody').textContent)||'').slice(0,180));
$("calMonth=new Date(2026,8,1)");
$("calSiteFilter='all'");
$('renderCal()');
t('September does not flag August doubles', (function(){
  const txt=(el('calBody')&&el('calBody').textContent)||'';
  return txt.indexOf('Aug 15')<0&&txt.indexOf('Aug 17')<0;
})());
$('closeBk()');
$("calSiteFilter='all'");
$("state.activeId='p1'");
$('openBk(null, Date.now()+24*864e5)');
t('schedule someone follows the house on that day', (el('bkSite')&&el('bkSite').value)==='p8');
$('closeBk()');
$("calSiteFilter='p8'");
$("calCrewFilter=''");
$("calMonth=new Date(2026,7,1)");
$('renderCal()');
t('house calendar drops company idle', ((el('calBody')&&el('calBody').textContent)||'').indexOf('idle this month')<0);
$("calSiteFilter='all'");
$('renderCal()');
t('all houses still shows idle', ((el('calBody')&&el('calBody').textContent)||'').indexOf('idle this month')>=0);

/* ════ 2.466.0 BUDGET CARD: a builder without Money sees no budget card, never a $0 one ════
   After F-2 a builder without moneyJob never pulls costs, so every budget number would read $0 (or a
   fake "On budget"). The Build-tab card and the Money sheet are hidden for them; if they still see
   homeowner invoices (moneyCo) only the existing Money heading stays over that card. The owner, a
   builder with Money, the homeowner and crew are unchanged. */
$('demoRole("builder")');
$("window.__bh={sess:state.session,act:state.activeId};state.activeId='p8';true");
const bhRun=(g,owner,strip,zero)=>JSON.parse($(`(function(){
  var p=P();var keep={costs:p.costs,invoices:p.invoices,selections:p.selections};
  state.session=Object.assign({},__bh.sess,{role:'builder',member:${!owner},owner:${!!owner},rpRole:${owner?"'owner'":"'superintendent'"},gates:${JSON.stringify(g)}});
  if(${!!strip}){if(!canGate('moneyJob'))p.costs=[];if(!canGate('moneyCo'))p.invoices=[];if(!canGate('moneyJob')&&!canGate('moneyCo'))p.selections=(p.selections||[]).map(function(s){return selNoMoney(s);});}
  if(${!!zero})p.costs=(keep.costs||[]).filter(function(r){return r.rt==='line';}).map(function(r){var c=JSON.parse(JSON.stringify(r));c.amount=0;c.budget=0;return c;});
  try{document.getElementById('budgetScrim').classList.remove('show');}catch(e){}
  document.getElementById('toast').textContent='';
  renderBuild();
  var vb=document.getElementById('view-build');var card=document.getElementById('budgetCard').innerHTML;var bill=document.getElementById('billingCard').innerHTML;
  openBudget();var opened=document.getElementById('budgetScrim').classList.contains('show');var toastTxt=document.getElementById('toast').textContent;
  try{document.getElementById('budgetScrim').classList.remove('show');}catch(e){}
  var hh=houseHTML(p);
  var out={blind:moneyBlindBuilder(),card:card,bill:bill,fn:budgetCardHTML(p),opened:opened,toast:toastTxt,
    txt:vb.textContent,house:hh,zeroOwner:null};
  p.costs=keep.costs;p.invoices=keep.invoices;p.selections=keep.selections;
  return JSON.stringify(out);})()`));
const G_BLIND={field:true,schedule:true,selections:true,site:true,jobs:false,moneyJob:false,moneyCo:false,people:false};
const G_JOB={field:true,schedule:true,selections:true,site:true,jobs:true,moneyJob:true,moneyCo:false,people:true};
const G_CO={field:true,schedule:true,selections:true,site:true,jobs:false,moneyJob:false,moneyCo:true,people:true};
const bhOwner=bhRun(null,true,false,false), bhBlind=bhRun(G_BLIND,false,true,false), bhBlindDemo=bhRun(G_BLIND,false,false,false), bhBlindZero=bhRun(G_BLIND,false,false,true);
const bhJob=bhRun(G_JOB,false,true,false), bhCo=bhRun(G_CO,false,true,false), bhOwnerZero=bhRun(null,true,false,true);
t('budget hide: the owner keeps the full card and the Money sheet opens', !bhOwner.blind&&bhOwner.card.indexOf('<span>Budget</span>')>=0&&bhOwner.card.indexOf('openBudget()')>=0&&bhOwner.opened);
t('budget hide: zero-amount lines are the $0 card a money-blind builder used to get (owner still sees it, it is real data for them)', bhOwnerZero.card.indexOf('$0')>=0);
t('budget hide: money-blind builder (F-2 data) gets no card, no Money heading, no billing card', bhBlind.blind&&bhBlind.card===''&&bhBlind.fn===''&&bhBlind.bill==='', JSON.stringify({c:bhBlind.card.slice(0,80),b:bhBlind.bill.slice(0,80)}));
t('budget hide: money-blind builder with costs still on the phone gets no card either', bhBlindDemo.card===''&&bhBlindDemo.txt.indexOf('Budget')<0);
t('budget hide: money-blind builder never sees the $0 card from empty lines', bhBlindZero.card===''&&bhBlindZero.txt.indexOf('$0')<0);
t('budget hide: money-blind Build tab has no $, budget, Under/On budget or Set up budget line', [bhBlind,bhBlindDemo,bhBlindZero].every(r=>!/\$\d|[Bb]udget|Money/.test(r.txt)), bhBlind.txt.replace(/\s+/g,' ').slice(0,160));
t('budget hide: money-blind builder cannot open the Money sheet (existing "Money is off for this role")', !bhBlind.opened&&bhBlind.toast==='Money is off for this role'&&!bhBlindDemo.opened);
t('budget hide: money-blind house sheet has no Money door and no money line', [bhBlind,bhBlindDemo,bhBlindZero].every(r=>r.house.indexOf('data-door="money"')<0&&!/budget|\$\d|Paid \$|No money/.test(r.house)));
t('budget hide: builder with Money keeps the card and the sheet', !bhJob.blind&&bhJob.card.indexOf('<span>Budget</span>')>=0&&bhJob.opened&&bhJob.house.indexOf('data-door="money"')>=0);
t('budget hide: invoices-only builder keeps only the Money heading over the invoice card (no budget, no $0)', bhCo.blind&&bhCo.card==='<div class="sec"><h2>Money</h2></div>'&&bhCo.bill.indexOf('openInvoices()')>=0&&!bhCo.opened);
t('budget hide: one gate, the same one costs sync uses', $("String(moneyBlindBuilder)").indexOf("canGate('moneyJob')")>=0&&$("String(moneyBlindBuilder)").indexOf("role==='builder'")>=0&&$("String(budgetCardHTML)").indexOf('moneyBlindBuilder()')>=0&&$("String(openBudget)").indexOf('moneyBlindBuilder()')>=0&&$("String(syncCollsFor)").indexOf("moneyJob")>=0);
$("state.session=__bh.sess;true");
$('demoRole("client")');
t('budget hide: homeowner is never money-blind', $('moneyBlindBuilder()')===false);
$('demoRole("subs")');
t('budget hide: crew is never money-blind', $('moneyBlindBuilder()')===false);
$('demoRole("builder")');
$("state.session=__bh.sess;state.activeId=__bh.act;delete window.__bh;true");
t('budget hide: back to the demo owner, card back', $('moneyBlindBuilder()')===false&&$("budgetCardHTML(P())").indexOf('openBudget()')>=0);

/* ════ 14p · PRACTICE PHOTOS STAY ON THE PHONE ════ */
S('practice-photos');
await $('(async()=>{'+
  'window.__puts=0;window.__paths=[];'+
  'window.firebase=window.firebase||{};'+
  'firebase.storage=function(){return{ref:function(path){return{put:function(){window.__puts++;window.__paths.push(path);return Promise.resolve();},getDownloadURL:function(){return Promise.resolve("https://files.example/x");}}}}};'+
  'var maps={photos:new Map(),docs:new Map()};'+
  'db={transaction:function(name){var m=name==="docs"?maps.docs:maps.photos;var tx={objectStore:function(){return{'+
    'put:function(v,k){m.set(k,v);},'+
    'get:function(k){var rq={};queueMicrotask(function(){rq.result=m.has(k)?m.get(k):undefined;if(rq.onsuccess)rq.onsuccess();});return rq;},'+
    'delete:function(k){m.delete(k);},'+
    'getAllKeys:function(){var rq={};queueMicrotask(function(){rq.result=Array.from(m.keys());if(rq.onsuccess)rq.onsuccess();});return rq;},'+
    'clear:function(){m.clear();}'+
  '};}};Object.defineProperty(tx,"oncomplete",{set:function(fn){queueMicrotask(fn);}});Object.defineProperty(tx,"onerror",{set:function(){}});return tx;}};'+
  'URL.createObjectURL=function(b){return "blob:sim/"+String(b);};URL.revokeObjectURL=function(){};'+
  'localStorage.setItem("plumb.uploadQueue",JSON.stringify([{kind:"photos",siteId:"p1",id:"old-practice"},{kind:"docs",siteId:"pmadeup",id:"old-doc",mode:"demo"}]));'+
  'Sync.mode="demo";Sync.on=true;Sync.db={};'+
  'CloudFiles.queue("photos","p1","ph-practice");'+
  'CloudFiles.queue("docs","pmadeup","doc-practice");'+
  'await CloudFiles.flush();'+
  'window.__demoQ=localStorage.getItem("plumb.uploadQueue");'+
  'window.__demoPuts=window.__puts;'+
  'var p=state.projects.find(function(x){return x.id==="p1";});'+
  'await idbPut("ph-reload","practice-bytes");'+
  'Object.keys(photoURLs).forEach(function(k){delete photoURLs[k];});'+
  'p.items.push({id:990001,photoId:"ph-reload",cap:"stays",sample:true});'+
  'await hydrateHousePhotos(p);'+
  'window.__reloaded=photoURLs["ph-reload"]||"";' +
  'window.__still=await idbGet("ph-reload");'+
  'p.items.pop();'+
  'await idbPut("ph-live","live-bytes");'+
  'await idbPutDoc("doc-live",{size:3});'+
  'var live=state.projects[0];'+
  'live.items.push({id:990002,photoId:"ph-live",cap:"live"});'+
  'live.docs=live.docs||[];live.docs.push({id:"d990",fileId:"doc-live"});'+
  'Sync.mode="live";CloudFiles._flushing=true;'+
  'CloudFiles.queue("photos","liveHouse1","ph-live");'+
  'CloudFiles.queue("docs","liveHouse1","doc-live");'+
  'window.__queued=localStorage.getItem("plumb.uploadQueue");'+
  'CloudFiles._flushing=false;'+
  'await CloudFiles.flush();'+
  'window.__liveQ=localStorage.getItem("plumb.uploadQueue");'+
  'window.__livePuts=window.__puts;'+
  'window.__livePaths=window.__paths.slice();'+
  'live.items.pop();live.docs.pop();'+
  'Sync.mode="demo";Sync.on=false;Sync.db=null;'+
'})()');
t('a waiting practice photo is dropped, not uploaded', $('__demoQ')==='[]' && $('__demoPuts')===0, $('__demoQ')+' puts='+$('__demoPuts'));
t('a practice photo survives reload from IndexedDB', $('__still')==='practice-bytes' && String($('__reloaded')).indexOf('blob:sim/')===0, $('__reloaded'));
t('a practice photo never reaches the uploader', JSON.parse($('__queued')||'[]').map(e=>e.id).sort().join(',')==='doc-live,ph-live' && String($("JSON.stringify(__livePaths)")).indexOf('demo/')<0, $('__queued'));
t('a live photo and a live document still upload', $('__livePuts')===2 && JSON.parse($("JSON.stringify(__livePaths)")).join(',')==='live/sites/liveHouse1/photos/ph-live,live/sites/liveHouse1/docs/doc-live', JSON.stringify($('__livePaths')));

await $('(async()=>{'+
  'window.__puts=0;window.__paths=[];CloudFiles._flushing=false;'+
  'await idbPut("ph-legacy","legacy-bytes");'+
  'state.projects.push({id:"legacyHouse",sample:false,items:[{id:1,photoId:"ph-legacy",cap:"legacy"}],docs:[]});'+
  'localStorage.setItem("plumb.uploadQueue",JSON.stringify([{kind:"photos",siteId:"legacyHouse",id:"ph-legacy"},{kind:"photos",siteId:"p1",id:"old-sample"},{kind:"photos",siteId:"practiceOnly",id:"ph-practice-old"}]));'+
  'Sync.mode="demo";Sync.on=true;Sync.db={};'+
  'CloudFiles.queue("photos","p2","ph-new-practice");'+
  'await CloudFiles.flush();'+
  'window.__held=localStorage.getItem("plumb.uploadQueue");'+
  'window.__heldPuts=window.__puts;'+
  'Sync.mode="live";'+
  'await CloudFiles.flush();'+
  'window.__legPaths=window.__paths.slice();'+
  'window.__legPuts=window.__puts;'+
  'window.__legQ=localStorage.getItem("plumb.uploadQueue");'+
  'state.projects=state.projects.filter(function(p){return p.id!=="legacyHouse";});'+
  'Sync.mode="demo";Sync.on=false;Sync.db=null;'+
'})()');
t('an old live photo survives a practice photo and is not uploaded yet', JSON.parse($('__held')||'[]').map(e=>e.id).sort().join(',')==='ph-legacy,ph-practice-old' && $('__heldPuts')===0, $('__held'));
t('that old live photo uploads once the real book is open', $('__legPuts')===1 && JSON.parse($("JSON.stringify(__legPaths)")).join(',')==='live/sites/legacyHouse/photos/ph-legacy' && $('__legQ')==='[]', JSON.stringify($('__legPaths'))+' '+$('__legQ'));

/* ════ 15 · ACTION-ORDER FUZZ ════ */
S('fuzz');
function mulberry32(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const PIDS=['p1','p2','p3','p4'];
const SUBS=$("JSON.stringify(state.projects.flatMap(p=>p.subs.map(s=>s.name)))");
const subNames=[...new Set(JSON.parse(SUBS))];
const ACTIONS=[
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");},
  r=>{asBuilder();$("go('log',document.querySelector('nav .tab')||document.createElement('div'))");},
  r=>{asBuilder();$('renderBuild()');},
  r=>{asBuilder();$('renderDocs()');},
  r=>{asBuilder();$('renderSelections&&renderSelections()');},
  r=>{$('calMonth=null');asBuilder();$('renderCal()');},
  r=>{asBuilder();$('calNav(1)');},
  r=>{asBuilder();$('openIdle&&openIdle()');},
  r=>{const p=PIDS[Math.floor(r()*4)];clientHTML(p,['home','progress','specs','docs'][Math.floor(r()*4)]);},
  r=>{const n=subNames[Math.floor(r()*subNames.length)];asSub(n);$('renderSubView()');},
  r=>{const n=subNames[Math.floor(r()*subNames.length)];const p=PIDS[Math.floor(r()*4)];try{subSiteHTML(n,p);}catch(e){throw new Error('subSite '+n+'/'+p+': '+e.message);}},
  r=>{asBuilder();const p=PIDS[Math.floor(r()*4)];$("state.activeId='"+p+"'");const st=['site','foundation','framing','final'][Math.floor(r()*4)];$("setStageWindow('"+p+"','"+st+"')");if(el('promptScrim').classList.contains('show')){if(r()<0.5)promptOK(new Date(Date.now()+864e5*Math.floor(r()*30)).toISOString().slice(0,10));else $('closePrompt()');if(el('promptScrim').classList.contains('show'))promptOK('');}},
  r=>{asBuilder();$("state.activeId='p3'");const i=Math.floor(r()*$("(state.projects.find(p=>p.id==='p3').docs||[]).length"));$('setDocAud('+i+',DOC_AUD_ORDER['+Math.floor(r()*4)+'])');},
  r=>{const b=$("JSON.stringify((state.projects[0].bookings||[]).map(x=>x.id))");const ids=JSON.parse(b);if(!ids.length)return;const id=ids[Math.floor(r()*ids.length)];asSub('Timberline Framing');$("bkSetStatus&&(state.projects[0].bookings.find(x=>x.id==='"+id+"')||0)&&svBkConfirm('p1','"+id+"')");},
  r=>{asClient('p1');const s=$("JSON.stringify((state.projects[0].selections||[]).map(x=>x.id))");const ids=JSON.parse(s);if(ids.length)$('simSignoff('+ids[Math.floor(r()*ids.length)]+')');},
  /* ── broadened catalogue (backlog): permits, inspections, concerns/ideas, modal bookings, invoice composer, wizard ── */
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");$('addPermit()');if(el('promptScrim').classList.contains('show')){if(r()<0.7)promptOK('Fuzz Permit '+Math.floor(r()*1e4));else $('closePrompt()');}},
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");const n=$("(P().permits||[]).length");if(n)$("setPermit("+Math.floor(r()*n)+",'"+['Not started','Applied','Approved','Issued','Closed'][Math.floor(r()*5)]+"')");},
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");$("cycleInspection('"+['site','foundation','roughin','rough_elec'][Math.floor(r()*4)]+"')");},
  r=>{const p=PIDS[Math.floor(r()*4)];asClient(p);$("state.activeId='"+p+"'");$('renderClient()');$('openConcern()');const e=el('cNote');if(e)e.value=r()<0.8?('Fuzz concern '+Math.floor(r()*1e4)):'';$('concernPhotoId=null');$('submitConcern()');$('closeConcern()');},
  r=>{const p=PIDS[Math.floor(r()*4)];asClient(p);$("state.activeId='"+p+"'");$('renderClient()');$('openIdea()');const e=el('iNote');if(e)e.value='Fuzz idea '+Math.floor(r()*1e4);$('submitIdea()');$('closeIdea()');},
  r=>{asBuilder();$('calMonth=null');$('renderCal()');$('openBk()');const p=PIDS[Math.floor(r()*4)];$("document.getElementById('bkSite').value='"+p+"'");$("bkFillSubs('"+p+"')");const os=JSON.parse($("JSON.stringify([...document.getElementById('bkSub').options].map(o=>o.value).filter(Boolean))"));if(!os.length){$('closeBk()');return;}$("document.getElementById('bkSub').value="+JSON.stringify(os[Math.floor(r()*os.length)]));const s=Date.now()+Math.floor(r()*30)*864e5;setVal('bkStart',new Date(s).toISOString().slice(0,10));setVal('bkEnd',new Date(s+Math.floor(r()*5)*864e5).toISOString().slice(0,10));setVal('bkNote','fz');$('bkSave()');},
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");$('invCompose()');setVal('invTitle2','Fuzz inv');setVal('invExLabel','Fuzz line');setVal('invExAmount',String(1+Math.floor(r()*900)));$('invSave('+(r()<0.5)+')');$("invMode='list'");},
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");$('openCostLine()');setVal('clLabel','Fz line '+Math.floor(r()*1e4));setVal('clBudget',String(1000+Math.floor(r()*90000)));$('saveCostLine()');$('closeCostLine()');},
  r=>{asBuilder();$("state.activeId='"+PIDS[Math.floor(r()*4)]+"'");$('openCostActual()');setVal('caAmount',String(Math.floor(r()*50000)));$("setCaKind('"+(0.5>0.4?'spent':'committed')+"')");const ls=JSON.parse($("JSON.stringify(costLines(P()).map(l=>l.id))"));if(ls.length&&r()<0.8)$("document.getElementById('caLine').value="+JSON.stringify(ls[Math.floor(r()*ls.length)]));$("document.getElementById('caPayeeSel').value='__other'");$('caPayeeChange()');setVal('caPayee','Fz Co');$('saveCostActual()');$('closeCostActual()');},
  r=>{if($('state.projects.length')>=16)return;asBuilder();$('openNewSite()');setVal('nsName','Fz '+Math.floor(r()*1e5));setVal('nsStreet',Math.floor(r()*999)+' Fuzz Way');setVal('nsCity','Fuzzton');$('saveNewSite()');},
];
const drainM=r=>{for(let g=0;g<4;g++){let acted=false;
  if(el('promptScrim').classList.contains('show')){if(r()<0.5)promptOK(new Date(Date.now()+864e5).toISOString().slice(0,10));else $('closePrompt()');acted=true;}
  if(el('confirmScrim').classList.contains('show')){$(r()<0.6?'ocConfirm()':'ocCancel()');acted=true;}
  if(!acted)break;}};
const SEQS=200,LEN=12;   /* ritual default ~30s; raise to 400+ for feature builds */let fuzzFail=null;
for(let i=0;i<SEQS&&!fuzzFail;i++){
  const r=mulberry32(0x51ab1e+i);
  for(let k=0;k<LEN;k++){
    const ai=Math.floor(r()*ACTIONS.length);
    try{ACTIONS[ai](r);drainM(r);}catch(e){fuzzFail='seq '+i+' step '+k+' action '+ai+': '+e.message;break;}
    if(w.__thrown.length){fuzzFail='seq '+i+' step '+k+' action '+ai+' async: '+w.__thrown[0];break;}
  }
  // invariant spot-check each sequence
  const L=JSON.parse($("JSON.stringify(billingSummary(state.projects.find(p=>p.id==='p3')))"));
  if(Math.abs(L.net-(L.billed+L.unbilled))>0.01||Math.abs(L.out-$("clientLedger(state.projects.find(p=>p.id==='p3')).out"))>0.01){fuzzFail='seq '+i+' ledger identity broke: '+JSON.stringify(L);break;}
}
t(SEQS+' random sequences × '+LEN+' actions, no crash, invariants hold',!fuzzFail,fuzzFail);

/* ════ N-4 EMULATOR GUARD: ?emu=1 only works on localhost ════ */
(function(){
  const a=SRC.indexOf('var _emuCache=null;'),b=SRC.indexOf('var _emuWired=false;');
  if(a<0||b<0){t('emulator hook present',false,'hook not found');return;}
  const code=SRC.slice(a,b);
  function emuFor(host,search,stored){
    const store={};if(stored)store['plumb.emu']='1';
    const ss={getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v);},removeItem:k=>{delete store[k];}};
    return new Function('location','sessionStorage','URLSearchParams',code+';return emuOn();')({hostname:host,search:search},ss,URLSearchParams);
  }
  t('emu: on for localhost ?emu=1',emuFor('localhost','?emu=1')===true);
  t('emu: on for 127.0.0.1 ?emu=1',emuFor('127.0.0.1','?demo=1&emu=1')===true);
  t('emu: off on siteplumb.com even with ?emu=1',emuFor('siteplumb.com','?emu=1')===false);
  t('emu: off on siteplumb.com even if the tab remembered it',emuFor('siteplumb.com','',true)===false);
  t('emu: off on lookalike hosts',emuFor('localhost.siteplumb.com','?emu=1')===false&&emuFor('anespresso.github.io','?emu=1')===false);
  t('emu: off on localhost without the flag',emuFor('localhost','')===false);
  t('emu: ?emu=0 turns it off on localhost',emuFor('localhost','?emu=0',true)===false);
  t('emu: App Check is skipped only in emulator mode',/function appCheckKey\(\)\{if\(emuOn\(\)\)return null;/.test(SRC));
  t('emu: every initializeApp is followed by emuWire()',(SRC.match(/firebase\.initializeApp\(/g)||[]).length===(SRC.match(/firebase\.initializeApp\([^;]*\);emuWire\(\);/g)||[]).length);
  t('emu: running app is not in emulator mode',$("emuOn()")===false);
})();

/* ════ RELEASE C · Money due + one house header (2.446.0) ════ */
S('money-due');
(function(){
  const fake="{id:'zz',name:'Due Test',street:'1 Due St',selections:[{id:901,cat:'Tile',item:'Upgrade',price:5000,status:'selected'}],invoices:[{id:'i1',no:'INV-001',status:'sent',total:3000,payments:[{amount:1000}]}],payments:[],costs:[]}";
  const html=$("moneyTotHTML("+fake+")");
  const b=JSON.parse($("JSON.stringify(billingSummary("+fake+"))"));
  t('money: fixture has charges not on an invoice',b.unbilled>0.005&&b.billed>0.005,JSON.stringify(b));
  t('money: due = invoiced minus received on those invoices',b.balanceDue===b.billed-b.invPaid&&b.balanceDue===2000,JSON.stringify(b));
  t('money: Money shows $2,000 due, not the uninvoiced total',/\$2,000(\.00)? due/.test(html)&&!/\$4,000(\.00)? due/.test(html),html.slice(-400));
  t('money: paid on invoices is the invoice payments, so the row adds up',/\$3,000(\.00)? invoiced<\/div><div class="row-sub">\$1,000(\.00)? paid on invoices/.test(html.replace(/<\/?span[^>]*>/g,'')),html.slice(-400));
  t('money: uninvoiced charges get their own line',/\$2,000(\.00)? not yet invoiced/.test(html),html.slice(-400));
  t('money: no uninvoiced line when everything is invoiced',!/not yet invoiced/.test($("moneyTotHTML({id:'zy',name:'x',selections:[{id:902,price:3000}],invoices:[{id:'i2',status:'sent',total:3000,payments:[]}],payments:[],costs:[]})")));
  t('money: old due (net minus all payments) is gone',SRC.indexOf('const owed=Math.max(0,bill.out)')<0&&SRC.indexOf('const owed=bill.balanceDue')>=0);
})();
(function(){
  t('header: crew header has no Sign out',(function(){const h=SRC.split('id="subview"')[1].split('id="svBody"')[0];return h.indexOf('logout()')<0&&h.indexOf('Sign out')<0;})());
  t('header: homeowner header has no Sign out',(function(){const h=SRC.split('id="clientview"')[1].split('id="clBody"')[0];return h.indexOf('logout()')<0&&h.indexOf('Sign out')<0;})());
  t('header: crew and homeowner keep the Settings gear',SRC.split('id="subview"')[1].split('id="svBody"')[0].indexOf('openSettings()')>=0&&SRC.split('id="clientview"')[1].split('id="clBody"')[0].indexOf('openSettings()')>=0);
  t('header: crew back to the list is one word',SRC.indexOf("'Your houses'}</button>")<0&&SRC.indexOf("backHouse?'House':'Houses'")>=0);
  t('header: inside a house the wordmark steps aside for the address',SRC.indexOf('header:has(> #backBtn.show) .brand{display:none;}')>=0);
})();

/* ════ RELEASE D · invite codes, invite previews, one code one person (2.447.0) ════ */
S('release-d');
(function(){
  /* N-1: stronger codes */
  const codes=JSON.parse($("JSON.stringify(Array.from({length:400},function(){return genInviteCode();}))"));
  t('codes: PB- plus 10 characters from the unambiguous alphabet',codes.every(c=>/^PB-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/.test(c)),codes.slice(0,3).join(' '));
  t('codes: never 0, O, 1 or I',codes.every(c=>!/[01OI]/.test(c.slice(3))));
  t('codes: 400 in a row, no repeats',new Set(codes).size===codes.length);
  t('codes: the alphabet is 32 letters, so no letter is favored',$("INVITE_ALPHABET.length")===32&&new Set($("INVITE_ALPHABET").split('')).size===32);
  t('codes: drawn from crypto.getRandomValues, not Math.random',$("String(genInviteCode)").indexOf('crypto.getRandomValues')>=0&&$("String(genInviteCode)").indexOf('Math.random')<0);
  t('codes: the generator really uses the crypto draw',$("(function(){var g=crypto.getRandomValues;crypto.getRandomValues=function(a){for(var i=0;i<a.length;i++)a[i]=i*8+1;return a;};try{return genInviteCode();}finally{crypto.getRandomValues=g;}})()")==='PB-3BKT3BKT3B');
  t('codes: every letter can come up',(function(){const seen=new Set();codes.forEach(c=>c.slice(3).split('').forEach(x=>seen.add(x)));return seen.size===32;})());
  t('codes: old 7-character codes still redeem (exact lookup, no length gate)',$("String(redeemInvite)").indexOf(".doc(code).get()")>=0&&!/code\.length/.test($("String(redeemInvite)")));
  t('codes: both code fields say the code starts with PB-',SRC.indexOf('PB-XXXXXXX')<0&&(SRC.match(/placeholder="Invite code \(starts with PB-\)"/g)||[]).length===2);
})();
(function(){
  /* Option B: the preview doc holds exactly two fields */
  const f=JSON.parse($("(function(){var k='plumb.orgPrefs',o=localStorage.getItem(k);localStorage.setItem(k,JSON.stringify({company:'Calder Homes'}));try{return JSON.stringify(invitePreviewFields({id:'p1',street:'12 Elm St',name:'Elm',members:{a:'builder'},invites:[{code:'X'}]}));}finally{if(o===null)localStorage.removeItem(k);else localStorage.setItem(k,o);}})()"));
  t('preview: only the builder name and the street',Object.keys(f).sort().join(',')==='builder,street'&&f.builder==='Calder Homes'&&f.street==='12 Elm St',JSON.stringify(f));
  t('preview: a team invite carries no street',JSON.parse($("JSON.stringify(invitePreviewFields(null))")).street==='');
  t('preview: written right after the invite, for houses and teams',$("String(createInvite)").indexOf('writeInvitePreview(code,p)')>$("String(createInvite)").indexOf("collection('invites').doc(code).set(")&&$("String(mintTeamInvite)").indexOf('writeInvitePreview(code,null)')>$("String(mintTeamInvite)").indexOf("collection('invites').doc(code).set("));
  t('preview: dropped when the invite is revoked',$("String(revokeInvite)").indexOf('dropInvitePreview(code)')>$("String(revokeInvite)").indexOf('revoked:true'));
  t('preview: taking a crew or homeowner off a house closes the code in the cloud',$("String(removeSub)").indexOf('cloudCloseInvite(inv.code)')>=0&&$("String(removeHomeownerMember)").indexOf('cloudCloseInvite(inv.code)')>=0&&$("String(cloudCloseInvite)").indexOf('revoked:true')>=0&&$("String(cloudCloseInvite)").indexOf('dropInvitePreview(code)')>=0);
  t('preview: the line sits above the email field',SRC.indexOf('id="laInvitePreview"')>0&&SRC.indexOf('id="laInvitePreview"')<SRC.indexOf('id="laEmail"'));
  t('preview: words for each shape',$("invPreviewText({builder:'Calder Homes',street:'12 Elm St'})")==='Calder Homes invited you to 12 Elm St.'&&$("invPreviewText({builder:'',street:'12 Elm St'})")==='You\u2019re invited to 12 Elm St.'&&$("invPreviewText({builder:'Calder Homes',street:''})")==='Calder Homes invited you.'&&$("invPreviewText({})")==='');
})();
await $('(async()=>{'+
  'var oDb=Sync.db,oOn=Sync.on,oSess=state.session,oCD=confirmDelete;window.__rd={reads:[],ops:[],auth:0};'+
  'var fake={collection:function(c){return{doc:function(id){return{'+
    'get:function(){window.__rd.reads.push(c+"/"+id);return Promise.resolve(c==="invitePreviews"&&id==="PB-ABCDEFGHJK"?{exists:true,data:function(){return{builder:"Calder Homes",street:"12 Elm St"};}}:{exists:false,data:function(){return{};}});},'+
    'set:function(v,o){window.__rd.ops.push(["set",c+"/"+id,JSON.stringify(v)]);return Promise.resolve();},'+
    'delete:function(){window.__rd.ops.push(["delete",c+"/"+id]);return Promise.resolve();}'+
  '};}};}};'+
  'try{'+
    'state.session=null;Sync.db=fake;'+
    'var inp=document.getElementById("laInvite");var oInp=inp.value;'+
    'inp.value="pb-abcdefghjk";syncInviteSignupChrome();'+
    'await new Promise(function(r){setTimeout(r,60);});'+
    'var pe=document.getElementById("laInvitePreview");'+
    'window.__rd.shown=pe.textContent;window.__rd.disp=pe.style.display;'+
    'inp.value="PB-NOPREVIEW2";syncInviteSignupChrome();'+
    'await new Promise(function(r){setTimeout(r,60);});'+
    'window.__rd.gone=pe.style.display;'+
    'inp.value=oInp;syncInviteSignupChrome();'+
    'Sync.on=true;window.__rd.ops=[];'+
    'confirmDelete=function(o){return o.onConfirm();};'+
    'await revokeInvite("PB-REVOKE234");'+
    'await new Promise(function(r){setTimeout(r,10);});'+
    'window.__rd.revokeOps=window.__rd.ops.slice();window.__rd.ops=[];'+
    'await writeInvitePreview("PB-WRITE2345",{street:"9 Oak Ave"});'+
    'window.__rd.writeOps=window.__rd.ops.slice();'+
  '}finally{Sync.db=oDb;Sync.on=oOn;state.session=oSess;confirmDelete=oCD;}'+
'})()');
(function(){
  const r=JSON.parse($("JSON.stringify(window.__rd)"));
  t('preview: read by exact code before sign-in, shown on the join screen',r.shown==='Calder Homes invited you to 12 Elm St.'&&r.disp!=='none',JSON.stringify(r).slice(0,200));
  t('preview: the join screen reads only invitePreviews, never invites',r.reads.length>0&&r.reads.every(x=>x.indexOf('invitePreviews/')===0),r.reads.join(','));
  t('preview: no preview, no line',r.gone==='none');
  t('preview: revoke writes revoked, then deletes the preview',r.revokeOps.length===2&&r.revokeOps[0][0]==='set'&&r.revokeOps[0][1]==='invites/PB-REVOKE234'&&r.revokeOps[1][0]==='delete'&&r.revokeOps[1][1]==='invitePreviews/PB-REVOKE234',JSON.stringify(r.revokeOps));
  t('preview: the doc written holds builder and street only',r.writeOps.length===1&&r.writeOps[0][1]==='invitePreviews/PB-WRITE2345'&&Object.keys(JSON.parse(r.writeOps[0][2])).sort().join(',')==='builder,street',JSON.stringify(r.writeOps));
})();
/* N-2: one code, one person, on the joiner's side */
await $('(async()=>{'+
  'var oFb=window.firebase;window.__n2={};'+
  'function mk(inv,mineExists,batchFails){var log=[];var db={log:log,'+
    'collection:function(c){return{doc:function(id){var ref={path:c+"/"+id,'+
      'get:function(){if(c==="invites")return Promise.resolve({exists:!!inv,data:function(){return inv;}});return Promise.resolve({exists:false});},'+
      'collection:function(sc){return{doc:function(u){return{path:c+"/"+id+"/"+sc+"/"+u,get:function(){return Promise.resolve({exists:mineExists});},set:function(v){log.push("set "+c+"/"+id+"/"+sc+"/"+u);return Promise.resolve();}};}};}};return ref;}};},'+
    'batch:function(){var ops=[];return{update:function(r,v){ops.push("update "+r.path+" "+JSON.stringify(Object.keys(v)));},set:function(r,v){ops.push("set "+r.path);},commit:function(){if(batchFails){var e=new Error("denied");e.code="permission-denied";return Promise.reject(e);}ops.forEach(function(o){log.push("batch "+o);});return Promise.resolve();}};}'+
  '};return db;}'+
  'async function run(inv,mineExists,batchFails){var db=mk(inv,mineExists,batchFails);var msg="";'+
    'window.firebase={apps:[1],firestore:function(){return db;}};'+
    'var r=await redeemInvite("PB-N2TESTCODE",{uid:"uJ",name:"Jo",email:"jo@x.test"},function(m){msg=m;});'+
    'return {ok:!!(r&&r.code),msg:msg,log:db.log};}'+
  'try{'+
    'window.__n2.used=await run({role:"client",siteId:"p1",claimed:true},false,false);'+
    'window.__n2.fresh=await run({role:"client",siteId:"p1"},false,false);'+
    'window.__n2.mine=await run({role:"client",siteId:"p1",claimed:true},true,false);'+
    'window.__n2.oldRules=await run({role:"sub",siteId:"p1"},false,true);'+
  '}finally{window.firebase=oFb;}'+
'})()');
(function(){
  const n=JSON.parse($("JSON.stringify(window.__n2)"));
  t('one code: a used code is refused in plain words',!n.used.ok&&n.used.msg==='That code was already used. Ask your builder for a new one.'&&n.used.log.length===0,JSON.stringify(n.used));
  t('one code: the first person marks the code used in the same write as the claim',n.fresh.ok&&n.fresh.log.length===2&&n.fresh.log[0]==='batch update invites/PB-N2TESTCODE ["claimed","claimedAt"]'&&n.fresh.log[1]==='batch set invites/PB-N2TESTCODE/claims/uJ',JSON.stringify(n.fresh.log));
  t('one code: the same person on another phone gets back in, no new write',n.mine.ok&&n.mine.log.length===0,JSON.stringify(n.mine));
  t('one code: under the old rules the plain claim still goes through',n.oldRules.ok&&n.oldRules.log.length===1&&n.oldRules.log[0]==='set invites/PB-N2TESTCODE/claims/uJ',JSON.stringify(n.oldRules));
})();

/* ════ RELEASE E · one stacking rule for sheets, guest no-signal retry (2.448.0) ════ */
S('release-e');
t('stack: one observer stacks every sheet, no hand-assigned 210s left',SRC.indexOf('function sheetStack')>=0&&SRC.indexOf("style.zIndex='210'")<0);
$("(function(){try{openSettings();openLegal();}catch(e){window.__stackErr=String(e);}})()");
await new Promise(r=>setTimeout(r,0));
(function(){
  const st=JSON.parse($("JSON.stringify({err:window.__stackErr||'',z:document.getElementById('legalScrim').style.zIndex,mark:document.getElementById('legalScrim').dataset.zStack||'',settings:document.getElementById('settingsScrim').classList.contains('show')})"));
  t('stack: a sheet opened over Settings is lifted above it',!st.err&&st.settings&&st.mark==='1'&&Number(st.z)>0,JSON.stringify(st));
  $("(function(){try{document.getElementById('legalScrim').classList.remove('show');closeSettings();}catch(e){}})()");
})();
await new Promise(r=>setTimeout(r,0));
t('stack: closing the sheet drops its lift',$("document.getElementById('legalScrim').style.zIndex===''&&!document.getElementById('legalScrim').dataset.zStack"));
(function(){
  const PH=fs.readFileSync(path.join(__dirname,'p.html'),'utf8');
  t('guest no signal: the words live in one place',(PH.match(/Your answer didn't go through/g)||[]).length===1&&PH.indexOf('var GP_TRY_AGAIN="Try again"')>=0);
  t('guest no signal: Try again re-runs the same load',PH.indexOf('function noSignal(retry)')>=0&&PH.indexOf('fail("This link needs a connection to open. Get a bar of signal and tap Try again.",load)')>=0);
})();

/* ════ RELEASE F · wording pass (2.449.0) ════ */
S('release-f');
t('wording: homeowner packet speaks homeowner, builder packet unchanged',$("(function(){const keep=state.session;const p=state.projects.find(x=>x.id==='p8');state.session={role:'client',site:'p8',name:'Jordan'};const h=packetHTML(p,'framing');state.session={role:'builder',name:'You'};const b=packetHTML(p,'framing');state.session=keep;return h.indexOf('install packet')<0&&h.indexOf('Ready for the crew')>=0&&h.indexOf('Ready for this trade')<0&&h.indexOf('<b>Not approved yet.</b> The crew shouldn')>=0&&h.indexOf('Do not install')<0&&b.indexOf('Framing install packet')>=0&&b.indexOf('Ready for this trade')>=0&&b.indexOf('<b>Do not install.</b>')>=0;})()"));
t('wording: homeowner specs-changed banner and approved state',SRC.indexOf("<b>Specs changed,</b> so the final OK was cleared. Review and approve again. The crew shouldn\\u2019t start until you and your builder have both approved.")>=0&&SRC.indexOf("'\u2713 Approved':'Approve'")>=0);
t('wording: no console.log left in the app',!/console\.log\(/.test(SRC));
t('demo builder is the example company contractor, not a placeholder', SRC.indexOf("name:'Demo Builder'")<0&&(SRC.match(/setSession\(\{role:'builder',name:EMPLOYEES\[0\]\.name\}\)/g)||[]).length===2&&$("EMPLOYEES[0].role")==='Builder');
t('wording: the demo header does not repeat the role',(function(){$("(function(){try{Data.setSession({role:'builder',name:'Demo Builder'});renderOverview();}catch(e){}})()");return $("document.getElementById('ovWho').textContent")==='Demo Builder';})());
t('wording: the crew packet door leads the house, one dates block',(function(){const f=$("String(renderSubView)");return f.indexOf('id=\"svPacket\"')>=0&&f.indexOf('id=\"svPacket\"')<f.indexOf('subCapture(')&&f.indexOf('Next on this house')<0;})());

/* ════ PACKET LINK · Text this link on a live house (2.453.0) ════
   Peter, iPhone, 2026-10-04: "Could not create the link - check your
   connection" on good wifi. The create is now made by the signed-in account,
   a refused first write is retried, and every failure logs its code. */
S('packet-link');
await $('(async()=>{'+
  'var oFb=window.firebase,oT=window.toast,oM=localStorage.getItem("plumb.mode"),oS=Sync.uid;window.__pl={};'+
  'function run(o){var sets=[],toasts=[];var n=0;'+
    'window.toast=function(m){toasts.push(String(m));};'+
    'var db={collection:function(c){return{doc:function(id){return{set:function(v){n++;sets.push({path:c+"/"+id,v:JSON.parse(JSON.stringify(v))});'+
      'if(n<=o.deny){var e=new Error("Missing or insufficient permissions.");e.code="permission-denied";return Promise.reject(e);}return Promise.resolve();}};}};}};'+
    'window.firebase=o.noSdk?undefined:{apps:[1],firestore:function(){return db;},auth:function(){return{currentUser:o.uid?{uid:o.uid,isAnonymous:!!o.anon}:null,onAuthStateChanged:function(){return function(){};},signOut:function(){return Promise.resolve();}};}};'+
    'var oSes=state.session;if(o.ses)state.session=Object.assign({},oSes,{auth:{uid:"uSaved",provider:"firebase"}});'+
    'if(o.ses)localStorage.setItem("plumb.liveAuth",JSON.stringify({provider:"firebase",email:"peter@example.com",uid:"uSaved",name:"Peter"}));'+
    'localStorage.setItem("plumb.mode","real");Sync.uid="uStale";window.__pkRetryMs=0;localStorage.removeItem("plumb.errors");'+
    'var p=state.projects.find(function(x){return x.id==="p1";});var b=(p.bookings||[]).find(function(x){return x.trade==="concrete";});'+
    'b.pkToken=null;var oEnd=b.end;if(o.endStr)b.end=o.endStr;'+
    'sendGuestPacket(p.id,b.id);gpApproveSend();'+
    'return new Promise(function(res){setTimeout(function(){var errs=[];try{errs=JSON.parse(localStorage.getItem("plumb.errors")||"[]").map(function(x){return x.m;});}catch(e){}'+
      'var tk=b.pkToken||null;b.end=oEnd;b.pkToken=null;b.pkSent=null;'+
      'var cs=document.getElementById("confirmScrim");var prompt=!!(cs&&cs.classList.contains("show"))?{title:document.getElementById("ocTitle").textContent,body:document.getElementById("ocBody").textContent,ok:document.getElementById("ocGo").textContent,no:document.getElementById("ocCancel").textContent}:null;'+
      'var pill=(document.getElementById("hdrSync")||{}).textContent||"";var lost=!!Sync.lost;'+
      'if(prompt&&o.ses){try{ocConfirm();}catch(e){}}'+
      'var lg=document.getElementById("login");var login=!!(lg&&!lg.classList.contains("hide"));var le=document.getElementById("laErr");var laerr=le&&le.style.display!=="none"?le.textContent:"";'+
      'if(o.ses){state.session=oSes;localStorage.removeItem("plumb.liveAuth");Sync.lost=false;try{setSync("local");}catch(e){}if(cs)cs.classList.remove("show");if(lg)lg.classList.add("hide");try{setChrome(false);}catch(e){}}'+
      'res({sets:sets,toasts:toasts,tok:tk,errs:errs,login:login,laerr:laerr,prompt:prompt,pill:pill,lost:lost});},o.wait||300);});}'+
  'try{'+
    'window.__pl.retry=await run({uid:"uAuth",deny:1});'+
    'window.__pl.denied=await run({uid:"uAuth",deny:9});'+
    'window.__pl.noauth=await run({uid:"",deny:0,wait:4400});'+
    'window.__pl.strEnd=await run({uid:"uAuth",deny:0,endStr:"2026-10-11"});'+
    'window.__pl.lost=await run({uid:"",deny:0,wait:4400,ses:true});'+
    'window.__pl.anon=await run({uid:"uAnon",anon:true,deny:0,wait:4400,ses:true});'+
    'window.__pl.nosdk=await run({noSdk:true,deny:0});'+
  '}finally{window.firebase=oFb;window.toast=oT;Sync.uid=oS;if(oM==null)localStorage.removeItem("plumb.mode");else localStorage.setItem("plumb.mode",oM);'+
    'try{closeGuestPreview();closeInfo&&closeInfo();}catch(e){}}'+
'})()');
(function(){
  const r=JSON.parse($("JSON.stringify(window.__pl)"));
  const bad=x=>x.toasts.some(m=>m.indexOf('Could not create the link')===0);
  t('packet link: a first refused create is retried and the link is made',r.retry.sets.length===2&&!!r.retry.tok&&!bad(r.retry),JSON.stringify({n:r.retry.sets.length,tok:r.retry.tok,t:r.retry.toasts}));
  t('packet link: the packet is created by the signed-in account, not a remembered uid',r.retry.sets.every(x=>x.v.createdBy==='uAuth'&&x.v.resp===null)&&r.retry.sets[0].path.indexOf('packets/pk')===0,JSON.stringify(r.retry.sets.map(x=>x.v.createdBy)));
  t('packet link: a create still refused says so, and the error code is logged',r.denied.sets.length===3&&!r.denied.tok&&r.denied.toasts.indexOf('Could not create the link \u2014 check your connection')>=0&&r.denied.errs.some(m=>m.indexOf('packet create permission-denied')===0&&m.indexOf('auth yes')>0),JSON.stringify({n:r.denied.sets.length,e:r.denied.errs}));
  t('packet link: no signed-in account, no write, and it is logged',r.noauth.sets.length===0&&!r.noauth.tok&&r.noauth.toasts.indexOf('Connecting \u2014 try again in a moment')>=0&&r.noauth.errs.some(m=>m.indexOf('no signed-in account')>=0),JSON.stringify(r.noauth));
  /* 2.454.0 · Peter, iPhone home-screen app, 2026-10-04 11:41 ET: 'Connecting - try
     again in a moment' on 2.453.0. The app kept its saved account session while
     Firebase had no account (sync down too); waiting never fixes that. */
  const conn=x=>x.toasts.indexOf('Connecting \u2014 try again in a moment')>=0;
  const PROMPT={title:'Sign in again',body:'You\u2019ve been signed out. Your work is safe here and goes to your account when you sign in.',ok:'Sign in',no:'Not now'};
  const isPrompt=x=>!!x.prompt&&JSON.stringify(x.prompt)===JSON.stringify(PROMPT);
  t('packet link: app signed in but Firebase lost the account: no Connecting, the sign-in-again prompt opens',r.lost.sets.length===0&&!conn(r.lost)&&isPrompt(r.lost),JSON.stringify({t:r.lost.toasts,p:r.lost.prompt}));
  t('packet link: Sign in on the prompt goes straight to the existing sign-in',r.lost.login&&r.lost.laerr==='You\u2019ve been signed out. Enter your password to sign back in.',JSON.stringify({login:r.lost.login,e:r.lost.laerr}));
  t('packet link: the sync pill keeps saying Sign in again',r.lost.lost&&r.lost.pill==='Sign in again',JSON.stringify({lost:r.lost.lost,pill:r.lost.pill}));
  t('packet link: the lost account is logged as its own case in the bug report',r.lost.errs.some(m=>m.indexOf('packet create: account sign-in not restored')===0&&m.indexOf('firebase user none')>0&&m.indexOf('app session account')>0)&&r.lost.errs.some(m=>m.indexOf('Account session lost on this device')===0),JSON.stringify(r.lost.errs));
  t('packet link: an anonymous Firebase user is not the account: same prompt, no write as anon',r.anon.sets.length===0&&!conn(r.anon)&&isPrompt(r.anon)&&r.anon.errs.some(m=>m.indexOf('firebase user anon')>0),JSON.stringify({n:r.anon.sets.length,t:r.anon.toasts}));
  t('packet link: Firebase not loaded logs its own case (db null)',r.nosdk.sets.length===0&&conn(r.nosdk)&&r.nosdk.errs.some(m=>m.indexOf('packet create: firebase not ready (db null)')===0&&m.indexOf('sdk no')>0),JSON.stringify(r.nosdk.errs));
  t('packet link: expires goes up as a whole number even from a text end date',r.strEnd.sets.length===1&&Number.isSafeInteger(r.strEnd.sets[0].v.expires)&&r.strEnd.sets[0].v.expires>Date.now(),JSON.stringify(r.strEnd.sets.map(x=>x.v.expires)));
})();

/* ════ ACCOUNT LOST · sync down because Firebase lost the sign-in (2.454.0) ════
   The app keeps its saved session; Firebase has no account. Sync cannot connect
   and nothing a person asks for can reach the cloud until they sign in again. */
S('account-lost');
(function(){
  const r=JSON.parse($("(function(){var o={ses:state.session,t:window.toast,mode:localStorage.getItem('plumb.mode'),err:Sync.err,on:Sync.on};var toasts=[];var out={};"+
    "function prompt(){var cs=document.getElementById('confirmScrim');return cs&&cs.classList.contains('show')?document.getElementById('ocTitle').textContent:'';}"+
    "function reset(){try{Sync.lost=false;document.getElementById('confirmScrim').classList.remove('show');}catch(e){}toasts.length=0;}"+
    "try{window.toast=function(m){toasts.push(String(m));};localStorage.setItem('plumb.mode','real');state.session=Object.assign({},o.ses,{auth:{uid:'uSaved',provider:'firebase'}});Sync.on=false;Sync.err='account sign-in not restored yet';"+
    "reset();try{createInvite('client');}catch(e){out.invErr=String(e);}out.invite={prompt:prompt(),toasts:toasts.slice()};"+
    "reset();Sync.lost=true;setSync('synced');out.pill={hdr:(document.getElementById('hdrSync')||{}).textContent,cls:(document.getElementById('hdrSync')||{}).className,ov:(document.getElementById('ovSync')||{}).textContent,ovCls:(document.getElementById('ovSync')||{}).className};"+
    "var wb=document.getElementById('devSyncStatus');if(wb){devSyncStatusText();out.wb=wb.textContent;}"+
    "document.getElementById('hdrSync').click();out.tap=prompt();"+
    "reset();Sync.lost=true;syncOnResume();out.resume=prompt();"+
    "reset();Sync.lost=true;Sync.on=true;Sync.db=Sync.db||{};var ok=true;try{clearAccountLost();}catch(e){ok=false;}Sync.on=false;setSync('local');out.cleared={ok:ok,lost:!!Sync.lost,hdr:(document.getElementById('hdrSync')||{}).textContent};"+
    "reset();state.session=o.ses;Sync.err='account sign-in not restored yet';out.noAccount=!!(typeof markAccountLost==='function'&&markAccountLost('x'));"+
    "}catch(e){out.err=String(e&&e.message||e);}finally{reset();window.toast=o.t;state.session=o.ses;Sync.err=o.err;Sync.on=o.on;if(o.mode==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',o.mode);try{setSync('local');}catch(e){}}"+
    "return JSON.stringify(out);})()"));
  t('account lost: a cloud write (invite) opens the sign-in-again prompt, not Connect sync first',!r.err&&r.invite&&r.invite.prompt==='Sign in again'&&r.invite.toasts.indexOf('Connect sync first (workbench)')<0,JSON.stringify(r.invite||r.err));
  t('account lost: the sync pill says Sign in again, in clay, on every pill',!!r.pill&&r.pill.hdr==='Sign in again'&&/\blost\b/.test(r.pill.cls)&&r.pill.ov==='Sign in again'&&/c-clay/.test(r.pill.ovCls),JSON.stringify(r.pill));
  t('account lost: tapping the pill opens the prompt',r.tap==='Sign in again',r.tap);
  t('account lost: Workbench says why sync is down',!r.wb||r.wb==='Not connected. You\u2019ve been signed out. Sign in again to keep saving to your account.',r.wb);
  t('account lost: coming back to the app asks again',r.resume==='Sign in again',r.resume);
  t('account lost: when sync connects the state clears',!!r.cleared&&r.cleared.ok&&!r.cleared.lost&&r.cleared.hdr!=='Sign in again',JSON.stringify(r.cleared));
  t('account lost: never raised for a device with no saved account',r.noAccount===false,String(r.noAccount));
  t('account lost: the app-open refusal marks it at once (no waiting for a second retry)',/account sign-in not restored\/\.test\(this\.err\)&&markAccountLost\('app open'\)/.test($("String(Sync._init)")));
})();

/* ════ R-1 ALLOWANCES · PR 1 (2.455.0) ════
   cost = the chosen item's price to the homeowner, never the builder's cost.
   overage = max(0, cost - allowance) waits for the homeowner and stays out of
   Contract and left; under the allowance is a credit when the house credits
   unused allowances (default on). Plain upgrades and old totals never move. */
S('allowances');
(function(){
  /* (f) first, before anything here touches a house: every demo total equals the
     pre-R-1 formula (every selection price counts, approved or not). */
  const f=JSON.parse($("JSON.stringify(state.projects.map(function(p){var n=0;(p.selections||[]).forEach(function(s){n+=Number(s.price)||0;});var ex=_siteExtraCharges(p);var b=billingSummary(p);"+
    "return {id:p.id,old:n+ex.ups+ex.crs,net:b.net,out:b.out,paid:b.paid,waiting:b.waiting,anyAllow:(p.selections||[]).some(selIsAllowance),line:houseMoneyLine(p),"+
    "oldLine:(function(){var c=n+ex.ups+ex.crs,pd=sitePaidTotal(p);return (c>0.005||pd>0.005)?'Paid\\u00a0'+fmtMoney(pd)+' of\\u00a0'+fmtMoney(c)+'\\u00a0\\u00b7 owed\\u00a0'+fmtMoney(Math.max(0,c-pd)):null;})()};}))"));
  const moved=f.filter(x=>Math.abs(x.old-x.net)>0.005||Math.abs((x.old-x.paid)-x.out)>0.005||x.waiting!==0||x.anyAllow||(x.oldLine&&x.oldLine!==x.line));
  t('(f) no existing total moves: every demo house nets exactly the pre-R-1 sum, nothing waiting',f.length>=5&&moved.length===0,JSON.stringify(moved.slice(0,2)));

  /* math */
  const m=JSON.parse($("JSON.stringify([allowanceMath(450,570,true),allowanceMath(450,400,true),allowanceMath(450,400,false),allowanceMath(450,450,true),allowanceMath(450,null,true),allowanceMath(null,570,true),allowanceMath(450,400)])"));
  t('math: over the allowance is a charge of the overage',m[0].over===120&&m[0].amount===120&&m[0].credit===0&&m[0].priced);
  t('math: under the allowance is a credit when credits are on',m[1].under===50&&m[1].credit===50&&m[1].amount===-50);
  t('math: under the allowance is $0 when credits are off',m[2].under===50&&m[2].credit===0&&m[2].amount===0);
  t('math: at the allowance, or no item price yet, or no allowance: nothing',m[3].amount===0&&m[4].amount===0&&!m[4].priced&&m[5].amount===0&&!m[5].priced);
  t('math: credit is the default',m[6].amount===-50);
  const cs=JSON.parse($("JSON.stringify([chargeState({amount:120,gated:true}),chargeState({amount:120,gated:true,approved:true}),chargeState({amount:-50,gated:true}),chargeState({amount:120,gated:true,invoicedIn:'i1'}),chargeState({amount:120}),chargeState({amount:0,gated:true})])"));
  t('state: a gated charge waits until approved and stays out of totals',cs[0].state==='waiting'&&!cs[0].counts&&cs[0].waiting===120&&cs[1].state==='approved'&&cs[1].counts&&cs[1].waiting===0);
  t('state: a credit never waits',cs[2].state==='credit'&&cs[2].counts);
  t('state: an invoiced charge counts and is locked',cs[3].state==='invoiced'&&cs[3].counts&&cs[3].locked);
  t('state: a plain upgrade counts unapproved, as before',cs[4].state==='charge'&&cs[4].counts&&cs[5].state==='none');
  const ed=JSON.parse($("JSON.stringify([chargeAfterEdit({amount:120,gated:true,approved:true},150),chargeAfterEdit({amount:120,gated:true,approved:true},120),chargeAfterEdit({amount:-50,gated:true},-80),chargeAfterEdit({amount:120,gated:true,approved:true,invoicedIn:'i1'},150),chargeAfterEdit({amount:120,gated:true,invoicedIn:'i1'},90),chargeAfterEdit({amount:120},150)])"));
  t('edit: a changed overage resets approval; same overage or a credit does not',ed[0].resetApproval&&ed[0].amount===150&&!ed[1].resetApproval&&!ed[2].resetApproval&&ed[2].amount===-80&&!ed[5].resetApproval);
  t('edit: an invoiced charge is never rewritten; the difference is its own charge or credit',ed[3].locked&&ed[3].amount===120&&ed[3].delta===30&&ed[4].delta===-30);

  /* totals (a), through the builder sheet on p1 */
  asBuilder();$("state.activeId='p1'");
  const before=JSON.parse($("JSON.stringify((function(p){var b=billingSummary(p);return {net:b.net,out:b.out,line:houseMoneyLine(p),unb:unbilledSelections(p).length,n:p.selections.length};})(P()))"));
  $("openAddSel('Plumbing Fixtures')");
  t('sheet: a new item starts on Upgrade or credit: only the upgrade field shows',el('selAllow')&&el('selModeUp').classList.contains('on')&&!el('selModeAl').classList.contains('on')&&el('selAllowBox').style.display==='none'&&el('selPriceBox').style.display!=='none');
  setVal('selItem','Sim faucet allowance');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','450');$("selAllowRefresh()");setVal('selCost','570');$("selAllowRefresh()");
  t('sheet: with an allowance, Item price + Budget line + credit switch replace the upgrade field',el('selAllowBox').style.display===''&&el('selPriceBox').style.display==='none'&&$("houseCreditsAllowances(P())")===true&&el('selLine').options.length===1+$("costLines(P()).length"));
  $("initSearchSelects()");
  t('sheet: Budget line uses the same picker (with chevron) as Trade section, Room and Status',!!el('selCat__ss')&&!!el('selLine__ss')&&!!el('selLine__ss').querySelector('.ss-chev')&&el('selLine').classList.contains('ss-hidden')&&$("ssTitleOf('selLine')")==='Budget line');
  t('sheet: live hint says the overage waits for the homeowner, in clay',el('selCostHint').textContent==='$120.00 over the allowance. The homeowner has to approve it first.'&&el('selCostHint').classList.contains('c-clay'),el('selCostHint').textContent+' | '+el('selCostHint').className);
  const lineId=$("(costLines(P())[0]||{}).id||''");if(lineId)setVal('selLine',lineId);
  $("saveSel()");
  const s1=JSON.parse($("JSON.stringify(P().selections.find(function(s){return s.item==='Sim faucet allowance';})||null)"));
  t('save: allowance, item price (cost), budget line and the derived charge are stored',s1&&s1.allowance===450&&s1.cost===570&&s1.price===120&&s1.approved===false&&String(s1.costLineId||'')===String(lineId||'')&&!('allowanceCredit' in s1),JSON.stringify(s1));
  const mid=JSON.parse($("JSON.stringify((function(p){var b=billingSummary(p);return {net:b.net,out:b.out,waiting:b.waiting,line:houseMoneyLine(p),unb:unbilledSelections(p).length,tot:moneyTotHTML(p),led:ledgerDetailHTML(p)};})(P()))"));
  t('(a) an unapproved overage is out of Contract and left',Math.abs(mid.net-before.net)<0.005&&Math.abs(mid.out-before.out)<0.005&&mid.line===before.line,JSON.stringify([before.net,mid.net,mid.line]));
  t('(a) Money shows it as waiting on the homeowner',mid.waiting===120&&mid.tot.indexOf('$120.00 waiting on the homeowner')>=0);
  t('(a) it cannot go on an invoice until approved; the ledger lists it as waiting, not as an overage',mid.unb===before.unb&&mid.led.indexOf('Sim faucet allowance')<0&&mid.led.indexOf('Waiting on the homeowner')>=0);
  asClient('p1');$("simSignoff("+s1.id+")");asBuilder();$("state.activeId='p1'");
  const ap=JSON.parse($("JSON.stringify((function(p){var b=billingSummary(p);return {net:b.net,waiting:b.waiting,unb:unbilledSelections(p).length,tot:moneyTotHTML(p)};})(P()))"));
  t('(a) once the homeowner approves, the overage counts and can be invoiced',Math.abs(ap.net-(before.net+120))<0.005&&ap.waiting===0&&ap.unb===before.unb+1&&ap.tot.indexOf('waiting on the homeowner')<0,JSON.stringify(ap.net));

  /* credit on/off */
  $("openAddSel('Lighting')");setVal('selItem','Sim light allowance');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','300');$("selAllowRefresh()");setVal('selCost','260');$("selAllowRefresh()");
  t('credit: hint says the unused allowance is credited (not clay)',el('selCostHint').textContent==='$40.00 under the allowance. Credited to the homeowner.'&&!el('selCostHint').classList.contains('c-clay'),el('selCostHint').textContent+' | '+el('selCostHint').className);
  $("saveSel()");
  const c1=JSON.parse($("JSON.stringify((function(p){var s=p.selections.find(function(x){return x.item==='Sim light allowance';});return {id:s.id,price:s.price,net:billingSummary(p).net};})(P()))"));
  t('credit: under the allowance credits the homeowner at once, no approval needed',c1.price===-40&&Math.abs(c1.net-(ap.net-40))<0.005,JSON.stringify(c1));
  $("openEditSel("+c1.id+")");
  t('credit: editing reloads the allowance and item price',el('selAllow').value==='300'&&el('selCost').value==='260'&&el('selAllowBox').style.display==='');
  t('M-2: the item sheet no longer has the credit switch',!el('selCredit'));
  $("closeAddSel()");$("creditSwitch()");$("openEditSel("+c1.id+")");$("selAllowRefresh()");
  t('credit: switched off, the hint says no credit on this house',el('selCostHint').textContent==='$40.00 under the allowance. No credit on this house.',el('selCostHint').textContent);
  $("closeAddSel()");
  const c2=JSON.parse($("JSON.stringify((function(p){var s=p.selections.find(function(x){return x.item==='Sim light allowance';});return {price:s.price,net:billingSummary(p).net,flag:p.allowanceCredit};})(P()))"));
  t('credit: off for the house, under the allowance is $0 and the setting is saved on the house',c2.price===0&&c2.flag===false&&Math.abs(c2.net-ap.net)<0.005,JSON.stringify(c2));
  $("creditSwitch()");
  t('credit: back on, the credit returns',$("P().selections.find(function(x){return x.item==='Sim light allowance';}).price")===-40&&$("P().allowanceCredit")===true);

  /* plain upgrades and invoiced allowances */
  $("openAddSel('Windows')");setVal('selItem','Sim plain upgrade');setVal('selStatus','selected');setVal('selPrice','700');$("saveSel()");
  const pl=JSON.parse($("JSON.stringify((function(p){var s=p.selections.find(function(x){return x.item==='Sim plain upgrade';});return {s:s,net:billingSummary(p).net};})(P()))"));
  t('(f) a plain upgrade still counts unapproved and carries no allowance fields',pl.s.price===700&&!pl.s.approved&&!('allowance' in pl.s)&&!('cost' in pl.s)&&Math.abs(pl.net-(ap.net-40+700))<0.005);
  $("(function(){var p=P();var s=p.selections.find(function(x){return x.item==='Sim faucet allowance';});s.invoicedIn='inv_sim';p.invoices.push({id:'inv_sim',no:'SIM-1',status:'sent',items:[{selId:s.id,amount:120}],total:120,payments:[]});})()");
  $("openEditSel("+s1.id+")");$("selAllowRefresh()");
  /* R-1 PR 3: an invoiced allowance stays editable; only the difference bills */
  t('invoiced: the sheet stays editable and says what is already invoiced',!el('selAllow').readOnly&&!el('selCost').readOnly&&el('selCostHint').textContent==='$120.00 over the allowance. $120.00 is already invoiced.',el('selCostHint').textContent);
  setVal('selCost','900');$("saveSel()");
  const iv=$("JSON.stringify((function(s){var c=chargeState(selCharge(s,P()));return [s.price,s.cost,c.billed,c.waiting,c.counted];})(P().selections.find(function(x){return x.item==='Sim faucet allowance';})))");
  t('invoiced: saving keeps the invoiced $120; only the new $330 waits',iv==='[450,900,120,330,120]',iv);
  $("openAddSel('Lighting')");setVal('selItem','Sim bad');$("setSelMode(true)");setVal('selAllow','-5');$("selAllowRefresh()");
  const nb=$("P().selections.length");$("window._simToasts=[];window._simOT=window.toast;window.toast=function(m){window._simToasts.push(m);};");$("saveSel()");$("window.toast=window._simOT;");
  t('a negative allowance is refused, with the toast',$("P().selections.length")===nb&&$("JSON.stringify(window._simToasts)")===JSON.stringify(['No minus sign. Pick credit instead.']),$("JSON.stringify(window._simToasts)"));$("closeAddSel()");
  /* clean up so nothing here leaks into later runs */
  $("(function(){var p=P();p.selections=p.selections.filter(function(x){return String(x.item||'').indexOf('Sim ')!==0||x.item==='Sim skylight — fixed';});p.invoices=p.invoices.filter(function(v){return v.id!=='inv_sim';});delete p.allowanceCredit;})()");
  t('wording: Agency\u2019s allowance strings, curly apostrophes',SRC.indexOf('Leave blank if this item has no allowance.')<0&&SRC.indexOf('Put 0 if there\u2019s no upgrade or credit on this item.')>=0&&SRC.indexOf("Put 0 if there's no upgrade")<0&&SRC.indexOf('No allowance on this item?')<0&&SRC.indexOf('For this house only. If the price comes in under the allowance, the homeowner gets the difference as a credit.')>=0&&SRC.indexOf('If an item costs less than its allowance')<0&&SRC.indexOf("can\u2019t be less than $0.")>=0&&SRC.indexOf("can't be less than")<0&&SRC.indexOf("homeowner\u2019s price for this item")<0&&SRC.indexOf('What the homeowner pays for it. Not your cost.')>=0&&SRC.indexOf('Leave blank for a plain upgrade')<0&&SRC.indexOf('need to be amounts of')<0);
})();

/* ════ R-1 ALLOWANCES · PR 2 (2.456.0) ════
   A builder edit that changes an approved overage sends it back to the homeowner
   (chargeAfterEdit), the homeowner hears about it once, and their card shows the
   allowance, their item price and the difference. Never the builder's cost. */
S('allowances-2');
(function(){
  const SEL=n=>"P().selections.find(function(s){return s.item==='"+n+"';})";
  const get=n=>JSON.parse($("JSON.stringify("+SEL(n)+"||null)"));
  const hint=()=>({t:el('selCostHint').textContent,clay:el('selCostHint').classList.contains('c-clay')});
  const approve=id=>{asClient('p1');$("simSignoff("+id+")");asBuilder();$("state.activeId='p1'");};
  const card=id=>{const h=clientHTML('p1','specs');asBuilder();$("state.activeId='p1'");const m=h.split('id="clsel-'+id+'"')[1];return m?m.split('class="sel-row"')[0]:'';};
  const txt=h=>h.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  $("openAddSel('Plumbing Fixtures')");setVal('selItem','Sim2 faucet');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','450');$("selAllowRefresh()");setVal('selCost','570');$("selAllowRefresh()");$("saveSel()");
  const s0=get('Sim2 faucet');
  /* (c) homeowner card, waiting */
  const c0=card(s0.id);
  t('(c) homeowner card shows allowance, item price and the overage, waiting on them',txt(c0).indexOf('Allowance $450.00 · price $570.00 · $120.00 over · needs your OK')>=0&&c0.indexOf('c-clay')>=0&&c0.indexOf('class="price')<0&&/>Approve</.test(c0),txt(c0));
  approve(s0.id);
  const c1=card(s0.id);
  t('(c) after Approve: the card keeps the numbers, drops needs your OK, says Approved',txt(c1).indexOf('Allowance $450.00 · price $570.00 · $120.00 over')>=0&&c1.indexOf('needs your OK')<0&&c1.indexOf('✓ Approved')>=0,txt(c1));
  t('(c) the card line breaks only between whole pieces, each keeping its \u00b7 at the end',(function(){var sp=(c0.split('cl-allow')[1]||'').match(/<span class="ws-nw">[\s\S]*?<\/span>(<\/span>)?/g)||[];return sp.length===4&&/Allowance \$450\.00 ·<\/span>$/.test(sp[0])&&/price \$570\.00 ·<\/span>$/.test(sp[1])&&/\$120\.00 over ·<\/span>$/.test(sp[2])&&/needs your OK<\/span><\/span>$/.test(sp[3]);})(),(c0.split('cl-allow')[1]||'').slice(0,400));
  t('(c) the card never shows builder cost: only allowance, item price and the stored difference',(function(){const nums=(txt(c1).match(/\$[\d,]+/g)||[]);return nums.join(',')==='$450,$570,$120';})(),txt(c1));
  /* (a) same overage: approval kept */
  $("openEditSel("+s0.id+")");$("selAllowRefresh()");
  const h1=hint();
  t('(a) sheet: an approved, unchanged overage says so and is not clay',h1.t==='$120.00 over the allowance. Approved by the homeowner.'&&!h1.clay,JSON.stringify(h1));
  setVal('selNote','sim note');$("saveSel()");
  t('(a) saving without changing the overage keeps the approval',get('Sim2 faucet').approved===true);
  /* (a) overage changes: approval resets */
  $("openEditSel("+s0.id+")");setVal('selCost','600');$("selAllowRefresh()");
  const h2=hint();
  t('(a) sheet: a changed overage says the homeowner will be asked again, in clay',h2.t==='$150.00 over the allowance. The homeowner approved $120.00 before, so they have to approve the new amount.'&&h2.clay,JSON.stringify(h2));
  const before=get('Sim2 faucet');$("saveSel()");const s2=get('Sim2 faucet');
  const w2=$("billingSummary(P()).waiting");
  t('(a) a changed overage resets the approval and waits again',s2.price===150&&s2.approved===false&&s2.signed==null&&w2>=150-0.005,JSON.stringify([s2.price,s2.approved,s2.signed,w2]));
  /* (b) the notice */
  const nt=JSON.parse($("JSON.stringify(Notify.selReapprove("+JSON.stringify(before)+","+JSON.stringify(s2)+",'p1'))"));
  t('(b) the homeowner gets one notice: Needs your OK again, with the new overage',!!nt&&nt.aud==='client'&&nt.title==='Needs your OK again'&&nt.body==='Sim2 faucet is now $150.00 over the allowance'&&nt.key==='selre:p1:'+s2.id+':150',JSON.stringify(nt));
  const pushed=JSON.parse($("(function(){var o="+JSON.stringify(before)+",n="+JSON.stringify(s2)+";var p=P();var ses=state.session;var k0=Notify.list().length;"+
    "state.session={role:'builder',name:'You'};Notify.selChanged(p,o,n);var b=Notify.list().length-k0;"+
    "state.session={role:'client',site:'p1'};Notify.selChanged(p,o,n);var c=Notify.list().length-k0-b;var top=Notify.list()[0];Notify.selChanged(p,o,n);var again=Notify.list().length-k0-b-c;"+
    "state.session=ses;return JSON.stringify({b:b,c:c,again:again,title:top&&top.title,nav:top&&top.nav});})()"));
  t('(b) only the homeowner hears it, once, and it opens the selection',pushed.b===0&&pushed.c===1&&pushed.again===0&&pushed.title==='Needs your OK again'&&pushed.nav&&pushed.nav.view==='selections'&&String(pushed.nav.id)===String(s2.id),JSON.stringify(pushed));
  const quiet=JSON.parse($("JSON.stringify([Notify.selReapprove({id:1,item:'x',approved:true,price:500},{id:1,item:'x',approved:false,price:600},'p1'),"+
    "Notify.selReapprove({id:1,item:'x',allowance:450,cost:570,approved:true,price:120},{id:1,item:'x',allowance:450,cost:570,approved:false,price:120},'p1'),"+
    "Notify.selReapprove({id:1,item:'x',allowance:450,cost:570,approved:false,price:120},{id:1,item:'x',allowance:450,cost:600,approved:false,price:150},'p1'),"+
    "Notify.selReapprove({id:1,item:'x',allowance:450,cost:570,approved:true,price:120},{id:1,item:'x',allowance:450,cost:400,approved:false,price:-50},'p1')])"));
  t('(b) no notice for a plain upgrade, the homeowner\u2019s own un-approve, an item never approved, or a credit',quiet.every(x=>x===null),JSON.stringify(quiet));
  t('(b) the sync merge of a selection runs the notice check',$("String(Sync._attachColls)").indexOf("c.sub==='sel'")>=0&&$("String(Sync._attachColls)").indexOf('Notify.selChanged')>=0);
  const c2=card(s0.id);
  t('(c) the card is waiting again after the change',txt(c2).indexOf('Allowance $450.00 · price $600.00 · $150.00 over · needs your OK')>=0&&/>Approve</.test(c2),txt(c2));
  /* (a) drops under the allowance: no longer waits */
  approve(s0.id);
  $("openEditSel("+s0.id+")");setVal('selCost','400');$("selAllowRefresh()");$("saveSel()");
  const s3=get('Sim2 faucet');
  t('(a) at or under the allowance it no longer waits (a credit never needs approval)',s3.price===-50&&$("chargeState(selCharge("+SEL('Sim2 faucet')+")).state")==='credit'&&$("billingSummary(P()).waiting")===0,JSON.stringify(s3));
  $("openEditSel("+s0.id+")");setVal('selCost','500');$("selAllowRefresh()");
  const h4=hint();$("saveSel()");
  t('(a) back over the allowance from a credit: waits again, with the plain hint',get('Sim2 faucet').approved===false&&get('Sim2 faucet').price===50&&h4.t==='$50.00 over the allowance. The homeowner has to approve it first.'&&h4.clay,JSON.stringify(h4));
  /* (a) a plain approved upgrade that becomes an allowance overage */
  $("openAddSel('Windows')");setVal('selItem','Sim2 plain');setVal('selStatus','selected');setVal('selPrice','300');$("saveSel()");
  const pl=get('Sim2 plain');approve(pl.id);
  $("openEditSel("+pl.id+")");$("setSelMode(true)");setVal('selAllow','200');$("selAllowRefresh()");setVal('selCost','500');$("selAllowRefresh()");$("saveSel()");
  t('(a) an approved plain upgrade turned into an allowance overage needs the homeowner again',get('Sim2 plain').approved===false&&get('Sim2 plain').price===300);
  /* (a) invoiced: never reset */
  approve(s0.id);$("(function(){var s="+SEL('Sim2 faucet')+";s.invoicedIn='inv_sim2';P().invoices.push({id:'inv_sim2',no:'SIM-2',status:'sent',items:[{selId:s.id,amount:50}],total:50,payments:[]});})()");
  $("openEditSel("+s0.id+")");setVal('selCost','900');$("saveSel()");
  /* R-1 PR 3: the invoiced $50 stays; only the new $400 difference waits */
  const iv2=$("JSON.stringify((function(c){return [c.billed,c.waiting];})(chargeState(selCharge("+SEL('Sim2 faucet')+",P()))))");
  t('(a) an invoiced allowance keeps the invoiced part; only the new difference waits',get('Sim2 faucet').approved===false&&get('Sim2 faucet').price===450&&iv2==='[50,400]',JSON.stringify([get('Sim2 faucet'),iv2]));
  /* (d) uninvoiced credit line on Money */
  $("(function(){var p=P();p.selections=p.selections.filter(function(x){return String(x.item||'').indexOf('Sim2 ')!==0;});p.invoices=p.invoices.filter(function(v){return v.id!=='inv_sim2';});})()");
  const base=$("billingSummary(P()).unbilled");
  $("openAddSel('Lighting')");setVal('selItem','Sim2 light');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','300');$("selAllowRefresh()");setVal('selCost',String(Math.round(300-base-40)));$("selAllowRefresh()");$("saveSel()");
  const mt=JSON.parse($("JSON.stringify({u:billingSummary(P()).unbilled,h:moneyTotHTML(P())})"));
  t('(d) Money shows a credit that is not on an invoice yet',Math.abs(mt.u+40)<0.005&&mt.h.indexOf('$40.00 credit not yet invoiced')>=0,JSON.stringify(mt.u));
  /* clean up */
  $("(function(){var p=P();p.selections=p.selections.filter(function(x){return String(x.item||'').indexOf('Sim2 ')!==0;});})()");
  t('wording: Agency\u2019s PR 2 strings',SRC.indexOf("before, so they have to approve the new amount.")>=0&&SRC.indexOf("approve it again")<0&&SRC.indexOf("' is now '+fmtMoney(amt)+' over the allowance'}")>=0&&SRC.indexOf("over the allowance.'}")<0&&SRC.indexOf("esc('price '+fmtMoney(s.cost))")>=0&&SRC.indexOf("' · item '")<0);
})();

/* ════ APPROVE WAITS FOR THE SERVER (2.457.0) ════
   A live house shows Approved only after the server accepts the write, and the
   write carries only data.approved + data.signed (the rules' clientSelOk
   allowlist). Refused, failed or offline: nothing changes here. Practice
   houses keep the local path. */
S('approve-confirmed');
await (async function(){
  $(`(function(){
    window.__ap={writes:[],pend:null,toasts:[],o:{uid:Sync.uid,fb:window.firebase,am:appMode,toast:toast,on:Sync.on,mode:Sync.mode,db:Sync.db,dev:Sync.deviceId,sh:Sync._shadow,pulled:Sync._sitesPulled,sess:state.session}};
    appMode=function(){return 'real';};clearInterval(_pkTick);_pkTick=null;   /* 2.539.0: the 4 s packet watcher would log a _pkDb error against this stub and push the expected entry out of errors[0] */
    toast=function(m){__ap.toasts.push(m);__ap.o.toast(m);};
    const p=JSON.parse(JSON.stringify(state.projects.find(x=>x.id==='p2')||state.projects[0]));
    p.id='apv1';delete p.sample;p.members={uH:'client'};
    p.selections=[{id:901,item:'Sim live fireplace',cat:'Mechanical',room:'Great room',price:2200,status:'selected',approved:false},{id:902,item:'Sim live tile',cat:'Flooring',room:'Kitchen',price:400,status:'selected',approved:false}];
    state.projects.push(p);state.session={role:'client',site:'apv1',auth:{uid:'uH'}};
    window.__ap.batches=[];window.__ap.refuseNext=0;
    const mkRef=path=>({path:path,set:(d,o)=>{__ap.writes.push({d:JSON.parse(JSON.stringify(d)),o:o,path:path});return new Promise((res,rej)=>{__ap.pend={res:res,rej:rej};});}});
    /* 2.532.0: an approve is a batch (sel + selok). The sel part is also recorded in writes, so the old checks read it there. */
    const mkBatch=()=>{const ops=[];return {set:(ref,d,o)=>{ops.push({path:ref.path,raw:d,d:JSON.parse(JSON.stringify(d)),o:o});},
      commit:()=>{__ap.batches.push(ops);const sp=ops.find(x=>x.path.indexOf('/sel/')>0);if(sp)__ap.writes.push({d:sp.d,o:sp.o,path:sp.path,batch:true});return new Promise((res,rej)=>{__ap.pend={res:res,rej:rej};});}};};
    Sync.db={collection:c=>({doc:sid=>({collection:sub=>({doc:id=>{__ap.path=c+'/'+sid+'/'+sub+'/'+id;return mkRef(__ap.path);}})})}),batch:mkBatch};
    Object.assign(Sync,{on:true,mode:'live',uid:'uH',deviceId:'devH',_shadow:{},_sitesPulled:false});window.firebase={firestore:{FieldValue:{serverTimestamp:function(){return 'SERVER_TS';}}}};   /* 2.532.0: the approve batch carries the server stamp */
    localStorage.removeItem('plumb.errors');clientTab='specs';renderClient();return true;})()`);
  const btn=()=>$("(function(){var b=document.querySelector('#clsel-901 .cl-sign');return b?(b.textContent+(b.disabled?'|disabled':'')):'';})()");
  const rec=()=>JSON.parse($("JSON.stringify(state.projects.find(x=>x.id==='apv1').selections[0])"));
  const tick=()=>new Promise(r=>setTimeout(r,20));
  t('live house starts unapproved',btn()==='Approve');

  /* accepted */
  $("window.__apP=simSignoff(901);true");await tick();
  t('accepted: the button says Saving… and is disabled while the server answers',btn()==='Saving…|disabled',btn());
  t('saving style: the disabled homeowner button is faded and grey, from tokens (Ink)',SRC.indexOf('.cl-sign:disabled{opacity:.5;border-color:var(--ink-3);color:var(--ink-3);')>=0&&$("getComputedStyle(document.querySelector('#clsel-901 .cl-sign')).opacity")==='0.5',$("getComputedStyle(document.querySelector('#clsel-901 .cl-sign')).opacity"));
  t('accepted: nothing is approved here and no toast before the server answers',rec().approved===false&&$("__ap.toasts.length")===0,JSON.stringify(rec())+' '+$("JSON.stringify(__ap.toasts)"));
  const w0=JSON.parse($("JSON.stringify(__ap.writes[0]||null)"));
  t('accepted: one write to sites/apv1/sel/901 (the sel part of the batch)',$("__ap.writes.length")===1&&$("__ap.writes[0].path")==='sites/apv1/sel/901'&&$("__ap.batches.length")===1,$("__ap.writes[0].path"));
  t('accepted: the sel part of the batch is only {data:{approved,approvedAt,signed},updatedAt,updatedBy} with merge (2.524.0: when, as a number)',
    !!w0&&Object.keys(w0.d).sort().join()==='data,updatedAt,updatedBy'&&Object.keys(w0.d.data).sort().join()==='approved,approvedAt,signed'&&w0.d.data.approved===true&&typeof w0.d.data.approvedAt==='number'&&w0.d.data.signed.at===w0.d.data.approvedAt&&!!(w0.d.data.signed&&w0.d.data.signed.by&&w0.d.data.signed.by.length)&&w0.d.updatedBy==='devH'&&typeof w0.d.updatedAt==='number'&&!!(w0.o&&w0.o.merge),JSON.stringify(w0));
  $("simSignoff(901);true");await tick();
  t('accepted: a second tap while saving writes nothing',$("__ap.writes.length")===1);
  $("__ap.pend.res()");await $("__apP");await tick();
  t('accepted: approved locally once the server took it',rec().approved===true&&!!rec().signed,JSON.stringify(rec()));
  t('accepted: then the existing toast',$("__ap.toasts[__ap.toasts.length-1]")==='Approved. Thank you.',$("JSON.stringify(__ap.toasts)"));
  t('accepted: the card shows ✓ Approved',btn()==='✓ Approved',btn());
  t('accepted: the record is marked synced, so it is not sent again',$("(Sync._shadow.apv1&&Sync._shadow.apv1.colls.sel||{})['901']")===$("_syncHash(JSON.stringify(selNoMoney(state.projects.find(x=>x.id==='apv1').selections[0])))"));   /* 2.463.0: the sel shadow is the money-free record (money lives in selm) */
  t('accepted: the approved record is not queued again',$("diffSiteOps(Object.assign({},Sync._shadow.apv1,{meta:_syncHash(JSON.stringify(metaOf(state.projects.find(x=>x.id==='apv1'))))}),state.projects.find(x=>x.id==='apv1')).filter(o=>o.sub==='sel'&&o.id==='901').length")===0);

  /* refused: taking the OK back is denied */
  $("__ap.toasts=[];window.__apP=simSignoff(901);true");await tick();
  t('refused: Saving… while waiting',btn()==='Saving…|disabled',btn());
  t('refused: the write takes the OK back (approved false, approvedAt and signed null)',$("JSON.stringify(__ap.writes[1].d.data)")==='{"approved":false,"approvedAt":null,"signed":null}',$("JSON.stringify(__ap.writes[1].d.data)"));
  $("__ap.pend.rej({code:'permission-denied',message:'Missing or insufficient permissions.'})");await $("__apP");await tick();
  t('refused: nothing changes here',rec().approved===true&&!!rec().signed,JSON.stringify(rec()));
  t('refused: the new toast',$("JSON.stringify(__ap.toasts)")===JSON.stringify(['Not approved yet. Ask your builder to check your access.']),$("JSON.stringify(__ap.toasts)"));
  t('refused: the error is logged as a rules refusal',$("(function(){var a=JSON.parse(localStorage.getItem('plumb.errors')||'[]');return !!a[0]&&a[0].k==='rules'&&a[0].w==='clientSignoff'&&a[0].m.indexOf('permission-denied')>=0;})()"),$("JSON.stringify(JSON.parse(localStorage.getItem('plumb.errors')||'[]').slice(0,3))"));
  t('refused: the card is back to ✓ Approved and tappable',btn()==='✓ Approved',btn());

  /* other error */
  $("__ap.toasts=[];window.__apP=simSignoff(901);true");await tick();
  $("__ap.pend.rej({code:'unavailable',message:'offline'})");await $("__apP");await tick();
  t('other error: nothing changes and the signal toast shows',rec().approved===true&&$("JSON.stringify(__ap.toasts)")===JSON.stringify(['Could not save \u2014 try again with a bar of signal']),$("JSON.stringify(__ap.toasts)"));

  /* Ink: re-renders keep the list where the homeowner is. jsdom has no layout,
     so scrollTop is a plain value and scrollIntoView (the deep-link focus
     re-centre) is stubbed to jump to 999 and count. */
  $(`(function(){const b=document.getElementById('clBody');let y=0;Object.defineProperty(b,'scrollTop',{configurable:true,get:()=>y,set:v=>{y=v;}});
    window.__apSIV=Element.prototype.scrollIntoView;window.__apJumps=0;Element.prototype.scrollIntoView=function(){__apJumps++;b.scrollTop=999;};
    _clientFocusSel='901';b.scrollTop=200;__ap.toasts=[];return true;})()`);
  const st=()=>$("document.getElementById('clBody').scrollTop");
  $("window.__apP=simSignoff(902);true");await tick();
  t('scroll: the Saving render stays put (no jump back to a deep-linked card)',st()===200&&$("__apJumps")===0&&$("_clientFocusSel")===null,st()+' jumps='+$("__apJumps"));
  $("__ap.pend.res()");await $("__apP");await tick();
  t('scroll: the accepted render stays put',st()===200&&$("__apJumps")===0&&$("state.projects.find(x=>x.id==='apv1').selections[1].approved")===true,st());
  $("document.getElementById('clBody').scrollTop=150;_clientFocusSel='901';window.__apP=simSignoff(902);true");await tick();
  $("__ap.pend.rej({code:'permission-denied'})");await $("__apP");await tick();
  t('scroll: the refused render stays put',st()===150&&$("__apJumps")===0,st());

  /* offline */
  $("document.getElementById('clBody').scrollTop=120;_clientFocusSel='901';true");
  $("__ap.toasts=[];Object.defineProperty(navigator,'onLine',{configurable:true,get:function(){return false;}});true");
  const nW=$("__ap.writes.length");
  await $("simSignoff(901)");await tick();
  t('offline: no write, nothing changes, the signal toast shows',$("__ap.writes.length")===nW&&rec().approved===true&&$("JSON.stringify(__ap.toasts)")===JSON.stringify(['Could not save \u2014 try again with a bar of signal']),$("JSON.stringify(__ap.toasts)"));
  t('offline: the card is not stuck on Saving…',btn()==='✓ Approved',btn());
  t('scroll: offline does not move the list',st()===120&&$("__apJumps")===0,st());
  $("delete navigator.onLine;Element.prototype.scrollIntoView=__apSIV;delete document.getElementById('clBody').scrollTop;_clientFocusSel=null;true");

  /* sample house in a live account: the local path, no write */
  $("__ap.toasts=[];state.session={role:'client',site:'p2',auth:{uid:'uH'}};renderClient();true");
  const smp=$("(function(){var s=state.projects.find(x=>x.id==='p2').selections.find(x=>x.status!=='pending'&&!x.approved);return s?s.id:-1;})()");
  const nW2=$("__ap.writes.length");
  $("simSignoff("+smp+")");
  t('sample: approves at once, no server write, the existing toast',smp>=0&&$("state.projects.find(x=>x.id==='p2').selections.find(x=>x.id==="+smp+").approved")===true&&$("__ap.writes.length")===nW2&&$("JSON.stringify(__ap.toasts)")===JSON.stringify(['Approved. Thank you.']),'sel='+smp+' '+$("JSON.stringify(__ap.toasts)"));
  $("simSignoff("+smp+")");
  /* demo mode, any house: the local path */
  $("appMode=__ap.o.am;__ap.toasts=[];state.session={role:'client',site:'apv1',auth:{uid:'uH'}};true");
  const nW3=$("__ap.writes.length");
  $("simSignoff(901)");
  t('demo: the local path, no server write',rec().approved===false&&$("__ap.writes.length")===nW3&&$("JSON.stringify(__ap.toasts)")===JSON.stringify(['Final OK removed']));
  t('wording: Agency\u2019s refused string and Saving… is reused',SRC.indexOf("'Not approved yet. Ask your builder to check your access.':SIGNAL)")>=0&&SRC.indexOf("disabled aria-busy=\"true\">Saving…</button>")>=0);

  /* clean up */
  $(`(function(){const o=__ap.o;toast=o.toast;appMode=o.am;_pkWatch();Object.assign(Sync,{on:o.on,mode:o.mode,db:o.db,uid:o.uid,deviceId:o.dev,_shadow:o.sh,_sitesPulled:o.pulled});if(o.fb)window.firebase=o.fb;else delete window.firebase;
    state.projects=state.projects.filter(x=>x.id!=='apv1');state.session=o.sess;clientTab='home';localStorage.removeItem('plumb.errors');delete window.__ap;delete window.__apP;return true;})()`);
  t('clean up: the test house is gone and sync is restored',$("state.projects.some(x=>x.id==='apv1')")===false);
})();

/* ════ 2.532.0 · SELECTION APPROVAL PROOF: an OK keeps the agreed price and the server time ════
   A real-house Approve is one batch (the sel write plus a selok record), falls back once to the sel-only write,
   never changes what sel carries, and shows the agreement on the Signed sheet and the house record. */
S('selection-proof');
await (async function(){
  $(`(function(){
    window.__sk={batches:[],writes:[],script:[],toasts:[],listens:0,errCb:null,o:{am:appMode,toast:toast,on:Sync.on,mode:Sync.mode,db:Sync.db,dev:Sync.deviceId,uid:Sync.uid,ready:Sync.ready,sh:Sync._shadow,pulled:Sync._sitesPulled,sess:state.session,ac:state.activeId,fb:window.firebase,canGate:canGate,rows:SELOK._rows,unsub:SELOK._unsub,err:SELOK._err}};
    window.firebase={firestore:{FieldValue:{serverTimestamp:function(){return 'SERVER_TS';}}}};
    appMode=function(){return 'real';};
    toast=function(m){__sk.toasts.push(m);};
    const p=JSON.parse(JSON.stringify(state.projects.find(x=>x.id==='p2')||state.projects[0]));
    p.id='sok1';delete p.sample;p.members={uH:'client',uB:'builder'};p.memberInfo={uH:{name:'Ana Ruiz'}};p.street='1 Proof Ln';p.city='Ann Arbor';
    p.selections=[
      {id:951,item:'Sim proof fireplace',cat:'Mechanical',room:'Great room',price:2200,status:'selected',approved:false,spec:{finish:'Black'},specCustom:[{label:'Mantel',value:'Oak'}]},
      {id:952,item:'Sim proof credit',cat:'Flooring',room:'Kitchen',price:-150,status:'selected',approved:false},
      {id:953,item:'Sim proof allowance',cat:'Lighting',room:'Hall',price:0,allowance:1200,status:'selected',approved:false},
      {id:954,item:'Sim proof fallback',cat:'Paint',room:'Hall',price:400,status:'selected',approved:false},
      {id:955,item:'Sim proof refused',cat:'Paint',room:'Den',price:300,status:'selected',approved:false},
      {id:956,item:'Sim proof free',cat:'Paint',room:'Den',price:0,status:'selected',approved:false},
      {id:958,item:'Sim proof free2',cat:'Paint',room:'Den',price:0,status:'selected',approved:false},
      {id:957,item:'Sim proof old OK',cat:'Tile',room:'Bath',price:100,status:'selected',approved:true,approvedAt:1700000000000,signed:{date:'2023-11-14',at:1700000000000,by:['Old Name'],name:'Old Name'}}];
    state.projects.push(p);state.session={role:'client',site:'sok1',auth:{uid:'uH'}};state.activeId='sok1';
    const mkRef=path=>({path:path,set:(d,o)=>{__sk.writes.push({d:JSON.parse(JSON.stringify(d)),o:o,path:path,batch:false});const e=__sk.script.shift();return e?Promise.reject(e):Promise.resolve();},
      onSnapshot:(ok,er)=>{__sk.listens++;__sk.errCb=er;return function(){};}});
    const mkBatch=()=>{const ops=[];return {set:(ref,d,o)=>{ops.push({path:ref.path,raw:d,d:JSON.parse(JSON.stringify(d)),o:o});},
      commit:()=>{__sk.batches.push(ops);ops.forEach(x=>{if(x.path.indexOf('/sel/')>0)__sk.writes.push({d:x.d,o:x.o,path:x.path,batch:true});});const e=__sk.script.shift();return e?Promise.reject(e):Promise.resolve();}};};
    const coll=(sid,sub)=>({onSnapshot:(ok,er)=>{__sk.listens++;__sk.errCb=er;return function(){};},doc:id=>mkRef('sites/'+sid+'/'+sub+'/'+id)});
    Sync.db={collection:c=>({doc:sid=>({collection:sub=>coll(sid,sub)})}),batch:mkBatch};
    Object.assign(Sync,{on:true,mode:'live',uid:'uH',deviceId:'devH',_shadow:{},_sitesPulled:false});Sync.ready=function(){return true;};
    SELOK._rows={};SELOK._unsub={};SELOK._err={};
    localStorage.removeItem('plumb.errors');return true;})()`);
  const J=c=>JSON.parse($("JSON.stringify("+c+")"));
  const tick=()=>new Promise(r=>setTimeout(r,20));
  const sel=id=>J("state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id=="+id+")");
  /* 2.535.0: a $0 selection has no confirm, so simSignoff returns before its write finishes. Wait until nothing is busy, so a late write or toast never lands in the next check */
  const go=async id=>{$("__sk.toasts=[];window.__skP=simSignoff("+id+");true");await $("__skP");for(let i=0;i<250&&$("Object.keys(_clSignBusy).length")>0;i++)await tick();await tick();};

  /* 1. approve: one batch, sel part unchanged, selok proof */
  await go(951);
  const b1=J("__sk.batches[0]||null");const raw1=$("__sk.batches[0]&&__sk.batches[0][1]&&__sk.batches[0][1].raw");
  t('proof: one approve sends one batch of two writes: the sel and the selok',$("__sk.batches.length")===1&&!!b1&&b1.length===2&&b1[0].path==='sites/sok1/sel/951'&&b1[1].path.indexOf('sites/sok1/selok/951-')===0,JSON.stringify(b1&&b1.map(x=>x.path)));
  t('proof: the sel part is still only {approved,approvedAt,signed} (plus updatedAt and updatedBy), merged',!!b1&&Object.keys(b1[0].d).sort().join()==='data,updatedAt,updatedBy'&&Object.keys(b1[0].d.data).sort().join()==='approved,approvedAt,signed'&&b1[0].d.data.approved===true&&typeof b1[0].d.data.approvedAt==='number'&&!!(b1[0].o&&b1[0].o.merge));
  const r1=b1&&b1[1].d;
  t('proof: the id is selId-tappedAt and tappedAt is the sel approvedAt',!!r1&&b1[1].path==='sites/sok1/selok/951-'+b1[0].d.data.approvedAt&&r1.tappedAt===b1[0].d.data.approvedAt&&r1.data.selId==='951');
  t('proof: priceC is integer cents ($2,200 is 220000), no float dollars',!!r1&&r1.data.priceC===220000&&Number.isInteger(r1.data.priceC)&&r1.data.price===undefined&&r1.data.allowanceC===undefined);
  t('proof: who, server time and the snapshot ride along',!!r1&&r1.data.approvedBy==='Ana Ruiz'&&r1.byUid==='uH'&&raw1&&raw1.at==='SERVER_TS'&&typeof raw1.at!=='number'&&/^2\.5\d\d\.0/.test(r1.appV)&&r1.data.item==='Sim proof fireplace'&&r1.data.cat==='Mechanical'&&r1.data.room==='Great room'&&r1.data.spec.finish==='Black'&&r1.data.specCustom[0].value==='Oak',JSON.stringify(r1));
  t('proof: approved here once the server took it, with the usual toast',sel(951).approved===true&&$("__sk.toasts[__sk.toasts.length-1]")==='Approved. Thank you.');
  t('proof: a record is never given a dollar price or a flat number for at on any write',$("__sk.batches.every(function(b){return b.every(function(x){return JSON.stringify(x.d).indexOf('\"price\":')<0||x.path.indexOf('/sel/')>0;});})"));
  await go(952);await go(953);
  const rc=J("__sk.batches[1][1].d.data"),ra=J("__sk.batches[2][1].d.data");
  t('proof: a credit is negative cents',rc.priceC===-15000);
  t('proof: an allowance keeps allowanceC and a $0 price is 0',ra.allowanceC===120000&&ra.priceC===0);
  await go(956);const rf=J("__sk.batches[3][1].d.data");
  t('proof: a $0 selection still writes a proof with priceC 0 and no allowanceC',rf.priceC===0&&rf.allowanceC===undefined);

  /* 2. one-time fallback */
  $("__sk.script=[{code:'permission-denied'},null]");const nb=$("__sk.batches.length"),nw=$("__sk.writes.length");
  await go(954);
  t('fallback: the refused batch falls back to one sel-only write, same three fields',$("__sk.batches.length")===nb+1&&$("__sk.writes.length")===nw+2&&J("__sk.writes[__sk.writes.length-1]").batch===false&&J("__sk.writes[__sk.writes.length-1]").path==='sites/sok1/sel/954'&&Object.keys(J("__sk.writes[__sk.writes.length-1].d.data")).sort().join()==='approved,approvedAt,signed');
  t('fallback: the OK still saves, with the usual toast and no proof anywhere',sel(954).approved===true&&$("__sk.toasts[__sk.toasts.length-1]")==='Approved. Thank you.'&&$("SELOK.current(state.projects.find(x=>x.id==='sok1'),state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===954))")===null);
  /* 3. refused both times */
  $("__sk.script=[{code:'permission-denied'},{code:'permission-denied'}]");const nw2=$("__sk.writes.length");
  await go(955);
  t('refused twice: nothing approved here and nothing queued',sel(955).approved===false&&!sel(955).signed&&$("__sk.writes.length")===nw2+2);
  t('refused twice on a priced selection: the plain price-may-have-changed words',$("JSON.stringify(__sk.toasts)")===JSON.stringify(['Not approved yet. The price may have just changed. Check it and tap Approve again.']),$("JSON.stringify(__sk.toasts)"));
  t('refused twice: logged as a rules refusal',$("(function(){var a=JSON.parse(localStorage.getItem('plumb.errors')||'[]');return !!a[0]&&a[0].k==='rules'&&a[0].w==='clientSignoff'&&a[0].m.indexOf('permission-denied')>=0;})()"));
  $("__sk.script=[{code:'permission-denied'},{code:'permission-denied'}]");await go(958);
  t('refused twice on a $0 selection: the access words, nothing approved',sel(958).approved===false&&$("JSON.stringify(__sk.toasts)")===JSON.stringify(['Not approved yet. Ask your builder to check your access.']),$("JSON.stringify(__sk.toasts)"));
  $("__sk.script=[{code:'unavailable',message:'offline'}]");const nw3=$("__sk.writes.length");
  await go(955);
  t('no signal on the batch: the signal toast, no fallback write, nothing approved',sel(955).approved===false&&$("__sk.writes.length")===nw3+1&&$("JSON.stringify(__sk.toasts)")===JSON.stringify(['Could not save — try again with a bar of signal']));

  /* 4. the stored proof does not follow live edits; a re-approve writes a new record */
  $(`(function(){var p=state.projects.find(x=>x.id==='sok1');SELOK._rows.sok1=__sk.batches.map(function(b){var r=b[1];return Object.assign({},r.d.data,{id:r.path.split('/').pop(),at:1760000000000,tappedAt:r.d.tappedAt,byUid:r.d.byUid});});return true;})()`);
  const cur0=J("SELOK.current(state.projects.find(x=>x.id==='sok1'),state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951))");
  $(`(function(){var s=state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951);s.price=2500;s.item='Sim proof fireplace RENAMED';return true;})()`);
  const cur1=J("SELOK.current(state.projects.find(x=>x.id==='sok1'),state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951))");
  t('edit after OK: the stored record keeps the agreed price and the old name',!!cur0&&!!cur1&&cur1.priceC===220000&&cur1.item==='Sim proof fireplace'&&JSON.stringify(cur0)===JSON.stringify(cur1));
  const rs=J("selReapproval(state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951),2500,state.projects.find(x=>x.id==='sok1'))");
  t('edit after OK: a priced upgrade that changes still asks for re-approval (unchanged)',rs.reset===true);
  $(`(function(){var s=state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951);s.approved=false;s.signed=null;s.approvedAt=null;return true;})()`);
  await new Promise(r=>setTimeout(r,8));
  const nb2=$("__sk.batches.length");await go(951);
  const rn=J("__sk.batches[__sk.batches.length-1]");
  t('re-approve: a new record at the new price, with a new id',$("__sk.batches.length")===nb2+1&&rn[1].d.data.priceC===250000&&rn[1].path!==J("__sk.batches[0][1].path")&&rn[1].d.data.item==='Sim proof fireplace RENAMED');
  $(`(function(){var n=__sk.batches[__sk.batches.length-1][1];SELOK._rows.sok1.push(Object.assign({},n.d.data,{id:n.path.split('/').pop(),at:1760000900000,tappedAt:n.d.tappedAt,byUid:n.d.byUid}));return true;})()`);
  t('re-approve: the old record is still there, the new one is current',J("SELOK.list('sok1').filter(r=>r.selId==='951').length")===2&&J("SELOK.current(state.projects.find(x=>x.id==='sok1'),state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951))").priceC===250000&&J("SELOK.earlier(state.projects.find(x=>x.id==='sok1'),state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951))").length===1);

  /* 5. remove my OK: sel only, selok untouched */
  const nb3=$("__sk.batches.length"),nw4=$("__sk.writes.length"),rows0=$("JSON.stringify(SELOK._rows.sok1)");
  await go(954);
  const wr=J("__sk.writes[__sk.writes.length-1]");
  t('remove OK: one single sel write, approved false, no batch, no selok write',$("__sk.batches.length")===nb3&&$("__sk.writes.length")===nw4+1&&wr.path==='sites/sok1/sel/954'&&wr.batch===false&&JSON.stringify(wr.d.data)==='{"approved":false,"approvedAt":null,"signed":null}'&&sel(954).approved===false);
  t('remove OK: the proof records are left exactly as they were',$("JSON.stringify(SELOK._rows.sok1)")===rows0);
  await go(954);   /* put 954 back to approved for the checks below is not needed; leave it approved */
  $("__sk.script=[];true");

  /* 6. old approvals render */
  $("state.session={role:'builder',name:'You',auth:{uid:'uB'}};Sync.uid='uB';renderAll&&0;true");
  let err=null;try{$("openSignoffInfo(957)");}catch(e){err=e;}
  const sb=$("document.getElementById('signBody').innerHTML");
  t('old OK: the Signed sheet opens with the old three facts and no agreed-price rows',!err&&sb.indexOf('Old Name')>=0&&sb.indexOf('Agreed price')<0&&sb.indexOf('Recorded')<0,String(err));
  /* current proof: sheet shows the agreement */
  try{$("openSignoffInfo(951)");}catch(e){err=e;}
  const sb2=$("document.getElementById('signBody').innerHTML");
  t('proof: the Signed sheet shows the agreed price and the recorded time',sb2.indexOf('Agreed price')>=0&&sb2.indexOf('$2,500')>=0&&sb2.indexOf('Recorded')>=0&&sb2.indexOf('$2,200')<0,sb2.slice(0,400));
  t('proof: an allowance shows its allowance row (current OK only)',(function(){$("openSignoffInfo(953)");const h=$("document.getElementById('signBody').innerHTML");return h.indexOf('Allowance')>=0&&h.indexOf('$1,200')>=0;})());
  t('proof: the Signed sheet never lists earlier OKs (Choice 2A)',sb2.indexOf('Earlier')<0);
  $("closeSignoff()");

  /* 7. the house record */
  const rec=(who)=>J("houseExportParts(state.projects.find(x=>x.id==='sok1'),'"+who+"')");
  const selTxt=pt=>JSON.stringify((pt.sections.find(x=>x.key==='selections')||{}).rows||[]);
  $("state.projects.find(x=>x.id==='sok1').selections.find(x=>x.id===951).price=2400;true");
  const hb=rec('builder'),hbT=selTxt(hb),hbS=hb.sections.find(x=>x.key==='selections');
  t('house record (builder): who, official date and the agreed price, with now when it moved',hb.who==='builder'&&hbT.indexOf('Approved by Ana Ruiz')>=0&&hbT.indexOf('agreed $2,500')>=0&&hbT.indexOf('now +$2,400')>=0,hbT.slice(0,500));
  t('house record (builder): the earlier OK is a quiet line (price, who, date)',hbT.indexOf('Earlier OK: $2,200')>=0&&hbT.indexOf('Ana Ruiz')>=0&&hbS.rows.some(r=>/^Earlier OK/.test(r.a)&&r.ind===true));
  t('house record (builder): no moved-price words when the price is the same',hbT.indexOf('agreed $150.00 credit')>=0&&hbT.indexOf('agreed $150.00 credit · now')<0,hbT.slice(0,900));
  t('house record (builder): an old OK still reads Approved by Old Name with its date, and no proof words',/Approved by Old Name · Nov 1[34], 2023/.test(hbT)&&!/Old Name[^"]*agreed/.test(hbT));
  $("state.session={role:'client',site:'sok1',auth:{uid:'uH'}};Sync.uid='uH';true");
  const hh=rec('client'),hhT=selTxt(hh);
  t('house record (homeowner): shows the agreed price, who and the date',hh.who==='client'&&hhT.indexOf('Approved by Ana Ruiz')>=0&&hhT.indexOf('agreed $2,500')>=0);
  t('house record (homeowner): never shows an earlier OK',hhT.indexOf('Earlier OK')<0&&hhT.indexOf('$2,200')<0&&JSON.stringify(hh).indexOf('Earlier')<0);
  /* not loaded on a live house */
  $("SELOK._rows={};true");
  const hn=rec('client').sections.find(x=>x.key==='selections');
  t('house record: proof list not loaded on a live house says so instead of an older-looking line',hn.notice.indexOf('could not be loaded')>=0);
  $("SELOK._err.sok1='permission-denied';true");
  const hr=rec('client').sections.find(x=>x.key==='selections');
  t('house record: a refused listener (rules not published) prints as before, no notice',!hr.notice&&JSON.stringify(hr.rows).indexOf('Approved')>=0&&JSON.stringify(hr.rows).indexOf('agreed')<0);
  $("SELOK._err={};true");

  /* 8. the listener: who subscribes, and a refused one stays quiet */
  const lis=(setup)=>{$("SELOK._rows={};SELOK._unsub={};SELOK._err={};__sk.listens=0;"+setup+";SELOK.attach(state.projects.find(x=>x.id==='sok1'));true");return {n:$("__sk.listens"),held:$("SELOK.loaded('sok1')")};};
  let L=lis("state.session={role:'client',site:'sok1',auth:{uid:'uH'}};Sync.uid='uH'");
  t('listener: the homeowner subscribes',L.n===1);
  L=lis("state.session={role:'builder',name:'You',auth:{uid:'uB'}};Sync.uid='uB'");
  t('listener: a builder with Money subscribes',L.n===1);
  L=lis("state.session={role:'builder',name:'You',auth:{uid:'uB'}};Sync.uid='uB';canGate=function(){return false;}");
  t('listener: Team with Money off never subscribes and holds nothing',L.n===0&&L.held===false);
  $("canGate=__sk.o.canGate;true");
  L=lis("state.session={role:'subs',site:'sok1',auth:{uid:'uC'}};Sync.uid='uC'");
  t('listener: a crew never subscribes and holds nothing',L.n===0&&L.held===false);
  const hc=J("houseExportParts(state.projects.find(x=>x.id==='sok1'),'builder')");
  t('crew: the house record is the homeowner subset with no proof line, no earlier OK, nothing held',hc.who==='client'&&selTxt(hc).indexOf('agreed')<0&&selTxt(hc).indexOf('Earlier')<0&&$("SELOK.list('sok1').length")===0);
  L=lis("state.session={role:'builder',name:'You',auth:{uid:'uB'}};Sync.uid='uB'");
  let threw=null;try{$("__sk.errCb({code:'permission-denied'})");}catch(e){threw=e;}
  t('listener: a refused listener does not throw and stays quiet (no cloud-sync-blocked state)',!threw&&$("SELOK.failed('sok1')")===true&&$("SELOK.loaded('sok1')")===false);
  $("state.session={role:'builder',name:'You'};Sync.mode='demo';true");
  $("SELOK._unsub={};SELOK._err={};__sk.listens=0;SELOK.attach(state.projects.find(x=>x.id==='sok1'));true");
  t('listener: never attaches off a live house',$("__sk.listens")===0);

  /* 9. source rules for this version */
  t('source: selok is read-only here (not in SYNC_COLLS) and the version string is clean',(function(){const m=SRC.match(/const SYNC_COLLS=[^;]*;/);return !!m&&m[0].indexOf('selok')<0;})()&&!/['";\\]/.test($("PLUMB_VERSION")));
  t('source: no new tab, room, door or screen words for this',SRC.indexOf("id=\"tab-selok\"")<0&&SRC.indexOf("openSelok")<0&&SRC.indexOf("renderSelok")<0);
  t('source: the sel patch gains no new field (approved, approvedAt, signed only)',SRC.indexOf("data:{approved:patch.approved,approvedAt:patch.approvedAt,signed:patch.signed}")>=0);

  /* clean up */
  $(`(function(){const o=__sk.o;toast=o.toast;appMode=o.am;canGate=o.canGate;Object.assign(Sync,{on:o.on,mode:o.mode,db:o.db,deviceId:o.dev,uid:o.uid,ready:o.ready,_shadow:o.sh,_sitesPulled:o.pulled});
    SELOK._rows=o.rows;SELOK._unsub=o.unsub;SELOK._err=o.err;if(o.fb)window.firebase=o.fb;else delete window.firebase;
    state.projects=state.projects.filter(x=>x.id!=='sok1');state.session=o.sess;state.activeId=o.ac;clientTab='home';localStorage.removeItem('plumb.errors');delete window.__sk;delete window.__skP;return true;})()`);
  t('clean up: the proof test house is gone and sync is restored',$("state.projects.some(x=>x.id==='sok1')")===false);
})();

/* ════ APPROVE THIS INVOICE WAITS FOR THE SERVER (2.462.0; F-1 2.464.0) ════
   A homeowner's Approve this invoice on a live house: Saving…, one minimal
   write, approved only after the server takes it, and a refusal leaves
   nothing queued. Since 2.464.0 (F-1) that write is the invoice's own record
   sites/{id}/inv/{invId}: data.status + data.approvedAt, merged (clientInvOk).
   Never the house doc (R2 refuses invoices there). */
S('invoice-approve-confirmed');
await (async function(){
  $(`(function(){
    window.__iv={writes:[],pend:null,toasts:[],o:{am:appMode,toast:toast,on:Sync.on,mode:Sync.mode,db:Sync.db,dev:Sync.deviceId,sh:Sync._shadow,pulled:Sync._sitesPulled,sess:state.session}};
    appMode=function(){return 'real';};clearInterval(_pkTick);_pkTick=null;   /* 2.539.0: the 4 s packet watcher would log a _pkDb error against this stub and push the expected entry out of errors[0] */
    toast=function(m){__iv.toasts.push(m);__iv.o.toast(m);};
    const p=JSON.parse(JSON.stringify(state.projects.find(x=>x.id==='p2')||state.projects[0]));
    p.id='ivl1';delete p.sample;p.members={uH:'client'};
    const it=[{label:'Quartz \\u2014 Countertops',amount:1850,selId:3}];
    p.invoices=[
      {id:'inv_a1',no:'INV-001',title:'Selections \\u2014 September',due:'2026-09-30',items:it,total:1850,status:'paid',t:1,sentBy:'Dean',payments:[{id:'py1',amount:1850,date:'2026-09-28',note:''}],paidAt:2},
      {id:'inv_a2',no:'INV-002',title:'Selections \\u2014 October',due:'2026-10-18',items:[{label:'Marble hex \\u2014 Tile',amount:120,selId:7}],total:120,status:'sent',t:3,sentBy:'Dean',payments:[]},
      {id:'inv_a3',no:'INV-003',title:'Selections \\u2014 finals',due:'2026-10-25',items:[{label:'French doors',amount:900,selId:9}],total:900,status:'sent',t:4,sentBy:'Dean',payments:[]}];
    state.projects.push(p);state.session={role:'client',site:'ivl1',auth:{uid:'uH'}};
    const w=path=>({set:(d,o)=>{__iv.path=path;__iv.writes.push({path:path,d:JSON.parse(JSON.stringify(d)),o:o});return new Promise((res,rej)=>{__iv.pend={res:res,rej:rej};});}});
    Sync.db={collection:c=>({doc:sid=>Object.assign(w(c+'/'+sid),{collection:sub=>({doc:id=>w(c+'/'+sid+'/'+sub+'/'+id)})})})};
    Object.assign(Sync,{on:true,mode:'live',deviceId:'devH',_sitesPulled:false});
    /* a phone that is in sync with the server */
    Sync._shadow={ivl1:{meta:_syncHash(JSON.stringify(metaOf(p))),mk:{invoices:_syncHash(JSON.stringify(p.invoices))},colls:{}}};
    window.__ivServer=JSON.stringify(p.invoices);
    localStorage.removeItem('plumb.errors');clientTab='specs';renderClient();return true;})()`);
  const P1="state.projects.find(x=>x.id==='ivl1')";
  const inv=i=>JSON.parse($("JSON.stringify("+P1+".invoices["+i+"])"));
  const open=id=>$("openInvoiceDetail('ivl1','"+id+"','client');true");
  const btn=()=>$("(function(){var b=document.querySelector('#infoBody .inv-ok');return b?(b.textContent+(b.disabled?'|disabled':'')):'';})()");
  const metaOps=()=>$("diffSiteOps(Sync._shadow.ivl1,"+P1+").filter(o=>o.kind==='meta').length");
  const tick=()=>new Promise(r=>setTimeout(r,20));
  open('inv_a2');
  t('live house: the invoice offers Approve with its total (2.528.0)',btn()==='Approve $120.00',btn());
  t('2.528.0: the note under it names the invoice, the amount and the due date',$("(function(){var b=document.querySelector('#infoBody .inv-ok');var n=b&&b.nextElementSibling;return n?n.textContent:'';})()").indexOf('INV-002 for $120.00, due 2026-10-18 looks right')>=0,$("(function(){var b=document.querySelector('#infoBody .inv-ok');var n=b&&b.nextElementSibling;return n?n.textContent:'';})()"));

  /* accepted */
  $("window.__ivP=invApprove('ivl1','inv_a2');true");await tick();
  t('accepted: the button says Saving… and is disabled while the server answers',btn()==='Saving…|disabled',btn());
  t('saving style: the disabled button is dimmed by the existing .btn[disabled] token (no new CSS)',SRC.indexOf('.btn[disabled]{opacity:.45;pointer-events:none;}')>=0&&$("(function(){var b=document.querySelector('#infoBody .inv-ok');return b?getComputedStyle(b).opacity:'none';})()")==='0.45',$("(function(){var b=document.querySelector('#infoBody .inv-ok');return b?getComputedStyle(b).opacity:'none';})()"));
  t('accepted: nothing changes here and no toast before the server answers',inv(1).status==='sent'&&inv(1).approvedAt===undefined&&$("__iv.toasts.length")===0,JSON.stringify(inv(1))+' '+$("JSON.stringify(__iv.toasts)"));
  const w0=JSON.parse($("JSON.stringify(__iv.writes[0]||null)"));
  t('F-1: one write, to the invoice record sites/ivl1/inv/inv_a2 (not the house doc)',$("__iv.writes.length")===1&&!!w0&&w0.path==='sites/ivl1/inv/inv_a2',w0&&w0.path);
  t('F-1: the write is only {data,updatedAt,updatedBy} with merge (clientInvOk outer keys)',
    !!w0&&Object.keys(w0.d).sort().join()==='data,updatedAt,updatedBy'&&w0.d.updatedBy==='devH'&&Number.isInteger(w0.d.updatedAt)&&!!(w0.o&&w0.o.merge),JSON.stringify(w0&&w0.d));
  t('F-1: data carries only status approved, an integer approvedAt and what was agreed to (2.528.0: approvedTotal, approvedBy); no lines or payments',
    !!w0&&Object.keys(w0.d.data).sort().join()==='approvedAt,approvedBy,approvedTotal,status'&&w0.d.data.status==='approved'&&Number.isInteger(w0.d.data.approvedAt)&&w0.d.data.approvedTotal===120&&w0.d.data.approvedBy==='',JSON.stringify(w0&&w0.d.data));
  t('F-1: no write anywhere carries meta or invoices',$("__iv.writes.every(function(x){return !('meta' in x.d)&&!/^sites\\/[^/]+$/.test(x.path);})")===true);
  $("invApprove('ivl1','inv_a2');true");await tick();
  t('accepted: a second tap while saving writes nothing',$("__iv.writes.length")===1);
  $("__iv.pend&&__iv.pend.res();true");await $("__ivP");await tick();
  t('accepted: approved here once the server took it',inv(1).status==='approved'&&!!w0&&inv(1).approvedAt===w0.d.data.approvedAt&&inv(1).approvedTotal===120,JSON.stringify(inv(1)));
  open('inv_a2');
  t('2.528.0: the approved invoice says for how much',$("document.getElementById('infoBody').textContent").indexOf('for $120.00')>=0);
  t('accepted: then the existing toast',$("__iv.toasts[__iv.toasts.length-1]")==='INV-002 approved',$("JSON.stringify(__iv.toasts)"));
  t('accepted: the invoice record is marked synced',$("(Sync._shadow.ivl1.colls.inv||{}).inv_a2")===$("_syncHash(JSON.stringify("+P1+".invoices[1]))"));
  t('accepted: no re-send - nothing queued (no house write, no inv write from a homeowner)',metaOps()===0&&$("diffSiteOps(Sync._shadow.ivl1,"+P1+").filter(o=>o.kind==='meta'||o.sub==='inv'||o.sub==='selm').length")===0,'ops='+$("JSON.stringify(diffSiteOps(Sync._shadow.ivl1,"+P1+").filter(o=>o.kind==='meta'||o.sub==='inv'||o.sub==='selm'))"));

  /* refused */
  $("window.__ivServer=JSON.stringify("+P1+".invoices);__iv.toasts=[];true");open('inv_a3');
  $("window.__ivP=invApprove('ivl1','inv_a3');true");await tick();
  t('refused: Saving… while waiting',btn()==='Saving…|disabled',btn());
  const nR0=$("__iv.writes.length");
  $("__iv.pend&&__iv.pend.rej({code:'permission-denied',message:'Missing or insufficient permissions.'});true");await tick();
  const wFb=JSON.parse($("JSON.stringify(__iv.writes[__iv.writes.length-1]||null)"));
  t('2.528.0: refused with the agreed amount, it tries once more the way the rules before 2.528.0 take it (status and approvedAt only)',$("__iv.writes.length")===nR0+1&&!!wFb&&Object.keys(wFb.d.data).sort().join()==='approvedAt,status',JSON.stringify(wFb&&wFb.d.data));
  $("__iv.pend&&__iv.pend.rej({code:'permission-denied',message:'Missing or insufficient permissions.'});true");await $("__ivP");await tick();
  t('refused: the invoice is still waiting here (no status, no approvedAt)',inv(2).status==='sent'&&inv(2).approvedAt===undefined,JSON.stringify(inv(2)));
  t('refused: #37\u2019s toast, word for word',$("JSON.stringify(__iv.toasts)")===JSON.stringify(['Not approved yet. Ask your builder to check your access.']),$("JSON.stringify(__iv.toasts)"));
  t('refused: the error is logged as a rules refusal',$("(function(){var a=JSON.parse(localStorage.getItem('plumb.errors')||'[]');return !!a[0]&&a[0].k==='rules'&&a[0].w==='invApprove'&&a[0].m.indexOf('permission-denied')>=0;})()"));
  t('refused: the button is back to Approve with its total',btn()==='Approve $900.00',btn());
  t('refused: nothing is queued, so it is never sent again',metaOps()===0&&$("JSON.stringify("+P1+".invoices)")===$("__ivServer"),'meta ops='+metaOps());
  $(P1+".buildBrief={note:'Sim brief after a refusal'};true");
  const nextOp=JSON.parse($("JSON.stringify(diffSiteOps(Sync._shadow.ivl1,"+P1+").filter(o=>o.kind==='meta')[0]||null)"));
  /* 2.463.0 (F-2): the house doc no longer carries invoices and a homeowner never writes inv */
  t('refused: the next save goes up without the refused change (no invoices in meta, no inv write)',!!nextOp&&!('invoices' in nextOp.data)&&$("diffSiteOps(Sync._shadow.ivl1,"+P1+").filter(o=>o.sub==='inv'||o.sub==='selm').length")===0,JSON.stringify(nextOp&&Object.keys(nextOp.data)));
  $("delete "+P1+".buildBrief;true");

  /* other error, offline */
  $("__iv.toasts=[];window.__ivP=invApprove('ivl1','inv_a3');true");await tick();
  $("__iv.pend&&__iv.pend.rej({code:'unavailable',message:'offline'});true");await $("__ivP");await tick();
  t('other error: nothing changes and the signal toast shows',inv(2).status==='sent'&&$("JSON.stringify(__iv.toasts)")===JSON.stringify(['Could not save \u2014 try again with a bar of signal']),$("JSON.stringify(__iv.toasts)"));
  $("__iv.toasts=[];Object.defineProperty(navigator,'onLine',{configurable:true,get:function(){return false;}});true");
  const nW=$("__iv.writes.length");
  await $("invApprove('ivl1','inv_a3')");await tick();
  t('offline: no write, nothing changes, the signal toast shows, not stuck on Saving…',$("__iv.writes.length")===nW&&inv(2).status==='sent'&&$("JSON.stringify(__iv.toasts)")===JSON.stringify(['Could not save \u2014 try again with a bar of signal'])&&btn()==='Approve $900.00',$("JSON.stringify(__iv.toasts)")+' '+btn());
  $("delete navigator.onLine;true");

  /* F-1: an invoice still only in legacy meta.invoices (no inv record once inv has answered): no write, the refused toast */
  $("__iv.toasts=[];Sync._pulled=Sync._pulled||{};Sync._pulled.ivl1={inv:true};Sync._shadow.ivl1.colls.inv={inv_a2:'x'};true");
  const nWl=$("__iv.writes.length");
  await $("invApprove('ivl1','inv_a3')");await tick();
  t('F-1: a legacy-only invoice (not in inv) is not sent: no write, still waiting, the existing refused toast',$("__iv.writes.length")===nWl&&inv(2).status==='sent'&&$("JSON.stringify(__iv.toasts)")===JSON.stringify(['Not approved yet. Ask your builder to check your access.'])&&btn()==='Approve $900.00',$("JSON.stringify(__iv.toasts)")+' '+btn());
  $("delete Sync._pulled.ivl1;true");
  /* F-1: the 2.462.0 cleanup of a refused meta.invoices approve is gone with the meta write itself */
  t('F-1: no code path writes the invoice list to the house doc, and the meta.invoices jam cleanup is gone',
    SRC.indexOf('meta:{invoices:list}')<0&&SRC.indexOf('invClearRefusedApprove')<0&&$("typeof invClearRefusedApprove")==='undefined');
  /* sample and demo keep the local path */
  $("__iv.toasts=[];state.session={role:'client',site:'p2',auth:{uid:'uH'}};true");
  const smp=$("(function(){var v=(state.projects.find(x=>x.id==='p2').invoices||[]).find(x=>x.status==='sent');return v?v.id:'';})()");
  const nW2=$("__iv.writes.length");
  if(smp)$("invApprove('p2','"+smp+"')");
  t('sample house: approves at once, no server write, the existing toast',!smp||($("state.projects.find(x=>x.id==='p2').invoices.find(x=>x.id==='"+smp+"').status")==='approved'&&$("__iv.writes.length")===nW2&&/ approved$/.test($("__iv.toasts[0]"))),'inv='+smp+' '+$("JSON.stringify(__iv.toasts)"));
  $("appMode=__iv.o.am;__iv.toasts=[];state.session={role:'client',site:'ivl1',auth:{uid:'uH'}};true");
  const nW3=$("__iv.writes.length");
  $("invApprove('ivl1','inv_a3')");
  t('demo: the local path, no server write',inv(2).status==='approved'&&$("__iv.writes.length")===nW3);
  t('wording: no new strings - #37\u2019s refused toast, the signal toast and Saving… are reused',
    SRC.split("'Not approved yet. Ask your builder to check your access.'").length===4&&SRC.indexOf('disabled aria-busy="true">Saving…</button>`')>=0);

  /* clean up */
  $(`(function(){const o=__iv.o;toast=o.toast;appMode=o.am;_pkWatch();Object.assign(Sync,{on:o.on,mode:o.mode,db:o.db,deviceId:o.dev,_shadow:o.sh,_sitesPulled:o.pulled});
    state.projects=state.projects.filter(x=>x.id!=='ivl1');state.session=o.sess;clientTab='home';try{closeInfo();}catch(e){}localStorage.removeItem('plumb.errors');delete window.__iv;delete window.__ivP;delete window.__ivServer;return true;})()`);
  t('clean up: the test house is gone and sync is restored',$("state.projects.some(x=>x.id==='ivl1')")===false);
})();

/* ════ R-1 ALLOWANCES · PR 3 (2.458.0) ════
   After an allowance is invoiced, a price change bills only the difference: a
   new charge (waits for the homeowner) or a new credit (no approval). The
   invoiced part is never re-billed or reset. Change orders: the app has none
   for the homeowner; contract adds stay builder-side. Budget-line margin uses
   item prices; Money shows allowance use per budget line. */
S('allowances-3');
(function(){
  const SEL=n=>"P().selections.find(function(s){return s.item==='"+n+"';})";
  const get=n=>JSON.parse($("JSON.stringify("+SEL(n)+"||null)"));
  const st=n=>JSON.parse($("JSON.stringify(chargeState(selCharge("+SEL(n)+",P())))"));
  const unb=n=>$("selUnbilledAmt(P(),"+SEL(n)+")");
  const hint=()=>({t:el('selCostHint').textContent,clay:el('selCostHint').classList.contains('c-clay')});
  const approve=id=>{asClient('p1');$("simSignoff("+id+")");asBuilder();$("state.activeId='p1'");};
  const card=id=>{const h=clientHTML('p1','specs');asBuilder();$("state.activeId='p1'");const m=h.split('id="clsel-'+id+'"')[1];return m?m.split('class="sel-row"')[0]:'';};
  const txt=h=>h.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  const bs=()=>JSON.parse($("JSON.stringify((function(b){return {net:b.net,billed:b.billed,unbilled:b.unbilled,waiting:b.waiting};})(billingSummary(P())))"));
  const lastInv=()=>JSON.parse($("JSON.stringify(P().invoices[P().invoices.length-1])"));
  const compose=id=>{$('invCompose()');const row=($("document.getElementById('invBody')?document.getElementById('invBody').innerHTML:''")||'');$('invTogglePick('+id+')');setVal('invTitle2','Sim3 invoice');setVal('invExLabel','');setVal('invExAmount','');return row;};
  const edit=(id,cost)=>{$("openEditSel("+id+")");setVal('selCost',String(cost));$("selAllowRefresh()");return hint();};
  asBuilder();$("state.activeId='p1'");
  const nInv=$("(P().invoices||[]).length");
  const L=$("(costLines(P()).find(function(l){return !l.selId;})||{}).id");
  const L2=$("(costLines(P()).filter(function(l){return !l.selId;})[1]||{}).id");
  $("openAddSel('Plumbing Fixtures')");setVal('selItem','Sim3 faucet');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','450');$("selAllowRefresh()");setVal('selCost','570');$("selAllowRefresh()");setVal('selLine',L);$("saveSel()");
  const s0=get('Sim3 faucet');approve(s0.id);
  /* (a) first invoice holds the approved $120 */
  const b0=bs();
  compose(s0.id);$('invSave(false)');const i1=lastInv();
  t('(a) the approved overage goes on an invoice as before',i1.items.length===1&&i1.items[0].amount===120&&String(i1.items[0].selId)===String(s0.id)&&get('Sim3 faucet').invoicedIn===i1.id&&st('Sim3 faucet').state==='invoiced'&&unb('Sim3 faucet')===0,JSON.stringify(i1.items));
  /* (a) price up after the invoice: only the difference waits */
  const h1=edit(s0.id,700);
  t('(a) sheet: the invoiced part is named and the new difference waits, in clay',h1.t==='$250.00 over the allowance. $120.00 is already invoiced. The homeowner has to approve the other $130.00 first.'&&h1.clay&&!el('selCost').readOnly,JSON.stringify(h1));
  const pre=get('Sim3 faucet');$("saveSel()");const s1=get('Sim3 faucet');const c1=st('Sim3 faucet');const b1=bs();
  t('(a) price up: the $130 difference waits; the invoiced $120 still counts and is not reset',s1.price===250&&s1.approved===false&&c1.state==='waiting'&&c1.billed===120&&c1.waiting===130&&c1.counted===120&&Math.abs(b1.net-b0.net)<0.005&&Math.abs(b1.waiting-b0.waiting-130)<0.005,JSON.stringify([c1,b0.net,b1.net]));
  t('(a) the sent invoice is never rewritten, and a waiting difference cannot be invoiced',JSON.stringify(lastInv().items)===JSON.stringify(i1.items)&&lastInv().total===i1.total&&unb('Sim3 faucet')===0&&!$("unbilledSelections(P()).some(function(x){return x.item==='Sim3 faucet';})"));
  const nt=JSON.parse($("JSON.stringify(Notify.selReapprove("+JSON.stringify(pre)+","+JSON.stringify(s1)+",'p1'))"));
  t('(a) the homeowner is asked again (same notice as PR 2)',!!nt&&nt.title==='Needs your OK again'&&nt.body==='Sim3 faucet is now $250.00 over the allowance',JSON.stringify(nt));
  const cd=txt(card(s0.id));
  t('(a) homeowner card waits on them and never shows builder cost',cd.indexOf('Allowance $450.00 · price $700.00 · $250.00 over · needs your OK')>=0&&(cd.match(/\$[\d,]+/g)||[]).join(',')==='$450,$700,$250',cd);
  /* approve: the difference goes on the next invoice, alone */
  approve(s0.id);
  const h2=edit(s0.id,700);$("closeAddSel()");
  t('(a) sheet: once approved, the difference goes on the next invoice (not clay)',h2.t==='$250.00 over the allowance. $120.00 is already invoiced. The other $130.00 goes on the next invoice.'&&!h2.clay,JSON.stringify(h2));
  const b2=bs();
  t('(a) approved: the $130 counts and is the only unbilled part',get('Sim3 faucet').approved===true&&st('Sim3 faucet').state==='approved'&&unb('Sim3 faucet')===130&&Math.abs(b2.net-b0.net-130)<0.005&&Math.abs(b2.unbilled-b1.unbilled-130)<0.005,JSON.stringify([b0,b1,b2]));
  const row=compose(s0.id);$('invSave(false)');const i2=lastInv();
  t('(a) the compose list and the new invoice carry only the $130 difference',row.indexOf('Sim3 faucet')>=0&&(row.split('Sim3 faucet')[1]||'').split('subrow')[0].indexOf('+$130')>=0&&i2.id!==i1.id&&i2.items.length===1&&i2.items[0].amount===130&&i2.total===130,JSON.stringify([i2.items,i2.total,txt(row)]));
  t('(a) after the second invoice nothing is left to bill or re-bill',st('Sim3 faucet').state==='invoiced'&&st('Sim3 faucet').billed===250&&unb('Sim3 faucet')===0&&$("composeSelections(P()).every(function(x){return x.item!=='Sim3 faucet';})"));
  /* price down after the invoice: a credit, no approval */
  const h3=edit(s0.id,500);
  t('(a) sheet: a lower price is credited on the next invoice (not clay)',h3.t==='$50.00 over the allowance. $250.00 is already invoiced. The other $200.00 goes on the next invoice as a credit.'&&!h3.clay,JSON.stringify(h3));
  $("saveSel()");const c3=st('Sim3 faucet');
  t('(a) price down: a $200 credit, no approval needed, invoiced $250 untouched',get('Sim3 faucet').approved===true&&c3.state==='credit'&&c3.waiting===0&&c3.delta===-200&&unb('Sim3 faucet')===-200&&Math.abs(bs().net-b0.net+70)<0.005,JSON.stringify(c3));
  compose(s0.id);$('invSave(false)');const i3=lastInv();
  t('(a) the credit goes on the next invoice as its own line',i3.items.length===1&&i3.items[0].amount===-200&&unb('Sim3 faucet')===0,JSON.stringify(i3.items));
  $("invVoid('p1','"+i3.id+"')");$("document.getElementById('promptInput').value='Wrong credit';true");$("confirmPrompt()");
  t('(a) voiding the credit invoice frees only the credit again',$("P().invoices.find(function(v){return v.id==='"+i3.id+"';}).status")==='void'&&unb('Sim3 faucet')===-200&&st('Sim3 faucet').billed===250);
  const h4=edit(s0.id,400);
  t('(a) sheet: under the allowance after an invoice',h4.t==='$50.00 under the allowance. $250.00 is already invoiced. The other $300.00 goes on the next invoice as a credit.',JSON.stringify(h4));
  const h5=edit(s0.id,450);$("closeAddSel()");
  t('(a) sheet: right at the allowance after an invoice',h5.t==='Right at the allowance. $250.00 is already invoiced. The other $250.00 goes on the next invoice as a credit.',JSON.stringify(h5));
  t('(a) a credit already invoiced is named as a credit',$("(function(){var p=P();var s={id:'x3',item:'x',allowance:450,cost:400,price:-50,approved:true,invoicedIn:'inv_x3'};p.invoices.push({id:'inv_x3',status:'sent',items:[{selId:'x3',amount:-50}],total:-50});var r=selReapproval(s,-50,p);p.invoices.pop();return JSON.stringify([r.billed,r.delta]);})()")==='[-50,0]'&&SRC.indexOf("'A '+fmtMoney(-b)+' credit':fmtMoney(b))+' is already invoiced.'")>=0);
  t('(a) a new selection never takes an id an invoice still names',$("(function(){var p=P();var hold=p.selections;var mx=hold.reduce(function(m,s){return Math.max(m,s.id);},0);p.invoices.push({id:'inv_idx',status:'void',items:[{selId:mx+5,amount:1}],total:1});openAddSel('Windows');document.getElementById('selItem').value='Sim3 id';document.getElementById('selPrice').value='10';saveSel();var s=p.selections.find(function(x){return x.item==='Sim3 id';});p.invoices.pop();return s&&s.id===mx+6;})()")===true);
  /* (f) plain selections: the old once-only rule */
  const pf=JSON.parse($("JSON.stringify(state.projects.map(function(p){var leg=(p.selections||[]).filter(function(x){return Number(x.price)&&SEL_STATUS.indexOf(x.status)>=1&&!x.invoicedIn&&!selIsAllowance(x);}).map(function(x){return x.id;}).join(',');var now=unbilledSelections(p).filter(function(x){return !selIsAllowance(x);}).map(function(x){return x.id;}).join(',');var plainInv=(p.selections||[]).filter(function(x){return x.invoicedIn&&!selIsAllowance(x);}).every(function(x){var c=chargeState(selCharge(x,p));return c.state==='invoiced'&&c.locked&&c.billed===undefined&&selUnbilledAmt(p,x)===0;});return {id:p.id,ok:leg===now&&plainInv};}))"));
  t('(f) plain selections bill once, exactly as before, on every house',pf.length>=5&&pf.every(x=>x.ok),JSON.stringify(pf.filter(x=>!x.ok)));
  /* (d) allowance use on Money */
  $("openAddSel('Lighting')");setVal('selItem','Sim3 light');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','300');$("selAllowRefresh()");setVal('selLine',L);$("saveSel()");
  const ar=JSON.parse($("JSON.stringify(allowanceRollup(P(),'"+L+"'))"));
  t('(d) rollup: allowances on the line, and item prices picked so far',ar.n===2&&ar.allowance===750&&ar.used===500,JSON.stringify(ar));
  const mrow=txt($("moneyLineRowHTML(costLines(P()).find(function(l){return l.id==='"+L+"';}),costLineRollup(P(),'"+L+"'))"));
  const mrow2=$("moneyLineRowHTML(costLines(P()).find(function(l){return l.id==='"+L2+"';}),costLineRollup(P(),'"+L2+"'))");
  t('(d) Money budget line says Allowances: $500.00 of $750.00 used; a line without allowances does not',mrow.indexOf('Allowances: $500.00 of $750.00 used')>=0&&mrow2.indexOf('Allowances:')<0,mrow);
  $("renderBudget()");
  t('(d) the line shows on the Money page',$("isWideBudget()")||$("document.getElementById('budgetBody').textContent").indexOf('Allowances: $500.00 of $750.00 used')>=0);
  t('(d) the homeowner never sees the rollup',['home','specs','money'].every(v=>{const h=clientHTML('p1',v);asBuilder();$("state.activeId='p1'");return String(h).indexOf('Allowances:')<0;}));
  /* (c) budget-line margin uses item price */
  const mg=JSON.parse($("JSON.stringify(costLineMargin(P(),'"+L+"'))"));const ex=$("costLineRollup(P(),'"+L+"').exposure");
  t('(c) margin: allowances on the line count their item price, not the overage',!!mg&&mg.price===500&&mg.cost===ex&&mg.margin===500-ex,JSON.stringify(mg));
  $("costLines(P()).find(function(l){return l.id==='"+L+"';}).selId="+JSON.stringify(s0.id));
  t('(c) margin: a line tied to the same allowance counts it once',$("costLineMargin(P(),'"+L+"').price")===500);
  $("openCostLine('"+L+"')");const ch=txt($("document.getElementById('clMargin').innerHTML"));$("closeCostLine&&closeCostLine()");
  t('(c) the cost-line sheet shows Homeowner pays the item price',ch.indexOf('Homeowner pays $500.00 · your cost '+$("fmtMoney(costLineRollup(P(),'"+L+"').exposure)"))===0,ch);
  $("delete costLines(P()).find(function(l){return l.id==='"+L+"';}).selId");
  const pm=$("(function(){var p=P();var l=costLines(p).find(function(x){return x.selId;});if(!l)return true;var s=p.selections.find(function(x){return String(x.id)===String(l.selId);});return !s||selIsAllowance(s)||costLineMargin(p,l.id).price===(Number(s.price)||0)+p.selections.filter(function(x){return selIsAllowance(x)&&String(x.costLineId)===String(l.id)&&x!==s;}).reduce(function(a,x){return a+(Number(x.cost)||0);},0);})()");
  t('(c) a plain selection tied to a line still uses its price',pm===true);
  /* (b) change orders: contract adds stay builder-side */
  const cb=bs();const cid=$("(costContracts(P())[0]||{}).id");
  $("(function(){var c=P().costs.find(function(a){return a.id==='"+cid+"';});c.adds=(c.adds||[]).concat([{amount:5000,note:'Sim3 CO',t:Date.now()}]);})()");
  const ca=bs();
  t('(b) a contract add (crew change order) never touches homeowner billing',!!cid&&JSON.stringify(ca)===JSON.stringify(cb),JSON.stringify([cb,ca]));
  $("(function(){var c=P().costs.find(function(a){return a.id==='"+cid+"';});c.adds=c.adds.filter(function(x){return x.note!=='Sim3 CO';});if(!c.adds.length)delete c.adds;})()");
  /* clean up */
  $("(function(){var p=P();var ids=p.selections.filter(function(x){return String(x.item||'').indexOf('Sim3 ')===0;}).map(function(x){return x.id;});p.selections=p.selections.filter(function(x){return ids.indexOf(x.id)<0;});p.invoices=p.invoices.filter(function(v){return !(v.items||[]).some(function(it){return ids.indexOf(it.selId)>=0;});});})()");
  t('clean up: no Sim3 records left',$("(P().invoices||[]).length")===nInv&&!$("P().selections.some(function(x){return String(x.item||'').indexOf('Sim3 ')===0;})"));
  t('wording: PR 3 strings, curly apostrophes',SRC.indexOf("' The homeowner has to approve the other '+fmtMoney(d)+' first.'")>=0&&SRC.indexOf("homeowner\u2019s approval.'")<0&&SRC.indexOf("' goes on the next invoice.'")>=0&&SRC.indexOf("' goes on the next invoice as a credit.'")>=0&&SRC.indexOf("difference is credited on the next invoice")<0&&SRC.indexOf("'Right at the allowance.'")>=0&&SRC.indexOf("Allowances: '+fmtMoney(al.used)+' of '+fmtMoney(al.allowance)+' used")>=0&&SRC.indexOf('Already invoiced, so the allowance')<0);
})();

/* ════ SELECTION SHEET: HOW IT’S PRICED (2.459.0) ════
   A two-option switch above the price fields: Upgrade or credit (the upgrade
   field) or Allowance (allowance, price, budget line, credit setting). New
   items start on Upgrade or credit; an allowance item opens on Allowance.
   Saving on Upgrade or credit drops the allowance. Std reads Included. */
S('price-switch');
(function(){
  const SEL=n=>"P().selections.find(function(s){return s.item==='"+n+"';})";
  const get=n=>JSON.parse($("JSON.stringify("+SEL(n)+"||null)"));
  const on=id=>el(id).classList.contains('on');
  const shown=id=>{let e=el(id);while(e){if(e.style&&e.style.display==='none')return false;e=e.parentElement;}return true;};
  const txt=h=>String(h).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  /* defaults */
  $("openAddSel('Lighting')");
  t('switch: label How it\u2019s priced, two options, in-sheet .seg (not a tab bar), above the price fields',$("(function(){var m=document.getElementById('selMode');var l=m.previousElementSibling;return m.classList.contains('seg')&&m.querySelectorAll('button').length===2&&l.textContent==='How it\u2019s priced'&&m.querySelectorAll('button')[0].textContent==='Upgrade or credit'&&m.querySelectorAll('button')[1].textContent==='Allowance'&&!!(m.compareDocumentPosition(document.getElementById('selAllow'))&4)&&!!(m.compareDocumentPosition(document.getElementById('selPrice'))&4)&&!m.closest('.tabbar,.tabs,nav');})()")===true);
  t('default: a new item starts on Upgrade or credit',on('selModeUp')&&!on('selModeAl'));
  /* show/hide */
  t('Upgrade or credit: only the upgrade field and its hint',shown('selPrice')&&!shown('selAllow')&&!shown('selAllowHint')&&!shown('selCost')&&!shown('selLine')&&!el('selCredit'));
  $("setSelMode(true)");
  t('Allowance: allowance + explainer + price + budget line + credit setting; no upgrade field',on('selModeAl')&&!on('selModeUp')&&shown('selAllow')&&el('selAllowHint').textContent==='The amount the contract sets aside for this item.'&&shown('selCost')&&shown('selLine')&&!el('selCredit')&&!shown('selPrice'));
  t('Allowance: the price field is "Price of what they picked", with Agency\u2019s hint',$("document.getElementById('selCost').previousElementSibling.textContent")==='Price of what they picked'&&el('selCostHint').textContent==='Add the price once the homeowner picks.',el('selCostHint').textContent);
  setVal('selItem','Sim4 sconce allowance');setVal('selStatus','selected');setVal('selAllow','300');$("selAllowRefresh()");setVal('selCost','360');$("selAllowRefresh()");$("saveSel()");
  const a0=get('Sim4 sconce allowance');
  t('Allowance side saves an allowance item as today',!!a0&&a0.allowance===300&&a0.cost===360&&a0.price===60,JSON.stringify(a0));
  $("openEditSel("+a0.id+")");
  t('default: editing an allowance item opens on Allowance with its numbers',on('selModeAl')&&el('selAllow').value==='300'&&el('selCost').value==='360'&&shown('selAllow')&&!shown('selPrice'));
  /* switching back and forth keeps what was typed until save */
  $("setSelMode(false)");$("setSelMode(true)");
  t('switching sides without saving keeps the allowance numbers',el('selAllow').value==='300'&&el('selCost').value==='360');
  /* Allowance -> Upgrade clears the allowance on save */
  $("setSelMode(false)");setVal('selPrice','150');$("saveSel()");
  const a1=get('Sim4 sconce allowance');
  t('saving on Upgrade or credit clears the allowance: a plain upgrade',a1.allowance==null&&a1.cost==null&&a1.costLineId==null&&a1.price===150&&$("selIsAllowance("+SEL('Sim4 sconce allowance')+")")===false,JSON.stringify(a1));
  $("openEditSel("+a1.id+")");
  t('default: editing a plain item opens on Upgrade or credit',on('selModeUp')&&shown('selPrice')&&!shown('selAllow'));
  /* Upgrade -> Allowance works as today */
  $("setSelMode(true)");setVal('selAllow','100');$("selAllowRefresh()");setVal('selCost','250');$("selAllowRefresh()");$("saveSel()");
  const a2=get('Sim4 sconce allowance');
  t('Upgrade or credit -> Allowance: saves as an allowance, the overage from the math',a2.allowance===100&&a2.cost===250&&a2.price===150,JSON.stringify(a2));
  /* a stray allowance typed then left on Upgrade is ignored */
  $("openAddSel('Lighting')");setVal('selItem','Sim4 plain');setVal('selStatus','selected');$("setSelMode(true)");setVal('selAllow','500');$("setSelMode(false)");setVal('selPrice','75');$("saveSel()");
  const p0=get('Sim4 plain');
  t('an allowance typed on the Allowance side but saved on Upgrade or credit is not kept',!!p0&&p0.price===75&&!('allowance' in p0),JSON.stringify(p0));
  /* Included */
  $("openAddSel('Lighting')");setVal('selItem','Sim4 included');setVal('selStatus','selected');setVal('selPrice','0');$("saveSel()");
  const inc=get('Sim4 included');
  const card=(function(){const h=clientHTML('p1','specs');asBuilder();$("state.activeId='p1'");const m=h.split('id="clsel-'+inc.id+'"')[1];return m?m.split('class="sel-row"')[0]:'';})();
  t('Std reads Included: the money chip and the homeowner card',$("selMoney(0)")==='Included'&&txt(card).indexOf('Included')>=0&&txt(card).indexOf('Std')<0,txt(card));
  /* cost-line sheet: the margin sits under Budget amount, not under the selection field */
  t('budget line sheet: the margin sits under Budget amount, not right under Tied to a homeowner selection',$("(function(){var m=document.getElementById('clMargin');var b=document.getElementById('clBudget');var s=document.getElementById('clSel');return !!(b.compareDocumentPosition(m)&4)&&!!(m.compareDocumentPosition(s)&4)&&s.nextElementSibling!==m;})()")===true);
  $("closeAddSel()");
  $("(function(){var p=P();p.selections=p.selections.filter(function(x){return String(x.item||'').indexOf('Sim4 ')!==0;});})()");
  t('wording: switch strings word for word, curly apostrophes',SRC.indexOf('>How it\u2019s priced<')>=0&&SRC.indexOf("How it's priced")<0&&SRC.indexOf('>Upgrade or credit<')>=0&&SRC.indexOf('>The amount the contract sets aside for this item.<')>=0&&SRC.indexOf('>Price of what they picked<')>=0&&SRC.indexOf('>Item price<')<0&&SRC.indexOf("'Add the price once the homeowner picks.'")>=0&&SRC.indexOf('Add the item price once')<0&&SRC.indexOf('>Upgrade or credit amount<')>=0&&SRC.indexOf('Upgrade $ or credit')<0&&SRC.indexOf('placeholder="e.g. 2100"')>=0&&SRC.indexOf('placeholder="e.g. 2100, or -800 for a credit"')<0&&SRC.indexOf('Allowance and price can\u2019t be less than $0.')>=0&&SRC.indexOf("'Std'")<0);
})();

/* ════ MONEY WORDS (2.460.0) ════
   Agency's builder-language swaps (swaps.md 10/4), the On/Under budget rule on
   the house Money line, and the homeowner's credit balance reading as a credit. */
/* ════ crew home: live crew see the houses the server has them on (Peter's +sub iPhone, 11/23) ════ */
S('crew-home-live');
{const R=JSON.parse($(`(function(){
  const save={projects:state.projects,session:state.session,active:state.activeId,pulled:Sync._sitesPulled,on:Sync._onServer,sl:Sync._serverList,cm:Sync._cloudMembers,sel:subSel};
  const _am=appMode,_pe=persist,_lsp=laSaveProfile,_lsh=laSaveHat,_lp=laProfile,_le=logEvent;
  const R={};
  try{
    appMode=function(){return 'real';};persist=function(){};laSaveProfile=function(){};laSaveHat=function(){};laProfile=function(){return null;};logEvent=function(){};
    const U='uSUBX';
    const bmt={id:'bmtX',street:'509 Beaumont Park',city:'Bloomfield',items:[],docs:[],bookings:[],subs:[{id:'s7',name:'Metro Appliance',specialty:'general',cleared:null},{id:'s8',name:'Lakeside Crew',specialty:'appliance',cleared:null}],members:{bX:'builder'},memberInfo:{}};
    bmt.members[U]='sub';bmt.memberInfo[U]={name:'Lakeside Crew',subId:'s7',trade:'general'};
    const cal={id:'calX',street:'288 Calderwood Ln',city:'Ferndale',items:[],docs:[],bookings:[],subs:[{id:'p2e',name:'Northwind Mechanical',specialty:'hvac',cleared:Date.now()}]};
    const other={id:'othX',street:'12 Other St',items:[],docs:[],bookings:[],subs:[{id:'o1',name:'Northwind Mechanical',specialty:'hvac',cleared:null}],members:{zz:'sub'},memberInfo:{zz:{name:'Northwind Mechanical'}}};
    state.projects=[cal,bmt,other];Sync._sitesPulled=false;Sync._onServer={};Sync._cloudMembers={};
    const ids=function(){return subProjects().map(function(p){return p.id;}).join(',');};
    state.session={role:'subs',name:'Northwind Mechanical',mode:'real',auth:{uid:U}};
    R.wrongIds=ids();R.wrongVis=visibleProjects().map(function(p){return p.id;}).join(',');
    R.subIdTrade=subTradeFor(bmt).id;
    applyLiveRole();R.prePullName=state.session.name;
    Sync._sitesPulled=true;Sync._serverList={bmtX:true,othX:true};Sync._onServer={bmtX:true,othX:true};   /* 2.522.0: names come only from server-sent houses */
    applyLiveRole();R.healed=state.session.name;R.healedSub=String((state.session.member||{}).subId||'');R.healedRole=state.session.role;
    state.session={role:'subs',name:'',mode:'real',auth:{uid:U}};
    R.noMemIds=ids();applyLiveRole();R.noMemName=state.session.name;
    bmt.memberInfo[U]={name:'Lakeside Crew'};R.byName=subTradeFor(bmt).id;
    bmt.memberInfo[U]={};state.session={role:'subs',name:'Metro Appliance',mode:'real',auth:{uid:U}};R.bySession=subTradeFor(bmt).id;
    bmt.memberInfo[U]={name:'Metro Appliance',subId:'s7'};
    const ghost={id:'ghX',street:'1 Ghost Rd',items:[],docs:[],bookings:[],subs:[{id:'g',name:'Metro Appliance',specialty:'general'}],members:{},memberInfo:{}};
    ghost.members[U]='sub';ghost.memberInfo[U]={subId:'g'};
    state.projects=[cal,bmt,other,ghost];
    Sync._sitesPulled=false;Sync._serverList={};R.prePull=ids();Sync._sitesPulled=true;Sync._onServer={bmtX:true,othX:true};Sync._serverList={bmtX:true,othX:true};R.postPull=ids();
    state.session={role:'subs',name:'Metro Appliance',mode:'real',auth:{uid:U}};subSel=null;renderSubView();
    const h=document.getElementById('svBody').innerHTML;R.render=h.indexOf('509 Beaumont Park')>=0&&h.indexOf('Calderwood')<0&&h.indexOf('Ghost')<0;R.who=document.getElementById('svWho').textContent;
    appMode=_am;Sync._sitesPulled=false;Sync._onServer={};Sync._serverList={};
    state.session={role:'subs',name:'Northwind Mechanical'};R.demoIds=ids();R.demoTrade=subTradeFor(cal).id;
  }finally{appMode=_am;persist=_pe;laSaveProfile=_lsp;laSaveHat=_lsh;laProfile=_lp;logEvent=_le;
    state.projects=save.projects;state.session=save.session;state.activeId=save.active;Sync._sitesPulled=save.pulled;Sync._onServer=save.on;Sync._serverList=save.sl;Sync._cloudMembers=save.cm;subSel=save.sel;}
  return JSON.stringify(R);})()`));
  t('2.522.0: before the server list arrives, a wrong saved crew name is left alone (no naming from local copies)',R.prePullName==='Northwind Mechanical',R.prePullName);
  t('a wrong saved crew name (Northwind) still lists the house the server has this login on as crew (Beaumont), and not the stale local Calderwood copy',R.wrongIds==='bmtX'&&R.wrongVis==='bmtX',JSON.stringify(R));
  t('the crew row comes from memberInfo subId first (Metro Appliance row), over memberInfo name',R.subIdTrade==='general',R.subIdTrade);
  t('applyLiveRole corrects a wrong saved crew name while already crew: the session becomes the roster row (Metro Appliance, s7)',R.healed==='Metro Appliance'&&R.healedSub==='s7'&&R.healedRole==='subs',R.healed+' '+R.healedSub);
  t('no saved member or name: the houses still list, and the crew name is filled from the house, not the account name',R.noMemIds==='bmtX'&&R.noMemName==='Metro Appliance',R.noMemIds+' '+R.noMemName);
  t('row fallback: memberInfo name when there is no subId, then the saved crew name',R.byName==='appliance'&&R.bySession==='general',R.byName+' '+R.bySession);
  t('once the server list has arrived, a local member copy it did not send drops out of the crew list',R.prePull==='bmtX,ghX'&&R.postPull==='bmtX',R.prePull+' / '+R.postPull);
  t('Your houses renders 509 Beaumont Park as Metro Appliance, no Calderwood, no stale copy',R.render&&R.who==='Metro Appliance · Crew',R.who);
  t('demo mode is unchanged: crew houses still match by name',R.demoIds==='calX,othX'&&R.demoTrade==='hvac',R.demoIds);
  t('sign-in never uses the account display name as a crew name',$("String(laEnter).indexOf(\"name:m.name||p.name||p.email\")<0&&String(laEnter).indexOf(\"p.provider==='firebase'?''\")>=0"));
}
S('crew-home-server-list');
/* 2.522.0 (Peter's +sub iPhone, 11/24): a live crew phone held a stale local Calderwood copy (members[uid]='sub',
   Northwind row). The sites handler redrew before it marked the server's answer, so the copy stayed listed and named
   the crew. Now: the answer is marked first, the first answer always redraws, local houses the server did not send are
   dropped with their held saves, the crew name comes only from server-sent houses, and a refused house list retries. */
{
$(`(function(){
  window.__c={writes:[],sitesH:null,sitesErr:null,attaches:0,renders:[],hats:[],tok:[],subs:0};
  window.__cSave={projects:state.projects,session:state.session,active:state.activeId,am:appMode,rr:rerenderCurrent,lsp:laSaveProfile,lsh:laSaveHat,lp:laProfile,le:logEvent,pe:persist,plo:persistLocalOnly,toast:window.toast,fb:window.firebase,sub:Sync.subscribe};
  appMode=function(){return 'real';};persist=function(){};persistLocalOnly=function(){};logEvent=function(){};window.toast=function(){};
  laProfile=function(){return {uid:'uSUBC',name:'Northwind Mechanical',member:{role:'sub',name:'Northwind Mechanical'}};};
  laSaveProfile=function(){};laSaveHat=function(p){__c.hats.push(JSON.parse(JSON.stringify(p.member||{})));};
  rerenderCurrent=function(){__c.renders.push({pulled:Sync._sitesPulled,calOk:crewCloudOk({id:'calC'}),ids:subProjects().map(function(p){return p.id;}).join(',')});try{applyLiveRole();}catch(e){}};
  const coll=sub=>({doc:id=>({set:()=>{__c.writes.push(sub+'/'+id);return Promise.resolve();},delete:()=>Promise.resolve()}),where:()=>coll(sub),onSnapshot:(o,h)=>()=>{}});
  Sync.db={collection:()=>({where:()=>({onSnapshot:(o,h,e)=>{__c.attaches++;__c.sitesH=h;__c.sitesErr=e;return ()=>{};}}),
    doc:id=>({set:()=>{__c.writes.push('site/'+id);return Promise.resolve();},get:()=>Promise.reject({code:'permission-denied'}),collection:sub=>coll(sub)})})};
  Object.assign(Sync,{mode:'live',uid:'uSUBC',authKind:'account',deviceId:'devC',on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{},_shadow:{},_refused:{},_pushing:{},_pushAgain:{},_gateDelays:[0],_liveRetryN:0,_liveRetryBase:1,_permToasted:true});
  state.session={role:'subs',name:'Northwind Mechanical',mode:'real',auth:{uid:'uSUBC'},member:{role:'sub',name:'Northwind Mechanical'}};
  const cal={id:'calC',street:'288 Calderwood Ln',city:'Ferndale',items:[],docs:[],bookings:[],selections:[],logs:[],subs:[{id:'p2e',name:'Northwind Mechanical',specialty:'hvac',cleared:Date.now()}],members:{uSUBC:'sub'},memberInfo:{uSUBC:{name:'Northwind Mechanical'}}};
  const bmt={id:'bmtC',street:'509 Beaumont Park',city:'Grosse Pointe',items:[],docs:[],bookings:[],selections:[],logs:[],subs:[{id:'s7',name:'Metro Appliance',specialty:'general',cleared:null},{id:'s8',name:'Lakeside Crew',specialty:'appliance',cleared:null}],members:{bC:'builder',uSUBC:'sub'},memberInfo:{uSUBC:{name:'Metro Appliance',subId:'s7'}}};
  state.projects=[cal,bmt];state.activeId='calC';
  Sync.subscribe();
  Sync._held.calC=cal;Sync._refused['calC|meta||']={h:'x'};
  return true;})()`);
/* cache answer first: nothing marked yet; the stale copy is still on screen and names nobody */
$(`__c.sitesH({metadata:{fromCache:true},docs:[{id:'bmtC'}],docChanges:()=>[]});true`);
const cA=JSON.parse($(`JSON.stringify({pulled:Sync._sitesPulled,name:state.session.name,role:(liveRoleFromSites()||{}).name||''})`));
t('2.522.0: before the server answers, local copies never name the crew (no role from a house the server has not sent)',cA.pulled===false&&cA.role===''&&cA.name==='Northwind Mechanical',JSON.stringify(cA));
/* server answer with NO changes: still redraws once, already marked */
$(`__c.sitesH({metadata:{fromCache:false},docs:[{id:'bmtC'}],docChanges:()=>[]});true`);
await new Promise(r=>setTimeout(r,60));
const cB=JSON.parse($(`JSON.stringify({renders:__c.renders,ids:state.projects.map(function(p){return p.id;}).join(','),held:Object.keys(Sync._held),refused:Object.keys(Sync._refused),active:state.activeId,sl:Object.keys(Sync._serverList)})`));
t('2.522.0: the first server answer redraws even when nothing in it changed, and it is marked before the redraw',cB.renders.length===1&&cB.renders[0].pulled===true&&cB.renders[0].calOk===false,JSON.stringify(cB.renders));
t('2.522.0: the redraw lists only the house the server sent (Beaumont), not the stale local Calderwood',cB.renders.length&&cB.renders[0].ids==='bmtC',JSON.stringify(cB.renders));
t('2.522.0: a live crew drops the local house the server did not send, with its held and refused saves',cB.ids==='bmtC'&&cB.held.indexOf('calC')<0&&cB.refused.length===0&&cB.active==='bmtC'&&cB.sl.join()==='bmtC',JSON.stringify(cB));
const cC=JSON.parse($(`JSON.stringify({name:state.session.name,sub:String((state.session.member||{}).subId||''),role:state.session.role,hat:__c.hats[__c.hats.length-1]||null})`));
t('2.522.0: the crew name becomes the server house roster row (Metro Appliance, s7), and the saved hat is corrected too',cC.name==='Metro Appliance'&&cC.sub==='s7'&&cC.role==='subs'&&cC.hat&&cC.hat.name==='Metro Appliance'&&cC.hat.subId==='s7',JSON.stringify(cC));
await $("Sync.pushAll()");await $("Promise.resolve(Sync._flushHeld())");
await new Promise(r=>setTimeout(r,60));
t('2.522.0: the dropped Calderwood copy is never offered to the server (no create or update retries)',!$("__c.writes.join()").includes('calC'),$("__c.writes.join()"));
const cD=$(`(function(){var n=__c.renders.length;__c.sitesH({metadata:{fromCache:false},docs:[{id:'bmtC'}],docChanges:()=>[]});return __c.renders.length-n;})()`);
t('2.522.0: a later unchanged server answer does not redraw again',cD===0,String(cD));
/* a builder phone keeps houses the server has not sent yet (new on this phone) */
const cE=$(`(function(){var s=state.session,pr=state.projects;state.session={role:'builder',name:'B',mode:'real',auth:{uid:'uSUBC'}};state.projects=[{id:'newB',members:{uSUBC:'builder'}}];Sync._serverList={};var r=Sync._crewPrune();var ids=state.projects.map(function(p){return p.id;}).join(',');state.session=s;state.projects=pr;Sync._serverList={bmtC:true};return r+':'+ids;})()`);
t('2.522.0: only a live crew drops unsent houses; a builder keeps a house new on this phone',cE==='false:newB',cE);
/* refused house list: refresh the token and listen again, with a cap */
$(`window.firebase={auth:function(){return {currentUser:{uid:'uSUBC',isAnonymous:false,getIdToken:function(f){__c.tok.push(f);return Promise.resolve('x');}}};}};__c.attaches=0;Sync._liveRetryN=0;true`);
$(`__c.sitesErr({code:'permission-denied'});true`);
await new Promise(r=>setTimeout(r,60));
const cF=JSON.parse($(`JSON.stringify({tok:__c.tok,att:__c.attaches,n:Sync._liveRetryN})`));
t('2.522.0: a refused house list refreshes the account token and listens again',cF.tok.length===1&&cF.tok[0]===true&&cF.att===1,JSON.stringify(cF));
$(`__c.attaches=0;__c.tok=[];__c.sitesErr({code:'unavailable'});true`);
await new Promise(r=>setTimeout(r,40));
t('2.522.0: only a rules refusal retries (other errors are left to the Firestore client)',$("__c.attaches")===0);
$(`Sync._liveRetryN=6;__c.attaches=0;__c.sitesErr({code:'permission-denied'});true`);
await new Promise(r=>setTimeout(r,200));
t('2.522.0: the retry stops after six tries',$("__c.attaches")===0&&$("Sync._liveRetryN")===7,String($("Sync._liveRetryN")));
$(`__c.sitesH({metadata:{fromCache:false},docs:[{id:'bmtC'}],docChanges:()=>[]});true`);
t('2.522.0: the next server answer resets the retry count',$("Sync._liveRetryN")===0);
t('2.522.0: the wait doubles from 2 s and is capped at 60 s',$("String(Sync._liveRetry)").indexOf("(this._liveRetryBase||2000)*Math.pow(2,n-1),60000")>=0);
$(`(function(){const S=__cSave;clearTimeout(Sync._liveRetryT);clearTimeout(Sync._baseT);
  appMode=S.am;rerenderCurrent=S.rr;laSaveProfile=S.lsp;laSaveHat=S.lsh;laProfile=S.lp;logEvent=S.le;persist=S.pe;persistLocalOnly=S.plo;window.toast=S.toast;
  if(S.fb===undefined)delete window.firebase;else window.firebase=S.fb;
  state.projects=S.projects;state.session=S.session;state.activeId=S.active;
  Object.assign(Sync,{mode:null,db:null,on:false,uid:null,unsub:[],_listening:{},_collGen:{},_reArmed:{},_shadow:{},_held:{},_pulled:{},_onServer:{},_serverList:{},_sitesPulled:false,_refused:{},_pushing:{},_pushAgain:{},_gateDelays:null,_liveRetryN:0,_liveRetryBase:null,_permToasted:false});
  delete window.__c;delete window.__cSave;return true;})()`);
}
S('money-words');
(function(){
  const txt=h=>String(h).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  /* house Money tile and briefing strip: Paid {paid} of {net} · owed {out} (Agency 10/4) */
  const ml=$("(function(){var p=JSON.parse(JSON.stringify(P()));p.selections=[{id:1,item:'x',cat:'Windows',status:'selected',price:1000}];p.invoices=[];p.payments=[{id:'y',amount:400,label:'Deposit'}];return houseMoneyLine(p);})()");
  t('Money line: Paid {paid} of {net} · owed {out}',ml==='Paid\u00a0$400.00 of\u00a0$1,000.00\u00a0· owed\u00a0$600.00',ml);
  $("nyOpenHouse('p1')");
  const hd=JSON.parse($("JSON.stringify({door:(document.querySelector('#houseBody [data-door=money] .m')||{}).textContent||'',strip:(document.querySelector('#houseBody .pkt-strip .meta')||{}).textContent||'',line:houseMoneyLine(P())})"));
  $("try{closeHouse();}catch(e){}");asBuilder();$("state.activeId='p1'");
  t('house Money tile and briefing strip both use the short line',hd.door===hd.line&&hd.line.indexOf('Paid\u00a0')===0&&hd.strip.indexOf(hd.line)>=0&&hd.strip.indexOf('Upgrades & credits')<0,JSON.stringify(hd));
  /* On budget only when exactly on */
  const bl=JSON.parse($("JSON.stringify([700,1000,1300].map(function(spent){var p=JSON.parse(JSON.stringify(P()));p.selections=[];p.invoices=[];p.payments=[];p.costs=[{rt:'line',id:'L',label:'x',budget:1000},{rt:'actual',id:'A',lineId:'L',kind:'spent',amount:spent}];return houseMoneyLine(p);}))"));
  t('budget line: Under budget · {x} left when under; On budget only when exact; {x} over budget when gone over (Agency 10/5)',bl[0]==='Under\u00a0budget\u00a0· $300.00\u00a0left'&&bl[1]==='On budget'&&bl[2]==='$300.00\u00a0over\u00a0budget',JSON.stringify(bl));
  /* homeowner credit balance (PM) */
  t('homeowner line: below $0.00 reads as a credit, a positive amount',$("clientStillToPayLine(-250)")==='$250.00 credit'&&$("clientStillToPayLine(300)")==='$300.00 still to pay'&&$("clientStillToPayLine(0)")==='$0.00 still to pay');
  const out0=$("billingSummary(P()).out");
  $("P().payments=(P().payments||[]).concat([{id:'sim_mw_pay',amount:"+(Math.round(out0)+500)+",label:'Sim overpay',t:Date.now()}])");
  const neg=JSON.parse($("JSON.stringify({out:billingSummary(P()).out,line:clientCostsHTML(P()).line})"));
  const home=txt(clientHTML('p1','home'));asBuilder();$("state.activeId='p1'");
  t('homeowner with a negative balance: the Money door says $X credit, never still to pay',neg.out<-0.005&&neg.line==='$'+Math.abs(neg.out).toLocaleString()+'.00 credit'&&home.indexOf(neg.line)>=0&&home.indexOf('still to pay')<0,JSON.stringify(neg));
  $("P().payments=P().payments.filter(function(x){return x.id!=='sim_mw_pay';})");
  /* approve words on the builder's selection list */
  const sl=$("(function(){renderSelections();return document.body.innerHTML;})()");
  t('builder selection chip says ✓ Approved / Waiting; tiles say Waiting approval',(sl.indexOf(' Approved</span>')>=0||sl.indexOf('>✓ Approved<')>=0||sl.indexOf('>Waiting<')>=0)&&sl.indexOf('>✓ Signed<')<0&&sl.indexOf('Awaiting<br>sign-off')<0&&SRC.indexOf('<div class="l">Waiting<br>approval</div>')>=0);
  /* installed refusal toast */
  const tst=$("(function(){var s=P().selections.find(function(x){return !x.approved&&x.status!=='pending';});if(!s)return 'none';var o=window.toast,m=[];window.toast=function(x){m.push(x);};setSelStatus(s.id,'installed');window.toast=o;return m[0]||'';})()");
  t('an unapproved item cannot be marked Installed, in Agency\u2019s words',tst==='The homeowner hasn\u2019t approved this yet, so it can\u2019t be marked Installed.',tst);
  /* delete a payment: title and toast */
  const dp=$("(function(){var a=(P().costs||[]).find(function(x){return x.rt==='actual'&&x.kind==='spent';});if(!a)return 'none';openCostActual(a.id);var hold=JSON.stringify(P().costs);var o=window.toast,m=[];window.toast=function(x){m.push(x);};deleteCostActual();var t1=document.getElementById('ocTitle').textContent;ocConfirm();window.toast=o;var r=t1+'|'+(m[0]||'');P().costs=JSON.parse(hold);return r;})()");
  t('deleting a payment says Delete this payment? and Payment deleted',dp==='Delete this payment?|Payment deleted',dp);
  /* invoice chip and notice */
  t('a late invoice is Past due: chip and notice',$("invStatusChip('overdue')").indexOf('>Past due<')>=0&&SRC.indexOf("'Invoice past due · '+site")>=0&&SRC.indexOf('Invoice overdue')<0);
  /* every swap: new words in, old words out */
  const IN=["'Paid\\u00a0'","' of\\u00a0'","'\\u00a0· owed\\u00a0'","'Under\\u00a0budget\\u00a0· '",'>Contracted</button>',"'Contracted','Paid'",'<span>Contracted</span>','<th class="n u-m25">Contracted</th>',"' contracted &middot; '","'Contract with'",'<i>contract ${fmtMoney(s)} · paid','— contract ${fmtMoney(contractSigned(c))}','paid over the contract</b>',"' from this contract. The original amount stays.'",'Budget, contracted, paid, and projected for the whole build on one sheet. Only your team sees it.',"<span>contracted</span>","'Payment':'Contract',",
    "'The homeowner approves this from their own login.'",'See the homeowner\u2019s approval','Waiting for the homeowner to approve',"ICON.check+' Approved':'Waiting'",'The homeowner approves each item from their own login.','<span>Approved</span><b>${date}</b>','<div class="so-k">Homeowner</div>','Approved from the homeowner\u2019s own login.',"' \\u00b7 approved'",
    '<h4>Upgrades &amp; credits</h4>','<span>Upgrades &amp; credits</span>','<div class="ld-sec">Upgrades &amp; overages</div>','No upgrades yet.','Total upgrades &amp; overages','<span>Upgrades &amp; overages</span>','<span>Upgrades minus credits</span>','No invoices yet. Bill the homeowner for upgrades and changes here.','its amount from upgrades &amp; credits.','Money the homeowner paid you. Add deposits and draws here. Payments on an invoice are entered on that invoice.','<div class="k">Upgrades &amp; payments</div>','<h2>Upgrades &amp; payments</h2>',
    '<span>Still owed</span>','<span>Invoiced</span></div>',"' paid on invoices</span></div>'",'<span>Paid outside invoices</span>','paid outside invoices.</div>','Deposits and draws that aren\u2019t on an invoice go here. Payments on an invoice are entered on that invoice and show here too.','Every payment so far came in on an invoice.',"overdue:'Past due',paid",'invoice & past-due alerts','Approval and past-due alerts for',
    'Projected final cost (optional)',"'<i>you set '",' · your cost <b>',"' loss'","'Delete this payment?'","'Payment deleted'",'It comes off this house\u2019s budget right away.','This cost is already in QuickBooks. Deleting it here won\u2019t remove it there, so delete it in QuickBooks too.','A credit lowers what the homeowner owes. A charge adds to it. The homeowner gets a notice that the invoice changed.',"n:'Money',d:'Budget, costs, and what the homeowner owes'",'Money is off for this role','Tap to add homeowner notes, allowances, or build-wide instructions.',"' credit':' still to pay'"];
  const OUT=["'Upgrades & credits\\u00a0'","'Contract\\u00a0'","'On budget · '",'>Signed for<',"'Signed for'",'Signed with','paid more than signed</b>','from the signed total','Budget · signed · paid',"'Payment':'Signed contract'",'\u2713 Signed','View homeowner sign-off','Awaiting homeowner sign-off\'','signs off from their login','Sign-off is the homeowner','Homeowner hasn\\u2019t signed off','Buyer under contract','binding approval','\\u00b7 signed\'','Upcharge ledger','>Overages<','No overages on this build.','Total overages','<div class="lr net"><span>Net change<','bill the homeowner for selection upcharges','toward the upcharge balance','Costs & payments','Amount outstanding','To collect','amount outstanding will recalculate','<span>Billed</span>',"' received</div>'",'Credit on account','credit on account','Loose payments are deposits','No loose payments here',"overdue:'Overdue'",'Invoice overdue','& overdue alerts','Approval and overdue alerts','Now expecting','(your call)','underwater',"'Delete this cost?'",'off the budget math','deleting here does NOT','credit note)','Job costs','billed the buyer','buyer notes'];
  const miss=IN.filter(x=>SRC.indexOf(x)<0),left=OUT.filter(x=>SRC.indexOf(x)>=0);
  t('wording: every Agency money swap is in, word for word, curly apostrophes',miss.length===0,JSON.stringify(miss));
  t('wording: none of the replaced money words are left',left.length===0,JSON.stringify(left));
  t('wording: no straight apostrophes in the new words',IN.every(x=>x.indexOf("homeowner's")<0&&x.indexOf("aren't")<0&&x.indexOf("won't")<0&&x.indexOf("What's")<0&&x.indexOf("house's")<0));
})();

/* ════ MONEY WORDS, AGENCY FINAL (2.460.0) ════
   Agency's final words for PR B: placeholder, Payments button, credit labels,
   the last old words, and the blank-allowance toast. */
S('money-words-final');
(function(){
  const txt=h=>String(h).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  /* 1 placeholder */
  t('Projected final cost placeholder: Leave blank to use the projection',$("document.getElementById('clExpect').placeholder")==='Leave blank to use the projection');
  /* 3 Payments button, card and sheet; header stays */
  $("openSiteFromOverview('p1');go('selections');renderSelections()");
  const card=$("document.getElementById('selSummary').innerHTML");
  t('Selections card: the button says Payments; the header stays Upgrades & credits',card.indexOf(">Payments</button>")>=0&&card.indexOf('Add / Edit')<0&&card.indexOf('<span>Upgrades &amp; credits</span>')>=0);
  t('Upgrades & credits sheet: the button says Payments',SRC.indexOf('openPayments()">Payments</button>')>=0&&SRC.indexOf('Add / Edit Payments')<0);
  /* 4 credit labels below $0, amount positive */
  const out0=$("billingSummary(P()).out");
  $("P().payments=(P().payments||[]).concat([{id:'sim_fin_pay',amount:"+(Math.round(out0)+5000)+",label:'Sim overpay',t:Date.now()}])");
  const cr=JSON.parse($("JSON.stringify({out:billingSummary(P()).out,ho:clientCostsHTML(P()).ledger||'',led:ledgerDetailHTML(P()),card:(renderSelections(),document.getElementById('selSummary').innerHTML)})"));
  const amt='$'+Math.abs(cr.out).toLocaleString();
  const ho=txt(cr.ho);
  t('homeowner ledger in credit: Your credit and a positive amount, no minus, no Still to pay',cr.out<-0.005&&ho.indexOf('Your credit '+amt)>=0&&ho.indexOf('Still to pay')<0&&ho.indexOf('Your credit \u2212')<0,ho.slice(0,400));
  t('builder ledger sheet in credit: Homeowner’s credit and a positive amount',txt(cr.led).indexOf('Homeowner\u2019s credit '+amt)>=0&&txt(cr.led).indexOf('Still owed')<0,txt(cr.led).slice(-120));
  t('Selections card in credit: Homeowner’s credit and a positive amount',txt(cr.card).indexOf('Homeowner\u2019s credit '+amt)>=0&&txt(cr.card).indexOf('Still owed')<0,txt(cr.card));
  $("P().payments=P().payments.filter(function(x){return x.id!=='sim_fin_pay';})");
  const ow=JSON.parse($("JSON.stringify({out:billingSummary(P()).out,led:ledgerDetailHTML(P())})"));
  const ho2=txt($("clientCostsHTML(P()).ledger"));
  t('not in credit: Still owed and Still to pay stay',ow.out>0.005&&txt(ow.led).indexOf('Still owed')>=0&&txt(ow.led).indexOf('Homeowner\u2019s credit')<0&&ho2.indexOf('Your credit')<0);
  /* 5 old words */
  t('Awaiting homeowner sign-off is now Waiting for the homeowner to approve',SRC.indexOf('<h2>Waiting for the homeowner to approve</h2>')>=0&&SRC.indexOf('<h2>Awaiting homeowner sign-off</h2>')<0);
  const ldt=txt($("ledgerDetailHTML(P())"));
  t('Upgrades & credits sheet total says Upgrades minus credits',ldt.indexOf('Upgrades minus credits')>=0&&ldt.indexOf('Net change')<0,ldt);
  const csv=$("(function(){var p=JSON.parse(JSON.stringify(P()));p.costs=[{rt:'line',id:'L',label:'x',budget:1000},{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:500,payee:'Sub'},{rt:'actual',id:'A',lineId:'L',kind:'spent',amount:700,toward:'C',payee:'Sub'}];return jobCostCsv(p);})()");
  t('cost report CSV: paid over the contract',csv.indexOf('paid over the contract')>=0&&csv.indexOf('paid more than signed')<0,csv);
  const un=$("(function(){var p=P();var hold=JSON.stringify(p.costs);p.costs=p.costs.concat([{rt:'actual',id:'sim_un',lineId:'nope',kind:'contract',amount:1234,payee:'Sim Sub'}]);renderBudget();var h=document.getElementById('budgetBody').innerHTML;var t2=budgetTableHTML(p);p.costs=JSON.parse(hold);return h+'|'+t2;})()");
  t('unassigned contract says contract {x}',un.indexOf('contract $1,234')>=0&&un.indexOf('signed $1,234')<0);
  const dl=JSON.parse($("JSON.stringify([dueState(Date.now()-3*864e5-1000).label,dueState(Date.now()-864e5-1000).label,dueState(Date.now()+2*864e5-1000).label])"));
  t('specs past the deadline: {N} days late, 1 day late',dl[0]==='3 days late'&&dl[1]==='1 day late'&&dl[2]==='Due in 2 days'&&SRC.indexOf('Overdue by')<0,JSON.stringify(dl));
  t('invoice card: Not approved yet',$("billingCardHTML(P())").indexOf('<span>Not approved yet</span>')>=0);
  t('invoice card no longer says Awaiting OK',SRC.indexOf('<span>Awaiting OK</span>')<0);
  t('demo notes keep Signed contract',SRC.indexOf('Signed contract')>=0);
  /* 6 blank allowance toast */
  const bt=$("(function(){var o=window.toast,m=[];window.toast=function(x){m.push(x);};openAddSel('Lighting');document.getElementById('selItem').value='Sim5 blank';setSelMode(true);document.getElementById('selAllow').value='';saveSel();window.toast=o;var s=P().selections.find(function(x){return x.item==='Sim5 blank';});var r=JSON.stringify({t:m[m.length-1]||'',allow:!!(s&&selIsAllowance(s))});P().selections=P().selections.filter(function(x){return x.item!=='Sim5 blank';});return r;})()");
  const btj=JSON.parse(bt);
  t('Allowance mode with the allowance blank: saved as a plain upgrade, toast says so',btj.t==='No allowance entered, so it was saved as an upgrade or credit.'&&btj.allow===false,bt);
  const bt2=$("(function(){var o=window.toast,m=[];window.toast=function(x){m.push(x);};openAddSel('Lighting');document.getElementById('selItem').value='Sim5 plain';setSelMode(false);document.getElementById('selPrice').value='100';saveSel();window.toast=o;P().selections=P().selections.filter(function(x){return x.item!=='Sim5 plain';});return m[m.length-1]||'';})()");
  t('Upgrade mode still says Selection added',bt2==='Selection added',bt2);
  t('wording: Agency final words use curly apostrophes',SRC.indexOf("Homeowner’s credit")>=0&&SRC.indexOf("Homeowner's credit")<0);
})();

/* ════ BUDGET LEFT (2.461.0) ════
   One number for a budget line's Remaining (desktop) and left (phone rows):
   budgetLeft = budget minus exposure (the larger of contracted or paid, per
   contract). Projected stays on Projected / Tracking / vs budget. */
S('budget-left');
(function(){
  const txt=h=>String(h).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  const L=costs=>JSON.parse($("(function(){var p=JSON.parse(JSON.stringify(P()));p.selections=[];p.invoices=[];p.payments=[];p.costs="+JSON.stringify(costs)+";"+
    "var r=costLineRollup(p,'L');var l=costLines(p)[0];var row=moneyLineRowHTML(l,r);var tb=budgetTableHTML(p);var m=/id=\"bgtL-L\">([^<]*)</.exec(tb);"+
    "var d=document.createElement('div');d.innerHTML=row;var a=d.querySelector('.row-aside');var sb=d.querySelector('.row-sub');"+
    "return JSON.stringify({left:budgetLeft(r),over:budgetOver(r),rem:r.remaining,ro:r.over,exposure:r.exposure,projected:r.projected,aside:a?a.textContent:'',sub:sb?sb.textContent:'',subHTML:sb?sb.innerHTML:'',cell:m?m[1]:'',card:budgetCardHTML(p),house:houseMoneyLine(p),cs:budgetLeft(costSummary(p))});})()"));
  const line=(b,ex)=>Object.assign({rt:'line',id:'L',label:'Sim line',budget:b},ex||{});
  /* under, contracted greater than paid: 1000 budget, 600 contract, 200 paid on it */
  const u=L([line(1000),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:600,payee:'Sub'},{rt:'actual',id:'P',lineId:'L',kind:'spent',amount:200,toward:'C',payee:'Sub'}]);
  t('under, contracted > paid: left is budget minus contracted',u.left===400&&!u.over&&u.rem===400&&u.ro===false,JSON.stringify(u));
  t('under, contracted > paid: phone row, desktop cell, card and house line all say $400.00',u.aside==='$400.00 left'&&u.cell==='$400.00'&&u.sub==='$600.00 used of $1,000.00'&&txt(u.card).indexOf('$400.00 Remaining')>=0&&u.house==='Under\u00a0budget\u00a0· $400.00\u00a0left',JSON.stringify([u.aside,u.cell,u.sub,u.house]));
  /* paid greater than contracted: 400 contract, 700 paid not tied to it */
  const sp=L([line(1000),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:400,payee:'Sub'},{rt:'actual',id:'P',lineId:'L',kind:'spent',amount:700,payee:'Supplier'}]);
  t('paid > contracted: left is budget minus paid',sp.left===300&&sp.exposure===700&&sp.aside==='$300.00 left'&&sp.cell==='$300.00'&&sp.sub==='$700.00 used of $1,000.00',JSON.stringify(sp));
  /* paid only, no contract */
  const po=L([line(1000),{rt:'actual',id:'P',lineId:'L',kind:'spent',amount:650,payee:'Supplier'}]);
  t('paid only: left is budget minus paid',po.left===350&&po.aside==='$350.00 left'&&po.cell==='$350.00',JSON.stringify([po.left,po.aside,po.cell]));
  /* exact */
  const ex=L([line(1000),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:1000,payee:'Sub'},{rt:'actual',id:'P',lineId:'L',kind:'spent',amount:300,toward:'C',payee:'Sub'}]);
  t('exactly on budget: left $0,.00 no aside on the phone row, $0.00 on desktop, On budget on the house',ex.left===0&&!ex.over&&ex.aside===''&&ex.cell==='$0.00'&&ex.house==='On budget',JSON.stringify([ex.left,ex.aside,ex.cell,ex.house]));
  /* over */
  const ov=L([line(1000),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:1200,payee:'Sub'}]);
  t('over budget: $200.00 over on the phone row, desktop, card and house',ov.left===-200&&ov.over&&ov.ro===true&&ov.aside==='$200.00 over'&&ov.cell==='$200.00 over'&&txt(ov.card).indexOf('$200.00 Over budget')>=0&&ov.house==='$200.00\u00a0over\u00a0budget',JSON.stringify([ov.aside,ov.cell,ov.house]));
  /* the old disagreement: a builder projection does not move left */
  const pj=L([line(1000,{expect:1300}),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:600,payee:'Sub'}]);
  t('a projected final cost above budget does not move left (it stays on Projected / vs budget)',pj.projected===1300&&pj.left===400&&pj.cell==='$400.00',JSON.stringify(pj));
  const nx=L([line(1000),{rt:'actual',id:'C',lineId:'L',kind:'contract',amount:600,payee:'Sub'}]);
  t('no projection set: the phone row shows what is left (it used to show nothing)',nx.projected===1000&&nx.aside==='$400.00 left',JSON.stringify([nx.projected,nx.aside]));
  /* every demo line on every house: phone row and desktop agree */
  const all=JSON.parse($("JSON.stringify((function(){var bad=[],n=0;state.projects.forEach(function(p){var hold=state.activeId;state.activeId=p.id;var tb=budgetTableHTML(p);costLines(p).forEach(function(l){n++;var r=costLineRollup(p,l.id);var row=moneyLineRowHTML(l,r);var a=/row-aside[^\"]*\">([^<]*)</.exec(row);var re=new RegExp('id=\"bgtL-'+String(l.id).replace(/[^\\w-]/g,'')+'\">([^<]*)<');var m=re.exec(tb);var cell=m?m[1]:'?';var aside=a?a[1]:'';var want=aside===''?'$0':aside.replace(' left','');if(want!==cell)bad.push([p.id,l.id,aside,cell]);});state.activeId=hold;});return {n:n,bad:bad};})())"));
  t('every demo budget line: phone row left and desktop Remaining are the same number',all.n>=16&&all.bad.length===0,JSON.stringify(all.bad.slice(0,3)));
  /* one helper */
  t('one helper: phone rows, desktop Remaining, cell refresh, Money card and house line all read budgetLeft',['moneyLineRowHTML','budgetTableHTML','bgtRefreshRow','budgetCardHTML','houseBudgetLine'].every(f=>$("String("+f+")").indexOf('budgetLeft(')>=0)&&$("String(houseMoneyLine)").indexOf('houseBudgetLine(cs)')>=0&&$("String(moneyLineRowHTML)").indexOf('r.budget-r.projected')<0&&$("String(costLineRollup)").indexOf('budgetLeft(')>=0&&$("String(costSummary)").indexOf('budgetLeft(')>=0);
  t('projected stays on Projected, Tracking, vs budget and the CSV',$("String(renderJobCost)").indexOf('r.projected-r.budget')>=0&&$("String(jobCostCsv)").indexOf('r.projected-r.budget')>=0&&$("String(budgetCardHTML)").indexOf('cs.projected-cs.budget')>=0&&$("String(moneyTotHTML)").indexOf('cs.budget-cs.projected')>=0);
  t('no new words: the labels are the ones already there',SRC.indexOf('<span>${budgetOver(cs)?\'Over budget\':\'Remaining\'}</span>')>=0&&SRC.indexOf('<th class="n u-m26">Remaining</th>')>=0);
})();

/* ════ BUDGET LEFT WORDS + B LEFTOVERS (2.461.0) ════ */
S('budget-left-words');
(function(){
  const txt=h=>String(h).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  asBuilder();$("state.activeId='p1'");
  const R=(costs)=>JSON.parse($("(function(){var p=JSON.parse(JSON.stringify(P()));p.costs="+JSON.stringify(costs)+";var r=costLineRollup(p,'L');var row=moneyLineRowHTML(costLines(p)[0],r);var d=document.createElement('div');d.innerHTML=row;var a=d.querySelector('.row-aside');var sb=d.querySelector('.row-sub');return JSON.stringify({aside:a?a.textContent:'',warn:!!(a&&a.classList.contains('warn')),sub:sb.textContent,html:sb.innerHTML,clay:!!sb.querySelector('.c-clay.ws-nw'),pieces:sb.querySelectorAll('.ws-nw').length});})()"));
  const line=(b,ex)=>Object.assign({rt:'line',id:'L',label:'Sim line',budget:b},ex||{});
  const C=n=>({rt:'actual',id:'C',lineId:'L',kind:'contract',amount:n,payee:'Sub'});
  /* (a) used of */
  const a=R([line(1000),C(600)]);
  t('(a) phone row: {x} used of {budget} · {y} left',a.sub==='$600.00 used of $1,000.00'&&a.aside==='$400.00 left'&&a.pieces===1,JSON.stringify(a));
  /* (b) projected over budget, used still under: projected {z} over on the money line, {y} left in the aside like every row (Agency 10/4) */
  const b=R([line(1000,{expect:1300}),C(600)]);
  t('(b) projection over, used under: {x} used of {budget} · projected {z} over in clay, and the normal {y} left aside',b.sub==='$600.00 used of $1,000.00\u00a0· projected $300.00 over'&&b.aside==='$400.00 left'&&!b.warn&&b.clay&&b.pieces===2&&b.sub.indexOf('left')<0,JSON.stringify(b));
  t('(b) the aside is the plain left, never a combined form',b.aside.indexOf('projected')<0&&b.aside.indexOf('·')<0);
  t('(b) each money amount sits inside a nowrap piece and the dot ends the first piece',/<span class="ws-nw">\$600\.00 used of \$1,000\.00(?:\u00a0|&nbsp;)·<\/span> <span class="ws-nw c-clay mn-proj">projected \$300\.00 over<\/span>/.test(b.html),b.html);
  const be=R([line(1000,{expect:1250}),C(1000)]);
  t('(b) exactly at budget with a projection over: projected {z} over, no left (nothing left, as on every row)',be.sub==='$1,000.00 used of $1,000.00\u00a0· projected $250.00 over'&&be.aside==='',JSON.stringify(be));
  const bo=R([line(1000,{expect:1500}),C(1200)]);
  t('(b) a line actually over keeps its over display, no projected part',bo.aside==='$200.00 over'&&bo.warn&&bo.sub==='$1,200.00 used of $1,000.00'&&bo.html.indexOf('projected')<0,JSON.stringify(bo));
  const bu=R([line(1000,{expect:800}),C(600)]);
  t('(b) a projection under budget adds nothing',bu.sub==='$600.00 used of $1,000.00'&&bu.aside==='$400.00 left',JSON.stringify(bu));
  t('(b) the projected part reads Agency’s words',SRC.indexOf(">projected '+fmtMoney(r.projected-r.budget)+' over</span>'")>=0&&SRC.indexOf("' used of '")>=0);
  /* Ink: house Money line never starts a line with the dot */
  const hl=$("houseMoneyLine(P())");
  t('house Money line: the dot sticks to the end of the piece before it',hl.indexOf('\u00a0· owed\u00a0')>0&&hl.indexOf(' · ')<0&&/^Paid\u00a0\$[\d,]+(?:\.\d\d)? of\u00a0\$[\d,]+(?:\.\d\d)?\u00a0· owed\u00a0\$[\d,]+(?:\.\d\d)?$/.test(hl),JSON.stringify(hl));
  t('house budget line: the same rule (Agency 10/5 words, no doubled over)',$("String(houseBudgetLine)").indexOf("'Under\\u00a0budget\\u00a0· '")>=0&&$("String(houseBudgetLine)").indexOf("'\\u00a0over\\u00a0budget'")>=0&&$("String(houseBudgetLine)").indexOf("'Projected '")>=0&&$("String(houseBudgetLine)").indexOf("Over\\u00a0budget")<0);
  /* 1 invoice card in credit */
  const out0=$("billingSummary(P()).out");
  $("P().payments=(P().payments||[]).concat([{id:'sim_bl_pay',amount:"+(Math.round(out0)+5000)+",label:'Sim overpay',t:Date.now()}])");
  const ic=JSON.parse($("JSON.stringify({out:billingSummary(P()).out,h:billingCardHTML(P())})"));
  $("P().payments=P().payments.filter(function(x){return x.id!=='sim_bl_pay';})");
  const amt=$("fmtMoney(Math.abs("+ic.out+"))");
  t('1. invoice card in credit: Homeowner’s credit and a positive amount',ic.out<-0.005&&ic.h.indexOf('<b>'+amt+'</b><span>Homeowner\u2019s credit</span>')>=0&&ic.h.indexOf('Still owed')<0&&ic.h.indexOf('\u2212$')<0,ic.h.slice(0,300));
  t('1. invoice card not in credit: Still owed',$("billingCardHTML(P())").indexOf('<span>Still owed</span>')>=0);
  /* 2 Waiting chips and the filter label */
  const dw=$("(function(){var s=P().selections.find(function(x){return SEL_STATUS.indexOf(x.status)>=1&&!x.approved;});if(!s)return 'none';renderDecisions();return document.getElementById('decWaiting').innerHTML;})()");
  t('2. rows under Waiting for the homeowner to approve: Waiting chips',dw.indexOf('<span class="approve-ro off">Waiting</span>')>=0&&dw.indexOf('>Awaiting<')<0,dw.slice(0,200));
  t('2. filter label: Waiting approval',$("SEL_FILTER_LABELS.awaiting")==='Waiting approval'&&SRC.indexOf("'Awaiting sign-off'")<0);
  const fb=$("(function(){_selFilter='awaiting';renderSelections();var h=document.getElementById('selList').parentElement.innerHTML;_selFilter=null;renderSelections();return h;})()");
  t('2. the filter banner shows Waiting approval',fb.indexOf('Showing <b>Waiting approval</b>')>=0);
  /* 3 demo note */
  t('3. demo note: Waiting for the homeowner to approve the dining pendant and switch placement',SRC.indexOf("note:'Waiting for the homeowner to approve the dining pendant and switch placement'")>=0&&SRC.indexOf('Awaiting homeowner sign-off on dining pendant')<0&&SRC.indexOf('Signed contract')>=0);
  /* 4 Installed toast, crew branch */
  const it=$("(function(){var s=P().selections.find(function(x){return x.approved&&x.status!=='installed';});if(!s)return 'none';var keep=window.selCanInstall,o=window.toast,m=[],st=s.status;window.selCanInstall=function(){return false;};window.toast=function(x){m.push(x);};setSelStatus(s.id,'installed');window.toast=o;window.selCanInstall=keep;s.status=st;return m[0]||'';})()");
  t('4. Installed refused, crew has not confirmed: Agency’s words',it==='The crew hasn\u2019t confirmed these instructions yet, so it can\u2019t be marked Installed.',it);
  t('4. both Installed refusals use it, old text gone',SRC.split("'The crew hasn\\u2019t confirmed these instructions yet, so it can\\u2019t be marked Installed.'").length===3&&SRC.indexOf('Crew has not confirmed')<0);
})();

/* ════ F-2 · INVOICES AND SELECTION MONEY LEAVE CREW PHONES (2.463.0) ════
   Invoices move from meta.invoices to sites/{id}/inv, selection money from
   sel to sites/{id}/selm (rules R are live). Proven on a FRESH boot of this
   app so the example houses are exactly as shipped:
   money guard (every figure vs 2.462.0, as built and after the real sync
   round trip), projection, lazy selm, op order + orphans, absorb by id,
   homeowner-first open writes nothing, crew holds no money, Money-only
   builder hides (never $0). The fake Firestore below applies merge/deleteField
   like the server; f2replay.js proves the same against the emulator + rules. */
S('f2-money-off-crew');
await (async function(){
  const w2=await boot();const $2=c=>w2.$eval(c);
  const J=c=>JSON.parse($2('JSON.stringify('+c+')'));
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const FX=require('./qa-baseline/f2-money-2.462.0.json');
  const {EXTRACT,ALLOWANCE_HOUSE}=require('../scripts/f2-money-fixture.cjs');
  $2(EXTRACT);$2(ALLOWANCE_HOUSE);$2('__f2AddAllowanceHouse()');
  const MONEY=['price','allowance','cost','costLineId','invoicedIn','priceC','allowanceC','costC'];
  const nFig=o=>(JSON.stringify(o).match(/\$|Included/g)||[]).length;
  const cmp=(got,want,fields)=>{const bad=[];Object.keys(want).forEach(h=>{(fields||Object.keys(want[h])).forEach(k=>{
      const NZ=v=>typeof v==='string'?v.replace(/(\$[\d,]+)\.00(?!\d)/g,'$1'):Array.isArray(v)?v.map(NZ):(v&&typeof v==='object')?Object.keys(v).reduce((o,x)=>(o[x]=NZ(v[x]),o),{}):v;   /* 2.468.0: same figures, now with two decimals */
      const a=JSON.stringify(NZ((got[h]||{})[k])),b=JSON.stringify(want[h][k]);if(a!==b)bad.push(h+'.'+k+' got '+String(a).slice(0,90)+' want '+String(b).slice(0,90));});});return bad;};
  const B_F=['houseLine','money','selLedger','selList','billingCard','invoices','ledger'],H_F=['homeowner','homeownerMoney'],C_F=['crew'];

  /* 1 · money guard, as built */
  t('fixture is from 2.462.0 and covers 11 houses (10 examples + one using all five money keys), 1000+ figures',FX.version==='2.462.0'&&Object.keys(FX.houses).length===11&&nFig(FX.houses)>1000,FX.version+' '+nFig(FX.houses));
  const m0=JSON.parse($2('__f2Money()'));const d0=cmp(m0,FX.houses);
  t('money guard (as built): every figure on builder, homeowner and crew screens = 2.462.0 ('+nFig(FX.houses)+' figures)',d0.length===0,d0[0]);
  $2("window.__demo=JSON.parse(JSON.stringify(state.projects));true");

  /* 2 · projection (correction 5) on every example house */
  const proj=J(`(function(){state.session={role:'builder',name:'You',auth:{uid:'uB'}};return __demo.map(function(p0){var p=JSON.parse(JSON.stringify(p0));delete p.sample;p.members={uB:'builder'};
    return {id:p.id,nMoney:p.selections.filter(selHasMoney).length,nSel:p.selections.length,nInv:(p.invoices||[]).length,
      ops:diffSiteOps({meta:'',colls:{}},p).map(function(o){return {kind:o.kind,sub:o.sub||'',id:o.id||'',keys:o.data?Object.keys(o.data):[]};})};});})()`);
  let selOps=0,selmOps=0,bad=[];
  proj.forEach(h=>{const sel=h.ops.filter(o=>o.sub==='sel'),sm=h.ops.filter(o=>o.sub==='selm'),inv=h.ops.filter(o=>o.sub==='inv'),meta=h.ops.filter(o=>o.kind==='meta');
    selOps+=sel.length;selmOps+=sm.length;
    sel.forEach(o=>{if(o.keys.some(k=>MONEY.indexOf(k)>=0))bad.push(h.id+' sel/'+o.id+' has '+o.keys.filter(k=>MONEY.indexOf(k)>=0));});
    sm.forEach(o=>{if(o.keys[0]!=='id'||o.keys.length<2||o.keys.slice(1).some(k=>MONEY.indexOf(k)<0))bad.push(h.id+' selm/'+o.id+' keys '+o.keys);
      if(!sel.some(s=>s.id===o.id))bad.push(h.id+' selm/'+o.id+' has no sel');});
    if(sm.length!==h.nMoney||sel.length!==h.nSel)bad.push(h.id+' counts sel '+sel.length+'/'+h.nSel+' selm '+sm.length+'/'+h.nMoney);
    if(inv.length!==h.nInv)bad.push(h.id+' inv '+inv.length+'/'+h.nInv);
    if(meta.some(o=>o.keys.indexOf('invoices')>=0))bad.push(h.id+' meta carries invoices');});
  t('projection: no sel push carries a money key; every selm push is {id,+money keys only}; meta has no invoices ('+selOps+' sel, '+selmOps+' selm ops)',bad.length===0&&selOps>50&&selmOps>50,bad[0]);
  const fz=J(`(function(){var seed=4632;var r=function(){seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
    var vals=[undefined,null,'',0,1,1250.5,-130,'cl_9','inv_3'];var bad=0,lazy=0,msg='';
    var srt=function(o){return JSON.stringify(Object.keys(o).sort().map(function(k){return [k,o[k]];}));};
    for(var i=0;i<3000;i++){var s={id:r()<.5?'f'+i:i,label:'X'+i,status:SEL_STATUS[Math.floor(r()*SEL_STATUS.length)],approved:r()<.5};
      SEL_MONEY_KEYS.forEach(function(k){var v=vals[Math.floor(r()*vals.length)];if(v!==undefined)s[k]=v;});if(r()<.3)s.note='n'+i;
      var a=selNoMoney(s),m=selmRow(s);
      if(SEL_MONEY_KEYS.some(function(k){return k in a;})){bad++;msg='sel keeps money';}
      if(m){if(m.id!==s.id||Object.keys(m).some(function(k){return k!=='id'&&SEL_MONEY_KEYS.indexOf(k)<0;})){bad++;msg='selm key '+JSON.stringify(m);}}
      else lazy++;
      var want={};Object.keys(s).forEach(function(k){if(SEL_MONEY_KEYS.indexOf(k)>=0&&(s[k]==null||s[k]===''))return;want[k]=s[k];});
      if(srt(selPutMoney(a,m))!==srt(want)){bad++;msg='round trip '+JSON.stringify(s);}}
    return {bad:bad,lazy:lazy,msg:msg};})()`);
  t('projection fuzz: 3000 random selections split into sel (no money) + selm (money only) and join back exactly',fz.bad===0&&fz.lazy>0,fz.msg);
  t('the money keys are the five (price, allowance, cost, costLineId, invoicedIn) plus their three cents twins',$2("SEL_MONEY_KEYS.join()")===MONEY.join());

  /* 3 · lazy selm: a selection with no selm shows no money and leaves totals alone */
  const lz=J(`(function(){state.session={role:'builder',name:'You',auth:{uid:'uB'}};var p=state.projects.find(function(x){return x.id==='p1';});
    var before={b:JSON.stringify(billingSummary(p)),m:__f2Money(['p1'])};
    var s=Object.assign(selNoMoney(p.selections[0]),{id:9901,item:'Lazy basin',status:SEL_STATUS[0],approved:false});p.selections.push(s);
    var q=JSON.parse(JSON.stringify(p));delete q.sample;q.members={uB:'builder'};var ops=diffSiteOps({meta:'',colls:{}},q);
    state.session={role:'builder',name:'You'};state.activeId='p1';_selFilter=null;renderSelections();
    var row=[].filter.call(document.querySelectorAll('#selList *'),function(e){return e.children.length===0&&/Lazy basin/.test(e.textContent);}).length;
    var after={b:JSON.stringify(billingSummary(p)),m:__f2Money(['p1'])};
    p.selections.pop();
    return {selOp:ops.some(function(o){return o.sub==='sel'&&o.id==='9901';}),selmOp:ops.some(function(o){return o.sub==='selm'&&o.id==='9901';}),row:row,before:before,after:after,nb:JSON.parse(after.m).p1.selList.length-JSON.parse(before.m).p1.selList.length};})()`);
  t('lazy selm: a selection without money pushes its sel and no selm doc (no zero docs)',lz.selOp&&!lz.selmOp);
  t('lazy selm: it is listed, with no price and no Included',lz.row>0&&lz.nb===0,lz.row+' '+lz.nb);
  t('lazy selm: totals and every other figure unchanged',lz.before.b===lz.after.b&&(()=>{const a=JSON.parse(lz.before.m).p1,b=JSON.parse(lz.after.m).p1;return Object.keys(a).every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]));})());

  /* 4 · op order and orphans (corrections 5, 6) */
  const ord=J(`(function(){state.session={role:'builder',name:'You',auth:{uid:'uB'}};
    var p=JSON.parse(JSON.stringify(__demo[1]));delete p.sample;p.members={uB:'builder'};var sh={meta:'',colls:{}};
    var apply=function(ops){ops.forEach(function(o){if(o.kind==='meta')sh.meta=_syncHash(JSON.stringify(o.data));else if(o.kind==='set')(sh.colls[o.sub]||(sh.colls[o.sub]={}))[o.id]=_syncHash(JSON.stringify(o.data));else if(sh.colls[o.sub])delete sh.colls[o.sub][o.id];});};
    apply(diffSiteOps(sh,p));var settled=diffSiteOps(sh,p).length;
    var wm=p.selections.filter(selHasMoney);var gone=wm[0],ex=wm[1];
    p.selections=p.selections.filter(function(s){return s!==gone;});
    ex.price=(Number(ex.price)||0)+111;ex.notes='edited';
    p.selections.push(Object.assign(selNoMoney(ex),{id:9902,price:42,item:'New one'}));
    var noMoney=wm[2];SEL_MONEY_KEYS.forEach(function(k){delete noMoney[k];});
    var ops=diffSiteOps(sh,p);apply(ops);
    var orphan=Object.keys(sh.colls.selm||{}).filter(function(k){return !(sh.colls.sel||{})[k];});
    return {settled:settled,gone:String(gone.id),ex:String(ex.id),nm:String(noMoney.id),ops:ops.map(function(o){return o.kind+' '+(o.sub||'meta')+'/'+(o.id||'');}),orphan:orphan};})()`);
  const ix=s=>ord.ops.indexOf(s);
  t('op order: a settled house sends nothing',ord.settled===0);
  t('orphans: deleting a selection deletes its selm, selm first',ix('del selm/'+ord.gone)>=0&&ix('del sel/'+ord.gone)>ix('del selm/'+ord.gone),ord.ops.join());
  t('orphans: money removed from a selection deletes its selm (lazy)',ix('del selm/'+ord.nm)>=0&&ix('set sel/'+ord.nm)<0,ord.ops.join());
  t('op order: new money on a selection the server has goes to selm before sel',ix('set selm/'+ord.ex)>=0&&ix('set selm/'+ord.ex)<ix('set sel/'+ord.ex),ord.ops.join());
  t('op order: a new selection lands in sel before its selm',ix('set sel/9902')>=0&&ix('set sel/9902')<ix('set selm/9902'),ord.ops.join());
  t('orphans: no selm without a sel after the push',ord.orphan.length===0,ord.orphan.join());
  const who=J(`(function(){var out={};[['client',{role:'client',site:'p2',auth:{uid:'uH'}},'client'],['crew',{role:'subs',name:'Timberline Framing',auth:{uid:'uS'}},'sub'],
      ['super',{role:'builder',name:'Sam',member:true,rpRole:'super',gates:{},auth:{uid:'uX'}},'builder'],['pm',{role:'builder',name:'Pat',member:true,rpRole:'pm',gates:{moneyJob:true,moneyCo:false},auth:{uid:'uP'}},'builder']].forEach(function(x){
      state.session=x[1];var p=JSON.parse(JSON.stringify(__demo[1]));delete p.sample;p.members={};p.members[x[1].auth.uid]=x[2];
      var ops=diffSiteOps({meta:'',colls:{}},p);out[x[0]]={inv:ops.filter(function(o){return o.sub==='inv';}).length,selm:ops.filter(function(o){return o.sub==='selm';}).length,
        metaInv:ops.some(function(o){return o.kind==='meta'&&'invoices' in o.data;}),selMoney:ops.some(function(o){return o.sub==='sel'&&SEL_MONEY_KEYS.some(function(k){return k in o.data;});}),colls:syncCollsFor(siteRoleFor(p)).map(function(c){return c.sub;}).join()};});
    state.session={role:'builder',name:'You'};return out;})()`);
  t('homeowner phone: never an inv or selm write, no invoices in meta, no money on sel',who.client.inv===0&&who.client.selm===0&&!who.client.metaInv&&!who.client.selMoney,JSON.stringify(who.client));
  t('crew phone: does not listen to inv or selm and writes neither',who.crew.colls==='items,bk,sel,logs,docs'&&who.crew.inv+who.crew.selm===0&&!who.crew.metaInv&&!who.crew.selMoney,JSON.stringify(who.crew));
  t('builder without Money (super): no costs, inv, selm or mail (2.484.0); writes none',who.super.colls==='items,bk,sel,logs,docs'&&who.super.inv+who.super.selm===0&&!who.super.selMoney,JSON.stringify(who.super));
  t('Money-only builder (PM): selm yes, inv no (Claude lock Q3)',who.pm.colls==='items,bk,sel,logs,pmts,mail,costs,draws,selm,docs,invs'&&who.pm.inv===0&&who.pm.selm>0,JSON.stringify(who.pm));

  /* 5 · a fake Firestore that applies set/merge/deleteField like the server */
  $2(`(function(){
    var DEL={__f2del:1};window.firebase={firestore:{FieldValue:{delete:function(){return DEL;}}}};
    var F=window.__F={srv:{},writes:[],L:[],uid:null};
    var cl=function(x){return x===undefined?undefined:JSON.parse(JSON.stringify(x));};
    var isObj=function(x){return !!x&&typeof x==='object'&&!Array.isArray(x)&&x!==DEL;};
    var strip=function(o){var r={};Object.keys(o).forEach(function(k){if(o[k]===DEL)return;r[k]=isObj(o[k])?strip(o[k]):cl(o[k]);});return r;};
    var merge=function(t,d){Object.keys(d).forEach(function(k){if(d[k]===DEL){delete t[k];return;}if(isObj(d[k])&&isObj(t[k]))merge(t[k],d[k]);else t[k]=isObj(d[k])?strip(d[k]):cl(d[k]);});return t;};
    /* F.undefCheck: the real Firestore SDK (10.12.5) throws on any undefined value before it sends; this fake does the same when asked */
    var hasUndef=function(x){if(x===undefined)return true;if(x===DEL)return false;if(Array.isArray(x))return x.some(hasUndef);if(x&&typeof x==='object')return Object.keys(x).some(function(k){return hasUndef(x[k]);});return false;};
    F.site=function(sid){return F.srv[sid]||(F.srv[sid]={doc:null,colls:{}});};
    var snap=function(ch,docs){return {metadata:{fromCache:false},docs:docs,size:docs.length,empty:!docs.length,docChanges:function(){return ch;}};};
    var ds=function(id,d){return {id:id,exists:d!=null,data:function(){return cl(d);}};};
    var mine=function(d){return !!d&&(d.memberUids||[]).indexOf(F.uid)>=0;};
    var siteDocs=function(){return Object.keys(F.srv).filter(function(s){return mine(F.srv[s].doc);}).map(function(s){return ds(s,F.srv[s].doc);});};
    var collDocs=function(sid,sub){var c=F.site(sid).colls[sub]||{};return Object.keys(c).map(function(id){return ds(id,c[id]);});};
    /* 2.512.0: F.applyWhere makes a filtered listener see only matching records (the server's query), F.wheres records every filter asked for */
    var fval=function(d,f){var v=d;String(f).split('.').forEach(function(k){v=(v&&typeof v==='object')?v[k]:undefined;});return v;};
    var fok=function(flt,d){if(!flt)return true;if(!d)return false;var v=fval(d,flt[0]);return flt[1]==='in'?flt[2].indexOf(v)>=0:flt[1]==='array-contains'?(Array.isArray(v)&&v.indexOf(flt[2])>=0):v===flt[2];};   /* 2.527.0: array-contains for data.see */
    var fdocs=function(l,dd){return l.flt?dd.filter(function(x){return fok(l.flt,x.data());}):dd;};
    var fire=function(path,type,id,d){F.L.forEach(function(l){if(l.dead||l.path!==path)return;if(path==='sites'&&!mine(d)&&type!=='removed')return;
      var ty=(type!=='removed'&&!fok(l.flt,d))?'removed':type;
      setTimeout(function(){if(!l.dead)l.h(snap([{type:ty,doc:ds(id,ty==='removed'?null:d)}],path==='sites'?siteDocs():fdocs(l,collDocs(l.sid,l.sub))));},0);});};
    var listen=function(path,sid,sub,o,h,flt){if(typeof o==='function')h=o;var l={path:path,sid:sid,sub:sub,h:h,flt:flt||null};F.L.push(l);
      setTimeout(function(){if(l.dead)return;var dd=path==='sites'?siteDocs():fdocs(l,collDocs(sid,sub));l.h(snap(dd.map(function(d){return {type:'added',doc:d};}),dd));},0);return function(){l.dead=true;};};
    var log=function(kind,path,d,o){var dels=[];if(d&&isObj(d.data))Object.keys(d.data).forEach(function(k){if(d.data[k]===DEL)dels.push(k);});
      F.writes.push({kind:kind,path:path,data:d?strip(d):null,dels:dels,merge:!!(o&&o.merge),uid:F.uid});};
    F.db={runTransaction:function(fn){F.tx=(F.tx||0)+1;var ps=[];var tx={get:function(r){return r.get();},set:function(r,d,o){ps.push(function(){return r.set(d,o);});return tx;}};
        return Promise.resolve(fn(tx)).then(function(v){return ps.reduce(function(a,f){return a.then(f);},Promise.resolve()).then(function(){return v;});});},
      collection:function(){return {
      where:function(){return {onSnapshot:function(o,h){return listen('sites',null,null,o,h);}};},
      doc:function(sid){return {
        get:function(){return Promise.resolve(ds(sid,F.site(sid).doc));},
        set:function(d,o){log('set','sites/'+sid,d,o);var rf=F.refuse&&F.refuse('sites/'+sid,d);if(rf){F.writes[F.writes.length-1].refused=true;return Promise.reject({code:rf,message:'refused by the fake'});}var s=F.site(sid);var t=s.doc?'modified':'added';var nd=(o&&o.merge&&s.doc)?merge(cl(s.doc),d):strip(d);
          /* F.r2: R2 (live since 10/7) refuses a house write that leaves a non-empty meta.invoices */
          if(F.r2&&s.doc&&nd.meta&&Array.isArray(nd.meta.invoices)&&nd.meta.invoices.length){F.writes[F.writes.length-1].refused=true;return Promise.reject({code:'permission-denied',message:'R2: meta.invoices'});}
          s.doc=nd;fire('sites',t,sid,s.doc);return Promise.resolve();},
        collection:function(sub){var C={where:function(f,op,v){(F.wheres||(F.wheres=[])).push({sid:sid,sub:sub,f:f,op:op,v:v});if(!F.applyWhere)return C;
            var C2=Object.assign({},C);C2.where=function(){return C2;};C2.onSnapshot=function(o,h){return listen(sid+'/'+sub,sid,sub,o,h,[f,op,v]);};return C2;},
          onSnapshot:function(o,h){return listen(sid+'/'+sub,sid,sub,o,h);},
          doc:function(id){return {
            /* 2.511.0 (#4): a record read, for the invoice merge's transaction */
            get:function(){var c=F.site(sid).colls[sub]||{};return Promise.resolve(ds(id,c[id]));},
            set:function(d,o){if(F.undefCheck&&hasUndef(d)){F.undefHits=(F.undefHits||0)+1;throw new Error('Unsupported field value: undefined (found in field data in document '+sid+'/'+sub+'/'+id+')');}log('set',sid+'/'+sub+'/'+id,d,o);
              /* F.refuse(path,data) -> an error code: the server refuses this one write (2.510.0, #3) */
              var rf=F.refuse&&F.refuse(sid+'/'+sub+'/'+id,d);if(rf){F.writes[F.writes.length-1].refused=true;return Promise.reject({code:rf,message:'refused by the fake'});}var c=F.site(sid).colls[sub]||(F.site(sid).colls[sub]={});var t=c[id]?'modified':'added';c[id]=(o&&o.merge&&c[id])?merge(c[id],d):strip(d);fire(sid+'/'+sub,t,id,c[id]);return Promise.resolve();},
            delete:function(){log('del',sid+'/'+sub+'/'+id);var c=F.site(sid).colls[sub]||{};var had=!!c[id];delete c[id];if(had)fire(sid+'/'+sub,'removed',id,null);return Promise.resolve();}};}};return C;}};}};}};
    /* a fresh phone: new device, no shadow, no houses. A device id that already wrote to this server is refused:
       a real phone that keeps its device id keeps its houses too (one store per account), so wiping them under
       the same id fakes a phone that cannot exist (it made a builder's own invoices look lost after a switch). */
    F.devWrote=function(dev){return Object.keys(F.srv).some(function(s){var x=F.srv[s];if(x.doc&&x.doc.updatedBy===dev)return true;
      return Object.keys(x.colls||{}).some(function(sub){var c=x.colls[sub]||{};return Object.keys(c).some(function(k){return !!c[k]&&c[k].updatedBy===dev;});});});};
    F.phone=function(uid,sess,dev){if(F.devWrote(dev))throw new Error('F.phone: device '+dev+' already wrote to this server; a fresh phone needs a new device id');
      F.L.forEach(function(l){l.dead=true;});F.L=[];F.writes=[];F.uid=uid;
      try{(Sync.unsub||[]).forEach(function(u){try{u&&u();}catch(e){}});}catch(e){}
      state.projects=[];state.session=sess;
      Object.assign(Sync,{db:F.db,mode:'live',uid:uid,authKind:'account',deviceId:dev,on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{},_gateDelays:[0],_shadow:{},_selNoteMs:0});
      localStorage.removeItem(Sync._baseKey());Sync._loadBase();Sync._shadow=Sync._shadow||{};Sync.subscribe();return true;};
    /* the old way (2.462.0): invoices in meta, money on sel, no inv/selm */
    var OLD=['items','bookings','selections','logs','payments','mailReview','costs'],SUB={items:'items',bookings:'bk',selections:'sel',logs:'logs',payments:'pmts',mailReview:'mail',costs:'costs'};
    F.seedOld=function(p0,members,info){var p=cl(p0);delete p.sample;p.members=members;p.memberInfo=info||{};var meta=cl(p);OLD.forEach(function(k){delete meta[k];});
      var s=F.site(String(p.id));s.doc={mode:'live',id:p.id,meta:meta,members:members,memberUids:Object.keys(members),updatedAt:1791000000000,updatedBy:'devOld',updatedByUid:'uB'};
      OLD.forEach(function(k){var c=s.colls[SUB[k]]={};var key=SYNC_COLLS.find(function(x){return x.f===k;}).key;(p[k]||[]).forEach(function(r){c[key(r)]={data:cl(r),updatedAt:1791000000000,updatedBy:'devOld'};});});};
    F.state=function(){return JSON.stringify(state.projects);};
    return true;})()`);
  const settle=async()=>{let last=-1,same=0;for(let i=0;i<200&&same<6;i++){await sleep(40);const n=$2("__F.writes.length+':'+Object.keys(Sync._pushing).length+':'+Object.keys(Sync._held).length");if(n===last)same++;else{same=0;last=n;}}};
  const W=()=>J('__F.writes');
  const srvMoney=()=>J(`(function(){var o={selMoney:[],metaInv:[],orphan:[]};Object.keys(__F.srv).forEach(function(s){var x=__F.srv[s];
    Object.keys((x.colls.sel)||{}).forEach(function(k){var d=x.colls.sel[k].data||{};if(SEL_MONEY_KEYS.some(function(m){return m in d;}))o.selMoney.push(s+'/'+k);});
    if(x.doc&&x.doc.meta&&Array.isArray(x.doc.meta.invoices)&&x.doc.meta.invoices.length)o.metaInv.push(s);
    Object.keys((x.colls.selm)||{}).forEach(function(k){if(!(x.colls.sel||{})[k])o.orphan.push(s+'/'+k);});});return o;})()`);
  const B={role:'builder',name:'You',auth:{uid:'uB'}},H={role:'client',site:'p1',auth:{uid:'uH'}},PM={role:'builder',name:'Pat',member:true,rpRole:'pm',gates:{moneyJob:true,moneyCo:false},auth:{uid:'uP'}},SUP={role:'builder',name:'Sam',member:true,rpRole:'super',gates:{},auth:{uid:'uX'}};
  const MEM={uB:'builder',uH:'client',uS:'sub',uP:'builder',uX:'builder'};
  const phone=async(uid,sess,dev)=>{$2("__F.phone("+JSON.stringify(uid)+","+JSON.stringify(sess)+","+JSON.stringify(dev)+")");await settle();};
  const noMoneyHeld=()=>J(`(function(){var o=[];state.projects.forEach(function(p){if((p.invoices||[]).length)o.push(p.id+' invoices');(p.selections||[]).forEach(function(s){SEL_MONEY_KEYS.forEach(function(k){if(k in s)o.push(p.id+'/'+s.id+' '+k);});});});return o;})()`);

  /* 6 · migration of all ten example houses, seeded the old way: numbers never move */
  $2("__F.srv={};__demo.forEach(function(p){__F.seedOld(p,"+JSON.stringify(MEM)+",{uS:{name:'Timberline Framing'}});});true");
  await phone('uH',H,'devH1');
  const hoW=W();const hoQl=J("[].concat.apply([],state.projects.map(function(p){return diffSiteOps(Sync._shadow[String(p.id)]||{meta:'',colls:{}},p).map(function(o){return p.id+' '+o.kind+' '+(o.sub||'')+'/'+(o.id||'')+(o.kind==='meta'?' '+Object.keys(o.data).join('|'):'');});}))");const hoQ=hoQl.length;
  t('homeowner first on 11 unmigrated houses: zero writes',hoW.length===0,JSON.stringify(hoW.slice(0,2)));
  t('homeowner first: nothing queued or held (no refused write later)',hoQ===0&&$2("Object.keys(Sync._held).length")===0&&J("state.projects.length")===11,hoQ+' '+$2("Object.keys(Sync._held).join()")+' '+hoQl.slice(0,3).join(' ; '));
  const hoM=JSON.parse($2('__f2Money()'));const dHo=cmp(hoM,FX.houses,H_F);
  t('homeowner first (dual-read): every homeowner figure = 2.462.0',dHo.length===0,dHo[0]);
  await phone('uS',{role:'subs',name:'Timberline Framing',auth:{uid:'uS'}},'devS1');
  t('crew first on unmigrated houses: zero writes, no invoices and no selection money on the phone',W().length===0&&noMoneyHeld().length===0&&J("state.projects.length")===11,JSON.stringify(W().slice(0,1))+noMoneyHeld()[0]);
  /* 2.527.0: a builder's first sync tags the old notes and logs (see) and writes the homeowner's schedule copy (bkho); nothing else in them changes */
  const BKK=J('BKHO_KEYS');
  const tagOnlyOf=pre=>x=>{const m=/^([^/]+)\/(items|logs)\/([^/]+)$/.exec(x.path);if(!m||x.kind!=='set')return false;const d=x.data&&x.data.data;
    const was=((((pre[m[1]]||{}).colls||{})[m[2]]||{})[m[3]]||{}).data;if(!d||!was||!Array.isArray(d.see))return false;
    const a=Object.assign({},d),b=Object.assign({},was);delete a.see;delete b.see;return JSON.stringify(a)===JSON.stringify(b);};
  const hoCopy=x=>/^[^/]+\/bkho\//.test(x.path)&&x.kind==='set'&&Object.keys((x.data&&x.data.data)||{}).every(k=>BKK.indexOf(k)>=0);
  const srvX1=J('__F.srv');const tagOnly=tagOnlyOf(srvX1);
  await phone('uX',SUP,'devX1');
  const xW=W();
  t('2.527.0 a builder first on old houses tags each note and log once (only see changes) and writes the schedule copy',xW.some(tagOnly)&&xW.some(hoCopy)&&xW.filter(x=>/\/(items|logs)\//.test(x.path)).every(tagOnly),JSON.stringify(xW.filter(x=>/\/(items|logs)\//.test(x.path)&&!tagOnly(x)).slice(0,1)).slice(0,300));
  /* 2.512.0: a builder without Money still copies the house doc's old documents into docs/ (any builder writes those) and clears the old list; nothing else */
  const docClear=x=>/^sites\/[^/]+$/.test(x.path)&&x.data&&x.data.meta&&Object.keys(x.data.meta).length===0&&!('members' in x.data);
  t('builder without Money (super) first: no writes but the document copy (2.527.0: and the tags), no money on the phone',W().every(x=>/^[^/]+\/docs\//.test(x.path)||docClear(x)||tagOnly(x)||hoCopy(x))&&noMoneyHeld().length===0,noMoneyHeld()[0]+JSON.stringify(W().filter(x=>!/\/docs\//.test(x.path)).slice(0,1)));
  const txM0=J("__F.tx||0");
  const srvB1=J('__F.srv');
  await phone('uB',B,'devB1');
  const mw=W();const sm=srvMoney();
  /* a fresh builder phone does not read the schedule copy, so it writes it once more: the same rows, nothing new */
  const sameCopy=x=>{const m=/^([^/]+)\/bkho\/([^/]+)$/.exec(x.path);const was=m&&(((srvB1[m[1]]||{}).colls||{}).bkho||{})[m[2]];return !!was&&JSON.stringify(was.data)===JSON.stringify(x.data&&x.data.data);};
  t('2.527.0 the next builder phone finds the tags already there: no note or log rewrites; the schedule copy it sends is the same',!mw.some(x=>/\/(items|logs)\//.test(x.path))&&mw.filter(x=>/\/bkho\//.test(x.path)).every(sameCopy),JSON.stringify(mw.filter(x=>/\/(items|logs)\//.test(x.path)||(/\/bkho\//.test(x.path)&&!sameCopy(x))).slice(0,1)).slice(0,300));
  /* merge of 2.510.0-2.512.0: the same push that moves documents and invite codes off the house doc saves sent invoices through
     2.511.0's read-then-write transaction, and nothing is refused (2.510.0) */
  const legM=J(`(function(){var o=[];__demo.forEach(function(p){var s=__F.srv[p.id],m=(s.doc&&s.doc.meta)||{};
    if(Array.isArray(m.docs)&&m.docs.length)o.push(p.id+' meta.docs');if(Array.isArray(m.invites)&&m.invites.length)o.push(p.id+' meta.invites');
    var dk=Object.keys((s.colls.docs)||{}).filter(function(k){return !siteRecOf(k);});   /* 2.526.0: Getting in and the homeowner card ride docs too */
    if((p.docs||[]).length&&dk.length!==(p.docs||[]).length)o.push(p.id+' docs '+dk.length+'/'+p.docs.length);
    if((p.invites||[]).filter(function(i){return i&&i.code;}).length&&!Object.keys((s.colls.invs)||{}).length)o.push(p.id+' invs');});return o;})()`);
  const sentN=J("__demo.reduce(function(n,p){return n+(p.invoices||[]).filter(invNeedsMerge).length;},0)");
  t('2.512.0 + 2.511.0: migration saves sent invoices by transaction, moves documents and invite codes off the house doc, and nothing is refused',
    (sentN===0||J("__F.tx||0")>txM0)&&legM.length===0&&$2("Sync.refusedCount()")===0,sentN+' sent; '+(J("__F.tx||0")-txM0)+' tx; '+legM.slice(0,3).join(' ; ')+' refused '+$2("Sync.refusedCount()"));
  t('money-gated builder migrates: writes went up',mw.length>0&&mw.every(x=>x.uid==='uB'),mw.length);
  t('after migration: no sel doc on the server has a money key',sm.selMoney.length===0,sm.selMoney.slice(0,3).join());
  t('after migration: meta.invoices cleared on every house',sm.metaInv.length===0,sm.metaInv.join());
  t('after migration: no selm without a sel',sm.orphan.length===0,sm.orphan.join());
  const invOk=J(`__demo.every(function(p){var c=(__F.srv[p.id].colls.inv)||{};return (p.invoices||[]).every(function(v){return c[String(v.id)]&&JSON.stringify(c[String(v.id)].data)===JSON.stringify(v);})&&Object.keys(c).length===(p.invoices||[]).length;})`);
  t('after migration: every invoice is in inv, byte for byte',invOk===true);
  const smOk=J(`__demo.every(function(p){var c=(__F.srv[p.id].colls.selm)||{};var want=p.selections.filter(selHasMoney);return Object.keys(c).length===want.length&&want.every(function(s){var d=c[String(s.id)];return d&&JSON.stringify(d.data)===JSON.stringify(selmRow(s));});})`);
  t('after migration: one selm per selection with money, holding exactly its money',smOk===true);
  const selW=mw.filter(x=>/\/sel\//.test(x.path));
  t('correction 2: every sel write deletes the five money keys explicitly (merge never deletes)',selW.length>0&&selW.every(x=>x.merge&&MONEY.every(k=>x.dels.indexOf(k)>=0)),selW.length);
  const selmFirst=selW.every(x=>{const id=x.path.split('/sel/')[1],h=x.path.split('/')[0];const a=mw.findIndex(y=>y.path===h+'/selm/'+id);const b=mw.indexOf(x);
    return a<0?!J("selHasMoney((__demo.find(function(p){return p.id==='"+h+"';}).selections.find(function(s){return String(s.id)==='"+id+"';}))||{})"):a<b;});
  t('migration order: a selection\u2019s money reaches selm before its sel loses it',selmFirst);
  const paths=mw.map(x=>x.kind+' '+x.path);const dup=paths.filter((x,i)=>paths.indexOf(x)!==i&&!/^set sites\//.test(x));
  t('migration writes each record once (one push per house at a time)',dup.length===0,dup.slice(0,3).join());
  const bM=JSON.parse($2('__f2Money()'));const dB=cmp(bM,FX.houses);
  t('migrating phone: every figure (builder, homeowner, crew) = 2.462.0',dB.length===0,dB[0]);
  await phone('uB',B,'devB2');
  t('idempotent: a second builder phone on migrated houses writes nothing',W().length===0,JSON.stringify(W().slice(0,2)));
  /* 2.516.0 (Ink 11/17): "Mark house finished" is the team's, not one phone's: doneAt rides the house record to a teammate */
  const fhId=J("(state.projects.find(function(p){return !p.doneAt;})||{}).id");
  await $2(`(async function(){markHouseDone('${fhId}',true);await Sync._pushOne(state.projects.find(function(p){return p.id==='${fhId}';}));return true;})()`);await settle();
  const fhSrv=J(`!!((__F.srv['${fhId}'].doc.meta||{}).doneAt)`);
  await phone('uP',PM,'devP9');
  const fhPm=J(`(function(){var p=state.projects.find(function(x){return x.id==='${fhId}';});return {has:!!p,done:!!(p&&p.doneAt),live:liveProjects().some(function(x){return x.id==='${fhId}';})};})()`);
  t('2.516.0: a house marked finished on one builder\'s phone is finished on a teammate\'s too (doneAt is on the house record, off Needs you there)',
    fhSrv===true&&fhPm.has&&fhPm.done&&!fhPm.live,fhId+' srv '+fhSrv+' '+JSON.stringify(fhPm));
  await phone('uB',B,'devB16');
  await $2(`(async function(){markHouseDone('${fhId}',false);await Sync._pushOne(state.projects.find(function(x){return x.id==='${fhId}';}));return true;})()`);await settle();
  const fhBack=J(`!!((__F.srv['${fhId}'].doc.meta||{}).doneAt)`);
  await phone('uP',PM,'devP9');
  const fhPm2=J(`(function(){var p=state.projects.find(function(x){return x.id==='${fhId}';});return {done:!!(p&&p.doneAt),live:liveProjects().some(function(x){return x.id==='${fhId}';})};})()`);
  t('2.516.0: putting it back on the book reaches the teammate too (the house record no longer says finished)',fhBack===false&&!fhPm2.done&&fhPm2.live,'srv '+fhBack+' '+JSON.stringify(fhPm2));
  await phone('uB',B,'devB17');
  const b2=JSON.parse($2('__f2Money()'));const dB2=cmp(b2,FX.houses,B_F);
  t('money guard after the round trip, builder: every figure = 2.462.0',dB2.length===0,dB2[0]);
  await phone('uH',H,'devH2');
  const h2=JSON.parse($2('__f2Money()'));const dH2=cmp(h2,FX.houses,H_F);
  t('money guard after the round trip, homeowner: every figure = 2.462.0, zero writes',dH2.length===0&&W().length===0,dH2[0]);
  await phone('uS',{role:'subs',name:'Timberline Framing',auth:{uid:'uS'}},'devS2');
  const c2=JSON.parse($2('__f2Money()'));const dC2=cmp(c2,FX.houses,C_F);
  t('money guard after the round trip, crew: same (no) figures, no money on the phone, zero writes',dC2.length===0&&noMoneyHeld().length===0&&W().length===0,dC2[0]||noMoneyHeld()[0]);
  t('crew phone does not listen to inv or selm',J("__F.L.filter(function(l){return !l.dead&&/\\/(inv|selm)$/.test(l.path);}).length")===0);
  await phone('uP',PM,'devP2');
  t('Money-only builder after migration: writes nothing',W().length===0,JSON.stringify(W().slice(0,2)));
  const pmM=JSON.parse($2('__f2Money(null,'+JSON.stringify(PM)+')'));
  const subseq=(a,b)=>{let j=0;for(const x of b){if(j<a.length&&a[j]===x)j++;}return j===a.length;};
  const pmBad=[];Object.keys(FX.houses).forEach(h=>{const g=pmM[h],f=FX.houses[h];
    if(g.billingCard.length)pmBad.push(h+' invoice card shown');if(g.selLedger.length)pmBad.push(h+' selections ledger shown');
    ['money'].forEach(k=>{if(!subseq(g[k].map(x=>String(x).replace(/(\$[\d,]+)\.00(?!\d)/g,'$1')),f[k]))pmBad.push(h+' '+k+' '+JSON.stringify(g[k]).slice(0,80)+' not within '+JSON.stringify(f[k]).slice(0,80));});
    if(JSON.stringify(g.selList).replace(/(\$[\d,]+)\.00(?!\d)/g,'$1')!==JSON.stringify(f.selList))pmBad.push(h+' selList');});
  const pmTxt=J(`state.projects.map(function(p){state.session=${JSON.stringify(PM)};return houseMoneyLine(p);}).join('|')`);
  const pmLines=pmTxt.split('|');
  t('Money-only builder: invoice numbers hidden (card, ledger, paid/owed), never shown as $0.00; selection prices still shown',pmBad.length===0&&pmLines.every(x=>!/Paid|owed/.test(x)&&/^(|Under\u00a0budget\u00a0\u00b7 \$[\d,]+(?:\.\d\d)?\u00a0left|\$[\d,]+(?:\.\d\d)?\u00a0over\u00a0budget|Projected \$[\d,]+(?:\.\d\d)?\u00a0over\u00a0budget|On budget)$/.test(x)),pmBad[0]||pmTxt.slice(0,160));
  /* Ink (F-2) + Agency 10/5: the PM's house line falls back to the budget line. Direction always
     agrees with the Money sheet; a projection-only overage reads Projected {x} over budget with the
     sheet's amount; money already over reads {x} over budget with the amount gone over (the Build
     card's Over budget figure, budgetLeft). Never Under while the sheet says Over. */
  const agree=J(`(function(){var out=[];state.projects.forEach(function(p){state.session=${JSON.stringify(PM)};
      var line=houseMoneyLine(p).replace(/\u00a0/g,' ');var hero=moneyTotHTML(p).replace(/<[^>]+>/g,' ').replace(/\\s+/g,' ');var cs=costSummary(p);
      var hOver=/Over budget, projected/.test(hero),lProj=/^Projected \\$[\\d,]+(?:\\.\\d\\d)? over budget$/.test(line),lAct=/^\\$[\\d,]+(?:\\.\\d\\d)? over budget$/.test(line),lUnder=/^Under budget/.test(line);
      var hAmt=(hero.match(/\\$[\\d,]+(?:\\.\\d\\d)?/)||[''])[0],lAmt=(line.match(/\\$[\\d,]+(?:\\.\\d\\d)?/)||[''])[0];
      var ok=!/Paid|owed/.test(line)&&!(lUnder&&hOver)&&(hOver===(lProj||lAct)||(lAct&&budgetOver(cs)))
        &&(!lProj||(hAmt===lAmt&&!budgetOver(cs)))&&(!lAct||(budgetOver(cs)&&lAmt===fmtMoney(-budgetLeft(cs))));
      out.push({id:String(p.id),line:line,hero:hero.slice(0,40),over:hOver,form:lProj?'projected':lAct?'actual':lUnder?'under':line,ok:ok});});
    state.session={role:'builder',name:'You'};return out;})()`);
  t('Money-only builder: house line and Money sheet agree on direction on every house; projected-only = the sheet\u2019s amount; gone over = the amount gone over',agree.length===11&&agree.every(x=>x.ok)&&agree.filter(x=>x.over).length>=3,JSON.stringify(agree.filter(x=>!x.ok).slice(0,2)));
  t('Money-only builder on p2: Projected $3,400.00 over budget (Money: $3,400.00 Over budget, projected)',(agree.find(x=>x.id==='p2')||{}).line==='Projected $3,400.00 over budget',JSON.stringify(agree.find(x=>x.id==='p2')));
  t('Money-only builder on p3 (contracted already past budget): $1,400.00 over budget, the Build card\u2019s Over budget figure',(agree.find(x=>x.id==='p3')||{}).line==='$1,400.00 over budget',JSON.stringify(agree.find(x=>x.id==='p3')));
  /* Agency 10/5: no house line says over twice, for any builder, on any house, with or without invoices */
  const twice=J(`(function(){var bad=[],n=0;var S=[{role:'builder',name:'You'},${JSON.stringify(PM)},${JSON.stringify(SUP)},{role:'builder',name:'Kim',member:true,rpRole:'pm',gates:{moneyJob:true,moneyCo:true}}];
      state.projects.forEach(function(p0){[p0,Object.assign(JSON.parse(JSON.stringify(p0)),{invoices:[],selections:[],payments:[]})].forEach(function(p){S.forEach(function(se){state.session=se;var l=houseMoneyLine(p);n++;
        if(((l.match(/over/gi))||[]).length>1)bad.push(p.id+' '+l);});});});
      state.session={role:'builder',name:'You'};return {bad:bad,n:n};})()`);
  t('no house line says over twice (11 houses x 4 builder roles, with and without homeowner money: '+twice.n+' lines)',twice.bad.length===0&&twice.n===88,twice.bad[0]);
  /* fixtures: the same budget line, projected-only vs gone over, owner and PM alike */
  const fx=J(`(function(){var mk=function(lines){var p=JSON.parse(JSON.stringify(state.projects[0]));p.invoices=[];p.selections=[];p.payments=[];p.costs=lines;return p;};
      var proj=mk([{rt:'line',id:'L',label:'Framing',budget:20000,expect:23400},{rt:'actual',id:'A',lineId:'L',kind:'spent',amount:12000}]);
      var act=mk([{rt:'line',id:'L',label:'Framing',budget:20000},{rt:'actual',id:'A',lineId:'L',kind:'spent',amount:23400}]);
      var out={};[['owner',{role:'builder',name:'You'}],['pm',${JSON.stringify(PM)}]].forEach(function(x){state.session=x[1];out[x[0]]={proj:houseMoneyLine(proj),act:houseMoneyLine(act),projHero:moneyTotHTML(proj).replace(/<[^>]+>/g,' ').replace(/\\s+/g,' ').slice(0,40)};});
      state.session={role:'builder',name:'You'};return out;})()`);
  t('projection only (contracted and paid still under): Projected $3,400.00 over budget, owner and PM alike',fx.owner.proj==='Projected $3,400.00\u00a0over\u00a0budget'&&fx.pm.proj===fx.owner.proj&&/\$3,400\.00 Over budget, projected/.test(fx.owner.projHero),JSON.stringify(fx));
  t('gone over (paid past the budget): $3,400.00 over budget, owner and PM alike, never Projected',fx.owner.act==='$3,400.00\u00a0over\u00a0budget'&&fx.pm.act===fx.owner.act,JSON.stringify(fx));
  t('Money-only builder: holds no invoices, writes nothing',J("state.projects.every(function(p){return !(p.invoices||[]).length;})")&&W().length===0);
  await phone('uX',SUP,'devX2');
  const supM=JSON.parse($2('__f2Money(null,'+JSON.stringify(SUP)+')'));
  t('builder without Money: no selection prices, no invoice numbers, nothing as $0 on selections',Object.keys(supM).every(h=>supM[h].selList.length===0&&supM[h].selLedger.length===0&&supM[h].billingCard.length===0)&&noMoneyHeld().length===0);
  const sheet=J(`(function(){state.session=${JSON.stringify(SUP)};state.activeId='p1';var p=P();openEditSel(p.selections[0].id);var b=document.getElementById('selMoneyBox');var a=b?b.style.display:'missing';
    try{closeModal('selModal');}catch(e){}state.session={role:'builder',name:'You'};openEditSel(p.selections[0].id);var c=document.getElementById('selMoneyBox').style.display;try{closeModal('selModal');}catch(e){}return [a,c];})()`);
  t('builder without Money: the selection sheet hides the money inputs (owner still sees them)',sheet[0]==='none'&&sheet[1]==='',JSON.stringify(sheet));

  /* 6b · a Money-only builder (PM) opens first: rules let it move selection money (moneyOk), it never reads or moves invoices */
  $2("window.__pmH=__demo.filter(function(p){return (p.invoices||[]).length&&p.selections.some(selHasMoney);})[1];__F.srv={};__F.seedOld(Object.assign(JSON.parse(JSON.stringify(__pmH)),{id:'f2p'}),"+JSON.stringify(MEM)+",{});true");
  const srvP3=J('__F.srv');const tagOnlyP=tagOnlyOf(srvP3);
  await phone('uP',PM,'devP3');
  const pW=W();const pS=srvMoney();
  t('PM first: moves selection money only (selm, then sel with explicit deletes); no inv, no house doc write',pW.length>0&&pW.every(x=>/^f2p\/(selm|sel|docs|invs)\//.test(x.path)||docClear(x)||tagOnlyP(x)||hoCopy(x))&&pW.filter(x=>/\/sel\//.test(x.path)).every(x=>MONEY.every(k=>x.dels.indexOf(k)>=0))&&pS.selMoney.length===0&&pS.metaInv.length===1,JSON.stringify(pW.filter(x=>!/\/(selm|sel)\//.test(x.path)).slice(0,1))+JSON.stringify(pS));
  await phone('uB',B,'devB5');
  const pS2=srvMoney();const pInv=J("Object.keys(__F.srv.f2p.colls.inv||{}).length===__pmH.invoices.length");
  t('PM first, then the owner: invoices absorbed, meta.invoices cleared, nothing left on sel',pS2.metaInv.length===0&&pS2.selMoney.length===0&&pS2.orphan.length===0&&pInv===true&&W().every(x=>!/\/sel\//.test(x.path)),JSON.stringify(pS2));

  /* 7 · absorb by id, selm wins, orphans: one house with half-moved data */
  $2(`(function(){__F.srv={};var p=JSON.parse(JSON.stringify(__demo[1]));p.id='f2a';
    __F.seedOld(p,${JSON.stringify(MEM)},{uS:{name:'Timberline Framing'}});var s=__F.srv.f2a;
    var inv0=JSON.parse(JSON.stringify(p.invoices[0]));inv0.title=String(inv0.title)+' (inv copy)';
    s.colls.inv={};s.colls.inv[String(inv0.id)]={data:inv0,updatedAt:1791100000000,updatedBy:'devNew'};
    var wm=p.selections.filter(selHasMoney);var s12=wm[0];window.__f2a={inv0:String(inv0.id),legacy:p.invoices.map(function(v){return String(v.id);}),s12:String(s12.id),
      p12:(Number(s12.price)||0)+250,nMoney:wm.length};
    s.colls.selm={};s.colls.selm[String(s12.id)]={data:{id:s12.id,price:__f2a.p12},updatedAt:1791100000000,updatedBy:'devNew'};
    s.colls.selm['zz9']={data:{id:'zz9',price:99},updatedAt:Date.now()-3600000,updatedBy:'devOld'};
    return true;})()`);
  const A=J('__f2a');
  await phone('uH',{role:'client',site:'f2a',auth:{uid:'uH'}},'devH3');
  const hA=J(`(function(){var p=state.projects[0];return {ids:p.invoices.map(function(v){return String(v.id);}).sort(),inv0:(p.invoices.find(function(v){return String(v.id)===__f2a.inv0;})||{}).title,
     p12:(p.selections.find(function(s){return String(s.id)===__f2a.s12;})||{}).price,zz9:p.selections.some(function(s){return String(s.id)==='zz9';})};})()`);
  t('half-moved house, homeowner first: zero writes',W().length===0,JSON.stringify(W().slice(0,1)));
  t('dual-read: union by id (inv + legacy), inv wins on the same id',JSON.stringify(hA.ids)===JSON.stringify(A.legacy.slice().sort())&&/\(inv copy\)$/.test(hA.inv0),JSON.stringify(hA));
  t('dual-read: selm wins over money still on sel',hA.p12===A.p12&&!hA.zz9,JSON.stringify(hA));
  await phone('uB',B,'devB3');
  const fA=J(`(function(){var s=__F.srv.f2a;return {inv:Object.keys(s.colls.inv).sort(),inv0:s.colls.inv[__f2a.inv0].data.title,meta:s.doc.meta.invoices,selm:Object.keys(s.colls.selm).sort(),p12:s.colls.selm[__f2a.s12].data.price,
     selMoney:Object.keys(s.colls.sel).filter(function(k){return SEL_MONEY_KEYS.some(function(m){return m in s.colls.sel[k].data;});})};})()`);
  t('absorb by id: every legacy id ends in inv, inv\u2019s own copy kept',JSON.stringify(fA.inv)===JSON.stringify(A.legacy.slice().sort())&&/\(inv copy\)$/.test(fA.inv0),JSON.stringify(fA.inv));
  t('absorb by id: meta.invoices cleared',Array.isArray(fA.meta)&&fA.meta.length===0,JSON.stringify(fA.meta));
  t('migration keeps selm\u2019s price over the stale sel price, and strips sel',fA.p12===A.p12&&fA.selMoney.length===0,JSON.stringify(fA));
  t('orphans: an old selm with no selection is deleted by the migrating builder',fA.selm.indexOf('zz9')<0&&fA.selm.length===A.nMoney,fA.selm.join());
  const nA=W().length;await phone('uB',B,'devB4');
  t('absorb by id is idempotent: the next builder phone writes nothing',W().length===0,nA+' then '+JSON.stringify(W().slice(0,2)));
  /* deleting a selection on a live house deletes its selm */
  $2("(function(){var p=state.projects[0];var s=p.selections.find(function(x){return String(x.id)===__f2a.s12;});p.selections=p.selections.filter(function(x){return x!==s;});Sync._pushOne(p);return true;})()");await settle();
  const dl=W().map(x=>x.kind+' '+x.path);const smA=srvMoney();
  t('deleting a selection deletes its selm first; no selm without sel on the server',dl.indexOf('del f2a/selm/'+A.s12)>=0&&dl.indexOf('del f2a/selm/'+A.s12)<dl.indexOf('del f2a/sel/'+A.s12)&&smA.orphan.length===0,dl.join());
  await phone('uH',{role:'client',site:'f2a',auth:{uid:'uH'}},'devH4');
  t('homeowner after migration: zero writes',W().length===0);
  await phone('uS',{role:'subs',name:'Timberline Framing',auth:{uid:'uS'}},'devS3');
  t('crew after migration: house doc has no invoices, sel has no money, nothing on the phone',noMoneyHeld().length===0&&W().length===0&&J("(__F.srv.f2a.doc.meta.invoices||[]).length")===0);
  /* 7b · F-1 (R2 live): the builder's own upgraded phone has a house edit waiting
     on a house that still holds meta.invoices. R2 refuses any house write that
     leaves invoices there. 2.464.0 sends the invoices to inv first, then the
     house write carries invoices: [] (before, the house write went first, was
     refused, and the house never migrated). */
  $2(`(function(){__F.srv={};__F.r2=true;var p=JSON.parse(JSON.stringify(__demo[1]));p.id='f2r';
    __F.seedOld(p,${JSON.stringify(MEM)},{uS:{name:'Timberline Framing'}});var srvMeta=JSON.parse(JSON.stringify(__F.srv.f2r.doc.meta));
    __F.phone('uB',${JSON.stringify(B)},'devB7');
    var loc=JSON.parse(JSON.stringify(p));delete loc.sample;loc.members=${JSON.stringify(MEM)};loc.memberInfo={uS:{name:'Timberline Framing'}};loc.name=String(loc.name)+' (edited)';
    state.projects=[loc];var mk={};Object.keys(srvMeta).forEach(function(k){mk[k]=_syncHash(JSON.stringify(srvMeta[k]));});
    Sync._shadow={f2r:{meta:'stale',mk:mk,colls:{}}};
    window.__f2r={legacy:(p.invoices||[]).map(function(v){return String(v.id);}).sort(),name:loc.name};return true;})()`);
  await settle();
  const R=J('__f2r');const rw=W();const rs=J(`(function(){var s=__F.srv.f2r;return {meta:s.doc.meta.invoices,name:s.doc.meta.name,inv:Object.keys(s.colls.inv||{}).sort()};})()`);
  const hIdx=rw.findIndex(x=>x.path==='sites/f2r'&&x.data&&x.data.meta&&x.data.meta.name===R.name);
  const invIdx=rw.map((x,i)=>/^f2r\/inv\//.test(x.path)?i:-1).filter(i=>i>=0);
  t('F-1 R2: the own-phone house with legacy invoices and a waiting edit migrates with no refused write',R.legacy.length>0&&rw.length>0&&rw.every(x=>!x.refused),JSON.stringify(rw.filter(x=>x.refused).slice(0,1)));
  t('F-1 R2: every inv write goes before the house write, and that house write carries invoices: []',hIdx>=0&&invIdx.length===R.legacy.length&&invIdx.every(i=>i<hIdx)&&Array.isArray(rw[hIdx].data.meta.invoices)&&rw[hIdx].data.meta.invoices.length===0,JSON.stringify({hIdx:hIdx,invIdx:invIdx,meta:hIdx>=0&&rw[hIdx].data.meta.invoices}));
  t('F-1 R2: on the server every legacy invoice is in inv, meta.invoices is [], and the edit landed',JSON.stringify(rs.inv)===JSON.stringify(R.legacy)&&Array.isArray(rs.meta)&&rs.meta.length===0&&rs.name===R.name,JSON.stringify(rs));
  t('F-1 R2: no write anywhere puts a non-empty invoice list on the house doc',rw.every(x=>!(x.data&&x.data.meta&&Array.isArray(x.data.meta.invoices)&&x.data.meta.invoices.length)));
  $2("__F.r2=false;true");
  /* #10 (2.513.0) · two phones, one house: each changes different house details before it has seen the other's.
     Before, the house write carried the whole block, so the later phone put back the earlier phone's old values. */
  $2(`(function(){
    __F.restore=function(snap,uid,sess,dev,listen){__F.L.forEach(function(l){l.dead=true;});__F.L=[];__F.writes=[];__F.uid=uid;
      try{(Sync.unsub||[]).forEach(function(u){try{u&&u();}catch(e){}});}catch(e){}
      state.session=sess;state.projects=JSON.parse(snap.projects);
      Object.assign(Sync,{db:__F.db,mode:'live',uid:uid,authKind:'account',deviceId:dev,on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{},_gateDelays:[0],_pushing:{},_pushAgain:{}});
      Sync._shadow=JSON.parse(snap.shadow);
      if(listen){Sync.subscribe();return true;}
      Sync._sitesPulled=true;Sync._onServer={};Sync._pulled={};
      state.projects.forEach(function(p){Sync._onServer[String(p.id)]=true;var g=Sync._pulled[String(p.id)]={};syncCollsFor(siteRoleFor(p)).forEach(function(c){g[c.sub]=true;});});return true;};
    __F.srv={};var p=JSON.parse(JSON.stringify(__demo[1]));p.id='t10';p.name='Ten Oak';
    p.schedule={framing:{start:'2026-11-02',end:'2026-11-06'},drywall:{start:'2026-11-16',end:'2026-11-20'}};
    p.stageDone={foundation:true};p.packetSignoff={plumbing:{by:'You',at:1}};
    __F.seedOld(p,${JSON.stringify(MEM)},{});return true;})()`);
  await phone('uB',B,'devA10');
  const snapA=J(`(function(){return {projects:JSON.stringify(state.projects),shadow:JSON.stringify(Sync._shadow)};})()`);
  const before10=J("__F.srv.t10.doc.meta.schedule");
  t('#10 setup: both phones start from the same house',!!(before10&&before10.framing&&before10.framing.start==='2026-11-02'),JSON.stringify(before10));
  /* phone B: moves framing, renames the house, signs off electrical */
  await phone('uB',B,'devB10');
  $2(`(function(){var p=state.projects.find(function(x){return String(x.id)==='t10';});
    p.schedule.framing={start:'2026-11-09',end:'2026-11-13'};p.name='Ten Oak Lane';p.packetSignoff.electrical={by:'You',at:2};
    Sync._pushOne(p);return true;})()`);
  await settle();
  const bW=W().filter(x=>x.path==='sites/t10');
  t('#10 phone B sends only what it changed',bW.length===1&&JSON.stringify(Object.keys(bW[0].data.meta).sort())===JSON.stringify(['members','name','packetSignoff','schedule'])&&JSON.stringify(Object.keys(bW[0].data.meta.schedule))==='["framing"]'&&JSON.stringify(Object.keys(bW[0].data.meta.packetSignoff))==='["electrical"]',JSON.stringify(bW.map(x=>x.data.meta)));
  /* phone A, still on its old copy (B's change has not reached it): moves drywall, signs off framing, changes the permits list */
  $2("__F.restore("+JSON.stringify(snapA)+",'uB',"+JSON.stringify(B)+",'devA10',false)");
  $2(`(function(){var p=state.projects.find(function(x){return String(x.id)==='t10';});
    p.schedule.drywall={start:'2026-11-23',end:'2026-11-25'};p.stageDone.framing=true;p.permits=(p.permits||[]).concat([{name:'Fence permit',status:'applied'}]);
    Sync._pushOne(p);return true;})()`);
  await settle();
  const aW=W().filter(x=>x.path==='sites/t10');
  const m10=J("__F.srv.t10.doc.meta");
  t('#10 phone A sends only what it changed, never its old framing dates or old name',aW.length===1&&!('name' in aW[0].data.meta)&&JSON.stringify(Object.keys(aW[0].data.meta.schedule||{}))==='["drywall"]'&&!('packetSignoff' in aW[0].data.meta),JSON.stringify(aW.map(x=>x.data.meta)).slice(0,300));
  t('#10 both phones\' edits are on the server: B\'s framing move and rename, A\'s drywall move',m10.schedule.framing.start==='2026-11-09'&&m10.schedule.drywall.start==='2026-11-23'&&m10.name==='Ten Oak Lane',JSON.stringify({s:m10.schedule,n:m10.name}));
  t('#10 both sign-offs are on the server, and A\'s stage sign-off and permit landed',!!(m10.packetSignoff.electrical&&m10.packetSignoff.plumbing&&m10.stageDone.framing&&m10.stageDone.foundation&&(m10.permits||[]).some(function(x){return x.name==='Fence permit';})),JSON.stringify({ps:m10.packetSignoff,sd:m10.stageDone}));
  /* phone A again from its old copy, this time it reconnects first: its unsent drywall move must survive B's framing move arriving */
  $2(`(function(){var a=${JSON.stringify(snapA)};var ps=JSON.parse(a.projects);var p=ps.find(function(x){return String(x.id)==='t10';});
    p.schedule.insulation={start:'2026-11-30',end:'2026-12-02'};a.projects=JSON.stringify(ps);window.__snapA2=a;return true;})()`);
  $2("__F.restore(__snapA2,'uB',"+JSON.stringify(B)+",'devA10b',true);Sync.pushAll();true");   /* the app pushes on reconnect; held until pulled */
  await settle();
  const l10=J("(function(){var p=state.projects.find(function(x){return String(x.id)==='t10';});return p.schedule;})()");
  const m10b=J("__F.srv.t10.doc.meta.schedule");
  t('#10 reconnecting phone keeps its unsent insulation dates and takes both moves made meanwhile',l10.insulation&&l10.insulation.start==='2026-11-30'&&l10.framing.start==='2026-11-09'&&l10.drywall.start==='2026-11-23',JSON.stringify(l10));
  t('#10 and sends only the insulation dates',m10b.insulation&&m10b.insulation.start==='2026-11-30'&&m10b.framing.start==='2026-11-09'&&m10b.drywall.start==='2026-11-23'&&W().filter(x=>x.path==='sites/t10').some(function(x){return x.data.meta.schedule;})&&W().filter(x=>x.path==='sites/t10').every(function(x){return !x.data.meta.schedule||JSON.stringify(Object.keys(x.data.meta.schedule))==='["insulation"]';}),JSON.stringify(m10b));
  /* money stays on its own records: no money key rides on a house write */
  t('#10 the house writes carry no invoices or selection money',aW.concat(bW).every(function(x){return !('invoices' in x.data.meta)&&!('selMoney' in x.data.meta);}));
  /* ════ 2.527.1 · the same house details with their keys in another order are not an edit ════
     The server (and each snapshot) can list a map's fields in a different order. A homeowner phone took that for an
     unsent edit, sent the house, was refused, and showed Not saved for good. Fingerprints now sort the keys; one saved
     by 2.527.0 (keys as they came) still counts. */
  $2(`(function(){var p=JSON.parse(JSON.stringify(__demo[1]));p.id='k27';p.name='Key Order';
    p.schedule={insulation:{end:'2026-12-02',start:'2026-11-30'},roughin:{end:'2026-11-20',start:'2026-11-16'}};
    p.packetSignoff={windows:{homeowner:{by:'Buyer',at:2},builder:{by:'You',at:1}}};p.hoSched={show:false,why:''};
    __F.seedOld(p,${JSON.stringify(MEM)},{});return true;})()`);
  const HK={role:'client',site:'k27',auth:{uid:'uH'}};
  for(const [who,uid,sess,legacy] of [['builder','uB',B,false],['homeowner','uH',HK,false],['homeowner (fingerprints from 2.527.0)','uH',HK,true]]){
    await phone(uid,sess,'devK'+uid);
    const snapK=J(`(function(){var ps=JSON.parse(JSON.stringify(state.projects));var p=ps.find(function(x){return String(x.id)==='k27';});
      var sh=JSON.parse(JSON.stringify(Sync._shadow));
      if(${legacy}){var m=__F.srv.k27.doc.meta;var k=sh.k27;k.meta=_syncHash(JSON.stringify(metaOf(p)));k.mk={};
        Object.keys(m).forEach(function(f){k.mk[f]=_syncHash(JSON.stringify(m[f]));});k.mk2={};
        META_SUBKEYS.forEach(function(f){if(m[f]&&typeof m[f]==='object'&&!Array.isArray(m[f])){var h={};Object.keys(m[f]).forEach(function(x){h[x]=_syncHash(JSON.stringify(m[f][x]));});k.mk2[f]=h;}});}
      else{var flip=function(o){var r={};Object.keys(o).reverse().forEach(function(x){r[x]=o[x];});return r;};
        p.schedule=flip(p.schedule);Object.keys(p.schedule).forEach(function(x){p.schedule[x]=flip(p.schedule[x]);});
        p.packetSignoff.windows=flip(p.packetSignoff.windows);p.hoSched=flip(p.hoSched);}
      return {projects:JSON.stringify(ps),shadow:JSON.stringify(sh)};})()`);
    $2("__F.restore("+JSON.stringify(snapK)+",'"+uid+"',"+JSON.stringify(sess)+",'devK"+uid+"b',true);Sync.pushAll();true");
    await settle();
    const kW=W().filter(x=>x.path==='sites/k27');
    const kR=J(`(function(){var p=state.projects.find(function(x){return String(x.id)==='k27';});
      return {refused:Object.keys(Sync._refused||{}).filter(function(k){return k.indexOf('k27|')===0;}),
        meta:diffSiteOps(Sync._shadow.k27||{meta:'',colls:{}},p).filter(function(o){return o.kind==='meta';}).length,
        ins:p.schedule.insulation.start,so:!!(p.packetSignoff.windows.homeowner&&p.packetSignoff.windows.builder)};})()`);
    t('2.527.1 '+who+' phone: the same house details in another key order send nothing and never say Not saved',
      kW.length===0&&kR.refused.length===0&&kR.meta===0&&kR.ins==='2026-11-30'&&kR.so,JSON.stringify({w:kW.map(x=>Object.keys((x.data||{}).meta||{})),r:kR}).slice(0,300));
  }
  /* a real edit still goes up (only that field) */
  await phone('uB',B,'devK2');
  $2(`(function(){var p=state.projects.find(function(x){return String(x.id)==='k27';});p.schedule.roughin={start:'2026-11-17',end:'2026-11-21'};Sync._pushOne(p);return true;})()`);
  await settle();
  const kE=W().filter(x=>x.path==='sites/k27');
  t('2.527.1 a real change to one entry still goes up, and only that entry',kE.length===1&&JSON.stringify(Object.keys(kE[0].data.meta.schedule||{}))==='["roughin"]'&&J("__F.srv.k27.doc.meta.schedule.roughin.start")==='2026-11-17',JSON.stringify(kE.map(x=>x.data.meta)).slice(0,300));
  $2("delete window.__snapA2;delete __F.restore;true");
  /* #11 (2.513.0) · uploads: the document type is named from the file, a refused upload stops after CloudFiles.MAX tries,
     the file shows "didn't upload" with a retry tap, and the tap tries again */
  $2(`(function(){window.__u11={puts:[],fail:true};
    window.__u11.st=firebase.storage;window.__u11.get=idbGetDoc;window.__u11.q=localStorage.getItem(CloudFiles.KEY);
    firebase.storage=function(){return {ref:function(path){return {put:function(b,m){__u11.puts.push({path:path,ct:m&&m.contentType});return __u11.fail?Promise.reject({code:'storage/unauthorized',message:'denied'}):Promise.resolve();},getDownloadURL:function(){return Promise.resolve('https://files.test/'+path);}};}};};
    idbGetDoc=function(){return Promise.resolve(new Blob(['x'],{type:''}));};
    state.activeId='t10';var p=P();p.docs=[{n:'Bid sheet.xlsx',m:'Uploaded',k:'pdf',trade:'',aud:'team',fileId:'docT11',mime:docMimeOf({name:'Bid sheet.xlsx',type:''})}];
    localStorage.setItem(CloudFiles.KEY,JSON.stringify([{kind:'docs',siteId:'t10',id:'docT11',mode:'live',tries:0}]));return true;})()`);
  for(let i=0;i<7;i++){await $2("(async function(){clearTimeout(CloudFiles._retryT);await CloudFiles.flush();return true;})()");}
  const u11=J("({puts:__u11.puts.length,ct:__u11.puts[0]&&__u11.puts[0].ct,failed:CloudFiles.failed('docT11'),q:JSON.parse(localStorage.getItem(CloudFiles.KEY)||'[]')})");
  t('#11 a refused upload stops after CloudFiles.MAX tries (7 flushes, '+u11.puts+' tries)',u11.puts===J('CloudFiles.MAX')&&u11.failed,JSON.stringify(u11));
  t('#11 the upload names the document type (xlsx) instead of sending a blank one',u11.ct==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',u11.ct);
  t('#11 the stopped upload stays in the queue for the retry tap',u11.q.length===1&&u11.q[0].failed===true);
  const docs11=J("(function(){renderDocs();return document.getElementById('docList').innerHTML;})()");
  t('#11 the document shows the didn\'t-upload badge with a retry tap',docs11.indexOf('up-fail-link')>=0&&docs11.indexOf("CloudFiles.retry('docT11')")>=0&&docs11.indexOf(J('UPLOAD_FAILED'))>=0,docs11.slice(0,200));
  $2("__u11.fail=false;CloudFiles.retry('docT11');true");await sleep(200);await settle();
  const u11b=J("({puts:__u11.puts.length,failed:CloudFiles.failed('docT11'),q:JSON.parse(localStorage.getItem(CloudFiles.KEY)||'[]').length,toast:document.getElementById('toast').textContent})");
  t('#11 the retry tap tries again and the upload goes through',u11b.puts===u11.puts+1&&!u11b.failed&&u11b.q===0&&u11b.toast===J('UPLOAD_RETRYING'),JSON.stringify(u11b));
  t('#11 a photo that stopped shows the badge on its tile',J("(function(){localStorage.setItem(CloudFiles.KEY,JSON.stringify([{kind:'photos',siteId:'t10',id:'phT11',mode:'live',tries:5,failed:true}]));var h=upFailHTML('phT11');var none=upFailHTML('phOther');return h.indexOf(\"CloudFiles.retry('phT11')\")>=0&&none==='';})()"));
  t('#11 the document picker takes only what storage accepts',J(`(function(){var M=function(n,t){return docMimeOf({name:n,type:t||''});};
    return M('a.pdf')==='application/pdf'&&M('a.docx')!==''&&M('a.doc')==='application/msword'&&M('a.xls')==='application/vnd.ms-excel'&&M('a.xlsx')!==''&&M('IMG_1.HEIC')==='image/heic'&&M('p.jpg','image/jpeg')==='image/jpeg'
      &&M('a.exe','application/x-msdownload')===''&&M('a.xlsm','application/vnd.ms-excel.sheet.macroEnabled.12')===''&&M('a.zip')===''&&M('notes.txt','text/plain')==='';})()`));
  t('#11 saving a document checks its type before storing it',/if\(file&&!docMimeOf\(file\)\)\{toast\(DOC_TYPE_NO\);return;\}[\s\S]{0,1500}idbPutDoc/.test(SRC));
  $2(`(function(){firebase.storage=__u11.st;idbGetDoc=__u11.get;if(__u11.q==null)localStorage.removeItem(CloudFiles.KEY);else localStorage.setItem(CloudFiles.KEY,__u11.q);clearTimeout(CloudFiles._retryT);P().docs=[];delete window.__u11;return true;})()`);
  /* #11 + 2.512.0: a typeless Word file in an audience folder goes up as Word with the uploader stamp (the rules refuse octet-stream) */
  const u11c=JSON.parse(await $2(`(async function(){var o={st:firebase.storage,get:idbGetDoc,q:localStorage.getItem(CloudFiles.KEY),uid:Sync.uid},puts=[];
    firebase.storage=function(){return {ref:function(path){return {put:function(b,m){puts.push({path:path,m:JSON.parse(JSON.stringify(m||null))});return Promise.resolve();},getDownloadURL:function(){return Promise.resolve('https://files.test/'+path);},delete:function(){return Promise.resolve();}};}};};
    idbGetDoc=function(){return Promise.resolve(new Blob(['x'],{type:''}));};Sync.uid='uB';
    state.activeId='t10';var p=P();p.docs=[{n:'Scope.docx',m:'Uploaded',k:'pdf',trade:'',aud:'subs',fileId:'docT11w',mime:docMimeOf({name:'Scope.docx',type:''})}];
    localStorage.setItem(CloudFiles.KEY,JSON.stringify([{kind:'docs-subs',siteId:'t10',id:'docT11w',mode:'live',tries:0}]));
    clearTimeout(CloudFiles._retryT);await CloudFiles.flush();
    firebase.storage=o.st;idbGetDoc=o.get;Sync.uid=o.uid;if(o.q==null)localStorage.removeItem(CloudFiles.KEY);else localStorage.setItem(CloudFiles.KEY,o.q);clearTimeout(CloudFiles._retryT);P().docs=[];
    return JSON.stringify(puts);})()`));
  t('#11 + 2.512.0: a typeless Word file in a docs-<audience> folder uploads as Word, stamped with its uploader (never octet-stream)',
    u11c.length===1&&u11c[0].path==='live/sites/t10/docs-subs/docT11w'&&u11c[0].m&&u11c[0].m.contentType==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'&&u11c[0].m.customMetadata&&u11c[0].m.customMetadata.uploader==='uB',JSON.stringify(u11c));
  /* #8 (2.513.0) · a sent change order the server has not checked yet says so, and the builder can ask for a re-check */
  const co8=J(`(function(){var r={id:'co8',status:'sent',no:4,title:'Window',kind:'change',amountC:50000,rev:2,verifiedRev:1,verifiedTotal:50000};
    var ok=Object.assign({},r,{verifiedRev:2});
    return {un:CO.unchecked(r),ok:CO.unchecked(ok),draft:CO.unchecked({status:'draft',rev:0}),row:CO.rowHTML(r),rowOk:CO.rowHTML(ok)};})()`);
  t('#8 a sent change order not checked at this revision is "not checked yet"; a checked one and a draft are not',co8.un===true&&co8.ok===false&&co8.draft===false&&co8.row.indexOf(J('CO_NOT_CHECKED'))>=0&&co8.rowOk.indexOf(J('CO_NOT_CHECKED'))<0,JSON.stringify(co8).slice(0,200));
  const form8=J(`(function(){var r={id:'co8',status:'sent',no:4,title:'Window',kind:'change',amountC:50000,rev:2,verifiedRev:1,verifiedTotal:50000};
    var keep=CO._edit;CO._edit={id:'co8',status:'sent',title:'Window',kind:'change',amount:'500.00',note:'',days:'',lineId:'',rev:2,orig:r};var h=CO.formHTML(P());
    CO._edit.orig=Object.assign({},r,{verifiedRev:2});var h2=CO.formHTML(P());CO._edit=keep;return {h:h,h2:h2};})()`);
  t('#8 the builder\'s form offers Re-check only while it is not checked',form8.h.indexOf("CO.recheck('co8')")>=0&&form8.h2.indexOf('CO.recheck(')<0);
  await $2(`(async function(){window.__fn8=[];window.__fnKeep=fnCall;fnCall=function(n,d){__fn8.push([n,d]);return Promise.resolve(window.__fnRes);};
    window.__fnRes={ok:true,verified:true,rev:2};await CO.recheck('co8');window.__t8a=document.getElementById('toast').textContent;
    window.__fnRes={ok:true,verified:false,rev:2};await CO.recheck('co8');window.__t8b=document.getElementById('toast').textContent;
    fnCall=function(){return Promise.reject(new Error('server 500'));};await CO.recheck('co8');window.__t8c=document.getElementById('toast').textContent;
    fnCall=__fnKeep;return true;})()`);
  const r8=J("({calls:__fn8,a:__t8a,b:__t8b,c:__t8c})");
  t('#8 Re-check asks the server for this house and change order',r8.calls.length===2&&r8.calls[0][0]==='coRecheck'&&r8.calls[0][1].siteId==='t10'&&r8.calls[0][1].coId==='co8',JSON.stringify(r8.calls));
  t('#8 Re-check says what happened',r8.a===J('CO_RECHECK_OK')&&r8.b===J('CO_RECHECK_BAD')&&r8.c===J('CO_RECHECK_FAIL'),JSON.stringify(r8));
  t('#8 coRecheck is a call the person asked for (sign-in prompt if needed)',J("FN_ASKED.coRecheck===1"));
  /* #13 (2.513.0) · the QuickBooks export says why it was refused and counts costs another tap is sending */
  await $2(`(async function(){window.__fnKeep=fnCall;
    fnCall=function(){return Promise.resolve({ok:false,reason:'no-money-access'});};await qbExportNow();window.__t13a=document.getElementById('toast').textContent;
    fnCall=function(){return Promise.resolve({ok:true,created:1,skipped:2,busy:1,failures:[]});};await qbExportNow();window.__t13b=document.getElementById('toast').textContent;
    fnCall=__fnKeep;return true;})()`);
  t('#13 a refused export says only money builders can send costs',J('__t13a')===J('QB_NO_MONEY'),J('__t13a'));
  t('#13 the export counts costs already being sent',J('__t13b')==='1 sent · 2 already in QuickBooks · 1 '+J('QB_BUSY'),J('__t13b'));
  $2("delete window.__fn8;delete window.__fnKeep;delete window.__fnRes;true");
  /* Record echo guard: a record this phone wrote is skipped as its own echo only while the phone still knows it
     (holds it, the shadow lists it, or its save is in flight). 2.488.0 does the same for houses. */
  $2(`(function(){__F.srv={};var p=JSON.parse(JSON.stringify(__demo.filter(function(x){return (x.invoices||[]).length>=2&&x.selections.some(selHasMoney);})[0]));p.id='peg';p.street='12 Echo Ln';__F.seedOld(p,${JSON.stringify(MEM)},{});return true;})()`);
  await phone('uB',B,'devEG');                              // migrates: devEG + uB write the records
  let refused='';try{$2("__F.phone('uB',"+JSON.stringify(B)+",'devEG')");}catch(e){refused=String(e&&e.message||e);}
  t('harness: F.phone refuses a device id that already wrote to the server (it would fake a phone that lost its houses)',/already wrote/.test(refused),refused||'not refused');
  /* reopen the same phone: same device, same account, its own store and shadow (what a real sign-in or reload does) */
  const reopen=async prep=>{$2(`(function(){${prep};__F.L.forEach(function(l){l.dead=true;});__F.L=[];__F.writes=[];
    try{(Sync.unsub||[]).forEach(function(u){try{u&&u();}catch(e){}});}catch(e){}
    Object.assign(Sync,{_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{}});Sync.subscribe();return true;})()`);await settle();};
  const EG=`state.projects.find(function(x){return x.id==='peg';})`;
  const eg=J(`(function(){var p=${EG};var s=p.selections.find(selHasMoney);return {inv:p.invoices.map(function(v){return String(v.id);}),sel:s?String(s.id):null,n:p.invoices.length};})()`);
  const srvInvIds=()=>J("Object.keys(__F.srv.peg.colls.inv||{})");
  t('echo guard setup: the house has 2+ invoices on the phone and the server, written by this phone',eg.n>=2&&srvInvIds().length===eg.n&&J("Sync._mine(__F.srv.peg.colls.inv['"+eg.inv[0]+"'])")===true,JSON.stringify(eg));
  /* (a) the phone's store lost a record it wrote, and the shadow never listed it: it comes back from the server */
  const ia=eg.inv[0],sa=eg.sel;
  await reopen(`var p=${EG};p.invoices=p.invoices.filter(function(v){return String(v.id)!=='${ia}';});delete Sync._shadow.peg.colls.inv['${ia}'];
    ${sa?`p.selections=p.selections.filter(function(s){return String(s.id)!=='${sa}';});delete Sync._shadow.peg.colls.sel['${sa}'];if(Sync._shadow.peg.colls.selm)delete Sync._shadow.peg.colls.selm['${sa}'];`:''}`);
  const ra=J(`(function(){var p=${EG};var v=p.invoices.filter(function(x){return String(x.id)==='${ia}';});var s=p.selections.filter(function(x){return String(x.id)==='${sa}';});
    return {n:v.length,same:v.length===1&&JSON.stringify(v[0])===JSON.stringify(__F.srv.peg.colls.inv['${ia}'].data),sel:s.length,money:s.length===1&&selHasMoney(s[0]),
      selmSame:s.length===1&&JSON.stringify(selmRow(s[0]))===JSON.stringify((__F.srv.peg.colls.selm['${sa}']||{}).data),writes:__F.writes.length,srv:Object.keys(__F.srv.peg.colls.inv).length};})()`);
  t('(a) an invoice this phone wrote, missing from its store and not in its shadow, comes back from the server once, byte for byte',ra.n===1&&ra.same&&ra.srv===eg.n,JSON.stringify(ra));
  t('(a) a selection with money it wrote comes back with its money (sel + selm)',!sa||(ra.sel===1&&ra.money&&ra.selmSame),JSON.stringify(ra));
  t('(a) getting them back writes nothing',ra.writes===0,ra.writes);
  /* (b) the shadow still lists it: that is a local delete (synced before, gone here), and it still goes up as one */
  const ib=eg.inv[1];
  await reopen(`var p=${EG};p.invoices=p.invoices.filter(function(v){return String(v.id)!=='${ib}';});`);
  const rb0=J(`${EG}.invoices.some(function(x){return String(x.id)==='${ib}';})`);
  await $2(`(async function(){await Sync._pushOne(${EG});return true;})()`);await settle();   // the phone's next save
  const rb=J(`(function(){var p=${EG};return {back:${rb0},local:p.invoices.some(function(x){return String(x.id)==='${ib}';}),srv:!!__F.srv.peg.colls.inv['${ib}'],
    del:__F.writes.filter(function(w){return w.kind==='del'&&w.path==='peg/inv/${ib}';}).length,shadow:'${ib}' in (Sync._shadow.peg.colls.inv||{})};})()`);
  t('(b) a record the shadow lists but the phone no longer holds is still a local delete: not brought back, deleted on the server by the next save',!rb.back&&!rb.local&&!rb.srv&&rb.del===1&&!rb.shadow,JSON.stringify(rb));
  /* (c) real echoes are still skipped: a quiet reopen writes nothing and changes nothing; an edit's own echo leaves the phone's copy alone */
  const c0=J(`JSON.stringify(${EG}.invoices)`);
  await reopen('');
  t('(c) a quiet reopen: no writes, same invoices, no duplicates',J("__F.writes.length")===0&&J(`JSON.stringify(${EG}.invoices)`)===c0&&J(`(function(){var a=${EG}.invoices.map(function(v){return String(v.id);});return a.length===new Set(a).size;})()`));
  await $2(`(async function(){var p=${EG};var v=p.invoices[0];window.__egRef=v||null;if(!v)return false;v.note='echo check';await Sync._pushOne(p);return true;})()`);await settle();
  const rc=J(`(function(){var p=${EG};if(!__egRef)return {none:true};var v=p.invoices.find(function(x){return x===__egRef;});var srv=__F.srv.peg.colls.inv[String(__egRef.id)];
    return {same:!!v,n:p.invoices.filter(function(x){return String(x.id)===String(__egRef.id);}).length,up:!!srv&&srv.data.note==='echo check'};})()`);
  t('(c) an edit goes up and its own echo is skipped (the phone keeps its own object: no re-render, no duplicate)',rc.same&&rc.n===1&&rc.up,JSON.stringify(rc));
  t('(c) _ownEcho: another device or account is never an echo; a save in flight or a pending write is',J(`(function(){if(typeof Sync._ownEcho!=='function')return 'no _ownEcho';var me={updatedBy:Sync.deviceId,updatedByUid:'uB'};
    var r=[Sync._ownEcho({updatedBy:'devZ',updatedByUid:'uB'},'peg',true,null),Sync._ownEcho({updatedBy:Sync.deviceId,updatedByUid:'uT'},'peg',true,null),
      Sync._ownEcho(me,'peg',false,null),Sync._ownEcho(me,'peg',true,null),Sync._ownEcho(me,'peg',false,{metadata:{hasPendingWrites:true}})];
    Sync._pushing.peg=true;r.push(Sync._ownEcho(me,'peg',false,null));delete Sync._pushing.peg;return r.join();})()`)==='false,false,false,true,true,true');
  /* 2.467.0 · a Decision with a photo: it must reach the server, its delete must too (so onRecordDeleted fires), and it must leave the book list */
  $2(`(function(){__F.srv={};var p=JSON.parse(JSON.stringify(__demo[1]));p.id='pdel';p.items=[];p.street='3863 Robina Ave';__F.seedOld(p,${JSON.stringify(MEM)},{});__F.undefCheck=true;__F.undefHits=0;return true;})()`);
  await phone('uB',B,'devPD');
  $2("state.activeId='pdel';true");
  const srvItems=()=>J(`(function(){var c=(__F.srv.pdel&&__F.srv.pdel.colls.items)||{};return Object.keys(c).map(function(k){var d=c[k].data;return {id:k,photoId:d.photoId,issue:d.issue,crew:d.crew,fk:d.fieldKind,cap:d.cap};});})()`);
  const cardsTxt=()=>J(`(function(){renderToday();return document.getElementById('ovCards').textContent;})()`);
  $2("(function(){_fieldNote=true;_fieldKind='decision';pendingPhotoId='phTESTDEC1';document.getElementById('caption').value='Check BPs? Lol';return true;})()");
  await $2("save()");await sleep(1500);await settle();
  const dec1=srvItems();
  t('decision with a photo reaches the server as sites/{site}/items/{id} with its photoId (real SDK refuses undefined)',dec1.length===1&&dec1[0].photoId==='phTESTDEC1'&&dec1[0].fk==='decision',JSON.stringify(dec1));
  const decId=J("state.projects.find(function(x){return x.id==='pdel';}).items[0].id");
  $2(`(function(){openFileTo(${decId});pickFileTrade('plumb');saveFileTo();return true;})()`);await sleep(1500);await settle();
  const dec2=srvItems();
  t('filing the decision to a trade (history added) still reaches the server',dec2.length===1&&dec2[0].issue===true&&dec2[0].crew==='Plumbing',JSON.stringify(dec2));
  t('the decision shows on the book list while it exists',cardsTxt().indexOf('Check BPs? Lol')>=0);
  $2(`(function(){__F.writes=[];openRecord(${decId});deleteRecord();cdConfirm();return true;})()`);
  const afterNow=J(`document.getElementById('ovCards').textContent`);
  t('deleting the decision takes it off the book list at once (no stale card)',afterNow.indexOf('Check BPs? Lol')<0,afterNow.replace(/\s+/g,' ').slice(0,160));
  await sleep(1500);await settle();
  const decDel=J(`(function(){return {dels:__F.writes.filter(function(w){return w.kind==='del';}).map(function(w){return w.path;})};})()`);
  t('deleting the decision sends the document delete (what onRecordDeleted watches)',srvItems().length===0&&decDel.dels.indexOf('pdel/items/'+decId)>=0,JSON.stringify(decDel));
  t('no write carried an undefined value',J('__F.undefHits')===0);
  $2("(function(){_fieldNote=false;sheetIsLog=false;pendingPhotoId='phTESTNOTE';document.getElementById('caption').value='plain note';return true;})()");
  await $2("save()");await sleep(1500);await settle();
  const pn=srvItems();
  t('a plain note with a photo reaches the server too',pn.length===1&&pn[0].photoId==='phTESTNOTE',JSON.stringify(pn));
  $2("__F.undefCheck=false;true");
  /* ════ 2.468.0 · M-1 EXACT MONEY: one formatter, one amount box, whole cents ════ */
  t('conversion report on the demo houses: zero amounts changed (every seeded amount was already a whole cent)',J("_moneyConv.length")===0,J("moneyConvText()"));
  const TOAST_ON="window._simToasts=[];window._simOT=window.toast;window.toast=function(m){window._simToasts.push(m);};true";
  const TOAST_OFF="(function(){var r=JSON.stringify(window._simToasts);window.toast=window._simOT;return r;})()";
  /* ════ 2.510.0 · #3: a refused save stops only itself, says Not saved, and the rest of the house keeps saving ════ */
  {
    const RF_SAVE="(function(){window.__rfMode=localStorage.getItem('plumb.mode');localStorage.setItem('plumb.mode','real');return true;})()";
    const RF_REST="(function(){if(window.__rfMode==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',window.__rfMode);__F.refuse=null;return true;})()";
    const pill=()=>$2("(function(){setSync('synced');var el=document.querySelector('.syncpill');return el?el.textContent:'(no pill)';})()");
    const rfItem=(id,text)=>`(function(){var p=state.projects.find(function(x){return x.id==='pdel';});var it=p.items.find(function(x){return String(x.id)==='${id}';});if(it)it.text='${text}';else p.items.push({id:'${id}',text:'${text}',t:1791000000000});return true;})()`;
    const push=async()=>{await $2("Sync._pushOne(state.projects.find(function(x){return x.id==='pdel';})).then(function(){return 'ok';},function(e){return 'threw '+(e&&e.code);})");await settle();};
    const wr=path=>J(`__F.writes.filter(function(w){return w.path===${JSON.stringify(path)};}).length`);
    const onSrv=id=>J(`!!((__F.srv.pdel.colls.items||{})['${id}'])`);
    $2(RF_SAVE);$2("__F.writes=[];__F.refuse=function(path){return path==='pdel/items/rf_bad'?'permission-denied':null;};true");
    $2(TOAST_ON);
    $2(rfItem('rf_bad','refused note'));$2(rfItem('rf_ok1','first note'));await push();
    let ts=JSON.parse($2(TOAST_OFF));
    t('2.510.0 #3: a refused save does not stop the next one on the same house',onSrv('rf_ok1')&&!onSrv('rf_bad'),JSON.stringify(J("__F.writes.map(function(w){return w.path+(w.refused?' (refused)':'');})")));
    t('2.510.0 #3: the refused save is set aside and counted',J("Sync.refusedCount('pdel')")===1&&J("Sync.refusedCount()")===1);
    t('2.510.0 #3: the refusal says Not saved once (toast) and is logged as a rules refusal',ts.filter(m=>m===J('NOT_SAVED_TOAST')).length===1&&J("(function(){var a=JSON.parse(localStorage.getItem('plumb.errors')||'[]');return a.some(function(x){return x.k==='rules'&&x.w==='Sync._pushOne';});})()"),JSON.stringify(ts));
    t('2.510.0 #3: the pill says Not saved, not Saved · live, while the refusal is outstanding',pill()===J('NOT_SAVED_PILL'),pill());
    $2(TOAST_ON);$2(rfItem('rf_ok2','later note'));await push();ts=JSON.parse($2(TOAST_OFF));
    t('2.510.0 #3: later saves keep going; the refused one is not resent unchanged and no second toast',onSrv('rf_ok2')&&wr('pdel/items/rf_bad')===1&&ts.indexOf(J('NOT_SAVED_TOAST'))<0,wr('pdel/items/rf_bad')+' '+JSON.stringify(ts));
    t('2.510.0 #3: still Not saved after the later save landed',pill()===J('NOT_SAVED_PILL'),pill());
    $2(rfItem('rf_bad','refused note, edited'));await push();
    t('2.510.0 #3: an edit to the refused record is tried again (and refused again, still marked)',wr('pdel/items/rf_bad')===2&&J("Sync.refusedCount('pdel')")===1);
    $2("__F.refuse=null;true");$2(rfItem('rf_bad','allowed now'));await push();
    t('2.510.0 #3: once it saves, the mark clears and the pill says Saved · live again',onSrv('rf_bad')&&J("Sync.refusedCount()")===0&&pill()==='Saved \u00b7 live',pill());
    $2("__F.refuse=function(path){return path==='pdel/items/rf_gone'?'permission-denied':null;};true");$2(rfItem('rf_gone','will be undone'));await push();
    const was=J("Sync.refusedCount('pdel')");
    $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.items=p.items.filter(function(x){return String(x.id)!=='rf_gone';});return true;})()");await push();
    t('2.510.0 #3: undoing the refused change here clears the mark',was===1&&J("Sync.refusedCount()")===0&&pill()==='Saved \u00b7 live',was+' '+pill());
    $2("__F.refuse=function(path){return path==='pdel/items/rf_net'?'unavailable':null;};true");$2(rfItem('rf_net','no signal'));$2(rfItem('rf_ok3','still goes'));
    const thr=await $2("Sync._pushOne(state.projects.find(function(x){return x.id==='pdel';})).then(function(){return 'ok';},function(e){return 'threw '+(e&&e.code);})");await settle();
    t('2.510.0 #3: a save that fails for no-signal is not marked refused, the others still go, and the push reports it',thr==='threw unavailable'&&onSrv('rf_ok3')&&J("Sync.refusedCount()")===0,thr);
    $2("__F.refuse=null;true");await push();
    t('2.510.0 #3: ... and it goes on the next push',onSrv('rf_net'));
    $2("(function(){Sync._refused['pdel|set|items|rf_x']={sid:'pdel',kind:'set',sub:'items',id:'rf_x',h:'h',code:'permission-denied',at:1};return true;})()");
    t('2.510.0 #3: a reconnect tries each refused save once more',J("(function(){var u=Sync.unsub;Sync.subscribe();return Sync._refused['pdel|set|items|rf_x'].retry===true;})()"));
    await settle();$2("Sync._refused={};true");
    /* the removal toast says what happened */
    $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.members=Object.assign({},p.members,{uRm:'builder'});p.memberInfo=Object.assign({},p.memberInfo,{uRm:{name:'Rae'}});return true;})()");await push();
    t('2.510.0 #3 setup: the teammate is on the house on the server',J("(function(){var d=__F.srv.pdel.doc;return d.members.uRm==='builder'&&d.memberUids.indexOf('uRm')>=0&&!!((d.meta||{}).memberInfo||{}).uRm;})()"));
    $2("(function(){__F.refuse=function(path){return path==='sites/pdel'?'permission-denied':null;};var p=state.projects.find(function(x){return x.id==='pdel';});delete p.members.uRm;delete p.memberInfo.uRm;return true;})()");
    const SR=JSON.parse(await $2("Sync.settleHouses(['pdel']).then(function(r){return JSON.stringify(r);})"));
    t('2.510.0 #3: a refused removal is reported as refused (no "removed from all houses")',SR.refused===1&&SR.pending===0,JSON.stringify(SR));
    $2("__F.refuse=null;true");
    const SO=JSON.parse(await $2("Sync.settleHouses(['pdel']).then(function(r){return JSON.stringify(r);})"));await settle();
    t('2.510.0 #3: an accepted removal is reported as done, and the person is gone from members, memberUids, meta.members and meta.memberInfo on the server',SO.refused===0&&SO.pending===0&&J("(function(){var d=__F.srv.pdel.doc;return !('uRm' in (d.members||{}))&&(d.memberUids||[]).indexOf('uRm')<0&&!('uRm' in ((d.meta||{}).members||{}))&&!('uRm' in ((d.meta||{}).memberInfo||{}));})()")&&J("Sync.refusedCount()")===0,JSON.stringify(SO));
    t('2.510.0 #3: removeTeamMember is owner-only and only claims "removed from all houses" after every house took it',
      $2("String(removeTeamMember)").indexOf('if(!isOrgOwner()){toast(TEAM_REMOVE_OWNER_ONLY);return;}')>=0&&$2("String(removeTeamMember)").indexOf('res.refused?TEAM_REMOVE_REFUSED:res.pending?TEAM_REMOVE_PENDING:')>=0&&$2("String(removeTeamMember)").indexOf('Sync.pushAll')<0);
    t('2.510.0 #3: the remove-teammate button shows only to the owner',$2("String(__renderPeople)").indexOf("(!mine&&!owner&&isOrgOwner())?")>=0);
    const NS=J("(function(){var ss=state.session;state.session={role:'builder',name:'Pat',member:true,rpRole:'pm',auth:{uid:'uP'}};var c=0;var ot=window.toast;window.toast=function(m){if(m===TEAM_REMOVE_OWNER_ONLY)c++;};try{removeTeamMember('uX');}finally{window.toast=ot;state.session=ss;}return c;})()");
    t('2.510.0 #3: a non-owner tapping remove is told only the owner can (no confirm, nothing changes)',NS===1&&$2("document.getElementById('cdScrim')?!document.getElementById('cdScrim').classList.contains('show'):true")===true,NS);
    $2(RF_REST);
  }
  /* ════ 2.511.0 · #4: a stale phone adds its payment to the server's invoice and keeps the homeowner's OK ════ */
  {
    const push=async()=>{await $2("Sync._pushOne(state.projects.find(function(x){return x.id==='pdel';})).then(function(){return 'ok';},function(e){return 'threw '+(e&&e.code);})");await settle();};
    const loc=()=>J("state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';})");
    const srv=()=>J("(__F.srv.pdel.colls.inv||{}).inv_s1.data");
    const ids=a=>(a||[]).map(x=>x.id+(x.voidedAt?'(void)':'')).join(',');
    /* phone B (this phone) and the server both hold INV-031, sent, $300, no payments */
    $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.invoices=(p.invoices||[]).filter(function(v){return v.id!=='inv_s1';});p.invoices.push({id:'inv_s1',no:'INV-031',title:'Selections',due:'',items:[{label:'Tile',amount:300,amountC:30000}],total:300,totalC:30000,status:'sent',t:1791000000000,sentBy:'You',payments:[]});return true;})()");
    await push();
    t('2.511.0 #4 setup: INV-031 is on the server, sent, no payments',!!srv()&&srv().status==='sent'&&ids(srv().payments)==='');
    /* phone A records a payment; this phone has not heard yet */
    $2("(function(){__F.srv.pdel.colls.inv.inv_s1.data.payments.push({id:'pm_A',amount:100,date:'2026-11-17',note:''});return true;})()");
    const tx0=J("__F.tx||0");
    $2("(function(){var v=state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';});v.payments.push({id:'pm_B',amount:50,date:'2026-11-17',note:'phone B'});return true;})()");
    await push();
    t('2.511.0 #4 STALE PHONE: phone B\'s payment is added after phone A\'s; A\'s is not lost',ids(srv().payments)==='pm_A,pm_B',ids(srv().payments));
    t('2.511.0 #4: the write is a read-then-write transaction',J("__F.tx||0")>tx0);
    t('2.511.0 #4: phone B now shows phone A\'s payment too, and nothing is queued again',ids(loc().payments)==='pm_A,pm_B'&&J("diffSiteOps(Sync._shadow.pdel,state.projects.find(function(x){return x.id==='pdel';})).filter(function(o){return o.sub==='inv';}).length")===0,ids(loc().payments));
    /* the homeowner approves on the server; phone B still holds "sent" and pays the rest */
    $2("(function(){var d=__F.srv.pdel.colls.inv.inv_s1.data;d.status='approved';d.approvedAt=1791300000000;return true;})()");
    $2("(function(){var v=state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';});v.payments.push({id:'pm_C',amount:150,date:'2026-11-18',note:''});v.status='paid';v.paidAt=1791400000000;return true;})()");
    await push();
    t('2.511.0 #4 STALE PHONE: paying in full on an old copy keeps the homeowner\'s OK (approvedAt) and marks it paid',srv().approvedAt===1791300000000&&srv().status==='paid'&&ids(srv().payments)==='pm_A,pm_B,pm_C',JSON.stringify({s:srv().status,a:srv().approvedAt,p:ids(srv().payments)}));
    t('2.511.0 #4: phone B now holds the OK too',loc().approvedAt===1791300000000);
    /* phone B voids phone A's payment: the invoice reopens as approved, never back to sent */
    $2("(function(){var v=state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';});var pm=v.payments.find(function(x){return x.id==='pm_A';});pm.voidedAt=1791500000000;pm.voidReason='Bounced';pm.voidedBy='You';v.status='approved';v.paidAt=null;return true;})()");
    await push();
    t('2.511.0 #4: a void keeps every payment, in place, and reopens the invoice as approved',ids(srv().payments)==='pm_A(void),pm_B,pm_C'&&srv().status==='approved'&&srv().approvedAt===1791300000000,JSON.stringify({s:srv().status,p:ids(srv().payments)}));
    /* a stale phone that never had A's payment or the OK writes an old copy with a new due date */
    $2("(function(){var v=state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';});v.payments=[{id:'pm_B',amount:50,date:'2026-11-17',note:'phone B'}];v.status='sent';delete v.approvedAt;v.due='2026-12-01';return true;})()");
    await push();
    t('2.511.0 #4 STALE PHONE: an old copy written over the server drops no payment and keeps the OK',ids(srv().payments)==='pm_A(void),pm_B,pm_C'&&srv().status==='approved'&&srv().approvedAt===1791300000000&&srv().due==='2026-12-01',JSON.stringify({s:srv().status,a:srv().approvedAt,p:ids(srv().payments)}));
    /* a void on the server wins */
    $2("(function(){var d=__F.srv.pdel.colls.inv.inv_s1.data;d.status='void';d.voidedAt=1791600000000;d.voidReason='Re-issued';return true;})()");
    $2("(function(){var v=state.projects.find(function(x){return x.id==='pdel';}).invoices.find(function(v){return v.id==='inv_s1';});v.due='2026-12-15';return true;})()");
    await push();
    t('2.511.0 #4: a void made on another phone stays void',srv().status==='void'&&srv().voidReason==='Re-issued'&&loc().status==='void');
    /* the merge on its own */
    const MG=J(`(function(){var o={};
      o.same=JSON.stringify(invMergeServer({id:'i',status:'paid',paidAt:5,total:10,items:[{label:'a',amount:10}],payments:[]},{id:'i',status:'paid',paidAt:5,total:10,items:[{label:'a',amount:10}],payments:[]}));
      o.legacyPaid=invMergeServer({id:'i',status:'paid',paidAt:5,total:10,items:[{label:'a',amount:10}],payments:[]},{id:'i',status:'paid',paidAt:5,total:10,items:[{label:'a',amount:10}],payments:[]}).status;
      o.draft=invMergeServer({id:'i',status:'draft',title:'mine'},{id:'i',status:'draft',title:'theirs'}).title;
      o.adj=invMergeServer({id:'i',status:'sent',no:'INV-1',total:8,items:[{label:'a',amount:10},{label:'Credit',amount:-2,adj:true}],payments:[]},{id:'i',status:'sent',no:'INV-1',total:10,items:[{label:'a',amount:10}],payments:[]});
      o.title=invMergeServer({id:'i',status:'sent',no:'INV-9',title:'x',total:10,items:[{label:'a',amount:10}],payments:[]},{id:'i',status:'sent',no:'INV-1',title:'y',total:10,items:[{label:'a',amount:10}],payments:[]});
      return o;})()`);
    t('2.511.0 #4: merging an unchanged invoice changes nothing (a paid invoice with no payment entries stays paid)',MG.legacyPaid==='paid'&&MG.same.indexOf('"status":"paid"')>=0);
    t('2.511.0 #4: a draft is never merged (this phone\'s draft is the record)',MG.draft==='mine');
    t('2.511.0 #4: a credit appended here after the server\'s lines is kept, with its total',MG.adj.items.length===2&&MG.adj.total===8);
    t('2.511.0 #4: number and title are the server\'s',MG.title.no==='INV-1'&&MG.title.title==='y');
  }
  /* ════ 2.557.0 · Access fix: a payment the server already has is never resent whole ════
     Peter's phone said "Not saved. You don't have access to change this." at every app open (2.553.0-2.556.0): a set on
     pmts, refused by pmtUpdateOk, resent at every open. __pmtRule is that rule clause: no updatedByUid change, and the only
     data change is a first void with a reason (scripts proof: emulator replay in the 2.557.0 RESULTS). */
  {
    const RF_SAVE="(function(){window.__rfMode=localStorage.getItem('plumb.mode');localStorage.setItem('plumb.mode','real');return true;})()";
    const RF_REST="(function(){if(window.__rfMode==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',window.__rfMode);__F.refuse=null;return true;})()";
    const TON="window._simToasts=[];window._simOT=window.toast;window.toast=function(m){window._simToasts.push(m);};true";
    const TOFF="(function(){var r=JSON.stringify(window._simToasts);window.toast=window._simOT;return r;})()";
    const push=async()=>{const r=await $2("Sync._pushOne(state.projects.find(function(x){return x.id==='pdel';})).then(function(){return 'ok';},function(e){return 'threw '+(e&&e.code);})");await settle();return r;};
    const pw=id=>J(`__F.writes.filter(function(w){return w.path==='pdel/pmts/${id}';})`);
    const loc=id=>J(`(state.projects.find(function(x){return x.id==='pdel';}).payments||[]).find(function(x){return String(x.id)==='${id}';})||null`);
    const srv=id=>J(`((__F.srv.pdel.colls.pmts||{})['${id}']||{}).data||null`);
    const errs=()=>J("JSON.parse(localStorage.getItem('plumb.errors')||'[]').filter(function(x){return /set pmts|del pmts/.test(x.m);}).length");
    const pmtOps=()=>J("diffSiteOps(Sync._shadow.pdel,state.projects.find(function(x){return x.id==='pdel';})).filter(function(o){return o.sub==='pmts';}).map(function(o){return o.kind+' '+o.id;})");
    $2(RF_SAVE);
    $2(`(function(){
      window.__pmtRule=function(path,d){var m=/^pdel[/]pmts[/](.+)$/.exec(path);if(!m)return null;var o=(__F.srv.pdel.colls.pmts||{})[m[1]];if(!o)return null;
        if('updatedByUid' in d&&d.updatedByUid!==o.updatedByUid)return 'permission-denied';
        var od=o.data||{},nd=Object.assign({},od,d.data||{});var ch=Object.keys(Object.assign({},od,nd)).filter(function(k){return JSON.stringify(od[k])!==JSON.stringify(nd[k]);});
        if(!ch.length)return null;var V=['voidedAt','voidReason','voidedBy'];
        if(ch.every(function(k){return V.indexOf(k)>=0;})&&od.voidedAt==null&&typeof nd.voidReason==='string'&&nd.voidReason.length)return null;
        return 'permission-denied';};
      window.__pmtSeed=function(id,data,byUid){var c=__F.srv.pdel.colls.pmts||(__F.srv.pdel.colls.pmts={});c[id]={data:JSON.parse(JSON.stringify(data)),updatedAt:1,updatedBy:'devQA',updatedByUid:byUid,byUid:byUid,appV:'2.552.0'};
        var p=state.projects.find(function(x){return x.id==='pdel';});p.payments=(p.payments||[]).filter(function(x){return String(x.id)!==id;});var rec=JSON.parse(JSON.stringify(data));p.payments.push(rec);
        var sh=Sync._shadow.pdel;(sh.colls.pmts||(sh.colls.pmts={}))[id]=_syncHash(JSON.stringify(rec));return true;};
      __F.refuse=function(path,d){return __pmtRule(path,d);};localStorage.removeItem('plumb.errors');return true;})()`);
    t('2.557.0 setup: this builder writes payments on the house, and the rule copy refuses what the published rule refuses',
      J("syncWrites(state.projects.find(function(x){return x.id==='pdel';}),'pmts')")===true
      &&J("(function(){__pmtSeed('pmR',{id:'pmR',label:'r',amount:1,date:'2026-12-03'},'uQA');return [__pmtRule('pdel/pmts/pmR',{data:{voidedAt:1,voidReason:'x'},updatedByUid:'uB'}),__pmtRule('pdel/pmts/pmR',{data:{voidedAt:1,voidReason:'x'}}),__pmtRule('pdel/pmts/pmR',{data:{amountC:100}})].join();})()")==='permission-denied,,permission-denied');
    $2("(function(){delete __F.srv.pdel.colls.pmts.pmR;var p=state.projects.find(function(x){return x.id==='pdel';});p.payments=p.payments.filter(function(x){return x.id!=='pmR';});delete Sync._shadow.pdel.colls.pmts.pmR;return true;})()");
    /* 1 · the stuck one: the server holds the QA browser's void; this phone holds its own, later void of the same payment */
    const QA={id:'pmmx7tgvse',label:'QA 12/3',amount:1,date:'2026-12-03',voidedAt:1764786000000,voidReason:'QA 12/3 test payment, entered by mistake',voidedBy:'Northwood QA Builds'};
    $2(`(function(){__pmtSeed('pmmx7tgvse',${JSON.stringify(QA)},'uB');var x=state.projects.find(function(x){return x.id==='pdel';}).payments.find(function(x){return x.id==='pmmx7tgvse';});
      x.voidedAt=1764810000000;x.voidReason='test';x.voidedBy='Peter';__F.writes=[];return true;})()`);
    t('2.557.0 setup: the phone has the stuck change queued (set pmts/pmmx7tgvse), and the old whole-record write is refused by the rule',
      JSON.stringify(pmtOps())==='["set pmmx7tgvse"]'&&J(`__pmtRule('pdel/pmts/pmmx7tgvse',{data:state.projects.find(function(x){return x.id==='pdel';}).payments.find(function(x){return x.id==='pmmx7tgvse';}),updatedByUid:'uB'})`)==='permission-denied');
    $2(TON);let r=await push();let ts=JSON.parse($2(TOFF));
    t('2.557.0: app open with the stuck payment: no Not saved toast',ts.indexOf(J('NOT_SAVED_TOAST'))<0&&r==='ok',r+' '+JSON.stringify(ts));
    t('2.557.0: ... no refused write and no "Save refused (set pmts)" in the error log',pw('pmmx7tgvse').length===0&&errs()===0&&J("Sync.refusedCount()")===0,JSON.stringify(pw('pmmx7tgvse')));
    t('2.557.0: ... the phone now holds the server\'s copy (the QA browser\'s void), amount and reason intact',JSON.stringify(loc('pmmx7tgvse'))===JSON.stringify(srv('pmmx7tgvse'))&&loc('pmmx7tgvse').amount===1&&loc('pmmx7tgvse').voidReason===QA.voidReason,JSON.stringify(loc('pmmx7tgvse')));
    t('2.557.0: ... nothing is queued any more, and the activity log says what was different',pmtOps().length===0&&J("state.eventLog.some(function(e){return e.type==='paymentServerCopy'&&/pmmx7tgvse/.test(e.detail)&&/voidedAt/.test(e.detail);})"));
    $2(TON);r=await push();ts=JSON.parse($2(TOFF));
    t('2.557.0: ... the next open sends nothing and says nothing',pw('pmmx7tgvse').length===0&&ts.length===0,JSON.stringify(ts));
    /* 2 · a payment another builder account recorded: a first void from this account goes up void-only and lands */
    const OT={id:'pmOther',label:'Deposit',amount:2500,date:'2026-11-20'};
    $2(`(function(){__pmtSeed('pmOther',${JSON.stringify(OT)},'uOwner2');var x=state.projects.find(function(x){return x.id==='pdel';}).payments.find(function(x){return x.id==='pmOther';});
      x.voidedAt=1764900000000;x.voidReason='Bounced check';x.voidedBy='You';__F.writes=[];return true;})()`);
    t('2.557.0 setup: before, this first void by a second account was refused (updatedByUid changes)',J(`__pmtRule('pdel/pmts/pmOther',{data:${JSON.stringify(Object.assign({},OT,{voidedAt:1764900000000,voidReason:'Bounced check',voidedBy:'You'}))},updatedByUid:'uB'})`)==='permission-denied');
    $2(TON);r=await push();ts=JSON.parse($2(TOFF));
    const vw=pw('pmOther');
    t('2.557.0: a void of another account\'s payment goes up as one void-only write that leaves updatedByUid alone, and lands',
      vw.length===1&&!vw[0].refused&&!('updatedByUid' in vw[0].data)&&Object.keys(vw[0].data.data).sort().join()==='voidReason,voidedAt,voidedBy'&&vw[0].merge&&vw[0].data.byUid==='uB',JSON.stringify(vw));
    t('2.557.0: ... the server payment is voided with the reason, its amount untouched, no toast',srv('pmOther').voidReason==='Bounced check'&&srv('pmOther').amount===2500&&srv('pmOther').label==='Deposit'&&ts.length===0,JSON.stringify(srv('pmOther'))+JSON.stringify(ts));
    t('2.557.0: ... and nothing is left queued',pmtOps().length===0,JSON.stringify(pmtOps()));
    /* 3 · a payment missing on this phone is never deleted: it comes back from the server */
    $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.payments=p.payments.filter(function(x){return x.id!=='pmOther';});__F.writes=[];return true;})()");
    t('2.557.0 setup: a payment missing here queues a delete',JSON.stringify(pmtOps())==='["del pmOther"]');
    $2(TON);r=await push();ts=JSON.parse($2(TOFF));
    t('2.557.0: a payment missing here is never deleted; the server copy comes back to the phone, no toast',J("__F.writes.filter(function(w){return w.kind==='del'&&/pmts/.test(w.path);}).length")===0&&!!srv('pmOther')&&JSON.stringify(loc('pmOther'))===JSON.stringify(srv('pmOther'))&&ts.length===0&&pmtOps().length===0,JSON.stringify(loc('pmOther')));
    /* 4 · a new payment still goes up whole (a create), and one recorded then voided before it ever went up too */
    $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.payments.push({id:'pmNew',label:'Draw 2',amount:12000,date:'2026-12-04'});p.payments.push({id:'pmNewV',label:'Typo',amount:5,date:'2026-12-04',voidedAt:2,voidReason:'typo',voidedBy:'You'});__F.writes=[];return true;})()");
    $2(TON);r=await push();ts=JSON.parse($2(TOFF));
    t('2.557.0: a new payment goes up whole, as before',srv('pmNew')&&srv('pmNew').amount===12000&&pw('pmNew').length===1&&ts.length===0);
    t('2.557.0: a payment recorded and voided before it ever went up goes up whole, voided',srv('pmNewV')&&srv('pmNewV').amount===5&&srv('pmNewV').voidReason==='typo');
    /* 5 · a void the server really refuses (the payment is not voided there) still says Not saved: never silently undone */
    $2(`(function(){__pmtSeed('pmHard',{id:'pmHard',label:'Final',amount:300,date:'2026-12-01'},'uB');var x=state.projects.find(function(x){return x.id==='pdel';}).payments.find(function(x){return x.id==='pmHard';});x.voidedAt=3;x.voidReason='wrong house';x.voidedBy='You';
      __F.refuse=function(path,d){return path==='pdel/pmts/pmHard'?'permission-denied':__pmtRule(path,d);};localStorage.removeItem('plumb.errors');__F.writes=[];return true;})()`);
    $2(TON);r=await push();ts=JSON.parse($2(TOFF));
    t('2.557.0: a real refusal of a first void is still shown (Not saved once) and the phone keeps its void',ts.filter(m=>m===J('NOT_SAVED_TOAST')).length===1&&loc('pmHard').voidReason==='wrong house'&&!srv('pmHard').voidedAt&&J("Sync.refusedCount('pdel')")===1,JSON.stringify(ts));
    $2("(function(){__F.refuse=null;Sync._refused={};var c=__F.srv.pdel.colls.pmts;['pmHard','pmNew','pmNewV','pmOther','pmmx7tgvse'].forEach(function(k){delete c[k];delete Sync._shadow.pdel.colls.pmts[k];});var p=state.projects.find(function(x){return x.id==='pdel';});p.payments=[];return true;})()");
    t('2.557.0: payments are never sent as a delete (the code has no pmts delete path left)',$2("String(Sync._pmtPush)").indexOf('.delete(')<0);
    $2(RF_REST);
  }
  /* ════ 2.557.0 · a packet check that finds nothing new does not save the booking ════ */
  {
    const pk=J(`(function(){var p=state.projects.find(function(x){return x.id==='pdel';})||state.projects[0];p.bookings=p.bookings||[];
      var b={id:'bkPK1',subName:'Timberline Framing',trade:'framing',start:Date.now(),end:Date.now(),status:'confirmed',pkToken:'tokPK1',pkResp:{status:'confirmed',start:null,end:null,note:'',t:5},pkQOpen:0,pkQs:[],pkStamp:Date.now()-3600000};
      p.bookings.push(b);var before=JSON.stringify(b);var n0=(state.eventLog||[]).filter(function(e){return e.type==='bookingEdited';}).length;
      var ops0=diffSiteOps(Sync._shadow[String(p.id)]||{meta:'',colls:{}},p).filter(function(o){return o.sub==='bk'&&o.id==='bkPK1';}).length;
      var sh=Sync._shadow[String(p.id)]||(Sync._shadow[String(p.id)]={meta:'',colls:{}});(sh.colls.bk||(sh.colls.bk={})).bkPK1=_syncHash(JSON.stringify(b));
      _pkStamp(p,b,{resp:{status:'confirmed',t:5},q:[]});
      var r={same:JSON.stringify(b)===before,ev:(state.eventLog||[]).filter(function(e){return e.type==='bookingEdited';}).length-n0,
        ops:diffSiteOps(sh,p).filter(function(o){return o.sub==='bk'&&o.id==='bkPK1';}).length,fresh:_pkNeedsRefresh(b)===false};
      _pkStamp(p,b,{resp:{status:'change',start:1,end:2,note:'later',t:9},q:[]});r.changed=b.pkResp.status==='change'&&(state.eventLog||[]).filter(function(e){return e.type==='bookingEdited';}).length-n0===1;
      p.bookings=p.bookings.filter(function(x){return x.id!=='bkPK1';});delete sh.colls.bk.bkPK1;return r;})()`);
    t('2.557.0: a packet check with nothing new leaves the booking as it was (no save, no bookingEdited line)',pk.same&&pk.ev===0&&pk.ops===0,JSON.stringify(pk));
    t('2.557.0: ... and still counts as a fresh look (no re-read for a while)',pk.fresh,JSON.stringify(pk));
    t('2.557.0: a crew reply still updates the booking (and logs it)',pk.changed,JSON.stringify(pk));
  }
  $2("state.activeId='pdel';true");
  /* parser table, on the real parseMoney */
  const PT=J(`(function(){var o={};['2k','-500','$2,000.50','','$','1,2,3','12.345','2,000','2.000,50','500-600','1849.5','abc','5.','0'].forEach(function(x){var r=parseMoney(x,{});o[x]=r.ok?r.cents:('x:'+r.why);});o['0+']=parseMoney('0',{positive:true}).ok;return o;})()`);
  t('parser table: "2k" refused',PT['2k']==='x:letters');
  t('parser table: "-500" refused (no typed minus, so never for a payment)',PT['-500']==='x:minus');
  t('parser table: "$2,000.50" is 200050 cents',PT['$2,000.50']===200050);
  t('parser table: blank, "$", "1,2,3", "12.345", "2.000,50", a range, "5." are each refused',PT['']==='x:blank'&&PT['$']==='x:shape'&&PT['1,2,3']==='x:shape'&&PT['12.345']==='x:cents'&&PT['2.000,50']==='x:shape'&&PT['500-600']==='x:range'&&PT['5.']==='x:shape'&&PT['abc']==='x:letters',JSON.stringify(PT));
  t('parser table: "2,000" and "1849.5" read exactly; $0 allowed unless an amount is required',PT['2,000']===200000&&PT['1849.5']===184950&&PT['0']===0&&PT['0+']===false);
  t('formatter: always two decimals, a real minus ("$1,849.50", "−$400.00", "$10.13" half up)',$2("[fmtMoney(1849.5),fmtMoney(-400),fmtMoney(10.125),fmtMoney(1254.9199999999998),fmtMoney(0),fmtMoney(1234567)].join('|')")==='$1,849.50|\u2212$400.00|$10.13|$1,254.92|$0.00|$1,234,567.00');
  t('invUsd and the inline $ joins are gone: no toLocaleString on an amount',SRC.indexOf('invUsd')<0&&!/'\$'\+Math\.abs\([^)]*\)\.toLocaleString/.test(SRC)&&SRC.indexOf('.toLocaleString()')<0);
  /* property: 10,000 random invoices, line cents always sum to the total */
  const PR=J(`(function(){var bad=0,seed=12345;function rnd(){seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;}
    for(var n=0;n<10000;n++){var k=1+Math.floor(rnd()*8),items=[],sum=0;
      for(var i=0;i<k;i++){var c=Math.floor((rnd()-0.35)*2000000);var amt=c/100;if(rnd()<0.3)amt=amt+(rnd()-0.5)*1e-9;items.push({label:'x',amount:amt});sum+=toC(amt);}
      var tot=invTotalOf(items);if(toC(tot)!==sum||tot!==fromC(sum))bad++;
      var p={id:'prop'+n,sample:true,invoices:[{id:'v',no:'INV-1',items:JSON.parse(JSON.stringify(items)),total:0.5,payments:[]}],selections:[],payments:[],costs:[]};
      moneyStampProject(p,[]);var v=p.invoices[0];var ic=v.items.reduce(function(a,b){return a+b.amountC;},0);
      if(v.totalC!==sum||ic!==sum||toC(v.total)!==sum)bad++;}
    return {bad:bad};})()`);
  t('property: 10,000 random invoices, line cents always sum to the total (and to totalC)',PR.bad===0,JSON.stringify(PR));
  /* no rendered amount lacks two decimals: every money screen, every house, plus a house with awkward amounts */
  $2(`(function(){var p=JSON.parse(JSON.stringify(__demo[1]));p.id='mf1';p.street='Cents test';p.sample=true;p.selections.push({id:9001,room:'Kitchen',cat:'Cabinets',item:'awkward',status:'selected',approved:true,price:1849.5});p.payments=(p.payments||[]).concat([{id:'pmx',label:'dep',amount:1254.9199999999998,date:'2026-10-01'}]);p.invoices.push({id:'inv_mf',no:'INV-77',title:'t',items:[{label:'a',amount:10.125},{label:'b',amount:-400}],total:0,status:'sent',payments:[],t:Date.now()});state.projects.push(p);return true;})()`);
  const SCAN=J(`(function(){var bad=[],n=0;var re=/\\$[\\d,]+(?!\\.\\d\\d|[\\d,])/g;
    state.projects.forEach(function(p){var hold=state.activeId;state.activeId=p.id;
      var parts=[houseMoneyLine(p),billingCardHTML(p),budgetCardHTML(p),moneyTotHTML(p),moneyBillHTML(p),budgetTableHTML(p),ledgerDetailHTML(p),clientCostsHTML(p),paymentsListHTML(p)];
      (p.invoices||[]).forEach(function(v){parts.push(invDetailHTML(p,v,'builder'));parts.push(invDetailHTML(p,v,'client'));});
      (p.selections||[]).forEach(function(s){parts.push(selMoney(s.price));});
      parts.forEach(function(h){var txt=String(h||'').replace(/<[^>]*>/g,' ').replace(/&[a-z]+;/g,' ');var m=txt.match(re);n+=(txt.match(/\\$/g)||[]).length;if(m)bad.push(m.slice(0,2).join(' '));});
      state.activeId=hold;});
    return {bad:bad.slice(0,5),n:n};})()`);
  t('sim: no rendered amount anywhere lacks two decimals ('+SCAN.n+' amounts across every house and money screen)',SCAN.bad.length===0&&SCAN.n>150,JSON.stringify(SCAN));
  $2("state.projects=state.projects.filter(function(x){return x.id!=='mf1';});true");
  /* the amount box: what it understood, under the box, before Save; refuses; saves exactly */
  const BOX=J(`(function(){function hint(){var h=document.querySelector('.mf-hint[data-for=payAmount]');return h?{t:h.textContent,bad:h.classList.contains('bad')}:null;}
    var el=document.getElementById('payAmount'),out={};
    function type(v){el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));return hint();}
    out.k=type('2k');out.m=type('-500');out.c=type('12.345');out.ok=type('2,000');out.dollar=type('$2,000.50');out.blank=type('');return out;})()`);
  t('amount box: "2k" says Numbers only under the box; "-500" says no minus; "12.345" says two decimals',BOX.k&&BOX.k.bad&&BOX.k.t==='Numbers only'&&BOX.m.bad&&/minus/i.test(BOX.m.t)&&BOX.c.bad&&/decimal/i.test(BOX.c.t),JSON.stringify(BOX));
  t('amount box: "2,000" shows $2,000.00 under the box; "$2,000.50" shows $2,000.50; blank shows nothing',BOX.ok&&!BOX.ok.bad&&BOX.ok.t==='$2,000.00'&&BOX.dollar.t==='$2,000.50'&&BOX.blank&&BOX.blank.t==='',JSON.stringify(BOX));
  const npay0=J("(P().payments||[]).length");
  const TRY=(v)=>{$2(TOAST_ON);$2(`document.getElementById('payLabel').value='Deposit';document.getElementById('payAmount').value=${JSON.stringify(v)};addPayment();true`);return JSON.parse($2(TOAST_OFF));};
  const t2k=TRY('2k'),tm=TRY('-500'),tb=TRY('');
  t('"2k", "-500" and a blank payment are refused with a reason and nothing is saved',J("(P().payments||[]).length")===npay0&&t2k[0]==='Numbers only'&&/minus/i.test(tm[0])&&tb[0]==='Enter an amount',JSON.stringify([t2k,tm,tb]));
  $2(TOAST_ON);$2("document.getElementById('payLabel').value='Deposit';document.getElementById('payAmount').value='2,000';addPayment();true");const tok=JSON.parse($2(TOAST_OFF));
  const pay=J("(P().payments||[]).slice(-1)[0]");
  t('"2,000" saves $2,000 exactly, with its cents twin amountC 200000',J("(P().payments||[]).length")===npay0+1&&pay.amount===2000&&pay.amountC===200000&&tok.indexOf('Payment recorded')>=0,JSON.stringify(pay));
  await sleep(1500);await settle();
  const SV=J(`(function(){var c=(__F.srv.pdel&&__F.srv.pdel.colls)||{};var pm=c.pmts||{},inv=c.inv||{},sl=c.sel||{},sm=c.selm||{};
    var pk=Object.keys(pm).map(function(k){return pm[k].data;}).filter(function(d){return d.amount===2000;})[0]||null;
    var ik=Object.keys(inv).map(function(k){return inv[k].data;});var skeys=[];Object.keys(sl).forEach(function(k){Object.keys(sl[k].data).forEach(function(x){if(/C$/.test(x)&&/^(price|allowance|cost)C$/.test(x))skeys.push(x);});});
    var smk=[];Object.keys(sm).forEach(function(k){Object.keys(sm[k].data).forEach(function(x){if(/^(price|allowance|cost)C$/.test(x)&&smk.indexOf(x)<0)smk.push(x);});});
    return {pk:pk,invAllTwin:ik.length>0&&ik.every(function(d){return d.totalC===Math.round(d.total*100)&&(d.items||[]).every(function(i){return i.amountC===Math.round(i.amount*100);});}),ninv:ik.length,selTwins:skeys,selmTwins:smk};})()`);
  t('the server gets the payment with amount 2000 (old field kept) and amountC 200000',SV.pk&&SV.pk.amount===2000&&SV.pk.amountC===200000,JSON.stringify(SV.pk));
  t('every invoice on the server carries totalC and each line amountC beside the old fields',SV.invAllTwin&&SV.ninv>0,JSON.stringify([SV.ninv,SV.invAllTwin]));
  t('cents twins on a selection live on selm only: sel carries none, selm carries them',SV.selTwins.length===0&&SV.selmTwins.length>0,JSON.stringify([SV.selTwins,SV.selmTwins]));
  /* a credit is chosen, never typed */
  $2("openAddSel();document.getElementById('selItem').value='Credit test';document.getElementById('selPrice').value='-800';true");
  const nsel=J("P().selections.length");$2(TOAST_ON);$2("saveSel();true");const tneg=JSON.parse($2(TOAST_OFF));
  t('a typed minus on a selection price is refused: nothing saved, "pick credit" says so',J("P().selections.length")===nsel&&/Pick credit/.test(tneg[0]||''),JSON.stringify(tneg));
  $2("setSelPriceKind(true);document.getElementById('selPrice').value='800';saveSel();true");
  const csel=J("P().selections.find(function(s){return s.item==='Credit test';})");
  t('choosing Credit and typing 800 saves −$800 (priceC −80000)',csel&&csel.price===-800&&csel.priceC===-80000,JSON.stringify(csel));
  /* the invoice custom line */
  $2("invCompose();document.getElementById('invExLabel').value='Extra';document.getElementById('invExAmount').value='2k';true");
  const ninv=J("P().invoices.length");$2(TOAST_ON);$2("invSave(true);true");const tinv=JSON.parse($2(TOAST_OFF));
  t('an invoice custom line typed "2k" is refused and no invoice is made',J("P().invoices.length")===ninv&&tinv[0]==='Numbers only',JSON.stringify(tinv));
  $2("_invDraft=null;invMode='list';true");
  /* one-time conversion: rounds half up, lists every amount it changed, adds twins, and is quiet after */
  const CV=J(`(function(){var p=state.projects.find(function(x){return x.id==='pdel';});
    p.payments.push({id:'dirty1',label:'dirty pay',amount:10.125});
    p.selections.push({id:9992,room:'Kitchen',cat:'Cabinets',item:'dirty sel',status:'selected',price:1254.9199999999998});
    p.invoices.push({id:'dirtyinv',no:'INV-D',title:'d',status:'draft',items:[{label:'a',amount:0.1},{label:'b',amount:0.2},{label:'c',amount:5.555}],total:5.855,payments:[],t:Date.now()});
    var r1=moneyStampAll(),r2=moneyStampAll();
    var inv=p.invoices.find(function(v){return v.id==='dirtyinv';});
    return {r1:r1.map(function(r){return r.field+':'+r.from+'>'+r.to;}),n2:r2.length,payTwin:p.payments.find(function(x){return x.id==='dirty1';}),invTotal:[inv.total,inv.totalC],text:moneyConvText()};})()`);
  t('conversion rounds half up and lists every amount it changed (10.125 > 10.13, 5.555 > 5.56, the invoice total 5.855 > 5.86)',CV.r1.indexOf('amount:10.125>10.13')>=0&&CV.r1.indexOf('amount:5.555>5.56')>=0&&CV.r1.indexOf('total:5.855>5.86')>=0,JSON.stringify(CV.r1));
  t('conversion does not list float noise (1254.9199999999998 is already $1,254.92)',CV.r1.every(x=>x.indexOf('1254.92')<0),JSON.stringify(CV.r1));
  t('conversion is one-time: the second pass changes nothing; twins and totals are in whole cents',CV.n2===0&&CV.payTwin.amount===10.13&&CV.payTwin.amountC===1013&&CV.invTotal[0]===5.86&&CV.invTotal[1]===586,JSON.stringify([CV.n2,CV.payTwin,CV.invTotal]));
  t('the report text shows house, record, field and both values',/pdel|Robina/.test(CV.text)&&/10\.125 → 10\.13/.test(CV.text),CV.text.slice(0,200));
  $2("(function(){var p=state.projects.find(function(x){return x.id==='pdel';});p.payments=p.payments.filter(function(x){return x.id!=='dirty1';});p.selections=p.selections.filter(function(x){return x.id!==9992&&x.item!=='Credit test';});p.invoices=p.invoices.filter(function(v){return v.id!=='dirtyinv';});_moneyConv=[];return true;})()");
  /* gate: a REAL house is not converted until the flag is on; Preview changes nothing */
  const GT=J(`(function(){var p=state.projects.find(function(x){return x.id==='pdel';});var was=p.sample;p.sample=false;var am=appMode;appMode=function(){return 'real';};
    localStorage.removeItem('plumb.moneyConvReal');
    p.selections.push({id:9993,room:'K',cat:'C',item:'gate sel',status:'selected',price:12.345});
    var off=moneyStampAll().length,offTwin=('priceC' in p.selections.find(function(x){return x.id===9993;}));
    var pv=moneyConvPreview().length,afterPv=p.selections.find(function(x){return x.id===9993;}).price;
    localStorage.setItem('plumb.moneyConvReal','1');var on=moneyStampAll().length;var sel=p.selections.find(function(x){return x.id===9993;});
    var res={off:off,offTwin:offTwin,pv:pv,afterPv:afterPv,on:on,onPrice:sel.price,onTwin:sel.priceC};
    localStorage.removeItem('plumb.moneyConvReal');p.selections=p.selections.filter(function(x){return x.id!==9993;});appMode=am;p.sample=was;return res;})()`);
  t('gate: a real house is NOT converted while the flag is off (no change, no twin)',GT.off===0&&GT.offTwin===false,JSON.stringify(GT));
  t('gate: Preview lists what would change but saves nothing',GT.pv>=1&&GT.afterPv===12.345,JSON.stringify(GT));
  t('gate: with the flag on, the real house converts (12.345 > 12.35, twin 1235)',GT.on>=1&&GT.onPrice===12.35&&GT.onTwin===1235,JSON.stringify(GT));
  /* ════ 2.469.0 · M-2 credit switch, M-5 void payment, M-7 stamps, pmts subscription ════ */
  const M2=J(`(function(){var p=P();var o={};var A=function(id){return p.selections.find(function(x){return x.id===id;});};
    p.allowanceCredit=true;
    p.selections.push({id:9801,room:'K',cat:'L',item:'m2 approved',status:'selected',allowance:300,cost:260,price:-40,approved:true,signed:{name:'x',t:1}});
    p.selections.push({id:9802,room:'K',cat:'L',item:'m2 open',status:'selected',allowance:300,cost:260,price:-40,approved:false});
    creditSwitch();
    o.shown=document.getElementById('confirmScrim').classList.contains('show');o.body=document.getElementById('ocBody').textContent;
    o.before=[p.allowanceCredit,A(9801).price];
    ocCancel();
    o.cancel=[p.allowanceCredit,A(9801).price,A(9801).approved,A(9802).price];
    var old=JSON.parse(JSON.stringify(A(9801)));
    creditSwitch();ocConfirm();
    o.after=[p.allowanceCredit,A(9801).price,A(9801).approved,A(9801).signed,A(9802).price];
    o.notice=Notify.selReapprove(old,A(9801),p.id);
    p.selections=p.selections.filter(function(x){return x.id!==9801&&x.id!==9802;});p.allowanceCredit=true;return o;})()`);
  t('M-2: switching with an approved item asks first and lists it; nothing has changed yet',M2.shown&&/1 approved item changes/.test(M2.body)&&/m2 approved/.test(M2.body)&&M2.before[0]===true&&M2.before[1]===-40,JSON.stringify(M2));
  t('M-2: Cancel changes nothing at all (switch, approved price, approval, open item)',M2.cancel[0]===true&&M2.cancel[1]===-40&&M2.cancel[2]===true&&M2.cancel[3]===-40,JSON.stringify(M2.cancel));
  t('M-2: confirming moves the approved item to $0, back for a new OK; the open item reprices too',M2.after[0]===false&&M2.after[1]===0&&M2.after[2]===false&&M2.after[3]===null&&M2.after[4]===0,JSON.stringify(M2.after));
  t('M-2: the homeowner notice covers a credit that goes away',M2.notice&&M2.notice.title==='Needs your OK again'&&/\$40\.00 credit is now \$0\.00/.test(M2.notice.body),JSON.stringify(M2.notice));
  const M5=J(`(function(){var p=P();var o={};p.payments=p.payments||[];
    Data.addPayment({id:'vp1',label:'Void me',amount:250.5,date:'2026-10-02'});var before=sitePaidTotal(p);
    var h0=paymentsListHTML(p);o.btn=h0.indexOf("voidPayment('vp1')")>=0&&h0.indexOf('removePayment')<0&&h0.indexOf('Void payment')>=0;
    voidPayment('vp1');document.getElementById('promptInput').value='';confirmPrompt();o.emptyRefused=!p.payments.find(function(x){return x.id==='vp1';}).voidedAt;
    document.getElementById('promptInput').value='Wrong job';confirmPrompt();
    var x=p.payments.find(function(y){return y.id==='vp1';});o.v=[x.voidedAt>0,x.voidReason];
    var h=paymentsListHTML(p);o.html=[h.indexOf('pay-void')>=0,h.indexOf('Voided: Wrong job')>=0,h.indexOf("voidPayment('vp1')")<0];
    o.paid=[before,sitePaidTotal(p)];o.stays=!!p.payments.find(function(y){return y.id==='vp1';});o.noRemove=[typeof removePayment,typeof invDelPayment,typeof Data.removePayment];
    p.invoices.push({id:'vinv',no:'V-1',title:'v',status:'paid',approvedAt:1,items:[{label:'a',amount:100}],total:100,payments:[{amount:100,date:'2026-10-03'}],t:Date.now()});
    var inv=p.invoices.find(function(v){return v.id==='vinv';});o.inv0=[invPaidAmt(inv),invBalance(inv)];o.invBtn=invDetailHTML(p,inv,'builder').indexOf('invVoidPayment')>=0;
    invVoidPayment(p.id,'vinv',0);document.getElementById('promptInput').value='Bounced';confirmPrompt();
    o.inv1=[invPaidAmt(inv),invBalance(inv),inv.status,inv.payments.length,inv.payments[0].voidReason];
    var d=invDetailHTML(p,inv,'builder');o.invHtml=[d.indexOf('Voided: Bounced')>=0,d.indexOf('td-lt')>=0,d.indexOf('invVoidPayment')<0];
    p.invoices=p.invoices.filter(function(v){return v.id!=='vinv';});p.payments=p.payments.filter(function(y){return y.id!=='vp1';});return o;})()`);
  t('M-5: the loose payment row has "Void payment", not the trash icon',M5.btn,JSON.stringify(M5));
  t('M-5: a blank reason is refused; a voided payment stays, crossed out, with its reason, and no longer counts',M5.emptyRefused&&M5.v[0]&&M5.v[1]==='Wrong job'&&M5.html.every(Boolean)&&M5.stays&&Math.abs(M5.paid[0]-M5.paid[1]-250.5)<0.005,JSON.stringify(M5));
  t('M-5: remove functions are gone (payments are add-only in the app)',M5.noRemove.every(x=>x==='undefined'),JSON.stringify(M5.noRemove));
  t('M-5: on an invoice the same Void payment: struck through, reason shown, balance returns, a paid invoice reopens',M5.invBtn&&M5.inv0[0]===100&&M5.inv1[0]===0&&M5.inv1[1]===100&&M5.inv1[2]==='approved'&&M5.inv1[3]===1&&M5.inv1[4]==='Bounced'&&M5.invHtml.every(Boolean),JSON.stringify(M5));
  await sleep(1500);await settle();
  const ST=J(`(function(){var c=(__F.srv.pdel&&__F.srv.pdel.colls)||{};var o={};['pmts','inv','selm'].forEach(function(sub){var ds=Object.keys(c[sub]||{}).map(function(k){return c[sub][k];});o[sub]=[ds.length,ds.filter(function(d){return !(d.byUid===Sync.uid&&!!Sync.uid&&typeof d.tappedAt==='number'&&d.appV===String(PLUMB_VERSION).split(' ')[0]&&typeof d.updatedAt==='number');}).length];});
    o.sel=Object.keys(c.sel||{}).some(function(k){return 'byUid' in c.sel[k]||'appV' in c.sel[k];});return o;})()`);
  t('M-7: every pmts, inv and selm doc carries byUid, tappedAt and appV; updatedAt is still a number',ST.pmts[0]>0&&ST.inv[0]>0&&ST.selm[0]>0&&ST.pmts[1]===0&&ST.inv[1]===0&&ST.selm[1]===0&&!ST.sel,JSON.stringify(ST));
  const SB=J(`(function(){var og=canGate;var o={};try{canGate=function(){return false;};o.blind=syncCollsFor('builder').map(function(c){return c.sub;});
      canGate=function(k){return k==='moneyJob';};o.job=syncCollsFor('builder').map(function(c){return c.sub;});}finally{canGate=og;}return o;})()`);
  t('pmts: a builder with no money access does not subscribe to pmts, selm, costs or inv; one with Job money still reads pmts',SB.blind.indexOf('pmts')<0&&SB.blind.indexOf('selm')<0&&SB.blind.indexOf('costs')<0&&SB.job.indexOf('pmts')>=0,JSON.stringify(SB));
  t('2.484.0: a builder with no money access does not subscribe to mail (rules: moneyOk); one with Job money still does',SB.blind.indexOf('mail')<0&&SB.job.indexOf('mail')>=0,JSON.stringify(SB));
  t('2.485.0: the credit switch says No allowance items to change when nothing changes; the list path is kept',SRC.indexOf("toast(!hit.length?'No allowance items to change':")>=0&&SRC.indexOf("openConfirm({title:'Change allowance credits?'")>=0);
  const TM=J(`(function(){var ss=state.session,sp=state.projects,o={};function run(sess,mi){state.session=sess;state.projects=[{id:'tm1',members:{uT:'builder',uO:'builder'},memberUids:['uT','uO'],memberInfo:mi}];
      return {colls:syncCollsFor('builder').map(function(c){return c.sub;}),job:canGate('moneyJob'),co:canGate('moneyCo'),blind:moneyBlindBuilder(),selHid:moneyHidden('selm'),invHid:moneyHidden('inv'),owner:isOrgOwner(),field:canGate('field')};}
    try{o.team=run({role:'builder',name:'Alex',rpRole:'pm',auth:{uid:'uT'}},{uO:{rpRole:'owner'},uT:{rpRole:'pm'}});
      o.gated=run({role:'builder',name:'Alex',rpRole:'pm',auth:{uid:'uT'}},{uO:{rpRole:'owner'},uT:{rpRole:'pm',gates:{moneyJob:1,moneyCo:true}}});
      o.own=run({role:'builder',name:'Olly',rpRole:'owner',auth:{uid:'uO'}},{uO:{rpRole:'owner'},uT:{rpRole:'pm'}});
      o.ownFlag=run({role:'builder',name:'Olly',rpRole:'',auth:{uid:'uO'}},{uO:{owner:true},uT:{rpRole:'pm'}});
    }finally{state.session=ss;state.projects=sp;}return o;})()`);
  const TMC=['costs','selm','pmts','mail','inv'];
  t('2.486.0: a builder with empty hatRole, rpRole pm and no gates gets no money listeners and no money UI',TMC.every(function(c){return TM.team.colls.indexOf(c)<0;})&&!TM.team.job&&!TM.team.co&&TM.team.blind&&TM.team.selHid&&TM.team.invHid&&!TM.team.owner&&TM.team.field,JSON.stringify(TM.team));
  t('2.486.0: a builder gated on the house entry gets money',TMC.every(function(c){return TM.gated.colls.indexOf(c)>=0;})&&TM.gated.job&&TM.gated.co&&!TM.gated.blind,JSON.stringify(TM.gated));
  t('2.486.0: the owner (rpRole owner or owner flag) is unchanged',[TM.own,TM.ownFlag].every(function(x){return x.owner&&x.job&&x.co&&!x.blind&&TMC.every(function(c){return x.colls.indexOf(c)>=0;});}),JSON.stringify([TM.own,TM.ownFlag]));
  const OR=J(`(function(){var ss=state.session,o={};try{
      var base=JSON.parse(JSON.stringify(__demo.find(function(p){return (p.invoices||[]).length&&p.selections.some(selHasMoney);})));delete base.sample;
      var orph={id:'or1',selections:[],payments:[],costs:[],members:{},memberInfo:{},invoices:[
        {id:'i1',no:'INV-001',status:'sent',total:4200,items:[{selId:3,label:'A',amount:2000},{selId:4,label:'B',amount:2200}],payments:[{amount:4200,date:'2026-09-01'}]},
        {id:'i2',no:'INV-002',status:'sent',total:3500,items:[{selId:5,label:'C',amount:1500},{selId:7,label:'D',amount:2000}],payments:[{amount:950,date:'2026-09-10'}]}]};
      function look(p,sess){state.session=sess;var b=billingSummary(p);var cl=clientCostsHTML(p);
        return {orphan:b.orphan,unbilled:b.unbilled,out:b.out,contract:b.contract,line:houseMoneyLine(p),
          clNote:cl.ledger.indexOf(ORPHAN_INV_NOTE)>=0,clCredit:/Your credit|credit not yet invoiced/.test(cl.ledger)||/ credit$/.test(cl.line),clLine:cl.line};}
      o.b=look(orph,{role:'builder',name:'You',auth:{uid:'uB'}});
      o.h=look(orph,{role:'client',site:'or1',auth:{uid:'uH'}});
      o.hl=(state.session={role:'client',site:'or1',auth:{uid:'uH'}},clientLedger(orph).out);
      state.session={role:'builder',name:'You',auth:{uid:'uB'}};
      var nb=billingSummary(base);o.norm={orphan:nb.orphan,contract:nb.contract,net:nb.net,out:nb.out,un:nb.unbilled,want:nb.net-(nb.billed-nb.coBilled)};
      var cr=JSON.parse(JSON.stringify(base));cr.id='cr1';cr.selections.push({id:999,room:'Den',cat:'Flooring',item:'Credit',status:'selected',approved:true,price:-5000});
      var cb=billingSummary(cr);o.cred={orphan:cb.orphan,un:cb.unbilled,want:cb.net-(cb.billed-cb.coBilled),contract:cb.contract,net:cb.net};
    }finally{state.session=ss;}return o;})()`);
  t('2.487.0: builder, orphan invoices: no credit, the note, Paid $5,150.00 of $7,700.00 · owed $2,550.00',OR.b.orphan&&OR.b.unbilled===0&&Math.abs(OR.b.out-2550)<0.01&&OR.b.line.replace(/\u00a0/g,' ')==='Paid $5,150.00 of $7,700.00 · owed $2,550.00',JSON.stringify(OR.b));
  t('2.487.0: homeowner, orphan invoices: no credit, the note, owes $2,550.00',OR.h.orphan&&OR.h.clNote&&!OR.h.clCredit&&Math.abs(OR.h.out-2550)<0.01&&Math.abs(OR.hl-2550)<0.01,JSON.stringify([OR.h,OR.hl]));
  t('2.487.0: a genuine credit is unchanged',!OR.cred.orphan&&OR.cred.un<-0.005&&Math.abs(OR.cred.un-OR.cred.want)<0.01&&OR.cred.contract===OR.cred.net,JSON.stringify(OR.cred));
  t('2.487.0: a normal house is unchanged',!OR.norm.orphan&&OR.norm.contract===OR.norm.net&&Math.abs(OR.norm.un-OR.norm.want)<0.01,JSON.stringify(OR.norm));
  t('2.484.0: both Record a payment sheets have a Cancel',(SRC.match(/pay-cancel/g)||[]).length>=2);
  /* ── M-15 (2.470.0): PaperTrail switch + "Update to continue" ── */
  const PT0=J(`(function(){return {on:PaperTrail.on,blocked:PaperTrail.blocked(),gate:moneyUpdateGate(),scrim:document.getElementById('confirmScrim').classList.contains('show')};})()`);
  t('M-15: the switch is off after a normal boot (the F-2 server has no settings), nothing blocked, no dialog',PT0.on===false&&PT0.blocked===false&&PT0.gate===false&&PT0.scrim===false,JSON.stringify(PT0));
  const PT00=J(`(function(){PaperTrail.on=false;PaperTrail.minV=9999;var b=PaperTrail.blocked(),g=moneyUpdateGate();PaperTrail.minV=0;return [b,g];})()`);
  t('M-15: a high minimum does nothing while the switch is off',PT00[0]===false&&PT00[1]===false,JSON.stringify(PT00));
  const STUB=(en,min,fail)=>`window.__sdb=Sync.db;Sync.db={collection:function(c){return{doc:function(d){return{get:function(){if(${fail?'true':'false'})return Promise.reject(new Error('permission-denied'));var dat=d==='paperTrail'?{enabled:${en}}:{minAppV:${min}};return Promise.resolve({exists:true,data:function(){return dat;}});}};}};}};PaperTrail.load(true);true`;
  const RD=()=>J(`(function(){Sync.db=window.__sdb;return {on:PaperTrail.on,min:PaperTrail.minV,mine:PaperTrail.mine(),blocked:PaperTrail.blocked()};})()`);
  const VN=(function(m){return +m[1]*1000+ +m[2];})(/^(\d+)\.(\d+)/.exec(String($('PLUMB_VERSION'))));
  $2(STUB('true',VN+1,false));await sleep(80);const PT1=RD();
  t('M-15: switch on with a higher minimum: this phone is blocked',PT1.on&&PT1.min===VN+1&&PT1.mine===VN&&PT1.blocked,JSON.stringify(PT1));
  $2(STUB('true',VN,false));await sleep(80);const PT2=RD();
  t('M-15: a phone at the minimum is not blocked',PT2.on&&!PT2.blocked,JSON.stringify(PT2));
  $2(STUB('false',9999,false));await sleep(80);const PT3=RD();
  t('M-15: switch off ignores the minimum',!PT3.on&&PT3.min===0&&!PT3.blocked,JSON.stringify(PT3));
  $2(STUB('true',9999,true));await sleep(80);const PT4=RD();
  t('M-15: a refused read (rules not published) is off, silently',!PT4.on&&!PT4.blocked,JSON.stringify(PT4));
  /* blocked: each money action shows Update to continue and changes nothing */
  const BL=J(`(function(){var p=P();var o={};PaperTrail.on=true;PaperTrail.minV=9999;
    var n0=(p.payments||[]).length,inv0=(p.invoices||[]).length,cr0=houseCreditsAllowances(p);
    document.getElementById('payLabel').value='Deposit';document.getElementById('payAmount').value='2,000';addPayment();
    o.pay=[(p.payments||[]).length===n0,document.getElementById('confirmScrim').classList.contains('show'),document.getElementById('ocTitle').textContent];
    ocCancel();creditSwitch();o.credit=[houseCreditsAllowances(p)===cr0,document.getElementById('confirmScrim').classList.contains('show')];ocCancel();
    voidPayment('nope');o.voidp=document.getElementById('confirmScrim').classList.contains('show');ocCancel();
    o.src=['invSave','invAddPayment','invVoidPayment','invVoid','invApprove','creditSwitch','addPayment','voidPayment','clientSignoff'].map(function(f){return [f,String(window[f]||eval(f)).indexOf('moneyUpdateGate()')>=0];});
    o.draft=(function(){var s=String(invSave);return s.indexOf('!asDraft&&moneyUpdateGate()')>=0;})();
    PaperTrail.on=false;PaperTrail.minV=0;ocCancel();return o;})()`);
  t('M-15: blocked, add payment shows "Update to continue" and adds nothing',BL.pay[0]&&BL.pay[1]&&BL.pay[2]==='Update to continue',JSON.stringify(BL.pay));
  t('M-15: blocked, the credit switch and void payment also stop at the dialog',BL.credit[0]&&BL.credit[1]&&BL.voidp,JSON.stringify(BL));
  t('M-15: every money action (send, record, void, approve, sign, credit switch) starts with the gate; saving a draft does not',BL.src.every(x=>x[1])&&BL.draft,JSON.stringify(BL.src.filter(x=>!x[1])));
  /* ── 4a (2.471.0): change orders, builder side. A stub Firestore that enforces Rules A1's shapes. ── */
  /* 2.538.0: let any background push still queued from the earlier sheet and invoice checks (650 ms timer) finish before the stub Firestore is installed, so a late push of another house cannot land in this section's write log */
  await sleep(1500);
  const COSETUP=`(function(){
    var X=window.__co={saved:{db:Sync.db,on:Sync.on,mode:Sync.mode,uid:Sync.uid,dev:Sync.deviceId,sess:state.session,canGate:canGate,fb:window.firebase,pton:PaperTrail.on,ptmin:PaperTrail.minV,line:null}};
    var store={},subs=[],batchN=0,reads=[],writes=[],staleNums=0,DEL='__DEL__',TS='__TS__';X.store=store;X.writes=writes;X.reads=reads;X.subs=subs;
    function keys(o){return Object.keys(o||{});}
    function only(o,a){return keys(o).every(function(k){return a.indexOf(k)>=0;});}
    function denied(m){var e=new Error('denied: '+m);e.code='permission-denied';return e;}
    var OUT=['data','updatedAt','updatedBy','byUid','at','tappedAt','appV'],CONT=['title','note','amountC','kind','photoId','days','lineId'];
    var DRAFT=['id','title','note','amountC','kind','photoId','days','lineId','status','t'],SEND=DRAFT.concat(['no','rev','sentAt','sentBy','sentName','sentRole']);
    function merge(a,b){var o=JSON.parse(JSON.stringify(a||{}));keys(b).forEach(function(k){if(b[k]===DEL)delete o[k];else o[k]=b[k];});return o;}
    function check(path,v,merged,old,batchPaths){
      var seg=path.split('/');var coll=seg[2];
      if(coll==='coDays'){var cs=store[seg[0]+'/'+seg[1]+'/co/'+seg[3]];var cd=cs&&cs.data;   /* 2.501.0: mirrors firestore.rules coDaysWriteOk */
        if(X.role!=='builder'||!only(v,['no','days','byUid','at','appV','tappedAt'])||v.byUid!==Sync.uid||v.at!==TS||!v.appV||!cd||cd.status!=='approved'||cd.no!==v.no||cd.days!==v.days||!(Number.isInteger(v.days)&&v.days!==0&&Math.abs(v.days)<=365))throw denied('coDays');return;}
      if(coll==='consent'){if(old||!only(v,['byUid','at','agreed','textV','appV','tappedAt'])||v.agreed!==true||v.byUid!==Sync.uid||v.at!==TS||seg[3]!==Sync.uid||!v.textV)throw denied('consent');return;}
      if(coll==='co'&&X.role==='client'){var on=merged.data||{},oo=old?old.data:null;
        if(!oo||oo.status!=='sent'||!only(merged,OUT)||merged.byUid!==Sync.uid||merged.at!==TS||!merged.appV)throw denied('client co');
        var cc=keys(on).concat(keys(oo)).filter(function(k,i,a){return a.indexOf(k)===i&&JSON.stringify(on[k])!==JSON.stringify(oo[k]);});
        if(!cc.every(function(k){return ['status','decidedAt','decidedBy','decidedRev','decidedName','decidedRole','declineNote','sentence'].indexOf(k)>=0;}))throw denied('client keys');
        if(['approved','declined'].indexOf(on.status)<0||on.decidedRev!==oo.rev||on.decidedBy!==Sync.uid||on.decidedAt!==TS||on.decidedRole!=='client'||!on.decidedName)throw denied('client decision');
        if(on.status==='approved'&&(!on.sentence||oo.verifiedRev!==oo.rev||oo.verifiedTotal!==oo.amountC))throw denied('client approve');
        if(!store[seg[0]+'/'+seg[1]+'/consent/'+Sync.uid])throw denied('no consent');return;}
      if(coll==='flags'){if(old)throw denied('flags are create-only');if(['builder','client'].indexOf(X.role)<0||!only(v,['kind','targetType','targetId','note','ref','byUid','at','appV','tappedAt'])||v.byUid!==Sync.uid||v.at!==TS||!v.appV
          ||['flag','resolve'].indexOf(v.kind)<0||['inv','co','sel','pmt'].indexOf(v.targetType)<0||!v.targetId||typeof v.note!=='string'||!v.note||v.note.length>500||(v.kind==='resolve'&&!v.ref))throw denied('flag shape');return;}
      if(coll==='inv'){if(X.role!=='builder'||!only(v,['data','updatedAt','updatedBy','updatedByUid','byUid','tappedAt','appV','at'])||v.byUid!==Sync.uid||v.at!==TS)throw denied('inv');
        var iv=v.data||{},io=old?old.data:null;var im=/^INV-([0-9]+)$/.exec(iv.no||'');
        if(iv.status==='sent'&&(!io||io.status==='draft')&&X.invClaims&&(!im||batchPaths.indexOf('sites/'+seg[1]+'/numbers/inv-'+(+im[1]))<0))throw denied('inv sent without its claim');return;}
      if(coll==='numbers'){if(old)throw denied('number already claimed');if(!only(v,['kind','no','byUid','at','appV','tappedAt'])||['co','inv'].indexOf(v.kind)<0||!(v.no>0)||seg[3]!==v.kind+'-'+v.no||v.byUid!==Sync.uid||v.at!==TS)throw denied('number shape');return;}
      if(coll!=='co')throw denied('collection '+coll);
      if(!only(merged,OUT)||merged.byUid!==Sync.uid||merged.at!==TS||typeof merged.appV!=='string'||!merged.appV)throw denied('outer');
      var n=merged.data||{},o=old?old.data:null;
      if(typeof n.amountC!=='number'||n.amountC%1!==0||!n.title||!((n.kind==='change'&&n.amountC>0)||(n.kind==='credit'&&n.amountC<0))||'amount' in n)throw denied('body');
      if(n.status==='sent'&&(!o||o.status==='draft')){ // send
        if(!only(n,SEND)||n.rev!==1||!(n.no>0)||n.sentBy!==Sync.uid||n.sentAt!==TS||n.sentRole!=='builder'||!n.sentName||batchPaths.indexOf('sites/'+seg[1]+'/numbers/co-'+n.no)<0)throw denied('send');return;}
      if(!o){if(n.status!=='draft'||!only(n,DRAFT))throw denied('create');return;}
      if(o.status==='draft'&&n.status==='draft'){if(!only(n,DRAFT))throw denied('draft');return;}
      if(o.status==='sent'&&n.status==='sent'){var ch=keys(n).concat(keys(o)).filter(function(k,i,a){return a.indexOf(k)===i&&JSON.stringify(n[k])!==JSON.stringify(o[k]);});
        if(!ch.every(function(k){return CONT.concat(['rev']).indexOf(k)>=0;}))throw denied('sent keys');
        var content=ch.some(function(k){return CONT.indexOf(k)>=0;});if(content&&n.rev!==o.rev+1)throw denied('rev not bumped');if((merged.data.verifiedRev!==(o.verifiedRev))||(merged.data.verifiedTotal!==o.verifiedTotal))throw denied('verified changed');return;}
      if(o.status==='sent'&&n.status==='approved'){var pc=keys(n).concat(keys(o)).filter(function(k,i,a){return a.indexOf(k)===i&&JSON.stringify(n[k])!==JSON.stringify(o[k]);});
        if(!pc.every(function(k){return ['status','approvedVia','paperPhotoId','decidedBy','decidedAt','decidedRev','sentence'].indexOf(k)>=0;})||n.approvedVia!=='paper'||typeof n.paperPhotoId!=='string'||!n.paperPhotoId||n.decidedBy!==Sync.uid||n.decidedAt!==TS||n.decidedRev!==o.rev)throw denied('paper');return;}
      if(o.status==='sent'&&n.status==='withdrawn'){if(n.withdrawnBy!==Sync.uid||n.withdrawnAt!==TS)throw denied('withdraw');return;}
      throw denied('transition '+o.status+'>'+n.status);}
    function apply(ops){var batchPaths=ops.filter(function(o){return o.k!=='del';}).map(function(o){return o.p;});var next={};keys(store).forEach(function(k){next[k]=store[k];});
      ops.forEach(function(o){var old=next[o.p]||null;
        if(o.k==='del'){var oo=old&&old.data;if(!old)return;if(o.p.indexOf('/coDays/')>=0&&X.role!=='builder')throw denied('coDays delete');if(oo&&oo.sentAt)throw denied('delete a sent co');delete next[o.p];return;}
        var merged=o.merge&&old?Object.assign({},old,merge(old,o.v),{data:merge(old.data,o.v.data)}):JSON.parse(JSON.stringify(o.v));
        if(o.merge&&old){merged=merge(old,o.v);merged.data=merge(old.data,o.v.data);}
        check(o.p,o.v,merged,old,batchPaths);next[o.p]=merged;});
      keys(store).forEach(function(k){delete store[k];});keys(next).forEach(function(k){store[k]=next[k];});ops.forEach(function(o){(o.p.indexOf('/coDays/')>=0?(X.cdWrites=X.cdWrites||[]):writes).push(o.k+' '+o.p+(o.b?' b'+o.b:''));});fire();}
    function fire(){subs.forEach(function(s){s.cb(snap(s.p));});}
    function snap(path){var d=keys(store).filter(function(k){return k.indexOf(path+'/')===0&&k.split('/').length===path.split('/').length+1;}).map(function(k){return {id:k.split('/').pop(),data:function(){return JSON.parse(JSON.stringify(store[k]));}};});return {docs:d};}
    function docRef(p,b){return {path:p,id:p.split('/').pop(),set:function(v,o){var op={k:'set',p:p,v:v,merge:!!(o&&o.merge)};if(b){b.ops.push(op);return;}try{apply([op]);return Promise.resolve();}catch(e){return Promise.reject(e);}},delete:function(){try{apply([{k:'del',p:p}]);return Promise.resolve();}catch(e){return Promise.reject(e);}},get:function(){reads.push(p);var v=store[p];return Promise.resolve({exists:!!v,data:function(){return v;}});},collection:function(c){return colRef(p+'/'+c);}};}
    function colRef(p){return {path:p,where:function(f,op,vals){var self=colRef(p);self.filter=[f,op,vals];self.onSnapshot=function(cb,eb){subs.push({p:p,cb:function(sn){cb({docs:sn.docs.filter(function(d){var st=(d.data().data||{}).status;return vals.indexOf(st)>=0;})});},eb:eb,filter:[f,op,vals]});var me=subs[subs.length-1];setTimeout(function(){me.cb(snap(p));},0);return function(){};};return self;},doc:function(id){return docRef(p+'/'+id);},get:function(){reads.push(p);if(staleNums>0&&/numbers$/.test(p)){staleNums--;return Promise.resolve({docs:[]});}return Promise.resolve(snap(p));},onSnapshot:function(cb,eb){subs.push({p:p,cb:cb,eb:eb});setTimeout(function(){cb(snap(p));},0);return function(){};}};}
    X.stale=function(n){staleNums=n;};X.fire=fire;X.role='builder';X.calls=[];X.saved.fn=window.fnCall;window.fnCall=function(n,d){X.calls.push([n,d]);return Promise.resolve({});};
    Sync.db={collection:function(c){return {doc:function(id){var r=docRef(c+'/'+id);r.collection=function(cc){return colRef(c+'/'+id+'/'+cc);};return r;}};},batch:function(){var b={ops:[],id:++batchN};return {set:function(r,v,o){var op={k:'set',p:r.path,v:v,merge:!!(o&&o.merge),b:b.id};b.ops.push(op);},commit:function(){try{apply(b.ops);return Promise.resolve();}catch(e){return Promise.reject(e);}}};}};
    Sync.on=true;Sync.mode='live';Sync.uid='uB';Sync.deviceId='devB';
    state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};canGate=function(){return true;};
    window.firebase={firestore:{FieldValue:{serverTimestamp:function(){return TS;},delete:function(){return DEL;}}}};
    var p=P();p.members=Object.assign({},p.members,{uB:'builder'});p.memberInfo={uB:{name:'Dean Walsh'}};X.pid=String(p.id);X.pre='sites/'+X.pid+'/';
    return true;})()`;
  const COEND=`(function(){var X=window.__co;Sync.db=X.saved.db;Sync.on=X.saved.on;Sync.mode=X.saved.mode;Sync.uid=X.saved.uid;Sync.deviceId=X.saved.dev;state.session=X.saved.sess;canGate=X.saved.canGate;window.firebase=X.saved.fb;window.fnCall=X.saved.fn;PaperTrail.on=X.saved.pton;PaperTrail.minV=X.saved.ptmin;CO._rows={};CO._unsub={};CO._err={};CO._edit=null;CO._view=null;COH._rows={};COH._unsub={};COH._err={};COH._cons={};COH._open=null;COH._opened={};return true;})()`;
  const COFILL=(title,kind,amt,note,days)=>`CO.newForm();document.getElementById('coTitle').value=${JSON.stringify(title)};CO.setKind('${kind}');document.getElementById('coAmt').value=${JSON.stringify(amt)};document.getElementById('coNote').value=${JSON.stringify(note||'')};document.getElementById('coDays').value=${JSON.stringify(days||'')};true`;
  $2(COSETUP);
  /* 2.539.0: the change orders below run on the active house. Once the stub makes this phone a live builder, the first save stamps the
     whole-cent twins on that house's old invoice payments (moneyStampAll) and the normal 650 ms push sends them: an invoice write that has
     nothing to do with change orders, and whether it landed before the check below was timing luck. Stamp and send that backlog to the stub
     once, then start the write and read logs empty, so the checks below see only what the change order code writes. */
  await $2("(moneyStampAll(),Promise.resolve(Sync._pushOne(P()))).catch(function(){})");await sleep(30);
  $2("clearTimeout(syncTimer);clearTimeout(_stuckTimer);_stuckN=0;_syncAgain=false;try{_syncDirty.clear();}catch(e){}__co.writes.length=0;__co.reads.length=0;true");
  $2("PaperTrail.on=false;CO._edit=null;true");
  const CO0=J(`(function(){var X=window.__co;var o={allowed:CO.allowed()};CO.open();o.subs=X.subs.length;o.writes=X.writes.length;o.reads=X.reads.length;
    var ch=null;var oc=window.openChoice;window.openChoice=function(x){ch=x.items.map(function(i){return i.label;});};moneyMore();window.openChoice=oc;o.menu=ch.indexOf('Change orders')>=0;return o;})()`);
  t('4a: switch off: no Change orders entry, no listener, no read, no write',!CO0.allowed&&CO0.subs===0&&CO0.writes===0&&CO0.reads===0&&!CO0.menu,JSON.stringify(CO0));
  $2("PaperTrail.on=true;true");
  const CO1=J(`(function(){var ch=null;var oc=window.openChoice;window.openChoice=function(x){ch=x.items.map(function(i){return i.label;});};moneyMore();window.openChoice=oc;return {menu:ch.indexOf('Change orders')>=0,allowed:CO.allowed()};})()`);
  t('4a: switch on, builder with money access: the Change orders entry appears under Money',CO1.menu&&CO1.allowed,JSON.stringify(CO1));
  $2("canGate=function(){return false;};true");const CO1b=J("CO.allowed()");$2("canGate=function(){return true;};true");
  t('4a: a builder without money access gets no entry point',CO1b===false);
  $2("closeInfo();CO.open();true");await sleep(30);
  const COV=J(`(function(){var sc=document.getElementById('infoScrim');var r=document.getElementById('coRoot');var b=r?[].slice.call(r.querySelectorAll('button')).some(function(x){return x.textContent.trim()==='New change order';}):false;return {shown:!!(sc&&sc.classList.contains('show')),root:!!r,newBtn:b};})()`);
  t('2.503.0: with the info sheet closed, CO.open() shows the Change orders list with a New change order button',COV.shown&&COV.root&&COV.newBtn,JSON.stringify(COV));
  t('4a: opening the list listens to sites/<id>/co only (plus the days-only coDays, 2.501.0)',J("__co.subs.filter(function(s){return !/\\/coDays$/.test(s.p);}).length")===1&&J("__co.subs[0].p")===J("__co.pre+'co'")&&J("__co.subs.every(function(s){return s.p===__co.pre+'co'||s.p===__co.pre+'coDays';})"),J("__co.subs.map(function(s){return s.p;})"));
  /* Sign and send a change: one batch holds the co and its number claim */
  $2(TOAST_ON);$2(COFILL('Add a window in the study','change','1,850','South wall','3'));await $2("CO.save(true)");await sleep(30);let ts1=JSON.parse($2(TOAST_OFF));
  const S1=J(`(function(){var X=window.__co;var c=X.store[X.pre+'co']; var ids=Object.keys(X.store).filter(function(k){return /\\/co\\/co_/.test(k);});var d=ids.length?X.store[ids[0]]:null;return {n:ids.length,d:d,num:X.store[X.pre+'numbers/co-1'],w:X.writes.slice()};})()`);
  t('4a: Sign and send writes the co as sent, rev 1, whole cents, number 1, signer copied, stamped',S1.n===1&&S1.d.data.status==='sent'&&S1.d.data.rev===1&&S1.d.data.no===1&&S1.d.data.amountC===185000&&S1.d.data.kind==='change'&&S1.d.data.sentBy==='uB'&&S1.d.data.sentName==='Dean Walsh'&&S1.d.data.sentRole==='builder'&&S1.d.data.sentAt==='__TS__'&&S1.d.data.days===3&&S1.d.data.note==='South wall'&&!('amount' in S1.d.data)&&S1.d.byUid==='uB'&&S1.d.at==='__TS__'&&/^2\.\d+\.\d+$/.test(S1.d.appV),JSON.stringify(S1.d));
  t('4a: the number claim is created in the same batch as the change order (M-6)',S1.num&&S1.num.kind==='co'&&S1.num.no===1&&S1.w.length===2&&S1.w[0].split(' ').pop()===S1.w[1].split(' ').pop()&&/b\d+$/.test(S1.w[0]),JSON.stringify(S1.w));
  t('4a: the toast says CO-001 sent',ts1.indexOf('CO-001 sent')>=0,JSON.stringify(ts1));
  /* a credit is stored negative; the sentence reads right */
  $2(COFILL('Drop the pantry door','credit','400'));await $2("CO.save(true)");await sleep(30);
  const S2=J(`(function(){var X=window.__co;var d=X.store[X.pre+'co/'+Object.keys(X.store).filter(function(k){return /\\/co\\/co_/.test(k);}).map(function(k){return k.split('/').pop();}).filter(function(i){return X.store[X.pre+'co/'+i].data.no===2;})[0]];return d&&d.data;})()`);
  t('4a: a credit is stored negative (amountC -40000, kind credit) and gets number 2',S2&&S2.amountC===-40000&&S2.kind==='credit'&&S2.no===2,JSON.stringify(S2));
  t('4a: the sentence above the button matches the server wording',J("CO.sentence('change',210000)")==='This adds $2,100.00 to your contract.'&&J("CO.sentence('credit',-40000)")==='This credits $400.00.');
  /* two phones: this phone's list is stale, the number is already claimed elsewhere: the retry takes the next one */
  $2(`(function(){var X=__co;X.store[X.pre+'numbers/co-3']={kind:'co',no:3,byUid:'uP',at:'__TS__',appV:'2.471.0'};CO._rows[X.pid]=CO._rows[X.pid].filter(function(r){return r.no!==3;});X.stale(1);return true;})()`);
  $2(COFILL('Third','change','10'));await $2("CO.save(true)");await sleep(30);
  t('4a: a number claimed by another phone is refused and the retry gets the next number (4), never a duplicate',J(`(function(){var X=__co;return !!X.store[X.pre+'numbers/co-4']&&Object.keys(X.store).filter(function(k){return /numbers\\/co-/.test(k);}).length===4&&X.store[X.pre+'numbers/co-3'].byUid==='uP';})()`));
  /* edit a sent change order: a new revision; the server's verification fields are untouched */
  const cid=J(`(function(){var X=__co;return Object.keys(X.store).filter(function(k){return /\\/co\\/co_/.test(k)&&X.store[k].data.no===1;})[0].split('/').pop();})()`);
  $2(`(function(){var X=__co;var d=X.store[X.pre+'co/${cid}'];d.data.verifiedRev=1;d.data.verifiedTotal=185000;X.fire();return true;})()`);await sleep(10);
  $2(`CO.openEdit('${cid}');true`);
  const EF=J("[document.getElementById('coAmt').value,document.getElementById('coTitle').value,CO._edit.status]");
  t('4a: opening a sent change order shows its fields and keeps it Sent',EF[0]==='1850'&&EF[1]==='Add a window in the study'&&EF[2]==='sent',JSON.stringify(EF));
  $2("document.getElementById('coAmt').value='2,100';true");const w0=J("__co.writes.length");await $2("CO.save(true)");await sleep(30);
  const E1=J(`(function(){var X=__co;var d=X.store[X.pre+'co/${cid}'];return {d:d.data,w:X.writes.slice(${w0})};})()`);
  t('4a: editing a sent amount is rev 2, status stays sent, and sends only the changed keys plus rev',E1.d.rev===2&&E1.d.amountC===210000&&E1.d.status==='sent'&&E1.d.no===1&&E1.w.length===1,JSON.stringify(E1));
  t('4a: a rewrite keeps the server\'s verifiedRev and verifiedTotal (they are never overwritten)',E1.d.verifiedRev===1&&E1.d.verifiedTotal===185000,JSON.stringify(E1.d));
  $2(`CO.openEdit('${cid}');true`);$2(TOAST_ON);const w1=J("__co.writes.length");await $2("CO.save(true)");await sleep(10);const ts2=JSON.parse($2(TOAST_OFF));
  t('4a: saving with nothing changed writes nothing',J("__co.writes.length")===w1&&ts2.indexOf('Nothing changed')>=0,JSON.stringify(ts2));
  /* withdraw */
  const cid2=J(`(function(){var X=__co;return Object.keys(X.store).filter(function(k){return /\\/co\\/co_/.test(k)&&X.store[k].data.no===2;})[0].split('/').pop();})()`);
  $2(`CO.openEdit('${cid2}');CO._withdraw();true`);await sleep(30);
  const WD=J(`(function(){var d=__co.store[__co.pre+'co/${cid2}'].data;return [d.status,d.withdrawnBy,d.withdrawnAt,d.no,d.amountC];})()`);
  t('4a: Withdraw keeps the record: status withdrawn, who and server time, amount and number kept',WD.join()==='withdrawn,uB,__TS__,2,-40000',WD.join());
  /* drafts */
  $2(COFILL('Draft only','change','50'));await $2("CO.save(false)");await sleep(30);
  const dr=J(`(function(){var X=__co;var k=Object.keys(X.store).filter(function(k){return /\\/co\\/co_/.test(k)&&X.store[k].data.status==='draft';});return k.length?{id:k[0].split('/').pop(),d:X.store[k[0]].data}:null;})()`);
  t('4a: Save draft writes a draft with no number, no rev, no claim',dr&&dr.d.status==='draft'&&dr.d.no===undefined&&dr.d.rev===undefined&&dr.d.amountC===5000&&J(`Object.keys(__co.store).filter(function(k){return /numbers\\/co-/.test(k);}).length`)===4,JSON.stringify(dr));
  t('4a: a draft shows "Draft", not a number',J("CO.label(undefined)")==='Draft'&&J("CO.label(7)")==='CO-007');
  $2(`CO.openEdit('${dr.id}');document.getElementById('coAmt').value='75';true`);await $2("CO.save(false)");await sleep(30);
  t('4a: editing a draft rewrites the draft (amount 7500, still a draft)',J(`__co.store[__co.pre+'co/${dr.id}'].data.amountC`)===7500&&J(`__co.store[__co.pre+'co/${dr.id}'].data.status`)==='draft');
  $2(`CO.openEdit('${dr.id}');CO._delDraft();true`);await sleep(30);
  t('4a: a never-sent draft can be deleted',J(`!__co.store[__co.pre+'co/${dr.id}']`));
  /* C-2: sent is never deleted (the stub enforces the rule; the app has no delete for it) */
  const nodel=J(`(function(){var e=null;try{CO.openEdit('${cid}');}catch(x){}return typeof CO.delDraft==='function'&&(function(){CO._edit&&(CO._edit.status='sent');CO.delDraft();return document.getElementById('confirmScrim').classList.contains('show');})();})()`);
  $2("ocCancel();CO._edit=null;true");
  t('4a: there is no delete for a sent change order',nodel===false);
  /* the race: the homeowner decided while the builder was editing */
  $2(`(function(){var X=__co;X.store[X.pre+'co/${cid}'].data.status='approved';X.fire();CO.openEdit;true;})()`);await sleep(10);
  $2(`CO._edit={id:'${cid}',status:'sent',title:'x',kind:'change',amount:'3,000',note:'',days:'',rev:2,orig:{title:'Add a window in the study',amountC:210000,kind:'change',note:'South wall',days:3,rev:2,no:1}};CO.draw();true`);
  $2(TOAST_ON);await $2("CO.save(true)");await sleep(30);const ts3=JSON.parse($2(TOAST_OFF));
  t('4a: editing after the homeowner approved is refused with "Already approved — make a new change order"',ts3.some(x=>/Already approved/.test(x)),JSON.stringify(ts3));
  /* M-15: below the minimum nothing is written */
  $2("PaperTrail.minV=99999;true");const wB=J("__co.writes.length");$2(COFILL('Blocked','change','5'));await $2("CO.save(true)");
  const bl=J("[__co.writes.length,document.getElementById('confirmScrim').classList.contains('show'),document.getElementById('ocTitle').textContent]");$2("ocCancel();PaperTrail.minV=0;true");
  t('4a: an out-of-date phone: Sign and send says Update to continue and writes nothing',bl[0]===wB&&bl[1]&&bl[2]==='Update to continue',JSON.stringify(bl));
  t('4a: nothing outside sites/<id>/co and sites/<id>/numbers was ever written',J("__co.writes.every(function(w){return /(set|del) sites\\/[^/]+\\/(co|numbers)\\//.test(w);})"),JSON.stringify(J("__co.writes.filter(function(w){return !/(set|del) sites\\/[^/]+\\/(co|numbers)\\//.test(w);})")));
  /* ---------- 4b: the homeowner side ---------- */
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';Sync.deviceId='devH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};var p=P();p.members=Object.assign({},p.members,{uH:'client'});p.memberInfo=Object.assign({},p.memberInfo,{uH:{name:'Ana Ruiz'}});
    var o=function(d){return {data:d,byUid:'uB',at:'__TS__',appV:'2.471.0'};};
    X.store[X.pre+'co/h_draft']=o({id:'h_draft',title:'SECRET DRAFT',amountC:1000,kind:'change',status:'draft'});
    X.store[X.pre+'co/h_unv']=o({id:'h_unv',title:'Add a window',amountC:185000,kind:'change',status:'sent',no:11,rev:1,note:'South wall',days:3});
    X.store[X.pre+'co/h_ver']=o({id:'h_ver',title:'Tile upgrade',amountC:-40000,kind:'credit',status:'sent',no:12,rev:1,verifiedRev:1,verifiedTotal:-40000});
    X.store[X.pre+'co/h_old']=o({id:'h_old',title:'Old approved',amountC:5000,kind:'change',status:'approved',no:9,rev:1,decidedName:'Ana Ruiz',decidedRev:1});
    X.store[X.pre+'co/h_dec']=o({id:'h_dec',title:'Old declined',amountC:7000,kind:'change',status:'declined',no:10,rev:1});
    X.subs.length=0;X.writes.length=0;X.reads.length=0;X.calls.length=0;CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};return true;})()`);
  $2("PaperTrail.on=false;true");
  const H0=J(`(function(){var X=__co;var o={allowed:COH.allowed(),card:clientCostsHTML(clientProj()).invoices.indexOf('Change orders')>=0,subs:X.subs.length,reads:X.reads.length,w:X.writes.length};return o;})()`);
  t('4b: switch off: no card, no listener, no read, no write',!H0.allowed&&!H0.card&&H0.subs===0&&H0.reads===0&&H0.w===0,JSON.stringify(H0));
  $2("PaperTrail.on=true;true");
  const H1=J(`(function(){var X=__co;var h=clientCostsHTML(clientProj()).invoices;return {card:h.indexOf('Change orders')>=0,subs:X.subs.map(function(s){return s.filter;}),reads:X.reads.slice()};})()`);
  await sleep(40);
  t('4b: switch on: the homeowner listens with the status filter (never the draft)',H1.subs.length===1&&JSON.stringify(H1.subs[0])===JSON.stringify(['data.status','in',['sent','approved','declined','withdrawn']]),JSON.stringify(H1.subs));
  const H2=J(`(function(){var h=COH.cardHTML(clientProj());return {h:h,draft:h.indexOf('SECRET')>=0,need:h.indexOf('Needs your OK')>=0,ok:h.indexOf('Approved')>=0,closed:/Closed \\(\\d+\\)/.test(h),w:__co.writes.length,consentRead:__co.reads.some(function(r){return /consent\\/uH$/.test(r);})};})()`);
  t('4b: the card groups Needs your OK / Approved / Closed and hides drafts',H2.need&&H2.ok&&H2.closed&&!H2.draft&&H2.h.indexOf('Add a window')>=0&&H2.h.indexOf('Tile upgrade')>=0&&H2.w===0,JSON.stringify([H2.need,H2.ok,H2.closed,H2.draft,H2.w,H2.h.indexOf('Add a window'),H2.h.indexOf('Tile upgrade')]));
  t('4b: the homeowner reads only their own consent doc',H2.consentRead);
  /* unverified: Checking… */
  $2("COH.openDetail('h_unv');true");
  const H3=J(`(function(){var b=document.querySelector('#cohRoot .btn-primary');return {txt:b.textContent,dis:b.disabled,calls:__co.calls.slice(),sent:document.getElementById('cohRoot').textContent.indexOf('This adds $1,850.00 to your contract.')>=0};})()`);
  t('4b: before the server verifies, the button reads Checking… and is disabled',H3.txt==='Checking\u2026'&&H3.dis,JSON.stringify(H3));
  t('4b: opening records one moneyOpened call with the site, co and doc id',H3.calls.length===1&&H3.calls[0][0]==='moneyOpened'&&H3.calls[0][1].coll==='co'&&H3.calls[0][1].docId==='h_unv'&&H3.calls[0][1].siteId===J("String(P().id)"),JSON.stringify(H3.calls));
  t('4b: the detail shows the signing sentence in the spec words',H3.sent);
  $2(TOAST_ON);await $2("COH.approve('h_unv')");let tsH=JSON.parse($2(TOAST_OFF));
  t('4b: Approve before verification does nothing but say Checking…',tsH.indexOf('Checking\u2026')>=0&&J("__co.writes.length")===0,JSON.stringify(tsH));
  $2("COH.openDetail('h_unv');true");
  t('4b: re-opening the same revision does not call moneyOpened again',J("__co.calls.length")===1);
  /* the server verifies */
  $2(`(function(){var X=__co;var r=X.store[X.pre+'co/h_unv'];r.data.verifiedRev=1;r.data.verifiedTotal=185000;X.fire();return true;})()`);
  await sleep(20);
  t('4b: once verified the button turns into Approve and sign',J("(function(){var b=document.querySelector('#cohRoot .btn-primary');return b.textContent+'|'+b.disabled;})()")==='Approve and sign|false');
  /* consent first */
  $2(TOAST_ON);await $2("COH.approve('h_unv')");$2(TOAST_OFF);
  t('4b: no consent yet: Approve shows the consent screen and writes nothing',J("document.getElementById('infoScrim').textContent.indexOf('I agree')>=0")&&J("__co.writes.length")===0&&J("__co.store[__co.pre+'co/h_unv'].data.status")==='sent');
  await $2("COH.agree('h_unv')");await sleep(20);
  const HC=J(`(function(){var c=__co.store[__co.pre+'consent/uH'];return c;})()`);
  t('4b: Agree writes consent: agreed, textV, stamped, doc id = own uid',HC&&HC.agreed===true&&HC.textV==='v0-placeholder-2026-10'&&HC.byUid==='uH'&&HC.at==='__TS__'&&!!HC.appV,JSON.stringify(HC));
  /* approve and sign */
  $2(TOAST_ON);await $2("COH.approve('h_unv')");let tsA=JSON.parse($2(TOAST_OFF));
  const HA=J(`(function(){return __co.store[__co.pre+'co/h_unv'];})()`);
  t('4b: Approve and sign: approved, decidedRev=rev, decidedBy, name, role, server time, sentence',HA.data.status==='approved'&&HA.data.decidedRev===1&&HA.data.decidedBy==='uH'&&HA.data.decidedName==='Ana Ruiz'&&HA.data.decidedRole==='client'&&HA.data.decidedAt==='__TS__'&&HA.data.sentence==='This adds $1,850.00 to your contract.',JSON.stringify(HA.data));
  t('4b: approving leaves the amount and the server verified fields alone',HA.data.amountC===185000&&HA.data.verifiedRev===1&&HA.data.verifiedTotal===185000&&HA.byUid==='uH'&&tsA.join('|').indexOf('approved')>=0,JSON.stringify(tsA));
  t('4b: the homeowner only ever wrote co and consent docs',J("__co.writes.every(function(w){return /\\/(co|consent)\\//.test(w);})"),J("JSON.stringify(__co.writes)"));
  /* decline with and without a reason */
  $2(`(function(){var X=__co;X.store[X.pre+'co/h_d1']={data:{id:'h_d1',title:'Deck',amountC:9000,kind:'change',status:'sent',no:13,rev:2,verifiedRev:2,verifiedTotal:9000},byUid:'uB',at:'__TS__',appV:'x'};X.store[X.pre+'co/h_d2']={data:{id:'h_d2',title:'Fence',amountC:9000,kind:'change',status:'sent',no:14,rev:1},byUid:'uB',at:'__TS__',appV:'x'};X.fire();return true;})()`);
  await sleep(20);
  await $2("COH._decline('h_d1','Too much')");await $2("COH._decline('h_d2','')");
  const HD=J(`(function(){var a=__co.store[__co.pre+'co/h_d1'].data,b=__co.store[__co.pre+'co/h_d2'].data;return {a:a,b:b};})()`);
  t('4b: Decline with a reason stores declined, decidedRev, decidedBy and the note (no sentence)',HD.a.status==='declined'&&HD.a.decidedRev===2&&HD.a.declineNote==='Too much'&&HD.a.decidedBy==='uH'&&!('sentence' in HD.a),JSON.stringify(HD.a));
  t('4b: Decline works before the server has verified, with no note key when empty',HD.b.status==='declined'&&!('declineNote' in HD.b),JSON.stringify(HD.b));
  /* builder changes it under the homeowner */
  $2(`(function(){var X=__co;X.store[X.pre+'co/h_race']={data:{id:'h_race',title:'Paint',amountC:3000,kind:'change',status:'sent',no:15,rev:1,verifiedRev:1,verifiedTotal:3000},byUid:'uB',at:'__TS__',appV:'x'};X.fire();return true;})()`);
  await sleep(20);$2("COH.openDetail('h_race');true");
  $2(`(function(){var X=__co;var d=X.store[X.pre+'co/h_race'].data;d.rev=2;d.amountC=4000;X.fire();return true;})()`);
  await sleep(20);
  const HR=J(`(function(){var b=document.querySelector('#cohRoot .btn-primary');return {txt:b.textContent,upd:document.getElementById('cohRoot').textContent.indexOf('Updated \\u2014 needs your OK again')>=0};})()`);
  t('4b: the builder updates it while open: banner "Updated — needs your OK again" and Checking… for the new revision',HR.upd&&HR.txt==='Checking\u2026',JSON.stringify(HR));
  $2(`(function(){var X=__co;var d=X.store[X.pre+'co/h_race'].data;d.verifiedRev=2;d.verifiedTotal=4000;X.fire();return true;})()`);
  await sleep(20);
  $2(TOAST_ON);await $2("COH.approve('h_race')");$2(TOAST_OFF);
  t('4b: the first tap on a changed revision shows it, it does not sign it',J("__co.store[__co.pre+'co/h_race'].data.status")==='sent');
  await $2("COH.approve('h_race')");
  const HR2=J("__co.store[__co.pre+'co/h_race'].data");
  t('4b: the second tap signs the new revision (decidedRev 2)',HR2.status==='approved'&&HR2.decidedRev===2,JSON.stringify(HR2));
  $2(TOAST_ON);$2("COH.fail(String(P().id),'h_d1',1,{code:'permission-denied'});");let tsF=JSON.parse($2(TOAST_OFF));
  t('4b: a denial on a no-longer-open order says so',tsF.join('|').indexOf('no longer open')>=0,JSON.stringify(tsF));
  /* M-15 gate */
  $2(`(function(){var X=__co;X.store[X.pre+'co/h_g']={data:{id:'h_g',title:'Gate',amountC:100,kind:'change',status:'sent',no:16,rev:1,verifiedRev:1,verifiedTotal:100},byUid:'uB',at:'__TS__',appV:'x'};X.fire();X.writes.length=0;PaperTrail.minV=999999;return true;})()`);
  await sleep(20);await $2("COH.approve('h_g')");
  t('4b: Update to continue blocks approving on an old phone and writes nothing',J("__co.writes.length")===0&&J("__co.store[__co.pre+'co/h_g'].data.status")==='sent');
  $2("PaperTrail.minV=0;closeInfo();true");
  /* builder sees the decision */
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  $2("CO._unsub={};CO._rows={};CO._view=null;CO.open();true");await sleep(30);
  const HB=J(`(function(){var X=__co;var h=document.getElementById('infoScrim').textContent;CO.openView('h_unv');var v=document.getElementById('infoScrim').textContent;CO.openView('h_d1');var d=document.getElementById('infoScrim').textContent;return {list:h,v:v,d:d};})()`);
  t('4b: the builder opens an approved change order read-only and sees who approved it and the sentence',HB.v.indexOf('Ana Ruiz')>=0&&HB.v.indexOf('This adds $1,850.00 to your contract.')>=0&&HB.v.indexOf('Approve and sign')<0,HB.v.slice(0,300));
  t('4b: the builder sees a decline with its reason',HB.d.indexOf('Too much')>=0&&HB.d.toLowerCase().indexOf('declined')>=0,HB.d.slice(0,300));
  /* ---------- 4c-1: C-4 change orders are their own ledger line ---------- */
  await sleep(80);
  const K0=J(`(function(){var X=__co;var ap=0,n=0,w=0;Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')!==0)return;var d=X.store[k].data;if(d.status==='approved'){ap+=d.amountC;n++;}else if(d.status==='sent')w++;});
    var on=billingSummary(P());PaperTrail.on=false;var off=billingSummary(P());var offL=coLedger(P());PaperTrail.on=true;
    var same=['ups','crs','net','billed','unbilled','invPaid','paid','balanceDue','out','waiting'].every(function(k){return on[k]===off[k];});
    return {ap:ap,n:n,w:w,on:on,off:off,offL:offL,same:same};})()`);
  t('4c: switch off: no change-order component (off, $0, nothing waiting)',!K0.off.coOn&&K0.off.co===0&&K0.off.coN===0&&K0.off.coWaiting===0&&!K0.offL.on,JSON.stringify(K0.off));
  t('4c: an approved change order counts once, in its own line (sum of approved amountC)',K0.on.coOn&&Math.round(K0.on.co*100)===K0.ap&&K0.on.coN===K0.n&&K0.n>=2,JSON.stringify([K0.ap,K0.n,K0.on.co,K0.on.coN]));
  t('4c: sent ones are only counted as waiting on the homeowner',K0.on.coWaiting===K0.w&&K0.w>=1,JSON.stringify([K0.w,K0.on.coWaiting]));
  t('4c: every existing upgrades, credits, invoiced, paid and owed number is unchanged',K0.same,JSON.stringify([K0.on,K0.off]));
  const K1=J(`(function(){var X=__co;var before=billingSummary(P()).co;X.store[X.pre+'co/k_big']={data:{id:'k_big',title:'Big',amountC:99999900,kind:'change',status:'sent',no:40,rev:1},byUid:'uB',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/k_wd']={data:{id:'k_wd',title:'Gone',amountC:7700,kind:'change',status:'withdrawn',no:41,rev:1},byUid:'uB',at:'__TS__',appV:'x'};X.store[X.pre+'co/k_dr']={data:{id:'k_dr',title:'Draft',amountC:5500,kind:'change',status:'draft'},byUid:'uB',at:'__TS__',appV:'x'};X.fire();
    var after=billingSummary(P());return {before:before,after:after.co,w:after.coWaiting};})()`);
  t('4c: a sent, withdrawn or draft change order adds nothing to the line',K1.before===K1.after,JSON.stringify(K1));
  const K2=J(`(function(){var X=__co;X.store[X.pre+'co/k_cr']={data:{id:'k_cr',title:'Credit',amountC:-40000,kind:'credit',status:'approved',no:42,rev:1,decidedRev:1},byUid:'uB',at:'__TS__',appV:'x'};var b=billingSummary(P()).co;X.fire();var a=billingSummary(P()).co;return {b:b,a:a};})()`);
  t('4c: an approved credit drops the change-orders line by $400.00',Math.round((K2.b-K2.a)*100)===40000,JSON.stringify(K2));
  const K3=J(`(function(){var bs=billingSummary(P());var usd=function(n){return fmtMoney(Math.abs(n));};var h=coLedgerHTML(bs,usd);PaperTrail.on=false;var off=coLedgerHTML(billingSummary(P()),usd);PaperTrail.on=true;return {h:h,off:off,co:bs.co};})()`);
  t('4c: Money shows "Change orders ±$X" and the waiting count; nothing when off',K3.h.indexOf('<span>Change orders</span>')>=0&&K3.h.indexOf((K3.co<0?'\u2212':'+')+J("fmtMoney("+Math.abs(K3.co)+")"))>=0&&K3.h.indexOf('waiting on the homeowner')>=0&&K3.off==='',K3.h);
  const K4=J(`(function(){return {plain:_siteExtraCharges({invoices:[{status:'sent',items:[{amount:100,coId:'co_1'},{amount:50},{amount:-20,coId:'co_2'}]}]}),old:_siteExtraCharges({invoices:[{status:'sent',items:[{amount:100},{amount:50},{amount:-20}]}]})};})()`);
  t('4c: Upgrades & credits skips invoice lines that bill a change order (coId)',K4.plain.ups===50&&K4.plain.crs===0&&K4.old.ups===150&&K4.old.crs===-20,JSON.stringify(K4));
  const K5=J(`(function(){var cl=costLines;costLines=function(){return [{id:'L1',name:'Framing'}];};var h='';try{h=budgetCardHTML(P());}catch(e){h='ERR '+e.message;}PaperTrail.on=false;var off='';try{off=budgetCardHTML(P());}catch(e){off='ERR';}PaperTrail.on=true;costLines=cl;var k=coLedger(P());return {h:h.indexOf('Change orders sold')>=0,txt:(h.match(/Change orders sold [^<]*/)||[''])[0],off:off.indexOf('Change orders sold')>=0,want:'Change orders sold '+(k.c<0?'\u2212':'+')+fmtMoney(fromC(Math.abs(k.c)))};})()`);
  t('4c: the budget card shows "Change orders sold +$X" (off: not shown)',K5.h&&K5.txt===K5.want&&!K5.off,JSON.stringify(K5));
  const K6=J(`(function(){var ob=openBudget,hit=0;openBudget=function(){hit++;};CO.openView('k_cr');var v=document.getElementById('infoScrim').innerHTML;var has=v.indexOf('Update budget')>=0;CO.updateBudget();openBudget=ob;CO.openView('k_big');var s=document.getElementById('infoScrim').innerHTML.indexOf('Update budget')>=0;return {has:has,hit:hit,sent:s};})()`);
  t('4c: an approved change order offers a quiet Update budget link into the budget',K6.has&&K6.hit===1,JSON.stringify(K6));
  /* the homeowner sees the same figure */
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};return true;})()`);
  J("clientCostsHTML(P()).ledger");await sleep(60);
  const K7=J(`(function(){var r=clientCostsHTML(P());var bs=billingSummary(P());return {l:r.ledger.indexOf('<span>Change orders</span>')>=0,co:bs.co,w:bs.coWaiting};})()`);
  t('4c: Costs & payments shows the same Change orders line to the homeowner',K7.l&&Math.round(K7.co*100)===Math.round(K2.a*100),JSON.stringify([K7,K2.a]));
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  /* ---------- 4c-2: an approved change order on an invoice (coId line), credits, budget line ---------- */
  await sleep(40);
  const L0=J(`(function(){PaperTrail.on=false;var off=coBillable(P(),null).length;invCompose();var h=document.getElementById('invScrim').innerHTML;PaperTrail.on=true;_invDraft=null;invMode='list';return {off:off,h:h.indexOf('Approved change orders')>=0};})()`);
  t('4c-2: switch off: no change orders offered on an invoice',L0.off===0&&!L0.h,JSON.stringify(L0));
  const L1=J(`(function(){var X=__co;var want=Object.keys(X.store).filter(function(k){return k.indexOf(X.pre+'co/')===0&&X.store[k].data.status==='approved';}).length;var cb=coBillable(P(),null);
    invCompose();var h=document.getElementById('invScrim').innerHTML;invToggleCo('h_unv');invToggleCo('k_cr');var items=invDraftItems();_invDraft=null;invMode='list';
    return {n:cb.length,want:want,ids:cb.map(function(r){return r.id;}),sent:cb.some(function(r){return r.status!=='approved';}),h:h.indexOf('Approved change orders')>=0&&h.indexOf('CO-011')>=0,items:items};})()`);
  t('4c-2: the invoice composer offers every approved change order (and nothing else)',L1.n===L1.want&&L1.n>=3&&!L1.sent&&L1.h,JSON.stringify(L1.ids));
  const it1=(L1.items||[]).find(i=>i.coId==='h_unv'),it2=(L1.items||[]).find(i=>i.coId==='k_cr');
  t('4c-2: picking change orders makes coId lines at their exact amount; a credit is negative',it1&&it1.amount===1850&&/^CO-011 · /.test(it1.label)&&it2&&it2.amount===-400&&L1.items.length===2,JSON.stringify(L1.items));
  const L2=J(`(function(){var p=P();var b0=billingSummary(p);var c0=clientLedger(p);p.invoices=p.invoices||[];
    p.invoices.push({id:'inv_co_t',no:'INV-CO',title:'Change orders',due:'',items:[{label:'CO-011 · Add a window',amount:1850,coId:'h_unv'},{label:'CO-042 · Credit',amount:-400,coId:'k_cr'}],total:1450,status:'sent',t:Date.now(),payments:[]});
    var b1=billingSummary(p),c1=clientLedger(p);var cb=coBillable(p,null).map(function(r){return r.id;});var cbE=coBillable(p,'inv_co_t').map(function(r){return r.id;});
    invCompose('inv_co_t');var dr=JSON.parse(JSON.stringify(_invDraft));_invDraft=null;invMode='list';
    return {b0:b0,b1:b1,c0:c0.out,c1:c1.out,cb:cb,cbE:cbE,dr:dr};})()`);
  const B0=L2.b0,B1=L2.b1;const cents=x=>Math.round(x*100);
  t('4c-2: an invoiced change order leaves Upgrades & credits and Not yet invoiced alone',B0.ups===B1.ups&&B0.crs===B1.crs&&B0.net===B1.net&&cents(B0.unbilled)===cents(B1.unbilled),JSON.stringify([B0,B1]));
  t('4c-2: it is invoiced and owed: Invoiced, Balance due and Still owed each rise by $1,450.00',cents(B1.billed-B0.billed)===145000&&cents(B1.out-B0.out)===145000&&cents(B1.coBilled)===145000&&cents(B1.balanceDue-B0.balanceDue)===145000,JSON.stringify([B0.out,B1.out,B1.coBilled]));
  t('4c-2: the homeowner ledger and billingSummary agree on what is owed',cents(L2.c1)===cents(B1.out)&&cents(L2.c0)===cents(B0.out),JSON.stringify([L2.c0,L2.c1,B0.out,B1.out]));
  t('4c-2: a change order already on an invoice is not offered again (except when editing that invoice)',L2.cb.indexOf('h_unv')<0&&L2.cb.indexOf('k_cr')<0&&L2.cbE.indexOf('h_unv')>=0&&L2.cbE.indexOf('k_cr')>=0,JSON.stringify([L2.cb,L2.cbE]));
  t('4c-2: editing that invoice re-picks its change orders, not as a custom line',L2.dr.coPicks&&L2.dr.coPicks.h_unv&&L2.dr.coPicks.k_cr&&L2.dr.exLabel==='',JSON.stringify(L2.dr));
  const L3=J(`(function(){var p=P();var v=p.invoices.find(function(i){return i.id==='inv_co_t';});v.status='void';var a=billingSummary(p).coBilled;var cb=coBillable(p,null).map(function(r){return r.id;});v.status='draft';var d=billingSummary(p).coBilled;var cbd=coBillable(p,null).map(function(r){return r.id;});
    p.invoices=p.invoices.filter(function(i){return i.id!=='inv_co_t';});return {a:a,cb:cb,d:d,cbd:cbd};})()`);
  t('4c-2: voiding the invoice frees the change order and removes it from what is owed',L3.a===0&&L3.cb.indexOf('h_unv')>=0,JSON.stringify(L3));
  t('4c-2: a draft invoice holds the change order (not offered twice) but is not owed yet',L3.d===0&&L3.cbd.indexOf('h_unv')<0,JSON.stringify(L3));
  /* budget line picker */
  $2(`costLines=(function(o){window.__clines=o;return function(){return [{id:'L1',rt:'line',label:'Framing'},{id:'L2',rt:'line',label:'Windows'}];};})(costLines);true`);
  $2("CO.newForm();true");
  const L4=J("(function(){var s=document.getElementById('coLine');return s?[].map.call(s.options,function(o){return o.textContent;}):null;})()");
  t('4c-2: More details offers the budget lines (and No budget line)',L4&&L4.join('|')==='No budget line|Framing|Windows',JSON.stringify(L4));
  $2(COFILL('Bigger window','change','2,000','',''));$2("document.getElementById('coLine').value='L2';true");await $2("CO.save(false)");await sleep(30);
  const L5=J(`(function(){var X=__co;var k=Object.keys(X.store).filter(function(k){return k.indexOf(X.pre+'co/')===0&&X.store[k].data.title==='Bigger window';})[0];return X.store[k].data;})()`);
  t('4c-2: a draft keeps the chosen budget line id (only the id; no cost on the co)',L5&&L5.lineId==='L2'&&!('cost' in L5)&&!('lineName' in L5),JSON.stringify(L5));
  $2(`CO.openEdit('${L5&&L5.id}');true`);await $2("CO.save(true)");await sleep(30);
  const L6=J(`(function(){var d=__co.store[__co.pre+'co/${L5&&L5.id}'].data;CO.openEdit(d.id);var h=document.getElementById('infoScrim').innerHTML;return {d:d,sel:!!document.getElementById('coLine'),name:h.indexOf('Budget line: Windows')>=0};})()`);
  t('4c-2: sent with its line; once sent the line is shown, not editable',L6.d.status==='sent'&&L6.d.lineId==='L2'&&!L6.sel&&L6.name,JSON.stringify(L6));
  $2("document.getElementById('coAmt').value='2,100';true");await $2("CO.save(true)");await sleep(30);
  const L7=J(`__co.store[__co.pre+'co/${L5&&L5.id}'].data`);
  t('4c-2: an update to a sent one keeps its budget line',L7.rev===2&&L7.lineId==='L2'&&L7.amountC===210000,JSON.stringify(L7));
  $2("costLines=window.__clines;CO._edit=null;closeInfo();true");
  t('4c-2: a homeowner is never offered change orders to invoice',J(`(function(){var s=state.session;state.session={role:'client',auth:{uid:'uH'}};var n=coBillable(P(),null).length;state.session=s;return n;})()`)===0);
  /* ---------- 4d-1: C-5 paper signature (photo required) ---------- */
  $2(`(function(){var X=__co;X.up=[];X.upFail=false;window.firebase.storage=function(){return {ref:function(path){return {put:function(f,m){X.up.push([path,m&&m.contentType]);return X.upFail?Promise.reject(new Error('net')):Promise.resolve();},getDownloadURL:function(){return Promise.resolve('https://x/'+path);}};}};};
    X.store[X.pre+'co/p_s']={data:{id:'p_s',title:'Porch rail',amountC:120000,kind:'change',status:'sent',no:50,rev:2},byUid:'uB',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/p_t']={data:{id:'p_t',title:'Porch light',amountC:30000,kind:'change',status:'sent',no:51,rev:1},byUid:'uB',at:'__TS__',appV:'x'};X.fire();X.writes.length=0;return true;})()`);
  await sleep(30);
  $2("CO.openEdit('p_s');true");
  t('4d-1: a sent change order offers Record a paper signature',J("document.getElementById('infoScrim').innerHTML.indexOf('Record a paper signature')>=0"));
  $2("CO.paperForm();true");
  const P0=J("(function(){var b=document.getElementById('coPaperSave');return {dis:b&&b.disabled,photo:!!document.getElementById('coPaperPhoto'),cap:document.getElementById('coPaperPhoto').getAttribute('accept')};})()");
  t('4d-1: the paper screen asks for a photo and Save stays disabled without one',P0.dis===true&&P0.photo&&P0.cap==='image/*',JSON.stringify(P0));
  $2(TOAST_ON);await $2("CO.paperSave()");let tsP=JSON.parse($2(TOAST_OFF));
  t('4d-1: saving without a photo is refused: no upload, no write',tsP.join('|').indexOf('photo of the signed page is required')>=0&&J("__co.up.length")===0&&J("__co.writes.length")===0,JSON.stringify(tsP));
  $2("CO.paperPick({files:[{type:'application/pdf'}],value:'x'});true");
  t('4d-1: a file that is not a photo is not accepted',J("CO._paper.file")===null&&J("document.getElementById('coPaperSave').disabled")===true);
  $2("__co.upFail=true;CO.paperPick({files:[{type:'image/jpeg'}]});true");await $2("CO.paperSave()");await sleep(20);
  t('4d-1: if the photo upload fails, nothing is written and it stays sent',J("__co.writes.length")===0&&J("__co.store[__co.pre+'co/p_s'].data.status")==='sent');
  $2("__co.upFail=false;__co.up.length=0;true");await $2("CO.paperSave()");await sleep(30);
  const P1=J(`(function(){var X=__co;return {d:X.store[X.pre+'co/p_s'].data,up:X.up.slice(),o:X.store[X.pre+'co/p_s']};})()`);
  const P1id=P1.d.paperPhotoId||'';
  t('4d-1: the photo goes to the builder-only costs folder of this house',P1.up.length===1&&P1.up[0][0]===J("'live/sites/'+String(P().id)+'/costs/'")+P1id&&/^copaper_p_s_r2_/.test(P1id)&&P1.up[0][1]==='image/jpeg',JSON.stringify(P1.up));
  t('4d-1: approved via paper: photo id, decidedBy builder, server time, decidedRev = rev, sentence',P1.d.status==='approved'&&P1.d.approvedVia==='paper'&&P1.d.decidedBy==='uB'&&P1.d.decidedAt==='__TS__'&&P1.d.decidedRev===2&&P1.d.sentence==='This adds $1,200.00 to your contract.'&&!('decidedName' in P1.d)&&!('decidedRole' in P1.d)&&P1.o.byUid==='uB',JSON.stringify(P1.d));
  /* stale revision on the paper screen */
  $2("CO.openEdit('p_t');CO.paperForm();CO.paperPick({files:[{type:'image/png'}]});__co.store[__co.pre+'co/p_t'].data.rev=2;__co.fire();__co.up.length=0;__co.writes.length=0;true");await sleep(20);
  $2(TOAST_ON);await $2("CO.paperSave()");let tsS=JSON.parse($2(TOAST_OFF));
  t('4d-1: the builder changed it after opening the paper screen: no upload, no write, says so',J("__co.up.length")===0&&J("__co.writes.length")===0&&tsS.join('|').indexOf('Updated')>=0,JSON.stringify(tsS));
  $2("CO._paper=null;CO._edit=null;CO.openView('p_s');true");
  const P2=J("document.getElementById('infoScrim').innerHTML");
  t('4d-1: the builder sees Approved with "Signed on paper · photo" (photo opens)',P2.indexOf('Signed on paper \u00b7 <a')>=0&&P2.indexOf('CO.paperPhoto')>=0,P2.slice(0,300));
  t('4d-1: a paper-signed change order counts on the Change orders line',J("(function(){var a=0;CO.list(P().id).forEach(function(r){if(r.status==='approved')a+=r.amountC;});return Math.round(billingSummary(P()).co*100)===a;})()"));
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};clientCostsHTML(P());return true;})()`);await sleep(40);
  $2("COH.openDetail('p_s');true");
  const P3=J("document.getElementById('infoScrim').textContent");
  t('4d-1: the homeowner sees Approved, "Signed on paper · photo" and "Not you? Tell your builder."',P3.indexOf('Signed on paper \u00b7 photo')>=0&&P3.indexOf('Not you? Tell your builder.')>=0&&P3.indexOf('Approve and sign')<0,P3.slice(0,300));
  $2("closeInfo();true");
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  $2("PaperTrail.on=false;__co.writes.length=0;__co.up.length=0;CO._paper={id:'p_t',rev:2,file:{type:'image/png'}};true");await $2("CO.paperSave()");
  t('4d-1: switch off: paperSave does nothing',J("__co.writes.length")===0&&J("__co.up.length")===0);
  $2("PaperTrail.on=true;CO._paper=null;delete window.firebase.storage;true");
  /* ---------- 4d-2: print view + days added on the schedule (read-only) ---------- */
  $2(`(function(){var X=__co;X.store[X.pre+'co/d_a']={data:{id:'d_a',title:'Deck stairs',amountC:250000,kind:'change',status:'approved',no:52,rev:1,days:3,note:'Two treads',sentName:'Dean Walsh',decidedName:'Ana Ruiz',decidedAt:'__TS__'},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/d_b']={data:{id:'d_b',title:'Skip trim',amountC:-40000,kind:'credit',status:'approved',no:53,rev:1,days:1},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/d_c']={data:{id:'d_c',title:'Extra bath',amountC:900000,kind:'change',status:'sent',no:54,rev:1,days:9},byUid:'uB',at:'__TS__',appV:'x'};X.fire();X.writes.length=0;return true;})()`);
  await sleep(30);
  $2("closePrintPreview();CO._edit=null;CO.openView('d_a');true");
  const D0=J("document.getElementById('infoScrim').innerHTML");
  t('4d-2: the builder view shows days added and a Print button',D0.indexOf('Adds 3 days to the schedule')>=0&&D0.indexOf("CO.print('d_a')")>=0,D0.slice(0,200));
  $2("CO.print('d_a');true");
  const D1=J("(function(){var v=document.getElementById('invPrintView');return v?v.querySelector('.pv-doc').textContent:'';})()");
  t('4d-2: Print opens the invoice print view with number, title, amount, days, status and sentence',D1.indexOf('CO-052')>=0&&D1.indexOf('Deck stairs')>=0&&D1.indexOf('+$2,500.00')>=0&&D1.indexOf('Days added3')>=0&&D1.indexOf('Approved by Ana Ruiz')>=0&&D1.indexOf('Two treads')>=0,D1);
  t('4d-2: the print view has Done and Print / Save as PDF, and Done closes it',J("document.querySelector('#invPrintView .pv-print').textContent")==='Print / Save as PDF'&&($2("closePrintPreview();true"),J("!document.getElementById('invPrintView')")));
  t('2.553.0: the print preview stacks above every sheet (just under toasts), not at --z-sheet-2 where an open invoice sheet lifts over it',(function(){const h=fs.readFileSync(path.join(__dirname,'plumb.html'),'utf8');const m=h.match(/#invPrintView\{position:fixed;inset:0;z-index:([^;]+);/);return !!m&&m[1]==='calc(var(--z-toast) - 1)'&&/--z-toast:300/.test(h)&&/--z-sheet-2:210/.test(h);})());
  $2("CO.print('p_s');true");
  const D2=J("document.getElementById('invPrintView').textContent");$2("closePrintPreview();true");
  t('4d-2: a paper-signed change order prints "Signed on paper"',D2.indexOf('Signed on paper')>=0&&D2.indexOf('Days added')<0,D2);
  const DA=J("CO.daysApproved(P().id)");const DX=J("(function(){var a=0;CO.list(P().id).forEach(function(r){if(r.status==='approved'&&r.id!=='d_a'&&r.id!=='d_b'&&r.days>0)a+=r.days;});return a;})()");
  t('4d-2: approved days add up per house (sent ones do not count)',DA===DX+4,DA+' vs '+DX);
  t('4d-2: the Schedule door on the house shows the days approved change orders add',J("coDaysNote(P())")===' \u00b7 change orders add '+DA+' days'&&J("houseHTML(P())").indexOf('This house on the calendar \u00b7 change orders add '+DA+' days')>=0);
  t('4d-2: printing and the schedule write nothing',J("__co.writes.length")===0);
  /* 2.496.0: approved change-order days on the Schedule, each with its source */
  const CD=J("coDaysCalHTML(P())");
  t('2.496.0: the Schedule lists each approved change order that adds days with its source',CD.indexOf('+3 days from change order 052')>=0&&CD.indexOf('+1 day from change order 053')>=0&&CD.indexOf('CO-05')<0,CD);
  t('2.496.0: a sent (pending) change order adds no days to the Schedule',CD.indexOf('order 054')<0&&CD.indexOf('+9 days')<0,CD);
  $2("calCrewFilter=null;calSiteFilter=String(P().id);true");
  t('2.496.0: renderCal for this house shows the change order days',(function(){try{$2("renderCal();true");}catch(e){}return J("(document.getElementById('calBody')||{}).innerHTML||''").indexOf('+3 days from change order 052')>=0;})());
  $2("calSiteFilter='all';renderCal();true");
  t('2.496.0: the all-houses calendar shows no change order days',J("(document.getElementById('calBody')||{}).innerHTML||''").indexOf('days from change order')<0);
  $2("PaperTrail.on=false;true");t('2.496.0: switch off: no change order days on the Schedule',J("coDaysCalHTML(P())")==='');$2("PaperTrail.on=true;true");
  /* 2.501.0: the builder keeps a days-only record per approved change order; crews read only that */
  $2("CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};CODAYS._wErr={};CODAYS.sync(String(P().id));true");await sleep(40);
  const CW=J("(function(){var X=__co,o={};Object.keys(X.store).filter(function(k){return k.indexOf(X.pre+'coDays/')===0;}).forEach(function(k){o[k.split('/').pop()]=X.store[k];});return o;})()");
  t('2.501.0: the builder writes a days-only record for each approved change order with days',CW.d_a&&CW.d_a.no===52&&CW.d_a.days===3&&CW.d_b&&CW.d_b.days===1,JSON.stringify(CW).slice(0,300));
  t('2.501.0: no record for a change order still waiting on the homeowner',!CW.d_c);
  t('2.501.0: the days-only record holds no money (only number, days and the stamp)',Object.keys(CW).every(function(k){return Object.keys(CW[k]).every(function(f){return ['no','days','byUid','at','appV','tappedAt'].indexOf(f)>=0;});}),JSON.stringify(CW).slice(0,300));
  t('2.501.0: change order money writes are unchanged (days-only writes are separate)',J("__co.writes.length")===0&&J("(__co.cdWrites||[]).length")>=2);
  $2(`(function(){var X=__co;X.store[X.pre+'co/d_b'].data.status='withdrawn';X.fire();return true;})()`);await sleep(30);
  t('2.501.0: a change order that is no longer approved loses its days-only record',J("!__co.store[__co.pre+'coDays/d_b']")&&J("!!__co.store[__co.pre+'coDays/d_a']"));
  $2(`(function(){var X=__co;X.store[X.pre+'co/d_b'].data.status='approved';X.fire();return true;})()`);await sleep(30);
  /* crew session on this house */
  $2(`(function(){var X=__co;X._ss=state.session;X._subN=X.subs.length;X.role='sub';Sync.uid='uC';var p=P();p.members=Object.assign({},p.members,{uC:'sub'});p.subs=p.subs||[];if(!p.subs.some(function(s){return s.name==='Crew Kim';}))p.subs.push({id:'sK',name:'Crew Kim',trade:'plumbing'});state.session={role:'subs',name:'Crew Kim',auth:{uid:'uC'}};CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};return true;})()`);
  J("coDaysCrewHTML()");await sleep(30);
  const KH=J("coDaysCrewHTML()");
  t('2.501.0: the crew Schedule shows "+N days from change order NNN" for each approved change order',KH.indexOf('+3 days from change order 052')>=0&&KH.indexOf('+1 day from change order 053')>=0,KH);
  t('2.501.0: the crew sees nothing from a pending change order and no money',KH.indexOf('054')<0&&KH.indexOf('$')<0,KH);
  const KS=J("__co.subs.slice(__co._subN).map(function(s){return s.p;})");
  t('2.501.0: the crew listens only to the days-only records (never co, hist, inv)',KS.length>=1&&KS.every(function(p){return /\/coDays$/.test(p);}),JSON.stringify(KS));
  t('2.501.0: the crew app has no change order or money rows loaded',J("!CO.allowed()&&!COH.allowed(P())&&!HIST.allowed(P())"));
  $2("calCrewFilter='';calSiteFilter='all';renderCal();true");
  t('2.501.0: the crew "My schedule" shows the days lines',J("(document.getElementById('calBody')||{}).innerHTML||''").indexOf('+3 days from change order 052')>=0);
  const CST=J(`["1418 Calderwood Ct, Ann Arbor, MI 48104","22B Calderwood","Calderwood Street","9 Elm St Apt 4, Detroit","12-14 Oak Ave.","","Lakeview"].map(function(x){return coDaysStreet({street:x,name:'House'});})`);
  t('2.501.0: the crew suffix is the street name only (no number, unit, type, city)',JSON.stringify(CST)===JSON.stringify(['Calderwood','Calderwood','Calderwood','Elm','Oak','House','Lakeview']),JSON.stringify(CST));
  $2(`(function(){window.__sp=subProjects;window.__st=P().street;subProjects=function(){return [P(),{id:'zz',street:'7 Other Rd',subs:[]}];};P().street='1418 Calderwood Ct, Ann Arbor, MI';return true;})()`);
  const KM=J("coDaysCrewHTML()");$2("subProjects=window.__sp;P().street=window.__st;true");
  t('2.501.0: on more than one house the crew line ends with the street name only',KM.indexOf('+3 days from change order 052 \u00b7 Calderwood<')>=0&&KM.indexOf('1418')<0&&KM.indexOf('Ann Arbor')<0,KM);
  t('2.501.0: the crew cannot write the days-only record',J("(function(){try{CODAYS.col(P().id).doc('d_a').set({no:52,days:9,byUid:'uC',at:'__TS__',appV:'x'}).catch(function(){});}catch(e){}return __co.store[__co.pre+'coDays/d_a'].days===3;})()"));
  $2("CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};true");
  t('2.501.0: a missing days-only collection (rules not published) shows no lines and no error',($2(`(function(){CODAYS._err[String(P().id)]='permission-denied';return true;})()`),J("coDaysCrewHTML()")===''));
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session=X._ss;CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};return true;})()`);
  $2("PaperTrail.on=false;CO.print('d_a');true");
  t('4d-2: switch off: no print view and nothing on the Schedule door',J("!document.getElementById('invPrintView')")&&J("coDaysNote(P())")==='');
  $2("PaperTrail.on=false;true");
  t('4d-2: switch off: the shared print view refuses on its own',J("CO.printOpen(P(),CO.row(String(P().id),'d_a'))")===false&&J("!document.getElementById('invPrintView')"));
  $2("PaperTrail.on=true;var _ss=state.session;state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uB'}};CO.print('d_a');state.session=_ss;true");
  t('4d-2: CO.print is builder-only (a homeowner session gets no builder print)',J("!document.getElementById('invPrintView')"));
  $2("closePrintPreview();true");
  $2("PaperTrail.on=true;CO._view=null;closeInfo();true");
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};clientCostsHTML(P());return true;})()`);await sleep(40);
  $2("COH.openDetail('d_a');true");
  t('4d-2: the homeowner sees Print or download on an approved change order',J("document.getElementById('infoScrim').innerHTML").indexOf("COH.print('d_a')")>=0);
  $2("COH.print('d_a');true");
  t('4d-2: the homeowner print view shows the change order',J("(function(){var v=document.getElementById('invPrintView');return v?v.textContent:'';})()").indexOf('CO-052')>=0);
  $2("closePrintPreview();COH.openDetail('d_c');true");
  t('4d-2: no Print on one still waiting for the OK',J("document.getElementById('infoScrim').innerHTML").indexOf('COH.print(')<0&&($2("COH.print('d_c');true"),J("!document.getElementById('invPrintView')")));
  t('4d-2: the homeowner role gets no days note on the Schedule door',J("coDaysNote(P())")==='');
  /* 2.497.0: homeowners print only approved change orders; pending ones stay on screen */
  t('2.497.0: the shared print view refuses a pending change order for a homeowner',J("CO.printOpen(P(),COH.row(String(P().id),'d_c'))")===false&&J("!document.getElementById('invPrintView')"));
  t('2.497.0: the homeowner still sees the pending change order on screen',($2("closePrintPreview();COH.openDetail('d_c');true"),J("document.getElementById('infoScrim').textContent").indexOf('Extra bath')>=0));
  t('2.497.0: the shared print view still prints an approved one for a homeowner',J("CO.printOpen(P(),COH.row(String(P().id),'d_a'))")===true);$2("closePrintPreview();true");
  $2("closePrintPreview();COH.close();true");
  /* 2.504.0: the homeowner's Schedule loads its own change orders (only Home rendered, never Selections) */
  $2(`(function(){var X=__co;X.hoSave={};Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0){X.hoSave[k]=X.store[k];delete X.store[k];}});
    X.store[X.pre+'co/h_ap']={data:{id:'h_ap',title:'Porch posts',amountC:100,kind:'change',status:'approved',no:1,rev:1,days:3},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/h_se']={data:{id:'h_se',title:'Wider door',amountC:200,kind:'change',status:'sent',no:2,rev:1,days:5},byUid:'uB',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/h_wd']={data:{id:'h_wd',title:'Skylight',amountC:300,kind:'change',status:'withdrawn',no:3,rev:1,days:7},byUid:'uB',at:'__TS__',appV:'x'};
    X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};COH._err={};
    clientTab='home';calCrewFilter='';calMonth=null;openClientCal();return true;})()`);
  await sleep(40);
  const HOC=J("(document.getElementById('calBody')||{}).innerHTML||''");
  t('2.504.0: a homeowner who opens Schedule from Home sees "+3 days from change order 001" for an approved change order',HOC.indexOf('+3 days from change order 001')>=0,HOC.slice(0,300));
  t('2.504.0: the homeowner Schedule shows nothing for a sent or withdrawn change order',HOC.indexOf('change order 002')<0&&HOC.indexOf('change order 003')<0&&HOC.indexOf('+5 days')<0&&HOC.indexOf('+7 days')<0,HOC.slice(0,300));
  $2(`(function(){var X=__co;document.getElementById('calview').classList.remove('show');calSiteFilter='all';['h_ap','h_se','h_wd'].forEach(function(i){delete X.store[X.pre+'co/'+i];});Object.keys(X.hoSave).forEach(function(k){X.store[k]=X.hoSave[k];});delete X.hoSave;COH._unsub={};COH._rows={};COH._err={};X.fire();return true;})()`);await sleep(20);

  /* 2.505.0 (Peter 11/17): a later change order may take days off; the net never goes below 0; Agency words */
  $2(`(function(){var X=__co;X.mdSave={};Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0||k.indexOf(X.pre+'coDays/')===0){X.mdSave[k]=X.store[k];delete X.store[k];}});
    X.store[X.pre+'co/m_1']={data:{id:'m_1',title:'Porch posts',amountC:100,kind:'change',status:'approved',no:1,rev:1,days:3},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/m_2']={data:{id:'m_2',title:'Skip the trim',amountC:-100,kind:'credit',status:'approved',no:2,rev:1,days:-3},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/m_3']={data:{id:'m_3',title:'Smaller deck',amountC:500,kind:'change',status:'sent',no:3,rev:1,days:-2},byUid:'uB',at:'__TS__',appV:'x'};
    X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};
    CO._unsub={};CO._rows={};CO._err={};CO._edit=null;CO._view=null;CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};CODAYS._wErr={};CODAYS._busy={};CO.attach(P());return true;})()`);
  await sleep(40);
  const MD=J("coDaysCalHTML(P())");
  t('2.505.0: the Schedule shows the +3 line and the \u22123 line with the real minus sign',MD.indexOf('+3 days from change order 001')>=0&&MD.indexOf('\u22123 days from change order 002')>=0,MD);
  t('2.505.0: with a minus line the net shows, and +3 \u22123 reads "Net: no change to the schedule"',MD.indexOf('Net: no change to the schedule')>=0,MD);
  t('2.505.0: a minus change order still waiting on the homeowner shows no line',MD.indexOf('change order 003')<0&&MD.indexOf('\u22122')<0,MD);
  t('2.505.0: the approved days net to 0 and the Schedule door shows no days note',J("CO.daysApproved(P().id)")===0&&J("coDaysNote(P())")==='');
  $2(`(function(){var X=__co;X.store[X.pre+'co/m_4']={data:{id:'m_4',title:'Faster tile',amountC:-100,kind:'credit',status:'approved',no:4,rev:1,days:-5},byUid:'uH',at:'__TS__',appV:'x'};X.fire();return true;})()`);await sleep(30);
  const MD2=J("coDaysCalHTML(P())");
  t('2.505.0: the net never goes below 0 (+3 \u22123 \u22125 reads no change)',J("CO.daysApproved(P().id)")===0&&MD2.indexOf('Net: no change to the schedule')>=0&&MD2.indexOf('\u22125 days from change order 004')>=0,MD2);
  $2(`(function(){var X=__co;X.store[X.pre+'co/m_4'].data.days=-1;X.store[X.pre+'co/m_5']={data:{id:'m_5',title:'Extra coat',amountC:100,kind:'change',status:'approved',no:5,rev:1,days:2},byUid:'uH',at:'__TS__',appV:'x'};X.fire();return true;})()`);await sleep(30);
  const MD3=J("coDaysCalHTML(P())");
  t('2.505.0: one day off reads "\u22121 day", and the net is "+1 day" (3 \u2212 3 \u2212 1 + 2)',MD3.indexOf('\u22121 day from change order 004')>=0&&MD3.indexOf('Net: +1 day from change orders')>=0,MD3);
  $2(`(function(){var X=__co;X.store[X.pre+'co/m_5'].data.days=4;X.fire();return true;})()`);await sleep(30);
  t('2.505.0: the net plural reads "Net: +3 days from change orders"',J("coDaysCalHTML(P())").indexOf('Net: +3 days from change orders')>=0);
  t('2.505.0: no minus line, no net line',J("coDaysCalHTML({id:'none'})").indexOf('Net:')<0&&J("(function(){var h=coDaysCalHTML(P());return h;})()").indexOf('Net:')>=0);
  $2(`(function(){var X=__co;delete X.store[X.pre+'co/m_4'];delete X.store[X.pre+'co/m_5'];X.fire();return true;})()`);await sleep(30);
  t('2.505.0: the change order detail says "Takes 3 days off the schedule"',J("CO.daysText(-3)")==='Takes 3 days off the schedule'&&J("CO.daysText(-1)")==='Takes 1 day off the schedule'&&J("CO.daysText(3)")==='Adds 3 days to the schedule'&&($2("CO.openView('m_2');true"),J("document.getElementById('infoScrim').textContent").indexOf('Takes 3 days off the schedule')>=0));
  $2("CO._view=null;closeInfo();CO.print('m_2');true");
  t('2.505.0: print labels a minus change order "Days taken off"',J("(function(){var v=document.getElementById('invPrintView');return v?v.textContent:'';})()").indexOf('Days taken off3')>=0);
  $2("closePrintPreview();true");
  /* the form: a minus (hyphen or real minus) takes days off; out of range says Agency's words and writes nothing */
  $2(COFILL('Minus hyphen','credit','1.00','','-3'));await $2("CO.save(false)");await sleep(30);
  $2(COFILL('Minus sign','change','1.00','','\u22122'));await $2("CO.save(false)");await sleep(30);
  const MF=J(`(function(){var X=__co,o={};Object.keys(X.store).forEach(function(k){var d=X.store[k].data;if(k.indexOf(X.pre+'co/')===0&&d&&d.status==='draft')o[d.title]=d.days;});return o;})()`);
  t('2.505.0: the form stores "-3" and "\u22122" as minus days on a Credit and a Change',MF['Minus hyphen']===-3&&MF['Minus sign']===-2,JSON.stringify(MF));
  t('2.505.0: the days hint reads Agency\u2019s words',($2("CO.newForm();true"),J("document.getElementById('coDays').getAttribute('placeholder')"))==='Days added to the schedule. Use \u2212 to take days off.');
  $2(TOAST_ON);$2(COFILL('Too many','credit','1.00','','-400'));await $2("CO.save(false)");await sleep(20);let tsM=JSON.parse($2(TOAST_OFF));
  t('2.505.0: \u2212400 days says "Use a whole number from \u2212365 to 365." and writes nothing',tsM.indexOf('Use a whole number from \u2212365 to 365.')>=0&&J("!Object.keys(__co.store).some(function(k){var d=__co.store[k].data;return d&&d.title==='Too many';})"),JSON.stringify(tsM));
  $2("CO._edit=null;closeInfo();true");
  /* the crew's days-only record carries the minus days; crew lines always name the house */
  $2("CODAYS.sync(String(P().id));true");await sleep(40);
  t('2.505.0: the builder writes \u22123 days to the days-only record (no record for the sent one)',J("(__co.store[__co.pre+'coDays/m_2']||{}).days")===-3&&J("(__co.store[__co.pre+'coDays/m_1']||{}).days")===3&&J("!__co.store[__co.pre+'coDays/m_3']"));
  $2(`(function(){var X=__co;X._ss2=state.session;X.role='sub';Sync.uid='uC';var p=P();p.members=Object.assign({},p.members,{uC:'sub'});state.session={role:'subs',name:'Crew Kim',auth:{uid:'uC'}};window.__sp2=subProjects;window.__st2=P().street;subProjects=function(){return [P()];};P().street='1418 Calderwood Ct, Ann Arbor, MI';CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};return true;})()`);
  J("coDaysCrewHTML()");await sleep(30);const MK=J("coDaysCrewHTML()");
  t('2.505.0: on one house the crew lines still end with the street name (Agency), plus and minus',MK.indexOf('+3 days from change order 001 \u00b7 Calderwood<')>=0&&MK.indexOf('\u22123 days from change order 002 \u00b7 Calderwood<')>=0,MK);
  t('2.505.0: the crew sees the net line with the street name, and no money',MK.indexOf('Net: no change to the schedule \u00b7 Calderwood<')>=0&&MK.indexOf('$')<0,MK);
  $2(`(function(){var X=__co;subProjects=window.__sp2;P().street=window.__st2;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};COH._err={};clientTab='home';calCrewFilter='';calMonth=null;openClientCal();return true;})()`);
  await sleep(40);const MH=J("(document.getElementById('calBody')||{}).innerHTML||''");
  t('2.505.0: the homeowner Schedule shows the +3 and \u22123 lines and the net',MH.indexOf('+3 days from change order 001')>=0&&MH.indexOf('\u22123 days from change order 002')>=0&&MH.indexOf('Net: no change to the schedule')>=0,MH.slice(0,400));
  $2(`(function(){var X=__co;document.getElementById('calview').classList.remove('show');calSiteFilter='all';Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0||k.indexOf(X.pre+'coDays/')===0)delete X.store[k];});Object.keys(X.mdSave).forEach(function(k){X.store[k]=X.mdSave[k];});delete X.mdSave;
    X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};CO._unsub={};CO._rows={};CO._err={};COH._unsub={};COH._rows={};COH._err={};CODAYS._rows={};CODAYS._unsub={};CODAYS._err={};CODAYS._wErr={};CODAYS._busy={};X.fire();return true;})()`);await sleep(20);
  /* 2.506.0: a change order waiting on the homeowner shows on Home and on the folded money card, without opening it first */
  $2(`(function(){var X=__co;X.pwSave={};Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0){X.pwSave[k]=X.store[k];delete X.store[k];}});
    X.store[X.pre+'co/p_s']={data:{id:'p_s',title:'Wider pantry',amountC:120000,kind:'change',status:'sent',no:7,rev:1,verifiedRev:1,verifiedTotal:120000},byUid:'uB',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/p_a']={data:{id:'p_a',title:'Porch light',amountC:9000,kind:'change',status:'approved',no:6,rev:1},byUid:'uH',at:'__TS__',appV:'x'};
    X.store[X.pre+'co/p_w']={data:{id:'p_w',title:'Skylight',amountC:30000,kind:'change',status:'withdrawn',no:8,rev:1},byUid:'uB',at:'__TS__',appV:'x'};
    X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};COH._err={};COH._open=null;
    _clientMoneyOpen=false;clientTab='home';renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const PW0=J("document.getElementById('clBody').innerHTML");
  t('2.506.0: Home lists the waiting change order under Still open with "Needs your OK" (Selections never opened)',PW0.indexOf('CO-007 \u00b7 Wider pantry')>=0&&PW0.indexOf("COH.openDetail('p_s')")>=0&&PW0.indexOf('Needs your OK')>=0,PW0.slice(0,600));
  t('2.506.0: Home does not list approved or withdrawn change orders',PW0.indexOf('Porch light')<0&&PW0.indexOf('Skylight')<0);
  $2("clientGo('specs');true");
  const PW1=J("document.getElementById('clBody').innerHTML");
  t('2.506.0: Upgrades & payments folded shows the waiting change order (and only that one)',PW1.indexOf('CO-007 \u00b7 Wider pantry')>=0&&PW1.indexOf('Porch light')<0&&PW1.indexOf('Skylight')<0,PW1.slice(-800));
  $2("openClientMoney();true");
  const PW2=J("document.getElementById('clBody').innerHTML");
  t('2.506.0: the open money card is unchanged: waiting once, approved, and closed folded',(PW2.split('CO-007 \u00b7 Wider pantry').length-1)===1&&PW2.indexOf('CO-006 \u00b7 Porch light')>=0&&PW2.indexOf('Closed (1)')>=0,PW2.slice(-900));
  $2("COH.openDetail('p_s');true");
  t('2.506.0: tapping it opens the change order with Approve and sign',J("document.getElementById('infoScrim').innerHTML").indexOf("COH.approve('p_s')")>=0&&J("document.getElementById('infoScrim').textContent").indexOf('Approve and sign')>=0);
  $2(`(function(){var X=__co;COH._open=null;closeInfo();_clientMoneyOpen=false;clientTab='home';Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0)delete X.store[k];});Object.keys(X.pwSave).forEach(function(k){X.store[k]=X.pwSave[k];});delete X.pwSave;COH._unsub={};COH._rows={};COH._err={};X.fire();return true;})()`);await sleep(20);
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  t('2.497.0: a builder can still print a change order waiting on the homeowner',J("CO.printOpen(P(),CO.row(String(P().id),'d_c'))")===true&&J("document.getElementById('invPrintView').textContent").indexOf('Extra bath')>=0);$2("closePrintPreview();true");
  /* 2.507.0: Home top summary counts waiting change orders and invoices that need the homeowner (Peter 11/17) */
  $2(`(function(){var p=P();var X=__co;
    X.smSave={sels:p.selections,invs:p.invoices,items:p.items,sess:state.session,role:X.role,uid:Sync.uid};
    X.smCo={};Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0){X.smCo[k]=X.store[k];delete X.store[k];}});
    p.selections=[];p.invoices=[];p.items=[];
    X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};
    COH._unsub={};COH._rows={};COH._err={};COH._open=null;_clientMoneyOpen=false;clientTab='home';
    return true;})()`);
  $2(`(function(){var X=__co;X.store[X.pre+'co/s_w']={data:{id:'s_w',title:'Wider pantry',amountC:100,kind:'change',status:'sent',no:1,rev:1},byUid:'uB',at:'__TS__',appV:'x'};X.store[X.pre+'co/s_a']={data:{id:'s_a',title:'Porch light',amountC:100,kind:'change',status:'approved',no:2,rev:1},byUid:'uH',at:'__TS__',appV:'x'};X.fire();COH._unsub={};COH._rows={};COH._err={};renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const SM1=J("document.getElementById('clBody').innerHTML");
  t('2.507.0: only a waiting change order — Home says "One thing still needs you", not All clear',SM1.indexOf('One thing still needs you')>=0&&SM1.indexOf('All clear on this house')<0,SM1.slice(0,500));
  $2(`(function(){var X=__co;P().invoices=[{id:'s_inv',no:'INV-009',title:'Tile',status:'sent',total:100,payments:[]}];
    Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0)delete X.store[k];});
    COH._unsub={};COH._rows={};COH._err={};X.fire();renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const SM2=J("document.getElementById('clBody').innerHTML");
  t('2.507.0: only an invoice awaiting the homeowner — Home says "One thing still needs you", not All clear',SM2.indexOf('One thing still needs you')>=0&&SM2.indexOf('All clear on this house')<0,SM2.slice(0,500));
  $2(`(function(){var X=__co;X.store[X.pre+'co/s_w']={data:{id:'s_w',title:'Wider pantry',amountC:100,kind:'change',status:'sent',no:1,rev:1},byUid:'uB',at:'__TS__',appV:'x'};X.fire();COH._unsub={};COH._rows={};COH._err={};renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const SM3=J("document.getElementById('clBody').innerHTML");
  t('2.507.0: a waiting change order and an invoice awaiting OK — Home says "2 still need you"',SM3.indexOf('2 still need you')>=0&&SM3.indexOf('All clear on this house')<0,SM3.slice(0,500));
  $2(`(function(){var X=__co;P().invoices=[{id:'s_paid',no:'INV-010',title:'Paid one',status:'sent',total:100,payments:[{id:'pp',amount:100}]}];
    Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0)delete X.store[k];});
    X.store[X.pre+'co/s_a']={data:{id:'s_a',title:'Porch light',amountC:100,kind:'change',status:'approved',no:2,rev:1},byUid:'uH',at:'__TS__',appV:'x'};
    X.fire();COH._unsub={};COH._rows={};COH._err={};renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const SM4=J("document.getElementById('clBody').innerHTML");
  t('2.507.0: an approved change order and a paid invoice do not count — Home says All clear',SM4.indexOf('All clear on this house')>=0&&SM4.indexOf('still need')<0,SM4.slice(0,500));
  $2(`(function(){var yesterday=(function(){var d=new Date();d.setDate(d.getDate()-1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');})();
    P().invoices=[
      {id:'s_over',no:'INV-014',title:'Overdue',status:'sent',total:80,due:yesterday,payments:[]},
      {id:'s_appr',no:'INV-011',title:'Approved unpaid',status:'approved',total:50,payments:[]},
      {id:'s_draft',no:'',title:'Draft',status:'draft',total:20,payments:[]},
      {id:'s_void',no:'INV-012',title:'Void',status:'void',total:20,payments:[]},
      {id:'s_part',no:'INV-013',title:'Partial',status:'sent',total:100,payments:[{id:'p2',amount:40}]}
    ];
    var X=__co;Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0)delete X.store[k];});
    X.fire();COH._unsub={};COH._rows={};COH._err={};renderClient();return true;})()`);
  await sleep(40);$2("renderClient();true");
  const SM5=J("document.getElementById('clBody').innerHTML");
  t('2.507.0: an overdue unpaid invoice counts; approved, draft, void, and partial do not',SM5.indexOf('One thing still needs you')>=0&&SM5.indexOf('All clear on this house')<0&&SM5.indexOf('2 still need you')<0,SM5.slice(0,500));
  $2(`(function(){var p=P();var X=__co;var s=X.smSave;
    p.selections=s.sels;p.invoices=s.invs;p.items=s.items;state.session=s.sess;X.role=s.role;Sync.uid=s.uid;
    Object.keys(X.store).forEach(function(k){if(k.indexOf(X.pre+'co/')===0)delete X.store[k];});
    Object.keys(X.smCo).forEach(function(k){X.store[k]=X.smCo[k];});
    delete X.smSave;delete X.smCo;COH._unsub={};COH._rows={};COH._err={};COH._open=null;X.fire();return true;})()`);await sleep(20);
  /* ---------- 3c-2: money history screens (M-9), read-only ---------- */
  $2(`(function(){var X=__co;var H=X.pre+'hist/';
    X.store[H+'e1_0']={kind:'sent',ref:'d_a',refType:'co',no:52,rev:1,amountC:250000,by:'uB',byName:'Dean Walsh',at:1000,seq:0};
    X.store[H+'e2_0']={kind:'opened',ref:'d_a',refType:'co',no:52,rev:1,by:'uH',byName:'Ana Ruiz',at:2000,seq:0};
    X.store[H+'e3_0']={kind:'approved',ref:'d_a',refType:'co',no:52,rev:1,amountC:250000,via:'app',signedName:'Ana Ruiz',sentence:'This adds $2,500.00 to your contract.',by:'uH',byName:'Ana Ruiz',at:3000,seq:0};
    X.store[H+'e4_0']={kind:'paid',ref:'i9',refType:'inv',no:'INV-009',amountC:50000,by:'uB',byName:'Dean Walsh',at:4000,seq:0};
    X.store[H+'e4_1']={kind:'payment',ref:'i9',refType:'inv',amountC:50000,by:'uB',byName:'Dean Walsh',at:4000,seq:1};
    X.store[H+'e5_0']={kind:'sent',ref:'d_c',refType:'co',no:54,rev:1,amountC:900000,by:'uB',byName:'Dean Walsh',at:5000,seq:0};
    X.writes.length=0;HIST._rows={};HIST._unsub={};HIST._err={};return true;})()`);
  $2("PaperTrail.on=false;HIST._unsub={};true");
  const HS0=J(`(function(){var X=__co;var n=X.subs.length;var ch=null;var oc=window.openChoice;window.openChoice=function(x){ch=x.items.map(function(i){return i.label;});};moneyMore();window.openChoice=oc;HIST.open(P());return {menu:ch.indexOf('History')>=0,subs:X.subs.length-n,allowed:HIST.allowed(P())};})()`);
  t('3c-2: switch off: no History entry, no listener on hist',!HS0.menu&&HS0.subs===0&&!HS0.allowed,JSON.stringify(HS0));
  $2("PaperTrail.on=true;true");
  const HS1=J(`(function(){var ch=null;var oc=window.openChoice;window.openChoice=function(x){ch=x.items.map(function(i){return i.label;});};moneyMore();window.openChoice=oc;return ch.indexOf('History')>=0;})()`);
  t('3c-2: switch on: Money has a History entry for the builder',HS1===true);
  $2("canGate=function(){return false;};true");const HS1b=J("HIST.allowed(P())");$2("canGate=function(){return true;};true");
  t('3c-2: a builder without money access gets no history',HS1b===false);
  $2("HIST.open(P());true");await sleep(30);
  t('3c-2: History listens to sites/<id>/hist only',J("__co.subs.some(function(s){return s.p===__co.pre+'hist';})"));
  const HS2=J("document.getElementById('infoScrim').textContent");
  const iS=HS2.indexOf('CO-054 \u00b7 Sent'),iA=HS2.indexOf('CO-052 \u00b7 Approved'),iO=HS2.indexOf('CO-052 \u00b7 Opened');
  t('3c-2: the History screen lists every line, newest first, with who',iS>=0&&iA>iS&&iO>iA&&HS2.indexOf('INV-009 \u00b7 Paid')>=0&&HS2.indexOf('Payment recorded')>=0&&HS2.indexOf('Ana Ruiz')>=0,HS2.slice(0,400));
  t('3c-2: an approved line shows who signed and the exact sentence',HS2.indexOf('signed by Ana Ruiz')>=0&&HS2.indexOf('This adds $2,500.00 to your contract.')>=0);
  t('3c-2: lines in the same event keep their order (seq)',J("HIST.list(P().id).map(function(r){return r.id;}).join(',')").indexOf('e4_0,e4_1')>=0);
  $2("HIST.close();CO._edit=null;CO.openView('d_a');true");
  const HS3=J("document.getElementById('infoScrim').textContent");
  t('3c-2: the change order shows only its own history lines',HS3.indexOf('History')>=0&&HS3.indexOf('Approved \u00b7 signed by Ana Ruiz')>=0&&HS3.indexOf('Opened')>=0&&HS3.indexOf('INV-009')<0&&HS3.indexOf('Payment recorded')<0,HS3.slice(0,400));
  $2(`(function(){var X=__co;X.store[X.pre+'hist/e6_0']={kind:'changed',ref:'d_a',refType:'co',no:52,rev:2,amountC:260000,by:'uB',byName:'Dean Walsh',at:6000,seq:0};X.fire();return true;})()`);await sleep(20);
  t('3c-2: a new line shows up live on the open change order',J("document.getElementById('infoScrim').textContent").indexOf('Updated (revision 2)')>=0);
  t('3c-2: history writes nothing',J("__co.writes.length")===0);
  $2("CO._view=null;closeInfo();true");
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};return true;})()`);
  const HS4=J("clientCostsHTML(P()).ledger");await sleep(30);
  t('3c-2: the homeowner gets History on the money card',HS4.indexOf('HIST.open()')>=0&&J("HIST.allowed(P())")===true);
  /* 2.498.0: one History row on the money card that opens the full list */
  const HRW=J("(function(){var c=clientCostsHTML(P());return {l:c.ledger,i:c.invoices};})()");
  t('2.498.0: the homeowner money card has exactly one History row',(HRW.l+HRW.i).split('HIST.open()').length-1===1&&HRW.i.indexOf('HIST.open()')<0,JSON.stringify(HRW).slice(0,300));
  t('2.498.0: the History row says payments, credits, charges and voids',HRW.l.indexOf('All payments, credits and charges')>=0,HRW.l.slice(-400));
  t('2.498.0: tapping the History row opens the full list',($2("HIST.open();true"),J("document.getElementById('infoScrim').textContent").indexOf('Payment recorded')>=0&&J("document.getElementById('infoScrim').textContent").indexOf('INV-009 · Paid')>=0));$2("HIST.close();true");
  $2("COH.openDetail('d_a');true");
  t('3c-2: the homeowner change order shows the same lines',J("document.getElementById('infoScrim').textContent").indexOf('Approved \u00b7 signed by Ana Ruiz')>=0);
  $2("COH.close();HIST.open(P());true");
  t('3c-2: the homeowner History screen matches the builder one',J("document.getElementById('infoScrim').textContent").indexOf('CO-054 \u00b7 Sent')>=0);
  $2("HIST.close();true");
  $2(`(function(){state.session={role:'sub',name:'Crew',auth:{uid:'uC'}};return true;})()`);
  t('3c-2: a crew session never gets history',J("HIST.allowed(P())")===false&&J("HIST.rowHTML(P())")==='');
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};HIST._open=null;return true;})()`);
  /* a denied read (published rules) shows a quiet note, no retry */
  $2(`(function(){var X=__co;HIST._rows={};HIST._unsub={};HIST._err={};var s=X.subs.filter(function(s){return s.p===X.pre+'hist';});s.forEach(function(x){x.eb&&x.eb({code:'permission-denied'});});return true;})()`);
  t('3c-2: a denied history read is recorded and not retried',J("(function(){var n=__co.subs.length;HIST._err[String(P().id)]='permission-denied';HIST.attach(P());return __co.subs.length===n;})()"));
  /* ---------- 3c-3: M-6 invoice number claims, Draft, invoice/payment history ---------- */
  const INVFILL=(lbl,amt)=>`invCompose();document.getElementById('invExLabel').value=${JSON.stringify(lbl)};document.getElementById('invExAmount').value=${JSON.stringify(amt)};true`;
  $2(`(function(){var X=__co;X.invClaims=true;Sync._pulled=Sync._pulled||{};Sync._pulled[X.pid]=Object.assign({},Sync._pulled[X.pid],{inv:true});X.writes.length=0;return true;})()`);
  $2("PaperTrail.on=false;true");
  const IV0=J(`(function(){var p=P();var nb=(p.invoices||[]).length;${INVFILL('Old path','100')};invSave(false);var v=p.invoices[p.invoices.length-1];return {no:v.no,st:v.status,w:__co.writes.filter(function(w){return w.indexOf('numbers/inv')>=0||w.indexOf('/inv/')>=0;}).length,n:p.invoices.length-nb,ok:InvNo.allowed(p),draft:invNoText({no:''})};})()`);
  t('A2: switch off: Send still goes through the claim (no number until the server takes it)',IV0.n===1&&IV0.no===''&&IV0.st==='draft'&&IV0.w===0,JSON.stringify(IV0));
  await $2("(async function(){await new Promise(function(r){setTimeout(r,40);});return true;})()");
  t('A2: switch off: ... then it is sent with a claimed number',J("(function(){var v=P().invoices.find(function(x){return x.title&&x.items&&x.items.some(function(i){return i.label==='Old path';});})||P().invoices.slice(-1)[0];return /^INV-[0-9]{3}$/.test(v.no)&&v.status==='sent'&&!!__co.store[__co.pre+'numbers/inv-'+(+v.no.slice(4))];})()")===true);
  $2("PaperTrail.on=true;true");
  t('3c-3: switch on: a draft shows "Draft" instead of a number',J("invNoText({no:''})")==='Draft'&&J("invNoText({no:'INV-004'})")==='INV-004');
  $2(INVFILL('Claimed one','250'));$2("invSave(true);true");
  const IV1=J("(function(){var p=P();var v=p.invoices[p.invoices.length-1];renderInvoices();return {st:v.status,no:v.no,html:document.getElementById('invBody').innerHTML.indexOf('Draft \u00b7 '+v.title)>=0};})()");
  t('3c-3: a saved draft has no number and the list says Draft',IV1.st==='draft'&&IV1.no===''&&IV1.html,JSON.stringify(IV1));
  $2(`(function(){__co.writes.length=0;var p=P();var v=p.invoices[p.invoices.length-1];invCompose(v.id);return true;})()`);
  const before=J("(function(){var m=0;P().invoices.forEach(function(v){var x=/INV-(\\d+)/.exec(v.no||'');if(x&&+x[1]>m)m=+x[1];});return m;})()");
  await $2("(async function(){invSave(false);await new Promise(function(r){setTimeout(r,30);});return true;})()");
  const IV2=J(`(function(){var X=__co;var p=P();var v=p.invoices.filter(function(x){return x.title&&x.title.length>=0;}).slice(-1)[0];var n=+(/INV-(\\d+)/.exec(v.no||'')||[0,0])[1];
    return {no:v.no,st:v.status,w:X.writes.slice(),claim:!!X.store[X.pre+'numbers/inv-'+n],rec:(X.store[X.pre+'inv/'+v.id]||{}).data,sh:(function(){try{var sh=Sync._shadow[X.pid];if(!sh)return 'no shadow';var op=diffSiteOps(sh,p).filter(function(o){return o.sub==='inv'&&o.id===v.id;})[0];return op?('op '+JSON.stringify(op.data).slice(0,60)+' vs '+String((sh.colls.inv||{})[v.id])+' '+_syncHash(JSON.stringify(op.data))):true;}catch(e){return 'err '+e.message;}})(),n:n};})()`);
  t('3c-3: Send claims the next number and writes the invoice in ONE batch',IV2.st==='sent'&&IV2.n===before+1&&IV2.claim&&IV2.w.length===2&&IV2.w.every(function(w){return / b\d+$/.test(w);})&&IV2.w[0].split(' b')[1]===IV2.w[1].split(' b')[1]&&IV2.rec&&IV2.rec.no===IV2.no&&IV2.rec.status==='sent',JSON.stringify(IV2));
  /* another phone already claimed the next number, and this phone's read of the claims is stale */
  $2(`(function(){var X=__co;var m=0;P().invoices.forEach(function(v){var x=/INV-(\\d+)/.exec(v.no||'');if(x&&+x[1]>m)m=+x[1];});X.store[X.pre+'numbers/inv-'+(m+1)]={kind:'inv',no:m+1,byUid:'uOther',at:'__TS__',appV:'x'};X.otherNo=m+1;X.stale(1);X.writes.length=0;return true;})()`);
  $2(INVFILL('Race','75'));
  await $2("(async function(){invSave(false);await new Promise(function(r){setTimeout(r,40);});return true;})()");
  const IV3=J("(function(){var v=P().invoices.slice(-1)[0];return {no:v.no,st:v.status,other:__co.otherNo};})()");IV3.err=J("InvNo._last||''");
  t('3c-3: two phones at once: a taken number is refused and this phone gets the next one',IV3.st==='sent'&&IV3.no==='INV-'+String(IV3.other+1).padStart(3,'0'),IV3.err+' '+JSON.stringify(IV3));
  /* the send fails (no signal): it stays a draft with no number */
  $2(`(function(){var X=__co;X.saved.batch=Sync.db.batch;Sync.db.batch=function(){return {set:function(){},commit:function(){var e=new Error('unavailable');e.code='unavailable';return Promise.reject(e);}};};X.writes.length=0;return true;})()`);
  $2(INVFILL('Offline','60'));
  await $2("(async function(){invSave(false);await new Promise(function(r){setTimeout(r,30);});return true;})()");
  const IV4=J("(function(){var v=P().invoices.slice(-1)[0];return {no:v.no,st:v.status};})()");
  $2("Sync.db.batch=__co.saved.batch;true");
  t('3c-3: a failed send stays a draft with no number',IV4.st==='draft'&&IV4.no==='',JSON.stringify(IV4));
  t('3c-3: Draft shows on the invoice page too',J("(function(){var p=P();var v=p.invoices.slice(-1)[0];return invDetailHTML(p,v,'builder').indexOf('Draft \u00b7 ')>=0;})()"));
  /* history lines on the invoice page and under each payment */
  $2(`(function(){var X=__co;var p=P();var v=p.invoices.filter(function(x){return x.status==='sent';}).slice(-1)[0];X.hinv=v.id;p.payments=p.payments||[];p.payments.push({id:'pmH',label:'Deposit',amount:500,date:'2026-10-01'});
    X.store[X.pre+'hist/i1_0']={kind:'sent',ref:v.id,refType:'inv',no:v.no,amountC:7500,by:'uB',byName:'Dean Walsh',at:7000,seq:0};
    X.store[X.pre+'hist/p1_0']={kind:'payment',ref:'pmH',refType:'pmt',amountC:50000,by:'uB',byName:'Dean Walsh',at:7100,seq:0};X.fire();return true;})()`);
  $2("HIST._rows={};HIST._unsub={};HIST._err={};openInvoiceDetail(P().id,__co.hinv,'builder');true");await sleep(30);
  const IV5=J("document.getElementById('infoScrim').textContent");
  t('3c-3: the invoice page shows its own history lines, live',IV5.indexOf('History')>=0&&IV5.indexOf('Sent')>=0&&IV5.indexOf('Payment recorded')<0,IV5.slice(0,300));
  const IV6=J("paymentsListHTML(P())");
  t('3c-3: each payment shows its own history line',IV6.indexOf('data-hist-ref="pmH"')>=0&&IV6.indexOf('Payment recorded')>=0&&IV6.indexOf('Sent')<0,IV6.slice(0,300));
  $2("PaperTrail.on=false;true");
  t('3c-3: switch off: no history on invoice or payment pages',J("(function(){var p=P();var v=p.invoices.filter(function(x){return x.id===__co.hinv;})[0];return invDetailHTML(p,v,'builder').indexOf('hist-slot')<0&&paymentsListHTML(p).indexOf('hist-slot')<0;})()"));
  $2("PaperTrail.on=true;closeInfo();__co.invClaims=false;P().payments=P().payments.filter(function(x){return x.id!=='pmH';});true");
  /* ---------- 3c-4: M-18 Something's wrong ---------- */
  $2(`(function(){window.__pr=null;__co.saved.op=window.openPrompt;window.openPrompt=function(o){window.__pr=o;};__co.writes.length=0;FLAGS._rows={};FLAGS._unsub={};FLAGS._err={};return true;})()`);
  const FLW=()=>J("__co.writes.filter(function(w){return w.indexOf('/flags/')>=0;}).length");
  const FLDOCS=()=>J("Object.keys(__co.store).filter(function(k){return k.indexOf(__co.pre+'flags/')===0;}).map(function(k){return Object.assign({id:k.split('/').pop()},__co.store[k]);})");
  $2("PaperTrail.on=false;CO._edit=null;CO._view=null;true");
  const FS0=J("(function(){var p=P();return {co:CO.viewHTML(CO.row(String(p.id),'d_a')).indexOf('flag-slot')>=0,pay:paymentsListHTML(p).indexOf('flag-slot')>=0,ok:FLAGS.allowed(p)};})()");
  await $2("FLAGS.write(P(),{kind:'flag',targetType:'co',targetId:'d_a',note:'x'})");
  t('3c-4: switch off: no Something\u2019s wrong anywhere and no write',!FS0.co&&!FS0.pay&&!FS0.ok&&FLW()===0,JSON.stringify(FS0));
  $2("PaperTrail.on=true;CO.openView('d_a');true");await sleep(30);
  t('3c-4: the builder sees Something\u2019s wrong on a change order',J("document.getElementById('infoScrim').innerHTML").indexOf("FLAGS.raise(")>=0);
  $2("FLAGS.raise(String(P().id),'co','d_a');true");
  await $2("(async function(){window.__pr.onOk('   ');await new Promise(function(r){setTimeout(r,10);});return true;})()");
  t('3c-4: an empty note sends nothing',FLW()===0);
  const fAmt0=J("__co.store[__co.pre+'co/d_a'].data.amountC");
  $2("FLAGS.raise(String(P().id),'co','d_a');true");
  await $2("(async function(){window.__pr.onOk('Wrong room on the drawing');await new Promise(function(r){setTimeout(r,30);});return true;})()");
  const FD1=FLDOCS();
  t('3c-4: one flag doc, exactly the A1 shape (who, server time, note, target)',FD1.length===1&&FD1[0].kind==='flag'&&FD1[0].targetType==='co'&&FD1[0].targetId==='d_a'&&FD1[0].note==='Wrong room on the drawing'&&FD1[0].byUid==='uB'&&FD1[0].at==='__TS__'&&!!FD1[0].appV&&!('ref' in FD1[0]),JSON.stringify(FD1));
  t('3c-4: a flag changes no amount',J("__co.store[__co.pre+'co/d_a'].data.amountC")===fAmt0);
  await sleep(20);
  const FS1=J("document.getElementById('infoScrim').innerHTML");
  t('3c-4: the item shows Question open with the note, live',FS1.indexOf('Question open: Wrong room on the drawing')>=0&&FS1.indexOf('Mark resolved')>=0&&FS1.indexOf('FLAGS.raise(')<0,FS1.slice(0,200));
  $2("CO._view=null;closeInfo();true");
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};COH._unsub={};COH._rows={};clientCostsHTML(P());return true;})()`);await sleep(40);
  $2("COH.openDetail('d_a');true");await sleep(20);
  t('3c-4: the homeowner sees the same Question open',J("document.getElementById('infoScrim').textContent").indexOf('Question open: Wrong room on the drawing')>=0);
  const fFid=FD1[0].id;
  $2("FLAGS.resolve(String(P().id),'co','d_a','"+fFid+"');true");
  await $2("(async function(){window.__pr.onOk('Fixed on the new drawing');await new Promise(function(r){setTimeout(r,30);});return true;})()");
  const FD2=FLDOCS();const fRs=FD2.filter(function(d){return d.kind==='resolve';})[0]||{};const fOrig=FD2.filter(function(d){return d.id===fFid;})[0]||{};
  t('3c-4: resolving is a NEW entry naming the flag; the flag itself is untouched',FD2.length===2&&fRs.ref===fFid&&fRs.byUid==='uH'&&fRs.note==='Fixed on the new drawing'&&fOrig.kind==='flag'&&fOrig.note==='Wrong room on the drawing',JSON.stringify(FD2));
  await sleep(20);
  t('3c-4: after resolve the item offers Something\u2019s wrong again',J("document.getElementById('infoScrim').innerHTML").indexOf('FLAGS.raise(')>=0&&J("document.getElementById('infoScrim').textContent").indexOf('Question open')<0);
  $2("COH.close();true");
  $2(`(function(){state.session={role:'sub',name:'Crew',auth:{uid:'uC'}};return true;})()`);
  t('3c-4: crews never get it',J("FLAGS.allowed(P())")===false&&J("FLAGS.slotHTML(P(),'co','d_a')")==='');
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  t('3c-4: invoices (not drafts) and payments get the link',J("(function(){var p=P();var s=(p.invoices||[]).filter(function(v){return v.status==='sent';})[0];var d=(p.invoices||[]).filter(function(v){return v.status==='draft';})[0];p.payments=p.payments||[];p.payments.push({id:'pmF',label:'Deposit',amount:5,date:'2026-10-01'});var ok=(!s||invDetailHTML(p,s,'builder').indexOf('data-flag-type=\"inv\"')>=0)&&(!d||invDetailHTML(p,d,'builder').indexOf('flag-slot')<0)&&paymentsListHTML(p).indexOf('data-flag-id=\"pmF\"')>=0;p.payments=p.payments.filter(function(x){return x.id!=='pmF';});return ok;})()"));
  t('3c-4: the history names flag lines',J("HIST.what({kind:'flagged'})")==='Something\u2019s wrong'&&J("HIST.what({kind:'flag_resolved'})")==='Resolved');
  $2("window.openPrompt=__co.saved.op;true");
  /* ---------- 3c-5: Past houses (homeowner, read-only) ---------- */
  $2(`(function(){var X=__co;PAST._sites={};PAST._data={};PAST._err={};
    var P1='sites/past1/';X.store[P1+'inv/iv1']={data:{id:'iv1',no:'INV-007',title:'Cabinets',total:4200,status:'paid',items:[{label:'Upper cabinets',amount:4200}],payments:[{amount:4200,date:'2026-05-01'}]},updatedAt:1};
    X.store[P1+'inv/iv2']={data:{id:'iv2',no:'',title:'Never sent',total:10,status:'draft',items:[]},updatedAt:1};
    X.store[P1+'co/c9']={data:{id:'c9',no:9,title:'Pantry door',amountC:65000,kind:'change',status:'approved',sentence:'This adds $650.00 to your contract.',decidedName:'Ana Ruiz'},updatedAt:1};
    X.store[P1+'pmts/pm1']={data:{id:'pm1',label:'Deposit',amount:1000,date:'2026-04-01'},updatedAt:1};
    X.store[P1+'hist/h1_0']={kind:'approved',ref:'c9',refType:'co',no:9,amountC:65000,via:'app',signedName:'Ana Ruiz',sentence:'This adds $650.00 to your contract.',by:'uH',byName:'Ana Ruiz',at:5000,seq:0};
    X.writes.length=0;X.reads.length=0;return true;})()`);
  t('3c-5: the sync drops a tombstone but hands an archived one to Past houses first',SRC.indexOf("try{PAST.note(id,d,")>=0&&SRC.indexOf("try{PAST.note(id,d,")<SRC.indexOf("// tombstoned: drop everywhere")+400);
  $2(`(function(){PAST.note('past1',{meta:{deleted:true,archivedAt:1790000000000,retainUntil:2010000000000,street:'12 Elm St',members:{uH:'client',uB:'builder'}}},'uH');
    PAST.note('past2',{meta:{deleted:true,street:'No archive',members:{uH:'client'}}},'uH');
    PAST.note('past3',{meta:{deleted:true,archivedAt:1,street:'Builder only',members:{uB:'builder'}}},'uB');
    PAST.note('past4',{meta:{deleted:true,archivedAt:1,street:'Not mine',members:{uX:'client'}}},'uH');return true;})()`);
  t('3c-5: only archived houses where this person is the homeowner are kept',J("PAST.list().map(function(h){return h.id;}).join(',')")==='past1');
  $2(`(function(){var X=__co;X.role='client';Sync.uid='uH';state.session={role:'client',name:'Ana Ruiz',auth:{uid:'uH'}};return true;})()`);
  $2("PaperTrail.on=false;true");
  t('3c-5: switch off: no Past houses row',J("PAST.rowHTML()")===''&&J("PAST.allowed()")===false);
  $2("PaperTrail.on=true;true");
  t('3c-5: the homeowner gets a Past houses row (money card and the no-house screen)',J("PAST.rowHTML()").indexOf('Past houses')>=0&&J("clientCostsHTML(P()).invoices").indexOf('PAST.openList()')>=0);
  $2("PAST.openList();true");
  t('3c-5: the list names the house and how long it is kept',J("document.getElementById('infoScrim').textContent").indexOf('12 Elm St')>=0&&J("document.getElementById('infoScrim').textContent").indexOf('kept until')>=0);
  await $2("PAST.openHouse('past1')");await sleep(20);
  const PAH=J("document.getElementById('infoScrim').textContent");
  t('3c-5: the house shows its invoices (not drafts), change orders, payments and history',PAH.indexOf('INV-007')>=0&&PAH.indexOf('Never sent')<0&&PAH.indexOf('CO-009')>=0&&PAH.indexOf('Deposit')>=0&&PAH.indexOf('signed by Ana Ruiz')>=0,PAH.slice(0,300));
  t('3c-5: it reads only inv, pmts, co, hist of that house, and writes nothing',J("__co.writes.length")===0&&J("__co.reads.every(function(r){return /^sites\\/past1\\/(inv|pmts|co|hist)$/.test(r);})")&&J("__co.reads.length")===4,J("JSON.stringify(__co.reads)"));
  $2("PAST.download('past1');true");
  const PAT=J("PAST._lastDl||''");
  t('3c-5: Download these records gives one file with every invoice line, payment, change order and history line',PAT.indexOf('12 Elm St')>=0&&PAT.indexOf('INV-007')>=0&&PAT.indexOf('Upper cabinets')>=0&&PAT.indexOf('CO-009')>=0&&PAT.indexOf('This adds $650.00 to your contract.')>=0&&PAT.indexOf('Deposit')>=0&&PAT.indexOf('HISTORY')>=0&&PAT.indexOf('Never sent')<0,PAT.slice(0,200));
  t('3c-5: the change order line itself carries the signed sentence (not only the history)',PAT.split('\n').some(function(l){return l.indexOf('CO-009')===0&&l.indexOf('"This adds $650.00 to your contract."')>=0;}),PAT.split('\n').filter(function(l){return l.indexOf('CO-009')===0;}).join(' | ').slice(0,200));
  $2(`(function(){var X=__co;X.saved.pdb=Sync.db;var real=Sync.db;Sync.db={collection:function(c){return {doc:function(id){return {collection:function(cc){return {get:function(){var e=new Error('denied');e.code='permission-denied';return Promise.reject(e);},where:function(){return this;}};}};}};},batch:real.batch};PAST._data={};return true;})()`);
  await $2("PAST.openHouse('past1')");await sleep(20);
  t('3c-5: a refused read says the records are not available (no crash)',J("document.getElementById('infoScrim').textContent").indexOf('not available right now')>=0);
  $2("Sync.db=__co.saved.pdb;closeInfo();true");
  $2(`(function(){var X=__co;X.role='builder';Sync.uid='uB';state.session={role:'builder',name:'Dean Walsh',auth:{uid:'uB'}};return true;})()`);
  t('3c-5: builders never get Past houses',J("PAST.allowed()")===false&&J("PAST.rowHTML()")==='');
  $2("PAST._sites={};PAST._data={};true");
  /* ---------- 2.483.0: G6 words, Something's wrong on selection prices (server parts in functions/*.test.js) ---------- */
  t('G6: the history line for a deleted draft reads Draft deleted',J("HIST.what({kind:'draft_deleted'})")==='Draft deleted');
  t('2.483.0: the homeowner gets Something\u2019s wrong under a selection price (or allowance line)',SRC.indexOf("${(m||al)?FLAGS.slotHTML(p,'sel',s.id):''}")>=0);
  t('2.483.0: the builder gets it under a priced selection, without opening the edit sheet',SRC.indexOf(`\${m?'<div onclick="event.stopPropagation()">'+FLAGS.slotHTML(P(),'sel',s.id)+'</div>':''}`)>=0);
  t('2.483.0: a flag on a selection uses the sel target the rules and server accept',J("(function(){var h=FLAGS.innerHTML(P(),'sel','77');return h.indexOf(\"FLAGS.raise(\")>=0&&h.indexOf(\"'sel','77'\")>=0;})()")===true);
  /* ---------- 2.482.0: tell the other side (G1-G3) ---------- */
  const NDIFF=(pv,nx)=>J("JSON.stringify(Notify.diffs("+JSON.stringify(pv)+","+JSON.stringify(nx)+",'12 Elm'))");
  const iv0={id:'iq1',no:'INV-007',title:'Draw 2',status:'sent',total:250,items:[{label:'Tile',amount:250}],payments:[{id:'pq1',amount:100}]};
  const ivx=o=>Object.assign(JSON.parse(JSON.stringify(iv0)),o);
  const g1=JSON.parse(NDIFF({invoices:[iv0]},{invoices:[ivx({items:iv0.items.concat([{label:'Chipped tile',amount:-50,adj:true}]),total:200})]}));
  t('G1: a credit on a sent invoice gives the homeowner one notice that names it',g1.length===1&&g1[0].aud==='client'&&g1[0].title.indexOf('Credit added to your invoice')===0&&g1[0].body.indexOf('Chipped tile')>=0&&g1[0].body.indexOf('$50.00')>=0&&g1[0].body.indexOf('now $200.00')>=0,JSON.stringify(g1));
  const g1b=JSON.parse(NDIFF({invoices:[iv0]},{invoices:[ivx({items:iv0.items.concat([{label:'Extra trim',amount:80,adj:true}]),total:330})]}));
  t('G1: a charge says Charge added',g1b.length===1&&g1b[0].title.indexOf('Charge added to your invoice')===0,JSON.stringify(g1b));
  t('G1: the history line has words for credit_added and charge_added',J("HIST.what({kind:'credit_added'})")==='Credit added'&&J("HIST.what({kind:'charge_added'})")==='Charge added');
  const g2=JSON.parse(NDIFF({invoices:[iv0]},{invoices:[ivx({status:'void',voidedAt:5,voidReason:'Billed the wrong house'})]}));
  t('G2: a void tells the homeowner, with the reason',g2.length===1&&g2[0].aud==='client'&&g2[0].title.indexOf('Invoice canceled')===0&&g2[0].body.indexOf('Billed the wrong house')>=0,JSON.stringify(g2));
  t('G2: voiding a draft tells nobody',JSON.parse(NDIFF({invoices:[ivx({status:'draft'})]},{invoices:[ivx({status:'void',voidReason:'x'})]})).length===0);
  t('G2: the invoice page shows Void and the reason to both sides',['builder','client'].every(v=>J("(function(){var i="+JSON.stringify(ivx({status:'void',voidedAt:1791200000000,voidReason:'Billed the wrong house'}))+";return invDetailHTML(P(),i,'"+v+"');})()").indexOf('Billed the wrong house')>=0));
  const g3=JSON.parse(NDIFF({invoices:[iv0]},{invoices:[ivx({payments:[{id:'pq1',amount:100,voidedAt:5,voidReason:'Check bounced'}]})]}));
  t('G3: a payment voided on an invoice tells the homeowner, with the reason',g3.length===1&&g3[0].title.indexOf('Payment no longer counted')===0&&g3[0].body.indexOf('Check bounced')>=0&&g3[0].body.indexOf('INV-007')>=0,JSON.stringify(g3));
  const g3b=JSON.parse(NDIFF({payments:[{id:'pz',amount:2000,label:'Deposit'}]},{payments:[{id:'pz',amount:2000,label:'Deposit',voidedAt:6,voidReason:'Entered twice'}]}));
  t('G3: a payment voided on the payments list tells the homeowner',g3b.length===1&&g3b[0].aud==='client'&&g3b[0].body.indexOf('Entered twice')>=0&&g3b[0].body.indexOf('Deposit')>=0,JSON.stringify(g3b));
  t('G3: the notice snapshot carries payments and the pmts listener scans it',J("Array.isArray(Notify.snap({payments:[{id:'a',amount:1}]}).payments)")===true&&SRC.indexOf("if((c.sub==='pmts'||c.sub==='docs')&&changed&&_nv){try{Notify.scanMeta(_nv,p);}catch(e){}}")>=0);
  /* ---------- step 5: ready for Rules A2 (2.481.0); app side only, rules cases live in rulescheck.js ---------- */
  t('A2: the sync stamp carries the server time (M-7)',J("(function(){try{var s=Sync._stamp();return ('at' in s)&&typeof s.appV==='string'&&s.appV.split('.').length===3;}catch(e){return 'err '+e.message;}})()")===true);
  t('A2: every live money builder claims an invoice number, switch or not',SRC.indexOf("allowed(p){try{return !!(p&&typeof Sync")>=0&&SRC.indexOf("allowed(p){try{return !!(PaperTrail.on&&p")<0);
  t('A2: the homeowner approval is stamped first and falls back to the A1 shape',SRC.indexOf("byUid:String(Sync.uid),at:ts,appV:CO.appV(),tappedAt:at")>=0&&SRC.indexOf("if(!(e1&&e1.code==='permission-denied'))throw e1;return ref.set(base,{merge:true});")>=0);   /* 2.528.0: the same fallback, inside put() */
  t('A2: voiding an invoice asks why and keeps the reason',SRC.indexOf("inv.status='void';inv.voidedAt=Date.now();inv.voidReason=why;")>=0&&SRC.indexOf("if(!why){toast('Add a reason first.');return;}")>=0);
  t('A2: a credit or charge is never removed from a sent invoice',SRC.indexOf("const canAdj=false;")>=0);
  t('2.495.0: InvNo.send writes amountC on every item, totalC on the invoice, and updatedByUid on the initial batch.set',
    Array.isArray(IV2.rec&&IV2.rec.items)&&IV2.rec.items.length===1&&IV2.rec.items.every(function(it){return Number.isSafeInteger(it.amountC)&&it.amountC===Math.round(it.amount*100);})&&IV2.rec.totalC===25000&&J("(__co.store[__co.pre+'inv/'+P().invoices.filter(function(x){return x.no==="+JSON.stringify(IV2.no)+";})[0].id]||{}).updatedByUid")==='uB',
    JSON.stringify(IV2.rec));
  const A2HEAL=await $2(`(async function(){var p=P();var sid=String(p.id);var savedDb=Sync.db;var tries=0,payloads=[];
    var fakeRef={set:function(v){tries++;payloads.push(JSON.parse(JSON.stringify(v)));if(tries===1&&v.data&&v.data.items&&v.data.items[0]&&'amountC' in v.data.items[0]){var e=new Error('denied');e.code='permission-denied';return Promise.reject(e);}return Promise.resolve();},delete:function(){return Promise.resolve();}};
    var noopRef={set:function(){return Promise.resolve();},delete:function(){return Promise.resolve();}};
    Sync.db={collection:function(){return {doc:function(){return {set:function(){return Promise.resolve();},collection:function(sub){return {doc:function(did){return (sub==='inv'&&did==='inv_legacy_no_ac')?fakeRef:noopRef;}};}};}};}};
    try{
      p.invoices=p.invoices||[];
      p.invoices.push({id:'inv_legacy_no_ac',no:'INV-999',title:'Legacy',status:'void',voidedAt:123,voidReason:'Test',total:50,totalC:5000,items:[{label:'A2 Test',amount:50,amountC:5000},{label:'Adj',amount:-10,amountC:-1000,adj:true}],payments:[]});
      await Sync._pushOne(p);
      p.invoices=p.invoices.filter(function(x){return x.id!=='inv_legacy_no_ac';});
      if(Sync._shadow[sid]&&Sync._shadow[sid].colls&&Sync._shadow[sid].colls.inv)delete Sync._shadow[sid].colls.inv.inv_legacy_no_ac;
      return {tries:tries,firstHas:!!(payloads[0]&&'amountC' in payloads[0].data.items[0]),secondHas:payloads[1]?('amountC' in payloads[1].data.items[0]):true,adjHas:payloads[1]?payloads[1].data.items[1].amountC:null};
    }finally{Sync.db=savedDb;}})()`);
  t('2.495.0: Sync._pushOne heals a pre-2.495 sent invoice whose server items lacked amountC on permission-denied',
    A2HEAL&&A2HEAL.tries===2&&A2HEAL.firstHas===true&&A2HEAL.secondHas===false&&A2HEAL.adjHas===-1000,JSON.stringify(A2HEAL));
  $2(COEND);

  /* 2.508.0: a stored org the builder can't write falls back to a house org they can; denied pushes are not retried */
  $2(`(function(){
    window.__orgSaved={db:Sync.db,on:Sync.on,mode:Sync.mode,uid:Sync.uid,dev:Sync.deviceId,sess:state.session,proj:state.projects,warn:console.warn,
      modeLs:localStorage.getItem('plumb.mode'),oid:localStorage.getItem('plumb.orgId'),oat:localStorage.getItem('plumb.orgAt'),
      unsub:Org._unsub,timer:Org._timer,tries:Org._tries,denied:Org._pushDenied,cache:Org._cache};
    return true;})()`);
  const ORGRUN=`(async function(opts){
    var XB='xB21QZOigOQqfXt5RdtWnxH8x5i1',HT='HTJjJ1CzR6dlMWavDrVqnEE9yax1';
    var gets=[],sets=[],updates=[],warns=[],store=opts.store||{},denySet=!!opts.denySet;
    function denied(){var e=new Error('Missing or insufficient permissions');e.code='permission-denied';return e;}
    var db={collection:function(c){return {doc:function(id){return {
      get:function(){gets.push(c+'/'+id);if(c!=='orgs')return Promise.resolve({exists:false,data:function(){return null;}});
        var v=store[id];if(v==='denied')return Promise.reject(denied());
        if(!v)return Promise.resolve({exists:false,data:function(){return null;}});
        return Promise.resolve({exists:true,data:function(){return JSON.parse(JSON.stringify(v));}});},
      set:function(data){sets.push({id:id,data:data});if(denySet||store[id]==='denied')return Promise.reject(denied());
        store[id]=JSON.parse(JSON.stringify(data));return Promise.resolve();},
      update:function(data){updates.push({id:id,data:JSON.parse(JSON.stringify(data))});if(denySet||store[id]==='denied')return Promise.reject(denied());
        store[id]=Object.assign({},store[id]||{},JSON.parse(JSON.stringify(data)));return Promise.resolve();},
      onSnapshot:function(ok,err){var v=store[id];if(v==='denied'){if(err)err(denied());return function(){};}
        if(ok&&v)ok({exists:true,data:function(){return JSON.parse(JSON.stringify(v));}});return function(){};}
        };
      }};
    }};
    Org._unsub=null;if(Org._timer){clearTimeout(Org._timer);Org._timer=null;}
    console.warn=function(){warns.push(Array.prototype.slice.call(arguments).map(String).join(' '));};
    localStorage.setItem('plumb.mode','real');
    if(opts.oid===null||opts.oid==='')localStorage.removeItem('plumb.orgId');
    else localStorage.setItem('plumb.orgId',opts.oid);
    Sync.on=true;Sync.mode='live';Sync.db=db;Sync.uid=XB;Sync.deviceId='devQA';Sync.unsub=Sync.unsub||[];
    state.session={role:'builder',name:'Builder',auth:{uid:XB}};
    state.projects=opts.houses;
    var boot=Org.init();if(boot&&boot.then)await boot;
    if(opts.after)await opts.after();
    if(Org._timer){clearTimeout(Org._timer);Org._timer=null;}
    return {id:localStorage.getItem('plumb.orgId'),gets:gets.slice(),sets:sets.map(function(s){return s.id;}),warns:warns.slice(),denied:!!Org._pushDenied,getsN:gets.length,
      setData:sets.map(function(s){return s.data;}),updates:updates};
  })`;
  const HOUSES=`[{id:'h1',org:'org_n2whnbxc',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}},{id:'h2',org:'org_n2whnbxc',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}},{id:'h3',org:'org_oj3y8gcy',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}}]`;
  const STORE_OK=`{org_z7n4fide:'denied',org_n2whnbxc:{id:'org_n2whnbxc',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder','HTJjJ1CzR6dlMWavDrVqnEE9yax1':'builder'}},org_oj3y8gcy:{id:'org_oj3y8gcy',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder','HTJjJ1CzR6dlMWavDrVqnEE9yax1':'builder'}}}`;
  const OG1=await $2(`(async function(){return JSON.stringify(await `+ORGRUN+`({oid:'org_z7n4fide',houses:`+HOUSES+`,store:`+STORE_OK+`}));})()`);
  const O1=JSON.parse(OG1);
  t('2.508.0: a stored denied org falls back to the majority house org the builder can write, and never pushes the denied id',O1.id==='org_n2whnbxc'&&O1.sets.indexOf('org_z7n4fide')<0&&!O1.warns.some(function(w){return /org push/.test(w);})&&O1.gets.filter(function(g){return g==='orgs/org_z7n4fide';}).length===1,JSON.stringify(O1));
  const OG2=await $2(`(async function(){
    var r=await `+ORGRUN+`({oid:'org_n2whnbxc',houses:`+HOUSES+`,store:`+STORE_OK+`,denySet:true,after:async function(){await new Promise(function(ok){setTimeout(ok,850);});await Org.push();await Org.push();Org.schedule();await new Promise(function(ok){setTimeout(ok,50);});}});
    return JSON.stringify(r);
  })()`);
  const O2=JSON.parse(OG2);
  t('2.508.0: a denied org push is attempted once, then not retried',O2.sets.length===1&&O2.sets[0]==='org_n2whnbxc'&&O2.denied===true&&O2.warns.filter(function(w){return /org push/.test(w);}).length===1,JSON.stringify(O2));
  const OG3=await $2(`(async function(){
    var houses=[{id:'h1',org:'org_n2whnbxc',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}},{id:'h2',org:'org_oj3y8gcy',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}},{id:'h3',org:'org_oj3y8gcy',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}},{id:'h4',org:'org_oj3y8gcy',members:{'xB21QZOigOQqfXt5RdtWnxH8x5i1':'builder'}}];
    return JSON.stringify(await `+ORGRUN+`({oid:'org_n2whnbxc',houses:houses,store:`+STORE_OK+`}));
  })()`);
  const O3=JSON.parse(OG3);
  t('2.508.0: a valid stored org is kept even when another house org is the majority',O3.id==='org_n2whnbxc',JSON.stringify(O3));
  const OG4=await $2(`(async function(){return JSON.stringify(await `+ORGRUN+`({oid:'',houses:`+HOUSES+`,store:`+STORE_OK+`}));})()`);
  const O4=JSON.parse(OG4);
  t('2.508.0: an empty stored org takes the first qualifying house org (majority, then id)',O4.id==='org_n2whnbxc',JSON.stringify(O4));
  /* 2.528.0: the company record has an owner. The owner writes it whole; a teammate changes only setup and team invites;
     a record from before 2.528.0 is claimed by the owner of one of its houses, naming that house. */
  const XBU='xB21QZOigOQqfXt5RdtWnxH8x5i1',HTU='HTJjJ1CzR6dlMWavDrVqnEE9yax1';
  const ORGP=(houses,store)=>`(async function(){return JSON.stringify(await `+ORGRUN+`({oid:'org_n2whnbxc',houses:`+houses+`,store:`+store+`,after:async function(){await Org.push();}}));})()`;
  const asPM=`{'${XBU}':{name:'Pat PM',rpRole:'pm'}}`;
  const H_OWN=`[{id:'h1',org:'org_n2whnbxc',members:{'${XBU}':'builder','${HTU}':'builder'}},{id:'h2',org:'org_n2whnbxc',members:{'${XBU}':'builder'}}]`;
  const H_PM=`[{id:'h1',org:'org_n2whnbxc',members:{'${XBU}':'builder','${HTU}':'builder'},memberInfo:${asPM}},{id:'h2',org:'org_n2whnbxc',members:{'${XBU}':'builder','${HTU}':'builder'},memberInfo:${asPM}}]`;
  const S_LEG=`{org_n2whnbxc:{id:'org_n2whnbxc',members:{'${XBU}':'builder','${HTU}':'builder'}}}`;
  const S_MINE=`{org_n2whnbxc:{id:'org_n2whnbxc',owner:'${XBU}',members:{'${XBU}':'builder','${HTU}':'builder'}}}`;
  const S_THEIRS=`{org_n2whnbxc:{id:'org_n2whnbxc',owner:'${HTU}',members:{'${XBU}':'builder','${HTU}':'builder'},prefs:{a:1}}}`;
  const O5=JSON.parse(await $2(ORGP(H_OWN,S_LEG)));
  t('2.528.0: the owner of a house claims a company record from before owners, naming that house',O5.updates.length===0&&O5.setData.length>=1&&O5.setData.every(function(d){return d.owner===XBU&&d.ownerSite==='h1'&&d.members[XBU]==='builder';}),JSON.stringify({s:O5.setData,u:O5.updates}).slice(0,300));
  const O6=JSON.parse(await $2(ORGP(H_OWN,S_MINE)));
  t('2.528.0: the owner writes the whole record (members and all), with no house named',O6.updates.length===0&&O6.setData.length>=1&&O6.setData.every(function(d){return d.owner===XBU&&!('ownerSite' in d)&&d.members[HTU]==='builder';}),JSON.stringify({s:O6.setData,u:O6.updates}).slice(0,300));
  const O7=JSON.parse(await $2(ORGP(H_PM,S_THEIRS)));
  t('2.528.0: a teammate never rewrites the record: one update with setup and team invites only (no members, no owner)',O7.setData.length===0&&O7.updates.length>=1&&O7.updates.every(function(u){return Object.keys(u.data).sort().join()==='prefs,teamInvites,updatedAt,updatedBy';}),JSON.stringify({s:O7.setData,u:O7.updates}).slice(0,300));
  const O8=JSON.parse(await $2(ORGP(H_PM,S_LEG)));
  t('2.528.0: a teammate on a record from before owners does not claim it',O8.setData.length===0&&O8.updates.length>=1&&O8.updates.every(function(u){return !('owner' in u.data)&&!('members' in u.data);}),JSON.stringify({s:O8.setData,u:O8.updates}).slice(0,300));
  $2(`(function(){var o=window.__orgSaved;if(!o)return true;
    Sync.db=o.db;Sync.on=o.on;Sync.mode=o.mode;Sync.uid=o.uid;Sync.deviceId=o.dev;state.session=o.sess;state.projects=o.proj;console.warn=o.warn;
    if(o.modeLs==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',o.modeLs);
    if(o.oid==null)localStorage.removeItem('plumb.orgId');else localStorage.setItem('plumb.orgId',o.oid);
    if(o.oat==null)localStorage.removeItem('plumb.orgAt');else localStorage.setItem('plumb.orgAt',o.oat);
    Org._unsub=o.unsub;Org._timer=o.timer;Org._tries=o.tries;Org._pushDenied=o.denied;Org._cache=o.cache||{};
    delete window.__orgSaved;return true;})()`);

  /* 2.509.0 (#1): a team code names a house the owner owns (the rules' proof); a non-owner gets no code */
  const TIRUN=`(async function(houses,uid,onServer){
    var saved={db:Sync.db,on:Sync.on,mode:Sync.mode,uid:Sync.uid,os:Sync._onServer,sess:state.session,proj:state.projects,ti:_teamInv,
      wp:window.writeInvitePreview,sc:window.showInviteCode,wc:window.watchClaims,toast:window.toast,modeLs:localStorage.getItem('plumb.mode'),tis:localStorage.getItem('plumb.teamInvites')};
    var sets=[],toasts=[];
    Sync.db={collection:function(c){return {doc:function(id){return {set:function(d){sets.push({c:c,id:id,d:JSON.parse(JSON.stringify(d))});return Promise.resolve();}};}};}};
    Sync.on=true;Sync.mode='live';Sync.uid=uid;Sync._onServer=onServer;Sync.lost=false;
    localStorage.setItem('plumb.mode','real');
    state.session={role:'builder',name:'B',auth:{uid:uid}};state.projects=houses;
    window.writeInvitePreview=function(){};window.showInviteCode=function(){};window.watchClaims=function(){};window.toast=function(m){toasts.push(String(m));};
    _teamInv={rpRole:'pm',gates:{moneyJob:true},setup:false,kind:'invite'};
    try{await mintTeamInvite();}catch(e){toasts.push('THROW '+e.message);}
    Sync.db=saved.db;Sync.on=saved.on;Sync.mode=saved.mode;Sync.uid=saved.uid;Sync._onServer=saved.os;state.session=saved.sess;state.projects=saved.proj;_teamInv=saved.ti;
    window.writeInvitePreview=saved.wp;window.showInviteCode=saved.sc;window.watchClaims=saved.wc;window.toast=saved.toast;
    if(saved.modeLs==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',saved.modeLs);
    if(saved.tis==null)localStorage.removeItem('plumb.teamInvites');else localStorage.setItem('plumb.teamInvites',saved.tis);
    return JSON.stringify({sets:sets,toasts:toasts});
  })`;
  const TI1=JSON.parse(await $2(`(async function(){return await `+TIRUN+`([{id:'hPm',members:{uO:'builder',uP:'builder'},memberInfo:{uO:{rpRole:'pm'}}},{id:'hOwn',members:{uO:'builder'},memberInfo:{}}],'uO',{hPm:true,hOwn:true});})()`));
  t('2.509.0: an owner\'s team code names a house the owner owns (no roster entry), not one they only help on',
    TI1.sets.length===1&&TI1.sets[0].c==='invites'&&TI1.sets[0].d.role==='team'&&TI1.sets[0].d.siteId==='hOwn'&&TI1.sets[0].d.createdBy==='uO',JSON.stringify(TI1));
  const TI2=JSON.parse(await $2(`(async function(){return await `+TIRUN+`([{id:'hR',members:{uO:'builder'},memberInfo:{uO:{rpRole:'owner',name:'O'}}}],'uO',{hR:true});})()`));
  t('2.509.0: rpRole owner on the roster counts as the owner',TI2.sets.length===1&&TI2.sets[0].d.siteId==='hR',JSON.stringify(TI2));
  const TI3=JSON.parse(await $2(`(async function(){return await `+TIRUN+`([{id:'hPm',members:{uO:'builder',uP:'builder'},memberInfo:{uP:{rpRole:'pm',gates:{moneyJob:true}}}},{id:'hCrew',members:{uO:'builder',uP:'sub'},memberInfo:{}}],'uP',{hPm:true,hCrew:true});})()`));
  t('2.509.0: a PM or a crew makes no team code (nothing is written, the owner-only note shows)',TI3.sets.length===0&&TI3.toasts.length===1&&TI3.toasts[0]===$('TEAM_INV_OWNER_ONLY'),JSON.stringify(TI3));
  const TI4=JSON.parse(await $2(`(async function(){return await `+TIRUN+`([{id:'hNew',members:{uO:'builder'},memberInfo:{}}],'uO',{});})()`));
  t('2.509.0: a house the server has not confirmed yet is not proof of ownership',TI4.sets.length===0,JSON.stringify(TI4));
  t('2.509.0: Invite a teammate shows for the owner only (the rules take team codes from the owner only)',
    $2("String(__renderPeople)").indexOf("canGate('people')||isOrgOwner()")<0&&$2("String(__renderPeople)").indexOf("isOrgOwner()?`<button class=\"add-sub-btn btn btn-secondary\" onclick=\"openTeamInvite({})\">")>=0);
  t('2.509.0: a refused homeowner or crew code says to ask the owner',$2("String(createInvite)").indexOf("permission-denied'?INV_MONEY_ONLY")>=0);

  /* 2.515.0: a homeowner on a house can't redeem a crew code for that house */
  const HORUN=`(async function(siteDoc,inv,code,member,uid){
    var saved={fb:window.firebase,fc:window.fbConfig,ew:window.emuWire,tr:window.trapError};
    var writes=[],errs=[];
    var mkDoc=function(path){return {get:function(){
        if(path==='invites/'+code)return Promise.resolve({exists:true,data:function(){return inv;}});
        if(path==='sites/'+inv.siteId){if(siteDoc==='denied')return Promise.reject({code:'permission-denied'});return Promise.resolve({exists:!!siteDoc,data:function(){return siteDoc;}});}
        return Promise.resolve({exists:false,data:function(){return null;}});},
      set:function(d){writes.push(['set',path]);return Promise.resolve();},
      collection:function(c){return {doc:function(id){return mkDoc(path+'/'+c+'/'+id);}};}};};
    var db={collection:function(c){return {doc:function(id){return mkDoc(c+'/'+id);}};},
      batch:function(){var w=[];return {update:function(r){w.push('update');},set:function(r){w.push('set');},commit:function(){writes.push(['batch'].concat(w));return Promise.resolve();}};}};
    window.firebase={apps:[1],firestore:function(){return db;},initializeApp:function(){}};
    window.fbConfig=function(){return {projectId:'x'};};window.emuWire=function(){};window.trapError=function(){};
    var prof={uid:uid||'h1',name:'Pat',email:'p@example.com',member:member};
    var m=null;try{m=await redeemInvite(code,prof,function(e){errs.push(String(e));});}catch(e){errs.push('THROW '+e.message);}
    window.firebase=saved.fb;window.fbConfig=saved.fc;window.emuWire=saved.ew;window.trapError=saved.tr;
    return JSON.stringify({m:m,writes:writes,errs:errs});
  })`;
  /* 2.514.0 (Beaumont): a crew already on a house can't redeem another crew's code */
  const CSRUN=`(async function(siteDoc,inv,code,member){
    var saved={fb:window.firebase,fc:window.fbConfig,ew:window.emuWire,tr:window.trapError};
    var writes=[],errs=[];
    var mkDoc=function(path){return {get:function(){
        if(path==='invites/'+code)return Promise.resolve({exists:true,data:function(){return inv;}});
        if(path==='sites/'+inv.siteId){if(siteDoc==='denied')return Promise.reject({code:'permission-denied'});return Promise.resolve({exists:!!siteDoc,data:function(){return siteDoc;}});}
        return Promise.resolve({exists:false,data:function(){return null;}});},
      set:function(d){writes.push(['set',path]);return Promise.resolve();},
      collection:function(c){return {doc:function(id){return mkDoc(path+'/'+c+'/'+id);}};}};};
    var db={collection:function(c){return {doc:function(id){return mkDoc(c+'/'+id);}};},
      batch:function(){var w=[];return {update:function(r){w.push('update');},set:function(r){w.push('set');},commit:function(){writes.push(['batch'].concat(w));return Promise.resolve();}};}};
    window.firebase={apps:[1],firestore:function(){return db;},initializeApp:function(){}};
    window.fbConfig=function(){return {projectId:'x'};};window.emuWire=function(){};window.trapError=function(){};
    var prof={uid:'cA',name:'typed',email:'a@example.com',member:member};
    var m=null;try{m=await redeemInvite(code,prof,function(e){errs.push(String(e));});}catch(e){errs.push('THROW '+e.message);}
    window.firebase=saved.fb;window.fbConfig=saved.fc;window.emuWire=saved.ew;window.trapError=saved.tr;
    return JSON.stringify({m:m,writes:writes,errs:errs});
  })`;
  const HOHOUSE=JSON.stringify({members:{own:'builder',h1:'client'},meta:{memberInfo:{own:{rpRole:'owner'},h1:{name:'Pat'}}}});
  const HOCREW=JSON.stringify({code:'PB-M',role:'sub',siteId:'h1',name:'Crew M',trade:'appl',createdBy:'own'});
  const HOC1=JSON.parse(await $2(`(async function(){return await `+HORUN+`(${HOHOUSE},${HOCREW},'PB-M',{code:'PB-HO',siteId:'h1',role:'client',name:'Pat'},'h1');})()`));
  t('2.515.0: a homeowner redeeming a crew code for their house is refused before anything is claimed',
    HOC1.m===false&&HOC1.writes.length===0&&HOC1.errs.length===1&&HOC1.errs[0]===$2('homeownerCrewMsg()'),JSON.stringify(HOC1));
  const HOC2=JSON.parse(await $2(`(async function(){return await `+HORUN+`(${HOHOUSE},${HOCREW},'PB-M',null,'cNew');})()`));
  t('2.515.0: a login that is not the homeowner still joins as crew',HOC2.m&&HOC2.m.name==='Crew M'&&HOC2.writes.length===1&&HOC2.errs.length===0,JSON.stringify(HOC2));
  const HOC3=JSON.parse(await $2(`(async function(){return await `+HORUN+`('denied',${HOCREW},'PB-M',{code:'PB-HO',siteId:'h1',role:'client',name:'Pat'},'h1');})()`));
  t('2.515.0: with no house read, the phone\'s own homeowner membership still refuses a crew code for that house',HOC3.m===false&&HOC3.writes.length===0&&HOC3.errs[0]===$2('homeownerCrewMsg()'),JSON.stringify(HOC3));
  const HOC4=JSON.parse(await $2(`(async function(){return await `+HORUN+`('denied',${HOCREW},'PB-M',{code:'PB-HO',siteId:'other',role:'client',name:'Pat'},'h1');})()`));
  t('2.515.0: a homeowner on a different house may still redeem a crew code when this house cannot be read',HOC4.m&&HOC4.m.name==='Crew M'&&HOC4.errs.length===0,JSON.stringify(HOC4));
  t('2.515.0: isHomeownerOn matches a client on the house and ignores a crew',
    $2("isHomeownerOn({members:{h:'client'}},'h')")===true
    &&$2("isHomeownerOn({members:{c:'sub'}},'c')")===false);
  const CSHOUSE=JSON.stringify({members:{own:'builder',cA:'sub'},meta:{memberInfo:{own:{rpRole:'owner'},cA:{name:'Crew A',trade:'appl'}},
    invites:[{code:'PB-A',role:'sub',subId:'s1',name:'Crew A',status:'joined',uid:'cA'},{code:'PB-M',role:'sub',subId:'s2',name:'Crew M',status:'open'}]}});
  const CSM=JSON.stringify({code:'PB-M',role:'sub',siteId:'h1',subId:'s2',name:'Crew M',trade:'appl',createdBy:'own'});
  const CS1=JSON.parse(await $2(`(async function(){return await `+CSRUN+`(${CSHOUSE},${CSM},'PB-M',{code:'PB-A',siteId:'h1',role:'sub',name:'Crew A',subId:'s1'});})()`));
  t('2.514.0: a crew on the house redeeming another crew\'s code is refused before anything is claimed, and keeps its own name',
    CS1.m===false&&CS1.writes.length===0&&CS1.errs.length===1&&CS1.errs[0]===$2("crewOtherSlotMsg('Crew A','Crew M')"),JSON.stringify(CS1));
  const CS2=JSON.parse(await $2(`(async function(){return await `+CSRUN+`(${CSHOUSE},Object.assign(${CSM},{code:'PB-A2',subId:'s1',name:'Crew A'}),'PB-A2',null);})()`));
  t('2.514.0: a new code for the same crew slot still joins (claimed once, roster slot kept)',
    CS2.m&&CS2.m.name==='Crew A'&&CS2.m.subId==='s1'&&CS2.writes.length===1&&CS2.writes[0][0]==='batch'&&CS2.errs.length===0,JSON.stringify(CS2));
  const CS3=JSON.parse(await $2(`(async function(){return await `+CSRUN+`('denied',${CSM},'PB-M',null);})()`));
  t('2.514.0: a crew not on the house yet (no read) joins as before',CS3.m&&CS3.m.name==='Crew M'&&CS3.errs.length===0,JSON.stringify(CS3));
  const CS4=JSON.parse(await $2(`(async function(){return await `+CSRUN+`('denied',${CSM},'PB-M',{code:'PB-A',siteId:'h1',role:'sub',name:'Crew A'});})()`));
  t('2.514.0: with no house read, the code this phone joined with still refuses another crew\'s code',CS4.m===false&&CS4.writes.length===0,JSON.stringify(CS4));
  const CS5=JSON.parse(await $2(`(async function(){return await `+CSRUN+`(${JSON.stringify({members:{own:'builder'},meta:{}})},${CSM},'PB-M',{code:'PB-A',siteId:'h1',role:'sub',name:'Crew A'});})()`));
  t('2.514.0: a crew taken off the house may take a new code',CS5.m&&CS5.m.name==='Crew M',JSON.stringify(CS5));
  t('2.514.0: the builder phone stamps the crew slot with the name',$2("String(approveClaim)").indexOf("p.memberInfo[uid].subId=String(inv.subId)")>=0);
  t('2.514.0: one test, same as the server: a stamped slot is the authority',
    $2("JSON.stringify(crewSlotClash({members:{c:'sub'},meta:{memberInfo:{c:{name:'A',subId:'s1'}}}},'c',{role:'sub',subId:'s2',name:'M',siteId:'h'},'X',null))")==='{"mine":"A"}'
    &&$2("crewSlotClash({members:{c:'sub'},meta:{memberInfo:{c:{name:'typed'}}}},'c',{role:'sub',subId:'s2',name:'M',siteId:'h'},'X',null)")===null);
  /* ════ 2.512.0 (batch 3): #5 documents by audience + invite codes off the house doc, #6 no drafts for the homeowner,
     #15 own notes, #18 owner-only delete, files fetched on demand. Same fake Firestore; filtered listeners see only what they ask for. ════ */
  const INFO3={uS:{name:'Timberline Framing'},uH:{name:'Ana Ruiz'},uP:{name:'Pat',rpRole:'pm',gates:{moneyJob:true}},uX:{name:'Sam',rpRole:'super'}};
  $2(`(function(){__F.srv={};__F.wheres=[];__F.applyWhere=true;var p=JSON.parse(JSON.stringify(__demo[1]));p.id='b3';p.invoices=[];p.street='9 Batch Three Rd';delete p.siteAccess;delete p.siteTeam;
    p.docs=[{n:'Contract.pdf',m:'Signed',k:'pdf',trade:'',aud:'team',fileId:'docT1',fileUrl:'https://firebasestorage.googleapis.com/v0/b/x/o/live%2Fsites%2Fb3%2Fdocs%2FdocT1?alt=media&token=t1'},
      {n:'Plans.pdf',m:'Rev C',k:'pdf',trade:'',aud:'all',fileId:'docA1'},
      {n:'Crew sheet.pdf',m:'',k:'pdf',trade:'plumb',fileId:'docS1'},
      {n:'Listed only.pdf',m:'',k:'pdf',trade:'',aud:'homeowner'}];
    p.invites=[{code:'HOME1',role:'client',siteId:'b3',status:'open',t:1},{code:'CREW1',role:'sub',siteId:'b3',subId:'1',name:'Timberline Framing',status:'open',t:2}];
    __F.seedOld(p,${JSON.stringify(MEM)},${JSON.stringify(INFO3)});
    var c=__F.site('b3').colls;c.inv={invD:{data:{id:'invD',title:'Draft',status:'draft',total:5,items:[]},updatedAt:1,updatedBy:'devOld'},invS:{data:{id:'invS',no:'INV-009',title:'Sent',status:'sent',total:7,items:[]},updatedAt:1,updatedBy:'devOld'}};
    c.items=c.items||{};c.items['901']={data:{id:901,cap:'Builder note',by:'You',area:'Whole House',t:1,share:true,see:['ho']},updatedAt:1,updatedBy:'devOld'};   /* 2.527.0: shared with the homeowner, so their phone reads it */
    return true;})()`);
  const HO3={role:'client',site:'b3',name:'Ana',auth:{uid:'uH'}},CR3={role:'subs',name:'Timberline Framing',auth:{uid:'uS'}};
  const b3=`(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return {w:__F.writes.length,docsAll:(p.docs||[]).map(function(d){return d.n;}).sort(),
    hoDocs:(p.docs||[]).filter(docAudClient).map(function(d){return d.n;}).sort(),crewDocs:(p.docs||[]).filter(docAudSub).map(function(d){return d.n;}).sort(),
    inv:(p.invoices||[]).map(function(v){return v.id;}).sort(),invites:(p.invites||[]).map(function(i){return i.code;}).sort(),
    wh:(__F.wheres||[]).filter(function(x){return x.sid==='b3';}).map(function(x){return x.sub+' '+x.f+' '+x.op+' '+[].concat(x.v).join('|');}).sort()};})()`;
  await phone('uH',HO3,'devH9');
  const ho1=J(b3);
  t('#5/#6 homeowner first on an old house: no writes, never a draft invoice, no invite code on the phone',ho1.w===0&&ho1.inv.join()==='invS'&&ho1.invites.length===0,JSON.stringify(ho1));
  t('#5 homeowner first: only homeowner and everyone documents show (the old list, filtered on the phone as before)',ho1.hoDocs.join()==='Listed only.pdf,Plans.pdf',JSON.stringify(ho1.hoDocs));
  t('#5/#6 the homeowner\'s listeners ask for exactly what the rules let them read',ho1.wh.indexOf('docs data.aud in homeowner|all')>=0&&ho1.wh.indexOf('inv data.status in sent|approved|paid|void')>=0&&!ho1.wh.some(function(x){return /^invs /.test(x);}),JSON.stringify(ho1.wh));
  $2("__F.wheres=[];true");
  await phone('uS',CR3,'devS9');
  const cr1=J(b3);
  t('#5 crew first on an old house: no writes, no invite code, crews and everyone documents only',cr1.w===0&&cr1.invites.length===0&&cr1.crewDocs.join()==='Crew sheet.pdf,Plans.pdf'&&cr1.wh.indexOf('docs data.aud in subs|all')>=0,JSON.stringify(cr1));
  await phone('uB',B,'devB9');
  const own=J(`(function(){var x=__F.srv.b3;var d=x.colls.docs||{},v=x.colls.invs||{};return {meta:Object.keys(x.doc.meta||{}),docs:Object.keys(d).map(function(k){return k+':'+d[k].data.aud;}).sort(),
    urls:Object.keys(d).filter(function(k){return 'fileUrl' in d[k].data;}),invs:Object.keys(v).sort(),
    listy:__F.writes.filter(function(w){var m=w.data&&w.data.meta;return m&&((Array.isArray(m.docs)&&m.docs.length)||(Array.isArray(m.invites)&&m.invites.length));}).length,
    phone:J2()};function J2(){var p=state.projects.find(function(y){return y.id==='b3';});return {docs:(p.docs||[]).length,invites:(p.invites||[]).length};}})()`);
  t('#5 the owner\'s phone copies every old document into docs/, each with its audience (no audience = crews, as before)',own.docs.length===4&&own.docs.indexOf('docT1:team')>=0&&own.docs.indexOf('docA1:all')>=0&&own.docs.indexOf('docS1:subs')>=0&&own.docs.some(function(k){return /^dn_.*:homeowner$/.test(k);}),JSON.stringify(own.docs));
  t('#5 no document record carries a saved download link',own.urls.length===0,JSON.stringify(own.urls));
  t('#5 invite codes copied into invs/',own.invs.join()==='CREW1,HOME1',JSON.stringify(own.invs));
  t('#5 then the house doc\'s old lists are removed (every member reads it)',own.meta.indexOf('docs')<0&&own.meta.indexOf('invites')<0,JSON.stringify(own.meta));
  t('#5 no house write from 2.512.0 carries a document or invite list',own.listy===0);
  t('#5 the owner keeps all four documents and both codes',own.phone.docs===4&&own.phone.invites===2,JSON.stringify(own.phone));
  $2("state.activeId='b3';true");
  const plansAt=J("P().docs.findIndex(function(d){return d.n==='Plans.pdf';})");
  $2("setDocAud("+plansAt+",'team');Sync._pushOne(P());true");   // all -> team
  await settle();
  t('#5 changing a document\'s audience changes its record',J("__F.srv.b3.colls.docs.docA1.data.aud")==='team');
  await phone('uH',HO3,'devH10');
  const ho2=J(b3);
  t('#5 homeowner after the move: only their documents reach the phone at all (team-only never does)',ho2.docsAll.join()==='Listed only.pdf'&&ho2.invites.length===0&&ho2.w===0,JSON.stringify(ho2));
  /* Doc delete: Delete on a document. Builders only, confirm first, the record goes for the team and stays gone. */
  const dd_ctIdx="P().docs.findIndex(function(d){return d.n==='Contract.pdf';})";
  await phone('uH',HO3,'devH12');
  const dd_dHo=J(`(function(){state.activeId='b3';var p=P();var n=(p.docs||[]).length;var r={can:canDeleteDoc(p)};
    var k=(p.docs||[])[0]?docKey(p.docs[0]):'x';deleteDoc('b3',k);r.same=(P().docs||[]).length===n;
    renderClient();r.btn=!!document.getElementById('docDelBtn');return r;})()`);
  await settle();
  t('doc delete: the homeowner can\'t delete a document (no Delete, deleteDoc refuses, nothing written)',dd_dHo.can===false&&dd_dHo.same&&!dd_dHo.btn&&W().length===0,JSON.stringify(dd_dHo));
  await phone('uS',CR3,'devS12');
  const dd_dCr=J(`(function(){state.activeId='b3';var p=P();var n=(p.docs||[]).length;var r={can:canDeleteDoc(p)};
    var k=(p.docs||[])[0]?docKey(p.docs[0]):'x';deleteDoc('b3',k);r.same=(P().docs||[]).length===n;return r;})()`);
  await settle();
  t('doc delete: a crew can\'t delete a document (deleteDoc refuses, nothing written)',dd_dCr.can===false&&dd_dCr.same&&W().length===0,JSON.stringify(dd_dCr));
  await phone('uB',B,'devB12');
  $2("state.activeId='b3';true");
  const dd_ds1=J(`(function(){var i=${dd_ctIdx};openDocSheet(i);var r={sheet:document.getElementById('infoScrim').classList.contains('show'),btn:!!document.getElementById('docDelBtn'),
    label:(document.getElementById('docDelBtn')||{}).textContent};askDeleteDoc(i);r.conf=document.getElementById('confirmScrim').classList.contains('show');
    r.title=document.getElementById('ocTitle').textContent;ocCancel();r.kept=${dd_ctIdx}>=0;return r;})()`);
  await settle();
  t('doc delete: a builder\'s document sheet has Delete; it asks first (title names the document); Cancel keeps it and writes nothing',
    dd_ds1.sheet&&dd_ds1.btn&&dd_ds1.label===J("DOC_DEL_WORDS.button")&&dd_ds1.conf&&dd_ds1.title==='Delete Contract.pdf?'&&dd_ds1.kept&&!W().some(function(x){return /\/docs\//.test(x.path);}),JSON.stringify(dd_ds1));
  /* the file: deleted when this person uploaded it, left otherwise (storage.rules: uploader only) */
  const dd_dsF=JSON.parse(await $2(`(async function(){var keep={lf:window.liveFiles,fs:window.firebase&&window.firebase.storage};var dels=[],up='uB';
    window.liveFiles=function(){return true;};window.firebase=window.firebase||{};window.firebase.storage=function(){return {ref:function(path){return {
      getMetadata:function(){return Promise.resolve({customMetadata:{uploader:up}});},delete:function(){dels.push(path);return Promise.resolve();}};}};};
    var r={};try{
      r.mine=await docFileGone(P(),{fileId:'docZ1',fileAud:'team'});
      up='uP';r.other=await docFileGone(P(),{fileId:'docZ2',fileAud:'subs'});
      up='';r.old=await docFileGone(P(),{fileId:'docZ3'});
      r.dels=dels.slice();
    }finally{window.liveFiles=keep.lf;if(keep.fs)window.firebase.storage=keep.fs;else delete window.firebase.storage;}
    return JSON.stringify(r);})()`));
  t('doc delete: the file goes only when this person uploaded it; another builder\'s or an unstamped file stays',dd_dsF.mine==='deleted'&&dd_dsF.other==='left'&&dd_dsF.old==='left'&&dd_dsF.dels.join()==='live/sites/b3/docs-team/docZ1',JSON.stringify(dd_dsF));
  const dd_dsQ=J(`(function(){var q=CloudFiles._q();q.push({kind:'docs-team',siteId:'b3',id:'docQ1',mode:'live',tries:0});CloudFiles._save(q);
    var a=CloudFiles.forget('docQ1');return {a:a,left:CloudFiles._q().some(function(e){return e.id==='docQ1';})};})()`);
  t('doc delete: a file still waiting to upload never goes up after its document is deleted',dd_dsQ.a===true&&dd_dsQ.left===false,JSON.stringify(dd_dsQ));
  await $2(`(async function(){askDeleteDoc(${dd_ctIdx});ocConfirm();await new Promise(function(r){setTimeout(r,30);});await Sync._pushOne(P());return true;})()`);await settle();
  const dd_ds2=J(`(function(){var d=__F.srv.b3.colls.docs||{};return {srv:!!d.docT1,phone:(P().docs||[]).some(function(x){return x.n==='Contract.pdf';}),
    others:Object.keys(d).length};})()`);
  t('doc delete: OK deletes it: off this phone, and the record is deleted on the server (the other documents stay)',!dd_ds2.srv&&!dd_ds2.phone&&dd_ds2.others===3,JSON.stringify(dd_ds2));
  await $2(`(async function(){await Sync._pushOne(P());return true;})()`);await settle();
  const dd_ds3=J(`(function(){var p=P();var re=Sync._legacyLists(p,'b3',{docs:[{n:'Contract.pdf',m:'Signed',k:'pdf',trade:'',aud:'team',fileId:'docT1'}]});
    var r={srv:!!(__F.srv.b3.colls.docs||{}).docT1,phone:(p.docs||[]).some(function(x){return x.n==='Contract.pdf';}),re:re,gone:Sync._isGone('b3','docs','docT1')};
    Sync._legacyLists(p,'b3',{});return r;})()`);
  t('doc delete: it does not come back: the next sync writes nothing back, and an old house-doc list cannot re-add it',!dd_ds3.srv&&!dd_ds3.phone&&dd_ds3.gone===true,JSON.stringify(dd_ds3));
  await phone('uP',PM,'devP12');
  const dd_ds4=J("(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return (p.docs||[]).map(function(d){return d.n;}).sort();})()");
  t('doc delete: a teammate builder\'s phone no longer has it',dd_ds4.length===3&&dd_ds4.indexOf('Contract.pdf')<0,JSON.stringify(dd_ds4));
  await phone('uH',HO3,'devH10');
  /* #15: notes */
  const n15=J(`(function(){var was=localStorage.getItem('plumb.mode');localStorage.setItem('plumb.mode','real');state.activeId='b3';var msgs=[],tw=window.toast;window.toast=function(m){msgs.push(String(m));};
    try{var it=Data.addItem({id:99301,cap:'Door scratch',area:'Whole House',t:Date.now()});var by=it.by;
      var b=Data.updateItem('b3',901,{cap:'changed by homeowner'});var bcap=P().items.find(function(i){return i.id===901;}).cap;
      Data.updateItem('b3',99301,{cap:'Door scratch, left side'});var own=P().items.find(function(i){return i.id===99301;}).cap;
      return {by:by,bcap:bcap,own:own,msgs:msgs};}
    finally{window.toast=tw;if(was==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',was);}})()`);
  t('#15 a homeowner\'s note is signed with the name the server stamped for them (the rule compares it)',n15.by==='Ana Ruiz',JSON.stringify(n15));
  t('#15 a homeowner cannot change the builder\'s note (placeholder words shown, nothing changes)',n15.bcap==='Builder note'&&n15.msgs.indexOf($('NOTE_EDIT_OWN_ONLY'))>=0,JSON.stringify(n15));
  t('#15 a homeowner changes their own note',n15.own==='Door scratch, left side');
  $2("Sync._pushOne(state.projects.find(function(x){return x.id==='b3';}));true");
  await settle();
  const n15s=J("(function(){var c=(__F.srv.b3.colls.items||{});var r=c['99301'];return {by:r&&r.data&&r.data.by,w:__F.writes.map(function(x){return x.path;}).slice(0,12)};})()");
  t('#15 the homeowner\'s note reached the server signed as them; the builder\'s note was never written',n15s.by==='Ana Ruiz'&&!W().some(function(x){return /b3\/items\/901$/.test(x.path);}),JSON.stringify(n15s));
  /* #18 */
  const d18=J(`(function(){var was=localStorage.getItem('plumb.mode');localStorage.setItem('plumb.mode','real');var su=Sync.uid;var msgs=[],tw=window.toast;window.toast=function(m){msgs.push(String(m));};
    try{var h={id:'h18',members:{uB:'builder',uP:'builder',uH:'client'},memberInfo:{uP:{rpRole:'pm',name:'Pat'}}};state.projects.push(h);
      Sync.uid='uP';var pm=canDeleteHouse(h);deleteSite('h18');var kept=state.projects.some(function(x){return x.id==='h18';})&&!h.deleted;
      Sync.uid='uB';var ow=canDeleteHouse(h);
      var h2={id:'h18b',members:{uB:'builder',uP:'builder'},memberInfo:{uP:{rpRole:'owner'}}};Sync.uid='uP';var ro=canDeleteHouse(h2);
      return {pm:pm,kept:kept,ow:ow,ro:ro,msgs:msgs};}
    finally{state.projects=state.projects.filter(function(x){return x.id!=='h18';});Sync.uid=su;window.toast=tw;if(was==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',was);}})()`);
  t('#18 a builder who is not the owner cannot delete the house (placeholder words, nothing marked deleted)',d18.pm===false&&d18.kept&&d18.msgs.indexOf($('HOUSE_DELETE_OWNER_ONLY'))>=0,JSON.stringify(d18));
  t('#18 the owner (no roster entry, or rpRole owner) can',d18.ow===true&&d18.ro===true);
  t('#18 Delete shows only for the owner in Edit houses',SRC.indexOf("(canDeleteHouse(p)?'<button class=\"btn btn-danger\" onclick=\"deleteSite(")>=0);
  /* #5 / #7: files */
  await phone('uB',B,'devB10');
  const f5=J(`(function(){var keep=CloudFiles._q();CloudFiles._save([]);var p=state.projects.find(function(x){return x.id==='b3';});
    var r={};CloudFiles.move('b3','docA1','all','team');r.q=CloudFiles._q();CloudFiles._save([]);
    var d=p.docs.find(function(x){return x.fileId==='docS1';});r.stamp=CloudFiles._stamp({kind:'docs-homeowner',id:'docS1',done:1});r.aud=d.fileAud;r.url=('fileUrl' in d);
    var it=p.items.find(function(i){return i.photoId;})||{};r.photo=it.photoId?CloudFiles._stamp({kind:'photos',id:it.photoId,done:1}):true;r.photoUrl=('photoUrl' in it)&&!!it.photoUrl&&!/token=/.test(it.photoUrl)?false:('photoUrl' in it);
    r.meta=CloudFiles._meta({type:'application/pdf'});r.path=CloudFiles.path({kind:'docs-subs',siteId:'b3',id:'doc_x'});
    r.dp=docPath('b3',{fileId:'docT1'})+' '+docPath('b3',{fileId:'docA1',fileAud:'all'});
    r.row=[docRow({n:'a',fileId:'f',fileUrl:'https://firebasestorage.googleapis.com/v0/b/x/o/a?token=1'}),docRow({n:'b',fileUrl:'https://example.com/b.pdf',aud:'team'})];
    CloudFiles._save(keep);return r;})()`);
  t('#5 an audience change queues a copy into the new folder and names the old copy to remove',f5.q.length===1&&f5.q[0].kind==='docs-team'&&f5.q[0].from==='live/sites/b3/docs-all/docA1',JSON.stringify(f5.q));
  t('#5 an uploaded document remembers its folder, never a download link',f5.stamp===true&&f5.aud==='homeowner'&&f5.url===false,JSON.stringify(f5));
  t('#5 files go to live/sites/<house>/docs-<audience>/<id>; old files keep the shared docs folder',f5.path==='live/sites/b3/docs-subs/doc_x'&&f5.dp==='live/sites/b3/docs/docT1 live/sites/b3/docs-all/docA1',f5.path+' '+f5.dp);
  t('#7 every upload names its uploader (the rules let only them replace or delete it)',f5.meta.customMetadata.uploader==='uB'&&f5.meta.contentType==='application/pdf',JSON.stringify(f5.meta));
  t('#5 a record never carries a storage download link; an outside link stays',!('fileUrl' in f5.row[0])&&f5.row[0].aud==='subs'&&f5.row[1].fileUrl==='https://example.com/b.pdf',JSON.stringify(f5.row));
  t('#5 no download link is written onto a record any more (photos and documents fetch one when shown)',SRC.indexOf('e.url=await ref.getDownloadURL()')<0&&SRC.indexOf('it.photoUrl=e.url')<0&&SRC.indexOf('d.fileUrl=e.url')<0&&$2("String(backfillPhotos)").indexOf("FileURL.get('live/sites/'")>=0&&$2("String(docFileUrl)").indexOf('FileURL.get(docPath(')>=0);
  t('#6 Past houses: the homeowner asks for sent invoices only',$2("String(PAST.load)").indexOf("where('data.status','in',INV_SEEN)")>=0);
  /* ════ 2.526.0: Getting in (aud subs) and the homeowner card (aud team) ride the docs collection ════ */
  await phone('uB',B,'devB11');
  $2(`(async function(){var p=state.projects.find(function(x){return x.id==='b3';});p.siteAccess={gate:'4417',gateInLinks:true,parking:'Street only'};p.siteTeam={hoPhone:'(248) 555-0187'};persistLocalOnly();await Sync._pushOne(p);return true;})()`);
  await settle();
  const sr1=J(`(function(){var x=__F.srv.b3,d=x.colls.docs||{},m=(x.doc&&x.doc.meta)||{};var a=d['site-access'],h=d['site-team'];var p=state.projects.find(function(y){return y.id==='b3';});
    return {a:a&&a.data,h:h&&h.data,meta:('siteAccess' in m)||('siteTeam' in m),houseWrites:__F.writes.filter(function(w){var mm=w.data&&w.data.meta;return mm&&(('siteAccess' in mm)||('siteTeam' in mm));}).length,
      asDoc:(p.docs||[]).some(function(z){return siteRecOf(z.id);})};})()`);
  t('2.526.0: Getting in is a docs record only builders and crews read (aud subs), with the code',sr1.a&&sr1.a.aud==='subs'&&sr1.a.gate==='4417'&&sr1.a.parking==='Street only'&&sr1.a.gateInLinks===true,JSON.stringify(sr1.a));
  t('2.526.0: the homeowner phone number is a docs record only builders read (aud team)',sr1.h&&sr1.h.aud==='team'&&sr1.h.hoPhone==='(248) 555-0187',JSON.stringify(sr1.h));
  t('2.526.0: neither ever rides the house doc every member reads, and neither shows as a document',!sr1.meta&&sr1.houseWrites===0&&!sr1.asDoc,JSON.stringify(sr1));
  await phone('uS',CR3,'devS11');
  const sr2=J("(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return {a:p.siteAccess||null,h:p.siteTeam||null,doc:(p.docs||[]).some(function(z){return siteRecOf(z.id);})};})()");
  t('2.526.0: the crew phone gets Getting in, never the homeowner phone',sr2.a&&sr2.a.gate==='4417'&&!sr2.h&&!sr2.doc,JSON.stringify(sr2));
  await phone('uH',HO3,'devH11');
  const sr3=J("(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return {a:p.siteAccess||null,h:p.siteTeam||null};})()");
  t('2.526.0: the homeowner phone gets neither (the gate code never reaches it)',!sr3.a&&!sr3.h,JSON.stringify(sr3));
  await phone('uB',B,'devB12');
  const sr4a=J("(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return p.siteAccess||null;})()");
  t('2.526.0: another builder phone pulls Getting in from the server',sr4a&&sr4a.gate==='4417'&&sr4a.gateInLinks===true,JSON.stringify(sr4a));
  $2(`(async function(){var p=state.projects.find(function(x){return x.id==='b3';});p.siteAccess={parking:'Street only'};persistLocalOnly();await Sync._pushOne(p);return true;})()`);
  await settle();
  const sr4=J("(function(){var d=(__F.srv.b3.colls.docs||{})['site-access'];return d&&d.data;})()");
  t('2.526.0: a cleared gate code is gone from the server too (the write merges, so it is deleted by name)',sr4&&!('gate' in sr4)&&!('gateInLinks' in sr4)&&sr4.parking==='Street only',JSON.stringify(sr4));
  $2(`(async function(){var p=state.projects.find(function(x){return x.id==='b3';});delete p.siteAccess;delete p.siteTeam;persistLocalOnly();await Sync._pushOne(p);return true;})()`);
  await settle();
  const sr5=J("(function(){var d=__F.srv.b3.colls.docs||{};return [!!d['site-access'],!!d['site-team']];})()");
  t('2.526.0: emptying both cards deletes both records',sr5[0]===false&&sr5[1]===false,JSON.stringify(sr5));
  /* ════ 2.527.0 · privacy: a note or a daily log reaches a crew or the homeowner only when it is shared with them,
     and the homeowner's phone gets a copy of each booking with who, trade, days and status (never the crew's packet link) ════ */
  const pv0=J(`(function(){var p=state.projects.find(function(x){return x.id==='b3';});var now=Date.now();
    p.subs=p.subs||[];if(!p.subs.some(function(s){return s&&s.name==='Timberline Framing';}))p.subs.push({id:'tf27',name:'Timberline Framing',specialty:'framing'});
    var tf=p.subs.find(function(s){return s&&s.name==='Timberline Framing';});var tr=tf.specialty,tl=specLabel(tr);
    p.items=(p.items||[]).concat([{id:27001,cap:'Shared with the owners',area:'Kitchen',share:true,by:'You',t:now},
      {id:27002,cap:'For the framers',area:'Whole House',crew:tl,by:'You',t:now},
      {id:27003,cap:'Team only',area:'Whole House',by:'You',t:now},
      {id:27004,cap:'Pinned to the framing packet',area:'Whole House',by:'You',t:now}]);
    p.logs=(p.logs||[]).concat([{date:'2030-01-02',t:now,text:'Shared day',share:true},{date:'2030-01-03',t:now,text:'Pinned day'},{date:'2030-01-04',t:now,text:'Team day'}]);
    p.packetPins=p.packetPins||{};p.packetPins[tr]={items:[27004],logs:['2030-01-03']};
    p.bookings=(p.bookings||[]).concat([{id:'bk27',subName:'Timberline Framing',trade:tr,start:now,end:now+86400000,status:'confirmed',pkToken:'pk27SECRET',note:'gate 4417',q:[{q:'Where is the key?'}]}]);
    persistLocalOnly();return {tr:tr,tl:tl};})()`);
  await $2(`(async function(){await Sync._pushOne(state.projects.find(function(x){return x.id==='b3';}));return true;})()`);await settle();
  const pv1=J(`(function(){var c=__F.srv.b3.colls,see=function(sub,k){var r=(c[sub]||{})[k];return r&&r.data?r.data.see:'missing';};
    return {a:see('items','27001'),b:see('items','27002'),c:see('items','27003'),d:see('items','27004'),la:see('logs','d20300102'),lb:see('logs','d20300103'),lc:see('logs','d20300104'),
      ho:((c.bkho||{}).bk27||{}).data||null,bk:(((c.bk||{}).bk27||{}).data||{}).pkToken||null,keys:BKHO_KEYS};})()`);
  const CT='crew:Timberline Framing';
  t('2.527.0 the builder tags each note: shared → homeowner, its trade or pinned → that crew, team only → nobody',
    JSON.stringify(pv1.a)==='["ho"]'&&Array.isArray(pv1.b)&&pv1.b.indexOf(CT)>=0&&pv1.b.indexOf('ho')<0&&JSON.stringify(pv1.c)==='[]'&&Array.isArray(pv1.d)&&pv1.d.indexOf(CT)>=0&&pv1.d.indexOf('ho')<0,JSON.stringify(pv1).slice(0,400));
  t('2.527.0 the builder tags each daily log: shared → homeowner, pinned → that crew, the rest → nobody',
    JSON.stringify(pv1.la)==='["ho"]'&&JSON.stringify(pv1.lb)===JSON.stringify([CT])&&JSON.stringify(pv1.lc)==='[]',JSON.stringify([pv1.la,pv1.lb,pv1.lc]));
  t('2.527.0 the schedule copy carries who, trade, days and status only; the booking keeps the packet link',
    !!pv1.ho&&Object.keys(pv1.ho).every(function(k){return pv1.keys.indexOf(k)>=0;})&&pv1.ho.subName==='Timberline Framing'&&pv1.ho.status==='confirmed'&&!('pkToken' in pv1.ho)&&!('note' in pv1.ho)&&!('q' in pv1.ho)&&pv1.bk==='pk27SECRET',JSON.stringify(pv1.ho));
  await phone('uH',HO3,'devH27');
  const pv2=J(`(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};var ids=(p.items||[]).map(function(i){return i.id;});var ds=(p.logs||[]).map(function(l){return l.date;});
    var b=(p.bookings||[]).find(function(x){return x.id==='bk27';})||null;
    return {a:ids.indexOf(27001)>=0,b:ids.indexOf(27002)>=0,c:ids.indexOf(27003)>=0,d:ids.indexOf(27004)>=0,la:ds.indexOf('2030-01-02')>=0,lb:ds.indexOf('2030-01-03')>=0,lc:ds.indexOf('2030-01-04')>=0,
      bk:b,leak:/pk27SECRET|gate 4417|Where is the key/.test(JSON.stringify(state.projects)),
      lis:__F.L.filter(function(l){return !l.dead&&l.sid==='b3';}).map(function(l){return l.sub;}).sort(),
      wh:(__F.wheres||[]).filter(function(x){return x.sid==='b3'&&x.f==='data.see';}).map(function(x){return x.sub+' '+x.op+' '+x.v;}),w:__F.writes.length};})()`);
  t('2.527.0 homeowner phone: the shared note and log only (not the crew\'s, the pinned or the team-only ones)',pv2.a&&!pv2.b&&!pv2.c&&!pv2.d&&pv2.la&&!pv2.lb&&!pv2.lc,JSON.stringify(pv2).slice(0,300));
  t('2.527.0 homeowner phone: the schedule copy, never the packet link, the note or the questions',!!pv2.bk&&pv2.bk.subName==='Timberline Framing'&&!pv2.leak,JSON.stringify(pv2.bk));
  t('2.527.0 homeowner phone listens to bkho, not bk, and asks for its tag on notes and logs',pv2.lis.indexOf('bkho')>=0&&pv2.lis.indexOf('bk')<0&&pv2.wh.indexOf('items array-contains ho')>=0&&pv2.wh.indexOf('logs array-contains ho')>=0,JSON.stringify([pv2.lis,pv2.wh]));
  t('2.527.0 homeowner phone writes nothing on connect',pv2.w===0,pv2.w);
  t('2.527.0 the homeowner\'s own note (#15) carries their tag',(function(){var r=J("(function(){var r=(__F.srv.b3.colls.items||{})['99301'];return r&&r.data&&r.data.see;})()");return Array.isArray(r)&&r.indexOf('ho')>=0;})());
  await phone('uS',CR3,'devS27');
  const pv3=J(`(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};var ids=(p.items||[]).map(function(i){return i.id;});var ds=(p.logs||[]).map(function(l){return l.date;});
    return {a:ids.indexOf(27001)>=0,b:ids.indexOf(27002)>=0,c:ids.indexOf(27003)>=0,d:ids.indexOf(27004)>=0,la:ds.indexOf('2030-01-02')>=0,lb:ds.indexOf('2030-01-03')>=0,lc:ds.indexOf('2030-01-04')>=0,
      lis:__F.L.filter(function(l){return !l.dead&&l.sid==='b3';}).map(function(l){return l.sub;}).sort(),
      wh:(__F.wheres||[]).filter(function(x){return x.sid==='b3'&&x.f==='data.see';}).map(function(x){return x.sub+' '+x.op+' '+x.v;}),w:__F.writes.length};})()`);
  t('2.527.0 crew phone: its trade\'s note and what is pinned to it, not the homeowner\'s or the team-only ones',!pv3.a&&pv3.b&&!pv3.c&&pv3.d&&!pv3.la&&pv3.lb&&!pv3.lc,JSON.stringify(pv3).slice(0,300));
  t('2.527.0 crew phone asks for its own tag and never reads the schedule copy',pv3.wh.indexOf('items array-contains '+CT)>=0&&pv3.wh.indexOf('logs array-contains '+CT)>=0&&pv3.lis.indexOf('bkho')<0,JSON.stringify([pv3.lis,pv3.wh]));
  t('2.527.0 crew phone writes nothing on connect (it never re-tags anyone\'s note)',pv3.w===0,pv3.w);
  const pv4=J(`(function(){var was=localStorage.getItem('plumb.mode');localStorage.setItem('plumb.mode','real');state.activeId='b3';
    try{var it=Data.addItem({id:27005,cap:'Crew note',area:'Whole House',t:Date.now()});return {by:it.by};}
    finally{if(was==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',was);}})()`);
  await $2(`(async function(){await Sync._pushOne(state.projects.find(function(x){return x.id==='b3';}));return true;})()`);await settle();
  const pv5=J(`(function(){var r=(__F.srv.b3.colls.items||{})['27005'];return {see:r&&r.data&&r.data.see,by:r&&r.data&&r.data.by,w:__F.writes.map(function(x){return x.path;})};})()`);
  t('2.527.0 a crew\'s own note goes up tagged for that crew only, so it reads it back',pv4.by==='Timberline Framing'&&JSON.stringify(pv5.see)===JSON.stringify([CT])&&pv5.w.length===1,JSON.stringify([pv4,pv5]));
  await phone('uB',B,'devB27');
  const pv6=J(`(function(){var p=state.projects.find(function(x){return x.id==='b3';})||{};return {crew:(p.items||[]).some(function(i){return i.id===27005;}),
    w:__F.writes.filter(function(x){return x.path.indexOf('/items/')>=0||x.path.indexOf('/logs/')>=0;}).map(function(x){return x.path;})};})()`);
  t('2.527.0 the builder reads the crew\'s note, and its tags already match (no rewrite)',pv6.crew&&pv6.w.length===0,JSON.stringify(pv6));
  $2("__F.applyWhere=false;__F.wheres=[];true");

  t('no uncaught errors in the F-2 boot',w2.__thrown.length===0,w2.__thrown[0]);
  try{w2.close();}catch(e){}
})();

/* ════ APPROVALS SAY WHAT WAS AGREED (2.524.0) ════ */
S('approvals say what was agreed');
(function(){
  const sel=id=>JSON.parse($("JSON.stringify(state.projects.find(function(p){return p.id==='p2';}).selections.find(function(s){return s.id==="+id+";}))"));
  const conf=()=>JSON.parse($("JSON.stringify({open:document.getElementById('confirmScrim').classList.contains('show'),title:document.getElementById('ocTitle').textContent,body:document.getElementById('ocBody').textContent,ok:document.getElementById('ocGo').textContent})"));
  asClient('p2');$("clientTab='specs';renderClient()");
  $("clientSignoff(10)");let c=conf();
  t('a priced item asks first, with the price on screen',c.open&&/Approve Direct-vent linear fireplace\?/.test(c.title)&&c.body.indexOf('+$2,200.00')>=0&&c.ok==='Approve',JSON.stringify(c));
  $("ocCancel()");
  t('Not yet leaves it unapproved',sel(10).approved===false);
  $("clientSignoff(10)");$("ocConfirm()");let s=sel(10);
  t('Approve saves the OK with when it was given',s.approved===true&&typeof s.approvedAt==='number'&&!!s.signed&&s.signed.at===s.approvedAt&&!!s.signed.date,JSON.stringify(s));
  t('no price is written onto the selection itself (crews read it)',!('price' in (s.signed||{}))&&$("Object.keys(selNoMoney(state.projects.find(function(p){return p.id==='p2';}).selections.find(function(s){return s.id===10;}))).indexOf('price')")===-1);
  $("state.projects.find(function(p){return p.id==='p2';}).selections.find(function(s){return s.id===10;}).status='ordered';renderClient()");
  $("clientSignoff(10)");c=conf();
  t('once ordered, the homeowner is sent to the builder instead of taking the OK back',c.open&&c.title==='Already ordered'&&c.ok==='Ask my builder',JSON.stringify(c));
  $("ocCancel()");
  t('Keep my OK keeps it',sel(10).approved===true);
  $("state.projects.find(function(p){return p.id==='p2';}).selections.find(function(s){return s.id===10;}).status='selected';renderClient()");
  $("clientSignoff(10)");c=conf();
  t('taking an OK back asks first',c.open&&c.title==='Remove your OK?'&&c.ok==='Remove my OK',JSON.stringify(c));
  $("ocConfirm()");s=sel(10);
  t('Remove my OK clears it',s.approved===false&&s.approvedAt===null&&s.signed===null,JSON.stringify(s));
  $("clientSignoff(7)");c=conf();
  t('an item with no price is still one tap',!c.open&&sel(7).approved===true,JSON.stringify(c));
  $("clientSignoff(7)");$("ocConfirm()");
  /* builder: a new price on an approved upgrade goes back to the homeowner */
  $("clientSignoff(10)");$("ocConfirm()");
  asBuilder();$("state.activeId='p2'");
  $("openEditSel(10);document.getElementById('selPrice').value='2,400';var __t=[];window.__oT=toast;toast=function(m){__t.push(m);};saveSel();toast=window.__oT;window.__reT=__t;true");
  s=sel(10);
  t('a builder price change on an approved upgrade asks the homeowner again',s.approved===false&&s.signed===null&&Number(s.price)===2400,JSON.stringify(s));
  t('and the builder is told so, with both prices',$("(window.__reT||[]).join('|')").indexOf('The homeowner approved $2,200.00. They\u2019ll be asked to approve $2,400.00.')>=0,$("(window.__reT||[]).join('|')"));
  $("openEditSel(10);document.getElementById('selPrice').value='2,200';saveSel();true");
  $("state.projects.find(function(p){return p.id==='p2';}).selections.find(function(s){return s.id===9;}).approved=true");
  $("openEditSel(9);document.getElementById('selPrice').value='800';saveSel();true");
  t('a credit keeps its OK when the builder changes it',sel(9).approved===true,JSON.stringify(sel(9)));
  $("openEditSel(9);document.getElementById('selPrice').value='700';saveSel();true");
})();

/* ════ 2.525.0: FIXES FROM THE 2.524.0 LIVE WALK ════ */
S('2.525.0 live-walk fixes');
(function(){
  asBuilder();
  const cnt=JSON.parse($("JSON.stringify(liveProjects().map(function(p){var m=_nyByHouse().map[String(p.id)];return [(m?m.n:0),nyForHouse(p).length];}))"));
  t('every house card counts the same list its rows and briefing use',cnt.every(function(x){return x[0]===x[1];}),JSON.stringify(cnt));
  t('the book-wide list keeps every On deck row (2.545.0: the three-row cap is gone so the hero, All N and the pills agree)',$("_nyIssues(liveProjects()).filter(function(x){return x.kind==='On deck, not booked';}).length")===$("_nyOnDeck(liveProjects()).length"));
  t('an On deck row is not signed You',$("nyWhoSince({kind:'On deck, not booked',ts:Date.now()-3600000})")===''&&$("nyWhoSince({kind:'Question',ts:Date.now()})").indexOf('Crew')===0);
  const nb=$("(function(){var p=JSON.parse(JSON.stringify(P()));p.costs=[];p.selections=[];p.invoices=[];p.payments=[];return moneyTotHTML(p);})()");
  t('a house with no budget says No budget yet, not On budget',nb.indexOf('No budget yet')>=0&&nb.indexOf('On budget')<0&&nb.indexOf('hero-n none')>=0,nb.slice(0,200));
  t('the house budget line says No budget yet too',$("houseBudgetLine({budget:0,committed:0,spent:0,projected:0})")==='No budget yet');
  t('due dates read like Aug 24, with the year only when it is not this year',$("invDueText(new Date().getFullYear()+'-08-24')")==='Aug 24'&&$("invDueText('2019-08-24')")==='Aug 24, 2019'&&$("invDueText('')")==='');
  t('no raw due date is printed after past due',!/past due '\+esc\(inv\.due\)|past due \$\{esc\(inv\.due\)\}|past due '\+i\.due/.test(SRC));
  t('a budget line keeps its amount left beside its name (the used line ran under it)',SRC.indexOf('row row-tap mn-line')>=0&&SRC.indexOf('.row.mn-line{align-items:flex-start;}')>=0);
  /* a teammate with Invoices off */
  $("state.session={role:'builder',name:'Alex',member:true,rpRole:'pm',gates:{field:1,schedule:1,selections:1,site:1,jobs:1,moneyJob:0,moneyCo:0,people:1},auth:{uid:'uA'}}");
  $("document.getElementById('invScrim').classList.remove('show');var __tt=[];window.__oT2=toast;toast=function(m){__tt.push(m);};openBillingPicker();toast=window.__oT2;window.__bp=__tt;true");
  t('invoice alerts do not open for a teammate without Invoices',!$("document.getElementById('invScrim').classList.contains('show')")&&$("(window.__bp||[]).join('|')").indexOf('Invoices are off')>=0);
  $("openNotifyCenter()");
  t('Notifications has no Invoice alerts row for them',$("document.getElementById('infoScrim').textContent.indexOf('Invoice alerts')")<0);
  $("try{closeInfo()}catch(e){}");
  $("renderSettings()");
  t('Settings says People and calendar for them, not invoices',$("document.getElementById('settingsBody').textContent.indexOf('People and calendar')")>=0&&$("document.getElementById('settingsBody').textContent.indexOf('People, calendar, and invoices')")<0);
  asBuilder();$("renderSettings()");
  t('the owner still reads People, calendar, and invoices',$("document.getElementById('settingsBody').textContent.indexOf('People, calendar, and invoices')")>=0);
  /* selection note */
  $("state.activeId='p2';openAddSel()");
  t('a new selection note starts with no warning, and says the homeowner sees it',$("document.getElementById('selNoteWarn').classList.contains('hide')")&&$("document.getElementById('selScrim').textContent.indexOf('The homeowner sees this note.')")>=0);
  $("document.getElementById('selNote').value='Labor over estimate - overage logged in job costs';selNoteHint()");
  t('a cost note warns before it reaches the homeowner',!$("document.getElementById('selNoteWarn').classList.contains('hide')"));
  $("document.getElementById('selNote').value='Confirm finish before ordering';selNoteHint()");
  t('an ordinary note does not warn',$("document.getElementById('selNoteWarn').classList.contains('hide')"));
  $("closeAddSel()");
  /* calendar from Company */
  t('Company Schedule row opens on All houses',SRC.indexOf("'closeCompany();calSiteFilter=\\'all\\';openCal()'")>=0);
  $("calSiteFilter='p2';openCompany()");
  $("[...document.querySelectorAll('#companyScrim .set-row')].find(function(x){return x.textContent.trim().indexOf('Schedule')===0;}).click()");
  t('and it really does (filter was a house before)',$("calSiteFilter")==='all');
  $("try{closeCal()}catch(e){}");
  /* change orders, history, settings */
  t('the change-order list has one way to close (Got it)',SRC.indexOf('onclick="CO.newForm()">New change order</button><button class="add-sub-btn mt-2 btn btn-secondary" onclick="closeInfo()">Done</button>')<0);
  t('approved sentences read Agreed to: “…”',(SRC.match(/Agreed to: \\u201c'\+esc\(r\.sentence\)/g)||[]).length===3);
  t('a payment line in History names its invoice',$("(function(){var p=P();var v=(p.invoices||[]).find(function(x){return x.no;});if(!v)return 'skip';return HIST.label({refType:'inv',ref:v.id,kind:'payment'})===String(v.no)?'ok':HIST.label({refType:'inv',ref:v.id});})()")!=='Invoice');
  t('opening Settings no longer downloads the tour audio',$("String(openSettings)").indexOf('tourPrefetch')<0);
  t('a waiting crew is told the builder will mark the house ready (not "ready for General")',SRC.indexOf("when your builder marks this house ready for you.")>=0&&SRC.indexOf("'You will see a notice here when this house is ready for '+tr.label")<0);
})();

/* ════ 2.526.0: GETTING IN, CALL, ACT FROM NEEDS YOU, THE BUILDER'S CALL ON SCHEDULE STATUS, TERMS ════ */
S('2.526.0 getting in and call');
(function(){
  asBuilder();
  $("(function(){state.projects=state.projects.filter(function(x){return x.id!=='acc1';});var q=JSON.parse(JSON.stringify(sampleState().projects.find(function(x){return x.id==='p2';})));q.id='acc1';q.sample=false;q.street='77 Access Ct';q.city='Ferndale';q.state='MI';state.projects.push(q);Data.setActive('acc1');return true;})()");
  const P2="state.projects.find(function(x){return x.id==='acc1';})";
  /* records */
  t('two house records, with their audiences',$("JSON.stringify(siteRecList().map(function(R){return R.id+':'+R.aud+':'+R.f;}))")==='["site-access:subs:siteAccess","site-team:team:siteTeam"]');
  t('the house doc never carries them (metaOf)',$("(function(){var m=metaOf("+P2+");return !('siteAccess' in m)&&!('siteTeam' in m)&&!!m.street;})()")===true);
  const rows=JSON.parse($("JSON.stringify(SYNC_COLLS.find(function(c){return c.sub==='docs';}).rows("+P2+").filter(function(r){return siteRecOf(r.id);}))"));
  t('they go up with the documents, in one key order',rows.length===2&&rows[0].id==='site-access'&&rows[0].aud==='subs'&&Object.keys(rows[0]).slice(0,4).join()==='id,kind,aud,n'&&rows[1].aud==='team',JSON.stringify(rows));
  const snap=JSON.parse($(`(function(){var p={id:'z'};var prev={};var R=siteRecOf('site-access');var out=[];
    var srv={id:'site-access',kind:'house',aud:'subs',n:'Site access',parking:'P',gate:'1'};
    out.push(Sync._siteRecSnap(p,'z',prev,{type:'added'},{data:srv},R));out.push(JSON.stringify(p.siteAccess));
    out.push(Sync._siteRecSnap(p,'z',prev,{type:'modified'},{data:srv},R));
    p.siteAccess.gate='2';out.push(Sync._siteRecSnap(p,'z',prev,{type:'modified'},{data:srv},R));out.push(p.siteAccess.gate);
    out.push(Sync._siteRecSnap(p,'z',prev,{type:'removed'},{data:null},R));out.push(!!p.siteAccess);
    return JSON.stringify(out);})()`));
  t('a pull sets the card; the same record again is not news; an edit made here wins; a removed record clears it',snap[0]===true&&snap[1]==='{"gate":"1","parking":"P"}'&&snap[2]===false&&snap[3]===false&&snap[4]==='2'&&snap[5]===true&&snap[6]===false,JSON.stringify(snap));
  t('an old copy kept as a document is dropped on load',SRC.indexOf("p.docs=(p.docs||[]).filter(d=>!(d&&siteRecOf(d.id)));")>=0);
  /* the builder's house page */
  const hh=$("houseHTML("+P2+")");
  t('the house page has Getting in and Homeowner rows, with Call for the homeowner',hh.indexOf('id="hsAccess"')>=0&&hh.indexOf('id="hsHomeowner"')>=0&&hh.indexOf('href="tel:2485550187"')>=0&&hh.indexOf('Gate code, in the app only')>=0,hh.slice(hh.indexOf('hsAccess'),hh.indexOf('hsAccess')+400));
  t('Directions opens maps to the street (a dropped pin wins)',$("directionsHref(houseDest("+P2+"))")==='https://www.google.com/maps/dir/?api=1&destination=77%20Access%20Ct%2C%20Ferndale%2C%20MI'
    &&$("houseDest({street:'1 A St',geo:{src:'pin',lat:42.5,lng:-83.1}})")==='42.500000,-83.100000'&&$("houseDest({street:'1 A St',geo:{src:'geocode',lat:42.5,lng:-83.1}})")==='1 A St');
  /* the sheet */
  $("openAccess('acc1')");
  t('Getting in opens with the code, and the texted-links switch off',$("document.getElementById('accessScrim').classList.contains('show')")&&$("document.getElementById('accGate').value")==='4417'&&$("document.getElementById('accGateLinks').getAttribute('aria-checked')")==='false'&&$("document.getElementById('accWarn').textContent").indexOf('Texted links leave it out')>=0);
  $("accToggleLinks()");
  t('turning it on says anyone with a crew link can open it',$("document.getElementById('accGateLinks').getAttribute('aria-checked')")==='true'&&$("document.getElementById('accWarn').textContent").indexOf('Anyone with a crew link can open it')===0);
  $("document.getElementById('accPhone').value='2485550142';saveAccess()");
  t('Save keeps the switch with the code and tidies the phone',$("JSON.stringify("+P2+".siteAccess)").indexOf('"gateInLinks":true')>=0&&$(P2+".siteAccess.phone")==='(248) 555-0142'&&!$("document.getElementById('accessScrim').classList.contains('show')"));
  $("openAccess('acc1');document.getElementById('accGate').value='';saveAccess()");
  t('no code, no switch',$(P2+".siteAccess.gateInLinks")===undefined&&!$(P2+".siteAccess.gate"));
  $("openAccess('acc1');document.getElementById('accGate').value='4417';accSetLinks(false);saveAccess()");
  /* a teammate without This house reads it, and cannot save */
  $("state.session={role:'builder',name:'Alex',member:true,rpRole:'pm',gates:{field:1,schedule:1,selections:1,site:0,jobs:1,moneyJob:0,moneyCo:0,people:1},auth:{uid:'uA'}}");
  $("document.getElementById('infoScrim').classList.remove('show');openAccess('acc1')");
  t('a teammate without This house sees the card read-only',$("document.getElementById('infoScrim').classList.contains('show')")&&$("document.getElementById('infoBody').textContent").indexOf('4417')>=0&&!$("document.getElementById('accessScrim').classList.contains('show')"));
  $("try{closeInfo()}catch(e){}");
  asBuilder();
  /* packets: the code only when the builder turned it on */
  const pk=JSON.parse($("(function(){var p="+P2+";var b=p.bookings[0];var off=packetSnapshot(p,b).ctx.access;p.siteAccess.gateInLinks=true;var on=packetSnapshot(p,b).ctx.access;delete p.siteAccess.gateInLinks;return JSON.stringify({off:off,on:on});})()"));
  t('a texted packet leaves the gate code out unless it is turned on',pk.off&&!('gate' in pk.off)&&pk.off.parking&&pk.off.dest==='77 Access Ct, Ferndale, MI'&&pk.on.gate==='4417',JSON.stringify(pk));
  t('a changed Getting in is news on the packet; Directions alone is not',$("pkDiffWhat({ctx:{access:{parking:'a'}}},{ctx:{access:{parking:'b'}}})")==='Getting in updated'&&$("pkDiffWhat({ctx:{}},{ctx:{access:{dest:'x'}}})")==='');
  const gp=$("_gpAccessHTML({expires:Date.now()+5*864e5,ctx:{access:{gate:'4417',parking:'Street',contact:'Mike Torres, super',phone:'(248) 555-0142',dest:'1 A St'}}})");
  t('the crew page shows the code with when the link stops working, Directions and Call Mike',gp.indexOf('4417')>=0&&gp.indexOf('this link stops working')>=0&&gp.indexOf('Directions')>=0&&gp.indexOf('Call Mike')>=0&&gp.indexOf('tel:2485550142')>=0,gp.slice(0,300));
  t('the builder preview says when the code is left out of texted links',$("_gpAccessHTML({siteId:'acc1',expires:Date.now()+864e5,ctx:{access:{parking:'Street',dest:'1 A St'}}},true)").indexOf('The gate code is left out of texted links.')>=0&&$("_gpAccessHTML({siteId:'acc1',expires:Date.now()+864e5,ctx:{access:{parking:'Street',dest:'1 A St'}}},false)").indexOf('left out')<0);
  t('on the crew card, Directions and Call come first',$("accessCardHTML("+P2+",'crew')").indexOf('acc-acts')<$("accessCardHTML("+P2+",'crew')").indexOf('Gate or lockbox code'));
  const PH=require('fs').readFileSync(require('path').join(__dirname,'p.html'),'utf8');
  t('the texted page (p.html) shows Getting in the same way, and the quiet builders line',PH.indexOf('function accessHTML(g)')>=0&&PH.indexOf('h+=accessHTML(g);')>=0&&PH.indexOf('this link stops working')>=0&&PH.indexOf('https://siteplumb.com/?ref=packet')>=0&&PH.indexOf('app/terms.html')>=0);
  /* the crew house screen */
  asSub('Timberline Framing');$("subSel='acc1';subTab='todo';renderSubView()");
  const sv=$("document.getElementById('svBody').innerHTML");
  t('the crew sees Getting in on the house with the code, Directions and Call',sv.indexOf('id="accCard"')>=0&&sv.indexOf('4417')>=0&&sv.indexOf('Keep this code to yourself.')>=0&&sv.indexOf('Directions')>=0&&sv.indexOf('href="tel:2485550142"')>=0,sv.slice(0,200));
  t('the crew never sees the homeowner phone',sv.indexOf('555-0187')<0);
  $("subSel=null");
  /* the homeowner */
  asClient('acc1');$("clientTab='home';renderClient()");
  const cb=$("document.getElementById('clBody').textContent");
  t('the homeowner never sees Getting in or the code',cb.indexOf('4417')<0&&cb.indexOf('Getting in')<0);
  t('schedule status is off to start: the homeowner reads Build underway',cb.indexOf('Build underway')>=0&&cb.indexOf('behind')<0&&cb.indexOf('On track')<0,cb.slice(0,200));
  $("renderSettings()");
  t('homeowner Settings has the one quiet builders line',$("document.getElementById('settingsBody').innerHTML").indexOf('https://siteplumb.com/?ref=homeowner')>=0);
  asBuilder();$("renderSettings()");
  t('the builder Settings does not',$("document.getElementById('settingsBody').innerHTML").indexOf('?ref=homeowner')<0);
  /* the homeowner card */
  const tr=JSON.parse($("(function(){var p="+P2+";var SS=stagesFor(p);var cur=SS.findIndex(function(s){return !p.stageDone[s.id];});p.schedule=p.schedule||{};p.schedule[SS[cur].id]={start:Date.now()-20*864e5,end:Date.now()-10*864e5};"
    +"var a=hoTrack(p).txt;p.hoSched={show:true,why:''};var b=hoTrack(p).txt;p.hoSched={show:true,why:'Waiting on the window delivery'};var c=hoTrack(p).txt;p.hoSched={show:false,why:''};return JSON.stringify([a,b,c]);})()"));
  t('the builder decides: hidden says Build underway; shown says how far behind, with the reason',tr[0]==='Build underway'&&/^Running about 1\d days behind$/.test(tr[1])&&/ \u00b7 Waiting on the window delivery$/.test(tr[2]),JSON.stringify(tr));
  t('the homeowner screen reads the same rule',$("String(renderClient)").indexOf('const track=hoTrack(p,SS,cur);')>=0&&SRC.indexOf("txt:'Running about '+dd")>=0&&(SRC.match(/Running about /g)||[]).length===1);
  $("openHoCard('acc1')");
  t('the Homeowner card opens with the phone, the switch off, and what the homeowner sees',$("document.getElementById('hoPhoneIn').value")==='(248) 555-0187'&&$("document.getElementById('hoSchedTg').getAttribute('aria-checked')")==='false'&&$("document.getElementById('hoSees').textContent")==='The homeowner sees: Build underway');
  $("hoToggleSched();document.getElementById('hoWhyIn').value='Waiting on the window delivery';hoSeesPaint()");
  t('turning it on shows the status and the reason before saving',$("document.getElementById('hoSees').textContent").indexOf('Waiting on the window delivery')>0&&$("document.getElementById('hoSees').textContent").indexOf('Running about')>0);
  $("saveHoCard()");
  t('Save keeps it on the house (never deleted, so a house save sends it)',$("JSON.stringify("+P2+".hoSched)")==='{"show":true,"why":"Waiting on the window delivery"}');
  $(P2+".hoSched={show:false,why:''};true");
  /* Call on crew rows */
  $("Data.setActive('acc1');renderSubs()");
  t('crew rows have Call when the crew has a phone',$("document.querySelectorAll('#subList a.call-btn[href^=\"tel:\"]').length")>=5);
  t('the company roster rows get Call too',SRC.indexOf("callBtnHTML(x.r.phone,x.r.name,'Call','row-call')")>=0);
  /* Needs you: act from the row */
  const ny=JSON.parse($("JSON.stringify(_nyIssues(["+P2+"]).filter(function(x){return x.kind==='Date change'||x.kind==='Question';}).map(function(x){return [x.kind,nyActs(x,'home'),nyActs(x,'inbox')];}))"));
  const dc=ny.find(function(x){return x[0]==='Date change';}),qq=ny.find(function(x){return x[0]==='Question';});
  t('a date change row has OK the new dates and Call',dc&&dc[1].indexOf('OK the new dates')>=0&&dc[1].indexOf('href="tel:2485550123"')>=0,JSON.stringify(dc));
  t('a question row has Answer and Call; from the inbox, Answer remembers the list',qq&&qq[1].indexOf('>Answer<')>=0&&qq[1].indexOf('tel:2485550123')>=0&&qq[2].indexOf('inbHold();nyOpenAsk(')>=0,JSON.stringify(qq));
  t('the home rows and the house page carry the actions',SRC.indexOf("acts:nyActs(it,'home')")>=0&&SRC.indexOf("+(n.acts||'')+")>=0&&SRC.indexOf("nyActs(it,'house')")>=0&&SRC.indexOf("nyActs(r,'inbox')")>=0);
  $("(function(){var p="+P2+";var b=p.bookings.find(function(x){return x.pkResp&&x.pkResp.status==='change';});window.__dcb=b.id;nyOkDates('acc1',b.id);return true;})()");
  t('OK asks once',$("document.getElementById('confirmScrim').classList.contains('show')")&&$("document.getElementById('confirmScrim').textContent").indexOf('Confirm these dates')>=0);
  $("ocConfirm()");
  t('then the crew is moved to the dates they asked for',$("(function(){var b="+P2+".bookings.find(function(x){return x.id===window.__dcb;});return b.status==='confirmed'&&dayStart(b.start)===dayStart(b.pkResp.start)&&b.pkResp.status==='confirmed';})()")===true);
  t('a crew or homeowner never gets the row actions',$("(function(){var s=state.session;state.session={role:'subs',name:'x'};var r=nyActs({kind:'Question',pid:'acc1',bid:"+P2+".bookings[0].id});state.session=s;return r;})()")==='');
  /* How did you hear */
  $("(function(){window.__opKeep=localStorage.getItem('plumb.orgPrefs');var o=orgPrefs();delete o.heard;localStorage.setItem('plumb.orgPrefs',JSON.stringify(o));localStorage.setItem('plumb.ref',JSON.stringify({r:'packet',t:1}));return true;})()");
  const ha=$("heardAskHTML(true)");
  t('How did you hear has five one-tap answers',(ha.match(/class="call-btn"/g)||[]).length===5&&ha.indexOf('A crew')>=0&&ha.indexOf('Another builder')>=0);
  t('it only asks a live owner (never the example build)',$("heardAskHTML()")==='');
  $("document.body.insertAdjacentHTML('beforeend','<div id=\"heardHost\">'+heardAskHTML(true)+'</div>');heardPick('crew')");
  t('a tap saves it with the company record, with the page that sent them',$("JSON.stringify({how:orgPrefs().heard.how,ref:orgPrefs().heard.ref})")==='{"how":"crew","ref":"packet"}'&&$("document.getElementById('heardAsk').textContent")==='Thanks. That helps.'&&$("heardAskHTML(true)")==='');
  $("document.getElementById('heardHost').remove();(function(){if(window.__opKeep==null)localStorage.removeItem('plumb.orgPrefs');else localStorage.setItem('plumb.orgPrefs',window.__opKeep);localStorage.removeItem('plumb.ref');})()");
  t('the first-house sheet and the setup finish ask it',SRC.indexOf("b+=heardAskHTML();")>=0&&SRC.indexOf("`)+heardAskHTML());")>=0);
  const ROOT=require('fs').readFileSync(require('path').join(__dirname,'..','index.html'),'utf8');
  t('the site remembers which page sent the visitor',ROOT.indexOf("localStorage.setItem('plumb.ref'")>=0);
  /* Terms */
  const TERMS=require('fs').readFileSync(require('path').join(__dirname,'terms.html'),'utf8');
  t('the Terms say SitePlumb, not the old name',!/\bPLUMB (IS|WILL)\b/.test(TERMS)&&(TERMS.match(/SITEPLUMB (IS|WILL)/g)||[]).length===3);
  t('the Terms cover shared links and gate codes',TERMS.indexOf('Shared links and site access.')>=0&&TERMS.indexOf('changing gate and lockbox codes when a job is done')>=0);
  t('the in-app notice uses the same date as the Terms',TERMS.indexOf('Effective November 25, 2026')>=0&&$("termsAt()")==='2026-11-25');
  t('the notice is for live accounts only (none in the example build)',$("termsNoteDue()")===false&&$("termsNoteHTML()")==='');
  t('the three homes carry the notice',SRC.indexOf("let h=termsNoteHTML();")>=0&&SRC.indexOf("h+=termsNoteHTML();")>=0&&SRC.indexOf("On this device</span></div>'+termsNoteHTML()+'")>=0);
  /* sign in */
  t('the Terms line sits right above the Sign in button',$("(function(){var t=document.getElementById('laTerms'),g=document.getElementById('laGo');return !!t&&!!g&&t.nextElementSibling===g;})()")===true&&(SRC.match(/By signing in or creating an account you agree/g)||[]).length===1);
  $("laMode='signin';liveAuthToggle()");
  t('creating an account says Agree and create account',$("document.getElementById('laGo').textContent")==='Agree and create account');
  $("liveAuthToggle()");
  t('signing in still says Sign in',$("document.getElementById('laGo').textContent")==='Sign in');
  /* leftovers */
  t('permit rows say the status once (the timeline label under the picker is hidden)',SRC.indexOf('.permit-row .permit-tl .tstep.cur .tlbl{display:none;}')>=0&&SRC.indexOf('title="${st}" role="button" aria-label="${st}"')>=0);
  $("(function(){state.projects=state.projects.filter(function(x){return x.id!=='acc1';});if(state.projects.length)Data.setActive(state.projects[0].id);return true;})()");
})();

/* ════ CALENDAR DAYS ACROSS THE CLOCK CHANGE (2.524.0) ════
   November 2026 in Michigan showed "1" twice and every later day one column late, because the grid stepped
   by 24 hours and the night the clocks fall back is 25 hours long. Run the checks in a daylight-saving zone. */
S('calendar days');
(function(){
  const prevTZ=process.env.TZ;process.env.TZ='America/Detroit';
  try{
    const keys=JSON.parse($("(function(){var g=new Date(2026,9,26).getTime(),a=[];for(var i=0;i<14;i++)a.push(dayKey(addDays(g,i)));return JSON.stringify(a);})()"));
    t('addDays walks Oct 26 to Nov 8 one calendar day at a time in Michigan time',keys.join(',')==='2026-10-26,2026-10-27,2026-10-28,2026-10-29,2026-10-30,2026-10-31,2026-11-01,2026-11-02,2026-11-03,2026-11-04,2026-11-05,2026-11-06,2026-11-07,2026-11-08',keys.join(','));
    const span=JSON.parse($("(function(){var a=[],lo=new Date(2026,9,30).getTime(),hi=new Date(2026,10,3).getTime();for(var d=lo;d<=hi;d=addDays(d,1))a.push(dayKey(d));return JSON.stringify(a);})()"));
    t('a booking Oct 30 to Nov 3 is checked on all five days, the last day included',span.join(',')==='2026-10-30,2026-10-31,2026-11-01,2026-11-02,2026-11-03',span.join(','));
    asBuilder();
    const cells=JSON.parse($("(function(){var keep=calMonth;calMonth=new Date(2026,10,1);try{renderCal();}catch(e){return JSON.stringify({err:String(e)});}var out=[].map.call(document.querySelectorAll('.cal-day'),function(c){var m=/(?:openDay|calMoveTo)\\((\\d+)\\)/.exec(c.getAttribute('onclick')||'');return m?dayKey(+m[1]):'';});calMonth=keep;return JSON.stringify(out);})()"));
    t('November 2026 month grid starts Mon Oct 26 and has no repeated day',Array.isArray(cells)&&cells.length===42&&cells[0]==='2026-10-26'&&cells[6]==='2026-11-01'&&cells[7]==='2026-11-02'&&new Set(cells).size===42,JSON.stringify(cells).slice(0,200));
    t('Mon Nov 23 sits in the Monday column and Wed Nov 25 in Wednesday',Array.isArray(cells)&&cells.indexOf('2026-11-23')%7===0&&cells.indexOf('2026-11-25')%7===2,cells.indexOf&&cells.indexOf('2026-11-23'));
    const nf=$("(function(){var t0=Date.now;Date.now=function(){return new Date(2026,9,30,9).getTime();};try{var a=[];var today=dayStart(Date.now());for(var i=0;i<6;i++)a.push(dayKey(addDays(today,i)));return a.join(',');}finally{Date.now=t0;}})()");
    t('the next-free-day search counts real days past Nov 1',nf==='2026-10-30,2026-10-31,2026-11-01,2026-11-02,2026-11-03,2026-11-04',nf);
    t('no day loop steps by a fixed 24 hours any more',!/gridStart\+i\*86400000|d\+=86400000\)|today\+i\*864e5|\(g\.end\|\|g\.start\)\+864e5|icsDate\(b\.end\+86400000\)/.test(SRC));
  }finally{process.env.TZ=prevTZ===undefined?'':prevTZ;if(prevTZ===undefined)delete process.env.TZ;}
})();

/* ════ 2.529.0 · SIMPLE DRAWS (payment stages inside Money) ════ */
S('2.529.0 simple draws');
(function(){
  const say=()=>el('toast').textContent;
  const addStage=(title,amt,note)=>{$("drawNew()");setVal('dwTitle',title);setVal('dwAmt',amt);setVal('dwNote',note||'');$("drawSave()");};
  asBuilder();$("state.activeId='p2'");
  $("(function(){var p=P();p.draws=[];p.invoices=(p.invoices||[]).filter(function(v){return !(v.items||[]).some(function(i){return i.drawId;});});})()");
  $('renderBudget()');
  const bb=el('budgetBody').innerHTML;
  t('Money shows a Draw schedule row next to Invoices',/Draw schedule/.test(bb)&&/Invoices/.test(bb)&&bb.indexOf('Draw schedule')>bb.indexOf('openInvoices()'));
  t('empty row says Set up your payment stages for this house.',bb.includes('Set up your payment stages for this house.'));
  $("openDraws()");
  t('empty sheet says the same words',el('infoBody').innerHTML.includes('Set up your payment stages for this house.'));
  // stage math: sum of cents, no float drift, $0.01 edge
  addStage('Deposit','0.10');addStage('Foundation poured','0.20');addStage('Penny','0.01');
  const sumC=$("drawTotalC(P())");
  t('stages 0.10 + 0.20 + 0.01 add to exactly 31 cents (no float drift)',sumC===31,sumC);
  t('every stage amount is integer cents',$("drawList(P()).every(function(d){return Number.isInteger(d.amountC);})")===true);
  t('the $0.01 stage is kept as 1 cent',$("drawList(P())[2].amountC")===1);
  t('total line reads 3 stages · $0.31',$("drawSummaryLine(P())")==='3 stages · $0.31',$("drawSummaryLine(P())"));
  t('a single stage reads 1 stage',$("(function(){var p={draws:[{id:'x',order:1,amountC:100}]};return drawSummaryLine(p);})()")==='1 stage · $1.00');
  t('big amounts have no float drift (1234567.89 + 0.11)',$("(function(){var p={draws:[{id:'a',order:1,amountC:123456789},{id:'b',order:2,amountC:11}]};return drawSummaryLine(p);})()")==='2 stages · $1,234,568.00');
  // negative / zero / letters refused, nothing added
  const n0=$("P().draws.length");
  $("drawNew()");setVal('dwTitle','Bad');setVal('dwAmt','-500');$("drawSave()");
  t('a negative amount is refused',$("P().draws.length")===n0&&/minus|No minus/i.test(say()),say());
  setVal('dwAmt','0');$("drawSave()");
  t('a $0 stage is refused',$("P().draws.length")===n0);
  setVal('dwAmt','12.345');$("drawSave()");
  t('three decimals are refused',$("P().draws.length")===n0);
  setVal('dwTitle','');setVal('dwAmt','5');$("drawSave()");
  t('a stage with no name is refused',$("P().draws.length")===n0);
  $("_drawMode='list';drawsRender()");
  // note warning
  $("drawNew()");setVal('dwNote','our cost is $4,000');$("drawNoteHint()");
  t('the note shows the homeowner hint and the cost-word warning',el('drawRoot').innerHTML.includes('The homeowner sees this note.')&&!el('dwNoteWarn').classList.contains('hide'));
  $("_drawMode='list';drawsRender()");
  // reorder
  const ids0=$("drawList(P()).map(function(d){return d.title;}).join('|')");
  $("drawMove(drawList(P())[1].id,-1)");
  t('up moves a stage earlier',$("drawList(P()).map(function(d){return d.title;}).join('|')")==='Foundation poured|Deposit|Penny',ids0);
  $("drawMove(drawList(P())[0].id,1)");
  t('down moves it back',$("drawList(P()).map(function(d){return d.title;}).join('|')")===ids0);
  t('orders stay 1..n',$("drawList(P()).map(function(d){return d.order;}).join(',')")==='1,2,3');
  // every add left a history line
  t('every add wrote a history line',$("drawList(P()).every(function(d){return d.hist&&d.hist.some(function(h){return /^Added/.test(h.what);});})")===true);
  // make a real-money stage and bill it
  $("(function(){var p=P();p.draws=[];})()");
  addStage('Slab poured','42000','Due when the slab passes inspection');
  const sid=$("P().draws[0].id");
  t('stage is open and Not yet billed',$("drawStatusText(P(),P().draws[0])")==='Not yet billed');
  $("drawBill('"+sid+"')");
  const comp=el('invBody').innerHTML;
  t('Bill this stage opens the normal composer with the stage picked and titled',el('invScrim').classList.contains('show')&&/Payment stages/.test(comp)&&el('invTitle2').value==='Slab poured'&&comp.includes('☑ Slab poured'));
  t('nothing is billed or sent just by opening the composer',$("P().draws[0].status")==='open'&&$("(P().invoices||[]).filter(function(v){return (v.items||[]).some(function(i){return i.drawId;});}).length")===0);
  $("invSave(true)");
  const inv=JSON.parse($("JSON.stringify((P().invoices||[]).filter(function(v){return (v.items||[]).some(function(i){return i.drawId;});}))"));
  t('Bill creates one draft invoice',inv.length===1&&inv[0].status==='draft',inv.length);
  t('the draft has the exact stage amount, label, drawId and total',inv[0].items.length===1&&inv[0].items[0].amountC===4200000&&inv[0].items[0].amount===42000&&inv[0].items[0].label==='Slab poured'&&inv[0].items[0].drawId===sid&&inv[0].total===42000,JSON.stringify(inv[0].items));
  t('the stage is linked in the same save',$("P().draws[0].status")==='billed'&&$("P().draws[0].invoiceId")===inv[0].id&&$("P().draws[0].billedAt")>0);
  t('the stage reads Billed',/^Billed/.test($("drawStatusText(P(),P().draws[0])")));
  // second bill opens the existing invoice; composer does not offer it
  $("invMode='list'");$("closeInvoices()");
  $("drawBill('"+sid+"')");
  t('a second Bill opens the existing invoice instead of billing again',$("(P().invoices||[]).filter(function(v){return (v.items||[]).some(function(i){return i.drawId;});}).length")===1&&el('invScrim').classList.contains('show')&&el('invBody').innerHTML.includes('Slab poured'));
  $("invMode='list'");$("closeInvoices()");$("invCompose()");
  t('the composer never offers a stage already on a live invoice',!/Payment stages/.test(el('invBody').innerHTML));
  $("_invDraft=null;invMode='list';closeInvoices()");
  // billed edit refused
  const before=$("JSON.stringify(P().draws[0])");
  $("drawEdit('"+sid+"')");
  t('editing a billed stage is refused in plain words',/This stage is already on a draft invoice\. Delete that draft first, or add a new stage\./.test(say()),say());
  $("(function(){_drawEditId='"+sid+"';_drawMode='edit';drawsRender();})()");setVal('dwAmt','1');$("drawSave()");
  t('a forced save of a billed stage changes nothing',$("JSON.stringify(P().draws[0])")===before);
  $("drawDelete('"+sid+"')");
  t('deleting a billed stage is refused',$("P().draws.length")===1);
  // send the invoice and see the real number in the words
  const invId=inv[0].id;
  $("(function(){var v=P().invoices.find(function(x){return x.id==='"+invId+"';});v.status='sent';v.no='INV-777';})()");
  t('after sending the stage reads Billed · INV-777',$("drawStatusText(P(),P().draws[0])")==='Billed · INV-777');
  $("drawEdit('"+sid+"')");
  t('the refusal names the real invoice number',say()==='This stage is already on INV-777. Void that invoice first, or add a new stage.',say());
  // stage edits (after billing) leave the invoice alone: force-free then edit is not possible; edit another stage and check invoice
  addStage('Framing','10000');
  t('a second stage can be added while the first is billed',$("P().draws.length")===2);
  t('the invoice is untouched by other stage changes',$("P().invoices.find(function(x){return x.id==='"+invId+"';}).total")===42000);
  $("(function(){P().draws[0].amountC=1;})()");
  t('even a stage changed in memory never rewrites the invoice (separate records)',$("P().invoices.find(function(x){return x.id==='"+invId+"';}).items[0].amountC")===4200000);
  $("(function(){P().draws[0].amountC=4200000;})()");
  // paid follows the invoice
  $("(function(){var v=P().invoices.find(function(x){return x.id==='"+invId+"';});v.payments=[{amount:42000,date:'2026-11-01',note:'Check'}];})()");
  t('the stage reads Paid once the invoice is paid',$("drawStatusText(P(),P().draws[0])")==='Paid · INV-777');
  $("(function(){P().invoices.find(function(x){return x.id==='"+invId+"';}).payments=[];})()");
  // void frees the stage, history stays
  $("(function(){var p=P();var v=p.invoices.find(function(x){return x.id==='"+invId+"';});v.status='void';drawReleaseInv(p,v.id,v.no+' voided');})()");
  t('void frees the stage back to open',$("P().draws[0].status")==='open'&&$("P().draws[0].invoiceId")===null&&$("drawStatusText(P(),P().draws[0])")==='Not yet billed');
  t('the history line stays after the void',$("P().draws[0].hist.some(function(h){return /Billed/.test(h.what);})&&P().draws[0].hist.some(function(h){return /Freed: INV-777 voided/.test(h.what);})")===true);
  t('the voided invoice keeps its own record',$("P().invoices.find(function(x){return x.id==='"+invId+"';}).status")==='void');
  t('a freed stage can be billed again',$("drawsBillable(P(),null).some(function(d){return d.id==='"+sid+"';})")===true);
  // a stage whose invoice is void but still says billed is open again and editable
  $("(function(){var d=P().draws[0];d.status='billed';d.invoiceId='"+invId+"';})()");
  t('a stage pointing at a void invoice counts as open',$("drawBilled(P(),P().draws[0])")===false);
  $("(function(){var d=P().draws[0];d.status='open';d.invoiceId=null;})()");
  // deleting a draft frees its stage
  $("drawBill('"+sid+"')");$("invSave(true)");
  const dId=$("P().draws[0].invoiceId");
  t('billing again makes a new draft and links it',!!dId&&dId!==invId&&$("P().draws[0].status")==='billed');
  $("invDeleteDraft('"+dId+"')");
  $("(function(){if(_cdAction){var f=_cdAction;_cdAction=null;f();}})()");
  t('deleting the draft frees the stage',$("P().draws[0].status")==='open'&&$("P().draws[0].invoiceId")===null);
  $("closeInvoices()");
  // delete an open stage
  $("drawDelete('"+$("P().draws[1].id")+"')");$("(function(){if(_cdAction){var f=_cdAction;_cdAction=null;f();}})()");
  t('an open stage can be deleted and the rest renumber',$("P().draws.length")===1&&$("P().draws[0].order")===1);
  t('delete is logged',$("(state.eventLog||[]).some(function(e){return e.type==='drawDeleted';})")===true);
  // comparison line (only when a contract amount exists)
  t('no comparison line without a contract amount',$("drawCompareLine(P())")==='');
  t('contract comparison: amount not yet in a stage',$("(function(){var p={contractC:5000000,draws:[{id:'a',order:1,amountC:4200000}]};return drawCompareLine(p);})()")==='Contract $50,000.00 · $8,000.00 not yet in a stage');
  t('contract comparison: overage',$("(function(){var p={contractC:4000000,draws:[{id:'a',order:1,amountC:4200001}]};return drawCompareLine(p);})()")==='Contract $40,000.00 · $2,000.01 more than the contract');
  // unsafe before rules: a refused list means Not saved words, not a fake save
  $("Sync.mode='live';Sync._drawsDenied={};Sync._drawsDenied[String(P().id)]=true");
  const n1=$("P().draws.length");
  $("drawNew()");
  t('before the rules are published a new stage says Not saved and opens nothing',/^Not saved\./.test(say())&&$("P().draws.length")===n1&&$("_drawMode")==='list',say());
  $("drawEdit('"+$("P().draws[0].id")+"')");
  t('before the rules are published an edit says Not saved',/^Not saved\./.test(say()),say());
  $("drawBill('"+$("P().draws[0].id")+"')");
  t('before the rules are published Bill says Not saved and opens no composer',/^Not saved\./.test(say()));
  $("Sync._drawsDenied={};Sync.mode='demo'");
  // privacy: who listens
  const subs=r=>JSON.parse($("JSON.stringify(syncCollsFor('"+r+"').map(function(c){return c.sub;}))"));
  t('draws is a synced collection',$("SYNC_COLLS.some(function(c){return c.sub==='draws'&&c.f==='draws';})")===true);
  t('a homeowner never listens to draws',!subs('client').includes('draws'));
  t('a crew never listens to draws',!subs('sub').includes('draws'));
  t('a builder with money listens to draws',subs('builder').includes('draws'));
  t('a builder without any money access never listens to draws',$("(function(){var g=canGate;canGate=function(k){return k==='moneyJob'||k==='moneyCo'?false:g(k);};var r=syncCollsFor('builder').some(function(c){return c.sub==='draws';});canGate=g;return r;})()")===false);
  t('a builder with only job money reads draws; one with only company money reads draws',$("(function(){var g=canGate,o=[];['moneyJob','moneyCo'].forEach(function(key){canGate=function(k){return k===key?true:(k==='moneyJob'||k==='moneyCo')?false:g(k);};o.push(syncCollsFor('builder').some(function(c){return c.sub==='draws';}));});canGate=g;return o.join(',');})()")==='true,true');
  t('the house doc never carries draws',$("(function(){var p=P();p.draws=p.draws||[];return 'draws' in metaOf(p);})()")===false);
  // homeowner and crew screens
  const cl=clientHTML('p2','home')+clientHTML('p2','money');
  t('the homeowner never sees the Draw schedule or a stage',!/Draw schedule|Payment stages|Not yet billed/.test(cl)&&!cl.includes('Slab poured'));
  const sh=subSiteHTML($("(Object.keys(state.projects[0].crews||{})[0])||'Ironhill Excavating'"),'p2');
  t('a crew never sees the Draw schedule or a stage',!/Draw schedule|Payment stages|Not yet billed/.test(sh));
  asClient('p2');
  t('Draw schedule helpers refuse a homeowner session',$("drawsOn(P())")===false);
  $("openDraws()");
  t('openDraws does nothing for a homeowner',!/Draw schedule/.test(el('infoBody').innerHTML)||!el('infoScrim').classList.contains('show'));
  asSub('Ironhill Excavating');
  t('Draw schedule helpers refuse a crew session',$("drawsOn(P())")===false);
  asBuilder();$("state.activeId='p2'");
  // the homeowner sees a sent stage only as an invoice line with its note
  $("(function(){var p=P();p.invoices=p.invoices||[];p.invoices.push({id:'inv_drawsim',no:'INV-778',title:'Slab poured',due:'On receipt',status:'sent',t:Date.now(),payments:[],total:42000,items:[{label:'Slab poured',amount:42000,amountC:4200000,drawId:'zzz',note:'Due when the slab passes inspection'}]});})()");
  const html=$("invDetailHTML(P(),P().invoices.find(function(v){return v.id==='inv_drawsim';}),'client')");
  t('a sent stage shows the homeowner a normal invoice line and the note',html.includes('Slab poured')&&html.includes('$42,000.00')&&html.includes('Due when the slab passes inspection'));
  t('the invoice text carries the note too',$("invText(P(),P().invoices.find(function(v){return v.id==='inv_drawsim';}))").includes('Due when the slab passes inspection'));
  $("(function(){var p=P();p.invoices=p.invoices.filter(function(v){return v.id!=='inv_drawsim';});p.draws=[];})()");
  // no new door, tab or room
  t('no new tab or room: no draw scrim or tab in the page',!/id="[a-zA-Z]*[dD]raw[a-zA-Z]*Scrim"/.test(SRC)&&!/class="tab[^"]*"[^>]*>\s*Draw/.test(SRC));
  t('no door named Full site, Billing or Draws',!/>Full site<|>Billing<|>Draws</.test(SRC));
  t('Invoices is still a row on Money',/Invoices/.test((function(){$('renderBudget()');return el('budgetBody').innerHTML;})()));
  // wording: version string and jargon
  const ver=String($('PLUMB_VERSION'));
  t('the version string has no apostrophe, semicolon or backslash',!/['";\\]/.test(ver),ver);
  t("the version says 2.558.0 and Progress and permit polish",/^2\.558\.0 - Progress and permit polish$/.test(ver));
  t('the cache names match',$('SW_CACHE_EXPECTED')==='plumb-v2.558.0'&&/CACHE\s*=\s*'plumb-v2\.558\.0'/.test(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8')));
  const words=(SRC.match(/function drawsRender[\s\S]*?function drawNoteHint/)||[''])[0]+(SRC.match(/const DRAWS_NOT_SAVED[^\n]*/)||[''])[0];
  t('the Draw schedule words have no jargon',!/\b(ledger|amortiz|retainage|escrow|milestone|tranche|schedule of values|SOV|payload|collection|firestore|rules)\b/i.test(words));
  t('the app has no percent entry for stages (dollars only)',!/dwPct|percent of contract/i.test(SRC));
  t('there is no homeowner schedule toggle',!/Show my payment schedule/i.test(SRC));
})();

/* ════ 2.530.0 · BAD SIGNAL: every house goes up, an honest pill, two phones on one record ════ */
{
S('bad-signal');
const bsSleep=ms=>new Promise(r=>setTimeout(r,ms));
const bsJ=c=>JSON.parse($("JSON.stringify("+c+")"));
const bsPill=()=>$("document.querySelector('.syncpill').textContent");
const TON="window._bsT=[];window._bsOT=window.toast;window.toast=function(m){window._bsT.push(m);};true";
const TOFF="(function(){var r=window._bsT.slice();window.toast=window._bsOT;return JSON.stringify(r);})()";
$(`(function(){
  window.__bsSave={mode:localStorage.getItem('plumb.mode'),projects:state.projects,session:state.session,su:state.storeUid,ac:state.activeId,
    sync:{mode:Sync.mode,uid:Sync.uid,authKind:Sync.authKind,deviceId:Sync.deviceId,on:Sync.on,db:Sync.db,_shadow:Sync._shadow,_refused:Sync._refused,_onServer:Sync._onServer,_pulled:Sync._pulled,_sitesPulled:Sync._sitesPulled,_listening:Sync._listening,_held:Sync._held,_pushing:Sync._pushing,_pushAgain:Sync._pushAgain,_collGen:Sync._collGen,_notifReady:Sync._notifReady,unsub:Sync.unsub}};
  localStorage.setItem('plumb.mode','real');
  Object.defineProperty(window.navigator,'onLine',{configurable:true,get:function(){return window.__bsOn!==false;}});
  window.__bsOn=true;
  window.__bs={w:[],h:{},fail:null,failCode:'permission-denied'};
  const W=function(path,tag){if(__bs.fail&&__bs.fail(path))return Promise.reject({code:__bs.failCode,message:'Missing or insufficient permissions'});
    __bs.w.push(path+(tag?' '+tag:''));return Promise.resolve();};
  const lab=function(d){const x=d&&d.data;return x?(x.cap||x.text||x.item||x.v||''):'';};
  const coll=function(id,sub){return {doc:function(k){return {set:function(d){return W(sub+'/'+k,lab(d));},delete:function(){return W('del '+sub+'/'+k);}};},
    where:function(){return coll(id,sub);},
    onSnapshot:function(o,h){if(typeof o==='function')h=o;__bs.h[id+'/'+sub]=h;return function(){};}};};
  Sync.db={collection:function(){return {where:function(){return {onSnapshot:function(o,h){__bs.h.sites=h;return function(){};}};},
    doc:function(id){return {set:function(d){return W('site/'+id);},get:function(){return Promise.resolve({exists:true});},collection:function(sub){return coll(id,sub);}};}};}};
  __bs.mk=function(id){return {id:id,name:id,street:id+' Test Ln',phase:'frame',members:{uBS:'builder'},
    items:[{id:1,cap:'old note '+id,area:'Whole House',crew:'',issue:false,sw:'dove',t:1,day:0,share:false,by:'Mike'}],
    bookings:[],selections:[{id:'s1',room:'Kitchen',cat:'Counters',item:'Quartz',status:'pending',note:''}],
    logs:[{date:'2026-11-26',t:1,text:'Poured footing',share:false}],payments:[],mailReview:[],costs:[],nextId:2};};
  __bs.boot=async function(ids){
    state.session={role:'builder',name:'Mike',auth:{uid:'uBS'}};state.storeUid='uBS';
    state.projects=ids.map(__bs.mk);state.activeId=ids[0];
    Object.assign(Sync,{mode:'live',uid:'uBS',authKind:'account',deviceId:'devBS',on:true,_listening:{},_collGen:{},_notifReady:{},_shadow:{},_refused:{},_held:{},_pushing:{},_pushAgain:{},unsub:[],_sitesPulled:true,_onServer:{},_pulled:{}});
    ids.forEach(function(id){Sync._onServer[id]=1;Sync._pulled[id]={};syncCollsFor(siteRoleFor(P())).forEach(function(c){Sync._pulled[id][c.sub]=true;});});
    window.__bsOn=true;__bs.w=[];__bs.fail=null;
    await Sync.pushAll();const n=__bs.w.length;__bs.w=[];return n;};
  __bs.fire=function(id,sub,list){const h=__bs.h[id+'/'+sub];
    const docs=list.map(function(x){return {id:x.key,data:function(){return {data:x.data,updatedBy:'devOther',updatedByUid:'uOther'};},metadata:{hasPendingWrites:false}};});
    h({metadata:{fromCache:false},docs:docs,docChanges:function(){return docs.map(function(d){return {type:'modified',doc:d};});}});};
  return true;})()`);

/* ── 1. house A edited with no signal, house B opened, signal returns: A goes up too ── */
const base=await $("__bs.boot(['bsA','bsB'])");
t('setup: the baseline push of both houses landed',base>0,base);
$("window.__bsOn=false;state.activeId='bsA';P().items.push({id:2,cap:'poured wall photo',area:'Basement',crew:'',issue:false,sw:'dove',t:2,day:0,share:false,by:'Mike'});P().nextId=3;persist();true");
t('no signal: the pill says Offline · saved here',bsPill()==='Offline · saved here',bsPill());
t('no signal: nothing was sent',$("__bs.w.length")===0);
t('no signal: the edit remembers its house (bsA is waiting)',$("(function(){var a=[];_syncDirty.forEach(function(x){a.push(x);});return a.indexOf('bsA')>=0;})()"));
$("state.activeId='bsB';window.__bsOn=true;window.dispatchEvent(new window.Event('online'));true");
t('signal back: the pill is not Saved · live while house A is still unsent',bsPill()==='Saving…',bsPill());
await bsSleep(1300);
t('signal back: house A\'s edit went up although house B was the one open',$("__bs.w.indexOf('items/2 poured wall photo')>=0"),$("__bs.w.join()"));
t('signal back: nothing was left waiting',$("Sync.unsentHouses().length")===0);
t('signal back: the pill ends on Saved · live',bsPill()==='Saved · live',bsPill());

// an edit no one remembered (the app was closed and reopened with the edit still on the phone): the online event still sends it
await $("__bs.boot(['bsA','bsB'])");
$("state.projects[0].items.push({id:4,cap:'edit nobody remembered',area:'Whole House',crew:'',issue:false,sw:'dove',t:8,day:0,share:false,by:'Mike'});_syncDirty.clear();state.activeId='bsB';window.dispatchEvent(new window.Event('online'));true");
await bsSleep(1300);
t('signal back sends every house, even one nobody marked as waiting',$("__bs.w.indexOf('items/4 edit nobody remembered')>=0"),$("__bs.w.join()"));

/* ── 2. the pill only says Saved · live when it is true ── */
await $("__bs.boot(['bsA','bsB'])");
$("state.activeId='bsA';P().items.push({id:9,cap:'unsent edit',area:'Whole House',crew:'',issue:false,sw:'dove',t:3,day:0,share:false,by:'Mike'});P().nextId=10;setSync('synced');true");
t('an unsent edit: the pill says Saving…, not Saved · live',bsPill()==='Saving…',bsPill());
t('an unsent edit: only that house is listed',JSON.stringify(bsJ("Sync.unsentHouses()"))==='["bsA"]',JSON.stringify(bsJ("Sync.unsentHouses()")));
await $("Sync._pushOne(P())");$("setSync('synced')");
t('after the push lands: the pill says Saved · live',bsPill()==='Saved · live',bsPill());
$("window.__bsOn=false;setSync('offline')");
t('no signal: the pill says Offline · saved here',bsPill()==='Offline · saved here',bsPill());
$("window.__bsOn=true;setSync('synced')");
// a save the server refused says Not saved first, and is not counted twice
$("__bs.fail=function(path){return path==='items/10';};P().items.push({id:10,cap:'refused edit',area:'Whole House',crew:'',issue:false,sw:'dove',t:4,day:0,share:false,by:'Mike'});true");
await $("Sync._pushOne(P())");$("setSync('synced')");
t('a refused save: the pill says Not saved first',bsPill()===$("NOT_SAVED_PILL")&&$("Sync.refusedCount()")===1,bsPill());
t('a refused save is not counted as unsent too',$("Sync.unsentHouses().length")===0);
$("__bs.fail=null;P().items=P().items.filter(function(x){return x.id!==10;});true");
await $("Sync._pushOne(P())");$("setSync('synced')");
t('once the refused save is undone: Saved · live again',bsPill()==='Saved · live'&&$("Sync.refusedCount()")===0,bsPill());
// a house the server no longer lists does not hold the pill
$("state.projects.push(__bs.mk('bsGone'));Sync._shadow.bsGone={meta:'x',mk:{name:'x'},colls:{}};delete Sync._onServer.bsGone;state.projects[2].items.push({id:7,cap:'edit on a removed house',area:'Whole House',crew:'',issue:false,sw:'dove',t:5,day:0,share:false,by:'Mike'});setSync('synced');true");
t('a removed house held back does not stick the pill',bsPill()==='Saved · live'&&JSON.stringify(bsJ("Sync.unsentHouses()"))==='[]',bsPill());
$("state.projects=state.projects.filter(function(x){return x.id!=='bsGone';});true");
// a house still sending counts as unsent
$("Sync._pushing.bsB=true;setSync('synced')");
t('a house still mid-push keeps the pill on Saving…',bsPill()==='Saving…',bsPill());
$("delete Sync._pushing.bsB;setSync('synced')");
t('...and clears when the push ends',bsPill()==='Saved · live',bsPill());
// demo and sample houses never hold the pill
t('a sample house never counts as unsent',$("(function(){var p=__bs.mk('bsS');p.sample=true;p.items.push({id:5,cap:'x'});state.projects.push(p);var n=Sync.unsentHouses().length;state.projects.pop();return n;})()")===0);

// the stuck guard: still unsent after a pass and signal is back
$("Sync._pushing.bsB=true;_stuckN=0;clearTimeout(_stuckTimer);queueSync();true");
await bsSleep(1100);
t('stuck guard: still unsent after a pass, it tries again later (not forever)',$("_stuckN")===1&&!!$("_stuckTimer")&&bsPill()==='Saving…',$("_stuckN")+' '+bsPill());
$("clearTimeout(_stuckTimer);_stuckN=3;queueSync(true);true");
await bsSleep(1100);
t('stuck guard: after three tries it says Offline · saved here (true: the edits are on the phone)',bsPill()==='Offline · saved here'&&$("_stuckN")===0,bsPill()+' '+$("_stuckN"));
$("delete Sync._pushing.bsB;clearTimeout(_stuckTimer);_stuckN=0;_syncDirty.clear();setSync('synced');true");
t('stuck guard: a fresh edit starts the count again',(function(){$("_stuckN=2;queueSync();");return $("_stuckN")===0;})());
await bsSleep(900);

// large book: the full comparison runs only when the pill is about to say Saved · live
const ids=[];for(let i=0;i<60;i++)ids.push('bk'+i);
await $("__bs.boot("+JSON.stringify(ids)+")");
$("window.__bsU=0;window.__bsUO=Sync.unsentHouses;Sync.unsentHouses=function(){window.__bsU++;return window.__bsUO.apply(Sync,arguments);};true");
$("for(var i=0;i<25;i++){setSync('syncing');setSync('offline');setSync('local');}true");
t('large book: 75 pill updates that are not Saved · live never run the comparison',$("window.__bsU")===0,$("window.__bsU"));
$("setSync('synced')");
t('large book: it runs once when the pill is about to say Saved · live',$("window.__bsU")===1&&bsPill()==='Saved · live',$("window.__bsU")+' '+bsPill());
$("window.__bsU=0;Sync._refused['bk0|set|items|1']={sid:'bk0',kind:'set',sub:'items',id:'1',h:'h',code:'permission-denied',at:1};setSync('synced')");
t('large book: a refused save answers first, without the comparison',bsPill()===$("NOT_SAVED_PILL")&&$("window.__bsU")===0,bsPill()+' '+$("window.__bsU"));
$("Sync._refused={};Sync.unsentHouses=window.__bsUO;true");

/* ── 3. coming back to the app pushes every house and does not claim Saved · live on its own ── */
await $("__bs.boot(['bsA','bsB'])");
$("state.activeId='bsB';state.projects[0].items.push({id:3,cap:'edit while the app slept',area:'Whole House',crew:'',issue:false,sw:'dove',t:6,day:0,share:false,by:'Mike'});true");
await $("syncOnResume()");
t('coming back with an unsent house: the pill is not Saved · live',bsPill()==='Saving…',bsPill());
await bsSleep(1300);
t('coming back: every house went up, not just the open one',$("__bs.w.indexOf('items/3 edit while the app slept')>=0"),$("__bs.w.join()"));
t('coming back: the pill ends on Saved · live',bsPill()==='Saved · live',bsPill());
t('syncOnResume no longer sets the pill to synced itself',(function(){const s=$("String(syncOnResume)");return s.indexOf("setSync('synced')")<0&&s.indexOf('markAllDirty')>=0;})());

/* ── 4. the same day's log written on two phones ── */
const conf=async(id)=>{await $("__bs.boot(['"+id+"'])");$("Sync._attachColls('"+id+"');state.activeId='"+id+"';true");};
const logOf=()=>$("P().logs.map(function(l){return l.text;}).join('|')");
const srvLog=(text)=>"__bs.fire('bsC','logs',[{key:'d20261126',data:seeRow(P(),'logs',{date:'2026-11-26',t:9,text:"+JSON.stringify(text)+",share:false},'builder','')}]);true";
await conf('bsC');
$("P().logs[0].text='Basement pour done';P().logs[0].t=5;true");   // this phone's unsent edit
$(TON);$(srvLog('Rain delay at noon'));let ts=JSON.parse($(TOFF));
t('two phones, one day: both texts are kept, the server\'s first, with the writer\'s name',logOf()==='Rain delay at noon\n\nMike: Basement pour done',JSON.stringify(logOf()));
t('two phones, one day: the toast says both are kept',ts.indexOf('Two phones wrote this day’s log. Both are kept.')>=0&&ts.length===1,JSON.stringify(ts));
t('two phones, one day: there is still one log for the day',$("P().logs.length")===1);
await $("Sync._pushOne(P())");
t('two phones, one day: the combined log goes up on the next push',$("__bs.w.some(function(x){return x.indexOf('logs/d20261126 Rain delay at noon')===0&&x.indexOf('Mike: Basement pour done')>0;})"),$("__bs.w.join()"));
await conf('bsC');
$("P().logs[0].text='Same words';true");$(TON);$(srvLog('Same words'));ts=JSON.parse($(TOFF));
t('the same text on both phones adds nothing',logOf()==='Same words'&&ts.length===0,logOf()+' '+JSON.stringify(ts));
await conf('bsC');
$("P().logs[0].text='Poured footing. Framing delivered.';true");$(TON);$(srvLog('Poured footing'));ts=JSON.parse($(TOFF));
t('this phone\'s text holds the server\'s: the longer is kept, nothing added',logOf()==='Poured footing. Framing delivered.'&&ts.length===0,logOf()+' '+JSON.stringify(ts));
await $("Sync._pushOne(P())");
t('...and the longer one goes up',$("__bs.w.some(function(x){return x.indexOf('logs/d20261126 Poured footing. Framing delivered.')===0;})"),$("__bs.w.join()"));
await conf('bsC');
$("P().logs[0].text='Poured';true");$(TON);$(srvLog('Poured footing and a delivery'));ts=JSON.parse($(TOFF));
t('the server\'s text holds this phone\'s: the longer is kept, nothing added',logOf()==='Poured footing and a delivery'&&ts.length===0,logOf());

/* ── 5. a note both phones changed (or both numbered the same) ── */
const noteRow=(id,cap,extra)=>JSON.stringify(Object.assign({id:id,cap:cap,area:'Whole House',crew:'',issue:false,sw:'dove',t:9,day:0,share:false,by:'Mike'},extra||{}));
const srvNote=(id,cap,extra)=>"__bs.fire('bsC','items',[{key:'"+id+"',data:seeRow(P(),'items',"+noteRow(id,cap,extra)+",'builder','')}]);true";
const caps=()=>JSON.parse($("JSON.stringify(P().items.map(function(i){return i.id+':'+i.cap;}))"));
await conf('bsC');
$("P().items[0].cap='my edit in the basement';true");$(TON);$(srvNote(1,'their edit upstairs'));ts=JSON.parse($(TOFF));
t('a note changed on both phones: the server copy replaces it',caps().indexOf('1:their edit upstairs')>=0,JSON.stringify(caps()));
t('...and this phone\'s text is saved as a new Field Note starting Your version:',caps().some(c=>/^\d+:Your version: my edit in the basement$/.test(c))&&caps().length===2,JSON.stringify(caps()));
t('...with the plan\'s toast',ts.length===1&&ts[0]==='Someone else changed this note too. Your version is saved in Field Notes.',JSON.stringify(ts));
t('...the new note has its own number',$("(function(){var ids=P().items.map(function(i){return String(i.id);});return ids.length===2&&ids[0]!==ids[1]&&P().nextId>Math.max.apply(null,P().items.map(function(i){return Number(i.id);}));})()"));
await $("Sync._pushOne(P())");
t('...and the kept note goes up',$("__bs.w.some(function(x){return /^items\\/\\d+ Your version: my edit in the basement$/.test(x);})"),$("__bs.w.join()"));
// both phones numbered a new note 100 with no signal
await conf('bsC');
$("P().items.push({id:100,cap:'note from phone one',area:'Garage',crew:'',issue:false,sw:'dove',t:7,day:0,share:false,by:'Mike'});P().nextId=101;true");
$(TON);$(srvNote(100,'note from phone two',{area:'Deck'}));ts=JSON.parse($(TOFF));
t('the same number on two phones: both notes are kept',caps().indexOf('100:note from phone two')>=0&&caps().some(c=>/^\d+:Your version: note from phone one$/.test(c))&&!caps().some(c=>/^100:Your version/.test(c)),JSON.stringify(caps()));
t('the same number on two phones: the toast shows',ts.length===1&&/Someone else changed this note too/.test(ts[0]),JSON.stringify(ts));
// a kept copy never shares a photo file with the note it came from
await conf('bsC');
$("P().items[0].cap='mine with a photo';P().items[0].photoId='phSHARED';true");$(TON);$(srvNote(1,'theirs with a photo',{photoId:'phSHARED'}));ts=JSON.parse($(TOFF));
t('a shared photo is left off the kept copy, and the text says so',$("(function(){var n=P().items.filter(function(i){return /^Your version/.test(i.cap);})[0];return !!n&&!n.photoId&&/photo stays on the original/.test(n.cap);})()")&&$("P().items.find(function(i){return i.id===1;}).photoId")==='phSHARED',JSON.stringify(caps()));
// a note nobody on this phone touched is replaced quietly, even though the server copy carries see tags this phone's raw copy lacks
await conf('bsC');
$(TON);$(srvNote(1,'re-marked on the other phone',{status:'open'}));ts=JSON.parse($(TOFF));
t('a note only the other phone changed is replaced quietly: no extra note, no toast',caps().length===1&&caps()[0]==='1:re-marked on the other phone'&&ts.length===0,JSON.stringify(caps())+JSON.stringify(ts));
await conf('bsC');
$(TON);$("__bs.fire('bsC','items',[{key:'1',data:seeRow(P(),'items',P().items[0],'builder','')}]);true");ts=JSON.parse($(TOFF));
t('a server copy that matches this phone adds nothing',caps().length===1&&ts.length===0,JSON.stringify(caps()));

/* ── 6. a selection both phones changed ── */
const srvSel=(item)=>"__bs.fire('bsC','sel',[{key:'s1',data:{id:'s1',room:'Kitchen',cat:'Counters',item:"+JSON.stringify(item)+",status:'pending',note:''}}]);true";
await conf('bsC');
$("P().selections[0].item='Quartz, Calacatta';P().selections[0].status='approved';P().selections[0].note='Client loved it';true");
$(TON);$(srvSel('Quartz, Taj Mahal'));ts=JSON.parse($(TOFF));
t('a selection changed on both phones: the server copy replaces it and the count does not grow',$("P().selections.length")===1&&$("P().selections[0].item")==='Quartz, Taj Mahal',$("JSON.stringify(P().selections)"));
t('...this phone\'s version is saved as a Field Note naming the room and the item',$("(function(){var n=P().items.filter(function(i){return /^Your version/.test(i.cap);})[0];return !!n&&/Kitchen/.test(n.cap)&&/Calacatta/.test(n.cap)&&/approved/.test(n.cap)&&/Client loved it/.test(n.cap);})()")&&$("P().items.length")===2,JSON.stringify(caps()));
t('...with the plan\'s toast',ts.length===1&&ts[0]==='Someone else changed this selection too. Your version is saved in Field Notes.',JSON.stringify(ts));
await conf('bsC');
$(TON);$(srvSel('Quartz, Taj Mahal'));ts=JSON.parse($(TOFF));
t('a selection only the other phone changed is replaced quietly',$("P().selections.length")===1&&$("P().selections[0].item")==='Quartz, Taj Mahal'&&$("P().items.length")===1&&ts.length===0,JSON.stringify(ts));

/* ── 7. the old rules still hold, a log only the server changed, and the push stays cheap ── */
await conf('bsC');
$(TON);$(srvLog('Only the other phone wrote today'));ts=JSON.parse($(TOFF));
t('a log only the other phone changed is replaced quietly',logOf()==='Only the other phone wrote today'&&ts.length===0,logOf());
t('queueSync still records the house and pushes only dirty houses (the "saving one house does not upload the book" source check)',(function(){const q=$("String(queueSync)").slice(0,1200);return q.indexOf('_syncDirty')>=0&&q.indexOf('_pushOne')>=0;})());
t('the online handler and syncOnResume mark every house dirty',SRC.indexOf("window.addEventListener('online',()=>{if(Sync.ready()){setSync('syncing');markAllDirty();queueSync();}")>=0);

/* ── 8. the public pages say what is true ── */
const pitch=fs.readFileSync(path.join(__dirname,'..','pitch-a.html'),'utf8');
const swp=fs.readFileSync(path.join(__dirname,'..','switch.html'),'utf8');
t('pitch-a no longer says Works with no signal or Not “mostly”',!/Works with no signal/.test(pitch)&&!/Not “mostly”/.test(pitch));
t('switch no longer says Works with no signal',!/Works with no signal/.test(swp));
t('pitch-a uses the app\'s words: Saved · live (not Synced · live)',pitch.indexOf('Saved · live')>=0&&pitch.indexOf('Synced · live')<0);
t('pitch-a says notes and photos work with no signal, and that invoices and approvals wait',pitch.indexOf('Notes and photos work with no signal.')>=0&&pitch.indexOf('Your notes and photos work with no signal.')>=0&&/Sending an invoice and a homeowner’s approval wait for a bar of signal/.test(pitch));
t('switch says sending waits for signal',swp.indexOf('Notes and photos with no signal')>=0&&/Invoices and approvals wait for signal/.test(swp));
t('the .gitignore keeps the untracked secrets folder out',/^\.secrets\/$/m.test(fs.readFileSync(path.join(__dirname,'..','.gitignore'),'utf8')));

// put everything back
await bsSleep(900);
$(`(function(){clearTimeout(_stuckTimer);_stuckN=0;_syncDirty.clear();delete window.navigator.onLine;window.__bsOn=undefined;
  var s=window.__bsSave;state.projects=s.projects;state.session=s.session;state.storeUid=s.su;state.activeId=s.ac;Object.assign(Sync,s.sync);
  if(s.mode==null)localStorage.removeItem('plumb.mode');else localStorage.setItem('plumb.mode',s.mode);
  try{setSync('local');}catch(e){}return true;})()`);
}

/* ════ 2.531.0 · DOWNLOAD THIS HOUSE: a printable house record and a money spreadsheet ════ */
{
S('house-export');
const hxJ=c=>JSON.parse($("JSON.stringify("+c+")"));
$(`(function(){
  window.__hxSave={projects:state.projects,session:state.session,ac:state.activeId,mode:Sync.mode,uid:Sync.uid,pulled:Sync._pulled,pton:PaperTrail.on,canGate:canGate,csv:_csvShare,print:window.print};
  var n=Date.now();
  state.projects=[{id:'hx1',name:'Maple',street:'12 Maple Ln',city:'Ann Arbor',phase:'frame',members:{},stageDone:{site:true},
    items:[{id:1,cap:'TEAMNOTE footing check',area:'Whole House',crew:'',issue:false,share:false,t:n-5e6,by:'Mike'},
      {id:2,cap:'SHAREDNOTE framing up',area:'Whole House',crew:'',issue:false,share:true,t:n-4e6,photoId:'ph1'},
      {id:3,cap:'CREWNOTE plumber rough-in',area:'Basement',crew:'Plumbing',issue:false,share:false,t:n-3e6},
      {id:4,cap:'OWNERNOTE please move the outlet',area:'Kitchen',crew:'',issue:false,share:false,client:true,t:n-2e6}],
    logs:[{date:'2026-11-20',t:n-9e6,text:'SHAREDLOG framing went up',share:true},{date:'2026-11-21',t:n-8e6,text:'UNSHAREDLOG crew was late',share:false}],
    selections:[{id:'s1',room:'Kitchen',cat:'Counters',item:'Quartz',status:'selected',approved:true,approvedAt:n-7e6,signed:{name:'Ana Ruiz'},price:1200,note:'Taj Mahal'},
      {id:'s2',room:'Bath',cat:'Tile',item:'Subway tile',status:'pending',approved:false,price:0}],
    invoices:[{id:'i1',no:'INV-001',title:'Deposit, first',status:'sent',t:n-6e6,total:5000,due:'2026-12-01',items:[{label:'Deposit',amount:5000}],payments:[{id:'pm1',amount:2000,date:'2026-11-10',note:'Check 101, "paid"'}]},
      {id:'i2',no:'INV-002',title:'DRAFTINV rough-in',status:'draft',t:n-5e6,total:700,items:[{label:'x',amount:700}],payments:[]},
      {id:'i3',no:'INV-003',title:'VOIDINV mistake',status:'void',t:n-4e6,total:900,items:[{label:'y',amount:900}],payments:[]}],
    payments:[{id:'pl1',amount:300,date:'2026-11-12',label:'Cash'}],
    draws:[{id:'d1',order:1,title:'STAGEFOUND Foundation poured',amountC:1000000,status:'open'}],
    docs:[{aud:'team',n:'TEAMDOC.pdf'},{aud:'subs',n:'CREWDOC.pdf'},{aud:'homeowner',n:'HODOC.pdf'},{aud:'all',n:'ALLDOC.pdf'}],
    costs:[{id:'c1',rt:'actual',kind:'spent',payee:'SECRETCOST Lumber Co',amount:9999,t:n}],
    siteAccess:{gate:'GATE4321'},bookings:[],nextId:9}];
  state.activeId='hx1';
  window.__hxCsvN=0;window.__hxCsvArgs=null;
  _csvShare=function(f,txt){window.__hxCsvN++;window.__hxCsvArgs=[f,txt];return Promise.resolve(true);};
  state.session={role:'builder',name:'You'};
  Sync.mode='live';Sync.uid='uHX';Sync._pulled={hx1:{inv:true}};PaperTrail.on=true;
  var co=[{id:'c_a',no:1,title:'Add window',amountC:150000,kind:'charge',status:'approved',decidedName:'Ana Ruiz',decidedAt:n-3e6,days:2,t:n-3e6},
    {id:'c_b',no:2,title:'WAITINGCO Add deck',amountC:800000,kind:'charge',status:'sent',t:n-2e6}];
  CO._rows.hx1=co.slice();COH._rows.hx1=co.slice();
  return true;})()`);
const hxHTML=()=>$("(function(){var v=document.getElementById('invPrintView');return v?v.innerHTML:'';})()");
const hxText=()=>$("(function(){var v=document.getElementById('invPrintView');return v?v.querySelector('.pv-doc').textContent:'';})()");
const hxOpen=(who)=>{$("closePrintPreview()");$("houseExportPrint('hx1','"+who+"')");return hxText();};
const csvParse=txt=>txt.split('\r\n').map(line=>{const out=[];let cur='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(q){if(c==='"'&&line[i+1]==='"'){cur+='"';i++;}else if(c==='"')q=false;else cur+=c;}else if(c==='"')q=true;else if(c===','){out.push(cur);cur='';}else cur+=c;}out.push(cur);return out;});

// 1. builder copy
const B=hxOpen('builder');
t('1: builder copy has every section heading',['House','Selections','Change orders','Invoices and payments','Payment stages','Notes and daily logs','Photos','Documents'].every(h=>$("[].map.call(document.querySelectorAll('#invPrintView h2'),function(x){return x.textContent;})").indexOf(h)>=0));
t('1: builder copy has the Builder copy banner',B.indexOf('Builder copy. Includes team notes and payment stages. Not for the homeowner.')>=0);
t('1: the title is the house address',$("document.querySelector('#invPrintView h1').textContent")==='12 Maple Ln');
t('1: stages read Done and In progress and Not started',/Site prep|Site/.test(B)&&B.indexOf('Done')>=0&&B.indexOf('In progress')>=0&&B.indexOf('Not started')>=0);
t('1: selections: approval who and price show',B.indexOf('Approved by Ana Ruiz')>=0&&B.indexOf('Quartz')>=0&&B.indexOf('Not approved yet')>=0&&B.indexOf('$1,200')>=0);
t('1: change orders: approved and waiting, with the status line',B.indexOf('CO-001')>=0&&B.indexOf('CO-002')>=0&&B.indexOf('Waiting on the homeowner')>=0&&B.indexOf('Adds 2 days')>=0);
t('1: invoices: sent invoice with paid, balance, due and its payment',B.indexOf('INV-001')>=0&&B.indexOf('Paid $2,000')>=0&&B.indexOf('Balance $3,000')>=0&&B.indexOf('Due 2026-12-01')>=0&&B.indexOf('Check 101')>=0);
t('1: draft and void are listed by number with the word',/INV-002[^]*Draft/.test(B)&&/INV-003[^]*Void/.test(B));
t('1: the payment outside invoices shows',B.indexOf('Payment outside invoices')>=0&&B.indexOf('$300')>=0);
t('1: house totals match billingSummary',(function(){const bs=hxJ("(function(){var b=billingSummary(state.projects[0]);return {billed:fmtMoney(b.billed),paid:fmtMoney(b.paid),due:fmtMoney(b.balanceDue)};})()");return B.indexOf('Invoiced'+bs.billed)>=0&&B.indexOf('Paid'+bs.paid)>=0&&B.indexOf('Balance due on invoices'+bs.due)>=0;})());
t('1: payment stages show with the status',B.indexOf('STAGEFOUND Foundation poured')>=0&&B.indexOf('Not yet billed')>=0);
t('1: every note and log, tagged shared or team only',B.indexOf('TEAMNOTE')>=0&&B.indexOf('SHAREDNOTE')>=0&&B.indexOf('CREWNOTE')>=0&&B.indexOf('SHAREDLOG')>=0&&B.indexOf('UNSHAREDLOG')>=0&&B.indexOf('Shared with homeowner')>=0&&B.indexOf('Team only')>=0);
t('1: photos list with the plain words, and only the note with a photo',B.indexOf('Photos stay in SitePlumb. This list is not the files.')>=0&&/Photos[^]*SHAREDNOTE framing up/.test(B.slice(B.indexOf('Photos stay'))));
t('1: documents show who they are shared with, no links',B.indexOf('TEAMDOC.pdf')>=0&&B.indexOf('Team only')>=0&&B.indexOf('Everyone')>=0&&!/href="[^"]*\.pdf/.test(hxHTML().replace(/<a href="https:\/\/siteplumb\.com[^>]*>/,'')));
t('1: the builder copy never carries job costs or the gate code',B.indexOf('SECRETCOST')<0&&B.indexOf('GATE4321')<0);
$("closePrintPreview()");

// 2. spreadsheet
$("houseExportCsv('hx1')");
t('2: the spreadsheet is saved once, named street-money-date.csv',$("window.__hxCsvN")===1&&/^12-maple-ln-money-\d{4}-\d{2}-\d{2}\.csv$/.test($("window.__hxCsvArgs[0]")),$("window.__hxCsvArgs&&window.__hxCsvArgs[0]"));
const rows=csvParse($("window.__hxCsvArgs[1]"));
t('2: header row is exact',rows[0].join('|')==='Date|Kind|Number|Title|Amount|Paid|Balance|Status|Note',rows[0].join('|'));
const kinds=k=>rows.filter(r=>r[1]===k);
t('2: one row for each invoice, payment, change order and payment stage',kinds('Invoice').length===3&&kinds('Payment').length===2&&kinds('Change order').length===2&&kinds('Payment stage').length===1,rows.map(r=>r[1]).join());
t('2: commas and quotes stay in one cell (every row has nine cells)',rows.every(r=>r.length===9)&&rows.some(r=>r[3]==='Deposit, first')&&rows.some(r=>r[8]==='Check 101, "paid"'));
t('2: amounts are plain numbers',kinds('Invoice')[0][4]==='5000.00'&&kinds('Invoice')[0][5]==='2000.00'&&kinds('Invoice')[0][6]==='3000.00'&&kinds('Payment stage')[0][4]==='10000.00');
t('2: no job-cost words in the spreadsheet',$("window.__hxCsvArgs[1]").indexOf('SECRETCOST')<0&&$("window.__hxCsvArgs[1]").indexOf('GATE4321')<0);

// 3. homeowner copy (the builder's own button for it)
const H=hxOpen('client');
t('3: homeowner copy has the safe sections',['House','Selections','Change orders','Invoices and payments','Updates','Documents'].every(h=>$("[].map.call(document.querySelectorAll('#invPrintView h2'),function(x){return x.textContent;})").indexOf(h)>=0));
t('3: shared note, shared log, own note, approved change order, sent invoice, paid, homeowner and everyone documents',['SHAREDNOTE','SHAREDLOG','OWNERNOTE','CO-001','Add window','INV-001','$2,000','HODOC.pdf','ALLDOC.pdf','Quartz','Subway tile'].every(w=>H.indexOf(w)>=0));
t('3: not one private word reaches the homeowner copy',['SECRETCOST','STAGEFOUND','Payment stage','TEAMNOTE','CREWNOTE','UNSHAREDLOG','TEAMDOC','CREWDOC','INV-002','INV-003','DRAFTINV','VOIDINV','WAITINGCO','CO-002','Builder copy','GATE4321','Not started'].every(w=>H.indexOf(w)<0),['SECRETCOST','STAGEFOUND','Payment stage','TEAMNOTE','CREWNOTE','UNSHAREDLOG','TEAMDOC','CREWDOC','INV-002','INV-003','DRAFTINV','VOIDINV','WAITINGCO','CO-002','Builder copy','GATE4321','Not started'].filter(w=>H.indexOf(w)>=0).join());
t('3: no photo list on the homeowner copy',H.indexOf('Photos stay in SitePlumb')<0);
const Hbuilder=hxJ("houseExportParts(state.projects[0],'client')");
$("closePrintPreview()");

// 4. forced subset
$("state.session={role:'client',site:'hx1'}");
const asC=hxJ("houseExportParts(state.projects[0],'client')"),asCb=hxJ("houseExportParts(state.projects[0],'builder')");
t('4: a homeowner asking for the builder copy gets the homeowner copy',JSON.stringify(asC)===JSON.stringify(asCb)&&asCb.who==='client'&&!asCb.banner);
// 5. same text as the builder's homeowner copy
t('5: the builders homeowner copy equals the homeowners own',JSON.stringify(Hbuilder)===JSON.stringify(asC));
// a builder phone that is only a member of this house as something else gets the homeowner copy too
$("state.session={role:'builder',name:'You',auth:{uid:'uHX'}};state.projects[0].members={uHX:'sub'}");
t('4: a builder-role account that is another role on this house is forced to the homeowner copy',hxJ("houseExportParts(state.projects[0],'builder')").who==='client'&&$("houseExportAllowed(state.projects[0])")===false);
$("state.projects[0].members={}");
t('4: with job costs hidden and the builder copy asked for, still no job-cost words',JSON.stringify(hxJ("houseExportParts(state.projects[0],'builder')")).indexOf('SECRETCOST')<0);

// 6. who gets no button and no export
const noOpen=who=>{$("closePrintPreview();window.__hxCsvN=0");const a=$("houseExportPrint('hx1','"+who+"')");const b=$("houseExportCsv('hx1')");const c=$("houseExportMenu('hx1')");return a===false&&b===false&&$("!document.getElementById('invPrintView')")&&$("window.__hxCsvN")===0&&!$("document.getElementById('choiceScrim').classList.contains('show')");};
$("state.session={role:'builder',name:'Team'};canGate=function(k){return (k==='moneyCo'||k==='moneyJob')?false:__hxSave.canGate(k);}");
t('6: Team with Money off: no button on the house page',hxJ("houseHTML(state.projects[0])").indexOf('Download this house')<0);
t('6: Team with Money off: not allowed, and print, spreadsheet and menu all do nothing',$("houseExportAllowed(state.projects[0])")===false&&noOpen('builder')&&noOpen('client'));
asSub('Ironhill Excavating');
t('6: Crew: not allowed, and nothing opens or downloads',$("houseExportAllowed(state.projects[0])")===false&&noOpen('builder'));
$("state.session={role:'builder',name:'Team'};canGate=function(k){return k==='moneyCo'?true:k==='moneyJob'?false:__hxSave.canGate(k);}");
t('6: Team with only Invoices on: the button shows',$("houseHTML(state.projects[0])").split('Download this house').length===2);
const T=hxOpen('builder');
t('6: Team with only Invoices on: same builder copy, still no job costs',T===B&&T.indexOf('SECRETCOST')<0&&T.indexOf('INV-001')>=0);
$("closePrintPreview();canGate=__hxSave.canGate;state.session={role:'builder',name:'You'}");

// 7. placement
const hh=$("houseHTML(state.projects[0])");
t('7: builder house page has the button once, after Mark house finished',hh.split('Download this house').length===2&&hh.lastIndexOf('Mark house finished')>=0&&hh.lastIndexOf('Mark house finished')<hh.indexOf('Download this house')&&hh.slice(hh.lastIndexOf('Mark house finished')).split('<button').length===2);
t('7: homeowner Home tab has the button once, after Raise a concern and Share an idea',(function(){const c=clientHTML('hx1','home');return c.split('Download this house').length===2&&c.indexOf('Share an idea')<c.indexOf('Download this house')&&c.indexOf('houseExportPrint')>=0;})());
t('7: the homeowner button goes straight to the print view (no sheet)',(function(){$("houseExportPrint('hx1','client')");const ok=$("!!document.getElementById('invPrintView')")&&!$("document.getElementById('choiceScrim').classList.contains('show')");$("closePrintPreview()");return ok;})());
t('7: no other tab, door or scrim was added',!/id="house[A-Za-z]*Export[A-Za-z]*Scrim"|id="[a-zA-Z]*[eE]xport[a-zA-Z]*Scrim"/.test(SRC)&&!/data-door="(export|download)/.test(SRC)&&!/>Full site<|>Billing<|>Draws</.test(SRC));
t('7: the homeowner page has no spreadsheet button',clientHTML('hx1','home').indexOf('houseExportCsv')<0&&clientHTML('hx1','home').indexOf('Money spreadsheet')<0);
asBuilder();$("state.session={role:'builder',name:'You'}");
$("houseExportMenu('hx1')");
const ch=$("document.getElementById('choiceBody').textContent");
t('7: the builder sheet has the three rows with the decided words',$("document.getElementById('choiceTitle').textContent")==='Download this house'&&ch.indexOf('House record, my copy')>=0&&ch.indexOf('Everything on this house, with the money. For your files, not for the homeowner.')>=0&&ch.indexOf('House record, homeowner copy')>=0&&ch.indexOf('Only what your homeowner can see.')>=0&&ch.indexOf('Money spreadsheet (.csv)')>=0&&ch.indexOf('Invoices, payments and change orders on this house.')>=0);
t('7: the three rows are the three actions',(function(){const rowsEl=$("document.querySelectorAll('#choiceBody [data-choice]').length");return rowsEl===3;})());
$("closeChoice()");
$("document.querySelectorAll('#choiceBody [data-choice]').length");

// 8. the quiet footer
const FOOT='Builders: see how SitePlumb works at siteplumb.com';
for(const who of ['builder','client']){
  hxOpen(who);
  const foots=hxJ("[].map.call(document.querySelectorAll('#invPrintView .pv-foot'),function(x){return x.textContent;})");
  const body=hxText();
  t('8: '+who+' copy: exactly one footer line with the exact words, at the very end',foots.length===1&&foots[0]===FOOT&&body.endsWith(FOOT));
  t('8: '+who+' copy: SitePlumb appears only in the footer'+(who==='builder'?' and the photo sentence':''),(body.match(/SitePlumb/g)||[]).length===(who==='builder'?2:1));
  t('8: '+who+' copy: no image or logo, and the footer has no pitch words',$("document.querySelectorAll('#invPrintView .pv-doc img,#invPrintView .pv-doc svg').length")===0&&!/\bfree\b|upgrade|sign up|\btry\b/i.test(FOOT));
  t('8: '+who+' copy: the footer links to siteplumb.com with the closeout ref',hxHTML().indexOf('href="https://siteplumb.com/?ref=closeout"')>=0);
}

// 9. print view reuse
t('9: the print view has Done and Print / Save as PDF',$("document.querySelector('#invPrintView .pv-print').textContent")==='Print / Save as PDF'&&$("document.querySelector('#invPrintView .pv-done').textContent")==='Done');
$("window.print=function(){};doPrintPreview()");
t('9: printing sets body.printing',$("document.body.classList.contains('printing')")===true);
$("window.dispatchEvent(new window.Event('afterprint'))");
t('9: body.printing is removed after afterprint',$("document.body.classList.contains('printing')")===false);
$("window.print=__hxSave.print;closePrintPreview()");
t('9: Done closes the print view',$("!document.getElementById('invPrintView')")===true);
t('9: the invoice print is not changed by the new styles (still scoped to #invPrintView)',!/\n\s*h2\s*\{[^}]*pv-/.test(SRC)&&SRC.indexOf('#invPrintView .pv-doc h2{')>=0);

// open build items: not loaded must say so
$("closePrintPreview();CO._rows={};CO._err={hx1:'permission-denied'};Sync._pulled={};");
const L=hxOpen('builder');
t('open (a): change orders not loaded say so instead of printing nothing',L.indexOf('Change orders could not be loaded. Try again with signal.')>=0&&L.indexOf('Invoices could not be loaded. Try again with signal.')>=0);
t('open (b): invoices not pulled never say there are none',L.indexOf('No invoices yet')<0);
$("closePrintPreview();window.__hxCsvN=0;houseExportCsv('hx1')");
t('open (a,b): the spreadsheet refuses to save a short copy',$("window.__hxCsvN")===0&&/has not loaded/.test($("document.getElementById('toast').textContent")));
$("CO._err={};CO._rows.hx1=[];COH._rows.hx1=[];Sync._pulled={hx1:{inv:true}};");
t('open: loaded and empty change orders say none, not a notice',hxOpen('builder').indexOf('No change orders.')>=0);
$("closePrintPreview()");
$("localStorage.removeItem('plumb.orgPrefs')");
t('open (c): no company name set: no made-by line',$("houseExportParts(state.projects[0],'builder').by")==='');
$("localStorage.setItem('plumb.orgPrefs',JSON.stringify({company:'Hilltop Homes'}))");
t('open (c): with a company name the builder copy says who made it, the homeowner copy does not',$("houseExportParts(state.projects[0],'builder').by")==='Hilltop Homes'&&$("houseExportParts(state.projects[0],'client').by")==='');
$("localStorage.removeItem('plumb.orgPrefs')");

// 10. privacy page
const priv=fs.readFileSync(path.join(__dirname,'privacy.html'),'utf8');
t('10: privacy no longer says export your records by contacting us',priv.indexOf('export your records by contacting us')<0);
t('10: privacy says Download this house and keeps support@siteplumb.com',priv.indexOf('Download this house')>=0&&priv.indexOf('support@siteplumb.com')>=0);
t('10: privacy: photos and files need an email',priv.indexOf('For a full archive that includes photos and files, email support@siteplumb.com.')>=0);
t('10: the builder deletion bullet names it',/If you are a builder<\/b>[^<]*[^]*?Before you delete, tap Download this house on each house you want to keep\. That download has no photo or document files; email support@siteplumb\.com first if you need those\./.test(priv));
t('10: the rest of the paragraph stays',priv.indexOf('Michigan')>=0&&priv.indexOf('additional rights')>=0&&priv.indexOf('within the time the applicable law requires')>=0&&priv.indexOf('mailto:support@siteplumb.com')>=0);

// 11. version and cache
const v2=String($('PLUMB_VERSION'));
t("11: version starts 2.558.0 - Progress and permit polish with no apostrophe, semicolon or backslash",/^2\.558\.0 - Progress and permit polish/.test(v2)&&!/['";\\]/.test(v2),v2);
t('11: cache names match and APP_VERSION went up',$('SW_CACHE_EXPECTED')==='plumb-v2.558.0'&&/CACHE\s*=\s*'plumb-v2\.558\.0'/.test(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8'))&&$('APP_VERSION')>1798300000000);

// 12. words
const region=(SRC.match(/const HOUSE_EXPORT_FOOT[\s\S]*?function renderInvoices/)||[''])[0];
const lits=(region.match(/'(?:[^'\\\n]|\\.)*'/g)||[]).join(' ');
t('12: the new words have no export, archive, payload, CSV file or JSON',!/export|archive|payload|CSV file|JSON/i.test(lits.replace(/siteplumb\.com\/\?ref=closeout/g,'')),(lits.match(/export|archive|payload|CSV file|JSON/i)||[''])[0]);
t('12: the button, sheet and rows have none either',!/export|archive|payload|CSV file|JSON/i.test(hh.replace(/houseExport\w*/g,''))&&!/export|archive|payload|CSV file|JSON/i.test(ch));

// put everything back
$(`(function(){var s=window.__hxSave;closePrintPreview();state.projects=s.projects;state.session=s.session;state.activeId=s.ac;Sync.mode=s.mode;Sync.uid=s.uid;Sync._pulled=s.pulled;PaperTrail.on=s.pton;canGate=s.canGate;_csvShare=s.csv;window.print=s.print;CO._rows={};CO._err={};COH._rows={};COH._err={};return true;})()`);
}

/* ════ 2.533.0 · POLISH: selection id never reused, offline crew packet, contract total, ordered check ════ */
S('polish-2.533.0');
await (async function(){
  $(`(function(){window.__pl={sess:state.session,ac:state.activeId};
    const p=JSON.parse(JSON.stringify(state.projects.find(x=>x.id==='p2')||state.projects[0]));p.id='pl1';delete p.sample;p.selections=[];p.invoices=[];delete p.selSeq;delete p.contractC;p.draws=[];
    state.projects.push(p);state.activeId='pl1';state.session={role:'builder',name:'You'};return true;})()`);
  const say=()=>el('toast').textContent;
  const pj=c=>JSON.parse($("JSON.stringify("+c+")"));
  const addSel=(item,status)=>{$("openAddSel('Windows')");setVal('selItem',item);setVal('selStatus',status||'selected');$("saveSel()");};
  const byItem=item=>pj("(P().selections.find(function(x){return x.item==='"+item+"';})||null)");
  const closeOc=()=>$("(function(){var sc=document.getElementById('confirmScrim');if(sc.classList.contains('show'))ocCancel();})()");

  /* 1. selection id */
  addSel('Sim polish A');const a=byItem('Sim polish A');
  t('selid: a new selection gets an id and the house keeps a high-water mark',!!a&&Number.isInteger(a.id)&&$("P().selSeq")===a.id);
  $("SELOK._rows['pl1']=[{id:'"+a.id+"-1',selId:'"+a.id+"',tappedAt:1700000000000}]");
  $("Data.removeSelection("+a.id+")");
  addSel('Sim polish B');const b=byItem('Sim polish B');
  t('selid: a deleted selection id is never reused',!!b&&b.id!==a.id&&b.id>a.id,JSON.stringify([a&&a.id,b&&b.id]));
  t('selid: the new selection shows no Earlier OK from the deleted one',$("SELOK.earlier(P(),P().selections.find(function(x){return x.id==="+(b&&b.id)+";})).length")===0);
  $("openEditSel("+b.id+")");setVal('selNote','edited');$("saveSel()");
  t('selid: editing a selection keeps its id',byItem('Sim polish B').id===b.id&&$("P().selections.length")===1);
  $("(function(){var p=P();p.selSeq=0;p.invoices=[{id:'iv',status:'sent',items:[{selId:700,amount:1}],total:1,payments:[]}];SELOK._rows['pl1']=[{id:'z',selId:'500'}];})()");
  addSel('Sim polish C');t('selid: the biggest invoice selId wins',byItem('Sim polish C').id===701);
  $("(function(){var p=P();p.invoices=[];p.selSeq=900;})()");
  addSel('Sim polish D');t('selid: selSeq wins when it is the biggest',byItem('Sim polish D').id===901);
  $("(function(){var p=P();p.selSeq=1;p.invoices=[];SELOK._rows['pl1']=[{id:'z',selId:'2000'}];})()");
  addSel('Sim polish E');t('selid: a selok selId wins and selSeq never goes back',byItem('Sim polish E').id===2001&&$("P().selSeq")===2001);
  $("(function(){var p=P();p.selSeq=1;SELOK._rows['pl1']=[];})()");
  addSel('Sim polish F');t('selid: live selection ids count too, and a hole in the list is not reused',byItem('Sim polish F').id===2002);

  /* 4. ordered without approval */
  addSel('Sim polish G');const g=byItem('Sim polish G');
  $("setSelStatus("+g.id+",'ordered')");
  t('ordered: an unapproved selection asks first and the status does not move yet',byItem('Sim polish G').status==='selected'&&$("document.getElementById('confirmScrim').classList.contains('show')")===true&&el('ocBody').textContent==='This selection has not been approved by the homeowner yet. Mark it ordered anyway?');
  closeOc();t('ordered: Cancel leaves the status alone',byItem('Sim polish G').status==='selected');
  $("setSelStatus("+g.id+",'ordered')");$("ocConfirm()");
  t('ordered: Confirm marks it ordered with the usual toast',byItem('Sim polish G').status==='ordered'&&/Ordered/.test(say()));
  $("(function(){var s=P().selections.find(function(x){return x.id==="+g.id+";});s.status='selected';s.approved=true;})()");
  $("setSelStatus("+g.id+",'ordered')");
  t('ordered: an approved selection goes straight to ordered, no question',byItem('Sim polish G').status==='ordered'&&$("document.getElementById('confirmScrim').classList.contains('show')")===false);
  $("(function(){var s=P().selections.find(function(x){return x.id==="+g.id+";});s.status='selected';s.approved=false;})()");
  $("setSelStatus("+g.id+",'installed')");
  t('ordered: Installed without approval is still blocked, with no confirm',byItem('Sim polish G').status==='selected'&&$("document.getElementById('confirmScrim').classList.contains('show')")===false);
  $("setSelStatus("+g.id+",'delivered')");
  t('ordered: other moves do not ask',byItem('Sim polish G').status==='delivered'&&$("document.getElementById('confirmScrim').classList.contains('show')")===false);
  const n0=$("P().selections.length");
  addSel('Sim polish H','ordered');
  t('ordered: saving a new unapproved selection as Ordered asks first',$("P().selections.length")===n0&&$("document.getElementById('confirmScrim').classList.contains('show')")===true);
  closeOc();t('ordered: Cancel on the editor adds nothing',$("P().selections.length")===n0);
  $("saveSel()");$("ocConfirm()");
  t('ordered: Confirm on the editor adds it as ordered',byItem('Sim polish H')&&byItem('Sim polish H').status==='ordered'&&$("P().selections.length")===n0+1);
  $("openEditSel("+byItem('Sim polish H').id+")");setVal('selNote','again');$("saveSel()");
  t('ordered: editing something already ordered does not ask',$("document.getElementById('confirmScrim').classList.contains('show')")===false&&byItem('Sim polish H').note==='again');
  $("closeAddSel()");

  /* 3. contract total */
  $("P().draws=[{id:'a',order:1,title:'Slab',amountC:4200000,status:'open'}]");
  $("openDraws()");
  t('contract: the builder sees the optional field on the Draw schedule',el('drawRoot').innerHTML.includes('House contract (optional)')&&!!el('dwContract'));
  setVal('dwContract','450,000');$("drawContractSave()");
  t('contract: saving writes integer cents',$("P().contractC")===45000000&&say()==='Contract total saved');
  t('contract: the comparison line appears with the existing words',$("drawCompareLine(P())")==='Contract $450,000.00 · $408,000.00 not yet in a stage'&&el('drawRoot').innerHTML.includes('Contract $450,000.00 · $408,000.00 not yet in a stage'));
  t('contract: the box shows the saved total',el('dwContract').value==='450,000.00'||el('dwContract').value==='450000'||/^450,?000/.test(el('dwContract').value),el('dwContract').value);
  setVal('dwContract','abc');$("drawContractSave()");
  t('contract: junk is refused and changes nothing',$("P().contractC")===45000000);
  setVal('dwContract','30000');$("drawContractSave()");
  t('contract: editing updates the line to more than the contract',$("P().contractC")===3000000&&$("drawCompareLine(P())")==='Contract $30,000.00 · $12,000.00 more than the contract');
  setVal('dwContract','');$("drawContractSave()");
  t('contract: clearing removes it and hides the line',!('contractC' in pj("P()"))&&$("drawCompareLine(P())")===''&&!el('drawRoot').innerHTML.includes('Contract $'));
  $("closeInfo()");
  $("P().contractC=1234500");
  asClient('pl1');
  t('contract: a homeowner never gets the field or the Draw schedule',$("drawsOn(P())")===false&&!/House contract|Draw schedule/.test(clientHTML('pl1','home')+clientHTML('pl1','money')));
  $("drawContractSave()");t('contract: a homeowner session cannot change it',$("P().contractC")===1234500);
  asSub($("(Object.keys(state.projects[0].crews||{})[0])||'Ironhill Excavating'"));
  t('contract: a crew session cannot change it or see it',$("drawsOn(P())")===false&&(function(){$("drawContractSave()");return $("P().contractC")===1234500;})());
  asBuilder();
  $("(function(){var g=canGate;window.__pg=g;canGate=function(k){return k==='moneyCo'?false:g(k);};})()");
  t('contract: Team with Money off has no Draw schedule',$("drawsOn(P())")===false);
  $("canGate=window.__pg");
  $("delete P().contractC");

  /* put it back */
  $("(function(){state.projects=state.projects.filter(function(x){return x.id!=='pl1';});state.session=window.__pl.sess;state.activeId=window.__pl.ac;SELOK._rows={};})()");
})();

/* 2. offline crew packet (the real p.html in its own jsdom) */
await (async function(){
  const PH=fs.readFileSync(path.join(__dirname,'p.html'),'utf8');
  const fut=Date.now()+86400000*5;
  const mk=over=>Object.assign({site:'1 Polish Ln',builder:'Sim Builder',sub:'Sim Crew',tradeLabel:'Plumbing',start:Date.now(),end:Date.now()+86400000,expires:fut,docs:[],q:[],specs:[{label:'Faucet',value:'Delta 9159',price:'$1,234.56',amountC:123456,cost:777}],ctx:{},price:'9999.99',contractTotal:55555500,invoices:[{total:4242}],draws:[{amountC:3131}]},over||{});
  const open=(tok,opts)=>new Promise(res=>{opts=opts||{};
    const dom=new JSDOM(PH,{runScripts:'dangerously',url:'https://sim.test/p.html?packet='+tok,pretendToBeVisual:true,beforeParse(w){
      w.matchMedia=q=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
      w.__gpWaitMs=1;if(opts.fixture)w.__packetFixture=opts.fixture;
      Object.keys(opts.store||{}).forEach(k=>w.localStorage.setItem(k,opts.store[k]));}});
    setTimeout(()=>res(dom.window),opts.ms||700);});
  const store=w=>{const o={};for(let i=0;i<w.localStorage.length;i++){const k=w.localStorage.key(i);o[k]=w.localStorage.getItem(k);}return o;};
  const live=await open('tokA',{fixture:mk()});
  const st=store(live);const raw=st['plumb.packet.tokA']||'';
  t('offline packet: a live load saves a snapshot under its token with a saved-at time',!!raw&&JSON.parse(raw).tok==='tokA'&&typeof JSON.parse(raw).savedAt==='number');
  t('offline packet: the snapshot keeps the crew words',/Delta 9159/.test(raw)&&/Plumbing/.test(raw)&&/1 Polish Ln/.test(raw));
  /* 2.535.0: savedAt and the dates are 13-digit times that can hold 777 (or 4242) by chance, so look at everything else */
  const rawNoTimes=raw.replace(/\d{10,}/g,'T');
  t('offline packet: a planted price or amount never reaches the stored snapshot',!/1,234\.56|123456|9999\.99|55555500|4242|3131|777/.test(rawNoTimes)&&/"savedAt":T/.test(rawNoTimes),rawNoTimes.slice(0,200));
  t('offline packet: a live load shows no offline note',!live.document.getElementById('gpOffline'));
  t('2.549.0 guest packet: every row sits inside a white panel after paint (presentation only, the words are the same)',(function(){const rs=[].slice.call(live.document.querySelectorAll('.row'));return rs.length>0&&rs.every(r=>r.parentNode&&r.parentNode.className==='panel')&&/1 Polish Ln/.test(live.document.getElementById('body').textContent);})());
  const off=await open('tokA',{store:st});
  const oh=off.document.getElementById('body').innerHTML.replace(/<script[\s\S]*?<\/script>/g,'');
  t('offline packet: no signal and no Firestore shows the saved packet with the quiet note',/1 Polish Ln/.test(oh)&&oh.indexOf('Offline copy · saved on this phone')>=0&&!!off.document.getElementById('gpOffline'),oh.slice(0,160));
  t('offline packet: the offline view carries no planted price or amount',!/1,234\.56|123456|9999\.99|55555500|4242|3131/.test(oh));
  t('offline packet: nothing is queued for later',Object.keys(store(off)).every(k=>k==='plumb.packet.tokA'||k==='plumbGuestCal')&&!/outbox|queue/i.test(PH),(PH.match(/.{20}(outbox|queue).{20}/i)||[''])[0]);
  const other=await open('tokB',{store:st});
  t('offline packet: a different token never sees that copy',!(other.document.getElementById('gpOffline')||/1 Polish Ln/.test(other.document.getElementById('body').textContent))&&/This packet will not open/.test(other.document.body.innerHTML));
  const exp=JSON.parse(raw);exp.g.expires=Date.now()-1000;
  const o2=await open('tokA',{store:{'plumb.packet.tokA':JSON.stringify(exp)}});
  t('offline packet: an expired copy is not shown',!o2.document.getElementById('gpOffline')&&!/1 Polish Ln/.test(o2.document.getElementById('body').textContent));
  const rev=JSON.parse(raw);rev.g.revoked=true;
  const o3=await open('tokA',{store:{'plumb.packet.tokA':JSON.stringify(rev)}});
  t('offline packet: a copy saved as revoked is not shown',!o3.document.getElementById('gpOffline')&&!/1 Polish Ln/.test(o3.document.getElementById('body').textContent));
  const dead=await open('tokC',{fixture:mk({revoked:true})});
  t('offline packet: a revoked packet is never saved',!store(dead)['plumb.packet.tokC']&&/no longer on the book/.test(dead.document.body.innerHTML));
  const big=await open('tokD',{fixture:mk({note:'x'.repeat(250000)})});
  t('offline packet: a huge packet is not stored',!store(big)['plumb.packet.tokD']);
  t('offline packet: p.html stays small and the service worker keeps the shell',fs.statSync(path.join(__dirname,'p.html')).size<50000&&/'p\.html'/.test(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8')));
})();

/* ════ REPORT ════ */
console.log('sim [index.html '+String($('PLUMB_VERSION')).split(' ')[0]+']: '+passes.length+' checks across boot/scheduling/stage/selections/billing/docs/notify/isolation/fuzz');
if(failures.length){
  console.log('FAIL ('+failures.length+'):');
  failures.forEach(f=>console.log('  x '+f));
  process.exit(1);
}
console.log('PASS: all lifecycles, sync matrices and fuzz hold.');
process.exit(0);
})().catch(e=>{console.log('FAIL: harness error (last passing check: '+(passes.slice(-1)[0]||'')+') — '+e.message+'\n'+e.stack.split('\n').slice(0,4).join('\n'));process.exit(1);});
