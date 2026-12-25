#!/usr/bin/env node
/* The gate after the engine lanes (.github/workflows/qa.yml, job `engines`). Each lane job runs part of app/qa-smoke.js
 * and writes a small file (QA_COUNTS): every lane key the script knows, how many checks each key it ran had, and what
 * failed. This script reads the files of all the jobs and fails unless the smoke ran whole:
 *   - every key ran in exactly one job (no lane left out of the matrix, none run twice);
 *   - every key ran at least one check, and no check failed;
 *   - the checks add up to at least the floor the workflow names, so a lane cannot quietly shrink.
 * Pure Node, no packages. Run: node scripts/engineGate.js <folder of count files> <floor>
 */
'use strict';
const { readDir } = require('./simShardGate.js');

function check(files, floor) {
  const p = [];
  if (!(floor >= 1)) return ['the floor of checks must be 1 or more'];
  if (!files.length) return ['no lane wrote its check counts'];
  const keys = files[0].keys || [];
  if (!keys.length) p.push('the first file names no lane');
  if (files.some((f) => String(f.keys) !== String(keys))) p.push('the jobs disagree about which lanes the smoke has');
  const ran = {};
  let total = 0;
  for (const f of files) {
    for (const [k, n] of Object.entries(f.counts || {})) {
      ran[k] = (ran[k] || 0) + 1;
      total += n;
      if (!(n >= 1)) p.push('lane ' + k + ' ran no checks');
    }
    if (!Array.isArray(f.failures)) p.push('a file has no list of failures');
    else if (f.failures.length) p.push(f.failures.length + ' failed check(s), the first: ' + String(f.failures[0]).slice(0, 120));
  }
  for (const k of keys) if (!ran[k]) p.push('lane ' + k + ' did not run');
  for (const k of Object.keys(ran)) if (ran[k] > 1) p.push('lane ' + k + ' ran in ' + ran[k] + ' jobs');
  if (total < floor) p.push('the lanes ran ' + total + ' checks between them, fewer than ' + floor);
  return p;
}

if (require.main === module) {
  const [dir, floor] = process.argv.slice(2);
  if (!dir || !floor) { console.error('usage: node scripts/engineGate.js <folder> <floor>'); process.exit(2); }
  const files = readDir(dir);
  const problems = check(files, Number(floor));
  if (problems.length) { problems.forEach((x) => console.log('x ' + x)); process.exit(1); }
  const counts = Object.assign({}, ...files.map((f) => f.counts));
  console.log('ok: ' + Object.entries(counts).map(([k, n]) => k + ' ' + n).join(', ') + ' = ' + Object.values(counts).reduce((a, b) => a + b, 0) + ' checks, nothing failed');
}

module.exports = { check };
