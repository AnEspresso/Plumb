/* qa-stepline.js — 2.566.0: the step line must sit BEHIND every circle (Permits, Selections).
 *
 * Peter, 12/4: "the line is going through the green circles with checks or the gold circles".
 * 2.397.0 and 2.558.0 each "fixed" it, and the sim guard ('timeline rail sits behind the dots') only read the
 * CSS source, so it kept passing while the line was on top. A paint bug needs a paint check, so this one looks
 * at real pixels in a real engine:
 *   1. pixels: screenshot each tracker, then again with the line layer hidden. Inside every circle (done,
 *      current, upcoming) not one pixel may change. If the line paints over a circle, hiding it changes them.
 *   2. hit-test: elementFromPoint at 49 points inside every circle must land on the circle.
 *   3. the line is really there: in every pixel column between each pair of circles the line is drawn (no gap or
 *      seam), about 2px tall, level with the circle centres, sage when the step it leads to is done and the plain line colour otherwise. (A "fix" that just
 *      deleted the line would pass 1 and 2; it fails 3.)
 *      "Level" compares paint with paint: the circle's centre comes from its own pixels (a third shot, circles hidden),
 *      not from getBoundingClientRect. See checkTrackHalfPixel.
 *   4. no line pixels past the first or last circle.
 * Surfaces: Permits (3 trackers), builder Selections (2), homeowner Selections (2, read-only, label under the current step).
 * Each tracker is checked as built AND with every step and circle forced onto its own layer (position:relative +
 * will-change, what a tap transform, a fade or 2.397.0's position:relative did). The 2.558.0 style passed as built
 * but put the line over 8 of 10 circles once a step had its own layer; 2.557.0 failed as built.
 *
 * Engine-neutral: only page.evaluate and page.screenshot({clip}), so it runs in Playwright (qa-smoke.js: WebKit +
 * Firefox) and Puppeteer (qa.js: Chrome). The page must already be in the Example (?demo=1) with the intro closed.
 * Usage: const r=await stepLineCheck(page); r.results = [{name, ok, detail}] */
const LINE_OFF='.tl,.tl .tstep{background:none!important;}.tl::before,.tl::after,.tl .tstep::before,.tl .tstep::after{visibility:hidden!important;}';
const DOTS_OFF='.tl .tstep .dot,.tl .tstep .dot *{visibility:hidden!important;}';
const OWN_LAYER='.tl .tstep,.tl .tstep .dot{position:relative;will-change:transform;}';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const b64=buf=>Buffer.from(buf).toString('base64');

async function setStyle(page,id,css){
  await page.evaluate(({id,css})=>{let s=document.getElementById(id);if(!s){s=document.createElement('style');s.id=id;document.head.appendChild(s);}s.textContent=css;},{id,css});
}
async function stableShot(page,clip){
  let a=b64(await page.screenshot({clip}));
  for(let i=0;i<12;i++){await wait(120);const b=b64(await page.screenshot({clip}));if(a===b)return a;a=b;}
  return a;
}

/* measure one tracker (the n-th visible .tl): screenshot as is and with the line off, then judge in the page */
/* a tracker that moves between the two shots (a late re-render or scroll) is measured again, up to 4 times; only then does it fail */
async function checkTrack(page,n,label){
  let r=null;
  for(let i=0;i<4;i++){r=await checkTrackOnce(page,n,label);if(r)r.tries=i+1;if(!r||!r.moved)return r;await wait(400);}
  return r;
}
/* The check on the check: 66px above the page folds away at the worst moment, after both shots and before the circles are
   read (the shots are being decoded). That is what the one-time switch-house tip did to main in run 51848330267: the circles
   were read 66px from where the picture was taken, and the line was blamed. The tracker must be measured again instead. */
async function checkTrackMoved(page,n,label){
  await page.evaluate(()=>{
    const gap=document.createElement('div');gap.id='__qaGap';gap.style.cssText='flex:0 0 auto;height:66px';
    const m=document.querySelector('main');m.parentNode.insertBefore(gap,m);
    const P=HTMLImageElement.prototype,decode=P.decode;
    P.decode=function(){P.decode=decode;gap.remove();return decode.call(this);};
  });
  const r=await checkTrack(page,n,label);
  if(r)r.folded=await page.evaluate(()=>!document.getElementById('__qaGap'));
  return r;
}
/* The same check with the page scrolled to half a pixel, where a phone can stop too. Firefox paints a step on its own layer on
   whole pixels, line and circle together, up to 0.9px from where getBoundingClientRect says the circle is. The check used to
   hold the painted line against that number, so a line exactly level with its circle read 1.1px off and failed main (run
   52408580948) whenever Selections came to rest on such a spot. checkTrackOnce scrolls by whole pixels, so the half stays. */
async function checkTrackHalfPixel(page,n,label){
  await page.evaluate(()=>{const m=document.querySelector('main');m.style.scrollBehavior='auto';m.scrollTop=Math.floor(m.scrollTop)+.5;});
  const r=await checkTrack(page,n,label);
  await page.evaluate(()=>{document.querySelector('main').style.scrollBehavior='';});
  return r;
}
async function checkTrackOnce(page,n,label){
  const box=await page.evaluate(({n})=>{
    const t=[...document.querySelectorAll('.tl')].filter(e=>e.offsetParent)[n];if(!t)return null;
    /* bring it to the middle of its own scroller(s) (main, #clBody), the way a thumb does. Not scrollIntoView: that also
       drags the overflow:hidden .device shell (the parked sheet below it leaves the shell room to scroll), and the app
       pins the shell back to 0 from a scroll listener on its next frame. Headless WebKit can hold that frame past the
       settle wait, so the tracker dropped 11px between the shots and failed main on 2.582.0 (and PR #188). */
    for(let p=t.parentElement;p;p=p.parentElement){
      const se=p===document.scrollingElement,oy=getComputedStyle(p).overflowY;
      if(!(se||oy==='auto'||oy==='scroll')||p.scrollHeight<=p.clientHeight)continue;
      const r=t.getBoundingClientRect(),top=se?0:p.getBoundingClientRect().top+p.clientTop,h=se?innerHeight:p.clientHeight;
      p.scrollTop+=Math.round((r.top+r.height/2)-(top+h/2));
    }
    const r=t.getBoundingClientRect();return {x:Math.floor(r.left),y:Math.floor(r.top),width:Math.ceil(r.width)+1,height:Math.ceil(r.height)+1,scrollY:window.scrollY};
  },{n});
  if(!box)return null;
  /* wait until the tracker stops moving (scroll restore, the view's rise animation), then shoot exactly there.
     The position carries every frame's scroll offset too, so a frame that scrolls (even back to where it was) counts as a move. */
  await page.evaluate(()=>{window.__qaWhere=n=>{const t=[...document.querySelectorAll('.tl')].filter(e=>e.offsetParent)[n];if(!t)return 'gone';const r=t.getBoundingClientRect();
    const sc=[];for(let p=t.parentElement;p;p=p.parentElement)if(p.scrollTop||p.scrollLeft)sc.push((p.id||p.className||p.tagName)+':'+p.scrollLeft+'/'+p.scrollTop);
    return [r.left,r.top,r.width,r.height].join(',')+' scroll '+sc.join(' ');};});
  const rectOf=()=>page.evaluate(({n})=>window.__qaWhere(n),{n});
  let last=await rectOf();
  for(let i=0;i<30;i++){await wait(120);const now=await rectOf();if(now===last)break;last=now;}
  const [L,T,W,H]=last.split(' ')[0].split(',').map(Number);
  const clip={x:Math.floor(L),y:Math.floor(T),width:Math.ceil(W)+1,height:Math.ceil(H)+1};
  const on=await stableShot(page,clip);
  await setStyle(page,'__qaLineOff',LINE_OFF);await wait(80);
  const off=await stableShot(page,clip);
  await setStyle(page,'__qaLineOff',DOTS_OFF);await wait(80);
  const bare=await stableShot(page,clip);
  await setStyle(page,'__qaLineOff','');await wait(40);
  return page.evaluate(async({n,clip,on,off,bare,label,last})=>{
    const load=async s=>{const im=new Image();im.src='data:image/png;base64,'+s;await im.decode();const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d');g.drawImage(im,0,0);return {w:c.width,h:c.height,d:g.getImageData(0,0,c.width,c.height).data};};
    const A=await load(on),B=await load(off),D=await load(bare);const k=A.w/clip.width;
    /* Is the tracker still where it was shot? Asked here, after the last await: from this line on nothing else can run in the
       page, so the circles and the hit-test below are read at the very place the picture shows. Asked in a call of its own
       before the shots were decoded, it left a gap for the page to move in (main, run 51848330267). Keep awaits above it. */
    const now=window.__qaWhere(n);
    if(now!==last)return {label,moved:last+' -> '+now,circles:[],lines:[],kinds:{done:0,cur:0,up:0}};
    const px=(I,x,y)=>{x=Math.round(x);y=Math.round(y);const o=(y*I.w+x)*4;return [I.d[o],I.d[o+1],I.d[o+2]];};
    const dist=(p,q)=>Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1])+Math.abs(p[2]-q[2]);
    const rgb=s=>{const m=String(s).match(/[\d.]+/g)||[0,0,0];return [+m[0],+m[1],+m[2]];};
    const t=[...document.querySelectorAll('.tl')].filter(e=>e.offsetParent)[n];
    const steps=[...t.querySelectorAll(':scope > .tstep')];
    const out={label,circles:[],lines:[],kinds:{done:0,cur:0,up:0}};
    const C=steps.map((st,i)=>{const d=st.querySelector('.dot');const r=d.getBoundingClientRect();const cs=getComputedStyle(d);
      return {i,st,d,kind:st.classList.contains('done')?'done':st.classList.contains('cur')?'cur':'up',cx:r.left+r.width/2,cy:r.top+r.height/2,R:r.width/2,bw:parseFloat(cs.borderTopWidth)||0,fill:rgb(cs.backgroundColor),edge:rgb(cs.borderTopColor)};});
    for(const c of C){
      out.kinds[c.kind]++;
      /* 1. pixels inside the circle (inside its border, less 1px of edge smoothing) must not change when the line is hidden */
      const ri=(c.R-c.bw-1)*k,cx=(c.cx-clip.x)*k,cy=(c.cy-clip.y)*k;let changed=0,seen=0;
      for(let y=Math.floor(cy-ri);y<=Math.ceil(cy+ri);y++)for(let x=Math.floor(cx-ri);x<=Math.ceil(cx+ri);x++){
        if((x-cx)**2+(y-cy)**2>ri*ri||x<0||y<0||x>=A.w||y>=A.h)continue;seen++;if(dist(px(A,x,y),px(B,x,y))>24)changed++;}
      /* 2. what is on top inside the circle */
      let miss=0;const pts=[[c.cx,c.cy]];for(let a=0;a<16;a++)for(const f of [.3,.6,.88])pts.push([c.cx+Math.cos(a*Math.PI/8)*(c.R-c.bw)*f,c.cy+Math.sin(a*Math.PI/8)*(c.R-c.bw)*f]);
      for(const [x,y] of pts){const h=document.elementFromPoint(x,y);if(!(h===c.d||c.d.contains(h)))miss++;}
      out.circles.push({i:c.i,kind:c.kind,seen,changed,miss,of:pts.length});
    }
    /* where each circle's centre was painted, in shot pixels from the top: halfway between the first and last row that change when
       the circles are hidden. A row y covers y to y+1, so its middle is y+.5 (here and for the line below). */
    for(const c of C){let top=-1,end=-1;const l=Math.max(0,Math.floor((c.cx-c.R-clip.x)*k)),r=Math.min(A.w-1,Math.ceil((c.cx+c.R-clip.x)*k));
      for(let y=0;y<A.h;y++)for(let x=l;x<=r;x++)if(dist(px(A,x,y),px(D,x,y))>24){if(top<0)top=y;end=y+1;break;}
      c.paintY=top<0?null:(top+end)/2;}
    /* 3. the line between each pair of circles: drawn, about 2px, level with the centres, the right colour */
    const sage=(C.find(c=>c.kind==='done')||{}).fill,plain=(C.find(c=>c.kind==='up')||{}).edge;
    for(let i=1;i<C.length;i++){const a=C[i-1],b=C[i];
      /* every device-pixel column from 1px past circle a to 1px before circle b: the line must be there (no gap, no seam) */
      const x0=Math.ceil((a.cx+a.R+1-clip.x)*k),x1=Math.floor((b.cx-b.R-1-clip.x)*k);let minH=1e9,sumMid=0,nMid=0,col=null;
      for(let x=x0;x<=x1;x++){let n=0,sy=0;for(let y=0;y<A.h;y++){if(dist(px(A,x,y),px(B,x,y))>24){n++;sy+=y+.5;}}
        minH=Math.min(minH,n/k);if(n){sumMid+=sy/n;nMid++;}
        if(x===Math.round((x0+x1)/2)){if(a.paintY!=null)col=px(A,x,Math.floor(a.paintY));}}
      const mid=nMid&&a.paintY!=null&&b.paintY!=null?sumMid/nMid:null;
      const want=b.kind==='done'?'sage':'plain';const wantRGB=want==='sage'?sage:plain;
      out.lines.push({from:a.i,to:b.i,heightPx:x1>=x0?Math.round(minH*10)/10:0,offCentrePx:mid==null?null:Math.round(Math.abs(mid-(a.paintY+b.paintY)/2)/k*10)/10,want,colourOff:col&&wantRGB?dist(col,wantRGB):null});
    }
    /* 4. nothing sticks out past the end circles (2.565.0's homeowner tracker drew a stray stub left of circle 1) */
    if(C.length){const f=C[0],l=C[C.length-1];let stray=0;
      const band=y=>Math.abs(y/k+clip.y-f.cy)<=3;
      const cols=[[0,Math.floor((f.cx-f.R-1-clip.x)*k)],[Math.ceil((l.cx+l.R+1-clip.x)*k),A.w-1]];
      for(const [c0,c1] of cols)for(let x=Math.max(0,c0);x<=c1;x++)for(let y=0;y<A.h;y++){if(band(y)&&dist(px(A,x,y),px(B,x,y))>24){stray++;break;}}
      out.strayCols=stray;}
    return out;
  },{n,clip,on,off,bare,label,last});
}

async function stepLineCheck(page,opts){
  opts=opts||{};const results=[];const add=(name,ok,detail)=>results.push({name,ok:!!ok,detail});
  const ev=c=>page.evaluate(c);
  const shut=()=>ev("document.querySelectorAll('.pmodal-scrim.show,.sheet-scrim.show,#infoScrim.show').forEach(e=>{if(e.id!=='houseScrim')try{dismissScrim(e)}catch(x){}})");
  await ev("demoRole('builder')");await wait(500);
  await ev("try{if(_housePid||_houseResume)houseHome()}catch(e){}");
  await ev("nyOpenHouse('p1')");await wait(500);
  /* Permits: the first permit shows done + current + upcoming, the second current at step 2, the third all done */
  await ev("houseGoDesk('permits')");await wait(700);await shut();
  await ev("(function(){const ps=P().permits;const set=['Issued','Applied','Closed'];ps.slice(0,3).forEach((p,i)=>p.status=set[i]);renderPermitList();})()");await wait(300);
  const surfaces=[['Permits',3]];
  const all=[];
  for(const [surface,nTracks] of surfaces){
    for(const mode of ['as built','every step on its own layer']){
      await setStyle(page,'__qaOwnLayer',mode==='as built'?'':OWN_LAYER);await wait(80);
      for(let n=0;n<nTracks;n++){const r=await checkTrack(page,n,surface+' tracker '+(n+1)+' ('+mode+')');if(r)all.push(r);}
    }
  }
  await setStyle(page,'__qaOwnLayer','');
  /* Selections share the same stepper */
  await ev("houseGoDesk('selections')");await wait(700);await shut();
  for(const mode of ['as built','every step on its own layer']){
    await setStyle(page,'__qaOwnLayer',mode==='as built'?'':OWN_LAYER);await wait(80);
    for(let n=0;n<2;n++){const r=await checkTrack(page,n,'Selections tracker '+(n+1)+' ('+mode+')');if(r)all.push(r);}
  }
  const half=await checkTrackHalfPixel(page,1,'Selections tracker 2 (every step on its own layer, the page half a pixel down)');if(half)all.push(half);
  await setStyle(page,'__qaOwnLayer','');
  const mv=await checkTrackMoved(page,1,'Selections tracker 2 (the page moves while it is measured)');
  add('step line: a tracker that moves after the shots is measured again',mv&&mv.folded&&mv.tries>1&&!mv.moved,JSON.stringify(mv&&{folded:mv.folded,tries:mv.tries,moved:mv.moved}));
  if(mv)all.push(mv);
  /* the homeowner page shows the same tracker read-only (body.shell), with the current step's label under it */
  await ev("demoRole('client')");await wait(900);await shut();await ev("clientGo('specs')");await wait(700);await shut();
  for(const mode of ['as built','every step on its own layer']){
    await setStyle(page,'__qaOwnLayer',mode==='as built'?'':OWN_LAYER);await wait(80);
    for(let n=0;n<2;n++){const r=await checkTrack(page,n,'Homeowner selections tracker '+(n+1)+' ('+mode+')');if(r)all.push(r);}
  }
  await setStyle(page,'__qaOwnLayer','');
  await ev("demoRole('builder')");await wait(300);
  const kinds={done:0,cur:0,up:0};all.forEach(r=>{for(const q in kinds)kinds[q]+=r.kinds[q];});
  add('step line: trackers found with done, current and upcoming circles',all.length>=10&&kinds.done>0&&kinds.cur>0&&kinds.up>0,JSON.stringify({trackers:all.length,kinds}));
  for(const r of all){
    if(r.moved){add(r.label+': tracker held still while it was measured',false,'it moved between the shots: '+r.moved);continue;}
    const badPx=r.circles.filter(c=>c.changed>2||c.seen<20);
    add(r.label+': no line pixels inside any circle',badPx.length===0,badPx.map(c=>'circle '+(c.i+1)+' '+c.kind+': '+c.changed+' of '+c.seen+' px changed by the line').join('; '));
    const badHit=r.circles.filter(c=>c.miss>0);
    add(r.label+': every circle is on top at its own points',badHit.length===0,badHit.map(c=>'circle '+(c.i+1)+' '+c.kind+': '+c.miss+'/'+c.of+' points hit something else').join('; '));
    const badLine=r.lines.filter(l=>!(l.heightPx>=1.5&&l.heightPx<=3.5)||l.offCentrePx==null||l.offCentrePx>1||l.colourOff==null||l.colourOff>30);
    add(r.label+': no line past the first or last circle',!r.strayCols,(r.strayCols||0)+' pixel columns of line outside the end circles');
    add(r.label+': the line joins every pair of circles at their centres, in the right colour',badLine.length===0,badLine.map(l=>(l.from+1)+'-'+(l.to+1)+' h='+l.heightPx+' off='+l.offCentrePx+' '+l.want+' colourOff='+l.colourOff).join('; '));
  }
  if(opts.log)opts.log(all);
  return {results,tracks:all};
}
module.exports={stepLineCheck,checkTrack};
