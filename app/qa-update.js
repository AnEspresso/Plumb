/* qa-update.js: a new version reaches an installed phone, in real WebKit (the engine inside every iPhone), when something goes wrong.
 * The worker, its cache and the network are real here. The pretend-network half is scripts/harness-tests/appUpdate.test.js.
 *
 * Each case is its own phone and its own small web server: the app is opened, then a newer version goes live, one thing goes wrong (a
 * download or a check that hangs or fails), and the phone comes back to the app once. The new version has to be running soon after,
 * with the app never closed. The sites the app loads scripts and the font from are a second local server, so they can be made to hang.
 * On 2.768.0 all but the first case failed: the new version never came, or only at the next return.
 * The last case has words typed: the new version waits for them. That the app opens again in the same place is checked in the sim (#698),
 * because the example houses used here keep no place.
 *
 * A case that runs out of time has failed, and stays failed. After that it is watched for 60 seconds more and one block is printed
 * (update check state): what the app and the worker hold, each step of the handover to the new version and when, and what the server
 * sent. It is there because some cases fail in CI only, and where the handover stops is not known (#748).
 * A new worker takes over only when the old one has finished every event it was given. So the test server adds a small recorder to the
 * old worker it sends (spy), and the block also lists what that worker has not finished: each respondWith, waitUntil and fetch, with
 * the address it was for. The app's own sw.js is not changed. TEMPORARY, with the rest of this printing.
 *
 * Used by qa-smoke.js (the engines job, lane offline). Alone:  node qa-update.js   (needs `playwright` and its WebKit).
 * QA_UPDATE_REPEAT=5 runs the cases five times over. */
'use strict';
const http=require('http'),fs=require('fs'),path=require('path');
const {servedFile,contentType}=require('./appfile.js');
const NOW=/plumb-v([\d.]+)/.exec(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8'))[1],NEXT='999.0.0';
/* how long a phone may take. Generous for a small, busy machine: a case ends as soon as the new version is running, and on 2.768.0 it
   never came however long the wait. A hung app file is given up on after 15 seconds (STALL in sw.js), so that case has its own limit */
const SOON=30000;
const WEATHER=['https://geocoding-api.open-meteo.com','https://api.open-meteo.com'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
/* how much longer a failed case is watched, to learn whether the new version ever came. No check waits on it */
const WATCH_MORE=60000;
/* p, or `or` when it has not answered in ms: a hung page must not hang the report */
const within=(p,ms,or)=>{let timer;return Promise.race([p,new Promise(ok=>{timer=setTimeout(()=>ok(or),ms);})]).finally(()=>clearTimeout(timer));};

async function site(c){
  const s={live:NOW,hang:()=>false,fail:()=>false,asked:[]};let other=0;
  const answer=outside=>(req,resp)=>{
    const u=req.url;
    const note=what=>{if(!outside)s.asked.push({at:Date.now(),what:u+'  '+what});};   /* for the report: sw.js and the app's files */
    if(s.hang(u)){note('never answered');return;}
    if(s.fail(u)){note('answered 503');resp.writeHead(503);resp.end();return;}
    if(outside){resp.writeHead(200,{'Content-Type':/font/.test(u)?'text/css':'text/javascript','Access-Control-Allow-Origin':'*',
      'Cache-Control':c.dropped?'no-store':'public, max-age=31536000'});resp.end('/* ok */');return;}
    const f=servedFile(__dirname,decodeURIComponent(u.split('?')[0]).replace(/^\//,''));let body=fs.readFileSync(f);
    if(/\.(js|html)$/.test(f))body=String(body).split(NOW).join(s.live).split('https://www.gstatic.com/').join('http://localhost:'+other+'/').split('https://fonts.googleapis.com/').join('http://localhost:'+other+'/font/');
    if(c.weather&&/\.(js|html)$/.test(f))for(const h of WEATHER)body=body.split(h).join('http://localhost:'+other);   /* and the page's rule for what it may ask */
    note(s.live===NOW?'sent old':'sent new');
    if(s.live===NOW&&/^\/sw\.js/.test(u))body='('+spy+')();\n'+body;   /* TEMPORARY: the recorder, in the old worker only */
    resp.writeHead(200,{'Content-Type':contentType(f)});resp.end(body);};
  const servers=[http.createServer(answer(true)),http.createServer(answer(false))];
  for(const x of servers)await new Promise(r=>x.listen(0,r));
  other=servers[0].address().port;if(c.weather)s.hang=WEATHER_ASK;s.url='http://localhost:'+servers[1].address().port+'/index.html?demo=1';
  s.close=()=>servers.forEach(x=>{x.closeAllConnections();x.close();});
  return s;
}
/* TEMPORARY (diagnostic). Added in front of the OLD worker by the test server, never in app/sw.js. It writes down when each thing starts
   and ends. Every call is passed on as made and its own answer is given back, nothing is waited for, no event is held open, and only
   words are kept (never a request or a response), so it does not change how long the worker or an answer lives.
   It is read only after a case has already failed: the page then asks for the list with a message (readOld). */
function spy(){
  const began=Date.now(),log=[];let events=0;
  const note=(kind,url,event)=>{const row={kind,url,event,from:Date.now(),to:0,how:''};log.push(row);return row;};
  const end=(row,how)=>{if(!row.to){row.to=Date.now();row.how=how;}};
  const follow=(p,row)=>{Promise.resolve(p).then(()=>end(row,'ended'),e=>end(row,'failed: '+(e&&e.message)));};
  const ids=new WeakMap();   /* weak: an event is not kept by being numbered */
  const idOf=e=>{if(!ids.has(e))ids.set(e,++events);return e.type+' event '+ids.get(e);};
  const addr=e=>e.request?e.request.url+(e.request.mode==='navigate'?' (opening the page)':''):'(no address)';
  for(const type of ['install','activate','fetch','message'])self.addEventListener(type,e=>{
    if(e.data==='QA_OLD_WORKER'){e.ports[0].postMessage({began,now:Date.now(),log});return;}
    end(note('event',addr(e),idOf(e)),'given to the worker');});
  const held=(proto,call)=>{const real=proto[call];proto[call]=function(p){const row=note(call,addr(this),idOf(this));follow(p,row);return real.apply(this,arguments);};};
  held(ExtendableEvent.prototype,'waitUntil');held(FetchEvent.prototype,'respondWith');
  const call=(on,name,url)=>{const real=on[name];on[name]=function(){const row=note(name,url(this,arguments),'');const p=real.apply(this,arguments);follow(p,row);return p;};};
  const of=q=>typeof q==='string'?new URL(q,location.href).href:String(q&&q.url||q);
  call(self,'fetch',(_,a)=>of(a[0]));
  /* the steps those wait on: reading an answer to its end, and saving it */
  call(Response.prototype,'text',t=>t.url);call(Cache.prototype,'put',(_,a)=>of(a[0]));
  call(ServiceWorkerRegistration.prototype,'update',t=>t.scope);
}
const failsFor=(re,ms)=>{const end=Date.now()+ms;return u=>re.test(u)&&Date.now()<end;};
const WEATHER_ASK=u=>/^\/v1\/(search|forecast)\?/.test(u);
const once=re=>{let n=0;return u=>re.test(u)&&n++<1;};

/* wrong: what goes wrong as the new version goes live. first: the app was opened only once, so that page started with no worker */
const CASES=[
  ['nothing goes wrong',{}],
  ['the font and the sign-in scripts never answer',{dropped:1,wrong:s=>{s.hang=u=>/^\/font\/|firebasejs/.test(u);}}],
  ['the same, with their copies still in the phone web cache',{wrong:s=>{s.hang=u=>/^\/font\/|firebasejs/.test(u);}}],
  ['one app file never answers',{soon:50000,wrong:s=>{s.hang=once(/p-es\.js/);}}],
  ['the app files fail for 3 seconds',{wrong:s=>{s.fail=failsFor(/p-es\.js/,3000);}}],
  ['the look for a new version fails for 3 seconds',{wrong:s=>{s.fail=failsFor(/\/sw\.js/,3000);}}],
  ['a new install, never closed since its first open',{first:1}],
  ['the first register failed',{register:1}],
  ['the weather never answers, asked for before the new version is live',{weather:1}],
  ['words are being typed',{typing:1}],
];
const version=p=>p.evaluate(()=>typeof PLUMB_VERSION==='string'?PLUMB_VERSION.split(' ')[0]:'').catch(()=>'');   /* '' while the page is loading */
async function arrives(p,ms){const t0=Date.now();while(Date.now()-t0<ms){if(await version(p)===NEXT)return Date.now()-t0;await sleep(150);}return 0;}

/* Runs in each page of the phone, before the app's own code. It only listens: each step of the handover from the old worker to the new
   one goes out as a console line with its time, so it is kept when the app reloads itself. The calls it watches are passed on as made. */
function listen(){
  const sw=navigator.serviceWorker;if(!sw||window!==window.top)return;   /* the app's page, not a frame in it */
  const note=what=>console.debug('QAUPDATE '+JSON.stringify({at:Date.now(),what}));
  note('page opened, '+(sw.controller?'with':'without')+' a worker in control');
  addEventListener('DOMContentLoaded',()=>note('page read, version '+(typeof PLUMB_VERSION==='string'?PLUMB_VERSION.split(' ')[0]:'(none)')));
  addEventListener('pagehide',()=>note('page closing or reloading'));
  const seen=[];   /* the workers are held here, so their events keep coming */
  const follow=w=>{
    if(!w||seen.indexOf(w)>=0)return;
    const n=seen.push(w);note('worker '+n+' first seen: '+w.state);
    w.addEventListener('statechange',()=>note('worker '+n+' is now: '+w.state));};
  sw.ready.then(reg=>{
    follow(reg.active);follow(reg.waiting);follow(reg.installing);
    reg.addEventListener('updatefound',()=>{note('updatefound');follow(reg.installing);});
  });
  sw.addEventListener('controllerchange',()=>note('controllerchange'));
  const post=ServiceWorker.prototype.postMessage;
  ServiceWorker.prototype.postMessage=function(m){if(m==='SKIP_WAITING')note('the app posted skip-waiting');return post.apply(this,arguments);};
  const watch=(proto,call)=>{const real=proto[call];proto[call]=function(){
    note(call+'() called');const done=real.apply(this,arguments);
    done.then(()=>note(call+'() ended'),e=>note(call+'() failed: '+e.message));
    return done;};};
  watch(ServiceWorkerContainer.prototype,'register');watch(ServiceWorkerRegistration.prototype,'update');
}

/* What the app and the worker hold now. For a page that cannot be read (hung, or part way through a reload) it says that instead.
   controllerVersion: the worker file has one address for every version, so the controlling worker is asked for its cache name, which
   has the version in it. */
async function readState(p){
  const read=p.evaluate(async()=>{
    const get=f=>{try{return f();}catch(e){return e.name==='ReferenceError'?'(closure-scoped)':'(threw: '+e.message+')';}};
    const out={};
    out._formMine=get(()=>[..._formMine].map(([key,m])=>({key,was:m.was,set:m.set})));   /* read first: formDirty() tidies it */
    out.swTypingOpen=get(()=>swTypingOpen());
    out.swPhotoOpen=get(()=>swPhotoOpen());
    out.formDirty=get(()=>formDirty());
    out.tourCatch=get(()=>{const e=document.getElementById('tourCatch');if(!e)return 'not in the page';
      const c=getComputedStyle(e),r=e.getBoundingClientRect();return {display:c.display,visibility:c.visibility,width:r.width,height:r.height};});
    out.reloading=get(()=>reloading);
    out.hadController=get(()=>hadController);
    out.PLUMB_VERSION=get(()=>PLUMB_VERSION.split(' ')[0]);
    const worker=w=>w?{state:w.state,scriptURL:w.scriptURL}:null;
    const reg=await navigator.serviceWorker.getRegistration(),ctl=navigator.serviceWorker.controller;
    out.installing=worker(reg&&reg.installing);out.waiting=worker(reg&&reg.waiting);out.active=worker(reg&&reg.active);out.controller=worker(ctl);
    out.controllerVersion=ctl?await new Promise(ok=>{const c=new MessageChannel();c.port1.onmessage=e=>ok(e.data);setTimeout(()=>ok('(no answer in 3 s)'),3000);ctl.postMessage('VERSION',[c.port2]);}):null;
    return out;
  }).then(out=>Object.entries(out).map(([k,v])=>'    '+k+': '+JSON.stringify(v)),e=>['    the page could not be read: '+String(e&&e.message).split('\n')[0]]);
  return within(read,10000,['    the page did not answer in 10 s']);
}

/* TEMPORARY (diagnostic): what the old worker, still the active one, has not finished, from its recorder (spy) */
async function readOld(p,at){
  const ask=p.evaluate(async()=>{
    const reg=await navigator.serviceWorker.getRegistration(),w=reg&&reg.active;if(!w)return null;
    return new Promise(ok=>{const c=new MessageChannel();c.port1.onmessage=e=>ok(e.data);setTimeout(()=>ok(null),3000);w.postMessage('QA_OLD_WORKER',[c.port2]);});
  }).catch(()=>null);
  const got=await within(ask,10000,null);
  if(!got)return ['  the old worker: no answer from its recorder (the new one is in, or it cannot be reached)'];
  const line=r=>at(r.from)+r.kind+(r.event?' of '+r.event:'')+'  '+r.url;
  const open=got.log.filter(r=>!r.to);
  return ['  the old worker started at '+at(got.began).trim()+'. NOT FINISHED at '+at(got.now).trim()+': '+(open.length||'nothing'),
    ...open.map(r=>'    '+line(r)+'  open for '+(got.now-r.from)+' ms'),
    '  everything the old worker did:',...got.log.map(r=>'    '+line(r)+'  '+(r.to?r.how+(r.kind==='event'?'':' after '+(r.to-r.from)+' ms'):'NOT FINISHED'))];
}

/* the handover, step by step: the first time each was seen after the new version went live */
const STEPS=[
  ['the page looked for a new version (update() called)',/^update\(\) called$/],
  ['the new worker was found (updatefound)',/^updatefound$/],
  ['it was installed, or waiting',/is now: installed$/],
  ['the app asked it to take over (skip-waiting; sw.js also does this itself at install)',/posted skip-waiting$/],
  ['it was activated',/is now: activated$/],
  ['controllerchange fired',/^controllerchange$/],
];
/* One block for a case that ran out of time, printed in one piece. run: {p, s, steps, start, live}. live is 0 when the case stopped
   before the new version went live, and then there is nothing to wait for: times are from the start of the case. */
async function report(label,why,run){
  const {p,s,steps,start,live}=run,zero=live||start;
  const at=ms=>String(ms-zero).padStart(7)+' ms  ';
  const lines=['--- update check state: '+label+' ---','  '+why+', '+(Date.now()-zero)+' ms after '+(live?'the new version went live':'the case started'),
    '  when it ran out of time:',...await readState(p),...await readOld(p,at)];
  if(live){
    let came=0;const from=Date.now();
    while(!came&&Date.now()-from<WATCH_MORE){if(await within(version(p),5000,'')===NEXT)came=Date.now()-live;else await sleep(150);}
    lines.push('  watched '+WATCH_MORE/1000+' s more: '+(came?'the new version arrived, '+came+' ms after it went live':'the new version never arrived'),
      '  after watching:',...await readState(p));
  }
  lines.push('  the handover, times from when '+(live?'the new version went live':'the case started')+':');
  for(const [name,re] of STEPS){const e=steps.find(x=>x.at>=zero&&re.test(x.what));lines.push('    '+name+': '+(e?(e.at-zero)+' ms':'never'));}
  lines.push('  every step seen:',...steps.slice().sort((a,b)=>a.at-b.at).map(e=>at(e.at)+e.what),
    '  asked of the app server (old or new: the version live when it answered):',...s.asked.map(e=>at(e.at)+e.what),
    '--- end of update check state ---');
  console.log(lines.join('\n'));
}
/* the report is only to learn from: one that breaks says so and changes no result */
const tell=(label,why,run)=>report(label,why,run).catch(e=>console.log('update check state: '+label+': could not be printed, '+String(e&&e.message).split('\n')[0]));

async function oneCase(browser,name,c,t,label){
  const s=await site(c);const ctx=await browser.newContext({viewport:{width:390,height:844}});
  const run={s,p:null,steps:[],start:Date.now(),live:0};
  const mark=what=>run.steps.push({at:Date.now(),what});
  try{
    await ctx.addInitScript(listen);
    const p=run.p=await ctx.newPage();
    p.on('console',m=>{const x=m.text();if(x.startsWith('QAUPDATE '))run.steps.push(JSON.parse(x.slice(9)));});
    await p.goto(s.url,{waitUntil:'load'});
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:SOON});
    if(c.register){await p.evaluate(()=>navigator.serviceWorker.getRegistration().then(r=>r.unregister()));s.fail=failsFor(/\/sw\.js/,1500);}
    if(!c.first)await p.goto(s.url,{waitUntil:'load'});
    if(c.register)await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:SOON});
    await sleep(800);
    await p.evaluate(()=>{if(document.getElementById('tourCatch'))tourEnd('done');});
    if(c.typing)await p.evaluate(()=>{openFieldNote();const b=document.getElementById('caption');b.value='Beam is cut short';b.dispatchEvent(new Event('input',{bubbles:true}));});
    s.live=NEXT;if(c.wrong)c.wrong(s);
    run.live=Date.now();mark('--- the new version goes live, and the one return to the app ---');
    await p.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));});   /* back to the app, once */
    if(c.typing){
      const early=await arrives(p,5000);const kept=await p.evaluate(()=>document.getElementById('caption').value);
      t('new version while words are being typed: it waits and the words stay',!early&&kept==='Beam is cut short',early+' '+kept);
      await p.evaluate(()=>{closeSheet();});mark('--- the sheet is closed ---');
      const ms=await arrives(p,SOON);
      t('and once the sheet is closed the new version is running',ms>0,ms);
      if(!(ms>0))await tell(label,'the new version was not running '+SOON+' ms after the sheet was closed',run);
      return;}
    const ms=await arrives(p,c.soon||SOON);
    t('new version, '+name+': it is running after one return, with the app never closed',ms>0,ms||'not in '+(c.soon||SOON)+' ms');
    if(!ms)await tell(label,'the new version was not running after '+(c.soon||SOON)+' ms',run);
  }catch(e){
    const why=String(e&&e.message);
    t('new version, '+name+': the check ran',false,why.slice(0,140));
    if(run.p)await tell(label,'the check stopped: '+why.split('\n')[0].slice(0,140),run);
  }
  finally{await ctx.close();s.close();}
}
/* repeat: TEMPORARY: remove before #748 merges. The cases run this many times over, each time in a new browser and the same way, so a
   failure that comes now and then is caught with its report. Each result says which time it was, and each failure still fails. */
async function updateCheck(browserType,repeat=1){
  const results=[];
  for(let n=1;n<=repeat;n++){
    const which=repeat>1?' (repeat '+n+' of '+repeat+')':'',t0=Date.now();
    const t=(name,ok,detail)=>results.push({name:name+which,ok:!!ok,detail});
    const browser=await browserType.launch();
    const list=CASES.slice();   /* three phones at a time: they are nearly all waiting */
    try{await Promise.all([0,1,2].map(async()=>{while(list.length){const [name,c]=list.shift();await oneCase(browser,name,c,t,name+which);}}));}
    finally{await browser.close();}
    if(which)console.log('update checks'+which+': '+Math.round((Date.now()-t0)/1000)+' s, '+results.filter(r=>!r.ok).length+' failed so far');
  }
  return {results};
}
module.exports={updateCheck};

/* alone, locally: node qa-update.js */
if(require.main===module)(async()=>{
  const {webkit}=require('playwright');const {results}=await updateCheck(webkit,Number(process.env.QA_UPDATE_REPEAT)||1);const bad=results.filter(r=>!r.ok);
  results.forEach(r=>console.log((r.ok?'  ok ':'  x  ')+r.name+(r.ok?'':'   ['+r.detail+']')));
  console.log('qa-update: '+results.length+' checks, '+bad.length+' failed');process.exit(bad.length?1:0);
})().catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
