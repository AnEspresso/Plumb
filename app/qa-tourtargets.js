/* qa-tourtargets.js — Visual Wave 1 (9/10, S7 part 1): every tour beat must point at something a person can see.
 *
 * The audit (docs/audits/full-visual-cohesion-audit-2026-12-20.md, 3c) found tour beats that pointed at nothing: TOUR.sub aimed at
 * .sv-banner and #svUpdate (no element renders either) and at #subtab-selections, and TOUR.client at .cl-hero, #cltab-progress and
 * #cltab-specs, which exist but sit hidden because the crew and homeowner shells show no tab bar. In a run those beats fell through and
 * the tour skipped ahead, and nothing noticed. A jsdom check cannot tell "hidden" from "shown" (no layout), so this one runs in a real
 * engine.
 *
 * For every role in TOUR (team = the builder, sub = the crew, client = the homeowner) it puts the Example in that hat, then for each
 * beat runs the beat's own nav() (what the engine runs first) and asserts that the beat's sel, and every play[].point of the beat, resolves to an
 * element that is really shown: it has a box, is not display:none, visibility:hidden or opacity 0 (itself or any parent), and sits
 * inside the screen sideways. A beat with no sel (a welcome or closing card) has nothing to point at and is skipped.
 *
 * KNOWN_STALE names the beats that still point at nothing and wait for new tour lines (Visual Wave 2, S7 part 2, needs Agency words).
 * It is explicit, like TIGHT_GRIDS in qa-tapsize.js: a beat that is not named here and does not resolve FAILS; a beat that IS named
 * here but now resolves FAILS too, so the list can only shrink. Nothing is ever skipped by accident.
 *
 * Engine-neutral (only page.evaluate), so it runs in Puppeteer (qa.js: Chrome). The page must already be in the Example (?demo=1)
 * with its intro closed. Usage: const r=await tourTargetCheck(page); r.results = [{name, ok, detail}]
 * A tour that is opened by hand is also checked on the page's own viewport: call it once per viewport. */
const KNOWN_STALE=['sub:3:.sv-banner','client:2:.cl-hero','client:3:.cl-stats','client:4:#cltab-progress','client:5:#cltab-specs'];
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
/* put the Example in the hat and run the beat's own nav(), as the engine does first; returns the beat's title and its cues */
const OPEN=`(function(role,i,hat){
  var beat=TOUR[role][i],err='';
  try{demoRole(hat);}catch(e){err='demoRole: '+String(e).slice(0,80);}
  try{if(beat.nav)beat.nav();}catch(e){err='nav: '+String(e).slice(0,80);}
  return JSON.stringify({title:beat.title||'',sel:beat.sel||'',points:(beat.play||[]).map(function(c){return c&&c.point||'';}),err:err});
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
    const bad=[],stale=[];let checked=0;
    const judge=(i,title,sel,why)=>{
      checked++;
      const id=role+':'+(i+1)+':'+sel,known=KNOWN_STALE.indexOf(id)>=0;
      if(why&&!known)bad.push((i+1)+' "'+title+'" '+sel+' ('+why+')');
      if(!why&&known)stale.push(id);
    };
    for(let i=0;i<len;i++){
      let o=null;
      try{o=JSON.parse(await page.evaluate(OPEN+"('"+role+"',"+i+",'"+hat+"')"));}
      catch(e){bad.push((i+1)+': '+String(e).slice(0,60));continue;}
      if(o.err)bad.push((i+1)+' "'+o.title+'": '+o.err);
      const seen=[];
      if(o.sel){seen.push(o.sel);judge(i,o.title,o.sel,await shown(page,o.sel));}
      for(let k=0;k<o.points.length;k++){
        const err=await page.evaluate(CUE+"('"+role+"',"+i+","+k+")");
        if(err)bad.push((i+1)+' "'+o.title+'" cue '+(k+1)+': '+err);
        const pt=o.points[k];
        if(!pt||seen.indexOf(pt)>=0)continue;
        seen.push(pt);judge(i,o.title,pt,await shown(page,pt));
      }
    }
    results.push({name:'tour targets · TOUR.'+role+': every beat points at something shown ('+checked+' targets, '+len+' beats)',
      ok:bad.length===0&&checked>0,detail:bad.length?bad.slice(0,4).join(' | '):(checked?'':'no targets found')});
    if(stale.length)results.push({name:'tour targets · TOUR.'+role+': KNOWN_STALE only names beats that are still broken',ok:false,detail:stale.join(' | ')+' now resolve: delete them from KNOWN_STALE'});
  }
  const stray=KNOWN_STALE.filter(id=>!roles.some(([r])=>id.indexOf(r+':')===0));
  if(stray.length)results.push({name:'tour targets · KNOWN_STALE names only real roles',ok:false,detail:stray.join(' | ')});
  return {results};
}
module.exports={tourTargetCheck,KNOWN_STALE,ROLE_HAT};
