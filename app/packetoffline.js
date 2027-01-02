/* packetoffline.js — F3 (#563): a crew with only a texted link opens it again with no signal.
 *
 * What a crew hit: app/p.html saves the last packet on the phone (plumb.packet.<token>), but nothing saved p.html itself. Only the
 * app page registers a worker, so a crew who had only ever tapped texted links asked the network for the page in a basement, and the
 * saved packet was never reached. On a phone with the app, the app worker asked the network for p.html with no time limit, and kept
 * the link's own address (its token is the key to the packet) in its saved copies.
 *
 * These checks run the REAL p.html in jsdom and the REAL workers (p-sw.js and sw.js) in a sandbox, on one pretend phone: one saved
 * file store for every worker (as in a browser, caches belong to the site), one localStorage, and a pretend network that answers,
 * fails at once (no signal) or never answers (bars and no data). They fail when
 *   1. a crew opens the link once with signal and then, with no signal and no app worker, the page or its saved packet does not open;
 *   2. the page's styles, its Spanish words or the three scripts it loads are not saved with it;
 *   3. a saved entry holds the link's token (packet worker or app worker);
 *   4. a network that never answers holds p.html past 3.5 seconds when a saved copy is there (packet worker or app worker);
 *   5. an answer or a finished-item line (with its photo) saved on the phone before is no longer read when the page comes from the worker;
 *   6. a closed link does not clear the saved packet, or the worker keeps any packet data;
 *   7. an old saved page is used when the network has the new one, a failed answer replaces the saved page, or install takes the page
 *      from the phone's ordinary web cache;
 *   8. a new packet worker reloads the page (the page must never reload under a crew typing or picking a photo, the S6 rule);
 *   9. the app worker's new release deletes the packet page's saved copies, or the packet worker deletes the app's.
 *
 * Used by sim.js (one block). Alone:  node app/packetoffline.js   (exit 0 only when every check passes) */
'use strict';
const {JSDOM,VirtualConsole}=require('jsdom');
const fs=require('fs');
const path=require('path');
const vm=require('vm');

const ORIGIN='https://siteplumb.com';
const APP=ORIGIN+'/app/';
const SDK='https://www.gstatic.com/firebasejs/10.12.5/';
const PAGE_SDK=['firebase-app-compat.js','firebase-firestore-compat.js','firebase-app-check-compat.js'].map(f=>SDK+f);
const TOKEN='tokF3crew9q';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const strip=u=>u.split('?')[0].split('#')[0];

class FakeRes{
  constructor(body,status,url){this.body=String(body);this.status=status||200;this.ok=this.status>=200&&this.status<300;this.url=url||'';this.type='basic';}
  clone(){return new FakeRes(this.body,this.status,this.url);}
  text(){return Promise.resolve(String(this.body));}
}

/* what a worker downloads: a copy's body can also be read in pieces (sw.js watches a download that way), one piece here, then the end */
function inPieces(res){
  res.clone=()=>{const c=new FakeRes(res.body,res.status,res.url);let left=1;c.body=Object.assign(new String(c.body),{getReader:()=>({read:async()=>({done:left--<=0})})});return c;};
  return res;}

/* one phone: the site it reaches, its network, its saved files (caches), its localStorage and its workers */
function phone(dir){
  const ph={net:'online',storage:{},stores:new Map(),regs:[],server:{},site:{},asked:[]};
  /* what the site serves: the app folder, the root tokens.css, the gstatic scripts. ph.site overrides a file (a new release). */
  ph.serve=u=>{
    const s=strip(u);
    if(ph.site[s]!=null)return new FakeRes(ph.site[s],200,u);
    if(s.indexOf(SDK)===0)return new FakeRes('/* '+s+' */',200,u);
    if(s.indexOf(ORIGIN+'/')!==0)return new FakeRes('Not found',404,u);
    /* /app/ and /app/index.html are the app page (built from plumb.html), anything else under /app/ is the app folder, the rest the repo root */
    const rel=s.slice(ORIGIN.length+1);
    const f=rel==='app/'||rel==='app/index.html'?path.join(dir,'plumb.html'):rel.indexOf('app/')===0?path.join(dir,rel.slice(4)):path.join(dir,'..',rel);
    if(rel&&fs.existsSync(f)&&fs.statSync(f).isFile())return new FakeRes(fs.readFileSync(f,'utf8'),200,u);
    return new FakeRes('Not found',404,u);
  };
  ph.fetch=(q,init)=>{
    const u=typeof q==='string'?q:q.url;ph.asked.push({u,cache:(init&&init.cache)||(q&&q.cache)||'default'});
    if(ph.net==='offline')return Promise.reject(new TypeError('Failed to fetch (no signal)'));
    if(ph.net==='silent')return new Promise(()=>{});
    return Promise.resolve(ph.serve(u));
  };
  /* the site's saved files, seen from a worker at base */
  ph.caches=base=>{
    const abs=q=>new URL(typeof q==='string'?q:q.url,base).href;
    const find=(m,u,o)=>{if(m.has(u))return m.get(u);if(o&&o.ignoreSearch)for(const [k,v] of m)if(strip(k)===strip(u))return v;return null;};
    const view=(name,fetchFn)=>{
      if(!ph.stores.has(name))ph.stores.set(name,new Map());
      const m=ph.stores.get(name);
      const add=async q=>{const r=await fetchFn(q);if(!r.ok)throw new TypeError('saving '+abs(q)+' answered '+r.status);m.set(abs(q),r.clone());};
      return {add,addAll:async l=>{for(const q of l)await add(q);},put:async(q,r)=>{m.set(abs(q),r.clone());},
        match:async(q,o)=>{const r=find(m,abs(q),o);return r?r.clone():undefined;},keys:async()=>[...m.keys()].map(url=>({url})),delete:async q=>m.delete(abs(q))};
    };
    return {
      open:async name=>view(name,ph.fetch),
      keys:async()=>[...ph.stores.keys()],
      delete:async name=>ph.stores.delete(name),
      match:async(q,o)=>{const names=o&&o.cacheName?[o.cacheName]:[...ph.stores.keys()];for(const n of names){const m=ph.stores.get(n);const r=m&&find(m,abs(q),o);if(r)return r.clone();}return undefined;}
    };
  };
  /* a worker, the way the browser starts one: fetch its file, run it, install, activate */
  ph.register=async(script,scope)=>{
    const old=ph.regs.find(r=>r.scope===scope);
    const r0=await ph.fetch(script);if(!r0.ok)throw new TypeError('the worker file answered '+r0.status);
    const src=await r0.text();
    if(old&&old.src===src&&old.script===script)return old;
    const on={};const base=script;
    class Request{constructor(u,o){this.url=new URL(typeof u==='string'?u:u.url,base).href;this.cache=(o&&o.cache)||'default';this.mode=(o&&o.mode)||'cors';this.method='GET';}}
    class Response extends FakeRes{constructor(b,init){super(b,(init&&init.status)||200);}}
    const self={location:new URL(script),registration:{scope,update:async()=>{},showNotification:async()=>{}},addEventListener:(k,f)=>{on[k]=f;},
      skipWaiting:async()=>{reg.skipped=true;},clients:{claim:async()=>{reg.claimed=true;},matchAll:async()=>[]}};
    const ctx={self,location:self.location,caches:ph.caches(base),fetch:(q,init)=>ph.fetch(typeof q==='string'?new Request(q,init):q,init).then(inPieces),Request,Response,URL,AbortController,
      setTimeout,clearTimeout,console:{log(){},warn(){},error(){}},importScripts(){throw new Error('no signal');},clients:self.clients};
    vm.createContext(ctx);vm.runInContext(src,ctx);
    const reg={scope,script,src,on,Request,behind:[],skipped:false,claimed:false};
    const ext=()=>{const l=[];return {l,waitUntil:p=>l.push(Promise.resolve(p))};};
    const from=ph.asked.length;
    let e=ext();if(on.install)on.install(e);await Promise.all(e.l);
    reg.installAsked=ph.asked.slice(from);
    if(old)ph.regs.splice(ph.regs.indexOf(old),1);
    e=ext();if(on.activate)on.activate(e);await Promise.all(e.l);
    ph.regs.push(reg);
    return reg;
  };
  /* the worker in charge of an address: the longest scope it starts with */
  ph.controller=u=>ph.regs.filter(r=>u.indexOf(r.scope)===0).sort((a,b)=>b.scope.length-a.scope.length)[0]||null;
  /* one request the way the browser makes it: through the worker in charge, else the network */
  ph.load=async(u,mode,ctl)=>{
    const c=ctl===undefined?ph.controller(u):ctl;
    if(!c||!c.on.fetch)return ph.fetch(u);
    let p=null;
    c.on.fetch({request:new c.Request(u,{mode:mode||'no-cors'}),respondWith:x=>{p=Promise.resolve(x);},waitUntil:x=>{c.behind.push(Promise.resolve(x));}});
    return p||ph.fetch(u);
  };
  ph.behind=async()=>{for(const r of ph.regs)await Promise.allSettled(r.behind.splice(0));await sleep(5);};
  /* every saved address and body, in every store */
  ph.saved=()=>{const o=[];for(const [n,m] of ph.stores)for(const [u,r] of m)o.push({store:n,url:u,body:String(r.body)});return o;};
  return ph;
}

/* the packet Firestore holds for the link, by token. ph.net decides whether a read gets it. */
function fakeFirebase(ph,w){
  /* ph.fbSlow: with no signal a read fails only after that long (the real Firestore 10.12.5 takes about 10 seconds to say it is offline,
     and App Check retries behind it: measured 40 seconds to the saved copy in Chrome). ph.fbDelay: with signal the answer takes that long. */
  const later=(ms,f)=>ms?new Promise((ok,no)=>setTimeout(()=>{try{ok(f());}catch(e){no(e);}},ms)):new Promise((ok,no)=>{try{ok(f());}catch(e){no(e);}});
  const doc=tok=>({
    get:()=>ph.net==='offline'?later(ph.fbSlow,()=>{throw Object.assign(new Error('Failed to get document because the client is offline.'),{code:'unavailable'});})
      :ph.net==='silent'?new Promise(()=>{})
      :later(ph.fbDelay,()=>ph.server[tok]?{exists:true,metadata:{},data:()=>JSON.parse(JSON.stringify(ph.server[tok]))}:{exists:false,metadata:{},data:()=>undefined}),
    onSnapshot:()=>()=>{},update:()=>Promise.reject(new Error('not in this test'))});
  const store=()=>({collection:()=>({doc}),runTransaction:()=>Promise.reject(Object.assign(new Error('offline'),{code:'unavailable'}))});
  store.FieldValue={arrayUnion:x=>x};
  return {apps:[1],initializeApp(){},firestore:store,appCheck:()=>({activate(){},getToken:()=>Promise.resolve({token:'ac'})})};
}

/* open an address on the phone: the page through its worker (or the network), its styles and scripts the same way, then the page */
async function open(ph,u,o){
  o=o||{};
  const ctl=ph.controller(u);
  const t0=Date.now();
  let res;try{res=await ph.load(u,'navigate',ctl);}catch(e){return {opened:false,why:'the page did not load: '+(e&&e.message),ms:Date.now()-t0};}
  const ms=Date.now()-t0;
  if(!res||!res.ok)return {opened:false,why:'the page answered '+(res&&res.status),ms};
  const html=await res.text();
  const subs=[...html.matchAll(/<link rel="stylesheet" href="([^"]+)">|<script src="([^"]+)"><\/script>/g)].map(m=>new URL(m[1]||m[2],u).href);
  const got={};
  for(const s of subs){try{const r=await ph.load(s,'no-cors',ctl);got[s]=!!(r&&r.ok);}catch(e){got[s]=false;}}
  const sdk=PAGE_SDK.every(s=>got[s]);
  const vc=new VirtualConsole();const nav=[];vc.on('jsdomError',e=>{if(/navigation|reload/i.test(String(e&&e.message)))nav.push(e.message);});
  let regP=null;const sw={};
  const dom=new JSDOM(html,{runScripts:'dangerously',url:u,pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
    w.matchMedia=()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
    w.scrollTo=()=>{};
    w.__gpWaitMs=o.wait||300;w.__gpRetryMs=20;
    Object.keys(ph.storage).forEach(k=>w.localStorage.setItem(k,ph.storage[k]));
    if(sdk)w.firebase=fakeFirebase(ph,w);
    const et=new w.EventTarget();
    sw.et=et;
    w.navigator.serviceWorker={controller:ctl?{scriptURL:ctl.script}:null,addEventListener:et.addEventListener.bind(et),removeEventListener:et.removeEventListener.bind(et),
      register:(s,opt)=>{const script=new URL(s,u).href,scope=new URL((opt&&opt.scope)||'./',script).href;sw.asked={script,scope};
        regP=ph.register(script,scope);return regP.then(r=>({scope:r.scope}));},
      getRegistration:()=>Promise.resolve(null)};
  }});
  const w=dom.window;
  await sleep(o.ms||500);
  if(regP)await regP.catch(e=>{sw.err=e&&e.message;});
  if(o.during)await o.during(w,sw);
  const d=w.document,body=d.getElementById('body');
  const out={opened:true,ms,got,sdk,html,controlled:!!ctl,asked:sw.asked||null,regErr:sw.err||'',nav,
    text:body?body.textContent:'',offline:!!d.getElementById('gpOffline'),win:w};
  ph.storage={};for(let i=0;i<w.localStorage.length;i++){const k=w.localStorage.key(i);ph.storage[k]=w.localStorage.getItem(k);}
  if(!o.keepOpen)w.close();
  return out;
}

function packet(over){
  const fut=Date.now()+86400000*5;
  return Object.assign({site:'41 Quarry Ridge Rd',builder:'Sim Builder',sub:'Sim Crew',tradeLabel:'Plumbing',start:Date.now()+86400000,end:Date.now()+86400000*2,
    expires:fut,docs:[],q:[],specs:[{label:'Shutoff',value:'Basement, north wall'}],ctx:{punch:[{id:'pu1',text:'Cap the stub-out',room:'Basement'}]},t:Date.now()-60000},over||{});
}

async function run(opts){
  const t=opts.t,dir=opts.dir||__dirname;
  const LINK=APP+'p.html?packet='+TOKEN+'&h=41%20Quarry%20Ridge%20Rd&t=Plumbing';
  const PSW=path.join(dir,'p-sw.js');
  const hasWorker=fs.existsSync(PSW);
  const PH=fs.readFileSync(path.join(dir,'p.html'),'utf8');
  const PSRC=hasWorker?fs.readFileSync(PSW,'utf8'):'';
  const tokenIn=ph=>ph.saved().filter(x=>x.url.indexOf(TOKEN)>=0||x.body.indexOf(TOKEN)>=0).map(x=>x.store+' '+x.url);

  /* ---- 1. a crew with only the link: once with signal, then in the basement ---- */
  const ph=phone(dir);ph.server[TOKEN]=packet();
  const first=await open(ph,LINK);
  t('F3 first open with signal: the packet opens and is saved on the phone',first.opened&&/41 Quarry Ridge Rd/.test(first.text)&&!!ph.storage['plumb.packet.'+TOKEN],first.why||first.text.slice(0,120));
  t('F3 first open: the page asks for its own small worker, for the packet page only (never the app worker)',!!first.asked&&first.asked.script===APP+'p-sw.js'&&first.asked.scope===APP+'p.html'&&!first.regErr,JSON.stringify(first.asked)+' '+first.regErr);
  await ph.behind();
  ph.net='offline';
  const base=await open(ph,LINK);
  t('F3 no signal, no app worker: the link opens again from the phone',base.opened&&base.controlled,base.why);
  t('F3 no signal: the saved packet shows, with the offline line',base.opened&&/41 Quarry Ridge Rd/.test(base.text)&&/from Sim Builder/.test(base.text)&&base.offline,base.why||base.text.slice(0,160));
  const want=[APP+'p.css',ORIGIN+'/tokens.css'].concat(PAGE_SDK);
  t('F3 no signal: its styles, the shared tokens and the three scripts it loads come from the phone',base.opened&&want.every(u=>base.got[u]),JSON.stringify(base.got));
  const es=base.opened?await ph.load(APP+'p-es.js','no-cors',ph.controller(LINK)).catch(()=>null):null;
  t('F3 no signal: the Spanish words are saved too (a crew can switch language in the basement)',!!(es&&es.ok&&/GP_ES/.test(es.body)),es&&es.status);
  t('F3 no saved entry holds the link token (the token is the key to the packet)',tokenIn(ph).length===0,tokenIn(ph).join(' | '));
  t('F3 the packet worker keeps only its own files: nothing from the app (no plumb.js, no app page)',ph.saved().every(x=>!/plumb\.(js|css|html)|\/app\/(index\.html)?$/.test(x.url)),ph.saved().map(x=>x.url).join(' '));
  t('F3 the packet worker never keeps Firestore or App Check answers',hasWorker&&!/firestore\.googleapis|appcheck/i.test(PSRC.replace(/\/\*[\s\S]*?\*\//g,''))&&ph.saved().every(x=>/\/app\/p(\.html|\.css|-es\.js)$|\/tokens\.css$|gstatic\.com\/firebasejs\//.test(x.url)),ph.saved().map(x=>x.url).join(' '));

  /* ---- 2. answers and finished-item lines saved on crew phones before this release ---- */
  const ph2=phone(dir);ph2.server[TOKEN]=packet();
  await open(ph2,LINK);await ph2.behind();
  ph2.storage['plumb.pans.'+TOKEN]=JSON.stringify([{k:'q',v:{text:'Where does the gas line come in',t:Date.now()-5000}}]);
  ph2.storage['plumb.pdone.'+TOKEN]=JSON.stringify({pu1:{e:{itemId:'pu1',t:Date.now()-4000,note:'Sim Crew: capped'},ph:2}});
  ph2.net='offline';
  const kept=await open(ph2,LINK);
  const pu=kept.opened?kept.text.slice(kept.text.indexOf('Cap the stub-out')):'';
  t('F3 no signal: a question the crew asked before is still read and waits to send',kept.opened&&/Where does the gas line come in/.test(kept.text)&&/Not sent yet/.test(kept.text),kept.why||kept.text.slice(0,200));
  t('F3 no signal: a finished item with its photo saved on the phone is still read, not lost',kept.opened&&/Not sent yet/.test(pu)&&!/did not go/.test(pu)&&/saved on this phone/.test(pu),kept.why||pu.slice(0,160));
  t('F3 the worker leaves the saved answers and lines as they were',ph2.storage['plumb.pans.'+TOKEN]&&ph2.storage['plumb.pdone.'+TOKEN]&&JSON.parse(ph2.storage['plumb.pdone.'+TOKEN]).pu1.ph===2);

  /* ---- 3. a closed link clears the saved packet, and nothing else holds it ---- */
  const ph3=phone(dir);ph3.server[TOKEN]=packet();
  await open(ph3,LINK);await ph3.behind();
  ph3.server[TOKEN]=packet({revoked:true});
  const shut=await open(ph3,LINK);
  t('F3 a closed link still says so and clears the saved packet',shut.opened&&/no longer available/.test(shut.text)&&!ph3.storage['plumb.packet.'+TOKEN],shut.why||shut.text.slice(0,120));
  ph3.net='offline';
  const after=await open(ph3,LINK,{wait:200});
  t('F3 after the link closed, no signal shows no packet (the worker kept only the empty page)',after.opened&&!after.offline&&!/from Sim Builder|Cap the stub-out/.test(after.text),after.why||after.text.slice(0,120));
  t('F3 no saved file holds the packet itself',ph3.saved().every(x=>!/Quarry Ridge|Basement, north wall/.test(x.body)));

  /* ---- 4. a release: the saved page never outlives it ---- */
  const ph4=phone(dir);ph4.server[TOKEN]=packet();
  await open(ph4,LINK);await ph4.behind();
  const inst=((ph4.regs.find(r=>r.script===APP+'p-sw.js')||{}).installAsked||[]).filter(a=>/\/app\/p(\.html|\.css|-es\.js)$|\/tokens\.css$/.test(a.u));
  t('F3 install asks past the phone\'s ordinary web cache for the page files, so a page from the last release is never saved',inst.length>=4&&inst.every(a=>a.cache==='reload'||a.cache==='no-cache'),JSON.stringify(inst));
  const NEW=PH.replace('<title>','<title>Next release · ');
  ph4.site[APP+'p.html']=NEW;
  const next=await open(ph4,LINK);await ph4.behind();
  const savedPage=ph4.saved().filter(x=>x.url===APP+'p.html').map(x=>x.body);
  t('F3 with signal the new release is the page, and it replaces the saved copy',next.opened&&next.html===NEW&&savedPage.length>0&&savedPage.every(b=>b===NEW),next.why||next.html.slice(0,80));
  ph4.site[APP+'p.html']=null;
  const bad=phone(dir);bad.server[TOKEN]=packet();await open(bad,LINK);await bad.behind();
  const keepPage=bad.saved().filter(x=>x.url===APP+'p.html').map(x=>x.body)[0];
  bad.serve=(s=>u=>strip(u)===APP+'p.html'?new FakeRes('Not found',404,u):s(u))(bad.serve);
  const f404=await open(bad,LINK);await bad.behind();
  t('F3 a failed answer (a 404 while a release goes out) gives the saved page and never replaces it',f404.opened&&f404.html===keepPage&&bad.saved().filter(x=>x.url===APP+'p.html').every(x=>x.body===keepPage),f404.why);

  /* ---- 5. a network that never answers: 3.5 seconds, then the saved copy ---- */
  const slow=async(setup)=>{const p=phone(dir);p.server[TOKEN]=packet();await setup(p);await p.behind();p.net='silent';
    const c=p.controller(LINK);const t0=Date.now();let r=null;
    const timer=new Promise(res=>setTimeout(()=>res(null),6000));
    r=await Promise.race([p.load(LINK,'navigate',c).catch(()=>null),timer]);
    return {ms:Date.now()-t0,ok:!!(r&&r.ok&&/<title>SitePlumb crew link<\/title>/.test(r.body)),c:c&&c.script};};
  const [sp,sa]=await Promise.all([
    slow(async p=>{await open(p,LINK);}),
    /* the app worker alone (a phone from before the packet worker, or one where it is not in yet): p.html goes through sw.js */
    slow(async p=>{await p.register(APP+'sw.js',APP);await p.load(LINK,'navigate');})
  ]);
  t('F3 packet worker: bars and no data, the saved page comes at 3.5 seconds, not never',sp.ok&&sp.ms>=3000&&sp.ms<4500&&sp.c===APP+'p-sw.js',JSON.stringify(sp));
  t('F3 app worker: bars and no data, p.html gets the same 3.5 second limit as the app page',sa.ok&&sa.ms>=3000&&sa.ms<4500&&sa.c===APP+'sw.js',JSON.stringify(sa));

  /* ---- 6. a phone that also has the app ---- */
  const ph6=phone(dir);ph6.server[TOKEN]=packet();
  await ph6.register(APP+'sw.js',APP);
  await open(ph6,LINK);await ph6.behind();
  t('F3 a phone with the app: the app worker never keeps the link token either',tokenIn(ph6).length===0,tokenIn(ph6).join(' | '));
  t('F3 a phone with the app: the packet page has its own worker in charge of it',(ph6.controller(LINK)||{}).script===APP+'p-sw.js');
  const packetStores=()=>[...ph6.stores.keys()].filter(n=>!/^plumb-v\d/.test(n));
  const before=packetStores();
  ph6.site[APP+'sw.js']=fs.readFileSync(path.join(dir,'sw.js'),'utf8').replace(/const CACHE = 'plumb-v[^']*';/,"const CACHE = 'plumb-v9.999.0';");
  await ph6.register(APP+'sw.js',APP);
  t('F3 a new app release keeps the packet page\'s saved copies',before.length>0&&before.every(n=>ph6.stores.has(n)),JSON.stringify([...ph6.stores.keys()]));
  t('F3 and still drops its own old release',[...ph6.stores.keys()].filter(n=>/^plumb-v\d/.test(n)).join()==='plumb-v9.999.0',JSON.stringify([...ph6.stores.keys()]));
  ph6.site[APP+'p-sw.js']=PSRC+'\n/* next */';
  await ph6.register(APP+'p-sw.js',APP+'p.html');
  t('F3 a new packet worker never deletes the app\'s saved copies',ph6.stores.has('plumb-v9.999.0'),JSON.stringify([...ph6.stores.keys()]));
  ph6.net='offline';
  const appPh=await open(ph6,LINK);
  t('F3 a phone with the app: no signal still opens the saved packet',appPh.opened&&appPh.offline&&/from Sim Builder/.test(appPh.text),appPh.why||appPh.text.slice(0,120));

  /* ---- 7. a new packet worker never reloads the page ---- */
  const ph7=phone(dir);ph7.server[TOKEN]=packet();
  await open(ph7,LINK);await ph7.behind();
  const held=await open(ph7,LINK,{keepOpen:true,during:async(w,sw)=>{
    w.eval('gpToggleAsk()');const q=w.document.getElementById('gpQText');if(q){q.value='Which wall for the hose bib';q.focus();}
    ph7.site[APP+'p-sw.js']=PSRC+'\n/* a new release of the packet worker */';
    const nw=await ph7.register(APP+'p-sw.js',APP+'p.html');
    sw.et.dispatchEvent(new w.Event('controllerchange'));await sleep(200);
    sw.newer=nw.skipped&&nw.claimed;
  }});
  const hw=held.win,hq=hw.document.getElementById('gpQText');
  t('F3 a new packet worker takes over at once, and the open page keeps what the crew is typing (no reload)',hasWorker&&!!hq&&hq.value==='Which wall for the hose bib'&&hw.document.getElementById('gpAsk').classList.contains('show')&&held.nav.length===0,
    (hq&&hq.value)+' '+held.nav.join(' '));
  hw.close();
  /* ---- 8. the real Firestore takes its time to say it is offline: the saved packet still shows at about 4 seconds ---- */
  const ph8=phone(dir);ph8.server[TOKEN]=packet();
  await open(ph8,LINK);await ph8.behind();
  ph8.net='offline';ph8.fbSlow=10000;
  const t8=Date.now();
  const s8=await open(ph8,LINK,{wait:20000,ms:5200});
  t('F3 no signal, with the scripts saved: the saved packet shows at about 4 seconds, not after every slow read fails',s8.opened&&s8.offline&&/from Sim Builder/.test(s8.text)&&Date.now()-t8<6000,
    (Date.now()-t8)+' ms '+(s8.why||s8.text.slice(0,120)));
  /* bars and slow data: the saved copy at 4 seconds, then the live packet, which never wipes what the crew is typing */
  const ph9=phone(dir);ph9.server[TOKEN]=packet();
  await open(ph9,LINK);await ph9.behind();
  ph9.fbDelay=5500;ph9.server[TOKEN]=packet({builder:'Sim Builder Two'});
  const s9=await open(ph9,LINK,{wait:20000,ms:4400,keepOpen:true});
  const w9=s9.win,q9=()=>w9.document.getElementById('gpQText');
  const early9=s9.offline&&/from Sim Builder/.test(s9.text);
  w9.eval('gpToggleAsk()');if(q9()){q9().value='Is the trench open';q9().focus();}
  await sleep(1800);
  const kept9=!!q9()&&q9().value==='Is the trench open'&&w9.document.getElementById('gpAsk').classList.contains('show');
  q9().blur();w9.eval('gpToggleAsk()');await sleep(100);   /* tapping the button takes the focus off the box */
  const live9=w9.document.getElementById('body').textContent;
  t('F3 slow signal: the saved packet first, the live one after, and never over words being typed',early9&&kept9&&/Sim Builder Two/.test(live9)&&!w9.document.getElementById('gpOffline'),
    JSON.stringify({early9,kept9,live:live9.slice(0,140)}));
  w9.close();

  t('F3 neither the page nor its worker reloads or moves the page by itself',!/controllerchange/.test(PH)&&hasWorker&&!/\.navigate\(|\.reload\(|postMessage/.test(PSRC.replace(/\/\*[\s\S]*?\*\//g,'')));
  const pageScripts=[...PH.matchAll(/<script src="(https:\/\/www\.gstatic\.com\/[^"]+)"><\/script>/g)].map(m=>m[1]);
  const kept3=(/const SCRIPTS = \[([^\]]+)\]/.exec(PSRC)||[])[1]||'';
  const sdkBase=(/const SDK = '([^']+)';/.exec(PSRC)||[])[1]||'';
  const workerScripts=kept3.split(',').map(x=>x.trim().replace(/^SDK \+ '|'$/g,'')).filter(Boolean).map(f=>sdkBase+f);
  t('F3 the worker keeps exactly the scripts p.html loads',pageScripts.length===3&&pageScripts.join()===workerScripts.join()&&pageScripts.join()===PAGE_SDK.join(),pageScripts.join(' ')+' vs '+workerScripts.join(' '));
  t('F3 p.html stays under 50 KB with its worker',fs.statSync(path.join(dir,'p.html')).size<50000);
  t('F3 the site serves the packet worker',/APP_FILES=\([^)]*\bp-sw\.js\b/.test(fs.readFileSync(path.join(dir,'..','scripts','build-site.sh'),'utf8')));
}

module.exports={run,phone,open,packet};

/* alone:  node app/packetoffline.js */
if(require.main===module){
  let n=0,bad=0;
  const t=(name,ok,detail)=>{n++;if(!ok)bad++;console.log((ok?'  ok ':'  x  ')+name+(ok||detail===undefined?'':'   ['+detail+']'));};
  run({t}).then(()=>{console.log('packetoffline: '+n+' checks, '+bad+' failed');process.exit(bad?1:0);},e=>{console.log('FAIL: harness error - '+(e&&e.stack));process.exit(1);});
}
