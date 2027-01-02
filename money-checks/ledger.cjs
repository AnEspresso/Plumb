'use strict';
/* money-checks/ledger.cjs: where the app's ledger code is in app/plumb.js.

   The ledger is the set of functions below: the whole-cents math, the parser and formatters, an invoice's paid and
   state, the totals every money screen reads, job-cost rollups, and the merge that keeps payments when two phones
   write one invoice. They live among the rest of the app's code, so this finds each one by NAME (TypeScript's
   parser, no regex) and returns its line span and source. Two checks use it:
   - money-checks/types.cjs: type-checks the ledger (with its JSDoc comments) together with the server money code;
   - money-checks/stryker.ledger.mjs: plants bugs only inside these spans (Stryker mutate ranges).
   A name that is missing (renamed or deleted) throws, so neither check can quietly shrink. */
const fs = require('fs');
const path = require('path');

const { PAGE, codeFile } = require('../app/appfile.js');

/* The ledger, in the four slices the nightly mutation run tests side by side (money.yml, one job each). The list IS the
   slices, so a new ledger function goes into one of them and cannot be left out of the run. The names, not line numbers,
   because lines move. Balanced by planted bugs on 12/25/2026: the payment merge alone takes about 14 of the 55 minutes,
   so it has slice 1 to itself, and the other three hold about 222 scored bugs each. Where a function sits changes only
   how long a slice takes, never what is tested: money-checks/mutation-merge.mjs fails unless the four slices together
   planted exactly the bugs one run over the whole list plants. */
const SLICES = [
  /* 1: the merge that keeps payments when two phones write one invoice */
  ['invAdjMine', 'invMergeServer', 'invOneLine'],
  /* 2: whole cents, parse and print (M-1), and one invoice: what is paid and what is left */
  ['toC', 'fromC', 'r2', 'sumC', 'invTotalOf', 'invSetTotal', 'fmtMoney', 'fmtPlain', 'parseMoney', 'csvMoney',
    'payLive', 'invPaidAmt', 'invBalance', 'invOverpaid', 'invNeedsMerge'],
  /* 3: the house's money: received, owed, billed (every money screen reads these) */
  ['sitePaidTotal', 'voidInvPaid', '_siteExtraCharges', '_coBilled', '_drawBilled', '_orphanBilled', 'billCents', 'coLedger'],
  /* 4: job costs (contracts, payments toward them, what is left on a line), an invoice's state and the billing totals */
  ['budgetLeft', 'budgetOver', 'contractSigned', 'contractPaid', 'costLineOf', 'costUnassigned', 'costShown', 'costRollup', 'costLineRollup', 'costSummary', 'drawContractC',
    'invState', 'siteCharges', 'clientLedger', 'billingSummary'],
];
const LEDGER = [].concat(...SLICES);
if (new Set(LEDGER).size !== LEDGER.length) throw new Error('ledger: a function is in two slices, or twice in one');

/* The functions one run plants bugs in: MONEY_LEDGER_SLICE=1..4, or MONEY_LEDGER_ONLY=name,name, or (neither) all.
   A slice or a name that does not exist throws, so a typo can never plant nothing and report a score. */
function pickedNames(env) {
  const slice = env.MONEY_LEDGER_SLICE, only = env.MONEY_LEDGER_ONLY;
  if (slice && only) throw new Error('ledger: set MONEY_LEDGER_SLICE or MONEY_LEDGER_ONLY, not both');
  if (slice) {
    if (!/^[1-9]\d*$/.test(slice) || !SLICES[slice - 1]) throw new Error('ledger: there is no slice ' + slice + ' (1 to ' + SLICES.length + ')');
    return SLICES[slice - 1];
  }
  if (only) {
    const names = only.split(',').map(n => n.trim());
    const unknown = names.filter(n => !LEDGER.includes(n));
    if (unknown.length) throw new Error('ledger: MONEY_LEDGER_ONLY names no ledger function: ' + unknown.join(', '));
    return names;
  }
  return LEDGER;
}

/* every classic script in a file, with the line it starts on (1-based, in the file): a .js file is one script, and a page from before
   the code moved out of it (APP_HTML, an old app) has its inline ones */
function scriptsOf(file) {
  const html = fs.readFileSync(file, 'utf8');
  if (/\.js$/.test(file)) return [{ text: html, line: 1 }];
  const out = []; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g; let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc=/.test(attrs) || /type=["'](?!text\/javascript)/.test(attrs)) continue;
    const start = m.index + m[0].indexOf('>') + 1;
    out.push({ text: m[2], line: html.slice(0, start).split('\n').length });
  }
  return out;
}

/* [{name, startLine, endLine, text}] in LEDGER order; text includes the JSDoc comment right above the function */
function ledgerSpans(file, names) {
  const ts = require('typescript');   // loaded here, so the slice list can be read with no npm ci (workflowGuard.test.js)
  names = names || LEDGER;
  const code = codeFile(file);
  const found = {};
  for (const s of scriptsOf(code)) {
    const sf = ts.createSourceFile('page.js', s.text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    for (const st of sf.statements) {
      if (!ts.isFunctionDeclaration(st) || !st.name || !names.includes(st.name.text)) continue;
      if (found[st.name.text]) throw new Error('ledger: ' + st.name.text + ' is declared twice in the app');
      const a = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line, b = sf.getLineAndCharacterOfPosition(st.getEnd()).line;
      const docs = (ts.getJSDocCommentsAndTags(st) || []).filter(d => d.kind === ts.SyntaxKind.JSDoc).map(d => d.getFullText(sf).trim());
      found[st.name.text] = { name: st.name.text, startLine: s.line + a, endLine: s.line + b,
        text: (docs.length ? docs.join('\n') + '\n' : '') + st.getText(sf) };
    }
  }
  const missing = names.filter(n => !found[n]);
  if (missing.length) throw new Error('ledger: not found in ' + path.basename(code) + ': ' + missing.join(', ') + ' (renamed? update money-checks/ledger.cjs)');
  return names.map(n => found[n]);
}

/* Stryker mutate entries: one range per function, "app/plumb.js:12-14". */
const mutateRanges = (names) => ledgerSpans(undefined, names).map(s => 'app/plumb.js:' + s.startLine + '-' + s.endLine);

module.exports = { LEDGER, SLICES, PAGE, scriptsOf, ledgerSpans, mutateRanges, pickedNames };

if (require.main === module) {
  ledgerSpans().forEach(s => console.log(s.name.padEnd(18) + ' app/plumb.js:' + s.startLine + '-' + s.endLine));
}
