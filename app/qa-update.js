/* qa-update.js: a new version reaches an installed phone, in real WebKit (the engine inside every iPhone), when something goes wrong.
 * The worker, its cache and the network are real here. The pretend-network half is scripts/harness-tests/appUpdate.test.js.
 *
 * Each case is its own phone and its own small web server: the app is opened, then a newer version goes live, one thing goes wrong (a
 * download or a check that hangs or fails), and the phone comes back to the app once. The new version has to be running soon after,
 * with the app never closed. The sites the app loads scripts and the font from are a second local server, so they can be made to hang.
 * On 2.768.0 all but the first case failed: the new version never came, or only at the next return.
 * The weather case: the old worker held a weather request that never answered, and a new worker cannot take over until the old one has
 * finished everything it was given, so the new version never came. The other cases ask the real weather service, which now and then
 * does not answer.
 * The last case has words typed: the new version waits for them. That the app opens again in the same place is checked in the sim (#698),
 * because the example houses used here keep no place.
 *
 * Used by qa-smoke.js (the engines job, lane offline). Alone:  node qa-update.js   (needs `playwright` and its WebKit). */
'use strict';
const http=require('http'),fs=require('fs'),path=require('path');
const {servedFile,contentType}=require('./appfile.js');
const NOW=/plumb-v([\d.]+)/.exec(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8'))[1],NEXT='999.0.0';
/* how long a phone may take. Generous for a small, busy machine: a case ends as soon as the new version is running, and on 2.768.0 it
   never came however long the wait. A hung app file is given up on after 15 seconds (STALL in sw.js), so that case has its own limit */
const SOON=30000;
const WEATHER=['https://geocoding-api.open-meteo.com','https://api.open-meteo.com'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function site(c){
  const s={live:NOW,hang:()=>false,fail:()=>false};let other=0;
  const answer=outside=>(req,resp)=>{
    const u=req.url;
    if(s.hang(u))return;
    if(s.fail(u)){resp.writeHead(503);resp.end();return;}
    if(outside){resp.writeHead(200,{'Content-Type':/font/.test(u)?'text/css':'text/javascript','Access-Control-Allow-Origin':'*',
      'Cache-Control':c.dropped?'no-store':'public, max-age=31536000'});resp.end('/* ok */');return;}
    const f=servedFile(__dirname,decodeURIComponent(u.split('?')[0]).replace(/^\//,''));let body=fs.readFileSync(f);
    if(/\.(js|html)$/.test(f))body=String(body).split(NOW).join(s.live).split('https://www.gstatic.com/').join('http://localhost:'+other+'/').split('https://fonts.googleapis.com/').join('http://localhost:'+other+'/font/');
    if(c.weather&&/\.(js|html)$/.test(f))for(const h of WEATHER)body=body.split(h).join('http://localhost:'+other);   /* and the page's rule for what it may ask */
    resp.writeHead(200,{'Content-Type':contentType(f)});resp.end(body);};
  const servers=[http.createServer(answer(true)),http.createServer(answer(false))];
  for(const x of servers)await new Promise(r=>x.listen(0,r));
  other=servers[0].address().port;if(c.weather)s.hang=WEATHER_ASK;s.url='http://localhost:'+servers[1].address().port+'/index.html?demo=1';
  s.close=()=>servers.forEach(x=>{x.closeAllConnections();x.close();});
  return s;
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

/* The words-are-being-typed case has failed in CI and the cause is not known (#748). When its new version does not come, and only then,
   this prints what the app and the worker hold, as one block. It changes no check and no limit on one. For a page that cannot be read
   (hung, or part way through a reload) the block says that instead. controllerVersion: the worker file has one address for every version, so the
   controlling worker is asked for its cache name, which has the version in it. */
async function printState(p){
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
  }).then(out=>Object.entries(out).map(([k,v])=>'  '+k+': '+JSON.stringify(v)),e=>['  the page could not be read: '+String(e&&e.message).split('\n')[0]]);
  let timer;const late=new Promise(ok=>{timer=setTimeout(()=>ok(['  the page did not answer in 10 s']),10000);});
  const lines=await Promise.race([read,late]);clearTimeout(timer);
  console.log(['--- update check state: words are being typed, the new version is not running ---',...lines,'--- end of update check state ---'].join('\n'));
}

async function oneCase(browser,name,c,t){
  const s=await site(c);const ctx=await browser.newContext({viewport:{width:390,height:844}});
  try{
    const p=await ctx.newPage();
    await p.goto(s.url,{waitUntil:'load'});
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:SOON});
    if(c.register){await p.evaluate(()=>navigator.serviceWorker.getRegistration().then(r=>r.unregister()));s.fail=failsFor(/\/sw\.js/,1500);}
    if(!c.first)await p.goto(s.url,{waitUntil:'load'});
    if(c.register)await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:SOON});
    await sleep(800);
    await p.evaluate(()=>{if(document.getElementById('tourCatch'))tourEnd('done');});
    if(c.typing)await p.evaluate(()=>{openFieldNote();const b=document.getElementById('caption');b.value='Beam is cut short';b.dispatchEvent(new Event('input',{bubbles:true}));});
    s.live=NEXT;if(c.wrong)c.wrong(s);
    await p.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));});   /* back to the app, once */
    if(c.typing){
      const early=await arrives(p,5000);const kept=await p.evaluate(()=>document.getElementById('caption').value);
      t('new version while words are being typed: it waits and the words stay',!early&&kept==='Beam is cut short',early+' '+kept);
      await p.evaluate(()=>{closeSheet();});
      const ms=await arrives(p,SOON);
      if(!(ms>0))await printState(p);
      t('and once the sheet is closed the new version is running',ms>0,ms);
      return;}
    const ms=await arrives(p,c.soon||SOON);
    t('new version, '+name+': it is running after one return, with the app never closed',ms>0,ms||'not in '+(c.soon||SOON)+' ms');
  }catch(e){t('new version, '+name+': the check ran',false,String(e&&e.message).slice(0,140));}
  finally{await ctx.close();s.close();}
}
async function updateCheck(browserType){
  const results=[];const t=(name,ok,detail)=>results.push({name,ok:!!ok,detail});
  const browser=await browserType.launch();
  const list=CASES.slice();   /* three phones at a time: they are nearly all waiting */
  try{await Promise.all([0,1,2].map(async()=>{while(list.length){const [n,c]=list.shift();await oneCase(browser,n,c,t);}}));}
  finally{await browser.close();}
  return {results};
}
module.exports={updateCheck};

/* alone, locally: node qa-update.js */
if(require.main===module)(async()=>{
  const {webkit}=require('playwright');const {results}=await updateCheck(webkit);const bad=results.filter(r=>!r.ok);
  results.forEach(r=>console.log((r.ok?'  ok ':'  x  ')+r.name+(r.ok?'':'   ['+r.detail+']')));
  console.log('qa-update: '+results.length+' checks, '+bad.length+' failed');process.exit(bad.length?1:0);
})().catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
