/* firstopen.js — the first open of a new account, start to finish.
 *
 * Boots the REAL page (plumb.html) in jsdom on a pretend phone: a small sign-in and database service whose answers can be slow,
 * late or missing, and a saved copy on the phone that belongs to one account at a time (as the real one does: it can only be
 * cleared before the database is first used on a page, or after it is shut down, and then only a new page can use it again).
 * Closing and opening the app keeps what the phone keeps (local storage, the signed-in account, the saved copy).
 *
 * What it holds to:
 *   1. a new account goes from the form to its first screen on one page, whatever the page was still loading when it was sent;
 *   2. "Confirm your email" stays up until the person closes it;
 *   3. the account record (name, email, role) always reaches the server: now, or the next time the app opens;
 *   4. an account with no role is asked for it, never given one, and its own houses take the answer;
 *   5. two accounts on one phone never read from each other's saved copy.
 *
 * Used by sim.js (one block). Alone:  node app/firstopen.js [path/to/plumb.html]   (exit 0 only when every check passes) */
'use strict';
const {JSDOM,VirtualConsole}=require('jsdom');
const path=require('path');
const {pageSource}=require('./appfile.js');

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,ms)=>{const end=Date.now()+(ms||8000);while(Date.now()<end){if(fn())return true;await sleep(40);}return !!fn();};
const copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const refuse=(code,msg)=>Object.assign(new Error(msg||code),{code});

/* ── the server: accounts, and documents by path. rules.houseRole: the save of a role on a house goes through ── */
function makeServer(){return {accounts:{},docs:{},n:0,rules:{houseRole:false},refused:[]};}
function put(docs,p,data,merge){
  const into=(t,d)=>{Object.keys(d).forEach(k=>{const v=d[k];if(v&&typeof v==='object'&&!Array.isArray(v)&&t[k]&&typeof t[k]==='object')into(t[k],v);else t[k]=copy(v);});return t;};
  docs[p]=merge?into(docs[p]||{},d2(data)):copy(data);}
function d2(data){const o={};Object.keys(data).forEach(k=>{if(data[k]!==undefined&&!(data[k]&&data[k].__gone))o[k]=data[k];});return o;}
/* does this save of a house go through, as far as the people on it are concerned? */
function houseWriteOk(srv,uid,was,now){
  if(!was)return (now.members||{})[uid]==='builder';
  const e=((was.meta||{}).memberInfo||{})[uid];
  if(!e||e.rpRole==='owner'||e.owner===true)return true;
  if(JSON.stringify((now.meta||{}).memberInfo)===JSON.stringify((was.meta||{}).memberInfo))return true;
  return srv.rules.houseRole&&!e.rpRole&&Object.values(was.members||{}).filter(r=>r==='builder').length===1;}

/* ── the phone ── */
function makePhone(srv){return {srv,store:{},session:{},user:null,disk:{owner:null,open:false},pages:[],foreign:[],clears:0};}
/* net: guestMs, makeMs, readMs, save ('ok' | 'hang' | 'fail'), dbMs (the database script comes this much later than sign-in), sdkMs */
async function open(phone,SRC,net){
  net=Object.assign({sdkMs:30,dbMs:0,guestMs:40,makeMs:60,readMs:10,restoreMs:20,save:'ok'},net);
  const srv=phone.srv,page={net,reloads:0,guestOver:false,closed:false};
  const dom=new JSDOM(SRC,{runScripts:'dangerously',virtualConsole:new VirtualConsole(),url:'https://siteplumb.com/app/',pretendToBeVisual:true,beforeParse(w){
    Object.keys(phone.store).forEach(k=>w.localStorage.setItem(k,phone.store[k]));
    w.indexedDB={open(){throw new Error('no photo store in this check');}};w.scrollTo=()=>{};
    w.matchMedia=()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
    w.navigator.serviceWorker={register:()=>Promise.resolve({}),getRegistration:()=>Promise.resolve(null),addEventListener(){}};
    w.fetch=()=>Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({result:{}}),text:()=>Promise.resolve('')});
    Object.defineProperty(w.document,'readyState',{configurable:true,get:()=>page.loaded?'complete':'interactive'});
    w.confirm=()=>true;
  }});
  const w=dom.window,doc=w.document;
  w.eval('window.$eval=c=>(0,eval)(c);');
  const $=c=>w.$eval(c);
  page.$=$;page.w=w;page.el=id=>doc.getElementById(id);page.up=id=>doc.getElementById(id).classList.contains('show');
  $("Sync._reload=function(){window.__reload();};pageReload=function(){window.__reload();};true");
  w.__reload=()=>{page.reloads++;};

  /* the signed-in account */
  /* As the real sign-in library does: every sign-in and new account waits for the restore of the saved one, so the moment such a
     call returns, currentUser is that account. A stand-in that answered early sent the sign-up to the next connection to save. */
  const cbs=new Set();let ready=false,restored;const restore=new Promise(r=>{restored=r;});
  const fire=()=>cbs.forEach(cb=>setTimeout(()=>{if(cbs.has(cb)&&!page.closed)cb(phone.user);},0));
  const userOf=(uid,email,name)=>({uid,email:email||null,isAnonymous:!email,emailVerified:false,displayName:name||'',
    getIdToken:()=>Promise.resolve('t'),reload:()=>Promise.resolve(),sendEmailVerification:()=>Promise.resolve(),updateProfile(p){this.displayName=p.displayName;return Promise.resolve();}});
  const auth={get currentUser(){return ready?phone.user:null;},
    onAuthStateChanged(cb){cbs.add(cb);if(ready)setTimeout(()=>{if(cbs.has(cb))cb(phone.user);},0);return ()=>cbs.delete(cb);},
    onIdTokenChanged:()=>()=>{},setPersistence:()=>Promise.resolve(),
    async signInAnonymously(){const u=userOf('guest'+(++srv.n));await restore;await sleep(net.guestMs);if(page.closed)return;if(phone.user&&!phone.user.isAnonymous)page.guestOver=true;phone.user=u;fire();return {user:u};},
    async createUserWithEmailAndPassword(email,pass){await restore;await sleep(net.makeMs);if(srv.accounts[email])throw refuse('auth/email-already-in-use');
      const uid='acct'+(++srv.n);srv.accounts[email]={uid,pass};phone.user=userOf(uid,email);fire();return {user:phone.user};},
    async signInWithEmailAndPassword(email,pass){await restore;await sleep(net.makeMs);const a=srv.accounts[email];if(!a||a.pass!==pass)throw refuse('auth/wrong-password');
      phone.user=userOf(a.uid,email);fire();return {user:phone.user};},
    async signOut(){phone.user=null;fire();}};
  setTimeout(()=>{ready=true;restored();fire();},net.sdkMs+net.restoreMs);

  /* the database on this page */
  const D={started:false,disk:false,dead:false};
  /* a person's own account record is theirs wherever it is read; anything else from another account's copy is counted */
  const use=where=>{if(D.dead)throw refuse('failed-precondition','The client has already been terminated.');D.started=true;
    const u=phone.user;if(!D.disk||!u||u.isAnonymous)return;
    if(phone.disk.owner===null)phone.disk.owner=u.uid;
    if(phone.disk.owner!==u.uid&&where!=='users/'+u.uid)phone.foreign.push(u.uid+' used '+where+' from the copy of '+phone.disk.owner);};
  const snap=(p,d)=>({id:p.split('/').pop(),exists:!!d,data:()=>copy(d),metadata:{fromCache:false,hasPendingWrites:false}});
  const save=async(go,where)=>{use(where);if(net.save==='hang')return new Promise(()=>{});if(net.save==='fail')throw refuse('unavailable');await sleep(net.readMs);go();};
  const houses=uid=>Object.keys(srv.docs).filter(p=>/^sites\/[^/]+$/.test(p)&&(srv.docs[p].memberUids||[]).includes(uid));
  const may=(p,now)=>{if(/^sites\/[^/]+$/.test(p)&&!houseWriteOk(srv,phone.user&&phone.user.uid,srv.docs[p],now)){srv.refused.push(p);throw refuse('permission-denied');}};
  const write=(p,data,merge)=>{const t={};if(srv.docs[p])t[p]=copy(srv.docs[p]);put(t,p,data,merge);may(p,t[p]);srv.docs[p]=t[p];};
  const change=(p,data)=>{const t=copy(srv.docs[p]||{});Object.keys(data).forEach(k=>{const ks=k.split('.');let o=t;ks.slice(0,-1).forEach(x=>{o=o[x]=o[x]||{};});o[ks[ks.length-1]]=copy(data[k]);});may(p,t);srv.docs[p]=t;};
  const ref=p=>({path:p,id:p.split('/').pop(),collection:s=>coll(p+'/'+s),
    get:async()=>{use(p);await sleep(net.readMs);if(net.save==='hang')throw refuse('unavailable');return snap(p,srv.docs[p]);},
    set:(d,o)=>save(()=>write(p,d,!!(o&&(o.merge||o.mergeFields))),p),update:d=>save(()=>change(p,d),p),delete:()=>save(()=>{delete srv.docs[p];},p),
    onSnapshot(o,h){if(typeof o==='function')h=o;use(p);const k=setTimeout(()=>h(snap(p,srv.docs[p])),net.readMs);return ()=>clearTimeout(k);}});
  const coll=(p,q)=>({doc:id=>ref(p+'/'+id),where:(f,op,v)=>coll(p,{f,v}),orderBy(){return this;},limit(){return this;},
    get:async()=>{use(p);return {docs:[],empty:true,size:0,forEach(){}};},
    onSnapshot(o,h){if(typeof o==='function')h=o;use(p);
      const list=()=>p==='sites'&&q?houses(q.v).map(x=>snap(x,srv.docs[x])):[];
      const k=setTimeout(()=>{const l=list();h({metadata:{fromCache:false,hasPendingWrites:false},docs:l,size:l.length,empty:!l.length,docChanges:()=>l.map(x=>({type:'added',doc:x}))});},net.readMs);
      return ()=>clearTimeout(k);}});
  const db={collection:p=>coll(p),doc:ref,
    async enablePersistence(){if(D.started||D.dead)throw refuse('failed-precondition','already started');D.disk=true;phone.disk.open=true;use('the saved copy');},
    async clearPersistence(){if(D.started&&!D.dead)throw refuse('failed-precondition','already started');phone.clears++;phone.disk.owner=null;},
    async terminate(){D.dead=true;},
    batch(){const ops=[];return {set:(r,d,o)=>ops.push(()=>write(r.path,d,!!(o&&o.merge))),update:(r,d)=>ops.push(()=>change(r.path,d)),delete:r=>ops.push(()=>{delete srv.docs[r.path];}),commit:()=>save(()=>ops.forEach(f=>f()))};},
    async runTransaction(f){const ops=[];const out=await f({get:r=>r.get(),set:(r,d,o)=>ops.push(()=>write(r.path,d,!!(o&&o.merge))),update:(r,d)=>ops.push(()=>change(r.path,d)),delete:r=>ops.push(()=>{delete srv.docs[r.path];})});
      await save(()=>ops.forEach(g=>g()));return out;}};
  const fs_=()=>db;fs_.FieldValue={delete:()=>({__gone:1}),serverTimestamp:()=>Date.now(),arrayUnion:()=>[],arrayRemove:()=>[]};
  const au=()=>auth;au.Auth={Persistence:{LOCAL:'local'}};
  setTimeout(()=>{w.firebase={apps:[],initializeApp(){this.apps.push({});},auth:au,storage:()=>({ref:()=>({})})};
    const db_=()=>{if(!net.noDb)w.firebase.firestore=fs_;page.loaded=true;w.dispatchEvent(new w.Event('load'));};
    if(net.dbMs)setTimeout(db_,net.dbMs);else db_();},net.sdkMs);

  page.send=(mode,o)=>{$("if(laMode!=='"+mode+"')liveAuthToggle();true");
    const set=(id,v)=>{page.el(id).value=v;};
    set('laEmail',o.email);set('laPass',o.pass||'TestPass1234');set('laName',o.name||'');set('laPass2',o.pass||'TestPass1234');
    if(o.role)set('laRole',o.role);set('laInvite',o.code||'');
    return $('liveAuthSubmit()');};
  page.entered=()=>!!$('!!(state.session&&state.session.auth)');
  page.uid=()=>$("(state.session&&state.session.auth&&state.session.auth.uid)||''");
  /* leave the page: what the phone keeps is kept */
  page.close=()=>{page.closed=true;phone.store={};for(let i=0;i<w.localStorage.length;i++){const k=w.localStorage.key(i);phone.store[k]=w.localStorage.getItem(k);}w.close();};
  return page;}

async function run(opts){
  const SRC=pageSource(opts.file);
  const user=(srv,uid)=>srv.docs['users/'+uid]||{};
  /* every phone below is its own page and its own server, so they run side by side; each one's lines are reported together */
  const steps=[],step=(name,fn)=>{steps.push({name,fn});};
  const later=p=>p.$("document.getElementById('evLater').click();true");

  /* 1 and 2 · sent at every moment of the page's own start, on a phone never used before */
  const WHEN=[
    ['while the page is still making its guest connection',{guestMs:900,makeMs:60},250],
    ['while the page is still looking for a signed-in account',{restoreMs:2000,makeMs:80},250],
    ['after the page has connected',{},1700],
    ['the account answers slower than the page timer',{makeMs:1600},60],
  ];
  WHEN.forEach(([when,net,at])=>step('New account, '+when,async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,net),say='New account, '+when+': ';
    await sleep(at);p.send('signup',{email:'new@x.test',name:'Pat',role:'owner'});
    await until(()=>p.up('evScrim')||p.reloads,9000);
    const uid=(srv.accounts['new@x.test']||{}).uid;
    /* read before any wait: on a good signal the sign-up holds the form until the record is saved, so no later connection is raced */
    t(say+'the account record is saved by the time Confirm your email comes up',user(srv,uid).rpRole==='owner'&&user(srv,uid).name==='Pat',JSON.stringify(user(srv,uid)));
    await sleep(3000);
    t(say+'one page from the form to the end',p.reloads===0,'reloads '+p.reloads);
    t(say+'Confirm your email is still up',p.up('evScrim')&&p.reloads===0);   /* a reload takes it away */
    t(say+'the account record has the name, email and role',user(srv,uid).rpRole==='owner'&&user(srv,uid).name==='Pat'&&user(srv,uid).email==='new@x.test',JSON.stringify(user(srv,uid)));
    t(say+'the app is connected as the new account, and it is the owner',p.$('Sync.on&&Sync.uid')===uid&&!p.guestOver&&p.$('isOrgOwner()')===true,JSON.stringify({sync:p.$('Sync.uid'),uid,guestOver:p.guestOver}));
    later(p);
    t(say+'closing the notice brings the company step, on the same page',await until(()=>p.up('startScrim')&&p.el('obCompany'),4000)&&p.reloads===0,'reloads '+p.reloads);
    p.close();
    const q=await open(phone,SRC);await until(()=>q.$('Sync.on'),6000);await sleep(300);
    t(say+'the next open is signed in, without a second load',q.uid()===uid&&q.reloads===0&&!phone.foreign.length,JSON.stringify({reloads:q.reloads,foreign:phone.foreign}));
    q.close();}));

  /* 3 · the database script comes late, or not at all */
  step('Late database script',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{dbMs:2500});
    await sleep(300);p.send('signup',{email:'late@x.test',name:'Lee',role:'pm'});
    await until(()=>p.up('evScrim'),9000);
    const uid=(srv.accounts['late@x.test']||{}).uid;
    t('Late database script: the sign-up waits for it and the account record is saved',user(srv,uid).rpRole==='pm'&&user(srv,uid).name==='Lee'&&p.reloads===0,JSON.stringify({rec:user(srv,uid),reloads:p.reloads}));
    p.close();});
  step('Form sent before the sign-in scripts',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{sdkMs:1800});
    await sleep(100);p.send('signup',{email:'early@x.test',name:'Eli',role:'owner'});
    const ok=await until(()=>p.up('evScrim'),9000);
    t('Form sent before the sign-in scripts are here: it waits for them instead of saying there is no signal',ok&&!!srv.accounts['early@x.test'],p.el('laErr').textContent);
    p.close();});
  step('No database script',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{noDb:true});
    p.$("if(typeof Account!=='undefined')Account.holdMs=600;true");
    await sleep(300);p.send('signup',{email:'nodb@x.test',name:'Ned',role:'owner'});
    await until(()=>p.up('evScrim'),9000);const uid=(srv.accounts['nodb@x.test']||{}).uid;p.close();
    const q=await open(phone,SRC);await until(()=>user(srv,uid).rpRole,7000);
    t('No database script at sign-up: the account record is saved the next time the app opens',user(srv,uid).rpRole==='owner'&&user(srv,uid).name==='Ned',JSON.stringify(user(srv,uid)));
    q.close();});

  /* 3 · the save does not get through */
  for(const how of ['hang','fail'])step('Save '+how,async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{save:how}),say='The signal drops before the account record is saved ('+(how==='hang'?'no answer':'an error')+'): ';
    p.$("if(typeof Account!=='undefined')Account.holdMs=800;true");
    await sleep(300);p.send('signup',{email:'drop@x.test',name:'Dee',role:'superintendent'});
    const done=await until(()=>p.up('evScrim'),9000);const uid=(srv.accounts['drop@x.test']||{}).uid;
    t(say+'the sign-up still finishes',done&&p.uid()===uid&&p.reloads===0,'notice '+done);
    t(say+'nothing was saved yet',!user(srv,uid).rpRole);
    p.close();
    const q=await open(phone,SRC);await until(()=>user(srv,uid).rpRole,7000);
    t(say+'the next open saves the name, email and role',user(srv,uid).rpRole==='superintendent'&&user(srv,uid).name==='Dee'&&user(srv,uid).email==='drop@x.test',JSON.stringify(user(srv,uid)));
    await sleep(200);const kept=q.w.localStorage.getItem('plumb.accountWaiting');
    t(say+'once saved, nothing is left waiting on the phone',!kept,kept);
    q.close();});
  step('App closed mid-way',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{save:'hang'});
    await sleep(300);p.send('signup',{email:'shut@x.test',name:'Sky',role:'owner'});
    await until(()=>srv.accounts['shut@x.test'],4000);await sleep(120);p.close();
    const q=await open(phone,SRC);await sleep(400);q.send('signin',{email:'shut@x.test'});
    await until(()=>q.entered(),6000);await until(()=>user(srv,srv.accounts['shut@x.test'].uid).rpRole,5000);
    t('The app is closed right after the account is made: signing in again brings the role picked at sign-up',q.$("state.session.rpRole")==='owner'&&user(srv,q.uid()).rpRole==='owner',q.$("JSON.stringify(state.session)"));
    q.close();});
  step('A role set since',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{save:'hang'});
    p.$("if(typeof Account!=='undefined')Account.holdMs=400;true");
    await sleep(300);p.send('signup',{email:'two@x.test',name:'Tia',role:'owner'});await until(()=>p.up('evScrim'),9000);p.close();
    const uid=(srv.accounts['two@x.test']||{}).uid;srv.docs['users/'+uid]={rpRole:'pm'};
    const q=await open(phone,SRC);await until(()=>user(srv,uid).name,6000);
    t('A late save fills in what the server lacks and never replaces a role it has',user(srv,uid).rpRole==='pm'&&user(srv,uid).name==='Tia',JSON.stringify(user(srv,uid)));
    q.close();});

  /* 5 · a second account on the same phone */
  const firstAccount=async()=>{   /* A has used this phone: signed up, came to the company step, opened again (its saved copy is on) */
    const srv=makeServer(),phone=makePhone(srv);let p=await open(phone,SRC);await sleep(300);
    p.send('signup',{email:'a@x.test',name:'Ann',role:'owner'});await until(()=>p.up('evScrim'),9000);later(p);await until(()=>p.up('startScrim'),6000);p.close();
    p=await open(phone,SRC);await until(()=>p.$('Sync.on'),6000);return {srv,phone,p};};
  step('Second account, same page',async t=>{
    const {srv,phone,p}=await firstAccount();const a=srv.accounts['a@x.test'].uid;
    t('The first account has its own saved copy on the phone after the next open',phone.disk.open&&phone.disk.owner===a,JSON.stringify(phone.disk));
    await p.$('liveSignOut(true)');await sleep(200);const clears=phone.clears;
    p.send('signup',{email:'b@x.test',name:'Bo',role:'owner'});
    await until(()=>p.up('evScrim')||p.reloads,9000);await sleep(2500);
    const b=(srv.accounts['b@x.test']||{}).uid;
    t('A second account signs up right after the first signs out: no reload while Confirm your email is up',p.up('evScrim')&&p.reloads===0,'reloads '+p.reloads);
    t('...its account record is saved',user(srv,b).rpRole==='owner');
    later(p);await until(()=>p.reloads,5000);await sleep(1500);
    t('...once it is closed the first account\'s copy is cleared, one time',p.reloads===1&&phone.clears===clears+1&&!p.up('startScrim'),JSON.stringify({reloads:p.reloads,clears:phone.clears-clears}));
    p.close();
    const q=await open(phone,SRC);await until(()=>q.up('setupScrim'),20000);   /* the company step comes once a phone and A had it, so setup is next */
    t('...then it goes on to its first screen with no further load',q.up('setupScrim')&&q.reloads===0&&q.uid()===b,
      JSON.stringify({first:q.up('setupScrim'),reloads:q.reloads,same:q.uid()===b,on:q.$('Sync.on'),step:q.$('firstStepNext()'),up:[...q.w.document.querySelectorAll('.show[id$="Scrim"]')].map(e=>e.id)}));
    t('...and never read from the first account\'s copy',phone.foreign.length===0&&phone.disk.owner===b,JSON.stringify([phone.foreign,phone.disk]));
    q.close();});
  step('Second account, app reopened',async t=>{
    const {srv,phone,p}=await firstAccount();await p.$('liveSignOut(true)');await sleep(200);p.close();const clears=phone.clears;
    const q=await open(phone,SRC);await sleep(500);q.send('signup',{email:'c@x.test',name:'Cy',role:'owner'});
    await until(()=>q.up('evScrim')||q.reloads,9000);await sleep(2500);
    t('A second account signs up after the app is opened again: no reload, notice up',q.up('evScrim')&&q.reloads===0,'reloads '+q.reloads);
    t('...and it is connected without the first account\'s copy',q.$('Sync.on')&&!phone.foreign.length,JSON.stringify(phone.foreign));
    later(q);await sleep(300);q.close();
    const r=await open(phone,SRC);await until(()=>r.$('Sync.on'),6000);
    t('...the next open clears that copy before using it, without a second load',phone.clears===clears+1&&phone.disk.owner===srv.accounts['c@x.test'].uid&&r.reloads===0&&!phone.foreign.length,JSON.stringify({clears:phone.clears-clears,disk:phone.disk,reloads:r.reloads,foreign:phone.foreign}));
    r.close();});
  step('Sign-in over another account',async t=>{
    const {srv,phone,p}=await firstAccount();srv.accounts['d@x.test']={uid:'acctD',pass:'TestPass1234'};srv.docs['users/acctD']={rpRole:'pm',name:'Di'};
    await p.$('liveSignOut(true)');await sleep(200);p.send('signin',{email:'d@x.test'});await until(()=>p.reloads,6000);
    t('Signing in over another account: still one clear and one reload, after the account is saved on the phone',p.reloads===1&&p.$("laProfile().uid")==='acctD'&&!phone.foreign.length,JSON.stringify({reloads:p.reloads,foreign:phone.foreign}));
    p.close();});

  /* an update never reloads the page in the middle of it */
  step('Update waits',async t=>{
    const srv=makeServer(),phone=makePhone(srv),p=await open(phone,SRC,{makeMs:900});await sleep(400);
    const idle=p.$('appBusy()');p.send('signup',{email:'upd@x.test',name:'Uma',role:'owner'});await sleep(300);const mid=p.$('appBusy()');
    await until(()=>p.up('evScrim'),9000);const note=p.$('appBusy()');later(p);await sleep(50);
    t('A new version waits while an account is being made and while Confirm your email is up',!idle&&mid&&note,JSON.stringify({idle,mid,note}));
    p.close();});

  /* an invited person */
  step('Invite',async t=>{
    const srv=makeServer(),phone=makePhone(srv);
    srv.docs['invites/PB-TEST']={code:'PB-TEST',role:'client',siteId:'h1',name:'Home Owner',createdBy:'x'};
    const p=await open(phone,SRC,{guestMs:900});await sleep(250);p.send('signup',{email:'ho@x.test',name:'Hal',code:'PB-TEST'});
    await until(()=>p.up('evScrim')||p.reloads,9000);await sleep(2500);const uid=(srv.accounts['ho@x.test']||{}).uid;
    t('An invite sign-up: one page, joined as the homeowner, never asked for a role',p.reloads===0&&p.$("state.session.role")==='client'&&!p.up('infoScrim')&&!!srv.docs['invites/PB-TEST/claims/'+uid],JSON.stringify({reloads:p.reloads,role:p.$("(state.session||{}).role")}));
    p.close();});

  /* 4 · an account with no role */
  const HOUSE=(uid,more)=>Object.assign({mode:'live',members:{[uid]:'builder'},memberUids:[uid],updatedAt:1,meta:{id:'h9',name:'9 Birch',street:'9 Birch',members:{[uid]:'builder'},memberInfo:{[uid]:{name:'Sam',rpRole:''}}}},more);
  const noRole=async(docs,houseRole)=>{
    const srv=makeServer(),phone=makePhone(srv);srv.accounts['sam@x.test']={uid:'acctS',pass:'TestPass1234'};srv.n=10;srv.rules.houseRole=!!houseRole;
    Object.assign(srv.docs,docs);const p=await open(phone,SRC);await sleep(400);p.send('signin',{email:'sam@x.test'});
    await until(()=>p.entered(),6000);return {srv,phone,p};};
  const asked=p=>p.up('infoScrim')&&p.el('infoTitle').textContent==='Your role';
  const role=p=>p.$("(state.session||{}).rpRole||''");
  step('No role, no house',async t=>{
    const {srv,p}=await noRole({});const ok=await until(()=>asked(p),6000);
    t('An account with no role and no invite is asked for its role',ok,p.el('infoTitle').textContent);
    t('...nothing is picked for it',ok&&role(p)===''&&p.$('state.session.owner')!==true&&p.el('roleAsk').value===''&&!user(srv,'acctS').rpRole);
    p.$("Account.pick();true");
    t('...saving without a pick changes nothing',ok&&asked(p)&&role(p)==='');
    p.el('roleAsk').value='owner';p.$("Account.pick();true");await until(()=>user(srv,'acctS').rpRole,5000);
    t('...the pick is saved to the account and used at once',user(srv,'acctS').rpRole==='owner'&&role(p)==='owner'&&p.$('isOrgOwner()')===true&&!asked(p));
    t('...then the company step comes',await until(()=>p.up('startScrim'),5000));
    p.close();});
  step('No role, its own house',async t=>{
    const {srv,phone,p}=await noRole({'sites/h9':HOUSE('acctS')});const ok=await until(()=>asked(p),6000);
    p.el('roleAsk').value='owner';p.$("Account.pick();true");await until(()=>user(srv,'acctS').rpRole,5000);
    const tried=await until(()=>srv.refused.includes('sites/h9'),6000);await sleep(300);await until(()=>p.$('Sync.unsentHouses().length')===0,8000);
    t('A house made with no role: until its role is saved, the house is left as it was and the account still has its role',
      ok&&tried&&role(p)==='owner'&&p.$("state.projects[0].memberInfo.acctS.rpRole")===''&&p.$('Sync.refusedCount()')===0&&p.$('Sync.unsentHouses().length')===0,
      p.$("JSON.stringify({mi:(state.projects[0]||{}).memberInfo,refused:Sync.refusedCount(),unsent:Sync.unsentHouses().length})"));
    p.close();srv.rules.houseRole=true;
    const q=await open(phone,SRC);const fixed=await until(()=>srv.docs['sites/h9'].meta.memberInfo.acctS.rpRole==='owner',7000);
    await until(()=>q.$("canGate('moneyJob')"),3000);
    t('...the next open tries again, and once it is saved the house has the role and Money is there',fixed&&q.$("state.projects[0].memberInfo.acctS.rpRole")==='owner'&&q.$("canGate('moneyJob')")===true&&!asked(q),JSON.stringify(srv.docs['sites/h9'].meta.memberInfo));
    q.close();});
  step('No role, picks another role',async t=>{
    const {srv,p}=await noRole({'sites/h9':HOUSE('acctS')},true);await until(()=>asked(p),6000);
    p.el('roleAsk').value='pm';p.$("Account.pick();true");await until(()=>srv.docs['sites/h9'].meta.memberInfo.acctS.rpRole,6000);
    t('A Project Manager who picks that gets that, on the account and the house, and is not the owner',user(srv,'acctS').rpRole==='pm'&&srv.docs['sites/h9'].meta.memberInfo.acctS.rpRole==='pm'&&p.$('isOrgOwner()')===false);
    p.close();});
  const quiet=(name,docs,want)=>step(name,async t=>{
    const {srv,p}=await noRole(copy(docs),true);await until(()=>p.$('Sync._sitesPulled'),6000);await sleep(1800);
    const people=d=>JSON.stringify(d?[d.members,d.memberUids,(d.meta||{}).memberInfo]:null),before=people(docs['sites/h9']);
    t(name+': not asked, and nobody on the house is changed',!asked(p)&&people(srv.docs['sites/h9'])===before&&(want===undefined||role(p)===want),JSON.stringify({asked:asked(p),now:people(srv.docs['sites/h9']),before,role:role(p)}));
    p.close();});
  quiet('A role is on the server',{'users/acctS':{rpRole:'office'}},'office');
  quiet('A teammate on another builder\'s house',{'sites/h9':HOUSE('acctS',{members:{acctS:'builder',boss:'builder'},memberUids:['acctS','boss'],meta:{id:'h9',name:'9 Birch',street:'9 Birch',members:{acctS:'builder',boss:'builder'},memberInfo:{acctS:{name:'Sam'},boss:{rpRole:'owner'}}}})});
  quiet('A builder from before roles, with a house and no entry on it',{'sites/h9':HOUSE('acctS',{meta:{id:'h9',name:'9 Birch',street:'9 Birch',members:{acctS:'builder'},memberInfo:{}}})});
  quiet('Somebody who joined on an invite',{'users/acctS':{hatRole:'sub',hatSite:'h9'}});

  const todo=steps.filter(x=>!opts.only||x.name.includes(opts.only));
  await Promise.all([0,1,2,3,4,5].map(async()=>{while(todo.length){const {name,fn}=todo.shift(),said=[];
    try{await fn((...a)=>said.push(a));}catch(e){said.push([name+': the check ran to its end',false,String((e&&e.stack)||e).slice(0,300)]);}
    said.forEach(a=>opts.t(...a));}}));
}

module.exports={run};

if(require.main===module){
  process.on('unhandledRejection',e=>console.log('  (a save nobody waited for failed: '+((e&&e.message)||e)+')'));
  const file=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'plumb.html');
  let n=0,bad=0;
  const t=(name,ok,detail)=>{n++;if(!ok)bad++;console.log((ok?'  ok ':'  x  ')+name+(ok||detail===undefined?'':'  ['+String(detail).slice(0,260)+']'));};
  run({file,t,only:process.env.ONLY}).then(()=>{console.log('firstopen: '+n+' checks, '+bad+' failed');process.exit(bad?1:0);})
    .catch(e=>{console.log('FAIL: harness error - '+e.stack);process.exit(1);});
}
