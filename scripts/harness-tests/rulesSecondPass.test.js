#!/usr/bin/env node
/* The second (staging) rules pass of .github/workflows/rules.yml is skipped only while it would repeat the first (issue 588).
 *
 * rulescheck.js uses the profile only to pick the files, so when firestore-next.rules is byte for byte firestore.rules AND
 * storage-next.rules is storage.rules, `npm run rules:next` tests the same files twice. When either pair differs, or a
 * file of a pair is missing, it must run. This test takes the step's own shell out of rules.yml and runs it in a folder of
 * small files, with a stand-in npm that only notes what it was asked to run.
 * Node built-ins only. Run: node scripts/harness-tests/rulesSecondPass.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const yml = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'rules.yml'), 'utf8').replace(/\r\n/g, '\n');
/* each step of the rules job, as its text */
const steps = yml.split(/\n(?=      - )/);
const step = (re) => steps.filter((s) => re.test(s));
const second = step(/npm run rules:next\b/);
t('rules.yml has one step that runs the staging pass', second.length === 1, 'found ' + second.length);
const first = step(/^\s*run: npm run rules$/m);
t('rules.yml still runs the production pass in its own step, every time', first.length === 1 && !/^\s*(if|continue-on-error):/m.test(first[0]));
t('the staging step has no if: and no continue-on-error, the files alone decide', second.length === 1 && !/^\s*(if|continue-on-error):/m.test(second[0]));

/* the shell of a step: what follows run:, on the same line or as an indented block under run: | */
function shellOf(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /^\s*run:/.test(l));
  if (i < 0) return '';
  const inline = lines[i].replace(/^\s*run:\s*/, '');
  if (inline !== '|') return inline;
  const ind = lines[i].indexOf('run:');
  const body = [];
  for (let j = i + 1; j < lines.length && (!lines[j].trim() || lines[j].search(/\S/) > ind); j++) body.push(lines[j]);
  return body.join('\n');
}
const script = shellOf(second[0] || '');

const SAME = { 'firestore.rules': 'a', 'firestore-next.rules': 'a', 'storage.rules': 'b', 'storage-next.rules': 'b' };
function play(files, npmExit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-pass-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\necho "$*" >> "$NPM_LOG"\nexit ' + (npmExit || 0) + '\n', { mode: 0o755 });
  Object.keys(files).forEach((f) => { if (files[f] !== null) fs.writeFileSync(path.join(dir, f), files[f]); });
  const log = path.join(dir, 'npm.log');
  /* GitHub runs a step's shell with bash -e */
  const r = spawnSync('bash', ['-e', '-c', script], { cwd: dir, encoding: 'utf8', env: Object.assign({}, process.env, { PATH: bin + path.delimiter + process.env.PATH, NPM_LOG: log }) });
  const ran = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim() : '';
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr, ran };
}

const same = play(SAME);
t('both pairs identical: the second pass is skipped and says why', same.code === 0 && same.ran === '' && same.out.includes('identical, proved by the production pass'), JSON.stringify(same));
for (const [label, change] of [
  ['firestore-next.rules differs', { 'firestore-next.rules': 'staged' }],
  ['storage-next.rules differs', { 'storage-next.rules': 'staged' }],
  ['both pairs differ', { 'firestore-next.rules': 'staged', 'storage-next.rules': 'staged' }],
  ['firestore-next.rules is missing', { 'firestore-next.rules': null }],
  ['storage-next.rules is missing', { 'storage-next.rules': null }],
]) {
  const r = play(Object.assign({}, SAME, change));
  t(label + ': the second pass runs', r.code === 0 && r.ran === 'run rules:next' && !r.out.includes('proved by the production pass'), JSON.stringify(r));
}
const bad = play(Object.assign({}, SAME, { 'storage-next.rules': 'staged' }), 1);
t('a second pass that fails still fails the step', bad.ran === 'run rules:next' && bad.code !== 0, JSON.stringify(bad));

console.log(fails ? '\nrulesSecondPass tests: FAIL (' + fails + ')' : '\nrulesSecondPass tests: PASS');
process.exit(fails ? 1 : 0);
