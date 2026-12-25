#!/usr/bin/env node
/* `npm run sim`: the whole sim on this computer, with its 4 parts side by side instead of one after another.
 *
 * It runs the same two things CI runs (.github/workflows/qa.yml): scripts/simShard.js for each part, then
 * scripts/simShardGate.js over the parts' own check lists. So it passes only when every part exits 0, every block of the
 * sim ran once and no check failed. About 3 minutes on 4 cores, where one process takes over 10.
 *
 * Each part's output is printed whole when that part ends, so the lines of two parts never mix.
 * One part alone:       node scripts/simShard.js 2/4
 * The whole sim, one process (to compare check labels):   node app/sim.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const gate = require('./simShardGate.js');
const { PLAN } = require('./simShard.js');

const SHARD = path.join(__dirname, 'simShard.js');

/* one part: resolves with its exit code and everything it printed. It never rejects: a part that cannot start is a failed part. */
function runPart(args, env) {
  return new Promise((done) => {
    let out = '';
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => done({ code: 1, out: out + 'could not start: ' + e.message + '\n' }));
    child.on('close', (code) => done({ code: code === null ? 1 : code, out }));
  });
}

/* Runs every part at once. o.command(i, total) is the node arguments for part i (the test stands in small scripts).
   Resolves with the exit code: 0 only when every part and the gate passed. */
async function run(o) {
  const total = o.total;
  const log = o.log || console.log;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-parts-'));   // fresh each time, so no old list can pass for a new one
  try {
    const parts = [];
    for (let i = 1; i <= total; i++) {
      const env = Object.assign({}, process.env, { SIM_LABELS: path.join(dir, 'sim-shard-' + i + '.json') });
      parts.push(runPart(o.command(i, total), env).then((r) => { log('\n== part ' + i + ' of ' + total + '\n' + r.out.trimEnd()); return r.code; }));
    }
    const codes = await Promise.all(parts);
    const problems = gate.check(gate.readDir(dir), total);
    codes.forEach((c, k) => { if (c !== 0) problems.push('part ' + (k + 1) + ' ended with exit code ' + c); });
    log('');
    if (problems.length) { problems.forEach((p) => log('x ' + p)); return 1; }
    const checks = gate.readDir(dir).reduce((n, f) => n + f.passes.length, 0);
    log('ok: ' + total + ' parts, ' + checks + ' checks passed, every block ran once, nothing failed');
    return 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length > 2) { console.error('npm run sim takes no arguments. One part alone: node scripts/simShard.js 2/4'); process.exit(2); }
  run({ total: Number(Object.keys(PLAN)[0]), command: (i, n) => [SHARD, i + '/' + n] }).then((code) => process.exit(code), (e) => { console.error(e.stack || e.message); process.exit(1); });
}

module.exports = { run };
