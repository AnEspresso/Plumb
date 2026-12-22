#!/usr/bin/env node
/* Tests for scripts/claudeIssuePlan.js: turns a labeled issue into the model, effort and brief
 * that claude-issue.yml hands to claude-run.yml. Run: node scripts/harness-tests/claudeIssuePlan.test.js */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');
const { plan } = require('../claudeIssuePlan');
const { MODELS, EFFORTS } = require('../lib/longRunLedger');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };
const issue = (labels, extra) => Object.assign({ number: 42, title: 'Fix the date picker', body: 'It jumps a day.\n\nSee the house page.', labels }, extra || {});

t('no size label: sonnet / high', (() => { const p = plan(issue(['claude'])); return p.model === 'sonnet' && p.effort === 'high'; })());
t('hard: opus / high', (() => { const p = plan(issue(['claude', 'hard'])); return p.model === 'opus' && p.effort === 'high'; })());
t('small: sonnet / medium', (() => { const p = plan(issue(['claude', 'small'])); return p.model === 'sonnet' && p.effort === 'medium'; })());
t('hard beats small when both are on', (() => { const p = plan(issue(['claude', 'small', 'hard'])); return p.model === 'opus' && p.effort === 'high'; })());
t('labels may be GitHub label objects', plan(issue([{ name: 'claude' }, { name: 'hard' }])).model === 'opus');
t('labels match without caring about case', plan(issue(['Claude', 'HARD'])).model === 'opus');
t('an unrelated label changes nothing', (() => { const p = plan(issue(['claude', 'bug'])); return p.model === 'sonnet' && p.effort === 'high'; })());
t('model and effort are never anything but the allowed values', ['hard', 'small', 'x'].every((l) => { const p = plan(issue(['claude', l])); return /^(sonnet|opus)$/.test(p.model) && /^(medium|high)$/.test(p.effort); }));

const p = plan(issue(['claude']));
t('the brief carries the issue title and body', p.prompt.includes('Fix the date picker') && p.prompt.includes('It jumps a day.'));
t('the brief points at the standing rules', /HANDOFF\.md/.test(p.prompt) && /TOOLS\.md/.test(p.prompt));
t('the brief asks for Closes #n in the pull request body', p.prompt.includes('Closes #42'));
t('the first line is a short slug source (the title)', p.prompt.split('\n')[0].includes('Fix the date picker'));
t('a missing body still makes a brief', plan(issue(['claude'], { body: null })).prompt.includes('Fix the date picker'));
t('a huge body is cut, not passed whole', plan(issue(['claude'], { body: 'x'.repeat(100000) })).prompt.length < 30000);
t('text that looks like an expression or shell is passed as plain text', plan(issue(['claude'], { title: '${{ secrets.X }} $(rm -rf /)', body: '`id`' })).prompt.includes('$(rm -rf /)'));
t('a bad issue number is refused', (() => { try { plan(issue(['claude'], { number: 'x; rm' })); return false; } catch (e) { return true; } })());

/* body lines: Model, Effort, Tier */
const got = (body, labels) => { const x = plan(issue(labels || ['claude'], { body })); return `${x.model} / ${x.effort}`; };
const is = (label, want, body, labels) => t(label, got(body, labels) === want, `got ${got(body, labels)}, want ${want}`);
MODELS.forEach((m) => is(`Model: ${m} is taken`, `${m} / high`, `Goal\nModel: ${m}\nmore`));
EFFORTS.forEach((e) => is(`Effort: ${e} is taken`, `sonnet / ${e}`, `Effort: ${e}`));
is('the lines are read case-blind and with CRLF endings', 'claude-sonnet-5-6 / low', 'MODEL: Claude-Sonnet-5-6\r\neffort: LOW\r\n');
is('arm: claude-sonnet-5-6 at medium', 'claude-sonnet-5-6 / medium', 'Model: claude-sonnet-5-6\nEffort: medium');
is('arm: claude-sonnet-5-5 at high', 'claude-sonnet-5-5 / high', 'Model: claude-sonnet-5-5\nEffort: high');
is('Tier: hard', 'claude-opus-5-6 / high', 'Tier: hard');
is('Tier: normal', 'sonnet / high', 'Tier: normal');
is('Tier: small', 'sonnet / medium', 'Tier: small');
is('the hard label beats Tier: small', 'opus / high', 'Tier: small', ['hard']);
is('the small label beats Tier: hard', 'sonnet / medium', 'Tier: hard', ['small']);
is('Model and Effort lines beat the hard label', 'claude-sonnet-5-6 / low', 'Model: claude-sonnet-5-6\nEffort: low', ['hard']);
is('a Model line alone keeps the label effort', 'claude-opus-5-5 / medium', 'Model: claude-opus-5-5', ['small']);
is('an Effort line alone keeps the label model', 'opus / low', 'Effort: low', ['hard']);
is('Model and Effort lines beat Tier', 'claude-sonnet-5-5 / medium', 'Tier: hard\nModel: claude-sonnet-5-5\nEffort: medium');
is('with a Model line, Tier is not read at all', 'claude-sonnet-5-5 / high', 'Tier: small\nModel: claude-sonnet-5-5');
is('invalid values fall back to the default', 'sonnet / high', 'Model: gpt-9\nEffort: max\nTier: huge');
is('invalid Model and Effort leave Tier in charge', 'claude-opus-5-6 / high', 'Model: claude-opus-9\nEffort: xhigh\nTier: hard');
is('invalid values leave the label in charge', 'opus / high', 'Model: haiku\nEffort: none', ['hard']);
is('extra words on the line are not a value', 'sonnet / high', 'Model: opus please\nEffort: low or medium');
is('a line must start the line', 'sonnet / high', 'Use Model: opus\n- Effort: low\n  Tier: hard');
is('a value on the next line does not count', 'sonnet / high', 'Model:\nopus');
is('a line inside an HTML comment does not count', 'sonnet / high', '<!--\nModel: opus\nTier: small\n-->');
is('a line past the prompt cut still counts', 'opus / high', 'x'.repeat(30000) + '\nModel: opus');
const runYml = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'claude-run.yml'), 'utf8');
t('MODELS and EFFORTS are exactly what claude-run.yml accepts', runYml.includes(`case "$MODEL" in ${MODELS.join('|')}) ;;`) && runYml.includes(`case "$EFFORT" in ${EFFORTS.join('|')}) ;;`));

/* the command line: env in, GITHUB_OUTPUT lines out */
const cli = path.join(__dirname, '..', 'claudeIssuePlan.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-'));
const out = path.join(dir, 'out');
fs.writeFileSync(out, '');
const r = spawnSync('node', [cli], {
  encoding: 'utf8',
  env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ISSUE_NUMBER: '7', ISSUE_TITLE: 'T', ISSUE_BODY: 'line one\nline two', ISSUE_LABELS: JSON.stringify([{ name: 'claude' }, { name: 'small' }]) },
});
const o = fs.readFileSync(out, 'utf8');
t('cli: writes model, effort, issue and a multi-line prompt to GITHUB_OUTPUT', r.status === 0 && /^model=sonnet$/m.test(o) && /^effort=medium$/m.test(o) && /^issue=7$/m.test(o) && /^prompt<<[A-Za-z0-9_]+\n[\s\S]*line two[\s\S]*\n[A-Za-z0-9_]+\n$/m.test(o), r.stderr + o);
const delim = (o.match(/^prompt<<([A-Za-z0-9_]+)$/m) || [])[1];
t('cli: the output delimiter is not in the issue text', !!delim && !'line one\nline two'.includes(delim));
const bad = spawnSync('node', [cli], { encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ISSUE_NUMBER: 'abc', ISSUE_TITLE: 'T', ISSUE_BODY: '', ISSUE_LABELS: '[]' } });
t('cli: a bad issue number fails the step', bad.status !== 0);
fs.rmSync(dir, { recursive: true, force: true });

console.log(fails ? `\nclaudeIssuePlan: FAIL (${fails})` : '\nclaudeIssuePlan: PASS');
process.exit(fails ? 1 : 0);
