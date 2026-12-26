#!/usr/bin/env node
/* Tests for scripts/qaScope.js, which decides from the whole pull request whether SitePlumb QA runs.
 *
 *   1. the real cases from docs/audits/2026-12-25-failure-evals.md (E3): #491, #524 and #536 run, #538 to #540 skip;
 *   2. in throwaway git repos, a last commit that changes only a document does not skip QA for an app branch;
 *   3. every file outside app/ that a QA script opens is covered. The list of QA scripts is read from qa.yml, and what
 *      they open is read from their text, so a new check that reads a new file fails here until the file is covered;
 *   4. qa.yml asks qaScope.js instead of a `paths` list, and its two gates pass without the suite only when it says skip.
 * Run: node scripts/harness-tests/qaScope.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const { COVERED, covers, decide } = require('../qaScope.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + String(extra).slice(0, 900)); } };

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const QA_YML = read('.github/workflows/qa.yml').replace(/\r\n/g, '\n');
const ENV = cleanGitEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' });

/* ---- 1. the pull requests the audit names (their changed files) ---- */
{
  const runs = (files) => files.some((f) => covers(f));
  t('#491 (a new home page, no app file) runs QA', runs(['concepts/index.html', 'docs/plans/website-redesign-concepts-2026-12-23.md', 'index.html', 'scripts/harness-tests/homePage.test.js', 'scripts/suppressions.baseline.json']));
  t('#536 (app change, last push only a test) runs QA', runs(['app/plumb.js', 'app/sim.js', 'scripts/harness-tests/harnessBuiltinsOnly.test.js']));
  t('#524 (app change, last push only a document) runs QA', runs(['app/plumb.js', 'docs/audits/full-simulation-2026-12-24-v2.md', 'scripts/login-report.js']));
  t('#538, #539 and #540 (documents only) skip QA', ['2026-12-25-ci-tests-audit', '2026-12-25-slop-audit', '2026-12-25-firestore-offline-perf'].every((n) => !runs([`docs/audits/${n}.md`])));
  t('#537 (rules for Claude and the voice guide) skips QA', !runs(['CLAUDE.md', 'PLATFORM.md', 'docs/voice.md']));
  t('rules, server and website files run QA', ['firestore.rules', 'functions/index.js', 'functions/lib/qbo.js', 'tokens.css', 'img/home/book.webp'].every((f) => covers(f)));
  t('a folder entry covers its folder only, and a file entry is exact', covers('app/a/b.js') && !covers('apps/a.js') && !covers('concepts/index.html') && !covers('index.html.bak'));
}

/* ---- 2. the whole branch, in throwaway repos ---- */
const tmps = [];
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qascope-'));
  tmps.push(dir);
  const g = (args) => cp.execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (file, text) => { fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); g(['add', '-A']); g(['commit', '-q', '-m', file]); return g(['rev-parse', 'HEAD']); };
  g(['init', '-q', '-b', 'main']);
  g(['config', 'commit.gpgsign', 'false']);
  const first = commit('README.md', 'one\n');
  g(['update-ref', 'refs/remotes/origin/main', first]);
  g(['switch', '-q', '-c', 'work']);
  return { dir, g, commit, first };
}
/* decide() runs git itself, so the clean environment has to be this process's while it does. */
const armed = process.env;
process.env = ENV;
const push = (ref, extra) => Object.assign({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: ref }, extra || {});
{
  const r = repo();
  r.commit('app/plumb.js', 'x\n');
  r.commit('docs/note.md', 'two\n');
  const d = decide(push('refs/heads/work'), r.dir);
  t('an app change followed by a document-only commit still runs QA', d.run === true && /app\/plumb\.js/.test(d.why), d.why);
}
{
  const r = repo();
  r.commit('docs/note.md', 'two\n');
  t('a documents-only branch skips QA', decide(push('refs/heads/work'), r.dir).run === false);
  r.g(['switch', '-q', 'main']);
  r.commit('app/plumb.js', 'main moved\n');
  r.g(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  r.g(['switch', '-q', 'work']);
  t('an app change that only main has does not count for the branch', decide(push('refs/heads/work'), r.dir).run === false);
}
{
  const r = repo();
  r.commit('app/plumb.js', 'x\n');
  r.g(['rm', '-q', 'app/plumb.js']);
  r.g(['commit', '-q', '-m', 'gone']);
  r.commit('app/old.js', 'kept\n');
  r.g(['mv', 'app/old.js', 'moved.js']);
  r.g(['commit', '-q', '-m', 'move']);
  t('a branch whose app files end where they began skips QA', decide(push('refs/heads/work'), r.dir).run === false);
}
{
  const r = repo();
  r.g(['switch', '-q', 'main']);
  const before = r.commit('app/plumb.js', 'x\n');
  const after = r.commit('docs/note.md', 'two\n');
  r.g(['update-ref', 'refs/remotes/origin/main', after]);
  t('main: a push of documents only skips QA', decide(push('refs/heads/main', { QA_BEFORE: before }), r.dir).run === false);
  t('main: a push that carries an app change runs QA, even with a document on top', decide(push('refs/heads/main', { QA_BEFORE: r.first }), r.dir).run === true);
  t('main: with no earlier commit it runs', decide(push('refs/heads/main', { QA_BEFORE: '0'.repeat(40) }), r.dir).run === true && decide(push('refs/heads/main'), r.dir).run === true);
}
{
  const r = repo();
  r.g(['update-ref', '-d', 'refs/remotes/origin/main']);
  t('when it cannot compare, QA runs', decide(push('refs/heads/work'), r.dir).run === true);
  t('a run started by hand runs', decide({ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/work' }, r.dir).run === true);
  t('a tag runs', decide(push('refs/tags/v1'), r.dir).run === true);
}
process.env = armed;

/* ---- 3. every file a QA script opens is covered ---- */
const tracked = new Set(cp.execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, env: ENV, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean));
const find = (name, dirs) => dirs.map((d) => path.posix.normalize(path.posix.join(d, name))).find((f) => tracked.has(f));

/* The scripts qa.yml runs, from the repo root or from app/. A step that says `npm run x` runs what package.json names
 * under x (the sim job is `npm run sim`), so those commands are read too. */
const NPM = JSON.parse(read('package.json')).scripts;
const viaNpm = QA_YML.split('\n').filter((l) => !/^\s*#/.test(l)).flatMap((l) => [...l.matchAll(/\bnpm run ([\w:-]+)/g)].map((m) => NPM[m[1]] || ''));
const entries = [...new Set([...[QA_YML, ...viaNpm].join('\n').matchAll(/\b(?:node|bash)\s+(?:--check\s+)?"?([\w./-]+\.(?:c?js|mjs|sh))/g)].map((m) => find(m[1], ['', 'app'])).filter(Boolean))];

/* The files a script's text names. A shell script names them as bare words; a JavaScript one in require() and import
 * specifiers, in path.join(__dirname or ROOT, 'a', 'b') and in quoted text. */
function named(file, src) {
  const dir = path.posix.dirname(file);
  const found = new Set();
  const add = (f) => { if (f) found.add(f); };
  if (file.endsWith('.sh')) {
    const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    (code.match(/[\w.\/-]+/g) || []).forEach((w) => add(find(w, [''])));
    // ROOT_DIRS=(img) copies whole folders.
    const dirs = /^ROOT_DIRS=\(([^)]*)\)/m.exec(code);
    (dirs ? dirs[1].split(/\s+/).filter(Boolean) : []).forEach((d) => [...tracked].filter((f) => f.startsWith(d + '/')).forEach(add));
    return found;
  }
  let rest = src.replace(/\b(?:require|import)\(\s*(['"])(\.{1,2}\/[\w./-]+)\1\s*\)|\bfrom\s+(['"])(\.{1,2}\/[\w./-]+)\3/g, (m, q, a, q2, b) => {
    const spec = a || b;
    add(find(spec, [dir]) || find(spec + '.js', [dir]));
    return ' ';
  });
  rest = rest.replace(/\b(?:join|resolve)\(\s*(?:__dirname|ROOT)\s*,((?:\s*(['"])[\w./-]*\2\s*,?)+)\)/g, (m, args) => {
    add(find([...args.matchAll(/(['"])([\w./-]*)\1/g)].map((x) => x[2]).join('/'), [dir, '']));
    return ' ';
  });
  for (const m of rest.matchAll(/(['"`])\/?((?:\.\.?\/)*[\w.@-]+(?:\/[\w.@-]+)*)\1/g)) add(find(m[2], [dir, '', 'app']));
  return found;
}

/* A path built from a variable cannot be read from the text, so it is named here by hand. */
const BY_VARIABLE = [
  // app/qa-walk.js serves the whole site folder to the browser: the pages and what they load.
  ['app/qa-walk.js', ['index.html', 'homeowners.html', 'switch.html', 'pitch-a.html', '404.html', 'site.css', 'phone.css', 'tokens.css', 'dates.js', 'sw.js', 'img/home/house.webp']],
  // app/sim.js reads the rules and the shipped pages by names held in a list.
  ['app/sim.js', ['firestore.rules', 'firestore-next.rules', 'index.html', '404.html']],
];

/* { file: the first QA script seen opening it } for every file outside app/, following every script QA reaches. */
function opened() {
  const by = new Map();
  const seen = new Set();
  const queue = entries.slice();
  entries.forEach((f) => by.set(f, '.github/workflows/qa.yml'));
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !/\.(c?js|mjs|sh)$/.test(file)) continue;
    seen.add(file);
    for (const f of named(file, read(file))) {
      if (!by.has(f)) by.set(f, file);
      queue.push(f);
    }
  }
  BY_VARIABLE.forEach(([script, files]) => files.forEach((f) => { if (!by.has(f)) by.set(f, script); }));
  return [...by].filter(([f]) => !f.startsWith('app/'));
}
const uncovered = (list) => opened().filter(([f]) => !covers(f, list)).map(([f, by]) => `${by} opens ${f}, but qaScope.js does not cover it, so a change to it would skip QA.`);
{
  const files = opened().map(([f]) => f);
  t('the QA scripts are read from qa.yml', ['app/subfilter.js', 'app/breakit.js', 'app/qa.js', 'app/qa-smoke.js', 'scripts/simParallel.js', 'scripts/build-site.sh', 'scripts/siteScroll.js', 'scripts/engineGate.js', 'scripts/qaScope.js'].every((f) => entries.includes(f)), entries.join(', '));
  t('the scan sees what they open (the rules, the server, the website, a script a shell script runs)', ['firestore.rules', 'functions/index.js', 'functions/lib/qbo.js', 'tokens.css', 'index.html', 'scripts/stripApp.js', 'scripts/netfake.cjs', 'scripts/simShard.js'].every((f) => files.includes(f)), files.join(', '));
  const bad = uncovered(COVERED);
  t('every file outside app/ that a QA script opens is covered', bad.length === 0, bad.join('\n       '));
  t('every path named by hand is a file in the repo', BY_VARIABLE.every(([s, fs_]) => tracked.has(s) && fs_.every((f) => tracked.has(f))));
  t('self-test: index.html taken off the list is caught', uncovered(COVERED.filter((e) => e !== 'index.html')).some((m) => /opens index\.html, but qaScope\.js does not cover it/.test(m)));
  t('self-test: firestore.rules taken off the list is caught', uncovered(COVERED.filter((e) => e !== 'firestore.rules')).some((m) => /opens firestore\.rules/.test(m)));
}

/* ---- 4. qa.yml is wired to it ---- */
const code = QA_YML.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const job = (k) => (new RegExp(`\\n  ${k}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`).exec(code) || [])[1] || '';
{
  const on = code.slice(code.indexOf('\non:'), code.indexOf('\nconcurrency:'));
  t('qa.yml starts on every push, with no paths list', /\n  push:/.test(on) && !/paths(-ignore)?:/.test(on));
  const scope = job('scope');
  t('qa.yml: the scope job reads the whole history and runs qaScope.js', /fetch-depth:\s*0/.test(scope) && /run:\s*node scripts\/qaScope\.js/.test(scope) && /QA_BEFORE:\s*\$\{\{ github\.event\.before \}\}/.test(scope));
  ['sim', 'browser', 'engine-lanes'].forEach((k) => {
    t(`qa.yml: ${k} waits for the scope and is skipped only when it said false (a failed scope job runs it)`,
      /needs:\s*\[scope\]/.test(job(k)) && /\n    if:\s*\$\{\{ !cancelled\(\) && needs\.scope\.outputs\.run != 'false' \}\}/.test('\n' + job(k)));
  });
}
/* The two gates keep their names and report on every run. Their first test is run here for real.
 * ritual: the sim lists and their gate, the qa.js counts and their gate. engines: the lane counts and their gate. */
const COUNTING_STEPS = { ritual: 4, engines: 2 };
for (const [k, vars] of [['ritual', ['SIM', 'BROWSER']], ['engines', ['LANES']]]) {
  const body = job(k);
  t(`qa.yml: the ${k} gate asks qaScope.js itself`, /fetch-depth:\s*0/.test(body) && /id:\s*scope/.test(body) && /run:\s*node scripts\/qaScope\.js/.test(body) && /SCOPE:\s*\$\{\{ steps\.scope\.outputs\.run \}\}/.test(body));
  const block = /\n        run: \|\n((?:          .*\n?)+)/.exec(body);
  const script = block ? block[1].replace(/^ {10}/gm, '') : 'exit 99';
  const gate = (value, scope) => cp.spawnSync('bash', ['-e', '-c', script], { env: Object.assign({ PATH: process.env.PATH, SCOPE: scope, GITHUB_OUTPUT: '/dev/null' }, ...vars.map((v) => ({ [v]: value }))) }).status;
  t(`${k}: passes when the suite was skipped and the scope says skip`, gate('skipped', 'false') === 0);
  t(`${k}: fails when the suite was skipped but the scope says run, or gave no answer`, gate('skipped', 'true') !== 0 && gate('skipped', '') !== 0);
  t(`${k}: fails when a job failed or was cancelled, whatever the scope says`, ['failure', 'cancelled'].every((r) => gate(r, 'false') !== 0 && gate(r, 'true') !== 0));
  t(`${k}: passes when the suite passed`, gate('success', 'true') === 0);
  if (vars.length > 1) t(`${k}: fails when only one half was skipped`, cp.spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, SCOPE: 'false', GITHUB_OUTPUT: '/dev/null', SIM: 'skipped', BROWSER: 'failure' } }).status !== 0);
  // The counting steps are left out only on the skip path above, never because a job failed to report.
  const after = body.slice(body.indexOf('id: gate')).split(/\n      - /).slice(1);
  t(`qa.yml: the ${k} gate counts its checks unless its own first test said the suite was skipped`,
    after.length === COUNTING_STEPS[k] && after.every((s) => /if:\s*steps\.gate\.outputs\.suite != 'skipped'\n/.test(s + '\n')) && (script.match(/suite=skipped/g) || []).length === 1 && /suite=skipped[^\n]*\n\s*exit 0\n\s*fi/.test(script));
}

tmps.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
console.log(fails ? `\nqaScope: FAIL (${fails})` : '\nqaScope: PASS');
process.exit(fails ? 1 : 0);
