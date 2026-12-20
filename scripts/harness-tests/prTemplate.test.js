#!/usr/bin/env node
/* Tests that .github/pull_request_template.md keeps its Brief line.
 * Pure Node. Run: node scripts/harness-tests/prTemplate.test.js
 *
 * Why: CLAUDE.md requires a brief from Peter for money, billing, rules, auth, sync and offline changes
 * (Gate #11 in docs/audits/duet-north-star-audit-2026-12-19.md, follow-up 10). The template line makes the
 * answer visible at a glance on every risky PR, so it must not be dropped by a later edit.
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const tpl = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'pull_request_template.md'), 'utf8');

t('the template has the Brief line', /^Brief: <where Peter asked for or approved this>\s*$/m.test(tpl));
t('the template has a Brief heading', /^## Brief\s*$/m.test(tpl));
t('the Brief line names every risky area', ['money', 'billing', 'Firestore', 'rules', 'auth', 'sync', 'offline'].every(w => tpl.toLowerCase().includes(w.toLowerCase())));
t('the Brief section comes before the Lauren Tan question', tpl.indexOf('## Brief') >= 0 && tpl.indexOf('## Brief') < tpl.indexOf('## Is this how Lauren Tan would fix it?'));
t('the existing sections are kept', /^## What changed/m.test(tpl) && /^## Before and after proof/m.test(tpl) && /^## Is this how Lauren Tan would fix it\?/m.test(tpl));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
