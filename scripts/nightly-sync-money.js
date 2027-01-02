#!/usr/bin/env node
/* The longer nightly run of seeded sync and money tests (issue #741; .github/workflows/nightly-sync-money.yml).
 *
 * It adds no test of its own. It plays the two property tests many more times than their usual 1,000, in parts side by
 * side, each part with its own seed made from one night seed:
 *   sync   scripts/sync-props.test.js     8 parts of 1,000 offline sequences on two builder phones (usual run: 1,000)
 *   money  scripts/ledger-props.test.js   100,000 cases for each ledger promise (usual run: 1,000)
 * Everything is made-up data inside the test process. No service is reached and nothing is sent: a broken promise, a part
 * that does not finish, or a part that does not report its seed and size ends this run with exit 1, and the red run on
 * GitHub is the alert.
 *
 *   node scripts/nightly-sync-money.js                      a new random night seed
 *   NIGHTLY_SEED=123 node scripts/nightly-sync-money.js     the night that seed made, again (same code, same cases)
 *   a short pass: NIGHTLY_SYNC_PARTS=2 NIGHTLY_SYNC_RUNS=20 NIGHTLY_MONEY_RUNS=2000
 * One part on its own: the PROPS_RUNS=... PROPS_SEED=... line printed for it. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
/* proved: the output says this part's own seed and at least its own number of cases, so a test that stopped reading
 * PROPS_SEED or PROPS_RUNS cannot pass as a long night. */
const said = (found, part) => found.length > 0 && found.every((m) => Number(m[1]) >= part.runs && Number(m[2]) === part.seed);
const SUITES = [
  { suite: 'money', file: 'scripts/ledger-props.test.js',
    proved: (out, part) => /^ledger-props: PASS/m.test(out) && said([...out.matchAll(/\((\d+) random cases, seed (-?\d+)\)/g)], part) },
  { suite: 'sync', file: 'scripts/sync-props.test.js',
    proved: (out, part) => said([...out.matchAll(/^sync-props: (\d+) random sequences \(seed (-?\d+)\)/gm)], part) },
];
const DEFAULTS = { syncParts: 8, syncRuns: 1000, moneyParts: 1, moneyRuns: 100000, limitMinutes: 80 };
const SETTINGS = { syncParts: 'NIGHTLY_SYNC_PARTS', syncRuns: 'NIGHTLY_SYNC_RUNS', moneyRuns: 'NIGHTLY_MONEY_RUNS' };

function sizesFrom(env) {
  const sizes = Object.assign({}, DEFAULTS);
  for (const [key, name] of Object.entries(SETTINGS)) {
    if (!env[name]) continue;
    if (!/^[1-9]\d*$/.test(env[name])) throw new Error(name + ' must be a whole number above zero, not "' + env[name] + '"');
    sizes[key] = Number(env[name]);
  }
  if (env.NIGHTLY_LIMIT_MINUTES) {
    sizes.limitMinutes = Number(env.NIGHTLY_LIMIT_MINUTES);
    if (!(sizes.limitMinutes > 0)) throw new Error('NIGHTLY_LIMIT_MINUTES must be above zero, not "' + env.NIGHTLY_LIMIT_MINUTES + '"');
  }
  return sizes;
}

/* fast-check takes a 32 bit whole number as its seed */
function nightSeed(env) {
  const given = String(env.NIGHTLY_SEED || '').trim();
  if (!given) return crypto.randomInt(0, 2 ** 31);
  const n = Number(given);
  if (!/^-?\d+$/.test(given) || n < -(2 ** 31) || n >= 2 ** 31) throw new Error('NIGHTLY_SEED must be a whole number from -2147483648 to 2147483647, not "' + given + '"');
  return n;
}

/* The parts of a night. The same night seed and sizes always give the same list. */
function planFor(seed, sizes) {
  return SUITES.flatMap(({ suite, file, proved }) => Array.from({ length: sizes[suite + 'Parts'] }, (_, i) => ({
    suite, file, proved,
    name: suite + ' ' + (i + 1) + ' of ' + sizes[suite + 'Parts'],
    runs: sizes[suite + 'Runs'],
    seed: crypto.createHash('sha256').update(seed + ':' + suite + ':' + i).digest().readInt32BE(0),
  })));
}
const replay = (part) => 'PROPS_RUNS=' + part.runs + ' PROPS_SEED=' + part.seed + ' node ' + part.file;

/* one part, as its own node process. Only the end of its output is kept. */
function playPart(part, running) {
  const env = Object.assign({}, process.env);
  Object.keys(env).filter((k) => k.startsWith('PROPS_')).forEach((k) => delete env[k]);
  Object.assign(env, { PROPS_SEED: String(part.seed), PROPS_RUNS: String(part.runs) });
  return new Promise((done) => {
    const started = Date.now();
    let out = '';
    const keep = (chunk) => { out = (out + chunk).slice(-200000); };
    const child = spawn(process.execPath, [path.join(ROOT, part.file)], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    child.stdout.setEncoding('utf8').on('data', keep);
    child.stderr.setEncoding('utf8').on('data', keep);
    child.on('error', (e) => keep('\ncould not start: ' + e.message));
    child.on('close', (code, signal) => {
      running.delete(child);
      const ok = code === 0 && part.proved(out, part);
      const why = ok ? '' : signal ? 'stopped by ' + signal : code !== 0 ? 'ended with code ' + code : 'ended clean without reporting seed ' + part.seed + ' and ' + part.runs + ' cases';
      done({ part, ok, why, out, secs: Math.round((Date.now() - started) / 1000) });
    });
  });
}

/* on GitHub, the same lines go on the run's summary page */
function summarize(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

async function main() {
  const env = process.env;
  const sizes = sizesFrom(env), seed = nightSeed(env), parts = planFor(seed, sizes);
  const overrides = Object.values(SETTINGS).filter((name) => env[name]).map((name) => name + '=' + env[name] + ' ').join('');
  /* printed before anything runs, so a run that is cut off still says how to play it again */
  const head = ['nightly-sync-money: night seed ' + seed + (env.GITHUB_SHA ? ', commit ' + env.GITHUB_SHA : ''),
    'Replay the whole night (on the same commit):', '  NIGHTLY_SEED=' + seed + ' ' + overrides + 'node scripts/nightly-sync-money.js',
    'Replay one part:', ...parts.map((p) => '  ' + p.name + ': ' + replay(p))];
  console.log(head.join('\n'));
  summarize(['```', ...head, '```']);

  const running = new Set(), waiting = parts.slice(), results = [];
  let late = false;
  const limit = setTimeout(() => { late = true; running.forEach((child) => child.kill('SIGKILL')); }, sizes.limitMinutes * 60000);
  const lane = async () => {
    while (waiting.length && !late) {
      const r = await playPart(waiting.shift(), running);
      results.push(r);
      const lines = r.out.split('\n');
      /* a passing part shows its result lines; a failing one shows the end of everything it said */
      const show = r.ok ? lines.filter((l) => /^(ok |sync-props|ledger-props|KNOWN| {2}Coverage)/.test(l)) : lines.slice(-200);
      console.log('\n=== ' + r.part.name + ': ' + (r.ok ? 'ok' : 'FAIL, ' + r.why) + ' (' + r.secs + ' s)\n' + show.join('\n') + (r.ok ? '' : '\nReplay: ' + replay(r.part)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, lane));
  clearTimeout(limit);

  const bad = results.filter((r) => !r.ok).map((r) => r.part.name + ' (' + r.why + '): ' + replay(r.part))
    .concat(waiting.map((p) => p.name + ' (not run): ' + replay(p)));
  const total = (suite) => parts.filter((p) => p.suite === suite).reduce((n, p) => n + p.runs, 0);
  const end = bad.length
    ? ['nightly-sync-money: FAIL, night seed ' + seed + (late ? ', the ' + sizes.limitMinutes + ' minute time limit was reached' : ''), ...bad.map((b) => '  ' + b)]
    : ['nightly-sync-money: PASS, night seed ' + seed + ', ' + total('sync') + ' offline sync sequences and ' + total('money') + ' cases for each money promise.'];
  console.log('\n' + end.join('\n'));
  summarize(['```', ...end, '```']);
  process.exitCode = bad.length ? 1 : 0;
}

module.exports = { sizesFrom, planFor };
if (require.main === module) main().catch((e) => { console.error('nightly-sync-money: FAIL: ' + e.message); process.exitCode = 1; });
