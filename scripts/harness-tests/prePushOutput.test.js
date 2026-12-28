#!/usr/bin/env node
/* Tests for what the pre-push check prints (scripts/prePush.js with scripts/lib/guardOutput.js).
 *
 * Why (Peter, 12/28/2026): a clean npm run guard printed 232,000 characters, nearly all "ok" lines. Claude Code shows only the start
 * and the end of a long output, so a failure in the middle was lost and the run spent more turns looking for it.
 *
 * Runs the real prePush.js in a throwaway repository whose checks are small stand-ins, and proves:
 *   1. a clean run prints under 3,000 characters, one line as each step starts, and the same summary and closing line as before;
 *   2. the full output is always in the file the first line names, and --verbose prints all of it;
 *   3. a failure is named, with its test file, in the last 20 lines: one in the middle of the run, a test that crashes, a test that
 *      stops without a word, one that prints a lot, a step that cannot start, two failures at once, and more than fit;
 *   4. every step still runs after a failure, in the same order, and the exit codes are unchanged (0 pass, 1 fail, 2 bad usage);
 *   5. the Stop hook, run on the real guard, still names the failure and a file with the whole output;
 *   6. a run that cannot save the file prints everything instead of hiding it, and old files are removed after 3 days.
 * Built-in modules only, no network. Run: node scripts/harness-tests/prePushOutput.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + String(extra).slice(0, 3000))); if (!ok) fails++; };
const ROOT = path.resolve(__dirname, '..', '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'prepush-output-test-'));
const repo = path.join(work, 'repo'), tmp = path.join(work, 'tmp');
fs.mkdirSync(tmp);

/* The environment of a person's computer: not a runner, no title, a gitleaks that finds nothing, and temp files in this test's folder. */
const fakeGitleaks = path.join(work, 'gitleaks');
fs.writeFileSync(fakeGitleaks, '#!/bin/sh\necho "no leaks found"\n', { mode: 0o755 });
const env = (more) => { const e = cleanGitEnv(Object.assign({ TMPDIR: tmp, GITLEAKS_BIN: fakeGitleaks }, more)); ['GITHUB_ACTIONS', 'PR_TITLE', 'NODE_OPTIONS'].forEach((k) => { if (!(more && k in more)) delete e[k]; }); return e; };
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8', env: env() });
const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), text); };
const guard = (args, more) => { const r = spawnSync('node', ['scripts/prePush.js', ...(args || [])], { cwd: repo, encoding: 'utf8', env: env(more), maxBuffer: 1 << 28 }); return Object.assign(r, { all: r.stdout + r.stderr }); };
const saved = (r) => { const f = (r.stdout.match(/full output is saved in (\S+)/) || [])[1]; return f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
const last20 = (r) => r.stdout.trimEnd().split('\n').slice(-20).join('\n');
const HT = 'scripts/harness-tests/';
const passing = (name) => `for (let i = 0; i < 600; i++) console.log('ok   ${name} passing check number ' + i);\n`;

// The repository: the real guard and its two helpers, and a stand-in for each script it runs. Three harness tests, one long.
fs.mkdirSync(repo);
git('init', '-q', '-b', 'main');
['scripts/prePush.js', 'scripts/claudeStopHook.js', 'scripts/lib/noPackages.cjs', 'scripts/lib/guardOutput.js'].forEach((f) => { if (fs.existsSync(path.join(ROOT, f))) put(f, fs.readFileSync(path.join(ROOT, f), 'utf8')); });
['workflowGuard.test', 'noSymlinks', 'releaseCheck', 'suppressions', 'strengtheningRequired', 'prTitleCheck'].forEach((n) => put(`scripts/${n}.js`, `console.log('${n}: ok');\n`));
const HARNESS = { 'a.test.js': passing('a'), 'm.test.js': passing('m'), 'z.test.js': passing('z') };
const resetTests = () => { fs.rmSync(path.join(repo, HT), { recursive: true, force: true }); Object.keys(HARNESS).forEach((f) => put(HT + f, HARNESS[f])); };
resetTests();
git('add', '-A'); git('commit', '-q', '-m', 'base');
git('update-ref', 'refs/remotes/origin/main', 'HEAD');

/* The steps in the order the full output holds them. */
const order = (text) => text.split('\n').filter((l) => /^(== |-- skipped: )/.test(l)).map((l) => l.replace(/^(== |-- skipped: )/, '').replace(/ \(.*/, ''));
const ORDER = ['Workflow guard', 'No tracked symlinks', 'Harness tests', 'a.test.js', 'm.test.js', 'z.test.js', 'Release check', 'Suppression ratchet', 'Fix needs a check', 'No version number in the pull request title', 'Secret scan', 'Saved pictures and real-Chrome checks', 'Server functions tests, with no installed packages', 'Server functions on the emulator', 'Rules suite on the emulator'];
const inOrder = (text) => JSON.stringify(order(text)) === JSON.stringify(ORDER);

// 1 and 2. A clean run.
const clean = guard();
t('a clean run exits 0 and prints under 3,000 characters', clean.status === 0 && clean.all.length < 3000, clean.status + ', ' + clean.all.length + ' characters');
t('a clean run still ends with the summary and "every step passed. Push."', /prepush summary\npass {2}Workflow guard/.test(clean.stdout) && /pass {2}Harness tests/.test(clean.stdout) && /prepush: every step passed\. Push\.\n$/.test(clean.stdout), clean.stdout);
t('one line says which step is running, so a long step does not look stuck', ['Workflow guard', 'Harness tests', 'Release check', 'Secret scan'].every((n) => new RegExp('^run {3}' + n, 'm').test(clean.stdout)), clean.stdout);
t('a skipped step says why', /^skip {2}Fix needs a check .*no --title given$/m.test(clean.stdout), clean.stdout);
t('the saved file holds every passing line, in the order the steps run', saved(clean).split('\n').filter((l) => l.startsWith('ok   ')).length === 1800 && inOrder(saved(clean)), JSON.stringify(order(saved(clean))));
const loud = guard(['--verbose']);
t('--verbose prints everything, and names a file with the same lines', loud.status === 0 && loud.stdout.split('\n').filter((l) => l.startsWith('ok   ')).length === 1800 && loud.stdout.endsWith(saved(loud)) && saved(loud).length > 50000 && inOrder(loud.stdout), loud.stdout.length + ' printed, ' + saved(loud).length + ' saved');
put('scripts/suppressions.js', "console.log('suppressions: ok. emptyCatch 3');console.log('NOTE: a count went down. Lower the baseline.');\n");
t('a step that passes with a NOTE still shows the note', /NOTE: a count went down/.test(guard().stdout));
put('scripts/suppressions.js', "console.log('suppressions: ok');\n");

// 3 and 4. The failures. Each case breaks something, runs the guard, and puts it back.
const broken = (files, args, more) => { Object.keys(files).forEach((f) => put(f, files[f])); const r = guard(args, more); resetTests(); return r; };
const allRan = (r) => inOrder(saved(r));
{
  const r = broken({ [HT + 'm.test.js']: passing('m') + "console.log('FAIL the button fits the phone  -> got 47 want 48');console.log('     measured on the small phone');\n" + passing('m') + 'process.exit(1);\n' });
  t('a failure in the middle: the test file and the failing line are in the last 20 lines', r.status === 1 && last20(r).includes(HT + 'm.test.js: FAIL the button fits the phone  -> got 47 want 48'), last20(r));
  t('what the test printed under the failing line is shown too', /measured on the small phone/.test(r.stdout));
  t('the failing step is marked FAIL in the summary, the others pass, and the closing line is unchanged', /^FAIL {2}Harness tests/m.test(r.stdout) && /^pass {2}Release check/m.test(r.stdout) && /prepush: 1 step\(s\) failed\. Fix them, commit, and run it again before you push\.\n$/.test(r.stdout));
  t('the last 20 lines name the file with the full output, and the steps after the failure still ran', last20(r).includes((r.stdout.match(/saved in (\S+)/) || [])[1]) && allRan(r));
  const at = Number((r.stdout.match(/m\.test\.js: exit 1\. Its output starts at line (\d+)/) || [])[1]);
  t('the line number it gives is where that test starts in the file', saved(r).split('\n')[at - 1] === 'ok   m passing check number 0', at);
}
{
  const r = broken({ [HT + 'a.test.js']: passing('a') + "const o = null;\nconsole.log(o.price);\n" });
  t('a test that crashes with no FAIL line: the file and the error are in the last 20 lines', r.status === 1 && /scripts\/harness-tests\/a\.test\.js: TypeError: Cannot read properties of null/.test(last20(r)) && allRan(r), last20(r));
}
{
  const r = broken({ [HT + 'a.test.js']: "console.log('starting');\nprocess.exit(7);\n", [HT + 'm.test.js']: 'process.exit(1);\n', [HT + 'z.test.js']: "process.kill(process.pid, 'SIGKILL');\n" });
  t('a test that stops without a word is named, with how it ended', /a\.test\.js: exit 7, last line: starting/.test(last20(r)) && /m\.test\.js: exit 1, and it printed nothing/.test(last20(r)) && /z\.test\.js: stopped by SIGKILL/.test(last20(r)) && r.status === 1, last20(r));
}
{
  const r = broken({ [HT + 'm.test.js']: "for (let i = 0; i < 40000; i++) console.log((i % 50 ? 'a long line of noise ' : 'FAIL check ' + i + ' ') + 'n'.repeat(400));\nprocess.exit(1);\n", [HT + 'z.test.js']: "console.log('FAIL the quiet one');process.exit(1);\n" });
  t('a test that prints 16 million characters stays short on the screen, and is whole in the file', r.status === 1 && r.all.length < 9000 && saved(r).length > 16000000, r.all.length + ' printed, ' + saved(r).length + ' saved');
  t('it says how many more failures there are, and it does not crowd out the next test', /m\.test\.js: FAIL check 0 .*\(and 799 more\)/.test(last20(r)) && /z\.test\.js: FAIL the quiet one/.test(last20(r)), last20(r).slice(0, 1500));
}
{
  // npm is not on the path, so the rules step cannot start. node and git stay.
  const bin = path.join(work, 'bin'); fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  fs.symlinkSync(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), path.join(bin, 'git'));
  git('switch', '-q', '-c', 'work'); put('firestore.rules', 'x\n'); git('add', '-A'); git('commit', '-q', '-m', 'rules');
  const r = guard([], { PATH: bin });
  t('a step that cannot start is a failure, named in the last 20 lines with the program that is missing', r.status === 1 && /Rules suite on the emulator.*: could not start: spawnSync npm ENOENT/.test(last20(r)) && /^FAIL {2}Rules suite/m.test(r.stdout), last20(r));
  git('switch', '-q', 'main');
}
{
  put('scripts/releaseCheck.js', "console.log('release check: FAILED');console.log(' - the version was not bumped');process.exit(1);\n");
  const r = broken({ [HT + 'z.test.js']: "console.log('FAIL z broke');process.exit(1);\n" });
  put('scripts/releaseCheck.js', "console.log('release check: ok');\n");
  t('two failures at once: both are named in the last 20 lines, and both steps are counted', r.status === 1 && /z\.test\.js: FAIL z broke/.test(last20(r)) && /Release check .*: release check: FAILED/.test(last20(r)) && /2 step\(s\) failed/.test(last20(r)) && /the version was not bumped/.test(r.stdout), r.stdout);
}
{
  const many = {}; for (let i = 10; i < 50; i++) many[HT + `f${i}.test.js`] = passing('f') + `console.log('FAIL broken ${i} ' + 'y'.repeat(600));process.exit(1);\n`;
  const r = broken(many);
  t('40 failing tests: the output stays short, the first are named, and it says how many more', r.status === 1 && r.all.length < 9000 && /f10\.test\.js: FAIL broken 10/.test(last20(r)) && /and 29 more/.test(last20(r)), r.all.length + '\n' + last20(r));
}
{
  // What the guard itself says about a failure (here: a test that pushed to the real address) is never lost.
  const push = "const { spawnSync } = require('child_process');\nspawnSync('git', ['push', '-q', 'origin', 'HEAD:refs/heads/leaked']);\n";
  git('remote', 'add', 'origin', path.join(work, 'nowhere.git'));
  const r = broken({ [HT + 'a.test.js']: push });
  t('a test that pushes to the real address: the guard\'s own message is in the last 20 lines', r.status === 1 && /A test pushed to the real repository address: leaked/.test(last20(r)), last20(r));
}
{
  const leaky = path.join(work, 'gitleaks-finds');
  fs.writeFileSync(leaky, '#!/bin/sh\n[ "$1" = version ] && exit 0\necho "RuleID:      github-pat"\necho "File:        scripts/x.js"\necho "Line:        12"\necho "Commit:      0123456789abcdef"\nexit 1\n', { mode: 0o755 });
  const r = guard([], { GITLEAKS_BIN: leaky });
  t('a key the secret scan finds: the commit, the file and what to do are shown, not only saved', r.status === 1 && /Secret scan .*: gitleaks found a key-shaped text in commit 0123456789ab, scripts\/x\.js:12/.test(last20(r)) && /git reset --soft origin\/main, then git add -A and git commit\./.test(r.stdout), r.stdout);
}
{
  // Server functions: one program runs many test files, so each failed file is named by itself.
  git('switch', '-q', '-c', 'fn'); put('package.json', JSON.stringify({ scripts: { fncheck: 'node -e 0' } }));
  put('functions/runtests.js', "console.log('ok   one');console.log('FAIL money adds up');console.error('runtests: FAIL billing.test.js');console.log('ok   two');console.log('FAIL push is sent');console.error('runtests: FAIL push.test.js');process.exit(1);\n");
  git('add', '-A'); git('commit', '-q', '-m', 'functions');
  const r = guard();
  put('functions/runtests.js', "console.log('ok');\n"); put('app/plumb.js', 'x\n'); put('firestore.rules', 'x\n'); put('package.json', JSON.stringify({ scripts: { fncheck: 'node -e 0', 'test:rules': 'node -e 0' } }));
  git('add', '-A'); git('commit', '-q', '-m', 'everything');
  const most = guard(['--title', 'Fix the thing']);
  t('a clean run that plans every step and every reminder is still under 3,000 characters', most.status === 0 && most.all.length < 3000 && /^pass {2}Rules suite/m.test(most.stdout) && /remember: A rules file changed/.test(most.stdout) && /48px/.test(most.stdout), most.status + ', ' + most.all.length + '\n' + most.all);
  t('two failing functions tests are each named with their own failing line', r.status === 1 && /functions\/billing\.test\.js: FAIL money adds up/.test(last20(r)) && /functions\/push\.test\.js: FAIL push is sent/.test(last20(r)), last20(r));
  git('switch', '-q', 'main');
}
t('bad usage still exits 2, and --plan still runs nothing', guard(['--base']).status === 2 && (() => { const p = guard(['--plan']); return p.status === 0 && /^run {3}Workflow guard/m.test(p.stdout) && !/saved in/.test(p.stdout); })());

// 5. The Stop hook on the real guard.
{
  put(HT + 'm.test.js', passing('m') + "console.log('FAIL the early check that broke');\n" + passing('m') + 'process.exit(1);\n');
  const r = spawnSync('node', ['scripts/claudeStopHook.js'], { cwd: repo, encoding: 'utf8', env: env(), input: JSON.stringify({ session_id: 'out-' + process.pid, cwd: repo }) });
  const log = (r.stderr.match(/All of the output is in (\S+)\.(?:\s|$)/) || [])[1];
  const text = log && fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  t('the Stop hook blocks, leads with the failed step and shows the failing line', r.status === 2 && /FAIL {2}Harness tests/.test(r.stderr) && /FAIL the early check that broke/.test(r.stderr), r.stderr);
  t('the file the Stop hook names holds every line of every step', text.split('\n').filter((l) => l.startsWith('ok   ')).length === 2400 && inOrder(text), text.length);
  resetTests();
}

// 6. No file, and old files.
{
  // Only the folder for the saved output fails, as on a full disk; the rest of the guard works.
  put('../nofile.cjs', "const fs = require('fs'); const real = fs.mkdtempSync;\nfs.mkdtempSync = (p, ...a) => { if (/prepush-log-$/.test(p)) throw new Error('no space left'); return real(p, ...a); };\n");
  const only = { NODE_OPTIONS: '--require ' + JSON.stringify(path.join(work, 'nofile.cjs')) };
  const r = guard([], only);
  t('when the file cannot be saved, everything is printed instead of hidden, and the result is the same', r.status === 0 && /cannot be saved to a file \(no space left\)/.test(r.stdout) && r.stdout.split('\n').filter((l) => l.startsWith('ok   ')).length === 1800 && inOrder(r.stdout), r.status + ' ' + r.all.slice(-500));
  const bad = broken({ [HT + 'a.test.js']: 'process.exit(1);\n' }, [], only);
  t('and a failure still fails', bad.status === 1 && /^FAIL {2}Harness tests/m.test(bad.stdout));
  const old = path.join(tmp, 'prepush-log-old'), other = path.join(tmp, 'someone-elses-folder');
  [old, other].forEach((d) => { fs.mkdirSync(d); fs.utimesSync(d, new Date(Date.now() - 4 * 86400000), new Date(Date.now() - 4 * 86400000)); });
  const recent = fs.readdirSync(tmp).filter((n) => n.startsWith('prepush-log-')).length - 1;
  guard();
  t('a saved output older than 3 days is removed, a newer one and anybody else\'s folder stay', !fs.existsSync(old) && fs.existsSync(other) && recent > 0 && fs.readdirSync(tmp).filter((n) => n.startsWith('prepush-log-')).length === recent + 1);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
