#!/usr/bin/env node
/* Tests for docs/goals.md, the one page Peter and the team use to judge SitePlumb before and during the pilot (issue #740).
 * Pure Node. Run: node scripts/harness-tests/goalsDoc.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Fails when:
 *  1. The page is missing or over 500 words (it must stay one page).
 *  2. It does not hold exactly the four goals: field speed, sync, money and proof, usage per merged item.
 *  3. A goal does not have exactly one Number, one Target, one Limit and one How measured line.
 *  4. A target or limit is not marked as a proposal for Peter.
 *  5. A product goal (the first three) does not mark its baseline "from the pilot", or the usage goal claims a pilot baseline.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.resolve(__dirname, '..', '..', 'docs', 'goals.md');
const MAX_WORDS = 500;
const GOALS = ['Field speed', 'Sync', 'Money and proof', 'Usage per merged item'];
const PRODUCT = GOALS.slice(0, 3);
const ONCE = ['Number', 'Target', 'Limit', 'How measured'];
const PROPOSED = '(proposed for Peter)';

const words = (text) => String(text).split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;

/* The `## ` sections, in order: [{ name, lines }]. A leading "1. " is not part of the name. */
function sections(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    const head = /^##\s+(?:\d+\.\s+)?(.*?)\s*$/.exec(line);
    if (head) out.push({ name: head[1], lines: [] });
    else if (out.length) out[out.length - 1].lines.push(line);
  }
  return out;
}

/* The lines of a section that start "- Label" (with or without the proposal mark) and give something after the colon. */
const labeled = (lines, label) => lines.filter((l) => new RegExp('^- ' + label + '( \\([^)]*\\))?:\\s*\\S').test(l));

function problems(text) {
  const out = [];
  const n = words(text);
  if (n > MAX_WORDS) out.push(`the page is ${n} words, over ${MAX_WORDS}`);
  if (/^###/m.test(text)) out.push('the page has a sub-heading, which could hide a fifth goal');
  const secs = sections(text);
  const names = secs.map((s) => s.name);
  if (names.join('|') !== GOALS.join('|')) out.push(`the goals must be exactly: ${GOALS.join(', ')} (found: ${names.join(', ') || 'none'})`);
  for (const s of secs) {
    for (const label of ONCE) {
      const found = labeled(s.lines, label);
      if (found.length !== 1) out.push(`${s.name}: needs one "${label}" line, has ${found.length}`);
      else if ((label === 'Target' || label === 'Limit') && !found[0].includes(PROPOSED)) out.push(`${s.name}: the ${label} must be marked ${PROPOSED}`);
    }
    const fromPilot = labeled(s.lines, 'Baseline').some((l) => /:\s*from the pilot\b/.test(l));
    if (PRODUCT.includes(s.name) && !fromPilot) out.push(`${s.name}: the baseline must be "from the pilot"`);
    if (!PRODUCT.includes(s.name) && /from the pilot/i.test(s.lines.join('\n'))) out.push(`${s.name}: only the three product baselines come from the pilot`);
  }
  return out;
}

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ---- the detectors, on made-up pages ---- */
const goal = (name, i) => [`## ${i + 1}. ${name}`, '- Number: a count.', '- Target (proposed for Peter): 1.', '- Limit (proposed for Peter): 2.', '- How measured: by hand.',
  PRODUCT.includes(name) ? '- Baseline: from the pilot.' : '- Baseline: the first week.'].join('\n');
const good = '# Goals\n\n' + GOALS.map(goal).join('\n\n') + '\n';
const caught = (page, word) => problems(page).some((p) => p.includes(word));
t('a good page passes', problems(good).length === 0, problems(good).join(' | '));
t('a page over one page is caught', caught(good + 'word '.repeat(MAX_WORDS), 'words'));
t('a fifth goal is caught', caught(good + '\n' + goal('Growth', 4), 'exactly'));
t('a missing goal is caught', caught('# Goals\n\n' + GOALS.slice(1).map(goal).join('\n\n'), 'exactly'));
t('a sub-heading is caught', caught(good + '\n### More\n', 'sub-heading'));
t('a second target is caught', caught(good.replace('- Target (proposed for Peter): 1.', '- Target (proposed for Peter): 1.\n- Target (proposed for Peter): 3.'), '"Target"'));
t('a missing limit is caught', caught(good.replace('- Limit (proposed for Peter): 2.\n', ''), '"Limit"'));
t('a target that is not a proposal is caught', caught(good.replace('- Target (proposed for Peter):', '- Target:'), 'must be marked'));
t('invented pilot data in a product baseline is caught', caught(good.replace('- Baseline: from the pilot.', '- Baseline: 14 seconds.'), 'from the pilot'));
t('a pilot baseline on the usage goal is caught', caught(good.replace('- Baseline: the first week.', '- Baseline: from the pilot.'), 'only the three'));

/* ---- the real page ---- */
let page = null;
try { page = fs.readFileSync(FILE, 'utf8'); } catch (e) { page = null; }
t('docs/goals.md exists', page !== null, 'write the page at docs/goals.md');
if (page !== null) {
  const bad = problems(page);
  t(`docs/goals.md is one page with the four goals (${words(page)} words)`, bad.length === 0, bad.join('\n       '));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
