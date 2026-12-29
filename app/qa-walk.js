/* qa-walk.js — Wave 2 S12 + S16 + S17 + N6 + N11 + N12 + N13: the website phone button, the Delete account sheet, the sign-in screen and the five polish fixes, in a real engine.
 *
 * S12  the website header button stays back on a phone (390px) until the visitor scrolls (#610), then reads "See example" on one line; on a desktop it keeps its long words; and at
 *      1440x900 the hero's main button sits inside the first screen.
 * #691 one clear way to start: at 390x844 the website shows the free-house button beside the example, it lands on the create-account
 *      form, and the app's first screen shows Sign in and Create account with the rest under More.
 * #704 the homeowner invite page has exactly one main button and only its own controls, on a phone and on a desktop.
 * #706 two real tabs of one browser: opening the example in one never changes the one with the real app, and a reload keeps each tab's book.
 * S16  the Delete account sheet: Agency's words, "Keep my account" is a real secondary button, and the raw server message
 *      (for example "sign in first") is logged, never printed to the customer.
 * S17  the Home Screen nudge never covers the sign-in form on a desktop, and on a phone it waits until the person is signed in.
 *      The sign-in line reads Agency's words.
 *
 * N6   a next-month calendar day reads at least 4.5:1 (app calendar, guest packet picker, crew packet p.html).
 * N11  the finished demo house (p9) says Finished and nothing about building or the next trade.
 * N12  Edit selection: each status step is a 48px box and Upgrade or credit fits its segment.
 * N13  the Example bar's Builder / Homeowner / Crew segments are 48px, and Void payment on a loose payment is 48px.
 *
 * S8   (#436) crew Field Notes and Edit entry at 390px: the title, the Note / Leak / Damage labels, the shared 12px / 48px chip with no
 *      overflow, Send to builder on one line (also at the largest text), and an update still posts by real taps.
 * S15  the desktop Money table at 1440px (and the narrower desktop widths): no line name, picker, amount or cost button is
 *      cut off or pokes past the sheet, and a resting budget box reads as money until it is tapped to edit.
 *
 * Serves the repo root (the website) and /app/ (the app) itself. Usage:
 *   const r=await walkCheck(browserType); r.results=[{name,ok,detail}]
 * Alone:  node qa-walk.js   (needs `playwright` and one browser; QA_ENGINE=chromium|webkit|firefox, default webkit) */
const http=require('http');
const fs=require('fs');
const path=require('path');
const {servedFile,contentType}=require('./appfile.js');

const ROOT=path.join(__dirname,'..');
const PORT=8132;

function serve(){
  return new Promise(res=>{
    const srv=http.createServer((req,resp)=>{
      const rel=decodeURIComponent(req.url.split('?')[0]).replace(/^\//,'');
      let f;
      if(rel==='app'||rel.startsWith('app/'))f=servedFile(__dirname,rel.replace(/^app\/?/,''));
      else{f=path.join(ROOT,rel||'index.html');if(!f.startsWith(ROOT)||!fs.existsSync(f)||!fs.statSync(f).isFile())f=path.join(ROOT,'index.html');}
      resp.writeHead(200,{'Content-Type':contentType(f)});
      resp.end(fs.readFileSync(f));
    });
    srv.listen(PORT,()=>res(srv));
  });
}

/* The website parts S12 measures. scripts/harness-tests/qaWalkSite.test.js checks each one against index.html on every pull request,
   because a website-only change (#491) does not start QA, and a stale selector here crashed the whole walk (#496). */
const SITE={
  header:'body > header',                  /* the sticky header bar */
  cta:'body > header .mast a.btn',         /* its button: long words on a desktop, short words on a phone */
  signIn:'body > header .mast a.in',       /* Sign in: always there on a phone */
  ctaDesk:'Open the example build',
  ctaPhone:'See example',
  heroBtn:'.hero .hero-cta a.start',        /* the hero main button: the one clear way to start (#691) */
  heroLabel:'Start your first house free',
  heroExample:'.hero .hero-cta a.eg',       /* the example build, beside it */
  heroExampleLabel:'Open the example build'
};
const BASE='http://localhost:'+PORT;

/* Audit check 10: [key in qa-walk-baseline.json, what it counts, room for rounding between machines]. A baseline number only goes down. */
const BASELINE=require('./qa-walk-baseline.json');
const CLUTTER=[
  ['bookControls','the number of buttons and boxes on the book',0],
  ['bookFirstHousePx','the scroll to the first house card',8],
  ['houseControls','the number of buttons and boxes on a house',0],
  ['houseFirstTilePx','the scroll to the first work tile on a house',8],
];

async function walkCheck(browserType){
  const results=[];
  const add=(name,ok,detail)=>results.push({name,ok:!!ok,detail:detail===undefined?'':String(detail).slice(0,200)});
  const srv=await serve();
  const browser=await browserType.launch();
  try{
    const {devices}=require('playwright');
    const phoneOpts={...(devices['iPhone 14']||{}),viewport:{width:390,height:844}};
    /* a browser that cannot be a touch phone (Firefox) still gets the phone width and phone user agent */
    if(browserType.name()==='firefox'){delete phoneOpts.isMobile;delete phoneOpts.hasTouch;}

    /* ── S12: the website ── */
    {
      const ctx=await browser.newContext(phoneOpts);const page=await ctx.newPage();
      await page.goto(BASE+'/index.html',{waitUntil:'load'});
      /* #610: the hero has the same button, so the header shows only Sign in until the visitor scrolls */
      const top=await page.evaluate(S=>{
        const seen=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return c.display!=='none'&&c.visibility==='visible'&&r.width>0&&r.right<=innerWidth;};
        return {y:scrollY,cta:seen(document.querySelector(S.cta)),signIn:seen(document.querySelector(S.signIn))};
      },SITE);
      add('website phone · before a scroll the header shows Sign in and keeps "'+SITE.ctaPhone+'" back',top.y===0&&!top.cta&&top.signIn,JSON.stringify(top));
      await page.evaluate(()=>scrollTo({top:400,behavior:'instant'}));
      /* a button that never comes back is reported by the check below, with what it read */
      await page.waitForFunction(S=>getComputedStyle(document.querySelector(S.cta)).visibility==='visible',SITE,{timeout:5000}).catch(e=>console.log('  the header button did not show after a scroll: '+e.message.split('\n')[0]));
      const m=await page.evaluate(S=>{
        const a=document.querySelector(S.cta),h=document.querySelector(S.header);
        const vis=[...a.querySelectorAll('span')].filter(s=>getComputedStyle(s).display!=='none').map(s=>s.textContent).join('|');
        const r=a.getBoundingClientRect(),fs=parseFloat(getComputedStyle(a).fontSize),lh=parseFloat(getComputedStyle(a).lineHeight)||fs*1.4;
        return {text:a.innerText.trim(),vis,w:Math.round(r.width),h:Math.round(r.height),lines:Math.round((r.height-18)/lh),navH:Math.round(h.getBoundingClientRect().height),over:document.documentElement.scrollWidth>innerWidth+1};
      },SITE);
      add('website phone · after a scroll the header button reads "'+SITE.ctaPhone+'"',m.text===SITE.ctaPhone&&m.vis===SITE.ctaPhone,JSON.stringify(m));
      add('website phone · the header button is one line and the header stays slim',m.lines<=1&&m.h<=52,JSON.stringify(m));
      add('website phone · the page does not slide sideways',!m.over,JSON.stringify(m));
      await ctx.close();
    }
    {
      const ctx=await browser.newContext({viewport:{width:1440,height:900}});const page=await ctx.newPage();
      await page.goto(BASE+'/index.html',{waitUntil:'load'});
      await page.waitForTimeout(600);
      const m=await page.evaluate(S=>{
        const a=document.querySelector(S.cta);
        const c=document.querySelector(S.heroBtn);const r=c?c.getBoundingClientRect():null;
        return {text:a.innerText.trim(),ctaTop:r?Math.round(r.top+scrollY):null,ctaBottom:r?Math.round(r.bottom+scrollY):null,label:c?c.textContent.trim():null,vh:innerHeight};
      },SITE);
      add('website desktop · the header button keeps "'+SITE.ctaDesk+'" on one line',m.text===SITE.ctaDesk,JSON.stringify(m));
      add('website desktop · the hero main button sits above the fold at 1440x900',m.ctaBottom!==null&&m.ctaBottom<=m.vh&&m.label===SITE.heroLabel,JSON.stringify(m));
      await ctx.close();
    }

    /* ── S17: sign-in on a desktop ── */
    for(const q of ['','?install=1']){
      const ctx=await browser.newContext({viewport:{width:1440,height:900}});const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html'+q,{waitUntil:'load'});
      await page.waitForTimeout(3600);   /* the nudge used to fire after 2.6 seconds */
      const m=await page.evaluate(()=>{
        const lg=document.getElementById('login'),sc=document.getElementById('installScrim');
        return {loginShown:!lg.classList.contains('hide'),nudge:sc.classList.contains('show'),sub:document.getElementById('laSub').textContent.trim()};
      });
      add('sign-in desktop'+(q?' (install link)':'')+' · the sign-in form shows and the Home Screen nudge does not cover it',m.loginShown&&!m.nudge,JSON.stringify(m));
      if(!q)add('sign-in · the line under the title is Agency’s words',m.sub==='Sign in to your SitePlumb account. Your houses stay private to your company.',m.sub);
      const m2=await page.evaluate(()=>{state.session={role:'builder',uid:'walkU1'};document.getElementById('login').classList.add('hide');return installNudgeReady();});
      add('sign-in desktop'+(q?' (install link)':'')+' · even signed in, a desktop is never nudged',m2===false,String(m2));
      add('sign-in desktop'+(q?' (install link)':'')+' · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── S17: sign-in on a phone, then after sign-in ── */
    {
      const ctx=await browser.newContext({...phoneOpts,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'});
      const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html',{waitUntil:'load'});
      await page.waitForTimeout(3600);
      const before=await page.evaluate(()=>({loginShown:!document.getElementById('login').classList.contains('hide'),nudge:document.getElementById('installScrim').classList.contains('show'),ready:installNudgeReady()}));
      add('sign-in phone · before sign-in the nudge stays away from the form',before.loginShown&&!before.nudge&&before.ready===false,JSON.stringify(before));
      await page.evaluate(()=>{localStorage.removeItem('plumb.installNudged');
        state.session={role:'builder',uid:'walkU1',name:'Walk',email:'walk@example.com'};routeAfterLogin();});
      await page.waitForTimeout(3600);
      /* #679: the nudge waits for the first house */
      const none=await page.evaluate(()=>({nudge:document.getElementById('installScrim').classList.contains('show'),houses:(state.projects||[]).length}));
      add('sign-in phone · with no house yet the Home Screen nudge stays away',!none.nudge&&none.houses===0,JSON.stringify(none));
      await page.evaluate(()=>{document.querySelectorAll('.pmodal-scrim.show').forEach(x=>x.classList.remove('show'));
        Data.addProject({id:'walkH1',name:'4 Alder Ct',street:'4 Alder Ct',items:[],logs:[],docs:[],stageDone:{},subs:[],selections:[],costs:[],permits:[],inspections:{},payments:[],nextId:1});routeAfterLogin();});
      await page.waitForTimeout(3600);
      const after=await page.evaluate(()=>({nudge:document.getElementById('installScrim').classList.contains('show'),loginHidden:document.getElementById('login').classList.contains('hide')}));
      add('sign-in phone · after sign-in, with the first house, the Home Screen nudge shows',after.nudge&&after.loginHidden,JSON.stringify(after));
      add('sign-in phone · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── #691: one clear way to start, on the website and on the app's first screen, at 390x844 ── */
    {
      const ctx=await browser.newContext(phoneOpts);const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      /* every named part: is it whole inside the first screen (nobody has scrolled), and is it at least 48px */
      const inView=parts=>page.evaluate(P=>({y:scrollY,parts:P.map(([name,sel])=>{const e=document.querySelector(sel),r=e&&e.getClientRects().length?e.getBoundingClientRect():null;
        return {name,text:e?e.textContent.trim():null,shown:!!r&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth,h:r?Math.round(r.height):0,bottom:r?Math.round(r.bottom):null};})}),parts);
      const whole=m=>m.y===0&&m.parts.every(p=>p.shown&&p.h>=48);
      await page.goto(BASE+'/index.html',{waitUntil:'load'});
      const site=await inView([['start',SITE.heroBtn],['example',SITE.heroExample]]);
      add('one way to start · website phone: "'+SITE.heroLabel+'" and "'+SITE.heroExampleLabel+'" are on the first screen',whole(site)&&site.parts[0].text===SITE.heroLabel&&site.parts[1].text===SITE.heroExampleLabel,JSON.stringify(site));
      /* a missing button is reported by the check below, with what it read, and the app half of this block still runs */
      if(await page.locator(SITE.heroBtn).count()){await page.locator(SITE.heroBtn).click();await page.waitForURL(/\/app\//);}
      await page.waitForTimeout(3900);   /* the form fades in after the house is drawn */
      const made=await page.evaluate(()=>{const g=document.getElementById('laGo'),n=document.getElementById('laName');
        return {path:location.pathname,go:g&&g.textContent,name:!!n&&!!n.getClientRects().length,nameBottom:n?Math.round(n.getBoundingClientRect().bottom):null,search:location.search};});
      add('one way to start · website phone: the button lands on the create-account form, name box on the first screen',made.go==='Agree and create account'&&made.name&&made.nameBottom<=844&&made.search==='',JSON.stringify(made));
      await page.goto(BASE+'/app/index.html',{waitUntil:'load'});
      await page.waitForTimeout(3900);
      const first=await inView([['sign in','#laGo'],['create account','#laToggle'],['more','#laMoreBtn']]);
      add('one way to start · app phone: Sign in, Create account and More are on the first screen',whole(first)&&first.parts[0].text==='Sign in'&&first.parts[1].text==='Create account'&&first.parts[2].text==='More',JSON.stringify(first));
      const MORE=['#login button.login-explore','#login a.login-explore','#laMoreForm .la-link:not(.la-skip)','#laMoreForm .la-skip'];
      const count=()=>page.evaluate(S=>S.filter(s=>{const e=document.querySelector(s);return !!e&&!!e.getClientRects().length;}).length,MORE);
      const closed=await count();
      if(await page.locator('#laMoreBtn').count())await page.locator('#laMoreBtn').click();
      const open=await page.evaluate(S=>S.map(s=>{const e=document.querySelector(s);return e?Math.round(e.getBoundingClientRect().height):0;}),MORE);
      add('one way to start · app phone: More keeps the other four away, then shows each at 48px or more',closed===0&&open.every(h=>h>=47.5),JSON.stringify({closed,open}));
      add('one way to start · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── #704: the homeowner invite page. One main button, and the full list of what is on it, so a builder control never comes back ── */
    const JOIN='Your name | Email | Password | Terms of Service | Privacy Policy | Agree and create account';
    for(const [where,opts] of [['phone',phoneOpts],['desktop',{viewport:{width:1440,height:900}}]]){
      const ctx=await browser.newContext(opts);const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?invite=PB-WALKJOIN23&r=client',{waitUntil:'load'});
      await page.waitForTimeout(3900);   /* the form fades in after the house is drawn */
      const m=await page.evaluate(async()=>{
        /* the preview the cloud would hand back; the walk never reads the real one */
        Sync.db={collection:()=>({doc:()=>({get:()=>Promise.resolve({exists:true,data:()=>({builder:'Walt Brenner',street:'14 Birch Hollow Rd'})})})})};
        _invPrevCode='';syncInviteSignupChrome();await new Promise(r=>setTimeout(r,300));
        const on=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
        const all=[...document.querySelectorAll('#login button,#login a,#login input,#login select,#invBar button')].filter(on);
        const at=e=>{const r=e.getBoundingClientRect();return {t:Math.round(r.top),b:Math.round(r.bottom),h:Math.round(r.height)};};
        const line=document.getElementById('laInvitePreview'),go=document.getElementById('laGo');
        return {controls:all.map(e=>(e.placeholder||e.textContent).trim()).join(' | '),blacks:sheetContract().blacks,line:line.textContent,lineAt:at(line),goAt:at(go),
          low:all.filter(e=>e.tagName!=='A'&&at(e).h<48).map(e=>e.id),y:scrollY,vh:innerHeight,wide:document.documentElement.scrollWidth>innerWidth+1};
      });
      add('homeowner invite '+where+' · exactly one main button, and no builder controls',m.blacks.join('|')==='Agree and create account'&&m.controls===JOIN,JSON.stringify({blacks:m.blacks,controls:m.controls}));
      add('homeowner invite '+where+' · the builder and the house are named above the form on the first screen',m.line==='Walt Brenner invited you to 14 Birch Hollow Rd.'&&m.y===0&&m.lineAt.h>0&&m.lineAt.t>=0&&m.lineAt.b<=m.vh,JSON.stringify([m.line,m.lineAt,m.vh]));
      add('homeowner invite '+where+' · every box and button is at least 48px and nothing slides sideways',m.low.length===0&&!m.wide,JSON.stringify([m.low,m.wide]));
      if(where==='phone')add('homeowner invite phone · the one button is on the first screen',m.goAt.b<=m.vh,JSON.stringify([m.goAt,m.vh]));
      add('homeowner invite '+where+' · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── #706: two real tabs of one browser, the real app and the example (audit section 5, check 11). Nothing leaves this machine. ── */
    {
      const ctx=await browser.newContext({viewport:{width:1440,height:900}});
      await ctx.route(u=>!u.href.startsWith(BASE),r=>r.abort());
      const errs=[];ctx.on('page',p=>p.on('pageerror',e=>errs.push(String(e))));
      const see=p=>p.evaluate(()=>({mode:appMode(),houses:state.projects.map(h=>h.street||h.name).join(', '),notes:state.projects.flatMap(h=>(h.items||[]).map(i=>i.cap)).filter(c=>/^Walk note/.test(c)).join(', '),bar:document.body.classList.contains('on-excursion')}));
      const note=(p,cap)=>p.evaluate(c=>{Data.addItem({id:Data.nextItemId(),cap:c,area:'Kitchen',t:Date.now(),day:0});},cap);
      const isReal=s=>s.mode==='real'&&s.houses==='9 Birch Rd'&&!s.bar,isExample=s=>s.mode==='demo'&&s.houses.split(', ').length===10&&!/9 Birch Rd/.test(s.houses)&&s.bar;
      const real=await ctx.newPage();
      await real.goto(BASE+'/app/index.html',{waitUntil:'load'});await real.waitForTimeout(1500);
      await real.evaluate(()=>{realEnter();Data.addProject({id:'walk706',name:'9 Birch Rd',street:'9 Birch Rd',items:[],logs:[],docs:[],subs:[],selections:[],costs:[],permits:[],inspections:{},payments:[],stageDone:{},nextId:1});Data.setActive('walk706');});
      await note(real,'Walk note 1');
      const before=await see(real);
      const ex=await ctx.newPage();
      await ex.goto(BASE+'/app/?demo=1',{waitUntil:'load'});await ex.waitForTimeout(2200);
      const opened=await see(ex),after=await see(real);
      add('two tabs · the example opens in its own tab',isExample(opened),JSON.stringify(opened));
      add('two tabs · the tab with the real app does not change when the example opens',isReal(before)&&JSON.stringify(after)===JSON.stringify(before),JSON.stringify(after));
      await note(real,'Walk note 2');await note(ex,'Walk note in the example');await real.waitForTimeout(300);
      const r1=await see(real),e1=await see(ex);
      add('two tabs · each tab ignores what the other one saves',isReal(r1)&&r1.notes==='Walk note 2, Walk note 1'&&isExample(e1)&&e1.notes==='Walk note in the example',JSON.stringify([r1,e1]));
      await real.reload({waitUntil:'load'});await ex.reload({waitUntil:'load'});await real.waitForTimeout(2200);
      const r2=await see(real),e2=await see(ex);
      add('two tabs · reloading the real tab opens the real book with both notes',isReal(r2)&&r2.notes==='Walk note 2, Walk note 1',JSON.stringify(r2));
      add('two tabs · reloading the example tab opens the example again',isExample(e2),JSON.stringify(e2));
      add('two tabs · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── S16: the Delete account sheet ── */
    {
      const ctx=await browser.newContext({viewport:{width:390,height:844}});const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?demo=1',{waitUntil:'load'});
      await page.waitForTimeout(1800);
      const keep=await page.evaluate(()=>{const b=document.querySelector('#delAcctScrim .sheet-foot button');return {cls:b.className,text:b.textContent.trim()};});
      add('delete account · "Keep my account" is a secondary button, no bare b1',/\bbtn\b/.test(keep.cls)&&/\bbtn-secondary\b/.test(keep.cls)&&!/\bb1\b/.test(keep.cls)&&keep.text==='Keep my account',JSON.stringify(keep));
      const fail=await page.evaluate(async()=>{
        window.fnCall=async()=>{throw new Error('sign in first');};
        await openDeleteAccount();
        return document.getElementById('delAcctBody').textContent.trim();
      });
      add('delete account · a failed preview says Agency’s words and no server text',fail==='We couldn’t load your account details. Check your connection and try again.',fail);
      const lines=await page.evaluate(()=>{
        const one=(renderDelAcct({memberSites:1}),document.getElementById('delAcctBody').textContent);
        const two=(renderDelAcct({memberSites:3}),document.getElementById('delAcctBody').textContent);
        return {one,two};
      });
      add('delete account · one other house reads Agency’s words',lines.one.includes('Your access to 1 other house is removed. Logs and photos you posted stay with that house.'),lines.one);
      add('delete account · several other houses read Agency’s words',lines.two.includes('Your access to 3 other houses is removed. Logs and photos you posted stay with those houses.'),lines.two);
      add('delete account · the old word "site" is gone',!/other sites?\b/.test(lines.one+lines.two),lines.one);
      const toastText=await page.evaluate(async()=>{
        renderDelAcct({});
        const i=document.getElementById('delAcctInput');i.value='DELETE';delAcctGate();
        window.fnCall=async()=>{throw new Error('sign in first');};
        await delAcctExecute();
        return document.getElementById('toast').textContent.trim();
      });
      add('delete account · a failed delete toasts Agency’s words and no server text',toastText==='We couldn’t delete your account right now. Check your connection and try again.',toastText);
      add('delete account · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── Wave 2 N6 + N11 + N12 + N13 + the loose Void payment: the five polish fixes, in a real engine ── */
    {
      const ctx=await browser.newContext({viewport:{width:390,height:844}});const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?demo=1',{waitUntil:'load'});
      await page.waitForTimeout(2200);
      const CLOSE="document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){dismissScrim(x);});document.querySelectorAll('.pmodal-scrim.show').forEach(function(x){x.classList.remove('show');});";
      /* the contrast of one element's text on the first solid colour behind it, with every ancestor's opacity counted (the old next-month days were faded to 1.93:1) */
      const CONTRAST=`function __contrast(el){
        const rgb=s=>{const m=String(s).match(/[\\d.]+/g).map(Number);return {c:m.slice(0,3),a:m.length>3?m[3]:1};};
        const lin=c=>{c/=255;return c<=.03928?c/12.92:Math.pow((c+.055)/1.055,2.4);};
        const lum=a=>.2126*lin(a[0])+.7152*lin(a[1])+.0722*lin(a[2]);
        let op=1;for(let e=el;e;e=e.parentElement)op*=parseFloat(getComputedStyle(e).opacity);
        let bg=[255,255,255];for(let e=el;e;e=e.parentElement){const b=rgb(getComputedStyle(e).backgroundColor);if(b.a>0.99){bg=b.c;break;}}
        const fg=rgb(getComputedStyle(el).color).c;const f=[0,1,2].map(i=>fg[i]*op+bg[i]*(1-op));
        const a=lum(f),b=lum(bg);return Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*100)/100;}`;

      /* N13: the Example bar's role switch is three full 48px segments and the bar still fits a phone */
      const bar=await page.evaluate(`(function(){${CLOSE}demoRole('builder');
        const b=[...document.querySelectorAll('.exc-roles button')].map(x=>{const r=x.getBoundingClientRect();return {t:x.textContent.trim(),w:Math.round(r.width*10)/10,h:Math.round(r.height*10)/10};});
        const bn=document.getElementById('excBanner').getBoundingClientRect(),dv=parseFloat(getComputedStyle(document.querySelector('.device')).marginTop);
        return {b,bannerBottom:Math.round(bn.bottom),deviceTop:dv,over:document.documentElement.scrollWidth>innerWidth+1};})()`);
      add('example bar · Builder, Homeowner and Crew are each a full 48px segment',bar.b.length===3&&bar.b.every(x=>x.h>=47.5&&x.w>=47.5),JSON.stringify(bar.b));
      add('example bar · the taller switch still fits a phone: no sideways slide, and the page starts below the bar',!bar.over&&bar.bannerBottom<=bar.deviceTop+1,JSON.stringify(bar));

      /* N6: a next-month day reads 4.5:1 or better (it stays tappable, so the contrast is the fix) */
      const cal=await page.evaluate(`(function(){${CLOSE}demoRole('builder');openCal();${CONTRAST}
        const out=[...document.querySelectorAll('.cal-day.out')].filter(e=>e.offsetParent);
        return {n:out.length,ratios:out.map(c=>__contrast(c.querySelector('.dn'))),tap:out.every(c=>/openDay/.test(c.getAttribute('onclick')||''))};})()`);
      add('calendar · days from the next month read at least 4.5:1 and stay tappable',cal.n>=3&&cal.ratios.every(r=>r>=4.5)&&cal.tap,JSON.stringify(cal));
      /* the guest-packet date picker (gp-d) in the app and the crew packet calendar (gd) in p.html carry the same fix */
      const gp=await page.evaluate(`(function(){${CONTRAST}
        const host=document.getElementById('guestScrim')||document.body;const g=document.createElement('div');g.className='gp-cal-grid';g.innerHTML='<button type="button" class="gp-d out"><span>1</span></button>';host.appendChild(g);
        const r=__contrast(g.firstChild);g.remove();return r;})()`);
      add('guest packet calendar · a next-month day reads at least 4.5:1',gp>=4.5,String(gp));
      const pg=await ctx.newPage();
      await pg.goto(BASE+'/app/p.html',{waitUntil:'load'});
      await pg.waitForTimeout(600);
      const gd=await pg.evaluate(`(function(){${CONTRAST}
        const g=document.createElement('div');g.className='cal-grid';g.innerHTML='<button type="button" class="gd out"><span>1</span></button>';document.body.appendChild(g);
        const r=__contrast(g.firstChild);g.remove();return r;})()`);
      add('crew packet calendar (p.html) · a next-month day reads at least 4.5:1',gd>=4.5,String(gd));
      await pg.close();

      /* N11: a finished house reads Finished and nothing about building or the next trade; a house in progress still names its stage */
      const hero=await page.evaluate(`(function(){${CLOSE}Data.setActive('p9');demoRole('client');return document.querySelector('#clBody .pkt-strip').innerText;})()`);
      add('homeowner Home · the finished house (p9) says Finished and never Now building, the final walkthrough stage or an upcoming trade',/Finished — congratulations/.test(hero)&&!/Now building|Final walkthrough complete|Drywall/.test(hero),JSON.stringify(hero));
      const hero2=await page.evaluate(`(function(){${CLOSE}Data.setActive('p2');demoRole('client');return document.querySelector('#clBody .pkt-strip').innerText;})()`);
      add('homeowner Home · a house still being built keeps its Now building line',/Now building · /.test(hero2),JSON.stringify(hero2));

      /* N12: Edit selection. Every status step is a 48px box, and each side of Upgrade or credit / Allowance holds its own words */
      const sel=await page.evaluate(`(function(){${CLOSE}demoRole('builder');showOverview();openSiteFromOverview('p1');openEditSel(3);
        const st=[...document.querySelectorAll('#selTimelineBox .tstep')].map(e=>{const r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};});
        const seg=[...document.querySelectorAll('#selMode button')].map(b=>{const g=document.createRange();g.selectNodeContents(b);const cs=getComputedStyle(b);
          return {t:b.textContent.trim(),text:Math.round(g.getBoundingClientRect().width*10)/10,room:Math.round((b.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight))*10)/10,scroll:b.scrollWidth,client:b.clientWidth};});
        return {st,seg};})()`);
      add('edit selection · every status step is a 48px tap box',sel.st.length===5&&sel.st.every(x=>x.h>=48&&x.w>=48),JSON.stringify(sel.st));
      add('edit selection · Upgrade or credit and Allowance each fit inside their own segment',sel.seg.length===2&&sel.seg.every(x=>x.text<=x.room&&x.scroll<=x.client),JSON.stringify(sel.seg));

      /* #412 follow-up: Void on a payment that is not on an invoice is a 48px control */
      const vp=await page.evaluate(`(function(){${CLOSE}demoRole('builder');showOverview();Data.setActive('p1');
        if(!(P().payments||[]).some(function(x){return x.id==='walkPay';}))Data.addPayment({id:'walkPay',label:'Deposit',amount:1000,date:todayStr()});openPayments();
        return [...document.querySelectorAll('#payList .pay-rm')].map(e=>{const r=e.getBoundingClientRect();return {t:e.textContent.trim(),w:Math.round(r.width),h:Math.round(r.height)};});})()`);
      add('payments · Void payment on a payment that is not on an invoice is at least 48px tall and wide',vp.length>=1&&vp.every(x=>x.h>=48&&x.w>=48),JSON.stringify(vp));
      add('wave 2 polish · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── Wave 3 S8 (#436): crew Field Notes and Edit entry share the builder's Field Notes look ── */
    {
      const ctx=await browser.newContext(phoneOpts);const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?demo=1',{waitUntil:'load'});
      await page.waitForTimeout(2200);
      /* every chip on screen in one sheet: its size, corners, and whether its words or its box spill */
      const CHIPS=`function __chips(root){const box=root.getBoundingClientRect();
        return [...root.querySelectorAll('.chip')].filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e),g=document.createRange();g.selectNodeContents(e);const t=g.getBoundingClientRect();
          return {t:e.textContent,w:Math.round(r.width*10)/10,h:Math.round(r.height*10)/10,round:cs.borderTopLeftRadius,spill:e.scrollWidth>e.clientWidth||t.left<r.left||t.right>r.right||r.left<box.left||r.right>box.right};});}
        function __lines(e){const g=document.createRange();g.selectNodeContents(e);return new Set([...g.getClientRects()].map(r=>Math.round(r.top))).size;}`;
      const chipsOk=c=>c.length>=8&&c.every(x=>x.round==='12px'&&x.h>=47.5&&x.w>=47.5&&!x.spill);
      const badChips=c=>JSON.stringify(c.filter(x=>x.round!=='12px'||x.h<47.5||x.w<47.5||x.spill).slice(0,3))+' of '+c.length;
      await page.evaluate("demoIntroExplore();state.activeId='p2';demoRole('subs');openSubSite('p2');true");
      await page.locator('#svUpdate').click();
      await page.waitForTimeout(900);
      const crew=await page.evaluate(`(function(){${CHIPS}
        const s=document.getElementById('sheet'),b=document.getElementById('saveBtn');
        return {open:s.classList.contains('show'),title:document.getElementById('sheetTitle').textContent,kinds:[...document.querySelectorAll('#fieldKindChips .chip')].filter(e=>e.offsetParent).map(e=>e.textContent),
          chips:__chips(s),btn:b.textContent,lines:__lines(b),over:document.getElementById('sheetBody').scrollWidth>document.getElementById('sheetBody').clientWidth+1};})()`);
      add('crew Field Notes · the Field Notes door opens a sheet titled Field Notes',crew.open&&crew.title==='Field Notes',crew.title);
      add('crew Field Notes · the labels are Note, Leak and Damage',crew.kinds.join()==='Note,Leak,Damage',crew.kinds.join());
      add('crew Field Notes · every chip is 12px round, at least 48px, and nothing spills',chipsOk(crew.chips)&&!crew.over,badChips(crew.chips));
      add('crew Field Notes · Send to builder is on one line',crew.btn==='Send to builder'&&crew.lines===1,crew.btn+' '+crew.lines);
      const big=await page.evaluate(`(function(){${CHIPS}const h=document.documentElement,was=h.getAttribute('data-ts');h.setAttribute('data-ts','xl');
        const s=document.getElementById('sheet').getBoundingClientRect(),b=document.getElementById('saveBtn'),r=b.getBoundingClientRect(),c=document.getElementById('sheetCancelBtn').getBoundingClientRect();
        const out={lines:__lines(b),h:Math.round(r.height),inside:r.right<=s.right&&c.left>=s.left&&c.right<=r.left,cancel:Math.round(c.width),chips:__chips(document.getElementById('sheet'))};
        if(was===null)h.removeAttribute('data-ts');else h.setAttribute('data-ts',was);return out;})()`);
      add('crew Field Notes · at the largest text, Send to builder is still one line and the chips still fit',big.lines===1&&big.inside&&big.cancel>=48&&chipsOk(big.chips),JSON.stringify({lines:big.lines,inside:big.inside,cancel:big.cancel})+badChips(big.chips));
      /* post an update the way a crew does: label, words, Send */
      const n0=await page.evaluate("P().items.length");
      await page.locator('#fieldKindChips .chip[data-k="leak"]').click();
      await page.locator('#caption').fill('Walk drip under the sink');
      await page.locator('#saveBtn').click();
      await page.waitForTimeout(700);
      const sent=await page.evaluate("(function(){const it=P().items[0];return {n:P().items.length,cap:it.cap,kind:it.fieldKind,issue:it.issue,status:it.status,open:document.getElementById('sheet').classList.contains('show'),toast:document.getElementById('toast').textContent.trim()};})()");
      add('crew Field Notes · posting an update still works: one new note with its label, and the sheet closes',sent.n===n0+1&&sent.cap==='Walk drip under the sink'&&sent.kind==='leak'&&sent.issue===true&&sent.status==='open'&&!sent.open,JSON.stringify(sent));
      /* Edit entry */
      await page.evaluate("demoRole('builder');showOverview();Data.setActive('p2');openRecord(P().items[1].id);true");
      await page.waitForTimeout(900);
      const edit=await page.evaluate(`(function(){${CHIPS}const s=document.querySelector('#recScrim .sheet'),b=s.querySelector('.sheet-body');
        return {open:document.getElementById('recScrim').classList.contains('show'),chips:__chips(s),over:b.scrollWidth>b.clientWidth+1};})()`);
      add('edit entry · every chip is the same 12px, 48px chip and nothing spills',edit.open&&chipsOk(edit.chips)&&!edit.over,badChips(edit.chips));
      add('crew Field Notes and Edit entry · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }

    /* ── S15: the desktop Money table ── */
    for(const vw of [1440,1280,1024,900]){
      const ctx=await browser.newContext({viewport:{width:vw,height:900}});const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?demo=1',{waitUntil:'load'});
      await page.waitForTimeout(2200);
      await page.evaluate(()=>{demoRole('builder');Data.setActive('p2');openSiteFromOverview('p2');openBudget();});
      await page.waitForTimeout(600);
      const m=await page.evaluate(()=>{
        const panel=document.querySelector('#budgetScrim .pmodal'),pr=panel.getBoundingClientRect(),g=document.createElement('canvas').getContext('2d');
        const textW=(el,t)=>{const c=getComputedStyle(el);g.font=c.fontStyle+' '+c.fontWeight+' '+c.fontSize+' '+c.fontFamily;return g.measureText(t).width;};
        const room=el=>{const c=getComputedStyle(el);return el.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);};
        const bad=[];
        const tbl=panel.querySelector('.bgt-table');
        tbl.querySelectorAll('tr[data-line] input').forEach(e=>{if(textW(e,e.value)>room(e))bad.push('box '+e.value);});
        /* a line name wraps: nothing may be left below or beside its box */
        const names=tbl.querySelectorAll('tr[data-line] textarea');if(!names.length)bad.push('no wrapping line names');
        names.forEach(e=>{if(e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1)bad.push('name '+e.value);});
        tbl.querySelectorAll('tr[data-line] input,tr[data-line] textarea').forEach(e=>{if(e.getBoundingClientRect().height<47.5)bad.push('short box '+e.value);});
        /* every name a picker can hold, not only the ones the example houses use; 20px is the arrow */
        tbl.querySelectorAll('select').forEach(e=>[...e.options].forEach(o=>{if(textW(e,o.text)>room(e)-20)bad.push('picker '+o.text);}));
        tbl.querySelectorAll('th,td').forEach(e=>{if(e.scrollWidth>e.clientWidth+1)bad.push('cell '+e.textContent.trim());});
        panel.querySelectorAll('.bgt-table *').forEach(e=>{if(e.tagName==='OPTION')return;const r=e.getBoundingClientRect(),td=e.closest('td,th');
          if(!r.width)return;const b=td?td.getBoundingClientRect():pr;
          if(r.right>Math.min(b.right,pr.right)+1||r.left<Math.max(b.left,pr.left)-1)bad.push('past edge '+(e.textContent.trim()||e.tagName));});
        const body=panel.querySelector('.sheet-body');if(body.scrollWidth>body.clientWidth+1)bad.push('sheet slides sideways');
        return {bad:[...new Set(bad)],rows:tbl.querySelectorAll('tr[data-line]').length,pickers:tbl.querySelectorAll('tr[data-line] select').length,
          chips:[...tbl.querySelectorAll('.bgt-edit')].map(b=>b.textContent.trim()),
          money:[...tbl.querySelectorAll('tr[data-line] input.num')].map(e=>e.value)};
      });
      const at='money table '+vw+'px · ';
      add(at+'no line name, picker, amount or cost button is cut off or past the sheet edge',m.rows>0&&m.chips.some(c=>/1 cost$/.test(c))&&m.bad.length===0,JSON.stringify(m.bad));
      add(at+(vw>=1200?'Trade and Stage pickers are on every row':'Trade and Stage move to the line sheet'),m.pickers===(vw>=1200?m.rows*2:0),m.pickers+' pickers, '+m.rows+' rows');
      add(at+'every resting budget box reads as money',m.money.length>0&&m.money.every(v=>/^\$\d{1,3}(,\d{3})*\.\d\d$/.test(v)),JSON.stringify(m.money));
      if(vw===1440){
        const box=page.locator('#budgetScrim tr[data-line] input.num').first();
        const rest=await box.inputValue();
        await box.click();
        const editing=await box.inputValue();
        await page.locator('#bgtQaName').click();
        const after=await box.inputValue();
        add(at+'tapping a budget shows the plain number, leaving it shows money again',editing===rest.replace(/[$,]|\.00$/g,'')&&after===rest,JSON.stringify({rest,editing,after}));
        await box.focus();await page.keyboard.type('41250.5');await page.keyboard.press('Tab');
        const typed=await box.inputValue();
        const saved=await page.evaluate(()=>costLines(P()).find(l=>String(l.id)===document.querySelector('#budgetScrim tr[data-line]').dataset.line).budget);
        add(at+'a typed budget replaces the old one, saves and rests as money',typed==='$41,250.50'&&saved===41250.5,JSON.stringify({typed,saved}));
      }
      add(at+'no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }
    /* ── Audit 2026-12-26, section 5, checks 8 and 10 (Win 10). The clock is fixed so the example houses hold the same rows every day. ── */
    {
      const ctx=await browser.newContext({...phoneOpts,serviceWorkers:'block',timezoneId:'America/Detroit',locale:'en-US'});
      await ctx.clock.setFixedTime(new Date('2026-12-15T15:00:00Z'));
      /* nothing but this computer and the web fonts, so no weather line or live answer moves a number */
      await ctx.route(u=>!u.href.startsWith(BASE)&&!/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u.href),r=>r.abort());
      const page=await ctx.newPage();
      const errs=[];page.on('pageerror',e=>errs.push(String(e)));
      await page.goto(BASE+'/app/index.html?demo=1',{waitUntil:'load'});
      await page.waitForTimeout(2200);
      const HOME="document.querySelectorAll('.pmodal-scrim.show,.sheet-scrim.show').forEach(function(x){x.classList.remove('show');});var s=document.getElementById('sheet');if(s)s.classList.remove('show');var c=document.getElementById('calview');if(c)c.classList.remove('show');demoRole('builder');showOverview();";

      /* check 10: clutter only goes down. p2 is the example house with the most waiting on it. */
      const count=`function __controls(root){return [...root.querySelectorAll('button,a[href],input,select,textarea,[onclick],[role="button"]')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').length;}`;
      await page.evaluate(HOME+'true');
      await page.waitForTimeout(1500);   /* the cards rise in */
      const book=await page.evaluate(`(function(){${count}const o=document.getElementById('overview');o.scrollTop=0;const card=document.querySelector('#ovCards .ov-card:not(.allh)');
        return {controls:__controls(o),px:Math.round(card.getBoundingClientRect().top-o.getBoundingClientRect().top)};})()`);
      await page.evaluate("nyOpenHouse('p2');true");
      await page.waitForTimeout(1500);
      const house=await page.evaluate(`(async function(){${count}await document.fonts.ready;const s=document.getElementById('houseScrim'),b=s.querySelector('.sheet-body'),tile=s.querySelector('.hs-door');b.scrollTop=0;
        return {controls:__controls(s),px:Math.round(tile.getBoundingClientRect().top-b.getBoundingClientRect().top),fonts:[...new Set([...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family.replace(/"/g,'')))].sort()};})()`);
      add('clutter · the web fonts loaded, so the distances can be compared',house.fonts.length>=2,JSON.stringify(house.fonts));
      const now={bookControls:book.controls,bookFirstHousePx:book.px,houseControls:house.controls,houseFirstTilePx:house.px};
      for(const [key,label,slack] of CLUTTER){
        const was=BASELINE[key],n=now[key];
        add('clutter · '+label+' does not go up (qa-walk-baseline.json)',Number.isFinite(was)&&n>0&&n<=was+slack,'now '+n+', baseline '+was);
        if(n<was-slack)console.log('  clutter · '+label+' went down: now '+n+', baseline '+was+'. Lower it in app/qa-walk-baseline.json.');
      }

      /* check 8: every house tile opens a page that says the tile's own name on its first screen */
      await page.evaluate(HOME+"nyOpenHouse('p2');true");
      const tiles=await page.evaluate("[...document.querySelectorAll('#houseScrim [data-door]')].map(b=>({door:b.dataset.door,name:b.querySelector('.k').textContent.trim()}))");
      add('page titles · the house has its eleven tiles',tiles.length===11,JSON.stringify(tiles));
      for(const tile of tiles){
        await page.evaluate(HOME+"nyOpenHouse('p2');document.querySelector('#houseScrim [data-door=\""+tile.door+"\"]').click();true");
        await page.waitForTimeout(800);
        const seen=await page.evaluate(()=>[...document.querySelectorAll('h1,h2,h3,h4,.title-screen')].filter(e=>{
          const r=e.getBoundingClientRect();if(!r.width||!r.height||r.top<0||r.bottom>innerHeight)return false;
          const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!top&&(top===e||e.contains(top));}).map(e=>e.textContent.trim()));
        add('page titles · the '+tile.name+' tile opens a page that says '+tile.name,seen.includes(tile.name),JSON.stringify(seen));
      }
      add('clutter and page titles · no page errors',errs.length===0,errs[0]);
      await ctx.close();
    }
  }catch(e){add('walk runs to the end',false,e&&e.stack||e);}
  await browser.close();
  srv.close();
  return {results};
}
module.exports={walkCheck,SITE};

if(require.main===module){
  (async()=>{
    const pw=require('playwright');
    const r=await walkCheck(pw[process.env.QA_ENGINE||'webkit']);
    let bad=0;r.results.forEach(x=>{if(!x.ok)bad++;console.log((x.ok?'ok   ':'FAIL ')+x.name+(x.ok?'':'  ['+x.detail+']'));});
    process.exit(bad?1:0);
  })();
}
