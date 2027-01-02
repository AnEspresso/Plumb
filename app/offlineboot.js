/* offlineboot.js — C5 (#266): the very first open with no signal, and the signal coming back.
 *
 * What a crew hit: the app opened from the phone with no signal, but the sign-in and sync scripts (gstatic.com) were never
 * saved by SitePlumb's own offline copy, so it started without them. The pill said "On this device", the signal coming
 * back tried Sync.init again (which fails the same way: the scripts are written into the page only at start), and a
 * signed-out crew could make a device-only account that never syncs.
 *
 * These checks boot the REAL page (plumb.html) in jsdom with no Firebase at all (the scripts did not load) and assert:
 *   1. the worker's install list holds every script the page writes from gstatic.com, and the font stylesheet;
 *   2. a signed-in real account with no scripts reads "Saved offline", never "On this device";
 *   3. the signal coming back reloads the page once (after any typing in an open box), not a silent Sync.init;
 *   4. the sign-in form never makes a device-only account in the real app.
 * The same first open in real WebKit (the worker, its cache and the network) is qa-offline.js, in the engines job.
 *
 * Used by sim.js (one block). Alone:  node app/offlineboot.js [path/to/plumb.html]   (exit 0 only when every check passes) */
'use strict';
const {JSDOM}=require('jsdom');
const fs=require('fs');
const path=require('path');
const {pageSource}=require('./appfile.js');
const {worker}=require('../scripts/lib/fakeWorker.js');

const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* The gstatic scripts the page writes at start (the loader's base and file list), read from the page source. */
function pageSdkUrls(src){
  const b=/var b='(https:\/\/www\.gstatic\.com\/firebasejs\/[^']+)';/.exec(src);
  const f=/var f=\[([^\]]+)\];\s*for\(var i=0;i<f\.length;i\+\+\) document\.write\('<script'/.exec(src);
  if(!b||!f)return null;
  return f[1].split(',').map(s=>b[1]+s.trim().replace(/^'|'$/g,''));
}
/* The worker's install list from other sites (CDN), evaluated from sw.js itself. */
function workerCdnUrls(sw){
  const sdk=/const SDK = ('[^']+');/.exec(sw),cdn=/const CDN = (\[[\s\S]*?\]);/.exec(sw);
  if(!sdk||!cdn)return [];
  try{return Function('const SDK='+sdk[1]+';return '+cdn[1]+';')();}catch(e){return [];}
}

async function run(opts){
  const file=opts.file,t=opts.t;
  const SRC=pageSource(file);
  const SW=fs.readFileSync(path.join(path.dirname(file),'sw.js'),'utf8');

  /* 1 · the worker saves the scripts at install, not only on a second open with signal */
  const want=pageSdkUrls(SRC)||[];
  const font=(/<link href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)" rel="stylesheet">/.exec(SRC)||[])[1];
  const cdn=workerCdnUrls(SW);
  const missing=want.concat(font?[font]:[]).filter(u=>cdn.indexOf(u)<0);
  t('C5 worker: the install list holds all '+want.length+' sign-in and sync scripts the page loads, and the font stylesheet',
    want.length===6&&!!font&&missing.length===0,missing.join(' ')||(want.length+' scripts, font '+!!font));
  /* the first install, run: every one of them is saved by the time it is done, and one that fails never stops the app files */
  const w1=worker({},(u,res)=>res('body'));await w1.install();
  t('C5 worker: those are saved at install (best effort, after the app files), so a first open with no signal has them',
    cdn.length===7&&cdn.every(u=>w1.own(u)==='body'),cdn.filter(u=>w1.own(u)!=='body').join(' '));
  const w2=worker({},(u,res)=>/gstatic|googleapis/.test(u)?res('no',503):res('body'));await w2.install();
  t('C5 worker: a script or font that cannot be saved never stops the app itself from being saved',w2.own('index.html')==='body'&&cdn.every(u=>w2.own(u)===undefined));

  /* boot the real page as a signed-in crew whose scripts did not load (no window.firebase at all) */
  const html=SRC.replace('</body>','<script>window.$eval=c=>eval(c);</script></body>');
  const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://sim.test/app/',pretendToBeVisual:true,
    beforeParse(w){
      w.indexedDB={open:()=>({})};
      w.matchMedia=()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
      w.navigator.serviceWorker={register:()=>Promise.resolve({}),getRegistration:()=>Promise.resolve(null),addEventListener(){}};
      w.scrollTo=()=>{};
      w.localStorage.setItem('plumb.mode','real');
      w.localStorage.setItem('plumb.liveAuth',JSON.stringify({provider:'firebase',uid:'uCrew',email:'crew@x.test',name:'Ridgeline Plumbing',rpRole:''}));
    }});
  const w=dom.window;
  await sleep(1800);   /* boot, then the load and 1200 ms Sync.init tries */
  const $=c=>w.$eval(c);
  try{
    /* 2 · the pill */
    $('Sync.init()');await sleep(50);
    const pill=$("(document.getElementById('hdrSync')||{}).textContent||''");
    t('C5 first open with no signal: a signed-in account reads "Saved offline", not "On this device"',
      $("typeof firebase")==='undefined'&&$("appMode()")==='real'&&pill==='Saved offline',pill);

    /* 3 · the signal comes back */
    $("window.__reloads=0;pageReload=function(){window.__reloads++;};sessionStorage.removeItem('plumb.sdkReload');true");
    $("window.__inits=0;var _si=Sync.init.bind(Sync);Sync.init=function(){window.__inits++;return _si();};true");
    /* words being typed in an open box: the reload waits for them */
    $("resetSheet();openSheet(false);var c=document.getElementById('caption');c.value='half a note about the';c.dispatchEvent(new Event('input',{bubbles:true}));true");
    $("window.dispatchEvent(new Event('online'));true");
    await sleep(100);
    t('C5 signal back: while a note is being typed in an open box, the page does not reload yet',$('window.__reloads')===0,$('window.__reloads'));
    $("closeSheet();true");
    await sleep(2300);
    t('C5 signal back with no sync scripts: the page reloads once to fetch them (Sync.init alone cannot)',$('window.__reloads')===1,
      JSON.stringify({reloads:$('window.__reloads'),inits:$('window.__inits')}));
    $("window.dispatchEvent(new Event('online'));true");await sleep(100);
    t('C5 signal back: a signal that comes and goes does not reload again within 5 minutes',$('window.__reloads')===1,$('window.__reloads'));

    /* 4 · the sign-in form, signed out, scripts missing */
    $("localStorage.removeItem('plumb.accounts');laMode='signup';true");
    $("document.getElementById('laEmail').value='crew@x.test';document.getElementById('laName').value='Ridgeline';document.getElementById('laPass').value='correcthorse';var p2=document.getElementById('laPass2');if(p2)p2.value='correcthorse';true");
    await $('liveAuthSubmit()');
    const err=$("document.getElementById('laErr').textContent");
    const made=$("JSON.stringify(laAccounts())");
    t('C5 sign-in with no sync scripts: Create account never makes a device-only account in the real app, it asks for signal',
      made==='{}'&&/needs a connection/.test(err)&&$("(laProfile()||{}).provider")!=='local',JSON.stringify({err,made}));
    $("laMode='signin';true");
    await $('liveAuthSubmit()');
    const err2=$("document.getElementById('laErr').textContent");
    t('C5 sign-in with no sync scripts: Sign in asks for signal, not "doesn’t match an account on this device"',/needs a connection/.test(err2),err2);
  }finally{
    w.close();
  }
}

module.exports={run};

if(require.main===module){
  const file=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'plumb.html');
  const pass=[],fail=[];
  const t=(name,ok,detail)=>{(ok?pass:fail).push(name+(ok||detail===undefined?'':'  ['+String(detail).slice(0,160)+']'));};
  run({file,t}).then(()=>{
    pass.forEach(n=>console.log('  ok '+n));fail.forEach(n=>console.log('  x  '+n));
    console.log('offlineboot: '+(pass.length+fail.length)+' checks, '+fail.length+' failed');
    process.exit(fail.length?1:0);
  }).catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
}
