/* qa-tapsize.js — 2.577.0 (break-it run 5, the customer-facing sweep): a small control must still answer a thumb.
 *
 * 2.625.0 (Duet North Star follow-up 1): Peter locked 48px tap targets for buttons and primary actions, with a 44px floor only for
 * tight grids. The check used to hold every control to 44px, which is why C13 (#318) stopped Hide, the calendar arrows and Today at
 * 44. Now a button must be 48px (47.5 after rounding) in both directions. A 44px floor (43.5) is allowed ONLY for a target named in
 * TIGHT_GRIDS below, the explicit list of tight grids and dot rows. A target with a floor of 44 that is not in that list fails, so the
 * lower floor cannot be reached for by accident. Add a control to TIGHT_GRIDS only when its neighbours truly leave no room for 48.
 *
 * 2.635.0 (Visual Wave 1, 8/10, S2): the check now also walks the controls it used to let through: the house desk Back and house name
 * (46px), the progress booking rows (44px), the desktop book Open calendar (36px), the desktop Money cost chips (28px) and the switch-house
 * tip. Void payment is a full-width 48px row, so it no longer leans on an invisible tap area. A target may carry a viewport (DESKTOP).
 * The calendar day cells (42px) still wait for the calendar redesign and are not in TIGHT_GRIDS until they are measured at 44.
 *
 * A walk of every screen at iPhone size found a few controls far under Apple's 44-point minimum: the Example bar's role
 * buttons (24px tall), the dots that set a selection's status (14px), and Void payment (22px). Each got an invisible tap
 * area (.hit44, an ::after the size of a thumb). A control can be small to look at; it may not be small to hit. This check
 * measures the hit area itself in a real engine: from the middle of each control it walks up, down, left and right with
 * elementFromPoint until the tap would land on something else. Both spans must be at least 48px for a button (47.5 after rounding), or 44px (43.5) for a named tight grid.
 * A later small control is added to TARGETS, never skipped. (Left for a design call, not fixed here: the calendar's crew
 * legend rows, 20px apart on a 27px pitch, cannot each have 44px without changing the layout. Also left (C13): the calendar
 * day cells, which wait for the calendar redesign, and the homeowner's quiet Builders: see how SitePlumb works link in
 * Settings, which has 8px above and 12px below it, so 44px would reach into the rows next to it.)
 *
 * Engine-neutral (only page.evaluate), so it runs in Playwright (qa-smoke.js: WebKit + Firefox). 390x844, the Example (?demo=1)
 * with its intro closed. Usage: const r=await tapSizeCheck(page); r.results = [{name, ok, detail}] */
const MIN_BUTTON=47.5,MIN_GRID=43.5,REACH=60;
/* The only controls allowed the 44px floor: tight grids and dot rows, where 48px circles or cells would overlap. Named here, never implied. */
const TIGHT_GRIDS=['a selection: the dots that set its status'];
const BAR_WIDTHS=[375,390,421,430,440,480,600,759,760,900];
const PHONE={width:390,height:844},DESKTOP={width:1280,height:800};
const CLOSE="document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});";
const TARGETS=[
  {name:'the Example bar: Builder / Homeowner / Crew, Start over and Exit',setup:"demoRole('builder');closeCompany&&closeCompany();showOverview();true",sel:'.exc-roles button,.exc-reset,.exc-exit',min:5},
  {name:'a selection: the dots that set its status',setup:"openSiteFromOverview('p1');openEditSel(3);true",sel:'.tl .tstep .dot.hit44',min:5,floor:44},
  {name:'an invoice: Void payment',setup:"showOverview();Data.setActive('p2');openInvoiceDetail('p2','inv_p2_1','builder');true",sel:'button[onclick*="invVoidPayment"]',min:1},
  /* Wave 2 N12 + #412 follow-up: the whole status step in Edit selection (it was 59x14) and Void on a payment that is not on an invoice (it was 89x23). Real 48px boxes, no invisible tap area. */
  {name:'a selection: the whole status step',setup:CLOSE+"demoRole('builder');showOverview();openSiteFromOverview('p1');openEditSel(3);true",sel:'#selTimelineBox .tstep',min:5},
  {name:'a payment: Void payment (not on an invoice)',setup:CLOSE+"demoRole('builder');showOverview();Data.setActive('p1');if(!(P().payments||[]).some(function(x){return x.id==='tapsizePay';}))Data.addPayment({id:'tapsizePay',label:'Deposit',amount:1000,date:todayStr()});openPayments();true",sel:'#payList .pay-rm',min:1},
  /* C13 (launch audit 2026-12-16): left by run 5, measured 35x38 and 36px. Each first closes the sheets the targets above leave open. */
  {name:'the homeowner: Hide on Upgrades and payments',setup:"document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});demoRole('client');clientTab='specs';_clientMoneyOpen=false;toggleClientMoney();true",sel:'#clMoney .sec-act',min:1},
  /* S2 (Visual Wave 1, 8/10): the controls the 44px check used to let through. Each first closes the sheets the targets above leave open. */
  {name:'the house desk: Back and the house name',setup:CLOSE+"demoRole('builder');showOverview();Data.setActive('p1');nyOpenHouse('p1');houseGoDesk('log');true",sel:'#deskBar .hs-back,#deskBar .hs-home',min:2},
  {name:'the house desk: the switch-house tip, Got it',setup:CLOSE+"demoRole('builder');showOverview();Data.setActive('p1');nyOpenHouse('p1');houseGoDesk('log');document.getElementById('swTip').classList.add('show');true",sel:'#swTip button',min:1},
  {name:'the house progress page: the booking rows',setup:CLOSE+"demoRole('builder');showOverview();Data.setActive('p1');nyOpenHouse('p1');houseGoDesk('progress');true",sel:'.stage .meta.st-sched > .cur-p',min:2},
  {name:'the desktop book: Open calendar',setup:CLOSE+"demoRole('builder');showOverview();true",sel:'.ov-wk-nav .full',min:1,viewport:DESKTOP},
  {name:'the desktop Money: the cost chips',setup:CLOSE+"demoRole('builder');showOverview();Data.setActive('p1');openBudget();true",sel:'.bgt-edit',min:3,viewport:DESKTOP},
  {name:'the crew calendar: previous month, Today and next month',setup:"document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});demoRole('subs');openCal();true",sel:'#calview .cal-nav .btns button',min:3}
];
async function measure(page,sel){
  return page.evaluate(({sel,REACH})=>{
    const out=[];const els=[...document.querySelectorAll(sel)].filter(e=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&e.offsetParent!==null;});
    const seen=new Set();
    for(const e of els){
      try{e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});}catch(x){try{e.scrollIntoView({block:'center',inline:'center'});}catch(y){}}
      const r=e.getBoundingClientRect();const cx=r.left+r.width/2,cy=r.top+r.height/2;
      const mine=p=>{const h=document.elementFromPoint(p[0],p[1]);return !!h&&(h===e||e.contains(h));};
      if(!mine([cx,cy])){out.push({k:(e.innerText||e.className||e.tagName).trim().slice(0,24),covered:true});continue;}
      let up=0,dn=0,lf=0,rt=0;
      while(up<REACH&&mine([cx,cy-up-1]))up++;
      while(dn<REACH&&mine([cx,cy+dn+1]))dn++;
      while(lf<REACH&&mine([cx-lf-1,cy]))lf++;
      while(rt<REACH&&mine([cx+rt+1,cy]))rt++;
      let sx=0,sy=0;for(let a=e.parentElement;a;a=a.parentElement){sx+=a.scrollLeft;sy+=a.scrollTop;}const key=Math.round(cx+sx)+','+Math.round(cy+sy);if(seen.has(key))continue;seen.add(key);
      out.push({k:(e.innerText||e.className||e.tagName).trim().replace(/\s+/g,' ').slice(0,24),h:up+dn+1,w:lf+rt+1});
    }
    return out;
  },{sel,REACH});
}
async function tapSizeCheck(page){
  const results=[];
  for(const T of TARGETS){
    let m=[];
    try{await page.setViewportSize(T.viewport||PHONE);await page.evaluate(T.setup);await new Promise(r=>setTimeout(r,500));m=await measure(page,T.sel);}
    catch(e){results.push({name:T.name+' opens',ok:false,detail:String(e).slice(0,120)});continue;}
    const grid=T.floor===44;
    const need=grid?MIN_GRID:MIN_BUTTON,label=grid?44:48;
    /* a 44px floor is only for a named tight grid */
    const unnamed=grid&&TIGHT_GRIDS.indexOf(T.name)<0;
    const bad=m.filter(x=>x.covered||x.h<need||x.w<need);
    results.push({name:'tap area '+label+'px · '+T.name+' ('+m.length+' measured)',ok:!unnamed&&m.length>=T.min&&bad.length===0,
      detail:unnamed?('the 44px floor is only for the named tight grids, and this one is not in TIGHT_GRIDS'):m.length<T.min?('only '+m.length+' found, expected '+T.min):bad.slice(0,4).map(x=>x.covered?(x.k+' covered'):(x.k+' '+x.w+'x'+x.h+', needs '+label)).join('; ')});
  }
  /* #450: the Example bar must fit the screen. On a 430 to 440 wide iPhone its one row ran off the right edge and cut off Exit. */
  for(const w of BAR_WIDTHS){
    try{
      await page.setViewportSize({width:w,height:844});await page.evaluate(CLOSE+"demoRole('builder');showOverview();true");await new Promise(r=>setTimeout(r,300));
      const bar=await page.evaluate(()=>{const all=[...document.querySelectorAll('#excBanner .exc-k,#excBanner button,#excBanner .exc-link')].filter(e=>e.getClientRects().length);
        return {n:all.length,off:all.map(e=>({k:e.textContent.trim().slice(0,24),r:e.getBoundingClientRect()})).filter(x=>x.r.left<-0.5||x.r.right>innerWidth+0.5).map(x=>x.k+' ends at '+Math.round(x.r.right))};});
      results.push({name:'the Example bar fits a '+w+' wide screen',ok:bar.n>=6&&bar.off.length===0,detail:bar.n<6?('only '+bar.n+' bar items showing'):bar.off.join('; ')});
    }catch(e){results.push({name:'the Example bar fits a '+w+' wide screen',ok:false,detail:String(e).slice(0,120)});}
  }
  await page.setViewportSize(PHONE);
  return {results};
}
module.exports={tapSizeCheck,TARGETS,TIGHT_GRIDS,MIN_BUTTON,MIN_GRID};
