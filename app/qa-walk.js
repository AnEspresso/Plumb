/* qa-walk.js — Wave 2 S12 + S16 + S17: the website phone button, the Delete account sheet and the sign-in screen, in a real engine.
 *
 * S12  the website header button reads "See example" on one line on a phone (390px); on a desktop it keeps its long words; and at
 *      1440x900 the hero's main button sits inside the first screen.
 * S16  the Delete account sheet: Agency's words, "Keep my account" is a real secondary button, and the raw server message
 *      (for example "sign in first") is logged, never printed to the customer.
 * S17  the Home Screen nudge never covers the sign-in form on a desktop, and on a phone it waits until the person is signed in.
 *      The sign-in line reads Agency's words.
 *
 * Serves the repo root (the website) and /app/ (the app) itself. Usage:
 *   const r=await walkCheck(browserType); r.results=[{name,ok,detail}]
 * Alone:  node qa-walk.js   (needs `playwright` and one browser; QA_ENGINE=chromium|webkit|firefox, default webkit) */
const http=require('http');
const fs=require('fs');
const path=require('path');
const {servedFile}=require('./appfile.js');

const ROOT=path.join(__dirname,'..');
const PORT=8132;
const TYPES={'.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};

function serve(){
  return new Promise(res=>{
    const srv=http.createServer((req,resp)=>{
      const rel=decodeURIComponent(req.url.split('?')[0]).replace(/^\//,'');
      let f;
      if(rel==='app'||rel.startsWith('app/'))f=servedFile(__dirname,rel.replace(/^app\/?/,''));
      else{f=path.join(ROOT,rel||'index.html');if(!f.startsWith(ROOT)||!fs.existsSync(f)||!fs.statSync(f).isFile())f=path.join(ROOT,'index.html');}
      resp.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'text/html'});
      resp.end(fs.readFileSync(f));
    });
    srv.listen(PORT,()=>res(srv));
  });
}

const wait=ms=>new Promise(r=>setTimeout(r,ms));
const BASE='http://localhost:'+PORT;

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
      const m=await page.evaluate(()=>{
        const a=document.querySelector('header.nav .nav-cta'),h=document.getElementById('nav');
        const vis=[...a.querySelectorAll('span')].filter(s=>getComputedStyle(s).display!=='none').map(s=>s.textContent).join('|');
        const r=a.getBoundingClientRect(),fs=parseFloat(getComputedStyle(a).fontSize),lh=parseFloat(getComputedStyle(a).lineHeight)||fs*1.4;
        return {text:a.innerText.trim(),vis,w:Math.round(r.width),h:Math.round(r.height),lines:Math.round((r.height-18)/lh),navH:Math.round(h.getBoundingClientRect().height),over:document.documentElement.scrollWidth>innerWidth+1};
      });
      add('website phone · the header button reads "See example"',m.text==='See example'&&m.vis==='See example',JSON.stringify(m));
      add('website phone · the header button is one line and the header stays slim',m.lines<=1&&m.h<=52,JSON.stringify(m));
      add('website phone · the page does not slide sideways',!m.over,JSON.stringify(m));
      await ctx.close();
    }
    {
      const ctx=await browser.newContext({viewport:{width:1440,height:900}});const page=await ctx.newPage();
      await page.goto(BASE+'/index.html',{waitUntil:'load'});
      await page.waitForTimeout(600);
      const m=await page.evaluate(()=>{
        const a=document.querySelector('header.nav .nav-cta');
        const c=document.querySelector('.b-hero .hero-cta .btn');const r=c.getBoundingClientRect();
        return {text:a.innerText.trim(),ctaTop:Math.round(r.top+scrollY),ctaBottom:Math.round(r.bottom+scrollY),label:c.textContent.trim(),vh:innerHeight};
      });
      add('website desktop · the header button keeps "Open the example build" on one line',m.text==='Open the example build',JSON.stringify(m));
      add('website desktop · the hero main button sits above the fold at 1440x900',m.ctaBottom<=m.vh&&/Email me/.test(m.label),JSON.stringify(m));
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
      const after=await page.evaluate(()=>({nudge:document.getElementById('installScrim').classList.contains('show'),loginHidden:document.getElementById('login').classList.contains('hide')}));
      add('sign-in phone · after sign-in the Home Screen nudge shows',after.nudge&&after.loginHidden,JSON.stringify(after));
      add('sign-in phone · no page errors',errs.length===0,errs[0]);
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
  }catch(e){add('walk runs to the end',false,e&&e.stack||e);}
  await browser.close();
  srv.close();
  return {results};
}
module.exports={walkCheck};

if(require.main===module){
  (async()=>{
    const pw=require('playwright');
    const r=await walkCheck(pw[process.env.QA_ENGINE||'webkit']);
    let bad=0;r.results.forEach(x=>{if(!x.ok)bad++;console.log((x.ok?'ok   ':'FAIL ')+x.name+(x.ok?'':'  ['+x.detail+']'));});
    process.exit(bad?1:0);
  })();
}
