#!/usr/bin/env node
/* The nightly ledger mutation run (money-checks/stryker.ledger.mjs) must not count a slow machine as a caught bug (#589).
 *
 * Why: a replay still running after a fixed 45 s counted as a caught planted bug. On a 2-core machine a correct app, replayed
 * beside three others, takes 44 to 53 s, so the money score could rise while the check got worse, and the night stayed green.
 * This runs the config's own command the way Stryker does (once alone with no planted bug, then four at a time), against a
 * stand-in for app/moneyflows.js that plays a machine of a chosen speed, 50 times faster than life. Nothing in it is money code.
 *
 * Pure Node: the config is loaded from a copy whose ledger.cjs is a stand-in, because the real one needs typescript.
 * Run: node scripts/harness-tests/ledgerReplayLimit.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const SPEED = 50;   // 1 s of a real replay is 20 ms here
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* The stand-in replay. It sees whether others are running, and then takes as long as this machine would. Planted bugs:
 * "spin" is one long calculation no timer can interrupt, "wrong" fails at once, anything else is not noticed. A
 * fixed limit in MONEY_DEADLINE_MS is honoured, as the real replay did before #589, so putting one back fails here. */
const STAND_IN = `
const fs = require('fs'), path = require('path');
const sec = (s) => s * 1000 / ${SPEED}, bug = process.env.__STRYKER_ACTIVE_MUTANT__;
if (bug === 'spin') for (;;);
if (bug === 'wrong') process.exit(1);
const dir = path.join(__dirname, 'running'), me = path.join(dir, String(process.pid));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(me, '');
const end = (code) => { fs.rmSync(me, { force: true }); process.exit(code); };
if (process.env.MONEY_DEADLINE_MS) setTimeout(() => end(1), sec(Number(process.env.MONEY_DEADLINE_MS) / 1000));
setTimeout(() => {
  const beside = fs.readdirSync(dir).length > 1;
  setTimeout(() => end(beside ? Number(process.env.BESIDE_EXIT || 0) : Number(process.env.ALONE_EXIT || 0)), sec(Number(beside ? process.env.BESIDE_S : process.env.ALONE_S)) - 150);
}, 150);
`;

const dirs = [];
/* a fresh sandbox: the real money-checks folder, a stand-in for the replay and for the ledger's line numbers */
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-replay-'));
  dirs.push(dir);
  fs.cpSync(path.join(ROOT, 'money-checks'), path.join(dir, 'money-checks'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'money-checks', 'ledger.cjs'), 'module.exports = { mutateRanges: () => [], pickedNames: () => [] };');
  fs.mkdirSync(path.join(dir, 'app'));
  fs.writeFileSync(path.join(dir, 'app', 'moneyflows.js'), STAND_IN);
  return dir;
}
const configIn = async (dir, tag) => (await import(pathToFileURL(path.join(dir, 'money-checks', 'stryker.ledger.mjs')).href + '?' + (tag || ''))).default;

/* one run of the config's command, as Stryker's command runner starts it: bug undefined is the first run */
const command = (cfg, dir, machine, bug) => new Promise((done) => {
  const env = Object.assign({}, process.env, machine);
  delete env.__STRYKER_ACTIVE_MUTANT__;
  delete env.MONEY_DEADLINE_MS;
  if (bug !== undefined) env.__STRYKER_ACTIVE_MUTANT__ = bug;
  const p = spawn(cfg.commandRunner.command, { cwd: dir, env, shell: true, detached: true });
  let out = '';
  p.stdout.on('data', (b) => { out += b; });
  p.stderr.on('data', (b) => { out += b; });
  /* only so a broken limit ends this test: far past any limit below */
  const stop = setTimeout(() => { out += ' [the test gave up waiting]'; process.kill(-p.pid, 'SIGKILL'); }, 15000);
  p.on('close', (code) => { clearTimeout(stop); done({ passed: code === 0, out: out.trim() }); });
});
const four = (cfg, dir, machine, bug) => Promise.all([1, 2, 3, 4].map(() => command(cfg, dir, machine, bug)));
const outs = (rs) => rs.map((r) => (r.passed ? 'passed' : 'counted as caught') + ' ' + r.out).join(' | ');
/* "... after 84.0 s, 3 times the first replay's 28.0 s": [limit, first] */
const said = (r) => (/after ([\d.]+) s, 3 times the first replay's ([\d.]+) s/.exec(r.out) || []).slice(1).map(Number);

(async () => {
  /* the machine of the 12/25 measurement: 4 replays on 2 cores */
  const TWO_CORES = { ALONE_S: '28', BESIDE_S: '53' };
  let dir = sandbox(), cfg = await configIn(dir);
  const first = await command(cfg, dir, TWO_CORES);
  t('2-core machine: the first run passes on the correct app', first.passed, first.out);
  const good = await four(cfg, dir, TWO_CORES, 'not noticed');
  t('2-core machine: a correct replay beside three others passes, so it is never counted as a caught bug', good.every((r) => r.passed), outs(good));
  const wrong = await command(cfg, dir, TWO_CORES, 'wrong');
  t('a planted bug the replay notices is still caught', !wrong.passed, wrong.out);
  const spin = await command(cfg, dir, TWO_CORES, 'spin'), slowSaid = said(spin);
  t('a planted bug that hangs in one long calculation is caught at three times the first replay', !spin.passed && slowSaid.length === 2 && Math.abs(slowSaid[0] - 3 * slowSaid[1]) < 0.2 && slowSaid[1] >= 28 / SPEED - 0.05, spin.out);

  /* the limit follows the machine: half the first replay, a much shorter limit */
  const FAST = { ALONE_S: '14', BESIDE_S: '20' };
  dir = sandbox(); cfg = await configIn(dir);
  const fastFirst = await command(cfg, dir, FAST);
  const fastSaid = said(await command(cfg, dir, FAST, 'spin'));
  t('a faster machine gets a shorter limit (no fixed number of seconds)', fastFirst.passed && fastSaid.length === 2 && fastSaid[0] < slowSaid[0], fastSaid.join() + ' against ' + slowSaid.join());

  /* the job must fail, not score, on a machine that cannot replay the correct app four at a time */
  const refused = async (machine) => { const d = sandbox(); return command(await configIn(d), d, machine); };
  const crowded = await refused({ ALONE_S: '14', BESIDE_S: '120' });
  t('the first run fails (so the job fails) when a correct replay beside three others passes the limit', !crowded.passed && /4 of 4 correct replays/.test(crowded.out), crowded.out);
  const flaky = await refused({ ALONE_S: '14', BESIDE_S: '20', BESIDE_EXIT: '1' });
  t('the first run fails when a correct replay beside three others fails a check', !flaky.passed && /4 of 4 correct replays/.test(flaky.out), flaky.out);
  t('the first run fails when the correct app fails alone', !(await refused({ ALONE_S: '14', BESIDE_S: '20', ALONE_EXIT: '1' })).passed);

  /* no limit was measured: nothing may be counted as caught */
  dir = sandbox(); cfg = await configIn(dir);
  const noLimit = await command(cfg, dir, FAST, 'wrong');
  t('with no measured limit a planted bug is reported as not caught, never as caught', noLimit.passed && /no limit/.test(noLimit.out), noLimit.out);

  /* the config around it */
  t('the marks did not move: 90, 75, and no failing mark', JSON.stringify(cfg.thresholds) === JSON.stringify({ high: 90, low: 75, break: null }), JSON.stringify(cfg.thresholds));
  t('Stryker copies the file the command runs into its sandbox', cfg.ignorePatterns.includes('!money-checks/ledger-replay.cjs'));
  const was = process.env.MONEY_MUTATION_CONCURRENCY;
  const withWorkers = async (n) => { if (n === undefined) delete process.env.MONEY_MUTATION_CONCURRENCY; else process.env.MONEY_MUTATION_CONCURRENCY = n; return configIn(dir, 'workers=' + n); };
  const usual = await withWorkers(undefined), six = await withWorkers('6');
  await withWorkers(was);
  t('never more than four workers unless asked', usual.concurrency <= 4, String(usual.concurrency));
  t('the correct replays run beside at least three others, and beside as many as there are workers', / 4$/.test(usual.commandRunner.command) && / 6$/.test(six.commandRunner.command), usual.commandRunner.command + ' | ' + six.commandRunner.command);

  dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
  console.log(fails ? '\nledgerReplayLimit tests: FAIL (' + fails + ')' : '\nledgerReplayLimit tests: PASS');
  process.exit(fails ? 1 : 0);
})();
