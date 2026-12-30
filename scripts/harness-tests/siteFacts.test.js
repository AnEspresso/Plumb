#!/usr/bin/env node
/* The public pages state facts the app can prove (#507).
 *
 * Why: on a phone the budget table hid the Contracted column, so "Paid $0.00, Remaining $300.00" read like broken math. The same
 * audit found pages that disagreed with the app and with each other: "How it works" said a homeowner sees no invoices, the
 * homeowner page showed a 7 character code (real ones have 10) and promised photo alerts the app does not send, and the pictures
 * carried typed-in dates that go stale. A fact written on a page has no link to the code that makes it true, so nothing complained.
 * Each check here reads the fact from the app or server source and asks the page to match it.
 *
 * What a visitor can see at 390px and 1280px (all four figures, Sign in, no sideways scroll) is measured in scripts/siteScroll.js.
 * Run: node scripts/harness-tests/siteFacts.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const has = (f) => fs.existsSync(path.join(ROOT, f));
const read = (f) => (has(f) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const strip = (h) => h.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<svg[\s\S]*?<\/svg>/g, '');
const words = (h) => strip(h).replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const APP = read('app/plumb.js');
const HOME = read('index.html'), HOW = read('pitch-a.html'), HO = read('homeowners.html'), SWITCH = read('switch.html'), PRIV = read('app/privacy.html');
const PAGES = ['index.html', 'pitch-a.html', 'homeowners.html', 'switch.html', '404.html'];

/* ── money: the pictures use the Example house, so every figure comes from the Example's own cost lines ── */
const block = /\n    p2:\[\n([\s\S]*?)\n    \],/.exec(APP);
t('the Example budget for 288 Calderwood Ln is where this test looks for it (app/plumb.js costs p2)', !!block);
const costs = block ? new Function('D', 'return [' + block[1] + '\n]')(864e5) : [];
const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const line = (id) => {
  const sum = (kind) => costs.filter((c) => c.rt === 'actual' && c.lineId === id && c.kind === kind).reduce((n, c) => n + c.amount, 0);
  const budget = (costs.find((c) => c.id === id) || {}).budget, contracted = sum('committed'), paid = sum('spent');
  return { budget, contracted, paid, left: budget - Math.max(contracted, paid) }; /* the app: budgetLeft = budget - exposure */
};
/* the app's own functions, run on two lines (contract larger, then paid larger), so the check holds whatever way they are written */
const fn = (n) => (new RegExp('^function ' + n + '\\([^\\n]*\\}', 'm').exec(APP) || [''])[0];
const left = new Function(['toC', 'fromC', 'budgetLeft'].map(fn).join('\n') + '\nreturn budgetLeft;')();
t('the app still counts what is left as budget minus the larger of contracted or paid', left({ budget: 1000.1, exposure: 600.05 }) === 400.05 && left({ budget: 1000, exposure: 1200.5 }) === -200.5 && /exposure\+=Math\.max\(s,pd\)/.test(APP));

const table = (/<section class="sp led">[\s\S]*?<\/section>/.exec(HOME) || [''])[0];
const cells = (html, tag) => [...html.matchAll(new RegExp('<' + tag + '\\b([^>]*)>([\\s\\S]*?)</' + tag + '>', 'g'))].map((m) => ({ attr: m[1], text: m[2].replace(/<[^>]+>/g, '').trim() }));
const heads = cells(table, 'th').map((c) => c.text);
t('the budget table heads are Budget, Contracted, Paid, Budget left', ['Budget', 'Contracted', 'Paid', 'Budget left'].every((h) => heads.includes(h)) && !heads.includes('Remaining'), heads.join(' | '));
const rows = [...table.matchAll(/<tr>((?:(?!<\/tr>)[\s\S])*?<td[\s\S]*?)<\/tr>/g)].map((m) => cells(m[1], 'td').concat(cells(m[1], 'th').map((c) => Object.assign(c, { name: 1 }))));
const LINES = { Foundation: 'b3', Framing: 'b4', Plumbing: 'b8', HVAC: 'b10', Electrical: 'b9' };
t('the budget table has the five lines', rows.length === 5, String(rows.length));
rows.forEach((r) => {
  const name = (r.find((c) => c.name) || r[0]).text, x = line(LINES[name]);
  const want = x.budget == null ? [] : [usd(x.budget), usd(x.contracted), usd(x.paid), x.left < 0 ? usd(-x.left) + ' over' : usd(x.left)];
  const got = r.filter((c) => !c.name && c.text !== name).map((c) => c.text);
  t('table: ' + name + ' shows the Example figures and they add up', got.join(' ') === want.join(' '), 'page ' + got.join(' ') + ' / app ' + want.join(' '));
  const labels = r.filter((c) => !c.name).map((c) => (/data-l="([^"]+)"/.exec(c.attr) || [])[1]);
  t('table: ' + name + ' names each figure for a phone, and hides none', labels.join('|') === 'Budget|Contracted|Paid|Budget left' && !r.some((c) => /\bhide\b/.test(c.attr)), labels.join('|'));
});

const total = (kind) => costs.filter((c) => c.kind === kind).reduce((n, c) => n + c.amount, 0);
const budget = costs.filter((c) => c.rt === 'line').reduce((n, c) => n + c.budget, 0);
const inv = /id:'inv_p2_1'[\s\S]*?total:(\d+)[\s\S]*?payments:\[([^\]]*)\]/.exec(APP) || ['', '0', ''];
const paidInv = [...inv[2].matchAll(/amount:(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
const howText = words(HOW);
[['budget', budget], ['contracted', total('committed')], ['paid out', total('spent')], ['invoiced', Number(inv[1])], ['paid on invoices', paidInv], ['due', Number(inv[1]) - paidInv]].forEach(([k, n]) =>
  t('How it works: the money picture shows the Example\'s ' + k + ' (' + usd(n) + ')', new RegExp(usd(n).replace(/[$.]/g, '\\$&') + ' ' + k).test(howText)));

/* the homeowner's side of the same money (#635). The app counts only approved selections, so the pictured house owes what is invoiced
   plus $825.00 not yet invoiced, less what is paid. app/sim.js holds the app itself to that $825.00 and $2,625.00. */
const notYet = 825, homeTotal = Number(inv[1]) + notYet, stillToPay = homeTotal - paidInv;
t('the homeowner figures for the Example are $5,625.00 in all and $2,625.00 still to pay', homeTotal === 5625 && stillToPay === 2625, homeTotal + ' / ' + stillToPay);
const HOUSE_LINE = 'Paid ' + usd(paidInv) + ' of ' + usd(homeTotal) + ' · owed ' + usd(stillToPay);
t('How it works: the house page reads ' + HOUSE_LINE, howText.includes(HOUSE_LINE));
[['pitch-a.html', howText], ['homeowners.html', words(HO)]].forEach(([f, w]) => t(f + ': the homeowner picture shows ' + usd(stillToPay) + ' still to pay', w.includes(usd(stillToPay) + ' still to pay')));
t('How it works: the money picture shows ' + usd(notYet) + ' not yet invoiced', howText.includes(usd(notYet) + ' not yet invoiced'));
/* the totals from when an unapproved selection counted */
const staleMoney = (h) => h.match(/\$(?:7,825|4,825|3,025|8,525)(?:\.00)?/g) || [];
[['pitch-a.html', HOW], ['homeowners.html', HO], ['switch.html', SWITCH]].forEach(([f, h]) => t(f + ': no old example money figure', !staleMoney(h).length, staleMoney(h).join(' ')));
t('that rule catches the lines the pages had', staleMoney('Paid $3,000.00 of $7,825.00 · owed $4,825.00').length === 2);

/* ── dates: none is typed into a picture. Each carries data-when, workdays from today, and dates.js fills it in ── */
const DAY = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}\b(?!:)/;
const loose = (html) => { const m = DAY.exec(words(html.replace(/<(\w+)\b[^>]*\bdata-when="[^"]*"[^>]*>[^<]*<\/\1>/g, ' '))); return m && m[0]; };
['index.html', 'pitch-a.html', 'homeowners.html'].forEach((f) => t(f + ': no typed-in calendar date outside data-when', !loose(read(f)), loose(read(f)) || ''));
t('that rule catches the line the page had', loose('<body><p>Birmingham · Printed Dec 23</p></body>') === 'Dec 23');
const parts = /elevation-parts:start \*\/([\s\S]*?)\/\* elevation-parts:end/.exec(HOME);
const rec = parts ? new Function(parts[1] + '\nreturn parts')() : {};
const typed = Object.values(rec).filter((r) => Object.values(r).some((v) => DAY.test(String(v))) && !r.when);
t('the record under the drawing gives its dates as workdays from today', Object.keys(rec).length === 5 && !typed.length, JSON.stringify(typed.map((r) => r.c)));
t('dates.js is in the repo and in the site build', has('dates.js') && /ROOT_FILES=\([^)]*\bdates\.js\b/.test(read('scripts/build-site.sh')));
if (has('dates.js')) {
  const D = require('../../dates.js');
  const thu = new Date(2026, 11, 24, 9), mon = new Date(2027, 0, 4, 9), sat = new Date(2026, 11, 19, 9);
  t('dates.js: today, and a run of workdays that skips the weekend and New Year\'s Day', D.text('0', '', thu) === 'Dec 24' && D.text('-3:0', '', thu) === 'Dec 21 – Dec 24' && D.text('12:14', '', thu) === 'Jan 13 – Jan 15');
  t('dates.js: the first Monday of January reaches back into December', D.text('-2', '', mon) === 'Dec 30' && D.text('-2', 'day', mon) === 'Wed, Dec 30');
  t('dates.js: opened on a Saturday, 0 is Friday', D.text('0', '', sat) === 'Dec 18' && D.text('-1', '', sat) === 'Dec 17' && D.text('1', '', sat) === 'Dec 21');
  t('dates.js: a printed sheet carries the year, as the app prints it', D.text('0', 'year', mon) === 'Jan 4, 2027');
  t('dates.js: Spanish puts the day first, as the packet page does', D.text('-3:0', '', thu, 'es') === '21 dic – 24 dic');
}
/* #609: a picture never shows a crew or a closing on a day off, whatever day the page is opened; the footer year follows the clock */
const FOOTED = ['index.html', 'pitch-a.html', 'homeowners.html', 'switch.html', '404.html'];
FOOTED.forEach((f) => t(f + ' loads dates.js', /<script src="\/?dates\.js/.test(read(f))));
FOOTED.forEach((f) => t(f + ': the footer reads © year SitePlumb LLC, the year filled by dates.js', /<span>© <span data-year>\d{4}<\/span> SitePlumb LLC<\/span><\/footer>/.test(read(f))));
if (has('dates.js')) {
  const D = require('../../dates.js');
  const WHENS = [...new Set(FOOTED.flatMap((f) => [...read(f).matchAll(/(?:data-when=|"when": )"([^"]+)"/g)].map((m) => m[1])))];
  /* written out here on purpose, so the test does not share the holiday arithmetic it is checking */
  const HOLIDAYS = ['Jan 1, 2026', 'May 25, 2026', 'Jul 4, 2026', 'Sep 7, 2026', 'Nov 26, 2026', 'Dec 25, 2026',
    'Jan 1, 2027', 'May 31, 2027', 'Jul 4, 2027', 'Sep 6, 2027', 'Nov 25, 2027', 'Dec 25, 2027',
    'Jan 1, 2028', 'May 29, 2028', 'Jul 4, 2028', 'Sep 4, 2028', 'Nov 23, 2028', 'Dec 25, 2028'];
  const dayOff = (s) => HOLIDAYS.includes(s) || new Date(s).getDay() % 6 === 0;
  const pictured = (now) => WHENS.flatMap((w) => D.text(w, 'year', now).split(' – '));
  t('the pictures have dates to check, 0 among them', WHENS.length > 3 && WHENS.some((w) => w.split(':').includes('0')), WHENS.join(' '));
  [['Sunday Dec 27, 2026', new Date(2026, 11, 27, 9), 'Dec 24, 2026', 'Dec 25, 2026'],
    ['Friday Jan 1, 2027', new Date(2027, 0, 1, 9), 'Dec 31, 2026', 'Jan 1, 2027'],
    ['a normal Thursday', new Date(2026, 11, 17, 9), 'Dec 17, 2026', '']].forEach(([label, now, zero, never]) => {
    const got = pictured(now);
    t('dates.js on ' + label + ': 0 is ' + zero, D.text('0', 'year', now) === zero, D.text('0', 'year', now));
    t('dates.js on ' + label + ': nothing pictured falls on a day off', !got.includes(never) && !got.some(dayOff), got.filter((s) => s === never || dayOff(s)).join(' | '));
  });
  const bad = [];
  for (const d = new Date(2026, 1, 1, 9); d < new Date(2028, 10, 30); d.setDate(d.getDate() + 1)) bad.push(...pictured(d).filter(dayOff).map((s) => d.toDateString() + ' shows ' + s));
  t('dates.js: opened on any day of 2026 to 2028, every pictured date is a workday', !bad.length, bad.slice(0, 5).join(' | '));
  const year = { getAttribute: () => null, textContent: '2026' };
  const page = { querySelectorAll: (q) => (q === '[data-year]' ? [year] : []) };
  const filled = [new Date(2027, 0, 1, 9), new Date(2031, 5, 2, 9)].map((now) => { if (D.fill) D.fill(page, '', now); return year.textContent; });
  t('the footer year follows the clock', filled.join() === '2027,2031', filled.join());
}

/* ── construction order and weather (#610): the diary said weather-tight before the windows were in, asked for trim while rough-in
   inspection was still pending, and gave a mild day in a picture that can be read in a Michigan winter ── */
const outOfOrder = (text, list) => list.filter((r) => r.test(text)).map(String);
const DIARY = [/weather-tight/i, /Overcast, 64°/i];
/* the app also calls its framing stage weather-tight (windows included), which is right, so only the example diary entries are read */
const SEED = (APP.match(/^ *\{date:ds\(\d+\).*text:.*$/gm) || []).join('\n');
[['index.html', HOME, DIARY.concat(/Trim starts Thursday/i)], ['app/plumb.js', SEED, DIARY]].forEach(([f, text, list]) =>
  t(f + ': the example diary keeps construction order, with no made-up weather', !!text && !outOfOrder(text, list).length, outOfOrder(text, list).join(' ')));
t('that rule catches the lines the pages had', outOfOrder('Overcast, 64°. House is weather-tight. Trim starts Thursday.', DIARY.concat(/Trim starts Thursday/i)).length === 3);

/* ── who sees what: How it works and the home page tell one story, the app's ── */
const view = (role) => { const m = new RegExp('<h3>' + role + '</h3>([\\s\\S]*?)</div>').exec(HOW); return m ? words('<body>' + m[1] + '</body>') : ''; };
const pm = (/\n\s*pm:\{([^}]*)\}/.exec(APP) || ['', ''])[1];
t('How it works: a homeowner sees their own invoices (the app shows them)', /clientCostsHTML/.test(APP) && /own invoices/i.test(view('Homeowner')) && !/No invoices/i.test(view('Homeowner')), view('Homeowner'));
t('How it works: a project manager sees budget and costs, not invoices, by default', /moneyJob:1/.test(pm) && /moneyCo:0/.test(pm) && /budget/i.test(view('Project manager')) && !/Not the money/i.test(view('Project manager')), view('Project manager'));
t('How it works no longer sells early access', !/early access/i.test(HOW));

/* a homeowner sees crew days only when the builder turns that on for the house, so every line that names them says so */
const unsaid = (h) => strip(h).split(/<[^>]+>/).filter((s) => /crew days/i.test(s) && !/\bif (?:you turn|your builder turns) them on\b/i.test(s));
[['index.html', HOME], ['pitch-a.html', HOW], ['homeowners.html', HO]].forEach(([f, h]) =>
  t(f + ': says the builder turns crew days on', /crew days/i.test(words(h)) && !unsaid(h).length, unsaid(h).join(' | ')));
t('that rule catches the lines the pages had', ['<td>The crew days on their own house</td>', '<p>Crew days on their house.</p>', '<p>Crew days on the schedule, so you know if Thursday is a good day to walk the lot.</p>'].every((h) => unsaid(h).length === 1));

/* ── the homeowner page ── */
const codeLen = Number((/function genInviteCode\(\)\{const a=new Uint8Array\((\d+)\)/.exec(APP) || [])[1]);
t('the invite code on the homeowner page is as long as a real one', codeLen > 0 && new RegExp('PB-X{' + codeLen + '}(?!X)').test(HO), 'real codes have ' + codeLen);
t('the homeowner page promises only alerts the app sends (no photo alert exists)', !/New photos/i.test(words(HO)) && !/aud:'client',title:'New photo/i.test(APP));

/* ── the switch page: nothing about Buildertrend that its own help pages contradict ── */
t('the switch page does not say Buildertrend needs a connection (its help pages say daily logs and the time clock work offline)', !/Needs a connection/i.test(words(SWITCH)));

/* ── privacy: outside companies and how long a closed account\'s houses stay ── */
t('the Privacy Policy names Stripe, which the server calls for plans', /api\.stripe\.com/.test(read('functions/lib/stripe.js')) && /\bStripe\b/.test(PRIV));
const keep = Number((/RETIRE_DAYS\s*=\s*(\d+)/.exec(read('functions/lib/houseRetire.js')) || [])[1]);
t('the Privacy Policy gives the days a closed account\'s houses stay readable', keep > 0 && PRIV.includes(keep + ' days'), 'server keeps them ' + keep + ' days');

/* #519: the Terms and the Privacy Policy say what the code does. Each pair below reads the code first, then the page. */
const TERMS = read('app/terms.html'), T = words(TERMS), P = words(PRIV), FN = read('functions/index.js');
const effective = (h) => (/Effective ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(h) || [])[1];
/* Peter, Dec 28: the builder notice carries the pages' date. Crews and homeowners keep the December 24 notice. */
const [, noticeDay, crewDay] = /function termsAt\(\)\{return [^\n]*role==='builder'\?'([\d-]+)':'([\d-]+)';\}/.exec(APP) || [];
t('the Terms and the Privacy Policy are effective January 1, 2027', effective(T) === 'January 1, 2027' && effective(P) === 'January 1, 2027', [effective(T), effective(P)].join(' | '));
t('the builder notice carries the pages date', !!effective(T) && new Date(effective(T) + ' UTC').toISOString().slice(0, 10) === noticeDay, [effective(T), noticeDay].join(' | '));
t('crews and homeowners keep the December 24 notice', crewDay === '2026-12-24', crewDay);
t('the app has one notice for both, not a second one for privacy', !/PRIVACY_REV|privacyNoteS/.test(APP));
const sender = (/RECEIPT_FROM \|\| 'SitePlumb <([^>]+)>'/.exec(FN) || [])[1];
t('the Privacy Policy names who sends the server emails, and the address they come from', /resendSender\(/.test(FN) && /\bResend\b/.test(P) && !!sender && P.includes(sender), sender);
[['clearbit.com', 'Clearbit'], ['r.jina.ai', 'Jina AI'], ['api.allorigins.win', 'AllOrigins'], ['places.googleapis.com', 'Google Places'], ['open-meteo.com', 'Open-Meteo']].forEach(([host, name]) =>
  t('the Privacy Policy names ' + name + ' exactly while the app calls it', APP.includes(host) === P.includes(name), 'app calls it: ' + APP.includes(host)));
const wrongLegal = (w) => [/no money moves|money never moves/i, /does not process payments/i, /always requires both/i, /never sees (?:your|the) card number/i, /permanently removes the job sites/i].filter((r) => r.test(w)).map(String);
[['app/terms.html', T], ['app/privacy.html', P]].forEach(([f, w]) => t(f + ': no line the code contradicts', !wrongLegal(w).length, wrongLegal(w).join(' ')));
t('that rule catches the lines the pages had', wrongLegal('SitePlumb does not process payments, no money moves through SitePlumb. Access always requires both a sign-in and membership. SitePlumb never sees the card number. It permanently removes the job sites they own.').length === 5);
t('the Terms say the plan renews until canceled, and the way to cancel is the one the app shows', /renews automatically every month until you cancel/.test(T) && /cancel:'To cancel, email support@siteplumb\.com'/.test(APP) && /Email support@siteplumb\.com before your next billing date/.test(T) && T.includes('open Settings, then Your plan') && /row:'Your plan'/.test(APP));
t('the Terms give the same days a closed account\'s houses stay readable', keep > 0 && T.includes(keep + ' days'));
t('the Terms keep fees already owed alive after the end', T.includes('Sections 4, 8 (for amounts already owed), and 10 through 14 survive termination.'));
t('a closed account\'s codes and links are shut on the server, as the Privacy Policy says', /await shutDoors\(/.test(read('functions/lib/houseRetire.js')) && /every crew link for those houses stops opening/.test(P));

/* #633: the lines Counsel approved (PR #606, N6) stay as approved */
t('the Terms name SitePlumb LLC with no assumed name, which is not filed', T.includes('between you and SitePlumb LLC ("SitePlumb", "we", "us")') && !/doing business as/i.test(T));
t('the Terms say what happens when a charge is disputed, right after a failed payment', /<p><b>If a payment fails,<\/b>[^\n]*<\/p>\s*<p><b>If a charge is disputed,<\/b> we may pause or end the plan \(putting non-free houses in read-only mode\) while the dispute is reviewed, and you remain responsible for any amounts owed\.<\/p>/.test(TERMS));
t('the Privacy Policy calls it the schedule, as docs/voice.md does', /the schedule sends each house's city name/.test(P) && !/\bthe calendar\b/i.test(P));
const theirs = (row) => (new RegExp('<th scope="row">' + row + '</th>.*?<td data-r="Buildertrend">([^<]*)</td>').exec(SWITCH) || [])[1];
t('the switch page gives the approved Buildertrend support line', theirs('Support') === 'Phone, chat and email support, training; account manager on higher plans', theirs('Support'));
t('the switch page gives the approved Buildertrend setup line', theirs('Setup') === 'Guided onboarding, about 12 weeks (most builders start within a few days)', theirs('Setup'));

/* ── one price, one set of pages ── */
const price = (/The price is (\$\d+) a month per company/.exec(read('app/terms.html')) || [])[1];
PAGES.forEach((f) => { const wrong = [...words(read(f)).matchAll(/(\$\d+)(?=\s*(?:a month|\/month))/g)].filter((m) => m[1] !== price); t(f + ': any monthly price is the one in the Terms (' + price + ')', !!price && !wrong.length, wrong.map((m) => m[0]).join(' ')); });
/* #515: the plan is for the whole company, as the Subscribe sheet says, so no page prices it per builder */
const perBuilder = (h) => /(?:a month|one price|\$\d+) per builder/i.test(words(h));
t('the app sells one plan for the whole company', /under:'For your whole company\.'/.test(APP));
PAGES.concat('app/terms.html').forEach((f) => t(f + ': the price is per company, never per builder', !perBuilder(read(f))));
t('that rule catches the line the pages had', perBuilder('<body><h2>$99 a month per builder. Your first house is free</h2></body>'));
/* #515: what the pages say about moving in is what the app does: crews and budget lines from a spreadsheet, nothing else */
const kinds = [...(/\nconst CSV_KINDS=\{([\s\S]*?)\nfunction /.exec(APP) || ['', ''])[1].matchAll(/^  (\w+):\{head:/gm)].map((m) => m[1]).join();
t('the app imports crews and budget lines, and only those', kinds === 'crews,budget', kinds);
const noImport = (h) => /no bulk import|bulk import\.? there is none/i.test(words(h));
PAGES.concat('app/terms.html').forEach((f) => t(f + ': does not say there is no import', !noImport(read(f))));
t('that rule catches the line the switch page had', noImport('<body><li><b>Bulk import.</b> There is none yet.</li></body>'));
[['index.html', HOME], ['pitch-a.html', HOW], ['switch.html', SWITCH], ['app/terms.html', read('app/terms.html')]].forEach(([f, h]) =>
  t(f + ': says crews and budget come from a spreadsheet, and jobs already under way by hand', /crew list and (?:your|a house) budget/i.test(words(h)) && /spreadsheet/i.test(words(h)) && /by hand/i.test(words(h))));
/* #513: the Subscribe sheet and the home page make one promise. The sheet's price comes from the server (settings/billing). */
const sheet = (/\n  sub:\{title:'Subscribe'[\s\S]*?\n  second:[^\n]*/.exec(APP) || [''])[0];
t('the Subscribe sheet and the home page both say the first house is free, cancel any time, and crews and homeowners never pay', [sheet, words(HOME)].every((x) => /first house is free/i.test(x) && /cancel any time/i.test(x) && /homeowners never pay/i.test(x)));
t('the app says one price for all your houses, never a price for each', /for all your houses, not for each one/.test(sheet) && !/Each house after that/.test(APP));
t('the second copy of the home page (pitch-b.html) is gone', !has('pitch-b.html') && !/pitch-b/.test(read('scripts/build-site.sh')));
const links = (f) => [...(/<footer[\s\S]*?<\/footer>/.exec(read(f)) || [''])[0].matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((h) => h !== '#top' && h !== '/');
PAGES.forEach((f) => t(f + ': the footer has the same links as the home page', links(f).join(' ') === links('index.html').join(' '), links(f).join(' ')));

/* ── the voice guide (#517): the words above are written from one place, and every run that writes copy is told to read it ── */
const VOICE = read('docs/voice.md');
const points = (c) => c.split('\n').some((l) => /`docs\/voice\.md`/.test(l) && /customer-facing copy/i.test(l) && /\bread\b/i.test(l));
t('docs/voice.md is in the repo', VOICE.length > 0);
t('CLAUDE.md tells a run that writes customer-facing copy to read docs/voice.md', points(read('CLAUDE.md')));
t('that rule catches a CLAUDE.md without the line', !points('# Rules\n**Read `docs/north-star.md` before any product decision.**'));
t('docs/voice.md gives the price in the Terms, for all houses and never for each one', !!price && VOICE.includes(price + ' a month per company') && /never a price for each house/i.test(VOICE));
/* the guide's old words, on the pages: the schedule was "the calendar", and a job was "in flight" */
const OLD_WORDS = /\bthe calendar\b|\btrades calendar\b|\broster\b|\bremaining\b|\bon this device\b|\bawaiting builder\b|\bjobs? in flight\b/i;
PAGES.forEach((f) => { const m = OLD_WORDS.exec(words(read(f))); t(f + ': uses the words in docs/voice.md', !m, m && m[0]); });

/* #608: the pages promised sending paid costs to QuickBooks Online while the app hid the Settings row that connects it, and said
 * "three taps" for a Field Note that takes more. While the row is off, a page may only say SitePlumb sits beside QuickBooks.
 * Head text and labels count too, so the raw page is read, not only its words. */
const said = (h) => h.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<svg[\s\S]*?<\/svg>/g, '').replace(/\s+/g, ' ');
const qbPromise = (h) => /QuickBooks/i.test(said(h).replace(/\b(?:keep your|beside(?: your)?) QuickBooks\b/gi, ''));
const qbOn = (/\nlet QB_SETTINGS_ROW_ON=(true|false);/.exec(APP) || [])[1];
const threeTaps = (h) => /(?:three|3)[\s-]+taps?\b/i.test(said(h));
const FOUR = [['index.html', HOME], ['pitch-a.html', HOW], ['homeowners.html', HO], ['switch.html', SWITCH]];
t('the app still says whether the QuickBooks row is on (QB_SETTINGS_ROW_ON in app/plumb.js)', !!qbOn);
FOUR.forEach(([f, h]) => t(f + ': promises no QuickBooks sending while the app hides the row that connects it', qbOn === 'true' || !qbPromise(h)));
t('that rule catches the lines the pages had', ['<p>Send your paid costs to QuickBooks Online.</p>', '<p>Budget, invoices and QuickBooks.</p>'].every(qbPromise) && !qbPromise('<p>Keep your QuickBooks. SitePlumb sits beside your books.</p>'));
FOUR.forEach(([f, h]) => t(f + ': does not say three taps', !threeTaps(h)));
t('that rule catches the lines the pages had', threeTaps('<h2>Three taps, standing in the field.</h2>') && threeTaps('<td>Field Notes, in three taps</td>'));

/* #631: one name for the setup call. The pages wrote "Setup call" while the app still opened an email titled "Zoom onboarding". */
const SETUP_FILES = PAGES.concat('app/plumb.html', 'app/plumb.js');
const oldSetup = (s) => /subject=Zoom(?:%20| )onboarding/i.test(s);
SETUP_FILES.forEach((f) => t(f + ': the setup call email is not titled Zoom onboarding', !!read(f) && !oldSetup(read(f))));
t('that rule catches the line the app had', oldSetup('mailto:hello@siteplumb.com?subject=Zoom%20onboarding'));
/* #631: calling ourselves honest makes a reader wonder (two headings did it) */
const selfHonest = (h) => /\bhonest(?:ly)?\b/i.test(said(h));
FOUR.forEach(([f, h]) => t(f + ': does not call itself honest', !selfHonest(h)));
t('that rule catches the headings the pages had', ['<h2>A few more honest things.</h2>', '<h2>The honest recommendation</h2>'].every(selfHonest));
/* #631, voice rule 6: nobody said the lines on How it works, so they carry no quote marks */
const quoted = (h) => /<div class="limit rv"><p>\s*[“"]/.test(h);
t('pitch-a.html: the day-to-day lines are not dressed up as quotes', !quoted(HOW));
t('that rule catches the line the page had', quoted('<div class="limit rv"><p>“Four hundred photos.”</p>'));

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall site fact checks passed');
