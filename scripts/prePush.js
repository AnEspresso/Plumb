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
 *   secret scan: the same gitleaks command secret-scan.yml runs, over every commit in <base>..HEAD, with .gitleaks.toml
 * The harness tests run the way CI runs them: no installed packages (scripts/lib/noPackages.cjs refuses any module inside
 * node_modules) and the push address pointed at an empty repository that must still be empty at the end.
 * Then, only when the branch changed them:
 *   functions/**                                   node functions/runtests.js the same way, then npm run fncheck (the emulator check)
 *   firestore.rules, storage.rules, rulescheck.js  npm run test:rules (the rules suite on the local emulator)
 *   the app pages and styles (PICTURE_FILES)       node app/qa.js, the saved pictures and the real-Chrome checks, on a GitHub runner only
 * Reminders, printed and never run: app/** (the sim shard that holds your check, tap targets of at least 48px, npm run bump).
 *
 * Two steps depend on where they run (docs/audits/2026-12-25-failure-evals.md, E2 and E8):
 *   - Pictures (E2): on a GitHub runner (GITHUB_ACTIONS=true) a missing Chrome or a picture past the limit is a failure. On any other
 *     computer the step prints skip and why: text is drawn a little differently there, and clean main failed picture 13 on one
 *     (0.85% against 0.6%). A pass is remembered by commit, so the Stop hook does not pay the 2 minutes twice.
 *   - Secret scan (E8): on a runner a missing gitleaks is a failure (claude-run.yml installs it, checked against a fixed checksum).
 *     Elsewhere a missing scanner is a skip. A key in an earlier commit is not cleared by removing it in a later one, so the message
 *     says to join the unpushed commits into one (git reset --soft <base>, then git commit) before the push.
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
/* The files that change what a saved picture looks like: the app page, its styles and script, the website pages that share them, and qa.js. */
const PICTURE_FILES = /^app\/(plumb\.html|plumb\.css|plumb\.js|p\.html|p\.css|p-es\.js|tokens\.css|qa\.js)$/;
const PICTURE_LIMIT = '0.6%';

/* true on a GitHub runner. */
const onRunner = (env) => (env || process.env).GITHUB_ACTIONS === 'true';

/* The same command secret-scan.yml runs (its "Scan new commits" step), over the commits the branch adds to the base. */
function gitleaksArgs(base) {
  return ['git', '.', '--config', '.gitleaks.toml', `--log-opts=${base}..HEAD`, '--redact', '--no-banner', '-v'];
}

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
  steps.push({ name: `Secret scan (gitleaks over every commit in ${base}..HEAD)`, gitleaks: true, runner: opt.runner === true, base });
  steps.push(files.some((f) => PICTURE_FILES.test(f))
    ? (opt.runner === true
      ? { name: 'Saved pictures and real-Chrome checks (node app/qa.js)', pictures: true, cmd: ['node', 'qa.js'] }
      : { name: 'Saved pictures and real-Chrome checks (node app/qa.js)', skip: 'this is not a GitHub runner, where text is drawn a little differently: clean main failed picture 13 on another computer (0.85% against the 0.6% limit). The QA workflow compares the pictures on the push' })
    : { name: 'Saved pictures and real-Chrome checks (node app/qa.js)', skip: 'no app page, style, script or qa.js changed' });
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

/* Run a program and keep what it printed (the caller prints it), so the failure can be read for the message. */
function capture(cmd, o) {
  const r = spawnSync(cmd[0], cmd.slice(1), Object.assign({ cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }, o || {}));
  const out = (r.stdout || '') + (r.stderr || '');
  if (out) process.stdout.write(out.endsWith('\n') ? out : out + '\n');
  if (r.error) { console.log('could not start: ' + r.error.message); return { code: 1, out, started: false }; }
  return { code: r.status === null ? 1 : r.status, out, started: true };
}

/* The gitleaks program: GITLEAKS_BIN, then one on the path, then ./gitleaks (where secret-scan.yml unpacks it). null when none runs. */
function findGitleaks(env) {
  const e = env || process.env;
  const cands = [e.GITLEAKS_BIN, 'gitleaks', path.join(ROOT, 'gitleaks')].filter(Boolean);
  return cands.find((c) => spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0) || null;
}

/* First finding in gitleaks -v output: its commit, file and line. */
function firstFinding(out) {
  const pick = (k) => ((String(out).match(new RegExp('^' + k + ':\\s*(\\S+)', 'm')) || [])[1]) || '';
  return { commit: pick('Commit'), file: pick('File'), line: pick('Line') };
}

/* The secret scan step. deps (for the test): { find(), capture(cmd) }. Returns { code, skipped?, note? }. */
function runGitleaks(step, deps) {
  const d = deps || {};
  const bin = (d.find || findGitleaks)();
  if (!bin) {
    if (step.runner) {
      console.log('gitleaks is not installed on this runner. claude-run.yml installs it before Claude starts, so the step that installs it failed or was removed. This is a failure, not a skip: without the scan a key-shaped text is found only after the push.');
      return { code: 1 };
    }
    return { code: 0, skipped: true, note: 'gitleaks is not installed on this computer. A GitHub runner installs it, and the Secret scan check runs it on every push' };
  }
  const r = (d.capture || capture)([bin].concat(gitleaksArgs(step.base)));
  if (r.code === 0) return { code: 0 };
  const f = firstFinding(r.out);
  const where = f.commit ? `in commit ${f.commit.slice(0, 12)}${f.file ? ', ' + f.file + (f.line ? ':' + f.line : '') : ''}` : `in a commit in ${step.base}..HEAD`;
  console.log(`gitleaks found a key-shaped text ${where}. Removing it in a new commit does not clear it, because the scan reads every commit. Build the fake key at run time, then join your unpushed commits into one before you push: git reset --soft ${step.base}, then git add -A and git commit.`);
  return { code: r.code };
}

/* The remembered pass for the saved pictures: one file per commit, in the temp folder, so the Stop hook after a passing run does not pay twice. */
function pictureMemory(head, tmp) { return path.join(tmp || os.tmpdir(), `prepush-pictures-${head}.pass`); }

/* Is real Chrome there, the one Puppeteer installs? A child process asks, so this file needs no package. */
function chromeThere() {
  return spawnSync('node', [path.join(ROOT, 'scripts', 'lib', 'chromePath.js')], { cwd: ROOT, stdio: 'ignore' }).status === 0;
}

/* What differs from the commit in the two picture folders: files git does not know, and tracked files that were changed. */
function pictureFolders() {
  const list = (args) => git(args).out.split('\n').filter(Boolean);
  return { untracked: list(['ls-files', '--others', '--exclude-standard', '--', 'app/qa-shots', 'app/qa-baseline']), modified: list(['diff', '--name-only', '--', 'app/qa-shots', 'app/qa-baseline']) };
}
/* Undo what a qa.js run did to those folders, and only that: a file that already differed before the run is left alone. */
function putBack(before) {
  const now = pictureFolders();
  now.untracked.filter((f) => !before.untracked.includes(f) && !/\.DIFF\.png$/.test(f)).forEach((f) => fs.rmSync(path.join(ROOT, f), { force: true }));
  const redrawn = now.modified.filter((f) => !before.modified.includes(f));
  if (redrawn.length) git(['checkout', '--'].concat(redrawn));
}

/* The saved pictures step. deps (for the test): { chrome(), capture(cmd, o), head(), clean(), snapshot(), putBack(before), tmp }. Returns { code, skipped?, note? }. */
function runPictures(step, deps) {
  const d = deps || {};
  const head = (d.head || (() => git(['rev-parse', 'HEAD']).out.trim()))();
  // Clean means the files that decide a picture are as committed. app/qa-shots is not one of them: qa.js rewrites it on every run.
  const clean = (d.clean || (() => git(['status', '--porcelain', '--', 'app/plumb.html', 'app/plumb.css', 'app/plumb.js', 'app/p.html', 'app/p.css', 'app/p-es.js', 'app/tokens.css', 'app/qa.js', 'app/qa-baseline']).out.trim() === ''))();
  const before = (d.snapshot || pictureFolders)();
  const mem = head ? pictureMemory(head, d.tmp) : null;
  if (mem && clean && fs.existsSync(mem)) return { code: 0, skipped: true, note: `the pictures already passed for commit ${head.slice(0, 12)}` };
  if (!(d.chrome || chromeThere)()) {
    console.log('Puppeteer\'s Chrome is missing on this runner, so the pictures cannot be compared. claude-run.yml installs it with npm ci and keeps it under ~/.cache/puppeteer. This is a failure, not a skip: a changed picture is then found only after the push.');
    return { code: 1 };
  }
  const r = (d.capture || capture)(step.cmd, { cwd: path.join(ROOT, 'app') });
  // qa.js redraws the committed pictures in app/qa-shots and blesses a picture that has no baseline yet (it writes it into app/qa-baseline).
  // Put the folders back as they were, so the run does not commit them by accident. A DIFF picture is new in qa-shots and stays to be looked at.
  (d.putBack || putBack)(before);
  if (r.code !== 0) {
    let said = 0;
    for (const m of r.out.matchAll(/pixel baseline: (\S+)\s+\[(?:([\d.]+)% pixels changed|([^\]]*))/g)) {
      said++;
      console.log(m[2]
        ? `Picture ${m[1]} changed ${m[2]}% (limit ${PICTURE_LIMIT}). Look at app/qa-shots/${m[1]}.DIFF.png. If you meant it, update that one picture and say so in the pull request. If not, fix the page.`
        : `Picture ${m[1]} could not be compared (${m[3]}). Look at app/qa-shots/. If you meant the change, update that one picture and say so in the pull request. If not, fix the page.`);
    }
    if (!said) console.log('node app/qa.js failed. The failed checks are listed above.');
    return { code: r.code };
  }
  if (mem && clean) { try { fs.writeFileSync(mem, 'pass\n'); } catch (e) { console.log('could not remember the pass: ' + e.message); } }
  return { code: 0 };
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
  const steps = plan(changed, { base, title, runner: onRunner() });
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
    if (s.gitleaks || s.pictures) {
      const r = s.gitleaks ? runGitleaks(s) : runPictures(s);
      if (r.skipped) { console.log(`-- skipped: ${s.name} (${r.note})`); results.push({ s, code: 0, skipped: true }); continue; }
      code = r.code;
    } else if (s.harness) code = runNoPackages((env) => runHarness(env));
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
module.exports = { plan, reminders, RULES_FILES, PICTURE_FILES, gitleaksArgs, runGitleaks, runPictures, pictureMemory, firstFinding, onRunner, noPackagesEnv, pushedTo };
