/* qa-copy.js — 2.579.0 (copy and polish): the two layout fixes that came with Agency's words, measured in a real engine.
 *
 * 1. The builder's house header shows the whole street. A long street wraps to a second line (two at most) instead of being cut
 *    to "5120 Linden Ri…", and the "On this device" status is one small line at the page edge, not a capsule stretched from
 *    one edge of the phone to the other.
 * 2. A long toast is as wide as a toast may be. A fixed box at left:50% is only half the phone wide unless it asks for
 *    max-content, so Agency's longer sentences stacked five lines high over the buttons.
 *
 * 3. (#422, Agency glossary N1 to N5) The words are one set: Schedule (not Calendar or Trades calendar), People, Team, Crews (not Roster),
 *    and no jargon the builder was told to lose. glossaryCheck() reads the app pages and fails on any banned synonym, so a drifted word
 *    cannot come back. The status chip is not drawn while there is nothing to say; with no signal it says Saved offline.
 *
 * Engine-neutral (only page.evaluate), so it runs in Playwright (qa-smoke.js: WebKit + Firefox). 390x844, the Example (?demo=1)
 * with its intro closed. Usage: const r=await copyPolishCheck(page); r.results = [{name, ok, detail}] */

/* ── the Agency glossary (#422, N1 to N5): banned synonyms ──────────────────────────────────────────────────────────────────
 * Read the app pages as text, drop the comments, and look for a word the glossary retired. This is a plain text check (no browser),
 * so it runs in every lane and in the sim. To add a retired word, add a row to BANNED. To allow a use, make the row's `unless`
 * match the line (an outside calendar app is the one real case: SitePlumb's own dates are the Schedule). */
const fs=require('fs');
const path=require('path');
const OUTSIDE_CALENDAR=/Google Calendar|calendar\.google|device.{0,8}s calendar|my calendar|calendar app|calendar file|Which calendar|Default calendar|the calendar opens|Add To Calendar|Calendar ready|Opening your calendar|VCALENDAR|text\/calendar|bkToCalendar|CALNAME/;
/* "crew link" (#688): nobody reads "packet". Code may keep it, so the pattern is the word on its own: not part of a name
   (openPacket, plumb.packet.<token>, ?packet=, plumb-packet) and not a lowercase quoted key ('packet', 'packets'). "Paquete"
   is the same word on the Spanish crew page. The allowed lines are never shown: two logs, and the tour clips' spoken script
   ("say"), which has to match its recorded mp3 and changes only when that clip is recorded again. */
const PACKET_WORD=/(?<![\w$.\-\/?&=#\[])(?!(?<=['"])packets?['"])(?:[Pp]ackets?|PACKETS?|[Pp]aquetes?)(?![\w$\-\[(=:;)]|\s*=|\.[\w$])/;
const PACKET_NOT_SHOWN=/'packet create\b|console\.warn\("packet page not saved|"say":/;
/* read for the words marked `also`, besides the app pages: what else a person reads (the public site, the Spanish words, the
   offline message and the tour cards) */
const ALSO_READ=['p-es.js','sw.js','tour-audio/cues.json','tour-kit/cues.json','../index.html','../pitch-a.html'];
const BANNED=[
  {re:PACKET_WORD,use:'crew link (Add to, Shows on, On)',unless:PACKET_NOT_SHOWN,also:ALSO_READ},
  /* #690: there is no Live. The arrows are matched as typed and as the source escapes them. */
  {re:/(?:→|\\u2192|&rarr;)\s*Live\s*(?:→|\\u2192|&rarr;)/,use:'name the button to tap (I have an invite code). There is no Live'},
  /* #710: the audit's last words, each retired for the one in docs/voice.md or the audit */
  {re:/Offline\s*(?:·|\\u00b7|&middot;)\s*saved here/i,use:'Saved offline',also:ALSO_READ},
  {re:/\bdraw schedules?\b/i,use:'Payment stages',also:ALSO_READ},
  {re:/Add this house/,use:'Add house'},
  {re:/Ask my builder/,use:'Ask builder'},
  {re:/Trade section/,use:'Trade'},
  {re:/trades calendar/i,use:'Schedule'},
  {re:/(?<![\w-])calendars?(?![\w-])/i,use:'Schedule (My schedule only for one crew’s own dates)',unless:OUTSIDE_CALENDAR},
  {re:/(?<=[\s'">])rosters?(?=[\s<,!?:'"]|\.(?:\s|$|<|'))/i,use:'People, Team or Crews'},   /* words only: a variable such as roster.filter is not copy */
  {re:/People, calendar/,use:'one Company button owns People, Schedule and Invoices; Settings does not repeat it'},
  {re:/Awaiting builder/,use:'To be confirmed: {items}'},
  {re:/Sandbox \(test company\)/,use:'Test company'},
  {re:/No token yet/,use:'Notifications aren’t on for this phone yet. Tap Turn on, then try again.'},
  {re:/Cloud did not accept this phone/,use:'This phone couldn’t receive a test alert. Tap Turn on and try again.'},
  {re:/Homeowner portals and templates manage/,use:'Homeowner links and templates are for your real houses. Leave the example build to set them up.'},
  {re:/On this device(?!’s)/,use:'Saved offline (shown only when offline or not synced)'}
];
function stripComments(src){
  return src.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' ')).replace(/<!--[\s\S]*?-->/g,m=>m.replace(/[^\n]/g,' '))
    .split('\n').map(l=>l.replace(/(^|[\s;{}),])\/\/.*$/,'$1')).join('\n');
}
/* returns [{file,line,word,use,text}], empty when the glossary holds. Also used by the sim and by the browser lanes. */
function glossaryHits(dir){
  dir=dir||__dirname;const hits=[];
  const read=(f,rows)=>{
    stripComments(fs.readFileSync(path.join(dir,f),'utf8')).split('\n').forEach((line,i)=>{
      rows.forEach(b=>{const m=b.re.exec(line);if(m&&!(b.unless&&b.unless.test(line)))hits.push({file:f,line:i+1,word:m[0],use:b.use,text:line.trim().slice(0,100)});});
    });
  };
  fs.readdirSync(dir).filter(f=>/^(?:(?:plumb|p|index)\.html|plumb\.js)$/.test(f)).forEach(f=>read(f,BANNED));
  BANNED.forEach(b=>(b.also||[]).forEach(f=>read(f,[b])));
  return hits;
}

/* the glossary on the real files, as one result for the browser lanes */
function glossaryResult(){
  const h=glossaryHits();
  return {name:'words · the Agency glossary holds: no Calendar, Trades calendar, Roster, packet, → Live →, Draw schedule, Offline · saved here or retired jargon in the app pages',ok:h.length===0,detail:h.slice(0,5).map(x=>x.file+':'+x.line+' "'+x.word+'" -> '+x.use).join(' | ')};
}
async function copyPolishCheck(page){
  const results=[glossaryResult()];
  try{
    await page.evaluate("demoRole('builder');closeCompany&&closeCompany();showOverview();openSiteFromOverview('p1');true");
    await new Promise(r=>setTimeout(r,700));
    const m=await page.evaluate(()=>{
      const n=document.getElementById('siteName'),pill=document.getElementById('hdrSync');
      const cs=getComputedStyle(n);const line=parseFloat(cs.lineHeight)||parseFloat(cs.fontSize)*1.2;
      const pb=pill.getBoundingClientRect();
      return {text:n.textContent,lines:Math.round(n.getBoundingClientRect().height/line),cut:n.scrollHeight>n.clientHeight+6||n.scrollWidth>n.clientWidth+1,
        pillW:Math.round(pb.width),hidden:getComputedStyle(pill).display==='none',pillLeft:Math.round(pb.left),vw:window.innerWidth,pillBorder:getComputedStyle(pill).borderTopColor};
    });
    results.push({name:'house header · "'+m.text+'" is shown whole, on two lines, not cut',ok:m.lines===2&&!m.cut,detail:JSON.stringify(m)});
    /* N3 (#422): with a signal and nothing to say, the chip is not drawn at all */
    results.push({name:'house header · the status chip is not drawn while there is nothing to say',ok:m.pillW===0&&m.hidden===true,detail:JSON.stringify(m)});
    /* with no signal it shows, as one small line that says Saved offline */
    const o=await page.evaluate(()=>{
      Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});
      try{setSync('local');}finally{delete navigator.onLine;}
      const pill=document.getElementById('hdrSync');const pb=pill.getBoundingClientRect();
      return {text:pill.textContent,pillW:Math.round(pb.width),pillLeft:Math.round(pb.left),vw:window.innerWidth,pillBorder:getComputedStyle(pill).borderTopColor};
    });
    results.push({name:'house header · with no signal the status is one small line that says Saved offline, not a capsule across the phone',ok:o.text==='Saved offline'&&o.pillW>0&&o.pillW<=o.vw*0.5&&o.pillLeft>=0&&/rgba\(0, 0, 0, 0\)|transparent/.test(o.pillBorder),detail:JSON.stringify(o)});
    await page.evaluate("setSync(syncStatus);true");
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
module.exports={copyPolishCheck,glossaryHits,glossaryResult,BANNED};
