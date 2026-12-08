/* qa-copy.js — 2.579.0 (copy and polish): the two layout fixes that came with Agency's words, measured in a real engine.
 *
 * 1. The builder's house header shows the whole street. A long street wraps to a second line (two at most) instead of being cut
 *    to "5120 Linden Ri…", and the "On this device" status is one small line at the page edge, not a capsule stretched from
 *    one edge of the phone to the other.
 * 2. A long toast is as wide as a toast may be. A fixed box at left:50% is only half the phone wide unless it asks for
 *    max-content, so Agency's longer sentences stacked five lines high over the buttons.
 *
 * Engine-neutral (only page.evaluate), so it runs in Playwright (qa-smoke.js: WebKit + Firefox). 390x844, the Example (?demo=1)
 * with its intro closed. Usage: const r=await copyPolishCheck(page); r.results = [{name, ok, detail}] */
async function copyPolishCheck(page){
  const results=[];
  try{
    await page.evaluate("demoRole('builder');closeCompany&&closeCompany();showOverview();openSiteFromOverview('p1');true");
    await new Promise(r=>setTimeout(r,700));
    const m=await page.evaluate(()=>{
      const n=document.getElementById('siteName'),pill=document.getElementById('hdrSync');
      const cs=getComputedStyle(n);const line=parseFloat(cs.lineHeight)||parseFloat(cs.fontSize)*1.2;
      const pb=pill.getBoundingClientRect();
      return {text:n.textContent,lines:Math.round(n.getBoundingClientRect().height/line),cut:n.scrollHeight>n.clientHeight+6||n.scrollWidth>n.clientWidth+1,
        pillW:Math.round(pb.width),pillLeft:Math.round(pb.left),vw:window.innerWidth,pillBorder:getComputedStyle(pill).borderTopColor};
    });
    results.push({name:'house header · "'+m.text+'" is shown whole, on two lines, not cut',ok:m.lines===2&&!m.cut,detail:JSON.stringify(m)});
    results.push({name:'house header · the status is one small line, not a capsule across the phone',ok:m.pillW<=m.vw*0.5&&m.pillLeft>=0&&/rgba\(0, 0, 0, 0\)|transparent/.test(m.pillBorder),detail:JSON.stringify(m)});
  }catch(e){results.push({name:'house header opens',ok:false,detail:String(e).slice(0,140)});}
  try{
    const w=await page.evaluate(()=>{
      toast("Saved on this phone, but it didn’t reach SitePlumb. Try again. If it keeps happening, email support@siteplumb.com.");
      const t=document.getElementById('toast');const b=t.getBoundingClientRect();return {w:Math.round(b.width),h:Math.round(b.height),vw:window.innerWidth};
    });
    results.push({name:'toast · a long sentence uses the width a toast may have (not half the phone)',ok:w.w>=w.vw*0.8&&w.h<=130,detail:JSON.stringify(w)});
  }catch(e){results.push({name:'toast measures',ok:false,detail:String(e).slice(0,140)});}
  return {results};
}
module.exports={copyPolishCheck};
