/* swnotice.js: what a phone does with a notice, now that the worker (sw.js) has no push library in it.
 *
 * The worker used to load the push library from another site before it could start, and in Safari one stuck answer there kept every new
 * version of the app away (scripts/harness-tests/appUpdate.test.js, qa-update.js). It now does the library's part itself. This runs the
 * real library (the firebase package the tests install) and the real sw.js side by side, each in its own pretend worker, gives both the
 * same notices, and compares what the phone shows and what an open app is told. With the app on screen they differ on purpose: the library
 * shows nothing there, and an iPhone ends an app's alerts after three pushes that show nothing (phoneWorker counts them the same way).
 * Used by sim.js. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const FB=path.dirname(require.resolve('firebase/package.json'));
const CONFIG={apiKey:'k',projectId:'p',messagingSenderId:'1',appId:'1:1:web:1'};

/* a pretend worker: the app windows on the phone, what was shown and what each window was told */
function phoneWorker(windows){
  const on={},shown=[],told=[],opened=[];let cards=[],silent=0,ended=false;   /* cards: what is on the phone now, one per tag */
  const wins=windows.map((v,i)=>({url:'https://siteplumb.com/app/',visibilityState:v,focus:async()=>{},postMessage:m=>told.push([i,JSON.parse(JSON.stringify(m))])}));
  class ServiceWorkerRegistration{showNotification(title,o){shown.push(JSON.parse(JSON.stringify([title,o])));
    const c={title,tag:o.tag||'',data:o.data,close(){cards=cards.filter(x=>x!==c);}};cards=cards.filter(x=>!c.tag||x.tag!==c.tag).concat(c);return Promise.resolve();}
    async getNotifications(f){return cards.filter(c=>!f||!f.tag||c.tag===f.tag);}}
  class PushSubscription{getKey(){}}
  class ServiceWorkerGlobalScope{}
  const g={console:{log(){},warn(){},error(){},info(){},debug(){}},setTimeout,clearTimeout,URL,TextEncoder,TextDecoder,atob,btoa,crypto:globalThis.crypto,
    location:{origin:'https://siteplumb.com',href:'https://siteplumb.com/app/sw.js',hostname:'siteplumb.com'},navigator:{onLine:true,cookieEnabled:true,serviceWorker:{}},
    indexedDB:{open(){return {};},databases:async()=>[]},caches:{keys:async()=>[]},fetch:()=>new Promise(()=>{}),Request:class{},Response:class{},AbortController,
    PushManager:class{},Notification:{maxActions:2},ServiceWorkerRegistration,PushSubscription,ServiceWorkerGlobalScope,
    clients:{matchAll:async()=>wins,openWindow:async u=>{opened.push(u);}},registration:new ServiceWorkerRegistration(),skipWaiting(){},importScripts(){throw new Error('no other site');},
    addEventListener:(k,f)=>{(on[k]=on[k]||[]).push(f);}};
  g.self=g;g.globalThis=g;vm.createContext(g);
  return {g,shown,told,opened,cards:()=>cards.map(c=>c.title),ended:()=>ended,appShows:(title,o)=>g.registration.showNotification(title,o),
    /* tap the last notice shown */
    tap:async()=>{const work=[];(on.notificationclick||[]).forEach(f=>f({notification:{data:shown[shown.length-1][1].data,close(){}},waitUntil:p=>work.push(p)}));await Promise.all(work);},
    push:async body=>{
    if(ended)return;const before=shown.length;
    const data=body===null?null:{json:()=>JSON.parse(body),text:()=>body};const work=[];
    (on.push||[]).forEach(f=>f({data,waitUntil:p=>work.push(p)}));const r=await Promise.allSettled(work);
    if((shown.length===before||r.some(x=>x.status==='rejected'))&&++silent>=3)ended=true;}};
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
  t('notice, app open but not on screen: shown exactly as the push library did',r.lib.shown.length===1&&JSON.stringify(r.lib.shown)===JSON.stringify(r.ours.shown),JSON.stringify(r));
  /* with the app on screen the worker still shows it, and tells every window in a shape only this release's page knows */
  for(const [what,n,title] of [['the server worded',WORDED,'Approval waiting'],['with data only',DATA,'Crew confirmed']])for(const windows of [[],['hidden'],['visible'],['visible','hidden']]){
    const p=sw(windows);await p.push(JSON.stringify(n));
    t('A3 a notice '+what+', app '+(windows.join(' and ')||'closed')+': the worker shows exactly one',p.shown.length===1&&p.shown[0][0]===title&&JSON.stringify(p.cards())===JSON.stringify([title]),JSON.stringify(p.shown));
    t('A3 and every window is told once, never in the shape an older page would show again',p.told.length===windows.length&&p.told.every(([,m])=>m.type==='plumb-notice'&&!m.isFirebaseMessaging&&m.title===title&&m.key===n.data.key&&m.site==='s9b'&&!!m.body),JSON.stringify(p.told));}
  for(const [who,make,lives] of [['the push library, as before',library,false],['this worker',sw,true]]){
    const p=make(['visible']);for(let i=1;i<=6;i++)await p.push(JSON.stringify({notification:{title:'N'+i,body:'b',tag:'k'+i},data:{key:'k'+i}}));
    t('A3 five in a row with the app on screen, then one more: '+who+(lives?' shows all six':' loses the phone its alerts'),p.ended()!==lives&&p.shown.length===(lives?6:0),p.ended()+' '+p.shown.length);}
  let p=sw([]);await p.push(JSON.stringify(DATA));await p.push(JSON.stringify(DATA));
  t('a notice with data only is worded here. Sent twice it is one card, and the second does not ding',p.cards().length===1&&p.shown.length===2&&p.shown[1][1].silent===true&&!p.shown[0][1].silent&&p.shown[0][0]==='Crew confirmed'&&p.shown[0][1].body==='Oak Plumbing, Tuesday'&&p.shown[0][1].data.key==='bk:7'&&p.shown[0][1].data.site==='s9b',JSON.stringify(p.shown));
  p=sw(['visible']);await p.appShows('Approval waiting',{tag:'inv:1',data:{key:'inv:1',byApp:Date.now()}});await p.push(JSON.stringify(WORDED));
  t('A3 the open app showed the same news first: one card, and the push does not ding again',p.cards().length===1&&p.shown.length===2&&p.shown[1][1].silent===true,JSON.stringify(p.shown));
  p=sw([]);await p.push(JSON.stringify(WORDED));vm.runInContext('{const was=Date.now;Date.now=()=>was()+60000;}',p.g);await p.push(JSON.stringify(WORDED));
  t('A3 news with the same key a minute later dings again',p.cards().length===1&&p.shown.length===2&&!p.shown[1][1].silent&&p.shown[1][1].tag==='inv:1',JSON.stringify(p.shown));
  for(const [what,f] of [['never answers',()=>new Promise(()=>{})],['fails',()=>Promise.reject(new Error('x'))],['is missing',undefined]]){
    p=sw(['visible']);p.g.registration.getNotifications=f;await p.push(JSON.stringify(WORDED));
    t('A3 a look for an earlier card that '+what+' does not stop the notice',p.shown.length===1&&!p.ended(),JSON.stringify(p.shown));}
  for(const [what,body] of [['no data at all',null],['plain words','Rain tomorrow'],['a number','5']]){
    p=sw([]);await p.push(body);
    t('a notice with '+what+' still shows something (an iPhone turns notices off for an app that shows nothing)',p.shown.length===1&&!!p.shown[0][0],JSON.stringify(p.shown));}
}
module.exports={noticeChecks};
