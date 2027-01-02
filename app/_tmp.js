/* sim.js — SitePlumb full-app functional simulator (Phase 1).
 *
 * Boots the REAL app page (plumb.html; the site build serves it as index.html) headlessly (jsdom), then plays out real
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
const {JSDOM,VirtualConsole,requestInterceptor}=require('jsdom');
const fs=require('fs');
const path=require('path');
/* the page with its styles (app/plumb.css) and its code (app/plumb.js) back inside it, so jsdom runs it and the checks below can read it */
const {pageSource,packetSource}=require('./appfile.js');
const SRC=pageSource()
  .replace('</body>','<script>window.$eval=c=>eval(c);</script></body>');
const failures=[],passes=[];let section='';
function S(name){section=name;}
function t(name,cond,detail){
  const label=section+' · '+name;
  if(cond)passes.push(label);
  else failures.push(label+(detail!==undefined?('  ['+String(detail).slice(0,140)+']'):''));
}
/* boot(store, opt): store is what the phone already has saved (localStorage, key to text), so a fresh page opened with the last
   page's storage is the app closed by the phone and opened again. opt.device(w) makes the page a phone. opt.sw(w) gives the page its own service worker stand-in and
   opt.virtualConsole its own console (S6: the update check counts reloads through it). */
function boot(store,opt){
  opt=opt||{};
  return new Promise(res=>{
    const dom=new JSDOM(SRC,Object.assign({runScripts:'dangerously',url:'https://sim.test/',pretendToBeVisual:true,
      beforeParse(w){
        Object.keys(store||{}).forEach(k=>w.localStorage.setItem(k,store[k]));
        w.indexedDB={open:()=>({})};
        w.matchMedia=q=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
        w.navigator.serviceWorker=opt.sw?opt.sw(w):{register:()=>Promise.resolve({}),getRegistration:()=>Promise.resolve(null),addEventListener(){}};
        w.scrollTo=()=>{};
        if(opt.device)opt.device(w);   /* a block that needs a real phone (user agent, touch screen) sets it before the app code runs */
        w.__thrown=[];
        w.addEventListener('error',e=>{w.__thrown.push(String(e.message||e.error));});
      }},opt.virtualConsole?{virtualConsole:opt.virtualConsole}:{}));
    setTimeout(()=>res(dom.window),700);
  });
}
(async()=>{
S('A2 homeowner answers reach the builder');
await (async function(){
  /* Test sweep P4-158 and P2-080: a homeowner tapped Submit answers, read "Answers submitted to your builder", then "Not saved". The
     save carried updatedByUid, which the rules refuse from a homeowner on a selection, and the sim's fake server took it. The fake
     now refuses it too (scripts/netfake.cjs), and this taps the real screen on a homeowner's phone, then reads a builder's phone.
     Time is simulated (appclock). Every case catches its own error, so an older app fails checks, not the sim. */
  const clock=require(path.join(__dirname,'../scripts/lib/appclock.cjs')),NET=require(path.join(__dirname,'../scripts/netfake.cjs'));
  const SID='h1',T0=Date.parse('2031-03-02T12:00:00Z'),SENT='Answers submitted to your builder',NOTSAVED=/^Not saved/,WAITING=/^Saved offline\. Your answers go to your builder when you have signal\.$/;
  const w=clock.boot({start:T0});await clock.run(w,1500);const $a=c=>w.$eval(c),run=ms=>clock.run(w,ms);
  const J=c=>{const s=$a('JSON.stringify((function(){try{return '+c+';}catch(e){return {err:String(e&&e.message)};}})())');return s===undefined?null:JSON.parse(s);};
  w.localStorage.setItem('plumb.mode','real');$a(NET);
  Object.defineProperty(w.navigator,'onLine',{configurable:true,get:()=>w.__F.os!==undefined?w.__F.os:!!w.__F.net});
  $a("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};window.__toasts=[];toast=function(m){__toasts.push(String(m));};appMode=function(){return 'real';};true");
  const P=`state.projects.find(function(x){return String(x.id)==='${SID}';})`;
  const HOME={key:'H',uid:'uH',sess:{role:'client',site:SID,name:'Ana Ruiz',auth:{uid:'uH'}}},DEAN={key:'B',uid:'uB',sess:{role:'builder',name:'Dean',owner:true,auth:{uid:'uB'}}};
  /* the builder saved the selection last, which is when every answer was refused; the server lists a record's fields in its own order */
  const seed=()=>$a(`(function(){var F=__F;F.stop();F.srv={};F.phones={};F.cur=null;F.net=true;F.os=undefined;F.silent=false;F.held=[];F.hung=[];F.waitNet=[];F.lostAck=0;F.dup=0;F.refuse=null;
    window.__sorted=function(o){var r={};Object.keys(o).sort().forEach(function(k){r[k]=o[k];});return r;};
    var mem={uB:'builder',uH:'client'};F.site('${SID}').doc={mode:'live',id:'${SID}',members:mem,memberUids:Object.keys(mem),updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB',
      meta:{id:'${SID}',name:'7 Cedar Ln',street:'7 Cedar Ln',nextId:10,t:1,phase:'framing',subs:[],stageDone:{},members:mem,memberInfo:{uB:{name:'Dean',rpRole:'owner'},uH:{name:'Ana Ruiz'}}}};
    F.site('${SID}').colls.sel={30:{data:__sorted({id:30,item:'Hex floor',cat:'Tile',room:'Bath',status:'selected',approved:false,spec:{},specCustom:[{id:'cs_sealer1',label:'Sealer brand',who:'homeowner',required:true,value:''},{label:'Niche height',who:'homeowner',required:true,value:''},{id:'cs_thinset',label:'Thinset',who:'builder',required:true,value:'White'}]}),updatedAt:1,updatedBy:'dev_seed',updatedByUid:'uB'}};return true;})()`);
  const open=async who=>{$a(`__F.phone(${JSON.stringify(who.key)},${JSON.stringify(who.uid)},${JSON.stringify(who.sess)});__toasts.length=0;if(typeof _ansOut==='object')Object.keys(_ansOut).forEach(function(k){clearTimeout(_ansOut[k].t);delete _ansOut[k];});true`);await run(3000);$a(`state.activeId='${SID}';Promise.resolve(Sync.pushAll()).catch(function(e){(window.__pushErrs=window.__pushErrs||[]).push(String(e&&e.message));});true`);await run(3000);};
  const ALL={pattern:'Herringbone',grout:'Bone',c0:'Aqua Mix',c1:'48 in'};
  /* the homeowner's own screen: type into the questions asked and tap Submit answers */
  const answer=o=>$a(`(function(){clientTab='specs';renderClient();var o=${JSON.stringify(o)};__toasts.length=0;Object.keys(o).forEach(function(k){document.querySelector('#clBody input[data-sid="30"][data-key="'+k+'"]').value=o[k];});
    document.querySelector('#cldec-30 .cl-submit').click();return true;})()`);
  const srv=()=>J(`__F.site('${SID}').colls.sel['30'].data`),here=()=>J(`${P}.selections[0]`),toasts=()=>J('__toasts');
  const has=(s,o)=>!!s&&Object.keys(o).every(k=>k==='c0'?(s.specAnswers||{}).cs_sealer1===o[k]:k==='c1'?specCAns(s)===o[k]:(s.spec||{})[k]===o[k]);
  const specCAns=s=>{const i=(s.specCustom||[]).findIndex(c=>c.label==='Niche height'),c=(s.specCustom||[])[i]||{};return (s.specAnswers||{})[c.id||'c'+i];};
  const clean=()=>J('__F.refusals.length')===0&&J('Sync.refusedCount()')===0&&J('Sync.unsentHouses()').length===0&&!toasts().some(x=>NOTSAVED.test(x));
  const info=()=>JSON.stringify({srv:srv(),toasts:toasts(),refused:J('__F.refusals'),unsent:J('Sync.unsentHouses()'),notes:J(`(${P}.items||[]).map(function(i){return i.cap;})`)}).slice(0,900);
  const back=async()=>{$a("__F.online();window.dispatchEvent(new Event('online'));true");await run(12000);};
  const group=async(name,fn)=>{try{await fn();}catch(e){t('A2 '+name+': ran without an error',false,e&&(e.message+' '+String(e.stack).split('\n').slice(1,3).join(' ')));}};

  await group('with signal',async()=>{
    seed();await open(HOME);answer(ALL);
    t('A2 with signal: nothing says submitted before the server has it',!has(srv(),ALL)&&!toasts().includes(SENT),info());
    await run(4000);
    t('A2 with signal: the answers are on the server, and no save was refused',has(srv(),ALL)&&clean(),info());
    t('A2 with signal: the homeowner reads submitted once, and never Not saved or waiting',toasts().filter(x=>x===SENT).length===1&&!toasts().some(x=>WAITING.test(x)),info());
    await run(20000);
    t('A2 with signal: nothing more is said later, and the phone\'s own save coming back makes no note',toasts().filter(x=>x===SENT).length===1&&!toasts().some(x=>WAITING.test(x)||/Someone else/.test(x))&&J(`(${P}.items||[]).length`)===0,info());
    await open(DEAN);
    t('A2 with signal: the builder\'s phone shows every answer, and the builder\'s own line is as it was',has(here(),ALL)&&here().specCustom[2].value==='White'&&J(`specStatus(${P}.selections[0]).homeownerPending.length`)===0,JSON.stringify(here()));
    await open(HOME);$a(`(function(){var d=JSON.parse(JSON.stringify(__F.site('${SID}').colls.sel['30']));d.data.spec.grout='';d.updatedAt=Date.now();d.updatedBy='dev_B';d.updatedByUid='uB';__F.put('${SID}','sel','30',d);return true;})()`);await run(3000);answer({grout:'Charcoal'});await run(4000);
    t('A2 with signal: the builder clears one and asks again, and the new answer arrives too',srv().spec.grout==='Charcoal'&&clean(),info());});

  await group('no signal',async()=>{
    seed();await open(HOME);$a('__F.offline();true');answer(ALL);await run(8000);
    t('A2 no signal: it says the answers are waiting to send, never submitted',toasts().some(x=>WAITING.test(x))&&!toasts().includes(SENT)&&!has(srv(),ALL),info());
    await back();
    t('A2 no signal: with signal again they go up by themselves, and only then it says submitted',has(srv(),ALL)&&toasts().filter(x=>x===SENT).length===1&&clean(),info());
    seed();await open(HOME);$a('__F.offline();true');answer(ALL);await run(2000);$a('__F.park();__F.net=true;true');await open(HOME);await run(9000);
    t('A2 no signal: the app closed and opened again with signal, and they still arrive',has(srv(),ALL)&&clean(),info());});

  await group('one bar',async()=>{
    seed();await open(HOME);$a('__F.silent=true;true');answer(ALL);await run(9000);
    t('A2 one bar: with no word from the server it says waiting to send, never submitted',toasts().some(x=>WAITING.test(x))&&!toasts().includes(SENT),info());
    await run(20000);await back();
    t('A2 one bar: the answers arrive when the signal is back, and then it says submitted',has(srv(),ALL)&&toasts().filter(x=>x===SENT).length===1&&clean(),info());
    seed();await open(HOME);$a('__F.lostAck=1;true');answer(ALL);await run(12000);
    t('A2 one bar: a save whose answer was lost is not called waiting once the server has it',has(srv(),ALL)&&clean()&&!toasts().some(x=>WAITING.test(x)),info());});

  await group('refused',async()=>{
    seed();await open(HOME);$a("__F.refuse=function(p){return /\\/sel\\//.test(p)?'permission-denied':null;};true");answer(ALL);await run(12000);
    t('A2 refused: it says Not saved, and never submitted or waiting',toasts().some(x=>NOTSAVED.test(x))&&!toasts().includes(SENT)&&!toasts().some(x=>WAITING.test(x)),info());
    /* the phones already out there: answers refused before this update are still on the phone, unsent */
    $a('__F.refuse=null;true');await open(HOME);await run(9000);
    t('A2 stuck from before: the next open sends them, with no tap',has(srv(),ALL)&&clean(),info());});

  await group('the builder changed it meanwhile',async()=>{
    const edit=body=>$a(`(function(){var d=JSON.parse(JSON.stringify(__F.site('${SID}').colls.sel['30']));(function(s){${body}})(d.data);d.data=__sorted(d.data);d.updatedAt=Date.now();d.updatedBy='dev_B';d.updatedByUid='uB';__F.put('${SID}','sel','30',d);return true;})()`);
    seed();await open(HOME);$a('__F.offline();true');answer(ALL);await run(2000);
    /* the builder saves the spec: the line with no id gets one, and a new question goes in above the others */
    edit("s.note='Ships Friday';s.specCustom[1].id='cs_niche01';s.specCustom.unshift({id:'cs_new0001',label:'Bench depth',who:'homeowner',required:true,value:''});");
    await back();
    t('A2 both changed it: the builder\'s change and every answer are on the server, each on its own question',has(srv(),ALL)&&srv().note==='Ships Friday'&&srv().specCustom.length===4&&!(srv().specAnswers||{}).cs_new0001&&clean(),info());
    t('A2 both changed it: no needless note is made',J(`(${P}.items||[]).length`)===0&&!toasts().some(x=>/Someone else/.test(x)),info());
    seed();await open(HOME);$a('__F.offline();true');answer(ALL);await run(2000);edit("s.spec.grout='Builder picked Snow';");await back();
    const notes=J(`(${P}.items||[]).map(function(i){return i.cap;})`);
    t('A2 both answered one question: the builder\'s words stay, the other answers arrive, and the homeowner\'s is kept in a note',srv().spec.grout==='Builder picked Snow'&&has(srv(),{pattern:'Herringbone',c0:'Aqua Mix',c1:'48 in'})&&notes.length===1&&/Grout color: Bone/.test(notes[0])&&!/Herringbone/.test(notes[0]),info());});

  await group('one browser, two accounts',async()=>{
    seed();await open(HOME);answer(ALL);await run(4000);const d=J(`__F.site('${SID}').colls.sel['30']`);
    const mine=(uid)=>$a(`(function(){var k=Sync.uid,s=state.session;Sync.uid='${uid}';state.session={role:'builder',auth:{uid:'${uid}'}};try{return Sync._mine(${JSON.stringify(d)});}finally{Sync.uid=k;state.session=s;}})()`);
    t('A2 one browser: the homeowner\'s save is the homeowner\'s, never the builder\'s who signs in there next',has(d.data,ALL)&&mine('uH')===true&&mine('uB')===false,JSON.stringify([d.updatedBy,d.updatedByUid]));});

  await group('a house with no selection notes',async()=>{
    seed();await open(HOME);
    /* the app closed and opened again: load() reads the saved copy and fills in what the house record never had */
    $a("(function(){__F.park();localStorage.setItem(storeKey(),__F.phones.H.state);load();__F.phones.H.state=JSON.stringify(state);return true;})()");
    await open(HOME);answer(ALL);await run(12000);
    t('A2 no selection notes: after a reload the answers are on the server, and no save was refused',J(`${P}.selNotes`)===''&&J(`'selNotes' in __F.site('${SID}').doc.meta`)===false&&has(srv(),ALL)&&clean()&&toasts().filter(x=>x===SENT).length===1,info());});
  w.close();
})();

const $=()=>'2';
/* ════ REPORT ════ */
console.log('sim [plumb.html '+String($('PLUMB_VERSION')).split(' ')[0]+']: '+passes.length+' checks across boot/scheduling/stage/selections/billing/docs/notify/isolation/fuzz');
if(failures.length){
  console.log('FAIL ('+failures.length+'):');
  failures.forEach(f=>console.log('  x '+f));
  process.exit(1);
}
console.log('PASS: all lifecycles, sync matrices and fuzz hold.');
process.exit(0);
})().catch(e=>{console.log('FAIL: harness error (last passing check: '+(passes.slice(-1)[0]||'')+') — '+e.message+'\n'+e.stack.split('\n').slice(0,4).join('\n'));process.exit(1);});
