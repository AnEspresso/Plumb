/* qa-tapsize.js — 2.577.0 (break-it run 5, the customer-facing sweep): a small control must still answer a thumb.
 *
 * A walk of every screen at iPhone size found a few controls far under Apple's 44-point minimum: the Example bar's role
 * buttons (24px tall), the dots that set a selection's status (14px), and Void payment (22px). Each got an invisible tap
 * area (.hit44, an ::after the size of a thumb). A control can be small to look at; it may not be small to hit. This check
 * measures the hit area itself in a real engine: from the middle of each control it walks up, down, left and right with
 * elementFromPoint until the tap would land on something else. Both spans must be at least 44px (43.5 after rounding).
 * A later small control is added to TARGETS, never skipped. (Left for a design call, not fixed here: the calendar's crew
 * legend rows, 20px apart on a 27px pitch, cannot each have 44px without changing the layout. Also left (C13): the calendar
 * day cells, which wait for the calendar redesign, and the homeowner's quiet Builders: see how SitePlumb works link in
 * Settings, which has 8px above and 12px below it, so 44px would reach into the rows next to it.)
 *
 * Engine-neutral (only page.evaluate), so it runs in Playwright (qa-smoke.js: WebKit + Firefox). 390x844, the Example (?demo=1)
 * with its intro closed. Usage: const r=await tapSizeCheck(page); r.results = [{name, ok, detail}] */
const MIN=43.5,REACH=60;
const TARGETS=[
  {name:'the Example bar: Builder / Homeowner / Crew, Start over and Exit',setup:"demoRole('builder');closeCompany&&closeCompany();showOverview();true",sel:'.exc-roles button,.exc-reset,.exc-exit',min:5},
  {name:'a selection: the dots that set its status',setup:"openSiteFromOverview('p1');openEditSel(3);true",sel:'.tl .tstep .dot.hit44',min:5},
  {name:'an invoice: Void payment',setup:"showOverview();Data.setActive('p2');openInvoiceDetail('p2','inv_p2_1','builder');true",sel:'button[onclick*="invVoidPayment"]',min:1},
  /* C13 (launch audit 2026-12-16): left by run 5, measured 35x38 and 36px. Each first closes the sheets the targets above leave open. */
  {name:'the homeowner: Hide on Upgrades and payments',setup:"document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});demoRole('client');clientTab='specs';_clientMoneyOpen=false;toggleClientMoney();true",sel:'#clMoney .sec-act',min:1},
  {name:'the crew calendar: previous month, Today and next month',setup:"document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});demoRole('subs');openCal();true",sel:'#calview .cal-nav .btns button',min:3}
];
async function measure(page,sel){
  return page.evaluate(({sel,MIN,REACH})=>{
    const out=[];const els=[...document.querySelectorAll(sel)].filter(e=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&e.offsetParent!==null;});
    const seen=new Set();
    for(const e of els){
      try{e.scrollIntoView({block:'center',inline:'center'});}catch(x){}
      const r=e.getBoundingClientRect();const cx=r.left+r.width/2,cy=r.top+r.height/2;
      const mine=p=>{const h=document.elementFromPoint(p[0],p[1]);return !!h&&(h===e||e.contains(h));};
      if(!mine([cx,cy])){out.push({k:(e.innerText||e.className||e.tagName).trim().slice(0,24),covered:true});continue;}
      let up=0,dn=0,lf=0,rt=0;
      while(up<REACH&&mine([cx,cy-up-1]))up++;
      while(dn<REACH&&mine([cx,cy+dn+1]))dn++;
      while(lf<REACH&&mine([cx-lf-1,cy]))lf++;
      while(rt<REACH&&mine([cx+rt+1,cy]))rt++;
      const key=Math.round(cx)+','+Math.round(cy);if(seen.has(key))continue;seen.add(key);
      out.push({k:(e.innerText||e.className||e.tagName).trim().replace(/\s+/g,' ').slice(0,24),h:up+dn+1,w:lf+rt+1});
    }
    return out;
  },{sel,MIN,REACH});
}
async function tapSizeCheck(page){
  const results=[];
  for(const T of TARGETS){
    let m=[];
    try{await page.evaluate(T.setup);await new Promise(r=>setTimeout(r,500));m=await measure(page,T.sel);}
    catch(e){results.push({name:T.name+' opens',ok:false,detail:String(e).slice(0,120)});continue;}
    const bad=m.filter(x=>x.covered||x.h<MIN||x.w<MIN);
    results.push({name:'tap area · '+T.name+' ('+m.length+' measured)',ok:m.length>=T.min&&bad.length===0,
      detail:m.length<T.min?('only '+m.length+' found, expected '+T.min):bad.slice(0,4).map(x=>x.covered?(x.k+' covered'):(x.k+' '+x.w+'x'+x.h)).join('; ')});
  }
  return {results};
}
module.exports={tapSizeCheck,TARGETS};
