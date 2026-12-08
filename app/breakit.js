/* breakit.js — break-it run 1 (privacy by role, 2.573.0): every door a crew or a homeowner can reach on the Example build.
 *
 * Boots the real app headlessly (jsdom, the same way sim.js does). For every crew on the example houses and for the
 * homeowner of every example house, it starts on each of their screens (the house list, each house and each of its tabs,
 * the homeowner's tabs and money page) and taps every door it can see, then every new door that tap opened (two taps
 * deep). After every tap it reads what is on screen (only what shows: hidden rows are skipped) and fails if
 *   - a crew screen shows a dollar figure or an invoice number (crews never see money),
 *   - a homeowner screen shows a builder-only line (Builder copy, Team only, Payment stages, Job cost, Budget, margin),
 *   - anyone's screen shows the street of a house they are not on.
 * Doors that end a session or delete something are never tapped; confirm() answers no, prompts are cancelled, and the
 * houses are put back after any tap that saved something, so each tap starts from the same book.
 *
 * Run from app/: node breakit.js   (exit 0 = PASS). CI: SitePlumb QA, ritual job, after the sim.
 * A new screen, sheet or door is covered the day it ships: nothing here names a screen.
 */
const {JSDOM}=require('jsdom');
const fs=require('fs');
const path=require('path');

const SRC=fs.readFileSync(path.join(__dirname,'index.html'),'utf8')
  .replace('</body>','<script>window.$eval=c=>eval(c);</script></body>');
const DEPTH=2;
/* never tapped: ends the session, deletes, resets the example, leaves the app or starts the tour */
const SKIP=/liveSignOut|logout\(|signOut|openDeleteAccount|deleteAccount|resetDemo|exitDemo|leaveDemo|enterDemo|setMode\(|switchRole|location\.|replayTour|startTour|tourStart|openInSafari|openInstall/;
/* a crew never sees a figure or an invoice number */
const CREW_MONEY=/\$\s?\d|\bINV-\d/;
/* lines only the builder's own screens carry */
/* 2.577.0 (break-it run 5): nobody reads a date as 2026-10-18; a day prints as Oct 18 (invDueText). A tag or a code is not a date. */
const RAW_DATE=/\b20\d\d-[01]\d-[0-3]\d\b/;
const HO_BUILDER_ONLY=/\b(Builder copy|Team only|Payment stages?|Job cost|Budget|budget|margin|Margin)\b/;

function boot(){
  return new Promise(res=>{
    const dom=new JSDOM(SRC,{runScripts:'dangerously',url:'https://sim.test/',pretendToBeVisual:true,
      beforeParse(w){
        w.indexedDB={open:()=>({})};
        w.matchMedia=q=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
        w.navigator.serviceWorker={register:()=>Promise.resolve({}),getRegistration:()=>Promise.resolve(null),addEventListener(){}};
        w.scrollTo=()=>{};w.confirm=()=>false;w.prompt=()=>null;w.open=()=>null;w.print=()=>{};
        w.__thrown=[];w.addEventListener('error',e=>{w.__thrown.push(String(e.message||e.error));});
      }});
    setTimeout(()=>res(dom.window),900);
  });
}

(async()=>{
  const t0=Date.now();
  const w=await boot();
  const $=c=>w.$eval(c);
  const J=c=>JSON.parse($('JSON.stringify('+c+')'));
  $(`window.__bk={snap:JSON.stringify(state.projects),dirty:false,
    /* text that shows: skips hidden, display:none and closed parts */
    roots:function(){var sel='.show,#invPrintView'+(document.querySelector('#subview.show,#clientview.show')?'':',header');return [].slice.call(document.querySelectorAll(sel));},
    vis:function(){var roots=__bk.roots();
      roots=roots.filter(function(r){return !roots.some(function(o){return o!==r&&o.contains(r);});});
      function off(n){if(n.hidden)return true;var st=n.getAttribute('style')||'';if(/display\\s*:\\s*none/.test(st))return true;try{return getComputedStyle(n).display==='none';}catch(e){return false;}}
      function txt(n){if(n.nodeType===3)return n.nodeValue;if(n.nodeType!==1||off(n))return '';var t='';for(var c=n.firstChild;c;c=c.nextSibling)t+=txt(c);return t+' ';}
      return roots.map(function(r){return txt(r);}).join(' | ').replace(/\\s+/g,' ');},
    doors:function(){var roots=__bk.roots();var out=[];
      roots.forEach(function(r){[].forEach.call(r.querySelectorAll('[onclick]'),function(e){
        for(var p=e;p&&p!==r.parentElement;p=p.parentElement){if(p.hidden||/display\\s*:\\s*none/.test((p.getAttribute&&p.getAttribute('style'))||''))return;}
        if(out.indexOf(e)<0)out.push(e);});});return out;},
    key:function(e){return (e.getAttribute('onclick')||'').slice(0,160)+' | '+(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,40);},
    tap:function(k){var e=__bk.doors().find(function(x){return __bk.key(x)===k;});if(!e)return false;try{e.click();}catch(err){}return true;},
    reset:function(){[].forEach.call(document.querySelectorAll('.show'),function(e){if(e.id!=='subview'&&e.id!=='clientview')e.classList.remove('show');});
      var v=document.getElementById('invPrintView');if(v)v.remove();
      if(__bk.dirty){state.projects=JSON.parse(__bk.snap);__bk.dirty=false;}}};
  (function(){var _p=persist;persist=function(){__bk.dirty=true;return _p.apply(this,arguments);};})();true`);

  const houses=J('state.projects.map(p=>({id:String(p.id),street:String(p.street||p.name||"")}))');
  const crews=J('[...new Set(state.projects.flatMap(p=>(p.subs||[]).map(s=>s.name)).filter(Boolean))]');
  const leaks=[];let taps=0;

  async function person(kind,who){
    const enter=kind==='crew'
      ?`__bk.reset();state.session={role:'subs',name:${JSON.stringify(who)}};document.getElementById('clientview').classList.remove('show');showSubView();`
      :`__bk.reset();state.session={role:'client',site:${JSON.stringify(who)}};document.getElementById('subview').classList.remove('show');showClientView();`;
    const own=kind==='crew'?J('(function(){'+enter+'return subProjects().map(p=>String(p.id));})()'):[String(who)];
    const others=houses.filter(h=>own.indexOf(h.id)<0&&h.street.length>5).map(h=>h.street);
    const roots=[{name:'list',go:enter}];
    if(kind==='crew')own.forEach(pid=>['todo','selections','docs','packet'].forEach(tb=>roots.push({name:pid+':'+tb,go:enter+`subSel=${JSON.stringify(pid)};subTab=${JSON.stringify(tb)};renderSubView();`})));
    else ['home','progress','specs','docs'].forEach(tb=>roots.push({name:tb,go:enter+`clientGo(${JSON.stringify(tb)});`})),roots.push({name:'money',go:enter+'openClientMoney();'});
    const seen=new Set();
    const look=where=>{const v=$('__bk.vis()');
      const hit=(what,re)=>{const m=re.exec(v);if(m)leaks.push({kind,who,where,what,text:v.slice(Math.max(0,m.index-70),m.index+50)});};
      hit('a raw date (2026-10-18) where a day should read Oct 18',RAW_DATE);
      if(kind==='crew')hit('money on a crew screen',CREW_MONEY);else hit('a builder-only line on a homeowner screen',HO_BUILDER_ONLY);
      others.forEach(s=>{const i=v.indexOf(s);if(i>=0)leaks.push({kind,who,where,what:'another house ('+s+')',text:v.slice(Math.max(0,i-70),i+50)});});};
    async function walk(root,trail,depth){
      $(root.go);
      for(const k of trail){if(!$('__bk.tap('+JSON.stringify(k)+')'))return;await new Promise(r=>setImmediate(r));}
      look(root.name+(trail.length?' > '+trail.map(k=>k.split(' | ')[1]||k.slice(0,40)).join(' > '):''));
      if(depth>=DEPTH)return;
      const here=J('__bk.doors().map(__bk.key)');
      let fresh=here;
      if(trail.length){$(root.go);for(const k of trail.slice(0,-1))$('__bk.tap('+JSON.stringify(k)+')');const before=new Set(J('__bk.doors().map(__bk.key)'));fresh=here.filter(k=>!before.has(k));}
      for(const k of [...new Set(fresh)]){
        if(SKIP.test(k))continue;
        const id=k;   /* each door once per person: a door that names its house carries the house in its key */
        if(seen.has(id))continue;seen.add(id);taps++;
        await walk(root,trail.concat([k]),depth+1);
      }
    }
    for(const r of roots)await walk(r,[],0);
  }

  for(const c of crews)await person('crew',c);
  for(const h of houses)await person('client',h.id);

  const uniq=[];const keys=new Set();
  leaks.forEach(l=>{const k=l.kind+'|'+l.what+'|'+l.text;if(!keys.has(k)){keys.add(k);uniq.push(l);}});
  const secs=((Date.now()-t0)/1000).toFixed(0);
  console.log('breakit [index.html '+String($('PLUMB_VERSION')).split(' ')[0]+']: '+crews.length+' crews and '+houses.length+' homeowners, '+taps+' doors tapped (two deep), '+secs+'s');
  if(taps<500){console.log('FAIL: only '+taps+' doors tapped; the crawl lost its way (expected 500+)');process.exit(1);}
  if(uniq.length){
    console.log('FAIL ('+uniq.length+'):');
    uniq.slice(0,40).forEach(l=>console.log('  x '+l.kind+' '+l.who+' · '+l.what+' · at '+l.where+'\n      "…'+l.text+'…"'));
    process.exit(1);
  }
  console.log('PASS: no screen prints a raw date, no crew screen shows money, no homeowner screen shows a builder-only line, nobody sees a house they are not on.');
  process.exit(0);
})().catch(e=>{console.log('FAIL: harness error — '+e.message+'\n'+String(e.stack).split('\n').slice(0,4).join('\n'));process.exit(1);});
