#!/usr/bin/env node
/* The longer nightly run of seeded sync and money tests (issue #741): scripts/nightly-sync-money.js and
 * .github/workflows/nightly-sync-money.yml.
 *
 * Proves: the same seed gives the same cases; every seed and replay command is printed; the night covers sync and money
 * with more cases than the runs before it; a failing or cut-short test turns the run red (the red run is the alert);
 * and a passing run sends nothing.
 *
 * The runner is copied beside stand-in property tests, so its own behavior is played without installed packages (the
 * guard job has no npm ci). The last part plays the REAL property tests and fingerprints every case fast-check makes up.
 * It needs the pinned packages, so the nightly workflow runs this file after npm ci, before the long run.
 *
 * Run: node scripts/harness-tests/nightlySyncMoney.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'nightly-sync-money.js');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'nightly-sync-money.yml');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + String(extra).slice(0, 1500)); } };
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };

t('the runner exists', fs.existsSync(RUNNER));
t('the workflow exists', fs.existsSync(WORKFLOW));
if (fails) { console.log('\nnightlySyncMoney: FAIL (' + fails + ')'); process.exit(1); }
const N = require('../nightly-sync-money.js');

/* ── the runner beside stand-in property tests ── */
const dirs = [];
const temp = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), tag)); dirs.push(d); return d; };
/* A stand-in prints what the real script prints when it passes. STAND_<SUITE> makes it misbehave. It also writes what it
 * was handed to seen.log, one line a start. */
const standIn = (suite) => `
const fs = require('fs'), path = require('path');
const how = process.env.STAND_${suite.toUpperCase()} || 'pass';
const seed = process.env.PROPS_SEED, runs = process.env.PROPS_RUNS;
fs.appendFileSync(path.join(__dirname, 'seen.log'), JSON.stringify({ suite: '${suite}', seed, runs, replay: process.env.PROPS_REPLAY || null }) + '\\n');
const said = how === 'other-seed' ? Number(seed) + 1 : seed, ran = how === 'few' ? 1 : runs;
const lines = ${suite === 'sync'
    ? "['sync-props: ' + ran + ' random sequences (seed ' + said + '), each played with and without lost acks']"
    : "['ok   1 · totals (' + ran + ' random cases, seed ' + said + ')', 'ledger-props: PASS, 1 properties']"};
if (how === 'fail') { console.log('STAND-IN BROKEN PROMISE in ${suite}'); process.exit(1); }
else if (how === 'killed') process.kill(process.pid, 'SIGKILL');
else if (how === 'hang') setInterval(() => {}, 1000);
else if (how !== 'silent') console.log(lines.join('\\n'));
`;
const SMALL = { NIGHTLY_SYNC_PARTS: '3', NIGHTLY_SYNC_RUNS: '40', NIGHTLY_MONEY_RUNS: '50' };
function night(env) {
  const root = temp('nightly-');
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.copyFileSync(RUNNER, path.join(root, 'scripts', 'nightly-sync-money.js'));
  fs.writeFileSync(path.join(root, 'scripts', 'sync-props.test.js'), standIn('sync'));
  fs.writeFileSync(path.join(root, 'scripts', 'ledger-props.test.js'), standIn('money'));
  const clean = Object.assign({}, process.env);
  Object.keys(clean).filter((k) => /^(NIGHTLY_|PROPS_|STAND_)|^GITHUB_STEP_SUMMARY$|^APP_HTML$/.test(k)).forEach((k) => delete clean[k]);
  const summary = path.join(root, 'summary.md');
  const r = cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'nightly-sync-money.js')], { encoding: 'utf8', timeout: 60000, env: Object.assign(clean, { GITHUB_STEP_SUMMARY: summary }, env) });
  const seen = read(path.join(root, 'scripts', 'seen.log')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), seen, summary: read(summary) };
}
const handed = (r) => r.seen.map((s) => s.suite + ' ' + s.seed + ' ' + s.runs).sort().join(' | ');

const a = night(Object.assign({ NIGHTLY_SEED: '741' }, SMALL));
const b = night(Object.assign({ NIGHTLY_SEED: '741' }, SMALL));
const c = night(Object.assign({ NIGHTLY_SEED: '742' }, SMALL));
t('a passing night ends green', a.code === 0, a.out);
t('it plays 3 sync parts and 1 money part', a.seen.filter((s) => s.suite === 'sync').length === 3 && a.seen.filter((s) => s.suite === 'money').length === 1, handed(a));
t('the same seed hands every part the same seed and size', a.code === 0 && handed(a) === handed(b), handed(a) + ' vs ' + handed(b));
t('another seed hands out other seeds', a.seen.map((s) => s.seed).every((s) => !c.seen.some((x) => x.seed === s)), handed(a) + ' vs ' + handed(c));
t('no two parts play the same cases', new Set(a.seen.map((s) => s.seed)).size === a.seen.length, handed(a));
t('the night seed and the way to replay the night are printed', a.out.includes('seed 741') && a.out.includes('NIGHTLY_SEED=741 NIGHTLY_SYNC_PARTS=3 NIGHTLY_SYNC_RUNS=40 NIGHTLY_MONEY_RUNS=50 node scripts/nightly-sync-money.js'), a.out);
const replayOf = (s) => 'PROPS_RUNS=' + s.runs + ' PROPS_SEED=' + s.seed + ' node scripts/' + (s.suite === 'sync' ? 'sync' : 'ledger') + '-props.test.js';
t('every part prints its own replay command', a.seen.length === 4 && a.seen.every((s) => a.out.includes(replayOf(s))), a.out);
t('the run summary on GitHub keeps the seed and the replay commands', a.summary.includes('NIGHTLY_SEED=741') && a.seen.every((s) => a.summary.includes(replayOf(s))), a.summary);
const r1 = night(Object.assign({ NIGHTLY_SEED: '' }, SMALL)), r2 = night(Object.assign({ NIGHTLY_SEED: '' }, SMALL));
const picked = (r) => (/night seed (-?\d+)/.exec(r.out) || [])[1];
t('with no seed given (the schedule) each night picks a new one and prints it', r1.code === 0 && !!picked(r1) && !!picked(r2) && picked(r1) !== picked(r2), picked(r1) + ' ' + picked(r2));
const again = night(Object.assign({ NIGHTLY_SEED: picked(r1) }, SMALL));
t('the printed seed plays that night again', handed(again) === handed(r1), handed(again) + ' vs ' + handed(r1));
const stray = night(Object.assign({ NIGHTLY_SEED: '741', PROPS_REPLAY: '{"cmds":[],"faults":[]}', PROPS_SEED: '1', PROPS_RUNS: '1' }, SMALL));
t('a PROPS_ setting left over in the shell cannot shrink the night', stray.code === 0 && handed(stray) === handed(a) && stray.seen.every((s) => s.replay === null), handed(stray));

/* ── failure is the alert: the run goes red ── */
const seeded = (extra) => night(Object.assign({ NIGHTLY_SEED: '741' }, SMALL, extra));
for (const [label, env] of [['a broken sync promise', { STAND_SYNC: 'fail' }], ['a broken money promise', { STAND_MONEY: 'fail' }],
  ['a test that is killed', { STAND_SYNC: 'killed' }], ['a test that says nothing and exits clean', { STAND_SYNC: 'silent' }],
  ['a money test that ignores its seed', { STAND_MONEY: 'other-seed' }], ['a sync test that ignores its seed', { STAND_SYNC: 'other-seed' }],
  ['a test that plays fewer cases than asked', { STAND_MONEY: 'few' }]]) {
  const r = seeded(env);
  t(label + ' turns the run red', r.code === 1, 'code ' + r.code + '\n' + r.out);
}
const broke = seeded({ STAND_SYNC: 'fail' });
t('a red run shows what broke, with the replay command', broke.out.includes('STAND-IN BROKEN PROMISE in sync') && broke.seen.filter((s) => s.suite === 'sync').every((s) => broke.out.includes(replayOf(s))), broke.out);
t('one broken part does not stop the other parts', broke.seen.length === 4, handed(broke));
const hung = seeded({ STAND_SYNC: 'hang', NIGHTLY_LIMIT_MINUTES: '0.05' });
t('a hung test is stopped at the time limit and the run goes red, not cancelled', hung.code === 1 && /time limit/.test(hung.out), 'code ' + hung.code + '\n' + hung.out);
for (const [label, env] of [['a seed that is not a number', { NIGHTLY_SEED: 'abc' }], ['a seed too big to replay', { NIGHTLY_SEED: '99999999999' }], ['a size of zero', { NIGHTLY_SYNC_RUNS: '0' }]]) {
  const r = night(Object.assign({}, SMALL, env));
  t(label + ' is refused, not quietly changed', r.code !== 0 && r.seen.length === 0, 'code ' + r.code + '\n' + r.out);
}

/* ── more cases than the runs before it ── */
const PROP_FILE = { sync: 'scripts/sync-props.test.js', money: 'scripts/ledger-props.test.js' };
const usual = (suite) => Number((/PROPS_RUNS \|\| (\d+)\)/.exec(read(path.join(ROOT, PROP_FILE[suite]))) || [])[1]);
const full = N.planFor(741, N.sizesFrom({}));
const total = (suite) => full.filter((p) => p.suite === suite).reduce((n, p) => n + p.runs, 0);
t('the two property tests still run 1,000 by default', usual('sync') === 1000 && usual('money') === 1000, usual('sync') + ' ' + usual('money'));
t('the night plays at least 4 times the sync sequences of the run before it', total('sync') >= 4 * usual('sync'), String(total('sync')));
t('the night plays at least 10 times the money cases of the run before it', total('money') >= 10 * usual('money'), String(total('money')));
t('the night uses the existing property tests', full.every((p) => p.file === PROP_FILE[p.suite] && fs.existsSync(path.join(ROOT, p.file))));
t('both property tests hand PROPS_SEED and PROPS_RUNS to fast-check', Object.values(PROP_FILE).every((f) => { const s = read(path.join(ROOT, f)); return /const SEED = process\.env\.PROPS_SEED \?/.test(s) && /seed: SEED/.test(s) && /numRuns: RUNS/.test(s); }));

/* ── the workflow ── */
const code = (src) => src.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s*(#|$)/.test(l)).map((l) => l.replace(/\s+#.*$/, '')).join('\n');
const block = (src, key) => (new RegExp('^' + key + ':[ \\t]*\\n((?:[ \\t]+.*(?:\\n|$))*)', 'm').exec(src) || [, ''])[1];
function problems(src) {
  const s = code(src), out = [];
  const on = [...block(s, 'on').matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]).sort().join();
  if (on !== 'schedule,workflow_dispatch') out.push('must start only on the schedule and by hand (found: ' + on + ')');
  if (!/cron: '\d{1,2} \d{1,2} \* \* \*'/.test(s)) out.push('needs one nightly cron');
  if (block(s, 'permissions').trim() !== 'contents: read') out.push('permissions must be contents: read only');
  if ((s.match(/^\s*permissions:/gm) || []).length !== 1) out.push('no job may widen the permissions');
  if (/\bsecrets\b|github\.token|GITHUB_TOKEN|GH_TOKEN|^\s*environment:/m.test(s)) out.push('holds no secret, token or environment (synthetic data only)');
  if (/\bgh\s|\bcurl\b|\bwget\b|ntfy|webhook|issues:|firebase|gcloud|stripe/i.test(s)) out.push('sends nothing and reaches no service: the red run is the alert');
  if (/continue-on-error|\|\|\s*(true|:)|^\s*(-\s+)?if:/m.test(s)) out.push('nothing may hide, skip or add to a failure (continue-on-error, || true, if:)');
  if (!/^ {4}timeout-minutes: \d+$/m.test(s)) out.push('the job needs a timeout');
  const steps = [...s.matchAll(/^\s*(?:-\s+)?run:\s*(.*)$/gm)].map((m) => m[1]);
  const want = ['npm ci --no-audit --no-fund', 'node scripts/harness-tests/nightlySyncMoney.test.js', 'node scripts/nightly-sync-money.js'];
  if (steps.join(' ; ') !== want.join(' ; ')) out.push('must run exactly: ' + want.join(' ; ') + ' (found: ' + steps.join(' ; ') + ')');
  if (!/NIGHTLY_SEED: \$\{\{ inputs\.seed \}\}/.test(s)) out.push('the seed typed by hand must reach the runner through env');
  if (/NIGHTLY_(SYNC|MONEY|LIMIT)|PROPS_/.test(s)) out.push('the workflow must not shrink the night');
  if ([...s.matchAll(/uses:\s*(\S+)/g)].some((m) => !/@[0-9a-f]{40}$/.test(m[1]))) out.push('pin every action');
  return out;
}
const wf = read(WORKFLOW);
t('the workflow starts only nightly or by hand, holds nothing, sends nothing and cannot hide a failure', problems(wf).length === 0, problems(wf).join(' | '));
const breaks = (label, from, to) => t('self-test: ' + label + ' is caught', wf.includes(from) && problems(wf.replace(from, to)).length > 0);
breaks('a push trigger', '  workflow_dispatch:', '  push:\n  workflow_dispatch:');
breaks('a wider permission', 'contents: read', 'contents: read\n  issues: write');
breaks('a secret', 'NIGHTLY_SEED:', 'TOPIC: ${{ secrets.NTFY_TOPIC }}\n          NIGHTLY_SEED:');
breaks('a message after the run', 'run: node scripts/nightly-sync-money.js', 'run: node scripts/nightly-sync-money.js\n      - run: curl -d done example.invalid');
breaks('a hidden failure', 'run: node scripts/nightly-sync-money.js', 'run: node scripts/nightly-sync-money.js || true');
breaks('continue-on-error', '    timeout-minutes:', '    continue-on-error: true\n    timeout-minutes:');
breaks('a smaller night', 'NIGHTLY_SEED:', "NIGHTLY_SYNC_RUNS: '1'\n          NIGHTLY_SEED:");
const limit = Number((/^ {4}timeout-minutes: (\d+)$/m.exec(wf) || [])[1]);
t('the runner stops before the job timeout, so a slow night is a failure and not a cancel', N.sizesFrom({}).limitMinutes + 10 <= limit, N.sizesFrom({}).limitMinutes + ' of ' + limit);
const name = (/^name: (.+)$/m.exec(wf) || [])[1];
const others = fs.readdirSync(path.dirname(WORKFLOW)).filter((f) => f !== path.basename(WORKFLOW));
t('no other workflow starts when this one ends, so a passing night wakes nothing', !!name && others.every((f) => !code(read(path.join(path.dirname(WORKFLOW), f))).includes(name)));
t('package.json has the script', JSON.parse(read(path.join(ROOT, 'package.json'))).scripts['props:nightly'] === 'node scripts/nightly-sync-money.js');

/* ── the real property tests: the same seed makes the same cases ── */
/* asked of a child that really loads each one: npm run guard leaves node_modules on disk and refuses the load */
const missing = ['fast-check', 'jsdom', 'typescript'].filter((p) => cp.spawnSync(process.execPath, ['-e', 'require(process.argv[1])', p], { cwd: ROOT }).status !== 0);
if (missing.length) {
  console.log('note the real cases are not played here (not installed: ' + missing.join(', ') + '). The nightly workflow plays them after npm ci.');
} else {
  /* loaded before the property test: hashes every case fast-check generates, and prints the hash at the end */
  const hook = path.join(temp('nightly-hook-'), 'fingerprint.js');
  fs.writeFileSync(hook, [
    "const Module = require('module'), h = require('crypto').createHash('sha256');",
    'const load = Module._load; let n = 0, seen;',
    'Module._load = function (request) {',
    '  const fc = load.apply(this, arguments);',
    "  if (request !== 'fast-check') return fc;",
    '  const watch = (p) => { const g = p.generate.bind(p); p.generate = (...a) => { const v = g(...a); h.update(JSON.stringify(v.value_)); n++; return v; }; return p; };',
    '  return seen || (seen = Object.assign({}, fc, { check: (p, params) => fc.check(watch(p), params) }));',
    '};',
    "process.on('exit', () => process.stdout.write('\\nCASES ' + n + ' ' + h.digest('hex') + '\\n'));",
  ].join('\n'));
  const cases = (suite, seed, runs) => {
    const r = cp.spawnSync(process.execPath, ['-r', hook, path.join(ROOT, PROP_FILE[suite])], { cwd: ROOT, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024,
      env: Object.assign({}, process.env, { PROPS_SEED: String(seed), PROPS_RUNS: String(runs), PROPS_REPLAY: '' }) });
    const m = /\nCASES (\d+) ([0-9a-f]{64})/.exec(r.stdout || '');
    return { ok: r.status === 0 && !!m && Number(m[1]) >= runs, id: m ? m[1] + ' ' + m[2] : '', out: (r.stdout || '').slice(-600) + (r.stderr || '').slice(-600) };
  };
  for (const [suite, runs] of [['money', 25], ['sync', 3]]) {
    const one = cases(suite, 741, runs), two = cases(suite, 741, runs), three = cases(suite, 742, runs);
    t('real ' + suite + ' test: the same seed makes the same cases', one.ok && two.ok && one.id === two.id, one.id + ' vs ' + two.id + ' ' + one.out);
    t('real ' + suite + ' test: another seed makes other cases', three.ok && three.id !== one.id, three.id + ' ' + three.out);
  }
}

dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
console.log(fails ? '\nnightlySyncMoney: FAIL (' + fails + ')' : '\nnightlySyncMoney: PASS');
process.exit(fails ? 1 : 0);
