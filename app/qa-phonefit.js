/* qa-phonefit.js — phone screen fit and the one Back rule inside a house, in a real engine.
 *
 *   sheets  on a phone every sheet sits on the bottom edge at full width (320, 390 and 430 wide), rests on the keyboard
 *           when it is up, and keeps its foot above the home bar. From 700px wide it still floats in the middle.
 *   split   the two halves of the Back + house button draw no border or corners of their own, one line divides them and
 *           the house half is the wider one, on every sheet foot.
 *   money   with no budget lines the card ends under Import from a spreadsheet, with no extra blank space.
 *   brief   no Build brief box cuts off its words.
 *   back    where Back goes straight to the house there is ONE button, "Back to <address>". Where it goes to another
 *           screen first there are two, Back and the house. Each button is tapped and must land where it says.
 *
 * Runs on the installed-app iPhone page from qa-iphone.js (notch and home bar). Used by qa-smoke.js (the iphone lane).
 * Alone:  node qa-phonefit.js */
'use strict';

const H = 'p2';                                   /* 288 Calderwood Ln in the Example */
const BARE = 'p4';                                /* 92 Maple Court, a house with no budget lines */
const HOME = 34;                                  /* the home bar iphonePage puts on the page */
const wait = (p) => p.waitForTimeout(450);        /* the sheet's rise animation and the paint watcher */

const RESET = `(function(){
  document.documentElement.classList.remove('kb-open','kb-anim');
  document.documentElement.style.removeProperty('--kb-inset');document.documentElement.style.removeProperty('--kb-vvh');
  const s=document.getElementById('sheet');if(s.classList.contains('show'))closeSheet();
  document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show').forEach(e=>e.classList.remove('show'));
  document.getElementById('calview').classList.remove('show');
  navClear();_bkCalPeek=false;_houseCalPeek=false;_inbBack=null;_bkBack=null;
  closeHouse();demoRole('builder');showOverview();return true;})()`;
const HOUSE = `nyOpenHouse('${H}');`;
const SUB = `P().subs.find(x=>/plumb/i.test(x.specialty))`;

/* what is on screen, and the foot of the top layer */
const LOOK = `(function(){
  const z=e=>parseInt(getComputedStyle(e).zIndex,10)||0;
  const open=[...document.querySelectorAll('.sheet-scrim.show,.pmodal-scrim.show')].sort((a,b)=>z(a)-z(b)||(a.compareDocumentPosition(b)&4?-1:1));
  const sheets=open.map(e=>e.id);
  const cal=document.getElementById('calview').classList.contains('show');
  const top=sheets.length&&!(sheets.length===1&&sheets[0]==='houseScrim')?open[open.length-1]:(cal?document.getElementById('calview'):null);
  const fn=document.getElementById('sheet').classList.contains('show');
  const foot=fn?document.querySelector('#sheet .sheet-foot'):top&&(top.id==='calview'?top.querySelector('#calFoot'):top.querySelector('.sheet-foot'));
  const words=b=>String(b.textContent||'').replace(/\\s+/g,' ').trim();
  const split=foot&&foot.querySelector('.hs-split');
  const back=foot&&[...foot.querySelectorAll('.btn-secondary,.b-cancel')].filter(b=>b.offsetParent)[0];
  const r=back&&back.getBoundingClientRect();
  return {sheets:sheets.join(),cal,desk:document.body.classList.contains('on-house-desk')?document.body.getAttribute('data-desk'):'',
    split:!!split,back:back?words(back):'',home:split?words(split.querySelector('.hs-home')):'',
    fits:r?(r.left>=-0.5&&r.right<=innerWidth+0.5&&r.height>=48):false};})()`;

async function tap(page, sel) {
  const ok = await page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent).pop();
    if (!el) return false;
    el.click(); return true;
  }, sel);
  await wait(page);
  return ok;
}
/* tap a button in the foot of the top layer, the one a thumb would reach: 'back' or 'home' */
async function tapFoot(page, which) {
  await page.evaluate(LOOK.replace('return {sheets', "const t=" + JSON.stringify(which) + "==='home'?split&&split.querySelector('.hs-home'):back;if(t)t.click();return {sheets"));
  await wait(page);
}

async function sheetsCheck(page, ok) {
  const measure = () => page.evaluate((HOME) => {
    const bad = [];
    const all = [...document.querySelectorAll('.pmodal-scrim.sheet-scrim')];
    const kb = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--kb-inset'), 10) || 0;
    all.forEach((sc) => {
      const was = sc.classList.contains('show');
      sc.classList.add('show');
      const panel = sc.querySelector(':scope > .pmodal');
      if (panel) {
        panel.style.animation = 'none';
        const r = panel.getBoundingClientRect(), W = innerWidth, B = innerHeight - kb;
        if (Math.abs(r.left) > 0.5 || Math.abs(r.right - W) > 0.5) bad.push(sc.id + ' ' + Math.round(r.left) + ' to ' + Math.round(r.right) + ' of ' + W);
        else if (Math.abs(r.bottom - B) > 1) bad.push(sc.id + ' ends at ' + Math.round(r.bottom) + ' of ' + B);
        /* the home bar is under the keyboard while it is up, so it only matters with no keyboard */
        if (!kb) {
          const btns = [...panel.querySelectorAll('.sheet-foot button')].filter((b) => b.offsetParent);
          const low = Math.max(0, ...btns.map((b) => b.getBoundingClientRect().bottom));
          const foot = panel.querySelector(':scope > .sheet-foot');   /* a foot that is filled when it opens pads itself */
          const pad = parseFloat(getComputedStyle(foot || panel).paddingBottom);
          if (btns.length ? low > innerHeight - HOME + 0.5 : pad < HOME - 0.5) bad.push(sc.id + ' foot in the home bar');
        }
        panel.style.animation = '';
      }
      if (!was) sc.classList.remove('show');
    });
    return { n: all.length, bad };
  }, HOME);
  for (const [w, h] of [[390, 844], [320, 693], [430, 932]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(RESET);
    const a = await measure();
    ok('sheets at ' + w + ': all ' + a.n + ' sit on the bottom edge at full width, foot above the home bar', a.n > 30 && !a.bad.length, a.bad.slice(0, 6).join(' | '));
    await page.evaluate(`document.documentElement.style.setProperty('--kb-inset','300px');document.documentElement.style.setProperty('--kb-vvh','${h - 300}px');document.documentElement.classList.add('kb-open')`);
    const k = await measure();
    ok('sheets at ' + w + ' with the keyboard up: each rests on the keyboard at full width', !k.bad.length, k.bad.slice(0, 6).join(' | '));
  }
  await page.setViewportSize({ width: 800, height: 900 });
  await page.evaluate(RESET);
  const wide = await page.evaluate(() => {
    const sc = document.getElementById('budgetScrim'); sc.classList.add('show');
    const p = sc.querySelector('.pmodal'); p.style.animation = 'none';
    const r = p.getBoundingClientRect(); p.style.animation = ''; sc.classList.remove('show');
    return { left: r.left, gap: innerHeight - r.bottom };
  });
  ok('sheets at 800 wide still float clear of the edges', wide.left > 20 && wide.gap > 20, JSON.stringify(wide));
  await page.setViewportSize({ width: 390, height: 844 });
}

async function splitCheck(page, ok) {
  for (const [w, h] of [[390, 844], [320, 693]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const scope of ['own', 'shell']) {
      await page.evaluate(RESET);
      const r = await page.evaluate((scope) => {
        const had = document.body.className;
        document.body.classList.remove('own', 'shell'); document.body.classList.add(scope);
        const bad = [], flat = []; let n = 0, sized = 0;
        document.querySelectorAll('.sheet-scrim,#calview').forEach((sc) => {
          const was = sc.classList.contains('show');
          sc.classList.add('show');
          sc.querySelectorAll('.sheet-foot .btn-secondary, .sheet-foot .b-cancel').forEach((btn) => {
            if (btn.closest('.hs-split')) return;
            houseSplitOn(btn, btn);
            n++;
            const home = btn.parentNode.querySelector('.hs-home');
            [btn, home].forEach((half) => {
              const cs = getComputedStyle(half);
              const own = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderRightWidth) +
                (half === btn ? parseFloat(cs.borderLeftWidth) : 0);
              if (own > 0 || parseFloat(cs.borderTopLeftRadius) > 0) bad.push(sc.id + ' ' + (half === btn ? 'Back' : 'house') + ' half: border ' + own + 'px, corner ' + cs.borderTopLeftRadius);
            });
            /* the one line between the halves, in the split border color, and the house half the wider of the two */
            const hs = getComputedStyle(home), edge = getComputedStyle(home.parentNode).borderTopColor;
            if (hs.borderLeftWidth !== '1px' || hs.borderLeftStyle !== 'solid' || hs.borderLeftColor !== edge)
              flat.push(sc.id + ' divider ' + hs.borderLeftWidth + ' ' + hs.borderLeftStyle + ' ' + hs.borderLeftColor);
            const bw = btn.getBoundingClientRect().width, hw = home.getBoundingClientRect().width;
            if (bw > 0) { sized++; if (hw <= bw + 1) flat.push(sc.id + ' house ' + Math.round(hw) + ' wide, Back ' + Math.round(bw)); }
            houseSplitOff(btn);
          });
          if (!was) sc.classList.remove('show');
        });
        document.body.className = had;
        return { n, sized, bad, flat };
      }, scope);
      const at = 'split footer at ' + w + ' (' + scope + '): on all ' + r.n + ' sheet feet ';
      ok(at + 'the two halves draw no border or corners of their own', r.n > 20 && !r.bad.length, r.bad.slice(0, 5).join(' | '));
      ok(at + 'one 1px line divides them and the house half is wider than Back', r.n > 20 && r.sized === r.n && !r.flat.length, r.sized + ' of ' + r.n + ' measured | ' + r.flat.slice(0, 5).join(' | '));
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/* Money on a house with no budget lines: the card ends under the import button with the same space it has beside it. */
async function moneyCheck(page, ok) {
  for (const [w, h] of [[390, 844], [320, 693]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(RESET);
    await page.evaluate("nyOpenHouse('" + BARE + "');houseGoMoney();"); await wait(page);
    const r = await page.evaluate(() => {
      const card = document.querySelector('#budgetScrim .bgt-tot');
      const btn = card && card.querySelector('.add-sub-btn');
      if (!btn) return null;
      const c = card.getBoundingClientRect(), b = btn.getBoundingClientRect();
      return { beside: Math.round(b.left - c.left), under: Math.round(c.bottom - b.bottom), last: !card.querySelector('.row') };
    });
    ok('Money at ' + w + ' with no budget lines: no extra blank space under Import from a spreadsheet', r && r.last && r.under <= r.beside + 1, JSON.stringify(r));
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/* Build brief: every box is as tall as its words, however long the answer, narrow the phone or large the type. */
async function briefCheck(page, ok) {
  const clipped = () => page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#briefScrim .sheet-body textarea, #briefScrim .sheet-body .brief-text')].filter((e) => e.offsetParent);
    return { n: boxes.length, bad: boxes.filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.id + ' shows ' + e.clientHeight + ' of ' + e.scrollHeight) };
  });
  const open = async () => {
    await page.evaluate(RESET);
    await page.evaluate(HOUSE + `openBuildBrief('${H}');`); await wait(page);
  };
  const check = async (what) => {
    const r = await clipped();
    ok('Build brief ' + what + ': no box cuts off its words', r.n === 3 && !r.bad.length, r.n + ' boxes | ' + r.bad.join(' | '));
  };
  const long = 'Spend on windows and the kitchen, keep the oak at the drive, and leave room to grow. '.repeat(8);
  for (const [w, h] of [[390, 844], [320, 693]]) {
    await page.setViewportSize({ width: w, height: h });
    await open();
    await check('at ' + w);
    await page.evaluate((long) => ['briefPriorities', 'briefLook', 'briefTradeoffs'].forEach((id) => {
      const t = document.getElementById(id); t.value = long; t.dispatchEvent(new Event('input', { bubbles: true }));
    }), long);
    await check('at ' + w + ' after typing a long answer');
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-ts', 'xl'));
  await open();
  await check('at 320 with the largest text size');
  await page.evaluate(() => document.documentElement.removeAttribute('data-ts'));
  await page.setViewportSize({ width: 430, height: 932 });
  await open();
  await page.setViewportSize({ width: 320, height: 693 }); await wait(page);
  await check('narrowed from 430 to 320 while open');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(RESET);
}

/* [name, how to get there, what Back must land on]. A null landing means straight to the house. */
const HOUSE_ONLY = { sheets: 'houseScrim', cal: false, desk: '' };
const BACK = [
  ['Money from the house', HOUSE + 'houseGoMoney();', null],
  ['Schedule from the house', HOUSE + 'houseGoCal();', null],
  ['Crew link from the house', HOUSE + `houseLeave(()=>openPacketFor('${H}',${SUB}.specialty));`, null],
  ['Build brief from the house', HOUSE + `openBuildBrief('${H}');`, null],
  ['Invoices after leaving the house', HOUSE + 'houseLeave(()=>openInvoices());', null],
  ['Money over the Schedule', HOUSE + 'houseGoCal();openBudget();', { cal: true, sheets: '' }],
  ['Schedule over a booking', HOUSE + `houseLeave(()=>openBk(null,Date.now()));openCalCrew(${SUB}.name);`, { cal: false, sheets: 'bkScrim' }],
  ['Schedule over the Daily log', HOUSE + "houseGoDesk('log');openCal();", { cal: false, sheets: '', desk: 'log' }],
  ['Crew link over Crews on this house', HOUSE + `houseGoDesk('crews');openPacket(${SUB}.id);`, { cal: false, sheets: '', desk: 'subs|crews' }],
  ['Crew link over the Schedule', HOUSE + `houseGoCal();openPacket(${SUB}.id);`, { cal: true, sheets: '' }],
  ['Build brief over the Crew link', HOUSE + `houseLeave(()=>openPacket(${SUB}.id));openBuildBrief('${H}');`, { cal: false, sheets: 'infoScrim' }]
];

function landed(got, want) {
  return (want.sheets === undefined || got.sheets === want.sheets) && (want.cal === undefined || got.cal === want.cal) &&
    (want.desk === undefined || want.desk.split('|').indexOf(got.desk) >= 0);
}

async function backCheck(page, ok) {
  for (const [w, h] of [[390, 844], [320, 693]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [name, setup, via] of BACK) {
      const label = 'Back at ' + w + ', ' + name;
      const open = async () => {
        await page.evaluate(RESET); await wait(page);
        /* one step at a time, so each screen is painted before the next opens over it, as a thumb would */
        for (const step of setup.split(/;(?=(?:houseGo|openBudget|openCal|openBuildBrief|openPacket|houseLeave))/)) { await page.evaluate('(function(){' + step + '})()'); await wait(page); }
        return page.evaluate(LOOK);
      };
      const a = await open();
      if (!via) {
        ok(label + ': one button, "Back to 288 Calderwood Ln"', !a.split && a.back === 'Back to 288 Calderwood Ln' && a.fits, JSON.stringify(a));
        await tapFoot(page, 'back');
        const b = await page.evaluate(LOOK);
        ok(label + ': it lands on the house', landed(b, HOUSE_ONLY), JSON.stringify(b));
      } else {
        ok(label + ': two buttons, Back and the house', a.split && a.back === 'Back' && /Calderwood Ln$/.test(a.home) && a.fits, JSON.stringify(a));
        await tapFoot(page, 'back');
        const b = await page.evaluate(LOOK);
        ok(label + ': Back lands on the screen under it', landed(b, via), JSON.stringify(b));
        await open();
        await tapFoot(page, 'home');
        const c = await page.evaluate(LOOK);
        ok(label + ': the house button lands on the house', landed(c, HOUSE_ONLY), JSON.stringify(c));
      }
    }
    await page.evaluate(RESET);
    await page.evaluate(HOUSE + 'logFromHouse();'); await wait(page);
    const f = await page.evaluate(LOOK);
    ok('Back at ' + w + ', Field Notes keeps its one Cancel', !f.split && f.back === 'Cancel', JSON.stringify(f));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  /* a sheet that redraws itself while open keeps the button it opened with */
  await page.evaluate(RESET); await page.evaluate(HOUSE + 'houseGoMoney();'); await wait(page);
  await tap(page, '#costGroupSeg button:nth-child(2)');
  const m = await page.evaluate(LOOK);
  ok('Back: Money redrawn (Trade) still shows the one button', !m.split && m.back === 'Back to 288 Calderwood Ln', JSON.stringify(m));
  await page.evaluate(RESET); await page.evaluate(HOUSE + 'houseGoCal();'); await wait(page);
  await page.evaluate(`openPacket(${SUB}.id)`); await wait(page);
  await page.evaluate(`openPacket(${SUB}.id)`); await wait(page);
  const k = await page.evaluate(LOOK);
  ok('Back: a Crew link redrawn over the Schedule still shows two buttons', k.split && k.back === 'Back', JSON.stringify(k));
  await page.evaluate(RESET);
}

async function phoneFitCheck(page) {
  const results = [];
  const ok = (name, cond, detail) => results.push({ name: 'phone fit · ' + name, ok: !!cond, detail: cond ? '' : String(detail === undefined ? '' : detail) });
  for (const [what, go] of [['sheets', sheetsCheck], ['split', splitCheck], ['money', moneyCheck], ['brief', briefCheck], ['back', backCheck]]) {
    try { await go(page, ok); }
    catch (e) { ok(what + ': ran to the end', false, String(e && e.message).slice(0, 200)); }
  }
  return { results };
}
module.exports = { phoneFitCheck };

if (require.main === module) {
  const http = require('http');
  const fs = require('fs');
  const { webkit } = require('playwright');
  const { servedFile, contentType } = require('./appfile.js');
  const { iphonePage } = require('./qa-iphone.js');
  const dir = process.env.QA_PHONEFIT_DIR || __dirname;
  const srv = http.createServer((q, r) => {
    const f = servedFile(dir, decodeURIComponent(q.url.split('?')[0]).replace(/^\//, ''));
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'Content-Type': contentType(f) }); r.end(fs.readFileSync(f));
  });
  srv.listen(0, async () => {
    const browser = await webkit.launch();
    const r = await phoneFitCheck(await iphonePage(browser, srv.address().port, dir));
    await browser.close(); srv.close();
    const bad = r.results.filter((x) => !x.ok);
    bad.forEach((x) => console.log('  x ' + x.name + '  [' + x.detail.slice(0, 220) + ']'));
    console.log((bad.length ? 'FAIL ' + bad.length + ' of ' : 'PASS ') + r.results.length);
    process.exit(bad.length ? 1 : 0);
  });
}
