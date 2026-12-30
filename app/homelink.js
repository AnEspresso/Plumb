/* homelink.js: the homeowner's look-only page (app/h.html), opened the way a homeowner opens it.
 *
 * The REAL page in jsdom, and the REAL workers (p-sw.js and sw.js) on the pretend phone packetoffline.js has. The server is a stand-in
 * that answers homeownerLinkOpen as functions/lib/homeownerLink.js does. These checks fail when
 *   1. the page shows, saves or asks for anything beyond the builder, the street, the shared photos and the confirmed crew days;
 *   2. it has a crew days section, or the words, when the server sends no crew days;
 *   3. it offers a way to join or approve without signing in, or a phone number;
 *   4. a link that is over does not say so and ask for a new one from the builder, says why, or leaves its copy on the phone;
 *   5. no signal, a slow answer or a server error reads as a link that is over;
 *   6. a photo that does not load is not asked for again, or takes the page with it;
 *   7. the page does not open again with no signal, or the token or a photo is kept by a worker.
 * It is never copied into the site (scripts/build-site.sh lists the app files by name).
 *
 * Used by sim.js (one block). Alone:  node app/homelink.js   (exit 0 only when every check passes) */
'use strict';
const {JSDOM,VirtualConsole}=require('jsdom');
const fs=require('fs');
const path=require('path');
const {phone}=require('./packetoffline.js');

const APP='https://siteplumb.com/app/';
const FN='https://us-central1-plumb-467a0.cloudfunctions.net/';
const TOKEN='Ab3_'.repeat(7)+'xy-Z',NEXT='Zz9-'.repeat(8);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const iso=add=>{const d=new Date();d.setDate(d.getDate()+add);const p=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());};
const MON='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const say=s=>{const [y,m,d]=s.split('-').map(Number);return MON[m-1]+' '+d+(y===new Date().getFullYear()?'':', '+y);};

/* a photo address as the server signs it: another one on every open */
let signed=0;
const photo=(id,day)=>({day,url:FN+'homeownerLinkPhoto?h=ref1&i=note'+id+'&p=ph'+id+'&e=1&s=sig'+(++signed)});
const house=over=>Object.assign({ok:true,builder:'Walt Brenner',street:'14 Birch Hollow Rd',photos:[photo(1,iso(-1)),photo(2,iso(-1)),photo(3,iso(-9))],
  crewDays:[{trade:'Framing',start:iso(-20),end:iso(-18)},{trade:'Plumbing',start:iso(2),end:iso(2)},{trade:'Crew',start:iso(4),end:iso(5)}]},over||{});

/* open the page. o.server(body) answers homeownerLinkOpen: an object is the result, a number is a status, 'down' is no signal,
   'silent' never answers. o.store is what the phone has saved. */
async function open(html,o){
  o=o||{};
  const asked=[],store=o.store||{},vc=new VirtualConsole(),errs=[];
  vc.on('jsdomError',e=>{const m=String(e&&e.message);if(!/navigation|stylesheet/i.test(m))errs.push(m);});
  const dom=new JSDOM(html,{runScripts:'dangerously',url:o.url||APP+'h.html#'+TOKEN,pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
    w.scrollTo=()=>{};w.__hoWaitMs=o.wait||250;w.__hoEarlyMs=o.early||80;
    Object.keys(store).forEach(k=>w.localStorage.setItem(k,store[k]));
    w.navigator.serviceWorker={register:(s,opt)=>{w.__sw={script:new URL(s,APP).href,scope:new URL(opt&&opt.scope||'./',APP).href};return Promise.resolve({});}};
    w.fetch=(u,init)=>{
      asked.push({u:String(u),method:init&&init.method,body:String(init&&init.body||''),headers:JSON.stringify(init&&init.headers||{})});
      const a=o.server?o.server(JSON.parse(init.body),asked.length):house();
      if(a==='down')return Promise.reject(new TypeError('Failed to fetch'));
      if(a==='silent')return new Promise(()=>{});
      if(typeof a==='number')return Promise.resolve({ok:false,status:a,json:()=>Promise.resolve({error:'not opened'})});
      return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({result:JSON.parse(JSON.stringify(a))})});
    };
  }});
  const w=dom.window,d=w.document;
  await sleep(o.ms||60);
  const seen=()=>d.body?[...d.body.querySelectorAll('#body')].map(e=>e.textContent.replace(/\s+/g,' ').trim()).join(' '):'';
  const event=(im,k)=>im&&im.dispatchEvent(new w.Event(k));
  return {w,d,asked,errs,text:seen,store:()=>{const r={};for(let i=0;i<w.localStorage.length;i++){const k=w.localStorage.key(i);r[k]=w.localStorage.getItem(k);}return r;},
    imgs:()=>[...d.querySelectorAll('.ph img')],fail:im=>event(im,'error'),loaded:im=>event(im,'load'),q:s=>d.querySelector(s),click:e=>{if(e)e.click();return !!e;},close:()=>w.close()};
}

async function run(opts){
  const t=opts.t,dir=opts.dir||__dirname;
  const file=path.join(dir,'h.html'),has=fs.existsSync(file);
  t('the homeowner page is there',has);
  const HTML=has?fs.readFileSync(file,'utf8'):'<div id="body"></div>';
  const OVER=/no longer available|ended|expired|turned off/i;
  let p;

  /* ---- 1. what shows ---- */
  /* a server that sends more than it should: none of it may reach the page or the phone */
  const LEAK={price:'$41,200',notes:'The Hendersons are slow to pay',gate:'4417',phone:'(248) 555-0187',homeowner:'Jane Howe',crew:'Ace Plumbing LLC'};
  p=await open(HTML,{server:()=>house(Object.assign({},LEAK,{photos:[Object.assign(photo(1,iso(-1)),{cap:'Leak behind the tub'})],crewDays:[{trade:'Framing',start:iso(2),end:iso(3),sub:'Handy Hank',note:'Key under the mat'}]}))});
  const all=p.d.documentElement.outerHTML.replace(/<script>[\s\S]*?<\/script>/g,'')+JSON.stringify(p.store());
  t('the page shows the builder, the street, the photo with its day and the crew days by trade',/Walt Brenner/.test(p.text())&&/14 Birch Hollow Rd/.test(p.text())&&p.imgs().length===1&&p.text().includes(say(iso(-1)))&&/Framing/.test(p.text()),p.text());
  t('anything else the server might send is left out of the page and the phone',has&&!/41,200|Hendersons|4417|555-0187|Jane Howe|Ace Plumbing|Leak behind|Handy Hank|under the mat/.test(all),all.slice(-300));
  t('the page asks one address, once, with the token in the body and nowhere else',p.asked.length===1&&p.asked[0].u===FN+'homeownerLinkOpen'&&p.asked[0].method==='POST'&&p.asked[0].body===JSON.stringify({data:{t:TOKEN}})&&p.asked[0].headers.indexOf(TOKEN)<0,JSON.stringify(p.asked));
  t('the page shows the quiet builder line',has&&p.text().includes('Your builder shares this house with you through SitePlumb.')&&!/AGENCY|\[|\]/.test(p.text()),p.text().slice(-120));
  t('nothing was thrown',p.errs.length===0,p.errs.join(' | '));
  p.close();

  p=await open(HTML,{server:()=>house()});
  const rowsIn=root=>[...root.querySelectorAll('.row')].map(r=>r.querySelector('.row-title').textContent+': '+r.querySelector('.row-sub').textContent);
  const next=[...p.d.querySelectorAll('#body > .panel')].flatMap(rowsIn),past=[...p.d.querySelectorAll('#body details')].flatMap(rowsIn);
  const span=(a,b)=>{const [y,m]=a.split('-'),[z,n,e]=b.split('-');return a===b?say(a):y===z&&m===n?say(a).split(',')[0]+' to '+Number(e)+(say(b).split(',')[1]?','+say(b).split(',')[1]:''):(y===z?say(a).split(',')[0]:say(a))+' to '+say(b);};
  t('crew days still to come show first, with Crew for a booking with no trade',next.join(' | ')==='Plumbing: '+say(iso(2))+' | Crew: '+span(iso(4),iso(5)),next.join(' | '));
  t('crew days that are over are put away, not lost',past.join(' | ')==='Framing: '+span(iso(-20),iso(-18))&&!p.q('#body details').open,past.join(' | '));
  t('photos of one day sit under one date',[...p.d.querySelectorAll('.day')].map(e=>e.textContent).join('|')===say(iso(-1))+'|'+say(iso(-9)),[...p.d.querySelectorAll('.day')].map(e=>e.textContent).join('|'));
  p.close();

  p=await open(HTML,{server:()=>house({builder:'',street:'',crewDays:[]})});
  t('a blank builder and street show nothing in their place',has&&!p.q('.card')&&!/undefined|null|your builder’s house/i.test(p.text())&&p.imgs().length===3,p.text().slice(0,160));
  t('no crew days from the server: no crew days section and no words about it',has&&p.imgs().length===3&&!/crew/i.test(p.text())&&!p.q('.row'),p.text());
  p.close();
  p=await open(HTML,{server:()=>house({photos:[],crewDays:[]})});
  t('no photos yet: the page says so',/No photos shared yet\./.test(p.text()),p.text());
  p.close();
  p=await open(HTML,{server:()=>house({photos:Array.from({length:45},(_,i)=>photo(100+i,iso(-1)))})});
  const n1=p.imgs().length;p.click(p.q('#hoMore'));const n2=p.imgs().length;p.click(p.q('#hoMore'));
  t('a long list of photos comes 20 at a time',[n1,n2,p.imgs().length].join()==='20,40,45'&&!p.q('#hoMore')&&p.imgs().every(i=>i.getAttribute('loading')==='lazy'),[n1,n2,p.imgs().length].join());
  p.close();

  /* ---- 2. approving ---- */
  p=await open(HTML);
  const go=p.q('#hoApprove');
  t('Sign in to approve is the one main button, and it opens the app',!!go&&go.textContent==='Sign in to approve'&&go.href===APP&&p.d.querySelectorAll('.btn-primary').length===1,go&&go.outerHTML);
  const controls=[...p.d.querySelectorAll('#body a,#body button,#body summary')].map(e=>e.textContent.trim()).join(' | ');
  t('nothing on the page joins, approves or takes typing without signing in',has&&p.d.querySelectorAll('input,textarea,select,form').length===0&&controls==='Sign in to approve | Earlier crew days | Terms | Privacy',controls);
  t('no link on the page carries the token or an invite',has&&[...p.d.querySelectorAll('a')].every(a=>a.href.indexOf(TOKEN)<0&&!/invite=/.test(a.href)));
  t('someone who has not joined is told to ask the builder for an invite',!!p.q('#hoJoin')&&/No sign-in yet\? Ask your builder for an invite\./.test(p.q('#hoJoin').textContent),p.text());
  t('the page has no phone number and no call or text button',has&&!/tel:|sms:|\d{3}[-. )]+\d{3}[-. ]\d{4}/.test(p.q('#body').innerHTML));
  t('the page loads nothing from Firebase and cannot reach Firestore',has&&!/firebase|firestore|gstatic/i.test(HTML.replace(/\/\*[\s\S]*?\*\//g,'')));
  p.close();

  /* ---- 3. a link that is over ---- */
  p=await open(HTML);const kept=p.store();p.close();
  t('the page keeps a copy on the phone, with no photo address in it',Object.keys(kept).join()==='plumb.home.'+TOKEN&&/Birch Hollow/.test(kept['plumb.home.'+TOKEN])&&!/homeownerLinkPhoto|https?:/.test(JSON.stringify(kept)),JSON.stringify(kept));
  p=await open(HTML,{store:kept,server:()=>({ok:false})});
  t('a link that is over says so, once, with nothing left of the house',/This link is no longer available/.test(p.text())&&!/Birch|Walt|Framing/.test(p.text())&&p.imgs().length===0,p.text());
  t('it asks the homeowner to get a new link from their builder, in one plain line',/ ?Ask your builder for a new link\.$/.test(p.text()),p.text());
  t('it has no phone number, no way to call or text, and no reason why the link ended',!!p.q('#hoOver')&&!/tel:|sms:|\d{3}[-. )]+\d{3}[-. ]\d{4}/.test(p.q('#body').innerHTML)&&!/\bleft\b|turned off|removed|deleted|finished|expired/i.test(p.text())&&p.d.querySelectorAll('#body a,#body button').length===0,p.text());
  t('and its copy is gone from the phone',has&&Object.keys(p.store()).length===0,JSON.stringify(p.store()));
  p.w.dispatchEvent(new p.w.Event('online'));await sleep(30);
  t('it does not keep asking about a link that is over',p.asked.length===1,p.asked.length);
  p.close();
  p=await open(HTML,{url:APP+'h.html'});
  t('an address with no token does not ask the server and does not say the link is over',/not complete/.test(p.text())&&p.asked.length===0&&!OVER.test(p.text()),p.text());
  p.close();

  /* ---- 4. no signal and server errors are not the end of a link ---- */
  for(const [name,answer] of [['no signal','down'],['a server error (500)',500],['a refused request (403)',403],['an answer that never comes','silent'],['an answer that is not one',{}]]){
    let back=answer;
    p=await open(HTML,{server:()=>back,ms:answer==='silent'?400:60});
    t(name+': the page says it did not open, offers Try again and never says the link is over',/This page didn’t open/.test(p.text())&&!OVER.test(p.text())&&!!p.q('#hoRetry'),p.text());
    back=house();p.click(p.q('#hoRetry'));await sleep(60);
    t(name+': Try again opens it',/14 Birch Hollow Rd/.test(p.text()),p.text());
    p.close();
  }
  p=await open(HTML,{server:()=>'silent',ms:130,wait:5000});
  t('a slow answer: the page says it needs a connection while it keeps trying',/needs a connection to open/.test(p.text())&&!OVER.test(p.text()),p.text());
  p.close();
  for(const answer of ['down',500,'silent']){
    p=await open(HTML,{store:kept,server:()=>answer,ms:answer==='silent'?130:60,wait:5000});
    t('with a copy on the phone ('+answer+'): it shows the house and crew days as an offline copy, and says photos need signal',/Offline copy/.test(p.text())&&/14 Birch Hollow Rd/.test(p.text())&&/Plumbing/.test(p.text())&&/Photos need a bar of signal/.test(p.text())&&p.imgs().length===0&&!OVER.test(p.text()),p.text());
    p.close();
  }
  let net='down';
  p=await open(HTML,{store:kept,server:()=>net});
  net=house();p.w.dispatchEvent(new p.w.Event('online'));await sleep(60);
  t('when signal comes back the live page takes the copy’s place',!!p.q('#hoApprove')&&!p.q('#hoOffline')&&p.imgs().length===3,p.text().slice(0,120));
  p.close();

  /* ---- 5. photo addresses end after 15 minutes ---- */
  p=await open(HTML,{server:()=>house()});
  const [a,b,c]=p.imgs(),first=[a,b,c].map(i=>i&&i.src);
  p.loaded(a);p.fail(b);p.fail(c);await sleep(40);
  t('photos that do not load bring one more ask for new addresses',p.asked.length===2,p.asked.length);
  t('only those photos get a new address: one already on screen is not loaded again',!!a&&a.src===first[0]&&b.src!==first[1]&&c.src!==first[2]&&/[?&]p=ph2&/.test(b.src)&&p.imgs()[0]===a,p.imgs().map(i=>i.src).join(' '));
  t('meanwhile the page never says the link is over',!!a&&!OVER.test(p.text())&&/14 Birch/.test(p.text()));
  if(b)p.loaded(b);
  if(c)p.fail(c);await sleep(40);
  t('a photo whose new address fails too says so, and only that photo',(p.text().match(/This photo didn’t load/g)||[]).length===1&&p.imgs().length===2&&p.asked.length===2,p.text());
  p.click([...p.d.querySelectorAll('.ph button')][0]);await sleep(40);
  t('its Try again asks for a new address',p.imgs().length===3&&p.asked.length===3,p.asked.length);
  p.close();
  net=house();
  p=await open(HTML,{server:()=>net});
  net='down';p.fail(p.imgs()[0]);await sleep(40);
  t('no signal while asking again: the page stays, and the photo says it did not load',/14 Birch/.test(p.text())&&/This photo didn’t load/.test(p.text())&&!OVER.test(p.text())&&p.imgs().length===2,p.text());
  net={ok:false};p.fail(p.imgs()[0]);await sleep(40);
  t('asked again and the link is over: then the page says so',/no longer available/.test(p.text())&&p.imgs().length===0,p.text());
  p.close();

  /* ---- 6. a newer link tapped while the page is open ---- */
  p=await open(HTML,{server:x=>x.data.t===NEXT?house({street:'9 Tamarack Trl'}):({ok:false})});
  p.w.location.hash='#'+NEXT;await sleep(80);
  t('a newer link opens over an old page',/9 Tamarack Trl/.test(p.text())&&p.asked.map(x=>JSON.parse(x.body).data.t).join()===[TOKEN,NEXT].join(),p.text());
  p.close();

  /* ---- 7. the workers ---- */
  p=await open(HTML);
  const reg=p.w.__sw;p.close();
  t('the page asks for the small worker, for this page only',!!reg&&reg.script===APP+'p-sw.js'&&reg.scope===APP+'h.html',JSON.stringify(reg));
  const LINK=APP+'h.html#'+TOKEN,PHOTO=photo(1,iso(-1)).url;
  const ph=phone(dir);await ph.register(APP+'p-sw.js',APP+'h.html');
  await ph.load(LINK,'navigate');await ph.behind();
  const names=ph.saved().map(x=>x.url).sort();
  t('it keeps the page and its styles, and none of the crew page or its scripts',names.join()===[APP+'h.html',APP+'p.css','https://siteplumb.com/tokens.css'].sort().join(),names.join(' '));
  t('no saved entry holds the token',ph.saved().every(x=>x.url.indexOf(TOKEN)<0&&x.body.indexOf(TOKEN)<0));
  ph.net='offline';
  const off=await ph.load(LINK,'navigate').catch(()=>null);
  t('with no signal the page itself opens from the phone',has&&!!off&&off.ok&&off.body===HTML);
  /* a phone that has the crew page too */
  ph.net='online';await ph.register(APP+'p-sw.js',APP+'p.html');
  const both=ph.saved().map(x=>x.url);
  t('a phone with a crew link keeps both pages',both.includes(APP+'h.html')&&both.includes(APP+'p.html'),both.join(' '));
  /* a phone that has the app: its worker is in charge until the small one is in */
  const pa=phone(dir);await pa.register(APP+'sw.js',APP);
  pa.site[PHOTO.split('?')[0]]='a private photo';
  await pa.load(LINK,'navigate');await pa.load(PHOTO);await pa.behind();
  t('the app worker never keeps a photo from the page, or its token',pa.saved().every(x=>!/homeownerLinkPhoto/.test(x.url)&&x.body!=='a private photo'&&x.url.indexOf(TOKEN)<0),pa.saved().map(x=>x.url).filter(u=>/Photo|#/.test(u)).join(' '));
  pa.net='offline';
  const appOff=await pa.load(LINK,'navigate').catch(()=>null);
  t('and with no signal it gives the homeowner page, never the app',has&&!!appOff&&appOff.body===HTML,appOff&&String(appOff.body).slice(0,60));
  t('the site serves the page',/APP_FILES=\([^)]*\bh\.html\b/.test(fs.readFileSync(path.join(dir,'..','scripts','build-site.sh'),'utf8')));
}

module.exports={run,open,house,photo};

/* alone:  node app/homelink.js */
if(require.main===module){
  let n=0,bad=0;
  const t=(name,ok,detail)=>{n++;if(!ok)bad++;console.log((ok?'  ok ':'  x  ')+name+(ok||detail===undefined?'':'   ['+detail+']'));};
  run({t}).then(()=>{console.log('homelink: '+n+' checks, '+bad+' failed');process.exit(bad?1:0);},e=>{console.log('FAIL: harness error - '+(e&&e.stack));process.exit(1);});
}
