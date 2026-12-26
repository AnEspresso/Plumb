#!/usr/bin/env node
/* `npm run sim`: the whole sim on this computer, with its 7 parts side by side instead of one after another.
 *
 * It is the one sim step of CI (.github/workflows/qa.yml, job sim): scripts/simShard.js for each part, then
 * scripts/simShardGate.js over the parts' own check lists. So it passes only when every part exits 0, every block of the
 * sim ran once and no check failed. About 3 minutes on 4 cores, where one process takes over 10. Most of a part is
 * spent waiting on timers, so seven parts fit on one machine.
 *
 * SIM_KEEP=folder keeps the parts' check lists in that folder (CI uploads them, and the ritual job runs the gate over
 * them again, so a job that quietly ran fewer parts still fails). Without it they are deleted when the run ends.
 *
 * Each part's output is printed whole when that part ends, so the lines of two parts never mix.
 * One part alone:       node scripts/simShard.js 2/7
 * The whole sim, one process (to compare check labels):   node app/sim.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const gate = require('./simShardGate.js');
const { DEFAULT_PARTS } = require('./simShard.js');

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
   o.keep is a folder to leave the parts' check lists in. Resolves with the exit code: 0 only when every part and the gate passed. */
async function run(o) {
  const total = o.total;
  const log = o.log || console.log;
  // fresh each time, so no old list can pass for a new one
  const dir = o.keep || fs.mkdtempSync(path.join(os.tmpdir(), 'sim-parts-'));
  if (o.keep) {
    fs.mkdirSync(dir, { recursive: true });
    fs.readdirSync(dir).filter((f) => /^sim-shard-\d+\.json$/.test(f)).forEach((f) => fs.rmSync(path.join(dir, f)));
  }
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
    if (!o.keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length > 2) { console.error('npm run sim takes no arguments. One part alone: node scripts/simShard.js 2/7'); process.exit(2); }
  run({ total: DEFAULT_PARTS, keep: process.env.SIM_KEEP || '', command: (i, n) => [SHARD, i + '/' + n] }).then((code) => process.exit(code), (e) => { console.error(e.stack || e.message); process.exit(1); });
}

module.exports = { run };
