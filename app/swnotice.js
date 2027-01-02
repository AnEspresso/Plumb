/* swnotice.js: what a phone does with a notice, now that the worker (sw.js) has no push library in it.
 *
 * The worker used to load the push library from another site before it could start, and in Safari one stuck answer there kept every new
 * version of the app away (scripts/harness-tests/appUpdate.test.js, qa-update.js). It now does the library's part itself. This runs the
 * real library (the firebase package the tests install) and the real sw.js side by side, each in its own pretend worker, gives both the
 * same notices, and compares what the phone shows and what an open app is told. Used by sim.js. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const FB=path.dirname(require.resolve('firebase/package.json'));
const CONFIG={apiKey:'k',projectId:'p',messagingSenderId:'1',appId:'1:1:web:1'};

/* a pretend worker: the app windows on the phone, what was shown and what each window was told */
function phoneWorker(windows){
  const on={},shown=[],told=[],opened=[];
  const wins=windows.map((v,i)=>({url:'https://siteplumb.com/app/',visibilityState:v,focus:async()=>{},postMessage:m=>told.push([i,JSON.parse(JSON.stringify(m))])}));
  class ServiceWorkerRegistration{showNotification(title,o){shown.push(JSON.parse(JSON.stringify([title,o])));return Promise.resolve();}}
  class PushSubscription{getKey(){}}
  class ServiceWorkerGlobalScope{}
  const g={console:{log(){},warn(){},error(){},info(){},debug(){}},setTimeout,clearTimeout,URL,TextEncoder,TextDecoder,atob,btoa,crypto:globalThis.crypto,
    location:{origin:'https://siteplumb.com',href:'https://siteplumb.com/app/sw.js',hostname:'siteplumb.com'},navigator:{onLine:true,cookieEnabled:true,serviceWorker:{}},
    indexedDB:{open(){return {};},databases:async()=>[]},caches:{keys:async()=>[]},fetch:()=>new Promise(()=>{}),Request:class{},Response:class{},AbortController,
    PushManager:class{},Notification:{maxActions:2},ServiceWorkerRegistration,PushSubscription,ServiceWorkerGlobalScope,
    clients:{matchAll:async()=>wins,openWindow:async u=>{opened.push(u);}},registration:new ServiceWorkerRegistration(),skipWaiting(){},importScripts(){throw new Error('no other site');},
    addEventListener:(k,f)=>{(on[k]=on[k]||[]).push(f);}};
  g.self=g;g.globalThis=g;vm.createContext(g);
  return {g,shown,told,opened,
    /* tap the last notice shown */
    tap:async()=>{const work=[];(on.notificationclick||[]).forEach(f=>f({notification:{data:shown[shown.length-1][1].data,close(){}},waitUntil:p=>work.push(p)}));await Promise.all(work);},
    push:async body=>{
    const data=body===null?null:{json:()=>JSON.parse(body),text:()=>body};const work=[];
    (on.push||[]).forEach(f=>f({data,waitUntil:p=>work.push(p)}));await Promise.all(work);}};
}
const sw=windows=>{const p=phoneWorker(windows);vm.runInContext(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8'),p.g);return p;};
const library=windows=>{const p=phoneWorker(windows);
  for(const f of ['firebase-app-compat.js','firebase-messaging-compat.js'])vm.runInContext(fs.readFileSync(path.join(FB,f),'utf8'),p.g);
  vm.runInContext('firebase.initializeApp('+JSON.stringify(CONFIG)+');firebase.messaging();',p.g);return p;};

/* the notice the server sends (functions: words, a tag, and the key and house of what it is about) */
const WORDED={from:'746860454898',fcmMessageId:'m1',notification:{title:'Approval waiting',body:'9 Birch Rd: tile',icon:'https://siteplumb.com/icon-192.png',tag:'inv:1'},
  fcmOptions:{link:'https://siteplumb.com/app/?nk=inv%3A1'},data:{key:'inv:1',site:'s9b'}};
const DATA={from:'746860454898',data:{key:'bk:7',site:'s9b',title:'Crew confirmed',body:'Oak Plumbing, Tuesday'}};

async function noticeChecks(t){
  const both=async(windows,body)=>{const a=library(windows),b=sw(windows);await a.push(body);await b.push(body);return {lib:{shown:a.shown,told:a.told},ours:{shown:b.shown,told:b.told}};};
  const same=r=>JSON.stringify(r.lib)===JSON.stringify(r.ours);
  let r=await both([],JSON.stringify(WORDED));
  t('notice, app closed: the worker shows it exactly as the push library did',r.lib.shown.length===1&&same(r),JSON.stringify(r));
  for(const [what,n,key] of [['the server worded',WORDED,'inv:1'],['the worker words itself',DATA,'bk:7']]){
    const shut=sw([]),open=sw(['hidden']);
    await shut.push(JSON.stringify(n));await shut.tap();await open.push(JSON.stringify(n));await open.tap();
    t('a notice '+what+' keeps its key and house: a tap opens the app with them',shut.opened.length===1&&shut.opened[0]==='./?nk='+encodeURIComponent(key)+'&ns=s9b',JSON.stringify(shut.opened));
    t('and an app already open is told them instead',open.opened.length===0&&JSON.stringify(open.told.pop())===JSON.stringify([0,{type:'plumb-notice-tap',key,site:'s9b'}]),JSON.stringify(open.told));}
  r=await both(['hidden'],JSON.stringify(WORDED));
  t('notice, app open but not on screen: the same as the push library did',r.lib.shown.length===1&&r.lib.told.length===0&&same(r),JSON.stringify(r));
  r=await both(['visible','hidden'],JSON.stringify(WORDED));
  t('notice, app on screen: every window is told in the shape the page listens for, and nothing is shown twice',r.lib.shown.length===0&&r.lib.told.length===2&&r.ours.told[0][1].isFirebaseMessaging===true&&same(r),JSON.stringify(r));
  let p=sw([]);await p.push(JSON.stringify(DATA));await p.push(JSON.stringify(DATA));
  t('a notice with data only is worded and shown here, once',p.shown.length===1&&p.shown[0][0]==='Crew confirmed'&&p.shown[0][1].body==='Oak Plumbing, Tuesday'&&p.shown[0][1].data.key==='bk:7'&&p.shown[0][1].data.site==='s9b',JSON.stringify(p.shown));
  for(const [what,body] of [['no data at all',null],['plain words','Rain tomorrow'],['a number','5']]){
    p=sw([]);await p.push(body);
    t('a notice with '+what+' still shows something (an iPhone turns notices off for an app that shows nothing)',p.shown.length===1&&!!p.shown[0][0],JSON.stringify(p.shown));}
}
module.exports={noticeChecks};
