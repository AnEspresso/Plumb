#!/usr/bin/env node
/* The gate after the sharded sim (issue 250). Each shard writes a small file (scripts/simShard.js, SIM_LABELS) naming
 * which shard it was, which attempt of the run, how many shards there were, how many blocks it ran of how many the sim has, and every check
 * that passed or failed. This script reads the files of all the shards and fails unless the sim ran exactly once:
 *   - no attempt reports a shard twice. After that check only the newest attempt of each shard is read, so files from
 *     an earlier attempt never count. In CI a re-run also replaces the one sim-labels artifact (overwrite: true);
 *   - one file for each shard 1..N, none missing, all from the same N;
 *   - the shards ran every block of the sim between them, once (the blocks add up to the sim's block count);
 *   - the shared-page sections (the main part) ran in shard 1 and nowhere else;
 *   - no check failed, and every shard ran at least one check.
 * Pure Node, no packages. Run: node scripts/simShardGate.js <folder of label files> <number of shards>
 */
'use strict';
const fs = require('fs');
const path = require('path');

/* a file with no attempt number is attempt 1 */
const attemptOf = (f) => f.attempt || 1;

/* the files of the newest attempt of each shard */
function newest(all) {
  const top = new Map();
  for (const f of all) top.set(f.shard, Math.max(top.get(f.shard) || 0, attemptOf(f)));
  return all.filter((f) => attemptOf(f) === top.get(f.shard));
}

function check(all, total) {
  const p = [];
  if (!(total >= 1)) return ['the number of shards must be 1 or more'];
  const reported = new Set();
  for (const f of all) {
    const key = f.shard + ' ' + attemptOf(f);
    if (reported.has(key)) p.push('shard ' + f.shard + ' reported twice in attempt ' + attemptOf(f));
    reported.add(key);
  }
  const files = newest(all);
  if (files.length !== total) p.push('expected ' + total + ' shard files, found ' + files.length);
  const seen = new Set();
  let blocks = 0, mains = 0;
  const of = new Set();
  for (const f of files) {
    if (f.total !== total) p.push('shard ' + f.shard + ' says there were ' + f.total + ' shards, not ' + total);
    if (!(f.shard >= 1 && f.shard <= total)) p.push('a shard file says shard ' + f.shard + ', outside 1 to ' + total);
    seen.add(f.shard);
    blocks += f.blocks;
    of.add(f.of);
    if (f.main) { mains++; if (f.shard !== 1) p.push('shard ' + f.shard + ' ran the shared-page sections, only shard 1 may'); }
    if (!Array.isArray(f.passes) || !f.passes.length) p.push('shard ' + f.shard + ' ran no checks');
    if (Array.isArray(f.failures) && f.failures.length) p.push('shard ' + f.shard + ' has ' + f.failures.length + ' failed check(s), the first: ' + String(f.failures[0]).slice(0, 120));
  }
  for (let s = 1; s <= total; s++) if (!seen.has(s)) p.push('shard ' + s + ' is missing');
  if (mains !== 1) p.push('the shared-page sections ran ' + mains + ' times, not once');
  if (of.size !== 1) p.push('the shards disagree about how many blocks the sim has (' + [...of].join(', ') + ')');
  else if (blocks !== [...of][0]) p.push('the shards ran ' + blocks + ' blocks between them, the sim has ' + [...of][0]);
  return p;
}

function readDir(dir) {
  const out = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const full = path.join(d, e.name);
    if (e.isDirectory()) walk(full);
    else if (/\.json$/.test(e.name)) out.push(JSON.parse(fs.readFileSync(full, 'utf8')));
  });
  walk(dir);
  return out;
}

if (require.main === module) {
  const [dir, n] = process.argv.slice(2);
  if (!dir || !n) { console.error('usage: node scripts/simShardGate.js <folder> <shards>'); process.exit(2); }
  const files = readDir(dir);
  const problems = check(files, Number(n));
  if (problems.length) { problems.forEach((x) => console.log('x ' + x)); process.exit(1); }
  const checks = newest(files).reduce((a, f) => a + f.passes.length, 0);
  console.log('ok: ' + n + ' shards, ' + checks + ' checks passed, every block ran once, nothing failed');
}

module.exports = { check, newest, readDir };
