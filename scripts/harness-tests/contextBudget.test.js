#!/usr/bin/env node
/* A size cap on the two notes every Claude run reads before it starts work.
 *
 * Why (usage audit, 12/20/2026, docs/audits/usage-efficiency-audit-2026-12-20.md): CLAUDE.md loads into every Claude
 * session (GitHub runs and Claude Duet alike), and the run prompt in claude-run.yml tells every run to read HANDOFF.md
 * too. Every byte in them is paid on every run, including the rebuild and fix runs. Both were cut down once already
 * (HANDOFF.md dropped its build log). This check keeps them from growing back: a new lesson goes in as an automatic
 * check (then its HANDOFF.md line is deleted), and long reference material goes in TOOLS.md or a doc a run opens only
 * when its task needs it.
 *
 * It fails when either file is over its cap, and when CLAUDE.md stops naming the commands a run needs to avoid a
 * retry (bump, rebump, releasecheck). Raising a cap is a decision for Peter, in its own small pull request.
 * Run: node scripts/harness-tests/contextBudget.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CAPS = { 'CLAUDE.md': 4600, 'HANDOFF.md': 6500 };

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* over({name: text}, caps) -> [names over their cap]. Pure, so the failing case is tested too. */
function over(texts, caps) {
  return Object.keys(caps).filter((n) => Buffer.byteLength(String(texts[n] == null ? '' : texts[n]), 'utf8') > caps[n]);
}

const read = (n) => fs.readFileSync(path.join(ROOT, n), 'utf8');
const texts = {}; Object.keys(CAPS).forEach((n) => { texts[n] = read(n); });

Object.keys(CAPS).forEach((n) => {
  const size = Buffer.byteLength(texts[n], 'utf8');
  t(`${n} is within its cap (${size} of ${CAPS[n]} bytes)`, size <= CAPS[n], `${n} is ${size} bytes. Turn a lesson into a check and delete its line, or move reference text to TOOLS.md.`);
});
t('the cap check catches a file that grew past its cap', JSON.stringify(over({ 'CLAUDE.md': 'x'.repeat(4601), 'HANDOFF.md': '' }, CAPS)) === '["CLAUDE.md"]');
t('the cap check passes files at their cap', over({ 'CLAUDE.md': 'x'.repeat(4600), 'HANDOFF.md': 'y'.repeat(6500) }, CAPS).length === 0);
['npm run bump', 'npm run rebump', 'npm run releasecheck'].forEach((c) => t(`CLAUDE.md names ${c}`, texts['CLAUDE.md'].includes('`' + c)));

console.log(fails ? `\n${fails} FAILED` : '\ncontextBudget: PASS');
process.exit(fails ? 1 : 0);
