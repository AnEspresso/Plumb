#!/usr/bin/env node
/* Every job in every workflow under .github/workflows/ has timeout-minutes, so a stuck job becomes a failure
 * (and a failure becomes a phone alert) instead of running for GitHub's 6 hour default.
 * A job that only calls a reusable workflow (uses:) has no steps of its own and takes the limits of the jobs it calls.
 * The limit must also be sane: a whole number from 1 to 120 (the Claude job is the longest at 90; mutation runs 90).
 * Run: node scripts/harness-tests/workflowTimeouts.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

/* The jobs of a workflow file: [{ key, uses, timeout }]. Reads the two-space job keys under the top-level jobs: and the
 * four-space timeout-minutes / uses lines under each. Comments and blank lines are skipped. */
function jobsOf(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (at < 0) return [];
  const jobs = [];
  let cur = null;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l) && !l.startsWith('#')) break;
    const k = l.match(/^  ([A-Za-z0-9_-]+):\s*(#.*)?$/);
    if (k) { cur = { key: k[1], uses: false, timeout: '' }; jobs.push(cur); continue; }
    if (!cur) continue;
    const tm = l.match(/^    timeout-minutes:\s*(\S+)\s*(#.*)?$/);
    if (tm) cur.timeout = tm[1];
    if (/^    uses:\s*\S/.test(l)) cur.uses = true;
  }
  return jobs;
}
const bad = (src) => jobsOf(src).filter((j) => !j.uses && !(/^\d+$/.test(j.timeout) && Number(j.timeout) >= 1 && Number(j.timeout) <= 120)).map((j) => j.key);

const dir = path.join(__dirname, '..', '..', '.github', 'workflows');
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
t('workflows found', files.length > 20);
let jobCount = 0;
files.forEach((f) => {
  const jobs = jobsOf(fs.readFileSync(path.join(dir, f), 'utf8'));
  jobCount += jobs.length;
  const missing = bad(fs.readFileSync(path.join(dir, f), 'utf8'));
  t(`${f}: ${jobs.length} job(s), every one has a timeout-minutes of 1 to 120`, jobs.length > 0 && missing.length === 0);
  missing.forEach((j) => console.log('       - job without a good timeout-minutes: ' + j));
});
t('the parser saw a job in every workflow (so an empty parse cannot pass)', jobCount >= files.length);

const SAMPLE = 'name: x\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n  c:\n    uses: ./.github/workflows/a.yml\n';
t('self-test: a job with no timeout is caught', bad(SAMPLE).join() === 'b');
t('self-test: a job that only calls a reusable workflow needs none', !bad(SAMPLE).includes('c'));
t('self-test: a zero, a word or a huge timeout is caught', bad(SAMPLE.replace('timeout-minutes: 5', 'timeout-minutes: 0')).includes('a')
  && bad(SAMPLE.replace('timeout-minutes: 5', 'timeout-minutes: ${{ x }}')).includes('a') && bad(SAMPLE.replace('timeout-minutes: 5', 'timeout-minutes: 360')).includes('a'));

console.log(fails ? `\nworkflowTimeouts: FAIL (${fails})` : '\nworkflowTimeouts: PASS');
process.exit(fails ? 1 : 0);
