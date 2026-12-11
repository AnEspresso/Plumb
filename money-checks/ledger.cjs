'use strict';
/* money-checks/ledger.cjs: where the app's ledger code is in app/plumb.html.

   The ledger is the set of functions below: the whole-cents math, the parser and formatters, an invoice's paid and
   state, the totals every money screen reads, job-cost rollups, and the merge that keeps payments when two phones
   write one invoice. They live inside the page's big inline script, so this finds each one by NAME (TypeScript's
   parser, no regex) and returns its line span and source. Two checks use it:
   - money-checks/types.cjs: type-checks the ledger (with its JSDoc comments) together with the server money code;
   - money-checks/stryker.ledger.mjs: plants bugs only inside these spans (Stryker mutate ranges).
   A name that is missing (renamed or deleted) throws, so neither check can quietly shrink. */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const PAGE = path.join(__dirname, '..', 'app', 'plumb.html');

const LEDGER = [
  /* whole cents, parse and print (M-1) */
  'toC', 'fromC', 'r2', 'sumC', 'invTotalOf', 'invSetTotal', 'fmtMoney', 'fmtPlain', 'parseMoney', 'csvMoney',
  /* one invoice: what is paid, what is left, what state it is in */
  'payLive', 'invPaidAmt', 'invBalance', 'invState', 'invNeedsMerge', 'invMergeServer',
  /* the house's money: received, owed, billed (every money screen reads these) */
  'sitePaidTotal', 'voidInvPaid', '_siteExtraCharges', 'siteCharges', '_coBilled', '_orphanBilled', 'clientLedger', 'billingSummary', 'coLedger',
  /* job costs: contracts, payments toward them, what is left on a line */
  'budgetLeft', 'budgetOver', 'contractSigned', 'contractPaid', 'costLineRollup', 'costSummary', 'drawContractC',
];

/* every inline classic script of the page, with the line it starts on (1-based, in the page) */
function scriptsOf(html) {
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
  names = names || LEDGER;
  const html = fs.readFileSync(file || PAGE, 'utf8');
  const found = {};
  for (const s of scriptsOf(html)) {
    const sf = ts.createSourceFile('page.js', s.text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    for (const st of sf.statements) {
      if (!ts.isFunctionDeclaration(st) || !st.name || !names.includes(st.name.text)) continue;
      if (found[st.name.text]) throw new Error('ledger: ' + st.name.text + ' is declared twice in the page');
      const a = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line, b = sf.getLineAndCharacterOfPosition(st.getEnd()).line;
      const docs = (ts.getJSDocCommentsAndTags(st) || []).filter(d => d.kind === ts.SyntaxKind.JSDoc).map(d => d.getFullText(sf).trim());
      found[st.name.text] = { name: st.name.text, startLine: s.line + a, endLine: s.line + b, scriptLine: s.line, localStart: a + 1, localEnd: b + 1,
        text: (docs.length ? docs.join('\n') + '\n' : '') + st.getText(sf) };
    }
  }
  const missing = names.filter(n => !found[n]);
  if (missing.length) throw new Error('ledger: not found in ' + path.basename(file || PAGE) + ': ' + missing.join(', ') + ' (renamed? update money-checks/ledger.cjs)');
  return names.map(n => found[n]);
}

/* Stryker mutate entries: one range per function, "app/plumb.html:12-14".
   Stryker 10 reads a range in an .html file as lines of each <script> block, not of the page (its reports then print
   page lines). So a range is given in the block's own lines, and no other block may be long enough to hold the same
   lines, or a bug would be planted there too. */
function mutateRanges(file) {
  const html = fs.readFileSync(file || PAGE, 'utf8');
  const blocks = scriptsOf(html);
  return ledgerSpans(file).map(s => {
    const clash = blocks.filter(b => b.line !== s.scriptLine && b.text.split('\n').length >= s.localStart);
    if (clash.length) throw new Error('ledger: the script at page line ' + clash[0].line + ' is long enough to share the range of ' + s.name);
    return 'app/plumb.html:' + s.localStart + '-' + s.localEnd;
  });
}

module.exports = { LEDGER, PAGE, scriptsOf, ledgerSpans, mutateRanges };

if (require.main === module) {
  const r = mutateRanges();
  ledgerSpans().forEach((s, i) => console.log(s.name.padEnd(18) + ' app/plumb.html:' + s.startLine + '-' + s.endLine + '   (Stryker range ' + r[i].split(':')[1] + ')'));
}
