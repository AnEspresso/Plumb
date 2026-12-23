/* qa-offline.js — C5 (#266) in real WebKit (the engine inside every iPhone): the first open with no signal, then the
 * signal coming back. The worker, its cache and the network are real here; jsdom (offlineboot.js, in the sim) cannot
 * run a service worker.
 *
 *   1. Open the app once with signal. The page's own copies of the sign-in and sync scripts (gstatic.com) are served
 *      no-store, so they never sit in the ordinary web cache: that is the phone having dropped them. Only the worker can
 *      have kept them.
 *   2. No signal, open again. Expect `typeof firebase !== 'undefined'` (the scripts came from the worker's cache).
 *      The app's styles (plumb.css, its own file since #467) and its code (plumb.js, since #481) must be there too: a page with
 *      no styles, or one that does nothing, is no use on a jobsite.
 *   3. The phone drops the worker's copies too, and the app opens with no signal: no scripts. Then the signal comes
 *      back: the page reloads by itself once and has the scripts (before C5 it stayed unsynced until closed fully).
 *
 * Used by qa-smoke.js (the engines job). Alone:  node qa-offline.js   (needs `playwright` and its WebKit, and a network
 * that reaches gstatic.com, as CI has; serves this folder itself, or the folder in QA_OFFLINE_DIR) */
'use strict';
const OTHER_SITES=/^https:\/\/(www\.gstatic\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const SDK_IN_CACHE=`(async function(){var n=0;for(const k of await caches.keys()){const c=await caches.open(k);
  for(const r of await c.keys())if(/gstatic\\.com\\/firebasejs\\//.test(r.url))n++;}return n;})()`;

/* the page's own requests to other sites go to the network, but come back no-store (never kept in the web cache) */
async function noStoreRoute(page){
  await page.route(OTHER_SITES,async route=>{
    try{
      const r=await route.fetch();
      await route.fulfill({status:r.status(),body:await r.body(),headers:{'content-type':r.headers()['content-type']||'text/javascript',
        'cache-control':'no-store','access-control-allow-origin':'*'}});
    }catch(e){
      /* the fetch failed (no signal, or the site refused): fail the request as the phone would, and say so if even that fails */
      try{await route.abort();}catch(e2){console.log('  qa-offline note: could not fail '+route.request().url()+' - '+(e2&&e2.message)+' (after '+(e&&e.message)+')');}
    }
  });
}

async function offlineBootCheck(browserType,port){
  const results=[];const t=(name,ok,detail)=>results.push({name,ok:!!ok,detail});
  const browser=await browserType.launch();
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    const page=await ctx.newPage();
    /* no pageerror check: with no signal WebKit reports every font and reCAPTCHA load it cannot make as a page error */
    const js=c=>page.evaluate(c);

    /* 1 · the first open, with signal */
    await noStoreRoute(page);
    await page.goto('http://localhost:'+port+'/index.html?demo=1',{waitUntil:'load'});
    await page.waitForFunction(()=>!!(navigator.serviceWorker&&navigator.serviceWorker.controller),null,{timeout:20000}).catch(e=>console.log('  qa-offline note: the worker did not take control within 20 s - '+(e&&e.message)));
    await page.waitForTimeout(1000);
    const online1=await js('typeof firebase');
    const kept=await js(SDK_IN_CACHE);
    t('first open with signal: the sign-in and sync scripts load, and the worker keeps all 6 at install',online1==='object'&&kept===6,
      JSON.stringify({firebase:online1,kept}));

    /* 2 · no signal, open again: the web cache never had them, so only the worker can serve them */
    await page.unrouteAll({behavior:'ignoreErrors'});
    await ctx.setOffline(true);
    await page.reload({waitUntil:'load'}).catch(e=>console.log('  qa-offline note: the reload with no signal did not finish loading - '+(e&&e.message)));
    await page.waitForTimeout(1500);
    const off=await js('typeof firebase'),onl=await js('navigator.onLine');
    t('first open with no signal (web cache cleared, worker cache kept): typeof firebase !== "undefined"',off!=='undefined'&&onl===false,
      JSON.stringify({firebase:off,onLine:onl}));

    const look=await js(`(async function(){const l=document.querySelector('link[href^="plumb.css"]');const s=getComputedStyle(document.documentElement);
      return {saved:!!(l&&await caches.match(l.href)),tap:s.getPropertyValue('--tap').trim(),paper:getComputedStyle(document.body).backgroundColor};})()`);
    t('first open with no signal: the app keeps its styles (the worker saved the exact plumb.css the page asks for)',
      look.saved&&look.tap==='48px'&&look.paper!=='rgba(0, 0, 0, 0)',JSON.stringify(look));
    const code=await js(`(async function(){const s=document.querySelector('script[src^="plumb.js"]');
      return {saved:!!(s&&await caches.match(s.src)),version:typeof PLUMB_VERSION==='string'?PLUMB_VERSION.split(' ')[0]:'',asked:s?s.src.split('?v=')[1]:'',
        houses:typeof state==='object'&&state&&state.projects?state.projects.length:0};})()`);
    t('first open with no signal: the app runs (the worker saved the exact plumb.js the page asks for, and it holds the example houses)',
      code.saved&&!!code.version&&code.version===code.asked&&code.houses>0,JSON.stringify(code));

    /* 3 · the phone dropped the worker's copies as well: open with no signal, then the signal comes back */
    await js(`(async function(){for(const k of await caches.keys()){const c=await caches.open(k);
      for(const r of await c.keys())if(/gstatic\\.com\\/firebasejs\\//.test(r.url))await c.delete(r);}return true;})()`);
    await page.reload({waitUntil:'load'}).catch(e=>console.log('  qa-offline note: the reload with no signal did not finish loading - '+(e&&e.message)));
    await page.waitForTimeout(1500);
    const none=await js('typeof firebase');
    await noStoreRoute(page);
    const reloaded=page.waitForEvent('load',{timeout:15000}).then(()=>true,()=>false);
    await ctx.setOffline(false);
    const did=await reloaded;
    if(did)await page.waitForTimeout(1500);
    const back=await js('typeof firebase');
    t('no scripts at all, then the signal comes back: the page reloads once by itself and has the sign-in and sync scripts',
      none==='undefined'&&did&&back==='object',JSON.stringify({before:none,reloaded:did,after:back}));
  }finally{
    await browser.close();
  }
  return {results};
}

module.exports={offlineBootCheck};

/* alone, locally: node qa-offline.js */
if(require.main===module){
  const http=require('http'),fs=require('fs'),path=require('path');
  const {servedFile,contentType}=require('./appfile.js');
  const PORT=8133;
  const DIR=process.env.QA_OFFLINE_DIR||__dirname;
  (async()=>{
    const {webkit}=require('playwright');
    const srv=await new Promise(res=>{const s=http.createServer((req,resp)=>{
      const f=servedFile(DIR,decodeURIComponent(req.url.split('?')[0]).replace(/^\//,''));
      resp.writeHead(200,{'Content-Type':contentType(f)});resp.end(fs.readFileSync(f));});s.listen(PORT,()=>res(s));});
    const {results}=await offlineBootCheck(webkit,PORT);
    srv.close();
    const bad=results.filter(r=>!r.ok);
    results.forEach(r=>console.log((r.ok?'  ok ':'  x  ')+r.name+(r.ok?'':'   ['+r.detail+']')));
    console.log('qa-offline: '+results.length+' checks, '+bad.length+' failed');
    process.exit(bad.length?1:0);
  })().catch(e=>{console.log('FAIL: harness error - '+e.message);process.exit(1);});
}
