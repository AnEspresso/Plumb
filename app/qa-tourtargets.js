/* qa-tourtargets.js — Visual Wave 1 (9/10, S7 part 1): every tour beat must point at something a person can see.
 *
 * The audit (docs/audits/full-visual-cohesion-audit-2026-12-20.md, 3c) found tour beats that pointed at nothing: TOUR.sub aimed at
 * .sv-banner and #svUpdate (no element renders either) and at #subtab-selections, and TOUR.client at .cl-hero, #cltab-progress and
 * #cltab-specs, which exist but sit hidden because the crew and homeowner shells show no tab bar. In a run those beats fell through and
 * the tour skipped ahead, and nothing noticed. A jsdom check cannot tell "hidden" from "shown" (no layout), so this one runs in a real
 * engine.
 *
 * For every role in TOUR (team = the builder, sub = the crew, client = the homeowner) it puts the Example in that hat ONCE and then walks
 * the tour in order, as a person does: each beat's own nav() (what the engine runs first), then its cues' do(). It asserts that the beat's
 * sel, and every play[].point of the beat, resolves to an element that is really shown: it has a box, is not display:none,
 * visibility:hidden or opacity 0 (itself or any parent), and sits inside the screen sideways. A beat marked tap:true says "tap it", so the
 * check really taps it before the next beat: a beat that only works when the last one was skipped fails here. Then it walks Back to the
 * first beat, where each sel must be shown again. A beat with no sel (a welcome or closing card) has nothing to point at and is skipped.
 *
 * There is no list of exceptions: a beat that points at nothing FAILS. Point it at something real, or take the beat out.
 *
 * Engine-neutral (only page.evaluate), so it runs in Puppeteer (qa.js: Chrome). The page must already be in the Example (?demo=1)
 * with its intro closed. Usage: const r=await tourTargetCheck(page); r.results = [{name, ok, detail}]
 * It checks the page's own viewport: call it once per viewport. */
const ROLE_HAT={team:'builder',sub:'subs',client:'client'};

/* the page side. WHY says why a selector is not a shown element ('' when it is). */
const WHY=`function(sel){
  var el=null;
  try{el=document.querySelector(sel);}catch(e){return 'bad selector';}
  if(!el)return 'not in the page';
  var r=el.getBoundingClientRect();
  if(!(r.width>0&&r.height>0))return 'no box (a hidden parent or display:none)';
  if(r.right<=0||r.left>=innerWidth)return 'off the screen sideways';
  for(var n=el;n&&n.nodeType===1;n=n.parentElement){
    var cs=getComputedStyle(n);
    if(cs.display==='none')return 'display:none';
    if(cs.visibility==='hidden')return 'visibility:hidden';
    if(parseFloat(cs.opacity)===0)return 'opacity 0';
  }
  return '';
}`;
/* run the beat's own nav(), as the engine does first; returns the beat's title and its cues */
const OPEN=`(function(role,i){
  var beat=TOUR[role][i],err='';
  try{if(beat.nav)beat.nav();}catch(e){err='nav: '+String(e).slice(0,80);}
  return JSON.stringify({title:beat.title||'',sel:beat.sel||'',tap:!!beat.tap,points:(beat.play||[]).map(function(c){return c&&c.point||'';}),err:err});
})`;
/* run one cue's do() (what the engine runs before it points at the cue's element) */
const CUE=`(function(role,i,k){
  var c=((TOUR[role][i].play||[])[k])||{};
  try{if(c.do)c.do();}catch(e){return 'do: '+String(e).slice(0,80);}
  return '';
})`;
const wait=ms=>new Promise(r=>setTimeout(r,ms));

/* the cards fade in (opacity 0 at first): look again, without running anything again, up to 3 seconds before judging */
async function shown(page,sel){
  let why='';
  for(let k=0;k<7;k++){
    why=await page.evaluate("("+WHY+")("+JSON.stringify(sel)+")");
    if(!why)return '';
    await wait(500);
  }
  return why;
}

async function tourTargetCheck(page){
  const results=[];
  const roles=await page.evaluate("Object.keys(TOUR).map(function(k){return [k,TOUR[k].length];})");
  for(const [role,len] of roles){
    const hat=ROLE_HAT[role];
    if(!hat){results.push({name:'tour targets · TOUR.'+role+' has a role hat',ok:false,detail:'add TOUR.'+role+' to ROLE_HAT in qa-tourtargets.js'});continue;}
    const bad=[];let checked=0;
    const judge=(way,i,title,sel,why)=>{checked++;if(why)bad.push(way+(i+1)+' "'+title+'" '+sel+' ('+why+')');};
    const openBeat=async(way,i)=>{
      const o=JSON.parse(await page.evaluate(OPEN+"('"+role+"',"+i+")"));
      if(o.err)bad.push(way+(i+1)+' "'+o.title+'": '+o.err);
      if(o.sel)judge(way,i,o.title,o.sel,await shown(page,o.sel));
      return o;
    };
    try{
      await page.evaluate("demoRole('"+hat+"')");
      for(let i=0;i<len;i++){
        const o=await openBeat('',i);
        const seen=[o.sel];
        for(let c=0;c<o.points.length;c++){
          const err=await page.evaluate(CUE+"('"+role+"',"+i+","+c+")");
          if(err)bad.push((i+1)+' "'+o.title+'" cue '+(c+1)+': '+err);
          const pt=o.points[c];
          if(!pt||seen.indexOf(pt)>=0)continue;
          seen.push(pt);judge('',i,o.title,pt,await shown(page,pt));
        }
        if(o.tap&&o.sel)await page.evaluate("(function(){var e=document.querySelector("+JSON.stringify(o.sel)+");if(e)e.click();})()");
      }
      for(let i=len-2;i>=0;i--)await openBeat('Back to ',i);
    }catch(e){bad.push('the walk stopped: '+String(e).slice(0,120));}
    results.push({name:'tour targets · TOUR.'+role+': every beat points at something shown, forward and Back ('+checked+' looks, '+len+' beats)',
      ok:bad.length===0&&checked>0,detail:bad.length?bad.slice(0,6).join(' | '):(checked?'':'no targets found')});
  }
  return {results};
}
module.exports={tourTargetCheck,ROLE_HAT};
