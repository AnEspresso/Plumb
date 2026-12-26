#!/usr/bin/env node
/* One fast check before a Claude run pushes: the same steps the pull request "guard" check runs, plus the targeted checks for the
 * files the branch touched.
 *
 * Why (Peter, 12/20/2026): a run pushed, the guard or the engines check failed on something the run could have caught itself in a
 * minute (a missing version bump, a 47x48 tap target on #344), and a whole retry run was spent to fix it. This runs the cheap
 * checks first. The slow ones stay where they are: the full sim runs in the QA workflow (4 shards), not here.
 *
 *   npm run guard (or npm run prepush)   run every step; a failed step does not stop the rest, the summary names each one
 *   npm run guard -- --title "Fix ..."   also run the fix-needs-a-check gate, which reads the pull request title
 *   npm run guard -- --plan              print the steps for this branch and run nothing
 *   npm run guard -- --base <ref>        compare with another base (default origin/main)
 *
 * Steps, in the order workflow-guard.yml runs them (scripts/harness-tests/prePush.test.js fails when that workflow gains a
 * script this one does not run):
 *   workflow guard, no tracked symlinks, every harness test, release check, suppression ratchet, fix needs a check
 * The harness tests run the way CI runs them: no installed packages (scripts/lib/noPackages.cjs refuses any module inside
 * node_modules) and the push address pointed at an empty repository that must still be empty at the end.
 * Then, only when the branch changed them:
 *   functions/**                                   node functions/runtests.js the same way, then npm run fncheck (the emulator check)
 *   firestore.rules, storage.rules, rulescheck.js  npm run test:rules (the rules suite on the local emulator)
 * Reminders, printed and never run: app/** (the sim shard that holds your check, tap targets of at least 48px, npm run bump).
 *
 * Plain Node, no packages. Exit 0 when every step passed or was skipped, 1 when one failed, 2 on bad usage.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const RULES_FILES = /^(firestore(-next)?\.rules|storage(-next)?\.rules|rulescheck\.js|scripts\/rules\.mjs)$/;

/* The steps for a branch. `changed` is the list of files that differ from the base; `title` is the pull request title or ''.
 * A step is { name, cmd: [program, ...args] } or { name, skip: 'why' }. Pure, so the test can prove it. */
function plan(changed, o) {
  const opt = o || {};
  const base = opt.base || 'origin/main';
  const files = changed || [];
  const steps = [
    { name: 'Workflow guard (secrets and deploys run only on main)', cmd: ['node', 'scripts/workflowGuard.test.js'] },
    { name: 'No tracked symlinks', cmd: ['node', 'scripts/noSymlinks.js'] },
    { name: 'Harness tests (every scripts/harness-tests/*.test.js), with no installed packages', harness: true, noPackages: true },
    { name: 'Release check (version bumped, sw.js in step)', cmd: ['node', 'scripts/releaseCheck.js', '--base', base] },
    { name: 'Suppression ratchet (no new empty catch or suppression)', cmd: ['node', 'scripts/suppressions.js', '--base', base] },
  ];
  steps.push(opt.title
    ? { name: 'Fix needs a check (a fix that changes plumb.html adds a test)', fixCheck: true, cmd: ['node', 'scripts/strengtheningRequired.js', '--event', 'pull_request', '--title', opt.title] }
    : { name: 'Fix needs a check (a fix that changes plumb.html adds a test)', skip: 'no --title given; pass the pull request title with --title "..." to run it' });
  steps.push(opt.title
    ? { name: 'No version number in the pull request title', cmd: ['node', 'scripts/prTitleCheck.js', '--title', opt.title] }
    : { name: 'No version number in the pull request title', skip: 'no --title given' });
  steps.push(files.some((f) => /^functions\//.test(f))
    ? { name: 'Server functions tests, with no installed packages (functions/ changed)', cmd: ['node', 'functions/runtests.js'], noPackages: true }
    : { name: 'Server functions tests, with no installed packages', skip: 'no file under functions/ changed' });
  steps.push(files.some((f) => /^functions\//.test(f))
    ? { name: 'Server functions on the emulator (functions/ changed)', cmd: ['npm', 'run', 'fncheck'] }
    : { name: 'Server functions on the emulator', skip: 'no file under functions/ changed' });
  steps.push(files.some((f) => RULES_FILES.test(f))
    ? { name: 'Rules suite on the emulator (a rules file or its test changed)', cmd: ['npm', 'run', 'test:rules'] }
    : { name: 'Rules suite on the emulator', skip: 'no rules file or rules test changed' });
  return steps;
}

/* What to remember for the files touched. Printed, never run: the sim is 9 minutes and runs in the QA workflow. */
function reminders(changed) {
  const files = changed || [];
  const out = [];
  if (files.some((f) => /^app\//.test(f))) {
    out.push('app/** changed: keep that change on this run branch, so the QA workflow (the sim in 4 shards, the browsers and engines) runs on the push. A branch with no app file in its diff does not start QA.');
    out.push('app/** changed: every button and primary action is at least 48px high and wide (44px only in tight grids like calendar days). The engines check failed #344 on a 47x48 Exit button.');
    out.push('app/** changed: npm run bump -- <version> "<subtitle>" was run, and a new sim check passes in its shard: node scripts/simShard.js N/4.');
  }
  if (files.some((f) => /^firestore(-next)?\.rules$|^storage(-next)?\.rules$/.test(f))) out.push('A rules file changed: it needs a brief from Peter and is its own pull request. Never publish rules.');
  return out;
}

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: r.stdout || '', err: r.stderr || '' };
}
function changedFiles(base) {
  const r = git(['diff', '--name-only', '--no-renames', base, 'HEAD']);
  return r.ok ? r.out.split('\n').map((s) => s.trim()).filter(Boolean) : null;
}
function run(cmd, o) {
  const r = spawnSync(cmd[0], cmd.slice(1), Object.assign({ cwd: ROOT, stdio: 'inherit' }, o || {}));
  return r.error ? (console.log('could not start: ' + r.error.message), 1) : (r.status === null ? 1 : r.status);
}

/* The way CI tests (audit E1). The guard jobs run the harness and functions tests with no npm ci, and with the push token
 * armed. A test that passes here only because node_modules is installed, or that pushes to the real repository address, then
 * fails in CI and costs a retry run. So a test runs with:
 *   NODE_OPTIONS=--require scripts/lib/noPackages.cjs   (refuses any module inside node_modules, in every program it starts)
 *   remote.origin.pushurl = an empty local repository   (anything that lands in it is a test pushing to the real address)
 * The push address travels as GIT_CONFIG_COUNT/KEY/VALUE, so no git config file is touched. A test that cleans its git
 * environment (scripts/lib/cleanGitEnv.js) never sees it. Pure: returns the environment and the decoy folder. */
function noPackagesEnv(base) {
  const env = Object.assign({}, base || process.env);
  const hook = path.join(__dirname, 'lib', 'noPackages.cjs');
  env.NODE_OPTIONS = ((env.NODE_OPTIONS || '') + ' --require ' + JSON.stringify(hook)).trim();
  const decoy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nopkg-')), 'real-repository.git');
  const init = spawnSync('git', ['init', '-q', '--bare', decoy], { encoding: 'utf8' });
  if (init.status !== 0) throw new Error('could not make the empty repository: ' + (init.stderr || init.error));
  const n = parseInt(env.GIT_CONFIG_COUNT, 10) || 0;
  env.GIT_CONFIG_COUNT = String(n + 1);
  env['GIT_CONFIG_KEY_' + n] = 'remote.origin.pushurl';
  env['GIT_CONFIG_VALUE_' + n] = decoy;
  return { env, decoy };
}
/* The branches that reached the decoy. Empty when no test pushed. --git-dir names the repository outright, because a bare
 * repository found only by folder is refused where safe.bareRepository is "explicit". When git cannot read it, that is a
 * failure and not "nothing was pushed": a check that cannot look must not pass. */
function pushedTo(decoy) {
  const r = spawnSync('git', ['--git-dir', decoy, 'for-each-ref', '--format=%(refname:short)'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('could not read the empty repository ' + decoy + ': ' + (r.stderr || r.error));
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}
/* Run a command the way CI tests; fail it when anything was pushed to the real repository address. */
function runNoPackages(fn) {
  const { env, decoy } = noPackagesEnv();
  let code = fn(env);
  let pushed = [];
  try { pushed = pushedTo(decoy); } catch (e) { console.log('prepush: ' + e.message); code = 1; }
  pushed.forEach((b) => { console.log('A test pushed to the real repository address: ' + b); code = 1; });
  try { fs.rmSync(path.dirname(decoy), { recursive: true, force: true }); } catch (e) { console.log('prepush: could not remove ' + path.dirname(decoy)); }
  return code;
}
function runHarness(env) {
  const dir = path.join(ROOT, 'scripts', 'harness-tests');
  let bad = 0;
  for (const f of fs.readdirSync(dir).filter((x) => /\.test\.js$/.test(x)).sort()) {
    console.log('== ' + f);
    if (run(['node', path.join('scripts', 'harness-tests', f)], { env }) !== 0) bad++;
  }
  return bad ? 1 : 0;
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : (argv[i + 1] == null ? '' : argv[i + 1]); };
  const base = opt('--base') || 'origin/main';
  if (argv.includes('--base') && !opt('--base')) { console.error('usage: node scripts/prePush.js [--title "<pull request title>"] [--base <ref>] [--plan]'); return 2; }
  const title = opt('--title') || process.env.PR_TITLE || '';
  if (!git(['rev-parse', '--verify', '--quiet', base]).ok) {
    // A run has the whole history, but a fresh clone may not have fetched main.
    console.log(`prepush: ${base} is not here yet, fetching main`);
    git(['fetch', '--no-tags', 'origin', 'main']);
  }
  const changed = changedFiles(base);
  if (!changed) { console.error(`prepush: cannot compare with ${base}. Run: git fetch origin main`); return 2; }
  const steps = plan(changed, { base, title });
  console.log(`prepush: ${changed.length} file(s) differ from ${base}`);
  if (argv.includes('--plan')) {
    steps.forEach((s) => console.log(`${s.skip ? 'skip' : 'run '}  ${s.name}${s.skip ? ' (' + s.skip + ')' : ''}`));
    reminders(changed).forEach((r) => console.log('remember: ' + r));
    return 0;
  }
  const results = [];
  for (const s of steps) {
    if (s.skip) { console.log(`\n-- skipped: ${s.name} (${s.skip})`); results.push({ s, code: 0, skipped: true }); continue; }
    console.log(`\n== ${s.name}`);
    let code;
    if (s.harness) code = runNoPackages((env) => runHarness(env));
    else if (s.noPackages) code = runNoPackages((env) => run(s.cmd, { env }));
    else if (s.fixCheck) {
      // The pull request's unified diff against the base, as the guard job builds it; the title only ever travels as an argument.
      const d = git(['diff', '--no-color', '--no-ext-diff', '--no-renames', base, 'HEAD']);
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prepush-')), 'pr.diff');
      fs.writeFileSync(file, d.out);
      code = run(s.cmd.concat(['--diff', file]));
    } else code = run(s.cmd);
    results.push({ s, code });
  }
  console.log('\nprepush summary');
  results.forEach((r) => console.log(`${r.skipped ? 'skip' : r.code === 0 ? 'pass' : 'FAIL'}  ${r.s.name}`));
  reminders(changed).forEach((r) => console.log('remember: ' + r));
  const failed = results.filter((r) => r.code !== 0);
  console.log(failed.length ? `\nprepush: ${failed.length} step(s) failed. Fix them, commit, and run it again before you push.` : '\nprepush: every step passed. Push.');
  return failed.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { plan, reminders, RULES_FILES, noPackagesEnv, pushedTo };
