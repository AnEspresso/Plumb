/* qa-tourwalk.js: a person walks the builder's tour with its own buttons, and taps the button on a message (full test, Jan 1 2027).
 *
 * P4-207: on a computer step 2 (Field Notes) locked up. The clear panels round Add a field note lay over the tour card, so Next, Back,
 * the sound button and Skip tour took no tap. On a phone that card sat on Add a field note itself, the button it asks for, and the gold
 * ring of Your book, The houses and The rest of this house was on the bottom bar or off the screen.
 * P4-153, P5-125: Undo, Open and OK on a message at the bottom took no tap at all: the tap went to the page under it.
 * jsdom has no layout, so none of this shows there. qa-tourtargets.js checks that a beat points at something shown; this one runs the
 * tour as it is, on a phone and on a computer, and looks at what a tap would land on.
 *
 * Engine-neutral (page.evaluate, page.mouse, setViewportSize), so it runs in Playwright (qa-smoke.js: WebKit + Firefox). The page is the
 * Example (?demo=1) with its intro closed. Usage: const r=await tourWalkCheck(page); r.results = [{name, ok, detail}] */
const SIZES=[['phone',{width:390,height:844}],['computer',{width:1440,height:900}]];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
/* what each step is about: the part of it that has to be inside the ring, by the step's title */
const ABOUT={'Field Notes':'.ov-field','Your book':'#ovSortRow','The houses':'#ovCards .ov-card','The briefing':'#houseBody .pkt-or','The doors':'#houseBody .hs-door','The crew link':'#houseBody .pkt-or','The rest of this house':'#houseBody [data-band=rest]'};
const LOOK=`(function(about){
  var bub=document.getElementById('tourBubble'),spot=document.getElementById('tourSpot'),step=_tourSteps[_tourIdx]||{},bad=[];
  if(!bub||!spot)return {title:'',bad:['no tour card']};
  var b=bub.getBoundingClientRect(),s=spot.getBoundingClientRect();
  ['.tour-next','.tour-back','.tour-skip','.tour-mute-mini'].forEach(function(q){var e=bub.querySelector(q);if(!e)return;
    var r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(!h||!e.contains(h))bad.push(e.textContent+' takes no tap ('+(h?(h.id||h.className||h.tagName):'off the screen')+')');});
  if(s.top<-8||s.left<-8||s.bottom>innerHeight+8||s.right>innerWidth+8)bad.push('the ring is off the screen at '+[s.left,s.top,s.right,s.bottom].map(Math.round));
  var q=about[step.title];
  if(q){var e=document.querySelector(q),r=e&&e.getBoundingClientRect();
    if(!r||r.top<s.top-2||r.bottom>s.bottom+2)bad.push(q+' is not inside the ring: '+(r?Math.round(r.top)+' to '+Math.round(r.bottom):'missing')+', the ring '+Math.round(s.top)+' to '+Math.round(s.bottom));
    else if(r.top<b.bottom&&r.bottom>b.top&&r.left<b.right&&r.right>b.left)bad.push('the card covers '+q);}
  return {n:_tourIdx+1,title:step.title||'',bad:bad,hole:!!document.querySelector('.tc-p')};
})(${JSON.stringify(ABOUT)})`;
const centre=q=>`(function(){var e=document.querySelector(${JSON.stringify(q)});if(!e)return null;var r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`;

async function tourWalkCheck(page){
  const results=[],t=(name,ok,detail)=>results.push({name,ok:!!ok,detail:ok?'':String(detail||'')});
  const js=c=>page.evaluate(c);
  /* a real tap at the middle of q */
  const tap=async q=>{const c=await js(centre(q));if(!c)return false;await page.mouse.click(c.x,c.y);return true;};
  /* Next, as a person taps it: the card is redrawn once as a step lands, and a tap in that very moment is tapped again */
  const next=async n=>{for(let k=0;k<4;k++){await tap('#tourBubble .tour-next');for(let i=0;i<6;i++){await wait(150);if(await js('_tourIdx')!==n-1)return;}}};
  /* the ring and the card glide into place: look until it is right, for at most 6 seconds */
  const settled=async done=>{let L;for(let i=0;i<30;i++){await wait(200);L=await js(LOOK);if(!L.bad.length&&(!done||done(L)))return L;}return L;};
  for(const [label,size] of SIZES){
    await page.setViewportSize(size);
    await js("demoRole('builder');showOverview();if(!tourMuted())tourToggleMute();startTour('team');true");
    const bad=[];let steps=0;
    for(let i=0;i<10;i++){
      const field=i===1;   /* step 2 waits for a tap on Add a field note: look once the dashed frame is round it */
      const L=await settled(l=>l.n===i+1&&(!field||l.hole));
      if(L.n!==i+1){bad.push('step '+(i+1)+' never came: still on '+L.n+' '+L.title);break;}
      steps++;L.bad.forEach(x=>bad.push((i+1)+' '+L.title+': '+x));
      if(field&&!L.hole)bad.push('2 Field Notes: no frame round Add a field note');
      if(i<9)await next(i+1);
    }
    t('tour walk \u00b7 '+label+': Next, Back, Skip and sound take a tap on every step, and the ring is on what the step is about',steps===10&&!bad.length,bad.slice(0,5).join(' | '));
    /* step 2 as it asks: Add a field note, then a label, with the card still working */
    await js("startTour('team');true");await settled(l=>l.n===1);await next(1);await settled(l=>l.n===2&&l.hole);
    await tap('.ov-field');let chips=false;
    for(let i=0;i<50&&!chips;i++){await wait(200);chips=await js("!!document.querySelector('.tc-p')&&document.getElementById('sheet').classList.contains('show')&&/Tap a label/.test(document.getElementById('tourBubble').textContent)");}
    const nx=await js("(function(){var e=document.querySelector('#tourBubble .tour-next'),r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return e.contains(h);})()");
    await tap('#tourBubble .tour-skip');await wait(300);
    const over=await js("!document.getElementById('tourBubble')&&!document.querySelector('.tc-p')&&!document.getElementById('sheet').classList.contains('show')");
    t('tour walk \u00b7 '+label+': tapping Add a field note opens it, and the card still takes taps while it asks for a label',chips&&nx&&over,JSON.stringify({chips,nx,over}));
    /* after the tour the button is the app's own again: nothing left over opens the tour's note */
    await js("window.__tourNote=0;window.__tof=tourOpenFieldNote;tourOpenFieldNote=function(){window.__tourNote++;};true");
    await tap('.ov-field');await wait(400);
    const left=await js("(function(){var n=window.__tourNote;tourOpenFieldNote=window.__tof;return n;})()");
    await js("try{closeLogPick();}catch(e){}closeSheet();true");await wait(400);
    t('tour walk \u00b7 '+label+': once it is over, Add a field note is the app\u2019s own button again',left===0,'the tour took the tap');

    /* a message with a button: the button takes the tap, the words let it through to the page, and nothing is left once it is gone */
    await js("showOverview();window.__took=0;toastAction('Checked and closed','Undo',function(){window.__took++;},6000);true");await wait(450);
    const size2=await js("(function(){var e=document.querySelector('#toast .ua'),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,own=function(a,b){var h=document.elementFromPoint(a,b);return !!h&&e.contains(h);};var up=0,dn=0,l=0,rt=0;while(own(x,y-up-1))up++;while(own(x,y+dn+1))dn++;while(own(x-l-1,y))l++;while(own(x+rt+1,y))rt++;var w=document.querySelector('#toast span').getBoundingClientRect(),h=document.elementFromPoint(w.left+4,w.top+w.height/2);return {h:up+dn+1,w:l+rt+1,through:!!h&&!h.closest('#toast')};})()");
    await tap('#toast .ua');await wait(450);
    const took=await js("({n:window.__took,on:document.getElementById('toast').classList.contains('show')})");
    t('message button \u00b7 '+label+': Undo takes the tap, is the size of a thumb, and the words beside it do not block the page',took.n===1&&!took.on&&size2.h>=47.5&&size2.w>=47.5&&size2.through,JSON.stringify([took,size2]));
    await js("toastAction('Checked and closed','Undo',function(){window.__took++;},500);true");const at=await js(centre('#toast .ua'));await wait(1100);
    const gone=await js("(function(){var h=document.elementFromPoint("+at.x+","+at.y+");return !h||!h.closest('#toast');})()");
    t('message button \u00b7 '+label+': once the message is gone its button blocks nothing',gone,'the hidden button still takes the tap');
  }
  return {results};
}
module.exports={tourWalkCheck};
