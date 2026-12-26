'use strict';
/* money-checks/ledger-replay.cjs <n>: one replay of the money flows (app/moneyflows.js) for money-checks/stryker.ledger.mjs,
   stopped at a limit measured on this machine. A planted bug that makes the app spin or hang counts as caught at the limit,
   so the limit must be one the correct app always beats: a fixed 45 s let a slow machine count a correct app as a caught
   bug, and the score could rise while the check got worse (#589).

   Stryker runs it in its sandbox:
   - first with no planted bug: the replay runs alone and is timed, and the limit is three times that. Then n correct
     replays run at once under that limit, as the workers will. Unless all of them pass, this run fails, Stryker stops and
     the job is red: a machine that slow gives no score.
   - then once per planted bug, under the saved limit.
   Tested by scripts/harness-tests/ledgerReplayLimit.test.js. */
const fs = require('fs');
const { spawn } = require('child_process');

const TIMES = 3;
const LIMIT_FILE = 'ledger-replay-limit.json';   // in the sandbox, which every worker shares and Stryker deletes
const sec = (ms) => (ms / 1000).toFixed(1) + ' s';

/* SIGKILL from outside, because a timer inside the replay cannot interrupt one long calculation */
const replay = (limitMs) => new Promise((done) => {
  const t0 = performance.now();
  let stopped = false, timer = null;
  const p = spawn(process.execPath, ['app/moneyflows.js'], { stdio: 'inherit' });
  if (limitMs) timer = setTimeout(() => { stopped = true; p.kill('SIGKILL'); }, limitMs);
  const end = (passed) => { clearTimeout(timer); done({ passed, stopped, ms: performance.now() - t0 }); };
  p.on('error', (e) => { console.error('ledger-replay: ' + e.message); end(false); });
  p.on('exit', (code) => end(code === 0));
});

async function firstRun(n) {
  fs.rmSync(LIMIT_FILE, { force: true });
  const first = await replay();
  if (!first.passed) return false;
  const limitMs = Math.round(TIMES * first.ms);
  const all = await Promise.all(Array.from({ length: n }, () => replay(limitMs)));
  const bad = all.filter((r) => !r.passed);
  if (bad.length) {
    console.error('ledger-replay: FAIL, ' + bad.length + ' of ' + n + ' correct replays run at once did not pass (' + bad.filter((r) => r.stopped).length + ' still running after '
      + sec(limitMs) + ', ' + TIMES + ' times the first replay\'s ' + sec(first.ms) + '). This machine would count a correct app as a caught bug, so there is no score.');
    return false;
  }
  fs.writeFileSync(LIMIT_FILE, JSON.stringify({ firstMs: first.ms, limitMs }));
  return true;
}

async function plantedBug() {
  let limit = null;
  try { limit = JSON.parse(fs.readFileSync(LIMIT_FILE, 'utf8')); } catch (e) { console.error('ledger-replay: ' + e.message); }
  /* any failure here would count as a caught bug, so a missing limit must count as not caught */
  if (!limit || !(limit.limitMs > 0)) { console.error('ledger-replay: no limit was measured, so this planted bug is not counted as caught'); return true; }
  const r = await replay(limit.limitMs);
  if (r.stopped) console.log('ledger-replay: still running after ' + sec(limit.limitMs) + ', ' + TIMES + ' times the first replay\'s ' + sec(limit.firstMs));
  return r.passed;
}

const n = Number(process.argv[2]);
if (!Number.isInteger(n) || n < 4) { console.error('usage: node money-checks/ledger-replay.cjs <replays at once, 4 or more>'); process.exit(2); }
(process.env.__STRYKER_ACTIVE_MUTANT__ === undefined ? firstRun(n) : plantedBug()).then((ok) => process.exit(ok ? 0 : 1));
