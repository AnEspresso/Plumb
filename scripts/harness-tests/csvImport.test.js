#!/usr/bin/env node
/* #515: crews and budget lines from a spreadsheet. The reading and planning code (app/plumb.js, between csv-import:start and
 * csv-import:end) runs here as it is: text in, a plan out, no page. What the plan writes, on a real house with payments,
 * contracts and invoices, is checked in app/moneyflows.js; the sheets, the crew lists and who may open them in app/sim.js.
 *
 * The promises: no row of the file is ever dropped without a word, no cent moves, one bad row stops the whole save, a crew or a
 * line that is already there is not added twice, and a line with a payment on it is left alone.
 * Pure Node, no packages. Run: node scripts/harness-tests/csvImport.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)))); if (!ok) fails++; };

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'plumb.js'), 'utf8');
const region = (/\/\* csv-import:start \*\/([\s\S]*?)\/\* csv-import:end \*\//.exec(APP) || [])[1];
t('the import code is where this test looks for it (app/plumb.js csv-import markers)', !!region);
if (!region) process.exit(1);
/* the app helpers it calls, whole, by name: a declaration runs until the next line that starts at the left edge */
const decl = (re) => { const m = re.exec(APP); if (!m) throw new Error('not in app/plumb.js: ' + re); const end = APP.slice(m.index + 1).search(/\n(?![ \t}\]])/); return APP.slice(m.index, m.index + 1 + end); };
const fn = (n) => decl(new RegExp('^function ' + n + '\\(', 'm')), list = (n) => decl(new RegExp('^const ' + n + '=\\[', 'm'));
const X = new Function([list('SPECIALTIES'), list('STAGES')].concat(['toC', 'fromC', 'fmtMoney', 'parseMoney', 'guessTrade', 'fmtPhone'].map(fn), region,
  'return {csvRows,csvTable,csvCents,csvDecode,csvBudgetPlan,csvCrewPlan,CSV_KINDS,CREWS_MAX,CSV_MAX};').join('\n'))();

const crews = (csv, have) => { const tb = X.csvTable(csv, 'crews'); return tb.err ? tb : X.csvCrewPlan(tb, have || []); };
const budget = (csv, have) => { const tb = X.csvTable(csv, 'budget'); return tb.err ? tb : X.csvBudgetPlan(tb, have || []); };
const acts = (p) => p.items.map((i) => i.act).join(' ');
const notes = (p, n) => p.items[n].notes.join(' ');

/* ── reading the file ── */
const cells = (s) => X.csvRows(s).rows.map((r) => r.c);
t('quoted commas, doubled quotes and a line break inside a box', JSON.stringify(cells('a,"Smith, Jones ""& Sons""","two\nlines"\r\nb,,c')) === JSON.stringify([['a', 'Smith, Jones "& Sons"', 'two\nlines'], ['b', '', 'c']]), cells('a,"Smith, Jones ""& Sons""","two\nlines"\r\nb,,c'));
t('a quote in the middle of a box is only a quote (6" pipe), and spaces are trimmed', JSON.stringify(cells(' 6" pipe , "x, y" , z ')) === JSON.stringify([['6" pipe', 'x, y', 'z']]));
t('semicolons, tabs and an Excel sep= line', cells('a;b\n1,5;2')[1].join('|') === '1,5|2' && cells('a\tb\n1\t2')[1].join('|') === '1|2' && cells('sep=;\na;b')[0].join('|') === 'a|b');
t('the Excel byte-order mark does not hide the first heading', !crews('﻿Company,Phone\nAcme,5555550199').err);
t('a quotation mark that never closes is refused, naming its row (it would swallow the rest)', /row 3 never closes/.test(budget('Line Name,Budget\nA,1\n"B,2\nC,3').err || ''));
t('an empty file, and headings with nothing under them, say so', /empty/.test(crews('\n , \n').err) && /no rows/.test(crews('Company,Phone\n').err));
t('an Excel file is refused with what to do', /save or export it as CSV/.test(X.csvDecode(new Uint8Array([0x50, 0x4b, 3, 4])).err || ''));
t('a Windows file keeps its accents, and Unicode text from Excel reads', X.csvDecode(new Uint8Array([0x4a, 0x6f, 0x73, 0xe9])).text === 'José' && X.csvDecode(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x42, 0])).text.replace('﻿', '') === 'AB');
t('more than ' + X.CSV_MAX + ' rows are refused, not cut short', /501 rows/.test(crews('Company\n' + Array.from({ length: 501 }, (_, i) => 'C' + i).join('\n')).err || ''));

/* ── headings ── */
const bt = X.csvTable('Vendor Report\n\nCompany Name,Division,Primary Contact,Cell,E-mail,License #\nAcme,Plumbing,Pat,555-555-0199,p@a.co,99\n,,,,,\n', 'crews');
t('other names for the headings, a title above them, a blank row, and the columns not used are all reported', !bt.err && bt.above === 1 && bt.blank === 1 && bt.unused.join() === 'License #' && bt.rows.length === 1, bt);
t('missing columns are refused, showing the headings the file has', /Company column.*Colour, Size/.test(crews('Colour,Size\nRed,4').err || '') && /Budget column/.test(budget('Line Name,Notes\nA,b').err || ''));
t('data under no heading is reported too', X.csvTable('Company,\nAcme,secret', 'crews').unused.join() === 'column 2 (no heading)');
Object.keys(X.CSV_KINDS).forEach((k) => {
  const K = X.CSV_KINDS[k], tb = X.csvTable(K.head.join(',') + '\n' + K.sample.map((c) => '"' + c + '"').join(','), k);
  const p = k === 'crews' ? X.csvCrewPlan(tb, []) : X.csvBudgetPlan(tb, []);
  t('the ' + k + ' template reads back with every column known, and its example row is left out', !tb.err && tb.unused.length === 0 && acts(p) === 'skip' && p.save === 0, tb);
});

/* ── amounts ── */
const AMT = [['$12,500.00', 1250000], ['12500', 1250000], [' $ 1,200.5 ', 120050], ['0.1', 10], ['1,254.92', 125492], ['100.500', 10050], ['', 0], ['0', 0], [' $ -   ', 0], ['-', 0]];
t('amounts as a spreadsheet writes them become exact whole cents', AMT.every(([s, c]) => { const r = X.csvCents(s); return r.ok && r.cents === c; }), AMT.map(([s]) => X.csvCents(s)));
const NO = [['-500', 'below zero'], ['($1,200.00)', 'below zero'], ['$-5', 'below zero'], ['−$5', 'below zero'], ['TBD', 'not an amount'], ['5k', 'not an amount'], ['100-200', 'not an amount'], ['1.999', 'two decimals'], ['12,34', 'not an amount'], ['999999999999', 'too large']];
t('below zero, words, ranges, part cents and typos are refused, each with its reason', NO.every(([s, w]) => { const r = X.csvCents(s); return !r.ok && r.why.includes(w); }), NO.map(([s]) => X.csvCents(s)));

/* ── the budget ── */
let p = budget('Cost Code,Description,Budget,Contracted\nPlumbing,Rough-in,"$18,000.10","$17,500.20"\n2200 - Electrical,Rough-in,0.20,\nSite,Permits,4000,-\n,Roofing,9000,\nTotals,,"$31,000.30","$17,500.20"');
t('four lines come in and the total row is left out, in plain sight', acts(p) === 'add add add add skip' && /counted twice/.test(notes(p, 4)) && p.lines === 4, p.items);
t('the totals are whole cents, exactly (18000.10 + 0.20 + 4000 + 9000)', p.budgetC === 3100030 && p.contractC === 1750020 && p.beforeC === 0 && p.afterC === 3100030, p);
t('a category that is a trade becomes its tag; any other stays in the line name, so nothing is lost', p.items.slice(0, 4).map((i) => i.label + '/' + i.trade).join('|') === 'Rough-in/plumb|2200 - Electrical · Rough-in/elec|Site · Permits/|Roofing/roofing', p.items);
p = budget('Line Name,Budget,Contracted\nGood,100,50\nBad,-5,\n,300,\nWords,TBD,abc');
t('bad rows are named with the reason, and the plan is blocked (the good row is not saved alone)', acts(p) === 'add bad bad bad' && p.bad === 3 && /below zero: -5/.test(notes(p, 1)) && /no line name/.test(notes(p, 2)) && /Budget is not an amount: TBD Contracted is not an amount: abc/.test(notes(p, 3)), p.items);
p = budget('Line Name,Budget\nAllowance,100\nAllowance,200\nLater,');
t('two lines with one name are both added and said; no amount starts at $0.00 and is said', acts(p) === 'add add add' && /row 2/.test(notes(p, 1)) && /\$0\.00/.test(notes(p, 2)) && p.budgetC === 30000);
const have = [
  { id: 'a', label: 'Framing', trade: '', stage: '', budgetC: 1000000, contractC: 0, contracts: 0, paid: false },
  { id: 'b', label: 'Roofing', trade: '', stage: '', budgetC: 2000000, contractC: 1900000, contracts: 1, paid: false },
  { id: 'c', label: 'Slab', trade: '', stage: '', budgetC: 3000000, contractC: 2500000, contracts: 1, paid: true },
  { id: 'd', label: 'Labor', trade: 'plumb', stage: '', budgetC: 100, contractC: 0, contracts: 0, paid: false }];
p = budget('Category,Line Name,Budget,Contracted\n,framing ,12000,11500\n,Roofing,20000,18000\n,Slab,1,1\nPlumbing,Labor,,\nElectrical,Labor,5,', have);
t('a line already here: new budget and first contract; no second contract; one with payments is left alone; a blank budget changes nothing; another trade is another line',
  acts(p) === 'change same same same add' && p.items[0].setC === 1200000 && p.items[0].wasC === 1000000 && p.items[0].addC === 1150000 && !p.items[1].addC && /stays at \$19,000\.00/.test(notes(p, 1)) && /payments logged/.test(notes(p, 2)) && p.items[2].setC == null && p.items[3].id === 'd', p.items);
t('the house budget before and after is exact', p.beforeC === 6000100 && p.afterC === 6200600, [p.beforeC, p.afterC]);
t('the same file again changes nothing', (() => { const q = budget('Line Name,Budget,Contracted\nFraming,10000,\nRoofing,20000,19000', have); return acts(q) === 'same same' && q.save === 0; })());

/* ── total rows (v2 audit P1-1): $23,200 came in as $64,600 from "Total Hard Costs" and "Total Project Cost" ── */
p = budget('Line Name,Budget,Contracted\nFraming,12000,9000\nRoofing,6200,5500\nTotal Hard Costs,18200,14500\nPermits,5000,\nSoft Costs Subtotal,5000,\nTOTAL PROJECT COST,23200,14500\nFraming Sub-Total:,12000,');
t('a row whose name starts or ends with total or subtotal is left out and said, so $23,200 stays $23,200', acts(p) === 'add add skip add skip skip skip' && p.budgetC === 2320000 && p.contractC === 1450000 && [2, 4, 5, 6].every((n) => /counted twice/.test(notes(p, n))), [acts(p), p.budgetC]);
p = budget('Category,Line Name,Budget\nTotal Hard Costs,,100\nSubtotal - Sitework,,100\nSite,Totalizer meter,100\nSite,Subtotals,100');
t('the word total has to be a whole word, in either column', acts(p) === 'skip skip add skip', acts(p));
const SUMS = 'Line Name,Budget\nFraming,100\nRoofing,200\nHard Costs,300\nDesign,400\nPermits,500\nSoft Costs,900\nEverything,1200';
p = budget(SUMS);
t('a row that equals the rows above it (all of them, or those since the last total) is flagged and left out until the builder keeps it', acts(p) === 'add add skip add add skip skip' && p.budgetC === 120000 && [2, 5, 6].every((n) => p.items[n].sum === true && /adds up to the rows above/.test(notes(p, n))), [acts(p), p.budgetC]);
const kept = X.csvBudgetPlan(X.csvTable(SUMS, 'budget'), [], { [p.items[2].row]: true });
t('a row the builder keeps comes in, still marked so it can be left out again', kept.items[2].act === 'add' && kept.items[2].sum === true && /You chose to keep it/.test(notes(kept, 2)) && kept.budgetC === 150000, [acts(kept), kept.budgetC]);
p = budget('Line Name,Budget\nCabinets,500\nCounters,500\nTile,0\nNothing,0');
t('one row matching the row before it, or a zero, is never flagged', acts(p) === 'add add add add', acts(p));
p = budget('Line Name,Contracted\nA,100\nB,200\nC,300');
t('a file with only contracted amounts is checked the same way', acts(p) === 'add add skip', acts(p));

/* ── the crews ── */
p = crews('Vendor,Trade/Scope,Contact,Phone,Email\n"Ridgeline Plumbing, LLC",Plumber,Dana Cole,5555550142,dana@ridge.test\nBright Electric,Electrical,,555.555.0143 x2,nope\nOdd Shop,Widgets,,12,\nBlank Trade,,,,\nridgeline plumbing,Plumbing,,,\n,Paint,Sam Hill,,\n,Paint,,,x@y.co', []);
t('trades match, a second row for one company is not added twice, a contact stands in for a missing company, and a row with no name blocks the save', acts(p) === 'add add add add same add bad' && p.items.map((i) => i.trade).join() === 'plumb,elec,general,general,plumb,paint,paint' && /row 2/.test(notes(p, 4)) && p.items[5].name === 'Sam Hill' && p.bad === 1, p.items);
t('odd phones, emails and trades are said and kept as typed', p.items[0].phone === '(555) 555-0142' && /email/.test(notes(p, 1)) && /Widgets.*General/.test(notes(p, 2)) && /phone/.test(notes(p, 2)) && p.items[2].phone === '12' && /No trade/.test(notes(p, 3)), p.items);
p = crews('Company,Contact Name,Phone,Email\nRidgeline Plumbing,Dana,5555550142,new@ridge.test\nFull Co,X,5555550177,\nNew Co,,(555) 555-0142,', [{ name: 'Ridgeline Plumbing LLC', phone: '', contact: 'Old Name', email: '' }, { name: 'Full', phone: '555-555-0177', contact: 'Y', email: '' }]);
t('a crew already on the list only gets its blanks filled; a detail it has is never replaced', acts(p) === 'change same add' && JSON.stringify(p.items[0].fill) === '{"phone":"(555) 555-0142","email":"new@ridge.test"}' && p.save === 2, p.items);
t('two companies with one phone number are pointed out', /Same phone/.test(notes(crews('Company,Phone\nA Co One,5555550142\nB Two,5555550142'), 1)));
t('first and last name columns make the contact', crews('Company,First Name,Last Name\nAcme,Pat,Lee').items[0].contact === 'Pat Lee');
const many = (n) => 'Company\n' + Array.from({ length: n }, (_, i) => 'Crew ' + i).join('\n');
t('a list past ' + X.CREWS_MAX + ' crews is stopped before it saves, with how many to take out', !crews(many(X.CREWS_MAX)).over && /Take 1 out/.test(crews(many(X.CREWS_MAX), [{ name: 'Here' }]).over));
const RULES = fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8');
t('that limit is the one the server enforces (firestore.rules subsPublicOk)', new RegExp('s is list && s\\.size\\(\\) <= ' + X.CREWS_MAX + ' &&').test(RULES));

/* ── every row of any file is on the preview ── */
t('every row with anything in it has a line on the preview', ['crews', 'budget'].every((k) => { const csv = X.CSV_KINDS[k].head.join(',') + '\nA,B,1,2\n,,,\nTotal,,3,4\n,,x,\nA,B,1,2'; const pl = k === 'crews' ? crews(csv) : budget(csv); return pl.items.map((i) => i.row).join() === '2,4,5,6' && pl.items.every((i) => i.act === 'add' || i.notes.length); }));

/* ── the words (#517): the button says "Choose file", so every message that sends a builder back to it says choose too ── */
const sheet = (/\/\* csv-import:start \*\/([\s\S]*?)\nfunction csvSay\(/.exec(APP) || ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, '');
const pick = (src) => (/'[^'\n]*\bpick(?:ed|ing)?\b[^'\n]*'/i.exec(src) || [])[0];
t('no import message says pick while its button says Choose file', /'Choose file'/.test(APP) && sheet.length > 0 && !pick(sheet), pick(sheet));

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall spreadsheet import checks passed');
